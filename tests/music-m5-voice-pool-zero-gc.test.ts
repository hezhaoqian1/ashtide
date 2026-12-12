import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  MAX_MUSIC_VOICES,
  MUSIC_VOICE_POOL_CAPACITY,
  ProceduralMusicEngine,
  type MusicStateInput,
} from '../src/audio/musicEngine.ts';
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

const MAX_FADING_VOICES = MAX_MUSIC_VOICES * 4;
const EXPECTED_POOL_CAPACITY = MAX_MUSIC_VOICES + MAX_FADING_VOICES + 4;
const EXPECTED_EPOCH_COUNT = 4;

interface InternalMusicVoice {
  source: OscillatorNodeLike | AudioBufferSourceNodeLike | null;
  filter: BiquadFilterNodeLike | null;
  gain: GainNodeLike | null;
  panner: StereoPannerNodeLike | null;
  priority: 1 | 2 | 3 | 4;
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
  readonly onEndedByEpoch: readonly (() => void)[];
}

interface InternalMusicEngineView {
  readonly voicePool: InternalMusicVoice[];
  readonly freeVoiceQueue: InternalMusicVoice[];
  freeVoiceHead: number;
  freeVoiceTail: number;
  freeVoiceCount: number;
  readonly activeVoices: InternalMusicVoice[];
  readonly fadingVoices: InternalMusicVoice[];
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
  spawnFilteredToneVoice(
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
    priority: 1 | 2 | 3 | 4,
    pan?: number,
  ): void;
  spawnNoiseVoice(
    color: 'white' | 'pink',
    startTime: number,
    durationSec: number,
    attackSec: number,
    peakGain: number,
    filterType: BiquadFilterType,
    filterStartHz: number,
    filterEndHz: number | undefined,
    filterQ: number,
    priority: 1 | 2 | 3 | 4,
    pan?: number,
  ): void;
  fadeOutVoice(voice: InternalMusicVoice, fadeNowSec: number): void;
  releaseVoiceImmediate(voice: InternalMusicVoice, stopSource: boolean): void;
  pruneExpiredVoices(nowSec: number): void;
  stopAllVoicesWithFade(nowSec: number): void;
  stopAllVoicesImmediate(): void;
}

class PoolMockAudioParam implements AudioParamLike {
  value: number;
  private lastVal: number;
  private lastTime: number | null = null;
  private readonly label: string;
  private readonly violations: string[];
  throwOnCancel = false;
  throwOnSetValueAtTime = false;

  constructor(label: string, initial: number, violations: string[]) {
    this.label = label;
    this.value = initial;
    this.lastVal = initial;
    this.violations = violations;
  }

  setValueAtTime(v: number, t: number): void {
    if (this.throwOnSetValueAtTime) {
      throw new Error(`Injected ${this.label}.setValueAtTime failure`);
    }
    if (!Number.isFinite(v) || !Number.isFinite(t) || t < 0) {
      this.violations.push(`${this.label}.setValueAtTime invalid (${v}, ${t})`);
      throw new RangeError(`Invalid setValueAtTime(${v}, ${t})`);
    }
    this.value = v;
    this.lastVal = v;
    this.lastTime = t;
  }

  linearRampToValueAtTime(v: number, t: number): void {
    if (!Number.isFinite(v) || !Number.isFinite(t) || t < 0) {
      this.violations.push(`${this.label}.linearRampToValueAtTime invalid (${v}, ${t})`);
      throw new RangeError(`Invalid linearRampToValueAtTime(${v}, ${t})`);
    }
    this.value = v;
    this.lastVal = v;
    this.lastTime = t;
  }

  exponentialRampToValueAtTime(v: number, t: number): void {
    if (!Number.isFinite(v) || v < 0.0001) {
      this.violations.push(`${this.label}.exp target < 0.0001 (${v})`);
      throw new RangeError(`Invalid exp target ${v}`);
    }
    if (!Number.isFinite(this.lastVal) || this.lastVal <= 0) {
      this.violations.push(`${this.label}.exp start <= 0 (${this.lastVal})`);
      throw new RangeError(`Invalid exp start ${this.lastVal}`);
    }
    if (!Number.isFinite(t) || t < 0) {
      this.violations.push(`${this.label}.exp invalid time (${t})`);
      throw new RangeError(`Invalid exp time ${t}`);
    }
    if (this.lastTime !== null && t <= this.lastTime) {
      this.violations.push(`${this.label}.exp non-increasing time (${this.lastTime} -> ${t})`);
      throw new RangeError(`Invalid exp endTime ${t} <= ${this.lastTime}`);
    }
    this.value = v;
    this.lastVal = v;
    this.lastTime = t;
  }

  cancelScheduledValues(t: number): void {
    if (this.throwOnCancel) {
      throw new Error(`Injected ${this.label}.cancelScheduledValues failure`);
    }
    if (!Number.isFinite(t) || t < 0) {
      this.violations.push(`${this.label}.cancelScheduledValues invalid (${t})`);
      throw new RangeError(`Invalid cancelScheduledValues(${t})`);
    }
    this.lastTime = null;
  }
}

class PoolMockNode implements AudioNodeLike {
  readonly connections: AudioNodeLike[] = [];
  disconnectCount = 0;

  connect(destination: AudioNodeLike): AudioNodeLike {
    this.connections.push(destination);
    return destination;
  }

  disconnect(): void {
    this.disconnectCount += 1;
  }
}

class PoolMockGainNode extends PoolMockNode implements GainNodeLike {
  readonly label: string;
  readonly gain: PoolMockAudioParam;

  constructor(label: string, violations: string[]) {
    super();
    this.label = label;
    this.gain = new PoolMockAudioParam(`${label}.gain`, 1, violations);
  }
}

class PoolMockFilterNode extends PoolMockNode implements BiquadFilterNodeLike {
  readonly label: string;
  type: BiquadFilterType = 'lowpass';
  readonly frequency: PoolMockAudioParam;
  readonly Q: PoolMockAudioParam;

  constructor(label: string, violations: string[]) {
    super();
    this.label = label;
    this.frequency = new PoolMockAudioParam(`${label}.frequency`, 350, violations);
    this.Q = new PoolMockAudioParam(`${label}.Q`, 1, violations);
  }
}

class PoolMockPannerNode extends PoolMockNode implements StereoPannerNodeLike {
  readonly label: string;
  readonly pan: PoolMockAudioParam;

  constructor(label: string, violations: string[]) {
    super();
    this.label = label;
    this.pan = new PoolMockAudioParam(`${label}.pan`, 0, violations);
  }
}

