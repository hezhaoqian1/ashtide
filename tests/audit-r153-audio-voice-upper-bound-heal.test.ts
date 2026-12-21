import { describe, expect, it } from 'vitest';
import {
  MAX_MUSIC_VOICES,
  MUSIC_VOICE_POOL_CAPACITY,
  ProceduralMusicEngine,
} from '../src/audio/musicEngine.ts';
import { MAX_VOICES, ProceduralSoundEngine } from '../src/audio/soundEngine.ts';
import type {
  AudioBufferLike,
  AudioBufferSourceNodeLike,
  AudioContextLike,
  AudioContextStateLike,
  AudioEndedHandler,
  AudioNodeLike,
  AudioParamLike,
  AudioToneShape,
  BiquadFilterNodeLike,
  DynamicsCompressorNodeLike,
  GainNodeLike,
  OscillatorNodeLike,
  StereoPannerNodeLike,
} from '../src/audio/types.ts';

const MUSIC_MAX_SAFE_AUDIO_TIME_SEC = 31_536_000;
const MUSIC_MAX_SAFE_VOICE_END_SEC = MUSIC_MAX_SAFE_AUDIO_TIME_SEC + 60;
const SOUND_MAX_SAFE_AUDIO_TIME_SEC = 1e9;
const SOUND_MAX_SAFE_SCHEDULE_TIME_SEC = SOUND_MAX_SAFE_AUDIO_TIME_SEC + 60;

class BoundsAuditAudioParam implements AudioParamLike {
  private _value: number;
  private readonly label: string;
  private readonly violations: string[];

  constructor(label: string, initial: number, violations: string[]) {
    this.label = label;
    this._value = initial;
    this.violations = violations;
  }

  get value(): number {
    return this._value;
  }

  set value(next: number) {
    if (!Number.isFinite(next)) {
      const msg = `${this.label}.value non-finite: ${String(next)}`;
      this.violations.push(msg);
      throw new RangeError(msg);
    }
    this._value = next;
  }

  setValueAtTime(v: number, t: number): void {
    if (!Number.isFinite(v) || !Number.isFinite(t) || t < 0) {
      const msg = `${this.label}.setValueAtTime invalid (${String(v)}, ${String(t)})`;
      this.violations.push(msg);
      throw new RangeError(msg);
    }
    this._value = v;
  }

  linearRampToValueAtTime(v: number, t: number): void {
    if (!Number.isFinite(v) || !Number.isFinite(t) || t < 0) {
      const msg = `${this.label}.linearRampToValueAtTime invalid (${String(v)}, ${String(t)})`;
      this.violations.push(msg);
      throw new RangeError(msg);
    }
    this._value = v;
  }

  exponentialRampToValueAtTime(v: number, t: number): void {
    if (!Number.isFinite(v) || v < 0.0001 || !Number.isFinite(t) || t < 0) {
      const msg = `${this.label}.exponentialRampToValueAtTime invalid (${String(v)}, ${String(t)})`;
      this.violations.push(msg);
      throw new RangeError(msg);
    }
    this._value = v;
  }

  cancelScheduledValues(t: number): void {
    if (!Number.isFinite(t) || t < 0) {
      const msg = `${this.label}.cancelScheduledValues invalid (${String(t)})`;
      this.violations.push(msg);
      throw new RangeError(msg);
    }
  }
}

class BoundsAuditNode implements AudioNodeLike {
  disconnectCount = 0;

  connect(destination: AudioNodeLike): AudioNodeLike {
    return destination;
  }

  disconnect(): void {
    this.disconnectCount += 1;
  }
}

class BoundsAuditGainNode extends BoundsAuditNode implements GainNodeLike {
  readonly gain: BoundsAuditAudioParam;

  constructor(label: string, violations: string[]) {
    super();
    this.gain = new BoundsAuditAudioParam(`${label}.gain`, 1, violations);
  }
}

class BoundsAuditFilterNode extends BoundsAuditNode implements BiquadFilterNodeLike {
  type: BiquadFilterType = 'lowpass';
  readonly frequency: BoundsAuditAudioParam;
  readonly Q: BoundsAuditAudioParam;

  constructor(label: string, violations: string[]) {
    super();
    this.frequency = new BoundsAuditAudioParam(`${label}.frequency`, 350, violations);
    this.Q = new BoundsAuditAudioParam(`${label}.Q`, 1, violations);
  }
}

class BoundsAuditPannerNode extends BoundsAuditNode implements StereoPannerNodeLike {
  readonly pan: BoundsAuditAudioParam;

  constructor(label: string, violations: string[]) {
    super();
    this.pan = new BoundsAuditAudioParam(`${label}.pan`, 0, violations);
  }
}

class BoundsAuditCompressorNode extends BoundsAuditNode implements DynamicsCompressorNodeLike {
  readonly threshold: BoundsAuditAudioParam;
  readonly knee: BoundsAuditAudioParam;
  readonly ratio: BoundsAuditAudioParam;
  readonly attack: BoundsAuditAudioParam;
  readonly release: BoundsAuditAudioParam;

  constructor(violations: string[]) {
    super();
    this.threshold = new BoundsAuditAudioParam('comp.threshold', -24, violations);
    this.knee = new BoundsAuditAudioParam('comp.knee', 30, violations);
    this.ratio = new BoundsAuditAudioParam('comp.ratio', 12, violations);
    this.attack = new BoundsAuditAudioParam('comp.attack', 0.003, violations);
    this.release = new BoundsAuditAudioParam('comp.release', 0.25, violations);
  }
}

class BoundsAuditBuffer implements AudioBufferLike {
  readonly length: number;
  readonly sampleRate: number;
  private readonly data: Float32Array;

  constructor(length: number, sampleRate: number) {
    this.length = length;
    this.sampleRate = sampleRate;
    this.data = new Float32Array(length);
  }

  getChannelData(): Float32Array {
    return this.data;
  }
}

interface BoundsAuditSource extends BoundsAuditNode {
  onended: AudioEndedHandler | null;
  startedAt: number | null;
  stoppedAt: number | null;
  stopCalls: number;
  immediateStopCalls: number;
}

class BoundsAuditOscillatorNode
  extends BoundsAuditNode
  implements OscillatorNodeLike, BoundsAuditSource
{
  type: OscillatorType = 'sine';
  readonly frequency: BoundsAuditAudioParam;
  onended: AudioEndedHandler | null = null;
  startedAt: number | null = null;
  stoppedAt: number | null = null;
  stopCalls = 0;
  immediateStopCalls = 0;
  private readonly label: string;
  private readonly violations: string[];

  constructor(label: string, violations: string[]) {
    super();
    this.label = label;
    this.violations = violations;
    this.frequency = new BoundsAuditAudioParam(`${label}.frequency`, 440, violations);
  }

  start(when = 0): void {
    if (!Number.isFinite(when) || when < 0) {
      const msg = `${this.label}.start invalid (${String(when)})`;
      this.violations.push(msg);
      throw new RangeError(msg);
    }
    this.startedAt = when;
  }

  stop(when?: number): void {
    this.stopCalls += 1;
    if (when === undefined) {
      this.immediateStopCalls += 1;
      return;
    }
    if (!Number.isFinite(when) || when < 0) {
      const msg = `${this.label}.stop invalid (${String(when)})`;
      this.violations.push(msg);
      throw new RangeError(msg);
    }
    this.stoppedAt = when;
  }
}

