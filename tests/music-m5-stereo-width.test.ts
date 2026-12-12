import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  MAX_MUSIC_VOICES,
  ProceduralMusicEngine,
  type MusicStateInput,
} from '../src/audio/musicEngine.ts';
import {
  MAX_SPATIAL_PAN,
  SPATIAL_PAN_DEADZONE,
  type AudioBufferLike,
  type AudioBufferSourceNodeLike,
  type AudioContextLike,
  type AudioContextStateLike,
  type AudioEndedHandler,
  type AudioNodeLike,
  type AudioParamLike,
  type AudioToneShape,
  type BiquadFilterNodeLike,
  type DynamicsCompressorNodeLike,
  type GainNodeLike,
  type OscillatorNodeLike,
  type StereoPannerNodeLike,
} from '../src/audio/types.ts';
import type { TidebringerId } from '../src/sim/types.ts';

type ParamOpKind =
  | 'setValueAtTime'
  | 'linearRampToValueAtTime'
  | 'exponentialRampToValueAtTime'
  | 'cancelScheduledValues';

interface ParamOpRecord {
  readonly paramName: string;
  readonly op: ParamOpKind;
  readonly value: number;
  readonly time: number;
}

class MockAudioParam implements AudioParamLike {
  private _value: number;
  readonly ops: ParamOpRecord[] = [];
  private lastScheduledValue: number;
  private lastScheduledTime: number | null = null;
  private readonly paramName: string;
  private readonly violations: string[];
  private readonly minAllowed?: number;
  private readonly maxAllowed?: number;
  throwOnValueSet = false;
  throwOnSetValueAtTime = false;

  constructor(
    paramName: string,
    initialValue: number,
    violations: string[],
    minAllowed?: number,
    maxAllowed?: number,
  ) {
    this.paramName = paramName;
    this._value = initialValue;
    this.lastScheduledValue = initialValue;
    this.violations = violations;
    this.minAllowed = minAllowed;
    this.maxAllowed = maxAllowed;
  }

  get value(): number {
    return this._value;
  }

  set value(next: number) {
    if (this.throwOnValueSet) {
      throw new Error(`${this.paramName}.value setter failed`);
    }
    this.checkBounds(next, 'value');
    this._value = next;
  }

  private checkBounds(v: number, op: string): void {
    if (!Number.isFinite(v)) {
      this.violations.push(`${this.paramName}.${op}: non-finite ${v}`);
      return;
    }
    if (this.minAllowed !== undefined && v < this.minAllowed) {
      this.violations.push(`${this.paramName}.${op}: ${v} < ${this.minAllowed}`);
    }
    if (this.maxAllowed !== undefined && v > this.maxAllowed) {
      this.violations.push(`${this.paramName}.${op}: ${v} > ${this.maxAllowed}`);
    }
  }

  setValueAtTime(value: number, startTime: number): void {
    if (this.throwOnSetValueAtTime) {
      throw new Error(`${this.paramName}.setValueAtTime failed`);
    }
    this.checkBounds(value, 'setValueAtTime');
    if (!Number.isFinite(startTime) || startTime < 0) {
      this.violations.push(`${this.paramName}.setValueAtTime: invalid time ${startTime}`);
    }
    this.ops.push({ paramName: this.paramName, op: 'setValueAtTime', value, time: startTime });
    this._value = value;
    this.lastScheduledValue = value;
    this.lastScheduledTime = startTime;
  }

  linearRampToValueAtTime(value: number, endTime: number): void {
    this.checkBounds(value, 'linearRampToValueAtTime');
    if (!Number.isFinite(endTime) || endTime < 0) {
      this.violations.push(`${this.paramName}.linearRampToValueAtTime: invalid time ${endTime}`);
    }
    this.ops.push({ paramName: this.paramName, op: 'linearRampToValueAtTime', value, time: endTime });
    this._value = value;
    this.lastScheduledValue = value;
    this.lastScheduledTime = endTime;
  }

  exponentialRampToValueAtTime(value: number, endTime: number): void {
    if (!Number.isFinite(value) || value < 0.0001) {
      this.violations.push(`${this.paramName}.exp: target ${value} < 0.0001`);
    }
    if (!Number.isFinite(this.lastScheduledValue) || this.lastScheduledValue <= 0) {
      this.violations.push(`${this.paramName}.exp: start ${this.lastScheduledValue} <= 0`);
    }
    if (!Number.isFinite(endTime) || endTime < 0) {
      this.violations.push(`${this.paramName}.exp: invalid time ${endTime}`);
    }
    if (this.lastScheduledTime !== null && endTime <= this.lastScheduledTime) {
      this.violations.push(`${this.paramName}.exp: endTime ${endTime} <= ${this.lastScheduledTime}`);
    }
    this.ops.push({
      paramName: this.paramName,
      op: 'exponentialRampToValueAtTime',
      value,
      time: endTime,
    });
    this._value = value;
    this.lastScheduledValue = value;
    this.lastScheduledTime = endTime;
  }

  cancelScheduledValues(cancelTime: number): void {
    if (!Number.isFinite(cancelTime) || cancelTime < 0) {
      this.violations.push(`${this.paramName}.cancelScheduledValues: invalid time ${cancelTime}`);
    }
    this.ops.push({
      paramName: this.paramName,
      op: 'cancelScheduledValues',
      value: Number.NaN,
      time: cancelTime,
    });
    this.lastScheduledTime = null;
  }
}

class MockAudioNode implements AudioNodeLike {
  readonly connections: AudioNodeLike[] = [];
  disconnectCount = 0;
  throwOnConnect = false;

  connect(destination: AudioNodeLike): AudioNodeLike {
    if (this.throwOnConnect) {
      throw new Error('AudioNode.connect failed');
    }
    this.connections.push(destination);
    return destination;
  }

  disconnect(): void {
    this.disconnectCount += 1;
  }
}

class MockGainNode extends MockAudioNode implements GainNodeLike {
  readonly label: string;
  readonly gain: MockAudioParam;

  constructor(label: string, violations: string[]) {
    super();
    this.label = label;
    this.gain = new MockAudioParam(`${label}.gain`, 1, violations);
  }
}

class MockBiquadFilterNode extends MockAudioNode implements BiquadFilterNodeLike {
  readonly label: string;
  type: BiquadFilterType = 'lowpass';
  readonly frequency: MockAudioParam;
  readonly Q: MockAudioParam;

  constructor(label: string, violations: string[]) {
    super();
    this.label = label;
    this.frequency = new MockAudioParam(`${label}.frequency`, 350, violations);
    this.Q = new MockAudioParam(`${label}.Q`, 1, violations);
  }
}

class MockStereoPannerNode extends MockAudioNode implements StereoPannerNodeLike {
  readonly label: string;
  readonly pan: MockAudioParam;

  constructor(label: string, violations: string[]) {
    super();
    this.label = label;
    this.pan = new MockAudioParam(`${label}.pan`, 0, violations, -1, 1);
  }
}

class MockAudioBuffer implements AudioBufferLike {
  readonly length: number;
  readonly sampleRate: number;
  private readonly channels: Float32Array[];

  constructor(numberOfChannels: number, length: number, sampleRate: number) {
    this.length = length;
    this.sampleRate = sampleRate;
    const count = Math.max(1, numberOfChannels);
    this.channels = [];
    for (let i = 0; i < count; i += 1) {
      this.channels.push(new Float32Array(length));
    }
  }

