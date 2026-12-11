import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BULWARK_SLAM_THROTTLE_MS,
  FUEL_AIR_BLAST_THROTTLE_MS,
  MAX_VOICES,
  PAIN_SHACKLE_LINK_THROTTLE_MS,
  ProceduralSoundEngine,
  QUENCH_CONE_THROTTLE_MS,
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
import type {
  BulwarkSlamEvent,
  FuelAirBlastEvent,
  QuenchConeEvent,
  SimEvent,
} from '../src/sim/types.ts';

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
    seed: options.seed ?? 0x36a01,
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
  if (!first || !last) {
    return 0;
  }
  return last.time - first.time;
}

function getBufferColor(src: MockAudioBufferSourceNode): 'white' | 'pink' | null {
  return src.buffer instanceof MockAudioBuffer ? src.buffer.kind : null;
}

function getConnectedGainForSource(src: MockAudioNode): MockGainNode | null {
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

function getConnectedFilterForSource(src: MockAudioNode): MockBiquadFilterNode | null {
  const first = src.connections[0];
  return first instanceof MockBiquadFilterNode ? first : null;
}

function assertVoiceHygiene(
  oscs: readonly MockOscillatorNode[],
  flts: readonly MockBiquadFilterNode[],
  gains: readonly MockGainNode[],
  baseTimeSec?: number,
): void {
  expect(gains.length).toBeGreaterThan(0);

  for (const osc of oscs) {
    expect(osc.frequency.ops.length).toBeGreaterThan(0);
    if (baseTimeSec !== undefined) {
      expect(osc.startedAt).not.toBeNull();
      expect(osc.startedAt!).toBeGreaterThanOrEqual(baseTimeSec - 1e-9);
    }
    for (let i = 0; i < osc.frequency.ops.length; i += 1) {
      const op = osc.frequency.ops[i]!;
      expect(Number.isFinite(op.value)).toBe(true);
      expect(op.value).toBeGreaterThanOrEqual(20);
      expect(op.value).toBeLessThanOrEqual(12000);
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
      expect(op.value).toBeLessThanOrEqual(12000);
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

function buildAll3Batch2AEvents(): readonly [
  QuenchConeEvent,
  FuelAirBlastEvent,
  BulwarkSlamEvent,
] {
  return [
    {
      type: 'quench_cone',
      tick: 21,
      x: 270,
      y: 780,
      angle: -Math.PI / 2,
      rangePx: 260,
      halfAngleRad: 0.42,
      ventedHeat: 38,
      hitCount: 5,
    },
    {
      type: 'fuel_air_blast',
      tick: 22,
      x: 295,
      y: 410,
      radiusPx: 145,
      damage: 96,
    },
    {
      type: 'bulwark_slam',
      tick: 23,
      x: 270,
      y: 740,
      radiusPx: 165,
      damage: 78,
      hitCount: 6,
    },
  ];
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('R36-A Batch 2A Card Procedural Audio Engine', () => {
  it('exports all 4 exact Batch 2A throttle constants', () => {
    expect(QUENCH_CONE_THROTTLE_MS).toBe(120);
    expect(FUEL_AIR_BLAST_THROTTLE_MS).toBe(95);
    expect(BULWARK_SLAM_THROTTLE_MS).toBe(130);
    expect(PAIN_SHACKLE_LINK_THROTTLE_MS).toBe(85);
  });

  it('synthesizes playQuenchCone(ventedHeat?) with cryo-vent hiss (190-240ms), crystalline dual shimmer, valve-pop, clamped heat scaling (5..60, default 25), and non-finite safety', () => {
    const measureQuench = (ventedHeat?: number) => {
      const { ctx, engine } = createUnlockedHarness({ seed: 0x3601 });
      const baseT = ctx.currentTime;
      expect(engine.playQuenchCone(ventedHeat)).toBe(true);
      const gains = ctx.voiceGains();
      assertVoiceHygiene(ctx.oscillators, ctx.filters, gains, baseT);

      // Valve-pop + dual crystalline frost-shatter shimmer oscillators + white cryo hiss
      expect(ctx.oscillators.length).toBe(3);
      expect(ctx.bufferSources.length).toBe(1);

      const noiseSrc = ctx.bufferSources[0]!;
      expect(getBufferColor(noiseSrc)).toBe('white');
      const noiseFlt = getConnectedFilterForSource(noiseSrc)!;
      expect(noiseFlt).not.toBeNull();
      expect(['highpass', 'bandpass']).toContain(noiseFlt.type);
      const noiseStartHz = noiseFlt.frequency.ops[0]!.value;
      const noiseEndHz = noiseFlt.frequency.ops[noiseFlt.frequency.ops.length - 1]!.value;
      expect(noiseStartHz).toBeGreaterThan(noiseEndHz * 2.5);

      const noiseGain = getConnectedGainForSource(noiseSrc)!;
      const noiseDurSec = getGainDurationSec(noiseGain);
      expect(noiseDurSec).toBeGreaterThanOrEqual(0.185);
      expect(noiseDurSec).toBeLessThanOrEqual(0.245);

      // Valve-pop (descending low), crystalline harmonic 1 (ascending), crystalline harmonic 2 (descending high)
      const oscSweeps = ctx.oscillators.map((o) => ({
        type: o.type,
        startHz: o.frequency.ops[0]!.value,
        endHz: o.frequency.ops[o.frequency.ops.length - 1]!.value,
      }));
      expect(oscSweeps.some((s) => s.startHz < 500 && s.endHz < s.startHz)).toBe(true);
      expect(oscSweeps.some((s) => s.startHz > 1500 && s.endHz > s.startHz)).toBe(true);
      expect(oscSweeps.some((s) => s.startHz > 2400 && s.endHz < s.startHz)).toBe(true);

      const sumPeak = gains.reduce((acc, g) => acc + getGainPeak(g), 0);
      const maxDur = Math.max(...gains.map(getGainDurationSec));
      expect(sumPeak).toBeLessThan(0.5);

      ctx.triggerAllEnded();
      expect(engine.getTelemetry().activeVoices).toBe(0);
      for (const node of ctx.allVoiceNodes) {
        expect(node.disconnectCount).toBeGreaterThanOrEqual(1);
      }
      engine.dispose();
      return { sumPeak, maxDur, noiseDurSec };
    };

    const qMin = measureQuench(5);
    const qDef = measureQuench(undefined);
    const q25 = measureQuench(25);
    const qMax = measureQuench(60);
    const qUnder = measureQuench(-12);
    const qZero = measureQuench(0);
    const qOver = measureQuench(400);

    expect(qDef.sumPeak).toBeCloseTo(q25.sumPeak, 6);
    expect(qDef.maxDur).toBeCloseTo(q25.maxDur, 6);
    expect(qMin.sumPeak).toBeLessThan(q25.sumPeak);
    expect(q25.sumPeak).toBeLessThan(qMax.sumPeak);
    expect(qMin.maxDur).toBeLessThan(q25.maxDur);
    expect(q25.maxDur).toBeLessThan(qMax.maxDur);
    expect(qUnder.sumPeak).toBeCloseTo(qMin.sumPeak, 6);
    expect(qZero.sumPeak).toBeCloseTo(qMin.sumPeak, 6);
    expect(qOver.sumPeak).toBeCloseTo(qMax.sumPeak, 6);

    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const res = measureQuench(bad);
      expect(res.sumPeak).toBeCloseTo(q25.sumPeak, 6);
      expect(res.maxDur).toBeCloseTo(q25.maxDur, 6);
    }
  });

  it('synthesizes playFuelAirBlast(radiusPx?) with two-stage vacuum whoosh (+0ms) -> +26ms thermobaric sub-boom, per-layer <= 0.23, total < 0.50, clamped scaling (60..190, default 115)', () => {
    const measureFuelAir = (radiusPx?: number) => {
      const { ctx, engine } = createUnlockedHarness({ seed: 0x3610 });
      const baseT = ctx.currentTime;
      expect(engine.playFuelAirBlast(radiusPx)).toBe(true);
      const gains = ctx.voiceGains();
      assertVoiceHygiene(ctx.oscillators, ctx.filters, gains, baseT);

      // 2 oscillators (triangle sub-boom + sawtooth lowpass) + 2 pink noise sources (inhale whoosh + boom)
      expect(ctx.oscillators.length).toBe(2);
      expect(ctx.bufferSources.length).toBe(2);

      const whooshSrc = ctx.bufferSources[0]!;
      const boomNoiseSrc = ctx.bufferSources[1]!;
      expect(getBufferColor(whooshSrc)).toBe('pink');
      expect(getBufferColor(boomNoiseSrc)).toBe('pink');

      // Stage 1: +0ms ascending pink-noise whoosh (~32ms)
      expect(whooshSrc.startedAt! - baseT).toBeCloseTo(0, 5);
      const whooshFlt = getConnectedFilterForSource(whooshSrc)!;
      const whooshStartHz = whooshFlt.frequency.ops[0]!.value;
      const whooshEndHz = whooshFlt.frequency.ops[whooshFlt.frequency.ops.length - 1]!.value;
      expect(whooshEndHz).toBeGreaterThan(whooshStartHz * 2.5);
      const whooshDur = getGainDurationSec(getConnectedGainForSource(whooshSrc)!);
      expect(whooshDur).toBeCloseTo(0.032, 3);

      // Stage 2: +26ms stagger on triangle sub-boom, sawtooth lowpass, and heavy lowpass pink noise
      const subOsc = ctx.oscillators[0]!;
      const sawOsc = ctx.oscillators[1]!;
      expect(subOsc.type).toBe('triangle');
      expect(sawOsc.type).toBe('sawtooth');
      expect(subOsc.startedAt! - whooshSrc.startedAt!).toBeCloseTo(0.026, 4);
      expect(sawOsc.startedAt! - whooshSrc.startedAt!).toBeCloseTo(0.026, 4);
      expect(boomNoiseSrc.startedAt! - whooshSrc.startedAt!).toBeCloseTo(0.026, 4);

      const sawFlt = getConnectedFilterForSource(sawOsc)!;
      expect(sawFlt.type).toBe('lowpass');
      expect(sawFlt.frequency.ops[0]!.value).toBeGreaterThan(
        sawFlt.frequency.ops[sawFlt.frequency.ops.length - 1]!.value * 3,
      );

      const boomFlt = getConnectedFilterForSource(boomNoiseSrc)!;
      expect(boomFlt.type).toBe('lowpass');

      const boomDur = getGainDurationSec(getConnectedGainForSource(subOsc)!);
      expect(boomDur).toBeGreaterThanOrEqual(0.205);
      expect(boomDur).toBeLessThanOrEqual(0.27);

      const maxLayerPeak = Math.max(...gains.map(getGainPeak));
      const sumPeak = gains.reduce((acc, g) => acc + getGainPeak(g), 0);
      expect(maxLayerPeak).toBeLessThanOrEqual(0.23 + 1e-6);
      expect(sumPeak).toBeLessThan(0.5);

      const subStartHz = subOsc.frequency.ops[0]!.value;

      ctx.triggerAllEnded();
      expect(engine.getTelemetry().activeVoices).toBe(0);
      engine.dispose();
      return { sumPeak, boomDur, subStartHz };
    };

    const fMin = measureFuelAir(60);
    const fDef = measureFuelAir(undefined);
    const f115 = measureFuelAir(115);
    const fMax = measureFuelAir(190);
    const fUnder = measureFuelAir(10);
    const fZero = measureFuelAir(0);
    const fNeg = measureFuelAir(-80);
    const fOver = measureFuelAir(999);

    expect(fDef.sumPeak).toBeCloseTo(f115.sumPeak, 6);
    expect(fDef.boomDur).toBeCloseTo(f115.boomDur, 6);
    expect(fMin.sumPeak).toBeLessThan(f115.sumPeak);
    expect(f115.sumPeak).toBeLessThan(fMax.sumPeak);
    expect(fMin.boomDur).toBeLessThan(f115.boomDur);
    expect(f115.boomDur).toBeLessThan(fMax.boomDur);
    expect(fMax.subStartHz).toBeLessThan(fMin.subStartHz);
    expect(fUnder.sumPeak).toBeCloseTo(fMin.sumPeak, 6);
    expect(fZero.sumPeak).toBeCloseTo(fMin.sumPeak, 6);
    expect(fNeg.sumPeak).toBeCloseTo(fMin.sumPeak, 6);
    expect(fOver.sumPeak).toBeCloseTo(fMax.sumPeak, 6);

    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const res = measureFuelAir(bad);
      expect(res.sumPeak).toBeCloseTo(f115.sumPeak, 6);
      expect(res.boomDur).toBeCloseTo(f115.boomDur, 6);
    }
  });

  it('synthesizes playBulwarkSlam(radiusPx?) with anvil bass triangle + metallic shield plate overtone + directional pressure burst (145-195ms), clamped scaling (70..200, default 130)', () => {
    const measureBulwark = (radiusPx?: number) => {
      const { ctx, engine } = createUnlockedHarness({ seed: 0x3620 });
      const baseT = ctx.currentTime;
      expect(engine.playBulwarkSlam(radiusPx)).toBe(true);
      const gains = ctx.voiceGains();
      assertVoiceHygiene(ctx.oscillators, ctx.filters, gains, baseT);

      expect(ctx.oscillators.length).toBe(2);
      expect(ctx.bufferSources.length).toBe(1);

      const anvilOsc = ctx.oscillators[0]!;
      const plateOsc = ctx.oscillators[1]!;
      expect(anvilOsc.type).toBe('triangle');
      expect(plateOsc.type).toBe('sine');
      expect(anvilOsc.frequency.ops[0]!.value).toBeLessThan(240);
      expect(anvilOsc.frequency.ops[anvilOsc.frequency.ops.length - 1]!.value).toBeLessThan(80);
      expect(plateOsc.frequency.ops[0]!.value).toBeGreaterThan(480);
      expect(plateOsc.frequency.ops[plateOsc.frequency.ops.length - 1]!.value).toBeLessThan(
        plateOsc.frequency.ops[0]!.value,
      );

      const burstSrc = ctx.bufferSources[0]!;
      expect(getBufferColor(burstSrc)).toBe('white');
      const burstFlt = getConnectedFilterForSource(burstSrc)!;
      expect(burstFlt.type).toBe('bandpass');
      expect(burstFlt.frequency.ops[0]!.value).toBeGreaterThan(
        burstFlt.frequency.ops[burstFlt.frequency.ops.length - 1]!.value * 2.5,
      );
      const burstDur = getGainDurationSec(getConnectedGainForSource(burstSrc)!);
      expect(burstDur).toBeGreaterThanOrEqual(0.145);
      expect(burstDur).toBeLessThanOrEqual(0.195);

      const sumPeak = gains.reduce((acc, g) => acc + getGainPeak(g), 0);
      const maxDur = Math.max(...gains.map(getGainDurationSec));
      expect(sumPeak).toBeLessThan(0.5);

      ctx.triggerAllEnded();
      expect(engine.getTelemetry().activeVoices).toBe(0);
      engine.dispose();
      return { sumPeak, maxDur, burstDur };
    };

    const bMin = measureBulwark(70);
    const bDef = measureBulwark(undefined);
    const b130 = measureBulwark(130);
    const bMax = measureBulwark(200);
    const bUnder = measureBulwark(5);
    const bZero = measureBulwark(0);
    const bNeg = measureBulwark(-40);
    const bOver = measureBulwark(1200);

    expect(bDef.sumPeak).toBeCloseTo(b130.sumPeak, 6);
    expect(bDef.maxDur).toBeCloseTo(b130.maxDur, 6);
    expect(bMin.sumPeak).toBeLessThan(b130.sumPeak);
    expect(b130.sumPeak).toBeLessThan(bMax.sumPeak);
    expect(bMin.maxDur).toBeLessThan(b130.maxDur);
    expect(b130.maxDur).toBeLessThan(bMax.maxDur);
    expect(bUnder.sumPeak).toBeCloseTo(bMin.sumPeak, 6);
    expect(bZero.sumPeak).toBeCloseTo(bMin.sumPeak, 6);
    expect(bNeg.sumPeak).toBeCloseTo(bMin.sumPeak, 6);
    expect(bOver.sumPeak).toBeCloseTo(bMax.sumPeak, 6);

    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const res = measureBulwark(bad);
      expect(res.sumPeak).toBeCloseTo(b130.sumPeak, 6);
      expect(res.maxDur).toBeCloseTo(b130.maxDur, 6);
    }
  });

  it('synthesizes playPainShackleLink() with +0ms/+18ms double-clink chain snap, Q=4.0 metallic scrape, and non-fatiguing peakGain <= 0.11', () => {
    const { ctx, engine } = createUnlockedHarness({ seed: 0x3630 });
    const baseT = ctx.currentTime;
    expect(engine.playPainShackleLink()).toBe(true);
    const gains = ctx.voiceGains();
    assertVoiceHygiene(ctx.oscillators, ctx.filters, gains, baseT);

    expect(ctx.oscillators.length).toBe(2);
    expect(ctx.bufferSources.length).toBe(1);

    const clinkOsc = ctx.oscillators[0]!;
    const ringOsc = ctx.oscillators[1]!;
    expect(clinkOsc.type).toBe('triangle');
    expect(ringOsc.type).toBe('sine');

    // Exact +18ms double-clink stagger
    expect(clinkOsc.startedAt! - baseT).toBeCloseTo(0, 5);
    expect(ringOsc.startedAt! - clinkOsc.startedAt!).toBeCloseTo(0.018, 4);

    // Metallic durations (~55ms clink, ~65ms ring, ~42ms scrape)
    expect(getGainDurationSec(getConnectedGainForSource(clinkOsc)!)).toBeCloseTo(0.055, 3);
    expect(getGainDurationSec(getConnectedGainForSource(ringOsc)!)).toBeCloseTo(0.065, 3);

    const scrapeSrc = ctx.bufferSources[0]!;
    expect(getBufferColor(scrapeSrc)).toBe('white');
    const scrapeFlt = getConnectedFilterForSource(scrapeSrc)!;
    expect(scrapeFlt.type).toBe('bandpass');
    expect(scrapeFlt.Q.value).toBeCloseTo(4.0, 4);
    expect(getGainDurationSec(getConnectedGainForSource(scrapeSrc)!)).toBeCloseTo(0.042, 3);

    // Compact non-fatiguing gain ceiling: both max single layer and sum <= 0.11
    const maxLayerPeak = Math.max(...gains.map(getGainPeak));
    const sumPeak = gains.reduce((acc, g) => acc + getGainPeak(g), 0);
    expect(maxLayerPeak).toBeLessThanOrEqual(0.11 + 1e-6);
    expect(sumPeak).toBeLessThanOrEqual(0.11 + 1e-6);

    ctx.triggerAllEnded();
    expect(engine.getTelemetry().activeVoices).toBe(0);
    for (const node of ctx.allVoiceNodes) {
      expect(node.disconnectCount).toBeGreaterThanOrEqual(1);
    }
    engine.dispose();
  });

  it('enforces priority 3 (quench/fuel_air/bulwark) vs priority 2 (pain_shackle_link) vs priority 1/4 preemption hierarchy', () => {
    // 1. Priority-2 pain_shackle_link preempts priority-1 turret fire, cannot preempt priority-2 guardrail bounce
    const h = createUnlockedHarness({ maxVoices: 1, seed: 0x3640 });
    expect(h.engine.playFire('ridgebreaker')).toBe(true);
    expect(h.engine.playPainShackleLink()).toBe(true);
    expect(h.engine.getTelemetry().activeVoices).toBe(1);

    // Equal priority-2 guardrail bounce cannot preempt active priority-2 pain_shackle_link
    expect(h.engine.playGuardrailBounce('left')).toBe(false);

    // Priority-3 quench_cone preempts priority-2 pain_shackle_link
    expect(h.engine.playQuenchCone(30)).toBe(true);
    // Equal priority-3 fuel_air_blast cannot preempt active priority-3 quench_cone
    expect(h.engine.playFuelAirBlast(130)).toBe(false);
    // Equal priority-3 bulwark_slam cannot preempt active priority-3 quench_cone
    expect(h.engine.playBulwarkSlam(140)).toBe(false);

    // Priority-4 boss_spawn preempts priority-3 quench_cone
    expect(h.engine.playBossSpawn()).toBe(true);
    h.engine.dispose();

    // 2. Fuel-air blast & bulwark slam each preempt priority-2 pain_shackle_link independently
    for (const p3 of [
      (eng: ProceduralSoundEngine) => eng.playFuelAirBlast(125),
      (eng: ProceduralSoundEngine) => eng.playBulwarkSlam(135),
    ]) {
      const h2 = createUnlockedHarness({ maxVoices: 1, seed: 0x3641 });
      expect(h2.engine.playPainShackleLink()).toBe(true);
      expect(p3(h2.engine)).toBe(true);
      expect(h2.engine.playOverheat(true)).toBe(false); // equal priority 3 cannot preempt
      h2.engine.dispose();
    }
  });

  it('dispatches quench_cone, fuel_air_blast, and bulwark_slam SimEvents through consumeSimEvents()', () => {
    const { ctx, engine } = createUnlockedHarness({ seed: 0x3650 });

    const quenchSpy = vi.spyOn(engine, 'playQuenchCone');
    const fuelAirSpy = vi.spyOn(engine, 'playFuelAirBlast');
    const bulwarkSpy = vi.spyOn(engine, 'playBulwarkSlam');

    const events: readonly SimEvent[] = buildAll3Batch2AEvents();
    engine.consumeSimEvents(events);

    expect(quenchSpy).toHaveBeenCalledTimes(1);
    expect(quenchSpy).toHaveBeenCalledWith(38);
    expect(fuelAirSpy).toHaveBeenCalledTimes(1);
    expect(fuelAirSpy).toHaveBeenCalledWith(145);
    expect(bulwarkSpy).toHaveBeenCalledTimes(1);
    expect(bulwarkSpy).toHaveBeenCalledWith(165);

    const telemetry = engine.getTelemetry();
    expect(telemetry.playedCount).toBe(3);
    expect(telemetry.activeVoices).toBe(3);
    assertVoiceHygiene(ctx.oscillators, ctx.filters, ctx.voiceGains(), ctx.currentTime);

    ctx.triggerAllEnded();
    expect(engine.getTelemetry().activeVoices).toBe(0);
    for (const node of ctx.allVoiceNodes) {
      expect(node.disconnectCount).toBeGreaterThanOrEqual(1);
    }
    engine.dispose();
  });

  it('dispatches arc_chain shackle routing (solo + mixed conductor/pylon) and coalesces same-tick multi-event Batch 2A bursts via coalesceMaxFinite', () => {
    // 1. Solo arc_chain with arcSource: 'shackle' routes exclusively to playPainShackleLink()
    const hSolo = createUnlockedHarness({ seed: 0x3651 });
    const shackleSpy = vi.spyOn(hSolo.engine, 'playPainShackleLink');
    const arcSpy = vi.spyOn(hSolo.engine, 'playArcChain');
    hSolo.engine.consumeSimEvents([
      {
        type: 'arc_chain',
        tick: 30,
        fromX: 240,
        fromY: 360,
        toX: 310,
        toY: 330,
        damage: 18,
        viaPylon: false,
        arcSource: 'shackle',
      },
      {
        type: 'arc_chain',
        tick: 30,
        fromX: 310,
        fromY: 330,
        toX: 370,
        toY: 300,
        damage: 18,
        viaPylon: false,
        arcSource: 'shackle',
      },
    ]);
    expect(shackleSpy).toHaveBeenCalledTimes(1);
    expect(arcSpy).not.toHaveBeenCalled();
    expect(hSolo.engine.getTelemetry().playedCount).toBe(1);
    assertVoiceHygiene(hSolo.ctx.oscillators, hSolo.ctx.filters, hSolo.ctx.voiceGains(), hSolo.ctx.currentTime);
    hSolo.engine.dispose();

    // 2. Mixed same-tick batch: shackle + conductor + pylon invokes BOTH playArcChain(true) and playPainShackleLink() once each
    const hMix = createUnlockedHarness({ seed: 0x3652 });
    const mixShackleSpy = vi.spyOn(hMix.engine, 'playPainShackleLink');
    const mixArcSpy = vi.spyOn(hMix.engine, 'playArcChain');
    hMix.engine.consumeSimEvents([
      {
        type: 'arc_chain',
        tick: 31,
        fromX: 200,
        fromY: 380,
        toX: 260,
        toY: 340,
        damage: 20,
        viaPylon: false,
        arcSource: 'conductor',
      },
      {
        type: 'arc_chain',
        tick: 31,
        fromX: 260,
        fromY: 340,
        toX: 320,
        toY: 300,
        damage: 15,
        viaPylon: false,
        arcSource: 'shackle',
      },
      {
        type: 'arc_chain',
        tick: 31,
        fromX: 320,
        fromY: 300,
        toX: 380,
        toY: 260,
        damage: 25,
        viaPylon: false,
        arcSource: 'pylon',
      },
    ]);
    expect(mixArcSpy).toHaveBeenCalledTimes(1);
    expect(mixArcSpy).toHaveBeenCalledWith(true);
    expect(mixShackleSpy).toHaveBeenCalledTimes(1);
    expect(hMix.engine.getTelemetry().playedCount).toBe(2);
    assertVoiceHygiene(hMix.ctx.oscillators, hMix.ctx.filters, hMix.ctx.voiceGains(), hMix.ctx.currentTime);
    hMix.engine.dispose();

    // 3. Same-tick multi-event coalescing (coalesceMaxFinite) for quench_cone, fuel_air_blast, bulwark_slam
    const hCoal = createUnlockedHarness({ seed: 0x3653 });
    const quenchSpy = vi.spyOn(hCoal.engine, 'playQuenchCone');
    const fuelSpy = vi.spyOn(hCoal.engine, 'playFuelAirBlast');
    const bulwarkSpy = vi.spyOn(hCoal.engine, 'playBulwarkSlam');

    hCoal.engine.consumeSimEvents([
      { type: 'quench_cone', tick: 40, x: 270, y: 780, angle: -Math.PI / 2, rangePx: 260, halfAngleRad: 0.42, ventedHeat: 10, hitCount: 2 },
      { type: 'quench_cone', tick: 40, x: 270, y: 780, angle: -Math.PI / 2, rangePx: 260, halfAngleRad: 0.42, ventedHeat: Number.NaN, hitCount: 3 },
      { type: 'quench_cone', tick: 40, x: 270, y: 780, angle: -Math.PI / 2, rangePx: 260, halfAngleRad: 0.42, ventedHeat: 55, hitCount: 6 },
      { type: 'quench_cone', tick: 40, x: 270, y: 780, angle: -Math.PI / 2, rangePx: 260, halfAngleRad: 0.42, ventedHeat: 22, hitCount: 4 },
      { type: 'fuel_air_blast', tick: 40, x: 295, y: 410, radiusPx: Number.NaN, damage: 60 },
      { type: 'fuel_air_blast', tick: 40, x: 295, y: 410, radiusPx: 80, damage: 70 },
      { type: 'fuel_air_blast', tick: 40, x: 295, y: 410, radiusPx: 175, damage: 110 },
      { type: 'fuel_air_blast', tick: 40, x: 295, y: 410, radiusPx: 110, damage: 85 },
      { type: 'bulwark_slam', tick: 40, x: 270, y: 740, radiusPx: 90, damage: 50, hitCount: 3 },
      { type: 'bulwark_slam', tick: 40, x: 270, y: 740, radiusPx: Number.POSITIVE_INFINITY, damage: 60, hitCount: 4 },
      { type: 'bulwark_slam', tick: 40, x: 270, y: 740, radiusPx: 185, damage: 95, hitCount: 8 },
      { type: 'bulwark_slam', tick: 40, x: 270, y: 740, radiusPx: 100, damage: 55, hitCount: 3 },
    ]);

    expect(quenchSpy).toHaveBeenCalledTimes(1);
    expect(quenchSpy).toHaveBeenCalledWith(55);
    expect(fuelSpy).toHaveBeenCalledTimes(1);
    expect(fuelSpy).toHaveBeenCalledWith(175);
    expect(bulwarkSpy).toHaveBeenCalledTimes(1);
    expect(bulwarkSpy).toHaveBeenCalledWith(185);
    expect(hCoal.engine.getTelemetry().playedCount).toBe(3);
    assertVoiceHygiene(hCoal.ctx.oscillators, hCoal.ctx.filters, hCoal.ctx.voiceGains(), hCoal.ctx.currentTime);
    hCoal.engine.dispose();
  });

  it('enforces throttle-first zero-node rejection, unchanged rngState, locked/muted/disposed gating, zero Set iterators, and full dispose() cleanup across all 4 methods', () => {
    const cases: ReadonlyArray<{
      readonly name: string;
      readonly throttleMs: number;
      readonly invoke: (eng: ProceduralSoundEngine) => boolean;
    }> = [
      { name: 'quench_cone', throttleMs: QUENCH_CONE_THROTTLE_MS, invoke: (e) => e.playQuenchCone(30) },
      { name: 'fuel_air_blast', throttleMs: FUEL_AIR_BLAST_THROTTLE_MS, invoke: (e) => e.playFuelAirBlast(130) },
      { name: 'bulwark_slam', throttleMs: BULWARK_SLAM_THROTTLE_MS, invoke: (e) => e.playBulwarkSlam(140) },
      { name: 'pain_shackle_link', throttleMs: PAIN_SHACKLE_LINK_THROTTLE_MS, invoke: (e) => e.playPainShackleLink() },
    ];

    // 1. Throttle-first zero-node rejection + bit-for-bit identical PRNG rngState vs clean reference engine
    for (const c of cases) {
      const seed = 0x3660;
      const spammed = createUnlockedHarness({ seed });
      const clean = createUnlockedHarness({ seed });

      expect(c.invoke(spammed.engine)).toBe(true);
      expect(c.invoke(clean.engine)).toBe(true);

      const nodesAfterFirst = spammed.ctx.allVoiceNodes.length;
      const throttledBefore = spammed.engine.getTelemetry().throttledCount;

      const stepSec = Math.max(0.001, (c.throttleMs - 10) / 1000 / 5);
      for (let i = 0; i < 5; i += 1) {
        spammed.ctx.advanceTime(stepSec);
        expect(c.invoke(spammed.engine)).toBe(false);
      }
      expect(spammed.ctx.allVoiceNodes.length).toBe(nodesAfterFirst);
      expect(spammed.engine.getTelemetry().throttledCount).toBe(throttledBefore + 5);

      // Advance both engines to the exact same post-throttle timestamp
      const nextTimeSec = 1.0 + c.throttleMs / 1000 + 0.015;
      spammed.ctx.currentTime = nextTimeSec;
      clean.ctx.currentTime = nextTimeSec;

      const spammedOscIdx = spammed.ctx.oscillators.length;
      const cleanOscIdx = clean.ctx.oscillators.length;
      const spammedBufIdx = spammed.ctx.bufferSources.length;
      const cleanBufIdx = clean.ctx.bufferSources.length;

      expect(c.invoke(spammed.engine)).toBe(true);
      expect(c.invoke(clean.engine)).toBe(true);

      // Identical oscillator frequencies & noise buffer offsets prove rngState NEVER advanced on throttled calls!
      expect(spammed.ctx.oscillators[spammedOscIdx]!.frequency.ops[0]!.value).toBe(
        clean.ctx.oscillators[cleanOscIdx]!.frequency.ops[0]!.value,
      );
      expect(spammed.ctx.bufferSources[spammedBufIdx]!.startedOffset).toBe(
        clean.ctx.bufferSources[cleanBufIdx]!.startedOffset,
      );

      // dispose() stops & disconnects 100% of voice nodes while active
      spammed.engine.dispose();
      expect(spammed.engine.getTelemetry().activeVoices).toBe(0);
      for (const node of spammed.ctx.allVoiceNodes) {
        expect(node.disconnectCount).toBeGreaterThanOrEqual(1);
      }
      const nodesAfterDispose = spammed.ctx.allVoiceNodes.length;
      expect(c.invoke(spammed.engine)).toBe(false);
      expect(spammed.ctx.allVoiceNodes.length).toBe(nodesAfterDispose);

      clean.engine.dispose();
    }

    // 2. Locked, muted, zero masterVolume, and voice-pool-full rejections allocate ZERO nodes and preserve rngState
    const seedGate = 0x3670;
    const gatedCtx = new MockAudioContext();
    const gatedEngine = new ProceduralSoundEngine({ contextFactory: () => gatedCtx, seed: seedGate });
    const refEngineHarness = createUnlockedHarness({ seed: seedGate });

    // Pre-unlock (locked)
    for (const c of cases) {
      expect(c.invoke(gatedEngine)).toBe(false);
    }
    gatedEngine.consumeSimEvents(buildAll3Batch2AEvents());
    expect(gatedCtx.allVoiceNodes.length).toBe(0);

    // Unlock then mute
    gatedEngine.unlock();
    gatedCtx.markGraphInitialized();
    gatedEngine.setMuted(true);
    for (const c of cases) {
      expect(c.invoke(gatedEngine)).toBe(false);
    }
    gatedEngine.consumeSimEvents(buildAll3Batch2AEvents());
    expect(gatedCtx.allVoiceNodes.length).toBe(0);

    // Unmute then zero masterVolume
    gatedEngine.setMuted(false);
    gatedEngine.setMasterVolume(0);
    for (const c of cases) {
      expect(c.invoke(gatedEngine)).toBe(false);
    }
    expect(gatedCtx.allVoiceNodes.length).toBe(0);

    // Restore volume and prove rngState was NEVER touched during all locked/muted/zero-volume rejections
    gatedEngine.setMasterVolume(1);
    expect(gatedEngine.playQuenchCone(25)).toBe(true);
    expect(refEngineHarness.engine.playQuenchCone(25)).toBe(true);
    expect(gatedCtx.oscillators[0]!.frequency.ops[0]!.value).toBe(
      refEngineHarness.ctx.oscillators[0]!.frequency.ops[0]!.value,
    );
    expect(gatedCtx.bufferSources[0]!.startedOffset).toBe(
      refEngineHarness.ctx.bufferSources[0]!.startedOffset,
    );

    gatedEngine.dispose();
    refEngineHarness.engine.dispose();

    // 3. Voice-pool-full rejection preserves rngState and allocates zero nodes
    const poolRejected = createUnlockedHarness({ maxVoices: 1, seed: 0x3675 });
    const poolClean = createUnlockedHarness({ maxVoices: 1, seed: 0x3675 });
    expect(poolRejected.engine.playBossSpawn()).toBe(true);
    expect(poolClean.engine.playBossSpawn()).toBe(true);
    const nodesWhileFull = poolRejected.ctx.allVoiceNodes.length;
    expect(poolRejected.engine.playQuenchCone(25)).toBe(false);
    expect(poolRejected.engine.playFuelAirBlast(115)).toBe(false);
    expect(poolRejected.engine.playBulwarkSlam(130)).toBe(false);
    expect(poolRejected.engine.playPainShackleLink()).toBe(false);
    expect(poolRejected.ctx.allVoiceNodes.length).toBe(nodesWhileFull);

    poolRejected.ctx.triggerAllEnded();
    poolClean.ctx.triggerAllEnded();
    poolRejected.ctx.advanceTime(0.5);
    poolClean.ctx.advanceTime(0.5);
    const idxR = poolRejected.ctx.oscillators.length;
    const idxC = poolClean.ctx.oscillators.length;
    expect(poolRejected.engine.playBulwarkSlam(130)).toBe(true);
    expect(poolClean.engine.playBulwarkSlam(130)).toBe(true);
    expect(poolRejected.ctx.oscillators[idxR]!.frequency.ops[0]!.value).toBe(
      poolClean.ctx.oscillators[idxC]!.frequency.ops[0]!.value,
    );
    poolRejected.engine.dispose();
    poolClean.engine.dispose();

    // 4. Heavy storm stays within MAX_VOICES and allocates zero Set iterators
    const { ctx: stormCtx, engine: stormEngine } = createUnlockedHarness({ seed: 0x3680 });
    const events = buildAll3Batch2AEvents();
    const iterSpy = vi.spyOn(Set.prototype, Symbol.iterator);
    const valuesSpy = vi.spyOn(Set.prototype, 'values');

    for (let step = 0; step < 90; step += 1) {
      stormCtx.advanceTime(0.016);
      stormEngine.consumeSimEvents(events);
      stormEngine.playPainShackleLink();
      expect(stormEngine.getTelemetry().activeVoices).toBeLessThanOrEqual(MAX_VOICES);
    }

    expect(iterSpy).not.toHaveBeenCalled();
    expect(valuesSpy).not.toHaveBeenCalled();

    stormEngine.dispose();
    expect(stormEngine.getTelemetry().activeVoices).toBe(0);
    for (const node of stormCtx.allVoiceNodes) {
      expect(node.disconnectCount).toBeGreaterThanOrEqual(1);
    }
  });

  it('reuses zero-GC scratch layer specs across interleaved calls (including midHz/midRatio/sustainSec/tone0.filter producers) without leaking filters or stale parameters', () => {
    const { ctx, engine } = createUnlockedHarness({ seed: 0x3688 });
    const internal = engine as unknown as {
      toneScratchPool: Array<{ sustainSec?: number }>;
      noiseScratchPool: Array<{ sustainSec?: number }>;
    };

    // 0. Dirty tone0.filter (ashlance), tone0+tone1 filters & noise0 midHz/midRatio (blade hover),
    //    3 noises & noise0 midHz/midRatio (mortar detonate), all 4 tone slots (multiKillSweep), plus sustainSec
    expect(engine.playFire('ashlance', 0.4)).toBe(true);
    expect(engine.playBladeHoverOrReturn('hover')).toBe(true);
    expect(engine.playMortarDetonate(120)).toBe(true);
    expect(engine.playMultiKillSweep(7, true, true)).toBe(true);
    internal.toneScratchPool[0]!.sustainSec = 0.04;
    internal.toneScratchPool[1]!.sustainSec = 0.04;
    internal.noiseScratchPool[0]!.sustainSec = 0.04;

    // 1. playFuelAirBlast: must clear tone0.filter, noise0.midHz/midRatio, and sustainSec;
    //    attaches filter ONLY to tone1 + 2 pink noises (3 filters total, each with 2 freq ops, 4 gain ops)
    const flt0 = ctx.filters.length;
    const osc0 = ctx.oscillators.length;
    const buf0 = ctx.bufferSources.length;
    const gain0 = ctx.gains.length;
    expect(engine.playFuelAirBlast(160)).toBe(true);
    expect(ctx.filters.length - flt0).toBe(3);
    expect(getConnectedFilterForSource(ctx.oscillators[osc0]!)).toBeNull();
    expect(getConnectedFilterForSource(ctx.oscillators[osc0 + 1]!)).not.toBeNull();
    // No leaked midHz on noise0 or noise1 filters (each has exact 2 ops: set + 1 exp ramp, NOT 3!)
    expect(getConnectedFilterForSource(ctx.bufferSources[buf0]!)!.frequency.ops.length).toBe(2);
    expect(getConnectedFilterForSource(ctx.bufferSources[buf0 + 1]!)!.frequency.ops.length).toBe(2);
    // No leaked sustainSec (every gain envelope has exact 4 ops, NOT 5!)
    for (const g of ctx.gains.slice(gain0)) {
      expect(g.gain.ops.length).toBe(4);
    }

    // Re-dirty tone0.filter, midHz/midRatio, and sustainSec before playBulwarkSlam
    ctx.advanceTime(0.2);
    expect(engine.playBladeHoverOrReturn('return')).toBe(true);
    internal.toneScratchPool[0]!.sustainSec = 0.05;
    internal.noiseScratchPool[0]!.sustainSec = 0.05;

    // 2. Immediately follow with playBulwarkSlam: must clear tone0.filter, tone1.filter, midHz, and sustainSec
    const flt1 = ctx.filters.length;
    const osc1 = ctx.oscillators.length;
    const buf1 = ctx.bufferSources.length;
    const gain1 = ctx.gains.length;
    expect(engine.playBulwarkSlam(150)).toBe(true);
    expect(ctx.filters.length - flt1).toBe(1);
    expect(getConnectedFilterForSource(ctx.oscillators[osc1]!)).toBeNull();
    expect(getConnectedFilterForSource(ctx.oscillators[osc1 + 1]!)).toBeNull();
    expect(getConnectedFilterForSource(ctx.bufferSources[buf1]!)!.frequency.ops.length).toBe(2);
    for (const g of ctx.gains.slice(gain1)) {
      expect(g.gain.ops.length).toBe(4);
    }

    // Re-dirty tone0.filter, midHz/midRatio, and sustainSec before playQuenchCone
    ctx.advanceTime(0.2);
    expect(engine.playFire('ashlance', 0.4)).toBe(true);
    expect(engine.playMortarDetonate(110)).toBe(true);
    internal.toneScratchPool[0]!.sustainSec = 0.05;
    internal.noiseScratchPool[0]!.sustainSec = 0.05;

    // 3. Follow with playQuenchCone: must clear tone0/1/2 filters, midHz, and sustainSec
    const flt2 = ctx.filters.length;
    const osc2 = ctx.oscillators.length;
    const buf2 = ctx.bufferSources.length;
    const gain2 = ctx.gains.length;
    expect(engine.playQuenchCone(45)).toBe(true);
    expect(ctx.filters.length - flt2).toBe(1);
    expect(getConnectedFilterForSource(ctx.oscillators[osc2]!)).toBeNull();
    expect(getConnectedFilterForSource(ctx.oscillators[osc2 + 1]!)).toBeNull();
    expect(getConnectedFilterForSource(ctx.oscillators[osc2 + 2]!)).toBeNull();
    expect(getConnectedFilterForSource(ctx.bufferSources[buf2]!)!.frequency.ops.length).toBe(2);
    for (const g of ctx.gains.slice(gain2)) {
      expect(g.gain.ops.length).toBe(4);
    }

    // Re-dirty tone0.filter, midHz/midRatio, and sustainSec before playPainShackleLink
    ctx.advanceTime(0.2);
    expect(engine.playBladeHoverOrReturn('hover')).toBe(true);
    internal.toneScratchPool[0]!.sustainSec = 0.03;
    internal.noiseScratchPool[0]!.sustainSec = 0.03;

    // 4. Follow with playPainShackleLink: must clear tone0/tone1 filters, midHz, sustainSec, and preserve Q=4.0
    const flt3 = ctx.filters.length;
    const osc3 = ctx.oscillators.length;
    const buf3 = ctx.bufferSources.length;
    const gain3 = ctx.gains.length;
    expect(engine.playPainShackleLink()).toBe(true);
    expect(ctx.filters.length - flt3).toBe(1);
    expect(getConnectedFilterForSource(ctx.oscillators[osc3]!)).toBeNull();
    expect(getConnectedFilterForSource(ctx.oscillators[osc3 + 1]!)).toBeNull();
    expect(ctx.filters[flt3]!.Q.value).toBeCloseTo(4.0, 4);
    expect(getConnectedFilterForSource(ctx.bufferSources[buf3]!)!.frequency.ops.length).toBe(2);
    for (const g of ctx.gains.slice(gain3)) {
      expect(g.gain.ops.length).toBe(4);
    }

    assertVoiceHygiene(ctx.oscillators, ctx.filters, ctx.voiceGains());
    ctx.triggerAllEnded();
    expect(engine.getTelemetry().activeVoices).toBe(0);
    engine.dispose();
  });

  it('enforces zero-GC reusable scratch layer specs and hygiene redlines in src/audio/soundEngine.ts', () => {
    const sourcePath = resolve(process.cwd(), 'src/audio/soundEngine.ts');
    const source = readFileSync(sourcePath, 'utf8');

    // Check all 4 new methods exist and do not allocate inline ToneLayerSpec/NoiseLayerSpec arrays
    const methodNames = [
      'playQuenchCone(',
      'playFuelAirBlast(',
      'playBulwarkSlam(',
      'playPainShackleLink(',
    ] as const;

    const disposeIdx = source.indexOf('\n  dispose(): void {');
    expect(disposeIdx).toBeGreaterThan(-1);

    for (let i = 0; i < methodNames.length; i += 1) {
      const start = source.indexOf(`\n  ${methodNames[i]!}`);
      expect(start).toBeGreaterThan(-1);
      const end =
        i + 1 < methodNames.length
          ? source.indexOf(`\n  ${methodNames[i + 1]!}`, start)
          : disposeIdx;
      expect(end).toBeGreaterThan(start);
      const body = source.slice(start, end);

      // Must start with canSynthesize() check then prepareVoiceSlot()
      const canSynthIdx = body.indexOf('if (!this.canSynthesize())');
      const slotIdx = body.indexOf('this.prepareVoiceSlot(');
      const pitchIdx = body.indexOf('this.nextPitchFactor(');
      expect(canSynthIdx).toBeGreaterThan(-1);
      expect(slotIdx).toBeGreaterThan(canSynthIdx);
      expect(pitchIdx).toBeGreaterThan(slotIdx);

      // Zero inline array literals passed to renderVoice
      expect(body).not.toMatch(/this\.renderVoice\s*\(\s*\[/);
    }

    // Hygiene redlines across src/audio/soundEngine.ts
    expect(source).not.toMatch(/\bany\b/);
    expect(source).not.toMatch(/@ts-ignore|eslint-disable|console\.log|Math\.random/);
    expect(source).not.toMatch(/\bwave\b|\bWave\b|\bzombie\b|僵尸|丧尸/);
  });
});
