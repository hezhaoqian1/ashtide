import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BUNKER_CRITICAL_ALERT_THROTTLE_MS,
  BUNKER_CRITICAL_HP_THRESHOLD,
  BUNKER_LAST_STAND_HP_THRESHOLD,
  ProceduralSoundEngine,
  type AudioBufferLike,
  type AudioBufferSourceNodeLike,
  type AudioContextLike,
  type AudioContextStateLike,
  type AudioEndedHandler,
  type AudioNodeLike,
  type AudioParamLike,
  type BiquadFilterNodeLike,
  type DynamicsCompressorNodeLike,
  type GainNodeLike,
  type OscillatorNodeLike,
  type StereoPannerNodeLike,
} from '../src/audio/index.ts';
import {
  BUNKER_CRITICAL_ALERT_THROTTLE_MS as ENGINE_THROTTLE_MS,
  BUNKER_CRITICAL_HP_THRESHOLD as ENGINE_CRITICAL_THRESHOLD,
  BUNKER_LAST_STAND_HP_THRESHOLD as ENGINE_LAST_STAND_THRESHOLD,
} from '../src/audio/soundEngine.ts';

interface RecordedParamOp {
  readonly op: 'set' | 'lin' | 'exp' | 'cancel';
  readonly value: number;
  readonly time: number;
}

class AlertAudioParam implements AudioParamLike {
  value: number;
  readonly ops: RecordedParamOp[] = [];
  private readonly violations: string[];
  private readonly label: string;
  private lastVal: number;
  private lastTime: number | null = null;
  private readonly minAllowed?: number;
  private readonly maxAllowed?: number;

  constructor(
    initial: number,
    label: string,
    violations: string[],
    minAllowed?: number,
    maxAllowed?: number,
  ) {
    this.value = initial;
    this.lastVal = initial;
    this.label = label;
    this.violations = violations;
    this.minAllowed = minAllowed;
    this.maxAllowed = maxAllowed;
  }

  private checkBounds(v: number, op: string): void {
    if (!Number.isFinite(v)) {
      this.violations.push(`${this.label}.${op}: non-finite ${v}`);
      return;
    }
    if (this.minAllowed !== undefined && v < this.minAllowed) {
      this.violations.push(`${this.label}.${op}: ${v} < ${this.minAllowed}`);
    }
    if (this.maxAllowed !== undefined && v > this.maxAllowed) {
      this.violations.push(`${this.label}.${op}: ${v} > ${this.maxAllowed}`);
    }
  }

  setValueAtTime(value: number, startTime: number): void {
    this.checkBounds(value, 'setValueAtTime');
    if (!Number.isFinite(startTime) || startTime < 0) {
      this.violations.push(`${this.label}.setValueAtTime: invalid time ${startTime}`);
    }
    this.ops.push({ op: 'set', value, time: startTime });
    this.value = value;
    this.lastVal = value;
    this.lastTime = startTime;
  }

  linearRampToValueAtTime(value: number, endTime: number): void {
    this.checkBounds(value, 'linearRampToValueAtTime');
    if (!Number.isFinite(endTime) || endTime < 0) {
      this.violations.push(`${this.label}.linearRampToValueAtTime: invalid time ${endTime}`);
    }
    if (this.lastTime !== null && endTime < this.lastTime) {
      this.violations.push(
        `${this.label}.linearRampToValueAtTime: decreasing time ${this.lastTime} -> ${endTime}`,
      );
    }
    this.ops.push({ op: 'lin', value, time: endTime });
    this.value = value;
    this.lastVal = value;
    this.lastTime = endTime;
  }

  exponentialRampToValueAtTime(value: number, endTime: number): void {
    this.checkBounds(value, 'exponentialRampToValueAtTime');
    if (!Number.isFinite(value) || value < 0.0001) {
      this.violations.push(`${this.label}.exp: target ${value} < 0.0001`);
    }
    if (!Number.isFinite(this.lastVal) || this.lastVal <= 0) {
      this.violations.push(`${this.label}.exp: start ${this.lastVal} <= 0`);
    }
    if (!Number.isFinite(endTime) || endTime < 0) {
      this.violations.push(`${this.label}.exp: invalid time ${endTime}`);
    }
    if (this.lastTime !== null && endTime <= this.lastTime) {
      this.violations.push(`${this.label}.exp: non-monotonic time ${endTime} <= ${this.lastTime}`);
    }
    this.ops.push({ op: 'exp', value, time: endTime });
    this.value = value;
    this.lastVal = value;
    this.lastTime = endTime;
  }

  cancelScheduledValues(cancelTime: number): void {
    if (!Number.isFinite(cancelTime) || cancelTime < 0) {
      this.violations.push(`${this.label}.cancelScheduledValues: invalid time ${cancelTime}`);
    }
    this.ops.push({ op: 'cancel', value: Number.NaN, time: cancelTime });
    this.lastTime = null;
  }
}

class AlertNode implements AudioNodeLike {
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

class AlertGainNode extends AlertNode implements GainNodeLike {
  readonly gain: AlertAudioParam;

  constructor(label: string, violations: string[]) {
    super();
    this.gain = new AlertAudioParam(1, `${label}.gain`, violations);
  }
}

class AlertFilterNode extends AlertNode implements BiquadFilterNodeLike {
  type: BiquadFilterType = 'lowpass';
  readonly frequency: AlertAudioParam;
  readonly Q: AlertAudioParam;

  constructor(label: string, violations: string[], nyquistHz: number) {
    super();
    this.frequency = new AlertAudioParam(350, `${label}.freq`, violations, 20, nyquistHz);
    this.Q = new AlertAudioParam(1, `${label}.Q`, violations, 0.0001);
  }
}

class AlertCompressorNode extends AlertNode implements DynamicsCompressorNodeLike {
  readonly threshold: AlertAudioParam;
  readonly knee: AlertAudioParam;
  readonly ratio: AlertAudioParam;
  readonly attack: AlertAudioParam;
  readonly release: AlertAudioParam;