class BoundsAuditBufferSourceNode
  extends BoundsAuditNode
  implements AudioBufferSourceNodeLike, BoundsAuditSource
{
  buffer: AudioBufferLike | null = null;
  loop = false;
  onended: AudioEndedHandler | null = null;
  startedAt: number | null = null;
  stoppedAt: number | null = null;
  stopCalls = 0;
  immediateStopCalls = 0;
  private readonly label: string;
  private readonly violations: string[];

  constructor(label: string, violations: string[]) {
    super();
    this.label = label;
    this.violations = violations;
  }

  start(when = 0): void {
    if (!Number.isFinite(when) || when < 0) {
      const msg = `${this.label}.start invalid (${String(when)})`;
      this.violations.push(msg);
      throw new RangeError(msg);
    }
    this.startedAt = when;
  }

  stop(when?: number): void {
    this.stopCalls += 1;
    if (when === undefined) {
      this.immediateStopCalls += 1;
      return;
    }
    if (!Number.isFinite(when) || when < 0) {
      const msg = `${this.label}.stop invalid (${String(when)})`;
      this.violations.push(msg);
      throw new RangeError(msg);
    }
    this.stoppedAt = when;
  }
}

class BoundsAuditAudioContext implements AudioContextLike {
  state: AudioContextStateLike = 'running';
  currentTime = 0;
  readonly sampleRate = 48000;
  readonly destination = new BoundsAuditNode();
  readonly violations: string[] = [];
  readonly oscillators: BoundsAuditOscillatorNode[] = [];
  readonly bufferSources: BoundsAuditBufferSourceNode[] = [];
  readonly gains: BoundsAuditGainNode[] = [];

  resume(): Promise<void> {
    if (this.state !== 'closed') {
      this.state = 'running';
    }
    return Promise.resolve();
  }

  close(): Promise<void> {
    this.state = 'closed';
    return Promise.resolve();
  }

  createOscillator(): OscillatorNodeLike {
    const osc = new BoundsAuditOscillatorNode(`osc#${this.oscillators.length}`, this.violations);
    this.oscillators.push(osc);
    return osc;
  }

  createGain(): GainNodeLike {
    const gain = new BoundsAuditGainNode(`gain#${this.gains.length}`, this.violations);
    this.gains.push(gain);
    return gain;
  }

  createBiquadFilter(): BiquadFilterNodeLike {
    return new BoundsAuditFilterNode('filter', this.violations);
  }

  createDynamicsCompressor(): DynamicsCompressorNodeLike {
    return new BoundsAuditCompressorNode(this.violations);
  }

  createBuffer(_channels: number, length: number, sampleRate: number): AudioBufferLike {
    return new BoundsAuditBuffer(length, sampleRate);
  }

  createBufferSource(): AudioBufferSourceNodeLike {
    const src = new BoundsAuditBufferSourceNode(
      `buf#${this.bufferSources.length}`,
      this.violations,
    );
    this.bufferSources.push(src);
    return src;
  }

  createStereoPanner(): StereoPannerNodeLike {
    return new BoundsAuditPannerNode('panner', this.violations);
  }
}

interface InternalMusicVoice {
  source: BoundsAuditSource | null;
  filter: BiquadFilterNodeLike | null;
  gain: BoundsAuditGainNode | null;
  panner: StereoPannerNodeLike | null;
  priority: 1 | 2 | 3 | 4;
  startedAtSec: number;
  endTimeSec: number;
  expiresAtSec: number;
  released: boolean;
  fading: boolean;
  inUse: boolean;
}

interface InternalMusicEngineView {
  readonly activeVoices: InternalMusicVoice[];
  readonly fadingVoices: InternalMusicVoice[];
  readonly freeVoiceCount: number;
  spawnToneVoice(
    shape: AudioToneShape,
    startHz: number,
    endHz: number | undefined,
    startTime: number,
    durationSec: number,
    attackSec: number,
    sustainSec: number,
    peakGain: number,
    priority: 1 | 2 | 3 | 4,
    pan?: number,
  ): void;
  fadeOutVoice(voice: InternalMusicVoice, fadeNowSec: number): void;
  pruneExpiredVoices(nowSec: number): void;
  stopAllVoicesWithFade(nowSec: number): void;
}

interface InternalSoundSourceSlot {
  source: BoundsAuditSource | null;
}

interface InternalSoundHandle {
  priority: 1 | 2 | 3 | 4;
  category: number;
  tag: string;
  startedAtSec: number;
  expiresAtSec: number;
  fadeStartedAtSec: number;
  inUse: boolean;
  released: boolean;
  fadingOut: boolean;
  scheduledCount: number;
  readonly scheduledSources: InternalSoundSourceSlot[];
}

interface InternalSoundEngineView {
  readonly maxVoices: number;
  readonly activeVoiceHandles: InternalSoundHandle[];
  readonly fadingVoiceHandles: InternalSoundHandle[];
  readonly voiceRecordPool: InternalSoundHandle[];
  readonly freeVoiceCount: number;
  pruneExpiredVoices(nowSec: number): void;
  fadeOutVoiceRecord(record: InternalSoundHandle, nowSec: number): void;
  findOldestFadingVoiceHandle(): InternalSoundHandle | null;
  betPre(handle: InternalSoundHandle, current: InternalSoundHandle | null): boolean;
  findPre(priority: 1 | 2 | 3 | 4): InternalSoundHandle | null;
}

function createMusicHarness(startTimeSec = 5.0) {
  const ctx = new BoundsAuditAudioContext();
  ctx.currentTime = startTimeSec;
  const masterGain = ctx.createGain();
  const whiteBuf = ctx.createBuffer(1, 4800, 48000);
  const pinkBuf = ctx.createBuffer(1, 4800, 48000);
  const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });
  expect(engine.attachGraphIfNeeded(ctx, masterGain, whiteBuf, pinkBuf, startTimeSec)).toBe(true);
  const internal = engine as unknown as InternalMusicEngineView;
  return { ctx, engine, internal };
}

