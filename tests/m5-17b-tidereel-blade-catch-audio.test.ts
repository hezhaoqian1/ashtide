import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BLADE_CATCH_THROTTLE_MS,
  MAX_VOICES,
  ProceduralSoundEngine,
} from '../src/audio/soundEngine.ts';
import type {
  AudioBufferLike,
  AudioBufferSourceNodeLike,
  AudioContextLike,
  AudioContextStateLike,
  AudioNodeLike,
  AudioParamLike,
  BiquadFilterNodeLike,
  DynamicsCompressorNodeLike,
  GainNodeLike,
  OscillatorNodeLike,
  StereoPannerNodeLike,
} from '../src/audio/types.ts';
import type { TurretId } from '../src/data/types.ts';
import {
  DEFAULT_ACCESSIBILITY,
  type AccessibilitySettings,
} from '../src/render/index.ts';
import {
  FIXED_DT_MS,
  TURRET_X,
  TURRET_Y,
  type Projectile,
  type SimPhase,
  type SimState,
} from '../src/sim/index.ts';

// ── Strict Web Audio Spy + Offline DSP Renderer ────────────────────────────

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
  readonly previousValue: number;
  readonly previousTime: number | null;
}

class MockAudioParam implements AudioParamLike {
  value: number;
  readonly ops: ParamOpRecord[] = [];
  private lastScheduledValue: number;
  private lastScheduledTime: number | null = null;
  private readonly paramName: string;
  private readonly sink: ParamOpRecord[];

  constructor(paramName: string, initialValue: number, sink: ParamOpRecord[]) {
    this.paramName = paramName;
    this.value = initialValue;
    this.lastScheduledValue = initialValue;
    this.sink = sink;
  }

  private record(op: ParamOpKind, value: number, time: number): void {
    const entry: ParamOpRecord = {
      paramName: this.paramName,
      op,
      value,
      time,
      previousValue: this.lastScheduledValue,
      previousTime: this.lastScheduledTime,
    };
    this.ops.push(entry);
    this.sink.push(entry);
    if (op !== 'cancelScheduledValues') {
      this.value = value;
      this.lastScheduledValue = value;
      this.lastScheduledTime = time;
    } else {
      this.lastScheduledTime = null;
    }
  }

  setValueAtTime(value: number, startTime: number): void {
    if (!Number.isFinite(value) || !Number.isFinite(startTime) || startTime < 0) {
      throw new RangeError(
        `setValueAtTime requires finite args and time >= 0, got (${value}, ${startTime})`,
      );
    }
    this.record('setValueAtTime', value, startTime);
  }

  linearRampToValueAtTime(value: number, endTime: number): void {
    if (!Number.isFinite(value) || !Number.isFinite(endTime) || endTime < 0) {
      throw new RangeError(
        `linearRampToValueAtTime requires finite args and time >= 0, got (${value}, ${endTime})`,
      );
    }
    this.record('linearRampToValueAtTime', value, endTime);
  }

  exponentialRampToValueAtTime(value: number, endTime: number): void {
    if (!Number.isFinite(value) || value < 0.0001) {
      throw new RangeError(`exponentialRampToValueAtTime target must be >= 0.0001, got ${value}`);
    }
    if (!Number.isFinite(this.lastScheduledValue) || this.lastScheduledValue <= 0) {
      throw new RangeError(
        `exponentialRampToValueAtTime start must be > 0, got ${this.lastScheduledValue}`,
      );
    }
    if (!Number.isFinite(endTime) || endTime < 0) {
      throw new RangeError(`exponentialRampToValueAtTime time must be >= 0, got ${endTime}`);
    }
    if (this.lastScheduledTime !== null && endTime <= this.lastScheduledTime) {
      throw new RangeError(
        `exponentialRampToValueAtTime endTime (${endTime}) must be > lastScheduledTime (${this.lastScheduledTime})`,
      );
    }
    this.record('exponentialRampToValueAtTime', value, endTime);
  }

  cancelScheduledValues(cancelTime: number): void {
    if (!Number.isFinite(cancelTime) || cancelTime < 0) {
      throw new RangeError(`cancelScheduledValues requires finite time >= 0, got ${cancelTime}`);
    }
    this.record('cancelScheduledValues', Number.NaN, cancelTime);
  }

  evaluateAt(t: number, fallback: number): number {
    const ops = this.ops;
    if (ops.length === 0) return fallback;
    let curVal = fallback;
    let curT = -Infinity;
    for (let i = 0; i < ops.length; i += 1) {
      const op = ops[i]!;
      if (op.op === 'cancelScheduledValues') continue;
      if (t < op.time) {
        if (curT === -Infinity) return curVal;
        const span = op.time - curT;
        if (span <= 0) return op.value;
        const frac = (t - curT) / span;
        if (op.op === 'linearRampToValueAtTime') {
          return curVal + (op.value - curVal) * frac;
        }
        if (op.op === 'exponentialRampToValueAtTime') {
          const safeStart = Math.max(0.0001, curVal);
          const safeEnd = Math.max(0.0001, op.value);
          return safeStart * Math.pow(safeEnd / safeStart, frac);
        }
        return curVal;
      }
      curVal = op.value;
      curT = op.time;
    }
    return curVal;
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
  readonly gain: MockAudioParam;

  constructor(label: string, sink: ParamOpRecord[]) {
    super();
    this.gain = new MockAudioParam(`${label}.gain`, 1, sink);
  }
}

class MockBiquadFilterNode extends MockAudioNode implements BiquadFilterNodeLike {
  type: BiquadFilterType = 'lowpass';
  readonly frequency: MockAudioParam;
  readonly Q: MockAudioParam;

  constructor(label: string, sink: ParamOpRecord[]) {
    super();
    this.frequency = new MockAudioParam(`${label}.frequency`, 350, sink);
    this.Q = new MockAudioParam(`${label}.Q`, 1, sink);
  }
}

class MockStereoPannerNode extends MockAudioNode implements StereoPannerNodeLike {
  readonly pan: MockAudioParam;

  constructor(label: string, sink: ParamOpRecord[]) {
    super();
    this.pan = new MockAudioParam(`${label}.pan`, 0, sink);
  }
}

class MockDynamicsCompressorNode
  extends MockAudioNode
  implements DynamicsCompressorNodeLike
{
  readonly threshold: MockAudioParam;
  readonly knee: MockAudioParam;
  readonly ratio: MockAudioParam;
  readonly attack: MockAudioParam;
  readonly release: MockAudioParam;

  constructor(sink: ParamOpRecord[]) {
    super();
    this.threshold = new MockAudioParam('compressor.threshold', -24, sink);
    this.knee = new MockAudioParam('compressor.knee', 30, sink);
    this.ratio = new MockAudioParam('compressor.ratio', 12, sink);
    this.attack = new MockAudioParam('compressor.attack', 0.003, sink);
    this.release = new MockAudioParam('compressor.release', 0.25, sink);
  }
}

class MockAudioBuffer implements AudioBufferLike {
  readonly length: number;
  readonly sampleRate: number;
  readonly kind: 'white' | 'pink';
  private readonly data: Float32Array;

  constructor(
    _numberOfChannels: number,
    length: number,
    sampleRate: number,
    kind: 'white' | 'pink',
  ) {
    this.length = length;
    this.sampleRate = sampleRate;
    this.kind = kind;
    this.data = new Float32Array(length);
  }

