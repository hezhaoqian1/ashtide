import type { SimPhase, TidebringerId } from '../sim/types.ts';
import {
  MAX_SPATIAL_PAN,
  SPATIAL_PAN_DEADZONE,
  type AudioBufferLike,
  type AudioBufferSourceNodeLike,
  type AudioContextLike,
  type AudioEndedHandler,
  type AudioNodeLike,
  type AudioParamLike,
  type AudioToneShape,
  type BiquadFilterNodeLike,
  type GainNodeLike,
  type OscillatorNodeLike,
  type StereoPannerNodeLike,
} from './types.ts';

export const MAX_MUSIC_VOICES = 8;
export const DEFAULT_MUSIC_VOLUME = 0.36;
export const MUSIC_LOOKAHEAD_SEC = 0.12;
export const MUSIC_CATCHUP_CLAMP_SEC = 0.25;

export type MusicMode =
  | 'silent'
  | 'armory'
  | 'intermission'
  | 'combat'
  | 'boss_warning'
  | 'boss'
  | 'climax_outro'
  | 'victory'
  | 'defeat';

export type ClimaxOutroAct = 'idle' | 'detonation' | 'tide_recede' | 'settlement';

export interface MusicStateInput {
  readonly phase: SimPhase;
  readonly tide: number;
  readonly armoryOpen: boolean;
  readonly showcaseOpen: boolean;
  readonly bossWarningActive: boolean;
  readonly bossWarningProgress: number;
  readonly activeBossId: TidebringerId | string | null;
  readonly activeBossForm: 1 | 2 | 3;
  readonly activeBossHpRatio: number;
  readonly combatIntensity: number;
  readonly turretOverheated: boolean;
  readonly turretInRedline?: boolean | undefined;
  readonly bunkerCritical?: boolean | undefined;
  readonly climaxOutroAct: ClimaxOutroAct;
  readonly tabHidden: boolean;
}

export interface MusicTelemetrySnapshot {
  readonly initialized: boolean;
  readonly playing: boolean;
  readonly mode: MusicMode;
  readonly bossId: TidebringerId | null;
  readonly bossForm: 1 | 2 | 3;
  readonly bpm: number;
  readonly musicVolume: number;
  readonly musicEnabled: boolean;
  readonly activeMusicVoices: number;
  readonly duckGain: number;
  readonly spatialPanEnabled?: boolean;
}

export interface ProceduralMusicEngineOptions {
  readonly musicVolume?: number | undefined;
  readonly musicEnabled?: boolean | undefined;
  readonly spatialPanEnabled?: boolean | undefined;
  readonly seed?: number | undefined;
}

type MusicVoicePriority = 1 | 2 | 3 | 4;

interface ActiveMusicVoice {
  source: OscillatorNodeLike | AudioBufferSourceNodeLike | null;
  filter: BiquadFilterNodeLike | null;
  gain: GainNodeLike | null;
  panner: StereoPannerNodeLike | null;
  priority: MusicVoicePriority;
  startedAtSec: number;
  peakGain: number;
  attackEndSec: number;
  sustainEndSec: number;
  expEndSec: number;
  endTimeSec: number;
  fadeStartSec: number;
  expiresAtSec: number;
  released: boolean;
  fading: boolean;
  panRecentered: boolean;
  inUse: boolean;
  epoch: number;
  readonly onEndedByEpoch: readonly AudioEndedHandler[];
}

const DEFAULT_MUSIC_SEED = 0x4d555343;
const MIN_EXP_VALUE = 0.0001;
const MIN_FREQ_HZ = 20;
const MAX_AUDIO_FREQ_HZ = 20000;
const MAX_SAFE_AUDIO_TIME_SEC = 31_536_000;
const MAX_SAFE_MUSIC_VOICE_END_SEC = MAX_SAFE_AUDIO_TIME_SEC + 60;
const MAX_SAFE_INPUT_TIME_SEC = MAX_SAFE_AUDIO_TIME_SEC - 60;
const MAX_VOICE_DURATION_SEC = 30;
const MAX_SAFE_VOICE_START_SEC = MAX_SAFE_AUDIO_TIME_SEC - MAX_VOICE_DURATION_SEC - 5;
const MAX_VOICE_PEAK_GAIN = 0.14;
const TAIL_FADE_SEC = 0.005;
const VOICE_FADE_STOP_SEC = 0.008;
const STOP_PAD_SEC = 0.005;
const VOICE_EXPIRY_MARGIN_SEC = 0.02;
const REANCHOR_LEAD_SEC = 0.02;
const BACKWARDS_CLOCK_THRESHOLD_SEC = 0.05;
const MAX_FADING_VOICES = MAX_MUSIC_VOICES * 4;
export const MUSIC_VOICE_POOL_CAPACITY = MAX_MUSIC_VOICES + MAX_FADING_VOICES + 4;
const MUSIC_ONENDED_EPOCH_COUNT = 4;
const MUSIC_ONENDED_EPOCH_MASK = MUSIC_ONENDED_EPOCH_COUNT - 1;
const MAX_STEPS_PER_UPDATE = 4;
const REST = -128;

const COMBAT_ROOT_HZ = 73.4;
const DAWN_D3_HZ = 146.83;
const DAWN_A3_HZ = 220.0;
const DAWN_D4_HZ = 293.66;
const DAWN_FS4_HZ = 369.99;
const STEREO_MIN_OSC_HZ = 180;
const HAT_PAN_WIDTH = 0.22;
const DAWN_CHORD_PANS = new Float64Array([-0.28, -0.09, 0.09, 0.28]);
const BOSS_STEREO_SWEEP_PANS = new Float64Array([
  -0.36, -0.27, -0.18, -0.09,
  0.09, 0.18, 0.27, 0.36,
  0.36, 0.27, 0.18, 0.09,
  -0.09, -0.18, -0.27, -0.36,
]);
const REDLINE_FILTER_LIFT_MULT = 1.14;
const REDLINE_MAX_FILTER_HZ = 3200;
const REDLINE_MIN_HARMONIC_HZ = 440;
const REDLINE_SHIMMER_MAX_GAIN = 0.042;
const REDLINE_COMBAT_EVEN_HZ = new Float32Array([587.33, 880.0]);
const REDLINE_COMBAT_ODD_HZ = new Float32Array([698.46, 880.0]);
const REDLINE_BOSS_HARMONIC_MULTS = new Float32Array([8, 12, 16, 12]);
const BUNKER_CRITICAL_BPM_MULT = 1.04;
const BUNKER_CRITICAL_MAX_BPM = 180;
const BUNKER_HEARTBEAT_MAX_GAIN = 0.045;
const BOSS_FORM_FILL_MAX_GAIN = 0.064;
const BOSS_FORM_FILL_STEP_SEC = 0.075;
const BOSS_WARN_SWELL_MIN_PROGRESS = 0.2;
const BOSS_WARN_SWELL_MAX_GAIN = 0.042;
const BOSS_WARN_SWELL_FILTER_Q = 2.6;
const BOSS_WARN_SWELL_PAN = 0.26;
const BOSS_WARN_METALLIC_MIN_PROGRESS = 0.78;
const BOSS_WARN_METALLIC_MAX_GAIN = 0.038;
const BOSS_WARN_METALLIC_MIN_HZ = 440;
const BOSS_WARN_METALLIC_FILTER_Q = 2.4;
const BOSS_WARN_METALLIC_PAN = 0.28;
const BOSS_WARN_METALLIC_SEMITONES = new Int8Array([24, 31, 25, 31]);
const BOSS_DEFEAT_CADENCE_MIN_HZ = 220;
const BOSS_DEFEAT_CADENCE_FIFTH_SEMITONES = 7;
const BOSS_DEFEAT_CADENCE_STEP_SEC = 0.11;
const BOSS_DEFEAT_CADENCE_MAX_GAIN = 0.055;
const BOSS_DEFEAT_CADENCE_HIT1_DUR_SEC = 0.22;
const BOSS_DEFEAT_CADENCE_HIT1_ATTACK_SEC = 0.012;
const BOSS_DEFEAT_CADENCE_HIT1_SUSTAIN_SEC = 0.04;
const BOSS_DEFEAT_CADENCE_HIT1_GAIN = 0.048;
const BOSS_DEFEAT_CADENCE_HIT1_PAN = -0.22;
const BOSS_DEFEAT_CADENCE_HIT2_DUR_SEC = 0.36;
const BOSS_DEFEAT_CADENCE_HIT2_ATTACK_SEC = 0.014;
const BOSS_DEFEAT_CADENCE_HIT2_SUSTAIN_SEC = 0.06;
const BOSS_DEFEAT_CADENCE_HIT2_GAIN = 0.052;
const BOSS_DEFEAT_CADENCE_HIT2_PAN = 0.24;
const BOSS_DEFEAT_CADENCE_HIT2_FILTER_START_MULT = 1.5;
const BOSS_DEFEAT_CADENCE_HIT2_FILTER_END_MULT = 1.05;
const BOSS_DEFEAT_CADENCE_HIT2_FILTER_Q = 1.6;
const OVERHEAT_RECOVERY_MIN_HZ = 330;
const OVERHEAT_RECOVERY_FIFTH_SEMITONES = 7;
const OVERHEAT_RECOVERY_DUR_SEC = 0.24;
const OVERHEAT_RECOVERY_ATTACK_SEC = 0.015;
const OVERHEAT_RECOVERY_SUSTAIN_SEC = 0.03;
const OVERHEAT_RECOVERY_MAX_GAIN = 0.036;
const OVERHEAT_RECOVERY_FILTER_START_MULT = 1.15;
const OVERHEAT_RECOVERY_FILTER_END_MULT = 2.4;
const OVERHEAT_RECOVERY_FILTER_Q = 1.8;
const OVERHEAT_RECOVERY_PAN = 0.2;
const OVERHEAT_RECOVERY_COOLDOWN_SEC = 0.8;
const TIDE_CLEAR_CADENCE_MIN_HZ = 220;
const TIDE_CLEAR_CADENCE_FIFTH_SEMITONES = 7;
const TIDE_CLEAR_CADENCE_STEP_SEC = 0.13;
const TIDE_CLEAR_CADENCE_MAX_GAIN = 0.055;
const TIDE_CLEAR_CADENCE_HIT1_DUR_SEC = 0.22;
const TIDE_CLEAR_CADENCE_HIT1_ATTACK_SEC = 0.012;
const TIDE_CLEAR_CADENCE_HIT1_SUSTAIN_SEC = 0.04;
const TIDE_CLEAR_CADENCE_HIT1_GAIN = 0.052;
const TIDE_CLEAR_CADENCE_HIT1_FILTER_Q = 1.5;
const TIDE_CLEAR_CADENCE_HIT1_PAN = -0.18;
const TIDE_CLEAR_CADENCE_HIT2_DUR_SEC = 0.34;
const TIDE_CLEAR_CADENCE_HIT2_ATTACK_SEC = 0.014;
const TIDE_CLEAR_CADENCE_HIT2_SUSTAIN_SEC = 0.06;
const TIDE_CLEAR_CADENCE_HIT2_GAIN = 0.048;
const TIDE_CLEAR_CADENCE_HIT2_FILTER_Q = 1.6;
const TIDE_CLEAR_CADENCE_HIT2_PAN = 0.2;
const TIDE_CLEAR_CADENCE_FILTER_START_MULT = 1.45;
const TIDE_CLEAR_CADENCE_FILTER_END_MULT = 1.05;
const TIDE_CLEAR_CADENCE_COOLDOWN_SEC = 0.8;
const ENDLESS_START_TIDE = 20;
const ENDLESS_ESCALATION_SPAN_TIDES = 40;
const ENDLESS_COMBAT_MAX_BPM_BONUS = 12;
const ENDLESS_COMBAT_MAX_FILTER_BONUS_HZ = 240;
const ENDLESS_COMBAT_MAX_FILTER_HZ = 2440;
const ENDLESS_PULSE_MAX_GAIN = 0.026;
const ENDLESS_PULSE_PAN = 0.26;
const ENDLESS_PULSE_EVEN_HZ = new Float32Array([
  COMBAT_ROOT_HZ * 8,
  COMBAT_ROOT_HZ * 8 * Math.pow(2, 7 / 12),
]);
const ENDLESS_PULSE_ODD_HZ = new Float32Array([
  COMBAT_ROOT_HZ * 8 * Math.pow(2, 1 / 12),
  COMBAT_ROOT_HZ * 8 * Math.pow(2, 7 / 12),
]);

// Precomputed semitone frequency ratios for offsets -24..+36 (zero Math.pow in hot loop).
const SEMITONE_TABLE_OFFSET = 24;
const SEMITONE_RATIOS = new Float32Array(61);
for (let i = 0; i < SEMITONE_RATIOS.length; i += 1) {
  SEMITONE_RATIOS[i] = Math.pow(2, (i - SEMITONE_TABLE_OFFSET) / 12);
}

// ============================================================================
// Module-scope precomputed 16-step pattern tables (zero per-tick allocations)
// ============================================================================

// Combat (D minor / Phrygian highway industrial pulse)
const COMBAT_SUB_A = new Int8Array([0, REST, REST, REST, 0, REST, REST, REST, 0, REST, REST, REST, 0, REST, -2, REST]);
const COMBAT_SUB_B = new Int8Array([0, REST, REST, REST, 1, REST, REST, REST, 0, REST, REST, REST, -2, REST, -5, REST]);
const COMBAT_KICK_A = new Float32Array([1, 0, 0, 0, 0.85, 0, 0, 0, 1, 0, 0, 0, 0.85, 0, 0, 0]);
const COMBAT_KICK_B = new Float32Array([1, 0, 0, 0, 0.85, 0, 0, 0, 1, 0, 0, 0, 0.85, 0, 0.65, 0]);
const COMBAT_HAT_L1 = new Float32Array([0, 0, 0.6, 0, 0, 0, 0.6, 0, 0, 0, 0.65, 0, 0, 0, 0.6, 0]);
const COMBAT_MID_RIFF_A = new Int8Array([0, REST, 0, REST, 3, REST, 0, REST, 1, REST, 0, REST, 7, REST, 5, REST]);
const COMBAT_MID_RIFF_B = new Int8Array([0, REST, 1, REST, 3, REST, 5, REST, 7, REST, 5, REST, 3, REST, 1, REST]);
const COMBAT_SNARE_L2 = new Float32Array([0, 0, 0, 0, 0.85, 0, 0, 0, 0, 0, 0, 0, 0.9, 0, 0, 0]);
const COMBAT_PULSE_L3 = new Int8Array([12, 12, 13, 12, 19, 12, 17, 15, 12, 13, 12, 19, 17, 15, 13, 12]);
const COMBAT_HAT_L3 = new Float32Array([0, 0.42, 0, 0.48, 0, 0.42, 0, 0.5, 0, 0.42, 0, 0.48, 0, 0.42, 0, 0.52]);

// Intermission (stripped percussion, warm sub + sparse fifth shimmer)
const INTERMISSION_SUB = new Int8Array([0, REST, REST, REST, REST, REST, REST, REST, -5, REST, REST, REST, REST, REST, REST, REST]);
const INTERMISSION_SHIMMER = new Int8Array([REST, REST, REST, REST, 19, REST, REST, REST, REST, REST, REST, REST, 24, REST, REST, REST]);

// Armory (forge drone pad)
const ARMORY_PAD_ROOT = new Int8Array([0, REST, REST, REST, REST, REST, REST, REST, 7, REST, REST, REST, REST, REST, REST, REST]);

// Boss Warning (accelerating 8th-note pulse + high-progress 16th urgency)
const BOSS_WARN_EIGHTHS = new Int8Array([0, REST, 0, REST, 0, REST, 1, REST, 0, REST, 0, REST, 0, REST, 6, REST]);
const BOSS_WARN_URGENT_SUB = new Int8Array([REST, 12, REST, 12, REST, 12, REST, 13, REST, 12, REST, 12, REST, 12, REST, 18]);

// Dawn / Victory D-major harmonic voices (explicit Hz tables)
const DAWN_PAD_HZ = new Float32Array([DAWN_D3_HZ, DAWN_A3_HZ, DAWN_D4_HZ, DAWN_FS4_HZ]);
const VICTORY_CHIME_HZ = new Float32Array([DAWN_D4_HZ, DAWN_FS4_HZ, 440.0, 329.63]);

// Defeat descending D-minor decay pad (Hz + staggered offsets)
const DEFEAT_PAD_HZ = new Float32Array([174.61, 164.81, 146.83, 110.0, 73.42]);
const DEFEAT_PAD_OFFSETS = new Float32Array([0.0, 0.24, 0.48, 0.72, 0.92]);
const DEFEAT_PAD_DURS = new Float32Array([1.55, 1.65, 1.85, 2.1, 2.4]);
const DEFEAT_PAD_GAINS = new Float32Array([0.068, 0.064, 0.072, 0.075, 0.082]);

// ============================================================================
// Boss 1: Ironspine (T5, A1=55Hz, A Phrygian, BPM 118 / 124 / 132)
// ============================================================================
const IRON_F1_BASS = new Int8Array([0, REST, REST, REST, 0, REST, REST, REST, 0, REST, REST, REST, 1, REST, 0, REST]);
const IRON_F1_KICK = new Float32Array([1, 0, 0, 0, 0.9, 0, 0, 0, 1, 0, 0, 0, 0.9, 0, 0, 0]);
const IRON_F1_CLANK = new Float32Array([0, 0, 0, 0, 0.9, 0, 0, 0, 0, 0, 0, 0, 0.95, 0, 0, 0]);

const IRON_F2_BASS = new Int8Array([0, REST, 0, REST, 1, REST, 0, REST, 0, REST, 7, REST, 6, REST, 1, REST]);
const IRON_F2_KICK = new Float32Array([1, 0, 0, 0, 0.9, 0, 0, 0, 1, 0, 0, 0, 0.9, 0, 0.75, 0]);
const IRON_F2_CLANK = new Float32Array([0, 0, 0.7, 0, 0.95, 0, 0.7, 0, 0, 0, 0.75, 0, 1.0, 0, 0.75, 0]);

const IRON_F3_BASS = new Int8Array([0, 0, 1, 0, 0, 0, 6, 0, 0, 1, 0, 7, 6, 1, 0, 1]);
const IRON_F3_STAB = new Int8Array([13, REST, REST, 18, REST, REST, 13, REST, 18, REST, REST, 13, REST, REST, 18, REST]);
const IRON_F3_KICK = new Float32Array([1, 0, 0, 0, 0.9, 0, 0, 0, 1, 0, 0.8, 0, 0.95, 0, 0.85, 0]);
const IRON_F3_CLANK = new Float32Array([0, 0, 0.75, 0, 0.95, 0, 0.75, 0, 0.8, 0, 0, 0, 1.0, 0, 0.8, 0]);

// ============================================================================
// Boss 2: Veilcaster (T10, D2=73.4Hz, D Dorian / Harmonic Minor, BPM 122 / 128 / 136)
// ============================================================================
const VEIL_F1_SUB = new Int8Array([0, REST, REST, REST, REST, REST, 7, REST, 0, REST, REST, REST, 3, REST, REST, REST]);
const VEIL_F1_ARP = new Int8Array([12, REST, 15, REST, 19, REST, 23, REST, 12, REST, 17, REST, 19, REST, 21, REST]);
const VEIL_F1_KICK = new Float32Array([0.85, 0, 0, 0, 0, 0, 0, 0, 0.85, 0, 0, 0, 0, 0, 0, 0]);

const VEIL_F2_BASS = new Int8Array([0, REST, REST, 0, REST, REST, 3, REST, 0, REST, REST, 7, REST, REST, 11, REST]);
const VEIL_F2_ARP = new Int8Array([12, 15, REST, 19, 23, REST, 15, 19, REST, 23, 24, REST, 19, 17, 15, 23]);
const VEIL_F2_KICK = new Float32Array([0.9, 0, 0, 0, 0, 0, 0.8, 0, 0, 0, 0, 0, 0.9, 0, 0, 0]);
const VEIL_F2_TICK = new Float32Array([0, 0, 0, 0.7, 0, 0, 0, 0, 0, 0.75, 0, 0, 0, 0, 0, 0.8]);

const VEIL_F3_BASS = new Int8Array([0, 12, 3, 12, 7, 12, 11, 12, 0, 12, 5, 12, 7, 12, 11, 15]);
const VEIL_F3_ARP = new Int8Array([24, REST, 19, 23, 24, REST, 19, 23, 24, 21, 19, 17, 15, 19, 23, 24]);
const VEIL_F3_KICK = new Float32Array([0.95, 0, 0, 0, 0.85, 0, 0, 0, 0.95, 0, 0, 0, 0.85, 0, 0, 0]);
const VEIL_F3_TICK = new Float32Array([0, 0, 0.75, 0, 0, 0, 0.75, 0, 0, 0, 0.8, 0, 0, 0, 0.85, 0]);

// ============================================================================
// Boss 3: Breachfang (T15, F#1=46.25Hz, F# Phrygian / Locrian, BPM 132 / 140 / 148)
// ============================================================================
const BREACH_F1_BASS = new Int8Array([0, REST, 0, 0, 1, REST, 0, 0, 0, REST, 6, 0, 3, REST, 1, 0]);
const BREACH_F1_KICK = new Float32Array([1, 0, 0, 0, 0.9, 0, 0, 0, 1, 0, 0, 0, 0.9, 0, 0, 0]);

const BREACH_F2_BASS = new Int8Array([0, 0, REST, 1, 0, 6, REST, 0, 0, 3, REST, 6, 1, 0, 6, 1]);
const BREACH_F2_SWEEP = new Int8Array([12, REST, REST, 13, REST, 18, REST, REST, REST, 15, REST, 18, REST, REST, 13, REST]);
const BREACH_F2_KICK = new Float32Array([1, 0, 0, 0, 0.9, 0, 0, 0, 1, 0, 0.8, 0, 0.9, 0, 0, 0]);
const BREACH_F2_SNAP = new Float32Array([0, 0, 0, 0, 0.85, 0, 0, 0, 0, 0, 0, 0, 0.9, 0, 0, 0.75]);

const BREACH_F3_BASS = new Int8Array([0, 1, 0, 6, 0, 1, 3, 6, 0, 1, 0, 8, 6, 3, 1, 6]);
const BREACH_F3_STAB = new Int8Array([12, REST, 13, 18, 12, REST, 18, 19, 12, 13, REST, 18, 15, 13, 18, 19]);
const BREACH_F3_KICK = new Float32Array([1, 0, 0.8, 0, 0.95, 0, 0, 0, 1, 0, 0.85, 0, 0.95, 0, 0, 0]);
const BREACH_F3_SNAP = new Float32Array([0, 0, 0, 0.75, 0, 0, 0.8, 0, 0, 0, 0, 0.8, 0, 0, 0.85, 0.85]);