class PoolMockBuffer implements AudioBufferLike {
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

interface PoolMockSource extends PoolMockNode {
  onended: AudioEndedHandler | null;
  startedAt: number | null;
  stoppedAt: number | null;
  stopCalls: number;
  endedFired: boolean;
  syncFireOnStop: boolean;
  syncFireSavedEvenIfCleared: boolean;
  lastAssignedHandler: AudioEndedHandler | null;
  triggerEnded(): void;
}

class PoolMockOscillator extends PoolMockNode implements OscillatorNodeLike, PoolMockSource {
  type: OscillatorType = 'sine';
  readonly frequency: PoolMockAudioParam;
  startedAt: number | null = null;
  stoppedAt: number | null = null;
  stopCalls = 0;
  endedFired = false;
  syncFireOnStop = false;
  syncFireSavedEvenIfCleared = false;
  lastAssignedHandler: AudioEndedHandler | null = null;
  private _onended: AudioEndedHandler | null = null;
  private readonly onHandlerAssigned: (handler: AudioEndedHandler) => void;

  constructor(
    label: string,
    violations: string[],
    onHandlerAssigned: (handler: AudioEndedHandler) => void,
  ) {
    super();
    this.frequency = new PoolMockAudioParam(`${label}.frequency`, 440, violations);
    this.onHandlerAssigned = onHandlerAssigned;
  }

  get onended(): AudioEndedHandler | null {
    return this._onended;
  }

  set onended(handler: AudioEndedHandler | null) {
    this._onended = handler;
    if (handler !== null) {
      this.lastAssignedHandler = handler;
      this.onHandlerAssigned(handler);
    }
  }

  start(when = 0): void {
    this.startedAt = when;
  }

  stop(when?: number): void {
    this.stopCalls += 1;
    if (when !== undefined) {
      this.stoppedAt = when;
    }
    if (this.syncFireOnStop) {
      this.triggerEnded();
    } else if (this.syncFireSavedEvenIfCleared && this.lastAssignedHandler !== null) {
      (this.lastAssignedHandler as unknown as () => void)();
    }
  }

  triggerEnded(): void {
    if (this.endedFired) {
      return;
    }
    this.endedFired = true;
    const cb = this._onended;
    if (cb !== null) {
      (cb as unknown as () => void)();
    }
  }
}

class PoolMockBufferSource
  extends PoolMockNode
  implements AudioBufferSourceNodeLike, PoolMockSource
{
  buffer: AudioBufferLike | null = null;
  loop = false;
  startedAt: number | null = null;
  stoppedAt: number | null = null;
  stopCalls = 0;
  endedFired = false;
  syncFireOnStop = false;
  syncFireSavedEvenIfCleared = false;
  lastAssignedHandler: AudioEndedHandler | null = null;
  private _onended: AudioEndedHandler | null = null;
  private readonly onHandlerAssigned: (handler: AudioEndedHandler) => void;

  constructor(onHandlerAssigned: (handler: AudioEndedHandler) => void) {
    super();
    this.onHandlerAssigned = onHandlerAssigned;
  }

  get onended(): AudioEndedHandler | null {
    return this._onended;
  }

  set onended(handler: AudioEndedHandler | null) {
    this._onended = handler;
    if (handler !== null) {
      this.lastAssignedHandler = handler;
      this.onHandlerAssigned(handler);
    }
  }

  start(when = 0, _offset?: number): void {
    this.startedAt = when;
  }

  stop(when?: number): void {
    this.stopCalls += 1;
    if (when !== undefined) {
      this.stoppedAt = when;
    }
    if (this.syncFireOnStop) {
      this.triggerEnded();
    } else if (this.syncFireSavedEvenIfCleared && this.lastAssignedHandler !== null) {
      (this.lastAssignedHandler as unknown as () => void)();
    }
  }

  triggerEnded(): void {
    if (this.endedFired) {
      return;
    }
    this.endedFired = true;
    const cb = this._onended;
    if (cb !== null) {
      (cb as unknown as () => void)();
    }
  }
}

class PoolMockAudioContext implements AudioContextLike {
  state: AudioContextStateLike = 'running';
  currentTime = 1.0;
  readonly sampleRate = 48000;
  readonly destination: AudioNodeLike = new PoolMockNode();

  readonly violations: string[] = [];
  readonly oscillators: PoolMockOscillator[] = [];
  readonly bufferSources: PoolMockBufferSource[] = [];
  readonly sources: PoolMockSource[] = [];
  readonly gains: PoolMockGainNode[] = [];
  readonly filters: PoolMockFilterNode[] = [];
  readonly panners: PoolMockPannerNode[] = [];
  readonly assignedOnEndedHandlers = new Set<AudioEndedHandler>();
  assignedOnEndedCount = 0;
  totalNodesCreated = 0;

  async resume(): Promise<void> {
    this.state = 'running';
  }

  async close(): Promise<void> {
    this.state = 'closed';
  }

  createOscillator(): OscillatorNodeLike {
    this.totalNodesCreated += 1;
    const osc = new PoolMockOscillator(
      `osc#${this.oscillators.length}`,
      this.violations,
      (handler) => {
        this.assignedOnEndedCount += 1;
        this.assignedOnEndedHandlers.add(handler);
      },
    );
    this.oscillators.push(osc);
    this.sources.push(osc);
    return osc;
  }

  createGain(): GainNodeLike {
    this.totalNodesCreated += 1;
    const gain = new PoolMockGainNode(`gain#${this.gains.length}`, this.violations);
    this.gains.push(gain);
    return gain;
  }

  createBiquadFilter(): BiquadFilterNodeLike {
    this.totalNodesCreated += 1;
    const filter = new PoolMockFilterNode(`filter#${this.filters.length}`, this.violations);
    this.filters.push(filter);
    return filter;
  }

  createBufferSource(): AudioBufferSourceNodeLike {
    this.totalNodesCreated += 1;
    const src = new PoolMockBufferSource((handler) => {
      this.assignedOnEndedCount += 1;
      this.assignedOnEndedHandlers.add(handler);
    });
    this.bufferSources.push(src);
    this.sources.push(src);
    return src;
  }

  createDynamicsCompressor(): DynamicsCompressorNodeLike {
    throw new Error('Music engine must not allocate DynamicsCompressorNode');
  }

  createStereoPanner(): StereoPannerNodeLike {
    this.totalNodesCreated += 1;
    const panner = new PoolMockPannerNode(`panner#${this.panners.length}`, this.violations);
    this.panners.push(panner);
    return panner;
  }

  createBuffer(): AudioBufferLike {
    throw new Error('Music engine must not call createBuffer');
  }

  fireEndedUpTo(nowSec: number): number {
    let fired = 0;
    for (let i = 0; i < this.sources.length; i += 1) {
      const src = this.sources[i]!;
      if (!src.endedFired && src.stoppedAt !== null && src.stoppedAt <= nowSec) {
        src.triggerEnded();
        fired += 1;
      }
    }
    return fired;
  }

