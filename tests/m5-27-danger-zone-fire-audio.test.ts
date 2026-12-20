import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MAX_VOICES, ProceduralSoundEngine } from '../src/audio/soundEngine.ts';
import {
  computeSpatialPan,
  type AudioBufferLike,
  type AudioBufferSourceNodeLike,
  type AudioContextLike,
  type AudioContextStateLike,
  type AudioNodeLike,
  type AudioParamLike,
  type AudioWeaponKind,
  type BiquadFilterNodeLike,
  type DynamicsCompressorNodeLike,
  type GainNodeLike,
  type OscillatorNodeLike,
  type StereoPannerNodeLike,
  type TurretDelivery,
} from '../src/audio/types.ts';
import { ALL_UPGRADE_CARDS } from '../src/data/cardsExpansion.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import type { TurretId } from '../src/data/types.ts';
import { isMuzzleFlashDangerShot } from '../src/render/turretVisuals.ts';
import {
  DEFAULT_ASHER_SPEC,
  FIXED_DT_MS,
  TICK_RATE,
  TURRET_X,
  applyUpgradeCard,
  createSimState,
  stepSim,
  turretDefToCreateSimOptions,
  type AsherSpec,
  type FireEvent,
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
    seed: options.seed ?? 0x527001,
  });
  engine.unlock();
  ctx.markGraphInitialized();
  return { ctx, engine };
}