  getChannelData(_channel: number): Float32Array {
    return this.data;
  }
}

interface MockTriggerableSource {
  readonly startedAt: number | null;
  readonly stoppedAt: number | null;
  readonly stopCalls: number;
  readonly disconnectCount: number;
  triggerEnded(): void;
}

class MockOscillatorNode
  extends MockAudioNode
  implements OscillatorNodeLike, MockTriggerableSource
{
  type: OscillatorType = 'sine';
  readonly frequency: MockAudioParam;
  onended: (() => unknown) | null = null;
  startedAt: number | null = null;
  stoppedAt: number | null = null;
  stopCalls = 0;
  private endedFired = false;

  constructor(label: string, sink: ParamOpRecord[]) {
    super();
    this.frequency = new MockAudioParam(`${label}.frequency`, 440, sink);
  }

  start(when = 0): void {
    this.startedAt = when;
  }

  stop(when = 0): void {
    this.stopCalls += 1;
    this.stoppedAt = when;
  }

  triggerEnded(): void {
    if (this.endedFired) return;
    this.endedFired = true;
    const handler = this.onended;
    if (handler !== null) handler();
  }
}

class MockAudioBufferSourceNode
  extends MockAudioNode
  implements AudioBufferSourceNodeLike, MockTriggerableSource
{
  buffer: AudioBufferLike | null = null;
  loop = false;
  onended: (() => unknown) | null = null;
  startedAt: number | null = null;
  startedOffset: number | undefined = undefined;
  stoppedAt: number | null = null;
  stopCalls = 0;
  private endedFired = false;

  start(when = 0, offset?: number, _duration?: number): void {
    this.startedAt = when;
    this.startedOffset = offset;
  }

  stop(when = 0): void {
    this.stopCalls += 1;
    this.stoppedAt = when;
  }

  triggerEnded(): void {
    if (this.endedFired) return;
    this.endedFired = true;
    const handler = this.onended;
    if (handler !== null) handler();
  }
}

class MockAudioContext implements AudioContextLike {
  state: AudioContextStateLike = 'running';
  currentTime = 1.0;
  readonly sampleRate: number;
  readonly destination = new MockAudioNode();

  readonly oscillators: MockOscillatorNode[] = [];
  readonly gains: MockGainNode[] = [];
  readonly filters: MockBiquadFilterNode[] = [];
  readonly panners: MockStereoPannerNode[] = [];
  readonly bufferSources: MockAudioBufferSourceNode[] = [];
  readonly allSources: MockTriggerableSource[] = [];
  readonly allVoiceNodes: MockAudioNode[] = [];
  readonly allParamOps: ParamOpRecord[] = [];
  private graphInitGainCount = 0;
  private createdBufferCount = 0;

  constructor(sampleRate = 44100) {
    this.sampleRate = sampleRate;
  }

  markGraphInitialized(): void {
    this.graphInitGainCount = this.gains.length;
    this.allVoiceNodes.length = 0;
  }

  advanceTime(deltaSec: number): void {
    this.currentTime += deltaSec;
  }

  triggerAllEnded(): void {
    for (let i = 0; i < this.allSources.length; i += 1) {
      this.allSources[i]?.triggerEnded();
    }
  }

  voiceGains(): readonly MockGainNode[] {
    return this.gains.slice(this.graphInitGainCount);
  }

  resume(): Promise<void> {
    this.state = 'running';
    return Promise.resolve();
  }

  close(): Promise<void> {
    this.state = 'closed';
    return Promise.resolve();
  }

  createOscillator(): MockOscillatorNode {
    const node = new MockOscillatorNode(`osc[${this.oscillators.length}]`, this.allParamOps);
    this.oscillators.push(node);
    this.allSources.push(node);
    this.allVoiceNodes.push(node);
    return node;
  }

  createGain(): MockGainNode {
    const node = new MockGainNode(`gain[${this.gains.length}]`, this.allParamOps);
    this.gains.push(node);
    this.allVoiceNodes.push(node);
    return node;
  }

  createBiquadFilter(): MockBiquadFilterNode {
    const node = new MockBiquadFilterNode(`filter[${this.filters.length}]`, this.allParamOps);
    this.filters.push(node);
    this.allVoiceNodes.push(node);
    return node;
  }

  createStereoPanner(): MockStereoPannerNode {
    const node = new MockStereoPannerNode(`panner[${this.panners.length}]`, this.allParamOps);
    this.panners.push(node);
    this.allVoiceNodes.push(node);
    return node;
  }

  createBuffer(
    numberOfChannels: number,
    length: number,
    sampleRate: number,
  ): MockAudioBuffer {
    const kind: 'white' | 'pink' = this.createdBufferCount === 0 ? 'white' : 'pink';
    this.createdBufferCount += 1;
    return new MockAudioBuffer(numberOfChannels, length, sampleRate, kind);
  }

  createBufferSource(): MockAudioBufferSourceNode {
    const node = new MockAudioBufferSourceNode();
    this.bufferSources.push(node);
    this.allSources.push(node);
    this.allVoiceNodes.push(node);
    return node;
  }