// ============================================================================
// Boss 4: Ashencrown (T20, D1=36.7Hz / D2=73.4Hz, D Minor Imperial Brass, BPM 126 / 136 / 146)
// ============================================================================
const ASHEN_F1_SUB = new Int8Array([0, REST, REST, REST, REST, REST, REST, REST, 0, REST, REST, REST, 8, REST, 7, REST]);
const ASHEN_F1_BRASS = new Int8Array([12, REST, REST, REST, REST, REST, REST, REST, 12, REST, REST, REST, 15, REST, REST, REST]);
const ASHEN_F1_KICK = new Float32Array([1, 0, 0, 0, 0.85, 0, 0, 0, 1, 0, 0, 0, 0.9, 0, 0, 0]);

const ASHEN_F2_OSTINATO = new Int8Array([12, 12, 15, 12, 19, 12, 20, 19, 12, 12, 17, 15, 19, 20, 22, 19]);
const ASHEN_F2_SUB = new Int8Array([0, REST, REST, REST, REST, REST, REST, REST, 0, REST, REST, REST, REST, REST, REST, REST]);
const ASHEN_F2_KICK = new Float32Array([1, 0, 0.8, 0, 0.9, 0, 0, 0, 1, 0, 0.8, 0, 0.95, 0, 0.8, 0]);

const ASHEN_F3_SUB = new Int8Array([0, REST, REST, REST, 0, REST, REST, REST, 0, REST, REST, REST, 8, REST, REST, REST]);
const ASHEN_F3_BRASS = new Int8Array([12, REST, REST, REST, REST, REST, 15, REST, REST, REST, REST, REST, 19, REST, REST, REST]);
const ASHEN_F3_ARP = new Int8Array([24, 27, 31, 27, 32, 31, 27, 24, 24, 29, 31, 34, 36, 31, 29, 27]);
const ASHEN_F3_KICK = new Float32Array([1, 0, 0.8, 0, 0.95, 0, 0, 0, 1, 0, 0.85, 0, 0.95, 0, 0, 0]);
const ASHEN_F3_HAT = new Float32Array([0, 0.65, 0, 0, 0, 0.65, 0, 0.7, 0, 0.65, 0, 0, 0, 0.7, 0, 0.75]);

interface BossThemeConfig {
  readonly rootHz: number;
  readonly bpms: readonly [number, number, number];
  readonly filterHz: readonly [number, number, number];
  readonly filterQ: readonly [number, number, number];
}

const BOSS_THEMES: Readonly<Record<TidebringerId, BossThemeConfig>> = {
  'tidebringer-ironspine': {
    rootHz: 55.0,
    bpms: [118, 124, 132],
    filterHz: [950, 1550, 2300],
    filterQ: [1.5, 2.0, 2.4],
  },
  'tidebringer-veilcaster': {
    rootHz: 73.4,
    bpms: [122, 128, 136],
    filterHz: [1150, 1850, 2650],
    filterQ: [1.8, 2.4, 2.6],
  },
  'tidebringer-breachfang': {
    rootHz: 46.25,
    bpms: [132, 140, 148],
    filterHz: [1250, 2000, 2850],
    filterQ: [1.8, 2.6, 2.8],
  },
  'tidebringer-ashencrown': {
    rootHz: 36.7,
    bpms: [126, 136, 146],
    filterHz: [1200, 2150, 3200],
    filterQ: [1.4, 1.9, 2.2],
  },
};

function clamp01(value: number): number {
  if (!Number.isFinite(value) || value <= 0) {
    return 0;
  }
  if (value >= 1) {
    return 1;
  }
  return value;
}

function clampFinite(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) {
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

function safeExpValue(value: number): number {
  if (!Number.isFinite(value) || value < MIN_EXP_VALUE) {
    return MIN_EXP_VALUE;
  }
  return value;
}

function safeVoicePeak(value: number): number {
  if (!Number.isFinite(value) || value < MIN_EXP_VALUE) {
    return MIN_EXP_VALUE;
  }
  if (value > MAX_VOICE_PEAK_GAIN) {
    return MAX_VOICE_PEAK_GAIN;
  }
  return value;
}

function safeFreqHz(hz: number, maxFreqHz: number): number {
  const upper =
    Number.isFinite(maxFreqHz) && maxFreqHz > MIN_FREQ_HZ ? maxFreqHz : MAX_AUDIO_FREQ_HZ;
  if (!Number.isFinite(hz) || hz < MIN_FREQ_HZ) {
    return MIN_FREQ_HZ;
  }
  if (hz > upper) {
    return upper;
  }
  return hz;
}

function getContextMaxFreqHz(ctx: AudioContextLike | null): number {
  const sr = ctx?.sampleRate ?? 44100;
  if (!Number.isFinite(sr) || sr < 1000) {
    return MAX_AUDIO_FREQ_HZ;
  }
  const nyquistSafe = sr * 0.45;
  if (nyquistSafe < MIN_FREQ_HZ + 10) {
    return MIN_FREQ_HZ + 10;
  }
  return nyquistSafe > MAX_AUDIO_FREQ_HZ ? MAX_AUDIO_FREQ_HZ : nyquistSafe;
}

function semitoneHz(rootHz: number, semitones: number): number {
  const idx = semitones + SEMITONE_TABLE_OFFSET;
  if (idx >= 0 && idx < SEMITONE_RATIOS.length) {
    const ratio = SEMITONE_RATIOS[idx];
    if (ratio !== undefined) {
      return rootHz * ratio;
    }
  }
  return rootHz * Math.pow(2, semitones / 12);
}

function hashSeed(seed: number): number {
  const normalized = Number.isFinite(seed) ? Math.trunc(seed) : DEFAULT_MUSIC_SEED;
  let state = ((normalized >>> 0) ^ 0x9e3779b9) >>> 0;
  state = Math.imul(state ^ (state >>> 16), 0x85ebca6b) >>> 0;
  state = Math.imul(state ^ (state >>> 13), 0xc2b2ae35) >>> 0;
  return (state ^ (state >>> 16)) >>> 0;
}

function sanitizeBossId(id: TidebringerId | string | null | undefined): TidebringerId | null {
  if (typeof id !== 'string' || id.length === 0) {
    return null;
  }
  if (
    id === 'tidebringer-ironspine' ||
    id === 'tidebringer-veilcaster' ||
    id === 'tidebringer-breachfang' ||
    id === 'tidebringer-ashencrown'
  ) {
    return id;
  }
  const normalized = id.trim().toLowerCase();
  if (normalized.length === 0) {
    return null;
  }
  if (
    normalized === 'tidebringer-ashencrown' ||
    normalized === 'tidebringer-sovereign' ||
    normalized === 'ash_warden_4' ||
    normalized.includes('终烬') ||
    normalized.includes('烬渊')
  ) {
    return 'tidebringer-ashencrown';
  }
  if (
    normalized === 'tidebringer-breachfang' ||
    normalized === 'tidebringer-abyssal' ||
    normalized === 'ash_warden_3' ||
    normalized.includes('蚀壁') ||
    normalized.includes('蚀骨')
  ) {
    return 'tidebringer-breachfang';
  }
  if (
    normalized === 'tidebringer-veilcaster' ||
    normalized === 'tidebringer-slagcore' ||
    normalized === 'ash_warden_2' ||
    normalized.includes('灰幕') ||
    normalized.includes('焦铁')
  ) {
    return 'tidebringer-veilcaster';
  }
  if (
    normalized === 'tidebringer-ironspine' ||
    normalized === 'ash_warden_1' ||
    normalized.includes('铁脊') ||
    normalized.includes('裂灰') ||
    normalized.includes('重甲')
  ) {
    return 'tidebringer-ironspine';
  }
  return null;
}

function sanitizeBossForm(form: number): 1 | 2 | 3 {
  if (!Number.isFinite(form) || form <= 1) {
    return 1;
  }
  if (form >= 3) {
    return 3;
  }
  return 2;
}

function resolveApproachingBossRootHz(tide: number, activeBossId: TidebringerId | null): number {
  if (activeBossId !== null) {
    return BOSS_THEMES[activeBossId].rootHz;
  }
  if (Number.isFinite(tide) && tide > 0) {
    if (tide <= 7) {
      return 55.0;
    }
    if (tide <= 12) {
      return 73.4;
    }
    if (tide <= 17) {
      return 46.25;
    }
    if (tide <= 20) {
      return 36.7;
    }
    const cycle = (Math.floor(Math.trunc(tide) / 5) - 1) & 3;
    if (cycle === 0) {
      return 55.0;
    }
    if (cycle === 1) {
      return 73.4;
    }
    if (cycle === 2) {
      return 46.25;
    }
    return 36.7;
  }
  return 55.0;
}

function resolveEndlessRatio(tide: number): number {
  return tide > ENDLESS_START_TIDE
    ? clamp01((tide - ENDLESS_START_TIDE) / ENDLESS_ESCALATION_SPAN_TIDES)
    : 0;
}

function resolveCombatBpm(tide: number): number {
  const safeTide = clampFinite(tide, 1, 10000, 1);
  if (safeTide <= ENDLESS_START_TIDE) {
    return 108 + ((safeTide - 1) / 19) * 16;
  }
  return 124 + resolveEndlessRatio(safeTide) * ENDLESS_COMBAT_MAX_BPM_BONUS;
}

function sanitizeVoiceStartTime(startTime: number): number {
  if (!Number.isFinite(startTime) || startTime < 0) {
    return 0;
  }
  return startTime > MAX_SAFE_VOICE_START_SEC ? MAX_SAFE_VOICE_START_SEC : startTime;
}

function sanitizeVoicePan(pan: number | undefined): number {
  if (pan === undefined || !Number.isFinite(pan)) {
    return 0;
  }
  const clamped =
    pan <= -MAX_SPATIAL_PAN ? -MAX_SPATIAL_PAN : pan >= MAX_SPATIAL_PAN ? MAX_SPATIAL_PAN : pan;
  if (Math.abs(clamped) < SPATIAL_PAN_DEADZONE) {
    return 0;
  }
  return clamped;
}

function resolveBossSweepPan(step: number): number {
  const len = BOSS_STEREO_SWEEP_PANS.length;
  const idx = ((step % len) + len) % len;
  return BOSS_STEREO_SWEEP_PANS[idx] ?? 0;
}

function disconnectVoiceNodes(voice: ActiveMusicVoice): void {
  safeDisconnect(voice.source);
  safeDisconnect(voice.filter);
  safeDisconnect(voice.gain);
  safeDisconnect(voice.panner);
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
    // Ignore sources that have not started or already stopped.
  }
}

function safeStopAt(source: { stop(when?: number): void } | null | undefined, when: number): void {
  if (!source) {
    return;
  }
  try {
    source.stop(when);
  } catch {
    // Ignore sources that have not started or already stopped.
  }
}

function safeClearOnEnded(
  source: OscillatorNodeLike | AudioBufferSourceNodeLike | null | undefined,
): void {
  if (!source) {
    return;
  }
  try {
    source.onended = null;
  } catch {
    // Ignore read-only or closed source onended setter errors.
  }
}

function isMusicExpiryPoisoned(voice: ActiveMusicVoice): boolean {
  const exp = voice.expiresAtSec;
  const start = voice.startedAtSec;
  return (
    !Number.isFinite(exp) ||
    exp < 0 ||
    exp > MAX_SAFE_MUSIC_VOICE_END_SEC ||
    !Number.isFinite(start) ||
    start < 0 ||
    start > MAX_SAFE_AUDIO_TIME_SEC ||
    exp < start
  );
}

function isMusicEndPoisoned(voice: ActiveMusicVoice): boolean {
  const end = voice.endTimeSec;
  return (
    !Number.isFinite(end) ||
    end < 0 ||
    end > MAX_SAFE_MUSIC_VOICE_END_SEC ||
    end < voice.startedAtSec
  );
}

function isEarlierMusicExpiry(candidate: ActiveMusicVoice, current: ActiveMusicVoice): boolean {
  const candPoisoned = isMusicExpiryPoisoned(candidate) || isMusicEndPoisoned(candidate);
  const currPoisoned = isMusicExpiryPoisoned(current) || isMusicEndPoisoned(current);
  if (candPoisoned !== currPoisoned) {
    return candPoisoned;
  }
  if (candPoisoned) {
    return false;
  }
  return candidate.expiresAtSec < current.expiresAtSec;
}

function isBetterActiveMusicVictim(
  candidate: ActiveMusicVoice,
  current: ActiveMusicVoice,
): boolean {
  const candPoisoned = isMusicExpiryPoisoned(candidate) || isMusicEndPoisoned(candidate);
  const currPoisoned = isMusicExpiryPoisoned(current) || isMusicEndPoisoned(current);
  if (candPoisoned !== currPoisoned) {
    return candPoisoned;
  }
  if (candPoisoned) {
    return false;
  }
  if (candidate.priority !== current.priority) {
    return candidate.priority < current.priority;
  }
  return candidate.expiresAtSec < current.expiresAtSec;
}

export class ProceduralMusicEngine {
  private readonly baseSeed: number;
  private rngState: number;

  private musicVolume: number;
  private musicEnabled: boolean;
  private spatialPanEnabled = true;
  private disposed = false;

  // Lazily created audio subgraph references
  private ctx: AudioContextLike | null = null;
  private masterGain: AudioNodeLike | null = null;
  private whiteBuf: AudioBufferLike | null = null;
  private pinkBuf: AudioBufferLike | null = null;
  private musicFilter: BiquadFilterNodeLike | null = null;
  private musicDuckGain: GainNodeLike | null = null;
  private musicBus: GainNodeLike | null = null;

  // Preallocated fixed voice pool + FIFO free queue (zero per-note object/closure allocation)
  private readonly voicePool: ActiveMusicVoice[];
  private readonly freeVoiceQueue: ActiveMusicVoice[];
  private freeVoiceHead = 0;
  private freeVoiceTail = 0;
  private freeVoiceCount = 0;

  // Flat active & fading voice arrays managed with swap-pop pruning
  private readonly activeVoices: ActiveMusicVoice[] = [];
  private readonly fadingVoices: ActiveMusicVoice[] = [];
  private pendingPreemptVictim: ActiveMusicVoice | null = null;

  // Musical state
  private currentMode: MusicMode = 'silent';
  private currentClimaxAct: ClimaxOutroAct = 'idle';
  private currentBossId: TidebringerId | null = null;
  private currentBossForm: 1 | 2 | 3 = 1;
  private currentBpm = 0;
  private currentModeMixGain = 0;
  private playing = false;
  private suspended = false;
  private defeatPadTriggered = false;
  private prevTurretOverheated = false;
  private lastOverheatRecoverySec = Number.NEGATIVE_INFINITY;
  private overheatRecoveryPanSign: -1 | 1 = 1;
  private lastTideClearCadenceSec = Number.NEGATIVE_INFINITY;

  // Sequencer timeline
  private nextStepTime = -1;
  private stepIndex = 0;
  private barIndex = 0;
  private lastUpdateNowSec = 0;
  private highWaterNowSec = 0;
  private lastCtxTime = 0;
  private highWaterCtxTime = 0;

  // Scratch fields populated by scheduleADREnvelope (zero per-voice heap allocation)
  private lastAdrPeak = MIN_EXP_VALUE;
  private lastAdrAttackEnd = 0;
  private lastAdrSustainEnd = 0;
  private lastAdrExpEnd = 0;
  private lastAdrEndTime = 0;

  // Piecewise-linear ramp tracker: musicBus.gain
  private busRampStartTime = 0;
  private busRampStartGain = 0;
  private busRampEndTime = 0;
  private busRampEndGain = 0;
  private busLastTargetGain = 0;

  // Piecewise-linear ramp tracker: musicFilter.frequency
  private filterRampStartTime = 0;
  private filterRampStartHz = 1200;
  private filterRampEndTime = 0;
  private filterRampEndHz = 1200;
  private filterLastTargetHz = 1200;

  // Piecewise-linear ramp tracker: musicFilter.Q
  private qRampStartTime = 0;
  private qRampStartVal = 1.0;
  private qRampEndTime = 0;
  private qRampEndVal = 1.0;
  private qLastTargetVal = 1.0;

  // Piecewise-linear 3-segment envelope tracker: musicDuckGain.gain
  private duckStartTime = 0;
  private duckStartGain = 1.0;
  private duckAttackEndTime = 0;
  private duckTargetGain = 1.0;
  private duckHoldEndTime = 0;
  private duckReleaseEndTime = 0;

  constructor(options?: ProceduralMusicEngineOptions) {
    const opts = options !== null && typeof options === 'object' ? options : undefined;
    this.baseSeed = hashSeed(opts?.seed ?? DEFAULT_MUSIC_SEED);
    this.rngState = this.baseSeed;
    this.musicVolume = clampFinite(
      opts?.musicVolume ?? DEFAULT_MUSIC_VOLUME,
      0,
      1,
      DEFAULT_MUSIC_VOLUME,
    );
    this.musicEnabled = Boolean(opts?.musicEnabled ?? true);
    this.spatialPanEnabled = Boolean(opts?.spatialPanEnabled ?? true);

    this.voicePool = new Array<ActiveMusicVoice>(MUSIC_VOICE_POOL_CAPACITY);
    this.freeVoiceQueue = new Array<ActiveMusicVoice>(MUSIC_VOICE_POOL_CAPACITY);
    for (let i = 0; i < MUSIC_VOICE_POOL_CAPACITY; i += 1) {
      const voice = this.createPooledVoice();
      this.voicePool[i] = voice;
      this.freeVoiceQueue[i] = voice;
    }
    this.freeVoiceHead = 0;
    this.freeVoiceTail = 0;
    this.freeVoiceCount = MUSIC_VOICE_POOL_CAPACITY;
  }

  isGraphInitialized(): boolean {
    return (
      !this.disposed &&
      this.ctx !== null &&
      this.ctx.state !== 'closed' &&
      this.musicFilter !== null &&
      this.musicDuckGain !== null &&
      this.musicBus !== null
    );
  }

  attachGraphIfNeeded(
    ctx: AudioContextLike,
    masterGain: AudioNodeLike,
    whiteBuf: AudioBufferLike | null,
    pinkBuf: AudioBufferLike | null,
    nowSec?: number,
  ): boolean {
    return this.attachGraphInternal(
      ctx,
      masterGain,
      whiteBuf,
      pinkBuf,
      nowSec,
      this.musicEnabled ? this.musicVolume : 0,
      1200,
      1.0,
    );
  }

  setVolume(volume: number): number {
    if (Number.isFinite(volume)) {
      this.musicVolume = clamp01(volume);
    }
    if (this.musicVolume <= 0) {
      this.playing = false;
      this.currentMode = 'silent';
      this.currentBpm = 0;
      this.currentBossId = null;
      this.currentBossForm = 1;
      this.currentModeMixGain = 0;
      this.nextStepTime = -1;
      this.resetOverheatRecoveryState();
      if (this.isGraphInitialized()) {
        const now = this.resolveNowSec();
        if (this.ctx !== null && this.ctx.state === 'running') {
          if (!this.suspended && this.busLastTargetGain > 0) {
            this.rampBusGain(0, 0.025, now, true);
          }
          this.stopAllVoicesWithFade(now);
        } else {
          this.snapBusGainZero(now);
          this.stopAllVoicesImmediate();
        }
      } else {
        this.stopAllVoicesImmediate();
      }
      return this.musicVolume;
    }
    if (
      this.isGraphInitialized() &&
      this.ctx !== null &&
      this.ctx.state === 'running' &&
      !this.suspended &&
      this.musicEnabled
    ) {
      const target = this.musicVolume * this.currentModeMixGain;
      if (target > 0 || this.busLastTargetGain > 0) {
        this.rampBusGain(target, 0.04, this.resolveNowSec(), true);
      }
    }
    return this.musicVolume;
  }

  getVolume(): number {
    return this.musicVolume;
  }

  setEnabled(enabled: boolean): void {
    const next = Boolean(enabled);
    if (next === this.musicEnabled) {
      return;
    }
    this.musicEnabled = next;
    if (!next) {
      this.playing = false;
      this.currentMode = 'silent';
      this.currentBpm = 0;
      this.currentBossId = null;
      this.currentBossForm = 1;
      this.currentModeMixGain = 0;
      this.nextStepTime = -1;
      this.resetOverheatRecoveryState();
      if (this.isGraphInitialized()) {
        const now = this.resolveNowSec();
        if (this.ctx !== null && this.ctx.state === 'running') {
          if (!this.suspended && this.busLastTargetGain > 0) {
            this.rampBusGain(0, 0.025, now, true);
          }
          this.stopAllVoicesWithFade(now);
        } else {
          this.snapBusGainZero(now);
          this.stopAllVoicesImmediate();
        }
      } else {
        this.stopAllVoicesImmediate();
      }
    }
  }

  isEnabled(): boolean {
    return this.musicEnabled;
  }

  setSpatialPanEnabled(enabled: boolean): void {
    const next = Boolean(enabled);
    this.spatialPanEnabled = next;
    if (!next && this.isGraphInitialized() && this.ctx !== null && this.ctx.state !== 'closed') {
      const now = this.resolveNowSec();
      const running = this.ctx.state === 'running';
      this.recenterVoiceListPanners(this.activeVoices, now, running);
      this.recenterVoiceListPanners(this.fadingVoices, now, running);
    }
  }

  private recenterVoiceListPanners(
    voices: readonly ActiveMusicVoice[],
    nowSec: number,
    running: boolean,
  ): void {
    for (let i = 0; i < voices.length; i += 1) {
      const voice = voices[i];
      const panner = voice?.panner;
      if (voice === undefined || panner === null || panner === undefined || voice.panRecentered) {
        continue;
      }
      voice.panRecentered = true;
      try {
        const param = panner.pan;
        param.cancelScheduledValues(nowSec);
        if (running && voice.startedAtSec <= nowSec) {
          const currentPan = Number.isFinite(param.value) ? param.value : 0;
          param.setValueAtTime(currentPan, nowSec);
          param.linearRampToValueAtTime(0, nowSec + 0.015);
        } else {
          param.setValueAtTime(0, nowSec);
          param.value = 0;
        }
      } catch {
        // Ignore closed or invalid context state.
      }
    }
  }

