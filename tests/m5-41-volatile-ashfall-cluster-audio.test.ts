import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  MAX_VOICES,
  ProceduralSoundEngine,
  VOLATILE_ASHFALL_BLAST_THROTTLE_MS,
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
  ALL_UPGRADE_CARDS,
  BATCH4B1_EXPANSION_CARDS,
} from '../src/data/cardsExpansion.ts';
import {
  DEFAULT_ASHER_SPEC,
  DEFAULT_TURRET_SPEC,
  FIXED_DT_MS,
  TURRET_X,
  applyUpgradeCard,
  createSimState,
  stepSim,
  type Asher,
  type SimState,
  type TideConfig,
  type VolatileAshfallBlastEvent,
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
  failNextOscillator = false;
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
    if (this.failNextOscillator) {
      this.failNextOscillator = false;
      throw new Error('Injected oscillator creation failure');
    }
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
    seed: options.seed ?? 0x541001,
  });
  engine.unlock();
  ctx.markGraphInitialized();
  return { ctx, engine };
}

function captureIsolated(
  fn: (engine: ProceduralSoundEngine, ctx: MockAudioContext) => boolean,
  seed = 0x541001,
  sampleRate = 44100,
): { readonly snap: VoiceSnapshot; readonly ctx: MockAudioContext } {
  const { ctx, engine } = createUnlockedHarness({ seed, sampleRate });
  const played = fn(engine, ctx);
  const snap = sliceVoiceSnapshot(ctx, played, 0, 0, 0);
  engine.dispose();
  return { snap, ctx };
}

function captureEventIsolated(
  events: readonly VolatileAshfallBlastEvent[],
  seed = 0x541001,
  sampleRate = 44100,
): {
  readonly snap: VoiceSnapshot;
  readonly ctx: MockAudioContext;
  readonly playedCount: number;
  readonly throttledCount: number;
} {
  const { ctx, engine } = createUnlockedHarness({ seed, sampleRate });
  engine.consumeSimEvents(events);
  const snap = sliceVoiceSnapshot(ctx, ctx.oscillators.length > 0, 0, 0, 0);
  const tel = engine.getTelemetry();
  engine.dispose();
  return { snap, ctx, playedCount: tel.playedCount, throttledCount: tel.throttledCount };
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
  durationSec = 0.34,
): {
  readonly peakAbs: number;
  readonly rms: number;
  readonly hasNonFinite: boolean;
  readonly bellBandPower: number;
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

  // Measure volcanic molten-bell overtone band power in 800..2200 Hz during [18ms..210ms]
  const winStart = Math.floor(0.018 * sr);
  const winEnd = Math.min(totalSamples, Math.floor(0.21 * sr));
  const winLen = Math.max(16, winEnd - winStart);
  const taperSamples = Math.max(1, Math.min(Math.floor(0.004 * sr), Math.floor(winLen / 4)));
  let bellBandPower = 0;
  for (let f = 800; f <= 2200; f += 25) {
    if (f >= sr * 0.45) break;
    const omega = (2 * Math.PI * f) / sr;
    let re = 0;
    let im = 0;
    for (let n = 0; n < winLen; n += 1) {
      let w = 1;
      if (n < taperSamples) {
        w = 0.5 * (1 - Math.cos((Math.PI * n) / taperSamples));
      } else if (n > winLen - 1 - taperSamples) {
        w = 0.5 * (1 - Math.cos((Math.PI * (winLen - 1 - n)) / taperSamples));
      }
      const s = mix[winStart + n]! * w;
      re += s * Math.cos(omega * n);
      im -= s * Math.sin(omega * n);
    }
    bellBandPower += (re * re + im * im) / (winLen * winLen);
  }

  return {
    peakAbs,
    rms: Math.sqrt(sumSq / totalSamples),
    hasNonFinite,
    bellBandPower,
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
    name: `M5-41 硝灰爆燃第 ${tide} 潮`,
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
    x: 160,
    y: 400,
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
    contactDamage: 100,
    reward: 10,
    isBoss: false,
    formIndex: 0,
    hitFlashMs: 0,
    ...overrides,
  };
}

