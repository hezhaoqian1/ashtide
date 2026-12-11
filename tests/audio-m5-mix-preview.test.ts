import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  MIX_PREVIEW_THROTTLE_MS,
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
  type MixPreviewCueKind,
  type OscillatorNodeLike,
  type StereoPannerNodeLike,
} from '../src/audio/index.ts';
import { MIX_PREVIEW_THROTTLE_MS as ENGINE_MIX_PREVIEW_THROTTLE_MS } from '../src/audio/soundEngine.ts';

interface RecordedParamOp {
  readonly op: 'set' | 'lin' | 'exp' | 'cancel';
  readonly value: number;
  readonly time: number;
}

class PreviewAudioParam implements AudioParamLike {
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

class PreviewNode implements AudioNodeLike {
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

class PreviewGainNode extends PreviewNode implements GainNodeLike {
  readonly gain: PreviewAudioParam;

  constructor(label: string, violations: string[]) {
    super();
    this.gain = new PreviewAudioParam(1, `${label}.gain`, violations);
  }
}

class PreviewFilterNode extends PreviewNode implements BiquadFilterNodeLike {
  type: BiquadFilterType = 'lowpass';
  readonly frequency: PreviewAudioParam;
  readonly Q: PreviewAudioParam;

  constructor(label: string, violations: string[]) {
    super();
    this.frequency = new PreviewAudioParam(350, `${label}.freq`, violations);
    this.Q = new PreviewAudioParam(1, `${label}.Q`, violations);
  }
}

class PreviewCompressorNode extends PreviewNode implements DynamicsCompressorNodeLike {
  readonly threshold: PreviewAudioParam;
  readonly knee: PreviewAudioParam;
  readonly ratio: PreviewAudioParam;
  readonly attack: PreviewAudioParam;
  readonly release: PreviewAudioParam;

  constructor(violations: string[]) {
    super();
    this.threshold = new PreviewAudioParam(-24, 'comp.threshold', violations);
    this.knee = new PreviewAudioParam(30, 'comp.knee', violations);
    this.ratio = new PreviewAudioParam(12, 'comp.ratio', violations);
    this.attack = new PreviewAudioParam(0.003, 'comp.attack', violations);
    this.release = new PreviewAudioParam(0.25, 'comp.release', violations);
  }
}

class PreviewStereoPannerNode extends PreviewNode implements StereoPannerNodeLike {
  readonly pan: PreviewAudioParam;

  constructor(label: string, violations: string[]) {
    super();
    this.pan = new PreviewAudioParam(0, `${label}.pan`, violations, -1, 1);
  }
}

class PreviewAudioBuffer implements AudioBufferLike {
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

class PreviewOscillatorNode extends PreviewNode implements OscillatorNodeLike {
  type: OscillatorType = 'sine';
  readonly frequency: PreviewAudioParam;
  onended: AudioEndedHandler | null = null;
  startedAt: number | null = null;
  stoppedAt: number | null = null;