  getChannelData(channel: number): Float32Array {
    const ch = this.channels[channel];
    if (!ch) {
      throw new RangeError(`Invalid channel ${channel}`);
    }
    return ch;
  }
}

class MockOscillatorNode extends MockAudioNode implements OscillatorNodeLike {
  type: OscillatorType = 'sine';
  readonly frequency: MockAudioParam;
  onended: AudioEndedHandler | null = null;
  startedAt: number | null = null;
  stoppedAt: number | null = null;
  throwOnStart = false;
  throwOnStop = false;

  constructor(label: string, violations: string[]) {
    super();
    this.frequency = new MockAudioParam(`${label}.frequency`, 440, violations);
  }

  start(when = 0): void {
    if (this.throwOnStart) {
      throw new Error('OscillatorNode.start failed');
    }
    this.startedAt = when;
  }

  stop(when?: number): void {
    if (this.throwOnStop) {
      throw new Error('OscillatorNode.stop failed');
    }
    if (when !== undefined) {
      this.stoppedAt = when;
    }
  }

  triggerEnded(): void {
    const cb = this.onended;
    if (cb) {
      (cb as unknown as () => void)();
    }
  }
}

class MockBufferSourceNode extends MockAudioNode implements AudioBufferSourceNodeLike {
  buffer: AudioBufferLike | null = null;
  loop = false;
  onended: AudioEndedHandler | null = null;
  startedAt: number | null = null;
  stoppedAt: number | null = null;
  throwOnStart = false;
  throwOnStop = false;

  start(when = 0, _offset?: number): void {
    if (this.throwOnStart) {
      throw new Error('BufferSourceNode.start failed');
    }
    this.startedAt = when;
  }

  stop(when?: number): void {
    if (this.throwOnStop) {
      throw new Error('BufferSourceNode.stop failed');
    }
    if (when !== undefined) {
      this.stoppedAt = when;
    }
  }

  triggerEnded(): void {
    const cb = this.onended;
    if (cb) {
      (cb as unknown as () => void)();
    }
  }
}

interface MockContextOptions {
  readonly sampleRate?: number;
  readonly state?: AudioContextStateLike;
  readonly supportStereoPanner?: boolean;
  readonly throwOnCreateStereoPanner?: boolean;
  readonly throwOnPannerValueSet?: boolean;
  readonly throwOnPannerSetValueAtTime?: boolean;
  readonly throwOnPannerConnect?: boolean;
  readonly throwOnSourceStart?: boolean;
  readonly throwOnSourceStop?: boolean;
}

class MockStereoAudioContext implements AudioContextLike {
  state: AudioContextStateLike;
  currentTime = 0;
  readonly sampleRate: number;
  readonly destination: MockAudioNode = new MockAudioNode();

  readonly oscillators: MockOscillatorNode[] = [];
  readonly bufferSources: MockBufferSourceNode[] = [];
  readonly gains: MockGainNode[] = [];
  readonly filters: MockBiquadFilterNode[] = [];
  readonly panners: MockStereoPannerNode[] = [];
  readonly violations: string[] = [];

  createStereoPanner?: () => StereoPannerNodeLike;
  createStereoPannerCalls = 0;
  createBufferCalls = 0;

  throwOnCreateStereoPanner: boolean;
  throwOnPannerValueSet: boolean;
  throwOnPannerSetValueAtTime: boolean;
  throwOnPannerConnect: boolean;
  throwOnSourceStart: boolean;
  throwOnSourceStop: boolean;

  constructor(options: MockContextOptions = {}) {
    this.sampleRate = options.sampleRate ?? 48000;
    this.state = options.state ?? 'running';
    this.throwOnCreateStereoPanner = options.throwOnCreateStereoPanner ?? false;
    this.throwOnPannerValueSet = options.throwOnPannerValueSet ?? false;
    this.throwOnPannerSetValueAtTime = options.throwOnPannerSetValueAtTime ?? false;
    this.throwOnPannerConnect = options.throwOnPannerConnect ?? false;
    this.throwOnSourceStart = options.throwOnSourceStart ?? false;
    this.throwOnSourceStop = options.throwOnSourceStop ?? false;

    if (options.supportStereoPanner !== false) {
      this.createStereoPanner = (): StereoPannerNodeLike => {
        this.createStereoPannerCalls += 1;
        if (this.throwOnCreateStereoPanner) {
          throw new Error('createStereoPanner unsupported or failed');
        }
        const panner = new MockStereoPannerNode(`panner#${this.panners.length}`, this.violations);
        panner.pan.throwOnValueSet = this.throwOnPannerValueSet;
        panner.pan.throwOnSetValueAtTime = this.throwOnPannerSetValueAtTime;
        panner.throwOnConnect = this.throwOnPannerConnect;
        this.panners.push(panner);
        return panner;
      };
    }
  }

  async resume(): Promise<void> {
    if (this.state !== 'closed') {
      this.state = 'running';
    }
  }

  async close(): Promise<void> {
    this.state = 'closed';
  }

  createOscillator(): OscillatorNodeLike {
    const osc = new MockOscillatorNode(`osc#${this.oscillators.length}`, this.violations);
    osc.throwOnStart = this.throwOnSourceStart;
    osc.throwOnStop = this.throwOnSourceStop;
    this.oscillators.push(osc);
    return osc;
  }

  createGain(): GainNodeLike {
    const gain = new MockGainNode(`gain#${this.gains.length}`, this.violations);
    this.gains.push(gain);
    return gain;
  }

  createBiquadFilter(): BiquadFilterNodeLike {
    const filter = new MockBiquadFilterNode(`filter#${this.filters.length}`, this.violations);
    this.filters.push(filter);
    return filter;
  }

  createBuffer(numberOfChannels: number, length: number, sampleRate: number): AudioBufferLike {
    this.createBufferCalls += 1;
    return new MockAudioBuffer(numberOfChannels, length, sampleRate);
  }

  createBufferSource(): AudioBufferSourceNodeLike {
    const src = new MockBufferSourceNode();
    src.throwOnStart = this.throwOnSourceStart;
    src.throwOnStop = this.throwOnSourceStop;
    this.bufferSources.push(src);
    return src;
  }

  createDynamicsCompressor(): DynamicsCompressorNodeLike {
    throw new Error('ProceduralMusicEngine must not create DynamicsCompressorNode');
  }
}

function makeState(overrides: Partial<MusicStateInput> = {}): MusicStateInput {
  return {
    phase: 'combat',
    tide: 1,
    armoryOpen: false,
    showcaseOpen: false,
    bossWarningActive: false,
    bossWarningProgress: 0,
    activeBossId: null,
    activeBossForm: 1,
    activeBossHpRatio: 1,
    combatIntensity: 0.2,
    turretOverheated: false,
    climaxOutroAct: 'idle',
    tabHidden: false,
    ...overrides,
  };
}

function createHarness(options: MockContextOptions = {}) {
  const ctx = new MockStereoAudioContext(options);
  const masterGain = new MockGainNode('master', ctx.violations);
  const whiteBuf = new MockAudioBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const pinkBuf = new MockAudioBuffer(1, ctx.sampleRate, ctx.sampleRate);
  return { ctx, masterGain, whiteBuf, pinkBuf };
}