  isSpatialPanEnabled(): boolean {
    return this.spatialPanEnabled;
  }

  suspend(nowSec: number): void {
    const safeNow = this.sanitizeTime(nowSec);
    this.observeTimeline(safeNow);
    const alreadySuspended = this.suspended;
    this.suspended = true;
    this.playing = false;
    this.currentMode = 'silent';
    this.currentBpm = 0;
    this.currentBossId = null;
    this.currentBossForm = 1;
    this.currentModeMixGain = 0;
    this.nextStepTime = -1;
    this.resetOverheatRecoveryState();
    if (this.isGraphInitialized()) {
      const ctx = this.ctx;
      const pruneNow =
        ctx !== null &&
        ctx.state !== 'closed' &&
        Number.isFinite(ctx.currentTime) &&
        ctx.currentTime >= 0
          ? Math.min(safeNow, ctx.currentTime)
          : safeNow;
      this.pruneExpiredVoices(pruneNow);
      if (ctx !== null && ctx.state === 'running') {
        this.stopAllVoicesWithFade(safeNow);
        this.rampBusGain(
          0,
          0.025,
          safeNow,
          !alreadySuspended || this.busLastTargetGain > 0,
        );
      } else {
        this.stopAllVoicesImmediate();
        this.snapBusGainZero(safeNow);
      }
    } else {
      this.stopAllVoicesImmediate();
    }
  }

  reset(keepSuspended = false): void {
    const nextSuspended = Boolean(keepSuspended);
    const hadNonZeroBusTarget = this.busLastTargetGain > 0;
    const resetNow =
      this.ctx !== null &&
      this.ctx.state !== 'closed' &&
      Number.isFinite(this.ctx.currentTime) &&
      this.ctx.currentTime >= 0
        ? Math.min(this.ctx.currentTime, MAX_SAFE_INPUT_TIME_SEC)
        : 0;
    const timelineHighWater = Math.max(
      this.lastUpdateNowSec,
      this.highWaterNowSec,
      this.lastCtxTime,
      this.highWaterCtxTime,
    );
    const clockRegressed = resetNow < timelineHighWater - BACKWARDS_CLOCK_THRESHOLD_SEC;
    const maxHz = this.ctx !== null ? getContextMaxFreqHz(this.ctx) : MAX_AUDIO_FREQ_HZ;
    const liveBusGain = clockRegressed ? 0 : this.sampleBusGain(resetNow);
    const liveDuckGain = clockRegressed ? 1.0 : this.sampleDuckGain(resetNow);
    const liveFilterHz = clockRegressed
      ? safeFreqHz(this.filterLastTargetHz, maxHz)
      : this.sampleFilterHz(resetNow, maxHz);
    const liveFilterQ = clockRegressed
      ? clampFinite(this.qLastTargetVal, 0.5, 8, 1.0)
      : this.sampleFilterQ(resetNow);
    const filterSweeping =
      !clockRegressed && (this.filterRampEndTime > resetNow || this.qRampEndTime > resetNow);
    const canFadeLiveGraph =
      !clockRegressed &&
      this.isGraphInitialized() &&
      this.ctx !== null &&
      this.ctx.state === 'running';

    if (canFadeLiveGraph) {
      this.stopAllVoicesWithFade(resetNow);
    } else {
      this.stopAllVoicesImmediate();
    }
    this.rngState = this.baseSeed;
    this.currentMode = 'silent';
    this.currentClimaxAct = 'idle';
    this.currentBossId = null;
    this.currentBossForm = 1;
    this.currentBpm = 0;
    this.currentModeMixGain = 0;
    this.playing = false;
    this.suspended = nextSuspended;
    this.defeatPadTriggered = false;
    this.resetOverheatRecoveryState();
    this.lastTideClearCadenceSec = Number.NEGATIVE_INFINITY;
    this.nextStepTime = -1;
    this.stepIndex = 0;
    this.barIndex = 0;

    this.lastUpdateNowSec = resetNow;
    this.highWaterNowSec = resetNow;
    this.lastCtxTime = resetNow;
    this.highWaterCtxTime = resetNow;

    const shouldRampDuckToUnity = canFadeLiveGraph && liveDuckGain < 0.999;
    if (shouldRampDuckToUnity) {
      this.duckStartTime = resetNow;
      this.duckStartGain = liveDuckGain;
      this.duckAttackEndTime = resetNow;
      this.duckTargetGain = liveDuckGain;
      this.duckHoldEndTime = resetNow;
      this.duckReleaseEndTime = resetNow + 0.02;
    } else {
      this.resetDuckTracker(resetNow);
    }

    const graphActive =
      this.isGraphInitialized() && this.ctx !== null && this.ctx.state !== 'closed';
    const preserveActiveSuspendFade =
      canFadeLiveGraph &&
      nextSuspended &&
      !hadNonZeroBusTarget &&
      this.busRampEndTime > resetNow &&
      liveBusGain > 0.002;

    const shouldRampBusToZero =
      canFadeLiveGraph && (!nextSuspended || hadNonZeroBusTarget);
    const shouldSnapBusZero =
      graphActive && !canFadeLiveGraph;

    if (preserveActiveSuspendFade) {
      this.filterRampStartTime = resetNow;
      this.filterRampStartHz = liveFilterHz;
      this.filterRampEndTime = resetNow;
      this.filterRampEndHz = liveFilterHz;
      this.filterLastTargetHz = liveFilterHz;
      this.qRampStartTime = resetNow;
      this.qRampStartVal = liveFilterQ;
      this.qRampEndTime = resetNow;
      this.qRampEndVal = liveFilterQ;
      this.qLastTargetVal = liveFilterQ;
    } else {
      this.resetRampTrackers(
        resetNow,
        shouldRampBusToZero ? liveBusGain : 0,
        liveFilterHz,
        liveFilterQ,
      );
    }

    if (graphActive) {
      if (this.musicFilter !== null && (clockRegressed || filterSweeping)) {
        try {
          this.musicFilter.frequency.cancelScheduledValues(resetNow);
          this.musicFilter.frequency.setValueAtTime(liveFilterHz, resetNow);
          this.musicFilter.frequency.value = liveFilterHz;
          this.musicFilter.Q.cancelScheduledValues(resetNow);
          this.musicFilter.Q.setValueAtTime(liveFilterQ, resetNow);
          this.musicFilter.Q.value = liveFilterQ;
        } catch {
          // Ignore closed or invalid context state.
        }
      }
      try {
        if (this.musicDuckGain !== null) {
          this.musicDuckGain.gain.cancelScheduledValues(resetNow);
          if (shouldRampDuckToUnity) {
            this.musicDuckGain.gain.setValueAtTime(liveDuckGain, resetNow);
            this.musicDuckGain.gain.linearRampToValueAtTime(1.0, resetNow + 0.02);
          } else {
            this.musicDuckGain.gain.setValueAtTime(1.0, resetNow);
            this.musicDuckGain.gain.value = 1.0;
          }
        }
      } catch {
        this.resetDuckTracker(resetNow);
      }
      if (shouldRampBusToZero) {
        this.rampBusGain(0, 0.02, resetNow, true);
      } else if (shouldSnapBusZero) {
        this.snapBusGainZero(resetNow);
      }
    }
  }

  triggerDuck(
    depthGain: number,
    attackSec: number,
    holdSec: number,
    releaseSec: number,
    nowSec: number,
  ): void {
    if (this.disposed) {
      return;
    }
    const safeNow = this.sanitizeTime(nowSec);
    this.observeTimeline(safeNow);
    const safeDepth = clampFinite(depthGain, 0, 1, 0.35);
    const safeAttack = clampFinite(attackSec, 0.001, 10, 0.02);
    const safeHold = clampFinite(holdSec, 0, 30, 0.15);
    const safeRelease = clampFinite(releaseSec, 0.005, 15, 0.4);

    const current = this.sampleDuckGain(safeNow);
    const attackEnd = safeNow + safeAttack;
    const holdEnd = attackEnd + safeHold;
    const releaseEnd = holdEnd + safeRelease;

    this.duckStartTime = safeNow;
    this.duckStartGain = current;
    this.duckAttackEndTime = attackEnd;
    this.duckTargetGain = safeDepth;
    this.duckHoldEndTime = holdEnd;
    this.duckReleaseEndTime = releaseEnd;

    if (this.musicDuckGain !== null && this.ctx !== null && this.ctx.state !== 'closed') {
      try {
        const param = this.musicDuckGain.gain;
        param.cancelScheduledValues(safeNow);
        param.setValueAtTime(current, safeNow);
        param.linearRampToValueAtTime(safeDepth, attackEnd);
        if (holdEnd > attackEnd) {
          param.setValueAtTime(safeDepth, holdEnd);
        }
        param.linearRampToValueAtTime(1.0, releaseEnd);
      } catch {
        // Degrade gracefully without throwing into gameplay loop.
      }
    }
  }

  getTelemetry(): MusicTelemetrySnapshot {
    if (this.ctx !== null && this.ctx.state === 'closed') {
      this.teardownGraphImmediate();
    }
    const now = this.resolveNowSec();
    if (this.isGraphInitialized()) {
      this.pruneExpiredVoices(now);
    }
    const initialized = this.isGraphInitialized();
    const isPlaying =
      initialized &&
      !this.disposed &&
      !this.suspended &&
      this.musicEnabled &&
      this.musicVolume > 0 &&
      this.ctx !== null &&
      this.ctx.state === 'running' &&
      this.playing;

    if (initialized) {
      return {
        initialized,
        playing: isPlaying,
        mode: this.currentMode,
        bossId: this.currentBossId,
        bossForm: this.currentBossForm,
        bpm: this.currentBpm,
        musicVolume: this.musicVolume,
        musicEnabled: this.musicEnabled,
        activeMusicVoices: this.activeVoices.length,
        duckGain: this.sampleDuckGain(now),
        spatialPanEnabled: this.spatialPanEnabled,
      };
    }

    return {
      initialized,
      playing: isPlaying,
      mode: this.currentMode,
      bossId: this.currentBossId,
      bossForm: this.currentBossForm,
      bpm: this.currentBpm,
      musicVolume: this.musicVolume,
      musicEnabled: this.musicEnabled,
      activeMusicVoices: this.activeVoices.length,
      duckGain: this.sampleDuckGain(now),
    };
  }

  update(
    ctx: AudioContextLike,
    masterGain: AudioNodeLike,
    whiteBuf: AudioBufferLike | null,
    pinkBuf: AudioBufferLike | null,
    state: MusicStateInput,
    nowSec: number,
  ): void {
    if (
      this.disposed ||
      !ctx ||
      typeof ctx !== 'object' ||
      !masterGain ||
      typeof masterGain !== 'object' ||
      !state ||
      typeof state !== 'object'
    ) {
      return;
    }

    if (this.ctx !== null && this.ctx.state === 'closed') {
      this.teardownGraphImmediate();
    }
    if (ctx.state === 'closed') {
      return;
    }

    // Hard silent guards: zero node allocations when hidden, disabled, muted, or non-running.
    if (state.tabHidden) {
      this.suspend(nowSec);
      return;
    }

    const switchingContext = this.ctx !== null && this.ctx !== ctx;
    if (!this.musicEnabled || this.musicVolume <= 0) {
      const guardNow = this.sanitizeTime(nowSec);
      if (!switchingContext) {
        this.observeTimeline(guardNow, ctx);
      }
      this.playing = false;
      this.currentMode = 'silent';
      this.currentBpm = 0;
      this.currentBossId = null;
      this.currentBossForm = 1;
      this.currentModeMixGain = 0;
      this.nextStepTime = -1;
      this.resetOverheatRecoveryState();
      if (this.isGraphInitialized() && this.ctx !== null && this.ctx.state !== 'closed') {
        const pruneNow =
          Number.isFinite(this.ctx.currentTime) && this.ctx.currentTime >= 0
            ? Math.min(guardNow, this.ctx.currentTime)
            : guardNow;
        this.pruneExpiredVoices(pruneNow);
        this.rampBusGain(0, 0.025, guardNow, false);
      }
      return;
    }

    if (ctx.state !== 'running') {
      const guardNow = this.sanitizeTime(nowSec);
      if (!switchingContext) {
        this.observeTimeline(guardNow, ctx);
      }
      this.playing = false;
      this.nextStepTime = -1;
      this.resetOverheatRecoveryState();
      if (this.isGraphInitialized()) {
        const pruneNow =
          this.ctx !== null &&
          this.ctx.state !== 'closed' &&
          Number.isFinite(this.ctx.currentTime) &&
          this.ctx.currentTime >= 0
            ? Math.min(guardNow, this.ctx.currentTime)
            : guardNow;
        this.pruneExpiredVoices(pruneNow);
      }
      return;
    }

    const safeNow = this.sanitizeUpdateTime(nowSec, ctx);
    if (!switchingContext) {
      this.observeTimeline(safeNow, ctx);
    }

    // Resolve adaptive mode & target mix/filter/BPM scalars (zero object allocation).
    const bossId = sanitizeBossId(state.activeBossId);
    const bossForm = sanitizeBossForm(state.activeBossForm);
    const intensity = clamp01(state.combatIntensity);
    const bossWarnProgress = clamp01(state.bossWarningProgress);
    const bossHpRatio = clamp01(state.activeBossHpRatio);
    const sanitizedTide = clampFinite(state.tide, 1, 10000, 1);
    const clampedTide = sanitizedTide > 20 ? 20 : sanitizedTide;

    let mode: MusicMode;
    let modeMixGain: number;
    let targetFilterHz: number;
    let targetFilterQ: number;
    let targetBpm: number;
    let resolvedBossId: TidebringerId | null = null;
    let resolvedBossForm: 1 | 2 | 3 = 1;

    if (state.armoryOpen) {
      mode = 'armory';
      modeMixGain = state.showcaseOpen ? 0.08 : 0.42;
      targetFilterHz = state.showcaseOpen ? 340 : 420;
      targetFilterQ = 1.1;
      targetBpm = 72;
    } else if (state.climaxOutroAct === 'detonation') {
      mode = 'climax_outro';
      modeMixGain = 0.05;
      targetFilterHz = 380;
      targetFilterQ = 1.0;
      targetBpm = 0;
    } else if (state.climaxOutroAct === 'tide_recede') {
      mode = 'climax_outro';
      modeMixGain = 0.62;
      targetFilterHz = 1450;
      targetFilterQ = 0.85;
      targetBpm = 68;
    } else if (state.phase === 'victory') {
      mode = 'victory';
      modeMixGain = 0.58;
      targetFilterHz = 1350;
      targetFilterQ = 0.85;
      targetBpm = 72;
    } else if (state.phase === 'defeat') {
      mode = 'defeat';
      modeMixGain = 0.5;
      targetFilterHz = 380;
      targetFilterQ = 0.9;
      targetBpm = 0;
    } else if (state.phase === 'upgrade' || state.phase === 'intermission') {
      mode = 'intermission';
      modeMixGain = 0.55;
      targetFilterHz = 520;
      targetFilterQ = 1.0;
      targetBpm = 84;
    } else if (state.bossWarningActive || state.phase === 'boss_intro') {
      mode = 'boss_warning';
      modeMixGain = 0.78 + bossWarnProgress * 0.14;
      targetFilterHz = 360 + bossWarnProgress * 1640;
      targetFilterQ = 1.6 + bossWarnProgress * 1.2;
      targetBpm = 116 + bossWarnProgress * 36;
    } else if (bossId !== null) {
      mode = 'boss';
      resolvedBossId = bossId;
      resolvedBossForm = bossForm;
      const theme = BOSS_THEMES[bossId];
      const formIdx = bossForm - 1;
      modeMixGain = formIdx === 2 ? 0.96 : formIdx === 1 ? 0.91 : 0.86;
      const baseFilter = theme.filterHz[formIdx] ?? 1200;
      const hpBoost =
        bossId === 'tidebringer-ashencrown' && bossForm === 3 ? 0 : (1 - bossHpRatio) * 100;
      const rawFilter = baseFilter + hpBoost;
      targetFilterHz = state.turretOverheated ? rawFilter * 0.85 : rawFilter;
      targetFilterQ = theme.filterQ[formIdx] ?? 1.8;
      targetBpm = theme.bpms[formIdx] ?? 124;
    } else {
      mode = 'combat';
      const endlessRatio = resolveEndlessRatio(sanitizedTide);
      modeMixGain = 0.84 + intensity * 0.12;
      if (state.turretOverheated) {
        targetFilterHz = 480;
        targetFilterQ = 1.4;
      } else {
        const baseFilterHz = 650 + intensity * 1550;
        targetFilterHz =
          endlessRatio > 0
            ? Math.min(
                ENDLESS_COMBAT_MAX_FILTER_HZ,
                getContextMaxFreqHz(ctx),
                baseFilterHz + endlessRatio * ENDLESS_COMBAT_MAX_FILTER_BONUS_HZ,
              )
            : baseFilterHz;
        targetFilterQ = 1.2 + intensity * 0.5;
      }
      targetBpm = resolveCombatBpm(sanitizedTide);
    }

    const redlineActive =
      Boolean(state.turretInRedline) &&
      !state.turretOverheated &&
      (mode === 'combat' || mode === 'boss');
    if (redlineActive) {
      const redlineCapHz = Math.min(REDLINE_MAX_FILTER_HZ, getContextMaxFreqHz(ctx));
      targetFilterHz = Math.min(redlineCapHz, targetFilterHz * REDLINE_FILTER_LIFT_MULT);
    }

    const bunkerCriticalActive =
      Boolean(state.bunkerCritical) && (mode === 'combat' || mode === 'boss');
    if (bunkerCriticalActive) {
      targetBpm = Math.min(BUNKER_CRITICAL_MAX_BPM, targetBpm * BUNKER_CRITICAL_BPM_MULT);
    }

    if (state.showcaseOpen && !state.armoryOpen) {
      modeMixGain *= 0.1;
    }

    const targetBusGain = clamp01(this.musicVolume * modeMixGain);
    const sameGraph =
      this.isGraphInitialized() && this.ctx === ctx && this.masterGain === masterGain;
    const attached = this.attachGraphInternal(
      ctx,
      masterGain,
      whiteBuf,
      pinkBuf,
      safeNow,
      targetBusGain,
      targetFilterHz,
      targetFilterQ,
    );
    if (!attached) {
      this.playing = false;
      this.resetOverheatRecoveryState();
      return;
    }

    const prevMode = this.currentMode;
    const prevClimaxAct = this.currentClimaxAct;
    const prevBossId = this.currentBossId;
    const prevBossForm = this.currentBossForm;
    const prevOverheated = this.prevTurretOverheated;
    const wasSuspended = this.suspended;
    const wasPlaying = this.playing;
    const modeChanged = prevMode !== mode || (mode === 'climax_outro' && prevClimaxAct !== state.climaxOutroAct);

    this.suspended = false;
    this.currentMode = mode;
    this.currentClimaxAct = state.climaxOutroAct;
    this.currentBossId = resolvedBossId;
    this.currentBossForm = resolvedBossForm;
    this.currentBpm = targetBpm;
    this.currentModeMixGain = modeMixGain;
    this.prevTurretOverheated = Boolean(state.turretOverheated);

    this.pruneExpiredVoices(safeNow);

    // Smoothly ramp bus volume & filter cutoff on changes (skip redundant initial ramp on lazy create).
    if (sameGraph) {
      const busRampSec =
        mode === 'climax_outro' && state.climaxOutroAct === 'detonation'
          ? 0.04
          : mode === 'armory' && state.showcaseOpen
            ? 0.05
            : wasSuspended
              ? 0.12
              : modeChanged
                ? 0.18
                : 0.08;
      this.rampBusGain(targetBusGain, busRampSec, safeNow, modeChanged || wasSuspended);

      const filterRampSec = state.turretOverheated ? 0.08 : modeChanged ? 0.22 : 0.1;
      this.rampFilter(targetFilterHz, targetFilterQ, filterRampSec, safeNow, modeChanged);
    }

    if (mode !== 'defeat') {
      this.defeatPadTriggered = false;
    }

    // Handle non-sequenced modes first.
    if (mode === 'climax_outro' && state.climaxOutroAct === 'detonation') {
      if (modeChanged) {
        this.stopAllVoicesWithFade(safeNow);
      }
      this.nextStepTime = -1;
      this.playing = false;
      return;
    }

    if (mode === 'defeat') {
      if (!this.defeatPadTriggered) {
        this.stopAllVoicesWithFade(safeNow);
        this.defeatPadTriggered = true;
        this.triggerDefeatDecayPad(safeNow);
      }
      this.nextStepTime = -1;
      this.playing = this.activeVoices.length > 0;
      return;
    }

    // Sequenced modes: handle transition anchoring & catchup clamp.
    if (modeChanged || wasSuspended) {
      if (mode === 'armory' || mode === 'intermission' || mode === 'victory' || mode === 'climax_outro') {
        this.stepIndex = 0;
        this.barIndex = 0;
      } else if (prevMode === 'silent' || prevMode === 'defeat' || prevMode === 'armory' || prevMode === 'victory') {
        this.stepIndex = 0;
        this.barIndex = 0;
      }
      if (
        !Number.isFinite(this.nextStepTime) ||
        this.nextStepTime < safeNow ||
        this.nextStepTime > safeNow + MUSIC_LOOKAHEAD_SEC + 0.1
      ) {
        this.nextStepTime = safeNow + REANCHOR_LEAD_SEC;
      }
    }

    const safeBpm = clampFinite(targetBpm, 40, 220, 110);
    const stepDurationSec = 60 / safeBpm / 4;
    const lookaheadHorizon = safeNow + MUSIC_LOOKAHEAD_SEC;

    if (!Number.isFinite(this.nextStepTime) || this.nextStepTime < 0) {
      this.nextStepTime = safeNow + REANCHOR_LEAD_SEC;
    } else if (safeNow - this.nextStepTime > MUSIC_CATCHUP_CLAMP_SEC) {
      // Catchup clamp: prevent note storms after tab stalls or frame hitches.
      this.nextStepTime = safeNow + REANCHOR_LEAD_SEC;
    } else if (this.nextStepTime > safeNow + MUSIC_LOOKAHEAD_SEC + stepDurationSec + 0.1) {
      // Tight backwards-clock guard relative to active lookahead and step spacing.
      this.nextStepTime = safeNow + REANCHOR_LEAD_SEC;
    }

    if (
      !Number.isFinite(this.lastOverheatRecoverySec) &&
      this.lastOverheatRecoverySec !== Number.NEGATIVE_INFINITY
    ) {
      this.lastOverheatRecoverySec = Number.NEGATIVE_INFINITY;
    }
    if (
      !Number.isFinite(this.lastTideClearCadenceSec) &&
      this.lastTideClearCadenceSec !== Number.NEGATIVE_INFINITY
    ) {
      this.lastTideClearCadenceSec = Number.NEGATIVE_INFINITY;
    }

    if (
      mode === 'boss' &&
      prevMode === 'boss' &&
      !wasSuspended &&
      wasPlaying &&
      resolvedBossId !== null &&
      prevBossId === resolvedBossId &&
      resolvedBossForm > prevBossForm
    ) {
      this.triggerBossFormEscalationFill(resolvedBossId, resolvedBossForm, safeNow);
    } else if (
      prevMode === 'boss' &&
      (mode === 'combat' || mode === 'intermission') &&
      !wasSuspended &&
      wasPlaying &&
      prevBossId !== null
    ) {
      this.triggerBossDefeatResolutionCadence(prevBossId, safeNow);
    } else if (
      prevOverheated &&
      !state.turretOverheated &&
      (mode === 'combat' || mode === 'boss') &&
      (prevMode === 'combat' || prevMode === 'boss') &&
      !wasSuspended &&
      wasPlaying &&
      (safeNow - this.lastOverheatRecoverySec >= OVERHEAT_RECOVERY_COOLDOWN_SEC ||
        safeNow < this.lastOverheatRecoverySec)
    ) {
      this.triggerOverheatRecoveryLift(mode, resolvedBossId, clampedTide, safeNow);
    } else if (
      prevMode === 'combat' &&
      mode === 'intermission' &&
      !wasSuspended &&
      wasPlaying &&
      (safeNow - this.lastTideClearCadenceSec >= TIDE_CLEAR_CADENCE_COOLDOWN_SEC ||
        safeNow < this.lastTideClearCadenceSec)
    ) {
      this.triggerTideClearResolutionCadence(safeNow);
    }

    const rawStep = this.stepIndex;
    if (!Number.isFinite(rawStep) || rawStep < 0 || rawStep >= 16) {
      this.stepIndex = 0;
    } else {
      const flooredStep = Math.floor(rawStep);
      this.stepIndex = flooredStep >= 16 ? 0 : flooredStep === 0 ? 0 : flooredStep;
    }
    const rawBar = this.barIndex;
    if (!Number.isFinite(rawBar) || rawBar < 0 || rawBar > Number.MAX_SAFE_INTEGER) {
      this.barIndex = 0;
    } else {
      const flooredBar = Math.floor(rawBar);
      this.barIndex = flooredBar === 0 ? 0 : flooredBar;
    }

    const stepBossId = mode === 'boss_warning' ? bossId : resolvedBossId;
    const stepTide = mode === 'boss_warning' || mode === 'combat' ? sanitizedTide : clampedTide;
    let stepsScheduled = 0;
    while (this.nextStepTime < lookaheadHorizon && stepsScheduled < MAX_STEPS_PER_UPDATE) {
      const behindHalfStep = this.nextStepTime < safeNow - stepDurationSec * 0.5;
      const stepTime = this.nextStepTime < safeNow ? safeNow : this.nextStepTime;
      this.scheduleStep(
        mode,
        this.stepIndex,
        this.barIndex,
        stepTime,
        stepDurationSec,
        stepTide,
        intensity,
        bossWarnProgress,
        stepBossId,
        resolvedBossForm,
        state.climaxOutroAct,
        redlineActive,
        bunkerCriticalActive,
      );

      if (behindHalfStep) {
        this.nextStepTime = stepTime;
      }
      this.nextStepTime += stepDurationSec;
      this.stepIndex += 1;
      if (this.stepIndex >= 16) {
        this.stepIndex = 0;
        this.barIndex = this.barIndex >= Number.MAX_SAFE_INTEGER ? 0 : this.barIndex + 1;
      }
      stepsScheduled += 1;
    }

    this.playing = true;
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.playing = false;
    this.suspended = false;
    this.currentMode = 'silent';
    this.currentClimaxAct = 'idle';
    this.currentBossId = null;
    this.currentBossForm = 1;
    this.currentBpm = 0;
    this.currentModeMixGain = 0;
    this.nextStepTime = -1;
    this.resetOverheatRecoveryState();
    this.lastTideClearCadenceSec = Number.NEGATIVE_INFINITY;

    this.teardownGraphImmediate();
  }