  constructor(violations: string[]) {
    super();
    this.threshold = new AlertAudioParam(-24, 'comp.threshold', violations);
    this.knee = new AlertAudioParam(30, 'comp.knee', violations);
    this.ratio = new AlertAudioParam(12, 'comp.ratio', violations);
    this.attack = new AlertAudioParam(0.003, 'comp.attack', violations);
    this.release = new AlertAudioParam(0.25, 'comp.release', violations);
  }
}

class AlertStereoPannerNode extends AlertNode implements StereoPannerNodeLike {
  readonly pan: AlertAudioParam;

  constructor(label: string, violations: string[]) {
    super();
    this.pan = new AlertAudioParam(0, `${label}.pan`, violations, -1, 1);
  }
}

class AlertAudioBuffer implements AudioBufferLike {
  readonly length: number;
  readonly sampleRate: number;
  private readonly channels: Float32Array[];

  constructor(channels: number, length: number, sampleRate: number) {
    this.length = length;
    this.sampleRate = sampleRate;
    this.channels = Array.from({ length: Math.max(1, channels) }, () => new Float32Array(length));
  }

  getChannelData(channel: number): Float32Array {
    return this.channels[channel]!;
  }
}

class AlertOscillatorNode extends AlertNode implements OscillatorNodeLike {
  type: OscillatorType = 'sine';
  readonly frequency: AlertAudioParam;
  onended: AudioEndedHandler | null = null;
  startedAt: number | null = null;
  stoppedAt: number | null = null;

  constructor(label: string, violations: string[], nyquistHz: number) {
    super();
    this.frequency = new AlertAudioParam(440, `${label}.freq`, violations, 20, nyquistHz);
  }

  start(when = 0): void {
    this.startedAt = when;
  }

  stop(when = 0): void {
    this.stoppedAt = when;
  }

  triggerEnded(): void {
    const cb = this.onended as ((this: unknown, ev?: unknown) => void) | null;
    if (cb !== null) {
      cb.call(this, { target: this });
    }
  }
}

class AlertBufferSourceNode extends AlertNode implements AudioBufferSourceNodeLike {
  buffer: AudioBufferLike | null = null;
  loop = false;
  onended: AudioEndedHandler | null = null;
  startedAt: number | null = null;
  stoppedAt: number | null = null;

  start(when = 0): void {
    this.startedAt = when;
  }

  stop(when = 0): void {
    this.stoppedAt = when;
  }

  triggerEnded(): void {
    const cb = this.onended as ((this: unknown, ev?: unknown) => void) | null;
    if (cb !== null) {
      cb.call(this, { target: this });
    }
  }
}

class AlertMockAudioContext implements AudioContextLike {
  state: AudioContextStateLike = 'running';
  currentTime = 1.0;
  readonly sampleRate: number;
  readonly destination = new AlertNode();

  readonly gains: AlertGainNode[] = [];
  readonly filters: AlertFilterNode[] = [];
  readonly compressors: AlertCompressorNode[] = [];
  readonly buffers: AlertAudioBuffer[] = [];
  readonly oscs: AlertOscillatorNode[] = [];
  readonly bufferSources: AlertBufferSourceNode[] = [];
  readonly panners: AlertStereoPannerNode[] = [];
  readonly allSources: Array<AlertOscillatorNode | AlertBufferSourceNode> = [];
  readonly voiceNodes: AlertNode[] = [];
  readonly violations: string[] = [];

  throwOnOscAt = -1;
  private oscFaultCounter = 0;
  private graphReady = false;

  constructor(sampleRate = 48000) {
    this.sampleRate = sampleRate;
  }

  private get nyquistHz(): number {
    return this.sampleRate * 0.5;
  }

  async resume(): Promise<void> {
    if (this.state !== 'closed') {
      this.state = 'running';
    }
  }

  async close(): Promise<void> {
    this.state = 'closed';
  }

  createOscillator(): OscillatorNodeLike {
    const idx = this.oscFaultCounter;
    this.oscFaultCounter += 1;
    if (this.throwOnOscAt >= 0 && idx === this.throwOnOscAt) {
      throw new Error(`createOscillator failed @${idx}`);
    }
    const node = new AlertOscillatorNode(`osc#${this.oscs.length}`, this.violations, this.nyquistHz);
    this.oscs.push(node);
    this.allSources.push(node);
    this.voiceNodes.push(node);
    return node;
  }

  createGain(): GainNodeLike {
    const node = new AlertGainNode(`gain#${this.gains.length}`, this.violations);
    this.gains.push(node);
    if (this.graphReady) {
      this.voiceNodes.push(node);
    }
    return node;
  }

  createBiquadFilter(): BiquadFilterNodeLike {
    const node = new AlertFilterNode(`flt#${this.filters.length}`, this.violations, this.nyquistHz);
    this.filters.push(node);
    this.voiceNodes.push(node);
    return node;
  }

  createBuffer(channels: number, length: number, sampleRate: number): AudioBufferLike {
    const buf = new AlertAudioBuffer(channels, length, sampleRate);
    this.buffers.push(buf);
    if (this.buffers.length === 2) {
      this.graphReady = true;
    }
    return buf;
  }

  createBufferSource(): AudioBufferSourceNodeLike {
    const node = new AlertBufferSourceNode();
    this.bufferSources.push(node);
    this.allSources.push(node);
    this.voiceNodes.push(node);
    return node;
  }

  createDynamicsCompressor(): DynamicsCompressorNodeLike {
    const node = new AlertCompressorNode(this.violations);
    this.compressors.push(node);
    return node;
  }

  createStereoPanner(): StereoPannerNodeLike {
    const node = new AlertStereoPannerNode(`pan#${this.panners.length}`, this.violations);
    this.panners.push(node);
    this.voiceNodes.push(node);
    return node;
  }

