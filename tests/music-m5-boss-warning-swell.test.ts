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
    this.ops.push({
      paramName: this.paramName,
      op: 'linearRampToValueAtTime',
      value,
      time: endTime,
    });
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

  connect(destination: AudioNodeLike): AudioNodeLike {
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
  readonly label: string;
  readonly length: number;
  readonly sampleRate: number;
  private readonly channels: Float32Array[];

  constructor(label: string, numberOfChannels: number, length: number, sampleRate: number) {
    this.label = label;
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
  stopCount = 0;

  constructor(label: string, violations: string[]) {
    super();
    this.frequency = new MockAudioParam(`${label}.frequency`, 440, violations);
  }

  start(when = 0): void {
    this.startedAt = when;
  }

  stop(when?: number): void {
    this.stopCount += 1;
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
  startOffset: number | null = null;
  stoppedAt: number | null = null;
  stopCount = 0;

  start(when = 0, offset?: number): void {
    this.startedAt = when;
    this.startOffset = offset ?? null;
  }

  stop(when?: number): void {
    this.stopCount += 1;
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

class MockWarningAudioContext implements AudioContextLike {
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
  createBufferCalls = 0;

  constructor(sampleRate = 48000, state: AudioContextStateLike = 'running', supportPan = true) {
    this.sampleRate = sampleRate;
    this.state = state;
    if (supportPan) {
      this.createStereoPanner = (): StereoPannerNodeLike => {
        const panner = new MockStereoPannerNode(`panner#${this.panners.length}`, this.violations);
        this.panners.push(panner);
        return panner;
      };
    }
  }

  totalCreatedNodes(): number {
    return (
      this.oscillators.length +
      this.bufferSources.length +
      this.gains.length +
      this.filters.length +
      this.panners.length
    );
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
    return new MockAudioBuffer(`created#${this.createBufferCalls}`, numberOfChannels, length, sampleRate);
  }

  createBufferSource(): AudioBufferSourceNodeLike {
    const src = new MockBufferSourceNode();
    this.bufferSources.push(src);
    return src;
  }

  createDynamicsCompressor(): DynamicsCompressorNodeLike {
    throw new Error('ProceduralMusicEngine must not create DynamicsCompressorNode');
  }
}

interface InternalWarningSpawners {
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
  scheduleBossWarningStep(
    step: number,
    time: number,
    stepDur: number,
    tide: number,
    progress: number,
    bossId: TidebringerId | null,
  ): void;
  spawnBossWarningTensionSwell(step: number, time: number, stepDur: number, progress: number): void;
  spawnBossWarningMetallicPulse(
    rootHz: number,
    step: number,
    time: number,
    stepDur: number,
    progress: number,
  ): void;
}

const ALL_TIDEBRINGERS: ReadonlyArray<{
  readonly id: TidebringerId;
  readonly tide: number;
  readonly rootHz: number;
}> = [
  { id: 'tidebringer-ironspine', tide: 5, rootHz: 55.0 },
  { id: 'tidebringer-veilcaster', tide: 10, rootHz: 73.4 },
  { id: 'tidebringer-breachfang', tide: 15, rootHz: 46.25 },
  { id: 'tidebringer-ashencrown', tide: 20, rootHz: 36.7 },
];

const METALLIC_SEMITONES = [24, 31, 25, 31] as const;

function expectedMetallicHz(rootHz: number, semi: number): number {
  let hz = rootHz * Math.fround(Math.pow(2, semi / 12));
  while (hz < 440) {
    hz *= 2;
  }
  return hz;
}

function makeWarningState(overrides: Partial<MusicStateInput> = {}): MusicStateInput {
  return {
    phase: 'boss_intro',
    tide: 5,
    armoryOpen: false,
    showcaseOpen: false,
    bossWarningActive: true,
    bossWarningProgress: 0.5,
    activeBossId: null,
    activeBossForm: 1,
    activeBossHpRatio: 1,
    combatIntensity: 0.5,
    turretOverheated: false,
    climaxOutroAct: 'idle',
    tabHidden: false,
    ...overrides,
  };
}

function createHarness(sampleRate = 48000, supportPan = true) {
  const ctx = new MockWarningAudioContext(sampleRate, 'running', supportPan);
  const masterGain = new MockGainNode('master', ctx.violations);
  const whiteBuf = new MockAudioBuffer('white', 1, sampleRate, sampleRate);
  const pinkBuf = new MockAudioBuffer('pink', 1, sampleRate, sampleRate);
  return { ctx, masterGain, whiteBuf, pinkBuf };
}

function stepSimulation(
  engine: ProceduralMusicEngine,
  ctx: MockWarningAudioContext,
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

function getVoiceFilter(source: MockAudioNode): MockBiquadFilterNode | null {
  for (const dest of source.connections) {
    if (dest instanceof MockBiquadFilterNode) {
      return dest;
    }
  }
  return null;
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

function getFilterStartHz(filter: MockBiquadFilterNode): number {
  const firstOp = filter.frequency.ops[0];
  return firstOp ? firstOp.value : filter.frequency.value;
}

function getFilterEndHz(filter: MockBiquadFilterNode): number | null {
  const secondOp = filter.frequency.ops[1];
  return secondOp && secondOp.op === 'exponentialRampToValueAtTime' ? secondOp.value : null;
}

function getVoicePeakGain(source: MockAudioNode): number {
  const gain = getVoiceGain(source);
  if (!gain) {
    return 0;
  }
  const attackOp = gain.gain.ops[1];
  return attackOp ? attackOp.value : gain.gain.value;
}

function getVoiceDurationSec(source: MockAudioNode): number {
  const gain = getVoiceGain(source);
  if (!gain || gain.gain.ops.length < 4) {
    return 0;
  }
  const startTime = gain.gain.ops[0]!.time;
  const endIdx = gain.gain.ops[2]?.op === 'setValueAtTime' ? 4 : 3;
  const endOp = gain.gain.ops[endIdx];
  return endOp ? endOp.time - startTime : 0;
}

function isLayerASwell(src: MockBufferSourceNode, pinkBuf: MockAudioBuffer): boolean {
  const filter = getVoiceFilter(src);
  return (
    src.buffer === pinkBuf &&
    filter !== null &&
    filter.type === 'bandpass' &&
    Math.abs(filter.Q.value - 2.6) < 1e-5
  );
}

function isLayerBMetallic(osc: MockOscillatorNode): boolean {
  const filter = getVoiceFilter(osc);
  return (
    osc.type === 'sawtooth' &&
    filter !== null &&
    filter.type === 'bandpass' &&
    Math.abs(filter.Q.value - 2.4) < 1e-5
  );
}

function assertAllVoiceEnvelopesValid(ctx: MockWarningAudioContext): void {
  const voiceGains = ctx.gains.slice(2);
  expect(voiceGains.length).toBeGreaterThan(0);

  for (const g of voiceGains) {
    const ops = g.gain.ops;
    expect(ops.length).toBeGreaterThanOrEqual(4);
    expect(ops[0]?.op).toBe('setValueAtTime');
    expect(ops[0]?.value).toBe(0);

    expect(ops[1]?.op).toBe('linearRampToValueAtTime');
    expect(ops[1]?.value).toBeGreaterThanOrEqual(0.0001);
    expect(ops[1]?.value).toBeLessThanOrEqual(0.14 + 1e-9);

    const expIdx = ops[2]?.op === 'setValueAtTime' ? 3 : 2;
    const expOp = ops[expIdx];
    const tailOp = ops[expIdx + 1];
    expect(expOp?.op).toBe('exponentialRampToValueAtTime');
    expect(expOp?.value).toBeGreaterThanOrEqual(0.0001);
    expect(tailOp?.op).toBe('linearRampToValueAtTime');
    expect(tailOp?.value).toBe(0);
    if (expOp && tailOp) {
      expect(tailOp.time - expOp.time).toBeCloseTo(0.005, 5);
    }
  }
}

describe('M5.12: boss_warning Approaching Tidebringer Rising Tension Swell & High-Urgency Metallic Pulse', () => {
  describe('1. Threshold gating (Layer A >= 0.20, Layer B >= 0.78) & graceful null-buffer handling', () => {
    it('emits 0 Layer A tension swells below progress 0.20 and spawns deterministic pink-noise bandpass swells at >= 0.20 on half-bar downbeats (steps 0 & 8)', () => {
      // Strictly 0 swells for progress < 0.20
      for (const lowProgress of [0.0, 0.1, 0.199]) {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.45, seed: 0x5120 });
        stepSimulation(
          engine,
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeWarningState({ tide: 5, bossWarningProgress: lowProgress }),
          0,
          2.2,
          0.03,
        );
        expect(ctx.bufferSources.length, `progress=${lowProgress}: 0 noise swells`).toBe(0);
        expect(ctx.oscillators.filter(isLayerBMetallic).length, `progress=${lowProgress}: 0 metallic`).toBe(0);
        expect(ctx.createBufferCalls).toBe(0);
        expect(ctx.violations).toEqual([]);
        engine.dispose();
      }

      // At progress = 0.20, Layer A activates on steps 0 & 8 with exact bandpass parameters
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.45, seed: 0x5121 });
      stepSimulation(
        engine,
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeWarningState({ tide: 5, bossWarningProgress: 0.2 }),
        0,
        2.2,
        0.03,
      );
      const swells = ctx.bufferSources.filter((src) => isLayerASwell(src, pinkBuf));
      expect(swells.length).toBeGreaterThanOrEqual(2);
      expect(swells.length).toBe(ctx.bufferSources.length);
      expect(ctx.oscillators.filter(isLayerBMetallic).length).toBe(0);

      const expectedStepDur = 60 / (116 + 0.2 * 36) / 4;
      expect(swells[1]!.startedAt! - swells[0]!.startedAt!).toBeCloseTo(8 * expectedStepDur, 5);
      for (const swell of swells) {
        const filter = getVoiceFilter(swell)!;
        expect(filter.type).toBe('bandpass');
        expect(filter.Q.value).toBeCloseTo(2.6, 5);
        expect(getFilterStartHz(filter)).toBeCloseTo(380 + 0.2 * 760, 2);
        expect(getFilterEndHz(filter)).toBeCloseTo(560 + 0.2 * 1080, 2);
        expect(getVoicePeakGain(swell)).toBeCloseTo(0.014 + 0.2 * 0.026, 6);
        expect(getVoicePeakGain(swell)).toBeLessThanOrEqual(0.042 + 1e-9);
      }
      expect(ctx.createBufferCalls).toBe(0);
      expect(ctx.violations).toEqual([]);
      assertAllVoiceEnvelopesValid(ctx);
      engine.dispose();

      // Null pinkBuf degrades cleanly with 0 noise nodes and 0 errors
      const hNull = createHarness();
      const eNull = new ProceduralMusicEngine({ musicVolume: 0.45 });
      stepSimulation(
        eNull,
        hNull.ctx,
        hNull.masterGain,
        hNull.whiteBuf,
        null,
        makeWarningState({ tide: 10, bossWarningProgress: 0.9 }),
        0,
        1.8,
        0.04,
      );
      expect(hNull.ctx.bufferSources.length).toBe(0);
      expect(hNull.ctx.oscillators.filter(isLayerBMetallic).length).toBeGreaterThan(0);
      expect(hNull.ctx.violations).toEqual([]);
      eNull.dispose();
    });

    it('emits 0 Layer B metallic pulses below progress 0.78 and activates crisp offbeat metallic pulses at >= 0.78 on steps 2, 6, 10, 14', () => {
      for (const subProgress of [0.0, 0.25, 0.5, 0.75, 0.779]) {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.45, seed: 0x5122 });
        stepSimulation(
          engine,
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeWarningState({ tide: 15, bossWarningProgress: subProgress }),
          0,
          1.9,
          0.03,
        );
        expect(
          ctx.oscillators.filter(isLayerBMetallic).length,
          `progress=${subProgress}: 0 metallic pulses`,
        ).toBe(0);
        expect(ctx.violations).toEqual([]);
        engine.dispose();
      }

      // At progress = 0.78, Layer B activates on steps 2, 6, 10, 14 (4 steps apart)
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.45, seed: 0x5123 });
      stepSimulation(
        engine,
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeWarningState({ tide: 5, bossWarningProgress: 0.78 }),
        0,
        1.7,
        0.03,
      );
      const pulses = ctx.oscillators.filter(isLayerBMetallic);
      expect(pulses.length).toBeGreaterThanOrEqual(4);
      const expectedStepDur = 60 / (116 + 0.78 * 36) / 4;
      for (let i = 1; i < 4; i += 1) {
        expect(pulses[i]!.startedAt! - pulses[i - 1]!.startedAt!).toBeCloseTo(4 * expectedStepDur, 5);
      }
      for (const pulse of pulses) {
        expect(getVoicePeakGain(pulse)).toBeCloseTo(0.018, 6);
        expect(getVoicePeakGain(pulse)).toBeLessThanOrEqual(0.038 + 1e-9);
        expect(getVoiceDurationSec(pulse)).toBeCloseTo(expectedStepDur * 0.42, 5);
        expect(getOscStartHz(pulse)).toBeGreaterThanOrEqual(440 - 1e-6);
      }
      expect(ctx.violations).toEqual([]);
      assertAllVoiceEnvelopesValid(ctx);
      engine.dispose();
    });
  });

  describe('2. Monotonic bandpass cutoff & gain climb across progress 0.0 -> 0.25 -> 0.50 -> 0.75 -> 0.95 -> 1.0', () => {
    it('climbs monotonically in bandpass startHz, endHz, and peakGain across progress checkpoints', () => {
      const checkpoints = [0.0, 0.25, 0.5, 0.75, 0.95, 1.0] as const;
      const measured: Array<{
        readonly progress: number;
        readonly swellCount: number;
        readonly startHz: number;
        readonly endHz: number;
        readonly swellGain: number;
        readonly metallicCount: number;
        readonly metallicGain: number;
      }> = [];

      for (const p of checkpoints) {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.45, seed: 0x5124 });
        stepSimulation(
          engine,
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeWarningState({
            tide: 10,
            activeBossId: 'tidebringer-veilcaster',
            bossWarningProgress: p,
          }),
          0,
          1.8,
          0.03,
        );

        const swells = ctx.bufferSources.filter((src) => isLayerASwell(src, pinkBuf));
        const metallics = ctx.oscillators.filter(isLayerBMetallic);

        if (p < 0.2) {
          expect(swells.length).toBe(0);
          measured.push({
            progress: p,
            swellCount: 0,
            startHz: 0,
            endHz: 0,
            swellGain: 0,
            metallicCount: 0,
            metallicGain: 0,
          });
        } else {
          expect(swells.length, `p=${p} has swells`).toBeGreaterThanOrEqual(2);
          const firstFilter = getVoiceFilter(swells[0]!)!;
          const sHz = getFilterStartHz(firstFilter);
          const eHz = getFilterEndHz(firstFilter)!;
          const sGain = getVoicePeakGain(swells[0]!);
          expect(sHz, `p=${p} startHz`).toBeCloseTo(380 + p * 760, 2);
          expect(eHz, `p=${p} endHz`).toBeCloseTo(560 + p * 1080, 2);
          expect(eHz, `p=${p} endHz > startHz`).toBeGreaterThan(sHz);
          expect(sGain, `p=${p} swellGain`).toBeCloseTo(0.014 + p * 0.026, 6);
          expect(sGain, `p=${p} swellGain <= 0.042`).toBeLessThanOrEqual(0.042 + 1e-9);

          let mGain = 0;
          if (p >= 0.78) {
            expect(metallics.length, `p=${p} has metallics`).toBeGreaterThanOrEqual(4);
            mGain = getVoicePeakGain(metallics[0]!);
            const expectedMGain = 0.018 + ((p - 0.78) / 0.22) * 0.018;
            expect(mGain, `p=${p} metallicGain`).toBeCloseTo(expectedMGain, 6);
            expect(mGain, `p=${p} metallicGain <= 0.038`).toBeLessThanOrEqual(0.038 + 1e-9);
          } else {
            expect(metallics.length, `p=${p} 0 metallics`).toBe(0);
          }

          measured.push({
            progress: p,
            swellCount: swells.length,
            startHz: sHz,
            endHz: eHz,
            swellGain: sGain,
            metallicCount: metallics.length,
            metallicGain: mGain,
          });
        }

        expect(ctx.violations, `p=${p}`).toEqual([]);
        assertAllVoiceEnvelopesValid(ctx);
        engine.dispose();
      }

      // Strict monotonic climb across 0.25 -> 0.50 -> 0.75 -> 0.95 -> 1.0
      const activeSwells = measured.filter((m) => m.progress >= 0.25);
      for (let i = 1; i < activeSwells.length; i += 1) {
        const prev = activeSwells[i - 1]!;
        const curr = activeSwells[i]!;
        expect(curr.startHz, `${curr.progress} > ${prev.progress} startHz`).toBeGreaterThan(prev.startHz);
        expect(curr.endHz, `${curr.progress} > ${prev.progress} endHz`).toBeGreaterThan(prev.endHz);
        expect(curr.swellGain, `${curr.progress} > ${prev.progress} swellGain`).toBeGreaterThan(
          prev.swellGain,
        );
      }

      // Layer B gain climbs strictly from 0.95 -> 1.0
      const m95 = measured.find((m) => m.progress === 0.95)!;
      const m100 = measured.find((m) => m.progress === 1.0)!;
      expect(m100.metallicGain).toBeGreaterThan(m95.metallicGain);
    });

    it('renders a continuous deterministic crescendo across a live 0.0 -> 1.0 warning ramp without exceeding MAX_MUSIC_VOICES', () => {
      const runLiveRamp = (seed: number) => {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.45, seed });
        const totalSec = 6.0;
        const dt = 0.03;
        let t = 0;
        let peakActive = 0;

        while (t <= totalSec + 1e-9) {
          const progress = Math.min(1, t / totalSec);
          ctx.currentTime = t;
          engine.update(
            ctx,
            masterGain,
            whiteBuf,
            pinkBuf,
            makeWarningState({
              tide: 20,
              activeBossId: 'tidebringer-ashencrown',
              bossWarningProgress: progress,
            }),
            t,
          );
          if (progress < 0.2 - 1e-9) {
            expect(ctx.bufferSources.length, `t=${t.toFixed(2)} p<0.20: 0 swells`).toBe(0);
          }
          if (progress < 0.78 - 1e-9) {
            expect(
              ctx.oscillators.filter(isLayerBMetallic).length,
              `t=${t.toFixed(2)} p<0.78: 0 metallics`,
            ).toBe(0);
          }
          const active = engine.getTelemetry().activeMusicVoices;
          if (active > peakActive) {
            peakActive = active;
          }
          expect(active).toBeLessThanOrEqual(MAX_MUSIC_VOICES);
          t += dt;
        }

        const swells = ctx.bufferSources.filter((src) => isLayerASwell(src, pinkBuf));
        const metallics = ctx.oscillators.filter(isLayerBMetallic);
        expect(swells.length).toBeGreaterThanOrEqual(4);
        expect(metallics.length).toBeGreaterThanOrEqual(3);
        expect(peakActive).toBeGreaterThan(0);
        expect(peakActive).toBeLessThanOrEqual(MAX_MUSIC_VOICES);
        expect(ctx.createBufferCalls).toBe(0);
        expect(ctx.violations).toEqual([]);
        assertAllVoiceEnvelopesValid(ctx);

        // Verify swells observed during live ramp strictly increase in startHz, endHz, and peakGain
        for (let i = 1; i < swells.length; i += 1) {
          const prevF = getVoiceFilter(swells[i - 1]!)!;
          const currF = getVoiceFilter(swells[i]!)!;
          expect(getFilterStartHz(currF)).toBeGreaterThan(getFilterStartHz(prevF));
          expect(getFilterEndHz(currF)!).toBeGreaterThan(getFilterEndHz(prevF)!);
          expect(getVoicePeakGain(swells[i]!)).toBeGreaterThan(getVoicePeakGain(swells[i - 1]!));
        }
        // Verify metallic pulses observed during live ramp climb in peakGain
        expect(getVoicePeakGain(metallics[metallics.length - 1]!)).toBeGreaterThan(
          getVoicePeakGain(metallics[0]!),
        );

        const snapshot = {
          swellOffsets: swells.map((s) => s.startOffset),
          swellStartHz: swells.map((s) => Number(getFilterStartHz(getVoiceFilter(s)!).toFixed(3))),
          metallicHz: metallics.map((o) => Number(getOscStartHz(o).toFixed(3))),
        };
        engine.dispose();
        return snapshot;
      };

      const runA = runLiveRamp(0x512a);
      const runB = runLiveRamp(0x512a);
      expect(runA).toEqual(runB);
    });
  });

  describe('3. Modal-root lock across all 4 Tidebringers & explicit activeBossId override', () => {
    it('locks Layer B offbeat metallic pulses (+24 / +31 / +25 / +31 Phrygian b9, >= 440Hz) to all 4 canonical Tidebringers', () => {
      for (const boss of ALL_TIDEBRINGERS) {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.45, seed: 0x512b });
        const progress = 0.9;
        const expectedStepDur = 60 / (116 + progress * 36) / 4;

        stepSimulation(
          engine,
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeWarningState({
            tide: boss.tide,
            activeBossId: boss.id,
            bossWarningProgress: progress,
          }),
          0,
          1.7,
          0.03,
        );

        const pulses = ctx.oscillators.filter(isLayerBMetallic);
        expect(pulses.length, `${boss.id}: >= 4 metallic pulses`).toBeGreaterThanOrEqual(4);

        for (let slot = 0; slot < 4; slot += 1) {
          const pulse = pulses[slot]!;
          const expectedHz = expectedMetallicHz(boss.rootHz, METALLIC_SEMITONES[slot]!);
          const actualHz = getOscStartHz(pulse);
          expect(actualHz, `${boss.id} slot ${slot} >= 440Hz`).toBeGreaterThanOrEqual(440 - 1e-6);
          expect(actualHz, `${boss.id} slot ${slot} exact Hz`).toBeCloseTo(expectedHz, 2);

          const filter = getVoiceFilter(pulse)!;
          expect(filter.type).toBe('bandpass');
          expect(filter.Q.value).toBeCloseTo(2.4, 5);
          expect(getFilterStartHz(filter), `${boss.id} slot ${slot} filterStart`).toBeCloseTo(
            expectedHz * 1.45,
            1,
          );
          expect(getFilterEndHz(filter), `${boss.id} slot ${slot} filterEnd`).toBeCloseTo(
            expectedHz * 1.05,
            1,
          );
          expect(getVoiceDurationSec(pulse), `${boss.id} slot ${slot} dur`).toBeCloseTo(
            expectedStepDur * 0.42,
            5,
          );
        }

        expect(ctx.violations, boss.id).toEqual([]);
        assertAllVoiceEnvelopesValid(ctx);
        engine.dispose();
      }
    });

    it('honors explicit activeBossId & alias override before tide bucketing for Layer B metallic pitch', () => {
      const overrideCases: ReadonlyArray<{
        readonly tide: number;
        readonly activeBossId: string;
        readonly expectedRootHz: number;
      }> = [
        { tide: 5, activeBossId: 'tidebringer-breachfang', expectedRootHz: 46.25 },
        { tide: 20, activeBossId: 'ash_warden_1', expectedRootHz: 55.0 },
        { tide: 5, activeBossId: '焦铁执潮者', expectedRootHz: 73.4 },
        { tide: 10, activeBossId: '烬渊执潮者', expectedRootHz: 36.7 },
      ];

      for (const tc of overrideCases) {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.45, seed: 0x512c });

        stepSimulation(
          engine,
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeWarningState({
            tide: tc.tide,
            activeBossId: tc.activeBossId,
            bossWarningProgress: 0.92,
          }),
          0,
          1.7,
          0.03,
        );

        const pulses = ctx.oscillators.filter(isLayerBMetallic);
        expect(pulses.length, `${tc.activeBossId}: >= 4 pulses`).toBeGreaterThanOrEqual(4);
        expect(getOscStartHz(pulses[0]!), `${tc.activeBossId}: step 2 root`).toBeCloseTo(
          expectedMetallicHz(tc.expectedRootHz, 24),
          2,
        );
        expect(getOscStartHz(pulses[2]!), `${tc.activeBossId}: step 10 b9`).toBeCloseTo(
          expectedMetallicHz(tc.expectedRootHz, 25),
          2,
        );
        expect(ctx.violations, tc.activeBossId).toEqual([]);
        engine.dispose();
      }
    });
  });

  describe('4. Strict zero-preemption under full MAX_MUSIC_VOICES = 8 load', () => {
    it('spawns 0 Layer A swells and 0 Layer B metallic pulses with 0 voice theft when all 8 slots hold P1 or P4 voices', () => {
      for (const existingPriority of [1, 4] as const) {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.45, spatialPanEnabled: true });
        expect(engine.attachGraphIfNeeded(ctx, masterGain, whiteBuf, pinkBuf, 0)).toBe(true);

        const spawner = engine as unknown as InternalWarningSpawners;
        const existingOscs: MockOscillatorNode[] = [];
        for (let i = 0; i < MAX_MUSIC_VOICES; i += 1) {
          const idx = ctx.oscillators.length;
          spawner.spawnToneVoice('triangle', 220, undefined, 0, 6.0, 0.01, 2.0, 0.05, existingPriority);
          existingOscs.push(ctx.oscillators[idx]!);
        }
        expect(engine.getTelemetry().activeMusicVoices).toBe(MAX_MUSIC_VOICES);

        // Direct calls to Layer A & Layer B at full 8/8 capacity MUST bail with zero preemption
        spawner.spawnBossWarningTensionSwell(0, 0.1, 0.1, 0.95);
        spawner.spawnBossWarningTensionSwell(8, 0.2, 0.1, 0.95);
        spawner.spawnBossWarningMetallicPulse(55.0, 2, 0.15, 0.1, 0.95);
        spawner.spawnBossWarningMetallicPulse(46.25, 6, 0.25, 0.1, 0.95);
        spawner.spawnBossWarningMetallicPulse(73.4, 10, 0.35, 0.1, 0.95);
        spawner.spawnBossWarningMetallicPulse(36.7, 14, 0.45, 0.1, 0.95);

        expect(ctx.bufferSources.length, `P${existingPriority}: 0 swells at 8/8`).toBe(0);
        expect(ctx.oscillators.length, `P${existingPriority}: 0 new oscs at 8/8`).toBe(MAX_MUSIC_VOICES);
        expect(ctx.panners.length, `P${existingPriority}: 0 new panners at 8/8`).toBe(0);
        expect(engine.getTelemetry().activeMusicVoices).toBe(MAX_MUSIC_VOICES);
        for (const osc of existingOscs) {
          expect(osc.disconnectCount, `P${existingPriority}: 0 disconnects`).toBe(0);
          expect(osc.stopCount, `P${existingPriority}: original stop only`).toBe(1);
        }
        expect(ctx.violations).toEqual([]);
        engine.dispose();
      }

      // Live update() under full 8/8 P4 voice saturation MUST emit 0 Layer A swells and 0 Layer B metallic pulses
      const hLive = createHarness();
      const eLive = new ProceduralMusicEngine({ musicVolume: 0.45, spatialPanEnabled: true });
      expect(eLive.attachGraphIfNeeded(hLive.ctx, hLive.masterGain, hLive.whiteBuf, hLive.pinkBuf, 0)).toBe(true);
      const spawnerLive = eLive as unknown as InternalWarningSpawners;
      for (let i = 0; i < MAX_MUSIC_VOICES; i += 1) {
        spawnerLive.spawnToneVoice('sine', 110, undefined, 0, 8.0, 0.01, 3.0, 0.05, 4);
      }
      expect(eLive.getTelemetry().activeMusicVoices).toBe(MAX_MUSIC_VOICES);

      stepSimulation(
        eLive,
        hLive.ctx,
        hLive.masterGain,
        hLive.whiteBuf,
        hLive.pinkBuf,
        makeWarningState({ tide: 5, bossWarningProgress: 0.95 }),
        0,
        1.5,
        0.04,
      );
      expect(hLive.ctx.bufferSources.length).toBe(0);
      expect(hLive.ctx.oscillators.filter(isLayerBMetallic).length).toBe(0);
      expect(eLive.getTelemetry().activeMusicVoices).toBeLessThanOrEqual(MAX_MUSIC_VOICES);
      expect(hLive.ctx.violations).toEqual([]);
      eLive.dispose();
    });

    it('fills the 8th slot cleanly at 7/8 load without stealing any existing voice, then blocks subsequent Layer A/B spawns at 8/8', () => {
      for (const existingPriority of [1, 4] as const) {
        // Case A: Layer A fills slot 8/8, then Layer B is blocked with 0 theft
        {
          const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
          const engine = new ProceduralMusicEngine({ musicVolume: 0.45, spatialPanEnabled: true });
          expect(engine.attachGraphIfNeeded(ctx, masterGain, whiteBuf, pinkBuf, 0)).toBe(true);
          const spawner = engine as unknown as InternalWarningSpawners;

          const protectedOscs: MockOscillatorNode[] = [];
          for (let i = 0; i < MAX_MUSIC_VOICES - 1; i += 1) {
            const idx = ctx.oscillators.length;
            spawner.spawnToneVoice('sine', 110, undefined, 0, 6.0, 0.01, 2.0, 0.05, existingPriority);
            protectedOscs.push(ctx.oscillators[idx]!);
          }
          expect(engine.getTelemetry().activeMusicVoices).toBe(MAX_MUSIC_VOICES - 1);

          spawner.spawnBossWarningTensionSwell(0, 0.1, 0.1, 0.85);
          expect(ctx.bufferSources.length, `7/8 P${existingPriority}: Layer A spawns 1`).toBe(1);
          expect(engine.getTelemetry().activeMusicVoices).toBe(MAX_MUSIC_VOICES);

          // Now at 8/8 -> Layer B and second Layer A MUST NOT steal
          spawner.spawnBossWarningMetallicPulse(55.0, 2, 0.15, 0.1, 0.95);
          spawner.spawnBossWarningTensionSwell(8, 0.2, 0.1, 0.95);
          expect(ctx.bufferSources.length).toBe(1);
          expect(ctx.oscillators.length).toBe(MAX_MUSIC_VOICES - 1);
          for (const osc of protectedOscs) {
            expect(osc.disconnectCount).toBe(0);
            expect(osc.stopCount).toBe(1);
          }
          expect(ctx.violations).toEqual([]);
          engine.dispose();
        }

        // Case B: Layer B fills slot 8/8, then Layer A is blocked with 0 theft
        {
          const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
          const engine = new ProceduralMusicEngine({ musicVolume: 0.45, spatialPanEnabled: true });
          expect(engine.attachGraphIfNeeded(ctx, masterGain, whiteBuf, pinkBuf, 0)).toBe(true);
          const spawner = engine as unknown as InternalWarningSpawners;

          const protectedOscs: MockOscillatorNode[] = [];
          for (let i = 0; i < MAX_MUSIC_VOICES - 1; i += 1) {
            const idx = ctx.oscillators.length;
            spawner.spawnToneVoice('sine', 110, undefined, 0, 6.0, 0.01, 2.0, 0.05, existingPriority);
            protectedOscs.push(ctx.oscillators[idx]!);
          }

          spawner.spawnBossWarningMetallicPulse(46.25, 2, 0.1, 0.1, 0.95);
          expect(ctx.oscillators.filter(isLayerBMetallic).length).toBe(1);
          expect(engine.getTelemetry().activeMusicVoices).toBe(MAX_MUSIC_VOICES);

          spawner.spawnBossWarningTensionSwell(0, 0.15, 0.1, 0.95);
          spawner.spawnBossWarningMetallicPulse(46.25, 6, 0.2, 0.1, 0.95);
          expect(ctx.bufferSources.length).toBe(0);
          expect(ctx.oscillators.filter(isLayerBMetallic).length).toBe(1);
          for (const osc of protectedOscs) {
            expect(osc.disconnectCount).toBe(0);
            expect(osc.stopCount).toBe(1);
          }
          expect(ctx.violations).toEqual([]);
          engine.dispose();
        }
      }
    });
  });

  describe('5. Stereo pan alternation, live setSpatialPanEnabled(false) recentering, mono-bass invariant & graceful fallback', () => {
    it('alternates Layer A (±0.26) and Layer B (±0.28), preserves < 180Hz mono bass, and cleanly recenters live panners on setSpatialPanEnabled(false)', () => {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({
        musicVolume: 0.45,
        spatialPanEnabled: true,
        seed: 0x512d,
      });

      const t = stepSimulation(
        engine,
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeWarningState({
          tide: 20,
          activeBossId: 'tidebringer-ashencrown',
          bossWarningProgress: 0.92,
        }),
        0,
        2.0,
        0.03,
      );

      // Layer A pans alternate -0.26 (step 0) and +0.26 (step 8)
      const swells = ctx.bufferSources.filter((src) => isLayerASwell(src, pinkBuf));
      expect(swells.length).toBeGreaterThanOrEqual(2);
      const swellPans = swells.map((s) => getVoicePanner(s)?.pan.value ?? 0);
      expect(swellPans[0]).toBeCloseTo(-0.26, 5);
      expect(swellPans[1]).toBeCloseTo(0.26, 5);
      for (let i = 0; i < swellPans.length; i += 1) {
        expect(Math.abs(swellPans[i]!)).toBeCloseTo(0.26, 5);
        expect(Math.abs(swellPans[i]!)).toBeLessThanOrEqual(MAX_SPATIAL_PAN + 1e-9);
        expect(Math.abs(swellPans[i]!)).toBeGreaterThanOrEqual(SPATIAL_PAN_DEADZONE - 1e-9);
        if (i > 0) {
          expect(Math.sign(swellPans[i]!)).toBe(-Math.sign(swellPans[i - 1]!));
        }
      }

      // Layer B pans alternate -0.28 / +0.28 / -0.28 / +0.28 across offbeats 2, 6, 10, 14
      const pulses = ctx.oscillators.filter(isLayerBMetallic);
      expect(pulses.length).toBeGreaterThanOrEqual(4);
      const pulsePans = pulses.map((o) => getVoicePanner(o)?.pan.value ?? 0);
      expect(pulsePans[0]).toBeCloseTo(-0.28, 5);
      expect(pulsePans[1]).toBeCloseTo(0.28, 5);
      expect(pulsePans[2]).toBeCloseTo(-0.28, 5);
      expect(pulsePans[3]).toBeCloseTo(0.28, 5);

      // Global < 180Hz mono-bass invariant: ZERO < 180Hz oscillator may allocate a StereoPannerNode
      const lowOscs = ctx.oscillators.filter((o) => getOscStartHz(o) < 180);
      expect(lowOscs.length).toBeGreaterThan(8);
      for (const osc of lowOscs) {
        expect(getVoicePanner(osc)).toBeNull();
      }

      // Live setSpatialPanEnabled(false) recenters every active/lookahead panner to 0 cleanly
      const livePanners = ctx.panners.filter((p) => p.disconnectCount === 0);
      expect(livePanners.length).toBeGreaterThan(0);
      ctx.currentTime = t;
      engine.setSpatialPanEnabled(false);
      for (const panner of livePanners) {
        const lastOp = panner.pan.ops[panner.pan.ops.length - 1];
        expect(lastOp).toBeDefined();
        expect(lastOp!.value).toBe(0);
      }

      // Redundant setSpatialPanEnabled(false) MUST NOT re-cancel in-flight recenter ramp
      const opCountsAfterDisable = livePanners.map((p) => p.pan.ops.length);
      ctx.currentTime = t + 0.005;
      engine.setSpatialPanEnabled(false);
      for (let i = 0; i < livePanners.length; i += 1) {
        expect(livePanners[i]!.pan.ops.length).toBe(opCountsAfterDisable[i]);
      }

      // Subsequent updates with spatialPanEnabled=false allocate 0 new panners
      const pannersBeforeMono = ctx.panners.length;
      stepSimulation(
        engine,
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeWarningState({
          tide: 20,
          activeBossId: 'tidebringer-ashencrown',
          bossWarningProgress: 0.95,
        }),
        t + 0.04,
        1.2,
        0.04,
      );
      expect(ctx.panners.length).toBe(pannersBeforeMono);
      expect(ctx.violations).toEqual([]);
      engine.dispose();
    });

    it('falls back cleanly to mono when createStereoPanner is unavailable and disconnects 100% of Layer A/B nodes on onended', () => {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness(48000, false);
      const engine = new ProceduralMusicEngine({ musicVolume: 0.45, spatialPanEnabled: true });

      stepSimulation(
        engine,
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeWarningState({ tide: 15, bossWarningProgress: 0.9 }),
        0,
        1.6,
        0.04,
      );

      expect(ctx.panners.length).toBe(0);
      expect(ctx.bufferSources.filter((src) => isLayerASwell(src, pinkBuf)).length).toBeGreaterThanOrEqual(2);
      expect(ctx.oscillators.filter(isLayerBMetallic).length).toBeGreaterThanOrEqual(4);

      for (const osc of ctx.oscillators) {
        osc.triggerEnded();
      }
      for (const src of ctx.bufferSources) {
        src.triggerEnded();
      }
      expect(engine.getTelemetry().activeMusicVoices).toBe(0);
      for (const src of ctx.bufferSources) {
        expect(src.disconnectCount).toBeGreaterThanOrEqual(1);
        expect(getVoiceFilter(src)!.disconnectCount).toBeGreaterThanOrEqual(1);
        expect(getVoiceGain(src)!.disconnectCount).toBeGreaterThanOrEqual(1);
      }
      for (const osc of ctx.oscillators) {
        expect(osc.disconnectCount).toBeGreaterThanOrEqual(1);
        expect(getVoiceGain(osc)!.disconnectCount).toBeGreaterThanOrEqual(1);
      }
      expect(ctx.violations).toEqual([]);
      engine.dispose();
    });
  });

  describe('6. Extreme/corrupt inputs, low sampleRate Nyquist clamping, backwards clock jump & lifecycle teardown', () => {
    it('safely handles NaN, ±Infinity, out-of-range progress/tide/stepDur/rootHz and low sampleRates (8000Hz, 4000Hz, 2000Hz) with strict Nyquist compliance', () => {
      for (const sampleRate of [8000, 4000, 2000]) {
        const maxNyquistSafe = sampleRate * 0.45;
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness(sampleRate);
        const engine = new ProceduralMusicEngine({ musicVolume: 0.45, seed: 0x512e });

        const corruptInputs: ReadonlyArray<Partial<MusicStateInput>> = [
          { tide: Number.NaN, bossWarningProgress: Number.NaN },
          { tide: -5, bossWarningProgress: Number.NEGATIVE_INFINITY },
          { tide: 999, bossWarningProgress: Number.POSITIVE_INFINITY },
          { tide: 5, bossWarningProgress: -5 },
          { tide: 20, bossWarningProgress: 99 },
          { tide: 15, activeBossId: 'tidebringer-breachfang', bossWarningProgress: 0.95 },
        ];

        let t = 0;
        for (const override of corruptInputs) {
          t = stepSimulation(
            engine,
            ctx,
            masterGain,
            whiteBuf,
            pinkBuf,
            makeWarningState(override),
            t,
            0.4,
            0.04,
          );
        }

        // Direct boundary calls with corrupt stepDur / rootHz / progress
        const spawner = engine as unknown as InternalWarningSpawners;
        spawner.scheduleBossWarningStep(0, t + 0.05, Number.NaN, Number.NaN, Number.POSITIVE_INFINITY, null);
        spawner.scheduleBossWarningStep(2, t + 0.1, -3, 10, 99, 'tidebringer-veilcaster');
        spawner.spawnBossWarningMetallicPulse(1e-300, 6, t + 0.15, 0, 1.5);
        spawner.spawnBossWarningMetallicPulse(Number.NaN, 10, t + 0.2, Number.POSITIVE_INFINITY, 0.95);

        // +Infinity progress clamps to 0 via clamp01 -> strictly no-spawn
        const swellsBeforeInf = ctx.bufferSources.length;
        spawner.spawnBossWarningTensionSwell(8, t + 0.25, 0.0001, Number.POSITIVE_INFINITY);
        expect(ctx.bufferSources.length, `sr=${sampleRate}: +Infinity progress spawns 0 swells`).toBe(
          swellsBeforeInf,
        );

        // Active progress (0.95) with extreme/corrupt stepDur (0.0001, 1e308, NaN) MUST clamp cleanly & spawn
        ctx.currentTime = t + 2.0;
        expect(engine.getTelemetry().activeMusicVoices).toBe(0);
        const swellsBeforeExtremeStepDur = ctx.bufferSources.length;
        spawner.spawnBossWarningTensionSwell(0, t + 2.05, 0.0001, 0.95);
        spawner.spawnBossWarningTensionSwell(8, t + 2.1, 1e308, 0.95);
        spawner.spawnBossWarningTensionSwell(0, t + 2.15, Number.NaN, 0.95);
        expect(
          ctx.bufferSources.length,
          `sr=${sampleRate}: extreme stepDur swells spawned cleanly`,
        ).toBe(swellsBeforeExtremeStepDur + 3);

        expect(ctx.bufferSources.length, `sr=${sampleRate}: swells spawned`).toBeGreaterThan(0);
        expect(ctx.oscillators.filter(isLayerBMetallic).length, `sr=${sampleRate}: metallics spawned`).toBeGreaterThan(0);

        for (const osc of ctx.oscillators) {
          for (const op of osc.frequency.ops) {
            expect(Number.isFinite(op.value), `sr=${sampleRate} osc finite`).toBe(true);
            expect(op.value, `sr=${sampleRate} osc >= 20`).toBeGreaterThanOrEqual(20);
            expect(op.value, `sr=${sampleRate} osc <= ${maxNyquistSafe}`).toBeLessThanOrEqual(
              maxNyquistSafe + 1e-6,
            );
          }
        }
        for (const flt of ctx.filters) {
          for (const op of flt.frequency.ops) {
            if (op.op !== 'cancelScheduledValues') {
              expect(Number.isFinite(op.value), `sr=${sampleRate} flt finite`).toBe(true);
              expect(op.value, `sr=${sampleRate} flt >= 20`).toBeGreaterThanOrEqual(20);
              expect(op.value, `sr=${sampleRate} flt <= ${maxNyquistSafe}`).toBeLessThanOrEqual(
                maxNyquistSafe + 1e-6,
              );
            }
          }
        }

        expect(ctx.violations, `sr=${sampleRate}`).toEqual([]);
        assertAllVoiceEnvelopesValid(ctx);
        engine.dispose();
      }
    });

    it('recovers cleanly from backwards clock jumps, reset(), suspend(), mute/disable, and disconnects 100% of nodes on dispose()', () => {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.45, spatialPanEnabled: true, seed: 0x512f });

      // Run high-urgency boss_warning at t = 40.0..41.2s
      stepSimulation(
        engine,
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeWarningState({
          tide: 15,
          activeBossId: 'tidebringer-breachfang',
          bossWarningProgress: 0.92,
        }),
        40.0,
        1.2,
        0.04,
      );
      expect(ctx.bufferSources.filter((src) => isLayerASwell(src, pinkBuf)).length).toBeGreaterThan(0);
      expect(ctx.oscillators.filter(isLayerBMetallic).length).toBeGreaterThan(0);
      expect(engine.getTelemetry().activeMusicVoices).toBeGreaterThan(0);

      // 1. Backwards clock jump 41.2s -> 1.0s
      const bufBeforeJump = ctx.bufferSources.length;
      const oscBeforeJump = ctx.oscillators.length;
      stepSimulation(
        engine,
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeWarningState({
          tide: 15,
          activeBossId: 'tidebringer-breachfang',
          bossWarningProgress: 0.92,
        }),
        1.0,
        1.0,
        0.04,
      );
      const postJumpSwells = ctx.bufferSources.slice(bufBeforeJump).filter((src) => isLayerASwell(src, pinkBuf));
      const postJumpMetallics = ctx.oscillators.slice(oscBeforeJump).filter(isLayerBMetallic);
      expect(postJumpSwells.length).toBeGreaterThan(0);
      expect(postJumpMetallics.length).toBeGreaterThan(0);
      expect(postJumpSwells[0]!.startedAt!).toBeGreaterThanOrEqual(1.0);
      expect(postJumpSwells[0]!.startedAt!).toBeLessThan(2.5);

      // 2. reset() clears voices & resumes cleanly
      ctx.currentTime = 2.1;
      engine.reset(false);
      expect(engine.getTelemetry().activeMusicVoices).toBe(0);
      expect(engine.isGraphInitialized()).toBe(true);

      const bufAfterReset = ctx.bufferSources.length;
      stepSimulation(
        engine,
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeWarningState({ tide: 10, bossWarningProgress: 0.88 }),
        2.2,
        1.0,
        0.04,
      );
      expect(ctx.bufferSources.length).toBeGreaterThan(bufAfterReset);

      // 3. Defensive direct calls when suspended / disabled / volume=0 allocate 0 nodes (each guard unmasked)
      const spawner = engine as unknown as InternalWarningSpawners;
      ctx.currentTime = 3.3;
      engine.suspend(3.3);
      const nodesAfterSuspend = ctx.totalCreatedNodes();
      spawner.spawnBossWarningTensionSwell(0, 3.35, 0.1, 0.95);
      spawner.spawnBossWarningMetallicPulse(55, 2, 3.35, 0.1, 0.95);
      expect(ctx.totalCreatedNodes()).toBe(nodesAfterSuspend);

      // Clear suspended flag while keeping graph attached so setEnabled(false) and setVolume(0) guards are unmasked
      engine.reset(false);
      expect(engine.isGraphInitialized()).toBe(true);

      engine.setEnabled(false);
      const nodesWhileDisabled = ctx.totalCreatedNodes();
      spawner.spawnBossWarningTensionSwell(0, 3.4, 0.1, 0.95);
      spawner.spawnBossWarningMetallicPulse(55, 2, 3.4, 0.1, 0.95);
      expect(ctx.totalCreatedNodes()).toBe(nodesWhileDisabled);

      engine.setEnabled(true);
      engine.setVolume(0);
      const nodesWhileMuted = ctx.totalCreatedNodes();
      spawner.spawnBossWarningTensionSwell(0, 3.45, 0.1, 0.95);
      spawner.spawnBossWarningMetallicPulse(55, 2, 3.45, 0.1, 0.95);
      expect(ctx.totalCreatedNodes()).toBe(nodesWhileMuted);

      // Positive control: restoring volume > 0 with un-suspended, enabled graph spawns both Layer A & Layer B
      engine.setVolume(0.45);
      const swellsBeforeControl = ctx.bufferSources.length;
      const metallicsBeforeControl = ctx.oscillators.filter(isLayerBMetallic).length;
      spawner.spawnBossWarningTensionSwell(0, 3.5, 0.1, 0.95);
      spawner.spawnBossWarningMetallicPulse(55, 2, 3.5, 0.1, 0.95);
      expect(ctx.bufferSources.length).toBe(swellsBeforeControl + 1);
      expect(ctx.oscillators.filter(isLayerBMetallic).length).toBe(metallicsBeforeControl + 1);

      // 4. dispose() disconnects 100% of sources, filters, gains, and panners, and blocks post-dispose spawns
      engine.dispose();
      expect(engine.isGraphInitialized()).toBe(false);
      expect(engine.getTelemetry().activeMusicVoices).toBe(0);
      for (const osc of ctx.oscillators) {
        expect(osc.disconnectCount).toBeGreaterThanOrEqual(1);
      }
      for (const src of ctx.bufferSources) {
        expect(src.disconnectCount).toBeGreaterThanOrEqual(1);
      }
      for (const panner of ctx.panners) {
        expect(panner.disconnectCount).toBeGreaterThanOrEqual(1);
      }
      for (const flt of ctx.filters) {
        expect(flt.disconnectCount).toBeGreaterThanOrEqual(1);
      }

      const nodesAfterDispose = ctx.totalCreatedNodes();
      stepSimulation(
        engine,
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeWarningState({ tide: 5, bossWarningProgress: 0.95 }),
        4.0,
        0.5,
        0.04,
      );
      expect(ctx.totalCreatedNodes()).toBe(nodesAfterDispose);
      expect(ctx.violations).toEqual([]);
    });
  });

  describe('7. Static hygiene & zero-GC invariants on src/audio/musicEngine.ts', () => {
    it('enforces zero for..of, backticks, any, Math.random, setTargetAtTime, createBuffer, and forbidden terminology plus M5.12 module-scope constants', () => {
      const source = readFileSync(resolve(process.cwd(), 'src/audio/musicEngine.ts'), 'utf8');
      const forbiddenStandaloneOrZombie = /(?:^|[^a-z])waves?(?:[^a-z]|$)|\bzombies?\b|僵尸|丧尸/i;
      const forbiddenCamelWave =
        /\b[wW]aves?(?!Shaper)[A-Z0-9_]|[a-z](?<!Periodic)Waves?(?!Shaper)(?![a-z])/;

      expect(forbiddenStandaloneOrZombie.test(source)).toBe(false);
      expect(forbiddenCamelWave.test(source)).toBe(false);
      expect(/\bany\b/.test(source)).toBe(false);
      expect(/\bMath\s*\.\s*random\b/.test(source)).toBe(false);
      expect(/\bsetTargetAtTime\b/.test(source)).toBe(false);
      expect(/\bcreateBuffer\s*\(/.test(source)).toBe(false);
      expect(/\bfor\s*\([^)]*\bof\b/.test(source)).toBe(false);
      expect(source.includes('`')).toBe(false);
      expect(/@ts-ignore|eslint-disable|console\.log/.test(source)).toBe(false);

      // Module-scope M5.12 constants present (zero hot-path allocations)
      expect(source.includes('BOSS_WARN_SWELL_MIN_PROGRESS = 0.2')).toBe(true);
      expect(source.includes('BOSS_WARN_SWELL_MAX_GAIN = 0.042')).toBe(true);
      expect(source.includes('BOSS_WARN_SWELL_FILTER_Q = 2.6')).toBe(true);
      expect(source.includes('BOSS_WARN_METALLIC_MIN_PROGRESS = 0.78')).toBe(true);
      expect(source.includes('BOSS_WARN_METALLIC_MAX_GAIN = 0.038')).toBe(true);
      expect(source.includes('BOSS_WARN_METALLIC_MIN_HZ = 440')).toBe(true);
      expect(source.includes('BOSS_WARN_METALLIC_FILTER_Q = 2.4')).toBe(true);
    });
  });
});
