import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  FURNACE_BLAST_THROTTLE_MS,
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
  type FurnaceBlastEvent,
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
    seed: options.seed ?? 0x538001,
  });
  engine.unlock();
  ctx.markGraphInitialized();
  return { ctx, engine };
}

function captureIsolated(
  fn: (engine: ProceduralSoundEngine, ctx: MockAudioContext) => boolean,
  seed = 0x538001,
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
  durationSec = 0.29,
): {
  readonly peakAbs: number;
  readonly rms: number;
  readonly hasNonFinite: boolean;
  readonly slagBellBandPower: number;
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

  // Measure mid-band slag-bell power in 450..1500 Hz overpressure resonance window during [22ms..205ms]
  const winStart = Math.floor(0.022 * sr);
  const winEnd = Math.min(totalSamples, Math.floor(0.205 * sr));
  const winLen = Math.max(16, winEnd - winStart);
  let slagBellBandPower = 0;
  for (let f = 450; f <= 1500; f += 25) {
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
    slagBellBandPower += (re * re + im * im) / (winLen * winLen);
  }

  return {
    peakAbs,
    rms: Math.sqrt(sumSq / totalSamples),
    hasNonFinite,
    slagBellBandPower,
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
    name: `M5-38 熔炉过压第 ${tide} 潮`,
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

function makeFurnaceBlastEvent(overrides: Partial<FurnaceBlastEvent> = {}): FurnaceBlastEvent {
  return {
    type: 'furnace_blast',
    tick: 10,
    x: 270,
    y: 420,
    radiusPx: 118,
    stacks: 5,
    damage: 280,
    hitCount: 5,
    ...overrides,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('M5-38 #24 furnace_blast large-cluster (hitCount >= 5) blast-furnace slag-bell overpressure resonance audio', () => {
  describe('1. Bit-exact backward compatibility when hitCount is omitted, non-finite, or < 5 (Audit-R52/R61 baseline lock)', () => {
    it('produces 100% SHA-256 bit-identical WebAudio graph & follow-up PRNG state for omitted/0/-0/1/2/3/4/4.9/4.9999/-5/NaN/±Inf/non-numeric hitCount', async () => {
      const baseline = captureIsolated((e) => e.playFurnaceBlast(5), 0x538101);
      expect(baseline.snap.played).toBe(true);
      expect(baseline.snap.oscs.length).toBe(3);
      expect(baseline.snap.noises.length).toBe(2);
      const baselineSha = await sha256Json(baseline.snap);

      // Capture follow-up PRNG state after baseline call
      const baseChain = createUnlockedHarness({ seed: 0x538101 });
      expect(baseChain.engine.playFurnaceBlast(5)).toBe(true);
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
        { label: '-0', arg: -0 },
        { label: '1', arg: 1 },
        { label: '2', arg: 2 },
        { label: '3', arg: 3 },
        { label: '4', arg: 4 },
        { label: '4.9', arg: 4.9 },
        { label: '4.9999', arg: 4.9999 },
        { label: '-5', arg: -5 },
        { label: 'NaN', arg: Number.NaN },
        { label: '+Infinity', arg: Number.POSITIVE_INFINITY },
        { label: '-Infinity', arg: Number.NEGATIVE_INFINITY },
        { label: '"6" as number', arg: '6' as unknown as number },
      ];

      for (const tc of nonClusterInputs) {
        const res = captureIsolated((e) => e.playFurnaceBlast(5, tc.arg), 0x538101);
        expect(res.snap.played, tc.label).toBe(true);
        expect(res.snap.oscs.length, `${tc.label} osc count`).toBe(3);
        expect(res.snap.noises.length, `${tc.label} noise count`).toBe(2);
        expect(await sha256Json(res.snap), `${tc.label} SHA-256 parity`).toBe(baselineSha);

        const chain = createUnlockedHarness({ seed: 0x538101 });
        expect(chain.engine.playFurnaceBlast(5, tc.arg), `${tc.label} chain`).toBe(true);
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

    it('preserves exact baseline parity across default, min (1), mid (4), and max (8) stacks when hitCount <= 4', async () => {
      for (const stacks of [undefined, 1, 4, 8] as const) {
        const base = captureIsolated((e) => e.playFurnaceBlast(stacks), 0x538102);
        const with4Hits = captureIsolated((e) => e.playFurnaceBlast(stacks, 4), 0x538102);
        expect(with4Hits.snap.oscs.length).toBe(3);
        expect(with4Hits.snap.noises.length).toBe(2);
        expect(await sha256Json(with4Hits.snap)).toBe(await sha256Json(base.snap));
      }
    });
  });

  describe('2. Large-cluster (hitCount >= 5) blast-furnace slag-bell resonance, escalation, plateau, duration invariance, & scratch hygiene', () => {
    it('appends exact +1 staggered (+22ms) bandpass-filtered triangle slag-bell resonance while keeping baseline tones[0..2] & noises[0..1] bit-identical', async () => {
      const stacks = 5;
      const stackNorm = (stacks - 1) / 7;
      const gainScale = 0.78 + stackNorm * 0.28;
      const durScale = 0.88 + stackNorm * 0.24;
      const subDropShift = 1.0 - stackNorm * 0.16;

      const base = captureIsolated((e) => e.playFurnaceBlast(stacks, 0), 0x538201);
      const cluster = captureIsolated((e) => e.playFurnaceBlast(stacks, 5), 0x538201);

      expect(cluster.snap.played).toBe(true);
      expect(cluster.snap.oscs.length).toBe(4);
      expect(cluster.snap.noises.length).toBe(2);

      // Baseline tones (0..2) and noises (0..1) remain 100% SHA-256 bit-identical
      expect(await sha256Json(cluster.snap.oscs.slice(0, 3))).toBe(
        await sha256Json(base.snap.oscs),
      );
      expect(await sha256Json(cluster.snap.noises)).toBe(await sha256Json(base.snap.noises));

      // Extract exact pitch factor from tone 0 (sine 112 * subDropShift * pitch)
      const pitch = base.snap.oscs[0]!.freqOps[0]!.value / (112 * subDropShift);
      expect(pitch).toBeGreaterThanOrEqual(0.95);
      expect(pitch).toBeLessThanOrEqual(1.05);

      const resOsc = cluster.snap.oscs[3]!;
      expect(resOsc.type).toBe('triangle');
      expect(resOsc.startedAt).toBeCloseTo(1.0 + 0.022, 6);
      expect(resOsc.startedAt! - base.snap.oscs[0]!.startedAt!).toBeCloseTo(0.022, 6);
      expect(resOsc.freqOps.length).toBe(2);
      // Descending blast-furnace slag-bell resonance: 560 -> 275 Hz * pitch at hitCount=5 (clusterNorm=0)
      expect(resOsc.freqOps[0]!.value).toBeCloseTo(560 * pitch, 6);
      expect(resOsc.freqOps[1]!.value).toBeCloseTo(275 * pitch, 6);
      expect(resOsc.freqOps[1]!.value).toBeLessThan(resOsc.freqOps[0]!.value);

      // Bandpass filter Q = 3.3 sweeping 1120 -> 480 Hz * pitch (strictly << 3600 Hz Nyquist)
      expect(resOsc.filter).not.toBeNull();
      expect(resOsc.filter!.type).toBe('bandpass');
      expect(resOsc.filter!.qOps[0]!.value).toBeCloseTo(3.3, 6);
      expect(resOsc.filter!.freqOps.length).toBe(2);
      expect(resOsc.filter!.freqOps[0]!.value).toBeCloseTo(1120 * pitch, 6);
      expect(resOsc.filter!.freqOps[1]!.value).toBeCloseTo(480 * pitch, 6);
      expect(resOsc.filter!.freqOps[0]!.value).toBeLessThan(3600);
      expect(resOsc.filter!.freqOps[1]!.value).toBeLessThan(3600);

      // Clean ADR envelope with 2ms attack, 5ms tail fade-to-zero, bounded gain
      const gOps = resOsc.gainOps!;
      expect(gOps.length).toBe(4);
      expect(gOps[0]!.op).toBe('set');
      expect(gOps[0]!.value).toBe(0);
      expect(gOps[0]!.time).toBeCloseTo(1.022, 6);
      expect(gOps[1]!.op).toBe('lin');
      expect(gOps[1]!.time - gOps[0]!.time).toBeCloseTo(0.002, 6);
      expect(gOps[1]!.value).toBeCloseTo(0.064 * gainScale, 6);
      expect(gOps[2]!.op).toBe('exp');
      expect(gOps[3]!.op).toBe('lin');
      expect(gOps[3]!.value).toBe(0);
      expect(gOps[3]!.time - gOps[2]!.time).toBeCloseTo(0.005, 5);
      expect(getDurationFromOps(gOps)).toBeCloseTo(0.14 * durScale, 6);

      // Every layer (all 6) strictly <= 0.23 cap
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

    it('escalates strictly across hitCount 5 < 6 < 7 < 8, truncates fractional hits (5.9 === 5), clamps plateau (8 === 9 === 12 === Number.MAX_VALUE), and preserves voice-pool duration invariance across stacks [1..8]', async () => {
      const tiers = [5, 6, 7, 8] as const;
      const stacks = 8;
      const stackNorm = (stacks - 1) / 7;
      const gainScale = 0.78 + stackNorm * 0.28;
      const durScale = 0.88 + stackNorm * 0.24;
      const subDropShift = 1.0 - stackNorm * 0.16;

      const snaps = tiers.map(
        (hits) => captureIsolated((e) => e.playFurnaceBlast(stacks, hits), 0x538202).snap,
      );
      const pitch = snaps[0]!.oscs[0]!.freqOps[0]!.value / (112 * subDropShift);

      let prevStartHz = 0;
      let prevEndHz = 0;
      let prevFltStartHz = 0;
      let prevFltEndHz = 0;
      let prevDur = 0;
      let prevPeakGain = 0;

      for (let i = 0; i < tiers.length; i += 1) {
        const hits = tiers[i]!;
        const clusterNorm = (hits - 5) / 3;
        const snap = snaps[i]!;
        expect(snap.oscs.length).toBe(4);
        expect(snap.noises.length).toBe(2);

        const osc3 = snap.oscs[3]!;
        const startHz = osc3.freqOps[0]!.value;
        const endHz = osc3.freqOps[1]!.value;
        const fltStartHz = osc3.filter!.freqOps[0]!.value;
        const fltEndHz = osc3.filter!.freqOps[1]!.value;
        const dur = getDurationFromOps(osc3.gainOps);
        const peakGain = getPeakGainFromOps(osc3.gainOps);

        expect(startHz).toBeCloseTo((560 + clusterNorm * 160) * pitch, 6);
        expect(endHz).toBeCloseTo((275 + clusterNorm * 65) * pitch, 6);
        expect(fltStartHz).toBeCloseTo((1120 + clusterNorm * 320) * pitch, 6);
        expect(fltEndHz).toBeCloseTo((480 + clusterNorm * 110) * pitch, 6);
        expect(dur).toBeCloseTo((0.14 + clusterNorm * 0.025) * durScale, 6);
        expect(peakGain).toBeCloseTo((0.064 + clusterNorm * 0.028) * gainScale, 6);
        expect(peakGain).toBeLessThanOrEqual(0.23 + 1e-6);
        expect(fltStartHz).toBeLessThan(3600);
        expect(fltEndHz).toBeLessThan(3600);

        // Voice-pool duration invariance: Tone 3 ends strictly BEFORE baseline Noise 1 (>= +50.0ms) and Tone 0
        expect(snap.noises[1]!.stoppedAt! - osc3.stoppedAt!).toBeGreaterThanOrEqual(0.05 - 1e-6);
        expect(snap.oscs[0]!.stoppedAt! - osc3.stoppedAt!).toBeGreaterThanOrEqual(0.044 - 1e-6);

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

      // Voice-pool duration invariance across entire stacks range [1..8] at max tier 8
      for (const st of [1, 2, 3, 4, 5, 6, 7, 8] as const) {
        const baseSnap = captureIsolated((e) => e.playFurnaceBlast(st), 0x538209).snap;
        const maxSnap = captureIsolated((e) => e.playFurnaceBlast(st, 8), 0x538209).snap;
        const noise1Margin = maxSnap.noises[1]!.stoppedAt! - maxSnap.oscs[3]!.stoppedAt!;
        const tone0Margin = maxSnap.oscs[0]!.stoppedAt! - maxSnap.oscs[3]!.stoppedAt!;
        expect(
          noise1Margin,
          `stacks=${st} Tone 3 ends >= 50.0ms before Noise 1`,
        ).toBeGreaterThanOrEqual(0.05 - 1e-6);
        expect(
          tone0Margin,
          `stacks=${st} Tone 3 ends strictly before Tone 0`,
        ).toBeGreaterThanOrEqual(0.044 - 1e-6);

        const baseMaxStop = Math.max(
          ...baseSnap.oscs.map((o) => o.stoppedAt!),
          ...baseSnap.noises.map((n) => n.stoppedAt!),
        );
        const clusterMaxStop = Math.max(
          ...maxSnap.oscs.map((o) => o.stoppedAt!),
          ...maxSnap.noises.map((n) => n.stoppedAt!),
        );
        expect(clusterMaxStop, `stacks=${st} overall voice duration invariant`).toBeCloseTo(
          baseMaxStop,
          9,
        );
        for (const osc of maxSnap.oscs) {
          expect(getPeakGainFromOps(osc.gainOps)).toBeLessThanOrEqual(0.23 + 1e-6);
        }
        for (const nz of maxSnap.noises) {
          expect(getPeakGainFromOps(nz.gainOps)).toBeLessThanOrEqual(0.23 + 1e-6);
        }
      }

      // Fractional counts truncate cleanly to integer cluster tier
      expect(
        await sha256Json(captureIsolated((e) => e.playFurnaceBlast(stacks, 5.9), 0x538202).snap),
      ).toBe(await sha256Json(snaps[0]!));
      expect(
        await sha256Json(captureIsolated((e) => e.playFurnaceBlast(stacks, 6.7), 0x538202).snap),
      ).toBe(await sha256Json(snaps[1]!));
      expect(
        await sha256Json(captureIsolated((e) => e.playFurnaceBlast(stacks, 7.99), 0x538202).snap),
      ).toBe(await sha256Json(snaps[2]!));

      // Plateau clamp: 8 === 9 === 12 === 999 === 1e308 === Number.MAX_VALUE
      const tierMaxSha = await sha256Json(snaps[3]!);
      for (const highHits of [9, 12, 999, 1e308, Number.MAX_VALUE]) {
        const highSnap = captureIsolated((e) => e.playFurnaceBlast(stacks, highHits), 0x538202)
          .snap;
        expect(highSnap.oscs.length, `hits=${highHits}`).toBe(4);
        expect(highSnap.noises.length, `hits=${highHits}`).toBe(2);
        expect(await sha256Json(highSnap), `plateau hits=${highHits}`).toBe(tierMaxSha);
      }
    });

    it('consumes ZERO extra PRNG steps vs baseline, overwrites dirty slot 3 cleanly, and leaks ZERO stale slot-3 scratch into subsequent voices', async () => {
      const runSeq = async (firstHits: number) => {
        const h = createUnlockedHarness({ seed: 0x538203 });
        // Pre-dirty slot 3 scratch (sustainSec, filter midHz/midRatio) before playFurnaceBlast
        const internal = h.engine as unknown as {
          s: {
            a: Array<{ sustainSec?: number }>;
            b: Array<{ midHz?: number; midRatio?: number }>;
          };
        };
        internal.s.a[3]!.sustainSec = 0.05;
        internal.s.b[3]!.midHz = 2800;
        internal.s.b[3]!.midRatio = 0.45;

        expect(h.engine.playFurnaceBlast(5, firstHits)).toBe(true);
        const firstSnap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        if (firstHits >= 5) {
          expect(firstSnap.oscs[3]!.gainOps!.length).toBe(4);
          expect(firstSnap.oscs[3]!.filter!.freqOps.length).toBe(2);
          expect(firstSnap.oscs[3]!.filter!.type).toBe('bandpass');
          expect(firstSnap.oscs[3]!.filter!.qOps[0]!.value).toBeCloseTo(3.3, 6);
        }

        h.ctx.advanceTime(0.2);
        const o1 = h.ctx.oscillators.length;
        const b1 = h.ctx.bufferSources.length;
        const p1 = h.ctx.panners.length;
        const pFollowFurnace = h.engine.playFurnaceBlast(5);
        const followFurnaceSnap = sliceVoiceSnapshot(h.ctx, pFollowFurnace, o1, b1, p1);

        // Follow up with playEmergencyBulkhead (uses unfiltered putTone(s, 3, ...)) to assert 0 slot-3 filter bleed
        h.ctx.advanceTime(0.2);
        const o2 = h.ctx.oscillators.length;
        const b2 = h.ctx.bufferSources.length;
        const p2 = h.ctx.panners.length;
        const pFollowBulkhead = h.engine.playEmergencyBulkhead(132);
        const followBulkheadSnap = sliceVoiceSnapshot(h.ctx, pFollowBulkhead, o2, b2, p2);

        h.engine.dispose();
        return {
          followFurnaceSha: await sha256Json(followFurnaceSnap),
          followFurnaceOscCount: followFurnaceSnap.oscs.length,
          followBulkheadSha: await sha256Json(followBulkheadSnap),
          followBulkheadSlot3HasFilter: followBulkheadSnap.oscs[3]!.filter !== null,
        };
      };

      const baseSeq = await runSeq(0);
      expect(baseSeq.followFurnaceOscCount).toBe(3);
      expect(baseSeq.followBulkheadSlot3HasFilter).toBe(false);

      for (const hits of [5, 6, 7, 8, 16]) {
        const clSeq = await runSeq(hits);
        expect(clSeq.followFurnaceOscCount, `hits=${hits} follow furnace oscs`).toBe(3);
        expect(clSeq.followFurnaceSha, `hits=${hits} follow furnace SHA-256`).toBe(
          baseSeq.followFurnaceSha,
        );
        expect(clSeq.followBulkheadSlot3HasFilter, `hits=${hits} no slot3 filter bleed`).toBe(false);
        expect(clSeq.followBulkheadSha, `hits=${hits} follow bulkhead PRNG SHA-256`).toBe(
          baseSeq.followBulkheadSha,
        );
      }
    });
  });

  describe('3. Offline RBJ-biquad PCM peak (< 0.90), 0 NaN/Inf, mid-band slag-bell energy lift (2 < 5 < 8), & 8000 Hz Nyquist safety', () => {
    it('renders bounded offline PCM (< 0.90 peak, 0 NaN/Inf) at max stacks 8 + hitCount 8 with strictly monotonic mid-band slag-bell energy lift (2 < 5 < 8)', () => {
      const base = createUnlockedHarness({ seed: 0x538301 });
      expect(base.engine.playFurnaceBlast(8, 2)).toBe(true);
      const basePcm = renderVoiceOffline(base.ctx, 1.0);
      base.engine.dispose();
      expect(basePcm.hasNonFinite).toBe(false);
      expect(basePcm.peakAbs).toBeGreaterThan(0.05);
      expect(basePcm.peakAbs).toBeLessThan(0.9);

      let prevPower = basePcm.slagBellBandPower;
      for (const hits of [5, 8] as const) {
        const cl = createUnlockedHarness({ seed: 0x538301 });
        expect(cl.engine.playFurnaceBlast(8, hits)).toBe(true);
        const clPcm = renderVoiceOffline(cl.ctx, 1.0);
        cl.engine.dispose();
        expect(clPcm.hasNonFinite, `hits=${hits} 0 NaN`).toBe(false);
        expect(clPcm.peakAbs, `hits=${hits} peak < 0.90`).toBeLessThan(0.9);
        expect(clPcm.slagBellBandPower, `hits=${hits} slag-bell mid-band lift`).toBeGreaterThan(
          prevPower,
        );
        prevPower = clPcm.slagBellBandPower;
      }
    });

    it('stays strictly below 4000 Hz Nyquist at 8000 Hz sampleRate (Tone 3 osc <= 756 Hz, BP <= 1512 Hz << 3600 Hz) with clean offline PCM', () => {
      for (const stacks of [1, 4, 8] as const) {
        const h = createUnlockedHarness({ seed: 0x538302, sampleRate: 8000 });
        expect(h.engine.playFurnaceBlast(stacks, 8)).toBe(true);
        expect(h.ctx.oscillators.length).toBe(4);
        expect(h.ctx.bufferSources.length).toBe(2);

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

        // Resonance Tone 3 osc <= 756 Hz (720 * 1.05) and BP cutoff <= 1512 Hz (1440 * 1.05) << 3600 Hz
        const resOsc = h.ctx.oscillators[3]!;
        for (const op of resOsc.frequency.ops) {
          expect(op.value).toBeLessThanOrEqual(756 + 1e-6);
        }
        const resFlt = getConnectedFilter(resOsc);
        expect(resFlt).not.toBeNull();
        for (const op of resFlt!.frequency.ops) {
          expect(op.value).toBeLessThanOrEqual(1512 + 1e-6);
          expect(op.value).toBeLessThan(3600);
        }

        const pcm = renderVoiceOffline(h.ctx, 1.0);
        expect(pcm.hasNonFinite, `8kHz stacks=${stacks} 0 NaN`).toBe(false);
        expect(pcm.peakAbs, `8kHz stacks=${stacks} peak < 0.90`).toBeLessThan(0.9);
        h.engine.dispose();
      }
    });
  });

  describe('4. Throttle-first, fail-closed guards, spatial pan, voice cap, & dispose() zero leaks', () => {
    it('enforces throttle-first (FURNACE_BLAST_THROTTLE_MS = 120ms): 0 nodes & 0 PRNG advance while throttled, resumes cleanly at >= 120ms', async () => {
      expect(FURNACE_BLAST_THROTTLE_MS).toBe(120);

      const spammed = createUnlockedHarness({ seed: 0x538401 });
      const clean = createUnlockedHarness({ seed: 0x538401 });

      expect(spammed.engine.playFurnaceBlast(5, 6)).toBe(true);
      expect(clean.engine.playFurnaceBlast(5, 6)).toBe(true);

      const nodesAfterFirst = spammed.ctx.allVoiceNodes.length;
      const throttledBefore = spammed.engine.getTelemetry().throttledCount;

      for (const dtSec of [0, 0.04, 0.06]) {
        spammed.ctx.advanceTime(dtSec);
        expect(spammed.engine.playFurnaceBlast(8, 8)).toBe(false);
      }
      expect(spammed.ctx.allVoiceNodes.length).toBe(nodesAfterFirst);
      expect(spammed.engine.getTelemetry().throttledCount).toBe(throttledBefore + 3);

      const resumeTime = 1.0 + FURNACE_BLAST_THROTTLE_MS / 1000 + 0.005;
      spammed.ctx.currentTime = resumeTime;
      clean.ctx.currentTime = resumeTime;

      const oS = spammed.ctx.oscillators.length;
      const bS = spammed.ctx.bufferSources.length;
      const pS = spammed.ctx.panners.length;
      const oC = clean.ctx.oscillators.length;
      const bC = clean.ctx.bufferSources.length;
      const pC = clean.ctx.panners.length;

      expect(spammed.engine.playFurnaceBlast(7, 7)).toBe(true);
      expect(clean.engine.playFurnaceBlast(7, 7)).toBe(true);

      const snapS = sliceVoiceSnapshot(spammed.ctx, true, oS, bS, pS);
      const snapC = sliceVoiceSnapshot(clean.ctx, true, oC, bC, pC);
      expect(snapS.oscs.length).toBe(4);
      expect(snapS.noises.length).toBe(2);
      expect(await sha256Json(snapS)).toBe(await sha256Json(snapC));

      spammed.engine.dispose();
      clean.engine.dispose();
    });

    it('fails closed with 0 nodes when locked, muted, masterVolume=0, suspended, or disposed, and dispose() disconnects 100% of nodes idempotently', () => {
      const ctx = new MockAudioContext(44100);
      const engine = new ProceduralSoundEngine({ contextFactory: () => ctx, seed: 0x538402 });

      // 1. Pre-unlock (locked)
      expect(engine.playFurnaceBlast(5, 7)).toBe(false);
      expect(ctx.allVoiceNodes.length).toBe(0);

      // 2. Muted
      engine.unlock();
      ctx.markGraphInitialized();
      engine.setMuted(true);
      expect(engine.playFurnaceBlast(5, 7)).toBe(false);
      expect(ctx.allVoiceNodes.length).toBe(0);

      // 3. masterVolume === 0
      engine.setMuted(false);
      engine.setMasterVolume(0);
      expect(engine.playFurnaceBlast(5, 8)).toBe(false);
      expect(ctx.allVoiceNodes.length).toBe(0);

      // 4. Suspended AudioContext
      engine.setMasterVolume(1);
      ctx.state = 'suspended';
      expect(engine.playFurnaceBlast(5, 6)).toBe(false);
      expect(ctx.allVoiceNodes.length).toBe(0);

      // 5. Running + spatial pan right
      ctx.state = 'running';
      engine.setNextVoicePanFromX(430);
      expect(engine.playFurnaceBlast(6, 6)).toBe(true);
      expect(ctx.oscillators.length).toBe(4);
      expect(ctx.bufferSources.length).toBe(2);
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
      expect(engine.playFurnaceBlast(6, 8)).toBe(false);
      expect(ctx.allVoiceNodes.length).toBe(afterDispose);
      expect(() => engine.dispose()).not.toThrow();
      expect(engine.playFurnaceBlast(6, 5)).toBe(false);
      expect(ctx.allVoiceNodes.length).toBe(afterDispose);
    });

    it('keeps activeVoices within MAX_VOICES under sustained cluster furnace blast storm and releases cleanly', () => {
      const h = createUnlockedHarness({ seed: 0x538403 });
      for (let i = 0; i < 40; i += 1) {
        h.ctx.advanceTime(0.13);
        expect(h.engine.playFurnaceBlast(1 + (i % 8), 5 + (i % 4))).toBe(true);
        expect(h.engine.getTelemetry().activeVoices).toBeLessThanOrEqual(MAX_VOICES);
      }
      h.ctx.triggerAllEnded();
      expect(h.engine.getTelemetry().activeVoices).toBe(0);
      h.engine.dispose();
    });
  });

  describe('5. Same-batch consumeSimEvents() effective-tier + R57 3-tier stacks-rank coalescing & exhaustive frnHits zero-leak matrix', () => {
    it('routes single cluster (>=5) and small (<=4 or omitted) furnace_blast events with exact SHA-256 parity vs direct calls', async () => {
      // Cluster event (hitCount=6, left pan x=110)
      {
        const h = createUnlockedHarness({ seed: 0x538501 });
        h.engine.consumeSimEvents([makeFurnaceBlastEvent({ x: 110, stacks: 6, hitCount: 6 })]);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        expect(snap.oscs.length).toBe(4);
        expect(snap.noises.length).toBe(2);
        expect(snap.pans.length).toBe(1);
        expect(snap.pans[0]!).toBeCloseTo(computeSpatialPan(110), 6);

        const direct = captureIsolated((e) => {
          e.setNextVoicePanFromX(110);
          return e.playFurnaceBlast(6, 6);
        }, 0x538501);
        expect(await sha256Json(snap)).toBe(await sha256Json(direct.snap));
        h.engine.dispose();
      }

      // Small/below-threshold event (hitCount=4, right pan x=430) -> 3-osc baseline
      {
        const h = createUnlockedHarness({ seed: 0x538501 });
        h.engine.consumeSimEvents([makeFurnaceBlastEvent({ x: 430, stacks: 6, hitCount: 4 })]);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        expect(snap.oscs.length).toBe(3);
        expect(snap.noises.length).toBe(2);
        expect(snap.pans.length).toBe(1);
        expect(snap.pans[0]!).toBeCloseTo(computeSpatialPan(430), 6);

        const direct = captureIsolated((e) => {
          e.setNextVoicePanFromX(430);
          return e.playFurnaceBlast(6);
        }, 0x538501);
        expect(await sha256Json(snap)).toBe(await sha256Json(direct.snap));
        h.engine.dispose();
      }

      // Non-numeric / missing hitCount -> 3-osc baseline
      {
        const h = createUnlockedHarness({ seed: 0x538501 });
        h.engine.consumeSimEvents([
          {
            type: 'furnace_blast',
            tick: 10,
            x: 430,
            y: 420,
            radiusPx: 118,
            stacks: 6,
            damage: 280,
            hitCount: undefined as unknown as number,
          },
        ]);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        expect(snap.oscs.length).toBe(3);
        expect(snap.noises.length).toBe(2);
        const direct = captureIsolated((e) => {
          e.setNextVoicePanFromX(430);
          return e.playFurnaceBlast(6);
        }, 0x538501);
        expect(await sha256Json(snap)).toBe(await sha256Json(direct.snap));
        h.engine.dispose();
      }
    });

    it('ranks hitCount >= 5 strictly above < 5 ([4, 5] & [5, 4]) and is order-independent across all 6 permutations of 3 events (0 throttled)', async () => {
      // Cluster (hitCount=5, stacks=1) beats sub-threshold (hitCount=4, stacks=8) in BOTH orders
      const orders: ReadonlyArray<readonly FurnaceBlastEvent[]> = [
        [
          makeFurnaceBlastEvent({ x: 110, stacks: 8, hitCount: 4 }),
          makeFurnaceBlastEvent({ x: 420, stacks: 1, hitCount: 5 }),
        ],
        [
          makeFurnaceBlastEvent({ x: 420, stacks: 1, hitCount: 5 }),
          makeFurnaceBlastEvent({ x: 110, stacks: 8, hitCount: 4 }),
        ],
      ];

      const direct = captureIsolated((e) => {
        e.setNextVoicePanFromX(420);
        return e.playFurnaceBlast(1, 5);
      }, 0x538502);
      const expectedSha = await sha256Json(direct.snap);

      for (let idx = 0; idx < orders.length; idx += 1) {
        const h = createUnlockedHarness({ seed: 0x538502 });
        h.engine.consumeSimEvents(orders[idx]!);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        expect(snap.oscs.length, `order=${idx}`).toBe(4);
        expect(snap.noises.length, `order=${idx}`).toBe(2);
        expect(h.engine.getTelemetry().throttledCount, `order=${idx}`).toBe(0);
        expect(await sha256Json(snap), `order=${idx} SHA-256`).toBe(expectedSha);
        h.engine.dispose();
      }

      // All 6 permutations of 3 distinct events (winner: hitCount=7, stacks=2, x=410)
      const a = makeFurnaceBlastEvent({ x: 110, stacks: 8, hitCount: 4 });
      const b = makeFurnaceBlastEvent({ x: 260, stacks: 7, hitCount: 5 });
      const c = makeFurnaceBlastEvent({ x: 410, stacks: 2, hitCount: 7 });
      const perms: ReadonlyArray<readonly FurnaceBlastEvent[]> = [
        [a, b, c],
        [a, c, b],
        [b, a, c],
        [b, c, a],
        [c, a, b],
        [c, b, a],
      ];
      const permDirect = captureIsolated((e) => {
        e.setNextVoicePanFromX(410);
        return e.playFurnaceBlast(2, 7);
      }, 0x538503);
      const permExpectedSha = await sha256Json(permDirect.snap);

      for (let p = 0; p < perms.length; p += 1) {
        const h = createUnlockedHarness({ seed: 0x538503 });
        h.engine.consumeSimEvents(perms[p]!);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        expect(snap.oscs.length, `perm=${p}`).toBe(4);
        expect(snap.noises.length, `perm=${p}`).toBe(2);
        expect(h.engine.getTelemetry().throttledCount, `perm=${p}`).toBe(0);
        expect(await sha256Json(snap), `perm=${p} SHA-256`).toBe(permExpectedSha);
        h.engine.dispose();
      }
    });

    it('ranks by effective acoustic cluster tier (0 for <5, 5..8 capped at 8), truncates fractional hitCount, and enforces R57 3-tier stacks rank ([NaN,0], [NaN,-5], [0,0.5], [1,8], [4,5], [8,12])', async () => {
      // 5.9 vs 5.1 tie at tier 5 -> stacks=7 at x=420 beats stacks=2 at x=110 in BOTH orders
      for (const batch of [
        [
          makeFurnaceBlastEvent({ x: 110, stacks: 2, hitCount: 5.9 }),
          makeFurnaceBlastEvent({ x: 420, stacks: 7, hitCount: 5.1 }),
        ],
        [
          makeFurnaceBlastEvent({ x: 420, stacks: 7, hitCount: 5.1 }),
          makeFurnaceBlastEvent({ x: 110, stacks: 2, hitCount: 5.9 }),
        ],
      ]) {
        const h = createUnlockedHarness({ seed: 0x538504 });
        h.engine.consumeSimEvents(batch);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        expect(snap.oscs.length).toBe(4);
        const direct = captureIsolated((e) => {
          e.setNextVoicePanFromX(420);
          return e.playFurnaceBlast(7, 5);
        }, 0x538504);
        expect(await sha256Json(snap)).toBe(await sha256Json(direct.snap));
        h.engine.dispose();
      }

      // Plateau tie [hitCount 8 vs 12]: [stacks=8, hitCount=8] beats [stacks=1, hitCount=12] in BOTH orders
      for (const batch of [
        [
          makeFurnaceBlastEvent({ x: 110, stacks: 8, hitCount: 8 }),
          makeFurnaceBlastEvent({ x: 420, stacks: 1, hitCount: 12 }),
        ],
        [
          makeFurnaceBlastEvent({ x: 420, stacks: 1, hitCount: 12 }),
          makeFurnaceBlastEvent({ x: 110, stacks: 8, hitCount: 8 }),
        ],
      ]) {
        const h = createUnlockedHarness({ seed: 0x538505 });
        h.engine.consumeSimEvents(batch);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        const direct = captureIsolated((e) => {
          e.setNextVoicePanFromX(110);
          return e.playFurnaceBlast(8, 8);
        }, 0x538505);
        expect(await sha256Json(snap)).toBe(await sha256Json(direct.snap));
        h.engine.dispose();
      }

      // Plateau with NaN stacks: [stacks=7, hitCount=8] beats [stacks=NaN, hitCount=14] in BOTH orders
      for (const batch of [
        [
          makeFurnaceBlastEvent({ x: 110, stacks: 7, hitCount: 8 }),
          makeFurnaceBlastEvent({ x: 420, stacks: Number.NaN, hitCount: 14 }),
        ],
        [
          makeFurnaceBlastEvent({ x: 420, stacks: Number.NaN, hitCount: 14 }),
          makeFurnaceBlastEvent({ x: 110, stacks: 7, hitCount: 8 }),
        ],
      ]) {
        const h = createUnlockedHarness({ seed: 0x538506 });
        h.engine.consumeSimEvents(batch);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        const direct = captureIsolated((e) => {
          e.setNextVoicePanFromX(110);
          return e.playFurnaceBlast(7, 8);
        }, 0x538506);
        expect(await sha256Json(snap)).toBe(await sha256Json(direct.snap));
        h.engine.dispose();
      }

      // Sub-threshold < 5 tie-breaks by stacks: [stacks=8, hitCount=2] beats [stacks=1, hitCount=4] in BOTH orders
      for (const batch of [
        [
          makeFurnaceBlastEvent({ x: 110, stacks: 8, hitCount: 2 }),
          makeFurnaceBlastEvent({ x: 420, stacks: 1, hitCount: 4 }),
        ],
        [
          makeFurnaceBlastEvent({ x: 420, stacks: 1, hitCount: 4 }),
          makeFurnaceBlastEvent({ x: 110, stacks: 8, hitCount: 2 }),
        ],
      ]) {
        const h = createUnlockedHarness({ seed: 0x538507 });
        h.engine.consumeSimEvents(batch);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        expect(snap.oscs.length).toBe(3);
        const direct = captureIsolated((e) => {
          e.setNextVoicePanFromX(110);
          return e.playFurnaceBlast(8);
        }, 0x538507);
        expect(await sha256Json(snap)).toBe(await sha256Json(direct.snap));
        h.engine.dispose();
      }

      // [Audit R57 3-tier stacks rank]
      // Tier -1 (NaN/±Inf) < Tier 0 (0, -5) < Tier 1..8 (0.5->1, 1, 4, 5, 8, 12->8) in BOTH orders!
      const orderedRankPairs: ReadonlyArray<{
        readonly label: string;
        readonly lowStacks: number;
        readonly highStacks: number;
      }> = [
        { label: '[NaN, 0]', lowStacks: Number.NaN, highStacks: 0 },
        { label: '[+Inf, 0]', lowStacks: Number.POSITIVE_INFINITY, highStacks: 0 },
        { label: '[-Inf, 0]', lowStacks: Number.NEGATIVE_INFINITY, highStacks: 0 },
        { label: '[NaN, -5]', lowStacks: Number.NaN, highStacks: -5 },
        { label: '[+Inf, -5]', lowStacks: Number.POSITIVE_INFINITY, highStacks: -5 },
        { label: '[-Inf, -5]', lowStacks: Number.NEGATIVE_INFINITY, highStacks: -5 },
        { label: '[0, 0.5]', lowStacks: 0, highStacks: 0.5 },
        { label: '[-5, 0.5]', lowStacks: -5, highStacks: 0.5 },
        { label: '[1, 8]', lowStacks: 1, highStacks: 8 },
        { label: '[4, 5]', lowStacks: 4, highStacks: 5 },
      ];

      for (const pair of orderedRankPairs) {
        for (const hitCount of [0, 4, 6] as const) {
          const direct = captureIsolated((e) => {
            e.setNextVoicePanFromX(420);
            return e.playFurnaceBlast(pair.highStacks, hitCount);
          }, 0x538519);
          const expectedSha = await sha256Json(direct.snap);
          for (const batch of [
            [
              makeFurnaceBlastEvent({ x: 110, stacks: pair.lowStacks, hitCount }),
              makeFurnaceBlastEvent({ x: 420, stacks: pair.highStacks, hitCount }),
            ],
            [
              makeFurnaceBlastEvent({ x: 420, stacks: pair.highStacks, hitCount }),
              makeFurnaceBlastEvent({ x: 110, stacks: pair.lowStacks, hitCount }),
            ],
          ]) {
            const h = createUnlockedHarness({ seed: 0x538519 });
            h.engine.consumeSimEvents(batch);
            const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
            expect(
              await sha256Json(snap),
              `R57 furnace_blast ${pair.label} h=${hitCount} high strictly beats low in both orders`,
            ).toBe(expectedSha);
            h.engine.dispose();
          }
        }
      }

      // Stacks plateau [8, 12]: both clamp to stacksRank=8 (no bogus promotion of 12 over 8);
      // first event wins tie on equal hitCount and produces exact stacks=8 acoustics in both orders
      for (const hitCount of [3, 6] as const) {
        const directFirstLeft = captureIsolated((e) => {
          e.setNextVoicePanFromX(110);
          return e.playFurnaceBlast(8, hitCount);
        }, 0x538520);
        const h1 = createUnlockedHarness({ seed: 0x538520 });
        h1.engine.consumeSimEvents([
          makeFurnaceBlastEvent({ x: 110, stacks: 8, hitCount }),
          makeFurnaceBlastEvent({ x: 420, stacks: 12, hitCount }),
        ]);
        expect(await sha256Json(sliceVoiceSnapshot(h1.ctx, true, 0, 0, 0))).toBe(
          await sha256Json(directFirstLeft.snap),
        );
        h1.engine.dispose();

        const directFirstRight = captureIsolated((e) => {
          e.setNextVoicePanFromX(420);
          return e.playFurnaceBlast(8, hitCount);
        }, 0x538520);
        const h2 = createUnlockedHarness({ seed: 0x538520 });
        h2.engine.consumeSimEvents([
          makeFurnaceBlastEvent({ x: 420, stacks: 12, hitCount }),
          makeFurnaceBlastEvent({ x: 110, stacks: 8, hitCount }),
        ]);
        expect(await sha256Json(sliceVoiceSnapshot(h2.ctx, true, 0, 0, 0))).toBe(
          await sha256Json(directFirstRight.snap),
        );
        h2.engine.dispose();
      }

      // Equal hitCount=6: non-finite (-1), non-numeric (-1), and non-positive (0) stacks all lose to valid positive stacks=1 in BOTH orders
      for (const badStacks of [
        Number.NaN,
        Number.POSITIVE_INFINITY,
        Number.NEGATIVE_INFINITY,
        0,
        -10,
        '7' as unknown as number,
      ] as const) {
        const direct = captureIsolated((e) => {
          e.setNextVoicePanFromX(420);
          return e.playFurnaceBlast(1, 6);
        }, 0x538509);
        const expectedSha = await sha256Json(direct.snap);
        for (const batch of [
          [
            makeFurnaceBlastEvent({ x: 110, stacks: badStacks, hitCount: 6 }),
            makeFurnaceBlastEvent({ x: 420, stacks: 1, hitCount: 6 }),
          ],
          [
            makeFurnaceBlastEvent({ x: 420, stacks: 1, hitCount: 6 }),
            makeFurnaceBlastEvent({ x: 110, stacks: badStacks, hitCount: 6 }),
          ],
        ]) {
          const h = createUnlockedHarness({ seed: 0x538509 });
          h.engine.consumeSimEvents(batch);
          const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
          expect(snap.oscs.length).toBe(4);
          expect(await sha256Json(snap), `badStacks=${String(badStacks)}`).toBe(expectedSha);
          h.engine.dispose();
        }
      }
    });

    it('preserves bidirectional finite spatial pan x across NaN/valid combinations', async () => {
      // 1. Winning event has x=NaN -> preserves prior non-winner valid x=60
      {
        const h = createUnlockedHarness({ seed: 0x538510 });
        h.engine.consumeSimEvents([
          makeFurnaceBlastEvent({ x: 60, stacks: 2, hitCount: 3 }),
          makeFurnaceBlastEvent({ x: Number.NaN, stacks: 6, hitCount: 7 }),
        ]);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        expect(snap.oscs.length).toBe(4);
        expect(snap.noises.length).toBe(2);
        expect(snap.pans.length).toBe(1);
        expect(snap.pans[0]!).toBeCloseTo(computeSpatialPan(60), 6);
        const direct = captureIsolated((e) => {
          e.setNextVoicePanFromX(60);
          return e.playFurnaceBlast(6, 7);
        }, 0x538510);
        expect(await sha256Json(snap)).toBe(await sha256Json(direct.snap));
        h.engine.dispose();
      }

      // 2. Prior winner has x=NaN -> subsequent non-winner finite x=420 supplies pan
      {
        const h = createUnlockedHarness({ seed: 0x538511 });
        h.engine.consumeSimEvents([
          makeFurnaceBlastEvent({ x: Number.NaN, stacks: 6, hitCount: 7 }),
          makeFurnaceBlastEvent({ x: 420, stacks: 2, hitCount: 3 }),
        ]);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        expect(snap.oscs.length).toBe(4);
        expect(snap.noises.length).toBe(2);
        expect(snap.pans.length).toBe(1);
        expect(snap.pans[0]!).toBeCloseTo(computeSpatialPan(420), 6);
        const direct = captureIsolated((e) => {
          e.setNextVoicePanFromX(420);
          return e.playFurnaceBlast(6, 7);
        }, 0x538511);
        expect(await sha256Json(snap)).toBe(await sha256Json(direct.snap));
        h.engine.dispose();
      }

      // 3. First event stacks=NaN (x=50), second wins (stacks=6, hitCount=7, x=490) -> promotes x=490
      {
        const h = createUnlockedHarness({ seed: 0x538512 });
        h.engine.consumeSimEvents([
          makeFurnaceBlastEvent({ x: 50, stacks: Number.NaN, hitCount: 3 }),
          makeFurnaceBlastEvent({ x: 490, stacks: 6, hitCount: 7 }),
        ]);
        expect(h.ctx.oscillators.length).toBe(4);
        expect(h.ctx.panners.length).toBe(1);
        expect(h.ctx.panners[0]!.pan.value).toBeCloseTo(0.65, 5);
        h.engine.dispose();
      }

      // 4. Equal tie with x=NaN first, finite x=160 second -> adopts finite x=160
      {
        const h = createUnlockedHarness({ seed: 0x538513 });
        h.engine.consumeSimEvents([
          makeFurnaceBlastEvent({ x: Number.NaN, stacks: 5, hitCount: 6 }),
          makeFurnaceBlastEvent({ x: 160, stacks: 5, hitCount: 6 }),
        ]);
        expect(h.ctx.oscillators.length).toBe(4);
        expect(h.ctx.panners.length).toBe(1);
        expect(h.ctx.panners[0]!.pan.value).toBeCloseTo(computeSpatialPan(160), 6);
        h.engine.dispose();
      }

      // 5. Single x=NaN centers pan (0 panners, no throw) while preserving 4-osc resonance
      {
        const h = createUnlockedHarness({ seed: 0x538514 });
        expect(() =>
          h.engine.consumeSimEvents([
            makeFurnaceBlastEvent({ x: Number.NaN, stacks: 6, hitCount: 7 }),
          ]),
        ).not.toThrow();
        expect(h.ctx.oscillators.length).toBe(4);
        expect(h.ctx.panners.length).toBe(0);
        h.engine.dispose();
      }
    });

    it('preserves 1-arg playFurnaceBlast spy compatibility and guarantees ZERO stale frnHits leak across throttled, muted, locked, stubbed-spy, throwing-spy, voice-cap-full, resetRun(), dispose(), and direct 2-arg override', async () => {
      const expectedBaseline = captureIsolated((e) => e.playFurnaceBlast(4), 0x538590);
      const expectedBaselineSha = await sha256Json(expectedBaseline.snap);

      // (i) Throttled consumeSimEvents batch
      {
        const h = createUnlockedHarness({ seed: 0x538521 });
        expect(h.engine.playFurnaceBlast(4)).toBe(true);
        h.engine.consumeSimEvents([makeFurnaceBlastEvent({ stacks: 7, hitCount: 8 })]);
        h.ctx.advanceTime(0.2);
        const oBefore = h.ctx.oscillators.length;
        expect(h.engine.playFurnaceBlast(4)).toBe(true);
        expect(h.ctx.oscillators.length - oBefore, 'throttled batch leaks 0 frnHits').toBe(3);
        h.engine.dispose();
      }

      // (ii) Muted consumeSimEvents batch
      {
        const h = createUnlockedHarness({ seed: 0x538590 });
        h.engine.setMuted(true);
        h.engine.consumeSimEvents([makeFurnaceBlastEvent({ stacks: 7, hitCount: 8 })]);
        h.engine.setMuted(false);
        const oBefore = h.ctx.oscillators.length;
        const bBefore = h.ctx.bufferSources.length;
        const pBefore = h.ctx.panners.length;
        expect(h.engine.playFurnaceBlast(4)).toBe(true);
        const snap = sliceVoiceSnapshot(h.ctx, true, oBefore, bBefore, pBefore);
        expect(snap.oscs.length, 'muted batch leaks 0 frnHits').toBe(3);
        expect(await sha256Json(snap)).toBe(expectedBaselineSha);
        h.engine.dispose();
      }

      // (iii) Uninitialized / locked (pre-unlock) consumeSimEvents batch
      {
        const ctx = new MockAudioContext(44100);
        const engine = new ProceduralSoundEngine({ contextFactory: () => ctx, seed: 0x538590 });
        engine.consumeSimEvents([makeFurnaceBlastEvent({ stacks: 7, hitCount: 8 })]);
        engine.unlock();
        ctx.markGraphInitialized();
        expect(engine.playFurnaceBlast(4)).toBe(true);
        const snap = sliceVoiceSnapshot(ctx, true, 0, 0, 0);
        expect(snap.oscs.length, 'locked batch leaks 0 frnHits').toBe(3);
        expect(await sha256Json(snap)).toBe(expectedBaselineSha);
        engine.dispose();
      }

      // (iv) Stubbed spy vi.spyOn(engine, 'playFurnaceBlast').mockReturnValue(true) — exact 1-arg call!
      {
        const h = createUnlockedHarness({ seed: 0x538590 });
        const spy = vi.spyOn(h.engine, 'playFurnaceBlast').mockReturnValue(true);
        h.engine.consumeSimEvents([makeFurnaceBlastEvent({ stacks: 6, hitCount: 8 })]);
        expect(spy).toHaveBeenCalledTimes(1);
        expect(spy).toHaveBeenCalledWith(6);
        spy.mockRestore();
        expect(h.engine.playFurnaceBlast(4)).toBe(true);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        expect(snap.oscs.length, 'stubbed-spy batch leaks 0 frnHits').toBe(3);
        expect(await sha256Json(snap)).toBe(expectedBaselineSha);
        h.engine.dispose();
      }

      // (v) Throwing spy inside consumeSimEvents — finally block MUST clear frnHits!
      {
        const h = createUnlockedHarness({ seed: 0x538590 });
        const spy = vi.spyOn(h.engine, 'playFurnaceBlast').mockImplementation(() => {
          throw new Error('simulated furnace spy throw');
        });
        expect(() =>
          h.engine.consumeSimEvents([makeFurnaceBlastEvent({ stacks: 7, hitCount: 8 })]),
        ).toThrow('simulated furnace spy throw');
        spy.mockRestore();
        const internal = h.engine as unknown as { frnHits: number };
        expect(internal.frnHits, 'finally clears frnHits on throw').toBe(0);
        expect(h.engine.playFurnaceBlast(4)).toBe(true);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        expect(snap.oscs.length, 'throwing-spy batch leaks 0 frnHits').toBe(3);
        expect(await sha256Json(snap)).toBe(expectedBaselineSha);
        h.engine.dispose();
      }

      // (vi) Voice-cap-full rejection (maxVoices=1 occupied by equal-priority P3 playBulwarkSlam)
      {
        const h = createUnlockedHarness({ maxVoices: 1, seed: 0x538525 });
        expect(h.engine.playBulwarkSlam(140)).toBe(true);
        h.engine.consumeSimEvents([makeFurnaceBlastEvent({ stacks: 7, hitCount: 8 })]);
        h.ctx.triggerAllEnded();
        h.ctx.advanceTime(0.2);
        const oBefore = h.ctx.oscillators.length;
        expect(h.engine.playFurnaceBlast(4)).toBe(true);
        expect(h.ctx.oscillators.length - oBefore, 'voice-cap-full batch leaks 0 frnHits').toBe(3);
        h.engine.dispose();
      }

      // (vii) resetRun() clears frnHits cleanly
      {
        const h = createUnlockedHarness({ seed: 0x538590 });
        const internal = h.engine as unknown as { frnHits: number };
        internal.frnHits = 8;
        h.engine.resetRun();
        expect(internal.frnHits).toBe(0);
        expect(h.engine.playFurnaceBlast(4)).toBe(true);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        expect(snap.oscs.length, 'resetRun clears frnHits').toBe(3);
        expect(await sha256Json(snap)).toBe(expectedBaselineSha);
        h.engine.dispose();
      }

      // (viii) dispose() clears frnHits cleanly
      {
        const h = createUnlockedHarness({ seed: 0x538526 });
        const internal = h.engine as unknown as { frnHits: number };
        internal.frnHits = 7;
        h.engine.dispose();
        expect(internal.frnHits).toBe(0);
      }

      // (ix) Direct 2-arg playFurnaceBlast(4, overrideArg) overrides pre-seeded frnHits & leaves frnHits === 0
      for (const overrideArg of [0, -0, 4, Number.NaN, '7' as unknown as number] as const) {
        const h = createUnlockedHarness({ seed: 0x538590 });
        const internal = h.engine as unknown as { frnHits: number };
        internal.frnHits = 8;
        expect(h.engine.playFurnaceBlast(4, overrideArg)).toBe(true);
        expect(internal.frnHits, `2-arg override(${String(overrideArg)}) clears frnHits`).toBe(0);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        expect(snap.oscs.length, `2-arg override(${String(overrideArg)}) suppresses cluster`).toBe(3);
        expect(await sha256Json(snap)).toBe(expectedBaselineSha);
        h.engine.dispose();
      }

      // Explicit 2-arg tier 5 overrides pre-seeded frnHits = 8
      {
        const tier5Direct = captureIsolated((e) => e.playFurnaceBlast(4, 5), 0x538591);
        const h = createUnlockedHarness({ seed: 0x538591 });
        const internal = h.engine as unknown as { frnHits: number };
        internal.frnHits = 8;
        expect(h.engine.playFurnaceBlast(4, 5)).toBe(true);
        expect(internal.frnHits).toBe(0);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        expect(snap.oscs.length).toBe(4);
        expect(await sha256Json(snap)).toBe(await sha256Json(tier5Direct.snap));
        h.engine.dispose();
      }

      // (x) Direct call while uninitialized / muted / throttled still clears pre-seeded frnHits BEFORE early return
      {
        const lockedCtx = new MockAudioContext(44100);
        const lockedEngine = new ProceduralSoundEngine({
          contextFactory: () => lockedCtx,
          seed: 0x538590,
        });
        const lockedInternal = lockedEngine as unknown as { frnHits: number };
        lockedInternal.frnHits = 8;
        expect(lockedEngine.playFurnaceBlast(4)).toBe(false);
        expect(lockedInternal.frnHits, 'locked direct call clears frnHits').toBe(0);
        lockedEngine.dispose();

        const h = createUnlockedHarness({ seed: 0x538590 });
        const internal = h.engine as unknown as { frnHits: number };
        h.engine.setMuted(true);
        internal.frnHits = 8;
        expect(h.engine.playFurnaceBlast(4)).toBe(false);
        expect(internal.frnHits, 'muted direct call clears frnHits').toBe(0);
        h.engine.setMuted(false);
        expect(h.engine.playFurnaceBlast(4)).toBe(true);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        expect(snap.oscs.length).toBe(3);
        expect(await sha256Json(snap)).toBe(expectedBaselineSha);

        // Throttled direct call also clears pre-seeded frnHits
        internal.frnHits = 8;
        expect(h.engine.playFurnaceBlast(4)).toBe(false);
        expect(internal.frnHits, 'throttled direct call clears frnHits').toBe(0);
        h.engine.dispose();
      }
    });
  });

  describe('6. Real stepSim + #24 chassis-furnace-overpressure (furnace_overpressure_chamber) E2E (6 ashers vs 2 ashers inside blast)', () => {
    it('emits 4-osc cluster blast-furnace slag-bell resonance on real stepSim 6-asher furnace_blast vs 3-osc baseline on 2-asher furnace_blast', () => {
      const runRealSimFurnace = (offsets: ReadonlyArray<readonly [number, number]>) => {
        const state = createSimState(53860, {
          ...turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker),
          maxHp: 5000,
          enableUpgrades: false,
          tideProvider: makeEmptyTideProvider(),
          includeExpansionCards: true,
        });
        keepCombatOpen(state);
        state.tide = 3;
        state.turret.spec = {
          ...state.turret.spec,
          critChance: 0,
          spreadRad: 0,
          heatSpreadRad: 0,
        };
        expect(applyUpgradeCard(state, 'chassis-furnace-overpressure')).toBe(true);

        // Real continuous Tier-3 fire to accumulate 5 overpressure stacks & arm furnace blast
        for (let t = 0; t < 160 && !state.turret.overheated; t += 1) {
          stepSim(state, { aimX: TURRET_X, aimY: 300, holdFire: true, throttleTier: 3 });
        }
        expect(state.turret.overheated).toBe(true);
        expect(state.expansionMods!.furnaceStacks).toBe(5);
        expect(state.expansionMods!.furnaceOverpressureArmed).toBe(true);

        // Cool down out of overheat and clear stray warmup projectiles
        while (state.turret.overheated) {
          stepSim(state, { aimX: TURRET_X, aimY: 420, holdFire: false, throttleTier: 1 });
        }
        state.projectiles.length = 0;
        state.turret.fireCooldown = 0;

        const targetX = TURRET_X;
        const targetY = 420;
        for (let i = 0; i < offsets.length; i += 1) {
          const [dx, dy] = offsets[i]!;
          state.ashers.push(
            makeTestAsher({
              id: 500 + i,
              x: targetX + dx,
              y: targetY + dy,
              hp: 1000,
              maxHp: 1000,
            }),
          );
        }

        const { ctx, engine } = createUnlockedHarness({ seed: 0x538601 });
        const origPlayFurnace = engine.playFurnaceBlast.bind(engine);
        const captured: { snap: VoiceSnapshot | null; callCount: number } = {
          snap: null,
          callCount: 0,
        };

        vi.spyOn(engine, 'playFurnaceBlast').mockImplementation(
          (stacks?: number, hitCount?: number) => {
            const oStart = ctx.oscillators.length;
            const bStart = ctx.bufferSources.length;
            const pStart = ctx.panners.length;
            const played = origPlayFurnace(stacks, hitCount);
            captured.callCount += 1;
            captured.snap = sliceVoiceSnapshot(ctx, played, oStart, bStart, pStart);
            return played;
          },
        );

        let furnaceEv: FurnaceBlastEvent | undefined;
        for (let step = 0; step < 45; step += 1) {
          ctx.advanceTime(FIXED_DT_MS / 1000);
          const evs = stepSim(state, {
            aimX: targetX,
            aimY: targetY,
            holdFire: step === 0,
            throttleTier: 1,
          });
          engine.consumeSimEvents(evs);
          const found = evs.find((e): e is FurnaceBlastEvent => e.type === 'furnace_blast');
          if (found) {
            furnaceEv = found;
            break;
          }
        }

        engine.dispose();
        return { furnaceEv, captured };
      };

      // A. Large cluster (6 ashers inside furnace_blast radius) -> hitCount = 6 -> 4-osc resonance
      const cluster6 = runRealSimFurnace([
        [0, 0],
        [-32, -18],
        [32, -18],
        [-36, 22],
        [36, 22],
        [0, -38],
      ]);
      expect(cluster6.furnaceEv, 'real stepSim 6-asher emits furnace_blast').toBeDefined();
      expect(cluster6.furnaceEv!.hitCount).toBe(6);
      expect(cluster6.furnaceEv!.stacks).toBe(5);
      expect(cluster6.captured.callCount).toBe(1);
      expect(cluster6.captured.snap).not.toBeNull();
      expect(cluster6.captured.snap!.played).toBe(true);
      expect(cluster6.captured.snap!.oscs.length).toBe(4);
      expect(cluster6.captured.snap!.noises.length).toBe(2);
      expect(cluster6.captured.snap!.oscs[3]!.type).toBe('triangle');
      expect(cluster6.captured.snap!.oscs[3]!.filter?.type).toBe('bandpass');
      expect(
        cluster6.captured.snap!.oscs[3]!.startedAt! -
          cluster6.captured.snap!.oscs[0]!.startedAt!,
      ).toBeCloseTo(0.022, 6);

      // B. Small pair (2 ashers inside blast) -> hitCount = 2 -> 3-osc baseline
      const pair2 = runRealSimFurnace([
        [0, 0],
        [38, 0],
      ]);
      expect(pair2.furnaceEv, 'real stepSim 2-asher emits furnace_blast').toBeDefined();
      expect(pair2.furnaceEv!.hitCount).toBe(2);
      expect(pair2.furnaceEv!.stacks).toBe(5);
      expect(pair2.captured.callCount).toBe(1);
      expect(pair2.captured.snap).not.toBeNull();
      expect(pair2.captured.snap!.played).toBe(true);
      expect(pair2.captured.snap!.oscs.length).toBe(3);
      expect(pair2.captured.snap!.noises.length).toBe(2);
    });
  });

  describe('7. Static zero-GC & terminology hygiene on playFurnaceBlast, consumeSimEvents, resetRun, & dispose', () => {
    it('enforces zero-GC scratch pooling, airtight frnHits clearing, zero template literals / any / for..of, and zero forbidden terminology', () => {
      const soundSrc = readFileSync(resolve(process.cwd(), 'src/audio/soundEngine.ts'), 'utf8');

      const furnaceBody = extractMethodBody(soundSrc, 'playFurnaceBlast(');
      expect(furnaceBody).toContain('s.t[4]');
      expect(furnaceBody).toContain('s.t[3]');
      expect(furnaceBody).toContain('s.n[2]');

      // frnHits must be cleared BEFORE this.b('card:furnace_blast', ...) and BEFORE this.p()
      const clearIdx = furnaceBody.indexOf('this.frnHits = 0;');
      const slotIdx = furnaceBody.indexOf("this.b('card:furnace_blast'");
      const pitchIdx = furnaceBody.indexOf('this.p()');
      expect(clearIdx).toBeGreaterThan(-1);
      expect(slotIdx).toBeGreaterThan(clearIdx);
      expect(pitchIdx).toBeGreaterThan(slotIdx);

      expect(furnaceBody).not.toMatch(/this\.renderVoice\s*\(\s*\[/);
      expect(furnaceBody).not.toMatch(/this\.renderVoice\s*\([^)]*,\s*\[/);
      expect(furnaceBody).not.toMatch(/\.push\s*\(\s*\{/);
      expect(furnaceBody).not.toMatch(/\bfilter\s*:\s*\{/);
      expect(furnaceBody).not.toContain('`');
      expect(furnaceBody).not.toMatch(/\bany\b/);
      expect(furnaceBody).not.toMatch(/\bfor\s*\([^)]*\bof\b/);

      const consumeBody = extractMethodBody(soundSrc, 'consumeSimEvents(');
      expect(consumeBody).toContain('this.frnHits = 0;');
      expect(consumeBody).not.toContain('`');
      expect(consumeBody).not.toMatch(/\bany\b/);
      expect(consumeBody).not.toMatch(/\bfor\s*\([^)]*\bof\b/);
      expect(consumeBody).not.toMatch(/new\s+(?:Array|Set|Map|Object)\b/);

      const resetBody = extractMethodBody(soundSrc, 'resetRun(');
      expect(resetBody).toContain('this.frnHits = 0;');

      const disposeBody = extractMethodBody(soundSrc, 'dispose(');
      expect(disposeBody).toContain('this.frnHits = 0;');

      const forbiddenStandaloneOrZombie = /(?:^|[^a-z])waves?(?:[^a-z]|$)|\bzombies?\b|僵尸|丧尸/i;
      const forbiddenCamelWave =
        /\b[wW]aves?(?!Shaper)[A-Z0-9_]|[a-z](?<!Periodic)Waves?(?!Shaper)(?![a-z])/;
      expect(forbiddenStandaloneOrZombie.test(soundSrc)).toBe(false);
      expect(forbiddenCamelWave.test(soundSrc)).toBe(false);
    });
  });
});
