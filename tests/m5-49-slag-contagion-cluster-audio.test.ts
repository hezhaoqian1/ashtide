import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  MAX_VOICES,
  ProceduralSoundEngine,
  SLAG_CONTAGION_THROTTLE_MS,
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
import { TURRET_X, type SlagContagionEvent } from '../src/sim/index.ts';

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
    if (!Number.isFinite(when) || when < 0) {
      throw new RangeError(`osc.start invalid: ${when}`);
    }
    this.startedAt = when;
  }

  stop(when = 0): void {
    if (!Number.isFinite(when) || when < 0) {
      throw new RangeError(`osc.stop invalid: ${when}`);
    }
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
    if (!Number.isFinite(when) || when < 0) {
      throw new RangeError(`buf.start invalid: ${when}`);
    }
    this.startedAt = when;
    this.startedOffset = offset;
  }

  stop(when = 0): void {
    if (!Number.isFinite(when) || when < 0) {
      throw new RangeError(`buf.stop invalid: ${when}`);
    }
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
  options: { maxVoices?: number; seed?: number; sampleRate?: number; startTime?: number } = {},
) {
  const ctx = new MockAudioContext(options.sampleRate ?? 44100);
  if (options.startTime !== undefined) {
    ctx.currentTime = options.startTime;
  }
  const engine = new ProceduralSoundEngine({
    contextFactory: () => ctx,
    maxVoices: options.maxVoices,
    seed: options.seed ?? 0x549001,
  });
  engine.unlock();
  ctx.markGraphInitialized();
  return { ctx, engine };
}

function captureIsolated(
  fn: (engine: ProceduralSoundEngine, ctx: MockAudioContext) => boolean,
  seed = 0x549001,
  sampleRate = 44100,
): { readonly snap: VoiceSnapshot; readonly ctx: MockAudioContext } {
  const { ctx, engine } = createUnlockedHarness({ seed, sampleRate });
  const played = fn(engine, ctx);
  const snap = sliceVoiceSnapshot(ctx, played, 0, 0, 0);
  engine.dispose();
  return { snap, ctx };
}

