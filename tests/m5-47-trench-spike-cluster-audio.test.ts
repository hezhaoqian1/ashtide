import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  MAX_VOICES,
  ProceduralSoundEngine,
  TRENCH_SPIKE_THROTTLE_MS,
} from '../src/audio/soundEngine.ts';
import {
  computeSpatialPan,
  type AudioBufferLike,
  type AudioBufferSourceNodeLike,
  type AudioContextLike,
  type AudioContextStateLike,
  type AudioNodeLike,
  type AudioParamLike,
  type BiquadFilterNodeLike,
  type DynamicsCompressorNodeLike,
  type GainNodeLike,
  type OscillatorNodeLike,
  type StereoPannerNodeLike,
} from '../src/audio/types.ts';
import { ALL_UPGRADE_CARDS } from '../src/data/cardsExpansion.ts';
import {
  DEFAULT_ASHER_SPEC,
  DEFAULT_TURRET_SPEC,
  DEFENSE_LINE_Y,
  FIXED_DT_MS,
  TURRET_X,
  applyUpgradeCard,
  createSimState,
  stepSim,
  type Asher,
  type SimState,
  type TideConfig,
  type TrenchSpikeEvent,
} from '../src/sim/index.ts';

// ── Strict Web Audio Spy + Snapshot & Offline DSP Helpers ──────────────────

type ParamOpKind = 'set' | 'lin' | 'exp' | 'cancel';

interface CapturedParamOp {
  readonly op: ParamOpKind;
  readonly value: number;
  readonly time: number;
}

class MockAudioParam implements AudioParamLike {
  value: number;
  readonly ops: CapturedParamOp[] = [];
  private lastScheduledValue: number;
  private lastScheduledTime: number | null = null;

  constructor(initialValue: number) {
    this.value = initialValue;
    this.lastScheduledValue = initialValue;
  }

  setValueAtTime(value: number, startTime: number): void {
    if (!Number.isFinite(value) || !Number.isFinite(startTime) || startTime < 0) {
      throw new RangeError(`setValueAtTime invalid (${value}, ${startTime})`);
    }
    this.value = value;
    this.lastScheduledValue = value;
    this.lastScheduledTime = startTime;
    this.ops.push({ op: 'set', value, time: startTime });
  }