function captureIsolated(
  fn: (engine: ProceduralSoundEngine, ctx: MockAudioContext) => boolean,
  seed = 0x527001,
): { readonly snap: VoiceSnapshot; readonly ctx: MockAudioContext } {
  const { ctx, engine } = createUnlockedHarness({ seed });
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

function computeBandPower(
  signal: Float32Array,
  sr: number,
  winStartSec: number,
  winEndSec: number,
  freqStartHz: number,
  freqEndHz: number,
  freqStepHz = 80,
): number {
  const winStart = Math.floor(winStartSec * sr);
  const winEnd = Math.min(signal.length, Math.floor(winEndSec * sr));
  const winLen = Math.max(16, winEnd - winStart);
  let power = 0;
  for (let f = freqStartHz; f <= freqEndHz; f += freqStepHz) {
    const omega = (2 * Math.PI * f) / sr;
    let re = 0;
    let im = 0;
    for (let n = 0; n < winLen; n += 1) {
      const w = 0.5 * (1 - Math.cos((2 * Math.PI * n) / (winLen - 1)));
      const s = signal[winStart + n]! * w;
      re += s * Math.cos(omega * n);
      im -= s * Math.sin(omega * n);
    }
    power += (re * re + im * im) / (winLen * winLen);
  }
  return power;
}

function renderVoiceOffline(
  ctx: MockAudioContext,
  baseTimeSec: number,
  durationSec = 0.28,
): {
  readonly mix: Float32Array;
  readonly peakAbs: number;
  readonly rms: number;
  readonly hasNonFinite: boolean;
  readonly dangerBandPower: number;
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

  const dangerBandPower = computeBandPower(mix, sr, 0.008, 0.085, 1100, 2700, 80);

  return {
    mix,
    peakAbs,
    rms: Math.sqrt(sumSq / totalSamples),
    hasNonFinite,
    dangerBandPower,
  };
}

// ── Domain Tables ──────────────────────────────────────────────────────────

const ALL_DELIVERIES: readonly TurretDelivery[] = [
  'rapid_stream',
  'pierce_slug',
  'breach_scatter',
  'escalating_lance',
  'delayed_mortar',
  'returning_blade',
];

const DELIVERY_META: Readonly<
  Record<
    TurretDelivery,
    {
      readonly baseOscs: (inRedline: boolean) => number;
      readonly baseNoises: number;
      readonly baseDb: number;
      readonly tone0BaseHz: number;
      readonly hasHeatLift: boolean;
      readonly throttleMs: number;
    }
  >
> = {
  rapid_stream: {
    baseOscs: (inRedline) => (inRedline ? 2 : 1),
    baseNoises: 1,
    baseDb: -11,
    tone0BaseHz: 320,
    hasHeatLift: true,
    throttleMs: 38,
  },
  pierce_slug: {
    baseOscs: () => 2,
    baseNoises: 1,
    baseDb: -6.5,
    tone0BaseHz: 110,
    hasHeatLift: false,
    throttleMs: 80,
  },
  breach_scatter: {
    baseOscs: () => 1,
    baseNoises: 2,
    baseDb: -7,
    tone0BaseHz: 140,
    hasHeatLift: false,
    throttleMs: 70,
  },
  escalating_lance: {
    baseOscs: () => 2,
    baseNoises: 1,
    baseDb: -7.5,
    tone0BaseHz: 1400,
    hasHeatLift: false,
    throttleMs: 60,
  },
  delayed_mortar: {
    baseOscs: () => 2,
    baseNoises: 1,
    baseDb: -7,
    tone0BaseHz: 190,
    hasHeatLift: false,
    throttleMs: 80,
  },
  returning_blade: {
    baseOscs: () => 2,
    baseNoises: 1,
    baseDb: -7.5,
    tone0BaseHz: 760,
    hasHeatLift: false,
    throttleMs: 70,
  },
};

const ALL_LEGACY_KINDS: readonly AudioWeaponKind[] = [
  'heavy_cannon',
  'autocannon',
  'scattergun',
  'pierce_lance',
  'boomerang_blade',
  'incendiary_mortar',
];

const LEGACY_KIND_META: Readonly<
  Record<
    AudioWeaponKind,
    {
      readonly turretId: TurretId;
      readonly baseOscs: (inRedline: boolean) => number;
      readonly baseNoises: number;
      readonly baseDb: number;
      readonly tone0BaseHz: number;
      readonly hasHeatLift: boolean;
    }
  >
> = {
  heavy_cannon: {
    turretId: 'ridgebreaker',
    baseOscs: () => 1,
    baseNoises: 1,
    baseDb: -6,
    tone0BaseHz: 150,
    hasHeatLift: false,
  },
  autocannon: {
    turretId: 'ashrain',
    baseOscs: (inRedline) => (inRedline ? 2 : 1),
    baseNoises: 1,
    baseDb: -11,
    tone0BaseHz: 320,
    hasHeatLift: true,
  },
  scattergun: {
    turretId: 'mawbore',
    baseOscs: () => 1,
    baseNoises: 1,
    baseDb: -6.5,
    tone0BaseHz: 180,
    hasHeatLift: false,
  },
  pierce_lance: {
    turretId: 'ashlance',
    baseOscs: () => 2,
    baseNoises: 0,
    baseDb: -7,
    tone0BaseHz: 1800,
    hasHeatLift: false,
  },
  boomerang_blade: {
    turretId: 'tidereel',
    baseOscs: () => 1,
    baseNoises: 1,
    baseDb: -8,
    tone0BaseHz: 680,
    hasHeatLift: false,
  },
  incendiary_mortar: {
    turretId: 'cinderlob',
    baseOscs: () => 1,
    baseNoises: 1,
    baseDb: -7,
    tone0BaseHz: 190,
    hasHeatLift: false,
  },
};

const ALL_TURRET_IDS: readonly TurretId[] = [
  'ridgebreaker',
  'ashrain',
  'cinderlob',
  'mawbore',
  'ashlance',
  'tidereel',
];

const NON_DANGER_HEAT_INPUTS: ReadonlyArray<{
  readonly label: string;
  readonly value: number | undefined;
  readonly isZeroEquivalent: boolean;
}> = [
  { label: 'undefined', value: undefined, isZeroEquivalent: true },
  { label: '0', value: 0, isZeroEquivalent: true },
  { label: '0.3', value: 0.3, isZeroEquivalent: true },
  { label: '0.7', value: 0.7, isZeroEquivalent: true },
  { label: '0.85', value: 0.85, isZeroEquivalent: false },
  { label: '0.9', value: 0.9, isZeroEquivalent: false },
  { label: '-0.5', value: -0.5, isZeroEquivalent: true },
  { label: 'NaN', value: Number.NaN, isZeroEquivalent: true },
  { label: '+Infinity', value: Number.POSITIVE_INFINITY, isZeroEquivalent: true },
  { label: '-Infinity', value: Number.NEGATIVE_INFINITY, isZeroEquivalent: true },
  { label: '"0.99" as number', value: '0.99' as unknown as number, isZeroEquivalent: true },
];

function dbToGain(db: number): number {
  return Math.pow(10, db / 20);
}

function extractPitchFromTone0(
  osc0: OscSnapshot,
  tone0BaseHz: number,
  hasHeatLift: boolean,
  clampedHeat: number,
): number {
  const heatLift =
    hasHeatLift && clampedHeat > 0.7 ? 1 + ((clampedHeat - 0.7) / 0.3) * 0.22 : 1;
  return osc0.freqOps[0]!.value / (tone0BaseHz * heatLift);
}

function assertDangerStrainOscillator(
  osc: OscSnapshot,
  baseTimeSec: number,
  baseDb: number,
  pitch: number,
  clampedHeat: number,
  label: string,
): void {
  const dangerT = Math.min(1, Math.max(0, (clampedHeat - 0.9) / 0.1));
  const expectedBase = dbToGain(baseDb);
  const expectedDur = 0.055 + dangerT * 0.02;

  expect(osc.type, `${label} type`).toBe('triangle');
  expect(osc.startedAt, `${label} +8ms onset`).toBeCloseTo(baseTimeSec + 0.008, 6);
  expect(osc.freqOps.length, `${label} freq sweep ops`).toBe(2);
  expect(osc.freqOps[0]!.value, `${label} startHz`).toBeCloseTo((1080 + dangerT * 260) * pitch, 6);
  expect(osc.freqOps[1]!.value, `${label} endHz`).toBeCloseTo((1480 + dangerT * 340) * pitch, 6);
  expect(osc.freqOps[1]!.time - osc.freqOps[0]!.time, `${label} duration`).toBeCloseTo(
    expectedDur,
    6,
  );

  expect(osc.filter, `${label} bandpass filter`).not.toBeNull();
  expect(osc.filter!.type, `${label} filter type`).toBe('bandpass');
  expect(osc.filter!.qOps[0]!.value, `${label} filter Q`).toBeCloseTo(4.4, 6);
  expect(osc.filter!.freqOps.length, `${label} filter sweep ops`).toBe(2);
  expect(osc.filter!.freqOps[0]!.value, `${label} fltStartHz`).toBeCloseTo(
    (1650 + dangerT * 380) * pitch,
    6,
  );
  expect(osc.filter!.freqOps[1]!.value, `${label} fltEndHz`).toBeCloseTo(
    (2250 + dangerT * 420) * pitch,
    6,
  );

  const gOps = osc.gainOps!;
  expect(gOps.length, `${label} ADR envelope ops`).toBe(4);
  expect(gOps[0]!.op).toBe('set');
  expect(gOps[0]!.value).toBe(0);
  expect(gOps[0]!.time).toBeCloseTo(baseTimeSec + 0.008, 6);
  expect(gOps[1]!.op).toBe('lin');
  expect(gOps[1]!.time - gOps[0]!.time).toBeCloseTo(0.001, 6);
  expect(gOps[1]!.value, `${label} peakGain`).toBeCloseTo(
    expectedBase * (0.18 + dangerT * 0.08),
    6,
  );
  expect(gOps[2]!.op).toBe('exp');
  expect(gOps[3]!.op).toBe('lin');
  expect(gOps[3]!.value).toBe(0);
  expect(gOps[3]!.time - gOps[0]!.time).toBeCloseTo(expectedDur, 6);
}

function makeStaticTideProvider(spec: AsherSpec, count: number): (tide: number) => TideConfig {
  return (tide: number) => ({
    tide,
    name: `M5-27 高热警戒第 ${tide} 潮`,
    isBossTide: false,
    intermissionTicks: 20,
    groups: [
      {
        spec,
        count,
        spawnIntervalTicks: 1,
        startDelayTicks: 0,
        laneX: [TURRET_X],
      },
    ],
  });
}

function extractBalancedBlock(source: string, needle: string): string {
  const start = source.indexOf(needle);
  if (start === -1) {
    throw new Error(`Block not found: ${needle}`);
  }
  const openBrace = source.indexOf('{', start);
  if (openBrace === -1) {
    throw new Error(`Opening brace not found for: ${needle}`);
  }
  let depth = 0;
  for (let i = openBrace; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        return source.slice(start, i + 1);
      }
    }
  }
  throw new Error(`Unclosed block for: ${needle}`);
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('M5-27 6/6 Turret playTurretFire (>90% heat) Danger-Zone High-Pressure Thermal Strain Audio', () => {
  describe('1. 100% SHA-256 bit-exact backward compatibility for heatRatio <= 0.90, malformed inputs & untouched legacy playFire', () => {
    it('preserves 100% SHA-256 bit-exact parity across all 6 playTurretFire deliveries (inRedline false & true) for heatRatio <= 0.90 & malformed values', async () => {
      for (const delivery of ALL_DELIVERIES) {
        const meta = DELIVERY_META[delivery];
        for (const inRedline of [false, true]) {
          const baseOscCount = meta.baseOscs(inRedline);
          const zeroSnap = captureIsolated(
            (e) => e.playTurretFire(delivery, inRedline, 0),
            0x527101,
          ).snap;
          expect(zeroSnap.played, `${delivery}:${inRedline}:0`).toBe(true);
          expect(zeroSnap.oscs.length, `${delivery}:${inRedline}:0 oscs`).toBe(baseOscCount);
          expect(zeroSnap.noises.length, `${delivery}:${inRedline}:0 noises`).toBe(meta.baseNoises);
          const zeroSha = await sha256Json(zeroSnap);

          for (const tc of NON_DANGER_HEAT_INPUTS) {
            const res = captureIsolated(
              (e) => e.playTurretFire(delivery, inRedline, tc.value),
              0x527101,
            ).snap;
            expect(res.played, `${delivery}:${inRedline}:${tc.label}`).toBe(true);
            expect(res.oscs.length, `${delivery}:${inRedline}:${tc.label} oscs`).toBe(baseOscCount);
            expect(res.noises.length, `${delivery}:${inRedline}:${tc.label} noises`).toBe(
              meta.baseNoises,
            );
            // Zero +8ms danger-strain oscillator on any heatRatio <= 0.90
            for (const o of res.oscs) {
              expect(o.startedAt, `${delivery}:${inRedline}:${tc.label} no +8ms onset`).toBeCloseTo(
                1.0,
                6,
              );
            }
            if (!meta.hasHeatLift || tc.isZeroEquivalent) {
              expect(
                await sha256Json(res),
                `${delivery}:${inRedline}:${tc.label} SHA-256 parity`,
              ).toBe(zeroSha);
            }
          }
        }
      }
    });

    it('keeps legacy playFire without delivery 100% backward-compatible (unmodified) across all 6 kinds & turret IDs for <= 0.90, malformed inputs, and > 0.90 heat', async () => {
      const legacyHeatInputs: ReadonlyArray<{
        readonly label: string;
        readonly value: number | undefined;
        readonly isZeroEquivalent: boolean;
      }> = [
        ...NON_DANGER_HEAT_INPUTS,
        { label: '0.901', value: 0.901, isZeroEquivalent: false },
        { label: '0.95', value: 0.95, isZeroEquivalent: false },
        { label: '0.96', value: 0.96, isZeroEquivalent: false },
        { label: '1.0', value: 1.0, isZeroEquivalent: false },
        { label: '1.5', value: 1.5, isZeroEquivalent: false },
      ];

      for (const kind of ALL_LEGACY_KINDS) {
        const meta = LEGACY_KIND_META[kind];
        for (const inRedline of [false, true]) {
          const baseOscCount = meta.baseOscs(inRedline);
          const zeroSnap = captureIsolated(
            (e) => e.playFire(kind, 0, inRedline),
            0x527102,
          ).snap;
          expect(zeroSnap.played, `${kind}:${inRedline}:0`).toBe(true);
          expect(zeroSnap.oscs.length, `${kind}:${inRedline}:0 oscs`).toBe(baseOscCount);
          expect(zeroSnap.noises.length, `${kind}:${inRedline}:0 noises`).toBe(meta.baseNoises);
          const zeroSha = await sha256Json(zeroSnap);

          for (const tc of legacyHeatInputs) {
            for (const alias of [kind, meta.turretId] as const) {
              const res = captureIsolated(
                (e) => e.playFire(alias, tc.value, inRedline),
                0x527102,
              ).snap;
              expect(res.played, `${alias}:${inRedline}:${tc.label}`).toBe(true);
              expect(res.oscs.length, `${alias}:${inRedline}:${tc.label} legacy oscs unchanged`).toBe(
                baseOscCount,
              );
              expect(res.noises.length, `${alias}:${inRedline}:${tc.label} noises unchanged`).toBe(
                meta.baseNoises,
              );
              // Legacy playFire without delivery must NEVER append +8ms danger-strain tone
              for (const o of res.oscs) {
                expect(o.startedAt, `${alias}:${inRedline}:${tc.label} no +8ms onset`).toBeCloseTo(
                  1.0,
                  6,
                );
              }
              if (!meta.hasHeatLift || tc.isZeroEquivalent) {
                expect(
                  await sha256Json(res),
                  `${alias}:${inRedline}:${tc.label} SHA-256 legacy parity`,
                ).toBe(zeroSha);
              }
            }
          }
        }
      }

      // Explicit locked-contract check matching tests/audio.test.ts:
      // legacy playFire('autocannon', 0.95) with omitted inRedline uses 1 oscillator (no danger chirp)
      const legacyCrit = captureIsolated((e) => e.playFire('autocannon', 0.95), 0x527103).snap;
      expect(legacyCrit.played).toBe(true);
      expect(legacyCrit.oscs.length).toBe(1);
      expect(legacyCrit.oscs[0]!.startedAt).toBeCloseTo(1.0, 6);

      // And explicit inRedline=true at 0.95 keeps exactly 2 oscillators (triangle + resonant sine, no 3rd chirp)
      const legacyCritRedline = captureIsolated(
        (e) => e.playFire('autocannon', 0.95, true),
        0x527103,
      ).snap;
      expect(legacyCritRedline.played).toBe(true);
      expect(legacyCritRedline.oscs.length).toBe(2);
      expect(legacyCritRedline.oscs[1]!.type).toBe('sine');
      expect(legacyCritRedline.oscs[1]!.filter).toBeNull();
    });
  });

  describe('2. Danger-zone high-pressure thermal strain layer (heatRatio > 0.90) across all 6 playTurretFire deliveries & playFire delivery routing', () => {
    it('adds exact +1 filtered triangle thermal-strain valve chirp at +8ms across all 6 playTurretFire deliveries (inRedline false & true) while keeping baseline layers intact', async () => {
      for (const delivery of ALL_DELIVERIES) {
        const meta = DELIVERY_META[delivery];
        for (const inRedline of [false, true]) {
          const baseOscCount = meta.baseOscs(inRedline);
          const cold = captureIsolated(
            (e) => e.playTurretFire(delivery, inRedline, 0.3),
            0x527201,
          ).snap;
          const danger = captureIsolated(
            (e) => e.playTurretFire(delivery, inRedline, 0.95),
            0x527201,
          ).snap;

          const label = `playTurretFire:${delivery}:redline=${inRedline}`;
          expect(danger.played, label).toBe(true);
          expect(danger.oscs.length, `${label} osc count (+1 danger)`).toBe(baseOscCount + 1);
          expect(danger.noises.length, `${label} noise count unchanged`).toBe(meta.baseNoises);

          if (!meta.hasHeatLift) {
            expect(
              await sha256Json(danger.oscs.slice(0, baseOscCount)),
              `${label} baseline tones bit-identical`,
            ).toBe(await sha256Json(cold.oscs));
            expect(
              await sha256Json(danger.noises),
              `${label} baseline noises bit-identical`,
            ).toBe(await sha256Json(cold.noises));
          } else {
            // rapid_stream keeps tone 0 (+ optional redline tone 1) and noise 0 intact with heatLift
            expect(danger.oscs[0]!.type).toBe('triangle');
            expect(danger.oscs[0]!.startedAt).toBeCloseTo(1.0, 6);
            if (inRedline) {
              expect(danger.oscs[1]!.type).toBe('sine');
              expect(danger.oscs[1]!.startedAt).toBeCloseTo(1.0, 6);
            }
          }

          const pitch = extractPitchFromTone0(
            danger.oscs[0]!,
            meta.tone0BaseHz,
            meta.hasHeatLift,
            0.95,
          );
          expect(pitch, `${label} valid pitch jitter`).toBeGreaterThan(0.9);
          expect(pitch, `${label} valid pitch jitter`).toBeLessThan(1.1);

          const strainOsc = danger.oscs[baseOscCount]!;
          assertDangerStrainOscillator(strainOsc, 1.0, meta.baseDb, pitch, 0.95, label);
        }
      }
    });

    it('routes playFire(delivery, ...) and playFire(turretId, ..., delivery) across all 6 turrets straight to playTurretFire with bit-exact SHA-256 danger-strain parity (inRedline false & true)', async () => {
      for (const turretId of ALL_TURRET_IDS) {
        const delivery = TURRET_BY_ID[turretId].delivery;
        const meta = DELIVERY_META[delivery];

        for (const inRedline of [false, true]) {
          const baseOscCount = meta.baseOscs(inRedline);
          const directDanger = captureIsolated(
            (e) => e.playTurretFire(delivery, inRedline, 0.96),
            0x527202,
          ).snap;
          const viaDeliveryArg = captureIsolated(
            (e) => e.playFire(turretId, 0.96, inRedline, delivery),
            0x527202,
          ).snap;
          const viaDeliveryWeaponId = captureIsolated(
            (e) => e.playFire(delivery, 0.96, inRedline),
            0x527202,
          ).snap;

          const label = `playFire-routed:${turretId}(${delivery}):redline=${inRedline}`;
          const directSha = await sha256Json(directDanger);

          expect(viaDeliveryArg.played, `${label} explicit delivery arg`).toBe(true);
          expect(viaDeliveryArg.oscs.length, `${label} explicit delivery oscs`).toBe(
            baseOscCount + 1,
          );
          expect(await sha256Json(viaDeliveryArg), `${label} explicit delivery SHA-256 parity`).toBe(
            directSha,
          );

          expect(viaDeliveryWeaponId.played, `${label} delivery weaponId`).toBe(true);
          expect(viaDeliveryWeaponId.oscs.length, `${label} delivery weaponId oscs`).toBe(
            baseOscCount + 1,
          );
          expect(
            await sha256Json(viaDeliveryWeaponId),
            `${label} delivery weaponId SHA-256 parity`,
          ).toBe(directSha);

          const pitch = extractPitchFromTone0(
            viaDeliveryArg.oscs[0]!,
            meta.tone0BaseHz,
            meta.hasHeatLift,
            0.96,
          );
          assertDangerStrainOscillator(
            viaDeliveryArg.oscs[baseOscCount]!,
            1.0,
            meta.baseDb,
            pitch,
            0.96,
            label,
          );
        }

        // Omitted inRedlineOverride at 0.96 derives inRedline = false (> 0.90) and routes identically to playTurretFire(delivery, false, 0.96)
        const directOmitted = captureIsolated(
          (e) => e.playTurretFire(delivery, false, 0.96),
          0x527202,
        ).snap;
        const viaOmittedOverride = captureIsolated(
          (e) => e.playFire(turretId, 0.96, undefined, delivery),
          0x527202,
        ).snap;
        expect(
          await sha256Json(viaOmittedOverride),
          `playFire(${turretId}, 0.96, undefined, ${delivery}) parity`,
        ).toBe(await sha256Json(directOmitted));
      }
    });

    it('escalates strictly monotonically across 0.92 < 0.95 < 0.98 < 1.0, respects exact > 0.90 boundary, and clamps plateau at 1.0 === 1.5 === 99 === Number.MAX_VALUE', async () => {
      const ramp = [0.92, 0.95, 0.98, 1.0] as const;

      for (const delivery of ALL_DELIVERIES) {
        const meta = DELIVERY_META[delivery];
        const baseOscCount = meta.baseOscs(false);

        // [R158-3 P2] Exact unified threshold boundary across visual (M5-26) & audio (M5-27):
        // 0.90 stays redline (0 danger tone, isMuzzleFlashDangerShot === false), 0.901 enters danger (+1 tone, true)
        expect(isMuzzleFlashDangerShot(false, 0.9, 0.9)).toBe(false);
        expect(isMuzzleFlashDangerShot(false, 0.901, 0.9)).toBe(true);
        const atThreshold = captureIsolated(
          (e) => e.playTurretFire(delivery, false, 0.9),
          0x527203,
        ).snap;
        const justAbove = captureIsolated(
          (e) => e.playTurretFire(delivery, false, 0.901),
          0x527203,
        ).snap;
        expect(atThreshold.oscs.length, `${delivery}@0.90`).toBe(baseOscCount);
        expect(justAbove.oscs.length, `${delivery}@0.901`).toBe(baseOscCount + 1);

        let prevStartHz = 0;
        let prevEndHz = 0;
        let prevDur = 0;
        let prevFltStart = 0;
        let prevFltEnd = 0;
        let prevPeakGain = 0;
        let fullDangerSnap: VoiceSnapshot | null = null;

        for (const heat of ramp) {
          const snap = captureIsolated(
            (e) => e.playTurretFire(delivery, false, heat),
            0x527203,
          ).snap;
          expect(snap.oscs.length, `${delivery}@${heat}`).toBe(baseOscCount + 1);
          const strain = snap.oscs[baseOscCount]!;
          const pitch = extractPitchFromTone0(snap.oscs[0]!, meta.tone0BaseHz, meta.hasHeatLift, heat);
          assertDangerStrainOscillator(strain, 1.0, meta.baseDb, pitch, heat, `${delivery}@${heat}`);

          const startHz = strain.freqOps[0]!.value;
          const endHz = strain.freqOps[1]!.value;
          const dur = strain.freqOps[1]!.time - strain.freqOps[0]!.time;
          const fltStart = strain.filter!.freqOps[0]!.value;
          const fltEnd = strain.filter!.freqOps[1]!.value;
          const peakGain = getPeakGainFromOps(strain.gainOps);

          expect(startHz, `${delivery}@${heat} startHz monotonic`).toBeGreaterThan(prevStartHz);
          expect(endHz, `${delivery}@${heat} endHz monotonic`).toBeGreaterThan(prevEndHz);
          expect(dur, `${delivery}@${heat} duration monotonic`).toBeGreaterThan(prevDur);
          expect(fltStart, `${delivery}@${heat} fltStart monotonic`).toBeGreaterThan(prevFltStart);
          expect(fltEnd, `${delivery}@${heat} fltEnd monotonic`).toBeGreaterThan(prevFltEnd);
          expect(peakGain, `${delivery}@${heat} peakGain monotonic`).toBeGreaterThan(prevPeakGain);

          prevStartHz = startHz;
          prevEndHz = endHz;
          prevDur = dur;
          prevFltStart = fltStart;
          prevFltEnd = fltEnd;
          prevPeakGain = peakGain;
          fullDangerSnap = snap;
        }

        // Plateau clamp: 1.0 === 1.5 === 99 === Number.MAX_VALUE
        const fullSha = await sha256Json(fullDangerSnap);
        for (const over of [1.5, 99, Number.MAX_VALUE]) {
          const overSnap = captureIsolated(
            (e) => e.playTurretFire(delivery, false, over),
            0x527203,
          ).snap;
          expect(overSnap.oscs.length, `${delivery}@${over}`).toBe(baseOscCount + 1);
          expect(await sha256Json(overSnap), `${delivery}@${over} plateau SHA-256`).toBe(fullSha);
        }
      }

      // Also verify plateau clamping on delivery-routed playFire
      const routedFull = captureIsolated(
        (e) => e.playFire('ridgebreaker', 1.0, false, 'pierce_slug'),
        0x527204,
      ).snap;
      const routedFullSha = await sha256Json(routedFull);
      for (const over of [1.5, 99]) {
        const viaArgSnap = captureIsolated(
          (e) => e.playFire('ridgebreaker', over, false, 'pierce_slug'),
          0x527204,
        ).snap;
        const viaIdSnap = captureIsolated(
          (e) => e.playFire('pierce_slug', over, false),
          0x527204,
        ).snap;
        expect(
          await sha256Json(viaArgSnap),
          `playFire:ridgebreaker+pierce_slug@${over} plateau`,
        ).toBe(routedFullSha);
        expect(await sha256Json(viaIdSnap), `playFire:pierce_slug@${over} plateau`).toBe(
          routedFullSha,
        );
      }
    });

    it('consumes ZERO extra PRNG steps and leaks ZERO stale scratch into subsequent <= 0.90 or legacy playFire shots across all 6 deliveries', async () => {
      for (const delivery of ALL_DELIVERIES) {
        const runPair = async (firstHeat: number) => {
          const h = createUnlockedHarness({ seed: 0x527205 });
          expect(h.engine.playTurretFire(delivery, true, firstHeat)).toBe(true);
          h.ctx.advanceTime(0.2);

          const o1 = h.ctx.oscillators.length;
          const b1 = h.ctx.bufferSources.length;
          const p1 = h.ctx.panners.length;
          const playedSame = h.engine.playTurretFire(delivery, false, 0.3);
          const snapSame = sliceVoiceSnapshot(h.ctx, playedSame, o1, b1, p1);

          h.ctx.advanceTime(0.2);
          const o2 = h.ctx.oscillators.length;
          const b2 = h.ctx.bufferSources.length;
          const p2 = h.ctx.panners.length;
          const playedProbe = h.engine.playFire('ridgebreaker', 0.2, false);
          const snapProbe = sliceVoiceSnapshot(h.ctx, playedProbe, o2, b2, p2);

          h.engine.dispose();
          return {
            sameOscs: snapSame.oscs.length,
            sameSha: await sha256Json(snapSame),
            probeSha: await sha256Json(snapProbe),
          };
        };

        const coldPair = await runPair(0.3);
        const dangerPair = await runPair(0.99);
        expect(dangerPair.sameOscs, `${delivery} follow-up osc count`).toBe(
          DELIVERY_META[delivery].baseOscs(false),
        );
        expect(dangerPair.sameSha, `${delivery} follow-up zero scratch bleed`).toBe(coldPair.sameSha);
        expect(dangerPair.probeSha, `${delivery} follow-up zero extra PRNG steps`).toBe(
          coldPair.probeSha,
        );
      }

      // Cross-path scratch isolation: danger-zone playTurretFire (writes filtered triangle into slot 1)
      // -> subsequent legacy playFire('ashrain', 0.8, true) (uses slot 1 as unfiltered sine)
      const runCrossPathPair = async (firstHeat: number) => {
        const h = createUnlockedHarness({ seed: 0x527206 });
        expect(h.engine.playTurretFire('breach_scatter', false, firstHeat)).toBe(true);
        h.ctx.advanceTime(0.2);
        const o1 = h.ctx.oscillators.length;
        const b1 = h.ctx.bufferSources.length;
        const p1 = h.ctx.panners.length;
        const playedFollow = h.engine.playFire('ashrain', 0.8, true);
        const snapFollow = sliceVoiceSnapshot(h.ctx, playedFollow, o1, b1, p1);
        h.engine.dispose();
        return snapFollow;
      };
      const coldFollow = await runCrossPathPair(0.3);
      const dangerFollow = await runCrossPathPair(0.98);
      expect(dangerFollow.oscs.length).toBe(2);
      expect(dangerFollow.oscs[1]!.filter).toBeNull(); // no leaked bandpass filter in slot 1!
      expect(await sha256Json(dangerFollow)).toBe(await sha256Json(coldFollow));
    });
  });

  describe('3. Offline PCM render across all 6 deliveries at heatRatio = 1.0 (no clipping + measurable high-band delta)', () => {
    it('stays strictly below 0.95 peak amplitude with zero NaN and clear high-band spectral lift over heatRatio = 0.85 across all 6 deliveries (inRedline false & true)', () => {
      for (const delivery of ALL_DELIVERIES) {
        for (const inRedline of [false, true]) {
          const safeH = createUnlockedHarness({ seed: 0x527301 });
          expect(safeH.engine.playTurretFire(delivery, inRedline, 0.85)).toBe(true);
          const safePcm = renderVoiceOffline(safeH.ctx, 1.0);
          safeH.engine.dispose();

          const dangerH = createUnlockedHarness({ seed: 0x527301 });
          expect(dangerH.engine.playTurretFire(delivery, inRedline, 1.0)).toBe(true);
          const dangerPcm = renderVoiceOffline(dangerH.ctx, 1.0);
          dangerH.engine.dispose();

          const label = `${delivery}:redline=${inRedline}`;
          expect(safePcm.hasNonFinite, `${label} safe finite`).toBe(false);
          expect(dangerPcm.hasNonFinite, `${label} danger finite`).toBe(false);
          expect(dangerPcm.peakAbs, `${label} non-silent`).toBeGreaterThan(0.05);
          expect(dangerPcm.peakAbs, `${label} strictly below 0.95 clipping ceiling`).toBeLessThan(
            0.95,
          );

          // High-band spectral delta of the residual (PCM(1.0) - PCM(0.85)) in 1100..2700 Hz over [8ms..85ms]
          const delta = new Float32Array(dangerPcm.mix.length);
          let deltaPeak = 0;
          for (let i = 0; i < delta.length; i += 1) {
            const d = dangerPcm.mix[i]! - safePcm.mix[i]!;
            delta[i] = d;
            const a = Math.abs(d);
            if (a > deltaPeak) deltaPeak = a;
          }
          const deltaBandPower = computeBandPower(delta, 44100, 0.008, 0.085, 1100, 2700, 40);
          expect(deltaPeak, `${label} audible time-domain delta over 0.85`).toBeGreaterThan(0.005);
          expect(
            deltaBandPower,
            `${label} measurable high-band spectral delta over 0.85`,
          ).toBeGreaterThan(1e-8);
        }
      }
    });
  });

  describe('4. Throttle-first, fail-closed guards, spatial pan, voice cap & dispose() zero leaks', () => {
    it('enforces throttle-first during danger-zone fire: 0 WebAudio nodes & 0 PRNG advance while throttled, resumes cleanly past cooldown', async () => {
      for (const delivery of ['pierce_slug', 'rapid_stream'] as const) {
        const cooldownMs = DELIVERY_META[delivery].throttleMs;
        const spammed = createUnlockedHarness({ seed: 0x527401 });
        const clean = createUnlockedHarness({ seed: 0x527401 });

        expect(spammed.engine.playTurretFire(delivery, false, 0.96)).toBe(true);
        expect(clean.engine.playTurretFire(delivery, false, 0.96)).toBe(true);

        const nodesAfterFirst = spammed.ctx.allVoiceNodes.length;
        const throttledBefore = spammed.engine.getTelemetry().throttledCount;

        for (const frac of [0, 0.3, 0.7]) {
          spammed.ctx.currentTime = 1.0 + (cooldownMs / 1000) * frac;
          expect(spammed.engine.playTurretFire(delivery, false, 0.99)).toBe(false);
        }
        expect(spammed.ctx.allVoiceNodes.length, `${delivery} 0 nodes while throttled`).toBe(
          nodesAfterFirst,
        );
        expect(spammed.engine.getTelemetry().throttledCount).toBe(throttledBefore + 3);

        const resumeTime = 1.0 + cooldownMs / 1000 + 0.005;
        spammed.ctx.currentTime = resumeTime;
        clean.ctx.currentTime = resumeTime;

        const oS = spammed.ctx.oscillators.length;
        const bS = spammed.ctx.bufferSources.length;
        const pS = spammed.ctx.panners.length;
        const oC = clean.ctx.oscillators.length;
        const bC = clean.ctx.bufferSources.length;
        const pC = clean.ctx.panners.length;

        const playedS = spammed.engine.playTurretFire(delivery, false, 0.98);
        const playedC = clean.engine.playTurretFire(delivery, false, 0.98);
        expect(playedS).toBe(true);
        expect(playedC).toBe(true);

        const snapS = sliceVoiceSnapshot(spammed.ctx, playedS, oS, bS, pS);
        const snapC = sliceVoiceSnapshot(clean.ctx, playedC, oC, bC, pC);
        expect(snapS.oscs.length).toBe(DELIVERY_META[delivery].baseOscs(false) + 1);
        expect(await sha256Json(snapS), `${delivery} post-throttle PRNG parity`).toBe(
          await sha256Json(snapC),
        );

        spammed.engine.dispose();
        clean.engine.dispose();
      }
    });

    it('fails closed (0 nodes) when locked/muted/masterVolume=0/suspended/disposed, preserves spatial pan, and dispose() disconnects 100% of nodes idempotently', () => {
      const ctx = new MockAudioContext(44100);
      const engine = new ProceduralSoundEngine({ contextFactory: () => ctx, seed: 0x527402 });

      // Locked
      expect(engine.playTurretFire('pierce_slug', false, 0.97)).toBe(false);
      expect(engine.playFire('ridgebreaker', 0.97, false, 'pierce_slug')).toBe(false);
      expect(engine.playFire('pierce_slug', 0.97, false)).toBe(false);
      expect(ctx.allVoiceNodes.length).toBe(0);

      // Unlocked + muted
      engine.unlock();
      ctx.markGraphInitialized();
      engine.setMuted(true);
      expect(engine.playTurretFire('pierce_slug', false, 0.97)).toBe(false);
      expect(ctx.allVoiceNodes.length).toBe(0);

      // Unmuted + masterVolume === 0
      engine.setMuted(false);
      engine.setMasterVolume(0);
      expect(engine.playTurretFire('pierce_slug', false, 0.97)).toBe(false);
      expect(ctx.allVoiceNodes.length).toBe(0);

      // Suspended context
      engine.setMasterVolume(1);
      ctx.state = 'suspended';
      expect(engine.playTurretFire('pierce_slug', false, 0.97)).toBe(false);
      expect(ctx.allVoiceNodes.length).toBe(0);

      // Running + spatial pan left
      ctx.state = 'running';
      engine.setNextVoicePanFromX(120);
      expect(engine.playTurretFire('pierce_slug', false, 0.97)).toBe(true);
      expect(ctx.oscillators.length).toBe(3);
      expect(ctx.bufferSources.length).toBe(1);
      expect(ctx.panners.length).toBe(1);
      expect(ctx.panners[0]!.pan.value).toBeCloseTo(computeSpatialPan(120), 6);
      expect(ctx.panners[0]!.pan.value).toBeLessThan(0);
      expect(engine.getTelemetry().activeVoices).toBe(1);

      // dispose() stops & disconnects 100% of tracked nodes idempotently
      engine.dispose();
      expect(engine.getTelemetry().activeVoices).toBe(0);
      for (const node of ctx.allVoiceNodes) {
        expect(node.disconnectCount).toBeGreaterThanOrEqual(1);
      }
      const afterDispose = ctx.allVoiceNodes.length;
      expect(engine.playTurretFire('pierce_slug', false, 0.97)).toBe(false);
      expect(engine.playFire('ridgebreaker', 0.97, false, 'pierce_slug')).toBe(false);
      expect(engine.playFire('pierce_slug', 0.97, false)).toBe(false);
      expect(ctx.allVoiceNodes.length).toBe(afterDispose);

      expect(() => engine.dispose()).not.toThrow();
      expect(engine.playTurretFire('rapid_stream', true, 1.0)).toBe(false);
      expect(ctx.allVoiceNodes.length).toBe(afterDispose);
    });

    it('keeps activeVoices bounded within MAX_VOICES under a 120-tick 60Hz danger-zone multi-turret storm with zero Set iterators and clean release', () => {
      const h = createUnlockedHarness({ seed: 0x527403 });
      const iterSpy = vi.spyOn(Set.prototype, Symbol.iterator);
      const valuesSpy = vi.spyOn(Set.prototype, 'values');

      for (let tick = 0; tick < 120; tick += 1) {
        h.ctx.currentTime = 1.0 + tick / 60;
        const delivery = ALL_DELIVERIES[tick % ALL_DELIVERIES.length]!;
        const heatRatio = 0.91 + (tick % 10) * 0.01;
        h.engine.playTurretFire(delivery, tick % 2 === 0, heatRatio);
        expect(h.engine.getTelemetry().activeVoices).toBeLessThanOrEqual(MAX_VOICES);
      }

      expect(iterSpy).not.toHaveBeenCalled();
      expect(valuesSpy).not.toHaveBeenCalled();
      expect(h.engine.getTelemetry().playedCount).toBeGreaterThan(60);

      h.ctx.triggerAllEnded();
      expect(h.engine.getTelemetry().activeVoices).toBe(0);
      for (const node of h.ctx.allVoiceNodes) {
        expect(node.disconnectCount).toBeGreaterThanOrEqual(1);
      }
      h.engine.dispose();
    });
  });

  describe('5. Real stepSim + consumeSimEvents E2E across all 6 turrets (cold vs redline vs danger zone)', () => {
    it('emits exact +1 danger-strain triangle oscillator in danger zone (~0.95) vs 0 extra oscillators in cold (~0.25) and redline (<=0.90) across all 6 turrets', () => {
      const fireSingleRealShot = (
        turretId: TurretId,
        mode: 'cold' | 'redline' | 'danger',
      ): {
        readonly fireEv: FireEvent;
        readonly overheated: boolean;
        readonly snap: VoiceSnapshot;
      } => {
        const def = TURRET_BY_ID[turretId];
        const opts = turretDefToCreateSimOptions(def);
        const state = createSimState(7527, {
          ...opts,
          turretSpec: {
            ...opts.turretSpec,
            critChance: 0,
            spreadRad: 0,
            heatSpreadRad: 0,
          },
          enableUpgrades: false,
          totalTides: 2,
          tideProvider: makeStaticTideProvider(
            { ...DEFAULT_ASHER_SPEC, maxHp: 5000, speed: 0, radius: 16, kbResist: 1 },
            1,
          ),
        });

        // Position one distant target so no hit/kill happens on the firing tick
        stepSim(state, { aimX: TURRET_X, aimY: 220, holdFire: false });
        if (state.ashers[0]) {
          state.ashers[0].x = TURRET_X;
          state.ashers[0].y = 120;
        }

        const maxHeat = state.turret.spec.maxHeat;
        const coolPerTick = state.turret.spec.coolRate / TICK_RATE;
        const heatPerShot = state.turret.spec.heatPerShot;
        state.turret.fireCooldown = 0;
        state.turret.overheated = false;

        let throttleTier: 0 | 1 = 1;
        if (mode === 'cold') {
          state.turret.heat = Math.max(0, 0.25 * maxHeat - heatPerShot + coolPerTick);
        } else if (mode === 'redline') {
          // Tier 0 (0.45x heat/shot) keeps even high-heat turrets (cinderlob 22.5*0.45=10.125) inside redline <= 0.90
          throttleTier = 0;
          state.turret.throttleTier = 0;
          state.turret.heat = Math.min(
            0.89 * maxHeat - heatPerShot * 0.45 + coolPerTick,
            0.76 * maxHeat + coolPerTick,
          );
        } else {
          // Danger zone: target post-shot heatRatio = 0.95 (strictly > 0.90 and strictly < 1.00, no overheat lock!)
          state.turret.heat = 0.95 * maxHeat - heatPerShot + coolPerTick;
        }

        const { ctx, engine } = createUnlockedHarness({ seed: 0x527501 });
        // Seed a non-zero pending pan to confirm consumeSimEvents 'fire' still centers turret fire pan
        engine.setNextVoicePanFromX(120);

        const origPlayTurretFire = engine.playTurretFire.bind(engine);
        let capturedFireSnap: VoiceSnapshot | null = null;
        vi.spyOn(engine, 'playTurretFire').mockImplementation(
          (delivery?: TurretDelivery, inRedline?: boolean, heatRatio?: number) => {
            const oscStart = ctx.oscillators.length;
            const bufStart = ctx.bufferSources.length;
            const panStart = ctx.panners.length;
            const played = origPlayTurretFire(delivery, inRedline, heatRatio);
            capturedFireSnap = sliceVoiceSnapshot(ctx, played, oscStart, bufStart, panStart);
            return played;
          },
        );

        ctx.advanceTime(FIXED_DT_MS / 1000);
        const evs = stepSim(state, {
          aimX: TURRET_X,
          aimY: 220,
          holdFire: true,
          throttleTier,
        });
        engine.consumeSimEvents(evs);
        const fireEv = evs.find((e): e is FireEvent => e.type === 'fire');
        engine.dispose();

        expect(fireEv, `${turretId}:${mode} must emit real stepSim fire event`).toBeDefined();
        expect(capturedFireSnap, `${turretId}:${mode} must route to playTurretFire`).not.toBeNull();
        return {
          fireEv: fireEv!,
          overheated: state.turret.overheated,
          snap: capturedFireSnap!,
        };
      };

      for (const turretId of ALL_TURRET_IDS) {
        const def = TURRET_BY_ID[turretId];
        const meta = DELIVERY_META[def.delivery];

        const cold = fireSingleRealShot(turretId, 'cold');
        expect(cold.fireEv.delivery, `${turretId} cold delivery`).toBe(def.delivery);
        expect(cold.fireEv.heatRatio, `${turretId} cold heatRatio`).toBeLessThanOrEqual(0.5);
        expect(cold.overheated, `${turretId} cold not overheated`).toBe(false);
        expect(cold.snap.played).toBe(true);
        expect(cold.snap.oscs.length, `${turretId} cold oscs`).toBe(
          meta.baseOscs(Boolean(cold.fireEv.inRedline)),
        );
        expect(cold.snap.pans.length, `${turretId} cold centered fire pan`).toBe(0);

        const redline = fireSingleRealShot(turretId, 'redline');
        expect(redline.fireEv.delivery, `${turretId} redline delivery`).toBe(def.delivery);
        expect(redline.fireEv.inRedline, `${turretId} redline active`).toBe(true);
        expect(redline.fireEv.heatRatio, `${turretId} redline <= 0.90`).toBeLessThanOrEqual(0.9);
        expect(redline.fireEv.heatRatio, `${turretId} redline >= 0.70`).toBeGreaterThanOrEqual(0.7);
        expect(redline.overheated, `${turretId} redline not overheated`).toBe(false);
        expect(redline.snap.played).toBe(true);
        expect(redline.snap.oscs.length, `${turretId} redline baseline oscs (no danger chirp)`).toBe(
          meta.baseOscs(true),
        );

        const danger = fireSingleRealShot(turretId, 'danger');
        expect(danger.fireEv.delivery, `${turretId} danger delivery`).toBe(def.delivery);
        expect(danger.fireEv.heatRatio, `${turretId} danger > 0.90`).toBeGreaterThan(0.9);
        expect(danger.fireEv.heatRatio, `${turretId} danger < 1.00`).toBeLessThan(1.0);
        expect(danger.overheated, `${turretId} danger right below overheat lock`).toBe(false);
        expect(danger.snap.played).toBe(true);
        const expectedDangerBase = meta.baseOscs(Boolean(danger.fireEv.inRedline));
        expect(danger.snap.oscs.length, `${turretId} danger +1 strain osc`).toBe(
          expectedDangerBase + 1,
        );
        expect(danger.snap.noises.length, `${turretId} danger noises unchanged`).toBe(
          meta.baseNoises,
        );
        expect(danger.snap.pans.length, `${turretId} danger centered fire pan`).toBe(0);

        const baseTimeSec = 1.0 + FIXED_DT_MS / 1000;
        const pitch = extractPitchFromTone0(
          danger.snap.oscs[0]!,
          meta.tone0BaseHz,
          meta.hasHeatLift,
          danger.fireEv.heatRatio,
        );
        assertDangerStrainOscillator(
          danger.snap.oscs[expectedDangerBase]!,
          baseTimeSec,
          meta.baseDb,
          pitch,
          danger.fireEv.heatRatio,
          `stepSim:${turretId}:danger`,
        );
      }

      // [Audit R48-4 P2] Same-tick overheat-climax fire(heatRatio=1.0) + overheat(entered:true) across all 6 turrets:
      // both voices coexist cleanly within MAX_VOICES with bounded offline PCM (< 0.95) & 0 NaNs
      for (const turretId of ALL_TURRET_IDS) {
        const def = TURRET_BY_ID[turretId];
        const opts = turretDefToCreateSimOptions(def);
        const state = createSimState(7528, {
          ...opts,
          turretSpec: { ...opts.turretSpec, critChance: 0, spreadRad: 0, heatSpreadRad: 0 },
          enableUpgrades: false,
          totalTides: 2,
          tideProvider: makeStaticTideProvider(
            { ...DEFAULT_ASHER_SPEC, maxHp: 5000, speed: 0, radius: 16, kbResist: 1 },
            1,
          ),
        });
        stepSim(state, { aimX: TURRET_X, aimY: 220, holdFire: false });
        if (state.ashers[0]) {
          state.ashers[0].x = TURRET_X;
          state.ashers[0].y = 120;
        }
        state.turret.heat = state.turret.spec.maxHeat - 0.05;
        state.turret.fireCooldown = 0;
        state.turret.overheated = false;

        const { ctx, engine } = createUnlockedHarness({ seed: 0x527599 });
        ctx.advanceTime(FIXED_DT_MS / 1000);
        const evs = stepSim(state, { aimX: TURRET_X, aimY: 220, holdFire: true });
        const fireEv = evs.find((e): e is FireEvent => e.type === 'fire');
        const ovEv = evs.find((e) => e.type === 'overheat' && e.entered === true);
        expect(fireEv, `${turretId} overheat-climax fire`).toBeDefined();
        expect(ovEv, `${turretId} overheat-climax overheat(entered:true)`).toBeDefined();
        expect(state.turret.overheated).toBe(true);

        const osc0 = ctx.oscillators.length;
        const buf0 = ctx.bufferSources.length;
        const pan0 = ctx.panners.length;
        engine.consumeSimEvents(evs);
        expect(engine.getTelemetry().activeVoices).toBeLessThanOrEqual(MAX_VOICES);
        const combinedSnap = sliceVoiceSnapshot(ctx, true, osc0, buf0, pan0);
        // Must contain fire baseline + danger-strain triangle (+8ms) + overheat jam tones (square + sine)
        expect(
          combinedSnap.oscs.some((o) => o.type === 'triangle' && o.startedAt! - (1.0 + FIXED_DT_MS / 1000) > 0.005),
          `${turretId} overheat-climax includes +8ms danger-strain triangle`,
        ).toBe(true);
        expect(
          combinedSnap.oscs.some((o) => o.type === 'square'),
          `${turretId} overheat-climax includes breach-jam square`,
        ).toBe(true);
        const pcm = renderVoiceOffline(ctx, 1.0 + FIXED_DT_MS / 1000, 0.35);
        expect(pcm.hasNonFinite, `${turretId} climax PCM 0 NaN`).toBe(false);
        expect(pcm.peakAbs, `${turretId} climax combined fire+overheat PCM peak < 0.95`).toBeLessThan(0.95);
        engine.dispose();
      }

      // [Audit R48-4 P2] #26 chassis-cryo-inversion-core (redline [0.10, 0.35]) live stepSim:
      // danger chirp stays silent in [0.10..0.35] & [0.36..0.90], triggers cleanly at 0.95 (> 0.90)
      {
        const opts = turretDefToCreateSimOptions(TURRET_BY_ID.ashrain);
        const state = createSimState(7530, {
          ...opts,
          turretSpec: { ...opts.turretSpec, critChance: 0, spreadRad: 0, heatSpreadRad: 0 },
          enableUpgrades: false,
          totalTides: 6,
          tideProvider: makeStaticTideProvider(
            { ...DEFAULT_ASHER_SPEC, maxHp: 5000, speed: 0, radius: 16, kbResist: 1 },
            1,
          ),
        });
        state.tide = 5;
        expect(applyUpgradeCard(state, 'chassis-cryo-inversion-core', ALL_UPGRADE_CARDS)).toBe(true);
        expect([state.turret.redlineMinRatio, state.turret.redlineMaxRatio]).toEqual([0.1, 0.35]);
        state.phase = 'combat';
        stepSim(state, { aimX: TURRET_X, aimY: 220, holdFire: false });
        if (state.ashers[0]) {
          state.ashers[0].x = TURRET_X;
          state.ashers[0].y = 120;
        }
        const maxHeat = state.turret.spec.maxHeat;
        const heatPerShot = state.turret.spec.heatPerShot;
        for (const [label, targetPost, expectDanger] of [
          ['cryo-redline-0.25', 0.25, false],
          ['cryo-warm-0.60', 0.6, false],
          ['cryo-danger-0.95', 0.95, true],
        ] as const) {
          state.turret.heat = Math.max(0, targetPost * maxHeat - heatPerShot);
          state.turret.overheated = false;
          state.turret.fireCooldown = 0;
          const { ctx, engine } = createUnlockedHarness({ seed: 0x52759a });
          ctx.advanceTime(FIXED_DT_MS / 1000);
          const evs = stepSim(state, { aimX: TURRET_X, aimY: 220, holdFire: true });
          const fireEv = evs.find((e): e is FireEvent => e.type === 'fire');
          expect(fireEv, `#26 ${label}: real fire event emitted`).toBeDefined();
          expect(
            fireEv!.heatRatio > 0.9,
            `#26 ${label}: heatRatio=${fireEv!.heatRatio.toFixed(3)} matches expectDanger=${expectDanger}`,
          ).toBe(expectDanger);
          const osc0 = ctx.oscillators.length;
          engine.consumeSimEvents(evs);
          const hasStrain = ctx.oscillators
            .slice(osc0)
            .some((o) => o.type === 'triangle' && o.startedAt! - (1.0 + FIXED_DT_MS / 1000) > 0.005);
          expect(hasStrain, `#26 ${label} danger strain === ${expectDanger}`).toBe(expectDanger);
          engine.dispose();
        }
      }

      // [Audit R48-4 P2] Low-sample-rate (8000 Hz) Nyquist safety for 2250+420=2670Hz danger-strain bandpass sweep
      {
        const ctx8k = new MockAudioContext(8000);
        const engine8k = new ProceduralSoundEngine({ contextFactory: () => ctx8k, seed: 0x527588 });
        engine8k.unlock();
        ctx8k.markGraphInitialized();
        ctx8k.currentTime = 1.0;
        expect(engine8k.playTurretFire('escalating_lance', true, 1.0)).toBe(true);
        expect(ctx8k.filters.length, '8kHz danger fire allocates filters').toBeGreaterThan(0);
        for (const f of ctx8k.filters) {
          for (const op of f.frequency.ops) {
            expect(op.value, '8kHz filter freq strictly below Nyquist (4000 Hz)').toBeLessThan(4000);
          }
        }
        const pcm8k = renderVoiceOffline(ctx8k, 1.0, 0.25);
        expect(pcm8k.hasNonFinite).toBe(false);
        expect(pcm8k.peakAbs).toBeLessThan(0.95);
        engine8k.dispose();
      }

      // [Audit R50-2 P2] Widened redlineMaxRatio (> 0.90, e.g. 0.94) MUST sync audio danger-strain threshold
      // 1:1 with visual isMuzzleFlashDangerShot (0.92/0.94 stay baseline, 0.96 triggers +1 strain escalating to 1.0;
      // >= 1.0 suppresses cleanly with 0 NaN; <= 0.90 or malformed falls back to > 0.90 bit-identically)
      {
        const base092 = captureIsolated((e) => e.playTurretFire('pierce_slug', true, 0.9, 0.9), 0x52759c).snap;
        const widened092 = captureIsolated((e) => e.playTurretFire('pierce_slug', true, 0.92, 0.94), 0x52759c).snap;
        const widened094 = captureIsolated((e) => e.playTurretFire('pierce_slug', true, 0.94, 0.94), 0x52759c).snap;
        const widened096 = captureIsolated((e) => e.playTurretFire('pierce_slug', true, 0.96, 0.94), 0x52759c).snap;
        const widened100 = captureIsolated((e) => e.playTurretFire('pierce_slug', true, 1.0, 0.94), 0x52759c).snap;
        const fullRedline100 = captureIsolated((e) => e.playTurretFire('pierce_slug', true, 1.0, 1.0), 0x52759c).snap;
        const overFull150 = captureIsolated((e) => e.playTurretFire('pierce_slug', true, 1.0, 1.5), 0x52759c).snap;

        expect(isMuzzleFlashDangerShot(false, 0.92, 0.94)).toBe(false);
        expect(isMuzzleFlashDangerShot(false, 0.94, 0.94)).toBe(false);
        expect(isMuzzleFlashDangerShot(false, 0.96, 0.94)).toBe(true);
        expect(widened092.oscs.length, 'R50-2 widened 0.94 @ heat 0.92 stays 2-osc baseline').toBe(base092.oscs.length);
        expect(widened094.oscs.length, 'R50-2 widened 0.94 @ heat 0.94 stays 2-osc baseline').toBe(base092.oscs.length);
        expect(widened096.oscs.length, 'R50-2 widened 0.94 @ heat 0.96 emits +1 danger-strain osc').toBe(
          base092.oscs.length + 1,
        );
        expect(widened100.oscs.length, 'R50-2 widened 0.94 @ heat 1.00 emits +1 danger-strain osc').toBe(
          base092.oscs.length + 1,
        );
        expect(widened100.oscs[2]!.freqOps[0]!.value).toBeGreaterThan(widened096.oscs[2]!.freqOps[0]!.value);
        expect(fullRedline100.oscs.length, 'R50-2 redlineMax=1.0 @ heat 1.0 stays baseline (no div-by-zero)').toBe(
          base092.oscs.length,
        );
        expect(overFull150.oscs.length, 'R50-2 redlineMax=1.5 @ heat 1.0 stays baseline').toBe(base092.oscs.length);

        // Via playFire & consumeSimEvents(events, 0.94) + FireEventLike.redlineMaxRatio
        const viaPlayFireSilent = captureIsolated(
          (e) => e.playFire('ridgebreaker', 0.92, true, 'pierce_slug', 0.94),
          0x52759c,
        ).snap;
        const viaPlayFireDanger = captureIsolated(
          (e) => e.playFire('ridgebreaker', 0.96, false, 'pierce_slug', 0.94),
          0x52759c,
        ).snap;
        expect(viaPlayFireSilent.oscs.length).toBe(base092.oscs.length);
        expect(viaPlayFireDanger.oscs.length).toBe(base092.oscs.length + 1);

        const { ctx: c1, engine: e1 } = createUnlockedHarness({ seed: 0x52759d });
        e1.consumeSimEvents(
          [
            {
              type: 'fire',
              tick: 1,
              weaponId: 'ridgebreaker',
              delivery: 'pierce_slug',
              muzzleX: TURRET_X,
              muzzleY: 810,
              angle: -Math.PI / 2,
              heatRatio: 0.92,
              inRedline: true,
            },
          ],
          0.94,
        );
        expect(c1.oscillators.length, 'R50-2 consumeSimEvents(events, 0.94) @ 0.92 stays 2-osc baseline').toBe(
          base092.oscs.length,
        );
        e1.dispose();

        // Also via FireEventLike.redlineMaxRatio on 1-arg consumeSimEvents
        const { ctx: c2, engine: e2 } = createUnlockedHarness({ seed: 0x52759d });
        e2.consumeSimEvents([
          {
            type: 'fire',
            tick: 2,
            weaponId: 'ridgebreaker',
            delivery: 'pierce_slug',
            heatRatio: 0.92,
            inRedline: true,
            redlineMaxRatio: 0.94,
          },
        ]);
        expect(c2.oscillators.length, 'R50-2 FireEventLike.redlineMaxRatio=0.94 @ 0.92 stays 2-osc baseline').toBe(
          base092.oscs.length,
        );
        c2.advanceTime(0.5);
        const oscBeforeDanger = c2.oscillators.length;
        e2.consumeSimEvents([
          {
            type: 'fire',
            tick: 3,
            weaponId: 'ridgebreaker',
            delivery: 'pierce_slug',
            heatRatio: 0.96,
            inRedline: false,
            redlineMaxRatio: 0.94,
          },
        ]);
        expect(
          c2.oscillators.length - oscBeforeDanger,
          'R50-2 FireEventLike.redlineMaxRatio=0.94 @ 0.96 emits +1 danger-strain osc',
        ).toBe(base092.oscs.length + 1);
        e2.dispose();

        // [Audit R51-3 P2] Non-finite event.redlineMaxRatio (NaN / ±Infinity) MUST NOT shadow valid redlineMaxRatioOverride (0.94)
        for (const badEvMax of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY] as const) {
          const { ctx: cBad, engine: eBad } = createUnlockedHarness({ seed: 0x52759e });
          eBad.consumeSimEvents(
            [
              {
                type: 'fire',
                tick: 4,
                weaponId: 'ridgebreaker',
                delivery: 'pierce_slug',
                heatRatio: 0.92,
                inRedline: true,
                redlineMaxRatio: badEvMax,
              },
            ],
            0.94,
          );
          expect(
            cBad.oscillators.length,
            `R51-3 bad event.redlineMaxRatio=${String(badEvMax)} falls back to override 0.94 (2-osc baseline)`,
          ).toBe(base092.oscs.length);
          eBad.dispose();
        }

        // Cryo narrowed 0.35 & malformed NaN/Inf/-0.5 still respect >= 0.90 floor
        for (const badMax of [0.35, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -0.5] as const) {
          const snap95 = captureIsolated((e) => e.playTurretFire('pierce_slug', false, 0.95, badMax), 0x52759c).snap;
          const snap90 = captureIsolated((e) => e.playTurretFire('pierce_slug', false, 0.9, badMax), 0x52759c).snap;
          expect(snap90.oscs.length, `R50-2 floor(${String(badMax)}) @ 0.90 stays baseline`).toBe(base092.oscs.length);
          expect(snap95.oscs.length, `R50-2 floor(${String(badMax)}) @ 0.95 triggers danger strain`).toBe(
            base092.oscs.length + 1,
          );
        }

        // [Audit R52-R2 #5 P2] playRedlineWarnPulse(heatRatio, redlineMaxRatio?) scales urgency over [max(redlineMaxRatio, 0.9), 1.0]:
        // with redlineMaxRatio=0.95 at heatRatio=0.951, urgency=(0.951-0.95)/0.05=0.02 (pitch ~1.0084x), NOT hardcoded 0.51 (pitch ~1.214x)!
        const { ctx: cW1, engine: eW1 } = createUnlockedHarness({ seed: 0x52759f });
        expect(eW1.playRedlineWarnPulse(0.951, 0.95)).toBe(true);
        const startHzWidened = cW1.oscillators[0]!.frequency.ops[0]!.value;
        expect(startHzWidened, 'R52-R2 #5 widened 0.95 @ 0.951 pitch ~1190Hz, not 1433Hz').toBeCloseTo(
          1180 * (1 + ((0.951 - 0.95) / 0.05) * 0.42),
          1,
        );
        cW1.advanceTime(0.45);
        expect(eW1.playRedlineWarnPulse(0.951, 0.95), 'R52-R2 #5 throttled at 450ms (< 515ms)').toBe(false);
        cW1.advanceTime(0.07);
        expect(eW1.playRedlineWarnPulse(0.951, 0.95), 'R52-R2 #5 resumes at 520ms (>= 515ms)').toBe(true);
        cW1.advanceTime(0.6);
        const oscDeg = cW1.oscillators.length;
        expect(eW1.playRedlineWarnPulse(1.0, 1.0)).toBe(true);
        expect(cW1.oscillators[oscDeg]!.frequency.ops[0]!.value).toBeCloseTo(1180, 3);
        eW1.dispose();

        // [Audit R56 #4 P2] playRedlineWarnPulse must clamp finite heatRatio to [0, 1] before urgency division
        // so large finite heatRatio (2e307, 1e308) stays at urgency=1.0 (1675.6Hz, 280ms) instead of overflowing to +Inf -> 0!
        for (const hugeHeat of [2e307, 1e308] as const) {
          const { ctx: cHuge, engine: eHuge } = createUnlockedHarness({ seed: 0x560401 });
          expect(eHuge.playRedlineWarnPulse(hugeHeat)).toBe(true);
          expect(
            cHuge.oscillators[0]!.frequency.ops[0]!.value,
            `R56-4 playRedlineWarnPulse(${hugeHeat}) pitch matches urgency=1.0 (1675.6Hz)`,
          ).toBeCloseTo(1180 * 1.42, 1);
          cHuge.advanceTime(0.3);
          expect(
            eHuge.playRedlineWarnPulse(hugeHeat),
            `R56-4 playRedlineWarnPulse(${hugeHeat}) resumes at 300ms (>= 280ms, not collapsed to 520ms)`,
          ).toBe(true);
          eHuge.dispose();
        }

        // [Audit R53B #2 P2] Legacy playFire('autocannon', heatRatio, undefined, undefined, redlineMaxRatio) &
        // consumeSimEvents({ type: 'fire', weaponId: 'autocannon', heatRatio, redlineMaxRatio }) MUST honor widened redlineMaxRatio!
        const { ctx: cAc1, engine: eAc1 } = createUnlockedHarness({ seed: 0x53b201 });
        expect(eAc1.playFire('autocannon', 0.93, undefined, undefined, 0.95)).toBe(true);
        expect(cAc1.oscillators.length, 'R53B-2 direct playFire(autocannon, 0.93, ..., 0.95) emits 2-osc redline overtone').toBe(2);
        cAc1.advanceTime(0.2);
        const oscAcBefore96 = cAc1.oscillators.length;
        expect(eAc1.playFire('autocannon', 0.96, undefined, undefined, 0.95)).toBe(true);
        expect(
          cAc1.oscillators.length - oscAcBefore96,
          'R53B-2 direct playFire(autocannon, 0.96, ..., 0.95) outside widened redline emits 1 osc',
        ).toBe(1);
        cAc1.advanceTime(0.2);
        const oscAcBeforeEv = cAc1.oscillators.length;
        eAc1.consumeSimEvents([
          { type: 'fire', weaponId: 'autocannon', heatRatio: 0.93, redlineMaxRatio: 0.95 },
        ]);
        expect(
          cAc1.oscillators.length - oscAcBeforeEv,
          'R53B-2 consumeSimEvents(autocannon, 0.93, max=0.95) emits 2-osc redline overtone',
        ).toBe(2);
        cAc1.advanceTime(0.2);
        const oscAcBeforeBad = cAc1.oscillators.length;
        expect(eAc1.playFire('autocannon', 0.93, undefined, undefined, Number.NaN)).toBe(true);
        expect(
          cAc1.oscillators.length - oscAcBeforeBad,
          'R53B-2 non-finite redlineMaxRatio falls back to 0.90 (0.93 outside redline -> 1 osc)',
        ).toBe(1);
        eAc1.dispose();
      }
    });
  });

  describe('6. Static zero-GC & terminology hygiene on src/audio/soundEngine.ts', () => {
    it('enforces zero inline allocations, zero template strings, zero any/for-of, and zero forbidden words in playTurretFire, playFire, and danger-strain helper', () => {
      const soundSrc = readFileSync(resolve(process.cwd(), 'src/audio/soundEngine.ts'), 'utf8');

      expect(soundSrc).toContain('DANGER_HEAT_AUDIO_THRESHOLD = 0.9');

      const playFireBody = extractBalancedBlock(soundSrc, '\n  playFire(');
      const playTurretFireBody = extractBalancedBlock(soundSrc, '\n  playTurretFire(');
      const helperMatch = soundSrc.match(/\nfunction \w*DangerStrain\w*\(/);
      expect(helperMatch, 'zero-GC danger strain helper must exist in soundEngine.ts').not.toBeNull();
      const helperBody = extractBalancedBlock(soundSrc, helperMatch![0]);

      for (const [label, body] of [
        ['playFire', playFireBody],
        ['playTurretFire', playTurretFireBody],
        ['dangerStrainHelper', helperBody],
      ] as const) {
        expect(body, `${label} no inline tones array in renderVoice`).not.toMatch(
          /this\.renderVoice\s*\(\s*\[/,
        );
        expect(body, `${label} no inline noises array in renderVoice`).not.toMatch(
          /this\.renderVoice\s*\([^)]*,\s*\[/,
        );
        expect(body, `${label} no new allocations`).not.toMatch(/\bnew\s+[A-Za-z]/);
        expect(body, `${label} no template strings`).not.toContain('`');
        expect(body, `${label} no any`).not.toMatch(/\bany\b/);
        expect(body, `${label} no for..of`).not.toMatch(/\bfor\s*\([^)]*\bof\b/);
      }

      // Scope invariant: appendDangerStrainTone is wired strictly in playTurretFire (all 6 deliveries)
      // and NEVER in legacy playFire switch (100% locked backward compatibility for legacy callers).
      expect(playFireBody, 'legacy playFire must NOT call appendDangerStrainTone').not.toContain(
        'appendDangerStrainTone',
      );
      expect(
        playTurretFireBody.match(/appendDangerStrainTone\(/g)?.length ?? 0,
        'playTurretFire must call appendDangerStrainTone for all 6 canonical deliveries',
      ).toBe(6);

      // Helper itself must not contain any array literal '[' except indexed scratch views s.t[...], and must not advance PRNG
      expect(helperBody).not.toMatch(/=\s*\[/);
      expect(helperBody).not.toContain('nextRandom');
      expect(helperBody).not.toContain('this.p(');

      // Whole-file forbidden terminology redline
      const forbiddenStandaloneOrZombie = /(?:^|[^a-z])waves?(?:[^a-z]|$)|\bzombies?\b|僵尸|丧尸/i;
      const forbiddenCamelWave =
        /\b[wW]aves?(?!Shaper)[A-Z0-9_]|[a-z](?<!Periodic)Waves?(?!Shaper)(?![a-z])/;
      expect(forbiddenStandaloneOrZombie.test(soundSrc)).toBe(false);
      expect(forbiddenCamelWave.test(soundSrc)).toBe(false);
    });
  });
});
