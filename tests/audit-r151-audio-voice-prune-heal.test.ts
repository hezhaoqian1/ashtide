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

class AuditAudioParam implements AudioParamLike {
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

class AuditNode implements AudioNodeLike {
  disconnectCount = 0;

  connect(destination: AudioNodeLike): AudioNodeLike {
    return destination;
  }

  disconnect(): void {
    this.disconnectCount += 1;
  }
}

class AuditGainNode extends AuditNode implements GainNodeLike {
  readonly gain: AuditAudioParam;

  constructor(label: string, violations: string[]) {
    super();
    this.gain = new AuditAudioParam(`${label}.gain`, 1, violations);
  }
}

class AuditFilterNode extends AuditNode implements BiquadFilterNodeLike {
  type: BiquadFilterType = 'lowpass';
  readonly frequency: AuditAudioParam;
  readonly Q: AuditAudioParam;

  constructor(label: string, violations: string[]) {
    super();
    this.frequency = new AuditAudioParam(`${label}.frequency`, 350, violations);
    this.Q = new AuditAudioParam(`${label}.Q`, 1, violations);
  }
}

class AuditPannerNode extends AuditNode implements StereoPannerNodeLike {
  readonly pan: AuditAudioParam;

  constructor(label: string, violations: string[]) {
    super();
    this.pan = new AuditAudioParam(`${label}.pan`, 0, violations);
  }
}

class AuditCompressorNode extends AuditNode implements DynamicsCompressorNodeLike {
  readonly threshold: AuditAudioParam;
  readonly knee: AuditAudioParam;
  readonly ratio: AuditAudioParam;
  readonly attack: AuditAudioParam;
  readonly release: AuditAudioParam;

  constructor(violations: string[]) {
    super();
    this.threshold = new AuditAudioParam('comp.threshold', -24, violations);
    this.knee = new AuditAudioParam('comp.knee', 30, violations);
    this.ratio = new AuditAudioParam('comp.ratio', 12, violations);
    this.attack = new AuditAudioParam('comp.attack', 0.003, violations);
    this.release = new AuditAudioParam('comp.release', 0.25, violations);
  }
}

class AuditBuffer implements AudioBufferLike {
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

interface AuditSource extends AuditNode {
  onended: AudioEndedHandler | null;
  startedAt: number | null;
  stoppedAt: number | null;
  stopCalls: number;
  immediateStopCalls: number;
}

class AuditOscillatorNode extends AuditNode implements OscillatorNodeLike, AuditSource {
  type: OscillatorType = 'sine';
  readonly frequency: AuditAudioParam;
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
    this.frequency = new AuditAudioParam(`${label}.frequency`, 440, violations);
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

class AuditBufferSourceNode extends AuditNode implements AudioBufferSourceNodeLike, AuditSource {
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

class AuditAudioContext implements AudioContextLike {
  state: AudioContextStateLike = 'running';
  currentTime = 0;
  readonly sampleRate = 48000;
  readonly destination = new AuditNode();
  readonly violations: string[] = [];
  readonly oscillators: AuditOscillatorNode[] = [];
  readonly bufferSources: AuditBufferSourceNode[] = [];
  readonly gains: AuditGainNode[] = [];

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
    const osc = new AuditOscillatorNode(`osc#${this.oscillators.length}`, this.violations);
    this.oscillators.push(osc);
    return osc;
  }

  createGain(): GainNodeLike {
    const gain = new AuditGainNode(`gain#${this.gains.length}`, this.violations);
    this.gains.push(gain);
    return gain;
  }

  createBiquadFilter(): BiquadFilterNodeLike {
    return new AuditFilterNode('filter', this.violations);
  }

  createDynamicsCompressor(): DynamicsCompressorNodeLike {
    return new AuditCompressorNode(this.violations);
  }

  createBuffer(_channels: number, length: number, sampleRate: number): AudioBufferLike {
    return new AuditBuffer(length, sampleRate);
  }

  createBufferSource(): AudioBufferSourceNodeLike {
    const src = new AuditBufferSourceNode(`buf#${this.bufferSources.length}`, this.violations);
    this.bufferSources.push(src);
    return src;
  }

