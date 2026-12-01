import type { BossAbilityKind, BossAbilityPhase, DeployableKind, SimEvent } from '../sim/types.ts';
import {
  DEFAULT_AUDIO_SETTINGS,
  MAX_AUDIO_VOICES,
  isTurretDelivery,
  normalizeAudioSettings,
  resolveAudioWeaponKind,
} from './types.ts';
import type {
  AudioBufferLike,
  AudioBufferSourceNodeLike,
  AudioContextLike,
  AudioNodeLike,
  AudioParamLike,
  AudioSettings,
  AudioTelemetrySnapshot,
  AudioToneShape,
  AudioWeaponKind,
  BiquadFilterNodeLike,
  BladeAudioPhase,
  BladePhaseEventLike,
  BossWarningEventLike,
  DynamicsCompressorNodeLike,
  GainNodeLike,
  MortarDetonateEventLike,
  OscillatorNodeLike,
  PlayHitSoundOptions,
  ProceduralSoundEngineOptions,
  ThrottleChangeEventLike,
  TurretDelivery,
} from './types.ts';

export type SoundEngineEvent =
  | SimEvent
  | BossWarningEventLike
  | ThrottleChangeEventLike
  | MortarDetonateEventLike
  | BladePhaseEventLike;

export const MAX_VOICES = MAX_AUDIO_VOICES;

const DEFAULT_AUDIO_SEED = 0x41534854;
const NOISE_BUFFER_SEED_SALT = 0x9e3779b9;
const MIN_EXP_VALUE = 0.0001;
const MIN_FREQ_HZ = 20;
const TAIL_FADE_SEC = 0.005;
const STOP_PAD_SEC = 0.005;
const VOICE_EXPIRY_MARGIN_SEC = 0.02;
const MUTE_RAMP_SEC = 0.015;
const NOISE_BUFFER_DURATION_SEC = 1.0;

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
export const HIT_PIERCE_THROTTLE_MS = 18;
const HIT_ARMORED_THROTTLE_MS = 40;
const HIT_CRIT_THROTTLE_MS = 45;
const MAX_PIERCE_ESCALATION_COUNT = 6;
const PIERCE_PITCH_STEP = 0.06;
const KILL_THROTTLE_MS = 45;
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
const THROTTLE_CHANGE_THROTTLE_MS = 45;
const REDLINE_ENTER_THROTTLE_MS = 750;
export const REDLINE_WARN_COOLDOWN_MS = 900;
export const HEAT_VENT_COOLDOWN_MS = 260;
export const OVERHEAT_LOCKED_CLICK_COOLDOWN_MS = 280;
export const OVERHEAT_MISFIRE_COOLDOWN_MS = 320;
const SPITTER_SPIT_THROTTLE_MS = 110;
const SPLITTER_RUPTURE_THROTTLE_MS = 90;
export const HEAT_HEX_BOLT_THROTTLE_MS = 120;
export const VOLATILE_DETONATE_THROTTLE_MS = 130;
export const ASHER_ENRAGE_THROTTLE_MS = 220;
export const BARRIER_DEFLECT_THROTTLE_MS = 55;
export const SHIELD_BLOCK_CLANG_THROTTLE_MS = 36;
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
const THROTTLE_TIER_PITCH_HZ: readonly [number, number, number, number] = [380, 510, 660, 840];

interface AudioContextConstructorLike {
  new (): AudioContextLike;
}

interface GlobalAudioScope {
  readonly AudioContext?: AudioContextConstructorLike;
  readonly webkitAudioContext?: AudioContextConstructorLike;
}

type ScheduledSourceEntry =
  | {
      readonly kind: 'oscillator';
      readonly source: OscillatorNodeLike;
      readonly startTime: number;
      readonly stopTime: number;
    }
  | {
      readonly kind: 'buffer';
      readonly source: AudioBufferSourceNodeLike;
      readonly startTime: number;
      readonly stopTime: number;
      readonly bufferOffset: number;
    };

type VoicePriority = 1 | 2 | 3 | 4;

interface ActiveVoiceHandle {
  readonly tag: string;
  readonly priority: VoicePriority;
  readonly startedAtSec: number;
  readonly expiresAtSec: number;
  release(stopSources?: boolean): void;
}

interface MutablePreparedVoiceSlot {
  throttleKey: string;
  throttleMs: number;
  priority: VoicePriority;
  nowSec: number;
  nowMs: number;
  preemptCandidate: ActiveVoiceHandle | null;
}

interface PreparedVoiceSlot {
  readonly throttleKey: string;
  readonly throttleMs: number;
  readonly priority: VoicePriority;
  readonly nowSec: number;
  readonly nowMs: number;
  readonly preemptCandidate: ActiveVoiceHandle | null;
}

interface MutablePlayHitSoundOptions {
  isCrit: boolean;
  armorMitigated: boolean;
  hardness: number | undefined;
  piercedCount: number | undefined;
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

function sanitizePiercedCount(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value) || value <= 0) {
    return 0;
  }
  const floored = Math.floor(value);
  return floored >= MAX_PIERCE_ESCALATION_COUNT ? MAX_PIERCE_ESCALATION_COUNT : floored;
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

