import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  MAX_VOICES,
  MORTAR_DETONATE_COOLDOWN_MS,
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
  type MortarDetonateEventLike,
  type OscillatorNodeLike,
  type StereoPannerNodeLike,
} from '../src/audio/types.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import {
  DEFAULT_ASHER_SPEC,
  FIXED_DT_MS,
  TICK_RATE,
  TURRET_X,
  createSimState,
  stepSim,
  turretDefToCreateSimOptions,
  type AsherSpec,
  type MortarDetonateEvent,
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
    seed: options.seed ?? 0x525001,
  });
  engine.unlock();
  ctx.markGraphInitialized();
  return { ctx, engine };
}

function captureIsolated(
  fn: (engine: ProceduralSoundEngine, ctx: MockAudioContext) => boolean,
  seed = 0x525001,
): { readonly snap: VoiceSnapshot; readonly ctx: MockAudioContext } {
  const { ctx, engine } = createUnlockedHarness({ seed });
  const played = fn(engine, ctx);
  const snap = sliceVoiceSnapshot(ctx, played, 0, 0, 0);
  engine.dispose();
  return { snap, ctx };
}

function getPeakGainFromOps(ops: readonly CapturedParamOp[] | null): number {
  if (!ops) return 0;
  const attack = ops.find((op) => op.op === 'lin' && op.value > 0);
  return attack?.value ?? 0;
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
  durationSec = 0.44,
): { readonly peakAbs: number; readonly rms: number; readonly hasNonFinite: boolean; readonly midHighBandPower: number } {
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

  // Measure power in the 500..2200 Hz harmonic confirmation window during [18ms..160ms]
  const winStart = Math.floor(0.018 * sr);
  const winEnd = Math.min(totalSamples, Math.floor(0.16 * sr));
  const winLen = Math.max(16, winEnd - winStart);
  let midHighBandPower = 0;
  for (let f = 520; f <= 2120; f += 80) {
    const omega = (2 * Math.PI * f) / sr;
    let re = 0;
    let im = 0;
    for (let n = 0; n < winLen; n += 1) {
      const w = 0.5 * (1 - Math.cos((2 * Math.PI * n) / (winLen - 1)));
      const s = mix[winStart + n]! * w;
      re += s * Math.cos(omega * n);
      im -= s * Math.sin(omega * n);
    }
    midHighBandPower += (re * re + im * im) / (winLen * winLen);
  }

  return {
    peakAbs,
    rms: Math.sqrt(sumSq / totalSamples),
    hasNonFinite,
    midHighBandPower,
  };
}

