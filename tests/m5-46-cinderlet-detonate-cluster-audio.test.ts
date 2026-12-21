import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CINDERLET_DETONATE_THROTTLE_MS,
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
  FIXED_DT_MS,
  TURRET_X,
  applyUpgradeCard,
  createSimState,
  stepSim,
  type Asher,
  type CinderletDetonateEvent,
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
  options: { maxVoices?: number; seed?: number; sampleRate?: number } = {},
) {
  const ctx = new MockAudioContext(options.sampleRate ?? 44100);
  const engine = new ProceduralSoundEngine({
    contextFactory: () => ctx,
    maxVoices: options.maxVoices,
    seed: options.seed ?? 0x546001,
  });
  engine.unlock();
  ctx.markGraphInitialized();
  return { ctx, engine };
}

function captureIsolated(
  fn: (engine: ProceduralSoundEngine, ctx: MockAudioContext) => boolean,
  seed = 0x546001,
  sampleRate = 44100,
): { readonly snap: VoiceSnapshot; readonly ctx: MockAudioContext } {
  const { ctx, engine } = createUnlockedHarness({ seed, sampleRate });
  const played = fn(engine, ctx);
  const snap = sliceVoiceSnapshot(ctx, played, 0, 0, 0);
  engine.dispose();
  return { snap, ctx };
}

