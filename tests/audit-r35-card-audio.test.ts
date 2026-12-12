import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ARC_CHAIN_THROTTLE_MS,
  DEPLOYABLE_FIRE_THROTTLE_MS,
  DEPLOYABLE_SPAWN_THROTTLE_MS,
  EMBER_DETONATE_THROTTLE_MS,
  GUARDRAIL_BOUNCE_THROTTLE_MS,
  MAX_VOICES,
  OVERKILL_BLAST_THROTTLE_MS,
  ProceduralSoundEngine,
  SHIELD_DISCHARGE_THROTTLE_MS,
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
import type { DeployableKind, SimEvent } from '../src/sim/types.ts';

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
      throw new RangeError(`setValueAtTime requires finite args and time >= 0, got (${value}, ${startTime})`);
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
  private readonly data: Float32Array;

  constructor(_numberOfChannels: number, length: number, sampleRate: number) {
    this.length = length;
    this.sampleRate = sampleRate;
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
    return new MockAudioBuffer(numberOfChannels, length, sampleRate);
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

function createUnlockedHarness(options: { maxVoices?: number; seed?: number; sampleRate?: number } = {}) {
  const ctx = new MockAudioContext(options.sampleRate ?? 44100);
  const engine = new ProceduralSoundEngine({
    contextFactory: () => ctx,
    maxVoices: options.maxVoices,
    seed: options.seed ?? 0x35a01,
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

function assertVoiceHygiene(
  oscs: readonly MockOscillatorNode[],
  flts: readonly MockBiquadFilterNode[],
  gains: readonly MockGainNode[],
): void {
  expect(gains.length).toBeGreaterThan(0);

  for (const osc of oscs) {
    expect(osc.frequency.ops.length).toBeGreaterThan(0);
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
    const attack = ops[1];
    expect(attack?.op).toBe('linearRampToValueAtTime');
    expect(Number.isFinite(attack?.value)).toBe(true);
    expect(attack!.value).toBeGreaterThan(0);
    const expDecay = ops[ops.length - 2];
    const tailZero = ops[ops.length - 1];
    expect(expDecay?.op).toBe('exponentialRampToValueAtTime');
    expect(expDecay!.value).toBeGreaterThanOrEqual(0.0001);
    expect(tailZero?.op).toBe('linearRampToValueAtTime');
    expect(tailZero?.value).toBe(0);
    expect(tailZero!.time).toBeGreaterThan(expDecay!.time);
    expect(tailZero!.time - expDecay!.time).toBeCloseTo(0.005, 5);
  }
}

function buildAll7CardEvents(): readonly SimEvent[] {
  return [
    {
      type: 'guardrail_bounce',
      tick: 10,
      x: 52,
      y: 420,
      side: 'left',
    },
    {
      type: 'overkill_blast',
      tick: 11,
      x: 270,
      y: 360,
      radiusPx: 135,
      damage: 42,
      hitCount: 3,
    },
    {
      type: 'ember_detonate',
      tick: 12,
      x: 290,
      y: 310,
      radiusPx: 110,
      charges: 3,
      damage: 88,
      hitCount: 4,
    },
    {
      type: 'arc_chain',
      tick: 13,
      fromX: 250,
      fromY: 320,
      toX: 330,
      toY: 280,
      damage: 34,
      viaPylon: true,
    },
    {
      type: 'shield_discharge',
      tick: 14,
      shieldSpent: 18,
      shieldRemaining: 22,
    },
    {
      type: 'deployable_spawn',
      tick: 15,
      deployableId: 7,
      kind: 'arc_pylon',
      x: 340,
      y: 500,
    },
    {
      type: 'deployable_fire',
      tick: 16,
      deployableId: 8,
      kind: 'shoulder_autocannon',
      x: 210,
      y: 790,
      targetX: 260,
      targetY: 340,
    },
  ];
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('R35-A Expansion Card Procedural Audio Engine', () => {
  it('exports all 7 exact card throttle constants', () => {
    expect(GUARDRAIL_BOUNCE_THROTTLE_MS).toBe(42);
    expect(OVERKILL_BLAST_THROTTLE_MS).toBe(65);
    expect(EMBER_DETONATE_THROTTLE_MS).toBe(75);
    expect(ARC_CHAIN_THROTTLE_MS).toBe(48);
    expect(SHIELD_DISCHARGE_THROTTLE_MS).toBe(110);
    expect(DEPLOYABLE_SPAWN_THROTTLE_MS).toBe(140);
    expect(DEPLOYABLE_FIRE_THROTTLE_MS).toBe(70);
  });

  it('synthesizes playGuardrailBounce(side?) with short crisp ping (<= 0.085s), non-fatiguing peakGain (<= 0.12), and left < undefined < right pitch offset', () => {
    const captureSide = (side?: 'left' | 'right') => {
      const { ctx, engine } = createUnlockedHarness({ seed: 0x3501 });
      const played = engine.playGuardrailBounce(side);
      expect(played).toBe(true);
      const gains = ctx.voiceGains();
      assertVoiceHygiene(ctx.oscillators, ctx.filters, gains);

      const maxDur = Math.max(...gains.map(getGainDurationSec));
      const maxLayerPeak = Math.max(...gains.map(getGainPeak));
      const sumPeak = gains.reduce((acc, g) => acc + getGainPeak(g), 0);
      expect(maxDur).toBeLessThanOrEqual(0.085 + 1e-6);
      expect(maxLayerPeak).toBeLessThanOrEqual(0.12 + 1e-6);
      expect(sumPeak).toBeLessThanOrEqual(0.12 + 1e-6);

      const startHz = ctx.oscillators[0]?.frequency.ops[0]?.value ?? 0;
      ctx.triggerAllEnded();
      expect(engine.getTelemetry().activeVoices).toBe(0);
      for (const node of ctx.allVoiceNodes) {
        expect(node.disconnectCount).toBeGreaterThanOrEqual(1);
      }
      engine.dispose();
      return startHz;
    };

    const leftHz = captureSide('left');
    const centerHz = captureSide(undefined);
    const rightHz = captureSide('right');

    expect(leftHz / centerHz).toBeCloseTo(0.96, 4);
    expect(rightHz / centerHz).toBeCloseTo(1.04, 4);
    expect(leftHz).toBeLessThan(centerHz);
    expect(centerHz).toBeLessThan(rightHz);

    // Sequential calls on the same engine preserve left < undefined < right ordering
    const { ctx, engine } = createUnlockedHarness({ seed: 0x3502 });
    const osc0 = ctx.oscillators.length;
    expect(engine.playGuardrailBounce('left')).toBe(true);
    const seqLeftHz = ctx.oscillators[osc0]?.frequency.ops[0]?.value ?? 0;

    ctx.advanceTime(0.05);
    const osc1 = ctx.oscillators.length;
    expect(engine.playGuardrailBounce()).toBe(true);
    const seqCenterHz = ctx.oscillators[osc1]?.frequency.ops[0]?.value ?? 0;

    ctx.advanceTime(0.05);
    const osc2 = ctx.oscillators.length;
    expect(engine.playGuardrailBounce('right')).toBe(true);
    const seqRightHz = ctx.oscillators[osc2]?.frequency.ops[0]?.value ?? 0;

    expect(seqLeftHz).toBeLessThan(seqCenterHz);
    expect(seqCenterHz).toBeLessThan(seqRightHz);
    engine.dispose();
  });

  it('synthesizes playOverkillBlast(radiusPx?) with smooth clamped radius scaling (40..180, default 90) and non-finite/negative safety', () => {
    const measureRadius = (radiusPx?: number) => {
      const { ctx, engine } = createUnlockedHarness({ seed: 0x3510 });
      expect(engine.playOverkillBlast(radiusPx)).toBe(true);
      const gains = ctx.voiceGains();
      assertVoiceHygiene(ctx.oscillators, ctx.filters, gains);
      const sumPeak = gains.reduce((acc, g) => acc + getGainPeak(g), 0);
      const maxDur = Math.max(...gains.map(getGainDurationSec));
      expect(sumPeak).toBeLessThan(0.5);
      expect(ctx.oscillators.length).toBeGreaterThanOrEqual(2);
      expect(ctx.bufferSources.length).toBeGreaterThanOrEqual(1);
      ctx.triggerAllEnded();
      expect(engine.getTelemetry().activeVoices).toBe(0);
      engine.dispose();
      return { sumPeak, maxDur };
    };

    const rMin = measureRadius(40);
    const rDefault = measureRadius(undefined);
    const r90 = measureRadius(90);
    const rMax = measureRadius(180);
    const rUnder = measureRadius(5);
    const rOver = measureRadius(999);

    expect(rDefault.sumPeak).toBeCloseTo(r90.sumPeak, 6);
    expect(rDefault.maxDur).toBeCloseTo(r90.maxDur, 6);
    expect(rMin.sumPeak).toBeLessThan(r90.sumPeak);
    expect(r90.sumPeak).toBeLessThan(rMax.sumPeak);
    expect(rMin.maxDur).toBeLessThan(r90.maxDur);
    expect(r90.maxDur).toBeLessThan(rMax.maxDur);
    expect(rUnder.sumPeak).toBeCloseTo(rMin.sumPeak, 6);
    expect(rOver.sumPeak).toBeCloseTo(rMax.sumPeak, 6);

    // Non-finite inputs match exact default (90); zero and negative inputs match exact minimum (40)
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const res = measureRadius(bad);
      expect(res.sumPeak).toBeCloseTo(r90.sumPeak, 6);
      expect(res.maxDur).toBeCloseTo(r90.maxDur, 6);
    }
    for (const low of [0, -80]) {
      const res = measureRadius(low);
      expect(res.sumPeak).toBeCloseTo(rMin.sumPeak, 6);
      expect(res.maxDur).toBeCloseTo(rMin.maxDur, 6);
    }
  });

  it('synthesizes playEmberDetonate(charges?) with primer snap +14ms thermite thump + lowpass noise, charge scaling (1..4), <= 0.24 per-layer cap, and priority 2 vs 3', () => {
    const measureCharges = (charges?: number) => {
      const { ctx, engine } = createUnlockedHarness({ seed: 0x3520 });
      expect(engine.playEmberDetonate(charges)).toBe(true);
      const gains = ctx.voiceGains();
      assertVoiceHygiene(ctx.oscillators, ctx.filters, gains);

      // Verify primer snap at t0 and delayed (+14ms) deep thermite thump + lowpass noise
      expect(ctx.oscillators.length).toBeGreaterThanOrEqual(2);
      expect(ctx.bufferSources.length).toBeGreaterThanOrEqual(1);
      const primerStart = ctx.oscillators[0]!.startedAt!;
      const thumpStart = ctx.oscillators[1]!.startedAt!;
      expect(thumpStart - primerStart).toBeCloseTo(0.014, 4);

      const hasLowpass = ctx.filters.some((f) => f.type === 'lowpass');
      expect(hasLowpass).toBe(true);

      const maxLayerPeak = Math.max(...gains.map(getGainPeak));
      const sumPeak = gains.reduce((acc, g) => acc + getGainPeak(g), 0);
      const maxDur = Math.max(...gains.map(getGainDurationSec));
      const thumpStartHz = ctx.oscillators[1]!.frequency.ops[0]!.value;

      expect(maxLayerPeak).toBeLessThanOrEqual(0.24 + 1e-6);
      expect(sumPeak).toBeLessThan(0.5);

      ctx.triggerAllEnded();
      expect(engine.getTelemetry().activeVoices).toBe(0);
      engine.dispose();
      return { sumPeak, maxDur, thumpStartHz };
    };

    const cDefault = measureCharges(undefined);
    const c1 = measureCharges(1);
    const c2 = measureCharges(2);
    const c3 = measureCharges(3);
    const c4 = measureCharges(4);
    const cOver = measureCharges(99);

    expect(cDefault.sumPeak).toBeCloseTo(c1.sumPeak, 6);
    expect(c1.sumPeak).toBeLessThan(c2.sumPeak);
    expect(c2.sumPeak).toBeLessThan(c3.sumPeak);
    expect(c3.sumPeak).toBeLessThan(c4.sumPeak);
    expect(c1.maxDur).toBeLessThan(c4.maxDur);
    // Low-end weight drops fundamental pitch smoothly as charges increase
    expect(c4.thumpStartHz).toBeLessThan(c1.thumpStartHz);
    expect(cOver.sumPeak).toBeCloseTo(c4.sumPeak, 6);

    // Non-finite, zero, and negative values all match exact default/minimum (charges = 1)
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 0, -4]) {
      const res = measureCharges(bad);
      expect(res.sumPeak).toBeCloseTo(c1.sumPeak, 6);
      expect(res.maxDur).toBeCloseTo(c1.maxDur, 6);
      expect(res.thumpStartHz).toBeCloseTo(c1.thumpStartHz, 6);
    }

    // Priority check under maxVoices = 1:
    // charges = 1 => priority 2 (cannot preempt priority-2 guardrail bounce)
    const h1 = createUnlockedHarness({ maxVoices: 1, seed: 0x3521 });
    expect(h1.engine.playGuardrailBounce('left')).toBe(true);
    expect(h1.engine.playEmberDetonate(1)).toBe(false);
    // charges = 2 => priority 3 (preempts priority-2 guardrail bounce!)
    expect(h1.engine.playEmberDetonate(2)).toBe(true);
    // priority-3 overheat cannot be preempted by charges = 4 (equal priority 3)
    h1.ctx.triggerAllEnded();
    h1.ctx.advanceTime(0.2);
    expect(h1.engine.playOverheat(true)).toBe(true);
    expect(h1.engine.playEmberDetonate(4)).toBe(false);
    h1.engine.dispose();
  });

  it('synthesizes playArcChain(viaPylon?) with unmistakably distinct lower Tesla harmonic hum oscillator when viaPylon === true', () => {
    const hDirect = createUnlockedHarness({ seed: 0x3530 });
    expect(hDirect.engine.playArcChain(false)).toBe(true);
    assertVoiceHygiene(
      hDirect.ctx.oscillators,
      hDirect.ctx.filters,
      hDirect.ctx.voiceGains(),
    );
    const directOscCount = hDirect.ctx.oscillators.length;
    const directMinStartHz = Math.min(
      ...hDirect.ctx.oscillators.map((o) => o.frequency.ops[0]?.value ?? 99999),
    );
    const directSumPeak = hDirect.ctx.voiceGains().reduce((acc, g) => acc + getGainPeak(g), 0);
    expect(directSumPeak).toBeLessThan(0.5);

    const hPylon = createUnlockedHarness({ seed: 0x3530 });
    expect(hPylon.engine.playArcChain(true)).toBe(true);
    assertVoiceHygiene(
      hPylon.ctx.oscillators,
      hPylon.ctx.filters,
      hPylon.ctx.voiceGains(),
    );
    const pylonOscCount = hPylon.ctx.oscillators.length;
    const pylonMinStartHz = Math.min(
      ...hPylon.ctx.oscillators.map((o) => o.frequency.ops[0]?.value ?? 99999),
    );
    const pylonSumPeak = hPylon.ctx.voiceGains().reduce((acc, g) => acc + getGainPeak(g), 0);
    expect(pylonSumPeak).toBeLessThan(0.5);

    // viaPylon === true creates an extra oscillator with a far lower Tesla transformer fundamental
    expect(pylonOscCount).toBeGreaterThan(directOscCount);
    expect(pylonMinStartHz).toBeLessThan(directMinStartHz * 0.25);

    // Undefined defaults to direct (non-pylon)
    const hUndef = createUnlockedHarness({ seed: 0x3530 });
    expect(hUndef.engine.playArcChain()).toBe(true);
    expect(hUndef.ctx.oscillators.length).toBe(directOscCount);

    hDirect.engine.dispose();
    hPylon.engine.dispose();
    hUndef.engine.dispose();
  });

  it('synthesizes playShieldDischarge(shieldSpent?) with capacitive ascending surge + chime + hiss, priority 3, clamped scaling (1..30, default 10), and non-finite safety', () => {
    const measureSpent = (shieldSpent?: number) => {
      const { ctx, engine } = createUnlockedHarness({ seed: 0x3540 });
      expect(engine.playShieldDischarge(shieldSpent)).toBe(true);
      const gains = ctx.voiceGains();
      assertVoiceHygiene(ctx.oscillators, ctx.filters, gains);

      // Ascending surge & chime oscillators + filtered release hiss
      expect(ctx.oscillators.length).toBeGreaterThanOrEqual(2);
      expect(ctx.bufferSources.length).toBeGreaterThanOrEqual(1);
      const ascendingOscs = ctx.oscillators.filter((o) => {
        const s = o.frequency.ops[0]?.value ?? 0;
        const e = o.frequency.ops[o.frequency.ops.length - 1]?.value ?? 0;
        return e > s;
      });
      expect(ascendingOscs.length).toBeGreaterThanOrEqual(2);

      const sumPeak = gains.reduce((acc, g) => acc + getGainPeak(g), 0);
      const maxDur = Math.max(...gains.map(getGainDurationSec));
      expect(sumPeak).toBeLessThan(0.5);

      ctx.triggerAllEnded();
      expect(engine.getTelemetry().activeVoices).toBe(0);
      engine.dispose();
      return { sumPeak, maxDur };
    };

    const sMin = measureSpent(1);
    const sDef = measureSpent(undefined);
    const s10 = measureSpent(10);
    const sMax = measureSpent(30);
    const sUnder = measureSpent(0.1);
    const sOver = measureSpent(250);

    expect(sDef.sumPeak).toBeCloseTo(s10.sumPeak, 6);
    expect(sMin.sumPeak).toBeLessThan(s10.sumPeak);
    expect(s10.sumPeak).toBeLessThan(sMax.sumPeak);
    expect(sMin.maxDur).toBeLessThan(sMax.maxDur);
    expect(sUnder.sumPeak).toBeCloseTo(sMin.sumPeak, 6);
    expect(sOver.sumPeak).toBeCloseTo(sMax.sumPeak, 6);

    // Non-finite values match exact default (10); zero and negative values match exact minimum (1)
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const res = measureSpent(bad);
      expect(res.sumPeak).toBeCloseTo(s10.sumPeak, 6);
      expect(res.maxDur).toBeCloseTo(s10.maxDur, 6);
    }
    for (const low of [0, -15]) {
      const res = measureSpent(low);
      expect(res.sumPeak).toBeCloseTo(sMin.sumPeak, 6);
      expect(res.maxDur).toBeCloseTo(sMin.maxDur, 6);
    }

    // Priority 3 preempts priority-2 voice
    const h = createUnlockedHarness({ maxVoices: 1, seed: 0x3541 });
    expect(h.engine.playArcChain(false)).toBe(true);
    expect(h.engine.playShieldDischarge(15)).toBe(true);
    h.engine.dispose();
  });

  it('synthesizes distinct soundscapes in playDeployableSpawn(kind?) for arc_pylon vs shoulder_autocannon (and default)', () => {
    const captureSpawn = (kind?: DeployableKind) => {
      const { ctx, engine } = createUnlockedHarness({ seed: 0x3550 });
      expect(engine.playDeployableSpawn(kind)).toBe(true);
      const gains = ctx.voiceGains();
      assertVoiceHygiene(ctx.oscillators, ctx.filters, gains);
      const sumPeak = gains.reduce((acc, g) => acc + getGainPeak(g), 0);
      expect(sumPeak).toBeLessThan(0.5);

      const shapes = ctx.oscillators.map((o) => o.type);
      const ascendingCount = ctx.oscillators.filter((o) => {
        const s = o.frequency.ops[0]?.value ?? 0;
        const e = o.frequency.ops[o.frequency.ops.length - 1]?.value ?? 0;
        return e > s;
      }).length;
      const descendingCount = ctx.oscillators.filter((o) => {
        const s = o.frequency.ops[0]?.value ?? 0;
        const e = o.frequency.ops[o.frequency.ops.length - 1]?.value ?? 0;
        return e < s;
      }).length;
      const filterTypes = ctx.filters.map((f) => f.type);
      const startOffsets = ctx.oscillators.map((o) => (o.startedAt ?? 0) - 1.0);

      ctx.triggerAllEnded();
      expect(engine.getTelemetry().activeVoices).toBe(0);
      engine.dispose();
      return { shapes, ascendingCount, descendingCount, filterTypes, startOffsets };
    };

    const pylon = captureSpawn('arc_pylon');
    const cannon = captureSpawn('shoulder_autocannon');
    const fallback = captureSpawn(undefined);

    // arc_pylon: rising coil hum + harmonic shimmer + highpass corona hiss
    expect(pylon.ascendingCount).toBeGreaterThanOrEqual(2);
    expect(pylon.descendingCount).toBe(0);
    expect(pylon.filterTypes).toContain('highpass');

    // shoulder_autocannon (and default): descending steel clamp thud + dual staggered metallic latch clicks
    expect(cannon.descendingCount).toBeGreaterThanOrEqual(3);
    expect(cannon.shapes).toEqual(fallback.shapes);
    expect(cannon.shapes).not.toEqual(pylon.shapes);
    // Verify staggered dual-latch click timing on shoulder_autocannon
    expect(cannon.startOffsets[1]!).toBeGreaterThan(cannon.startOffsets[0]!);
    expect(cannon.startOffsets[2]!).toBeGreaterThan(cannon.startOffsets[1]!);
  });

  it('synthesizes quiet compact playDeployableFire(kind?) (peakGain <= 0.09, <= 0.055s) with priority-1 non-preemption under full MAX_VOICES pool', () => {
    const captureFire = (kind?: DeployableKind) => {
      const { ctx, engine } = createUnlockedHarness({ seed: 0x3560 });
      expect(engine.playDeployableFire(kind)).toBe(true);
      const gains = ctx.voiceGains();
      assertVoiceHygiene(ctx.oscillators, ctx.filters, gains);

      const maxDur = Math.max(...gains.map(getGainDurationSec));
      const maxLayerPeak = Math.max(...gains.map(getGainPeak));
      const sumPeak = gains.reduce((acc, g) => acc + getGainPeak(g), 0);
      const startHz = ctx.oscillators[0]?.frequency.ops[0]?.value ?? 0;

      expect(maxDur).toBeLessThanOrEqual(0.055 + 1e-6);
      expect(maxLayerPeak).toBeLessThanOrEqual(0.09 + 1e-6);
      expect(sumPeak).toBeLessThanOrEqual(0.09 + 1e-6);

      ctx.triggerAllEnded();
      expect(engine.getTelemetry().activeVoices).toBe(0);
      engine.dispose();
      return { startHz, sumPeak, maxDur };
    };

    const cannonFire = captureFire('shoulder_autocannon');
    const defaultFire = captureFire(undefined);
    const pylonFire = captureFire('arc_pylon');

    expect(defaultFire.startHz).toBeCloseTo(cannonFire.startHz, 6);
    // arc_pylon is a brighter mini-spark tick than shoulder_autocannon pneumatic pop
    expect(pylonFire.startHz).toBeGreaterThan(cannonFire.startHz * 2);

    // Priority-1 non-preemption under FULL MAX_VOICES (16) voice pool
    const hFull = createUnlockedHarness({ maxVoices: MAX_VOICES, seed: 0x3561 });
    const round0Fillers: Array<() => boolean> = [
      () => hFull.engine.playFire('ridgebreaker'),
      () => hFull.engine.playFire('ashrain'),
      () => hFull.engine.playFire('mawbore'),
      () => hFull.engine.playFire('ashlance'),
      () => hFull.engine.playFire('tidereel'),
      () => hFull.engine.playFire('cinderlob'),
      () => hFull.engine.playFire('pierce_slug'),
      () => hFull.engine.playFire('rapid_stream'),
      () => hFull.engine.playFire('breach_scatter'),
      () => hFull.engine.playFire('escalating_lance'),
      () => hFull.engine.playFire('delayed_mortar'),
      () => hFull.engine.playFire('returning_blade'),
      () => hFull.engine.playHit({ isCrit: false, armorMitigated: false }),
      () => hFull.engine.playHit({ isCrit: false, armorMitigated: true }),
      () => hFull.engine.playHit({ isCrit: false, armorMitigated: false, piercedCount: 1 }),
    ];
    for (const fn of round0Fillers) {
      expect(fn()).toBe(true);
    }
    // +42ms clears ashrain 38ms throttle while all 15 prior voices remain live (min expiry >= 85ms)
    hFull.ctx.advanceTime(0.042);
    expect(hFull.engine.playFire('ashrain')).toBe(true);
    expect(hFull.engine.getTelemetry().activeVoices).toBe(MAX_VOICES);

    const nodesBefore = hFull.ctx.allVoiceNodes.length;
    const stopSnapshot = hFull.ctx.allSources.map((s) => s.stopCalls);
    const throttledBefore = hFull.engine.getTelemetry().throttledCount;

    // Neither deployable fire variant may preempt any active voice or allocate nodes
    expect(hFull.engine.playDeployableFire('shoulder_autocannon')).toBe(false);
    expect(hFull.engine.playDeployableFire('arc_pylon')).toBe(false);
    expect(hFull.ctx.allVoiceNodes.length).toBe(nodesBefore);
    expect(hFull.engine.getTelemetry().throttledCount).toBe(throttledBefore + 2);
    expect(hFull.engine.getTelemetry().activeVoices).toBe(MAX_VOICES);
    for (let i = 0; i < stopSnapshot.length; i += 1) {
      expect(hFull.ctx.allSources[i]!.stopCalls).toBe(stopSnapshot[i]);
    }

    // Also verify priority-1 deployable_fire cannot preempt priority-1 main turret fire at maxVoices=1
    const hSingle = createUnlockedHarness({ maxVoices: 1, seed: 0x3562 });
    expect(hSingle.engine.playFire('ridgebreaker')).toBe(true);
    const turretOsc = hSingle.ctx.oscillators[0]!;
    const stopsBefore = turretOsc.stopCalls;
    expect(hSingle.engine.playDeployableFire('shoulder_autocannon')).toBe(false);
    expect(turretOsc.stopCalls).toBe(stopsBefore);
    expect(turretOsc.disconnectCount).toBe(0);

    hFull.engine.dispose();
    hSingle.engine.dispose();
  });

  it('dispatches all 7 Batch 1 expansion card SimEvents through consumeSimEvents()', () => {
    const { ctx, engine } = createUnlockedHarness({ seed: 0x3570 });

    const bounceSpy = vi.spyOn(engine, 'playGuardrailBounce');
    const overkillSpy = vi.spyOn(engine, 'playOverkillBlast');
    const emberSpy = vi.spyOn(engine, 'playEmberDetonate');
    const arcSpy = vi.spyOn(engine, 'playArcChain');
    const shieldSpy = vi.spyOn(engine, 'playShieldDischarge');
    const spawnSpy = vi.spyOn(engine, 'playDeployableSpawn');
    const fireSpy = vi.spyOn(engine, 'playDeployableFire');

    const events = buildAll7CardEvents();
    engine.consumeSimEvents(events);

    expect(bounceSpy).toHaveBeenCalledTimes(1);
    expect(bounceSpy).toHaveBeenCalledWith('left');
    expect(overkillSpy).toHaveBeenCalledTimes(1);
    expect(overkillSpy).toHaveBeenCalledWith(135);
    expect(emberSpy).toHaveBeenCalledTimes(1);
    expect(emberSpy).toHaveBeenCalledWith(3);
    expect(arcSpy).toHaveBeenCalledTimes(1);
    expect(arcSpy).toHaveBeenCalledWith(true);
    expect(shieldSpy).toHaveBeenCalledTimes(1);
    expect(shieldSpy).toHaveBeenCalledWith(18);
    expect(spawnSpy).toHaveBeenCalledTimes(1);
    expect(spawnSpy).toHaveBeenCalledWith('arc_pylon');
    expect(fireSpy).toHaveBeenCalledTimes(1);
    expect(fireSpy).toHaveBeenCalledWith('shoulder_autocannon');

    const telemetry = engine.getTelemetry();
    expect(telemetry.playedCount).toBe(7);
    expect(telemetry.activeVoices).toBe(7);
    assertVoiceHygiene(ctx.oscillators, ctx.filters, ctx.voiceGains());

    ctx.triggerAllEnded();
    expect(engine.getTelemetry().activeVoices).toBe(0);
    for (const node of ctx.allVoiceNodes) {
      expect(node.disconnectCount).toBeGreaterThanOrEqual(1);
    }
    engine.dispose();
  });

  it('enforces throttle-first zero-node rejection, muted/locked/disposed gating, zero Set iterators, and voice-pool cleanup across all 7 methods', () => {
    // 1. Throttle-first zero-node rejection for every single method
    const cases: ReadonlyArray<{
      readonly name: string;
      readonly throttleMs: number;
      readonly invoke: (eng: ProceduralSoundEngine) => boolean;
    }> = [
      { name: 'guardrail_bounce', throttleMs: GUARDRAIL_BOUNCE_THROTTLE_MS, invoke: (e) => e.playGuardrailBounce('right') },
      { name: 'overkill_blast', throttleMs: OVERKILL_BLAST_THROTTLE_MS, invoke: (e) => e.playOverkillBlast(120) },
      { name: 'ember_detonate', throttleMs: EMBER_DETONATE_THROTTLE_MS, invoke: (e) => e.playEmberDetonate(2) },
      { name: 'arc_chain', throttleMs: ARC_CHAIN_THROTTLE_MS, invoke: (e) => e.playArcChain(true) },
      { name: 'shield_discharge', throttleMs: SHIELD_DISCHARGE_THROTTLE_MS, invoke: (e) => e.playShieldDischarge(12) },
      { name: 'deployable_spawn', throttleMs: DEPLOYABLE_SPAWN_THROTTLE_MS, invoke: (e) => e.playDeployableSpawn('arc_pylon') },
      { name: 'deployable_fire', throttleMs: DEPLOYABLE_FIRE_THROTTLE_MS, invoke: (e) => e.playDeployableFire('shoulder_autocannon') },
    ];

    for (const c of cases) {
      const { ctx, engine } = createUnlockedHarness({ seed: 0x3580 });
      expect(c.invoke(engine)).toBe(true);
      const nodesAfterFirst = ctx.allVoiceNodes.length;
      const throttledBefore = engine.getTelemetry().throttledCount;

      // Spam inside throttle window: must return false and allocate ZERO Web Audio nodes
      const stepSec = Math.max(0.001, (c.throttleMs - 8) / 1000 / 5);
      for (let i = 0; i < 5; i += 1) {
        ctx.advanceTime(stepSec);
        expect(c.invoke(engine)).toBe(false);
      }
      expect(ctx.allVoiceNodes.length).toBe(nodesAfterFirst);
      expect(engine.getTelemetry().throttledCount).toBe(throttledBefore + 5);

      // Advance past throttle window: plays cleanly again
      ctx.advanceTime(c.throttleMs / 1000 + 0.005);
      expect(c.invoke(engine)).toBe(true);
      expect(ctx.allVoiceNodes.length).toBeGreaterThan(nodesAfterFirst);

      // dispose() stops & disconnects 100% of voice nodes while active
      engine.dispose();
      expect(engine.getTelemetry().activeVoices).toBe(0);
      for (const node of ctx.allVoiceNodes) {
        expect(node.disconnectCount).toBeGreaterThanOrEqual(1);
      }
      // Post-dispose calls allocate zero nodes and return false
      const nodesAfterDispose = ctx.allVoiceNodes.length;
      expect(c.invoke(engine)).toBe(false);
      expect(ctx.allVoiceNodes.length).toBe(nodesAfterDispose);
    }

    // 2. Locked (pre-unlock), muted, and zero masterVolume allocate ZERO Web Audio nodes
    const lockedCtx = new MockAudioContext();
    const lockedEngine = new ProceduralSoundEngine({ contextFactory: () => lockedCtx, seed: 0x3581 });
    for (const c of cases) {
      expect(c.invoke(lockedEngine)).toBe(false);
    }
    lockedEngine.consumeSimEvents(buildAll7CardEvents());
    expect(lockedCtx.allVoiceNodes.length).toBe(0);

    lockedEngine.unlock();
    lockedCtx.markGraphInitialized();
    lockedEngine.setMuted(true);
    for (const c of cases) {
      expect(c.invoke(lockedEngine)).toBe(false);
    }
    lockedEngine.consumeSimEvents(buildAll7CardEvents());
    expect(lockedCtx.allVoiceNodes.length).toBe(0);

    lockedEngine.setMuted(false);
    lockedEngine.setMasterVolume(0);
    for (const c of cases) {
      expect(c.invoke(lockedEngine)).toBe(false);
    }
    expect(lockedCtx.allVoiceNodes.length).toBe(0);
    lockedEngine.dispose();

    // 3. Heavy storm stays within MAX_VOICES and allocates zero Set iterators
    const { ctx: stormCtx, engine: stormEngine } = createUnlockedHarness({ seed: 0x3582 });
    const events = buildAll7CardEvents();
    const iterSpy = vi.spyOn(Set.prototype, Symbol.iterator);
    const valuesSpy = vi.spyOn(Set.prototype, 'values');

    for (let step = 0; step < 80; step += 1) {
      stormCtx.advanceTime(0.016);
      stormEngine.consumeSimEvents(events);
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

  it('coalesces same-tick multi-event Batch 1 card bursts (including arc_pylon precedence) and preserves rngState on throttled/pool-full calls', () => {
    // 1. Same-tick multi-event coalescing across all 7 Batch 1 card events
    const { ctx, engine } = createUnlockedHarness({ seed: 0x3590 });
    const bounceSpy = vi.spyOn(engine, 'playGuardrailBounce');
    const overkillSpy = vi.spyOn(engine, 'playOverkillBlast');
    const emberSpy = vi.spyOn(engine, 'playEmberDetonate');
    const arcSpy = vi.spyOn(engine, 'playArcChain');
    const shieldSpy = vi.spyOn(engine, 'playShieldDischarge');
    const spawnSpy = vi.spyOn(engine, 'playDeployableSpawn');
    const fireSpy = vi.spyOn(engine, 'playDeployableFire');

    engine.consumeSimEvents([
      { type: 'guardrail_bounce', tick: 1, x: 52, y: 400, side: undefined as unknown as 'left' },
      { type: 'guardrail_bounce', tick: 1, x: 488, y: 400, side: 'right' },
      { type: 'guardrail_bounce', tick: 1, x: 52, y: 400, side: 'left' },
      { type: 'overkill_blast', tick: 1, x: 270, y: 360, radiusPx: Number.NaN, damage: 30, hitCount: 2 },
      { type: 'overkill_blast', tick: 1, x: 270, y: 360, radiusPx: 75, damage: 40, hitCount: 3 },
      { type: 'overkill_blast', tick: 1, x: 270, y: 360, radiusPx: 165, damage: 60, hitCount: 5 },
      { type: 'overkill_blast', tick: 1, x: 270, y: 360, radiusPx: 110, damage: 45, hitCount: 4 },
      { type: 'ember_detonate', tick: 1, x: 290, y: 310, radiusPx: 110, charges: 1, damage: 40, hitCount: 2 },
      { type: 'ember_detonate', tick: 1, x: 290, y: 310, radiusPx: 110, charges: Number.POSITIVE_INFINITY, damage: 40, hitCount: 2 },
      { type: 'ember_detonate', tick: 1, x: 290, y: 310, radiusPx: 110, charges: 4, damage: 120, hitCount: 5 },
      { type: 'ember_detonate', tick: 1, x: 290, y: 310, radiusPx: 110, charges: 2, damage: 60, hitCount: 3 },
      { type: 'arc_chain', tick: 1, fromX: 250, fromY: 320, toX: 330, toY: 280, damage: 24, viaPylon: false },
      { type: 'arc_chain', tick: 1, fromX: 250, fromY: 320, toX: 330, toY: 280, damage: 34, viaPylon: true },
      { type: 'shield_discharge', tick: 1, shieldSpent: 6, shieldRemaining: 24 },
      { type: 'shield_discharge', tick: 1, shieldSpent: Number.NaN, shieldRemaining: 20 },
      { type: 'shield_discharge', tick: 1, shieldSpent: 26, shieldRemaining: 4 },
      { type: 'shield_discharge', tick: 1, shieldSpent: 12, shieldRemaining: 0 },
      { type: 'deployable_spawn', tick: 1, deployableId: 1, kind: 'shoulder_autocannon', x: 200, y: 780 },
      { type: 'deployable_spawn', tick: 1, deployableId: 2, kind: 'arc_pylon', x: 340, y: 500 },
      { type: 'deployable_spawn', tick: 1, deployableId: 3, kind: 'shoulder_autocannon', x: 220, y: 780 },
      { type: 'deployable_fire', tick: 1, deployableId: 1, kind: 'shoulder_autocannon', x: 200, y: 780, targetX: 260, targetY: 340 },
      { type: 'deployable_fire', tick: 1, deployableId: 2, kind: 'arc_pylon', x: 340, y: 500, targetX: 260, targetY: 340 },
      { type: 'deployable_fire', tick: 1, deployableId: 3, kind: 'shoulder_autocannon', x: 220, y: 780, targetX: 260, targetY: 340 },
    ]);

    expect(bounceSpy).toHaveBeenCalledTimes(1);
    expect(bounceSpy).toHaveBeenCalledWith('right');
    expect(overkillSpy).toHaveBeenCalledTimes(1);
    expect(overkillSpy).toHaveBeenCalledWith(165);
    expect(emberSpy).toHaveBeenCalledTimes(1);
    expect(emberSpy).toHaveBeenCalledWith(4);
    expect(arcSpy).toHaveBeenCalledTimes(1);
    expect(arcSpy).toHaveBeenCalledWith(true);
    expect(shieldSpy).toHaveBeenCalledTimes(1);
    expect(shieldSpy).toHaveBeenCalledWith(26);
    expect(spawnSpy).toHaveBeenCalledTimes(1);
    expect(spawnSpy).toHaveBeenCalledWith('arc_pylon');
    expect(fireSpy).toHaveBeenCalledTimes(1);
    expect(fireSpy).toHaveBeenCalledWith('arc_pylon');
    expect(engine.getTelemetry().playedCount).toBe(7);
    assertVoiceHygiene(ctx.oscillators, ctx.filters, ctx.voiceGains());
    engine.dispose();

    // 2. rngState preservation across throttled AND pool-full calls for all 7 Batch 1 card methods
    const cases: ReadonlyArray<{
      readonly name: string;
      readonly throttleMs: number;
      readonly invoke: (eng: ProceduralSoundEngine) => boolean;
    }> = [
      { name: 'guardrail_bounce', throttleMs: GUARDRAIL_BOUNCE_THROTTLE_MS, invoke: (e) => e.playGuardrailBounce('left') },
      { name: 'overkill_blast', throttleMs: OVERKILL_BLAST_THROTTLE_MS, invoke: (e) => e.playOverkillBlast(120) },
      { name: 'ember_detonate', throttleMs: EMBER_DETONATE_THROTTLE_MS, invoke: (e) => e.playEmberDetonate(2) },
      { name: 'arc_chain', throttleMs: ARC_CHAIN_THROTTLE_MS, invoke: (e) => e.playArcChain(true) },
      { name: 'shield_discharge', throttleMs: SHIELD_DISCHARGE_THROTTLE_MS, invoke: (e) => e.playShieldDischarge(15) },
      { name: 'deployable_spawn', throttleMs: DEPLOYABLE_SPAWN_THROTTLE_MS, invoke: (e) => e.playDeployableSpawn('arc_pylon') },
      { name: 'deployable_fire', throttleMs: DEPLOYABLE_FIRE_THROTTLE_MS, invoke: (e) => e.playDeployableFire('shoulder_autocannon') },
    ];

    for (const c of cases) {
      const spammed = createUnlockedHarness({ seed: 0x3591 });
      const clean = createUnlockedHarness({ seed: 0x3591 });
      expect(c.invoke(spammed.engine)).toBe(true);
      expect(c.invoke(clean.engine)).toBe(true);

      for (let i = 0; i < 4; i += 1) {
        spammed.ctx.advanceTime(0.004);
        expect(c.invoke(spammed.engine)).toBe(false);
      }

      const nextT = 1.0 + c.throttleMs / 1000 + 0.02;
      spammed.ctx.currentTime = nextT;
      clean.ctx.currentTime = nextT;
      const sOsc = spammed.ctx.oscillators.length;
      const cOsc = clean.ctx.oscillators.length;
      const sBuf = spammed.ctx.bufferSources.length;
      const cBuf = clean.ctx.bufferSources.length;
      expect(c.invoke(spammed.engine)).toBe(true);
      expect(c.invoke(clean.engine)).toBe(true);
      expect(spammed.ctx.oscillators[sOsc]!.frequency.ops[0]!.value).toBe(
        clean.ctx.oscillators[cOsc]!.frequency.ops[0]!.value,
      );
      expect(spammed.ctx.bufferSources[sBuf]!.startedOffset).toBe(
        clean.ctx.bufferSources[cBuf]!.startedOffset,
      );
      spammed.engine.dispose();
      clean.engine.dispose();
    }

    // Pool-full rejection preserves rngState across all 7 methods
    const full = createUnlockedHarness({ maxVoices: 1, seed: 0x3592 });
    const ref = createUnlockedHarness({ maxVoices: 1, seed: 0x3592 });
    expect(full.engine.playBossSpawn()).toBe(true);
    expect(ref.engine.playBossSpawn()).toBe(true);
    for (const c of cases) {
      expect(c.invoke(full.engine)).toBe(false);
    }
    full.ctx.triggerAllEnded();
    ref.ctx.triggerAllEnded();
    full.ctx.advanceTime(0.5);
    ref.ctx.advanceTime(0.5);
    const fOsc = full.ctx.oscillators.length;
    const rOsc = ref.ctx.oscillators.length;
    expect(full.engine.playOverkillBlast(110)).toBe(true);
    expect(ref.engine.playOverkillBlast(110)).toBe(true);
    expect(full.ctx.oscillators[fOsc]!.frequency.ops[0]!.value).toBe(
      ref.ctx.oscillators[rOsc]!.frequency.ops[0]!.value,
    );
    full.engine.dispose();
    ref.engine.dispose();
  });
});