  // ============================================================================
  // Subgraph Setup & Smooth Piecewise-Linear Parameter Ramping
  // ============================================================================

  private attachGraphInternal(
    ctx: AudioContextLike,
    masterGain: AudioNodeLike,
    whiteBuf: AudioBufferLike | null,
    pinkBuf: AudioBufferLike | null,
    nowSec: number | undefined,
    initialBusGain: number,
    initialFilterHz: number,
    initialFilterQ: number,
  ): boolean {
    if (
      this.disposed ||
      !ctx ||
      typeof ctx !== 'object' ||
      !masterGain ||
      typeof masterGain !== 'object'
    ) {
      return false;
    }
    if (ctx.state === 'closed') {
      if (this.ctx === ctx) {
        this.teardownGraphImmediate();
      }
      return false;
    }

    if (
      this.ctx === ctx &&
      this.masterGain === masterGain &&
      this.musicFilter !== null &&
      this.musicDuckGain !== null &&
      this.musicBus !== null
    ) {
      this.whiteBuf = whiteBuf;
      this.pinkBuf = pinkBuf;
      return true;
    }

    const safeNow =
      nowSec !== undefined && Number.isFinite(nowSec) && nowSec >= 0
        ? Math.min(nowSec, MAX_SAFE_INPUT_TIME_SEC)
        : Number.isFinite(ctx.currentTime) && ctx.currentTime >= 0
          ? Math.min(ctx.currentTime, MAX_SAFE_INPUT_TIME_SEC)
          : 0;
    const isContextSwitch =
      this.ctx !== null ||
      this.masterGain !== null ||
      this.musicFilter !== null ||
      this.musicDuckGain !== null ||
      this.musicBus !== null;

    // Tear down previous subgraph and null all context/buffer refs BEFORE the try block
    // so a throwing re-attach leaves zero stale references or polluted trackers.
    if (isContextSwitch) {
      this.teardownGraphImmediate();
    }

    let filter: BiquadFilterNodeLike | null = null;
    let duckGain: GainNodeLike | null = null;
    let bus: GainNodeLike | null = null;

    try {
      const maxHz = getContextMaxFreqHz(ctx);
      const initHz = safeFreqHz(initialFilterHz, maxHz);
      const initQ = clampFinite(initialFilterQ, 0.5, 8, 1.0);
      const initBus = clamp01(initialBusGain);
      const initDuck = this.sampleDuckGain(safeNow);

      filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = initHz;
      filter.frequency.setValueAtTime(initHz, safeNow);
      filter.Q.value = initQ;
      filter.Q.setValueAtTime(initQ, safeNow);

      duckGain = ctx.createGain();
      duckGain.gain.value = initDuck;
      duckGain.gain.setValueAtTime(initDuck, safeNow);

      if (safeNow < this.duckReleaseEndTime) {
        if (safeNow < this.duckStartTime) {
          duckGain.gain.setValueAtTime(this.duckStartGain, this.duckStartTime);
        }
        if (safeNow < this.duckAttackEndTime) {
          duckGain.gain.linearRampToValueAtTime(this.duckTargetGain, this.duckAttackEndTime);
        }
        if (this.duckHoldEndTime > this.duckAttackEndTime && safeNow < this.duckHoldEndTime) {
          duckGain.gain.setValueAtTime(this.duckTargetGain, this.duckHoldEndTime);
        }
        duckGain.gain.linearRampToValueAtTime(1.0, this.duckReleaseEndTime);
      }

      bus = ctx.createGain();
      bus.gain.value = initBus;
      bus.gain.setValueAtTime(initBus, safeNow);

      filter.connect(duckGain);
      duckGain.connect(bus);
      bus.connect(masterGain);

      this.ctx = ctx;
      this.masterGain = masterGain;
      this.whiteBuf = whiteBuf;
      this.pinkBuf = pinkBuf;
      this.musicFilter = filter;
      this.musicDuckGain = duckGain;
      this.musicBus = bus;

      this.lastUpdateNowSec = safeNow;
      this.highWaterNowSec = safeNow;
      const clampedAttachCtx =
        Number.isFinite(ctx.currentTime) && ctx.currentTime >= 0
          ? Math.min(ctx.currentTime, MAX_SAFE_INPUT_TIME_SEC)
          : safeNow;
      this.lastCtxTime = clampedAttachCtx;
      this.highWaterCtxTime = clampedAttachCtx;

      this.resetRampTrackers(safeNow, initBus, initHz, initQ);

      return true;
    } catch {
      safeDisconnect(filter);
      safeDisconnect(duckGain);
      safeDisconnect(bus);
      return false;
    }
  }

  private sampleBusGain(nowSec: number): number {
    const startGain = clamp01(this.busRampStartGain);
    const endGain = clamp01(this.busRampEndGain);
    if (startGain !== this.busRampStartGain) {
      this.busRampStartGain = startGain;
    }
    if (endGain !== this.busRampEndGain) {
      this.busRampEndGain = endGain;
    }
    if (!Number.isFinite(this.busRampStartTime) || !Number.isFinite(this.busRampEndTime)) {
      const anchor = Number.isFinite(nowSec) && nowSec >= 0 ? nowSec : 0;
      this.busRampStartTime = anchor;
      this.busRampEndTime = anchor;
      return endGain;
    }
    if (!Number.isFinite(nowSec)) {
      return endGain;
    }
    if (nowSec <= this.busRampStartTime) {
      return startGain;
    }
    if (nowSec >= this.busRampEndTime || this.busRampEndTime <= this.busRampStartTime) {
      return endGain;
    }
    const span = this.busRampEndTime - this.busRampStartTime;
    if (!Number.isFinite(span) || span <= 0) {
      return endGain;
    }
    const ratio = clamp01((nowSec - this.busRampStartTime) / span);
    return clamp01(startGain + (endGain - startGain) * ratio);
  }

  private snapBusGainZero(nowSec: number): void {
    const safeNow = this.sanitizeTime(nowSec);
    if (this.musicBus !== null && this.ctx !== null && this.ctx.state !== 'closed') {
      try {
        const param = this.musicBus.gain;
        param.cancelScheduledValues(safeNow);
        param.setValueAtTime(0, safeNow);
        param.value = 0;
      } catch {
        // Ignore param error on closed or invalid context.
      }
    }
    this.busRampStartTime = safeNow;
    this.busRampStartGain = 0;
    this.busRampEndTime = safeNow;
    this.busRampEndGain = 0;
    this.busLastTargetGain = 0;
  }

  private rampBusGain(targetGain: number, rampSec: number, nowSec: number, force: boolean): void {
    if (this.musicBus === null || this.ctx === null || this.ctx.state === 'closed') {
      return;
    }
    const safeTarget = clamp01(targetGain);
    if (!force && Math.abs(safeTarget - this.busLastTargetGain) <= 0.002) {
      return;
    }
    const safeNow = this.sanitizeTime(nowSec);
    const current = this.sampleBusGain(safeNow);
    const safeRamp = clampFinite(rampSec, 0.005, 4, 0.08);
    const endTime = safeNow + safeRamp;

    try {
      const param = this.musicBus.gain;
      param.cancelScheduledValues(safeNow);
      param.setValueAtTime(current, safeNow);
      param.linearRampToValueAtTime(safeTarget, endTime);

      this.busRampStartTime = safeNow;
      this.busRampStartGain = current;
      this.busRampEndTime = endTime;
      this.busRampEndGain = safeTarget;
      this.busLastTargetGain = safeTarget;
    } catch {
      // Ignore param scheduling error on closed context.
    }
  }

  private sampleFilterHz(nowSec: number, maxHz: number): number {
    const startHz = safeFreqHz(this.filterRampStartHz, maxHz);
    const endHz = safeFreqHz(this.filterRampEndHz, maxHz);
    if (startHz !== this.filterRampStartHz) {
      this.filterRampStartHz = startHz;
    }
    if (endHz !== this.filterRampEndHz) {
      this.filterRampEndHz = endHz;
    }
    if (!Number.isFinite(this.filterRampStartTime) || !Number.isFinite(this.filterRampEndTime)) {
      const anchor = Number.isFinite(nowSec) && nowSec >= 0 ? nowSec : 0;
      this.filterRampStartTime = anchor;
      this.filterRampEndTime = anchor;
      return endHz;
    }
    if (!Number.isFinite(nowSec)) {
      return endHz;
    }
    if (nowSec <= this.filterRampStartTime) {
      return startHz;
    }
    if (nowSec >= this.filterRampEndTime || this.filterRampEndTime <= this.filterRampStartTime) {
      return endHz;
    }
    const span = this.filterRampEndTime - this.filterRampStartTime;
    if (!Number.isFinite(span) || span <= 0) {
      return endHz;
    }
    const ratio = clamp01((nowSec - this.filterRampStartTime) / span);
    return safeFreqHz(startHz + (endHz - startHz) * ratio, maxHz);
  }

  private sampleFilterQ(nowSec: number): number {
    const startVal = clampFinite(this.qRampStartVal, 0.5, 8, 1.0);
    const endVal = clampFinite(this.qRampEndVal, 0.5, 8, 1.0);
    if (startVal !== this.qRampStartVal) {
      this.qRampStartVal = startVal;
    }
    if (endVal !== this.qRampEndVal) {
      this.qRampEndVal = endVal;
    }
    if (!Number.isFinite(this.qRampStartTime) || !Number.isFinite(this.qRampEndTime)) {
      const anchor = Number.isFinite(nowSec) && nowSec >= 0 ? nowSec : 0;
      this.qRampStartTime = anchor;
      this.qRampEndTime = anchor;
      return endVal;
    }
    if (!Number.isFinite(nowSec)) {
      return endVal;
    }
    if (nowSec <= this.qRampStartTime) {
      return startVal;
    }
    if (nowSec >= this.qRampEndTime || this.qRampEndTime <= this.qRampStartTime) {
      return endVal;
    }
    const span = this.qRampEndTime - this.qRampStartTime;
    if (!Number.isFinite(span) || span <= 0) {
      return endVal;
    }
    const ratio = clamp01((nowSec - this.qRampStartTime) / span);
    return clampFinite(startVal + (endVal - startVal) * ratio, 0.5, 8, 1.0);
  }

  private rampFilter(
    targetHz: number,
    targetQ: number,
    rampSec: number,
    nowSec: number,
    force: boolean,
  ): void {
    if (this.musicFilter === null || this.ctx === null || this.ctx.state === 'closed') {
      return;
    }
    const maxHz = getContextMaxFreqHz(this.ctx);
    const safeHz = safeFreqHz(targetHz, maxHz);
    const safeQ = clampFinite(targetQ, 0.5, 8, 1.0);
    const safeNow = this.sanitizeTime(nowSec);
    const safeRamp = clampFinite(rampSec, 0.01, 4, 0.12);
    const endTime = safeNow + safeRamp;

    if (force || Math.abs(safeHz - this.filterLastTargetHz) > 4) {
      const currentHz = this.sampleFilterHz(safeNow, maxHz);
      try {
        const freqParam = this.musicFilter.frequency;
        freqParam.cancelScheduledValues(safeNow);
        freqParam.setValueAtTime(currentHz, safeNow);
        freqParam.linearRampToValueAtTime(safeHz, endTime);

        this.filterRampStartTime = safeNow;
        this.filterRampStartHz = currentHz;
        this.filterRampEndTime = endTime;
        this.filterRampEndHz = safeHz;
        this.filterLastTargetHz = safeHz;
      } catch {
        // Ignore closed context error.
      }
    }

    if (force || Math.abs(safeQ - this.qLastTargetVal) > 0.06) {
      const currentQ = this.sampleFilterQ(safeNow);
      try {
        const qParam = this.musicFilter.Q;
        qParam.cancelScheduledValues(safeNow);
        qParam.setValueAtTime(currentQ, safeNow);
        qParam.linearRampToValueAtTime(safeQ, endTime);

        this.qRampStartTime = safeNow;
        this.qRampStartVal = currentQ;
        this.qRampEndTime = endTime;
        this.qRampEndVal = safeQ;
        this.qLastTargetVal = safeQ;
      } catch {
        // Ignore closed context error.
      }
    }
  }

  private sampleDuckGain(nowSec: number): number {
    const startGain = clampFinite(this.duckStartGain, 0, 1, 1.0);
    const targetGain = clampFinite(this.duckTargetGain, 0, 1, 1.0);
    if (startGain !== this.duckStartGain) {
      this.duckStartGain = startGain;
    }
    if (targetGain !== this.duckTargetGain) {
      this.duckTargetGain = targetGain;
    }
    if (
      !Number.isFinite(this.duckStartTime) ||
      !Number.isFinite(this.duckAttackEndTime) ||
      !Number.isFinite(this.duckHoldEndTime) ||
      !Number.isFinite(this.duckReleaseEndTime)
    ) {
      const anchor = Number.isFinite(nowSec) && nowSec >= 0 ? nowSec : 0;
      this.resetDuckTracker(anchor);
      return 1.0;
    }
    if (!Number.isFinite(nowSec)) {
      return 1.0;
    }
    if (nowSec <= this.duckStartTime) {
      return startGain;
    }
    if (nowSec < this.duckAttackEndTime && this.duckAttackEndTime > this.duckStartTime) {
      const attackSpan = this.duckAttackEndTime - this.duckStartTime;
      if (!Number.isFinite(attackSpan) || attackSpan <= 0) {
        return targetGain;
      }
      const progress = clamp01((nowSec - this.duckStartTime) / attackSpan);
      return clampFinite(startGain + (targetGain - startGain) * progress, 0, 1, 1.0);
    }
    if (nowSec <= this.duckHoldEndTime) {
      return targetGain;
    }
    if (nowSec < this.duckReleaseEndTime && this.duckReleaseEndTime > this.duckHoldEndTime) {
      const releaseSpan = this.duckReleaseEndTime - this.duckHoldEndTime;
      if (!Number.isFinite(releaseSpan) || releaseSpan <= 0) {
        return 1.0;
      }
      const progress = clamp01((nowSec - this.duckHoldEndTime) / releaseSpan);
      return clampFinite(targetGain + (1.0 - targetGain) * progress, 0, 1, 1.0);
    }
    return 1.0;
  }

  // ============================================================================
  // Step Sequencer Dispatcher (Zero Allocations)
  // ============================================================================

  private scheduleStep(
    mode: MusicMode,
    step: number,
    bar: number,
    time: number,
    stepDur: number,
    tide: number,
    intensity: number,
    bossWarnProgress: number,
    bossId: TidebringerId | null,
    bossForm: 1 | 2 | 3,
    climaxAct: ClimaxOutroAct,
    redlineActive: boolean,
    bunkerCriticalActive: boolean,
  ): void {
    switch (mode) {
      case 'armory':
        this.scheduleArmoryStep(step, time, stepDur);
        return;
      case 'intermission':
        this.scheduleIntermissionStep(step, bar, time, stepDur);
        return;
      case 'combat':
        this.scheduleCombatStep(
          step,
          bar,
          time,
          stepDur,
          tide,
          intensity,
          redlineActive,
          bunkerCriticalActive,
        );
        return;
      case 'boss_warning':
        this.scheduleBossWarningStep(step, time, stepDur, tide, bossWarnProgress, bossId);
        return;
      case 'boss':
        if (bossId !== null) {
          this.scheduleBossStep(
            bossId,
            bossForm,
            step,
            bar,
            time,
            stepDur,
            redlineActive,
            bunkerCriticalActive,
          );
        }
        return;
      case 'climax_outro':
        if (climaxAct === 'tide_recede') {
          this.scheduleDawnPadStep(step, bar, time, stepDur);
        }
        return;
      case 'victory':
        this.scheduleVictoryStep(step, bar, time, stepDur);
        return;
      case 'defeat':
      case 'silent':
        return;
    }
  }

  private scheduleArmoryStep(step: number, time: number, stepDur: number): void {
    const semi = ARMORY_PAD_ROOT[step] ?? REST;
    if (semi !== REST) {
      const hz = semitoneHz(COMBAT_ROOT_HZ, semi);
      this.spawnToneVoice('triangle', hz, undefined, time, stepDur * 7.5, 0.14, 0.45, 0.075, 4);
      this.spawnToneVoice('sine', hz * 0.5, undefined, time, stepDur * 7.5, 0.16, 0.45, 0.06, 3);
    }
    if (step === 0) {
      this.spawnNoiseVoice('pink', time, stepDur * 6.0, 0.2, 0.024, 'bandpass', 280, 220, 1.2, 1);
    }
  }

  private scheduleIntermissionStep(step: number, bar: number, time: number, stepDur: number): void {
    const subSemi = INTERMISSION_SUB[step] ?? REST;
    if (subSemi !== REST) {
      const hz = semitoneHz(COMBAT_ROOT_HZ, subSemi);
      this.spawnToneVoice('sine', hz, undefined, time, stepDur * 7.2, 0.12, 0.4, 0.085, 4);
    }
    const shimmerSemi = INTERMISSION_SHIMMER[step] ?? REST;
    if (shimmerSemi !== REST) {
      const octaveLift = (bar & 1) === 1 ? 7 : 0;
      const hz = semitoneHz(COMBAT_ROOT_HZ, shimmerSemi + octaveLift);
      const shimmerPan = step === 4 ? -0.24 : 0.24;
      this.spawnToneVoice('triangle', hz, undefined, time, stepDur * 3.8, 0.05, 0.12, 0.044, 2, shimmerPan);
    }
  }

