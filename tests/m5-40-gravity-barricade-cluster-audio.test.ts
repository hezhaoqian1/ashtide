import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  GRAVITY_BARRICADE_BLAST_THROTTLE_MS,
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
  BATCH4B2_EXPANSION_CARDS,
} from '../src/data/cardsExpansion.ts';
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
  type GravityBarricadeBlastEvent,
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
    seed: options.seed ?? 0x540001,
  });
  engine.unlock();
  ctx.markGraphInitialized();
  return { ctx, engine };
}

function captureIsolated(
  fn: (engine: ProceduralSoundEngine, ctx: MockAudioContext) => boolean,
  seed = 0x540001,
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
  durationSec = 0.34,
): {
  readonly peakAbs: number;
  readonly rms: number;
  readonly hasNonFinite: boolean;
  readonly railResonanceBandPower: number;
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

  // Measure mid-band harmonic rail resonance power in 450..2400 Hz during [62ms..260ms]
  // Use a short 4ms raised-cosine edge taper so the +64ms attack transient is preserved intact.
  const winStart = Math.floor(0.062 * sr);
  const winEnd = Math.min(totalSamples, Math.floor(0.26 * sr));
  const winLen = Math.max(16, winEnd - winStart);
  const taperSamples = Math.max(1, Math.min(Math.floor(0.004 * sr), Math.floor(winLen / 4)));
  let railResonanceBandPower = 0;
  for (let f = 450; f <= 2400; f += 25) {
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
    railResonanceBandPower += (re * re + im * im) / (winLen * winLen);
  }

  return {
    peakAbs,
    rms: Math.sqrt(sumSq / totalSamples),
    hasNonFinite,
    railResonanceBandPower,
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
    name: `M5-40 磁阻路障第 ${tide} 潮`,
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
    y: 480,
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

function makeGravityBarricadeBlastEvent(
  overrides: Partial<GravityBarricadeBlastEvent> = {},
): GravityBarricadeBlastEvent {
  return {
    type: 'gravity_barricade_blast',
    tick: 10,
    deployableId: 1,
    side: -1,
    x: 160,
    y: 480,
    radiusPx: 140,
    damage: 125,
    hitCount: 5,
    ...overrides,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('M5-40 #53 gravity_barricade_blast large-cluster (hitCount >= 5) magnetic-collapse harmonic rail resonance audio', () => {
  describe('1. Bit-exact backward compatibility when hitCount is omitted, non-finite, or < 5 (baseline lock)', () => {
    it('produces 100% SHA-256 bit-identical WebAudio graph & follow-up PRNG state for omitted/0/-0/1/2/3/4/4.9/4.9999/-5/NaN/±Inf/non-numeric hitCount', async () => {
      const baseline = captureIsolated((e) => e.playGravityBarricadeBlast(140), 0x540101);
      expect(baseline.snap.played).toBe(true);
      expect(baseline.snap.oscs.length).toBe(4);
      expect(baseline.snap.noises.length).toBe(2);
      const baselineSha = await sha256Json(baseline.snap);

      // Capture follow-up PRNG state after baseline call
      const baseChain = createUnlockedHarness({ seed: 0x540101 });
      expect(baseChain.engine.playGravityBarricadeBlast(140)).toBe(true);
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
        const res = captureIsolated(
          (e) => e.playGravityBarricadeBlast(140, tc.arg),
          0x540101,
        );
        expect(res.snap.played, tc.label).toBe(true);
        expect(res.snap.oscs.length, `${tc.label} osc count`).toBe(4);
        expect(res.snap.noises.length, `${tc.label} noise count`).toBe(2);
        expect(await sha256Json(res.snap), `${tc.label} SHA-256 parity`).toBe(baselineSha);

        const chain = createUnlockedHarness({ seed: 0x540101 });
        expect(chain.engine.playGravityBarricadeBlast(140, tc.arg), `${tc.label} chain`).toBe(
          true,
        );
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

    it('preserves exact baseline parity across default, min (50), mid (120), and max (240) radiusPx when hitCount <= 4', async () => {
      for (const radiusPx of [undefined, 50, 120, 240] as const) {
        const base = captureIsolated((e) => e.playGravityBarricadeBlast(radiusPx), 0x540102);
        const with4Hits = captureIsolated(
          (e) => e.playGravityBarricadeBlast(radiusPx, 4),
          0x540102,
        );
        expect(with4Hits.snap.oscs.length).toBe(4);
        expect(with4Hits.snap.noises.length).toBe(2);
        expect(await sha256Json(with4Hits.snap)).toBe(await sha256Json(base.snap));
      }
    });
  });

  describe('2. Large-cluster (hitCount >= 5) magnetic-collapse harmonic rail resonance, escalation, plateau, duration invariance, & scratch hygiene', () => {
    it('appends exact +1 staggered (+64ms) bandpass-filtered triangle magnetic-collapse harmonic rail resonance while keeping baseline tones[0..3] & noises[0..1] bit-identical', async () => {
      const radiusPx = 140;
      const radiusNorm = (radiusPx - 50) / 190;
      const gainScale = 0.84 + radiusNorm * 0.18;
      const durScale = 0.9 + radiusNorm * 0.22;

      const base = captureIsolated((e) => e.playGravityBarricadeBlast(radiusPx, 0), 0x540201);
      const cluster = captureIsolated((e) => e.playGravityBarricadeBlast(radiusPx, 5), 0x540201);

      expect(cluster.snap.played).toBe(true);
      expect(cluster.snap.oscs.length).toBe(5);
      expect(cluster.snap.noises.length).toBe(2);

      // Baseline tones (0..3) and noises (0..1) remain 100% SHA-256 bit-identical
      expect(await sha256Json(cluster.snap.oscs.slice(0, 4))).toBe(
        await sha256Json(base.snap.oscs),
      );
      expect(await sha256Json(cluster.snap.noises)).toBe(await sha256Json(base.snap.noises));

      // Extract exact pitch factor from tone 0 (sine 54 * pitch)
      const pitch = base.snap.oscs[0]!.freqOps[0]!.value / 54;
      expect(pitch).toBeGreaterThanOrEqual(0.95);
      expect(pitch).toBeLessThanOrEqual(1.05);

      const resOsc = cluster.snap.oscs[4]!;
      expect(resOsc.type).toBe('triangle');
      expect(resOsc.startedAt).toBeCloseTo(1.0 + 0.064, 6);
      expect(resOsc.startedAt! - base.snap.oscs[0]!.startedAt!).toBeCloseTo(0.064, 6);
      expect(resOsc.freqOps.length).toBe(2);
      // Descending magnetic-collapse harmonic rail resonance: 780 -> 410 Hz * pitch at hitCount=5 (clusterNorm=0)
      expect(resOsc.freqOps[0]!.value).toBeCloseTo(780 * pitch, 6);
      expect(resOsc.freqOps[1]!.value).toBeCloseTo(410 * pitch, 6);
      expect(resOsc.freqOps[1]!.value).toBeLessThan(resOsc.freqOps[0]!.value);

      // Bandpass filter Q = 3.6 sweeping 1460 -> 720 Hz * pitch (strictly << 3600 Hz Nyquist)
      expect(resOsc.filter).not.toBeNull();
      expect(resOsc.filter!.type).toBe('bandpass');
      expect(resOsc.filter!.qOps[0]!.value).toBeCloseTo(3.6, 6);
      expect(resOsc.filter!.freqOps.length).toBe(2);
      expect(resOsc.filter!.freqOps[0]!.value).toBeCloseTo(1460 * pitch, 6);
      expect(resOsc.filter!.freqOps[1]!.value).toBeCloseTo(720 * pitch, 6);
      expect(resOsc.filter!.freqOps[0]!.value).toBeLessThan(3600);
      expect(resOsc.filter!.freqOps[1]!.value).toBeLessThan(3600);

      // Clean ADR envelope with 2ms attack, 5ms tail fade-to-zero, bounded gain
      const gOps = resOsc.gainOps!;
      expect(gOps.length).toBe(4);
      expect(gOps[0]!.op).toBe('set');
      expect(gOps[0]!.value).toBe(0);
      expect(gOps[0]!.time).toBeCloseTo(1.064, 6);
      expect(gOps[1]!.op).toBe('lin');
      expect(gOps[1]!.time - gOps[0]!.time).toBeCloseTo(0.002, 6);
      expect(gOps[1]!.value).toBeCloseTo(0.062 * gainScale, 6);
      expect(gOps[2]!.op).toBe('exp');
      expect(gOps[3]!.op).toBe('lin');
      expect(gOps[3]!.value).toBe(0);
      expect(gOps[3]!.time - gOps[2]!.time).toBeCloseTo(0.005, 5);
      expect(getDurationFromOps(gOps)).toBeCloseTo(0.145 * durScale, 6);

      // Every layer (all 7) strictly <= 0.23 cap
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

    it('escalates strictly across hitCount 5 < 6 < 7 < 8, truncates fractional hits (5.9 === 5), clamps plateau (8 === 9 === 12 === Number.MAX_VALUE), and preserves voice-pool duration invariance across radiusPx [50, 120, 180, 240]', async () => {
      const tiers = [5, 6, 7, 8] as const;
      const radiusPx = 240;
      const radiusNorm = (radiusPx - 50) / 190;
      const gainScale = 0.84 + radiusNorm * 0.18;
      const durScale = 0.9 + radiusNorm * 0.22;

      const snaps = tiers.map(
        (hits) => captureIsolated((e) => e.playGravityBarricadeBlast(radiusPx, hits), 0x540202).snap,
      );
      const pitch = snaps[0]!.oscs[0]!.freqOps[0]!.value / 54;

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
        expect(snap.oscs.length).toBe(5);
        expect(snap.noises.length).toBe(2);

        const osc4 = snap.oscs[4]!;
        const startHz = osc4.freqOps[0]!.value;
        const endHz = osc4.freqOps[1]!.value;
        const fltStartHz = osc4.filter!.freqOps[0]!.value;
        const fltEndHz = osc4.filter!.freqOps[1]!.value;
        const dur = getDurationFromOps(osc4.gainOps);
        const peakGain = getPeakGainFromOps(osc4.gainOps);

        expect(startHz).toBeCloseTo((780 + clusterNorm * 190) * pitch, 6);
        expect(endHz).toBeCloseTo((410 + clusterNorm * 95) * pitch, 6);
        expect(fltStartHz).toBeCloseTo((1460 + clusterNorm * 340) * pitch, 6);
        expect(fltEndHz).toBeCloseTo((720 + clusterNorm * 160) * pitch, 6);
        expect(dur).toBeCloseTo((0.145 + clusterNorm * 0.028) * durScale, 6);
        expect(peakGain).toBeCloseTo((0.062 + clusterNorm * 0.028) * gainScale, 6);
        expect(peakGain).toBeLessThanOrEqual(0.23 + 1e-6);
        expect(fltStartHz).toBeLessThan(3600);
        expect(fltEndHz).toBeLessThan(3600);

        // Voice-pool duration invariance: Tone 4 ends strictly BEFORE baseline Tone 2 (>= +44.3ms) and Tone 1 (>= +45.3ms)
        expect(snap.oscs[2]!.stoppedAt! - osc4.stoppedAt!).toBeGreaterThanOrEqual(0.0443 - 1e-6);
        expect(snap.oscs[1]!.stoppedAt! - osc4.stoppedAt!).toBeGreaterThanOrEqual(0.0453 - 1e-6);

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

      // Voice-pool duration invariance across entire radiusPx range [50, 120, 180, 240] at max tier 8
      for (const rPx of [50, 120, 180, 240] as const) {
        const baseSnap = captureIsolated((e) => e.playGravityBarricadeBlast(rPx), 0x540209).snap;
        const maxSnap = captureIsolated((e) => e.playGravityBarricadeBlast(rPx, 8), 0x540209).snap;
        const tone2Margin = maxSnap.oscs[2]!.stoppedAt! - maxSnap.oscs[4]!.stoppedAt!;
        const tone1Margin = maxSnap.oscs[1]!.stoppedAt! - maxSnap.oscs[4]!.stoppedAt!;
        const noise1Margin = maxSnap.noises[1]!.stoppedAt! - maxSnap.oscs[4]!.stoppedAt!;
        expect(
          tone2Margin,
          `radiusPx=${rPx} Tone 4 ends >= 44.3ms before Tone 2`,
        ).toBeGreaterThanOrEqual(0.0443 - 1e-6);
        expect(
          tone1Margin,
          `radiusPx=${rPx} Tone 4 ends >= 45.3ms before Tone 1`,
        ).toBeGreaterThanOrEqual(0.0453 - 1e-6);
        expect(
          noise1Margin,
          `radiusPx=${rPx} Tone 4 ends >= 36.3ms before Noise 1`,
        ).toBeGreaterThanOrEqual(0.0363 - 1e-6);

        const baseMaxStop = Math.max(
          ...baseSnap.oscs.map((o) => o.stoppedAt!),
          ...baseSnap.noises.map((n) => n.stoppedAt!),
        );
        const clusterMaxStop = Math.max(
          ...maxSnap.oscs.map((o) => o.stoppedAt!),
          ...maxSnap.noises.map((n) => n.stoppedAt!),
        );
        expect(clusterMaxStop, `radiusPx=${rPx} overall voice duration invariant`).toBeCloseTo(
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
        await sha256Json(
          captureIsolated((e) => e.playGravityBarricadeBlast(radiusPx, 5.9), 0x540202).snap,
        ),
      ).toBe(await sha256Json(snaps[0]!));
      expect(
        await sha256Json(
          captureIsolated((e) => e.playGravityBarricadeBlast(radiusPx, 6.7), 0x540202).snap,
        ),
      ).toBe(await sha256Json(snaps[1]!));
      expect(
        await sha256Json(
          captureIsolated((e) => e.playGravityBarricadeBlast(radiusPx, 7.99), 0x540202).snap,
        ),
      ).toBe(await sha256Json(snaps[2]!));

      // Plateau clamp: 8 === 9 === 12 === 999 === 1e308 === Number.MAX_VALUE
      const tierMaxSha = await sha256Json(snaps[3]!);
      for (const highHits of [9, 12, 999, 1e308, Number.MAX_VALUE]) {
        const highSnap = captureIsolated(
          (e) => e.playGravityBarricadeBlast(radiusPx, highHits),
          0x540202,
        ).snap;
        expect(highSnap.oscs.length, `hits=${highHits}`).toBe(5);
        expect(highSnap.noises.length, `hits=${highHits}`).toBe(2);
        expect(await sha256Json(highSnap), `plateau hits=${highHits}`).toBe(tierMaxSha);
      }
    });

    it('consumes ZERO extra PRNG steps vs baseline, overwrites dirty slot 4 cleanly, and leaks ZERO stale slot-4 scratch into subsequent voices', async () => {
      const runSeq = async (firstHits: number) => {
        const h = createUnlockedHarness({ seed: 0x540203 });
        // Pre-dirty slot 4 scratch (sustainSec, filter midHz/midRatio) before playGravityBarricadeBlast
        const internal = h.engine as unknown as {
          s: {
            a: Array<{ sustainSec?: number }>;
            b: Array<{ midHz?: number; midRatio?: number }>;
          };
        };
        internal.s.a[4]!.sustainSec = 0.05;
        internal.s.b[4]!.midHz = 2800;
        internal.s.b[4]!.midRatio = 0.45;

        expect(h.engine.playGravityBarricadeBlast(140, firstHits)).toBe(true);
        const firstSnap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        if (firstHits >= 5) {
          expect(firstSnap.oscs[4]!.gainOps!.length).toBe(4);
          expect(firstSnap.oscs[4]!.filter!.freqOps.length).toBe(2);
          expect(firstSnap.oscs[4]!.filter!.type).toBe('bandpass');
          expect(firstSnap.oscs[4]!.filter!.qOps[0]!.value).toBeCloseTo(3.6, 6);
        }

        h.ctx.advanceTime(0.2);
        const o1 = h.ctx.oscillators.length;
        const b1 = h.ctx.bufferSources.length;
        const p1 = h.ctx.panners.length;
        const pFollowGravity = h.engine.playGravityBarricadeBlast(140);
        const followGravitySnap = sliceVoiceSnapshot(h.ctx, pFollowGravity, o1, b1, p1);

        // Follow up with playBossInterruptStagger('bare_core_backfire') (uses unfiltered putTone(s, 4, ...)) to assert 0 slot-4 filter bleed
        h.ctx.advanceTime(0.2);
        const o2 = h.ctx.oscillators.length;
        const b2 = h.ctx.bufferSources.length;
        const p2 = h.ctx.panners.length;
        const pFollowStagger = h.engine.playBossInterruptStagger('bare_core_backfire');
        const followStaggerSnap = sliceVoiceSnapshot(h.ctx, pFollowStagger, o2, b2, p2);

        h.engine.dispose();
        return {
          followGravitySha: await sha256Json(followGravitySnap),
          followGravityOscCount: followGravitySnap.oscs.length,
          followStaggerSha: await sha256Json(followStaggerSnap),
          followStaggerSlot4HasFilter: followStaggerSnap.oscs[4]!.filter !== null,
        };
      };

      const baseSeq = await runSeq(0);
      expect(baseSeq.followGravityOscCount).toBe(4);
      expect(baseSeq.followStaggerSlot4HasFilter).toBe(false);

      for (const hits of [5, 6, 7, 8, 16]) {
        const clSeq = await runSeq(hits);
        expect(clSeq.followGravityOscCount, `hits=${hits} follow gravity oscs`).toBe(4);
        expect(clSeq.followGravitySha, `hits=${hits} follow gravity SHA-256`).toBe(
          baseSeq.followGravitySha,
        );
        expect(clSeq.followStaggerSlot4HasFilter, `hits=${hits} no slot4 filter bleed`).toBe(false);
        expect(clSeq.followStaggerSha, `hits=${hits} follow stagger PRNG SHA-256`).toBe(
          baseSeq.followStaggerSha,
        );
      }
    });
  });

  describe('3. Offline RBJ-biquad PCM peak (< 0.90), 0 NaN/Inf, mid-band rail-resonance energy lift (2 < 5 < 8), & 8000 Hz Nyquist safety', () => {
    it('renders bounded offline PCM (< 0.90 peak, 0 NaN/Inf) at max radiusPx 240 + hitCount 8 with strictly monotonic mid-band rail-resonance energy lift (2 < 5 < 8)', () => {
      const base = createUnlockedHarness({ seed: 0x540301 });
      expect(base.engine.playGravityBarricadeBlast(240, 2)).toBe(true);
      const basePcm = renderVoiceOffline(base.ctx, 1.0);
      base.engine.dispose();
      expect(basePcm.hasNonFinite).toBe(false);
      expect(basePcm.peakAbs).toBeGreaterThan(0.05);
      expect(basePcm.peakAbs).toBeLessThan(0.9);

      let prevPower = basePcm.railResonanceBandPower;
      for (const hits of [5, 8] as const) {
        const cl = createUnlockedHarness({ seed: 0x540301 });
        expect(cl.engine.playGravityBarricadeBlast(240, hits)).toBe(true);
        const clPcm = renderVoiceOffline(cl.ctx, 1.0);
        cl.engine.dispose();
        expect(clPcm.hasNonFinite, `hits=${hits} 0 NaN`).toBe(false);
        expect(clPcm.peakAbs, `hits=${hits} peak < 0.90`).toBeLessThan(0.9);
        expect(
          clPcm.railResonanceBandPower,
          `hits=${hits} rail-resonance mid-band lift`,
        ).toBeGreaterThan(prevPower);
        prevPower = clPcm.railResonanceBandPower;
      }
    });

    it('stays strictly below 4000 Hz Nyquist at 8000 Hz sampleRate (Tone 4 osc <= 1018.5 Hz, BP <= 1890 Hz << 3600 Hz) with clean offline PCM', () => {
      for (const radiusPx of [50, 120, 240] as const) {
        const h = createUnlockedHarness({ seed: 0x540302, sampleRate: 8000 });
        expect(h.engine.playGravityBarricadeBlast(radiusPx, 8)).toBe(true);
        expect(h.ctx.oscillators.length).toBe(5);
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

        // Resonance Tone 4 osc <= 1018.5 Hz (970 * 1.05) and BP cutoff <= 1890 Hz (1800 * 1.05) << 3600 Hz
        const resOsc = h.ctx.oscillators[4]!;
        for (const op of resOsc.frequency.ops) {
          expect(op.value).toBeLessThanOrEqual(1018.5 + 1e-6);
        }
        const resFlt = getConnectedFilter(resOsc);
        expect(resFlt).not.toBeNull();
        for (const op of resFlt!.frequency.ops) {
          expect(op.value).toBeLessThanOrEqual(1890 + 1e-6);
          expect(op.value).toBeLessThan(3600);
        }

        const pcm = renderVoiceOffline(h.ctx, 1.0);
        expect(pcm.hasNonFinite, `8kHz radiusPx=${radiusPx} 0 NaN`).toBe(false);
        expect(pcm.peakAbs, `8kHz radiusPx=${radiusPx} peak < 0.90`).toBeLessThan(0.9);
        h.engine.dispose();
      }
    });
  });

  describe('4. Throttle-first, fail-closed guards, spatial pan, voice cap, & dispose() zero leaks', () => {
    it('enforces throttle-first (GRAVITY_BARRICADE_BLAST_THROTTLE_MS = 130ms): 0 nodes & 0 PRNG advance while throttled, resumes cleanly at >= 130ms', async () => {
      expect(GRAVITY_BARRICADE_BLAST_THROTTLE_MS).toBe(130);

      const spammed = createUnlockedHarness({ seed: 0x540401 });
      const clean = createUnlockedHarness({ seed: 0x540401 });

      expect(spammed.engine.playGravityBarricadeBlast(140, 6)).toBe(true);
      expect(clean.engine.playGravityBarricadeBlast(140, 6)).toBe(true);

      const nodesAfterFirst = spammed.ctx.allVoiceNodes.length;
      const throttledBefore = spammed.engine.getTelemetry().throttledCount;

      for (const dtSec of [0, 0.04, 0.06]) {
        spammed.ctx.advanceTime(dtSec);
        expect(spammed.engine.playGravityBarricadeBlast(240, 8)).toBe(false);
      }
      expect(spammed.ctx.allVoiceNodes.length).toBe(nodesAfterFirst);
      expect(spammed.engine.getTelemetry().throttledCount).toBe(throttledBefore + 3);

      const resumeTime = 1.0 + GRAVITY_BARRICADE_BLAST_THROTTLE_MS / 1000 + 0.005;
      spammed.ctx.currentTime = resumeTime;
      clean.ctx.currentTime = resumeTime;

      const oS = spammed.ctx.oscillators.length;
      const bS = spammed.ctx.bufferSources.length;
      const pS = spammed.ctx.panners.length;
      const oC = clean.ctx.oscillators.length;
      const bC = clean.ctx.bufferSources.length;
      const pC = clean.ctx.panners.length;

      expect(spammed.engine.playGravityBarricadeBlast(180, 7)).toBe(true);
      expect(clean.engine.playGravityBarricadeBlast(180, 7)).toBe(true);

      const snapS = sliceVoiceSnapshot(spammed.ctx, true, oS, bS, pS);
      const snapC = sliceVoiceSnapshot(clean.ctx, true, oC, bC, pC);
      expect(snapS.oscs.length).toBe(5);
      expect(snapS.noises.length).toBe(2);
      expect(await sha256Json(snapS)).toBe(await sha256Json(snapC));

      spammed.engine.dispose();
      clean.engine.dispose();
    });

    it('fails closed with 0 nodes when locked, muted, masterVolume=0, suspended, or disposed, and dispose() disconnects 100% of nodes idempotently', () => {
      const ctx = new MockAudioContext(44100);
      const engine = new ProceduralSoundEngine({ contextFactory: () => ctx, seed: 0x540402 });

      // 1. Pre-unlock (locked)
      expect(engine.playGravityBarricadeBlast(140, 7)).toBe(false);
      expect(ctx.allVoiceNodes.length).toBe(0);

      // 2. Muted
      engine.unlock();
      ctx.markGraphInitialized();
      engine.setMuted(true);
      expect(engine.playGravityBarricadeBlast(140, 7)).toBe(false);
      expect(ctx.allVoiceNodes.length).toBe(0);

      // 3. masterVolume === 0
      engine.setMuted(false);
      engine.setMasterVolume(0);
      expect(engine.playGravityBarricadeBlast(140, 8)).toBe(false);
      expect(ctx.allVoiceNodes.length).toBe(0);

      // 4. Suspended AudioContext
      engine.setMasterVolume(1);
      ctx.state = 'suspended';
      expect(engine.playGravityBarricadeBlast(140, 6)).toBe(false);
      expect(ctx.allVoiceNodes.length).toBe(0);

      // 5. Running + spatial pan right
      ctx.state = 'running';
      engine.setNextVoicePanFromX(430);
      expect(engine.playGravityBarricadeBlast(160, 6)).toBe(true);
      expect(ctx.oscillators.length).toBe(5);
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
      expect(engine.playGravityBarricadeBlast(160, 8)).toBe(false);
      expect(ctx.allVoiceNodes.length).toBe(afterDispose);
      expect(() => engine.dispose()).not.toThrow();
      expect(engine.playGravityBarricadeBlast(160, 5)).toBe(false);
      expect(ctx.allVoiceNodes.length).toBe(afterDispose);
    });

    it('keeps activeVoices within MAX_VOICES under sustained cluster gravity barricade blast storm and releases cleanly', () => {
      const h = createUnlockedHarness({ seed: 0x540403 });
      for (let i = 0; i < 40; i += 1) {
        h.ctx.advanceTime(0.14);
        expect(h.engine.playGravityBarricadeBlast(50 + (i % 8) * 25, 5 + (i % 4))).toBe(true);
        expect(h.engine.getTelemetry().activeVoices).toBeLessThanOrEqual(MAX_VOICES);
      }
      h.ctx.triggerAllEnded();
      expect(h.engine.getTelemetry().activeVoices).toBe(0);
      h.engine.dispose();
    });
  });

  describe('5. Same-batch consumeSimEvents() effective-tier + R57 3-tier radius-rank coalescing & exhaustive grvHits zero-leak matrix', () => {
    it('routes single cluster (>=5) and small (<=4 or omitted) gravity_barricade_blast events with exact SHA-256 parity vs direct calls', async () => {
      // Cluster event (hitCount=6, left pan x=110)
      {
        const h = createUnlockedHarness({ seed: 0x540501 });
        h.engine.consumeSimEvents([
          makeGravityBarricadeBlastEvent({ x: 110, radiusPx: 160, hitCount: 6 }),
        ]);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        expect(snap.oscs.length).toBe(5);
        expect(snap.noises.length).toBe(2);
        expect(snap.pans.length).toBe(1);
        expect(snap.pans[0]!).toBeCloseTo(computeSpatialPan(110), 6);

        const direct = captureIsolated((e) => {
          e.setNextVoicePanFromX(110);
          return e.playGravityBarricadeBlast(160, 6);
        }, 0x540501);
        expect(await sha256Json(snap)).toBe(await sha256Json(direct.snap));
        h.engine.dispose();
      }

      // Small/below-threshold event (hitCount=4, right pan x=430) -> 4-osc baseline
      {
        const h = createUnlockedHarness({ seed: 0x540501 });
        h.engine.consumeSimEvents([
          makeGravityBarricadeBlastEvent({ x: 430, radiusPx: 160, hitCount: 4 }),
        ]);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        expect(snap.oscs.length).toBe(4);
        expect(snap.noises.length).toBe(2);
        expect(snap.pans.length).toBe(1);
        expect(snap.pans[0]!).toBeCloseTo(computeSpatialPan(430), 6);

        const direct = captureIsolated((e) => {
          e.setNextVoicePanFromX(430);
          return e.playGravityBarricadeBlast(160);
        }, 0x540501);
        expect(await sha256Json(snap)).toBe(await sha256Json(direct.snap));
        h.engine.dispose();
      }

      // Non-numeric / missing hitCount -> 4-osc baseline
      {
        const h = createUnlockedHarness({ seed: 0x540501 });
        h.engine.consumeSimEvents([
          {
            type: 'gravity_barricade_blast',
            tick: 10,
            deployableId: 1,
            side: 1,
            x: 430,
            y: 480,
            radiusPx: 160,
            damage: 125,
            hitCount: undefined as unknown as number,
          },
        ]);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        expect(snap.oscs.length).toBe(4);
        expect(snap.noises.length).toBe(2);
        const direct = captureIsolated((e) => {
          e.setNextVoicePanFromX(430);
          return e.playGravityBarricadeBlast(160);
        }, 0x540501);
        expect(await sha256Json(snap)).toBe(await sha256Json(direct.snap));
        h.engine.dispose();
      }
    });

    it('ranks hitCount >= 5 strictly above < 5 ([4, 5] & [5, 4]) and is order-independent across all 6 permutations of 3 events (0 throttled)', async () => {
      // Cluster (hitCount=5, radiusPx=50) beats sub-threshold (hitCount=4, radiusPx=240) in BOTH orders
      const orders: ReadonlyArray<readonly GravityBarricadeBlastEvent[]> = [
        [
          makeGravityBarricadeBlastEvent({ x: 110, radiusPx: 240, hitCount: 4 }),
          makeGravityBarricadeBlastEvent({ x: 420, radiusPx: 50, hitCount: 5 }),
        ],
        [
          makeGravityBarricadeBlastEvent({ x: 420, radiusPx: 50, hitCount: 5 }),
          makeGravityBarricadeBlastEvent({ x: 110, radiusPx: 240, hitCount: 4 }),
        ],
      ];

      const direct = captureIsolated((e) => {
        e.setNextVoicePanFromX(420);
        return e.playGravityBarricadeBlast(50, 5);
      }, 0x540502);
      const expectedSha = await sha256Json(direct.snap);

      for (let idx = 0; idx < orders.length; idx += 1) {
        const h = createUnlockedHarness({ seed: 0x540502 });
        h.engine.consumeSimEvents(orders[idx]!);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        expect(snap.oscs.length, `order=${idx}`).toBe(5);
        expect(snap.noises.length, `order=${idx}`).toBe(2);
        expect(h.engine.getTelemetry().throttledCount, `order=${idx}`).toBe(0);
        expect(await sha256Json(snap), `order=${idx} SHA-256`).toBe(expectedSha);
        h.engine.dispose();
      }

      // All 6 permutations of 3 distinct events (winner: hitCount=7, radiusPx=90, x=410)
      const a = makeGravityBarricadeBlastEvent({ x: 110, radiusPx: 240, hitCount: 4 });
      const b = makeGravityBarricadeBlastEvent({ x: 260, radiusPx: 200, hitCount: 5 });
      const c = makeGravityBarricadeBlastEvent({ x: 410, radiusPx: 90, hitCount: 7 });
      const perms: ReadonlyArray<readonly GravityBarricadeBlastEvent[]> = [
        [a, b, c],
        [a, c, b],
        [b, a, c],
        [b, c, a],
        [c, a, b],
        [c, b, a],
      ];
      const permDirect = captureIsolated((e) => {
        e.setNextVoicePanFromX(410);
        return e.playGravityBarricadeBlast(90, 7);
      }, 0x540503);
      const permExpectedSha = await sha256Json(permDirect.snap);

      for (let p = 0; p < perms.length; p += 1) {
        const h = createUnlockedHarness({ seed: 0x540503 });
        h.engine.consumeSimEvents(perms[p]!);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        expect(snap.oscs.length, `perm=${p}`).toBe(5);
        expect(snap.noises.length, `perm=${p}`).toBe(2);
        expect(h.engine.getTelemetry().throttledCount, `perm=${p}`).toBe(0);
        expect(await sha256Json(snap), `perm=${p} SHA-256`).toBe(permExpectedSha);
        h.engine.dispose();
      }
    });

    it('ranks by effective acoustic cluster tier (0 for <5, 5..8 capped at 8), truncates fractional hitCount, and enforces R57 3-tier radius rank ([NaN,0], [NaN,-5], [0,10], [50,240], [100,160], [240,360])', async () => {
      // 5.9 vs 5.1 tie at tier 5 -> radiusPx=210 at x=420 beats radiusPx=80 at x=110 in BOTH orders
      for (const batch of [
        [
          makeGravityBarricadeBlastEvent({ x: 110, radiusPx: 80, hitCount: 5.9 }),
          makeGravityBarricadeBlastEvent({ x: 420, radiusPx: 210, hitCount: 5.1 }),
        ],
        [
          makeGravityBarricadeBlastEvent({ x: 420, radiusPx: 210, hitCount: 5.1 }),
          makeGravityBarricadeBlastEvent({ x: 110, radiusPx: 80, hitCount: 5.9 }),
        ],
      ]) {
        const h = createUnlockedHarness({ seed: 0x540504 });
        h.engine.consumeSimEvents(batch);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        expect(snap.oscs.length).toBe(5);
        const direct = captureIsolated((e) => {
          e.setNextVoicePanFromX(420);
          return e.playGravityBarricadeBlast(210, 5);
        }, 0x540504);
        expect(await sha256Json(snap)).toBe(await sha256Json(direct.snap));
        h.engine.dispose();
      }

      // Plateau tie [hitCount 8 vs 12]: [radiusPx=240, hitCount=8] beats [radiusPx=60, hitCount=12] in BOTH orders
      for (const batch of [
        [
          makeGravityBarricadeBlastEvent({ x: 110, radiusPx: 240, hitCount: 8 }),
          makeGravityBarricadeBlastEvent({ x: 420, radiusPx: 60, hitCount: 12 }),
        ],
        [
          makeGravityBarricadeBlastEvent({ x: 420, radiusPx: 60, hitCount: 12 }),
          makeGravityBarricadeBlastEvent({ x: 110, radiusPx: 240, hitCount: 8 }),
        ],
      ]) {
        const h = createUnlockedHarness({ seed: 0x540505 });
        h.engine.consumeSimEvents(batch);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        const direct = captureIsolated((e) => {
          e.setNextVoicePanFromX(110);
          return e.playGravityBarricadeBlast(240, 8);
        }, 0x540505);
        expect(await sha256Json(snap)).toBe(await sha256Json(direct.snap));
        h.engine.dispose();
      }

      // Plateau with NaN radiusPx: [radiusPx=200, hitCount=8] beats [radiusPx=NaN, hitCount=14] in BOTH orders
      for (const batch of [
        [
          makeGravityBarricadeBlastEvent({ x: 110, radiusPx: 200, hitCount: 8 }),
          makeGravityBarricadeBlastEvent({ x: 420, radiusPx: Number.NaN, hitCount: 14 }),
        ],
        [
          makeGravityBarricadeBlastEvent({ x: 420, radiusPx: Number.NaN, hitCount: 14 }),
          makeGravityBarricadeBlastEvent({ x: 110, radiusPx: 200, hitCount: 8 }),
        ],
      ]) {
        const h = createUnlockedHarness({ seed: 0x540506 });
        h.engine.consumeSimEvents(batch);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        const direct = captureIsolated((e) => {
          e.setNextVoicePanFromX(110);
          return e.playGravityBarricadeBlast(200, 8);
        }, 0x540506);
        expect(await sha256Json(snap)).toBe(await sha256Json(direct.snap));
        h.engine.dispose();
      }

      // Sub-threshold < 5 tie-breaks by radiusPx: [radiusPx=220, hitCount=2] beats [radiusPx=60, hitCount=4] in BOTH orders
      for (const batch of [
        [
          makeGravityBarricadeBlastEvent({ x: 110, radiusPx: 220, hitCount: 2 }),
          makeGravityBarricadeBlastEvent({ x: 420, radiusPx: 60, hitCount: 4 }),
        ],
        [
          makeGravityBarricadeBlastEvent({ x: 420, radiusPx: 60, hitCount: 4 }),
          makeGravityBarricadeBlastEvent({ x: 110, radiusPx: 220, hitCount: 2 }),
        ],
      ]) {
        const h = createUnlockedHarness({ seed: 0x540507 });
        h.engine.consumeSimEvents(batch);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        expect(snap.oscs.length).toBe(4);
        const direct = captureIsolated((e) => {
          e.setNextVoicePanFromX(110);
          return e.playGravityBarricadeBlast(220);
        }, 0x540507);
        expect(await sha256Json(snap)).toBe(await sha256Json(direct.snap));
        h.engine.dispose();
      }

      // [Audit R57 3-tier radius rank]
      // Tier -1 (NaN/±Inf) < Tier 0 (0, -5) < Tier 50..240 (10->50, 50, 100, 160, 240, 360->240) in BOTH orders!
      const orderedRankPairs: ReadonlyArray<{
        readonly label: string;
        readonly lowRadius: number;
        readonly highRadius: number;
      }> = [
        { label: '[NaN, 0]', lowRadius: Number.NaN, highRadius: 0 },
        { label: '[+Inf, 0]', lowRadius: Number.POSITIVE_INFINITY, highRadius: 0 },
        { label: '[-Inf, 0]', lowRadius: Number.NEGATIVE_INFINITY, highRadius: 0 },
        { label: '[NaN, -5]', lowRadius: Number.NaN, highRadius: -5 },
        { label: '[+Inf, -5]', lowRadius: Number.POSITIVE_INFINITY, highRadius: -5 },
        { label: '[-Inf, -5]', lowRadius: Number.NEGATIVE_INFINITY, highRadius: -5 },
        { label: '[0, 10]', lowRadius: 0, highRadius: 10 },
        { label: '[-5, 10]', lowRadius: -5, highRadius: 10 },
        { label: '[50, 240]', lowRadius: 50, highRadius: 240 },
        { label: '[100, 160]', lowRadius: 100, highRadius: 160 },
      ];

      for (const pair of orderedRankPairs) {
        for (const hitCount of [0, 4, 6] as const) {
          const direct = captureIsolated((e) => {
            e.setNextVoicePanFromX(420);
            return e.playGravityBarricadeBlast(pair.highRadius, hitCount);
          }, 0x540519);
          const expectedSha = await sha256Json(direct.snap);
          for (const batch of [
            [
              makeGravityBarricadeBlastEvent({ x: 110, radiusPx: pair.lowRadius, hitCount }),
              makeGravityBarricadeBlastEvent({ x: 420, radiusPx: pair.highRadius, hitCount }),
            ],
            [
              makeGravityBarricadeBlastEvent({ x: 420, radiusPx: pair.highRadius, hitCount }),
              makeGravityBarricadeBlastEvent({ x: 110, radiusPx: pair.lowRadius, hitCount }),
            ],
          ]) {
            const h = createUnlockedHarness({ seed: 0x540519 });
            h.engine.consumeSimEvents(batch);
            const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
            expect(
              await sha256Json(snap),
              `R57 gravity_barricade_blast ${pair.label} h=${hitCount} high strictly beats low in both orders`,
            ).toBe(expectedSha);
            h.engine.dispose();
          }
        }
      }

      // Radius upper plateau [240, 360]: both clamp to radiusRank=240 (no bogus promotion of 360 over 240);
      // first event wins tie on equal hitCount and produces exact radiusPx=240 acoustics in both orders
      for (const hitCount of [3, 6] as const) {
        const directFirstLeft = captureIsolated((e) => {
          e.setNextVoicePanFromX(110);
          return e.playGravityBarricadeBlast(240, hitCount);
        }, 0x540520);
        const h1 = createUnlockedHarness({ seed: 0x540520 });
        h1.engine.consumeSimEvents([
          makeGravityBarricadeBlastEvent({ x: 110, radiusPx: 240, hitCount }),
          makeGravityBarricadeBlastEvent({ x: 420, radiusPx: 360, hitCount }),
        ]);
        expect(await sha256Json(sliceVoiceSnapshot(h1.ctx, true, 0, 0, 0))).toBe(
          await sha256Json(directFirstLeft.snap),
        );
        h1.engine.dispose();

        const directFirstRight = captureIsolated((e) => {
          e.setNextVoicePanFromX(420);
          return e.playGravityBarricadeBlast(240, hitCount);
        }, 0x540520);
        const h2 = createUnlockedHarness({ seed: 0x540520 });
        h2.engine.consumeSimEvents([
          makeGravityBarricadeBlastEvent({ x: 420, radiusPx: 360, hitCount }),
          makeGravityBarricadeBlastEvent({ x: 110, radiusPx: 240, hitCount }),
        ]);
        expect(await sha256Json(sliceVoiceSnapshot(h2.ctx, true, 0, 0, 0))).toBe(
          await sha256Json(directFirstRight.snap),
        );
        h2.engine.dispose();
      }

      // Equal hitCount=6: non-finite (-1), non-numeric (-1), and non-positive (0) radiusPx all lose to valid positive radiusPx=50 in BOTH orders
      for (const badRadius of [
        Number.NaN,
        Number.POSITIVE_INFINITY,
        Number.NEGATIVE_INFINITY,
        0,
        -10,
        '180' as unknown as number,
      ] as const) {
        const direct = captureIsolated((e) => {
          e.setNextVoicePanFromX(420);
          return e.playGravityBarricadeBlast(50, 6);
        }, 0x540509);
        const expectedSha = await sha256Json(direct.snap);
        for (const batch of [
          [
            makeGravityBarricadeBlastEvent({ x: 110, radiusPx: badRadius, hitCount: 6 }),
            makeGravityBarricadeBlastEvent({ x: 420, radiusPx: 50, hitCount: 6 }),
          ],
          [
            makeGravityBarricadeBlastEvent({ x: 420, radiusPx: 50, hitCount: 6 }),
            makeGravityBarricadeBlastEvent({ x: 110, radiusPx: badRadius, hitCount: 6 }),
          ],
        ]) {
          const h = createUnlockedHarness({ seed: 0x540509 });
          h.engine.consumeSimEvents(batch);
          const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
          expect(snap.oscs.length).toBe(5);
          expect(await sha256Json(snap), `badRadius=${String(badRadius)}`).toBe(expectedSha);
          h.engine.dispose();
        }
      }
    });

    it('preserves bidirectional finite spatial pan x across NaN/±Inf/valid combinations', async () => {
      // 1. Winning event has x=NaN -> preserves prior non-winner valid x=60
      {
        const h = createUnlockedHarness({ seed: 0x540510 });
        h.engine.consumeSimEvents([
          makeGravityBarricadeBlastEvent({ x: 60, radiusPx: 90, hitCount: 3 }),
          makeGravityBarricadeBlastEvent({ x: Number.NaN, radiusPx: 180, hitCount: 7 }),
        ]);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        expect(snap.oscs.length).toBe(5);
        expect(snap.noises.length).toBe(2);
        expect(snap.pans.length).toBe(1);
        expect(snap.pans[0]!).toBeCloseTo(computeSpatialPan(60), 6);
        const direct = captureIsolated((e) => {
          e.setNextVoicePanFromX(60);
          return e.playGravityBarricadeBlast(180, 7);
        }, 0x540510);
        expect(await sha256Json(snap)).toBe(await sha256Json(direct.snap));
        h.engine.dispose();
      }

      // 2. Prior winner has x=NaN -> subsequent non-winner finite x=420 supplies pan
      {
        const h = createUnlockedHarness({ seed: 0x540511 });
        h.engine.consumeSimEvents([
          makeGravityBarricadeBlastEvent({ x: Number.NaN, radiusPx: 180, hitCount: 7 }),
          makeGravityBarricadeBlastEvent({ x: 420, radiusPx: 90, hitCount: 3 }),
        ]);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        expect(snap.oscs.length).toBe(5);
        expect(snap.noises.length).toBe(2);
        expect(snap.pans.length).toBe(1);
        expect(snap.pans[0]!).toBeCloseTo(computeSpatialPan(420), 6);
        const direct = captureIsolated((e) => {
          e.setNextVoicePanFromX(420);
          return e.playGravityBarricadeBlast(180, 7);
        }, 0x540511);
        expect(await sha256Json(snap)).toBe(await sha256Json(direct.snap));
        h.engine.dispose();
      }

      // 3. First event radiusPx=NaN (x=50), second wins (radiusPx=180, hitCount=7, x=490) -> promotes x=490
      {
        const h = createUnlockedHarness({ seed: 0x540512 });
        h.engine.consumeSimEvents([
          makeGravityBarricadeBlastEvent({ x: 50, radiusPx: Number.NaN, hitCount: 3 }),
          makeGravityBarricadeBlastEvent({ x: 490, radiusPx: 180, hitCount: 7 }),
        ]);
        expect(h.ctx.oscillators.length).toBe(5);
        expect(h.ctx.panners.length).toBe(1);
        expect(h.ctx.panners[0]!.pan.value).toBeCloseTo(0.65, 5);
        h.engine.dispose();
      }

      // 4. Equal tie with x=-Infinity first, finite x=160 second -> adopts finite x=160
      {
        const h = createUnlockedHarness({ seed: 0x540513 });
        h.engine.consumeSimEvents([
          makeGravityBarricadeBlastEvent({ x: Number.NEGATIVE_INFINITY, radiusPx: 150, hitCount: 6 }),
          makeGravityBarricadeBlastEvent({ x: 160, radiusPx: 150, hitCount: 6 }),
        ]);
        expect(h.ctx.oscillators.length).toBe(5);
        expect(h.ctx.panners.length).toBe(1);
        expect(h.ctx.panners[0]!.pan.value).toBeCloseTo(computeSpatialPan(160), 6);
        h.engine.dispose();
      }

      // 5. Single x=NaN centers pan (0 panners, no throw) while preserving 5-osc resonance
      {
        const h = createUnlockedHarness({ seed: 0x540514 });
        expect(() =>
          h.engine.consumeSimEvents([
            makeGravityBarricadeBlastEvent({ x: Number.NaN, radiusPx: 180, hitCount: 7 }),
          ]),
        ).not.toThrow();
        expect(h.ctx.oscillators.length).toBe(5);
        expect(h.ctx.panners.length).toBe(0);
        h.engine.dispose();
      }
    });

    it('preserves 1-arg playGravityBarricadeBlast spy compatibility and guarantees ZERO stale grvHits leak across throttled, muted, locked, stubbed-spy, throwing-spy, voice-cap-full, resetRun(), dispose(), and direct 2-arg override', async () => {
      const expectedBaseline = captureIsolated((e) => e.playGravityBarricadeBlast(140), 0x540590);
      const expectedBaselineSha = await sha256Json(expectedBaseline.snap);

      // (i) Throttled consumeSimEvents batch
      {
        const h = createUnlockedHarness({ seed: 0x540521 });
        expect(h.engine.playGravityBarricadeBlast(140)).toBe(true);
        h.engine.consumeSimEvents([
          makeGravityBarricadeBlastEvent({ radiusPx: 200, hitCount: 8 }),
        ]);
        h.ctx.advanceTime(0.2);
        const oBefore = h.ctx.oscillators.length;
        expect(h.engine.playGravityBarricadeBlast(140)).toBe(true);
        expect(h.ctx.oscillators.length - oBefore, 'throttled batch leaks 0 grvHits').toBe(4);
        h.engine.dispose();
      }

      // (ii) Muted consumeSimEvents batch
      {
        const h = createUnlockedHarness({ seed: 0x540590 });
        h.engine.setMuted(true);
        h.engine.consumeSimEvents([
          makeGravityBarricadeBlastEvent({ radiusPx: 200, hitCount: 8 }),
        ]);
        h.engine.setMuted(false);
        const oBefore = h.ctx.oscillators.length;
        const bBefore = h.ctx.bufferSources.length;
        const pBefore = h.ctx.panners.length;
        expect(h.engine.playGravityBarricadeBlast(140)).toBe(true);
        const snap = sliceVoiceSnapshot(h.ctx, true, oBefore, bBefore, pBefore);
        expect(snap.oscs.length, 'muted batch leaks 0 grvHits').toBe(4);
        expect(await sha256Json(snap)).toBe(expectedBaselineSha);
        h.engine.dispose();
      }

      // (iii) Uninitialized / locked (pre-unlock) consumeSimEvents batch
      {
        const ctx = new MockAudioContext(44100);
        const engine = new ProceduralSoundEngine({ contextFactory: () => ctx, seed: 0x540590 });
        engine.consumeSimEvents([
          makeGravityBarricadeBlastEvent({ radiusPx: 200, hitCount: 8 }),
        ]);
        engine.unlock();
        ctx.markGraphInitialized();
        expect(engine.playGravityBarricadeBlast(140)).toBe(true);
        const snap = sliceVoiceSnapshot(ctx, true, 0, 0, 0);
        expect(snap.oscs.length, 'locked batch leaks 0 grvHits').toBe(4);
        expect(await sha256Json(snap)).toBe(expectedBaselineSha);
        engine.dispose();
      }

      // (iv) Stubbed spy vi.spyOn(engine, 'playGravityBarricadeBlast').mockReturnValue(true) — exact 1-arg call!
      {
        const h = createUnlockedHarness({ seed: 0x540590 });
        const spy = vi.spyOn(h.engine, 'playGravityBarricadeBlast').mockReturnValue(true);
        h.engine.consumeSimEvents([
          makeGravityBarricadeBlastEvent({ radiusPx: 185, hitCount: 8 }),
        ]);
        expect(spy).toHaveBeenCalledTimes(1);
        expect(spy).toHaveBeenCalledWith(185);
        spy.mockRestore();
        expect(h.engine.playGravityBarricadeBlast(140)).toBe(true);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        expect(snap.oscs.length, 'stubbed-spy batch leaks 0 grvHits').toBe(4);
        expect(await sha256Json(snap)).toBe(expectedBaselineSha);
        h.engine.dispose();
      }

      // (v) Throwing spy inside consumeSimEvents — finally block MUST clear grvHits!
      {
        const h = createUnlockedHarness({ seed: 0x540590 });
        const spy = vi.spyOn(h.engine, 'playGravityBarricadeBlast').mockImplementation(() => {
          throw new Error('simulated gravity barricade spy throw');
        });
        expect(() =>
          h.engine.consumeSimEvents([
            makeGravityBarricadeBlastEvent({ radiusPx: 200, hitCount: 8 }),
          ]),
        ).toThrow('simulated gravity barricade spy throw');
        spy.mockRestore();
        const internal = h.engine as unknown as { grvHits: number };
        expect(internal.grvHits, 'finally clears grvHits on throw').toBe(0);
        expect(h.engine.playGravityBarricadeBlast(140)).toBe(true);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        expect(snap.oscs.length, 'throwing-spy batch leaks 0 grvHits').toBe(4);
        expect(await sha256Json(snap)).toBe(expectedBaselineSha);
        h.engine.dispose();
      }

      // (vi) Voice-cap-full rejection (maxVoices=1 occupied by equal-priority P3 playBulwarkSlam)
      {
        const h = createUnlockedHarness({ maxVoices: 1, seed: 0x540525 });
        expect(h.engine.playBulwarkSlam(140)).toBe(true);
        h.engine.consumeSimEvents([
          makeGravityBarricadeBlastEvent({ radiusPx: 200, hitCount: 8 }),
        ]);
        h.ctx.triggerAllEnded();
        h.ctx.advanceTime(0.2);
        const oBefore = h.ctx.oscillators.length;
        expect(h.engine.playGravityBarricadeBlast(140)).toBe(true);
        expect(h.ctx.oscillators.length - oBefore, 'voice-cap-full batch leaks 0 grvHits').toBe(4);
        h.engine.dispose();
      }

      // (vii) resetRun() clears grvHits cleanly
      {
        const h = createUnlockedHarness({ seed: 0x540590 });
        const internal = h.engine as unknown as { grvHits: number };
        internal.grvHits = 8;
        h.engine.resetRun();
        expect(internal.grvHits).toBe(0);
        expect(h.engine.playGravityBarricadeBlast(140)).toBe(true);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        expect(snap.oscs.length, 'resetRun clears grvHits').toBe(4);
        expect(await sha256Json(snap)).toBe(expectedBaselineSha);
        h.engine.dispose();
      }

      // (viii) dispose() clears grvHits cleanly
      {
        const h = createUnlockedHarness({ seed: 0x540526 });
        const internal = h.engine as unknown as { grvHits: number };
        internal.grvHits = 7;
        h.engine.dispose();
        expect(internal.grvHits).toBe(0);
      }

      // (ix) Direct 2-arg playGravityBarricadeBlast(140, overrideArg) overrides pre-seeded grvHits & leaves grvHits === 0
      for (const overrideArg of [0, -0, 4, Number.NaN, '7' as unknown as number] as const) {
        const h = createUnlockedHarness({ seed: 0x540590 });
        const internal = h.engine as unknown as { grvHits: number };
        internal.grvHits = 8;
        expect(h.engine.playGravityBarricadeBlast(140, overrideArg)).toBe(true);
        expect(internal.grvHits, `2-arg override(${String(overrideArg)}) clears grvHits`).toBe(0);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        expect(
          snap.oscs.length,
          `2-arg override(${String(overrideArg)}) suppresses cluster`,
        ).toBe(4);
        expect(await sha256Json(snap)).toBe(expectedBaselineSha);
        h.engine.dispose();
      }

      // Explicit 2-arg tier 5 overrides pre-seeded grvHits = 8
      {
        const tier5Direct = captureIsolated((e) => e.playGravityBarricadeBlast(140, 5), 0x540591);
        const h = createUnlockedHarness({ seed: 0x540591 });
        const internal = h.engine as unknown as { grvHits: number };
        internal.grvHits = 8;
        expect(h.engine.playGravityBarricadeBlast(140, 5)).toBe(true);
        expect(internal.grvHits).toBe(0);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        expect(snap.oscs.length).toBe(5);
        expect(await sha256Json(snap)).toBe(await sha256Json(tier5Direct.snap));
        h.engine.dispose();
      }

      // (x) Direct call while uninitialized / muted / throttled still clears pre-seeded grvHits BEFORE early return
      {
        const lockedCtx = new MockAudioContext(44100);
        const lockedEngine = new ProceduralSoundEngine({
          contextFactory: () => lockedCtx,
          seed: 0x540590,
        });
        const lockedInternal = lockedEngine as unknown as { grvHits: number };
        lockedInternal.grvHits = 8;
        expect(lockedEngine.playGravityBarricadeBlast(140)).toBe(false);
        expect(lockedInternal.grvHits, 'locked direct call clears grvHits').toBe(0);
        lockedEngine.dispose();

        const h = createUnlockedHarness({ seed: 0x540590 });
        const internal = h.engine as unknown as { grvHits: number };
        h.engine.setMuted(true);
        internal.grvHits = 8;
        expect(h.engine.playGravityBarricadeBlast(140)).toBe(false);
        expect(internal.grvHits, 'muted direct call clears grvHits').toBe(0);
        h.engine.setMuted(false);
        expect(h.engine.playGravityBarricadeBlast(140)).toBe(true);
        const snap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 0);
        expect(snap.oscs.length).toBe(4);
        expect(await sha256Json(snap)).toBe(expectedBaselineSha);

        // Throttled direct call also clears pre-seeded grvHits
        internal.grvHits = 8;
        expect(h.engine.playGravityBarricadeBlast(140)).toBe(false);
        expect(internal.grvHits, 'throttled direct call clears grvHits').toBe(0);
        h.engine.dispose();
      }
    });
  });

  describe('6. Real stepSim + #53 tide-gravity-barricade-rig E2E (6 ashers vs 2 ashers inside blast)', () => {
    it('emits 5-osc cluster magnetic-collapse harmonic rail resonance on real stepSim 6-asher gravity_barricade_blast vs 4-osc baseline on 2-asher gravity_barricade_blast', () => {
      const runRealSimBarricade = (offsets: ReadonlyArray<readonly [number, number]>) => {
        const state = createSimState(54060, {
          ...turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker),
          maxHp: 5000,
          enableUpgrades: false,
          tideProvider: makeEmptyTideProvider(),
          includeExpansionCards: true,
        });
        keepCombatOpen(state);
        state.tide = 3;
        const fullPool = [...ALL_UPGRADE_CARDS, ...BATCH4B2_EXPANSION_CARDS];
        expect(applyUpgradeCard(state, 'tide-gravity-barricade-rig', fullPool)).toBe(true);

        const leftBarricade = state.deployables.find(
          (d) => d.kind === 'gravity_barricade' && d.side === -1,
        );
        expect(leftBarricade, 'left gravity barricade deployed').toBeDefined();

        for (let i = 0; i < offsets.length; i += 1) {
          const [dx, dy] = offsets[i]!;
          state.ashers.push(
            makeTestAsher({
              id: 600 + i,
              x: leftBarricade!.x + dx,
              y: leftBarricade!.y + dy,
              hp: 1000,
              maxHp: 1000,
              contactDamage: 100,
            }),
          );
        }

        const { ctx, engine } = createUnlockedHarness({ seed: 0x540601 });
        const origPlayGravity = engine.playGravityBarricadeBlast.bind(engine);
        const captured: { snap: VoiceSnapshot | null; callCount: number } = {
          snap: null,
          callCount: 0,
        };

        vi.spyOn(engine, 'playGravityBarricadeBlast').mockImplementation(
          (radiusPx?: number, hitCount?: number) => {
            const oStart = ctx.oscillators.length;
            const bStart = ctx.bufferSources.length;
            const pStart = ctx.panners.length;
            const played = origPlayGravity(radiusPx, hitCount);
            captured.callCount += 1;
            captured.snap = sliceVoiceSnapshot(ctx, played, oStart, bStart, pStart);
            return played;
          },
        );

        let barricadeEv: GravityBarricadeBlastEvent | undefined;
        for (let step = 0; step < 35; step += 1) {
          ctx.advanceTime(FIXED_DT_MS / 1000);
          const evs = stepSim(state, {
            aimX: TURRET_X,
            aimY: 200,
            holdFire: false,
            throttleTier: 1,
          });
          engine.consumeSimEvents(evs);
          const found = evs.find(
            (e): e is GravityBarricadeBlastEvent => e.type === 'gravity_barricade_blast',
          );
          if (found) {
            barricadeEv = found;
            break;
          }
        }

        engine.dispose();
        return { barricadeEv, captured };
      };

      // A. Large cluster (6 ashers chewing & inside gravity_barricade_blast radius) -> hitCount = 6 -> 5-osc resonance
      const cluster6 = runRealSimBarricade([
        [-18, -14],
        [18, -14],
        [-22, 10],
        [22, 10],
        [0, -24],
        [0, 24],
      ]);
      expect(cluster6.barricadeEv, 'real stepSim 6-asher emits gravity_barricade_blast').toBeDefined();
      expect(cluster6.barricadeEv!.hitCount).toBe(6);
      expect(cluster6.captured.callCount).toBe(1);
      expect(cluster6.captured.snap).not.toBeNull();
      expect(cluster6.captured.snap!.played).toBe(true);
      expect(cluster6.captured.snap!.oscs.length).toBe(5);
      expect(cluster6.captured.snap!.noises.length).toBe(2);
      expect(cluster6.captured.snap!.oscs[4]!.type).toBe('triangle');
      expect(cluster6.captured.snap!.oscs[4]!.filter?.type).toBe('bandpass');
      expect(
        cluster6.captured.snap!.oscs[4]!.startedAt! -
          cluster6.captured.snap!.oscs[0]!.startedAt!,
      ).toBeCloseTo(0.064, 6);
      expect(cluster6.captured.snap!.pans.length).toBe(1);
      expect(cluster6.captured.snap!.pans[0]!).toBeCloseTo(
        computeSpatialPan(cluster6.barricadeEv!.x),
        6,
      );
      expect(cluster6.captured.snap!.pans[0]!).toBeLessThan(0);

      // B. Small pair (2 ashers chewing & inside blast) -> hitCount = 2 -> 4-osc baseline
      const pair2 = runRealSimBarricade([
        [-18, 0],
        [18, 0],
      ]);
      expect(pair2.barricadeEv, 'real stepSim 2-asher emits gravity_barricade_blast').toBeDefined();
      expect(pair2.barricadeEv!.hitCount).toBe(2);
      expect(pair2.captured.callCount).toBe(1);
      expect(pair2.captured.snap).not.toBeNull();
      expect(pair2.captured.snap!.played).toBe(true);
      expect(pair2.captured.snap!.oscs.length).toBe(4);
      expect(pair2.captured.snap!.noises.length).toBe(2);
      expect(pair2.captured.snap!.pans.length).toBe(1);
      expect(pair2.captured.snap!.pans[0]!).toBeCloseTo(
        computeSpatialPan(pair2.barricadeEv!.x),
        6,
      );
      expect(pair2.captured.snap!.pans[0]!).toBeLessThan(0);
    });
  });

  describe('7. Static zero-GC & terminology hygiene on playGravityBarricadeBlast, consumeSimEvents, resetRun, & dispose', () => {
    it('enforces zero-GC scratch pooling, airtight grvHits clearing, zero template literals / any / for..of, and zero forbidden terminology', () => {
      const soundSrc = readFileSync(resolve(process.cwd(), 'src/audio/soundEngine.ts'), 'utf8');

      const gravityBody = extractMethodBody(soundSrc, 'playGravityBarricadeBlast(');
      expect(gravityBody).toContain('this.tonesViews[5]');
      expect(gravityBody).toContain('this.tonesViews[4]');
      expect(gravityBody).toContain('this.noisesViews[2]');
      expect(gravityBody).toMatch(/putFilteredTone\(\s*this\.s,\s*4,/);

      // grvHits must be cleared BEFORE if (!this.canSynthesize()), BEFORE this.prepareVoiceSlot(...), and BEFORE this.nextPitchFactor()
      const clearIdx = gravityBody.indexOf('this.grvHits = 0;');
      const canSynthIdx = gravityBody.indexOf('if (!this.canSynthesize())');
      const slotIdx = gravityBody.indexOf("this.prepareVoiceSlot(\n      'card:gravity_barricade_blast'");
      const slotIdxFallback = gravityBody.indexOf("'card:gravity_barricade_blast'");
      const pitchIdx = gravityBody.indexOf('this.nextPitchFactor()');
      expect(clearIdx).toBeGreaterThan(-1);
      expect(canSynthIdx).toBeGreaterThan(clearIdx);
      expect(slotIdxFallback).toBeGreaterThan(canSynthIdx);
      expect(slotIdx === -1 ? slotIdxFallback : slotIdx).toBeGreaterThan(canSynthIdx);
      expect(pitchIdx).toBeGreaterThan(slotIdxFallback);

      expect(gravityBody).not.toMatch(/this\.renderVoice\s*\(\s*\[/);
      expect(gravityBody).not.toMatch(/this\.renderVoice\s*\([^)]*,\s*\[/);
      expect(gravityBody).not.toMatch(/\.push\s*\(\s*\{/);
      expect(gravityBody).not.toMatch(/\bfilter\s*:\s*\{/);
      expect(gravityBody).not.toContain('`');
      expect(gravityBody).not.toMatch(/\bany\b/);
      expect(gravityBody).not.toMatch(/\bfor\s*\([^)]*\bof\b/);

      const consumeBody = extractMethodBody(soundSrc, 'consumeSimEvents(');
      expect(consumeBody).toContain('this.grvHits = 0;');
      expect(consumeBody).not.toContain('coalesceSlot(sc, 13');
      expect(consumeBody).not.toContain('bh[13]');
      expect(consumeBody).not.toContain('`');
      expect(consumeBody).not.toMatch(/\bany\b/);
      expect(consumeBody).not.toMatch(/\bfor\s*\([^)]*\bof\b/);
      expect(consumeBody).not.toMatch(/new\s+(?:Array|Set|Map|Object)\b/);

      const resetBody = extractMethodBody(soundSrc, 'resetRun(');
      expect(resetBody).toContain('this.grvHits = 0;');

      const disposeBody = extractMethodBody(soundSrc, 'dispose(');
      expect(disposeBody).toContain('this.grvHits = 0;');

      const forbiddenStandaloneOrZombie = /(?:^|[^a-z])waves?(?:[^a-z]|$)|\bzombies?\b|僵尸|丧尸/i;
      const forbiddenCamelWave =
        /\b[wW]aves?(?!Shaper)[A-Z0-9_]|[a-z](?<!Periodic)Waves?(?!Shaper)(?![a-z])/;
      expect(forbiddenStandaloneOrZombie.test(soundSrc)).toBe(false);
      expect(forbiddenCamelWave.test(soundSrc)).toBe(false);
    });
  });
});