  fireAllRemainingEnded(): void {
    for (let i = 0; i < this.sources.length; i += 1) {
      const src = this.sources[i]!;
      if (!src.endedFired) {
        src.triggerEnded();
      }
    }
  }
}

function createHarness() {
  const ctx = new PoolMockAudioContext();
  const masterGain = new PoolMockGainNode('master', ctx.violations);
  const whiteBuf = new PoolMockBuffer(48000, 48000);
  const pinkBuf = new PoolMockBuffer(48000, 48000);
  return { ctx, masterGain, whiteBuf, pinkBuf };
}

function makeBossState(overrides: Partial<MusicStateInput> = {}): MusicStateInput {
  return {
    phase: 'combat',
    tide: 15,
    armoryOpen: false,
    showcaseOpen: false,
    bossWarningActive: false,
    bossWarningProgress: 0,
    activeBossId: 'tidebringer-breachfang',
    activeBossForm: 3,
    activeBossHpRatio: 0.45,
    combatIntensity: 1.0,
    turretOverheated: false,
    turretInRedline: true,
    bunkerCritical: true,
    climaxOutroAct: 'idle',
    tabHidden: false,
    ...overrides,
  };
}

function assertPoolFullyClean(
  internal: InternalMusicEngineView,
  ctx: PoolMockAudioContext,
  graphFilterCount: number,
  graphGainCount: number,
  label: string,
): void {
  expect(internal.activeVoices.length, `${label}: activeVoices empty`).toBe(0);
  expect(internal.fadingVoices.length, `${label}: fadingVoices empty`).toBe(0);
  expect(internal.freeVoiceCount, `${label}: freeVoiceCount === poolCapacity`).toBe(
    EXPECTED_POOL_CAPACITY,
  );
  expect(internal.voicePool.length, `${label}: voicePool fixed length`).toBe(
    EXPECTED_POOL_CAPACITY,
  );
  expect(new Set(internal.freeVoiceQueue).size, `${label}: unique slots in freeVoiceQueue`).toBe(
    EXPECTED_POOL_CAPACITY,
  );

  for (let i = 0; i < internal.voicePool.length; i += 1) {
    const slot = internal.voicePool[i]!;
    expect(slot.inUse, `${label}: slot[${i}].inUse === false`).toBe(false);
    expect(slot.released, `${label}: slot[${i}].released === true`).toBe(true);
    expect(slot.fading, `${label}: slot[${i}].fading === false`).toBe(false);
    expect(slot.source, `${label}: slot[${i}].source === null`).toBeNull();
    expect(slot.filter, `${label}: slot[${i}].filter === null`).toBeNull();
    expect(slot.gain, `${label}: slot[${i}].gain === null`).toBeNull();
    expect(slot.panner, `${label}: slot[${i}].panner === null`).toBeNull();
  }

  for (let i = 0; i < ctx.sources.length; i += 1) {
    const src = ctx.sources[i]!;
    expect(src.onended, `${label}: source[${i}].onended === null`).toBeNull();
    expect(src.disconnectCount, `${label}: source[${i}] disconnected`).toBeGreaterThanOrEqual(1);
  }
  for (let i = graphFilterCount; i < ctx.filters.length; i += 1) {
    expect(
      ctx.filters[i]!.disconnectCount,
      `${label}: voice filter[${i}] disconnected`,
    ).toBeGreaterThanOrEqual(1);
  }
  for (let i = graphGainCount; i < ctx.gains.length; i += 1) {
    expect(
      ctx.gains[i]!.disconnectCount,
      `${label}: voice gain[${i}] disconnected`,
    ).toBeGreaterThanOrEqual(1);
  }
  for (let i = 0; i < ctx.panners.length; i += 1) {
    expect(
      ctx.panners[i]!.disconnectCount,
      `${label}: voice panner[${i}] disconnected`,
    ).toBeGreaterThanOrEqual(1);
  }
  expect(ctx.violations, `${label}: zero Web Audio param violations`).toEqual([]);
}

describe('R118b-3: ProceduralMusicEngine preallocated voice pool & zero-GC onended recycling', () => {
  it('(a) constructor allocates 0 Web Audio nodes and preallocates the fixed voicePool + FIFO freeVoiceQueue', () => {
    const { ctx } = createHarness();
    const engine = new ProceduralMusicEngine({ musicVolume: 0.5, seed: 0x13572468 });
    const internal = engine as unknown as InternalMusicEngineView;

    expect(ctx.totalNodesCreated).toBe(0);
    expect(engine.isGraphInitialized()).toBe(false);
    expect(engine.getTelemetry().activeMusicVoices).toBe(0);

    expect(MUSIC_VOICE_POOL_CAPACITY).toBe(EXPECTED_POOL_CAPACITY);
    expect(Array.isArray(internal.voicePool)).toBe(true);
    expect(internal.voicePool.length).toBe(EXPECTED_POOL_CAPACITY);
    expect(Array.isArray(internal.freeVoiceQueue)).toBe(true);
    expect(internal.freeVoiceQueue.length).toBe(EXPECTED_POOL_CAPACITY);
    expect(internal.freeVoiceHead).toBe(0);
    expect(internal.freeVoiceTail).toBe(0);
    expect(internal.freeVoiceCount).toBe(EXPECTED_POOL_CAPACITY);

    const allPreboundHandlers = new Set<() => void>();
    for (let i = 0; i < EXPECTED_POOL_CAPACITY; i += 1) {
      const slot = internal.voicePool[i]!;
      expect(internal.freeVoiceQueue[i]).toBe(slot);
      expect(slot.inUse).toBe(false);
      expect(slot.released).toBe(true);
      expect(slot.fading).toBe(false);
      expect(slot.panRecentered).toBe(false);
      expect(slot.source).toBeNull();
      expect(slot.filter).toBeNull();
      expect(slot.gain).toBeNull();
      expect(slot.panner).toBeNull();
      expect(slot.onEndedByEpoch.length).toBe(EXPECTED_EPOCH_COUNT);
      for (let e = 0; e < EXPECTED_EPOCH_COUNT; e += 1) {
        const fn = slot.onEndedByEpoch[e];
        expect(typeof fn).toBe('function');
        allPreboundHandlers.add(fn!);
      }
    }
    expect(allPreboundHandlers.size).toBe(EXPECTED_POOL_CAPACITY * EXPECTED_EPOCH_COUNT);
    engine.dispose();
  });

  it('(b) reuses pre-bound onended handlers & pooled voice slots across 200+ notes in Boss 140+ BPM mode (zero per-note closure/object allocation)', () => {
    const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
    const engine = new ProceduralMusicEngine({ musicVolume: 0.5, seed: 0x2468ace0 });
    const internal = engine as unknown as InternalMusicEngineView;

    const preboundHandlerSet = new Set<AudioEndedHandler>();
    if (Array.isArray(internal.voicePool)) {
      for (let i = 0; i < internal.voicePool.length; i += 1) {
        const slot = internal.voicePool[i]!;
        for (let e = 0; e < slot.onEndedByEpoch.length; e += 1) {
          preboundHandlerSet.add(slot.onEndedByEpoch[e] as unknown as AudioEndedHandler);
        }
      }
    }

    const bossState = makeBossState();
    const observedVoiceObjects = new Set<InternalMusicVoice>();
    const dt = 1 / 60;
    let now = 1.0;

    // Simulate 12 seconds of Boss 3 Form 3 (148+ BPM, redline + critical) at 60Hz.
    for (let frame = 0; frame < 720; frame += 1) {
      now = 1.0 + frame * dt;
      ctx.currentTime = now;
      ctx.fireEndedUpTo(now);
      engine.update(ctx, masterGain, whiteBuf, pinkBuf, bossState, now);

      expect(engine.getTelemetry().bpm).toBeGreaterThanOrEqual(148);
      if (Array.isArray(internal.voicePool)) {
        expect(
          internal.activeVoices.length + internal.fadingVoices.length + internal.freeVoiceCount,
        ).toBe(EXPECTED_POOL_CAPACITY);
      }

      for (let i = 0; i < internal.activeVoices.length; i += 1) {
        observedVoiceObjects.add(internal.activeVoices[i]!);
      }
    }

    // Must have scheduled well over 200 notes across oscillators + buffer sources
    expect(ctx.sources.length).toBeGreaterThanOrEqual(200);
    expect(ctx.assignedOnEndedCount).toBeGreaterThanOrEqual(200);

    // Strictly bounded distinct onended function references (ZERO per-note closure allocation!)
    expect(ctx.assignedOnEndedHandlers.size).toBeGreaterThan(0);
    expect(ctx.assignedOnEndedHandlers.size).toBeLessThanOrEqual(
      EXPECTED_POOL_CAPACITY * EXPECTED_EPOCH_COUNT,
    );
    expect(MUSIC_VOICE_POOL_CAPACITY).toBe(EXPECTED_POOL_CAPACITY);
    expect(Array.isArray(internal.voicePool)).toBe(true);
    const poolSet = new Set<InternalMusicVoice>(internal.voicePool);
    for (const handler of ctx.assignedOnEndedHandlers) {
      expect(preboundHandlerSet.has(handler)).toBe(true);
    }

    // Every ActiveMusicVoice object ever placed into activeVoices came from the constructor pool
    expect(observedVoiceObjects.size).toBeGreaterThan(0);
    expect(observedVoiceObjects.size).toBeLessThanOrEqual(EXPECTED_POOL_CAPACITY);
    for (const voiceObj of observedVoiceObjects) {
      expect(poolSet.has(voiceObj)).toBe(true);
    }

    // Drain cleanly and verify 100% return & zero retained nodes
    engine.dispose();
    assertPoolFullyClean(internal, ctx, 1, 2, 'Boss 140+ BPM 200+ notes drain');
  });

  it('(c) returns 100% of slots with nulled node refs and 0 leaked connections across every terminal exit path', () => {
    // 1. Natural onended across tone, filtered-tone (panned), and noise (filter + panner)
    {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });
      ctx.currentTime = 1.0;
      engine.attachGraphIfNeeded(ctx, masterGain, whiteBuf, pinkBuf, 1.0);
      const internal = engine as unknown as InternalMusicEngineView;

      internal.spawnToneVoice('triangle', 330, undefined, 1.0, 0.2, 0.005, 0.05, 0.05, 2, 0.25);
      internal.spawnFilteredToneVoice(
        'sawtooth',
        440,
        220,
        1.0,
        0.25,
        0.005,
        0.05,
        0.05,
        'bandpass',
        1200,
        600,
        2.0,
        2,
        -0.25,
      );
      internal.spawnNoiseVoice('white', 1.0, 0.15, 0.003, 0.05, 'highpass', 3000, 1800, 1.2, 2, 0.2);

      expect(internal.activeVoices.length).toBe(3);
      expect(internal.freeVoiceCount).toBe(EXPECTED_POOL_CAPACITY - 3);

      ctx.fireAllRemainingEnded();
      assertPoolFullyClean(internal, ctx, 1, 2, 'natural onended');
      engine.dispose();
    }

    // 2. fadeOutVoice: active live voice (both onended completion & pruneExpiredVoices completion)
    {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });
      ctx.currentTime = 2.0;
      engine.attachGraphIfNeeded(ctx, masterGain, whiteBuf, pinkBuf, 2.0);
      const internal = engine as unknown as InternalMusicEngineView;

      internal.spawnFilteredToneVoice(
        'sawtooth',
        440,
        undefined,
        2.0,
        0.5,
        0.005,
        0.1,
        0.05,
        'lowpass',
        1400,
        undefined,
        1.5,
        2,
        0.3,
      );
      internal.spawnNoiseVoice('pink', 2.0, 0.5, 0.005, 0.05, 'bandpass', 1200, undefined, 1.5, 2, -0.3);

      const vOnEnded = internal.activeVoices[0]!;
      const vPrune = internal.activeVoices[1]!;
      ctx.currentTime = 2.05;
      internal.fadeOutVoice(vOnEnded, 2.05);
      internal.fadeOutVoice(vPrune, 2.05);
      expect(internal.activeVoices.length).toBe(0);
      expect(internal.fadingVoices.length).toBe(2);
      expect(internal.freeVoiceCount).toBe(EXPECTED_POOL_CAPACITY - 2);

      // First finishes via onended
      ctx.sources[0]!.triggerEnded();
      expect(internal.fadingVoices.length).toBe(1);
      expect(internal.freeVoiceCount).toBe(EXPECTED_POOL_CAPACITY - 1);

      // Second finishes via pruneExpiredVoices timeout without onended firing
      ctx.currentTime = 3.0;
      internal.pruneExpiredVoices(3.0);
      assertPoolFullyClean(internal, ctx, 1, 2, 'fadeOutVoice active (onended + prune)');
      engine.dispose();
    }