  createDynamicsCompressor(): MockDynamicsCompressorNode {
    return new MockDynamicsCompressorNode(this.allParamOps);
  }
}

function createUnlockedHarness(
  options: { maxVoices?: number; seed?: number; sampleRate?: number } = {},
) {
  const ctx = new MockAudioContext(options.sampleRate ?? 44100);
  const engine = new ProceduralSoundEngine({
    contextFactory: () => ctx,
    maxVoices: options.maxVoices,
    seed: options.seed ?? 0x517b01,
  });
  engine.unlock();
  ctx.markGraphInitialized();
  return { ctx, engine };
}

function getGainPeak(g: MockGainNode): number {
  const attack = g.gain.ops.find((op) => op.op === 'linearRampToValueAtTime' && op.value > 0);
  return attack?.value ?? 0;
}

function getGainDurationSec(g: MockGainNode): number {
  const first = g.gain.ops[0];
  const last = g.gain.ops[g.gain.ops.length - 1];
  if (!first || !last) return 0;
  return last.time - first.time;
}

function getBufferColor(src: MockAudioBufferSourceNode): 'white' | 'pink' | null {
  return src.buffer instanceof MockAudioBuffer ? src.buffer.kind : null;
}

function getConnectedGainForSource(src: MockAudioNode): MockGainNode | null {
  const first = src.connections[0];
  if (first instanceof MockGainNode) return first;
  if (first instanceof MockBiquadFilterNode) {
    const next = first.connections[0];
    if (next instanceof MockGainNode) return next;
  }
  return null;
}

function getConnectedFilterForSource(src: MockAudioNode): MockBiquadFilterNode | null {
  const first = src.connections[0];
  return first instanceof MockBiquadFilterNode ? first : null;
}

function assertVoiceHygiene(
  oscs: readonly MockOscillatorNode[],
  flts: readonly MockBiquadFilterNode[],
  gains: readonly MockGainNode[],
  sampleRate: number,
  baseTimeSec?: number,
): void {
  expect(gains.length).toBeGreaterThan(0);
  const maxFreq = sampleRate / 2;

  for (const osc of oscs) {
    expect(osc.frequency.ops.length).toBeGreaterThan(0);
    expect(osc.stopCalls).toBeGreaterThanOrEqual(1);
    if (baseTimeSec !== undefined) {
      expect(osc.startedAt).not.toBeNull();
      expect(osc.startedAt!).toBeGreaterThanOrEqual(baseTimeSec - 1e-9);
    }
    for (let i = 0; i < osc.frequency.ops.length; i += 1) {
      const op = osc.frequency.ops[i]!;
      expect(Number.isFinite(op.value)).toBe(true);
      expect(op.value).toBeGreaterThanOrEqual(20);
      expect(op.value).toBeLessThanOrEqual(maxFreq);
      expect(Number.isFinite(op.time)).toBe(true);
      if (i > 0) {
        expect(op.time).toBeGreaterThan(osc.frequency.ops[i - 1]!.time);
      }
    }
  }

  for (const flt of flts) {
    expect(Number.isFinite(flt.Q.value)).toBe(true);
    expect(flt.Q.value).toBeGreaterThan(0);
    for (let i = 0; i < flt.frequency.ops.length; i += 1) {
      const op = flt.frequency.ops[i]!;
      expect(Number.isFinite(op.value)).toBe(true);
      expect(op.value).toBeGreaterThanOrEqual(20);
      expect(op.value).toBeLessThanOrEqual(maxFreq);
      expect(Number.isFinite(op.time)).toBe(true);
      if (i > 0) {
        expect(op.time).toBeGreaterThan(flt.frequency.ops[i - 1]!.time);
      }
    }
  }

  for (const g of gains) {
    const ops = g.gain.ops;
    expect(ops.length).toBeGreaterThanOrEqual(4);
    for (let i = 1; i < ops.length; i += 1) {
      expect(ops[i]!.time).toBeGreaterThan(ops[i - 1]!.time);
    }
    expect(ops[0]?.op).toBe('setValueAtTime');
    expect(ops[0]?.value).toBe(0);
    const startT = ops[0]!.time;
    const attack = ops[1]!;
    expect(attack.op).toBe('linearRampToValueAtTime');
    expect(Number.isFinite(attack.value)).toBe(true);
    expect(attack.value).toBeGreaterThan(0.0001);
    const expDecay = ops[ops.length - 2]!;
    const tailZero = ops[ops.length - 1]!;
    expect(expDecay.op).toBe('exponentialRampToValueAtTime');
    expect(expDecay.value).toBeGreaterThanOrEqual(0.0001);
    expect(tailZero.op).toBe('linearRampToValueAtTime');
    expect(tailZero.value).toBe(0);
    expect(tailZero.time).toBeGreaterThan(expDecay.time);
    expect(tailZero.time - expDecay.time).toBeCloseTo(0.005, 5);
    const attackSec = attack.time - startT;
    const durationSec = tailZero.time - startT;
    expect(attackSec).toBeLessThan(durationSec - 0.005 - 0.002);
  }
}

function evalOscSample(type: OscillatorType, phase01: number): number {
  const p = phase01 - Math.floor(phase01);
  switch (type) {
    case 'sine':
      return Math.sin(p * Math.PI * 2);
    case 'triangle':
      return p < 0.25 ? p * 4 : p < 0.75 ? 2 - p * 4 : p * 4 - 4;
    case 'sawtooth':
      return p * 2 - 1;
    case 'square':
      return p < 0.5 ? 1 : -1;
    default:
      return Math.sin(p * Math.PI * 2);
  }
}

function applyBiquadFilter(
  input: Float32Array,
  flt: MockBiquadFilterNode,
  baseTimeSec: number,
  sampleRate: number,
): Float32Array {
  const out = new Float32Array(input.length);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < input.length; i += 1) {
    const t = baseTimeSec + i / sampleRate;
    const f0 = Math.min(sampleRate * 0.45, Math.max(20, flt.frequency.evaluateAt(t, 1000)));
    const q = Math.max(0.1, flt.Q.evaluateAt(t, flt.Q.value));
    const w0 = (2 * Math.PI * f0) / sampleRate;
    const cosW = Math.cos(w0);
    const alpha = Math.sin(w0) / (2 * q);
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    if (flt.type === 'lowpass') {
      b0 = (1 - cosW) / 2;
      b1 = 1 - cosW;
      b2 = (1 - cosW) / 2;
    } else if (flt.type === 'highpass') {
      b0 = (1 + cosW) / 2;
      b1 = -(1 + cosW);
      b2 = (1 + cosW) / 2;
    } else {
      // constant 0 dB peak gain bandpass (WebAudio BiquadFilterNode bandpass)
      b0 = alpha;
      b1 = 0;
      b2 = -alpha;
    }
    const a0 = 1 + alpha;
    const a1 = -2 * cosW;
    const a2 = 1 - alpha;
    const x0 = input[i]!;
    const y0 = (b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0;
    out[i] = y0;
    x2 = x1;
    x1 = x0;
    y2 = y1;
    y1 = y0;
  }
  return out;
}

interface OfflineRenderMetrics {
  readonly pcm: Float32Array;
  readonly peakAbs: number;
  readonly rms: number;
  readonly firstSample: number;
  readonly lastSample: number;
  readonly spectralCentroidHz: number;
  readonly highFreqEnergyRatio2k: number;
}

function renderContextOffline(
  ctx: MockAudioContext,
  baseTimeSec: number,
  durationSec = 0.24,
): OfflineRenderMetrics {
  const sr = ctx.sampleRate;
  const totalSamples = Math.max(256, Math.ceil(durationSec * sr));
  const mix = new Float32Array(totalSamples);

  for (const osc of ctx.oscillators) {
    const startT = osc.startedAt ?? baseTimeSec;
    const stopT = osc.stoppedAt ?? baseTimeSec + durationSec;
    const gainNode = getConnectedGainForSource(osc);
    const fltNode = getConnectedFilterForSource(osc);
    if (!gainNode) continue;
    const raw = new Float32Array(totalSamples);
    let phase = 0;
    for (let i = 0; i < totalSamples; i += 1) {
      const t = baseTimeSec + i / sr;
      if (t >= startT && t <= stopT) {
        const freq = osc.frequency.evaluateAt(t, 440);
        raw[i] = evalOscSample(osc.type, phase);
        phase += freq / sr;
      }
    }
    const shaped = fltNode ? applyBiquadFilter(raw, fltNode, baseTimeSec, sr) : raw;
    for (let i = 0; i < totalSamples; i += 1) {
      const t = baseTimeSec + i / sr;
      if (t >= startT && t <= stopT) {
        const g = gainNode.gain.evaluateAt(t, 0);
        mix[i] = mix[i]! + shaped[i]! * g;
      }
    }
  }

  for (const src of ctx.bufferSources) {
    const startT = src.startedAt ?? baseTimeSec;
    const stopT = src.stoppedAt ?? baseTimeSec + durationSec;
    const gainNode = getConnectedGainForSource(src);
    const fltNode = getConnectedFilterForSource(src);
    const buf = src.buffer;
    if (!gainNode || !buf) continue;
    const ch = buf.getChannelData(0);
    const len = ch.length;
    const offsetSamples = Math.floor((src.startedOffset ?? 0) * buf.sampleRate);
    const raw = new Float32Array(totalSamples);
    for (let i = 0; i < totalSamples; i += 1) {
      const t = baseTimeSec + i / sr;
      if (t >= startT && t <= stopT) {
        const sampleIdx = Math.floor((t - startT) * sr) + offsetSamples;
        const idx = src.loop ? ((sampleIdx % len) + len) % len : sampleIdx;
        if (idx >= 0 && idx < len) {
          raw[i] = ch[idx]!;
        }
      }
    }
    const shaped = fltNode ? applyBiquadFilter(raw, fltNode, baseTimeSec, sr) : raw;
    for (let i = 0; i < totalSamples; i += 1) {
      const t = baseTimeSec + i / sr;
      if (t >= startT && t <= stopT) {
        const g = gainNode.gain.evaluateAt(t, 0);
        mix[i] = mix[i]! + shaped[i]! * g;
      }
    }
  }

  let peakAbs = 0;
  let sumSq = 0;
  for (let i = 0; i < totalSamples; i += 1) {
    const v = mix[i]!;
    const a = Math.abs(v);
    if (a > peakAbs) peakAbs = a;
    sumSq += v * v;
  }
  const rms = Math.sqrt(sumSq / totalSamples);

  // Coarse Hann-windowed DFT (64 Hz bin spacing up to 8 kHz) for fast exact spectral centroid & HF ratio
  let weightedFreqSum = 0;
  let totalPower = 0;
  let hfPower2k = 0;
  const maxBinHz = Math.min(8000, sr * 0.45);
  const binStepHz = 64;
  for (let f = binStepHz; f <= maxBinHz; f += binStepHz) {
    const omega = (2 * Math.PI * f) / sr;
    let re = 0;
    let im = 0;
    for (let n = 0; n < totalSamples; n += 1) {
      const w = 0.5 * (1 - Math.cos((2 * Math.PI * n) / (totalSamples - 1)));
      const s = mix[n]! * w;
      re += s * Math.cos(omega * n);
      im -= s * Math.sin(omega * n);
    }
    const pwr = re * re + im * im;
    weightedFreqSum += f * pwr;
    totalPower += pwr;
    if (f >= 2000) {
      hfPower2k += pwr;
    }
  }

  return {
    pcm: mix,
    peakAbs,
    rms,
    firstSample: mix[0]!,
    lastSample: mix[totalSamples - 1]!,
    spectralCentroidHz: totalPower > 0 ? weightedFreqSum / totalPower : 0,
    highFreqEnergyRatio2k: totalPower > 0 ? hfPower2k / totalPower : 0,
  };
}

// ── Scene Mock for AshtideScene Wiring Tests ───────────────────────────────

type ListenerFn = (...args: readonly unknown[]) => void;

const { MockSceneBase } = vi.hoisted(() => {
  class MockEventEmitter {
    private readonly listeners = new Map<string, Array<{ fn: ListenerFn; once: boolean }>>();
    public on(event: string, fn: ListenerFn): this {
      const list = this.listeners.get(event) ?? [];
      list.push({ fn, once: false });
      this.listeners.set(event, list);
      return this;
    }
    public once(event: string, fn: ListenerFn): this {
      const list = this.listeners.get(event) ?? [];
      list.push({ fn, once: true });
      this.listeners.set(event, list);
      return this;
    }
    public off(event: string, fn?: ListenerFn): this {
      if (fn === undefined) {
        this.listeners.delete(event);
        return this;
      }
      const list = this.listeners.get(event);
      if (list !== undefined) {
        const next = list.filter((entry) => entry.fn !== fn);
        if (next.length === 0) this.listeners.delete(event);
        else this.listeners.set(event, next);
      }
      return this;
    }
    public emit(event: string, ...args: readonly unknown[]): void {
      const list = this.listeners.get(event);
      if (list === undefined) return;
      const snapshot = [...list];
      const remaining = list.filter((entry) => !entry.once);
      if (remaining.length === 0) this.listeners.delete(event);
      else this.listeners.set(event, remaining);
      for (let i = 0; i < snapshot.length; i += 1) {
        snapshot[i]!.fn(...args);
      }
    }
  }

  class MockTextureManager {
    public readonly keys = new Map<string, { width: number; height: number }>();
    public exists(key: string): boolean { return this.keys.has(key); }
    public remove(key: string): void { this.keys.delete(key); }
  }

  class MockGraphics {
    private readonly textures: MockTextureManager;
    public constructor(textures: MockTextureManager) { this.textures = textures; }
    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public clear(): this { return this; }
    public fillStyle(): this { return this; }
    public lineStyle(): this { return this; }
    public fillRect(): this { return this; }
    public strokeRect(): this { return this; }
    public fillCircle(): this { return this; }
    public strokeCircle(): this { return this; }
    public arc(): this { return this; }
    public fillRoundedRect(): this { return this; }
    public strokeRoundedRect(): this { return this; }
    public fillTriangle(): this { return this; }
    public beginPath(): this { return this; }
    public moveTo(): this { return this; }
    public lineTo(): this { return this; }
    public closePath(): this { return this; }
    public fillPath(): this { return this; }
    public strokePath(): this { return this; }
    public generateTexture(key: string, width = 0, height = 0): this {
      this.textures.keys.set(key, { width, height });
      return this;
    }
    public setScale(): this { return this; }
    public setVisible(): this { return this; }
    public setAlpha(): this { return this; }
    public destroy(): void {}
  }

  class MockImage {
    public setOrigin(): this { return this; }
    public setDepth(): this { return this; }
    public setDisplaySize(): this { return this; }
    public destroy(): void {}
  }

  class MockText {
    public x: number;
    public y: number;
    public text: string;
    public visible = true;
    public alpha = 1;
    public style: {
      color: string;
      fontSize: string;
      stroke: string;
      strokeThickness: number;
      resolution: number;
      setStyle: (next: Record<string, unknown>) => MockText;
    };
    public frame = { source: { resolution: 1 } };
    public readonly context = { measureText: (s: string) => ({ width: s.length * 10 }) };
    public constructor(x: number, y: number, text: string) {
      this.x = x;
      this.y = y;
      this.text = text;
      this.style = {
        color: '#ffffff',
        fontSize: '16px',
        stroke: '#000000',
        strokeThickness: 0,
        resolution: 1,
        setStyle: () => this,
      };
    }
    public setResolution(): this { return this; }
    public getTextMetrics() { return { ascent: 16, descent: 4, fontSize: 20 }; }
    public setOrigin(): this { return this; }
    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public setVisible(v: boolean): this { this.visible = v; return this; }
    public setAlpha(a: number): this { this.alpha = a; return this; }
    public setScale(): this { return this; }
    public setRotation(): this { return this; }
    public setPosition(x: number, y: number): this { this.x = x; this.y = y; return this; }
    public setText(t: string): this { this.text = t; return this; }
    public setColor(): this { return this; }
    public setFontSize(): this { return this; }
    public setStroke(): this { return this; }
    public setStyle(): this { return this; }
    public setLineSpacing(): this { return this; }
    public setWordWrapWidth(): this { return this; }
    public destroy(): void {}
  }

  class MockKey extends MockEventEmitter {
    public isDown = false;
  }

  class MockDomTarget {
    public addEventListener(): void {}
    public removeEventListener(): void {}
  }

  class MockSceneBase {
    public readonly events = new MockEventEmitter();
    public readonly textures = new MockTextureManager();
    public readonly scale = {
      width: 540,
      height: 960,
      canvas: new MockDomTarget(),
      on: (): void => {},
      off: (): void => {},
    };
    public readonly cameras = {
      main: {
        scrollX: 0,
        scrollY: 0,
        rotation: 0,
        setBackgroundColor: (): void => {},
        setScroll: (): void => {},
        setRotation: (): void => {},
      },
    };
    public readonly game = { canvas: new MockDomTarget() };
    public readonly add = {
      graphics: (): MockGraphics => new MockGraphics(this.textures),
      text: (x: number, y: number, text: string): MockText => new MockText(x, y, text),
      image: (): MockImage => new MockImage(),
    };
    public readonly input = {
      activePointer: {
        x: TURRET_X,
        y: 460,
        worldX: TURRET_X,
        worldY: 460,
        isDown: false,
        leftButtonDown: (): boolean => false,
        rightButtonDown: (): boolean => false,
      },
      mouse: { disableContextMenu: (): void => {} },
      keyboard: { addKey: (): MockKey => new MockKey() },
      on: (): void => {},
      off: (): void => {},
    };
    public constructor(_config?: unknown) {}
  }

  return { MockSceneBase };
});

vi.mock('phaser', () => ({
  default: {
    Scene: MockSceneBase,
    Scale: { Events: { RESIZE: 'resize' } },
    Input: {
      Events: { GAME_OUT: 'gameout' },
      Keyboard: {
        KeyCodes: {
          SPACE: 32,
          R: 82,
          M: 77,
          V: 86,
          B: 66,
          Q: 81,
          E: 69,
          H: 72,
          ESC: 27,
          ENTER: 13,
          ONE: 49,
          TWO: 50,
          THREE: 51,
          FOUR: 52,
          FIVE: 53,
          SIX: 54,
          NUMPAD_ONE: 97,
          NUMPAD_TWO: 98,
          NUMPAD_THREE: 99,
          NUMPAD_FOUR: 100,
        },
      },
    },
    Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
  },
}));

import { AshtideScene } from '../src/game/AshtideScene.ts';

interface PreStepSnapRecord {
  id: number;
  x: number;
  y: number;
  inRedline: boolean;
  preBladePhase?: 'outbound' | 'hover' | 'return';
  preReturnWillComplete?: boolean;
}

interface SceneInternals {
  sim: SimState;
  soundEngine: ProceduralSoundEngine;
  accessibility: AccessibilitySettings;
  prefersReducedMotion: boolean;
  aimX: number;
  aimY: number;
  pointerDownLeft: boolean;
  accumulatorMs: number;
  muzzleFlash: { remainingMs: number; bright: boolean };
  impactRings: Array<{
    active: boolean;
    startRadius: number;
    endRadius: number;
    lifeMs: number;
    color: number;
  }>;
  particles: Array<{ active: boolean; kind: 'spark' | 'shard' | 'steam' }>;
  preStepProjectiles: PreStepSnapRecord[];
  preStepProjectileCount: number;
  preStepReturningBladeCatchCount: number;
  startNewRun(seed?: number): void;
  update(time: number, delta: number): void;
  detectReturningBladeCatches(): void;
  events: { emit(ev: string): void };
}

const activeScenes: AshtideScene[] = [];

function mountCleanScene(turretId: TurretId, seed: number) {
  const g = globalThis as Record<string, unknown>;
  g.window = {
    location: { search: `?turret=${turretId}` },
    addEventListener: () => {},
    removeEventListener: () => {},
    localStorage: {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
    },
  };
  g.document = {
    hidden: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  const scene = new AshtideScene();
  activeScenes.push(scene);
  scene.create();
  const s = scene as unknown as SceneInternals;

  const audioCtx = new MockAudioContext(44100);
  const soundEngine = new ProceduralSoundEngine({
    contextFactory: () => audioCtx,
    seed: 0x517b99,
  });
  soundEngine.unlock();
  audioCtx.markGraphInitialized();
  s.soundEngine.dispose();
  s.soundEngine = soundEngine;

  s.startNewRun(seed);
  s.sim.phase = 'combat';
  s.sim.ashers = [];
  if (s.sim.tideState.pendingSpawns.length > 0) {
    s.sim.tideState.pendingSpawns = [
      { ...s.sim.tideState.pendingSpawns[0]!, spawnAtTick: 999_999 },
    ];
  }
  s.sim.projectiles = [];
  s.sim.turret.heat = 0;
  s.sim.turret.inRedlineZone = false;
  s.sim.turret.overheated = false;
  s.sim.turret.fireCooldown = 0;
  s.accumulatorMs = 0;
  s.prefersReducedMotion = false;
  s.accessibility = {
    ...DEFAULT_ACCESSIBILITY,
    flashEnabled: true,
    flashIntensity: 1.0,
    shakeEnabled: false,
    shakeIntensity: 0,
    reducedMotion: false,
  };
  for (const r of s.impactRings) r.active = false;
  for (const p of s.particles) p.active = false;
  return { s, audioCtx, soundEngine };
}

function makeReturningBladeProjectile(overrides: Partial<Projectile> = {}): Projectile {
  const tx = TURRET_X;
  const ty = TURRET_Y;
  return {
    id: 7101,
    weaponId: 'tidereel',
    delivery: 'returning_blade',
    x: tx,
    y: ty - 28,
    prevX: tx,
    prevY: ty - 48,
    vx: 0,
    vy: 1160,
    radius: 14.3,
    damage: 38.6,
    baseDamage: 38.6,
    isCrit: false,
    inRedline: false,
    pierceLeft: 4,
    piercedCount: 0,
    bouncesLeft: 0,
    bouncedCount: 0,
    hitIds: [],
    lifeTicks: 40,
    targetX: tx,
    targetY: ty - 300,
    blastRadius: 26,
    bladePhase: 'return',
    bladeMaxPierce: 4,
    hoverTicksLeft: 0,
    returnStartX: tx,
    returnStartY: ty - 300,
    returnProgress: 19 / 20,
    returnTotalTicks: 20,
    returnFlankSign: 1,
    returnDamageMult: 1.4,
    ...overrides,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  while (activeScenes.length > 0) {
    const sc = activeScenes.pop()!;
    try {
      (sc as unknown as SceneInternals).events.emit('shutdown');
    } catch {
      // ignore teardown errors
    }
  }
});

describe('M5-17B: tidereel returning-blade magnetic latch catch audio (playBladeCatch)', () => {
  describe('1. SoundEngine synthesis, offline DSP spectrum, peak < 0.5 & timbre distinction', () => {
    it('exports exact BLADE_CATCH_THROTTLE_MS = 85', () => {
      expect(BLADE_CATCH_THROTTLE_MS).toBe(85);
    });

    it('synthesizes normal playBladeCatch(false) with crisp mid-low mechanical latch clack + high-Q damped metallic rail shing, full ADR, zero DC click, and peak < 0.5', () => {
      const { ctx, engine } = createUnlockedHarness({ seed: 0x517b10 });
      const baseT = ctx.currentTime;

      expect(engine.playBladeCatch(false)).toBe(true);
      expect(engine.getTelemetry().activeVoices).toBe(1);

      const gains = ctx.voiceGains();
      assertVoiceHygiene(ctx.oscillators, ctx.filters, gains, ctx.sampleRate, baseT);

      // 2 tones (latch clack + metallic rail shing) + 1 white noise slot-seat transient
      expect(ctx.oscillators.length).toBe(2);
      expect(ctx.bufferSources.length).toBe(1);
      expect(getBufferColor(ctx.bufferSources[0]!)).toBe('white');

      // Tone 0: short mid-low mechanical latch clack (~420 -> 165 Hz, <= 60ms)
      const latchOsc = ctx.oscillators[0]!;
      const latchStartHz = latchOsc.frequency.ops[0]!.value;
      const latchEndHz = latchOsc.frequency.ops[latchOsc.frequency.ops.length - 1]!.value;
      expect(latchStartHz).toBeGreaterThanOrEqual(340);
      expect(latchStartHz).toBeLessThanOrEqual(520);
      expect(latchEndHz).toBeLessThan(latchStartHz * 0.6);
      const latchDur = getGainDurationSec(getConnectedGainForSource(latchOsc)!);
      expect(latchDur).toBeLessThanOrEqual(0.06);

      // Tone 1: staggered high-Q damped metallic rail shing (~1480 -> 1240 Hz, Q >= 5.0)
      const railOsc = ctx.oscillators[1]!;
      expect(railOsc.startedAt! - baseT).toBeGreaterThanOrEqual(0.005);
      const railStartHz = railOsc.frequency.ops[0]!.value;
      expect(railStartHz).toBeGreaterThanOrEqual(1200);
      expect(railStartHz).toBeLessThanOrEqual(1850);
      const railFlt = getConnectedFilterForSource(railOsc);
      expect(railFlt).not.toBeNull();
      expect(railFlt!.type).toBe('bandpass');
      expect(railFlt!.Q.value).toBeGreaterThanOrEqual(5.0);

      // Noise 0: high-Q bandpass metallic slot contact transient
      const noiseFlt = getConnectedFilterForSource(ctx.bufferSources[0]!);
      expect(noiseFlt).not.toBeNull();
      expect(noiseFlt!.type).toBe('bandpass');
      expect(noiseFlt!.Q.value).toBeGreaterThanOrEqual(4.5);

      // Parameter peak sum AND offline rendered PCM peak strictly < 0.5, zero DC click
      const sumPeak = gains.reduce((acc, g) => acc + getGainPeak(g), 0);
      expect(sumPeak).toBeGreaterThan(0.18);
      expect(sumPeak).toBeLessThan(0.5);

      const offline = renderContextOffline(ctx, baseT, 0.2);
      expect(offline.peakAbs).toBeGreaterThan(0.08);
      expect(offline.peakAbs).toBeLessThan(0.5);
      expect(offline.rms).toBeGreaterThan(0.015);
      expect(offline.firstSample).toBe(0);
      expect(Math.abs(offline.lastSample)).toBeLessThan(1e-4);

      // Cleanup on onended -> 0 leaked nodes
      ctx.triggerAllEnded();
      expect(engine.getTelemetry().activeVoices).toBe(0);
      for (const node of ctx.allVoiceNodes) {
        expect(node.disconnectCount).toBeGreaterThanOrEqual(1);
      }
      engine.dispose();
    });

    it('synthesizes redline playBladeCatch(true) with overcharged high-fifth harmonic shimmer, peak < 0.5, and measurably brighter offline spectral centroid & HF energy vs normal', () => {
      const seed = 0x517b20;
      const hNorm = createUnlockedHarness({ seed });
      const hRed = createUnlockedHarness({ seed });

      const baseTNorm = hNorm.ctx.currentTime;
      const baseTRed = hRed.ctx.currentTime;
      expect(hNorm.engine.playBladeCatch(false)).toBe(true);
      expect(hRed.engine.playBladeCatch(true)).toBe(true);

      const redGains = hRed.ctx.voiceGains();
      assertVoiceHygiene(hRed.ctx.oscillators, hRed.ctx.filters, redGains, hRed.ctx.sampleRate, baseTRed);

      // Redline adds a 3rd oscillator: high-fifth (~2220 Hz) -> harmonic shimmer (~2960 Hz)
      expect(hRed.ctx.oscillators.length).toBe(3);
      const shimmerOsc = hRed.ctx.oscillators[2]!;
      const railStartHz = hRed.ctx.oscillators[1]!.frequency.ops[0]!.value;
      const shimmerStartHz = shimmerOsc.frequency.ops[0]!.value;
      const shimmerEndHz = shimmerOsc.frequency.ops[shimmerOsc.frequency.ops.length - 1]!.value;
      expect(shimmerStartHz / railStartHz).toBeCloseTo(1.5, 1); // high fifth (3:2)
      expect(shimmerEndHz).toBeGreaterThan(shimmerStartHz);

      // Summed gain peak AND offline PCM peak strictly < 0.5
      const sumPeakRed = redGains.reduce((acc, g) => acc + getGainPeak(g), 0);
      expect(sumPeakRed).toBeLessThan(0.5);

      const offNorm = renderContextOffline(hNorm.ctx, baseTNorm, 0.2);
      const offRed = renderContextOffline(hRed.ctx, baseTRed, 0.2);

      expect(offRed.peakAbs).toBeGreaterThan(0.1);
      expect(offRed.peakAbs).toBeLessThan(0.5);
      expect(offRed.firstSample).toBe(0);
      expect(Math.abs(offRed.lastSample)).toBeLessThan(1e-4);

      // Offline DSP spectral differentiation: redline centroid & >=2kHz energy ratio clearly higher
      expect(
        offRed.spectralCentroidHz,
        `redline centroid (${offRed.spectralCentroidHz.toFixed(1)} Hz) must exceed normal (${offNorm.spectralCentroidHz.toFixed(1)} Hz) by >= 250 Hz`,
      ).toBeGreaterThan(offNorm.spectralCentroidHz + 250);
      expect(
        offRed.highFreqEnergyRatio2k,
        `redline HF>=2kHz ratio (${offRed.highFreqEnergyRatio2k.toFixed(4)}) must exceed normal (${offNorm.highFreqEnergyRatio2k.toFixed(4)}) by >= 1.5x`,
      ).toBeGreaterThan(offNorm.highFreqEnergyRatio2k * 1.5);

      hNorm.ctx.triggerAllEnded();
      hRed.ctx.triggerAllEnded();
      hNorm.engine.dispose();
      hRed.engine.dispose();
    });

    it('is acoustically and spectrally distinct from playBarrierDeflect, playShieldBlockClang, and tidereel playFire', () => {
      const seed = 0x517b30;
      const hCatch = createUnlockedHarness({ seed });
      const hDeflect = createUnlockedHarness({ seed });
      const hClang = createUnlockedHarness({ seed });
      const hFire = createUnlockedHarness({ seed });

      expect(hCatch.engine.playBladeCatch(false)).toBe(true);
      expect(hDeflect.engine.playBarrierDeflect()).toBe(true);
      expect(hClang.engine.playShieldBlockClang()).toBe(true);
      expect(hFire.engine.playFire('tidereel', 0, false, 'returning_blade')).toBe(true);

      const offCatch = renderContextOffline(hCatch.ctx, hCatch.ctx.currentTime, 0.24);
      const offDeflect = renderContextOffline(hDeflect.ctx, hDeflect.ctx.currentTime, 0.24);
      const offClang = renderContextOffline(hClang.ctx, hClang.ctx.currentTime, 0.24);
      const offFire = renderContextOffline(hFire.ctx, hFire.ctx.currentTime, 0.24);

      // 1. vs playShieldBlockClang: blade catch has much higher spectral centroid & tighter mechanical clack
      expect(offCatch.spectralCentroidHz).toBeGreaterThan(offClang.spectralCentroidHz + 250);
      const catchLatchDur = getGainDurationSec(getConnectedGainForSource(hCatch.ctx.oscillators[0]!)!);
      const clangBodyDur = getGainDurationSec(getConnectedGainForSource(hClang.ctx.oscillators[0]!)!);
      expect(catchLatchDur).toBeLessThan(clangBodyDur * 0.55);

      // 2. vs playBarrierDeflect: deflect uses ascending pitch sweep + longer chime; blade catch uses descending latch + high-Q rail shing
      const deflectStart0 = hDeflect.ctx.oscillators[0]!.frequency.ops[0]!.value;
      const deflectEnd0 = hDeflect.ctx.oscillators[0]!.frequency.ops[hDeflect.ctx.oscillators[0]!.frequency.ops.length - 1]!.value;
      const catchStart0 = hCatch.ctx.oscillators[0]!.frequency.ops[0]!.value;
      const catchEnd0 = hCatch.ctx.oscillators[0]!.frequency.ops[hCatch.ctx.oscillators[0]!.frequency.ops.length - 1]!.value;
      expect(deflectEnd0).toBeGreaterThan(deflectStart0);
      expect(catchEnd0).toBeLessThan(catchStart0);
      const catchMaxQ = Math.max(...hCatch.ctx.filters.map((f) => f.Q.value));
      const deflectMaxQ = Math.max(...hDeflect.ctx.filters.map((f) => f.Q.value));
      expect(catchMaxQ).toBeGreaterThan(deflectMaxQ + 1.5);
      expect(offDeflect.peakAbs).toBeLessThan(0.5);

      // 3. vs tidereel playFire: returning_blade fire uses long (~195ms) slow-attack pink noise whoosh; catch uses short crisp white noise
      expect(getBufferColor(hFire.ctx.bufferSources[0]!)).toBe('pink');
      expect(getBufferColor(hCatch.ctx.bufferSources[0]!)).toBe('white');
      const fireMaxDur = Math.max(...hFire.ctx.voiceGains().map(getGainDurationSec));
      const catchMaxDur = Math.max(...hCatch.ctx.voiceGains().map(getGainDurationSec));
      expect(catchMaxDur).toBeLessThan(fireMaxDur * 0.65);
      expect(offFire.rms).toBeGreaterThan(0);

      hCatch.engine.dispose();
      hDeflect.engine.dispose();
      hClang.engine.dispose();
      hFire.engine.dispose();
    });

    it('clamps all frequencies safely at low sampleRate (8000 Hz) and prevents scratch-pool parameter leakage across interleaved calls', () => {
      // 1. Low sampleRate (8000 Hz -> Nyquist 4000 Hz)
      const low = createUnlockedHarness({ sampleRate: 8000, seed: 0x517b35 });
      expect(low.engine.playBladeCatch(false)).toBe(true);
      assertVoiceHygiene(low.ctx.oscillators, low.ctx.filters, low.ctx.voiceGains(), 8000);
      low.ctx.triggerAllEnded();
      low.ctx.advanceTime(0.15);
      const oscOff = low.ctx.oscillators.length;
      const fltOff = low.ctx.filters.length;
      const gainOff = low.ctx.voiceGains().length;
      expect(low.engine.playBladeCatch(true)).toBe(true);
      assertVoiceHygiene(
        low.ctx.oscillators.slice(oscOff),
        low.ctx.filters.slice(fltOff),
        low.ctx.voiceGains().slice(gainOff),
        8000,
      );
      low.engine.dispose();

      // 2. Interleaved scratch-pool isolation
      const h = createUnlockedHarness({ seed: 0x517b36 });
      const internal = h.engine as unknown as {
        toneScratchPool: Array<{ sustainSec?: number }>;
        noiseScratchPool: Array<{ sustainSec?: number }>;
      };
      expect(h.engine.playFire('ashlance', 0.4)).toBe(true);
      expect(h.engine.playBladeHoverOrReturn('hover')).toBe(true);
      expect(h.engine.playMortarDetonate(120)).toBe(true);
      internal.toneScratchPool[0]!.sustainSec = 0.04;
      internal.toneScratchPool[1]!.sustainSec = 0.04;
      internal.toneScratchPool[2]!.sustainSec = 0.04;
      internal.noiseScratchPool[0]!.sustainSec = 0.04;

      const oscBefore = h.ctx.oscillators.length;
      const fltBefore = h.ctx.filters.length;
      const bufBefore = h.ctx.bufferSources.length;
      const gainBefore = h.ctx.gains.length;
      expect(h.engine.playBladeCatch(true)).toBe(true);
      expect(h.ctx.oscillators.length - oscBefore).toBe(3);
      expect(h.ctx.filters.length - fltBefore).toBe(3); // tone0 + tone1 + noise0 (tone2 is pure sine)
      expect(getConnectedFilterForSource(h.ctx.oscillators[oscBefore + 2]!)).toBeNull();
      // Noise filter has exact 2 ops (set + exp ramp, no leaked midHz)
      expect(getConnectedFilterForSource(h.ctx.bufferSources[bufBefore]!)!.frequency.ops.length).toBe(2);
      // Every gain envelope has exact 4 ops (no leaked sustainSec)
      for (const g of h.ctx.gains.slice(gainBefore)) {
        expect(g.gain.ops.length).toBe(4);
      }
      h.engine.dispose();
    });
  });

  describe('2. Throttle-first zero-node allocation, locked/muted/disposed gating, priority & idempotent dispose()', () => {
    it('enforces BLADE_CATCH_THROTTLE_MS (85ms) with 0 WebAudio nodes allocated and identical PRNG state on throttled calls', () => {
      const seed = 0x517b40;
      const spammed = createUnlockedHarness({ seed });
      const clean = createUnlockedHarness({ seed });

      expect(spammed.engine.playBladeCatch(false)).toBe(true);
      expect(clean.engine.playBladeCatch(false)).toBe(true);

      const nodesAfterFirst = spammed.ctx.allVoiceNodes.length;
      const throttledBefore = spammed.engine.getTelemetry().throttledCount;

      // Spam within 85ms window (both normal and redline) -> 0 nodes created, rngState untouched
      for (let i = 0; i < 7; i += 1) {
        spammed.ctx.advanceTime(0.01); // 70ms total < 85ms
        expect(spammed.engine.playBladeCatch(i % 2 === 1)).toBe(false);
      }
      expect(spammed.ctx.allVoiceNodes.length).toBe(nodesAfterFirst);
      expect(spammed.engine.getTelemetry().throttledCount).toBe(throttledBefore + 7);

      // Advance both contexts to exact post-throttle timestamp
      const nextT = 1.0 + BLADE_CATCH_THROTTLE_MS / 1000 + 0.005;
      spammed.ctx.currentTime = nextT;
      clean.ctx.currentTime = nextT;

      const oscIdxS = spammed.ctx.oscillators.length;
      const oscIdxC = clean.ctx.oscillators.length;
      const bufIdxS = spammed.ctx.bufferSources.length;
      const bufIdxC = clean.ctx.bufferSources.length;

      expect(spammed.engine.playBladeCatch(true)).toBe(true);
      expect(clean.engine.playBladeCatch(true)).toBe(true);
      // Single-voice replacement smoothly preempts prior tail so activeVoices stays at 1
      expect(spammed.engine.getTelemetry().activeVoices).toBe(1);

      expect(spammed.ctx.oscillators[oscIdxS]!.frequency.ops[0]!.value).toBe(
        clean.ctx.oscillators[oscIdxC]!.frequency.ops[0]!.value,
      );
      expect(spammed.ctx.bufferSources[bufIdxS]!.startedOffset).toBe(
        clean.ctx.bufferSources[bufIdxC]!.startedOffset,
      );

      spammed.engine.dispose();
      clean.engine.dispose();
    });

    it('allocates 0 WebAudio nodes when locked, muted, masterVolume=0, suspended, or disposed, and keeps dispose() idempotent', () => {
      const ctx = new MockAudioContext(44100);
      const engine = new ProceduralSoundEngine({ contextFactory: () => ctx, seed: 0x517b41 });

      // 1. Pre-unlock (locked)
      expect(engine.playBladeCatch(false)).toBe(false);
      expect(engine.playBladeCatch(true)).toBe(false);
      expect(ctx.allVoiceNodes.length).toBe(0);

      // 2. Unlocked + muted
      engine.unlock();
      ctx.markGraphInitialized();
      engine.setMuted(true);
      expect(engine.playBladeCatch(false)).toBe(false);
      expect(engine.playBladeCatch(true)).toBe(false);
      expect(ctx.allVoiceNodes.length).toBe(0);

      // 3. Unmuted + masterVolume === 0
      engine.setMuted(false);
      engine.setMasterVolume(0);
      expect(engine.playBladeCatch(false)).toBe(false);
      expect(ctx.allVoiceNodes.length).toBe(0);

      // 4. Suspended AudioContext
      engine.setMasterVolume(1);
      ctx.state = 'suspended';
      expect(engine.playBladeCatch(false)).toBe(false);
      expect(ctx.allVoiceNodes.length).toBe(0);

      // 5. Running -> plays cleanly (and clears any stray spatial pan so turret catch stays centered)
      ctx.state = 'running';
      engine.setNextVoicePanFromX(60);
      expect(engine.playBladeCatch(true)).toBe(true);
      expect(ctx.panners.length).toBe(0);
      expect(engine.getTelemetry().activeVoices).toBe(1);

      // 6. dispose() while voice active stops & disconnects 100% of nodes, and is idempotent
      engine.dispose();
      expect(engine.getTelemetry().activeVoices).toBe(0);
      for (const node of ctx.allVoiceNodes) {
        expect(node.disconnectCount).toBeGreaterThanOrEqual(1);
      }
      const nodesAfterDispose = ctx.allVoiceNodes.length;
      expect(engine.playBladeCatch(false)).toBe(false);
      expect(engine.playBladeCatch(true)).toBe(false);
      expect(ctx.allVoiceNodes.length).toBe(nodesAfterDispose);

      // Second dispose() must be a safe no-op
      expect(() => engine.dispose()).not.toThrow();
      expect(engine.playBladeCatch(false)).toBe(false);
      expect(ctx.allVoiceNodes.length).toBe(nodesAfterDispose);
    });

    it('uses priority 2 (preempts P1 fire, respects P3 overheat, stays within MAX_VOICES under storm)', () => {
      const h = createUnlockedHarness({ maxVoices: 1, seed: 0x517b42 });
      expect(h.engine.playFire('ridgebreaker')).toBe(true);
      expect(h.engine.playBladeCatch(false)).toBe(true);
      expect(h.engine.getTelemetry().activeVoices).toBe(1);

      expect(h.engine.playOverheat(true)).toBe(true);
      h.ctx.advanceTime(BLADE_CATCH_THROTTLE_MS / 1000 + 0.01);
      const nodesBefore = h.ctx.allVoiceNodes.length;
      expect(h.engine.playBladeCatch(true)).toBe(false);
      expect(h.ctx.allVoiceNodes.length).toBe(nodesBefore);
      h.engine.dispose();

      // Sustained storm never exceeds MAX_VOICES
      const storm = createUnlockedHarness({ seed: 0x517b43 });
      for (let i = 0; i < 60; i += 1) {
        storm.ctx.advanceTime(0.02);
        storm.engine.playBladeCatch(i % 3 === 0);
        expect(storm.engine.getTelemetry().activeVoices).toBeLessThanOrEqual(MAX_VOICES);
      }
      storm.engine.dispose();
      expect(storm.engine.getTelemetry().activeVoices).toBe(0);
    });
  });

  describe('3. AshtideScene detectReturningBladeCatches() integration & edge-case guards', () => {
    it('fires playBladeCatch(false) / playBladeCatch(true) exactly once on the real stepSim catch tick (0 calls during outbound/hover/mid-return)', () => {
      for (const inRedline of [false, true] as const) {
        const { s, audioCtx, soundEngine } = mountCleanScene('tidereel', 6101);
        const catchSpy = vi.spyOn(soundEngine, 'playBladeCatch');

        s.aimX = TURRET_X;
        s.aimY = TURRET_Y - 280;
        s.sim.turret.aimAngle = -Math.PI / 2;
        if (inRedline) {
          s.sim.turret.heat = 80;
          s.sim.turret.inRedlineZone = true;
        }

        let simTimeMs = 1000;
        s.pointerDownLeft = true;
        s.update(simTimeMs, FIXED_DT_MS);
        simTimeMs += FIXED_DT_MS;
        audioCtx.advanceTime(FIXED_DT_MS / 1000);
        s.pointerDownLeft = false;

        expect(s.sim.projectiles.length).toBe(1);
        const bladeId = s.sim.projectiles[0]!.id;
        expect(s.sim.projectiles[0]!.inRedline).toBe(inRedline);
        expect(catchSpy).not.toHaveBeenCalled();

        let caughtOnTick = -1;
        for (let step = 0; step < 240; step += 1) {
          const hadBladeBefore = s.sim.projectiles.some((p) => p.id === bladeId);
          const callsBefore = catchSpy.mock.calls.length;
          s.update(simTimeMs, FIXED_DT_MS);
          simTimeMs += FIXED_DT_MS;
          audioCtx.advanceTime(FIXED_DT_MS / 1000);

          const liveBlade = s.sim.projectiles.find((p) => p.id === bladeId);
          if (liveBlade !== undefined) {
            expect(
              catchSpy.mock.calls.length,
              `tick ${s.sim.tick} (${liveBlade.bladePhase}) must NOT call playBladeCatch`,
            ).toBe(0);
          } else if (hadBladeBefore) {
            caughtOnTick = s.sim.tick;
            expect(catchSpy.mock.calls.length - callsBefore).toBe(1);
            expect(catchSpy).toHaveBeenLastCalledWith(inRedline);
            expect(catchSpy.mock.results[catchSpy.mock.results.length - 1]?.value).toBe(true);
            break;
          }
        }

        expect(caughtOnTick).toBeGreaterThan(0);
        expect(catchSpy).toHaveBeenCalledTimes(1);
      }
    });

    it('coalesces same-tick multi-blade catches into at most 1 playBladeCatch call (preferring redline=true across 2 or 3 simultaneous catches)', () => {
      const scenarios: ReadonlyArray<{
        readonly label: string;
        readonly blades: readonly boolean[];
        readonly expectedRedline: boolean;
      }> = [
        { label: '2 normal blades', blades: [false, false], expectedRedline: false },
        { label: 'normal + redline', blades: [false, true], expectedRedline: true },
        { label: 'redline + normal', blades: [true, false], expectedRedline: true },
        { label: '2 normal + 3rd redline (beyond visual cap=2)', blades: [false, false, true], expectedRedline: true },
      ];

      for (const sc of scenarios) {
        const { s, soundEngine } = mountCleanScene('tidereel', 6201);
        const catchSpy = vi.spyOn(soundEngine, 'playBladeCatch');
        s.sim.projectiles = sc.blades.map((inRedline, idx) =>
          makeReturningBladeProjectile({ id: 7200 + idx, inRedline }),
        );

        s.update(1000, FIXED_DT_MS);

        expect(s.sim.projectiles.length).toBe(0);
        expect(catchSpy, sc.label).toHaveBeenCalledTimes(1);
        expect(catchSpy, sc.label).toHaveBeenCalledWith(sc.expectedRedline);
      }
    });

    it('never invokes playBladeCatch on non-catch scenarios (mid-return far destruction, non-combat phase, empty snapshot, NaN/Inf coords, still-live blade, non-blade turret)', () => {
      // 1. Mid-return destroyed far from turret (> 120px, e.g. pylon/mine destruction)
      {
        const { s, soundEngine } = mountCleanScene('tidereel', 6301);
        const catchSpy = vi.spyOn(soundEngine, 'playBladeCatch');
        s.sim.projectiles = [
          makeReturningBladeProjectile({
            id: 7301,
            x: TURRET_X,
            y: TURRET_Y - 190,
            returnProgress: 19 / 20,
            returnTotalTicks: 20,
          }),
        ];
        s.update(1000, FIXED_DT_MS);
        expect(s.sim.projectiles.length).toBe(0);
        expect(catchSpy).not.toHaveBeenCalled();
      }

      // 2. Non-combat phases
      for (const phase of ['intermission', 'upgrade', 'victory', 'defeat', 'boss_intro'] as SimPhase[]) {
        const { s, soundEngine } = mountCleanScene('tidereel', 6302);
        const catchSpy = vi.spyOn(soundEngine, 'playBladeCatch');
        s.sim.phase = phase;
        s.preStepProjectiles[0] = {
          id: 7302,
          x: TURRET_X,
          y: TURRET_Y - 24,
          inRedline: true,
          preBladePhase: 'return',
          preReturnWillComplete: true,
        };
        s.preStepProjectileCount = 1;
        s.preStepReturningBladeCatchCount = 1;
        s.sim.projectiles = [];
        s.detectReturningBladeCatches();
        expect(catchSpy, `phase=${phase}`).not.toHaveBeenCalled();
      }

      // 3. Empty pre-step snapshot
      {
        const { s, soundEngine } = mountCleanScene('tidereel', 6303);
        const catchSpy = vi.spyOn(soundEngine, 'playBladeCatch');
        s.preStepProjectileCount = 0;
        s.preStepReturningBladeCatchCount = 1;
        s.sim.projectiles = [];
        s.detectReturningBladeCatches();
        expect(catchSpy).not.toHaveBeenCalled();
      }

      // 4. NaN / Infinity / >1e6 turret coordinates
      for (const field of ['x', 'y', 'aimAngle'] as const) {
        for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, 2e6]) {
          const { s, soundEngine } = mountCleanScene('tidereel', 6304);
          const catchSpy = vi.spyOn(soundEngine, 'playBladeCatch');
          s.sim.turret[field] = bad;
          s.preStepProjectiles[0] = {
            id: 7304,
            x: TURRET_X,
            y: TURRET_Y - 24,
            inRedline: false,
            preBladePhase: 'return',
            preReturnWillComplete: true,
          };
          s.preStepProjectileCount = 1;
          s.preStepReturningBladeCatchCount = 1;
          s.sim.projectiles = [];
          s.detectReturningBladeCatches();
          expect(catchSpy, `${field}=${bad}`).not.toHaveBeenCalled();
        }
      }

      // 5. Blade still live in sim.projectiles
      {
        const { s, soundEngine } = mountCleanScene('tidereel', 6305);
        const catchSpy = vi.spyOn(soundEngine, 'playBladeCatch');
        const liveBlade = makeReturningBladeProjectile({ id: 7305 });
        s.sim.projectiles = [liveBlade];
        s.preStepProjectiles[0] = {
          id: 7305,
          x: TURRET_X,
          y: TURRET_Y - 24,
          inRedline: false,
          preBladePhase: 'return',
          preReturnWillComplete: true,
        };
        s.preStepProjectileCount = 1;
        s.preStepReturningBladeCatchCount = 1;
        s.detectReturningBladeCatches();
        expect(catchSpy).not.toHaveBeenCalled();
      }

      // 6. Non-blade turret (ridgebreaker)
      {
        const { s, soundEngine } = mountCleanScene('ridgebreaker', 6306);
        const catchSpy = vi.spyOn(soundEngine, 'playBladeCatch');
        s.aimX = TURRET_X;
        s.aimY = TURRET_Y - 280;
        s.pointerDownLeft = true;
        let t = 1000;
        for (let i = 0; i < 12; i += 1) {
          s.update(t, FIXED_DT_MS);
          t += FIXED_DT_MS;
        }
        expect(catchSpy).not.toHaveBeenCalled();
      }
    });

    it('retains crisp playBladeCatch audio under in-game reducedMotion & OS prefers-reduced-motion while suppressing catch sparks (M5-16A & R38 intact)', () => {
      for (const mode of ['in-game', 'os-prefers'] as const) {
        const { s, soundEngine } = mountCleanScene('tidereel', 6401);
        const catchSpy = vi.spyOn(soundEngine, 'playBladeCatch');
        if (mode === 'in-game') {
          s.accessibility = { ...s.accessibility, reducedMotion: true };
        } else {
          s.accessibility = { ...s.accessibility, reducedMotion: false };
          s.prefersReducedMotion = true;
        }
        s.sim.projectiles = [makeReturningBladeProjectile({ id: 7401, inRedline: false })];
        s.update(1000, FIXED_DT_MS);

        const activeRings = s.impactRings.filter(
          (r) => r.active && r.startRadius === 7 && r.endRadius === 26 && r.lifeMs === 155,
        );
        const activeSparks = s.particles.filter((p) => p.active && p.kind === 'spark');
        expect(activeRings.length, mode).toBe(1);
        expect(activeSparks.length, mode).toBe(0);
        expect(catchSpy, mode).toHaveBeenCalledTimes(1);
        expect(catchSpy, mode).toHaveBeenCalledWith(false);
      }
    });
  });

  describe('4. Static hygiene & zero-GC invariants', () => {
    it('enforces zero-GC scratch pooling, zero template strings/for..of/any, and zero forbidden terms in soundEngine.ts & AshtideScene.ts', () => {
      const soundSrc = readFileSync(resolve(process.cwd(), 'src/audio/soundEngine.ts'), 'utf8');
      const sceneSrc = readFileSync(resolve(process.cwd(), 'src/game/AshtideScene.ts'), 'utf8');

      // playBladeCatch exists and uses scratch pools without inline arrays
      const methodIdx = soundSrc.indexOf('\n  playBladeCatch(');
      expect(methodIdx).toBeGreaterThan(-1);
      const braceStart = soundSrc.indexOf('{', methodIdx);
      let depth = 0;
      let braceEnd = -1;
      for (let i = braceStart; i < soundSrc.length; i += 1) {
        if (soundSrc[i] === '{') depth += 1;
        else if (soundSrc[i] === '}') {
          depth -= 1;
          if (depth === 0) {
            braceEnd = i;
            break;
          }
        }
      }
      expect(braceEnd).toBeGreaterThan(braceStart);
      const body = soundSrc.slice(braceStart, braceEnd + 1);
      expect(body).not.toMatch(/this\.renderVoice\s*\(\s*\[/);
      expect(body).not.toContain('`');
      expect(body).not.toMatch(/\bany\b/);
      expect(body).not.toMatch(/\bfor\s*\([^)]*\bof\b/);

      const forbiddenStandaloneOrZombie = /(?:^|[^a-z])waves?(?:[^a-z]|$)|\bzombies?\b|僵尸/i;
      const forbiddenCamelWave =
        /\b[wW]aves?(?!Shaper)[A-Z0-9_]|[a-z](?<!Periodic)Waves?(?!Shaper)(?![a-z])/;
      expect(forbiddenStandaloneOrZombie.test(soundSrc)).toBe(false);
      expect(forbiddenCamelWave.test(soundSrc)).toBe(false);
      expect(forbiddenStandaloneOrZombie.test(sceneSrc)).toBe(false);
      expect(forbiddenCamelWave.test(sceneSrc)).toBe(false);
    });
  });
});
