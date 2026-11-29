export interface AudioSettings {
  readonly masterVolume: number;
  readonly muted: boolean;
}

export const DEFAULT_AUDIO_SETTINGS: AudioSettings = {
  masterVolume: 0.8,
  muted: false,
};

export const MAX_AUDIO_VOICES = 16;

export type AudioWeaponKind =
  | 'heavy_cannon'
  | 'autocannon'
  | 'scattergun'
  | 'pierce_lance'
  | 'boomerang_blade'
  | 'incendiary_mortar';

export type AudioToneShape = 'sine' | 'triangle' | 'sawtooth' | 'square';

export type AudioContextStateLike = 'suspended' | 'running' | 'closed' | 'interrupted';

export interface AudioTelemetrySnapshot {
  readonly unlocked: boolean;
  readonly activeVoices: number;
  readonly maxVoices: number;
  readonly playedCount: number;
  readonly throttledCount: number;
  readonly settings: AudioSettings;
}

export interface AudioParamLike {
  value: number;
  setValueAtTime(value: number, startTime: number): unknown;
  linearRampToValueAtTime(value: number, endTime: number): unknown;
  exponentialRampToValueAtTime(value: number, endTime: number): unknown;
  cancelScheduledValues(cancelTime: number): unknown;
}

export interface AudioNodeLike {
  connect(destination: AudioNodeLike): unknown;
  disconnect(): void;
}

export type AudioEndedHandler = (this: never, ev: never) => unknown;

export interface AudioScheduledSourceNodeLike extends AudioNodeLike {
  onended: AudioEndedHandler | null;
  start(when?: number): void;
  stop(when?: number): void;
}

export interface OscillatorNodeLike extends AudioScheduledSourceNodeLike {
  type: OscillatorType;
  readonly frequency: AudioParamLike;
}

export interface GainNodeLike extends AudioNodeLike {
  readonly gain: AudioParamLike;
}

export interface BiquadFilterNodeLike extends AudioNodeLike {
  type: BiquadFilterType;
  readonly frequency: AudioParamLike;
  readonly Q: AudioParamLike;
}

export interface AudioBufferLike {
  readonly length: number;
  readonly sampleRate: number;
  getChannelData(channel: number): Float32Array;
}

export interface AudioBufferSourceNodeLike extends AudioScheduledSourceNodeLike {
  buffer: AudioBufferLike | null;
  loop: boolean;
  start(when?: number, offset?: number, duration?: number): void;
}

export interface DynamicsCompressorNodeLike extends AudioNodeLike {
  readonly threshold: AudioParamLike;
  readonly knee: AudioParamLike;
  readonly ratio: AudioParamLike;
  readonly attack: AudioParamLike;
  readonly release: AudioParamLike;
}

export interface AudioContextLike {
  readonly state: AudioContextStateLike;
  readonly currentTime: number;
  readonly sampleRate: number;
  readonly destination: AudioNodeLike;
  resume(): Promise<void>;
  close(): Promise<void>;
  createOscillator(): OscillatorNodeLike;
  createGain(): GainNodeLike;
  createBiquadFilter(): BiquadFilterNodeLike;
  createBuffer(
    numberOfChannels: number,
    length: number,
    sampleRate: number,
  ): AudioBufferLike;
  createBufferSource(): AudioBufferSourceNodeLike;
  createDynamicsCompressor(): DynamicsCompressorNodeLike;
}

export interface PlayHitSoundOptions {
  readonly isCrit: boolean;
  readonly armorMitigated: boolean;
  readonly hardness?: number | undefined;
}

export interface BossWarningEventLike {
  readonly type: 'boss_warning';
  readonly tick?: number | undefined;
  readonly tide?: number | undefined;
  readonly bossName?: string | undefined;
  readonly name?: string | undefined;
  readonly leadMs?: number | undefined;
  readonly durationMs?: number | undefined;
  readonly [key: string]: unknown;
}

export interface ThrottleChangeEventLike {
  readonly type: 'throttle_change';
  readonly tick?: number | undefined;
  readonly tier: number;
  readonly prevTier?: number | undefined;
  readonly [key: string]: unknown;
}

export interface ProceduralSoundEngineOptions {
  readonly contextFactory?: (() => AudioContextLike | null) | undefined;
  readonly settings?: Partial<AudioSettings> | undefined;
  readonly seed?: number | undefined;
  readonly maxVoices?: number | undefined;
}

function clampAudioUnit(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  if (value <= 0) {
    return 0;
  }
  if (value >= 1) {
    return 1;
  }
  return value;
}

export function normalizeAudioSettings(
  partial?: Partial<AudioSettings>,
  base: AudioSettings = DEFAULT_AUDIO_SETTINGS,
): AudioSettings {
  const baseVolume = clampAudioUnit(
    Number.isFinite(base.masterVolume) ? base.masterVolume : DEFAULT_AUDIO_SETTINGS.masterVolume,
  );
  if (!partial) {
    return {
      masterVolume: baseVolume,
      muted: Boolean(base.muted),
    };
  }
  const masterVolume =
    partial.masterVolume !== undefined && Number.isFinite(partial.masterVolume)
      ? clampAudioUnit(partial.masterVolume)
      : baseVolume;
  const muted = typeof partial.muted === 'boolean' ? partial.muted : Boolean(base.muted);
  return {
    masterVolume,
    muted,
  };
}

export function resolveAudioWeaponKind(weaponId: string): AudioWeaponKind {
  const normalized = weaponId.trim().toLowerCase();
  switch (normalized) {
    case 'ridgebreaker':
    case 'heavy_cannon':
      return 'heavy_cannon';
    case 'ashrain':
    case 'autocannon':
      return 'autocannon';
    case 'mawbore':
    case 'scatter_gun':
    case 'scattergun':
      return 'scattergun';
    case 'ashlance':
    case 'pierce_lance':
      return 'pierce_lance';
    case 'tidereel':
    case 'boomerang_blade':
      return 'boomerang_blade';
    case 'cinderlob':
    case 'incendiary_mortar':
      return 'incendiary_mortar';
    default:
      return 'autocannon';
  }
}
