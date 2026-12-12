import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  MAX_VOICES,
  MULTI_KILL_COLLAPSE_THROTTLE_MS,
  MULTI_KILL_SWEEP_THROTTLE_MS,
  OVERKILL_BLAST_THROTTLE_MS,
  ProceduralSoundEngine,
  WARDER_COLLAPSE_THROTTLE_MS,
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
import type { KillEvent, SimEvent } from '../src/sim/types.ts';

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
  readonly allSources: TriggerableCaptureSource[] = [];
  readonly allVoiceNodes: CaptureAudioNode[] = [];
  readonly allParamOps: CapturedParamOp[] = [];
  private bufferCount = 0;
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
    const kind: 'white' | 'pink' = this.bufferCount === 0 ? 'white' : 'pink';
    this.bufferCount += 1;
    return new CaptureAudioBuffer(len, sr, kind);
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

function createHarness(options: { seed?: number; maxVoices?: number } = {}) {
  const ctx = new CaptureAudioContext(44100);
  const engine = new ProceduralSoundEngine({
    contextFactory: () => ctx,
    seed: options.seed ?? 0x39a01,
    maxVoices: options.maxVoices,
  });
  engine.unlock();
  ctx.markGraphInitialized();
  return { ctx, engine };
}

function makeKillEvent(
  tick: number,
  index: number,
  overrides: {
    readonly kind?: string;
    readonly isCrit?: boolean;
    readonly isBoss?: boolean;
    readonly isSplit?: boolean;
  } = {},
): KillEvent {
  return {
    type: 'kill',
    tick,
    targetId: 3900 + tick * 64 + index,
    kind: overrides.kind ?? 'crawler',
    x: 240 + (index % 5) * 18,
    y: 340 - Math.floor(index / 5) * 18,
    radius: overrides.isBoss ? 48 : 16,
    angle: -Math.PI / 2,
    overkillDamage: 14,
    isCrit: overrides.isCrit ?? false,
    isBoss: overrides.isBoss ?? false,
    isSplit: overrides.isSplit ?? false,
    reward: overrides.isBoss ? 120 : 10,
  };
}

function dbToGain(db: number): number {
  return Math.pow(10, db / 20);
}

function getPeakGain(gainOps: readonly CapturedParamOp[] | null): number {
  if (!gainOps) {
    return 0;
  }
  const attack = gainOps.find((op) => op.op === 'lin' && op.value > 0);
  return attack?.value ?? 0;
}

