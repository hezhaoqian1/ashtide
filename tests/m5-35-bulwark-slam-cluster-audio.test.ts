import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BULWARK_SLAM_THROTTLE_MS,
  MAX_VOICES,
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
  type BulwarkSlamEvent,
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
    seed: options.seed ?? 0x535001,
  });
  engine.unlock();
  ctx.markGraphInitialized();
  return { ctx, engine };
}

function captureIsolated(
  fn: (engine: ProceduralSoundEngine, ctx: MockAudioContext) => boolean,
  seed = 0x535001,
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
  durationSec = 0.25,
): {
  readonly peakAbs: number;
  readonly rms: number;
  readonly hasNonFinite: boolean;
  readonly resonanceBandPower: number;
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

  // Measure mid-band power in the 180..860 Hz seismic barrier harmonic chime window during [18ms..185ms]
  const winStart = Math.floor(0.018 * sr);
  const winEnd = Math.min(totalSamples, Math.floor(0.185 * sr));
  const winLen = Math.max(16, winEnd - winStart);
  let resonanceBandPower = 0;
  for (let f = 180; f <= 860; f += 30) {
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
    resonanceBandPower += (re * re + im * im) / (winLen * winLen);
  }

  return {
    peakAbs,
    rms: Math.sqrt(sumSq / totalSamples),
    hasNonFinite,
    resonanceBandPower,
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
    name: `M5-35 破罩反震第 ${tide} 潮`,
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
    y: 700,
    vx: 0,
    vy: 0,
    radius: 14,
    hp: 500,
    maxHp: 500,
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

function makeBulwarkSlamEvent(overrides: Partial<BulwarkSlamEvent> = {}): BulwarkSlamEvent {
  return {
    type: 'bulwark_slam',
    tick: 10,
    x: 270,
    y: 740,
    radiusPx: 145,
    damage: 78,
    hitCount: 6,
    ...overrides,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('M5-35 #39 bulwark_slam large-cluster (hitCount >= 6) seismic-barrier harmonic shock resonance audio', () => {
  describe('1. Bit-exact backward compatibility when hitCount is omitted, non-finite, or < 6', () => {
    it('produces 100% SHA-256 bit-identical WebAudio graph & PRNG state for omitted/0/1/2/3/4/5/5.9/5.9999/-5/NaN/±Inf/non-numeric hitCount', async () => {
      const baseline = captureIsolated((e) => e.playBulwarkSlam(145), 0x535101);
      expect(baseline.snap.played).toBe(true);
      expect(baseline.snap.oscs.length).toBe(2);
      expect(baseline.snap.noises.length).toBe(1);
      const baselineSha = await sha256Json(baseline.snap);

      // Capture follow-up PRNG state after baseline call
      const baseChain = createUnlockedHarness({ seed: 0x535101 });
      expect(baseChain.engine.playBulwarkSlam(145)).toBe(true);
      baseChain.ctx.advanceTime(0.2);
      const bOsc = baseChain.ctx.oscillators.length;
      const bBuf = baseChain.ctx.bufferSources.length;
      const bPan = baseChain.ctx.panners.length;
      const baseFollowPlayed = baseChain.engine.playFire('ridgebreaker');
      const baseFollowSha = await sha256Json(
        sliceVoiceSnapshot(baseChain.ctx, baseFollowPlayed, bOsc, bBuf, bPan),
      );
      baseChain.engine.dispose();

      const nonClusterInputs: ReadonlyArray<{
        readonly label: string;
        readonly arg: number | undefined;
      }> = [
        { label: 'undefined', arg: undefined },
        { label: '0', arg: 0 },
        { label: '1', arg: 1 },
        { label: '2', arg: 2 },
        { label: '3', arg: 3 },
        { label: '4', arg: 4 },
        { label: '5', arg: 5 },
        { label: '5.9', arg: 5.9 },
        { label: '5.9999', arg: 5.9999 },
        { label: '-5', arg: -5 },
        { label: 'NaN', arg: Number.NaN },
        { label: '+Infinity', arg: Number.POSITIVE_INFINITY },
        { label: '-Infinity', arg: Number.NEGATIVE_INFINITY },
        { label: '"7" as number', arg: '7' as unknown as number },
      ];

      for (const tc of nonClusterInputs) {
        const res = captureIsolated((e) => e.playBulwarkSlam(145, tc.arg), 0x535101);
        expect(res.snap.played, tc.label).toBe(true);
        expect(res.snap.oscs.length, `${tc.label} osc count`).toBe(2);
        expect(res.snap.noises.length, `${tc.label} noise count`).toBe(1);
        expect(await sha256Json(res.snap), `${tc.label} SHA-256 parity`).toBe(baselineSha);

        const chain = createUnlockedHarness({ seed: 0x535101 });
        expect(chain.engine.playBulwarkSlam(145, tc.arg), `${tc.label} chain`).toBe(true);
        chain.ctx.advanceTime(0.2);
        const oS = chain.ctx.oscillators.length;
        const nS = chain.ctx.bufferSources.length;
        const pS = chain.ctx.panners.length;
        const fPlayed = chain.engine.playFire('ridgebreaker');
        const fSha = await sha256Json(sliceVoiceSnapshot(chain.ctx, fPlayed, oS, nS, pS));
        expect(fSha, `${tc.label} follow-up PRNG parity`).toBe(baseFollowSha);
        chain.engine.dispose();
      }
    });

    it('preserves exact baseline parity across default, min (70), mid (130), and max (200) radius when hitCount <= 5', async () => {
      for (const radiusPx of [undefined, 70, 130, 200] as const) {
        const base = captureIsolated((e) => e.playBulwarkSlam(radiusPx), 0x535102);
        const with5Hits = captureIsolated((e) => e.playBulwarkSlam(radiusPx, 5), 0x535102);
        expect(with5Hits.snap.oscs.length).toBe(2);
        expect(with5Hits.snap.noises.length).toBe(1);
        expect(await sha256Json(with5Hits.snap)).toBe(await sha256Json(base.snap));
      }
    });
  });

  describe('2. Large-cluster (hitCount >= 6) seismic-barrier harmonic shock chime, escalation, plateau, duration invariance, & scratch hygiene', () => {
    it('appends exact +1 staggered (+18ms) bandpass-filtered triangle resonance while keeping baseline tones[0..1] & noise[0] bit-identical', async () => {
      const radiusPx = 145;
      const radNorm = (radiusPx - 70) / 130;
      const gainScale = 0.75 + radNorm * 0.35;
      const durScale = 0.87 + radNorm * 0.25;
      const weightShift = 1.05 - radNorm * 0.12;

      const base = captureIsolated((e) => e.playBulwarkSlam(radiusPx, 0), 0x535201);
      const cluster = captureIsolated((e) => e.playBulwarkSlam(radiusPx, 6), 0x535201);

      expect(cluster.snap.played).toBe(true);
      expect(cluster.snap.oscs.length).toBe(3);
      expect(cluster.snap.noises.length).toBe(1);

      // Baseline tones (0..1) and noise (0) remain 100% SHA-256 bit-identical
      expect(await sha256Json(cluster.snap.oscs.slice(0, 2))).toBe(
        await sha256Json(base.snap.oscs),
      );
      expect(await sha256Json(cluster.snap.noises)).toBe(await sha256Json(base.snap.noises));

      // Extract exact pitch factor from tone 0 (anvil triangle 190 * weightShift * pitch)
      const pitch = base.snap.oscs[0]!.freqOps[0]!.value / (190 * weightShift);
      expect(pitch).toBeGreaterThanOrEqual(0.95);
      expect(pitch).toBeLessThanOrEqual(1.05);

      const resOsc = cluster.snap.oscs[2]!;
      expect(resOsc.type).toBe('triangle');
      expect(resOsc.startedAt).toBeCloseTo(1.0 + 0.018, 6);
      expect(resOsc.startedAt! - base.snap.oscs[0]!.startedAt!).toBeCloseTo(0.018, 6);
      expect(resOsc.freqOps.length).toBe(2);
      // Descending seismic barrier harmonic shock chime: 290 -> 165 Hz * pitch at hitCount=6 (clusterNorm=0)
      expect(resOsc.freqOps[0]!.value).toBeCloseTo(290 * pitch, 6);
      expect(resOsc.freqOps[1]!.value).toBeCloseTo(165 * pitch, 6);
      expect(resOsc.freqOps[1]!.value).toBeLessThan(resOsc.freqOps[0]!.value);

      // Bandpass filter Q = 3.2 sweeping 640 -> 380 Hz * pitch (strictly << 3600 Hz Nyquist)
      expect(resOsc.filter).not.toBeNull();
      expect(resOsc.filter!.type).toBe('bandpass');
      expect(resOsc.filter!.qOps[0]!.value).toBeCloseTo(3.2, 6);
      expect(resOsc.filter!.freqOps.length).toBe(2);
      expect(resOsc.filter!.freqOps[0]!.value).toBeCloseTo(640 * pitch, 6);
      expect(resOsc.filter!.freqOps[1]!.value).toBeCloseTo(380 * pitch, 6);
      expect(resOsc.filter!.freqOps[0]!.value).toBeLessThan(3600);
      expect(resOsc.filter!.freqOps[1]!.value).toBeLessThan(3600);

      // Clean ADR envelope with 2ms attack, 5ms tail fade-to-zero, bounded gain
      const gOps = resOsc.gainOps!;
      expect(gOps.length).toBe(4);
      expect(gOps[0]!.op).toBe('set');
      expect(gOps[0]!.value).toBe(0);
      expect(gOps[0]!.time).toBeCloseTo(1.018, 6);
      expect(gOps[1]!.op).toBe('lin');
      expect(gOps[1]!.time - gOps[0]!.time).toBeCloseTo(0.002, 6);
      expect(gOps[1]!.value).toBeCloseTo(0.072 * gainScale, 6);
      expect(gOps[2]!.op).toBe('exp');
      expect(gOps[3]!.op).toBe('lin');
      expect(gOps[3]!.value).toBe(0);
      expect(gOps[3]!.time - gOps[2]!.time).toBeCloseTo(0.005, 5);
      expect(getDurationFromOps(gOps)).toBeCloseTo(0.125 * durScale, 6);

      // Every layer strictly <= 0.23 cap
      for (const osc of cluster.snap.oscs) {
        const pk = getPeakGainFromOps(osc.gainOps);
        expect(Number.isFinite(pk)).toBe(true);
        expect(pk).toBeGreaterThan(0);
        expect(pk).toBeLessThanOrEqual(0.23 + 1e-6);
      }
      for (const nz of cluster.snap.noises) {
        const pk = getPeakGainFromOps(nz.gainOps);
        expect(Number.isFinite(pk)).toBe(true);
        expect(pk).toBeGreaterThan(0);
        expect(pk).toBeLessThanOrEqual(0.23 + 1e-6);
      }
    });

    it('escalates strictly across hitCount 6 < 7 < 8 < 9, truncates fractional hits (6.9 === 6), clamps plateau (9 === 10 === 20 === 999 === Number.MAX_VALUE), and preserves voice-pool duration invariance', async () => {
      const tiers = [6, 7, 8, 9] as const;
      const radiusPx = 200;
      const radNorm = (radiusPx - 70) / 130;
      const gainScale = 0.75 + radNorm * 0.35;
      const durScale = 0.87 + radNorm * 0.25;
      const weightShift = 1.05 - radNorm * 0.12;

      const snaps = tiers.map(
        (hits) => captureIsolated((e) => e.playBulwarkSlam(radiusPx, hits), 0x535202).snap,
      );
      const pitch = snaps[0]!.oscs[0]!.freqOps[0]!.value / (190 * weightShift);

      let prevStartHz = 0;
      let prevEndHz = 0;
      let prevFltStartHz = 0;
      let prevFltEndHz = 0;
      let prevDur = 0;
      let prevPeakGain = 0;

      for (let i = 0; i < tiers.length; i += 1) {
        const hits = tiers[i]!;
        const clusterNorm = (hits - 6) / 3;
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

        expect(startHz).toBeCloseTo((290 + clusterNorm * 75) * pitch, 6);
        expect(endHz).toBeCloseTo((165 + clusterNorm * 40) * pitch, 6);
        expect(fltStartHz).toBeCloseTo((640 + clusterNorm * 180) * pitch, 6);
        expect(fltEndHz).toBeCloseTo((380 + clusterNorm * 90) * pitch, 6);
        expect(dur).toBeCloseTo((0.125 + clusterNorm * 0.024) * durScale, 6);
        expect(peakGain).toBeCloseTo((0.072 + clusterNorm * 0.032) * gainScale, 6);
        expect(peakGain).toBeLessThanOrEqual(0.23 + 1e-6);
        expect(fltStartHz).toBeLessThan(3600);
        expect(fltEndHz).toBeLessThan(3600);

        // Voice-pool duration invariance: resonance ends strictly BEFORE baseline anvil bass & pressure burst!
        expect(osc2.stoppedAt!).toBeLessThan(snap.oscs[0]!.stoppedAt!);
        expect(osc2.stoppedAt!).toBeLessThan(snap.noises[0]!.stoppedAt!);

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

      // Also verify duration invariance at min (70), default (130), and max (200) radius at max tier 9
      for (const r of [70, 130, 200] as const) {
        const s = captureIsolated((e) => e.playBulwarkSlam(r, 9), 0x535209).snap;
        expect(s.oscs[2]!.stoppedAt!, `radius=${r} res ends < anvil bass`).toBeLessThan(
          s.oscs[0]!.stoppedAt!,
        );
        expect(s.oscs[2]!.stoppedAt!, `radius=${r} res ends < pressure burst`).toBeLessThan(
          s.noises[0]!.stoppedAt!,
        );
        for (const osc of s.oscs) {
          expect(getPeakGainFromOps(osc.gainOps)).toBeLessThanOrEqual(0.23 + 1e-6);
        }
        for (const nz of s.noises) {
          expect(getPeakGainFromOps(nz.gainOps)).toBeLessThanOrEqual(0.23 + 1e-6);
        }
      }

      // Fractional counts truncate cleanly to integer cluster tier
      expect(
        await sha256Json(captureIsolated((e) => e.playBulwarkSlam(radiusPx, 6.9), 0x535202).snap),
      ).toBe(await sha256Json(snaps[0]!));
      expect(
        await sha256Json(captureIsolated((e) => e.playBulwarkSlam(radiusPx, 7.7), 0x535202).snap),
      ).toBe(await sha256Json(snaps[1]!));
      expect(
        await sha256Json(captureIsolated((e) => e.playBulwarkSlam(radiusPx, 8.99), 0x535202).snap),
      ).toBe(await sha256Json(snaps[2]!));

      // Plateau clamp: 9 === 10 === 20 === 999 === 1e308 === Number.MAX_VALUE
      const tierMaxSha = await sha256Json(snaps[3]!);
      for (const highHits of [10, 20, 999, 1e308, Number.MAX_VALUE]) {
        const highSnap = captureIsolated((e) => e.playBulwarkSlam(radiusPx, highHits), 0x535202)
          .snap;
        expect(highSnap.oscs.length, `hits=${highHits}`).toBe(3);
        expect(await sha256Json(highSnap), `plateau hits=${highHits}`).toBe(tierMaxSha);
      }
    });

    it('consumes ZERO extra PRNG steps vs baseline, overwrites dirty slot 2 cleanly, and leaks ZERO stale scratch into subsequent voices', async () => {
      const runSeq = async (firstHits: number) => {
        const h = createUnlockedHarness({ seed: 0x535203 });
        // Pre-dirty slot 2 scratch (sustainSec, filter midHz/midRatio) before playBulwarkSlam
        const internal = h.engine as unknown as {
          s: {
            a: Array<{ sustainSec?: number }>;
            b: Array<{ midHz?: number; midRatio?: number }>;
          };
        };
        internal.s.a[2]!.sustainSec = 0.05;
        internal.s.b[2]!.midHz = 1400;
        internal.s.b[2]!.midRatio = 0.45;

        expect(h.engine.playBulwarkSlam(160, firstHits)).toBe(true);
        const firstSnap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        if (firstHits >= 6) {
          expect(firstSnap.oscs[2]!.gainOps!.length).toBe(4);
          expect(firstSnap.oscs[2]!.filter!.freqOps.length).toBe(2);
          expect(firstSnap.oscs[2]!.filter!.type).toBe('bandpass');
          expect(firstSnap.oscs[2]!.filter!.qOps[0]!.value).toBeCloseTo(3.2, 6);
        }

        h.ctx.advanceTime(0.2);
        const o1 = h.ctx.oscillators.length;
        const b1 = h.ctx.bufferSources.length;
        const p1 = h.ctx.panners.length;
        const pFollowSlam = h.engine.playBulwarkSlam(160);
        const followSlamSnap = sliceVoiceSnapshot(h.ctx, pFollowSlam, o1, b1, p1);

        h.ctx.advanceTime(0.2);
        const o2 = h.ctx.oscillators.length;
        const b2 = h.ctx.bufferSources.length;
        const p2 = h.ctx.panners.length;
        const pFollowQuench = h.engine.playQuenchCone(38);
        const followQuenchSnap = sliceVoiceSnapshot(h.ctx, pFollowQuench, o2, b2, p2);

        h.engine.dispose();
        return {
          followSlamSha: await sha256Json(followSlamSnap),
          followSlamOscCount: followSlamSnap.oscs.length,
          followQuenchSha: await sha256Json(followQuenchSnap),
          followQuenchSlot2HasFilter: followQuenchSnap.oscs[2]!.filter !== null,
        };
      };

      const baseSeq = await runSeq(0);
      expect(baseSeq.followSlamOscCount).toBe(2);
      expect(baseSeq.followQuenchSlot2HasFilter).toBe(false);

      for (const hits of [6, 7, 8, 9, 20]) {
        const clSeq = await runSeq(hits);
        expect(clSeq.followSlamOscCount, `hits=${hits} follow slam oscs`).toBe(2);
        expect(clSeq.followSlamSha, `hits=${hits} follow slam SHA-256`).toBe(
          baseSeq.followSlamSha,
        );
        expect(clSeq.followQuenchSlot2HasFilter, `hits=${hits} no slot2 filter bleed`).toBe(false);
        expect(clSeq.followQuenchSha, `hits=${hits} follow quench PRNG SHA-256`).toBe(
          baseSeq.followQuenchSha,
        );
      }
    });
  });

  describe('3. Offline PCM peak (< 0.90), 0 NaN/Inf, mid-band energy lift, & 8000 Hz Nyquist safety', () => {
    it('renders bounded offline PCM (< 0.90 peak, 0 NaN/Inf) at max radius 200 + hitCount 9 with measurable mid-band energy lift over hitCount 2', () => {
      const base = createUnlockedHarness({ seed: 0x535301 });
      expect(base.engine.playBulwarkSlam(200, 2)).toBe(true);
      const basePcm = renderVoiceOffline(base.ctx, 1.0);
      base.engine.dispose();
      expect(basePcm.hasNonFinite).toBe(false);
      expect(basePcm.peakAbs).toBeGreaterThan(0.08);
      expect(basePcm.peakAbs).toBeLessThan(0.9);

      let prevPower = basePcm.resonanceBandPower;
      for (const hits of [6, 9] as const) {
        const cl = createUnlockedHarness({ seed: 0x535301 });
        expect(cl.engine.playBulwarkSlam(200, hits)).toBe(true);
        const clPcm = renderVoiceOffline(cl.ctx, 1.0);
        cl.engine.dispose();
        expect(clPcm.hasNonFinite, `hits=${hits} 0 NaN`).toBe(false);
        expect(clPcm.peakAbs, `hits=${hits} peak < 0.90`).toBeLessThan(0.9);
        expect(clPcm.resonanceBandPower, `hits=${hits} mid-band lift`).toBeGreaterThan(
          prevPower,
        );
        prevPower = clPcm.resonanceBandPower;
      }
    });

    it('stays strictly below 4000 Hz Nyquist at 8000 Hz sampleRate (resonance filter <= 865 Hz << 3600 Hz) with clean offline PCM', () => {
      for (const radiusPx of [70, 130, 200] as const) {
        const h = createUnlockedHarness({ seed: 0x535302, sampleRate: 8000 });
        expect(h.engine.playBulwarkSlam(radiusPx, 9)).toBe(true);
        expect(h.ctx.oscillators.length).toBe(3);
        expect(h.ctx.bufferSources.length).toBe(1);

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

        // Resonance layer filter specifically strictly << 3600 Hz (<= 820 * 1.05 = 861 Hz)
        const resFlt = getConnectedFilter(h.ctx.oscillators[2]!);
        expect(resFlt).not.toBeNull();
        for (const op of resFlt!.frequency.ops) {
          expect(op.value).toBeLessThan(900);
          expect(op.value).toBeLessThan(3600);
        }

        const pcm = renderVoiceOffline(h.ctx, 1.0);
        expect(pcm.hasNonFinite, `8kHz radius=${radiusPx} 0 NaN`).toBe(false);
        expect(pcm.peakAbs, `8kHz radius=${radiusPx} peak < 0.90`).toBeLessThan(0.9);
        h.engine.dispose();
      }
    });
  });

  describe('4. Throttle-first, fail-closed guards, spatial pan, voice cap, & dispose() zero leaks', () => {
    it('enforces throttle-first (BULWARK_SLAM_THROTTLE_MS = 130ms): 0 nodes & 0 PRNG advance while throttled, resumes cleanly at >= 130ms', async () => {
      expect(BULWARK_SLAM_THROTTLE_MS).toBe(130);

      const spammed = createUnlockedHarness({ seed: 0x535401 });
      const clean = createUnlockedHarness({ seed: 0x535401 });

      expect(spammed.engine.playBulwarkSlam(150, 7)).toBe(true);
      expect(clean.engine.playBulwarkSlam(150, 7)).toBe(true);

      const nodesAfterFirst = spammed.ctx.allVoiceNodes.length;
      const throttledBefore = spammed.engine.getTelemetry().throttledCount;

      for (const dtSec of [0, 0.04, 0.06]) {
        spammed.ctx.advanceTime(dtSec);
        expect(spammed.engine.playBulwarkSlam(200, 9)).toBe(false);
      }
      expect(spammed.ctx.allVoiceNodes.length).toBe(nodesAfterFirst);
      expect(spammed.engine.getTelemetry().throttledCount).toBe(throttledBefore + 3);

      const resumeTime = 1.0 + BULWARK_SLAM_THROTTLE_MS / 1000 + 0.005;
      spammed.ctx.currentTime = resumeTime;
      clean.ctx.currentTime = resumeTime;

      const oS = spammed.ctx.oscillators.length;
      const bS = spammed.ctx.bufferSources.length;
      const pS = spammed.ctx.panners.length;
      const oC = clean.ctx.oscillators.length;
      const bC = clean.ctx.bufferSources.length;
      const pC = clean.ctx.panners.length;

      expect(spammed.engine.playBulwarkSlam(175, 8)).toBe(true);
      expect(clean.engine.playBulwarkSlam(175, 8)).toBe(true);

      const snapS = sliceVoiceSnapshot(spammed.ctx, true, oS, bS, pS);
      const snapC = sliceVoiceSnapshot(clean.ctx, true, oC, bC, pC);
      expect(snapS.oscs.length).toBe(3);
      expect(snapS.noises.length).toBe(1);
      expect(await sha256Json(snapS)).toBe(await sha256Json(snapC));

      spammed.engine.dispose();
      clean.engine.dispose();
    });

    it('fails closed with 0 nodes when locked, muted, masterVolume=0, suspended, or disposed, and dispose() disconnects 100% of nodes idempotently', () => {
      const ctx = new MockAudioContext(44100);
      const engine = new ProceduralSoundEngine({ contextFactory: () => ctx, seed: 0x535402 });

      // 1. Pre-unlock (locked)
      expect(engine.playBulwarkSlam(150, 8)).toBe(false);
      expect(ctx.allVoiceNodes.length).toBe(0);

      // 2. Muted
      engine.unlock();
      ctx.markGraphInitialized();
      engine.setMuted(true);
      expect(engine.playBulwarkSlam(150, 8)).toBe(false);
      expect(ctx.allVoiceNodes.length).toBe(0);

      // 3. masterVolume === 0
      engine.setMuted(false);
      engine.setMasterVolume(0);
      expect(engine.playBulwarkSlam(150, 9)).toBe(false);
      expect(ctx.allVoiceNodes.length).toBe(0);

      // 4. Suspended AudioContext
      engine.setMasterVolume(1);
      ctx.state = 'suspended';
      expect(engine.playBulwarkSlam(150, 7)).toBe(false);
      expect(ctx.allVoiceNodes.length).toBe(0);

      // 5. Running + spatial pan right
      ctx.state = 'running';
      engine.setNextVoicePanFromX(430);
      expect(engine.playBulwarkSlam(160, 7)).toBe(true);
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
      expect(engine.playBulwarkSlam(160, 9)).toBe(false);
      expect(ctx.allVoiceNodes.length).toBe(afterDispose);
      expect(() => engine.dispose()).not.toThrow();
      expect(engine.playBulwarkSlam(160, 6)).toBe(false);
      expect(ctx.allVoiceNodes.length).toBe(afterDispose);
    });

    it('keeps activeVoices within MAX_VOICES under sustained cluster slam storm and releases cleanly', () => {
      const h = createUnlockedHarness({ seed: 0x535403 });
      for (let i = 0; i < 40; i += 1) {
        h.ctx.advanceTime(0.14);
        expect(h.engine.playBulwarkSlam(85 + (i % 5) * 25, 6 + (i % 4))).toBe(true);
        expect(h.engine.getTelemetry().activeVoices).toBeLessThanOrEqual(MAX_VOICES);
      }
      h.ctx.triggerAllEnded();
      expect(h.engine.getTelemetry().activeVoices).toBe(0);
      h.engine.dispose();
    });
  });

  describe('5. Same-batch consumeSimEvents() effective-tier coalescing & zero stale blkHits leaks', () => {
    it('routes single cluster (>=6) and small (<=5 or omitted) bulwark_slam events with exact SHA-256 parity vs direct calls', async () => {
      // Cluster event (hitCount=7, left pan x=110)
      {
        const h = createUnlockedHarness({ seed: 0x535501 });
        h.engine.consumeSimEvents([makeBulwarkSlamEvent({ x: 110, radiusPx: 165, hitCount: 7 })]);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        expect(snap.oscs.length).toBe(3);
        expect(snap.noises.length).toBe(1);
        expect(snap.pans.length).toBe(1);
        expect(snap.pans[0]!).toBeCloseTo(computeSpatialPan(110), 6);

        const direct = captureIsolated((e) => {
          e.setNextVoicePanFromX(110);
          return e.playBulwarkSlam(165, 7);
        }, 0x535501);
        expect(await sha256Json(snap)).toBe(await sha256Json(direct.snap));
        h.engine.dispose();
      }

      // Small/below-threshold event (hitCount=5, right pan x=430) -> 2-osc baseline
      {
        const h = createUnlockedHarness({ seed: 0x535501 });
        h.engine.consumeSimEvents([makeBulwarkSlamEvent({ x: 430, radiusPx: 165, hitCount: 5 })]);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        expect(snap.oscs.length).toBe(2);
        expect(snap.noises.length).toBe(1);
        expect(snap.pans.length).toBe(1);
        expect(snap.pans[0]!).toBeCloseTo(computeSpatialPan(430), 6);

        const direct = captureIsolated((e) => {
          e.setNextVoicePanFromX(430);
          return e.playBulwarkSlam(165, 5);
        }, 0x535501);
        expect(await sha256Json(snap)).toBe(await sha256Json(direct.snap));
        h.engine.dispose();
      }

      // Non-numeric / missing hitCount -> 2-osc baseline
      {
        const h = createUnlockedHarness({ seed: 0x535501 });
        h.engine.consumeSimEvents([
          {
            type: 'bulwark_slam',
            tick: 10,
            x: 430,
            y: 740,
            radiusPx: 165,
            damage: 78,
            hitCount: undefined as unknown as number,
          },
        ]);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        expect(snap.oscs.length).toBe(2);
        expect(snap.noises.length).toBe(1);
        const direct = captureIsolated((e) => {
          e.setNextVoicePanFromX(430);
          return e.playBulwarkSlam(165);
        }, 0x535501);
        expect(await sha256Json(snap)).toBe(await sha256Json(direct.snap));
        h.engine.dispose();
      }
    });

    it('ranks hitCount >= 6 strictly above < 6 regardless of order or radiusPx (0 throttled)', async () => {
      // Cluster (hitCount=8, radius 85) beats sub-threshold (hitCount=5, radius 195) in BOTH orders
      const orders: ReadonlyArray<readonly BulwarkSlamEvent[]> = [
        [
          makeBulwarkSlamEvent({ x: 110, radiusPx: 195, hitCount: 5 }),
          makeBulwarkSlamEvent({ x: 420, radiusPx: 85, hitCount: 8 }),
        ],
        [
          makeBulwarkSlamEvent({ x: 420, radiusPx: 85, hitCount: 8 }),
          makeBulwarkSlamEvent({ x: 110, radiusPx: 195, hitCount: 5 }),
        ],
      ];

      const direct = captureIsolated((e) => {
        e.setNextVoicePanFromX(420);
        return e.playBulwarkSlam(85, 8);
      }, 0x535502);
      const expectedSha = await sha256Json(direct.snap);

      for (let idx = 0; idx < orders.length; idx += 1) {
        const h = createUnlockedHarness({ seed: 0x535502 });
        h.engine.consumeSimEvents(orders[idx]!);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        expect(snap.oscs.length, `order=${idx}`).toBe(3);
        expect(snap.noises.length, `order=${idx}`).toBe(1);
        expect(h.engine.getTelemetry().throttledCount, `order=${idx}`).toBe(0);
        expect(await sha256Json(snap), `order=${idx} SHA-256`).toBe(expectedSha);
        h.engine.dispose();
      }

      // Higher cluster tier (8, radius 90) beats lower cluster tier (6, radius 195)
      {
        const h = createUnlockedHarness({ seed: 0x535503 });
        h.engine.consumeSimEvents([
          makeBulwarkSlamEvent({ x: 110, radiusPx: 90, hitCount: 8 }),
          makeBulwarkSlamEvent({ x: 420, radiusPx: 195, hitCount: 6 }),
        ]);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        expect(snap.oscs.length).toBe(3);
        const dir = captureIsolated((e) => {
          e.setNextVoicePanFromX(110);
          return e.playBulwarkSlam(90, 8);
        }, 0x535503);
        expect(await sha256Json(snap)).toBe(await sha256Json(dir.snap));
        h.engine.dispose();
      }
    });

    it('ranks by effective acoustic cluster tier (0 for <6, 6..9 capped at 9), truncates fractional hitCount, and enforces R57 3-tier radius rank', async () => {
      // 6.9 vs 6.1 tie at tier 6 -> radiusPx=175 at x=420 beats radiusPx=80 at x=110
      {
        const h = createUnlockedHarness({ seed: 0x535504 });
        h.engine.consumeSimEvents([
          makeBulwarkSlamEvent({ x: 110, radiusPx: 80, hitCount: 6.9 }),
          makeBulwarkSlamEvent({ x: 420, radiusPx: 175, hitCount: 6.1 }),
        ]);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        expect(snap.oscs.length).toBe(3);
        const direct = captureIsolated((e) => {
          e.setNextVoicePanFromX(420);
          return e.playBulwarkSlam(175, 6);
        }, 0x535504);
        expect(await sha256Json(snap)).toBe(await sha256Json(direct.snap));
        h.engine.dispose();
      }

      // Plateau tie: [radius=195, hitCount=9] beats [radius=75, hitCount=12] in BOTH orders
      for (const batch of [
        [
          makeBulwarkSlamEvent({ x: 110, radiusPx: 195, hitCount: 9 }),
          makeBulwarkSlamEvent({ x: 420, radiusPx: 75, hitCount: 12 }),
        ],
        [
          makeBulwarkSlamEvent({ x: 420, radiusPx: 75, hitCount: 12 }),
          makeBulwarkSlamEvent({ x: 110, radiusPx: 195, hitCount: 9 }),
        ],
      ]) {
        const h = createUnlockedHarness({ seed: 0x535505 });
        h.engine.consumeSimEvents(batch);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        const direct = captureIsolated((e) => {
          e.setNextVoicePanFromX(110);
          return e.playBulwarkSlam(195, 9);
        }, 0x535505);
        expect(await sha256Json(snap)).toBe(await sha256Json(direct.snap));
        h.engine.dispose();
      }

      // Plateau with NaN radius: [radius=195, hitCount=9] beats [radius=NaN, hitCount=14]
      {
        const h = createUnlockedHarness({ seed: 0x535506 });
        h.engine.consumeSimEvents([
          makeBulwarkSlamEvent({ x: 110, radiusPx: 195, hitCount: 9 }),
          makeBulwarkSlamEvent({ x: 420, radiusPx: Number.NaN, hitCount: 14 }),
        ]);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        const direct = captureIsolated((e) => {
          e.setNextVoicePanFromX(110);
          return e.playBulwarkSlam(195, 9);
        }, 0x535506);
        expect(await sha256Json(snap)).toBe(await sha256Json(direct.snap));
        h.engine.dispose();
      }

      // Sub-threshold < 6 tie-breaks by radius: [radius=195, hitCount=2] beats [radius=75, hitCount=5]
      {
        const h = createUnlockedHarness({ seed: 0x535507 });
        h.engine.consumeSimEvents([
          makeBulwarkSlamEvent({ x: 110, radiusPx: 195, hitCount: 2 }),
          makeBulwarkSlamEvent({ x: 420, radiusPx: 75, hitCount: 5 }),
        ]);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        expect(snap.oscs.length).toBe(2);
        const direct = captureIsolated((e) => {
          e.setNextVoicePanFromX(110);
          return e.playBulwarkSlam(195, 0);
        }, 0x535507);
        expect(await sha256Json(snap)).toBe(await sha256Json(direct.snap));
        h.engine.dispose();
      }

      // [Audit R57 3-tier radius rank] Finite <= 0 radiusPx (rank 0) strictly beats non-finite NaN/±Infinity (rank -1) in BOTH orders!
      for (const nonFin of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY] as const) {
        for (const nonPos of [0, -10] as const) {
          for (const hitCount of [0, 7] as const) {
            const direct = captureIsolated((e) => {
              e.setNextVoicePanFromX(420);
              return e.playBulwarkSlam(nonPos, hitCount);
            }, 0x535519);
            const expectedSha = await sha256Json(direct.snap);
            for (const batch of [
              [
                makeBulwarkSlamEvent({ x: 110, radiusPx: nonFin, hitCount }),
                makeBulwarkSlamEvent({ x: 420, radiusPx: nonPos, hitCount }),
              ],
              [
                makeBulwarkSlamEvent({ x: 420, radiusPx: nonPos, hitCount }),
                makeBulwarkSlamEvent({ x: 110, radiusPx: nonFin, hitCount }),
              ],
            ]) {
              const h = createUnlockedHarness({ seed: 0x535519 });
              h.engine.consumeSimEvents(batch);
              const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
              expect(
                await sha256Json(snap),
                `R57 bulwark_slam [${String(nonFin)}, ${nonPos}] h=${hitCount} finite <=0 beats non-finite in both orders`,
              ).toBe(expectedSha);
              h.engine.dispose();
            }
          }
        }
      }

      // Sub-threshold with NaN radius: [radius=195, hitCount=2] beats [radius=NaN, hitCount=5]
      {
        const h = createUnlockedHarness({ seed: 0x535508 });
        h.engine.consumeSimEvents([
          makeBulwarkSlamEvent({ x: 110, radiusPx: 195, hitCount: 2 }),
          makeBulwarkSlamEvent({ x: 420, radiusPx: Number.NaN, hitCount: 5 }),
        ]);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        expect(snap.oscs.length).toBe(2);
        const direct = captureIsolated((e) => {
          e.setNextVoicePanFromX(110);
          return e.playBulwarkSlam(195, 0);
        }, 0x535508);
        expect(await sha256Json(snap)).toBe(await sha256Json(direct.snap));
        h.engine.dispose();
      }

      // Equal hitCount=7: non-finite (-1) and non-positive (0) radiusPx both lose to valid positive radiusPx=70 in BOTH orders
      for (const badRadius of [Number.NaN, Number.POSITIVE_INFINITY, 0, -25] as const) {
        const direct = captureIsolated((e) => {
          e.setNextVoicePanFromX(420);
          return e.playBulwarkSlam(70, 7);
        }, 0x535509);
        const expectedSha = await sha256Json(direct.snap);
        for (const [ord, batch] of [
          [
            'bad-first',
            [
              makeBulwarkSlamEvent({ x: 110, radiusPx: badRadius, hitCount: 7 }),
              makeBulwarkSlamEvent({ x: 420, radiusPx: 70, hitCount: 7 }),
            ],
          ],
          [
            'good-first',
            [
              makeBulwarkSlamEvent({ x: 420, radiusPx: 70, hitCount: 7 }),
              makeBulwarkSlamEvent({ x: 110, radiusPx: badRadius, hitCount: 7 }),
            ],
          ],
        ] as const) {
          const h = createUnlockedHarness({ seed: 0x535509 });
          h.engine.consumeSimEvents(batch);
          const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
          expect(snap.oscs.length).toBe(3);
          expect(await sha256Json(snap), `badRadius=${String(badRadius)} (${ord})`).toBe(expectedSha);
          h.engine.dispose();
        }
      }
    });

    it('preserves bidirectional finite spatial pan x across NaN/valid combinations', async () => {
      // 1. Winning event has x=NaN -> preserves prior non-winner valid x=60
      {
        const h = createUnlockedHarness({ seed: 0x535510 });
        h.engine.consumeSimEvents([
          makeBulwarkSlamEvent({ x: 60, radiusPx: 100, hitCount: 3 }),
          makeBulwarkSlamEvent({ x: Number.NaN, radiusPx: 175, hitCount: 8 }),
        ]);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        expect(snap.oscs.length).toBe(3);
        expect(snap.pans.length).toBe(1);
        expect(snap.pans[0]!).toBeCloseTo(computeSpatialPan(60), 6);
        const direct = captureIsolated((e) => {
          e.setNextVoicePanFromX(60);
          return e.playBulwarkSlam(175, 8);
        }, 0x535510);
        expect(await sha256Json(snap)).toBe(await sha256Json(direct.snap));
        h.engine.dispose();
      }

      // 2. Prior winner has x=NaN -> subsequent non-winner finite x=420 supplies pan
      {
        const h = createUnlockedHarness({ seed: 0x535511 });
        h.engine.consumeSimEvents([
          makeBulwarkSlamEvent({ x: Number.NaN, radiusPx: 175, hitCount: 8 }),
          makeBulwarkSlamEvent({ x: 420, radiusPx: 100, hitCount: 3 }),
        ]);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        expect(snap.oscs.length).toBe(3);
        expect(snap.pans.length).toBe(1);
        expect(snap.pans[0]!).toBeCloseTo(computeSpatialPan(420), 6);
        const direct = captureIsolated((e) => {
          e.setNextVoicePanFromX(420);
          return e.playBulwarkSlam(175, 8);
        }, 0x535511);
        expect(await sha256Json(snap)).toBe(await sha256Json(direct.snap));
        h.engine.dispose();
      }

      // 3. First event radiusPx=NaN (x=50), second wins (radiusPx=175, hitCount=8, x=490) -> promotes x=490
      {
        const h = createUnlockedHarness({ seed: 0x535512 });
        h.engine.consumeSimEvents([
          makeBulwarkSlamEvent({ x: 50, radiusPx: Number.NaN, hitCount: 3 }),
          makeBulwarkSlamEvent({ x: 490, radiusPx: 175, hitCount: 8 }),
        ]);
        expect(h.ctx.oscillators.length).toBe(3);
        expect(h.ctx.panners.length).toBe(1);
        expect(h.ctx.panners[0]!.pan.value).toBeCloseTo(0.65, 5);
        h.engine.dispose();
      }

      // 4. Equal tie with x=NaN first, finite x=160 second -> adopts finite x=160
      {
        const h = createUnlockedHarness({ seed: 0x535513 });
        h.engine.consumeSimEvents([
          makeBulwarkSlamEvent({ x: Number.NaN, radiusPx: 145, hitCount: 7 }),
          makeBulwarkSlamEvent({ x: 160, radiusPx: 145, hitCount: 7 }),
        ]);
        expect(h.ctx.oscillators.length).toBe(3);
        expect(h.ctx.panners.length).toBe(1);
        expect(h.ctx.panners[0]!.pan.value).toBeCloseTo(computeSpatialPan(160), 6);
        h.engine.dispose();
      }

      // 5. Single x=NaN centers pan (0 panners, no throw) while preserving 3-osc resonance
      {
        const h = createUnlockedHarness({ seed: 0x535514 });
        expect(() =>
          h.engine.consumeSimEvents([
            makeBulwarkSlamEvent({ x: Number.NaN, radiusPx: 155, hitCount: 8 }),
          ]),
        ).not.toThrow();
        expect(h.ctx.oscillators.length).toBe(3);
        expect(h.ctx.panners.length).toBe(0);
        h.engine.dispose();
      }
    });

    it('preserves 1-arg playBulwarkSlam spy compatibility and guarantees ZERO stale blkHits leak across throttled, muted, locked, stubbed-spy, voice-cap-full, resetRun(), and dispose()', async () => {
      const expectedBaseline = captureIsolated((e) => e.playBulwarkSlam(145), 0x535590);
      const expectedBaselineSha = await sha256Json(expectedBaseline.snap);

      // (i) Throttled consumeSimEvents batch
      {
        const h = createUnlockedHarness({ seed: 0x535521 });
        expect(h.engine.playBulwarkSlam(145)).toBe(true);
        h.engine.consumeSimEvents([makeBulwarkSlamEvent({ radiusPx: 175, hitCount: 9 })]);
        h.ctx.advanceTime(0.2);
        const oBefore = h.ctx.oscillators.length;
        expect(h.engine.playBulwarkSlam(145)).toBe(true);
        expect(h.ctx.oscillators.length - oBefore, 'throttled batch leaks 0 blkHits').toBe(2);
        h.engine.dispose();
      }

      // (ii) Muted consumeSimEvents batch
      {
        const h = createUnlockedHarness({ seed: 0x535590 });
        h.engine.setMuted(true);
        h.engine.consumeSimEvents([makeBulwarkSlamEvent({ radiusPx: 175, hitCount: 9 })]);
        h.engine.setMuted(false);
        const oBefore = h.ctx.oscillators.length;
        const bBefore = h.ctx.bufferSources.length;
        const pBefore = h.ctx.panners.length;
        expect(h.engine.playBulwarkSlam(145)).toBe(true);
        const snap = sliceVoiceSnapshot(h.ctx, true, oBefore, bBefore, pBefore);
        expect(snap.oscs.length, 'muted batch leaks 0 blkHits').toBe(2);
        expect(await sha256Json(snap)).toBe(expectedBaselineSha);
        h.engine.dispose();
      }

      // (iii) Locked (pre-unlock) consumeSimEvents batch
      {
        const ctx = new MockAudioContext(44100);
        const engine = new ProceduralSoundEngine({ contextFactory: () => ctx, seed: 0x535590 });
        engine.consumeSimEvents([makeBulwarkSlamEvent({ radiusPx: 175, hitCount: 9 })]);
        engine.unlock();
        ctx.markGraphInitialized();
        expect(engine.playBulwarkSlam(145)).toBe(true);
        const snap = sliceVoiceSnapshot(ctx, true, 0, 0, 0);
        expect(snap.oscs.length, 'locked batch leaks 0 blkHits').toBe(2);
        expect(await sha256Json(snap)).toBe(expectedBaselineSha);
        engine.dispose();
      }

      // (iv) Stubbed spy vi.spyOn(engine, 'playBulwarkSlam').mockReturnValue(true) — exact 1-arg call!
      {
        const h = createUnlockedHarness({ seed: 0x535590 });
        const spy = vi.spyOn(h.engine, 'playBulwarkSlam').mockReturnValue(true);
        h.engine.consumeSimEvents([makeBulwarkSlamEvent({ radiusPx: 175, hitCount: 9 })]);
        expect(spy).toHaveBeenCalledTimes(1);
        expect(spy).toHaveBeenCalledWith(175);
        spy.mockRestore();
        expect(h.engine.playBulwarkSlam(145)).toBe(true);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        expect(snap.oscs.length, 'stubbed-spy batch leaks 0 blkHits').toBe(2);
        expect(await sha256Json(snap)).toBe(expectedBaselineSha);
        h.engine.dispose();
      }

      // (v) Voice-cap-full rejection (maxVoices=1 occupied by equal-priority P3 playQuenchCone)
      {
        const h = createUnlockedHarness({ maxVoices: 1, seed: 0x535525 });
        expect(h.engine.playQuenchCone(40)).toBe(true);
        h.engine.consumeSimEvents([makeBulwarkSlamEvent({ radiusPx: 175, hitCount: 9 })]);
        h.ctx.triggerAllEnded();
        h.ctx.advanceTime(0.2);
        const oBefore = h.ctx.oscillators.length;
        expect(h.engine.playBulwarkSlam(145)).toBe(true);
        expect(h.ctx.oscillators.length - oBefore, 'voice-cap-full batch leaks 0 blkHits').toBe(2);
        h.engine.dispose();
      }

      // (vi) resetRun() clears blkHits cleanly
      {
        const h = createUnlockedHarness({ seed: 0x535590 });
        const internal = h.engine as unknown as { blkHits: number };
        internal.blkHits = 9;
        h.engine.resetRun();
        expect(internal.blkHits).toBe(0);
        expect(h.engine.playBulwarkSlam(145)).toBe(true);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        expect(snap.oscs.length, 'resetRun clears blkHits').toBe(2);
        expect(await sha256Json(snap)).toBe(expectedBaselineSha);
        h.engine.dispose();
      }

      // (vii) dispose() clears blkHits cleanly
      {
        const h = createUnlockedHarness({ seed: 0x535526 });
        const internal = h.engine as unknown as { blkHits: number };
        internal.blkHits = 8;
        h.engine.dispose();
        expect(internal.blkHits).toBe(0);
      }

      // (viii) [Audit R60 #5 P2] Throwing spy inside consumeSimEvents clears blkHits in finally
      {
        const h = createUnlockedHarness({ seed: 0x535590 });
        const spy = vi.spyOn(h.engine, 'playBulwarkSlam').mockImplementation(() => {
          throw new Error('simulated bulwark spy error');
        });
        expect(() =>
          h.engine.consumeSimEvents([makeBulwarkSlamEvent({ radiusPx: 175, hitCount: 9 })]),
        ).toThrow('simulated bulwark spy error');
        spy.mockRestore();
        expect((h.engine as unknown as { blkHits: number }).blkHits).toBe(0);
        expect(h.engine.playBulwarkSlam(145)).toBe(true);
        expect(await sha256Json(sliceVoiceSnapshot(h.ctx, true, 0, 0, 0))).toBe(expectedBaselineSha);
        h.engine.dispose();
      }

      // (ix) Direct 2-arg override (hitCount=0) overrides & clears pre-seeded blkHits
      {
        const h = createUnlockedHarness({ seed: 0x535590 });
        const internal = h.engine as unknown as { blkHits: number };
        internal.blkHits = 9;
        expect(h.engine.playBulwarkSlam(145, 0)).toBe(true);
        expect(internal.blkHits).toBe(0);
        expect(await sha256Json(sliceVoiceSnapshot(h.ctx, true, 0, 0, 0))).toBe(expectedBaselineSha);
        h.engine.dispose();
      }

      // (x) Direct muted / throttled / locked playBulwarkSlam clears pre-seeded blkHits before early return
      {
        const h = createUnlockedHarness({ seed: 0x535527 });
        const internal = h.engine as unknown as { blkHits: number };
        h.engine.setMuted(true);
        internal.blkHits = 9;
        expect(h.engine.playBulwarkSlam(145)).toBe(false);
        expect(internal.blkHits).toBe(0);
        h.engine.setMuted(false);
        expect(h.engine.playBulwarkSlam(145)).toBe(true);
        internal.blkHits = 9;
        expect(h.engine.playBulwarkSlam(145)).toBe(false);
        expect(internal.blkHits).toBe(0);
        h.engine.dispose();

        const lockedCtx = new MockAudioContext(44100);
        const lockedEng = new ProceduralSoundEngine({ contextFactory: () => lockedCtx, seed: 0x535528 });
        (lockedEng as unknown as { blkHits: number }).blkHits = 9;
        expect(lockedEng.playBulwarkSlam(145)).toBe(false);
        expect((lockedEng as unknown as { blkHits: number }).blkHits).toBe(0);
        lockedEng.dispose();
      }
    });
  });

  describe('6. Real stepSim + #39 survival-kinetic-bulwark-slam E2E (7 ashers vs 3 ashers inside semicircle)', () => {
    it('emits 3-osc cluster seismic-barrier harmonic shock resonance on real stepSim 7-asher bulwark_slam vs 2-osc baseline on 3-asher bulwark_slam', () => {
      const runRealSimBulwark = (offsets: ReadonlyArray<readonly [number, number]>) => {
        const state = createSimState(53560, {
          turretSpec: {
            ...DEFAULT_TURRET_SPEC,
            damage: 25,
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
        state.tide = 4;
        state.tick = 40;
        expect(applyUpgradeCard(state, 'survival-kinetic-bulwark-slam')).toBe(true);

        const originX = state.turret.x;
        const originY = state.world.defenseLineY;

        for (let i = 0; i < offsets.length; i += 1) {
          const [dx, dy] = offsets[i]!;
          state.ashers.push(
            makeTestAsher({
              id: 300 + i,
              x: originX + dx,
              y: originY + dy,
              hp: 500,
              maxHp: 500,
            }),
          );
        }

        const { ctx, engine } = createUnlockedHarness({ seed: 0x535601 });
        const origPlayBulwark = engine.playBulwarkSlam.bind(engine);
        const captured: { snap: VoiceSnapshot | null; callCount: number } = {
          snap: null,
          callCount: 0,
        };

        vi.spyOn(engine, 'playBulwarkSlam').mockImplementation(
          (radiusPx?: number, hitCount?: number) => {
            const oStart = ctx.oscillators.length;
            const bStart = ctx.bufferSources.length;
            const pStart = ctx.panners.length;
            const played = origPlayBulwark(radiusPx, hitCount);
            captured.callCount += 1;
            captured.snap = sliceVoiceSnapshot(ctx, played, oStart, bStart, pStart);
            return played;
          },
        );

        let slamEv: BulwarkSlamEvent | undefined;
        // Active vent hold requires 21 ticks (0.35s) of holdFire=false with >= 10 barrier
        for (let step = 0; step < 30; step += 1) {
          ctx.advanceTime(FIXED_DT_MS / 1000);
          const evs = stepSim(state, {
            aimX: originX,
            aimY: originY - 120,
            holdFire: false,
          });
          engine.consumeSimEvents(evs);
          const found = evs.find((e): e is BulwarkSlamEvent => e.type === 'bulwark_slam');
          if (found) {
            slamEv = found;
            break;
          }
        }

        engine.dispose();
        return { slamEv, captured };
      };

      // A. Large cluster (7 ashers inside semicircle above defenseLineY) -> hitCount = 7 -> 3-osc resonance
      const cluster7 = runRealSimBulwark([
        [-90, -35],
        [-55, -55],
        [-25, -70],
        [0, -85],
        [25, -70],
        [55, -55],
        [90, -35],
      ]);
      expect(cluster7.slamEv, 'real stepSim 7-asher emits bulwark_slam').toBeDefined();
      expect(cluster7.slamEv!.hitCount).toBe(7);
      expect(cluster7.captured.callCount).toBe(1);
      expect(cluster7.captured.snap).not.toBeNull();
      expect(cluster7.captured.snap!.played).toBe(true);
      expect(cluster7.captured.snap!.oscs.length).toBe(3);
      expect(cluster7.captured.snap!.noises.length).toBe(1);
      expect(cluster7.captured.snap!.oscs[2]!.type).toBe('triangle');
      expect(cluster7.captured.snap!.oscs[2]!.filter?.type).toBe('bandpass');
      expect(
        cluster7.captured.snap!.oscs[2]!.startedAt! -
          cluster7.captured.snap!.oscs[0]!.startedAt!,
      ).toBeCloseTo(0.018, 6);

      // B. Small defensive slam (3 ashers inside semicircle above defenseLineY) -> hitCount = 3 -> 2-osc baseline
      const trio3 = runRealSimBulwark([
        [-45, -50],
        [0, -75],
        [45, -50],
      ]);
      expect(trio3.slamEv, 'real stepSim 3-asher emits bulwark_slam').toBeDefined();
      expect(trio3.slamEv!.hitCount).toBe(3);
      expect(trio3.captured.callCount).toBe(1);
      expect(trio3.captured.snap).not.toBeNull();
      expect(trio3.captured.snap!.played).toBe(true);
      expect(trio3.captured.snap!.oscs.length).toBe(2);
      expect(trio3.captured.snap!.noises.length).toBe(1);
    });
  });

  describe('7. Static zero-GC & terminology hygiene on playBulwarkSlam, consumeSimEvents, resetRun, & dispose', () => {
    it('enforces zero-GC scratch pooling, airtight blkHits clearing, zero template literals / any / for..of, and zero forbidden terminology', () => {
      const soundSrc = readFileSync(resolve(process.cwd(), 'src/audio/soundEngine.ts'), 'utf8');

      const bulwarkBody = extractMethodBody(soundSrc, 'playBulwarkSlam(');
      expect(bulwarkBody).toContain('s.t[3]');
      expect(bulwarkBody).toContain('s.t[2]');
      expect(bulwarkBody).toContain('s.n[1]');

      // blkHits must be cleared BEFORE canSynthesize() and BEFORE prepareVoiceSlot()
      const clearIdx = bulwarkBody.indexOf('this.blkHits = 0;');
      const canSynthIdx = bulwarkBody.indexOf('if (!this.canSynthesize())');
      const slotIdx = bulwarkBody.indexOf('this.prepareVoiceSlot(');
      const pitchIdx = bulwarkBody.indexOf('this.nextPitchFactor(');
      expect(clearIdx).toBeGreaterThan(-1);
      expect(canSynthIdx).toBeGreaterThan(clearIdx);
      expect(slotIdx).toBeGreaterThan(canSynthIdx);
      expect(pitchIdx).toBeGreaterThan(slotIdx);

      expect(bulwarkBody).not.toMatch(/this\.renderVoice\s*\(\s*\[/);
      expect(bulwarkBody).not.toMatch(/this\.renderVoice\s*\([^)]*,\s*\[/);
      expect(bulwarkBody).not.toMatch(/\.push\s*\(\s*\{/);
      expect(bulwarkBody).not.toMatch(/\bfilter\s*:\s*\{/);
      expect(bulwarkBody).not.toContain('`');
      expect(bulwarkBody).not.toMatch(/\bany\b/);
      expect(bulwarkBody).not.toMatch(/\bfor\s*\([^)]*\bof\b/);

      const consumeBody = extractMethodBody(soundSrc, 'consumeSimEvents(');
      expect(consumeBody).toContain('this.blkHits = 0;');
      expect(consumeBody).not.toContain('`');
      expect(consumeBody).not.toMatch(/\bany\b/);
      expect(consumeBody).not.toMatch(/\bfor\s*\([^)]*\bof\b/);
      expect(consumeBody).not.toMatch(/new\s+(?:Array|Set|Map|Object)\b/);

      const resetBody = extractMethodBody(soundSrc, 'resetRun(');
      expect(resetBody).toContain('this.blkHits = 0;');

      const disposeBody = extractMethodBody(soundSrc, 'dispose(');
      expect(disposeBody).toContain('this.blkHits = 0;');

      const forbiddenStandaloneOrZombie = /(?:^|[^a-z])waves?(?:[^a-z]|$)|\bzombies?\b|僵尸/i;
      const forbiddenCamelWave =
        /\b[wW]aves?(?!Shaper)[A-Z0-9_]|[a-z](?<!Periodic)Waves?(?!Shaper)(?![a-z])/;
      expect(forbiddenStandaloneOrZombie.test(soundSrc)).toBe(false);
      expect(forbiddenCamelWave.test(soundSrc)).toBe(false);
    });
  });
});
