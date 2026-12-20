import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  MAX_VOICES,
  OVERKILL_BLAST_THROTTLE_MS,
  ProceduralSoundEngine,
} from '../src/audio/soundEngine.ts';
import {
  computeSpatialPan,
  type AudioBufferLike,
  type AudioBufferSourceNodeLike,
  type AudioContextLike,
  type AudioContextStateLike,
  type AudioNodeLike,
  type AudioParamLike,
  type BiquadFilterNodeLike,
  type DynamicsCompressorNodeLike,
  type GainNodeLike,
  type OscillatorNodeLike,
  type StereoPannerNodeLike,
} from '../src/audio/types.ts';
import {
  DEFAULT_ASHER_SPEC,
  DEFAULT_TURRET_SPEC,
  FIXED_DT_MS,
  TURRET_X,
  applyUpgradeCard,
  createSimState,
  stepSim,
  type Asher,
  type OverkillBlastEvent,
  type SimState,
  type TideConfig,
} from '../src/sim/index.ts';

// ── Strict Web Audio Spy + Snapshot & Offline DSP Helpers ──────────────────

type ParamOpKind = 'set' | 'lin' | 'exp' | 'cancel';

interface CapturedParamOp {
  readonly op: ParamOpKind;
  readonly value: number;
  readonly time: number;
}

class MockAudioParam implements AudioParamLike {
  value: number;
  readonly ops: CapturedParamOp[] = [];
  private lastScheduledValue: number;
  private lastScheduledTime: number | null = null;

  constructor(initialValue: number) {
    this.value = initialValue;
    this.lastScheduledValue = initialValue;
  }

  setValueAtTime(value: number, startTime: number): void {
    if (!Number.isFinite(value) || !Number.isFinite(startTime) || startTime < 0) {
      throw new RangeError(`setValueAtTime invalid (${value}, ${startTime})`);
    }
    this.value = value;
    this.lastScheduledValue = value;
    this.lastScheduledTime = startTime;
    this.ops.push({ op: 'set', value, time: startTime });
  }

  linearRampToValueAtTime(value: number, endTime: number): void {
    if (!Number.isFinite(value) || !Number.isFinite(endTime) || endTime < 0) {
      throw new RangeError(`linearRampToValueAtTime invalid (${value}, ${endTime})`);
    }
    if (this.lastScheduledTime !== null && endTime < this.lastScheduledTime) {
      throw new RangeError(
        `linearRampToValueAtTime endTime (${endTime}) < lastScheduledTime (${this.lastScheduledTime})`,
      );
    }
    this.value = value;
    this.lastScheduledValue = value;
    this.lastScheduledTime = endTime;
    this.ops.push({ op: 'lin', value, time: endTime });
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
      throw new RangeError(`exponentialRampToValueAtTime time invalid: ${endTime}`);
    }
    if (this.lastScheduledTime !== null && endTime <= this.lastScheduledTime) {
      throw new RangeError(
        `exponentialRampToValueAtTime endTime (${endTime}) <= lastScheduledTime (${this.lastScheduledTime})`,
      );
    }
    this.value = value;
    this.lastScheduledValue = value;
    this.lastScheduledTime = endTime;
    this.ops.push({ op: 'exp', value, time: endTime });
  }

  cancelScheduledValues(cancelTime: number): void {
    if (!Number.isFinite(cancelTime) || cancelTime < 0) {
      throw new RangeError(`cancelScheduledValues invalid: ${cancelTime}`);
    }
    this.lastScheduledTime = null;
    this.ops.push({ op: 'cancel', value: 0, time: cancelTime });
  }

  evaluateAt(t: number, fallback: number): number {
    const ops = this.ops;
    if (ops.length === 0) return fallback;
    let curVal = fallback;
    let curT = -Infinity;
    for (let i = 0; i < ops.length; i += 1) {
      const op = ops[i]!;
      if (op.op === 'cancel') continue;
      if (t < op.time) {
        if (curT === -Infinity) return curVal;
        const span = op.time - curT;
        if (span <= 0) return op.value;
        const frac = (t - curT) / span;
        if (op.op === 'lin') {
          return curVal + (op.value - curVal) * frac;
        }
        if (op.op === 'exp') {
          const safeStart = Math.max(0.0001, curVal);
          const safeEnd = Math.max(0.0001, op.value);
          return safeStart * Math.pow(safeEnd / safeStart, frac);
        }
        return curVal;
      }
      curVal = op.value;
      curT = op.time;
    }
    return curVal;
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

class MockStereoPannerNode extends MockAudioNode implements StereoPannerNodeLike {
  readonly pan = new MockAudioParam(0);
}

class MockDynamicsCompressorNode
  extends MockAudioNode
  implements DynamicsCompressorNodeLike
{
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
  readonly startedAt: number | null;
  readonly stoppedAt: number | null;
  readonly disconnectCount: number;
  triggerEnded(): void;
}

class MockOscillatorNode
  extends MockAudioNode
  implements OscillatorNodeLike, TriggerableSource
{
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
    if (this.endedFired) return;
    this.endedFired = true;
    const handler = this.onended;
    if (handler !== null) handler();
  }
}

class MockAudioBufferSourceNode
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
    if (this.endedFired) return;
    this.endedFired = true;
    const handler = this.onended;
    if (handler !== null) handler();
  }
}

class MockAudioContext implements AudioContextLike {
  state: AudioContextStateLike = 'running';
  currentTime = 1.0;
  readonly sampleRate: number;
  readonly destination = new MockAudioNode();

  readonly oscillators: MockOscillatorNode[] = [];
  readonly bufferSources: MockAudioBufferSourceNode[] = [];
  readonly gains: MockGainNode[] = [];
  readonly filters: MockBiquadFilterNode[] = [];
  readonly panners: MockStereoPannerNode[] = [];
  readonly allSources: TriggerableSource[] = [];
  readonly allVoiceNodes: MockAudioNode[] = [];
  private createdBufferCount = 0;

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

  createOscillator(): MockOscillatorNode {
    const n = new MockOscillatorNode();
    this.oscillators.push(n);
    this.allSources.push(n);
    this.allVoiceNodes.push(n);
    return n;
  }

  createGain(): MockGainNode {
    const n = new MockGainNode();
    this.gains.push(n);
    this.allVoiceNodes.push(n);
    return n;
  }

  createBiquadFilter(): MockBiquadFilterNode {
    const n = new MockBiquadFilterNode();
    this.filters.push(n);
    this.allVoiceNodes.push(n);
    return n;
  }

  createStereoPanner(): MockStereoPannerNode {
    const n = new MockStereoPannerNode();
    this.panners.push(n);
    this.allVoiceNodes.push(n);
    return n;
  }

  createBuffer(_ch: number, len: number, sr: number): MockAudioBuffer {
    const kind: 'white' | 'pink' = this.createdBufferCount === 0 ? 'white' : 'pink';
    this.createdBufferCount += 1;
    return new MockAudioBuffer(len, sr, kind);
  }

  createBufferSource(): MockAudioBufferSourceNode {
    const n = new MockAudioBufferSourceNode();
    this.bufferSources.push(n);
    this.allSources.push(n);
    this.allVoiceNodes.push(n);
    return n;
  }

