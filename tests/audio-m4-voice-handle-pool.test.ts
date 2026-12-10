import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MAX_VOICES, ProceduralSoundEngine } from '../src/audio/soundEngine.ts';
import type { SoundEngineEvent } from '../src/audio/soundEngine.ts';
import type { MusicStateInput } from '../src/audio/musicEngine.ts';
import type {
  AudioBufferLike,
  AudioBufferSourceNodeLike,
  AudioContextLike,
  AudioContextStateLike,
  AudioEndedHandler,
  AudioNodeLike,
  AudioParamLike,
  BiquadFilterNodeLike,
  DynamicsCompressorNodeLike,
  GainNodeLike,
  OscillatorNodeLike,
  TurretDelivery,
} from '../src/audio/types.ts';
import type { BossAbilityKind, BossAbilityPhase, SimEvent } from '../src/sim/types.ts';

type OpKind = 'set' | 'lin' | 'exp' | 'cancel';

interface RecordedOp {
  readonly op: OpKind;
  readonly value: number;
  readonly time: number;
}

interface InternalSourceSlot {
  kind: 'oscillator' | 'buffer';
  source: OscillatorNodeLike | AudioBufferSourceNodeLike | null;
  startTime: number;
  stopTime: number;
  bufferOffset: number;
  ended: boolean;
  generation: number;
  readonly onEnded: (this: unknown, ev?: unknown) => void;
}

interface InternalEnvelopeSlot {
  gainNode: GainNodeLike | null;
  startTime: number;
  attackEnd: number;
  sustainEnd: number;
  expEnd: number;
  endTime: number;
  peakGain: number;
}

interface InternalVoiceHandle {
  tag: string;
  category: number;
  priority: number;
  startedAtSec: number;
  expiresAtSec: number;
  fadeStartedAtSec: number;
  fadeExpiresAtSec: number;
  generation: number;
  released: boolean;
  fading: boolean;
  inPool: boolean;
  remainingSources: number;
  sourceCount: number;
  envelopeCount: number;
  readonly nodes: AudioNodeLike[];
  readonly sources: InternalSourceSlot[];
  readonly envelopes: InternalEnvelopeSlot[];
  release(stopSources?: boolean): void;
  fadeOutAndRelease(fadeStartSec: number): boolean;
}

interface InternalSoundEngineView {
  readonly maxVoices: number;
  readonly maxVoiceHandlePoolSize: number;
  readonly activeVoiceHandles: InternalVoiceHandle[];
  readonly fadingVoiceHandles: InternalVoiceHandle[];
  readonly freeVoiceHandlePool: InternalVoiceHandle[];
  activeBossClimaxHandle: InternalVoiceHandle | null;
  activeBossClimaxGeneration: number;
  whiteNoiseBuffer: AudioBufferLike | null;
  pinkNoiseBuffer: AudioBufferLike | null;
  readonly preparedSlotScratch: {
    throttleKey: string;
    throttleMs: number;
    priority: 1 | 2 | 3 | 4;
    nowSec: number;
    nowMs: number;
    preemptCandidate: InternalVoiceHandle | null;
  };
  acquireVoiceHandle(): InternalVoiceHandle;
  commitVoice(handle: InternalVoiceHandle, slot: InternalSoundEngineView['preparedSlotScratch']): boolean;
  resetAndRecycleVoiceHandle(handle: InternalVoiceHandle): void;
}

class PoolTestAudioParam implements AudioParamLike {
  value: number;
  readonly ops: RecordedOp[] = [];
  private lastVal: number;
  private lastTime: number | null = null;
  private readonly label: string;
  private readonly onViolation: (msg: string) => void;

  constructor(label: string, initial: number, onViolation: (msg: string) => void) {
    this.label = label;
    this.value = initial;
    this.lastVal = initial;
    this.onViolation = onViolation;
  }

  setValueAtTime(v: number, t: number): void {
    if (!Number.isFinite(v) || !Number.isFinite(t) || t < 0) {
      const msg = `${this.label}.setValueAtTime invalid (${v}, ${t})`;
      this.onViolation(msg);
      throw new RangeError(msg);
    }
    this.ops.push({ op: 'set', value: v, time: t });
    this.value = v;
    this.lastVal = v;
    this.lastTime = t;
  }

  linearRampToValueAtTime(v: number, t: number): void {
    if (!Number.isFinite(v) || !Number.isFinite(t) || t < 0) {
      const msg = `${this.label}.linearRampToValueAtTime invalid (${v}, ${t})`;
      this.onViolation(msg);
      throw new RangeError(msg);
    }
    if (this.lastTime !== null && t < this.lastTime) {
      const msg = `${this.label}.linearRampToValueAtTime decreasing time (${this.lastTime} -> ${t})`;
      this.onViolation(msg);
      throw new RangeError(msg);
    }
    this.ops.push({ op: 'lin', value: v, time: t });
    this.value = v;
    this.lastVal = v;
    this.lastTime = t;
  }

  exponentialRampToValueAtTime(v: number, t: number): void {
    if (!Number.isFinite(v) || v < 0.0001) {
      const msg = `${this.label}.exponentialRampToValueAtTime target < 0.0001 (${v})`;
      this.onViolation(msg);
      throw new RangeError(msg);
    }
    if (!Number.isFinite(this.lastVal) || this.lastVal <= 0) {
      const msg = `${this.label}.exponentialRampToValueAtTime start <= 0 (${this.lastVal})`;
      this.onViolation(msg);
      throw new RangeError(msg);
    }
    if (!Number.isFinite(t) || t < 0) {
      const msg = `${this.label}.exponentialRampToValueAtTime invalid time (${t})`;
      this.onViolation(msg);
      throw new RangeError(msg);
    }
    if (this.lastTime !== null && t <= this.lastTime) {
      const msg = `${this.label}.exponentialRampToValueAtTime non-increasing time (${this.lastTime} -> ${t})`;
      this.onViolation(msg);
      throw new RangeError(msg);
    }
    this.ops.push({ op: 'exp', value: v, time: t });
    this.value = v;
    this.lastVal = v;
    this.lastTime = t;
  }

  cancelScheduledValues(t: number): void {
    if (!Number.isFinite(t) || t < 0) {
      const msg = `${this.label}.cancelScheduledValues invalid time (${t})`;
      this.onViolation(msg);
      throw new RangeError(msg);
    }
    this.ops.push({ op: 'cancel', value: Number.NaN, time: t });
    this.lastTime = null;
  }
}

class PoolTestNode implements AudioNodeLike {
  disconnectCount = 0;

  connect(dest: AudioNodeLike): AudioNodeLike {
    return dest;
  }

  disconnect(): void {
    this.disconnectCount += 1;
  }
}

class PoolTestGainNode extends PoolTestNode implements GainNodeLike {
  readonly gain: PoolTestAudioParam;

  constructor(label: string, onViolation: (msg: string) => void) {
    super();
    this.gain = new PoolTestAudioParam(`${label}.gain`, 1, onViolation);
  }
}

class PoolTestFilterNode extends PoolTestNode implements BiquadFilterNodeLike {
  type: BiquadFilterType = 'lowpass';
  readonly frequency: PoolTestAudioParam;
  readonly Q: PoolTestAudioParam;

  constructor(label: string, onViolation: (msg: string) => void) {
    super();
    this.frequency = new PoolTestAudioParam(`${label}.frequency`, 350, onViolation);
    this.Q = new PoolTestAudioParam(`${label}.Q`, 1, onViolation);
  }
}

class PoolTestCompressorNode extends PoolTestNode implements DynamicsCompressorNodeLike {
  readonly threshold: PoolTestAudioParam;
  readonly knee: PoolTestAudioParam;
  readonly ratio: PoolTestAudioParam;
  readonly attack: PoolTestAudioParam;
  readonly release: PoolTestAudioParam;

  constructor(onViolation: (msg: string) => void) {
    super();
    this.threshold = new PoolTestAudioParam('comp.threshold', -24, onViolation);
    this.knee = new PoolTestAudioParam('comp.knee', 30, onViolation);
    this.ratio = new PoolTestAudioParam('comp.ratio', 12, onViolation);
    this.attack = new PoolTestAudioParam('comp.attack', 0.003, onViolation);
    this.release = new PoolTestAudioParam('comp.release', 0.25, onViolation);
  }
}