function captureEventIsolated(
  events: readonly CinderletDetonateEvent[],
  seed = 0x546001,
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
  for (let step = 0; step <= 80; step += 1) {
    sampleTimes.push(baseTime + (totalDurationSec * step) / 80);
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
  bandMinHz = 1400,
  bandMaxHz = 2600,
  durationSec = 0.24,
): {
  readonly peakAbs: number;
  readonly rms: number;
  readonly hasNonFinite: boolean;
  readonly pyroBellBandPower: number;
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

  // Measure upper pyro-cinder crystal harmonic bell band power during the bell ring [38ms..170ms]
  const winStart = Math.floor(0.038 * sr);
  const winEnd = Math.min(totalSamples, Math.floor(0.17 * sr));
  const winLen = Math.max(16, winEnd - winStart);
  const taperSamples = Math.max(1, Math.min(Math.floor(0.004 * sr), Math.floor(winLen / 4)));
  let pyroBellBandPower = 0;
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
    pyroBellBandPower += (re * re + im * im) / (winLen * winLen);
  }

  return {
    peakAbs,
    rms: Math.sqrt(sumSq / totalSamples),
    hasNonFinite,
    pyroBellBandPower,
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
    name: `M5-46 集束裂渣子雷第 ${tide} 潮`,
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
    y: 420,
    vx: 0,
    vy: 0,
    radius: 14,
    hp: 5000,
    maxHp: 5000,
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

function makeCinderletDetonateEvent(
  overrides: Partial<CinderletDetonateEvent> = {},
): CinderletDetonateEvent {
  return {
    type: 'cinderlet_detonate',
    tick: 20,
    mineId: 101,
    x: TURRET_X,
    y: 440,
    radiusPx: 30,
    damage: 24,
    hitCount: 4,
    ...overrides,
  };
}

function assertBaselineLayersMatchFormula(
  snap: VoiceSnapshot,
  clampedHits: number,
  expectedOscCount: number,
): number {
  const hitNorm = clampedHits / 6;
  const gainScale = 0.78 + hitNorm * 0.28;
  const durScale = 0.88 + hitNorm * 0.22;

  expect(snap.played).toBe(true);
  expect(snap.oscs.length).toBe(expectedOscCount);
  expect(snap.noises.length).toBe(2);

  // Tone 0: triangle BP 1480 -> 310 Hz, t=0, 0.036s, attack 1ms, gain 0.13*gainScale, BP 2100 -> 780 Q=2.8
  const t0 = snap.oscs[0]!;
  expect(t0.type).toBe('triangle');
  expect(t0.startedAt).toBeCloseTo(1.0, 6);
  const pitch = t0.freqOps[0]!.value / 1480;
  expect(pitch).toBeGreaterThanOrEqual(0.95);
  expect(pitch).toBeLessThanOrEqual(1.05);
  expect(t0.freqOps[1]!.value).toBeCloseTo(310 * pitch, 6);
  expect(t0.filter?.type).toBe('bandpass');
  expect(t0.filter?.qOps[0]!.value).toBeCloseTo(2.8, 6);
  expect(t0.filter?.freqOps[0]!.value).toBeCloseTo(2100 * pitch, 6);
  expect(t0.filter?.freqOps[1]!.value).toBeCloseTo(780 * pitch, 6);
  expect(getPeakGainFromOps(t0.gainOps)).toBeCloseTo(0.13 * gainScale, 6);
  expect(getDurationFromOps(t0.gainOps)).toBeCloseTo(0.036, 6);

  // Tone 1: sine unfiltered 168-hitNorm*22 -> 46-hitNorm*6, +6ms, 0.145*durScale, gain 0.19*gainScale
  const t1 = snap.oscs[1]!;
  expect(t1.type).toBe('sine');
  expect(t1.filter).toBeNull();
  expect(t1.startedAt).toBeCloseTo(1.006, 6);
  expect(t1.freqOps[0]!.value).toBeCloseTo((168 - hitNorm * 22) * pitch, 6);
  expect(t1.freqOps[1]!.value).toBeCloseTo((46 - hitNorm * 6) * pitch, 6);
  expect(getPeakGainFromOps(t1.gainOps)).toBeCloseTo(0.19 * gainScale, 6);
  expect(getDurationFromOps(t1.gainOps)).toBeCloseTo(0.145 * durScale, 6);

  // Tone 2: sawtooth HP 920+hitNorm*280 -> 460+hitNorm*120, +22ms, 0.088*durScale, HP 1250 Q=2.2
  const t2 = snap.oscs[2]!;
  expect(t2.type).toBe('sawtooth');
  expect(t2.startedAt).toBeCloseTo(1.022, 6);
  expect(t2.freqOps[0]!.value).toBeCloseTo((920 + hitNorm * 280) * pitch, 6);
  expect(t2.freqOps[1]!.value).toBeCloseTo((460 + hitNorm * 120) * pitch, 6);
  expect(t2.filter?.type).toBe('highpass');
  expect(t2.filter?.qOps[0]!.value).toBeCloseTo(2.2, 6);
  expect(t2.filter?.freqOps.length).toBe(1);
  expect(t2.filter?.freqOps[0]!.value).toBeCloseTo(1250 * pitch, 6);
  expect(getPeakGainFromOps(t2.gainOps)).toBeCloseTo((0.055 + hitNorm * 0.04) * gainScale, 6);
  expect(getDurationFromOps(t2.gainOps)).toBeCloseTo(0.088 * durScale, 6);

  // Noise 0: white HP 3600+hitNorm*700 -> 1650, Q=2.1, t=0, 0.072*durScale, gain 0.115*gainScale
  const n0 = snap.noises[0]!;
  expect(n0.color).toBe('white');
  expect(n0.startedAt).toBeCloseTo(1.0, 6);
  expect(n0.filter?.type).toBe('highpass');
  expect(n0.filter?.qOps[0]!.value).toBeCloseTo(2.1, 6);
  expect(n0.filter?.freqOps[0]!.value).toBeCloseTo((3600 + hitNorm * 700) * pitch, 6);
  expect(n0.filter?.freqOps[1]!.value).toBeCloseTo(1650 * pitch, 6);
  expect(getPeakGainFromOps(n0.gainOps)).toBeCloseTo(0.115 * gainScale, 6);
  expect(getDurationFromOps(n0.gainOps)).toBeCloseTo(0.072 * durScale, 6);

  // Noise 1: pink BP 1280+hitNorm*260 -> 290, Q=1.3, +8ms, 0.155*durScale, gain 0.125*gainScale
  const n1 = snap.noises[1]!;
  expect(n1.color).toBe('pink');
  expect(n1.startedAt).toBeCloseTo(1.008, 6);
  expect(n1.filter?.type).toBe('bandpass');
  expect(n1.filter?.qOps[0]!.value).toBeCloseTo(1.3, 6);
  expect(n1.filter?.freqOps[0]!.value).toBeCloseTo((1280 + hitNorm * 260) * pitch, 6);
  expect(n1.filter?.freqOps[1]!.value).toBeCloseTo(290 * pitch, 6);
  expect(getPeakGainFromOps(n1.gainOps)).toBeCloseTo(0.125 * gainScale, 6);
  expect(getDurationFromOps(n1.gainOps)).toBeCloseTo(0.155 * durScale, 6);

  return pitch;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('M5-46 #39 cinderlet_detonate large-cluster (hitCount >= 4) pyro-cinder crystal harmonic resonance audio', () => {
  describe('1. Bit-exact SHA-256 baseline locks when hitCount < 4 or non-finite', () => {
    it('keeps hitCount = 0, 1, 2, 3, 3.5, 3.99, 3.9999 strictly 3-osc + 2-noise baseline with exact formula parity & direct === consumeSimEvents SHA-256 parity', async () => {
      for (const hitCount of [0, 1, 2, 3, 3.5, 3.99, 3.9999] as const) {
        const direct = captureIsolated((e) => e.playCinderletDetonate(hitCount), 0x546101);
        assertBaselineLayersMatchFormula(direct.snap, hitCount, 3);

        const evRes = captureEventIsolated(
          [makeCinderletDetonateEvent({ x: TURRET_X, hitCount })],
          0x546101,
        );
        expect(evRes.snap.oscs.length, `hitCount=${hitCount} event oscs`).toBe(3);
        expect(evRes.snap.noises.length, `hitCount=${hitCount} event noises`).toBe(2);
        expect(
          await sha256Json(evRes.snap),
          `hitCount=${hitCount} direct === consumeSimEvents SHA-256`,
        ).toBe(await sha256Json(direct.snap));
      }
    });

    it('sanitizes undefined, NaN, +/-Infinity, -50, -0, and non-numeric hitCount to 100% SHA-256 bit-identical playCinderletDetonate(0) baseline with zero extra PRNG steps', async () => {
      const ref0 = captureIsolated((e) => e.playCinderletDetonate(0), 0x546102);
      assertBaselineLayersMatchFormula(ref0.snap, 0, 3);
      const ref0Sha = await sha256Json(ref0.snap);

      const refChain = createUnlockedHarness({ seed: 0x546102 });
      expect(refChain.engine.playCinderletDetonate(0)).toBe(true);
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
      }> = [
        { label: 'undefined', hitCount: undefined },
        { label: 'NaN', hitCount: Number.NaN },
        { label: '+Infinity', hitCount: Number.POSITIVE_INFINITY },
        { label: '-Infinity', hitCount: Number.NEGATIVE_INFINITY },
        { label: '-50', hitCount: -50 },
        { label: '-0', hitCount: -0 },
        { label: '"5" as number', hitCount: '5' as unknown as number },
      ];

      for (const tc of invalidInputs) {
        const direct = captureIsolated((e) => e.playCinderletDetonate(tc.hitCount), 0x546102);
        expect(direct.snap.oscs.length, `direct ${tc.label}`).toBe(3);
        expect(direct.snap.noises.length, `direct ${tc.label}`).toBe(2);
        expect(await sha256Json(direct.snap), `direct ${tc.label} SHA-256`).toBe(ref0Sha);

        const evRes = captureEventIsolated(
          [makeCinderletDetonateEvent({ x: TURRET_X, hitCount: tc.hitCount as number })],
          0x546102,
        );
        expect(evRes.snap.oscs.length, `event ${tc.label}`).toBe(3);
        expect(evRes.snap.noises.length, `event ${tc.label}`).toBe(2);
        expect(await sha256Json(evRes.snap), `event ${tc.label} SHA-256`).toBe(ref0Sha);

        const chain = createUnlockedHarness({ seed: 0x546102 });
        expect(chain.engine.playCinderletDetonate(tc.hitCount)).toBe(true);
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

  describe('2. Staggered (+24ms) 4th pyro-cinder crystal harmonic bell (hitCount = 4..6), escalation, truncation, duration invariance, & scratch hygiene', () => {
    it('appends exact +1 staggered (+24ms) triangle bandpass pyro-cinder harmonic bell (4 oscs, 2 noises) while keeping Tone 0..2 & Noise 0..1 bit-identical to baseline formula across hitCount = 4, 5, 6', async () => {
      for (const hitCount of [4, 5, 6] as const) {
        const hitNorm = hitCount / 6;
        const gainScale = 0.78 + hitNorm * 0.28;
        const durScale = 0.88 + hitNorm * 0.22;
        const clusterNorm = (hitCount - 4) / 2;

        const direct = captureIsolated((e) => e.playCinderletDetonate(hitCount), 0x546201);
        const pitch = assertBaselineLayersMatchFormula(direct.snap, hitCount, 4);

        const evRes = captureEventIsolated(
          [makeCinderletDetonateEvent({ x: TURRET_X, hitCount })],
          0x546201,
        );
        expect(
          await sha256Json(evRes.snap),
          `hitCount=${hitCount} direct === consumeSimEvents SHA-256`,
        ).toBe(await sha256Json(direct.snap));

        const bellOsc = direct.snap.oscs[3]!;
        expect(bellOsc.type).toBe('triangle');
        expect(bellOsc.startedAt).toBeCloseTo(1.0 + 0.024, 6);
        expect(bellOsc.startedAt! - direct.snap.oscs[0]!.startedAt!).toBeCloseTo(0.024, 6);
        expect(bellOsc.freqOps.length).toBe(2);
        expect(bellOsc.freqOps[0]!.value).toBeCloseTo((1940 + clusterNorm * 340) * pitch, 6);
        expect(bellOsc.freqOps[1]!.value).toBeCloseTo((1340 + clusterNorm * 240) * pitch, 6);
        expect(bellOsc.freqOps[1]!.value).toBeLessThan(bellOsc.freqOps[0]!.value);

        // Distinct bright pyro-cinder crystal harmonic bell clearly above Tone 2 (920..1200 -> 460..580 Hz)
        expect(bellOsc.freqOps[0]!.value).toBeGreaterThan(direct.snap.oscs[2]!.freqOps[0]!.value * 1.6);
        expect(bellOsc.freqOps[1]!.value).toBeGreaterThan(direct.snap.oscs[2]!.freqOps[1]!.value * 2.3);

        // Bandpass filter sweeping (2260..2640) -> (1520..1780) * pitch with Q = 4.8..5.7
        expect(bellOsc.filter).not.toBeNull();
        expect(bellOsc.filter!.type).toBe('bandpass');
        expect(bellOsc.filter!.qOps[0]!.value).toBeCloseTo(4.8 + clusterNorm * 0.9, 6);
        expect(bellOsc.filter!.freqOps.length).toBe(2);
        expect(bellOsc.filter!.freqOps[0]!.value).toBeCloseTo((2260 + clusterNorm * 380) * pitch, 6);
        expect(bellOsc.filter!.freqOps[1]!.value).toBeCloseTo((1520 + clusterNorm * 260) * pitch, 6);

        // Clean ADR envelope: 1ms attack, 5ms linear tail to 0, exact gain & duration, <= 0.24 cap
        const gOps = bellOsc.gainOps!;
        expect(gOps.length).toBe(4);
        expect(gOps[0]!.op).toBe('set');
        expect(gOps[0]!.value).toBe(0);
        expect(gOps[0]!.time).toBeCloseTo(1.024, 6);
        expect(gOps[1]!.op).toBe('lin');
        expect(gOps[1]!.time - gOps[0]!.time).toBeCloseTo(0.001, 6);
        expect(gOps[1]!.value).toBeCloseTo((0.068 + clusterNorm * 0.024) * gainScale, 6);
        expect(gOps[1]!.value).toBeLessThanOrEqual(0.24);
        expect(gOps[2]!.op).toBe('exp');
        expect(gOps[3]!.op).toBe('lin');
        expect(gOps[3]!.value).toBe(0);
        expect(gOps[3]!.time - gOps[2]!.time).toBeCloseTo(0.005, 5);
        expect(getDurationFromOps(gOps)).toBeCloseTo((0.112 + clusterNorm * 0.018) * durScale, 6);
      }
    });

    it('escalates strictly across hitCount 4 < 5 < 6 (startFreq, endFreq, filterStart, filterEnd, Q, duration, gain), respects truncation boundary 3.99 vs 4.0 & 4.9 tier parity, and plateaus 6 === 7 === 40 === 999 === Number.MAX_VALUE', async () => {
      const tiers = [4, 5, 6] as const;
      const snaps = tiers.map(
        (hitCount) => captureIsolated((e) => e.playCinderletDetonate(hitCount), 0x546202).snap,
      );

      let prevStartHz = 0;
      let prevEndHz = 0;
      let prevFltStartHz = 0;
      let prevFltEndHz = 0;
      let prevQ = 0;
      let prevDur = 0;
      let prevPeakGain = 0;

      for (let i = 0; i < tiers.length; i += 1) {
        const bellOsc = snaps[i]!.oscs[3]!;
        const startHz = bellOsc.freqOps[0]!.value;
        const endHz = bellOsc.freqOps[1]!.value;
        const fltStartHz = bellOsc.filter!.freqOps[0]!.value;
        const fltEndHz = bellOsc.filter!.freqOps[1]!.value;
        const q = bellOsc.filter!.qOps[0]!.value;
        const dur = getDurationFromOps(bellOsc.gainOps);
        const peakGain = getPeakGainFromOps(bellOsc.gainOps);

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

      // Truncation boundary: 3.99 -> 3 oscs (baseline), 4.0 -> 4 oscs (cluster tier 4)
      const belowBoundary = captureIsolated((e) => e.playCinderletDetonate(3.99), 0x546202).snap;
      expect(belowBoundary.oscs.length).toBe(3);
      expect(snaps[0]!.oscs.length).toBe(4);

      // Fractional 4.9 truncates clusterHits -> 4 (identical clusterNorm=0 freq/filter/Q as 4),
      // while hitNorm smoothly scales durScale & gainScale strictly between 4 and 5
      const frac49 = captureIsolated((e) => e.playCinderletDetonate(4.9), 0x546202).snap;
      expect(frac49.oscs.length).toBe(4);
      expect(frac49.oscs[3]!.freqOps[0]!.value).toBeCloseTo(snaps[0]!.oscs[3]!.freqOps[0]!.value, 9);
      expect(frac49.oscs[3]!.freqOps[1]!.value).toBeCloseTo(snaps[0]!.oscs[3]!.freqOps[1]!.value, 9);
      expect(frac49.oscs[3]!.filter!.freqOps[0]!.value).toBeCloseTo(
        snaps[0]!.oscs[3]!.filter!.freqOps[0]!.value,
        9,
      );
      expect(frac49.oscs[3]!.filter!.freqOps[1]!.value).toBeCloseTo(
        snaps[0]!.oscs[3]!.filter!.freqOps[1]!.value,
        9,
      );
      expect(frac49.oscs[3]!.filter!.qOps[0]!.value).toBeCloseTo(
        snaps[0]!.oscs[3]!.filter!.qOps[0]!.value,
        9,
      );
      expect(getDurationFromOps(frac49.oscs[3]!.gainOps)).toBeGreaterThan(
        getDurationFromOps(snaps[0]!.oscs[3]!.gainOps),
      );
      expect(getDurationFromOps(frac49.oscs[3]!.gainOps)).toBeLessThan(
        getDurationFromOps(snaps[1]!.oscs[3]!.gainOps),
      );
      expect(getPeakGainFromOps(frac49.oscs[3]!.gainOps)).toBeGreaterThan(
        getPeakGainFromOps(snaps[0]!.oscs[3]!.gainOps),
      );
      expect(getPeakGainFromOps(frac49.oscs[3]!.gainOps)).toBeLessThan(
        getPeakGainFromOps(snaps[1]!.oscs[3]!.gainOps),
      );

      // Exact saturation plateau: 6 === 7 === 40 === 999 === Number.MAX_VALUE
      const tier6Sha = await sha256Json(snaps[2]!);
      for (const highHits of [7, 40, 999, Number.MAX_VALUE]) {
        const highSnap = captureIsolated((e) => e.playCinderletDetonate(highHits), 0x546202).snap;
        expect(highSnap.oscs.length, `hits=${highHits}`).toBe(4);
        expect(highSnap.noises.length, `hits=${highHits}`).toBe(2);
        expect(await sha256Json(highSnap), `plateau hits=${highHits}`).toBe(tier6Sha);
      }
    });

    it('guarantees ZERO duration overshoot past baseline Noise 1 (0.008 + 0.155 * durScale) and total duration <= 0.42s across ALL hitCount = 4..6', () => {
      for (const hitCount of [4, 4.5, 5, 5.5, 5.99, 6] as const) {
        const hitNorm = hitCount / 6;
        const durScale = 0.88 + hitNorm * 0.22;
        const expectedNoise1End = 1.0 + 0.008 + 0.155 * durScale;

        const snap = captureIsolated((e) => e.playCinderletDetonate(hitCount), 0x546203).snap;
        const noise1 = snap.noises[1]!;
        const bellOsc = snap.oscs[3]!;

        const noise1EnvEnd = noise1.gainOps![noise1.gainOps!.length - 1]!.time;
        const bellEnvEnd = bellOsc.gainOps![bellOsc.gainOps!.length - 1]!.time;

        expect(noise1EnvEnd).toBeCloseTo(expectedNoise1End, 6);
        // Worst-case hitCount=6: Tone 3 ends at 0.024 + 0.130*1.1 = 0.1670s vs Noise 1 0.1785s (11.5ms margin!)
        expect(
          noise1EnvEnd - bellEnvEnd,
          `hitCount=${hitCount}: Tone 3 envelope ends strictly before Noise 1`,
        ).toBeGreaterThanOrEqual(0.0115 - 1e-6);
        expect(
          noise1.stoppedAt! - bellOsc.stoppedAt!,
          `hitCount=${hitCount}: Tone 3 stop strictly before Noise 1 stop`,
        ).toBeGreaterThanOrEqual(0.0115 - 1e-6);

        const env = measureEnvelopePeak(snap, 1.0);
        expect(env.totalDurationSec, `hitCount=${hitCount} total duration <= 0.42s`).toBeLessThanOrEqual(
          0.42,
        );
        expect(env.totalDurationSec).toBeCloseTo(0.008 + 0.155 * durScale, 6);
      }
    });

    it('consumes ZERO extra PRNG steps vs baseline, overwrites dirty scratch slot 3 cleanly, and leaks ZERO stale scratch into subsequent 3-tone & 4-tone voices', async () => {
      const runSeq = async (firstHits: number) => {
        const h = createUnlockedHarness({ seed: 0x546204 });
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
        expect(h.engine.playCinderletDetonate(firstHits)).toBe(true);
        const rngAfter = internal.rngState;
        expect(rngAfter).not.toBe(rngBefore);

        const firstSnap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        if (firstHits >= 4) {
          expect(firstSnap.oscs.length).toBe(4);
          // 4 gain ops proves sustainSec was reset to 0 (sustain > 0 would produce 5 ops)
          expect(firstSnap.oscs[3]!.gainOps!.length).toBe(4);
          // 2 filter freq ops proves midHz/midRatio were cleared (midHz would produce 3 ops)
          expect(firstSnap.oscs[3]!.filter!.freqOps.length).toBe(2);
          expect(firstSnap.oscs[3]!.filter!.type).toBe('bandpass');
        }

        // Subsequent 3-tone cinderlet detonation (hitCount=2) must NOT leak slot 3
        h.ctx.advanceTime(0.2);
        const o1 = h.ctx.oscillators.length;
        const b1 = h.ctx.bufferSources.length;
        const p1 = h.ctx.panners.length;
        const followCinder = sliceVoiceSnapshot(
          h.ctx,
          h.engine.playCinderletDetonate(2),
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
          followCinderOscs: followCinder.oscs.length,
          followCinderNoises: followCinder.noises.length,
          followCinderSha: await sha256Json(followCinder),
          followStaggerSlot3Filtered: followStagger.oscs[3]!.filter !== null,
          followStaggerSha: await sha256Json(followStagger),
        };
      };

      const baseSeq = await runSeq(2);
      expect(baseSeq.followCinderOscs).toBe(3);
      expect(baseSeq.followCinderNoises).toBe(2);
      expect(baseSeq.followStaggerSlot3Filtered).toBe(false);

      for (const hits of [0, 1, 3, 4, 5, 6, 40]) {
        const seq = await runSeq(hits);
        expect(seq.rngAfter, `hits=${hits}: identical rngState after call`).toBe(baseSeq.rngAfter);
        expect(seq.followCinderOscs, `hits=${hits}: follow-up cinderlet stays 3 oscs`).toBe(3);
        expect(seq.followCinderNoises, `hits=${hits}: follow-up cinderlet stays 2 noises`).toBe(2);
        expect(seq.followCinderSha, `hits=${hits}: follow-up cinderlet SHA-256`).toBe(
          baseSeq.followCinderSha,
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

  describe('3. Offline RBJ-biquad PCM headroom (< 0.85), envelope ceiling (< 0.85), pyro-bell band lift (2 < 3 < 4 < 5 < 6), & Nyquist safety', () => {
    it('keeps both offline RBJ-biquad PCM peak AND measureEnvelopePeak strictly < 0.85 (< BossDeath) with 0 NaN/Inf across hitCount = 0..6 and lifts upper pyro-bell band power monotonically (2 < 3 < 4 < 5 < 6)', () => {
      const bossDeathSnap = captureIsolated((e) => e.playBossDeathExplosion(), 0x546301).snap;
      const bossDeathEnv = measureEnvelopePeak(bossDeathSnap, 1.0);
      const bandPowers: Record<number, number> = {};

      for (const hitCount of [0, 1, 2, 3, 4, 5, 6] as const) {
        const h = createUnlockedHarness({ seed: 0x546301 });
        const played = h.engine.playCinderletDetonate(hitCount);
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

        const pcm = renderVoiceOffline(h.ctx, 1.0, 1400, 2600);
        h.engine.dispose();
        expect(pcm.hasNonFinite, `hitCount=${hitCount} 0 NaN/Inf`).toBe(false);
        expect(pcm.peakAbs, `hitCount=${hitCount} PCM peak audible`).toBeGreaterThan(0.08);
        expect(pcm.peakAbs, `hitCount=${hitCount} PCM peak < 0.85`).toBeLessThan(0.85);
        bandPowers[hitCount] = pcm.pyroBellBandPower;
      }

      // Unmistakable monotonic pyro-cinder crystal harmonic bell band lift: 2 < 3 < 4 < 5 < 6
      expect(bandPowers[3]!).toBeGreaterThan(bandPowers[2]!);
      expect(bandPowers[4]!).toBeGreaterThan(bandPowers[3]!);
      expect(bandPowers[5]!).toBeGreaterThan(bandPowers[4]!);
      expect(bandPowers[6]!).toBeGreaterThan(bandPowers[5]!);
      // Distinct cluster jump from 3 -> 4
      expect(bandPowers[4]!).toBeGreaterThan(bandPowers[3]! * 1.4);
    });

    it('stays safely clamped under low sampleRates (8000, 4000, 2000, 1000 Hz) at hitCount=6 with 0 AudioParam violations, clean PCM, and 100% node disconnect', () => {
      for (const sr of [8000, 4000, 2000, 1000] as const) {
        const nyquistCeiling = sr * 0.45 + 1e-3;
        const h = createUnlockedHarness({ seed: 0x546302 + sr, sampleRate: sr });
        expect(h.engine.playCinderletDetonate(6)).toBe(true);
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
          const bellOsc = h.ctx.oscillators[3]!;
          for (const op of bellOsc.frequency.ops) {
            expect(op.value).toBeLessThanOrEqual(2394 + 1e-6);
          }
          const bellFlt = getConnectedFilter(bellOsc);
          expect(bellFlt).not.toBeNull();
          for (const op of bellFlt!.frequency.ops) {
            expect(op.value).toBeLessThanOrEqual(2772 + 1e-6);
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

  describe('4. Throttle-first, fail-closed guards, spatial pan, P2 (<3) vs P3 (>=3) priority parity, voice cap, & dispose() zero leaks', () => {
    it('enforces throttle-first (CINDERLET_DETONATE_THROTTLE_MS = 75ms): 0 nodes & 0 PRNG advance while throttled, resumes bit-identically at >= 75ms', async () => {
      expect(CINDERLET_DETONATE_THROTTLE_MS).toBe(75);

      const spammed = createUnlockedHarness({ seed: 0x546401 });
      const clean = createUnlockedHarness({ seed: 0x546401 });

      expect(spammed.engine.playCinderletDetonate(5)).toBe(true);
      expect(clean.engine.playCinderletDetonate(5)).toBe(true);

      const nodesAfterFirst = spammed.ctx.allVoiceNodes.length;
      const throttledBefore = spammed.engine.getTelemetry().throttledCount;

      for (const dtSec of [0, 0.02, 0.03]) {
        spammed.ctx.advanceTime(dtSec);
        expect(spammed.engine.playCinderletDetonate(6)).toBe(false);
      }
      expect(spammed.ctx.allVoiceNodes.length).toBe(nodesAfterFirst);
      expect(spammed.engine.getTelemetry().throttledCount).toBe(throttledBefore + 3);

      const resumeTime = 1.0 + CINDERLET_DETONATE_THROTTLE_MS / 1000 + 0.005;
      spammed.ctx.currentTime = resumeTime;
      clean.ctx.currentTime = resumeTime;

      const oS = spammed.ctx.oscillators.length;
      const bS = spammed.ctx.bufferSources.length;
      const pS = spammed.ctx.panners.length;
      const oC = clean.ctx.oscillators.length;
      const bC = clean.ctx.bufferSources.length;
      const pC = clean.ctx.panners.length;

      expect(spammed.engine.playCinderletDetonate(6)).toBe(true);
      expect(clean.engine.playCinderletDetonate(6)).toBe(true);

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
      expect(headless.playCinderletDetonate(6)).toBe(false);
      expect(() =>
        headless.consumeSimEvents([makeCinderletDetonateEvent({ hitCount: 6 })]),
      ).not.toThrow();
      headless.dispose();

      const ctx = new MockAudioContext(44100);
      const engine = new ProceduralSoundEngine({ contextFactory: () => ctx, seed: 0x546402 });

      // Locked
      expect(engine.playCinderletDetonate(6)).toBe(false);
      expect(ctx.allVoiceNodes.length).toBe(0);

      // Muted
      engine.unlock();
      ctx.markGraphInitialized();
      engine.setMuted(true);
      expect(engine.playCinderletDetonate(6)).toBe(false);
      expect(ctx.allVoiceNodes.length).toBe(0);

      // masterVolume === 0
      engine.setMuted(false);
      engine.setMasterVolume(0);
      expect(engine.playCinderletDetonate(6)).toBe(false);
      expect(ctx.allVoiceNodes.length).toBe(0);

      // Suspended / closed
      engine.setMasterVolume(1);
      ctx.state = 'suspended';
      expect(engine.playCinderletDetonate(6)).toBe(false);
      ctx.state = 'closed';
      expect(engine.playCinderletDetonate(6)).toBe(false);
      expect(ctx.allVoiceNodes.length).toBe(0);

      // Running + spatial pan right
      ctx.state = 'running';
      engine.consumeSimEvents([makeCinderletDetonateEvent({ x: 430, hitCount: 6 })]);
      expect(ctx.oscillators.length).toBe(4);
      expect(ctx.bufferSources.length).toBe(2);
      expect(ctx.panners.length).toBe(1);
      expect(ctx.panners[0]!.pan.value).toBeCloseTo(computeSpatialPan(430), 6);
      expect(ctx.panners[0]!.pan.value).toBeGreaterThan(0);
      expect(engine.getTelemetry().activeVoices).toBe(1);

      // Spatial pan left after throttle expires
      ctx.advanceTime(0.1);
      engine.consumeSimEvents([makeCinderletDetonateEvent({ x: 95, hitCount: 4 })]);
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
      expect(engine.playCinderletDetonate(6)).toBe(false);
      expect(ctx.allVoiceNodes.length).toBe(afterDispose);
      expect(() => engine.dispose()).not.toThrow();
    });

    it('preserves P2 (hitCount < 3) vs P3 (hitCount >= 3) voice priority & singleVoice semantics under cluster resonance and stays within MAX_VOICES during sustained cinderlet storms', () => {
      // hitCount=2 (< 3) is P2: preempts P1 playFire('ridgebreaker'), does NOT preempt P2 playCapacitorStrike(2)
      const p1 = createUnlockedHarness({ maxVoices: 1, seed: 0x546403 });
      expect(p1.engine.playFire('ridgebreaker')).toBe(true); // P1 holds sole slot
      expect(p1.engine.playCinderletDetonate(2)).toBe(true); // P2 preempts P1
      expect(p1.engine.getTelemetry().playedCount).toBe(2);
      p1.engine.dispose();

      const p2Blocked = createUnlockedHarness({ maxVoices: 1, seed: 0x546404 });
      expect(p2Blocked.engine.playCapacitorStrike(2)).toBe(true); // P2 holds sole slot
      const playedP2Before = p2Blocked.engine.getTelemetry().playedCount;
      expect(p2Blocked.engine.playCinderletDetonate(2)).toBe(false); // P2 cannot preempt P2
      expect(p2Blocked.engine.getTelemetry().playedCount).toBe(playedP2Before);
      p2Blocked.engine.dispose();

      // hitCount=3 (>= 3, baseline 3 oscs) is P3: preempts P2 playCapacitorStrike(2)
      const p3Base = createUnlockedHarness({ maxVoices: 1, seed: 0x546405 });
      expect(p3Base.engine.playCapacitorStrike(2)).toBe(true); // P2 holds sole slot
      const o3Start = p3Base.ctx.oscillators.length;
      expect(p3Base.engine.playCinderletDetonate(3)).toBe(true); // P3 preempts P2
      expect(p3Base.ctx.oscillators.slice(o3Start).length).toBe(3);
      p3Base.engine.dispose();

      // Cluster (hitCount=6) is P3: preempts P2 playCapacitorStrike(2) (emits 4 oscs), does NOT preempt P3 or P4
      const p3Cluster = createUnlockedHarness({ maxVoices: 1, seed: 0x546406 });
      expect(p3Cluster.engine.playCapacitorStrike(2)).toBe(true); // P2 holds sole slot
      const o6Start = p3Cluster.ctx.oscillators.length;
      expect(p3Cluster.engine.playCinderletDetonate(6)).toBe(true); // P3 preempts P2
      expect(p3Cluster.engine.getTelemetry().playedCount).toBe(2);
      expect(p3Cluster.ctx.oscillators.slice(o6Start).length).toBe(4);
      p3Cluster.engine.dispose();

      const p3Equal = createUnlockedHarness({ maxVoices: 1, seed: 0x546407 });
      expect(p3Equal.engine.playOverheat(true)).toBe(true); // P3 holds sole slot
      const playedP3Before = p3Equal.engine.getTelemetry().playedCount;
      expect(p3Equal.engine.playCinderletDetonate(6)).toBe(false);
      expect(p3Equal.engine.getTelemetry().playedCount).toBe(playedP3Before);
      p3Equal.engine.dispose();

      const p4 = createUnlockedHarness({ maxVoices: 1, seed: 0x546408 });
      expect(p4.engine.playBossSpawn('tidebringer-veilcaster')).toBe(true); // P4
      const playedP4Before = p4.engine.getTelemetry().playedCount;
      expect(p4.engine.playCinderletDetonate(6)).toBe(false);
      expect(p4.engine.getTelemetry().playedCount).toBe(playedP4Before);
      p4.engine.dispose();

      // Sustained storm within MAX_VOICES with 100% node disconnect
      const h = createUnlockedHarness({ seed: 0x546409 });
      for (let i = 0; i < 40; i += 1) {
        h.ctx.advanceTime(0.08);
        h.engine.consumeSimEvents([
          makeCinderletDetonateEvent({
            mineId: 100 + i,
            x: 80 + (i % 5) * 90,
            hitCount: 3 + (i % 4),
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

  describe('5. consumeSimEvents batch coalescing parity & 6-permutation order-independence', () => {
    it('is 100% order-independent across all 6 permutations of [A(h=1, x=110), B(h=4, x=450), C(h=6, x=NaN)], pans to x=450, and matches direct playCinderletDetonate(6) bit-for-bit', async () => {
      const eA = makeCinderletDetonateEvent({ mineId: 1, x: 110, hitCount: 1 });
      const eB = makeCinderletDetonateEvent({ mineId: 2, x: 450, hitCount: 4 });
      const eC = makeCinderletDetonateEvent({ mineId: 3, x: Number.NaN, hitCount: 6 });

      const directRef = captureIsolated((e) => e.playCinderletDetonate(6), 0x546501).snap;
      const expectedRefSnap = captureEventIsolated(
        [makeCinderletDetonateEvent({ x: 450, hitCount: 6 })],
        0x546501,
      ).snap;
      const expectedRefSha = await sha256Json(expectedRefSnap);
      const expectedDirectOscNoiseSha = await sha256Json({
        oscs: directRef.oscs,
        noises: directRef.noises,
      });

      const perms = all6Perms(eA, eB, eC);
      for (let p = 0; p < perms.length; p += 1) {
        const h = createUnlockedHarness({ seed: 0x546501 });
        const spy = vi.spyOn(h.engine, 'playCinderletDetonate');
        h.engine.consumeSimEvents(perms[p]!);
        const snap = sliceVoiceSnapshot(h.ctx, h.ctx.oscillators.length > 0, 0, 0, 0);
        const tel = h.engine.getTelemetry();
        h.engine.dispose();

        expect(spy, `perm=${p}: exact 1-arg playCinderletDetonate(6)`).toHaveBeenCalledTimes(1);
        expect(spy, `perm=${p}: coalesced max hitCount=6`).toHaveBeenCalledWith(6);
        expect(snap.oscs.length, `perm=${p}: 4 oscs at hitCount=6`).toBe(4);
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
          `perm=${p}: direct playCinderletDetonate(6) === batched osc/noise parity`,
        ).toBe(expectedDirectOscNoiseSha);
      }

      // Single x=NaN stays centered (0 panners, no throw) with 4-osc cluster resonance active
      const singleNaN = captureEventIsolated(
        [makeCinderletDetonateEvent({ x: Number.NaN, hitCount: 6 })],
        0x546501,
      );
      expect(singleNaN.snap.oscs.length).toBe(4);
      expect(singleNaN.snap.noises.length).toBe(2);
      expect(singleNaN.snap.pans.length).toBe(0);
      expect(await sha256Json(singleNaN.snap)).toBe(await sha256Json(directRef));

      // Mixed non-finite hitCount coalesces cleanly to finite cluster hitCount=5 in both orders
      const ref5Sha = await sha256Json(
        captureIsolated((e) => e.playCinderletDetonate(5), 0x546502).snap,
      );
      for (const batch of [
        [
          makeCinderletDetonateEvent({ mineId: 10, x: TURRET_X, hitCount: Number.NaN }),
          makeCinderletDetonateEvent({ mineId: 11, x: TURRET_X, hitCount: 5 }),
        ],
        [
          makeCinderletDetonateEvent({ mineId: 10, x: TURRET_X, hitCount: 5 }),
          makeCinderletDetonateEvent({ mineId: 11, x: TURRET_X, hitCount: Number.NEGATIVE_INFINITY }),
        ],
        [
          makeCinderletDetonateEvent({ mineId: 10, x: TURRET_X, hitCount: Number.POSITIVE_INFINITY }),
          makeCinderletDetonateEvent({ mineId: 11, x: TURRET_X, hitCount: 5 }),
        ],
      ]) {
        const res = captureEventIsolated(batch, 0x546502);
        expect(res.snap.oscs.length).toBe(4);
        expect(res.snap.noises.length).toBe(2);
        expect(await sha256Json(res.snap)).toBe(ref5Sha);
      }
    });

    it('produces pairwise distinct acoustic SHA-256 signatures across hitCount = 0..6, keeps cluster peak strictly below BossDeath reference, and preserves threshold gating in multi-event batches', async () => {
      const seed = 0x546503;
      const bossDeathSnap = captureIsolated((e) => e.playBossDeathExplosion(), seed).snap;
      const bossDeathEnv = measureEnvelopePeak(bossDeathSnap, 1.0);

      const digests = new Set<string>();
      for (const hitCount of [0, 1, 2, 3, 4, 5, 6] as const) {
        const snap = captureIsolated((e) => e.playCinderletDetonate(hitCount), seed).snap;
        const env = measureEnvelopePeak(snap, 1.0);
        expect(env.peak, `hitCount=${hitCount} below BossDeath ceiling`).toBeLessThan(
          bossDeathEnv.peak,
        );
        const digest = await sha256Json(snap);
        expect(digests.has(digest), `hitCount=${hitCount} unique digest`).toBe(false);
        digests.add(digest);
      }
      expect(digests.size).toBe(7);

      // Multi-event batch strictly below threshold (< 4) stays 3-osc baseline
      const belowBatch = captureEventIsolated(
        [
          makeCinderletDetonateEvent({ mineId: 1, x: 140, hitCount: 0 }),
          makeCinderletDetonateEvent({ mineId: 2, x: 400, hitCount: 3 }),
          makeCinderletDetonateEvent({ mineId: 3, x: 260, hitCount: 2 }),
        ],
        seed,
      );
      expect(belowBatch.snap.oscs.length).toBe(3);
      expect(belowBatch.snap.noises.length).toBe(2);
      expect(belowBatch.snap.pans[0]!).toBeCloseTo(computeSpatialPan(400), 6);

      // Adding one cluster hitCount=4 event upgrades the coalesced batch to 4 oscs
      const crossBatch = captureEventIsolated(
        [
          makeCinderletDetonateEvent({ mineId: 1, x: 140, hitCount: 0 }),
          makeCinderletDetonateEvent({ mineId: 2, x: 400, hitCount: 3 }),
          makeCinderletDetonateEvent({ mineId: 3, x: 200, hitCount: 4 }),
        ],
        seed,
      );
      expect(crossBatch.snap.oscs.length).toBe(4);
      expect(crossBatch.snap.noises.length).toBe(2);
      expect(crossBatch.snap.pans[0]!).toBeCloseTo(computeSpatialPan(200), 6);
    });
  });

  describe('6. Real stepSim + #39 ballistics-cluster-cinderlets E2E (4+ enemy cluster vs 2-enemy baseline)', () => {
    it('emits 4-osc pyro-cinder crystal harmonic bell on real stepSim 5-enemy cluster detonation vs 3-osc baseline on 2-enemy detonation', () => {
      const runRealSimCinderletDetonate = (
        bystanderOffsets: ReadonlyArray<readonly [number, number]>,
      ) => {
        const state = createSimState(54660, {
          turretSpec: {
            ...DEFAULT_TURRET_SPEC,
            spreadRad: 0,
            heatSpreadRad: 0,
            critChance: 1,
            damage: 25,
            fireRate: 12,
            pierce: 0,
            projectileSpeed: 40_000,
            knockback: 0,
            coolRate: 120,
          },
          maxHp: 5000,
          enableUpgrades: false,
          upgradeCards: ALL_UPGRADE_CARDS,
          tideProvider: makeEmptyTideProvider(),
        });
        keepCombatOpen(state);
        state.tide = 3;
        expect(applyUpgradeCard(state, 'ballistics-cluster-cinderlets', ALL_UPGRADE_CARDS)).toBe(
          true,
        );

        const anchorX = 160;
        const anchorY = 420;
        state.ashers.push(
          makeTestAsher({
            id: 901,
            x: anchorX,
            y: anchorY,
            hp: 5000,
            maxHp: 5000,
          }),
        );
        for (let i = 0; i < bystanderOffsets.length; i += 1) {
          const [dx, dy] = bystanderOffsets[i]!;
          state.ashers.push(
            makeTestAsher({
              id: 902 + i,
              x: anchorX + dx,
              y: anchorY + dy,
              hp: 5000,
              maxHp: 5000,
            }),
          );
        }

        const { ctx, engine } = createUnlockedHarness({ seed: 0x546601 });
        const origPlayCinderlet = engine.playCinderletDetonate.bind(engine);
        const captured: { snap: VoiceSnapshot | null; callCount: number; hitCountArg?: number } = {
          snap: null,
          callCount: 0,
        };

        vi.spyOn(engine, 'playCinderletDetonate').mockImplementation((hitCount?: number) => {
          const oStart = ctx.oscillators.length;
          const bStart = ctx.bufferSources.length;
          const pStart = ctx.panners.length;
          const played = origPlayCinderlet(hitCount);
          captured.callCount += 1;
          captured.hitCountArg = hitCount;
          captured.snap = sliceVoiceSnapshot(ctx, played, oStart, bStart, pStart);
          return played;
        });

        let cinderEvs: CinderletDetonateEvent[] = [];
        let firedOnce = false;
        for (let step = 0; step < 90; step += 1) {
          ctx.advanceTime(FIXED_DT_MS / 1000);
          const evs = stepSim(state, {
            aimX: anchorX,
            aimY: anchorY,
            holdFire: !firedOnce,
            throttleTier: 1,
          });
          if ((state.cinderlets?.length ?? 0) > 0) {
            firedOnce = true;
          }
          engine.consumeSimEvents(evs);
          const found = evs.filter(
            (e): e is CinderletDetonateEvent => e.type === 'cinderlet_detonate',
          );
          if (found.length > 0) {
            cinderEvs = found;
            break;
          }
        }

        engine.dispose();
        return { cinderEvs, captured };
      };

      // A. 5-enemy cluster tightly packed around anchor -> every scattered mine hits all 5 enemies
      // -> 4 oscs + 2 noises (+24ms triangle bandpass pyro-cinder bell)
      const cluster5 = runRealSimCinderletDetonate([
        [-3, -2],
        [3, -2],
        [-3, 2],
        [3, 2],
      ]);
      expect(
        cluster5.cinderEvs.length,
        'real stepSim 5-enemy cluster emits cinderlet_detonate',
      ).toBeGreaterThan(0);
      const maxHit5 = Math.max(...cluster5.cinderEvs.map((e) => e.hitCount));
      expect(maxHit5).toBeGreaterThanOrEqual(4);
      expect(cluster5.captured.callCount).toBe(1);
      expect(cluster5.captured.hitCountArg).toBe(maxHit5);
      expect(cluster5.captured.snap!.played).toBe(true);
      expect(cluster5.captured.snap!.oscs.length).toBe(4);
      expect(cluster5.captured.snap!.noises.length).toBe(2);
      expect(cluster5.captured.snap!.oscs[3]!.type).toBe('triangle');
      expect(cluster5.captured.snap!.oscs[3]!.filter?.type).toBe('bandpass');
      expect(
        cluster5.captured.snap!.oscs[3]!.startedAt! - cluster5.captured.snap!.oscs[0]!.startedAt!,
      ).toBeCloseTo(0.024, 6);
      // Coalesced spatial pan matches the highest-hitCount finite event's x
      const bestEv5 = cluster5.cinderEvs.reduce((best, cur) =>
        cur.hitCount > best.hitCount ? cur : best,
      );
      expect(cluster5.captured.snap!.pans[0]!).toBeCloseTo(computeSpatialPan(bestEv5.x), 6);

      // B. 2-enemy hit (anchor + 1 bystander) -> 3 oscs + 2 noises baseline
      const pair2 = runRealSimCinderletDetonate([[-3, -2]]);
      expect(
        pair2.cinderEvs.length,
        'real stepSim 2-enemy hit emits cinderlet_detonate',
      ).toBeGreaterThan(0);
      const maxHit2 = Math.max(...pair2.cinderEvs.map((e) => e.hitCount));
      expect(maxHit2).toBe(2);
      expect(pair2.captured.callCount).toBe(1);
      expect(pair2.captured.hitCountArg).toBe(2);
      expect(pair2.captured.snap!.played).toBe(true);
      expect(pair2.captured.snap!.oscs.length).toBe(3);
      expect(pair2.captured.snap!.noises.length).toBe(2);
    });
  });

  describe('7. Static signature lock, zero-GC pooling, & terminology hygiene on src/audio/soundEngine.ts', () => {
    it('locks exact 1-arg playCinderletDetonate signature, zero-GC scratch pooling, unchanged coalesceSlot routing, and zero forbidden terminology', () => {
      const soundSrc = readFileSync(resolve(process.cwd(), 'src/audio/soundEngine.ts'), 'utf8');

      // Exact 1-arg signature preserved
      expect(soundSrc).toContain('\n  playCinderletDetonate(hitCount?: number): boolean {');

      const cinderBody = extractMethodBody(soundSrc, 'playCinderletDetonate(');
      expect(cinderBody).toContain('Math.trunc(clampedHits)');
      expect(cinderBody).toContain('s.t[4]');
      expect(cinderBody).toContain('s.t[3]');
      expect(cinderBody).toContain('s.n[2]');
      expect(cinderBody).toMatch(/putFilteredTone\(\s*s,\s*3,/);

      // Zero extra PRNG steps (exact 1 call to this.p(), zero calls to nextPitchFactor/nextRandom)
      const pitchCalls = cinderBody.match(/this\.p\(\)/g) ?? [];
      expect(pitchCalls.length).toBe(1);
      expect(cinderBody).not.toContain('nextPitchFactor');
      expect(cinderBody).not.toContain('nextRandom');

      // Zero-GC discipline
      expect(cinderBody).not.toMatch(/this\.renderVoice\s*\(\s*\[/);
      expect(cinderBody).not.toMatch(/this\.renderVoice\s*\([^)]*,\s*\[/);
      expect(cinderBody).not.toMatch(/\.push\s*\(\s*\{/);
      expect(cinderBody).not.toMatch(/\bfilter\s*:\s*\{/);
      expect(cinderBody).not.toMatch(/=>/);
      expect(cinderBody).not.toMatch(/\bfunction\b/);
      expect(cinderBody).not.toContain('`');
      expect(cinderBody).not.toMatch(/\bany\b/);
      expect(cinderBody).not.toMatch(/\bfor\s*\([^)]*\bof\b/);
      expect(cinderBody).not.toMatch(/new\s+(?:Array|Set|Map|Object)\b/);

      // Unchanged consumeSimEvents routing
      const consumeBody = extractMethodBody(soundSrc, 'consumeSimEvents(');
      expect(consumeBody).toContain("case 'cinderlet_detonate':");
      expect(consumeBody).toContain('coalesceSlot(sc, 2, event.hitCount, event.x);');
      expect(consumeBody).toContain('this.playCinderletDetonate(bv[2]!);');

      // Forbidden terminology check across entire src/audio/soundEngine.ts
      const forbiddenStandaloneOrZombie = /(?:^|[^a-z])waves?(?:[^a-z]|$)|\bzombies?\b|僵尸|丧尸/i;
      const forbiddenCamelWave =
        /\b[wW]aves?(?!Shaper)[A-Z0-9_]|[a-z](?<!Periodic)Waves?(?!Shaper)(?![a-z])/;
      expect(forbiddenStandaloneOrZombie.test(soundSrc)).toBe(false);
      expect(forbiddenCamelWave.test(soundSrc)).toBe(false);
    });
  });
});
