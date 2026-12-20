import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  MAX_VOICES,
  ProceduralSoundEngine,
  SLAG_MINE_DETONATE_THROTTLE_MS,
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
  type SlagMineDetonateEvent,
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
    seed: options.seed ?? 0x542001,
  });
  engine.unlock();
  ctx.markGraphInitialized();
  return { ctx, engine };
}

function captureIsolated(
  fn: (engine: ProceduralSoundEngine, ctx: MockAudioContext) => boolean,
  seed = 0x542001,
  sampleRate = 44100,
): { readonly snap: VoiceSnapshot; readonly ctx: MockAudioContext } {
  const { ctx, engine } = createUnlockedHarness({ seed, sampleRate });
  const played = fn(engine, ctx);
  const snap = sliceVoiceSnapshot(ctx, played, 0, 0, 0);
  engine.dispose();
  return { snap, ctx };
}

function captureEventIsolated(
  events: readonly SlagMineDetonateEvent[],
  seed = 0x542001,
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
  bandMinHz = 950,
  bandMaxHz = 3000,
  durationSec = 0.28,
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

  // Measure shrapnel molten-bell overtone band power during [24ms..195ms]
  const winStart = Math.floor(0.024 * sr);
  const winEnd = Math.min(totalSamples, Math.floor(0.195 * sr));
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
    name: `M5-42 震雷地桩第 ${tide} 潮`,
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

function makeSlagMineDetonateEvent(
  overrides: Partial<SlagMineDetonateEvent> = {},
): SlagMineDetonateEvent {
  return {
    type: 'slag_mine_detonate',
    tick: 10,
    deployableId: 570,
    x: TURRET_X,
    y: 420,
    radiusPx: 90,
    damage: 84,
    empowered: false,
    hitCount: 5,
    ...overrides,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('M5-42 #57 slag_mine_detonate large-cluster (hitCount >= 5) shrapnel molten-bell resonance audio', () => {
  describe('1. Bit-exact backward compatibility when hitCount is omitted, non-finite, or < 5 (baseline lock)', () => {
    it('produces 100% SHA-256 bit-identical WebAudio graph & follow-up PRNG state for omitted/0/-0/1..4/4.9/-5/NaN/±Inf/non-numeric hitCount across BOTH empowered=false and empowered=true', async () => {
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

      for (const empowered of [false, true] as const) {
        const expectedOscs = empowered ? 3 : 2;
        const baseline = captureIsolated((e) => e.playSlagMineDetonate(empowered), 0x542101);
        expect(baseline.snap.played).toBe(true);
        expect(baseline.snap.oscs.length).toBe(expectedOscs);
        expect(baseline.snap.noises.length).toBe(2);
        const baselineSha = await sha256Json(baseline.snap);

        // Capture follow-up PRNG state after direct baseline call
        const baseChain = createUnlockedHarness({ seed: 0x542101 });
        expect(baseChain.engine.playSlagMineDetonate(empowered)).toBe(true);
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
              makeSlagMineDetonateEvent({
                x: TURRET_X,
                empowered,
                hitCount: tc.hitCount,
              }),
            ],
            0x542101,
          );
          expect(evRes.snap.played, `empowered=${empowered} ${tc.label}`).toBe(true);
          expect(evRes.snap.oscs.length, `empowered=${empowered} ${tc.label} oscs`).toBe(
            expectedOscs,
          );
          expect(evRes.snap.noises.length, `empowered=${empowered} ${tc.label} noises`).toBe(2);
          expect(
            await sha256Json(evRes.snap),
            `empowered=${empowered} ${tc.label} SHA-256 parity`,
          ).toBe(baselineSha);

          // Follow-up PRNG parity
          const chain = createUnlockedHarness({ seed: 0x542101 });
          chain.engine.consumeSimEvents([
            makeSlagMineDetonateEvent({
              x: TURRET_X,
              empowered,
              hitCount: tc.hitCount,
            }),
          ]);
          chain.ctx.advanceTime(0.2);
          const oS = chain.ctx.oscillators.length;
          const nS = chain.ctx.bufferSources.length;
          const pS = chain.ctx.panners.length;
          const fPlayed = chain.engine.playFire('ridgebreaker');
          const fSha = await sha256Json(sliceVoiceSnapshot(chain.ctx, fPlayed, oS, nS, pS));
          expect(fSha, `empowered=${empowered} ${tc.label} follow-up PRNG parity`).toBe(
            baseFollowSha,
          );
          chain.engine.dispose();
        }
      }
    });

    it('preserves exact default-argument parity: playSlagMineDetonate() === playSlagMineDetonate(false) === event(empowered=false, hitCount=4)', async () => {
      const def = captureIsolated((e) => e.playSlagMineDetonate(), 0x542102);
      const fal = captureIsolated((e) => e.playSlagMineDetonate(false), 0x542102);
      const ev4 = captureEventIsolated(
        [makeSlagMineDetonateEvent({ x: TURRET_X, empowered: false, hitCount: 4 })],
        0x542102,
      );
      const defSha = await sha256Json(def.snap);
      expect(await sha256Json(fal.snap)).toBe(defSha);
      expect(await sha256Json(ev4.snap)).toBe(defSha);
    });
  });

  describe('2. Large-cluster (hitCount >= 5) shrapnel molten-bell overtone resonance, escalation, plateau, duration invariance, & scratch hygiene', () => {
    it('appends exact +1 staggered (+24ms) triangle bandpass shrapnel molten-bell overtone (toneIdx 2 -> 3 oscs normal, toneIdx 3 -> 4 oscs empowered) while keeping baseline layers bit-identical', async () => {
      for (const empowered of [false, true] as const) {
        const baseOscCount = empowered ? 3 : 2;
        const base = captureIsolated((e) => e.playSlagMineDetonate(empowered), 0x542201);
        const cluster = captureEventIsolated(
          [
            makeSlagMineDetonateEvent({
              x: TURRET_X,
              empowered,
              hitCount: 5,
            }),
          ],
          0x542201,
        );

        expect(cluster.snap.played).toBe(true);
        expect(cluster.snap.oscs.length).toBe(baseOscCount + 1);
        expect(cluster.snap.noises.length).toBe(2);

        // Baseline tones and noises remain 100% SHA-256 bit-identical
        expect(await sha256Json(cluster.snap.oscs.slice(0, baseOscCount))).toBe(
          await sha256Json(base.snap.oscs),
        );
        expect(await sha256Json(cluster.snap.noises)).toBe(await sha256Json(base.snap.noises));

        // Extract exact pitch factor from Tone 0: square 2120 * pitch
        const pitch = base.snap.oscs[0]!.freqOps[0]!.value / 2120;
        expect(pitch).toBeGreaterThanOrEqual(0.95);
        expect(pitch).toBeLessThanOrEqual(1.05);

        const bellOsc = cluster.snap.oscs[baseOscCount]!;
        expect(bellOsc.type).toBe('triangle');
        expect(bellOsc.startedAt).toBeCloseTo(1.0 + 0.024, 6);
        expect(bellOsc.startedAt! - base.snap.oscs[0]!.startedAt!).toBeCloseTo(0.024, 6);
        expect(bellOsc.freqOps.length).toBe(2);
        expect(bellOsc.freqOps[0]!.value).toBeCloseTo((empowered ? 2280 : 1440) * pitch, 6);
        expect(bellOsc.freqOps[1]!.value).toBeCloseTo((empowered ? 1620 : 980) * pitch, 6);
        expect(bellOsc.freqOps[1]!.value).toBeLessThan(bellOsc.freqOps[0]!.value);

        // Clean harmonic shimmer separation above empowered Tone 2 (1760->1320 @ +20ms)
        if (empowered) {
          const empRing = cluster.snap.oscs[2]!;
          expect(empRing.type).toBe('triangle');
          expect(empRing.startedAt).toBeCloseTo(1.02, 6);
          expect(bellOsc.startedAt!).toBeGreaterThan(empRing.startedAt!);
          expect(bellOsc.freqOps[0]!.value).toBeGreaterThan(empRing.freqOps[0]!.value * 1.25);
          expect(bellOsc.freqOps[1]!.value).toBeGreaterThan(empRing.freqOps[1]!.value * 1.2);
        }

        // Bandpass filter Q = 4.6 sweeping 2620->1740 (emp) or 1780->1120 (norm) * pitch
        expect(bellOsc.filter).not.toBeNull();
        expect(bellOsc.filter!.type).toBe('bandpass');
        expect(bellOsc.filter!.qOps[0]!.value).toBeCloseTo(4.6, 6);
        expect(bellOsc.filter!.freqOps.length).toBe(2);
        expect(bellOsc.filter!.freqOps[0]!.value).toBeCloseTo(
          (empowered ? 2620 : 1780) * pitch,
          6,
        );
        expect(bellOsc.filter!.freqOps[1]!.value).toBeCloseTo(
          (empowered ? 1740 : 1120) * pitch,
          6,
        );

        // Clean ADR envelope: 1ms attack, 5ms linear tail to 0, exact gain & duration
        const gOps = bellOsc.gainOps!;
        expect(gOps.length).toBe(4);
        expect(gOps[0]!.op).toBe('set');
        expect(gOps[0]!.value).toBe(0);
        expect(gOps[0]!.time).toBeCloseTo(1.024, 6);
        expect(gOps[1]!.op).toBe('lin');
        expect(gOps[1]!.time - gOps[0]!.time).toBeCloseTo(0.001, 6);
        expect(gOps[1]!.value).toBeCloseTo(empowered ? 0.082 : 0.088, 6);
        expect(gOps[2]!.op).toBe('exp');
        expect(gOps[3]!.op).toBe('lin');
        expect(gOps[3]!.value).toBe(0);
        expect(gOps[3]!.time - gOps[2]!.time).toBeCloseTo(0.005, 5);
        expect(getDurationFromOps(gOps)).toBeCloseTo(empowered ? 0.148 : 0.122, 6);
      }
    });

    it('escalates strictly across hitCount 5 < 6 < 7 < 8 (freq, filter, Q, duration, gain), truncates fractional counts (5.9 === 5), and clamps saturation plateau (8 === 9 === 50 === Number.MAX_VALUE)', async () => {
      const tiers = [5, 6, 7, 8] as const;

      for (const empowered of [false, true] as const) {
        const bellIdx = empowered ? 3 : 2;
        const snaps = tiers.map(
          (hitCount) =>
            captureEventIsolated(
              [makeSlagMineDetonateEvent({ x: TURRET_X, empowered, hitCount })],
              0x542202,
            ).snap,
        );
        const pitch = snaps[0]!.oscs[0]!.freqOps[0]!.value / 2120;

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

          expect(startHz).toBeCloseTo(
            (empowered ? 2280 + clusterNorm * 320 : 1440 + clusterNorm * 240) * pitch,
            6,
          );
          expect(endHz).toBeCloseTo(
            (empowered ? 1620 + clusterNorm * 220 : 980 + clusterNorm * 160) * pitch,
            6,
          );
          expect(fltStartHz).toBeCloseTo(
            (empowered ? 2620 + clusterNorm * 380 : 1780 + clusterNorm * 300) * pitch,
            6,
          );
          expect(fltEndHz).toBeCloseTo(
            (empowered ? 1740 + clusterNorm * 240 : 1120 + clusterNorm * 180) * pitch,
            6,
          );
          expect(q).toBeCloseTo(4.6 + clusterNorm * 0.9, 6);
          expect(dur).toBeCloseTo(
            empowered ? 0.148 + clusterNorm * 0.024 : 0.122 + clusterNorm * 0.022,
            6,
          );
          expect(peakGain).toBeCloseTo((empowered ? 0.082 : 0.088) + clusterNorm * 0.026, 6);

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
              [makeSlagMineDetonateEvent({ x: TURRET_X, empowered, hitCount: 5.9 })],
              0x542202,
            ).snap,
          ),
        ).toBe(await sha256Json(snaps[0]!));
        expect(
          await sha256Json(
            captureEventIsolated(
              [makeSlagMineDetonateEvent({ x: TURRET_X, empowered, hitCount: 6.7 })],
              0x542202,
            ).snap,
          ),
        ).toBe(await sha256Json(snaps[1]!));
        expect(
          await sha256Json(
            captureEventIsolated(
              [makeSlagMineDetonateEvent({ x: TURRET_X, empowered, hitCount: 7.99 })],
              0x542202,
            ).snap,
          ),
        ).toBe(await sha256Json(snaps[2]!));

        // Plateau clamp: 8 === 9 === 50 === 999 === Number.MAX_VALUE
        const tierMaxSha = await sha256Json(snaps[3]!);
        for (const highHits of [9, 50, 999, Number.MAX_VALUE]) {
          const highSnap = captureEventIsolated(
            [makeSlagMineDetonateEvent({ x: TURRET_X, empowered, hitCount: highHits })],
            0x542202,
          ).snap;
          expect(highSnap.oscs.length, `empowered=${empowered} hits=${highHits}`).toBe(bellIdx + 1);
          expect(await sha256Json(highSnap), `plateau empowered=${empowered} hits=${highHits}`).toBe(
            tierMaxSha,
          );
        }
      }
    });

    it('guarantees ZERO duration overshoot past baseline Tone 1 & Noise 1 across empowered=[false, true] x hitCount=[5..8]', () => {
      for (const empowered of [false, true] as const) {
        const bellIdx = empowered ? 3 : 2;
        const baseSnap = captureIsolated((e) => e.playSlagMineDetonate(empowered), 0x542203).snap;
        const baseMaxStop = Math.max(
          ...baseSnap.oscs.map((o) => o.stoppedAt!),
          ...baseSnap.noises.map((n) => n.stoppedAt!),
        );

        for (const hitCount of [5, 6, 7, 8] as const) {
          const clSnap = captureEventIsolated(
            [makeSlagMineDetonateEvent({ x: TURRET_X, empowered, hitCount })],
            0x542203,
          ).snap;
          const bellOsc = clSnap.oscs[bellIdx]!;
          const tone1 = clSnap.oscs[1]!;
          const noise1 = clSnap.noises[1]!;

          // Normal max bell end: 0.024 + 0.144 = 0.168s <= 0.171s (Tone 1) & 0.176s (Noise 1)
          // Empowered max bell end: 0.024 + 0.172 = 0.196s <= 0.206s (Tone 1) & 0.211s (Noise 1)
          expect(
            tone1.stoppedAt! - bellOsc.stoppedAt!,
            `empowered=${empowered} h=${hitCount}: bell ends strictly before Tone 1`,
          ).toBeGreaterThanOrEqual(empowered ? 0.01 - 1e-6 : 0.003 - 1e-6);
          expect(
            noise1.stoppedAt! - bellOsc.stoppedAt!,
            `empowered=${empowered} h=${hitCount}: bell ends strictly before Noise 1`,
          ).toBeGreaterThanOrEqual(empowered ? 0.015 - 1e-6 : 0.008 - 1e-6);

          const clusterMaxStop = Math.max(
            ...clSnap.oscs.map((o) => o.stoppedAt!),
            ...clSnap.noises.map((n) => n.stoppedAt!),
          );
          expect(clusterMaxStop).toBeCloseTo(baseMaxStop, 9);
        }
      }
    });

    it('consumes ZERO extra PRNG steps vs baseline, overwrites dirty scratch slots 2 & 3 cleanly, and leaks ZERO stale scratch into subsequent voices', async () => {
      const runSeq = async (firstHits: number, empowered: boolean) => {
        const h = createUnlockedHarness({ seed: 0x542204 });
        const internal = h.engine as unknown as {
          s: {
            a: Array<{ sustainSec?: number }>;
            b: Array<{ midHz?: number; midRatio?: number }>;
          };
        };
        for (const slotIdx of [2, 3] as const) {
          internal.s.a[slotIdx]!.sustainSec = 0.05;
          internal.s.b[slotIdx]!.midHz = 2800;
          internal.s.b[slotIdx]!.midRatio = 0.45;
        }

        h.engine.consumeSimEvents([
          makeSlagMineDetonateEvent({
            x: TURRET_X,
            empowered,
            hitCount: firstHits,
          }),
        ]);
        const firstSnap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        if (firstHits >= 5) {
          const bellIdx = empowered ? 3 : 2;
          expect(firstSnap.oscs[bellIdx]!.gainOps!.length).toBe(4);
          expect(firstSnap.oscs[bellIdx]!.filter!.freqOps.length).toBe(2);
          expect(firstSnap.oscs[bellIdx]!.filter!.type).toBe('bandpass');
        }

        h.ctx.advanceTime(0.2);
        const o1 = h.ctx.oscillators.length;
        const b1 = h.ctx.bufferSources.length;
        const p1 = h.ctx.panners.length;
        const pFollowSmn = h.engine.playSlagMineDetonate(empowered);
        const followSmnSnap = sliceVoiceSnapshot(h.ctx, pFollowSmn, o1, b1, p1);

        // Follow up with playEmergencyBulkhead (unfiltered tone 3) & playBossInterruptStagger('bare_core_backfire') (unfiltered tone 2)
        h.ctx.advanceTime(0.2);
        const o2 = h.ctx.oscillators.length;
        const b2 = h.ctx.bufferSources.length;
        const p2 = h.ctx.panners.length;
        const pFollowBlk = h.engine.playEmergencyBulkhead(132);
        const followBlkSnap = sliceVoiceSnapshot(h.ctx, pFollowBlk, o2, b2, p2);

        h.ctx.advanceTime(0.2);
        const o3 = h.ctx.oscillators.length;
        const b3 = h.ctx.bufferSources.length;
        const p3 = h.ctx.panners.length;
        const pFollowStagger = h.engine.playBossInterruptStagger('bare_core_backfire');
        const followStaggerSnap = sliceVoiceSnapshot(h.ctx, pFollowStagger, o3, b3, p3);

        h.engine.dispose();
        return {
          followSmnSha: await sha256Json(followSmnSnap),
          followSmnOscCount: followSmnSnap.oscs.length,
          followBlkSha: await sha256Json(followBlkSnap),
          followBlkSlot3HasFilter: followBlkSnap.oscs[3]!.filter !== null,
          followStaggerSha: await sha256Json(followStaggerSnap),
          followStaggerSlot2HasFilter: followStaggerSnap.oscs[2]!.filter !== null,
        };
      };

      for (const empowered of [false, true] as const) {
        const baseSeq = await runSeq(0, empowered);
        expect(baseSeq.followSmnOscCount).toBe(empowered ? 3 : 2);
        expect(baseSeq.followBlkSlot3HasFilter).toBe(false);
        expect(baseSeq.followStaggerSlot2HasFilter).toBe(false);

        for (const hits of [5, 6, 7, 8, 20]) {
          const clSeq = await runSeq(hits, empowered);
          expect(clSeq.followSmnOscCount, `empowered=${empowered} hits=${hits}`).toBe(
            empowered ? 3 : 2,
          );
          expect(clSeq.followSmnSha, `empowered=${empowered} hits=${hits} follow smn SHA-256`).toBe(
            baseSeq.followSmnSha,
          );
          expect(clSeq.followBlkSlot3HasFilter).toBe(false);
          expect(clSeq.followBlkSha, `empowered=${empowered} hits=${hits} follow blk PRNG`).toBe(
            baseSeq.followBlkSha,
          );
          expect(clSeq.followStaggerSlot2HasFilter).toBe(false);
          expect(
            clSeq.followStaggerSha,
            `empowered=${empowered} hits=${hits} follow stagger PRNG`,
          ).toBe(baseSeq.followStaggerSha);
        }
      }
    });
  });

  describe('3. Offline RBJ-biquad PCM headroom (< 0.85 peak), 0 NaN/Inf, molten-bell band lift (2 < 5 < 8), & low-sampleRate Nyquist safety', () => {
    it('keeps offline PCM peak strictly < 0.85 with 0 NaN/Inf at worst-case (empowered=true, hitCount=8) and lifts molten-bell band power monotonically (2 < 5 < 8)', () => {
      for (const empowered of [false, true] as const) {
        const bandMinHz = empowered ? 1600 : 980;
        const bandMaxHz = empowered ? 2950 : 2050;

        const base = createUnlockedHarness({ seed: 0x542301 });
        base.engine.consumeSimEvents([
          makeSlagMineDetonateEvent({ x: TURRET_X, empowered, hitCount: 2 }),
        ]);
        const basePcm = renderVoiceOffline(base.ctx, 1.0, bandMinHz, bandMaxHz);
        base.engine.dispose();
        expect(basePcm.hasNonFinite).toBe(false);
        expect(basePcm.peakAbs).toBeGreaterThan(0.05);
        expect(basePcm.peakAbs).toBeLessThan(0.85);

        let prevPower = basePcm.bellBandPower;
        for (const hitCount of [5, 8] as const) {
          const cl = createUnlockedHarness({ seed: 0x542301 });
          cl.engine.consumeSimEvents([
            makeSlagMineDetonateEvent({ x: TURRET_X, empowered, hitCount }),
          ]);
          const clPcm = renderVoiceOffline(cl.ctx, 1.0, bandMinHz, bandMaxHz);
          cl.engine.dispose();
          expect(clPcm.hasNonFinite, `empowered=${empowered} hits=${hitCount} 0 NaN`).toBe(false);
          expect(clPcm.peakAbs, `empowered=${empowered} hits=${hitCount} peak < 0.85`).toBeLessThan(
            0.85,
          );
          expect(
            clPcm.bellBandPower,
            `empowered=${empowered} hits=${hitCount} molten-bell band lift`,
          ).toBeGreaterThan(prevPower);
          prevPower = clPcm.bellBandPower;
        }
      }
    });

    it('stays safely clamped under low sampleRates (8000, 4000, 2000, 1000 Hz) with 0 AudioParam violations, clean PCM, and 100% node disconnect', () => {
      for (const sr of [8000, 4000, 2000, 1000] as const) {
        const nyquistCeiling = sr * 0.45 + 1e-3;
        for (const empowered of [false, true] as const) {
          const h = createUnlockedHarness({ seed: 0x542302 + sr, sampleRate: sr });
          h.engine.consumeSimEvents([
            makeSlagMineDetonateEvent({
              x: TURRET_X,
              empowered,
              hitCount: 8,
            }),
          ]);
          expect(h.ctx.oscillators.length).toBe(empowered ? 4 : 3);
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
            const bellOsc = h.ctx.oscillators[empowered ? 3 : 2]!;
            for (const op of bellOsc.frequency.ops) {
              expect(op.value).toBeLessThanOrEqual((empowered ? 2730 : 1764) + 1e-6);
            }
            const bellFlt = getConnectedFilter(bellOsc);
            expect(bellFlt).not.toBeNull();
            for (const op of bellFlt!.frequency.ops) {
              expect(op.value).toBeLessThanOrEqual((empowered ? 3150 : 2184) + 1e-6);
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

  describe('4. Throttle-first, fail-closed guards, spatial pan, priority parity, voice cap, & dispose() zero leaks', () => {
    it('enforces throttle-first (SLAG_MINE_DETONATE_THROTTLE_MS = 100ms): 0 nodes & 0 PRNG advance while throttled, resumes cleanly at >= 100ms', async () => {
      expect(SLAG_MINE_DETONATE_THROTTLE_MS).toBe(100);

      const spammed = createUnlockedHarness({ seed: 0x542401 });
      const clean = createUnlockedHarness({ seed: 0x542401 });

      spammed.engine.consumeSimEvents([
        makeSlagMineDetonateEvent({ empowered: false, hitCount: 6 }),
      ]);
      clean.engine.consumeSimEvents([
        makeSlagMineDetonateEvent({ empowered: false, hitCount: 6 }),
      ]);

      const nodesAfterFirst = spammed.ctx.allVoiceNodes.length;
      const throttledBefore = spammed.engine.getTelemetry().throttledCount;

      for (const dtSec of [0, 0.03, 0.05]) {
        spammed.ctx.advanceTime(dtSec);
        spammed.engine.consumeSimEvents([
          makeSlagMineDetonateEvent({ empowered: true, hitCount: 8 }),
        ]);
      }
      expect(spammed.ctx.allVoiceNodes.length).toBe(nodesAfterFirst);
      expect(spammed.engine.getTelemetry().throttledCount).toBe(throttledBefore + 3);

      const resumeTime = 1.0 + SLAG_MINE_DETONATE_THROTTLE_MS / 1000 + 0.005;
      spammed.ctx.currentTime = resumeTime;
      clean.ctx.currentTime = resumeTime;

      const oS = spammed.ctx.oscillators.length;
      const bS = spammed.ctx.bufferSources.length;
      const pS = spammed.ctx.panners.length;
      const oC = clean.ctx.oscillators.length;
      const bC = clean.ctx.bufferSources.length;
      const pC = clean.ctx.panners.length;

      spammed.engine.consumeSimEvents([
        makeSlagMineDetonateEvent({ empowered: true, hitCount: 7 }),
      ]);
      clean.engine.consumeSimEvents([
        makeSlagMineDetonateEvent({ empowered: true, hitCount: 7 }),
      ]);

      const snapS = sliceVoiceSnapshot(spammed.ctx, true, oS, bS, pS);
      const snapC = sliceVoiceSnapshot(clean.ctx, true, oC, bC, pC);
      expect(snapS.oscs.length).toBe(4);
      expect(snapS.noises.length).toBe(2);
      expect(await sha256Json(snapS)).toBe(await sha256Json(snapC));

      spammed.engine.dispose();
      clean.engine.dispose();
    });

    it('fails closed with 0 nodes when locked, muted, masterVolume=0, suspended, headless, or disposed, and disconnects 100% of nodes on ended & dispose()', () => {
      const headless = new ProceduralSoundEngine();
      expect(() =>
        headless.consumeSimEvents([makeSlagMineDetonateEvent({ hitCount: 8, empowered: true })]),
      ).not.toThrow();
      expect(headless.playSlagMineDetonate(false)).toBe(false);
      headless.dispose();

      const ctx = new MockAudioContext(44100);
      const engine = new ProceduralSoundEngine({ contextFactory: () => ctx, seed: 0x542402 });

      // Locked
      engine.consumeSimEvents([makeSlagMineDetonateEvent({ hitCount: 8, empowered: true })]);
      expect(ctx.allVoiceNodes.length).toBe(0);

      // Muted
      engine.unlock();
      ctx.markGraphInitialized();
      engine.setMuted(true);
      engine.consumeSimEvents([makeSlagMineDetonateEvent({ hitCount: 8, empowered: true })]);
      expect(ctx.allVoiceNodes.length).toBe(0);

      // masterVolume === 0
      engine.setMuted(false);
      engine.setMasterVolume(0);
      engine.consumeSimEvents([makeSlagMineDetonateEvent({ hitCount: 8, empowered: true })]);
      expect(ctx.allVoiceNodes.length).toBe(0);

      // Suspended
      engine.setMasterVolume(1);
      ctx.state = 'suspended';
      engine.consumeSimEvents([makeSlagMineDetonateEvent({ hitCount: 8, empowered: true })]);
      expect(ctx.allVoiceNodes.length).toBe(0);

      // Running + spatial pan right
      ctx.state = 'running';
      engine.consumeSimEvents([
        makeSlagMineDetonateEvent({ x: 430, hitCount: 8, empowered: true }),
      ]);
      expect(ctx.oscillators.length).toBe(4);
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
      engine.consumeSimEvents([makeSlagMineDetonateEvent({ hitCount: 8, empowered: true })]);
      expect(ctx.allVoiceNodes.length).toBe(afterDispose);
      expect(() => engine.dispose()).not.toThrow();
    });

    it('preserves P2 (normal) vs P3 (empowered) voice priority under cluster resonance and stays within MAX_VOICES during sustained detonation storms', () => {
      // Normal cluster (hitCount=8) remains P2: cannot preempt P3 playResonanceCrater
      const pNorm = createUnlockedHarness({ maxVoices: 1, seed: 0x542403 });
      expect(pNorm.engine.playResonanceCrater(4)).toBe(true); // P3 holds sole slot
      const playedBefore = pNorm.engine.getTelemetry().playedCount;
      pNorm.engine.consumeSimEvents([
        makeSlagMineDetonateEvent({ empowered: false, hitCount: 8 }),
      ]);
      expect(pNorm.engine.getTelemetry().playedCount).toBe(playedBefore);
      pNorm.engine.dispose();

      // Empowered cluster (hitCount=8) remains P3: preempts P2 playFire
      const pEmp = createUnlockedHarness({ maxVoices: 1, seed: 0x542404 });
      expect(pEmp.engine.playFire('ridgebreaker')).toBe(true); // P2 holds sole slot
      pEmp.engine.consumeSimEvents([
        makeSlagMineDetonateEvent({ empowered: true, hitCount: 8 }),
      ]);
      expect(pEmp.engine.getTelemetry().playedCount).toBe(2);
      pEmp.engine.dispose();

      // Sustained storm within MAX_VOICES with 100% disconnect
      const h = createUnlockedHarness({ seed: 0x542405 });
      for (let i = 0; i < 40; i += 1) {
        h.ctx.advanceTime(0.11);
        h.engine.consumeSimEvents([
          makeSlagMineDetonateEvent({
            x: 80 + (i % 5) * 90,
            hitCount: 5 + (i % 4),
            empowered: i % 2 === 0,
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

  describe('5. Order-independent 2-bucket coalesceRankedSlot (rh[8]/rh[9]) & exhaustive smnHits zero-leak matrix', () => {
    it('routes single events with exact 1-arg playSlagMineDetonate(empowered) call signature and spatial pan', () => {
      for (const empowered of [false, true] as const) {
        const h = createUnlockedHarness({ seed: 0x542501 });
        const spy = vi.spyOn(h.engine, 'playSlagMineDetonate');
        h.engine.consumeSimEvents([
          makeSlagMineDetonateEvent({
            x: 110,
            hitCount: 7,
            empowered,
          }),
        ]);
        expect(spy).toHaveBeenCalledTimes(1);
        expect(spy).toHaveBeenCalledWith(empowered);
        expect(h.ctx.oscillators.length).toBe(empowered ? 4 : 3);
        expect(h.ctx.bufferSources.length).toBe(2);
        expect(h.ctx.panners.length).toBe(1);
        expect(h.ctx.panners[0]!.pan.value).toBeCloseTo(computeSpatialPan(110), 6);
        h.engine.dispose();
      }
    });

    it('strictly prioritizes empowered=true (h=2, x=450) over empowered=false (h=8, x=60) without leaking non-empowered hitCount or x across 2-event orders and all 6 permutations of 3-event mixed batches', async () => {
      const normHuge = makeSlagMineDetonateEvent({
        deployableId: 1,
        x: 60,
        hitCount: 8,
        empowered: false,
      });
      const empSmall = makeSlagMineDetonateEvent({
        deployableId: 2,
        x: 450,
        hitCount: 2,
        empowered: true,
      });

      const directEmpSmall = captureIsolated((e) => {
        e.setNextVoicePanFromX(450);
        return e.playSlagMineDetonate(true);
      }, 0x542502);
      const expectedSmallSha = await sha256Json(directEmpSmall.snap);

      for (const [label, batch] of [
        ['[normHuge, empSmall]', [normHuge, empSmall]],
        ['[empSmall, normHuge]', [empSmall, normHuge]],
      ] as const) {
        const res = captureEventIsolated(batch, 0x542502);
        expect(res.playedCount, label).toBe(1);
        expect(res.throttledCount, label).toBe(0);
        // Must be 3 oscs (empowered baseline, NO cluster leak from normHuge's hitCount=8!)
        expect(res.snap.oscs.length, `${label} oscs`).toBe(3);
        expect(res.snap.pans[0]!, `${label} pan`).toBeCloseTo(computeSpatialPan(450), 6);
        expect(await sha256Json(res.snap), `${label} SHA-256`).toBe(expectedSmallSha);
      }

      // empowered=true WITH cluster hitCount=6 beats normHuge (hitCount=8) in BOTH orders -> 4 oscs at tier 6!
      const empCluster6 = makeSlagMineDetonateEvent({
        deployableId: 3,
        x: 450,
        hitCount: 6,
        empowered: true,
      });
      const refEmp6 = captureEventIsolated([empCluster6], 0x542503);
      expect(refEmp6.snap.oscs.length).toBe(4);
      const refEmp6Sha = await sha256Json(refEmp6.snap);

      for (const batch of [
        [normHuge, empCluster6],
        [empCluster6, normHuge],
      ] as const) {
        const res = captureEventIsolated(batch, 0x542503);
        expect(res.snap.oscs.length).toBe(4);
        expect(res.snap.pans[0]!).toBeCloseTo(computeSpatialPan(450), 6);
        expect(await sha256Json(res.snap)).toBe(refEmp6Sha);
      }

      // All 6 permutations of [norm(h=8, x=60), emp(h=2, x=NaN), emp(h=2, x=450)]
      const eNaN = makeSlagMineDetonateEvent({
        deployableId: 4,
        x: Number.NaN,
        hitCount: 2,
        empowered: true,
      });
      const expectedMixedPermSha = await sha256Json(
        captureIsolated((e) => {
          e.setNextVoicePanFromX(450);
          return e.playSlagMineDetonate(true);
        }, 0x542504).snap,
      );
      const perms = all6Perms(normHuge, eNaN, empSmall);
      for (let i = 0; i < perms.length; i += 1) {
        const res = captureEventIsolated(perms[i]!, 0x542504);
        expect(res.snap.oscs.length, `mixed perm ${i}: 3 oscs (no norm hitCount=8 leak)`).toBe(3);
        expect(res.throttledCount, `mixed perm ${i}`).toBe(0);
        expect(res.snap.pans[0]!, `mixed perm ${i}: pan 450`).toBeCloseTo(
          computeSpatialPan(450),
          6,
        );
        expect(await sha256Json(res.snap), `mixed perm ${i} SHA-256`).toBe(expectedMixedPermSha);
      }
    });

    it('is 100% order-independent across all 6 permutations of same-bucket 3-event [A(h=2,x=110), B(h=6,x=450), C(h=8,x=NaN)] for BOTH empowered=true and false, with fractional truncation & plateau tie handling', async () => {
      for (const empowered of [false, true] as const) {
        const expectedClusterOscs = empowered ? 4 : 3;
        const eA = makeSlagMineDetonateEvent({ deployableId: 1, x: 110, hitCount: 2, empowered });
        const eB = makeSlagMineDetonateEvent({ deployableId: 2, x: 450, hitCount: 6, empowered });
        const eC = makeSlagMineDetonateEvent({
          deployableId: 3,
          x: Number.NaN,
          hitCount: 8,
          empowered,
        });
        const expectedRefSha = await sha256Json(
          captureEventIsolated(
            [makeSlagMineDetonateEvent({ x: 450, hitCount: 8, empowered })],
            0x542505,
          ).snap,
        );

        const perms = all6Perms(eA, eB, eC);
        for (let p = 0; p < perms.length; p += 1) {
          const res = captureEventIsolated(perms[p]!, 0x542505);
          expect(res.snap.oscs.length, `empowered=${empowered} perm=${p}`).toBe(
            expectedClusterOscs,
          );
          expect(res.throttledCount, `empowered=${empowered} perm=${p}`).toBe(0);
          expect(res.snap.pans.length, `empowered=${empowered} perm=${p} 1 panner`).toBe(1);
          expect(res.snap.pans[0]!, `empowered=${empowered} perm=${p} ranked x=450`).toBeCloseTo(
            computeSpatialPan(450),
            6,
          );
          expect(await sha256Json(res.snap), `empowered=${empowered} perm=${p} SHA-256`).toBe(
            expectedRefSha,
          );
        }

        // Fractional truncation tie: 5.9 and 5.1 both truncate to tier 5 -> first finite x wins tie
        const f1 = makeSlagMineDetonateEvent({ x: 110, hitCount: 5.9, empowered });
        const f2 = makeSlagMineDetonateEvent({ x: 450, hitCount: 5.1, empowered });
        const refTier5Left = await sha256Json(
          captureEventIsolated(
            [makeSlagMineDetonateEvent({ x: 110, hitCount: 5, empowered })],
            0x542506,
          ).snap,
        );
        expect(await sha256Json(captureEventIsolated([f1, f2], 0x542506).snap)).toBe(refTier5Left);

        // Plateau tie: 8 and 14 both clamp to tier 8 -> first finite x wins tie with exact tier-8 acoustics
        const p8 = makeSlagMineDetonateEvent({ x: 110, hitCount: 8, empowered });
        const p14 = makeSlagMineDetonateEvent({ x: 450, hitCount: 14, empowered });
        const refTier8Left = await sha256Json(captureEventIsolated([p8], 0x542507).snap);
        expect(await sha256Json(captureEventIsolated([p8, p14], 0x542507).snap)).toBe(refTier8Left);
        const refTier8Right = await sha256Json(
          captureEventIsolated(
            [makeSlagMineDetonateEvent({ x: 450, hitCount: 8, empowered })],
            0x542507,
          ).snap,
        );
        expect(await sha256Json(captureEventIsolated([p14, p8], 0x542507).snap)).toBe(
          refTier8Right,
        );
      }
    });

    it('falls back cross-bucket when empowered=true has x=NaN to highest-ranked norm finite x across all 6 permutations without leaking norm hitCount, and keeps single x=NaN centered', async () => {
      // Case A: emp(h=2, x=NaN) + normLo(h=2, x=110) + normHi(h=7, x=450)
      // -> ALL 6 perms pan to x=450 (highest-ranked norm x) with empowered=true & smnHits=0 (3 oscs, NO norm h=7 leak!)
      const empNaNLo = makeSlagMineDetonateEvent({
        deployableId: 1,
        x: Number.NaN,
        hitCount: 2,
        empowered: true,
      });
      const normLo = makeSlagMineDetonateEvent({
        deployableId: 2,
        x: 110,
        hitCount: 2,
        empowered: false,
      });
      const normHi = makeSlagMineDetonateEvent({
        deployableId: 3,
        x: 450,
        hitCount: 7,
        empowered: false,
      });
      const expectedFallbackBaseSha = await sha256Json(
        captureIsolated((e) => {
          e.setNextVoicePanFromX(450);
          return e.playSlagMineDetonate(true);
        }, 0x542508).snap,
      );
      for (const [p, perm] of all6Perms(empNaNLo, normLo, normHi).entries()) {
        const res = captureEventIsolated(perm, 0x542508);
        expect(res.snap.oscs.length, `cross-fallback base perm ${p}: 3 oscs`).toBe(3);
        expect(res.snap.pans[0]!, `cross-fallback base perm ${p}: pan 450`).toBeCloseTo(
          computeSpatialPan(450),
          6,
        );
        expect(await sha256Json(res.snap), `cross-fallback base perm ${p} SHA`).toBe(
          expectedFallbackBaseSha,
        );
      }

      // Case B: emp(h=6, x=NaN) + normLo(h=2, x=110) + normHi(h=8, x=450)
      // -> ALL 6 perms pan to x=450 with empowered=true & smnHits=6 (4 oscs at tier 6, NOT tier 8!)
      const empNaNCl6 = makeSlagMineDetonateEvent({
        deployableId: 4,
        x: Number.NaN,
        hitCount: 6,
        empowered: true,
      });
      const normHi8 = makeSlagMineDetonateEvent({
        deployableId: 5,
        x: 450,
        hitCount: 8,
        empowered: false,
      });
      const expectedFallbackTier6Sha = await sha256Json(
        captureEventIsolated(
          [makeSlagMineDetonateEvent({ x: 450, hitCount: 6, empowered: true })],
          0x542509,
        ).snap,
      );
      for (const [p, perm] of all6Perms(empNaNCl6, normLo, normHi8).entries()) {
        const res = captureEventIsolated(perm, 0x542509);
        expect(res.snap.oscs.length, `cross-fallback tier6 perm ${p}: 4 oscs`).toBe(4);
        expect(res.snap.pans[0]!, `cross-fallback tier6 perm ${p}: pan 450`).toBeCloseTo(
          computeSpatialPan(450),
          6,
        );
        expect(await sha256Json(res.snap), `cross-fallback tier6 perm ${p} SHA`).toBe(
          expectedFallbackTier6Sha,
        );
      }

      // Single x=NaN stays centered (0 panners, no throw) with cluster resonance active
      for (const empowered of [false, true] as const) {
        const singleNaN = captureEventIsolated(
          [makeSlagMineDetonateEvent({ x: Number.NaN, hitCount: 8, empowered })],
          0x542510,
        );
        expect(singleNaN.snap.oscs.length).toBe(empowered ? 4 : 3);
        expect(singleNaN.snap.pans.length).toBe(0);
      }
    });

    it('guarantees ZERO stale smnHits leak across muted, headless, pre-unlock, disposed, throttled, voice-cap-rejected (P4 under maxVoices=1), transient oscillator throw, stubbed/throwing spies, resetRun(), and direct early returns', async () => {
      const baseNormSha = await sha256Json(
        captureIsolated((e) => e.playSlagMineDetonate(false), 0x542590).snap,
      );
      const baseEmpSha = await sha256Json(
        captureIsolated((e) => e.playSlagMineDetonate(true), 0x542590).snap,
      );

      // (i) Muted consumeSimEvents batch
      {
        const h = createUnlockedHarness({ seed: 0x542590 });
        h.engine.setMuted(true);
        h.engine.consumeSimEvents([
          makeSlagMineDetonateEvent({ hitCount: 8, empowered: true }),
        ]);
        h.engine.setMuted(false);
        expect(h.engine.playSlagMineDetonate(false)).toBe(true);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        expect(snap.oscs.length, 'muted batch leaks 0 smnHits').toBe(2);
        expect(await sha256Json(snap)).toBe(baseNormSha);
        h.engine.dispose();
      }

      // (ii) Headless engine (no contextFactory)
      {
        const headless = new ProceduralSoundEngine({ seed: 0x542590 });
        headless.consumeSimEvents([
          makeSlagMineDetonateEvent({ hitCount: 8, empowered: false }),
        ]);
        const internal = headless as unknown as { smnHits: number };
        expect(internal.smnHits, 'headless batch leaves 0 smnHits').toBe(0);
        headless.dispose();
      }

      // (iii) Pre-unlock (locked) consumeSimEvents batch
      {
        const ctx = new MockAudioContext(44100);
        const engine = new ProceduralSoundEngine({ contextFactory: () => ctx, seed: 0x542590 });
        engine.consumeSimEvents([
          makeSlagMineDetonateEvent({ hitCount: 8, empowered: true }),
        ]);
        engine.unlock();
        ctx.markGraphInitialized();
        expect(engine.playSlagMineDetonate(true)).toBe(true);
        const snap = sliceVoiceSnapshot(ctx, true, 0, 0, 0);
        expect(snap.oscs.length, 'pre-unlock batch leaks 0 smnHits').toBe(3);
        expect(await sha256Json(snap)).toBe(baseEmpSha);
        engine.dispose();
      }

      // (iv) Disposed engine
      {
        const h = createUnlockedHarness({ seed: 0x542591 });
        const internal = h.engine as unknown as { smnHits: number };
        internal.smnHits = 8;
        h.engine.dispose();
        expect(internal.smnHits, 'dispose clears smnHits').toBe(0);
        h.engine.consumeSimEvents([
          makeSlagMineDetonateEvent({ hitCount: 8, empowered: false }),
        ]);
        expect(internal.smnHits, 'disposed consumeSimEvents leaves 0 smnHits').toBe(0);
      }

      // (v) Throttled consumeSimEvents batch
      {
        const h = createUnlockedHarness({ seed: 0x542592 });
        expect(h.engine.playSlagMineDetonate(false)).toBe(true);
        h.engine.consumeSimEvents([
          makeSlagMineDetonateEvent({ hitCount: 8, empowered: false }),
        ]);
        h.ctx.advanceTime(0.2);
        const oBefore = h.ctx.oscillators.length;
        expect(h.engine.playSlagMineDetonate(false)).toBe(true);
        expect(h.ctx.oscillators.length - oBefore, 'throttled batch leaks 0 smnHits').toBe(2);
        h.engine.dispose();
      }

      // (vi) Voice-cap rejected: P4 playEmergencyBulkhead active under maxVoices=1 -> P3 empowered rejected
      {
        const h = createUnlockedHarness({ maxVoices: 1, seed: 0x542593 });
        expect(h.engine.playEmergencyBulkhead(120)).toBe(true); // P4 holds sole slot
        const playedBefore = h.engine.getTelemetry().playedCount;
        h.engine.consumeSimEvents([
          makeSlagMineDetonateEvent({ hitCount: 8, empowered: true }),
        ]);
        expect(h.engine.getTelemetry().playedCount).toBe(playedBefore);
        h.ctx.triggerAllEnded();
        h.ctx.advanceTime(0.2);
        const oBefore = h.ctx.oscillators.length;
        expect(h.engine.playSlagMineDetonate(true)).toBe(true);
        expect(h.ctx.oscillators.length - oBefore, 'voice-cap rejected leaks 0 smnHits').toBe(3);
        h.engine.dispose();
      }

      // (vii) Transient oscillator throw during cluster renderVoice -> follow-up direct call has 0 leak
      {
        const h = createUnlockedHarness({ seed: 0x542594 });
        h.ctx.failNextOscillator = true;
        h.engine.consumeSimEvents([
          makeSlagMineDetonateEvent({ hitCount: 8, empowered: false }),
        ]);
        const internal = h.engine as unknown as { smnHits: number };
        expect(internal.smnHits, 'transient osc throw clears smnHits').toBe(0);
        const oBefore = h.ctx.oscillators.length;
        expect(h.engine.playSlagMineDetonate(false)).toBe(true);
        expect(h.ctx.oscillators.length - oBefore, 'post-throw direct call leaks 0 smnHits').toBe(
          2,
        );
        h.engine.dispose();
      }

      // (viii) Stubbed spy & throwing spy — consumeSimEvents finally MUST clear smnHits!
      {
        const h = createUnlockedHarness({ seed: 0x542590 });
        const stubSpy = vi.spyOn(h.engine, 'playSlagMineDetonate').mockReturnValue(true);
        h.engine.consumeSimEvents([
          makeSlagMineDetonateEvent({ hitCount: 8, empowered: false }),
        ]);
        expect(stubSpy).toHaveBeenCalledTimes(1);
        expect(stubSpy).toHaveBeenCalledWith(false);
        stubSpy.mockRestore();
        expect(h.engine.playSlagMineDetonate(false)).toBe(true);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        expect(snap.oscs.length, 'stubbed spy leaks 0 smnHits').toBe(2);
        expect(await sha256Json(snap)).toBe(baseNormSha);
        h.engine.dispose();
      }
      {
        const h = createUnlockedHarness({ seed: 0x542590 });
        const throwSpy = vi
          .spyOn(h.engine, 'playSlagMineDetonate')
          .mockImplementation(() => {
            throw new Error('simulated slag mine spy throw');
          });
        expect(() =>
          h.engine.consumeSimEvents([
            makeSlagMineDetonateEvent({ hitCount: 8, empowered: true }),
          ]),
        ).toThrow('simulated slag mine spy throw');
        throwSpy.mockRestore();
        const internal = h.engine as unknown as { smnHits: number };
        expect(internal.smnHits, 'finally clears smnHits on throw').toBe(0);
        expect(h.engine.playSlagMineDetonate(true)).toBe(true);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        expect(snap.oscs.length, 'throwing spy leaks 0 smnHits').toBe(3);
        expect(await sha256Json(snap)).toBe(baseEmpSha);
        h.engine.dispose();
      }

      // (ix) resetRun() clears pre-seeded smnHits cleanly
      {
        const h = createUnlockedHarness({ seed: 0x542590 });
        const internal = h.engine as unknown as { smnHits: number };
        internal.smnHits = 8;
        h.engine.resetRun();
        expect(internal.smnHits).toBe(0);
        expect(h.engine.playSlagMineDetonate(false)).toBe(true);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        expect(snap.oscs.length, 'resetRun clears smnHits').toBe(2);
        expect(await sha256Json(snap)).toBe(baseNormSha);
        h.engine.dispose();
      }

      // (x) Direct call while locked / muted / throttled clears pre-seeded smnHits BEFORE early return
      {
        const lockedCtx = new MockAudioContext(44100);
        const lockedEngine = new ProceduralSoundEngine({
          contextFactory: () => lockedCtx,
          seed: 0x542590,
        });
        const lockedInternal = lockedEngine as unknown as { smnHits: number };
        lockedInternal.smnHits = 8;
        expect(lockedEngine.playSlagMineDetonate(false)).toBe(false);
        expect(lockedInternal.smnHits, 'locked direct call clears smnHits').toBe(0);
        lockedEngine.dispose();

        const h = createUnlockedHarness({ seed: 0x542590 });
        const internal = h.engine as unknown as { smnHits: number };
        h.engine.setMuted(true);
        internal.smnHits = 8;
        expect(h.engine.playSlagMineDetonate(false)).toBe(false);
        expect(internal.smnHits, 'muted direct call clears smnHits').toBe(0);
        h.engine.setMuted(false);
        expect(h.engine.playSlagMineDetonate(false)).toBe(true);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        expect(snap.oscs.length).toBe(2);
        expect(await sha256Json(snap)).toBe(baseNormSha);

        internal.smnHits = 8;
        expect(h.engine.playSlagMineDetonate(false)).toBe(false);
        expect(internal.smnHits, 'throttled direct call clears smnHits').toBe(0);
        h.engine.dispose();
      }
    });
  });

  describe('6. Real stepSim + #57 ballistics-slag-mine-stake E2E (proximity & shot-empowered, 5 vs 2 targets)', () => {
    it('emits 3-osc (normal) & 4-osc (empowered) molten-bell resonance on real stepSim 5-target detonations vs 2-osc & 3-osc baselines on 2-target detonations', () => {
      const runRealSimSlagMine = (
        empowered: boolean,
        targetOffsets: ReadonlyArray<readonly [number, number]>,
      ) => {
        const fullPool = [...ALL_UPGRADE_CARDS, ...BATCH4B1_EXPANSION_CARDS];
        const state = createSimState(54260, {
          turretSpec: {
            ...DEFAULT_TURRET_SPEC,
            spreadRad: 0,
            heatSpreadRad: 0,
            critChance: 0,
            damage: 30,
            fireRate: 10,
            pierce: 2,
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
        state.tide = 2;
        expect(applyUpgradeCard(state, 'ballistics-slag-mine-stake', fullPool)).toBe(true);

        const mineX = 160;
        const mineY = 420;
        state.deployables.push({
          id: 901,
          kind: 'slag_mine_stake',
          x: mineX,
          y: mineY,
          radius: 14,
          permanent: false,
          remainingTicks: 600,
          maxTicks: 600,
          actionCooldownTicks: 0,
          relayCooldownTicks: 0,
          hp: 0,
          maxHp: 0,
          createdAtTick: -10,
          side: 0,
        });

        for (let i = 0; i < targetOffsets.length; i += 1) {
          const [dx, dy] = targetOffsets[i]!;
          state.ashers.push(
            makeTestAsher({
              id: 801 + i,
              x: mineX + dx,
              y: mineY + dy,
              hp: 1000,
              maxHp: 1000,
            }),
          );
        }

        const { ctx, engine } = createUnlockedHarness({ seed: 0x542601 });
        const origPlaySmn = engine.playSlagMineDetonate.bind(engine);
        const captured: { snap: VoiceSnapshot | null; callCount: number } = {
          snap: null,
          callCount: 0,
        };

        vi.spyOn(engine, 'playSlagMineDetonate').mockImplementation((emp?: boolean) => {
          const oStart = ctx.oscillators.length;
          const bStart = ctx.bufferSources.length;
          const pStart = ctx.panners.length;
          const played = origPlaySmn(emp);
          captured.callCount += 1;
          captured.snap = sliceVoiceSnapshot(ctx, played, oStart, bStart, pStart);
          return played;
        });

        let detEv: SlagMineDetonateEvent | undefined;
        for (let step = 0; step < 8; step += 1) {
          ctx.advanceTime(FIXED_DT_MS / 1000);
          const evs = stepSim(state, {
            aimX: mineX,
            aimY: mineY,
            holdFire: empowered,
            throttleTier: 1,
          });
          engine.consumeSimEvents(evs);
          const found = evs.find(
            (e): e is SlagMineDetonateEvent => e.type === 'slag_mine_detonate',
          );
          if (found) {
            detEv = found;
            break;
          }
        }

        engine.dispose();
        return { detEv, captured };
      };

      // A. Proximity (empowered=false): 5 targets within blast radius (one within 42px trigger) -> 3 oscs
      const prox5 = runRealSimSlagMine(false, [
        [10, 0],
        [-28, -10],
        [28, -10],
        [-22, 24],
        [22, 24],
      ]);
      expect(prox5.detEv, 'real stepSim prox5 emits slag_mine_detonate').toBeDefined();
      expect(prox5.detEv!.empowered).toBe(false);
      expect(prox5.detEv!.hitCount).toBe(5);
      expect(prox5.captured.callCount).toBe(1);
      expect(prox5.captured.snap!.played).toBe(true);
      expect(prox5.captured.snap!.oscs.length).toBe(3);
      expect(prox5.captured.snap!.noises.length).toBe(2);
      expect(prox5.captured.snap!.oscs[2]!.type).toBe('triangle');
      expect(prox5.captured.snap!.oscs[2]!.filter?.type).toBe('bandpass');
      expect(
        prox5.captured.snap!.oscs[2]!.startedAt! - prox5.captured.snap!.oscs[0]!.startedAt!,
      ).toBeCloseTo(0.024, 6);
      expect(prox5.captured.snap!.pans[0]!).toBeCloseTo(computeSpatialPan(prox5.detEv!.x), 6);

      // B. Proximity (empowered=false): 2 targets -> 2 oscs baseline
      const prox2 = runRealSimSlagMine(false, [
        [10, 0],
        [-28, -10],
      ]);
      expect(prox2.detEv).toBeDefined();
      expect(prox2.detEv!.empowered).toBe(false);
      expect(prox2.detEv!.hitCount).toBe(2);
      expect(prox2.captured.snap!.oscs.length).toBe(2);
      expect(prox2.captured.snap!.noises.length).toBe(2);

      // C. Shot-empowered (empowered=true): 5 targets outside 42 road-unit proximity trigger, inside 115 road-unit empowered blast -> 4 oscs
      const emp5 = runRealSimSlagMine(true, [
        [-68, -24],
        [68, -24],
        [-62, -46],
        [62, -46],
        [0, -72],
      ]);
      expect(emp5.detEv, 'real stepSim emp5 emits empowered slag_mine_detonate').toBeDefined();
      expect(emp5.detEv!.empowered).toBe(true);
      expect(emp5.detEv!.hitCount).toBe(5);
      expect(emp5.captured.callCount).toBe(1);
      expect(emp5.captured.snap!.played).toBe(true);
      expect(emp5.captured.snap!.oscs.length).toBe(4);
      expect(emp5.captured.snap!.noises.length).toBe(2);
      expect(emp5.captured.snap!.oscs[3]!.type).toBe('triangle');
      expect(emp5.captured.snap!.oscs[3]!.filter?.type).toBe('bandpass');
      expect(
        emp5.captured.snap!.oscs[3]!.startedAt! - emp5.captured.snap!.oscs[0]!.startedAt!,
      ).toBeCloseTo(0.024, 6);
      expect(emp5.captured.snap!.pans[0]!).toBeCloseTo(computeSpatialPan(emp5.detEv!.x), 6);

      // D. Shot-empowered (empowered=true): 2 targets -> 3 oscs baseline
      const emp2 = runRealSimSlagMine(true, [
        [-68, -24],
        [68, -24],
      ]);
      expect(emp2.detEv).toBeDefined();
      expect(emp2.detEv!.empowered).toBe(true);
      expect(emp2.detEv!.hitCount).toBe(2);
      expect(emp2.captured.snap!.oscs.length).toBe(3);
      expect(emp2.captured.snap!.noises.length).toBe(2);
    });
  });

  describe('7. Static signature lock, ScratchPools slot layout, zero-GC pooling, & terminology hygiene on src/audio/soundEngine.ts', () => {
    it('locks exact 1-arg playSlagMineDetonate signature, airtight smnHits clearing, rh[8]/rh[9] coalescing, zero-GC pooling, and zero forbidden terminology', () => {
      const soundSrc = readFileSync(resolve(process.cwd(), 'src/audio/soundEngine.ts'), 'utf8');

      // Exact 1-arg signature preserved (NO 2nd parameter!)
      expect(soundSrc).toContain('\n  playSlagMineDetonate(empowered?: boolean): boolean {');

      // ScratchPools compacted bh=7 preserved, rh expanded to 10
      expect(soundSrc).toContain('bh: new Array<number>(7).fill(0)');
      expect(soundSrc).toContain('rh: new Array<number>(10).fill(0)');

      const smnBody = extractMethodBody(soundSrc, 'playSlagMineDetonate(');
      expect(smnBody).toContain('s.t[4]');
      expect(smnBody).toContain('s.t[3]');
      expect(smnBody).toContain('s.t[2]');
      expect(smnBody).toContain('s.n[2]');
      expect(smnBody).toMatch(/putFilteredTone\(\s*s,\s*isEmpowered\s*\?\s*3\s*:\s*2,/);

      // smnHits must be cleared BEFORE if (!this.canSynthesize()), prepareVoiceSlot, and this.p()
      const clearIdx = smnBody.indexOf('this.smnHits = 0;');
      const canSynthIdx = smnBody.indexOf('if (!this.canSynthesize())');
      const slotIdx = smnBody.indexOf("'card:slag_mine_detonate'");
      const pitchIdx = smnBody.indexOf('this.p()');
      expect(clearIdx).toBeGreaterThan(-1);
      expect(canSynthIdx).toBeGreaterThan(clearIdx);
      expect(slotIdx).toBeGreaterThan(canSynthIdx);
      expect(pitchIdx).toBeGreaterThan(slotIdx);

      expect(smnBody).not.toMatch(/this\.renderVoice\s*\(\s*\[/);
      expect(smnBody).not.toMatch(/this\.renderVoice\s*\([^)]*,\s*\[/);
      expect(smnBody).not.toMatch(/\.push\s*\(\s*\{/);
      expect(smnBody).not.toMatch(/\bfilter\s*:\s*\{/);
      expect(smnBody).not.toContain('`');
      expect(smnBody).not.toMatch(/\bany\b/);
      expect(smnBody).not.toMatch(/\bfor\s*\([^)]*\bof\b/);

      const consumeBody = extractMethodBody(soundSrc, 'consumeSimEvents(');
      expect(consumeBody).toContain('this.smnHits = 0;');
      expect(consumeBody).toContain('for (let k = 0; k < 10; k += 1)');
      expect(consumeBody).toContain('coalesceRankedSlot(sc, event.empowered === true ? 8 : 9,');
      expect(consumeBody).not.toContain('hasSlagMineDetonate');
      expect(consumeBody).not.toContain('slagMineEmpowered');
      expect(consumeBody).not.toContain('slagMineX');
      expect(consumeBody).not.toContain('slagMineEmpoweredX');
      expect(consumeBody).not.toContain('`');
      expect(consumeBody).not.toMatch(/\bany\b/);
      expect(consumeBody).not.toMatch(/\bfor\s*\([^)]*\bof\b/);
      expect(consumeBody).not.toMatch(/new\s+(?:Array|Set|Map|Object)\b/);

      const resetBody = extractMethodBody(soundSrc, 'resetRun(');
      expect(resetBody).toContain('this.smnHits = 0;');

      const disposeBody = extractMethodBody(soundSrc, 'dispose(');
      expect(disposeBody).toContain('this.smnHits = 0;');

      const forbiddenStandaloneOrZombie = /(?:^|[^a-z])waves?(?:[^a-z]|$)|\bzombies?\b|僵尸|丧尸/i;
      const forbiddenCamelWave =
        /\b[wW]aves?(?!Shaper)[A-Z0-9_]|[a-z](?<!Periodic)Waves?(?!Shaper)(?![a-z])/;
      expect(forbiddenStandaloneOrZombie.test(soundSrc)).toBe(false);
      expect(forbiddenCamelWave.test(soundSrc)).toBe(false);
    });
  });
});