  createDynamicsCompressor(): MockDynamicsCompressorNode {
    return new MockDynamicsCompressorNode();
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
  readonly pans: readonly number[];
}

function getConnectedFilter(node: MockAudioNode): MockBiquadFilterNode | null {
  const first = node.connections[0];
  return first instanceof MockBiquadFilterNode ? first : null;
}

function getConnectedGain(node: MockAudioNode): MockGainNode | null {
  const first = node.connections[0];
  if (first instanceof MockGainNode) return first;
  if (first instanceof MockBiquadFilterNode) {
    const next = first.connections[0];
    if (next instanceof MockGainNode) return next;
  }
  return null;
}

function snapFilter(node: MockAudioNode): FilterSnapshot | null {
  const flt = getConnectedFilter(node);
  if (!flt) return null;
  return {
    type: flt.type,
    qOps: flt.Q.ops,
    freqOps: flt.frequency.ops,
  };
}

function snapGain(node: MockAudioNode): readonly CapturedParamOp[] | null {
  const gain = getConnectedGain(node);
  return gain ? gain.gain.ops : null;
}

function sliceVoiceSnapshot(
  ctx: MockAudioContext,
  played: boolean,
  oscStart: number,
  bufStart: number,
  panStart: number,
): VoiceSnapshot {
  return {
    played,
    oscs: ctx.oscillators.slice(oscStart).map((o) => ({
      type: o.type,
      startedAt: o.startedAt,
      stoppedAt: o.stoppedAt,
      freqOps: o.frequency.ops,
      filter: snapFilter(o),
      gainOps: snapGain(o),
    })),
    noises: ctx.bufferSources.slice(bufStart).map((b) => ({
      color: b.buffer instanceof MockAudioBuffer ? b.buffer.kind : null,
      loop: b.loop,
      startedAt: b.startedAt,
      startedOffset: b.startedOffset,
      stoppedAt: b.stoppedAt,
      filter: snapFilter(b),
      gainOps: snapGain(b),
    })),
    pans: ctx.panners.slice(panStart).map((p) => p.pan.value),
  };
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

function createUnlockedHarness(
  options: { maxVoices?: number; seed?: number; sampleRate?: number } = {},
) {
  const ctx = new MockAudioContext(options.sampleRate ?? 44100);
  const engine = new ProceduralSoundEngine({
    contextFactory: () => ctx,
    maxVoices: options.maxVoices,
    seed: options.seed ?? 0x529001,
  });
  engine.unlock();
  ctx.markGraphInitialized();
  return { ctx, engine };
}

function captureIsolated(
  fn: (engine: ProceduralSoundEngine, ctx: MockAudioContext) => boolean,
  seed = 0x529001,
  sampleRate = 44100,
): { readonly snap: VoiceSnapshot; readonly ctx: MockAudioContext } {
  const { ctx, engine } = createUnlockedHarness({ seed, sampleRate });
  const played = fn(engine, ctx);
  const snap = sliceVoiceSnapshot(ctx, played, 0, 0, 0);
  engine.dispose();
  return { snap, ctx };
}

function getPeakGainFromOps(ops: readonly CapturedParamOp[] | null): number {
  if (!ops) return 0;
  const attack = ops.find((op) => op.op === 'lin' && op.value > 0);
  return attack?.value ?? 0;
}

function getDurationFromOps(ops: readonly CapturedParamOp[] | null): number {
  if (!ops || ops.length < 2) return 0;
  return ops[ops.length - 1]!.time - ops[0]!.time;
}

function evalOscSample(type: OscillatorType, phase01: number): number {
  const p = phase01 - Math.floor(phase01);
  switch (type) {
    case 'sine':
      return Math.sin(p * Math.PI * 2);
    case 'triangle':
      return p < 0.25 ? p * 4 : p < 0.75 ? 2 - p * 4 : p * 4 - 4;
    case 'sawtooth':
      return p * 2 - 1;
    case 'square':
      return p < 0.5 ? 1 : -1;
    default:
      return Math.sin(p * Math.PI * 2);
  }
}

function applyBiquadFilter(
  input: Float32Array,
  flt: MockBiquadFilterNode,
  baseTimeSec: number,
  sampleRate: number,
): Float32Array {
  const out = new Float32Array(input.length);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < input.length; i += 1) {
    const t = baseTimeSec + i / sampleRate;
    const f0 = Math.min(sampleRate * 0.45, Math.max(20, flt.frequency.evaluateAt(t, 1000)));
    const q = Math.max(0.1, flt.Q.evaluateAt(t, flt.Q.value));
    const w0 = (2 * Math.PI * f0) / sampleRate;
    const cosW = Math.cos(w0);
    const alpha = Math.sin(w0) / (2 * q);
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    if (flt.type === 'lowpass') {
      b0 = (1 - cosW) / 2;
      b1 = 1 - cosW;
      b2 = (1 - cosW) / 2;
    } else if (flt.type === 'highpass') {
      b0 = (1 + cosW) / 2;
      b1 = -(1 + cosW);
      b2 = (1 + cosW) / 2;
    } else {
      b0 = alpha;
      b1 = 0;
      b2 = -alpha;
    }
    const a0 = 1 + alpha;
    const a1 = -2 * cosW;
    const a2 = 1 - alpha;
    const x0 = input[i]!;
    const y0 = (b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0;
    out[i] = y0;
    x2 = x1;
    x1 = x0;
    y2 = y1;
    y1 = y0;
  }
  return out;
}

function renderVoiceOffline(
  ctx: MockAudioContext,
  baseTimeSec: number,
  durationSec = 0.28,
): {
  readonly peakAbs: number;
  readonly rms: number;
  readonly hasNonFinite: boolean;
  readonly shrapnelBandPower: number;
} {
  const sr = ctx.sampleRate;
  const totalSamples = Math.max(256, Math.ceil(durationSec * sr));
  const mix = new Float32Array(totalSamples);

  for (const osc of ctx.oscillators) {
    const startT = osc.startedAt ?? baseTimeSec;
    const stopT = osc.stoppedAt ?? baseTimeSec + durationSec;
    const gainNode = getConnectedGain(osc);
    const fltNode = getConnectedFilter(osc);
    if (!gainNode) continue;
    const raw = new Float32Array(totalSamples);
    let phase = 0;
    for (let i = 0; i < totalSamples; i += 1) {
      const t = baseTimeSec + i / sr;
      if (t >= startT && t <= stopT) {
        const freq = osc.frequency.evaluateAt(t, 440);
        raw[i] = evalOscSample(osc.type, phase);
        phase += freq / sr;
      }
    }
    const shaped = fltNode ? applyBiquadFilter(raw, fltNode, baseTimeSec, sr) : raw;
    for (let i = 0; i < totalSamples; i += 1) {
      const t = baseTimeSec + i / sr;
      if (t >= startT && t <= stopT) {
        const g = gainNode.gain.evaluateAt(t, 0);
        mix[i] = mix[i]! + shaped[i]! * g;
      }
    }
  }

  for (const src of ctx.bufferSources) {
    const startT = src.startedAt ?? baseTimeSec;
    const stopT = src.stoppedAt ?? baseTimeSec + durationSec;
    const gainNode = getConnectedGain(src);
    const fltNode = getConnectedFilter(src);
    const buf = src.buffer;
    if (!gainNode || !buf) continue;
    const ch = buf.getChannelData(0);
    const len = ch.length;
    const offsetSamples = Math.floor((src.startedOffset ?? 0) * buf.sampleRate);
    const raw = new Float32Array(totalSamples);
    for (let i = 0; i < totalSamples; i += 1) {
      const t = baseTimeSec + i / sr;
      if (t >= startT && t <= stopT) {
        const sampleIdx = Math.floor((t - startT) * sr) + offsetSamples;
        const idx = src.loop ? ((sampleIdx % len) + len) % len : sampleIdx;
        if (idx >= 0 && idx < len) {
          raw[i] = ch[idx]!;
        }
      }
    }
    const shaped = fltNode ? applyBiquadFilter(raw, fltNode, baseTimeSec, sr) : raw;
    for (let i = 0; i < totalSamples; i += 1) {
      const t = baseTimeSec + i / sr;
      if (t >= startT && t <= stopT) {
        const g = gainNode.gain.evaluateAt(t, 0);
        mix[i] = mix[i]! + shaped[i]! * g;
      }
    }
  }

  let peakAbs = 0;
  let sumSq = 0;
  let hasNonFinite = false;
  for (let i = 0; i < totalSamples; i += 1) {
    const v = mix[i]!;
    if (!Number.isFinite(v)) {
      hasNonFinite = true;
      continue;
    }
    const a = Math.abs(v);
    if (a > peakAbs) peakAbs = a;
    sumSq += v * v;
  }

  // Measure power in the 320..1600 Hz steel-shatter resonance window during [14ms..140ms]
  const winStart = Math.floor(0.014 * sr);
  const winEnd = Math.min(totalSamples, Math.floor(0.14 * sr));
  const winLen = Math.max(16, winEnd - winStart);
  let shrapnelBandPower = 0;
  for (let f = 340; f <= 1540; f += 60) {
    if (f >= sr * 0.45) break;
    const omega = (2 * Math.PI * f) / sr;
    let re = 0;
    let im = 0;
    for (let n = 0; n < winLen; n += 1) {
      const w = 0.5 * (1 - Math.cos((2 * Math.PI * n) / (winLen - 1)));
      const s = mix[winStart + n]! * w;
      re += s * Math.cos(omega * n);
      im -= s * Math.sin(omega * n);
    }
    shrapnelBandPower += (re * re + im * im) / (winLen * winLen);
  }

  return {
    peakAbs,
    rms: Math.sqrt(sumSq / totalSamples),
    hasNonFinite,
    shrapnelBandPower,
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

function makeEmptyTideProvider(): (tide: number) => TideConfig {
  return (tide: number) => ({
    tide,
    name: `M5-29 溢伤聚爆第 ${tide} 潮`,
    isBossTide: false,
    intermissionTicks: 0,
    groups: [
      {
        spec: { ...DEFAULT_ASHER_SPEC, maxHp: 1000, speed: 0 },
        count: 0,
        spawnIntervalTicks: 10,
        startDelayTicks: 0,
        laneX: [TURRET_X],
      },
    ],
  });
}

function keepCombatOpen(state: SimState): void {
  state.tideState.totalToSpawn = Math.max(state.tideState.totalToSpawn, 999);
  state.tideState.pendingSpawns = [
    {
      spawnAtTick: 999_999,
      spec: { ...DEFAULT_ASHER_SPEC, maxHp: 100, speed: 0 },
      laneX: TURRET_X,
    },
  ];
}

function makeTestAsher(overrides: Partial<Asher> & { readonly id: number }): Asher {
  return {
    kind: 'ash-dragger',
    name: '痂灰蠕者',
    archetype: 'crawler',
    x: TURRET_X,
    y: 420,
    vx: 0,
    vy: 0,
    radius: 14,
    hp: 300,
    maxHp: 300,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0,
    speed: 0,
    contactDamage: 10,
    reward: 10,
    isBoss: false,
    formIndex: 0,
    hitFlashMs: 0,
    ...overrides,
  };
}

function makeOverkillEvent(overrides: Partial<OverkillBlastEvent> = {}): OverkillBlastEvent {
  return {
    type: 'overkill_blast',
    tick: 10,
    x: 270,
    y: 360,
    radiusPx: 120,
    damage: 45,
    hitCount: 4,
    ...overrides,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('M5-29 #35 overkill_blast large-cluster (hitCount >= 4) harmonic shrapnel resonance audio', () => {
  describe('1. Bit-exact backward compatibility when hitCount is omitted, non-finite, or < 4', () => {
    it('produces 100% SHA-256 bit-identical WebAudio graph & PRNG state for omitted/0/1/2/3/3.9/3.9999/-5/NaN/±Inf/non-numeric hitCount', async () => {
      const baseline = captureIsolated((e) => e.playOverkillBlast(120), 0x529101);
      expect(baseline.snap.played).toBe(true);
      expect(baseline.snap.oscs.length).toBe(2);
      expect(baseline.snap.noises.length).toBe(1);
      const baselineSha = await sha256Json(baseline.snap);

      // Capture follow-up PRNG state after baseline call
      const baseChain = createUnlockedHarness({ seed: 0x529101 });
      expect(baseChain.engine.playOverkillBlast(120)).toBe(true);
      baseChain.ctx.advanceTime(0.15);
      const bOsc = baseChain.ctx.oscillators.length;
      const bBuf = baseChain.ctx.bufferSources.length;
      const bPan = baseChain.ctx.panners.length;
      const baseFollowPlayed = baseChain.engine.playFire('ridgebreaker');
      const baseFollowSha = await sha256Json(
        sliceVoiceSnapshot(baseChain.ctx, baseFollowPlayed, bOsc, bBuf, bPan),
      );
      baseChain.engine.dispose();

      const nonClusterInputs: ReadonlyArray<{ readonly label: string; readonly arg: number | undefined }> = [
        { label: 'undefined', arg: undefined },
        { label: '0', arg: 0 },
        { label: '1', arg: 1 },
        { label: '2', arg: 2 },
        { label: '3', arg: 3 },
        { label: '3.9', arg: 3.9 },
        { label: '3.9999', arg: 3.9999 },
        { label: '-5', arg: -5 },
        { label: 'NaN', arg: Number.NaN },
        { label: '+Infinity', arg: Number.POSITIVE_INFINITY },
        { label: '-Infinity', arg: Number.NEGATIVE_INFINITY },
        { label: '"5" as number', arg: '5' as unknown as number },
      ];

      for (const tc of nonClusterInputs) {
        const res = captureIsolated((e) => e.playOverkillBlast(120, tc.arg), 0x529101);
        expect(res.snap.played, tc.label).toBe(true);
        expect(res.snap.oscs.length, `${tc.label} osc count`).toBe(2);
        expect(res.snap.noises.length, `${tc.label} noise count`).toBe(1);
        expect(await sha256Json(res.snap), `${tc.label} SHA-256 parity`).toBe(baselineSha);

        const chain = createUnlockedHarness({ seed: 0x529101 });
        expect(chain.engine.playOverkillBlast(120, tc.arg), `${tc.label} chain`).toBe(true);
        chain.ctx.advanceTime(0.15);
        const oS = chain.ctx.oscillators.length;
        const nS = chain.ctx.bufferSources.length;
        const pS = chain.ctx.panners.length;
        const fPlayed = chain.engine.playFire('ridgebreaker');
        const fSha = await sha256Json(sliceVoiceSnapshot(chain.ctx, fPlayed, oS, nS, pS));
        expect(fSha, `${tc.label} follow-up PRNG parity`).toBe(baseFollowSha);
        chain.engine.dispose();
      }
    });

    it('preserves exact baseline parity across default, min (40), mid (90), and max (180) radius when hitCount <= 3', async () => {
      for (const radiusPx of [undefined, 40, 90, 180] as const) {
        const base = captureIsolated((e) => e.playOverkillBlast(radiusPx), 0x529102);
        const with3Hits = captureIsolated((e) => e.playOverkillBlast(radiusPx, 3), 0x529102);
        expect(with3Hits.snap.oscs.length).toBe(2);
        expect(with3Hits.snap.noises.length).toBe(1);
        expect(await sha256Json(with3Hits.snap)).toBe(await sha256Json(base.snap));
      }
    });
  });

  describe('2. Large-cluster (hitCount >= 4) filtered triangle shrapnel resonance, escalation, plateau, & PRNG parity', () => {
    it('appends exact +1 staggered (+14ms) bandpass-filtered triangle resonance while keeping baseline tones[0..1] & noise[0] bit-identical', async () => {
      const base = captureIsolated((e) => e.playOverkillBlast(120, 0), 0x529201);
      const cluster = captureIsolated((e) => e.playOverkillBlast(120, 4), 0x529201);

      expect(cluster.snap.played).toBe(true);
      expect(cluster.snap.oscs.length).toBe(3);
      expect(cluster.snap.noises.length).toBe(1);

      // Baseline tones (0..1) and noise (0) remain 100% SHA-256 bit-identical
      expect(await sha256Json(cluster.snap.oscs.slice(0, 2))).toBe(
        await sha256Json(base.snap.oscs),
      );
      expect(await sha256Json(cluster.snap.noises)).toBe(await sha256Json(base.snap.noises));

      // Extract exact pitch factor from tone 1 (sawtooth 860Hz * pitch)
      const pitch = base.snap.oscs[1]!.freqOps[0]!.value / 860;
      expect(pitch).toBeGreaterThanOrEqual(0.95);
      expect(pitch).toBeLessThanOrEqual(1.05);

      const resOsc = cluster.snap.oscs[2]!;
      expect(resOsc.type).toBe('triangle');
      expect(resOsc.startedAt).toBeCloseTo(1.0 + 0.014, 6);
      expect(resOsc.freqOps.length).toBe(2);
      // Descending steel-shatter harmonic sweep: 620 -> 280 Hz * pitch at hitCount=4 (clusterNorm=0)
      expect(resOsc.freqOps[0]!.value).toBeCloseTo(620 * pitch, 6);
      expect(resOsc.freqOps[1]!.value).toBeCloseTo(280 * pitch, 6);
      expect(resOsc.freqOps[1]!.value).toBeLessThan(resOsc.freqOps[0]!.value);

      // Bandpass filter Q = 3.2 sweeping 980 -> 440 Hz * pitch (strictly < 2800 Hz)
      expect(resOsc.filter).not.toBeNull();
      expect(resOsc.filter!.type).toBe('bandpass');
      expect(resOsc.filter!.qOps[0]!.value).toBeCloseTo(3.2, 6);
      expect(resOsc.filter!.freqOps[0]!.value).toBeCloseTo(980 * pitch, 6);
      expect(resOsc.filter!.freqOps[1]!.value).toBeCloseTo(440 * pitch, 6);
      expect(resOsc.filter!.freqOps[0]!.value).toBeLessThan(2800);
      expect(resOsc.filter!.freqOps[1]!.value).toBeLessThan(2800);

      // Clean ADR envelope with 2ms attack, 5ms tail fade-to-zero, bounded gain
      const gOps = resOsc.gainOps!;
      expect(gOps.length).toBe(4);
      expect(gOps[0]!.op).toBe('set');
      expect(gOps[0]!.value).toBe(0);
      expect(gOps[0]!.time).toBeCloseTo(1.014, 6);
      expect(gOps[1]!.op).toBe('lin');
      expect(gOps[1]!.time - gOps[0]!.time).toBeCloseTo(0.002, 6);
      expect(gOps[2]!.op).toBe('exp');
      expect(gOps[3]!.op).toBe('lin');
      expect(gOps[3]!.value).toBe(0);
      expect(gOps[3]!.time - gOps[2]!.time).toBeCloseTo(0.005, 5);

      for (const osc of cluster.snap.oscs) {
        const pk = getPeakGainFromOps(osc.gainOps);
        expect(Number.isFinite(pk)).toBe(true);
        expect(pk).toBeGreaterThan(0);
        expect(pk).toBeLessThan(0.25);
      }
    });

    it('escalates strictly across hitCount 4 < 5 < 6 < 7, truncates fractional hits (4.9 === 4), and clamps plateau (7 === 10 === Number.MAX_VALUE)', async () => {
      const tiers = [4, 5, 6, 7] as const;
      const radiusPx = 120;
      const intensity = (radiusPx - 40) / 140;
      const gainScale = 0.72 + intensity * 0.42;
      const durScale = 0.85 + intensity * 0.35;

      const snaps = tiers.map(
        (hits) => captureIsolated((e) => e.playOverkillBlast(radiusPx, hits), 0x529202).snap,
      );
      const pitch = snaps[0]!.oscs[1]!.freqOps[0]!.value / 860;

      let prevStartHz = 0;
      let prevEndHz = 0;
      let prevFltStartHz = 0;
      let prevFltEndHz = 0;
      let prevDur = 0;
      let prevPeakGain = 0;

      for (let i = 0; i < tiers.length; i += 1) {
        const hits = tiers[i]!;
        const clusterNorm = (hits - 4) / 3;
        const snap = snaps[i]!;
        expect(snap.oscs.length).toBe(3);
        expect(snap.noises.length).toBe(1);

        const osc2 = snap.oscs[2]!;
        const startHz = osc2.freqOps[0]!.value;
        const endHz = osc2.freqOps[1]!.value;
        const fltStartHz = osc2.filter!.freqOps[0]!.value;
        const fltEndHz = osc2.filter!.freqOps[1]!.value;
        const dur = getDurationFromOps(osc2.gainOps);
        const peakGain = getPeakGainFromOps(osc2.gainOps);

        expect(startHz).toBeCloseTo((620 + clusterNorm * 140) * pitch, 6);
        expect(endHz).toBeCloseTo((280 + clusterNorm * 60) * pitch, 6);
        expect(fltStartHz).toBeCloseTo((980 + clusterNorm * 240) * pitch, 6);
        expect(fltEndHz).toBeCloseTo((440 + clusterNorm * 110) * pitch, 6);
        expect(dur).toBeCloseTo((0.098 + clusterNorm * 0.022) * durScale, 6);
        expect(peakGain).toBeCloseTo((0.068 + clusterNorm * 0.032) * gainScale, 6);
        expect(fltStartHz).toBeLessThan(2800);
        expect(fltEndHz).toBeLessThan(2800);
        // [Audit R60 #1 P1] Voice-pool duration invariance: Tone 2 end (0.014 + dur) <= Tone 0 end (0.145 * durScale)
        expect(0.014 + dur, `hitCount=${hits} Tone 2 ends strictly before Tone 0`).toBeLessThanOrEqual(
          0.145 * durScale,
        );

        expect(startHz).toBeGreaterThan(prevStartHz);
        expect(endHz).toBeGreaterThan(prevEndHz);
        expect(fltStartHz).toBeGreaterThan(prevFltStartHz);
        expect(fltEndHz).toBeGreaterThan(prevFltEndHz);
        expect(dur).toBeGreaterThan(prevDur);
        expect(peakGain).toBeGreaterThan(prevPeakGain);

        prevStartHz = startHz;
        prevEndHz = endHz;
        prevFltStartHz = fltStartHz;
        prevFltEndHz = fltEndHz;
        prevDur = dur;
        prevPeakGain = peakGain;
      }

      // Fractional counts truncate cleanly to integer cluster tier
      expect(
        await sha256Json(captureIsolated((e) => e.playOverkillBlast(radiusPx, 4.9), 0x529202).snap),
      ).toBe(await sha256Json(snaps[0]!));
      expect(
        await sha256Json(captureIsolated((e) => e.playOverkillBlast(radiusPx, 5.7), 0x529202).snap),
      ).toBe(await sha256Json(snaps[1]!));
      expect(
        await sha256Json(captureIsolated((e) => e.playOverkillBlast(radiusPx, 6.99), 0x529202).snap),
      ).toBe(await sha256Json(snaps[2]!));

      // [Audit R60 #1 P1] Voice-pool duration invariance across ALL radiusPx in [40, 180] and hitCount in [4..10]:
      // Tone 2 stop time NEVER exceeds baseline Tone 0 stop time (expiresAtSec invariant to cluster hitCount).
      for (const r of [40, 90, 140, 180] as const) {
        const baseDur = captureIsolated((e) => e.playOverkillBlast(r, 0), 0x529299).snap;
        const baseMaxStop = Math.max(
          ...baseDur.oscs.map((o) => o.stoppedAt ?? 0),
          ...baseDur.noises.map((n) => n.stoppedAt ?? 0),
        );
        for (const h of [4, 5, 6, 7, 10] as const) {
          const clSnap = captureIsolated((e) => e.playOverkillBlast(r, h), 0x529299).snap;
          const clMaxStop = Math.max(
            ...clSnap.oscs.map((o) => o.stoppedAt ?? 0),
            ...clSnap.noises.map((n) => n.stoppedAt ?? 0),
          );
          expect(
            clMaxStop,
            `R60-1 r=${r} h=${h}: cluster voice stop <= baseline stop`,
          ).toBeLessThanOrEqual(baseMaxStop + 1e-9);
        }
      }

      // Plateau clamp: 7 === 8 === 10 === 99 === 1e308 === Number.MAX_VALUE
      const tierMaxSha = await sha256Json(snaps[3]!);
      for (const highHits of [8, 10, 99, 1e308, Number.MAX_VALUE]) {
        const highSnap = captureIsolated((e) => e.playOverkillBlast(radiusPx, highHits), 0x529202).snap;
        expect(highSnap.oscs.length, `hits=${highHits}`).toBe(3);
        expect(await sha256Json(highSnap), `plateau hits=${highHits}`).toBe(tierMaxSha);
      }
    });

    it('consumes ZERO extra PRNG steps vs baseline and leaks ZERO stale scratch into subsequent voices', async () => {
      const runSeq = async (firstHits: number) => {
        const h = createUnlockedHarness({ seed: 0x529203 });
        expect(h.engine.playOverkillBlast(140, firstHits)).toBe(true);
        h.ctx.advanceTime(0.15);

        const o1 = h.ctx.oscillators.length;
        const b1 = h.ctx.bufferSources.length;
        const p1 = h.ctx.panners.length;
        const pFollowBlast = h.engine.playOverkillBlast(140);
        const followBlastSnap = sliceVoiceSnapshot(h.ctx, pFollowBlast, o1, b1, p1);

        h.ctx.advanceTime(0.15);
        const o2 = h.ctx.oscillators.length;
        const b2 = h.ctx.bufferSources.length;
        const p2 = h.ctx.panners.length;
        const pFollowQuench = h.engine.playQuenchCone(38);
        const followQuenchSnap = sliceVoiceSnapshot(h.ctx, pFollowQuench, o2, b2, p2);

        h.engine.dispose();
        return {
          followBlastSha: await sha256Json(followBlastSnap),
          followBlastOscCount: followBlastSnap.oscs.length,
          followQuenchSha: await sha256Json(followQuenchSnap),
          followQuenchSlot2HasFilter: followQuenchSnap.oscs[2]!.filter !== null,
        };
      };

      const baseSeq = await runSeq(0);
      expect(baseSeq.followBlastOscCount).toBe(2);
      expect(baseSeq.followQuenchSlot2HasFilter).toBe(false);

      for (const hits of [4, 5, 6, 7, 20]) {
        const clSeq = await runSeq(hits);
        expect(clSeq.followBlastOscCount, `hits=${hits} follow blast oscs`).toBe(2);
        expect(clSeq.followBlastSha, `hits=${hits} follow blast SHA-256`).toBe(baseSeq.followBlastSha);
        expect(clSeq.followQuenchSlot2HasFilter, `hits=${hits} no slot2 filter bleed`).toBe(false);
        expect(clSeq.followQuenchSha, `hits=${hits} follow quench PRNG SHA-256`).toBe(
          baseSeq.followQuenchSha,
        );
      }
    });
  });

  describe('3. Offline PCM peak (< 0.95), 0 NaN, & 8000 Hz Nyquist safety', () => {
    it('renders bounded offline PCM (< 0.95 peak, 0 NaN) at max radius 180 + hitCount 7 with distinct harmonic lift over baseline', () => {
      const base = createUnlockedHarness({ seed: 0x529301 });
      expect(base.engine.playOverkillBlast(180, 0)).toBe(true);
      const basePcm = renderVoiceOffline(base.ctx, 1.0);
      base.engine.dispose();
      expect(basePcm.hasNonFinite).toBe(false);
      expect(basePcm.peakAbs).toBeGreaterThan(0.08);
      expect(basePcm.peakAbs).toBeLessThan(0.95);

      for (const hits of [4, 7, 25]) {
        const cl = createUnlockedHarness({ seed: 0x529301 });
        expect(cl.engine.playOverkillBlast(180, hits)).toBe(true);
        const clPcm = renderVoiceOffline(cl.ctx, 1.0);
        cl.engine.dispose();
        expect(clPcm.hasNonFinite, `hits=${hits} 0 NaN`).toBe(false);
        expect(clPcm.peakAbs, `hits=${hits} peak < 0.95`).toBeLessThan(0.95);
        expect(clPcm.shrapnelBandPower, `hits=${hits} harmonic lift`).toBeGreaterThan(
          basePcm.shrapnelBandPower,
        );
      }
    });

    it('stays strictly below 4000 Hz Nyquist at 8000 Hz sampleRate (resonance filter < 2800 Hz) with clean offline PCM', () => {
      for (const radiusPx of [40, 90, 180] as const) {
        const h = createUnlockedHarness({ seed: 0x529302, sampleRate: 8000 });
        expect(h.engine.playOverkillBlast(radiusPx, 7)).toBe(true);
        expect(h.ctx.oscillators.length).toBe(3);
        expect(h.ctx.bufferSources.length).toBe(1);

        // Every oscillator and filter scheduled frequency strictly < 4000 Hz Nyquist
        for (const osc of h.ctx.oscillators) {
          for (const op of osc.frequency.ops) {
            expect(Number.isFinite(op.value)).toBe(true);
            expect(op.value).toBeGreaterThanOrEqual(20);
            expect(op.value).toBeLessThan(4000);
          }
        }
        for (const flt of h.ctx.filters) {
          for (const op of flt.frequency.ops) {
            expect(Number.isFinite(op.value)).toBe(true);
            expect(op.value).toBeGreaterThanOrEqual(20);
            expect(op.value).toBeLessThan(4000);
          }
        }

        // Resonance layer filter specifically strictly < 2800 Hz
        const resFlt = getConnectedFilter(h.ctx.oscillators[2]!);
        expect(resFlt).not.toBeNull();
        for (const op of resFlt!.frequency.ops) {
          expect(op.value).toBeLessThan(2800);
        }

        const pcm = renderVoiceOffline(h.ctx, 1.0);
        expect(pcm.hasNonFinite, `8kHz radius=${radiusPx} 0 NaN`).toBe(false);
        expect(pcm.peakAbs, `8kHz radius=${radiusPx} peak < 0.95`).toBeLessThan(0.95);
        h.engine.dispose();
      }
    });
  });

  describe('4. Throttle-first, fail-closed guards, spatial pan, voice cap, & dispose() zero leaks', () => {
    it('enforces throttle-first (OVERKILL_BLAST_THROTTLE_MS = 65ms): 0 nodes & 0 PRNG advance while throttled, resumes cleanly at >= 65ms', async () => {
      expect(OVERKILL_BLAST_THROTTLE_MS).toBe(65);

      const spammed = createUnlockedHarness({ seed: 0x529401 });
      const clean = createUnlockedHarness({ seed: 0x529401 });

      expect(spammed.engine.playOverkillBlast(140, 5)).toBe(true);
      expect(clean.engine.playOverkillBlast(140, 5)).toBe(true);

      const nodesAfterFirst = spammed.ctx.allVoiceNodes.length;
      const throttledBefore = spammed.engine.getTelemetry().throttledCount;

      for (const dtSec of [0, 0.02, 0.04]) {
        spammed.ctx.advanceTime(dtSec);
        expect(spammed.engine.playOverkillBlast(180, 7)).toBe(false);
      }
      expect(spammed.ctx.allVoiceNodes.length).toBe(nodesAfterFirst);
      expect(spammed.engine.getTelemetry().throttledCount).toBe(throttledBefore + 3);

      const resumeTime = 1.0 + OVERKILL_BLAST_THROTTLE_MS / 1000 + 0.005;
      spammed.ctx.currentTime = resumeTime;
      clean.ctx.currentTime = resumeTime;

      const oS = spammed.ctx.oscillators.length;
      const bS = spammed.ctx.bufferSources.length;
      const pS = spammed.ctx.panners.length;
      const oC = clean.ctx.oscillators.length;
      const bC = clean.ctx.bufferSources.length;
      const pC = clean.ctx.panners.length;

      expect(spammed.engine.playOverkillBlast(160, 6)).toBe(true);
      expect(clean.engine.playOverkillBlast(160, 6)).toBe(true);

      const snapS = sliceVoiceSnapshot(spammed.ctx, true, oS, bS, pS);
      const snapC = sliceVoiceSnapshot(clean.ctx, true, oC, bC, pC);
      expect(snapS.oscs.length).toBe(3);
      expect(await sha256Json(snapS)).toBe(await sha256Json(snapC));

      spammed.engine.dispose();
      clean.engine.dispose();
    });

    it('fails closed with 0 nodes when locked, muted, masterVolume=0, suspended, or disposed, and dispose() disconnects 100% of nodes idempotently', () => {
      const ctx = new MockAudioContext(44100);
      const engine = new ProceduralSoundEngine({ contextFactory: () => ctx, seed: 0x529402 });

      // 1. Pre-unlock (locked)
      expect(engine.playOverkillBlast(140, 6)).toBe(false);
      expect(ctx.allVoiceNodes.length).toBe(0);

      // 2. Muted
      engine.unlock();
      ctx.markGraphInitialized();
      engine.setMuted(true);
      expect(engine.playOverkillBlast(140, 6)).toBe(false);
      expect(ctx.allVoiceNodes.length).toBe(0);

      // 3. masterVolume === 0
      engine.setMuted(false);
      engine.setMasterVolume(0);
      expect(engine.playOverkillBlast(140, 7)).toBe(false);
      expect(ctx.allVoiceNodes.length).toBe(0);

      // 4. Suspended AudioContext
      engine.setMasterVolume(1);
      ctx.state = 'suspended';
      expect(engine.playOverkillBlast(140, 5)).toBe(false);
      expect(ctx.allVoiceNodes.length).toBe(0);

      // 5. Running + spatial pan right
      ctx.state = 'running';
      engine.setNextVoicePanFromX(430);
      expect(engine.playOverkillBlast(150, 5)).toBe(true);
      expect(ctx.oscillators.length).toBe(3);
      expect(ctx.bufferSources.length).toBe(1);
      expect(ctx.panners.length).toBe(1);
      expect(ctx.panners[0]!.pan.value).toBeCloseTo(computeSpatialPan(430), 6);
      expect(ctx.panners[0]!.pan.value).toBeGreaterThan(0);
      expect(engine.getTelemetry().activeVoices).toBe(1);

      // 6. dispose() stops & disconnects 100% of nodes idempotently
      engine.dispose();
      expect(engine.getTelemetry().activeVoices).toBe(0);
      for (const node of ctx.allVoiceNodes) {
        expect(node.disconnectCount).toBeGreaterThanOrEqual(1);
      }
      const afterDispose = ctx.allVoiceNodes.length;
      expect(engine.playOverkillBlast(150, 7)).toBe(false);
      expect(ctx.allVoiceNodes.length).toBe(afterDispose);
      expect(() => engine.dispose()).not.toThrow();
      expect(engine.playOverkillBlast(150, 4)).toBe(false);
      expect(ctx.allVoiceNodes.length).toBe(afterDispose);
    });

    it('keeps activeVoices within MAX_VOICES under sustained cluster blast storm and releases cleanly', () => {
      const h = createUnlockedHarness({ seed: 0x529403 });
      for (let i = 0; i < 40; i += 1) {
        h.ctx.advanceTime(0.07);
        expect(h.engine.playOverkillBlast(90 + (i % 5) * 20, 4 + (i % 4))).toBe(true);
        expect(h.engine.getTelemetry().activeVoices).toBeLessThanOrEqual(MAX_VOICES);
      }
      h.ctx.triggerAllEnded();
      expect(h.engine.getTelemetry().activeVoices).toBe(0);
      h.engine.dispose();
    });
  });

  describe('5. Same-batch consumeSimEvents() coalescing & zero stale ovrHits slot leaks', () => {
    it('routes single cluster (>=4) and small (<=3) overkill_blast events with exact SHA-256 parity vs direct calls', async () => {
      // Cluster event (hitCount=5, left pan x=110)
      {
        const h = createUnlockedHarness({ seed: 0x529501 });
        h.engine.consumeSimEvents([makeOverkillEvent({ x: 110, radiusPx: 135, hitCount: 5 })]);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        expect(snap.oscs.length).toBe(3);
        expect(snap.noises.length).toBe(1);
        expect(snap.pans.length).toBe(1);
        expect(snap.pans[0]!).toBeCloseTo(computeSpatialPan(110), 6);

        const direct = captureIsolated((e) => {
          e.setNextVoicePanFromX(110);
          return e.playOverkillBlast(135, 5);
        }, 0x529501);
        expect(await sha256Json(snap)).toBe(await sha256Json(direct.snap));
        h.engine.dispose();
      }

      // Small/below-threshold event (hitCount=3, right pan x=430) -> 2-osc baseline
      {
        const h = createUnlockedHarness({ seed: 0x529501 });
        h.engine.consumeSimEvents([makeOverkillEvent({ x: 430, radiusPx: 135, hitCount: 3 })]);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        expect(snap.oscs.length).toBe(2);
        expect(snap.noises.length).toBe(1);
        expect(snap.pans.length).toBe(1);
        expect(snap.pans[0]!).toBeCloseTo(computeSpatialPan(430), 6);

        const direct = captureIsolated((e) => {
          e.setNextVoicePanFromX(430);
          return e.playOverkillBlast(135, 3);
        }, 0x529501);
        expect(await sha256Json(snap)).toBe(await sha256Json(direct.snap));
        h.engine.dispose();
      }
    });

    it('coalesces by highest truncated hitCount even when an earlier event has larger radiusPx (0 throttled)', async () => {
      // Higher hitCount (6, radius 75) beats lower hitCount (3, radius 170)
      {
        const h = createUnlockedHarness({ seed: 0x529502 });
        h.engine.consumeSimEvents([
          makeOverkillEvent({ x: 110, radiusPx: 170, hitCount: 3 }),
          makeOverkillEvent({ x: 420, radiusPx: 75, hitCount: 6 }),
        ]);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        expect(snap.oscs.length).toBe(3);
        expect(h.engine.getTelemetry().throttledCount).toBe(0);
        const direct = captureIsolated((e) => {
          e.setNextVoicePanFromX(420);
          return e.playOverkillBlast(75, 6);
        }, 0x529502);
        expect(await sha256Json(snap)).toBe(await sha256Json(direct.snap));
        h.engine.dispose();
      }

      // Highest hitCount first stays winner when lower hitCount follows
      {
        const h = createUnlockedHarness({ seed: 0x529503 });
        h.engine.consumeSimEvents([
          makeOverkillEvent({ x: 110, radiusPx: 80, hitCount: 6 }),
          makeOverkillEvent({ x: 420, radiusPx: 170, hitCount: 4 }),
        ]);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        expect(snap.oscs.length).toBe(3);
        const direct = captureIsolated((e) => {
          e.setNextVoicePanFromX(110);
          return e.playOverkillBlast(80, 6);
        }, 0x529503);
        expect(await sha256Json(snap)).toBe(await sha256Json(direct.snap));
        h.engine.dispose();
      }
    });

    it('truncates fractional hitCount (4.9 vs 4.1; 3.9 vs 3.1; 0.9 vs NaN), breaks ties by largest valid clamped radiusPx, and prefers valid radiusPx over NaN/<=0', async () => {
      // [Audit R60 #5 P2] Bidirectional order-independence across fractional ties, badRadius, and R51-1 cases
      const bidirCases: ReadonlyArray<
        readonly [string, number, OverkillBlastEvent, OverkillBlastEvent, number, number, number, number]
      > = [
        [
          '4.9 vs 4.1 -> 155@420',
          0x529504,
          makeOverkillEvent({ x: 110, radiusPx: 70, hitCount: 4.9 }),
          makeOverkillEvent({ x: 420, radiusPx: 155, hitCount: 4.1 }),
          3,
          420,
          155,
          4,
        ],
        [
          '3.9 vs 3.1 -> 155@420',
          0x529514,
          makeOverkillEvent({ x: 110, radiusPx: 70, hitCount: 3.9 }),
          makeOverkillEvent({ x: 420, radiusPx: 155, hitCount: 3.1 }),
          2,
          420,
          155,
          3,
        ],
        [
          '0.9 vs NaN -> 145@420',
          0x529505,
          makeOverkillEvent({ x: 110, radiusPx: 65, hitCount: 0.9 }),
          makeOverkillEvent({ x: 420, radiusPx: 145, hitCount: Number.NaN }),
          2,
          420,
          145,
          0,
        ],
        [
          'R51-1 [180/h=1] vs [40/h=3]',
          0x529515,
          makeOverkillEvent({ x: 110, radiusPx: 180, hitCount: 1 }),
          makeOverkillEvent({ x: 420, radiusPx: 40, hitCount: 3 }),
          2,
          110,
          180,
          0,
        ],
        [
          'R51-1 [180/h=2] vs [NaN/h=3]',
          0x529516,
          makeOverkillEvent({ x: 110, radiusPx: 180, hitCount: 2 }),
          makeOverkillEvent({ x: 420, radiusPx: Number.NaN, hitCount: 3 }),
          2,
          110,
          180,
          0,
        ],
        [
          'R51-1 [180/h=7] vs [40/h=9]',
          0x529517,
          makeOverkillEvent({ x: 110, radiusPx: 180, hitCount: 7 }),
          makeOverkillEvent({ x: 420, radiusPx: 40, hitCount: 9 }),
          3,
          110,
          180,
          7,
        ],
        [
          'R51-1 [180/h=7] vs [NaN/h=11]',
          0x529518,
          makeOverkillEvent({ x: 110, radiusPx: 180, hitCount: 7 }),
          makeOverkillEvent({ x: 420, radiusPx: Number.NaN, hitCount: 11 }),
          3,
          110,
          180,
          7,
        ],
      ];
      for (const [label, seed, evA, evB, oscCount, winX, winR, winH] of bidirCases) {
        const direct = captureIsolated((e) => {
          e.setNextVoicePanFromX(winX);
          return e.playOverkillBlast(winR, winH);
        }, seed);
        const expectedSha = await sha256Json(direct.snap);
        for (const [ord, batch] of [
          ['AB', [evA, evB]],
          ['BA', [evB, evA]],
        ] as const) {
          const h = createUnlockedHarness({ seed });
          h.engine.consumeSimEvents(batch);
          const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
          expect(snap.oscs.length, `${label} (${ord})`).toBe(oscCount);
          expect(await sha256Json(snap), `${label} (${ord})`).toBe(expectedSha);
          h.engine.dispose();
        }
      }

      // Equal hitCount=5: non-finite (-1) and non-positive (0) radiusPx both lose to valid positive radiusPx=40 in BOTH orders
      for (const badRadius of [Number.NaN, Number.POSITIVE_INFINITY, 0, -25] as const) {
        const direct = captureIsolated((e) => {
          e.setNextVoicePanFromX(420);
          return e.playOverkillBlast(40, 5);
        }, 0x529506);
        const expectedSha = await sha256Json(direct.snap);
        for (const [ord, batch] of [
          [
            'bad-first',
            [
              makeOverkillEvent({ x: 110, radiusPx: badRadius, hitCount: 5 }),
              makeOverkillEvent({ x: 420, radiusPx: 40, hitCount: 5 }),
            ],
          ],
          [
            'good-first',
            [
              makeOverkillEvent({ x: 420, radiusPx: 40, hitCount: 5 }),
              makeOverkillEvent({ x: 110, radiusPx: badRadius, hitCount: 5 }),
            ],
          ],
        ] as const) {
          const h = createUnlockedHarness({ seed: 0x529506 });
          h.engine.consumeSimEvents(batch);
          const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
          expect(snap.oscs.length).toBe(3);
          expect(await sha256Json(snap), `badRadius=${String(badRadius)} (${ord})`).toBe(expectedSha);
          h.engine.dispose();
        }
      }

      {
        // [Audit R57 cross-ref] Finite <= 0 radiusPx (rank 0) strictly beats non-finite NaN/±Inf (rank -1) in BOTH orders!
        for (const nonFin of [Number.NaN, Number.POSITIVE_INFINITY] as const) {
          for (const nonPos of [0, -10] as const) {
            const directFin = captureIsolated((e) => {
              e.setNextVoicePanFromX(420);
              return e.playOverkillBlast(nonPos, 5);
            }, 0x529519);
            const expectedSha = await sha256Json(directFin.snap);
            for (const batch of [
              [
                makeOverkillEvent({ x: 110, radiusPx: nonFin, hitCount: 5 }),
                makeOverkillEvent({ x: 420, radiusPx: nonPos, hitCount: 5 }),
              ],
              [
                makeOverkillEvent({ x: 420, radiusPx: nonPos, hitCount: 5 }),
                makeOverkillEvent({ x: 110, radiusPx: nonFin, hitCount: 5 }),
              ],
            ]) {
              const hFin = createUnlockedHarness({ seed: 0x529519 });
              hFin.engine.consumeSimEvents(batch);
              const snapFin = sliceVoiceSnapshot(hFin.ctx, true, 0, 0, 0);
              expect(
                await sha256Json(snapFin),
                `R57 overkill_blast [${String(nonFin)}, ${nonPos}] finite <=0 beats non-finite in both orders`,
              ).toBe(expectedSha);
              hFin.engine.dispose();
            }
          }
        }
      }
    });

    it('preserves exact spatial pan parity (x=NaN on winning event keeps prior valid x; radiusPx=NaN first promotes winning x; tie adopts finite x)', async () => {
      // 1. Winning event has x=NaN -> MUST preserve prior valid x=60
      {
        const h = createUnlockedHarness({ seed: 0x529507 });
        h.engine.consumeSimEvents([
          makeOverkillEvent({ x: 60, radiusPx: 80, hitCount: 2 }),
          makeOverkillEvent({ x: Number.NaN, radiusPx: 140, hitCount: 6 }),
        ]);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        expect(snap.oscs.length).toBe(3);
        expect(snap.pans.length).toBe(1);
        expect(snap.pans[0]!).toBeCloseTo(computeSpatialPan(60), 6);
        const direct = captureIsolated((e) => {
          e.setNextVoicePanFromX(60);
          return e.playOverkillBlast(140, 6);
        }, 0x529507);
        expect(await sha256Json(snap)).toBe(await sha256Json(direct.snap));
        h.engine.dispose();
      }

      // 2. First event has radiusPx=NaN (x=50), second has radiusPx=140, hitCount=6 (x=490) -> promotes x=490
      {
        const h = createUnlockedHarness({ seed: 0x529508 });
        h.engine.consumeSimEvents([
          makeOverkillEvent({ x: 50, radiusPx: Number.NaN, hitCount: 2 }),
          makeOverkillEvent({ x: 490, radiusPx: 140, hitCount: 6 }),
        ]);
        expect(h.ctx.oscillators.length).toBe(3);
        expect(h.ctx.panners.length).toBe(1);
        expect(h.ctx.panners[0]!.pan.value).toBeCloseTo(0.65, 5);
        h.engine.dispose();
      }

      // 3. Equal tie with x=NaN first, finite x=160 second -> adopts finite x=160
      {
        const h = createUnlockedHarness({ seed: 0x529509 });
        h.engine.consumeSimEvents([
          makeOverkillEvent({ x: Number.NaN, radiusPx: 120, hitCount: 5 }),
          makeOverkillEvent({ x: 160, radiusPx: 120, hitCount: 5 }),
        ]);
        expect(h.ctx.oscillators.length).toBe(3);
        expect(h.ctx.panners.length).toBe(1);
        expect(h.ctx.panners[0]!.pan.value).toBeCloseTo(computeSpatialPan(160), 6);
        h.engine.dispose();
      }

      // 4. Single x=NaN centers pan (0 panners, no throw) while preserving 3-osc resonance
      {
        const h = createUnlockedHarness({ seed: 0x529510 });
        expect(() =>
          h.engine.consumeSimEvents([makeOverkillEvent({ x: Number.NaN, radiusPx: 120, hitCount: 6 })]),
        ).not.toThrow();
        expect(h.ctx.oscillators.length).toBe(3);
        expect(h.ctx.panners.length).toBe(0);
        h.engine.dispose();
      }
    });

    it('guarantees ZERO stale ovrHits leak after throttled, muted, locked, voice-cap-full, or stubbed-spy consumeSimEvents batches', async () => {
      const expectedBaseline = captureIsolated((e) => e.playOverkillBlast(120), 0x529590);
      const expectedBaselineSha = await sha256Json(expectedBaseline.snap);

      // (i) Throttled consumeSimEvents batch
      {
        const h = createUnlockedHarness({ seed: 0x529511 });
        expect(h.engine.playOverkillBlast(120)).toBe(true);
        h.engine.consumeSimEvents([makeOverkillEvent({ radiusPx: 150, hitCount: 7 })]);
        h.ctx.advanceTime(0.1);
        const oBefore = h.ctx.oscillators.length;
        expect(h.engine.playOverkillBlast(120)).toBe(true);
        expect(h.ctx.oscillators.length - oBefore, 'throttled batch leaks 0 ovrHits').toBe(2);
        h.engine.dispose();
      }

      // (ii) Muted consumeSimEvents batch
      {
        const h = createUnlockedHarness({ seed: 0x529590 });
        h.engine.setMuted(true);
        h.engine.consumeSimEvents([makeOverkillEvent({ radiusPx: 150, hitCount: 7 })]);
        h.engine.setMuted(false);
        const oBefore = h.ctx.oscillators.length;
        const bBefore = h.ctx.bufferSources.length;
        const pBefore = h.ctx.panners.length;
        expect(h.engine.playOverkillBlast(120)).toBe(true);
        const snap = sliceVoiceSnapshot(h.ctx, true, oBefore, bBefore, pBefore);
        expect(snap.oscs.length, 'muted batch leaks 0 ovrHits').toBe(2);
        expect(await sha256Json(snap)).toBe(expectedBaselineSha);
        h.engine.dispose();
      }

      // (iii) Locked (pre-unlock) consumeSimEvents batch
      {
        const ctx = new MockAudioContext(44100);
        const engine = new ProceduralSoundEngine({ contextFactory: () => ctx, seed: 0x529590 });
        engine.consumeSimEvents([makeOverkillEvent({ radiusPx: 150, hitCount: 7 })]);
        engine.unlock();
        ctx.markGraphInitialized();
        expect(engine.playOverkillBlast(120)).toBe(true);
        const snap = sliceVoiceSnapshot(ctx, true, 0, 0, 0);
        expect(snap.oscs.length, 'locked batch leaks 0 ovrHits').toBe(2);
        expect(await sha256Json(snap)).toBe(expectedBaselineSha);
        engine.dispose();
      }

      // (iv) Stubbed spy vi.spyOn(engine, 'playOverkillBlast').mockReturnValue(true)
      {
        const h = createUnlockedHarness({ seed: 0x529590 });
        const spy = vi.spyOn(h.engine, 'playOverkillBlast').mockReturnValue(true);
        h.engine.consumeSimEvents([makeOverkillEvent({ radiusPx: 150, hitCount: 7 })]);
        expect(spy).toHaveBeenCalledTimes(1);
        expect(spy).toHaveBeenCalledWith(150);
        spy.mockRestore();
        expect(h.engine.playOverkillBlast(120)).toBe(true);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        expect(snap.oscs.length, 'stubbed-spy batch leaks 0 ovrHits').toBe(2);
        expect(await sha256Json(snap)).toBe(expectedBaselineSha);
        h.engine.dispose();
      }

      // (v) Voice-cap-full rejection (maxVoices=1 occupied by P3 playOverheat)
      {
        const h = createUnlockedHarness({ maxVoices: 1, seed: 0x529515 });
        expect(h.engine.playOverheat(true)).toBe(true);
        h.engine.consumeSimEvents([makeOverkillEvent({ radiusPx: 150, hitCount: 7 })]);
        h.ctx.triggerAllEnded();
        h.ctx.advanceTime(0.2);
        const oBefore = h.ctx.oscillators.length;
        expect(h.engine.playOverkillBlast(120)).toBe(true);
        expect(h.ctx.oscillators.length - oBefore, 'voice-cap-full batch leaks 0 ovrHits').toBe(2);
        h.engine.dispose();
      }

      // (vi) [Audit R60 #5 P2] Throwing spy inside consumeSimEvents clears ovrHits in finally
      {
        const h = createUnlockedHarness({ seed: 0x529590 });
        const spy = vi.spyOn(h.engine, 'playOverkillBlast').mockImplementation(() => {
          throw new Error('simulated spy failure');
        });
        expect(() =>
          h.engine.consumeSimEvents([makeOverkillEvent({ radiusPx: 150, hitCount: 7 })]),
        ).toThrow('simulated spy failure');
        spy.mockRestore();
        expect((h.engine as unknown as { ovrHits: number }).ovrHits).toBe(0);
        expect(h.engine.playOverkillBlast(120)).toBe(true);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        expect(snap.oscs.length).toBe(2);
        expect(await sha256Json(snap)).toBe(expectedBaselineSha);
        h.engine.dispose();
      }

      // (vii) resetRun() & dispose() clear pre-seeded ovrHits
      {
        const h = createUnlockedHarness({ seed: 0x529590 });
        const internal = h.engine as unknown as { ovrHits: number };
        internal.ovrHits = 7;
        h.engine.resetRun();
        expect(internal.ovrHits).toBe(0);
        expect(h.engine.playOverkillBlast(120)).toBe(true);
        expect(await sha256Json(sliceVoiceSnapshot(h.ctx, true, 0, 0, 0))).toBe(expectedBaselineSha);
        internal.ovrHits = 6;
        h.engine.dispose();
        expect(internal.ovrHits).toBe(0);
      }

      // (viii) Direct 2-arg override (hitCount=0) overrides & clears pre-seeded ovrHits
      {
        const h = createUnlockedHarness({ seed: 0x529590 });
        const internal = h.engine as unknown as { ovrHits: number };
        internal.ovrHits = 7;
        expect(h.engine.playOverkillBlast(120, 0)).toBe(true);
        expect(internal.ovrHits).toBe(0);
        expect(await sha256Json(sliceVoiceSnapshot(h.ctx, true, 0, 0, 0))).toBe(expectedBaselineSha);
        h.engine.dispose();
      }

      // (ix) Direct muted / throttled / locked playOverkillBlast clears pre-seeded ovrHits before early return
      {
        const h = createUnlockedHarness({ seed: 0x529591 });
        const internal = h.engine as unknown as { ovrHits: number };
        h.engine.setMuted(true);
        internal.ovrHits = 7;
        expect(h.engine.playOverkillBlast(120)).toBe(false);
        expect(internal.ovrHits).toBe(0);
        h.engine.setMuted(false);
        expect(h.engine.playOverkillBlast(120)).toBe(true);
        internal.ovrHits = 7;
        expect(h.engine.playOverkillBlast(120)).toBe(false); // throttled
        expect(internal.ovrHits).toBe(0);
        h.engine.dispose();

        const lockedCtx = new MockAudioContext(44100);
        const lockedEng = new ProceduralSoundEngine({ contextFactory: () => lockedCtx, seed: 0x529592 });
        (lockedEng as unknown as { ovrHits: number }).ovrHits = 7;
        expect(lockedEng.playOverkillBlast(120)).toBe(false);
        expect((lockedEng as unknown as { ovrHits: number }).ovrHits).toBe(0);
        lockedEng.dispose();
      }
    });
  });

  describe('6. Real stepSim + #35 ballistics-overkill-concussion E2E (cluster hitCount >= 4 vs small hitCount <= 3)', () => {
    it('emits 3-osc cluster shrapnel resonance on real stepSim #35 4-target overkill_blast vs 2-osc baseline on 3-target overkill_blast', async () => {
      const runRealSimOverkill = (rearOffsets: ReadonlyArray<readonly [number, number]>, frontX: number) => {
        const state = createSimState(52960, {
          turretSpec: {
            ...DEFAULT_TURRET_SPEC,
            damage: 100,
            fireRate: 1,
            pierce: 0,
            critChance: 0,
            spreadRad: 0,
            heatSpreadRad: 0,
            knockback: 0,
          },
          enableUpgrades: false,
          tideProvider: makeEmptyTideProvider(),
          includeExpansionCards: true,
        });
        keepCombatOpen(state);
        applyUpgradeCard(state, 'ballistics-overkill-concussion');

        // Front fragile victim killed with huge overkill, rear targets tightly packed inside directional cone
        const frontY = 500;
        const ashers: Asher[] = [
          makeTestAsher({ id: 100, x: frontX, y: frontY, hp: 10, maxHp: 10 }),
        ];
        for (let i = 0; i < rearOffsets.length; i += 1) {
          const [dx, dy] = rearOffsets[i]!;
          ashers.push(
            makeTestAsher({
              id: 101 + i,
              x: frontX + dx,
              y: frontY + dy,
              hp: 500,
              maxHp: 500,
            }),
          );
        }
        state.ashers.push(...ashers);

        const { ctx, engine } = createUnlockedHarness({ seed: 0x529601 });
        const origPlayOverkill = engine.playOverkillBlast.bind(engine);
        const captured: { snap: VoiceSnapshot | null; callCount: number } = {
          snap: null,
          callCount: 0,
        };

        vi.spyOn(engine, 'playOverkillBlast').mockImplementation(
          (radiusPx?: number, hitCount?: number) => {
            const oStart = ctx.oscillators.length;
            const bStart = ctx.bufferSources.length;
            const pStart = ctx.panners.length;
            const played = origPlayOverkill(radiusPx, hitCount);
            captured.callCount += 1;
            captured.snap = sliceVoiceSnapshot(ctx, played, oStart, bStart, pStart);
            return played;
          },
        );

        let blastEv: OverkillBlastEvent | undefined;
        for (let step = 0; step < 30; step += 1) {
          ctx.advanceTime(FIXED_DT_MS / 1000);
          const evs = stepSim(state, {
            aimX: frontX,
            aimY: frontY,
            holdFire: step === 0,
          });
          engine.consumeSimEvents(evs);
          const found = evs.find(
            (e): e is OverkillBlastEvent => e.type === 'overkill_blast',
          );
          if (found) {
            blastEv = found;
            break;
          }
        }

        engine.dispose();
        return { blastEv, captured };
      };

      // A. Cluster (4 rear targets packed along the aim cone ray from turret to left side x = 150) -> hitCount = 4 -> 3-osc cluster resonance
      const cluster4 = runRealSimOverkill(
        [
          [-16, -24],
          [-2, -26],
          [-20, -38],
          [-6, -40],
        ],
        150,
      );
      expect(cluster4.blastEv, 'real stepSim #35 4-target emits overkill_blast').toBeDefined();
      expect(cluster4.blastEv!.hitCount).toBe(4);
      expect(cluster4.captured.callCount).toBe(1);
      expect(cluster4.captured.snap).not.toBeNull();
      expect(cluster4.captured.snap!.played).toBe(true);
      expect(cluster4.captured.snap!.oscs.length).toBe(3);
      expect(cluster4.captured.snap!.noises.length).toBe(1);
      expect(cluster4.captured.snap!.oscs[2]!.type).toBe('triangle');
      expect(
        cluster4.captured.snap!.oscs[2]!.startedAt! - cluster4.captured.snap!.oscs[0]!.startedAt!,
      ).toBeCloseTo(0.014, 6);
      expect(cluster4.captured.snap!.pans.length).toBe(1);
      expect(cluster4.captured.snap!.pans[0]!).toBeCloseTo(
        computeSpatialPan(cluster4.blastEv!.x),
        6,
      );
      expect(cluster4.captured.snap!.pans[0]!).toBeLessThan(0);

      // B. Below-threshold (3 rear targets along aim cone ray, left side x = 150) -> hitCount = 3 -> 2-osc baseline
      const trio3 = runRealSimOverkill(
        [
          [-16, -24],
          [-2, -26],
          [-20, -38],
        ],
        150,
      );
      expect(trio3.blastEv, 'real stepSim #35 3-target emits overkill_blast').toBeDefined();
      expect(trio3.blastEv!.hitCount).toBe(3);
      expect(trio3.captured.callCount).toBe(1);
      expect(trio3.captured.snap).not.toBeNull();
      expect(trio3.captured.snap!.played).toBe(true);
      expect(trio3.captured.snap!.oscs.length).toBe(2);
      expect(trio3.captured.snap!.noises.length).toBe(1);
      expect(trio3.captured.snap!.pans.length).toBe(1);
      expect(trio3.captured.snap!.pans[0]!).toBeCloseTo(
        computeSpatialPan(trio3.blastEv!.x),
        6,
      );
    });
  });

  describe('7. Static zero-GC & terminology hygiene on playOverkillBlast & consumeSimEvents', () => {
    it('enforces zero-GC scratch pooling, airtight ovrHits clearing, zero template literals / any / for..of, and zero forbidden terminology', () => {
      const soundSrc = readFileSync(resolve(process.cwd(), 'src/audio/soundEngine.ts'), 'utf8');

      const overkillBody = extractMethodBody(soundSrc, 'playOverkillBlast(');
      expect(overkillBody).toContain('s.t[3]');
      expect(overkillBody).toContain('s.t[2]');
      expect(overkillBody).toContain('s.n[1]');
      // ovrHits must be cleared BEFORE this.b(...) throttle/canSynthesize early-return
      const clearIdx = overkillBody.indexOf('this.ovrHits = 0;');
      const slotIdx = overkillBody.indexOf("this.b('card:overkill_blast'");
      expect(clearIdx).toBeGreaterThan(-1);
      expect(slotIdx).toBeGreaterThan(clearIdx);
      expect(overkillBody).not.toMatch(/this\.renderVoice\s*\(\s*\[/);
      expect(overkillBody).not.toMatch(/this\.renderVoice\s*\([^)]*,\s*\[/);
      expect(overkillBody).not.toMatch(/\.push\s*\(\s*\{/);
      expect(overkillBody).not.toMatch(/\bfilter\s*:\s*\{/);
      expect(overkillBody).not.toContain('`');
      expect(overkillBody).not.toMatch(/\bany\b/);
      expect(overkillBody).not.toMatch(/\bfor\s*\([^)]*\bof\b/);

      const consumeBody = extractMethodBody(soundSrc, 'consumeSimEvents(');
      expect(consumeBody).toContain('this.ovrHits = 0;');
      expect(consumeBody).not.toContain('`');
      expect(consumeBody).not.toMatch(/\bany\b/);
      expect(consumeBody).not.toMatch(/\bfor\s*\([^)]*\bof\b/);
      expect(consumeBody).not.toMatch(/new\s+(?:Array|Set|Map|Object)\b/);

      const disposeBody = extractMethodBody(soundSrc, 'dispose(');
      expect(disposeBody).toContain('this.ovrHits = 0;');

      const forbiddenStandaloneOrZombie = /(?:^|[^a-z])waves?(?:[^a-z]|$)|\bzombies?\b|僵尸/i;
      const forbiddenCamelWave =
        /\b[wW]aves?(?!Shaper)[A-Z0-9_]|[a-z](?<!Periodic)Waves?(?!Shaper)(?![a-z])/;
      expect(forbiddenStandaloneOrZombie.test(soundSrc)).toBe(false);
      expect(forbiddenCamelWave.test(soundSrc)).toBe(false);
    });
  });
});
