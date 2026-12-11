import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MAX_VOICES, ProceduralSoundEngine } from '../src/audio/soundEngine.ts';
import type {
  AudioBufferLike,
  AudioBufferSourceNodeLike,
  AudioContextLike,
  AudioContextStateLike,
  AudioEndedHandler,
  AudioNodeLike,
  AudioParamLike,
  BiquadFilterNodeLike,
  DynamicsCompressorNodeLike,
  GainNodeLike,
  OscillatorNodeLike,
} from '../src/audio/types.ts';
import type {
  ArcChainEvent,
  BossAbilityEvent,
  BossAbilityKind,
  BossAbilityPhase,
  CapacitorStrikeEvent,
  FurnaceBlastEvent,
  ResonanceCraterEvent,
  SimEvent,
  SlagMineDetonateEvent,
} from '../src/sim/types.ts';

type ParamOpKind = 'set' | 'lin' | 'exp' | 'cancel';

interface CapturedParamOp {
  readonly op: ParamOpKind;
  readonly value: number;
  readonly time: number;
}

class CaptureAudioParam implements AudioParamLike {
  value: number;
  readonly ops: CapturedParamOp[] = [];
  private lastScheduledValue: number;

  constructor(initial: number) {
    this.value = initial;
    this.lastScheduledValue = initial;
  }

  setValueAtTime(v: number, t: number): void {
    if (!Number.isFinite(v) || !Number.isFinite(t)) {
      throw new RangeError(`setValueAtTime requires finite args, got (${v}, ${t})`);
    }
    this.value = v;
    this.lastScheduledValue = v;
    this.ops.push({ op: 'set', value: v, time: t });
  }

  linearRampToValueAtTime(v: number, t: number): void {
    if (!Number.isFinite(v) || !Number.isFinite(t)) {
      throw new RangeError(`linearRampToValueAtTime requires finite args, got (${v}, ${t})`);
    }
    this.value = v;
    this.lastScheduledValue = v;
    this.ops.push({ op: 'lin', value: v, time: t });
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
    this.value = v;
    this.lastScheduledValue = v;
    this.ops.push({ op: 'exp', value: v, time: t });
  }

  cancelScheduledValues(t: number): void {
    this.ops.push({ op: 'cancel', value: 0, time: t });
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
  readonly gain = new CaptureAudioParam(1);
}

class CaptureBiquadFilterNode extends CaptureAudioNode implements BiquadFilterNodeLike {
  type: BiquadFilterType = 'lowpass';
  readonly frequency = new CaptureAudioParam(350);
  readonly Q = new CaptureAudioParam(1);
}

class CaptureCompressorNode extends CaptureAudioNode implements DynamicsCompressorNodeLike {
  readonly threshold = new CaptureAudioParam(-24);
  readonly knee = new CaptureAudioParam(30);
  readonly ratio = new CaptureAudioParam(12);
  readonly attack = new CaptureAudioParam(0.003);
  readonly release = new CaptureAudioParam(0.25);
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
  onended: AudioEndedHandler | null;
  triggerEnded(): void;
}

class CaptureOscillatorNode
  extends CaptureAudioNode
  implements OscillatorNodeLike, TriggerableCaptureSource
{
  type: OscillatorType = 'sine';
  readonly frequency = new CaptureAudioParam(440);
  startedAt: number | null = null;
  stoppedAt: number | null = null;
  private currentOnEnded: AudioEndedHandler | null = null;
  private endedFired = false;
  private readonly onHandlerAssigned: (handler: AudioEndedHandler) => void;

  constructor(onHandlerAssigned: (handler: AudioEndedHandler) => void) {
    super();
    this.onHandlerAssigned = onHandlerAssigned;
  }

  get onended(): AudioEndedHandler | null {
    return this.currentOnEnded;
  }

  set onended(handler: AudioEndedHandler | null) {
    this.currentOnEnded = handler;
    if (handler !== null) {
      this.onHandlerAssigned(handler);
    }
  }

  start(when = 0): void {
    this.startedAt = when;
  }

  stop(when?: number): void {
    if (when !== undefined) {
      this.stoppedAt = when;
    }
  }

  triggerEnded(): void {
    if (this.endedFired) {
      return;
    }
    this.endedFired = true;
    const handler = this.currentOnEnded;
    if (handler !== null) {
      const invoke = handler as unknown as () => unknown;
      invoke();
    }
  }
}

class CaptureBufferSourceNode
  extends CaptureAudioNode
  implements AudioBufferSourceNodeLike, TriggerableCaptureSource
{
  buffer: AudioBufferLike | null = null;
  loop = false;
  startedAt: number | null = null;
  startedOffset: number | undefined = undefined;
  stoppedAt: number | null = null;
  private currentOnEnded: AudioEndedHandler | null = null;
  private endedFired = false;
  private readonly onHandlerAssigned: (handler: AudioEndedHandler) => void;

  constructor(onHandlerAssigned: (handler: AudioEndedHandler) => void) {
    super();
    this.onHandlerAssigned = onHandlerAssigned;
  }

  get onended(): AudioEndedHandler | null {
    return this.currentOnEnded;
  }

  set onended(handler: AudioEndedHandler | null) {
    this.currentOnEnded = handler;
    if (handler !== null) {
      this.onHandlerAssigned(handler);
    }
  }

  start(when = 0, offset?: number): void {
    this.startedAt = when;
    this.startedOffset = offset;
  }

  stop(when?: number): void {
    if (when !== undefined) {
      this.stoppedAt = when;
    }
  }

  triggerEnded(): void {
    if (this.endedFired) {
      return;
    }
    this.endedFired = true;
    const handler = this.currentOnEnded;
    if (handler !== null) {
      const invoke = handler as unknown as () => unknown;
      invoke();
    }
  }
}

class CaptureAudioContext implements AudioContextLike {
  state: AudioContextStateLike;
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
  readonly assignedOnEndedHandlers: AudioEndedHandler[] = [];
  private graphInitGainCount = 0;