function makeStaticTideProvider(spec: AsherSpec, count: number): (tide: number) => TideConfig {
  return (tide: number) => ({
    tide,
    name: `M5-25 迫击炮聚爆第 ${tide} 潮`,
    isBossTide: false,
    intermissionTicks: 20,
    groups: [
      {
        spec,
        count,
        spawnIntervalTicks: 1,
        startDelayTicks: 0,
        laneX: [TURRET_X],
      },
    ],
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('M5-25 Cinderlob large-cluster mortar detonation harmonic resonance audio', () => {
  describe('1. Bit-exact backward compatibility when clusterHitCount is omitted or < 3', () => {
    it('produces 100% SHA-256 bit-identical WebAudio graph & PRNG state for omitted/0/1/2/2.9/negative/non-finite/non-numeric clusterHitCount', async () => {
      const baseline = captureIsolated((e) => e.playMortarDetonate(70), 0x525101);
      expect(baseline.snap.played).toBe(true);
      expect(baseline.snap.oscs.length).toBe(2);
      expect(baseline.snap.noises.length).toBe(3);
      const baselineSha = await sha256Json(baseline.snap);

      // Also capture follow-up PRNG state for baseline
      const baseChain = createUnlockedHarness({ seed: 0x525101 });
      expect(baseChain.engine.playMortarDetonate(70)).toBe(true);
      baseChain.ctx.advanceTime(0.2);
      const baseOscStart = baseChain.ctx.oscillators.length;
      const baseBufStart = baseChain.ctx.bufferSources.length;
      const basePanStart = baseChain.ctx.panners.length;
      const baseFollowPlayed = baseChain.engine.playFire('ridgebreaker');
      const baseFollowSha = await sha256Json(
        sliceVoiceSnapshot(baseChain.ctx, baseFollowPlayed, baseOscStart, baseBufStart, basePanStart),
      );
      baseChain.engine.dispose();

      const nonClusterInputs: ReadonlyArray<{ readonly label: string; readonly arg: number | undefined }> = [
        { label: 'undefined', arg: undefined },
        { label: '0', arg: 0 },
        { label: '1', arg: 1 },
        { label: '2', arg: 2 },
        { label: '2.9', arg: 2.9 },
        { label: '2.9999', arg: 2.9999 },
        { label: '-3', arg: -3 },
        { label: 'NaN', arg: Number.NaN },
        { label: '+Infinity', arg: Number.POSITIVE_INFINITY },
        { label: '-Infinity', arg: Number.NEGATIVE_INFINITY },
        { label: '"4" as number', arg: '4' as unknown as number },
      ];

      for (const tc of nonClusterInputs) {
        const res = captureIsolated((e) => e.playMortarDetonate(70, tc.arg), 0x525101);
        expect(res.snap.played, tc.label).toBe(true);
        expect(res.snap.oscs.length, `${tc.label} osc count`).toBe(2);
        expect(res.snap.noises.length, `${tc.label} noise count`).toBe(3);
        expect(await sha256Json(res.snap), `${tc.label} SHA-256 parity`).toBe(baselineSha);

        const chain = createUnlockedHarness({ seed: 0x525101 });
        expect(chain.engine.playMortarDetonate(70, tc.arg), `${tc.label} chain`).toBe(true);
        chain.ctx.advanceTime(0.2);
        const oscS = chain.ctx.oscillators.length;
        const bufS = chain.ctx.bufferSources.length;
        const panS = chain.ctx.panners.length;
        const fPlayed = chain.engine.playFire('ridgebreaker');
        const fSha = await sha256Json(
          sliceVoiceSnapshot(chain.ctx, fPlayed, oscS, bufS, panS),
        );
        expect(fSha, `${tc.label} follow-up PRNG parity`).toBe(baseFollowSha);
        chain.engine.dispose();
      }
    });

    it('preserves exact baseline parity across default radius and large radius (95) when clusterHitCount < 3', async () => {
      const def1 = captureIsolated((e) => e.playMortarDetonate(), 0x525102);
      const def2 = captureIsolated((e) => e.playMortarDetonate(1, 0), 0x525102);
      expect(await sha256Json(def2.snap)).toBe(await sha256Json(def1.snap));

      const big1 = captureIsolated((e) => e.playMortarDetonate(95), 0x44101);
      const big2 = captureIsolated((e) => e.playMortarDetonate(95, 2), 0x44101);
      expect(big2.snap.oscs.length).toBe(2);
      expect(big2.snap.noises.length).toBe(3);
      expect(await sha256Json(big2.snap)).toBe(await sha256Json(big1.snap));
    });
  });

  describe('2. Large-cluster detonation (hitCount >= 3) resonance layer, tier escalation, plateau, & PRNG parity', () => {
    it('adds 3rd filtered triangle harmonic layer for hitCount >= 3 while keeping baseline layers bit-identical', async () => {
      const base = captureIsolated((e) => e.playMortarDetonate(70, 0), 0x525201);
      const cluster = captureIsolated((e) => e.playMortarDetonate(70, 3), 0x525201);

      expect(cluster.snap.played).toBe(true);
      expect(cluster.snap.oscs.length).toBe(3);
      expect(cluster.snap.noises.length).toBe(3);

      // Baseline tones (0..1) and noises (0..2) remain 100% bit-identical
      expect(await sha256Json(cluster.snap.oscs.slice(0, 2))).toBe(
        await sha256Json(base.snap.oscs),
      );
      expect(await sha256Json(cluster.snap.noises)).toBe(await sha256Json(base.snap.noises));

      // Verify pitch factor extracted directly from tone 0 (96 Hz * pitch)
      const pitch = base.snap.oscs[0]!.freqOps[0]!.value / 96;
      expect(pitch).toBeGreaterThan(0.9);
      expect(pitch).toBeLessThan(1.1);

      const resOsc = cluster.snap.oscs[2]!;
      expect(resOsc.type).toBe('triangle');
      expect(resOsc.startedAt).toBeCloseTo(1.0 + 0.018, 6);
      expect(resOsc.freqOps.length).toBe(2);
      expect(resOsc.freqOps[0]!.value).toBeCloseTo(520 * pitch, 6);
      expect(resOsc.freqOps[1]!.value).toBeCloseTo(780 * pitch, 6);
      expect(resOsc.freqOps[1]!.time - resOsc.freqOps[0]!.time).toBeCloseTo(0.14, 6);

      // Clean bandpass filter with Q = 3.2 sweeping 1180 -> 1680 Hz
      expect(resOsc.filter).not.toBeNull();
      expect(resOsc.filter!.type).toBe('bandpass');
      expect(resOsc.filter!.qOps[0]!.value).toBeCloseTo(3.2, 6);
      expect(resOsc.filter!.freqOps[0]!.value).toBeCloseTo(1180 * pitch, 6);
      expect(resOsc.filter!.freqOps[1]!.value).toBeCloseTo(1680 * pitch, 6);

      // Clean ADR envelope strictly inside 0.16s (well inside 0.40s blast envelope) & bounded gain
      const gOps = resOsc.gainOps!;
      expect(gOps.length).toBe(4);
      expect(gOps[0]!.op).toBe('set');
      expect(gOps[0]!.value).toBe(0);
      expect(gOps[0]!.time).toBeCloseTo(1.018, 6);
      expect(gOps[1]!.op).toBe('lin');
      expect(gOps[1]!.time - gOps[0]!.time).toBeCloseTo(0.002, 6);
      expect(gOps[2]!.op).toBe('exp');
      expect(gOps[3]!.op).toBe('lin');
      expect(gOps[3]!.value).toBe(0);
      expect(gOps[3]!.time - 1.0).toBeLessThan(0.16);
      expect(gOps[3]!.time - gOps[0]!.time).toBeCloseTo(0.14, 6);

      // Every single layer peakGain strictly < 0.5 and finite
      for (const osc of cluster.snap.oscs) {
        const pk = getPeakGainFromOps(osc.gainOps);
        expect(Number.isFinite(pk)).toBe(true);
        expect(pk).toBeGreaterThan(0);
        expect(pk).toBeLessThan(0.5);
      }
      for (const noise of cluster.snap.noises) {
        const pk = getPeakGainFromOps(noise.gainOps);
        expect(Number.isFinite(pk)).toBe(true);
        expect(pk).toBeGreaterThan(0);
        expect(pk).toBeLessThan(0.5);
      }
    });

    it('escalates strictly across hitCount 3 -> 4 -> 5 -> 6, truncates fractional hits, and clamps plateau at hitCount >= 6 (6 === 99 === 1e308)', async () => {
      const tiers = [3, 4, 5, 6] as const;
      const snaps = tiers.map((hits) => captureIsolated((e) => e.playMortarDetonate(70, hits), 0x525202).snap);
      const pitch = snaps[0]!.oscs[0]!.freqOps[0]!.value / 96;
      const expectedBase = Math.pow(10, -5.5 / 20); // normalizedScale = 1.0 at radius 70

      let prevStartHz = 0;
      let prevEndHz = 0;
      let prevFltStartHz = 0;
      let prevFltEndHz = 0;
      let prevPeakGain = 0;

      for (let tier = 0; tier < tiers.length; tier += 1) {
        const snap = snaps[tier]!;
        expect(snap.oscs.length).toBe(3);
        expect(snap.noises.length).toBe(3);
        const osc2 = snap.oscs[2]!;
        const startHz = osc2.freqOps[0]!.value;
        const endHz = osc2.freqOps[1]!.value;
        const fltStartHz = osc2.filter!.freqOps[0]!.value;
        const fltEndHz = osc2.filter!.freqOps[1]!.value;
        const peakGain = getPeakGainFromOps(osc2.gainOps);

        expect(startHz).toBeCloseTo((520 + tier * 45) * pitch, 6);
        expect(endHz).toBeCloseTo((780 + tier * 65) * pitch, 6);
        expect(fltStartHz).toBeCloseTo((1180 + tier * 90) * pitch, 6);
        expect(fltEndHz).toBeCloseTo((1680 + tier * 110) * pitch, 6);
        expect(peakGain).toBeCloseTo(expectedBase * (0.2 + tier * 0.02), 6);
        expect(peakGain).toBeLessThan(0.5);

        expect(startHz).toBeGreaterThan(prevStartHz);
        expect(endHz).toBeGreaterThan(prevEndHz);
        expect(fltStartHz).toBeGreaterThan(prevFltStartHz);
        expect(fltEndHz).toBeGreaterThan(prevFltEndHz);
        expect(peakGain).toBeGreaterThan(prevPeakGain);

        prevStartHz = startHz;
        prevEndHz = endHz;
        prevFltStartHz = fltStartHz;
        prevFltEndHz = fltEndHz;
        prevPeakGain = peakGain;
      }

      // Fractional counts truncate cleanly to integer tier
      expect(
        await sha256Json(captureIsolated((e) => e.playMortarDetonate(70, 3.9), 0x525202).snap),
      ).toBe(await sha256Json(snaps[0]!));
      expect(
        await sha256Json(captureIsolated((e) => e.playMortarDetonate(70, 4.7), 0x525202).snap),
      ).toBe(await sha256Json(snaps[1]!));
      expect(
        await sha256Json(captureIsolated((e) => e.playMortarDetonate(70, 5.99), 0x525202).snap),
      ).toBe(await sha256Json(snaps[2]!));

      // Plateau clamp: 6 === 7 === 99 === 1e308 === Number.MAX_VALUE
      const tier3Sha = await sha256Json(snaps[3]!);
      for (const highHits of [7, 12, 99, 1e308, Number.MAX_VALUE]) {
        const highSnap = captureIsolated((e) => e.playMortarDetonate(70, highHits), 0x525202).snap;
        expect(highSnap.oscs.length, `hits=${highHits}`).toBe(3);
        expect(await sha256Json(highSnap), `plateau hits=${highHits}`).toBe(tier3Sha);
      }
    });

    it('consumes ZERO extra PRNG steps vs baseline call and leaks ZERO stale scratch into subsequent voices', async () => {
      const runSeq = async (firstClusterHits: number) => {
        const h = createUnlockedHarness({ seed: 0x525203 });
        expect(h.engine.playMortarDetonate(70, firstClusterHits)).toBe(true);
        h.ctx.advanceTime(0.25);

        const o1 = h.ctx.oscillators.length;
        const b1 = h.ctx.bufferSources.length;
        const p1 = h.ctx.panners.length;
        const pFollowMortar = h.engine.playMortarDetonate(70, 0);
        const followMortarSnap = sliceVoiceSnapshot(h.ctx, pFollowMortar, o1, b1, p1);

        h.ctx.advanceTime(0.25);
        const o2 = h.ctx.oscillators.length;
        const b2 = h.ctx.bufferSources.length;
        const p2 = h.ctx.panners.length;
        const pFire = h.engine.playFire('ridgebreaker');
        const followFireSnap = sliceVoiceSnapshot(h.ctx, pFire, o2, b2, p2);

        h.engine.dispose();
        return {
          followMortarSha: await sha256Json(followMortarSnap),
          followMortarOscCount: followMortarSnap.oscs.length,
          followFireSha: await sha256Json(followFireSnap),
        };
      };

      const baseSeq = await runSeq(0);
      expect(baseSeq.followMortarOscCount).toBe(2);

      for (const hits of [3, 4, 5, 6, 99]) {
        const clusterSeq = await runSeq(hits);
        expect(clusterSeq.followMortarOscCount, `hits=${hits} follow mortar oscs`).toBe(2);
        expect(clusterSeq.followMortarSha, `hits=${hits} follow mortar SHA-256`).toBe(
          baseSeq.followMortarSha,
        );
        expect(clusterSeq.followFireSha, `hits=${hits} follow fire PRNG SHA-256`).toBe(
          baseSeq.followFireSha,
        );
      }
    });

    it('renders clean bounded offline PCM below clipping with distinct harmonic confirmation energy over baseline', () => {
      const base = createUnlockedHarness({ seed: 0x525204 });
      expect(base.engine.playMortarDetonate(70, 0)).toBe(true);
      const baseMetrics = renderVoiceOffline(base.ctx, 1.0);
      base.engine.dispose();
      expect(baseMetrics.hasNonFinite).toBe(false);
      expect(baseMetrics.peakAbs).toBeGreaterThan(0.05);
      expect(baseMetrics.peakAbs).toBeLessThan(0.85);

      for (const hits of [3, 6]) {
        const cl = createUnlockedHarness({ seed: 0x525204 });
        expect(cl.engine.playMortarDetonate(70, hits)).toBe(true);
        const clMetrics = renderVoiceOffline(cl.ctx, 1.0);
        cl.engine.dispose();
        expect(clMetrics.hasNonFinite, `hits=${hits} finite PCM`).toBe(false);
        expect(clMetrics.peakAbs, `hits=${hits} no clipping`).toBeLessThan(0.85);
        expect(clMetrics.midHighBandPower, `hits=${hits} harmonic lift`).toBeGreaterThan(
          baseMetrics.midHighBandPower,
        );
      }
    });
  });

  describe('3. Throttle-first, fail-closed guards, spatial pan, voice cap, & dispose() zero leaks', () => {
    it('enforces throttle-first (MORTAR_DETONATE_COOLDOWN_MS = 90ms): 0 WebAudio nodes & 0 PRNG advance while throttled, resumes cleanly at >= 90ms', async () => {
      expect(MORTAR_DETONATE_COOLDOWN_MS).toBe(90);

      const spammed = createUnlockedHarness({ seed: 0x525301 });
      const clean = createUnlockedHarness({ seed: 0x525301 });

      expect(spammed.engine.playMortarDetonate(70, 4)).toBe(true);
      expect(clean.engine.playMortarDetonate(70, 4)).toBe(true);

      const nodesAfterFirst = spammed.ctx.allVoiceNodes.length;
      const throttledBefore = spammed.engine.getTelemetry().throttledCount;

      // Rapid cluster calls within < 90ms MUST create 0 nodes and advance 0 PRNG steps
      for (const dtSec of [0, 0.03, 0.059]) {
        spammed.ctx.advanceTime(dtSec);
        expect(spammed.engine.playMortarDetonate(70, 6)).toBe(false);
      }
      expect(spammed.ctx.allVoiceNodes.length).toBe(nodesAfterFirst);
      expect(spammed.engine.getTelemetry().throttledCount).toBe(throttledBefore + 3);

      // Advance both engines to exactly +95ms past the first detonation -> must resume with identical PRNG state
      const resumeTime = 1.0 + MORTAR_DETONATE_COOLDOWN_MS / 1000 + 0.005;
      spammed.ctx.currentTime = resumeTime;
      clean.ctx.currentTime = resumeTime;

      const oS = spammed.ctx.oscillators.length;
      const bS = spammed.ctx.bufferSources.length;
      const pS = spammed.ctx.panners.length;
      const oC = clean.ctx.oscillators.length;
      const bC = clean.ctx.bufferSources.length;
      const pC = clean.ctx.panners.length;

      const playedS = spammed.engine.playMortarDetonate(70, 5);
      const playedC = clean.engine.playMortarDetonate(70, 5);
      expect(playedS).toBe(true);
      expect(playedC).toBe(true);

      const snapS = sliceVoiceSnapshot(spammed.ctx, playedS, oS, bS, pS);
      const snapC = sliceVoiceSnapshot(clean.ctx, playedC, oC, bC, pC);
      expect(snapS.oscs.length).toBe(3);
      expect(snapS.noises.length).toBe(3);
      expect(await sha256Json(snapS)).toBe(await sha256Json(snapC));

      spammed.engine.dispose();
      clean.engine.dispose();
    });

    it('fails closed with 0 WebAudio nodes when locked, muted, masterVolume=0, suspended, or disposed, and dispose() disconnects 100% of nodes idempotently', () => {
      const ctx = new MockAudioContext(44100);
      const engine = new ProceduralSoundEngine({ contextFactory: () => ctx, seed: 0x525302 });

      // 1. Pre-unlock (locked)
      expect(engine.playMortarDetonate(70, 4)).toBe(false);
      expect(ctx.allVoiceNodes.length).toBe(0);

      // 2. Unlocked + muted
      engine.unlock();
      ctx.markGraphInitialized();
      engine.setMuted(true);
      expect(engine.playMortarDetonate(70, 5)).toBe(false);
      expect(ctx.allVoiceNodes.length).toBe(0);

      // 3. Unmuted + masterVolume === 0
      engine.setMuted(false);
      engine.setMasterVolume(0);
      expect(engine.playMortarDetonate(70, 6)).toBe(false);
      expect(ctx.allVoiceNodes.length).toBe(0);

      // 4. Suspended AudioContext
      engine.setMasterVolume(1);
      ctx.state = 'suspended';
      expect(engine.playMortarDetonate(70, 4)).toBe(false);
      expect(ctx.allVoiceNodes.length).toBe(0);

      // 5. Running + spatial pan left -> creates panner + 3 oscs + 3 noises
      ctx.state = 'running';
      engine.setNextVoicePanFromX(120);
      expect(engine.playMortarDetonate(70, 4)).toBe(true);
      expect(ctx.oscillators.length).toBe(3);
      expect(ctx.bufferSources.length).toBe(3);
      expect(ctx.panners.length).toBe(1);
      expect(ctx.panners[0]!.pan.value).toBeCloseTo(computeSpatialPan(120), 6);
      expect(ctx.panners[0]!.pan.value).toBeLessThan(0);
      expect(engine.getTelemetry().activeVoices).toBe(1);

      // 6. dispose() stops & disconnects 100% of tracked nodes with 0 leaks and is idempotent
      engine.dispose();
      expect(engine.getTelemetry().activeVoices).toBe(0);
      for (const node of ctx.allVoiceNodes) {
        expect(node.disconnectCount).toBeGreaterThanOrEqual(1);
      }
      const countAfterDispose = ctx.allVoiceNodes.length;
      expect(engine.playMortarDetonate(70, 6)).toBe(false);
      expect(ctx.allVoiceNodes.length).toBe(countAfterDispose);

      expect(() => engine.dispose()).not.toThrow();
      expect(engine.playMortarDetonate(70, 3)).toBe(false);
      expect(ctx.allVoiceNodes.length).toBe(countAfterDispose);
    });

    it('keeps activeVoices within MAX_VOICES under sustained cluster detonation storm and releases cleanly on end', () => {
      const h = createUnlockedHarness({ seed: 0x525303 });
      for (let i = 0; i < 40; i += 1) {
        h.ctx.advanceTime(0.095);
        expect(h.engine.playMortarDetonate(70, 3 + (i % 5))).toBe(true);
        expect(h.engine.getTelemetry().activeVoices).toBeLessThanOrEqual(MAX_VOICES);
      }
      h.ctx.triggerAllEnded();
      expect(h.engine.getTelemetry().activeVoices).toBe(0);
      h.engine.dispose();
    });
  });

  describe('4. consumeSimEvents() integration & real stepSim cinderlob 4-asher vs 2-asher detonation', () => {
    it('routes hitCount and spatial pan cleanly through consumeSimEvents() for cluster (>=3), baseline (<=2), NaN coords, and omitted/non-numeric hitCount', async () => {
      // A. Cluster event (hitCount: 4, left side x = 120)
      {
        const h = createUnlockedHarness({ seed: 0x525401 });
        const ev: MortarDetonateEventLike = {
          type: 'mortar_detonate',
          x: 120,
          y: 400,
          radius: 67,
          hitCount: 4,
        };
        h.engine.consumeSimEvents([ev]);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        expect(snap.oscs.length).toBe(3);
        expect(snap.noises.length).toBe(3);
        expect(snap.pans.length).toBe(1);
        expect(snap.pans[0]!).toBeCloseTo(computeSpatialPan(120), 6);
        expect(snap.pans[0]!).toBeLessThan(0);

        // Must match direct setNextVoicePanFromX(120) + playMortarDetonate(67, 4) bit-for-bit
        const direct = captureIsolated((e) => {
          e.setNextVoicePanFromX(120);
          return e.playMortarDetonate(67, 4);
        }, 0x525401);
        expect(await sha256Json(snap)).toBe(await sha256Json(direct.snap));
        h.engine.dispose();
      }

      // B. Baseline event (hitCount: 2, left side x = 120)
      {
        const h = createUnlockedHarness({ seed: 0x525401 });
        const ev: MortarDetonateEventLike = {
          type: 'mortar_detonate',
          x: 120,
          y: 400,
          radius: 67,
          hitCount: 2,
        };
        h.engine.consumeSimEvents([ev]);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        expect(snap.oscs.length).toBe(2);
        expect(snap.noises.length).toBe(3);
        expect(snap.pans.length).toBe(1);
        expect(snap.pans[0]!).toBeCloseTo(computeSpatialPan(120), 6);
        h.engine.dispose();
      }

      // C. Invalid x = NaN centers pan (0 panners, no throw) while preserving 3-osc cluster resonance
      {
        const h = createUnlockedHarness({ seed: 0x525402 });
        const ev: MortarDetonateEventLike = {
          type: 'mortar_detonate',
          x: Number.NaN,
          y: 400,
          radius: 67,
          hitCount: 5,
        };
        expect(() => h.engine.consumeSimEvents([ev])).not.toThrow();
        expect(h.ctx.oscillators.length).toBe(3);
        expect(h.ctx.bufferSources.length).toBe(3);
        expect(h.ctx.panners.length).toBe(0);
        h.engine.dispose();
      }

      // D. Omitted or adversarial non-numeric hitCount falls back cleanly to 2-osc baseline
      for (const badHitCount of [undefined, '5' as unknown as number]) {
        const h = createUnlockedHarness({ seed: 0x525403 });
        const ev: MortarDetonateEventLike =
          badHitCount === undefined
            ? { type: 'mortar_detonate', x: 420, y: 400, radius: 67 }
            : { type: 'mortar_detonate', x: 420, y: 400, radius: 67, hitCount: badHitCount };
        h.engine.consumeSimEvents([ev]);
        expect(h.ctx.oscillators.length).toBe(2);
        expect(h.ctx.bufferSources.length).toBe(3);
        expect(h.ctx.panners.length).toBe(1);
        expect(h.ctx.panners[0]!.pan.value).toBeGreaterThan(0);
        h.engine.dispose();
      }

      // E. [Audit R45-2 P1] Same-batch mortar_detonate coalescing: highest hitCount wins (never throttled by earlier edge/miss shell)
      {
        // E1: low-hit outer shell first, high-hit cluster shell second -> selects hitCount=5 (tier 2, 610->910Hz, centered x=270, 0 throttled)
        const h = createUnlockedHarness({ seed: 0x525410 });
        h.engine.consumeSimEvents([
          { type: 'mortar_detonate', x: 120, y: 380, radius: 67, hitCount: 1 },
          { type: 'mortar_detonate', x: 270, y: 380, radius: 67, hitCount: 5 },
        ]);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        expect(snap.oscs.length, 'coalesced [hitCount:1, hitCount:5] emits 3-osc cluster blast').toBe(3);
        expect(snap.oscs[2]!.type).toBe('triangle');
        expect(snap.pans.length, 'center x=270 has 0 panners (did not latch x=120 miss shell)').toBe(0);
        expect(h.engine.getTelemetry().throttledCount, 'coalesced batch burns 0 throttles').toBe(0);

        const direct = captureIsolated((e) => {
          e.setNextVoicePanFromX(270);
          return e.playMortarDetonate(67, 5);
        }, 0x525410);
        expect(await sha256Json(snap)).toBe(await sha256Json(direct.snap));
        h.engine.dispose();
      }
      {
        // E2: tier-0 (hitCount=3) first, tier-3 (hitCount=6) second -> selects tier-3 (hitCount=6, right pan x=420)
        const h = createUnlockedHarness({ seed: 0x525411 });
        h.engine.consumeSimEvents([
          { type: 'mortar_detonate', x: 120, y: 380, radius: 67, hitCount: 3 },
          { type: 'mortar_detonate', x: 420, y: 380, radius: 67, hitCount: 6 },
        ]);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        expect(snap.oscs.length).toBe(3);
        expect(snap.pans.length).toBe(1);
        expect(snap.pans[0]!).toBeCloseTo(computeSpatialPan(420), 6);
        const direct = captureIsolated((e) => {
          e.setNextVoicePanFromX(420);
          return e.playMortarDetonate(67, 6);
        }, 0x525411);
        expect(await sha256Json(snap)).toBe(await sha256Json(direct.snap));
        h.engine.dispose();
      }
      {
        // E3: highest hitCount first, lower hitCount second -> keeps first winner (hitCount=5, left pan x=120)
        const h = createUnlockedHarness({ seed: 0x525412 });
        h.engine.consumeSimEvents([
          { type: 'mortar_detonate', x: 120, y: 380, radius: 67, hitCount: 5 },
          { type: 'mortar_detonate', x: 420, y: 380, radius: 67, hitCount: 1 },
        ]);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        expect(snap.oscs.length).toBe(3);
        expect(snap.pans.length).toBe(1);
        expect(snap.pans[0]!).toBeCloseTo(computeSpatialPan(120), 6);
        h.engine.dispose();
      }
      {
        // E4: equal hitCount tie-breaks by larger finite radius, then finite x over NaN
        const h = createUnlockedHarness({ seed: 0x525413 });
        h.engine.consumeSimEvents([
          { type: 'mortar_detonate', x: Number.NaN, y: 380, radius: 55, hitCount: 4 },
          { type: 'mortar_detonate', x: 420, y: 380, radius: 85, hitCount: 4 },
        ]);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        const direct = captureIsolated((e) => {
          e.setNextVoicePanFromX(420);
          return e.playMortarDetonate(85, 4);
        }, 0x525413);
        expect(await sha256Json(snap)).toBe(await sha256Json(direct.snap));
        h.engine.dispose();
      }
      {
        // E5: equal hitCount & radius with x=NaN first, finite x=180 second -> prefers finite x=180
        const h = createUnlockedHarness({ seed: 0x525414 });
        h.engine.consumeSimEvents([
          { type: 'mortar_detonate', x: Number.NaN, y: 380, radius: 67, hitCount: 4 },
          { type: 'mortar_detonate', x: 180, y: 380, radius: 67, hitCount: 4 },
        ]);
        expect(h.ctx.panners.length).toBe(1);
        expect(h.ctx.panners[0]!.pan.value).toBeCloseTo(computeSpatialPan(180), 6);
        h.engine.dispose();
      }
      {
        // E6: [Audit R48-4 P2 tightened] real multi-shell stepSim (cinderlob projectileCount=3 sharing fuseTicks):
        // outer left shell misses (hitCount=0), center shell hits 4-asher cluster in same tick -> spy directly on
        // playMortarDetonate to prove coalesced args [blastR, 4] and exact 3-osc +18ms bandpass triangle resonance slice!
        const opts = turretDefToCreateSimOptions(TURRET_BY_ID.cinderlob);
        const state = createSimState(7529, {
          ...opts,
          turretSpec: {
            ...opts.turretSpec,
            projectileCount: 3,
            spreadRad: 0.45,
            heatSpreadRad: 0,
            critChance: 0,
          },
          enableUpgrades: false,
          totalTides: 2,
          tideProvider: makeStaticTideProvider(
            { ...DEFAULT_ASHER_SPEC, maxHp: 5000, speed: 0, radius: 16, kbResist: 1 },
            4,
          ),
        });
        for (let i = 0; i < 4; i += 1) {
          stepSim(state, { aimX: TURRET_X, aimY: 380, holdFire: false });
        }
        const positions: ReadonlyArray<readonly [number, number]> = [
          [TURRET_X - 18, 380 - 12],
          [TURRET_X + 18, 380 - 12],
          [TURRET_X - 18, 380 + 12],
          [TURRET_X + 18, 380 + 12],
        ];
        for (let i = 0; i < 4; i += 1) {
          state.ashers[i]!.x = positions[i]![0];
          state.ashers[i]!.y = positions[i]![1];
        }
        const { ctx, engine } = createUnlockedHarness({ seed: 0x525415 });
        const origPlayMortar = engine.playMortarDetonate.bind(engine);
        const mortarCalls: Array<{
          readonly args: readonly [number | undefined, number | undefined];
          readonly snap: VoiceSnapshot;
        }> = [];
        vi.spyOn(engine, 'playMortarDetonate').mockImplementation(
          (intensityOrRadius?: number, clusterHitCount?: number) => {
            const oscStart = ctx.oscillators.length;
            const bufStart = ctx.bufferSources.length;
            const panStart = ctx.panners.length;
            const played = origPlayMortar(intensityOrRadius, clusterHitCount);
            mortarCalls.push({
              args: [intensityOrRadius, clusterHitCount],
              snap: sliceVoiceSnapshot(ctx, played, oscStart, bufStart, panStart),
            });
            return played;
          },
        );
        const fuseTicks = Math.round(TURRET_BY_ID.cinderlob.stats.fuseSec * TICK_RATE);
        let batchDets: MortarDetonateEvent[] = [];
        for (let step = 0; step < fuseTicks + 8; step += 1) {
          ctx.advanceTime(FIXED_DT_MS / 1000);
          const evs = stepSim(state, { aimX: TURRET_X, aimY: 380, holdFire: step === 0 });
          const dets = evs.filter((e): e is MortarDetonateEvent => e.type === 'mortar_detonate');
          engine.consumeSimEvents(evs);
          if (dets.length > 0) {
            batchDets = dets;
            break;
          }
        }
        expect(batchDets.length, 'multi-shell cinderlob emits >=2 same-tick mortar_detonate events').toBeGreaterThanOrEqual(2);
        expect(batchDets[0]!.hitCount, 'outer left shell detonates first with hitCount < 3').toBeLessThan(3);
        const bestDet = batchDets.reduce((best, cur) => (cur.hitCount > best.hitCount ? cur : best));
        expect(bestDet.hitCount, 'center shell hits all 4 ashers in same tick').toBe(4);
        expect(mortarCalls.length, 'coalesced batch invokes playMortarDetonate exactly once').toBe(1);
        expect(mortarCalls[0]!.args, 'coalesced call receives [blastR, 4]').toEqual([bestDet.radius, 4]);
        const detSnap = mortarCalls[0]!.snap;
        expect(detSnap.played).toBe(true);
        expect(detSnap.oscs.length, 'exact 3-osc cluster mortar detonation slice').toBe(3);
        expect(detSnap.oscs[2]!.type).toBe('triangle');
        expect(detSnap.oscs[2]!.startedAt! - detSnap.oscs[0]!.startedAt!).toBeCloseTo(0.018, 6);
        engine.dispose();
      }
      {
        // E7: [Audit R48-2 P2] Non-finite/non-positive intensity MUST fall back cleanly to valid radius
        // (tested both with radius=45 where gain differs measurably from 1.0, AND tie-breaking against radius=50!)
        for (const badIntensity of [Number.NaN, Number.POSITIVE_INFINITY, 0, -2] as const) {
          const h = createUnlockedHarness({ seed: 0x525420 });
          h.engine.consumeSimEvents([
            { type: 'mortar_detonate', x: 270, y: 380, intensity: badIntensity, radius: 45, hitCount: 4 },
          ]);
          const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
          const direct = captureIsolated((e) => {
            e.setNextVoicePanFromX(270);
            return e.playMortarDetonate(45, 4);
          }, 0x525420);
          expect(
            await sha256Json(snap),
            `intensity=${String(badIntensity)} falls back cleanly to radius=45 (not default 1.0)`,
          ).toBe(await sha256Json(direct.snap));
          h.engine.dispose();

          const hTie = createUnlockedHarness({ seed: 0x525424 });
          hTie.engine.consumeSimEvents([
            { type: 'mortar_detonate', x: 120, y: 380, intensity: badIntensity, radius: 95, hitCount: 4 },
            { type: 'mortar_detonate', x: 420, y: 380, radius: 50, hitCount: 4 },
          ]);
          const snapTie = sliceVoiceSnapshot(hTie.ctx, true, 0, 0, 0);
          const directTie = captureIsolated((e) => {
            e.setNextVoicePanFromX(120);
            return e.playMortarDetonate(95, 4);
          }, 0x525424);
          expect(
            await sha256Json(snapTie),
            `intensity=${String(badIntensity)} + radius=95 preserves rank 1.2 over radius=50`,
          ).toBe(await sha256Json(directTie.snap));
          hTie.engine.dispose();
        }
      }
      {
        // E8: [Audit R48-2 + R60 #5 P2] Fractional hitCount truncates to integer tier (bidirectional order-independence)
        const e8Cases = [
          [
            '3.9 vs 3.1 -> 95@420',
            0x525421,
            { type: 'mortar_detonate' as const, x: 120, y: 380, radius: 55, hitCount: 3.9 },
            { type: 'mortar_detonate' as const, x: 420, y: 380, radius: 95, hitCount: 3.1 },
            420,
            95,
            3,
          ],
          [
            '0.5 vs 0 -> 95@420',
            0x525422,
            { type: 'mortar_detonate' as const, x: 120, y: 380, radius: 55, hitCount: 0.5 },
            { type: 'mortar_detonate' as const, x: 420, y: 380, radius: 95, hitCount: 0 },
            420,
            95,
            0,
          ],
        ] as const;
        for (const [label, seed, a, b, winX, winR, winH] of e8Cases) {
          const direct = captureIsolated((e) => {
            e.setNextVoicePanFromX(winX);
            return e.playMortarDetonate(winR, winH);
          }, seed);
          const expectedSha = await sha256Json(direct.snap);
          for (const [ord, batch] of [
            ['AB', [a, b]],
            ['BA', [b, a]],
          ] as const) {
            const h = createUnlockedHarness({ seed });
            h.engine.consumeSimEvents(batch);
            expect(await sha256Json(sliceVoiceSnapshot(h.ctx, true, 0, 0, 0)), `E8 ${label} (${ord})`).toBe(
              expectedSha,
            );
            h.engine.dispose();
          }
        }
      }
      {
        // E9: [Audit R48-2 + R60 #5 P2] Mixed radius vs intensity tie-break (bidirectional)
        const direct = captureIsolated((e) => {
          e.setNextVoicePanFromX(420);
          return e.playMortarDetonate(1.2, 4);
        }, 0x525423);
        const expectedSha = await sha256Json(direct.snap);
        const evRad = { type: 'mortar_detonate' as const, x: 120, y: 380, radius: 50, hitCount: 4 };
        const evInt = { type: 'mortar_detonate' as const, x: 420, y: 380, intensity: 1.2, hitCount: 4 };
        for (const [ord, batch] of [
          ['rad-first', [evRad, evInt]],
          ['int-first', [evInt, evRad]],
        ] as const) {
          const h = createUnlockedHarness({ seed: 0x525423 });
          h.engine.consumeSimEvents(batch);
          expect(
            await sha256Json(sliceVoiceSnapshot(h.ctx, true, 0, 0, 0)),
            `E9 intensity=1.2 beats radius=50 (${ord})`,
          ).toBe(expectedSha);
          h.engine.dispose();
        }
      }
      {
        // E10: [Audit R51-2 P2] Winning mortar_detonate with x=NaN MUST preserve finite pan x from other same-batch event (both orders)
        for (const [label, batch] of [
          [
            'finite-first',
            [
              { type: 'mortar_detonate' as const, x: 60, y: 380, radius: 67, hitCount: 1 },
              { type: 'mortar_detonate' as const, x: Number.NaN, y: 380, radius: 67, hitCount: 5 },
            ],
          ],
          [
            'nan-first',
            [
              { type: 'mortar_detonate' as const, x: Number.NaN, y: 380, radius: 67, hitCount: 5 },
              { type: 'mortar_detonate' as const, x: 60, y: 380, radius: 67, hitCount: 1 },
            ],
          ],
        ] as const) {
          const h = createUnlockedHarness({ seed: 0x525425 });
          h.engine.consumeSimEvents(batch);
          const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
          expect(snap.oscs.length, `R51-2 E10 (${label}) keeps 3-osc cluster resonance`).toBe(3);
          expect(snap.pans.length, `R51-2 E10 (${label}) preserves finite pan x=60`).toBe(1);
          expect(snap.pans[0]!).toBeCloseTo(computeSpatialPan(60), 6);
          h.engine.dispose();
        }
      }
      {
        // E11: [Audit R51-2 + R60 #5 P2] Effective acoustic cluster tier (0 for <3, 3..6 capped at 6) — bidirectional!
        const e11Cases = [
          [
            '[radius=95/h=0] beats [radius=40/h=2]',
            0x525426,
            { type: 'mortar_detonate' as const, x: 120, y: 380, radius: 95, hitCount: 0 },
            { type: 'mortar_detonate' as const, x: 420, y: 380, radius: 40, hitCount: 2 },
            120,
            95,
            0,
          ],
          [
            '[radius=95/h=6] beats [radius=40/h=9]',
            0x525427,
            { type: 'mortar_detonate' as const, x: 120, y: 380, radius: 95, hitCount: 6 },
            { type: 'mortar_detonate' as const, x: 420, y: 380, radius: 40, hitCount: 9 },
            120,
            95,
            6,
          ],
        ] as const;
        for (const [label, seed, a, b, winX, winR, winH] of e11Cases) {
          const direct = captureIsolated((e) => {
            e.setNextVoicePanFromX(winX);
            return e.playMortarDetonate(winR, winH);
          }, seed);
          const expectedSha = await sha256Json(direct.snap);
          for (const [ord, batch] of [
            ['AB', [a, b]],
            ['BA', [b, a]],
          ] as const) {
            const h = createUnlockedHarness({ seed });
            h.engine.consumeSimEvents(batch);
            expect(await sha256Json(sliceVoiceSnapshot(h.ctx, true, 0, 0, 0)), `E11 ${label} (${ord})`).toBe(
              expectedSha,
            );
            h.engine.dispose();
          }
        }
      }
    });

    it('synthesizes 3-osc cluster blast on real stepSim cinderlob 4-asher cluster vs 2-osc baseline blast on 2-asher hit', () => {
      const runRealSimScenario = (asherPositions: ReadonlyArray<readonly [number, number]>) => {
        const opts = turretDefToCreateSimOptions(TURRET_BY_ID.cinderlob);
        const state = createSimState(7525, {
          ...opts,
          turretSpec: {
            ...opts.turretSpec,
            critChance: 0,
            spreadRad: 0,
            heatSpreadRad: 0,
          },
          enableUpgrades: false,
          totalTides: 2,
          tideProvider: makeStaticTideProvider(
            { ...DEFAULT_ASHER_SPEC, maxHp: 5000, speed: 0, radius: 16, kbResist: 1 },
            asherPositions.length,
          ),
        });

        // Spawn all static ashers before aiming
        for (let i = 0; i < asherPositions.length; i += 1) {
          stepSim(state, { aimX: TURRET_X, aimY: 380, holdFire: false });
        }
        expect(state.ashers.length).toBe(asherPositions.length);
        for (let i = 0; i < asherPositions.length; i += 1) {
          state.ashers[i]!.x = asherPositions[i]![0];
          state.ashers[i]!.y = asherPositions[i]![1];
        }

        const { ctx, engine } = createUnlockedHarness({ seed: 0x525499 });
        const origPlayMortar = engine.playMortarDetonate.bind(engine);
        const captured: {
          snap: VoiceSnapshot | null;
          args: readonly [number | undefined, number | undefined] | null;
        } = { snap: null, args: null };

        vi.spyOn(engine, 'playMortarDetonate').mockImplementation(
          (intensityOrRadius?: number, clusterHitCount?: number) => {
            const oscStart = ctx.oscillators.length;
            const bufStart = ctx.bufferSources.length;
            const panStart = ctx.panners.length;
            const played = origPlayMortar(intensityOrRadius, clusterHitCount);
            captured.args = [intensityOrRadius, clusterHitCount];
            captured.snap = sliceVoiceSnapshot(ctx, played, oscStart, bufStart, panStart);
            return played;
          },
        );

        const targetX = 140;
        const targetY = 380;
        const fuseTicks = Math.round(TURRET_BY_ID.cinderlob.stats.fuseSec * TICK_RATE);
        let detEv: MortarDetonateEvent | undefined;

        for (let step = 0; step < fuseTicks + 6; step += 1) {
          ctx.advanceTime(FIXED_DT_MS / 1000);
          const evs = stepSim(state, { aimX: targetX, aimY: targetY, holdFire: step === 0 });
          engine.consumeSimEvents(evs);
          const found = evs.find(
            (e): e is MortarDetonateEvent => e.type === 'mortar_detonate',
          );
          if (found) {
            detEv = found;
            break;
          }
        }

        engine.dispose();
        return { detEv, capturedArgs: captured.args, capturedMortarSnap: captured.snap };
      };

      // 4-asher tight cluster on left side (x = 140, y = 380)
      const cluster4 = runRealSimScenario([
        [140 - 18, 380 - 12],
        [140 + 18, 380 - 12],
        [140 - 18, 380 + 12],
        [140 + 18, 380 + 12],
      ]);
      expect(cluster4.detEv, 'real stepSim 4-asher emitted mortar_detonate').toBeDefined();
      expect(cluster4.detEv!.hitCount).toBe(4);
      expect(cluster4.capturedArgs).toEqual([cluster4.detEv!.radius, 4]);
      expect(cluster4.capturedMortarSnap).not.toBeNull();
      expect(cluster4.capturedMortarSnap!.played).toBe(true);
      expect(cluster4.capturedMortarSnap!.oscs.length).toBe(3);
      expect(cluster4.capturedMortarSnap!.noises.length).toBe(3);
      expect(cluster4.capturedMortarSnap!.oscs[2]!.type).toBe('triangle');
      expect(cluster4.capturedMortarSnap!.pans.length).toBe(1);
      expect(cluster4.capturedMortarSnap!.pans[0]!).toBeCloseTo(
        computeSpatialPan(cluster4.detEv!.x),
        6,
      );
      expect(cluster4.capturedMortarSnap!.pans[0]!).toBeLessThan(0);

      // 2-asher hit on left side (x = 140, y = 380)
      const pair2 = runRealSimScenario([
        [140 - 16, 380],
        [140 + 16, 380],
      ]);
      expect(pair2.detEv, 'real stepSim 2-asher emitted mortar_detonate').toBeDefined();
      expect(pair2.detEv!.hitCount).toBe(2);
      expect(pair2.capturedArgs).toEqual([pair2.detEv!.radius, 2]);
      expect(pair2.capturedMortarSnap).not.toBeNull();
      expect(pair2.capturedMortarSnap!.played).toBe(true);
      expect(pair2.capturedMortarSnap!.oscs.length).toBe(2);
      expect(pair2.capturedMortarSnap!.noises.length).toBe(3);
      expect(pair2.capturedMortarSnap!.pans.length).toBe(1);
      expect(pair2.capturedMortarSnap!.pans[0]!).toBeCloseTo(
        computeSpatialPan(pair2.detEv!.x),
        6,
      );
    });
  });

  describe('5. Static zero-GC & terminology hygiene', () => {
    it('enforces zero-GC scratch pooling in playMortarDetonate and zero forbidden words in src/audio/types.ts & soundEngine.ts', () => {
      const typesSrc = readFileSync(resolve(process.cwd(), 'src/audio/types.ts'), 'utf8');
      const soundSrc = readFileSync(resolve(process.cwd(), 'src/audio/soundEngine.ts'), 'utf8');

      // Extract playMortarDetonate body
      const sigIdx = soundSrc.indexOf('\n  playMortarDetonate(');
      expect(sigIdx).toBeGreaterThan(-1);
      const openBrace = soundSrc.indexOf('{', sigIdx);
      let depth = 0;
      let closeBrace = -1;
      for (let i = openBrace; i < soundSrc.length; i += 1) {
        if (soundSrc[i] === '{') depth += 1;
        else if (soundSrc[i] === '}') {
          depth -= 1;
          if (depth === 0) {
            closeBrace = i;
            break;
          }
        }
      }
      expect(closeBrace).toBeGreaterThan(openBrace);
      const body = soundSrc.slice(openBrace, closeBrace + 1);

      expect(body).not.toMatch(/this\.renderVoice\s*\(\s*\[/);
      expect(body).not.toMatch(/this\.renderVoice\s*\([^)]*,\s*\[/);
      expect(body).not.toContain('`');
      expect(body).not.toMatch(/\bany\b/);
      expect(body).not.toMatch(/\bfor\s*\([^)]*\bof\b/);
      expect(body).toContain('s.t[3]');
      expect(body).toContain('s.t[2]');

      const forbiddenStandaloneOrZombie = /(?:^|[^a-z])waves?(?:[^a-z]|$)|\bzombies?\b|僵尸/i;
      const forbiddenCamelWave =
        /\b[wW]aves?(?!Shaper)[A-Z0-9_]|[a-z](?<!Periodic)Waves?(?!Shaper)(?![a-z])/;
      expect(forbiddenStandaloneOrZombie.test(typesSrc)).toBe(false);
      expect(forbiddenCamelWave.test(typesSrc)).toBe(false);
      expect(forbiddenStandaloneOrZombie.test(soundSrc)).toBe(false);
      expect(forbiddenCamelWave.test(soundSrc)).toBe(false);
    });
  });
});
