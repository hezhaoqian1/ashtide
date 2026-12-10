import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ENEMY_SHIELD_BREAK_THROTTLE_MS,
  HIT_HEAVY_DAMAGE_THRESHOLD,
  HIT_HEAVY_THROTTLE_MS,
  HIT_LIGHT_DAMAGE_CEILING,
  HIT_LIGHT_THROTTLE_MS,
  HIT_SHIELD_ABSORB_THROTTLE_MS,
  HIT_SHIELD_BYPASS_THROTTLE_MS,
  MAX_VOICES,
  ProceduralSoundEngine,
  resolveHitImpactTier,
} from '../src/audio/index.ts';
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
  HitImpactTier,
  OscillatorNodeLike,
  PlayHitSoundOptions,
} from '../src/audio/index.ts';
import { HIT_PIERCE_THROTTLE_MS } from '../src/audio/soundEngine.ts';
import type { HitEvent } from '../src/sim/types.ts';

type OpKind = 'set' | 'lin' | 'exp' | 'cancel';

interface CapturedParamOp {
  readonly op: OpKind;
  readonly value: number;
  readonly time: number;
}

class CaptureAudioParam implements AudioParamLike {
  value: number;
  readonly ops: CapturedParamOp[] = [];
  private lastScheduledValue: number;
  private lastScheduledTime = Number.NEGATIVE_INFINITY;

  constructor(initial: number) {
    this.value = initial;
    this.lastScheduledValue = initial;
  }

  setValueAtTime(v: number, t: number): void {
    if (!Number.isFinite(v) || !Number.isFinite(t) || t < 0) {
      throw new RangeError(`setValueAtTime requires finite value and time >= 0, got (${v}, ${t})`);
    }
    this.value = v;
    this.lastScheduledValue = v;
    this.lastScheduledTime = t;
    this.ops.push({ op: 'set', value: v, time: t });
  }

  linearRampToValueAtTime(v: number, t: number): void {
    if (!Number.isFinite(v) || !Number.isFinite(t) || t < 0) {
      throw new RangeError(
        `linearRampToValueAtTime requires finite value and time >= 0, got (${v}, ${t})`,
      );
    }
    this.value = v;
    this.lastScheduledValue = v;
    this.lastScheduledTime = t;
    this.ops.push({ op: 'lin', value: v, time: t });
  }

  exponentialRampToValueAtTime(v: number, t: number): void {
    if (!Number.isFinite(v) || v < 0.0001) {
      throw new RangeError(`exponentialRampToValueAtTime target must be >= 0.0001, got ${v}`);
    }
    if (!Number.isFinite(this.lastScheduledValue) || this.lastScheduledValue <= 0) {
      throw new RangeError(
        `exponentialRampToValueAtTime start must be > 0, got ${this.lastScheduledValue}`,
      );
    }
    if (!Number.isFinite(t) || t < 0) {
      throw new RangeError(`exponentialRampToValueAtTime time must be >= 0, got ${t}`);
    }
    if (t <= this.lastScheduledTime) {
      throw new RangeError(
        `exponentialRampToValueAtTime time must strictly increase (${this.lastScheduledTime} -> ${t})`,
      );
    }
    this.value = v;
    this.lastScheduledValue = v;
    this.lastScheduledTime = t;
    this.ops.push({ op: 'exp', value: v, time: t });
  }