  linearRampToValueAtTime(value: number, endTime: number): void {
    if (!Number.isFinite(value) || !Number.isFinite(endTime) || endTime < 0) {
      throw new RangeError(`linearRampToValueAtTime invalid (${value}, ${endTime})`);
    }
    if (this.lastScheduledTime !== null && endTime < this.lastScheduledTime) {
      throw new RangeError(
        `linearRampToValueAtTime endTime (${endTime}) < lastScheduledTime (${this.lastScheduledTime})`,
      );
    }
    this.value = value;
    this.lastScheduledValue = value;
    this.lastScheduledTime = endTime;
    this.ops.push({ op: 'lin', value, time: endTime });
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
      throw new RangeError(`exponentialRampToValueAtTime time invalid: ${endTime}`);
    }
    if (this.lastScheduledTime !== null && endTime <= this.lastScheduledTime) {
      throw new RangeError(
        `exponentialRampToValueAtTime endTime (${endTime}) <= lastScheduledTime (${this.lastScheduledTime})`,
      );
    }
    this.value = value;
    this.lastScheduledValue = value;
    this.lastScheduledTime = endTime;
    this.ops.push({ op: 'exp', value, time: endTime });
  }

  cancelScheduledValues(cancelTime: number): void {
    if (!Number.isFinite(cancelTime) || cancelTime < 0) {
      throw new RangeError(`cancelScheduledValues invalid: ${cancelTime}`);
    }
    this.lastScheduledTime = null;
    this.ops.push({ op: 'cancel', value: 0, time: cancelTime });
  }

  evaluateAt(t: number, fallback: number): number {
    const ops = this.ops;
    if (ops.length === 0) return fallback;
    let curVal = fallback;
    let curT = -Infinity;
    for (let i = 0; i < ops.length; i += 1) {
      const op = ops[i]!;
      if (op.op === 'cancel') continue;
      if (t < op.time) {
        if (curT === -Infinity) return curVal;
        const span = op.time - curT;
        if (span <= 0) return op.value;
        const frac = (t - curT) / span;
        if (op.op === 'lin') {
          return curVal + (op.value - curVal) * frac;
        }
        if (op.op === 'exp') {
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
  readonly gain = new MockAudioParam(1);
}

class MockBiquadFilterNode extends MockAudioNode implements BiquadFilterNodeLike {
  type: BiquadFilterType = 'lowpass';
  readonly frequency = new MockAudioParam(350);
  readonly Q = new MockAudioParam(1);
}

class MockStereoPannerNode extends MockAudioNode implements StereoPannerNodeLike {
  readonly pan = new MockAudioParam(0);
}

class MockDynamicsCompressorNode
  extends MockAudioNode
  implements DynamicsCompressorNodeLike
{
  readonly threshold = new MockAudioParam(-24);
  readonly knee = new MockAudioParam(30);
  readonly ratio = new MockAudioParam(12);
  readonly attack = new MockAudioParam(0.003);
  readonly release = new MockAudioParam(0.25);
}

class MockAudioBuffer implements AudioBufferLike {
  readonly length: number;
  readonly sampleRate: number;
  readonly kind: 'white' | 'pink';
  private readonly data: Float32Array;

  constructor(length: number, sampleRate: number, kind: 'white' | 'pink') {
    this.length = length;
    this.sampleRate = sampleRate;
    this.kind = kind;
    this.data = new Float32Array(length);
  }

  getChannelData(_channel: number): Float32Array {
    return this.data;
  }
}

interface TriggerableSource {
  readonly startedAt: number | null;
  readonly stoppedAt: number | null;
  readonly disconnectCount: number;
  triggerEnded(): void;
}

class MockOscillatorNode
  extends MockAudioNode
  implements OscillatorNodeLike, TriggerableSource
{
  type: OscillatorType = 'sine';
  readonly frequency = new MockAudioParam(440);
  onended: (() => unknown) | null = null;
  startedAt: number | null = null;
  stoppedAt: number | null = null;
  private endedFired = false;

  start(when = 0): void {
    this.startedAt = when;
  }

  stop(when = 0): void {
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
  implements AudioBufferSourceNodeLike, TriggerableSource
{
  buffer: AudioBufferLike | null = null;
  loop = false;
  onended: (() => unknown) | null = null;
  startedAt: number | null = null;
  startedOffset: number | undefined = undefined;
  stoppedAt: number | null = null;
  private endedFired = false;

  start(when = 0, offset?: number): void {
    this.startedAt = when;
    this.startedOffset = offset;
  }

  stop(when = 0): void {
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
  readonly bufferSources: MockAudioBufferSourceNode[] = [];
  readonly gains: MockGainNode[] = [];
  readonly filters: MockBiquadFilterNode[] = [];
  readonly panners: MockStereoPannerNode[] = [];
  readonly allSources: TriggerableSource[] = [];
  readonly allVoiceNodes: MockAudioNode[] = [];
  private createdBufferCount = 0;

  constructor(sampleRate = 44100) {
    this.sampleRate = sampleRate;
  }

  markGraphInitialized(): void {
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

  resume(): Promise<void> {
    this.state = 'running';
    return Promise.resolve();
  }

  close(): Promise<void> {
    this.state = 'closed';
    return Promise.resolve();
  }

  createOscillator(): MockOscillatorNode {
    const n = new MockOscillatorNode();
    this.oscillators.push(n);
    this.allSources.push(n);
    this.allVoiceNodes.push(n);
    return n;
  }

  createGain(): MockGainNode {
    const n = new MockGainNode();
    this.gains.push(n);
    this.allVoiceNodes.push(n);
    return n;
  }

  createBiquadFilter(): MockBiquadFilterNode {
    const n = new MockBiquadFilterNode();
    this.filters.push(n);
    this.allVoiceNodes.push(n);
    return n;
  }

  createStereoPanner(): MockStereoPannerNode {
    const n = new MockStereoPannerNode();
    this.panners.push(n);
    this.allVoiceNodes.push(n);
    return n;
  }

  createBuffer(_ch: number, len: number, sr: number): MockAudioBuffer {
    const kind: 'white' | 'pink' = this.createdBufferCount === 0 ? 'white' : 'pink';
    this.createdBufferCount += 1;
    return new MockAudioBuffer(len, sr, kind);
  }

  createBufferSource(): MockAudioBufferSourceNode {
    const n = new MockAudioBufferSourceNode();
    this.bufferSources.push(n);
    this.allSources.push(n);
    this.allVoiceNodes.push(n);
    return n;
  }

  createDynamicsCompressor(): MockDynamicsCompressorNode {
    return new MockDynamicsCompressorNode();
  }
}

interface FilterSnapshot {
  readonly type: BiquadFilterType;
  readonly qOps: readonly CapturedParamOp[];
  readonly freqOps: readonly CapturedParamOp[];
}

interface OscSnapshot {
  readonly type: OscillatorType;
  readonly startedAt: number | null;
  readonly stoppedAt: number | null;
  readonly freqOps: readonly CapturedParamOp[];
  readonly filter: FilterSnapshot | null;
  readonly gainOps: readonly CapturedParamOp[] | null;
}

interface NoiseSnapshot {
  readonly color: 'white' | 'pink' | null;
  readonly loop: boolean;
  readonly startedAt: number | null;
  readonly startedOffset: number | undefined;
  readonly stoppedAt: number | null;
  readonly filter: FilterSnapshot | null;
  readonly gainOps: readonly CapturedParamOp[] | null;
}

interface VoiceSnapshot {
  readonly played: boolean;
  readonly oscs: readonly OscSnapshot[];
  readonly noises: readonly NoiseSnapshot[];
  readonly pans: readonly number[];
}

function getConnectedFilter(node: MockAudioNode): MockBiquadFilterNode | null {
  const first = node.connections[0];
  return first instanceof MockBiquadFilterNode ? first : null;
}

function getConnectedGain(node: MockAudioNode): MockGainNode | null {
  const first = node.connections[0];
  if (first instanceof MockGainNode) return first;
  if (first instanceof MockBiquadFilterNode) {
    const next = first.connections[0];
    if (next instanceof MockGainNode) return next;
  }
  return null;
}

function snapFilter(node: MockAudioNode): FilterSnapshot | null {
  const flt = getConnectedFilter(node);
  if (!flt) return null;
  return {
    type: flt.type,
    qOps: flt.Q.ops,
    freqOps: flt.frequency.ops,
  };
}

function snapGain(node: MockAudioNode): readonly CapturedParamOp[] | null {
  const gain = getConnectedGain(node);
  return gain ? gain.gain.ops : null;
}

function sliceVoiceSnapshot(
  ctx: MockAudioContext,
  played: boolean,
  oscStart: number,
  bufStart: number,
  panStart: number,
): VoiceSnapshot {
  return {
    played,
    oscs: ctx.oscillators.slice(oscStart).map((o) => ({
      type: o.type,
      startedAt: o.startedAt,
      stoppedAt: o.stoppedAt,
      freqOps: o.frequency.ops,
      filter: snapFilter(o),
      gainOps: snapGain(o),
    })),
    noises: ctx.bufferSources.slice(bufStart).map((b) => ({
      color: b.buffer instanceof MockAudioBuffer ? b.buffer.kind : null,
      loop: b.loop,
      startedAt: b.startedAt,
      startedOffset: b.startedOffset,
      stoppedAt: b.stoppedAt,
      filter: snapFilter(b),
      gainOps: snapGain(b),
    })),
    pans: ctx.panners.slice(panStart).map((p) => p.pan.value),
  };
}

async function sha256Json(value: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  const view = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < view.length; i += 1) {
    hex += view[i]!.toString(16).padStart(2, '0');
  }
  return hex;
}

function createUnlockedHarness(
  options: { maxVoices?: number; seed?: number; sampleRate?: number } = {},
) {
  const ctx = new MockAudioContext(options.sampleRate ?? 44100);
  const engine = new ProceduralSoundEngine({
    contextFactory: () => ctx,
    maxVoices: options.maxVoices,
    seed: options.seed ?? 0x547001,
  });
  engine.unlock();
  ctx.markGraphInitialized();
  return { ctx, engine };
}

function captureIsolated(
  fn: (engine: ProceduralSoundEngine, ctx: MockAudioContext) => boolean,
  seed = 0x547001,
  sampleRate = 44100,
): { readonly snap: VoiceSnapshot; readonly ctx: MockAudioContext } {
  const { ctx, engine } = createUnlockedHarness({ seed, sampleRate });
  const played = fn(engine, ctx);
  const snap = sliceVoiceSnapshot(ctx, played, 0, 0, 0);
  engine.dispose();
  return { snap, ctx };
}

function captureEventIsolated(
  events: readonly TrenchSpikeEvent[],
  seed = 0x547001,
  sampleRate = 44100,
): {
  readonly snap: VoiceSnapshot;
  readonly ctx: MockAudioContext;
  readonly playedCount: number;
  readonly throttledCount: number;
} {
  const { ctx, engine } = createUnlockedHarness({ seed, sampleRate });
  engine.consumeSimEvents(events);
  const snap = sliceVoiceSnapshot(ctx, ctx.oscillators.length > 0, 0, 0, 0);
  const tel = engine.getTelemetry();
  engine.dispose();
  return { snap, ctx, playedCount: tel.playedCount, throttledCount: tel.throttledCount };
}

function getPeakGainFromOps(ops: readonly CapturedParamOp[] | null): number {
  if (!ops) return 0;
  const attack = ops.find((op) => op.op === 'lin' && op.value > 0);
  return attack?.value ?? 0;
}

function getDurationFromOps(ops: readonly CapturedParamOp[] | null): number {
  if (!ops || ops.length < 2) return 0;
  return ops[ops.length - 1]!.time - ops[0]!.time;
}

function evalEnvelopeAt(ops: readonly CapturedParamOp[] | null, t: number): number {
  if (!ops || ops.length === 0) return 0;
  if (t < ops[0]!.time || t > ops[ops.length - 1]!.time) return 0;
  let prev = ops[0]!;
  for (let i = 1; i < ops.length; i += 1) {
    const cur = ops[i]!;
    if (t <= cur.time) {
      const span = cur.time - prev.time;
      if (span <= 0) return cur.value;
      const alpha = (t - prev.time) / span;
      if (cur.op === 'exp') {
        return prev.value * Math.pow(cur.value / prev.value, alpha);
      }
      if (cur.op === 'lin') {
        return prev.value + (cur.value - prev.value) * alpha;
      }
      return prev.value;
    }
    prev = cur;
  }
  return 0;
}

function measureEnvelopePeak(
  snap: VoiceSnapshot,
  baseTime: number,
): { readonly peak: number; readonly totalDurationSec: number } {
  const allLayers: Array<readonly CapturedParamOp[] | null> = [];
  for (let i = 0; i < snap.oscs.length; i += 1) {
    allLayers.push(snap.oscs[i]!.gainOps);
  }
  for (let i = 0; i < snap.noises.length; i += 1) {
    allLayers.push(snap.noises[i]!.gainOps);
  }
  let maxEnd = baseTime;
  const sampleTimes: number[] = [];
  for (let i = 0; i < allLayers.length; i += 1) {
    const ops = allLayers[i];
    if (!ops) continue;
    for (let j = 0; j < ops.length; j += 1) {
      const t = ops[j]!.time;
      sampleTimes.push(t);
      if (t > maxEnd) maxEnd = t;
    }
  }
  const totalDurationSec = Math.max(0, maxEnd - baseTime);
  const denseSteps = Math.max(80, Math.ceil(totalDurationSec * 1000));
  for (let step = 0; step <= denseSteps; step += 1) {
    sampleTimes.push(baseTime + (totalDurationSec * step) / denseSteps);
  }
  let peak = 0;
  for (let i = 0; i < sampleTimes.length; i += 1) {
    const t = sampleTimes[i]!;
    let sum = 0;
    for (let j = 0; j < allLayers.length; j += 1) {
      sum += evalEnvelopeAt(allLayers[j] ?? null, t);
    }
    if (sum > peak) peak = sum;
  }
  return { peak, totalDurationSec };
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

function renderVoiceOffline(
  ctx: MockAudioContext,
  baseTimeSec: number,
  bandMinHz = 1850,
  bandMaxHz = 3050,
  durationSec = 0.26,
): {
  readonly peakAbs: number;
  readonly rms: number;
  readonly hasNonFinite: boolean;
  readonly anvilBandPower: number;
} {
  const sr = ctx.sampleRate;
  const totalSamples = Math.max(256, Math.ceil(durationSec * sr));
  const mix = new Float32Array(totalSamples);

  for (const osc of ctx.oscillators) {
    const startT = osc.startedAt ?? baseTimeSec;
    const stopT = osc.stoppedAt ?? baseTimeSec + durationSec;
    const gainNode = getConnectedGain(osc);
    const fltNode = getConnectedFilter(osc);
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
    const gainNode = getConnectedGain(src);
    const fltNode = getConnectedFilter(src);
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
  let hasNonFinite = false;
  for (let i = 0; i < totalSamples; i += 1) {
    const v = mix[i]!;
    if (!Number.isFinite(v)) {
      hasNonFinite = true;
      continue;
    }
    const a = Math.abs(v);
    if (a > peakAbs) peakAbs = a;
    sumSq += v * v;
  }

  // Measure upper steel-spike impale anvil band power during [28ms..205ms]
  const winStart = Math.floor(0.028 * sr);
  const winEnd = Math.min(totalSamples, Math.floor(0.205 * sr));
  const winLen = Math.max(16, winEnd - winStart);
  const taperSamples = Math.max(1, Math.min(Math.floor(0.004 * sr), Math.floor(winLen / 4)));
  let anvilBandPower = 0;
  for (let f = bandMinHz; f <= bandMaxHz; f += 25) {
    if (f >= sr * 0.45) break;
    const omega = (2 * Math.PI * f) / sr;
    let re = 0;
    let im = 0;
    for (let n = 0; n < winLen; n += 1) {
      let w = 1;
      if (n < taperSamples) {
        w = 0.5 * (1 - Math.cos((Math.PI * n) / taperSamples));
      } else if (n > winLen - 1 - taperSamples) {
        w = 0.5 * (1 - Math.cos((Math.PI * (winLen - 1 - n)) / taperSamples));
      }
      const s = mix[winStart + n]! * w;
      re += s * Math.cos(omega * n);
      im -= s * Math.sin(omega * n);
    }
    anvilBandPower += (re * re + im * im) / (winLen * winLen);
  }

  return {
    peakAbs,
    rms: Math.sqrt(sumSq / totalSamples),
    hasNonFinite,
    anvilBandPower,
  };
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

function all6Perms<T>(a: T, b: T, c: T): ReadonlyArray<readonly [T, T, T]> {
  return [
    [a, b, c],
    [a, c, b],
    [b, a, c],
    [b, c, a],
    [c, a, b],
    [c, b, a],
  ];
}

function makeEmptyTideProvider(): (tide: number) => TideConfig {
  return (tide: number) => ({
    tide,
    name: `M5-47 战壕反刺第 ${tide} 潮`,
    isBossTide: false,
    intermissionTicks: 0,
    groups: [
      {
        spec: { ...DEFAULT_ASHER_SPEC, maxHp: 1000, speed: 0 },
        count: 0,
        spawnIntervalTicks: 10,
        startDelayTicks: 0,
        laneX: [TURRET_X],
      },
    ],
  });
}

function keepCombatOpen(state: SimState): void {
  state.tideState.totalToSpawn = Math.max(state.tideState.totalToSpawn, 999);
  state.tideState.pendingSpawns = [
    {
      spawnAtTick: 999_999,
      spec: { ...DEFAULT_ASHER_SPEC, maxHp: 100, speed: 0 },
      laneX: TURRET_X,
    },
  ];
}

function makeTestAsher(overrides: Partial<Asher> & { readonly id: number }): Asher {
  return {
    kind: 'ash-dragger',
    name: '痂灰蠕者',
    archetype: 'crawler',
    x: 160,
    y: DEFENSE_LINE_Y - 40,
    vx: 0,
    vy: 0,
    radius: 14,
    hp: 2000,
    maxHp: 2000,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0,
    speed: 0,
    contactDamage: 100,
    reward: 10,
    isBoss: false,
    formIndex: 0,
    hitFlashMs: 0,
    ...overrides,
  };
}

function makeTrenchSpikeEvent(overrides: Partial<TrenchSpikeEvent> = {}): TrenchSpikeEvent {
  return {
    type: 'trench_spike',
    tick: 20,
    x: TURRET_X,
    y: DEFENSE_LINE_Y,
    radiusPx: 120,
    damage: 26,
    hitCount: 5,
    ...overrides,
  };
}

function assertBaselineLayersMatchFormula(
  snap: VoiceSnapshot,
  clampedHits: number,
  expectedOscCount: number,
): number {
  const hitNorm = (clampedHits - 1) / 7;
  const gainScale = 0.8 + hitNorm * 0.24;
  const durScale = 0.88 + hitNorm * 0.22;

  expect(snap.played).toBe(true);
  expect(snap.oscs.length).toBe(expectedOscCount);
  expect(snap.noises.length).toBe(2);

  // Tone 0: triangle LP 162 -> 44 Hz, 0.165*durScale, attack 0.001, gain 0.205*gainScale
  const t0 = snap.oscs[0]!;
  expect(t0.type).toBe('triangle');
  expect(t0.startedAt).toBeCloseTo(1.0, 6);
  const pitch = t0.freqOps[0]!.value / 162;
  expect(pitch).toBeGreaterThanOrEqual(0.95);
  expect(pitch).toBeLessThanOrEqual(1.05);
  expect(t0.freqOps[1]!.value).toBeCloseTo(44 * pitch, 6);
  expect(t0.filter?.type).toBe('lowpass');
  expect(t0.filter?.qOps[0]!.value).toBeCloseTo(1.5, 6);
  expect(t0.filter?.freqOps[0]!.value).toBeCloseTo(520 * pitch, 6);
  expect(t0.filter?.freqOps[1]!.value).toBeCloseTo(150 * pitch, 6);
  expect(getPeakGainFromOps(t0.gainOps)).toBeCloseTo(0.205 * gainScale, 6);
  expect(getDurationFromOps(t0.gainOps)).toBeCloseTo(0.165 * durScale, 6);

  // Tone 1: sawtooth BP (380+hitNorm*70) -> (1180+hitNorm*240), +4ms, 0.082*durScale
  const t1 = snap.oscs[1]!;
  expect(t1.type).toBe('sawtooth');
  expect(t1.startedAt).toBeCloseTo(1.004, 6);
  expect(t1.freqOps[0]!.value).toBeCloseTo((380 + hitNorm * 70) * pitch, 6);
  expect(t1.freqOps[1]!.value).toBeCloseTo((1180 + hitNorm * 240) * pitch, 6);
  expect(t1.filter?.type).toBe('bandpass');
  expect(t1.filter?.qOps[0]!.value).toBeCloseTo(3.2, 6);
  expect(t1.filter?.freqOps[0]!.value).toBeCloseTo((720 + hitNorm * 140) * pitch, 6);
  expect(t1.filter?.freqOps[1]!.value).toBeCloseTo((2150 + hitNorm * 350) * pitch, 6);
  expect(getPeakGainFromOps(t1.gainOps)).toBeCloseTo((0.095 + hitNorm * 0.035) * gainScale, 6);
  expect(getDurationFromOps(t1.gainOps)).toBeCloseTo(0.082 * durScale, 6);

  // Tone 2: square BP (1640+hitNorm*260) -> (1220+hitNorm*160), +24ms, 0.145*durScale
  const t2 = snap.oscs[2]!;
  expect(t2.type).toBe('square');
  expect(t2.startedAt).toBeCloseTo(1.024, 6);
  expect(t2.freqOps[0]!.value).toBeCloseTo((1640 + hitNorm * 260) * pitch, 6);
  expect(t2.freqOps[1]!.value).toBeCloseTo((1220 + hitNorm * 160) * pitch, 6);
  expect(t2.filter?.type).toBe('bandpass');
  expect(t2.filter?.qOps[0]!.value).toBeCloseTo(4.8, 6);
  expect(t2.filter?.freqOps[0]!.value).toBeCloseTo((1920 + hitNorm * 280) * pitch, 6);
  expect(t2.filter?.freqOps[1]!.value).toBeCloseTo((1340 + hitNorm * 180) * pitch, 6);
  expect(getPeakGainFromOps(t2.gainOps)).toBeCloseTo((0.075 + hitNorm * 0.035) * gainScale, 6);
  expect(getDurationFromOps(t2.gainOps)).toBeCloseTo(0.145 * durScale, 6);

  // Noise 0: white BP (2400+hitNorm*450) -> (4100+hitNorm*650), Q=3.4, t=0, 0.095*durScale
  const n0 = snap.noises[0]!;
  expect(n0.color).toBe('white');
  expect(n0.startedAt).toBeCloseTo(1.0, 6);
  expect(n0.filter?.type).toBe('bandpass');
  expect(n0.filter?.qOps[0]!.value).toBeCloseTo(3.4, 6);
  expect(n0.filter?.freqOps[0]!.value).toBeCloseTo((2400 + hitNorm * 450) * pitch, 6);
  expect(n0.filter?.freqOps[1]!.value).toBeCloseTo((4100 + hitNorm * 650) * pitch, 6);
  expect(getPeakGainFromOps(n0.gainOps)).toBeCloseTo(0.125 * gainScale, 6);
  expect(getDurationFromOps(n0.gainOps)).toBeCloseTo(0.095 * durScale, 6);

  // Noise 1: pink LP 1050 -> 210 Hz, Q=1.3, +12ms, 0.175*durScale
  const n1 = snap.noises[1]!;
  expect(n1.color).toBe('pink');
  expect(n1.startedAt).toBeCloseTo(1.012, 6);
  expect(n1.filter?.type).toBe('lowpass');
  expect(n1.filter?.qOps[0]!.value).toBeCloseTo(1.3, 6);
  expect(n1.filter?.freqOps[0]!.value).toBeCloseTo(1050 * pitch, 6);
  expect(n1.filter?.freqOps[1]!.value).toBeCloseTo(210 * pitch, 6);
  expect(getPeakGainFromOps(n1.gainOps)).toBeCloseTo(0.12 * gainScale, 6);
  expect(getDurationFromOps(n1.gainOps)).toBeCloseTo(0.175 * durScale, 6);

  return pitch;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('M5-47 #52 trench_spike large-cluster (hitCount >= 5) steel-spike impale anvil harmonic resonance audio', () => {
  describe('1. Bit-exact SHA-256 baseline locks when hitCount < 5 or non-finite', () => {
    it('keeps hitCount = 1, 2, 3, 4, 4.9, 4.99 strictly 3-osc + 2-noise baseline with exact formula parity & direct === consumeSimEvents SHA-256 parity', async () => {
      for (const hitCount of [1, 2, 3, 4, 4.9, 4.99] as const) {
        const direct = captureIsolated((e) => e.playTrenchSpike(hitCount), 0x547101);
        assertBaselineLayersMatchFormula(direct.snap, hitCount, 3);

        const evRes = captureEventIsolated(
          [makeTrenchSpikeEvent({ x: TURRET_X, hitCount })],
          0x547101,
        );
        expect(evRes.snap.oscs.length, `hitCount=${hitCount} event oscs`).toBe(3);
        expect(evRes.snap.noises.length, `hitCount=${hitCount} event noises`).toBe(2);
        expect(
          await sha256Json(evRes.snap),
          `hitCount=${hitCount} direct === consumeSimEvents SHA-256`,
        ).toBe(await sha256Json(direct.snap));
      }
    });

    it('sanitizes undefined, NaN, +/-Infinity, -10, 0, -0, and non-numeric hitCount to 100% SHA-256 bit-identical playTrenchSpike(1) baseline with zero extra PRNG steps and preserves locked NaN fallback vs <= 0 skip', async () => {
      const ref1 = captureIsolated((e) => e.playTrenchSpike(1), 0x547102);
      assertBaselineLayersMatchFormula(ref1.snap, 1, 3);
      const ref1Sha = await sha256Json(ref1.snap);

      const refChain = createUnlockedHarness({ seed: 0x547102 });
      expect(refChain.engine.playTrenchSpike(1)).toBe(true);
      refChain.ctx.advanceTime(0.2);
      const o0 = refChain.ctx.oscillators.length;
      const b0 = refChain.ctx.bufferSources.length;
      const p0 = refChain.ctx.panners.length;
      const refFollowSha = await sha256Json(
        sliceVoiceSnapshot(refChain.ctx, refChain.engine.playFire('ridgebreaker'), o0, b0, p0),
      );
      refChain.engine.dispose();

      const invalidInputs: ReadonlyArray<{
        readonly label: string;
        readonly hitCount: number | undefined;
        readonly eventSkips: boolean;
      }> = [
        { label: 'undefined', hitCount: undefined, eventSkips: false },
        { label: 'NaN', hitCount: Number.NaN, eventSkips: false },
        { label: '+Infinity', hitCount: Number.POSITIVE_INFINITY, eventSkips: false },
        { label: '-Infinity', hitCount: Number.NEGATIVE_INFINITY, eventSkips: true },
        { label: '-10', hitCount: -10, eventSkips: true },
        { label: '0', hitCount: 0, eventSkips: true },
        { label: '-0', hitCount: -0, eventSkips: true },
        { label: '"6" as number', hitCount: '6' as unknown as number, eventSkips: false },
      ];

      for (const tc of invalidInputs) {
        const direct = captureIsolated((e) => e.playTrenchSpike(tc.hitCount), 0x547102);
        expect(direct.snap.oscs.length, `direct ${tc.label}`).toBe(3);
        expect(direct.snap.noises.length, `direct ${tc.label}`).toBe(2);
        expect(await sha256Json(direct.snap), `direct ${tc.label} SHA-256`).toBe(ref1Sha);

        const evRes = captureEventIsolated(
          [makeTrenchSpikeEvent({ x: TURRET_X, hitCount: tc.hitCount as number })],
          0x547102,
        );
        if (tc.eventSkips) {
          expect(evRes.playedCount, `event ${tc.label} skipped cleanly`).toBe(0);
          expect(evRes.ctx.allVoiceNodes.length, `event ${tc.label} emits 0 nodes`).toBe(0);
        } else {
          expect(evRes.playedCount, `event ${tc.label} plays fallback 1`).toBe(1);
          expect(evRes.snap.oscs.length, `event ${tc.label} oscs`).toBe(3);
          expect(evRes.snap.noises.length, `event ${tc.label} noises`).toBe(2);
          expect(await sha256Json(evRes.snap), `event ${tc.label} SHA-256`).toBe(ref1Sha);
        }

        const chain = createUnlockedHarness({ seed: 0x547102 });
        expect(chain.engine.playTrenchSpike(tc.hitCount)).toBe(true);
        chain.ctx.advanceTime(0.2);
        const oS = chain.ctx.oscillators.length;
        const bS = chain.ctx.bufferSources.length;
        const pS = chain.ctx.panners.length;
        const followSha = await sha256Json(
          sliceVoiceSnapshot(chain.ctx, chain.engine.playFire('ridgebreaker'), oS, bS, pS),
        );
        expect(followSha, `${tc.label} follow-up PRNG parity`).toBe(refFollowSha);
        chain.engine.dispose();
      }
    });
  });

  describe('2. Staggered (+28ms) 4th steel-spike impale anvil harmonic bell (hitCount = 5..8), escalation, truncation, duration invariance, & scratch hygiene', () => {
    it('appends exact +1 staggered (+28ms) triangle bandpass steel-spike impale anvil bell (4 oscs, 2 noises) while keeping Tone 0..2 & Noise 0..1 bit-identical to baseline formula across hitCount = 5..8', async () => {
      for (const hitCount of [5, 6, 7, 8] as const) {
        const hitNorm = (hitCount - 1) / 7;
        const gainScale = 0.8 + hitNorm * 0.24;
        const durScale = 0.88 + hitNorm * 0.22;
        const clusterNorm = (hitCount - 5) / 3;

        const direct = captureIsolated((e) => e.playTrenchSpike(hitCount), 0x547201);
        const pitch = assertBaselineLayersMatchFormula(direct.snap, hitCount, 4);

        const evRes = captureEventIsolated(
          [makeTrenchSpikeEvent({ x: TURRET_X, hitCount })],
          0x547201,
        );
        expect(
          await sha256Json(evRes.snap),
          `hitCount=${hitCount} direct === consumeSimEvents SHA-256`,
        ).toBe(await sha256Json(direct.snap));

        const anvilOsc = direct.snap.oscs[3]!;
        expect(anvilOsc.type).toBe('triangle');
        expect(anvilOsc.startedAt).toBeCloseTo(1.0 + 0.028, 6);
        expect(anvilOsc.startedAt! - direct.snap.oscs[0]!.startedAt!).toBeCloseTo(0.028, 6);
        expect(anvilOsc.freqOps.length).toBe(2);
        expect(anvilOsc.freqOps[0]!.value).toBeCloseTo((2320 + clusterNorm * 360) * pitch, 6);
        expect(anvilOsc.freqOps[1]!.value).toBeCloseTo((1660 + clusterNorm * 260) * pitch, 6);
        expect(anvilOsc.freqOps[1]!.value).toBeLessThan(anvilOsc.freqOps[0]!.value);

        // Distinct upper steel-spike anvil harmonic clearly above Tone 2 (1640..1900 -> 1220..1380 Hz)
        expect(anvilOsc.freqOps[0]!.value).toBeGreaterThan(
          direct.snap.oscs[2]!.freqOps[0]!.value * 1.25,
        );
        expect(anvilOsc.freqOps[1]!.value).toBeGreaterThan(
          direct.snap.oscs[2]!.freqOps[1]!.value * 1.25,
        );

        // Bandpass filter sweeping (2620..3020) -> (1820..2100) * pitch with Q = 5.2..6.1
        expect(anvilOsc.filter).not.toBeNull();
        expect(anvilOsc.filter!.type).toBe('bandpass');
        expect(anvilOsc.filter!.qOps[0]!.value).toBeCloseTo(5.2 + clusterNorm * 0.9, 6);
        expect(anvilOsc.filter!.freqOps.length).toBe(2);
        expect(anvilOsc.filter!.freqOps[0]!.value).toBeCloseTo((2620 + clusterNorm * 400) * pitch, 6);
        expect(anvilOsc.filter!.freqOps[1]!.value).toBeCloseTo((1820 + clusterNorm * 280) * pitch, 6);

        // Clean ADR envelope: 1ms attack, 5ms linear tail to 0, exact gain & duration, <= 0.24 cap
        const gOps = anvilOsc.gainOps!;
        expect(gOps.length).toBe(4);
        expect(gOps[0]!.op).toBe('set');
        expect(gOps[0]!.value).toBe(0);
        expect(gOps[0]!.time).toBeCloseTo(1.028, 6);
        expect(gOps[1]!.op).toBe('lin');
        expect(gOps[1]!.time - gOps[0]!.time).toBeCloseTo(0.001, 6);
        expect(gOps[1]!.value).toBeCloseTo((0.068 + clusterNorm * 0.024) * gainScale, 6);
        expect(gOps[1]!.value).toBeLessThanOrEqual(0.24);
        expect(gOps[2]!.op).toBe('exp');
        expect(gOps[3]!.op).toBe('lin');
        expect(gOps[3]!.value).toBe(0);
        expect(gOps[3]!.time - gOps[2]!.time).toBeCloseTo(0.005, 5);
        expect(getDurationFromOps(gOps)).toBeCloseTo((0.125 + clusterNorm * 0.022) * durScale, 6);
      }
    });

    it('escalates strictly across hitCount 5 < 6 < 7 < 8 (startFreq, endFreq, filterStart, filterEnd, Q, duration, gain), respects truncation boundary 4.99 vs 5.0 & 5.9 tier parity, and plateaus 8 === 9 === 40 === Number.MAX_VALUE', async () => {
      const tiers = [5, 6, 7, 8] as const;
      const snaps = tiers.map(
        (hitCount) => captureIsolated((e) => e.playTrenchSpike(hitCount), 0x547202).snap,
      );

      let prevStartHz = 0;
      let prevEndHz = 0;
      let prevFltStartHz = 0;
      let prevFltEndHz = 0;
      let prevQ = 0;
      let prevDur = 0;
      let prevPeakGain = 0;

      for (let i = 0; i < tiers.length; i += 1) {
        const anvilOsc = snaps[i]!.oscs[3]!;
        const startHz = anvilOsc.freqOps[0]!.value;
        const endHz = anvilOsc.freqOps[1]!.value;
        const fltStartHz = anvilOsc.filter!.freqOps[0]!.value;
        const fltEndHz = anvilOsc.filter!.freqOps[1]!.value;
        const q = anvilOsc.filter!.qOps[0]!.value;
        const dur = getDurationFromOps(anvilOsc.gainOps);
        const peakGain = getPeakGainFromOps(anvilOsc.gainOps);

        expect(startHz).toBeGreaterThan(prevStartHz);
        expect(endHz).toBeGreaterThan(prevEndHz);
        expect(fltStartHz).toBeGreaterThan(prevFltStartHz);
        expect(fltEndHz).toBeGreaterThan(prevFltEndHz);
        expect(q).toBeGreaterThan(prevQ);
        expect(dur).toBeGreaterThan(prevDur);
        expect(peakGain).toBeGreaterThan(prevPeakGain);

        prevStartHz = startHz;
        prevEndHz = endHz;
        prevFltStartHz = fltStartHz;
        prevFltEndHz = fltEndHz;
        prevQ = q;
        prevDur = dur;
        prevPeakGain = peakGain;
      }

      // Truncation boundary: 4.99 -> 3 oscs (baseline), 5.0 -> 4 oscs (cluster tier 5)
      const belowBoundary = captureIsolated((e) => e.playTrenchSpike(4.99), 0x547202).snap;
      expect(belowBoundary.oscs.length).toBe(3);
      expect(snaps[0]!.oscs.length).toBe(4);

      // Fractional 5.9 truncates clusterHits -> 5 (identical clusterNorm=0 freq/filter/Q as 5),
      // while hitNorm smoothly scales durScale & gainScale between 5 and 6
      const frac59 = captureIsolated((e) => e.playTrenchSpike(5.9), 0x547202).snap;
      expect(frac59.oscs.length).toBe(4);
      expect(frac59.oscs[3]!.freqOps[0]!.value).toBeCloseTo(snaps[0]!.oscs[3]!.freqOps[0]!.value, 9);
      expect(frac59.oscs[3]!.freqOps[1]!.value).toBeCloseTo(snaps[0]!.oscs[3]!.freqOps[1]!.value, 9);
      expect(frac59.oscs[3]!.filter!.freqOps[0]!.value).toBeCloseTo(
        snaps[0]!.oscs[3]!.filter!.freqOps[0]!.value,
        9,
      );
      expect(frac59.oscs[3]!.filter!.freqOps[1]!.value).toBeCloseTo(
        snaps[0]!.oscs[3]!.filter!.freqOps[1]!.value,
        9,
      );
      expect(frac59.oscs[3]!.filter!.qOps[0]!.value).toBeCloseTo(
        snaps[0]!.oscs[3]!.filter!.qOps[0]!.value,
        9,
      );
      expect(getDurationFromOps(frac59.oscs[3]!.gainOps)).toBeGreaterThan(
        getDurationFromOps(snaps[0]!.oscs[3]!.gainOps),
      );
      expect(getPeakGainFromOps(frac59.oscs[3]!.gainOps)).toBeGreaterThan(
        getPeakGainFromOps(snaps[0]!.oscs[3]!.gainOps),
      );

      // Exact saturation plateau: 8 === 9 === 40 === Number.MAX_VALUE
      const tier8Sha = await sha256Json(snaps[3]!);
      for (const highHits of [9, 40, 999, Number.MAX_VALUE]) {
        const highSnap = captureIsolated((e) => e.playTrenchSpike(highHits), 0x547202).snap;
        expect(highSnap.oscs.length, `hits=${highHits}`).toBe(4);
        expect(await sha256Json(highSnap), `plateau hits=${highHits}`).toBe(tier8Sha);
      }
    });

    it('guarantees ZERO duration overshoot past baseline Noise 1 (0.012 + 0.175 * durScale) and total duration <= 0.42s across ALL hitCount = 5..8', () => {
      for (const hitCount of [5, 5.5, 6, 7, 7.99, 8] as const) {
        const hitNorm = (hitCount - 1) / 7;
        const durScale = 0.88 + hitNorm * 0.22;
        const expectedNoise1End = 1.0 + 0.012 + 0.175 * durScale;

        const snap = captureIsolated((e) => e.playTrenchSpike(hitCount), 0x547203).snap;
        const noise1 = snap.noises[1]!;
        const anvilOsc = snap.oscs[3]!;

        const noise1EnvEnd = noise1.gainOps![noise1.gainOps!.length - 1]!.time;
        const anvilEnvEnd = anvilOsc.gainOps![anvilOsc.gainOps!.length - 1]!.time;

        expect(noise1EnvEnd).toBeCloseTo(expectedNoise1End, 6);
        // Worst-case hitCount=8: Tone 3 ends at 0.028 + 0.147*1.1 = 0.1897s vs Noise 1 0.2045s (14.8ms margin!)
        expect(
          noise1EnvEnd - anvilEnvEnd,
          `hitCount=${hitCount}: Tone 3 envelope ends strictly before Noise 1`,
        ).toBeGreaterThanOrEqual(0.0148 - 1e-6);
        expect(
          noise1.stoppedAt! - anvilOsc.stoppedAt!,
          `hitCount=${hitCount}: Tone 3 stop strictly before Noise 1 stop`,
        ).toBeGreaterThanOrEqual(0.0148 - 1e-6);

        const env = measureEnvelopePeak(snap, 1.0);
        expect(env.totalDurationSec, `hitCount=${hitCount} total duration <= 0.42s`).toBeLessThanOrEqual(
          0.42,
        );
        expect(env.totalDurationSec).toBeCloseTo(0.012 + 0.175 * durScale, 6);
      }
    });

    it('consumes ZERO extra PRNG steps vs baseline, overwrites dirty scratch slot 3 cleanly, and leaks ZERO stale scratch into subsequent 3-tone & 4-tone voices', async () => {
      const runSeq = async (firstHits: number) => {
        const h = createUnlockedHarness({ seed: 0x547204 });
        const internal = h.engine as unknown as {
          rngState: number;
          s: {
            a: Array<{ sustainSec?: number }>;
            b: Array<{ midHz?: number; midRatio?: number }>;
          };
        };
        // Pre-dirty toneScratchPool[3] & toneFilterScratchPool[3]
        internal.s.a[3]!.sustainSec = 0.05;
        internal.s.b[3]!.midHz = 3100;
        internal.s.b[3]!.midRatio = 0.42;

        const rngBefore = internal.rngState;
        expect(h.engine.playTrenchSpike(firstHits)).toBe(true);
        const rngAfter = internal.rngState;
        expect(rngAfter).not.toBe(rngBefore);

        const firstSnap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        if (firstHits >= 5) {
          expect(firstSnap.oscs.length).toBe(4);
          // 4 gain ops proves sustainSec was reset to 0 (sustain > 0 would produce 5 ops)
          expect(firstSnap.oscs[3]!.gainOps!.length).toBe(4);
          // 2 filter freq ops proves midHz/midRatio were cleared (midHz would produce 3 ops)
          expect(firstSnap.oscs[3]!.filter!.freqOps.length).toBe(2);
          expect(firstSnap.oscs[3]!.filter!.type).toBe('bandpass');
        }

        // Subsequent 3-tone trench spike (hitCount=2) must NOT leak slot 3
        h.ctx.advanceTime(0.2);
        const o1 = h.ctx.oscillators.length;
        const b1 = h.ctx.bufferSources.length;
        const p1 = h.ctx.panners.length;
        const followSpike = sliceVoiceSnapshot(
          h.ctx,
          h.engine.playTrenchSpike(2),
          o1,
          b1,
          p1,
        );

        // Subsequent 4-tone voice using unfiltered slot 3 (playBossInterruptStagger)
        h.ctx.advanceTime(0.2);
        const o2 = h.ctx.oscillators.length;
        const b2 = h.ctx.bufferSources.length;
        const p2 = h.ctx.panners.length;
        const followStagger = sliceVoiceSnapshot(
          h.ctx,
          h.engine.playBossInterruptStagger(),
          o2,
          b2,
          p2,
        );

        h.engine.dispose();
        return {
          rngAfter,
          followSpikeOscs: followSpike.oscs.length,
          followSpikeSha: await sha256Json(followSpike),
          followStaggerSlot3Filtered: followStagger.oscs[3]!.filter !== null,
          followStaggerSha: await sha256Json(followStagger),
        };
      };

      const baseSeq = await runSeq(3);
      expect(baseSeq.followSpikeOscs).toBe(3);
      expect(baseSeq.followStaggerSlot3Filtered).toBe(false);

      for (const hits of [1, 4, 5, 6, 7, 8, 40]) {
        const seq = await runSeq(hits);
        expect(seq.rngAfter, `hits=${hits}: identical rngState after call`).toBe(baseSeq.rngAfter);
        expect(seq.followSpikeOscs, `hits=${hits}: follow-up spike stays 3 oscs`).toBe(3);
        expect(seq.followSpikeSha, `hits=${hits}: follow-up spike SHA-256`).toBe(
          baseSeq.followSpikeSha,
        );
        expect(seq.followStaggerSlot3Filtered, `hits=${hits}: slot 3 filter never leaks`).toBe(
          false,
        );
        expect(seq.followStaggerSha, `hits=${hits}: follow-up stagger SHA-256`).toBe(
          baseSeq.followStaggerSha,
        );
      }
    });
  });

  describe('3. Offline RBJ-biquad PCM headroom (< 0.85), envelope ceiling (< 0.85 & < BossDeath), steel-anvil band lift (3 < 4 < 5 < 6 < 8), & Nyquist safety', () => {
    it('keeps both offline RBJ-biquad PCM peak AND measureEnvelopePeak strictly < 0.85 and < BossDeath with 0 NaN/Inf across hitCount = 1..8 and lifts upper steel-anvil band power monotonically (3 < 4 < 5 < 6 < 8)', () => {
      const seed = 0x547301;
      const bossDeathSnap = captureIsolated((e) => e.playBossDeathExplosion(), seed).snap;
      const bossDeathEnv = measureEnvelopePeak(bossDeathSnap, 1.0);
      const bandPowers: Record<number, number> = {};

      for (const hitCount of [1, 2, 3, 4, 5, 6, 7, 8] as const) {
        const h = createUnlockedHarness({ seed });
        const played = h.engine.playTrenchSpike(hitCount);
        const snap = sliceVoiceSnapshot(h.ctx, played, 0, 0, 0);
        const env = measureEnvelopePeak(snap, 1.0);
        expect(env.peak, `hitCount=${hitCount} envelope peak audible`).toBeGreaterThan(0.18);
        expect(env.peak, `hitCount=${hitCount} envelope peak < 0.85`).toBeLessThan(0.85);
        expect(env.peak, `hitCount=${hitCount} envelope peak < BossDeath`).toBeLessThan(
          bossDeathEnv.peak,
        );
        expect(env.totalDurationSec, `hitCount=${hitCount} duration <= 0.42s`).toBeLessThanOrEqual(
          0.42,
        );

        const pcm = renderVoiceOffline(h.ctx, 1.0, 1850, 3050);
        h.engine.dispose();
        expect(pcm.hasNonFinite, `hitCount=${hitCount} 0 NaN/Inf`).toBe(false);
        expect(pcm.peakAbs, `hitCount=${hitCount} PCM peak audible`).toBeGreaterThan(0.08);
        expect(pcm.peakAbs, `hitCount=${hitCount} PCM peak < 0.85`).toBeLessThan(0.85);
        bandPowers[hitCount] = pcm.anvilBandPower;
      }

      // Unmistakable monotonic steel-anvil bell band lift: 3 < 4 < 5 < 6 < 8
      expect(bandPowers[4]!).toBeGreaterThan(bandPowers[3]!);
      expect(bandPowers[5]!).toBeGreaterThan(bandPowers[4]!);
      expect(bandPowers[6]!).toBeGreaterThan(bandPowers[5]!);
      expect(bandPowers[8]!).toBeGreaterThan(bandPowers[6]!);
      // Distinct cluster jump from 4 -> 5
      expect(bandPowers[5]!).toBeGreaterThan(bandPowers[4]! * 1.35);
    });

    it('stays safely clamped under low sampleRates (8000, 4000, 2000, 1000 Hz) at hitCount=8 with 0 AudioParam violations, clean PCM, and 100% node disconnect', () => {
      for (const sr of [8000, 4000, 2000, 1000] as const) {
        const nyquistCeiling = sr * 0.45 + 1e-3;
        const h = createUnlockedHarness({ seed: 0x547302 + sr, sampleRate: sr });
        expect(h.engine.playTrenchSpike(8)).toBe(true);
        expect(h.ctx.oscillators.length).toBe(4);
        expect(h.ctx.bufferSources.length).toBe(2);

        for (const osc of h.ctx.oscillators) {
          for (const op of osc.frequency.ops) {
            expect(Number.isFinite(op.value)).toBe(true);
            expect(op.value).toBeGreaterThanOrEqual(20);
            expect(op.value).toBeLessThanOrEqual(nyquistCeiling);
          }
        }
        for (const flt of h.ctx.filters) {
          for (const op of flt.frequency.ops) {
            expect(Number.isFinite(op.value)).toBe(true);
            expect(op.value).toBeGreaterThanOrEqual(20);
            expect(op.value).toBeLessThanOrEqual(nyquistCeiling);
          }
        }

        if (sr === 8000) {
          const anvilOsc = h.ctx.oscillators[3]!;
          for (const op of anvilOsc.frequency.ops) {
            expect(op.value).toBeLessThanOrEqual(2680 * 1.05 + 1e-6);
            expect(op.value).toBeLessThan(3600);
          }
          const anvilFlt = getConnectedFilter(anvilOsc);
          expect(anvilFlt).not.toBeNull();
          for (const op of anvilFlt!.frequency.ops) {
            expect(op.value).toBeLessThanOrEqual(3020 * 1.05 + 1e-6);
            expect(op.value).toBeLessThan(3600);
          }
          const pcm = renderVoiceOffline(h.ctx, 1.0);
          expect(pcm.hasNonFinite).toBe(false);
          expect(pcm.peakAbs).toBeLessThan(0.85);
        }

        h.ctx.triggerAllEnded();
        expect(h.engine.getTelemetry().activeVoices).toBe(0);
        for (const node of h.ctx.allVoiceNodes) {
          expect(node.disconnectCount).toBeGreaterThanOrEqual(1);
        }
        h.engine.dispose();
      }
    });
  });

  describe('4. Throttle-first, fail-closed guards, spatial pan, P3 priority, voice cap, & dispose() zero leaks', () => {
    it('enforces throttle-first (TRENCH_SPIKE_THROTTLE_MS = 115ms): 0 nodes & 0 PRNG advance while throttled, resumes bit-identically at >= 115ms', async () => {
      expect(TRENCH_SPIKE_THROTTLE_MS).toBe(115);

      const spammed = createUnlockedHarness({ seed: 0x547401 });
      const clean = createUnlockedHarness({ seed: 0x547401 });

      expect(spammed.engine.playTrenchSpike(6)).toBe(true);
      expect(clean.engine.playTrenchSpike(6)).toBe(true);

      const nodesAfterFirst = spammed.ctx.allVoiceNodes.length;
      const throttledBefore = spammed.engine.getTelemetry().throttledCount;

      for (const dtSec of [0, 0.03, 0.05]) {
        spammed.ctx.advanceTime(dtSec);
        expect(spammed.engine.playTrenchSpike(8)).toBe(false);
      }
      expect(spammed.ctx.allVoiceNodes.length).toBe(nodesAfterFirst);
      expect(spammed.engine.getTelemetry().throttledCount).toBe(throttledBefore + 3);

      const resumeTime = 1.0 + TRENCH_SPIKE_THROTTLE_MS / 1000 + 0.005;
      spammed.ctx.currentTime = resumeTime;
      clean.ctx.currentTime = resumeTime;

      const oS = spammed.ctx.oscillators.length;
      const bS = spammed.ctx.bufferSources.length;
      const pS = spammed.ctx.panners.length;
      const oC = clean.ctx.oscillators.length;
      const bC = clean.ctx.bufferSources.length;
      const pC = clean.ctx.panners.length;

      expect(spammed.engine.playTrenchSpike(7)).toBe(true);
      expect(clean.engine.playTrenchSpike(7)).toBe(true);

      const snapS = sliceVoiceSnapshot(spammed.ctx, true, oS, bS, pS);
      const snapC = sliceVoiceSnapshot(clean.ctx, true, oC, bC, pC);
      expect(snapS.oscs.length).toBe(4);
      expect(snapS.noises.length).toBe(2);
      expect(await sha256Json(snapS)).toBe(await sha256Json(snapC));

      spammed.engine.dispose();
      clean.engine.dispose();
    });

    it('fails closed with 0 nodes when headless, locked, muted, masterVolume=0, suspended/closed, or disposed, pans spatially via consumeSimEvents, and disconnects 100% of nodes on dispose()', () => {
      const headless = new ProceduralSoundEngine();
      expect(headless.playTrenchSpike(8)).toBe(false);
      expect(() =>
        headless.consumeSimEvents([makeTrenchSpikeEvent({ hitCount: 8 })]),
      ).not.toThrow();
      headless.dispose();

      const ctx = new MockAudioContext(44100);
      const engine = new ProceduralSoundEngine({ contextFactory: () => ctx, seed: 0x547402 });

      // Locked
      expect(engine.playTrenchSpike(8)).toBe(false);
      expect(ctx.allVoiceNodes.length).toBe(0);

      // Muted
      engine.unlock();
      ctx.markGraphInitialized();
      engine.setMuted(true);
      expect(engine.playTrenchSpike(8)).toBe(false);
      expect(ctx.allVoiceNodes.length).toBe(0);

      // masterVolume === 0
      engine.setMuted(false);
      engine.setMasterVolume(0);
      expect(engine.playTrenchSpike(8)).toBe(false);
      expect(ctx.allVoiceNodes.length).toBe(0);

      // Suspended / closed
      engine.setMasterVolume(1);
      ctx.state = 'suspended';
      expect(engine.playTrenchSpike(8)).toBe(false);
      ctx.state = 'closed';
      expect(engine.playTrenchSpike(8)).toBe(false);
      expect(ctx.allVoiceNodes.length).toBe(0);

      // Running + spatial pan right
      ctx.state = 'running';
      engine.consumeSimEvents([makeTrenchSpikeEvent({ x: 430, hitCount: 8 })]);
      expect(ctx.oscillators.length).toBe(4);
      expect(ctx.bufferSources.length).toBe(2);
      expect(ctx.panners.length).toBe(1);
      expect(ctx.panners[0]!.pan.value).toBeCloseTo(computeSpatialPan(430), 6);
      expect(ctx.panners[0]!.pan.value).toBeGreaterThan(0);
      expect(engine.getTelemetry().activeVoices).toBe(1);

      // Spatial pan left after throttle expires
      ctx.advanceTime(0.15);
      engine.consumeSimEvents([makeTrenchSpikeEvent({ x: 95, hitCount: 5 })]);
      expect(ctx.panners.length).toBe(2);
      expect(ctx.panners[1]!.pan.value).toBeCloseTo(computeSpatialPan(95), 6);
      expect(ctx.panners[1]!.pan.value).toBeLessThan(0);

      // dispose() stops & disconnects 100% of nodes idempotently
      engine.dispose();
      expect(engine.getTelemetry().activeVoices).toBe(0);
      for (const node of ctx.allVoiceNodes) {
        expect(node.disconnectCount).toBeGreaterThanOrEqual(1);
      }
      const afterDispose = ctx.allVoiceNodes.length;
      expect(engine.playTrenchSpike(8)).toBe(false);
      expect(ctx.allVoiceNodes.length).toBe(afterDispose);
      expect(() => engine.dispose()).not.toThrow();
    });

    it('preserves P3 voice priority & singleVoice semantics under cluster resonance and stays within MAX_VOICES during sustained spike storms', () => {
      // Cluster (hitCount=8) is P3: preempts P2 playFire
      const p2 = createUnlockedHarness({ maxVoices: 1, seed: 0x547403 });
      expect(p2.engine.playFire('ridgebreaker')).toBe(true); // P2 holds sole slot
      expect(p2.engine.playTrenchSpike(8)).toBe(true); // P3 preempts P2
      expect(p2.engine.getTelemetry().playedCount).toBe(2);
      expect(p2.ctx.oscillators.slice(-4).length).toBe(4);
      p2.engine.dispose();

      // Cluster (hitCount=8) is P3: does NOT preempt equal P3 playOverheat(true)
      const p3 = createUnlockedHarness({ maxVoices: 1, seed: 0x547404 });
      expect(p3.engine.playOverheat(true)).toBe(true); // P3 holds sole slot
      const playedP3Before = p3.engine.getTelemetry().playedCount;
      expect(p3.engine.playTrenchSpike(8)).toBe(false);
      expect(p3.engine.getTelemetry().playedCount).toBe(playedP3Before);
      p3.engine.dispose();

      // Cluster (hitCount=8) is P3: does NOT preempt P4 playBossSpawn
      const p4 = createUnlockedHarness({ maxVoices: 1, seed: 0x547405 });
      expect(p4.engine.playBossSpawn('tidebringer-veilcaster')).toBe(true); // P4
      const playedP4Before = p4.engine.getTelemetry().playedCount;
      expect(p4.engine.playTrenchSpike(8)).toBe(false);
      expect(p4.engine.getTelemetry().playedCount).toBe(playedP4Before);
      p4.engine.dispose();

      // Sustained storm within MAX_VOICES with 100% node disconnect
      const h = createUnlockedHarness({ seed: 0x547406 });
      for (let i = 0; i < 40; i += 1) {
        h.ctx.advanceTime(0.125);
        h.engine.consumeSimEvents([
          makeTrenchSpikeEvent({
            x: 80 + (i % 5) * 90,
            hitCount: 5 + (i % 4),
          }),
        ]);
        expect(h.engine.getTelemetry().activeVoices).toBeLessThanOrEqual(MAX_VOICES);
      }
      h.ctx.triggerAllEnded();
      expect(h.engine.getTelemetry().activeVoices).toBe(0);
      for (const node of h.ctx.allVoiceNodes) {
        expect(node.disconnectCount).toBeGreaterThanOrEqual(1);
      }
      h.engine.dispose();
    });
  });

  describe('5. consumeSimEvents batch coalescing parity, 6-permutation order-independence, & skip/fallback contracts', () => {
    it('is 100% order-independent across all 6 permutations of [A(h=2, x=110), B(h=5, x=450), C(h=8, x=NaN)], pans to x=450, matches direct playTrenchSpike(8) bit-for-bit, skips hitCount <= 0 cleanly, and keeps single NaN fallback 1', async () => {
      const eA = makeTrenchSpikeEvent({ x: 110, hitCount: 2 });
      const eB = makeTrenchSpikeEvent({ x: 450, hitCount: 5 });
      const eC = makeTrenchSpikeEvent({ x: Number.NaN, hitCount: 8 });

      const directRef = captureIsolated((e) => e.playTrenchSpike(8), 0x547501).snap;
      const expectedRefSnap = captureEventIsolated(
        [makeTrenchSpikeEvent({ x: 450, hitCount: 8 })],
        0x547501,
      ).snap;
      const expectedRefSha = await sha256Json(expectedRefSnap);
      const expectedDirectOscNoiseSha = await sha256Json({
        oscs: directRef.oscs,
        noises: directRef.noises,
      });

      const perms = all6Perms(eA, eB, eC);
      for (let p = 0; p < perms.length; p += 1) {
        const h = createUnlockedHarness({ seed: 0x547501 });
        const spy = vi.spyOn(h.engine, 'playTrenchSpike');
        h.engine.consumeSimEvents(perms[p]!);
        const snap = sliceVoiceSnapshot(h.ctx, h.ctx.oscillators.length > 0, 0, 0, 0);
        const tel = h.engine.getTelemetry();
        h.engine.dispose();

        expect(spy, `perm=${p}: exact 1-arg playTrenchSpike(8)`).toHaveBeenCalledTimes(1);
        expect(spy, `perm=${p}: coalesced max hitCount=8`).toHaveBeenCalledWith(8);
        expect(snap.oscs.length, `perm=${p}: 4 oscs at hitCount=8`).toBe(4);
        expect(snap.noises.length, `perm=${p}: 2 noises`).toBe(2);
        expect(tel.playedCount, `perm=${p}: 1 played`).toBe(1);
        expect(tel.throttledCount, `perm=${p}: 0 throttled`).toBe(0);
        expect(snap.pans.length, `perm=${p}: 1 panner`).toBe(1);
        expect(snap.pans[0]!, `perm=${p}: ranked finite x=450 wins`).toBeCloseTo(
          computeSpatialPan(450),
          6,
        );
        expect(await sha256Json(snap), `perm=${p}: bit-identical SHA-256`).toBe(expectedRefSha);
        expect(
          await sha256Json({ oscs: snap.oscs, noises: snap.noises }),
          `perm=${p}: direct playTrenchSpike(8) === batched osc/noise parity`,
        ).toBe(expectedDirectOscNoiseSha);
      }

      // Single x=NaN stays centered (0 panners, no throw) with 4-osc cluster resonance active
      const singleNaN = captureEventIsolated(
        [makeTrenchSpikeEvent({ x: Number.NaN, hitCount: 8 })],
        0x547501,
      );
      expect(singleNaN.snap.oscs.length).toBe(4);
      expect(singleNaN.snap.noises.length).toBe(2);
      expect(singleNaN.snap.pans.length).toBe(0);
      expect(await sha256Json(singleNaN.snap)).toBe(await sha256Json(directRef));

      // hitCount <= 0 batch skipped cleanly (0 played, 0 nodes)
      const zeroNegBatch = captureEventIsolated(
        [
          makeTrenchSpikeEvent({ x: 110, hitCount: 0 }),
          makeTrenchSpikeEvent({ x: 450, hitCount: -3 }),
          makeTrenchSpikeEvent({ x: 270, hitCount: Number.NEGATIVE_INFINITY }),
        ],
        0x547502,
      );
      expect(zeroNegBatch.playedCount).toBe(0);
      expect(zeroNegBatch.ctx.allVoiceNodes.length).toBe(0);

      // Single hitCount: NaN plays fallback 1 (3 oscs, bit-identical to playTrenchSpike(1))
      const ref1Sha = await sha256Json(captureIsolated((e) => e.playTrenchSpike(1), 0x547502).snap);
      const nanSingle = captureEventIsolated(
        [makeTrenchSpikeEvent({ x: TURRET_X, hitCount: Number.NaN })],
        0x547502,
      );
      expect(nanSingle.playedCount).toBe(1);
      expect(nanSingle.snap.oscs.length).toBe(3);
      expect(await sha256Json(nanSingle.snap)).toBe(ref1Sha);

      // Mixed non-finite or <= 0 hitCount coalesces cleanly to finite cluster hitCount=6
      const ref6Sha = await sha256Json(captureIsolated((e) => e.playTrenchSpike(6), 0x547502).snap);
      for (const batch of [
        [
          makeTrenchSpikeEvent({ x: TURRET_X, hitCount: Number.NaN }),
          makeTrenchSpikeEvent({ x: TURRET_X, hitCount: 6 }),
        ],
        [
          makeTrenchSpikeEvent({ x: TURRET_X, hitCount: 6 }),
          makeTrenchSpikeEvent({ x: TURRET_X, hitCount: Number.NEGATIVE_INFINITY }),
        ],
        [
          makeTrenchSpikeEvent({ x: TURRET_X, hitCount: Number.POSITIVE_INFINITY }),
          makeTrenchSpikeEvent({ x: TURRET_X, hitCount: 6 }),
        ],
        [
          makeTrenchSpikeEvent({ x: TURRET_X, hitCount: 0 }),
          makeTrenchSpikeEvent({ x: TURRET_X, hitCount: 6 }),
        ],
      ]) {
        const res = captureEventIsolated(batch, 0x547502);
        expect(res.snap.oscs.length).toBe(4);
        expect(await sha256Json(res.snap)).toBe(ref6Sha);
      }
    });

    it('produces pairwise distinct acoustic SHA-256 signatures across hitCount = 1..8, stays distinct from sibling cues, and preserves threshold gating in multi-event batches', async () => {
      const seed = 0x547503;
      const digests = new Set<string>();
      for (const hitCount of [1, 2, 3, 4, 5, 6, 7, 8] as const) {
        const snap = captureIsolated((e) => e.playTrenchSpike(hitCount), seed).snap;
        const digest = await sha256Json(snap);
        expect(digests.has(digest), `hitCount=${hitCount} unique digest`).toBe(false);
        digests.add(digest);
      }
      expect(digests.size).toBe(8);

      // Distinct from sibling heavy cluster cues
      const spike8Sha = await sha256Json(captureIsolated((e) => e.playTrenchSpike(8), seed).snap);
      const crater8Sha = await sha256Json(captureIsolated((e) => e.playResonanceCrater(8), seed).snap);
      const slamSha = await sha256Json(captureIsolated((e) => e.playBulwarkSlam(140), seed).snap);
      expect(spike8Sha).not.toBe(crater8Sha);
      expect(spike8Sha).not.toBe(slamSha);

      // Multi-event batch strictly below threshold (< 5) stays 3-osc baseline
      const belowBatch = captureEventIsolated(
        [
          makeTrenchSpikeEvent({ x: 140, hitCount: 2 }),
          makeTrenchSpikeEvent({ x: 400, hitCount: 4 }),
          makeTrenchSpikeEvent({ x: 260, hitCount: 3 }),
        ],
        seed,
      );
      expect(belowBatch.snap.oscs.length).toBe(3);
      expect(belowBatch.snap.noises.length).toBe(2);
      expect(belowBatch.snap.pans[0]!).toBeCloseTo(computeSpatialPan(400), 6);

      // Adding one cluster hitCount=5 event upgrades the coalesced batch to 4 oscs
      const crossBatch = captureEventIsolated(
        [
          makeTrenchSpikeEvent({ x: 140, hitCount: 2 }),
          makeTrenchSpikeEvent({ x: 400, hitCount: 4 }),
          makeTrenchSpikeEvent({ x: 200, hitCount: 5 }),
        ],
        seed,
      );
      expect(crossBatch.snap.oscs.length).toBe(4);
      expect(crossBatch.snap.noises.length).toBe(2);
      expect(crossBatch.snap.pans[0]!).toBeCloseTo(computeSpatialPan(200), 6);
    });
  });

  describe('6. Real stepSim + #52 survival-trench-baffle E2E (5+ enemy cluster vs 2-enemy baseline)', () => {
    it('emits 4-osc steel-spike impale anvil resonance on real stepSim 5-enemy cluster vs 3-osc baseline on 2-enemy hit', () => {
      const runRealSimTrenchSpike = (
        targetOffsets: ReadonlyArray<readonly [number, number]>,
      ) => {
        const state = createSimState(54760, {
          turretSpec: {
            ...DEFAULT_TURRET_SPEC,
            damage: 10,
            fireRate: 6,
            coolRate: 120,
          },
          maxHp: 5000,
          enableUpgrades: false,
          upgradeCards: ALL_UPGRADE_CARDS,
          tideProvider: makeEmptyTideProvider(),
        });
        keepCombatOpen(state);
        state.tide = 3;
        expect(applyUpgradeCard(state, 'survival-trench-baffle', ALL_UPGRADE_CARDS)).toBe(true);

        const attackerX = 160;
        // Melee breacher immediately crosses DEFENSE_LINE_Y on step 1 -> triggers #52 trench_spike
        state.ashers.push(
          makeTestAsher({
            id: 901,
            x: attackerX,
            y: DEFENSE_LINE_Y - 1,
            speed: 120,
            vy: 120,
            contactDamage: 100,
          }),
        );
        for (let i = 0; i < targetOffsets.length; i += 1) {
          const [dx, dy] = targetOffsets[i]!;
          state.ashers.push(
            makeTestAsher({
              id: 902 + i,
              x: attackerX + dx,
              y: DEFENSE_LINE_Y + dy,
              hp: 2000,
              maxHp: 2000,
              speed: 0,
              vy: 0,
            }),
          );
        }

        const { ctx, engine } = createUnlockedHarness({ seed: 0x547601 });
        const origPlaySpike = engine.playTrenchSpike.bind(engine);
        const captured: { snap: VoiceSnapshot | null; callCount: number; hitCountArg?: number } = {
          snap: null,
          callCount: 0,
        };

        vi.spyOn(engine, 'playTrenchSpike').mockImplementation((hitCount?: number) => {
          const oStart = ctx.oscillators.length;
          const bStart = ctx.bufferSources.length;
          const pStart = ctx.panners.length;
          const played = origPlaySpike(hitCount);
          captured.callCount += 1;
          captured.hitCountArg = hitCount;
          captured.snap = sliceVoiceSnapshot(ctx, played, oStart, bStart, pStart);
          return played;
        });

        let spikeEv: TrenchSpikeEvent | undefined;
        for (let step = 0; step < 10; step += 1) {
          ctx.advanceTime(FIXED_DT_MS / 1000);
          const evs = stepSim(state, {
            aimX: TURRET_X,
            aimY: 300,
            holdFire: false,
            throttleTier: 1,
          });
          engine.consumeSimEvents(evs);
          const found = evs.find((e): e is TrenchSpikeEvent => e.type === 'trench_spike');
          if (found) {
            spikeEv = found;
            break;
          }
        }

        engine.dispose();
        return { spikeEv, captured };
      };

      // A. 5-enemy cluster inside 120px upward semicircle -> 4 oscs + 2 noises (+28ms triangle bandpass anvil bell)
      const cluster5 = runRealSimTrenchSpike([
        [-45, -24],
        [-20, -52],
        [0, -34],
        [25, -52],
        [48, -24],
      ]);
      expect(cluster5.spikeEv, 'real stepSim 5-enemy cluster emits trench_spike').toBeDefined();
      expect(cluster5.spikeEv!.hitCount).toBe(5);
      expect(cluster5.captured.callCount).toBe(1);
      expect(cluster5.captured.hitCountArg).toBe(5);
      expect(cluster5.captured.snap!.played).toBe(true);
      expect(cluster5.captured.snap!.oscs.length).toBe(4);
      expect(cluster5.captured.snap!.noises.length).toBe(2);
      expect(cluster5.captured.snap!.oscs[3]!.type).toBe('triangle');
      expect(cluster5.captured.snap!.oscs[3]!.filter?.type).toBe('bandpass');
      expect(
        cluster5.captured.snap!.oscs[3]!.startedAt! - cluster5.captured.snap!.oscs[0]!.startedAt!,
      ).toBeCloseTo(0.028, 6);
      expect(cluster5.captured.snap!.pans[0]!).toBeCloseTo(
        computeSpatialPan(cluster5.spikeEv!.x),
        6,
      );

      // B. 2-enemy hit inside 120px upward semicircle -> 3 oscs + 2 noises baseline
      const pair2 = runRealSimTrenchSpike([
        [-30, -28],
        [30, -28],
      ]);
      expect(pair2.spikeEv, 'real stepSim 2-enemy hit emits trench_spike').toBeDefined();
      expect(pair2.spikeEv!.hitCount).toBe(2);
      expect(pair2.captured.callCount).toBe(1);
      expect(pair2.captured.hitCountArg).toBe(2);
      expect(pair2.captured.snap!.played).toBe(true);
      expect(pair2.captured.snap!.oscs.length).toBe(3);
      expect(pair2.captured.snap!.noises.length).toBe(2);
      expect(pair2.captured.snap!.pans[0]!).toBeCloseTo(
        computeSpatialPan(pair2.spikeEv!.x),
        6,
      );
    });
  });

  describe('7. Static signature lock, zero-GC pooling, & terminology hygiene on src/audio/soundEngine.ts', () => {
    it('locks exact 1-arg playTrenchSpike signature, zero-GC scratch pooling, unchanged coalesceSlot routing, and zero forbidden terminology', () => {
      const soundSrc = readFileSync(resolve(process.cwd(), 'src/audio/soundEngine.ts'), 'utf8');

      // Exact 1-arg signature preserved
      expect(soundSrc).toContain('\n  playTrenchSpike(hitCount?: number): boolean {');

      const spikeBody = extractMethodBody(soundSrc, 'playTrenchSpike(');
      expect(spikeBody).toContain('Math.trunc(clampedHits)');
      expect(spikeBody).toContain('s.t[4]');
      expect(spikeBody).toContain('s.t[3]');
      expect(spikeBody).toContain('s.n[2]');
      expect(spikeBody).toMatch(/putFilteredTone\(\s*s,\s*3,/);

      // Zero extra PRNG steps (exact 1 call to this.p(), zero calls to nextPitchFactor/nextRandom)
      const pitchCalls = spikeBody.match(/this\.p\(\)/g) ?? [];
      expect(pitchCalls.length).toBe(1);
      expect(spikeBody).not.toContain('nextPitchFactor');
      expect(spikeBody).not.toContain('nextRandom');

      // Zero-GC discipline
      expect(spikeBody).not.toMatch(/this\.renderVoice\s*\(\s*\[/);
      expect(spikeBody).not.toMatch(/this\.renderVoice\s*\([^)]*,\s*\[/);
      expect(spikeBody).not.toMatch(/\.push\s*\(\s*\{/);
      expect(spikeBody).not.toMatch(/\bfilter\s*:\s*\{/);
      expect(spikeBody).not.toMatch(/=>/);
      expect(spikeBody).not.toMatch(/\bfunction\b/);
      expect(spikeBody).not.toContain('`');
      expect(spikeBody).not.toMatch(/\bany\b/);
      expect(spikeBody).not.toMatch(/\bfor\s*\([^)]*\bof\b/);
      expect(spikeBody).not.toMatch(/new\s+(?:Array|Set|Map|Object)\b/);

      // Unchanged consumeSimEvents routing
      const consumeBody = extractMethodBody(soundSrc, 'consumeSimEvents(');
      expect(consumeBody).toContain("case 'trench_spike':");
      expect(consumeBody).toContain('event.hitCount !== undefined && event.hitCount <= 0');
      expect(consumeBody).toContain('coalesceSlot(sc, 3, event.hitCount, event.x);');
      expect(consumeBody).toContain('this.playTrenchSpike(bv[3]!);');

      // Forbidden terminology check across entire src/audio/soundEngine.ts
      const forbiddenStandaloneOrZombie = /(?:^|[^a-z])waves?(?:[^a-z]|$)|\bzombies?\b|僵尸|丧尸/i;
      const forbiddenCamelWave =
        /\b[wW]aves?(?!Shaper)[A-Z0-9_]|[a-z](?<!Periodic)Waves?(?!Shaper)(?![a-z])/;
      expect(forbiddenStandaloneOrZombie.test(soundSrc)).toBe(false);
      expect(forbiddenCamelWave.test(soundSrc)).toBe(false);
    });
  });
});
