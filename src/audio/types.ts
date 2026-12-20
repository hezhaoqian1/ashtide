import type { TurretDelivery } from '../data/types.ts';

export type { TurretDelivery };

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

export type BladeAudioPhase = 'hover' | 'return';

export type TurretHitAudioVariant = 'breach' | 'self_burn' | 'boss_melee' | 'boss_barrage';

export type BossAudioProfile =
  | 'ironspine_horn'
  | 'molten_siren'
  | 'abyss_drone'
  | 'finale_brass_choir';

export type AudioToneShape = 'sine' | 'triangle' | 'sawtooth' | 'square';

export type AudioContextStateLike = 'suspended' | 'running' | 'closed' | 'interrupted';

export interface AudioTelemetrySnapshot {
  readonly unlocked: boolean;
  readonly activeVoices: number;
  readonly maxVoices: number;
  readonly playedCount: number;
  readonly throttledCount: number;
  readonly settings: AudioSettings;
  readonly peakActiveVoices?: number;
  readonly preemptCount?: number;
  readonly fadingVoices?: number;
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

export interface StereoPannerNodeLike extends AudioNodeLike {
  readonly pan: AudioParamLike;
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
  createStereoPanner?(): StereoPannerNodeLike;
}

export const DEFAULT_SPATIAL_ROAD_LEFT = 50;
export const DEFAULT_SPATIAL_ROAD_RIGHT = 490;
export const MAX_SPATIAL_PAN = 0.65;
export const SPATIAL_PAN_DEADZONE = 0.02;

export type HitImpactTier = 'light' | 'medium' | 'heavy';

export const HIT_LIGHT_DAMAGE_CEILING = 24;
export const HIT_HEAVY_DAMAGE_THRESHOLD = 50;

export interface PlayHitSoundOptions {
  readonly isCrit: boolean;
  readonly armorMitigated: boolean;
  readonly hardness?: number | undefined;
  readonly piercedCount?: number | undefined;
  readonly damage?: number | undefined;
  readonly shieldDamage?: number | undefined;
  readonly hpDamage?: number | undefined;
  readonly bypassedShield?: boolean | undefined;
  readonly impactTier?: HitImpactTier | undefined;
}

export type CardAudioRarity = 'common' | 'rare' | 'relic';

export type CardAudioDraftKind = 'rule_card' | 'field_tuning';

export type CardAudioCategory = '炮体改造' | '弹道附加' | '生存' | '潮汐' | '野战整备';

export interface PlayCardDealOptions {
  readonly choiceCount?: number | undefined;
  readonly draftKind?: CardAudioDraftKind | undefined;
  readonly highestRarity?: CardAudioRarity | undefined;
}

export interface PlayUpgradeSelectOptions {
  readonly draftKind?: CardAudioDraftKind | undefined;
  readonly rarity?: CardAudioRarity | undefined;
  readonly category?: CardAudioCategory | undefined;
}

export type ArmoryAudioAction =
  | 'open'
  | 'close'
  | 'equip'
  | 'unlock_card'
  | 'unlock_bonus'
  | 'reject'
  | 'arm_restart'
  | 'showcase_open'
  | 'showcase_close';

export type RunEndAudioOutcome = 'victory' | 'defeat';

export type MixPreviewCueKind = 'master' | 'music' | 'spatial_left' | 'spatial_right';

export interface FireEventLike {
  readonly type: 'fire';
  readonly tick?: number | undefined;
  readonly weaponId: string;
  readonly heatRatio: number;
  readonly inRedline?: boolean | undefined;
  readonly delivery?: TurretDelivery | undefined;
  readonly redlineMaxRatio?: number | undefined;
  readonly [key: string]: unknown;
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

export interface MortarDetonateEventLike {
  readonly type: 'mortar_detonate';
  readonly tick?: number | undefined;
  readonly x?: number | undefined;
  readonly y?: number | undefined;
  readonly radius?: number | undefined;
  readonly intensity?: number | undefined;
  readonly hitCount?: number | undefined;
  readonly [key: string]: unknown;
}

export interface BladePhaseEventLike {
  readonly type: 'blade_phase' | 'blade_return';
  readonly tick?: number | undefined;
  readonly phase?: BladeAudioPhase | undefined;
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

export function isTurretDelivery(value: unknown): value is TurretDelivery {
  return (
    value === 'rapid_stream' ||
    value === 'pierce_slug' ||
    value === 'breach_scatter' ||
    value === 'escalating_lance' ||
    value === 'delayed_mortar' ||
    value === 'returning_blade'
  );
}

export function resolveTurretDelivery(weaponOrDelivery: string): TurretDelivery {
  if (typeof weaponOrDelivery !== 'string') {
    return 'rapid_stream';
  }
  const normalized = weaponOrDelivery.trim().toLowerCase();
  switch (normalized) {
    case 'pierce_slug':
    case 'ridgebreaker':
    case 'heavy_cannon':
      return 'pierce_slug';
    case 'rapid_stream':
    case 'ashrain':
    case 'autocannon':
      return 'rapid_stream';
    case 'breach_scatter':
    case 'mawbore':
    case 'scatter_gun':
    case 'scattergun':
      return 'breach_scatter';
    case 'escalating_lance':
    case 'ashlance':
    case 'pierce_lance':
      return 'escalating_lance';
    case 'returning_blade':
    case 'tidereel':
    case 'boomerang_blade':
      return 'returning_blade';
    case 'delayed_mortar':
    case 'cinderlob':
    case 'incendiary_mortar':
      return 'delayed_mortar';
    default:
      return 'rapid_stream';
  }
}

export function resolveAudioWeaponKind(weaponId: string): AudioWeaponKind {
  if (typeof weaponId !== 'string') {
    return 'autocannon';
  }
  const normalized = weaponId.trim().toLowerCase();
  switch (normalized) {
    case 'ridgebreaker':
    case 'heavy_cannon':
    case 'pierce_slug':
      return 'heavy_cannon';
    case 'ashrain':
    case 'autocannon':
    case 'rapid_stream':
      return 'autocannon';
    case 'mawbore':
    case 'scatter_gun':
    case 'scattergun':
    case 'breach_scatter':
      return 'scattergun';
    case 'ashlance':
    case 'pierce_lance':
    case 'escalating_lance':
      return 'pierce_lance';
    case 'tidereel':
    case 'boomerang_blade':
    case 'returning_blade':
      return 'boomerang_blade';
    case 'cinderlob':
    case 'incendiary_mortar':
    case 'delayed_mortar':
      return 'incendiary_mortar';
    default:
      return 'autocannon';
  }
}

export function resolveHitImpactTier(
  damage?: number,
  explicitTier?: HitImpactTier,
): HitImpactTier {
  if (explicitTier === 'light' || explicitTier === 'medium' || explicitTier === 'heavy') {
    return explicitTier;
  }
  if (damage === undefined || !Number.isFinite(damage) || damage <= 0) {
    return 'medium';
  }
  if (damage < HIT_LIGHT_DAMAGE_CEILING) {
    return 'light';
  }
  if (damage >= HIT_HEAVY_DAMAGE_THRESHOLD) {
    return 'heavy';
  }
  return 'medium';
}

export function resolveBossAudioProfile(bossHint?: string | number): BossAudioProfile {
  if (typeof bossHint === 'number') {
    if (!Number.isFinite(bossHint) || bossHint <= 7) {
      return 'ironspine_horn';
    }
    if (bossHint <= 12) {
      return 'molten_siren';
    }
    if (bossHint <= 17) {
      return 'abyss_drone';
    }
    if (bossHint <= 20) {
      return 'finale_brass_choir';
    }
    const cycle = (Math.floor(Math.trunc(bossHint) / 5) - 1) & 3;
    if (cycle === 0) {
      return 'ironspine_horn';
    }
    if (cycle === 1) {
      return 'molten_siren';
    }
    if (cycle === 2) {
      return 'abyss_drone';
    }
    return 'finale_brass_choir';
  }
  if (typeof bossHint === 'string' && bossHint.length > 0) {
    const normalized = bossHint.trim().toLowerCase();
    if (
      normalized === 'finale_brass_choir' ||
      normalized === 'tidebringer-ashencrown' ||
      normalized === 'tidebringer-sovereign' ||
      normalized === 'ash_warden_4' ||
      normalized.includes('终烬') ||
      normalized.includes('烬渊')
    ) {
      return 'finale_brass_choir';
    }
    if (
      normalized === 'abyss_drone' ||
      normalized === 'tidebringer-breachfang' ||
      normalized === 'tidebringer-abyssal' ||
      normalized === 'ash_warden_3' ||
      normalized.includes('蚀壁') ||
      normalized.includes('蚀骨')
    ) {
      return 'abyss_drone';
    }
    if (
      normalized === 'molten_siren' ||
      normalized === 'tidebringer-veilcaster' ||
      normalized === 'tidebringer-slagcore' ||
      normalized === 'ash_warden_2' ||
      normalized.includes('灰幕') ||
      normalized.includes('焦铁')
    ) {
      return 'molten_siren';
    }
  }
  return 'ironspine_horn';
}

export function computeSpatialPan(
  x: number,
  roadLeft = DEFAULT_SPATIAL_ROAD_LEFT,
  roadRight = DEFAULT_SPATIAL_ROAD_RIGHT,
  maxPan = MAX_SPATIAL_PAN,
): number {
  if (
    !Number.isFinite(x) ||
    !Number.isFinite(roadLeft) ||
    !Number.isFinite(roadRight) ||
    !Number.isFinite(maxPan) ||
    roadRight <= roadLeft ||
    maxPan <= 0
  ) {
    return 0;
  }
  const clampedMaxPan = maxPan >= 1 ? 1 : maxPan;
  let clampedNorm: number;
  if (x <= roadLeft) {
    clampedNorm = -1;
  } else if (x >= roadRight) {
    clampedNorm = 1;
  } else {
    const span = roadRight - roadLeft;
    const rawNorm = Number.isFinite(span)
      ? ((x - roadLeft) / span) * 2 - 1
      : ((x * 0.5 - roadLeft * 0.5) / (roadRight * 0.5 - roadLeft * 0.5)) * 2 - 1;
    if (!Number.isFinite(rawNorm)) {
      return 0;
    }
    clampedNorm = rawNorm <= -1 ? -1 : rawNorm >= 1 ? 1 : rawNorm;
  }
  const pan = clampedNorm * clampedMaxPan;
  if (!Number.isFinite(pan) || Math.abs(pan) < SPATIAL_PAN_DEADZONE) {
    return 0;
  }
  return pan;
}
