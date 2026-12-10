import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BOSS_INTERRUPT_STAGGER_THROTTLE_MS,
  BOSS_TETHER_BREAK_THROTTLE_MS,
  CAPACITOR_STRIKE_THROTTLE_MS,
  FURNACE_BLAST_THROTTLE_MS,
  MAX_VOICES,
  ProceduralSoundEngine,
  RESONANCE_CRATER_THROTTLE_MS,
  SLAG_MINE_DETONATE_THROTTLE_MS,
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
    this.stopCalls += 1;
    this.stoppedAt = when ?? 0;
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
    this.stopCalls += 1;
    this.stoppedAt = when ?? 0;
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
  onCreateOscillatorCallback: ((node: CaptureOscillatorNode) => void) | null = null;
  createBufferThrows = false;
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
    if (this.onCreateOscillatorCallback !== null) {
      this.onCreateOscillatorCallback(n);
    }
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
    if (this.createBufferThrows) {
      throw new Error('simulated createBuffer failure');
    }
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
  readonly loop: boolean;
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

interface InspectedVoiceRecord {
  readonly poolIndex: number;
  readonly inUse: boolean;
  readonly released: boolean;
  readonly generation: number;
  readonly tag: string;
  readonly priority: number;
  readonly startedAtSec: number;
  readonly scheduledCount: number;
  readonly remainingSources: number;
  readonly nodes: readonly unknown[];
  readonly startedSources: readonly unknown[];
  readonly scheduledSources: readonly { readonly source: unknown; readonly bufferSource?: unknown }[];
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
    seed: options.seed ?? 0x52b01,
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

function sliceSnapshot(
  ctx: CaptureAudioContext,
  played: boolean,
  oscStart = 0,
  bufStart = 0,
): VoiceSnapshot {
  return {
    played,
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

function captureIsolated(
  fn: (engine: ProceduralSoundEngine) => boolean,
  seed = 0x52b01,
): VoiceSnapshot {
  const { ctx, engine } = createHarness({ seed });
  const played = fn(engine);
  assertWebAudioParamHygiene(ctx);
  const snap = sliceSnapshot(ctx, played, 0, 0);
  engine.dispose();
  return snap;
}

function getPeakGain(ops: readonly CapturedParamOp[] | null): number {
  if (!ops) {
    return 0;
  }
  let peak = 0;
  for (let i = 0; i < ops.length; i += 1) {
    const op = ops[i]!;
    if (op.value > peak) {
      peak = op.value;
    }
  }
  return peak;
}

function evalEnvelopeAt(ops: readonly CapturedParamOp[] | null, t: number): number {
  if (!ops || ops.length === 0) {
    return 0;
  }
  if (t < ops[0]!.time || t > ops[ops.length - 1]!.time) {
    return 0;
  }
  let prev = ops[0]!;
  for (let i = 1; i < ops.length; i += 1) {
    const cur = ops[i]!;
    if (t <= cur.time) {
      const span = cur.time - prev.time;
      if (span <= 0) {
        return cur.value;
      }
      const alpha = (t - prev.time) / span;
      if (cur.op === 'exp') {
        return prev.value * Math.pow(cur.value / prev.value, alpha);
      }
      if (cur.op === 'lin') {
        return prev.value + (cur.value - prev.value) * alpha;
      }
      return prev.value;
    }
    prev = cur;
  }
  return 0;
}

function measureEnvelopePeak(
  snap: VoiceSnapshot,
  baseTime: number,
): { readonly peak: number; readonly totalDurationSec: number } {
  const allLayers: Array<readonly CapturedParamOp[] | null> = [];
  for (let i = 0; i < snap.oscs.length; i += 1) {
    allLayers.push(snap.oscs[i]!.gainOps);
  }
  for (let i = 0; i < snap.noises.length; i += 1) {
    allLayers.push(snap.noises[i]!.gainOps);
  }
  let maxEnd = baseTime;
  const sampleTimes: number[] = [];
  for (let i = 0; i < allLayers.length; i += 1) {
    const ops = allLayers[i];
    if (!ops) {
      continue;
    }
    for (let j = 0; j < ops.length; j += 1) {
      const t = ops[j]!.time;
      sampleTimes.push(t);
      if (t > maxEnd) {
        maxEnd = t;
      }
    }
  }
  const totalDurationSec = Math.max(0, maxEnd - baseTime);
  for (let step = 0; step <= 80; step += 1) {
    sampleTimes.push(baseTime + (totalDurationSec * step) / 80);
  }
  let peak = 0;
  for (let i = 0; i < sampleTimes.length; i += 1) {
    const t = sampleTimes[i]!;
    let sum = 0;
    for (let j = 0; j < allLayers.length; j += 1) {
      sum += evalEnvelopeAt(allLayers[j] ?? null, t);
    }
    if (sum > peak) {
      peak = sum;
    }
  }
  return { peak, totalDurationSec };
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

function inspectVoiceRecordPool(engine: ProceduralSoundEngine): readonly InspectedVoiceRecord[] {
  const raw: unknown = Reflect.get(engine, 'voiceRecordPool');
  if (!Array.isArray(raw)) {
    throw new Error('Expected ProceduralSoundEngine.voiceRecordPool array');
  }
  return raw as readonly InspectedVoiceRecord[];
}

function inspectActiveVoiceRecords(engine: ProceduralSoundEngine): readonly InspectedVoiceRecord[] {
  const raw: unknown = Reflect.get(engine, 'activeVoiceHandles');
  if (!Array.isArray(raw)) {
    throw new Error('Expected ProceduralSoundEngine.activeVoiceHandles array');
  }
  return raw as readonly InspectedVoiceRecord[];
}

function inspectLastPlayedMs(engine: ProceduralSoundEngine): ReadonlyMap<string, number> {
  const raw: unknown = Reflect.get(engine, 'lastPlayedMs');
  if (!(raw instanceof Map)) {
    throw new Error('Expected ProceduralSoundEngine.lastPlayedMs Map');
  }
  return raw as ReadonlyMap<string, number>;
}

function assertPoolCompletelyClean(
  engine: ProceduralSoundEngine,
  expectedPoolLength = MAX_VOICES + 6,
): void {
  const pool = inspectVoiceRecordPool(engine);
  expect(pool.length).toBe(expectedPoolLength);
  expect(Reflect.get(engine, 'freeVoiceCount')).toBe(pool.length);
  for (let i = 0; i < pool.length; i += 1) {
    const rec = pool[i]!;
    expect(rec.inUse).toBe(false);
    expect(rec.released).toBe(true);
    expect(rec.scheduledCount).toBe(0);
    expect(rec.remainingSources).toBe(0);
    expect(rec.nodes.length).toBe(0);
    expect(rec.startedSources.length).toBe(0);
    for (let j = 0; j < rec.scheduledSources.length; j += 1) {
      const entry = rec.scheduledSources[j]!;
      expect(entry.source).toBeNull();
      expect(entry.bufferSource).toBeNull();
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

const R52_BATCH2B_METHOD_SIGNATURES = [
  'playFurnaceBlast(',
  'playResonanceCrater(',
  'playCapacitorStrike(',
  'playSlagMineDetonate(',
  'playBossInterruptStagger(',
  'playBossTetherBreak(',
] as const;

afterEach(() => {
  vi.restoreAllMocks();
});

describe('R52 Batch 2B Cards + Boss Counterplay Pooled Procedural SFX', () => {
  it('synthesizes 6 distinct, balanced acoustic signatures (plus #57 empowered contrast) within peak headroom ceilings', async () => {
    const seed = 0x52a10;

    // Reference loudness ceiling: playBossDeathExplosion (~0.917 < 1.0)
    const bossDeathSnap = captureIsolated((e) => e.playBossDeathExplosion(), seed);
    const bossDeathEnv = measureEnvelopePeak(bossDeathSnap, 1.0);
    expect(bossDeathEnv.peak).toBeGreaterThan(0.85);
    expect(bossDeathEnv.peak).toBeLessThan(1.0);

    const furnace = captureIsolated((e) => e.playFurnaceBlast(4), seed);
    const crater = captureIsolated((e) => e.playResonanceCrater(4), seed);
    const capacitor = captureIsolated((e) => e.playCapacitorStrike(3), seed);
    const mineStd = captureIsolated((e) => e.playSlagMineDetonate(false), seed);
    const mineEmp = captureIsolated((e) => e.playSlagMineDetonate(true), seed);
    const bossStagger = captureIsolated((e) => e.playBossInterruptStagger(), seed);
    const bossTether = captureIsolated((e) => e.playBossTetherBreak(), seed);

    const allVariants = [
      { name: 'furnace_blast', snap: furnace },
      { name: 'resonance_crater', snap: crater },
      { name: 'capacitor_strike', snap: capacitor },
      { name: 'slag_mine_std', snap: mineStd },
      { name: 'slag_mine_emp', snap: mineEmp },
      { name: 'boss_interrupt_stagger', snap: bossStagger },
      { name: 'boss_tether_break', snap: bossTether },
    ] as const;

    // Pairwise distinct acoustic SHA-256 digests + non-clipping envelope ceilings
    const digests = new Set<string>();
    for (const v of allVariants) {
      expect(v.snap.played, `${v.name} must play`).toBe(true);
      const env = measureEnvelopePeak(v.snap, 1.0);
      expect(env.peak, `${v.name} peak must be audible`).toBeGreaterThan(0.18);
      expect(env.peak, `${v.name} peak must remain strictly below 0.85 headroom`).toBeLessThan(0.85);
      expect(env.peak, `${v.name} peak must stay below BossDeath`).toBeLessThan(bossDeathEnv.peak);
      expect(env.totalDurationSec, `${v.name} duration must be bounded`).toBeLessThanOrEqual(0.42);
      const digest = await sha256Json(v.snap);
      expect(digests.has(digest), `${v.name} must have unique acoustic signature`).toBe(false);
      digests.add(digest);
    }
    expect(digests.size).toBe(allVariants.length);

    // #24 Furnace Blast: heavy sub-bass drop + saw/tri harmonics + white steam valve + pink firebox roar
    expect(furnace.oscs.length).toBe(3);
    expect(furnace.noises.length).toBe(2);
    expect(furnace.oscs[0]!.type).toBe('sine');
    expect(furnace.oscs[0]!.freqOps[0]!.value).toBeLessThan(125);
    expect(furnace.oscs[0]!.freqOps[1]!.value).toBeLessThan(40);
    expect(furnace.oscs[1]!.type).toBe('sawtooth');
    expect(furnace.oscs[1]!.filter?.type).toBe('lowpass');
    expect(furnace.noises[0]!.color).toBe('white');
    expect(furnace.noises[0]!.filter?.type).toBe('bandpass');
    expect(furnace.noises[1]!.color).toBe('pink');
    expect(furnace.noises[1]!.filter?.type).toBe('lowpass');

    // #38 Resonance Crater: downward seismic thud + high-Q metallic ringing overtones + pink crunch
    expect(crater.oscs.length).toBe(3);
    expect(crater.noises.length).toBe(1);
    expect(crater.oscs[0]!.type).toBe('sine');
    expect(crater.oscs[0]!.freqOps[1]!.value).toBeLessThan(crater.oscs[0]!.freqOps[0]!.value * 0.35);
    expect(crater.oscs[1]!.filter?.type).toBe('bandpass');
    expect(crater.oscs[1]!.filter?.qOps[0]!.value).toBeGreaterThanOrEqual(4.0);
    expect(crater.oscs[2]!.filter?.type).toBe('bandpass');
    expect(crater.oscs[2]!.filter?.qOps[0]!.value).toBeGreaterThanOrEqual(5.0);
    expect(crater.noises[0]!.color).toBe('pink');

    // #44 Capacitor Strike: tight electric square snap + staggered rising arc + dual white crackle
    expect(capacitor.oscs.length).toBe(2);
    expect(capacitor.noises.length).toBe(2);
    expect(capacitor.oscs[0]!.type).toBe('square');
    expect(capacitor.oscs[0]!.freqOps[0]!.value).toBeGreaterThan(2000);
    expect(capacitor.oscs[1]!.type).toBe('sawtooth');
    expect(capacitor.oscs[1]!.freqOps[1]!.value).toBeGreaterThan(capacitor.oscs[1]!.freqOps[0]!.value);
    expect((capacitor.oscs[1]!.startedAt ?? 0) - (capacitor.oscs[0]!.startedAt ?? 0)).toBeGreaterThan(0.015);
    expect(capacitor.noises[0]!.color).toBe('white');
    expect(capacitor.noises[1]!.color).toBe('white');
    expect((capacitor.noises[1]!.startedAt ?? 0) - (capacitor.noises[0]!.startedAt ?? 0)).toBeGreaterThan(0.02);

    // #57 Slag Mine Detonate: metallic pin-snap -> staggered dirty mid-low crunch; empowered adds molten ring
    expect(mineStd.oscs.length).toBe(2);
    expect(mineStd.noises.length).toBe(2);
    expect(mineEmp.oscs.length).toBe(3);
    expect(mineEmp.noises.length).toBe(2);
    expect(mineStd.oscs[0]!.type).toBe('square');
    expect(mineStd.oscs[0]!.freqOps[0]!.value).toBeGreaterThan(1800);
    expect((mineStd.oscs[1]!.startedAt ?? 0) - (mineStd.oscs[0]!.startedAt ?? 0)).toBeGreaterThan(0.01);
    expect(mineStd.oscs[1]!.type).toBe('sawtooth');
    expect(mineStd.oscs[1]!.filter?.type).toBe('lowpass');
    expect(mineStd.noises[0]!.color).toBe('white');
    expect(mineStd.noises[1]!.color).toBe('pink');
    const moltenRing = mineEmp.oscs[2]!;
    expect(moltenRing.type).toBe('triangle');
    expect(moltenRing.freqOps[0]!.value).toBeGreaterThan(1500);
    expect(moltenRing.filter?.type).toBe('bandpass');
    expect(moltenRing.filter?.qOps[0]!.value).toBeGreaterThanOrEqual(5.0);
    expect(measureEnvelopePeak(mineEmp, 1.0).peak).toBeGreaterThan(measureEnvelopePeak(mineStd, 1.0).peak);

    // Boss Commit #60/#62 Interrupt Stagger: armor crack + resonant 2-step downward confirmation chime
    expect(bossStagger.oscs.length).toBe(4);
    expect(bossStagger.noises.length).toBe(2);
    expect(bossStagger.oscs[0]!.type).toBe('sine');
    expect(bossStagger.oscs[1]!.type).toBe('sawtooth');
    const chime1 = bossStagger.oscs[2]!;
    const chime2 = bossStagger.oscs[3]!;
    expect(chime1.freqOps[1]!.value).toBeLessThan(chime1.freqOps[0]!.value);
    expect(chime2.freqOps[1]!.value).toBeLessThan(chime2.freqOps[0]!.value);
    expect(chime2.freqOps[0]!.value).toBeLessThan(chime1.freqOps[0]!.value);
    expect((chime2.startedAt ?? 0) - (chime1.startedAt ?? 0)).toBeGreaterThan(0.05);

    // Boss Commit #60 Tether Break: taut crystalline snap + dual downward shimmer, zero sub-bass
    expect(bossTether.oscs.length).toBe(3);
    expect(bossTether.noises.length).toBe(1);
    expect(bossTether.oscs[0]!.type).toBe('triangle');
    expect(bossTether.oscs[0]!.freqOps[0]!.value).toBeGreaterThan(2000);
    expect(bossTether.oscs[0]!.filter?.qOps[0]!.value).toBeGreaterThanOrEqual(4.5);
    expect(bossTether.oscs[1]!.type).toBe('sine');
    expect(bossTether.oscs[1]!.freqOps[1]!.value).toBeLessThan(bossTether.oscs[1]!.freqOps[0]!.value * 0.5);
    expect(bossTether.oscs[2]!.type).toBe('sine');
    expect(bossTether.oscs[2]!.freqOps[1]!.value).toBeLessThan(bossTether.oscs[2]!.freqOps[0]!.value * 0.6);
    expect((bossTether.oscs[2]!.startedAt ?? 0) - (bossTether.oscs[1]!.startedAt ?? 0)).toBeGreaterThan(0.01);
    expect(bossTether.noises[0]!.color).toBe('white');
    expect(bossTether.noises[0]!.filter?.type).toBe('highpass');
  });

  it('scales cleanly with stacks/hitCount/hopCount and safely sanitizes undefined, NaN, +/-Infinity, negative, and out-of-range inputs', () => {
    const seed = 0x52a20;

    // 1. playFurnaceBlast(stacks) clamped [1, 8]
    const f1 = captureIsolated((e) => e.playFurnaceBlast(1), seed);
    const f4 = captureIsolated((e) => e.playFurnaceBlast(4), seed);
    const f8 = captureIsolated((e) => e.playFurnaceBlast(8), seed);
    expect(getPeakGain(f8.oscs[1]!.gainOps)).toBeGreaterThan(getPeakGain(f4.oscs[1]!.gainOps));
    expect(getPeakGain(f4.oscs[1]!.gainOps)).toBeGreaterThan(getPeakGain(f1.oscs[1]!.gainOps));
    expect(f8.oscs[0]!.freqOps[0]!.value).toBeLessThan(f1.oscs[0]!.freqOps[0]!.value);
    expect(measureEnvelopePeak(f8, 1.0).peak).toBeGreaterThan(measureEnvelopePeak(f1, 1.0).peak);
    expect(measureEnvelopePeak(f8, 1.0).peak).toBeLessThan(0.85);

    for (const bad of [undefined, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -5, 0] as const) {
      expect(captureIsolated((e) => e.playFurnaceBlast(bad), seed)).toEqual(f1);
    }
    expect(captureIsolated((e) => e.playFurnaceBlast(999), seed)).toEqual(f8);

    // 2. playResonanceCrater(hitCount) clamped [1, 8]
    const c1 = captureIsolated((e) => e.playResonanceCrater(1), seed);
    const c4 = captureIsolated((e) => e.playResonanceCrater(4), seed);
    const c8 = captureIsolated((e) => e.playResonanceCrater(8), seed);
    expect(c8.oscs[1]!.freqOps[0]!.value).toBeGreaterThan(c4.oscs[1]!.freqOps[0]!.value);
    expect(c4.oscs[1]!.freqOps[0]!.value).toBeGreaterThan(c1.oscs[1]!.freqOps[0]!.value);
    expect(getPeakGain(c8.oscs[2]!.gainOps)).toBeGreaterThan(getPeakGain(c1.oscs[2]!.gainOps));
    expect(measureEnvelopePeak(c8, 1.0).peak).toBeLessThan(0.85);

    for (const bad of [undefined, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -2, 0] as const) {
      expect(captureIsolated((e) => e.playResonanceCrater(bad), seed)).toEqual(c1);
    }
    expect(captureIsolated((e) => e.playResonanceCrater(40), seed)).toEqual(c8);

    // 3. playCapacitorStrike(hopCount) clamped [1, 6]
    const k1 = captureIsolated((e) => e.playCapacitorStrike(1), seed);
    const k3 = captureIsolated((e) => e.playCapacitorStrike(3), seed);
    const k6 = captureIsolated((e) => e.playCapacitorStrike(6), seed);
    expect(k6.oscs[0]!.freqOps[0]!.value).toBeGreaterThan(k3.oscs[0]!.freqOps[0]!.value);
    expect(k3.oscs[0]!.freqOps[0]!.value).toBeGreaterThan(k1.oscs[0]!.freqOps[0]!.value);
    expect(k6.noises[1]!.filter!.freqOps[0]!.value).toBeGreaterThan(k1.noises[1]!.filter!.freqOps[0]!.value);
    expect(measureEnvelopePeak(k6, 1.0).totalDurationSec).toBeGreaterThan(measureEnvelopePeak(k1, 1.0).totalDurationSec);
    expect(measureEnvelopePeak(k6, 1.0).peak).toBeLessThan(0.85);

    for (const bad of [undefined, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -1, 0] as const) {
      expect(captureIsolated((e) => e.playCapacitorStrike(bad), seed)).toEqual(k1);
    }
    expect(captureIsolated((e) => e.playCapacitorStrike(25), seed)).toEqual(k6);

    // 4. playSlagMineDetonate(empowered) default matches false bit-identically
    const mDefault = captureIsolated((e) => e.playSlagMineDetonate(), seed);
    const mFalse = captureIsolated((e) => e.playSlagMineDetonate(false), seed);
    expect(mDefault).toEqual(mFalse);
  });

  it('enforces independent cooldown gates, 18-voice pool cap compliance under burst fire, and strict Boss counterplay priority preemption', () => {
    expect(FURNACE_BLAST_THROTTLE_MS).toBeGreaterThanOrEqual(110);
    expect(RESONANCE_CRATER_THROTTLE_MS).toBeGreaterThanOrEqual(110);
    expect(CAPACITOR_STRIKE_THROTTLE_MS).toBeGreaterThanOrEqual(90);
    expect(SLAG_MINE_DETONATE_THROTTLE_MS).toBeGreaterThanOrEqual(95);
    expect(BOSS_INTERRUPT_STAGGER_THROTTLE_MS).toBeGreaterThanOrEqual(180);
    expect(BOSS_TETHER_BREAK_THROTTLE_MS).toBeGreaterThanOrEqual(140);

    // 1. Simultaneous fire with 0 cross-throttling, followed by burst throttling with 0 node allocs
    const { ctx, engine } = createHarness({ seed: 0x52a30 });
    expect(engine.playFurnaceBlast(5)).toBe(true);
    expect(engine.playResonanceCrater(4)).toBe(true);
    expect(engine.playCapacitorStrike(3)).toBe(true);
    expect(engine.playSlagMineDetonate(true)).toBe(true);
    expect(engine.playBossInterruptStagger()).toBe(true);
    expect(engine.playBossTetherBreak()).toBe(true);
    expect(engine.getTelemetry().playedCount).toBe(6);
    expect(engine.getTelemetry().throttledCount).toBe(0);

    const nodesBeforeThrottle = ctx.allVoiceNodes.length;
    ctx.currentTime += 0.04; // +40ms (inside all 6 cooldown windows)
    expect(engine.playFurnaceBlast(8)).toBe(false);
    expect(engine.playResonanceCrater(8)).toBe(false);
    expect(engine.playCapacitorStrike(6)).toBe(false);
    expect(engine.playSlagMineDetonate(false)).toBe(false);
    expect(engine.playBossInterruptStagger()).toBe(false);
    expect(engine.playBossTetherBreak()).toBe(false);
    expect(ctx.allVoiceNodes.length).toBe(nodesBeforeThrottle);
    expect(engine.getTelemetry().playedCount).toBe(6);
    expect(engine.getTelemetry().throttledCount).toBe(6);

    // Staggered cooldown re-arm checks
    ctx.currentTime = 1.0 + CAPACITOR_STRIKE_THROTTLE_MS / 1000 + 0.001;
    expect(engine.playCapacitorStrike(2)).toBe(true);
    expect(engine.playBossInterruptStagger()).toBe(false);

    ctx.currentTime = 1.0 + BOSS_INTERRUPT_STAGGER_THROTTLE_MS / 1000 + 0.001;
    expect(engine.playBossInterruptStagger()).toBe(true);
    expect(engine.playBossTetherBreak()).toBe(true);
    expect(engine.playFurnaceBlast(2)).toBe(true);
    expect(engine.playResonanceCrater(2)).toBe(true);
    expect(engine.playSlagMineDetonate(false)).toBe(true);
    engine.dispose();

    // 2. Rapid burst stress across 180 interleaved procs on default 22-record pool (MAX_VOICES=16 + 6 spare)
    const burst = createHarness({ seed: 0x52a31, maxVoices: MAX_VOICES });
    const pool = inspectVoiceRecordPool(burst.engine);
    expect(pool.length).toBe(MAX_VOICES + 6);
    let minFree = pool.length;
    let maxActive = 0;

    for (let step = 0; step < 180; step += 1) {
      burst.ctx.currentTime = 1.0 + step * 0.025;
      switch (step % 6) {
        case 0:
          burst.engine.playFurnaceBlast(1 + (step % 8));
          break;
        case 1:
          burst.engine.playResonanceCrater(1 + (step % 8));
          break;
        case 2:
          burst.engine.playCapacitorStrike(1 + (step % 6));
          break;
        case 3:
          burst.engine.playSlagMineDetonate(step % 2 === 0);
          break;
        case 4:
          burst.engine.playBossInterruptStagger();
          break;
        default:
          burst.engine.playBossTetherBreak();
          break;
      }
      const freeNow = Reflect.get(burst.engine, 'freeVoiceCount') as number;
      const activeNow = burst.engine.getTelemetry().activeVoices;
      if (freeNow < minFree) {
        minFree = freeNow;
      }
      if (activeNow > maxActive) {
        maxActive = activeNow;
      }
      expect(activeNow).toBeLessThanOrEqual(MAX_VOICES);
      expect(freeNow).toBeGreaterThanOrEqual(6);
    }

    expect(maxActive).toBeLessThanOrEqual(6);
    expect(minFree).toBeGreaterThanOrEqual(15); // 22 pool - 6 active - 1 in-flight 5ms fade = 15
    burst.ctx.triggerAllEnded();
    expect(burst.engine.getTelemetry().activeVoices).toBe(0);
    assertPoolCompletelyClean(burst.engine);
    for (let i = 0; i < burst.ctx.allVoiceNodes.length; i += 1) {
      expect(burst.ctx.allVoiceNodes[i]!.disconnectCount).toBeGreaterThanOrEqual(1);
    }
    burst.engine.dispose();

    // 3. Priority hierarchy under maxVoices = 1:
    //    P1 hit < P2 capacitor/standard-mine < P3 interrupt-stagger/tether-break/furnace/crater/emp-mine < P4 boss_spawn/boss_kill
    const p1 = createHarness({ seed: 0x52a32, maxVoices: 1 });
    expect(
      p1.engine.playHit({ isCrit: false, armorMitigated: false, hardness: 0.3, piercedCount: 0 }),
    ).toBe(true); // P1
    expect(p1.engine.playCapacitorStrike(2)).toBe(true); // P2 preempts P1
    expect(p1.engine.playBossInterruptStagger()).toBe(true); // P3 preempts P2
    expect(p1.engine.getTelemetry().activeVoices).toBe(1);
    expect(inspectActiveVoiceRecords(p1.engine)[0]!.priority).toBe(3);

    p1.ctx.currentTime += 0.1; // Interrupt stagger still active (dur ~320ms)
    expect(
      p1.engine.playHit({ isCrit: false, armorMitigated: false, hardness: 0.3, piercedCount: 0 }),
    ).toBe(false); // P1 cannot preempt P3
    expect(p1.engine.playCapacitorStrike(5)).toBe(false); // P2 cannot preempt P3
    expect(p1.engine.playSlagMineDetonate(false)).toBe(false); // P2 cannot preempt P3

    expect(p1.engine.playBossSpawn('tidebringer-veilcaster')).toBe(true); // P4 preempts P3!
    expect(inspectActiveVoiceRecords(p1.engine)[0]!.priority).toBe(4);
    p1.ctx.currentTime += 0.25; // boss_spawn still active (1.67s)
    expect(p1.engine.playBossInterruptStagger()).toBe(false); // P3 cannot preempt P4
    expect(p1.engine.playBossTetherBreak()).toBe(false); // P3 cannot preempt P4
    p1.engine.dispose();

    // Empowered #57 (P3) preempts P2 capacitor strike
    const pEmp = createHarness({ seed: 0x52a33, maxVoices: 1 });
    expect(pEmp.engine.playCapacitorStrike(2)).toBe(true); // P2
    expect(pEmp.engine.playSlagMineDetonate(true)).toBe(true); // P3 preempts P2
    expect(inspectActiveVoiceRecords(pEmp.engine)[0]!.priority).toBe(3);
    pEmp.engine.dispose();
  });

  it('returns cleanly with 0 WebAudio calls when uninitialized, suspended, muted, zero-volume, or disposed, and resets cooldowns on lifecycle cleanup', () => {
    const invokeAll6 = (engine: ProceduralSoundEngine): readonly boolean[] => [
      engine.playFurnaceBlast(3),
      engine.playResonanceCrater(3),
      engine.playCapacitorStrike(3),
      engine.playSlagMineDetonate(true),
      engine.playBossInterruptStagger(),
      engine.playBossTetherBreak(),
    ];

    // 1. Uninitialized (unlock not called)
    const uninit = createHarness({ seed: 0x52a40, autoUnlock: false });
    expect(invokeAll6(uninit.engine)).toEqual([false, false, false, false, false, false]);
    expect(uninit.ctx.allVoiceNodes.length).toBe(0);
    uninit.engine.dispose();

    // 2. Null AudioContext factory (headless)
    const headless = new ProceduralSoundEngine({ contextFactory: () => null, seed: 0x52a41 });
    headless.unlock();
    expect(invokeAll6(headless)).toEqual([false, false, false, false, false, false]);
    headless.dispose();

    // 3. Suspended / interrupted / closed contexts
    const suspended = createHarness({ seed: 0x52a42 });
    suspended.ctx.state = 'suspended';
    expect(invokeAll6(suspended.engine)).toEqual([false, false, false, false, false, false]);
    suspended.ctx.state = 'interrupted';
    expect(invokeAll6(suspended.engine)).toEqual([false, false, false, false, false, false]);
    suspended.ctx.state = 'closed';
    expect(invokeAll6(suspended.engine)).toEqual([false, false, false, false, false, false]);
    expect(suspended.ctx.allVoiceNodes.length).toBe(0);
    suspended.engine.dispose();

    // 4. Muted and masterVolume === 0 -> no-op; unmute / non-zero -> plays cleanly
    const muted = createHarness({ seed: 0x52a43 });
    muted.engine.setMuted(true);
    expect(invokeAll6(muted.engine)).toEqual([false, false, false, false, false, false]);
    expect(muted.ctx.allVoiceNodes.length).toBe(0);

    muted.engine.setMuted(false);
    muted.engine.setMasterVolume(0);
    expect(invokeAll6(muted.engine)).toEqual([false, false, false, false, false, false]);
    expect(muted.ctx.allVoiceNodes.length).toBe(0);

    muted.engine.setMasterVolume(0.75);
    expect(invokeAll6(muted.engine)).toEqual([true, true, true, true, true, true]);
    expect(inspectLastPlayedMs(muted.engine).size).toBe(6);

    // 5. Lifecycle dispose resets all 6 cooldown timestamps & returns all 18 pool records cleanly
    const nodesAtDispose = muted.ctx.allVoiceNodes.length;
    muted.engine.dispose();
    expect(inspectLastPlayedMs(muted.engine).size).toBe(0);
    expect(muted.engine.getTelemetry().activeVoices).toBe(0);
    assertPoolCompletelyClean(muted.engine);

    // Post-dispose calls are pure no-ops
    expect(invokeAll6(muted.engine)).toEqual([false, false, false, false, false, false]);
    expect(muted.ctx.allVoiceNodes.length).toBe(nodesAtDispose);
  });

  it('enforces zero-GC static & runtime invariants (0 alloc churn, strict onended reuse, 9f8c807 re-entrancy safety) and deterministic replay', async () => {
    // 1. Static zero-GC & hygiene verification across all 6 new methods in src/audio/soundEngine.ts
    const sourcePath = resolve(process.cwd(), 'src/audio/soundEngine.ts');
    const source = readFileSync(sourcePath, 'utf8');
    for (const methodSig of R52_BATCH2B_METHOD_SIGNATURES) {
      const body = extractMethodBody(source, methodSig);
      expect(body, `${methodSig} must use renderVoice`).toContain('this.renderVoice(');
      expect(body, `${methodSig} must not allocate inline tones[]`).not.toMatch(/this\.renderVoice\s*\(\s*\[/);
      expect(body, `${methodSig} must not allocate inline noises[]`).not.toMatch(
        /this\.renderVoice\s*\([^)]*,\s*\[/,
      );
      expect(body, `${methodSig} must not push object literals`).not.toMatch(/\.push\s*\(\s*\{/);
      expect(body, `${methodSig} must not allocate inline filter objects`).not.toMatch(/\bfilter\s*:\s*\{/);
      expect(body, `${methodSig} must not allocate closures`).not.toMatch(/=>/);
      expect(body, `${methodSig} must not declare inline functions`).not.toMatch(/\bfunction\b/);
      expect(body, `${methodSig} must not use for-of iterators`).not.toMatch(/\bfor\s*\([^)]*\bof\b/);
    }
    expect(source).not.toMatch(/\bany\b/);
    expect(source).not.toMatch(/@ts-ignore|eslint-disable|console\.log|Math\.random/);
    expect(source).not.toMatch(/\bwave\b|\bWave\b|\bzombie\b|僵尸|丧尸/);

    // 2. Runtime steady-state zero-GC: 0 Array/Set churn & 100% preallocated onended handler reuse
    const rt = createHarness({ seed: 0x52a50, maxVoices: 4 });
    const seenWarmup = new Set<AudioEndedHandler>();
    const warmupCycles = (4 + 6) * 4 + 6;
    for (let i = 0; i < warmupCycles; i += 1) {
      rt.ctx.currentTime = 1.0 + i * 0.35;
      const srcStart = rt.ctx.allSources.length;
      expect(rt.engine.playBossInterruptStagger()).toBe(true); // 6 sources (4 tones + 2 noises)
      rt.ctx.triggerEndedFrom(srcStart);
    }
    for (let i = 0; i < rt.ctx.assignedOnEndedHandlers.length; i += 1) {
      seenWarmup.add(rt.ctx.assignedOnEndedHandlers[i]!);
    }

    const steadyStart = rt.ctx.assignedOnEndedHandlers.length;
    const setIterSpy = vi.spyOn(Set.prototype, Symbol.iterator);
    const mapSpy = vi.spyOn(Array.prototype, 'map');
    const filterSpy = vi.spyOn(Array.prototype, 'filter');
    const sliceSpy = vi.spyOn(Array.prototype, 'slice');

    for (let round = 0; round < 20; round += 1) {
      const baseT = 50.0 + round * 1.5;
      const calls: ReadonlyArray<() => boolean> = [
        () => rt.engine.playFurnaceBlast(1 + (round % 8)),
        () => rt.engine.playResonanceCrater(1 + (round % 8)),
        () => rt.engine.playCapacitorStrike(1 + (round % 6)),
        () => rt.engine.playSlagMineDetonate(round % 2 === 0),
        () => rt.engine.playBossInterruptStagger(),
        () => rt.engine.playBossTetherBreak(),
      ];
      for (let c = 0; c < calls.length; c += 1) {
        rt.ctx.currentTime = baseT + c * 0.25;
        const srcStart = rt.ctx.allSources.length;
        expect(calls[c]!()).toBe(true);
        rt.ctx.triggerEndedFrom(srcStart);
      }
    }

    expect(setIterSpy).not.toHaveBeenCalled();
    expect(mapSpy).not.toHaveBeenCalled();
    expect(filterSpy).not.toHaveBeenCalled();
    expect(sliceSpy).not.toHaveBeenCalled();

    let unseenHandlers = 0;
    for (let i = steadyStart; i < rt.ctx.assignedOnEndedHandlers.length; i += 1) {
      if (!seenWarmup.has(rt.ctx.assignedOnEndedHandlers[i]!)) {
        unseenHandlers += 1;
      }
    }
    expect(rt.ctx.assignedOnEndedHandlers.length - steadyStart).toBeGreaterThan(500);
    expect(unseenHandlers).toBe(0);
    expect(rt.engine.getTelemetry().activeVoices).toBe(0);
    rt.engine.dispose();

    // 3. Re-entrancy invariant (9f8c807): mid-createOscillator re-entry preserves outer preparedSlotScratch fields
    const re = createHarness({ seed: 0x52a51, maxVoices: 4 });
    re.ctx.currentTime = 2.0;
    expect(re.engine.playFurnaceBlast(2)).toBe(true); // active singleVoice furnace blast

    let reentered = false;
    let innerPlayed = false;
    re.ctx.onCreateOscillatorCallback = () => {
      if (!reentered) {
        reentered = true;
        re.ctx.currentTime = 2.18;
        innerPlayed = re.engine.playBossInterruptStagger();
      }
    };

    re.ctx.currentTime = 2.15; // > 120ms throttle, preempts active furnace blast
    expect(re.engine.playFurnaceBlast(7)).toBe(true);
    re.ctx.onCreateOscillatorCallback = null;
    expect(reentered).toBe(true);
    expect(innerPlayed).toBe(true);

    const active = inspectActiveVoiceRecords(re.engine);
    expect(active.length).toBe(2);
    const furnaceRec = active.find((r) => r.tag === 'card:furnace_blast');
    const staggerRec = active.find((r) => r.tag === 'boss:interrupt_stagger');
    expect(furnaceRec).toBeDefined();
    expect(staggerRec).toBeDefined();
    expect(furnaceRec!.startedAtSec).toBe(2.15);
    expect(staggerRec!.startedAtSec).toBe(2.18);
    expect(inspectLastPlayedMs(re.engine).get('card:furnace_blast')).toBe(2150);
    expect(inspectLastPlayedMs(re.engine).get('boss:interrupt_stagger')).toBe(2180);
    re.ctx.triggerAllEnded();
    assertPoolCompletelyClean(re.engine, 4 + 6);
    re.engine.dispose();

    // 4. Bit-exact determinism across two independent runs of an 18-step interleaved sequence
    const runSequence = (): VoiceSnapshot => {
      const h = createHarness({ seed: 0x52a52, maxVoices: 16 });
      const steps: ReadonlyArray<() => boolean> = [
        () => h.engine.playBossInterruptStagger(),
        () => h.engine.playCapacitorStrike(1),
        () => h.engine.playFurnaceBlast(8),
        () => h.engine.playBossTetherBreak(),
        () => h.engine.playSlagMineDetonate(true),
        () => h.engine.playResonanceCrater(6),
        () => h.engine.playSlagMineDetonate(false),
        () => h.engine.playCapacitorStrike(6),
        () => h.engine.playFurnaceBlast(1),
        () => h.engine.playResonanceCrater(1),
        () => h.engine.playBossTetherBreak(),
        () => h.engine.playBossInterruptStagger(),
        () => h.engine.playFurnaceBlast(Number.NaN),
        () => h.engine.playResonanceCrater(-4),
        () => h.engine.playCapacitorStrike(Number.POSITIVE_INFINITY),
        () => h.engine.playSlagMineDetonate(undefined),
        () => h.engine.playFurnaceBlast(5),
        () => h.engine.playResonanceCrater(3),
      ];
      for (let i = 0; i < steps.length; i += 1) {
        h.ctx.currentTime = 1.0 + i * 0.35;
        expect(steps[i]!()).toBe(true);
      }
      assertWebAudioParamHygiene(h.ctx);
      const snap = sliceSnapshot(h.ctx, true, 0, 0);
      h.engine.dispose();
      return snap;
    };

    const runA = runSequence();
    const runB = runSequence();
    expect(runA).toEqual(runB);
    expect(await sha256Json(runA)).toBe(await sha256Json(runB));
  });
});
