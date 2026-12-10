import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CINDERLET_DETONATE_THROTTLE_MS,
  EMERGENCY_BULKHEAD_THROTTLE_MS,
  MAX_VOICES,
  ProceduralSoundEngine,
  SLAG_CONTAGION_THROTTLE_MS,
  TRENCH_SPIKE_THROTTLE_MS,
} from '../src/audio/soundEngine.ts';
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
  CinderletDetonateEvent,
  DeployableFireEvent,
  DeployableKind,
  DeployableSpawnEvent,
  EmergencyBulkheadEvent,
  SimEvent,
  SlagContagionEvent,
  TrenchSpikeEvent,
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
  readonly stopCalls: number;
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
  stopCalls = 0;
  private currentOnEnded: AudioEndedHandler | null = null;
  private endedFired = false;

  get onended(): AudioEndedHandler | null {
    return this.currentOnEnded;
  }

  set onended(handler: AudioEndedHandler | null) {
    this.currentOnEnded = handler;
  }

  start(when = 0): void {
    this.startedAt = when;
  }

  stop(when?: number): void {
    this.stopCalls += 1;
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
  stopCalls = 0;
  private currentOnEnded: AudioEndedHandler | null = null;
  private endedFired = false;

  get onended(): AudioEndedHandler | null {
    return this.currentOnEnded;
  }

  set onended(handler: AudioEndedHandler | null) {
    this.currentOnEnded = handler;
  }

  start(when = 0, offset?: number): void {
    this.startedAt = when;
    this.startedOffset = offset;
  }

  stop(when?: number): void {
    this.stopCalls += 1;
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
  private graphInitGainCount = 0;

  constructor(
    options: { readonly sampleRate?: number; readonly state?: AudioContextStateLike } = {},
  ) {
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

  resume(): Promise<void> {
    this.state = 'running';
    return Promise.resolve();
  }

  close(): Promise<void> {
    this.state = 'closed';
    return Promise.resolve();
  }

  createOscillator(): CaptureOscillatorNode {
    const n = new CaptureOscillatorNode();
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
    const n = new CaptureBufferSourceNode();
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
  readonly played: boolean;
  readonly oscs: readonly OscSnapshot[];
  readonly noises: readonly NoiseSnapshot[];
}

function createHarness(
  options: {
    readonly seed?: number;
    readonly maxVoices?: number;
    readonly state?: AudioContextStateLike;
    readonly autoUnlock?: boolean;
  } = {},
) {
  const ctx = new CaptureAudioContext({ sampleRate: 44100, state: options.state ?? 'running' });
  const engine = new ProceduralSoundEngine({
    contextFactory: () => ctx,
    seed: options.seed ?? 0x73a01,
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

function captureSnapshot(ctx: CaptureAudioContext, played = true): VoiceSnapshot {
  return {
    played,
    oscs: ctx.oscs.map((o) => ({
      type: o.type,
      startedAt: o.startedAt,
      stoppedAt: o.stoppedAt,
      freqOps: o.frequency.ops,
      filter: snapFilter(o),
      gainOps: snapGain(o),
    })),
    noises: ctx.bufs.map((b) => ({
      color: b.buffer instanceof CaptureAudioBuffer ? b.buffer.kind : null,
      startedAt: b.startedAt,
      startedOffset: b.startedOffset,
      stoppedAt: b.stoppedAt,
      filter: snapFilter(b),
      gainOps: snapGain(b),
    })),
  };
}

function captureIsolated(
  invoke: (engine: ProceduralSoundEngine) => boolean,
  seed = 0x73b01,
): VoiceSnapshot {
  const { ctx, engine } = createHarness({ seed });
  const played = invoke(engine);
  assertWebAudioParamHygiene(ctx);
  const snap = captureSnapshot(ctx, played);
  ctx.triggerAllEnded();
  expect(engine.getTelemetry().activeVoices).toBe(0);
  for (let i = 0; i < ctx.allVoiceNodes.length; i += 1) {
    expect(ctx.allVoiceNodes[i]!.disconnectCount).toBeGreaterThanOrEqual(1);
  }
  engine.dispose();
  return snap;
}

function evalGainOpsAt(ops: readonly CapturedParamOp[] | null, t: number): number {
  if (!ops || ops.length === 0) {
    return 0;
  }
  if (t < ops[0]!.time) {
    return 0;
  }
  let prevVal = ops[0]!.value;
  let prevTime = ops[0]!.time;
  for (let i = 1; i < ops.length; i += 1) {
    const op = ops[i]!;
    if (t <= op.time) {
      const span = op.time - prevTime;
      if (span <= 1e-9) {
        return op.value;
      }
      const alpha = (t - prevTime) / span;
      if (op.op === 'exp' && prevVal > 0 && op.value > 0) {
        return prevVal * Math.pow(op.value / prevVal, alpha);
      }
      if (op.op === 'lin') {
        return prevVal + (op.value - prevVal) * alpha;
      }
      return prevVal;
    }
    prevVal = op.value;
    prevTime = op.time;
  }
  return prevVal;
}

function measureEnvelopePeak(
  snap: VoiceSnapshot,
  originSec = 1.0,
): { readonly peak: number; readonly sumLayerPeak: number; readonly totalDurationSec: number } {
  const allGainOps: Array<readonly CapturedParamOp[] | null> = [];
  let maxEndSec = originSec;
  for (const o of snap.oscs) {
    allGainOps.push(o.gainOps);
    if (o.gainOps && o.gainOps.length > 0) {
      maxEndSec = Math.max(maxEndSec, o.gainOps[o.gainOps.length - 1]!.time);
    }
  }
  for (const n of snap.noises) {
    allGainOps.push(n.gainOps);
    if (n.gainOps && n.gainOps.length > 0) {
      maxEndSec = Math.max(maxEndSec, n.gainOps[n.gainOps.length - 1]!.time);
    }
  }

  let sumLayerPeak = 0;
  for (const ops of allGainOps) {
    if (!ops) continue;
    let layerMax = 0;
    for (const op of ops) {
      if (op.value > layerMax) {
        layerMax = op.value;
      }
    }
    sumLayerPeak += layerMax;
  }

  const totalDurationSec = Math.max(0, maxEndSec - originSec);
  let peak = 0;
  const steps = Math.max(40, Math.ceil(totalDurationSec * 1000));
  for (let i = 0; i <= steps; i += 1) {
    const t = originSec + (totalDurationSec * i) / steps;
    let instantSum = 0;
    for (const ops of allGainOps) {
      instantSum += evalGainOpsAt(ops, t);
    }
    if (instantSum > peak) {
      peak = instantSum;
    }
  }
  return { peak, sumLayerPeak, totalDurationSec };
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

function makeCinderletDetonate(
  hitCount: number,
  tick = 20,
  mineId = 101,
  radiusPx = 68,
): CinderletDetonateEvent {
  return {
    type: 'cinderlet_detonate',
    tick,
    mineId,
    x: 270,
    y: 440,
    radiusPx,
    damage: 24,
    hitCount,
  };
}

function makeTrenchSpike(hitCount: number, tick = 20, radiusPx = 112): TrenchSpikeEvent {
  return {
    type: 'trench_spike',
    tick,
    x: 270,
    y: 780,
    radiusPx,
    damage: 45,
    hitCount,
  };
}

function makeEmergencyBulkhead(invulnTicks = 132, tick = 20): EmergencyBulkheadEvent {
  return {
    type: 'emergency_bulkhead',
    tick,
    invulnTicks,
    remainingHp: 1,
  };
}

function makeSlagContagion(
  targetCount: number,
  chainDepth = 1,
  tick = 20,
  radiusPx = 135,
): SlagContagionEvent {
  return {
    type: 'slag_contagion',
    tick,
    x: 270,
    y: 410,
    radiusPx,
    damage: 26,
    targetCount,
    chainDepth,
  };
}

function makeDeployableSpawn(
  kind: DeployableKind,
  deployableId = 301,
  tick = 20,
): DeployableSpawnEvent {
  return {
    type: 'deployable_spawn',
    tick,
    deployableId,
    kind,
    x: kind === 'weld_drone' ? 96 : 270,
    y: kind === 'weld_drone' ? 826 : 620,
  };
}

function makeDeployableFire(
  kind: DeployableKind,
  deployableId = 301,
  tick = 20,
): DeployableFireEvent {
  return {
    type: 'deployable_fire',
    tick,
    deployableId,
    kind,
    x: 96,
    y: 826,
    targetX: 270,
    targetY: 810,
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

describe('Core Tactile Feel Rank #7 — Batch 3A & 3B Combat Audio Punch', () => {
  it('exports positive finite Batch 3 throttle constants consistent with sibling card cues', () => {
    for (const [name, value] of [
      ['CINDERLET_DETONATE_THROTTLE_MS', CINDERLET_DETONATE_THROTTLE_MS],
      ['TRENCH_SPIKE_THROTTLE_MS', TRENCH_SPIKE_THROTTLE_MS],
      ['EMERGENCY_BULKHEAD_THROTTLE_MS', EMERGENCY_BULKHEAD_THROTTLE_MS],
      ['SLAG_CONTAGION_THROTTLE_MS', SLAG_CONTAGION_THROTTLE_MS],
    ] as const) {
      expect(Number.isFinite(value), `${name} must be finite`).toBe(true);
      expect(value, `${name} must be >= 40ms`).toBeGreaterThanOrEqual(40);
      expect(value, `${name} must be <= 400ms`).toBeLessThanOrEqual(400);
    }
  });

  it('synthesizes 4 audibly distinct, headroom-safe Batch 3A/3B cues plus dedicated weld_drone arc-weld timbre', () => {
    const seed = 0x73c01;
    const bossDeathSnap = captureIsolated((e) => e.playBossDeathExplosion(), seed);
    const bossDeathEnv = measureEnvelopePeak(bossDeathSnap);

    const cinderletLow = captureIsolated((e) => e.playCinderletDetonate(0), seed);
    const cinderletHigh = captureIsolated((e) => e.playCinderletDetonate(5), seed);
    const trenchLow = captureIsolated((e) => e.playTrenchSpike(1), seed);
    const trenchHigh = captureIsolated((e) => e.playTrenchSpike(6), seed);
    const bulkheadDefault = captureIsolated((e) => e.playEmergencyBulkhead(132), seed);
    const bulkheadLong = captureIsolated((e) => e.playEmergencyBulkhead(210), seed);
    const contagionBase = captureIsolated((e) => e.playSlagContagion(1, 1), seed);
    const contagionChain = captureIsolated((e) => e.playSlagContagion(3, 3), seed);

    // Sibling comparisons so Batch 3 timbres never collapse into Batch 2B/1 sounds
    const slagMineStd = captureIsolated((e) => e.playSlagMineDetonate(false), seed);
    const bulwarkSlam = captureIsolated((e) => e.playBulwarkSlam(130), seed);
    const resonanceCrater = captureIsolated((e) => e.playResonanceCrater(3), seed);
    const capacitorStrike = captureIsolated((e) => e.playCapacitorStrike(3), seed);

    const batch3Variants = [
      { name: 'cinderlet_0', snap: cinderletLow },
      { name: 'cinderlet_5', snap: cinderletHigh },
      { name: 'trench_1', snap: trenchLow },
      { name: 'trench_6', snap: trenchHigh },
      { name: 'bulkhead_132', snap: bulkheadDefault },
      { name: 'bulkhead_210', snap: bulkheadLong },
      { name: 'contagion_1_1', snap: contagionBase },
      { name: 'contagion_3_3', snap: contagionChain },
    ] as const;

    const signatures = new Set<string>();
    for (const v of batch3Variants) {
      expect(v.snap.played, `${v.name} must synthesize`).toBe(true);
      const env = measureEnvelopePeak(v.snap);
      expect(env.peak, `${v.name} peak must be clearly audible`).toBeGreaterThan(0.18);
      expect(env.peak, `${v.name} peak must stay strictly below 0.85 headroom`).toBeLessThan(0.85);
      expect(env.peak, `${v.name} peak must stay below BossDeath`).toBeLessThan(bossDeathEnv.peak);
      expect(env.totalDurationSec, `${v.name} duration must be <= 0.42s`).toBeLessThanOrEqual(
        0.42,
      );
      const serialized = JSON.stringify(v.snap);
      expect(signatures.has(serialized), `${v.name} signature must be unique`).toBe(false);
      signatures.add(serialized);
    }

    // Distinctness vs nearest Batch 2B/1 siblings
    expect(JSON.stringify(cinderletHigh)).not.toBe(JSON.stringify(slagMineStd));
    expect(JSON.stringify(trenchHigh)).not.toBe(JSON.stringify(bulwarkSlam));
    expect(JSON.stringify(trenchHigh)).not.toBe(JSON.stringify(resonanceCrater));
    expect(JSON.stringify(contagionChain)).not.toBe(JSON.stringify(capacitorStrike));

    // Parameter scaling checks
    expect(measureEnvelopePeak(cinderletHigh).peak).toBeGreaterThan(
      measureEnvelopePeak(cinderletLow).peak,
    );
    expect(measureEnvelopePeak(trenchHigh).peak).toBeGreaterThan(
      measureEnvelopePeak(trenchLow).peak,
    );
    expect(measureEnvelopePeak(bulkheadLong).totalDurationSec).toBeGreaterThan(
      measureEnvelopePeak(bulkheadDefault).totalDurationSec,
    );
    expect(measureEnvelopePeak(contagionChain).peak).toBeGreaterThan(
      measureEnvelopePeak(contagionBase).peak,
    );

    // #59 Weld Drone deployable_spawn: dedicated precision electric arc-weld chirp, distinct from arc_pylon & shoulder_autocannon
    const spawnWeld = captureIsolated((e) => e.playDeployableSpawn('weld_drone'), seed);
    const spawnPylon = captureIsolated((e) => e.playDeployableSpawn('arc_pylon'), seed);
    const spawnCannon = captureIsolated((e) => e.playDeployableSpawn('shoulder_autocannon'), seed);
    const spawnDefault = captureIsolated((e) => e.playDeployableSpawn(undefined), seed);

    expect(spawnWeld.played).toBe(true);
    const weldSpawnEnv = measureEnvelopePeak(spawnWeld);
    expect(weldSpawnEnv.sumLayerPeak).toBeLessThan(0.5);
    expect(weldSpawnEnv.peak).toBeGreaterThan(0.12);
    expect(JSON.stringify(spawnWeld)).not.toBe(JSON.stringify(spawnPylon));
    expect(JSON.stringify(spawnWeld)).not.toBe(JSON.stringify(spawnCannon));
    expect(JSON.stringify(spawnCannon)).toBe(JSON.stringify(spawnDefault));
    // Verify ascending precision arc-weld frequency sweeps on weld_drone
    const weldAscendingOscs = spawnWeld.oscs.filter((o) => {
      const start = o.freqOps[0]?.value ?? 0;
      const end = o.freqOps[o.freqOps.length - 1]?.value ?? 0;
      return end > start;
    }).length;
    expect(weldAscendingOscs).toBeGreaterThanOrEqual(2);

    // #59 Weld Drone deployable_fire: compact quiet repair-arc zap (<= 0.09 sumPeak, <= 0.055s), distinct from pylon & cannon
    const fireWeld = captureIsolated((e) => e.playDeployableFire('weld_drone'), seed);
    const firePylon = captureIsolated((e) => e.playDeployableFire('arc_pylon'), seed);
    const fireCannon = captureIsolated((e) => e.playDeployableFire('shoulder_autocannon'), seed);
    expect(fireWeld.played).toBe(true);
    const weldFireEnv = measureEnvelopePeak(fireWeld);
    expect(weldFireEnv.sumLayerPeak).toBeLessThanOrEqual(0.09 + 1e-6);
    expect(weldFireEnv.totalDurationSec).toBeLessThanOrEqual(0.055 + 1e-6);
    expect(JSON.stringify(fireWeld)).not.toBe(JSON.stringify(firePylon));
    expect(JSON.stringify(fireWeld)).not.toBe(JSON.stringify(fireCannon));

    // Deterministic replay on identical seed
    expect(captureIsolated((e) => e.playEmergencyBulkhead(132), seed)).toEqual(bulkheadDefault);
  });

  it('routes all Batch 3A & 3B events through consumeSimEvents with max-finite coalescing, trench_spike hitCount<=0 skip, and exact acoustic parity', () => {
    // 1. #39 cinderlet_detonate: same-tick [0, 4, 2] coalesces to 1 playCinderletDetonate(4), and single 0-hit still plays
    const cinderSeed = 0x73d01;
    const refCinder4 = captureIsolated((e) => e.playCinderletDetonate(4), cinderSeed);
    const refCinder0 = captureIsolated((e) => e.playCinderletDetonate(0), cinderSeed);

    const cinderBatch = createHarness({ seed: cinderSeed });
    const cinderSpy = vi.spyOn(cinderBatch.engine, 'playCinderletDetonate');
    cinderBatch.engine.consumeSimEvents([
      makeCinderletDetonate(0, 20, 1),
      makeCinderletDetonate(4, 20, 2),
      makeCinderletDetonate(2, 20, 3),
    ]);
    expect(cinderSpy).toHaveBeenCalledTimes(1);
    expect(cinderSpy).toHaveBeenCalledWith(4);
    expect(cinderBatch.engine.getTelemetry().playedCount).toBe(1);
    expect(cinderBatch.engine.getTelemetry().throttledCount).toBe(0);
    expect(captureSnapshot(cinderBatch.ctx)).toEqual(refCinder4);
    assertWebAudioParamHygiene(cinderBatch.ctx);
    cinderBatch.engine.dispose();

    const cinderZero = createHarness({ seed: cinderSeed });
    const cinderZeroSpy = vi.spyOn(cinderZero.engine, 'playCinderletDetonate');
    cinderZero.engine.consumeSimEvents([makeCinderletDetonate(0, 20, 9)]);
    expect(cinderZeroSpy).toHaveBeenCalledTimes(1);
    expect(cinderZeroSpy).toHaveBeenCalledWith(0);
    expect(captureSnapshot(cinderZero.ctx)).toEqual(refCinder0);
    cinderZero.engine.dispose();

    // 2. #52 trench_spike: same-tick [2, 6, 1] coalesces to playTrenchSpike(6); hitCount <= 0 is skipped!
    const trenchSeed = 0x73d02;
    const refTrench6 = captureIsolated((e) => e.playTrenchSpike(6), trenchSeed);
    const refTrench3 = captureIsolated((e) => e.playTrenchSpike(3), trenchSeed);

    const trenchBatch = createHarness({ seed: trenchSeed });
    const trenchSpy = vi.spyOn(trenchBatch.engine, 'playTrenchSpike');
    trenchBatch.engine.consumeSimEvents([
      makeTrenchSpike(2),
      makeTrenchSpike(6),
      makeTrenchSpike(1),
    ]);
    expect(trenchSpy).toHaveBeenCalledTimes(1);
    expect(trenchSpy).toHaveBeenCalledWith(6);
    expect(trenchBatch.engine.getTelemetry().playedCount).toBe(1);
    expect(trenchBatch.engine.getTelemetry().throttledCount).toBe(0);
    expect(captureSnapshot(trenchBatch.ctx)).toEqual(refTrench6);
    assertWebAudioParamHygiene(trenchBatch.ctx);
    trenchBatch.engine.dispose();

    const trenchSkip = createHarness({ seed: trenchSeed });
    const trenchSkipSpy = vi.spyOn(trenchSkip.engine, 'playTrenchSpike');
    trenchSkip.engine.consumeSimEvents([makeTrenchSpike(0), makeTrenchSpike(-2)]);
    expect(trenchSkipSpy).not.toHaveBeenCalled();
    expect(trenchSkip.engine.getTelemetry().playedCount).toBe(0);
    expect(trenchSkip.engine.getTelemetry().throttledCount).toBe(0);
    expect(trenchSkip.ctx.allVoiceNodes.length).toBe(0);
    trenchSkip.engine.dispose();

    const trenchMixedZero = createHarness({ seed: trenchSeed });
    const trenchMixedSpy = vi.spyOn(trenchMixedZero.engine, 'playTrenchSpike');
    trenchMixedZero.engine.consumeSimEvents([makeTrenchSpike(0), makeTrenchSpike(3)]);
    expect(trenchMixedSpy).toHaveBeenCalledTimes(1);
    expect(trenchMixedSpy).toHaveBeenCalledWith(3);
    expect(captureSnapshot(trenchMixedZero.ctx)).toEqual(refTrench3);
    trenchMixedZero.engine.dispose();

    // 3. #53 emergency_bulkhead: coalesces same-tick events via max finite invulnTicks
    const bulkSeed = 0x73d03;
    const refBulk = captureIsolated((e) => e.playEmergencyBulkhead(168), bulkSeed);

    const bulkBatch = createHarness({ seed: bulkSeed });
    const bulkSpy = vi.spyOn(bulkBatch.engine, 'playEmergencyBulkhead');
    bulkBatch.engine.consumeSimEvents([
      makeEmergencyBulkhead(90),
      makeEmergencyBulkhead(168),
      makeEmergencyBulkhead(132),
    ]);
    expect(bulkSpy).toHaveBeenCalledTimes(1);
    expect(bulkSpy).toHaveBeenCalledWith(168);
    expect(bulkBatch.engine.getTelemetry().playedCount).toBe(1);
    expect(bulkBatch.engine.getTelemetry().throttledCount).toBe(0);
    expect(captureSnapshot(bulkBatch.ctx)).toEqual(refBulk);
    assertWebAudioParamHygiene(bulkBatch.ctx);
    bulkBatch.engine.dispose();

    // 4. #45 slag_contagion: coalesces same-tick chain outbreaks via max finite targetCount & chainDepth
    const contSeed = 0x73d04;
    const refCont = captureIsolated((e) => e.playSlagContagion(3, 3), contSeed);

    const contBatch = createHarness({ seed: contSeed });
    const contSpy = vi.spyOn(contBatch.engine, 'playSlagContagion');
    contBatch.engine.consumeSimEvents([
      makeSlagContagion(1, 1),
      makeSlagContagion(3, 2),
      makeSlagContagion(2, 3),
    ]);
    expect(contSpy).toHaveBeenCalledTimes(1);
    expect(contSpy).toHaveBeenCalledWith(3, 3);
    expect(contBatch.engine.getTelemetry().playedCount).toBe(1);
    expect(contBatch.engine.getTelemetry().throttledCount).toBe(0);
    expect(captureSnapshot(contBatch.ctx)).toEqual(refCont);
    assertWebAudioParamHygiene(contBatch.ctx);
    contBatch.engine.dispose();

    // 5. #59 weld_drone deployable_spawn (dual-bay same-tick spawn coalesces to 1 weld_drone chirp)
    const weldSeed = 0x73d05;
    const refWeldSpawn = captureIsolated((e) => e.playDeployableSpawn('weld_drone'), weldSeed);
    const weldSpawnBatch = createHarness({ seed: weldSeed });
    const weldSpawnSpy = vi.spyOn(weldSpawnBatch.engine, 'playDeployableSpawn');
    weldSpawnBatch.engine.consumeSimEvents([
      makeDeployableSpawn('weld_drone', 1),
      makeDeployableSpawn('weld_drone', 2),
    ]);
    expect(weldSpawnSpy).toHaveBeenCalledTimes(1);
    expect(weldSpawnSpy).toHaveBeenCalledWith('weld_drone');
    expect(weldSpawnBatch.engine.getTelemetry().playedCount).toBe(1);
    expect(weldSpawnBatch.engine.getTelemetry().throttledCount).toBe(0);
    expect(captureSnapshot(weldSpawnBatch.ctx)).toEqual(refWeldSpawn);
    weldSpawnBatch.engine.dispose();

    // Mixed [shoulder_autocannon, weld_drone] prefers weld_drone; [shoulder_autocannon, arc_pylon] still prefers arc_pylon
    const mixedWeld = createHarness({ seed: weldSeed });
    const mixedWeldSpy = vi.spyOn(mixedWeld.engine, 'playDeployableSpawn');
    mixedWeld.engine.consumeSimEvents([
      makeDeployableSpawn('shoulder_autocannon', 10),
      makeDeployableSpawn('weld_drone', 11),
    ]);
    expect(mixedWeldSpy).toHaveBeenCalledTimes(1);
    expect(mixedWeldSpy).toHaveBeenCalledWith('weld_drone');
    mixedWeld.engine.dispose();

    const mixedPylon = createHarness({ seed: weldSeed });
    const mixedPylonSpy = vi.spyOn(mixedPylon.engine, 'playDeployableSpawn');
    mixedPylon.engine.consumeSimEvents([
      makeDeployableSpawn('weld_drone', 11),
      makeDeployableSpawn('arc_pylon', 12),
    ]);
    expect(mixedPylonSpy).toHaveBeenCalledTimes(1);
    expect(mixedPylonSpy).toHaveBeenCalledWith('arc_pylon');
    mixedPylon.engine.dispose();
  });

  it('sanitizes NaN, Infinity, and negative payloads safely across direct calls and consumeSimEvents batches', () => {
    const cases: ReadonlyArray<{
      readonly label: string;
      readonly makeEv: (v: number) => SimEvent;
      readonly finiteVal: number;
      readonly directFinite: (e: ProceduralSoundEngine) => boolean;
      readonly directDefault: (e: ProceduralSoundEngine) => boolean;
      readonly directBadArgs: ReadonlyArray<(e: ProceduralSoundEngine) => boolean>;
    }> = [
      {
        label: 'cinderlet_detonate',
        makeEv: (v) => makeCinderletDetonate(v),
        finiteVal: 4,
        directFinite: (e) => e.playCinderletDetonate(4),
        directDefault: (e) => e.playCinderletDetonate(undefined),
        directBadArgs: [
          (e) => e.playCinderletDetonate(Number.NaN),
          (e) => e.playCinderletDetonate(Number.POSITIVE_INFINITY),
          (e) => e.playCinderletDetonate(-50),
        ],
      },
      {
        label: 'trench_spike',
        makeEv: (v) => makeTrenchSpike(v),
        finiteVal: 5,
        directFinite: (e) => e.playTrenchSpike(5),
        directDefault: (e) => e.playTrenchSpike(undefined),
        directBadArgs: [
          (e) => e.playTrenchSpike(Number.NaN),
          (e) => e.playTrenchSpike(Number.POSITIVE_INFINITY),
          (e) => e.playTrenchSpike(-10),
        ],
      },
      {
        label: 'emergency_bulkhead',
        makeEv: (v) => makeEmergencyBulkhead(v),
        finiteVal: 180,
        directFinite: (e) => e.playEmergencyBulkhead(180),
        directDefault: (e) => e.playEmergencyBulkhead(undefined),
        directBadArgs: [
          (e) => e.playEmergencyBulkhead(Number.NaN),
          (e) => e.playEmergencyBulkhead(Number.POSITIVE_INFINITY),
          (e) => e.playEmergencyBulkhead(-20),
        ],
      },
      {
        label: 'slag_contagion',
        makeEv: (v) => makeSlagContagion(v, 1),
        finiteVal: 4,
        directFinite: (e) => e.playSlagContagion(4, 1),
        directDefault: (e) => e.playSlagContagion(undefined, 1),
        directBadArgs: [
          (e) => e.playSlagContagion(Number.NaN, Number.NaN),
          (e) => e.playSlagContagion(Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY),
          (e) => e.playSlagContagion(-4, -2),
        ],
      },
    ];

    for (let i = 0; i < cases.length; i += 1) {
      const c = cases[i]!;
      const seed = 0x73e10 + i;
      const refFinSnap = captureIsolated(c.directFinite, seed);
      const refDefSnap = captureIsolated(c.directDefault, seed);

      // Mixed finite + non-finite batches always resolve to the finite value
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

      // Single NaN falls back identically to undefined default
      const hNan = createHarness({ seed });
      expect(() => hNan.engine.consumeSimEvents([c.makeEv(Number.NaN)])).not.toThrow();
      expect(captureSnapshot(hNan.ctx), `${c.label} NaN fallback`).toEqual(refDefSnap);
      assertWebAudioParamHygiene(hNan.ctx);
      hNan.engine.dispose();

      // Direct non-finite / negative invocations produce clean finite WebAudio params
      const hDirect = createHarness({ seed });
      for (let j = 0; j < c.directBadArgs.length; j += 1) {
        hDirect.ctx.currentTime += 1.0;
        expect(c.directBadArgs[j]!(hDirect.engine), `${c.label} direct bad arg #${j}`).toBe(true);
        assertWebAudioParamHygiene(hDirect.ctx);
      }
      hDirect.engine.dispose();
    }

    // trench_spike with -Infinity alone is skipped cleanly (<= 0)
    const hTrenchNegInf = createHarness({ seed: 0x73e99 });
    hTrenchNegInf.engine.consumeSimEvents([makeTrenchSpike(Number.NEGATIVE_INFINITY)]);
    expect(hTrenchNegInf.engine.getTelemetry().playedCount).toBe(0);
    expect(hTrenchNegInf.ctx.allVoiceNodes.length).toBe(0);
    hTrenchNegInf.engine.dispose();
  });

  it('enforces exact throttle windows, Priority-4 bulkhead preemption under MAX_VOICES saturation, and zero-leak cleanup', () => {
    const throttles: ReadonlyArray<{
      readonly name: string;
      readonly throttleMs: number;
      readonly invoke: (e: ProceduralSoundEngine) => boolean;
    }> = [
      {
        name: 'cinderlet_detonate',
        throttleMs: CINDERLET_DETONATE_THROTTLE_MS,
        invoke: (e) => e.playCinderletDetonate(3),
      },
      {
        name: 'trench_spike',
        throttleMs: TRENCH_SPIKE_THROTTLE_MS,
        invoke: (e) => e.playTrenchSpike(4),
      },
      {
        name: 'emergency_bulkhead',
        throttleMs: EMERGENCY_BULKHEAD_THROTTLE_MS,
        invoke: (e) => e.playEmergencyBulkhead(132),
      },
      {
        name: 'slag_contagion',
        throttleMs: SLAG_CONTAGION_THROTTLE_MS,
        invoke: (e) => e.playSlagContagion(2, 2),
      },
    ];

    for (let i = 0; i < throttles.length; i += 1) {
      const t = throttles[i]!;
      const { ctx, engine } = createHarness({ seed: 0x73f00 + i });
      expect(t.invoke(engine), `${t.name} initial play`).toBe(true);

      // Strictly inside throttle window -> blocked
      ctx.currentTime += (t.throttleMs - 5) / 1000;
      expect(t.invoke(engine), `${t.name} throttled before window`).toBe(false);
      expect(engine.getTelemetry().throttledCount).toBe(1);

      // Past throttle window -> plays cleanly
      ctx.currentTime += 0.01;
      expect(t.invoke(engine), `${t.name} allowed after window`).toBe(true);
      expect(engine.getTelemetry().playedCount).toBe(2);
      assertWebAudioParamHygiene(ctx);
      ctx.triggerAllEnded();
      expect(engine.getTelemetry().activeVoices).toBe(0);
      engine.dispose();
    }

    // Priority-4 Emergency Bulkhead MUST preempt a saturated MAX_VOICES pool of priority-3 voices!
    const sat = createHarness({ seed: 0x73f40, maxVoices: 2 });
    expect(sat.engine.playTrenchSpike(4)).toBe(true); // P3
    expect(sat.engine.playBulwarkSlam(140)).toBe(true); // P3
    expect(sat.engine.getTelemetry().activeVoices).toBe(2);

    // Priority-1 weld_drone fire must NOT preempt P3 voices
    expect(sat.engine.playDeployableFire('weld_drone')).toBe(false);
    // Priority-4 emergency_bulkhead MUST preempt a P3 voice!
    expect(sat.engine.playEmergencyBulkhead(132)).toBe(true);
    expect(sat.engine.getTelemetry().activeVoices).toBe(2);
    assertWebAudioParamHygiene(sat.ctx);
    sat.ctx.triggerAllEnded();
    expect(sat.engine.getTelemetry().activeVoices).toBe(0);
    sat.engine.dispose();
  });

  it('stays bounded under a 60-tick dense Batch 3 combat storm with zero hot-path allocs, silence guards, and AshtideScene forwarding', () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const { ctx, engine } = createHarness({ seed: 0x73f90, maxVoices: MAX_VOICES });
    const poolRaw: unknown = Reflect.get(engine, 'voiceRecordPool');
    expect(Array.isArray(poolRaw)).toBe(true);
    expect((poolRaw as readonly unknown[]).length).toBeLessThanOrEqual(MAX_VOICES + 6);

    const stormBatch: readonly SimEvent[] = [
      makeCinderletDetonate(1, 20, 1),
      makeCinderletDetonate(4, 20, 2),
      makeTrenchSpike(0, 20),
      makeTrenchSpike(5, 20),
      makeEmergencyBulkhead(132, 20),
      makeSlagContagion(2, 1, 20),
      makeSlagContagion(3, 3, 20),
      makeDeployableSpawn('weld_drone', 51, 20),
      makeDeployableSpawn('weld_drone', 52, 20),
      makeDeployableFire('weld_drone', 51, 20),
    ];

    const setIterSpy = vi.spyOn(Set.prototype, Symbol.iterator);
    const filterSpy = vi.spyOn(Array.prototype, 'filter');
    const mapSpy = vi.spyOn(Array.prototype, 'map');
    const sliceSpy = vi.spyOn(Array.prototype, 'slice');
    const sortSpy = vi.spyOn(Array.prototype, 'sort');

    for (let tick = 0; tick < 60; tick += 1) {
      ctx.currentTime = 1.0 + tick * 0.05;
      engine.consumeSimEvents(stormBatch);
      expect(engine.getTelemetry().activeVoices).toBeLessThanOrEqual(MAX_VOICES);
    }

    expect(setIterSpy).not.toHaveBeenCalled();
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

    // Lifecycle silence guards: muted, locked, suspended, no-context, disposed all emit 0 nodes
    const muted = createHarness({ seed: 0x73f91 });
    muted.engine.setMuted(true);
    muted.engine.consumeSimEvents(stormBatch);
    expect(muted.ctx.allVoiceNodes.length).toBe(0);
    muted.engine.dispose();

    const locked = createHarness({ seed: 0x73f92, autoUnlock: false });
    locked.engine.consumeSimEvents(stormBatch);
    expect(locked.ctx.allVoiceNodes.length).toBe(0);
    locked.engine.dispose();

    const suspended = createHarness({ seed: 0x73f93, state: 'suspended', autoUnlock: false });
    suspended.engine.consumeSimEvents(stormBatch);
    expect(suspended.ctx.allVoiceNodes.length).toBe(0);
    suspended.engine.dispose();

    const headless = new ProceduralSoundEngine({ contextFactory: () => null, seed: 0x73f94 });
    expect(headless.playCinderletDetonate(2)).toBe(false);
    expect(headless.playTrenchSpike(2)).toBe(false);
    expect(headless.playEmergencyBulkhead(132)).toBe(false);
    expect(headless.playSlagContagion(2, 1)).toBe(false);
    expect(headless.playDeployableSpawn('weld_drone')).toBe(false);
    expect(() => headless.consumeSimEvents(stormBatch)).not.toThrow();
    headless.dispose();

    // Static zero-GC + hygiene verification on src/audio/soundEngine.ts
    const soundSource = readFileSync(resolve(process.cwd(), 'src/audio/soundEngine.ts'), 'utf8');
    const consumeBody = extractMethodBody(soundSource, 'consumeSimEvents(');
    expect(consumeBody).not.toMatch(/\bnew\s+(?:Map|Set|Array)\b/);
    expect(consumeBody).not.toMatch(/\.\s*(?:filter|map|slice|sort)\s*\(/);
    expect(consumeBody).toContain('this.playCinderletDetonate(');
    expect(consumeBody).toContain('this.playTrenchSpike(');
    expect(consumeBody).toContain('this.playEmergencyBulkhead(');
    expect(consumeBody).toContain('this.playSlagContagion(');

    for (const methodSig of [
      'playCinderletDetonate(',
      'playTrenchSpike(',
      'playEmergencyBulkhead(',
      'playSlagContagion(',
      'playDeployableSpawn(',
      'playDeployableFire(',
    ] as const) {
      const body = extractMethodBody(soundSource, methodSig);
      expect(body, `${methodSig} must use renderVoice`).toContain('this.renderVoice(');
      expect(body, `${methodSig} must not allocate inline tones`).not.toMatch(
        /this\.renderVoice\s*\(\s*\[/,
      );
      expect(body, `${methodSig} must not allocate inline noises`).not.toMatch(
        /this\.renderVoice\s*\([^)]*,\s*\[/,
      );
      expect(body, `${methodSig} must not allocate inline filters`).not.toMatch(/\bfilter\s*:\s*\{/);
    }

    expect(soundSource).not.toMatch(/\bany\b/);
    expect(soundSource).not.toMatch(
      /@ts-ignore|@ts-expect-error|eslint-disable|console\.log|Math\.random/,
    );
    expect(soundSource).not.toMatch(/(?:^|[^a-z])waves?(?:[^a-z]|$)|\bzombies?\b|僵尸|丧尸/i);

    // Read-only verification that AshtideScene.dispatchAudioEvents forwards all 4 Batch 3 events + deployables unfiltered
    const sceneSource = readFileSync(resolve(process.cwd(), 'src/game/AshtideScene.ts'), 'utf8');
    const dispatchBody = extractMethodBody(sceneSource, 'private dispatchAudioEvents(');
    expect(dispatchBody).toContain('this.soundEngine.consumeSimEvents(events)');
    expect(dispatchBody).toContain('this.soundEngine.consumeSimEvents(filtered)');
    expect(dispatchBody).not.toContain("'cinderlet_detonate'");
    expect(dispatchBody).not.toContain("'trench_spike'");
    expect(dispatchBody).not.toContain("'emergency_bulkhead'");
    expect(dispatchBody).not.toContain("'slag_contagion'");
    expect(dispatchBody).not.toContain("'deployable_spawn'");
    expect(dispatchBody).not.toContain("'deployable_fire'");
  });
});