function captureEventIsolated(
  events: readonly SlagContagionEvent[],
  seed = 0x549001,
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
): { readonly peak: number; readonly sumLayerPeak: number; readonly totalDurationSec: number } {
  const allLayers: Array<readonly CapturedParamOp[] | null> = [];
  for (let i = 0; i < snap.oscs.length; i += 1) {
    allLayers.push(snap.oscs[i]!.gainOps);
  }
  for (let i = 0; i < snap.noises.length; i += 1) {
    allLayers.push(snap.noises[i]!.gainOps);
  }
  let sumLayerPeak = 0;
  let maxEnd = baseTime;
  const sampleTimes: number[] = [];
  for (let i = 0; i < allLayers.length; i += 1) {
    const ops = allLayers[i];
    if (!ops) continue;
    let layerMax = 0;
    for (let j = 0; j < ops.length; j += 1) {
      const op = ops[j]!;
      sampleTimes.push(op.time);
      if (op.time > maxEnd) maxEnd = op.time;
      if (op.value > layerMax) layerMax = op.value;
    }
    sumLayerPeak += layerMax;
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
  return { peak, sumLayerPeak, totalDurationSec };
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
  bandMinHz = 1500,
  bandMaxHz = 3000,
  durationSec = 0.26,
): {
  readonly peakAbs: number;
  readonly rms: number;
  readonly hasNonFinite: boolean;
  readonly crystalBandPower: number;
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

  // Measure upper molten-slag crystalline overtone band power during [30ms..195ms]
  const winStart = Math.floor(0.03 * sr);
  const winEnd = Math.min(totalSamples, Math.floor(0.195 * sr));
  const winLen = Math.max(16, winEnd - winStart);
  const taperSamples = Math.max(1, Math.min(Math.floor(0.004 * sr), Math.floor(winLen / 4)));
  let crystalBandPower = 0;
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
    crystalBandPower += (re * re + im * im) / (winLen * winLen);
  }

  return {
    peakAbs,
    rms: Math.sqrt(sumSq / totalSamples),
    hasNonFinite,
    crystalBandPower,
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

function makeSlagContagionEvent(
  overrides: Partial<SlagContagionEvent> = {},
): SlagContagionEvent {
  return {
    type: 'slag_contagion',
    tick: 20,
    x: TURRET_X,
    y: 410,
    radiusPx: 135,
    damage: 26,
    targetCount: 4,
    chainDepth: 1,
    ...overrides,
  };
}

function assertBaselineLayersMatchFormula(
  snap: VoiceSnapshot,
  clampedTargets: number,
  clampedDepth: number,
  expectedOscCount: number,
): number {
  const targetNorm = (clampedTargets - 1) / 5;
  const depthNorm = (clampedDepth - 1) / 3;
  const chainPitchMult = 1.0 + depthNorm * 0.24;
  const gainScale = 0.8 + targetNorm * 0.16 + depthNorm * 0.1;
  const durScale = 0.9 + targetNorm * 0.16;

  expect(snap.played).toBe(true);
  expect(snap.oscs.length).toBe(expectedOscCount);
  expect(snap.noises.length).toBe(2);

  // Tone 0: triangle BP 520*chainPitchMult -> 165*chainPitchMult, t=0, 0.088*durScale, attack 0.002, gain 0.135*gainScale
  const t0 = snap.oscs[0]!;
  expect(t0.type).toBe('triangle');
  expect(t0.startedAt).toBeCloseTo(1.0, 6);
  const pitch = t0.freqOps[0]!.value / (520 * chainPitchMult);
  expect(pitch).toBeGreaterThanOrEqual(0.95);
  expect(pitch).toBeLessThanOrEqual(1.05);
  expect(t0.freqOps[1]!.value).toBeCloseTo(165 * chainPitchMult * pitch, 6);
  expect(t0.filter?.type).toBe('bandpass');
  expect(t0.filter?.qOps[0]!.value).toBeCloseTo(4.4, 6);
  expect(t0.filter?.freqOps[0]!.value).toBeCloseTo(940 * chainPitchMult * pitch, 6);
  expect(t0.filter?.freqOps[1]!.value).toBeCloseTo(310 * chainPitchMult * pitch, 6);
  expect(getPeakGainFromOps(t0.gainOps)).toBeCloseTo(0.135 * gainScale, 6);
  expect(getDurationFromOps(t0.gainOps)).toBeCloseTo(0.088 * durScale, 6);

  // Tone 1: sawtooth BP (290+targetNorm*90)*chainPitchMult -> (640+targetNorm*160)*chainPitchMult, +18ms, 0.135*durScale
  const t1 = snap.oscs[1]!;
  expect(t1.type).toBe('sawtooth');
  expect(t1.startedAt).toBeCloseTo(1.018, 6);
  expect(t1.freqOps[0]!.value).toBeCloseTo((290 + targetNorm * 90) * chainPitchMult * pitch, 6);
  expect(t1.freqOps[1]!.value).toBeCloseTo((640 + targetNorm * 160) * chainPitchMult * pitch, 6);
  expect(t1.filter?.type).toBe('bandpass');
  expect(t1.filter?.qOps[0]!.value).toBeCloseTo(4.8, 6);
  expect(t1.filter?.freqOps[0]!.value).toBeCloseTo(780 * chainPitchMult * pitch, 6);
  expect(t1.filter?.freqOps[1]!.value).toBeCloseTo(1880 * chainPitchMult * pitch, 6);
  expect(getPeakGainFromOps(t1.gainOps)).toBeCloseTo((0.085 + targetNorm * 0.03) * gainScale, 6);
  expect(getDurationFromOps(t1.gainOps)).toBeCloseTo(0.135 * durScale, 6);

  // Tone 2: sine BP (1120+depthNorm*320)*chainPitchMult -> (760+depthNorm*220)*chainPitchMult, +44ms, 0.14*durScale
  const t2 = snap.oscs[2]!;
  expect(t2.type).toBe('sine');
  expect(t2.startedAt).toBeCloseTo(1.044, 6);
  expect(t2.freqOps[0]!.value).toBeCloseTo((1120 + depthNorm * 320) * chainPitchMult * pitch, 6);
  expect(t2.freqOps[1]!.value).toBeCloseTo((760 + depthNorm * 220) * chainPitchMult * pitch, 6);
  expect(t2.filter?.type).toBe('bandpass');
  expect(t2.filter?.qOps[0]!.value).toBeCloseTo(3.8, 6);
  expect(t2.filter?.freqOps[0]!.value).toBeCloseTo(1420 * chainPitchMult * pitch, 6);
  expect(t2.filter?.freqOps[1]!.value).toBeCloseTo(880 * chainPitchMult * pitch, 6);
  expect(getPeakGainFromOps(t2.gainOps)).toBeCloseTo((0.065 + depthNorm * 0.04) * gainScale, 6);
  expect(getDurationFromOps(t2.gainOps)).toBeCloseTo(0.14 * durScale, 6);

  // Noise 0: white BP (4600+targetNorm*700) -> (1850+depthNorm*450), Q=3.4, +4ms, 0.175*durScale
  const n0 = snap.noises[0]!;
  expect(n0.color).toBe('white');
  expect(n0.startedAt).toBeCloseTo(1.004, 6);
  expect(n0.filter?.type).toBe('bandpass');
  expect(n0.filter?.qOps[0]!.value).toBeCloseTo(3.4, 6);
  expect(n0.filter?.freqOps[0]!.value).toBeCloseTo((4600 + targetNorm * 700) * pitch, 6);
  expect(n0.filter?.freqOps[1]!.value).toBeCloseTo((1850 + depthNorm * 450) * pitch, 6);
  expect(getPeakGainFromOps(n0.gainOps)).toBeCloseTo(0.14 * gainScale, 6);
  expect(getDurationFromOps(n0.gainOps)).toBeCloseTo(0.175 * durScale, 6);

  // Noise 1: pink BP (1180+targetNorm*240) -> 360, Q=2.6, +12ms, 0.195*durScale
  const n1 = snap.noises[1]!;
  expect(n1.color).toBe('pink');
  expect(n1.startedAt).toBeCloseTo(1.012, 6);
  expect(n1.filter?.type).toBe('bandpass');
  expect(n1.filter?.qOps[0]!.value).toBeCloseTo(2.6, 6);
  expect(n1.filter?.freqOps[0]!.value).toBeCloseTo((1180 + targetNorm * 240) * pitch, 6);
  expect(n1.filter?.freqOps[1]!.value).toBeCloseTo(360 * pitch, 6);
  expect(getPeakGainFromOps(n1.gainOps)).toBeCloseTo(0.125 * gainScale, 6);
  expect(getDurationFromOps(n1.gainOps)).toBeCloseTo(0.195 * durScale, 6);

  return pitch;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('M5-49 #46 slag_contagion multi-target outbreak (targetCount >= 4) molten-slag crystalline harmonic overtone audio', () => {
  describe('1. Bit-exact SHA-256 baseline locks when targetCount < 4 or invalid across all chainDepths 1..4', () => {
    it('keeps targetCount = 1, 2, 3, 3.9, 3.99 strictly 3-osc + 2-noise baseline across chainDepth = 1..4 with exact formula parity & direct === consumeSimEvents SHA-256 parity', async () => {
      for (const depth of [1, 2, 3, 4] as const) {
        for (const targetCount of [1, 2, 3, 3.9, 3.99] as const) {
          const direct = captureIsolated((e) => e.playSlagContagion(targetCount, depth), 0x549101);
          assertBaselineLayersMatchFormula(direct.snap, targetCount, depth, 3);

          const evRes = captureEventIsolated(
            [makeSlagContagionEvent({ x: TURRET_X, targetCount, chainDepth: depth })],
            0x549101,
          );
          expect(evRes.snap.oscs.length, `t=${targetCount} d=${depth} event oscs`).toBe(3);
          expect(evRes.snap.noises.length, `t=${targetCount} d=${depth} event noises`).toBe(2);
          expect(
            await sha256Json(evRes.snap),
            `t=${targetCount} d=${depth} direct === consumeSimEvents SHA-256`,
          ).toBe(await sha256Json(direct.snap));
        }
      }
    });

    it('sanitizes undefined, NaN, +/-Infinity, 0, -0, -4, and non-numeric targetCount to 100% SHA-256 bit-identical playSlagContagion(1, depth) baseline across chainDepth = 1..4 with zero extra PRNG steps', async () => {
      const invalidTargets: ReadonlyArray<{
        readonly label: string;
        readonly value: number | undefined;
      }> = [
        { label: 'undefined', value: undefined },
        { label: 'NaN', value: Number.NaN },
        { label: '+Infinity', value: Number.POSITIVE_INFINITY },
        { label: '-Infinity', value: Number.NEGATIVE_INFINITY },
        { label: '0', value: 0 },
        { label: '-0', value: -0 },
        { label: '-4', value: -4 },
        { label: '"5" as number', value: '5' as unknown as number },
      ];

      for (const depth of [1, 2, 3, 4] as const) {
        const ref1 = captureIsolated((e) => e.playSlagContagion(1, depth), 0x549102);
        assertBaselineLayersMatchFormula(ref1.snap, 1, depth, 3);
        const ref1Sha = await sha256Json(ref1.snap);

        const refChain = createUnlockedHarness({ seed: 0x549102 });
        expect(refChain.engine.playSlagContagion(1, depth)).toBe(true);
        refChain.ctx.advanceTime(0.2);
        const o0 = refChain.ctx.oscillators.length;
        const b0 = refChain.ctx.bufferSources.length;
        const p0 = refChain.ctx.panners.length;
        const refFollowSha = await sha256Json(
          sliceVoiceSnapshot(refChain.ctx, refChain.engine.playFire('ridgebreaker'), o0, b0, p0),
        );
        refChain.engine.dispose();

        for (const tc of invalidTargets) {
          const direct = captureIsolated((e) => e.playSlagContagion(tc.value, depth), 0x549102);
          expect(direct.snap.oscs.length, `direct ${tc.label} d=${depth}`).toBe(3);
          expect(direct.snap.noises.length, `direct ${tc.label} d=${depth}`).toBe(2);
          expect(await sha256Json(direct.snap), `direct ${tc.label} d=${depth} SHA-256`).toBe(
            ref1Sha,
          );

          const chain = createUnlockedHarness({ seed: 0x549102 });
          expect(chain.engine.playSlagContagion(tc.value, depth)).toBe(true);
          chain.ctx.advanceTime(0.2);
          const oS = chain.ctx.oscillators.length;
          const bS = chain.ctx.bufferSources.length;
          const pS = chain.ctx.panners.length;
          const followSha = await sha256Json(
            sliceVoiceSnapshot(chain.ctx, chain.engine.playFire('ridgebreaker'), oS, bS, pS),
          );
          expect(followSha, `${tc.label} d=${depth} follow-up PRNG parity`).toBe(refFollowSha);
          chain.engine.dispose();
        }
      }

      // Invalid chainDepth falls back identically to chainDepth = 1 for both baseline & cluster
      for (const targetCount of [2, 5] as const) {
        const refDepth1 = captureIsolated((e) => e.playSlagContagion(targetCount, 1), 0x549103);
        const refDepth1Sha = await sha256Json(refDepth1.snap);
        const expectedOscs = targetCount >= 4 ? 4 : 3;
        expect(refDepth1.snap.oscs.length).toBe(expectedOscs);

        for (const badDepth of [
          undefined,
          Number.NaN,
          Number.POSITIVE_INFINITY,
          Number.NEGATIVE_INFINITY,
          0,
          -2,
        ]) {
          const snap = captureIsolated((e) => e.playSlagContagion(targetCount, badDepth), 0x549103)
            .snap;
          expect(snap.oscs.length, `t=${targetCount} badDepth=${String(badDepth)}`).toBe(
            expectedOscs,
          );
          expect(
            await sha256Json(snap),
            `t=${targetCount} badDepth=${String(badDepth)} SHA-256`,
          ).toBe(refDepth1Sha);
        }
      }
    });
  });

  describe('2. Staggered (+30ms) 4th molten-slag crystalline harmonic overtone (targetCount = 4..6, chainDepth = 1..4), escalation, saturation, duration invariance, & dirty-scratch isolation', () => {
    it('appends exact +1 staggered (+30ms) triangle bandpass molten-slag crystalline overtone (4 oscs, 2 noises) while keeping Tone 0..2 & Noise 0..1 bit-identical across all (targetCount=4..6) x (chainDepth=1..4)', async () => {
      for (const depth of [1, 2, 3, 4] as const) {
        for (const targetCount of [4, 5, 6] as const) {
          const targetNorm = (targetCount - 1) / 5;
          const depthNorm = (depth - 1) / 3;
          const chainPitchMult = 1.0 + depthNorm * 0.24;
          const gainScale = 0.8 + targetNorm * 0.16 + depthNorm * 0.1;
          const durScale = 0.9 + targetNorm * 0.16;
          const clusterNorm = (targetCount - 4) / 2;

          const direct = captureIsolated((e) => e.playSlagContagion(targetCount, depth), 0x549201);
          const pitch = assertBaselineLayersMatchFormula(direct.snap, targetCount, depth, 4);

          const evRes = captureEventIsolated(
            [makeSlagContagionEvent({ x: TURRET_X, targetCount, chainDepth: depth })],
            0x549201,
          );
          expect(
            await sha256Json(evRes.snap),
            `t=${targetCount} d=${depth} direct === consumeSimEvents SHA-256`,
          ).toBe(await sha256Json(direct.snap));

          const crystalOsc = direct.snap.oscs[3]!;
          expect(crystalOsc.type).toBe('triangle');
          expect(crystalOsc.startedAt).toBeCloseTo(1.0 + 0.03, 6);
          expect(crystalOsc.startedAt! - direct.snap.oscs[0]!.startedAt!).toBeCloseTo(0.03, 6);
          expect(crystalOsc.freqOps.length).toBe(2);
          expect(crystalOsc.freqOps[0]!.value).toBeCloseTo(
            (1840 + clusterNorm * 320) * chainPitchMult * pitch,
            6,
          );
          expect(crystalOsc.freqOps[1]!.value).toBeCloseTo(
            (1260 + clusterNorm * 220) * chainPitchMult * pitch,
            6,
          );
          expect(crystalOsc.freqOps[1]!.value).toBeLessThan(crystalOsc.freqOps[0]!.value);
          expect(crystalOsc.freqOps[0]!.value).toBeLessThanOrEqual(8000);

          // Distinct upper crystalline harmonic clearly above Tone 2 across all depths
          expect(crystalOsc.freqOps[0]!.value).toBeGreaterThan(
            direct.snap.oscs[2]!.freqOps[0]!.value * 1.25,
          );
          expect(crystalOsc.freqOps[1]!.value).toBeGreaterThan(
            direct.snap.oscs[2]!.freqOps[1]!.value * 1.25,
          );

          // Bandpass filter sweeping (2180..2540)*chainPitchMult -> (1440..1680)*chainPitchMult * pitch
          expect(crystalOsc.filter).not.toBeNull();
          expect(crystalOsc.filter!.type).toBe('bandpass');
          expect(crystalOsc.filter!.qOps[0]!.value).toBeCloseTo(
            4.6 + clusterNorm * 0.8 + depthNorm * 0.4,
            6,
          );
          expect(crystalOsc.filter!.freqOps.length).toBe(2);
          expect(crystalOsc.filter!.freqOps[0]!.value).toBeCloseTo(
            (2180 + clusterNorm * 360) * chainPitchMult * pitch,
            6,
          );
          expect(crystalOsc.filter!.freqOps[1]!.value).toBeCloseTo(
            (1440 + clusterNorm * 240) * chainPitchMult * pitch,
            6,
          );

          // Clean ADR envelope: 2ms attack, 5ms linear tail to 0, exact gain & duration
          const gOps = crystalOsc.gainOps!;
          expect(gOps.length).toBe(4);
          expect(gOps[0]!.op).toBe('set');
          expect(gOps[0]!.value).toBe(0);
          expect(gOps[0]!.time).toBeCloseTo(1.03, 6);
          expect(gOps[1]!.op).toBe('lin');
          expect(gOps[1]!.time - gOps[0]!.time).toBeCloseTo(0.002, 6);
          expect(gOps[1]!.value).toBeCloseTo(
            (0.058 + clusterNorm * 0.024 + depthNorm * 0.01) * gainScale,
            6,
          );
          expect(gOps[1]!.value).toBeLessThanOrEqual(0.24);
          expect(gOps[2]!.op).toBe('exp');
          expect(gOps[3]!.op).toBe('lin');
          expect(gOps[3]!.value).toBe(0);
          expect(gOps[3]!.time - gOps[2]!.time).toBeCloseTo(0.005, 5);
          expect(getDurationFromOps(gOps)).toBeCloseTo((0.132 + clusterNorm * 0.022) * durScale, 6);
        }
      }
    });

    it('escalates strictly across integer targetCount 4 < 5 < 6 and chainDepth 1 < 2 < 3 < 4, respects truncation boundary 3.99 vs 4.0 & 4.9 tier parity, and plateaus at 6 === 50 === Number.MAX_VALUE & depth 4 === 50 === Number.MAX_VALUE', async () => {
      // Integer targetCount escalation 4 < 5 < 6 at every chainDepth 1..4
      for (const depth of [1, 2, 3, 4] as const) {
        const snaps = ([4, 5, 6] as const).map(
          (t) => captureIsolated((e) => e.playSlagContagion(t, depth), 0x549202).snap,
        );
        let prevStartHz = 0;
        let prevEndHz = 0;
        let prevFltStartHz = 0;
        let prevFltEndHz = 0;
        let prevQ = 0;
        let prevDur = 0;
        let prevPeakGain = 0;

        for (let i = 0; i < snaps.length; i += 1) {
          const osc = snaps[i]!.oscs[3]!;
          const startHz = osc.freqOps[0]!.value;
          const endHz = osc.freqOps[1]!.value;
          const fltStartHz = osc.filter!.freqOps[0]!.value;
          const fltEndHz = osc.filter!.freqOps[1]!.value;
          const q = osc.filter!.qOps[0]!.value;
          const dur = getDurationFromOps(osc.gainOps);
          const peakGain = getPeakGainFromOps(osc.gainOps);

          expect(startHz, `d=${depth} tier=${i} startHz`).toBeGreaterThan(prevStartHz);
          expect(endHz, `d=${depth} tier=${i} endHz`).toBeGreaterThan(prevEndHz);
          expect(fltStartHz, `d=${depth} tier=${i} fltStartHz`).toBeGreaterThan(prevFltStartHz);
          expect(fltEndHz, `d=${depth} tier=${i} fltEndHz`).toBeGreaterThan(prevFltEndHz);
          expect(q, `d=${depth} tier=${i} Q`).toBeGreaterThan(prevQ);
          expect(dur, `d=${depth} tier=${i} dur`).toBeGreaterThan(prevDur);
          expect(peakGain, `d=${depth} tier=${i} gain`).toBeGreaterThan(prevPeakGain);

          prevStartHz = startHz;
          prevEndHz = endHz;
          prevFltStartHz = fltStartHz;
          prevFltEndHz = fltEndHz;
          prevQ = q;
          prevDur = dur;
          prevPeakGain = peakGain;
        }
      }

      // Chain-depth escalation 1 < 2 < 3 < 4 at every targetCount 4..6
      for (const targetCount of [4, 5, 6] as const) {
        const snaps = ([1, 2, 3, 4] as const).map(
          (d) => captureIsolated((e) => e.playSlagContagion(targetCount, d), 0x549202).snap,
        );
        let prevStartHz = 0;
        let prevEndHz = 0;
        let prevFltStartHz = 0;
        let prevFltEndHz = 0;
        let prevQ = 0;
        let prevPeakGain = 0;
        const baseDur = getDurationFromOps(snaps[0]!.oscs[3]!.gainOps);

        for (let i = 0; i < snaps.length; i += 1) {
          const osc = snaps[i]!.oscs[3]!;
          const startHz = osc.freqOps[0]!.value;
          const endHz = osc.freqOps[1]!.value;
          const fltStartHz = osc.filter!.freqOps[0]!.value;
          const fltEndHz = osc.filter!.freqOps[1]!.value;
          const q = osc.filter!.qOps[0]!.value;
          const dur = getDurationFromOps(osc.gainOps);
          const peakGain = getPeakGainFromOps(osc.gainOps);

          expect(startHz, `t=${targetCount} d=${i + 1} startHz`).toBeGreaterThan(prevStartHz);
          expect(endHz, `t=${targetCount} d=${i + 1} endHz`).toBeGreaterThan(prevEndHz);
          expect(fltStartHz, `t=${targetCount} d=${i + 1} fltStartHz`).toBeGreaterThan(
            prevFltStartHz,
          );
          expect(fltEndHz, `t=${targetCount} d=${i + 1} fltEndHz`).toBeGreaterThan(prevFltEndHz);
          expect(q, `t=${targetCount} d=${i + 1} Q`).toBeGreaterThan(prevQ);
          expect(peakGain, `t=${targetCount} d=${i + 1} gain`).toBeGreaterThan(prevPeakGain);
          expect(dur, `t=${targetCount} d=${i + 1} dur invariant to depth`).toBeCloseTo(baseDur, 9);

          prevStartHz = startHz;
          prevEndHz = endHz;
          prevFltStartHz = fltStartHz;
          prevFltEndHz = fltEndHz;
          prevQ = q;
          prevPeakGain = peakGain;
        }
      }

      // Truncation boundary: 3.99 -> 3 oscs, 4.0 -> 4 oscs; 4.9 shares clusterNorm=0 freq/filter/Q with 4.0
      const belowBoundary = captureIsolated((e) => e.playSlagContagion(3.99, 2), 0x549202).snap;
      const tier4 = captureIsolated((e) => e.playSlagContagion(4, 2), 0x549202).snap;
      const frac49 = captureIsolated((e) => e.playSlagContagion(4.9, 2), 0x549202).snap;
      expect(belowBoundary.oscs.length).toBe(3);
      expect(tier4.oscs.length).toBe(4);
      expect(frac49.oscs.length).toBe(4);
      expect(frac49.oscs[3]!.freqOps[0]!.value).toBeCloseTo(tier4.oscs[3]!.freqOps[0]!.value, 9);
      expect(frac49.oscs[3]!.freqOps[1]!.value).toBeCloseTo(tier4.oscs[3]!.freqOps[1]!.value, 9);
      expect(frac49.oscs[3]!.filter!.freqOps[0]!.value).toBeCloseTo(
        tier4.oscs[3]!.filter!.freqOps[0]!.value,
        9,
      );
      expect(frac49.oscs[3]!.filter!.freqOps[1]!.value).toBeCloseTo(
        tier4.oscs[3]!.filter!.freqOps[1]!.value,
        9,
      );
      expect(frac49.oscs[3]!.filter!.qOps[0]!.value).toBeCloseTo(
        tier4.oscs[3]!.filter!.qOps[0]!.value,
        9,
      );
      expect(getDurationFromOps(frac49.oscs[3]!.gainOps)).toBeGreaterThan(
        getDurationFromOps(tier4.oscs[3]!.gainOps),
      );
      expect(getPeakGainFromOps(frac49.oscs[3]!.gainOps)).toBeGreaterThan(
        getPeakGainFromOps(tier4.oscs[3]!.gainOps),
      );

      // Exact saturation plateau for targetCount >= 6 and chainDepth >= 4
      const refMax = captureIsolated((e) => e.playSlagContagion(6, 4), 0x549202).snap;
      const refMaxSha = await sha256Json(refMax);
      for (const [hiTargets, hiDepth] of [
        [7, 4],
        [50, 4],
        [Number.MAX_VALUE, 4],
        [6, 5],
        [6, 50],
        [6, Number.MAX_VALUE],
        [50, 50],
        [Number.MAX_VALUE, Number.MAX_VALUE],
      ] as const) {
        const snap = captureIsolated(
          (e) => e.playSlagContagion(hiTargets, hiDepth),
          0x549202,
        ).snap;
        expect(snap.oscs.length, `plateau (${hiTargets}, ${hiDepth})`).toBe(4);
        expect(await sha256Json(snap), `plateau (${hiTargets}, ${hiDepth}) SHA-256`).toBe(
          refMaxSha,
        );
      }
    });

    it('guarantees ZERO duration overshoot past baseline Noise 1 (0.012 + 0.195 * durScale) and total duration <= 0.42s across ALL (targetCount=4..6) x (chainDepth=1..4)', () => {
      for (const depth of [1, 2, 3, 4] as const) {
        for (const targetCount of [4, 4.5, 5, 5.99, 6] as const) {
          const targetNorm = (targetCount - 1) / 5;
          const durScale = 0.9 + targetNorm * 0.16;
          const expectedNoise1End = 1.0 + 0.012 + 0.195 * durScale;

          const snap = captureIsolated((e) => e.playSlagContagion(targetCount, depth), 0x549203)
            .snap;
          const noise1 = snap.noises[1]!;
          const crystalOsc = snap.oscs[3]!;

          const noise1EnvEnd = noise1.gainOps![noise1.gainOps!.length - 1]!.time;
          const crystalEnvEnd = crystalOsc.gainOps![crystalOsc.gainOps!.length - 1]!.time;

          expect(noise1EnvEnd).toBeCloseTo(expectedNoise1End, 6);
          // Worst-case targetCount=6: Tone 3 ends at 0.030 + 0.154*1.06 = 0.19324s vs Noise 1 0.21870s (25.46ms margin!)
          expect(
            noise1EnvEnd - crystalEnvEnd,
            `t=${targetCount} d=${depth}: Tone 3 envelope ends strictly before Noise 1`,
          ).toBeGreaterThanOrEqual(0.0254 - 1e-5);
          expect(
            noise1.stoppedAt! - crystalOsc.stoppedAt!,
            `t=${targetCount} d=${depth}: Tone 3 stop strictly before Noise 1 stop`,
          ).toBeGreaterThanOrEqual(0.0254 - 1e-5);

          const env = measureEnvelopePeak(snap, 1.0);
          expect(
            env.totalDurationSec,
            `t=${targetCount} d=${depth} total duration <= 0.42s`,
          ).toBeLessThanOrEqual(0.42);
          expect(env.totalDurationSec).toBeCloseTo(0.012 + 0.195 * durScale, 6);
        }
      }
    });

    it('consumes ZERO extra PRNG steps vs baseline, overwrites dirty scratch slot 3 cleanly, and leaks ZERO stale filter/scratch into subsequent 3-tone & unfiltered 4-tone playEmergencyBulkhead voices', async () => {
      const runSeq = async (firstTargets: number, firstDepth: number) => {
        const h = createUnlockedHarness({ seed: 0x549204 });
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
        expect(h.engine.playSlagContagion(firstTargets, firstDepth)).toBe(true);
        const rngAfter = internal.rngState;
        expect(rngAfter).not.toBe(rngBefore);

        const firstSnap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        if (Math.trunc(Math.min(6, Math.max(1, firstTargets))) >= 4) {
          expect(firstSnap.oscs.length).toBe(4);
          // 4 gain ops proves sustainSec was reset to 0 (sustain > 0 would produce 5 ops)
          expect(firstSnap.oscs[3]!.gainOps!.length).toBe(4);
          // 2 filter freq ops proves midHz/midRatio were cleared (midHz would produce 3 ops)
          expect(firstSnap.oscs[3]!.filter!.freqOps.length).toBe(2);
          expect(firstSnap.oscs[3]!.filter!.type).toBe('bandpass');
        }

        // Subsequent sub-threshold 3-tone playSlagContagion(2, 2) must NOT leak slot 3
        h.ctx.advanceTime(0.2);
        const o1 = h.ctx.oscillators.length;
        const b1 = h.ctx.bufferSources.length;
        const p1 = h.ctx.panners.length;
        const followContagion = sliceVoiceSnapshot(
          h.ctx,
          h.engine.playSlagContagion(2, 2),
          o1,
          b1,
          p1,
        );

        // Subsequent 4-tone voice using UNFILTERED slot 3 (playEmergencyBulkhead)
        h.ctx.advanceTime(0.2);
        const o2 = h.ctx.oscillators.length;
        const b2 = h.ctx.bufferSources.length;
        const p2 = h.ctx.panners.length;
        const followBulkhead = sliceVoiceSnapshot(
          h.ctx,
          h.engine.playEmergencyBulkhead(132),
          o2,
          b2,
          p2,
        );

        h.engine.dispose();
        return {
          rngAfter,
          followContagionOscs: followContagion.oscs.length,
          followContagionSha: await sha256Json(followContagion),
          followBulkheadOscs: followBulkhead.oscs.length,
          followBulkheadSlot3Filtered: followBulkhead.oscs[3]!.filter !== null,
          followBulkheadSha: await sha256Json(followBulkhead),
        };
      };

      const baseSeq = await runSeq(3, 1);
      expect(baseSeq.followContagionOscs).toBe(3);
      expect(baseSeq.followBulkheadOscs).toBe(4);
      expect(baseSeq.followBulkheadSlot3Filtered).toBe(false);

      for (const [targets, depth] of [
        [1, 1],
        [3, 4],
        [4, 1],
        [5, 2],
        [6, 4],
        [50, 4],
      ] as const) {
        const seq = await runSeq(targets, depth);
        expect(seq.rngAfter, `(${targets},${depth}): identical rngState after call`).toBe(
          baseSeq.rngAfter,
        );
        expect(seq.followContagionOscs, `(${targets},${depth}): follow-up stays 3 oscs`).toBe(3);
        expect(seq.followContagionSha, `(${targets},${depth}): follow-up contagion SHA-256`).toBe(
          baseSeq.followContagionSha,
        );
        expect(
          seq.followBulkheadSlot3Filtered,
          `(${targets},${depth}): slot 3 filter never leaks into playEmergencyBulkhead`,
        ).toBe(false);
        expect(seq.followBulkheadSha, `(${targets},${depth}): follow-up bulkhead SHA-256`).toBe(
          baseSeq.followBulkheadSha,
        );
      }
    });
  });

  describe('3. Headroom (< 0.85 & < BossDeath), offline RBJ-biquad PCM spectral lift, low-sampleRate Nyquist safety, & #842 currentTime=1e9 safety', () => {
    it('keeps 6-layer peak sum, measureEnvelopePeak, AND offline RBJ-biquad PCM peak strictly < 0.85 and < BossDeath across [1..6]x[1..4], and lifts upper crystalline overtone band monotonically (3 < 4 < 5 < 6)', () => {
      const seed = 0x549301;
      const bossDeathSnap = captureIsolated((e) => e.playBossDeathExplosion(), seed).snap;
      const bossDeathEnv = measureEnvelopePeak(bossDeathSnap, 1.0);

      for (const depth of [1, 2, 3, 4] as const) {
        const bandPowers: Record<number, number> = {};
        for (const targetCount of [1, 2, 3, 4, 5, 6] as const) {
          const h = createUnlockedHarness({ seed });
          const played = h.engine.playSlagContagion(targetCount, depth);
          const snap = sliceVoiceSnapshot(h.ctx, played, 0, 0, 0);
          const env = measureEnvelopePeak(snap, 1.0);
          expect(env.peak, `t=${targetCount} d=${depth} envelope peak audible`).toBeGreaterThan(
            0.18,
          );
          expect(env.peak, `t=${targetCount} d=${depth} envelope peak < 0.85`).toBeLessThan(0.85);
          expect(
            env.sumLayerPeak,
            `t=${targetCount} d=${depth} raw 6-layer peak sum < 0.85`,
          ).toBeLessThan(0.85);
          expect(env.peak, `t=${targetCount} d=${depth} envelope peak < BossDeath`).toBeLessThan(
            bossDeathEnv.peak,
          );
          expect(
            env.totalDurationSec,
            `t=${targetCount} d=${depth} duration <= 0.42s`,
          ).toBeLessThanOrEqual(0.42);

          const chainPitchMult = 1.0 + ((depth - 1) / 3) * 0.24;
          const pcm = renderVoiceOffline(
            h.ctx,
            1.0,
            Math.round(1400 * chainPitchMult),
            Math.round(2500 * chainPitchMult),
          );
          h.engine.dispose();
          expect(pcm.hasNonFinite, `t=${targetCount} d=${depth} 0 NaN/Inf`).toBe(false);
          expect(pcm.peakAbs, `t=${targetCount} d=${depth} PCM peak audible`).toBeGreaterThan(0.03);
          expect(pcm.peakAbs, `t=${targetCount} d=${depth} PCM peak < 0.85`).toBeLessThan(0.85);
          bandPowers[targetCount] = pcm.crystalBandPower;
        }

        // Unmistakable cluster jump 3 -> 4 and monotonic lift 3 < 4 < 5 < 6
        expect(bandPowers[4]!, `d=${depth}: 4 > 3`).toBeGreaterThan(bandPowers[3]! * 1.4);
        expect(bandPowers[5]!, `d=${depth}: 5 > 4`).toBeGreaterThan(bandPowers[4]!);
        expect(bandPowers[6]!, `d=${depth}: 6 > 5`).toBeGreaterThan(bandPowers[5]!);
      }
    });

    it('stays safely Nyquist-clamped under low sampleRates (8000, 4000, 2000, 1000 Hz) at worst-case (6, 4) with 0 AudioParam violations, clean PCM, and 100% node disconnect', () => {
      for (const sr of [8000, 4000, 2000, 1000] as const) {
        const nyquistCeiling = sr * 0.45 + 1e-3;
        const h = createUnlockedHarness({ seed: 0x549302 + sr, sampleRate: sr });
        expect(h.engine.playSlagContagion(6, 4)).toBe(true);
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
          const crystalOsc = h.ctx.oscillators[3]!;
          for (const op of crystalOsc.frequency.ops) {
            expect(op.value).toBeLessThanOrEqual(2160 * 1.24 * 1.05 + 1e-6);
            expect(op.value).toBeLessThan(3600);
          }
          const crystalFlt = getConnectedFilter(crystalOsc);
          expect(crystalFlt).not.toBeNull();
          for (const op of crystalFlt!.frequency.ops) {
            expect(op.value).toBeLessThanOrEqual(2540 * 1.24 * 1.05 + 1e-6);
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

    it('preserves #842 high-uptime ctx.currentTime = 1e9 (and poisoned > 1e9 healed to 0) scheduling safety for cluster outbreaks with 0 AudioParam violations & clean release', () => {
      for (const [startTime, expectedBase] of [
        [1e9, 1e9],
        [1e9 + 500, 0],
      ] as const) {
        const h = createUnlockedHarness({ seed: 0x549303, startTime });

        expect(() => h.engine.playSlagContagion(6, 4)).not.toThrow();
        expect(h.ctx.oscillators.length).toBe(4);
        expect(h.ctx.bufferSources.length).toBe(2);

        const crystalOsc = h.ctx.oscillators[3]!;
        expect(Number.isFinite(crystalOsc.startedAt)).toBe(true);
        expect(Number.isFinite(crystalOsc.stoppedAt)).toBe(true);
        expect(crystalOsc.startedAt!).toBeCloseTo(expectedBase + 0.03, 5);
        expect(crystalOsc.stoppedAt!).toBeGreaterThan(crystalOsc.startedAt!);
        expect(crystalOsc.stoppedAt!).toBeLessThanOrEqual(expectedBase + 60);

        for (const osc of h.ctx.oscillators) {
          expect(osc.stoppedAt!).toBeGreaterThan(osc.startedAt!);
          expect(osc.stoppedAt!).toBeLessThanOrEqual(expectedBase + 60);
          const g = getConnectedGain(osc);
          expect(g).not.toBeNull();
          expect(g!.gain.ops.length).toBe(4);
        }
        for (const buf of h.ctx.bufferSources) {
          expect(buf.stoppedAt!).toBeGreaterThan(buf.startedAt!);
          expect(buf.stoppedAt!).toBeLessThanOrEqual(expectedBase + 60);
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

  describe('4. Throttle-first, fail-closed guards, spatial pan, P2/P3 priority preemption (exact pre-call osc slice), & MAX_VOICES storm', () => {
    it('enforces throttle-first (SLAG_CONTAGION_THROTTLE_MS = 85ms): 0 nodes & 0 PRNG advance while throttled, resumes bit-identically at >= 85ms', async () => {
      expect(SLAG_CONTAGION_THROTTLE_MS).toBe(85);

      const spammed = createUnlockedHarness({ seed: 0x549401 });
      const clean = createUnlockedHarness({ seed: 0x549401 });

      expect(spammed.engine.playSlagContagion(5, 2)).toBe(true);
      expect(clean.engine.playSlagContagion(5, 2)).toBe(true);

      const nodesAfterFirst = spammed.ctx.allVoiceNodes.length;
      const throttledBefore = spammed.engine.getTelemetry().throttledCount;

      for (const dtSec of [0, 0.025, 0.035]) {
        spammed.ctx.advanceTime(dtSec);
        expect(spammed.engine.playSlagContagion(6, 4)).toBe(false);
      }
      expect(spammed.ctx.allVoiceNodes.length).toBe(nodesAfterFirst);
      expect(spammed.engine.getTelemetry().throttledCount).toBe(throttledBefore + 3);

      const resumeTime = 1.0 + SLAG_CONTAGION_THROTTLE_MS / 1000 + 0.005;
      spammed.ctx.currentTime = resumeTime;
      clean.ctx.currentTime = resumeTime;

      const oS = spammed.ctx.oscillators.length;
      const bS = spammed.ctx.bufferSources.length;
      const pS = spammed.ctx.panners.length;
      const oC = clean.ctx.oscillators.length;
      const bC = clean.ctx.bufferSources.length;
      const pC = clean.ctx.panners.length;

      expect(spammed.engine.playSlagContagion(6, 3)).toBe(true);
      expect(clean.engine.playSlagContagion(6, 3)).toBe(true);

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
      expect(headless.playSlagContagion(6, 4)).toBe(false);
      expect(() =>
        headless.consumeSimEvents([makeSlagContagionEvent({ targetCount: 6, chainDepth: 4 })]),
      ).not.toThrow();
      headless.dispose();

      const ctx = new MockAudioContext(44100);
      const engine = new ProceduralSoundEngine({ contextFactory: () => ctx, seed: 0x549402 });

      // Locked
      expect(engine.playSlagContagion(6, 4)).toBe(false);
      expect(ctx.allVoiceNodes.length).toBe(0);

      // Muted
      engine.unlock();
      ctx.markGraphInitialized();
      engine.setMuted(true);
      expect(engine.playSlagContagion(6, 4)).toBe(false);
      expect(ctx.allVoiceNodes.length).toBe(0);

      // masterVolume === 0
      engine.setMuted(false);
      engine.setMasterVolume(0);
      expect(engine.playSlagContagion(6, 4)).toBe(false);
      expect(ctx.allVoiceNodes.length).toBe(0);

      // Suspended / closed
      engine.setMasterVolume(1);
      ctx.state = 'suspended';
      expect(engine.playSlagContagion(6, 4)).toBe(false);
      ctx.state = 'closed';
      expect(engine.playSlagContagion(6, 4)).toBe(false);
      expect(ctx.allVoiceNodes.length).toBe(0);

      // Running + spatial pan right
      ctx.state = 'running';
      engine.consumeSimEvents([makeSlagContagionEvent({ x: 430, targetCount: 6, chainDepth: 3 })]);
      expect(ctx.oscillators.length).toBe(4);
      expect(ctx.bufferSources.length).toBe(2);
      expect(ctx.panners.length).toBe(1);
      expect(ctx.panners[0]!.pan.value).toBeCloseTo(computeSpatialPan(430), 6);
      expect(ctx.panners[0]!.pan.value).toBeGreaterThan(0);
      expect(engine.getTelemetry().activeVoices).toBe(1);

      // Spatial pan left after throttle expires
      ctx.advanceTime(0.12);
      engine.consumeSimEvents([makeSlagContagionEvent({ x: 95, targetCount: 4, chainDepth: 1 })]);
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
      expect(engine.playSlagContagion(6, 4)).toBe(false);
      expect(ctx.allVoiceNodes.length).toBe(afterDispose);
      expect(() => engine.dispose()).not.toThrow();
    });

    it('preserves P2 (chainDepth < 2) vs P3 (chainDepth >= 2) preemption semantics with exact pre-call oscillator count slicing and stays within MAX_VOICES during sustained outbreak storms', () => {
      // A. Cluster at chainDepth=1 is P2: preempts P1 playFire('ridgebreaker') & playDeployableFire('weld_drone')
      for (const [label, seedBase, fillP1] of [
        ['playFire', 0x549403, (e: ProceduralSoundEngine) => e.playFire('ridgebreaker')],
        [
          'playDeployableFire',
          0x549423,
          (e: ProceduralSoundEngine) => e.playDeployableFire('weld_drone'),
        ],
      ] as const) {
        const p1 = createUnlockedHarness({ maxVoices: 1, seed: seedBase });
        expect(fillP1(p1.engine), `${label} holds sole P1 slot`).toBe(true);
        const oBefore = p1.ctx.oscillators.length;
        const bBefore = p1.ctx.bufferSources.length;
        expect(p1.engine.playSlagContagion(6, 1), `P2 preempts ${label}`).toBe(true);
        expect(p1.engine.getTelemetry().playedCount).toBe(2);
        const newOscs = p1.ctx.oscillators.slice(oBefore);
        const newBufs = p1.ctx.bufferSources.slice(bBefore);
        expect(newOscs.length).toBe(4);
        expect(newBufs.length).toBe(2);
        expect(newOscs[3]!.type).toBe('triangle');
        expect(getConnectedFilter(newOscs[3]!)?.type).toBe('bandpass');
        p1.engine.dispose();
      }

      // B. Cluster at chainDepth=1 is P2: does NOT preempt equal P2 playKill(false)
      const p2Eq = createUnlockedHarness({ maxVoices: 1, seed: 0x549404 });
      expect(p2Eq.engine.playKill(false)).toBe(true); // P2 holds sole slot
      const oBeforeP2Eq = p2Eq.ctx.oscillators.length;
      const playedP2EqBefore = p2Eq.engine.getTelemetry().playedCount;
      expect(p2Eq.engine.playSlagContagion(6, 1)).toBe(false);
      expect(p2Eq.engine.getTelemetry().playedCount).toBe(playedP2EqBefore);
      expect(p2Eq.ctx.oscillators.slice(oBeforeP2Eq).length).toBe(0);
      p2Eq.engine.dispose();

      // C. Cluster at chainDepth=2 (and 4) is P3: preempts P2 playKill(false)
      for (const depth of [2, 4] as const) {
        const p2Pre = createUnlockedHarness({ maxVoices: 1, seed: 0x549405 + depth });
        expect(p2Pre.engine.playKill(false)).toBe(true); // P2 holds sole slot
        const oBefore = p2Pre.ctx.oscillators.length;
        const bBefore = p2Pre.ctx.bufferSources.length;
        expect(p2Pre.engine.playSlagContagion(6, depth)).toBe(true); // P3 preempts P2
        expect(p2Pre.engine.getTelemetry().playedCount).toBe(2);
        const newOscs = p2Pre.ctx.oscillators.slice(oBefore);
        const newBufs = p2Pre.ctx.bufferSources.slice(bBefore);
        expect(newOscs.length).toBe(4);
        expect(newBufs.length).toBe(2);
        expect(newOscs[3]!.type).toBe('triangle');
        expect(getConnectedFilter(newOscs[3]!)?.type).toBe('bandpass');
        p2Pre.engine.dispose();
      }

      // D. Cluster at chainDepth=4 is P3: does NOT preempt equal P3 playOverheat(true)
      const p3Eq = createUnlockedHarness({ maxVoices: 1, seed: 0x549410 });
      expect(p3Eq.engine.playOverheat(true)).toBe(true); // P3 holds sole slot
      const oBeforeP3Eq = p3Eq.ctx.oscillators.length;
      const playedP3EqBefore = p3Eq.engine.getTelemetry().playedCount;
      expect(p3Eq.engine.playSlagContagion(6, 4)).toBe(false);
      expect(p3Eq.engine.getTelemetry().playedCount).toBe(playedP3EqBefore);
      expect(p3Eq.ctx.oscillators.slice(oBeforeP3Eq).length).toBe(0);
      p3Eq.engine.dispose();

      // E. Cluster at chainDepth=4 is P3: does NOT preempt P4 playEmergencyBulkhead / playBossSpawn
      const p4 = createUnlockedHarness({ maxVoices: 1, seed: 0x549411 });
      expect(p4.engine.playEmergencyBulkhead(132)).toBe(true); // P4 holds sole slot
      const oBeforeP4 = p4.ctx.oscillators.length;
      const playedP4Before = p4.engine.getTelemetry().playedCount;
      expect(p4.engine.playSlagContagion(6, 4)).toBe(false);
      expect(p4.engine.getTelemetry().playedCount).toBe(playedP4Before);
      expect(p4.ctx.oscillators.slice(oBeforeP4).length).toBe(0);
      p4.engine.dispose();

      // F. Sustained storm stays within MAX_VOICES with 100% node disconnect
      const storm = createUnlockedHarness({ seed: 0x549412 });
      for (let i = 0; i < 40; i += 1) {
        storm.ctx.advanceTime(0.095);
        storm.engine.consumeSimEvents([
          makeSlagContagionEvent({
            x: 80 + (i % 5) * 90,
            targetCount: 4 + (i % 3),
            chainDepth: 1 + (i % 4),
          }),
        ]);
        expect(storm.engine.getTelemetry().activeVoices).toBeLessThanOrEqual(MAX_VOICES);
      }
      storm.ctx.triggerAllEnded();
      expect(storm.engine.getTelemetry().activeVoices).toBe(0);
      for (const node of storm.ctx.allVoiceNodes) {
        expect(node.disconnectCount).toBeGreaterThanOrEqual(1);
      }
      storm.engine.dispose();
    });
  });

  describe('5. consumeSimEvents batch coalescing parity, 6-permutation order-independence, & pairwise distinct 24-variant signatures', () => {
    it('is 100% order-independent across all 6 permutations of [A(t=2,d=1,x=110), B(t=4,d=4,x=450), C(t=6,d=2,x=NaN)], pans to x=450, and matches direct playSlagContagion(6, 4) bit-for-bit', async () => {
      const eA = makeSlagContagionEvent({ x: 110, targetCount: 2, chainDepth: 1 });
      const eB = makeSlagContagionEvent({ x: 450, targetCount: 4, chainDepth: 4 });
      const eC = makeSlagContagionEvent({ x: Number.NaN, targetCount: 6, chainDepth: 2 });

      const directRef = captureIsolated((e) => e.playSlagContagion(6, 4), 0x549501).snap;
      const expectedRefSnap = captureEventIsolated(
        [makeSlagContagionEvent({ x: 450, targetCount: 6, chainDepth: 4 })],
        0x549501,
      ).snap;
      const expectedRefSha = await sha256Json(expectedRefSnap);
      const expectedDirectOscNoiseSha = await sha256Json({
        oscs: directRef.oscs,
        noises: directRef.noises,
      });

      const perms = all6Perms(eA, eB, eC);
      for (let p = 0; p < perms.length; p += 1) {
        const h = createUnlockedHarness({ seed: 0x549501 });
        const spy = vi.spyOn(h.engine, 'playSlagContagion');
        h.engine.consumeSimEvents(perms[p]!);
        const snap = sliceVoiceSnapshot(h.ctx, h.ctx.oscillators.length > 0, 0, 0, 0);
        const tel = h.engine.getTelemetry();
        h.engine.dispose();

        expect(spy, `perm=${p}: exact 2-arg call`).toHaveBeenCalledTimes(1);
        expect(spy, `perm=${p}: coalesced max (6, 4)`).toHaveBeenCalledWith(6, 4);
        expect(snap.oscs.length, `perm=${p}: 4 oscs at (6, 4)`).toBe(4);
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
          `perm=${p}: direct playSlagContagion(6, 4) === batched osc/noise parity`,
        ).toBe(expectedDirectOscNoiseSha);
      }

      // Single x=NaN stays centered (0 panners, no throw) with 4-osc crystalline overtone active
      const singleNaN = captureEventIsolated(
        [makeSlagContagionEvent({ x: Number.NaN, targetCount: 6, chainDepth: 4 })],
        0x549501,
      );
      expect(singleNaN.snap.oscs.length).toBe(4);
      expect(singleNaN.snap.noises.length).toBe(2);
      expect(singleNaN.snap.pans.length).toBe(0);
      expect(await sha256Json(singleNaN.snap)).toBe(await sha256Json(directRef));
    });

    it('produces pairwise distinct acoustic SHA-256 signatures across all 24 (targetCount=1..6 x chainDepth=1..4) combinations, stays distinct from sibling cues, and preserves threshold gating in multi-event batches', async () => {
      const seed = 0x549502;
      const digests = new Set<string>();
      for (const targetCount of [1, 2, 3, 4, 5, 6] as const) {
        for (const depth of [1, 2, 3, 4] as const) {
          const snap = captureIsolated((e) => e.playSlagContagion(targetCount, depth), seed).snap;
          const digest = await sha256Json(snap);
          expect(digests.has(digest), `(${targetCount},${depth}) unique digest`).toBe(false);
          digests.add(digest);
        }
      }
      expect(digests.size).toBe(24);

      // Distinct from sibling cluster cues
      const contagionMaxSha = await sha256Json(
        captureIsolated((e) => e.playSlagContagion(6, 4), seed).snap,
      );
      const capacitorSha = await sha256Json(
        captureIsolated((e) => e.playCapacitorStrike(6), seed).snap,
      );
      const cinderSha = await sha256Json(
        captureIsolated((e) => e.playCinderletDetonate(6), seed).snap,
      );
      const trenchSha = await sha256Json(captureIsolated((e) => e.playTrenchSpike(6), seed).snap);
      expect(contagionMaxSha).not.toBe(capacitorSha);
      expect(contagionMaxSha).not.toBe(cinderSha);
      expect(contagionMaxSha).not.toBe(trenchSha);

      // Multi-event batch strictly below threshold (targetCount <= 3) stays 3-osc baseline
      const belowBatch = captureEventIsolated(
        [
          makeSlagContagionEvent({ x: 140, targetCount: 1, chainDepth: 2 }),
          makeSlagContagionEvent({ x: 400, targetCount: 3, chainDepth: 4 }),
          makeSlagContagionEvent({ x: 260, targetCount: 2, chainDepth: 3 }),
        ],
        seed,
      );
      expect(belowBatch.snap.oscs.length).toBe(3);
      expect(belowBatch.snap.noises.length).toBe(2);
      expect(belowBatch.snap.pans[0]!).toBeCloseTo(computeSpatialPan(400), 6);

      // Adding one targetCount=4 event upgrades the coalesced batch to 4 oscs
      const crossBatch = captureEventIsolated(
        [
          makeSlagContagionEvent({ x: 140, targetCount: 1, chainDepth: 2 }),
          makeSlagContagionEvent({ x: 400, targetCount: 3, chainDepth: 4 }),
          makeSlagContagionEvent({ x: 200, targetCount: 4, chainDepth: 1 }),
        ],
        seed,
      );
      expect(crossBatch.snap.oscs.length).toBe(4);
      expect(crossBatch.snap.noises.length).toBe(2);
      expect(crossBatch.snap.pans[0]!).toBeCloseTo(computeSpatialPan(200), 6);
    });
  });

  describe('6. Static signature lock, zero-GC pooling, & terminology hygiene on src/audio/soundEngine.ts', () => {
    it('locks exact 2-arg playSlagContagion signature, zero-GC scratch pooling, unchanged coalesceSlot routing, and zero forbidden terminology', () => {
      const soundSrc = readFileSync(resolve(process.cwd(), 'src/audio/soundEngine.ts'), 'utf8');

      // Exact 2-arg signature preserved
      expect(soundSrc).toContain(
        '\n  playSlagContagion(targetCount?: number, chainDepth?: number): boolean {',
      );

      const contagionBody = extractMethodBody(soundSrc, 'playSlagContagion(');
      expect(contagionBody).toContain('Math.trunc(clampedTargets)');
      expect(contagionBody).toContain('s.t[4]');
      expect(contagionBody).toContain('s.t[3]');
      expect(contagionBody).toContain('s.n[2]');
      expect(contagionBody).toMatch(/putFilteredTone\(\s*s,\s*3,/);

      // Zero extra PRNG steps (exact 1 call to this.p(), zero calls to nextPitchFactor/nextRandom)
      const pitchCalls = contagionBody.match(/this\.p\(\)/g) ?? [];
      expect(pitchCalls.length).toBe(1);
      expect(contagionBody).not.toContain('nextPitchFactor');
      expect(contagionBody).not.toContain('nextRandom');

      // Zero-GC discipline
      expect(contagionBody).not.toMatch(/this\.renderVoice\s*\(\s*\[/);
      expect(contagionBody).not.toMatch(/this\.renderVoice\s*\([^)]*,\s*\[/);
      expect(contagionBody).not.toMatch(/\.push\s*\(\s*\{/);
      expect(contagionBody).not.toMatch(/\bfilter\s*:\s*\{/);
      expect(contagionBody).not.toMatch(/=>/);
      expect(contagionBody).not.toMatch(/\bfunction\b/);
      expect(contagionBody).not.toContain('`');
      expect(contagionBody).not.toMatch(/\bany\b/);
      expect(contagionBody).not.toMatch(/\bfor\s*\([^)]*\bof\b/);
      expect(contagionBody).not.toMatch(/new\s+(?:Array|Set|Map|Object)\b/);

      // Unchanged consumeSimEvents routing
      const consumeBody = extractMethodBody(soundSrc, 'consumeSimEvents(');
      expect(consumeBody).toContain("case 'slag_contagion':");
      expect(consumeBody).toContain('coalesceSlot(sc, 4, event.targetCount, event.x);');
      expect(consumeBody).toContain(
        'this.playSlagContagion(bv[4]!, maxSlagContagionChainDepth);',
      );

      // Forbidden terminology check across entire src/audio/soundEngine.ts
      const forbiddenStandaloneOrZombie = /(?:^|[^a-z])waves?(?:[^a-z]|$)|\bzombies?\b|僵尸|丧尸/i;
      const forbiddenCamelWave =
        /\b[wW]aves?(?!Shaper)[A-Z0-9_]|[a-z](?<!Periodic)Waves?(?!Shaper)(?![a-z])/;
      expect(forbiddenStandaloneOrZombie.test(soundSrc)).toBe(false);
      expect(forbiddenCamelWave.test(soundSrc)).toBe(false);
    });
  });
});