  constructor(label: string, violations: string[]) {
    super();
    this.frequency = new PreviewAudioParam(440, `${label}.freq`, violations);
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

class PreviewBufferSourceNode extends PreviewNode implements AudioBufferSourceNodeLike {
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

class PreviewMockAudioContext implements AudioContextLike {
  state: AudioContextStateLike = 'running';
  currentTime = 1.0;
  readonly sampleRate: number;
  readonly destination = new PreviewNode();

  readonly gains: PreviewGainNode[] = [];
  readonly filters: PreviewFilterNode[] = [];
  readonly compressors: PreviewCompressorNode[] = [];
  readonly buffers: PreviewAudioBuffer[] = [];
  readonly oscs: PreviewOscillatorNode[] = [];
  readonly bufferSources: PreviewBufferSourceNode[] = [];
  readonly panners: PreviewStereoPannerNode[] = [];
  readonly allSources: Array<PreviewOscillatorNode | PreviewBufferSourceNode> = [];
  readonly voiceNodes: PreviewNode[] = [];
  readonly violations: string[] = [];

  throwOnOscAt = -1;
  private oscFaultCounter = 0;
  private graphReady = false;

  constructor(sampleRate = 48000) {
    this.sampleRate = sampleRate;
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
    const node = new PreviewOscillatorNode(`osc#${this.oscs.length}`, this.violations);
    this.oscs.push(node);
    this.allSources.push(node);
    this.voiceNodes.push(node);
    return node;
  }

  createGain(): GainNodeLike {
    const node = new PreviewGainNode(`gain#${this.gains.length}`, this.violations);
    this.gains.push(node);
    if (this.graphReady) {
      this.voiceNodes.push(node);
    }
    return node;
  }

  createBiquadFilter(): BiquadFilterNodeLike {
    const node = new PreviewFilterNode(`flt#${this.filters.length}`, this.violations);
    this.filters.push(node);
    this.voiceNodes.push(node);
    return node;
  }

  createBuffer(channels: number, length: number, sampleRate: number): AudioBufferLike {
    const buf = new PreviewAudioBuffer(channels, length, sampleRate);
    this.buffers.push(buf);
    if (this.buffers.length === 2) {
      this.graphReady = true;
    }
    return buf;
  }

  createBufferSource(): AudioBufferSourceNodeLike {
    const node = new PreviewBufferSourceNode();
    this.bufferSources.push(node);
    this.allSources.push(node);
    this.voiceNodes.push(node);
    return node;
  }

  createDynamicsCompressor(): DynamicsCompressorNodeLike {
    const node = new PreviewCompressorNode(this.violations);
    this.compressors.push(node);
    return node;
  }

  createStereoPanner(): StereoPannerNodeLike {
    const node = new PreviewStereoPannerNode(`pan#${this.panners.length}`, this.violations);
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
  readonly omitStereoPanner?: boolean;
  readonly maxVoices?: number;
  readonly unlock?: boolean;
}) {
  const ctx = new PreviewMockAudioContext(options?.sampleRate ?? 48000);
  if (options?.omitStereoPanner) {
    (ctx as unknown as { createStereoPanner: undefined }).createStereoPanner = undefined;
  }
  const engine = new ProceduralSoundEngine({
    contextFactory: () => ctx,
    maxVoices: options?.maxVoices,
    seed: 0x54a001,
  });
  if (options?.unlock !== false) {
    engine.unlock();
  }
  const internal = engine as unknown as InternalEnginePoolView;
  return { ctx, engine, internal };
}

function getGainPeak(gainNode: PreviewGainNode): number {
  const peakOp = gainNode.gain.ops.find((op) => op.op === 'lin' && op.value > 0);
  expect(peakOp).toBeDefined();
  return peakOp!.value;
}

function assertValidADREnvelope(gainNode: PreviewGainNode, label: string): void {
  const ops = gainNode.gain.ops;
  expect(ops.length, `${label}: at least 4 ADR ops`).toBeGreaterThanOrEqual(4);
  expect(ops[0]!.op, `${label}: starts with setValueAtTime(0)`).toBe('set');
  expect(ops[0]!.value, `${label}: starts at 0`).toBe(0);

  const attackOp = ops[1]!;
  expect(attackOp.op, `${label}: linear attack ramp`).toBe('lin');
  expect(attackOp.value, `${label}: attack peak > 0.0001`).toBeGreaterThanOrEqual(0.0001);
  expect(attackOp.time, `${label}: attackEnd > start`).toBeGreaterThan(ops[0]!.time);

  const expIdx = ops.findIndex((op) => op.op === 'exp');
  expect(expIdx, `${label}: exponential decay present`).toBeGreaterThanOrEqual(2);
  const expOp = ops[expIdx]!;
  expect(expOp.value, `${label}: exp target >= 0.0001`).toBeGreaterThanOrEqual(0.0001);
  expect(expOp.time, `${label}: expEnd strictly monotonic`).toBeGreaterThan(ops[expIdx - 1]!.time);

  const tailOp = ops[expIdx + 1]!;
  expect(tailOp, `${label}: linear tail to 0 present`).toBeDefined();
  expect(tailOp.op, `${label}: final tail is linearRamp`).toBe('lin');
  expect(tailOp.value, `${label}: final tail reaches 0`).toBe(0);
  expect(tailOp.time - expOp.time, `${label}: 5ms linear tail to 0`).toBeCloseTo(0.005, 5);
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

describe('M5.4-A Zero-GC Audible Mix Preview Cue (playMixPreviewCue)', () => {
  it('exports MIX_PREVIEW_THROTTLE_MS = 80 consistently and preserves initializeGraph() contract', () => {
    expect(MIX_PREVIEW_THROTTLE_MS).toBe(80);
    expect(ENGINE_MIX_PREVIEW_THROTTLE_MS).toBe(80);

    const { ctx, engine } = createHarness();
    expect(ctx.gains.length).toBe(2);
    expect(ctx.compressors.length).toBe(1);
    expect(ctx.buffers.length).toBe(2);
    expect(ctx.panners.length).toBe(0);
    engine.dispose();
  });

  it('synthesizes all 4 cue kinds (master, music, spatial_left, spatial_right) with exact timbres, polite peak gains <= 0.14, 0 noise layers, and strict ADR envelopes across sample rates', () => {
    for (const sampleRate of [22050, 44100, 48000] as const) {
      const { ctx, engine } = createHarness({ sampleRate });
      const voiceBus = ctx.gains[0]!;

      // 1. 'master': crisp warm two-tone tactile tick (A4 440Hz triangle + E5 659.25Hz sine, ~90ms, 0 panners)
      {
        const osc0 = ctx.oscs.length;
        const gain0 = ctx.gains.length;
        const pan0 = ctx.panners.length;
        const buf0 = ctx.bufferSources.length;

        expect(engine.playMixPreviewCue('master')).toBe(true);

        const oscs = ctx.oscs.slice(osc0);
        const gains = ctx.gains.slice(gain0);
        expect(oscs.length).toBe(2);
        expect(gains.length).toBe(2);
        expect(ctx.panners.length).toBe(pan0);
        expect(ctx.bufferSources.length).toBe(buf0);

        expect(oscs[0]!.type).toBe('triangle');
        expect(oscs[0]!.frequency.value).toBeCloseTo(440, 2);
        expect(oscs[1]!.type).toBe('sine');
        expect(oscs[1]!.frequency.value).toBeCloseTo(659.25, 2);

        const spanSec =
          Math.max(gains[0]!.gain.ops[gains[0]!.gain.ops.length - 1]!.time, gains[1]!.gain.ops[gains[1]!.gain.ops.length - 1]!.time) -
          oscs[0]!.startedAt!;
        expect(spanSec).toBeGreaterThanOrEqual(0.075);
        expect(spanSec).toBeLessThanOrEqual(0.11);

        const peak0 = getGainPeak(gains[0]!);
        const peak1 = getGainPeak(gains[1]!);
        expect(peak0).toBeLessThanOrEqual(0.14);
        expect(peak1).toBeLessThanOrEqual(0.14);
        expect(peak0 + peak1).toBeLessThanOrEqual(0.14);

        assertValidADREnvelope(gains[0]!, `master@${sampleRate}[0]`);
        assertValidADREnvelope(gains[1]!, `master@${sampleRate}[1]`);
        expect(gains[0]!.connections).toContain(voiceBus);
        expect(gains[1]!.connections).toContain(voiceBus);
      }

      // 2. 'music': warm D-major fifth chime (D5 587.33Hz sine + A5 880Hz sine, ~140ms, 0 panners)
      ctx.advanceTime(0.25);
      {
        const osc0 = ctx.oscs.length;
        const gain0 = ctx.gains.length;
        const pan0 = ctx.panners.length;
        const buf0 = ctx.bufferSources.length;

        expect(engine.playMixPreviewCue('music', 1.0)).toBe(true);

        const oscs = ctx.oscs.slice(osc0);
        const gains = ctx.gains.slice(gain0);
        expect(oscs.length).toBe(2);
        expect(gains.length).toBe(2);
        expect(ctx.panners.length).toBe(pan0);
        expect(ctx.bufferSources.length).toBe(buf0);

        expect(oscs[0]!.type).toBe('sine');
        expect(oscs[0]!.frequency.value).toBeCloseTo(587.33, 2);
        expect(oscs[1]!.type).toBe('sine');
        expect(oscs[1]!.frequency.value).toBeCloseTo(880, 2);

        const spanSec =
          Math.max(gains[0]!.gain.ops[gains[0]!.gain.ops.length - 1]!.time, gains[1]!.gain.ops[gains[1]!.gain.ops.length - 1]!.time) -
          oscs[0]!.startedAt!;
        expect(spanSec).toBeGreaterThanOrEqual(0.12);
        expect(spanSec).toBeLessThanOrEqual(0.16);

        const peak0 = getGainPeak(gains[0]!);
        const peak1 = getGainPeak(gains[1]!);
        expect(peak0).toBeLessThanOrEqual(0.14);
        expect(peak1).toBeLessThanOrEqual(0.14);
        expect(peak0 + peak1).toBeLessThanOrEqual(0.14);

        assertValidADREnvelope(gains[0]!, `music@${sampleRate}[0]`);
        assertValidADREnvelope(gains[1]!, `music@${sampleRate}[1]`);
      }

      // 3. 'spatial_left': directional chime (F#5 739.99Hz sine + A5 880Hz triangle, ~120ms, pan < -0.5)
      ctx.advanceTime(0.25);
      {
        const osc0 = ctx.oscs.length;
        const gain0 = ctx.gains.length;
        const pan0 = ctx.panners.length;

        expect(engine.playMixPreviewCue('spatial_left')).toBe(true);

        const oscs = ctx.oscs.slice(osc0);
        const gains = ctx.gains.slice(gain0);
        expect(oscs.length).toBe(2);
        expect(gains.length).toBe(2);
        expect(ctx.panners.length).toBe(pan0 + 1);

        const panner = ctx.panners[pan0]!;
        expect(panner.pan.value).toBeLessThan(-0.5);
        expect(panner.pan.value).toBeCloseTo(-0.55, 5);
        expect(panner.connections).toContain(voiceBus);
        expect(gains[0]!.connections).toContain(panner);
        expect(gains[1]!.connections).toContain(panner);

        expect(oscs[0]!.type).toBe('sine');
        expect(oscs[0]!.frequency.value).toBeCloseTo(739.99, 2);
        expect(oscs[1]!.type).toBe('triangle');
        expect(oscs[1]!.frequency.value).toBeCloseTo(880, 2);

        const spanSec =
          Math.max(gains[0]!.gain.ops[gains[0]!.gain.ops.length - 1]!.time, gains[1]!.gain.ops[gains[1]!.gain.ops.length - 1]!.time) -
          oscs[0]!.startedAt!;
        expect(spanSec).toBeGreaterThanOrEqual(0.1);
        expect(spanSec).toBeLessThanOrEqual(0.14);

        const peak0 = getGainPeak(gains[0]!);
        const peak1 = getGainPeak(gains[1]!);
        expect(peak0 + peak1).toBeLessThanOrEqual(0.14);

        assertValidADREnvelope(gains[0]!, `spatial_left@${sampleRate}[0]`);
        assertValidADREnvelope(gains[1]!, `spatial_left@${sampleRate}[1]`);
      }

      // 4. 'spatial_right': directional chime (F#5 739.99Hz sine + A5 880Hz triangle, ~120ms, pan > +0.5)
      ctx.advanceTime(0.25);
      {
        const osc0 = ctx.oscs.length;
        const gain0 = ctx.gains.length;
        const pan0 = ctx.panners.length;

        expect(engine.playMixPreviewCue('spatial_right')).toBe(true);

        const oscs = ctx.oscs.slice(osc0);
        const gains = ctx.gains.slice(gain0);
        expect(oscs.length).toBe(2);
        expect(gains.length).toBe(2);
        expect(ctx.panners.length).toBe(pan0 + 1);

        const panner = ctx.panners[pan0]!;
        expect(panner.pan.value).toBeGreaterThan(0.5);
        expect(panner.pan.value).toBeCloseTo(0.55, 5);
        expect(panner.connections).toContain(voiceBus);
        expect(gains[0]!.connections).toContain(panner);
        expect(gains[1]!.connections).toContain(panner);

        assertValidADREnvelope(gains[0]!, `spatial_right@${sampleRate}[0]`);
        assertValidADREnvelope(gains[1]!, `spatial_right@${sampleRate}[1]`);
      }

      expect(ctx.violations).toEqual([]);
      engine.dispose();
    }
  });

  it('scales music preview gain strictly monotonically across levels (0.18 < 0.56 < 1.0), defaults to this.musicVolume, and clamps > 1.0', () => {
    const { ctx, engine } = createHarness();

    const measureMusicPeaks = (explicitLevel?: number): readonly [number, number] => {
      ctx.advanceTime(0.25);
      const gainStart = ctx.gains.length;
      expect(engine.playMixPreviewCue('music', explicitLevel)).toBe(true);
      const gains = ctx.gains.slice(gainStart);
      expect(gains.length).toBe(2);
      return [getGainPeak(gains[0]!), getGainPeak(gains[1]!)];
    };

    const [p18a, p18b] = measureMusicPeaks(0.18);
    const [p56a, p56b] = measureMusicPeaks(0.56);
    const [p100a, p100b] = measureMusicPeaks(1.0);
    const [pOverA, pOverB] = measureMusicPeaks(2.75);

    expect(p18a).toBeLessThan(p56a);
    expect(p56a).toBeLessThan(p100a);
    expect(p18b).toBeLessThan(p56b);
    expect(p56b).toBeLessThan(p100b);

    // Exact gainScale = 0.25 + 0.75 * clampedLevel ratio verification
    expect(p18a / p100a).toBeCloseTo(0.25 + 0.75 * 0.18, 5);
    expect(p56a / p100a).toBeCloseTo(0.25 + 0.75 * 0.56, 5);
    expect(p18b / p100b).toBeCloseTo(0.25 + 0.75 * 0.18, 5);
    expect(p56b / p100b).toBeCloseTo(0.25 + 0.75 * 0.56, 5);

    // Finite level > 1 clamps cleanly to 1.0 and stays <= 0.14 combined
    expect(pOverA).toBeCloseTo(p100a, 6);
    expect(pOverB).toBeCloseTo(p100b, 6);
    expect(pOverA + pOverB).toBeLessThanOrEqual(0.14);

    // Omitted level uses this.musicVolume dynamically
    engine.setMusicVolume(0.18);
    const [def18a, def18b] = measureMusicPeaks(undefined);
    expect(def18a).toBeCloseTo(p18a, 6);
    expect(def18b).toBeCloseTo(p18b, 6);

    engine.setMusicVolume(0.56);
    const [def56a, def56b] = measureMusicPeaks(undefined);
    expect(def56a).toBeCloseTo(p56a, 6);
    expect(def56b).toBeCloseTo(p56b, 6);

    engine.setMusicVolume(1.0);
    const [def100a, def100b] = measureMusicPeaks(undefined);
    expect(def100a).toBeCloseTo(p100a, 6);
    expect(def100b).toBeCloseTo(p100b, 6);

    // When musicVolume === 0 and level omitted -> returns false cleanly without synthesizing
    ctx.advanceTime(0.25);
    engine.setMusicVolume(0);
    const oscBeforeZero = ctx.oscs.length;
    expect(engine.playMixPreviewCue('music')).toBe(false);
    expect(ctx.oscs.length).toBe(oscBeforeZero);

    expect(ctx.violations).toEqual([]);
    engine.dispose();
  });

  it('guarantees stale-pan immunity across invalid kind, level <= 0 / NaN / Infinity, muted, disposed, locked, and centered master/music cues', () => {
    const { ctx, engine } = createHarness();

    const assertNoPanLeak = (label: string): void => {
      ctx.advanceTime(0.25);
      const panBefore = ctx.panners.length;
      expect(engine.playKill(false), `${label}: subsequent combat cue plays`).toBe(true);
      expect(ctx.panners.length, `${label}: zero leaked StereoPannerNode`).toBe(panBefore);
    };

    // 1. Centered 'master' and 'music' discard any leftover pending pan
    engine.setNextVoicePan(-0.65);
    const panBeforeMaster = ctx.panners.length;
    expect(engine.playMixPreviewCue('master')).toBe(true);
    expect(ctx.panners.length).toBe(panBeforeMaster);

    ctx.advanceTime(0.25);
    engine.setNextVoicePan(0.65);
    const panBeforeMusic = ctx.panners.length;
    expect(engine.playMixPreviewCue('music', 0.56)).toBe(true);
    expect(ctx.panners.length).toBe(panBeforeMusic);

    // 2. Invalid runtime kind returns false & clears stale pan without poisoning throttle
    ctx.advanceTime(0.25);
    const invalidKinds: readonly unknown[] = ['invalid', '', undefined, null, 123];
    for (let i = 0; i < invalidKinds.length; i += 1) {
      const badKind = invalidKinds[i];
      const oscBefore = ctx.oscs.length;
      engine.setNextVoicePan(-0.65);
      expect(engine.playMixPreviewCue(badKind as MixPreviewCueKind)).toBe(false);
      expect(ctx.oscs.length).toBe(oscBefore);
      assertNoPanLeak(`invalidKind#${i}`);
    }

    // 3. level <= 0, -0, NaN, Infinity, -Infinity, null return false & clear stale pan
    const badLevels: readonly unknown[] = [
      0,
      -0,
      -0.25,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      null,
    ];
    for (let i = 0; i < badLevels.length; i += 1) {
      const badLevel = badLevels[i];
      const oscBefore = ctx.oscs.length;
      engine.setNextVoicePan(-0.65);
      expect(engine.playMixPreviewCue('spatial_left', badLevel as number)).toBe(false);
      expect(ctx.oscs.length).toBe(oscBefore);
      assertNoPanLeak(`badLevel#${i}`);
    }

    // 4. musicVolume = 0 with omitted level clears stale pan and returns false
    engine.setMusicVolume(0);
    engine.setNextVoicePan(0.65);
    expect(engine.playMixPreviewCue('music')).toBe(false);
    assertNoPanLeak('musicVolume=0');
    engine.setMusicVolume(0.56);

    // 5. Muted returns false & clears stale pan (even for spatial_left!)
    engine.setMuted(true);
    engine.setNextVoicePan(-0.65);
    expect(engine.playMixPreviewCue('spatial_left')).toBe(false);
    engine.setMuted(false);
    assertNoPanLeak('muted');

    // 6. masterVolume = 0 returns false & clears stale pan
    engine.setMasterVolume(0);
    engine.setNextVoicePan(0.65);
    expect(engine.playMixPreviewCue('spatial_right')).toBe(false);
    engine.setMasterVolume(0.8);
    assertNoPanLeak('masterVolume=0');

    // 7. Rejected invalid kind / level <= 0 does NOT poison 80ms throttle window
    ctx.advanceTime(0.25);
    expect(engine.playMixPreviewCue('bogus' as MixPreviewCueKind)).toBe(false);
    expect(engine.playMixPreviewCue('music', 0)).toBe(false);
    expect(engine.playMixPreviewCue('music', 0.56)).toBe(true);

    // 8. Disposed returns false safely
    engine.setNextVoicePan(-0.65);
    engine.dispose();
    expect(engine.playMixPreviewCue('master')).toBe(false);
    expect(engine.playMixPreviewCue('music', 0.8)).toBe(false);
    expect(engine.playMixPreviewCue('spatial_left')).toBe(false);
    expect(engine.playMixPreviewCue('spatial_right')).toBe(false);

    // 9. Locked & headless engines return false safely
    const locked = createHarness({ unlock: false });
    expect(locked.engine.playMixPreviewCue('master')).toBe(false);
    locked.engine.dispose();

    const headless = new ProceduralSoundEngine({ contextFactory: () => null });
    headless.unlock();
    expect(headless.playMixPreviewCue('master')).toBe(false);
    headless.dispose();

    expect(ctx.violations).toEqual([]);
  });

  it('respects setSpatialPanEnabled(false) and missing createStereoPanner by falling back cleanly to centered mono', () => {
    // (a) setSpatialPanEnabled(false) forces mono (0 panners) for spatial_left & spatial_right
    {
      const { ctx, engine } = createHarness();
      engine.setSpatialPanEnabled(false);

      expect(engine.playMixPreviewCue('spatial_left')).toBe(true);
      ctx.advanceTime(0.25);
      expect(engine.playMixPreviewCue('spatial_right')).toBe(true);
      expect(ctx.panners.length).toBe(0);

      // Re-enabling spatial pan immediately restores ±0.55 panning
      engine.setSpatialPanEnabled(true);
      ctx.advanceTime(0.25);
      expect(engine.playMixPreviewCue('spatial_left')).toBe(true);
      ctx.advanceTime(0.25);
      expect(engine.playMixPreviewCue('spatial_right')).toBe(true);
      expect(ctx.panners.length).toBe(2);
      expect(ctx.panners[0]!.pan.value).toBeLessThan(-0.5);
      expect(ctx.panners[1]!.pan.value).toBeGreaterThan(0.5);

      expect(ctx.violations).toEqual([]);
      engine.dispose();
    }

    // (b) Missing createStereoPanner degrades cleanly to mono with 0 violations
    {
      const { ctx, engine } = createHarness({ omitStereoPanner: true });
      expect(engine.playMixPreviewCue('spatial_left')).toBe(true);
      ctx.advanceTime(0.25);
      expect(engine.playMixPreviewCue('spatial_right')).toBe(true);
      expect(engine.getTelemetry().playedCount).toBe(2);
      expect(ctx.panners.length).toBe(0);
      expect(ctx.violations).toEqual([]);
      engine.dispose();
    }
  });

  it('enforces exact 80ms throttle window, clears pan when throttled or voice-capped, single-voice preempts on rapid re-trigger, and never ducks active BGM', () => {
    const { ctx, engine, internal } = createHarness();

    expect(engine.playMixPreviewCue('master')).toBe(true);
    const throttledBefore = engine.getTelemetry().throttledCount;
    const preemptBefore = engine.getTelemetry().preemptCount ?? 0;

    // 0ms, 40ms, 79ms -> all throttled, including spatial_left (must NOT leak pan!)
    expect(engine.playMixPreviewCue('music', 0.56)).toBe(false);
    ctx.advanceTime(0.04);
    expect(engine.playMixPreviewCue('spatial_left')).toBe(false);
    // Confirm throttled spatial_left left zero stale pan for the next combat cue
    const panBeforeKill = ctx.panners.length;
    expect(engine.playKill(false)).toBe(true);
    expect(ctx.panners.length).toBe(panBeforeKill);

    ctx.advanceTime(0.039); // total 79ms < 80ms
    expect(engine.playMixPreviewCue('spatial_right')).toBe(false);
    expect(engine.getTelemetry().throttledCount).toBe(throttledBefore + 3);

    // At 81ms (>= 80ms) while 'master' (90ms) is still ringing -> succeeds & single-voice preempts cleanly!
    ctx.advanceTime(0.002); // total 81ms >= 80ms
    expect(engine.playMixPreviewCue('spatial_right')).toBe(true);
    expect(ctx.panners.length).toBe(panBeforeKill + 1);
    expect(ctx.panners[panBeforeKill]!.pan.value).toBeGreaterThan(0.5);
    expect(engine.getTelemetry().preemptCount ?? 0).toBe(preemptBefore + 1);
    const activePreviewHandles = internal.activeVoiceHandles.filter(
      (h) => h.tag === 'ui:mix_preview',
    );
    expect(activePreviewHandles.length).toBe(1);

    // Priority 2 preview cue MUST NOT sidechain-duck active BGM (duckGain stays 1)
    ctx.advanceTime(0.3);
    engine.updateMusic({
      phase: 'combat',
      tide: 4,
      armoryOpen: false,
      showcaseOpen: false,
      bossWarningActive: false,
      bossWarningProgress: 0,
      activeBossId: null,
      activeBossForm: 1,
      activeBossHpRatio: 0,
      combatIntensity: 0.4,
      turretOverheated: false,
      climaxOutroAct: 'idle',
      tabHidden: false,
    });
    expect(engine.playMixPreviewCue('music', 0.78)).toBe(true);
    expect(engine.getMusicTelemetry().duckGain).toBe(1);

    expect(ctx.violations).toEqual([]);
    engine.dispose();

    // Voice-cap saturation with higher-priority voices rejects cleanly & clears stale pan
    const capped = createHarness({ maxVoices: 2 });
    expect(capped.engine.playBossWarningHorn('ironspine_horn')).toBe(true); // P4
    expect(capped.engine.playBossSpawn('ironspine_horn')).toBe(true); // P4
    expect(capped.engine.playMixPreviewCue('spatial_left')).toBe(false);
    // Advance past horn/spawn -> next centered cue must NOT inherit spatial_left pan
    capped.ctx.advanceTime(2.0);
    const panBeforeAfterCap = capped.ctx.panners.length;
    expect(capped.engine.playKill(false)).toBe(true);
    expect(capped.ctx.panners.length).toBe(panBeforeAfterCap);
    expect(capped.ctx.violations).toEqual([]);
    capped.engine.dispose();
  });

  it('reuses preallocated pooled VoiceRecords across 50 consecutive preview calls with zero retained nodes, 100% node disconnect, and clean rollback on node fault', () => {
    const { ctx, engine, internal } = createHarness();
    const kinds: readonly MixPreviewCueKind[] = ['master', 'music', 'spatial_left', 'spatial_right'];
    const poolCapacity = internal.voiceRecordPool.length;
    const poolSet = new Set<InternalVoiceHandleView>(internal.voiceRecordPool);
    const seenSlot0CallbackSets = new Set<unknown>();

    for (let i = 0; i < 50; i += 1) {
      ctx.advanceTime(0.25);
      const srcStart = ctx.allSources.length;
      const kind = kinds[i % kinds.length]!;
      const level = kind === 'music' ? 0.18 + ((i % 4) * 0.25) : undefined;
      expect(engine.playMixPreviewCue(kind, level), `call #${i} (${kind})`).toBe(true);
      expect(internal.activeVoiceHandles.length).toBe(1);

      const handle = internal.activeVoiceHandles[0]!;
      expect(poolSet.has(handle)).toBe(true);
      seenSlot0CallbackSets.add(handle.scheduledSources[0]!.onEndedByEpoch);

      // End sources naturally -> recycles handle into pool with zero retained WebAudio nodes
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
    expect(engine.getTelemetry().playedCount).toBe(50);

    // Fault rollback test: throw on 2nd oscillator -> rolls back 1st osc/gain/panner with 0 activeVoices leak
    ctx.advanceTime(0.25);
    const nodeStart = ctx.voiceNodes.length;
    ctx.throwOnOscAt = ctx.oscs.length + 1;
    expect(engine.playMixPreviewCue('spatial_left')).toBe(false);
    expect(internal.activeVoiceHandles.length).toBe(0);
    expect(internal.freeVoiceCount).toBe(poolCapacity);
    const faultNodes = ctx.voiceNodes.slice(nodeStart);
    expect(faultNodes.length).toBeGreaterThan(0);
    for (let i = 0; i < faultNodes.length; i += 1) {
      expect(faultNodes[i]!.disconnectCount).toBeGreaterThanOrEqual(1);
    }
    ctx.throwOnOscAt = -1;

    // Mid-flight dispose disconnects active spatial preview panner & nodes
    ctx.advanceTime(0.25);
    expect(engine.playMixPreviewCue('spatial_right')).toBe(true);
    expect(internal.activeVoiceHandles.length).toBe(1);
    engine.dispose();
    expect(internal.activeVoiceHandles.length).toBe(0);
    expect(internal.fadingVoiceHandles.length).toBe(0);
    expect(internal.freeVoiceCount).toBe(poolCapacity);
    for (let i = 0; i < ctx.voiceNodes.length; i += 1) {
      expect(ctx.voiceNodes[i]!.disconnectCount, `voiceNode[${i}] disconnected`).toBeGreaterThanOrEqual(
        1,
      );
    }
    expect(ctx.violations).toEqual([]);
  });

  it('[R5.6 Audit P1-1 & P1-2] flushes deferred preview cue when async AudioContext.resume() resolves (suppressing if re-muted) and offsets onset past active unmute masterGain ramp', async () => {
    // Case A: Async AudioContext.resume() -> pending preview flushes when resume resolves
    {
      let resolveResume!: () => void;
      const ctx = new PreviewMockAudioContext(48000);
      ctx.state = 'suspended';
      ctx.resume = () =>
        new Promise<void>((res) => {
          resolveResume = () => {
            ctx.state = 'running';
            res();
          };
        });
      const engine = new ProceduralSoundEngine({ contextFactory: () => ctx });

      engine.unlock();
      expect(engine.playMixPreviewCue('music', 0.56)).toBe(false);
      expect(ctx.oscs.length).toBe(0);

      // Resolve async resume() -> deferred 'music' preview synthesizes automatically!
      resolveResume();
      await Promise.resolve();
      await Promise.resolve();
      expect(ctx.oscs.length).toBe(2);
      expect(ctx.oscs[0]!.frequency.value).toBeCloseTo(587.33, 2);
      expect(ctx.violations).toEqual([]);
      engine.dispose();
    }

    // Case B: Re-muting before async resume() settles suppresses deferred preview cue
    {
      let resolveResume!: () => void;
      const ctx = new PreviewMockAudioContext(48000);
      ctx.state = 'suspended';
      ctx.resume = () =>
        new Promise<void>((res) => {
          resolveResume = () => {
            ctx.state = 'running';
            res();
          };
        });
      const engine = new ProceduralSoundEngine({ contextFactory: () => ctx });

      engine.unlock();
      expect(engine.playMixPreviewCue('music', 0.78)).toBe(false);
      engine.setMusicEnabled(false);
      resolveResume();
      await Promise.resolve();
      await Promise.resolve();
      expect(ctx.oscs.length).toBe(0);
      engine.dispose();
    }

    // Case C: [R5.6 P1-2] In-session setMuted(false) -> playMixPreviewCue('master') offsets tone onset past 15ms masterGain ramp
    {
      const { ctx, engine } = createHarness();
      engine.setMuted(true);
      ctx.advanceTime(0.1);
      const unmuteTime = ctx.currentTime;
      const oscStart = ctx.oscs.length;

      engine.setMuted(false);
      expect(engine.playMixPreviewCue('master')).toBe(true);

      const oscs = ctx.oscs.slice(oscStart);
      expect(oscs.length).toBe(2);
      // Must wait until the 15ms masterGain ramp finishes (>= unmuteTime + 0.015) so attack transient isn't crushed -8.6 dB
      expect(oscs[0]!.startedAt!).toBeGreaterThanOrEqual(unmuteTime + 0.0149);
      expect(oscs[1]!.startedAt!).toBeGreaterThan(oscs[0]!.startedAt!);
      expect(ctx.violations).toEqual([]);
      engine.dispose();
    }
  });

  it('[R5.7 Audit P1-1 & P2-2] carries latched preview across overlapping unlock() calls, clears stale latch on non-running/rejected/throwing resume(), and honors all pre-settle cancellations', async () => {
    // 1. Overlapping unlock() while still suspended carries latched preview to latest attempt and fires exactly once
    {
      const resolvers: Array<() => void> = [];
      const ctx = new PreviewMockAudioContext(48000);
      ctx.state = 'suspended';
      ctx.resume = () =>
        new Promise<void>((res) => {
          resolvers.push(res);
        });
      const engine = new ProceduralSoundEngine({ contextFactory: () => ctx });

      engine.unlock(); // P1
      expect(engine.playMixPreviewCue('spatial_right')).toBe(false);
      engine.unlock(); // P2 overlaps (e.g., canvas click / keypress within 5-30ms)
      expect(resolvers.length).toBe(2);

      // P1 settles first while still suspended, then P2 settles with running state
      resolvers[0]!();
      await Promise.resolve();
      await Promise.resolve();
      expect(ctx.oscs.length).toBe(0);

      ctx.state = 'running';
      resolvers[1]!();
      await Promise.resolve();
      await Promise.resolve();
      expect(ctx.oscs.length).toBe(2);
      expect(ctx.panners.length).toBe(1);
      expect(ctx.panners[0]!.pan.value).toBeCloseTo(0.55, 2);
      expect(ctx.violations).toEqual([]);
      engine.dispose();
    }

    // 2. Overlapping unlock() right after ctx.state flips 'running' before P1 microtask defers carry flush via microtask once (no double fire)
    {
      let resolveP1!: () => void;
      const ctx = new PreviewMockAudioContext(48000);
      ctx.state = 'suspended';
      ctx.resume = () =>
        new Promise<void>((res) => {
          resolveP1 = res;
        });
      const engine = new ProceduralSoundEngine({ contextFactory: () => ctx });

      engine.unlock(); // P1
      expect(engine.playMixPreviewCue('master')).toBe(false);
      ctx.state = 'running';
      engine.unlock(); // Sees running synchronously before P1.then(); defers flush to microtask so same-turn preview can override
      engine.unlock(); // Triple overlapping unlock() while running preserves pending carry token
      await Promise.resolve();
      await Promise.resolve();
      expect(ctx.oscs.length).toBe(2);

      resolveP1();
      await Promise.resolve();
      await Promise.resolve();
      expect(ctx.oscs.length).toBe(2);
      expect(ctx.violations).toEqual([]);
      engine.dispose();
    }

    // 3. resume() resolving while ctx.state remains 'suspended' clears in-flight token & pending latch
    {
      let resolveStuck!: () => void;
      const ctx = new PreviewMockAudioContext(48000);
      ctx.state = 'suspended';
      ctx.resume = () =>
        new Promise<void>((res) => {
          resolveStuck = res;
        });
      const engine = new ProceduralSoundEngine({ contextFactory: () => ctx });

      engine.unlock();
      expect(engine.playMixPreviewCue('music', 0.56)).toBe(false);
      // Resolves WITHOUT flipping ctx.state to 'running'
      resolveStuck();
      await Promise.resolve();
      await Promise.resolve();
      expect(ctx.oscs.length).toBe(0);

      // Subsequent playMixPreviewCue while suspended (with no active resume) MUST NOT falsely latch
      expect(engine.playMixPreviewCue('master')).toBe(false);
      ctx.state = 'running';
      engine.unlock();
      expect(ctx.oscs.length).toBe(0);
      engine.dispose();
    }

    // 4. resume() rejecting or throwing synchronously clears latch cleanly without throwing
    {
      const ctxReject = new PreviewMockAudioContext(48000);
      ctxReject.state = 'suspended';
      ctxReject.resume = () => Promise.reject(new Error('NotAllowedError'));
      const engReject = new ProceduralSoundEngine({ contextFactory: () => ctxReject });
      engReject.unlock();
      expect(engReject.playMixPreviewCue('master')).toBe(false);
      await Promise.resolve();
      await Promise.resolve();
      ctxReject.state = 'running';
      engReject.unlock();
      expect(ctxReject.oscs.length).toBe(0);
      engReject.dispose();

      const ctxThrow = new PreviewMockAudioContext(48000);
      ctxThrow.state = 'suspended';
      ctxThrow.resume = () => {
        throw new Error('SyncAutoplayBlocked');
      };
      const engThrow = new ProceduralSoundEngine({ contextFactory: () => ctxThrow });
      expect(() => engThrow.unlock()).not.toThrow();
      expect(engThrow.playMixPreviewCue('master')).toBe(false);
      ctxThrow.state = 'running';
      engThrow.unlock();
      expect(ctxThrow.oscs.length).toBe(0);
      engThrow.dispose();
    }

    // 5. setMuted(true), setMasterVolume(0), setMusicVolume(0), and dispose() cancel latched preview before resume() settles
    for (const cancelKind of ['mute', 'masterVol0', 'musicVol0', 'dispose'] as const) {
      let resolveResume!: () => void;
      const ctx = new PreviewMockAudioContext(48000);
      ctx.state = 'suspended';
      ctx.resume = () =>
        new Promise<void>((res) => {
          resolveResume = () => {
            ctx.state = 'running';
            res();
          };
        });
      const engine = new ProceduralSoundEngine({ contextFactory: () => ctx });
      engine.unlock();
      expect(engine.playMixPreviewCue('music', 0.56)).toBe(false);
      if (cancelKind === 'mute') {
        engine.setMuted(true);
      } else if (cancelKind === 'masterVol0') {
        engine.setMasterVolume(0);
      } else if (cancelKind === 'musicVol0') {
        engine.setMusicVolume(0);
      } else {
        engine.dispose();
      }
      resolveResume();
      await Promise.resolve();
      await Promise.resolve();
      expect(ctx.oscs.length, `cancelKind=${cancelKind}`).toBe(0);
      if (cancelKind !== 'dispose') {
        engine.dispose();
      }
    }
  });

  it('[R5.8 Audit P1-1 & P2-1/P2-2/P2-4] prevents unlock() throttle steal on consecutive mix hotkey, clears .catch() latch on running ctx, aligns sync/async music preview, and recenters live SFX panners', async () => {
    // 1. [R5.8 P1-1] Consecutive mix hotkey across suspended->running wake plays NEW cue (0.78) without throttle collision from stale (0.56)
    {
      let resolveP1!: () => void;
      const ctx = new PreviewMockAudioContext(48000);
      ctx.state = 'suspended';
      ctx.resume = () =>
        new Promise<void>((res) => {
          resolveP1 = res;
        });
      const engine = new ProceduralSoundEngine({ contextFactory: () => ctx });

      engine.unlock(); // Hotkey #1 (e.g., ] -> 0.56)
      expect(engine.playMixPreviewCue('music', 0.56)).toBe(false);

      // Context flips running before P1.then() fires; user immediately presses ] again -> 0.78
      ctx.state = 'running';
      engine.setMusicVolume(0.78);
      engine.unlock();
      const oscsBeforeNew = ctx.oscs.length;
      const gainsBeforeNew = ctx.gains.length;
      expect(engine.playMixPreviewCue('music', 0.78)).toBe(true);
      expect(oscsBeforeNew).toBe(0);
      expect(ctx.oscs.length).toBe(2);

      // Microtasks + P1 resolve MUST NOT fire stale 0.56 cue
      resolveP1();
      await Promise.resolve();
      await Promise.resolve();
      expect(ctx.oscs.length).toBe(2);
      // Verify peak gain matches 0.78 (0.076 * (0.25 + 0.75 * 0.78) = 0.06346), NOT 0.56 (0.05092)
      const peakGain = Math.max(
        ...ctx.gains[gainsBeforeNew]!.gain.ops.map((op) => op.value),
      );
      expect(peakGain).toBeCloseTo(0.076 * (0.25 + 0.75 * 0.78), 4);
      expect(ctx.violations).toEqual([]);
      engine.dispose();
    }

    // 2. [R5.8 P2-1] resume() rejecting AFTER ctx.state externally flips 'running' still clears stale latch (no ghost cue on next unlock)
    {
      let rejectP1!: (err: Error) => void;
      const ctx = new PreviewMockAudioContext(48000);
      ctx.state = 'suspended';
      ctx.resume = () =>
        new Promise<void>((_res, rej) => {
          rejectP1 = rej;
        });
      const engine = new ProceduralSoundEngine({ contextFactory: () => ctx });

      engine.unlock();
      expect(engine.playMixPreviewCue('master')).toBe(false);
      ctx.state = 'running';
      rejectP1(new Error('LateAutoplayReject'));
      await Promise.resolve();
      await Promise.resolve();

      // Next unrelated unlock() MUST NOT fire a ghost preview
      engine.unlock();
      await Promise.resolve();
      await Promise.resolve();
      expect(ctx.oscs.length).toBe(0);
      engine.dispose();
    }

    // 3. [R5.8 P2-2] Sync vs async parity for playMixPreviewCue('music', level):
    //    (a) musicEnabled=false never latches while suspended;
    //    (b) musicEnabled=true + explicit level=0.56 while musicVolume=0 flushes on resume (matching sync path)
    {
      let resolveA!: () => void;
      const ctxA = new PreviewMockAudioContext(48000);
      ctxA.state = 'suspended';
      ctxA.resume = () =>
        new Promise<void>((res) => {
          resolveA = () => {
            ctxA.state = 'running';
            res();
          };
        });
      const engA = new ProceduralSoundEngine({ contextFactory: () => ctxA });
      engA.setMusicEnabled(false);
      engA.unlock();
      expect(engA.playMixPreviewCue('music', 0.56)).toBe(false);
      // Even if musicEnabled turns back on before resume settles, disabled call never latched
      engA.setMusicEnabled(true);
      resolveA();
      await Promise.resolve();
      await Promise.resolve();
      expect(ctxA.oscs.length).toBe(0);
      engA.dispose();

      let resolveB!: () => void;
      const ctxB = new PreviewMockAudioContext(48000);
      ctxB.state = 'suspended';
      ctxB.resume = () =>
        new Promise<void>((res) => {
          resolveB = () => {
            ctxB.state = 'running';
            res();
          };
        });
      const engB = new ProceduralSoundEngine({ contextFactory: () => ctxB });
      engB.setMusicVolume(0);
      engB.unlock();
      expect(engB.playMixPreviewCue('music', 0.56)).toBe(false);
      resolveB();
      await Promise.resolve();
      await Promise.resolve();
      expect(ctxB.oscs.length).toBe(2);
      engB.dispose();
    }

    // 4. [R5.8 P2-4] setSpatialPanEnabled(false) smoothly recenters in-flight SFX panners idempotently
    {
      const { ctx, engine } = createHarness();
      engine.setNextVoicePan(-0.65);
      expect(engine.playBossSpawn('ironspine')).toBe(true);
      expect(ctx.panners.length).toBe(1);
      const livePanner = ctx.panners[0]!;
      expect(livePanner.pan.value).toBeCloseTo(-0.65, 2);

      engine.setSpatialPanEnabled(false);
      const opsAfterFirst = livePanner.pan.ops.length;
      const lastOp = livePanner.pan.ops[opsAfterFirst - 1];
      expect(lastOp).toBeDefined();
      expect(lastOp!.op).toBe('lin');
      expect(lastOp!.value).toBe(0);

      // Redundant disable or rapid false->true->false within 7ms does NOT re-cancel in-flight recenter ramp
      ctx.advanceTime(0.007);
      engine.setSpatialPanEnabled(false);
      engine.setSpatialPanEnabled(true);
      engine.setSpatialPanEnabled(false);
      expect(livePanner.pan.ops.length).toBe(opsAfterFirst);
      expect(ctx.violations).toEqual([]);
      engine.dispose();
    }

    // 5. [R5.8-R2 P2-1/P2-2/P2-3] Sync musicEnabled=false guard, running->interrupted microtask clear, and suspended/closed SFX panner recenter parity
    {
      // (a) Sync path: musicEnabled=false returns false and clears stale pan (exact parity with async path)
      const { ctx, engine } = createHarness();
      engine.setMusicEnabled(false);
      engine.setNextVoicePan(-0.55);
      expect(engine.playMixPreviewCue('music', 0.56)).toBe(false);
      expect(ctx.oscs.length).toBe(0);
      // Confirm stale pan was cleared
      ctx.advanceTime(0.25);
      const panBefore = ctx.panners.length;
      expect(engine.playKill(false)).toBe(true);
      expect(ctx.panners.length).toBe(panBefore);
      engine.dispose();

      // (b) Running->interrupted before deferred carry microtask clears pending latch (no ghost cue on later unlock)
      let resolveP1!: () => void;
      const ctxInt = new PreviewMockAudioContext(48000);
      ctxInt.state = 'suspended';
      ctxInt.resume = () =>
        new Promise<void>((res) => {
          resolveP1 = res;
        });
      const engInt = new ProceduralSoundEngine({ contextFactory: () => ctxInt });
      engInt.unlock();
      expect(engInt.playMixPreviewCue('master')).toBe(false);
      ctxInt.state = 'running';
      engInt.unlock(); // queues deferred carry microtask
      // Before microtask runs, browser interrupts context
      ctxInt.state = 'interrupted';
      await Promise.resolve();
      await Promise.resolve();
      resolveP1();
      await Promise.resolve();
      expect(ctxInt.oscs.length).toBe(0);
      // Later unrelated resume MUST NOT fire ghost cue!
      ctxInt.state = 'running';
      engInt.unlock();
      await Promise.resolve();
      await Promise.resolve();
      expect(ctxInt.oscs.length).toBe(0);
      engInt.dispose();

      // (c) Suspended context recenter schedules setValueAtTime(0, now); closed context does not touch panParam
      const { ctx: ctxSusp, engine: engSusp } = createHarness();
      engSusp.setNextVoicePan(-0.65);
      expect(engSusp.playBossSpawn('ironspine')).toBe(true);
      const suspPanner = ctxSusp.panners[0]!;
      ctxSusp.state = 'suspended';
      engSusp.setSpatialPanEnabled(false);
      const lastSuspOp = suspPanner.pan.ops[suspPanner.pan.ops.length - 1];
      expect(lastSuspOp).toBeDefined();
      expect(lastSuspOp!.op).toBe('set');
      expect(lastSuspOp!.value).toBe(0);
      expect(suspPanner.pan.value).toBe(0);
      engSusp.dispose();

      const { ctx: ctxClosed, engine: engClosed } = createHarness();
      engClosed.setNextVoicePan(0.65);
      expect(engClosed.playBossSpawn('ironspine')).toBe(true);
      const closedPanner = ctxClosed.panners[0]!;
      const opsBeforeClosed = closedPanner.pan.ops.length;
      ctxClosed.state = 'closed';
      engClosed.setSpatialPanEnabled(false);
      expect(closedPanner.pan.ops.length).toBe(opsBeforeClosed);
      engClosed.dispose();

      // (d) [R5.10 Audit P2-5] setMusicVolume(0.2) while async unlock() is in flight updates latched pendingPreviewLevel from stale 0.8 to 0.2
      let resolveVolSync!: () => void;
      const ctxVol = new PreviewMockAudioContext(48000);
      ctxVol.state = 'suspended';
      ctxVol.resume = () =>
        new Promise<void>((res) => {
          resolveVolSync = () => {
            ctxVol.state = 'running';
            res();
          };
        });
      const engVol = new ProceduralSoundEngine({ contextFactory: () => ctxVol });
      engVol.unlock();
      expect(engVol.playMixPreviewCue('music', 0.8)).toBe(false);
      // Cross-tab storage sync updates music volume to 0.2 before resume() resolves
      engVol.setMusicVolume(0.2);
      const gainsBeforeFlush = ctxVol.gains.length;
      resolveVolSync();
      await Promise.resolve();
      await Promise.resolve();
      expect(ctxVol.oscs.length).toBe(2);
      const flushedPeak = Math.max(
        ...ctxVol.gains[gainsBeforeFlush]!.gain.ops.map((op) => op.value),
      );
      expect(flushedPeak).toBeCloseTo(0.076 * (0.25 + 0.75 * 0.2), 4);
      engVol.dispose();
    }
  });

  it('enforces static placement ordering, zero-GC synthesis structure, and hard hygiene invariants across src/audio/', () => {
    const soundSrc = readFileSync(resolve(process.cwd(), 'src/audio/soundEngine.ts'), 'utf8');
    const typesSrc = readFileSync(resolve(process.cwd(), 'src/audio/types.ts'), 'utf8');
    const indexSrc = readFileSync(resolve(process.cwd(), 'src/audio/index.ts'), 'utf8');

    // Placement ordering: right after playRunEnd and before playThrottleChange / playQuenchCone -> dispose()
    const runEndIdx = soundSrc.indexOf('\n  playRunEnd(');
    const previewIdx = soundSrc.indexOf('\n  playMixPreviewCue(');
    const throttleIdx = soundSrc.indexOf('\n  playThrottleChange(');
    const quenchIdx = soundSrc.indexOf('\n  playQuenchCone(');
    const fuelAirIdx = soundSrc.indexOf('\n  playFuelAirBlast(');
    const bulwarkIdx = soundSrc.indexOf('\n  playBulwarkSlam(');
    const painShackleIdx = soundSrc.indexOf('\n  playPainShackleLink(');
    const disposeIdx = soundSrc.indexOf('\n  dispose(');

    expect(runEndIdx).toBeGreaterThan(-1);
    expect(previewIdx).toBeGreaterThan(runEndIdx);
    expect(throttleIdx).toBeGreaterThan(previewIdx);
    expect(quenchIdx).toBeGreaterThan(throttleIdx);
    expect(fuelAirIdx).toBeGreaterThan(quenchIdx);
    expect(bulwarkIdx).toBeGreaterThan(fuelAirIdx);
    expect(painShackleIdx).toBeGreaterThan(bulwarkIdx);
    expect(disposeIdx).toBeGreaterThan(painShackleIdx);

    // Zero-GC method body check on playMixPreviewCue
    const previewBody = extractMethodBody(soundSrc, 'playMixPreviewCue(');
    expect(previewBody).toContain("this.prepareVoiceSlot('ui:mix_preview', MIX_PREVIEW_THROTTLE_MS, 2");
    expect(previewBody).toContain('this.renderVoice(this.tonesViews[2], this.noisesViews[0], slot)');
    expect(previewBody).not.toMatch(/this\.renderVoice\s*\(\s*\[/);
    expect(previewBody).not.toMatch(/this\.renderVoice\s*\([^)]*,\s*\[/);
    expect(previewBody).not.toMatch(/=>/);
    expect(previewBody).not.toMatch(/\bfunction\b/);
    expect(previewBody).not.toMatch(/new\s+(?:Array|Map|Set|Float32Array)\b/);
    expect(previewBody).not.toContain('`');
    expect(previewBody).not.toMatch(/\bfor\s*\([^)]*\bof\b/);

    // Hard hygiene redlines across src/audio/types.ts, index.ts, soundEngine.ts
    for (const [relPath, src] of [
      ['src/audio/types.ts', typesSrc],
      ['src/audio/index.ts', indexSrc],
      ['src/audio/soundEngine.ts', soundSrc],
    ] as const) {
      expect(src, `${relPath} any`).not.toMatch(/\bany\b/);
      expect(src, `${relPath} setTargetAtTime`).not.toContain('setTargetAtTime');
      expect(src, `${relPath} directives/random/log`).not.toMatch(
        /@ts-ignore|eslint-disable|console\.log|Math\.random/,
      );
      expect(src, `${relPath} standalone wave/zombie`).not.toMatch(
        /(?:^|[^a-z])waves?(?:[^a-z]|$)|\bzombies?\b|僵尸|丧尸/i,
      );
      expect(src, `${relPath} camelCase Wave`).not.toMatch(
        /\b[wW]aves?(?!Shaper)[A-Z0-9_]|[a-z](?<!Periodic)Waves?(?!Shaper)(?![a-z])/,
      );
    }

    expect(soundSrc).not.toMatch(/\bfor\s*\([^)]*\bof\b/);
    expect(soundSrc).not.toContain('`');
  });
});