  createStereoPanner(): StereoPannerNodeLike {
    return new AuditPannerNode('panner', this.violations);
  }
}

interface InternalMusicVoice {
  source: AuditSource | null;
  filter: BiquadFilterNodeLike | null;
  gain: AuditGainNode | null;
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
  pushFadingVoice(voice: InternalMusicVoice): void;
  pruneExpiredVoices(nowSec: number): void;
  stopAllVoicesWithFade(nowSec: number): void;
}

interface InternalSoundSourceSlot {
  source: AuditSource | null;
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
  const ctx = new AuditAudioContext();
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
  const ctx = new AuditAudioContext();
  ctx.currentTime = startTimeSec;
  const engine = new ProceduralSoundEngine({
    contextFactory: () => ctx as unknown as AudioContext,
    maxVoices,
    seed: 0x15105,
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

describe('R151-5 [P2] Audio voice pool prune & preemption self-healing', () => {
  describe('ProceduralMusicEngine', () => {
    it('immediately evicts active voices with poisoned expiresAtSec or startedAtSec while preserving healthy playing and lookahead voices', () => {
      const poisonCases: ReadonlyArray<{
        readonly label: string;
        readonly poison: (v: InternalMusicVoice) => void;
      }> = [
        { label: 'expiresAtSec=NaN', poison: (v) => { v.expiresAtSec = Number.NaN; } },
        { label: 'expiresAtSec=+Infinity', poison: (v) => { v.expiresAtSec = Number.POSITIVE_INFINITY; } },
        { label: 'expiresAtSec=-Infinity', poison: (v) => { v.expiresAtSec = Number.NEGATIVE_INFINITY; } },
        { label: 'expiresAtSec<0', poison: (v) => { v.expiresAtSec = -0.25; } },
        { label: 'expiresAtSec<startedAtSec', poison: (v) => { v.expiresAtSec = v.startedAtSec - 0.1; } },
        { label: 'startedAtSec=NaN', poison: (v) => { v.startedAtSec = Number.NaN; } },
        { label: 'startedAtSec=+Infinity', poison: (v) => { v.startedAtSec = Number.POSITIVE_INFINITY; } },
        { label: 'startedAtSec=-Infinity', poison: (v) => { v.startedAtSec = Number.NEGATIVE_INFINITY; } },
        { label: 'startedAtSec<0', poison: (v) => { v.startedAtSec = -0.5; } },
      ];

      for (let i = 0; i < poisonCases.length; i += 1) {
        const testCase = poisonCases[i]!;
        const { ctx, engine, internal } = createMusicHarness(5.0);

        // Healthy playing voice (5.0 -> 6.0)
        internal.spawnToneVoice('triangle', 220, undefined, 5.0, 1.0, 0.01, 0.1, 0.05, 2);
        const healthyPlaying = internal.activeVoices[0]!;
        const healthyPlayingSrc = healthyPlaying.source!;

        // Healthy lookahead voice (startedAtSec = 5.10 > nowSec = 5.05)
        internal.spawnToneVoice('triangle', 330, undefined, 5.1, 0.8, 0.01, 0.1, 0.05, 2);
        const healthyLookahead = internal.activeVoices[1]!;
        const healthyLookaheadSrc = healthyLookahead.source!;

        // Target voice to poison
        internal.spawnToneVoice('sawtooth', 440, undefined, 5.0, 1.0, 0.01, 0.1, 0.05, 4);
        const poisonedVoice = internal.activeVoices[2]!;
        const poisonedSrc = poisonedVoice.source!;
        testCase.poison(poisonedVoice);

        ctx.currentTime = 5.05;
        internal.pruneExpiredVoices(5.05);

        expect(internal.activeVoices.includes(poisonedVoice), testCase.label).toBe(false);
        expect(internal.fadingVoices.includes(poisonedVoice), testCase.label).toBe(false);
        expect(poisonedVoice.inUse, testCase.label).toBe(false);
        expect(poisonedSrc.immediateStopCalls, testCase.label).toBeGreaterThanOrEqual(1);
        expect(poisonedSrc.disconnectCount, testCase.label).toBeGreaterThanOrEqual(1);

        // Both healthy voices MUST stay intact
        expect(internal.activeVoices.length, testCase.label).toBe(2);
        expect(internal.activeVoices.includes(healthyPlaying), testCase.label).toBe(true);
        expect(internal.activeVoices.includes(healthyLookahead), testCase.label).toBe(true);
        expect(healthyPlayingSrc.immediateStopCalls, testCase.label).toBe(0);
        expect(healthyPlayingSrc.disconnectCount, testCase.label).toBe(0);
        expect(healthyLookaheadSrc.immediateStopCalls, testCase.label).toBe(0);
        expect(healthyLookaheadSrc.disconnectCount, testCase.label).toBe(0);
        assertMusicPoolAccounting(internal);

        // Healthy voices drain naturally later
        ctx.currentTime = 7.0;
        internal.pruneExpiredVoices(7.0);
        expect(internal.activeVoices.length, testCase.label).toBe(0);
        expect(internal.fadingVoices.length, testCase.label).toBe(0);
        expect(internal.freeVoiceCount, testCase.label).toBe(MUSIC_VOICE_POOL_CAPACITY);
        expect(ctx.violations, testCase.label).toEqual([]);
        engine.dispose();
      }
    });

    it('immediately evicts and silences active voices with poisoned endTimeSec across pruneExpiredVoices, non-finite nowSec, suspend, and stopAllVoicesWithFade while keeping healthy active voices intact', () => {
      const endCases: ReadonlyArray<{
        readonly label: string;
        readonly poison: (v: InternalMusicVoice) => void;
      }> = [
        { label: 'endTimeSec=NaN', poison: (v) => { v.endTimeSec = Number.NaN; } },
        { label: 'endTimeSec=+Infinity', poison: (v) => { v.endTimeSec = Number.POSITIVE_INFINITY; } },
        { label: 'endTimeSec=-Infinity', poison: (v) => { v.endTimeSec = Number.NEGATIVE_INFINITY; } },
        { label: 'endTimeSec<0', poison: (v) => { v.endTimeSec = -0.25; } },
        { label: 'endTimeSec<startedAtSec', poison: (v) => { v.endTimeSec = v.startedAtSec - 0.1; } },
      ];

      for (let i = 0; i < endCases.length; i += 1) {
        const testCase = endCases[i]!;

        // (a) pruneExpiredVoices(5.1): immediate eviction & silencing (never retired into fadingVoices)
        {
          const { ctx, engine, internal } = createMusicHarness(5.0);

          internal.spawnToneVoice('triangle', 220, undefined, 5.0, 1.0, 0.01, 0.1, 0.05, 2);
          const healthyVoice = internal.activeVoices[0]!;
          const healthySrc = healthyVoice.source!;

          internal.spawnToneVoice('sawtooth', 440, undefined, 5.0, 1.0, 0.01, 0.1, 0.05, 3);
          const poisonedVoice = internal.activeVoices[1]!;
          const poisonedSrc = poisonedVoice.source!;
          testCase.poison(poisonedVoice);

          ctx.currentTime = 5.1;
          internal.pruneExpiredVoices(5.1);

          expect(internal.activeVoices.includes(poisonedVoice), `${testCase.label} prune(5.1) active`).toBe(false);
          expect(internal.fadingVoices.includes(poisonedVoice), `${testCase.label} prune(5.1) fading`).toBe(false);
          expect(poisonedVoice.inUse, `${testCase.label} prune(5.1) inUse`).toBe(false);
          expect(poisonedSrc.immediateStopCalls, `${testCase.label} prune(5.1) stop`).toBeGreaterThanOrEqual(1);
          expect(poisonedSrc.disconnectCount, `${testCase.label} prune(5.1) disconnect`).toBeGreaterThanOrEqual(1);

          expect(internal.activeVoices, `${testCase.label} prune(5.1) healthy`).toEqual([healthyVoice]);
          expect(internal.fadingVoices.length, `${testCase.label} prune(5.1) fading empty`).toBe(0);
          expect(healthySrc.immediateStopCalls, `${testCase.label} prune(5.1) healthy stop`).toBe(0);
          expect(healthySrc.disconnectCount, `${testCase.label} prune(5.1) healthy disconnect`).toBe(0);
          assertMusicPoolAccounting(internal);

          ctx.currentTime = 6.2;
          internal.pruneExpiredVoices(6.2);
          expect(internal.activeVoices.length, testCase.label).toBe(0);
          expect(internal.fadingVoices.length, testCase.label).toBe(0);
          expect(internal.freeVoiceCount, testCase.label).toBe(MUSIC_VOICE_POOL_CAPACITY);
          expect(ctx.violations, testCase.label).toEqual([]);
          engine.dispose();
        }

        // (b) pruneExpiredVoices(Number.NaN): immediate eviction & silencing while keeping healthy active voice intact
        {
          const { ctx, engine, internal } = createMusicHarness(5.0);

          internal.spawnToneVoice('triangle', 220, undefined, 5.0, 1.0, 0.01, 0.1, 0.05, 2);
          const healthyVoice = internal.activeVoices[0]!;
          const healthySrc = healthyVoice.source!;

          internal.spawnToneVoice('sawtooth', 440, undefined, 5.0, 1.0, 0.01, 0.1, 0.05, 3);
          const poisonedVoice = internal.activeVoices[1]!;
          const poisonedSrc = poisonedVoice.source!;
          testCase.poison(poisonedVoice);

          internal.pruneExpiredVoices(Number.NaN);

          expect(internal.activeVoices, `${testCase.label} prune(NaN) active`).toEqual([healthyVoice]);
          expect(internal.fadingVoices.includes(poisonedVoice), `${testCase.label} prune(NaN) fading`).toBe(false);
          expect(internal.fadingVoices.length, `${testCase.label} prune(NaN) fading empty`).toBe(0);
          expect(poisonedVoice.inUse, `${testCase.label} prune(NaN) inUse`).toBe(false);
          expect(poisonedSrc.immediateStopCalls, `${testCase.label} prune(NaN) stop`).toBeGreaterThanOrEqual(1);
          expect(poisonedSrc.disconnectCount, `${testCase.label} prune(NaN) disconnect`).toBeGreaterThanOrEqual(1);
          expect(healthySrc.immediateStopCalls, `${testCase.label} prune(NaN) healthy stop`).toBe(0);
          expect(healthySrc.disconnectCount, `${testCase.label} prune(NaN) healthy disconnect`).toBe(0);
          assertMusicPoolAccounting(internal);
          expect(ctx.violations, `${testCase.label} prune(NaN)`).toEqual([]);
          engine.dispose();
        }

        // (c) engine.suspend(5.1): poisoned active voice is immediately stopped & evicted, NEVER left playing in fadingVoices
        {
          const { ctx, engine, internal } = createMusicHarness(5.0);

          internal.spawnToneVoice('triangle', 220, undefined, 5.0, 1.0, 0.01, 0.1, 0.05, 2);
          const healthyVoice = internal.activeVoices[0]!;
          const healthySrc = healthyVoice.source!;

          internal.spawnToneVoice('sawtooth', 440, undefined, 5.0, 1.0, 0.01, 0.1, 0.05, 3);
          const poisonedVoice = internal.activeVoices[1]!;
          const poisonedSrc = poisonedVoice.source!;
          testCase.poison(poisonedVoice);

          ctx.currentTime = 5.1;
          engine.suspend(5.1);

          expect(internal.activeVoices.length, `${testCase.label} suspend active`).toBe(0);
          expect(internal.fadingVoices.includes(poisonedVoice), `${testCase.label} suspend fading`).toBe(false);
          expect(poisonedVoice.inUse, `${testCase.label} suspend inUse`).toBe(false);
          expect(poisonedSrc.immediateStopCalls, `${testCase.label} suspend stop`).toBeGreaterThanOrEqual(1);
          expect(poisonedSrc.disconnectCount, `${testCase.label} suspend disconnect`).toBeGreaterThanOrEqual(1);

          // Healthy voice fades out normally in fadingVoices
          expect(internal.fadingVoices, `${testCase.label} suspend healthy fading`).toEqual([healthyVoice]);
          expect(healthySrc.immediateStopCalls, `${testCase.label} suspend healthy stop`).toBe(0);
          expect(healthySrc.disconnectCount, `${testCase.label} suspend healthy disconnect`).toBe(0);
          assertMusicPoolAccounting(internal);
          expect(ctx.violations, `${testCase.label} suspend`).toEqual([]);
          engine.dispose();
        }

        // (d) stopAllVoicesWithFade(5.1): poisoned active voice is immediately stopped & released
        {
          const { ctx, engine, internal } = createMusicHarness(5.0);

          internal.spawnToneVoice('triangle', 220, undefined, 5.0, 1.0, 0.01, 0.1, 0.05, 2);
          const healthyVoice = internal.activeVoices[0]!;

          internal.spawnToneVoice('sawtooth', 440, undefined, 5.0, 1.0, 0.01, 0.1, 0.05, 3);
          const poisonedVoice = internal.activeVoices[1]!;
          const poisonedSrc = poisonedVoice.source!;
          testCase.poison(poisonedVoice);

          ctx.currentTime = 5.1;
          internal.stopAllVoicesWithFade(5.1);

          expect(internal.activeVoices.length, `${testCase.label} stopAll active`).toBe(0);
          expect(internal.fadingVoices, `${testCase.label} stopAll fading`).toEqual([healthyVoice]);
          expect(poisonedVoice.inUse, `${testCase.label} stopAll inUse`).toBe(false);
          expect(poisonedSrc.immediateStopCalls, `${testCase.label} stopAll stop`).toBeGreaterThanOrEqual(1);
          expect(poisonedSrc.disconnectCount, `${testCase.label} stopAll disconnect`).toBeGreaterThanOrEqual(1);
          assertMusicPoolAccounting(internal);
          expect(ctx.violations, `${testCase.label} stopAll`).toEqual([]);
          engine.dispose();
        }
      }
    });

    it('immediately finalizes fading voices with poisoned endTimeSec across pruneExpiredVoices, non-finite nowSec, and stopAllVoicesWithFade, and prefers them over earlier-expiring healthy fading voices', () => {
      const endCases: ReadonlyArray<{
        readonly label: string;
        readonly poison: (v: InternalMusicVoice) => void;
      }> = [
        { label: 'fading endTimeSec=NaN', poison: (v) => { v.endTimeSec = Number.NaN; } },
        { label: 'fading endTimeSec=+Infinity', poison: (v) => { v.endTimeSec = Number.POSITIVE_INFINITY; } },
        { label: 'fading endTimeSec=-Infinity', poison: (v) => { v.endTimeSec = Number.NEGATIVE_INFINITY; } },
        { label: 'fading endTimeSec<0', poison: (v) => { v.endTimeSec = -0.25; } },
        { label: 'fading endTimeSec<startedAtSec', poison: (v) => { v.endTimeSec = v.startedAtSec - 0.1; } },
      ];

      for (let i = 0; i < endCases.length; i += 1) {
        const testCase = endCases[i]!;

        // (a) pruneExpiredVoices(5.1)
        {
          const { ctx, engine, internal } = createMusicHarness(5.0);
          internal.spawnToneVoice('triangle', 220, undefined, 5.0, 1.0, 0.01, 0.1, 0.05, 2);
          internal.spawnToneVoice('sawtooth', 440, undefined, 5.0, 1.0, 0.01, 0.1, 0.05, 2);
          const healthyFading = internal.activeVoices[0]!;
          const poisonedFading = internal.activeVoices[1]!;
          const healthySrc = healthyFading.source!;
          const poisonedSrc = poisonedFading.source!;

          internal.fadeOutVoice(healthyFading, 5.09);
          internal.fadeOutVoice(poisonedFading, 5.09);
          expect(internal.fadingVoices.length, testCase.label).toBe(2);

          testCase.poison(poisonedFading);
          ctx.currentTime = 5.1;
          internal.pruneExpiredVoices(5.1);

          expect(internal.fadingVoices, `${testCase.label} prune(5.1)`).toEqual([healthyFading]);
          expect(poisonedFading.inUse, `${testCase.label} prune(5.1) inUse`).toBe(false);
          expect(poisonedSrc.immediateStopCalls, `${testCase.label} prune(5.1) stop`).toBeGreaterThanOrEqual(1);
          expect(poisonedSrc.disconnectCount, `${testCase.label} prune(5.1) disconnect`).toBeGreaterThanOrEqual(1);
          expect(healthySrc.disconnectCount, `${testCase.label} prune(5.1) healthy disconnect`).toBe(0);
          assertMusicPoolAccounting(internal);
          expect(ctx.violations, `${testCase.label} prune(5.1)`).toEqual([]);
          engine.dispose();
        }

        // (b) pruneExpiredVoices(Number.NaN)
        {
          const { ctx, engine, internal } = createMusicHarness(5.0);
          internal.spawnToneVoice('triangle', 220, undefined, 5.0, 1.0, 0.01, 0.1, 0.05, 2);
          internal.spawnToneVoice('sawtooth', 440, undefined, 5.0, 1.0, 0.01, 0.1, 0.05, 2);
          const healthyFading = internal.activeVoices[0]!;
          const poisonedFading = internal.activeVoices[1]!;
          const healthySrc = healthyFading.source!;
          const poisonedSrc = poisonedFading.source!;

          internal.fadeOutVoice(healthyFading, 5.09);
          internal.fadeOutVoice(poisonedFading, 5.09);

          testCase.poison(poisonedFading);
          internal.pruneExpiredVoices(Number.NaN);

          expect(internal.fadingVoices, `${testCase.label} prune(NaN)`).toEqual([healthyFading]);
          expect(poisonedFading.inUse, `${testCase.label} prune(NaN) inUse`).toBe(false);
          expect(poisonedSrc.immediateStopCalls, `${testCase.label} prune(NaN) stop`).toBeGreaterThanOrEqual(1);
          expect(poisonedSrc.disconnectCount, `${testCase.label} prune(NaN) disconnect`).toBeGreaterThanOrEqual(1);
          expect(healthySrc.disconnectCount, `${testCase.label} prune(NaN) healthy disconnect`).toBe(0);
          assertMusicPoolAccounting(internal);
          expect(ctx.violations, `${testCase.label} prune(NaN)`).toEqual([]);
          engine.dispose();
        }

        // (c) stopAllVoicesWithFade(5.1)
        {
          const { ctx, engine, internal } = createMusicHarness(5.0);
          internal.spawnToneVoice('triangle', 220, undefined, 5.0, 1.0, 0.01, 0.1, 0.05, 2);
          internal.spawnToneVoice('sawtooth', 440, undefined, 5.0, 1.0, 0.01, 0.1, 0.05, 2);
          const healthyFading = internal.activeVoices[0]!;
          const poisonedFading = internal.activeVoices[1]!;
          const healthySrc = healthyFading.source!;
          const poisonedSrc = poisonedFading.source!;

          internal.fadeOutVoice(healthyFading, 5.09);
          internal.fadeOutVoice(poisonedFading, 5.09);

          testCase.poison(poisonedFading);
          ctx.currentTime = 5.1;
          internal.stopAllVoicesWithFade(5.1);

          expect(internal.fadingVoices, `${testCase.label} stopAll(5.1)`).toEqual([healthyFading]);
          expect(poisonedFading.inUse, `${testCase.label} stopAll(5.1) inUse`).toBe(false);
          expect(poisonedSrc.immediateStopCalls, `${testCase.label} stopAll(5.1) stop`).toBeGreaterThanOrEqual(1);
          expect(poisonedSrc.disconnectCount, `${testCase.label} stopAll(5.1) disconnect`).toBeGreaterThanOrEqual(1);
          expect(healthySrc.disconnectCount, `${testCase.label} stopAll(5.1) healthy disconnect`).toBe(0);
          assertMusicPoolAccounting(internal);
          expect(ctx.violations, `${testCase.label} stopAll(5.1)`).toEqual([]);
          engine.dispose();
        }

        // (d) isEarlierMusicExpiry: fading voice with poisoned endTimeSec is strictly preferred over an earlier-expiring healthy fading voice
        {
          const { ctx, engine, internal } = createMusicHarness(5.0);
          const maxFading = MAX_MUSIC_VOICES * 4;
          for (let k = 0; k < maxFading; k += 1) {
            internal.spawnToneVoice('triangle', 200 + k * 5, undefined, 5.0, 1.0, 0.01, 0.1, 0.05, 2);
            const v = internal.activeVoices[0]!;
            internal.fadeOutVoice(v, 5.01 + k * 0.0001);
          }
          expect(internal.fadingVoices.length, testCase.label).toBe(maxFading);
          const healthyOldest = internal.fadingVoices[0]!;
          const poisonedNewest = internal.fadingVoices[maxFading - 1]!;
          const poisonedSrc = poisonedNewest.source!;
          expect(healthyOldest.expiresAtSec, testCase.label).toBeLessThan(poisonedNewest.expiresAtSec);

          testCase.poison(poisonedNewest);

          internal.spawnToneVoice('sine', 700, undefined, 5.02, 1.0, 0.01, 0.1, 0.05, 2);
          const extra = internal.activeVoices[0]!;
          internal.fadeOutVoice(extra, 5.02);

          expect(internal.fadingVoices.length, `${testCase.label} eviction len`).toBe(maxFading);
          expect(internal.fadingVoices.includes(healthyOldest), `${testCase.label} eviction keeps healthyOldest`).toBe(true);
          expect(internal.fadingVoices.includes(poisonedNewest), `${testCase.label} eviction removes poisonedNewest`).toBe(false);
          expect(poisonedNewest.inUse, `${testCase.label} eviction inUse`).toBe(false);
          expect(poisonedSrc.immediateStopCalls, `${testCase.label} eviction stop`).toBeGreaterThanOrEqual(1);
          expect(poisonedSrc.disconnectCount, `${testCase.label} eviction disconnect`).toBeGreaterThanOrEqual(1);
          expect(ctx.violations, `${testCase.label} eviction`).toEqual([]);
          assertMusicPoolAccounting(internal);
          engine.dispose();
        }
      }
    });

    it('immediately finalizes fading voices with poisoned expiresAtSec or startedAtSec while preserving healthy fading voices', () => {
      const poisonCases: ReadonlyArray<{
        readonly label: string;
        readonly poison: (v: InternalMusicVoice) => void;
      }> = [
        { label: 'fading expiresAtSec=NaN', poison: (v) => { v.expiresAtSec = Number.NaN; } },
        { label: 'fading expiresAtSec=+Infinity', poison: (v) => { v.expiresAtSec = Number.POSITIVE_INFINITY; } },
        { label: 'fading expiresAtSec=-Infinity', poison: (v) => { v.expiresAtSec = Number.NEGATIVE_INFINITY; } },
        { label: 'fading expiresAtSec<0', poison: (v) => { v.expiresAtSec = -0.1; } },
        { label: 'fading expiresAtSec<startedAtSec', poison: (v) => { v.expiresAtSec = v.startedAtSec - 0.1; } },
        { label: 'fading startedAtSec=NaN', poison: (v) => { v.startedAtSec = Number.NaN; } },
        { label: 'fading startedAtSec=+Infinity', poison: (v) => { v.startedAtSec = Number.POSITIVE_INFINITY; } },
        { label: 'fading startedAtSec<0', poison: (v) => { v.startedAtSec = -0.5; } },
      ];

      for (let i = 0; i < poisonCases.length; i += 1) {
        const testCase = poisonCases[i]!;
        const { ctx, engine, internal } = createMusicHarness(5.0);

        internal.spawnToneVoice('triangle', 220, undefined, 5.0, 1.0, 0.01, 0.1, 0.05, 2);
        internal.spawnToneVoice('sawtooth', 440, undefined, 5.0, 1.0, 0.01, 0.1, 0.05, 2);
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

        expect(internal.fadingVoices.includes(poisonedFading), testCase.label).toBe(false);
        expect(poisonedFading.inUse, testCase.label).toBe(false);
        expect(poisonedSrc.immediateStopCalls, testCase.label).toBeGreaterThanOrEqual(1);
        expect(poisonedSrc.disconnectCount, testCase.label).toBeGreaterThanOrEqual(1);

        expect(internal.fadingVoices.length, testCase.label).toBe(1);
        expect(internal.fadingVoices[0], testCase.label).toBe(healthyFading);
        expect(healthySrc.disconnectCount, testCase.label).toBe(0);
        assertMusicPoolAccounting(internal);

        ctx.currentTime = 5.2;
        internal.pruneExpiredVoices(5.2);
        expect(internal.fadingVoices.length, testCase.label).toBe(0);
        expect(internal.freeVoiceCount, testCase.label).toBe(MUSIC_VOICE_POOL_CAPACITY);
        expect(ctx.violations, testCase.label).toEqual([]);
        engine.dispose();
      }
    });

    it('handles non-finite or negative nowSec safely: heals poisoned voices without dropping healthy active or fading voices', () => {
      const badTimes = [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -1];

      for (let i = 0; i < badTimes.length; i += 1) {
        const badNow = badTimes[i]!;
        const { ctx, engine, internal } = createMusicHarness(5.0);

        internal.spawnToneVoice('triangle', 220, undefined, 5.0, 1.0, 0.01, 0.1, 0.05, 2);
        internal.spawnToneVoice('triangle', 260, undefined, 5.0, 1.0, 0.01, 0.1, 0.05, 2);
        internal.spawnToneVoice('sawtooth', 330, undefined, 5.0, 1.0, 0.01, 0.1, 0.05, 2);
        internal.spawnToneVoice('sawtooth', 440, undefined, 5.0, 1.0, 0.01, 0.1, 0.05, 2);

        const healthyActive = internal.activeVoices[0]!;
        const poisonedActive = internal.activeVoices[1]!;
        const healthyFading = internal.activeVoices[2]!;
        const poisonedFading = internal.activeVoices[3]!;

        internal.fadeOutVoice(healthyFading, 5.01);
        internal.fadeOutVoice(poisonedFading, 5.01);

        poisonedActive.expiresAtSec = Number.NaN;
        poisonedFading.expiresAtSec = Number.POSITIVE_INFINITY;

        internal.pruneExpiredVoices(badNow);

        expect(internal.activeVoices, `nowSec=${String(badNow)}`).toEqual([healthyActive]);
        expect(internal.fadingVoices, `nowSec=${String(badNow)}`).toEqual([healthyFading]);
        expect(poisonedActive.inUse, `nowSec=${String(badNow)}`).toBe(false);
        expect(poisonedFading.inUse, `nowSec=${String(badNow)}`).toBe(false);
        assertMusicPoolAccounting(internal);
        expect(ctx.violations, `nowSec=${String(badNow)}`).toEqual([]);
        engine.dispose();
      }
    });

    it('preempts and evicts poisoned voices ahead of healthy voices in checkVoiceSlot and pushFadingVoice regardless of order or priority', () => {
      // (a) Full activeVoices with high-priority poisoned voice at tail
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
        poisonedLast.expiresAtSec = Number.POSITIVE_INFINITY;

        // Incoming low-priority (1) voice MUST evict the poisoned priority-4 voice, not healthyFirst!
        internal.spawnToneVoice('sine', 660, undefined, 5.05, 0.5, 0.01, 0.1, 0.05, 1);

        expect(internal.activeVoices.length).toBe(MAX_MUSIC_VOICES);
        expect(internal.activeVoices.includes(healthyFirst)).toBe(true);
        expect(internal.activeVoices.includes(poisonedLast)).toBe(false);
        expect(internal.fadingVoices.includes(poisonedLast)).toBe(false);
        expect(poisonedSrc.immediateStopCalls).toBeGreaterThanOrEqual(1);
        expect(poisonedSrc.disconnectCount).toBeGreaterThanOrEqual(1);
        expect(ctx.violations).toEqual([]);
        assertMusicPoolAccounting(internal);
        engine.dispose();
      }

      // (b) Full fadingVoices (MAX_MUSIC_VOICES * 4) with poisoned voice at tail
      {
        const { ctx, engine, internal } = createMusicHarness(5.0);
        const maxFading = MAX_MUSIC_VOICES * 4;
        for (let i = 0; i < maxFading; i += 1) {
          internal.spawnToneVoice('triangle', 200 + i * 5, undefined, 5.0, 1.0, 0.01, 0.1, 0.05, 2);
          const v = internal.activeVoices[0]!;
          internal.fadeOutVoice(v, 5.01 + i * 0.0001);
        }
        expect(internal.fadingVoices.length).toBe(maxFading);
        const healthyOldest = internal.fadingVoices[0]!;
        const poisonedNewest = internal.fadingVoices[maxFading - 1]!;
        const poisonedSrc = poisonedNewest.source!;
        poisonedNewest.expiresAtSec = Number.NaN;

        internal.spawnToneVoice('sine', 700, undefined, 5.02, 1.0, 0.01, 0.1, 0.05, 2);
        const extra = internal.activeVoices[0]!;
        internal.fadeOutVoice(extra, 5.02);

        expect(internal.fadingVoices.length).toBe(maxFading);
        expect(internal.fadingVoices.includes(healthyOldest)).toBe(true);
        expect(internal.fadingVoices.includes(poisonedNewest)).toBe(false);
        expect(poisonedSrc.immediateStopCalls).toBeGreaterThanOrEqual(1);
        expect(ctx.violations).toEqual([]);
        assertMusicPoolAccounting(internal);
        engine.dispose();
      }

      // (c) Full active saturation by NaN/+Infinity voices recovers completely on getTelemetry()
      {
        const { ctx, engine, internal } = createMusicHarness(5.0);
        for (let i = 0; i < MAX_MUSIC_VOICES; i += 1) {
          internal.spawnToneVoice('triangle', 220 + i * 10, undefined, 5.0, 1.0, 0.01, 0.1, 0.05, 4);
          internal.activeVoices[i]!.expiresAtSec = i % 2 === 0 ? Number.NaN : Number.POSITIVE_INFINITY;
        }
        ctx.currentTime = 100.0;
        expect(engine.getTelemetry().activeMusicVoices).toBe(0);
        expect(internal.fadingVoices.length).toBe(0);
        expect(internal.freeVoiceCount).toBe(MUSIC_VOICE_POOL_CAPACITY);
        engine.dispose();
      }
    });
  });

  describe('ProceduralSoundEngine', () => {
    it('forcibly releases active voices with poisoned startedAtSec/expiresAtSec while preserving healthy active voices and normal expiry semantics', () => {
      const poisonCases: ReadonlyArray<{
        readonly label: string;
        readonly poison: (h: InternalSoundHandle) => void;
      }> = [
        { label: 'startedAtSec=NaN', poison: (h) => { h.startedAtSec = Number.NaN; } },
        { label: 'startedAtSec=+Infinity', poison: (h) => { h.startedAtSec = Number.POSITIVE_INFINITY; } },
        { label: 'startedAtSec=-Infinity', poison: (h) => { h.startedAtSec = Number.NEGATIVE_INFINITY; } },
        { label: 'startedAtSec<0', poison: (h) => { h.startedAtSec = -0.25; } },
        { label: 'expiresAtSec=NaN', poison: (h) => { h.expiresAtSec = Number.NaN; } },
        { label: 'expiresAtSec=+Infinity', poison: (h) => { h.expiresAtSec = Number.POSITIVE_INFINITY; } },
        { label: 'expiresAtSec=-Infinity', poison: (h) => { h.expiresAtSec = Number.NEGATIVE_INFINITY; } },
        { label: 'expiresAtSec<0', poison: (h) => { h.expiresAtSec = -0.1; } },
        { label: 'expiresAtSec<startedAtSec', poison: (h) => { h.expiresAtSec = h.startedAtSec - 0.05; } },
      ];

      for (let i = 0; i < poisonCases.length; i += 1) {
        const testCase = poisonCases[i]!;
        const { ctx, engine, internal } = createSoundHarness(5.0);

        expect(engine.playFire('ashlance')).toBe(true);
        ctx.currentTime = 5.01;
        expect(engine.playKill(false)).toBe(true);
        ctx.currentTime = 5.02;
        expect(engine.playHit({ isCrit: false, armorMitigated: false, impactTier: 'heavy' })).toBe(true);
        expect(internal.activeVoiceHandles.length, testCase.label).toBe(3);

        const healthyLive = internal.activeVoiceHandles[0]!;
        healthyLive.startedAtSec = 5.0;
        healthyLive.expiresAtSec = 6.0;
        const healthyLiveSrc = healthyLive.scheduledSources[0]!.source!;

        const normalExpired = internal.activeVoiceHandles[1]!;
        normalExpired.startedAtSec = 5.01;
        normalExpired.expiresAtSec = 5.04;
        const normalExpiredSrc = normalExpired.scheduledSources[0]!.source!;

        const poisoned = internal.activeVoiceHandles[2]!;
        const poisonedSrc = poisoned.scheduledSources[0]!.source!;
        testCase.poison(poisoned);

        ctx.currentTime = 5.05;
        const pruned = engine.pruneExpired();

        expect(pruned, testCase.label).toBe(2);
        expect(internal.activeVoiceHandles, testCase.label).toEqual([healthyLive]);
        expect(poisoned.inUse, testCase.label).toBe(false);
        expect(poisonedSrc.immediateStopCalls, testCase.label).toBeGreaterThanOrEqual(1);
        expect(poisonedSrc.disconnectCount, testCase.label).toBeGreaterThanOrEqual(1);

        // Normal expiry preserves releaseVoiceRecord(handle, false) (no immediate stop)
        expect(normalExpired.inUse, testCase.label).toBe(false);
        expect(normalExpiredSrc.immediateStopCalls, testCase.label).toBe(0);
        expect(normalExpiredSrc.disconnectCount, testCase.label).toBeGreaterThanOrEqual(1);

        // Healthy active voice stays intact
        expect(healthyLive.inUse, testCase.label).toBe(true);
        expect(healthyLiveSrc.immediateStopCalls, testCase.label).toBe(0);
        expect(healthyLiveSrc.disconnectCount, testCase.label).toBe(0);
        assertSoundPoolAccounting(internal);

        // Full drain later
        ctx.currentTime = 7.0;
        engine.pruneExpired();
        expect(internal.activeVoiceHandles.length, testCase.label).toBe(0);
        expect(internal.freeVoiceCount, testCase.label).toBe(internal.voiceRecordPool.length);
        expect(ctx.violations, testCase.label).toEqual([]);
        engine.dispose();
      }
    });

    it('immediately releases fading voices with poisoned fadeStartedAtSec/expiresAtSec/startedAtSec while preserving healthy fading voices', () => {
      const poisonCases: ReadonlyArray<{
        readonly label: string;
        readonly poison: (h: InternalSoundHandle) => void;
      }> = [
        { label: 'fadeStartedAtSec=NaN', poison: (h) => { h.fadeStartedAtSec = Number.NaN; } },
        { label: 'fadeStartedAtSec=+Infinity', poison: (h) => { h.fadeStartedAtSec = Number.POSITIVE_INFINITY; } },
        { label: 'fadeStartedAtSec=-Infinity', poison: (h) => { h.fadeStartedAtSec = Number.NEGATIVE_INFINITY; } },
        { label: 'fadeStartedAtSec<0', poison: (h) => { h.fadeStartedAtSec = -0.1; } },
        { label: 'fading expiresAtSec=NaN', poison: (h) => { h.expiresAtSec = Number.NaN; } },
        { label: 'fading expiresAtSec=+Infinity', poison: (h) => { h.expiresAtSec = Number.POSITIVE_INFINITY; } },
        { label: 'fading expiresAtSec=-Infinity', poison: (h) => { h.expiresAtSec = Number.NEGATIVE_INFINITY; } },
        { label: 'fading expiresAtSec<0', poison: (h) => { h.expiresAtSec = -0.1; } },
        {
          label: 'fading expiresAtSec<fadeStartedAtSec',
          poison: (h) => { h.expiresAtSec = h.fadeStartedAtSec - 0.001; },
        },
        { label: 'fading startedAtSec=NaN', poison: (h) => { h.startedAtSec = Number.NaN; } },
        { label: 'fading startedAtSec=+Infinity', poison: (h) => { h.startedAtSec = Number.POSITIVE_INFINITY; } },
        { label: 'fading startedAtSec<0', poison: (h) => { h.startedAtSec = -0.25; } },
      ];

      for (let i = 0; i < poisonCases.length; i += 1) {
        const testCase = poisonCases[i]!;
        const { ctx, engine, internal } = createSoundHarness(5.0);

        expect(engine.playFire('ashlance')).toBe(true);
        ctx.currentTime = 5.01;
        expect(engine.playKill(false)).toBe(true);
        const healthyFading = internal.activeVoiceHandles[0]!;
        const poisonedFading = internal.activeVoiceHandles[1]!;
        const healthySrc = healthyFading.scheduledSources[0]!.source!;
        const poisonedSrc = poisonedFading.scheduledSources[0]!.source!;

        internal.fadeOutVoiceRecord(healthyFading, 5.02);
        internal.fadeOutVoiceRecord(poisonedFading, 5.02);
        expect(internal.fadingVoiceHandles.length, testCase.label).toBe(2);

        testCase.poison(poisonedFading);

        ctx.currentTime = 5.022;
        const pruned = engine.pruneExpired();

        expect(pruned, testCase.label).toBe(1);
        expect(internal.fadingVoiceHandles, testCase.label).toEqual([healthyFading]);
        expect(poisonedFading.inUse, testCase.label).toBe(false);
        expect(poisonedSrc.immediateStopCalls, testCase.label).toBeGreaterThanOrEqual(1);
        expect(poisonedSrc.disconnectCount, testCase.label).toBeGreaterThanOrEqual(1);

        expect(healthyFading.inUse, testCase.label).toBe(true);
        expect(healthySrc.immediateStopCalls, testCase.label).toBe(0);
        expect(healthySrc.disconnectCount, testCase.label).toBe(0);
        assertSoundPoolAccounting(internal);

        ctx.currentTime = 5.1;
        engine.pruneExpired();
        expect(internal.fadingVoiceHandles.length, testCase.label).toBe(0);
        expect(internal.freeVoiceCount, testCase.label).toBe(internal.voiceRecordPool.length);
        expect(ctx.violations, testCase.label).toEqual([]);
        engine.dispose();
      }
    });

    it('handles non-finite or negative nowSec safely: heals poisoned voices without dropping healthy active or fading voices', () => {
      const badTimes = [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -1];

      for (let i = 0; i < badTimes.length; i += 1) {
        const badNow = badTimes[i]!;
        const { ctx, engine, internal } = createSoundHarness(5.0);

        expect(engine.playFire('ashlance')).toBe(true);
        ctx.currentTime = 5.01;
        expect(engine.playKill(false)).toBe(true);
        ctx.currentTime = 5.02;
        expect(engine.playHit({ isCrit: false, armorMitigated: false, impactTier: 'heavy' })).toBe(true);
        ctx.currentTime = 5.03;
        expect(engine.playUpgradeSelect({ rarity: 'relic' })).toBe(true);

        const healthyActive = internal.activeVoiceHandles[0]!;
        healthyActive.expiresAtSec = 6.0;
        const poisonedActive = internal.activeVoiceHandles[1]!;
        const healthyFading = internal.activeVoiceHandles[2]!;
        const poisonedFading = internal.activeVoiceHandles[3]!;

        internal.fadeOutVoiceRecord(healthyFading, 5.035);
        internal.fadeOutVoiceRecord(poisonedFading, 5.035);

        poisonedActive.expiresAtSec = Number.POSITIVE_INFINITY;
        poisonedFading.fadeStartedAtSec = Number.NaN;

        internal.pruneExpiredVoices(badNow);

        expect(internal.activeVoiceHandles, `nowSec=${String(badNow)}`).toEqual([healthyActive]);
        expect(internal.fadingVoiceHandles, `nowSec=${String(badNow)}`).toEqual([healthyFading]);
        expect(poisonedActive.inUse, `nowSec=${String(badNow)}`).toBe(false);
        expect(poisonedFading.inUse, `nowSec=${String(badNow)}`).toBe(false);
        assertSoundPoolAccounting(internal);
        expect(ctx.violations, `nowSec=${String(badNow)}`).toEqual([]);
        engine.dispose();
      }
    });

    it('always prioritizes poisoned handles in betPre, findPre, and findOldestFadingVoiceHandle regardless of priority or order', () => {
      const { ctx, engine, internal } = createSoundHarness(5.0, 4);

      expect(engine.playFire('ashlance')).toBe(true);
      ctx.currentTime = 5.01;
      expect(engine.playKill(false)).toBe(true);
      ctx.currentTime = 5.02;
      expect(engine.playHit({ isCrit: false, armorMitigated: false, impactTier: 'heavy' })).toBe(true);

      const healthyLow = internal.activeVoiceHandles[0]!;
      healthyLow.priority = 1;
      healthyLow.startedAtSec = 5.0;
      healthyLow.expiresAtSec = 6.0;

      const poisonedHigh = internal.activeVoiceHandles[2]!;
      poisonedHigh.priority = 4;
      poisonedHigh.startedAtSec = 5.02;
      poisonedHigh.expiresAtSec = Number.POSITIVE_INFINITY;

      // betPre MUST prefer poisonedHigh over healthyLow in both argument orders
      expect(internal.betPre(poisonedHigh, healthyLow)).toBe(true);
      expect(internal.betPre(healthyLow, poisonedHigh)).toBe(false);

      // findPre(1) MUST select poisonedHigh even though poisonedHigh.priority (4) >= incoming priority (1)
      expect(internal.findPre(1)).toBe(poisonedHigh);

      // Same check with NaN startedAtSec
      poisonedHigh.startedAtSec = Number.NaN;
      poisonedHigh.expiresAtSec = 6.0;
      expect(internal.betPre(poisonedHigh, healthyLow)).toBe(true);
      expect(internal.betPre(healthyLow, poisonedHigh)).toBe(false);
      expect(internal.findPre(1)).toBe(poisonedHigh);

      // findOldestFadingVoiceHandle MUST pick poisoned fading handle even when placed after healthy older handle
      const fadeHealthy = internal.activeVoiceHandles[0]!;
      const fadePoisoned = internal.activeVoiceHandles[1]!;
      internal.fadeOutVoiceRecord(fadeHealthy, 5.03);
      internal.fadeOutVoiceRecord(fadePoisoned, 5.04);
      fadePoisoned.expiresAtSec = Number.POSITIVE_INFINITY;
      expect(internal.findOldestFadingVoiceHandle()).toBe(fadePoisoned);

      fadePoisoned.expiresAtSec = 5.1;
      fadePoisoned.fadeStartedAtSec = Number.NaN;
      expect(internal.findOldestFadingVoiceHandle()).toBe(fadePoisoned);

      expect(ctx.violations).toEqual([]);
      engine.dispose();

      // Verify maxVoices >= 8 over-budget branch of findPre prioritizes poisoned non-overbudget voice over healthy over-budget voice
      const budgetHarness = createSoundHarness(5.0, 8);
      for (let i = 0; i < 5; i += 1) {
        budgetHarness.ctx.currentTime = 5.0 + i * 0.15;
        expect(budgetHarness.engine.playFire('ashlance')).toBe(true);
        const newest = budgetHarness.internal.activeVoiceHandles[budgetHarness.internal.activeVoiceHandles.length - 1]!;
        newest.expiresAtSec = 20.0;
      }
      budgetHarness.ctx.currentTime = 5.8;
      expect(budgetHarness.engine.playUpgradeSelect({ rarity: 'relic' })).toBe(true);
      const handles = budgetHarness.internal.activeVoiceHandles;
      expect(handles.length).toBe(6);
      const budgetPoisoned = handles[handles.length - 1]!;
      budgetPoisoned.priority = 4;
      budgetPoisoned.expiresAtSec = Number.POSITIVE_INFINITY;
      expect(budgetHarness.internal.findPre(2)).toBe(budgetPoisoned);
      expect(budgetHarness.ctx.violations).toEqual([]);
      budgetHarness.engine.dispose();
    });

    it('recovers from full voice pool saturation caused by poisoned timestamps on next play/prune', () => {
      const { ctx, engine, internal } = createSoundHarness(5.0, 4);

      expect(engine.playFire('ashlance')).toBe(true);
      ctx.currentTime = 5.01;
      expect(engine.playKill(false)).toBe(true);
      ctx.currentTime = 5.02;
      expect(engine.playHit({ isCrit: false, armorMitigated: false, impactTier: 'heavy' })).toBe(true);
      ctx.currentTime = 5.03;
      expect(engine.playUpgradeSelect({ rarity: 'relic' })).toBe(true);
      expect(internal.activeVoiceHandles.length).toBe(4);

      // Poison ALL 4 slots so naive comparisons can never expire them
      internal.activeVoiceHandles[0]!.expiresAtSec = Number.NaN;
      internal.activeVoiceHandles[1]!.expiresAtSec = Number.POSITIVE_INFINITY;
      internal.activeVoiceHandles[2]!.startedAtSec = Number.NaN;
      internal.activeVoiceHandles[3]!.startedAtSec = Number.POSITIVE_INFINITY;

      ctx.currentTime = 100.0;
      // Normal playFire MUST prune all 4 poisoned slots and succeed without throttling!
      expect(engine.playFire('ashlance')).toBe(true);
      expect(internal.activeVoiceHandles.length).toBe(1);
      expect(engine.getTelemetry().throttledCount).toBe(0);
      assertSoundPoolAccounting(internal);
      expect(ctx.violations).toEqual([]);
      engine.dispose();
    });
  });
});