  private scheduleCombatStep(
    step: number,
    bar: number,
    time: number,
    stepDur: number,
    tide: number,
    intensity: number,
    redlineActive: boolean,
    bunkerCriticalActive: boolean,
  ): void {
    const isAltBar = (bar & 1) === 1;

    // Layer 1: Sub pulse + industrial kick + offbeat hi-hat
    const subTable = isAltBar ? COMBAT_SUB_B : COMBAT_SUB_A;
    const subSemi = subTable[step] ?? REST;
    if (subSemi !== REST) {
      const subHz = semitoneHz(COMBAT_ROOT_HZ, subSemi);
      this.spawnToneVoice('triangle', subHz, undefined, time, stepDur * 3.2, 0.008, 0.08, 0.1, 4);
    }

    const kickVel = (isAltBar ? COMBAT_KICK_B : COMBAT_KICK_A)[step] ?? 0;
    if (kickVel > 0) {
      this.spawnKickVoice(time, kickVel * 0.125, 118, 42, 0.095);
    }

    const hatVel = COMBAT_HAT_L1[step] ?? 0;
    if (hatVel > 0) {
      const hatPan = ((step >> 2) & 1) === 0 ? -HAT_PAN_WIDTH : HAT_PAN_WIDTH;
      this.spawnNoiseVoice('white', time, 0.032, 0.002, hatVel * 0.048, 'highpass', 6800, 7400, 0.9, 1, hatPan);
    }

    // Layer 2: Mid-bass D Phrygian riff + industrial snare accent (intensity >= 0.35 or tide >= 6)
    if (intensity >= 0.35 || tide >= 6) {
      const riffSemi = (isAltBar ? COMBAT_MID_RIFF_B : COMBAT_MID_RIFF_A)[step] ?? REST;
      if (riffSemi !== REST) {
        const riffHz = semitoneHz(COMBAT_ROOT_HZ, riffSemi);
        const filterTop = 520 + intensity * 680;
        this.spawnFilteredToneVoice(
          'sawtooth',
          riffHz,
          undefined,
          time,
          stepDur * 1.45,
          0.005,
          0.03,
          0.072,
          'lowpass',
          filterTop,
          240,
          1.8,
          3,
        );
      }

      const snareVel = COMBAT_SNARE_L2[step] ?? 0;
      if (snareVel > 0) {
        this.spawnNoiseVoice(
          'pink',
          time,
          0.068,
          0.002,
          snareVel * 0.064,
          'bandpass',
          1450,
          920,
          1.4,
          2,
        );
      }
    }

    // Layer 3: 16th tension pulse + dense hats (intensity >= 0.70)
    if (intensity >= 0.7) {
      const pulseSemi = COMBAT_PULSE_L3[step] ?? REST;
      if (pulseSemi !== REST) {
        const pulseHz = semitoneHz(COMBAT_ROOT_HZ, pulseSemi);
        this.spawnToneVoice(
          'sawtooth',
          pulseHz,
          undefined,
          time,
          stepDur * 0.72,
          0.003,
          0.01,
          0.048,
          2,
        );
      }

      const l3Hat = COMBAT_HAT_L3[step] ?? 0;
      if (l3Hat > 0) {
        const l3HatPan = ((step >> 1) & 1) === 0 ? -HAT_PAN_WIDTH : HAT_PAN_WIDTH;
        this.spawnNoiseVoice('white', time, 0.026, 0.002, l3Hat * 0.036, 'highpass', 7800, undefined, 1.0, 1, l3HatPan);
      }
    }

    // Redline Ignition Tension Harmonic accent (offbeat syncopation, priority 1, headroom-guarded)
    if (redlineActive && (step === 6 || step === 14)) {
      this.spawnRedlineHarmonicAccent(
        COMBAT_ROOT_HZ,
        step,
        bar,
        time,
        stepDur,
        0.028 + intensity * 0.012,
        false,
      );
    }

    // Bunker critical-HP sub-heartbeat undertone (mono lub/dub on steps 0 & 3, priority 1, headroom-guarded)
    if (bunkerCriticalActive && (step === 0 || step === 3)) {
      this.spawnBunkerHeartbeatAccent(step, time, stepDur);
    }

    // Endless mode (Tide 21+) high-tension D-Phrygian syncopated pulse (offbeat pickups 3 & 11, priority 1, strict headroom guard)
    if (tide > ENDLESS_START_TIDE && (intensity >= 0.45 || tide >= 31) && (step === 3 || step === 11)) {
      this.spawnEndlessTensionPulse(step, bar, time, stepDur, resolveEndlessRatio(tide));
    }
  }

  private scheduleBossWarningStep(
    step: number,
    time: number,
    stepDur: number,
    tide: number,
    progress: number,
    bossId: TidebringerId | null,
  ): void {
    const safeProgress = clamp01(progress);
    const safeStepDur = Number.isFinite(stepDur) && stepDur > 0 ? stepDur : 0.125;
    const rootHz = resolveApproachingBossRootHz(tide, bossId);
    const semi = BOSS_WARN_EIGHTHS[step] ?? REST;
    if (semi !== REST) {
      const hz = semitoneHz(rootHz, semi);
      const gain = 0.08 + safeProgress * 0.04;
      this.spawnToneVoice('sawtooth', hz, undefined, time, safeStepDur * 1.45, 0.008, 0.03, gain, 4);
      this.spawnToneVoice(
        'triangle',
        hz * 2,
        undefined,
        time,
        safeStepDur * 0.85,
        0.004,
        0.01,
        0.04 + safeProgress * 0.025,
        3,
      );
    }

    if (safeProgress >= 0.65) {
      const urgentSemi = BOSS_WARN_URGENT_SUB[step] ?? REST;
      if (urgentSemi !== REST) {
        const urgentHz = semitoneHz(rootHz, urgentSemi);
        this.spawnToneVoice('square', urgentHz, undefined, time, safeStepDur * 0.55, 0.003, 0, 0.042, 2);
      }
    }

    // Layer A: Rising bandpass pink-noise tension swell on half-bar downbeats (priority 1, zero-preemption)
    if (safeProgress >= BOSS_WARN_SWELL_MIN_PROGRESS && (step === 0 || step === 8)) {
      this.spawnBossWarningTensionSwell(step, time, safeStepDur, safeProgress);
    }

    // Layer B: Imminent-impact offbeat metallic tension pulse locked to approaching boss root (priority 1, zero-preemption)
    if (
      safeProgress >= BOSS_WARN_METALLIC_MIN_PROGRESS &&
      (step === 2 || step === 6 || step === 10 || step === 14)
    ) {
      this.spawnBossWarningMetallicPulse(rootHz, step, time, safeStepDur, safeProgress);
    }
  }

  private spawnBossWarningTensionSwell(
    step: number,
    time: number,
    stepDur: number,
    progress: number,
  ): void {
    if (
      this.disposed ||
      this.suspended ||
      !this.musicEnabled ||
      this.musicVolume <= 0 ||
      this.activeVoices.length >= MAX_MUSIC_VOICES
    ) {
      return;
    }
    if (step !== 0 && step !== 8) {
      return;
    }
    const safeProgress = clamp01(progress);
    if (safeProgress < BOSS_WARN_SWELL_MIN_PROGRESS) {
      return;
    }
    const safeStepDur = Number.isFinite(stepDur) && stepDur > 0 ? stepDur : 0.125;
    const startHz = 380 + safeProgress * 760;
    const endHz = 560 + safeProgress * 1080;
    const durationSec = clampFinite(safeStepDur * 6.5, 0.08, 1.6, 0.72);
    const attackSec = clampFinite(safeStepDur * 2.2, 0.02, 0.3, 0.22);
    const peakGain = Math.min(BOSS_WARN_SWELL_MAX_GAIN, 0.014 + safeProgress * 0.026);
    const swellPan = step === 0 ? -BOSS_WARN_SWELL_PAN : BOSS_WARN_SWELL_PAN;
    this.spawnNoiseVoice(
      'pink',
      time,
      durationSec,
      attackSec,
      peakGain,
      'bandpass',
      startHz,
      endHz,
      BOSS_WARN_SWELL_FILTER_Q,
      1,
      swellPan,
    );
  }

  private spawnBossWarningMetallicPulse(
    rootHz: number,
    step: number,
    time: number,
    stepDur: number,
    progress: number,
  ): void {
    if (
      this.disposed ||
      this.suspended ||
      !this.musicEnabled ||
      this.musicVolume <= 0 ||
      this.activeVoices.length >= MAX_MUSIC_VOICES
    ) {
      return;
    }
    if (step !== 2 && step !== 6 && step !== 10 && step !== 14) {
      return;
    }
    const safeProgress = clamp01(progress);
    if (safeProgress < BOSS_WARN_METALLIC_MIN_PROGRESS) {
      return;
    }
    const safeStepDur = Number.isFinite(stepDur) && stepDur > 0 ? stepDur : 0.125;
    const slotIdx = (step >> 2) & 3;
    const semi = BOSS_WARN_METALLIC_SEMITONES[slotIdx] ?? 24;
    const validRoot = clampFinite(rootHz, MIN_FREQ_HZ, MAX_AUDIO_FREQ_HZ, 55.0);
    let pulseHz = semitoneHz(validRoot, semi);
    if (Number.isFinite(pulseHz) && pulseHz > 0) {
      while (pulseHz < BOSS_WARN_METALLIC_MIN_HZ) {
        pulseHz *= 2;
      }
    } else {
      pulseHz = BOSS_WARN_METALLIC_MIN_HZ;
    }

    const urgencyRatio = clamp01(
      (safeProgress - BOSS_WARN_METALLIC_MIN_PROGRESS) / (1 - BOSS_WARN_METALLIC_MIN_PROGRESS),
    );
    const peakGain = Math.min(BOSS_WARN_METALLIC_MAX_GAIN, 0.018 + urgencyRatio * 0.018);
    const durationSec = clampFinite(safeStepDur * 0.42, 0.032, 0.25, 0.044);
    const pulsePan = step === 2 || step === 10 ? -BOSS_WARN_METALLIC_PAN : BOSS_WARN_METALLIC_PAN;
    this.spawnFilteredToneVoice(
      'sawtooth',
      pulseHz,
      undefined,
      time,
      durationSec,
      0.003,
      0.008,
      peakGain,
      'bandpass',
      pulseHz * 1.45,
      pulseHz * 1.05,
      BOSS_WARN_METALLIC_FILTER_Q,
      1,
      pulsePan,
    );
  }

  private scheduleBossStep(
    bossId: TidebringerId,
    form: 1 | 2 | 3,
    step: number,
    bar: number,
    time: number,
    stepDur: number,
    redlineActive: boolean,
    bunkerCriticalActive: boolean,
  ): void {
    switch (bossId) {
      case 'tidebringer-ironspine':
        this.scheduleIronspineStep(form, step, time, stepDur);
        break;
      case 'tidebringer-veilcaster':
        this.scheduleVeilcasterStep(form, step, bar, time, stepDur);
        break;
      case 'tidebringer-breachfang':
        this.scheduleBreachfangStep(form, step, time, stepDur);
        break;
      case 'tidebringer-ashencrown':
        this.scheduleAshencrownStep(form, step, time, stepDur);
        break;
    }

    // Redline Ignition Tension Harmonic accent (syncopated boss offbeats, priority 1, headroom-guarded)
    if (redlineActive && (step === 2 || step === 6 || step === 10 || step === 14)) {
      const bossRootHz = BOSS_THEMES[bossId].rootHz;
      const redlineGain = form === 3 ? 0.04 : form === 2 ? 0.036 : 0.032;
      this.spawnRedlineHarmonicAccent(
        bossRootHz,
        step,
        bar,
        time,
        stepDur,
        redlineGain,
        true,
      );
    }

    // Bunker critical-HP sub-heartbeat undertone (mono lub/dub on steps 0 & 3, priority 1, headroom-guarded)
    if (bunkerCriticalActive && (step === 0 || step === 3)) {
      this.spawnBunkerHeartbeatAccent(step, time, stepDur);
    }
  }

  private spawnRedlineHarmonicAccent(
    rootHz: number,
    step: number,
    bar: number,
    time: number,
    stepDur: number,
    peakGain: number,
    isBoss: boolean,
  ): void {
    if (this.activeVoices.length >= MAX_MUSIC_VOICES) {
      return;
    }
    let hz: number;
    if (isBoss) {
      const slotIdx = (step >> 2) & 3;
      const mult = REDLINE_BOSS_HARMONIC_MULTS[slotIdx] ?? 12;
      const alignedRoot = Number.isFinite(rootHz) && rootHz > 0 ? (rootHz < 55 ? rootHz * 2 : rootHz) : 0;
      hz = alignedRoot * mult;
      if (Number.isFinite(hz) && hz > 0) {
        while (hz < REDLINE_MIN_HARMONIC_HZ) {
          hz *= 2;
        }
      } else {
        hz = REDLINE_MIN_HARMONIC_HZ;
      }
    } else {
      const slotIdx = step === 6 ? 0 : 1;
      const table = (bar & 1) === 1 ? REDLINE_COMBAT_ODD_HZ : REDLINE_COMBAT_EVEN_HZ;
      hz = table[slotIdx] ?? 587.33;
    }

    const clampedGain = Number.isFinite(peakGain)
      ? Math.min(REDLINE_SHIMMER_MAX_GAIN, peakGain)
      : MIN_EXP_VALUE;
    const shimmerPan = resolveBossSweepPan(step);
    this.spawnFilteredToneVoice(
      'triangle',
      hz,
      undefined,
      time,
      stepDur * 0.85,
      0.004,
      0.012,
      clampedGain,
      'bandpass',
      hz * 1.35,
      hz * 0.95,
      2.2,
      1,
      shimmerPan,
    );
  }

  private spawnBunkerHeartbeatAccent(step: number, time: number, stepDur: number): void {
    if (this.activeVoices.length >= MAX_MUSIC_VOICES) {
      return;
    }
    if (step !== 0 && step !== 3) {
      return;
    }
    const safeStepDur = Number.isFinite(stepDur) && stepDur > 0 ? stepDur : 0.125;
    const isLub = step === 0;
    const startHz = isLub ? 52 : 46;
    const endHz = isLub ? 34 : 32;
    const dur = isLub
      ? Math.min(0.11, safeStepDur * 0.82)
      : Math.min(0.095, safeStepDur * 0.72);
    const attack = 0.004;
    const sustain = isLub ? 0.012 : 0.008;
    const peakGain = Math.min(BUNKER_HEARTBEAT_MAX_GAIN, isLub ? 0.042 : 0.034);
    this.spawnToneVoice('sine', startHz, endHz, time, dur, attack, sustain, peakGain, 1, 0);
  }

  private spawnEndlessTensionPulse(
    step: number,
    bar: number,
    time: number,
    stepDur: number,
    endlessRatio: number,
  ): void {
    if (
      this.disposed ||
      this.suspended ||
      !this.musicEnabled ||
      this.musicVolume <= 0 ||
      this.activeVoices.length >= MAX_MUSIC_VOICES - 1
    ) {
      return;
    }
    if (step !== 3 && step !== 11) {
      return;
    }
    const safeRatio = clamp01(endlessRatio);
    if (safeRatio <= 0) {
      return;
    }
    const safeStepDur = Number.isFinite(stepDur) && stepDur > 0 ? stepDur : 0.125;
    const hz =
      ((bar & 1) === 1 ? ENDLESS_PULSE_ODD_HZ : ENDLESS_PULSE_EVEN_HZ)[step === 3 ? 0 : 1] ?? 587.2;
    const peakGain = Math.min(ENDLESS_PULSE_MAX_GAIN, 0.014 + safeRatio * 0.012);
    const pulsePan = step === 3 ? -ENDLESS_PULSE_PAN : ENDLESS_PULSE_PAN;
    this.spawnFilteredToneVoice(
      'triangle',
      hz,
      undefined,
      time,
      clampFinite(safeStepDur * 0.55, 0.032, 0.25, 0.06),
      0.004,
      0.012,
      peakGain,
      'bandpass',
      hz * 1.35,
      hz * 0.95,
      2.6,
      1,
      pulsePan,
    );
  }

  private triggerBossFormEscalationFill(
    bossId: TidebringerId,
    form: 1 | 2 | 3,
    nowSec: number,
  ): void {
    if (
      this.disposed ||
      this.suspended ||
      !this.musicEnabled ||
      this.musicVolume <= 0 ||
      this.ctx === null ||
      this.ctx.state !== 'running' ||
      this.musicFilter === null ||
      !Number.isFinite(form) ||
      form < 2
    ) {
      return;
    }
    if (this.activeVoices.length >= MAX_MUSIC_VOICES) {
      return;
    }
    const theme = BOSS_THEMES[bossId];
    if (theme === undefined) {
      return;
    }

    const alignedRoot = theme.rootHz < 55 ? theme.rootHz * 2 : theme.rootHz;
    const safeNow = this.sanitizeTime(nowSec);
    const t0 = sanitizeVoiceStartTime(safeNow + REANCHOR_LEAD_SEC);

    // Hit 1: ascending fifth triangle swell (strictly headroom-guarded, priority 1)
    const hit1Hz = semitoneHz(alignedRoot, 7);
    const hit1Gain = Math.min(BOSS_FORM_FILL_MAX_GAIN, 0.052);
    const hit1Pan = hit1Hz >= STEREO_MIN_OSC_HZ ? -0.24 : 0;
    this.spawnToneVoice('triangle', hit1Hz, undefined, t0, 0.085, 0.004, 0.01, hit1Gain, 1, hit1Pan);

    // Hit 2: re-check headroom strictly before spawning climax stab (zero voice theft)
    if (this.activeVoices.length >= MAX_MUSIC_VOICES) {
      return;
    }
    const t1 = sanitizeVoiceStartTime(t0 + BOSS_FORM_FILL_STEP_SEC);
    const hit2Semi = form === 3 ? 19 : 12;
    const hit2Hz = semitoneHz(alignedRoot, hit2Semi);
    const hit2Gain = Math.min(BOSS_FORM_FILL_MAX_GAIN, form === 3 ? 0.062 : 0.054);
    const hit2Pan = hit2Hz >= STEREO_MIN_OSC_HZ ? 0.24 : 0;
    this.spawnFilteredToneVoice(
      'sawtooth',
      hit2Hz,
      undefined,
      t1,
      0.14,
      0.005,
      0.02,
      hit2Gain,
      'bandpass',
      hit2Hz * 1.45,
      hit2Hz * 0.95,
      1.8,
      1,
      hit2Pan,
    );
  }

  private triggerBossDefeatResolutionCadence(
    defeatedBossId: TidebringerId,
    nowSec: number,
  ): void {
    if (
      this.disposed ||
      this.suspended ||
      !this.musicEnabled ||
      this.musicVolume <= 0 ||
      this.ctx === null ||
      this.ctx.state !== 'running' ||
      this.musicFilter === null
    ) {
      return;
    }
    if (this.activeVoices.length >= MAX_MUSIC_VOICES) {
      return;
    }
    const theme = BOSS_THEMES[defeatedBossId];
    if (theme === undefined || typeof theme.rootHz !== 'number') {
      return;
    }

    const maxHz = getContextMaxFreqHz(this.ctx);
    let rawHit1Hz = theme.rootHz;
    if (Number.isFinite(rawHit1Hz) && rawHit1Hz > 0) {
      let octaves = 0;
      while (rawHit1Hz < BOSS_DEFEAT_CADENCE_MIN_HZ && octaves < 8) {
        rawHit1Hz *= 2;
        octaves += 1;
      }
    } else {
      rawHit1Hz = BOSS_DEFEAT_CADENCE_MIN_HZ;
    }

    const safeNow = this.sanitizeTime(nowSec);
    const t0 = sanitizeVoiceStartTime(safeNow + REANCHOR_LEAD_SEC);

    // Hit 1: bright modal-root triangle cadence opener (strictly headroom-guarded for zero spawn theft,
    // priority 4 so same-frame P2/P3 combat/intermission downbeats yield older boss tails instead of killing cadence).
    const hit1Hz = safeFreqHz(rawHit1Hz, maxHz);
    const hit1Gain = Math.min(BOSS_DEFEAT_CADENCE_MAX_GAIN, BOSS_DEFEAT_CADENCE_HIT1_GAIN);
    const hit1Pan = hit1Hz >= STEREO_MIN_OSC_HZ ? BOSS_DEFEAT_CADENCE_HIT1_PAN : 0;
    this.spawnToneVoice(
      'triangle',
      hit1Hz,
      undefined,
      t0,
      BOSS_DEFEAT_CADENCE_HIT1_DUR_SEC,
      BOSS_DEFEAT_CADENCE_HIT1_ATTACK_SEC,
      BOSS_DEFEAT_CADENCE_HIT1_SUSTAIN_SEC,
      hit1Gain,
      4,
      hit1Pan,
    );

    // Hit 2: re-check headroom strictly before spawning ascending perfect-5th resolution bloom (zero theft, priority 4)
    if (this.activeVoices.length >= MAX_MUSIC_VOICES) {
      return;
    }
    const t1 = sanitizeVoiceStartTime(t0 + BOSS_DEFEAT_CADENCE_STEP_SEC);
    const hit2Hz = safeFreqHz(semitoneHz(rawHit1Hz, BOSS_DEFEAT_CADENCE_FIFTH_SEMITONES), maxHz);
    const hit2FilterStartHz = safeFreqHz(hit2Hz * BOSS_DEFEAT_CADENCE_HIT2_FILTER_START_MULT, maxHz);
    const hit2FilterEndHz = safeFreqHz(hit2Hz * BOSS_DEFEAT_CADENCE_HIT2_FILTER_END_MULT, maxHz);
    const hit2Gain = Math.min(BOSS_DEFEAT_CADENCE_MAX_GAIN, BOSS_DEFEAT_CADENCE_HIT2_GAIN);
    const hit2Pan = hit2Hz >= STEREO_MIN_OSC_HZ ? BOSS_DEFEAT_CADENCE_HIT2_PAN : 0;
    this.spawnFilteredToneVoice(
      'triangle',
      hit2Hz,
      undefined,
      t1,
      BOSS_DEFEAT_CADENCE_HIT2_DUR_SEC,
      BOSS_DEFEAT_CADENCE_HIT2_ATTACK_SEC,
      BOSS_DEFEAT_CADENCE_HIT2_SUSTAIN_SEC,
      hit2Gain,
      'bandpass',
      hit2FilterStartHz,
      hit2FilterEndHz,
      BOSS_DEFEAT_CADENCE_HIT2_FILTER_Q,
      4,
      hit2Pan,
    );
  }

