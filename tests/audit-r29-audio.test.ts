import { describe, expect, it } from 'vitest';
import {
  BLADE_PHASE_COOLDOWN_MS,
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
import type { HitEvent } from '../src/sim/types.ts';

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
    this.record('setValueAtTime', value, startTime);
  }

  linearRampToValueAtTime(value: number, endTime: number): void {
    this.record('linearRampToValueAtTime', value, endTime);
  }

  exponentialRampToValueAtTime(value: number, endTime: number): void {
    if (!Number.isFinite(value) || value <= 0) {
      throw new RangeError(`exponentialRampToValueAtTime target must be > 0, got ${value}`);
    }
    if (!Number.isFinite(this.lastScheduledValue) || this.lastScheduledValue <= 0) {
      throw new RangeError(
        `exponentialRampToValueAtTime start must be > 0, got ${this.lastScheduledValue}`,
      );
    }
    if (!Number.isFinite(endTime) || endTime < 0) {
      throw new RangeError(`exponentialRampToValueAtTime time must be >= 0, got ${endTime}`);
    }
    this.record('exponentialRampToValueAtTime', value, endTime);
  }

  cancelScheduledValues(cancelTime: number): void {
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
  private readonly channels: Float32Array[];

  constructor(numberOfChannels: number, length: number, sampleRate: number) {
    this.length = length;
    this.sampleRate = sampleRate;
    this.channels = [];
    const count = Math.max(1, numberOfChannels);
    for (let i = 0; i < count; i += 1) {
      this.channels.push(new Float32Array(length));
    }
  }

  getChannelData(channel: number): Float32Array {
    const data = this.channels[channel];
    if (!data) {
      throw new RangeError(`Invalid channel index: ${channel}`);
    }
    return data;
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
  stoppedAt: number | null = null;
  stopCalls = 0;
  private endedFired = false;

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

class MockAudioContext implements AudioContextLike {
  state: AudioContextStateLike = 'running';
  currentTime = 0;
  readonly sampleRate = 44100;
  readonly destination = new MockAudioNode();

  readonly oscillators: MockOscillatorNode[] = [];
  readonly gains: MockGainNode[] = [];
  readonly filters: MockBiquadFilterNode[] = [];
  readonly buffers: MockAudioBuffer[] = [];
  readonly bufferSources: MockAudioBufferSourceNode[] = [];
  readonly compressors: MockDynamicsCompressorNode[] = [];
  readonly allSources: MockTriggerableSource[] = [];
  readonly allParamOps: ParamOpRecord[] = [];

  advanceTime(deltaSec: number): void {
    this.currentTime += deltaSec;
  }

  triggerAllEnded(): void {
    for (const src of this.allSources) {
      src.triggerEnded();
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
    const node = new MockOscillatorNode(`osc[${this.oscillators.length}]`, this.allParamOps);
    this.oscillators.push(node);
    this.allSources.push(node);
    return node;
  }

  createGain(): MockGainNode {
    const node = new MockGainNode(`gain[${this.gains.length}]`, this.allParamOps);
    this.gains.push(node);
    return node;
  }

  createBiquadFilter(): MockBiquadFilterNode {
    const node = new MockBiquadFilterNode(`filter[${this.filters.length}]`, this.allParamOps);
    this.filters.push(node);
    return node;
  }

  createBuffer(
    numberOfChannels: number,
    length: number,
    sampleRate: number,
  ): MockAudioBuffer {
    const buffer = new MockAudioBuffer(numberOfChannels, length, sampleRate);
    this.buffers.push(buffer);
    return buffer;
  }

  createBufferSource(): MockAudioBufferSourceNode {
    const node = new MockAudioBufferSourceNode();
    this.bufferSources.push(node);
    this.allSources.push(node);
    return node;
  }

  createDynamicsCompressor(): MockDynamicsCompressorNode {
    const node = new MockDynamicsCompressorNode(this.allParamOps);
    this.compressors.push(node);
    return node;
  }
}

function makeHitEvent(tick: number, piercedCount: number, hardness = 0.35): HitEvent {
  return {
    type: 'hit',
    tick,
    targetId: 100 + tick,
    x: 270,
    y: 420 - tick * 20,
    damage: 34,
    isCrit: false,
    shieldDamage: 0,
    hpDamage: 34,
    armorMitigated: 0,
    hardness,
    piercedCount,
    angle: -Math.PI / 2,
    flashMs: 65,
  };
}

function sumVoicePeaks(gains: readonly MockGainNode[]): number {
  let total = 0;
  for (const g of gains) {
    total += g.gain.ops[1]?.value ?? 0;
  }
  return total;
}

function assertGainEnvelopeHygiene(gains: readonly MockGainNode[]): void {
  expect(gains.length).toBeGreaterThan(0);
  for (const g of gains) {
    const ops = g.gain.ops;
    const prev = ops[ops.length - 2];
    const last = ops[ops.length - 1];
    expect(prev?.op).toBe('exponentialRampToValueAtTime');
    expect(prev?.value).toBeGreaterThanOrEqual(0.0001);
    expect(last?.op).toBe('linearRampToValueAtTime');
    expect(last?.value).toBe(0);
    expect((last?.time ?? 0) - (prev?.time ?? 0)).toBeCloseTo(0.005, 5);
  }
}

describe('R29-5 Audio Priority & Escalating Lance Pierce-Ramp Audio', () => {
  it('preempts priority-1 voices in playBladeHoverOrReturn (hover & return) without preempting priority-3 overheat while keeping gain sums in [0.38, 0.49]', () => {
    expect(BLADE_PHASE_COOLDOWN_MS).toBe(110);

    // 1. maxVoices=1: normal hit (priority 1) is preempted by hover AND by return
    const ctxHover = new MockAudioContext();
    const engHover = new ProceduralSoundEngine({
      contextFactory: () => ctxHover,
      maxVoices: 1,
      seed: 2901,
    });
    engHover.unlock();
    ctxHover.advanceTime(0.5);

    const hitOscIdx = ctxHover.oscillators.length;
    const hitGainIdx = ctxHover.gains.length;
    expect(engHover.playHit({ isCrit: false, armorMitigated: false })).toBe(true);
    expect(engHover.getTelemetry().activeVoices).toBe(1);
    const preemptedHitOsc = ctxHover.oscillators[hitOscIdx]!;
    const preemptedHitGain = ctxHover.gains[hitGainIdx]!;
    const stopsBeforeHover = preemptedHitOsc.stopCalls;

    const hoverGainStart = ctxHover.gains.length;
    expect(engHover.playBladeHoverOrReturn('hover')).toBe(true);
    expect(engHover.getTelemetry().activeVoices).toBe(1);
    expect(preemptedHitOsc.stopCalls).toBeGreaterThan(stopsBeforeHover);
    const hoverPreemptOps = preemptedHitGain.gain.ops;
    expect(hoverPreemptOps[hoverPreemptOps.length - 4]?.op).toBe('cancelScheduledValues');
    expect(hoverPreemptOps[hoverPreemptOps.length - 3]?.op).toBe('setValueAtTime');
    expect(hoverPreemptOps[hoverPreemptOps.length - 3]?.value ?? 0).toBeGreaterThanOrEqual(0.0001);
    expect(hoverPreemptOps[hoverPreemptOps.length - 2]?.op).toBe('exponentialRampToValueAtTime');
    expect(hoverPreemptOps[hoverPreemptOps.length - 2]?.value ?? 0).toBeGreaterThanOrEqual(0.0001);
    expect(
      hoverPreemptOps[hoverPreemptOps.length - 2]!.time -
        hoverPreemptOps[hoverPreemptOps.length - 3]!.time,
    ).toBeCloseTo(0.002, 5);
    expect(hoverPreemptOps[hoverPreemptOps.length - 1]?.op).toBe('linearRampToValueAtTime');
    expect(hoverPreemptOps[hoverPreemptOps.length - 1]?.value).toBe(0);
    expect(
      hoverPreemptOps[hoverPreemptOps.length - 1]!.time -
        hoverPreemptOps[hoverPreemptOps.length - 2]!.time,
    ).toBeCloseTo(0.005, 5);
    ctxHover.advanceTime(0.015);
    expect(engHover.getTelemetry().fadingVoices).toBe(0);
    expect(preemptedHitOsc.disconnectCount).toBeGreaterThanOrEqual(1);

    const hoverGainSum = sumVoicePeaks(ctxHover.gains.slice(hoverGainStart));
    expect(hoverGainSum).toBeGreaterThanOrEqual(0.38);
    expect(hoverGainSum).toBeLessThanOrEqual(0.49);
    expect(hoverGainSum).toBeLessThan(0.5);

    const ctxReturn = new MockAudioContext();
    const engReturn = new ProceduralSoundEngine({
      contextFactory: () => ctxReturn,
      maxVoices: 1,
      seed: 2902,
    });
    engReturn.unlock();
    ctxReturn.advanceTime(0.5);

    const retHitOscIdx = ctxReturn.oscillators.length;
    const retHitGainIdx = ctxReturn.gains.length;
    expect(engReturn.playHit({ isCrit: false, armorMitigated: false })).toBe(true);
    expect(engReturn.getTelemetry().activeVoices).toBe(1);
    const preemptedRetHitOsc = ctxReturn.oscillators[retHitOscIdx]!;
    const preemptedRetHitGain = ctxReturn.gains[retHitGainIdx]!;
    const stopsBeforeReturn = preemptedRetHitOsc.stopCalls;

    const returnGainStart = ctxReturn.gains.length;
    expect(engReturn.playBladeHoverOrReturn('return')).toBe(true);
    expect(engReturn.getTelemetry().activeVoices).toBe(1);
    expect(preemptedRetHitOsc.stopCalls).toBeGreaterThan(stopsBeforeReturn);
    const returnPreemptOps = preemptedRetHitGain.gain.ops;
    expect(returnPreemptOps[returnPreemptOps.length - 4]?.op).toBe('cancelScheduledValues');
    expect(returnPreemptOps[returnPreemptOps.length - 3]?.op).toBe('setValueAtTime');
    expect(returnPreemptOps[returnPreemptOps.length - 3]?.value ?? 0).toBeGreaterThanOrEqual(
      0.0001,
    );
    expect(returnPreemptOps[returnPreemptOps.length - 2]?.op).toBe('exponentialRampToValueAtTime');
    expect(returnPreemptOps[returnPreemptOps.length - 2]?.value ?? 0).toBeGreaterThanOrEqual(
      0.0001,
    );
    expect(
      returnPreemptOps[returnPreemptOps.length - 2]!.time -
        returnPreemptOps[returnPreemptOps.length - 3]!.time,
    ).toBeCloseTo(0.002, 5);
    expect(returnPreemptOps[returnPreemptOps.length - 1]?.op).toBe('linearRampToValueAtTime');
    expect(returnPreemptOps[returnPreemptOps.length - 1]?.value).toBe(0);
    expect(
      returnPreemptOps[returnPreemptOps.length - 1]!.time -
        returnPreemptOps[returnPreemptOps.length - 2]!.time,
    ).toBeCloseTo(0.005, 5);
    ctxReturn.advanceTime(0.015);
    expect(engReturn.getTelemetry().fadingVoices).toBe(0);
    expect(preemptedRetHitOsc.disconnectCount).toBeGreaterThanOrEqual(1);

    const returnGainSum = sumVoicePeaks(ctxReturn.gains.slice(returnGainStart));
    expect(returnGainSum).toBeGreaterThanOrEqual(0.38);
    expect(returnGainSum).toBeLessThanOrEqual(0.49);
    expect(returnGainSum).toBeLessThan(0.5);

    // 2. maxVoices=12 saturated with priority-1 voices: BOTH hover & return succeed in sequence
    const ctx12 = new MockAudioContext();
    const eng12 = new ProceduralSoundEngine({
      contextFactory: () => ctx12,
      maxVoices: 12,
      seed: 2903,
    });
    eng12.unlock();
    ctx12.advanceTime(0.5);

    // Fill 12 priority-1 slots (fire + armored hits + normal hit)
    const p1FillSteps: Array<() => boolean> = [
      () => eng12.playFire('ridgebreaker'),
      () => eng12.playFire('mawbore'),
      () => eng12.playFire('tidereel'),
      () => eng12.playFire('ashlance'),
      () => eng12.playFire('cinderlob'),
      () => eng12.playHit({ isCrit: false, armorMitigated: true }),
    ];
    for (const fn of p1FillSteps) {
      expect(fn()).toBe(true);
    }
    ctx12.advanceTime(0.085); // All 6 prior voices remain active (exp >= 0.110s)
    for (const fn of p1FillSteps) {
      expect(fn()).toBe(true);
    }
    expect(eng12.getTelemetry().activeVoices).toBe(12);

    // Priority-1 normal hit cannot enter when budget of 12 is full of priority-1 voices
    expect(eng12.playHit({ isCrit: false, armorMitigated: false })).toBe(false);
    expect(eng12.getTelemetry().activeVoices).toBe(12);

    // Priority-2 blade hover and return BOTH preempt priority-1 voices cleanly
    const gHover12 = ctx12.gains.length;
    expect(eng12.playBladeHoverOrReturn('hover')).toBe(true);
    expect(eng12.getTelemetry().activeVoices).toBe(12);
    const hover12Sum = sumVoicePeaks(ctx12.gains.slice(gHover12));
    expect(hover12Sum).toBeGreaterThanOrEqual(0.38);
    expect(hover12Sum).toBeLessThanOrEqual(0.49);

    const gRet12 = ctx12.gains.length;
    expect(eng12.playBladeHoverOrReturn('return')).toBe(true);
    expect(eng12.getTelemetry().activeVoices).toBe(12);
    const ret12Sum = sumVoicePeaks(ctx12.gains.slice(gRet12));
    expect(ret12Sum).toBeGreaterThanOrEqual(0.38);
    expect(ret12Sum).toBeLessThanOrEqual(0.49);

    // 3. Priority-3 overheat CANNOT be preempted by priority-2 blade hover or return
    const ctxP3 = new MockAudioContext();
    const engP3 = new ProceduralSoundEngine({
      contextFactory: () => ctxP3,
      maxVoices: 1,
      seed: 2904,
    });
    engP3.unlock();
    ctxP3.advanceTime(0.5);

    const overheatOscIdx = ctxP3.oscillators.length;
    expect(engP3.playOverheat(true)).toBe(true);
    expect(engP3.getTelemetry().activeVoices).toBe(1);
    const overheatOsc = ctxP3.oscillators[overheatOscIdx]!;
    const overheatStopsBefore = overheatOsc.stopCalls;

    expect(engP3.playBladeHoverOrReturn('hover')).toBe(false);
    expect(engP3.playBladeHoverOrReturn('return')).toBe(false);
    expect(engP3.getTelemetry().activeVoices).toBe(1);
    expect(overheatOsc.stopCalls).toBe(overheatStopsBefore);
  });

  it('keeps piercedCount=0 baseline bit-identical and escalates 20ms-spaced piercedCount 0..4 hits monotonically via 18ms hit:pierce throttle', () => {
    // 1. Baseline parity: omitted piercedCount vs piercedCount: 0 are 100% bit-identical
    const ctxBaseA = new MockAudioContext();
    const ctxBaseB = new MockAudioContext();
    const engBaseA = new ProceduralSoundEngine({ contextFactory: () => ctxBaseA, seed: 424242 });
    const engBaseB = new ProceduralSoundEngine({ contextFactory: () => ctxBaseB, seed: 424242 });
    engBaseA.unlock();
    engBaseB.unlock();
    ctxBaseA.advanceTime(1.0);
    ctxBaseB.advanceTime(1.0);

    const oscIdxA = ctxBaseA.oscillators.length;
    const oscIdxB = ctxBaseB.oscillators.length;
    expect(engBaseA.playHit({ isCrit: false, armorMitigated: false, hardness: 0.35 })).toBe(true);
    expect(
      engBaseB.playHit({ isCrit: false, armorMitigated: false, hardness: 0.35, piercedCount: 0 }),
    ).toBe(true);

    expect(ctxBaseA.oscillators.length - oscIdxA).toBe(1);
    expect(ctxBaseB.oscillators.length - oscIdxB).toBe(1);
    const baseOscA = ctxBaseA.oscillators[oscIdxA]!;
    const baseOscB = ctxBaseB.oscillators[oscIdxB]!;
    expect(baseOscA.type).toBe('triangle');
    expect(baseOscB.type).toBe('triangle');
    expect(baseOscA.frequency.ops[0]?.value).toBe(baseOscB.frequency.ops[0]?.value);
    expect(baseOscA.frequency.ops[1]?.value).toBe(baseOscB.frequency.ops[1]?.value);
    expect(baseOscA.frequency.ops[0]?.value).toBeGreaterThanOrEqual(260 * 0.95);
    expect(baseOscA.frequency.ops[0]?.value).toBeLessThanOrEqual(260 * 1.05);
    expect(baseOscA.frequency.ops[1]?.value).toBeGreaterThanOrEqual(110 * 0.95);
    expect(baseOscA.frequency.ops[1]?.value).toBeLessThanOrEqual(110 * 1.05);

    // Normal hit keeps HIT_NORMAL_THROTTLE_MS = 35ms
    ctxBaseB.advanceTime(0.02);
    expect(
      engBaseB.playHit({ isCrit: false, armorMitigated: false, hardness: 0.35, piercedCount: 0 }),
    ).toBe(false);
    ctxBaseB.advanceTime(0.016); // total 36ms >= 35ms
    expect(
      engBaseB.playHit({ isCrit: false, armorMitigated: false, hardness: 0.35, piercedCount: 0 }),
    ).toBe(true);

    // 2. Sequential 20ms-spaced lance hits via consumeSimEvents (piercedCount: 0, 1, 2, 3, 4)
    const ctx = new MockAudioContext();
    const engine = new ProceduralSoundEngine({ contextFactory: () => ctx, seed: 777123 });
    engine.unlock();
    ctx.advanceTime(1.0);

    const baseStartHzByStep: number[] = [];
    const baseEndHzByStep: number[] = [];
    const oscCountsByStep: number[] = [];

    for (let pierce = 0; pierce <= 4; pierce += 1) {
      const playedBefore = engine.getTelemetry().playedCount;
      const oscBefore = ctx.oscillators.length;

      engine.consumeSimEvents([makeHitEvent(pierce + 1, pierce, 0.35)]);

      expect(engine.getTelemetry().playedCount).toBe(playedBefore + 1);
      const stepOscs = ctx.oscillators.slice(oscBefore);
      oscCountsByStep.push(stepOscs.length);
      expect(stepOscs[0]?.type).toBe('triangle');
      baseStartHzByStep.push(stepOscs[0]?.frequency.ops[0]?.value ?? 0);
      baseEndHzByStep.push(stepOscs[0]?.frequency.ops[1]?.value ?? 0);

      ctx.advanceTime(0.02); // 20ms spacing (1600 px/s lance)
    }

    // All 5 hits played (piercedCount >= 1 not dropped by 35ms normal throttle)
    expect(oscCountsByStep).toEqual([1, 1, 2, 2, 2]);

    // Base pitch scales monotonically with 1 + Math.min(6, piercedCount) * 0.06
    for (let i = 1; i < baseStartHzByStep.length; i += 1) {
      expect(baseStartHzByStep[i]!).toBeGreaterThan(baseStartHzByStep[i - 1]!);
      expect(baseEndHzByStep[i]!).toBeGreaterThan(baseEndHzByStep[i - 1]!);
    }

    for (let pierce = 1; pierce <= 4; pierce += 1) {
      const expectedScale = 1 + pierce * 0.06;
      expect(baseStartHzByStep[pierce]!).toBeCloseTo(260 * expectedScale, 4);
      expect(baseEndHzByStep[pierce]!).toBeCloseTo(110 * expectedScale, 4);
    }

    // Dedicated hit:pierce throttle enforces 18ms minimum spacing (<18ms blocked, >=18ms allowed)
    ctx.advanceTime(0.05);
    expect(
      engine.playHit({ isCrit: false, armorMitigated: false, hardness: 0.35, piercedCount: 2 }),
    ).toBe(true);
    ctx.advanceTime(0.015); // 15ms < 18ms -> throttled
    expect(
      engine.playHit({ isCrit: false, armorMitigated: false, hardness: 0.35, piercedCount: 3 }),
    ).toBe(false);
    ctx.advanceTime(0.004); // 19ms >= 18ms -> plays
    expect(
      engine.playHit({ isCrit: false, armorMitigated: false, hardness: 0.35, piercedCount: 3 }),
    ).toBe(true);
  });

  it('adds high-Q 880*pierceScale harmonic ping for piercedCount>=2 with peak < 0.5, exponential ramp hygiene, and full node disconnect on ended', () => {
    const ctx = new MockAudioContext();
    const engine = new ProceduralSoundEngine({ contextFactory: () => ctx, seed: 90210 });
    engine.unlock();
    ctx.advanceTime(1.0);

    const pingStartHzList: number[] = [];

    for (const pierce of [2, 3, 4, 5, 6] as const) {
      const oscBefore = ctx.oscillators.length;
      const fltBefore = ctx.filters.length;
      const gainBefore = ctx.gains.length;
      const bufBefore = ctx.bufferSources.length;

      // Also test maximum hardness (1.0) at pierce=6 to verify worst-case combined peak < 0.5
      const hardness = pierce === 6 ? 1.0 : 0.35;
      engine.consumeSimEvents([makeHitEvent(pierce + 10, pierce, hardness)]);

      const oscs = ctx.oscillators.slice(oscBefore);
      const flts = ctx.filters.slice(fltBefore);
      const gains = ctx.gains.slice(gainBefore);
      const bufs = ctx.bufferSources.slice(bufBefore);

      expect(oscs.length).toBe(2);
      const pingOsc = oscs[1]!;
      const expectedScale = 1 + Math.min(6, pierce) * 0.06;
      const pingStartHz = pingOsc.frequency.ops[0]?.value ?? 0;
      expect(pingStartHz).toBeCloseTo(880 * expectedScale, 4);
      pingStartHzList.push(pingStartHz);

      // High-Q resonant filter on harmonic ping
      const maxQ = flts.reduce((m, f) => Math.max(m, f.Q.value), 0);
      expect(maxQ).toBeGreaterThanOrEqual(4.0);

      // Combined voice peak stays cleanly < 0.5 even at max pierce & max hardness
      const combinedPeak = sumVoicePeaks(gains);
      expect(combinedPeak).toBeGreaterThan(0.25);
      expect(combinedPeak).toBeLessThan(0.5);

      // Exponential ramp hygiene (>= 0.0001 then linear to 0 over 5ms)
      assertGainEnvelopeHygiene(gains);

      // Full node disconnect on ended
      ctx.triggerAllEnded();
      expect(engine.getTelemetry().activeVoices).toBe(0);
      for (const osc of oscs) {
        expect(osc.disconnectCount).toBeGreaterThanOrEqual(1);
      }
      for (const buf of bufs) {
        expect(buf.disconnectCount).toBeGreaterThanOrEqual(1);
      }
      for (const flt of flts) {
        expect(flt.disconnectCount).toBeGreaterThanOrEqual(1);
      }
      for (const gain of gains) {
        expect(gain.disconnectCount).toBeGreaterThanOrEqual(1);
      }

      ctx.advanceTime(0.02);
    }

    // Harmonic ping frequencies climb strictly monotonically across piercedCount 2..6
    for (let i = 1; i < pingStartHzList.length; i += 1) {
      expect(pingStartHzList[i]!).toBeGreaterThan(pingStartHzList[i - 1]!);
    }
    expect(pingStartHzList[0]).toBeCloseTo(880 * 1.12, 4);
    expect(pingStartHzList[4]).toBeCloseTo(880 * 1.36, 4);
  });

  it('sanitizes non-finite, negative, and overflowing piercedCount values cleanly to [0, 6]', () => {
    const ctx = new MockAudioContext();
    const engine = new ProceduralSoundEngine({ contextFactory: () => ctx, seed: 551122 });
    engine.unlock();
    ctx.advanceTime(1.0);

    // NaN, -2, -Infinity, +Infinity sanitize to 0 (normal hit: 1 triangle osc, no harmonic ping, 35ms throttle)
    for (const badVal of [Number.NaN, -2, Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY]) {
      const oscBefore = ctx.oscillators.length;
      expect(
        engine.playHit({
          isCrit: false,
          armorMitigated: false,
          hardness: 0.35,
          piercedCount: badVal,
        }),
      ).toBe(true);
      const oscs = ctx.oscillators.slice(oscBefore);
      expect(oscs.length).toBe(1);
      expect(oscs[0]?.type).toBe('triangle');
      const startHz = oscs[0]?.frequency.ops[0]?.value ?? 0;
      expect(Number.isFinite(startHz)).toBe(true);
      expect(startHz).toBeGreaterThanOrEqual(260 * 0.95);
      expect(startHz).toBeLessThanOrEqual(260 * 1.05);

      ctx.triggerAllEnded();
      ctx.advanceTime(0.04); // > 35ms normal throttle
    }

    // 999 clamps cleanly to 6 (pierceScale = 1.36, harmonic ping at 880 * 1.36 Hz)
    const oscBeforeCap = ctx.oscillators.length;
    const gainBeforeCap = ctx.gains.length;
    expect(
      engine.playHit({
        isCrit: false,
        armorMitigated: false,
        hardness: 0.35,
        piercedCount: 999,
      }),
    ).toBe(true);
    const capOscs = ctx.oscillators.slice(oscBeforeCap);
    const capGains = ctx.gains.slice(gainBeforeCap);

    expect(capOscs.length).toBe(2);
    expect(capOscs[0]?.frequency.ops[0]?.value).toBeCloseTo(260 * 1.36, 4);
    expect(capOscs[0]?.frequency.ops[1]?.value).toBeCloseTo(110 * 1.36, 4);
    expect(capOscs[1]?.frequency.ops[0]?.value).toBeCloseTo(880 * 1.36, 4);
    expect(sumVoicePeaks(capGains)).toBeLessThan(0.5);
    assertGainEnvelopeHygiene(capGains);

    ctx.triggerAllEnded();
    expect(engine.getTelemetry().activeVoices).toBe(0);
  });
});
