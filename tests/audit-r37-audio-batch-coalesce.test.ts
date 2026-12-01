import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MAX_VOICES, ProceduralSoundEngine } from '../src/audio/soundEngine.ts';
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
  ArcChainEvent,
  BulwarkSlamEvent,
  DeployableFireEvent,
  DeployableKind,
  DeployableSpawnEvent,
  EmberDetonateEvent,
  FuelAirBlastEvent,
  GuardrailBounceEvent,
  OverkillBlastEvent,
  QuenchConeEvent,
  ShieldDischargeEvent,
  SimEvent,
} from '../src/sim/types.ts';

type ParamOpKind =
  | 'setValueAtTime'
  | 'linearRampToValueAtTime'
  | 'exponentialRampToValueAtTime'
  | 'cancelScheduledValues';

interface ParamOpRecord {
  readonly op: ParamOpKind;
  readonly value: number;
  readonly time: number;
}

class MockAudioParam implements AudioParamLike {
  value: number;
  readonly ops: ParamOpRecord[] = [];
  private lastScheduledValue: number;

  constructor(initialValue: number) {
    this.value = initialValue;
    this.lastScheduledValue = initialValue;
  }

  setValueAtTime(value: number, startTime: number): void {
    if (!Number.isFinite(value) || !Number.isFinite(startTime)) {
      throw new RangeError(`setValueAtTime requires finite args, got (${value}, ${startTime})`);
    }
    this.value = value;
    this.lastScheduledValue = value;
    this.ops.push({ op: 'setValueAtTime', value, time: startTime });
  }

  linearRampToValueAtTime(value: number, endTime: number): void {
    if (!Number.isFinite(value) || !Number.isFinite(endTime)) {
      throw new RangeError(`linearRampToValueAtTime requires finite args, got (${value}, ${endTime})`);
    }
    this.value = value;
    this.lastScheduledValue = value;
    this.ops.push({ op: 'linearRampToValueAtTime', value, time: endTime });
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
    this.value = value;
    this.lastScheduledValue = value;
    this.ops.push({ op: 'exponentialRampToValueAtTime', value, time: endTime });
  }

