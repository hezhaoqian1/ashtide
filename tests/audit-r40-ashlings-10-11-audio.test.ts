import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CINDER_BROOD_SPLIT_THROTTLE_MS as INDEX_CINDER_BROOD_SPLIT_THROTTLE_MS,
  FLARE_SKITTER_DETONATE_THROTTLE_MS as INDEX_FLARE_SKITTER_DETONATE_THROTTLE_MS,
  FLARE_SKITTER_POUNCE_THROTTLE_MS as INDEX_FLARE_SKITTER_POUNCE_THROTTLE_MS,
} from '../src/audio/index.ts';
import {
  CINDER_BROOD_SPLIT_THROTTLE_MS,
  FLARE_SKITTER_DETONATE_THROTTLE_MS,
  FLARE_SKITTER_POUNCE_THROTTLE_MS,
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
} from '../src/audio/types.ts';

type OpKind = 'set' | 'lin' | 'exp' | 'cancel';

interface CapturedParamOp {
  readonly op: OpKind;
  readonly value: number;
  readonly time: number;
  readonly previousValue: number;
  readonly previousTime: number | null;
}

class CaptureAudioParam implements AudioParamLike {
  value: number;
  readonly ops: CapturedParamOp[] = [];
  private lastScheduledValue: number;
  private lastScheduledTime: number | null = null;
  private readonly sink: CapturedParamOp[];

  constructor(initial: number, sink: CapturedParamOp[]) {
    this.value = initial;
    this.lastScheduledValue = initial;
    this.sink = sink;
  }

  private push(op: OpKind, value: number, time: number): void {
    const rec: CapturedParamOp = {
      op,
      value,
      time,
      previousValue: this.lastScheduledValue,
      previousTime: this.lastScheduledTime,
    };
    this.ops.push(rec);
    this.sink.push(rec);
    if (op !== 'cancel') {
      this.value = value;
      this.lastScheduledValue = value;
      this.lastScheduledTime = time;
    }
  }

  setValueAtTime(v: number, t: number): void {
    if (!Number.isFinite(v) || !Number.isFinite(t)) {
      throw new RangeError(`setValueAtTime requires finite args, got (${v}, ${t})`);
    }
    this.push('set', v, t);
  }

  linearRampToValueAtTime(v: number, t: number): void {
    if (!Number.isFinite(v) || !Number.isFinite(t)) {
      throw new RangeError(`linearRampToValueAtTime requires finite args, got (${v}, ${t})`);
    }
    this.push('lin', v, t);
  }

  exponentialRampToValueAtTime(v: number, t: number): void {
    if (!Number.isFinite(v) || v <= 0) {
      throw new RangeError(`exponentialRampToValueAtTime target must be > 0, got ${v}`);
    }
    if (!Number.isFinite(this.lastScheduledValue) || this.lastScheduledValue <= 0) {
      throw new RangeError(
        `exponentialRampToValueAtTime start must be > 0, got ${this.lastScheduledValue}`,
      );
    }
    if (!Number.isFinite(t) || t < 0) {
      throw new RangeError(`exponentialRampToValueAtTime time must be >= 0, got ${t}`);
    }
    this.push('exp', v, t);
  }

  cancelScheduledValues(t: number): void {
    this.push('cancel', 0, t);
  }
}

class CaptureAudioNode implements AudioNodeLike {
  readonly connections: AudioNodeLike[] = [];
  disconnectCount = 0;

  connect(dest: AudioNodeLike): AudioNodeLike {
    this.connections.push(dest);
    return dest;
  }

  disconnect(): void {
    this.disconnectCount += 1;
  }
}

class CaptureGainNode extends CaptureAudioNode implements GainNodeLike {
  readonly gain: CaptureAudioParam;

  constructor(sink: CapturedParamOp[]) {
    super();
    this.gain = new CaptureAudioParam(1, sink);
  }
}

class CaptureBiquadFilterNode extends CaptureAudioNode implements BiquadFilterNodeLike {
  type: BiquadFilterType = 'lowpass';
  readonly frequency: CaptureAudioParam;
  readonly Q: CaptureAudioParam;

  constructor(sink: CapturedParamOp[]) {
    super();
    this.frequency = new CaptureAudioParam(350, sink);
    this.Q = new CaptureAudioParam(1, sink);
  }
}

class CaptureCompressorNode extends CaptureAudioNode implements DynamicsCompressorNodeLike {
  readonly threshold: CaptureAudioParam;
  readonly knee: CaptureAudioParam;
  readonly ratio: CaptureAudioParam;
  readonly attack: CaptureAudioParam;
  readonly release: CaptureAudioParam;

  constructor(sink: CapturedParamOp[]) {
    super();
    this.threshold = new CaptureAudioParam(-24, sink);
    this.knee = new CaptureAudioParam(30, sink);
    this.ratio = new CaptureAudioParam(12, sink);
    this.attack = new CaptureAudioParam(0.003, sink);
    this.release = new CaptureAudioParam(0.25, sink);
  }
}

class CaptureAudioBuffer implements AudioBufferLike {
  readonly length: number;
  readonly sampleRate: number;
  readonly kind: 'white' | 'pink';
  readonly data: Float32Array;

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

interface TriggerableCaptureSource {
  readonly disconnectCount: number;
  triggerEnded(): void;
}

class CaptureOscillatorNode
  extends CaptureAudioNode
  implements OscillatorNodeLike, TriggerableCaptureSource
{
  type: OscillatorType = 'sine';
  readonly frequency: CaptureAudioParam;
  onended: (() => unknown) | null = null;
  startedAt: number | null = null;
  stoppedAt: number | null = null;
  private endedFired = false;

  constructor(sink: CapturedParamOp[]) {
    super();
    this.frequency = new CaptureAudioParam(440, sink);
  }

  start(when = 0): void {
    this.startedAt = when;
  }

  stop(when = 0): void {
    this.stoppedAt = when;
  }

  triggerEnded(): void {
    if (this.endedFired) {
      return;
    }
    this.endedFired = true;
    const handler = this.onended;
    if (handler !== null) {
      handler();
    }
  }
}

class CaptureBufferSourceNode
  extends CaptureAudioNode
  implements AudioBufferSourceNodeLike, TriggerableCaptureSource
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
    if (this.endedFired) {
      return;
    }
    this.endedFired = true;
    const handler = this.onended;
    if (handler !== null) {
      handler();
    }
  }
}

