import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CAPACITOR_STRIKE_THROTTLE_MS,
  MAX_VOICES,
  ProceduralSoundEngine,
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
  type ArcChainEvent,
  type Asher,
  type CapacitorStrikeEvent,
  type SimEvent,
  type SimState,
  type TideConfig,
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
  options: { maxVoices?: number; seed?: number; sampleRate?: number; startTimeSec?: number } = {},
) {
  const ctx = new MockAudioContext(options.sampleRate ?? 44100);
  if (options.startTimeSec !== undefined) {
    ctx.currentTime = options.startTimeSec;
  }
  const engine = new ProceduralSoundEngine({
    contextFactory: () => ctx,
    maxVoices: options.maxVoices,
    seed: options.seed ?? 0x548001,
  });
  engine.unlock();
  ctx.markGraphInitialized();
  return { ctx, engine };
}

function captureIsolated(
  fn: (engine: ProceduralSoundEngine, ctx: MockAudioContext) => boolean,
  seed = 0x548001,
  sampleRate = 44100,
): { readonly snap: VoiceSnapshot; readonly ctx: MockAudioContext } {
  const { ctx, engine } = createUnlockedHarness({ seed, sampleRate });
  const played = fn(engine, ctx);
  const snap = sliceVoiceSnapshot(ctx, played, 0, 0, 0);
  engine.dispose();
  return { snap, ctx };
}

function captureEventIsolated(
  events: readonly SimEvent[],
  seed = 0x548001,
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
  bandMinHz = 1720,
  bandMaxHz = 2980,
  durationSec = 0.2,
): {
  readonly peakAbs: number;
  readonly rms: number;
  readonly hasNonFinite: boolean;
  readonly teslaBandPower: number;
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

  // Measure high-voltage Tesla crystalline harmonic chime band during [28ms..140ms]
  const winStart = Math.floor(0.028 * sr);
  const winEnd = Math.min(totalSamples, Math.floor(0.14 * sr));
  const winLen = Math.max(16, winEnd - winStart);
  const taperSamples = Math.max(1, Math.min(Math.floor(0.004 * sr), Math.floor(winLen / 4)));
  let teslaBandPower = 0;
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
    teslaBandPower += (re * re + im * im) / (winLen * winLen);
  }

  return {
    peakAbs,
    rms: Math.sqrt(sumSq / totalSamples),
    hasNonFinite,
    teslaBandPower,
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
    name: `M5-48 蓄荷链雷第 ${tide} 潮`,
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
    x: TURRET_X,
    y: DEFENSE_LINE_Y - 140,
    vx: 0,
    vy: 0,
    radius: 16,
    hp: 3000,
    maxHp: 3000,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0,
    speed: 0,
    contactDamage: 10,
    reward: 10,
    isBoss: false,
    formIndex: 0,
    hitFlashMs: 0,
    ...overrides,
  };
}

function makeCapacitorStrikeEvent(
  overrides: Partial<CapacitorStrikeEvent> = {},
): CapacitorStrikeEvent {
  return {
    type: 'capacitor_strike',
    tick: 20,
    x: TURRET_X,
    y: DEFENSE_LINE_Y - 140,
    radiusPx: 140,
    damage: 42,
    hopCount: 4,
    stunnedCount: 2,
    ...overrides,
  };
}

function makeArcChainEvent(
  arcSource: ArcChainEvent['arcSource'],
  viaPylon = false,
): ArcChainEvent {
  return {
    type: 'arc_chain',
    tick: 20,
    fromX: TURRET_X,
    fromY: DEFENSE_LINE_Y - 200,
    toX: TURRET_X + 20,
    toY: DEFENSE_LINE_Y - 140,
    damage: 30,
    viaPylon,
    arcSource,
  };
}

