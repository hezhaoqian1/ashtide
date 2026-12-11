import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ARMORY_ACTION_THROTTLE_MS,
  CARD_DEAL_THROTTLE_MS,
  CARD_HOVER_THROTTLE_MS,
  MAX_VOICES,
  ProceduralSoundEngine,
  RUN_END_THROTTLE_MS,
} from '../src/audio/index.ts';
import {
  ARMORY_ACTION_THROTTLE_MS as ENGINE_ARMORY_THROTTLE_MS,
  CARD_DEAL_THROTTLE_MS as ENGINE_CARD_DEAL_THROTTLE_MS,
  CARD_HOVER_THROTTLE_MS as ENGINE_CARD_HOVER_THROTTLE_MS,
  RUN_END_THROTTLE_MS as ENGINE_RUN_END_THROTTLE_MS,
} from '../src/audio/soundEngine.ts';
import type {
  ArmoryAudioAction,
  AudioBufferLike,
  AudioBufferSourceNodeLike,
  AudioContextLike,
  AudioContextStateLike,
  AudioNodeLike,
  AudioParamLike,
  BiquadFilterNodeLike,
  CardAudioCategory,
  CardAudioRarity,
  DynamicsCompressorNodeLike,
  GainNodeLike,
  OscillatorNodeLike,
  PlayCardDealOptions,
  PlayUpgradeSelectOptions,
  RunEndAudioOutcome,
} from '../src/audio/index.ts';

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
    }
  }

  setValueAtTime(value: number, startTime: number): void {
    if (!Number.isFinite(value) || !Number.isFinite(startTime) || startTime < 0) {
      throw new RangeError(`setValueAtTime requires finite value and time >= 0, got (${value}, ${startTime})`);
    }
    this.record('setValueAtTime', value, startTime);
  }

  linearRampToValueAtTime(value: number, endTime: number): void {
    if (!Number.isFinite(value) || !Number.isFinite(endTime) || endTime < 0) {
      throw new RangeError(`linearRampToValueAtTime requires finite value and time >= 0, got (${value}, ${endTime})`);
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
        `exponentialRampToValueAtTime endTime (${endTime}) must be > startTime (${this.lastScheduledTime})`,
      );
    }
    this.record('exponentialRampToValueAtTime', value, endTime);
  }

  cancelScheduledValues(cancelTime: number): void {
    if (!Number.isFinite(cancelTime) || cancelTime < 0) {
      throw new RangeError(`cancelScheduledValues requires finite time >= 0, got ${cancelTime}`);
    }
    this.lastScheduledTime = null;
    this.record('cancelScheduledValues', Number.NaN, cancelTime);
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
  throwOnStart = false;
  throwOnStop = false;
  private endedFired = false;

  constructor(label: string, sink: ParamOpRecord[]) {
    super();
    this.frequency = new MockAudioParam(`${label}.frequency`, 440, sink);
  }

  start(when = 0): void {
    if (!Number.isFinite(when) || when < 0) {
      throw new RangeError(`Invalid MockOscillatorNode.start(${when})`);
    }
    if (this.throwOnStart) {
      throw new Error('simulated oscillator start failure');
    }
    this.startedAt = when;
  }

  stop(when?: number): void {
    this.stopCalls += 1;
    if (this.throwOnStop) {
      throw new Error('simulated oscillator stop failure');
    }
    if (when !== undefined) {
      if (!Number.isFinite(when) || when < 0) {
        throw new RangeError(`Invalid MockOscillatorNode.stop(${when})`);
      }
      if (this.startedAt !== null && when < this.startedAt) {
        throw new RangeError(
          `MockOscillatorNode.stop(${when}) cannot precede start(${this.startedAt})`,
        );
      }
      this.stoppedAt = when;
    }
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
  throwOnStart = false;
  throwOnStop = false;
  private endedFired = false;

  start(when = 0, offset?: number, _duration?: number): void {
    if (!Number.isFinite(when) || when < 0) {
      throw new RangeError(`Invalid MockAudioBufferSourceNode.start(${when})`);
    }
    if (offset !== undefined) {
      if (!Number.isFinite(offset) || offset < 0) {
        throw new RangeError(`Invalid MockAudioBufferSourceNode offset(${offset})`);
      }
      if (this.buffer !== null) {
        const bufferDuration = this.buffer.length / this.buffer.sampleRate;
        if (Number.isFinite(bufferDuration) && bufferDuration > 0) {
          if (offset >= bufferDuration) {
            throw new RangeError(
              `MockAudioBufferSourceNode offset (${offset}) must be < bufferDuration (${bufferDuration})`,
            );
          }
        } else if (offset !== 0) {
          throw new RangeError(
            `MockAudioBufferSourceNode offset (${offset}) must be 0 for degenerate buffer`,
          );
        }
      }
    }
    if (this.throwOnStart) {
      throw new Error('simulated buffer source start failure');
    }
    this.startedAt = when;
    this.startedOffset = offset;
  }

  stop(when?: number): void {
    this.stopCalls += 1;
    if (this.throwOnStop) {
      throw new Error('simulated buffer source stop failure');
    }
    if (when !== undefined) {
      if (!Number.isFinite(when) || when < 0) {
        throw new RangeError(`Invalid MockAudioBufferSourceNode.stop(${when})`);
      }
      if (this.startedAt !== null && when < this.startedAt) {
        throw new RangeError(
          `MockAudioBufferSourceNode.stop(${when}) cannot precede start(${this.startedAt})`,
        );
      }
      this.stoppedAt = when;
    }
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

class MockAudioContext implements AudioContextLike {
  state: AudioContextStateLike = 'running';
  currentTime = 1.0;
  readonly sampleRate: number;
  readonly destination = new MockAudioNode();

  readonly oscillators: MockOscillatorNode[] = [];
  readonly gains: MockGainNode[] = [];
  readonly filters: MockBiquadFilterNode[] = [];
  readonly bufferSources: MockAudioBufferSourceNode[] = [];
  readonly allSources: MockTriggerableSource[] = [];
  readonly allVoiceNodes: MockAudioNode[] = [];
  readonly allParamOps: ParamOpRecord[] = [];
  failNextOscillator = false;
  onOscCreated?: (osc: MockOscillatorNode, index: number) => void;
  onBufCreated?: (buf: MockAudioBufferSourceNode, index: number) => void;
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
    if (this.failNextOscillator) {
      this.failNextOscillator = false;
      throw new Error('simulated oscillator allocation failure');
    }
    const node = new MockOscillatorNode(`osc[${this.oscillators.length}]`, this.allParamOps);
    this.oscillators.push(node);
    this.allSources.push(node);
    this.allVoiceNodes.push(node);
    this.onOscCreated?.(node, this.oscillators.length - 1);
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
    this.onBufCreated?.(node, this.bufferSources.length - 1);
    return node;
  }

  createDynamicsCompressor(): MockDynamicsCompressorNode {
    return new MockDynamicsCompressorNode(this.allParamOps);
  }
}

interface FilterSnapshot {
  readonly type: BiquadFilterType;
  readonly q: number;
  readonly freqOps: ReadonlyArray<{ readonly op: ParamOpKind; readonly value: number; readonly time: number }>;
}

interface OscSnapshot {
  readonly type: OscillatorType;
  readonly startedAt: number;
  readonly stoppedAt: number;
  readonly freqOps: ReadonlyArray<{ readonly op: ParamOpKind; readonly value: number; readonly time: number }>;
  readonly filter: FilterSnapshot | null;
  readonly gainOps: ReadonlyArray<{ readonly op: ParamOpKind; readonly value: number; readonly time: number }>;
}

interface NoiseSnapshot {
  readonly color: 'white' | 'pink' | null;
  readonly startedAt: number;
  readonly stoppedAt: number;
  readonly filter: FilterSnapshot | null;
  readonly gainOps: ReadonlyArray<{ readonly op: ParamOpKind; readonly value: number; readonly time: number }>;
}

interface VoiceCapture {
  readonly played: boolean;
  readonly baseTimeSec: number;
  readonly oscs: readonly OscSnapshot[];
  readonly noises: readonly NoiseSnapshot[];
}

function createUnlockedHarness(
  options: { maxVoices?: number; seed?: number; sampleRate?: number } = {},
) {
  const ctx = new MockAudioContext(options.sampleRate ?? 44100);
  const engine = new ProceduralSoundEngine({
    contextFactory: () => ctx,
    maxVoices: options.maxVoices,
    seed: options.seed ?? 0x2026a01,
  });
  engine.unlock();
  ctx.markGraphInitialized();
  return { ctx, engine };
}

function getConnectedFilter(src: MockAudioNode): MockBiquadFilterNode | null {
  const first = src.connections[0];
  return first instanceof MockBiquadFilterNode ? first : null;
}

function getConnectedGain(src: MockAudioNode): MockGainNode | null {
  const first = src.connections[0];
  if (first instanceof MockGainNode) {
    return first;
  }
  if (first instanceof MockBiquadFilterNode) {
    const next = first.connections[0];
    if (next instanceof MockGainNode) {
      return next;
    }
  }
  return null;
}

function stripOpMeta(ops: readonly ParamOpRecord[]) {
  return ops.map((op) => ({ op: op.op, value: op.value, time: op.time }));
}

function assertVoiceHygiene(
  ctx: MockAudioContext,
  oscStart = 0,
  fltStart = 0,
  gainStart = 0,
  baseTimeSec?: number,
): void {
  const oscs = ctx.oscillators.slice(oscStart);
  const flts = ctx.filters.slice(fltStart);
  const gains = ctx.voiceGains().slice(gainStart);
  expect(gains.length).toBeGreaterThan(0);

  for (const osc of oscs) {
    expect(osc.frequency.ops.length).toBeGreaterThan(0);
    if (baseTimeSec !== undefined) {
      expect(osc.startedAt).not.toBeNull();
      expect(osc.startedAt!).toBeGreaterThanOrEqual(baseTimeSec - 1e-9);
    }
    for (const op of osc.frequency.ops) {
      expect(Number.isFinite(op.value)).toBe(true);
      expect(op.value).toBeGreaterThanOrEqual(20);
      expect(op.value).toBeLessThanOrEqual(12000);
      expect(Number.isFinite(op.time)).toBe(true);
    }
  }

  for (const flt of flts) {
    expect(Number.isFinite(flt.Q.value)).toBe(true);
    expect(flt.Q.value).toBeGreaterThan(0);
    for (const op of flt.frequency.ops) {
      expect(Number.isFinite(op.value)).toBe(true);
      expect(op.value).toBeGreaterThanOrEqual(20);
      expect(op.value).toBeLessThanOrEqual(12000);
      expect(Number.isFinite(op.time)).toBe(true);
    }
  }

  for (const g of gains) {
    const ops = g.gain.ops;
    expect(ops.length).toBeGreaterThanOrEqual(4);
    expect(ops[0]?.op).toBe('setValueAtTime');
    expect(ops[0]?.value).toBe(0);
    const startT = ops[0]!.time;
    const attack = ops[1]!;
    expect(attack.op).toBe('linearRampToValueAtTime');
    expect(Number.isFinite(attack.value)).toBe(true);
    expect(attack.value).toBeGreaterThan(0.0001);
    const tailZero = ops[ops.length - 1]!;
    expect(tailZero.op).toBe('linearRampToValueAtTime');
    expect(tailZero.value).toBe(0);
    const isPreemptFade =
      ops.length >= 7 &&
      ops[ops.length - 3]?.op === 'cancelScheduledValues' &&
      ops[ops.length - 2]?.op === 'setValueAtTime';
    if (isPreemptFade) {
      const fadeAnchor = ops[ops.length - 2]!;
      expect(fadeAnchor.value).toBeGreaterThanOrEqual(0.0001);
      expect(tailZero.time - fadeAnchor.time).toBeCloseTo(0.005, 5);
      const origExpDecay = ops[ops.length - 5]!;
      const origTailZero = ops[ops.length - 4]!;
      expect(origExpDecay.op).toBe('exponentialRampToValueAtTime');
      expect(origExpDecay.value).toBeGreaterThanOrEqual(0.0001);
      expect(origTailZero.op).toBe('linearRampToValueAtTime');
      expect(origTailZero.value).toBe(0);
      expect(origTailZero.time - origExpDecay.time).toBeCloseTo(0.005, 5);
      const attackSec = attack.time - startT;
      const durationSec = origTailZero.time - startT;
      expect(attackSec).toBeLessThan(durationSec - 0.005 - 0.0019);
    } else {
      const expDecay = ops[ops.length - 2]!;
      expect(expDecay.op).toBe('exponentialRampToValueAtTime');
      expect(expDecay.value).toBeGreaterThanOrEqual(0.0001);
      expect(tailZero.time - expDecay.time).toBeCloseTo(0.005, 5);
      const attackSec = attack.time - startT;
      const durationSec = tailZero.time - startT;
      expect(attackSec).toBeLessThan(durationSec - 0.005 - 0.0019);
    }
  }
}

function captureIsolated(
  fn: (engine: ProceduralSoundEngine) => boolean,
  seed = 0x2026c01,
): VoiceCapture {
  const { ctx, engine } = createUnlockedHarness({ seed });
  const baseTimeSec = ctx.currentTime;
  const played = fn(engine);
  if (played) {
    assertVoiceHygiene(ctx, 0, 0, 0, baseTimeSec);
  }
  const oscs: OscSnapshot[] = ctx.oscillators.map((o) => {
    const flt = getConnectedFilter(o);
    const gain = getConnectedGain(o);
    return {
      type: o.type,
      startedAt: o.startedAt ?? 0,
      stoppedAt: o.stoppedAt ?? 0,
      freqOps: stripOpMeta(o.frequency.ops),
      filter: flt
        ? { type: flt.type, q: flt.Q.value, freqOps: stripOpMeta(flt.frequency.ops) }
        : null,
      gainOps: gain ? stripOpMeta(gain.gain.ops) : [],
    };
  });
  const noises: NoiseSnapshot[] = ctx.bufferSources.map((b) => {
    const flt = getConnectedFilter(b);
    const gain = getConnectedGain(b);
    return {
      color: b.buffer instanceof MockAudioBuffer ? b.buffer.kind : null,
      startedAt: b.startedAt ?? 0,
      stoppedAt: b.stoppedAt ?? 0,
      filter: flt
        ? { type: flt.type, q: flt.Q.value, freqOps: stripOpMeta(flt.frequency.ops) }
        : null,
      gainOps: gain ? stripOpMeta(gain.gain.ops) : [],
    };
  });

  if (played) {
    ctx.triggerAllEnded();
    expect(engine.getTelemetry().activeVoices).toBe(0);
    for (const node of ctx.allVoiceNodes) {
      expect(node.disconnectCount).toBeGreaterThanOrEqual(1);
    }
  }
  engine.dispose();
  return { played, baseTimeSec, oscs, noises };
}

function getGainOpsPeak(
  gainOps: ReadonlyArray<{ readonly op: ParamOpKind; readonly value: number; readonly time: number }>,
): number {
  const attack = gainOps.find((op) => op.op === 'linearRampToValueAtTime' && op.value > 0);
  return attack?.value ?? 0;
}

function getNaivePeakSum(cap: VoiceCapture): number {
  let sum = 0;
  for (const o of cap.oscs) {
    sum += getGainOpsPeak(o.gainOps);
  }
  for (const n of cap.noises) {
    sum += getGainOpsPeak(n.gainOps);
  }
  return sum;
}

function evalEnvelopeAt(
  ops: ReadonlyArray<{ readonly op: ParamOpKind; readonly value: number; readonly time: number }>,
  t: number,
): number {
  if (ops.length === 0) {
    return 0;
  }
  const first = ops[0]!;
  const last = ops[ops.length - 1]!;
  if (t < first.time || t > last.time) {
    return 0;
  }
  for (let i = 1; i < ops.length; i += 1) {
    const prev = ops[i - 1]!;
    const cur = ops[i]!;
    if (t <= cur.time) {
      if (cur.time <= prev.time) {
        return cur.value;
      }
      const u = (t - prev.time) / (cur.time - prev.time);
      if (cur.op === 'exponentialRampToValueAtTime' && prev.value > 0 && cur.value > 0) {
        return prev.value * Math.pow(cur.value / prev.value, u);
      }
      if (cur.op === 'setValueAtTime') {
        return prev.value;
      }
      return prev.value + (cur.value - prev.value) * u;
    }
  }
  return 0;
}

function getFullTimeDomainPeak(cap: VoiceCapture): number {
  const allOps = [
    ...cap.oscs.map((o) => o.gainOps),
    ...cap.noises.map((n) => n.gainOps),
  ];
  const sampleTimes = new Set<number>();
  for (const ops of allOps) {
    for (const op of ops) {
      sampleTimes.add(op.time);
    }
  }
  const maxSpan = getVoiceEnvelopeSpanSec(cap);
  for (let ms = 0; ms <= Math.ceil(maxSpan * 1000) + 1; ms += 2) {
    sampleTimes.add(cap.baseTimeSec + ms * 0.001);
  }
  let maxPeak = 0;
  for (const t of sampleTimes) {
    let total = 0;
    for (const ops of allOps) {
      total += evalEnvelopeAt(ops, t);
    }
    if (total > maxPeak) {
      maxPeak = total;
    }
  }
  return maxPeak;
}

function getVoiceEnvelopeSpanSec(cap: VoiceCapture): number {
  let maxEnd = cap.baseTimeSec;
  for (const o of cap.oscs) {
    const last = o.gainOps[o.gainOps.length - 1];
    if (last && last.time > maxEnd) {
      maxEnd = last.time;
    }
  }
  for (const n of cap.noises) {
    const last = n.gainOps[n.gainOps.length - 1];
    if (last && last.time > maxEnd) {
      maxEnd = last.time;
    }
  }
  return maxEnd - cap.baseTimeSec;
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

describe('M2 Card Deal, Hover, Rarity/Category Pick, Armory & Run-End Procedural Audio', () => {
  it('exports all 4 exact M2 throttle constants from both soundEngine.ts and index.ts', () => {
    expect(CARD_DEAL_THROTTLE_MS).toBe(120);
    expect(CARD_HOVER_THROTTLE_MS).toBe(45);
    expect(ARMORY_ACTION_THROTTLE_MS).toBe(55);
    expect(RUN_END_THROTTLE_MS).toBe(220);

    expect(ENGINE_CARD_DEAL_THROTTLE_MS).toBe(CARD_DEAL_THROTTLE_MS);
    expect(ENGINE_CARD_HOVER_THROTTLE_MS).toBe(CARD_HOVER_THROTTLE_MS);
    expect(ENGINE_ARMORY_THROTTLE_MS).toBe(ARMORY_ACTION_THROTTLE_MS);
    expect(ENGINE_RUN_END_THROTTLE_MS).toBe(RUN_END_THROTTLE_MS);
  });

  it('synthesizes playCardDeal(opts?) across rule_card vs field_tuning, choiceCount 1..4 clamping/scaling, and common/rare/relic shimmer tails', () => {
    const seed = 0x202601;
    const defDeal = captureIsolated((e) => e.playCardDeal(), seed);
    const common3 = captureIsolated(
      (e) => e.playCardDeal({ draftKind: 'rule_card', choiceCount: 3, highestRarity: 'common' }),
      seed,
    );
    const common1 = captureIsolated(
      (e) => e.playCardDeal({ draftKind: 'rule_card', choiceCount: 1, highestRarity: 'common' }),
      seed,
    );
    const common2 = captureIsolated(
      (e) => e.playCardDeal({ draftKind: 'rule_card', choiceCount: 2, highestRarity: 'common' }),
      seed,
    );
    const common4 = captureIsolated(
      (e) => e.playCardDeal({ draftKind: 'rule_card', choiceCount: 4, highestRarity: 'common' }),
      seed,
    );
    const rare3 = captureIsolated(
      (e) => e.playCardDeal({ draftKind: 'rule_card', choiceCount: 3, highestRarity: 'rare' }),
      seed,
    );
    const relic3 = captureIsolated(
      (e) => e.playCardDeal({ draftKind: 'rule_card', choiceCount: 3, highestRarity: 'relic' }),
      seed,
    );
    const relic2 = captureIsolated(
      (e) => e.playCardDeal({ draftKind: 'rule_card', choiceCount: 2, highestRarity: 'relic' }),
      seed,
    );
    const tuning = captureIsolated(
      (e) => e.playCardDeal({ draftKind: 'field_tuning', choiceCount: 3, highestRarity: 'common' }),
      seed,
    );

    // Default equals rule_card + choiceCount=3 + common
    expect(defDeal).toEqual(common3);

    // Choice count scaling (1..2 -> 2 pings, 3..4 -> 3 pings; brush noise duration strictly increases 1 < 2 < 3 < 4)
    expect(common1.oscs.length).toBe(2);
    expect(common2.oscs.length).toBe(2);
    expect(common3.oscs.length).toBe(3);
    expect(common4.oscs.length).toBe(3);
    expect(common1.noises.length).toBe(1);
    expect(common3.noises.length).toBe(1);

    const brushDur = (cap: VoiceCapture) => {
      const ops = cap.noises[0]!.gainOps;
      return ops[ops.length - 1]!.time - ops[0]!.time;
    };
    expect(brushDur(common1)).toBeLessThan(brushDur(common2));
    expect(brushDur(common2)).toBeLessThan(brushDur(common3));
    expect(brushDur(common3)).toBeLessThan(brushDur(common4));

    // Staggered card-fan pings start strictly in order
    expect(common3.oscs[1]!.startedAt).toBeGreaterThan(common3.oscs[0]!.startedAt);
    expect(common3.oscs[2]!.startedAt).toBeGreaterThan(common3.oscs[1]!.startedAt);

    // Rarity enhancement: rare adds brighter upper harmonic; relic adds longer shimmering crystalline/brass overtone tail + pink air shimmer
    expect(rare3.oscs.length).toBe(4);
    expect(rare3.noises.length).toBe(1);
    expect(rare3.oscs[0]!.freqOps[0]!.value).toBeGreaterThan(common3.oscs[0]!.freqOps[0]!.value);
    expect(getVoiceEnvelopeSpanSec(rare3)).toBeGreaterThan(getVoiceEnvelopeSpanSec(common3));

    expect(relic3.oscs.length).toBe(4);
    expect(relic3.noises.length).toBe(2);
    expect(relic3.noises[1]!.color).toBe('pink');
    expect(relic2.oscs.length).toBe(3);
    expect(relic2.noises.length).toBe(2);
    expect(getVoiceEnvelopeSpanSec(relic3)).toBeGreaterThan(getVoiceEnvelopeSpanSec(rare3));

    // P2-1: Relic deal pings stay in true D-major (D5/F#5/A5) harmonically aligned with D6->A6 shimmer (zero semitone clash)
    const relicP0 = relic3.oscs[0]!.freqOps[0]!.value;
    const relicP1 = relic3.oscs[1]!.freqOps[0]!.value;
    const relicP2 = relic3.oscs[2]!.freqOps[0]!.value;
    const relicShimmerStart = relic3.oscs[3]!.freqOps[0]!.value;
    const relicShimmerEnd = relic3.oscs[3]!.freqOps[1]!.value;
    expect(relicP1 / relicP0).toBeCloseTo(739.99 / 587.33, 4);
    expect(relicP2 / relicP0).toBeCloseTo(880 / 587.33, 4);
    expect(relicShimmerStart / relicP0).toBeCloseTo(2.0, 4);
    expect(relicShimmerEnd / relicP2).toBeCloseTo(2.0, 4);
    // Relic ping bandpass cutoff is strictly brighter than both common and rare for crystalline clarity
    const commonPingFilterStart = common3.oscs[0]!.filter!.freqOps[0]!.value;
    const rarePingFilterStart = rare3.oscs[0]!.filter!.freqOps[0]!.value;
    const relicPingFilterStart = relic3.oscs[0]!.filter!.freqOps[0]!.value;
    expect(rarePingFilterStart).toBeGreaterThan(commonPingFilterStart);
    expect(relicPingFilterStart).toBeGreaterThan(rarePingFilterStart);

    // Field tuning: crisp pneumatic tray slide (ascending bandpass white noise + 2 staggered mechanical ticks)
    expect(tuning.oscs.length).toBe(2);
    expect(tuning.noises.length).toBe(1);
    expect(tuning.noises[0]!.color).toBe('white');
    expect(tuning.noises[0]!.filter?.type).toBe('bandpass');
    expect(tuning.noises[0]!.filter!.freqOps[1]!.value).toBeGreaterThan(
      tuning.noises[0]!.filter!.freqOps[0]!.value * 2,
    );
    expect(tuning.oscs[1]!.startedAt).toBeGreaterThan(tuning.oscs[0]!.startedAt);
    expect(tuning).not.toEqual(common3);

    // Headroom < 0.80 across all variants
    for (const cap of [common1, common2, common3, common4, rare3, relic2, relic3, tuning]) {
      expect(cap.played).toBe(true);
      expect(getNaivePeakSum(cap)).toBeLessThan(0.8);
      expect(getFullTimeDomainPeak(cap)).toBeLessThan(0.8);
    }

    // Malformed & out-of-range choiceCount clamping / fallback safety
    const under = captureIsolated((e) => e.playCardDeal({ choiceCount: -9 }), seed);
    const zero = captureIsolated((e) => e.playCardDeal({ choiceCount: 0 }), seed);
    const over = captureIsolated((e) => e.playCardDeal({ choiceCount: 99 }), seed);
    expect(under).toEqual(common1);
    expect(zero).toEqual(common1);
    expect(over).toEqual(common4);

    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const res = captureIsolated((e) => e.playCardDeal({ choiceCount: bad }), seed);
      expect(res).toEqual(common3);
    }
  });

  it('synthesizes playCardHover(index?, rarity?) with low fatigue (<= 48ms, peak <= 0.14), strict monotonic index pitch 0..3, clamping, and rare/relic shimmer', () => {
    const seed = 0x202602;
    const h0 = captureIsolated((e) => e.playCardHover(0), seed);
    const h1 = captureIsolated((e) => e.playCardHover(1), seed);
    const h2 = captureIsolated((e) => e.playCardHover(2), seed);
    const h3 = captureIsolated((e) => e.playCardHover(3), seed);
    const hDef = captureIsolated((e) => e.playCardHover(), seed);
    const hRare = captureIsolated((e) => e.playCardHover(1, 'rare'), seed);
    const hRelic = captureIsolated((e) => e.playCardHover(2, 'relic'), seed);

    expect(hDef).toEqual(h0);
    expect(h0.oscs.length).toBe(1);
    expect(h0.noises.length).toBe(0);
    expect(hRare.oscs.length).toBe(2);
    expect(hRelic.oscs.length).toBe(2);
    expect(hRelic.oscs[1]!.freqOps[0]!.value).toBeGreaterThan(hRare.oscs[1]!.freqOps[0]!.value);

    // Exact 1 + idx * 0.045 ratio on same-seed harnesses
    const f0 = h0.oscs[0]!.freqOps[0]!.value;
    expect(h1.oscs[0]!.freqOps[0]!.value / f0).toBeCloseTo(1.045, 5);
    expect(h2.oscs[0]!.freqOps[0]!.value / f0).toBeCloseTo(1.09, 5);
    expect(h3.oscs[0]!.freqOps[0]!.value / f0).toBeCloseTo(1.135, 5);

    // Low fatigue invariant across every index & rarity: span <= 48ms, peak gain <= 0.14
    const rarities: readonly (CardAudioRarity | undefined)[] = [undefined, 'common', 'rare', 'relic'];
    for (let idx = 0; idx <= 3; idx += 1) {
      for (const r of rarities) {
        const cap = captureIsolated((e) => e.playCardHover(idx, r), seed);
        expect(cap.played).toBe(true);
        expect(getVoiceEnvelopeSpanSec(cap)).toBeLessThanOrEqual(0.048 + 1e-6);
        expect(getNaivePeakSum(cap)).toBeLessThanOrEqual(0.14 + 1e-6);
        expect(getFullTimeDomainPeak(cap)).toBeLessThanOrEqual(0.14 + 1e-6);
      }
    }

    // Strict monotonic ascent EVEN across sequential calls on a single engine with varying PRNG draws
    for (const seqSeed of [0x1111, 0x2222, 0x3333, 0x9999]) {
      const { ctx, engine } = createUnlockedHarness({ seed: seqSeed });
      const seqFreqs: number[] = [];
      for (let idx = 0; idx <= 3; idx += 1) {
        const oscStart = ctx.oscillators.length;
        expect(engine.playCardHover(idx, 'common')).toBe(true);
        seqFreqs.push(ctx.oscillators[oscStart]!.frequency.ops[0]!.value);
        ctx.advanceTime(0.06);
      }
      expect(seqFreqs[0]!).toBeLessThan(seqFreqs[1]!);
      expect(seqFreqs[1]!).toBeLessThan(seqFreqs[2]!);
      expect(seqFreqs[2]!).toBeLessThan(seqFreqs[3]!);
      engine.dispose();
    }

    // Out-of-range & non-finite index sanitization
    expect(captureIsolated((e) => e.playCardHover(-5), seed)).toEqual(h0);
    expect(captureIsolated((e) => e.playCardHover(99), seed)).toEqual(h3);
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(captureIsolated((e) => e.playCardHover(bad), seed)).toEqual(h0);
    }
  });

  it('preserves exact legacy 0-arg playUpgradeSelect() behavior while differentiating field_tuning, common, rare, relic, and all category timbre tints', () => {
    const seed = 0x202603;

    // 1. Legacy 0-arg compatibility: single 520->780Hz triangle, 90ms, consecutive calls keep activeVoices === 1
    const legacy = captureIsolated((e) => e.playUpgradeSelect(), seed);
    expect(legacy.played).toBe(true);
    expect(legacy.oscs.length).toBe(1);
    expect(legacy.noises.length).toBe(0);
    expect(legacy.oscs[0]!.type).toBe('triangle');
    expect(legacy.oscs[0]!.freqOps[0]!.value).toBeCloseTo(520, 4);
    expect(legacy.oscs[0]!.freqOps[1]!.value).toBeCloseTo(780, 4);
    expect(getVoiceEnvelopeSpanSec(legacy)).toBeCloseTo(0.09, 4);

    const { ctx: seqCtx, engine: seqEngine } = createUnlockedHarness({ seed });
    const firstOsc = seqCtx.oscillators.length;
    expect(seqEngine.playUpgradeSelect()).toBe(true);
    expect(seqEngine.playUpgradeSelect()).toBe(true);
    expect(seqEngine.getTelemetry().activeVoices).toBe(1);
    expect(seqCtx.oscillators[firstOsc]!.stopCalls).toBeGreaterThan(1);
    seqEngine.dispose();

    // 2. Field tuning via draftKind OR category '野战整备'
    const ftByDraft = captureIsolated(
      (e) => e.playUpgradeSelect({ draftKind: 'field_tuning' }),
      seed,
    );
    const ftByCategory = captureIsolated(
      (e) => e.playUpgradeSelect({ category: '野战整备' }),
      seed,
    );
    expect(ftByDraft).toEqual(ftByCategory);
    expect(ftByDraft.oscs.length).toBe(2);
    expect(ftByDraft.noises.length).toBe(1);

    // 3. Rule card rarity escalation: field_tuning < common < rare < relic
    const emptyOpts = captureIsolated((e) => e.playUpgradeSelect({}), seed);
    const common = captureIsolated(
      (e) => e.playUpgradeSelect({ draftKind: 'rule_card', rarity: 'common' }),
      seed,
    );
    const rare = captureIsolated(
      (e) => e.playUpgradeSelect({ draftKind: 'rule_card', rarity: 'rare' }),
      seed,
    );
    const relic = captureIsolated(
      (e) => e.playUpgradeSelect({ draftKind: 'rule_card', rarity: 'relic' }),
      seed,
    );

    expect(emptyOpts).toEqual(common);
    expect(common.oscs.length).toBe(2);
    expect(common.noises.length).toBe(1);
    expect(rare.oscs.length).toBe(3);
    expect(rare.noises.length).toBe(1);
    expect(relic.oscs.length).toBe(4);
    expect(relic.noises.length).toBe(1);

    // Duration & richness progression: field_tuning < common < rare < relic
    expect(getVoiceEnvelopeSpanSec(ftByDraft)).toBeLessThan(getVoiceEnvelopeSpanSec(common));
    expect(getVoiceEnvelopeSpanSec(common)).toBeLessThan(getVoiceEnvelopeSpanSec(rare));
    expect(getVoiceEnvelopeSpanSec(rare)).toBeLessThan(getVoiceEnvelopeSpanSec(relic));

    // Relic sovereign seal sub-thump (D3->D2 sine) + D-major brass chord
    expect(relic.oscs[0]!.type).toBe('sine');
    expect(relic.oscs[0]!.freqOps[1]!.value).toBeLessThan(relic.oscs[0]!.freqOps[0]!.value * 0.6);
    expect(relic.oscs[1]!.type).toBe('sawtooth');
    expect(relic.oscs[1]!.filter?.freqOps.length).toBe(3); // 3-point lowpass brass bloom

    // 4. Category timbre tint differentiation across all 4 rule-card categories
    const catChassis = captureIsolated(
      (e) => e.playUpgradeSelect({ rarity: 'common', category: '炮体改造' }),
      seed,
    );
    const catBallistics = captureIsolated(
      (e) => e.playUpgradeSelect({ rarity: 'common', category: '弹道附加' }),
      seed,
    );
    const catSurvival = captureIsolated(
      (e) => e.playUpgradeSelect({ rarity: 'common', category: '生存' }),
      seed,
    );
    const catTide = captureIsolated(
      (e) => e.playUpgradeSelect({ rarity: 'common', category: '潮汐' }),
      seed,
    );

    // Chassis deeper body than neutral; Tide deepest sub undertone + longer duration
    expect(catChassis.oscs[0]!.freqOps[0]!.value).toBeLessThan(common.oscs[0]!.freqOps[0]!.value);
    expect(catTide.oscs[0]!.freqOps[0]!.value).toBeLessThan(catChassis.oscs[0]!.freqOps[0]!.value);
    expect(getVoiceEnvelopeSpanSec(catTide)).toBeGreaterThan(getVoiceEnvelopeSpanSec(common));

    // Ballistics sharper highpass transient than neutral
    expect(catBallistics.noises[0]!.filter!.freqOps[0]!.value).toBeGreaterThan(
      common.noises[0]!.filter!.freqOps[0]!.value,
    );
    expect(getGainOpsPeak(catBallistics.noises[0]!.gainOps)).toBeGreaterThan(
      getGainOpsPeak(common.noises[0]!.gainOps),
    );

    // Survival higher resonant shield Q on ring tone
    expect(catSurvival.oscs[1]!.filter!.q).toBeGreaterThan(common.oscs[1]!.filter!.q * 1.8);

    // Every (rarity x category) combo respects headroom < 0.80
    const allRarities: readonly CardAudioRarity[] = ['common', 'rare', 'relic'];
    const allCategories: readonly (CardAudioCategory | undefined)[] = [
      undefined,
      '炮体改造',
      '弹道附加',
      '生存',
      '潮汐',
      '野战整备',
    ];
    for (const r of allRarities) {
      for (const c of allCategories) {
        const cap = captureIsolated((e) => e.playUpgradeSelect({ rarity: r, category: c }), seed);
        expect(cap.played).toBe(true);
        expect(getNaivePeakSum(cap)).toBeLessThan(0.8);
        expect(getFullTimeDomainPeak(cap)).toBeLessThan(0.8);
      }
    }
  });

  it('synthesizes all 9 distinct playArmoryAction cues with appropriate acoustic contours, headroom < 0.80, and invalid-action safety', () => {
    const seed = 0x202604;
    const actions: readonly ArmoryAudioAction[] = [
      'open',
      'close',
      'equip',
      'unlock_card',
      'unlock_bonus',
      'reject',
      'arm_restart',
      'showcase_open',
      'showcase_close',
    ];

    const captures = new Map<ArmoryAudioAction, VoiceCapture>();
    const serialized = new Set<string>();

    for (const action of actions) {
      const cap = captureIsolated((e) => e.playArmoryAction(action), seed);
      expect(cap.played, `playArmoryAction('${action}') must play`).toBe(true);
      expect(getNaivePeakSum(cap), `${action} naive headroom`).toBeLessThan(0.8);
      expect(getFullTimeDomainPeak(cap), `${action} time-domain headroom`).toBeLessThan(0.8);
      captures.set(action, cap);
      serialized.add(JSON.stringify(cap));
    }

    // All 9 actions are acoustically unique
    expect(serialized.size).toBe(9);

    // open ascends, close descends with lowpass settle
    const openCap = captures.get('open')!;
    const closeCap = captures.get('close')!;
    expect(openCap.noises[0]!.filter!.freqOps[1]!.value).toBeGreaterThan(
      openCap.noises[0]!.filter!.freqOps[0]!.value * 3,
    );
    expect(closeCap.noises[0]!.filter!.type).toBe('lowpass');
    expect(closeCap.noises[0]!.filter!.freqOps[1]!.value).toBeLessThan(
      closeCap.noises[0]!.filter!.freqOps[0]!.value * 0.3,
    );

    // equip: low sine breech drop + staggered metallic receiver clack + crisp white snap
    const equipCap = captures.get('equip')!;
    expect(equipCap.oscs[0]!.type).toBe('sine');
    expect(equipCap.oscs[0]!.freqOps[1]!.value).toBeLessThan(equipCap.oscs[0]!.freqOps[0]!.value);
    expect(equipCap.oscs[1]!.startedAt).toBeGreaterThan(equipCap.oscs[0]!.startedAt);

    // unlock_card: vault thump + ascending 3-note metallic triad
    const unlockCardCap = captures.get('unlock_card')!;
    expect(unlockCardCap.oscs.length).toBe(4);
    expect(unlockCardCap.oscs[1]!.freqOps[0]!.value).toBeLessThan(
      unlockCardCap.oscs[2]!.freqOps[0]!.value,
    );
    expect(unlockCardCap.oscs[2]!.freqOps[0]!.value).toBeLessThan(
      unlockCardCap.oscs[3]!.freqOps[0]!.value,
    );

    // unlock_bonus: rising hydraulic sawtooth + high chime
    const unlockBonusCap = captures.get('unlock_bonus')!;
    expect(unlockBonusCap.oscs[0]!.type).toBe('sawtooth');
    expect(unlockBonusCap.oscs[0]!.freqOps[1]!.value).toBeGreaterThan(
      unlockBonusCap.oscs[0]!.freqOps[0]!.value * 2,
    );

    // reject: double-tap low descending square + triangle through lowpass
    const rejectCap = captures.get('reject')!;
    expect(rejectCap.oscs.length).toBe(2);
    expect(rejectCap.oscs[0]!.type).toBe('square');
    expect(rejectCap.oscs[1]!.type).toBe('triangle');
    expect(rejectCap.oscs[0]!.freqOps[1]!.value).toBeLessThan(rejectCap.oscs[0]!.freqOps[0]!.value);
    expect(rejectCap.oscs[1]!.freqOps[0]!.value).toBeLessThan(rejectCap.oscs[0]!.freqOps[0]!.value);
    expect(rejectCap.oscs[1]!.freqOps[1]!.value).toBeLessThan(rejectCap.oscs[1]!.freqOps[0]!.value);
    expect(rejectCap.oscs[1]!.startedAt).toBeGreaterThan(rejectCap.oscs[0]!.startedAt + 0.05);

    // arm_restart: double-pulse safety switch (2 staggered tones + 2 staggered clicks)
    const armCap = captures.get('arm_restart')!;
    expect(armCap.oscs.length).toBe(2);
    expect(armCap.noises.length).toBe(2);
    expect(armCap.noises[1]!.startedAt).toBeGreaterThan(armCap.noises[0]!.startedAt + 0.05);

    // showcase_open brighter & ascending vs showcase_close damped & descending
    const scOpen = captures.get('showcase_open')!;
    const scClose = captures.get('showcase_close')!;
    expect(scOpen.oscs.length).toBe(2);
    expect(scClose.oscs.length).toBe(1);
    expect(scOpen.oscs[0]!.freqOps[1]!.value).toBeGreaterThan(scOpen.oscs[0]!.freqOps[0]!.value);
    expect(scClose.oscs[0]!.freqOps[1]!.value).toBeLessThan(scClose.oscs[0]!.freqOps[0]!.value);
    expect(scClose.oscs[0]!.filter?.type).toBe('lowpass');

    // Invalid runtime action fails cleanly without mutating telemetry, throttle, or RNG
    const invalidHarness = createUnlockedHarness({ seed: 0x2026aa });
    const cleanHarness = createUnlockedHarness({ seed: 0x2026aa });
    expect(
      invalidHarness.engine.playArmoryAction('bogus_action' as unknown as ArmoryAudioAction),
    ).toBe(false);
    expect(invalidHarness.ctx.allVoiceNodes.length).toBe(0);
    expect(invalidHarness.engine.getTelemetry().playedCount).toBe(0);
    expect(invalidHarness.engine.getTelemetry().throttledCount).toBe(0);
    expect(invalidHarness.engine.playArmoryAction('equip')).toBe(true);
    expect(cleanHarness.engine.playArmoryAction('equip')).toBe(true);
    expect(invalidHarness.ctx.oscillators[0]!.frequency.ops[0]!.value).toBe(
      cleanHarness.ctx.oscillators[0]!.frequency.ops[0]!.value,
    );
    invalidHarness.engine.dispose();
    cleanHarness.engine.dispose();
  });

  it('synthesizes playRunEnd(victory) as D-major fanfare (< 0.78) and playRunEnd(defeat) as somber furnace power-down (< 0.72)', () => {
    const seed = 0x202605;
    const victory = captureIsolated((e) => e.playRunEnd('victory'), seed);
    const defeat = captureIsolated((e) => e.playRunEnd('defeat'), seed);

    expect(victory.played).toBe(true);
    expect(defeat.played).toBe(true);
    expect(victory).not.toEqual(defeat);

    // Victory: staggered D-major chord (D3 < F#4 < A4 < D5), ~550ms, headroom < 0.78
    expect(victory.oscs.length).toBe(4);
    expect(victory.noises.length).toBe(1);
    const vFreqs = victory.oscs.map((o) => o.freqOps[0]!.value);
    expect(vFreqs[0]!).toBeLessThan(vFreqs[1]!);
    expect(vFreqs[1]!).toBeLessThan(vFreqs[2]!);
    expect(vFreqs[2]!).toBeLessThan(vFreqs[3]!);
    // Harmonic ratios match D3 : F#4 : A4 : D5
    expect(vFreqs[1]! / vFreqs[0]!).toBeCloseTo(369.99 / 146.83, 2);
    expect(vFreqs[2]! / vFreqs[0]!).toBeCloseTo(440 / 146.83, 2);
    expect(vFreqs[3]! / vFreqs[0]!).toBeCloseTo(587.33 / 146.83, 2);
    // Staggered chord arpeggio entry times
    expect(victory.oscs[1]!.startedAt).toBeGreaterThan(victory.oscs[0]!.startedAt);
    expect(victory.oscs[2]!.startedAt).toBeGreaterThan(victory.oscs[1]!.startedAt);
    expect(victory.oscs[3]!.startedAt).toBeGreaterThan(victory.oscs[2]!.startedAt);
    expect(getVoiceEnvelopeSpanSec(victory)).toBeGreaterThanOrEqual(0.5);
    expect(getVoiceEnvelopeSpanSec(victory)).toBeLessThanOrEqual(0.62);
    expect(getNaivePeakSum(victory)).toBeLessThan(0.78);
    expect(getFullTimeDomainPeak(victory)).toBeLessThan(0.78);

    // Defeat: descending sub-bass + muted minor third drop + dying pink lowpass steam hiss, ~520ms, headroom < 0.72
    expect(defeat.oscs.length).toBe(3);
    expect(defeat.noises.length).toBe(1);
    expect(defeat.oscs[0]!.type).toBe('sine');
    expect(defeat.oscs[0]!.freqOps[1]!.value).toBeLessThan(defeat.oscs[0]!.freqOps[0]!.value * 0.5);
    expect(defeat.oscs[1]!.freqOps[1]!.value).toBeLessThan(defeat.oscs[1]!.freqOps[0]!.value);
    expect(defeat.oscs[2]!.freqOps[0]!.value).toBeLessThan(defeat.oscs[1]!.freqOps[0]!.value);
    expect(defeat.oscs[2]!.freqOps[1]!.value).toBeLessThan(defeat.oscs[2]!.freqOps[0]!.value);
    expect(defeat.noises[0]!.color).toBe('pink');
    expect(defeat.noises[0]!.filter?.type).toBe('lowpass');
    expect(defeat.noises[0]!.filter!.freqOps[1]!.value).toBeLessThan(
      defeat.noises[0]!.filter!.freqOps[0]!.value * 0.2,
    );
    expect(getVoiceEnvelopeSpanSec(defeat)).toBeGreaterThanOrEqual(0.48);
    expect(getVoiceEnvelopeSpanSec(defeat)).toBeLessThanOrEqual(0.58);
    expect(getNaivePeakSum(defeat)).toBeLessThan(0.72);
    expect(getFullTimeDomainPeak(defeat)).toBeLessThan(0.72);

    // Invalid runtime outcome fails cleanly without mutating RNG or throttle
    const badHarness = createUnlockedHarness({ seed: 0x2026bb });
    const refHarness = createUnlockedHarness({ seed: 0x2026bb });
    expect(badHarness.engine.playRunEnd('draw' as unknown as RunEndAudioOutcome)).toBe(false);
    expect(badHarness.ctx.allVoiceNodes.length).toBe(0);
    expect(badHarness.engine.playRunEnd('victory')).toBe(true);
    expect(refHarness.engine.playRunEnd('victory')).toBe(true);
    expect(badHarness.ctx.oscillators[0]!.frequency.ops[0]!.value).toBe(
      refHarness.ctx.oscillators[0]!.frequency.ops[0]!.value,
    );
    badHarness.engine.dispose();
    refHarness.engine.dispose();
  });

  it('enforces throttles, singleVoice mutex, priority hierarchy, and fault rollback across all 5 M2 methods', () => {
    // 1. Throttle windows & singleVoice replacement
    const { ctx, engine } = createUnlockedHarness({ seed: 0x202606 });

    // playCardDeal: 120ms throttle + singleVoice mutex
    const dealOsc0 = ctx.oscillators.length;
    expect(engine.playCardDeal({ highestRarity: 'relic' })).toBe(true);
    ctx.advanceTime(0.11); // 110ms < 120ms
    expect(engine.playCardDeal({ highestRarity: 'common' })).toBe(false);
    ctx.advanceTime(0.015); // 125ms >= 120ms (prior relic deal still active -> preempted!)
    expect(engine.playCardDeal({ highestRarity: 'common' })).toBe(true);
    expect(engine.getTelemetry().activeVoices).toBe(1);
    expect(ctx.oscillators[dealOsc0]!.stopCalls).toBeGreaterThan(1);
    ctx.triggerAllEnded();
    ctx.advanceTime(1.0);

    // playCardHover: 45ms throttle + singleVoice mutex
    const hoverOsc0 = ctx.oscillators.length;
    expect(engine.playCardHover(0, 'relic')).toBe(true);
    ctx.advanceTime(0.04); // 40ms < 45ms
    expect(engine.playCardHover(1, 'relic')).toBe(false);
    ctx.advanceTime(0.008); // 48ms >= 45ms (prior voice expires at +46ms + 25ms margin -> still active -> preempted!)
    expect(engine.playCardHover(1, 'relic')).toBe(true);
    expect(engine.getTelemetry().activeVoices).toBe(1);
    expect(ctx.oscillators[hoverOsc0]!.stopCalls).toBeGreaterThan(1);
    ctx.triggerAllEnded();
    ctx.advanceTime(1.0);

    // playArmoryAction: 55ms shared throttle + singleVoice cross-action mutex (open -> close)
    const armoryOsc0 = ctx.oscillators.length;
    expect(engine.playArmoryAction('open')).toBe(true);
    ctx.advanceTime(0.05); // 50ms < 55ms
    expect(engine.playArmoryAction('close')).toBe(false);
    ctx.advanceTime(0.01); // 60ms >= 55ms ('open' lasts 210ms, still active -> preempted by 'close'!)
    expect(engine.playArmoryAction('close')).toBe(true);
    expect(engine.getTelemetry().activeVoices).toBe(1);
    expect(ctx.oscillators[armoryOsc0]!.stopCalls).toBeGreaterThan(1);
    ctx.triggerAllEnded();
    ctx.advanceTime(1.0);

    // playRunEnd: 220ms throttle + singleVoice mutex (victory -> defeat)
    const runEndOsc0 = ctx.oscillators.length;
    expect(engine.playRunEnd('victory')).toBe(true);
    ctx.advanceTime(0.21); // 210ms < 220ms
    expect(engine.playRunEnd('defeat')).toBe(false);
    ctx.advanceTime(0.015); // 225ms >= 220ms ('victory' lasts 560ms -> preempted by 'defeat'!)
    expect(engine.playRunEnd('defeat')).toBe(true);
    expect(engine.getTelemetry().activeVoices).toBe(1);
    expect(ctx.oscillators[runEndOsc0]!.stopCalls).toBeGreaterThan(1);
    ctx.triggerAllEnded();
    ctx.advanceTime(1.0);

    // playUpgradeSelect with opts: singleVoice mutex preempts prior relic select
    const upgOsc0 = ctx.oscillators.length;
    expect(engine.playUpgradeSelect({ rarity: 'relic' })).toBe(true);
    expect(engine.playUpgradeSelect({ rarity: 'rare' })).toBe(true);
    expect(engine.getTelemetry().activeVoices).toBe(1);
    expect(ctx.oscillators[upgOsc0]!.stopCalls).toBeGreaterThan(1);

    // Fault rollback must NOT poison throttle state
    ctx.triggerAllEnded();
    ctx.advanceTime(1.0);
    ctx.failNextOscillator = true;
    expect(engine.playRunEnd('victory')).toBe(false);
    expect(engine.getTelemetry().activeVoices).toBe(0);
    expect(engine.playRunEnd('victory')).toBe(true);
    engine.dispose();

    // 2. Priority hierarchy under maxVoices = 1 saturation:
    // P1 hover cannot preempt P1 fire; P2 cardDeal/armory preempt P1 fire but not P2;
    // P3 upgradeSelect preempts P2 but not P3; P4 runEnd preempts P3!
    const pHarness = createUnlockedHarness({ maxVoices: 1, seed: 0x202607 });
    expect(pHarness.engine.playFire('ridgebreaker')).toBe(true); // P1
    expect(pHarness.engine.playCardHover(0)).toBe(false); // P1 cannot preempt P1
    expect(pHarness.engine.playCardDeal()).toBe(true); // P2 preempts P1
    expect(pHarness.engine.playArmoryAction('equip')).toBe(false); // P2 cannot preempt P2
    expect(pHarness.engine.playUpgradeSelect({ rarity: 'rare' })).toBe(true); // P3 preempts P2
    expect(pHarness.engine.playOverheat(true)).toBe(false); // P3 cannot preempt P3
    expect(pHarness.engine.playRunEnd('victory')).toBe(true); // P4 preempts P3
    expect(pHarness.engine.playBossSpawn()).toBe(false); // P4 cannot preempt P4
    expect(pHarness.engine.getTelemetry().activeVoices).toBe(1);
    pHarness.engine.dispose();
  });

  it('obeys all synthesis guards (headless, locked, muted, zero-volume, suspended, disposed), preserves RNG on rejection, and keeps consumeSimEvents silent for upgrade_offered & run_end', () => {
    // Headless engine never throws and returns false
    const headless = new ProceduralSoundEngine({ contextFactory: () => null, seed: 0x202608 });
    headless.unlock();
    expect(headless.playCardDeal()).toBe(false);
    expect(headless.playCardHover(1, 'rare')).toBe(false);
    expect(headless.playUpgradeSelect({ rarity: 'relic' })).toBe(false);
    expect(headless.playArmoryAction('equip')).toBe(false);
    expect(headless.playRunEnd('victory')).toBe(false);
    headless.dispose();

    // Locked -> suspended -> muted -> zero volume -> restored -> disposed
    const gatedCtx = new MockAudioContext(44100);
    const gatedEngine = new ProceduralSoundEngine({
      contextFactory: () => gatedCtx,
      seed: 0x202609,
    });
    const refHarness = createUnlockedHarness({ seed: 0x202609 });

    const invokeAll = (eng: ProceduralSoundEngine) => {
      expect(eng.playCardDeal({ highestRarity: 'relic' })).toBe(false);
      expect(eng.playCardHover(2, 'rare')).toBe(false);
      expect(eng.playUpgradeSelect({ rarity: 'relic', category: '潮汐' })).toBe(false);
      expect(eng.playArmoryAction('unlock_card')).toBe(false);
      expect(eng.playRunEnd('victory')).toBe(false);
    };

    // Pre-unlock
    invokeAll(gatedEngine);
    expect(gatedCtx.allVoiceNodes.length).toBe(0);

    // Unlock then mark init
    gatedEngine.unlock();
    gatedCtx.markGraphInitialized();

    // Suspended AudioContext
    gatedCtx.state = 'suspended';
    invokeAll(gatedEngine);
    expect(gatedCtx.allVoiceNodes.length).toBe(0);
    gatedCtx.state = 'running';

    // Muted
    gatedEngine.setMuted(true);
    invokeAll(gatedEngine);
    expect(gatedCtx.allVoiceNodes.length).toBe(0);
    gatedEngine.setMuted(false);

    // Zero masterVolume
    gatedEngine.setMasterVolume(0);
    invokeAll(gatedEngine);
    expect(gatedCtx.allVoiceNodes.length).toBe(0);
    gatedEngine.setMasterVolume(1);

    // Prove RNG state was NEVER touched by any rejected call
    expect(gatedEngine.playCardDeal({ highestRarity: 'relic' })).toBe(true);
    expect(refHarness.engine.playCardDeal({ highestRarity: 'relic' })).toBe(true);
    expect(gatedCtx.oscillators[0]!.frequency.ops[0]!.value).toBe(
      refHarness.ctx.oscillators[0]!.frequency.ops[0]!.value,
    );

    // consumeSimEvents MUST keep upgrade_offered and run_end silent
    const playedBefore = gatedEngine.getTelemetry().playedCount;
    gatedEngine.consumeSimEvents([
      {
        type: 'upgrade_offered',
        tick: 100,
        tide: 3,
        choices: [],
        draftKind: 'rule_card',
      },
      {
        type: 'run_end',
        tick: 101,
        outcome: 'victory',
        finalTide: 20,
        kills: 420,
        score: 9800,
      },
    ]);
    expect(gatedEngine.getTelemetry().playedCount).toBe(playedBefore);

    // Dispose disconnects all nodes and blocks all future calls
    gatedEngine.dispose();
    expect(gatedEngine.getTelemetry().activeVoices).toBe(0);
    for (const node of gatedCtx.allVoiceNodes) {
      expect(node.disconnectCount).toBeGreaterThanOrEqual(1);
    }
    invokeAll(gatedEngine);
    refHarness.engine.dispose();
  });

  it('maintains zero scratch leakage across interleaved M2 calls, zero-GC runtime spies, and strict static source hygiene', () => {
    const { ctx, engine } = createUnlockedHarness({ seed: 0x20260a });

    // 1. Interleaved scratch leakage check:
    // Relic upgrade select uses 4 tones + 3-point midHz lowpass filter on tone 1 + sustainSec on tones 1..3
    expect(engine.playUpgradeSelect({ rarity: 'relic', category: '潮汐' })).toBe(true);
    ctx.advanceTime(0.6);

    // Immediately follow with 0-arg legacy playUpgradeSelect (tone 0 only, NO filter, NO sustain)
    const legacyOscIdx = ctx.oscillators.length;
    const legacyFltIdx = ctx.filters.length;
    expect(engine.playUpgradeSelect()).toBe(true);
    expect(ctx.oscillators.length - legacyOscIdx).toBe(1);
    expect(ctx.filters.length - legacyFltIdx).toBe(0);
    expect(getConnectedFilter(ctx.oscillators[legacyOscIdx]!)).toBeNull();
    ctx.advanceTime(0.2);

    // Immediately follow with playArmoryAction('equip') (tone 0 has NO filter, tone 1 has 2-point bandpass)
    const equipOscIdx = ctx.oscillators.length;
    expect(engine.playArmoryAction('equip')).toBe(true);
    expect(getConnectedFilter(ctx.oscillators[equipOscIdx]!)).toBeNull();
    expect(getConnectedFilter(ctx.oscillators[equipOscIdx + 1]!)?.frequency.ops.length).toBe(2);
    ctx.advanceTime(0.3);

    // 2. Runtime zero-GC spy check across heavy UI/meta sequence
    const setIterSpy = vi.spyOn(Set.prototype, Symbol.iterator);
    const setValuesSpy = vi.spyOn(Set.prototype, 'values');
    const filterSpy = vi.spyOn(Array.prototype, 'filter');
    const mapSpy = vi.spyOn(Array.prototype, 'map');
    const sliceSpy = vi.spyOn(Array.prototype, 'slice');
    const sortSpy = vi.spyOn(Array.prototype, 'sort');

    const armoryLoop: readonly ArmoryAudioAction[] = [
      'open',
      'equip',
      'unlock_card',
      'unlock_bonus',
      'reject',
      'arm_restart',
      'showcase_open',
      'showcase_close',
      'close',
    ];
    for (let i = 0; i < 36; i += 1) {
      ctx.advanceTime(0.25);
      engine.playCardDeal({
        draftKind: i % 3 === 0 ? 'field_tuning' : 'rule_card',
        choiceCount: (i % 4) + 1,
        highestRarity: i % 5 === 0 ? 'relic' : i % 2 === 0 ? 'rare' : 'common',
      });
      engine.playCardHover(i % 4, i % 3 === 0 ? 'relic' : i % 2 === 0 ? 'rare' : 'common');
      engine.playUpgradeSelect(
        i % 4 === 0
          ? undefined
          : {
              draftKind: i % 5 === 0 ? 'field_tuning' : 'rule_card',
              rarity: i % 3 === 0 ? 'relic' : i % 2 === 0 ? 'rare' : 'common',
              category: i % 4 === 1 ? '炮体改造' : i % 4 === 2 ? '弹道附加' : '生存',
            },
      );
      engine.playArmoryAction(armoryLoop[i % armoryLoop.length]!);
      engine.playRunEnd(i % 2 === 0 ? 'victory' : 'defeat');
      expect(engine.getTelemetry().activeVoices).toBeLessThanOrEqual(MAX_VOICES);
    }

    expect(setIterSpy).not.toHaveBeenCalled();
    expect(setValuesSpy).not.toHaveBeenCalled();
    expect(filterSpy).not.toHaveBeenCalled();
    expect(mapSpy).not.toHaveBeenCalled();
    expect(sliceSpy).not.toHaveBeenCalled();
    expect(sortSpy).not.toHaveBeenCalled();

    assertVoiceHygiene(ctx, 0, 0, 0);
    ctx.triggerAllEnded();
    expect(engine.getTelemetry().activeVoices).toBe(0);
    for (const node of ctx.allVoiceNodes) {
      expect(node.disconnectCount).toBeGreaterThanOrEqual(1);
    }
    engine.dispose();

    // 3. Static zero-GC, placement & naming hygiene checks across src/audio/
    const soundEngineSrc = readFileSync(resolve(process.cwd(), 'src/audio/soundEngine.ts'), 'utf8');
    const typesSrc = readFileSync(resolve(process.cwd(), 'src/audio/types.ts'), 'utf8');
    const indexSrc = readFileSync(resolve(process.cwd(), 'src/audio/index.ts'), 'utf8');

    const m2Methods = [
      'playUpgradeSelect(',
      'playCardDeal(',
      'playCardHover(',
      'playArmoryAction(',
      'playRunEnd(',
    ] as const;

    for (const sig of m2Methods) {
      const body = extractMethodBody(soundEngineSrc, sig);
      expect(body, `${sig} must render via this.renderVoice`).toContain('this.renderVoice(');
      expect(body, `${sig} zero inline tones[]`).not.toMatch(/this\.renderVoice\s*\(\s*\[/);
      expect(body, `${sig} zero inline noises[]`).not.toMatch(/this\.renderVoice\s*\([^)]*,\s*\[/);
      expect(body, `${sig} zero inline filter object`).not.toMatch(/\bfilter\s*:\s*\{/);
      expect(body, `${sig} zero container allocations`).not.toMatch(
        /new\s+(?:Float32Array|Map|Set|Array)\b/,
      );
      const canSynthIdx = body.indexOf('if (!this.canSynthesize())');
      const slotIdx = body.indexOf('this.prepareVoiceSlot(');
      const pitchIdx = body.indexOf('this.nextPitchFactor(');
      expect(canSynthIdx, `${sig} canSynthesize`).toBeGreaterThan(-1);
      expect(slotIdx, `${sig} prepareVoiceSlot after canSynthesize`).toBeGreaterThan(canSynthIdx);
      expect(pitchIdx, `${sig} nextPitchFactor after prepareVoiceSlot`).toBeGreaterThan(slotIdx);
    }

    // Placement check: immediately after playUpgradeSelect and before playThrottleChange
    const upgIdx = soundEngineSrc.indexOf('\n  playUpgradeSelect(');
    const dealIdx = soundEngineSrc.indexOf('\n  playCardDeal(');
    const hoverIdx = soundEngineSrc.indexOf('\n  playCardHover(');
    const armoryIdx = soundEngineSrc.indexOf('\n  playArmoryAction(');
    const runEndIdx = soundEngineSrc.indexOf('\n  playRunEnd(');
    const throttleIdx = soundEngineSrc.indexOf('\n  playThrottleChange(');
    expect(upgIdx).toBeGreaterThan(-1);
    expect(dealIdx).toBeGreaterThan(upgIdx);
    expect(hoverIdx).toBeGreaterThan(dealIdx);
    expect(armoryIdx).toBeGreaterThan(hoverIdx);
    expect(runEndIdx).toBeGreaterThan(armoryIdx);
    expect(throttleIdx).toBeGreaterThan(runEndIdx);

    // Naming & hygiene redlines across src/audio/
    expect(soundEngineSrc).not.toMatch(/\bany\b/);
    const forbiddenStandaloneOrZombie =
      /(?:^|[^a-z])waves?(?:[^a-z]|$)|\bzombies?\b|僵尸|丧尸/i;
    const forbiddenCamelWave =
      /\b[wW]aves?(?!Shaper)[A-Z0-9_]|[a-z](?<!Periodic)Waves?(?!Shaper)(?![a-z])/;
    // Self-check tightened regexes: catch standalone + camelCase while exempting WaveShaper / PeriodicWave
    expect(forbiddenCamelWave.test('shockWave')).toBe(true);
    expect(forbiddenCamelWave.test('waveCount')).toBe(true);
    expect(forbiddenCamelWave.test('WaveShaperNode')).toBe(false);
    expect(forbiddenCamelWave.test('PeriodicWave')).toBe(false);
    for (const [name, src] of [
      ['soundEngine.ts', soundEngineSrc],
      ['types.ts', typesSrc],
      ['index.ts', indexSrc],
    ] as const) {
      expect(src, `${name} forbidden directives/random/log`).not.toMatch(
        /@ts-ignore|eslint-disable|console\.log|Math\.random/,
      );
      expect(src, `${name} forbidden standalone wave/zombie terms`).not.toMatch(
        forbiddenStandaloneOrZombie,
      );
      expect(src, `${name} forbidden camelCase Wave terms`).not.toMatch(forbiddenCamelWave);
    }
  });

  it('produces bit-identical deterministic synthesis across equal-seed engines and stays WebAudio-safe across 22.05kHz/44.1kHz/48kHz sample rates', () => {
    const runSequence = (seed: number, sampleRate: number) => {
      const { ctx, engine } = createUnlockedHarness({ seed, sampleRate });
      expect(engine.playCardDeal({ draftKind: 'rule_card', choiceCount: 4, highestRarity: 'relic' })).toBe(true);
      ctx.advanceTime(0.2);
      expect(engine.playCardHover(3, 'relic')).toBe(true);
      ctx.advanceTime(0.1);
      expect(engine.playUpgradeSelect({ rarity: 'relic', category: '生存' })).toBe(true);
      ctx.advanceTime(0.2);
      expect(engine.playArmoryAction('unlock_card')).toBe(true);
      ctx.advanceTime(0.2);
      expect(engine.playRunEnd('victory')).toBe(true);
      ctx.advanceTime(0.3);
      expect(engine.playRunEnd('defeat')).toBe(true);
      assertVoiceHygiene(ctx, 0, 0, 0);
      const snapshot = {
        oscFreqs: ctx.oscillators.map((o) => o.frequency.ops.map((op) => op.value)),
        filterFreqs: ctx.filters.map((f) => f.frequency.ops.map((op) => op.value)),
        gainPeaks: ctx.voiceGains().map((g) => g.gain.ops[1]?.value ?? 0),
        noiseOffsets: ctx.bufferSources.map((b) => b.startedOffset),
      };
      ctx.triggerAllEnded();
      expect(engine.getTelemetry().activeVoices).toBe(0);
      engine.dispose();
      return snapshot;
    };

    const runA = runSequence(0x2026d1, 44100);
    const runB = runSequence(0x2026d1, 44100);
    const runDifferentSeed = runSequence(0x2026d2, 44100);

    expect(runA).toEqual(runB);
    expect(runA.oscFreqs).not.toEqual(runDifferentSeed.oscFreqs);

    // Multi-sample-rate safety (22050 Hz, 44100 Hz, 48000 Hz)
    for (const sr of [22050, 44100, 48000]) {
      const snap = runSequence(0x2026d3, sr);
      expect(snap.oscFreqs.length).toBeGreaterThan(12);
    }
  });

  it('[Red-Team R1 | P1-1] guards playUpgradeSelect against null & primitive opts without throwing, mutating RNG, or leaking preemptCandidate, and preserves legacy P2 priority', () => {
    const seed = 0x2026e1;
    const legacyRef = captureIsolated((e) => e.playUpgradeSelect(), seed);

    for (const malformed of [null, 'relic', 123, true] as const) {
      // 1. Exact 0-arg fallback behavior on isolated harness
      const cap = captureIsolated(
        (e) => e.playUpgradeSelect(malformed as unknown as PlayUpgradeSelectOptions),
        seed,
      );
      expect(cap, `playUpgradeSelect(${String(malformed)}) matches legacy 0-arg`).toEqual(legacyRef);

      // 2. Under maxVoices = 1 with active P1 voice (populates preemptCandidate), must not throw, must clear preemptCandidate, and must NOT mutate RNG
      const h = createUnlockedHarness({ maxVoices: 1, seed });
      const rngRef = createUnlockedHarness({ maxVoices: 1, seed });
      expect(h.engine.playFire('ashrain', 0.2)).toBe(true); // P1
      expect(rngRef.engine.playFire('ashrain', 0.2)).toBe(true); // P1

      let played = false;
      expect(() => {
        played = h.engine.playUpgradeSelect(malformed as unknown as PlayUpgradeSelectOptions);
      }).not.toThrow();
      expect(played).toBe(true);
      expect(h.engine.getTelemetry().activeVoices).toBe(1);

      const internal = h.engine as unknown as {
        preparedSlotScratch: { preemptCandidate: unknown };
      };
      expect(internal.preparedSlotScratch.preemptCandidate).toBeNull();

      // Verify RNG state was never mutated by malformed/legacy playUpgradeSelect
      expect(rngRef.engine.playUpgradeSelect()).toBe(true);
      h.ctx.triggerAllEnded();
      rngRef.ctx.triggerAllEnded();
      h.ctx.advanceTime(0.2);
      rngRef.ctx.advanceTime(0.2);
      const hOscStart = h.ctx.oscillators.length;
      const rOscStart = rngRef.ctx.oscillators.length;
      expect(h.engine.playCardDeal({ highestRarity: 'common' })).toBe(true);
      expect(rngRef.engine.playCardDeal({ highestRarity: 'common' })).toBe(true);
      expect(h.ctx.oscillators[hOscStart]!.frequency.ops[0]!.value).toBe(
        rngRef.ctx.oscillators[rOscStart]!.frequency.ops[0]!.value,
      );
      h.engine.dispose();
      rngRef.engine.dispose();
    }

    // 3. Legacy 0-arg / null priority parity (P2 cannot preempt active P2; structured M2 opts is P3 and preempts P2)
    const p2Harness = createUnlockedHarness({ maxVoices: 1, seed });
    expect(p2Harness.engine.playCardDeal()).toBe(true); // P2
    expect(p2Harness.engine.playUpgradeSelect()).toBe(false); // Legacy P2 cannot preempt P2
    expect(p2Harness.engine.playUpgradeSelect(null as unknown as PlayUpgradeSelectOptions)).toBe(
      false,
    );
    const p2Internal = p2Harness.engine as unknown as {
      preparedSlotScratch: { preemptCandidate: unknown };
    };
    expect(p2Internal.preparedSlotScratch.preemptCandidate).toBeNull();
    expect(p2Harness.engine.playUpgradeSelect({ rarity: 'common' })).toBe(true); // M2 structured P3 preempts P2
    expect(p2Harness.engine.getTelemetry().activeVoices).toBe(1);
    p2Harness.engine.dispose();
  });

  it('[Red-Team R1 | P1-2] prevents playRunEnd(victory) from overlapping active playBossClimaxDeath while allowing defeat, non-climax boss death, and post-climax victory', () => {
    const seed = 0x2026e2;

    // 1. Under normal headroom (maxVoices = 16): active playBossClimaxDeath blocks playRunEnd('victory')
    //    with 0 nodes created, no preemption, no RNG mutation, and no 'run_end' throttle poisoning
    const h = createUnlockedHarness({ maxVoices: 16, seed });
    const ref = createUnlockedHarness({ maxVoices: 16, seed });

    expect(h.engine.playBossClimaxDeath()).toBe(true);
    expect(ref.engine.playBossClimaxDeath()).toBe(true);
    const climaxOsc0 = h.ctx.oscillators[0]!;
    expect(climaxOsc0.stopCalls).toBe(1);

    const nodesAfterClimax = h.ctx.allVoiceNodes.length;
    const playedAfterClimax = h.engine.getTelemetry().playedCount;

    // Blocked at +0ms, +500ms, and +1200ms while climax is still sounding
    for (const stepSec of [0, 0.5, 0.7]) {
      if (stepSec > 0) {
        h.ctx.advanceTime(stepSec);
        ref.ctx.advanceTime(stepSec);
      }
      expect(h.engine.playRunEnd('victory')).toBe(false);
      expect(h.ctx.allVoiceNodes.length).toBe(nodesAfterClimax);
      expect(h.engine.getTelemetry().playedCount).toBe(playedAfterClimax);
      expect(h.engine.getTelemetry().activeVoices).toBe(1);
      expect(climaxOsc0.stopCalls).toBe(1);
    }

    // As soon as climax finishes via onended (even 0ms after the blocked victory call!),
    // playRunEnd('victory') succeeds immediately (no throttle poisoning) with identical RNG to reference!
    h.ctx.triggerAllEnded();
    ref.ctx.triggerAllEnded();
    expect(h.engine.getTelemetry().activeVoices).toBe(0);
    const victoryOscStart = h.ctx.oscillators.length;
    const refOscStart = ref.ctx.oscillators.length;
    expect(h.engine.playRunEnd('victory')).toBe(true);
    expect(ref.engine.playRunEnd('victory')).toBe(true);
    expect(h.ctx.oscillators[victoryOscStart]!.frequency.ops[0]!.value).toBe(
      ref.ctx.oscillators[refOscStart]!.frequency.ops[0]!.value,
    );
    h.engine.dispose();
    ref.engine.dispose();

    // 2. Under voice saturation (maxVoices = 1) + natural time expiry past 1.36s climax tail without onended
    const sat = createUnlockedHarness({ maxVoices: 1, seed });
    expect(sat.engine.playKill(true, '终烬执潮者')).toBe(true); // routes to playBossClimaxDeath
    const satNodes = sat.ctx.allVoiceNodes.length;
    const satOsc0 = sat.ctx.oscillators[0]!;
    expect(sat.engine.playRunEnd('victory')).toBe(false);
    expect(sat.ctx.allVoiceNodes.length).toBe(satNodes);
    expect(satOsc0.stopCalls).toBe(1);
    expect(sat.engine.getTelemetry().activeVoices).toBe(1);
    const satInternal = sat.engine as unknown as {
      preparedSlotScratch: { preemptCandidate: unknown };
    };
    expect(satInternal.preparedSlotScratch.preemptCandidate).toBeNull();

    // Advance past climax expiry (1.36s + 5ms stop pad + 20ms margin = 1.385s -> advance 1.40s)
    sat.ctx.advanceTime(1.4);
    expect(sat.engine.playRunEnd('victory')).toBe(true);
    expect(sat.engine.getTelemetry().activeVoices).toBe(1);
    sat.engine.dispose();

    // 3. Clock rollback releases active climax handle cleanly so victory can play
    const rb = createUnlockedHarness({ maxVoices: 4, seed });
    rb.ctx.currentTime = 40.0;
    expect(rb.engine.playBossClimaxDeath()).toBe(true);
    expect(rb.engine.playRunEnd('victory')).toBe(false);
    rb.ctx.currentTime = 1.0; // clock jumps backwards
    expect(rb.engine.playRunEnd('victory')).toBe(true);
    rb.engine.dispose();

    // 4. Allowed coexistences:
    //    (a) playRunEnd('defeat') still plays even while playBossClimaxDeath is active
    const defeatH = createUnlockedHarness({ maxVoices: 4, seed });
    expect(defeatH.engine.playBossClimaxDeath()).toBe(true);
    expect(defeatH.engine.playRunEnd('defeat')).toBe(true);
    expect(defeatH.engine.getTelemetry().activeVoices).toBe(2);
    defeatH.engine.dispose();

    //    (b) playRunEnd('victory') still plays alongside non-climax playBossDeathExplosion
    const stdBossH = createUnlockedHarness({ maxVoices: 4, seed });
    expect(stdBossH.engine.playBossDeathExplosion('tidebringer-ironspine')).toBe(true);
    expect(stdBossH.engine.playRunEnd('victory')).toBe(true);
    expect(stdBossH.engine.getTelemetry().activeVoices).toBe(2);
    stdBossH.engine.dispose();

    //    (c) If non-climax playBossDeathExplosion preempts an active climax, victory is unblocked
    const preemptH = createUnlockedHarness({ maxVoices: 4, seed });
    expect(preemptH.engine.playBossClimaxDeath()).toBe(true);
    expect(preemptH.engine.playRunEnd('victory')).toBe(false);
    preemptH.ctx.advanceTime(0.2); // past 180ms BOSS_DEATH_THROTTLE_MS
    expect(preemptH.engine.playBossDeathExplosion('tidebringer-ironspine')).toBe(true);
    expect(preemptH.engine.playRunEnd('victory')).toBe(true);
    preemptH.engine.dispose();
  });

  it('[Red-Team R1 | P2-2] handles malformed inputs, prototype keys, and partial multi-source start/stop rollback across all M2 methods', () => {
    const seed = 0x2026e3;

    // 1. playCardDeal malformed / non-object / invalid enum / fractional choiceCount boundaries
    const dealCommon1 = captureIsolated((e) => e.playCardDeal({ choiceCount: 1 }), seed);
    const dealCommon3 = captureIsolated((e) => e.playCardDeal({ choiceCount: 3 }), seed);
    const dealCommon4 = captureIsolated((e) => e.playCardDeal({ choiceCount: 4 }), seed);

    expect(
      captureIsolated((e) => e.playCardDeal(null as unknown as PlayCardDealOptions), seed),
    ).toEqual(dealCommon3);
    expect(
      captureIsolated((e) => e.playCardDeal('relic' as unknown as PlayCardDealOptions), seed),
    ).toEqual(dealCommon3);
    expect(
      captureIsolated((e) => e.playCardDeal(123 as unknown as PlayCardDealOptions), seed),
    ).toEqual(dealCommon3);
    expect(
      captureIsolated(
        (e) =>
          e.playCardDeal({
            draftKind: 'bogus_draft' as unknown as PlayCardDealOptions['draftKind'],
            highestRarity: 'mythic' as unknown as CardAudioRarity,
            choiceCount: 2.6,
          }),
        seed,
      ),
    ).toEqual(dealCommon3);
    expect(captureIsolated((e) => e.playCardDeal({ choiceCount: 1.4 }), seed)).toEqual(dealCommon1);
    expect(captureIsolated((e) => e.playCardDeal({ choiceCount: 3.7 }), seed)).toEqual(dealCommon4);
    expect(
      captureIsolated(
        (e) => e.playCardDeal({ choiceCount: '2' as unknown as number }),
        seed,
      ),
    ).toEqual(dealCommon3);

    // 2. playCardHover fractional / non-number index & invalid rarity
    const h0 = captureIsolated((e) => e.playCardHover(0, 'common'), seed);
    const h1 = captureIsolated((e) => e.playCardHover(1, 'common'), seed);
    const h2 = captureIsolated((e) => e.playCardHover(2, 'common'), seed);

    expect(captureIsolated((e) => e.playCardHover(0.9), seed)).toEqual(h0);
    expect(captureIsolated((e) => e.playCardHover(1.7), seed)).toEqual(h1);
    expect(captureIsolated((e) => e.playCardHover(2.9), seed)).toEqual(h2);
    expect(
      captureIsolated((e) => e.playCardHover('2' as unknown as number), seed),
    ).toEqual(h0);
    expect(
      captureIsolated((e) => e.playCardHover(null as unknown as number), seed),
    ).toEqual(h0);
    expect(
      captureIsolated(
        (e) => e.playCardHover(1, 'mythic' as unknown as CardAudioRarity),
        seed,
      ),
    ).toEqual(h1);

    // 3. Prototype keys ('toString', '__proto__', 'constructor') on playArmoryAction, playRunEnd, playUpgradeSelect, playCardDeal, playCardHover
    const protoKeys = ['toString', '__proto__', 'constructor'] as const;
    const protoH = createUnlockedHarness({ seed });
    const cleanRef = createUnlockedHarness({ seed });
    for (const key of protoKeys) {
      expect(protoH.engine.playArmoryAction(key as unknown as ArmoryAudioAction)).toBe(false);
      expect(protoH.engine.playRunEnd(key as unknown as RunEndAudioOutcome)).toBe(false);
    }
    expect(protoH.ctx.allVoiceNodes.length).toBe(0);
    expect(protoH.engine.getTelemetry().playedCount).toBe(0);
    expect(protoH.engine.getTelemetry().throttledCount).toBe(0);
    // Prove RNG untouched by prototype-key rejections
    expect(protoH.engine.playArmoryAction('equip')).toBe(true);
    expect(cleanRef.engine.playArmoryAction('equip')).toBe(true);
    expect(protoH.ctx.oscillators[0]!.frequency.ops[0]!.value).toBe(
      cleanRef.ctx.oscillators[0]!.frequency.ops[0]!.value,
    );
    protoH.engine.dispose();
    cleanRef.engine.dispose();

    const upgCommon = captureIsolated(
      (e) => e.playUpgradeSelect({ draftKind: 'rule_card', rarity: 'common' }),
      seed,
    );
    for (const key of protoKeys) {
      expect(
        captureIsolated(
          (e) =>
            e.playUpgradeSelect({
              draftKind: key as unknown as PlayUpgradeSelectOptions['draftKind'],
              rarity: key as unknown as CardAudioRarity,
              category: key as unknown as CardAudioCategory,
            }),
          seed,
        ),
      ).toEqual(upgCommon);
      expect(
        captureIsolated(
          (e) =>
            e.playCardDeal({
              draftKind: key as unknown as PlayCardDealOptions['draftKind'],
              highestRarity: key as unknown as CardAudioRarity,
            }),
          seed,
        ),
      ).toEqual(dealCommon3);
      expect(
        captureIsolated(
          (e) => e.playCardHover(1, key as unknown as CardAudioRarity),
          seed,
        ),
      ).toEqual(h1);
    }

    // 4. Partial source.start() / source.stop() failure rollback on multi-source M2 voices
    //    playRunEnd('victory') schedules 5 sources (4 oscillators + 1 white noise bufferSource).
    const rollbackCases: ReadonlyArray<{ readonly failIndex: number; readonly phase: 'start' | 'stop' }> = [
      { failIndex: 0, phase: 'start' },
      { failIndex: 2, phase: 'start' },
      { failIndex: 4, phase: 'start' },
      { failIndex: 2, phase: 'stop' },
    ];
    for (const tc of rollbackCases) {
      const h = createUnlockedHarness({ maxVoices: 4, seed });
      const createdSources: Array<MockOscillatorNode | MockAudioBufferSourceNode> = [];
      h.ctx.onOscCreated = (osc) => {
        const idx = createdSources.length;
        createdSources.push(osc);
        if (idx === tc.failIndex) {
          if (tc.phase === 'start') osc.throwOnStart = true;
          else osc.throwOnStop = true;
        }
      };
      h.ctx.onBufCreated = (buf) => {
        const idx = createdSources.length;
        createdSources.push(buf);
        if (idx === tc.failIndex) {
          if (tc.phase === 'start') buf.throwOnStart = true;
          else buf.throwOnStop = true;
        }
      };

      const nodesBefore = h.ctx.allVoiceNodes.length;
      expect(h.engine.playRunEnd('victory'), `${tc.phase}@${tc.failIndex}`).toBe(false);
      expect(createdSources.length).toBe(5);

      const expectedStartedCount = tc.phase === 'start' ? tc.failIndex : tc.failIndex + 1;
      for (let i = 0; i < createdSources.length; i += 1) {
        const src = createdSources[i]!;
        if (i < expectedStartedCount) {
          expect(src.stopCalls, `${tc.phase}@${tc.failIndex} started src[${i}]`).toBeGreaterThanOrEqual(2);
        } else {
          expect(src.stopCalls, `${tc.phase}@${tc.failIndex} unstarted src[${i}]`).toBe(0);
        }
        expect(src.disconnectCount, `${tc.phase}@${tc.failIndex} src[${i}]`).toBeGreaterThanOrEqual(1);
      }
      for (let i = nodesBefore; i < h.ctx.allVoiceNodes.length; i += 1) {
        expect(h.ctx.allVoiceNodes[i]!.disconnectCount).toBeGreaterThanOrEqual(1);
      }
      expect(h.engine.getTelemetry().activeVoices).toBe(0);
      expect(h.engine.getTelemetry().playedCount).toBe(0);
      const internal = h.engine as unknown as {
        preparedSlotScratch: { preemptCandidate: unknown };
      };
      expect(internal.preparedSlotScratch.preemptCandidate).toBeNull();

      // Throttle key must not be poisoned: immediate retry succeeds
      h.ctx.onOscCreated = undefined;
      h.ctx.onBufCreated = undefined;
      expect(h.engine.playRunEnd('victory')).toBe(true);
      expect(h.engine.getTelemetry().activeVoices).toBe(1);
      h.engine.dispose();
    }

    // 5. Partial start() rollback when singleVoice preemption is pending (playUpgradeSelect relic -> rare)
    //    Prior active relic voice must NOT be killed, failed rare nodes disconnected, preemptCandidate cleared
    const preH = createUnlockedHarness({ maxVoices: 4, seed });
    expect(preH.engine.playUpgradeSelect({ rarity: 'relic' })).toBe(true);
    const relicOsc0 = preH.ctx.oscillators[0]!;
    const nodesAfterRelic = preH.ctx.allVoiceNodes.length;
    let rareSrcIdx = 0;
    preH.ctx.onOscCreated = (osc) => {
      if (rareSrcIdx === 2) {
        osc.throwOnStart = true;
      }
      rareSrcIdx += 1;
    };
    expect(preH.engine.playUpgradeSelect({ rarity: 'rare' })).toBe(false);
    expect(preH.engine.getTelemetry().activeVoices).toBe(1);
    expect(relicOsc0.stopCalls).toBe(1); // prior relic voice stayed alive!
    for (let i = nodesAfterRelic; i < preH.ctx.allVoiceNodes.length; i += 1) {
      expect(preH.ctx.allVoiceNodes[i]!.disconnectCount).toBeGreaterThanOrEqual(1);
    }
    const preInternal = preH.engine as unknown as {
      preparedSlotScratch: { preemptCandidate: unknown };
    };
    expect(preInternal.preparedSlotScratch.preemptCandidate).toBeNull();
    preH.engine.dispose();
  });

  it('[Ruthless Audit #6 | P2] remains Nyquist-safe and strictly valid across extreme sample rates (8000, 96000, 192000 Hz) for all M2 cues', () => {
    const sampleRates = [8000, 96000, 192000] as const;
    const cues: ReadonlyArray<{
      readonly name: string;
      readonly run: (engine: ProceduralSoundEngine) => boolean;
    }> = [
      {
        name: 'playCardDeal(rule_card, relic)',
        run: (e) => e.playCardDeal({ draftKind: 'rule_card', choiceCount: 4, highestRarity: 'relic' }),
      },
      {
        name: 'playCardDeal(field_tuning, rare)',
        run: (e) => e.playCardDeal({ draftKind: 'field_tuning', choiceCount: 3, highestRarity: 'rare' }),
      },
      {
        name: 'playCardHover(relic)',
        run: (e) => e.playCardHover(2, 'relic'),
      },
      {
        name: 'playUpgradeSelect(relic, 炮体改造)',
        run: (e) => e.playUpgradeSelect({ draftKind: 'rule_card', rarity: 'relic', category: '炮体改造' }),
      },
      {
        name: 'playUpgradeSelect(field_tuning, 野战整备)',
        run: (e) => e.playUpgradeSelect({ draftKind: 'field_tuning', rarity: 'rare', category: '野战整备' }),
      },
      {
        name: 'playArmoryAction(unlock_card)',
        run: (e) => e.playArmoryAction('unlock_card'),
      },
      {
        name: 'playArmoryAction(unlock_bonus)',
        run: (e) => e.playArmoryAction('unlock_bonus'),
      },
      {
        name: 'playArmoryAction(reject)',
        run: (e) => e.playArmoryAction('reject'),
      },
      {
        name: 'playArmoryAction(arm_restart)',
        run: (e) => e.playArmoryAction('arm_restart'),
      },
      {
        name: 'playRunEnd(victory)',
        run: (e) => e.playRunEnd('victory'),
      },
      {
        name: 'playRunEnd(defeat)',
        run: (e) => e.playRunEnd('defeat'),
      },
    ];

    for (const sampleRate of sampleRates) {
      const nyquistCeiling = sampleRate * 0.45 + 1e-6;
      for (const cue of cues) {
        const { ctx, engine } = createUnlockedHarness({ sampleRate, seed: 0x2026f01 });
        const baseTimeSec = ctx.currentTime;
        expect(cue.run(engine), `${cue.name} @ ${sampleRate}Hz`).toBe(true);
        assertVoiceHygiene(ctx, 0, 0, 0, baseTimeSec);

        for (const osc of ctx.oscillators) {
          for (const op of osc.frequency.ops) {
            expect(op.value, `${cue.name}@${sampleRate}Hz osc freq <= nyquist`).toBeLessThanOrEqual(
              nyquistCeiling,
            );
          }
        }
        for (const flt of ctx.filters) {
          for (const op of flt.frequency.ops) {
            expect(op.value, `${cue.name}@${sampleRate}Hz filter freq <= nyquist`).toBeLessThanOrEqual(
              nyquistCeiling,
            );
          }
        }

        ctx.triggerAllEnded();
        expect(engine.getTelemetry().activeVoices).toBe(0);
        for (const node of ctx.allVoiceNodes) {
          expect(node.disconnectCount).toBeGreaterThanOrEqual(1);
        }
        engine.dispose();
      }
    }
  });
});