function mulberry32Step(state: number): { readonly state: number; readonly value: number } {
  const nextState = (state + 0x6d2b79f5) >>> 0;
  let t = nextState;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return {
    state: nextState,
    value: ((t ^ (t >>> 14)) >>> 0) / 0x100000000,
  };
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
  private readonly baseSeed: number;

  private rngState: number;
  private currentSettings: AudioSettings;
  private lastMasterRampStartTime = 0;
  private lastMasterRampStartGain: number;
  private lastMasterRampEndTime = 0;
  private lastMasterRampEndGain: number;

  private ctx: AudioContextLike | null = null;
  private voiceBus: GainNodeLike | null = null;
  private compressor: DynamicsCompressorNodeLike | null = null;
  private masterGain: GainNodeLike | null = null;
  private whiteNoiseBuffer: AudioBufferLike | null = null;
  private pinkNoiseBuffer: AudioBufferLike | null = null;

  private isUnlocked = false;
  private unlockAttemptToken = 0;
  private disposed = false;
  private playedCount = 0;
  private throttledCount = 0;

  private readonly activeVoiceHandles: ActiveVoiceHandle[] = [];
  private readonly lastPlayedMs = new Map<string, number>();
  private readonly preparedSlotScratch: MutablePreparedVoiceSlot = {
    throttleKey: '',
    throttleMs: 0,
    priority: 1,
    nowSec: 0,
    nowMs: 0,
    preemptCandidate: null,
  };
  private readonly hitOptsScratch: MutablePlayHitSoundOptions = {
    isCrit: false,
    armorMitigated: false,
    hardness: undefined,
    piercedCount: undefined,
  };
  private readonly batch2aTone1FilterScratch: MutableFilterSpec = {
    type: 'lowpass',
    startHz: 620,
    midHz: undefined,
    midRatio: undefined,
    endHz: 140,
    q: 1.4,
  };
  private readonly batch2aTone0Scratch: MutableToneLayerSpec = {
    shape: 'triangle',
    startHz: 340,
    endHz: 140,
    startOffsetSec: 0,
    durationSec: 0.056,
    attackSec: 0.001,
    sustainSec: 0,
    peakGain: 0.1,
    filter: undefined,
  };
  private readonly batch2aTone1Scratch: MutableToneLayerSpec = {
    shape: 'sine',
    startHz: 1850,
    endHz: 2650,
    startOffsetSec: 0.01,
    durationSec: 0.165,
    attackSec: 0.002,
    sustainSec: 0,
    peakGain: 0.08,
    filter: undefined,
  };
  private readonly batch2aTone2Scratch: MutableToneLayerSpec = {
    shape: 'triangle',
    startHz: 2900,
    endHz: 2150,
    startOffsetSec: 0.018,
    durationSec: 0.145,
    attackSec: 0.002,
    sustainSec: 0,
    peakGain: 0.06,
    filter: undefined,
  };
  private readonly batch2aNoise0Scratch: MutableNoiseLayerSpec = {
    color: 'white',
    startOffsetSec: 0,
    durationSec: 0.215,
    attackSec: 0.004,
    sustainSec: 0,
    peakGain: 0.12,
    filter: {
      type: 'bandpass',
      startHz: 4800,
      midHz: undefined,
      midRatio: undefined,
      endHz: 1600,
      q: 1.8,
    },
  };
  private readonly batch2aNoise1Scratch: MutableNoiseLayerSpec = {
    color: 'pink',
    startOffsetSec: 0.026,
    durationSec: 0.24,
    attackSec: 0.003,
    sustainSec: 0,
    peakGain: 0.11,
    filter: {
      type: 'lowpass',
      startHz: 1150,
      midHz: undefined,
      midRatio: undefined,
      endHz: 185,
      q: 1.2,
    },
  };
  private readonly batch2aTones2Scratch: readonly [MutableToneLayerSpec, MutableToneLayerSpec] = [
    this.batch2aTone0Scratch,
    this.batch2aTone1Scratch,
  ];
  private readonly batch2aTones3Scratch: readonly [
    MutableToneLayerSpec,
    MutableToneLayerSpec,
    MutableToneLayerSpec,
  ] = [this.batch2aTone0Scratch, this.batch2aTone1Scratch, this.batch2aTone2Scratch];
  private readonly batch2aNoises1Scratch: readonly [MutableNoiseLayerSpec] = [
    this.batch2aNoise0Scratch,
  ];
  private readonly batch2aNoises2Scratch: readonly [
    MutableNoiseLayerSpec,
    MutableNoiseLayerSpec,
  ] = [this.batch2aNoise0Scratch, this.batch2aNoise1Scratch];

  constructor(options: ProceduralSoundEngineOptions = {}) {
    this.contextFactory = options.contextFactory ?? defaultContextFactory;
    this.currentSettings = normalizeAudioSettings(options.settings, DEFAULT_AUDIO_SETTINGS);
    const initialGain = this.effectiveMasterGain();
    this.lastMasterRampStartGain = initialGain;
    this.lastMasterRampEndGain = initialGain;

    const rawMaxVoices = options.maxVoices;
    this.maxVoices =
      rawMaxVoices !== undefined && Number.isFinite(rawMaxVoices) && rawMaxVoices >= 1
        ? Math.floor(rawMaxVoices)
        : MAX_VOICES;

    const rawSeed = options.seed ?? DEFAULT_AUDIO_SEED;
    this.baseSeed = hashSeed(rawSeed);
    this.rngState = this.baseSeed;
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
      return;
    }

    const attemptToken = (this.unlockAttemptToken += 1);
    if (targetCtx.state === 'running') {
      this.isUnlocked = true;
      return;
    }

    // Do not report unlocked or queue voices while context is still suspended/interrupted.
    this.isUnlocked = false;
    if (targetCtx.state === 'suspended' || targetCtx.state === 'interrupted') {
      try {
        const resumeResult = targetCtx.resume();
        if ((targetCtx.state as string) === 'running') {
          this.isUnlocked = true;
        }
        void Promise.resolve(resumeResult)
          .then(() => {
            if (
              !this.disposed &&
              this.ctx === targetCtx &&
              this.unlockAttemptToken === attemptToken &&
              targetCtx.state === 'running'
            ) {
              this.isUnlocked = true;
            }
          })
          .catch(() => {
            if (
              !this.disposed &&
              this.ctx === targetCtx &&
              this.unlockAttemptToken === attemptToken &&
              targetCtx.state !== 'running'
            ) {
              this.isUnlocked = false;
            }
          });
      } catch {
        // Silently swallow synchronous autoplay-policy failure.
        this.isUnlocked = false;
      }
    }
  }

  setSettings(partial: Partial<AudioSettings>): AudioSettings {
    const prevEffective = this.effectiveMasterGain();
    this.currentSettings = normalizeAudioSettings(partial, this.currentSettings);
    const nextEffective = this.effectiveMasterGain();
    if (prevEffective !== nextEffective) {
      this.applyMasterGainRamp();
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

  getTelemetry(): AudioTelemetrySnapshot {
    if (this.ctx !== null) {
      this.pruneExpiredVoices(this.getSafeCurrentTime());
    }
    const unlocked = this.isUnlocked && !this.disposed && this.ctx !== null && this.ctx.state === 'running';
    return {
      unlocked,
      activeVoices: this.activeVoiceHandles.length,
      maxVoices: this.maxVoices,
      playedCount: this.playedCount,
      throttledCount: this.throttledCount,
      settings: this.getSettings(),
    };
  }

  consumeSimEvents(events: readonly SoundEngineEvent[]): void {
    if (events.length === 0 || !this.canSynthesize()) {
      return;
    }

    let tideChimedInBatch = false;
    for (let i = 0; i < events.length; i += 1) {
      const event = events[i];
      if (event === undefined) {
        continue;
      }
      switch (event.type) {
        case 'fire': {
          const eventDelivery =
            'delivery' in event && isTurretDelivery((event as { readonly delivery?: unknown }).delivery)
              ? (event as { readonly delivery: TurretDelivery }).delivery
              : undefined;
          this.playFire(event.weaponId, event.heatRatio, event.inRedline, eventDelivery);
          break;
        }
        case 'mortar_detonate': {
          const detIntensity =
            'intensity' in event && typeof event.intensity === 'number'
              ? event.intensity
              : event.radius;
          this.playMortarDetonate(detIntensity);
          break;
        }
        case 'blade_phase':
          this.playBladeHoverOrReturn(event.phase ?? 'return');
          break;
        case 'blade_return':
          this.playBladeHoverOrReturn('return');
          break;
        case 'hit': {
          const hitOpts = this.hitOptsScratch;
          hitOpts.isCrit = event.isCrit;
          hitOpts.armorMitigated = event.armorMitigated > 0;
          hitOpts.hardness = event.hardness;
          hitOpts.piercedCount = event.piercedCount;
          this.playHit(hitOpts);
          break;
        }
        case 'kill':
          this.playKill(event.isBoss, event.kind);
          break;
        case 'overheat':
          this.playOverheat(event.entered);
          break;
        case 'overheat_blast':
          this.playOverheatBlast();
          break;
        case 'turret_hit':
          this.playTurretHit();
          break;
        case 'boss_warning':
          this.playBossWarningHorn();
          break;
        case 'boss_spawn':
          this.playBossSpawn();
          break;
        case 'boss_phase_change':
          this.playBossPhaseChange(event.toForm);
          break;
        case 'boss_ability':
          this.playBossAbility(event.abilityKind, event.phase, event.value);
          break;
        case 'tide_start':
        case 'tide_clear':
          if (!tideChimedInBatch) {
            tideChimedInBatch = true;
            this.playTideChime();
          }
          break;
        case 'upgrade_picked':
          this.playUpgradeSelect();
          break;
        case 'throttle_change':
          this.playThrottleChange(event.tier, event.prevTier);
          break;
        case 'guardrail_bounce':
          this.playGuardrailBounce(event.side);
          break;
        case 'overkill_blast':
          this.playOverkillBlast(event.radiusPx);
          break;
        case 'ember_detonate':
          this.playEmberDetonate(event.charges);
          break;
        case 'arc_chain':
          this.playArcChain(event.viaPylon);
          break;
        case 'shield_discharge':
          this.playShieldDischarge(event.shieldSpent);
          break;
        case 'deployable_spawn':
          this.playDeployableSpawn(event.kind);
          break;
        case 'deployable_fire':
          this.playDeployableFire(event.kind);
          break;
        case 'quench_cone':
          this.playQuenchCone(event.ventedHeat);
          break;
        case 'fuel_air_blast':
          this.playFuelAirBlast(event.radiusPx);
          break;
        case 'bulwark_slam':
          this.playBulwarkSlam(event.radiusPx);
          break;
        case 'upgrade_offered':
        case 'run_end':
          break;
      }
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
        return this.renderVoice(
          [
            {
              shape: 'sine',
              startHz: 150 * pitch,
              endHz: 42 * pitch,
              durationSec: 0.22,
              attackSec: 0.002,
              peakGain: base * 0.85,
            },
          ],
          [
            {
              color: 'white',
              durationSec: 0.22,
              attackSec: 0.002,
              peakGain: base * 0.65,
              filter: {
                type: 'bandpass',
                startHz: 420 * pitch,
                q: 1.2,
              },
            },
          ],
          slot,
        );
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
        const tones: ToneLayerSpec[] = [
          {
            shape: 'triangle',
            startHz: 320 * effectivePitch,
            endHz: 120 * effectivePitch,
            durationSec: 0.06,
            attackSec: 0.001,
            peakGain: base * (inRedline ? 0.88 : 0.8),
          },
        ];
        if (inRedline) {
          // Crisp resonant chamber overtone when firing inside the [70%, 90%] +45% redline sweet spot
          tones.push({
            shape: 'sine',
            startHz: 640 * effectivePitch,
            endHz: 390 * effectivePitch,
            durationSec: 0.055,
            attackSec: 0.001,
            peakGain: base * 0.42,
          });
        }
        return this.renderVoice(
          tones,
          [
            {
              color: 'white',
              durationSec: 0.06,
              attackSec: 0.001,
              peakGain: base * (inRedline ? 0.62 : 0.55),
              filter: {
                type: 'highpass',
                startHz: 1800 * effectivePitch,
                q: 0.9,
              },
            },
          ],
          slot,
        );
      }

      case 'scattergun': {
        const base = dbToGain(-6.5);
        return this.renderVoice(
          [
            {
              shape: 'sine',
              startHz: 180 * pitch,
              endHz: 60 * pitch,
              durationSec: 0.165,
              attackSec: 0.002,
              peakGain: base * 0.7,
            },
          ],
          [
            {
              color: 'white',
              durationSec: 0.165,
              attackSec: 0.002,
              peakGain: base * 0.85,
              filter: {
                type: 'bandpass',
                startHz: 1100 * pitch,
                endHz: 450 * pitch,
                q: 0.7,
              },
            },
          ],
          slot,
        );
      }

      case 'pierce_lance': {
        const base = dbToGain(-7);
        return this.renderVoice(
          [
            {
              shape: 'sawtooth',
              startHz: 1800 * pitch,
              endHz: 520 * pitch,
              durationSec: 0.13,
              attackSec: 0.001,
              peakGain: base * 0.65,
              filter: {
                type: 'highpass',
                startHz: 900 * pitch,
                q: 1.0,
              },
            },
            {
              shape: 'sine',
              startHz: 2400 * pitch,
              endHz: 1100 * pitch,
              durationSec: 0.13,
              attackSec: 0.001,
              peakGain: base * 0.55,
            },
          ],
          [],
          slot,
        );
      }

      case 'boomerang_blade': {
        const base = dbToGain(-8);
        return this.renderVoice(
          [
            {
              shape: 'sine',
              startHz: 680 * pitch,
              endHz: 420 * pitch,
              durationSec: 0.18,
              attackSec: 0.008,
              peakGain: base * 0.55,
            },
          ],
          [
            {
              color: 'pink',
              durationSec: 0.18,
              attackSec: 0.008,
              peakGain: base * 0.85,
              filter: {
                type: 'bandpass',
                startHz: 420 * pitch,
                midHz: 1150 * pitch,
                midRatio: 0.45,
                endHz: 520 * pitch,
                q: 2.8,
              },
            },
          ],
          slot,
        );
      }

      case 'incendiary_mortar': {
        const base = dbToGain(-7);
        return this.renderVoice(
          [
            {
              shape: 'sine',
              startHz: 190 * pitch,
              endHz: 75 * pitch,
              durationSec: 0.11,
              attackSec: 0.002,
              peakGain: base * 0.85,
            },
          ],
          [
            {
              color: 'white',
              durationSec: 0.11,
              attackSec: 0.002,
              peakGain: base * 0.45,
              filter: {
                type: 'highpass',
                startHz: 3200 * pitch,
                q: 1.0,
              },
            },
          ],
          slot,
        );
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
        const tones: ToneLayerSpec[] = [
          {
            shape: 'triangle',
            startHz: 320 * effectivePitch,
            endHz: 120 * effectivePitch,
            durationSec: 0.06,
            attackSec: 0.001,
            peakGain: base * (redlineActive ? 0.88 : 0.8),
          },
        ];
        if (redlineActive) {
          tones.push({
            shape: 'sine',
            startHz: 680 * effectivePitch,
            endHz: 410 * effectivePitch,
            durationSec: 0.055,
            attackSec: 0.001,
            peakGain: base * 0.44,
          });
        }
        return this.renderVoice(
          tones,
          [
            {
              color: 'white',
              durationSec: 0.06,
              attackSec: 0.001,
              peakGain: base * (redlineActive ? 0.66 : 0.55),
              filter: {
                type: 'highpass',
                startHz: (redlineActive ? 2350 : 1800) * effectivePitch,
                q: redlineActive ? 1.3 : 0.9,
              },
            },
          ],
          slot,
        );
      }

      case 'pierce_slug': {
        // Heavy low-end railgun thump (110Hz -> 42Hz) + metallic high-Q crack transient
        const base = dbToGain(-6.5);
        return this.renderVoice(
          [
            {
              shape: 'sine',
              startHz: 110 * pitch,
              endHz: 42 * pitch,
              durationSec: 0.24,
              attackSec: 0.002,
              peakGain: base * (redlineActive ? 0.86 : 0.8),
            },
            {
              shape: 'triangle',
              startHz: 1950 * pitch,
              endHz: 740 * pitch,
              durationSec: 0.042,
              attackSec: 0.001,
              peakGain: base * (redlineActive ? 0.42 : 0.34),
              filter: {
                type: 'bandpass',
                startHz: 2400 * pitch,
                endHz: 1150 * pitch,
                q: 4.8,
              },
            },
          ],
          [
            {
              color: 'white',
              durationSec: 0.095,
              attackSec: 0.001,
              peakGain: base * 0.46,
              filter: {
                type: 'bandpass',
                startHz: 1650 * pitch,
                endHz: 520 * pitch,
                q: 3.2,
              },
            },
          ],
          slot,
        );
      }

      case 'breach_scatter': {
        // Wide thunderous shotgun blast: broadband filtered noise burst + chesty 140Hz -> 38Hz sweep
        const base = dbToGain(-7);
        return this.renderVoice(
          [
            {
              shape: 'sine',
              startHz: 140 * pitch,
              endHz: 38 * pitch,
              durationSec: 0.19,
              attackSec: 0.002,
              peakGain: base * (redlineActive ? 0.82 : 0.76),
            },
          ],
          [
            {
              color: 'white',
              durationSec: 0.175,
              attackSec: 0.002,
              peakGain: base * (redlineActive ? 0.68 : 0.62),
              filter: {
                type: 'bandpass',
                startHz: 1250 * pitch,
                endHz: 340 * pitch,
                q: 0.55,
              },
            },
            {
              color: 'pink',
              durationSec: 0.15,
              attackSec: 0.002,
              peakGain: base * 0.34,
              filter: {
                type: 'lowpass',
                startHz: 580 * pitch,
                endHz: 160 * pitch,
                q: 0.8,
              },
            },
          ],
          slot,
        );
      }

      case 'escalating_lance': {
        // Hyper-fast high-voltage magnetic needle zip-crack (1400Hz -> 420Hz tight saw/square sweep)
        const base = dbToGain(-7.5);
        return this.renderVoice(
          [
            {
              shape: 'sawtooth',
              startHz: 1400 * pitch,
              endHz: 420 * pitch,
              durationSec: 0.115,
              attackSec: 0.001,
              peakGain: base * (redlineActive ? 0.72 : 0.65),
              filter: {
                type: 'bandpass',
                startHz: 2100 * pitch,
                endHz: 680 * pitch,
                q: 2.6,
              },
            },
            {
              shape: 'square',
              startHz: 2800 * pitch,
              endHz: 920 * pitch,
              durationSec: 0.075,
              attackSec: 0.001,
              peakGain: base * (redlineActive ? 0.38 : 0.32),
              filter: {
                type: 'highpass',
                startHz: 1400 * pitch,
                q: 1.5,
              },
            },
          ],
          [
            {
              color: 'white',
              durationSec: 0.045,
              attackSec: 0.001,
              peakGain: base * 0.42,
              filter: {
                type: 'highpass',
                startHz: 3400 * pitch,
                q: 1.8,
              },
            },
          ],
          slot,
        );
      }

      case 'delayed_mortar': {
        // Hollow metallic mortar tube thump (190Hz -> 68Hz damped sine + hollow tube ring)
        const base = dbToGain(-7);
        return this.renderVoice(
          [
            {
              shape: 'sine',
              startHz: 190 * pitch,
              endHz: 68 * pitch,
              durationSec: 0.155,
              attackSec: 0.002,
              peakGain: base * (redlineActive ? 0.86 : 0.8),
            },
            {
              shape: 'triangle',
              startHz: 380 * pitch,
              endHz: 165 * pitch,
              durationSec: 0.085,
              attackSec: 0.002,
              peakGain: base * 0.34,
              filter: {
                type: 'bandpass',
                startHz: 460 * pitch,
                q: 3.4,
              },
            },
          ],
          [
            {
              color: 'pink',
              durationSec: 0.095,
              attackSec: 0.002,
              peakGain: base * 0.38,
              filter: {
                type: 'bandpass',
                startHz: 950 * pitch,
                endHz: 320 * pitch,
                q: 1.6,
              },
            },
          ],
          slot,
        );
      }

      case 'returning_blade': {
        // Metallic whirling sawblade whoosh-zing on launch
        const base = dbToGain(-7.5);
        return this.renderVoice(
          [
            {
              shape: 'triangle',
              startHz: 760 * pitch,
              endHz: 440 * pitch,
              durationSec: 0.185,
              attackSec: 0.006,
              peakGain: base * (redlineActive ? 0.56 : 0.48),
              filter: {
                type: 'bandpass',
                startHz: 1100 * pitch,
                endHz: 620 * pitch,
                q: 2.4,
              },
            },
            {
              shape: 'sine',
              startHz: 1880 * pitch,
              endHz: 1240 * pitch,
              durationSec: 0.11,
              attackSec: 0.003,
              peakGain: base * (redlineActive ? 0.32 : 0.24),
            },
          ],
          [
            {
              color: 'pink',
              durationSec: 0.195,
              attackSec: 0.01,
              peakGain: base * 0.72,
              filter: {
                type: 'bandpass',
                startHz: 420 * pitch,
                midHz: 1280 * pitch,
                midRatio: 0.42,
                endHz: 480 * pitch,
                q: 3.0,
              },
            },
          ],
          slot,
        );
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

    return this.renderVoice(
      [
        // Deep resonant sub-bass blast drop (96Hz -> 30Hz)
        {
          shape: 'sine',
          startHz: 96 * pitch,
          endHz: 30 * pitch,
          startOffsetSec: 0,
          durationSec: 0.34,
          attackSec: 0.003,
          peakGain: base * 0.74,
        },
        // Mid-low concussive shell body punch
        {
          shape: 'sawtooth',
          startHz: 165 * pitch,
          endHz: 48 * pitch,
          startOffsetSec: 0,
          durationSec: 0.2,
          attackSec: 0.002,
          peakGain: base * 0.3,
          filter: {
            type: 'lowpass',
            startHz: 620 * pitch,
            endHz: 140 * pitch,
            q: 1.4,
          },
        },
      ],
      [
        // Broad resonant low-end blast rumble
        {
          color: 'pink',
          startOffsetSec: 0,
          durationSec: 0.4,
          attackSec: 0.003,
          peakGain: base * 0.46,
          filter: {
            type: 'lowpass',
            startHz: 920 * pitch,
            midHz: 380 * pitch,
            midRatio: 0.42,
            endHz: 130 * pitch,
            q: 1.0,
          },
        },
        // Staggered crackling cinder tail (+75ms)
        {
          color: 'white',
          startOffsetSec: 0.075,
          durationSec: 0.28,
          attackSec: 0.006,
          peakGain: base * 0.28,
          filter: {
            type: 'bandpass',
            startHz: 3400 * pitch,
            endHz: 1550 * pitch,
            q: 3.2,
          },
        },
        // Secondary cinder ember crackle snap (+170ms)
        {
          color: 'white',
          startOffsetSec: 0.17,
          durationSec: 0.14,
          attackSec: 0.002,
          peakGain: base * 0.2,
          filter: {
            type: 'highpass',
            startHz: 2600 * pitch,
            q: 2.0,
          },
        },
      ],
      slot,
    );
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
      return this.renderVoice(
        [
          {
            shape: 'triangle',
            startHz: 420 * pitch,
            endHz: 460 * pitch,
            startOffsetSec: 0,
            durationSec: 0.095,
            attackSec: 0.008,
            peakGain: 0.14,
            filter: {
              type: 'bandpass',
              startHz: 920 * pitch,
              q: 3.2,
            },
          },
          {
            shape: 'triangle',
            startHz: 460 * pitch,
            endHz: 510 * pitch,
            startOffsetSec: 0.085,
            durationSec: 0.095,
            attackSec: 0.008,
            peakGain: 0.135,
            filter: {
              type: 'bandpass',
              startHz: 1040 * pitch,
              q: 3.4,
            },
          },
        ],
        [
          {
            color: 'pink',
            startOffsetSec: 0,
            durationSec: 0.185,
            attackSec: 0.012,
            peakGain: 0.15,
            filter: {
              type: 'bandpass',
              startHz: 780 * pitch,
              midHz: 1220 * pitch,
              midRatio: 0.5,
              endHz: 840 * pitch,
              q: 3.6,
            },
          },
        ],
        slot,
      );
    }

    // Return sweep: rising metallic doppler pull + steel edge shimmer + whirling air-cut
    return this.renderVoice(
      [
        {
          shape: 'sawtooth',
          startHz: 540 * pitch,
          endHz: 920 * pitch,
          startOffsetSec: 0,
          durationSec: 0.15,
          attackSec: 0.008,
          peakGain: 0.15,
          filter: {
            type: 'bandpass',
            startHz: 1180 * pitch,
            endHz: 1960 * pitch,
            q: 3.0,
          },
        },
        {
          shape: 'sine',
          startHz: 1260 * pitch,
          endHz: 1780 * pitch,
          startOffsetSec: 0.02,
          durationSec: 0.12,
          attackSec: 0.006,
          peakGain: 0.105,
        },
      ],
      [
        {
          color: 'pink',
          startOffsetSec: 0,
          durationSec: 0.16,
          attackSec: 0.01,
          peakGain: 0.17,
          filter: {
            type: 'bandpass',
            startHz: 520 * pitch,
            midHz: 1520 * pitch,
            midRatio: 0.55,
            endHz: 680 * pitch,
            q: 2.8,
          },
        },
      ],
      slot,
    );
  }

  playBladeReturn(): boolean {
    return this.playBladeHoverOrReturn('return');
  }

  playHit(opts: PlayHitSoundOptions): boolean {
    if (!this.canSynthesize()) {
      return false;
    }

    if (opts.isCrit) {
      const slot = this.prepareVoiceSlot('hit:crit', HIT_CRIT_THROTTLE_MS, 2);
      if (!slot) {
        return false;
      }
      const pitch = this.nextPitchFactor();
      const base = dbToGain(-5);
      return this.renderVoice(
        [
          {
            shape: 'sine',
            startHz: 160 * pitch,
            endHz: 65 * pitch,
            durationSec: 0.135,
            attackSec: 0.001,
            peakGain: base * 0.85,
          },
          {
            shape: 'triangle',
            startHz: 1600 * pitch,
            endHz: 2400 * pitch,
            durationSec: 0.135,
            attackSec: 0.001,
            peakGain: base * 0.65,
          },
        ],
        [],
        slot,
      );
    }

    if (opts.armorMitigated) {
      const slot = this.prepareVoiceSlot('hit:armored', HIT_ARMORED_THROTTLE_MS, 1);
      if (!slot) {
        return false;
      }
      const pitch = this.nextPitchFactor();
      const base = dbToGain(-8);
      return this.renderVoice(
        [
          {
            shape: 'sine',
            startHz: 1480 * pitch,
            durationSec: 0.085,
            attackSec: 0.001,
            peakGain: base * 0.6,
          },
          {
            shape: 'sine',
            startHz: 2190 * pitch,
            durationSec: 0.085,
            attackSec: 0.001,
            peakGain: base * 0.5,
          },
        ],
        [
          {
            color: 'white',
            durationSec: 0.085,
            attackSec: 0.001,
            peakGain: base * 0.45,
            filter: {
              type: 'bandpass',
              startHz: 2600 * pitch,
              q: 4.5,
            },
          },
        ],
        slot,
      );
    }

    const pierceCount = sanitizePiercedCount(opts.piercedCount);
    const isPiercedHit = pierceCount >= 1;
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

    const tones: ToneLayerSpec[] = [
      {
        shape: 'triangle',
        startHz: 260 * effectivePitch,
        endHz: 110 * effectivePitch,
        durationSec: 0.045,
        attackSec: 0.001,
        peakGain: hasHarmonicPing ? base * 0.6 : base * 0.8,
      },
    ];

    if (hasHarmonicPing) {
      const pingGainFactor = 0.16 + Math.min(4, pierceCount - 2) * 0.025;
      tones.push({
        shape: 'sine',
        startHz: 880 * pierceScale,
        durationSec: 0.06,
        attackSec: 0.001,
        peakGain: base * pingGainFactor,
        filter: {
          type: 'bandpass',
          startHz: 880 * pierceScale,
          q: 6.0,
        },
      });
    }

    return this.renderVoice(
      tones,
      [
        {
          color: 'white',
          durationSec: 0.045,
          attackSec: 0.001,
          peakGain: hasHarmonicPing ? base * noiseMix * 0.72 : base * noiseMix,
          filter: {
            type: 'bandpass',
            startHz: 1400 * effectivePitch,
            q: 1.6,
          },
        },
      ],
      slot,
    );
  }

  playKill(isBoss = false, kind?: string): boolean {
    if (isBoss) {
      if (kind === 'tidebringer-ashencrown') {
        return this.playBossClimaxDeath();
      }
      return this.playBossDeathExplosion();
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

    return this.renderVoice(
      [
        {
          shape: 'sine',
          startHz: 140 * pitch,
          endHz: 48 * pitch,
          durationSec,
          attackSec: 0.002,
          peakGain: base * 0.78,
        },
      ],
      [
        {
          color: 'white',
          durationSec,
          attackSec: 0.002,
          peakGain: base * 0.8,
          filter: {
            type: 'bandpass',
            startHz: 1300 * pitch,
            endHz: 380 * pitch,
            q: 1.1,
          },
        },
      ],
      slot,
    );
  }

  playBossDeathExplosion(): boolean {
    if (!this.canSynthesize()) {
      return false;
    }

    const slot = this.prepareVoiceSlot('kill:boss', BOSS_DEATH_THROTTLE_MS, 4, true);
    if (!slot) {
      return false;
    }

    const base = dbToGain(-4.5);

    return this.renderVoice(
      [
        // Heavy primary sub-bass drop (68 Hz -> 26 Hz)
        {
          shape: 'sine',
          startHz: 68,
          endHz: 26,
          startOffsetSec: 0,
          durationSec: 0.32,
          attackSec: 0.003,
          peakGain: base * 0.72,
        },
        // Deep hull-collapse sub tail extending past secondary detonation
        {
          shape: 'sine',
          startHz: 56,
          endHz: 24,
          startOffsetSec: 0.06,
          durationSec: 0.56,
          attackSec: 0.02,
          sustainSec: 0.08,
          peakGain: base * 0.42,
        },
        // Staggered secondary blast core punch (+140ms)
        {
          shape: 'sawtooth',
          startHz: 145,
          endHz: 38,
          startOffsetSec: 0.14,
          durationSec: 0.26,
          attackSec: 0.002,
          peakGain: base * 0.36,
          filter: {
            type: 'lowpass',
            startHz: 780,
            endHz: 150,
            q: 1.4,
          },
        },
        // High-passed metallic debris clatter transients (+260ms..+480ms)
        {
          shape: 'triangle',
          startHz: 1720,
          endHz: 1280,
          startOffsetSec: 0.26,
          durationSec: 0.075,
          attackSec: 0.001,
          peakGain: base * 0.18,
          filter: {
            type: 'highpass',
            startHz: 1100,
            q: 1.6,
          },
        },
        {
          shape: 'square',
          startHz: 2380,
          endHz: 1760,
          startOffsetSec: 0.355,
          durationSec: 0.08,
          attackSec: 0.001,
          peakGain: base * 0.13,
          filter: {
            type: 'highpass',
            startHz: 1500,
            q: 2.0,
          },
        },
        {
          shape: 'triangle',
          startHz: 1490,
          endHz: 1080,
          startOffsetSec: 0.465,
          durationSec: 0.095,
          attackSec: 0.001,
          peakGain: base * 0.15,
          filter: {
            type: 'highpass',
            startHz: 1000,
            q: 1.8,
          },
        },
      ],
      [
        // Broadband explosion rumble burst
        {
          color: 'pink',
          startOffsetSec: 0,
          durationSec: 0.58,
          attackSec: 0.004,
          sustainSec: 0.06,
          peakGain: base * 0.48,
          filter: {
            type: 'lowpass',
            startHz: 1100,
            midHz: 420,
            midRatio: 0.4,
            endHz: 140,
            q: 0.9,
          },
        },
        // Initial detonation shock crack
        {
          color: 'white',
          startOffsetSec: 0,
          durationSec: 0.19,
          attackSec: 0.002,
          peakGain: base * 0.34,
          filter: {
            type: 'bandpass',
            startHz: 1500,
            endHz: 380,
            q: 0.8,
          },
        },
        // Staggered secondary blast crack burst (+140ms)
        {
          color: 'white',
          startOffsetSec: 0.14,
          durationSec: 0.22,
          attackSec: 0.002,
          peakGain: base * 0.38,
          filter: {
            type: 'bandpass',
            startHz: 2100,
            endHz: 460,
            q: 1.1,
          },
        },
      ],
      slot,
    );
  }

  /**
   * Grand Climax Tide 20 Tidebringer defeat cue: 6-stage cascading industrial collapse
   * resolving into a resonant +580ms industrial brass victory triad chord (D3/A3/D4/F#4).
   */
  playBossClimaxDeath(): boolean {
    if (!this.canSynthesize()) {
      return false;
    }

    const slot = this.prepareVoiceSlot('kill:boss', BOSS_DEATH_THROTTLE_MS, 4, true);
    if (!slot) {
      return false;
    }

    const base = dbToGain(-4.2);

    return this.renderVoice(
      [
        // Stage 1 (0ms): Colossal primary core implosion drop (64 Hz -> 22 Hz)
        {
          shape: 'sine',
          startHz: 64,
          endHz: 22,
          startOffsetSec: 0,
          durationSec: 0.42,
          attackSec: 0.003,
          peakGain: base * 0.68,
        },
        // Stage 2 (+120ms): Carapace fracture sweep
        {
          shape: 'sawtooth',
          startHz: 156,
          endHz: 42,
          startOffsetSec: 0.12,
          durationSec: 0.24,
          attackSec: 0.002,
          peakGain: base * 0.3,
          filter: {
            type: 'lowpass',
            startHz: 820,
            endHz: 160,
            q: 1.4,
          },
        },
        // Stage 3 (+245ms): Metallic crown shatter clang
        {
          shape: 'triangle',
          startHz: 1840,
          endHz: 1220,
          startOffsetSec: 0.245,
          durationSec: 0.11,
          attackSec: 0.001,
          peakGain: base * 0.16,
          filter: {
            type: 'highpass',
            startHz: 1050,
            q: 1.8,
          },
        },
        // Stage 4 (+380ms): Secondary abyssal rupture sub punch
        {
          shape: 'sawtooth',
          startHz: 124,
          endHz: 32,
          startOffsetSec: 0.38,
          durationSec: 0.26,
          attackSec: 0.002,
          peakGain: base * 0.32,
          filter: {
            type: 'lowpass',
            startHz: 680,
            endHz: 130,
            q: 1.5,
          },
        },
        // Stage 5 (+530ms): Final sovereign furnace collapse drop
        {
          shape: 'sine',
          startHz: 82,
          endHz: 26,
          startOffsetSec: 0.53,
          durationSec: 0.32,
          attackSec: 0.003,
          peakGain: base * 0.46,
        },
        // Stage 6 (+580ms): Resonant industrial brass victory fanfare chord (D3 + A3 + D4 + F#4)
        {
          shape: 'sawtooth',
          startHz: 146.83,
          startOffsetSec: 0.58,
          durationSec: 0.78,
          attackSec: 0.055,
          sustainSec: 0.26,
          peakGain: base * 0.22,
          filter: {
            type: 'lowpass',
            startHz: 360,
            midHz: 980,
            midRatio: 0.45,
            endHz: 420,
            q: 1.5,
          },
        },
        {
          shape: 'sawtooth',
          startHz: 220,
          startOffsetSec: 0.59,
          durationSec: 0.76,
          attackSec: 0.06,
          sustainSec: 0.24,
          peakGain: base * 0.18,
          filter: {
            type: 'lowpass',
            startHz: 440,
            midHz: 1180,
            midRatio: 0.45,
            endHz: 520,
            q: 1.4,
          },
        },
        {
          shape: 'triangle',
          startHz: 293.66,
          startOffsetSec: 0.6,
          durationSec: 0.75,
          attackSec: 0.065,
          sustainSec: 0.24,
          peakGain: base * 0.18,
          filter: {
            type: 'lowpass',
            startHz: 620,
            midHz: 1520,
            midRatio: 0.45,
            endHz: 760,
            q: 1.2,
          },
        },
        {
          shape: 'triangle',
          startHz: 369.99,
          startOffsetSec: 0.615,
          durationSec: 0.72,
          attackSec: 0.07,
          sustainSec: 0.22,
          peakGain: base * 0.15,
          filter: {
            type: 'lowpass',
            startHz: 760,
            midHz: 1840,
            midRatio: 0.45,
            endHz: 880,
            q: 1.2,
          },
        },
      ],
      [
        // Deep sustained furnace rumble across stages 1..5
        {
          color: 'pink',
          startOffsetSec: 0,
          durationSec: 0.68,
          attackSec: 0.004,
          sustainSec: 0.14,
          peakGain: base * 0.44,
          filter: {
            type: 'lowpass',
            startHz: 1200,
            midHz: 460,
            midRatio: 0.48,
            endHz: 140,
            q: 0.9,
          },
        },
        // Primary core crack (0ms)
        {
          color: 'white',
          startOffsetSec: 0,
          durationSec: 0.18,
          attackSec: 0.002,
          peakGain: base * 0.32,
          filter: {
            type: 'bandpass',
            startHz: 1650,
            endHz: 400,
            q: 0.85,
          },
        },
        // Secondary crown shatter blast (+245ms)
        {
          color: 'white',
          startOffsetSec: 0.245,
          durationSec: 0.2,
          attackSec: 0.002,
          peakGain: base * 0.32,
          filter: {
            type: 'bandpass',
            startHz: 2200,
            endHz: 520,
            q: 1.1,
          },
        },
        // Final supernova rupture crack (+530ms)
        {
          color: 'white',
          startOffsetSec: 0.53,
          durationSec: 0.24,
          attackSec: 0.002,
          peakGain: base * 0.34,
          filter: {
            type: 'bandpass',
            startHz: 2450,
            endHz: 480,
            q: 1.0,
          },
        },
      ],
      slot,
    );
  }

  playOverheat(entered: boolean): boolean {
    if (!this.canSynthesize()) {
      return false;
    }

    const slot = this.prepareVoiceSlot('overheat', 0, 3, true);
    if (!slot) {
      return false;
    }

    if (entered) {
      const base = dbToGain(-5.5);
      return this.renderVoice(
        [
          // Heavier metallic breach-jam slam (square 180Hz -> 72Hz, 50ms)
          {
            shape: 'square',
            startHz: 180,
            endHz: 72,
            durationSec: 0.05,
            attackSec: 0.001,
            peakGain: base * 0.46,
          },
          // Heavy low breach-lock sub-thud (sine 120Hz -> 46Hz, 95ms)
          {
            shape: 'sine',
            startHz: 120,
            endHz: 46,
            durationSec: 0.095,
            attackSec: 0.002,
            peakGain: base * 0.54,
          },
        ],
        [
          // Fuller pressurized steam blowoff hiss (white noise bandpass 3100Hz -> 820Hz, Q = 2.0, 520ms)
          {
            color: 'white',
            durationSec: 0.52,
            attackSec: 0.005,
            peakGain: base * 0.72,
            filter: {
              type: 'bandpass',
              startHz: 3100,
              endHz: 820,
              q: 2.0,
            },
          },
        ],
        slot,
      );
    }

    const base = dbToGain(-8);
    return this.renderVoice(
      [
        {
          shape: 'triangle',
          startHz: 880,
          endHz: 1320,
          durationSec: 0.07,
          attackSec: 0.001,
          peakGain: base * 0.85,
        },
      ],
      [],
      slot,
    );
  }

  playOverheatBlast(): boolean {
    if (!this.canSynthesize()) {
      return false;
    }

    const slot = this.prepareVoiceSlot('overheat_blast', 0, 3);
    if (!slot) {
      return false;
    }

    const base = dbToGain(-5);
    return this.renderVoice(
      [
        {
          shape: 'sine',
          startHz: 110,
          endHz: 34,
          durationSec: 0.32,
          attackSec: 0.003,
          peakGain: base * 0.9,
        },
      ],
      [
        {
          color: 'white',
          durationSec: 0.32,
          attackSec: 0.003,
          peakGain: base * 0.75,
          filter: {
            type: 'lowpass',
            startHz: 380,
            q: 0.9,
          },
        },
      ],
      slot,
    );
  }

  playTurretHit(): boolean {
    if (!this.canSynthesize()) {
      return false;
    }

    const slot = this.prepareVoiceSlot('turret_hit', TURRET_HIT_THROTTLE_MS, 3);
    if (!slot) {
      return false;
    }

    const base = dbToGain(-5.5);
    return this.renderVoice(
      [
        {
          shape: 'sine',
          startHz: 95,
          endHz: 38,
          durationSec: 0.24,
          attackSec: 0.002,
          peakGain: base * 0.85,
        },
        {
          shape: 'square',
          startHz: 520,
          startOffsetSec: 0,
          durationSec: 0.09,
          attackSec: 0.002,
          peakGain: base * 0.48,
          filter: {
            type: 'lowpass',
            startHz: 1100,
            q: 1.0,
          },
        },
        {
          shape: 'square',
          startHz: 390,
          startOffsetSec: 0.15,
          durationSec: 0.09,
          attackSec: 0.002,
          peakGain: base * 0.48,
          filter: {
            type: 'lowpass',
            startHz: 1100,
            q: 1.0,
          },
        },
      ],
      [],
      slot,
    );
  }

  playBossWarningHorn(): boolean {
    if (!this.canSynthesize()) {
      return false;
    }

    const slot = this.prepareVoiceSlot('boss_warning', BOSS_WARNING_THROTTLE_MS, 4, true);
    if (!slot) {
      return false;
    }

    const ctx = this.ctx;
    const voiceBus = this.voiceBus;
    const pinkBuffer = this.pinkNoiseBuffer;
    if (!ctx || !voiceBus || !pinkBuffer) {
      this.preparedSlotScratch.preemptCandidate = null;
      return false;
    }

    const now = slot.nowSec;
    const base = dbToGain(-4.5);
    const durationSec = 1.05;
    const attackSec = 0.14;

    const nodes: AudioNodeLike[] = [];
    const scheduledSources: ScheduledSourceEntry[] = [];

    try {
      const hornFilter = ctx.createBiquadFilter();
      nodes.push(hornFilter);
      this.configureFilter(
        hornFilter,
        {
          type: 'lowpass',
          startHz: 180,
          midHz: 420,
          midRatio: 0.28,
          endHz: 140,
          q: 1.6,
        },
        now,
        durationSec,
      );

      const hornGain = ctx.createGain();
      nodes.push(hornGain);
      const hornEnd = this.scheduleADREnvelope(
        hornGain.gain,
        now,
        base * 0.23,
        attackSec,
        durationSec,
        0,
      );
      hornFilter.connect(hornGain);
      hornGain.connect(voiceBus);

      const chordSpecs: ReadonlyArray<{ readonly shape: AudioToneShape; readonly hz: number }> = [
        { shape: 'sawtooth', hz: 55 },
        { shape: 'sawtooth', hz: 55.6 },
        { shape: 'triangle', hz: 82.5 },
        { shape: 'triangle', hz: 110 },
      ];
      for (const voice of chordSpecs) {
        const osc = ctx.createOscillator();
        osc.type = voice.shape;
        const clampedHz = safeFreqHz(voice.hz, this.getMaxFreqHz());
        osc.frequency.value = clampedHz;
        osc.frequency.setValueAtTime(clampedHz, now);
        osc.connect(hornFilter);
        scheduledSources.push({
          kind: 'oscillator',
          source: osc,
          startTime: now,
          stopTime: hornEnd + STOP_PAD_SEC,
        });
      }

      const airFilter = ctx.createBiquadFilter();
      nodes.push(airFilter);
      this.configureFilter(
        airFilter,
        {
          type: 'lowpass',
          startHz: 160,
          midHz: 300,
          midRatio: 0.28,
          endHz: 110,
          q: 1.0,
        },
        now,
        durationSec,
      );

      const airGain = ctx.createGain();
      nodes.push(airGain);
      const airEnd = this.scheduleADREnvelope(
        airGain.gain,
        now,
        base * 0.22,
        attackSec,
        durationSec,
        0,
      );

      const airSource = ctx.createBufferSource();
      airSource.buffer = pinkBuffer;
      airSource.loop = true;
      airSource.connect(airFilter);
      airFilter.connect(airGain);
      airGain.connect(voiceBus);

      scheduledSources.push({
        kind: 'buffer',
        source: airSource,
        startTime: now,
        stopTime: airEnd + STOP_PAD_SEC,
        bufferOffset: this.nextBufferOffset(pinkBuffer),
      });

      return this.commitVoice(scheduledSources, nodes, slot);
    } catch {
      this.preparedSlotScratch.preemptCandidate = null;
      for (const entry of scheduledSources) {
        safeDisconnect(entry.source);
      }
      for (const node of nodes) {
        safeDisconnect(node);
      }
      return false;
    }
  }

  playBossSpawn(): boolean {
    if (!this.canSynthesize()) {
      return false;
    }

    const slot = this.prepareVoiceSlot('boss_spawn', 0, 4, true);
    if (!slot) {
      return false;
    }

    const ctx = this.ctx;
    const voiceBus = this.voiceBus;
    const pinkBuffer = this.pinkNoiseBuffer;
    if (!ctx || !voiceBus || !pinkBuffer) {
      this.preparedSlotScratch.preemptCandidate = null;
      return false;
    }

    const now = slot.nowSec;
    const base = dbToGain(-4);
    const durationSec = 1.67;
    const attackSec = 0.22;
    const sustainSec = 0.9;

    const nodes: AudioNodeLike[] = [];
    const scheduledSources: ScheduledSourceEntry[] = [];

    try {
      const hornFilter = ctx.createBiquadFilter();
      nodes.push(hornFilter);
      this.configureFilter(hornFilter, {
        type: 'lowpass',
        startHz: 240,
        midHz: 620,
        midRatio: 0.32,
        endHz: 200,
        q: 2.0,
      }, now, durationSec);

      const hornGain = ctx.createGain();
      nodes.push(hornGain);
      const hornEnd = this.scheduleADREnvelope(
        hornGain.gain,
        now,
        base * 0.55,
        attackSec,
        durationSec,
        sustainSec,
      );
      hornFilter.connect(hornGain);
      hornGain.connect(voiceBus);

      const hornFreqs = [55, 55.8] as const;
      for (const hz of hornFreqs) {
        const osc = ctx.createOscillator();
        osc.type = 'sawtooth';
        const clampedHz = safeFreqHz(hz, this.getMaxFreqHz());
        osc.frequency.value = clampedHz;
        osc.frequency.setValueAtTime(clampedHz, now);
        osc.connect(hornFilter);
        scheduledSources.push({
          kind: 'oscillator',
          source: osc,
          startTime: now,
          stopTime: hornEnd + STOP_PAD_SEC,
        });
      }

      const noiseFilter = ctx.createBiquadFilter();
      nodes.push(noiseFilter);
      this.configureFilter(noiseFilter, {
        type: 'lowpass',
        startHz: 320,
        q: 1.0,
      }, now, durationSec);

      const noiseGain = ctx.createGain();
      nodes.push(noiseGain);
      const noiseEnd = this.scheduleADREnvelope(
        noiseGain.gain,
        now,
        base * 0.55,
        attackSec,
        durationSec,
        sustainSec,
      );

      const noiseSource = ctx.createBufferSource();
      noiseSource.buffer = pinkBuffer;
      noiseSource.loop = true;
      noiseSource.connect(noiseFilter);
      noiseFilter.connect(noiseGain);
      noiseGain.connect(voiceBus);

      scheduledSources.push({
        kind: 'buffer',
        source: noiseSource,
        startTime: now,
        stopTime: noiseEnd + STOP_PAD_SEC,
        bufferOffset: this.nextBufferOffset(pinkBuffer),
      });

      return this.commitVoice(scheduledSources, nodes, slot);
    } catch {
      this.preparedSlotScratch.preemptCandidate = null;
      for (const entry of scheduledSources) {
        safeDisconnect(entry.source);
      }
      for (const node of nodes) {
        safeDisconnect(node);
      }
      return false;
    }
  }

  playBossPhaseChange(toForm = 2): boolean {
    if (!this.canSynthesize()) {
      return false;
    }

    const slot = this.prepareVoiceSlot('boss_phase_change', BOSS_PHASE_CHANGE_THROTTLE_MS, 4, true);
    if (!slot) {
      return false;
    }

    const base = dbToGain(-5);
    const isForm3 = Number.isFinite(toForm) && toForm >= 3;

    const tones: ToneLayerSpec[] = [
      // Deep pitch-drop sub impact
      {
        shape: 'sine',
        startHz: isForm3 ? 92 : 84,
        endHz: 30,
        startOffsetSec: 0,
        durationSec: 0.46,
        attackSec: 0.004,
        peakGain: base * 0.58,
      },
      // Heavy armored hydraulic growl
      {
        shape: 'sawtooth',
        startHz: isForm3 ? 124 : 110,
        endHz: 44,
        startOffsetSec: 0,
        durationSec: 0.48,
        attackSec: 0.012,
        peakGain: base * 0.38,
        filter: {
          type: 'lowpass',
          startHz: isForm3 ? 760 : 640,
          endHz: 160,
          q: 2.0,
        },
      },
      // Metallic armor-shear clang pair
      {
        shape: 'square',
        startHz: isForm3 ? 1180 : 980,
        endHz: isForm3 ? 520 : 440,
        startOffsetSec: 0.015,
        durationSec: 0.16,
        attackSec: 0.002,
        peakGain: base * 0.2,
        filter: {
          type: 'bandpass',
          startHz: 1850,
          endHz: 780,
          q: 3.6,
        },
      },
      {
        shape: 'triangle',
        startHz: isForm3 ? 1735 : 1440,
        endHz: isForm3 ? 860 : 720,
        startOffsetSec: 0.02,
        durationSec: 0.14,
        attackSec: 0.002,
        peakGain: base * 0.16,
        filter: {
          type: 'highpass',
          startHz: 900,
          q: 1.4,
        },
      },
    ];

    if (isForm3) {
      // Rising molten core hum unique to Form 3
      tones.push(
        {
          shape: 'sawtooth',
          startHz: 74,
          endHz: 148,
          startOffsetSec: 0.12,
          durationSec: 0.56,
          attackSec: 0.14,
          sustainSec: 0.08,
          peakGain: base * 0.36,
          filter: {
            type: 'lowpass',
            startHz: 220,
            midHz: 540,
            midRatio: 0.65,
            endHz: 280,
            q: 2.4,
          },
        },
        {
          shape: 'triangle',
          startHz: 111,
          endHz: 222,
          startOffsetSec: 0.14,
          durationSec: 0.52,
          attackSec: 0.14,
          sustainSec: 0.06,
          peakGain: base * 0.24,
          filter: {
            type: 'bandpass',
            startHz: 320,
            endHz: 680,
            q: 1.8,
          },
        },
      );
    }

    return this.renderVoice(
      tones,
      [
        // Gritty metallic armor-shear crunch noise
        {
          color: 'white',
          startOffsetSec: 0.005,
          durationSec: 0.24,
          attackSec: 0.003,
          peakGain: base * 0.3,
          filter: {
            type: 'bandpass',
            startHz: 2400,
            midHz: 1100,
            midRatio: 0.45,
            endHz: 480,
            q: 2.2,
          },
        },
        // Heavy low armor body rumble
        {
          color: 'pink',
          startOffsetSec: 0,
          durationSec: 0.42,
          attackSec: 0.01,
          peakGain: base * 0.28,
          filter: {
            type: 'lowpass',
            startHz: 520,
            endHz: 180,
            q: 1.2,
          },
        },
      ],
      slot,
    );
  }

  playBossAbility(
    abilityKind: BossAbilityKind,
    phase: BossAbilityPhase,
    value?: number,
  ): boolean {
    if (!this.canSynthesize()) {
      return false;
    }

    const abilityCooldown = BOSS_ABILITY_COOLDOWN_MS[abilityKind];
    const throttleMs = abilityCooldown?.[phase] ?? 100;
    const priority: VoicePriority =
      phase === 'trigger' ? (abilityKind === 'rule_override' ? 4 : 3) : 2;
    const slot = this.prepareVoiceSlot(
      `boss_ability:${abilityKind}:${phase}`,
      throttleMs,
      priority,
      true,
    );
    if (!slot) {
      return false;
    }

    const base = dbToGain(-7);
    switch (abilityKind) {
      case 'heat_flare': {
        if (phase === 'telegraph') {
          return this.renderVoice(
            [
              {
                shape: 'sine',
                startHz: 280,
                endHz: 640,
                durationSec: 0.32,
                attackSec: 0.02,
                peakGain: base * 0.65,
              },
            ],
            [],
            slot,
          );
        }
        return this.renderVoice(
          [
            {
              shape: 'sawtooth',
              startHz: 420,
              endHz: 130,
              durationSec: 0.26,
              attackSec: 0.004,
              peakGain: base * 0.65,
              filter: {
                type: 'bandpass',
                startHz: 1100,
                endHz: 420,
                q: 1.8,
              },
            },
          ],
          [
            {
              color: 'white',
              durationSec: 0.24,
              attackSec: 0.005,
              peakGain: base * 0.58,
              filter: {
                type: 'bandpass',
                startHz: 2200,
                endHz: 900,
                q: 2.0,
              },
            },
          ],
          slot,
        );
      }

      case 'lunge_surge': {
        if (phase === 'telegraph') {
          return this.renderVoice(
            [
              {
                shape: 'triangle',
                startHz: 150,
                endHz: 240,
                durationSec: 0.28,
                attackSec: 0.015,
                peakGain: base * 0.7,
              },
            ],
            [],
            slot,
          );
        }
        return this.renderVoice(
          [
            {
              shape: 'sawtooth',
              startHz: 165,
              endHz: 58,
              durationSec: 0.3,
              attackSec: 0.004,
              peakGain: base * 0.8,
              filter: {
                type: 'lowpass',
                startHz: 540,
                endHz: 160,
                q: 1.6,
              },
            },
          ],
          [
            {
              color: 'pink',
              durationSec: 0.24,
              attackSec: 0.004,
              peakGain: base * 0.55,
              filter: {
                type: 'lowpass',
                startHz: 460,
                q: 1.1,
              },
            },
          ],
          slot,
        );
      }

      case 'ranged_barrage': {
        if (phase === 'telegraph') {
          // Tense rising triple-pip harmonic chirp staircase (distinct from heat_flare)
          return this.renderVoice(
            [
              {
                shape: 'triangle',
                startHz: 620,
                endHz: 780,
                startOffsetSec: 0,
                durationSec: 0.062,
                attackSec: 0.002,
                peakGain: base * 0.4,
                filter: {
                  type: 'bandpass',
                  startHz: 1100,
                  endHz: 1450,
                  q: 3.4,
                },
              },
              {
                shape: 'triangle',
                startHz: 840,
                endHz: 1060,
                startOffsetSec: 0.075,
                durationSec: 0.062,
                attackSec: 0.002,
                peakGain: base * 0.45,
                filter: {
                  type: 'bandpass',
                  startHz: 1500,
                  endHz: 1950,
                  q: 3.6,
                },
              },
              {
                shape: 'triangle',
                startHz: 1140,
                endHz: 1480,
                startOffsetSec: 0.15,
                durationSec: 0.088,
                attackSec: 0.002,
                peakGain: base * 0.5,
                filter: {
                  type: 'bandpass',
                  startHz: 2050,
                  endHz: 2700,
                  q: 3.8,
                },
              },
            ],
            [
              {
                color: 'white',
                startOffsetSec: 0.02,
                durationSec: 0.21,
                attackSec: 0.03,
                peakGain: base * 0.16,
                filter: {
                  type: 'bandpass',
                  startHz: 1400,
                  endHz: 2800,
                  q: 3.2,
                },
              },
            ],
            slot,
          );
        }
        // Crisp staggered 3-burst caustic/arcane volley launch (well-spaced pitch-drop pips)
        return this.renderVoice(
          [
            {
              shape: 'sawtooth',
              startHz: 1180,
              endHz: 340,
              startOffsetSec: 0,
              durationSec: 0.072,
              attackSec: 0.001,
              peakGain: base * 0.44,
              filter: {
                type: 'bandpass',
                startHz: 1900,
                endHz: 640,
                q: 2.6,
              },
            },
            {
              shape: 'sawtooth',
              startHz: 1290,
              endHz: 370,
              startOffsetSec: 0.068,
              durationSec: 0.072,
              attackSec: 0.001,
              peakGain: base * 0.46,
              filter: {
                type: 'bandpass',
                startHz: 2100,
                endHz: 700,
                q: 2.6,
              },
            },
            {
              shape: 'sawtooth',
              startHz: 1420,
              endHz: 320,
              startOffsetSec: 0.136,
              durationSec: 0.088,
              attackSec: 0.001,
              peakGain: base * 0.5,
              filter: {
                type: 'bandpass',
                startHz: 2350,
                endHz: 600,
                q: 2.4,
              },
            },
          ],
          [
            {
              color: 'white',
              startOffsetSec: 0,
              durationSec: 0.042,
              attackSec: 0.001,
              peakGain: base * 0.3,
              filter: {
                type: 'bandpass',
                startHz: 3000,
                endHz: 1150,
                q: 2.4,
              },
            },
            {
              color: 'white',
              startOffsetSec: 0.068,
              durationSec: 0.042,
              attackSec: 0.001,
              peakGain: base * 0.32,
              filter: {
                type: 'bandpass',
                startHz: 3200,
                endHz: 1250,
                q: 2.4,
              },
            },
            {
              color: 'white',
              startOffsetSec: 0.136,
              durationSec: 0.052,
              attackSec: 0.001,
              peakGain: base * 0.36,
              filter: {
                type: 'bandpass',
                startHz: 3400,
                endHz: 1100,
                q: 2.2,
              },
            },
          ],
          slot,
        );
      }

      case 'shield_tether': {
        if (phase === 'telegraph') {
          // Resonant crystalline/metallic dual-oscillator phase lock sweep
          return this.renderVoice(
            [
              {
                shape: 'sine',
                startHz: 540,
                endHz: 1080,
                durationSec: 0.28,
                attackSec: 0.014,
                peakGain: base * 0.42,
              },
              {
                shape: 'triangle',
                startHz: 816,
                endHz: 1624,
                durationSec: 0.28,
                attackSec: 0.018,
                peakGain: base * 0.34,
                filter: {
                  type: 'bandpass',
                  startHz: 1200,
                  endHz: 2600,
                  q: 4.5,
                },
              },
            ],
            [],
            slot,
          );
        }
        // Crisp metallic-glass harmonic chord snap + brief steady fifth lock hum
        return this.renderVoice(
          [
            {
              shape: 'sine',
              startHz: 1760,
              endHz: 1568,
              startOffsetSec: 0,
              durationSec: 0.11,
              attackSec: 0.001,
              peakGain: base * 0.36,
            },
            {
              shape: 'triangle',
              startHz: 2637,
              endHz: 2349,
              startOffsetSec: 0,
              durationSec: 0.095,
              attackSec: 0.001,
              peakGain: base * 0.28,
              filter: {
                type: 'bandpass',
                startHz: 2900,
                endHz: 2200,
                q: 5.0,
              },
            },
            {
              shape: 'sine',
              startHz: 440,
              startOffsetSec: 0.02,
              durationSec: 0.3,
              attackSec: 0.012,
              sustainSec: 0.11,
              peakGain: base * 0.38,
            },
            {
              shape: 'triangle',
              startHz: 660,
              startOffsetSec: 0.02,
              durationSec: 0.3,
              attackSec: 0.014,
              sustainSec: 0.1,
              peakGain: base * 0.26,
              filter: {
                type: 'bandpass',
                startHz: 960,
                q: 3.4,
              },
            },
          ],
          [
            {
              color: 'white',
              startOffsetSec: 0,
              durationSec: 0.032,
              attackSec: 0.001,
              peakGain: base * 0.22,
              filter: {
                type: 'highpass',
                startHz: 4200,
                q: 2.4,
              },
            },
          ],
          slot,
        );
      }

      case 'charge_interrupt': {
        if (phase === 'telegraph') {
          // Hydraulic pressure vent + low iron groan
          return this.renderVoice(
            [
              {
                shape: 'sawtooth',
                startHz: 108,
                endHz: 76,
                durationSec: 0.3,
                attackSec: 0.022,
                sustainSec: 0.04,
                peakGain: base * 0.44,
                filter: {
                  type: 'lowpass',
                  startHz: 380,
                  midHz: 520,
                  midRatio: 0.45,
                  endHz: 210,
                  q: 2.8,
                },
              },
              {
                shape: 'triangle',
                startHz: 72,
                endHz: 54,
                durationSec: 0.28,
                attackSec: 0.018,
                peakGain: base * 0.4,
              },
            ],
            [
              {
                color: 'white',
                startOffsetSec: 0.01,
                durationSec: 0.26,
                attackSec: 0.006,
                peakGain: base * 0.42,
                filter: {
                  type: 'bandpass',
                  startHz: 2600,
                  endHz: 940,
                  q: 2.6,
                },
              },
            ],
            slot,
          );
        }
        // Impactful metallic hydraulic slam + descending 3-step clang stagger reward cue
        return this.renderVoice(
          [
            {
              shape: 'sine',
              startHz: 128,
              endHz: 38,
              startOffsetSec: 0,
              durationSec: 0.24,
              attackSec: 0.002,
              peakGain: base * 0.65,
            },
            {
              shape: 'square',
              startHz: 1120,
              endHz: 740,
              startOffsetSec: 0.012,
              durationSec: 0.15,
              attackSec: 0.001,
              peakGain: base * 0.26,
              filter: {
                type: 'bandpass',
                startHz: 1750,
                endHz: 980,
                q: 4.2,
              },
            },
            {
              shape: 'triangle',
              startHz: 840,
              endHz: 520,
              startOffsetSec: 0.095,
              durationSec: 0.16,
              attackSec: 0.001,
              peakGain: base * 0.3,
              filter: {
                type: 'bandpass',
                startHz: 1320,
                endHz: 720,
                q: 4.0,
              },
            },
            {
              shape: 'triangle',
              startHz: 590,
              endHz: 330,
              startOffsetSec: 0.185,
              durationSec: 0.18,
              attackSec: 0.001,
              peakGain: base * 0.26,
              filter: {
                type: 'highpass',
                startHz: 420,
                q: 2.2,
              },
            },
          ],
          [
            {
              color: 'pink',
              startOffsetSec: 0,
              durationSec: 0.16,
              attackSec: 0.002,
              peakGain: base * 0.4,
              filter: {
                type: 'lowpass',
                startHz: 740,
                endHz: 180,
                q: 1.4,
              },
            },
            {
              color: 'white',
              startOffsetSec: 0.02,
              durationSec: 0.14,
              attackSec: 0.003,
              peakGain: base * 0.24,
              filter: {
                type: 'bandpass',
                startHz: 2400,
                endHz: 860,
                q: 2.8,
              },
            },
          ],
          slot,
        );
      }

      case 'rule_override': {
        if (phase === 'telegraph') {
          // Ominous slow low-brass + sub-fifth warning swell (C2/G2 brass over G1 sub-fifth)
          return this.renderVoice(
            [
              {
                shape: 'sawtooth',
                startHz: 65.4,
                durationSec: 0.54,
                attackSec: 0.14,
                sustainSec: 0.1,
                peakGain: base * 0.28,
                filter: {
                  type: 'lowpass',
                  startHz: 150,
                  midHz: 420,
                  midRatio: 0.62,
                  endHz: 210,
                  q: 2.2,
                },
              },
              {
                shape: 'sawtooth',
                startHz: 66.1,
                durationSec: 0.54,
                attackSec: 0.14,
                sustainSec: 0.1,
                peakGain: base * 0.26,
                filter: {
                  type: 'lowpass',
                  startHz: 150,
                  midHz: 420,
                  midRatio: 0.62,
                  endHz: 210,
                  q: 2.2,
                },
              },
              {
                shape: 'triangle',
                startHz: 98.1,
                durationSec: 0.52,
                attackSec: 0.15,
                sustainSec: 0.08,
                peakGain: base * 0.24,
                filter: {
                  type: 'lowpass',
                  startHz: 220,
                  endHz: 520,
                  q: 1.8,
                },
              },
              {
                shape: 'sine',
                startHz: 49,
                durationSec: 0.54,
                attackSec: 0.12,
                sustainSec: 0.1,
                peakGain: base * 0.34,
              },
            ],
            [
              {
                color: 'pink',
                durationSec: 0.5,
                attackSec: 0.12,
                sustainSec: 0.08,
                peakGain: base * 0.22,
                filter: {
                  type: 'lowpass',
                  startHz: 160,
                  midHz: 320,
                  midRatio: 0.55,
                  endHz: 150,
                  q: 1.2,
                },
              },
            ],
            slot,
          );
        }
        // Solemn industrial anvil strike + dark low-brass power chord (ascending harmonic roots for Laws 1/2/3, safely gain-bounded)
        const lawScale = value === 2 ? 1.1225 : value === 3 ? 1.2599 : 1;
        return this.renderVoice(
          [
            {
              shape: 'sine',
              startHz: 98 * lawScale,
              endHz: 36 * lawScale,
              startOffsetSec: 0,
              durationSec: 0.34,
              attackSec: 0.002,
              peakGain: base * 0.4,
            },
            {
              shape: 'square',
              startHz: 1180 * lawScale,
              endHz: 1140 * lawScale,
              startOffsetSec: 0,
              durationSec: 0.38,
              attackSec: 0.001,
              peakGain: base * 0.18,
              filter: {
                type: 'bandpass',
                startHz: 1320 * lawScale,
                endHz: 1080 * lawScale,
                q: 6.5,
              },
            },
            {
              shape: 'triangle',
              startHz: 2840 * lawScale,
              endHz: 2720 * lawScale,
              startOffsetSec: 0,
              durationSec: 0.28,
              attackSec: 0.001,
              peakGain: base * 0.14,
              filter: {
                type: 'highpass',
                startHz: 1800,
                q: 3.0,
              },
            },
            {
              shape: 'sawtooth',
              startHz: 65.4 * lawScale,
              startOffsetSec: 0.018,
              durationSec: 0.62,
              attackSec: 0.035,
              sustainSec: 0.16,
              peakGain: base * 0.24,
              filter: {
                type: 'lowpass',
                startHz: 480 * lawScale,
                endHz: 170 * lawScale,
                q: 2.0,
              },
            },
            {
              shape: 'sawtooth',
              startHz: 98.1 * lawScale,
              startOffsetSec: 0.018,
              durationSec: 0.6,
              attackSec: 0.04,
              sustainSec: 0.14,
              peakGain: base * 0.2,
              filter: {
                type: 'lowpass',
                startHz: 560 * lawScale,
                endHz: 200 * lawScale,
                q: 1.9,
              },
            },
            {
              shape: 'triangle',
              startHz: 130.8 * lawScale,
              startOffsetSec: 0.022,
              durationSec: 0.56,
              attackSec: 0.045,
              sustainSec: 0.12,
              peakGain: base * 0.16,
              filter: {
                type: 'lowpass',
                startHz: 680 * lawScale,
                endHz: 240 * lawScale,
                q: 1.6,
              },
            },
          ],
          [
            {
              color: 'white',
              startOffsetSec: 0,
              durationSec: 0.055,
              attackSec: 0.001,
              peakGain: base * 0.22,
              filter: {
                type: 'bandpass',
                startHz: 3200,
                endHz: 1400,
                q: 3.0,
              },
            },
            {
              color: 'pink',
              startOffsetSec: 0.01,
              durationSec: 0.44,
              attackSec: 0.012,
              peakGain: base * 0.18,
              filter: {
                type: 'lowpass',
                startHz: 340,
                endHz: 120,
                q: 1.1,
              },
            },
          ],
          slot,
        );
      }

      case 'summon': {
        return this.renderVoice(
          [
            {
              shape: 'triangle',
              startHz: 520,
              endHz: 340,
              durationSec: 0.14,
              attackSec: 0.004,
              peakGain: base * 0.55,
            },
          ],
          [],
          slot,
        );
      }
    }
  }

  playTideChime(): boolean {
    if (!this.canSynthesize()) {
      return false;
    }

    const slot = this.prepareVoiceSlot('tide_chime', 0, 2, true);
    if (!slot) {
      return false;
    }

    const base = dbToGain(-9);
    return this.renderVoice(
      [
        {
          shape: 'sine',
          startHz: 440,
          durationSec: 0.38,
          attackSec: 0.01,
          peakGain: base * 0.7,
        },
        {
          shape: 'sine',
          startHz: 660,
          durationSec: 0.38,
          attackSec: 0.01,
          peakGain: base * 0.45,
        },
      ],
      [],
      slot,
    );
  }

  playUpgradeSelect(): boolean {
    if (!this.canSynthesize()) {
      return false;
    }

    const slot = this.prepareVoiceSlot('upgrade_select', 0, 2, true);
    if (!slot) {
      return false;
    }

    const base = dbToGain(-8);
    return this.renderVoice(
      [
        {
          shape: 'triangle',
          startHz: 520,
          endHz: 780,
          durationSec: 0.09,
          attackSec: 0.001,
          peakGain: base * 0.85,
        },
      ],
      [],
      slot,
    );
  }

  playThrottleChange(tier: number, prevTier?: number): boolean {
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

    return this.renderVoice(
      [
        // Crisp pitch-stepped industrial resonant body (48ms)
        {
          shape: 'triangle',
          startHz: baseHz,
          endHz,
          durationSec: 0.048,
          attackSec: 0.002,
          peakGain: 0.13,
        },
      ],
      [
        // Tactile high-passed steel ratchet click transient (22ms)
        {
          color: 'white',
          durationSec: 0.022,
          attackSec: 0.001,
          peakGain: 0.08,
          filter: {
            type: 'highpass',
            startHz: 2400 + clampedTier * 300,
            q: 1.5,
          },
        },
      ],
      slot,
    );
  }

  playRedlineEnter(): boolean {
    if (!this.canSynthesize()) {
      return false;
    }

    const slot = this.prepareVoiceSlot('redline_enter', REDLINE_ENTER_THROTTLE_MS, 2, true);
    if (!slot) {
      return false;
    }

    return this.renderVoice(
      [
        // Warm rising turbine hum fundamental (240Hz -> 440Hz triangle, 210ms, resonant lowpass swell)
        {
          shape: 'triangle',
          startHz: 240,
          endHz: 440,
          durationSec: 0.21,
          attackSec: 0.015,
          peakGain: 0.082,
          filter: {
            type: 'lowpass',
            startHz: 750,
            endHz: 2100,
            q: 2.0,
          },
        },
        // Exact fifth harmonic rising glide (360Hz -> 660Hz sine, 210ms)
        {
          shape: 'sine',
          startHz: 360,
          endHz: 660,
          durationSec: 0.21,
          attackSec: 0.02,
          peakGain: 0.056,
        },
      ],
      [],
      slot,
    );
  }

  playRedlineWarnPulse(heatRatio?: number): boolean {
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

    return this.renderVoice(
      [
        // Tight metallic tick 1: crisp rising thermal chirp (1180Hz -> 1420Hz scaled by urgency, 36ms)
        {
          shape: 'triangle',
          startHz: 1180 * pitchScale,
          endHz: 1420 * pitchScale,
          startOffsetSec: 0,
          durationSec: 0.036,
          attackSec: 0.002,
          peakGain: 0.052,
          filter: {
            type: 'bandpass',
            startHz: 1650 * pitchScale,
            q: 2.6,
          },
        },
        // Tight metallic tick 2 (+58ms -> +40ms): stepped-up imminent-overheat chirp (1360Hz -> 1680Hz scaled by urgency, 42ms)
        {
          shape: 'triangle',
          startHz: 1360 * pitchScale,
          endHz: 1680 * pitchScale,
          startOffsetSec: secondTickOffsetSec,
          durationSec: 0.042,
          attackSec: 0.002,
          peakGain: 0.062,
          filter: {
            type: 'bandpass',
            startHz: 1950 * pitchScale,
            q: 2.8,
          },
        },
      ],
      [],
      slot,
    );
  }

  playHeatVent(isKillVent = false): boolean {
    if (!this.canSynthesize()) {
      return false;
    }

    const slot = this.prepareVoiceSlot('heat_vent', HEAT_VENT_COOLDOWN_MS, 2, true);
    if (!slot) {
      return false;
    }

    if (isKillVent) {
      return this.renderVoice(
        [
          // Brighter metallic relief valve pop for kill-vent heat refund (32ms)
          {
            shape: 'triangle',
            startHz: 2480,
            endHz: 1480,
            durationSec: 0.032,
            attackSec: 0.001,
            peakGain: 0.026,
          },
        ],
        [
          // Brisk pneumatic steam-release hiss (bandpass 3600Hz -> 1650Hz, Q = 2.4, 88ms)
          {
            color: 'white',
            durationSec: 0.088,
            attackSec: 0.003,
            peakGain: 0.062,
            filter: {
              type: 'bandpass',
              startHz: 3600,
              endHz: 1650,
              q: 2.4,
            },
          },
        ],
        slot,
      );
    }

    return this.renderVoice(
      [
        // Subtle metallic relief valve tick for active [Space] barrel cooling (24ms)
        {
          shape: 'triangle',
          startHz: 1720,
          endHz: 1120,
          durationSec: 0.024,
          attackSec: 0.001,
          peakGain: 0.017,
        },
      ],
      [
        // Gentle pneumatic steam-release hiss (bandpass 2800Hz -> 1350Hz, Q = 2.0, 72ms)
        {
          color: 'white',
          durationSec: 0.072,
          attackSec: 0.004,
          peakGain: 0.048,
          filter: {
            type: 'bandpass',
            startHz: 2800,
            endHz: 1350,
            q: 2.0,
          },
        },
      ],
      slot,
    );
  }

  playOverheatLockedClick(): boolean {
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
    return this.renderVoice(
      [
        {
          shape: 'square',
          startHz: 240,
          endHz: 135,
          durationSec: 0.022,
          attackSec: 0.001,
          peakGain: 0.055,
          filter: {
            type: 'bandpass',
            startHz: 950,
            q: 2.2,
          },
        },
      ],
      [
        {
          color: 'white',
          durationSec: 0.028,
          attackSec: 0.001,
          peakGain: 0.042,
          filter: {
            type: 'bandpass',
            startHz: 2400,
            endHz: 1400,
            q: 3.0,
          },
        },
      ],
      slot,
    );
  }

  playOverheatMisfireClick(): boolean {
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

    return this.renderVoice(
      [
        // Hollow dry striker pin (triangle 340Hz -> 150Hz, 44ms)
        {
          shape: 'triangle',
          startHz: 340,
          endHz: 150,
          durationSec: 0.044,
          attackSec: 0.001,
          peakGain: 0.036,
        },
        // Dull jammed bolt thud (sine 145Hz -> 76Hz, 50ms)
        {
          shape: 'sine',
          startHz: 145,
          endHz: 76,
          durationSec: 0.05,
          attackSec: 0.002,
          peakGain: 0.028,
        },
      ],
      [
        // Crisp dry firing-pin click (white noise bandpass 2600Hz -> 1200Hz, Q = 3.2, 22ms)
        {
          color: 'white',
          durationSec: 0.022,
          attackSec: 0.001,
          peakGain: 0.042,
          filter: {
            type: 'bandpass',
            startHz: 2600,
            endHz: 1200,
            q: 3.2,
          },
        },
      ],
      slot,
    );
  }

  playSpitterAcidSpit(): boolean {
    if (!this.canSynthesize()) {
      return false;
    }

    const slot = this.prepareVoiceSlot('spitter_spit', SPITTER_SPIT_THROTTLE_MS, 2, true);
    if (!slot) {
      return false;
    }

    return this.renderVoice(
      [
        // Brief descending liquid-ember triangle chirp (580Hz -> 240Hz, 75ms)
        {
          shape: 'triangle',
          startHz: 580,
          endHz: 240,
          durationSec: 0.075,
          attackSec: 0.002,
          peakGain: 0.065,
        },
      ],
      [
        // Pressurized bandpass-filtered noise hiss (1400Hz -> 520Hz, Q = 2.4, 90ms)
        {
          color: 'white',
          durationSec: 0.09,
          attackSec: 0.002,
          peakGain: 0.095,
          filter: {
            type: 'bandpass',
            startHz: 1400,
            endHz: 520,
            q: 2.4,
          },
        },
      ],
      slot,
    );
  }

  playSplitterRupture(): boolean {
    if (!this.canSynthesize()) {
      return false;
    }

    const slot = this.prepareVoiceSlot('splitter_rupture', SPLITTER_RUPTURE_THROTTLE_MS, 2, true);
    if (!slot) {
      return false;
    }

    return this.renderVoice(
      [
        // Short low-mid carapace pop (240Hz -> 130Hz triangle, 55ms)
        {
          shape: 'triangle',
          startHz: 240,
          endHz: 130,
          durationSec: 0.055,
          attackSec: 0.002,
          peakGain: 0.085,
        },
      ],
      [
        // Crisp high-passed spore crackle burst (1900Hz, 70ms)
        {
          color: 'white',
          durationSec: 0.07,
          attackSec: 0.001,
          peakGain: 0.075,
          filter: {
            type: 'highpass',
            startHz: 1900,
            q: 1.4,
          },
        },
      ],
      slot,
    );
  }

  playHeatHexBolt(): boolean {
    if (!this.canSynthesize()) {
      return false;
    }

    const slot = this.prepareVoiceSlot('heat_hex_bolt', HEAT_HEX_BOLT_THROTTLE_MS, 2, true);
    if (!slot) {
      return false;
    }

    return this.renderVoice(
      [
        // Scorching thermal zap (sawtooth 560Hz -> 210Hz through resonant lowpass 1850Hz -> 540Hz, 145ms)
        {
          shape: 'sawtooth',
          startHz: 560,
          endHz: 210,
          durationSec: 0.145,
          attackSec: 0.002,
          peakGain: 0.14,
          filter: {
            type: 'lowpass',
            startHz: 1850,
            endHz: 540,
            q: 1.8,
          },
        },
      ],
      [
        // Scorching thermal plasma hiss (white noise bandpass 2800Hz -> 920Hz, Q = 2.4, 190ms)
        {
          color: 'white',
          durationSec: 0.19,
          attackSec: 0.003,
          peakGain: 0.16,
          filter: {
            type: 'bandpass',
            startHz: 2800,
            endHz: 920,
            q: 2.4,
          },
        },
        // Brief falling sear sizzle crackle (white noise highpass 3800Hz -> 2400Hz, +25ms, 75ms)
        {
          color: 'white',
          startOffsetSec: 0.025,
          durationSec: 0.075,
          attackSec: 0.001,
          peakGain: 0.09,
          filter: {
            type: 'highpass',
            startHz: 3800,
            endHz: 2400,
            q: 1.6,
          },
        },
      ],
      slot,
    );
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
    return this.renderVoice(
      [
        // Punchy low thermal detonation thump (sine 155Hz -> 42Hz, 220ms)
        {
          shape: 'sine',
          startHz: 155,
          endHz: 42,
          durationSec: 0.22,
          attackSec: 0.002,
          peakGain: base * 0.72,
        },
        // Crisp volatile snap crack (triangle 980Hz -> 240Hz, 70ms)
        {
          shape: 'triangle',
          startHz: 980,
          endHz: 240,
          durationSec: 0.07,
          attackSec: 0.001,
          peakGain: base * 0.42,
        },
      ],
      [
        // Volatile combustion burst (white noise bandpass 3200Hz -> 680Hz, Q = 1.8, 190ms)
        {
          color: 'white',
          durationSec: 0.19,
          attackSec: 0.002,
          peakGain: base * 0.56,
          filter: {
            type: 'bandpass',
            startHz: 3200,
            endHz: 680,
            q: 1.8,
          },
        },
      ],
      slot,
    );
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
    return this.renderVoice(
      [
        // Rising heavy metallic furnace growl (sawtooth 88Hz -> 168Hz, lowpass 420Hz -> 980Hz, 280ms)
        {
          shape: 'sawtooth',
          startHz: 88,
          endHz: 168,
          durationSec: 0.28,
          attackSec: 0.018,
          peakGain: base * 0.46,
          filter: {
            type: 'lowpass',
            startHz: 420,
            endHz: 980,
            q: 2.2,
          },
        },
        // Rising sub-sine pressure swell (sine 72Hz -> 118Hz, 240ms)
        {
          shape: 'sine',
          startHz: 72,
          endHz: 118,
          durationSec: 0.24,
          attackSec: 0.015,
          peakGain: base * 0.42,
        },
      ],
      [
        // Pressurized pink-noise furnace draft surge (bandpass 450Hz -> 1350Hz, Q = 1.9, 260ms)
        {
          color: 'pink',
          durationSec: 0.26,
          attackSec: 0.016,
          peakGain: base * 0.48,
          filter: {
            type: 'bandpass',
            startHz: 450,
            endHz: 1350,
            q: 1.9,
          },
        },
      ],
      slot,
    );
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
    return this.renderVoice(
      [
        // Crisp ascending metallic cyan harmonic ring (660Hz -> 980Hz triangle, 145ms)
        {
          shape: 'triangle',
          startHz: 660 * pitch,
          endHz: 980 * pitch,
          durationSec: 0.145,
          attackSec: 0.002,
          peakGain: 0.14,
          filter: {
            type: 'bandpass',
            startHz: 1150 * pitch,
            endHz: 1850 * pitch,
            q: 1.8,
          },
        },
        // Shimmering octave harmonic chime (1320Hz -> 1760Hz sine, +8ms, 130ms)
        {
          shape: 'sine',
          startHz: 1320 * pitch,
          endHz: 1760 * pitch,
          startOffsetSec: 0.008,
          durationSec: 0.13,
          attackSec: 0.002,
          peakGain: 0.11,
        },
      ],
      [
        // Short crisp filtered deflect surface ping (white noise bandpass 3200Hz -> 2200Hz, Q = 3.4, 55ms)
        {
          color: 'white',
          durationSec: 0.055,
          attackSec: 0.001,
          peakGain: 0.08,
          filter: {
            type: 'bandpass',
            startHz: 3200 * pitch,
            endHz: 2200 * pitch,
            q: 3.4,
          },
        },
      ],
      slot,
    );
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
    return this.renderVoice(
      [
        // Heavy dull obsidian-iron plate fundamental clang (280Hz -> 210Hz triangle, 115ms)
        {
          shape: 'triangle',
          startHz: 280 * pitch,
          endHz: 210 * pitch,
          durationSec: 0.115,
          attackSec: 0.001,
          peakGain: 0.17,
          filter: {
            type: 'lowpass',
            startHz: 1100 * pitch,
            endHz: 620 * pitch,
            q: 2.0,
          },
        },
        // Inharmonic metallic iron-plate bell overtone (590Hz -> 470Hz sine, 95ms)
        {
          shape: 'sine',
          startHz: 590 * pitch,
          endHz: 470 * pitch,
          durationSec: 0.095,
          attackSec: 0.001,
          peakGain: 0.12,
        },
      ],
      [
        // Tight bandpass metallic deflection transient (white noise 1400Hz -> 1050Hz, Q = 4.5, 55ms)
        {
          color: 'white',
          durationSec: 0.055,
          attackSec: 0.001,
          peakGain: 0.1,
          filter: {
            type: 'bandpass',
            startHz: 1400 * pitch,
            endHz: 1050 * pitch,
            q: 4.5,
          },
        },
      ],
      slot,
    );
  }

  playGuardrailBounce(side?: 'left' | 'right'): boolean {
    if (!this.canSynthesize()) {
      return false;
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

    return this.renderVoice(
      [
        // Crisp highway-steel ricochet fundamental ping (1180Hz -> 1620Hz triangle, 75ms)
        {
          shape: 'triangle',
          startHz: 1180 * pitch,
          endHz: 1620 * pitch,
          durationSec: 0.075,
          attackSec: 0.001,
          peakGain: 0.058,
          filter: {
            type: 'bandpass',
            startHz: 1650 * pitch,
            endHz: 2400 * pitch,
            q: 3.6,
          },
        },
        // Bright harmonic steel overtone shimmer (2360Hz -> 1840Hz sine, 62ms)
        {
          shape: 'sine',
          startHz: 2360 * pitch,
          endHz: 1840 * pitch,
          durationSec: 0.062,
          attackSec: 0.001,
          peakGain: 0.034,
        },
      ],
      [
        // Short crisp metallic rail graze transient (white noise bandpass 3600Hz -> 2500Hz, Q = 3.8, 36ms)
        {
          color: 'white',
          durationSec: 0.036,
          attackSec: 0.001,
          peakGain: 0.024,
          filter: {
            type: 'bandpass',
            startHz: 3600 * pitch,
            endHz: 2500 * pitch,
            q: 3.8,
          },
        },
      ],
      slot,
    );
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

    return this.renderVoice(
      [
        // Directional concussive sub-punch (sine 195Hz -> 46Hz, smoothly deepened by radius)
        {
          shape: 'sine',
          startHz: 195 * lowShift * pitch,
          endHz: 46 * lowShift * pitch,
          durationSec: 0.145 * durScale,
          attackSec: 0.001,
          peakGain: 0.165 * gainScale,
        },
        // Crisp directional shatter snap (sawtooth 860Hz -> 230Hz through bandpass)
        {
          shape: 'sawtooth',
          startHz: 860 * pitch,
          endHz: 230 * pitch,
          durationSec: 0.068 * durScale,
          attackSec: 0.001,
          peakGain: 0.092 * gainScale,
          filter: {
            type: 'bandpass',
            startHz: 1650 * pitch,
            endHz: 520 * pitch,
            q: 1.9,
          },
        },
      ],
      [
        // Crisp pressure crack & directional shrapnel burst (white noise bandpass)
        {
          color: 'white',
          durationSec: 0.125 * durScale,
          attackSec: 0.001,
          peakGain: 0.125 * gainScale,
          filter: {
            type: 'bandpass',
            startHz: (2800 - intensity * 500) * pitch,
            endHz: (640 - intensity * 140) * pitch,
            q: 1.5,
          },
        },
      ],
      slot,
    );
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

    return this.renderVoice(
      [
        // Immediate thermal primer ignition snap (triangle 1180..1340Hz -> 340Hz, 42ms)
        {
          shape: 'triangle',
          startHz: (1180 + chargeNorm * 160) * pitch,
          endHz: 340 * pitch,
          startOffsetSec: 0,
          durationSec: 0.042,
          attackSec: 0.001,
          peakGain: 0.115 * gainScale,
        },
        // Delayed (+14ms) deep thermite thump scaled by charge weight (sine)
        {
          shape: 'sine',
          startHz: 132 * weightDrop * pitch,
          endHz: 36 * weightDrop * pitch,
          startOffsetSec: 0.014,
          durationSec: 0.205 * durScale,
          attackSec: 0.002,
          peakGain: 0.195 * gainScale,
        },
      ],
      [
        // Delayed (+14ms) lowpass thermite combustion bloom (pink noise lowpass)
        {
          color: 'pink',
          startOffsetSec: 0.014,
          durationSec: 0.215 * durScale,
          attackSec: 0.003,
          peakGain: 0.145 * gainScale,
          filter: {
            type: 'lowpass',
            startHz: (1450 - chargeNorm * 280) * pitch,
            endHz: (240 - chargeNorm * 50) * pitch,
            q: 1.3 + chargeNorm * 0.5,
          },
        },
      ],
      slot,
    );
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
    const tones: ToneLayerSpec[] = [
      // Sharp high-voltage electric arc snap-zap (sawtooth 2450Hz -> 860Hz, 68ms)
      {
        shape: 'sawtooth',
        startHz: 2450 * pitch,
        endHz: 860 * pitch,
        durationSec: 0.068,
        attackSec: 0.001,
        peakGain: 0.105,
        filter: {
          type: 'bandpass',
          startHz: 3200 * pitch,
          endHz: 1450 * pitch,
          q: 2.6,
        },
      },
    ];
    if (viaPylon === true) {
      // Unmistakably distinct lower Tesla-transformer harmonic coil hum/ring (220Hz -> 330Hz, 135ms)
      tones.push({
        shape: 'triangle',
        startHz: 220 * pitch,
        endHz: 330 * pitch,
        startOffsetSec: 0.004,
        durationSec: 0.135,
        attackSec: 0.004,
        peakGain: 0.115,
        filter: {
          type: 'bandpass',
          startHz: 440 * pitch,
          endHz: 660 * pitch,
          q: 3.4,
        },
      });
    }

    return this.renderVoice(
      tones,
      [
        // Crisp high-voltage plasma arc crackle (white noise highpass 3800Hz -> 2200Hz, 55ms)
        {
          color: 'white',
          durationSec: 0.055,
          attackSec: 0.001,
          peakGain: 0.095,
          filter: {
            type: 'highpass',
            startHz: 3800 * pitch,
            endHz: 2200 * pitch,
            q: 1.8,
          },
        },
      ],
      slot,
    );
  }

  playShieldDischarge(shieldSpent?: number): boolean {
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

    return this.renderVoice(
      [
        // Capacitive electromagnetic discharge surge (ascending sawtooth through sweeping bandpass)
        {
          shape: 'sawtooth',
          startHz: (210 + scaleNorm * 50) * pitch,
          endHz: (640 + scaleNorm * 220) * pitch,
          durationSec: 0.165 * durScale,
          attackSec: 0.005,
          peakGain: 0.125 * gainScale,
          filter: {
            type: 'bandpass',
            startHz: 480 * pitch,
            endHz: (1950 + scaleNorm * 450) * pitch,
            q: 2.2,
          },
        },
        // Ascending harmonic chime shimmer (sine octave lift, +12ms)
        {
          shape: 'sine',
          startHz: (720 + scaleNorm * 140) * pitch,
          endHz: (1440 + scaleNorm * 320) * pitch,
          startOffsetSec: 0.012,
          durationSec: 0.175 * durScale,
          attackSec: 0.003,
          peakGain: 0.115 * gainScale,
        },
      ],
      [
        // Filtered capacitive release hiss (white noise bandpass 2400Hz -> 4200Hz)
        {
          color: 'white',
          startOffsetSec: 0.006,
          durationSec: 0.18 * durScale,
          attackSec: 0.004,
          peakGain: 0.095 * gainScale,
          filter: {
            type: 'bandpass',
            startHz: 2400 * pitch,
            endHz: 4200 * pitch,
            q: 2.1,
          },
        },
      ],
      slot,
    );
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
      return this.renderVoice(
        [
          {
            shape: 'sawtooth',
            startHz: 140 * pitch,
            endHz: 420 * pitch,
            durationSec: 0.24,
            attackSec: 0.014,
            peakGain: 0.13,
            filter: {
              type: 'bandpass',
              startHz: 320 * pitch,
              endHz: 1180 * pitch,
              q: 2.8,
            },
          },
          {
            shape: 'sine',
            startHz: 840 * pitch,
            endHz: 1680 * pitch,
            startOffsetSec: 0.03,
            durationSec: 0.2,
            attackSec: 0.008,
            peakGain: 0.105,
          },
        ],
        [
          {
            color: 'white',
            startOffsetSec: 0.015,
            durationSec: 0.21,
            attackSec: 0.01,
            peakGain: 0.085,
            filter: {
              type: 'highpass',
              startHz: 3400 * pitch,
              endHz: 5200 * pitch,
              q: 2.0,
            },
          },
        ],
        slot,
      );
    }

    // Shoulder autocannon / default mechanical deploy: steel clamp-lock thud + crisp dual-latch click
    return this.renderVoice(
      [
        {
          shape: 'triangle',
          startHz: 215 * pitch,
          endHz: 78 * pitch,
          startOffsetSec: 0,
          durationSec: 0.115,
          attackSec: 0.002,
          peakGain: 0.15,
          filter: {
            type: 'lowpass',
            startHz: 760 * pitch,
            endHz: 280 * pitch,
            q: 1.6,
          },
        },
        {
          shape: 'square',
          startHz: 1120 * pitch,
          endHz: 680 * pitch,
          startOffsetSec: 0.024,
          durationSec: 0.032,
          attackSec: 0.001,
          peakGain: 0.075,
          filter: {
            type: 'bandpass',
            startHz: 1650 * pitch,
            q: 3.0,
          },
        },
        {
          shape: 'square',
          startHz: 1480 * pitch,
          endHz: 940 * pitch,
          startOffsetSec: 0.062,
          durationSec: 0.038,
          attackSec: 0.001,
          peakGain: 0.08,
          filter: {
            type: 'bandpass',
            startHz: 2150 * pitch,
            q: 3.2,
          },
        },
      ],
      [
        {
          color: 'white',
          startOffsetSec: 0.024,
          durationSec: 0.045,
          attackSec: 0.001,
          peakGain: 0.065,
          filter: {
            type: 'bandpass',
            startHz: 2400 * pitch,
            endHz: 1350 * pitch,
            q: 2.8,
          },
        },
      ],
      slot,
    );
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
      return this.renderVoice(
        [
          {
            shape: 'sine',
            startHz: 1750 * pitch,
            endHz: 920 * pitch,
            durationSec: 0.042,
            attackSec: 0.001,
            peakGain: 0.046,
          },
        ],
        [
          {
            color: 'white',
            durationSec: 0.032,
            attackSec: 0.001,
            peakGain: 0.038,
            filter: {
              type: 'highpass',
              startHz: 3400 * pitch,
              q: 1.6,
            },
          },
        ],
        slot,
      );
    }

    // Quiet compact pneumatic/mechanical flank sentry pop (priority 1, <= 0.09 peak, <= 0.055s)
    return this.renderVoice(
      [
        {
          shape: 'triangle',
          startHz: 460 * pitch,
          endHz: 185 * pitch,
          durationSec: 0.048,
          attackSec: 0.001,
          peakGain: 0.052,
        },
      ],
      [
        {
          color: 'white',
          durationSec: 0.034,
          attackSec: 0.001,
          peakGain: 0.034,
          filter: {
            type: 'bandpass',
            startHz: 2200 * pitch,
            endHz: 1150 * pitch,
            q: 2.2,
          },
        },
      ],
      slot,
    );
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
    const t0 = this.batch2aTone0Scratch;
    t0.shape = 'triangle';
    t0.startHz = 340 * pitch;
    t0.endHz = 140 * pitch;
    t0.startOffsetSec = 0;
    t0.durationSec = 0.056 * durScale;
    t0.attackSec = 0.001;
    t0.sustainSec = 0;
    t0.peakGain = 0.125 * gainScale;
    t0.filter = undefined;

    // Crisp crystalline frost-shatter shimmer harmonic 1 (ascending sine 1850 -> 2650 Hz)
    const t1 = this.batch2aTone1Scratch;
    t1.shape = 'sine';
    t1.startHz = 1850 * pitch;
    t1.endHz = 2650 * pitch;
    t1.startOffsetSec = 0.01;
    t1.durationSec = 0.165 * durScale;
    t1.attackSec = 0.002;
    t1.sustainSec = 0;
    t1.peakGain = 0.085 * gainScale;
    t1.filter = undefined;

    // Crisp crystalline frost-shatter shimmer harmonic 2 (descending triangle 2900 -> 2150 Hz)
    const t2 = this.batch2aTone2Scratch;
    t2.shape = 'triangle';
    t2.startHz = 2900 * pitch;
    t2.endHz = 2150 * pitch;
    t2.startOffsetSec = 0.018;
    t2.durationSec = 0.145 * durScale;
    t2.attackSec = 0.002;
    t2.sustainSec = 0;
    t2.peakGain = 0.068 * gainScale;
    t2.filter = undefined;

    // Pressurized cryo-vent frost hiss (white bandpass sweep 4800 -> 1600 Hz, 191-239ms)
    const n0 = this.batch2aNoise0Scratch;
    n0.color = 'white';
    n0.startOffsetSec = 0.004;
    n0.durationSec = 0.217 * durScale;
    n0.attackSec = 0.004;
    n0.sustainSec = 0;
    n0.peakGain = 0.135 * gainScale;
    n0.filter.type = 'bandpass';
    n0.filter.startHz = 4800 * pitch;
    n0.filter.midHz = undefined;
    n0.filter.midRatio = undefined;
    n0.filter.endHz = 1600 * pitch;
    n0.filter.q = 1.8;

    return this.renderVoice(this.batch2aTones3Scratch, this.batch2aNoises1Scratch, slot);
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
    const n0 = this.batch2aNoise0Scratch;
    n0.color = 'pink';
    n0.startOffsetSec = 0;
    n0.durationSec = 0.032;
    n0.attackSec = 0.004;
    n0.sustainSec = 0;
    n0.peakGain = 0.066 * gainScale;
    n0.filter.type = 'bandpass';
    n0.filter.startHz = 380 * pitch;
    n0.filter.midHz = undefined;
    n0.filter.midRatio = undefined;
    n0.filter.endHz = 1250 * pitch;
    n0.filter.q = 1.5;

    // Stage 2a: deep concussive sub-boom (+26ms triangle 145 -> 38 Hz, 211-264ms)
    const t0 = this.batch2aTone0Scratch;
    t0.shape = 'triangle';
    t0.startHz = 145 * weightShift * pitch;
    t0.endHz = 38 * weightShift * pitch;
    t0.startOffsetSec = 0.026;
    t0.durationSec = 0.24 * durScale;
    t0.attackSec = 0.002;
    t0.sustainSec = 0;
    t0.peakGain = 0.192 * gainScale;
    t0.filter = undefined;

    // Stage 2b: thermobaric body growl (+26ms sawtooth lowpass 620 -> 140 Hz)
    const f1 = this.batch2aTone1FilterScratch;
    f1.type = 'lowpass';
    f1.startHz = 620 * pitch;
    f1.midHz = undefined;
    f1.midRatio = undefined;
    f1.endHz = 140 * pitch;
    f1.q = 1.4;

    const t1 = this.batch2aTone1Scratch;
    t1.shape = 'sawtooth';
    t1.startHz = 210 * weightShift * pitch;
    t1.endHz = 56 * weightShift * pitch;
    t1.startOffsetSec = 0.026;
    t1.durationSec = 0.195 * durScale;
    t1.attackSec = 0.002;
    t1.sustainSec = 0;
    t1.peakGain = 0.074 * gainScale;
    t1.filter = f1;

    // Stage 2c: heavy lowpass thermobaric blast roar (+26ms pink noise, 211-264ms)
    const n1 = this.batch2aNoise1Scratch;
    n1.color = 'pink';
    n1.startOffsetSec = 0.026;
    n1.durationSec = 0.24 * durScale;
    n1.attackSec = 0.003;
    n1.sustainSec = 0;
    n1.peakGain = 0.112 * gainScale;
    n1.filter.type = 'lowpass';
    n1.filter.startHz = (1150 - radNorm * 220) * pitch;
    n1.filter.midHz = undefined;
    n1.filter.midRatio = undefined;
    n1.filter.endHz = (185 - radNorm * 35) * pitch;
    n1.filter.q = 1.2;

    return this.renderVoice(this.batch2aTones2Scratch, this.batch2aNoises2Scratch, slot);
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
    const t0 = this.batch2aTone0Scratch;
    t0.shape = 'triangle';
    t0.startHz = 190 * weightShift * pitch;
    t0.endHz = 58 * weightShift * pitch;
    t0.startOffsetSec = 0;
    t0.durationSec = 0.175 * durScale;
    t0.attackSec = 0.001;
    t0.sustainSec = 0;
    t0.peakGain = 0.178 * gainScale;
    t0.filter = undefined;

    // Inharmonic metallic shield plate overtone (sine 540 -> 390 Hz)
    const t1 = this.batch2aTone1Scratch;
    t1.shape = 'sine';
    t1.startHz = 540 * pitch;
    t1.endHz = 390 * pitch;
    t1.startOffsetSec = 0;
    t1.durationSec = 0.145 * durScale;
    t1.attackSec = 0.001;
    t1.sustainSec = 0;
    t1.peakGain = 0.105 * gainScale;
    t1.filter = undefined;

    // Directional kinetic barrier pressure burst (white bandpass 1800 -> 520 Hz, 148-190ms)
    const n0 = this.batch2aNoise0Scratch;
    n0.color = 'white';
    n0.startOffsetSec = 0.002;
    n0.durationSec = 0.17 * durScale;
    n0.attackSec = 0.002;
    n0.sustainSec = 0;
    n0.peakGain = 0.125 * gainScale;
    n0.filter.type = 'bandpass';
    n0.filter.startHz = 1800 * pitch;
    n0.filter.midHz = undefined;
    n0.filter.midRatio = undefined;
    n0.filter.endHz = 520 * pitch;
    n0.filter.q = 1.6;

    return this.renderVoice(this.batch2aTones2Scratch, this.batch2aNoises1Scratch, slot);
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
    const t0 = this.batch2aTone0Scratch;
    t0.shape = 'triangle';
    t0.startHz = 1420 * pitch;
    t0.endHz = 1080 * pitch;
    t0.startOffsetSec = 0;
    t0.durationSec = 0.055;
    t0.attackSec = 0.001;
    t0.sustainSec = 0;
    t0.peakGain = 0.044;
    t0.filter = undefined;

    // Secondary taut chain ring (+18ms sine 2280 -> 1960 Hz, 65ms)
    const t1 = this.batch2aTone1Scratch;
    t1.shape = 'sine';
    t1.startHz = 2280 * pitch;
    t1.endHz = 1960 * pitch;
    t1.startOffsetSec = 0.018;
    t1.durationSec = 0.065;
    t1.attackSec = 0.001;
    t1.sustainSec = 0;
    t1.peakGain = 0.036;
    t1.filter = undefined;

    // Tight high-Q bandpass metallic scrape (white bandpass 3600 -> 2500 Hz, Q=4.0, 42ms)
    const n0 = this.batch2aNoise0Scratch;
    n0.color = 'white';
    n0.startOffsetSec = 0;
    n0.durationSec = 0.042;
    n0.attackSec = 0.001;
    n0.sustainSec = 0;
    n0.peakGain = 0.026;
    n0.filter.type = 'bandpass';
    n0.filter.startHz = 3600 * pitch;
    n0.filter.midHz = undefined;
    n0.filter.midRatio = undefined;
    n0.filter.endHz = 2500 * pitch;
    n0.filter.q = 4.0;

    return this.renderVoice(this.batch2aTones2Scratch, this.batch2aNoises1Scratch, slot);
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.isUnlocked = false;
    this.unlockAttemptToken += 1;

    for (let i = this.activeVoiceHandles.length - 1; i >= 0; i -= 1) {
      const handle = this.activeVoiceHandles[i];
      if (handle !== undefined) {
        handle.release(true);
      }
    }
    this.activeVoiceHandles.length = 0;
    this.preparedSlotScratch.preemptCandidate = null;
    this.lastPlayedMs.clear();

    const ctxToClose = this.ctx;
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
    const now = Number.isFinite(ctx.currentTime) && ctx.currentTime >= 0 ? ctx.currentTime : 0;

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
    } catch (err) {
      safeDisconnect(voiceBus);
      safeDisconnect(compressor);
      safeDisconnect(masterGain);
      throw err;
    }
  }

  private teardownGraphReferences(): void {
    this.ctx = null;
    this.voiceBus = null;
    this.compressor = null;
    this.masterGain = null;
    this.whiteNoiseBuffer = null;
    this.pinkNoiseBuffer = null;
  }

  private populateNoiseBuffers(
    whiteBuffer: AudioBufferLike,
    pinkBuffer: AudioBufferLike,
  ): void {
    let localState = (this.baseSeed ^ NOISE_BUFFER_SEED_SALT) >>> 0;
    const nextLocal = (): number => {
      const step = mulberry32Step(localState);
      localState = step.state;
      return step.value;
    };

    const whiteData = whiteBuffer.getChannelData(0);
    for (let i = 0; i < whiteData.length; i += 1) {
      whiteData[i] = nextLocal() * 2 - 1;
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
      const white = nextLocal() * 2 - 1;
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
    const target = this.effectiveMasterGain();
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
    return (
      !this.disposed &&
      this.isUnlocked &&
      this.ctx !== null &&
      this.voiceBus !== null &&
      this.ctx.state === 'running' &&
      !this.currentSettings.muted &&
      this.currentSettings.masterVolume > 0
    );
  }

  private getSafeCurrentTime(): number {
    const raw = this.ctx?.currentTime ?? 0;
    return Number.isFinite(raw) && raw >= 0 ? raw : 0;
  }

  private getMaxFreqHz(): number {
    const sr = this.ctx?.sampleRate ?? 44100;
    return Number.isFinite(sr) && sr >= 1000 ? sr * 0.45 : 20000;
  }

  private nextRandom(): number {
    const step = mulberry32Step(this.rngState);
    this.rngState = step.state;
    return step.value;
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

  private hasActiveVoiceHandle(handle: ActiveVoiceHandle): boolean {
    const handles = this.activeVoiceHandles;
    for (let i = 0; i < handles.length; i += 1) {
      if (handles[i] === handle) {
        return true;
      }
    }
    return false;
  }

  private removeActiveVoiceHandle(handle: ActiveVoiceHandle): boolean {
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

  private pruneExpiredVoices(nowSec: number): void {
    const handles = this.activeVoiceHandles;
    for (let i = handles.length - 1; i >= 0; i -= 1) {
      const handle = handles[i];
      if (handle !== undefined && nowSec >= handle.expiresAtSec) {
        handle.release(false);
      }
    }
  }

  private findPreemptionCandidate(priority: VoicePriority): ActiveVoiceHandle | null {
    let candidate: ActiveVoiceHandle | null = null;
    const handles = this.activeVoiceHandles;
    for (let i = 0; i < handles.length; i += 1) {
      const handle = handles[i];
      if (handle === undefined || handle.priority >= priority) {
        continue;
      }
      if (
        candidate === null ||
        handle.priority < candidate.priority ||
        (handle.priority === candidate.priority &&
          handle.startedAtSec < candidate.startedAtSec) ||
        (handle.priority === candidate.priority &&
          handle.startedAtSec === candidate.startedAtSec &&
          handle.expiresAtSec < candidate.expiresAtSec)
      ) {
        candidate = handle;
      }
    }
    return candidate;
  }

  private prepareVoiceSlot(
    throttleKey: string,
    throttleMs: number,
    priority: VoicePriority,
    singleVoice = false,
  ): PreparedVoiceSlot | null {
    const nowSec = this.getSafeCurrentTime();
    const nowMs = nowSec * 1000;
    if (throttleMs > 0) {
      const prevMs = this.lastPlayedMs.get(throttleKey);
      if (prevMs !== undefined && nowMs >= prevMs && nowMs - prevMs < throttleMs) {
        this.throttledCount += 1;
        return null;
      }
    }

    this.pruneExpiredVoices(nowSec);

    let preemptCandidate: ActiveVoiceHandle | null = null;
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
    return slot;
  }

  private scheduleADREnvelope(
    gainParam: AudioParamLike,
    startTime: number,
    peakGain: number,
    attackSec: number,
    totalDurationSec: number,
    sustainSec = 0,
  ): number {
    const safeStart = Number.isFinite(startTime) && startTime >= 0 ? startTime : 0;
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
    const safeStart = Number.isFinite(startTime) && startTime >= 0 ? startTime : 0;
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
    filter.type = spec.type;
    const safeQ = Number.isFinite(spec.q) && spec.q > 0 ? spec.q : 1.0;
    filter.Q.value = safeQ;
    filter.Q.setValueAtTime(safeQ, startTime);
    this.scheduleFreqParam(
      filter.frequency,
      startTime,
      durationSec,
      spec.startHz,
      spec.endHz,
      spec.midHz,
      spec.midRatio,
    );
  }

  private renderVoice(
    tones: readonly ToneLayerSpec[],
    noises: readonly NoiseLayerSpec[],
    slot: PreparedVoiceSlot,
  ): boolean {
    const ctx = this.ctx;
    const voiceBus = this.voiceBus;
    if (!ctx || !voiceBus) {
      this.preparedSlotScratch.preemptCandidate = null;
      return false;
    }

    const baseTime = slot.nowSec;
    const nodes: AudioNodeLike[] = [];
    const scheduledSources: ScheduledSourceEntry[] = [];

    try {
      for (const tone of tones) {
        const offset =
          tone.startOffsetSec !== undefined && Number.isFinite(tone.startOffsetSec)
            ? Math.max(0, tone.startOffsetSec)
            : 0;
        const startTime = baseTime + offset;
        const osc = ctx.createOscillator();
        osc.type = tone.shape;
        this.scheduleFreqParam(osc.frequency, startTime, tone.durationSec, tone.startHz, tone.endHz);

        const gainNode = ctx.createGain();
        nodes.push(gainNode);
        const endTime = this.scheduleADREnvelope(
          gainNode.gain,
          startTime,
          tone.peakGain,
          tone.attackSec,
          tone.durationSec,
          tone.sustainSec ?? 0,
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

        gainNode.connect(voiceBus);
        scheduledSources.push({
          kind: 'oscillator',
          source: osc,
          startTime,
          stopTime: endTime + STOP_PAD_SEC,
        });
      }

      for (const noise of noises) {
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
        source.buffer = buffer;
        source.loop = true;

        const filter = ctx.createBiquadFilter();
        nodes.push(filter);
        this.configureFilter(filter, noise.filter, startTime, noise.durationSec);

        const gainNode = ctx.createGain();
        nodes.push(gainNode);
        const endTime = this.scheduleADREnvelope(
          gainNode.gain,
          startTime,
          noise.peakGain,
          noise.attackSec,
          noise.durationSec,
          noise.sustainSec ?? 0,
        );

        source.connect(filter);
        filter.connect(gainNode);
        gainNode.connect(voiceBus);

        scheduledSources.push({
          kind: 'buffer',
          source,
          startTime,
          stopTime: endTime + STOP_PAD_SEC,
          bufferOffset: this.nextBufferOffset(buffer),
        });
      }

      return this.commitVoice(scheduledSources, nodes, slot);
    } catch {
      this.preparedSlotScratch.preemptCandidate = null;
      for (const entry of scheduledSources) {
        safeDisconnect(entry.source);
      }
      for (const node of nodes) {
        safeDisconnect(node);
      }
      return false;
    }
  }

  private commitVoice(
    scheduledSources: readonly ScheduledSourceEntry[],
    nodes: readonly AudioNodeLike[],
    slot: PreparedVoiceSlot,
  ): boolean {
    const preemptCandidate = slot.preemptCandidate;
    this.preparedSlotScratch.preemptCandidate = null;

    if (scheduledSources.length === 0) {
      for (const node of nodes) {
        safeDisconnect(node);
      }
      return false;
    }

    const startedSources: ScheduledSourceEntry[] = [];
    try {
      for (const entry of scheduledSources) {
        if (entry.kind === 'buffer') {
          entry.source.start(entry.startTime, entry.bufferOffset);
        } else {
          entry.source.start(entry.startTime);
        }
        startedSources.push(entry);
        entry.source.stop(entry.stopTime);
      }
    } catch {
      for (const entry of startedSources) {
        entry.source.onended = null;
        safeStop(entry.source);
        safeDisconnect(entry.source);
      }
      for (const entry of scheduledSources) {
        entry.source.onended = null;
        safeDisconnect(entry.source);
      }
      for (const node of nodes) {
        safeDisconnect(node);
      }
      return false;
    }

    if (preemptCandidate !== null && this.hasActiveVoiceHandle(preemptCandidate)) {
      preemptCandidate.release(true);
    }

    if (this.activeVoiceHandles.length >= this.maxVoices) {
      for (const entry of scheduledSources) {
        entry.source.onended = null;
        safeStop(entry.source);
        safeDisconnect(entry.source);
      }
      for (const node of nodes) {
        safeDisconnect(node);
      }
      this.throttledCount += 1;
      return false;
    }

    let maxStopTime = 0;
    for (const entry of scheduledSources) {
      if (entry.stopTime > maxStopTime) {
        maxStopTime = entry.stopTime;
      }
    }

    let released = false;
    let remainingSources = scheduledSources.length;

    const handle: ActiveVoiceHandle = {
      tag: slot.throttleKey,
      priority: slot.priority,
      startedAtSec: slot.nowSec,
      expiresAtSec: maxStopTime + VOICE_EXPIRY_MARGIN_SEC,
      release: (stopSources = false) => {
        if (released) {
          return;
        }
        released = true;
        this.removeActiveVoiceHandle(handle);
        for (const entry of scheduledSources) {
          entry.source.onended = null;
          if (stopSources) {
            safeStop(entry.source);
          }
          safeDisconnect(entry.source);
        }
        for (const node of nodes) {
          safeDisconnect(node);
        }
      },
    };

    this.activeVoiceHandles.push(handle);
    this.playedCount += 1;
    if (slot.throttleMs > 0) {
      this.lastPlayedMs.set(slot.throttleKey, slot.nowMs);
    }

    for (const entry of scheduledSources) {
      let sourceEnded = false;
      entry.source.onended = () => {
        if (sourceEnded || released) {
          return;
        }
        sourceEnded = true;
        entry.source.onended = null;
        safeDisconnect(entry.source);
        remainingSources -= 1;
        if (remainingSources <= 0) {
          handle.release(false);
        }
      };
    }

    return true;
  }
}