function createSoundHarness(startTimeSec = 5.0, maxVoices = MAX_VOICES) {
  const ctx = new BoundsAuditAudioContext();
  ctx.currentTime = startTimeSec;
  const engine = new ProceduralSoundEngine({
    contextFactory: () => ctx as unknown as AudioContext,
    maxVoices,
    seed: 0x15304,
  });
  engine.unlock();
  const internal = engine as unknown as InternalSoundEngineView;
  return { ctx, engine, internal };
}

function assertMusicPoolAccounting(internal: InternalMusicEngineView): void {
  expect(
    internal.activeVoices.length + internal.fadingVoices.length + internal.freeVoiceCount,
  ).toBe(MUSIC_VOICE_POOL_CAPACITY);
}

function assertSoundPoolAccounting(internal: InternalSoundEngineView): void {
  expect(
    internal.activeVoiceHandles.length +
      internal.fadingVoiceHandles.length +
      internal.freeVoiceCount,
  ).toBe(internal.voiceRecordPool.length);
}

describe('R153-4 [P2] Finite upper-ceiling bounds on audio voice poison predicates', () => {
  describe('ProceduralMusicEngine', () => {
    const musicUpperBoundCases: ReadonlyArray<{
      readonly label: string;
      readonly poison: (v: InternalMusicVoice) => void;
    }> = [
      {
        label: 'expiresAtSec=MAX_SAFE_MUSIC_VOICE_END_SEC+1',
        poison: (v) => {
          v.expiresAtSec = MUSIC_MAX_SAFE_VOICE_END_SEC + 1;
        },
      },
      {
        label: 'expiresAtSec=1e20',
        poison: (v) => {
          v.expiresAtSec = 1e20;
        },
      },
      {
        label: 'expiresAtSec=1e308',
        poison: (v) => {
          v.expiresAtSec = 1e308;
        },
      },
      {
        label: 'endTimeSec=MAX_SAFE_MUSIC_VOICE_END_SEC+1',
        poison: (v) => {
          v.endTimeSec = MUSIC_MAX_SAFE_VOICE_END_SEC + 1;
        },
      },
      {
        label: 'endTimeSec=1e20',
        poison: (v) => {
          v.endTimeSec = 1e20;
        },
      },
      {
        label: 'endTimeSec=1e308',
        poison: (v) => {
          v.endTimeSec = 1e308;
        },
      },
      {
        label: 'startedAtSec=MAX_SAFE_AUDIO_TIME_SEC+1 (ordered within end/exp ceiling)',
        poison: (v) => {
          v.startedAtSec = MUSIC_MAX_SAFE_AUDIO_TIME_SEC + 1;
          v.endTimeSec = MUSIC_MAX_SAFE_AUDIO_TIME_SEC + 2;
          v.expiresAtSec = MUSIC_MAX_SAFE_AUDIO_TIME_SEC + 2;
        },
      },
      {
        label: 'startedAtSec=1e20',
        poison: (v) => {
          v.startedAtSec = 1e20;
          v.endTimeSec = 1e20;
          v.expiresAtSec = 1e20;
        },
      },
      {
        label: 'startedAtSec=1e308',
        poison: (v) => {
          v.startedAtSec = 1e308;
          v.endTimeSec = 1e308;
          v.expiresAtSec = 1e308;
        },
      },
    ];

    it('immediately prunes active priority-4 voices with finite unreachable upper-bound timestamps while preserving healthy voices', () => {
      for (let i = 0; i < musicUpperBoundCases.length; i += 1) {
        const testCase = musicUpperBoundCases[i]!;

        // (a) Normal finite pruneExpiredVoices(5.1)
        {
          const { ctx, engine, internal } = createMusicHarness(5.0);
          internal.spawnToneVoice('triangle', 220, undefined, 5.0, 1.0, 0.01, 0.1, 0.05, 2);
          const healthyVoice = internal.activeVoices[0]!;
          const healthySrc = healthyVoice.source!;

          internal.spawnToneVoice('sawtooth', 440, undefined, 5.0, 1.0, 0.01, 0.1, 0.05, 4);
          const poisonedVoice = internal.activeVoices[1]!;
          const poisonedSrc = poisonedVoice.source!;
          testCase.poison(poisonedVoice);

          ctx.currentTime = 5.1;
          internal.pruneExpiredVoices(5.1);

          expect(internal.activeVoices, `${testCase.label} prune(5.1)`).toEqual([healthyVoice]);
          expect(internal.fadingVoices.length, `${testCase.label} prune(5.1) fading`).toBe(0);
          expect(poisonedVoice.inUse, `${testCase.label} prune(5.1) inUse`).toBe(false);
          expect(poisonedSrc.immediateStopCalls, `${testCase.label} prune(5.1) stop`).toBeGreaterThanOrEqual(1);
          expect(poisonedSrc.disconnectCount, `${testCase.label} prune(5.1) disconnect`).toBeGreaterThanOrEqual(1);
          expect(healthySrc.immediateStopCalls, `${testCase.label} prune(5.1) healthy stop`).toBe(0);
          expect(healthySrc.disconnectCount, `${testCase.label} prune(5.1) healthy disconnect`).toBe(0);
          assertMusicPoolAccounting(internal);
          expect(ctx.violations, `${testCase.label} prune(5.1)`).toEqual([]);
          engine.dispose();
        }

        // (b) Non-finite nowSec pruneExpiredVoices(NaN) + fadeOutVoice immediate release
        {
          const { ctx, engine, internal } = createMusicHarness(5.0);
          internal.spawnToneVoice('triangle', 220, undefined, 5.0, 1.0, 0.01, 0.1, 0.05, 2);
          const healthyVoice = internal.activeVoices[0]!;

          internal.spawnToneVoice('sawtooth', 440, undefined, 5.0, 1.0, 0.01, 0.1, 0.05, 4);
          const poisonedPrune = internal.activeVoices[1]!;
          testCase.poison(poisonedPrune);

          internal.pruneExpiredVoices(Number.NaN);
          expect(internal.activeVoices, `${testCase.label} prune(NaN)`).toEqual([healthyVoice]);
          expect(poisonedPrune.inUse, `${testCase.label} prune(NaN) inUse`).toBe(false);

          internal.spawnToneVoice('sawtooth', 520, undefined, 5.0, 1.0, 0.01, 0.1, 0.05, 4);
          const poisonedFade = internal.activeVoices[1]!;
          const poisonedFadeSrc = poisonedFade.source!;
          testCase.poison(poisonedFade);

          internal.fadeOutVoice(poisonedFade, 5.1);
          expect(internal.activeVoices, `${testCase.label} fadeOut active`).toEqual([healthyVoice]);
          expect(internal.fadingVoices.length, `${testCase.label} fadeOut fading`).toBe(0);
          expect(poisonedFade.inUse, `${testCase.label} fadeOut inUse`).toBe(false);
          expect(poisonedFadeSrc.immediateStopCalls, `${testCase.label} fadeOut stop`).toBeGreaterThanOrEqual(1);
          assertMusicPoolAccounting(internal);
          expect(ctx.violations, `${testCase.label} fadeOut`).toEqual([]);
          engine.dispose();
        }
      }
    });

    it('immediately finalizes fading priority-4 voices with finite unreachable upper-bound timestamps while preserving healthy fading voices', () => {
      for (let i = 0; i < musicUpperBoundCases.length; i += 1) {
        const testCase = musicUpperBoundCases[i]!;
        const { ctx, engine, internal } = createMusicHarness(5.0);

        internal.spawnToneVoice('triangle', 220, undefined, 5.0, 1.0, 0.01, 0.1, 0.05, 2);
        internal.spawnToneVoice('sawtooth', 440, undefined, 5.0, 1.0, 0.01, 0.1, 0.05, 4);
        const healthyFading = internal.activeVoices[0]!;
        const poisonedFading = internal.activeVoices[1]!;
        const healthySrc = healthyFading.source!;
        const poisonedSrc = poisonedFading.source!;

        internal.fadeOutVoice(healthyFading, 5.02);
        internal.fadeOutVoice(poisonedFading, 5.02);
        expect(internal.fadingVoices.length, testCase.label).toBe(2);

        testCase.poison(poisonedFading);
        ctx.currentTime = 5.025;
        internal.pruneExpiredVoices(5.025);

        expect(internal.fadingVoices, testCase.label).toEqual([healthyFading]);
        expect(poisonedFading.inUse, testCase.label).toBe(false);
        expect(poisonedSrc.immediateStopCalls, testCase.label).toBeGreaterThanOrEqual(1);
        expect(poisonedSrc.disconnectCount, testCase.label).toBeGreaterThanOrEqual(1);
        expect(healthySrc.disconnectCount, testCase.label).toBe(0);
        assertMusicPoolAccounting(internal);
        expect(ctx.violations, testCase.label).toEqual([]);
        engine.dispose();
      }
    });

    it('evicts upper-bound-poisoned priority-4 active and fading voices first via isBetterActiveMusicVictim and isEarlierMusicExpiry and recovers from full saturation', () => {
      const preemptionCases: ReadonlyArray<{
        readonly label: string;
        readonly poison: (v: InternalMusicVoice) => void;
      }> = [
        {
          label: 'expiresAtSec=MAX_SAFE_MUSIC_VOICE_END_SEC+1',
          poison: (v) => {
            v.expiresAtSec = MUSIC_MAX_SAFE_VOICE_END_SEC + 1;
          },
        },
        {
          label: 'endTimeSec=1e20',
          poison: (v) => {
            v.endTimeSec = 1e20;
          },
        },
        {
          label: 'expiresAtSec=1e308',
          poison: (v) => {
            v.expiresAtSec = 1e308;
          },
        },
        {
          label: 'startedAtSec=MAX_SAFE_AUDIO_TIME_SEC+1',
          poison: (v) => {
            v.startedAtSec = MUSIC_MAX_SAFE_AUDIO_TIME_SEC + 1;
            v.endTimeSec = MUSIC_MAX_SAFE_AUDIO_TIME_SEC + 2;
            v.expiresAtSec = MUSIC_MAX_SAFE_AUDIO_TIME_SEC + 2;
          },
        },
      ];

      for (let c = 0; c < preemptionCases.length; c += 1) {
        const testCase = preemptionCases[c]!;

        // (a) Full activeVoices: incoming priority-1 MUST evict poisoned priority-4 at tail, NOT healthyFirst
        {
          const { ctx, engine, internal } = createMusicHarness(5.0);
          for (let i = 0; i < MAX_MUSIC_VOICES; i += 1) {
            internal.spawnToneVoice(
              'triangle',
              200 + i * 20,
              undefined,
              5.0,
              1.0,
              0.01,
              0.1,
              0.05,
              i === MAX_MUSIC_VOICES - 1 ? 4 : 1,
            );
          }
          const healthyFirst = internal.activeVoices[0]!;
          const poisonedLast = internal.activeVoices[MAX_MUSIC_VOICES - 1]!;
          const poisonedSrc = poisonedLast.source!;
          testCase.poison(poisonedLast);

          internal.spawnToneVoice('sine', 660, undefined, 5.05, 0.5, 0.01, 0.1, 0.05, 1);

          expect(internal.activeVoices.length, `${testCase.label} active len`).toBe(MAX_MUSIC_VOICES);
          expect(internal.activeVoices.includes(healthyFirst), `${testCase.label} keeps healthyFirst`).toBe(true);
          expect(internal.activeVoices.includes(poisonedLast), `${testCase.label} evicts poisonedLast`).toBe(false);
          expect(internal.fadingVoices.includes(poisonedLast), `${testCase.label} not fading`).toBe(false);
          expect(poisonedSrc.immediateStopCalls, `${testCase.label} stop`).toBeGreaterThanOrEqual(1);
          assertMusicPoolAccounting(internal);
          expect(ctx.violations, testCase.label).toEqual([]);
          engine.dispose();
        }

        // (b) Full fadingVoices: isEarlierMusicExpiry MUST evict poisoned priority-4 at tail over healthyOldest
        {
          const { ctx, engine, internal } = createMusicHarness(5.0);
          const maxFading = MAX_MUSIC_VOICES * 4;
          for (let i = 0; i < maxFading; i += 1) {
            internal.spawnToneVoice(
              'triangle',
              200 + i * 5,
              undefined,
              5.0,
              1.0,
              0.01,
              0.1,
              0.05,
              i === maxFading - 1 ? 4 : 1,
            );
            const v = internal.activeVoices[0]!;
            internal.fadeOutVoice(v, 5.01 + i * 0.0001);
          }
          expect(internal.fadingVoices.length, testCase.label).toBe(maxFading);
          const healthyOldest = internal.fadingVoices[0]!;
          const poisonedNewest = internal.fadingVoices[maxFading - 1]!;
          const poisonedSrc = poisonedNewest.source!;
          testCase.poison(poisonedNewest);

          internal.spawnToneVoice('sine', 700, undefined, 5.02, 1.0, 0.01, 0.1, 0.05, 2);
          const extra = internal.activeVoices[0]!;
          internal.fadeOutVoice(extra, 5.02);

          expect(internal.fadingVoices.length, `${testCase.label} fading len`).toBe(maxFading);
          expect(internal.fadingVoices.includes(healthyOldest), `${testCase.label} keeps healthyOldest`).toBe(true);
          expect(internal.fadingVoices.includes(poisonedNewest), `${testCase.label} evicts poisonedNewest`).toBe(false);
          expect(poisonedNewest.inUse, `${testCase.label} inUse`).toBe(false);
          expect(poisonedSrc.immediateStopCalls, `${testCase.label} stop`).toBeGreaterThanOrEqual(1);
          assertMusicPoolAccounting(internal);
          expect(ctx.violations, testCase.label).toEqual([]);
          engine.dispose();
        }
      }

      // (c) Full saturation by finite unreachable 1e20 / 1e308 / ceiling+1 voices recovers on getTelemetry()
      {
        const { ctx, engine, internal } = createMusicHarness(5.0);
        for (let i = 0; i < MAX_MUSIC_VOICES; i += 1) {
          internal.spawnToneVoice('triangle', 220 + i * 10, undefined, 5.0, 1.0, 0.01, 0.1, 0.05, 4);
          const v = internal.activeVoices[i]!;
          if (i % 3 === 0) {
            v.expiresAtSec = 1e20;
          } else if (i % 3 === 1) {
            v.expiresAtSec = 1e308;
          } else {
            v.endTimeSec = MUSIC_MAX_SAFE_VOICE_END_SEC + 1;
          }
        }
        ctx.currentTime = 100.0;
        expect(engine.getTelemetry().activeMusicVoices).toBe(0);
        expect(internal.fadingVoices.length).toBe(0);
        expect(internal.freeVoiceCount).toBe(MUSIC_VOICE_POOL_CAPACITY);
        expect(ctx.violations).toEqual([]);
        engine.dispose();
      }
    });

    it('preserves valid near-ceiling voices (31_536_000 -> 31_536_000 + 1 and exact +60 ceiling) untouched across prune and eviction ordering', () => {
      // (a) Active near-ceiling voices stay intact under pruneExpiredVoices(31_536_000) and pruneExpiredVoices(NaN)
      {
        const { ctx, engine, internal } = createMusicHarness(5.0);
        internal.spawnToneVoice('triangle', 220, undefined, 5.0, 1.0, 0.01, 0.1, 0.05, 4);
        internal.spawnToneVoice('sawtooth', 330, undefined, 5.0, 1.0, 0.01, 0.1, 0.05, 4);

        const nearCeiling = internal.activeVoices[0]!;
        const nearCeilingSrc = nearCeiling.source!;
        nearCeiling.startedAtSec = MUSIC_MAX_SAFE_AUDIO_TIME_SEC;
        nearCeiling.endTimeSec = MUSIC_MAX_SAFE_AUDIO_TIME_SEC + 1;
        nearCeiling.expiresAtSec = MUSIC_MAX_SAFE_AUDIO_TIME_SEC + 1;

        const exactCeiling = internal.activeVoices[1]!;
        const exactCeilingSrc = exactCeiling.source!;
        exactCeiling.startedAtSec = MUSIC_MAX_SAFE_AUDIO_TIME_SEC;
        exactCeiling.endTimeSec = MUSIC_MAX_SAFE_VOICE_END_SEC;
        exactCeiling.expiresAtSec = MUSIC_MAX_SAFE_VOICE_END_SEC;

        ctx.currentTime = MUSIC_MAX_SAFE_AUDIO_TIME_SEC;
        internal.pruneExpiredVoices(MUSIC_MAX_SAFE_AUDIO_TIME_SEC);
        internal.pruneExpiredVoices(Number.NaN);

        expect(internal.activeVoices).toEqual([nearCeiling, exactCeiling]);
        expect(nearCeiling.inUse).toBe(true);
        expect(exactCeiling.inUse).toBe(true);
        expect(nearCeilingSrc.immediateStopCalls).toBe(0);
        expect(nearCeilingSrc.disconnectCount).toBe(0);
        expect(exactCeilingSrc.immediateStopCalls).toBe(0);
        expect(exactCeilingSrc.disconnectCount).toBe(0);
        assertMusicPoolAccounting(internal);

        // One second past MAX_SAFE_MUSIC_VOICE_END_SEC IS poisoned and immediately evicted
        exactCeiling.expiresAtSec = MUSIC_MAX_SAFE_VOICE_END_SEC + 1;
        internal.pruneExpiredVoices(MUSIC_MAX_SAFE_AUDIO_TIME_SEC);
        expect(internal.activeVoices).toEqual([nearCeiling]);
        expect(exactCeiling.inUse).toBe(false);
        expect(exactCeilingSrc.immediateStopCalls).toBeGreaterThanOrEqual(1);
        assertMusicPoolAccounting(internal);
        expect(ctx.violations).toEqual([]);
        engine.dispose();
      }

      // (b) Fading near-ceiling voice (31_536_000 -> 31_536_001) stays intact and is NOT misclassified as poisoned in pushFadingVoice
      {
        const { ctx, engine, internal } = createMusicHarness(5.0);
        const maxFading = MAX_MUSIC_VOICES * 4;
        for (let i = 0; i < maxFading; i += 1) {
          internal.spawnToneVoice('triangle', 200 + i * 5, undefined, 5.0, 1.0, 0.01, 0.1, 0.05, 4);
          const v = internal.activeVoices[0]!;
          internal.fadeOutVoice(v, 5.01 + i * 0.0001);
        }
        const earlierHealthy = internal.fadingVoices[0]!;
        const validNearCeiling = internal.fadingVoices[maxFading - 1]!;
        const validNearCeilingSrc = validNearCeiling.source!;
        validNearCeiling.startedAtSec = MUSIC_MAX_SAFE_AUDIO_TIME_SEC;
        validNearCeiling.endTimeSec = MUSIC_MAX_SAFE_AUDIO_TIME_SEC + 1;
        validNearCeiling.expiresAtSec = MUSIC_MAX_SAFE_AUDIO_TIME_SEC + 1;

        internal.pruneExpiredVoices(Number.NaN);
        expect(internal.fadingVoices.includes(validNearCeiling)).toBe(true);
        expect(validNearCeilingSrc.immediateStopCalls).toBe(0);

        // Pushing another fading voice must evict earlierHealthy (expiresAtSec ~ 5.038), NOT validNearCeiling!
        internal.spawnToneVoice('sine', 700, undefined, 5.02, 1.0, 0.01, 0.1, 0.05, 2);
        const extra = internal.activeVoices[0]!;
        internal.fadeOutVoice(extra, 5.02);

        expect(internal.fadingVoices.length).toBe(maxFading);
        expect(internal.fadingVoices.includes(validNearCeiling)).toBe(true);
        expect(internal.fadingVoices.includes(earlierHealthy)).toBe(false);
        expect(validNearCeilingSrc.immediateStopCalls).toBe(0);
        assertMusicPoolAccounting(internal);
        expect(ctx.violations).toEqual([]);
        engine.dispose();
      }
    });
  });

  describe('ProceduralSoundEngine', () => {
    const soundActiveUpperBoundCases: ReadonlyArray<{
      readonly label: string;
      readonly poison: (h: InternalSoundHandle) => void;
    }> = [
      {
        label: 'expiresAtSec=MAX_SAFE_SCHEDULE_TIME_SEC+1',
        poison: (h) => {
          h.expiresAtSec = SOUND_MAX_SAFE_SCHEDULE_TIME_SEC + 1;
        },
      },
      {
        label: 'expiresAtSec=1e20',
        poison: (h) => {
          h.expiresAtSec = 1e20;
        },
      },
      {
        label: 'expiresAtSec=1e308',
        poison: (h) => {
          h.expiresAtSec = 1e308;
        },
      },
      {
        label: 'startedAtSec=MAX_SAFE_AUDIO_TIME_SEC+1 (exp within schedule ceiling)',
        poison: (h) => {
          h.startedAtSec = SOUND_MAX_SAFE_AUDIO_TIME_SEC + 1;
          h.expiresAtSec = SOUND_MAX_SAFE_AUDIO_TIME_SEC + 2;
        },
      },
      {
        label: 'startedAtSec=1e20',
        poison: (h) => {
          h.startedAtSec = 1e20;
          h.expiresAtSec = 1e20;
        },
      },
      {
        label: 'startedAtSec=1e308',
        poison: (h) => {
          h.startedAtSec = 1e308;
          h.expiresAtSec = 1e308;
        },
      },
    ];

    const soundFadingUpperBoundCases: ReadonlyArray<{
      readonly label: string;
      readonly poison: (h: InternalSoundHandle) => void;
    }> = [
      {
        label: 'fading expiresAtSec=MAX_SAFE_SCHEDULE_TIME_SEC+1',
        poison: (h) => {
          h.expiresAtSec = SOUND_MAX_SAFE_SCHEDULE_TIME_SEC + 1;
        },
      },
      {
        label: 'fading expiresAtSec=1e20',
        poison: (h) => {
          h.expiresAtSec = 1e20;
        },
      },
      {
        label: 'fading expiresAtSec=1e308',
        poison: (h) => {
          h.expiresAtSec = 1e308;
        },
      },
      {
        label: 'fading fadeStartedAtSec=MAX_SAFE_AUDIO_TIME_SEC+1 (exp within schedule ceiling)',
        poison: (h) => {
          h.fadeStartedAtSec = SOUND_MAX_SAFE_AUDIO_TIME_SEC + 1;
          h.expiresAtSec = SOUND_MAX_SAFE_AUDIO_TIME_SEC + 2;
        },
      },
      {
        label: 'fading fadeStartedAtSec=1e20',
        poison: (h) => {
          h.fadeStartedAtSec = 1e20;
          h.expiresAtSec = 1e20;
        },
      },
      {
        label: 'fading fadeStartedAtSec=1e308',
        poison: (h) => {
          h.fadeStartedAtSec = 1e308;
          h.expiresAtSec = 1e308;
        },
      },
      {
        label: 'fading startedAtSec=MAX_SAFE_AUDIO_TIME_SEC+1 (exp within schedule ceiling)',
        poison: (h) => {
          h.startedAtSec = SOUND_MAX_SAFE_AUDIO_TIME_SEC + 1;
          h.expiresAtSec = SOUND_MAX_SAFE_AUDIO_TIME_SEC + 2;
        },
      },
      {
        label: 'fading startedAtSec=1e20',
        poison: (h) => {
          h.startedAtSec = 1e20;
          h.expiresAtSec = 1e20;
        },
      },
      {
        label: 'fading startedAtSec=1e308',
        poison: (h) => {
          h.startedAtSec = 1e308;
          h.expiresAtSec = 1e308;
        },
      },
    ];

    it('immediately frees active priority-4 voices with finite unreachable upper-bound timestamps in pruneExpiredVoices and fadeOutVoiceRecord while preserving healthy voices', () => {
      for (let i = 0; i < soundActiveUpperBoundCases.length; i += 1) {
        const testCase = soundActiveUpperBoundCases[i]!;

        // (a) pruneExpiredVoices(5.05) AND pruneExpiredVoices(NaN)
        for (let mode = 0; mode < 2; mode += 1) {
          const pruneTime = mode === 0 ? 5.05 : Number.NaN;
          const modeTag = mode === 0 ? 'prune(5.05)' : 'prune(NaN)';
          const { ctx, engine, internal } = createSoundHarness(5.0);

          expect(engine.playFire('ashlance'), testCase.label).toBe(true);
          ctx.currentTime = 5.01;
          expect(engine.playUpgradeSelect({ rarity: 'relic' }), testCase.label).toBe(true);
          expect(internal.activeVoiceHandles.length, testCase.label).toBe(2);

          const healthy = internal.activeVoiceHandles[0]!;
          healthy.startedAtSec = 5.0;
          healthy.expiresAtSec = 6.0;
          const healthySrc = healthy.scheduledSources[0]!.source!;

          const poisoned = internal.activeVoiceHandles[1]!;
          poisoned.priority = 4;
          poisoned.startedAtSec = 5.01;
          poisoned.expiresAtSec = 6.0;
          const poisonedSrc = poisoned.scheduledSources[0]!.source!;
          testCase.poison(poisoned);

          ctx.currentTime = 5.05;
          internal.pruneExpiredVoices(pruneTime);

          expect(internal.activeVoiceHandles, `${testCase.label} ${modeTag}`).toEqual([healthy]);
          expect(poisoned.inUse, `${testCase.label} ${modeTag} inUse`).toBe(false);
          expect(poisonedSrc.immediateStopCalls, `${testCase.label} ${modeTag} stop`).toBeGreaterThanOrEqual(1);
          expect(poisonedSrc.disconnectCount, `${testCase.label} ${modeTag} disconnect`).toBeGreaterThanOrEqual(1);
          expect(healthy.inUse, `${testCase.label} ${modeTag} healthy`).toBe(true);
          expect(healthySrc.immediateStopCalls, `${testCase.label} ${modeTag} healthy stop`).toBe(0);
          expect(healthySrc.disconnectCount, `${testCase.label} ${modeTag} healthy disconnect`).toBe(0);
          assertSoundPoolAccounting(internal);
          expect(ctx.violations, `${testCase.label} ${modeTag}`).toEqual([]);
          engine.dispose();
        }

        // (b) fadeOutVoiceRecord releases poisoned active voice immediately without pushing to fadingVoiceHandles
        {
          const { ctx, engine, internal } = createSoundHarness(5.0);
          expect(engine.playUpgradeSelect({ rarity: 'relic' }), testCase.label).toBe(true);
          const poisoned = internal.activeVoiceHandles[0]!;
          poisoned.priority = 4;
          const poisonedSrc = poisoned.scheduledSources[0]!.source!;
          testCase.poison(poisoned);

          internal.fadeOutVoiceRecord(poisoned, 5.05);
          expect(internal.activeVoiceHandles.length, `${testCase.label} fadeOut active`).toBe(0);
          expect(internal.fadingVoiceHandles.length, `${testCase.label} fadeOut fading`).toBe(0);
          expect(poisoned.inUse, `${testCase.label} fadeOut inUse`).toBe(false);
          expect(poisonedSrc.immediateStopCalls, `${testCase.label} fadeOut stop`).toBeGreaterThanOrEqual(1);
          assertSoundPoolAccounting(internal);
          expect(ctx.violations, `${testCase.label} fadeOut`).toEqual([]);
          engine.dispose();
        }
      }
    });

    it('immediately frees fading priority-4 voices with finite unreachable upper-bound timestamps in pruneExpiredVoices (finite and NaN nowSec) while preserving healthy fading voices', () => {
      for (let i = 0; i < soundFadingUpperBoundCases.length; i += 1) {
        const testCase = soundFadingUpperBoundCases[i]!;

        for (let mode = 0; mode < 2; mode += 1) {
          const pruneTime = mode === 0 ? 5.022 : Number.NaN;
          const modeTag = mode === 0 ? 'prune(5.022)' : 'prune(NaN)';
          const { ctx, engine, internal } = createSoundHarness(5.0);

          expect(engine.playFire('ashlance'), testCase.label).toBe(true);
          ctx.currentTime = 5.01;
          expect(engine.playUpgradeSelect({ rarity: 'relic' }), testCase.label).toBe(true);

          const healthyFading = internal.activeVoiceHandles[0]!;
          const poisonedFading = internal.activeVoiceHandles[1]!;
          poisonedFading.priority = 4;
          const healthySrc = healthyFading.scheduledSources[0]!.source!;
          const poisonedSrc = poisonedFading.scheduledSources[0]!.source!;

          internal.fadeOutVoiceRecord(healthyFading, 5.02);
          internal.fadeOutVoiceRecord(poisonedFading, 5.02);
          expect(internal.fadingVoiceHandles.length, testCase.label).toBe(2);

          testCase.poison(poisonedFading);
          ctx.currentTime = 5.022;
          internal.pruneExpiredVoices(pruneTime);

          expect(internal.fadingVoiceHandles, `${testCase.label} ${modeTag}`).toEqual([healthyFading]);
          expect(poisonedFading.inUse, `${testCase.label} ${modeTag} inUse`).toBe(false);
          expect(poisonedSrc.immediateStopCalls, `${testCase.label} ${modeTag} stop`).toBeGreaterThanOrEqual(1);
          expect(poisonedSrc.disconnectCount, `${testCase.label} ${modeTag} disconnect`).toBeGreaterThanOrEqual(1);
          expect(healthyFading.inUse, `${testCase.label} ${modeTag} healthy`).toBe(true);
          expect(healthySrc.immediateStopCalls, `${testCase.label} ${modeTag} healthy stop`).toBe(0);
          assertSoundPoolAccounting(internal);
          expect(ctx.violations, `${testCase.label} ${modeTag}`).toEqual([]);
          engine.dispose();
        }
      }
    });

    it('evicts upper-bound-poisoned priority-4 active and fading voices first via betPre, findPre, and findOldestFadingVoiceHandle and recovers from full saturation', () => {
      // (a) Active preemption: betPre and findPre(1) pick poisoned priority-4 over healthy priority-1
      for (let i = 0; i < soundActiveUpperBoundCases.length; i += 1) {
        const testCase = soundActiveUpperBoundCases[i]!;
        const { ctx, engine, internal } = createSoundHarness(5.0, 4);

        expect(engine.playFire('ashlance'), testCase.label).toBe(true);
        ctx.currentTime = 5.01;
        expect(engine.playUpgradeSelect({ rarity: 'relic' }), testCase.label).toBe(true);

        const healthyLow = internal.activeVoiceHandles[0]!;
        healthyLow.priority = 1;
        healthyLow.startedAtSec = 5.0;
        healthyLow.expiresAtSec = 6.0;

        const poisonedHigh = internal.activeVoiceHandles[1]!;
        poisonedHigh.priority = 4;
        poisonedHigh.startedAtSec = 5.01;
        poisonedHigh.expiresAtSec = 6.0;
        testCase.poison(poisonedHigh);

        expect(internal.betPre(poisonedHigh, healthyLow), `${testCase.label} betPre(p,h)`).toBe(true);
        expect(internal.betPre(healthyLow, poisonedHigh), `${testCase.label} betPre(h,p)`).toBe(false);
        expect(internal.findPre(1), `${testCase.label} findPre(1)`).toBe(poisonedHigh);
        expect(ctx.violations, testCase.label).toEqual([]);
        engine.dispose();
      }

      // (b) Fading eviction: findOldestFadingVoiceHandle picks poisoned priority-4 placed after older healthy handle
      for (let i = 0; i < soundFadingUpperBoundCases.length; i += 1) {
        const testCase = soundFadingUpperBoundCases[i]!;
        const { ctx, engine, internal } = createSoundHarness(5.0, 4);

        expect(engine.playFire('ashlance'), testCase.label).toBe(true);
        ctx.currentTime = 5.01;
        expect(engine.playUpgradeSelect({ rarity: 'relic' }), testCase.label).toBe(true);

        const healthyOlder = internal.activeVoiceHandles[0]!;
        const poisonedNewer = internal.activeVoiceHandles[1]!;
        poisonedNewer.priority = 4;

        internal.fadeOutVoiceRecord(healthyOlder, 5.02);
        internal.fadeOutVoiceRecord(poisonedNewer, 5.03);
        testCase.poison(poisonedNewer);

        expect(internal.findOldestFadingVoiceHandle(), testCase.label).toBe(poisonedNewer);
        expect(ctx.violations, testCase.label).toEqual([]);
        engine.dispose();
      }

      // (c) Full saturation by finite unreachable priority-4 voices recovers on next playFire
      {
        const { ctx, engine, internal } = createSoundHarness(5.0, 4);
        expect(engine.playFire('ashlance')).toBe(true);
        ctx.currentTime = 5.01;
        expect(engine.playKill(false)).toBe(true);
        ctx.currentTime = 5.02;
        expect(engine.playHit({ isCrit: false, armorMitigated: false, impactTier: 'heavy' })).toBe(true);
        ctx.currentTime = 5.03;
        expect(engine.playUpgradeSelect({ rarity: 'relic' })).toBe(true);
        expect(internal.activeVoiceHandles.length).toBe(4);

        for (let i = 0; i < 4; i += 1) {
          internal.activeVoiceHandles[i]!.priority = 4;
        }
        internal.activeVoiceHandles[0]!.expiresAtSec = SOUND_MAX_SAFE_SCHEDULE_TIME_SEC + 1;
        internal.activeVoiceHandles[1]!.expiresAtSec = 1e20;
        internal.activeVoiceHandles[2]!.expiresAtSec = 1e308;
        internal.activeVoiceHandles[3]!.startedAtSec = SOUND_MAX_SAFE_AUDIO_TIME_SEC + 1;
        internal.activeVoiceHandles[3]!.expiresAtSec = SOUND_MAX_SAFE_AUDIO_TIME_SEC + 2;

        ctx.currentTime = 100.0;
        expect(engine.playFire('ashlance')).toBe(true);
        expect(internal.activeVoiceHandles.length).toBe(1);
        expect(engine.getTelemetry().throttledCount).toBe(0);
        assertSoundPoolAccounting(internal);
        expect(ctx.violations).toEqual([]);
        engine.dispose();
      }
    });

    it('preserves valid near-ceiling voices (1e9 -> 1e9 + 0.01 and exact +60 ceiling) untouched across prune, fade, and eviction ordering', () => {
      // (a) Real near-ceiling ctx.currentTime = 1e9 fade stays in fadingVoices without false poison eviction
      {
        const { ctx, engine, internal } = createSoundHarness(1e9 - 0.05, 1);
        expect(engine.playFire('ridgebreaker')).toBe(true);

        ctx.currentTime = 1e9;
        expect(engine.playOverheat(true)).toBe(true);
        expect(engine.getTelemetry().fadingVoices).toBe(1);
        expect(internal.fadingVoiceHandles.length).toBe(1);

        const fadingHandle = internal.fadingVoiceHandles[0]!;
        expect(fadingHandle.fadeStartedAtSec).toBe(1e9);
        expect(fadingHandle.expiresAtSec).toBeGreaterThan(1e9);
        expect(fadingHandle.expiresAtSec).toBeLessThanOrEqual(SOUND_MAX_SAFE_SCHEDULE_TIME_SEC);

        // Explicit prune at 1e9 and NaN must keep the valid 1e9 -> 1e9 + 0.007 fading voice alive!
        internal.pruneExpiredVoices(1e9);
        internal.pruneExpiredVoices(Number.NaN);
        expect(internal.fadingVoiceHandles).toEqual([fadingHandle]);
        expect(fadingHandle.inUse).toBe(true);
        assertSoundPoolAccounting(internal);
        expect(ctx.violations).toEqual([]);
        engine.dispose();
      }

      // (b) Valid near-ceiling active & fading voices (1e9 -> 1e9 + 0.01 and exact 1e9 + 60) stay untouched and are not preferred for eviction
      {
        const { ctx, engine, internal } = createSoundHarness(5.0, 4);
        expect(engine.playFire('ashlance')).toBe(true);
        ctx.currentTime = 5.01;
        expect(engine.playKill(false)).toBe(true);
        ctx.currentTime = 5.02;
        expect(engine.playHit({ isCrit: false, armorMitigated: false, impactTier: 'heavy' })).toBe(true);
        ctx.currentTime = 5.03;
        expect(engine.playUpgradeSelect({ rarity: 'relic' })).toBe(true);

        const activeNearCeiling = internal.activeVoiceHandles[0]!;
        activeNearCeiling.priority = 4;
        activeNearCeiling.startedAtSec = SOUND_MAX_SAFE_AUDIO_TIME_SEC;
        activeNearCeiling.expiresAtSec = SOUND_MAX_SAFE_AUDIO_TIME_SEC + 0.01;
        const activeNearSrc = activeNearCeiling.scheduledSources[0]!.source!;

        const activeExactCeiling = internal.activeVoiceHandles[1]!;
        activeExactCeiling.priority = 4;
        activeExactCeiling.startedAtSec = SOUND_MAX_SAFE_AUDIO_TIME_SEC;
        activeExactCeiling.expiresAtSec = SOUND_MAX_SAFE_SCHEDULE_TIME_SEC;
        const activeExactSrc = activeExactCeiling.scheduledSources[0]!.source!;

        const fadingEarlier = internal.activeVoiceHandles[2]!;
        const fadingNearCeiling = internal.activeVoiceHandles[3]!;
        fadingNearCeiling.priority = 4;
        const fadingNearSrc = fadingNearCeiling.scheduledSources[0]!.source!;

        internal.fadeOutVoiceRecord(fadingEarlier, 5.04);
        internal.fadeOutVoiceRecord(fadingNearCeiling, 5.04);
        fadingNearCeiling.startedAtSec = SOUND_MAX_SAFE_AUDIO_TIME_SEC;
        fadingNearCeiling.fadeStartedAtSec = SOUND_MAX_SAFE_AUDIO_TIME_SEC;
        fadingNearCeiling.expiresAtSec = SOUND_MAX_SAFE_AUDIO_TIME_SEC + 0.01;

        // When paired with a healthy earlier fading voice, findOldestFadingVoiceHandle picks fadingEarlier, NOT valid fadingNearCeiling
        expect(internal.findOldestFadingVoiceHandle()).toBe(fadingEarlier);

        internal.pruneExpiredVoices(SOUND_MAX_SAFE_AUDIO_TIME_SEC);
        internal.pruneExpiredVoices(Number.NaN);

        expect(internal.activeVoiceHandles).toEqual([activeNearCeiling, activeExactCeiling]);
        expect(activeNearSrc.immediateStopCalls).toBe(0);
        expect(activeExactSrc.immediateStopCalls).toBe(0);
        // fadingEarlier naturally expired at nowSec = 1e9, while fadingNearCeiling stayed alive!
        expect(internal.fadingVoiceHandles).toEqual([fadingNearCeiling]);
        expect(fadingNearSrc.immediateStopCalls).toBe(0);

        // Neither valid near-ceiling active voice is treated as poisoned by findPre(1)
        expect(internal.findPre(1)).toBeNull();

        // Crossing MAX_SAFE_SCHEDULE_TIME_SEC by +1s flips both to poisoned immediately
        activeExactCeiling.expiresAtSec = SOUND_MAX_SAFE_SCHEDULE_TIME_SEC + 1;
        fadingNearCeiling.expiresAtSec = SOUND_MAX_SAFE_SCHEDULE_TIME_SEC + 1;
        internal.pruneExpiredVoices(SOUND_MAX_SAFE_AUDIO_TIME_SEC);
        expect(internal.activeVoiceHandles).toEqual([activeNearCeiling]);
        expect(internal.fadingVoiceHandles).toEqual([]);
        expect(activeExactSrc.immediateStopCalls).toBeGreaterThanOrEqual(1);
        expect(fadingNearSrc.immediateStopCalls).toBeGreaterThanOrEqual(1);
        assertSoundPoolAccounting(internal);
        expect(ctx.violations).toEqual([]);
        engine.dispose();
      }
    });
  });
});