function stepSimulation(
  engine: ProceduralMusicEngine,
  ctx: MockStereoAudioContext,
  masterGain: AudioNodeLike,
  whiteBuf: AudioBufferLike | null,
  pinkBuf: AudioBufferLike | null,
  state: MusicStateInput,
  startSec: number,
  durationSec: number,
  dtSec = 0.04,
): number {
  let t = startSec;
  const end = startSec + durationSec;
  while (t <= end + 1e-9) {
    ctx.currentTime = t;
    engine.update(ctx, masterGain, whiteBuf, pinkBuf, state, t);
    t += dtSec;
  }
  return t;
}

function getVoiceGain(source: MockAudioNode): MockGainNode | null {
  for (const dest of source.connections) {
    if (dest instanceof MockGainNode) {
      return dest;
    }
    if (dest instanceof MockBiquadFilterNode) {
      for (const fDest of dest.connections) {
        if (fDest instanceof MockGainNode) {
          return fDest;
        }
      }
    }
  }
  return null;
}

function getVoiceFilter(source: MockAudioNode): MockBiquadFilterNode | null {
  for (const dest of source.connections) {
    if (dest instanceof MockBiquadFilterNode) {
      return dest;
    }
  }
  return null;
}

function getVoicePanner(source: MockAudioNode): MockStereoPannerNode | null {
  const gain = getVoiceGain(source);
  if (!gain) {
    return null;
  }
  for (const dest of gain.connections) {
    if (dest instanceof MockStereoPannerNode) {
      return dest;
    }
  }
  return null;
}

function getOscStartHz(osc: MockOscillatorNode): number {
  const firstOp = osc.frequency.ops[0];
  return firstOp ? firstOp.value : osc.frequency.value;
}

interface InternalVoiceSpawners {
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
}