  private triggerOverheatRecoveryLift(
    mode: MusicMode,
    bossId: TidebringerId | null,
    _tide: number,
    nowSec: number,
  ): void {
    if (
      this.disposed ||
      this.suspended ||
      !this.musicEnabled ||
      this.musicVolume <= 0 ||
      this.ctx === null ||
      this.ctx.state !== 'running' ||
      this.musicFilter === null
    ) {
      return;
    }
    if (this.activeVoices.length >= MAX_MUSIC_VOICES) {
      return;
    }

    let rawRootHz: number;
    if (mode === 'boss') {
      if (bossId === null) {
        return;
      }
      const theme = BOSS_THEMES[bossId];
      if (theme === undefined || typeof theme.rootHz !== 'number') {
        return;
      }
      rawRootHz = theme.rootHz;
    } else if (mode === 'combat') {
      rawRootHz = COMBAT_ROOT_HZ;
    } else {
      return;
    }

    if (Number.isFinite(rawRootHz) && rawRootHz > 0) {
      let octaves = 0;
      while (rawRootHz < OVERHEAT_RECOVERY_MIN_HZ && octaves < 8) {
        rawRootHz *= 2;
        octaves += 1;
      }
    } else {
      rawRootHz = OVERHEAT_RECOVERY_MIN_HZ;
    }

    const maxHz = getContextMaxFreqHz(this.ctx);
    const safeNow = this.sanitizeTime(nowSec);
    const t0 = sanitizeVoiceStartTime(safeNow + REANCHOR_LEAD_SEC);

    const startHz = safeFreqHz(rawRootHz, maxHz);
    const endHz = safeFreqHz(semitoneHz(rawRootHz, OVERHEAT_RECOVERY_FIFTH_SEMITONES), maxHz);
    const filterStartHz = safeFreqHz(startHz * OVERHEAT_RECOVERY_FILTER_START_MULT, maxHz);
    const filterEndHz = safeFreqHz(endHz * OVERHEAT_RECOVERY_FILTER_END_MULT, maxHz);
    const panSign = this.overheatRecoveryPanSign;
    const pan =
      startHz >= STEREO_MIN_OSC_HZ && endHz >= STEREO_MIN_OSC_HZ
        ? OVERHEAT_RECOVERY_PAN * panSign
        : 0;

    // Headroom-guarded zero-preemption upward reopen lift (priority 4 survives same-frame P1-P3/P4 lookahead steps).
    const activeBefore = this.activeVoices.length;
    this.spawnFilteredToneVoice(
      'triangle',
      startHz,
      endHz,
      t0,
      OVERHEAT_RECOVERY_DUR_SEC,
      OVERHEAT_RECOVERY_ATTACK_SEC,
      OVERHEAT_RECOVERY_SUSTAIN_SEC,
      OVERHEAT_RECOVERY_MAX_GAIN,
      'bandpass',
      filterStartHz,
      filterEndHz,
      OVERHEAT_RECOVERY_FILTER_Q,
      4,
      pan,
    );
    if (this.activeVoices.length > activeBefore) {
      this.overheatRecoveryPanSign = panSign === 1 ? -1 : 1;
      this.lastOverheatRecoverySec = safeNow;
    }
  }

  private triggerTideClearResolutionCadence(nowSec: number): void {
    if (
      this.disposed ||
      this.suspended ||
      !this.musicEnabled ||
      this.musicVolume <= 0 ||
      this.ctx === null ||
      this.ctx.state !== 'running' ||
      this.musicFilter === null
    ) {
      return;
    }
    if (this.activeVoices.length >= MAX_MUSIC_VOICES) {
      return;
    }

    const maxHz = getContextMaxFreqHz(this.ctx);
    let rawHit1Hz = COMBAT_ROOT_HZ;
    if (Number.isFinite(rawHit1Hz) && rawHit1Hz > 0) {
      let octaves = 0;
      while (rawHit1Hz < TIDE_CLEAR_CADENCE_MIN_HZ && octaves < 8) {
        rawHit1Hz *= 2;
        octaves += 1;
      }
    } else {
      rawHit1Hz = TIDE_CLEAR_CADENCE_MIN_HZ;
    }

    const safeNow = this.sanitizeTime(nowSec);
    const t0 = sanitizeVoiceStartTime(safeNow + REANCHOR_LEAD_SEC);
    let emitted = false;

    // Hit 1: warm D4 bandpass-filtered triangle opener (strict zero-preemption headroom guard,
    // priority 4 so same-frame intermission lookahead step 0 yields older combat tails instead).
    const hit1Hz = safeFreqHz(rawHit1Hz, maxHz);
    const hit1FilterStartHz = safeFreqHz(hit1Hz * TIDE_CLEAR_CADENCE_FILTER_START_MULT, maxHz);
    const hit1FilterEndHz = safeFreqHz(hit1Hz * TIDE_CLEAR_CADENCE_FILTER_END_MULT, maxHz);
    const hit1Gain = Math.min(TIDE_CLEAR_CADENCE_MAX_GAIN, TIDE_CLEAR_CADENCE_HIT1_GAIN);
    const hit1Pan = hit1Hz >= STEREO_MIN_OSC_HZ ? TIDE_CLEAR_CADENCE_HIT1_PAN : 0;
    const activeBeforeHit1 = this.activeVoices.length;
    this.spawnFilteredToneVoice(
      'triangle',
      hit1Hz,
      undefined,
      t0,
      TIDE_CLEAR_CADENCE_HIT1_DUR_SEC,
      TIDE_CLEAR_CADENCE_HIT1_ATTACK_SEC,
      TIDE_CLEAR_CADENCE_HIT1_SUSTAIN_SEC,
      hit1Gain,
      'bandpass',
      hit1FilterStartHz,
      hit1FilterEndHz,
      TIDE_CLEAR_CADENCE_HIT1_FILTER_Q,
      4,
      hit1Pan,
    );
    if (this.activeVoices.length > activeBeforeHit1) {
      emitted = true;
    }

    // Hit 2: re-check headroom strictly before spawning ascending perfect-5th A4 bloom (zero theft, priority 4).
    if (this.activeVoices.length < MAX_MUSIC_VOICES) {
      const t1 = sanitizeVoiceStartTime(t0 + TIDE_CLEAR_CADENCE_STEP_SEC);
      const hit2Hz = safeFreqHz(semitoneHz(rawHit1Hz, TIDE_CLEAR_CADENCE_FIFTH_SEMITONES), maxHz);
      const hit2FilterStartHz = safeFreqHz(hit2Hz * TIDE_CLEAR_CADENCE_FILTER_START_MULT, maxHz);
      const hit2FilterEndHz = safeFreqHz(hit2Hz * TIDE_CLEAR_CADENCE_FILTER_END_MULT, maxHz);
      const hit2Gain = Math.min(TIDE_CLEAR_CADENCE_MAX_GAIN, TIDE_CLEAR_CADENCE_HIT2_GAIN);
      const hit2Pan = hit2Hz >= STEREO_MIN_OSC_HZ ? TIDE_CLEAR_CADENCE_HIT2_PAN : 0;
      const activeBeforeHit2 = this.activeVoices.length;
      this.spawnFilteredToneVoice(
        'triangle',
        hit2Hz,
        undefined,
        t1,
        TIDE_CLEAR_CADENCE_HIT2_DUR_SEC,
        TIDE_CLEAR_CADENCE_HIT2_ATTACK_SEC,
        TIDE_CLEAR_CADENCE_HIT2_SUSTAIN_SEC,
        hit2Gain,
        'bandpass',
        hit2FilterStartHz,
        hit2FilterEndHz,
        TIDE_CLEAR_CADENCE_HIT2_FILTER_Q,
        4,
        hit2Pan,
      );
      if (this.activeVoices.length > activeBeforeHit2) {
        emitted = true;
      }
    }

    if (emitted) {
      this.lastTideClearCadenceSec = safeNow;
    }
  }

  private scheduleIronspineStep(form: 1 | 2 | 3, step: number, time: number, stepDur: number): void {
    const root = 55.0; // A1 Phrygian
    if (form === 1) {
      const bass = IRON_F1_BASS[step] ?? REST;
      if (bass !== REST) {
        this.spawnToneVoice('sawtooth', semitoneHz(root, bass), undefined, time, stepDur * 3.1, 0.01, 0.1, 0.1, 4);
      }
      const kick = IRON_F1_KICK[step] ?? 0;
      if (kick > 0) {
        this.spawnKickVoice(time, kick * 0.125, 110, 38, 0.1);
      }
      const clank = IRON_F1_CLANK[step] ?? 0;
      if (clank > 0) {
        const clankPan = step === 4 ? -HAT_PAN_WIDTH : HAT_PAN_WIDTH;
        this.spawnNoiseVoice('white', time, 0.075, 0.002, clank * 0.07, 'bandpass', 1850, 1250, 3.2, 2, clankPan);
      }
      return;
    }

    if (form === 2) {
      const bass = IRON_F2_BASS[step] ?? REST;
      if (bass !== REST) {
        this.spawnToneVoice('sawtooth', semitoneHz(root, bass), undefined, time, stepDur * 1.55, 0.006, 0.04, 0.105, 4);
      }
      const kick = IRON_F2_KICK[step] ?? 0;
      if (kick > 0) {
        this.spawnKickVoice(time, kick * 0.125, 115, 38, 0.095);
      }
      const clank = IRON_F2_CLANK[step] ?? 0;
      if (clank > 0) {
        this.spawnNoiseVoice(
          'white',
          time,
          0.062,
          0.002,
          clank * 0.072,
          'bandpass',
          2100,
          1380,
          3.6,
          2,
          resolveBossSweepPan(step),
        );
      }
      return;
    }

    // Form 3: Furnace 16th bass + b2/tritone stabs + relentless industrial percussion
    const bass = IRON_F3_BASS[step] ?? REST;
    if (bass !== REST) {
      this.spawnToneVoice('sawtooth', semitoneHz(root, bass), undefined, time, stepDur * 0.85, 0.004, 0.02, 0.105, 4);
    }
    const stab = IRON_F3_STAB[step] ?? REST;
    if (stab !== REST) {
      this.spawnToneVoice('square', semitoneHz(root, stab), undefined, time, stepDur * 1.1, 0.004, 0.02, 0.068, 3);
    }
    const kick = IRON_F3_KICK[step] ?? 0;
    if (kick > 0) {
      this.spawnKickVoice(time, kick * 0.125, 122, 40, 0.085);
    }
    const clank = IRON_F3_CLANK[step] ?? 0;
    if (clank > 0) {
      this.spawnNoiseVoice(
        'white',
        time,
        0.052,
        0.002,
        clank * 0.072,
        'bandpass',
        2350,
        1500,
        3.8,
        1,
        resolveBossSweepPan(step),
      );
    }
  }

  private scheduleVeilcasterStep(
    form: 1 | 2 | 3,
    step: number,
    bar: number,
    time: number,
    stepDur: number,
  ): void {
    const root = 73.4; // D2 Dorian / Harmonic Minor
    const barTurnaround = (bar & 1) === 1 && step === 14 ? 2 : 0;

    if (form === 1) {
      const sub = VEIL_F1_SUB[step] ?? REST;
      if (sub !== REST) {
        this.spawnToneVoice('sine', semitoneHz(root, sub), undefined, time, stepDur * 4.5, 0.03, 0.15, 0.1, 4);
      }
      const arp = VEIL_F1_ARP[step] ?? REST;
      if (arp !== REST) {
        const arpHz = semitoneHz(root, arp + barTurnaround);
        const arpPan = arpHz >= STEREO_MIN_OSC_HZ ? resolveBossSweepPan(step) : 0;
        this.spawnFilteredToneVoice(
          'triangle',
          arpHz,
          undefined,
          time,
          stepDur * 1.45,
          0.006,
          0.02,
          0.065,
          'bandpass',
          1650,
          980,
          2.6,
          3,
          arpPan,
        );
      }
      const kick = VEIL_F1_KICK[step] ?? 0;
      if (kick > 0) {
        this.spawnKickVoice(time, kick * 0.105, 102, 46, 0.095);
      }
      return;
    }

    if (form === 2) {
      const bass = VEIL_F2_BASS[step] ?? REST;
      if (bass !== REST) {
        this.spawnToneVoice('triangle', semitoneHz(root, bass), undefined, time, stepDur * 2.2, 0.01, 0.05, 0.098, 4);
      }
      const arp = VEIL_F2_ARP[step] ?? REST;
      if (arp !== REST) {
        const arpHz = semitoneHz(root, arp);
        const arpPan = arpHz >= STEREO_MIN_OSC_HZ ? resolveBossSweepPan(step) : 0;
        this.spawnFilteredToneVoice(
          'triangle',
          arpHz,
          undefined,
          time,
          stepDur * 0.92,
          0.004,
          0.01,
          0.068,
          'bandpass',
          2100,
          1200,
          3.0,
          3,
          arpPan,
        );
      }
      const kick = VEIL_F2_KICK[step] ?? 0;
      if (kick > 0) {
        this.spawnKickVoice(time, kick * 0.11, 108, 44, 0.09);
      }
      const tick = VEIL_F2_TICK[step] ?? 0;
      if (tick > 0) {
        const tickPan = ((step >> 1) & 1) === 0 ? -HAT_PAN_WIDTH : HAT_PAN_WIDTH;
        this.spawnNoiseVoice('white', time, 0.034, 0.002, tick * 0.052, 'highpass', 5600, 7200, 1.5, 1, tickPan);
      }
      return;
    }

    // Form 3: Urgent octave-doubled surge + rapid crystalline arp
    const bass = VEIL_F3_BASS[step] ?? REST;
    if (bass !== REST) {
      this.spawnToneVoice('sawtooth', semitoneHz(root, bass), undefined, time, stepDur * 0.85, 0.004, 0.01, 0.095, 4);
    }
    const arp = VEIL_F3_ARP[step] ?? REST;
    if (arp !== REST) {
      const arpHz = semitoneHz(root, arp);
      const arpPan = arpHz >= STEREO_MIN_OSC_HZ ? resolveBossSweepPan(step) : 0;
      this.spawnToneVoice('triangle', arpHz, undefined, time, stepDur * 0.78, 0.003, 0.01, 0.066, 3, arpPan);
    }
    const kick = VEIL_F3_KICK[step] ?? 0;
    if (kick > 0) {
      this.spawnKickVoice(time, kick * 0.12, 118, 44, 0.082);
    }
    const tick = VEIL_F3_TICK[step] ?? 0;
    if (tick > 0) {
      const tickPan = ((step >> 2) & 1) === 0 ? -HAT_PAN_WIDTH : HAT_PAN_WIDTH;
      this.spawnNoiseVoice('white', time, 0.03, 0.002, tick * 0.054, 'highpass', 6400, 8200, 1.4, 1, tickPan);
    }
  }

  private scheduleBreachfangStep(form: 1 | 2 | 3, step: number, time: number, stepDur: number): void {
    const root = 46.25; // F#1 Phrygian / Locrian
    if (form === 1) {
      const bass = BREACH_F1_BASS[step] ?? REST;
      if (bass !== REST) {
        const shape: AudioToneShape = (step & 1) === 0 ? 'sawtooth' : 'square';
        this.spawnToneVoice(shape, semitoneHz(root, bass), undefined, time, stepDur * 0.88, 0.004, 0.01, 0.105, 4);
      }
      const kick = BREACH_F1_KICK[step] ?? 0;
      if (kick > 0) {
        this.spawnKickVoice(time, kick * 0.125, 124, 38, 0.09);
      }
      return;
    }

    if (form === 2) {
      const bass = BREACH_F2_BASS[step] ?? REST;
      if (bass !== REST) {
        this.spawnToneVoice('sawtooth', semitoneHz(root, bass), undefined, time, stepDur * 0.82, 0.004, 0.01, 0.105, 4);
      }
      const sweep = BREACH_F2_SWEEP[step] ?? REST;
      if (sweep !== REST) {
        this.spawnFilteredToneVoice(
          'square',
          semitoneHz(root, sweep),
          undefined,
          time,
          stepDur * 1.15,
          0.004,
          0.02,
          0.068,
          'lowpass',
          1950,
          360,
          3.6,
          3,
        );
      }
      const kick = BREACH_F2_KICK[step] ?? 0;
      if (kick > 0) {
        this.spawnKickVoice(time, kick * 0.125, 128, 38, 0.082);
      }
      const snap = BREACH_F2_SNAP[step] ?? 0;
      if (snap > 0) {
        this.spawnNoiseVoice(
          'pink',
          time,
          0.048,
          0.002,
          snap * 0.068,
          'bandpass',
          1800,
          950,
          1.8,
          1,
          resolveBossSweepPan(step),
        );
      }
      return;
    }

    // Form 3: Frenetic climax drive
    const bass = BREACH_F3_BASS[step] ?? REST;
    if (bass !== REST) {
      const shape: AudioToneShape = (step & 2) === 0 ? 'sawtooth' : 'square';
      this.spawnToneVoice(shape, semitoneHz(root, bass), undefined, time, stepDur * 0.8, 0.003, 0.01, 0.108, 4);
    }
    const stab = BREACH_F3_STAB[step] ?? REST;
    if (stab !== REST) {
      this.spawnFilteredToneVoice(
        'square',
        semitoneHz(root, stab),
        undefined,
        time,
        stepDur * 0.76,
        0.003,
        0.01,
        0.064,
        'lowpass',
        2600,
        520,
        3.2,
        3,
      );
    }
    const kick = BREACH_F3_KICK[step] ?? 0;
    if (kick > 0) {
      this.spawnKickVoice(time, kick * 0.125, 132, 38, 0.076);
    }
    const snap = BREACH_F3_SNAP[step] ?? 0;
    if (snap > 0) {
      this.spawnNoiseVoice(
        'white',
        time,
        0.036,
        0.002,
        snap * 0.062,
        'bandpass',
        2400,
        1100,
        1.6,
        1,
        resolveBossSweepPan(step),
      );
    }
  }

  private scheduleAshencrownStep(form: 1 | 2 | 3, step: number, time: number, stepDur: number): void {
    const rootD1 = 36.7; // D1 Imperial Brass foundation (D2 = +12 = 73.4Hz)
    if (form === 1) {
      // Law 1: Austere imperial brass fifths + solemn war drums
      const sub = ASHEN_F1_SUB[step] ?? REST;
      if (sub !== REST) {
        this.spawnToneVoice('sine', semitoneHz(rootD1, sub), undefined, time, stepDur * 5.2, 0.04, 0.2, 0.115, 4);
      }
      const brass = ASHEN_F1_BRASS[step] ?? REST;
      if (brass !== REST) {
        const rootHz = semitoneHz(rootD1, brass);
        const fifthHz = semitoneHz(rootD1, brass + 7);
        this.spawnFilteredToneVoice(
          'sawtooth',
          rootHz,
          undefined,
          time,
          stepDur * 3.6,
          0.035,
          0.14,
          0.075,
          'lowpass',
          920,
          420,
          1.4,
          3,
        );
        this.spawnFilteredToneVoice(
          'sawtooth',
          fifthHz,
          undefined,
          time,
          stepDur * 3.6,
          0.04,
          0.14,
          0.065,
          'lowpass',
          1050,
          460,
          1.4,
          3,
        );
      }
      const kick = ASHEN_F1_KICK[step] ?? 0;
      if (kick > 0) {
        this.spawnKickVoice(time, kick * 0.125, 106, 36, 0.105);
      }
      return;
    }

    if (form === 2) {
      // Law 2: Swarming 16th D-minor ostinato + double-kick
      const ostinato = ASHEN_F2_OSTINATO[step] ?? REST;
      if (ostinato !== REST) {
        this.spawnToneVoice('sawtooth', semitoneHz(rootD1, ostinato), undefined, time, stepDur * 0.84, 0.004, 0.01, 0.095, 3);
      }
      const sub = ASHEN_F2_SUB[step] ?? REST;
      if (sub !== REST) {
        this.spawnToneVoice('sine', semitoneHz(rootD1, sub), undefined, time, stepDur * 4.5, 0.02, 0.14, 0.115, 4);
      }
      const kick = ASHEN_F2_KICK[step] ?? 0;
      if (kick > 0) {
        this.spawnKickVoice(time, kick * 0.125, 116, 36, 0.088);
      }
      return;
    }

    // Law 3: Full redline brinkmanship (widest filter 3200Hz, brass stabs + rapid arp + D1 sub weight)
    const sub = ASHEN_F3_SUB[step] ?? REST;
    if (sub !== REST) {
      this.spawnToneVoice('sine', semitoneHz(rootD1, sub), undefined, time, stepDur * 2.8, 0.012, 0.08, 0.12, 4);
    }
    const brass = ASHEN_F3_BRASS[step] ?? REST;
    if (brass !== REST) {
      const rootHz = semitoneHz(rootD1, brass);
      const fifthHz = semitoneHz(rootD1, brass + 7);
      this.spawnToneVoice('sawtooth', rootHz, undefined, time, stepDur * 1.9, 0.012, 0.05, 0.072, 3);
      this.spawnToneVoice('sawtooth', fifthHz, undefined, time, stepDur * 1.9, 0.014, 0.05, 0.064, 3);
      if (step === 0 || step === 12) {
        const thirdHz = semitoneHz(rootD1, brass + 15);
        const thirdPan = thirdHz >= STEREO_MIN_OSC_HZ ? 0.28 : 0;
        this.spawnToneVoice('triangle', thirdHz, undefined, time, stepDur * 1.7, 0.014, 0.04, 0.052, 2, thirdPan);
      }
    }
    const arp = ASHEN_F3_ARP[step] ?? REST;
    if (arp !== REST) {
      const arpHz = semitoneHz(rootD1, arp);
      const arpPan = arpHz >= STEREO_MIN_OSC_HZ ? resolveBossSweepPan(step) : 0;
      this.spawnToneVoice('sawtooth', arpHz, undefined, time, stepDur * 0.72, 0.003, 0.01, 0.058, 2, arpPan);
    }
    const kick = ASHEN_F3_KICK[step] ?? 0;
    if (kick > 0) {
      this.spawnKickVoice(time, kick * 0.125, 122, 36, 0.078);
    }
    const hat = ASHEN_F3_HAT[step] ?? 0;
    if (hat > 0) {
      const hatPan = step === 1 || step === 7 || step === 13 ? -HAT_PAN_WIDTH : HAT_PAN_WIDTH;
      this.spawnNoiseVoice('white', time, 0.028, 0.002, hat * 0.05, 'highpass', 7200, 8800, 1.1, 1, hatPan);
    }
  }

  private scheduleDawnPadStep(step: number, _bar: number, time: number, stepDur: number): void {
    // Warm D-major dawn resolution harmonic pad: D3 146.83 (mono center) / A3 220 / D4 293.66 / F#4 369.99 Hz
    if (step === 0) {
      this.spawnToneVoice('sine', DAWN_D3_HZ, undefined, time, stepDur * 13.5, 0.18, 0.55, 0.078, 4);
      this.spawnToneVoice('triangle', DAWN_A3_HZ, undefined, time, stepDur * 13.0, 0.22, 0.5, 0.062, 3, -0.24);
    } else if (step === 4) {
      this.spawnToneVoice('triangle', DAWN_D4_HZ, undefined, time, stepDur * 10.5, 0.16, 0.35, 0.058, 3, DAWN_CHORD_PANS[2]);
    } else if (step === 8) {
      this.spawnToneVoice('sine', DAWN_FS4_HZ, undefined, time, stepDur * 8.5, 0.14, 0.3, 0.052, 2, DAWN_CHORD_PANS[3]);
    }
  }