class PoolTestBuffer implements AudioBufferLike {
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

interface PoolTestSource extends PoolTestNode {
  onended: AudioEndedHandler | null;
  startedAt: number | null;
  stoppedAt: number | null;
  stopCalls: number;
  throwOnStart: boolean;
  throwOnStop: boolean;
  triggerEnded(): void;
}

class PoolTestOscillator extends PoolTestNode implements OscillatorNodeLike, PoolTestSource {
  type: OscillatorType = 'sine';
  readonly frequency: PoolTestAudioParam;
  onended: AudioEndedHandler | null = null;
  startedAt: number | null = null;
  stoppedAt: number | null = null;
  stopCalls = 0;
  throwOnStart = false;
  throwOnStop = false;
  private endedFired = false;
  private readonly label: string;
  private readonly getCurrentTime: () => number;
  private readonly isSyncEndOnPastStop: () => boolean;
  private readonly onSourceViolation: (msg: string) => void;

  constructor(
    label: string,
    getCurrentTime: () => number,
    isSyncEndOnPastStop: () => boolean,
    onParamViolation: (msg: string) => void,
    onSourceViolation: (msg: string) => void,
  ) {
    super();
    this.label = label;
    this.getCurrentTime = getCurrentTime;
    this.isSyncEndOnPastStop = isSyncEndOnPastStop;
    this.frequency = new PoolTestAudioParam(`${label}.frequency`, 440, onParamViolation);
    this.onSourceViolation = onSourceViolation;
  }

  start(when = 0): void {
    if (this.throwOnStart) {
      throw new Error(`Injected osc start throw on ${this.label}`);
    }
    if (!Number.isFinite(when) || when < 0) {
      const msg = `${this.label}.start invalid time (${when})`;
      this.onSourceViolation(msg);
      throw new RangeError(msg);
    }
    this.startedAt = when;
  }

  stop(when?: number): void {
    this.stopCalls += 1;
    if (this.throwOnStop) {
      throw new Error(`Injected osc stop throw on ${this.label}`);
    }
    if (when !== undefined) {
      if (!Number.isFinite(when) || when < 0) {
        const msg = `${this.label}.stop invalid time (${when})`;
        this.onSourceViolation(msg);
        throw new RangeError(msg);
      }
      if (this.startedAt !== null && when < this.startedAt) {
        const msg = `${this.label}.stop(${when}) < start(${this.startedAt})`;
        this.onSourceViolation(msg);
        throw new RangeError(msg);
      }
      this.stoppedAt = when;
      if (this.isSyncEndOnPastStop() && when <= this.getCurrentTime()) {
        this.triggerEnded();
      }
    }
  }

  triggerEnded(): void {
    if (this.endedFired) {
      return;
    }
    this.endedFired = true;
    const handler = this.onended;
    if (handler !== null) {
      (handler as () => void)();
    }
  }
}

class PoolTestBufferSource
  extends PoolTestNode
  implements AudioBufferSourceNodeLike, PoolTestSource
{
  buffer: AudioBufferLike | null = null;
  loop = false;
  onended: AudioEndedHandler | null = null;
  startedAt: number | null = null;
  stoppedAt: number | null = null;
  stopCalls = 0;
  throwOnStart = false;
  throwOnStop = false;
  private endedFired = false;
  private readonly label: string;
  private readonly getCurrentTime: () => number;
  private readonly isSyncEndOnPastStop: () => boolean;
  private readonly onSourceViolation: (msg: string) => void;

  constructor(
    label: string,
    getCurrentTime: () => number,
    isSyncEndOnPastStop: () => boolean,
    onSourceViolation: (msg: string) => void,
  ) {
    super();
    this.label = label;
    this.getCurrentTime = getCurrentTime;
    this.isSyncEndOnPastStop = isSyncEndOnPastStop;
    this.onSourceViolation = onSourceViolation;
  }

  start(when = 0, offset?: number): void {
    if (this.throwOnStart) {
      throw new Error(`Injected buf start throw on ${this.label}`);
    }
    if (!Number.isFinite(when) || when < 0) {
      const msg = `${this.label}.start invalid time (${when})`;
      this.onSourceViolation(msg);
      throw new RangeError(msg);
    }
    if (offset !== undefined && (!Number.isFinite(offset) || offset < 0)) {
      const msg = `${this.label}.start invalid offset (${offset})`;
      this.onSourceViolation(msg);
      throw new RangeError(msg);
    }
    this.startedAt = when;
  }

  stop(when?: number): void {
    this.stopCalls += 1;
    if (this.throwOnStop) {
      throw new Error(`Injected buf stop throw on ${this.label}`);
    }
    if (when !== undefined) {
      if (!Number.isFinite(when) || when < 0) {
        const msg = `${this.label}.stop invalid time (${when})`;
        this.onSourceViolation(msg);
        throw new RangeError(msg);
      }
      if (this.startedAt !== null && when < this.startedAt) {
        const msg = `${this.label}.stop(${when}) < start(${this.startedAt})`;
        this.onSourceViolation(msg);
        throw new RangeError(msg);
      }
      this.stoppedAt = when;
      if (this.isSyncEndOnPastStop() && when <= this.getCurrentTime()) {
        this.triggerEnded();
      }
    }
  }

  triggerEnded(): void {
    if (this.endedFired) {
      return;
    }
    this.endedFired = true;
    const handler = this.onended;
    if (handler !== null) {
      (handler as () => void)();
    }
  }
}

class PoolTestAudioContext implements AudioContextLike {
  state: AudioContextStateLike = 'running';
  currentTime = 1.0;
  syncEndOnPastStop = false;
  readonly sampleRate = 44100;
  readonly destination = new PoolTestNode();

  readonly oscs: PoolTestOscillator[] = [];
  readonly bufs: PoolTestBufferSource[] = [];
  readonly gains: PoolTestGainNode[] = [];
  readonly filters: PoolTestFilterNode[] = [];
  readonly compressors: PoolTestCompressorNode[] = [];
  readonly buffers: PoolTestBuffer[] = [];
  readonly allSources: PoolTestSource[] = [];
  readonly voiceNodes: PoolTestNode[] = [];
  readonly paramViolations: string[] = [];
  readonly sourceViolations: string[] = [];

  throwOnOscIndex: number | null = null;
  throwOnGainIndex: number | null = null;
  throwOnFilterIndex: number | null = null;
  throwOnBufIndex: number | null = null;
  onSourceCreated?: (source: PoolTestSource, index: number) => void;

  private graphInitialized = false;
  private oscCallCount = 0;
  private gainCallCount = 0;
  private filterCallCount = 0;
  private bufCallCount = 0;

  markGraphInitialized(): void {
    this.graphInitialized = true;
    this.oscCallCount = 0;
    this.gainCallCount = 0;
    this.filterCallCount = 0;
    this.bufCallCount = 0;
  }

  resetFaultCounters(): void {
    this.oscCallCount = 0;
    this.gainCallCount = 0;
    this.filterCallCount = 0;
    this.bufCallCount = 0;
    this.throwOnOscIndex = null;
    this.throwOnGainIndex = null;
    this.throwOnFilterIndex = null;
    this.throwOnBufIndex = null;
    this.onSourceCreated = undefined;
  }

  advanceTime(deltaSec: number): void {
    this.currentTime += deltaSec;
  }

  triggerAllEnded(): void {
    for (let i = 0; i < this.allSources.length; i += 1) {
      this.allSources[i]!.triggerEnded();
    }
  }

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
    const idx = this.oscCallCount;
    this.oscCallCount += 1;
    if (this.graphInitialized && this.throwOnOscIndex !== null && idx === this.throwOnOscIndex) {
      throw new Error(`Injected createOscillator throw at ${idx}`);
    }
    const node = new PoolTestOscillator(
      `osc[${this.oscs.length}]`,
      () => this.currentTime,
      () => this.syncEndOnPastStop,
      (m) => this.paramViolations.push(m),
      (m) => this.sourceViolations.push(m),
    );
    this.oscs.push(node);
    this.allSources.push(node);
    if (this.graphInitialized) {
      this.voiceNodes.push(node);
      this.onSourceCreated?.(node, this.allSources.length - 1);
    }
    return node;
  }

  createGain(): GainNodeLike {
    const idx = this.gainCallCount;
    this.gainCallCount += 1;
    if (this.graphInitialized && this.throwOnGainIndex !== null && idx === this.throwOnGainIndex) {
      throw new Error(`Injected createGain throw at ${idx}`);
    }
    const node = new PoolTestGainNode(`gain[${this.gains.length}]`, (m) =>
      this.paramViolations.push(m),
    );
    this.gains.push(node);
    if (this.graphInitialized) {
      this.voiceNodes.push(node);
    }
    return node;
  }