  constructor(options: { readonly sampleRate?: number; readonly state?: AudioContextStateLike } = {}) {
    this.sampleRate = options.sampleRate ?? 44100;
    this.state = options.state ?? 'running';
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

  triggerEndedFrom(startIndex: number): void {
    for (let i = startIndex; i < this.allSources.length; i += 1) {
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

  private readonly recordHandler = (handler: AudioEndedHandler): void => {
    this.assignedOnEndedHandlers.push(handler);
  };

  createOscillator(): CaptureOscillatorNode {
    const n = new CaptureOscillatorNode(this.recordHandler);
    this.oscs.push(n);
    this.allSources.push(n);
    this.allVoiceNodes.push(n);
    return n;
  }

  createGain(): CaptureGainNode {
    const n = new CaptureGainNode();
    this.gains.push(n);
    this.allVoiceNodes.push(n);
    return n;
  }

  createBiquadFilter(): CaptureBiquadFilterNode {
    const n = new CaptureBiquadFilterNode();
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
    const n = new CaptureBufferSourceNode(this.recordHandler);
    this.bufs.push(n);
    this.allSources.push(n);
    this.allVoiceNodes.push(n);
    return n;
  }

  createDynamicsCompressor(): CaptureCompressorNode {
    return new CaptureCompressorNode();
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

function createHarness(options: {
  readonly seed?: number;
  readonly maxVoices?: number;
  readonly state?: AudioContextStateLike;
  readonly autoUnlock?: boolean;
} = {}) {
  const ctx = new CaptureAudioContext({ sampleRate: 44100, state: options.state ?? 'running' });
  const engine = new ProceduralSoundEngine({
    contextFactory: () => ctx,
    seed: options.seed ?? 0x61b01,
    maxVoices: options.maxVoices,
  });
  if (options.autoUnlock !== false) {
    engine.unlock();
    ctx.markGraphInitialized();
  }
  return { ctx, engine };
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

function captureSnapshot(ctx: CaptureAudioContext, oscStart = 0, bufStart = 0): VoiceSnapshot {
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
      startedAt: b.startedAt,
      startedOffset: b.startedOffset,
      stoppedAt: b.stoppedAt,
      filter: snapFilter(b),
      gainOps: snapGain(b),
    })),
  };
}

function assertWebAudioParamHygiene(ctx: CaptureAudioContext): void {
  const nyquistSafeMax = ctx.sampleRate * 0.45;
  for (let i = 0; i < ctx.oscs.length; i += 1) {
    const osc = ctx.oscs[i]!;
    expect(osc.startedAt).not.toBeNull();
    expect(osc.stoppedAt).not.toBeNull();
    expect(osc.stoppedAt!).toBeGreaterThan(osc.startedAt!);
    for (let j = 0; j < osc.frequency.ops.length; j += 1) {
      const op = osc.frequency.ops[j]!;
      expect(Number.isFinite(op.value)).toBe(true);
      expect(op.value).toBeGreaterThanOrEqual(20);
      expect(op.value).toBeLessThanOrEqual(nyquistSafeMax);
    }
  }
  for (let i = 0; i < ctx.bufs.length; i += 1) {
    const buf = ctx.bufs[i]!;
    expect(buf.startedAt).not.toBeNull();
    expect(buf.stoppedAt).not.toBeNull();
    expect(buf.stoppedAt!).toBeGreaterThan(buf.startedAt!);
  }
  for (let i = 0; i < ctx.filters.length; i += 1) {
    const flt = ctx.filters[i]!;
    for (let j = 0; j < flt.frequency.ops.length; j += 1) {
      const op = flt.frequency.ops[j]!;
      expect(Number.isFinite(op.value)).toBe(true);
      expect(op.value).toBeGreaterThanOrEqual(20);
      expect(op.value).toBeLessThanOrEqual(nyquistSafeMax);
    }
    for (let j = 0; j < flt.Q.ops.length; j += 1) {
      const op = flt.Q.ops[j]!;
      expect(Number.isFinite(op.value)).toBe(true);
      expect(op.value).toBeGreaterThan(0);
    }
  }
  const gains = ctx.voiceGains();
  for (let i = 0; i < gains.length; i += 1) {
    const ops = gains[i]!.gain.ops;
    for (let j = 0; j < ops.length; j += 1) {
      expect(Number.isFinite(ops[j]!.value)).toBe(true);
      expect(Number.isFinite(ops[j]!.time)).toBe(true);
    }
  }
}

function makeFurnaceBlast(stacks: number, tick = 10, radiusPx = 115): FurnaceBlastEvent {
  return {
    type: 'furnace_blast',
    tick,
    x: 270,
    y: 420,
    radiusPx,
    stacks,
    damage: 42 * stacks,
    hitCount: 3,
  };
}

function makeResonanceCrater(hitCount: number, tick = 10, radiusPx = 105): ResonanceCraterEvent {
  return {
    type: 'resonance_crater',
    tick,
    x: 270,
    y: 400,
    radiusPx,
    damage: 65,
    hitCount,
  };
}

function makeCapacitorStrike(hopCount: number, tick = 10, radiusPx = 140): CapacitorStrikeEvent {
  return {
    type: 'capacitor_strike',
    tick,
    x: 270,
    y: 380,
    radiusPx,
    damage: 54,
    hopCount,
    stunnedCount: Math.min(hopCount, 3),
  };
}

function makeSlagMineDetonate(empowered: boolean, tick = 10, deployableId = 41): SlagMineDetonateEvent {
  return {
    type: 'slag_mine_detonate',
    tick,
    deployableId,
    x: 270,
    y: 460,
    radiusPx: empowered ? 115 : 78,
    damage: empowered ? 90 : 48,
    empowered,
    hitCount: empowered ? 4 : 2,
  };
}

function makeArcChain(
  arcSource: 'conductor' | 'shackle' | 'pylon' | 'capacitor',
  viaPylon = false,
  tick = 10,
): ArcChainEvent {
  return {
    type: 'arc_chain',
    tick,
    fromX: 250,
    fromY: 360,
    toX: 290,
    toY: 390,
    damage: 24,
    viaPylon,
    arcSource,
  };
}

function makeBossAbility(
  abilityKind: BossAbilityKind,
  phase: BossAbilityPhase,
  value: number,
  tick = 100,
): BossAbilityEvent {
  return {
    type: 'boss_ability',
    tick,
    targetId: 9001,
    kind: abilityKind === 'shield_tether' ? 'tidebringer-veilcaster' : 'tidebringer-breachfang',
    abilityKind,
    phase,
    x: 270,
    y: 320,
    value,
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

describe('R61 Batch 2B & Boss Counterplay SoundEngine Wiring', () => {
  it('routes all 4 Batch 2B events in consumeSimEvents with same-tick max/empowered coalescing and exact acoustic parity', () => {
    // 1. #24 Furnace Blast: 5 same-tick events coalesce to 1 playFurnaceBlast(maxStacks)
    const furnaceSeed = 0x61a01;
    const refFurnace = createHarness({ seed: furnaceSeed });
    expect(refFurnace.engine.playFurnaceBlast(7)).toBe(true);
    const refFurnaceSnap = captureSnapshot(refFurnace.ctx);
    refFurnace.engine.dispose();

    const furnaceBatch = createHarness({ seed: furnaceSeed });
    const furnaceSpy = vi.spyOn(furnaceBatch.engine, 'playFurnaceBlast');
    furnaceBatch.engine.consumeSimEvents([
      makeFurnaceBlast(2),
      makeFurnaceBlast(1),
      makeFurnaceBlast(7),
      makeFurnaceBlast(3),
      makeFurnaceBlast(5),
    ]);
    expect(furnaceSpy).toHaveBeenCalledTimes(1);
    expect(furnaceSpy).toHaveBeenCalledWith(7);
    expect(furnaceBatch.engine.getTelemetry().playedCount).toBe(1);
    expect(furnaceBatch.engine.getTelemetry().throttledCount).toBe(0);
    expect(captureSnapshot(furnaceBatch.ctx)).toEqual(refFurnaceSnap);
    assertWebAudioParamHygiene(furnaceBatch.ctx);
    furnaceBatch.engine.dispose();

    // 2. #38 Resonance Crater: 5 same-tick events coalesce to 1 playResonanceCrater(maxHitCount)
    const craterSeed = 0x61a02;
    const refCrater = createHarness({ seed: craterSeed });
    expect(refCrater.engine.playResonanceCrater(6)).toBe(true);
    const refCraterSnap = captureSnapshot(refCrater.ctx);
    refCrater.engine.dispose();

    const craterBatch = createHarness({ seed: craterSeed });
    const craterSpy = vi.spyOn(craterBatch.engine, 'playResonanceCrater');
    craterBatch.engine.consumeSimEvents([
      makeResonanceCrater(1),
      makeResonanceCrater(6),
      makeResonanceCrater(3),
      makeResonanceCrater(2),
      makeResonanceCrater(4),
    ]);
    expect(craterSpy).toHaveBeenCalledTimes(1);
    expect(craterSpy).toHaveBeenCalledWith(6);
    expect(craterBatch.engine.getTelemetry().playedCount).toBe(1);
    expect(craterBatch.engine.getTelemetry().throttledCount).toBe(0);
    expect(captureSnapshot(craterBatch.ctx)).toEqual(refCraterSnap);
    assertWebAudioParamHygiene(craterBatch.ctx);
    craterBatch.engine.dispose();

    // 3. #44 Capacitor Strike: 5 same-tick events coalesce to 1 playCapacitorStrike(maxHopCount),
    //    and sim-emitted arc_chain(arcSource:'capacitor') hops do NOT double-fire playArcChain
    const capSeed = 0x61a03;
    const refCap = createHarness({ seed: capSeed });
    expect(refCap.engine.playCapacitorStrike(5)).toBe(true);
    const refCapSnap = captureSnapshot(refCap.ctx);
    refCap.engine.dispose();

    const capBatch = createHarness({ seed: capSeed });
    const capSpy = vi.spyOn(capBatch.engine, 'playCapacitorStrike');
    const arcSpy = vi.spyOn(capBatch.engine, 'playArcChain');
    capBatch.engine.consumeSimEvents([
      makeArcChain('capacitor', false),
      makeArcChain('capacitor', false),
      makeCapacitorStrike(1),
      makeCapacitorStrike(5),
      makeCapacitorStrike(3),
      makeCapacitorStrike(2),
      makeCapacitorStrike(4),
    ]);
    expect(capSpy).toHaveBeenCalledTimes(1);
    expect(capSpy).toHaveBeenCalledWith(5);
    expect(arcSpy).not.toHaveBeenCalled();
    expect(capBatch.engine.getTelemetry().playedCount).toBe(1);
    expect(capBatch.engine.getTelemetry().throttledCount).toBe(0);
    expect(captureSnapshot(capBatch.ctx)).toEqual(refCapSnap);
    assertWebAudioParamHygiene(capBatch.ctx);
    capBatch.engine.dispose();

    // Sibling conductor arc_chain in the same tick still fires playArcChain independently
    const capAndConductor = createHarness({ seed: capSeed });
    const comboCapSpy = vi.spyOn(capAndConductor.engine, 'playCapacitorStrike');
    const comboArcSpy = vi.spyOn(capAndConductor.engine, 'playArcChain');
    capAndConductor.engine.consumeSimEvents([
      makeArcChain('capacitor', false),
      makeCapacitorStrike(3),
      makeArcChain('conductor', false),
    ]);
    expect(comboCapSpy).toHaveBeenCalledTimes(1);
    expect(comboCapSpy).toHaveBeenCalledWith(3);
    expect(comboArcSpy).toHaveBeenCalledTimes(1);
    expect(comboArcSpy).toHaveBeenCalledWith(false);
    expect(capAndConductor.engine.getTelemetry().playedCount).toBe(2);
    capAndConductor.engine.dispose();

    // 4. #57 Slag Mine Detonate: mixed [false, true, false] coalesces to empowered=true (P3 molten ring),
    //    while pure [false, false] coalesces to empowered=false
    const mineSeed = 0x61a04;
    const refMineEmp = createHarness({ seed: mineSeed });
    expect(refMineEmp.engine.playSlagMineDetonate(true)).toBe(true);
    const refMineEmpSnap = captureSnapshot(refMineEmp.ctx);
    refMineEmp.engine.dispose();

    const refMineStd = createHarness({ seed: mineSeed });
    expect(refMineStd.engine.playSlagMineDetonate(false)).toBe(true);
    const refMineStdSnap = captureSnapshot(refMineStd.ctx);
    refMineStd.engine.dispose();

    const mineEmpBatch = createHarness({ seed: mineSeed });
    const mineEmpSpy = vi.spyOn(mineEmpBatch.engine, 'playSlagMineDetonate');
    mineEmpBatch.engine.consumeSimEvents([
      makeSlagMineDetonate(false, 10, 1),
      makeSlagMineDetonate(false, 10, 2),
      makeSlagMineDetonate(true, 10, 3),
      makeSlagMineDetonate(false, 10, 4),
    ]);
    expect(mineEmpSpy).toHaveBeenCalledTimes(1);
    expect(mineEmpSpy).toHaveBeenCalledWith(true);
    expect(mineEmpBatch.engine.getTelemetry().playedCount).toBe(1);
    expect(mineEmpBatch.engine.getTelemetry().throttledCount).toBe(0);
    expect(captureSnapshot(mineEmpBatch.ctx)).toEqual(refMineEmpSnap);
    assertWebAudioParamHygiene(mineEmpBatch.ctx);
    mineEmpBatch.engine.dispose();

    const mineStdBatch = createHarness({ seed: mineSeed });
    const mineStdSpy = vi.spyOn(mineStdBatch.engine, 'playSlagMineDetonate');
    mineStdBatch.engine.consumeSimEvents([
      makeSlagMineDetonate(false, 10, 1),
      makeSlagMineDetonate(false, 10, 2),
    ]);
    expect(mineStdSpy).toHaveBeenCalledTimes(1);
    expect(mineStdSpy).toHaveBeenCalledWith(false);
    expect(captureSnapshot(mineStdBatch.ctx)).toEqual(refMineStdSnap);
    mineStdBatch.engine.dispose();

    // 5. Non-finite payload sanitization in mixed & all-bad Batch 2B batches
    const nanCases: ReadonlyArray<{
      readonly label: string;
      readonly makeEv: (v: number) => SimEvent;
      readonly finiteVal: number;
      readonly directFinite: (e: ProceduralSoundEngine) => boolean;
      readonly directDefault: (e: ProceduralSoundEngine) => boolean;
    }> = [
      {
        label: 'furnace_blast',
        makeEv: (v) => makeFurnaceBlast(v),
        finiteVal: 6,
        directFinite: (e) => e.playFurnaceBlast(6),
        directDefault: (e) => e.playFurnaceBlast(undefined),
      },
      {
        label: 'resonance_crater',
        makeEv: (v) => makeResonanceCrater(v),
        finiteVal: 5,
        directFinite: (e) => e.playResonanceCrater(5),
        directDefault: (e) => e.playResonanceCrater(undefined),
      },
      {
        label: 'capacitor_strike',
        makeEv: (v) => makeCapacitorStrike(v),
        finiteVal: 4,
        directFinite: (e) => e.playCapacitorStrike(4),
        directDefault: (e) => e.playCapacitorStrike(undefined),
      },
    ];

    for (let i = 0; i < nanCases.length; i += 1) {
      const c = nanCases[i]!;
      const seed = 0x61a10 + i;

      const refFin = createHarness({ seed });
      expect(c.directFinite(refFin.engine)).toBe(true);
      const refFinSnap = captureSnapshot(refFin.ctx);
      refFin.engine.dispose();

      const refDef = createHarness({ seed });
      expect(c.directDefault(refDef.engine)).toBe(true);
      const refDefSnap = captureSnapshot(refDef.ctx);
      refDef.engine.dispose();

      for (const mixed of [
        [c.makeEv(Number.NaN), c.makeEv(c.finiteVal)],
        [c.makeEv(Number.POSITIVE_INFINITY), c.makeEv(c.finiteVal)],
        [c.makeEv(c.finiteVal), c.makeEv(Number.NEGATIVE_INFINITY)],
      ]) {
        const h = createHarness({ seed });
        expect(() => h.engine.consumeSimEvents(mixed)).not.toThrow();
        expect(captureSnapshot(h.ctx), `${c.label} mixed finite wins`).toEqual(refFinSnap);
        assertWebAudioParamHygiene(h.ctx);
        h.engine.dispose();
      }

      const hBad = createHarness({ seed });
      expect(() => hBad.engine.consumeSimEvents([c.makeEv(Number.NaN)])).not.toThrow();
      expect(captureSnapshot(hBad.ctx), `${c.label} NaN fallback`).toEqual(refDefSnap);
      assertWebAudioParamHygiene(hBad.ctx);
      hBad.engine.dispose();
    }
  });

  it('routes boss_ability charge_interrupt trigger to zero-GC playBossInterruptStagger via both consumeSimEvents and playBossAbility', () => {
    const seed = 0x61b10;

    // Reference direct playBossInterruptStagger()
    const ref = createHarness({ seed });
    expect(ref.engine.playBossInterruptStagger()).toBe(true);
    const refSnap = captureSnapshot(ref.ctx);
    ref.engine.dispose();

    // 1. Via consumeSimEvents
    const viaSim = createHarness({ seed });
    const simSpy = vi.spyOn(viaSim.engine, 'playBossInterruptStagger');
    viaSim.engine.consumeSimEvents([makeBossAbility('charge_interrupt', 'trigger', 145)]);
    expect(simSpy).toHaveBeenCalledTimes(1);
    expect(viaSim.engine.getTelemetry().playedCount).toBe(1);
    expect(captureSnapshot(viaSim.ctx)).toEqual(refSnap);
    assertWebAudioParamHygiene(viaSim.ctx);
    viaSim.engine.dispose();

    // 2. Via direct playBossAbility('charge_interrupt', 'trigger') (exact AshtideScene live path)
    const viaDirect = createHarness({ seed });
    const directSpy = vi.spyOn(viaDirect.engine, 'playBossInterruptStagger');
    expect(viaDirect.engine.playBossAbility('charge_interrupt', 'trigger')).toBe(true);
    expect(directSpy).toHaveBeenCalledTimes(1);
    expect(viaDirect.engine.getTelemetry().playedCount).toBe(1);
    expect(captureSnapshot(viaDirect.ctx)).toEqual(refSnap);
    assertWebAudioParamHygiene(viaDirect.ctx);
    viaDirect.engine.dispose();

    // 3. Telegraph phase MUST NOT trigger playBossInterruptStagger
    const viaTele = createHarness({ seed });
    const teleSpy = vi.spyOn(viaTele.engine, 'playBossInterruptStagger');
    expect(viaTele.engine.playBossAbility('charge_interrupt', 'telegraph')).toBe(true);
    expect(teleSpy).not.toHaveBeenCalled();
    expect(viaTele.engine.getTelemetry().playedCount).toBe(1);
    assertWebAudioParamHygiene(viaTele.ctx);
    viaTele.engine.dispose();
  });

  it('routes boss_ability shield_tether break (value <= 0) to zero-GC playBossTetherBreak while keeping tether forming (value > 0) distinct ([R60-D1])', () => {
    const seed = 0x61b20;

    // Reference direct playBossTetherBreak()
    const refBreak = createHarness({ seed });
    expect(refBreak.engine.playBossTetherBreak()).toBe(true);
    const refBreakSnap = captureSnapshot(refBreak.ctx);
    refBreak.engine.dispose();

    // 1. consumeSimEvents shield_tether trigger with value: 0 (true tether break) -> playBossTetherBreak()
    const simBreak = createHarness({ seed });
    const simBreakSpy = vi.spyOn(simBreak.engine, 'playBossTetherBreak');
    simBreak.engine.consumeSimEvents([makeBossAbility('shield_tether', 'trigger', 0)]);
    expect(simBreakSpy).toHaveBeenCalledTimes(1);
    expect(simBreak.engine.getTelemetry().playedCount).toBe(1);
    expect(captureSnapshot(simBreak.ctx)).toEqual(refBreakSnap);
    assertWebAudioParamHygiene(simBreak.ctx);
    simBreak.engine.dispose();

    // 2. Direct playBossAbility('shield_tether', 'trigger', 0) -> playBossTetherBreak()
    const directBreak = createHarness({ seed });
    const directBreakSpy = vi.spyOn(directBreak.engine, 'playBossTetherBreak');
    expect(directBreak.engine.playBossAbility('shield_tether', 'trigger', 0)).toBe(true);
    expect(directBreakSpy).toHaveBeenCalledTimes(1);
    expect(captureSnapshot(directBreak.ctx)).toEqual(refBreakSnap);
    assertWebAudioParamHygiene(directBreak.ctx);
    directBreak.engine.dispose();

    // 3. consumeSimEvents shield_tether trigger with value: 2 (tether forming!) -> MUST NOT call playBossTetherBreak()
    const simForm = createHarness({ seed });
    const simFormSpy = vi.spyOn(simForm.engine, 'playBossTetherBreak');
    simForm.engine.consumeSimEvents([makeBossAbility('shield_tether', 'trigger', 2)]);
    expect(simFormSpy).not.toHaveBeenCalled();
    expect(simForm.engine.getTelemetry().playedCount).toBe(1);
    expect(captureSnapshot(simForm.ctx)).not.toEqual(refBreakSnap);
    assertWebAudioParamHygiene(simForm.ctx);

    // 4. Rapid escort melt 50ms after tether forms: value: 0 MUST still play playBossTetherBreak() unthrottled!
    simForm.ctx.currentTime += 0.05;
    simForm.engine.consumeSimEvents([makeBossAbility('shield_tether', 'trigger', 0)]);
    expect(simFormSpy).toHaveBeenCalledTimes(1);
    expect(simForm.engine.getTelemetry().playedCount).toBe(2);
    assertWebAudioParamHygiene(simForm.ctx);
    simForm.engine.dispose();

    // 5. Telegraph with value: 0 and non-finite NaN trigger MUST NOT falsely fire playBossTetherBreak()
    const guards = createHarness({ seed });
    const guardSpy = vi.spyOn(guards.engine, 'playBossTetherBreak');
    expect(guards.engine.playBossAbility('shield_tether', 'telegraph', 0)).toBe(true);
    expect(guards.engine.playBossAbility('shield_tether', 'trigger', Number.NaN)).toBe(true);
    expect(guards.engine.playBossAbility('shield_tether', 'trigger', 2)).toBe(false); // throttled by lock hum
    expect(guardSpy).not.toHaveBeenCalled();
    assertWebAudioParamHygiene(guards.ctx);
    guards.engine.dispose();
  });

  it('maintains bounded voices (<= 22 pool / <= 16 active), zero NaN/errors, zero hot-path Array/Set allocs, and static zero-GC hygiene across dense Batch 2B + Boss storm', () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    // 1. Full 60-tick live combat storm mixing all 4 Batch 2B events + Boss counterplay
    const { ctx, engine } = createHarness({ seed: 0x61c01, maxVoices: MAX_VOICES });
    const poolRaw: unknown = Reflect.get(engine, 'voiceRecordPool');
    expect(Array.isArray(poolRaw)).toBe(true);
    expect((poolRaw as readonly unknown[]).length).toBeLessThanOrEqual(MAX_VOICES + 6);

    const stormBatch: readonly SimEvent[] = [
      makeFurnaceBlast(2, 10),
      makeFurnaceBlast(6, 10),
      makeResonanceCrater(2, 10),
      makeResonanceCrater(5, 10),
      makeArcChain('capacitor', false, 10),
      makeCapacitorStrike(2, 10),
      makeCapacitorStrike(5, 10),
      makeSlagMineDetonate(false, 10, 1),
      makeSlagMineDetonate(true, 10, 2),
      makeBossAbility('charge_interrupt', 'trigger', 120, 10),
      makeBossAbility('shield_tether', 'trigger', 0, 10),
    ];

    const setIterSpy = vi.spyOn(Set.prototype, Symbol.iterator);
    const setValuesSpy = vi.spyOn(Set.prototype, 'values');
    const filterSpy = vi.spyOn(Array.prototype, 'filter');
    const mapSpy = vi.spyOn(Array.prototype, 'map');
    const sliceSpy = vi.spyOn(Array.prototype, 'slice');
    const sortSpy = vi.spyOn(Array.prototype, 'sort');

    for (let tick = 0; tick < 60; tick += 1) {
      ctx.currentTime = 1.0 + tick * 0.05;
      engine.consumeSimEvents(stormBatch);
      const active = engine.getTelemetry().activeVoices;
      expect(active).toBeLessThanOrEqual(MAX_VOICES);
      expect(active).toBeLessThanOrEqual(18);
    }

    expect(setIterSpy).not.toHaveBeenCalled();
    expect(setValuesSpy).not.toHaveBeenCalled();
    expect(filterSpy).not.toHaveBeenCalled();
    expect(mapSpy).not.toHaveBeenCalled();
    expect(sliceSpy).not.toHaveBeenCalled();
    expect(sortSpy).not.toHaveBeenCalled();
    expect(consoleErrorSpy).not.toHaveBeenCalled();
    expect(engine.getTelemetry().playedCount).toBeGreaterThanOrEqual(60);

    assertWebAudioParamHygiene(ctx);
    ctx.triggerAllEnded();
    expect(engine.getTelemetry().activeVoices).toBe(0);
    for (let i = 0; i < ctx.allVoiceNodes.length; i += 1) {
      expect(ctx.allVoiceNodes[i]!.disconnectCount).toBeGreaterThanOrEqual(1);
    }
    engine.dispose();

    // 2. Lifecycle silence guard: muted / suspended / disposed emit 0 nodes
    const muted = createHarness({ seed: 0x61c02 });
    muted.engine.setMuted(true);
    muted.engine.consumeSimEvents(stormBatch);
    expect(muted.ctx.allVoiceNodes.length).toBe(0);
    muted.engine.dispose();

    // 3. Static zero-GC & hygiene verification on consumeSimEvents + playBossAbility + whole soundEngine.ts
    const sourcePath = resolve(process.cwd(), 'src/audio/soundEngine.ts');
    const source = readFileSync(sourcePath, 'utf8');
    const consumeBody = extractMethodBody(source, 'consumeSimEvents(');
    const bossAbilityBody = extractMethodBody(source, 'playBossAbility(');

    expect(consumeBody).not.toMatch(/\bnew\s+(?:Map|Set|Array)\b/);
    expect(consumeBody).not.toMatch(/\.\s*(?:filter|map|slice|sort)\s*\(/);
    expect(consumeBody).toContain('this.playFurnaceBlast(');
    expect(consumeBody).toContain('this.playResonanceCrater(');
    expect(consumeBody).toContain('this.playCapacitorStrike(');
    expect(consumeBody).toContain('this.playSlagMineDetonate(');
    expect(bossAbilityBody).toContain('this.playBossInterruptStagger(');
    expect(bossAbilityBody).toContain('this.playBossTetherBreak(');

    expect(source).not.toMatch(/\bany\b/);
    expect(source).not.toMatch(/@ts-ignore|@ts-expect-error|eslint-disable|console\.log|Math\.random/);
    expect(source).not.toMatch(/\bwave\b|\bWave\b|\bzombie\b|僵尸|丧尸/);
  });
});