  advanceTime(dtSec: number): void {
    this.currentTime += dtSec;
    for (let i = 0; i < this.allSources.length; i += 1) {
      const src = this.allSources[i]!;
      if (src.onended !== null && src.stoppedAt !== null && src.stoppedAt <= this.currentTime) {
        src.triggerEnded();
      }
    }
  }
}

interface InternalVoiceHandleView {
  tag: string;
  priority: number;
  generation: number;
  epoch: number;
  inUse: boolean;
  released: boolean;
  fadingOut: boolean;
  scheduledCount: number;
  remainingSources: number;
  readonly nodes: AudioNodeLike[];
  readonly gainNodes: GainNodeLike[];
  readonly scheduledSources: ReadonlyArray<{
    readonly source: AudioNodeLike | null;
    readonly bufferSource: AudioNodeLike | null;
    readonly ended: boolean;
    readonly onEndedByEpoch: readonly unknown[];
  }>;
}

interface InternalEnginePoolView {
  readonly activeVoiceHandles: InternalVoiceHandleView[];
  readonly fadingVoiceHandles: InternalVoiceHandleView[];
  readonly voiceRecordPool: InternalVoiceHandleView[];
  readonly freeVoiceCount: number;
}

function createHarness(options?: {
  readonly sampleRate?: number;
  readonly maxVoices?: number;
  readonly unlock?: boolean;
}) {
  const ctx = new AlertMockAudioContext(options?.sampleRate ?? 48000);
  const engine = new ProceduralSoundEngine({
    contextFactory: () => ctx,
    maxVoices: options?.maxVoices,
    seed: 0x57a001,
  });
  if (options?.unlock !== false) {
    engine.unlock();
  }
  const internal = engine as unknown as InternalEnginePoolView;
  return { ctx, engine, internal };
}

function getGainPeak(gainNode: AlertGainNode): number {
  const peakOp = gainNode.gain.ops.find((op) => op.op === 'lin' && op.value > 0);
  expect(peakOp).toBeDefined();
  return peakOp!.value;
}

function assertValidADREnvelope(
  gainNode: AlertGainNode,
  expectedStart: number,
  expectedAttack: number,
  expectedDuration: number,
  expectedPeak: number,
  label: string,
): void {
  const ops = gainNode.gain.ops;
  expect(ops.length, `${label}: 4 ADR ops`).toBe(4);
  expect(ops[0]!.op, `${label}: starts with setValueAtTime`).toBe('set');
  expect(ops[0]!.value, `${label}: starts at 0`).toBe(0);
  expect(ops[0]!.time, `${label}: startTime`).toBeCloseTo(expectedStart, 6);

  expect(ops[1]!.op, `${label}: linear attack`).toBe('lin');
  expect(ops[1]!.value, `${label}: peak gain`).toBeCloseTo(expectedPeak, 6);
  expect(ops[1]!.value, `${label}: peak gain <= 0.16`).toBeLessThanOrEqual(0.16);
  expect(ops[1]!.time, `${label}: attack end`).toBeCloseTo(expectedStart + expectedAttack, 6);

  expect(ops[2]!.op, `${label}: exp decay`).toBe('exp');
  expect(ops[2]!.value, `${label}: exp target >= 0.0001`).toBeGreaterThanOrEqual(0.0001);
  expect(ops[2]!.time, `${label}: exp end`).toBeCloseTo(expectedStart + expectedDuration - 0.005, 6);
  expect(ops[2]!.time, `${label}: strictly monotonic exp time`).toBeGreaterThan(ops[1]!.time);

  expect(ops[3]!.op, `${label}: 5ms linear tail to 0`).toBe('lin');
  expect(ops[3]!.value, `${label}: final tail reaches 0`).toBe(0);
  expect(ops[3]!.time, `${label}: end time`).toBeCloseTo(expectedStart + expectedDuration, 6);
  expect(ops[3]!.time - ops[2]!.time, `${label}: 5ms linear tail`).toBeCloseTo(0.005, 6);
}

function assertFreqSweep(
  param: AlertAudioParam,
  expectedStartHz: number,
  expectedEndHz: number,
  expectedStartTime: number,
  expectedDuration: number,
  label: string,
): void {
  expect(param.ops.length, `${label}: set + exp ops`).toBe(2);
  expect(param.ops[0]!.op, `${label}: set`).toBe('set');
  expect(param.ops[0]!.value, `${label}: startHz`).toBeCloseTo(expectedStartHz, 4);
  expect(param.ops[0]!.time, `${label}: startTime`).toBeCloseTo(expectedStartTime, 6);
  expect(param.ops[1]!.op, `${label}: exp`).toBe('exp');
  expect(param.ops[1]!.value, `${label}: endHz`).toBeCloseTo(expectedEndHz, 4);
  expect(param.ops[1]!.time, `${label}: endTime`).toBeCloseTo(expectedStartTime + expectedDuration, 6);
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

describe('M5.7-A Zero-GC Bunker Critical-HP Danger Alert (playBunkerCriticalAlert)', () => {
  it('exports BUNKER_CRITICAL_ALERT_THROTTLE_MS, BUNKER_CRITICAL_HP_THRESHOLD, and BUNKER_LAST_STAND_HP_THRESHOLD consistently and preserves initializeGraph() contract', () => {
    expect(BUNKER_CRITICAL_ALERT_THROTTLE_MS).toBe(1400);
    expect(ENGINE_THROTTLE_MS).toBe(1400);
    expect(BUNKER_CRITICAL_HP_THRESHOLD).toBe(0.3);
    expect(ENGINE_CRITICAL_THRESHOLD).toBe(0.3);
    expect(BUNKER_LAST_STAND_HP_THRESHOLD).toBe(0.15);
    expect(ENGINE_LAST_STAND_THRESHOLD).toBe(0.15);

    const { ctx, engine } = createHarness();
    expect(ctx.gains.length).toBe(2);
    expect(ctx.compressors.length).toBe(1);
    expect(ctx.buffers.length).toBe(2);
    expect(ctx.panners.length).toBe(0);
    engine.dispose();
  });

  it('synthesizes exact Amber Critical (0.15, 0.30] and Crimson Last-Stand (0, 0.15] recipes with peak gains <= 0.16, 0 noise, 0 panners, and strict ADR ramps across 48kHz, 44.1kHz, and 8kHz low-SR Nyquist safety', () => {
    for (const sampleRate of [48000, 44100, 8000] as const) {
      const { ctx, engine } = createHarness({ sampleRate });
      const voiceBus = ctx.gains[0]!;

      // 1. Amber Critical (0.25 default, plus exact 0.30 upper boundary)
      for (const hp of [undefined, 0.3, 0.1501] as const) {
        ctx.advanceTime(1.5);
        const t0 = ctx.currentTime;
        const osc0 = ctx.oscs.length;
        const gain0 = ctx.gains.length;
        const flt0 = ctx.filters.length;
        const buf0 = ctx.bufferSources.length;
        const pan0 = ctx.panners.length;

        const played =
          hp === undefined
            ? engine.playBunkerCriticalAlert()
            : engine.playBunkerCriticalAlert(hp);
        expect(played, `amber hp=${String(hp)}@${sampleRate}`).toBe(true);

        const oscs = ctx.oscs.slice(osc0);
        const gains = ctx.gains.slice(gain0);
        const filters = ctx.filters.slice(flt0);
        expect(oscs.length).toBe(2);
        expect(gains.length).toBe(2);
        expect(filters.length).toBe(1);
        expect(ctx.bufferSources.length).toBe(buf0);
        expect(ctx.panners.length).toBe(pan0);

        // Tone 0: sine 84 -> 42 Hz, dur=0.15, atk=0.003, gain=0.095, offset=0 (no filter)
        expect(oscs[0]!.type).toBe('sine');
        expect(oscs[0]!.startedAt).toBeCloseTo(t0, 6);
        assertFreqSweep(oscs[0]!.frequency, 84, 42, t0, 0.15, `amber@${sampleRate}.osc0`);
        assertValidADREnvelope(gains[0]!, t0, 0.003, 0.15, 0.095, `amber@${sampleRate}.gain0`);
        expect(oscs[0]!.connections).toEqual([gains[0]]);
        expect(gains[0]!.connections).toEqual([voiceBus]);

        // Tone 1: triangle 330 -> 293.66 Hz, dur=0.13, atk=0.004, gain=0.068, offset=0.012, lowpass 920 -> 520 Hz Q=1.2
        expect(oscs[1]!.type).toBe('triangle');
        expect(oscs[1]!.startedAt).toBeCloseTo(t0 + 0.012, 6);
        assertFreqSweep(oscs[1]!.frequency, 330, 293.66, t0 + 0.012, 0.13, `amber@${sampleRate}.osc1`);
        expect(filters[0]!.type).toBe('lowpass');
        expect(filters[0]!.Q.value).toBeCloseTo(1.2, 5);
        assertFreqSweep(filters[0]!.frequency, 920, 520, t0 + 0.012, 0.13, `amber@${sampleRate}.flt1`);
        assertValidADREnvelope(
          gains[1]!,
          t0 + 0.012,
          0.004,
          0.13,
          0.068,
          `amber@${sampleRate}.gain1`,
        );
        expect(oscs[1]!.connections).toEqual([filters[0]]);
        expect(filters[0]!.connections).toEqual([gains[1]]);
        expect(gains[1]!.connections).toEqual([voiceBus]);

        expect(getGainPeak(gains[0]!)).toBeLessThanOrEqual(0.16);
        expect(getGainPeak(gains[1]!)).toBeLessThanOrEqual(0.16);
      }

      // 2. Crimson Last-Stand (exact 0.15 boundary and 0.05 deep critical)
      for (const hp of [0.15, 0.05, 0.0001] as const) {
        ctx.advanceTime(1.5);
        const t0 = ctx.currentTime;
        const osc0 = ctx.oscs.length;
        const gain0 = ctx.gains.length;
        const flt0 = ctx.filters.length;
        const buf0 = ctx.bufferSources.length;
        const pan0 = ctx.panners.length;

        expect(engine.playBunkerCriticalAlert(hp), `crimson hp=${hp}@${sampleRate}`).toBe(true);

        const oscs = ctx.oscs.slice(osc0);
        const gains = ctx.gains.slice(gain0);
        const filters = ctx.filters.slice(flt0);
        expect(oscs.length).toBe(3);
        expect(gains.length).toBe(3);
        expect(filters.length).toBe(2);
        expect(ctx.bufferSources.length).toBe(buf0);
        expect(ctx.panners.length).toBe(pan0);

        // Tone 0: sine 92 -> 44 Hz, dur=0.13, atk=0.002, gain=0.115, offset=0 (no filter)
        expect(oscs[0]!.type).toBe('sine');
        expect(oscs[0]!.startedAt).toBeCloseTo(t0, 6);
        assertFreqSweep(oscs[0]!.frequency, 92, 44, t0, 0.13, `crimson@${sampleRate}.osc0`);
        assertValidADREnvelope(gains[0]!, t0, 0.002, 0.13, 0.115, `crimson@${sampleRate}.gain0`);
        expect(oscs[0]!.connections).toEqual([gains[0]]);
        expect(gains[0]!.connections).toEqual([voiceBus]);

        // Tone 1: triangle 370 -> 349.23 Hz, dur=0.095, atk=0.003, gain=0.082, offset=0.008, lowpass 1180 -> 640 Hz Q=1.4
        expect(oscs[1]!.type).toBe('triangle');
        expect(oscs[1]!.startedAt).toBeCloseTo(t0 + 0.008, 6);
        assertFreqSweep(
          oscs[1]!.frequency,
          370,
          349.23,
          t0 + 0.008,
          0.095,
          `crimson@${sampleRate}.osc1`,
        );
        expect(filters[0]!.type).toBe('lowpass');
        expect(filters[0]!.Q.value).toBeCloseTo(1.4, 5);
        assertFreqSweep(
          filters[0]!.frequency,
          1180,
          640,
          t0 + 0.008,
          0.095,
          `crimson@${sampleRate}.flt1`,
        );
        assertValidADREnvelope(
          gains[1]!,
          t0 + 0.008,
          0.003,
          0.095,
          0.082,
          `crimson@${sampleRate}.gain1`,
        );
        expect(oscs[1]!.connections).toEqual([filters[0]]);
        expect(filters[0]!.connections).toEqual([gains[1]]);
        expect(gains[1]!.connections).toEqual([voiceBus]);

        // Tone 2: triangle 440 -> 370 Hz, dur=0.11, atk=0.003, gain=0.088, offset=0.125, lowpass 1320 -> 700 Hz Q=1.5
        expect(oscs[2]!.type).toBe('triangle');
        expect(oscs[2]!.startedAt).toBeCloseTo(t0 + 0.125, 6);
        assertFreqSweep(oscs[2]!.frequency, 440, 370, t0 + 0.125, 0.11, `crimson@${sampleRate}.osc2`);
        expect(filters[1]!.type).toBe('lowpass');
        expect(filters[1]!.Q.value).toBeCloseTo(1.5, 5);
        assertFreqSweep(
          filters[1]!.frequency,
          1320,
          700,
          t0 + 0.125,
          0.11,
          `crimson@${sampleRate}.flt2`,
        );
        assertValidADREnvelope(
          gains[2]!,
          t0 + 0.125,
          0.003,
          0.11,
          0.088,
          `crimson@${sampleRate}.gain2`,
        );
        expect(oscs[2]!.connections).toEqual([filters[1]]);
        expect(filters[1]!.connections).toEqual([gains[2]]);
        expect(gains[2]!.connections).toEqual([voiceBus]);

        expect(getGainPeak(gains[0]!)).toBeLessThanOrEqual(0.16);
        expect(getGainPeak(gains[1]!)).toBeLessThanOrEqual(0.16);
        expect(getGainPeak(gains[2]!)).toBeLessThanOrEqual(0.16);
      }

      // Low-SR Nyquist assertion: every scheduled osc/filter frequency strictly < sampleRate / 2
      for (const osc of ctx.oscs) {
        for (const op of osc.frequency.ops) {
          expect(op.value).toBeLessThan(sampleRate * 0.5);
        }
      }
      for (const flt of ctx.filters) {
        for (const op of flt.frequency.ops) {
          expect(op.value).toBeLessThan(sampleRate * 0.5);
        }
      }
      expect(ctx.violations).toEqual([]);
      engine.dispose();
    }
  });

  it('rejects out-of-range and non-finite hpRatio inputs without synthesizing or poisoning the throttle window', () => {
    const { ctx, engine } = createHarness();
    const invalidInputs: readonly unknown[] = [
      0,
      -0,
      -0.1,
      0.3001,
      0.5,
      1,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      null,
      '0.2',
    ];

    const oscBefore = ctx.oscs.length;
    const throttledBefore = engine.getTelemetry().throttledCount;
    for (let i = 0; i < invalidInputs.length; i += 1) {
      const bad = invalidInputs[i];
      expect(engine.playBunkerCriticalAlert(bad as number), `invalid #${i}: ${String(bad)}`).toBe(
        false,
      );
    }
    expect(ctx.oscs.length).toBe(oscBefore);
    expect(engine.getTelemetry().throttledCount).toBe(throttledBefore);

    // Rejected calls must NOT have armed or poisoned the 1400ms cooldown
    expect(engine.playBunkerCriticalAlert(undefined)).toBe(true);
    expect(ctx.oscs.length).toBe(oscBefore + 2);
    expect(ctx.violations).toEqual([]);
    engine.dispose();
  });

  it('guarantees stale-pan immunity across normal, rejected, throttled, muted, masterVolume=0, locked, voice-capped, and disposed paths', () => {
    const { ctx, engine } = createHarness();

    const assertNoPanLeak = (label: string): void => {
      ctx.advanceTime(0.15);
      const panBefore = ctx.panners.length;
      expect(engine.playKill(false), `${label}: subsequent cue plays`).toBe(true);
      expect(ctx.panners.length, `${label}: zero leaked StereoPannerNode`).toBe(panBefore);
    };

    // 1. Normal amber & crimson calls clear any pre-staged spatial pan and allocate 0 panners
    engine.setNextVoicePan(-0.65);
    const panBeforeAmber = ctx.panners.length;
    expect(engine.playBunkerCriticalAlert(0.25)).toBe(true);
    expect(ctx.panners.length).toBe(panBeforeAmber);
    assertNoPanLeak('normal-amber');

    // 2. Same-tier throttled call (Amber -> Amber within 1400ms) still clears pre-staged spatial pan
    engine.setNextVoicePan(0.65);
    expect(engine.playBunkerCriticalAlert(0.22)).toBe(false);
    assertNoPanLeak('throttled');

    // Advance past 1400ms -> crimson call also clears pre-staged pan
    ctx.advanceTime(1.5);
    engine.setNextVoicePan(0.65);
    const panBeforeCrimson = ctx.panners.length;
    expect(engine.playBunkerCriticalAlert(0.1)).toBe(true);
    expect(ctx.panners.length).toBe(panBeforeCrimson);
    assertNoPanLeak('normal-crimson');

    // 3. Invalid hpRatio inputs clear pre-staged pan
    ctx.advanceTime(1.5);
    const badInputs: readonly unknown[] = [
      0,
      -0.1,
      0.3001,
      1,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      null,
    ];
    for (let i = 0; i < badInputs.length; i += 1) {
      engine.setNextVoicePan(-0.65);
      expect(engine.playBunkerCriticalAlert(badInputs[i] as number)).toBe(false);
      assertNoPanLeak(`invalid#${i}`);
    }

    // 4. Muted clears pre-staged pan
    engine.setMuted(true);
    engine.setNextVoicePan(0.65);
    expect(engine.playBunkerCriticalAlert(0.12)).toBe(false);
    engine.setMuted(false);
    assertNoPanLeak('muted');

    // 5. masterVolume = 0 clears pre-staged pan
    engine.setMasterVolume(0);
    engine.setNextVoicePan(-0.65);
    expect(engine.playBunkerCriticalAlert(0.12)).toBe(false);
    engine.setMasterVolume(0.8);
    assertNoPanLeak('masterVolume=0');

    // 6. Voice-capped by P4 voices rejects cleanly & clears pre-staged pan
    {
      const capped = createHarness({ maxVoices: 2 });
      expect(capped.engine.playBossWarningHorn('ironspine_horn')).toBe(true); // P4
      expect(capped.engine.playBossSpawn('ironspine_horn')).toBe(true); // P4
      capped.engine.setNextVoicePan(-0.65);
      expect(capped.engine.playBunkerCriticalAlert(0.12)).toBe(false);
      capped.ctx.advanceTime(2.0);
      const panBeforeAfterCap = capped.ctx.panners.length;
      expect(capped.engine.playKill(false)).toBe(true);
      expect(capped.ctx.panners.length).toBe(panBeforeAfterCap);
      expect(capped.ctx.violations).toEqual([]);
      capped.engine.dispose();
    }

    // 7. Disposed returns false safely & clears pre-staged pan
    engine.setNextVoicePan(-0.65);
    engine.dispose();
    expect(engine.playBunkerCriticalAlert(0.2)).toBe(false);
    expect(engine.playBunkerCriticalAlert(0.1)).toBe(false);
    expect((engine as unknown as { nextVoicePan: number }).nextVoicePan).toBe(0);

    // 8. Locked & headless engines return false safely & clear pan
    const locked = createHarness({ unlock: false });
    locked.engine.setNextVoicePan(0.65);
    expect(locked.engine.playBunkerCriticalAlert(0.2)).toBe(false);
    expect((locked.engine as unknown as { nextVoicePan: number }).nextVoicePan).toBe(0);
    locked.engine.dispose();

    const headless = new ProceduralSoundEngine({ contextFactory: () => null });
    headless.unlock();
    headless.setNextVoicePan(-0.65);
    expect(headless.playBunkerCriticalAlert(0.2)).toBe(false);
    expect((headless as unknown as { nextVoicePan: number }).nextVoicePan).toBe(0);
    headless.dispose();

    expect(ctx.violations).toEqual([]);
  });

  it('enforces exact 1400ms throttle window, priority-3 starvation resistance, and gentle BGM sidechain ducking', () => {
    const { ctx, engine, internal } = createHarness();

    // Activate BGM graph so priority-3 ducking is observable
    engine.updateMusic({
      phase: 'combat',
      tide: 5,
      armoryOpen: false,
      showcaseOpen: false,
      bossWarningActive: false,
      bossWarningProgress: 0,
      activeBossId: null,
      activeBossForm: 1,
      activeBossHpRatio: 0,
      combatIntensity: 0.65,
      turretOverheated: false,
      climaxOutroAct: 'idle',
      tabHidden: false,
    });
    expect(engine.getMusicTelemetry().duckGain).toBeCloseTo(1, 5);

    // Fire Amber at t = 1.0s
    expect(engine.playBunkerCriticalAlert(0.25)).toBe(true);
    const activeAfterAmber = internal.activeVoiceHandles.filter(
      (h) => h.tag === 'bunker:critical_alert',
    );
    expect(activeAfterAmber.length).toBe(1);
    expect(activeAfterAmber[0]!.priority).toBe(3);

    // Priority 3 gently ducks BGM to ~0.62 during hold plateau (0.015s..0.095s) and recovers to 1.0
    ctx.advanceTime(0.02); // +20ms
    expect(engine.getMusicTelemetry().duckGain).toBeCloseTo(0.62, 3);
    expect(engine.getMusicTelemetry().duckGain).toBeLessThan(1);
    expect(engine.getMusicTelemetry().duckGain).toBeGreaterThan(0.5);

    ctx.advanceTime(0.4); // +420ms -> past 0.355s duck release
    expect(engine.getMusicTelemetry().duckGain).toBeCloseTo(1, 4);

    // Same-tier Amber -> Amber within 1400ms stays throttled (+420ms, +1000ms)
    const throttledBefore = engine.getTelemetry().throttledCount;
    expect(engine.playBunkerCriticalAlert(0.22)).toBe(false); // +420ms
    ctx.advanceTime(0.58); // +1000ms
    expect(engine.playBunkerCriticalAlert(0.2)).toBe(false);
    expect(engine.getTelemetry().throttledCount).toBe(throttledBefore + 2);

    // [R5.10 Audit P1-1] Amber -> Crimson Last-Stand escalation bypasses remaining 1400ms Amber cooldown immediately!
    ctx.advanceTime(0.1); // +1100ms < 1400ms from Amber
    const oscsBeforeEsc = ctx.oscs.length;
    expect(engine.playBunkerCriticalAlert(0.12)).toBe(true);
    expect(ctx.oscs.length - oscsBeforeEsc).toBe(3); // 3-tone Crimson Last-Stand
    ctx.advanceTime(0.02);
    expect(engine.getMusicTelemetry().duckGain).toBeCloseTo(0.62, 3);

    // Subsequent Crimson -> Crimson and Crimson -> Amber stay throttled for full 1400ms from escalation
    const throttledAfterEsc = engine.getTelemetry().throttledCount;
    ctx.advanceTime(0.48); // +500ms from escalation
    expect(engine.playBunkerCriticalAlert(0.08)).toBe(false);
    ctx.advanceTime(0.5); // +1000ms from escalation
    expect(engine.playBunkerCriticalAlert(0.24)).toBe(false);
    ctx.advanceTime(0.399); // +1399ms < 1400ms from escalation
    expect(engine.playBunkerCriticalAlert(0.05)).toBe(false);
    expect(engine.getTelemetry().throttledCount).toBe(throttledAfterEsc + 3);

    // At +1400ms exact boundary from escalation -> succeeds with Crimson & gently ducks BGM again
    ctx.advanceTime(0.001); // +1400ms === BUNKER_CRITICAL_ALERT_THROTTLE_MS
    expect(engine.playBunkerCriticalAlert(0.1)).toBe(true);
    ctx.advanceTime(0.02);
    expect(engine.getMusicTelemetry().duckGain).toBeCloseTo(0.62, 3);

    // [R5.10 Audit P2-4] Priority-3 alert preserves active P4 heavy duck (~0.30) and NEVER preempts activeBossClimaxHandle
    {
      const p4 = createHarness({ maxVoices: 4 });
      p4.engine.updateMusic({
        phase: 'combat',
        tide: 20,
        armoryOpen: false,
        showcaseOpen: false,
        bossWarningActive: false,
        bossWarningProgress: 0,
        activeBossId: 'tidebringer-ashencrown',
        activeBossForm: 3,
        activeBossHpRatio: 0.1,
        combatIntensity: 0.9,
        turretOverheated: false,
        climaxOutroAct: 'idle',
        tabHidden: false,
      });
      expect(p4.engine.playBossWarningHorn('finale_brass_choir')).toBe(true); // P4 heavy duck 0.30
      p4.ctx.advanceTime(0.05);
      expect(p4.engine.getMusicTelemetry().duckGain).toBeCloseTo(0.3, 2);
      expect(p4.engine.playBunkerCriticalAlert(0.12)).toBe(true);
      p4.ctx.advanceTime(0.02);
      // Must remain at P4 heavy duck ~0.30 (NOT reverse-pumped up to 0.62)
      expect(p4.engine.getMusicTelemetry().duckGain).toBeCloseTo(0.3, 2);

      // Under maxVoices = 1 holding activeBossClimaxHandle (P4), P3 critical alert MUST NOT preempt climax death
      const climaxCap = createHarness({ maxVoices: 1 });
      expect(climaxCap.engine.playBossClimaxDeath()).toBe(true);
      expect(climaxCap.engine.playBunkerCriticalAlert(0.1)).toBe(false);
      expect(climaxCap.internal.activeVoiceHandles.length).toBe(1);
      expect(climaxCap.internal.activeVoiceHandles[0]!.tag).toBe('kill:boss');
      climaxCap.engine.dispose();
      p4.engine.dispose();
    }

    // Priority 3 resists low-priority voice starvation when maxVoices is saturated with P1/P2 voices
    {
      const busy = createHarness({ maxVoices: 2 });
      expect(busy.engine.playFire('heavy_cannon')).toBe(true); // P1
      expect(busy.engine.playKill(false)).toBe(true); // P2
      expect(busy.internal.activeVoiceHandles.length).toBe(2);
      const preemptBefore = busy.engine.getTelemetry().preemptCount ?? 0;

      expect(busy.engine.playBunkerCriticalAlert(0.12)).toBe(true);
      expect(busy.engine.getTelemetry().preemptCount ?? 0).toBe(preemptBefore + 1);
      expect(
        busy.internal.activeVoiceHandles.some(
          (h) => h.tag === 'bunker:critical_alert' && h.priority === 3,
        ),
      ).toBe(true);
      expect(busy.ctx.violations).toEqual([]);
      busy.engine.dispose();
    }

    // [R5.12 Audit P2] resetMusic() (new run) and closed-context initializeGraph() clear lastBunkerAlertTier & bunker throttle
    {
      const r = createHarness();
      r.ctx.currentTime = 10.0;
      expect(r.engine.playBunkerCriticalAlert(0.12)).toBe(true); // Run 1 Tier 2 Crimson
      r.ctx.currentTime = 10.4;
      r.engine.resetMusic(); // startNewRun()
      r.ctx.currentTime = 10.8; // +800ms < 1400ms from Run 1
      expect(r.engine.playBunkerCriticalAlert(0.25)).toBe(true); // Run 2 Amber MUST NOT be throttled by Run 1!

      // Verify Run 1 Amber -> resetMusic() clears stale lastBunkerAlertTier = 1
      expect((r.engine as unknown as { lastBunkerAlertTier: number }).lastBunkerAlertTier).toBe(1);
      r.engine.resetMusic();
      expect((r.engine as unknown as { lastBunkerAlertTier: number }).lastBunkerAlertTier).toBe(0);
      expect(r.ctx.violations).toEqual([]);
      r.engine.dispose();

      // Closed-context unlock() and teardown/rebuild via initializeGraph() both reset lastBunkerAlertTier to 0
      const ctx1 = new AlertMockAudioContext(48000);
      const ctx2 = new AlertMockAudioContext(48000);
      let calls = 0;
      const recEngine = new ProceduralSoundEngine({
        contextFactory: () => {
          calls += 1;
          return calls === 1 ? ctx1 : ctx2;
        },
        seed: 0x57c9,
      });
      recEngine.unlock();
      ctx1.currentTime = 5.0;
      expect(recEngine.playBunkerCriticalAlert(0.25)).toBe(true);
      expect((recEngine as unknown as { lastBunkerAlertTier: number }).lastBunkerAlertTier).toBe(1);
      ctx1.state = 'closed';
      recEngine.unlock();
      expect((recEngine as unknown as { lastBunkerAlertTier: number }).lastBunkerAlertTier).toBe(0);

      // Direct initializeGraph() rebuild path also clears stale lastBunkerAlertTier alongside lastPlayedMs
      (recEngine as unknown as { lastBunkerAlertTier: 0 | 1 | 2 }).lastBunkerAlertTier = 2;
      (recEngine as unknown as { initializeGraph(c: AlertMockAudioContext): void }).initializeGraph(ctx2);
      expect((recEngine as unknown as { lastBunkerAlertTier: number }).lastBunkerAlertTier).toBe(0);
      recEngine.dispose();
    }

    expect(ctx.violations).toEqual([]);
    engine.dispose();
  });

  it('reuses preallocated pooled VoiceRecords across 30 calls with 100% node disconnect, fault rollback, and clean mid-flight dispose', () => {
    const { ctx, engine, internal } = createHarness();
    const poolCapacity = internal.voiceRecordPool.length;
    const poolSet = new Set<InternalVoiceHandleView>(internal.voiceRecordPool);
    const seenSlot0CallbackSets = new Set<unknown>();

    for (let i = 0; i < 30; i += 1) {
      ctx.advanceTime(1.5);
      const srcStart = ctx.allSources.length;
      const hp = i % 2 === 0 ? 0.24 : 0.12;
      expect(engine.playBunkerCriticalAlert(hp), `call #${i} (hp=${hp})`).toBe(true);
      expect(internal.activeVoiceHandles.length).toBe(1);

      const handle = internal.activeVoiceHandles[0]!;
      expect(poolSet.has(handle)).toBe(true);
      seenSlot0CallbackSets.add(handle.scheduledSources[0]!.onEndedByEpoch);

      for (let s = srcStart; s < ctx.allSources.length; s += 1) {
        ctx.allSources[s]!.triggerEnded();
      }
      expect(internal.activeVoiceHandles.length).toBe(0);
      expect(internal.freeVoiceCount).toBe(poolCapacity);
      expect(handle.released).toBe(true);
      expect(handle.inUse).toBe(false);
      expect(handle.nodes.length).toBe(0);
      expect(handle.gainNodes.length).toBe(0);
      expect(handle.scheduledCount).toBe(0);
      for (let s = 0; s < handle.scheduledSources.length; s += 1) {
        expect(handle.scheduledSources[s]!.source).toBeNull();
        expect(handle.scheduledSources[s]!.bufferSource).toBeNull();
      }
    }

    expect(internal.voiceRecordPool.length).toBe(poolCapacity);
    expect(seenSlot0CallbackSets.size).toBeLessThanOrEqual(poolCapacity);
    expect(engine.getTelemetry().playedCount).toBe(30);

    // Fault rollback test: throw on 2nd oscillator -> rolls back 1st osc/gain with 0 activeVoices leak
    ctx.advanceTime(1.5);
    const nodeStart = ctx.voiceNodes.length;
    ctx.throwOnOscAt = ctx.oscs.length + 1;
    expect(engine.playBunkerCriticalAlert(0.1)).toBe(false);
    expect(internal.activeVoiceHandles.length).toBe(0);
    expect(internal.freeVoiceCount).toBe(poolCapacity);
    const faultNodes = ctx.voiceNodes.slice(nodeStart);
    expect(faultNodes.length).toBeGreaterThan(0);
    for (let i = 0; i < faultNodes.length; i += 1) {
      expect(faultNodes[i]!.disconnectCount).toBeGreaterThanOrEqual(1);
    }
    ctx.throwOnOscAt = -1;

    // Mid-flight dispose disconnects active alert nodes and 100% of all created voiceNodes
    ctx.advanceTime(1.5);
    expect(engine.playBunkerCriticalAlert(0.1)).toBe(true);
    expect(internal.activeVoiceHandles.length).toBe(1);
    engine.dispose();
    expect(internal.activeVoiceHandles.length).toBe(0);
    expect(internal.fadingVoiceHandles.length).toBe(0);
    expect(internal.freeVoiceCount).toBe(poolCapacity);
    for (let i = 0; i < ctx.voiceNodes.length; i += 1) {
      expect(
        ctx.voiceNodes[i]!.disconnectCount,
        `voiceNode[${i}] disconnected`,
      ).toBeGreaterThanOrEqual(1);
    }
    expect(ctx.violations).toEqual([]);
  });

  it('enforces static placement ordering (playMixPreviewCue < playBunkerCriticalAlert < playThrottleChange), zero-GC method body, and hard hygiene invariants', () => {
    const soundSrc = readFileSync(resolve(process.cwd(), 'src/audio/soundEngine.ts'), 'utf8');
    const indexSrc = readFileSync(resolve(process.cwd(), 'src/audio/index.ts'), 'utf8');

    const previewIdx = soundSrc.indexOf('\n  playMixPreviewCue(');
    const alertIdx = soundSrc.indexOf('\n  playBunkerCriticalAlert(');
    const throttleIdx = soundSrc.indexOf('\n  playThrottleChange(');

    expect(previewIdx).toBeGreaterThan(-1);
    expect(alertIdx).toBeGreaterThan(previewIdx);
    expect(throttleIdx).toBeGreaterThan(alertIdx);

    // Zero-GC and stale-pan-first method body checks
    const alertBody = extractMethodBody(soundSrc, 'playBunkerCriticalAlert(');
    const openBraceIdx = alertBody.indexOf('{');
    const afterBrace = alertBody.slice(openBraceIdx + 1).trimStart();
    expect(afterBrace.startsWith('this.nextVoicePan = 0;')).toBe(true);

    expect(alertBody).toMatch(
      /this\.prepareVoiceSlot\s*\(\s*'bunker:critical_alert'\s*,\s*effectiveThrottleMs\s*,\s*3\s*,\s*true\s*,?\s*\)/,
    );
    expect(alertBody).toContain('this.renderVoice(this.tonesViews[2], this.noisesViews[0], slot)');
    expect(alertBody).toContain('this.renderVoice(this.tonesViews[3], this.noisesViews[0], slot)');
    expect(alertBody).not.toMatch(/this\.renderVoice\s*\(\s*\[/);
    expect(alertBody).not.toMatch(/this\.renderVoice\s*\([^)]*,\s*\[/);
    expect(alertBody).not.toMatch(/=>/);
    expect(alertBody).not.toMatch(/\bfunction\b/);
    expect(alertBody).not.toMatch(/new\s+(?:Array|Map|Set|Float32Array)\b/);
    expect(alertBody).not.toContain('`');
    expect(alertBody).not.toMatch(/\bfor\s*\([^)]*\bof\b/);

    // Hard hygiene invariants across src/audio/soundEngine.ts and src/audio/index.ts
    for (const [relPath, src] of [
      ['src/audio/soundEngine.ts', soundSrc],
      ['src/audio/index.ts', indexSrc],
    ] as const) {
      expect(src, `${relPath} zero any`).not.toMatch(/\bany\b/);
      expect(src, `${relPath} zero setTargetAtTime`).not.toContain('setTargetAtTime');
      expect(src, `${relPath} zero directives/random/log`).not.toMatch(
        /@ts-ignore|eslint-disable|console\.log|Math\.random/,
      );
      expect(src, `${relPath} zero forbidden standalone wave/zombie`).not.toMatch(
        /(?:^|[^a-z])waves?(?:[^a-z]|$)|\bzombies?\b|僵尸|丧尸/i,
      );
      expect(src, `${relPath} zero camelCase Wave`).not.toMatch(
        /\b[wW]aves?(?!Shaper)[A-Z0-9_]|[a-z](?<!Periodic)Waves?(?!Shaper)(?![a-z])/,
      );
    }

    expect(soundSrc).not.toMatch(/\bfor\s*\([^)]*\bof\b/);
    expect(soundSrc).not.toContain('`');
  });
});