function getMaxLayerPeak(snap: VoiceSnapshot): number {
  let maxPeak = 0;
  for (const osc of snap.oscs) {
    const peak = getPeakGain(osc.gainOps);
    if (peak > maxPeak) {
      maxPeak = peak;
    }
  }
  for (const noise of snap.noises) {
    const peak = getPeakGain(noise.gainOps);
    if (peak > maxPeak) {
      maxPeak = peak;
    }
  }
  return maxPeak;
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

function assertExponentialRampAndTailLaw(ctx: CaptureAudioContext): void {
  const expOps = ctx.allParamOps.filter((op) => op.op === 'exp');
  expect(expOps.length).toBeGreaterThan(0);
  for (const op of expOps) {
    expect(Number.isFinite(op.value)).toBe(true);
    expect(op.value).toBeGreaterThanOrEqual(0.0001);
    expect(op.previousValue).toBeGreaterThan(0);
    if (op.previousTime !== null) {
      expect(op.time).toBeGreaterThan(op.previousTime);
    }
  }
  const gains = ctx.voiceGains();
  expect(gains.length).toBeGreaterThan(0);
  for (const gainNode of gains) {
    const ops = gainNode.gain.ops;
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

describe('R39-A Multi-Kill Sweep & Warder Barrier-Collapse Audio Feel', () => {
  it('keeps 1-2 regular non-warder kills bit-identical to direct playKill(false, kind) without escalating to multi-kill sweep', () => {
    const seed = 0x39a10;

    // Reference direct playKill(false, 'crawler')
    const ref = createHarness({ seed });
    expect(ref.engine.playKill(false, 'crawler')).toBe(true);
    const refSnap = sliceSnapshot(ref.ctx);
    expect(refSnap.oscs.length).toBe(1);
    expect(refSnap.noises.length).toBe(1);
    ref.engine.dispose();

    // Same-tick 1 regular kill via consumeSimEvents MUST be 100% bit-identical to direct playKill
    const single = createHarness({ seed });
    const killSpy = vi.spyOn(single.engine, 'playKill');
    const sweepSpy = vi.spyOn(single.engine, 'playMultiKillSweep');
    const warderSpy = vi.spyOn(single.engine, 'playWarderBarrierCollapse');
    single.engine.consumeSimEvents([makeKillEvent(10, 0, { kind: 'crawler' })]);

    expect(killSpy).toHaveBeenCalledTimes(1);
    expect(killSpy).toHaveBeenCalledWith(false, 'crawler');
    expect(sweepSpy).not.toHaveBeenCalled();
    expect(warderSpy).not.toHaveBeenCalled();
    expect(single.engine.getTelemetry().playedCount).toBe(1);
    expect(single.engine.getTelemetry().throttledCount).toBe(0);
    expect(sliceSnapshot(single.ctx)).toEqual(refSnap);
    single.engine.dispose();

    // Same-tick 2 regular non-warder kills still routes to playKill(false, firstKind) without escalating
    const pair = createHarness({ seed });
    const pairKillSpy = vi.spyOn(pair.engine, 'playKill');
    const pairSweepSpy = vi.spyOn(pair.engine, 'playMultiKillSweep');
    pair.engine.consumeSimEvents([
      makeKillEvent(11, 0, { kind: 'crawler' }),
      makeKillEvent(11, 1, { kind: 'ash-mite', isCrit: true }),
    ]);
    expect(pairKillSpy).toHaveBeenCalledTimes(1);
    expect(pairKillSpy).toHaveBeenCalledWith(false, 'crawler');
    expect(pairSweepSpy).not.toHaveBeenCalled();
    expect(sliceSnapshot(pair.ctx)).toEqual(refSnap);
    pair.engine.dispose();
  });

  it('escalates same-tick 3..6 kills to Tier 1 sweep (distinct 2-3 tone + noise signature, crit glint, subtle gain scaling, 65ms cooldown)', () => {
    const seed = 0x39a20;

    // 1-kill baseline for contrast
    const oneKill = createHarness({ seed });
    expect(oneKill.engine.playKill(false, 'crawler')).toBe(true);
    const oneKillSnap = sliceSnapshot(oneKill.ctx);
    oneKill.engine.dispose();

    // Direct reference: playMultiKillSweep(4, false, false)
    const refSweep4 = createHarness({ seed });
    expect(refSweep4.engine.playMultiKillSweep(4, false, false)).toBe(true);
    const refSweep4Snap = sliceSnapshot(refSweep4.ctx);
    assertExponentialRampAndTailLaw(refSweep4.ctx);
    refSweep4.engine.dispose();

    // Same-tick 4 non-crit non-warder kills via consumeSimEvents
    const batch4 = createHarness({ seed });
    const sweepSpy = vi.spyOn(batch4.engine, 'playMultiKillSweep');
    const killSpy = vi.spyOn(batch4.engine, 'playKill');
    batch4.engine.consumeSimEvents([
      makeKillEvent(20, 0, { kind: 'ash-mite' }),
      makeKillEvent(20, 1, { kind: 'crawler' }),
      makeKillEvent(20, 2, { kind: 'crawler' }),
      makeKillEvent(20, 3, { kind: 'sprinter' }),
    ]);

    expect(sweepSpy).toHaveBeenCalledTimes(1);
    expect(sweepSpy).toHaveBeenCalledWith(4, false, false);
    expect(killSpy).not.toHaveBeenCalled();
    expect(batch4.engine.getTelemetry().playedCount).toBe(1);
    expect(batch4.engine.getTelemetry().throttledCount).toBe(0);

    const batch4Snap = sliceSnapshot(batch4.ctx);
    expect(batch4Snap).toEqual(refSweep4Snap);
    expect(batch4Snap).not.toEqual(oneKillSnap);

    // Acoustic signature: 2 tones + 1 white noise
    expect(batch4Snap.oscs.length).toBe(2);
    expect(batch4Snap.noises.length).toBe(1);
    const t0 = batch4Snap.oscs[0]!;
    const t1 = batch4Snap.oscs[1]!;
    const n0 = batch4Snap.noises[0]!;
    expect(t0.type).toBe('sine');
    expect(t0.filter).toBeNull();
    expect(t0.freqOps[0]!.value).toBeGreaterThanOrEqual(135 * 0.94);
    expect(t0.freqOps[0]!.value).toBeLessThanOrEqual(135 * 1.06);
    expect(t0.freqOps[1]!.value / t0.freqOps[0]!.value).toBeCloseTo(44 / 135, 4);
    expect(t1.type).toBe('triangle');
    expect(t1.freqOps[0]!.value).toBeGreaterThanOrEqual(520 * 0.94);
    expect(t1.freqOps[0]!.value).toBeLessThanOrEqual(520 * 1.06);
    expect(t1.freqOps[1]!.value / t1.freqOps[0]!.value).toBeCloseTo(220 / 520, 4);
    expect(t1.filter?.type).toBe('bandpass');
    expect(t1.filter?.qOps[0]?.value).toBeCloseTo(2.2, 4);
    expect(t1.filter!.freqOps[1]!.value / t1.filter!.freqOps[0]!.value).toBeCloseTo(240 / 480, 4);
    expect(n0.color).toBe('white');
    expect(n0.filter?.type).toBe('bandpass');
    expect(n0.filter?.qOps[0]?.value).toBeCloseTo(1.0, 4);
    expect(n0.filter!.freqOps[1]!.value / n0.filter!.freqOps[0]!.value).toBeCloseTo(400 / 1550, 4);

    // 65ms cooldown on 'kill:sweep'
    expect(MULTI_KILL_SWEEP_THROTTLE_MS).toBe(65);
    batch4.ctx.currentTime += 0.03; // 30ms < 65ms
    expect(batch4.engine.playMultiKillSweep(5, false, false)).toBe(false);
    expect(batch4.engine.getTelemetry().throttledCount).toBe(1);
    batch4.ctx.currentTime += 0.04; // 70ms >= 65ms
    expect(batch4.engine.playMultiKillSweep(5, false, false)).toBe(true);
    expect(batch4.engine.getTelemetry().playedCount).toBe(2);
    batch4.engine.dispose();

    // Same-tick 4 kills with hasCrit = true adds Tone 2 crisp high brass glint (1480 -> 2120 Hz at +10ms)
    const batch4Crit = createHarness({ seed });
    const critSpy = vi.spyOn(batch4Crit.engine, 'playMultiKillSweep');
    batch4Crit.engine.consumeSimEvents([
      makeKillEvent(21, 0, { kind: 'crawler', isCrit: false }),
      makeKillEvent(21, 1, { kind: 'crawler', isCrit: true }),
      makeKillEvent(21, 2, { kind: 'crawler', isCrit: false }),
      makeKillEvent(21, 3, { kind: 'crawler', isCrit: false }),
    ]);
    expect(critSpy).toHaveBeenCalledWith(4, true, false);
    const critSnap = sliceSnapshot(batch4Crit.ctx);
    expect(critSnap.oscs.length).toBe(3);
    expect(critSnap.noises.length).toBe(1);
    const glint = critSnap.oscs[2]!;
    expect(glint.type).toBe('triangle');
    expect(glint.filter).toBeNull();
    expect((glint.startedAt ?? 0) - (critSnap.oscs[0]!.startedAt ?? 0)).toBeCloseTo(0.01, 5);
    expect(glint.freqOps[0]!.value).toBeGreaterThanOrEqual(1480 * 0.94);
    expect(glint.freqOps[0]!.value).toBeLessThanOrEqual(1480 * 1.06);
    expect(glint.freqOps[1]!.value / glint.freqOps[0]!.value).toBeCloseTo(2120 / 1480, 4);
    assertExponentialRampAndTailLaw(batch4Crit.ctx);
    batch4Crit.engine.dispose();

    // Monotonic subtle gain scaling across Tier 1 (3 -> 6) strictly <= dbToGain(-4.5) * 0.66
    const tier1Peaks: number[] = [];
    for (const c of [3, 4, 5, 6] as const) {
      const h = createHarness({ seed });
      expect(h.engine.playMultiKillSweep(c, false, false)).toBe(true);
      const snap = sliceSnapshot(h.ctx);
      const peak0 = getPeakGain(snap.oscs[0]!.gainOps);
      expect(peak0).toBeLessThanOrEqual(dbToGain(-4.5) * 0.66 + 1e-6);
      tier1Peaks.push(peak0);
      h.engine.dispose();
    }
    expect(tier1Peaks[1]!).toBeGreaterThan(tier1Peaks[0]!);
    expect(tier1Peaks[2]!).toBeGreaterThan(tier1Peaks[1]!);
    expect(tier1Peaks[3]!).toBeGreaterThan(tier1Peaks[2]!);
  });

  it('escalates same-tick >=7 kills to Tier 2 collapse at priority 3 with sub-thump, crunch, industrial fifth chime, and voice preemption', () => {
    const seed = 0x39a30;

    // Direct reference for 8-kill collapse (non-crit, non-warder)
    const ref8 = createHarness({ seed });
    expect(ref8.engine.playMultiKillSweep(8, false, false)).toBe(true);
    const ref8Snap = sliceSnapshot(ref8.ctx);
    assertExponentialRampAndTailLaw(ref8.ctx);
    ref8.engine.dispose();

    // Same-tick 8 kills via consumeSimEvents
    const batch8 = createHarness({ seed });
    const collapseSpy = vi.spyOn(batch8.engine, 'playMultiKillSweep');
    const eightKills: KillEvent[] = [];
    for (let i = 0; i < 8; i += 1) {
      eightKills.push(makeKillEvent(30, i, { kind: 'ash-mite' }));
    }
    batch8.engine.consumeSimEvents(eightKills);
    expect(collapseSpy).toHaveBeenCalledTimes(1);
    expect(collapseSpy).toHaveBeenCalledWith(8, false, false);
    const snap8 = sliceSnapshot(batch8.ctx);
    expect(snap8).toEqual(ref8Snap);

    // Acoustic signature: 3 tones (sub-thump + lowpass saw crunch + +32ms industrial fifth) + 1 white noise
    expect(snap8.oscs.length).toBe(3);
    expect(snap8.noises.length).toBe(1);
    const sub = snap8.oscs[0]!;
    const crunch = snap8.oscs[1]!;
    const fifth = snap8.oscs[2]!;
    const tail = snap8.noises[0]!;

    expect(sub.type).toBe('sine');
    expect(sub.filter).toBeNull();
    expect(sub.freqOps[0]!.value).toBeGreaterThanOrEqual(94 * 0.94);
    expect(sub.freqOps[0]!.value).toBeLessThanOrEqual(94 * 1.06);
    expect(sub.freqOps[1]!.value / sub.freqOps[0]!.value).toBeCloseTo(32 / 94, 4);

    expect(crunch.type).toBe('sawtooth');
    expect(crunch.freqOps[0]!.value).toBeGreaterThanOrEqual(285 * 0.94);
    expect(crunch.freqOps[0]!.value).toBeLessThanOrEqual(285 * 1.06);
    expect(crunch.freqOps[1]!.value / crunch.freqOps[0]!.value).toBeCloseTo(105 / 285, 4);
    expect(crunch.filter?.type).toBe('lowpass');
    expect(crunch.filter?.qOps[0]?.value).toBeCloseTo(1.3, 4);
    expect(crunch.filter!.freqOps[1]!.value / crunch.filter!.freqOps[0]!.value).toBeCloseTo(
      220 / 840,
      4,
    );

    expect(fifth.type).toBe('triangle');
    expect((fifth.startedAt ?? 0) - (sub.startedAt ?? 0)).toBeCloseTo(0.032, 5);
    expect(fifth.freqOps[0]!.value).toBeGreaterThanOrEqual(660 * 0.94);
    expect(fifth.freqOps[0]!.value).toBeLessThanOrEqual(660 * 1.06);
    expect(fifth.freqOps[1]!.value / fifth.freqOps[0]!.value).toBeCloseTo(990 / 660, 4);
    expect(fifth.filter?.type).toBe('bandpass');
    expect(fifth.filter?.qOps[0]?.value).toBeCloseTo(2.6, 4);

    expect(tail.color).toBe('white');
    expect(tail.filter?.type).toBe('bandpass');
    expect(tail.filter?.qOps[0]?.value).toBeCloseTo(0.9, 4);
    expect(tail.filter!.freqOps[1]!.value / tail.filter!.freqOps[0]!.value).toBeCloseTo(
      340 / 1800,
      4,
    );

    // 90ms cooldown on 'kill:collapse' (independent from 'kill:sweep')
    expect(MULTI_KILL_COLLAPSE_THROTTLE_MS).toBe(90);
    batch8.ctx.currentTime += 0.05; // 50ms < 90ms
    expect(batch8.engine.playMultiKillSweep(9, false, false)).toBe(false);
    // Tier 1 sweep still allowed independently!
    expect(batch8.engine.playMultiKillSweep(4, false, false)).toBe(true);
    batch8.ctx.currentTime += 0.045; // 95ms >= 90ms
    expect(batch8.engine.playMultiKillSweep(9, false, false)).toBe(true);
    batch8.engine.dispose();

    // hasCrit = true elevates Tone 2 fifth confirmation gain (0.30 vs 0.22)
    const crit8 = createHarness({ seed });
    expect(crit8.engine.playMultiKillSweep(8, true, false)).toBe(true);
    const crit8Snap = sliceSnapshot(crit8.ctx);
    expect(crit8Snap.oscs.length).toBe(3);
    expect(getPeakGain(crit8Snap.oscs[2]!.gainOps) / getPeakGain(ref8Snap.oscs[2]!.gainOps)).toBeCloseTo(
      0.3 / 0.22,
      4,
    );
    crit8.engine.dispose();

    // Clipping ceiling strictly respected even at huge kill counts (count = 40)
    const huge = createHarness({ seed });
    expect(huge.engine.playMultiKillSweep(40, true, true)).toBe(true);
    const hugeSnap = sliceSnapshot(huge.ctx);
    const hugeBaseMax = dbToGain(-4.5);
    expect(getPeakGain(hugeSnap.oscs[0]!.gainOps)).toBeLessThanOrEqual(hugeBaseMax * 0.68 + 1e-6);
    expect(getPeakGain(hugeSnap.noises[0]!.gainOps)).toBeLessThanOrEqual(hugeBaseMax * 0.58 + 1e-6);
    huge.engine.dispose();

    // Priority 3 preemption: under maxVoices = 2 saturated by P1 fire + P2 guardrail bounce, 8-kill collapse preempts P1 and plays!
    const pressure = createHarness({ seed, maxVoices: 2 });
    expect(pressure.engine.playFire('ashrain', 0.3)).toBe(true); // P1
    expect(pressure.engine.playGuardrailBounce('left')).toBe(true); // P2
    expect(pressure.engine.getTelemetry().activeVoices).toBe(2);
    const playedBefore = pressure.engine.getTelemetry().playedCount;
    pressure.engine.consumeSimEvents(eightKills);
    expect(pressure.engine.getTelemetry().playedCount).toBe(playedBefore + 1);
    expect(pressure.engine.getTelemetry().activeVoices).toBe(2);
    pressure.engine.dispose();

    // Priority 3 also preempts an active P2 voice when maxVoices = 1 (whereas P2 sweep cannot preempt P2)
    const p3VsP2 = createHarness({ seed, maxVoices: 1 });
    expect(p3VsP2.engine.playOverkillBlast(110)).toBe(true); // P2
    expect(p3VsP2.engine.playMultiKillSweep(4, false, false)).toBe(false); // P2 cannot preempt P2
    expect(p3VsP2.engine.playMultiKillSweep(8, false, false)).toBe(true); // P3 MUST preempt P2
    expect(p3VsP2.engine.getTelemetry().activeVoices).toBe(1);
    p3VsP2.engine.dispose();
  });

  it('plays bespoke warder barrier-collapse for solo/pair ash-warder kills and adds warder shatter harmonics into Tier 1 & Tier 2 multi-kill sweeps', () => {
    const seed = 0x39a40;

    // 1. Direct reference playWarderBarrierCollapse()
    const refWarder = createHarness({ seed });
    expect(refWarder.engine.playWarderBarrierCollapse()).toBe(true);
    const refWarderSnap = sliceSnapshot(refWarder.ctx);
    assertExponentialRampAndTailLaw(refWarder.ctx);
    refWarder.engine.dispose();

    // Verify 3-tone + 1-noise crystalline barrier collapse signature
    expect(refWarderSnap.oscs.length).toBe(3);
    expect(refWarderSnap.noises.length).toBe(1);
    const w0 = refWarderSnap.oscs[0]!;
    const w1 = refWarderSnap.oscs[1]!;
    const w2 = refWarderSnap.oscs[2]!;
    const wn0 = refWarderSnap.noises[0]!;

    expect(w0.type).toBe('sine');
    expect(w0.filter).toBeNull();
    expect(w0.freqOps[0]!.value).toBeGreaterThanOrEqual(132 * 0.94);
    expect(w0.freqOps[0]!.value).toBeLessThanOrEqual(132 * 1.06);
    expect(w0.freqOps[1]!.value / w0.freqOps[0]!.value).toBeCloseTo(46 / 132, 4);

    expect(w1.type).toBe('sine');
    expect(w1.freqOps[0]!.value).toBeGreaterThanOrEqual(1340 * 0.94);
    expect(w1.freqOps[0]!.value).toBeLessThanOrEqual(1340 * 1.06);
    expect(w1.freqOps[1]!.value / w1.freqOps[0]!.value).toBeCloseTo(410 / 1340, 4);
    expect(w1.filter?.type).toBe('bandpass');
    expect(w1.filter?.qOps[0]?.value).toBeCloseTo(3.2, 4);
    expect(w1.filter!.freqOps[1]!.value / w1.filter!.freqOps[0]!.value).toBeCloseTo(460 / 1020, 4);

    expect(w2.type).toBe('triangle');
    expect(w2.freqOps[0]!.value).toBeGreaterThanOrEqual(2180 * 0.94);
    expect(w2.freqOps[0]!.value).toBeLessThanOrEqual(2180 * 1.06);
    expect(w2.freqOps[1]!.value / w2.freqOps[0]!.value).toBeCloseTo(1240 / 2180, 4);
    expect(w2.filter?.type).toBe('highpass');
    expect(w2.filter?.qOps[0]?.value).toBeCloseTo(1.6, 4);

    expect(wn0.color).toBe('white');
    expect(wn0.filter?.type).toBe('bandpass');
    expect(wn0.filter?.qOps[0]?.value).toBeCloseTo(1.8, 4);
    expect(wn0.filter!.freqOps[1]!.value / wn0.filter!.freqOps[0]!.value).toBeCloseTo(850 / 2400, 4);

    // 2. Solo ash-warder kill via consumeSimEvents routes to playWarderBarrierCollapse()
    const soloWarder = createHarness({ seed });
    const soloWarderSpy = vi.spyOn(soloWarder.engine, 'playWarderBarrierCollapse');
    const soloKillSpy = vi.spyOn(soloWarder.engine, 'playKill');
    soloWarder.engine.consumeSimEvents([makeKillEvent(40, 0, { kind: 'ash-warder' })]);
    expect(soloWarderSpy).toHaveBeenCalledTimes(1);
    expect(soloKillSpy).not.toHaveBeenCalled();
    expect(sliceSnapshot(soloWarder.ctx)).toEqual(refWarderSnap);

    // Verify 75ms cooldown on 'kill:warder'
    expect(WARDER_COLLAPSE_THROTTLE_MS).toBe(75);
    soloWarder.ctx.currentTime += 0.04; // 40ms < 75ms
    expect(soloWarder.engine.playWarderBarrierCollapse()).toBe(false);
    soloWarder.ctx.currentTime += 0.04; // 80ms >= 75ms
    expect(soloWarder.engine.playWarderBarrierCollapse()).toBe(true);
    soloWarder.engine.dispose();

    // 3. Pair [crawler, ash-warder] also routes to playWarderBarrierCollapse()
    const pairWarder = createHarness({ seed });
    const pairWarderSpy = vi.spyOn(pairWarder.engine, 'playWarderBarrierCollapse');
    pairWarder.engine.consumeSimEvents([
      makeKillEvent(41, 0, { kind: 'crawler' }),
      makeKillEvent(41, 1, { kind: 'ash-warder' }),
    ]);
    expect(pairWarderSpy).toHaveBeenCalledTimes(1);
    expect(sliceSnapshot(pairWarder.ctx)).toEqual(refWarderSnap);
    pairWarder.engine.dispose();

    // 4. 5-kill batch including an ash-warder -> playMultiKillSweep(5, false, true) with Tone 2 descending warder chime
    const sweep5Warder = createHarness({ seed });
    const sweep5Spy = vi.spyOn(sweep5Warder.engine, 'playMultiKillSweep');
    sweep5Warder.engine.consumeSimEvents([
      makeKillEvent(42, 0, { kind: 'crawler' }),
      makeKillEvent(42, 1, { kind: 'ash-mite' }),
      makeKillEvent(42, 2, { kind: 'ash-warder' }),
      makeKillEvent(42, 3, { kind: 'crawler' }),
      makeKillEvent(42, 4, { kind: 'sprinter' }),
    ]);
    expect(sweep5Spy).toHaveBeenCalledTimes(1);
    expect(sweep5Spy).toHaveBeenCalledWith(5, false, true);
    const sweep5Snap = sliceSnapshot(sweep5Warder.ctx);
    expect(sweep5Snap.oscs.length).toBe(3);
    expect(sweep5Snap.noises.length).toBe(1);
    const t2Warder = sweep5Snap.oscs[2]!;
    expect(t2Warder.type).toBe('sine');
    expect((t2Warder.startedAt ?? 0) - (sweep5Snap.oscs[0]!.startedAt ?? 0)).toBeCloseTo(0.012, 5);
    expect(t2Warder.freqOps[0]!.value).toBeGreaterThanOrEqual(1320 * 0.94);
    expect(t2Warder.freqOps[0]!.value).toBeLessThanOrEqual(1320 * 1.06);
    expect(t2Warder.freqOps[1]!.value / t2Warder.freqOps[0]!.value).toBeCloseTo(420 / 1320, 4);
    expect(t2Warder.filter?.type).toBe('bandpass');
    expect(t2Warder.filter?.qOps[0]?.value).toBeCloseTo(3.2, 4);
    assertExponentialRampAndTailLaw(sweep5Warder.ctx);
    sweep5Warder.engine.dispose();

    // 5. 8-kill batch including an ash-warder + crit -> Tier 2 collapse with Tone 3 warder shatter ring (4 oscs + 1 noise)
    const collapse8Warder = createHarness({ seed });
    const collapse8Spy = vi.spyOn(collapse8Warder.engine, 'playMultiKillSweep');
    const mixed8: KillEvent[] = [
      makeKillEvent(43, 0, { kind: 'crawler' }),
      makeKillEvent(43, 1, { kind: 'ash-warder' }),
      makeKillEvent(43, 2, { kind: 'crawler', isCrit: true }),
      makeKillEvent(43, 3, { kind: 'ash-mite' }),
      makeKillEvent(43, 4, { kind: 'ash-mite' }),
      makeKillEvent(43, 5, { kind: 'sprinter' }),
      makeKillEvent(43, 6, { kind: 'crawler' }),
      makeKillEvent(43, 7, { kind: 'crawler' }),
    ];
    collapse8Warder.engine.consumeSimEvents(mixed8);
    expect(collapse8Spy).toHaveBeenCalledWith(8, true, true);
    const collapse8Snap = sliceSnapshot(collapse8Warder.ctx);
    expect(collapse8Snap.oscs.length).toBe(4);
    expect(collapse8Snap.noises.length).toBe(1);
    const t3Warder = collapse8Snap.oscs[3]!;
    expect(t3Warder.type).toBe('sine');
    expect((t3Warder.startedAt ?? 0) - (collapse8Snap.oscs[0]!.startedAt ?? 0)).toBeCloseTo(
      0.018,
      5,
    );
    expect(t3Warder.freqOps[0]!.value).toBeGreaterThanOrEqual(1360 * 0.94);
    expect(t3Warder.freqOps[0]!.value).toBeLessThanOrEqual(1360 * 1.06);
    expect(t3Warder.freqOps[1]!.value / t3Warder.freqOps[0]!.value).toBeCloseTo(420 / 1360, 4);
    expect(t3Warder.filter?.type).toBe('bandpass');
    expect(t3Warder.filter?.qOps[0]?.value).toBeCloseTo(3.4, 4);
    assertExponentialRampAndTailLaw(collapse8Warder.ctx);

    // Zero stale scratch leakage: immediate regular playKill right after 4-osc filtered collapse stays clean
    collapse8Warder.ctx.currentTime += 0.5;
    const oscStart = collapse8Warder.ctx.oscs.length;
    const bufStart = collapse8Warder.ctx.bufs.length;
    expect(collapse8Warder.engine.playKill(false, 'crawler')).toBe(true);
    const afterSnap = sliceSnapshot(collapse8Warder.ctx, oscStart, bufStart);
    expect(afterSnap.oscs.length).toBe(1);
    expect(afterSnap.oscs[0]!.filter).toBeNull();
    expect(afterSnap.oscs[0]!.startedAt).toBeCloseTo(collapse8Warder.ctx.currentTime, 6);
    expect(afterSnap.noises.length).toBe(1);
    collapse8Warder.engine.dispose();
  });

  it('plays BOTH Boss death explosion AND multi-kill sweep in a mixed batch while preserving P4 Boss priority', () => {
    const seed = 0x39a50;

    // Normal kills arrive BEFORE Boss kill in the same tick
    const mixed = createHarness({ seed });
    const killSpy = vi.spyOn(mixed.engine, 'playKill');
    const sweepSpy = vi.spyOn(mixed.engine, 'playMultiKillSweep');
    const bossDeathSpy = vi.spyOn(mixed.engine, 'playBossDeathExplosion');

    const batch: KillEvent[] = [
      makeKillEvent(50, 0, { kind: 'crawler' }),
      makeKillEvent(50, 1, { kind: 'ash-mite' }),
      makeKillEvent(50, 2, { kind: 'crawler', isCrit: true }),
      makeKillEvent(50, 3, { kind: 'tidebringer-ironspine', isBoss: true, isCrit: true }),
      makeKillEvent(50, 4, { kind: 'sprinter' }),
      makeKillEvent(50, 5, { kind: 'crawler' }),
      makeKillEvent(50, 6, { kind: 'ash-mite' }),
    ];
    mixed.engine.consumeSimEvents(batch);

    expect(killSpy).toHaveBeenCalledTimes(1);
    expect(killSpy).toHaveBeenCalledWith(true, 'tidebringer-ironspine');
    expect(bossDeathSpy).toHaveBeenCalledTimes(1);
    expect(sweepSpy).toHaveBeenCalledTimes(1);
    expect(sweepSpy).toHaveBeenCalledWith(6, true, false);
    expect(mixed.engine.getTelemetry().playedCount).toBe(2);
    expect(mixed.engine.getTelemetry().throttledCount).toBe(0);
    // Boss explosion (6 oscs + 3 noises) + Tier 1 crit sweep (3 oscs + 1 noise) = 9 oscs, 4 noises
    expect(mixed.ctx.oscs.length).toBe(9);
    expect(mixed.ctx.bufs.length).toBe(4);
    // Boss death sub-bass (68 -> 26 Hz) fired first, NEVER delayed/diluted by trash kills
    expect(mixed.ctx.oscs[0]!.frequency.ops[0]!.value).toBeCloseTo(68, 3);
    assertExponentialRampAndTailLaw(mixed.ctx);
    mixed.engine.dispose();

    // Under maxVoices = 1, P4 Boss death is NEVER preempted by same-tick 8-kill P3 collapse
    const cap1 = createHarness({ seed, maxVoices: 1 });
    const capBatch: KillEvent[] = [
      makeKillEvent(51, 0, { kind: 'tidebringer-ironspine', isBoss: true }),
      makeKillEvent(51, 1, { kind: 'crawler' }),
      makeKillEvent(51, 2, { kind: 'crawler' }),
      makeKillEvent(51, 3, { kind: 'crawler' }),
      makeKillEvent(51, 4, { kind: 'crawler' }),
      makeKillEvent(51, 5, { kind: 'crawler' }),
      makeKillEvent(51, 6, { kind: 'crawler' }),
      makeKillEvent(51, 7, { kind: 'crawler' }),
      makeKillEvent(51, 8, { kind: 'crawler' }),
    ];
    cap1.engine.consumeSimEvents(capBatch);
    expect(cap1.engine.getTelemetry().playedCount).toBe(1);
    expect(cap1.engine.getTelemetry().activeVoices).toBe(1);
    // Only Boss death's 6 oscs + 3 noises survived; P3 collapse could NOT evict P4 Boss!
    expect(cap1.ctx.oscs.length).toBe(6);
    expect(cap1.ctx.bufs.length).toBe(3);
    cap1.engine.dispose();
  });

  it('handles NaN/Infinity/<3 input guards, headless/muted states, and mid-batch suspend/mute/dispose cleanly', () => {
    // 1. Direct invalid/sub-threshold inputs on playMultiKillSweep
    const { ctx, engine } = createHarness({ seed: 0x39a60 });
    for (const badCount of [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      -5,
      0,
      1,
      2,
      2.9,
    ]) {
      expect(engine.playMultiKillSweep(badCount, true, true)).toBe(false);
    }
    expect(ctx.oscs.length).toBe(0);
    expect(ctx.bufs.length).toBe(0);
    expect(engine.getTelemetry().playedCount).toBe(0);
    expect(engine.getTelemetry().throttledCount).toBe(0);

    // Muted / zero-volume no-op safety
    engine.setMuted(true);
    expect(engine.playMultiKillSweep(5, true, true)).toBe(false);
    expect(engine.playMultiKillSweep(9, true, true)).toBe(false);
    expect(engine.playWarderBarrierCollapse()).toBe(false);
    expect(ctx.oscs.length).toBe(0);
    engine.setMuted(false);
    engine.setMasterVolume(0);
    expect(engine.playMultiKillSweep(5)).toBe(false);
    expect(engine.playWarderBarrierCollapse()).toBe(false);
    expect(ctx.oscs.length).toBe(0);
    engine.dispose();

    // Headless (locked) no-op safety
    const headless = new ProceduralSoundEngine();
    expect(headless.playMultiKillSweep(8, true, true)).toBe(false);
    expect(headless.playWarderBarrierCollapse()).toBe(false);

    // 2. Mid-batch suspend / mute / dispose before deferred kill flush
    const midBatch: readonly SimEvent[] = [
      makeKillEvent(60, 0, { kind: 'crawler' }),
      makeKillEvent(60, 1, { kind: 'ash-warder' }),
      makeKillEvent(60, 2, { kind: 'crawler', isCrit: true }),
      makeKillEvent(60, 3, { kind: 'crawler' }),
      {
        type: 'turret_hit',
        tick: 60,
        targetId: 901,
        damage: 12,
        remainingHp: 88,
        sourceX: 270,
        sourceY: 740,
      },
    ];

    // (a) Mid-batch suspend
    const susp = createHarness({ seed: 0x39a61 });
    const origSuspTurretHit = susp.engine.playTurretHit.bind(susp.engine);
    vi.spyOn(susp.engine, 'playTurretHit').mockImplementationOnce(() => {
      const ok = origSuspTurretHit();
      susp.ctx.state = 'suspended';
      return ok;
    });
    const suspSweepSpy = vi.spyOn(susp.engine, 'playMultiKillSweep');
    susp.engine.consumeSimEvents(midBatch);
    expect(suspSweepSpy).not.toHaveBeenCalled();
    expect(susp.engine.getTelemetry().playedCount).toBe(1);
    expect(susp.engine.getTelemetry().throttledCount).toBe(0);
    susp.engine.dispose();

    // (b) Mid-batch mute
    const mute = createHarness({ seed: 0x39a62 });
    const origMuteTurretHit = mute.engine.playTurretHit.bind(mute.engine);
    vi.spyOn(mute.engine, 'playTurretHit').mockImplementationOnce(() => {
      const ok = origMuteTurretHit();
      mute.engine.setMuted(true);
      return ok;
    });
    const muteSweepSpy = vi.spyOn(mute.engine, 'playMultiKillSweep');
    mute.engine.consumeSimEvents(midBatch);
    expect(muteSweepSpy).not.toHaveBeenCalled();
    expect(mute.engine.getTelemetry().playedCount).toBe(1);
    expect(mute.engine.getTelemetry().throttledCount).toBe(0);
    mute.engine.dispose();

    // (c) Mid-batch dispose
    const disp = createHarness({ seed: 0x39a63 });
    const origTurretHit = disp.engine.playTurretHit.bind(disp.engine);
    vi.spyOn(disp.engine, 'playTurretHit').mockImplementationOnce(() => {
      const ok = origTurretHit();
      disp.engine.dispose();
      return ok;
    });
    const dispSweepSpy = vi.spyOn(disp.engine, 'playMultiKillSweep');
    disp.engine.consumeSimEvents(midBatch);
    expect(dispSweepSpy).not.toHaveBeenCalled();
    expect(disp.engine.getTelemetry().playedCount).toBe(1);
    expect(disp.engine.getTelemetry().throttledCount).toBe(0);
  });

  it('rebalances simultaneous t=0 headroom strictly below playBossDeathExplosion (< 0.91 / < 0.92 / < 1.0) and per-layer peak < 0.45 (< 0.50) across Tier 1, Tier 2, and Warder collapse with monotonic Tier 1 -> Tier 2 escalation', () => {
    const seed = 0x39a80;

    // Reference ceiling: playBossDeathExplosion simultaneous t=0 sum (~0.917)
    const bossRef = createHarness({ seed });
    expect(bossRef.engine.playBossDeathExplosion()).toBe(true);
    const bossSnap = sliceSnapshot(bossRef.ctx);
    const bossT0Sum = getSimultaneousT0Sum(bossSnap, bossRef.ctx.currentTime);
    expect(bossT0Sum).toBeCloseTo(dbToGain(-4.5) * (0.72 + 0.48 + 0.34), 4);
    bossRef.engine.dispose();

    // 1. Tier 1 max count (count = 6, hasCrit = true, hasWarder = true)
    const tier1Max = createHarness({ seed });
    expect(tier1Max.engine.playMultiKillSweep(6, true, true)).toBe(true);
    const tier1MaxSnap = sliceSnapshot(tier1Max.ctx);
    const tier1MaxLayerPeak = getMaxLayerPeak(tier1MaxSnap);
    const tier1MaxT0Sum = getSimultaneousT0Sum(tier1MaxSnap, tier1Max.ctx.currentTime);
    expect(tier1MaxLayerPeak).toBeLessThan(0.5);
    expect(tier1MaxLayerPeak).toBeLessThan(0.45);
    expect(tier1MaxT0Sum).toBeLessThan(0.92);
    expect(tier1MaxT0Sum).toBeLessThan(0.91);
    expect(tier1MaxT0Sum).toBeLessThan(bossT0Sum);
    expect(tier1MaxT0Sum).toBeLessThan(1.0);
    assertExponentialRampAndTailLaw(tier1Max.ctx);
    tier1Max.engine.dispose();

    // 2. Tier 2 max count (count = 40, hasCrit = true, hasWarder = true)
    const tier2Max = createHarness({ seed });
    expect(tier2Max.engine.playMultiKillSweep(40, true, true)).toBe(true);
    const tier2MaxSnap = sliceSnapshot(tier2Max.ctx);
    const tier2MaxLayerPeak = getMaxLayerPeak(tier2MaxSnap);
    const tier2MaxT0Sum = getSimultaneousT0Sum(tier2MaxSnap, tier2Max.ctx.currentTime);
    expect(tier2MaxLayerPeak).toBeLessThan(0.5);
    expect(tier2MaxLayerPeak).toBeLessThan(0.45);
    expect(tier2MaxT0Sum).toBeLessThan(0.92);
    expect(tier2MaxT0Sum).toBeLessThan(0.91);
    expect(tier2MaxT0Sum).toBeLessThan(bossT0Sum);
    expect(tier2MaxT0Sum).toBeLessThan(1.0);
    // Staggered Tone 2 (+32ms) and optional Tone 3 (+18ms) stay strictly after t=0 and well below headroom
    expect((tier2MaxSnap.oscs[2]!.startedAt ?? 0) - tier2Max.ctx.currentTime).toBeCloseTo(0.032, 5);
    expect((tier2MaxSnap.oscs[3]!.startedAt ?? 0) - tier2Max.ctx.currentTime).toBeCloseTo(0.018, 5);
    expect(getPeakGain(tier2MaxSnap.oscs[2]!.gainOps)).toBeLessThan(0.25);
    expect(getPeakGain(tier2MaxSnap.oscs[3]!.gainOps)).toBeLessThan(0.25);
    assertExponentialRampAndTailLaw(tier2Max.ctx);
    tier2Max.engine.dispose();

    // 3. Warder barrier collapse
    const warder = createHarness({ seed });
    expect(warder.engine.playWarderBarrierCollapse()).toBe(true);
    const warderSnap = sliceSnapshot(warder.ctx);
    const warderMaxLayerPeak = getMaxLayerPeak(warderSnap);
    const warderT0Sum = getSimultaneousT0Sum(warderSnap, warder.ctx.currentTime);
    expect(warderMaxLayerPeak).toBeLessThan(0.5);
    expect(warderMaxLayerPeak).toBeLessThan(0.45);
    expect(warderT0Sum).toBeLessThan(0.92);
    expect(warderT0Sum).toBeLessThan(0.91);
    expect(warderT0Sum).toBeLessThan(bossT0Sum);
    expect(warderT0Sum).toBeLessThan(1.0);
    assertExponentialRampAndTailLaw(warder.ctx);
    warder.engine.dispose();

    // 4. Monotonic Tier 1 (3..6) -> Tier 2 (7..12) escalation on BOTH Tone 0 peak and simultaneous t=0 sum
    const counts = [3, 4, 5, 6, 7, 8, 12] as const;
    const tone0Peaks: number[] = [];
    const t0Sums: number[] = [];
    for (const c of counts) {
      const h = createHarness({ seed });
      expect(h.engine.playMultiKillSweep(c, false, false)).toBe(true);
      const snap = sliceSnapshot(h.ctx);
      const peak0 = getPeakGain(snap.oscs[0]!.gainOps);
      const sum = getSimultaneousT0Sum(snap, h.ctx.currentTime);
      expect(getMaxLayerPeak(snap)).toBeLessThan(0.45);
      expect(sum).toBeLessThan(0.91);
      expect(sum).toBeLessThan(bossT0Sum);
      tone0Peaks.push(peak0);
      t0Sums.push(sum);
      h.engine.dispose();
    }
    for (let i = 1; i < counts.length; i += 1) {
      expect(tone0Peaks[i]!).toBeGreaterThan(tone0Peaks[i - 1]!);
      expect(t0Sums[i]!).toBeGreaterThan(t0Sums[i - 1]!);
    }
  });

  it('emits all 4 tones cleanly when Tier 1 multi-kill sweep has BOTH hasWarder and hasCrit without dropping crit glint', () => {
    const seed = 0x39a85;

    // Direct reference: playMultiKillSweep(5, true, true)
    const refBoth = createHarness({ seed });
    expect(refBoth.engine.playMultiKillSweep(5, true, true)).toBe(true);
    const refBothSnap = sliceSnapshot(refBoth.ctx);
    assertExponentialRampAndTailLaw(refBoth.ctx);
    refBoth.engine.dispose();

    // Same-tick 5-kill batch via consumeSimEvents with both ash-warder AND crit
    const batchBoth = createHarness({ seed });
    const sweepSpy = vi.spyOn(batchBoth.engine, 'playMultiKillSweep');
    batchBoth.engine.consumeSimEvents([
      makeKillEvent(85, 0, { kind: 'crawler', isCrit: false }),
      makeKillEvent(85, 1, { kind: 'ash-warder', isCrit: false }),
      makeKillEvent(85, 2, { kind: 'crawler', isCrit: true }),
      makeKillEvent(85, 3, { kind: 'ash-mite', isCrit: false }),
      makeKillEvent(85, 4, { kind: 'sprinter', isCrit: false }),
    ]);

    expect(sweepSpy).toHaveBeenCalledTimes(1);
    expect(sweepSpy).toHaveBeenCalledWith(5, true, true);
    const snap = sliceSnapshot(batchBoth.ctx);
    expect(snap).toEqual(refBothSnap);

    // All 4 tones + 1 noise emitted cleanly
    expect(snap.oscs.length).toBe(4);
    expect(snap.noises.length).toBe(1);
    const t0 = snap.oscs[0]!;
    const t1 = snap.oscs[1]!;
    const t2Warder = snap.oscs[2]!;
    const t3Crit = snap.oscs[3]!;

    expect(t0.type).toBe('sine');
    expect(t0.filter).toBeNull();
    expect(t1.type).toBe('triangle');
    expect(t1.filter?.type).toBe('bandpass');

    // Tone 2: warder descending chime at +12ms with bandpass Q=3.2
    expect(t2Warder.type).toBe('sine');
    expect((t2Warder.startedAt ?? 0) - (t0.startedAt ?? 0)).toBeCloseTo(0.012, 5);
    expect(t2Warder.freqOps[0]!.value).toBeGreaterThanOrEqual(1320 * 0.94);
    expect(t2Warder.freqOps[0]!.value).toBeLessThanOrEqual(1320 * 1.06);
    expect(t2Warder.freqOps[1]!.value / t2Warder.freqOps[0]!.value).toBeCloseTo(420 / 1320, 4);
    expect(t2Warder.filter?.type).toBe('bandpass');
    expect(t2Warder.filter?.qOps[0]?.value).toBeCloseTo(3.2, 4);

    // Tone 3: crit brass glint at +10ms without filter
    expect(t3Crit.type).toBe('triangle');
    expect(t3Crit.filter).toBeNull();
    expect((t3Crit.startedAt ?? 0) - (t0.startedAt ?? 0)).toBeCloseTo(0.01, 5);
    expect(t3Crit.freqOps[0]!.value).toBeGreaterThanOrEqual(1480 * 0.94);
    expect(t3Crit.freqOps[0]!.value).toBeLessThanOrEqual(1480 * 1.06);
    expect(t3Crit.freqOps[1]!.value / t3Crit.freqOps[0]!.value).toBeCloseTo(2120 / 1480, 4);

    // Zero stale scratch leakage onto immediate follow-up playKill
    batchBoth.ctx.currentTime += 0.5;
    const oscStart = batchBoth.ctx.oscs.length;
    const bufStart = batchBoth.ctx.bufs.length;
    expect(batchBoth.engine.playKill(false, 'crawler')).toBe(true);
    const afterSnap = sliceSnapshot(batchBoth.ctx, oscStart, bufStart);
    expect(afterSnap.oscs.length).toBe(1);
    expect(afterSnap.oscs[0]!.filter).toBeNull();
    expect(afterSnap.noises.length).toBe(1);
    batchBoth.engine.dispose();
  });

  it('flushes P3 Tier 2 collapse BEFORE P2 overkill_blast under MAX_VOICES with 1 free slot so overkill_blast does not create/preempt nodes or stamp a dead cooldown', () => {
    const seed = 0x39a90;
    const { ctx, engine } = createHarness({ seed });

    // Saturate MAX_VOICES - 1 slots with P3 voices (playOverheatBlast uses priority 3, throttle 0)
    for (let i = 0; i < MAX_VOICES - 1; i += 1) {
      expect(engine.playOverheatBlast()).toBe(true);
    }
    expect(engine.getTelemetry().activeVoices).toBe(MAX_VOICES - 1);

    const callOrder: string[] = [];
    const origSweep = engine.playMultiKillSweep.bind(engine);
    const origOverkill = engine.playOverkillBlast.bind(engine);
    const sweepSpy = vi
      .spyOn(engine, 'playMultiKillSweep')
      .mockImplementation((count, hasCrit, hasWarder) => {
        callOrder.push('playMultiKillSweep');
        return origSweep(count, hasCrit, hasWarder);
      });
    const overkillSpy = vi.spyOn(engine, 'playOverkillBlast').mockImplementation((radiusPx) => {
      callOrder.push('playOverkillBlast');
      return origOverkill(radiusPx);
    });

    const playedBefore = engine.getTelemetry().playedCount;
    const throttledBefore = engine.getTelemetry().throttledCount;
    const oscBefore = ctx.oscs.length;
    const bufBefore = ctx.bufs.length;
    const voiceNodesBefore = ctx.allVoiceNodes.length;

    // Emit overkill_blast BEFORE 7 normal kills in the same tick batch
    const batch: SimEvent[] = [
      {
        type: 'overkill_blast',
        tick: 90,
        x: 240,
        y: 340,
        radiusPx: 120,
        damage: 45,
        hitCount: 3,
        angle: -Math.PI / 2,
      },
      makeKillEvent(90, 0, { kind: 'crawler' }),
      makeKillEvent(90, 1, { kind: 'crawler' }),
      makeKillEvent(90, 2, { kind: 'ash-mite' }),
      makeKillEvent(90, 3, { kind: 'ash-mite' }),
      makeKillEvent(90, 4, { kind: 'sprinter' }),
      makeKillEvent(90, 5, { kind: 'crawler' }),
      makeKillEvent(90, 6, { kind: 'crawler' }),
    ];
    engine.consumeSimEvents(batch);

    // P3 Tier 2 collapse MUST execute BEFORE P2 overkill_blast
    expect(callOrder).toEqual(['playMultiKillSweep', 'playOverkillBlast']);
    expect(sweepSpy).toHaveBeenCalledWith(7, false, false);
    expect(sweepSpy.mock.results[0]?.value).toBe(true);
    expect(overkillSpy).toHaveBeenCalledWith(120);
    expect(overkillSpy.mock.results[0]?.value).toBe(false);

    // Only Tier 2 collapse claimed the 1 free slot; overkill_blast was cleanly throttled without creating & immediately preempting nodes
    expect(engine.getTelemetry().activeVoices).toBe(MAX_VOICES);
    expect(engine.getTelemetry().playedCount).toBe(playedBefore + 1);
    expect(engine.getTelemetry().throttledCount).toBe(throttledBefore + 1);
    expect(ctx.oscs.length - oscBefore).toBe(3);
    expect(ctx.bufs.length - bufBefore).toBe(1);
    for (let i = voiceNodesBefore; i < ctx.allVoiceNodes.length; i += 1) {
      expect(ctx.allVoiceNodes[i]!.disconnectCount).toBe(0);
    }

    // Crucial: overkill_blast MUST NOT have stamped a dead cooldown — freeing 1 P3 voice 10ms later (< 65ms throttle) lets it play!
    expect(OVERKILL_BLAST_THROTTLE_MS).toBeGreaterThan(10);
    ctx.currentTime += 0.01;
    ctx.oscs[0]!.triggerEnded();
    ctx.bufs[0]!.triggerEnded();
    expect(engine.getTelemetry().activeVoices).toBe(MAX_VOICES - 1);
    expect(engine.playOverkillBlast(120)).toBe(true);
    expect(engine.getTelemetry().activeVoices).toBe(MAX_VOICES);

    engine.dispose();
  });

  it('enforces static + runtime zero-GC discipline across a 60-tick multi-kill & warder storm with leak-free cleanup', () => {
    // 1. Static zero-GC verification on playMultiKillSweep, playWarderBarrierCollapse, and consumeSimEvents
    const sourcePath = resolve(process.cwd(), 'src/audio/soundEngine.ts');
    const source = readFileSync(sourcePath, 'utf8');

    for (const methodSig of ['playMultiKillSweep(', 'playWarderBarrierCollapse('] as const) {
      const body = extractMethodBody(source, methodSig);
      expect(body, `${methodSig} must call this.renderVoice`).toContain('this.renderVoice(');
      expect(body, `${methodSig} must use setScratchTone`).toContain('this.setScratchTone(');
      expect(body, `${methodSig} must use setScratchToneFilter`).toContain(
        'this.setScratchToneFilter(',
      );
      expect(body, `${methodSig} must use setScratchNoise`).toContain('this.setScratchNoise(');
      expect(body).not.toMatch(/this\.renderVoice\s*\(\s*\[/);
      expect(body).not.toMatch(/this\.renderVoice\s*\([^)]*,\s*\[/);
      expect(body).not.toMatch(/\bToneLayerSpec\[\]\s*=\s*\[/);
      expect(body).not.toMatch(/\.push\s*\(\s*\{/);
      expect(body).not.toMatch(/\bfilter\s*:\s*\{/);
      expect(body).not.toMatch(/\bnew\s+(?:Map|Set|Array)\b/);
    }

    const consumeBody = extractMethodBody(source, 'consumeSimEvents(');
    expect(consumeBody).not.toMatch(/\bnew\s+(?:Map|Set|Array)\b/);
    expect(consumeBody).not.toMatch(/\.\s*(?:filter|map|slice|sort)\s*\(/);
    expect(source).not.toMatch(/\bany\b/);
    expect(source).not.toMatch(/@ts-ignore|eslint-disable|console\.log|Math\.random/);
    expect(source).not.toMatch(/\bwave\b|\bWave\b|\bzombie\b|僵尸|丧尸/);

    // 2. Runtime 60-tick multi-kill storm: 0 Set iterators, 0 Array copy helpers, bounded MAX_VOICES, clean disconnects
    const { ctx, engine } = createHarness({ seed: 0x39a70 });

    const setIterSpy = vi.spyOn(Set.prototype, Symbol.iterator);
    const setValuesSpy = vi.spyOn(Set.prototype, 'values');
    const filterSpy = vi.spyOn(Array.prototype, 'filter');
    const mapSpy = vi.spyOn(Array.prototype, 'map');
    const sliceSpy = vi.spyOn(Array.prototype, 'slice');
    const sortSpy = vi.spyOn(Array.prototype, 'sort');

    const singleKillBatch: readonly SimEvent[] = [makeKillEvent(1, 0, { kind: 'crawler' })];
    const warderBatch: readonly SimEvent[] = [
      makeKillEvent(2, 0, { kind: 'crawler' }),
      makeKillEvent(2, 1, { kind: 'ash-warder' }),
    ];
    const sweepCritBatch: readonly SimEvent[] = [
      makeKillEvent(3, 0, { kind: 'ash-mite' }),
      makeKillEvent(3, 1, { kind: 'crawler', isCrit: true }),
      makeKillEvent(3, 2, { kind: 'crawler' }),
      makeKillEvent(3, 3, { kind: 'sprinter' }),
    ];
    const sweepWarderBatch: readonly SimEvent[] = [
      makeKillEvent(4, 0, { kind: 'ash-mite' }),
      makeKillEvent(4, 1, { kind: 'ash-warder' }),
      makeKillEvent(4, 2, { kind: 'crawler' }),
      makeKillEvent(4, 3, { kind: 'crawler' }),
      makeKillEvent(4, 4, { kind: 'sprinter' }),
    ];
    const collapseStormBatch: readonly SimEvent[] = [
      makeKillEvent(5, 0, { kind: 'ash-mite' }),
      makeKillEvent(5, 1, { kind: 'ash-mite', isCrit: true }),
      makeKillEvent(5, 2, { kind: 'ash-warder' }),
      makeKillEvent(5, 3, { kind: 'crawler' }),
      makeKillEvent(5, 4, { kind: 'crawler' }),
      makeKillEvent(5, 5, { kind: 'crawler' }),
      makeKillEvent(5, 6, { kind: 'sprinter' }),
      makeKillEvent(5, 7, { kind: 'sprinter' }),
      makeKillEvent(5, 8, { kind: 'ash-mite' }),
      { type: 'overheat_blast', tick: 5, x: 270, y: 740, radius: 140, hitCount: 9 },
    ];

    const batches = [
      singleKillBatch,
      warderBatch,
      sweepCritBatch,
      sweepWarderBatch,
      collapseStormBatch,
    ] as const;

    for (let tick = 0; tick < 60; tick += 1) {
      ctx.currentTime = 1.0 + tick / 60;
      engine.playFire('ashrain', 0.45);
      engine.consumeSimEvents(batches[tick % batches.length]!);
      expect(engine.getTelemetry().activeVoices).toBeLessThanOrEqual(MAX_VOICES);
    }

    expect(setIterSpy).not.toHaveBeenCalled();
    expect(setValuesSpy).not.toHaveBeenCalled();
    expect(filterSpy).not.toHaveBeenCalled();
    expect(mapSpy).not.toHaveBeenCalled();
    expect(sliceSpy).not.toHaveBeenCalled();
    expect(sortSpy).not.toHaveBeenCalled();
    expect(engine.getTelemetry().playedCount).toBeGreaterThan(40);

    ctx.triggerAllEnded();
    expect(engine.getTelemetry().activeVoices).toBe(0);
    for (let i = 0; i < ctx.allVoiceNodes.length; i += 1) {
      expect(ctx.allVoiceNodes[i]!.disconnectCount).toBeGreaterThanOrEqual(1);
    }
    engine.dispose();
  });
});