  private scheduleVictoryStep(step: number, bar: number, time: number, stepDur: number): void {
    if (step === 0) {
      const baseHz = DAWN_PAD_HZ[0] ?? DAWN_D3_HZ;
      const fifthHz = DAWN_PAD_HZ[1] ?? DAWN_A3_HZ;
      this.spawnToneVoice('sine', baseHz, undefined, time, stepDur * 13.0, 0.16, 0.5, 0.074, 4);
      this.spawnToneVoice('triangle', fifthHz, undefined, time, stepDur * 12.0, 0.2, 0.45, 0.056, 3, DAWN_CHORD_PANS[1]);
    } else if (step === 6) {
      this.spawnToneVoice('triangle', DAWN_FS4_HZ, undefined, time, stepDur * 8.0, 0.12, 0.25, 0.048, 2, DAWN_CHORD_PANS[2]);
    } else if (step === 12) {
      const chimeIdx = bar % VICTORY_CHIME_HZ.length;
      const chimeHz = VICTORY_CHIME_HZ[chimeIdx] ?? DAWN_D4_HZ;
      const chimePan = DAWN_CHORD_PANS[chimeIdx] ?? 0;
      this.spawnToneVoice('sine', chimeHz, undefined, time, stepDur * 5.0, 0.05, 0.12, 0.044, 2, chimePan);
    }
  }

  private triggerDefeatDecayPad(nowSec: number): void {
    const baseTime = nowSec + REANCHOR_LEAD_SEC;
    for (let i = 0; i < DEFEAT_PAD_HZ.length; i += 1) {
      const hz = DEFEAT_PAD_HZ[i] ?? 146.83;
      const offset = DEFEAT_PAD_OFFSETS[i] ?? 0;
      const dur = DEFEAT_PAD_DURS[i] ?? 1.8;
      const gain = DEFEAT_PAD_GAINS[i] ?? 0.068;
      const shape: AudioToneShape = i < 2 ? 'triangle' : 'sine';
      this.spawnToneVoice(shape, hz, undefined, baseTime + offset, dur, 0.14, 0.25, gain, 4);
    }
  }

  // ============================================================================
  // Voice Synthesis & Hard-Capped Voice Management
  // ============================================================================

  private spawnKickVoice(
    startTime: number,
    peakGain: number,
    startHz: number,
    endHz: number,
    durationSec: number,
  ): void {
    this.spawnToneVoice('sine', startHz, endHz, startTime, durationSec, 0.002, 0, peakGain, 3);
  }

  private connectVoiceWithOptionalPan(
    ctx: AudioContextLike,
    gainNode: GainNodeLike,
    dest: AudioNodeLike,
    safeStart: number,
    pan: number | undefined,
  ): StereoPannerNodeLike | null {
    const clampedPan = this.spatialPanEnabled ? sanitizeVoicePan(pan) : 0;
    if (clampedPan !== 0 && typeof ctx.createStereoPanner === 'function') {
      let panner: StereoPannerNodeLike | null = null;
      let gainWired = false;
      try {
        panner = ctx.createStereoPanner();
        panner.pan.value = clampedPan;
        panner.pan.setValueAtTime(clampedPan, safeStart);
        gainNode.connect(panner);
        gainWired = true;
        panner.connect(dest);
        return panner;
      } catch {
        // Fallback to direct mono bus wiring if StereoPanner creation or connection fails.
        if (gainWired) {
          safeDisconnect(gainNode);
        }
        safeDisconnect(panner);
      }
    }
    gainNode.connect(dest);
    return null;
  }

  private spawnToneVoice(
    shape: AudioToneShape,
    startHz: number,
    endHz: number | undefined,
    startTime: number,
    durationSec: number,
    attackSec: number,
    sustainSec: number,
    peakGain: number,
    priority: MusicVoicePriority,
    pan?: number,
  ): void {
    const ctx = this.ctx;
    const dest = this.musicFilter;
    if (ctx === null || dest === null || ctx.state !== 'running') {
      return;
    }
    if (!this.checkVoiceSlot(priority)) {
      return;
    }
    const victim = this.pendingPreemptVictim;
    this.pendingPreemptVictim = null;

    const safeStart = sanitizeVoiceStartTime(startTime);
    let osc: OscillatorNodeLike | null = null;
    let gainNode: GainNodeLike | null = null;
    let panner: StereoPannerNodeLike | null = null;
    let started = false;

    try {
      const maxHz = getContextMaxFreqHz(ctx);
      osc = ctx.createOscillator();
      osc.type = shape;
      this.scheduleFreqParam(osc.frequency, safeStart, durationSec, startHz, endHz, maxHz);

      gainNode = ctx.createGain();
      const endTime = this.scheduleADREnvelope(
        gainNode.gain,
        safeStart,
        safeVoicePeak(peakGain),
        attackSec,
        durationSec,
        sustainSec,
      );

      osc.connect(gainNode);
      const safeStartHz = safeFreqHz(startHz, maxHz);
      const safeEndHz = endHz === undefined ? undefined : safeFreqHz(endHz, maxHz);
      const effectivePan =
        safeStartHz >= STEREO_MIN_OSC_HZ &&
        (safeEndHz === undefined || safeEndHz >= STEREO_MIN_OSC_HZ)
          ? pan
          : 0;
      panner = this.connectVoiceWithOptionalPan(ctx, gainNode, dest, safeStart, effectivePan);

      const stopTime = endTime + STOP_PAD_SEC;
      osc.start(safeStart);
      started = true;
      osc.stop(stopTime);

      if (victim !== null) {
        this.fadeOutVoice(victim, safeStart);
      }
      this.registerActiveVoice(osc, null, gainNode, panner, priority, safeStart, stopTime);
    } catch {
      if (osc !== null) {
        safeClearOnEnded(osc);
        if (started) {
          safeStop(osc);
        }
        safeDisconnect(osc);
      }
      safeDisconnect(gainNode);
      safeDisconnect(panner);
    }
  }

  private spawnFilteredToneVoice(
    shape: AudioToneShape,
    startHz: number,
    endHz: number | undefined,
    startTime: number,
    durationSec: number,
    attackSec: number,
    sustainSec: number,
    peakGain: number,
    filterType: BiquadFilterType,
    filterStartHz: number,
    filterEndHz: number | undefined,
    filterQ: number,
    priority: MusicVoicePriority,
    pan?: number,
  ): void {
    const ctx = this.ctx;
    const dest = this.musicFilter;
    if (ctx === null || dest === null || ctx.state !== 'running') {
      return;
    }
    if (!this.checkVoiceSlot(priority)) {
      return;
    }
    const victim = this.pendingPreemptVictim;
    this.pendingPreemptVictim = null;

    const safeStart = sanitizeVoiceStartTime(startTime);
    let osc: OscillatorNodeLike | null = null;
    let filter: BiquadFilterNodeLike | null = null;
    let gainNode: GainNodeLike | null = null;
    let panner: StereoPannerNodeLike | null = null;
    let started = false;

    try {
      const maxHz = getContextMaxFreqHz(ctx);
      osc = ctx.createOscillator();
      osc.type = shape;
      this.scheduleFreqParam(osc.frequency, safeStart, durationSec, startHz, endHz, maxHz);

      filter = ctx.createBiquadFilter();
      filter.type = filterType;
      const safeQ = clampFinite(filterQ, 0.5, 10, 1.2);
      filter.Q.value = safeQ;
      filter.Q.setValueAtTime(safeQ, safeStart);
      this.scheduleFreqParam(filter.frequency, safeStart, durationSec, filterStartHz, filterEndHz, maxHz);

      gainNode = ctx.createGain();
      const endTime = this.scheduleADREnvelope(
        gainNode.gain,
        safeStart,
        safeVoicePeak(peakGain),
        attackSec,
        durationSec,
        sustainSec,
      );

      osc.connect(filter);
      filter.connect(gainNode);
      const safeStartHz = safeFreqHz(startHz, maxHz);
      const safeEndHz = endHz === undefined ? undefined : safeFreqHz(endHz, maxHz);
      const effectivePan =
        safeStartHz >= STEREO_MIN_OSC_HZ &&
        (safeEndHz === undefined || safeEndHz >= STEREO_MIN_OSC_HZ)
          ? pan
          : 0;
      panner = this.connectVoiceWithOptionalPan(ctx, gainNode, dest, safeStart, effectivePan);

      const stopTime = endTime + STOP_PAD_SEC;
      osc.start(safeStart);
      started = true;
      osc.stop(stopTime);

      if (victim !== null) {
        this.fadeOutVoice(victim, safeStart);
      }
      this.registerActiveVoice(osc, filter, gainNode, panner, priority, safeStart, stopTime);
    } catch {
      if (osc !== null) {
        safeClearOnEnded(osc);
        if (started) {
          safeStop(osc);
        }
        safeDisconnect(osc);
      }
      safeDisconnect(filter);
      safeDisconnect(gainNode);
      safeDisconnect(panner);
    }
  }

  private spawnNoiseVoice(
    color: 'white' | 'pink',
    startTime: number,
    durationSec: number,
    attackSec: number,
    peakGain: number,
    filterType: BiquadFilterType,
    filterStartHz: number,
    filterEndHz: number | undefined,
    filterQ: number,
    priority: MusicVoicePriority,
    pan?: number,
  ): void {
    const ctx = this.ctx;
    const dest = this.musicFilter;
    const buffer = color === 'pink' ? this.pinkBuf : this.whiteBuf;
    if (ctx === null || dest === null || buffer === null || ctx.state !== 'running') {
      return;
    }
    if (!this.checkVoiceSlot(priority)) {
      return;
    }
    const victim = this.pendingPreemptVictim;
    this.pendingPreemptVictim = null;

    const safeStart = sanitizeVoiceStartTime(startTime);
    let source: AudioBufferSourceNodeLike | null = null;
    let filter: BiquadFilterNodeLike | null = null;
    let gainNode: GainNodeLike | null = null;
    let panner: StereoPannerNodeLike | null = null;
    let started = false;

    try {
      const maxHz = getContextMaxFreqHz(ctx);
      source = ctx.createBufferSource();
      source.buffer = buffer;
      source.loop = true;

      filter = ctx.createBiquadFilter();
      filter.type = filterType;
      const safeQ = clampFinite(filterQ, 0.5, 10, 1.0);
      filter.Q.value = safeQ;
      filter.Q.setValueAtTime(safeQ, safeStart);
      this.scheduleFreqParam(filter.frequency, safeStart, durationSec, filterStartHz, filterEndHz, maxHz);

      gainNode = ctx.createGain();
      const endTime = this.scheduleADREnvelope(
        gainNode.gain,
        safeStart,
        safeVoicePeak(peakGain),
        attackSec,
        durationSec,
        0,
      );

      source.connect(filter);
      filter.connect(gainNode);
      panner = this.connectVoiceWithOptionalPan(ctx, gainNode, dest, safeStart, pan);

      const stopTime = endTime + STOP_PAD_SEC;
      const offset = this.nextBufferOffset(buffer);
      source.start(safeStart, offset);
      started = true;
      source.stop(stopTime);

      if (victim !== null) {
        this.fadeOutVoice(victim, safeStart);
      }
      this.registerActiveVoice(source, filter, gainNode, panner, priority, safeStart, stopTime);
    } catch {
      if (source !== null) {
        safeClearOnEnded(source);
        if (started) {
          safeStop(source);
        }
        safeDisconnect(source);
      }
      safeDisconnect(filter);
      safeDisconnect(gainNode);
      safeDisconnect(panner);
    }
  }

  private scheduleADREnvelope(
    gainParam: AudioParamLike,
    startTime: number,
    peakGain: number,
    attackSec: number,
    totalDurationSec: number,
    sustainSec: number,
  ): number {
    const safeStart = sanitizeVoiceStartTime(startTime);
    const safeDuration = clampFinite(totalDurationSec, 0.025, MAX_VOICE_DURATION_SEC, 0.06);
    const tailSec = TAIL_FADE_SEC;
    const finiteAttack = Number.isFinite(attackSec) ? attackSec : 0.002;
    const safeAttack = Math.max(0.002, Math.min(finiteAttack, safeDuration - tailSec - 0.006));
    const safePeak = safeExpValue(peakGain);
    const finiteSustain = Number.isFinite(sustainSec) && sustainSec > 0 ? sustainSec : 0;

    const attackEnd = safeStart + safeAttack;
    const maxSustainEnd = safeStart + safeDuration - tailSec - 0.004;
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

    this.lastAdrPeak = safePeak;
    this.lastAdrAttackEnd = attackEnd;
    this.lastAdrSustainEnd = sustainEnd > attackEnd ? sustainEnd : attackEnd;
    this.lastAdrExpEnd = expEnd;
    this.lastAdrEndTime = endTime;

    return endTime;
  }

  private scheduleFreqParam(
    freqParam: AudioParamLike,
    startTime: number,
    durationSec: number,
    startHz: number,
    endHz: number | undefined,
    maxHz: number,
  ): void {
    const safeStart = sanitizeVoiceStartTime(startTime);
    const sHz = safeFreqHz(startHz, maxHz);
    freqParam.value = sHz;
    freqParam.setValueAtTime(sHz, safeStart);

    if (endHz !== undefined) {
      const eHz = safeFreqHz(endHz, maxHz);
      const safeDur = clampFinite(durationSec, 0.01, MAX_VOICE_DURATION_SEC, 0.05);
      freqParam.exponentialRampToValueAtTime(eHz, safeStart + safeDur);
    }
  }

  private checkVoiceSlot(priority: MusicVoicePriority): boolean {
    this.pendingPreemptVictim = null;
    if (this.activeVoices.length < MAX_MUSIC_VOICES) {
      return true;
    }
    // Find lowest-priority, earliest-expiring voice to preempt if eligible.
    let candidate: ActiveMusicVoice | null = null;
    const voices = this.activeVoices;
    for (let i = 0; i < voices.length; i += 1) {
      const voice = voices[i];
      if (
        voice === undefined ||
        (voice.priority > priority && !isMusicExpiryPoisoned(voice) && !isMusicEndPoisoned(voice))
      ) {
        continue;
      }
      if (candidate === null || isBetterActiveMusicVictim(voice, candidate)) {
        candidate = voice;
      }
    }
    if (candidate === null) {
      return false;
    }
    this.pendingPreemptVictim = candidate;
    return true;
  }

  private createPooledVoice(): ActiveMusicVoice {
    const onEndedByEpoch = new Array<AudioEndedHandler>(MUSIC_ONENDED_EPOCH_COUNT);
    const voice: ActiveMusicVoice = {
      source: null,
      filter: null,
      gain: null,
      panner: null,
      priority: 1,
      startedAtSec: 0,
      peakGain: MIN_EXP_VALUE,
      attackEndSec: 0,
      sustainEndSec: 0,
      expEndSec: 0,
      endTimeSec: 0,
      fadeStartSec: Number.POSITIVE_INFINITY,
      expiresAtSec: 0,
      released: true,
      fading: false,
      panRecentered: false,
      inUse: false,
      epoch: 0,
      onEndedByEpoch,
    };
    for (let e = 0; e < MUSIC_ONENDED_EPOCH_COUNT; e += 1) {
      onEndedByEpoch[e] = this.createVoiceOnEndedHandler(voice, e);
    }
    return voice;
  }

  private createVoiceOnEndedHandler(
    voice: ActiveMusicVoice,
    expectedEpoch: number,
  ): AudioEndedHandler {
    const engine = this;
    return function onMusicVoiceEnded(this: unknown, ev?: unknown): void {
      if (!voice.inUse || voice.epoch !== expectedEpoch || voice.source === null) {
        return;
      }
      if (ev !== undefined && ev !== null && typeof ev === 'object' && 'target' in ev) {
        const target = (ev as { readonly target?: unknown }).target;
        if (target !== undefined && target !== voice.source) {
          return;
        }
      }
      if (
        this !== undefined &&
        this !== null &&
        typeof this === 'object' &&
        'disconnect' in this &&
        'start' in this &&
        this !== voice.source
      ) {
        return;
      }
      if (!voice.released) {
        engine.releaseVoiceImmediate(voice, false);
      } else if (voice.fading) {
        voice.fading = false;
        engine.finalizeFadingVoice(voice);
      }
    };
  }

  private acquireVoiceSlot(): ActiveMusicVoice | null {
    while (this.freeVoiceCount === 0 && this.fadingVoices.length > 0) {
      let oldest: ActiveMusicVoice | undefined = undefined;
      const fading = this.fadingVoices;
      for (let i = 0; i < fading.length; i += 1) {
        const candidate = fading[i];
        if (candidate === undefined) {
          continue;
        }
        if (oldest === undefined || isEarlierMusicExpiry(candidate, oldest)) {
          oldest = candidate;
        }
      }
      if (oldest === undefined) {
        fading.pop();
        continue;
      }
      oldest.fading = false;
      const oldestSource = oldest.source;
      if (oldestSource !== null) {
        safeClearOnEnded(oldestSource);
        safeStop(oldestSource);
      }
      this.finalizeFadingVoice(oldest);
    }
    if (this.freeVoiceCount === 0 && this.activeVoices.length > 0) {
      let oldestActive: ActiveMusicVoice | undefined = undefined;
      const voices = this.activeVoices;
      for (let i = 0; i < voices.length; i += 1) {
        const candidate = voices[i];
        if (candidate === undefined) {
          continue;
        }
        if (oldestActive === undefined || isBetterActiveMusicVictim(candidate, oldestActive)) {
          oldestActive = candidate;
        }
      }
      if (oldestActive !== undefined) {
        this.releaseVoiceImmediate(oldestActive, true);
      }
    }
    if (this.freeVoiceCount === 0) {
      return null;
    }
    const capacity = this.freeVoiceQueue.length;
    const voice = this.freeVoiceQueue[this.freeVoiceHead];
    this.freeVoiceHead += 1;
    if (this.freeVoiceHead >= capacity) {
      this.freeVoiceHead = 0;
    }
    this.freeVoiceCount -= 1;
    return voice ?? null;
  }

  private returnVoiceToPool(voice: ActiveMusicVoice): void {
    if (!voice.inUse) {
      return;
    }
    voice.inUse = false;
    voice.released = true;
    voice.fading = false;
    voice.panRecentered = false;
    voice.source = null;
    voice.filter = null;
    voice.gain = null;
    voice.panner = null;

    const capacity = this.freeVoiceQueue.length;
    if (this.freeVoiceCount < capacity) {
      this.freeVoiceQueue[this.freeVoiceTail] = voice;
      this.freeVoiceTail += 1;
      if (this.freeVoiceTail >= capacity) {
        this.freeVoiceTail = 0;
      }
      this.freeVoiceCount += 1;
    }
  }

  private registerActiveVoice(
    source: OscillatorNodeLike | AudioBufferSourceNodeLike,
    filter: BiquadFilterNodeLike | null,
    gain: GainNodeLike,
    panner: StereoPannerNodeLike | null,
    priority: MusicVoicePriority,
    startedAtSec: number,
    stopTime: number,
  ): void {
    const voice = this.acquireVoiceSlot();
    if (voice === null) {
      safeClearOnEnded(source);
      safeStop(source);
      safeDisconnect(source);
      safeDisconnect(filter);
      safeDisconnect(gain);
      safeDisconnect(panner);
      return;
    }

    voice.epoch = (voice.epoch + 1) & MUSIC_ONENDED_EPOCH_MASK;
    voice.source = source;
    voice.filter = filter;
    voice.gain = gain;
    voice.panner = panner;
    voice.priority = priority;
    voice.startedAtSec = startedAtSec;
    voice.peakGain = this.lastAdrPeak;
    voice.attackEndSec = this.lastAdrAttackEnd;
    voice.sustainEndSec = this.lastAdrSustainEnd;
    voice.expEndSec = this.lastAdrExpEnd;
    voice.endTimeSec = this.lastAdrEndTime;
    voice.fadeStartSec = Number.POSITIVE_INFINITY;
    voice.expiresAtSec = stopTime + VOICE_EXPIRY_MARGIN_SEC;
    voice.released = false;
    voice.fading = false;
    voice.panRecentered = false;
    voice.inUse = true;

    this.activeVoices.push(voice);

    try {
      source.onended = voice.onEndedByEpoch[voice.epoch]!;
    } catch {
      this.releaseVoiceImmediate(voice, true);
    }
  }

  private sampleVoiceGain(voice: ActiveMusicVoice, nowSec: number): number {
    if (!Number.isFinite(nowSec) || nowSec <= voice.startedAtSec) {
      return 0;
    }
    if (nowSec < voice.attackEndSec && voice.attackEndSec > voice.startedAtSec) {
      const ratio = (nowSec - voice.startedAtSec) / (voice.attackEndSec - voice.startedAtSec);
      return clampFinite(voice.peakGain * ratio, 0, MAX_VOICE_PEAK_GAIN, 0);
    }
    if (nowSec <= voice.sustainEndSec) {
      return clampFinite(voice.peakGain, 0, MAX_VOICE_PEAK_GAIN, 0);
    }
    if (nowSec < voice.expEndSec && voice.expEndSec > voice.sustainEndSec) {
      const ratio = (nowSec - voice.sustainEndSec) / (voice.expEndSec - voice.sustainEndSec);
      const base = voice.peakGain > MIN_EXP_VALUE ? voice.peakGain : MIN_EXP_VALUE;
      const val = base * Math.pow(MIN_EXP_VALUE / base, ratio);
      return clampFinite(val, 0, MAX_VOICE_PEAK_GAIN, 0);
    }
    if (nowSec < voice.endTimeSec && voice.endTimeSec > voice.expEndSec) {
      const ratio = (nowSec - voice.expEndSec) / (voice.endTimeSec - voice.expEndSec);
      return clampFinite(MIN_EXP_VALUE * (1 - ratio), 0, MAX_VOICE_PEAK_GAIN, 0);
    }
    return 0;
  }