  createBiquadFilter(): BiquadFilterNodeLike {
    const idx = this.filterCallCount;
    this.filterCallCount += 1;
    if (
      this.graphInitialized &&
      this.throwOnFilterIndex !== null &&
      idx === this.throwOnFilterIndex
    ) {
      throw new Error(`Injected createBiquadFilter throw at ${idx}`);
    }
    const node = new PoolTestFilterNode(`filter[${this.filters.length}]`, (m) =>
      this.paramViolations.push(m),
    );
    this.filters.push(node);
    if (this.graphInitialized) {
      this.voiceNodes.push(node);
    }
    return node;
  }

  createBuffer(_ch: number, len: number, sr: number): AudioBufferLike {
    const buf = new PoolTestBuffer(len, sr);
    this.buffers.push(buf);
    return buf;
  }

  createBufferSource(): AudioBufferSourceNodeLike {
    const idx = this.bufCallCount;
    this.bufCallCount += 1;
    if (this.graphInitialized && this.throwOnBufIndex !== null && idx === this.throwOnBufIndex) {
      throw new Error(`Injected createBufferSource throw at ${idx}`);
    }
    const node = new PoolTestBufferSource(
      `buf[${this.bufs.length}]`,
      () => this.currentTime,
      () => this.syncEndOnPastStop,
      (m) => this.sourceViolations.push(m),
    );
    this.bufs.push(node);
    this.allSources.push(node);
    if (this.graphInitialized) {
      this.voiceNodes.push(node);
      this.onSourceCreated?.(node, this.allSources.length - 1);
    }
    return node;
  }

  createDynamicsCompressor(): DynamicsCompressorNodeLike {
    const node = new PoolTestCompressorNode((m) => this.paramViolations.push(m));
    this.compressors.push(node);
    return node;
  }
}

function createHarness(options: { maxVoices?: number; seed?: number } = {}) {
  const ctx = new PoolTestAudioContext();
  const engine = new ProceduralSoundEngine({
    contextFactory: () => ctx,
    maxVoices: options.maxVoices,
    seed: options.seed ?? 0x41b00,
  });
  engine.unlock();
  expect(ctx.gains.length).toBe(2);
  expect(ctx.compressors.length).toBe(1);
  expect(ctx.buffers.length).toBe(2);
  ctx.markGraphInitialized();
  const internal = engine as unknown as InternalSoundEngineView;
  return { ctx, engine, internal };
}

function assertPoolHasZeroRetainedNodes(internal: InternalSoundEngineView, contextLabel: string): void {
  const pool = internal.freeVoiceHandlePool;
  expect(pool.length, `${contextLabel}: pool size <= cap`).toBeLessThanOrEqual(
    internal.maxVoiceHandlePoolSize,
  );
  for (let i = 0; i < pool.length; i += 1) {
    const handle = pool[i]!;
    expect(handle.released, `${contextLabel}: pool[${i}].released`).toBe(true);
    expect(handle.fading, `${contextLabel}: pool[${i}].fading`).toBe(false);
    expect(handle.inPool, `${contextLabel}: pool[${i}].inPool`).toBe(true);
    expect(handle.tag, `${contextLabel}: pool[${i}].tag`).toBe('');
    expect(handle.sourceCount, `${contextLabel}: pool[${i}].sourceCount`).toBe(0);
    expect(handle.envelopeCount, `${contextLabel}: pool[${i}].envelopeCount`).toBe(0);
    expect(handle.remainingSources, `${contextLabel}: pool[${i}].remainingSources`).toBe(0);
    expect(handle.nodes.length, `${contextLabel}: pool[${i}].nodes.length`).toBe(0);
    for (let s = 0; s < handle.sources.length; s += 1) {
      const slot = handle.sources[s]!;
      expect(slot.source, `${contextLabel}: pool[${i}].sources[${s}].source`).toBeNull();
      expect(slot.ended, `${contextLabel}: pool[${i}].sources[${s}].ended`).toBe(true);
      expect(slot.generation, `${contextLabel}: pool[${i}].sources[${s}].generation`).toBe(0);
    }
    for (let e = 0; e < handle.envelopes.length; e += 1) {
      const env = handle.envelopes[e]!;
      expect(env.gainNode, `${contextLabel}: pool[${i}].envelopes[${e}].gainNode`).toBeNull();
    }
  }
}