  cancelScheduledValues(cancelTime: number): void {
    this.ops.push({ op: 'cancelScheduledValues', value: 0, time: cancelTime });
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

class MockCompressorNode extends MockAudioNode implements DynamicsCompressorNodeLike {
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
  readonly disconnectCount: number;
  triggerEnded(): void;
}

class MockOscillatorNode extends MockAudioNode implements OscillatorNodeLike, TriggerableSource {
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

class MockBufferSourceNode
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
  readonly sampleRate = 44100;
  readonly destination = new MockAudioNode();
  readonly oscillators: MockOscillatorNode[] = [];
  readonly gains: MockGainNode[] = [];
  readonly filters: MockBiquadFilterNode[] = [];
  readonly bufferSources: MockBufferSourceNode[] = [];
  readonly allSources: TriggerableSource[] = [];
  readonly allVoiceNodes: MockAudioNode[] = [];
  private graphInitGainCount = 0;
  private bufferCount = 0;

  markGraphInitialized(): void {
    this.graphInitGainCount = this.gains.length;
    this.allVoiceNodes.length = 0;
  }

  voiceGains(): readonly MockGainNode[] {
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

  createOscillator(): MockOscillatorNode {
    const node = new MockOscillatorNode();
    this.oscillators.push(node);
    this.allSources.push(node);
    this.allVoiceNodes.push(node);
    return node;
  }

  createGain(): MockGainNode {
    const node = new MockGainNode();
    this.gains.push(node);
    this.allVoiceNodes.push(node);
    return node;
  }

  createBiquadFilter(): MockBiquadFilterNode {
    const node = new MockBiquadFilterNode();
    this.filters.push(node);
    this.allVoiceNodes.push(node);
    return node;
  }

  createBuffer(_channels: number, length: number, sampleRate: number): MockAudioBuffer {
    const kind: 'white' | 'pink' = this.bufferCount === 0 ? 'white' : 'pink';
    this.bufferCount += 1;
    return new MockAudioBuffer(length, sampleRate, kind);
  }

  createBufferSource(): MockBufferSourceNode {
    const node = new MockBufferSourceNode();
    this.bufferSources.push(node);
    this.allSources.push(node);
    this.allVoiceNodes.push(node);
    return node;
  }

  createDynamicsCompressor(): MockCompressorNode {
    return new MockCompressorNode();
  }
}

interface FilterSnapshot {
  readonly type: BiquadFilterType;
  readonly qOps: readonly ParamOpRecord[];
  readonly freqOps: readonly ParamOpRecord[];
}

interface OscSnapshot {
  readonly type: OscillatorType;
  readonly startedAt: number | null;
  readonly stoppedAt: number | null;
  readonly freqOps: readonly ParamOpRecord[];
  readonly filter: FilterSnapshot | null;
  readonly gainOps: readonly ParamOpRecord[] | null;
}

interface NoiseSnapshot {
  readonly color: 'white' | 'pink' | null;
  readonly startedAt: number | null;
  readonly startedOffset: number | undefined;
  readonly stoppedAt: number | null;
  readonly filter: FilterSnapshot | null;
  readonly gainOps: readonly ParamOpRecord[] | null;
}

interface AcousticSnapshot {
  readonly oscs: readonly OscSnapshot[];
  readonly noises: readonly NoiseSnapshot[];
}

function createHarness(options: { seed?: number; maxVoices?: number } = {}) {
  const ctx = new MockAudioContext();
  const engine = new ProceduralSoundEngine({
    contextFactory: () => ctx,
    seed: options.seed ?? 0x37d01,
    maxVoices: options.maxVoices,
  });
  engine.unlock();
  ctx.markGraphInitialized();
  return { ctx, engine };
}

function snapFilter(node: MockAudioNode): FilterSnapshot | null {
  const first = node.connections[0];
  if (first instanceof MockBiquadFilterNode) {
    return {
      type: first.type,
      qOps: first.Q.ops,
      freqOps: first.frequency.ops,
    };
  }
  return null;
}

function snapGain(node: MockAudioNode): readonly ParamOpRecord[] | null {
  const first = node.connections[0];
  if (first instanceof MockGainNode) {
    return first.gain.ops;
  }
  if (first instanceof MockBiquadFilterNode) {
    const next = first.connections[0];
    if (next instanceof MockGainNode) {
      return next.gain.ops;
    }
  }
  return null;
}

function captureSnapshot(ctx: MockAudioContext): AcousticSnapshot {
  return {
    oscs: ctx.oscillators.map((osc) => ({
      type: osc.type,
      startedAt: osc.startedAt,
      stoppedAt: osc.stoppedAt,
      freqOps: osc.frequency.ops,
      filter: snapFilter(osc),
      gainOps: snapGain(osc),
    })),
    noises: ctx.bufferSources.map((src) => ({
      color: src.buffer instanceof MockAudioBuffer ? src.buffer.kind : null,
      startedAt: src.startedAt,
      startedOffset: src.startedOffset,
      stoppedAt: src.stoppedAt,
      filter: snapFilter(src),
      gainOps: snapGain(src),
    })),
  };
}

function sumPeakGain(ctx: MockAudioContext): number {
  let total = 0;
  const gains = ctx.voiceGains();
  for (let i = 0; i < gains.length; i += 1) {
    const attack = gains[i]!.gain.ops.find(
      (op) => op.op === 'linearRampToValueAtTime' && op.value > 0,
    );
    total += attack?.value ?? 0;
  }
  return total;
}

function maxDurationSec(ctx: MockAudioContext): number {
  let maxDur = 0;
  const gains = ctx.voiceGains();
  for (let i = 0; i < gains.length; i += 1) {
    const ops = gains[i]!.gain.ops;
    const first = ops[0];
    const last = ops[ops.length - 1];
    if (first && last) {
      const dur = last.time - first.time;
      if (dur > maxDur) {
        maxDur = dur;
      }
    }
  }
  return maxDur;
}

function makeArcChain(
  viaPylon: boolean,
  tick = 10,
  arcSource?: 'conductor' | 'shackle' | 'pylon',
): ArcChainEvent {
  return {
    type: 'arc_chain',
    tick,
    fromX: 200,
    fromY: 320,
    toX: 320,
    toY: 280,
    damage: 32,
    viaPylon,
    ...(arcSource !== undefined ? { arcSource } : {}),
  };
}

function makeEmberDetonate(charges: number, tick = 10): EmberDetonateEvent {
  return {
    type: 'ember_detonate',
    tick,
    x: 270,
    y: 350,
    radiusPx: 110,
    charges,
    damage: 40 * (Number.isFinite(charges) ? charges : 1),
    hitCount: 3,
  };
}

function makeOverkillBlast(radiusPx: number, tick = 10): OverkillBlastEvent {
  return {
    type: 'overkill_blast',
    tick,
    x: 270,
    y: 360,
    radiusPx,
    damage: 55,
    hitCount: 3,
  };
}

function makeShieldDischarge(shieldSpent: number, tick = 10): ShieldDischargeEvent {
  return {
    type: 'shield_discharge',
    tick,
    shieldSpent,
    shieldRemaining: 12,
  };
}

function makeQuenchCone(ventedHeat: number, tick = 10): QuenchConeEvent {
  return {
    type: 'quench_cone',
    tick,
    x: 270,
    y: 780,
    angle: -Math.PI / 2,
    rangePx: 260,
    halfAngleRad: 0.42,
    ventedHeat,
    hitCount: 4,
  };
}

function makeFuelAirBlast(radiusPx: number, tick = 10): FuelAirBlastEvent {
  return {
    type: 'fuel_air_blast',
    tick,
    x: 290,
    y: 400,
    radiusPx,
    damage: 90,
  };
}

function makeBulwarkSlam(radiusPx: number, tick = 10): BulwarkSlamEvent {
  return {
    type: 'bulwark_slam',
    tick,
    x: 270,
    y: 740,
    radiusPx,
    damage: 78,
    hitCount: 5,
  };
}

function makeGuardrailBounce(side: 'left' | 'right', tick = 10): GuardrailBounceEvent {
  return {
    type: 'guardrail_bounce',
    tick,
    x: side === 'left' ? 52 : 488,
    y: 420,
    side,
  };
}

function makeDeployableSpawn(kind: DeployableKind, tick = 10): DeployableSpawnEvent {
  return {
    type: 'deployable_spawn',
    tick,
    deployableId: kind === 'arc_pylon' ? 11 : 12,
    kind,
    x: 300,
    y: 520,
  };
}

function makeDeployableFire(kind: DeployableKind, tick = 10): DeployableFireEvent {
  return {
    type: 'deployable_fire',
    tick,
    deployableId: kind === 'arc_pylon' ? 11 : 12,
    kind,
    x: 300,
    y: 520,
    targetX: 270,
    targetY: 320,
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

afterEach(() => {
  vi.restoreAllMocks();
});

describe('R37-D Same-Tick Audio Batch Coalescing ([R39-D4])', () => {
  it('coalesces same-tick [arc_chain(viaPylon:false), arc_chain(viaPylon:true)] so the #56 220->330Hz Tesla coil hum layer is never swallowed', () => {
    const seed = 0x37d10;

    // Reference: direct playArcChain(true)
    const ref = createHarness({ seed });
    expect(ref.engine.playArcChain(true)).toBe(true);
    const refSnap = captureSnapshot(ref.ctx);
    ref.engine.dispose();

    // Direct non-pylon baseline for contrast
    const direct = createHarness({ seed });
    expect(direct.engine.playArcChain(false)).toBe(true);
    expect(direct.ctx.oscillators.length).toBe(1);
    direct.engine.dispose();

    // Bug case: same-tick viaPylon:false arrives BEFORE viaPylon:true
    const batch = createHarness({ seed });
    const arcSpy = vi.spyOn(batch.engine, 'playArcChain');
    batch.engine.consumeSimEvents([makeArcChain(false), makeArcChain(true)]);

    expect(arcSpy).toHaveBeenCalledTimes(1);
    expect(arcSpy).toHaveBeenCalledWith(true);
    expect(batch.engine.getTelemetry().playedCount).toBe(1);
    expect(batch.engine.getTelemetry().throttledCount).toBe(0);

    // Must synthesize full 3-layer Tesla arc (2 oscillators + 1 white noise) including 220->330Hz coil hum
    const batchSnap = captureSnapshot(batch.ctx);
    expect(batchSnap.oscs.length).toBe(2);
    expect(batchSnap.noises.length).toBe(1);
    const coilOsc = batchSnap.oscs[1]!;
    expect(coilOsc.type).toBe('triangle');
    const coilStartHz = coilOsc.freqOps[0]!.value;
    const coilEndHz = coilOsc.freqOps[coilOsc.freqOps.length - 1]!.value;
    expect(coilStartHz).toBeGreaterThanOrEqual(220 * 0.94);
    expect(coilStartHz).toBeLessThanOrEqual(220 * 1.06);
    expect(coilEndHz / coilStartHz).toBeCloseTo(330 / 220, 4);
    expect(coilOsc.filter?.type).toBe('bandpass');
    expect(coilOsc.filter?.qOps[0]?.value).toBeCloseTo(3.4, 4);
    expect(batchSnap).toEqual(refSnap);
    batch.engine.dispose();

    // Multi-hop mixed ordering [false, false, true, false] also coalesces to viaPylon:true
    const multi = createHarness({ seed });
    multi.engine.consumeSimEvents([
      makeArcChain(false),
      makeArcChain(false),
      makeArcChain(true),
      makeArcChain(false),
    ]);
    expect(captureSnapshot(multi.ctx)).toEqual(refSnap);
    multi.engine.dispose();

    // Pure [false, false] stays direct (1 oscillator, no Tesla coil hum)
    const pureDirect = createHarness({ seed });
    const pureSpy = vi.spyOn(pureDirect.engine, 'playArcChain');
    pureDirect.engine.consumeSimEvents([makeArcChain(false), makeArcChain(false)]);
    expect(pureSpy).toHaveBeenCalledTimes(1);
    expect(pureSpy).toHaveBeenCalledWith(false);
    expect(pureDirect.ctx.oscillators.length).toBe(1);
    pureDirect.engine.dispose();
  });

  it('routes arc_chain(arcSource:"shackle") exclusively to playPainShackleLink() without stealing card:arc_chain throttle ([R40-D3])', () => {
    const seed = 0x37d15;

    // Reference direct playPainShackleLink() acoustic snapshot
    const refShackle = createHarness({ seed });
    expect(refShackle.engine.playPainShackleLink()).toBe(true);
    const refShackleSnap = captureSnapshot(refShackle.ctx);
    refShackle.engine.dispose();

    // 1. Single arc_chain(arcSource:'shackle') dispatches ONLY playPainShackleLink(), NOT playArcChain()
    const single = createHarness({ seed });
    const shackleSpy = vi.spyOn(single.engine, 'playPainShackleLink');
    const arcSpy = vi.spyOn(single.engine, 'playArcChain');
    single.engine.consumeSimEvents([makeArcChain(false, 10, 'shackle')]);

    expect(shackleSpy).toHaveBeenCalledTimes(1);
    expect(arcSpy).not.toHaveBeenCalled();
    expect(single.engine.getTelemetry().playedCount).toBe(1);
    expect(single.engine.getTelemetry().throttledCount).toBe(0);
    expect(captureSnapshot(single.ctx)).toEqual(refShackleSnap);

    // Subsequent arc_chain(conductor) immediately after (within 10ms, < 48ms ARC_CHAIN_THROTTLE_MS) MUST NOT be throttled!
    single.ctx.currentTime += 0.01;
    single.engine.consumeSimEvents([makeArcChain(false, 11, 'conductor')]);
    expect(arcSpy).toHaveBeenCalledTimes(1);
    expect(arcSpy).toHaveBeenCalledWith(false);
    expect(single.engine.getTelemetry().playedCount).toBe(2);
    expect(single.engine.getTelemetry().throttledCount).toBe(0);
    single.engine.dispose();

    // 2. Even if viaPylon:true is stamped on a shackle event, arcSource:'shackle' stays isolated to playPainShackleLink()
    const shackleIso = createHarness({ seed });
    const isoShackleSpy = vi.spyOn(shackleIso.engine, 'playPainShackleLink');
    const isoArcSpy = vi.spyOn(shackleIso.engine, 'playArcChain');
    shackleIso.engine.consumeSimEvents([makeArcChain(true, 10, 'shackle')]);
    expect(isoShackleSpy).toHaveBeenCalledTimes(1);
    expect(isoArcSpy).not.toHaveBeenCalled();
    expect(captureSnapshot(shackleIso.ctx)).toEqual(refShackleSnap);
    shackleIso.engine.dispose();

    // 3. Same-tick [shackle, conductor(viaPylon:false), pylon(viaPylon:true)] plays BOTH playPainShackleLink() AND playArcChain(true)
    const combo = createHarness({ seed });
    const comboShackleSpy = vi.spyOn(combo.engine, 'playPainShackleLink');
    const comboArcSpy = vi.spyOn(combo.engine, 'playArcChain');
    combo.engine.consumeSimEvents([
      makeArcChain(false, 10, 'shackle'),
      makeArcChain(false, 10, 'conductor'),
      makeArcChain(true, 10, 'pylon'),
    ]);
    expect(comboShackleSpy).toHaveBeenCalledTimes(1);
    expect(comboArcSpy).toHaveBeenCalledTimes(1);
    expect(comboArcSpy).toHaveBeenCalledWith(true);
    expect(combo.engine.getTelemetry().playedCount).toBe(2);
    expect(combo.engine.getTelemetry().throttledCount).toBe(0);
    // 2 oscs (arc_chain viaPylon:true) + 2 oscs (pain_shackle_link) = 4 oscs, 2 white noise sources
    expect(combo.ctx.oscillators.length).toBe(4);
    expect(combo.ctx.bufferSources.length).toBe(2);
    // Verify the Tesla 220->330Hz coil hum AND the Q=4.0 metallic chain scrape are BOTH present
    const hasTeslaCoil = combo.ctx.oscillators.some((o) => {
      const s = o.frequency.ops[0]?.value ?? 0;
      const e = o.frequency.ops[o.frequency.ops.length - 1]?.value ?? 0;
      return o.type === 'triangle' && s >= 200 && s <= 240 && Math.abs(e / s - 1.5) < 1e-3;
    });
    const hasChainScrape = combo.ctx.filters.some(
      (f) => f.type === 'bandpass' && Math.abs(f.Q.value - 4.0) < 1e-3,
    );
    expect(hasTeslaCoil).toBe(true);
    expect(hasChainScrape).toBe(true);
    combo.engine.dispose();

    // 4. arcSource:'pylon' upgrades arcChainViaPylon to true even if viaPylon flag is false
    const pylonTag = createHarness({ seed });
    const pylonTagSpy = vi.spyOn(pylonTag.engine, 'playArcChain');
    pylonTag.engine.consumeSimEvents([
      makeArcChain(false, 10, 'conductor'),
      makeArcChain(false, 10, 'pylon'),
    ]);
    expect(pylonTagSpy).toHaveBeenCalledTimes(1);
    expect(pylonTagSpy).toHaveBeenCalledWith(true);
    expect(pylonTag.ctx.oscillators.length).toBe(2);
    pylonTag.engine.dispose();

    // 5. Multiple same-tick arcSource:'shackle' events coalesce cleanly to a single playPainShackleLink() call
    const multiShackle = createHarness({ seed });
    const multiShackleSpy = vi.spyOn(multiShackle.engine, 'playPainShackleLink');
    const multiArcSpy = vi.spyOn(multiShackle.engine, 'playArcChain');
    multiShackle.engine.consumeSimEvents([
      makeArcChain(false, 10, 'shackle'),
      makeArcChain(false, 10, 'shackle'),
      makeArcChain(false, 10, 'shackle'),
    ]);
    expect(multiShackleSpy).toHaveBeenCalledTimes(1);
    expect(multiArcSpy).not.toHaveBeenCalled();
    expect(multiShackle.engine.getTelemetry().playedCount).toBe(1);
    expect(multiShackle.engine.getTelemetry().throttledCount).toBe(0);
    expect(captureSnapshot(multiShackle.ctx)).toEqual(refShackleSnap);
    multiShackle.engine.dispose();
  });

  it('coalesces same-tick [ember_detonate(charges:1), ember_detonate(charges:4)] to full 4-charge P3 thermite boom', () => {
    const seed = 0x37d20;

    const ref4 = createHarness({ seed });
    expect(ref4.engine.playEmberDetonate(4)).toBe(true);
    const ref4Snap = captureSnapshot(ref4.ctx);
    const ref4Peak = sumPeakGain(ref4.ctx);
    const ref4Dur = maxDurationSec(ref4.ctx);
    const ref4ThumpHz = ref4.ctx.oscillators[1]!.frequency.ops[0]!.value;
    ref4.engine.dispose();

    const ref1 = createHarness({ seed });
    expect(ref1.engine.playEmberDetonate(1)).toBe(true);
    const ref1Peak = sumPeakGain(ref1.ctx);
    const ref1Dur = maxDurationSec(ref1.ctx);
    const ref1ThumpHz = ref1.ctx.oscillators[1]!.frequency.ops[0]!.value;
    ref1.engine.dispose();

    expect(ref4Peak).toBeGreaterThan(ref1Peak);
    expect(ref4Dur).toBeGreaterThan(ref1Dur);
    expect(ref4ThumpHz).toBeLessThan(ref1ThumpHz);

    // Bug case: low-ID charges:1 detonates before charges:4 in the same tick
    const batch = createHarness({ seed });
    const emberSpy = vi.spyOn(batch.engine, 'playEmberDetonate');
    batch.engine.consumeSimEvents([makeEmberDetonate(1), makeEmberDetonate(4)]);

    expect(emberSpy).toHaveBeenCalledTimes(1);
    expect(emberSpy).toHaveBeenCalledWith(4);
    expect(batch.engine.getTelemetry().playedCount).toBe(1);
    expect(batch.engine.getTelemetry().throttledCount).toBe(0);
    expect(captureSnapshot(batch.ctx)).toEqual(ref4Snap);
    batch.engine.dispose();

    // Reverse and multi-target ordering [1, 3, 2] -> 3 and [4, 1] -> 4
    const rev = createHarness({ seed });
    rev.engine.consumeSimEvents([makeEmberDetonate(4), makeEmberDetonate(1)]);
    expect(captureSnapshot(rev.ctx)).toEqual(ref4Snap);
    rev.engine.dispose();

    // Priority 3 preemption: under maxVoices=1 with active P2 voice, [charges:1, charges:4] MUST preempt as P3!
    const p3 = createHarness({ seed, maxVoices: 1 });
    expect(p3.engine.playGuardrailBounce('left')).toBe(true);
    const playedBefore = p3.engine.getTelemetry().playedCount;
    p3.engine.consumeSimEvents([makeEmberDetonate(1), makeEmberDetonate(4)]);
    expect(p3.engine.getTelemetry().playedCount).toBe(playedBefore + 1);
    expect(p3.engine.getTelemetry().activeVoices).toBe(1);
    p3.engine.dispose();
  });

  it('coalesces max-magnitude variants across overkill_blast, shield_discharge, quench_cone, fuel_air_blast, and bulwark_slam', () => {
    const cases: ReadonlyArray<{
      readonly label: string;
      readonly lowHighBatch: readonly SimEvent[];
      readonly highLowBatch: readonly SimEvent[];
      readonly invokeDirectHigh: (engine: ProceduralSoundEngine) => boolean;
      readonly invokeDirectLow: (engine: ProceduralSoundEngine) => boolean;
    }> = [
      {
        label: 'overkill_blast (60 vs 170)',
        lowHighBatch: [makeOverkillBlast(60), makeOverkillBlast(170)],
        highLowBatch: [makeOverkillBlast(170), makeOverkillBlast(60)],
        invokeDirectHigh: (e) => e.playOverkillBlast(170),
        invokeDirectLow: (e) => e.playOverkillBlast(60),
      },
      {
        label: 'shield_discharge (4 vs 28)',
        lowHighBatch: [makeShieldDischarge(4), makeShieldDischarge(28)],
        highLowBatch: [makeShieldDischarge(28), makeShieldDischarge(4)],
        invokeDirectHigh: (e) => e.playShieldDischarge(28),
        invokeDirectLow: (e) => e.playShieldDischarge(4),
      },
      {
        label: 'quench_cone (8 vs 55)',
        lowHighBatch: [makeQuenchCone(8), makeQuenchCone(55)],
        highLowBatch: [makeQuenchCone(55), makeQuenchCone(8)],
        invokeDirectHigh: (e) => e.playQuenchCone(55),
        invokeDirectLow: (e) => e.playQuenchCone(8),
      },
      {
        label: 'fuel_air_blast (70 vs 185)',
        lowHighBatch: [makeFuelAirBlast(70), makeFuelAirBlast(185)],
        highLowBatch: [makeFuelAirBlast(185), makeFuelAirBlast(70)],
        invokeDirectHigh: (e) => e.playFuelAirBlast(185),
        invokeDirectLow: (e) => e.playFuelAirBlast(70),
      },
      {
        label: 'bulwark_slam (75 vs 190)',
        lowHighBatch: [makeBulwarkSlam(75), makeBulwarkSlam(190)],
        highLowBatch: [makeBulwarkSlam(190), makeBulwarkSlam(75)],
        invokeDirectHigh: (e) => e.playBulwarkSlam(190),
        invokeDirectLow: (e) => e.playBulwarkSlam(75),
      },
    ];

    for (let i = 0; i < cases.length; i += 1) {
      const c = cases[i]!;
      const seed = 0x37d30 + i;

      const refHigh = createHarness({ seed });
      expect(c.invokeDirectHigh(refHigh.engine)).toBe(true);
      const refHighSnap = captureSnapshot(refHigh.ctx);
      const refHighPeak = sumPeakGain(refHigh.ctx);
      refHigh.engine.dispose();

      const refLow = createHarness({ seed });
      expect(c.invokeDirectLow(refLow.engine)).toBe(true);
      const refLowPeak = sumPeakGain(refLow.ctx);
      refLow.engine.dispose();

      expect(refHighPeak, `${c.label} high must exceed low peak`).toBeGreaterThan(refLowPeak);

      // Low arriving before high MUST coalesce to exact high snapshot
      const lh = createHarness({ seed });
      lh.engine.consumeSimEvents(c.lowHighBatch);
      expect(lh.engine.getTelemetry().playedCount, `${c.label} low-high playedCount`).toBe(1);
      expect(lh.engine.getTelemetry().throttledCount, `${c.label} low-high throttledCount`).toBe(0);
      expect(captureSnapshot(lh.ctx), `${c.label} low-high acoustic parity`).toEqual(refHighSnap);
      lh.engine.dispose();

      // High arriving before low MUST produce the identical high snapshot
      const hl = createHarness({ seed });
      hl.engine.consumeSimEvents(c.highLowBatch);
      expect(hl.engine.getTelemetry().playedCount, `${c.label} high-low playedCount`).toBe(1);
      expect(hl.engine.getTelemetry().throttledCount, `${c.label} high-low throttledCount`).toBe(0);
      expect(captureSnapshot(hl.ctx), `${c.label} high-low acoustic parity`).toEqual(refHighSnap);
      hl.engine.dispose();
    }
  });

  it('coalesces deployable_spawn, deployable_fire, and guardrail_bounce cleanly in same-tick batches', () => {
    const seed = 0x37d40;

    // deployable_spawn prefers arc_pylon when both spawn in same tick
    const refSpawnPylon = createHarness({ seed });
    expect(refSpawnPylon.engine.playDeployableSpawn('arc_pylon')).toBe(true);
    const refSpawnPylonSnap = captureSnapshot(refSpawnPylon.ctx);
    refSpawnPylon.engine.dispose();

    const spawnBatch = createHarness({ seed });
    const spawnSpy = vi.spyOn(spawnBatch.engine, 'playDeployableSpawn');
    spawnBatch.engine.consumeSimEvents([
      makeDeployableSpawn('shoulder_autocannon'),
      makeDeployableSpawn('arc_pylon'),
    ]);
    expect(spawnSpy).toHaveBeenCalledTimes(1);
    expect(spawnSpy).toHaveBeenCalledWith('arc_pylon');
    expect(captureSnapshot(spawnBatch.ctx)).toEqual(refSpawnPylonSnap);
    spawnBatch.engine.dispose();

    // deployable_fire prefers arc_pylon when both fire in same tick
    const refFirePylon = createHarness({ seed });
    expect(refFirePylon.engine.playDeployableFire('arc_pylon')).toBe(true);
    const refFirePylonSnap = captureSnapshot(refFirePylon.ctx);
    refFirePylon.engine.dispose();

    const fireBatch = createHarness({ seed });
    const fireSpy = vi.spyOn(fireBatch.engine, 'playDeployableFire');
    fireBatch.engine.consumeSimEvents([
      makeDeployableFire('shoulder_autocannon'),
      makeDeployableFire('arc_pylon'),
    ]);
    expect(fireSpy).toHaveBeenCalledTimes(1);
    expect(fireSpy).toHaveBeenCalledWith('arc_pylon');
    expect(captureSnapshot(fireBatch.ctx)).toEqual(refFirePylonSnap);
    fireBatch.engine.dispose();

    // guardrail_bounce coalesces same-tick [left, right] into a single clean call without wasted throttling
    const bounceBatch = createHarness({ seed });
    const bounceSpy = vi.spyOn(bounceBatch.engine, 'playGuardrailBounce');
    bounceBatch.engine.consumeSimEvents([makeGuardrailBounce('left'), makeGuardrailBounce('right')]);
    expect(bounceSpy).toHaveBeenCalledTimes(1);
    expect(bounceSpy).toHaveBeenCalledWith('left');
    expect(bounceBatch.engine.getTelemetry().playedCount).toBe(1);
    expect(bounceBatch.engine.getTelemetry().throttledCount).toBe(0);
    bounceBatch.engine.dispose();
  });

  it('prefers finite magnitudes over NaN/Infinity in mixed batches and falls back safely for single NaN events', () => {
    const cases: ReadonlyArray<{
      readonly label: string;
      readonly makeEvent: (value: number) => SimEvent;
      readonly finiteVal: number;
      readonly invokeDirectFinite: (engine: ProceduralSoundEngine) => boolean;
      readonly invokeDirectDefault: (engine: ProceduralSoundEngine) => boolean;
    }> = [
      {
        label: 'overkill_blast',
        makeEvent: (v) => makeOverkillBlast(v),
        finiteVal: 170,
        invokeDirectFinite: (e) => e.playOverkillBlast(170),
        invokeDirectDefault: (e) => e.playOverkillBlast(undefined),
      },
      {
        label: 'ember_detonate',
        makeEvent: (v) => makeEmberDetonate(v),
        finiteVal: 4,
        invokeDirectFinite: (e) => e.playEmberDetonate(4),
        invokeDirectDefault: (e) => e.playEmberDetonate(undefined),
      },
      {
        label: 'shield_discharge',
        makeEvent: (v) => makeShieldDischarge(v),
        finiteVal: 28,
        invokeDirectFinite: (e) => e.playShieldDischarge(28),
        invokeDirectDefault: (e) => e.playShieldDischarge(undefined),
      },
      {
        label: 'quench_cone',
        makeEvent: (v) => makeQuenchCone(v),
        finiteVal: 55,
        invokeDirectFinite: (e) => e.playQuenchCone(55),
        invokeDirectDefault: (e) => e.playQuenchCone(undefined),
      },
      {
        label: 'fuel_air_blast',
        makeEvent: (v) => makeFuelAirBlast(v),
        finiteVal: 185,
        invokeDirectFinite: (e) => e.playFuelAirBlast(185),
        invokeDirectDefault: (e) => e.playFuelAirBlast(undefined),
      },
      {
        label: 'bulwark_slam',
        makeEvent: (v) => makeBulwarkSlam(v),
        finiteVal: 190,
        invokeDirectFinite: (e) => e.playBulwarkSlam(190),
        invokeDirectDefault: (e) => e.playBulwarkSlam(undefined),
      },
    ];

    for (let i = 0; i < cases.length; i += 1) {
      const c = cases[i]!;
      const seed = 0x37d50 + i;

      const refFinite = createHarness({ seed });
      expect(c.invokeDirectFinite(refFinite.engine)).toBe(true);
      const refFiniteSnap = captureSnapshot(refFinite.ctx);
      refFinite.engine.dispose();

      const refDefault = createHarness({ seed });
      expect(c.invokeDirectDefault(refDefault.engine)).toBe(true);
      const refDefaultSnap = captureSnapshot(refDefault.ctx);
      refDefault.engine.dispose();

      // [NaN, finite], [Infinity, finite], [-Infinity, finite], [finite, NaN] -> finite MUST win!
      for (const mixed of [
        [c.makeEvent(Number.NaN), c.makeEvent(c.finiteVal)],
        [c.makeEvent(Number.POSITIVE_INFINITY), c.makeEvent(c.finiteVal)],
        [c.makeEvent(Number.NEGATIVE_INFINITY), c.makeEvent(c.finiteVal)],
        [c.makeEvent(c.finiteVal), c.makeEvent(Number.NaN)],
      ]) {
        const h = createHarness({ seed });
        expect(() => h.engine.consumeSimEvents(mixed)).not.toThrow();
        expect(captureSnapshot(h.ctx), `${c.label} mixed non-finite must select finite`).toEqual(
          refFiniteSnap,
        );
        h.engine.dispose();
      }

      // Single NaN event (and [NaN, Infinity]) never throws and falls back identically to default
      for (const allBad of [
        [c.makeEvent(Number.NaN)],
        [c.makeEvent(Number.NaN), c.makeEvent(Number.POSITIVE_INFINITY)],
      ]) {
        const h = createHarness({ seed });
        expect(() => h.engine.consumeSimEvents(allBad)).not.toThrow();
        expect(captureSnapshot(h.ctx), `${c.label} all non-finite fallback`).toEqual(refDefaultSnap);
        h.ctx.triggerAllEnded();
        expect(h.engine.getTelemetry().activeVoices).toBe(0);
        h.engine.dispose();
      }
    }
  });

  it('allocates zero Set iterators and zero Array.prototype.{filter,map,slice,sort} calls across 60 dense multi-card ticks, and obeys static zero-GC hygiene', () => {
    const { ctx, engine } = createHarness({ seed: 0x37d60 });

    const denseBatch: readonly SimEvent[] = [
      makeGuardrailBounce('left'),
      makeGuardrailBounce('right'),
      makeOverkillBlast(60),
      makeOverkillBlast(170),
      makeEmberDetonate(1),
      makeEmberDetonate(4),
      makeArcChain(false, 10, 'shackle'),
      makeArcChain(false, 10, 'shackle'),
      makeArcChain(false, 10, 'conductor'),
      makeArcChain(true, 10, 'pylon'),
      makeShieldDischarge(4),
      makeShieldDischarge(28),
      makeDeployableSpawn('shoulder_autocannon'),
      makeDeployableSpawn('arc_pylon'),
      makeDeployableFire('shoulder_autocannon'),
      makeDeployableFire('arc_pylon'),
      makeQuenchCone(8),
      makeQuenchCone(55),
      makeFuelAirBlast(70),
      makeFuelAirBlast(185),
      makeBulwarkSlam(75),
      makeBulwarkSlam(190),
    ];

    const setIterSpy = vi.spyOn(Set.prototype, Symbol.iterator);
    const setValuesSpy = vi.spyOn(Set.prototype, 'values');
    const filterSpy = vi.spyOn(Array.prototype, 'filter');
    const mapSpy = vi.spyOn(Array.prototype, 'map');
    const sliceSpy = vi.spyOn(Array.prototype, 'slice');
    const sortSpy = vi.spyOn(Array.prototype, 'sort');

    for (let tick = 0; tick < 60; tick += 1) {
      ctx.currentTime = 1.0 + tick / 60;
      engine.consumeSimEvents(denseBatch);
      expect(engine.getTelemetry().activeVoices).toBeLessThanOrEqual(MAX_VOICES);
    }

    expect(setIterSpy).not.toHaveBeenCalled();
    expect(setValuesSpy).not.toHaveBeenCalled();
    expect(filterSpy).not.toHaveBeenCalled();
    expect(mapSpy).not.toHaveBeenCalled();
    expect(sliceSpy).not.toHaveBeenCalled();
    expect(sortSpy).not.toHaveBeenCalled();

    ctx.triggerAllEnded();
    expect(engine.getTelemetry().activeVoices).toBe(0);
    for (let i = 0; i < ctx.allVoiceNodes.length; i += 1) {
      expect(ctx.allVoiceNodes[i]!.disconnectCount).toBeGreaterThanOrEqual(1);
    }
    engine.dispose();

    // Static check on consumeSimEvents body: zero Set/Map/Array/object allocations
    const sourcePath = resolve(process.cwd(), 'src/audio/soundEngine.ts');
    const source = readFileSync(sourcePath, 'utf8');
    const consumeBody = extractMethodBody(source, 'consumeSimEvents(');
    expect(consumeBody).not.toMatch(/\bnew\s+(?:Map|Set|Array)\b/);
    expect(consumeBody).not.toMatch(/\.\s*(?:filter|map|slice|sort)\s*\(/);
    expect(source).not.toMatch(/\bany\b/);
    expect(source).not.toMatch(/@ts-ignore|eslint-disable|console\.log|Math\.random/);
    expect(source).not.toMatch(/Set\s*<\s*ActiveVoiceHandle\s*>/);
    expect(source).not.toMatch(/for\s*\([^)]*\bof\s+this\.activeVoiceHandles\b/);
    expect(source).not.toMatch(/\bwave\b|\bWave\b|\bzombie\b|僵尸|丧尸/);
  });
});