function assertBaselineLayersMatchFormula(
  snap: VoiceSnapshot,
  clampedHops: number,
  expectedOscCount: number,
): number {
  const hopNorm = (clampedHops - 1) / 5;
  const stepScale = 1.0 + (clampedHops - 1) * 0.095;
  const gainScale = 0.84 + hopNorm * 0.22;

  expect(snap.played).toBe(true);
  expect(snap.oscs.length).toBe(expectedOscCount);
  expect(snap.noises.length).toBe(2);

  // Tone 0: square BP 2680*stepScale -> 740*stepScale, 0.052s, attack 0.001, gain 0.135*gainScale
  const t0 = snap.oscs[0]!;
  expect(t0.type).toBe('square');
  expect(t0.startedAt).toBeCloseTo(1.0, 6);
  const pitch = t0.freqOps[0]!.value / (2680 * stepScale);
  expect(pitch).toBeGreaterThanOrEqual(0.95);
  expect(pitch).toBeLessThanOrEqual(1.05);
  expect(t0.freqOps[1]!.value).toBeCloseTo(740 * stepScale * pitch, 6);
  expect(t0.filter?.type).toBe('bandpass');
  expect(t0.filter?.qOps[0]!.value).toBeCloseTo(3.2, 6);
  expect(t0.filter?.freqOps[0]!.value).toBeCloseTo(3100 * stepScale * pitch, 6);
  expect(t0.filter?.freqOps[1]!.value).toBeCloseTo(1250 * stepScale * pitch, 6);
  expect(getPeakGainFromOps(t0.gainOps)).toBeCloseTo(0.135 * gainScale, 6);
  expect(getDurationFromOps(t0.gainOps)).toBeCloseTo(0.052, 6);

  // Tone 1: sawtooth HP 1540*stepScale -> 2280*stepScale, +24ms, 0.072 + hopNorm*0.032
  const t1 = snap.oscs[1]!;
  expect(t1.type).toBe('sawtooth');
  expect(t1.startedAt).toBeCloseTo(1.024, 6);
  expect(t1.freqOps[0]!.value).toBeCloseTo(1540 * stepScale * pitch, 6);
  expect(t1.freqOps[1]!.value).toBeCloseTo(2280 * stepScale * pitch, 6);
  expect(t1.filter?.type).toBe('highpass');
  expect(t1.filter?.qOps[0]!.value).toBeCloseTo(2.0, 6);
  expect(t1.filter?.freqOps[0]!.value).toBeCloseTo(1180 * stepScale * pitch, 6);
  expect(t1.filter?.freqOps.length).toBe(1);
  expect(getPeakGainFromOps(t1.gainOps)).toBeCloseTo((0.095 + hopNorm * 0.04) * gainScale, 6);
  expect(getDurationFromOps(t1.gainOps)).toBeCloseTo(0.072 + hopNorm * 0.032, 6);

  // Noise 0: white HP 4400*stepScale -> 2600*stepScale, Q=2.4, t=0, 0.036s
  const n0 = snap.noises[0]!;
  expect(n0.color).toBe('white');
  expect(n0.startedAt).toBeCloseTo(1.0, 6);
  expect(n0.filter?.type).toBe('highpass');
  expect(n0.filter?.qOps[0]!.value).toBeCloseTo(2.4, 6);
  expect(n0.filter?.freqOps[0]!.value).toBeCloseTo(4400 * stepScale * pitch, 6);
  expect(n0.filter?.freqOps[1]!.value).toBeCloseTo(2600 * stepScale * pitch, 6);
  expect(getPeakGainFromOps(n0.gainOps)).toBeCloseTo(0.13 * gainScale, 6);
  expect(getDurationFromOps(n0.gainOps)).toBeCloseTo(0.036, 6);

  // Noise 1: white BP 3600*stepScale -> 1950*stepScale, Q=3.8, +28ms, 0.078 + hopNorm*0.042
  const n1 = snap.noises[1]!;
  expect(n1.color).toBe('white');
  expect(n1.startedAt).toBeCloseTo(1.028, 6);
  expect(n1.filter?.type).toBe('bandpass');
  expect(n1.filter?.qOps[0]!.value).toBeCloseTo(3.8, 6);
  expect(n1.filter?.freqOps[0]!.value).toBeCloseTo(3600 * stepScale * pitch, 6);
  expect(n1.filter?.freqOps[1]!.value).toBeCloseTo(1950 * stepScale * pitch, 6);
  expect(getPeakGainFromOps(n1.gainOps)).toBeCloseTo((0.095 + hopNorm * 0.04) * gainScale, 6);
  expect(getDurationFromOps(n1.gainOps)).toBeCloseTo(0.078 + hopNorm * 0.042, 6);

  return pitch;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('M5-48 #31 capacitor_strike multi-hop chain (hopCount >= 4) Tesla crystalline harmonic chime audio', () => {
  describe('1. Bit-exact SHA-256 baseline locks when hopCount < 4 or invalid', () => {
    it('keeps hopCount = 1, 2, 3, 3.9, 3.99 strictly 2-osc + 2-noise baseline with exact formula parity & direct === consumeSimEvents SHA-256 parity', async () => {
      for (const hopCount of [1, 2, 3, 3.9, 3.99] as const) {
        const direct = captureIsolated((e) => e.playCapacitorStrike(hopCount), 0x548101);
        assertBaselineLayersMatchFormula(direct.snap, hopCount, 2);

        const evRes = captureEventIsolated(
          [makeCapacitorStrikeEvent({ x: TURRET_X, hopCount })],
          0x548101,
        );
        expect(evRes.snap.oscs.length, `hopCount=${hopCount} event oscs`).toBe(2);
        expect(evRes.snap.noises.length, `hopCount=${hopCount} event noises`).toBe(2);
        expect(
          await sha256Json(evRes.snap),
          `hopCount=${hopCount} direct === consumeSimEvents SHA-256`,
        ).toBe(await sha256Json(direct.snap));
      }
    });

    it('sanitizes undefined, NaN, +/-Infinity, -2, 0, -0, and non-numeric hopCount to 100% SHA-256 bit-identical playCapacitorStrike(1) baseline with zero extra PRNG steps', async () => {
      const ref1 = captureIsolated((e) => e.playCapacitorStrike(1), 0x548102);
      assertBaselineLayersMatchFormula(ref1.snap, 1, 2);
      const ref1Sha = await sha256Json(ref1.snap);

      const refChain = createUnlockedHarness({ seed: 0x548102 });
      expect(refChain.engine.playCapacitorStrike(1)).toBe(true);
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
        readonly hopCount: number | undefined;
      }> = [
        { label: 'undefined', hopCount: undefined },
        { label: 'NaN', hopCount: Number.NaN },
        { label: '+Infinity', hopCount: Number.POSITIVE_INFINITY },
        { label: '-Infinity', hopCount: Number.NEGATIVE_INFINITY },
        { label: '-2', hopCount: -2 },
        { label: '0', hopCount: 0 },
        { label: '-0', hopCount: -0 },
        { label: '"5" as number', hopCount: '5' as unknown as number },
      ];

      for (const tc of invalidInputs) {
        const direct = captureIsolated((e) => e.playCapacitorStrike(tc.hopCount), 0x548102);
        expect(direct.snap.oscs.length, `direct ${tc.label}`).toBe(2);
        expect(direct.snap.noises.length, `direct ${tc.label}`).toBe(2);
        expect(await sha256Json(direct.snap), `direct ${tc.label} SHA-256`).toBe(ref1Sha);

        const evRes = captureEventIsolated(
          [makeCapacitorStrikeEvent({ x: TURRET_X, hopCount: tc.hopCount as number })],
          0x548102,
        );
        expect(evRes.playedCount, `event ${tc.label} plays fallback 1`).toBe(1);
        expect(evRes.snap.oscs.length, `event ${tc.label} oscs`).toBe(2);
        expect(evRes.snap.noises.length, `event ${tc.label} noises`).toBe(2);
        expect(await sha256Json(evRes.snap), `event ${tc.label} SHA-256`).toBe(ref1Sha);

        const chain = createUnlockedHarness({ seed: 0x548102 });
        expect(chain.engine.playCapacitorStrike(tc.hopCount)).toBe(true);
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

  describe('2. Staggered (+26ms) 3rd high-voltage Tesla crystalline harmonic chime (hopCount = 4..6), escalation, truncation, duration invariance, & scratch hygiene', () => {
    it('appends exact +1 staggered (+26ms) triangle bandpass Tesla crystalline harmonic chime (3 oscs, 2 noises) while keeping Tone 0..1 & Noise 0..1 bit-identical to baseline formula across hopCount = 4..6', async () => {
      for (const hopCount of [4, 5, 6] as const) {
        const hopNorm = (hopCount - 1) / 5;
        const gainScale = 0.84 + hopNorm * 0.22;
        const clusterNorm = (hopCount - 4) / 2;

        const direct = captureIsolated((e) => e.playCapacitorStrike(hopCount), 0x548201);
        const pitch = assertBaselineLayersMatchFormula(direct.snap, hopCount, 3);

        const evRes = captureEventIsolated(
          [makeCapacitorStrikeEvent({ x: TURRET_X, hopCount })],
          0x548201,
        );
        expect(
          await sha256Json(evRes.snap),
          `hopCount=${hopCount} direct === consumeSimEvents SHA-256`,
        ).toBe(await sha256Json(direct.snap));

        const chimeOsc = direct.snap.oscs[2]!;
        expect(chimeOsc.type).toBe('triangle');
        expect(chimeOsc.startedAt).toBeCloseTo(1.0 + 0.026, 6);
        expect(chimeOsc.startedAt! - direct.snap.oscs[0]!.startedAt!).toBeCloseTo(0.026, 6);
        expect(chimeOsc.freqOps.length).toBe(2);
        expect(chimeOsc.freqOps[0]!.value).toBeCloseTo((2420 + clusterNorm * 420) * pitch, 6);
        expect(chimeOsc.freqOps[1]!.value).toBeCloseTo((1740 + clusterNorm * 300) * pitch, 6);
        // Downward crystalline resonance contrasts rising Tone 1 sawtooth arc
        expect(chimeOsc.freqOps[1]!.value).toBeLessThan(chimeOsc.freqOps[0]!.value);
        expect(direct.snap.oscs[1]!.freqOps[1]!.value).toBeGreaterThan(
          direct.snap.oscs[1]!.freqOps[0]!.value,
        );
        expect(chimeOsc.freqOps[0]!.value).toBeLessThanOrEqual(2840 * 1.05 + 1e-6);
        expect(chimeOsc.freqOps[0]!.value).toBeLessThanOrEqual(8000);

        // Bandpass filter sweeping (2780..3260) -> (1920..2260) * pitch with Q = 5.0..5.9
        expect(chimeOsc.filter).not.toBeNull();
        expect(chimeOsc.filter!.type).toBe('bandpass');
        expect(chimeOsc.filter!.qOps[0]!.value).toBeCloseTo(5.0 + clusterNorm * 0.9, 6);
        expect(chimeOsc.filter!.freqOps.length).toBe(2);
        expect(chimeOsc.filter!.freqOps[0]!.value).toBeCloseTo(
          (2780 + clusterNorm * 480) * pitch,
          6,
        );
        expect(chimeOsc.filter!.freqOps[1]!.value).toBeCloseTo(
          (1920 + clusterNorm * 340) * pitch,
          6,
        );

        // Clean ADR envelope: 1ms attack, 5ms linear tail to 0, exact gain & duration, <= 0.24 cap
        const gOps = chimeOsc.gainOps!;
        expect(gOps.length).toBe(4);
        expect(gOps[0]!.op).toBe('set');
        expect(gOps[0]!.value).toBe(0);
        expect(gOps[0]!.time).toBeCloseTo(1.026, 6);
        expect(gOps[1]!.op).toBe('lin');
        expect(gOps[1]!.time - gOps[0]!.time).toBeCloseTo(0.001, 6);
        expect(gOps[1]!.value).toBeCloseTo((0.062 + clusterNorm * 0.024) * gainScale, 6);
        expect(gOps[1]!.value).toBeLessThanOrEqual(0.24);
        expect(gOps[2]!.op).toBe('exp');
        expect(gOps[3]!.op).toBe('lin');
        expect(gOps[3]!.value).toBe(0);
        expect(gOps[3]!.time - gOps[2]!.time).toBeCloseTo(0.005, 5);
        expect(getDurationFromOps(gOps)).toBeCloseTo(0.088 + clusterNorm * 0.024, 6);
      }
    });

    it('escalates strictly across hopCount 4 < 5 < 6 (startFreq, endFreq, filterStart, filterEnd, Q, duration, gain), respects truncation boundary 3.99 vs 4.0 & 4.9 tier parity, and plateaus 6 === 7 === 25 === Number.MAX_VALUE', async () => {
      const tiers = [4, 5, 6] as const;
      const snaps = tiers.map(
        (hopCount) => captureIsolated((e) => e.playCapacitorStrike(hopCount), 0x548202).snap,
      );

      let prevStartHz = 0;
      let prevEndHz = 0;
      let prevFltStartHz = 0;
      let prevFltEndHz = 0;
      let prevQ = 0;
      let prevDur = 0;
      let prevPeakGain = 0;

      for (let i = 0; i < tiers.length; i += 1) {
        const chimeOsc = snaps[i]!.oscs[2]!;
        const startHz = chimeOsc.freqOps[0]!.value;
        const endHz = chimeOsc.freqOps[1]!.value;
        const fltStartHz = chimeOsc.filter!.freqOps[0]!.value;
        const fltEndHz = chimeOsc.filter!.freqOps[1]!.value;
        const q = chimeOsc.filter!.qOps[0]!.value;
        const dur = getDurationFromOps(chimeOsc.gainOps);
        const peakGain = getPeakGainFromOps(chimeOsc.gainOps);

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

      // Truncation boundary: 3.99 -> 2 oscs (baseline), 4.0 -> 3 oscs (cluster tier 4)
      const belowBoundary = captureIsolated((e) => e.playCapacitorStrike(3.99), 0x548202).snap;
      expect(belowBoundary.oscs.length).toBe(2);
      expect(snaps[0]!.oscs.length).toBe(3);

      // Fractional 4.9 truncates clusterHops -> 4 (identical clusterNorm=0 freq/filter/Q/duration as 4),
      // while hopNorm smoothly scales gainScale between 4 and 5
      const frac49 = captureIsolated((e) => e.playCapacitorStrike(4.9), 0x548202).snap;
      expect(frac49.oscs.length).toBe(3);
      expect(frac49.oscs[2]!.freqOps[0]!.value).toBeCloseTo(snaps[0]!.oscs[2]!.freqOps[0]!.value, 9);
      expect(frac49.oscs[2]!.freqOps[1]!.value).toBeCloseTo(snaps[0]!.oscs[2]!.freqOps[1]!.value, 9);
      expect(frac49.oscs[2]!.filter!.freqOps[0]!.value).toBeCloseTo(
        snaps[0]!.oscs[2]!.filter!.freqOps[0]!.value,
        9,
      );
      expect(frac49.oscs[2]!.filter!.freqOps[1]!.value).toBeCloseTo(
        snaps[0]!.oscs[2]!.filter!.freqOps[1]!.value,
        9,
      );
      expect(frac49.oscs[2]!.filter!.qOps[0]!.value).toBeCloseTo(
        snaps[0]!.oscs[2]!.filter!.qOps[0]!.value,
        9,
      );
      expect(getDurationFromOps(frac49.oscs[2]!.gainOps)).toBeCloseTo(
        getDurationFromOps(snaps[0]!.oscs[2]!.gainOps),
        9,
      );
      expect(getPeakGainFromOps(frac49.oscs[2]!.gainOps)).toBeGreaterThan(
        getPeakGainFromOps(snaps[0]!.oscs[2]!.gainOps),
      );
      expect(getPeakGainFromOps(frac49.oscs[2]!.gainOps)).toBeLessThan(
        getPeakGainFromOps(snaps[1]!.oscs[2]!.gainOps),
      );

      // Exact saturation plateau: 6 === 7 === 25 === Number.MAX_VALUE
      const tier6Sha = await sha256Json(snaps[2]!);
      for (const highHops of [7, 25, 999, Number.MAX_VALUE]) {
        const highSnap = captureIsolated((e) => e.playCapacitorStrike(highHops), 0x548202).snap;
        expect(highSnap.oscs.length, `hops=${highHops}`).toBe(3);
        expect(await sha256Json(highSnap), `plateau hops=${highHops}`).toBe(tier6Sha);
      }
    });

    it('guarantees ZERO duration overshoot past baseline Noise 1 (0.028 + 0.078 + hopNorm * 0.042) and total duration <= 0.42s across ALL hopCount = 4..6', () => {
      for (const hopCount of [4, 4.5, 5, 5.99, 6] as const) {
        const hopNorm = (hopCount - 1) / 5;
        const expectedNoise1End = 1.0 + 0.028 + 0.078 + hopNorm * 0.042;

        const snap = captureIsolated((e) => e.playCapacitorStrike(hopCount), 0x548203).snap;
        const noise1 = snap.noises[1]!;
        const chimeOsc = snap.oscs[2]!;

        const noise1EnvEnd = noise1.gainOps![noise1.gainOps!.length - 1]!.time;
        const chimeEnvEnd = chimeOsc.gainOps![chimeOsc.gainOps!.length - 1]!.time;

        expect(noise1EnvEnd).toBeCloseTo(expectedNoise1End, 6);
        // Worst-case hopCount=6: Tone 2 ends at 0.026 + 0.112 = 0.138s vs Noise 1 0.148s (10.0ms margin!)
        expect(
          noise1EnvEnd - chimeEnvEnd,
          `hopCount=${hopCount}: Tone 2 envelope ends strictly before Noise 1`,
        ).toBeGreaterThanOrEqual(0.01 - 1e-6);
        expect(
          noise1.stoppedAt! - chimeOsc.stoppedAt!,
          `hopCount=${hopCount}: Tone 2 stop strictly before Noise 1 stop`,
        ).toBeGreaterThanOrEqual(0.01 - 1e-6);

        const env = measureEnvelopePeak(snap, 1.0);
        expect(env.totalDurationSec, `hopCount=${hopCount} total duration <= 0.42s`).toBeLessThanOrEqual(
          0.42,
        );
        expect(env.totalDurationSec).toBeCloseTo(0.028 + 0.078 + hopNorm * 0.042, 6);
      }
    });

    it('consumes ZERO extra PRNG steps vs baseline, overwrites dirty scratch slot 2 cleanly, and leaks ZERO stale scratch into subsequent 2-tone & 3-tone unfiltered-slot-2 voices', async () => {
      const runSeq = async (firstHops: number) => {
        const h = createUnlockedHarness({ seed: 0x548204 });
        const internal = h.engine as unknown as {
          rngState: number;
          s: {
            a: Array<{ sustainSec?: number }>;
            b: Array<{ midHz?: number; midRatio?: number }>;
          };
        };
        // Pre-dirty toneScratchPool[2] & toneFilterScratchPool[2]
        internal.s.a[2]!.sustainSec = 0.05;
        internal.s.b[2]!.midHz = 3100;
        internal.s.b[2]!.midRatio = 0.42;

        const rngBefore = internal.rngState;
        expect(h.engine.playCapacitorStrike(firstHops)).toBe(true);
        const rngAfter = internal.rngState;
        expect(rngAfter).not.toBe(rngBefore);

        const firstSnap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        if (firstHops >= 4) {
          expect(firstSnap.oscs.length).toBe(3);
          // 4 gain ops proves sustainSec was reset to 0 (sustain > 0 would produce 5 ops)
          expect(firstSnap.oscs[2]!.gainOps!.length).toBe(4);
          // 2 filter freq ops proves midHz/midRatio were cleared (midHz would produce 3 ops)
          expect(firstSnap.oscs[2]!.filter!.freqOps.length).toBe(2);
          expect(firstSnap.oscs[2]!.filter!.type).toBe('bandpass');
        }

        // Subsequent 2-tone capacitor strike (hopCount=2) must NOT leak slot 2
        h.ctx.advanceTime(0.15);
        const o1 = h.ctx.oscillators.length;
        const b1 = h.ctx.bufferSources.length;
        const p1 = h.ctx.panners.length;
        const followCap = sliceVoiceSnapshot(
          h.ctx,
          h.engine.playCapacitorStrike(2),
          o1,
          b1,
          p1,
        );

        // Subsequent 3-tone voice using UNFILTERED slot 2 (heavy crit hit) must NOT inherit slot 2 filter
        h.ctx.advanceTime(0.15);
        const o2 = h.ctx.oscillators.length;
        const b2 = h.ctx.bufferSources.length;
        const p2 = h.ctx.panners.length;
        const followCrit = sliceVoiceSnapshot(
          h.ctx,
          h.engine.playHit({ isCrit: true, armorMitigated: false, impactTier: 'heavy' }),
          o2,
          b2,
          p2,
        );

        h.engine.dispose();
        return {
          rngAfter,
          followCapOscs: followCap.oscs.length,
          followCapSha: await sha256Json(followCap),
          followCritOscs: followCrit.oscs.length,
          followCritSlot2Filtered: followCrit.oscs[2]!.filter !== null,
          followCritSha: await sha256Json(followCrit),
        };
      };

      const baseSeq = await runSeq(2);
      expect(baseSeq.followCapOscs).toBe(2);
      expect(baseSeq.followCritOscs).toBe(3);
      expect(baseSeq.followCritSlot2Filtered).toBe(false);

      for (const hops of [1, 3, 4, 5, 6, 25]) {
        const seq = await runSeq(hops);
        expect(seq.rngAfter, `hops=${hops}: identical rngState after call`).toBe(baseSeq.rngAfter);
        expect(seq.followCapOscs, `hops=${hops}: follow-up strike stays 2 oscs`).toBe(2);
        expect(seq.followCapSha, `hops=${hops}: follow-up strike SHA-256`).toBe(
          baseSeq.followCapSha,
        );
        expect(seq.followCritSlot2Filtered, `hops=${hops}: slot 2 filter never leaks`).toBe(false);
        expect(seq.followCritSha, `hops=${hops}: follow-up heavy crit SHA-256`).toBe(
          baseSeq.followCritSha,
        );
      }
    });
  });

  describe('3. Offline RBJ-biquad PCM headroom (< 0.85), envelope ceiling (< 0.85 & < BossDeath), Tesla band lift, Nyquist safety, & ctx.currentTime = 1e9 (#842) safety', () => {
    it('keeps both offline RBJ-biquad PCM peak AND measureEnvelopePeak strictly < 0.85 and < BossDeath with 0 NaN/Inf across hopCount = 1..6 and lifts Tesla crystalline harmonic band power at hopCount >= 4', () => {
      const seed = 0x548301;
      const bossDeathSnap = captureIsolated((e) => e.playBossDeathExplosion(), seed).snap;
      const bossDeathEnv = measureEnvelopePeak(bossDeathSnap, 1.0);
      const bandPowers: Record<number, number> = {};

      for (const hopCount of [1, 2, 3, 4, 5, 6] as const) {
        const h = createUnlockedHarness({ seed });
        const played = h.engine.playCapacitorStrike(hopCount);
        const snap = sliceVoiceSnapshot(h.ctx, played, 0, 0, 0);
        expect(snap.oscs.length, `hopCount=${hopCount} osc count`).toBe(hopCount >= 4 ? 3 : 2);
        const env = measureEnvelopePeak(snap, 1.0);
        expect(env.peak, `hopCount=${hopCount} envelope peak audible`).toBeGreaterThan(0.18);
        expect(env.peak, `hopCount=${hopCount} envelope peak < 0.85`).toBeLessThan(0.85);
        expect(env.peak, `hopCount=${hopCount} envelope peak < BossDeath`).toBeLessThan(
          bossDeathEnv.peak,
        );
        expect(env.totalDurationSec, `hopCount=${hopCount} duration <= 0.42s`).toBeLessThanOrEqual(
          0.42,
        );

        const pcm = renderVoiceOffline(h.ctx, 1.0, 1720, 2980);
        h.engine.dispose();
        expect(pcm.hasNonFinite, `hopCount=${hopCount} 0 NaN/Inf`).toBe(false);
        expect(pcm.peakAbs, `hopCount=${hopCount} PCM peak audible`).toBeGreaterThan(0.08);
        expect(pcm.peakAbs, `hopCount=${hopCount} PCM peak < 0.85`).toBeLessThan(0.85);
        bandPowers[hopCount] = pcm.teslaBandPower;
      }

      // Unmistakable Tesla crystalline chime lift across 3 -> 4 -> 5 -> 6
      expect(bandPowers[4]!).toBeGreaterThan(bandPowers[3]!);
      expect(bandPowers[5]!).toBeGreaterThan(bandPowers[4]!);
      expect(bandPowers[6]!).toBeGreaterThan(bandPowers[5]!);
    });

    it('stays safely clamped under low sampleRates (8000, 4000, 2000, 1000 Hz) at hopCount=6 with 0 AudioParam violations, clean PCM, and 100% node disconnect', () => {
      for (const sr of [8000, 4000, 2000, 1000] as const) {
        const nyquistCeiling = sr * 0.45 + 1e-3;
        const h = createUnlockedHarness({ seed: 0x548302 + sr, sampleRate: sr });
        expect(h.engine.playCapacitorStrike(6)).toBe(true);
        expect(h.ctx.oscillators.length).toBe(3);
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
          const chimeOsc = h.ctx.oscillators[2]!;
          for (const op of chimeOsc.frequency.ops) {
            expect(op.value).toBeLessThanOrEqual(2840 * 1.05 + 1e-6);
            expect(op.value).toBeLessThan(3600);
          }
          const chimeFlt = getConnectedFilter(chimeOsc);
          expect(chimeFlt).not.toBeNull();
          for (const op of chimeFlt!.frequency.ops) {
            expect(op.value).toBeLessThanOrEqual(3260 * 1.05 + 1e-6);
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

    it('remains completely safe at ctx.currentTime = 1e9 (#842 upper-bound schedule ceiling) across direct play, P2->P1 fade preemption, and cleanup', () => {
      const MAX_SAFE_AUDIO_TIME_SEC = 1e9;
      const MAX_SAFE_SCHEDULE_TIME_SEC = MAX_SAFE_AUDIO_TIME_SEC + 60;

      // (a) Direct playCapacitorStrike(6) at ctx.currentTime = 1e9
      const h = createUnlockedHarness({ seed: 0x548303, startTimeSec: MAX_SAFE_AUDIO_TIME_SEC });
      expect(h.engine.playCapacitorStrike(6)).toBe(true);
      expect(h.ctx.oscillators.length).toBe(3);
      expect(h.ctx.bufferSources.length).toBe(2);
      expect(h.engine.getTelemetry().activeVoices).toBe(1);

      for (const osc of h.ctx.oscillators) {
        expect(Number.isFinite(osc.startedAt)).toBe(true);
        expect(Number.isFinite(osc.stoppedAt)).toBe(true);
        expect(osc.startedAt!).toBeGreaterThanOrEqual(MAX_SAFE_AUDIO_TIME_SEC);
        expect(osc.stoppedAt!).toBeLessThanOrEqual(MAX_SAFE_SCHEDULE_TIME_SEC);
        expect(osc.stoppedAt!).toBeGreaterThan(osc.startedAt!);
      }
      const chimeOsc = h.ctx.oscillators[2]!;
      expect(chimeOsc.startedAt! - h.ctx.oscillators[0]!.startedAt!).toBeCloseTo(0.026, 4);

      h.ctx.triggerAllEnded();
      expect(h.engine.getTelemetry().activeVoices).toBe(0);
      for (const node of h.ctx.allVoiceNodes) {
        expect(node.disconnectCount).toBeGreaterThanOrEqual(1);
      }
      h.engine.dispose();

      // (b) P2 capacitor strike(6) preempting P1 hit at exact ctx.currentTime = 1e9 preserves valid fading voice
      const f = createUnlockedHarness({
        seed: 0x548304,
        maxVoices: 1,
        startTimeSec: MAX_SAFE_AUDIO_TIME_SEC - 0.05,
      });
      expect(
        f.engine.playHit({ isCrit: false, armorMitigated: false, hardness: 0.3, piercedCount: 0 }),
      ).toBe(true);
      f.ctx.currentTime = MAX_SAFE_AUDIO_TIME_SEC;
      const oscBefore = f.ctx.oscillators.length;
      const bufBefore = f.ctx.bufferSources.length;
      expect(f.engine.playCapacitorStrike(6)).toBe(true);
      expect(f.ctx.oscillators.slice(oscBefore).length).toBe(3);
      expect(f.ctx.bufferSources.slice(bufBefore).length).toBe(2);
      expect(f.engine.getTelemetry().activeVoices).toBe(1);
      expect(f.engine.getTelemetry().fadingVoices).toBe(1);
      f.ctx.triggerAllEnded();
      expect(f.engine.getTelemetry().activeVoices).toBe(0);
      expect(f.engine.getTelemetry().fadingVoices).toBe(0);
      f.engine.dispose();
    });
  });

  describe('4. Throttle-first, fail-closed guards, spatial pan, P2 priority preemption, voice cap, & dispose() zero leaks', () => {
    it('enforces throttle-first (CAPACITOR_STRIKE_THROTTLE_MS = 95ms): 0 nodes & 0 PRNG advance while throttled, resumes bit-identically at >= 95ms', async () => {
      expect(CAPACITOR_STRIKE_THROTTLE_MS).toBe(95);

      const spammed = createUnlockedHarness({ seed: 0x548401 });
      const clean = createUnlockedHarness({ seed: 0x548401 });

      expect(spammed.engine.playCapacitorStrike(5)).toBe(true);
      expect(clean.engine.playCapacitorStrike(5)).toBe(true);

      const nodesAfterFirst = spammed.ctx.allVoiceNodes.length;
      const throttledBefore = spammed.engine.getTelemetry().throttledCount;

      for (const dtSec of [0, 0.03, 0.04]) {
        spammed.ctx.advanceTime(dtSec);
        expect(spammed.engine.playCapacitorStrike(6)).toBe(false);
      }
      expect(spammed.ctx.allVoiceNodes.length).toBe(nodesAfterFirst);
      expect(spammed.engine.getTelemetry().throttledCount).toBe(throttledBefore + 3);

      const resumeTime = 1.0 + CAPACITOR_STRIKE_THROTTLE_MS / 1000 + 0.005;
      spammed.ctx.currentTime = resumeTime;
      clean.ctx.currentTime = resumeTime;

      const oS = spammed.ctx.oscillators.length;
      const bS = spammed.ctx.bufferSources.length;
      const pS = spammed.ctx.panners.length;
      const oC = clean.ctx.oscillators.length;
      const bC = clean.ctx.bufferSources.length;
      const pC = clean.ctx.panners.length;

      expect(spammed.engine.playCapacitorStrike(4)).toBe(true);
      expect(clean.engine.playCapacitorStrike(4)).toBe(true);

      const snapS = sliceVoiceSnapshot(spammed.ctx, true, oS, bS, pS);
      const snapC = sliceVoiceSnapshot(clean.ctx, true, oC, bC, pC);
      expect(snapS.oscs.length).toBe(3);
      expect(snapS.noises.length).toBe(2);
      expect(await sha256Json(snapS)).toBe(await sha256Json(snapC));

      spammed.engine.dispose();
      clean.engine.dispose();
    });

    it('fails closed with 0 nodes when headless, locked, muted, masterVolume=0, suspended/closed, or disposed, pans spatially via consumeSimEvents, and disconnects 100% of nodes on dispose()', () => {
      const headless = new ProceduralSoundEngine();
      expect(headless.playCapacitorStrike(6)).toBe(false);
      expect(() =>
        headless.consumeSimEvents([makeCapacitorStrikeEvent({ hopCount: 6 })]),
      ).not.toThrow();
      headless.dispose();

      const ctx = new MockAudioContext(44100);
      const engine = new ProceduralSoundEngine({ contextFactory: () => ctx, seed: 0x548402 });

      // Locked
      expect(engine.playCapacitorStrike(6)).toBe(false);
      expect(ctx.allVoiceNodes.length).toBe(0);

      // Muted
      engine.unlock();
      ctx.markGraphInitialized();
      engine.setMuted(true);
      expect(engine.playCapacitorStrike(6)).toBe(false);
      expect(ctx.allVoiceNodes.length).toBe(0);

      // masterVolume === 0
      engine.setMuted(false);
      engine.setMasterVolume(0);
      expect(engine.playCapacitorStrike(6)).toBe(false);
      expect(ctx.allVoiceNodes.length).toBe(0);

      // Suspended / closed
      engine.setMasterVolume(1);
      ctx.state = 'suspended';
      expect(engine.playCapacitorStrike(6)).toBe(false);
      ctx.state = 'closed';
      expect(engine.playCapacitorStrike(6)).toBe(false);
      expect(ctx.allVoiceNodes.length).toBe(0);

      // Running + spatial pan right
      ctx.state = 'running';
      engine.consumeSimEvents([makeCapacitorStrikeEvent({ x: 430, hopCount: 6 })]);
      expect(ctx.oscillators.length).toBe(3);
      expect(ctx.bufferSources.length).toBe(2);
      expect(ctx.panners.length).toBe(1);
      expect(ctx.panners[0]!.pan.value).toBeCloseTo(computeSpatialPan(430), 6);
      expect(ctx.panners[0]!.pan.value).toBeGreaterThan(0);
      expect(engine.getTelemetry().activeVoices).toBe(1);

      // Spatial pan left after throttle expires
      ctx.advanceTime(0.12);
      engine.consumeSimEvents([makeCapacitorStrikeEvent({ x: 95, hopCount: 4 })]);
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
      expect(engine.playCapacitorStrike(6)).toBe(false);
      expect(ctx.allVoiceNodes.length).toBe(afterDispose);
      expect(() => engine.dispose()).not.toThrow();
    });

    it('preserves P2 voice priority & singleVoice semantics under cluster resonance (with exact pre-call oscillator/noise slice) and stays within MAX_VOICES during sustained chain storms', () => {
      // Cluster (hopCount=6) is P2: preempts P1 playHit and emits EXACTLY 3 oscs + 2 noises
      const p1 = createUnlockedHarness({ maxVoices: 1, seed: 0x548403 });
      expect(
        p1.engine.playHit({ isCrit: false, armorMitigated: false, hardness: 0.3, piercedCount: 0 }),
      ).toBe(true); // P1 holds sole slot
      const oscBefore = p1.ctx.oscillators.length;
      const bufBefore = p1.ctx.bufferSources.length;
      expect(p1.engine.playCapacitorStrike(6)).toBe(true); // P2 preempts P1
      expect(p1.engine.getTelemetry().playedCount).toBe(2);
      expect(p1.ctx.oscillators.slice(oscBefore).length).toBe(3);
      expect(p1.ctx.bufferSources.slice(bufBefore).length).toBe(2);
      expect(p1.ctx.oscillators[oscBefore + 2]!.type).toBe('triangle');
      p1.engine.dispose();

      // Cluster (hopCount=6) is P2: does NOT preempt equal P2 playSlagMineDetonate(false)
      const p2 = createUnlockedHarness({ maxVoices: 1, seed: 0x548404 });
      expect(p2.engine.playSlagMineDetonate(false)).toBe(true); // P2 holds sole slot
      const playedP2Before = p2.engine.getTelemetry().playedCount;
      const oscP2Before = p2.ctx.oscillators.length;
      expect(p2.engine.playCapacitorStrike(6)).toBe(false);
      expect(p2.engine.getTelemetry().playedCount).toBe(playedP2Before);
      expect(p2.ctx.oscillators.length).toBe(oscP2Before);
      p2.engine.dispose();

      // Cluster (hopCount=6) is P2: does NOT preempt P3 playOverheat(true)
      const p3 = createUnlockedHarness({ maxVoices: 1, seed: 0x548405 });
      expect(p3.engine.playOverheat(true)).toBe(true); // P3 holds sole slot
      const playedP3Before = p3.engine.getTelemetry().playedCount;
      expect(p3.engine.playCapacitorStrike(6)).toBe(false);
      expect(p3.engine.getTelemetry().playedCount).toBe(playedP3Before);
      p3.engine.dispose();

      // Cluster (hopCount=6) is P2: does NOT preempt P4 playBossSpawn
      const p4 = createUnlockedHarness({ maxVoices: 1, seed: 0x548406 });
      expect(p4.engine.playBossSpawn('tidebringer-veilcaster')).toBe(true); // P4
      const playedP4Before = p4.engine.getTelemetry().playedCount;
      expect(p4.engine.playCapacitorStrike(6)).toBe(false);
      expect(p4.engine.getTelemetry().playedCount).toBe(playedP4Before);
      p4.engine.dispose();

      // Single-voice self-preemption after throttle window expires
      const selfPre = createUnlockedHarness({ maxVoices: 1, seed: 0x548407 });
      expect(selfPre.engine.playCapacitorStrike(2)).toBe(true);
      selfPre.ctx.advanceTime(0.1); // > 95ms throttle while hop-2 Noise 1 still ringing
      const selfOscBefore = selfPre.ctx.oscillators.length;
      const selfBufBefore = selfPre.ctx.bufferSources.length;
      expect(selfPre.engine.playCapacitorStrike(6)).toBe(true);
      expect(selfPre.ctx.oscillators.slice(selfOscBefore).length).toBe(3);
      expect(selfPre.ctx.bufferSources.slice(selfBufBefore).length).toBe(2);
      expect(selfPre.engine.getTelemetry().activeVoices).toBe(1);
      selfPre.engine.dispose();

      // Sustained storm within MAX_VOICES with 100% node disconnect
      const h = createUnlockedHarness({ seed: 0x548408 });
      for (let i = 0; i < 40; i += 1) {
        h.ctx.advanceTime(0.105);
        h.engine.consumeSimEvents([
          makeCapacitorStrikeEvent({
            x: 80 + (i % 5) * 90,
            hopCount: 4 + (i % 3),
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

  describe('5. consumeSimEvents batch coalescing parity, 6-permutation order-independence, & non-finite sanitization', () => {
    it('is 100% order-independent across all 6 permutations of [A(h=2, x=110), B(h=4, x=450), C(h=6, x=NaN)], pans to x=450, matches direct playCapacitorStrike(6) bit-for-bit, suppresses capacitor arc_chain double-fire, and sanitizes mixed non-finite batches', async () => {
      const eA = makeCapacitorStrikeEvent({ x: 110, hopCount: 2 });
      const eB = makeCapacitorStrikeEvent({ x: 450, hopCount: 4 });
      const eC = makeCapacitorStrikeEvent({ x: Number.NaN, hopCount: 6 });

      const directRef = captureIsolated((e) => e.playCapacitorStrike(6), 0x548501).snap;
      const expectedRefSnap = captureEventIsolated(
        [makeCapacitorStrikeEvent({ x: 450, hopCount: 6 })],
        0x548501,
      ).snap;
      const expectedRefSha = await sha256Json(expectedRefSnap);
      const expectedDirectOscNoiseSha = await sha256Json({
        oscs: directRef.oscs,
        noises: directRef.noises,
      });

      const perms = all6Perms(eA, eB, eC);
      for (let p = 0; p < perms.length; p += 1) {
        const h = createUnlockedHarness({ seed: 0x548501 });
        const spy = vi.spyOn(h.engine, 'playCapacitorStrike');
        const arcSpy = vi.spyOn(h.engine, 'playArcChain');
        h.engine.consumeSimEvents([
          makeArcChainEvent('capacitor', false),
          ...perms[p]!,
          makeArcChainEvent('capacitor', false),
        ]);
        const snap = sliceVoiceSnapshot(h.ctx, h.ctx.oscillators.length > 0, 0, 0, 0);
        const tel = h.engine.getTelemetry();
        h.engine.dispose();

        expect(spy, `perm=${p}: exact 1-arg playCapacitorStrike(6)`).toHaveBeenCalledTimes(1);
        expect(spy, `perm=${p}: coalesced max hopCount=6`).toHaveBeenCalledWith(6);
        expect(arcSpy, `perm=${p}: capacitor arc_chain never double-fires`).not.toHaveBeenCalled();
        expect(snap.oscs.length, `perm=${p}: 3 oscs at hopCount=6`).toBe(3);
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
          `perm=${p}: direct playCapacitorStrike(6) === batched osc/noise parity`,
        ).toBe(expectedDirectOscNoiseSha);
      }

      // Single x=NaN stays centered (0 panners, no throw) with 3-osc cluster chime active
      const singleNaN = captureEventIsolated(
        [makeCapacitorStrikeEvent({ x: Number.NaN, hopCount: 6 })],
        0x548501,
      );
      expect(singleNaN.snap.oscs.length).toBe(3);
      expect(singleNaN.snap.noises.length).toBe(2);
      expect(singleNaN.snap.pans.length).toBe(0);
      expect(await sha256Json(singleNaN.snap)).toBe(await sha256Json(directRef));

      // Single hopCount: NaN plays fallback 1 (2 oscs, bit-identical to playCapacitorStrike(1))
      const ref1Sha = await sha256Json(
        captureIsolated((e) => e.playCapacitorStrike(1), 0x548502).snap,
      );
      const nanSingle = captureEventIsolated(
        [makeCapacitorStrikeEvent({ x: TURRET_X, hopCount: Number.NaN })],
        0x548502,
      );
      expect(nanSingle.playedCount).toBe(1);
      expect(nanSingle.snap.oscs.length).toBe(2);
      expect(await sha256Json(nanSingle.snap)).toBe(ref1Sha);

      // Mixed non-finite or <= 0 hopCount coalesces cleanly to finite cluster hopCount=5
      const ref5Sha = await sha256Json(
        captureIsolated((e) => e.playCapacitorStrike(5), 0x548502).snap,
      );
      for (const batch of [
        [
          makeCapacitorStrikeEvent({ x: TURRET_X, hopCount: Number.NaN }),
          makeCapacitorStrikeEvent({ x: TURRET_X, hopCount: 5 }),
        ],
        [
          makeCapacitorStrikeEvent({ x: TURRET_X, hopCount: 5 }),
          makeCapacitorStrikeEvent({ x: TURRET_X, hopCount: Number.NEGATIVE_INFINITY }),
        ],
        [
          makeCapacitorStrikeEvent({ x: TURRET_X, hopCount: Number.POSITIVE_INFINITY }),
          makeCapacitorStrikeEvent({ x: TURRET_X, hopCount: 5 }),
        ],
        [
          makeCapacitorStrikeEvent({ x: TURRET_X, hopCount: 0 }),
          makeCapacitorStrikeEvent({ x: TURRET_X, hopCount: 5 }),
        ],
        [
          makeCapacitorStrikeEvent({ x: TURRET_X, hopCount: -2 }),
          makeCapacitorStrikeEvent({ x: TURRET_X, hopCount: 5 }),
        ],
      ]) {
        const res = captureEventIsolated(batch, 0x548502);
        expect(res.snap.oscs.length).toBe(3);
        expect(await sha256Json(res.snap)).toBe(ref5Sha);
      }
    });

    it('produces pairwise distinct acoustic SHA-256 signatures across hopCount = 1..6, stays distinct from sibling cues, and preserves threshold gating in multi-event batches', async () => {
      const seed = 0x548503;
      const digests = new Set<string>();
      for (const hopCount of [1, 2, 3, 4, 5, 6] as const) {
        const snap = captureIsolated((e) => e.playCapacitorStrike(hopCount), seed).snap;
        const digest = await sha256Json(snap);
        expect(digests.has(digest), `hopCount=${hopCount} unique digest`).toBe(false);
        digests.add(digest);
      }
      expect(digests.size).toBe(6);

      // Distinct from sibling electrical & cluster cues
      const cap6Sha = await sha256Json(captureIsolated((e) => e.playCapacitorStrike(6), seed).snap);
      const arcSha = await sha256Json(captureIsolated((e) => e.playArcChain(false), seed).snap);
      const mineEmpSha = await sha256Json(
        captureIsolated((e) => e.playSlagMineDetonate(true), seed).snap,
      );
      const spike6Sha = await sha256Json(captureIsolated((e) => e.playTrenchSpike(6), seed).snap);
      expect(cap6Sha).not.toBe(arcSha);
      expect(cap6Sha).not.toBe(mineEmpSha);
      expect(cap6Sha).not.toBe(spike6Sha);

      // Multi-event batch strictly below threshold (< 4) stays 2-osc baseline
      const belowBatch = captureEventIsolated(
        [
          makeCapacitorStrikeEvent({ x: 140, hopCount: 1 }),
          makeCapacitorStrikeEvent({ x: 400, hopCount: 3 }),
          makeCapacitorStrikeEvent({ x: 260, hopCount: 2 }),
        ],
        seed,
      );
      expect(belowBatch.snap.oscs.length).toBe(2);
      expect(belowBatch.snap.noises.length).toBe(2);
      expect(belowBatch.snap.pans[0]!).toBeCloseTo(computeSpatialPan(400), 6);

      // Adding one cluster hopCount=4 event upgrades the coalesced batch to 3 oscs
      const crossBatch = captureEventIsolated(
        [
          makeCapacitorStrikeEvent({ x: 140, hopCount: 1 }),
          makeCapacitorStrikeEvent({ x: 400, hopCount: 3 }),
          makeCapacitorStrikeEvent({ x: 200, hopCount: 4 }),
        ],
        seed,
      );
      expect(crossBatch.snap.oscs.length).toBe(3);
      expect(crossBatch.snap.noises.length).toBe(2);
      expect(crossBatch.snap.pans[0]!).toBeCloseTo(computeSpatialPan(200), 6);
    });
  });

  describe('6. Real stepSim + #31 ballistics-capacitor-strike E2E (5-hop multi-hop chain vs 3-hop baseline)', () => {
    it('emits 3-osc Tesla crystalline chime on real stepSim 5-hop chain vs 2-osc baseline on 3-hop chain without double-firing playArcChain', () => {
      const runRealSimCapacitorStrike = (maxHopsOverride?: number) => {
        const state = createSimState(54860, {
          turretSpec: {
            ...DEFAULT_TURRET_SPEC,
            damage: 12,
            fireRate: 12,
            coolRate: 120,
            projectileSpeed: 900,
          },
          maxHp: 5000,
          enableUpgrades: false,
          upgradeCards: ALL_UPGRADE_CARDS,
          tideProvider: makeEmptyTideProvider(),
        });
        keepCombatOpen(state);
        state.tide = 2;
        expect(applyUpgradeCard(state, 'ballistics-capacitor-strike', ALL_UPGRADE_CARDS)).toBe(
          true,
        );
        if (maxHopsOverride !== undefined) {
          state.expansionMods!.capacitorMaxHops = maxHopsOverride;
        }
        // Pre-arm 4/5 capacitor charges so the first real projectile hit triggers the 5th-hit chain strike
        state.expansionMods!.capacitorChargeCount = 4;

        // Place 5 live stationary ashers within chainRadiusPx along the aim line
        const baseY = DEFENSE_LINE_Y - 120;
        const offsets: ReadonlyArray<readonly [number, number]> = [
          [0, 0],
          [32, -12],
          [64, -24],
          [96, -12],
          [128, 0],
        ];
        for (let i = 0; i < offsets.length; i += 1) {
          const [dx, dy] = offsets[i]!;
          state.ashers.push(
            makeTestAsher({
              id: 950 + i,
              x: TURRET_X + dx,
              y: baseY + dy,
              hp: 4000,
              maxHp: 4000,
            }),
          );
        }

        const { ctx, engine } = createUnlockedHarness({ seed: 0x548601 });
        const origPlayCap = engine.playCapacitorStrike.bind(engine);
        const arcSpy = vi.spyOn(engine, 'playArcChain');
        const captured: { snap: VoiceSnapshot | null; callCount: number; hopCountArg?: number } = {
          snap: null,
          callCount: 0,
        };

        vi.spyOn(engine, 'playCapacitorStrike').mockImplementation((hopCount?: number) => {
          const oStart = ctx.oscillators.length;
          const bStart = ctx.bufferSources.length;
          const pStart = ctx.panners.length;
          const played = origPlayCap(hopCount);
          captured.callCount += 1;
          captured.hopCountArg = hopCount;
          captured.snap = sliceVoiceSnapshot(ctx, played, oStart, bStart, pStart);
          return played;
        });

        let strikeEv: CapacitorStrikeEvent | undefined;
        let capArcCount = 0;
        for (let step = 0; step < 30; step += 1) {
          ctx.advanceTime(FIXED_DT_MS / 1000);
          const evs = stepSim(state, {
            aimX: TURRET_X,
            aimY: baseY,
            holdFire: true,
            throttleTier: 1,
          });
          engine.consumeSimEvents(evs);
          const found = evs.find(
            (e): e is CapacitorStrikeEvent => e.type === 'capacitor_strike',
          );
          if (found) {
            strikeEv = found;
            capArcCount = evs.filter(
              (e) => e.type === 'arc_chain' && e.arcSource === 'capacitor',
            ).length;
            break;
          }
        }

        const arcCalls = arcSpy.mock.calls.length;
        engine.dispose();
        return { strikeEv, capArcCount, arcCalls, captured };
      };

      // A. Extended 5-hop chain -> 3 oscs + 2 noises (+26ms triangle bandpass Tesla crystalline chime)
      const chain5 = runRealSimCapacitorStrike(5);
      expect(chain5.strikeEv, 'real stepSim 5-hop chain emits capacitor_strike').toBeDefined();
      expect(chain5.strikeEv!.hopCount).toBe(5);
      expect(chain5.capArcCount).toBe(5);
      expect(chain5.arcCalls).toBe(0);
      expect(chain5.captured.callCount).toBe(1);
      expect(chain5.captured.hopCountArg).toBe(5);
      expect(chain5.captured.snap!.played).toBe(true);
      expect(chain5.captured.snap!.oscs.length).toBe(3);
      expect(chain5.captured.snap!.noises.length).toBe(2);
      expect(chain5.captured.snap!.oscs[2]!.type).toBe('triangle');
      expect(chain5.captured.snap!.oscs[2]!.filter?.type).toBe('bandpass');
      expect(
        chain5.captured.snap!.oscs[2]!.startedAt! - chain5.captured.snap!.oscs[0]!.startedAt!,
      ).toBeCloseTo(0.026, 6);

      // B. Default 3-hop chain -> 2 oscs + 2 noises baseline
      const chain3 = runRealSimCapacitorStrike();
      expect(chain3.strikeEv, 'real stepSim 3-hop chain emits capacitor_strike').toBeDefined();
      expect(chain3.strikeEv!.hopCount).toBe(3);
      expect(chain3.capArcCount).toBe(3);
      expect(chain3.arcCalls).toBe(0);
      expect(chain3.captured.callCount).toBe(1);
      expect(chain3.captured.hopCountArg).toBe(3);
      expect(chain3.captured.snap!.played).toBe(true);
      expect(chain3.captured.snap!.oscs.length).toBe(2);
      expect(chain3.captured.snap!.noises.length).toBe(2);
    });
  });

  describe('7. Static signature lock, zero-GC pooling, & terminology hygiene on src/audio/soundEngine.ts', () => {
    it('locks exact 1-arg playCapacitorStrike signature, zero-GC scratch pooling, unchanged coalesceSlot routing, and zero forbidden terminology', () => {
      const soundSrc = readFileSync(resolve(process.cwd(), 'src/audio/soundEngine.ts'), 'utf8');

      // Exact 1-arg signature preserved
      expect(soundSrc).toContain('\n  playCapacitorStrike(hopCount?: number): boolean {');

      const capBody = extractMethodBody(soundSrc, 'playCapacitorStrike(');
      expect(capBody).toContain('Math.trunc(clampedHops)');
      expect(capBody).toContain('s.t[3]');
      expect(capBody).toContain('s.t[2]');
      expect(capBody).toContain('s.n[2]');
      expect(capBody).toMatch(/putFilteredTone\(\s*s,\s*2,/);

      // Zero extra PRNG steps (exact 1 call to this.p(), zero calls to nextPitchFactor/nextRandom)
      const pitchCalls = capBody.match(/this\.p\(\)/g) ?? [];
      expect(pitchCalls.length).toBe(1);
      expect(capBody).not.toContain('nextPitchFactor');
      expect(capBody).not.toContain('nextRandom');

      // Zero-GC discipline
      expect(capBody).not.toMatch(/this\.renderVoice\s*\(\s*\[/);
      expect(capBody).not.toMatch(/this\.renderVoice\s*\([^)]*,\s*\[/);
      expect(capBody).not.toMatch(/\.push\s*\(\s*\{/);
      expect(capBody).not.toMatch(/\bfilter\s*:\s*\{/);
      expect(capBody).not.toMatch(/=>/);
      expect(capBody).not.toMatch(/\bfunction\b/);
      expect(capBody).not.toContain('`');
      expect(capBody).not.toMatch(/\bany\b/);
      expect(capBody).not.toMatch(/\bfor\s*\([^)]*\bof\b/);
      expect(capBody).not.toMatch(/new\s+(?:Array|Set|Map|Object)\b/);

      // Unchanged consumeSimEvents routing
      const consumeBody = extractMethodBody(soundSrc, 'consumeSimEvents(');
      expect(consumeBody).toContain("case 'capacitor_strike':");
      expect(consumeBody).toContain('coalesceSlot(sc, 1, event.hopCount, event.x);');
      expect(consumeBody).toContain('this.playCapacitorStrike(bv[1]!);');

      // Forbidden terminology check across entire src/audio/soundEngine.ts
      const forbiddenStandaloneOrZombie = /(?:^|[^a-z])waves?(?:[^a-z]|$)|\bzombies?\b|僵尸|丧尸/i;
      const forbiddenCamelWave =
        /\b[wW]aves?(?!Shaper)[A-Z0-9_]|[a-z](?<!Periodic)Waves?(?!Shaper)(?![a-z])/;
      expect(forbiddenStandaloneOrZombie.test(soundSrc)).toBe(false);
      expect(forbiddenCamelWave.test(soundSrc)).toBe(false);
    });
  });
});