class CaptureAudioContext implements AudioContextLike {
  state: AudioContextStateLike = 'running';
  currentTime = 1.0;
  readonly sampleRate: number;
  readonly destination = new CaptureAudioNode();
  readonly oscs: CaptureOscillatorNode[] = [];
  readonly bufs: CaptureBufferSourceNode[] = [];
  readonly gains: CaptureGainNode[] = [];
  readonly filters: CaptureBiquadFilterNode[] = [];
  readonly createdBuffers: CaptureAudioBuffer[] = [];
  readonly allSources: TriggerableCaptureSource[] = [];
  readonly allVoiceNodes: CaptureAudioNode[] = [];
  readonly allParamOps: CapturedParamOp[] = [];
  private graphInitGainCount = 0;

  constructor(sampleRate = 44100) {
    this.sampleRate = sampleRate;
  }

  markGraphInitialized(): void {
    this.graphInitGainCount = this.gains.length;
    this.allVoiceNodes.length = 0;
  }

  voiceGains(): readonly CaptureGainNode[] {
    return this.gains.slice(this.graphInitGainCount);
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

  createOscillator(): CaptureOscillatorNode {
    const n = new CaptureOscillatorNode(this.allParamOps);
    this.oscs.push(n);
    this.allSources.push(n);
    this.allVoiceNodes.push(n);
    return n;
  }

  createGain(): CaptureGainNode {
    const n = new CaptureGainNode(this.allParamOps);
    this.gains.push(n);
    this.allVoiceNodes.push(n);
    return n;
  }

  createBiquadFilter(): CaptureBiquadFilterNode {
    const n = new CaptureBiquadFilterNode(this.allParamOps);
    this.filters.push(n);
    this.allVoiceNodes.push(n);
    return n;
  }

  createBuffer(_ch: number, len: number, sr: number): CaptureAudioBuffer {
    const kind: 'white' | 'pink' = this.createdBuffers.length === 0 ? 'white' : 'pink';
    const b = new CaptureAudioBuffer(len, sr, kind);
    this.createdBuffers.push(b);
    return b;
  }

  createBufferSource(): CaptureBufferSourceNode {
    const n = new CaptureBufferSourceNode();
    this.bufs.push(n);
    this.allSources.push(n);
    this.allVoiceNodes.push(n);
    return n;
  }

  createDynamicsCompressor(): CaptureCompressorNode {
    return new CaptureCompressorNode(this.allParamOps);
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
  readonly oscs: readonly OscSnapshot[];
  readonly noises: readonly NoiseSnapshot[];
}

function snapFilter(node: CaptureAudioNode): FilterSnapshot | null {
  const first = node.connections[0];
  if (first instanceof CaptureBiquadFilterNode) {
    return {
      type: first.type,
      qOps: first.Q.ops,
      freqOps: first.frequency.ops,
    };
  }
  return null;
}

function snapGain(node: CaptureAudioNode): readonly CapturedParamOp[] | null {
  const first = node.connections[0];
  if (first instanceof CaptureGainNode) {
    return first.gain.ops;
  }
  if (first instanceof CaptureBiquadFilterNode) {
    const next = first.connections[0];
    if (next instanceof CaptureGainNode) {
      return next.gain.ops;
    }
  }
  return null;
}

function sliceSnapshot(
  ctx: CaptureAudioContext,
  oscStart = 0,
  bufStart = 0,
): VoiceSnapshot {
  return {
    oscs: ctx.oscs.slice(oscStart).map((o) => ({
      type: o.type,
      startedAt: o.startedAt,
      stoppedAt: o.stoppedAt,
      freqOps: o.frequency.ops,
      filter: snapFilter(o),
      gainOps: snapGain(o),
    })),
    noises: ctx.bufs.slice(bufStart).map((b) => ({
      color: b.buffer instanceof CaptureAudioBuffer ? b.buffer.kind : null,
      loop: b.loop,
      startedAt: b.startedAt,
      startedOffset: b.startedOffset,
      stoppedAt: b.stoppedAt,
      filter: snapFilter(b),
      gainOps: snapGain(b),
    })),
  };
}

function createHarness(options: { seed?: number; maxVoices?: number; sampleRate?: number } = {}) {
  const ctx = new CaptureAudioContext(options.sampleRate ?? 44100);
  const engine = new ProceduralSoundEngine({
    contextFactory: () => ctx,
    seed: options.seed ?? 0x40f01,
    maxVoices: options.maxVoices,
  });
  engine.unlock();
  ctx.markGraphInitialized();
  return { ctx, engine };
}

function getPeakGain(gainOps: readonly CapturedParamOp[] | null): number {
  if (!gainOps) {
    return 0;
  }
  const attack = gainOps.find((op) => op.op === 'lin' && op.value > 0);
  return attack?.value ?? 0;
}

function getSimultaneousT0Sum(snap: VoiceSnapshot, baseTimeSec: number): number {
  let sum = 0;
  for (const osc of snap.oscs) {
    if (osc.startedAt !== null && Math.abs(osc.startedAt - baseTimeSec) < 1e-6) {
      sum += getPeakGain(osc.gainOps);
    }
  }
  for (const noise of snap.noises) {
    if (noise.startedAt !== null && Math.abs(noise.startedAt - baseTimeSec) < 1e-6) {
      sum += getPeakGain(noise.gainOps);
    }
  }
  return sum;
}

function evaluateParamAtTime(ops: readonly CapturedParamOp[] | null, t: number): number {
  if (!ops || ops.length === 0) {
    return 0;
  }
  const first = ops[0]!;
  if (t < first.time) {
    return 0;
  }
  let prevVal = first.value;
  let prevTime = first.time;
  for (let i = 1; i < ops.length; i += 1) {
    const curr = ops[i]!;
    if (curr.op === 'cancel') {
      continue;
    }
    if (t <= curr.time) {
      const span = curr.time - prevTime;
      if (span <= 0) {
        return curr.value;
      }
      const u = (t - prevTime) / span;
      if (curr.op === 'set') {
        return t === curr.time ? curr.value : prevVal;
      }
      if (curr.op === 'lin') {
        return prevVal + (curr.value - prevVal) * u;
      }
      if (curr.op === 'exp') {
        return prevVal * Math.pow(curr.value / prevVal, u);
      }
    }
    prevVal = curr.value;
    prevTime = curr.time;
  }
  return prevVal;
}

function getFullEnvelopePeak(snap: VoiceSnapshot, baseTimeSec: number): {
  readonly peak: number;
  readonly peakTimeOffsetSec: number;
  readonly totalDurationSec: number;
} {
  const allGainOps: Array<readonly CapturedParamOp[]> = [];
  const sampleTimes = new Set<number>();
  let maxEndSec = baseTimeSec;

  for (const osc of snap.oscs) {
    if (osc.gainOps && osc.gainOps.length > 0) {
      allGainOps.push(osc.gainOps);
      for (const op of osc.gainOps) {
        sampleTimes.add(op.time);
        if (op.time > maxEndSec) {
          maxEndSec = op.time;
        }
      }
    }
  }
  for (const noise of snap.noises) {
    if (noise.gainOps && noise.gainOps.length > 0) {
      allGainOps.push(noise.gainOps);
      for (const op of noise.gainOps) {
        sampleTimes.add(op.time);
        if (op.time > maxEndSec) {
          maxEndSec = op.time;
        }
      }
    }
  }

  // Dense 0.25ms grid + all exact automation knot timestamps
  const stepSec = 0.00025;
  for (let t = baseTimeSec; t <= maxEndSec + 1e-9; t += stepSec) {
    sampleTimes.add(t);
  }

  let peak = 0;
  let peakTime = baseTimeSec;
  for (const t of sampleTimes) {
    let sum = 0;
    for (let i = 0; i < allGainOps.length; i += 1) {
      sum += evaluateParamAtTime(allGainOps[i]!, t);
    }
    if (sum > peak) {
      peak = sum;
      peakTime = t;
    }
  }

  return {
    peak,
    peakTimeOffsetSec: peakTime - baseTimeSec,
    totalDurationSec: maxEndSec - baseTimeSec,
  };
}

function assertWebAudioParamHygiene(ctx: CaptureAudioContext): void {
  const nyquist = ctx.sampleRate * 0.5;
  expect(ctx.allParamOps.length).toBeGreaterThan(0);

  for (const op of ctx.allParamOps) {
    if (op.op === 'cancel') {
      expect(Number.isFinite(op.time)).toBe(true);
      continue;
    }
    expect(Number.isFinite(op.value)).toBe(true);
    expect(Number.isFinite(op.time)).toBe(true);
    expect(op.time).toBeGreaterThanOrEqual(0);
    if (op.op === 'exp') {
      expect(op.value).toBeGreaterThanOrEqual(0.0001);
      expect(op.previousValue).toBeGreaterThan(0);
      if (op.previousTime !== null) {
        expect(op.time).toBeGreaterThan(op.previousTime);
      }
    }
  }

  for (const osc of ctx.oscs) {
    expect(osc.startedAt).not.toBeNull();
    expect(osc.stoppedAt).not.toBeNull();
    expect(osc.stoppedAt!).toBeGreaterThan(osc.startedAt!);
    for (const op of osc.frequency.ops) {
      expect(op.value).toBeGreaterThanOrEqual(20);
      expect(op.value).toBeLessThanOrEqual(nyquist);
    }
  }

  for (const flt of ctx.filters) {
    for (const op of flt.Q.ops) {
      expect(Number.isFinite(op.value)).toBe(true);
      expect(op.value).toBeGreaterThan(0);
    }
    for (const op of flt.frequency.ops) {
      expect(op.value).toBeGreaterThanOrEqual(20);
      expect(op.value).toBeLessThanOrEqual(nyquist);
    }
  }

  const gains = ctx.voiceGains();
  expect(gains.length).toBeGreaterThan(0);
  for (const gainNode of gains) {
    const ops = gainNode.gain.ops;
    for (const op of ops) {
      expect(op.value).toBeGreaterThanOrEqual(0);
    }
    const last = ops[ops.length - 1];
    const prev = ops[ops.length - 2];
    expect(prev?.op).toBe('exp');
    expect(prev?.value).toBeGreaterThanOrEqual(0.0001);
    expect(last?.op).toBe('lin');
    expect(last?.value).toBe(0);
    if (last && prev) {
      expect(last.time - prev.time).toBeCloseTo(0.005, 5);
    }
  }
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

describe('R40-F Ashlings #10/#11 Zero-GC Procedural Audio', () => {
  it('synthesizes crisp upward fuse-leap cue for playFlareSkitterPounce() cleanly distinct from descending playHeatHexBolt()', () => {
    const seed = 0x40f10;

    // 1. Capture #10 flare-skitter pounce
    const pounce = createHarness({ seed });
    expect(pounce.engine.playFlareSkitterPounce()).toBe(true);
    const pounceSnap = sliceSnapshot(pounce.ctx);
    const pounceEnv = getFullEnvelopePeak(pounceSnap, pounce.ctx.currentTime);
    assertWebAudioParamHygiene(pounce.ctx);
    pounce.engine.dispose();

    // 2. Capture #8 scorch-hexer hex bolt for contrast
    const hex = createHarness({ seed });
    expect(hex.engine.playHeatHexBolt()).toBe(true);
    const hexSnap = sliceSnapshot(hex.ctx);
    const hexEnv = getFullEnvelopePeak(hexSnap, hex.ctx.currentTime);
    hex.engine.dispose();

    // Pounce structure: 2 upward filtered oscillators (spring triangle + metallic-glint sawtooth) + 1 upward white bandpass fuse sizzle
    expect(pounceSnap.oscs.length).toBe(2);
    expect(pounceSnap.noises.length).toBe(1);

    const t0 = pounceSnap.oscs[0]!;
    const t1 = pounceSnap.oscs[1]!;
    const n0 = pounceSnap.noises[0]!;

    expect(t0.type).toBe('triangle');
    expect(t0.freqOps[1]!.value).toBeGreaterThan(t0.freqOps[0]!.value * 2.5); // crisp upward sweep
    expect(t0.filter?.type).toBe('bandpass');
    expect(t0.filter!.freqOps[1]!.value).toBeGreaterThan(t0.filter!.freqOps[0]!.value * 2.0);

    expect(t1.type).toBe('sawtooth');
    expect(t1.freqOps[1]!.value).toBeGreaterThan(t1.freqOps[0]!.value * 1.8); // upward metallic flick
    expect((t1.startedAt ?? 0) - (t0.startedAt ?? 0)).toBeCloseTo(0.012, 5);
    expect(t1.filter?.type).toBe('bandpass');

    expect(n0.color).toBe('white');
    expect(n0.filter?.type).toBe('bandpass');
    expect(n0.filter!.freqOps[1]!.value).toBeGreaterThan(n0.filter!.freqOps[0]!.value * 1.5); // upward fuse sizzle

    // Nimble ~105ms total envelope, clearly lighter & shorter than playHeatHexBolt (~190ms)
    expect(pounceEnv.totalDurationSec).toBeCloseTo(0.105, 3);
    expect(pounceEnv.totalDurationSec).toBeLessThan(hexEnv.totalDurationSec);

    // Clear pitch-direction contrast vs playHeatHexBolt (descending sawtooth + descending plasma hiss)
    expect(hexSnap.oscs[0]!.freqOps[1]!.value).toBeLessThan(hexSnap.oscs[0]!.freqOps[0]!.value);
    expect(hexSnap.noises[0]!.filter!.freqOps[1]!.value).toBeLessThan(
      hexSnap.noises[0]!.filter!.freqOps[0]!.value,
    );
  });

  it('synthesizes snappy flash-detonation for playFlareSkitterDetonate(hasHeatSpike) distinct from playVolatileDetonate() with optional heat-sting harmonic', () => {
    const seed = 0x40f20;

    // Default param must match explicit hasHeatSpike = true bit-identically
    const detDefault = createHarness({ seed });
    expect(detDefault.engine.playFlareSkitterDetonate()).toBe(true);
    const detDefaultSnap = sliceSnapshot(detDefault.ctx);
    assertWebAudioParamHygiene(detDefault.ctx);
    detDefault.engine.dispose();

    const detSpike = createHarness({ seed });
    expect(detSpike.engine.playFlareSkitterDetonate(true)).toBe(true);
    const detSpikeSnap = sliceSnapshot(detSpike.ctx);
    const detSpikeEnv = getFullEnvelopePeak(detSpikeSnap, detSpike.ctx.currentTime);
    detSpike.engine.dispose();
    expect(detDefaultSnap).toEqual(detSpikeSnap);

    // hasHeatSpike = false omits the high-mid heat-sting harmonic
    const detNoSpike = createHarness({ seed });
    expect(detNoSpike.engine.playFlareSkitterDetonate(false)).toBe(true);
    const detNoSpikeSnap = sliceSnapshot(detNoSpike.ctx);
    const detNoSpikeEnv = getFullEnvelopePeak(detNoSpikeSnap, detNoSpike.ctx.currentTime);
    assertWebAudioParamHygiene(detNoSpike.ctx);
    detNoSpike.engine.dispose();

    // Reference generic volatile detonate
    const vol = createHarness({ seed });
    expect(vol.engine.playVolatileDetonate()).toBe(true);
    const volSnap = sliceSnapshot(vol.ctx);
    vol.engine.dispose();

    // Verify 3 tones + 2 noises with heat spike, 2 tones + 2 noises without heat spike
    expect(detSpikeSnap.oscs.length).toBe(3);
    expect(detSpikeSnap.noises.length).toBe(2);
    expect(detNoSpikeSnap.oscs.length).toBe(2);
    expect(detNoSpikeSnap.noises.length).toBe(2);

    // Tighter pressurized ember pop (higher fundamental than playVolatileDetonate's 155->42Hz)
    expect(detSpikeSnap.oscs[0]!.type).toBe('sine');
    expect(detSpikeSnap.oscs[0]!.freqOps[0]!.value).toBeGreaterThan(
      volSnap.oscs[0]!.freqOps[0]!.value * 1.35,
    );
    expect(detSpikeSnap.oscs[0]!.freqOps[1]!.value).toBeLessThan(
      detSpikeSnap.oscs[0]!.freqOps[0]!.value * 0.4,
    );

    // Snappy flash-bang ignition crack (filtered sawtooth vs volatile's unfiltered triangle)
    expect(detSpikeSnap.oscs[1]!.type).toBe('sawtooth');
    expect(detSpikeSnap.oscs[1]!.filter?.type).toBe('bandpass');
    expect(detSpikeSnap.oscs[1]!.freqOps[0]!.value).toBeGreaterThan(
      volSnap.oscs[1]!.freqOps[0]!.value * 1.4,
    );

    // Optional high-mid heat-sting harmonic (+14ms staggered triangle through resonant bandpass)
    const sting = detSpikeSnap.oscs[2]!;
    expect(sting.type).toBe('triangle');
    expect((sting.startedAt ?? 0) - (detSpikeSnap.oscs[0]!.startedAt ?? 0)).toBeCloseTo(0.014, 5);
    expect(sting.freqOps[0]!.value).toBeGreaterThanOrEqual(1920 * 0.94);
    expect(sting.freqOps[0]!.value).toBeLessThanOrEqual(1920 * 1.06);
    expect(sting.filter?.type).toBe('bandpass');
    expect(sting.filter?.qOps[0]?.value).toBeCloseTo(3.4, 4);

    // Dual noise layers: crisp highpass flash snap + staggered thermal hiss (~230ms total envelope)
    expect(detSpikeSnap.noises[0]!.color).toBe('white');
    expect(detSpikeSnap.noises[0]!.filter?.type).toBe('highpass');
    expect(detSpikeSnap.noises[1]!.color).toBe('white');
    expect(detSpikeSnap.noises[1]!.filter?.type).toBe('bandpass');
    expect(
      (detSpikeSnap.noises[1]!.startedAt ?? 0) - (detSpikeSnap.noises[0]!.startedAt ?? 0),
    ).toBeCloseTo(0.018, 5);
    expect(detSpikeEnv.totalDurationSec).toBeCloseTo(0.23, 3);
    expect(detNoSpikeEnv.totalDurationSec).toBeCloseTo(0.23, 3);

    // Distinct from generic playVolatileDetonate (which only has 1 noise layer and unfiltered tones)
    expect(volSnap.noises.length).toBe(1);
    expect(volSnap.oscs[1]!.filter).toBeNull();
  });

  it('synthesizes heavy chitinous crack + 55ms staggered twin-sac brood split for playCinderBroodSplit() distinct from playSplitterRupture()', () => {
    const seed = 0x40f30;

    // 1. Capture #11 cinder-brood split
    const brood = createHarness({ seed });
    expect(brood.engine.playCinderBroodSplit()).toBe(true);
    const broodSnap = sliceSnapshot(brood.ctx);
    const broodEnv = getFullEnvelopePeak(broodSnap, brood.ctx.currentTime);
    assertWebAudioParamHygiene(brood.ctx);
    brood.engine.dispose();

    // 2. Capture lighter #2 splitter rupture for contrast
    const splitter = createHarness({ seed });
    expect(splitter.engine.playSplitterRupture()).toBe(true);
    const splitterSnap = sliceSnapshot(splitter.ctx);
    const splitterEnv = getFullEnvelopePeak(splitterSnap, splitter.ctx.currentTime);
    splitter.engine.dispose();

    // Cinder-brood: 4 tones (sub carapace drop + chitin crack + twin-sac dual pulse) + 2 noises (white fracture + pink staggered brood wash)
    expect(broodSnap.oscs.length).toBe(4);
    expect(broodSnap.noises.length).toBe(2);

    const t0 = broodSnap.oscs[0]!;
    const t1 = broodSnap.oscs[1]!;
    const t2 = broodSnap.oscs[2]!;
    const t3 = broodSnap.oscs[3]!;
    const n0 = broodSnap.noises[0]!;
    const n1 = broodSnap.noises[1]!;

    // Deep carapace drop (much deeper than splitter's 240->130Hz)
    expect(t0.type).toBe('sine');
    expect(t0.filter).toBeNull();
    expect(t0.freqOps[0]!.value).toBeLessThan(splitterSnap.oscs[0]!.freqOps[0]!.value * 0.6);
    expect(t0.freqOps[1]!.value).toBeLessThan(45);

    // Percussive chitinous shell fracture transient at t=0
    expect(t1.type).toBe('sawtooth');
    expect(t1.startedAt).toBe(t0.startedAt);
    expect(t1.filter?.type).toBe('bandpass');

    // Resonant low-mid dual-pulse organic sac rupture with exact 55ms twin-sac echo!
    expect(t2.type).toBe('triangle');
    expect(t3.type).toBe('triangle');
    expect(t2.filter?.type).toBe('bandpass');
    expect(t3.filter?.type).toBe('bandpass');
    expect((t2.startedAt ?? 0) - (t0.startedAt ?? 0)).toBeCloseTo(0.02, 5);
    expect((t3.startedAt ?? 0) - (t2.startedAt ?? 0)).toBeCloseTo(0.055, 5);
    expect(t3.freqOps[0]!.value).toBeLessThan(t2.freqOps[0]!.value); // slightly deeper second sac echo
    expect(getPeakGain(t3.gainOps)).toBeLessThan(getPeakGain(t2.gainOps));

    // White chitin crack burst at t=0 + 55ms staggered pink organic sac release wash
    expect(n0.color).toBe('white');
    expect(n1.color).toBe('pink');
    expect((n1.startedAt ?? 0) - (n0.startedAt ?? 0)).toBeCloseTo(0.055, 5);

    // ~260ms weighty envelope vs light 70ms splitter pop
    expect(broodEnv.totalDurationSec).toBeCloseTo(0.26, 3);
    expect(broodEnv.totalDurationSec).toBeGreaterThan(splitterEnv.totalDurationSec * 3.0);
    expect(splitterSnap.oscs.length).toBe(1);
    expect(splitterSnap.noises.length).toBe(1);
  });

  it('enforces strict t=0 AND full time-domain peak headroom ceilings strictly below 0.890 < Boss Death < 1.0 across all 3 methods', () => {
    const seed = 0x40f40;

    // Reference ceiling: playBossDeathExplosion (~0.917)
    const bossRef = createHarness({ seed });
    expect(bossRef.engine.playBossDeathExplosion()).toBe(true);
    const bossSnap = sliceSnapshot(bossRef.ctx);
    const bossT0Sum = getSimultaneousT0Sum(bossSnap, bossRef.ctx.currentTime);
    const bossFullEnv = getFullEnvelopePeak(bossSnap, bossRef.ctx.currentTime);
    expect(bossT0Sum).toBeGreaterThan(0.89);
    expect(bossT0Sum).toBeLessThan(1.0);
    bossRef.engine.dispose();

    // 1. playFlareSkitterPounce() <= 0.52 (both t=0 and full time-domain envelope)
    const pounce = createHarness({ seed });
    expect(pounce.engine.playFlareSkitterPounce()).toBe(true);
    const pounceSnap = sliceSnapshot(pounce.ctx);
    const pounceT0 = getSimultaneousT0Sum(pounceSnap, pounce.ctx.currentTime);
    const pounceEnv = getFullEnvelopePeak(pounceSnap, pounce.ctx.currentTime);
    expect(pounceT0).toBeGreaterThan(0.15);
    expect(pounceT0).toBeLessThanOrEqual(0.52);
    expect(pounceEnv.peak).toBeLessThanOrEqual(0.52);
    expect(pounceEnv.peak).toBeLessThan(0.89);
    expect(pounceEnv.peak).toBeLessThan(bossT0Sum);
    assertWebAudioParamHygiene(pounce.ctx);
    pounce.engine.dispose();

    // 2. playFlareSkitterDetonate(true) & (false) < 0.80 (< 0.890 < Boss Death < 1.0)
    for (const hasHeatSpike of [true, false] as const) {
      const det = createHarness({ seed });
      expect(det.engine.playFlareSkitterDetonate(hasHeatSpike)).toBe(true);
      const detSnap = sliceSnapshot(det.ctx);
      const detT0 = getSimultaneousT0Sum(detSnap, det.ctx.currentTime);
      const detEnv = getFullEnvelopePeak(detSnap, det.ctx.currentTime);
      expect(detT0).toBeGreaterThan(0.35);
      expect(detT0).toBeLessThan(0.8);
      expect(detEnv.peak).toBeLessThan(0.8);
      expect(detEnv.peak).toBeLessThan(0.89);
      expect(detEnv.peak).toBeLessThan(bossT0Sum);
      expect(detEnv.peak).toBeLessThan(bossFullEnv.peak);
      expect(detEnv.peak).toBeLessThan(1.0);
      assertWebAudioParamHygiene(det.ctx);
      det.engine.dispose();
    }

    // 3. playCinderBroodSplit() < 0.78 (< 0.890 < Boss Death < 1.0)
    const brood = createHarness({ seed });
    expect(brood.engine.playCinderBroodSplit()).toBe(true);
    const broodSnap = sliceSnapshot(brood.ctx);
    const broodT0 = getSimultaneousT0Sum(broodSnap, brood.ctx.currentTime);
    const broodEnv = getFullEnvelopePeak(broodSnap, brood.ctx.currentTime);
    expect(broodT0).toBeGreaterThan(0.35);
    expect(broodT0).toBeLessThan(0.78);
    expect(broodEnv.peak).toBeLessThan(0.78);
    expect(broodEnv.peak).toBeLessThan(0.89);
    expect(broodEnv.peak).toBeLessThan(bossT0Sum);
    expect(broodEnv.peak).toBeLessThan(bossFullEnv.peak);
    expect(broodEnv.peak).toBeLessThan(1.0);
    assertWebAudioParamHygiene(brood.ctx);
    brood.engine.dispose();
  });

  it('enforces independent cooldown gates, accurate playedCount/throttledCount telemetry, and priority preemption without cross-throttling', () => {
    expect(FLARE_SKITTER_POUNCE_THROTTLE_MS).toBeGreaterThanOrEqual(110);
    expect(FLARE_SKITTER_DETONATE_THROTTLE_MS).toBeGreaterThanOrEqual(130);
    expect(CINDER_BROOD_SPLIT_THROTTLE_MS).toBeGreaterThanOrEqual(140);

    const { ctx, engine } = createHarness({ seed: 0x40f50 });

    // 1. All 3 new methods + existing Ashling SFX play independently at the exact same timestamp
    expect(engine.playFlareSkitterPounce()).toBe(true);
    expect(engine.playFlareSkitterDetonate(true)).toBe(true);
    expect(engine.playCinderBroodSplit()).toBe(true);
    expect(engine.playHeatHexBolt()).toBe(true);
    expect(engine.playVolatileDetonate()).toBe(true);
    expect(engine.playSplitterRupture()).toBe(true);
    expect(engine.playWarderBarrierCollapse()).toBe(true);
    expect(engine.getTelemetry().playedCount).toBe(7);
    expect(engine.getTelemetry().throttledCount).toBe(0);

    // 2. Rapid calls inside cooldown windows are throttled cleanly without allocating nodes
    const nodesBeforeThrottle = ctx.allVoiceNodes.length;
    ctx.currentTime += 0.05; // +50ms (< 110, 130, 140ms)
    expect(engine.playFlareSkitterPounce()).toBe(false);
    expect(engine.playFlareSkitterDetonate(true)).toBe(false);
    expect(engine.playFlareSkitterDetonate(false)).toBe(false);
    expect(engine.playCinderBroodSplit()).toBe(false);
    expect(ctx.allVoiceNodes.length).toBe(nodesBeforeThrottle);
    expect(engine.getTelemetry().playedCount).toBe(7);
    expect(engine.getTelemetry().throttledCount).toBe(4);

    // 3. Staggered cooldown expiry: pounce unlocks first, detonate second, brood split third
    ctx.currentTime = 1.0 + FLARE_SKITTER_POUNCE_THROTTLE_MS / 1000 + 0.001;
    expect(engine.playFlareSkitterPounce()).toBe(true);
    expect(engine.playFlareSkitterDetonate(true)).toBe(false);
    expect(engine.playCinderBroodSplit()).toBe(false);
    expect(engine.getTelemetry().playedCount).toBe(8);
    expect(engine.getTelemetry().throttledCount).toBe(6);

    ctx.currentTime = 1.0 + FLARE_SKITTER_DETONATE_THROTTLE_MS / 1000 + 0.001;
    expect(engine.playFlareSkitterDetonate(false)).toBe(true);
    expect(engine.playCinderBroodSplit()).toBe(false);
    expect(engine.getTelemetry().playedCount).toBe(9);
    expect(engine.getTelemetry().throttledCount).toBe(7);

    ctx.currentTime = 1.0 + CINDER_BROOD_SPLIT_THROTTLE_MS / 1000 + 0.001;
    expect(engine.playCinderBroodSplit()).toBe(true);
    expect(engine.getTelemetry().playedCount).toBe(10);
    expect(engine.getTelemetry().throttledCount).toBe(7);
    engine.dispose();

    // 4. Priority preemption under maxVoices = 1: P3 detonate/brood preempt P2 pounce, P2 pounce cannot preempt P3
    const cap1 = createHarness({ seed: 0x40f51, maxVoices: 1 });
    expect(cap1.engine.playFlareSkitterPounce()).toBe(true); // P2
    expect(cap1.engine.playFlareSkitterDetonate(true)).toBe(true); // P3 preempts P2
    expect(cap1.engine.getTelemetry().activeVoices).toBe(1);
    cap1.ctx.currentTime += 0.2;
    expect(cap1.engine.playFlareSkitterPounce()).toBe(false); // P2 cannot preempt still-active P3
    expect(cap1.engine.getTelemetry().throttledCount).toBe(1);
    cap1.ctx.triggerAllEnded();
    expect(cap1.engine.playFlareSkitterPounce()).toBe(true); // P2
    expect(cap1.engine.playCinderBroodSplit()).toBe(true); // P3 preempts P2
    expect(cap1.engine.getTelemetry().activeVoices).toBe(1);
    cap1.engine.dispose();
  });

  it('guarantees zero-GC buffer reuse, zero scratch leakage, and static zero-GC discipline across 200 rapid calls after warm-up', () => {
    // 1. Static zero-GC & hygiene verification in src/audio/soundEngine.ts
    const sourcePath = resolve(process.cwd(), 'src/audio/soundEngine.ts');
    const source = readFileSync(sourcePath, 'utf8');

    for (const methodSig of [
      'playFlareSkitterPounce(',
      'playFlareSkitterDetonate(',
      'playCinderBroodSplit(',
    ] as const) {
      const body = extractMethodBody(source, methodSig);
      const canSynthIdx = body.indexOf('if (!this.canSynthesize())');
      const slotIdx = body.indexOf('this.prepareVoiceSlot(');
      const pitchIdx = body.indexOf('this.nextPitchFactor(');
      expect(canSynthIdx, `${methodSig} must guard with canSynthesize()`).toBeGreaterThan(-1);
      expect(slotIdx, `${methodSig} must allocate slot after canSynthesize()`).toBeGreaterThan(
        canSynthIdx,
      );
      expect(pitchIdx, `${methodSig} must consume PRNG only after slot succeeds`).toBeGreaterThan(
        slotIdx,
      );
      expect(body, `${methodSig} must use setScratchTone`).toContain('this.setScratchTone(');
      expect(body, `${methodSig} must use setScratchToneFilter`).toContain(
        'this.setScratchToneFilter(',
      );
      expect(body, `${methodSig} must use setScratchNoise`).toContain('this.setScratchNoise(');
      expect(body, `${methodSig} must call renderVoice`).toContain('this.renderVoice(');
      expect(body).not.toMatch(/this\.renderVoice\s*\(\s*\[/);
      expect(body).not.toMatch(/this\.renderVoice\s*\([^)]*,\s*\[/);
      expect(body).not.toMatch(/\bToneLayerSpec\[\]\s*=\s*\[/);
      expect(body).not.toMatch(/\.push\s*\(\s*\{/);
      expect(body).not.toMatch(/\bfilter\s*:\s*\{/);
      expect(body).not.toMatch(/\bnew\s+(?:Float32Array|Map|Set|Array)\b/);
      expect(body).not.toContain('createBuffer(');
    }

    expect(source).not.toMatch(/\bany\b/);
    expect(source).not.toMatch(/@ts-ignore|eslint-disable|console\.log|Math\.random/);
    expect(source).not.toMatch(/\bwave\b|\bWave\b|\bzombie\b|僵尸|丧尸/);

    // 2. Runtime warm-up + 200 rapid calls: 0 new createBuffer / Float32Array allocations, 100% buffer reuse
    const { ctx, engine } = createHarness({ seed: 0x40f60 });
    expect(ctx.createdBuffers.length).toBe(2);
    const whiteBuf = ctx.createdBuffers[0]!;
    const pinkBuf = ctx.createdBuffers[1]!;

    // Warm up each method once
    expect(engine.playFlareSkitterPounce()).toBe(true);
    expect(engine.playFlareSkitterDetonate(true)).toBe(true);
    expect(engine.playCinderBroodSplit()).toBe(true);
    ctx.currentTime += 0.3;

    const createBufferSpy = vi.spyOn(ctx, 'createBuffer');
    const setIterSpy = vi.spyOn(Set.prototype, Symbol.iterator);
    const setValuesSpy = vi.spyOn(Set.prototype, 'values');
    const filterSpy = vi.spyOn(Array.prototype, 'filter');
    const mapSpy = vi.spyOn(Array.prototype, 'map');
    const sliceSpy = vi.spyOn(Array.prototype, 'slice');
    const sortSpy = vi.spyOn(Array.prototype, 'sort');

    const OrigFloat32Array = globalThis.Float32Array;
    let float32AllocCount = 0;
    const TrackedFloat32Array = new Proxy(OrigFloat32Array, {
      construct(target, args, newTarget) {
        float32AllocCount += 1;
        return Reflect.construct(target, args, newTarget);
      },
    });
    vi.stubGlobal('Float32Array', TrackedFloat32Array);

    const bufStartIdx = ctx.bufs.length;
    try {
      for (let i = 0; i < 200; i += 1) {
        // Alternate dense swarm bursts (20ms) and full-play spacing (75ms) across 200 rapid calls
        ctx.currentTime += i % 3 === 0 ? 0.075 : 0.02;
        const mod = i % 4;
        if (mod === 0) {
          engine.playFlareSkitterPounce();
        } else if (mod === 1) {
          engine.playFlareSkitterDetonate(true);
        } else if (mod === 2) {
          engine.playFlareSkitterDetonate(false);
        } else {
          engine.playCinderBroodSplit();
        }
        expect(engine.getTelemetry().activeVoices).toBeLessThanOrEqual(MAX_VOICES);
      }
    } finally {
      vi.stubGlobal('Float32Array', OrigFloat32Array);
    }

    expect(createBufferSpy).not.toHaveBeenCalled();
    expect(ctx.createdBuffers.length).toBe(2);
    expect(float32AllocCount).toBe(0);
    expect(setIterSpy).not.toHaveBeenCalled();
    expect(setValuesSpy).not.toHaveBeenCalled();
    expect(filterSpy).not.toHaveBeenCalled();
    expect(mapSpy).not.toHaveBeenCalled();
    expect(sliceSpy).not.toHaveBeenCalled();
    expect(sortSpy).not.toHaveBeenCalled();
    expect(engine.getTelemetry().playedCount).toBeGreaterThan(60);

    // Every single noise source reused the pre-built white or pink buffer instance
    expect(ctx.bufs.length).toBeGreaterThan(bufStartIdx);
    for (let i = bufStartIdx; i < ctx.bufs.length; i += 1) {
      const bufRef = ctx.bufs[i]!.buffer;
      expect(bufRef === whiteBuf || bufRef === pinkBuf).toBe(true);
    }

    // 3. Cross-method scratch anti-leakage check right after 4-tone/2-noise Cinder Brood Split
    ctx.currentTime += 0.5;
    expect(engine.playCinderBroodSplit()).toBe(true);
    ctx.currentTime += 0.5;

    const oscBeforePounce = ctx.oscs.length;
    const bufBeforePounce = ctx.bufs.length;
    expect(engine.playFlareSkitterPounce()).toBe(true);
    const pounceAfterBrood = sliceSnapshot(ctx, oscBeforePounce, bufBeforePounce);
    expect(pounceAfterBrood.oscs.length).toBe(2);
    expect(pounceAfterBrood.noises.length).toBe(1);
    expect(pounceAfterBrood.noises[0]!.color).toBe('white');
    expect(pounceAfterBrood.noises[0]!.startedAt).toBeCloseTo(ctx.currentTime, 6);

    ctx.currentTime += 0.5;
    const oscBeforeDetFalse = ctx.oscs.length;
    const bufBeforeDetFalse = ctx.bufs.length;
    expect(engine.playFlareSkitterDetonate(false)).toBe(true);
    const detFalseAfterPounce = sliceSnapshot(ctx, oscBeforeDetFalse, bufBeforeDetFalse);
    expect(detFalseAfterPounce.oscs.length).toBe(2);
    expect(detFalseAfterPounce.oscs[0]!.filter).toBeNull(); // no leaked filter from pounce tone 0
    expect(detFalseAfterPounce.noises.length).toBe(2);
    expect(detFalseAfterPounce.noises[1]!.color).toBe('white'); // no leaked pink from brood noise 1

    ctx.currentTime += 0.5;
    const oscBeforeKill = ctx.oscs.length;
    const bufBeforeKill = ctx.bufs.length;
    expect(engine.playKill(false, 'crawler')).toBe(true);
    const killAfterDet = sliceSnapshot(ctx, oscBeforeKill, bufBeforeKill);
    expect(killAfterDet.oscs.length).toBe(1);
    expect(killAfterDet.oscs[0]!.filter).toBeNull();
    expect(killAfterDet.noises.length).toBe(1);

    ctx.triggerAllEnded();
    expect(engine.getTelemetry().activeVoices).toBe(0);
    for (let i = 0; i < ctx.allVoiceNodes.length; i += 1) {
      expect(ctx.allVoiceNodes[i]!.disconnectCount).toBeGreaterThanOrEqual(1);
    }
    engine.dispose();
  });

  it('guards locked/muted/suspended/missing-masterGain/disposed states without throwing or mutating cooldowns/PRNG, and produces bit-identical deterministic schedules', async () => {
    const seed = 0x40f70;

    // 1. Locked (headless / pre-unlock) returns false cleanly without touching PRNG or cooldowns
    const gatedCtx = new CaptureAudioContext(44100);
    const gatedEngine = new ProceduralSoundEngine({ contextFactory: () => gatedCtx, seed });
    const refHarness = createHarness({ seed });

    expect(gatedEngine.playFlareSkitterPounce()).toBe(false);
    expect(gatedEngine.playFlareSkitterDetonate(true)).toBe(false);
    expect(gatedEngine.playFlareSkitterDetonate(false)).toBe(false);
    expect(gatedEngine.playCinderBroodSplit()).toBe(false);
    expect(gatedEngine.getTelemetry().playedCount).toBe(0);
    expect(gatedEngine.getTelemetry().throttledCount).toBe(0);
    expect(gatedCtx.allVoiceNodes.length).toBe(0);

    // 2. Unlock, then test muted, zero masterVolume, suspended, and missing masterGain
    gatedEngine.unlock();
    gatedCtx.markGraphInitialized();

    gatedEngine.setMuted(true);
    expect(gatedEngine.playFlareSkitterPounce()).toBe(false);
    expect(gatedEngine.playFlareSkitterDetonate(true)).toBe(false);
    expect(gatedEngine.playCinderBroodSplit()).toBe(false);

    gatedEngine.setMuted(false);
    gatedEngine.setMasterVolume(0);
    expect(gatedEngine.playFlareSkitterPounce()).toBe(false);
    expect(gatedEngine.playFlareSkitterDetonate(true)).toBe(false);
    expect(gatedEngine.playCinderBroodSplit()).toBe(false);
    gatedEngine.setMasterVolume(0.8);

    gatedCtx.state = 'suspended';
    expect(gatedEngine.playFlareSkitterPounce()).toBe(false);
    expect(gatedEngine.playFlareSkitterDetonate(true)).toBe(false);
    expect(gatedEngine.playCinderBroodSplit()).toBe(false);
    gatedCtx.state = 'running';

    // Missing masterGain safety guard
    const savedMasterGain = Reflect.get(gatedEngine, 'masterGain');
    Reflect.set(gatedEngine, 'masterGain', null);
    expect(gatedEngine.playFlareSkitterPounce()).toBe(false);
    expect(gatedEngine.playFlareSkitterDetonate(true)).toBe(false);
    expect(gatedEngine.playCinderBroodSplit()).toBe(false);
    Reflect.set(gatedEngine, 'masterGain', savedMasterGain);

    expect(gatedCtx.allVoiceNodes.length).toBe(0);
    expect(gatedEngine.getTelemetry().playedCount).toBe(0);
    expect(gatedEngine.getTelemetry().throttledCount).toBe(0);

    // 3. After restoring valid state, cooldowns & PRNG are 100% pristine -> bit-identical to fresh ref engine
    const runSequence = (ctx: CaptureAudioContext, eng: ProceduralSoundEngine): VoiceSnapshot => {
      expect(eng.playFlareSkitterPounce()).toBe(true);
      ctx.currentTime += 0.2;
      expect(eng.playFlareSkitterDetonate(true)).toBe(true);
      ctx.currentTime += 0.2;
      expect(eng.playFlareSkitterDetonate(false)).toBe(true);
      ctx.currentTime += 0.2;
      expect(eng.playCinderBroodSplit()).toBe(true);
      ctx.currentTime += 0.2;
      expect(eng.playFlareSkitterPounce()).toBe(true);
      return sliceSnapshot(ctx);
    };

    const gatedSnap = runSequence(gatedCtx, gatedEngine);
    const refSnap = runSequence(refHarness.ctx, refHarness.engine);
    expect(await sha256Json(gatedSnap)).toBe(await sha256Json(refSnap));
    expect(gatedSnap).toEqual(refSnap);

    // Different seed produces distinct deterministic pitch jitter
    const altHarness = createHarness({ seed: 0x40f71 });
    const altSnap = runSequence(altHarness.ctx, altHarness.engine);
    expect(await sha256Json(altSnap)).not.toBe(await sha256Json(refSnap));

    // 4. dispose() clears active voices + cooldowns and renders subsequent calls safe no-ops
    gatedEngine.dispose();
    expect(gatedEngine.getTelemetry().activeVoices).toBe(0);
    const nodesAfterDispose = gatedCtx.allVoiceNodes.length;
    expect(gatedEngine.playFlareSkitterPounce()).toBe(false);
    expect(gatedEngine.playFlareSkitterDetonate(true)).toBe(false);
    expect(gatedEngine.playCinderBroodSplit()).toBe(false);
    expect(gatedCtx.allVoiceNodes.length).toBe(nodesAfterDispose);
    for (let i = 0; i < gatedCtx.allVoiceNodes.length; i += 1) {
      expect(gatedCtx.allVoiceNodes[i]!.disconnectCount).toBeGreaterThanOrEqual(1);
    }

    refHarness.engine.dispose();
    altHarness.engine.dispose();
  });

  it('re-exports Ashlings #10/#11 throttle constants from src/audio/index.ts matching soundEngine.ts', () => {
    expect(INDEX_FLARE_SKITTER_POUNCE_THROTTLE_MS).toBe(FLARE_SKITTER_POUNCE_THROTTLE_MS);
    expect(INDEX_FLARE_SKITTER_DETONATE_THROTTLE_MS).toBe(FLARE_SKITTER_DETONATE_THROTTLE_MS);
    expect(INDEX_CINDER_BROOD_SPLIT_THROTTLE_MS).toBe(CINDER_BROOD_SPLIT_THROTTLE_MS);
    expect(INDEX_FLARE_SKITTER_POUNCE_THROTTLE_MS).toBe(110);
    expect(INDEX_FLARE_SKITTER_DETONATE_THROTTLE_MS).toBe(130);
    expect(INDEX_CINDER_BROOD_SPLIT_THROTTLE_MS).toBe(140);
  });
});