  private fadeOutVoice(voice: ActiveMusicVoice, fadeNowSec: number): void {
    if (voice.released) {
      return;
    }
    if (
      this.disposed ||
      this.ctx === null ||
      this.ctx.state === 'closed' ||
      isMusicExpiryPoisoned(voice) ||
      isMusicEndPoisoned(voice)
    ) {
      this.releaseVoiceImmediate(voice, true);
      return;
    }

    voice.released = true;
    this.removeVoiceFrom(this.activeVoices, voice);

    const fadeStart = sanitizeVoiceStartTime(fadeNowSec);
    const fadeEnd = fadeStart + TAIL_FADE_SEC;
    if (voice.startedAtSec > fadeStart) {
      const gain = voice.gain;
      if (gain !== null) {
        try {
          const gainParam = gain.gain;
          gainParam.cancelScheduledValues(fadeStart);
          gainParam.setValueAtTime(0, fadeStart);
          gainParam.linearRampToValueAtTime(0, fadeEnd);
        } catch {
          // Ignore closed or invalid context state.
        }
      }
      const source = voice.source;
      if (source !== null) {
        safeClearOnEnded(source);
        safeStopAt(source, voice.startedAtSec);
      }
      disconnectVoiceNodes(voice);
      this.returnVoiceToPool(voice);
      return;
    }

    if (voice.endTimeSec <= fadeStart) {
      const rawCtxNow =
        Number.isFinite(this.ctx.currentTime) && this.ctx.currentTime >= 0
          ? Math.min(this.ctx.currentTime, MAX_SAFE_INPUT_TIME_SEC)
          : this.lastUpdateNowSec;
      const clockNow = Math.min(fadeStart, Math.max(this.lastUpdateNowSec, rawCtxNow));
      if (clockNow >= voice.expiresAtSec) {
        voice.fading = false;
        safeClearOnEnded(voice.source);
        disconnectVoiceNodes(voice);
        this.returnVoiceToPool(voice);
        return;
      }
      voice.fading = true;
      this.pushFadingVoice(voice);
      return;
    }

    const stopAt = Math.min(
      voice.endTimeSec + STOP_PAD_SEC,
      Math.max(voice.startedAtSec, fadeStart + VOICE_FADE_STOP_SEC),
    );
    const currentGain = this.sampleVoiceGain(voice, fadeStart);
    const gain = voice.gain;
    const source = voice.source;

    if (gain === null || source === null) {
      voice.fading = false;
      if (source !== null) {
        safeClearOnEnded(source);
        safeStop(source);
      }
      disconnectVoiceNodes(voice);
      this.returnVoiceToPool(voice);
      return;
    }

    try {
      const gainParam = gain.gain;
      gainParam.cancelScheduledValues(fadeStart);
      gainParam.setValueAtTime(currentGain, fadeStart);
      gainParam.linearRampToValueAtTime(0, fadeEnd);
      voice.fadeStartSec = fadeStart;

      voice.fading = true;
      safeStopAt(source, stopAt);

      if (voice.fading) {
        voice.expiresAtSec = stopAt + VOICE_EXPIRY_MARGIN_SEC;
        this.pushFadingVoice(voice);
      }
    } catch {
      voice.fading = false;
      const currentSource = voice.source;
      if (currentSource !== null) {
        safeClearOnEnded(currentSource);
        safeStop(currentSource);
      }
      disconnectVoiceNodes(voice);
      this.returnVoiceToPool(voice);
    }
  }

  private pushFadingVoice(voice: ActiveMusicVoice): void {
    const fading = this.fadingVoices;
    while (fading.length >= MAX_FADING_VOICES) {
      let oldest: ActiveMusicVoice | undefined = undefined;
      for (let i = 0; i < fading.length; i += 1) {
        const candidate = fading[i];
        if (candidate === undefined) {
          continue;
        }
        if (oldest === undefined || isEarlierMusicExpiry(candidate, oldest)) {
          oldest = candidate;
        }
      }
      if (oldest !== undefined) {
        oldest.fading = false;
        const oldestSource = oldest.source;
        if (oldestSource !== null) {
          safeClearOnEnded(oldestSource);
          safeStop(oldestSource);
        }
        this.finalizeFadingVoice(oldest);
      } else {
        fading.pop();
      }
    }
    fading.push(voice);
  }

  private finalizeFadingVoice(voice: ActiveMusicVoice): void {
    voice.fading = false;
    this.removeVoiceFrom(this.fadingVoices, voice);
    safeClearOnEnded(voice.source);
    disconnectVoiceNodes(voice);
    this.returnVoiceToPool(voice);
  }

  private releaseVoiceImmediate(voice: ActiveMusicVoice, stopSource: boolean): void {
    if (voice.released) {
      return;
    }
    voice.released = true;
    voice.fading = false;
    this.removeVoiceFrom(this.activeVoices, voice);
    const source = voice.source;
    if (source !== null) {
      safeClearOnEnded(source);
      if (stopSource) {
        safeStop(source);
      }
    }
    disconnectVoiceNodes(voice);
    this.returnVoiceToPool(voice);
  }

  private removeVoiceFrom(voices: ActiveMusicVoice[], target: ActiveMusicVoice): void {
    const len = voices.length;
    for (let i = 0; i < len; i += 1) {
      if (voices[i] === target) {
        const lastIdx = len - 1;
        if (i !== lastIdx) {
          const last = voices[lastIdx];
          if (last !== undefined) {
            voices[i] = last;
          }
        }
        voices.pop();
        return;
      }
    }
  }

  private retireStoppedVoice(voice: ActiveMusicVoice): void {
    if (voice.released) {
      return;
    }
    voice.released = true;
    this.removeVoiceFrom(this.activeVoices, voice);
    voice.fading = true;
    this.pushFadingVoice(voice);
  }

  private pruneExpiredVoices(nowSec: number): void {
    const hasFiniteNow = Number.isFinite(nowSec) && nowSec >= 0;
    const voices = this.activeVoices;
    let i = voices.length - 1;
    while (i >= 0) {
      const voice = voices[i];
      if (voice !== undefined) {
        const poisoned = isMusicExpiryPoisoned(voice) || isMusicEndPoisoned(voice);
        if (poisoned || (hasFiniteNow && voice.expiresAtSec <= nowSec)) {
          this.releaseVoiceImmediate(voice, poisoned);
        } else if (hasFiniteNow && voice.endTimeSec + STOP_PAD_SEC <= nowSec) {
          this.retireStoppedVoice(voice);
        }
      }
      i -= 1;
    }

    const fading = this.fadingVoices;
    let j = fading.length - 1;
    while (j >= 0) {
      const voice = fading[j];
      if (voice !== undefined) {
        if (isMusicExpiryPoisoned(voice) || isMusicEndPoisoned(voice)) {
          voice.fading = false;
          const source = voice.source;
          if (source !== null) {
            safeClearOnEnded(source);
            safeStop(source);
          }
          this.finalizeFadingVoice(voice);
        } else if (hasFiniteNow && voice.expiresAtSec <= nowSec) {
          this.finalizeFadingVoice(voice);
        }
      }
      j -= 1;
    }
  }

  private stopAllVoicesWithFade(nowSec: number): void {
    const voices = this.activeVoices;
    while (voices.length > 0) {
      const voice = voices[voices.length - 1];
      if (voice === undefined) {
        voices.pop();
      } else {
        this.fadeOutVoice(voice, nowSec);
      }
    }

    const fadeStart = sanitizeVoiceStartTime(nowSec);
    const fadeEnd = fadeStart + TAIL_FADE_SEC;
    const fading = this.fadingVoices;
    for (let i = fading.length - 1; i >= 0; i -= 1) {
      const voice = fading[i];
      if (voice === undefined) {
        fading.pop();
        continue;
      }
      if (
        this.disposed ||
        this.ctx === null ||
        this.ctx.state === 'closed' ||
        isMusicExpiryPoisoned(voice) ||
        isMusicEndPoisoned(voice)
      ) {
        voice.fading = false;
        const src = voice.source;
        if (src !== null) {
          safeClearOnEnded(src);
          safeStop(src);
        }
        this.finalizeFadingVoice(voice);
        continue;
      }
      if (voice.expiresAtSec <= fadeStart) {
        this.finalizeFadingVoice(voice);
        continue;
      }
      if (voice.startedAtSec > fadeStart) {
        const gain = voice.gain;
        if (gain !== null) {
          try {
            const gainParam = gain.gain;
            gainParam.cancelScheduledValues(fadeStart);
            gainParam.setValueAtTime(0, fadeStart);
            gainParam.linearRampToValueAtTime(0, fadeEnd);
          } catch {
            // Ignore closed or invalid context state.
          }
        }
        voice.fading = false;
        const src = voice.source;
        if (src !== null) {
          safeClearOnEnded(src);
          safeStopAt(src, voice.startedAtSec);
        }
        this.finalizeFadingVoice(voice);
        continue;
      }
      if (voice.endTimeSec > fadeStart && voice.fadeStartSec > fadeStart) {
        const naturalStopAt = voice.endTimeSec + STOP_PAD_SEC;
        const stopAt = Math.min(
          naturalStopAt,
          Math.max(voice.startedAtSec, fadeStart + VOICE_FADE_STOP_SEC),
        );
        const currentGain = this.sampleVoiceGain(voice, fadeStart);
        const gain = voice.gain;
        const src = voice.source;
        if (gain === null || src === null) {
          voice.fading = false;
          if (src !== null) {
            safeClearOnEnded(src);
            safeStop(src);
          }
          this.finalizeFadingVoice(voice);
          continue;
        }
        try {
          const gainParam = gain.gain;
          gainParam.cancelScheduledValues(fadeStart);
          gainParam.setValueAtTime(currentGain, fadeStart);
          gainParam.linearRampToValueAtTime(0, fadeEnd);
          voice.fadeStartSec = fadeStart;
          if (stopAt < naturalStopAt - 1e-6) {
            safeStopAt(src, stopAt);
          }
          if (voice.fading) {
            voice.expiresAtSec = stopAt + VOICE_EXPIRY_MARGIN_SEC;
          }
        } catch {
          voice.fading = false;
          const currentSrc = voice.source;
          if (currentSrc !== null) {
            safeClearOnEnded(currentSrc);
            safeStop(currentSrc);
          }
          this.finalizeFadingVoice(voice);
        }
      }
    }
  }

  private stopAllVoicesImmediate(): void {
    const voices = this.activeVoices;
    while (voices.length > 0) {
      const voice = voices[voices.length - 1];
      if (voice === undefined) {
        voices.pop();
      } else {
        this.releaseVoiceImmediate(voice, true);
      }
    }
    const fading = this.fadingVoices;
    while (fading.length > 0) {
      const voice = fading[fading.length - 1];
      if (voice === undefined) {
        fading.pop();
      } else {
        voice.fading = false;
        const source = voice.source;
        if (source !== null) {
          safeClearOnEnded(source);
          safeStop(source);
        }
        this.finalizeFadingVoice(voice);
      }
    }
  }

  private teardownGraphImmediate(): void {
    this.pendingPreemptVictim = null;
    this.stopAllVoicesImmediate();
    safeDisconnect(this.musicFilter);
    safeDisconnect(this.musicDuckGain);
    safeDisconnect(this.musicBus);
    this.ctx = null;
    this.masterGain = null;
    this.whiteBuf = null;
    this.pinkBuf = null;
    this.musicFilter = null;
    this.musicDuckGain = null;
    this.musicBus = null;
    this.playing = false;
    this.suspended = false;
    this.currentMode = 'silent';
    this.currentClimaxAct = 'idle';
    this.currentBossId = null;
    this.currentBossForm = 1;
    this.currentBpm = 0;
    this.currentModeMixGain = 0;
    this.defeatPadTriggered = false;
    this.resetOverheatRecoveryState();
    this.lastTideClearCadenceSec = Number.NEGATIVE_INFINITY;
    this.nextStepTime = -1;
    this.stepIndex = 0;
    this.barIndex = 0;
    this.lastUpdateNowSec = 0;
    this.highWaterNowSec = 0;
    this.lastCtxTime = 0;
    this.highWaterCtxTime = 0;
    this.resetDuckTracker(0);
    this.resetRampTrackers(0, 0, 1200, 1.0);
  }

  private resetOverheatRecoveryState(): void {
    this.prevTurretOverheated = false;
    this.lastOverheatRecoverySec = Number.NEGATIVE_INFINITY;
    this.overheatRecoveryPanSign = 1;
  }

  private resetDuckTracker(nowSec: number): void {
    this.duckStartTime = nowSec;
    this.duckStartGain = 1.0;
    this.duckAttackEndTime = nowSec;
    this.duckTargetGain = 1.0;
    this.duckHoldEndTime = nowSec;
    this.duckReleaseEndTime = nowSec;
  }

  private resetRampTrackers(nowSec: number, busGain: number, filterHz: number, filterQ: number): void {
    this.busRampStartTime = nowSec;
    this.busRampStartGain = busGain;
    this.busRampEndTime = nowSec;
    this.busRampEndGain = busGain;
    this.busLastTargetGain = busGain;

    this.filterRampStartTime = nowSec;
    this.filterRampStartHz = filterHz;
    this.filterRampEndTime = nowSec;
    this.filterRampEndHz = filterHz;
    this.filterLastTargetHz = filterHz;

    this.qRampStartTime = nowSec;
    this.qRampStartVal = filterQ;
    this.qRampEndTime = nowSec;
    this.qRampEndVal = filterQ;
    this.qLastTargetVal = filterQ;
  }

  private observeTimeline(safeNow: number, ctx?: AudioContextLike | null): void {
    const cleanNow =
      Number.isFinite(safeNow) && safeNow >= 0 ? Math.min(safeNow, MAX_SAFE_INPUT_TIME_SEC) : 0;
    if (
      !Number.isFinite(this.lastUpdateNowSec) ||
      this.lastUpdateNowSec < 0 ||
      this.lastUpdateNowSec > MAX_SAFE_INPUT_TIME_SEC
    ) {
      this.lastUpdateNowSec = cleanNow;
    }
    if (
      !Number.isFinite(this.highWaterNowSec) ||
      this.highWaterNowSec < 0 ||
      this.highWaterNowSec > MAX_SAFE_INPUT_TIME_SEC
    ) {
      this.highWaterNowSec = Math.max(this.lastUpdateNowSec, cleanNow);
    }
    const prevNow = this.lastUpdateNowSec;
    if (cleanNow > this.highWaterNowSec) {
      this.highWaterNowSec = cleanNow;
    }
    if (
      cleanNow < prevNow - BACKWARDS_CLOCK_THRESHOLD_SEC ||
      cleanNow < this.highWaterNowSec - BACKWARDS_CLOCK_THRESHOLD_SEC
    ) {
      this.handleBackwardsClockJump(cleanNow, Math.max(prevNow, this.highWaterNowSec));
    } else {
      this.lastUpdateNowSec = cleanNow;
    }
    const targetCtx = ctx ?? this.ctx;
    if (
      targetCtx !== null &&
      targetCtx.state !== 'closed' &&
      Number.isFinite(targetCtx.currentTime) &&
      targetCtx.currentTime >= 0
    ) {
      const clampedTargetCtx = Math.min(targetCtx.currentTime, MAX_SAFE_INPUT_TIME_SEC);
      this.lastCtxTime = clampedTargetCtx;
      if (
        !Number.isFinite(this.highWaterCtxTime) ||
        this.highWaterCtxTime < 0 ||
        this.highWaterCtxTime > MAX_SAFE_INPUT_TIME_SEC ||
        clampedTargetCtx > this.highWaterCtxTime
      ) {
        this.highWaterCtxTime = clampedTargetCtx;
      }
    }
  }

  private handleBackwardsClockJump(safeNow: number, prevNow: number): void {
    const curBus = this.sampleBusGain(prevNow);
    const maxHz = getContextMaxFreqHz(this.ctx);
    const curHz = this.sampleFilterHz(prevNow, maxHz);
    const curQ = this.sampleFilterQ(prevNow);

    this.lastUpdateNowSec = safeNow;
    this.highWaterNowSec = safeNow;
    const ctx = this.ctx;
    if (
      ctx !== null &&
      ctx.state !== 'closed' &&
      Number.isFinite(ctx.currentTime) &&
      ctx.currentTime >= 0
    ) {
      const clampedCtx = Math.min(ctx.currentTime, MAX_SAFE_INPUT_TIME_SEC);
      this.lastCtxTime = clampedCtx;
      this.highWaterCtxTime = clampedCtx;
    } else {
      this.lastCtxTime = 0;
      this.highWaterCtxTime = 0;
    }
    this.nextStepTime = -1;
    this.lastOverheatRecoverySec = Number.NEGATIVE_INFINITY;
    this.lastTideClearCadenceSec = Number.NEGATIVE_INFINITY;

    // Clear voices from the prior clock domain so stale future timestamps cannot linger.
    this.stopAllVoicesImmediate();

    this.resetRampTrackers(safeNow, curBus, curHz, curQ);
    this.resetDuckTracker(safeNow);

    if (this.ctx !== null && this.ctx.state !== 'closed') {
      try {
        if (this.musicBus !== null) {
          this.musicBus.gain.cancelScheduledValues(safeNow);
          this.musicBus.gain.setValueAtTime(curBus, safeNow);
        }
        if (this.musicFilter !== null) {
          this.musicFilter.frequency.cancelScheduledValues(safeNow);
          this.musicFilter.frequency.setValueAtTime(curHz, safeNow);
          this.musicFilter.Q.cancelScheduledValues(safeNow);
          this.musicFilter.Q.setValueAtTime(curQ, safeNow);
        }
        if (this.musicDuckGain !== null) {
          this.musicDuckGain.gain.cancelScheduledValues(safeNow);
          this.musicDuckGain.gain.setValueAtTime(1.0, safeNow);
          this.musicDuckGain.gain.value = 1.0;
        }
      } catch {
        // Ignore scheduling error on closed context.
      }
    }
  }

  // ============================================================================
  // Deterministic Mulberry32 PRNG & Time Helpers
  // ============================================================================

  private nextRandom(): number {
    const nextState = (this.rngState + 0x6d2b79f5) >>> 0;
    this.rngState = nextState;
    let t = nextState;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 0x100000000;
  }

  private nextBufferOffset(buffer: AudioBufferLike): number {
    const sr = Number.isFinite(buffer.sampleRate) && buffer.sampleRate > 0 ? buffer.sampleRate : 44100;
    const len = Number.isFinite(buffer.length) && buffer.length > 0 ? buffer.length : 0;
    const durationSec = len / sr;
    if (!Number.isFinite(durationSec) || durationSec <= 0.02) {
      return 0;
    }
    return this.nextRandom() * (durationSec * 0.75);
  }

  private sanitizeTime(nowSec: number): number {
    if (Number.isFinite(nowSec) && nowSec >= 0 && nowSec <= MAX_SAFE_INPUT_TIME_SEC) {
      return nowSec;
    }
    return this.resolveNowSec();
  }

  private sanitizeUpdateTime(nowSec: number, ctx: AudioContextLike): number {
    if (Number.isFinite(nowSec) && nowSec >= 0) {
      return Math.min(nowSec, MAX_SAFE_INPUT_TIME_SEC);
    }
    if (Number.isFinite(ctx.currentTime) && ctx.currentTime >= 0) {
      return Math.min(ctx.currentTime, MAX_SAFE_INPUT_TIME_SEC);
    }
    return Number.isFinite(this.lastUpdateNowSec) && this.lastUpdateNowSec >= 0
      ? Math.min(this.lastUpdateNowSec, MAX_SAFE_INPUT_TIME_SEC)
      : 0;
  }

  private resolveNowSec(): number {
    const ctx = this.ctx;
    const hasValidCtxTime =
      ctx !== null &&
      ctx.state !== 'closed' &&
      Number.isFinite(ctx.currentTime) &&
      ctx.currentTime >= 0;
    const clampedCtxTime = hasValidCtxTime
      ? Math.min(ctx.currentTime, MAX_SAFE_INPUT_TIME_SEC)
      : 0;
    if (
      !Number.isFinite(this.lastUpdateNowSec) ||
      this.lastUpdateNowSec < 0 ||
      this.lastUpdateNowSec > MAX_SAFE_INPUT_TIME_SEC
    ) {
      this.lastUpdateNowSec = clampedCtxTime;
    }
    if (
      !Number.isFinite(this.highWaterNowSec) ||
      this.highWaterNowSec < 0 ||
      this.highWaterNowSec > MAX_SAFE_INPUT_TIME_SEC
    ) {
      this.highWaterNowSec = Math.max(this.lastUpdateNowSec, clampedCtxTime);
    }
    if (
      !Number.isFinite(this.lastCtxTime) ||
      this.lastCtxTime < 0 ||
      this.lastCtxTime > MAX_SAFE_INPUT_TIME_SEC
    ) {
      this.lastCtxTime = clampedCtxTime;
    }
    if (
      !Number.isFinite(this.highWaterCtxTime) ||
      this.highWaterCtxTime < 0 ||
      this.highWaterCtxTime > MAX_SAFE_INPUT_TIME_SEC
    ) {
      this.highWaterCtxTime = Math.max(this.lastCtxTime, clampedCtxTime);
    }
    if (hasValidCtxTime) {
      const highRef = Math.max(this.lastUpdateNowSec, this.highWaterNowSec);
      const highCtxRef = Math.max(this.lastCtxTime, this.highWaterCtxTime);
      const clockRegressed = clampedCtxTime < highCtxRef - BACKWARDS_CLOCK_THRESHOLD_SEC;
      const pinnedAtCeiling =
        highRef >= MAX_SAFE_INPUT_TIME_SEC - 1 &&
        clampedCtxTime < highRef - BACKWARDS_CLOCK_THRESHOLD_SEC;
      if (clockRegressed || pinnedAtCeiling) {
        this.lastCtxTime = clampedCtxTime;
        this.highWaterCtxTime = clampedCtxTime;
        if (clampedCtxTime < highRef - BACKWARDS_CLOCK_THRESHOLD_SEC) {
          this.handleBackwardsClockJump(clampedCtxTime, highRef);
          return clampedCtxTime;
        }
        return Math.max(clampedCtxTime, this.lastUpdateNowSec);
      }
      if (clampedCtxTime >= this.lastUpdateNowSec) {
        this.lastCtxTime = clampedCtxTime;
        if (clampedCtxTime > this.highWaterCtxTime) {
          this.highWaterCtxTime = clampedCtxTime;
        }
        if (clampedCtxTime > this.highWaterNowSec) {
          this.highWaterNowSec = clampedCtxTime;
        }
        return clampedCtxTime;
      }
      if (clampedCtxTime > this.highWaterCtxTime) {
        this.highWaterCtxTime = clampedCtxTime;
      }
    }
    return this.lastUpdateNowSec;
  }
}