describe('M5.3-A: Zero-Leak Stereo Width for High-Frequency Music Layers', () => {
  describe('1. Spatial pan toggle, constructor option & telemetry', () => {
    it('defaults spatialPanEnabled to true and allocates zero nodes in constructor', () => {
      const { ctx } = createHarness();
      const engine = new ProceduralMusicEngine();

      expect(engine.isSpatialPanEnabled()).toBe(true);
      expect(ctx.panners.length).toBe(0);
      expect(ctx.createStereoPannerCalls).toBe(0);
    });

    it('honors constructor spatialPanEnabled: false and creates 0 StereoPannerNodes across Combat, Boss F2/F3, and Tide Recede', () => {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.5, spatialPanEnabled: false });
      expect(engine.isSpatialPanEnabled()).toBe(false);

      let t = 0;
      t = stepSimulation(
        engine,
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeState({ phase: 'combat', tide: 10, combatIntensity: 0.9 }),
        t,
        2.0,
      );
      t = stepSimulation(
        engine,
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeState({
          phase: 'combat',
          tide: 10,
          activeBossId: 'tidebringer-veilcaster',
          activeBossForm: 3,
        }),
        t,
        2.0,
      );
      stepSimulation(
        engine,
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeState({ phase: 'victory', tide: 20, climaxOutroAct: 'tide_recede' }),
        t,
        3.0,
      );

      expect(ctx.oscillators.length).toBeGreaterThan(10);
      expect(ctx.bufferSources.length).toBeGreaterThan(4);
      expect(ctx.panners.length).toBe(0);
      expect(ctx.createStereoPannerCalls).toBe(0);
      expect(engine.getTelemetry().spatialPanEnabled).toBe(false);
      expect(ctx.violations).toEqual([]);
      engine.dispose();
    });

    it('setSpatialPanEnabled(false) stops creating new panners mid-playback while cleanly disconnecting existing ones', () => {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });

      let t = stepSimulation(
        engine,
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeState({
          phase: 'combat',
          tide: 10,
          activeBossId: 'tidebringer-veilcaster',
          activeBossForm: 2,
        }),
        0,
        1.6,
      );

      expect(engine.getTelemetry().spatialPanEnabled).toBe(true);
      const pannersBeforeDisable = ctx.panners.length;
      expect(pannersBeforeDisable).toBeGreaterThan(0);

      const liveBeforeDisable = ctx.panners.filter((p) => p.disconnectCount === 0);
      expect(liveBeforeDisable.length).toBeGreaterThan(0);

      engine.setSpatialPanEnabled(false);
      expect(engine.isSpatialPanEnabled()).toBe(false);
      expect(engine.getTelemetry().spatialPanEnabled).toBe(false);

      // [R5.5 Audit P1-2] All live (active & future-scheduled) panners MUST be recentered immediately upon disable
      for (const panner of liveBeforeDisable) {
        const lastOp = panner.pan.ops[panner.pan.ops.length - 1];
        expect(lastOp).toBeDefined();
        expect(lastOp!.value).toBe(0);
      }

      t = stepSimulation(
        engine,
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeState({
          phase: 'combat',
          tide: 10,
          activeBossId: 'tidebringer-veilcaster',
          activeBossForm: 3,
        }),
        t,
        2.0,
      );
      expect(ctx.panners.length).toBe(pannersBeforeDisable);
      // Pre-disable panners MUST disconnect cleanly before engine.dispose() as voices expire
      for (const panner of ctx.panners) {
        expect(panner.disconnectCount).toBeGreaterThanOrEqual(1);
      }

      // Re-enabling resumes stereo panner creation on high layers
      engine.setSpatialPanEnabled(true);
      expect(engine.isSpatialPanEnabled()).toBe(true);
      expect(engine.getTelemetry().spatialPanEnabled).toBe(true);
      stepSimulation(
        engine,
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeState({ phase: 'victory', tide: 20, climaxOutroAct: 'tide_recede' }),
        t,
        2.0,
      );
      expect(ctx.panners.length).toBeGreaterThan(pannersBeforeDisable);

      engine.dispose();
      for (const panner of ctx.panners) {
        expect(panner.disconnectCount).toBeGreaterThanOrEqual(1);
      }
      expect(ctx.violations).toEqual([]);
    });
  });

  describe('2. Fast path, clamping [-0.65, +0.65], deadzone (< 0.02) & backward compatibility', () => {
    it('creates 0 panners for omitted, zero, non-finite, or sub-deadzone pan values and clamps extremes to [-0.65, +0.65]', () => {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });
      expect(engine.attachGraphIfNeeded(ctx, masterGain, whiteBuf, pinkBuf, 0)).toBe(true);
      const musicFilter = ctx.filters[0]!;
      const spawner = engine as unknown as InternalVoiceSpawners;

      // Fast-path cases: 0 panners created, wired directly to musicFilter
      const fastPathPans: ReadonlyArray<number | undefined> = [
        undefined,
        0,
        -0,
        Number.NaN,
        Number.POSITIVE_INFINITY,
        Number.NEGATIVE_INFINITY,
        SPATIAL_PAN_DEADZONE - 0.001,
        -(SPATIAL_PAN_DEADZONE - 0.001),
      ];
      let t = 0.05;
      for (const pan of fastPathPans) {
        const oscBefore = ctx.oscillators.length;
        spawner.spawnFilteredToneVoice(
          'triangle',
          440,
          undefined,
          t,
          0.08,
          0.004,
          0.01,
          0.05,
          'bandpass',
          1600,
          undefined,
          2.0,
          2,
          pan,
        );
        const osc = ctx.oscillators[oscBefore]!;
        const gain = getVoiceGain(osc);
        expect(gain).not.toBeNull();
        expect(gain!.connections).toContain(musicFilter);
        expect(getVoicePanner(osc)).toBeNull();
        t += 0.1;
      }
      // Also test noise fast-path with omitted pan (backward-compatible signature)
      ctx.currentTime = t + 0.5;
      engine.getTelemetry();
      t = ctx.currentTime + 0.05;
      const monoNoiseBefore = ctx.bufferSources.length;
      spawner.spawnNoiseVoice('white', t, 0.04, 0.002, 0.04, 'highpass', 7000, undefined, 1.0, 1);
      expect(ctx.bufferSources.length).toBe(monoNoiseBefore + 1);
      expect(getVoiceGain(ctx.bufferSources[monoNoiseBefore]!)?.connections).toContain(musicFilter);
      expect(ctx.panners.length).toBe(0);
      expect(ctx.createStereoPannerCalls).toBe(0);

      // Stereo cases: exact boundary & extreme clamping to [-0.65, +0.65]
      const stereoCases: ReadonlyArray<{ readonly input: number; readonly expected: number }> = [
        { input: SPATIAL_PAN_DEADZONE, expected: SPATIAL_PAN_DEADZONE },
        { input: -SPATIAL_PAN_DEADZONE, expected: -SPATIAL_PAN_DEADZONE },
        { input: 0.99, expected: MAX_SPATIAL_PAN },
        { input: -1.5, expected: -MAX_SPATIAL_PAN },
      ];
      for (const sc of stereoCases) {
        t += 0.12;
        const oscBefore = ctx.oscillators.length;
        spawner.spawnFilteredToneVoice(
          'triangle',
          440,
          undefined,
          t,
          0.06,
          0.004,
          0.01,
          0.05,
          'bandpass',
          1800,
          undefined,
          2.0,
          2,
          sc.input,
        );
        const osc = ctx.oscillators[oscBefore]!;
        const gain = getVoiceGain(osc);
        const panner = getVoicePanner(osc);
        expect(panner).not.toBeNull();
        expect(gain!.connections).toEqual([panner]);
        expect(panner!.connections).toEqual([musicFilter]);
        expect(panner!.pan.value).toBeCloseTo(sc.expected, 6);
        expect(panner!.pan.ops[0]?.op).toBe('setValueAtTime');
        expect(panner!.pan.ops[0]?.value).toBeCloseTo(sc.expected, 6);
        expect(panner!.pan.ops[0]?.time).toBeCloseTo(t, 6);
      }

      // Noise stereo path check (advance clock to prune prior voices)
      ctx.currentTime = t + 0.5;
      engine.getTelemetry();
      t = ctx.currentTime + 0.05;
      const noiseBefore = ctx.bufferSources.length;
      spawner.spawnNoiseVoice('white', t, 0.04, 0.002, 0.04, 'highpass', 7000, undefined, 1.0, 1, 0.9);
      expect(ctx.bufferSources.length).toBe(noiseBefore + 1);
      const noiseSrc = ctx.bufferSources[noiseBefore]!;
      const noisePanner = getVoicePanner(noiseSrc);
      expect(noisePanner).not.toBeNull();
      expect(noisePanner!.pan.value).toBeCloseTo(MAX_SPATIAL_PAN, 6);
      expect(noisePanner!.pan.ops[0]?.op).toBe('setValueAtTime');
      expect(noisePanner!.pan.ops[0]?.value).toBeCloseTo(MAX_SPATIAL_PAN, 6);
      expect(noisePanner!.pan.ops[0]?.time).toBeCloseTo(t, 6);
      expect(noisePanner!.connections).toEqual([musicFilter]);

      engine.dispose();
      for (const panner of ctx.panners) {
        expect(panner.disconnectCount).toBeGreaterThanOrEqual(1);
      }
      expect(ctx.violations).toEqual([]);
    });
  });

  describe('3. Mono fallback & throwing StereoPanner resilience (zero leaks)', () => {
    it('falls back seamlessly to mono when ctx.createStereoPanner is absent', () => {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness({ supportStereoPanner: false });
      const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });

      stepSimulation(
        engine,
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeState({
          phase: 'combat',
          tide: 10,
          activeBossId: 'tidebringer-veilcaster',
          activeBossForm: 3,
        }),
        0,
        2.0,
      );

      expect(ctx.oscillators.length).toBeGreaterThan(10);
      expect(ctx.bufferSources.length).toBeGreaterThan(2);
      expect(ctx.panners.length).toBe(0);
      const musicFilter = ctx.filters[0]!;
      for (const osc of ctx.oscillators) {
        expect(getVoiceGain(osc)?.connections).toContain(musicFilter);
      }
      expect(ctx.violations).toEqual([]);
      engine.dispose();
    });

    it('gracefully falls back to mono without aborting voices when createStereoPanner() throws', () => {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness({
        throwOnCreateStereoPanner: true,
      });
      const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });

      stepSimulation(
        engine,
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeState({ phase: 'victory', tide: 20, climaxOutroAct: 'tide_recede' }),
        0,
        2.5,
      );

      expect(ctx.createStereoPannerCalls).toBeGreaterThan(0);
      expect(ctx.panners.length).toBe(0);
      expect(ctx.oscillators.length).toBeGreaterThanOrEqual(4);
      const musicFilter = ctx.filters[0]!;
      for (const osc of ctx.oscillators) {
        expect(osc.startedAt).not.toBeNull();
        expect(getVoiceGain(osc)?.connections).toContain(musicFilter);
      }
      expect(ctx.violations).toEqual([]);
      engine.dispose();
    });

    it('disconnects leaked panner and falls back to mono when pan.value setter, pan.setValueAtTime, or panner.connect throws', () => {
      for (const mode of ['valueSetter', 'setValueAtTime', 'connect'] as const) {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness({
          throwOnPannerValueSet: mode === 'valueSetter',
          throwOnPannerSetValueAtTime: mode === 'setValueAtTime',
          throwOnPannerConnect: mode === 'connect',
        });
        const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });

        stepSimulation(
          engine,
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ phase: 'victory', tide: 20, climaxOutroAct: 'tide_recede' }),
          0,
          2.5,
        );

        expect(ctx.panners.length, mode).toBeGreaterThan(0);
        for (const panner of ctx.panners) {
          expect(panner.disconnectCount, `${mode}: failed panner must disconnect`).toBeGreaterThanOrEqual(1);
        }
        const musicFilter = ctx.filters[0]!;
        expect(ctx.oscillators.length, mode).toBeGreaterThanOrEqual(4);
        for (const osc of ctx.oscillators) {
          expect(osc.startedAt, `${mode}: voice still starts in mono`).not.toBeNull();
          expect(getVoiceGain(osc)?.connections, `${mode}: wired to musicFilter`).toContain(musicFilter);
        }
        expect(ctx.violations, mode).toEqual([]);
        engine.dispose();
      }
    });

    it('disconnects StereoPannerNode on rollback when source.start() or source.stop() throws', () => {
      for (const failOn of ['start', 'stop'] as const) {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness({
          throwOnSourceStart: failOn === 'start',
          throwOnSourceStop: failOn === 'stop',
        });
        const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });
        expect(engine.attachGraphIfNeeded(ctx, masterGain, whiteBuf, pinkBuf, 0)).toBe(true);
        const spawner = engine as unknown as InternalVoiceSpawners;

        spawner.spawnToneVoice('triangle', 330, undefined, 0.1, 0.2, 0.01, 0.02, 0.05, 2, 0.28);
        spawner.spawnFilteredToneVoice(
          'triangle',
          330,
          undefined,
          0.2,
          0.2,
          0.01,
          0.02,
          0.05,
          'bandpass',
          1800,
          undefined,
          2.2,
          2,
          -0.28,
        );
        spawner.spawnNoiseVoice('white', 0.3, 0.04, 0.002, 0.04, 'highpass', 7000, undefined, 1.0, 1, 0.22);

        expect(ctx.panners.length, failOn).toBe(3);
        expect(engine.getTelemetry().activeMusicVoices, failOn).toBe(0);
        for (const panner of ctx.panners) {
          expect(panner.disconnectCount, `${failOn}: rollback disconnects panner`).toBeGreaterThanOrEqual(1);
        }
        engine.dispose();
      }
    });
  });

  describe('4. Musical stereo placement & rock-solid mono bass discipline', () => {
    it('keeps Combat kick/bass/low voices (< 180Hz) strictly centered (0 panners) while alternating hi-hats L/R', () => {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });

      // Layer 1 + Layer 2 + Layer 3 full combat for ~3 seconds (~2 bars)
      stepSimulation(
        engine,
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeState({ phase: 'combat', tide: 12, combatIntensity: 0.85 }),
        0,
        3.0,
      );

      // Every oscillator < 180Hz (kick, sub-bass, mid-bass riff, low pulse) MUST have 0 panners
      const lowOscs = ctx.oscillators.filter((osc) => getOscStartHz(osc) < 180);
      expect(lowOscs.length).toBeGreaterThan(10);
      for (const osc of lowOscs) {
        expect(getVoicePanner(osc)).toBeNull();
      }

      // Layer 1 offbeat hi-hats (filter start 6800Hz) MUST alternate L/R (-0.22 / +0.22)
      const l1Hats = ctx.bufferSources.filter((src) => {
        const f = getVoiceFilter(src);
        return f !== null && f.type === 'highpass' && Math.abs((f.frequency.ops[0]?.value ?? 0) - 6800) < 5;
      });
      expect(l1Hats.length).toBeGreaterThanOrEqual(4);
      const l1Pans = l1Hats.map((src) => getVoicePanner(src)?.pan.value ?? 0);
      for (let i = 0; i < l1Pans.length; i += 1) {
        expect(Math.abs(l1Pans[i]!)).toBeCloseTo(0.22, 5);
        if (i > 0) {
          expect(Math.sign(l1Pans[i]!)).toBe(-Math.sign(l1Pans[i - 1]!));
        }
      }

      // Layer 3 16th hi-hats (filter start 7800Hz) MUST alternate L/R (-0.22 / +0.22)
      const l3Hats = ctx.bufferSources.filter((src) => {
        const f = getVoiceFilter(src);
        return f !== null && f.type === 'highpass' && Math.abs((f.frequency.ops[0]?.value ?? 0) - 7800) < 5;
      });
      expect(l3Hats.length).toBeGreaterThanOrEqual(6);
      const l3Pans = l3Hats.map((src) => getVoicePanner(src)?.pan.value ?? 0);
      for (let i = 0; i < l3Pans.length; i += 1) {
        expect(Math.abs(l3Pans[i]!)).toBeCloseTo(0.22, 5);
        if (i > 0) {
          expect(Math.sign(l3Pans[i]!)).toBe(-Math.sign(l3Pans[i - 1]!));
        }
      }

      expect(ctx.violations).toEqual([]);
      engine.dispose();
    });

    it('keeps Boss low voices (< 180Hz) strictly mono center while spreading Boss Form 2/3 high arps and metallic accents across L/R within [-0.65, +0.65]', () => {
      const bossScenarios: ReadonlyArray<{
        readonly bossId: TidebringerId;
        readonly form: 2 | 3;
      }> = [
        { bossId: 'tidebringer-ironspine', form: 2 },
        { bossId: 'tidebringer-ironspine', form: 3 },
        { bossId: 'tidebringer-veilcaster', form: 2 },
        { bossId: 'tidebringer-veilcaster', form: 3 },
        { bossId: 'tidebringer-breachfang', form: 2 },
        { bossId: 'tidebringer-breachfang', form: 3 },
        { bossId: 'tidebringer-ashencrown', form: 3 },
      ];

      for (const sc of bossScenarios) {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.5, seed: 0x5301 });

        stepSimulation(
          engine,
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({
            phase: 'combat',
            tide: 15,
            activeBossId: sc.bossId,
            activeBossForm: sc.form,
            activeBossHpRatio: 0.5,
          }),
          0,
          2.6,
        );

        // Low-frequency voices (< 180Hz kick/bass/sub/low-brass) MUST create 0 panners
        const lowOscs = ctx.oscillators.filter((osc) => getOscStartHz(osc) < 180);
        expect(lowOscs.length, `${sc.bossId} F${sc.form} has low voices`).toBeGreaterThan(0);
        for (const osc of lowOscs) {
          expect(getVoicePanner(osc), `${sc.bossId} F${sc.form} <180Hz centered`).toBeNull();
        }

        // High layers MUST pan across both negative and positive values within [-0.65, +0.65]
        const panValues = ctx.panners.map((p) => p.pan.value);
        expect(panValues.length, `${sc.bossId} F${sc.form} creates stereo panners`).toBeGreaterThan(0);
        expect(panValues.some((v) => v < -0.05), `${sc.bossId} F${sc.form} has left pans`).toBe(true);
        expect(panValues.some((v) => v > 0.05), `${sc.bossId} F${sc.form} has right pans`).toBe(true);
        for (const v of panValues) {
          expect(Math.abs(v), `${sc.bossId} F${sc.form} within MAX_SPATIAL_PAN`).toBeLessThanOrEqual(
            MAX_SPATIAL_PAN + 1e-9,
          );
          expect(Math.abs(v), `${sc.bossId} F${sc.form} outside deadzone`).toBeGreaterThanOrEqual(
            SPATIAL_PAN_DEADZONE - 1e-9,
          );
        }

        expect(ctx.violations, `${sc.bossId} F${sc.form}`).toEqual([]);
        engine.dispose();
      }
    });

    it('keeps Armory drones and Boss Warning core/low pulses strictly centered (0 panners) while confining boss_warning panners to M5.12 high-frequency layers', () => {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });

      const t = stepSimulation(
        engine,
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeState({ armoryOpen: true }),
        0,
        2.0,
      );

      // 1. Armory phase: all Armory oscillators + pink noise MUST remain strictly centered (0 panners)
      expect(ctx.oscillators.length).toBeGreaterThan(0);
      expect(ctx.bufferSources.length).toBeGreaterThan(0);
      expect(ctx.panners.length).toBe(0);

      const oscBeforeWarn = ctx.oscillators.length;
      const bufBeforeWarn = ctx.bufferSources.length;

      stepSimulation(
        engine,
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeState({
          phase: 'boss_intro',
          tide: 5,
          bossWarningActive: true,
          bossWarningProgress: 0.85,
        }),
        t,
        1.5,
      );

      const warnOscs = ctx.oscillators.slice(oscBeforeWarn);
      const warnBufs = ctx.bufferSources.slice(bufBeforeWarn);
      expect(warnOscs.length).toBeGreaterThan(4);

      // 2. Boss Warning core/low pulses (< 180Hz and all unfiltered core saw/tri/square pulses): strictly 0 panners
      let corePulseCount = 0;
      const accountedPanners = new Set<MockStereoPannerNode>();
      for (const osc of warnOscs) {
        const startHz = getOscStartHz(osc);
        const filter = getVoiceFilter(osc);
        const panner = getVoicePanner(osc);
        if (startHz < 180 || filter === null) {
          corePulseCount += 1;
          expect(panner).toBeNull();
        } else {
          // M5.12 high-frequency filtered metallic pulse (>= 440Hz, |pan| <= 0.28)
          expect(osc.type).toBe('sawtooth');
          expect(filter.type).toBe('bandpass');
          expect(startHz).toBeGreaterThanOrEqual(440 - 1e-6);
          if (panner !== null) {
            expect(Math.abs(panner.pan.value)).toBeLessThanOrEqual(0.28 + 1e-9);
            accountedPanners.add(panner);
          }
        }
      }
      expect(corePulseCount).toBeGreaterThan(4);

      // 3. Boss Warning noise swells: any panner belongs strictly to M5.12 >= 380Hz bandpass swell with |pan| <= 0.28
      for (const src of warnBufs) {
        const filter = getVoiceFilter(src);
        const panner = getVoicePanner(src);
        expect(filter).not.toBeNull();
        expect(filter!.type).toBe('bandpass');
        const filterStartHz = filter!.frequency.ops[0]?.value ?? filter!.frequency.value;
        expect(filterStartHz).toBeGreaterThanOrEqual(380 - 1e-6);
        if (panner !== null) {
          expect(Math.abs(panner.pan.value)).toBeLessThanOrEqual(0.28 + 1e-9);
          accountedPanners.add(panner);
        }
      }

      expect(ctx.panners.length).toBeGreaterThan(0);
      expect(accountedPanners.size).toBe(ctx.panners.length);
      expect(ctx.violations).toEqual([]);
      engine.dispose();

      // 4. spatialPanEnabled: false collapses all Armory + boss_warning voices to 0 panners
      const hMono = createHarness();
      const eMono = new ProceduralMusicEngine({ musicVolume: 0.5, spatialPanEnabled: false });
      const tMono = stepSimulation(
        eMono,
        hMono.ctx,
        hMono.masterGain,
        hMono.whiteBuf,
        hMono.pinkBuf,
        makeState({ armoryOpen: true }),
        0,
        2.0,
      );
      stepSimulation(
        eMono,
        hMono.ctx,
        hMono.masterGain,
        hMono.whiteBuf,
        hMono.pinkBuf,
        makeState({
          phase: 'boss_intro',
          tide: 5,
          bossWarningActive: true,
          bossWarningProgress: 0.85,
        }),
        tMono,
        1.5,
      );
      expect(hMono.ctx.oscillators.length).toBeGreaterThan(4);
      expect(hMono.ctx.panners.length).toBe(0);
      expect(hMono.ctx.violations).toEqual([]);
      eMono.dispose();
    });

    it('spreads Tide Recede upper dawn chord (>= 180Hz) while strictly keeping all < 180Hz fundamentals mono center across Tide Recede, Victory, and Defeat', () => {
      // Tide Recede dawn chord: D3 (146.83 Hz < 180Hz) centered mono; A3/D4/F#4 spread across stereo
      {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });
        stepSimulation(
          engine,
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ phase: 'victory', tide: 20, climaxOutroAct: 'tide_recede' }),
          0,
          3.2,
        );

        const firstBarOscs = ctx.oscillators.slice(0, 4);
        expect(firstBarOscs.length).toBe(4);
        expect(getOscStartHz(firstBarOscs[0]!)).toBeLessThan(180);
        expect(getVoicePanner(firstBarOscs[0]!)).toBeNull();
        expect(getVoicePanner(firstBarOscs[1]!)?.pan.value).toBeCloseTo(-0.24, 5);
        expect(getVoicePanner(firstBarOscs[2]!)?.pan.value).toBeCloseTo(0.09, 5);
        expect(getVoicePanner(firstBarOscs[3]!)?.pan.value).toBeCloseTo(0.28, 5);

        // [R5.5 Audit P1-2] Disabling spatial pan mid-chord centers sustained & lookahead panners immediately
        const liveChordPanners = ctx.panners.filter((p) => p.disconnectCount === 0);
        expect(liveChordPanners.length).toBeGreaterThan(0);
        engine.setSpatialPanEnabled(false);
        for (const panner of liveChordPanners) {
          const lastOp = panner.pan.ops[panner.pan.ops.length - 1];
          expect(lastOp).toBeDefined();
          expect(lastOp!.value).toBe(0);
        }

        // [R5.6 Audit P2-1] Redundant setSpatialPanEnabled(false) or rapid false->true->false within 7ms MUST NOT re-cancel in-flight recenter ramp
        const opsCountsAfterFirstDisable = liveChordPanners.map((p) => p.pan.ops.length);
        ctx.currentTime += 0.007;
        engine.setSpatialPanEnabled(false);
        engine.setSpatialPanEnabled(true);
        engine.setSpatialPanEnabled(false);
        for (let i = 0; i < liveChordPanners.length; i += 1) {
          expect(liveChordPanners[i]!.pan.ops.length).toBe(opsCountsAfterFirstDisable[i]);
        }

        expect(ctx.violations).toEqual([]);
        engine.dispose();
      }

      // Victory mode: D3 root centered (0 panners), upper fifth/third/chimes spread L/R
      {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });
        stepSimulation(
          engine,
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ phase: 'victory', tide: 20, climaxOutroAct: 'settlement' }),
          0,
          8.0,
        );

        const rootOscs = ctx.oscillators.filter((osc) => getOscStartHz(osc) < 180);
        expect(rootOscs.length).toBeGreaterThan(0);
        for (const osc of rootOscs) {
          expect(getVoicePanner(osc)).toBeNull();
        }
        const upperPans = ctx.panners.map((p) => p.pan.value);
        expect(upperPans.some((v) => v < -0.05)).toBe(true);
        expect(upperPans.some((v) => v > 0.05)).toBe(true);
        expect(ctx.violations).toEqual([]);
        engine.dispose();
      }

      // Defeat decay pad: all 5 voices are sub-180Hz fundamentals (174.61..73.42 Hz) -> strictly mono center (0 panners)
      {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });
        stepSimulation(
          engine,
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ phase: 'defeat', tide: 8 }),
          0,
          0.5,
        );

        expect(ctx.oscillators.length).toBe(5);
        for (const osc of ctx.oscillators) {
          expect(getOscStartHz(osc)).toBeLessThan(180);
          expect(getVoicePanner(osc)).toBeNull();
        }
        expect(ctx.panners.length).toBe(0);
        expect(ctx.violations).toEqual([]);
        engine.dispose();
      }
    });

    it('produces deterministic, repeatable stereo pan sequences across identical runs', () => {
      const runOnce = (): number[] => {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.5, seed: 0xbeef });
        stepSimulation(
          engine,
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({
            phase: 'combat',
            tide: 20,
            activeBossId: 'tidebringer-ashencrown',
            activeBossForm: 3,
          }),
          0,
          2.4,
        );
        const pans = ctx.panners.map((p) => p.pan.value);
        engine.dispose();
        return pans;
      };

      const runA = runOnce();
      const runB = runOnce();
      expect(runA.length).toBeGreaterThan(6);
      expect(runA).toEqual(runB);
    });
  });

  describe('5. 100% Zero-Leak StereoPannerNode disconnection across every lifecycle path', () => {
    it('disconnects 100% of panners on natural onended completion', () => {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });

      stepSimulation(
        engine,
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeState({
          phase: 'combat',
          tide: 10,
          activeBossId: 'tidebringer-veilcaster',
          activeBossForm: 3,
        }),
        0,
        1.2,
      );
      expect(ctx.panners.length).toBeGreaterThan(4);

      for (const osc of ctx.oscillators) {
        osc.triggerEnded();
      }
      for (const src of ctx.bufferSources) {
        src.triggerEnded();
      }

      expect(engine.getTelemetry().activeMusicVoices).toBe(0);
      for (const panner of ctx.panners) {
        expect(panner.disconnectCount).toBeGreaterThanOrEqual(1);
      }
      expect(ctx.violations).toEqual([]);
      engine.dispose();
    });

    it('disconnects 100% of panners on fadeOutVoice (both active & future-scheduled voices)', () => {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });

      // Tide Recede spawns both immediate & lookahead stereo chord voices
      const t = stepSimulation(
        engine,
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeState({ phase: 'victory', tide: 20, climaxOutroAct: 'tide_recede' }),
        0,
        1.5,
      );
      expect(ctx.panners.length).toBeGreaterThan(0);

      // Transition to climax detonation triggers stopAllVoicesWithFade()
      ctx.currentTime = t;
      engine.update(
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeState({ phase: 'combat', tide: 20, climaxOutroAct: 'detonation' }),
        t,
      );
      // Advance clock past fade expiry and let remaining fading voices finalize
      ctx.currentTime = t + 0.5;
      engine.getTelemetry();

      for (const panner of ctx.panners) {
        expect(panner.disconnectCount).toBeGreaterThanOrEqual(1);
      }
      expect(ctx.violations).toEqual([]);
      engine.dispose();
    });

    it('immediately disconnects panners on future-scheduled fadeOutVoice, fading-cap eviction, and backwards clock jumps', () => {
      // Case A: future-scheduled voice (startedAtSec > fadeStart) disconnects panner immediately on suspend()
      {
        const h = createHarness();
        const eng = new ProceduralMusicEngine({ musicVolume: 0.5 });
        expect(eng.attachGraphIfNeeded(h.ctx, h.masterGain, h.whiteBuf, h.pinkBuf, 1.0)).toBe(true);
        const spawner = eng as unknown as InternalVoiceSpawners;
        h.ctx.currentTime = 1.0;
        spawner.spawnToneVoice('triangle', 440, undefined, 1.5, 0.4, 0.01, 0.1, 0.05, 2, -0.32);
        expect(h.ctx.panners.length).toBe(1);
        eng.suspend(1.0);
        expect(h.ctx.panners[0]!.disconnectCount).toBeGreaterThanOrEqual(1);
        expect(h.ctx.violations).toEqual([]);
        eng.dispose();
      }

      // Case B: backwards clock jump disconnects active stereo panners immediately
      {
        const h = createHarness();
        const eng = new ProceduralMusicEngine({ musicVolume: 0.5 });
        stepSimulation(
          eng,
          h.ctx,
          h.masterGain,
          h.whiteBuf,
          h.pinkBuf,
          makeState({
            phase: 'combat',
            tide: 10,
            activeBossId: 'tidebringer-veilcaster',
            activeBossForm: 3,
          }),
          10.0,
          0.6,
        );
        const preJumpPanners = [...h.ctx.panners];
        expect(preJumpPanners.length).toBeGreaterThan(0);
        h.ctx.currentTime = 1.0;
        eng.update(
          h.ctx,
          h.masterGain,
          h.whiteBuf,
          h.pinkBuf,
          makeState({ phase: 'combat', tide: 1, combatIntensity: 0.1 }),
          1.0,
        );
        for (const p of preJumpPanners) {
          expect(p.disconnectCount).toBeGreaterThanOrEqual(1);
        }
        expect(h.ctx.violations).toEqual([]);
        eng.dispose();
      }

      // Case C: exceeding MAX_FADING_VOICES (32) evicts oldest fading stereo voices and disconnects their panners
      {
        const h = createHarness();
        const eng = new ProceduralMusicEngine({ musicVolume: 0.5 });
        expect(eng.attachGraphIfNeeded(h.ctx, h.masterGain, h.whiteBuf, h.pinkBuf, 0)).toBe(true);
        const spawner = eng as unknown as InternalVoiceSpawners;
        h.ctx.currentTime = 0.05;
        // Spawn 45 stereo voices at the same priority so 37+ are preempted into fadingVoices (> 32 cap)
        for (let i = 0; i < 45; i += 1) {
          spawner.spawnToneVoice(
            'triangle',
            320 + (i % 8) * 30,
            undefined,
            0.05,
            3.0,
            0.01,
            0.5,
            0.04,
            2,
            i % 2 === 0 ? -0.3 : 0.3,
          );
        }
        expect(h.ctx.panners.length).toBe(45);
        // At least 45 - 8 (active) - 32 (max fading) = 5 oldest evicted fading panners must already be disconnected!
        const evictedDisconnected = h.ctx.panners.filter((p) => p.disconnectCount >= 1).length;
        expect(evictedDisconnected).toBeGreaterThanOrEqual(5);

        eng.dispose();
        for (const p of h.ctx.panners) {
          expect(p.disconnectCount).toBeGreaterThanOrEqual(1);
        }
        expect(h.ctx.violations).toEqual([]);
      }
    });

    it('disconnects 100% of panners under 8-voice preemption stress', () => {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });
      expect(engine.attachGraphIfNeeded(ctx, masterGain, whiteBuf, pinkBuf, 0)).toBe(true);
      const spawner = engine as unknown as InternalVoiceSpawners;

      // Fill all 8 slots with long stereo priority-1 voices
      for (let i = 0; i < MAX_MUSIC_VOICES; i += 1) {
        spawner.spawnToneVoice(
          'triangle',
          440 + i * 25,
          undefined,
          0.01 * i,
          4.0,
          0.02,
          1.0,
          0.04,
          1,
          i % 2 === 0 ? -0.3 : 0.3,
        );
      }
      expect(engine.getTelemetry().activeMusicVoices).toBe(MAX_MUSIC_VOICES);

      // Spawn 6 higher-priority stereo voices to trigger preemption + fadeOutVoice
      for (let i = 0; i < 6; i += 1) {
        spawner.spawnFilteredToneVoice(
          'triangle',
          520 + i * 30,
          undefined,
          0.2 + i * 0.02,
          0.5,
          0.01,
          0.1,
          0.05,
          'bandpass',
          2000,
          undefined,
          2.0,
          4,
          i % 2 === 0 ? 0.36 : -0.36,
        );
      }
      expect(ctx.panners.length).toBe(MAX_MUSIC_VOICES + 6);

      // Advance clock past all natural & fading voice expiries
      ctx.currentTime = 10.0;
      engine.getTelemetry();

      expect(engine.getTelemetry().activeMusicVoices).toBe(0);
      for (const panner of ctx.panners) {
        expect(panner.disconnectCount).toBeGreaterThanOrEqual(1);
      }
      expect(ctx.violations).toEqual([]);
      engine.dispose();
    });

    it('disconnects 100% of panners on reset(), suspend(), and dispose()', () => {
      const actions: ReadonlyArray<{
        readonly name: string;
        readonly run: (engine: ProceduralMusicEngine, ctx: MockStereoAudioContext, now: number) => void;
      }> = [
        {
          name: 'reset(false) running + prune',
          run: (engine, ctx, now) => {
            ctx.currentTime = now;
            engine.reset(false);
            ctx.currentTime = now + 0.5;
            engine.getTelemetry();
          },
        },
        {
          name: 'reset(true) on suspended ctx (immediate)',
          run: (engine, ctx, now) => {
            ctx.currentTime = now;
            ctx.state = 'suspended';
            engine.reset(true);
          },
        },
        {
          name: 'suspend() running + prune',
          run: (engine, ctx, now) => {
            ctx.currentTime = now;
            engine.suspend(now);
            ctx.currentTime = now + 0.5;
            engine.getTelemetry();
          },
        },
        {
          name: 'suspend() on suspended ctx (immediate)',
          run: (engine, ctx, now) => {
            ctx.currentTime = now;
            ctx.state = 'suspended';
            engine.suspend(now);
          },
        },
        {
          name: 'dispose() (immediate)',
          run: (engine) => {
            engine.dispose();
          },
        },
      ];

      for (const action of actions) {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });

        const t = stepSimulation(
          engine,
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({
            phase: 'combat',
            tide: 20,
            activeBossId: 'tidebringer-ashencrown',
            activeBossForm: 3,
          }),
          0,
          1.4,
        );
        expect(ctx.panners.length, action.name).toBeGreaterThan(0);

        action.run(engine, ctx, t);

        for (const panner of ctx.panners) {
          expect(panner.disconnectCount, `${action.name}: zero panner leak`).toBeGreaterThanOrEqual(1);
        }
        expect(ctx.violations, action.name).toEqual([]);
        engine.dispose();
      }
    });
  });

  describe('6. ADR exponential ramp law & hard static hygiene invariants', () => {
    it('maintains zero ADR/param violations across a full multi-mode stereo session', () => {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.45 });
      const bosses: readonly TidebringerId[] = [
        'tidebringer-ironspine',
        'tidebringer-veilcaster',
        'tidebringer-breachfang',
        'tidebringer-ashencrown',
      ];

      let t = 0;
      t = stepSimulation(engine, ctx, masterGain, whiteBuf, pinkBuf, makeState({ armoryOpen: true }), t, 0.8);
      t = stepSimulation(engine, ctx, masterGain, whiteBuf, pinkBuf, makeState({ phase: 'intermission' }), t, 1.0);
      t = stepSimulation(
        engine,
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeState({ phase: 'combat', tide: 12, combatIntensity: 0.9 }),
        t,
        1.5,
      );
      t = stepSimulation(
        engine,
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeState({ phase: 'boss_intro', tide: 15, bossWarningActive: true, bossWarningProgress: 0.7 }),
        t,
        0.8,
      );
      for (const bossId of bosses) {
        for (const form of [1, 2, 3] as const) {
          t = stepSimulation(
            engine,
            ctx,
            masterGain,
            whiteBuf,
            pinkBuf,
            makeState({ phase: 'combat', tide: 20, activeBossId: bossId, activeBossForm: form }),
            t,
            0.9,
          );
        }
      }
      t = stepSimulation(
        engine,
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeState({ phase: 'victory', tide: 20, climaxOutroAct: 'tide_recede' }),
        t,
        1.6,
      );
      t = stepSimulation(
        engine,
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeState({ phase: 'victory', tide: 20, climaxOutroAct: 'settlement' }),
        t,
        1.6,
      );
      stepSimulation(engine, ctx, masterGain, whiteBuf, pinkBuf, makeState({ phase: 'defeat', tide: 8 }), t, 0.6);

      expect(ctx.panners.length).toBeGreaterThan(20);
      expect(ctx.createBufferCalls).toBe(0);
      // [R5.5 Audit P1-3] Global mono-bass invariant across EVERY mode: zero < 180Hz oscillator may ever allocate a panner
      for (const osc of ctx.oscillators) {
        if (getOscStartHz(osc) < 180) {
          expect(getVoicePanner(osc)).toBeNull();
        }
      }
      expect(ctx.violations).toEqual([]);
      engine.dispose();
      for (const panner of ctx.panners) {
        expect(panner.disconnectCount).toBeGreaterThanOrEqual(1);
      }
    });

    it('[R5.8 Audit P2-3] clamps non-finite Infinity oscillator frequencies to mono-center (0 StereoPannerNode)', () => {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });
      expect(engine.attachGraphIfNeeded(ctx, masterGain, whiteBuf, pinkBuf, 1.0)).toBe(true);
      const spawner = engine as unknown as InternalVoiceSpawners;

      spawner.spawnToneVoice('triangle', Number.POSITIVE_INFINITY, undefined, 1.0, 0.2, 0.005, 0.02, 0.05, 2, 0.3);
      spawner.spawnToneVoice('triangle', 440, Number.POSITIVE_INFINITY, 1.05, 0.2, 0.005, 0.02, 0.05, 2, -0.3);
      spawner.spawnFilteredToneVoice(
        'triangle',
        Number.POSITIVE_INFINITY,
        undefined,
        1.1,
        0.2,
        0.005,
        0.02,
        0.05,
        'bandpass',
        1200,
        undefined,
        2.0,
        2,
        0.3,
      );
      spawner.spawnFilteredToneVoice(
        'triangle',
        440,
        Number.POSITIVE_INFINITY,
        1.15,
        0.2,
        0.005,
        0.02,
        0.05,
        'bandpass',
        1200,
        undefined,
        2.0,
        2,
        -0.3,
      );

      expect(ctx.oscillators.length).toBe(4);
      // Every non-finite frequency clamps to MIN_FREQ_HZ (20Hz < 180Hz) -> strictly 0 panners!
      expect(ctx.panners.length).toBe(0);
      expect(ctx.violations).toEqual([]);
      engine.dispose();
    });

    it('enforces all hard static invariants on src/audio/musicEngine.ts', () => {
      const source = readFileSync(resolve(process.cwd(), 'src/audio/musicEngine.ts'), 'utf8');
      const forbiddenStandaloneOrZombie = /(?:^|[^a-z])waves?(?:[^a-z]|$)|\bzombies?\b|僵尸|丧尸/i;
      const forbiddenCamelWave =
        /\b[wW]aves?(?!Shaper)[A-Z0-9_]|[a-z](?<!Periodic)Waves?(?!Shaper)(?![a-z])/;

      expect(forbiddenStandaloneOrZombie.test(source)).toBe(false);
      expect(forbiddenCamelWave.test(source)).toBe(false);
      expect(/\bany\b/.test(source)).toBe(false);
      expect(/\bMath\s*\.\s*random\b/.test(source)).toBe(false);
      expect(/\bsetTargetAtTime\b/.test(source)).toBe(false);
      expect(/\.createBuffer\s*\(/.test(source)).toBe(false);
    });
  });
});