function makeVolatileAshfallBlastEvent(
  overrides: Partial<VolatileAshfallBlastEvent> = {},
): VolatileAshfallBlastEvent {
  return {
    type: 'volatile_ashfall_blast',
    tick: 10,
    targetId: 410,
    x: TURRET_X,
    y: 400,
    radiusPx: 110,
    damage: 46,
    hitCount: 6,
    hitTurret: false,
    ...overrides,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('M5-41 #41 volatile_ashfall_blast large-cluster (hitCount >= 6) volcanic molten-bell resonance audio', () => {
  describe('1. Bit-exact backward compatibility when hitCount is omitted, non-finite, or < 6 (baseline lock)', () => {
    it('produces 100% SHA-256 bit-identical WebAudio graph & follow-up PRNG state for omitted/0/-0/1..5/5.9/-5/NaN/±Inf/non-numeric hitCount across BOTH hitTurret=false and hitTurret=true', async () => {
      const nonClusterInputs: ReadonlyArray<{
        readonly label: string;
        readonly hitCount: number;
      }> = [
        { label: 'undefined', hitCount: undefined as unknown as number },
        { label: '0', hitCount: 0 },
        { label: '-0', hitCount: -0 },
        { label: '1', hitCount: 1 },
        { label: '2', hitCount: 2 },
        { label: '3', hitCount: 3 },
        { label: '4', hitCount: 4 },
        { label: '5', hitCount: 5 },
        { label: '5.9', hitCount: 5.9 },
        { label: '5.9999', hitCount: 5.9999 },
        { label: '-5', hitCount: -5 },
        { label: 'NaN', hitCount: Number.NaN },
        { label: '+Infinity', hitCount: Number.POSITIVE_INFINITY },
        { label: '-Infinity', hitCount: Number.NEGATIVE_INFINITY },
        { label: '"7" as number', hitCount: '7' as unknown as number },
      ];

      for (const hitTurret of [false, true] as const) {
        const expectedOscs = hitTurret ? 4 : 2;
        const baseline = captureIsolated(
          (e) => e.playVolatileAshfallBlast(120, hitTurret),
          0x541101,
        );
        expect(baseline.snap.played).toBe(true);
        expect(baseline.snap.oscs.length).toBe(expectedOscs);
        expect(baseline.snap.noises.length).toBe(2);
        const baselineSha = await sha256Json(baseline.snap);

        // Capture follow-up PRNG state after direct baseline call
        const baseChain = createUnlockedHarness({ seed: 0x541101 });
        expect(baseChain.engine.playVolatileAshfallBlast(120, hitTurret)).toBe(true);
        baseChain.ctx.advanceTime(0.2);
        const bOsc = baseChain.ctx.oscillators.length;
        const bBuf = baseChain.ctx.bufferSources.length;
        const bPan = baseChain.ctx.panners.length;
        const baseFollowPlayed = baseChain.engine.playFire('ridgebreaker');
        const baseFollowSha = await sha256Json(
          sliceVoiceSnapshot(baseChain.ctx, baseFollowPlayed, bOsc, bBuf, bPan),
        );
        baseChain.engine.dispose();

        for (const tc of nonClusterInputs) {
          const evRes = captureEventIsolated(
            [
              makeVolatileAshfallBlastEvent({
                x: TURRET_X,
                radiusPx: 120,
                hitCount: tc.hitCount,
                hitTurret,
              }),
            ],
            0x541101,
          );
          expect(evRes.snap.played, `hitTurret=${hitTurret} ${tc.label}`).toBe(true);
          expect(evRes.snap.oscs.length, `hitTurret=${hitTurret} ${tc.label} oscs`).toBe(
            expectedOscs,
          );
          expect(evRes.snap.noises.length, `hitTurret=${hitTurret} ${tc.label} noises`).toBe(2);
          expect(
            await sha256Json(evRes.snap),
            `hitTurret=${hitTurret} ${tc.label} SHA-256 parity`,
          ).toBe(baselineSha);

          // Follow-up PRNG parity
          const chain = createUnlockedHarness({ seed: 0x541101 });
          chain.engine.consumeSimEvents([
            makeVolatileAshfallBlastEvent({
              x: TURRET_X,
              radiusPx: 120,
              hitCount: tc.hitCount,
              hitTurret,
            }),
          ]);
          chain.ctx.advanceTime(0.2);
          const oS = chain.ctx.oscillators.length;
          const nS = chain.ctx.bufferSources.length;
          const pS = chain.ctx.panners.length;
          const fPlayed = chain.engine.playFire('ridgebreaker');
          const fSha = await sha256Json(sliceVoiceSnapshot(chain.ctx, fPlayed, oS, nS, pS));
          expect(fSha, `hitTurret=${hitTurret} ${tc.label} follow-up PRNG parity`).toBe(
            baseFollowSha,
          );
          chain.engine.dispose();
        }
      }
    });

    it('preserves exact baseline parity across default, min (40), mid (110), and max (220) radiusPx when hitCount <= 5 for BOTH hitTurret=false and hitTurret=true', async () => {
      for (const hitTurret of [false, true] as const) {
        for (const radiusPx of [undefined, 40, 110, 220] as const) {
          const base = captureIsolated(
            (e) => e.playVolatileAshfallBlast(radiusPx, hitTurret),
            0x541102,
          );
          const with5Hits = captureEventIsolated(
            [
              makeVolatileAshfallBlastEvent({
                x: TURRET_X,
                radiusPx: radiusPx as number,
                hitCount: 5,
                hitTurret,
              }),
            ],
            0x541102,
          );
          expect(with5Hits.snap.oscs.length).toBe(hitTurret ? 4 : 2);
          expect(with5Hits.snap.noises.length).toBe(2);
          expect(await sha256Json(with5Hits.snap)).toBe(await sha256Json(base.snap));
        }
      }
    });
  });

  describe('2. Large-cluster (hitCount >= 6) volcanic molten-bell overtone resonance, escalation, plateau, duration invariance, & scratch hygiene', () => {
    it('appends exact +1 staggered (+20ms) triangle bandpass molten-bell overtone (toneIdx 2 for normal -> 3 oscs, toneIdx 4 for hitTurret -> 5 oscs) while keeping baseline layers bit-identical', async () => {
      const radiusPx = 130;
      const radiusNorm = (radiusPx - 40) / 180;
      const gainScale = 0.84 + radiusNorm * 0.18;
      const durScale = 0.88 + radiusNorm * 0.24;

      for (const hitTurret of [false, true] as const) {
        const baseOscCount = hitTurret ? 4 : 2;
        const base = captureIsolated(
          (e) => e.playVolatileAshfallBlast(radiusPx, hitTurret),
          0x541201,
        );
        const cluster = captureEventIsolated(
          [
            makeVolatileAshfallBlastEvent({
              x: TURRET_X,
              radiusPx,
              hitCount: 6,
              hitTurret,
            }),
          ],
          0x541201,
        );

        expect(cluster.snap.played).toBe(true);
        expect(cluster.snap.oscs.length).toBe(baseOscCount + 1);
        expect(cluster.snap.noises.length).toBe(2);

        // Baseline tones and noises remain 100% SHA-256 bit-identical
        expect(await sha256Json(cluster.snap.oscs.slice(0, baseOscCount))).toBe(
          await sha256Json(base.snap.oscs),
        );
        expect(await sha256Json(cluster.snap.noises)).toBe(await sha256Json(base.snap.noises));

        // Extract exact pitch factor from Tone 0: sine (118 - radiusNorm * 22) * pitch
        const pitch = base.snap.oscs[0]!.freqOps[0]!.value / (118 - radiusNorm * 22);
        expect(pitch).toBeGreaterThanOrEqual(0.95);
        expect(pitch).toBeLessThanOrEqual(1.05);

        const bellOsc = cluster.snap.oscs[baseOscCount]!;
        expect(bellOsc.type).toBe('triangle');
        expect(bellOsc.startedAt).toBeCloseTo(1.0 + 0.02, 6);
        expect(bellOsc.startedAt! - base.snap.oscs[0]!.startedAt!).toBeCloseTo(0.02, 6);
        expect(bellOsc.freqOps.length).toBe(2);
        expect(bellOsc.freqOps[0]!.value).toBeCloseTo(1240 * pitch, 6);
        expect(bellOsc.freqOps[1]!.value).toBeCloseTo(860 * pitch, 6);
        expect(bellOsc.freqOps[1]!.value).toBeLessThan(bellOsc.freqOps[0]!.value);

        // Distinct from hitTurret Tone 2 (sqr 980->540 @ +10ms) and Tone 3 (tri 1560->1120 @ +45ms)
        if (hitTurret) {
          expect(cluster.snap.oscs[2]!.type).toBe('square');
          expect(cluster.snap.oscs[2]!.startedAt).toBeCloseTo(1.01, 6);
          expect(cluster.snap.oscs[3]!.type).toBe('triangle');
          expect(cluster.snap.oscs[3]!.startedAt).toBeCloseTo(1.045, 6);
          expect(bellOsc.startedAt!).toBeGreaterThan(cluster.snap.oscs[2]!.startedAt!);
          expect(bellOsc.startedAt!).toBeLessThan(cluster.snap.oscs[3]!.startedAt!);
        }

        // Bandpass filter Q = 4.2 sweeping 1680 -> 1040 Hz * pitch
        expect(bellOsc.filter).not.toBeNull();
        expect(bellOsc.filter!.type).toBe('bandpass');
        expect(bellOsc.filter!.qOps[0]!.value).toBeCloseTo(4.2, 6);
        expect(bellOsc.filter!.freqOps.length).toBe(2);
        expect(bellOsc.filter!.freqOps[0]!.value).toBeCloseTo(1680 * pitch, 6);
        expect(bellOsc.filter!.freqOps[1]!.value).toBeCloseTo(1040 * pitch, 6);

        // Clean ADR envelope: 1ms attack, 5ms linear tail to 0, exact gain & duration
        const gOps = bellOsc.gainOps!;
        expect(gOps.length).toBe(4);
        expect(gOps[0]!.op).toBe('set');
        expect(gOps[0]!.value).toBe(0);
        expect(gOps[0]!.time).toBeCloseTo(1.02, 6);
        expect(gOps[1]!.op).toBe('lin');
        expect(gOps[1]!.time - gOps[0]!.time).toBeCloseTo(0.001, 6);
        expect(gOps[1]!.value).toBeCloseTo(0.072 * gainScale, 6);
        expect(gOps[2]!.op).toBe('exp');
        expect(gOps[3]!.op).toBe('lin');
        expect(gOps[3]!.value).toBe(0);
        expect(gOps[3]!.time - gOps[2]!.time).toBeCloseTo(0.005, 5);
        expect(getDurationFromOps(gOps)).toBeCloseTo(0.155 * durScale, 6);
      }
    });

    it('escalates strictly across hitCount 6 < 7 < 8 < 9 (freq, filter, Q, duration, gain), truncates fractional counts (6.9 === 6), and clamps saturation plateau (9 === 10 === 50 === Number.MAX_VALUE)', async () => {
      const tiers = [6, 7, 8, 9] as const;
      const radiusPx = 220;
      const radiusNorm = (radiusPx - 40) / 180;
      const gainScale = 0.84 + radiusNorm * 0.18;
      const durScale = 0.88 + radiusNorm * 0.24;

      for (const hitTurret of [false, true] as const) {
        const bellIdx = hitTurret ? 4 : 2;
        const snaps = tiers.map(
          (hitCount) =>
            captureEventIsolated(
              [makeVolatileAshfallBlastEvent({ x: TURRET_X, radiusPx, hitCount, hitTurret })],
              0x541202,
            ).snap,
        );
        const pitch = snaps[0]!.oscs[0]!.freqOps[0]!.value / (118 - radiusNorm * 22);

        let prevStartHz = 0;
        let prevEndHz = 0;
        let prevFltStartHz = 0;
        let prevFltEndHz = 0;
        let prevQ = 0;
        let prevDur = 0;
        let prevPeakGain = 0;

        for (let i = 0; i < tiers.length; i += 1) {
          const hits = tiers[i]!;
          const clusterNorm = (hits - 6) / 3;
          const snap = snaps[i]!;
          expect(snap.oscs.length).toBe(bellIdx + 1);
          expect(snap.noises.length).toBe(2);

          const bellOsc = snap.oscs[bellIdx]!;
          const startHz = bellOsc.freqOps[0]!.value;
          const endHz = bellOsc.freqOps[1]!.value;
          const fltStartHz = bellOsc.filter!.freqOps[0]!.value;
          const fltEndHz = bellOsc.filter!.freqOps[1]!.value;
          const q = bellOsc.filter!.qOps[0]!.value;
          const dur = getDurationFromOps(bellOsc.gainOps);
          const peakGain = getPeakGainFromOps(bellOsc.gainOps);

          expect(startHz).toBeCloseTo((1240 + clusterNorm * 220) * pitch, 6);
          expect(endHz).toBeCloseTo((860 + clusterNorm * 140) * pitch, 6);
          expect(fltStartHz).toBeCloseTo((1680 + clusterNorm * 320) * pitch, 6);
          expect(fltEndHz).toBeCloseTo((1040 + clusterNorm * 160) * pitch, 6);
          expect(q).toBeCloseTo(4.2 + clusterNorm * 0.8, 6);
          expect(dur).toBeCloseTo((0.155 + clusterNorm * 0.025) * durScale, 6);
          expect(peakGain).toBeCloseTo((0.072 + clusterNorm * 0.026) * gainScale, 6);

          expect(startHz).toBeGreaterThan(prevStartHz);
          expect(endHz).toBeGreaterThan(prevEndHz);
          expect(fltStartHz).toBeGreaterThan(prevFltStartHz);
          expect(fltEndHz).toBeGreaterThan(prevFltEndHz);
          expect(q).toBeGreaterThan(prevQ);
          expect(dur).toBeGreaterThan(prevDur);
          expect(peakGain).toBeGreaterThan(prevPeakGain);

          prevStartHz = startHz;
          prevEndHz = endHz;
          prevFltStartHz = fltStartHz;
          prevFltEndHz = fltEndHz;
          prevQ = q;
          prevDur = dur;
          prevPeakGain = peakGain;
        }

        // Fractional truncation: 6.9 -> 6, 7.7 -> 7, 8.99 -> 8
        expect(
          await sha256Json(
            captureEventIsolated(
              [makeVolatileAshfallBlastEvent({ x: TURRET_X, radiusPx, hitCount: 6.9, hitTurret })],
              0x541202,
            ).snap,
          ),
        ).toBe(await sha256Json(snaps[0]!));
        expect(
          await sha256Json(
            captureEventIsolated(
              [makeVolatileAshfallBlastEvent({ x: TURRET_X, radiusPx, hitCount: 7.7, hitTurret })],
              0x541202,
            ).snap,
          ),
        ).toBe(await sha256Json(snaps[1]!));
        expect(
          await sha256Json(
            captureEventIsolated(
              [makeVolatileAshfallBlastEvent({ x: TURRET_X, radiusPx, hitCount: 8.99, hitTurret })],
              0x541202,
            ).snap,
          ),
        ).toBe(await sha256Json(snaps[2]!));

        // Plateau clamp: 9 === 10 === 50 === 999 === Number.MAX_VALUE
        const tierMaxSha = await sha256Json(snaps[3]!);
        for (const highHits of [10, 50, 999, Number.MAX_VALUE]) {
          const highSnap = captureEventIsolated(
            [makeVolatileAshfallBlastEvent({ x: TURRET_X, radiusPx, hitCount: highHits, hitTurret })],
            0x541202,
          ).snap;
          expect(highSnap.oscs.length, `hitTurret=${hitTurret} hits=${highHits}`).toBe(bellIdx + 1);
          expect(await sha256Json(highSnap), `plateau hitTurret=${hitTurret} hits=${highHits}`).toBe(
            tierMaxSha,
          );
        }
      }
    });

    it('guarantees ZERO duration overshoot past baseline Tone 0 across radiusPx [40, 110, 220] x hitCount [6..9] x hitTurret [false, true]', () => {
      for (const radiusPx of [40, 110, 220] as const) {
        const radiusNorm = (radiusPx - 40) / 180;
        const durScale = 0.88 + radiusNorm * 0.24;
        const expectedMinMarginSec = 0.06 * durScale - 0.02;

        for (const hitTurret of [false, true] as const) {
          const bellIdx = hitTurret ? 4 : 2;
          const baseSnap = captureIsolated(
            (e) => e.playVolatileAshfallBlast(radiusPx, hitTurret),
            0x541203,
          ).snap;
          const baseMaxStop = Math.max(
            ...baseSnap.oscs.map((o) => o.stoppedAt!),
            ...baseSnap.noises.map((n) => n.stoppedAt!),
          );

          for (const hitCount of [6, 7, 8, 9] as const) {
            const clSnap = captureEventIsolated(
              [makeVolatileAshfallBlastEvent({ x: TURRET_X, radiusPx, hitCount, hitTurret })],
              0x541203,
            ).snap;
            const bellOsc = clSnap.oscs[bellIdx]!;
            const tone0 = clSnap.oscs[0]!;
            const noise0 = clSnap.noises[0]!;
            const noise1 = clSnap.noises[1]!;

            expect(
              tone0.stoppedAt! - bellOsc.stoppedAt!,
              `r=${radiusPx} hitTurret=${hitTurret} h=${hitCount}: bell ends strictly before Tone 0`,
            ).toBeGreaterThanOrEqual(expectedMinMarginSec - 1e-6);
            expect(
              noise0.stoppedAt! - bellOsc.stoppedAt!,
              `r=${radiusPx} hitTurret=${hitTurret} h=${hitCount}: bell ends before Noise 0`,
            ).toBeGreaterThan(0.05);
            expect(
              noise1.stoppedAt! - bellOsc.stoppedAt!,
              `r=${radiusPx} hitTurret=${hitTurret} h=${hitCount}: bell ends before Noise 1`,
            ).toBeGreaterThan(0.04);

            const clusterMaxStop = Math.max(
              ...clSnap.oscs.map((o) => o.stoppedAt!),
              ...clSnap.noises.map((n) => n.stoppedAt!),
            );
            expect(clusterMaxStop).toBeCloseTo(baseMaxStop, 9);
          }
        }
      }
    });

    it('consumes ZERO extra PRNG steps vs baseline, overwrites dirty scratch slots 2 & 4 cleanly, and leaks ZERO stale scratch into subsequent voices', async () => {
      const runSeq = async (firstHits: number, hitTurret: boolean) => {
        const h = createUnlockedHarness({ seed: 0x541204 });
        const internal = h.engine as unknown as {
          s: {
            a: Array<{ sustainSec?: number }>;
            b: Array<{ midHz?: number; midRatio?: number }>;
          };
        };
        for (const slotIdx of [2, 4] as const) {
          internal.s.a[slotIdx]!.sustainSec = 0.05;
          internal.s.b[slotIdx]!.midHz = 2800;
          internal.s.b[slotIdx]!.midRatio = 0.45;
        }

        h.engine.consumeSimEvents([
          makeVolatileAshfallBlastEvent({
            x: TURRET_X,
            radiusPx: 140,
            hitCount: firstHits,
            hitTurret,
          }),
        ]);
        const firstSnap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        if (firstHits >= 6) {
          const bellIdx = hitTurret ? 4 : 2;
          expect(firstSnap.oscs[bellIdx]!.gainOps!.length).toBe(4);
          expect(firstSnap.oscs[bellIdx]!.filter!.freqOps.length).toBe(2);
          expect(firstSnap.oscs[bellIdx]!.filter!.type).toBe('bandpass');
        }

        h.ctx.advanceTime(0.2);
        const o1 = h.ctx.oscillators.length;
        const b1 = h.ctx.bufferSources.length;
        const p1 = h.ctx.panners.length;
        const pFollowVab = h.engine.playVolatileAshfallBlast(140, hitTurret);
        const followVabSnap = sliceVoiceSnapshot(h.ctx, pFollowVab, o1, b1, p1);

        // Follow up with playBossInterruptStagger('bare_core_backfire') (unfiltered tone 4) to assert 0 filter bleed
        h.ctx.advanceTime(0.2);
        const o2 = h.ctx.oscillators.length;
        const b2 = h.ctx.bufferSources.length;
        const p2 = h.ctx.panners.length;
        const pFollowStagger = h.engine.playBossInterruptStagger('bare_core_backfire');
        const followStaggerSnap = sliceVoiceSnapshot(h.ctx, pFollowStagger, o2, b2, p2);

        h.engine.dispose();
        return {
          followVabSha: await sha256Json(followVabSnap),
          followVabOscCount: followVabSnap.oscs.length,
          followStaggerSha: await sha256Json(followStaggerSnap),
          followStaggerSlot4HasFilter: followStaggerSnap.oscs[4]!.filter !== null,
        };
      };

      for (const hitTurret of [false, true] as const) {
        const baseSeq = await runSeq(0, hitTurret);
        expect(baseSeq.followVabOscCount).toBe(hitTurret ? 4 : 2);
        expect(baseSeq.followStaggerSlot4HasFilter).toBe(false);

        for (const hits of [6, 7, 8, 9, 20]) {
          const clSeq = await runSeq(hits, hitTurret);
          expect(clSeq.followVabOscCount, `hitTurret=${hitTurret} hits=${hits}`).toBe(
            hitTurret ? 4 : 2,
          );
          expect(clSeq.followVabSha, `hitTurret=${hitTurret} hits=${hits} follow vab SHA-256`).toBe(
            baseSeq.followVabSha,
          );
          expect(clSeq.followStaggerSlot4HasFilter).toBe(false);
          expect(
            clSeq.followStaggerSha,
            `hitTurret=${hitTurret} hits=${hits} follow stagger PRNG SHA-256`,
          ).toBe(baseSeq.followStaggerSha);
        }
      }
    });
  });

  describe('3. Offline RBJ-biquad PCM headroom (< 0.85 peak), 0 NaN/Inf, molten-bell band lift (2 < 6 < 9), & low-sampleRate Nyquist safety', () => {
    it('keeps offline PCM peak strictly < 0.85 with 0 NaN/Inf at worst-case (radiusPx=220, hitTurret=true, hitCount=9) and lifts molten-bell band power monotonically (2 < 6 < 9)', () => {
      for (const hitTurret of [false, true] as const) {
        const base = createUnlockedHarness({ seed: 0x541301 });
        base.engine.consumeSimEvents([
          makeVolatileAshfallBlastEvent({ x: TURRET_X, radiusPx: 220, hitCount: 2, hitTurret }),
        ]);
        const basePcm = renderVoiceOffline(base.ctx, 1.0);
        base.engine.dispose();
        expect(basePcm.hasNonFinite).toBe(false);
        expect(basePcm.peakAbs).toBeGreaterThan(0.05);
        expect(basePcm.peakAbs).toBeLessThan(0.85);

        let prevPower = basePcm.bellBandPower;
        for (const hitCount of [6, 9] as const) {
          const cl = createUnlockedHarness({ seed: 0x541301 });
          cl.engine.consumeSimEvents([
            makeVolatileAshfallBlastEvent({
              x: TURRET_X,
              radiusPx: 220,
              hitCount,
              hitTurret,
            }),
          ]);
          const clPcm = renderVoiceOffline(cl.ctx, 1.0);
          cl.engine.dispose();
          expect(clPcm.hasNonFinite, `hitTurret=${hitTurret} hits=${hitCount} 0 NaN`).toBe(false);
          expect(clPcm.peakAbs, `hitTurret=${hitTurret} hits=${hitCount} peak < 0.85`).toBeLessThan(
            0.85,
          );
          expect(
            clPcm.bellBandPower,
            `hitTurret=${hitTurret} hits=${hitCount} molten-bell band lift`,
          ).toBeGreaterThan(prevPower);
          prevPower = clPcm.bellBandPower;
        }
      }
    });

    it('stays safely clamped under low sampleRates (8000, 4000, 2000, 1000 Hz) with 0 AudioParam violations, clean PCM, and 100% node disconnect', () => {
      for (const sr of [8000, 4000, 2000, 1000] as const) {
        const nyquistCeiling = sr * 0.45 + 1e-3;
        for (const hitTurret of [false, true] as const) {
          for (const radiusPx of [40, 110, 220] as const) {
            const h = createUnlockedHarness({ seed: 0x541302 + sr, sampleRate: sr });
            h.engine.consumeSimEvents([
              makeVolatileAshfallBlastEvent({
                x: TURRET_X,
                radiusPx,
                hitCount: 9,
                hitTurret,
              }),
            ]);
            expect(h.ctx.oscillators.length).toBe(hitTurret ? 5 : 3);
            expect(h.ctx.bufferSources.length).toBe(2);

            for (const osc of h.ctx.oscillators) {
              for (const op of osc.frequency.ops) {
                expect(Number.isFinite(op.value)).toBe(true);
                expect(op.value).toBeGreaterThanOrEqual(20);
                expect(op.value).toBeLessThanOrEqual(nyquistCeiling);
              }
            }
            for (const flt of h.ctx.filters) {
              for (const op of flt.frequency.ops) {
                expect(Number.isFinite(op.value)).toBe(true);
                expect(op.value).toBeGreaterThanOrEqual(20);
                expect(op.value).toBeLessThanOrEqual(nyquistCeiling);
              }
            }

            if (sr === 8000) {
              const bellOsc = h.ctx.oscillators[hitTurret ? 4 : 2]!;
              for (const op of bellOsc.frequency.ops) {
                expect(op.value).toBeLessThanOrEqual(1533 + 1e-6);
              }
              const bellFlt = getConnectedFilter(bellOsc);
              expect(bellFlt).not.toBeNull();
              for (const op of bellFlt!.frequency.ops) {
                expect(op.value).toBeLessThanOrEqual(2100 + 1e-6);
                expect(op.value).toBeLessThan(3600);
              }
              const pcm = renderVoiceOffline(h.ctx, 1.0);
              expect(pcm.hasNonFinite).toBe(false);
              expect(pcm.peakAbs).toBeLessThan(0.85);
            }

            h.ctx.triggerAllEnded();
            expect(h.engine.getTelemetry().activeVoices).toBe(0);
            for (const node of h.ctx.allVoiceNodes) {
              expect(node.disconnectCount).toBeGreaterThanOrEqual(1);
            }
            h.engine.dispose();
          }
        }
      }
    });
  });

  describe('4. Throttle-first, fail-closed guards, spatial pan, voice cap, & dispose() zero leaks', () => {
    it('enforces throttle-first (VOLATILE_ASHFALL_BLAST_THROTTLE_MS = 120ms): 0 nodes & 0 PRNG advance while throttled, resumes cleanly at >= 120ms', async () => {
      expect(VOLATILE_ASHFALL_BLAST_THROTTLE_MS).toBe(120);

      const spammed = createUnlockedHarness({ seed: 0x541401 });
      const clean = createUnlockedHarness({ seed: 0x541401 });

      spammed.engine.consumeSimEvents([
        makeVolatileAshfallBlastEvent({ radiusPx: 120, hitCount: 7, hitTurret: false }),
      ]);
      clean.engine.consumeSimEvents([
        makeVolatileAshfallBlastEvent({ radiusPx: 120, hitCount: 7, hitTurret: false }),
      ]);

      const nodesAfterFirst = spammed.ctx.allVoiceNodes.length;
      const throttledBefore = spammed.engine.getTelemetry().throttledCount;

      for (const dtSec of [0, 0.04, 0.06]) {
        spammed.ctx.advanceTime(dtSec);
        spammed.engine.consumeSimEvents([
          makeVolatileAshfallBlastEvent({ radiusPx: 220, hitCount: 9, hitTurret: true }),
        ]);
      }
      expect(spammed.ctx.allVoiceNodes.length).toBe(nodesAfterFirst);
      expect(spammed.engine.getTelemetry().throttledCount).toBe(throttledBefore + 3);

      const resumeTime = 1.0 + VOLATILE_ASHFALL_BLAST_THROTTLE_MS / 1000 + 0.005;
      spammed.ctx.currentTime = resumeTime;
      clean.ctx.currentTime = resumeTime;

      const oS = spammed.ctx.oscillators.length;
      const bS = spammed.ctx.bufferSources.length;
      const pS = spammed.ctx.panners.length;
      const oC = clean.ctx.oscillators.length;
      const bC = clean.ctx.bufferSources.length;
      const pC = clean.ctx.panners.length;

      spammed.engine.consumeSimEvents([
        makeVolatileAshfallBlastEvent({ radiusPx: 180, hitCount: 8, hitTurret: true }),
      ]);
      clean.engine.consumeSimEvents([
        makeVolatileAshfallBlastEvent({ radiusPx: 180, hitCount: 8, hitTurret: true }),
      ]);

      const snapS = sliceVoiceSnapshot(spammed.ctx, true, oS, bS, pS);
      const snapC = sliceVoiceSnapshot(clean.ctx, true, oC, bC, pC);
      expect(snapS.oscs.length).toBe(5);
      expect(snapS.noises.length).toBe(2);
      expect(await sha256Json(snapS)).toBe(await sha256Json(snapC));

      spammed.engine.dispose();
      clean.engine.dispose();
    });

    it('fails closed with 0 nodes when locked, muted, masterVolume=0, suspended, headless, or disposed, and disconnects 100% of nodes on ended & dispose()', () => {
      const headless = new ProceduralSoundEngine();
      expect(() =>
        headless.consumeSimEvents([makeVolatileAshfallBlastEvent({ hitCount: 9, hitTurret: true })]),
      ).not.toThrow();
      expect(headless.playVolatileAshfallBlast(120, false)).toBe(false);
      headless.dispose();

      const ctx = new MockAudioContext(44100);
      const engine = new ProceduralSoundEngine({ contextFactory: () => ctx, seed: 0x541402 });

      // Locked
      engine.consumeSimEvents([makeVolatileAshfallBlastEvent({ hitCount: 8, hitTurret: true })]);
      expect(ctx.allVoiceNodes.length).toBe(0);

      // Muted
      engine.unlock();
      ctx.markGraphInitialized();
      engine.setMuted(true);
      engine.consumeSimEvents([makeVolatileAshfallBlastEvent({ hitCount: 8, hitTurret: true })]);
      expect(ctx.allVoiceNodes.length).toBe(0);

      // masterVolume === 0
      engine.setMuted(false);
      engine.setMasterVolume(0);
      engine.consumeSimEvents([makeVolatileAshfallBlastEvent({ hitCount: 8, hitTurret: true })]);
      expect(ctx.allVoiceNodes.length).toBe(0);

      // Suspended
      engine.setMasterVolume(1);
      ctx.state = 'suspended';
      engine.consumeSimEvents([makeVolatileAshfallBlastEvent({ hitCount: 8, hitTurret: true })]);
      expect(ctx.allVoiceNodes.length).toBe(0);

      // Running + spatial pan right
      ctx.state = 'running';
      engine.consumeSimEvents([
        makeVolatileAshfallBlastEvent({ x: 430, radiusPx: 160, hitCount: 8, hitTurret: true }),
      ]);
      expect(ctx.oscillators.length).toBe(5);
      expect(ctx.bufferSources.length).toBe(2);
      expect(ctx.panners.length).toBe(1);
      expect(ctx.panners[0]!.pan.value).toBeCloseTo(computeSpatialPan(430), 6);
      expect(ctx.panners[0]!.pan.value).toBeGreaterThan(0);
      expect(engine.getTelemetry().activeVoices).toBe(1);

      // dispose() stops & disconnects 100% of nodes idempotently
      engine.dispose();
      expect(engine.getTelemetry().activeVoices).toBe(0);
      for (const node of ctx.allVoiceNodes) {
        expect(node.disconnectCount).toBeGreaterThanOrEqual(1);
      }
      const afterDispose = ctx.allVoiceNodes.length;
      engine.consumeSimEvents([makeVolatileAshfallBlastEvent({ hitCount: 9, hitTurret: true })]);
      expect(ctx.allVoiceNodes.length).toBe(afterDispose);
      expect(() => engine.dispose()).not.toThrow();
    });

    it('keeps activeVoices within MAX_VOICES under sustained cluster volatile ashfall storm and disconnects 100% of nodes cleanly', () => {
      const h = createUnlockedHarness({ seed: 0x541403 });
      for (let i = 0; i < 40; i += 1) {
        h.ctx.advanceTime(0.13);
        h.engine.consumeSimEvents([
          makeVolatileAshfallBlastEvent({
            x: 80 + (i % 5) * 90,
            radiusPx: 40 + (i % 7) * 30,
            hitCount: 6 + (i % 4),
            hitTurret: i % 2 === 0,
          }),
        ]);
        expect(h.engine.getTelemetry().activeVoices).toBeLessThanOrEqual(MAX_VOICES);
      }
      h.ctx.triggerAllEnded();
      expect(h.engine.getTelemetry().activeVoices).toBe(0);
      for (const node of h.ctx.allVoiceNodes) {
        expect(node.disconnectCount).toBeGreaterThanOrEqual(1);
      }
      h.engine.dispose();
    });
  });

  describe('5. Order-independent two-bucket consumeSimEvents() coalescing, 3-tier radiusRank, & exhaustive vabHits zero-leak matrix', () => {
    it('routes single events with exact 2-arg playVolatileAshfallBlast(radiusPx, hitTurret) call signature and SHA-256 parity', async () => {
      for (const hitTurret of [false, true] as const) {
        const h = createUnlockedHarness({ seed: 0x541501 });
        const spy = vi.spyOn(h.engine, 'playVolatileAshfallBlast');
        h.engine.consumeSimEvents([
          makeVolatileAshfallBlastEvent({
            x: 110,
            radiusPx: 165,
            hitCount: 7,
            hitTurret,
          }),
        ]);
        expect(spy).toHaveBeenCalledTimes(1);
        expect(spy).toHaveBeenCalledWith(165, hitTurret);
        expect(h.ctx.oscillators.length).toBe(hitTurret ? 5 : 3);
        expect(h.ctx.bufferSources.length).toBe(2);
        expect(h.ctx.panners.length).toBe(1);
        expect(h.ctx.panners[0]!.pan.value).toBeCloseTo(computeSpatialPan(110), 6);
        h.engine.dispose();
      }
    });

    it('strictly prioritizes hitTurret=true (hitCount=2, r=40) over hitTurret=false (hitCount=9, r=220) in BOTH orders without leaking non-turret hitCount or radius, and is permutation-invariant across all 6 orders of mixed batches', async () => {
      const normHuge = makeVolatileAshfallBlastEvent({
        targetId: 1,
        x: 420,
        radiusPx: 220,
        hitCount: 9,
        hitTurret: false,
      });
      const turretSmall = makeVolatileAshfallBlastEvent({
        targetId: 2,
        x: 110,
        radiusPx: 40,
        hitCount: 2,
        hitTurret: true,
      });

      const directTurretSmall = captureIsolated((e) => {
        e.setNextVoicePanFromX(110);
        return e.playVolatileAshfallBlast(40, true);
      }, 0x541502);
      const expectedSmallSha = await sha256Json(directTurretSmall.snap);

      for (const [label, batch] of [
        ['[normHuge, turretSmall]', [normHuge, turretSmall]],
        ['[turretSmall, normHuge]', [turretSmall, normHuge]],
      ] as const) {
        const res = captureEventIsolated(batch, 0x541502);
        expect(res.playedCount, label).toBe(1);
        expect(res.throttledCount, label).toBe(0);
        // Must be 4 oscs (turret baseline, NO cluster leak from normHuge's hitCount=9!)
        expect(res.snap.oscs.length, `${label} oscs`).toBe(4);
        expect(res.snap.pans[0]!, `${label} pan`).toBeCloseTo(computeSpatialPan(110), 6);
        expect(await sha256Json(res.snap), `${label} SHA-256`).toBe(expectedSmallSha);
      }

      // hitTurret=true WITH cluster hitCount=7 beats normHuge (hitCount=9) in BOTH orders -> 5 oscs at tier 7!
      const turretCluster = makeVolatileAshfallBlastEvent({
        targetId: 3,
        x: 110,
        radiusPx: 140,
        hitCount: 7,
        hitTurret: true,
      });
      const refTurret7 = captureEventIsolated([turretCluster], 0x541503);
      expect(refTurret7.snap.oscs.length).toBe(5);
      const refTurret7Sha = await sha256Json(refTurret7.snap);

      for (const batch of [
        [normHuge, turretCluster],
        [turretCluster, normHuge],
      ] as const) {
        const res = captureEventIsolated(batch, 0x541503);
        expect(res.snap.oscs.length).toBe(5);
        expect(await sha256Json(res.snap)).toBe(refTurret7Sha);
      }

      // All 6 permutations of [norm(x:60,r:220,h:9), turret(x:NaN,r:180,h:2), turret(x:480,r:90,h:2)]
      const n = makeVolatileAshfallBlastEvent({
        x: 60,
        radiusPx: 220,
        hitCount: 9,
        hitTurret: false,
      });
      const t1 = makeVolatileAshfallBlastEvent({
        x: Number.NaN,
        radiusPx: 180,
        hitCount: 2,
        hitTurret: true,
      });
      const t2 = makeVolatileAshfallBlastEvent({
        x: 480,
        radiusPx: 90,
        hitCount: 2,
        hitTurret: true,
      });
      const perms = [
        [n, t1, t2],
        [n, t2, t1],
        [t1, n, t2],
        [t1, t2, n],
        [t2, n, t1],
        [t2, t1, n],
      ] as const;
      const expectedPermDirect = captureIsolated((e) => {
        e.setNextVoicePanFromX(480);
        return e.playVolatileAshfallBlast(180, true);
      }, 0x541504);
      const expectedPermSha = await sha256Json(expectedPermDirect.snap);
      for (let i = 0; i < perms.length; i += 1) {
        const res = captureEventIsolated(perms[i]!, 0x541504);
        expect(res.snap.oscs.length, `perm=${i}`).toBe(4);
        expect(res.throttledCount, `perm=${i}`).toBe(0);
        expect(await sha256Json(res.snap), `perm=${i} SHA-256`).toBe(expectedPermSha);
      }
    });

    it('within same hitTurret tier, promotes hitCount>=6 above <6 (even with smaller radius), is invariant across all 6 permutations, truncates fractional hits, and tie-breaks plateau hits by radiusRank', async () => {
      for (const hitTurret of [false, true] as const) {
        const expectedClusterOscs = hitTurret ? 5 : 3;

        // hitCount=7 (r=40, x=420) beats hitCount=2 (r=220, x=110) in BOTH orders
        const sub = makeVolatileAshfallBlastEvent({
          x: 110,
          radiusPx: 220,
          hitCount: 2,
          hitTurret,
        });
        const cl7 = makeVolatileAshfallBlastEvent({
          x: 420,
          radiusPx: 40,
          hitCount: 7,
          hitTurret,
        });
        const refCl7Sha = await sha256Json(captureEventIsolated([cl7], 0x541505).snap);
        for (const batch of [
          [sub, cl7],
          [cl7, sub],
        ] as const) {
          const res = captureEventIsolated(batch, 0x541505);
          expect(res.snap.oscs.length).toBe(expectedClusterOscs);
          expect(res.throttledCount).toBe(0);
          expect(await sha256Json(res.snap)).toBe(refCl7Sha);
        }

        // All 6 permutations of 3 distinct events (winner: hitCount=8, r=90, x=410)
        const a = makeVolatileAshfallBlastEvent({ x: 110, radiusPx: 220, hitCount: 5, hitTurret });
        const b = makeVolatileAshfallBlastEvent({ x: 260, radiusPx: 190, hitCount: 6, hitTurret });
        const c = makeVolatileAshfallBlastEvent({ x: 410, radiusPx: 90, hitCount: 8, hitTurret });
        const refCSha = await sha256Json(captureEventIsolated([c], 0x541506).snap);
        const perms = [
          [a, b, c],
          [a, c, b],
          [b, a, c],
          [b, c, a],
          [c, a, b],
          [c, b, a],
        ] as const;
        for (let p = 0; p < perms.length; p += 1) {
          const res = captureEventIsolated(perms[p]!, 0x541506);
          expect(res.snap.oscs.length, `hitTurret=${hitTurret} perm=${p}`).toBe(expectedClusterOscs);
          expect(res.throttledCount).toBe(0);
          expect(await sha256Json(res.snap), `hitTurret=${hitTurret} perm=${p}`).toBe(refCSha);
        }

        // Fractional truncation tie: 6.9 vs 6.1 tie at tier 6 -> r=200 at x=420 beats r=70 at x=110 in BOTH orders
        const fLow = makeVolatileAshfallBlastEvent({
          x: 110,
          radiusPx: 70,
          hitCount: 6.9,
          hitTurret,
        });
        const fHigh = makeVolatileAshfallBlastEvent({
          x: 420,
          radiusPx: 200,
          hitCount: 6.1,
          hitTurret,
        });
        const refFracSha = await sha256Json(
          captureEventIsolated(
            [makeVolatileAshfallBlastEvent({ x: 420, radiusPx: 200, hitCount: 6, hitTurret })],
            0x541507,
          ).snap,
        );
        for (const batch of [
          [fLow, fHigh],
          [fHigh, fLow],
        ] as const) {
          expect(await sha256Json(captureEventIsolated(batch, 0x541507).snap)).toBe(refFracSha);
        }

        // Plateau tie: hitCount 9 (r=220, x=110) beats hitCount 14 (r=60, x=420) in BOTH orders
        const p9 = makeVolatileAshfallBlastEvent({
          x: 110,
          radiusPx: 220,
          hitCount: 9,
          hitTurret,
        });
        const p14 = makeVolatileAshfallBlastEvent({
          x: 420,
          radiusPx: 60,
          hitCount: 14,
          hitTurret,
        });
        const refPlateauSha = await sha256Json(captureEventIsolated([p9], 0x541508).snap);
        for (const batch of [
          [p9, p14],
          [p14, p9],
        ] as const) {
          expect(await sha256Json(captureEventIsolated(batch, 0x541508).snap)).toBe(refPlateauSha);
        }
      }
    });

    it('enforces 3-tier radiusRank (non-finite -1 < finite<=0 0 < finite>0 [40..220]) and upper radius plateau [220, 360] in BOTH orders for BOTH hitTurret tiers', async () => {
      const orderedRankPairs: ReadonlyArray<{
        readonly label: string;
        readonly lowRadius: number;
        readonly highRadius: number;
      }> = [
        { label: '[NaN, 0]', lowRadius: Number.NaN, highRadius: 0 },
        { label: '[+Inf, 0]', lowRadius: Number.POSITIVE_INFINITY, highRadius: 0 },
        { label: '[-Inf, 0]', lowRadius: Number.NEGATIVE_INFINITY, highRadius: 0 },
        { label: '[NaN, -5]', lowRadius: Number.NaN, highRadius: -5 },
        { label: '[0, 10]', lowRadius: 0, highRadius: 10 },
        { label: '[-5, 10]', lowRadius: -5, highRadius: 10 },
        { label: '[40, 220]', lowRadius: 40, highRadius: 220 },
        { label: '[90, 160]', lowRadius: 90, highRadius: 160 },
        { label: '["180", 40]', lowRadius: '180' as unknown as number, highRadius: 40 },
      ];

      for (const hitTurret of [false, true] as const) {
        for (const pair of orderedRankPairs) {
          for (const hitCount of [2, 7] as const) {
            const expectedSha = await sha256Json(
              captureEventIsolated(
                [
                  makeVolatileAshfallBlastEvent({
                    x: 420,
                    radiusPx: pair.highRadius,
                    hitCount,
                    hitTurret,
                  }),
                ],
                0x541509,
              ).snap,
            );
            for (const batch of [
              [
                makeVolatileAshfallBlastEvent({
                  x: 110,
                  radiusPx: pair.lowRadius,
                  hitCount,
                  hitTurret,
                }),
                makeVolatileAshfallBlastEvent({
                  x: 420,
                  radiusPx: pair.highRadius,
                  hitCount,
                  hitTurret,
                }),
              ],
              [
                makeVolatileAshfallBlastEvent({
                  x: 420,
                  radiusPx: pair.highRadius,
                  hitCount,
                  hitTurret,
                }),
                makeVolatileAshfallBlastEvent({
                  x: 110,
                  radiusPx: pair.lowRadius,
                  hitCount,
                  hitTurret,
                }),
              ],
            ] as const) {
              const res = captureEventIsolated(batch, 0x541509);
              expect(
                await sha256Json(res.snap),
                `hitTurret=${hitTurret} ${pair.label} h=${hitCount}`,
              ).toBe(expectedSha);
            }
          }
        }

        // Upper radius plateau [220, 360]: both clamp to rank 220; first event wins tie with exact r=220 acoustics
        for (const hitCount of [3, 8] as const) {
          const refLeft = await sha256Json(
            captureEventIsolated(
              [makeVolatileAshfallBlastEvent({ x: 110, radiusPx: 220, hitCount, hitTurret })],
              0x541510,
            ).snap,
          );
          const res1 = captureEventIsolated(
            [
              makeVolatileAshfallBlastEvent({ x: 110, radiusPx: 220, hitCount, hitTurret }),
              makeVolatileAshfallBlastEvent({ x: 420, radiusPx: 360, hitCount, hitTurret }),
            ],
            0x541510,
          );
          expect(await sha256Json(res1.snap)).toBe(refLeft);

          const refRight = await sha256Json(
            captureEventIsolated(
              [makeVolatileAshfallBlastEvent({ x: 420, radiusPx: 220, hitCount, hitTurret })],
              0x541510,
            ).snap,
          );
          const res2 = captureEventIsolated(
            [
              makeVolatileAshfallBlastEvent({ x: 420, radiusPx: 360, hitCount, hitTurret }),
              makeVolatileAshfallBlastEvent({ x: 110, radiusPx: 220, hitCount, hitTurret }),
            ],
            0x541510,
          );
          expect(await sha256Json(res2.snap)).toBe(refRight);
        }
      }
    });

    it('preserves finite spatial pan x and turret-NaN radius/x fallback order-independently across NaN/±Inf/valid combinations', async () => {
      // 1. Same bucket: winner x=NaN preserves non-winner finite x=60 in BOTH orders
      for (const hitTurret of [false, true] as const) {
        const expectedSha = await sha256Json(
          captureEventIsolated(
            [makeVolatileAshfallBlastEvent({ x: 60, radiusPx: 180, hitCount: 8, hitTurret })],
            0x541511,
          ).snap,
        );
        for (const batch of [
          [
            makeVolatileAshfallBlastEvent({ x: 60, radiusPx: 90, hitCount: 2, hitTurret }),
            makeVolatileAshfallBlastEvent({ x: Number.NaN, radiusPx: 180, hitCount: 8, hitTurret }),
          ],
          [
            makeVolatileAshfallBlastEvent({ x: Number.NaN, radiusPx: 180, hitCount: 8, hitTurret }),
            makeVolatileAshfallBlastEvent({ x: 60, radiusPx: 90, hitCount: 2, hitTurret }),
          ],
        ] as const) {
          const res = captureEventIsolated(batch, 0x541511);
          expect(res.snap.oscs.length).toBe(hitTurret ? 5 : 3);
          expect(res.snap.pans[0]!).toBeCloseTo(computeSpatialPan(60), 6);
          expect(await sha256Json(res.snap)).toBe(expectedSha);
        }
      }

      // 2. Cross-bucket fallback: hitTurret=true has x=NaN & radiusPx=NaN while hitTurret=false has x=420 & radiusPx=200
      //    -> preserves legacy fallback for x & radiusPx while keeping hitTurret=true and turret hitCount in BOTH orders!
      const turretNaN = makeVolatileAshfallBlastEvent({
        x: Number.NaN,
        radiusPx: Number.NaN,
        hitCount: 7,
        hitTurret: true,
      });
      const normFinite = makeVolatileAshfallBlastEvent({
        x: 420,
        radiusPx: 200,
        hitCount: 2,
        hitTurret: false,
      });
      const expectedCrossFallbackSha = await sha256Json(
        captureEventIsolated(
          [makeVolatileAshfallBlastEvent({ x: 420, radiusPx: 200, hitCount: 7, hitTurret: true })],
          0x541512,
        ).snap,
      );
      for (const batch of [
        [turretNaN, normFinite],
        [normFinite, turretNaN],
      ] as const) {
        const res = captureEventIsolated(batch, 0x541512);
        expect(res.snap.oscs.length).toBe(5);
        expect(res.snap.pans[0]!).toBeCloseTo(computeSpatialPan(420), 6);
        expect(await sha256Json(res.snap)).toBe(expectedCrossFallbackSha);
      }

      // 2b. [Audit R63 A1a/A1b P1] High-hitCount NaN radiusPx MUST NOT drop same-bucket finite radiusPx or steal norm radiusPx (all 6 permutations)
      {
        const tLo = makeVolatileAshfallBlastEvent({ x: 450, radiusPx: 180, hitCount: 2, hitTurret: true });
        const tHi = makeVolatileAshfallBlastEvent({ x: 450, radiusPx: Number.NaN, hitCount: 7, hitTurret: true });
        const nBig = makeVolatileAshfallBlastEvent({ x: 60, radiusPx: 220, hitCount: 9, hitTurret: false });
        const expectedA1aSha = await sha256Json(
          captureEventIsolated(
            [makeVolatileAshfallBlastEvent({ x: 450, radiusPx: 180, hitCount: 7, hitTurret: true })],
            0x541513,
          ).snap,
        );
        const a1aPerms = [
          [tLo, tHi, nBig],
          [tLo, nBig, tHi],
          [tHi, tLo, nBig],
          [tHi, nBig, tLo],
          [nBig, tLo, tHi],
          [nBig, tHi, tLo],
        ] as const;
        for (let p = 0; p < a1aPerms.length; p += 1) {
          const res = captureEventIsolated(a1aPerms[p]!, 0x541513);
          expect(res.snap.oscs.length, `A1a perm ${p}: 5 oscs`).toBe(5);
          expect(res.snap.pans[0]!, `A1a perm ${p}: right pan 450`).toBeCloseTo(computeSpatialPan(450), 6);
          expect(await sha256Json(res.snap), `A1a perm ${p}: preserves turret radius 180 (not norm 220)`).toBe(
            expectedA1aSha,
          );
        }

        // A1b: same-bucket [tLo(h=2,r=180), tHi(h=7,r=NaN)] preserves finite radius=180 in BOTH orders for BOTH hitTurret tiers
        for (const hitTurret of [false, true] as const) {
          const lo = makeVolatileAshfallBlastEvent({ x: 450, radiusPx: 180, hitCount: 2, hitTurret });
          const hi = makeVolatileAshfallBlastEvent({ x: 450, radiusPx: Number.NaN, hitCount: 7, hitTurret });
          const expectedSameSha = await sha256Json(
            captureEventIsolated(
              [makeVolatileAshfallBlastEvent({ x: 450, radiusPx: 180, hitCount: 7, hitTurret })],
              0x541514,
            ).snap,
          );
          for (const pair of [
            [lo, hi],
            [hi, lo],
          ] as const) {
            const res = captureEventIsolated(pair, 0x541514);
            expect(await sha256Json(res.snap), `A1b hitTurret=${String(hitTurret)}: preserves radius 180`).toBe(
              expectedSameSha,
            );
          }
        }

        // A1b cross-bucket: [turret(h=7,r=NaN), normLo(h=2,r=200), normHi(h=7,r=NaN)] falls back to norm finite 200 in all 6 perms
        const tNan = makeVolatileAshfallBlastEvent({ x: 450, radiusPx: Number.NaN, hitCount: 7, hitTurret: true });
        const nLo = makeVolatileAshfallBlastEvent({ x: 60, radiusPx: 200, hitCount: 2, hitTurret: false });
        const nHi = makeVolatileAshfallBlastEvent({ x: 60, radiusPx: Number.NaN, hitCount: 7, hitTurret: false });
        const expectedCrossNormFinSha = await sha256Json(
          captureEventIsolated(
            [makeVolatileAshfallBlastEvent({ x: 450, radiusPx: 200, hitCount: 7, hitTurret: true })],
            0x541515,
          ).snap,
        );
        for (const perm of [
          [tNan, nLo, nHi],
          [tNan, nHi, nLo],
          [nLo, tNan, nHi],
          [nLo, nHi, tNan],
          [nHi, tNan, nLo],
          [nHi, nLo, tNan],
        ] as const) {
          const res = captureEventIsolated(perm, 0x541515);
          expect(await sha256Json(res.snap), 'A1b cross-bucket norm finite 200 fallback').toBe(
            expectedCrossNormFinSha,
          );
        }
      }

      // 2c. [Audit R63 A2 P2] 3-event same-bucket ranked finite pan x across ALL 6 permutations when winner has x=NaN
      for (const hitTurret of [false, true] as const) {
        const eA = makeVolatileAshfallBlastEvent({ x: 110, radiusPx: 100, hitCount: 2, hitTurret });
        const eB = makeVolatileAshfallBlastEvent({ x: 450, radiusPx: 200, hitCount: 6, hitTurret });
        const eC = makeVolatileAshfallBlastEvent({ x: Number.NaN, radiusPx: 140, hitCount: 8, hitTurret });
        const expectedA2Sha = await sha256Json(
          captureEventIsolated(
            [makeVolatileAshfallBlastEvent({ x: 450, radiusPx: 140, hitCount: 8, hitTurret })],
            0x541516,
          ).snap,
        );
        const a2Perms = [
          [eA, eB, eC],
          [eA, eC, eB],
          [eB, eA, eC],
          [eB, eC, eA],
          [eC, eA, eB],
          [eC, eB, eA],
        ] as const;
        for (let p = 0; p < a2Perms.length; p += 1) {
          const res = captureEventIsolated(a2Perms[p]!, 0x541516);
          expect(res.snap.pans[0]!, `A2 hitTurret=${String(hitTurret)} perm ${p}: ranked x=450 wins`).toBeCloseTo(
            computeSpatialPan(450),
            6,
          );
          expect(await sha256Json(res.snap), `A2 hitTurret=${String(hitTurret)} perm ${p}: SHA matches`).toBe(
            expectedA2Sha,
          );
        }
      }

      // 3. Single x=NaN stays centered (0 panners, no throw) with resonance active
      const singleNaN = captureEventIsolated(
        [makeVolatileAshfallBlastEvent({ x: Number.NaN, radiusPx: 180, hitCount: 8, hitTurret: false })],
        0x541513,
      );
      expect(singleNaN.snap.oscs.length).toBe(3);
      expect(singleNaN.snap.pans.length).toBe(0);
    });

    it('guarantees ZERO stale vabHits leak across muted, headless, pre-unlock, disposed, throttled, voice-cap-rejected (P4 under maxVoices=1), transient oscillator throw, stubbed/throwing spies, resetRun(), and direct early returns', async () => {
      const baseNormSha = await sha256Json(
        captureIsolated((e) => e.playVolatileAshfallBlast(110, false), 0x541590).snap,
      );
      const baseTurretSha = await sha256Json(
        captureIsolated((e) => e.playVolatileAshfallBlast(110, true), 0x541590).snap,
      );

      // (i) Muted consumeSimEvents batch
      {
        const h = createUnlockedHarness({ seed: 0x541590 });
        h.engine.setMuted(true);
        h.engine.consumeSimEvents([
          makeVolatileAshfallBlastEvent({ radiusPx: 220, hitCount: 9, hitTurret: true }),
        ]);
        h.engine.setMuted(false);
        expect(h.engine.playVolatileAshfallBlast(110, false)).toBe(true);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        expect(snap.oscs.length, 'muted batch leaks 0 vabHits').toBe(2);
        expect(await sha256Json(snap)).toBe(baseNormSha);
        h.engine.dispose();
      }

      // (ii) Headless engine (no contextFactory)
      {
        const headless = new ProceduralSoundEngine({ seed: 0x541590 });
        headless.consumeSimEvents([
          makeVolatileAshfallBlastEvent({ radiusPx: 220, hitCount: 9, hitTurret: false }),
        ]);
        const internal = headless as unknown as { vabHits: number };
        expect(internal.vabHits, 'headless batch leaves 0 vabHits').toBe(0);
        headless.dispose();
      }

      // (iii) Pre-unlock (locked) consumeSimEvents batch
      {
        const ctx = new MockAudioContext(44100);
        const engine = new ProceduralSoundEngine({ contextFactory: () => ctx, seed: 0x541590 });
        engine.consumeSimEvents([
          makeVolatileAshfallBlastEvent({ radiusPx: 220, hitCount: 9, hitTurret: true }),
        ]);
        engine.unlock();
        ctx.markGraphInitialized();
        expect(engine.playVolatileAshfallBlast(110, true)).toBe(true);
        const snap = sliceVoiceSnapshot(ctx, true, 0, 0, 0);
        expect(snap.oscs.length, 'pre-unlock batch leaks 0 vabHits').toBe(4);
        expect(await sha256Json(snap)).toBe(baseTurretSha);
        engine.dispose();
      }

      // (iv) Disposed engine
      {
        const h = createUnlockedHarness({ seed: 0x541591 });
        const internal = h.engine as unknown as { vabHits: number };
        internal.vabHits = 9;
        h.engine.dispose();
        expect(internal.vabHits, 'dispose clears vabHits').toBe(0);
        h.engine.consumeSimEvents([
          makeVolatileAshfallBlastEvent({ radiusPx: 220, hitCount: 9, hitTurret: false }),
        ]);
        expect(internal.vabHits, 'disposed consumeSimEvents leaves 0 vabHits').toBe(0);
      }

      // (v) Throttled consumeSimEvents batch
      {
        const h = createUnlockedHarness({ seed: 0x541592 });
        expect(h.engine.playVolatileAshfallBlast(110, false)).toBe(true);
        h.engine.consumeSimEvents([
          makeVolatileAshfallBlastEvent({ radiusPx: 220, hitCount: 9, hitTurret: false }),
        ]);
        h.ctx.advanceTime(0.2);
        const oBefore = h.ctx.oscillators.length;
        expect(h.engine.playVolatileAshfallBlast(110, false)).toBe(true);
        expect(h.ctx.oscillators.length - oBefore, 'throttled batch leaks 0 vabHits').toBe(2);
        h.engine.dispose();
      }

      // (vi) Voice-cap rejected: P4 playEmergencyBulkhead active under maxVoices=1 -> P3 rejected
      {
        const h = createUnlockedHarness({ maxVoices: 1, seed: 0x541593 });
        expect(h.engine.playEmergencyBulkhead(120)).toBe(true); // P4 holds sole slot
        const playedBefore = h.engine.getTelemetry().playedCount;
        h.engine.consumeSimEvents([
          makeVolatileAshfallBlastEvent({ radiusPx: 220, hitCount: 9, hitTurret: true }),
        ]);
        expect(h.engine.getTelemetry().playedCount).toBe(playedBefore);
        h.ctx.triggerAllEnded();
        h.ctx.advanceTime(0.2);
        const oBefore = h.ctx.oscillators.length;
        expect(h.engine.playVolatileAshfallBlast(110, true)).toBe(true);
        expect(h.ctx.oscillators.length - oBefore, 'voice-cap rejected leaks 0 vabHits').toBe(4);
        h.engine.dispose();
      }

      // (vii) Transient oscillator throw during cluster renderVoice -> follow-up direct call has 0 leak
      {
        const h = createUnlockedHarness({ seed: 0x541594 });
        h.ctx.failNextOscillator = true;
        h.engine.consumeSimEvents([
          makeVolatileAshfallBlastEvent({ radiusPx: 200, hitCount: 9, hitTurret: false }),
        ]);
        const internal = h.engine as unknown as { vabHits: number };
        expect(internal.vabHits, 'transient osc throw clears vabHits').toBe(0);
        const oBefore = h.ctx.oscillators.length;
        expect(h.engine.playVolatileAshfallBlast(110, false)).toBe(true);
        expect(h.ctx.oscillators.length - oBefore, 'post-throw direct call leaks 0 vabHits').toBe(
          2,
        );
        h.engine.dispose();
      }

      // (viii) Stubbed spy & throwing spy — consumeSimEvents finally MUST clear vabHits!
      {
        const h = createUnlockedHarness({ seed: 0x541590 });
        const stubSpy = vi.spyOn(h.engine, 'playVolatileAshfallBlast').mockReturnValue(true);
        h.engine.consumeSimEvents([
          makeVolatileAshfallBlastEvent({ radiusPx: 185, hitCount: 9, hitTurret: false }),
        ]);
        expect(stubSpy).toHaveBeenCalledTimes(1);
        expect(stubSpy).toHaveBeenCalledWith(185, false);
        stubSpy.mockRestore();
        expect(h.engine.playVolatileAshfallBlast(110, false)).toBe(true);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        expect(snap.oscs.length, 'stubbed spy leaks 0 vabHits').toBe(2);
        expect(await sha256Json(snap)).toBe(baseNormSha);
        h.engine.dispose();
      }
      {
        const h = createUnlockedHarness({ seed: 0x541590 });
        const throwSpy = vi
          .spyOn(h.engine, 'playVolatileAshfallBlast')
          .mockImplementation(() => {
            throw new Error('simulated volatile ashfall spy throw');
          });
        expect(() =>
          h.engine.consumeSimEvents([
            makeVolatileAshfallBlastEvent({ radiusPx: 185, hitCount: 9, hitTurret: true }),
          ]),
        ).toThrow('simulated volatile ashfall spy throw');
        throwSpy.mockRestore();
        const internal = h.engine as unknown as { vabHits: number };
        expect(internal.vabHits, 'finally clears vabHits on throw').toBe(0);
        expect(h.engine.playVolatileAshfallBlast(110, true)).toBe(true);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        expect(snap.oscs.length, 'throwing spy leaks 0 vabHits').toBe(4);
        expect(await sha256Json(snap)).toBe(baseTurretSha);
        h.engine.dispose();
      }

      // (ix) resetRun() clears pre-seeded vabHits cleanly
      {
        const h = createUnlockedHarness({ seed: 0x541590 });
        const internal = h.engine as unknown as { vabHits: number };
        internal.vabHits = 9;
        h.engine.resetRun();
        expect(internal.vabHits).toBe(0);
        expect(h.engine.playVolatileAshfallBlast(110, false)).toBe(true);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        expect(snap.oscs.length, 'resetRun clears vabHits').toBe(2);
        expect(await sha256Json(snap)).toBe(baseNormSha);
        h.engine.dispose();
      }

      // (x) Direct call while locked / muted / throttled clears pre-seeded vabHits BEFORE early return
      {
        const lockedCtx = new MockAudioContext(44100);
        const lockedEngine = new ProceduralSoundEngine({
          contextFactory: () => lockedCtx,
          seed: 0x541590,
        });
        const lockedInternal = lockedEngine as unknown as { vabHits: number };
        lockedInternal.vabHits = 9;
        expect(lockedEngine.playVolatileAshfallBlast(110, false)).toBe(false);
        expect(lockedInternal.vabHits, 'locked direct call clears vabHits').toBe(0);
        lockedEngine.dispose();

        const h = createUnlockedHarness({ seed: 0x541590 });
        const internal = h.engine as unknown as { vabHits: number };
        h.engine.setMuted(true);
        internal.vabHits = 9;
        expect(h.engine.playVolatileAshfallBlast(110, false)).toBe(false);
        expect(internal.vabHits, 'muted direct call clears vabHits').toBe(0);
        h.engine.setMuted(false);
        expect(h.engine.playVolatileAshfallBlast(110, false)).toBe(true);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        expect(snap.oscs.length).toBe(2);
        expect(await sha256Json(snap)).toBe(baseNormSha);

        internal.vabHits = 9;
        expect(h.engine.playVolatileAshfallBlast(110, false)).toBe(false);
        expect(internal.vabHits, 'throttled direct call clears vabHits').toBe(0);
        h.engine.dispose();
      }
    });
  });

  describe('6. Real stepSim + #41 tide-volatile-ashfall E2E (6 neighbors vs 2 neighbors)', () => {
    it('emits 3-osc volcanic molten-bell resonance on real stepSim 6-neighbor volatile_ashfall_blast vs 2-osc baseline on 2-neighbor blast', () => {
      const runRealSimVolatile = (neighborOffsets: ReadonlyArray<readonly [number, number]>) => {
        const fullPool = [...ALL_UPGRADE_CARDS, ...BATCH4B1_EXPANSION_CARDS];
        const state = createSimState(54160, {
          turretSpec: {
            ...DEFAULT_TURRET_SPEC,
            spreadRad: 0,
            heatSpreadRad: 0,
            critChance: 0,
            damage: 50,
            fireRate: 10,
            pierce: 0,
            projectileSpeed: 40_000,
            knockback: 0,
            coolRate: 100,
          },
          maxHp: 5000,
          enableUpgrades: false,
          upgradeCards: fullPool,
          tideProvider: makeEmptyTideProvider(),
        });
        keepCombatOpen(state);
        state.tide = 3;
        expect(applyUpgradeCard(state, 'tide-volatile-ashfall', fullPool)).toBe(true);

        const blastX = 160;
        const blastY = 400; // far from defense line -> hitTurret = false
        state.ashers.push(
          makeTestAsher({
            id: 700,
            x: blastX,
            y: blastY,
            hp: 20,
            maxHp: 125,
            isVolatileAshfall: true,
          }),
        );
        for (let i = 0; i < neighborOffsets.length; i += 1) {
          const [dx, dy] = neighborOffsets[i]!;
          state.ashers.push(
            makeTestAsher({
              id: 701 + i,
              x: blastX + dx,
              y: blastY + dy,
              hp: 1000,
              maxHp: 1000,
            }),
          );
        }

        const { ctx, engine } = createUnlockedHarness({ seed: 0x541601 });
        const origPlayVab = engine.playVolatileAshfallBlast.bind(engine);
        const captured: { snap: VoiceSnapshot | null; callCount: number } = {
          snap: null,
          callCount: 0,
        };

        vi.spyOn(engine, 'playVolatileAshfallBlast').mockImplementation(
          (radiusPx?: number, hitTurret?: boolean) => {
            const oStart = ctx.oscillators.length;
            const bStart = ctx.bufferSources.length;
            const pStart = ctx.panners.length;
            const played = origPlayVab(radiusPx, hitTurret);
            captured.callCount += 1;
            captured.snap = sliceVoiceSnapshot(ctx, played, oStart, bStart, pStart);
            return played;
          },
        );

        let blastEv: VolatileAshfallBlastEvent | undefined;
        for (let step = 0; step < 10; step += 1) {
          ctx.advanceTime(FIXED_DT_MS / 1000);
          const evs = stepSim(state, {
            aimX: blastX,
            aimY: blastY,
            holdFire: true,
            throttleTier: 1,
          });
          engine.consumeSimEvents(evs);
          const found = evs.find(
            (e): e is VolatileAshfallBlastEvent => e.type === 'volatile_ashfall_blast',
          );
          if (found) {
            blastEv = found;
            break;
          }
        }

        engine.dispose();
        return { blastEv, captured };
      };

      // A. Large cluster (6 neighbors behind volatile asher inside 63.75px + 14px blast radius) -> hitCount = 6 -> 3-osc molten-bell resonance
      const cluster6 = runRealSimVolatile([
        [-32, -8],
        [32, -8],
        [-24, -28],
        [24, -28],
        [-10, -40],
        [10, -40],
      ]);
      expect(cluster6.blastEv, 'real stepSim 6-neighbor emits volatile_ashfall_blast').toBeDefined();
      expect(cluster6.blastEv!.hitTurret).toBe(false);
      expect(cluster6.blastEv!.hitCount).toBe(6);
      expect(cluster6.captured.callCount).toBe(1);
      expect(cluster6.captured.snap).not.toBeNull();
      expect(cluster6.captured.snap!.played).toBe(true);
      expect(cluster6.captured.snap!.oscs.length).toBe(3);
      expect(cluster6.captured.snap!.noises.length).toBe(2);
      expect(cluster6.captured.snap!.oscs[2]!.type).toBe('triangle');
      expect(cluster6.captured.snap!.oscs[2]!.filter?.type).toBe('bandpass');
      expect(
        cluster6.captured.snap!.oscs[2]!.startedAt! - cluster6.captured.snap!.oscs[0]!.startedAt!,
      ).toBeCloseTo(0.02, 6);
      expect(cluster6.captured.snap!.pans.length).toBe(1);
      expect(cluster6.captured.snap!.pans[0]!).toBeCloseTo(
        computeSpatialPan(cluster6.blastEv!.x),
        6,
      );
      expect(cluster6.captured.snap!.pans[0]!).toBeLessThan(0);

      // B. Small pair (2 neighbors behind volatile asher inside blast radius) -> hitCount = 2 -> 2-osc baseline
      const pair2 = runRealSimVolatile([
        [-32, -8],
        [32, -8],
      ]);
      expect(pair2.blastEv, 'real stepSim 2-neighbor emits volatile_ashfall_blast').toBeDefined();
      expect(pair2.blastEv!.hitTurret).toBe(false);
      expect(pair2.blastEv!.hitCount).toBe(2);
      expect(pair2.captured.callCount).toBe(1);
      expect(pair2.captured.snap).not.toBeNull();
      expect(pair2.captured.snap!.played).toBe(true);
      expect(pair2.captured.snap!.oscs.length).toBe(2);
      expect(pair2.captured.snap!.noises.length).toBe(2);
      expect(pair2.captured.snap!.pans.length).toBe(1);
      expect(pair2.captured.snap!.pans[0]!).toBeCloseTo(computeSpatialPan(pair2.blastEv!.x), 6);
      expect(pair2.captured.snap!.pans[0]!).toBeLessThan(0);
    });
  });

  describe('7. Static signature lock, zero-GC scratch pooling, & terminology hygiene on src/audio/soundEngine.ts', () => {
    it('locks exact 2-arg playVolatileAshfallBlast signature, airtight vabHits clearing, retired slots 11/12, zero-GC pooling, and zero forbidden terminology', () => {
      const soundSrc = readFileSync(resolve(process.cwd(), 'src/audio/soundEngine.ts'), 'utf8');

      // Exact 2-arg signature preserved (NO 3rd parameter!)
      expect(soundSrc).toContain(
        '\n  playVolatileAshfallBlast(radiusPx?: number, hitTurret?: boolean): boolean {',
      );

      const vabBody = extractMethodBody(soundSrc, 'playVolatileAshfallBlast(');
      expect(vabBody).toContain('this.tonesViews[5]');
      expect(vabBody).toContain('this.tonesViews[3]');
      expect(vabBody).toContain('this.tonesViews[4]');
      expect(vabBody).toContain('this.tonesViews[2]');
      expect(vabBody).toContain('this.noisesViews[2]');
      expect(vabBody).toMatch(/putFilteredTone\(\s*this\.s,\s*isTurretHit\s*\?\s*4\s*:\s*2,/);

      // vabHits must be cleared BEFORE if (!this.canSynthesize()), prepareVoiceSlot, and nextPitchFactor
      const clearIdx = vabBody.indexOf('this.vabHits = 0;');
      const canSynthIdx = vabBody.indexOf('if (!this.canSynthesize())');
      const slotIdx = vabBody.indexOf("'card:volatile_ashfall_blast'");
      const pitchIdx = vabBody.indexOf('this.nextPitchFactor()');
      expect(clearIdx).toBeGreaterThan(-1);
      expect(canSynthIdx).toBeGreaterThan(clearIdx);
      expect(slotIdx).toBeGreaterThan(canSynthIdx);
      expect(pitchIdx).toBeGreaterThan(slotIdx);

      expect(vabBody).not.toMatch(/this\.renderVoice\s*\(\s*\[/);
      expect(vabBody).not.toMatch(/this\.renderVoice\s*\([^)]*,\s*\[/);
      expect(vabBody).not.toMatch(/\.push\s*\(\s*\{/);
      expect(vabBody).not.toMatch(/\bfilter\s*:\s*\{/);
      expect(vabBody).not.toContain('`');
      expect(vabBody).not.toMatch(/\bany\b/);
      expect(vabBody).not.toMatch(/\bfor\s*\([^)]*\bof\b/);

      const consumeBody = extractMethodBody(soundSrc, 'consumeSimEvents(');
      expect(consumeBody).toContain('this.vabHits = 0;');
      expect(consumeBody).not.toContain('coalesceSlot(sc, 11');
      expect(consumeBody).not.toContain('coalesceSlot(sc, 12');
      expect(consumeBody).not.toContain('bh[11]');
      expect(consumeBody).not.toContain('bh[12]');
      expect(consumeBody).not.toContain('`');
      expect(consumeBody).not.toMatch(/\bany\b/);
      expect(consumeBody).not.toMatch(/\bfor\s*\([^)]*\bof\b/);
      expect(consumeBody).not.toMatch(/new\s+(?:Array|Set|Map|Object)\b/);

      const resetBody = extractMethodBody(soundSrc, 'resetRun(');
      expect(resetBody).toContain('this.vabHits = 0;');

      const disposeBody = extractMethodBody(soundSrc, 'dispose(');
      expect(disposeBody).toContain('this.vabHits = 0;');

      const forbiddenStandaloneOrZombie = /(?:^|[^a-z])waves?(?:[^a-z]|$)|\bzombies?\b|僵尸|丧尸/i;
      const forbiddenCamelWave =
        /\b[wW]aves?(?!Shaper)[A-Z0-9_]|[a-z](?<!Periodic)Waves?(?!Shaper)(?![a-z])/;
      expect(forbiddenStandaloneOrZombie.test(soundSrc)).toBe(false);
      expect(forbiddenCamelWave.test(soundSrc)).toBe(false);
    });
  });
});
