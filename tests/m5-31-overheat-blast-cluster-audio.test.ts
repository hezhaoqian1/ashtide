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
  StereoPannerNodeLike,
} from '../src/audio/types.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import {
  DEFAULT_ASHER_SPEC,
  FIXED_DT_MS,
  TURRET_X,
  applyUpgradeCard,
  createSimState,
  stepSim,
  turretDefToCreateSimOptions,
  type Asher,
  type OverheatBlastEvent,
  type SimEvent,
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
    seed: options.seed ?? 0x531001,
  });
  engine.unlock();
  ctx.markGraphInitialized();
  return { ctx, engine };
}

function captureIsolated(
  fn: (engine: ProceduralSoundEngine, ctx: MockAudioContext) => boolean,
  seed = 0x531001,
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
  durationSec = 0.35,
): {
  readonly peakAbs: number;
  readonly rms: number;
  readonly hasNonFinite: boolean;
  readonly midHighBandPower: number;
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

  // Measure power in the 340..1600 Hz mid-high thermal-vent resonance band during [16ms..220ms]
  const winStart = Math.floor(0.016 * sr);
  const winEnd = Math.min(totalSamples, Math.floor(0.22 * sr));
  const winLen = Math.max(16, winEnd - winStart);
  let midHighBandPower = 0;
  for (let f = 340; f <= 1600; f += 60) {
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
    midHighBandPower += (re * re + im * im) / (winLen * winLen);
  }

  return {
    peakAbs,
    rms: Math.sqrt(sumSq / totalSamples),
    hasNonFinite,
    midHighBandPower,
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
    name: `M5-31 熔芯泄爆第 ${tide} 潮`,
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
    y: 740,
    vx: 0,
    vy: 0,
    radius: 14,
    hp: 1000,
    maxHp: 1000,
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

function makeOverheatBlastEvent(
  overrides: Partial<OverheatBlastEvent> = {},
): OverheatBlastEvent {
  return {
    type: 'overheat_blast',
    tick: 10,
    x: TURRET_X,
    y: 820,
    radius: 225,
    hitCount: 4,
    ...overrides,
  };
}

const BASE_OVERHEAT_GAIN = Math.pow(10, -5 / 20);

afterEach(() => {
  vi.restoreAllMocks();
});

describe('M5-31 #04 chassis-overheat-blast large-cluster (hitCount >= 3) thermal-vent resonance audio', () => {
  describe('1. Bit-exact backward compatibility when clusterHitCount is omitted, non-finite, negative, non-numeric, or < 3', () => {
    it('produces 100% SHA-256 bit-identical WebAudio graph & 0 extra PRNG steps for omitted/0/1/2/2.9/2.9999/-5/NaN/±Inf/non-numeric', async () => {
      const baseline = captureIsolated((e) => e.playOverheatBlast(), 0x531101);
      expect(baseline.snap.played).toBe(true);
      expect(baseline.snap.oscs.length).toBe(1);
      expect(baseline.snap.noises.length).toBe(1);
      expect(baseline.snap.pans.length).toBe(0);
      const baselineSha = await sha256Json(baseline.snap);

      // Capture follow-up PRNG state after 0-arg baseline call
      const baseChain = createUnlockedHarness({ seed: 0x531101 });
      expect(baseChain.engine.playOverheatBlast()).toBe(true);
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
        { label: '2.9', arg: 2.9 },
        { label: '2.9999', arg: 2.9999 },
        { label: '-5', arg: -5 },
        { label: 'NaN', arg: Number.NaN },
        { label: '+Infinity', arg: Number.POSITIVE_INFINITY },
        { label: '-Infinity', arg: Number.NEGATIVE_INFINITY },
        { label: '"5" as number', arg: '5' as unknown as number },
      ];

      for (const tc of nonClusterInputs) {
        const res = captureIsolated((e) => e.playOverheatBlast(tc.arg), 0x531101);
        expect(res.snap.played, tc.label).toBe(true);
        expect(res.snap.oscs.length, `${tc.label} osc count`).toBe(1);
        expect(res.snap.noises.length, `${tc.label} noise count`).toBe(1);
        expect(res.snap.pans.length, `${tc.label} centered pan`).toBe(0);
        expect(await sha256Json(res.snap), `${tc.label} SHA-256 parity`).toBe(baselineSha);

        const chain = createUnlockedHarness({ seed: 0x531101 });
        expect(chain.engine.playOverheatBlast(tc.arg), `${tc.label} chain`).toBe(true);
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
  });

  describe('2. Large-cluster (clusterHitCount >= 3) staggered bandpass triangle thermal-vent resonance, escalation, plateau, & PRNG parity', () => {
    it('appends exact +1 staggered (+16ms) bandpass-filtered triangle resonance while keeping baseline tone[0] & noise[0] 100% SHA-256 identical', async () => {
      const base = captureIsolated((e) => e.playOverheatBlast(), 0x531201);
      const cluster = captureIsolated((e) => e.playOverheatBlast(3), 0x531201);

      expect(cluster.snap.played).toBe(true);
      expect(cluster.snap.oscs.length).toBe(2);
      expect(cluster.snap.noises.length).toBe(1);
      expect(cluster.snap.pans.length).toBe(0);

      // Baseline tone[0] and noise[0] remain 100% SHA-256 bit-identical
      expect(await sha256Json(cluster.snap.oscs.slice(0, 1))).toBe(
        await sha256Json(base.snap.oscs),
      );
      expect(await sha256Json(cluster.snap.noises)).toBe(await sha256Json(base.snap.noises));

      const resOsc = cluster.snap.oscs[1]!;
      expect(resOsc.type).toBe('triangle');
      expect(resOsc.startedAt).toBeCloseTo(1.0 + 0.016, 6);
      expect(resOsc.freqOps.length).toBe(2);
      // At clusterHitCount = 3 (clusterTier = 0): 420 -> 175 Hz
      expect(resOsc.freqOps[0]!.value).toBeCloseTo(420, 6);
      expect(resOsc.freqOps[1]!.value).toBeCloseTo(175, 6);
      expect(resOsc.freqOps[1]!.value).toBeLessThan(resOsc.freqOps[0]!.value);

      // Bandpass filter Q = 2.8 sweeping 760 -> 320 Hz (strictly < 2400 Hz)
      expect(resOsc.filter).not.toBeNull();
      expect(resOsc.filter!.type).toBe('bandpass');
      expect(resOsc.filter!.qOps[0]!.value).toBeCloseTo(2.8, 6);
      expect(resOsc.filter!.freqOps[0]!.value).toBeCloseTo(760, 6);
      expect(resOsc.filter!.freqOps[1]!.value).toBeCloseTo(320, 6);
      expect(resOsc.filter!.freqOps[0]!.value).toBeLessThan(2400);
      expect(resOsc.filter!.freqOps[1]!.value).toBeLessThan(2400);

      // Clean ADR envelope with 3ms attack, 5ms tail fade-to-zero, bounded gain
      const gOps = resOsc.gainOps!;
      expect(gOps.length).toBe(4);
      expect(gOps[0]!.op).toBe('set');
      expect(gOps[0]!.value).toBe(0);
      expect(gOps[0]!.time).toBeCloseTo(1.016, 6);
      expect(gOps[1]!.op).toBe('lin');
      expect(gOps[1]!.value).toBeCloseTo(BASE_OVERHEAT_GAIN * 0.34, 6);
      expect(gOps[1]!.time - gOps[0]!.time).toBeCloseTo(0.003, 6);
      expect(gOps[2]!.op).toBe('exp');
      expect(gOps[2]!.value).toBeGreaterThanOrEqual(0.0001);
      expect(gOps[3]!.op).toBe('lin');
      expect(gOps[3]!.value).toBe(0);
      expect(gOps[3]!.time - gOps[2]!.time).toBeCloseTo(0.005, 5);
      expect(getDurationFromOps(gOps)).toBeCloseTo(0.21, 6);
    });

    it('escalates strictly across hitCount 3 < 4 < 5 < 6, truncates fractional hits (3.9 === 3), and clamps plateau (6 === 10 === Number.MAX_VALUE)', async () => {
      const tiers = [3, 4, 5, 6] as const;
      const snaps = tiers.map(
        (hits) => captureIsolated((e) => e.playOverheatBlast(hits), 0x531202).snap,
      );

      let prevStartHz = 0;
      let prevEndHz = 0;
      let prevFltStartHz = 0;
      let prevFltEndHz = 0;
      let prevDur = 0;
      let prevPeakGain = 0;

      for (let i = 0; i < tiers.length; i += 1) {
        const clusterTier = i;
        const snap = snaps[i]!;
        expect(snap.oscs.length).toBe(2);
        expect(snap.noises.length).toBe(1);
        expect(snap.pans.length).toBe(0);

        const osc1 = snap.oscs[1]!;
        const startHz = osc1.freqOps[0]!.value;
        const endHz = osc1.freqOps[1]!.value;
        const fltStartHz = osc1.filter!.freqOps[0]!.value;
        const fltEndHz = osc1.filter!.freqOps[1]!.value;
        const dur = getDurationFromOps(osc1.gainOps);
        const peakGain = getPeakGainFromOps(osc1.gainOps);

        expect(startHz).toBeCloseTo(420 + clusterTier * 48, 6);
        expect(endHz).toBeCloseTo(175 + clusterTier * 22, 6);
        expect(fltStartHz).toBeCloseTo(760 + clusterTier * 110, 6);
        expect(fltEndHz).toBeCloseTo(320 + clusterTier * 45, 6);
        expect(dur).toBeCloseTo(0.21 + clusterTier * 0.025, 6);
        expect(peakGain).toBeCloseTo(BASE_OVERHEAT_GAIN * (0.34 + clusterTier * 0.055), 6);
        expect(fltStartHz).toBeLessThan(2400);
        expect(fltEndHz).toBeLessThan(2400);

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
        await sha256Json(captureIsolated((e) => e.playOverheatBlast(3.9), 0x531202).snap),
      ).toBe(await sha256Json(snaps[0]!));
      expect(
        await sha256Json(captureIsolated((e) => e.playOverheatBlast(4.7), 0x531202).snap),
      ).toBe(await sha256Json(snaps[1]!));
      expect(
        await sha256Json(captureIsolated((e) => e.playOverheatBlast(5.99), 0x531202).snap),
      ).toBe(await sha256Json(snaps[2]!));

      // Plateau clamp: 6 === 7 === 10 === 99 === 1e308 === Number.MAX_VALUE
      const tierMaxSha = await sha256Json(snaps[3]!);
      for (const highHits of [7, 10, 99, 1e308, Number.MAX_VALUE]) {
        const highSnap = captureIsolated((e) => e.playOverheatBlast(highHits), 0x531202).snap;
        expect(highSnap.oscs.length, `hits=${highHits}`).toBe(2);
        expect(await sha256Json(highSnap), `plateau hits=${highHits}`).toBe(tierMaxSha);
      }
    });

    it('consumes ZERO extra PRNG steps vs baseline and leaks ZERO stale scratch into subsequent voices', async () => {
      const runSeq = async (firstHits: number) => {
        const h = createUnlockedHarness({ seed: 0x531203 });
        expect(h.engine.playOverheatBlast(firstHits)).toBe(true);
        h.ctx.advanceTime(0.15);

        const o1 = h.ctx.oscillators.length;
        const b1 = h.ctx.bufferSources.length;
        const p1 = h.ctx.panners.length;
        const pFollowBlast = h.engine.playOverheatBlast();
        const followBlastSnap = sliceVoiceSnapshot(h.ctx, pFollowBlast, o1, b1, p1);

        // playOverheat(true) writes unfiltered tone at scratch slot 1 -> verifies ZERO stale filter bleed from slot 1
        h.ctx.advanceTime(0.15);
        const o2 = h.ctx.oscillators.length;
        const b2 = h.ctx.bufferSources.length;
        const p2 = h.ctx.panners.length;
        const pFollowOverheat = h.engine.playOverheat(true);
        const followOverheatSnap = sliceVoiceSnapshot(h.ctx, pFollowOverheat, o2, b2, p2);

        // playFire('ridgebreaker') consumes PRNG pitch jitter -> verifies ZERO PRNG drift
        h.ctx.advanceTime(0.15);
        const o3 = h.ctx.oscillators.length;
        const b3 = h.ctx.bufferSources.length;
        const p3 = h.ctx.panners.length;
        const pFollowFire = h.engine.playFire('ridgebreaker');
        const followFireSnap = sliceVoiceSnapshot(h.ctx, pFollowFire, o3, b3, p3);

        h.engine.dispose();
        return {
          followBlastSha: await sha256Json(followBlastSnap),
          followBlastOscCount: followBlastSnap.oscs.length,
          followOverheatSha: await sha256Json(followOverheatSnap),
          followOverheatSlot1HasFilter: followOverheatSnap.oscs[1]!.filter !== null,
          followFireSha: await sha256Json(followFireSnap),
        };
      };

      const baseSeq = await runSeq(0);
      expect(baseSeq.followBlastOscCount).toBe(1);
      expect(baseSeq.followOverheatSlot1HasFilter).toBe(false);

      for (const hits of [3, 4, 5, 6, 20]) {
        const clSeq = await runSeq(hits);
        expect(clSeq.followBlastOscCount, `hits=${hits} follow blast oscs`).toBe(1);
        expect(clSeq.followBlastSha, `hits=${hits} follow blast SHA-256`).toBe(
          baseSeq.followBlastSha,
        );
        expect(
          clSeq.followOverheatSlot1HasFilter,
          `hits=${hits} no slot1 filter bleed`,
        ).toBe(false);
        expect(clSeq.followOverheatSha, `hits=${hits} follow overheat SHA-256`).toBe(
          baseSeq.followOverheatSha,
        );
        expect(clSeq.followFireSha, `hits=${hits} follow fire PRNG SHA-256`).toBe(
          baseSeq.followFireSha,
        );
      }
    });
  });

  describe('3. Offline PCM peak (< 0.95), 0 NaN, mid-high spectral lift, & 8000 Hz Nyquist safety', () => {
    it('renders bounded offline PCM (< 0.95 peak, 0 NaN) at hitCount = 3, 6, 12 with clear mid-high spectral lift over baseline', () => {
      const base = createUnlockedHarness({ seed: 0x531301 });
      expect(base.engine.playOverheatBlast()).toBe(true);
      const basePcm = renderVoiceOffline(base.ctx, 1.0);
      base.engine.dispose();
      expect(basePcm.hasNonFinite).toBe(false);
      expect(basePcm.peakAbs).toBeGreaterThan(0.2);
      expect(basePcm.peakAbs).toBeLessThan(0.95);

      let prevPower = basePcm.midHighBandPower;
      for (const hits of [3, 6] as const) {
        const cl = createUnlockedHarness({ seed: 0x531301 });
        expect(cl.engine.playOverheatBlast(hits)).toBe(true);
        const clPcm = renderVoiceOffline(cl.ctx, 1.0);
        cl.engine.dispose();
        expect(clPcm.hasNonFinite, `hits=${hits} 0 NaN`).toBe(false);
        expect(clPcm.peakAbs, `hits=${hits} peak < 0.95`).toBeLessThan(0.95);
        expect(clPcm.midHighBandPower, `hits=${hits} mid-high lift`).toBeGreaterThan(prevPower);
        prevPower = clPcm.midHighBandPower;
      }

      const overMax = createUnlockedHarness({ seed: 0x531301 });
      expect(overMax.engine.playOverheatBlast(12)).toBe(true);
      const overMaxPcm = renderVoiceOffline(overMax.ctx, 1.0);
      overMax.engine.dispose();
      expect(overMaxPcm.hasNonFinite).toBe(false);
      expect(overMaxPcm.peakAbs).toBeLessThan(0.95);
      expect(overMaxPcm.midHighBandPower).toBeGreaterThan(basePcm.midHighBandPower);
    });

    it('stays strictly below 4000 Hz Nyquist at 8000 Hz sampleRate (resonance filter < 2400 Hz) with clean offline PCM', () => {
      for (const hits of [0, 3, 6] as const) {
        const h = createUnlockedHarness({ seed: 0x531302, sampleRate: 8000 });
        expect(h.engine.playOverheatBlast(hits)).toBe(true);
        expect(h.ctx.oscillators.length).toBe(hits >= 3 ? 2 : 1);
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

        if (hits >= 3) {
          const resFlt = getConnectedFilter(h.ctx.oscillators[1]!);
          expect(resFlt).not.toBeNull();
          for (const op of resFlt!.frequency.ops) {
            expect(op.value).toBeLessThan(2400);
          }
        }

        const pcm = renderVoiceOffline(h.ctx, 1.0);
        expect(pcm.hasNonFinite, `8kHz hits=${hits} 0 NaN`).toBe(false);
        expect(pcm.peakAbs, `8kHz hits=${hits} peak < 0.95`).toBeLessThan(0.95);
        h.engine.dispose();
      }
    });
  });

  describe('4. Priority-3 voice cap, fail-closed guards, centered pan, & dispose() zero leaks', () => {
    it('fails closed with 0 nodes when locked, muted, masterVolume=0, suspended, or disposed, forces centered pan (0 panners), and dispose() disconnects 100% idempotently', () => {
      const ctx = new MockAudioContext(44100);
      const engine = new ProceduralSoundEngine({ contextFactory: () => ctx, seed: 0x531401 });

      // 1. Pre-unlock (locked)
      expect(engine.playOverheatBlast(5)).toBe(false);
      expect(ctx.allVoiceNodes.length).toBe(0);

      // 2. Muted
      engine.unlock();
      ctx.markGraphInitialized();
      engine.setMuted(true);
      expect(engine.playOverheatBlast(5)).toBe(false);
      expect(ctx.allVoiceNodes.length).toBe(0);

      // 3. masterVolume === 0
      engine.setMuted(false);
      engine.setMasterVolume(0);
      expect(engine.playOverheatBlast(6)).toBe(false);
      expect(ctx.allVoiceNodes.length).toBe(0);

      // 4. Suspended AudioContext
      engine.setMasterVolume(1);
      ctx.state = 'suspended';
      expect(engine.playOverheatBlast(4)).toBe(false);
      expect(ctx.allVoiceNodes.length).toBe(0);

      // 5. Running + forces centered pan (0 panners even after setNextVoicePan(-0.65))
      ctx.state = 'running';
      engine.setNextVoicePan(-0.65);
      expect(engine.playOverheatBlast(5)).toBe(true);
      expect(ctx.oscillators.length).toBe(2);
      expect(ctx.bufferSources.length).toBe(1);
      expect(ctx.panners.length).toBe(0);
      expect(engine.getTelemetry().activeVoices).toBe(1);

      // 6. dispose() stops & disconnects 100% of nodes idempotently
      engine.dispose();
      expect(engine.getTelemetry().activeVoices).toBe(0);
      for (const node of ctx.allVoiceNodes) {
        expect(node.disconnectCount).toBeGreaterThanOrEqual(1);
      }
      const afterDispose = ctx.allVoiceNodes.length;
      expect(engine.playOverheatBlast(6)).toBe(false);
      expect(ctx.allVoiceNodes.length).toBe(afterDispose);
      expect(() => engine.dispose()).not.toThrow();
      expect(engine.playOverheatBlast(3)).toBe(false);
      expect(ctx.allVoiceNodes.length).toBe(afterDispose);
    });

    it('keeps activeVoices within MAX_VOICES under Priority-3 cluster blast storm, preempts lower priority cleanly, and releases to 0', () => {
      const h = createUnlockedHarness({ seed: 0x531402 });
      // Fill with Priority-1 fire voices first, then burst Priority-3 cluster blasts
      for (let i = 0; i < MAX_VOICES; i += 1) {
        h.ctx.advanceTime(0.06);
        h.engine.playFire('ridgebreaker');
      }
      for (let i = 0; i < MAX_VOICES + 8; i += 1) {
        h.ctx.advanceTime(0.01);
        const ok = h.engine.playOverheatBlast(3 + (i % 4));
        expect(h.engine.getTelemetry().activeVoices).toBeLessThanOrEqual(MAX_VOICES);
        if (i < MAX_VOICES) {
          expect(ok).toBe(true);
        }
      }
      h.ctx.triggerAllEnded();
      expect(h.engine.getTelemetry().activeVoices).toBe(0);
      for (const node of h.ctx.allVoiceNodes) {
        expect(node.disconnectCount).toBeGreaterThanOrEqual(1);
      }
      h.engine.dispose();
    });
  });

  describe('5. Zero-GC same-batch consumeSimEvents() coalescing & centered pan preservation', () => {
    it('routes single cluster (>=3) and small (<=2) overheat_blast events with exact SHA-256 parity vs direct calls and 0 panners', async () => {
      // Cluster event (hitCount=5, off-center x=110 -> still centered pan!)
      {
        const h = createUnlockedHarness({ seed: 0x531501 });
        h.engine.consumeSimEvents([makeOverheatBlastEvent({ x: 110, radius: 225, hitCount: 5 })]);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        expect(snap.oscs.length).toBe(2);
        expect(snap.noises.length).toBe(1);
        expect(snap.pans.length).toBe(0);

        const direct = captureIsolated((e) => e.playOverheatBlast(5), 0x531501);
        expect(await sha256Json(snap)).toBe(await sha256Json(direct.snap));
        h.engine.dispose();
      }

      // Small/below-threshold event (hitCount=2, off-center x=430 -> 1-osc baseline, centered pan!)
      {
        const h = createUnlockedHarness({ seed: 0x531501 });
        h.engine.consumeSimEvents([makeOverheatBlastEvent({ x: 430, radius: 225, hitCount: 2 })]);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        expect(snap.oscs.length).toBe(1);
        expect(snap.noises.length).toBe(1);
        expect(snap.pans.length).toBe(0);

        const direct = captureIsolated((e) => e.playOverheatBlast(), 0x531501);
        expect(await sha256Json(snap)).toBe(await sha256Json(direct.snap));
        h.engine.dispose();
      }
    });

    it('coalesces multiple same-batch overheat_blast events into ONE voice ranked strictly by effective acoustic cluster tier (0 for <3, 3..6 for >=3) with exact SHA-256 parity in both orders', async () => {
      const directBaselineSha = await sha256Json(
        captureIsolated((e) => e.playOverheatBlast(), 0x531503).snap,
      );
      const directTier4Sha = await sha256Json(
        captureIsolated((e) => e.playOverheatBlast(4), 0x531502).snap,
      );
      const directTier6Sha = await sha256Json(
        captureIsolated((e) => e.playOverheatBlast(6), 0x531504).snap,
      );

      // A. [r=90, h=4] beats [r=180, h=2] in BOTH orders (tier 4 > tier 0)
      for (const batch of [
        [
          makeOverheatBlastEvent({ radius: 180, hitCount: 2 }),
          makeOverheatBlastEvent({ radius: 90, hitCount: 4 }),
        ],
        [
          makeOverheatBlastEvent({ radius: 90, hitCount: 4 }),
          makeOverheatBlastEvent({ radius: 180, hitCount: 2 }),
        ],
      ] as const) {
        const h = createUnlockedHarness({ seed: 0x531502 });
        const spy = vi.spyOn(h.engine, 'playOverheatBlast');
        h.engine.consumeSimEvents(batch);
        expect(spy).toHaveBeenCalledTimes(1);
        expect(spy).toHaveBeenCalledWith(4);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        expect(snap.oscs.length).toBe(2);
        expect(snap.pans.length).toBe(0);
        expect(h.engine.getTelemetry().throttledCount).toBe(0);
        expect(await sha256Json(snap)).toBe(directTier4Sha);
        h.engine.dispose();
      }

      // B. Sub-threshold tie: [r=180, h=1] vs [r=90, h=2] -> exact acoustic tier 0 & SHA-256 baseline parity in BOTH orders
      for (const batch of [
        [
          makeOverheatBlastEvent({ radius: 180, hitCount: 1 }),
          makeOverheatBlastEvent({ radius: 90, hitCount: 2 }),
        ],
        [
          makeOverheatBlastEvent({ radius: 90, hitCount: 2 }),
          makeOverheatBlastEvent({ radius: 180, hitCount: 1 }),
        ],
      ] as const) {
        const h = createUnlockedHarness({ seed: 0x531503 });
        const spy = vi.spyOn(h.engine, 'playOverheatBlast');
        h.engine.consumeSimEvents(batch);
        expect(spy).toHaveBeenCalledTimes(1);
        expect(spy).toHaveBeenCalledWith(0);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        expect(snap.oscs.length).toBe(1);
        expect(snap.pans.length).toBe(0);
        expect(await sha256Json(snap)).toBe(directBaselineSha);
        h.engine.dispose();
      }

      // C. Plateau tie: [r=180, h=6] vs [r=90, h=9] -> exact acoustic tier 6 & SHA-256 parity in BOTH orders
      for (const batch of [
        [
          makeOverheatBlastEvent({ radius: 180, hitCount: 6 }),
          makeOverheatBlastEvent({ radius: 90, hitCount: 9 }),
        ],
        [
          makeOverheatBlastEvent({ radius: 90, hitCount: 9 }),
          makeOverheatBlastEvent({ radius: 180, hitCount: 6 }),
        ],
      ] as const) {
        const h = createUnlockedHarness({ seed: 0x531504 });
        const spy = vi.spyOn(h.engine, 'playOverheatBlast');
        h.engine.consumeSimEvents(batch);
        expect(spy).toHaveBeenCalledTimes(1);
        expect(spy).toHaveBeenCalledWith(6);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        expect(snap.oscs.length).toBe(2);
        expect(snap.pans.length).toBe(0);
        expect(await sha256Json(snap)).toBe(directTier6Sha);
        h.engine.dispose();
      }
    });

    it('handles fractional truncation (3.9 vs 3.1; 3.1 vs 2.9), NaN/missing hitCount, malformed radius (NaN/0/-25/+Inf), and centered pan after spatial hit with exact SHA-256 parity in both orders', async () => {
      // Fractional tie: 3.9 vs 3.1 both truncate to tier 3 -> single voice, exact tier 3 & SHA-256 parity in BOTH orders
      const directFracTieSha = await sha256Json(
        captureIsolated((e) => e.playOverheatBlast(3), 0x531505).snap,
      );
      for (const batch of [
        [
          makeOverheatBlastEvent({ radius: 90, hitCount: 3.9 }),
          makeOverheatBlastEvent({ radius: 160, hitCount: 3.1 }),
        ],
        [
          makeOverheatBlastEvent({ radius: 160, hitCount: 3.1 }),
          makeOverheatBlastEvent({ radius: 90, hitCount: 3.9 }),
        ],
      ] as const) {
        const h = createUnlockedHarness({ seed: 0x531505 });
        const spy = vi.spyOn(h.engine, 'playOverheatBlast');
        h.engine.consumeSimEvents(batch);
        expect(spy).toHaveBeenCalledTimes(1);
        expect(spy).toHaveBeenCalledWith(3);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        expect(snap.oscs.length).toBe(2);
        expect(snap.pans.length).toBe(0);
        expect(await sha256Json(snap)).toBe(directFracTieSha);
        h.engine.dispose();
      }

      // Fractional boundary: 3.1 (tier 3) beats 2.9 (tier 0) in BOTH orders with exact SHA-256 parity
      const directFracBoundSha = await sha256Json(
        captureIsolated((e) => e.playOverheatBlast(3), 0x531506).snap,
      );
      for (const batch of [
        [
          makeOverheatBlastEvent({ radius: 220, hitCount: 2.9 }),
          makeOverheatBlastEvent({ radius: 80, hitCount: 3.1 }),
        ],
        [
          makeOverheatBlastEvent({ radius: 80, hitCount: 3.1 }),
          makeOverheatBlastEvent({ radius: 220, hitCount: 2.9 }),
        ],
      ] as const) {
        const h = createUnlockedHarness({ seed: 0x531506 });
        const spy = vi.spyOn(h.engine, 'playOverheatBlast');
        h.engine.consumeSimEvents(batch);
        expect(spy).toHaveBeenCalledTimes(1);
        expect(spy).toHaveBeenCalledWith(3);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        expect(snap.oscs.length).toBe(2);
        expect(snap.pans.length).toBe(0);
        expect(await sha256Json(snap)).toBe(directFracBoundSha);
        h.engine.dispose();
      }

      // NaN / missing hitCount -> exact acoustic tier 0 (baseline SHA-256 parity) in BOTH orders, loses to hitCount = 3 (tier 3 SHA-256 parity) in BOTH orders
      {
        const missingHitEv = {
          type: 'overheat_blast',
          tick: 10,
          x: 110,
          y: 820,
          radius: 180,
        } as unknown as OverheatBlastEvent;
        const directBase0Sha = await sha256Json(
          captureIsolated((e) => e.playOverheatBlast(), 0x531507).snap,
        );
        const directTier3Sha = await sha256Json(
          captureIsolated((e) => e.playOverheatBlast(3), 0x531508).snap,
        );

        for (const batch of [
          [missingHitEv, makeOverheatBlastEvent({ radius: 120, hitCount: Number.NaN })],
          [makeOverheatBlastEvent({ radius: 120, hitCount: Number.NaN }), missingHitEv],
        ] as const) {
          const h1 = createUnlockedHarness({ seed: 0x531507 });
          const spy1 = vi.spyOn(h1.engine, 'playOverheatBlast');
          h1.engine.consumeSimEvents(batch);
          expect(spy1).toHaveBeenCalledTimes(1);
          expect(spy1).toHaveBeenCalledWith(0);
          const snap1 = sliceVoiceSnapshot(h1.ctx, true, 0, 0, 0);
          expect(snap1.oscs.length).toBe(1);
          expect(snap1.pans.length).toBe(0);
          expect(await sha256Json(snap1)).toBe(directBase0Sha);
          h1.engine.dispose();
        }

        for (const batch of [
          [
            missingHitEv,
            makeOverheatBlastEvent({ radius: 90, hitCount: Number.NaN }),
            makeOverheatBlastEvent({ radius: 60, hitCount: 3 }),
          ],
          [
            makeOverheatBlastEvent({ radius: 60, hitCount: 3 }),
            makeOverheatBlastEvent({ radius: 90, hitCount: Number.NaN }),
            missingHitEv,
          ],
        ] as const) {
          const h2 = createUnlockedHarness({ seed: 0x531508 });
          const spy2 = vi.spyOn(h2.engine, 'playOverheatBlast');
          h2.engine.consumeSimEvents(batch);
          expect(spy2).toHaveBeenCalledTimes(1);
          expect(spy2).toHaveBeenCalledWith(3);
          const snap2 = sliceVoiceSnapshot(h2.ctx, true, 0, 0, 0);
          expect(snap2.oscs.length).toBe(2);
          expect(snap2.pans.length).toBe(0);
          expect(await sha256Json(snap2)).toBe(directTier3Sha);
          h2.engine.dispose();
        }
      }

      // Malformed radius (NaN / 0 / -25 / +Infinity) never crashes or alters synthesized output in BOTH orders (sub-threshold tier 0, mid tier 4, plateau tier 6)
      const directBadRadTier0Sha = await sha256Json(
        captureIsolated((e) => e.playOverheatBlast(), 0x531509).snap,
      );
      const directBadRadTier4Sha = await sha256Json(
        captureIsolated((e) => e.playOverheatBlast(4), 0x531509).snap,
      );
      const directBadRadTier6Sha = await sha256Json(
        captureIsolated((e) => e.playOverheatBlast(6), 0x531509).snap,
      );
      for (const badRadius of [Number.NaN, 0, -25, Number.POSITIVE_INFINITY] as const) {
        // Plateau tie with malformed radius in BOTH orders -> exact acoustic tier 6 & SHA-256 parity
        for (const batch of [
          [
            makeOverheatBlastEvent({ radius: badRadius, hitCount: 9 }),
            makeOverheatBlastEvent({ radius: 40, hitCount: 6 }),
          ],
          [
            makeOverheatBlastEvent({ radius: 40, hitCount: 6 }),
            makeOverheatBlastEvent({ radius: badRadius, hitCount: 9 }),
          ],
        ] as const) {
          const h = createUnlockedHarness({ seed: 0x531509 });
          const spy = vi.spyOn(h.engine, 'playOverheatBlast');
          h.engine.consumeSimEvents(batch);
          expect(spy, `plateau badRadius=${String(badRadius)}`).toHaveBeenCalledTimes(1);
          expect(spy, `plateau badRadius=${String(badRadius)} tier`).toHaveBeenCalledWith(6);
          const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
          expect(snap.oscs.length).toBe(2);
          expect(snap.pans.length).toBe(0);
          expect(await sha256Json(snap), `plateau badRadius=${String(badRadius)} SHA-256`).toBe(
            directBadRadTier6Sha,
          );
          h.engine.dispose();
        }

        // Sub-threshold tie with malformed radius in BOTH orders -> exact acoustic tier 0 & SHA-256 parity
        for (const batch of [
          [
            makeOverheatBlastEvent({ radius: badRadius, hitCount: 2 }),
            makeOverheatBlastEvent({ radius: 40, hitCount: 1 }),
          ],
          [
            makeOverheatBlastEvent({ radius: 40, hitCount: 1 }),
            makeOverheatBlastEvent({ radius: badRadius, hitCount: 2 }),
          ],
        ] as const) {
          const h = createUnlockedHarness({ seed: 0x531509 });
          const spy = vi.spyOn(h.engine, 'playOverheatBlast');
          h.engine.consumeSimEvents(batch);
          expect(spy, `sub-threshold badRadius=${String(badRadius)}`).toHaveBeenCalledTimes(1);
          expect(spy, `sub-threshold badRadius=${String(badRadius)} tier`).toHaveBeenCalledWith(0);
          const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
          expect(snap.oscs.length).toBe(1);
          expect(snap.pans.length).toBe(0);
          expect(
            await sha256Json(snap),
            `sub-threshold badRadius=${String(badRadius)} SHA-256`,
          ).toBe(directBadRadTier0Sha);
          h.engine.dispose();
        }

        // Solo event with malformed radius -> exact acoustic tier 4 & SHA-256 parity
        {
          const h = createUnlockedHarness({ seed: 0x531509 });
          const spy = vi.spyOn(h.engine, 'playOverheatBlast');
          h.engine.consumeSimEvents([makeOverheatBlastEvent({ radius: badRadius, hitCount: 4 })]);
          expect(spy, `solo badRadius=${String(badRadius)}`).toHaveBeenCalledTimes(1);
          expect(spy, `solo badRadius=${String(badRadius)} tier`).toHaveBeenCalledWith(4);
          const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
          expect(snap.oscs.length).toBe(2);
          expect(snap.pans.length).toBe(0);
          expect(await sha256Json(snap), `solo badRadius=${String(badRadius)} SHA-256`).toBe(
            directBadRadTier4Sha,
          );
          h.engine.dispose();
        }
      }

      // Centered pan preserved even when spatial off-center hit precedes overheat_blast in same batch
      {
        const h = createUnlockedHarness({ seed: 0x531510 });
        const origPlay = h.engine.playOverheatBlast.bind(h.engine);
        let blastPanCount = -1;
        let blastOscCount = -1;
        vi.spyOn(h.engine, 'playOverheatBlast').mockImplementation(
          (clusterHitCount?: number) => {
            const pStart = h.ctx.panners.length;
            const oStart = h.ctx.oscillators.length;
            const ok = origPlay(clusterHitCount);
            blastPanCount = h.ctx.panners.length - pStart;
            blastOscCount = h.ctx.oscillators.length - oStart;
            return ok;
          },
        );
        const batch: readonly SimEvent[] = [
          {
            type: 'hit',
            tick: 10,
            targetId: 1,
            x: 80,
            y: 400,
            damage: 30,
            isCrit: false,
            shieldDamage: 0,
            hpDamage: 30,
            armorMitigated: 0,
            hardness: 0.2,
            piercedCount: 0,
            flashMs: 80,
            angle: -Math.PI / 2,
          },
          makeOverheatBlastEvent({ x: 460, radius: 225, hitCount: 5 }),
        ];
        h.engine.consumeSimEvents(batch);
        expect(blastOscCount).toBe(2);
        expect(blastPanCount).toBe(0);
        h.engine.dispose();
      }
    });
  });

  describe('6. Real stepSim + #04 chassis-overheat-blast E2E (hitCount >= 4 cluster vs hitCount <= 2 baseline)', () => {
    it('emits 2-osc cluster thermal-vent resonance on real stepSim #04 4-target overheat_blast vs 1-osc baseline on 2-target overheat_blast', () => {
      const runRealSimOverheatBlast = (targetXs: readonly number[]) => {
        const baseOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker);
        const state = createSimState(53160, {
          ...baseOpts,
          enableUpgrades: false,
          tideProvider: makeEmptyTideProvider(),
        });
        keepCombatOpen(state);
        expect(applyUpgradeCard(state, 'chassis-overheat-blast')).toBe(true);

        // Place targets tightly inside #04 overheat_blast radius near defense line, away from aim ray (60, 120)
        const targetY = state.world.defenseLineY - 70;
        for (let i = 0; i < targetXs.length; i += 1) {
          state.ashers.push(
            makeTestAsher({
              id: 200 + i,
              x: targetXs[i]!,
              y: targetY,
              hp: 1000,
              maxHp: 1000,
            }),
          );
        }

        // Push heat to brink of overheat so the next shot triggers overheat + overheat_blast
        state.turret.heat = state.turret.spec.maxHeat - 1;

        const { ctx, engine } = createUnlockedHarness({ seed: 0x531601 });
        const origPlay = engine.playOverheatBlast.bind(engine);
        const captured: { snap: VoiceSnapshot | null; callCount: number; receivedHits: number | undefined } = {
          snap: null,
          callCount: 0,
          receivedHits: undefined,
        };

        vi.spyOn(engine, 'playOverheatBlast').mockImplementation(
          (clusterHitCount?: number) => {
            const oStart = ctx.oscillators.length;
            const bStart = ctx.bufferSources.length;
            const pStart = ctx.panners.length;
            const played = origPlay(clusterHitCount);
            captured.callCount += 1;
            captured.receivedHits = clusterHitCount;
            captured.snap = sliceVoiceSnapshot(ctx, played, oStart, bStart, pStart);
            return played;
          },
        );

        let blastEv: OverheatBlastEvent | undefined;
        for (let step = 0; step < 5; step += 1) {
          ctx.advanceTime(FIXED_DT_MS / 1000);
          const evs = stepSim(state, {
            aimX: 60,
            aimY: 120,
            holdFire: true,
            throttleTier: 3,
          });
          engine.consumeSimEvents(evs);
          const found = evs.find(
            (e): e is OverheatBlastEvent => e.type === 'overheat_blast',
          );
          if (found) {
            blastEv = found;
            break;
          }
        }

        engine.dispose();
        return { blastEv, captured };
      };

      // A. Cluster (4 targets inside blast radius) -> hitCount >= 4 -> 2-osc cluster thermal-vent resonance
      const cluster4 = runRealSimOverheatBlast([220, 290, 360, 430]);
      expect(cluster4.blastEv, 'real stepSim #04 4-target emits overheat_blast').toBeDefined();
      expect(cluster4.blastEv!.hitCount).toBe(4);
      expect(cluster4.captured.callCount).toBe(1);
      expect(cluster4.captured.receivedHits).toBe(4);
      expect(cluster4.captured.snap).not.toBeNull();
      expect(cluster4.captured.snap!.played).toBe(true);
      expect(cluster4.captured.snap!.oscs.length).toBe(2);
      expect(cluster4.captured.snap!.noises.length).toBe(1);
      expect(cluster4.captured.snap!.oscs[1]!.type).toBe('triangle');
      expect(cluster4.captured.snap!.oscs[1]!.filter?.type).toBe('bandpass');
      expect(
        cluster4.captured.snap!.oscs[1]!.startedAt! -
          cluster4.captured.snap!.oscs[0]!.startedAt!,
      ).toBeCloseTo(0.016, 6);
      expect(cluster4.captured.snap!.pans.length).toBe(0);

      // B. Below-threshold (2 targets inside blast radius) -> hitCount <= 2 -> acoustic tier 0 (1-osc baseline)
      const pair2 = runRealSimOverheatBlast([320, 410]);
      expect(pair2.blastEv, 'real stepSim #04 2-target emits overheat_blast').toBeDefined();
      expect(pair2.blastEv!.hitCount).toBe(2);
      expect(pair2.captured.callCount).toBe(1);
      expect(pair2.captured.receivedHits).toBe(0);
      expect(pair2.captured.snap).not.toBeNull();
      expect(pair2.captured.snap!.played).toBe(true);
      expect(pair2.captured.snap!.oscs.length).toBe(1);
      expect(pair2.captured.snap!.noises.length).toBe(1);
      expect(pair2.captured.snap!.pans.length).toBe(0);
    });
  });

  describe('7. Static zero-GC & forbidden terminology hygiene on playOverheatBlast & consumeSimEvents', () => {
    it('enforces zero-GC scratch pooling, 0 PRNG jitter calls in playOverheatBlast, zero template literals / any / for..of, and zero forbidden terminology', () => {
      const soundSrc = readFileSync(resolve(process.cwd(), 'src/audio/soundEngine.ts'), 'utf8');

      const overheatBlastBody = extractMethodBody(soundSrc, 'playOverheatBlast(');
      expect(overheatBlastBody).toContain('s.t[2]');
      expect(overheatBlastBody).toContain('s.t[1]');
      expect(overheatBlastBody).toContain('s.n[1]');
      expect(overheatBlastBody).not.toMatch(/this\.p\s*\(/);
      expect(overheatBlastBody).not.toContain('nextPitchFactor');
      expect(overheatBlastBody).not.toContain('nextRandom');
      expect(overheatBlastBody).not.toMatch(/this\.renderVoice\s*\(\s*\[/);
      expect(overheatBlastBody).not.toMatch(/this\.renderVoice\s*\([^)]*,\s*\[/);
      expect(overheatBlastBody).not.toMatch(/\.push\s*\(\s*\{/);
      expect(overheatBlastBody).not.toMatch(/\bfilter\s*:\s*\{/);
      expect(overheatBlastBody).not.toContain('`');
      expect(overheatBlastBody).not.toMatch(/\bany\b/);
      expect(overheatBlastBody).not.toMatch(/\bfor\s*\([^)]*\bof\b/);

      const consumeBody = extractMethodBody(soundSrc, 'consumeSimEvents(');
      expect(consumeBody).toContain('bestOverheatBlastClusterTier');
      expect(consumeBody).not.toContain('bestOverheatBlastHitCount');
      expect(consumeBody).not.toContain('bestOverheatBlastRadiusRank');
      expect(consumeBody).not.toContain('overheatRadiusRank');
      expect(consumeBody).not.toContain('`');
      expect(consumeBody).not.toMatch(/\bany\b/);
      expect(consumeBody).not.toMatch(/\bfor\s*\([^)]*\bof\b/);
      expect(consumeBody).not.toMatch(/new\s+(?:Array|Set|Map|Object)\b/);

      const forbiddenStandaloneOrZombie = /(?:^|[^a-z])waves?(?:[^a-z]|$)|\bzombies?\b|僵尸/i;
      const forbiddenCamelWave =
        /\b[wW]aves?(?!Shaper)[A-Z0-9_]|[a-z](?<!Periodic)Waves?(?!Shaper)(?![a-z])/;
      expect(forbiddenStandaloneOrZombie.test(soundSrc)).toBe(false);
      expect(forbiddenCamelWave.test(soundSrc)).toBe(false);
    });
  });
});
