import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  EMBER_DETONATE_THROTTLE_MS,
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
  type EmberDetonateEvent,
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
    seed: options.seed ?? 0x543001,
  });
  engine.unlock();
  ctx.markGraphInitialized();
  return { ctx, engine };
}

function captureIsolated(
  fn: (engine: ProceduralSoundEngine, ctx: MockAudioContext) => boolean,
  seed = 0x543001,
  sampleRate = 44100,
): { readonly snap: VoiceSnapshot; readonly ctx: MockAudioContext } {
  const { ctx, engine } = createUnlockedHarness({ seed, sampleRate });
  const played = fn(engine, ctx);
  const snap = sliceVoiceSnapshot(ctx, played, 0, 0, 0);
  engine.dispose();
  return { snap, ctx };
}

function captureEventIsolated(
  events: readonly EmberDetonateEvent[],
  seed = 0x543001,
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
  bandMinHz = 980,
  bandMaxHz = 2400,
  durationSec = 0.32,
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

  // Measure thermite-crystal bell overtone band power during [22ms..250ms]
  const winStart = Math.floor(0.022 * sr);
  const winEnd = Math.min(totalSamples, Math.floor(0.25 * sr));
  const winLen = Math.max(16, winEnd - winStart);
  const taperSamples = Math.max(1, Math.min(Math.floor(0.004 * sr), Math.floor(winLen / 4)));
  let bellBandPower = 0;
  for (let f = bandMinHz; f <= bandMaxHz; f += 25) {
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

function all6Perms<T>(a: T, b: T, c: T): ReadonlyArray<readonly [T, T, T]> {
  return [
    [a, b, c],
    [a, c, b],
    [b, a, c],
    [b, c, a],
    [c, a, b],
    [c, b, a],
  ];
}

function makeEmptyTideProvider(): (tide: number) => TideConfig {
  return (tide: number) => ({
    tide,
    name: `M5-43 灰烬起爆器第 ${tide} 潮`,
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
    x: 180,
    y: 420,
    vx: 0,
    vy: 0,
    radius: 14,
    hp: 2000,
    maxHp: 2000,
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

function makeEmberDetonateEvent(
  overrides: Partial<EmberDetonateEvent> = {},
): EmberDetonateEvent {
  return {
    type: 'ember_detonate',
    tick: 10,
    x: TURRET_X,
    y: 420,
    radiusPx: 95,
    charges: 2,
    damage: 80,
    hitCount: 5,
    ...overrides,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('M5-43 #36 ember_detonate large-cluster (hitCount >= 5) thermite-crystal harmonic resonance audio', () => {
  describe('1. Bit-exact backward compatibility when hitCount is omitted, non-finite, or < 5 (baseline lock)', () => {
    it('produces 100% SHA-256 bit-identical WebAudio graph & follow-up PRNG state for omitted/0/-0/1..4/4.9/-5/NaN/±Inf/non-numeric hitCount across charges = 1..4', async () => {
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
        { label: '4.9', hitCount: 4.9 },
        { label: '4.9999', hitCount: 4.9999 },
        { label: '-5', hitCount: -5 },
        { label: 'NaN', hitCount: Number.NaN },
        { label: '+Infinity', hitCount: Number.POSITIVE_INFINITY },
        { label: '-Infinity', hitCount: Number.NEGATIVE_INFINITY },
        { label: '"6" as number', hitCount: '6' as unknown as number },
      ];

      for (const charges of [1, 2, 3, 4] as const) {
        const baseline = captureIsolated((e) => e.playEmberDetonate(charges), 0x543101);
        expect(baseline.snap.played).toBe(true);
        expect(baseline.snap.oscs.length).toBe(2);
        expect(baseline.snap.noises.length).toBe(1);
        const baselineSha = await sha256Json(baseline.snap);

        // Capture follow-up PRNG state after direct baseline call
        const baseChain = createUnlockedHarness({ seed: 0x543101 });
        expect(baseChain.engine.playEmberDetonate(charges)).toBe(true);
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
              makeEmberDetonateEvent({
                x: TURRET_X,
                charges,
                hitCount: tc.hitCount,
              }),
            ],
            0x543101,
          );
          expect(evRes.snap.played, `charges=${charges} ${tc.label}`).toBe(true);
          expect(evRes.snap.oscs.length, `charges=${charges} ${tc.label} oscs`).toBe(2);
          expect(evRes.snap.noises.length, `charges=${charges} ${tc.label} noises`).toBe(1);
          expect(
            await sha256Json(evRes.snap),
            `charges=${charges} ${tc.label} SHA-256 parity`,
          ).toBe(baselineSha);

          // Follow-up PRNG parity
          const chain = createUnlockedHarness({ seed: 0x543101 });
          chain.engine.consumeSimEvents([
            makeEmberDetonateEvent({
              x: TURRET_X,
              charges,
              hitCount: tc.hitCount,
            }),
          ]);
          chain.ctx.advanceTime(0.2);
          const oS = chain.ctx.oscillators.length;
          const nS = chain.ctx.bufferSources.length;
          const pS = chain.ctx.panners.length;
          const fPlayed = chain.engine.playFire('ridgebreaker');
          const fSha = await sha256Json(sliceVoiceSnapshot(chain.ctx, fPlayed, oS, nS, pS));
          expect(fSha, `charges=${charges} ${tc.label} follow-up PRNG parity`).toBe(baseFollowSha);
          chain.engine.dispose();
        }
      }
    });

    it('preserves exact default-argument & clamping parity: playEmberDetonate() === playEmberDetonate(1) === event(charges=1, hitCount=4) and playEmberDetonate(4) === event(charges=9, hitCount=4)', async () => {
      const def = captureIsolated((e) => e.playEmberDetonate(), 0x543102);
      const one = captureIsolated((e) => e.playEmberDetonate(1), 0x543102);
      const zero = captureIsolated((e) => e.playEmberDetonate(0), 0x543102);
      const nanC = captureIsolated((e) => e.playEmberDetonate(Number.NaN), 0x543102);
      const ev1 = captureEventIsolated(
        [makeEmberDetonateEvent({ x: TURRET_X, charges: 1, hitCount: 4 })],
        0x543102,
      );
      const defSha = await sha256Json(def.snap);
      expect(await sha256Json(one.snap)).toBe(defSha);
      expect(await sha256Json(zero.snap)).toBe(defSha);
      expect(await sha256Json(nanC.snap)).toBe(defSha);
      expect(await sha256Json(ev1.snap)).toBe(defSha);

      const four = captureIsolated((e) => e.playEmberDetonate(4), 0x543103);
      const ev9 = captureEventIsolated(
        [makeEmberDetonateEvent({ x: TURRET_X, charges: 9, hitCount: 4 })],
        0x543103,
      );
      expect(await sha256Json(ev9.snap)).toBe(await sha256Json(four.snap));
    });
  });

  describe('2. Large-cluster (hitCount >= 5) thermite-crystal harmonic bell resonance, escalation, charge coupling, duration invariance, & scratch hygiene', () => {
    it('appends exact +1 staggered (+22ms) triangle bandpass thermite-crystal bell overtone (toneIdx 2 -> 3 oscs, 1 noise) while keeping baseline Tone 0/1 & Noise 0 bit-identical across charges = 1..4', async () => {
      for (const charges of [1, 2, 3, 4] as const) {
        const chargeNorm = (charges - 1) / 3;
        const gainScale = 0.68 + chargeNorm * 0.38;
        const durScale = 0.82 + chargeNorm * 0.45;

        const base = captureIsolated((e) => e.playEmberDetonate(charges), 0x543201);
        const cluster = captureEventIsolated(
          [
            makeEmberDetonateEvent({
              x: TURRET_X,
              charges,
              hitCount: 5,
            }),
          ],
          0x543201,
        );

        expect(cluster.snap.played).toBe(true);
        expect(cluster.snap.oscs.length).toBe(3);
        expect(cluster.snap.noises.length).toBe(1);

        // Baseline tones (0..1) and noise (0) remain 100% SHA-256 bit-identical
        expect(await sha256Json(cluster.snap.oscs.slice(0, 2))).toBe(
          await sha256Json(base.snap.oscs),
        );
        expect(await sha256Json(cluster.snap.noises)).toBe(await sha256Json(base.snap.noises));

        // Extract exact pitch factor from Tone 0: triangle (1180 + chargeNorm * 160) * pitch
        const pitch = base.snap.oscs[0]!.freqOps[0]!.value / (1180 + chargeNorm * 160);
        expect(pitch).toBeGreaterThanOrEqual(0.95);
        expect(pitch).toBeLessThanOrEqual(1.05);

        const bellOsc = cluster.snap.oscs[2]!;
        expect(bellOsc.type).toBe('triangle');
        expect(bellOsc.startedAt).toBeCloseTo(1.0 + 0.022, 6);
        expect(bellOsc.startedAt! - base.snap.oscs[0]!.startedAt!).toBeCloseTo(0.022, 6);
        expect(bellOsc.freqOps.length).toBe(2);
        expect(bellOsc.freqOps[0]!.value).toBeCloseTo(1540 * pitch, 6);
        expect(bellOsc.freqOps[1]!.value).toBeCloseTo(1020 * pitch, 6);
        expect(bellOsc.freqOps[1]!.value).toBeLessThan(bellOsc.freqOps[0]!.value);

        // Bandpass filter Q = 4.4 sweeping 1920 -> 1180 * pitch
        expect(bellOsc.filter).not.toBeNull();
        expect(bellOsc.filter!.type).toBe('bandpass');
        expect(bellOsc.filter!.qOps[0]!.value).toBeCloseTo(4.4, 6);
        expect(bellOsc.filter!.freqOps.length).toBe(2);
        expect(bellOsc.filter!.freqOps[0]!.value).toBeCloseTo(1920 * pitch, 6);
        expect(bellOsc.filter!.freqOps[1]!.value).toBeCloseTo(1180 * pitch, 6);

        // Clean ADR envelope: 1ms attack, 5ms linear tail to 0, exact gain & duration, <= 0.24 cap
        const gOps = bellOsc.gainOps!;
        expect(gOps.length).toBe(4);
        expect(gOps[0]!.op).toBe('set');
        expect(gOps[0]!.value).toBe(0);
        expect(gOps[0]!.time).toBeCloseTo(1.022, 6);
        expect(gOps[1]!.op).toBe('lin');
        expect(gOps[1]!.time - gOps[0]!.time).toBeCloseTo(0.001, 6);
        expect(gOps[1]!.value).toBeCloseTo(0.08 * gainScale, 6);
        expect(gOps[1]!.value).toBeLessThanOrEqual(0.24);
        expect(gOps[2]!.op).toBe('exp');
        expect(gOps[3]!.op).toBe('lin');
        expect(gOps[3]!.value).toBe(0);
        expect(gOps[3]!.time - gOps[2]!.time).toBeCloseTo(0.005, 5);
        expect(getDurationFromOps(gOps)).toBeCloseTo(0.155 * durScale, 6);
      }
    });

    it('escalates strictly across hitCount 5 < 6 < 7 < 8 (freq, filter, Q, duration, gain), truncates fractional counts (5.9 === 5), and clamps saturation plateau (8 === 9 === 50 === Number.MAX_VALUE)', async () => {
      const tiers = [5, 6, 7, 8] as const;

      for (const charges of [1, 4] as const) {
        const chargeNorm = (charges - 1) / 3;
        const gainScale = 0.68 + chargeNorm * 0.38;
        const durScale = 0.82 + chargeNorm * 0.45;

        const snaps = tiers.map(
          (hitCount) =>
            captureEventIsolated(
              [makeEmberDetonateEvent({ x: TURRET_X, charges, hitCount })],
              0x543202,
            ).snap,
        );
        const pitch = snaps[0]!.oscs[0]!.freqOps[0]!.value / (1180 + chargeNorm * 160);

        let prevStartHz = 0;
        let prevEndHz = 0;
        let prevFltStartHz = 0;
        let prevFltEndHz = 0;
        let prevQ = 0;
        let prevDur = 0;
        let prevPeakGain = 0;

        for (let i = 0; i < tiers.length; i += 1) {
          const hits = tiers[i]!;
          const clusterNorm = (hits - 5) / 3;
          const snap = snaps[i]!;
          expect(snap.oscs.length).toBe(3);
          expect(snap.noises.length).toBe(1);

          const bellOsc = snap.oscs[2]!;
          const startHz = bellOsc.freqOps[0]!.value;
          const endHz = bellOsc.freqOps[1]!.value;
          const fltStartHz = bellOsc.filter!.freqOps[0]!.value;
          const fltEndHz = bellOsc.filter!.freqOps[1]!.value;
          const q = bellOsc.filter!.qOps[0]!.value;
          const dur = getDurationFromOps(bellOsc.gainOps);
          const peakGain = getPeakGainFromOps(bellOsc.gainOps);

          expect(startHz).toBeCloseTo((1540 + clusterNorm * 280) * pitch, 6);
          expect(endHz).toBeCloseTo((1020 + clusterNorm * 180) * pitch, 6);
          expect(fltStartHz).toBeCloseTo((1920 + clusterNorm * 340) * pitch, 6);
          expect(fltEndHz).toBeCloseTo((1180 + clusterNorm * 180) * pitch, 6);
          expect(q).toBeCloseTo(4.4 + clusterNorm * 0.9, 6);
          expect(dur).toBeCloseTo((0.155 + clusterNorm * 0.025) * durScale, 6);
          expect(peakGain).toBeCloseTo((0.08 + clusterNorm * 0.026) * gainScale, 6);
          expect(peakGain).toBeLessThanOrEqual(0.24);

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

        // Fractional truncation: 5.9 -> 5, 6.7 -> 6, 7.99 -> 7
        expect(
          await sha256Json(
            captureEventIsolated(
              [makeEmberDetonateEvent({ x: TURRET_X, charges, hitCount: 5.9 })],
              0x543202,
            ).snap,
          ),
        ).toBe(await sha256Json(snaps[0]!));
        expect(
          await sha256Json(
            captureEventIsolated(
              [makeEmberDetonateEvent({ x: TURRET_X, charges, hitCount: 6.7 })],
              0x543202,
            ).snap,
          ),
        ).toBe(await sha256Json(snaps[1]!));
        expect(
          await sha256Json(
            captureEventIsolated(
              [makeEmberDetonateEvent({ x: TURRET_X, charges, hitCount: 7.99 })],
              0x543202,
            ).snap,
          ),
        ).toBe(await sha256Json(snaps[2]!));

        // Plateau clamp: 8 === 9 === 50 === 999 === Number.MAX_VALUE
        const tierMaxSha = await sha256Json(snaps[3]!);
        for (const highHits of [9, 50, 999, Number.MAX_VALUE]) {
          const highSnap = captureEventIsolated(
            [makeEmberDetonateEvent({ x: TURRET_X, charges, hitCount: highHits })],
            0x543202,
          ).snap;
          expect(highSnap.oscs.length, `charges=${charges} hits=${highHits}`).toBe(3);
          expect(await sha256Json(highSnap), `plateau charges=${charges} hits=${highHits}`).toBe(
            tierMaxSha,
          );
        }
      }
    });

    it('couples cluster bell gain & duration monotonically with charges (1 < 2 < 3 < 4) at fixed hitCount=6 while keeping bell pitch independent of charges', () => {
      let prevDur = 0;
      let prevGain = 0;
      let refStartHz: number | null = null;

      for (const charges of [1, 2, 3, 4] as const) {
        const snap = captureEventIsolated(
          [makeEmberDetonateEvent({ x: TURRET_X, charges, hitCount: 6 })],
          0x543203,
        ).snap;
        const bellOsc = snap.oscs[2]!;
        const dur = getDurationFromOps(bellOsc.gainOps);
        const gain = getPeakGainFromOps(bellOsc.gainOps);
        const startHz = bellOsc.freqOps[0]!.value;

        expect(dur).toBeGreaterThan(prevDur);
        expect(gain).toBeGreaterThan(prevGain);
        if (refStartHz === null) {
          refStartHz = startHz;
        } else {
          expect(startHz).toBeCloseTo(refStartHz, 6);
        }

        prevDur = dur;
        prevGain = gain;
      }
    });

    it('guarantees ZERO duration overshoot past baseline Tone 1 & Noise 0 across ALL charges=[1..4] x hitCount=[5..8]', () => {
      for (const charges of [1, 2, 3, 4] as const) {
        const baseSnap = captureIsolated((e) => e.playEmberDetonate(charges), 0x543204).snap;
        const baseMaxStop = Math.max(
          ...baseSnap.oscs.map((o) => o.stoppedAt!),
          ...baseSnap.noises.map((n) => n.stoppedAt!),
        );

        for (const hitCount of [5, 6, 7, 8] as const) {
          const clSnap = captureEventIsolated(
            [makeEmberDetonateEvent({ x: TURRET_X, charges, hitCount })],
            0x543204,
          ).snap;
          const bellOsc = clSnap.oscs[2]!;
          const tone1 = clSnap.oscs[1]!;
          const noise0 = clSnap.noises[0]!;

          // Worst-case charges=1, hitCount=8: bell ends at 0.022 + 0.180*0.82 = 0.1696s vs Tone 1 0.1821s (>= 12.5ms margin)
          // Worst-case charges=4, hitCount=8: bell ends at 0.022 + 0.180*1.27 = 0.2506s vs Tone 1 0.27435s (>= 23.75ms margin)
          expect(
            tone1.stoppedAt! - bellOsc.stoppedAt!,
            `charges=${charges} h=${hitCount}: bell ends strictly before Tone 1`,
          ).toBeGreaterThanOrEqual(0.0125 - 1e-6);
          expect(
            noise0.stoppedAt! - bellOsc.stoppedAt!,
            `charges=${charges} h=${hitCount}: bell ends strictly before Noise 0`,
          ).toBeGreaterThanOrEqual(0.0207 - 1e-6);

          const clusterMaxStop = Math.max(
            ...clSnap.oscs.map((o) => o.stoppedAt!),
            ...clSnap.noises.map((n) => n.stoppedAt!),
          );
          expect(clusterMaxStop).toBeCloseTo(baseMaxStop, 9);
        }
      }
    });

    it('consumes ZERO extra PRNG steps vs baseline, overwrites dirty scratch slot 2 cleanly, and leaks ZERO stale scratch into subsequent voices', async () => {
      const runSeq = async (firstHits: number, charges: number) => {
        const h = createUnlockedHarness({ seed: 0x543205 });
        const internal = h.engine as unknown as {
          s: {
            a: Array<{ sustainSec?: number }>;
            b: Array<{ midHz?: number; midRatio?: number }>;
          };
        };
        internal.s.a[2]!.sustainSec = 0.05;
        internal.s.b[2]!.midHz = 2800;
        internal.s.b[2]!.midRatio = 0.45;

        h.engine.consumeSimEvents([
          makeEmberDetonateEvent({
            x: TURRET_X,
            charges,
            hitCount: firstHits,
          }),
        ]);
        const firstSnap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        if (firstHits >= 5) {
          expect(firstSnap.oscs[2]!.gainOps!.length).toBe(4);
          expect(firstSnap.oscs[2]!.filter!.freqOps.length).toBe(2);
          expect(firstSnap.oscs[2]!.filter!.type).toBe('bandpass');
        }

        h.ctx.advanceTime(0.2);
        const o1 = h.ctx.oscillators.length;
        const b1 = h.ctx.bufferSources.length;
        const p1 = h.ctx.panners.length;
        const pFollowEmb = h.engine.playEmberDetonate(charges);
        const followEmbSnap = sliceVoiceSnapshot(h.ctx, pFollowEmb, o1, b1, p1);

        // Follow up with playBossInterruptStagger('bare_core_backfire') (unfiltered slot 2) & playEmergencyBulkhead
        h.ctx.advanceTime(0.2);
        const o2 = h.ctx.oscillators.length;
        const b2 = h.ctx.bufferSources.length;
        const p2 = h.ctx.panners.length;
        const pFollowStagger = h.engine.playBossInterruptStagger('bare_core_backfire');
        const followStaggerSnap = sliceVoiceSnapshot(h.ctx, pFollowStagger, o2, b2, p2);

        h.ctx.advanceTime(0.2);
        const o3 = h.ctx.oscillators.length;
        const b3 = h.ctx.bufferSources.length;
        const p3 = h.ctx.panners.length;
        const pFollowBlk = h.engine.playEmergencyBulkhead(132);
        const followBlkSnap = sliceVoiceSnapshot(h.ctx, pFollowBlk, o3, b3, p3);

        h.engine.dispose();
        return {
          followEmbSha: await sha256Json(followEmbSnap),
          followEmbOscCount: followEmbSnap.oscs.length,
          followStaggerSha: await sha256Json(followStaggerSnap),
          followStaggerSlot2HasFilter: followStaggerSnap.oscs[2]!.filter !== null,
          followBlkSha: await sha256Json(followBlkSnap),
        };
      };

      for (const charges of [1, 4] as const) {
        const baseSeq = await runSeq(0, charges);
        expect(baseSeq.followEmbOscCount).toBe(2);
        expect(baseSeq.followStaggerSlot2HasFilter).toBe(false);

        for (const hits of [5, 6, 7, 8, 20]) {
          const clSeq = await runSeq(hits, charges);
          expect(clSeq.followEmbOscCount, `charges=${charges} hits=${hits}`).toBe(2);
          expect(clSeq.followEmbSha, `charges=${charges} hits=${hits} follow emb SHA-256`).toBe(
            baseSeq.followEmbSha,
          );
          expect(clSeq.followStaggerSlot2HasFilter).toBe(false);
          expect(
            clSeq.followStaggerSha,
            `charges=${charges} hits=${hits} follow stagger PRNG`,
          ).toBe(baseSeq.followStaggerSha);
          expect(clSeq.followBlkSha, `charges=${charges} hits=${hits} follow blk PRNG`).toBe(
            baseSeq.followBlkSha,
          );
        }
      }
    });
  });

  describe('3. Offline RBJ-biquad PCM headroom (< 0.85 peak), 0 NaN/Inf, molten-bell band lift (2 < 5 < 8), & low-sampleRate Nyquist safety', () => {
    it('keeps offline PCM peak strictly < 0.85 with 0 NaN/Inf across charges=1..4 (including worst-case charges=4, hitCount=8) and lifts thermite-bell band power monotonically (2 < 5 < 8)', () => {
      for (const charges of [1, 2, 3, 4] as const) {
        const base = createUnlockedHarness({ seed: 0x543301 });
        base.engine.consumeSimEvents([
          makeEmberDetonateEvent({ x: TURRET_X, charges, hitCount: 2 }),
        ]);
        const basePcm = renderVoiceOffline(base.ctx, 1.0, 980, 2400);
        base.engine.dispose();
        expect(basePcm.hasNonFinite).toBe(false);
        expect(basePcm.peakAbs).toBeGreaterThan(0.05);
        expect(basePcm.peakAbs).toBeLessThan(0.85);

        let prevPower = basePcm.bellBandPower;
        for (const hitCount of [5, 8] as const) {
          const cl = createUnlockedHarness({ seed: 0x543301 });
          cl.engine.consumeSimEvents([
            makeEmberDetonateEvent({ x: TURRET_X, charges, hitCount }),
          ]);
          const clPcm = renderVoiceOffline(cl.ctx, 1.0, 980, 2400);
          cl.engine.dispose();
          expect(clPcm.hasNonFinite, `charges=${charges} hits=${hitCount} 0 NaN`).toBe(false);
          expect(clPcm.peakAbs, `charges=${charges} hits=${hitCount} peak < 0.85`).toBeLessThan(
            0.85,
          );
          expect(
            clPcm.bellBandPower,
            `charges=${charges} hits=${hitCount} molten-bell band lift`,
          ).toBeGreaterThan(prevPower);
          prevPower = clPcm.bellBandPower;
        }
      }
    });

    it('stays safely clamped under low sampleRates (8000, 4000, 2000, 1000 Hz) with 0 AudioParam violations, clean PCM, and 100% node disconnect', () => {
      for (const sr of [8000, 4000, 2000, 1000] as const) {
        const nyquistCeiling = sr * 0.45 + 1e-3;
        for (const charges of [1, 4] as const) {
          const h = createUnlockedHarness({ seed: 0x543302 + sr, sampleRate: sr });
          h.engine.consumeSimEvents([
            makeEmberDetonateEvent({
              x: TURRET_X,
              charges,
              hitCount: 8,
            }),
          ]);
          expect(h.ctx.oscillators.length).toBe(3);
          expect(h.ctx.bufferSources.length).toBe(1);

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
            const bellOsc = h.ctx.oscillators[2]!;
            for (const op of bellOsc.frequency.ops) {
              expect(op.value).toBeLessThanOrEqual(1911 + 1e-6);
            }
            const bellFlt = getConnectedFilter(bellOsc);
            expect(bellFlt).not.toBeNull();
            for (const op of bellFlt!.frequency.ops) {
              expect(op.value).toBeLessThanOrEqual(2373 + 1e-6);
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
    });
  });

  describe('4. Throttle-first, fail-closed guards, spatial pan, priority parity (P2 vs P3), voice cap, & dispose() zero leaks', () => {
    it('enforces throttle-first (EMBER_DETONATE_THROTTLE_MS = 75ms): 0 nodes & 0 PRNG advance while throttled, resumes cleanly at >= 75ms', async () => {
      expect(EMBER_DETONATE_THROTTLE_MS).toBe(75);

      const spammed = createUnlockedHarness({ seed: 0x543401 });
      const clean = createUnlockedHarness({ seed: 0x543401 });

      spammed.engine.consumeSimEvents([makeEmberDetonateEvent({ charges: 2, hitCount: 6 })]);
      clean.engine.consumeSimEvents([makeEmberDetonateEvent({ charges: 2, hitCount: 6 })]);

      const nodesAfterFirst = spammed.ctx.allVoiceNodes.length;
      const throttledBefore = spammed.engine.getTelemetry().throttledCount;

      for (const dtSec of [0, 0.02, 0.04]) {
        spammed.ctx.advanceTime(dtSec);
        spammed.engine.consumeSimEvents([makeEmberDetonateEvent({ charges: 4, hitCount: 8 })]);
      }
      expect(spammed.ctx.allVoiceNodes.length).toBe(nodesAfterFirst);
      expect(spammed.engine.getTelemetry().throttledCount).toBe(throttledBefore + 3);

      const resumeTime = 1.0 + EMBER_DETONATE_THROTTLE_MS / 1000 + 0.005;
      spammed.ctx.currentTime = resumeTime;
      clean.ctx.currentTime = resumeTime;

      const oS = spammed.ctx.oscillators.length;
      const bS = spammed.ctx.bufferSources.length;
      const pS = spammed.ctx.panners.length;
      const oC = clean.ctx.oscillators.length;
      const bC = clean.ctx.bufferSources.length;
      const pC = clean.ctx.panners.length;

      spammed.engine.consumeSimEvents([makeEmberDetonateEvent({ charges: 4, hitCount: 7 })]);
      clean.engine.consumeSimEvents([makeEmberDetonateEvent({ charges: 4, hitCount: 7 })]);

      const snapS = sliceVoiceSnapshot(spammed.ctx, true, oS, bS, pS);
      const snapC = sliceVoiceSnapshot(clean.ctx, true, oC, bC, pC);
      expect(snapS.oscs.length).toBe(3);
      expect(snapS.noises.length).toBe(1);
      expect(await sha256Json(snapS)).toBe(await sha256Json(snapC));

      spammed.engine.dispose();
      clean.engine.dispose();
    });

    it('fails closed with 0 nodes when locked, muted, masterVolume=0, suspended, headless, or disposed, and disconnects 100% of nodes on ended & dispose()', () => {
      const headless = new ProceduralSoundEngine();
      expect(() =>
        headless.consumeSimEvents([makeEmberDetonateEvent({ charges: 4, hitCount: 8 })]),
      ).not.toThrow();
      expect(headless.playEmberDetonate(2)).toBe(false);
      headless.dispose();

      const ctx = new MockAudioContext(44100);
      const engine = new ProceduralSoundEngine({ contextFactory: () => ctx, seed: 0x543402 });

      // Locked
      engine.consumeSimEvents([makeEmberDetonateEvent({ charges: 4, hitCount: 8 })]);
      expect(ctx.allVoiceNodes.length).toBe(0);

      // Muted
      engine.unlock();
      ctx.markGraphInitialized();
      engine.setMuted(true);
      engine.consumeSimEvents([makeEmberDetonateEvent({ charges: 4, hitCount: 8 })]);
      expect(ctx.allVoiceNodes.length).toBe(0);

      // masterVolume === 0
      engine.setMuted(false);
      engine.setMasterVolume(0);
      engine.consumeSimEvents([makeEmberDetonateEvent({ charges: 4, hitCount: 8 })]);
      expect(ctx.allVoiceNodes.length).toBe(0);

      // Suspended
      engine.setMasterVolume(1);
      ctx.state = 'suspended';
      engine.consumeSimEvents([makeEmberDetonateEvent({ charges: 4, hitCount: 8 })]);
      expect(ctx.allVoiceNodes.length).toBe(0);

      // Running + spatial pan right
      ctx.state = 'running';
      engine.consumeSimEvents([makeEmberDetonateEvent({ x: 430, charges: 4, hitCount: 8 })]);
      expect(ctx.oscillators.length).toBe(3);
      expect(ctx.bufferSources.length).toBe(1);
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
      engine.consumeSimEvents([makeEmberDetonateEvent({ charges: 4, hitCount: 8 })]);
      expect(ctx.allVoiceNodes.length).toBe(afterDispose);
      expect(() => engine.dispose()).not.toThrow();
    });

    it('preserves P2 (charges=1) vs P3 (charges>=2) voice priority under cluster resonance and stays within MAX_VOICES during sustained detonation storms', () => {
      // charges=1 cluster (hitCount=8) remains P2: cannot preempt P3 playResonanceCrater
      const p1 = createUnlockedHarness({ maxVoices: 1, seed: 0x543403 });
      expect(p1.engine.playResonanceCrater(4)).toBe(true); // P3 holds sole slot
      const playedBefore = p1.engine.getTelemetry().playedCount;
      p1.engine.consumeSimEvents([makeEmberDetonateEvent({ charges: 1, hitCount: 8 })]);
      expect(p1.engine.getTelemetry().playedCount).toBe(playedBefore);
      p1.engine.dispose();

      // charges=2 cluster (hitCount=8) remains P3: preempts P2 playFire
      const p2 = createUnlockedHarness({ maxVoices: 1, seed: 0x543404 });
      expect(p2.engine.playFire('ridgebreaker')).toBe(true); // P2 holds sole slot
      p2.engine.consumeSimEvents([makeEmberDetonateEvent({ charges: 2, hitCount: 8 })]);
      expect(p2.engine.getTelemetry().playedCount).toBe(2);
      p2.engine.dispose();

      // charges=4 cluster (hitCount=8) remains P3: cannot preempt equal P3 playOverheat(true)
      const p3 = createUnlockedHarness({ maxVoices: 1, seed: 0x543405 });
      expect(p3.engine.playOverheat(true)).toBe(true); // P3 holds sole slot
      const playedP3Before = p3.engine.getTelemetry().playedCount;
      p3.engine.consumeSimEvents([makeEmberDetonateEvent({ charges: 4, hitCount: 8 })]);
      expect(p3.engine.getTelemetry().playedCount).toBe(playedP3Before);
      p3.engine.dispose();

      // Sustained storm within MAX_VOICES with 100% disconnect
      const h = createUnlockedHarness({ seed: 0x543406 });
      for (let i = 0; i < 40; i += 1) {
        h.ctx.advanceTime(0.085);
        h.engine.consumeSimEvents([
          makeEmberDetonateEvent({
            x: 80 + (i % 5) * 90,
            charges: 1 + (i % 4),
            hitCount: 5 + (i % 4),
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

  describe('5. Order-independent coalesceRankedSlot (rh[10]), 3-tier embChargeRank, & exhaustive embHits zero-leak matrix', () => {
    it('routes single events with exact 1-arg playEmberDetonate(charges) call signature and spatial pan', () => {
      for (const charges of [1, 2, 3, 4] as const) {
        const h = createUnlockedHarness({ seed: 0x543501 });
        const spy = vi.spyOn(h.engine, 'playEmberDetonate');
        h.engine.consumeSimEvents([
          makeEmberDetonateEvent({
            x: 110,
            charges,
            hitCount: 7,
          }),
        ]);
        expect(spy).toHaveBeenCalledTimes(1);
        expect(spy).toHaveBeenCalledWith(charges);
        expect(h.ctx.oscillators.length).toBe(3);
        expect(h.ctx.bufferSources.length).toBe(1);
        expect(h.ctx.panners.length).toBe(1);
        expect(h.ctx.panners[0]!.pan.value).toBeCloseTo(computeSpatialPan(110), 6);
        h.engine.dispose();
      }
    });

    it('is 100% order-independent across all 6 permutations of [A(h=2, c=1, x=110), B(h=6, c=4, x=450), C(h=8, c=NaN, x=NaN)], with fractional truncation, plateau ties, and centered NaN x', async () => {
      const eA = makeEmberDetonateEvent({ x: 110, charges: 1, hitCount: 2 });
      const eB = makeEmberDetonateEvent({ x: 450, charges: 4, hitCount: 6 });
      const eC = makeEmberDetonateEvent({ x: Number.NaN, charges: Number.NaN, hitCount: 8 });

      const expectedRefSha = await sha256Json(
        captureEventIsolated(
          [makeEmberDetonateEvent({ x: 450, charges: 4, hitCount: 8 })],
          0x543502,
        ).snap,
      );

      const perms = all6Perms(eA, eB, eC);
      for (let p = 0; p < perms.length; p += 1) {
        const h = createUnlockedHarness({ seed: 0x543502 });
        const spy = vi.spyOn(h.engine, 'playEmberDetonate');
        h.engine.consumeSimEvents(perms[p]!);
        const snap = sliceVoiceSnapshot(h.ctx, h.ctx.oscillators.length > 0, 0, 0, 0);
        const tel = h.engine.getTelemetry();
        h.engine.dispose();

        expect(spy, `perm=${p}: exact 1-arg playEmberDetonate(4)`).toHaveBeenCalledTimes(1);
        expect(spy, `perm=${p}: preserves finite charges=4`).toHaveBeenCalledWith(4);
        expect(snap.oscs.length, `perm=${p}: 3 oscs at hitCount=8`).toBe(3);
        expect(snap.noises.length, `perm=${p}: 1 noise`).toBe(1);
        expect(tel.throttledCount, `perm=${p}: 0 throttled`).toBe(0);
        expect(snap.pans.length, `perm=${p}: 1 panner`).toBe(1);
        expect(snap.pans[0]!, `perm=${p}: ranked x=450`).toBeCloseTo(computeSpatialPan(450), 6);
        expect(await sha256Json(snap), `perm=${p}: bit-identical SHA-256`).toBe(expectedRefSha);
      }

      // Fractional truncation tie: 5.9 and 5.1 both truncate to tier 5 with equal charges -> first finite x wins tie
      const f1 = makeEmberDetonateEvent({ x: 110, charges: 3, hitCount: 5.9 });
      const f2 = makeEmberDetonateEvent({ x: 450, charges: 3, hitCount: 5.1 });
      const refTier5Left = await sha256Json(
        captureEventIsolated(
          [makeEmberDetonateEvent({ x: 110, charges: 3, hitCount: 5 })],
          0x543503,
        ).snap,
      );
      expect(await sha256Json(captureEventIsolated([f1, f2], 0x543503).snap)).toBe(refTier5Left);

      // Plateau tie: 8 and 14 both clamp to tier 8 with equal charges -> first finite x wins tie
      const p8 = makeEmberDetonateEvent({ x: 110, charges: 4, hitCount: 8 });
      const p14 = makeEmberDetonateEvent({ x: 450, charges: 4, hitCount: 14 });
      const refTier8Left = await sha256Json(captureEventIsolated([p8], 0x543504).snap);
      expect(await sha256Json(captureEventIsolated([p8, p14], 0x543504).snap)).toBe(refTier8Left);
      const refTier8Right = await sha256Json(
        captureEventIsolated(
          [makeEmberDetonateEvent({ x: 450, charges: 4, hitCount: 8 })],
          0x543504,
        ).snap,
      );
      expect(await sha256Json(captureEventIsolated([p14, p8], 0x543504).snap)).toBe(refTier8Right);

      // Single x=NaN stays centered (0 panners, no throw) with cluster resonance active
      const singleNaN = captureEventIsolated(
        [makeEmberDetonateEvent({ x: Number.NaN, charges: 3, hitCount: 8 })],
        0x543505,
      );
      expect(singleNaN.snap.oscs.length).toBe(3);
      expect(singleNaN.snap.pans.length).toBe(0);
    });

    it('enforces strict 3-tier embChargeRank (NaN -1 < <=0 0 < finite>0 [1..4]) in BOTH orders at equal hitCount, and prioritizes higher cluster hitCount over charges', async () => {
      const rightPan = computeSpatialPan(450);

      for (const hitCount of [2, 6] as const) {
        const expectedOscs = hitCount >= 5 ? 3 : 2;

        // Tier 0 (charges=0) beats Tier -1 (charges=NaN) in BOTH orders
        const eNaN = makeEmberDetonateEvent({ x: 110, charges: Number.NaN, hitCount });
        const eZero = makeEmberDetonateEvent({ x: 450, charges: 0, hitCount });
        for (const [label, batch] of [
          [`h=${hitCount} [NaN, 0]`, [eNaN, eZero]],
          [`h=${hitCount} [0, NaN]`, [eZero, eNaN]],
        ] as const) {
          const h = createUnlockedHarness({ seed: 0x543510 });
          const spy = vi.spyOn(h.engine, 'playEmberDetonate');
          h.engine.consumeSimEvents(batch);
          expect(spy, `${label}: charges=0 wins over NaN`).toHaveBeenLastCalledWith(0);
          expect(h.ctx.oscillators.length, label).toBe(expectedOscs);
          expect(h.ctx.panners[0]!.pan.value, `${label}: x=450 wins`).toBeCloseTo(rightPan, 6);
          h.engine.dispose();
        }

        // Tier >0 (charges=0.5 -> rank 1) beats Tier 0 (charges=0 -> rank 0) in BOTH orders
        const eZeroLeft = makeEmberDetonateEvent({ x: 110, charges: 0, hitCount });
        const ePosSub1 = makeEmberDetonateEvent({ x: 450, charges: 0.5, hitCount });
        for (const [label, batch] of [
          [`h=${hitCount} [0, 0.5]`, [eZeroLeft, ePosSub1]],
          [`h=${hitCount} [0.5, 0]`, [ePosSub1, eZeroLeft]],
        ] as const) {
          const h = createUnlockedHarness({ seed: 0x543511 });
          const spy = vi.spyOn(h.engine, 'playEmberDetonate');
          h.engine.consumeSimEvents(batch);
          expect(spy, `${label}: charges=0.5 (rank 1) wins over 0 (rank 0)`).toHaveBeenLastCalledWith(
            0.5,
          );
          expect(h.ctx.oscillators.length, label).toBe(expectedOscs);
          expect(h.ctx.panners[0]!.pan.value, `${label}: x=450 wins`).toBeCloseTo(rightPan, 6);
          h.engine.dispose();
        }

        // Tier >0 (charges=0.25 -> rank 1) beats negative charges=-3 (rank 0) in BOTH orders
        const eNeg = makeEmberDetonateEvent({ x: 110, charges: -3, hitCount });
        const ePosQuarter = makeEmberDetonateEvent({ x: 450, charges: 0.25, hitCount });
        for (const [label, batch] of [
          [`h=${hitCount} [-3, 0.25]`, [eNeg, ePosQuarter]],
          [`h=${hitCount} [0.25, -3]`, [ePosQuarter, eNeg]],
        ] as const) {
          const h = createUnlockedHarness({ seed: 0x543512 });
          const spy = vi.spyOn(h.engine, 'playEmberDetonate');
          h.engine.consumeSimEvents(batch);
          expect(spy, `${label}: charges=0.25 wins over -3`).toHaveBeenLastCalledWith(0.25);
          expect(h.ctx.panners[0]!.pan.value, `${label}: x=450 wins`).toBeCloseTo(rightPan, 6);
          h.engine.dispose();
        }

        // Higher positive charges (3 > 1) wins both charges & pan x in BOTH orders
        const eC1 = makeEmberDetonateEvent({ x: 110, charges: 1, hitCount });
        const eC3 = makeEmberDetonateEvent({ x: 450, charges: 3, hitCount });
        for (const [label, batch] of [
          [`h=${hitCount} [1, 3]`, [eC1, eC3]],
          [`h=${hitCount} [3, 1]`, [eC3, eC1]],
        ] as const) {
          const h = createUnlockedHarness({ seed: 0x543513 });
          const spy = vi.spyOn(h.engine, 'playEmberDetonate');
          h.engine.consumeSimEvents(batch);
          expect(spy, `${label}: charges=3 wins over 1`).toHaveBeenLastCalledWith(3);
          expect(h.ctx.panners[0]!.pan.value, `${label}: x=450 wins`).toBeCloseTo(rightPan, 6);
          h.engine.dispose();
        }
      }

      // Higher cluster hitCount (h=6, c=1, x=450) beats non-cluster high charges (h=2, c=4, x=110) in BOTH orders
      const nonClusterHighC = makeEmberDetonateEvent({ x: 110, charges: 4, hitCount: 2 });
      const clusterLowC = makeEmberDetonateEvent({ x: 450, charges: 1, hitCount: 6 });
      const refClusterSha = await sha256Json(
        captureEventIsolated([clusterLowC], 0x543514).snap,
      );
      for (const [label, batch] of [
        ['[nonCluster(c=4), cluster(c=1)]', [nonClusterHighC, clusterLowC]],
        ['[cluster(c=1), nonCluster(c=4)]', [clusterLowC, nonClusterHighC]],
      ] as const) {
        const h = createUnlockedHarness({ seed: 0x543514 });
        const spy = vi.spyOn(h.engine, 'playEmberDetonate');
        h.engine.consumeSimEvents(batch);
        const snap = sliceVoiceSnapshot(h.ctx, h.ctx.oscillators.length > 0, 0, 0, 0);
        h.engine.dispose();

        expect(spy, label).toHaveBeenLastCalledWith(1);
        expect(snap.oscs.length, label).toBe(3);
        expect(snap.pans[0]!, label).toBeCloseTo(rightPan, 6);
        expect(await sha256Json(snap), label).toBe(refClusterSha);
      }
    });

    it('guarantees ZERO stale embHits leak across muted, headless, pre-unlock, disposed, throttled, voice-cap-rejected (P4 under maxVoices=1), transient oscillator throw, stubbed/throwing spies, resetRun(), and direct early returns', async () => {
      const baseC2Sha = await sha256Json(
        captureIsolated((e) => e.playEmberDetonate(2), 0x543590).snap,
      );
      const baseC4Sha = await sha256Json(
        captureIsolated((e) => e.playEmberDetonate(4), 0x543590).snap,
      );

      // (i) Muted consumeSimEvents batch
      {
        const h = createUnlockedHarness({ seed: 0x543590 });
        h.engine.setMuted(true);
        h.engine.consumeSimEvents([makeEmberDetonateEvent({ charges: 4, hitCount: 8 })]);
        h.engine.setMuted(false);
        expect(h.engine.playEmberDetonate(2)).toBe(true);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        expect(snap.oscs.length, 'muted batch leaks 0 embHits').toBe(2);
        expect(await sha256Json(snap)).toBe(baseC2Sha);
        h.engine.dispose();
      }

      // (ii) Headless engine (no contextFactory)
      {
        const headless = new ProceduralSoundEngine({ seed: 0x543590 });
        headless.consumeSimEvents([makeEmberDetonateEvent({ charges: 4, hitCount: 8 })]);
        const internal = headless as unknown as { embHits: number };
        expect(internal.embHits, 'headless batch leaves 0 embHits').toBe(0);
        headless.dispose();
      }

      // (iii) Pre-unlock (locked) consumeSimEvents batch
      {
        const ctx = new MockAudioContext(44100);
        const engine = new ProceduralSoundEngine({ contextFactory: () => ctx, seed: 0x543590 });
        engine.consumeSimEvents([makeEmberDetonateEvent({ charges: 4, hitCount: 8 })]);
        engine.unlock();
        ctx.markGraphInitialized();
        expect(engine.playEmberDetonate(4)).toBe(true);
        const snap = sliceVoiceSnapshot(ctx, true, 0, 0, 0);
        expect(snap.oscs.length, 'pre-unlock batch leaks 0 embHits').toBe(2);
        expect(await sha256Json(snap)).toBe(baseC4Sha);
        engine.dispose();
      }

      // (iv) Disposed engine
      {
        const h = createUnlockedHarness({ seed: 0x543591 });
        const internal = h.engine as unknown as { embHits: number };
        internal.embHits = 8;
        h.engine.dispose();
        expect(internal.embHits, 'dispose clears embHits').toBe(0);
        h.engine.consumeSimEvents([makeEmberDetonateEvent({ charges: 4, hitCount: 8 })]);
        expect(internal.embHits, 'disposed consumeSimEvents leaves 0 embHits').toBe(0);
      }

      // (v) Throttled consumeSimEvents batch
      {
        const h = createUnlockedHarness({ seed: 0x543592 });
        expect(h.engine.playEmberDetonate(2)).toBe(true);
        h.engine.consumeSimEvents([makeEmberDetonateEvent({ charges: 4, hitCount: 8 })]);
        h.ctx.advanceTime(0.2);
        const oBefore = h.ctx.oscillators.length;
        expect(h.engine.playEmberDetonate(2)).toBe(true);
        expect(h.ctx.oscillators.length - oBefore, 'throttled batch leaks 0 embHits').toBe(2);
        h.engine.dispose();
      }

      // (vi) Voice-cap rejected: P4 playEmergencyBulkhead active under maxVoices=1 -> P3 ember rejected
      {
        const h = createUnlockedHarness({ maxVoices: 1, seed: 0x543593 });
        expect(h.engine.playEmergencyBulkhead(120)).toBe(true); // P4 holds sole slot
        const playedBefore = h.engine.getTelemetry().playedCount;
        h.engine.consumeSimEvents([makeEmberDetonateEvent({ charges: 4, hitCount: 8 })]);
        expect(h.engine.getTelemetry().playedCount).toBe(playedBefore);
        h.ctx.triggerAllEnded();
        h.ctx.advanceTime(0.2);
        const oBefore = h.ctx.oscillators.length;
        expect(h.engine.playEmberDetonate(4)).toBe(true);
        expect(h.ctx.oscillators.length - oBefore, 'voice-cap rejected leaks 0 embHits').toBe(2);
        h.engine.dispose();
      }

      // (vii) Transient oscillator throw during cluster renderVoice -> follow-up direct call has 0 leak
      {
        const h = createUnlockedHarness({ seed: 0x543594 });
        h.ctx.failNextOscillator = true;
        h.engine.consumeSimEvents([makeEmberDetonateEvent({ charges: 4, hitCount: 8 })]);
        const internal = h.engine as unknown as { embHits: number };
        expect(internal.embHits, 'transient osc throw clears embHits').toBe(0);
        const oBefore = h.ctx.oscillators.length;
        expect(h.engine.playEmberDetonate(2)).toBe(true);
        expect(h.ctx.oscillators.length - oBefore, 'post-throw direct call leaks 0 embHits').toBe(
          2,
        );
        h.engine.dispose();
      }

      // (viii) Stubbed spy & throwing spy — consumeSimEvents finally MUST clear embHits!
      {
        const h = createUnlockedHarness({ seed: 0x543590 });
        const stubSpy = vi.spyOn(h.engine, 'playEmberDetonate').mockReturnValue(true);
        h.engine.consumeSimEvents([makeEmberDetonateEvent({ charges: 2, hitCount: 8 })]);
        expect(stubSpy).toHaveBeenCalledTimes(1);
        expect(stubSpy).toHaveBeenCalledWith(2);
        stubSpy.mockRestore();
        expect(h.engine.playEmberDetonate(2)).toBe(true);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        expect(snap.oscs.length, 'stubbed spy leaks 0 embHits').toBe(2);
        expect(await sha256Json(snap)).toBe(baseC2Sha);
        h.engine.dispose();
      }
      {
        const h = createUnlockedHarness({ seed: 0x543590 });
        const throwSpy = vi
          .spyOn(h.engine, 'playEmberDetonate')
          .mockImplementation(() => {
            throw new Error('simulated ember detonate spy throw');
          });
        expect(() =>
          h.engine.consumeSimEvents([makeEmberDetonateEvent({ charges: 4, hitCount: 8 })]),
        ).toThrow('simulated ember detonate spy throw');
        throwSpy.mockRestore();
        const internal = h.engine as unknown as { embHits: number };
        expect(internal.embHits, 'finally clears embHits on throw').toBe(0);
        expect(h.engine.playEmberDetonate(4)).toBe(true);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        expect(snap.oscs.length, 'throwing spy leaks 0 embHits').toBe(2);
        expect(await sha256Json(snap)).toBe(baseC4Sha);
        h.engine.dispose();
      }

      // (ix) resetRun() clears pre-seeded embHits cleanly
      {
        const h = createUnlockedHarness({ seed: 0x543590 });
        const internal = h.engine as unknown as { embHits: number };
        internal.embHits = 8;
        h.engine.resetRun();
        expect(internal.embHits).toBe(0);
        expect(h.engine.playEmberDetonate(2)).toBe(true);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        expect(snap.oscs.length, 'resetRun clears embHits').toBe(2);
        expect(await sha256Json(snap)).toBe(baseC2Sha);
        h.engine.dispose();
      }

      // (x) Direct call while locked / muted / throttled clears pre-seeded embHits BEFORE early return
      {
        const lockedCtx = new MockAudioContext(44100);
        const lockedEngine = new ProceduralSoundEngine({
          contextFactory: () => lockedCtx,
          seed: 0x543590,
        });
        const lockedInternal = lockedEngine as unknown as { embHits: number };
        lockedInternal.embHits = 8;
        expect(lockedEngine.playEmberDetonate(2)).toBe(false);
        expect(lockedInternal.embHits, 'locked direct call clears embHits').toBe(0);
        lockedEngine.dispose();

        const h = createUnlockedHarness({ seed: 0x543590 });
        const internal = h.engine as unknown as { embHits: number };
        h.engine.setMuted(true);
        internal.embHits = 8;
        expect(h.engine.playEmberDetonate(2)).toBe(false);
        expect(internal.embHits, 'muted direct call clears embHits').toBe(0);
        h.engine.setMuted(false);
        expect(h.engine.playEmberDetonate(2)).toBe(true);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        expect(snap.oscs.length).toBe(2);
        expect(await sha256Json(snap)).toBe(baseC2Sha);

        internal.embHits = 8;
        expect(h.engine.playEmberDetonate(2)).toBe(false);
        expect(internal.embHits, 'throttled direct call clears embHits').toBe(0);
        h.engine.dispose();
      }
    });
  });

  describe('6. Real stepSim + #36 ballistics-ember-detonator E2E (5+ target cluster vs 2-target baseline)', () => {
    it('emits 3-osc thermite-crystal bell resonance on real stepSim 5-target detonations (hold-fire & 4-stack overload) vs 2-osc baseline on 2-target detonations', () => {
      const runRealSimEmberDetonate = (
        mode: 'hold_fire' | 'overload_4stack',
        bystanderOffsets: ReadonlyArray<readonly [number, number]>,
      ) => {
        const fullPool = [...ALL_UPGRADE_CARDS, ...BATCH4B1_EXPANSION_CARDS];
        const state = createSimState(54360, {
          turretSpec: {
            ...DEFAULT_TURRET_SPEC,
            spreadRad: 0,
            heatSpreadRad: 0,
            critChance: 0,
            damage: 20,
            fireRate: 15,
            pierce: 0,
            projectileSpeed: 40_000,
            knockback: 0,
            coolRate: 120,
          },
          maxHp: 5000,
          enableUpgrades: false,
          upgradeCards: fullPool,
          tideProvider: makeEmptyTideProvider(),
        });
        keepCombatOpen(state);
        state.tide = 2;
        expect(applyUpgradeCard(state, 'ballistics-ember-detonator', fullPool)).toBe(true);

        const carrierX = 160;
        const carrierY = 420;
        state.ashers.push(
          makeTestAsher({
            id: 901,
            x: carrierX,
            y: carrierY,
            hp: 5000,
            maxHp: 5000,
          }),
        );
        for (let i = 0; i < bystanderOffsets.length; i += 1) {
          const [dx, dy] = bystanderOffsets[i]!;
          state.ashers.push(
            makeTestAsher({
              id: 902 + i,
              x: carrierX + dx,
              y: carrierY + dy,
              hp: 5000,
              maxHp: 5000,
            }),
          );
        }

        const { ctx, engine } = createUnlockedHarness({ seed: 0x543601 });
        const origPlayEmb = engine.playEmberDetonate.bind(engine);
        const captured: { snap: VoiceSnapshot | null; callCount: number; chargesArg?: number } = {
          snap: null,
          callCount: 0,
        };

        vi.spyOn(engine, 'playEmberDetonate').mockImplementation((charges?: number) => {
          const oStart = ctx.oscillators.length;
          const bStart = ctx.bufferSources.length;
          const pStart = ctx.panners.length;
          const played = origPlayEmb(charges);
          captured.callCount += 1;
          captured.chargesArg = charges;
          captured.snap = sliceVoiceSnapshot(ctx, played, oStart, bStart, pStart);
          return played;
        });

        let detEv: EmberDetonateEvent | undefined;
        if (mode === 'hold_fire') {
          // Fire until carrier has >= 2 ember charges planted, then release holdFire for 30+ ticks
          let planted = false;
          for (let step = 0; step < 80; step += 1) {
            ctx.advanceTime(FIXED_DT_MS / 1000);
            const carrier = state.ashers.find((a) => a.id === 901);
            if (!planted && (carrier?.emberChargeCount ?? 0) >= 2) {
              planted = true;
            }
            const evs = stepSim(state, {
              aimX: carrierX,
              aimY: carrierY,
              holdFire: !planted,
              throttleTier: 1,
            });
            engine.consumeSimEvents(evs);
            const found = evs.find(
              (e): e is EmberDetonateEvent => e.type === 'ember_detonate',
            );
            if (found) {
              detEv = found;
              break;
            }
          }
        } else {
          // Keep firing directly at carrier until 4-stack overload auto-detonates
          for (let step = 0; step < 60; step += 1) {
            ctx.advanceTime(FIXED_DT_MS / 1000);
            const evs = stepSim(state, {
              aimX: carrierX,
              aimY: carrierY,
              holdFire: true,
              throttleTier: 1,
            });
            engine.consumeSimEvents(evs);
            const found = evs.find(
              (e): e is EmberDetonateEvent => e.type === 'ember_detonate',
            );
            if (found) {
              detEv = found;
              break;
            }
          }
        }

        engine.dispose();
        return { detEv, captured };
      };

      // A. Intentional hold-fire detonation: carrier + 4 bystanders (5 targets total) -> 3 oscs
      const hold5 = runRealSimEmberDetonate('hold_fire', [
        [-30, -16],
        [30, -16],
        [-28, 22],
        [28, 22],
      ]);
      expect(hold5.detEv, 'real stepSim hold5 emits ember_detonate').toBeDefined();
      expect(hold5.detEv!.hitCount).toBe(5);
      expect(hold5.detEv!.charges).toBeGreaterThanOrEqual(2);
      expect(hold5.captured.callCount).toBe(1);
      expect(hold5.captured.chargesArg).toBe(hold5.detEv!.charges);
      expect(hold5.captured.snap!.played).toBe(true);
      expect(hold5.captured.snap!.oscs.length).toBe(3);
      expect(hold5.captured.snap!.noises.length).toBe(1);
      expect(hold5.captured.snap!.oscs[2]!.type).toBe('triangle');
      expect(hold5.captured.snap!.oscs[2]!.filter?.type).toBe('bandpass');
      expect(
        hold5.captured.snap!.oscs[2]!.startedAt! - hold5.captured.snap!.oscs[0]!.startedAt!,
      ).toBeCloseTo(0.022, 6);
      expect(hold5.captured.snap!.pans[0]!).toBeCloseTo(computeSpatialPan(hold5.detEv!.x), 6);

      // B. Intentional hold-fire detonation: carrier + 1 bystander (2 targets total) -> 2 oscs baseline
      const hold2 = runRealSimEmberDetonate('hold_fire', [[-30, -16]]);
      expect(hold2.detEv, 'real stepSim hold2 emits ember_detonate').toBeDefined();
      expect(hold2.detEv!.hitCount).toBe(2);
      expect(hold2.captured.snap!.oscs.length).toBe(2);
      expect(hold2.captured.snap!.noises.length).toBe(1);

      // C. 4-stack auto-overload detonation: carrier + 4 bystanders (5 targets, charges=4) -> 3 oscs
      const ovl5 = runRealSimEmberDetonate('overload_4stack', [
        [-30, -16],
        [30, -16],
        [-28, 22],
        [28, 22],
      ]);
      expect(ovl5.detEv, 'real stepSim ovl5 emits 4-stack ember_detonate').toBeDefined();
      expect(ovl5.detEv!.charges).toBe(4);
      expect(ovl5.detEv!.hitCount).toBe(5);
      expect(ovl5.captured.callCount).toBe(1);
      expect(ovl5.captured.chargesArg).toBe(4);
      expect(ovl5.captured.snap!.oscs.length).toBe(3);
      expect(ovl5.captured.snap!.noises.length).toBe(1);
      expect(ovl5.captured.snap!.oscs[2]!.type).toBe('triangle');
      expect(ovl5.captured.snap!.oscs[2]!.filter?.type).toBe('bandpass');
    });
  });

  describe('7. Static signature lock, ScratchPools 6-slot bh compaction & 11-slot rh layout, zero-GC pooling, & terminology hygiene on src/audio/soundEngine.ts', () => {
    it('locks exact 1-arg playEmberDetonate signature, airtight embHits clearing, bh=6/rh=11 compaction (0 orphaned slots), zero-GC pooling, and zero forbidden terminology', () => {
      const soundSrc = readFileSync(resolve(process.cwd(), 'src/audio/soundEngine.ts'), 'utf8');

      // Exact 1-arg signature preserved (NO 2nd parameter!)
      expect(soundSrc).toContain('\n  playEmberDetonate(charges?: number): boolean {');

      // ScratchPools compacted bh=6 (0 orphaned slots), rh expanded to 11
      expect(soundSrc).toContain('bh: new Array<number>(6).fill(0)');
      expect(soundSrc).toContain('bv: new Array<number>(6).fill(0)');
      expect(soundSrc).toContain('bx: new Array<number>(6).fill(Number.NaN)');
      expect(soundSrc).toContain('bxv: new Array<number>(6).fill(Number.NaN)');
      expect(soundSrc).toContain('rh: new Array<number>(11).fill(0)');
      expect(soundSrc).toContain('rc: new Array<number>(11).fill(0)');
      expect(soundSrc).toContain('rfv: new Array<number>(11).fill(Number.NaN)');
      expect(soundSrc).toContain('rx: new Array<number>(11).fill(Number.NaN)');

      const embBody = extractMethodBody(soundSrc, 'playEmberDetonate(');
      expect(embBody).toContain('s.t[3]');
      expect(embBody).toContain('s.t[2]');
      expect(embBody).toContain('s.n[1]');
      expect(embBody).toMatch(/putFilteredTone\(\s*s,\s*2,/);

      // embHits must be cleared BEFORE if (!this.canSynthesize()), clampFiniteRange, prepareVoiceSlot, and this.p()
      const clearIdx = embBody.indexOf('this.embHits = 0;');
      const canSynthIdx = embBody.indexOf('if (!this.canSynthesize())');
      const clampIdx = embBody.indexOf('clampFiniteRange(charges');
      const slotIdx = embBody.indexOf("'card:ember_detonate'");
      const pitchIdx = embBody.indexOf('this.p()');
      expect(clearIdx).toBeGreaterThan(-1);
      expect(canSynthIdx).toBeGreaterThan(clearIdx);
      expect(clampIdx).toBeGreaterThan(canSynthIdx);
      expect(slotIdx).toBeGreaterThan(clampIdx);
      expect(pitchIdx).toBeGreaterThan(slotIdx);

      expect(embBody).not.toMatch(/this\.renderVoice\s*\(\s*\[/);
      expect(embBody).not.toMatch(/this\.renderVoice\s*\([^)]*,\s*\[/);
      expect(embBody).not.toMatch(/\.push\s*\(\s*\{/);
      expect(embBody).not.toMatch(/\bfilter\s*:\s*\{/);
      expect(embBody).not.toContain('`');
      expect(embBody).not.toMatch(/\bany\b/);
      expect(embBody).not.toMatch(/\bfor\s*\([^)]*\bof\b/);

      const consumeBody = extractMethodBody(soundSrc, 'consumeSimEvents(');
      expect(consumeBody).toContain('this.embHits = 0;');
      expect(consumeBody).toContain('for (let k = 0; k < 6; k += 1)');
      expect(consumeBody).toContain('for (let k = 0; k < 11; k += 1)');
      expect(consumeBody).toContain('coalesceRankedSlot(sc, 10,');
      expect(consumeBody).not.toContain('coalesceSlot(sc, 6');
      expect(consumeBody).not.toContain('bh[6]');
      expect(consumeBody).not.toContain('`');
      expect(consumeBody).not.toMatch(/\bany\b/);
      expect(consumeBody).not.toMatch(/\bfor\s*\([^)]*\bof\b/);
      expect(consumeBody).not.toMatch(/new\s+(?:Array|Set|Map|Object)\b/);

      const resetBody = extractMethodBody(soundSrc, 'resetRun(');
      expect(resetBody).toContain('this.embHits = 0;');

      const disposeBody = extractMethodBody(soundSrc, 'dispose(');
      expect(disposeBody).toContain('this.embHits = 0;');

      const forbiddenStandaloneOrZombie = /(?:^|[^a-z])waves?(?:[^a-z]|$)|\bzombies?\b|僵尸|丧尸/i;
      const forbiddenCamelWave =
        /\b[wW]aves?(?!Shaper)[A-Z0-9_]|[a-z](?<!Periodic)Waves?(?!Shaper)(?![a-z])/;
      expect(forbiddenStandaloneOrZombie.test(soundSrc)).toBe(false);
      expect(forbiddenCamelWave.test(soundSrc)).toBe(false);
    });
  });
});