function extractMethodBody(source: string, methodSignaturePrefix: string): string {
  const needle = `\n  ${methodSignaturePrefix}`;
  const start = source.indexOf(needle);
  if (start === -1) {
    throw new Error(`Method signature not found: ${methodSignaturePrefix}`);
  }
  const openBrace = source.indexOf('{', start);
  if (openBrace === -1) {
    throw new Error(`Opening brace not found for: ${methodSignaturePrefix}`);
  }
  let depth = 0;
  for (let i = openBrace; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        return source.slice(start, i + 1);
      }
    }
  }
  throw new Error(`Unclosed method body for: ${methodSignaturePrefix}`);
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('M4.1-B Zero-GC Voice Handle Object Pooling', () => {
  it('reuses a single pooled ActiveVoiceHandle and pre-bound slot callbacks across 500 consecutive voices with zero retained WebAudio nodes and strict pool bounds', () => {
    const { ctx, engine, internal } = createHarness({ maxVoices: MAX_VOICES, seed: 0x41b01 });

    // Default maxVoices=16 -> Math.max(48, 16 + 32 + 4) = 52
    expect(internal.maxVoiceHandlePoolSize).toBe(52);

    const seenHandles = new Set<InternalVoiceHandle>();
    const seenSlot0Callbacks = new Set<unknown>();
    let prevGeneration = 0;

    for (let i = 0; i < 500; i += 1) {
      ctx.advanceTime(2.0);
      const srcStart = ctx.allSources.length;
      let played = false;
      const mode = i % 6;
      if (mode === 0) {
        played = engine.playFire('ridgebreaker');
      } else if (mode === 1) {
        played = engine.playHit({ isCrit: true, armorMitigated: false, damage: 72 });
      } else if (mode === 2) {
        played = engine.playMortarDetonate(110);
      } else if (mode === 3) {
        played = engine.playBossWarningHorn('ironspine_horn');
      } else if (mode === 4) {
        played = engine.playBossSpawn('molten_siren');
      } else {
        played = engine.playKill(false);
      }
      expect(played, `voice #${i} (mode ${mode}) must play`).toBe(true);
      expect(internal.activeVoiceHandles.length).toBe(1);

      const handle = internal.activeVoiceHandles[0]!;
      seenHandles.add(handle);
      expect(handle.generation).toBeGreaterThan(prevGeneration);
      prevGeneration = handle.generation;
      expect(handle.sources.length).toBeGreaterThan(0);
      seenSlot0Callbacks.add(handle.sources[0]!.onEnded);

      // End all sources naturally -> recycles handle into freeVoiceHandlePool
      for (let s = srcStart; s < ctx.allSources.length; s += 1) {
        ctx.allSources[s]!.triggerEnded();
      }
      expect(internal.activeVoiceHandles.length).toBe(0);
      expect(internal.freeVoiceHandlePool.length).toBe(1);
      assertPoolHasZeroRetainedNodes(internal, `after voice #${i}`);
    }

    // Across 500 consecutive voices: EXACTLY 1 PooledVoiceHandle and 1 slot[0].onEnded closure allocated!
    expect(seenHandles.size).toBe(1);
    expect(seenSlot0Callbacks.size).toBe(1);
    expect(engine.getTelemetry().playedCount).toBe(500);
    expect(ctx.paramViolations).toEqual([]);
    expect(ctx.sourceViolations).toEqual([]);

    // Pool capacity formula checks across small (4 -> 48) and large (64 -> 100) maxVoices
    const small = createHarness({ maxVoices: 4, seed: 0x41b02 });
    expect(small.internal.maxVoiceHandlePoolSize).toBe(48);
    // Synthetically push beyond cap and confirm freeVoiceHandlePool strictly respects cap
    const extras: InternalVoiceHandle[] = [];
    for (let i = 0; i < 60; i += 1) {
      extras.push(small.internal.acquireVoiceHandle());
    }
    for (let i = 0; i < extras.length; i += 1) {
      small.internal.resetAndRecycleVoiceHandle(extras[i]!);
    }
    expect(small.internal.freeVoiceHandlePool.length).toBe(48);
    assertPoolHasZeroRetainedNodes(small.internal, 'small cap overflow');
    small.engine.dispose();
    expect(small.internal.freeVoiceHandlePool.length).toBe(0);

    const large = createHarness({ maxVoices: 64, seed: 0x41b03 });
    expect(large.internal.maxVoiceHandlePoolSize).toBe(100);
    large.engine.dispose();
    expect(large.internal.freeVoiceHandlePool.length).toBe(0);

    // dispose() clears freeVoiceHandlePool and releases every pooled slot/envelope reference
    const pooledRef = internal.freeVoiceHandlePool[0]!;
    engine.dispose();
    expect(internal.freeVoiceHandlePool.length).toBe(0);
    expect(pooledRef.inPool).toBe(false);
    expect(pooledRef.sources.length).toBe(0);
    expect(pooledRef.envelopes.length).toBe(0);
    expect(pooledRef.nodes.length).toBe(0);
  });

  it('ignores stale/rogue onended callbacks firing on old sources AFTER handle recycle without releasing or corrupting the new voice', () => {
    const { ctx, engine, internal } = createHarness({ maxVoices: MAX_VOICES, seed: 0x41b10 });

    // 1. Play 13-source playBossClimaxDeath -> acquires handle H (gen 1)
    const oldSrcStart = ctx.allSources.length;
    expect(engine.playBossClimaxDeath()).toBe(true);
    expect(internal.activeVoiceHandles.length).toBe(1);
    const handle = internal.activeVoiceHandles[0]!;
    const gen1 = handle.generation;
    expect(handle.sourceCount).toBe(13);

    const oldSource0 = ctx.allSources[oldSrcStart]!;
    const oldSource5 = ctx.allSources[oldSrcStart + 5]!;
    const savedOldCb0 = oldSource0.onended as ((this: unknown, ev?: unknown) => void) | null;
    const savedOldCb5 = oldSource5.onended as ((this: unknown, ev?: unknown) => void) | null;
    expect(savedOldCb0).not.toBeNull();
    expect(savedOldCb5).not.toBeNull();

    // 2. End voice #1 via clock expiry (simulating natural prune without onended) -> H returns to pool (gen incremented)
    ctx.advanceTime(3.0);
    expect(engine.getTelemetry().activeVoices).toBe(0);
    expect(internal.freeVoiceHandlePool.length).toBe(1);
    expect(internal.freeVoiceHandlePool[0]).toBe(handle);
    expect(handle.generation).toBeGreaterThan(gen1);
    expect(oldSource0.onended).toBeNull();
    expect(oldSource5.onended).toBeNull();

    // 2b. Rogue bare callbacks firing WHILE handle sits in pool MUST be safely ignored
    savedOldCb0!();
    savedOldCb5!();
    savedOldCb0!.call(oldSource0, { target: oldSource0 });
    expect(internal.freeVoiceHandlePool.length).toBe(1);
    assertPoolHasZeroRetainedNodes(internal, 'after in-pool rogue callbacks');

    // 3. Play 2-source playFire -> recycles the EXACT SAME handle H (gen incremented again!)
    const newSrcStart = ctx.allSources.length;
    expect(engine.playFire('ridgebreaker')).toBe(true);
    expect(internal.activeVoiceHandles.length).toBe(1);
    expect(internal.activeVoiceHandles[0]).toBe(handle);
    expect(handle.tag).toBe('fire:heavy_cannon');
    expect(handle.sourceCount).toBe(2);
    expect(handle.remainingSources).toBe(2);
    expect(handle.generation).toBeGreaterThan(gen1 + 1);

    const newSource0 = ctx.allSources[newSrcStart]!;
    const newSource1 = ctx.allSources[newSrcStart + 1]!;
    const newNodesBefore = handle.nodes.slice();

    // 4. Fire EVERY form of stale/rogue callback from voice #1 AFTER handle recycle into voice #2:
    // (a) oldSource0.triggerEnded() -> onended was cleared to null
    oldSource0.triggerEnded();
    // (b) savedOldCb0 invoked with oldSource0 as `this` (real WebAudio EventHandler dispatch)
    savedOldCb0!.call(oldSource0);
    // (c) savedOldCb0 invoked with `{ target: oldSource0 }` Event payload
    savedOldCb0!({ target: oldSource0 });
    // (d) savedOldCb0 invoked with both `this = oldSource0` and `{ target: oldSource0 }`
    savedOldCb0!.call(oldSource0, { target: oldSource0 });
    // (e) savedOldCb5 (unused higher slot on voice #2) invoked bare with NO `this` and NO `ev`
    savedOldCb5!();
    savedOldCb5!.call(oldSource5, { target: oldSource5 });

    // Voice #2 MUST be 100% untouched!
    expect(internal.activeVoiceHandles.length).toBe(1);
    expect(internal.activeVoiceHandles[0]).toBe(handle);
    expect(handle.released).toBe(false);
    expect(handle.remainingSources).toBe(2);
    expect(newSource0.disconnectCount).toBe(0);
    expect(newSource1.disconnectCount).toBe(0);
    expect(newSource0.onended).not.toBeNull();
    expect(newSource1.onended).not.toBeNull();
    for (let i = 0; i < newNodesBefore.length; i += 1) {
      expect((newNodesBefore[i] as PoolTestNode).disconnectCount).toBe(0);
    }

    // 5. Legitimate onended on voice #2's actual sources still cleanly releases & recycles handle H!
    newSource0.triggerEnded();
    expect(handle.remainingSources).toBe(1);
    expect(internal.activeVoiceHandles.length).toBe(1);
    expect(newSource0.disconnectCount).toBe(1);
    expect(newSource1.disconnectCount).toBe(0);

    newSource1.triggerEnded();
    expect(internal.activeVoiceHandles.length).toBe(0);
    expect(internal.freeVoiceHandlePool.length).toBe(1);
    expect(internal.freeVoiceHandlePool[0]).toBe(handle);
    expect(newSource1.disconnectCount).toBe(1);
    for (let i = 0; i < newNodesBefore.length; i += 1) {
      expect((newNodesBefore[i] as PoolTestNode).disconnectCount).toBeGreaterThanOrEqual(1);
    }
    assertPoolHasZeroRetainedNodes(internal, 'after voice #2 legitimate release');

    engine.dispose();
  });

  it('clears activeBossClimaxHandle on recycle so recycling a finished playBossClimaxDeath handle into playFire NEVER blocks playRunEnd(victory)', () => {
    // Scenario A: natural onended completion -> handle recycled into playFire -> victory plays
    {
      const { ctx, engine, internal } = createHarness({ maxVoices: MAX_VOICES, seed: 0x41b20 });
      const srcStart = ctx.allSources.length;
      expect(engine.playBossClimaxDeath()).toBe(true);
      const climaxHandle = internal.activeVoiceHandles[0]!;
      expect(internal.activeBossClimaxHandle).toBe(climaxHandle);
      expect(internal.activeBossClimaxGeneration).toBe(climaxHandle.generation);

      // While climax is active, victory fanfare MUST be blocked
      expect(engine.playRunEnd('victory')).toBe(false);

      // End all climax sources naturally -> clears activeBossClimaxHandle & recycles handle to pool
      for (let s = srcStart; s < ctx.allSources.length; s += 1) {
        ctx.allSources[s]!.triggerEnded();
      }
      expect(internal.activeBossClimaxHandle).toBeNull();
      expect(internal.activeBossClimaxGeneration).toBe(0);
      expect(internal.freeVoiceHandlePool[0]).toBe(climaxHandle);

      // playFire immediately pops and reuses the EXACT SAME pooled handle object!
      expect(engine.playFire('ashrain', 0.2)).toBe(true);
      expect(internal.activeVoiceHandles[0]).toBe(climaxHandle);
      expect(climaxHandle.tag).toBe('fire:autocannon');

      // playRunEnd('victory') MUST NOT be falsely blocked by the recycled climaxHandle!
      expect(engine.playRunEnd('victory')).toBe(true);
      expect(internal.activeVoiceHandles.some((h) => h.tag === 'run_end')).toBe(true);
      engine.dispose();
    }

    // Scenario B: expiry via pruneExpiredVoices -> handle recycled into playFire -> victory plays
    {
      const { ctx, engine, internal } = createHarness({ maxVoices: MAX_VOICES, seed: 0x41b21 });
      expect(engine.playBossClimaxDeath()).toBe(true);
      const climaxHandle = internal.activeVoiceHandles[0]!;
      expect(engine.playRunEnd('victory')).toBe(false);

      ctx.advanceTime(3.0);
      expect(engine.playFire('ridgebreaker')).toBe(true);
      expect(internal.activeVoiceHandles[0]).toBe(climaxHandle);
      expect(internal.activeBossClimaxHandle).toBeNull();
      expect(engine.playRunEnd('victory')).toBe(true);
      engine.dispose();
    }

    // Scenario C: preemption fade-out -> fades out & recycles into playFire -> victory plays
    {
      const { ctx, engine, internal } = createHarness({ maxVoices: 1, seed: 0x41b22 });
      expect(engine.playBossClimaxDeath()).toBe(true);
      const climaxHandle = internal.activeVoiceHandles[0]!;
      expect(engine.playRunEnd('victory')).toBe(false);

      // Replace climax via singleVoice preemption at +200ms -> old climaxHandle moves to fading & clears mutex
      ctx.advanceTime(0.2);
      expect(engine.playBossClimaxDeath()).toBe(true);
      const climaxHandle2 = internal.activeVoiceHandles[0]!;
      expect(climaxHandle2).not.toBe(climaxHandle);
      expect(internal.activeBossClimaxHandle).toBe(climaxHandle2);

      // Old climaxHandle expires from fading pool after 15ms -> MUST NOT clear active climaxHandle2!
      ctx.advanceTime(0.015);
      expect(engine.getTelemetry().fadingVoices).toBe(0);
      expect(internal.activeBossClimaxHandle).toBe(climaxHandle2);
      expect(engine.playRunEnd('victory')).toBe(false);

      // Now climaxHandle2 finishes via expiry -> pooled handle reused by playFire -> victory plays!
      ctx.advanceTime(3.0);
      expect(engine.playFire('mawbore')).toBe(true);
      expect(internal.activeBossClimaxHandle).toBeNull();
      expect(engine.playRunEnd('victory')).toBe(true);
      engine.dispose();
    }
  });

  it('rolls back cleanly with zero leaked nodes, zero retained refs, and pool return across create/start/stop throws and maxVoices saturation', () => {
    const assertCleanRollback = (
      ctx: PoolTestAudioContext,
      internal: InternalSoundEngineView,
      nodesBefore: number,
      expectedPoolSize: number,
      label: string,
    ): void => {
      for (let i = nodesBefore; i < ctx.voiceNodes.length; i += 1) {
        expect(ctx.voiceNodes[i]!.disconnectCount, `${label}: voiceNode[${i}] disconnected`).toBeGreaterThanOrEqual(
          1,
        );
      }
      expect(internal.preparedSlotScratch.preemptCandidate, `${label}: preemptCandidate`).toBeNull();
      expect(internal.freeVoiceHandlePool.length, `${label}: pool size`).toBe(expectedPoolSize);
      assertPoolHasZeroRetainedNodes(internal, label);
    };

    // 1. Node creation faults across renderVoice, playBossWarningHorn, and playBossSpawn
    const createFaultCases: ReadonlyArray<{
      readonly label: string;
      readonly setup: (ctx: PoolTestAudioContext) => void;
      readonly run: (engine: ProceduralSoundEngine) => boolean;
    }> = [
      {
        label: 'renderVoice createOscillator throw @0',
        setup: (c) => {
          c.throwOnOscIndex = 0;
        },
        run: (e) => e.playFire('pierce_lance'),
      },
      {
        label: 'renderVoice createOscillator throw @1 (after layer 0 built)',
        setup: (c) => {
          c.throwOnOscIndex = 1;
        },
        run: (e) => e.playFire('pierce_lance'),
      },
      {
        label: 'renderVoice createGain throw @0 (pendingSource osc disconnect)',
        setup: (c) => {
          c.throwOnGainIndex = 0;
        },
        run: (e) => e.playFire('ridgebreaker'),
      },
      {
        label: 'renderVoice createBiquadFilter throw @0 (after envelope[0] populated)',
        setup: (c) => {
          c.throwOnFilterIndex = 0;
        },
        run: (e) => e.playFire('pierce_lance'),
      },
      {
        label: 'renderVoice createBufferSource throw @0 (after tone layer appended)',
        setup: (c) => {
          c.throwOnBufIndex = 0;
        },
        run: (e) => e.playFire('ridgebreaker'),
      },
      {
        label: 'playBossWarningHorn createOscillator throw @2',
        setup: (c) => {
          c.throwOnOscIndex = 2;
        },
        run: (e) => e.playBossWarningHorn('ironspine_horn'),
      },
      {
        label: 'playBossWarningHorn createBufferSource throw @0',
        setup: (c) => {
          c.throwOnBufIndex = 0;
        },
        run: (e) => e.playBossWarningHorn('molten_siren'),
      },
      {
        label: 'playBossSpawn createOscillator throw @1',
        setup: (c) => {
          c.throwOnOscIndex = 1;
        },
        run: (e) => e.playBossSpawn('abyss_drone'),
      },
      {
        label: 'playBossSpawn createBiquadFilter throw @1',
        setup: (c) => {
          c.throwOnFilterIndex = 1;
        },
        run: (e) => e.playBossSpawn('finale_brass_choir'),
      },
    ];

    for (let i = 0; i < createFaultCases.length; i += 1) {
      const tc = createFaultCases[i]!;
      const { ctx, engine, internal } = createHarness({ maxVoices: 4, seed: 0x41b30 + i });
      // Warm pool with 1 handle so we verify the exact handle returns to pool with bumped generation
      expect(engine.playFire('ashrain', 0.2)).toBe(true);
      const pooledHandle = internal.activeVoiceHandles[0]!;
      ctx.triggerAllEnded();
      expect(internal.freeVoiceHandlePool.length).toBe(1);
      const genBeforeFault = pooledHandle.generation;

      ctx.advanceTime(2.0);
      ctx.resetFaultCounters();
      tc.setup(ctx);
      const nodesBefore = ctx.voiceNodes.length;
      expect(tc.run(engine), tc.label).toBe(false);
      expect(engine.getTelemetry().activeVoices).toBe(0);
      expect(internal.freeVoiceHandlePool[0]).toBe(pooledHandle);
      expect(pooledHandle.generation).toBeGreaterThan(genBeforeFault);
      assertCleanRollback(ctx, internal, nodesBefore, 1, tc.label);

      // Recovery: next voice succeeds cleanly using the exact same pooled handle
      ctx.resetFaultCounters();
      ctx.advanceTime(2.0);
      expect(tc.run(engine), `${tc.label} recovery`).toBe(true);
      expect(internal.activeVoiceHandles[0]).toBe(pooledHandle);
      engine.dispose();
    }

    // 2. start() and stop() throws at index 0, mid, and last (renderVoice + playBossWarningHorn)
    const startStopCases: ReadonlyArray<{
      readonly label: string;
      readonly failIdx: number;
      readonly phase: 'start' | 'stop';
      readonly expectedSources: number;
      readonly run: (e: ProceduralSoundEngine) => boolean;
    }> = [
      {
        label: 'playTurretHit start@0',
        failIdx: 0,
        phase: 'start',
        expectedSources: 3,
        run: (e) => e.playTurretHit(),
      },
      {
        label: 'playTurretHit start@1',
        failIdx: 1,
        phase: 'start',
        expectedSources: 3,
        run: (e) => e.playTurretHit(),
      },
      {
        label: 'playTurretHit start@2',
        failIdx: 2,
        phase: 'start',
        expectedSources: 3,
        run: (e) => e.playTurretHit(),
      },
      {
        label: 'playTurretHit stop@0',
        failIdx: 0,
        phase: 'stop',
        expectedSources: 3,
        run: (e) => e.playTurretHit(),
      },
      {
        label: 'playTurretHit stop@1',
        failIdx: 1,
        phase: 'stop',
        expectedSources: 3,
        run: (e) => e.playTurretHit(),
      },
      {
        label: 'playTurretHit stop@2',
        failIdx: 2,
        phase: 'stop',
        expectedSources: 3,
        run: (e) => e.playTurretHit(),
      },
      {
        label: 'playBossWarningHorn start@4 (buffer source)',
        failIdx: 4,
        phase: 'start',
        expectedSources: 5,
        run: (e) => e.playBossWarningHorn('ironspine_horn'),
      },
      {
        label: 'playBossSpawn stop@2 (buffer source)',
        failIdx: 2,
        phase: 'stop',
        expectedSources: 3,
        run: (e) => e.playBossSpawn('ironspine_horn'),
      },
    ];

    for (let i = 0; i < startStopCases.length; i += 1) {
      const tc = startStopCases[i]!;
      const { ctx, engine, internal } = createHarness({ maxVoices: 4, seed: 0x41b50 + i });
      const created: PoolTestSource[] = [];
      ctx.onSourceCreated = (src) => {
        const localIdx = created.length;
        created.push(src);
        if (localIdx === tc.failIdx) {
          if (tc.phase === 'start') {
            src.throwOnStart = true;
          } else {
            src.throwOnStop = true;
          }
        }
      };

      const nodesBefore = ctx.voiceNodes.length;
      expect(tc.run(engine), tc.label).toBe(false);
      expect(created.length).toBe(tc.expectedSources);
      const expectedStarted = tc.phase === 'start' ? tc.failIdx : tc.failIdx + 1;
      for (let s = 0; s < created.length; s += 1) {
        if (s < expectedStarted) {
          expect(created[s]!.stopCalls, `${tc.label} started[${s}]`).toBeGreaterThanOrEqual(2);
        } else {
          expect(created[s]!.stopCalls, `${tc.label} unstarted[${s}]`).toBe(0);
        }
        expect(created[s]!.onended, `${tc.label} src[${s}].onended`).toBeNull();
      }
      expect(engine.getTelemetry().activeVoices).toBe(0);
      expect(engine.getTelemetry().playedCount).toBe(0);
      assertCleanRollback(ctx, internal, nodesBefore, 1, tc.label);
      engine.dispose();
    }

    // 3. maxVoices saturation rejection inside commitVoice() -> stops/disconnects all started sources & returns handle to pool
    {
      const { ctx, engine, internal } = createHarness({ maxVoices: 1, seed: 0x41b70 });
      // Fill the 1 active voice slot with a Priority 4 voice
      expect(engine.playBossSpawn('ironspine_horn')).toBe(true);
      expect(engine.getTelemetry().activeVoices).toBe(1);

      // Direct commitVoice saturation check (no preemptCandidate while activeVoiceHandles.length === maxVoices)
      const nodesBefore = ctx.voiceNodes.length;
      const satHandle = internal.acquireVoiceHandle();
      const osc = ctx.createOscillator() as PoolTestOscillator;
      const gain = ctx.createGain() as PoolTestGainNode;
      osc.connect(gain);
      satHandle.nodes.push(gain);
      satHandle.sources.push({
        kind: 'oscillator',
        source: osc,
        startTime: ctx.currentTime,
        stopTime: ctx.currentTime + 0.1,
        bufferOffset: 0,
        ended: false,
        generation: satHandle.generation,
        onEnded: () => {},
      });
      satHandle.sourceCount = 1;
      satHandle.envelopes.push({
        gainNode: gain,
        startTime: ctx.currentTime,
        attackEnd: ctx.currentTime + 0.002,
        sustainEnd: ctx.currentTime + 0.002,
        expEnd: ctx.currentTime + 0.095,
        endTime: ctx.currentTime + 0.1,
        peakGain: 0.2,
      });
      satHandle.envelopeCount = 1;

      const throttledBefore = engine.getTelemetry().throttledCount;
      const committed = internal.commitVoice(satHandle, {
        throttleKey: 'fire:heavy_cannon',
        throttleMs: 0,
        priority: 1,
        nowSec: ctx.currentTime,
        nowMs: ctx.currentTime * 1000,
        preemptCandidate: null,
      });

      expect(committed).toBe(false);
      expect(engine.getTelemetry().throttledCount).toBe(throttledBefore + 1);
      expect(osc.stopCalls).toBeGreaterThanOrEqual(2);
      expect(osc.onended).toBeNull();
      expect(osc.disconnectCount).toBeGreaterThanOrEqual(1);
      expect(gain.disconnectCount).toBeGreaterThanOrEqual(1);
      expect(internal.freeVoiceHandlePool.length).toBe(1);
      expect(internal.freeVoiceHandlePool[0]).toBe(satHandle);
      assertCleanRollback(ctx, internal, nodesBefore, 1, 'commitVoice maxVoices saturation');

      // Also verify sourceCount === 0 rollback in commitVoice() returns handle cleanly to pool
      const emptyHandle = internal.acquireVoiceHandle();
      const orphanGain = ctx.createGain() as PoolTestGainNode;
      emptyHandle.nodes.push(orphanGain);
      const emptyCommitted = internal.commitVoice(emptyHandle, {
        throttleKey: 'empty',
        throttleMs: 0,
        priority: 1,
        nowSec: ctx.currentTime,
        nowMs: ctx.currentTime * 1000,
        preemptCandidate: null,
      });
      expect(emptyCommitted).toBe(false);
      expect(orphanGain.disconnectCount).toBeGreaterThanOrEqual(1);
      expect(internal.freeVoiceHandlePool.length).toBe(1);
      expect(internal.freeVoiceHandlePool[0]).toBe(emptyHandle);
      assertPoolHasZeroRetainedNodes(internal, 'commitVoice empty sources');

      engine.dispose();
    }
  });

  it('preserves exact analytical ADR fade-out, future-offset layer detach, and sync onended zero-dead-handle recycling', () => {
    // (a) Analytical ADR fade-out + pool recycle after 12ms fade window
    {
      const { ctx, engine, internal } = createHarness({ maxVoices: 1, seed: 0x41b80 });
      const gainStart = ctx.gains.length;
      expect(engine.playFire('ridgebreaker')).toBe(true);
      const fireHandle = internal.activeVoiceHandles[0]!;
      const voiceGains = ctx.gains.slice(gainStart);
      expect(voiceGains.length).toBe(2);
      // Confirm gain.value === 0 (analytical sampling must NOT depend on AudioParam.value)
      expect(voiceGains[0]!.gain.value).toBe(0);

      ctx.advanceTime(0.025);
      const fadeStart = ctx.currentTime;
      expect(engine.playOverheat(true)).toBe(true);
      expect(engine.getTelemetry().fadingVoices).toBe(1);
      expect(internal.fadingVoiceHandles[0]).toBe(fireHandle);

      for (let i = 0; i < voiceGains.length; i += 1) {
        const ops = voiceGains[i]!.gain.ops;
        const cancel = ops[ops.length - 4]!;
        const anchor = ops[ops.length - 3]!;
        const exp = ops[ops.length - 2]!;
        const lin = ops[ops.length - 1]!;
        expect(cancel.op).toBe('cancel');
        expect(anchor.op).toBe('set');
        expect(anchor.time).toBeCloseTo(fadeStart, 5);
        expect(anchor.value).toBeGreaterThan(0.05);
        expect(exp.op).toBe('exp');
        expect(exp.value).toBeCloseTo(0.0001, 6);
        expect(exp.time - anchor.time).toBeCloseTo(0.002, 5);
        expect(lin.op).toBe('lin');
        expect(lin.value).toBe(0);
        expect(lin.time - exp.time).toBeCloseTo(0.005, 5);
      }

      // Advance past 12ms fade window -> fireHandle returns to pool cleanly with zero retained refs
      ctx.advanceTime(0.015);
      expect(engine.getTelemetry().fadingVoices).toBe(0);
      expect(internal.freeVoiceHandlePool.length).toBe(1);
      expect(internal.freeVoiceHandlePool[0]).toBe(fireHandle);
      assertPoolHasZeroRetainedNodes(internal, 'post-fade fireHandle recycle');
      engine.dispose();
    }

    // (b) Future-offset layer detach in playBossClimaxDeath preempted at +190ms
    {
      const { ctx, engine, internal } = createHarness({ maxVoices: 1, seed: 0x41b81 });
      const oscStart = ctx.oscs.length;
      const gainStart = ctx.gains.length;
      expect(engine.playBossClimaxDeath()).toBe(true);
      const climaxHandle = internal.activeVoiceHandles[0]!;
      const climaxOscs = ctx.oscs.slice(oscStart);
      const climaxGains = ctx.gains.slice(gainStart);

      ctx.advanceTime(0.19);
      const fadeStart = ctx.currentTime;
      expect(engine.playBossClimaxDeath()).toBe(true);
      expect(internal.fadingVoiceHandles[0]).toBe(climaxHandle);

      const futureOscs = climaxOscs.filter((o) => (o.startedAt ?? 0) > fadeStart);
      expect(futureOscs.length).toBeGreaterThan(0);
      for (let i = 0; i < futureOscs.length; i += 1) {
        const o = futureOscs[i]!;
        expect(o.stoppedAt).toBeCloseTo(o.startedAt ?? 0, 6);
        expect(o.onended).toBeNull();
        expect(o.disconnectCount).toBeGreaterThanOrEqual(1);
      }

      const futureGains = climaxGains.filter((g) => (g.gain.ops[0]?.time ?? 0) > fadeStart);
      expect(futureGains.length).toBeGreaterThan(0);
      for (let i = 0; i < futureGains.length; i += 1) {
        const ops = futureGains[i]!.gain.ops;
        expect(ops[ops.length - 2]!.op).toBe('cancel');
        expect(ops[ops.length - 1]!.op).toBe('set');
        expect(ops[ops.length - 1]!.value).toBe(0);
      }

      // After fade expires, all 13 source & envelope slots on climaxHandle are completely nulled!
      ctx.advanceTime(0.015);
      expect(engine.getTelemetry().fadingVoices).toBe(0);
      expect(internal.freeVoiceHandlePool[0]).toBe(climaxHandle);
      expect(climaxHandle.sources.length).toBe(13);
      expect(climaxHandle.envelopes.length).toBe(13);
      assertPoolHasZeroRetainedNodes(internal, 'post-fade 13-slot climaxHandle recycle');
      expect(ctx.paramViolations).toEqual([]);
      expect(ctx.sourceViolations).toEqual([]);
      engine.dispose();
    }

    // (c) Sync onended during VOICE_EXPIRY_MARGIN_SEC recycles handle directly to pool (0 dead handles in fadingVoiceHandles)
    {
      const { ctx, engine, internal } = createHarness({ maxVoices: 1, seed: 0x41b82 });
      ctx.syncEndOnPastStop = true;
      expect(engine.playFire('ashrain', 0.2)).toBe(true);
      const fireHandle = internal.activeVoiceHandles[0]!;

      // Advance into [stopTime=1.065, expiresAtSec=1.085] window
      ctx.advanceTime(0.072);
      expect(engine.playOverheat(true)).toBe(true);
      expect(engine.getTelemetry().fadingVoices).toBe(0);
      expect(internal.fadingVoiceHandles.length).toBe(0);
      expect(internal.freeVoiceHandlePool.length).toBe(1);
      expect(internal.freeVoiceHandlePool[0]).toBe(fireHandle);
      assertPoolHasZeroRetainedNodes(internal, 'sync onended immediate recycle');
      engine.dispose();
    }
  });

  it('achieves steady-state zero handle allocations after warm-up across a 3,600-tick 200-Asher + 4-Boss + music storm benchmark', () => {
    const { ctx, engine, internal } = createHarness({ maxVoices: MAX_VOICES, seed: 0x42400 });

    const deliveries: readonly TurretDelivery[] = [
      'rapid_stream',
      'pierce_slug',
      'breach_scatter',
      'escalating_lance',
      'delayed_mortar',
      'returning_blade',
    ];
    const bossAbilities: readonly BossAbilityKind[] = [
      'heat_flare',
      'lunge_surge',
      'summon',
      'ranged_barrage',
      'shield_tether',
      'charge_interrupt',
      'rule_override',
    ];
    const bossIds = [
      'tidebringer-ironspine',
      'tidebringer-veilcaster',
      'tidebringer-breachfang',
      'tidebringer-ashencrown',
    ] as const;

    const tickEvents: SoundEngineEvent[] = [];
    const musicState = {
      phase: 'combat' as MusicStateInput['phase'],
      tide: 5,
      armoryOpen: false,
      showcaseOpen: false,
      bossWarningActive: false,
      bossWarningProgress: 0,
      activeBossId: null as string | null,
      activeBossForm: 1 as 1 | 2 | 3,
      activeBossHpRatio: 1,
      combatIntensity: 0.9,
      turretOverheated: false,
      climaxOutroAct: 'idle' as MusicStateInput['climaxOutroAct'],
      tabHidden: false,
    };

    engine.updateMusic(musicState, ctx.currentTime);

    const uniqueHandles = new Set<InternalVoiceHandle>();
    let handlesAfterWarmup = 0;
    let peakConcurrentHandles = 0;
    const totalTicks = 3600;
    const warmupTicks = 1800;
    const dtSec = 1 / 60;

    const t0 = performance.now();

    for (let tick = 1; tick <= totalTicks; tick += 1) {
      ctx.advanceTime(dtSec);
      const bossWindow = tick % 900;
      const bossIdx = Math.floor((tick - 1) / 900) % bossIds.length;
      const bossId = bossIds[bossIdx]!;
      const isBossActive = bossWindow >= 120 && bossWindow < 780;
      const heatRatio = ((tick * 13) % 100) / 100;
      const delivery = deliveries[(tick >> 5) % deliveries.length]!;

      engine.playTurretFire(delivery, heatRatio >= 0.7 && heatRatio <= 0.9, heatRatio);
      if (tick % 4 === 0) {
        engine.playDeployableFire(tick % 8 === 0 ? 'arc_pylon' : 'shoulder_autocannon');
      }
      if (tick % 11 === 0) {
        engine.playEnemyShieldBreak(isBossActive && tick % 33 === 0);
      }

      tickEvents.length = 0;
      for (let h = 0; h < 8; h += 1) {
        const hitMod = (tick + h) % 6;
        const ev: SimEvent = {
          type: 'hit',
          tick,
          targetId: (tick * 7 + h) % 200,
          x: 200 + h * 20,
          y: 260,
          damage: hitMod === 0 ? 72 : hitMod === 1 ? 14 : 32,
          isCrit: hitMod === 0,
          shieldDamage: hitMod === 4 ? 18 : 0,
          hpDamage: hitMod === 4 ? 0 : 24,
          armorMitigated: hitMod === 2 ? 12 : 0,
          hardness: hitMod === 2 ? 0.55 : 0,
          piercedCount: hitMod === 3 ? (h % 6) + 1 : 0,
          angle: -Math.PI / 2,
          flashMs: 80,
          bypassedShield: hitMod === 5,
        };
        tickEvents.push(ev);
      }

      if (tick % 5 === 0) {
        const killBurst = tick % 45 === 0 ? 8 : tick % 15 === 0 ? 4 : 1;
        for (let k = 0; k < killBurst; k += 1) {
          tickEvents.push({
            type: 'kill',
            tick,
            targetId: (tick + k) % 200,
            kind: k === 0 && tick % 20 === 0 ? 'ash-warder' : 'swarmer',
            x: 220 + k * 12,
            y: 340,
            radius: 16,
            angle: 0,
            overkillDamage: 0,
            isCrit: k === 0,
            isBoss: false,
            isSplit: false,
            reward: 1,
          });
        }
      }

      if (tick % 13 === 0) {
        tickEvents.push({
          type: 'overkill_blast',
          tick,
          x: 270,
          y: 320,
          radiusPx: 120,
          damage: 45,
          hitCount: 4,
        });
      }
      if (tick % 17 === 0) {
        tickEvents.push({
          type: 'ember_detonate',
          tick,
          x: 240,
          y: 310,
          radiusPx: 88,
          charges: (tick % 4) + 1,
          damage: 38,
          hitCount: 3,
        });
      }
      if (tick % 19 === 0) {
        tickEvents.push({
          type: 'arc_chain',
          tick,
          fromX: 240,
          fromY: 300,
          toX: 300,
          toY: 280,
          damage: 26,
          viaPylon: tick % 38 === 0,
        });
      }
      if (tick % 23 === 0) {
        tickEvents.push({
          type: 'guardrail_bounce',
          tick,
          x: tick % 46 === 0 ? 20 : 520,
          y: 420,
          side: tick % 46 === 0 ? 'left' : 'right',
        });
      }
      if (tick % 29 === 0) {
        const variantMod = (tick / 29) % 4;
        const attackKind: 'breach' | 'melee' | 'barrage' =
          variantMod === 2 ? 'melee' : variantMod === 3 ? 'barrage' : 'breach';
        tickEvents.push({
          type: 'turret_hit',
          tick,
          targetId: variantMod === 0 ? -1 : 10,
          damage: 8,
          remainingHp: 70,
          sourceX: 270,
          sourceY: 700,
          attackKind,
          isSelfBurn: variantMod === 0,
        });
      }

      if (bossWindow === 60) {
        tickEvents.push({ type: 'boss_warning', tick, tide: 5 + bossIdx * 5, bossName: bossId });
      } else if (bossWindow === 120) {
        tickEvents.push({
          type: 'boss_spawn',
          tick,
          bossId: 900 + bossIdx,
          name: bossId,
          formIndex: 1,
          x: 270,
          y: 220,
        });
      } else if (bossWindow === 360 || bossWindow === 560) {
        const toForm = bossWindow === 360 ? 2 : 3;
        tickEvents.push({
          type: 'boss_phase_change',
          tick,
          targetId: 900 + bossIdx,
          kind: bossId,
          name: bossId,
          fromForm: toForm - 1,
          toForm,
          phaseName: `Form ${toForm}`,
          shieldGranted: 200,
        });
      } else if (isBossActive && tick % 40 === 0) {
        const abilityKind = bossAbilities[(tick / 40) % bossAbilities.length]!;
        const phase: BossAbilityPhase = tick % 80 === 0 ? 'trigger' : 'telegraph';
        tickEvents.push({
          type: 'boss_ability',
          tick,
          targetId: 900 + bossIdx,
          kind: bossId,
          abilityKind,
          phase,
          x: 270,
          y: 220,
          value: 1,
        });
      } else if (bossWindow === 780) {
        if (bossIdx === 3) {
          engine.playBossClimaxDeath();
        } else {
          tickEvents.push({
            type: 'kill',
            tick,
            targetId: 900 + bossIdx,
            kind: bossId,
            x: 270,
            y: 220,
            radius: 44,
            angle: 0,
            overkillDamage: 0,
            isCrit: true,
            isBoss: true,
            isSplit: false,
            reward: 50,
          });
        }
      }

      if (tick % 180 === 90) {
        tickEvents.push({ type: 'overheat', tick, entered: true });
      } else if (tick % 180 === 150) {
        tickEvents.push({ type: 'overheat', tick, entered: false });
      }

      engine.consumeSimEvents(tickEvents);

      musicState.tide = Math.min(20, 1 + Math.floor(tick / 180));
      musicState.bossWarningActive = bossWindow >= 60 && bossWindow < 120;
      musicState.bossWarningProgress =
        bossWindow >= 60 && bossWindow < 120 ? (bossWindow - 60) / 60 : 0;
      musicState.activeBossId = isBossActive ? bossId : null;
      musicState.activeBossForm = bossWindow >= 560 ? 3 : bossWindow >= 360 ? 2 : 1;
      musicState.activeBossHpRatio = isBossActive ? Math.max(0.05, 1 - (bossWindow - 120) / 660) : 1;
      musicState.combatIntensity = 0.85 + heatRatio * 0.15;
      musicState.turretOverheated = tick % 180 >= 90 && tick % 180 < 150;
      engine.updateMusic(musicState, ctx.currentTime);

      const concurrentNow =
        internal.activeVoiceHandles.length + internal.fadingVoiceHandles.length;
      if (concurrentNow > peakConcurrentHandles) {
        peakConcurrentHandles = concurrentNow;
      }
      for (let i = 0; i < internal.activeVoiceHandles.length; i += 1) {
        uniqueHandles.add(internal.activeVoiceHandles[i]!);
      }
      for (let i = 0; i < internal.fadingVoiceHandles.length; i += 1) {
        uniqueHandles.add(internal.fadingVoiceHandles[i]!);
      }
      for (let i = 0; i < internal.freeVoiceHandlePool.length; i += 1) {
        uniqueHandles.add(internal.freeVoiceHandlePool[i]!);
      }
      if (tick === warmupTicks) {
        handlesAfterWarmup = uniqueHandles.size;
      }
    }

    const elapsedMs = performance.now() - t0;
    const usPerTick = (elapsedMs * 1000) / totalTicks;
    const finalSnap = engine.getTelemetry();

    // Drain remaining voices naturally and check zero retained refs across entire pool
    ctx.advanceTime(5.0);
    expect(engine.getTelemetry().activeVoices).toBe(0);
    expect(engine.getTelemetry().fadingVoices).toBe(0);
    assertPoolHasZeroRetainedNodes(internal, 'post-200-Asher-storm');

    const totalUniqueHandles = uniqueHandles.size;
    const postWarmupNewHandles = totalUniqueHandles - handlesAfterWarmup;
    const reuseRatePct = ((finalSnap.playedCount - totalUniqueHandles) / finalSnap.playedCount) * 100;

    console.info(
      `[M4.1-B Pool Benchmark] 200-Asher 3,600-tick storm: ${elapsedMs.toFixed(2)} ms (${usPerTick.toFixed(2)} us/tick) | ` +
        `played=${finalSnap.playedCount}, uniqueHandles=${totalUniqueHandles}/${internal.maxVoiceHandlePoolSize} ` +
        `(peakConcurrent=${peakConcurrentHandles}, reuse=${reuseRatePct.toFixed(2)}%, postWarmupNew=${postWarmupNewHandles}), ` +
        `pooledAtDrain=${internal.freeVoiceHandlePool.length}`,
    );

    expect(finalSnap.playedCount).toBeGreaterThan(8000);
    expect(totalUniqueHandles).toBeLessThanOrEqual(internal.maxVoiceHandlePoolSize);
    expect(totalUniqueHandles).toBe(peakConcurrentHandles);
    expect(totalUniqueHandles).toBeLessThanOrEqual(28);
    expect(postWarmupNewHandles).toBe(0);
    expect(reuseRatePct).toBeGreaterThan(99.5);
    expect(internal.freeVoiceHandlePool.length).toBe(totalUniqueHandles);
    expect(ctx.paramViolations).toEqual([]);
    expect(ctx.sourceViolations).toEqual([]);

    engine.dispose();
    expect(internal.freeVoiceHandlePool.length).toBe(0);
    for (let i = 0; i < ctx.voiceNodes.length; i += 1) {
      expect(ctx.voiceNodes[i]!.disconnectCount).toBeGreaterThanOrEqual(1);
    }
  });

  it('enforces M4.1-B zero-GC handle pooling & project hard hygiene invariants in src/audio/soundEngine.ts', () => {
    const sourcePath = resolve(process.cwd(), 'src/audio/soundEngine.ts');
    const source = readFileSync(sourcePath, 'utf8');

    // 1. Pooled voice handle structures present
    expect(source).toContain('class PooledVoiceHandle implements ActiveVoiceHandle');
    expect(source).toContain('private readonly freeVoiceHandlePool: ActiveVoiceHandle[] = [];');
    expect(source).toContain('Math.max(48, this.maxVoices + MAX_FADING_VOICE_HANDLES + 4)');
    expect(source).toContain('interface MutableScheduledSourceSlot');
    expect(source).toContain('interface MutableGainEnvelopeSlot');

    // 2. Zero per-voice array/handle/closure allocations in renderVoice, playBossWarningHorn, playBossSpawn, commitVoice
    for (const sig of [
      'private renderVoice(',
      'playBossWarningHorn(',
      'playBossSpawn(',
      'private commitVoice(',
    ] as const) {
      const body = extractMethodBody(source, sig);
      expect(body, `${sig}: no local nodes[] array`).not.toMatch(/const\s+nodes\s*:\s*AudioNodeLike\[\]\s*=\s*\[/);
      expect(body, `${sig}: no local scheduledSources[] array`).not.toMatch(/scheduledSources\s*:\s*\w+\[\]\s*=\s*\[/);
      expect(body, `${sig}: no local gainEnvelopes[] array`).not.toMatch(/gainEnvelopes\s*:\s*\w+\[\]\s*=\s*\[/);
      expect(body, `${sig}: no inline onended arrow closure`).not.toMatch(/\.onended\s*=\s*\(\s*\)\s*=>/);
    }

    // 3. Project hard invariants on src/audio/soundEngine.ts
    expect(source).not.toMatch(/\bany\b/);
    expect(source).not.toMatch(/\bfor\s*\([^)]*\bof\b/);
    expect(source).not.toMatch(/@ts-ignore|eslint-disable|console\.log|Math\.random|setTargetAtTime/);
    expect(source).not.toContain('`');
    expect(source).not.toMatch(/(?:^|[^a-z])waves?(?:[^a-z]|$)|\bzombies?\b|僵尸|丧尸/i);
    expect(source).not.toMatch(
      /\b[wW]aves?(?!Shaper)[A-Z0-9_]|[a-z](?<!Periodic)Waves?(?!Shaper)(?![a-z])/,
    );
  });
});