    // 3. fadeOutVoice: future-scheduled early return (startedAtSec > fadeStart)
    {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });
      ctx.currentTime = 3.0;
      engine.attachGraphIfNeeded(ctx, masterGain, whiteBuf, pinkBuf, 3.0);
      const internal = engine as unknown as InternalMusicEngineView;

      internal.spawnFilteredToneVoice(
        'triangle',
        520,
        undefined,
        3.08,
        0.3,
        0.005,
        0.05,
        0.05,
        'lowpass',
        1500,
        undefined,
        1.2,
        2,
        0.25,
      );
      const futureVoice = internal.activeVoices[0]!;
      internal.fadeOutVoice(futureVoice, 3.01);
      assertPoolFullyClean(internal, ctx, 1, 2, 'fadeOutVoice future-scheduled');
      engine.dispose();
    }

    // 4. fadeOutVoice: already-ended & already-expired early return (endTimeSec <= fadeStart && clockNow >= expiresAtSec)
    {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });
      ctx.currentTime = 4.0;
      engine.attachGraphIfNeeded(ctx, masterGain, whiteBuf, pinkBuf, 4.0);
      const internal = engine as unknown as InternalMusicEngineView;

      internal.spawnToneVoice('triangle', 440, undefined, 4.0, 0.08, 0.004, 0.01, 0.05, 2, 0.25);
      const expiredVoice = internal.activeVoices[0]!;
      ctx.currentTime = 4.5;
      internal.fadeOutVoice(expiredVoice, 4.5);
      assertPoolFullyClean(internal, ctx, 1, 2, 'fadeOutVoice already-expired');
      engine.dispose();
    }

    // 5. fadeOutVoice: throwing gainParam catch block
    {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });
      ctx.currentTime = 5.0;
      engine.attachGraphIfNeeded(ctx, masterGain, whiteBuf, pinkBuf, 5.0);
      const internal = engine as unknown as InternalMusicEngineView;

      internal.spawnFilteredToneVoice(
        'sawtooth',
        360,
        undefined,
        5.0,
        0.4,
        0.005,
        0.1,
        0.05,
        'lowpass',
        1200,
        undefined,
        1.4,
        2,
        0.2,
      );
      const voiceGain = ctx.gains[ctx.gains.length - 1]!;
      voiceGain.gain.throwOnCancel = true;
      const throwingVoice = internal.activeVoices[0]!;
      ctx.currentTime = 5.05;
      expect(() => internal.fadeOutVoice(throwingVoice, 5.05)).not.toThrow();
      assertPoolFullyClean(internal, ctx, 1, 2, 'fadeOutVoice catch block');
      engine.dispose();
    }

    // 6. pushFadingVoice eviction (> MAX_FADING_VOICES = 32)
    {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });
      ctx.currentTime = 6.0;
      engine.attachGraphIfNeeded(ctx, masterGain, whiteBuf, pinkBuf, 6.0);
      const internal = engine as unknown as InternalMusicEngineView;

      // Spawn 48 voices at priority 2 -> first 8 fill activeVoices, next 40 preempt into fadingVoices,
      // triggering 8+ pushFadingVoice evictions!
      for (let i = 0; i < 48; i += 1) {
        ctx.currentTime = 6.0 + i * 0.002;
        internal.spawnFilteredToneVoice(
          'triangle',
          320 + (i % 8) * 30,
          undefined,
          ctx.currentTime,
          0.6,
          0.005,
          0.1,
          0.05,
          'lowpass',
          1500,
          undefined,
          1.2,
          2,
          i % 2 === 0 ? 0.24 : -0.24,
        );
        expect(internal.activeVoices.length).toBeLessThanOrEqual(MAX_MUSIC_VOICES);
        expect(internal.fadingVoices.length).toBeLessThanOrEqual(MAX_FADING_VOICES);
        expect(
          internal.activeVoices.length + internal.fadingVoices.length + internal.freeVoiceCount,
        ).toBe(EXPECTED_POOL_CAPACITY);
      }

      expect(internal.fadingVoices.length).toBe(MAX_FADING_VOICES);
      ctx.currentTime = 8.0;
      internal.pruneExpiredVoices(8.0);
      assertPoolFullyClean(internal, ctx, 1, 2, 'pushFadingVoice eviction + prune');
      engine.dispose();
    }

    // 7. pruneExpiredVoices (active expired + active retired -> fading -> expired)
    {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });
      ctx.currentTime = 7.0;
      engine.attachGraphIfNeeded(ctx, masterGain, whiteBuf, pinkBuf, 7.0);
      const internal = engine as unknown as InternalMusicEngineView;

      // Short voice A (endTime 7.08, stopTime 7.085, expires 7.105)
      internal.spawnToneVoice('triangle', 330, undefined, 7.0, 0.08, 0.004, 0.01, 0.05, 2, 0.2);
      // Medium voice B (endTime 7.20, stopTime 7.205, expires 7.225)
      internal.spawnToneVoice('triangle', 440, undefined, 7.0, 0.2, 0.004, 0.05, 0.05, 2, -0.2);

      // At 7.09: A retires into fadingVoices, B stays active
      internal.pruneExpiredVoices(7.09);
      expect(internal.activeVoices.length).toBe(1);
      expect(internal.fadingVoices.length).toBe(1);
      expect(internal.freeVoiceCount).toBe(EXPECTED_POOL_CAPACITY - 2);

      // At 7.30: both A (fading) and B (active) expire directly
      internal.pruneExpiredVoices(7.3);
      assertPoolFullyClean(internal, ctx, 1, 2, 'pruneExpiredVoices retire + expire');
      engine.dispose();
    }

    // 8. reset() (running fade -> drain, and suspended immediate path)
    {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });
      ctx.currentTime = 8.0;
      engine.attachGraphIfNeeded(ctx, masterGain, whiteBuf, pinkBuf, 8.0);
      const internal = engine as unknown as InternalMusicEngineView;

      internal.spawnToneVoice('triangle', 330, undefined, 8.0, 0.4, 0.005, 0.1, 0.05, 2, 0.25);
      internal.spawnNoiseVoice('white', 8.0, 0.4, 0.005, 0.05, 'highpass', 2400, undefined, 1.2, 2, -0.25);
      ctx.currentTime = 8.04;
      engine.reset(false);
      ctx.fireAllRemainingEnded();
      assertPoolFullyClean(internal, ctx, 1, 2, 'reset() running fade + drain');

      // Non-running context -> immediate release path inside reset()
      ctx.currentTime = 8.2;
      internal.spawnToneVoice('triangle', 390, undefined, 8.2, 0.4, 0.005, 0.1, 0.05, 2, 0.25);
      ctx.state = 'suspended';
      engine.reset(false);
      assertPoolFullyClean(internal, ctx, 1, 2, 'reset() suspended immediate');
      engine.dispose();
    }

    // 9. suspend() (running fade -> drain, and suspended immediate path)
    {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });
      ctx.currentTime = 9.0;
      engine.attachGraphIfNeeded(ctx, masterGain, whiteBuf, pinkBuf, 9.0);
      const internal = engine as unknown as InternalMusicEngineView;

      internal.spawnToneVoice('triangle', 330, undefined, 9.0, 0.4, 0.005, 0.1, 0.05, 2, 0.25);
      ctx.currentTime = 9.05;
      engine.suspend(9.05);
      ctx.fireAllRemainingEnded();
      assertPoolFullyClean(internal, ctx, 1, 2, 'suspend() running fade + drain');

      ctx.currentTime = 9.2;
      internal.spawnToneVoice('triangle', 410, undefined, 9.2, 0.4, 0.005, 0.1, 0.05, 2, -0.25);
      ctx.state = 'suspended';
      engine.suspend(9.25);
      assertPoolFullyClean(internal, ctx, 1, 2, 'suspend() non-running immediate');
      engine.dispose();
    }

    // 10. dispose() mid-flight with both activeVoices and fadingVoices populated
    {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });
      ctx.currentTime = 10.0;
      engine.attachGraphIfNeeded(ctx, masterGain, whiteBuf, pinkBuf, 10.0);
      const internal = engine as unknown as InternalMusicEngineView;

      for (let i = 0; i < 12; i += 1) {
        ctx.currentTime = 10.0 + i * 0.005;
        internal.spawnFilteredToneVoice(
          'sawtooth',
          260 + i * 20,
          undefined,
          ctx.currentTime,
          0.5,
          0.005,
          0.1,
          0.05,
          'lowpass',
          1400,
          undefined,
          1.4,
          2,
          0.22,
        );
      }
      expect(internal.activeVoices.length).toBe(MAX_MUSIC_VOICES);
      expect(internal.fadingVoices.length).toBe(4);
      engine.setSpatialPanEnabled(false);
      engine.dispose();
      assertPoolFullyClean(internal, ctx, 1, 2, 'dispose() mid-flight');
    }

    // 11. Defensive fallback when freeVoiceQueue is depleted (evicts oldest fading/active safely)
    {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });
      ctx.currentTime = 11.0;
      engine.attachGraphIfNeeded(ctx, masterGain, whiteBuf, pinkBuf, 11.0);
      const internal = engine as unknown as InternalMusicEngineView;

      // Spawn 1 active voice and 1 fading voice
      internal.spawnToneVoice('triangle', 330, undefined, 11.0, 0.4, 0.005, 0.1, 0.05, 2, 0.25);
      internal.spawnToneVoice('triangle', 440, undefined, 11.0, 0.4, 0.005, 0.1, 0.05, 2, -0.25);
      ctx.currentTime = 11.05;
      internal.fadeOutVoice(internal.activeVoices[0]!, 11.05);
      expect(internal.activeVoices.length).toBe(1);
      expect(internal.fadingVoices.length).toBe(1);

      // Simulate an empty ring buffer (head === tail, count === 0) while fadingVoices has an entry
      internal.freeVoiceHead = 0;
      internal.freeVoiceTail = 0;
      internal.freeVoiceCount = 0;
      internal.spawnToneVoice('sine', 520, undefined, 11.06, 0.4, 0.005, 0.1, 0.05, 3, 0.2);
      expect(internal.fadingVoices.length).toBe(0);
      expect(internal.activeVoices.length).toBe(2);
      expect(ctx.sources[0]!.stopCalls).toBeGreaterThanOrEqual(1);
      expect(ctx.sources[0]!.disconnectCount).toBeGreaterThanOrEqual(1);

      // With fadingVoices empty and freeVoiceCount still 0, spawning again evicts oldest active voice
      internal.spawnToneVoice('sine', 620, undefined, 11.07, 0.4, 0.005, 0.1, 0.05, 4, -0.2);
      expect(internal.activeVoices.length).toBe(2);
      expect(ctx.sources[1]!.stopCalls).toBeGreaterThanOrEqual(1);
      expect(ctx.sources[1]!.disconnectCount).toBeGreaterThanOrEqual(1);

      engine.dispose();
      expect(internal.activeVoices.length).toBe(0);
      expect(internal.fadingVoices.length).toBe(0);
      for (let i = 0; i < ctx.sources.length; i += 1) {
        expect(ctx.sources[i]!.onended).toBeNull();
        expect(ctx.sources[i]!.disconnectCount).toBeGreaterThanOrEqual(1);
      }
      expect(ctx.violations).toEqual([]);
    }

    // 12. Fault rollback if source.onended setter throws unconditionally (on both attach and null clear)
    {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });
      ctx.currentTime = 12.0;
      engine.attachGraphIfNeeded(ctx, masterGain, whiteBuf, pinkBuf, 12.0);
      const internal = engine as unknown as InternalMusicEngineView;

      const origCreateOsc = ctx.createOscillator.bind(ctx);
      ctx.createOscillator = () => {
        const osc = origCreateOsc() as PoolMockOscillator;
        Object.defineProperty(osc, 'onended', {
          configurable: true,
          get: () => null,
          set: () => {
            throw new Error('Hostile read-only onended setter');
          },
        });
        return osc;
      };

      // Repeat > MUSIC_VOICE_POOL_CAPACITY times to prove zero pool slot leakage & zero throw escape
      for (let attempt = 0; attempt < MUSIC_VOICE_POOL_CAPACITY + 6; attempt += 1) {
        expect(() =>
          internal.spawnToneVoice('triangle', 330, undefined, 12.0, 0.2, 0.005, 0.05, 0.05, 2, 0.25),
        ).not.toThrow();
      }
      expect(ctx.gains.length).toBe(2 + MUSIC_VOICE_POOL_CAPACITY + 6);
      assertPoolFullyClean(
        internal,
        ctx,
        1,
        2,
        'unconditional throwing onended setter rollback',
      );
      engine.dispose();
    }
  });

  it('(d) provides stale onended callback immunity when an old callback fires after slot reuse (active & fading)', () => {
    const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
    const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });
    ctx.currentTime = 1.0;
    engine.attachGraphIfNeeded(ctx, masterGain, whiteBuf, pinkBuf, 1.0);
    const internal = engine as unknown as InternalMusicEngineView;

    // Acquire slot #0 for voice V1 and capture its onended callback
    internal.spawnToneVoice('triangle', 330, undefined, 1.0, 0.25, 0.005, 0.05, 0.05, 2, 0.25);
    const slot = internal.activeVoices[0]!;
    const osc1 = ctx.oscillators[0]!;
    const epoch1 = slot.epoch;
    const staleCallback = osc1.onended as unknown as () => void;
    expect(typeof staleCallback).toBe('function');

    // Finish V1 -> slot returns to tail of FIFO freeVoiceQueue
    osc1.triggerEnded();
    expect(slot.inUse).toBe(false);
    expect(internal.freeVoiceCount).toBe(EXPECTED_POOL_CAPACITY);

    // Firing staleCallback while slot is FREE must be a complete no-op
    expect(() => staleCallback()).not.toThrow();
    expect(internal.freeVoiceCount).toBe(EXPECTED_POOL_CAPACITY);

    // Cycle the other (EXPECTED_POOL_CAPACITY - 1) free slots so the FIFO head returns to `slot`
    for (let i = 0; i < EXPECTED_POOL_CAPACITY - 1; i += 1) {
      const t = 1.1 + i * 0.01;
      ctx.currentTime = t;
      internal.spawnToneVoice('sine', 220, undefined, t, 0.1, 0.004, 0.01, 0.05, 2);
      const tempOsc = ctx.oscillators[ctx.oscillators.length - 1]!;
      tempOsc.triggerEnded();
    }
    expect(internal.freeVoiceCount).toBe(EXPECTED_POOL_CAPACITY);

    // Next spawn MUST reuse the exact same `slot` with rotated epoch for live voice V2!
    ctx.currentTime = 2.0;
    internal.spawnFilteredToneVoice(
      'sawtooth',
      440,
      undefined,
      2.0,
      0.5,
      0.005,
      0.1,
      0.05,
      'lowpass',
      1500,
      undefined,
      1.5,
      2,
      0.3,
    );
    const reusedSlot = internal.activeVoices[0]!;
    const osc2 = ctx.oscillators[ctx.oscillators.length - 1]!;
    const gain2 = ctx.gains[ctx.gains.length - 1]!;
    const filter2 = ctx.filters[ctx.filters.length - 1]!;
    const panner2 = ctx.panners[ctx.panners.length - 1]!;

    expect(reusedSlot).toBe(slot);
    expect(reusedSlot.epoch).toBe((epoch1 + 1) & 3);
    expect(osc2.onended).not.toBe(staleCallback);

    // Fire V1's staleCallback while V2 is ACTIVE -> V2 must be completely unharmed!
    staleCallback();
    expect(internal.activeVoices.includes(reusedSlot)).toBe(true);
    expect(reusedSlot.inUse).toBe(true);
    expect(reusedSlot.released).toBe(false);
    expect(reusedSlot.source).toBe(osc2);
    expect(reusedSlot.gain).toBe(gain2);
    expect(reusedSlot.filter).toBe(filter2);
    expect(reusedSlot.panner).toBe(panner2);
    expect(osc2.disconnectCount).toBe(0);
    expect(gain2.disconnectCount).toBe(0);
    expect(filter2.disconnectCount).toBe(0);
    expect(panner2.disconnectCount).toBe(0);
    expect(internal.freeVoiceCount).toBe(EXPECTED_POOL_CAPACITY - 1);

    // Move V2 into fadingVoices, fire V1's staleCallback again -> V2 fading must ALSO stay unharmed!
    ctx.currentTime = 2.05;
    internal.fadeOutVoice(reusedSlot, 2.05);
    expect(internal.fadingVoices.includes(reusedSlot)).toBe(true);
    staleCallback();
    expect(internal.fadingVoices.includes(reusedSlot)).toBe(true);
    expect(reusedSlot.inUse).toBe(true);
    expect(reusedSlot.fading).toBe(true);
    expect(osc2.disconnectCount).toBe(0);
    expect(internal.freeVoiceCount).toBe(EXPECTED_POOL_CAPACITY - 1);

    // Now V2's legitimate onended fires -> cleanly finalizes & returns slot
    osc2.triggerEnded();
    expect(osc2.disconnectCount).toBe(1);
    expect(gain2.disconnectCount).toBe(1);
    expect(filter2.disconnectCount).toBe(1);
    expect(panner2.disconnectCount).toBe(1);
    assertPoolFullyClean(internal, ctx, 1, 2, 'stale callback immunity');

    // [Audit 44215f05 Finding #1 P1] 4-epoch wraparound collision immunity via source identity (ev.target & this)
    // Rotate `slot` 3 more times (V2 was +1, plus 2 more = +3, then V5 is +4 -> wraps back to `epoch1`) holding live `osc5`.
    // A late browser-queued `ended` callback from `osc1` with `ev.target === osc1` or `this === osc1` MUST NOT kill `osc5`!
    for (let wrap = 0; wrap < 2; wrap += 1) {
      for (let i = 0; i < EXPECTED_POOL_CAPACITY - 1; i += 1) {
        const t = 3.0 + wrap * 2.0 + i * 0.01;
        ctx.currentTime = t;
        internal.spawnToneVoice('sine', 220, undefined, t, 0.1, 0.004, 0.01, 0.05, 2);
        ctx.oscillators[ctx.oscillators.length - 1]!.triggerEnded();
      }
      const tWrap = 4.0 + wrap * 2.0;
      ctx.currentTime = tWrap;
      internal.spawnToneVoice('triangle', 330, undefined, tWrap, 0.1, 0.004, 0.01, 0.05, 2);
      const wrapSlot = internal.activeVoices[0]!;
      expect(wrapSlot).toBe(slot);
      ctx.oscillators[ctx.oscillators.length - 1]!.triggerEnded();
    }
    for (let i = 0; i < EXPECTED_POOL_CAPACITY - 1; i += 1) {
      const t = 10.0 + i * 0.01;
      ctx.currentTime = t;
      internal.spawnToneVoice('sine', 220, undefined, t, 0.1, 0.004, 0.01, 0.05, 2);
      ctx.oscillators[ctx.oscillators.length - 1]!.triggerEnded();
    }
    ctx.currentTime = 11.0;
    internal.spawnToneVoice('triangle', 520, undefined, 11.0, 0.6, 0.005, 0.1, 0.05, 3, 0.25);
    const wrappedSlot = internal.activeVoices[0]!;
    const osc5 = ctx.oscillators[ctx.oscillators.length - 1]!;
    expect(wrappedSlot).toBe(slot);
    expect(wrappedSlot.epoch).toBe(epoch1); // Exact 4-epoch wraparound!
    expect(osc5.onended).toBe(staleCallback); // Exact same pre-bound handler slot!

    // Late queued osc1 ended event with target=osc1 and/or this=osc1 MUST be ignored
    const typedStale = staleCallback as unknown as (this: unknown, ev?: unknown) => void;
    typedStale.call(osc1, { target: osc1 });
    typedStale.call(undefined, { target: osc1 });
    typedStale.call(osc1);
    expect(internal.activeVoices.includes(wrappedSlot), '4-epoch wraparound active voice survived').toBe(true);
    expect(wrappedSlot.inUse).toBe(true);
    expect(wrappedSlot.source).toBe(osc5);
    expect(osc5.disconnectCount).toBe(0);

    // Same wraparound immunity while osc5 is in fadingVoices
    ctx.currentTime = 11.05;
    internal.fadeOutVoice(wrappedSlot, 11.05);
    expect(internal.fadingVoices.includes(wrappedSlot)).toBe(true);
    typedStale.call(osc1, { target: osc1 });
    typedStale.call(osc1);
    expect(internal.fadingVoices.includes(wrappedSlot), '4-epoch wraparound fading voice survived').toBe(true);
    expect(osc5.disconnectCount).toBe(0);

    // Legitimate osc5 ended event cleanly releases & returns slot
    typedStale.call(osc5, { target: osc5 });
    expect(osc5.disconnectCount).toBe(1);
    assertPoolFullyClean(internal, ctx, 1, 2, '4-epoch wraparound source-identity immunity');
    engine.dispose();
  });

  it('(e) prevents double-return and freeVoiceCount corruption on reentrant onended during safeStop() across fadeOutVoice, releaseVoiceImmediate, and stopAllVoicesWithFade', () => {
    // 1. Reentrant onended inside fadeOutVoice() live branch (safeStopAt triggers sync onended)
    {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });
      ctx.currentTime = 1.0;
      engine.attachGraphIfNeeded(ctx, masterGain, whiteBuf, pinkBuf, 1.0);
      const internal = engine as unknown as InternalMusicEngineView;

      internal.spawnFilteredToneVoice(
        'triangle',
        330,
        undefined,
        1.0,
        0.4,
        0.005,
        0.1,
        0.05,
        'lowpass',
        1200,
        undefined,
        1.5,
        2,
        0.25,
      );
      const voice = internal.activeVoices[0]!;
      const osc = ctx.oscillators[0]!;
      osc.syncFireOnStop = true;

      ctx.currentTime = 1.05;
      internal.fadeOutVoice(voice, 1.05);

      expect(osc.disconnectCount).toBe(1);
      assertPoolFullyClean(internal, ctx, 1, 2, 'reentrant fadeOutVoice');
      engine.dispose();
    }

    // 2. Reentrant hostile onended inside releaseVoiceImmediate() (invokes saved callback even after onended=null)
    {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });
      ctx.currentTime = 2.0;
      engine.attachGraphIfNeeded(ctx, masterGain, whiteBuf, pinkBuf, 2.0);
      const internal = engine as unknown as InternalMusicEngineView;

      internal.spawnToneVoice('sawtooth', 440, undefined, 2.0, 0.4, 0.005, 0.1, 0.05, 2, 0.25);
      const voice = internal.activeVoices[0]!;
      const osc = ctx.oscillators[0]!;
      osc.syncFireSavedEvenIfCleared = true;

      internal.releaseVoiceImmediate(voice, true);
      expect(osc.disconnectCount).toBe(1);
      assertPoolFullyClean(internal, ctx, 1, 2, 'reentrant releaseVoiceImmediate');
      engine.dispose();
    }

    // 3. Reentrant onended inside stopAllVoicesWithFade() (active voices + un-faded fading voices + future fading voices)
    {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });
      ctx.currentTime = 3.0;
      engine.attachGraphIfNeeded(ctx, masterGain, whiteBuf, pinkBuf, 3.0);
      const internal = engine as unknown as InternalMusicEngineView;

      // Spawn short voice that will be lookahead-preempted un-faded, plus a future voice, plus active pad voices
      internal.spawnToneVoice('sine', 220, undefined, 2.98, 0.11, 0.004, 0.012, 0.05, 1, 0.2);
      const shortOsc = ctx.oscillators[0]!;
      internal.spawnToneVoice('triangle', 330, undefined, 3.03, 0.32, 0.005, 0.1, 0.05, 1, -0.2);
      const futureOsc = ctx.oscillators[1]!;

      let pad = 0;
      while (internal.activeVoices.length < MAX_MUSIC_VOICES) {
        internal.spawnToneVoice('sine', 240 + pad * 20, undefined, 3.0, 0.6, 0.005, 0.2, 0.05, 4, 0.2);
        pad += 1;
      }
      // Lookahead preempt shortOsc & futureOsc into fadingVoices
      internal.spawnToneVoice('sawtooth', 440, undefined, 3.1, 0.2, 0.005, 0.05, 0.05, 4, 0.25);
      internal.spawnToneVoice('sawtooth', 480, undefined, 3.1, 0.2, 0.005, 0.05, 0.05, 4, -0.25);

      expect(internal.fadingVoices.length).toBeGreaterThanOrEqual(2);

      // Enable synchronous reentrant onended on EVERY source
      for (let i = 0; i < ctx.sources.length; i += 1) {
        ctx.sources[i]!.syncFireOnStop = true;
      }
      futureOsc.syncFireSavedEvenIfCleared = true;

      ctx.currentTime = 3.01;
      internal.stopAllVoicesWithFade(3.01);

      expect(shortOsc.disconnectCount).toBe(1);
      expect(futureOsc.disconnectCount).toBe(1);
      for (let i = 0; i < ctx.sources.length; i += 1) {
        expect(ctx.sources[i]!.disconnectCount).toBe(1);
      }
      assertPoolFullyClean(internal, ctx, 1, 2, 'reentrant stopAllVoicesWithFade');
      engine.dispose();
    }
  });

  it('(f) enforces all static hygiene invariants on src/audio/musicEngine.ts', () => {
    const source = readFileSync(resolve(process.cwd(), 'src/audio/musicEngine.ts'), 'utf8');
    const forbiddenStandaloneOrZombie = /(?:^|[^a-z])waves?(?:[^a-z]|$)|\bzombies?\b|僵尸|丧尸/i;
    const forbiddenCamelWave =
      /\b[wW]aves?(?!Shaper)[A-Z0-9_]|[a-z](?<!Periodic)Waves?(?!Shaper)(?![a-z])/;

    expect(/\bfor\s*\([^)]*\bof\b/.test(source)).toBe(false);
    expect(/`/.test(source)).toBe(false);
    expect(/\bany\b/.test(source)).toBe(false);
    expect(/\bMath\s*\.\s*random\b/.test(source)).toBe(false);
    expect(/\bsetTargetAtTime\b/.test(source)).toBe(false);
    expect(/\.createBuffer\s*\(/.test(source)).toBe(false);
    expect(/@ts-ignore/.test(source)).toBe(false);
    expect(/eslint-disable/.test(source)).toBe(false);
    expect(/\bconsole\s*\.\s*log\b/.test(source)).toBe(false);
    expect(forbiddenStandaloneOrZombie.test(source)).toBe(false);
    expect(forbiddenCamelWave.test(source)).toBe(false);
  });
});
