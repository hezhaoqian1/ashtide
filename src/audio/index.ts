export {
  DEFAULT_AUDIO_SETTINGS,
  MAX_AUDIO_VOICES,
  normalizeAudioSettings,
  resolveAudioWeaponKind,
} from './types.ts';
export type {
  AudioBufferLike,
  AudioBufferSourceNodeLike,
  AudioContextLike,
  AudioContextStateLike,
  AudioEndedHandler,
  AudioNodeLike,
  AudioParamLike,
  AudioSettings,
  AudioTelemetrySnapshot,
  AudioToneShape,
  AudioWeaponKind,
  BiquadFilterNodeLike,
  BossWarningEventLike,
  DynamicsCompressorNodeLike,
  GainNodeLike,
  OscillatorNodeLike,
  PlayHitSoundOptions,
  ProceduralSoundEngineOptions,
  AudioScheduledSourceNodeLike,
  ThrottleChangeEventLike,
} from './types.ts';
export {
  HEAT_VENT_COOLDOWN_MS,
  MAX_VOICES,
  OVERHEAT_LOCKED_CLICK_COOLDOWN_MS,
  OVERHEAT_MISFIRE_COOLDOWN_MS,
  ProceduralSoundEngine,
  REDLINE_WARN_COOLDOWN_MS,
} from './soundEngine.ts';
export type { SoundEngineEvent } from './soundEngine.ts';