  cancelScheduledValues(t: number): void {
    if (!Number.isFinite(t) || t < 0) {
      throw new RangeError(`cancelScheduledValues requires finite time >= 0, got ${t}`);
    }
    this.lastScheduledTime = Number.NEGATIVE_INFINITY;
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

interface TriggerableCaptureSource {
  readonly disconnectCount: number;
  readonly stopCalls: number;
  triggerEnded(): void;
}

class CaptureOscillatorNode
  extends CaptureAudioNode
  implements OscillatorNodeLike, TriggerableCaptureSource
{
  type: OscillatorType = 'sine';
  readonly frequency = new CaptureAudioParam(440);
  onended: (() => unknown) | null = null;
  startedAt: number | null = null;
  stoppedAt: number | null = null;
  stopCalls = 0;
  private endedFired = false;

  start(when = 0): void {
    if (!Number.isFinite(when) || when < 0) {
      throw new RangeError(`Invalid CaptureOscillatorNode.start(${when})`);
    }
    this.startedAt = when;
  }

  stop(when?: number): void {
    this.stopCalls += 1;
    if (when !== undefined) {
      if (!Number.isFinite(when) || when < 0) {
        throw new RangeError(`Invalid CaptureOscillatorNode.stop(${when})`);
      }
      if (this.startedAt !== null && when < this.startedAt) {
        throw new RangeError(
          `CaptureOscillatorNode.stop(${when}) cannot precede start(${this.startedAt})`,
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
  stopCalls = 0;
  private endedFired = false;

  start(when = 0, offset?: number): void {
    if (!Number.isFinite(when) || when < 0) {
      throw new RangeError(`Invalid CaptureBufferSourceNode.start(${when})`);
    }
    if (offset !== undefined) {
      if (!Number.isFinite(offset) || offset < 0) {
        throw new RangeError(`Invalid CaptureBufferSourceNode offset(${offset})`);
      }
      if (this.buffer !== null) {
        const bufferDuration = this.buffer.length / this.buffer.sampleRate;
        if (Number.isFinite(bufferDuration) && bufferDuration > 0) {
          if (offset >= bufferDuration) {
            throw new RangeError(
              `CaptureBufferSourceNode offset (${offset}) must be < bufferDuration (${bufferDuration})`,
            );
          }
        } else if (offset !== 0) {
          throw new RangeError(
            `CaptureBufferSourceNode offset (${offset}) must be 0 for degenerate buffer`,
          );
        }
      }
    }
    this.startedAt = when;
    this.startedOffset = offset;
  }

  stop(when?: number): void {
    this.stopCalls += 1;
    if (when !== undefined) {
      if (!Number.isFinite(when) || when < 0) {
        throw new RangeError(`Invalid CaptureBufferSourceNode.stop(${when})`);
      }
      if (this.startedAt !== null && when < this.startedAt) {
        throw new RangeError(
          `CaptureBufferSourceNode.stop(${when}) cannot precede start(${this.startedAt})`,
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
  private bufCount = 0;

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
    const kind: 'white' | 'pink' = this.bufCount === 0 ? 'white' : 'pink';
    this.bufCount += 1;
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
  readonly loop: boolean;
  readonly startedAt: number | null;
  readonly startedOffset: number | undefined;
  readonly stoppedAt: number | null;
  readonly filter: FilterSnapshot | null;
  readonly gainOps: readonly CapturedParamOp[] | null;
}

interface VoiceSnapshot {
  readonly played: boolean;
  readonly baseTimeSec: number;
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

function sliceVoiceSnapshot(
  ctx: CaptureAudioContext,
  played: boolean,
  oscStart: number,
  bufStart: number,
  baseTimeSec = ctx.currentTime,
): VoiceSnapshot {
  return {
    played,
    baseTimeSec,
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
    seed: options.seed ?? 0x51a01,
    maxVoices: options.maxVoices,
  });
  engine.unlock();
  ctx.markGraphInitialized();
  return { ctx, engine };
}

function captureIsolated(
  fn: (engine: ProceduralSoundEngine) => boolean,
  seed = 0x51a01,
): VoiceSnapshot {
  const { ctx, engine } = createHarness({ seed });
  const baseTime = ctx.currentTime;
  const played = fn(engine);
  const snap = sliceVoiceSnapshot(ctx, played, 0, 0, baseTime);
  engine.dispose();
  return snap;
}

function getLayerPeakGain(gainOps: readonly CapturedParamOp[] | null): number {
  if (!gainOps) {
    return 0;
  }
  let maxVal = 0;
  for (const op of gainOps) {
    if (op.op !== 'cancel' && op.value > maxVal) {
      maxVal = op.value;
    }
  }
  return maxVal;
}

function getLayerDurationSec(gainOps: readonly CapturedParamOp[] | null): number {
  if (!gainOps || gainOps.length < 2) {
    return 0;
  }
  return gainOps[gainOps.length - 1]!.time - gainOps[0]!.time;
}

function getMaxVoiceDurationSec(snap: VoiceSnapshot): number {
  let maxDur = 0;
  for (const o of snap.oscs) {
    const dur = getLayerDurationSec(o.gainOps);
    if (dur > maxDur) maxDur = dur;
  }
  for (const n of snap.noises) {
    const dur = getLayerDurationSec(n.gainOps);
    if (dur > maxDur) maxDur = dur;
  }
  return maxDur;
}

function getNaiveSumPeak(snap: VoiceSnapshot): number {
  let sum = 0;
  for (const o of snap.oscs) {
    sum += getLayerPeakGain(o.gainOps);
  }
  for (const n of snap.noises) {
    sum += getLayerPeakGain(n.gainOps);
  }
  return sum;
}

function getSimultaneousT0Sum(snap: VoiceSnapshot): number {
  let sum = 0;
  for (const o of snap.oscs) {
    if (o.startedAt !== null && Math.abs(o.startedAt - snap.baseTimeSec) < 1e-6) {
      sum += getLayerPeakGain(o.gainOps);
    }
  }
  for (const n of snap.noises) {
    if (n.startedAt !== null && Math.abs(n.startedAt - snap.baseTimeSec) < 1e-6) {
      sum += getLayerPeakGain(n.gainOps);
    }
  }
  return sum;
}

function evalEnvelopeAt(ops: readonly CapturedParamOp[] | null, t: number): number {
  if (!ops || ops.length === 0) {
    return 0;
  }
  if (t < ops[0]!.time) {
    return 0;
  }
  for (let i = 1; i < ops.length; i += 1) {
    const prev = ops[i - 1]!;
    const curr = ops[i]!;
    if (t <= curr.time) {
      const span = curr.time - prev.time;
      if (span <= 0) {
        return curr.value;
      }
      const alpha = (t - prev.time) / span;
      if (curr.op === 'lin') {
        return prev.value + (curr.value - prev.value) * alpha;
      }
      if (curr.op === 'exp') {
        return prev.value * Math.pow(curr.value / prev.value, alpha);
      }
      return prev.value;
    }
  }
  return ops[ops.length - 1]!.value;
}

function getFullTimeDomainPeak(snap: VoiceSnapshot): number {
  const allOps: Array<readonly CapturedParamOp[]> = [];
  const sampleTimes = new Set<number>();
  let minTime = Number.POSITIVE_INFINITY;
  let maxTime = Number.NEGATIVE_INFINITY;

  const collect = (ops: readonly CapturedParamOp[] | null) => {
    if (!ops || ops.length === 0) return;
    allOps.push(ops);
    for (const op of ops) {
      sampleTimes.add(op.time);
      if (op.time < minTime) minTime = op.time;
      if (op.time > maxTime) maxTime = op.time;
    }
  };

  for (const o of snap.oscs) collect(o.gainOps);
  for (const n of snap.noises) collect(n.gainOps);

  if (!Number.isFinite(minTime) || !Number.isFinite(maxTime)) {
    return 0;
  }

  for (let t = minTime; t <= maxTime; t += 0.0005) {
    sampleTimes.add(t);
  }

  let peak = 0;
  for (const t of sampleTimes) {
    let sum = 0;
    for (const ops of allOps) {
      sum += evalEnvelopeAt(ops, t);
    }
    if (sum > peak) {
      peak = sum;
    }
  }
  return peak;
}

function assertADREnvelopeLaw(snap: VoiceSnapshot, label: string): void {
  const checkLayer = (ops: readonly CapturedParamOp[] | null, layerLabel: string) => {
    expect(ops, `${layerLabel} must have gain envelope`).not.toBeNull();
    const list = ops!;
    expect(list.length, `${layerLabel} must have >= 4 ADR ops`).toBeGreaterThanOrEqual(4);
    expect(list[0]!.op, `${layerLabel} starts with setValueAtTime(0)`).toBe('set');
    expect(list[0]!.value, `${layerLabel} starts at 0`).toBe(0);
    expect(list[1]!.op, `${layerLabel} ramps up linearly`).toBe('lin');
    expect(list[1]!.value, `${layerLabel} has positive peak`).toBeGreaterThan(0);

    const last = list[list.length - 1]!;
    const prev = list[list.length - 2]!;
    expect(prev.op, `${layerLabel} decays exponentially`).toBe('exp');
    expect(prev.value, `${layerLabel} exp target >= 0.0001`).toBeGreaterThanOrEqual(0.0001);
    expect(last.op, `${layerLabel} ends with linear ramp to 0`).toBe('lin');
    expect(last.value, `${layerLabel} ends at 0`).toBe(0);
    expect(last.time - prev.time, `${layerLabel} has 5ms tail fade`).toBeCloseTo(0.005, 5);
    for (let k = 1; k < list.length; k += 1) {
      expect(list[k]!.time, `${layerLabel} strictly monotonic time at op[${k}]`).toBeGreaterThan(
        list[k - 1]!.time,
      );
    }
  };

  for (let i = 0; i < snap.oscs.length; i += 1) {
    const osc = snap.oscs[i]!;
    checkLayer(osc.gainOps, `${label}.osc[${i}]`);
    for (const fOp of osc.freqOps) {
      expect(Number.isFinite(fOp.value), `${label}.osc[${i}] finite freq`).toBe(true);
      expect(fOp.value, `${label}.osc[${i}] freq >= 20Hz`).toBeGreaterThanOrEqual(20);
    }
    if (osc.filter) {
      for (const fOp of osc.filter.freqOps) {
        expect(Number.isFinite(fOp.value), `${label}.osc[${i}].filter finite freq`).toBe(true);
        expect(fOp.value).toBeGreaterThanOrEqual(20);
      }
    }
  }
  for (let i = 0; i < snap.noises.length; i += 1) {
    const noise = snap.noises[i]!;
    checkLayer(noise.gainOps, `${label}.noise[${i}]`);
    expect(noise.filter, `${label}.noise[${i}] must have filter`).not.toBeNull();
    for (const fOp of noise.filter!.freqOps) {
      expect(Number.isFinite(fOp.value), `${label}.noise[${i}].filter finite freq`).toBe(true);
      expect(fOp.value).toBeGreaterThanOrEqual(20);
    }
  }
}

function makeHitEvent(
  tick: number,
  index: number,
  overrides: {
    readonly damage?: number;
    readonly isCrit?: boolean;
    readonly shieldDamage?: number;
    readonly hpDamage?: number;
    readonly armorMitigated?: number;
    readonly hardness?: number;
    readonly piercedCount?: number;
    readonly bypassedShield?: boolean;
  } = {},
): HitEvent {
  const damage = overrides.damage ?? 34;
  const shieldDamage = overrides.shieldDamage ?? 0;
  const hpDamage = overrides.hpDamage ?? Math.max(0, damage - shieldDamage);
  return {
    type: 'hit',
    tick,
    targetId: 6000 + tick * 32 + index,
    x: 270,
    y: 420 - index * 10,
    damage,
    isCrit: overrides.isCrit ?? false,
    shieldDamage,
    hpDamage,
    armorMitigated: overrides.armorMitigated ?? 0,
    hardness: overrides.hardness ?? 0.35,
    piercedCount: overrides.piercedCount ?? 0,
    angle: -Math.PI / 2,
    flashMs: 65,
    ...(overrides.bypassedShield !== undefined ? { bypassedShield: overrides.bypassedShield } : {}),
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

describe('M1 Hit Impact Layering & Shield Audio Engine', () => {
  describe('resolveHitImpactTier & exported constants', () => {
    it('exports exact threshold and throttle constants from src/audio/index.ts', () => {
      expect(HIT_LIGHT_DAMAGE_CEILING).toBe(24);
      expect(HIT_HEAVY_DAMAGE_THRESHOLD).toBe(50);
      expect(HIT_LIGHT_THROTTLE_MS).toBe(28);
      expect(HIT_HEAVY_THROTTLE_MS).toBe(50);
      expect(HIT_PIERCE_THROTTLE_MS).toBe(18);
      expect(HIT_SHIELD_ABSORB_THROTTLE_MS).toBe(38);
      expect(HIT_SHIELD_BYPASS_THROTTLE_MS).toBe(36);
      expect(ENEMY_SHIELD_BREAK_THROTTLE_MS).toBe(70);
    });

    it('classifies all damage boundaries, malformed numbers, and explicit impactTier overrides accurately', () => {
      // Undefined / non-finite / non-positive default safely to medium (zero regression for existing callers)
      expect(resolveHitImpactTier()).toBe('medium');
      expect(resolveHitImpactTier(undefined)).toBe('medium');
      expect(resolveHitImpactTier(Number.NaN)).toBe('medium');
      expect(resolveHitImpactTier(Number.POSITIVE_INFINITY)).toBe('medium');
      expect(resolveHitImpactTier(Number.NEGATIVE_INFINITY)).toBe('medium');
      expect(resolveHitImpactTier(0)).toBe('medium');
      expect(resolveHitImpactTier(-0.01)).toBe('medium');
      expect(resolveHitImpactTier(-100)).toBe('medium');

      // Light tier: (0, 24) — ashrain=18, sentry=10, pylon=14, mawbore far pellet=20.16
      for (const dmg of [0.001, 10, 14, 18, 20.16, 23.9, 23.999]) {
        expect(resolveHitImpactTier(dmg), `damage=${dmg}`).toBe('light');
      }

      // Medium tier: [24, 50) — protects all legacy test fixtures 28 / 34 / 36
      for (const dmg of [24, 24.001, 28, 34, 36, 49.9, 49.999]) {
        expect(resolveHitImpactTier(dmg), `damage=${dmg}`).toBe('medium');
      }

      // Heavy tier: [50, +Inf) — mawbore close=56, cinderlob=89, ridgebreaker=100
      for (const dmg of [50, 50.001, 56, 89, 100, 250]) {
        expect(resolveHitImpactTier(dmg), `damage=${dmg}`).toBe('heavy');
      }

      // Explicit impactTier takes priority over numeric damage
      expect(resolveHitImpactTier(100, 'light')).toBe('light');
      expect(resolveHitImpactTier(10, 'medium')).toBe('medium');
      expect(resolveHitImpactTier(100, 'medium')).toBe('medium');
      expect(resolveHitImpactTier(10, 'heavy')).toBe('heavy');
      expect(resolveHitImpactTier(undefined, 'heavy')).toBe('heavy');
      expect(resolveHitImpactTier(Number.NaN, 'light')).toBe('light');
      expect(resolveHitImpactTier(0, 'heavy')).toBe('heavy');

      // Invalid runtime tier string falls back to numeric damage classification
      expect(resolveHitImpactTier(18, 'ultra' as HitImpactTier)).toBe('light');
      expect(resolveHitImpactTier(80, 'ultra' as HitImpactTier)).toBe('heavy');
    });
  });

  describe('Acoustic differentiation, headroom limits (< 0.85), and ADR envelope iron law', () => {
    it('differentiates light / medium / heavy / crit / heavy_crit / shield_absorb / armored / shield_bypass / shield_break across frequency, duration, layer count, and loudness', () => {
      const seed = 0x51b01;
      const light = captureIsolated(
        (e) => e.playHit({ isCrit: false, armorMitigated: false, damage: 18, hardness: 0.35 }),
        seed,
      );
      const medium = captureIsolated(
        (e) => e.playHit({ isCrit: false, armorMitigated: false, damage: 34, hardness: 0.35 }),
        seed,
      );
      const mediumUndef = captureIsolated(
        (e) => e.playHit({ isCrit: false, armorMitigated: false, hardness: 0.35 }),
        seed,
      );
      const heavy = captureIsolated(
        (e) => e.playHit({ isCrit: false, armorMitigated: false, damage: 89, hardness: 0.35 }),
        seed,
      );
      const heavyHardMax = captureIsolated(
        (e) => e.playHit({ isCrit: false, armorMitigated: false, damage: 100, hardness: 1.0 }),
        seed,
      );
      const heavyPierce6 = captureIsolated(
        (e) =>
          e.playHit({
            isCrit: false,
            armorMitigated: false,
            damage: 100,
            hardness: 1.0,
            piercedCount: 6,
          }),
        seed,
      );
      const lightPierce2 = captureIsolated(
        (e) =>
          e.playHit({
            isCrit: false,
            armorMitigated: false,
            damage: 18,
            hardness: 0.35,
            piercedCount: 2,
          }),
        seed,
      );
      const mediumPierce2 = captureIsolated(
        (e) =>
          e.playHit({
            isCrit: false,
            armorMitigated: false,
            hardness: 0.35,
            piercedCount: 2,
          }),
        seed,
      );
      const critNormal = captureIsolated(
        (e) => e.playHit({ isCrit: true, armorMitigated: false, damage: 36, hardness: 0.4 }),
        seed,
      );
      const critUndef = captureIsolated(
        (e) => e.playHit({ isCrit: true, armorMitigated: false, hardness: 0.4 }),
        seed,
      );
      const critHeavy = captureIsolated(
        (e) => e.playHit({ isCrit: true, armorMitigated: false, damage: 89, hardness: 0.4 }),
        seed,
      );
      const shieldAbsorb = captureIsolated(
        (e) =>
          e.playHit({
            isCrit: false,
            armorMitigated: false,
            damage: 18,
            shieldDamage: 18,
            hpDamage: 0,
          }),
        seed,
      );
      const shieldAbsorbWithArmor = captureIsolated(
        (e) =>
          e.playHit({
            isCrit: false,
            armorMitigated: true,
            damage: 14,
            shieldDamage: 14,
            hpDamage: 0,
            hardness: 1.0,
          }),
        seed,
      );
      const shieldPartialSpill = captureIsolated(
        (e) =>
          e.playHit({
            isCrit: false,
            armorMitigated: false,
            damage: 89,
            shieldDamage: 12,
            hpDamage: 77,
            hardness: 0.35,
          }),
        seed,
      );
      const armored = captureIsolated(
        (e) => e.playHit({ isCrit: false, armorMitigated: true, damage: 28, hardness: 1.0 }),
        seed,
      );
      const shieldBypass = captureIsolated(
        (e) =>
          e.playHit({
            isCrit: false,
            armorMitigated: false,
            damage: 34,
            bypassedShield: true,
          }),
        seed,
      );
      const shieldBlockClang = captureIsolated((e) => e.playShieldBlockClang(), seed);
      const shieldBreakNormal = captureIsolated((e) => e.playEnemyShieldBreak(false), seed);
      const shieldBreakBoss = captureIsolated((e) => e.playEnemyShieldBreak(true), seed);
      const bossDeath = captureIsolated((e) => e.playBossDeathExplosion(), seed);

      // 1. Legacy bit-exact parity for medium, medium crit, light+pierce
      expect(medium).toEqual(mediumUndef);
      expect(critNormal).toEqual(critUndef);
      expect(lightPierce2).toEqual(mediumPierce2);
      expect(shieldAbsorbWithArmor).toEqual(shieldAbsorb);
      expect(shieldPartialSpill).toEqual(heavy);

      // Realistic Card #31 shield bypass against shielded enemy with shieldDamageReduction > 0 (armorMitigated > 0)
      const bypassReal = captureIsolated(
        (e) =>
          e.playHit({
            isCrit: false,
            armorMitigated: true,
            damage: 34,
            shieldDamage: 10,
            hpDamage: 24,
            bypassedShield: true,
            hardness: 0.9,
          }),
        seed,
      );
      const bypassPhaseGated = captureIsolated(
        (e) =>
          e.playHit({
            isCrit: false,
            armorMitigated: true,
            damage: 10,
            shieldDamage: 10,
            hpDamage: 0,
            bypassedShield: true,
            hardness: 0.9,
          }),
        seed,
      );
      expect(bypassReal).toEqual(shieldBypass);
      expect(bypassPhaseGated).toEqual(shieldBypass);

      // Omitted hpDamage with damage > shieldDamage implies HP spill (must route to heavy, NOT pure shield absorb)
      const spillOmittedHp = captureIsolated(
        (e) =>
          e.playHit({
            isCrit: false,
            armorMitigated: false,
            damage: 50,
            shieldDamage: 20,
            hardness: 0.35,
          }),
        seed,
      );
      expect(spillOmittedHp).toEqual(heavy);

      // Malformed non-finite hpDamage (NaN / +Infinity) must NOT falsely classify as pure shield absorb
      const malformedNanHp = captureIsolated(
        (e) =>
          e.playHit({
            isCrit: false,
            armorMitigated: false,
            damage: 34,
            shieldDamage: 12,
            hpDamage: Number.NaN,
            hardness: 0.35,
          }),
        seed,
      );
      const malformedInfHp = captureIsolated(
        (e) =>
          e.playHit({
            isCrit: false,
            armorMitigated: false,
            damage: 34,
            shieldDamage: 12,
            hpDamage: Number.POSITIVE_INFINITY,
            hardness: 0.35,
          }),
        seed,
      );
      expect(malformedNanHp).toEqual(medium);
      expect(malformedInfHp).toEqual(medium);

      // Pure shield absorb still holds when hpDamage is omitted and damage is omitted or <= shieldDamage
      const pureAbsorbOmittedAll = captureIsolated(
        (e) => e.playHit({ isCrit: false, armorMitigated: false, shieldDamage: 20 }),
        seed,
      );
      const pureAbsorbEqualDmg = captureIsolated(
        (e) => e.playHit({ isCrit: false, armorMitigated: false, damage: 20, shieldDamage: 20 }),
        seed,
      );
      expect(pureAbsorbOmittedAll).toEqual(shieldAbsorb);
      expect(pureAbsorbEqualDmg).toEqual(shieldAbsorb);

      // 2. Layer counts
      expect(light.oscs.length).toBe(1);
      expect(light.noises.length).toBe(1);
      expect(medium.oscs.length).toBe(1);
      expect(medium.noises.length).toBe(1);
      expect(heavy.oscs.length).toBe(2);
      expect(heavy.noises.length).toBe(1);
      expect(heavyPierce6.oscs.length).toBe(3);
      expect(heavyPierce6.noises.length).toBe(1);
      expect(critNormal.oscs.length).toBe(2);
      expect(critNormal.noises.length).toBe(0);
      expect(critHeavy.oscs.length).toBe(3);
      expect(critHeavy.noises.length).toBe(1);
      expect(shieldAbsorb.oscs.length).toBe(2);
      expect(shieldAbsorb.noises.length).toBe(1);
      expect(armored.oscs.length).toBe(2);
      expect(armored.noises.length).toBe(1);
      expect(shieldBypass.oscs.length).toBe(2);
      expect(shieldBypass.noises.length).toBe(1);
      expect(shieldBreakNormal.oscs.length).toBe(3);
      expect(shieldBreakNormal.noises.length).toBe(1);
      expect(shieldBreakBoss.oscs.length).toBe(3);
      expect(shieldBreakBoss.noises.length).toBe(1);

      // 3. Light < Medium < Heavy monotonic weight: deeper fundamental, longer duration, louder peak
      const lightHz = light.oscs[0]!.freqOps[0]!.value;
      const mediumHz = medium.oscs[0]!.freqOps[0]!.value;
      const heavyHz = heavy.oscs[0]!.freqOps[0]!.value;
      expect(lightHz).toBeGreaterThan(mediumHz);
      expect(mediumHz).toBeGreaterThan(heavyHz);
      expect(heavy.oscs[0]!.type).toBe('sine');
      expect(heavy.oscs[1]!.filter?.type).toBe('lowpass');

      expect(getMaxVoiceDurationSec(light)).toBeCloseTo(0.03, 4);
      expect(getMaxVoiceDurationSec(medium)).toBeCloseTo(0.045, 4);
      expect(getMaxVoiceDurationSec(heavy)).toBeCloseTo(0.11, 4);
      expect(getMaxVoiceDurationSec(light)).toBeLessThan(getMaxVoiceDurationSec(medium));
      expect(getMaxVoiceDurationSec(medium)).toBeLessThan(getMaxVoiceDurationSec(heavy));

      expect(getFullTimeDomainPeak(light)).toBeLessThan(getFullTimeDomainPeak(medium));
      expect(getFullTimeDomainPeak(medium)).toBeLessThan(getFullTimeDomainPeak(heavy));
      expect(getFullTimeDomainPeak(heavy)).toBeLessThan(getFullTimeDomainPeak(critHeavy));
      expect(getFullTimeDomainPeak(heavyHardMax)).toBeLessThan(getFullTimeDomainPeak(critHeavy));
      expect(getNaiveSumPeak(shieldBreakBoss)).toBeLessThan(0.835);

      // 4. Heavy crit vs normal crit: deeper sub-impact, longer duration, +6ms shimmer, highpass crack
      expect(critHeavy.oscs[0]!.freqOps[0]!.value).toBeLessThan(critNormal.oscs[0]!.freqOps[0]!.value);
      expect(getMaxVoiceDurationSec(critHeavy)).toBeGreaterThan(getMaxVoiceDurationSec(critNormal));
      expect(critHeavy.oscs[2]!.startedAt! - critHeavy.baseTimeSec).toBeCloseTo(0.006, 5);
      expect(critHeavy.noises[0]!.filter?.type).toBe('highpass');
      expect(getSimultaneousT0Sum(critHeavy)).toBeLessThan(0.78);
      expect(getFullTimeDomainPeak(critHeavy)).toBeLessThan(0.78);

      // 5. Shield absorb vs tower-shield clang vs flesh hit vs armored
      const absorbStartHz = shieldAbsorb.oscs[0]!.freqOps[0]!.value;
      const clangStartHz = shieldBlockClang.oscs[0]!.freqOps[0]!.value;
      expect(absorbStartHz).toBeGreaterThan(1050);
      expect(clangStartHz).toBeLessThan(320);
      expect(absorbStartHz).toBeGreaterThan(clangStartHz * 3);
      expect(shieldAbsorb.oscs[1]!.filter?.type).toBe('bandpass');
      expect(shieldAbsorb.oscs[1]!.filter?.qOps[0]?.value).toBeCloseTo(4.6, 4);
      expect(shieldAbsorb.noises[0]!.filter?.freqOps.length).toBe(2); // swept 2900 -> 1850 Hz
      expect(armored.oscs[0]!.freqOps.length).toBe(1); // constant sine 1480 Hz
      expect(armored.oscs[1]!.filter).toBeNull();
      expect(getFullTimeDomainPeak(shieldAbsorb)).toBeLessThan(0.72);

      // 6. Shield bypass: flesh triangle + high sawtooth slice + 3600Hz highpass noise
      expect(shieldBypass.oscs[0]!.type).toBe('triangle');
      expect(shieldBypass.oscs[1]!.type).toBe('sawtooth');
      expect(shieldBypass.oscs[1]!.filter?.type).toBe('bandpass');
      expect(shieldBypass.oscs[1]!.filter?.qOps[0]?.value).toBeCloseTo(3.6, 4);
      expect(shieldBypass.noises[0]!.filter?.type).toBe('highpass');
      expect(getFullTimeDomainPeak(shieldBypass)).toBeLessThan(0.7);

      // 7. Heavy pierce escalation: harmonic ping at 880 * (1 + 6 * 0.06) = 1196.8 Hz, Q=6.0
      expect(heavyPierce6.oscs[2]!.type).toBe('sine');
      expect(heavyPierce6.oscs[2]!.freqOps[0]!.value).toBeCloseTo(880 * 1.36, 4);
      expect(heavyPierce6.oscs[2]!.filter?.type).toBe('bandpass');
      expect(heavyPierce6.oscs[2]!.filter?.qOps[0]?.value).toBeCloseTo(6.0, 4);

      // 8. Enemy shield break (normal vs boss): staggered +14ms crystal shard, boss deeper/longer/louder
      expect(shieldBreakNormal.oscs[2]!.startedAt! - shieldBreakNormal.baseTimeSec).toBeCloseTo(0.014, 5);
      expect(shieldBreakBoss.oscs[2]!.startedAt! - shieldBreakBoss.baseTimeSec).toBeCloseTo(0.014, 5);
      expect(shieldBreakBoss.oscs[0]!.freqOps[0]!.value).toBeLessThan(
        shieldBreakNormal.oscs[0]!.freqOps[0]!.value,
      );
      expect(getMaxVoiceDurationSec(shieldBreakBoss)).toBeGreaterThan(
        getMaxVoiceDurationSec(shieldBreakNormal),
      );
      expect(getFullTimeDomainPeak(shieldBreakBoss)).toBeGreaterThan(
        getFullTimeDomainPeak(shieldBreakNormal),
      );

      // 9. Strict headroom (< 0.85 AND below Boss Death) and ADR law across EVERY new sound
      const bossDeathPeak = getFullTimeDomainPeak(bossDeath);
      const checkedVoices: ReadonlyArray<readonly [string, VoiceSnapshot]> = [
        ['light', light],
        ['medium', medium],
        ['heavy', heavy],
        ['heavyHardMax', heavyHardMax],
        ['heavyPierce6', heavyPierce6],
        ['critHeavy', critHeavy],
        ['shieldAbsorb', shieldAbsorb],
        ['shieldBypass', shieldBypass],
        ['shieldBreakNormal', shieldBreakNormal],
        ['shieldBreakBoss', shieldBreakBoss],
      ];

      for (const [label, snap] of checkedVoices) {
        expect(snap.played, `${label} must play`).toBe(true);
        assertADREnvelopeLaw(snap, label);
        expect(getSimultaneousT0Sum(snap), `${label} t=0 sum < 0.85`).toBeLessThan(0.85);
        expect(getFullTimeDomainPeak(snap), `${label} full-env peak < 0.85`).toBeLessThan(0.85);
        expect(getNaiveSumPeak(snap), `${label} naive layer sum < 0.85`).toBeLessThan(0.85);
        expect(
          getFullTimeDomainPeak(snap),
          `${label} peak < boss death (${bossDeathPeak.toFixed(3)})`,
        ).toBeLessThan(bossDeathPeak);
      }
    });

    it('escalates heavy pierce hits monotonically from pierceCount 1..6 and clamps > 6', () => {
      const { ctx, engine } = createHarness({ seed: 0x51b09, maxVoices: 32 });
      const tone0StartHz: number[] = [];
      const pingHz: number[] = [];

      for (let pc = 1; pc <= 7; pc += 1) {
        ctx.advanceTime(0.05);
        const oscStart = ctx.oscs.length;
        expect(
          engine.playHit({
            isCrit: false,
            armorMitigated: false,
            damage: 90,
            piercedCount: pc,
            hardness: 0.5,
          }),
        ).toBe(true);
        const created = ctx.oscs.slice(oscStart);
        expect(created.length).toBe(pc >= 2 ? 3 : 2);
        tone0StartHz.push(created[0]!.frequency.ops[0]!.value);
        if (pc >= 2) {
          pingHz.push(created[2]!.frequency.ops[0]!.value);
        }
      }

      // Strictly increasing for pc 1..6, clamped equal between 6 and 7
      for (let i = 1; i <= 5; i += 1) {
        expect(tone0StartHz[i]!).toBeGreaterThan(tone0StartHz[i - 1]!);
      }
      expect(tone0StartHz[6]).toBeCloseTo(tone0StartHz[5]!, 6);
      for (let i = 1; i <= 4; i += 1) {
        expect(pingHz[i]!).toBeGreaterThan(pingHz[i - 1]!);
      }
      expect(pingHz[5]).toBeCloseTo(pingHz[4]!, 6);
      engine.dispose();
    });
  });

  describe('Independent throttles and priority preemption', () => {
    it('enforces exact throttle windows per category with zero node allocation when throttled, without cross-throttling distinct categories', () => {
      const throttleCases: ReadonlyArray<{
        readonly label: string;
        readonly throttleMs: number;
        readonly trigger: (e: ProceduralSoundEngine) => boolean;
      }> = [
        {
          label: 'hit:light',
          throttleMs: HIT_LIGHT_THROTTLE_MS,
          trigger: (e) => e.playHit({ isCrit: false, armorMitigated: false, damage: 18 }),
        },
        {
          label: 'hit:heavy',
          throttleMs: HIT_HEAVY_THROTTLE_MS,
          trigger: (e) => e.playHit({ isCrit: false, armorMitigated: false, damage: 89 }),
        },
        {
          label: 'hit:shield_absorb',
          throttleMs: HIT_SHIELD_ABSORB_THROTTLE_MS,
          trigger: (e) =>
            e.playHit({
              isCrit: false,
              armorMitigated: false,
              damage: 20,
              shieldDamage: 20,
              hpDamage: 0,
            }),
        },
        {
          label: 'hit:shield_bypass',
          throttleMs: HIT_SHIELD_BYPASS_THROTTLE_MS,
          trigger: (e) =>
            e.playHit({ isCrit: false, armorMitigated: false, damage: 34, bypassedShield: true }),
        },
        {
          label: 'hit:shield_break',
          throttleMs: ENEMY_SHIELD_BREAK_THROTTLE_MS,
          trigger: (e) => e.playEnemyShieldBreak(false),
        },
      ];

      for (const tc of throttleCases) {
        const { ctx, engine } = createHarness({ seed: 0x51c01 });
        expect(tc.trigger(engine), `${tc.label} initial play`).toBe(true);
        const nodesAfterFirst = ctx.allVoiceNodes.length;

        ctx.advanceTime((tc.throttleMs - 2) / 1000);
        expect(tc.trigger(engine), `${tc.label} blocked before throttleMs`).toBe(false);
        expect(ctx.allVoiceNodes.length, `${tc.label} zero nodes allocated on throttle`).toBe(
          nodesAfterFirst,
        );
        expect(engine.getTelemetry().throttledCount).toBe(1);

        ctx.advanceTime(0.003); // crosses throttleMs
        expect(tc.trigger(engine), `${tc.label} plays once throttle elapses`).toBe(true);
        expect(engine.getTelemetry().playedCount).toBe(2);
        engine.dispose();
      }

      // Cross-category independence at identical timestamp t=1.000
      const { engine } = createHarness({ seed: 0x51c02, maxVoices: 32 });
      expect(engine.playHit({ isCrit: false, armorMitigated: false, damage: 18 })).toBe(true);
      expect(engine.playHit({ isCrit: false, armorMitigated: false, damage: 34 })).toBe(true);
      expect(engine.playHit({ isCrit: false, armorMitigated: false, damage: 89 })).toBe(true);
      expect(engine.playHit({ isCrit: false, armorMitigated: false, damage: 89, piercedCount: 2 })).toBe(
        true,
      );
      expect(engine.playHit({ isCrit: true, armorMitigated: false, damage: 89 })).toBe(true);
      expect(
        engine.playHit({ isCrit: false, armorMitigated: false, shieldDamage: 20, hpDamage: 0 }),
      ).toBe(true);
      expect(engine.playHit({ isCrit: false, armorMitigated: true, damage: 28 })).toBe(true);
      expect(engine.playHit({ isCrit: false, armorMitigated: false, bypassedShield: true })).toBe(
        true,
      );
      expect(engine.playEnemyShieldBreak(false)).toBe(true);
      expect(engine.playEnemyShieldBreak(true)).toBe(true);
      expect(engine.getTelemetry().playedCount).toBe(10);
      expect(engine.getTelemetry().throttledCount).toBe(0);
      engine.dispose();

      // Boss shield break has its own throttle window independent from escort shield break
      const bossThrottle = createHarness({ seed: 0x51c04, maxVoices: 32 });
      expect(bossThrottle.engine.playEnemyShieldBreak(false)).toBe(true);
      bossThrottle.ctx.advanceTime(0.01); // 10ms < 70ms escort throttle
      expect(bossThrottle.engine.playEnemyShieldBreak(true)).toBe(true); // NOT silenced by escort break!
      bossThrottle.ctx.advanceTime(0.01); // 10ms < 70ms boss throttle
      expect(bossThrottle.engine.playEnemyShieldBreak(true)).toBe(false); // Boss still throttles itself
      bossThrottle.ctx.advanceTime((ENEMY_SHIELD_BREAK_THROTTLE_MS - 8) / 1000);
      expect(bossThrottle.engine.playEnemyShieldBreak(true)).toBe(true); // Boss clears after 70ms
      bossThrottle.engine.dispose();
    });

    it('respects voice priority hierarchy (P1 < P2 heavy/bypass/crit < P3 shield_break < P4 boss)', () => {
      const { ctx, engine } = createHarness({ seed: 0x51c03, maxVoices: 2 });

      // Fill both slots with P1 voices: hit:light and hit:shield_absorb
      const lightOscIdx = ctx.oscs.length;
      const lightGainIdx = ctx.gains.length;
      expect(engine.playHit({ isCrit: false, armorMitigated: false, damage: 18 })).toBe(true);
      ctx.advanceTime(0.002);
      expect(
        engine.playHit({ isCrit: false, armorMitigated: false, shieldDamage: 15, hpDamage: 0 }),
      ).toBe(true);
      expect(engine.getTelemetry().activeVoices).toBe(2);

      // Another P1 voice (armored) cannot preempt P1 -> throttled
      expect(engine.playHit({ isCrit: false, armorMitigated: true })).toBe(false);

      // P2 heavy hit preempts oldest P1 (hit:light) with click-free 7ms fade ramp
      expect(engine.playHit({ isCrit: false, armorMitigated: false, damage: 89 })).toBe(true);
      expect(ctx.oscs[lightOscIdx]!.stopCalls).toBeGreaterThanOrEqual(2);
      const lightFadeOps = ctx.gains[lightGainIdx]!.gain.ops;
      expect(lightFadeOps[lightFadeOps.length - 4]?.op).toBe('cancel');
      expect(lightFadeOps[lightFadeOps.length - 3]?.op).toBe('set');
      expect(lightFadeOps[lightFadeOps.length - 3]?.value ?? 0).toBeGreaterThanOrEqual(0.0001);
      expect(lightFadeOps[lightFadeOps.length - 2]?.op).toBe('exp');
      expect(lightFadeOps[lightFadeOps.length - 2]?.value ?? 0).toBeGreaterThanOrEqual(0.0001);
      expect(
        lightFadeOps[lightFadeOps.length - 2]!.time - lightFadeOps[lightFadeOps.length - 3]!.time,
      ).toBeCloseTo(0.002, 5);
      expect(lightFadeOps[lightFadeOps.length - 1]?.op).toBe('lin');
      expect(lightFadeOps[lightFadeOps.length - 1]?.value).toBe(0);
      expect(
        lightFadeOps[lightFadeOps.length - 1]!.time - lightFadeOps[lightFadeOps.length - 2]!.time,
      ).toBeCloseTo(0.005, 5);

      // P2 shield bypass preempts remaining P1 (hit:shield_absorb)
      expect(engine.playHit({ isCrit: false, armorMitigated: false, bypassedShield: true })).toBe(
        true,
      );
      expect(engine.getTelemetry().activeVoices).toBe(2);

      // Now both slots hold P2 -> another P2 (heavy crit) cannot preempt
      expect(engine.playHit({ isCrit: true, armorMitigated: false, damage: 89 })).toBe(false);

      // P3 playEnemyShieldBreak preempts oldest P2 (hit:heavy)
      expect(engine.playEnemyShieldBreak(false)).toBe(true);
      expect(engine.getTelemetry().activeVoices).toBe(2);

      // P3 preempts second P2 (hit:shield_bypass) after 70ms throttle clears (and post-fade disconnects prior fading victims)
      ctx.advanceTime(0.075);
      // Note: hit:shield_bypass (68ms + 5ms + 20ms = 93ms expiry) is still alive at +75ms!
      expect(engine.playEnemyShieldBreak(true)).toBe(true);
      expect(ctx.oscs[lightOscIdx]!.disconnectCount).toBeGreaterThanOrEqual(1);
      expect(engine.getTelemetry().activeVoices).toBe(2);

      // Now both slots hold P3 -> another P3 cannot preempt P3
      ctx.advanceTime(0.075);
      // First shield_break (145ms + 25ms = 170ms) and second (185ms + 25ms = 210ms) are still active!
      expect(engine.playEnemyShieldBreak(false)).toBe(false);

      // P4 boss spawn CAN preempt P3
      expect(engine.playBossSpawn()).toBe(true);
      expect(engine.getTelemetry().activeVoices).toBe(2);

      engine.dispose();
    });
  });

  describe('consumeSimEvents routing, zero scratch leakage, guards, and cleanup', () => {
    it('routes every hit tier through consumeSimEvents with zero hitOptsScratch or layer-scratch leakage across interleaved sequences', () => {
      const seed = 0x51d01;

      const sequence: ReadonlyArray<{
        readonly label: string;
        readonly event: HitEvent;
        readonly direct: PlayHitSoundOptions;
      }> = [
        {
          label: 'heavy',
          event: makeHitEvent(1, 0, { damage: 100, hardness: 0.7 }),
          direct: {
            isCrit: false,
            armorMitigated: false,
            damage: 100,
            shieldDamage: 0,
            hpDamage: 100,
            hardness: 0.7,
            piercedCount: 0,
            bypassedShield: false,
          },
        },
        {
          label: 'shield_absorb',
          event: makeHitEvent(2, 0, { damage: 14, shieldDamage: 14, hpDamage: 0, armorMitigated: 12, hardness: 1.0 }),
          direct: {
            isCrit: false,
            armorMitigated: true,
            damage: 14,
            shieldDamage: 14,
            hpDamage: 0,
            hardness: 1.0,
            piercedCount: 0,
            bypassedShield: false,
          },
        },
        {
          label: 'shield_bypass_realistic_with_armor_and_shield_dmg',
          event: makeHitEvent(3, 0, {
            damage: 34,
            shieldDamage: 10,
            hpDamage: 24,
            armorMitigated: 16,
            bypassedShield: true,
            hardness: 0.9,
          }),
          direct: {
            isCrit: false,
            armorMitigated: true,
            damage: 34,
            shieldDamage: 10,
            hpDamage: 24,
            hardness: 0.9,
            piercedCount: 0,
            bypassedShield: true,
          },
        },
        {
          label: 'shield_bypass_phase_gated_zero_hp',
          event: makeHitEvent(3, 1, {
            damage: 10,
            shieldDamage: 10,
            hpDamage: 0,
            armorMitigated: 16,
            bypassedShield: true,
            hardness: 0.9,
          }),
          direct: {
            isCrit: false,
            armorMitigated: true,
            damage: 10,
            shieldDamage: 10,
            hpDamage: 0,
            hardness: 0.9,
            piercedCount: 0,
            bypassedShield: true,
          },
        },
        {
          label: 'light',
          event: makeHitEvent(4, 0, { damage: 18, hardness: 0.2 }),
          direct: {
            isCrit: false,
            armorMitigated: false,
            damage: 18,
            shieldDamage: 0,
            hpDamage: 18,
            hardness: 0.2,
            piercedCount: 0,
            bypassedShield: false,
          },
        },
        {
          label: 'medium',
          event: makeHitEvent(5, 0, { damage: 34, hardness: 0.35 }),
          direct: {
            isCrit: false,
            armorMitigated: false,
            damage: 34,
            shieldDamage: 0,
            hpDamage: 34,
            hardness: 0.35,
            piercedCount: 0,
            bypassedShield: false,
          },
        },
        {
          label: 'armored',
          event: makeHitEvent(6, 0, { damage: 24, armorMitigated: 10, hardness: 0.9 }),
          direct: {
            isCrit: false,
            armorMitigated: true,
            damage: 24,
            shieldDamage: 0,
            hpDamage: 24,
            hardness: 0.9,
            piercedCount: 0,
            bypassedShield: false,
          },
        },
        {
          label: 'heavy_crit',
          event: makeHitEvent(7, 0, { damage: 89, isCrit: true, hardness: 0.5 }),
          direct: {
            isCrit: true,
            armorMitigated: false,
            damage: 89,
            shieldDamage: 0,
            hpDamage: 89,
            hardness: 0.5,
            piercedCount: 0,
            bypassedShield: false,
          },
        },
        {
          label: 'normal_crit',
          event: makeHitEvent(8, 0, { damage: 36, isCrit: true, hardness: 0.4 }),
          direct: {
            isCrit: true,
            armorMitigated: false,
            damage: 36,
            shieldDamage: 0,
            hpDamage: 36,
            hardness: 0.4,
            piercedCount: 0,
            bypassedShield: false,
          },
        },
        {
          label: 'pierce_heavy',
          event: makeHitEvent(9, 0, { damage: 95, piercedCount: 3, hardness: 0.6 }),
          direct: {
            isCrit: false,
            armorMitigated: false,
            damage: 95,
            shieldDamage: 0,
            hpDamage: 95,
            hardness: 0.6,
            piercedCount: 3,
            bypassedShield: false,
          },
        },
        {
          label: 'light_after_pierce_heavy',
          event: makeHitEvent(10, 0, { damage: 10, hardness: 0.15 }),
          direct: {
            isCrit: false,
            armorMitigated: false,
            damage: 10,
            shieldDamage: 0,
            hpDamage: 10,
            hardness: 0.15,
            piercedCount: 0,
            bypassedShield: false,
          },
        },
      ];

      const viaEvents = createHarness({ seed, maxVoices: 32 });
      const viaDirect = createHarness({ seed, maxVoices: 32 });
      const clangSpy = vi.spyOn(viaEvents.engine, 'playShieldBlockClang');

      const stepSnaps = new Map<string, VoiceSnapshot>();
      for (const step of sequence) {
        viaEvents.ctx.advanceTime(0.2);
        viaDirect.ctx.advanceTime(0.2);

        const evOscStart = viaEvents.ctx.oscs.length;
        const evBufStart = viaEvents.ctx.bufs.length;
        viaEvents.engine.consumeSimEvents([step.event]);
        const evSnap = sliceVoiceSnapshot(viaEvents.ctx, true, evOscStart, evBufStart);

        const dirOscStart = viaDirect.ctx.oscs.length;
        const dirBufStart = viaDirect.ctx.bufs.length;
        const dirPlayed = viaDirect.engine.playHit(step.direct);
        const dirSnap = sliceVoiceSnapshot(viaDirect.ctx, dirPlayed, dirOscStart, dirBufStart);

        expect(evSnap, `consumeSimEvents parity for ${step.label}`).toEqual(dirSnap);
        stepSnaps.set(step.label, evSnap);
      }

      // Assert distinct acoustic layer counts/types so this test cannot pass vacuously on pre-M1.2 engines
      expect(stepSnaps.get('heavy')!.oscs.length).toBe(2);
      expect(stepSnaps.get('heavy')!.oscs[0]!.type).toBe('sine');
      expect(stepSnaps.get('light')!.oscs.length).toBe(1);
      expect(stepSnaps.get('light')!.oscs[0]!.freqOps[0]!.value).toBeGreaterThan(330);
      expect(stepSnaps.get('shield_absorb')!.oscs.length).toBe(2);
      expect(stepSnaps.get('shield_absorb')!.oscs[1]!.type).toBe('triangle');
      expect(stepSnaps.get('shield_bypass_realistic_with_armor_and_shield_dmg')!.oscs[1]!.type).toBe(
        'sawtooth',
      );
      expect(stepSnaps.get('heavy_crit')!.oscs.length).toBe(3);
      expect(stepSnaps.get('pierce_heavy')!.oscs.length).toBe(3);

      // shieldDamage > 0 MUST NEVER route to playShieldBlockClang inside consumeSimEvents
      expect(clangSpy).not.toHaveBeenCalled();

      viaEvents.ctx.triggerAllEnded();
      expect(viaEvents.engine.getTelemetry().activeVoices).toBe(0);
      for (const node of viaEvents.ctx.allVoiceNodes) {
        expect(node.disconnectCount).toBeGreaterThanOrEqual(1);
      }
      viaEvents.engine.dispose();
      viaDirect.engine.dispose();
    });

    it('keeps shield_absorb and shield_bypass out of pierced-hit coalescing and tracks heavy damage when coalescing pierced hits', () => {
      const seed = 0x51d02;
      const { ctx, engine } = createHarness({ seed, maxVoices: 32 });
      const clangSpy = vi.spyOn(engine, 'playShieldBlockClang');

      // Same-tick batch: shield_absorb(pc=2), realistic shield_bypass(pc=2, armorMitigated>0, shieldDamage>0), pierce(pc=1, dmg=18), pierce(pc=3, dmg=90), malformed hpDamage=NaN pierce(pc=2, dmg=20)
      engine.consumeSimEvents([
        makeHitEvent(1, 0, { damage: 20, shieldDamage: 20, hpDamage: 0, piercedCount: 2 }),
        makeHitEvent(1, 1, {
          damage: 34,
          shieldDamage: 10,
          hpDamage: 24,
          armorMitigated: 14,
          bypassedShield: true,
          piercedCount: 2,
        }),
        makeHitEvent(1, 2, { damage: 18, piercedCount: 1, hardness: 0.2 }),
        makeHitEvent(1, 3, { damage: 90, piercedCount: 3, hardness: 0.65 }),
        makeHitEvent(1, 4, {
          damage: 20,
          shieldDamage: 10,
          hpDamage: Number.NaN,
          piercedCount: 2,
        }),
      ]);

      // All 3 distinct voices play: shield_absorb(2 osc, 1 noise) + shield_bypass(2 osc, 1 noise) + heavy pierce3(3 osc, 1 noise)
      // (pc=1 and malformed hpDamage=NaN pc=2 are both coalesced into pc=3 instead of misrouting to shield_absorb)
      expect(clangSpy).not.toHaveBeenCalled();
      expect(engine.getTelemetry().playedCount).toBe(3);
      expect(engine.getTelemetry().throttledCount).toBe(2); // pc=1 + pc=2(NaN hp) coalesced into pc=3
      expect(ctx.oscs.length).toBe(7);
      expect(ctx.bufs.length).toBe(3);
      // Verify the second voice is truly shield_bypass (triangle + sawtooth), NOT hit:armored (sine + sine)
      expect(ctx.oscs[2]!.type).toBe('triangle');
      expect(ctx.oscs[3]!.type).toBe('sawtooth');
      // Last flushed oscillator is pierce3 harmonic ping at 880 * (1 + 3 * 0.06) = 1038.4 Hz
      expect(ctx.oscs[ctx.oscs.length - 1]!.frequency.ops[0]!.value).toBeCloseTo(880 * 1.18, 4);

      // Tie-break on equal max piercedCount prefers higher finite damage (medium 30 vs heavy 85)
      ctx.advanceTime(0.1);
      const oscBeforeTie = ctx.oscs.length;
      engine.consumeSimEvents([
        makeHitEvent(2, 0, { damage: 30, piercedCount: 2, hardness: 0.2 }),
        makeHitEvent(2, 1, { damage: 85, piercedCount: 2, hardness: 0.8 }),
      ]);
      // Heavy pierce2 creates 3 oscs (sub sine + lowpass triangle + ping sine), whereas medium pierce2 creates 2 oscs
      expect(ctx.oscs.length - oscBeforeTie).toBe(3);

      ctx.triggerAllEnded();
      expect(engine.getTelemetry().activeVoices).toBe(0);
      for (const node of ctx.allVoiceNodes) {
        expect(node.disconnectCount).toBeGreaterThanOrEqual(1);
      }
      engine.dispose();
    });

    it('guards safely against headless, locked, muted, zero-volume, suspended, and disposed states', () => {
      // Headless (no AudioContext)
      const headless = new ProceduralSoundEngine({ contextFactory: () => null });
      headless.unlock();
      expect(headless.playHit({ isCrit: false, armorMitigated: false, damage: 18 })).toBe(false);
      expect(headless.playHit({ isCrit: false, armorMitigated: false, damage: 90 })).toBe(false);
      expect(headless.playHit({ isCrit: true, armorMitigated: false, damage: 90 })).toBe(false);
      expect(
        headless.playHit({ isCrit: false, armorMitigated: false, shieldDamage: 20, hpDamage: 0 }),
      ).toBe(false);
      expect(headless.playHit({ isCrit: false, armorMitigated: false, bypassedShield: true })).toBe(
        false,
      );
      expect(headless.playEnemyShieldBreak(false)).toBe(false);
      expect(headless.playEnemyShieldBreak(true)).toBe(false);
      headless.dispose();

      // Muted / zero-volume / suspended / disposed allocate ZERO voice nodes
      const { ctx, engine } = createHarness({ seed: 0x51d03 });
      const checkBlocked = () => {
        const nodesBefore = ctx.allVoiceNodes.length;
        expect(engine.playHit({ isCrit: false, armorMitigated: false, damage: 18 })).toBe(false);
        expect(engine.playHit({ isCrit: false, armorMitigated: false, damage: 90 })).toBe(false);
        expect(engine.playHit({ isCrit: true, armorMitigated: false, damage: 90 })).toBe(false);
        expect(
          engine.playHit({ isCrit: false, armorMitigated: false, shieldDamage: 15, hpDamage: 0 }),
        ).toBe(false);
        expect(engine.playHit({ isCrit: false, armorMitigated: false, bypassedShield: true })).toBe(
          false,
        );
        expect(engine.playEnemyShieldBreak(true)).toBe(false);
        expect(ctx.allVoiceNodes.length).toBe(nodesBefore);
      };

      engine.setMuted(true);
      checkBlocked();
      engine.setMuted(false);

      engine.setMasterVolume(0);
      checkBlocked();
      engine.setMasterVolume(0.8);

      ctx.state = 'suspended';
      checkBlocked();
      ctx.state = 'running';

      engine.dispose();
      checkBlocked();
    });
  });

  describe('Zero-GC hot-path & static source hygiene invariants', () => {
    it('executes a dense 60-tick mixed hit-layer + shield-break storm with zero Float32Array, Set iteration, or Array copy allocations', () => {
      const { ctx, engine } = createHarness({ seed: 0x51e01 });

      const f32Spy = vi.spyOn(globalThis, 'Float32Array');
      const setIterSpy = vi.spyOn(Set.prototype, Symbol.iterator);
      const setValuesSpy = vi.spyOn(Set.prototype, 'values');
      const filterSpy = vi.spyOn(Array.prototype, 'filter');
      const mapSpy = vi.spyOn(Array.prototype, 'map');
      const sliceSpy = vi.spyOn(Array.prototype, 'slice');
      const sortSpy = vi.spyOn(Array.prototype, 'sort');

      const mixedBatch: readonly HitEvent[] = [
        makeHitEvent(1, 0, { damage: 18, hardness: 0.2 }),
        makeHitEvent(1, 1, { damage: 34, hardness: 0.35 }),
        makeHitEvent(1, 2, { damage: 89, hardness: 0.6 }),
        makeHitEvent(1, 3, { damage: 100, isCrit: true, hardness: 0.5 }),
        makeHitEvent(1, 4, { damage: 20, shieldDamage: 20, hpDamage: 0, hardness: 1.0 }),
        makeHitEvent(1, 5, { damage: 32, bypassedShield: true, hardness: 0.4 }),
        makeHitEvent(1, 6, { damage: 28, armorMitigated: 8, hardness: 0.9 }),
        makeHitEvent(1, 7, { damage: 90, piercedCount: 1, hardness: 0.4 }),
        makeHitEvent(1, 8, { damage: 95, piercedCount: 4, hardness: 0.7 }),
      ];

      for (let tick = 0; tick < 60; tick += 1) {
        ctx.currentTime = 1.0 + tick / 60;
        engine.consumeSimEvents(mixedBatch);
        if (tick % 5 === 0) {
          engine.playEnemyShieldBreak(tick % 15 === 0);
        }
        expect(engine.getTelemetry().activeVoices).toBeLessThanOrEqual(MAX_VOICES);
      }

      expect(f32Spy).not.toHaveBeenCalled();
      expect(setIterSpy).not.toHaveBeenCalled();
      expect(setValuesSpy).not.toHaveBeenCalled();
      expect(filterSpy).not.toHaveBeenCalled();
      expect(mapSpy).not.toHaveBeenCalled();
      expect(sliceSpy).not.toHaveBeenCalled();
      expect(sortSpy).not.toHaveBeenCalled();
      expect(engine.getTelemetry().playedCount).toBeGreaterThan(80);

      ctx.triggerAllEnded();
      expect(engine.getTelemetry().activeVoices).toBe(0);
      for (const node of ctx.allVoiceNodes) {
        expect(node.disconnectCount).toBeGreaterThanOrEqual(1);
      }
      engine.dispose();
    });

    it('enforces static zero-GC scratch usage, method placement, and naming hygiene across src/audio/', () => {
      const soundEngineSrc = readFileSync(resolve(process.cwd(), 'src/audio/soundEngine.ts'), 'utf8');
      const typesSrc = readFileSync(resolve(process.cwd(), 'src/audio/types.ts'), 'utf8');
      const indexSrc = readFileSync(resolve(process.cwd(), 'src/audio/index.ts'), 'utf8');

      // 1. playHit and playEnemyShieldBreak use zero inline allocations and follow canSynthesize -> prepareVoiceSlot -> nextPitchFactor
      for (const sig of ['playHit(', 'playEnemyShieldBreak(']) {
        const body = extractMethodBody(soundEngineSrc, sig);
        expect(body).toContain('this.renderVoice(');
        expect(body).not.toMatch(/this\.renderVoice\s*\(\s*\[/);
        expect(body).not.toMatch(/this\.renderVoice\s*\([^)]*,\s*\[/);
        expect(body).not.toMatch(/\bfilter\s*:\s*\{/);
        expect(body).not.toMatch(/new\s+(?:Float32Array|Map|Set|Array)\b/);
        const canSynthIdx = body.indexOf('if (!this.canSynthesize())');
        const slotIdx = body.indexOf('this.prepareVoiceSlot(');
        const pitchIdx = body.indexOf('this.nextPitchFactor(');
        expect(canSynthIdx).toBeGreaterThan(-1);
        expect(slotIdx).toBeGreaterThan(canSynthIdx);
        expect(pitchIdx).toBeGreaterThan(slotIdx);
      }

      // 2. playEnemyShieldBreak sits immediately below playShieldBlockClang and above playGuardrailBounce
      const clangIdx = soundEngineSrc.indexOf('\n  playShieldBlockClang(');
      const breakIdx = soundEngineSrc.indexOf('\n  playEnemyShieldBreak(');
      const bounceIdx = soundEngineSrc.indexOf('\n  playGuardrailBounce(');
      expect(clangIdx).toBeGreaterThan(-1);
      expect(breakIdx).toBeGreaterThan(clangIdx);
      expect(bounceIdx).toBeGreaterThan(breakIdx);

      // 3. consumeSimEvents -> playFire reuses hitOptsScratch with zero inline playHit({ literal
      const consumeStart = soundEngineSrc.indexOf('\n  consumeSimEvents(');
      const fireStart = soundEngineSrc.indexOf('\n  playFire(', consumeStart);
      const consumeSection = soundEngineSrc.slice(consumeStart, fireStart);
      expect(consumeSection).toContain('this.hitOptsScratch');
      expect(consumeSection).not.toMatch(/this\.playHit\s*\(\s*\{/);
      expect(consumeSection).not.toContain('playShieldBlockClang');

      // 4. Hygiene redlines across all modified audio sources
      expect(soundEngineSrc).not.toMatch(/\bany\b/);
      for (const [name, src] of [
        ['soundEngine.ts', soundEngineSrc],
        ['types.ts', typesSrc],
        ['index.ts', indexSrc],
      ] as const) {
        expect(src, `${name} forbidden ts-ignore/console/Math.random`).not.toMatch(
          /@ts-ignore|eslint-disable|console\.log|Math\.random/,
        );
        expect(src, `${name} forbidden wave/zombie terms`).not.toMatch(
          /(?:^|[^a-z])waves?(?:[^a-z]|$)|\bzombies?\b|僵尸|丧尸/i,
        );
        const strippedAllowedWave = src.replace(/\b(?:WaveShaper\w*|PeriodicWave)\b/g, '');
        expect(strippedAllowedWave, `${name} forbidden camelCase Wave identifier`).not.toMatch(
          /[a-z]Wave[A-Z0-9_]|[A-Z]Wave(?![a-z])/,
        );
      }
    });

    it('handles extreme boundary inputs, clock=0, closed context, maxVoices=0|1, and non-boolean isBoss without crashing', () => {
      const { ctx, engine } = createHarness({ seed: 0x99b01, maxVoices: 16 });
      ctx.currentTime = 0;

      // Malformed / non-finite hit options
      expect(engine.playHit(null as unknown as PlayHitSoundOptions)).toBe(false);
      expect(engine.playHit(undefined as unknown as PlayHitSoundOptions)).toBe(false);
      expect(
        engine.playHit({
          isCrit: false,
          armorMitigated: false,
          damage: 90,
          hardness: Number.NaN,
          piercedCount: -5,
        }),
      ).toBe(true);
      ctx.advanceTime(0.1);
      expect(
        engine.playHit({
          isCrit: false,
          armorMitigated: false,
          damage: 12,
          hardness: Number.POSITIVE_INFINITY,
          piercedCount: 1001,
        }),
      ).toBe(true);
      ctx.advanceTime(0.1);
      expect(
        engine.playHit({
          isCrit: false,
          armorMitigated: false,
          damage: 10,
          hardness: -5,
          piercedCount: Number.NaN,
        }),
      ).toBe(true);
      ctx.advanceTime(0.1);
      expect(engine.playEnemyShieldBreak('yes' as unknown as boolean)).toBe(true);
      ctx.advanceTime(0.1);
      expect(engine.playEnemyShieldBreak(0 as unknown as boolean)).toBe(true);

      // Closed context returns false cleanly
      ctx.state = 'closed';
      expect(engine.playHit({ isCrit: false, armorMitigated: false, damage: 90 })).toBe(false);
      expect(engine.playEnemyShieldBreak(true)).toBe(false);
      engine.dispose();

      // maxVoices = 0 falls back safely to default MAX_AUDIO_VOICES (16); maxVoices = 1 enforces strict preemption
      const hZero = createHarness({ seed: 0x99b02, maxVoices: 0 });
      expect(hZero.engine.getTelemetry().maxVoices).toBe(16);
      expect(hZero.engine.playHit({ isCrit: false, armorMitigated: false, damage: 90 })).toBe(true);
      expect(hZero.engine.playEnemyShieldBreak(true)).toBe(true);
      expect(hZero.engine.getTelemetry().activeVoices).toBe(2);
      hZero.engine.dispose();

      const hOne = createHarness({ seed: 0x99b03, maxVoices: 1 });
      expect(hOne.engine.getTelemetry().maxVoices).toBe(1);
      expect(hOne.engine.playHit({ isCrit: false, armorMitigated: false, damage: 90 })).toBe(true);
      expect(hOne.engine.getTelemetry().activeVoices).toBe(1);
      expect(hOne.engine.playEnemyShieldBreak(true)).toBe(true);
      expect(hOne.engine.getTelemetry().activeVoices).toBe(1);
      hOne.engine.dispose();
    });
  });
});
