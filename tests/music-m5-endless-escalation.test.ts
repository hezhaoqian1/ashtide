import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  MAX_MUSIC_VOICES,
  ProceduralMusicEngine,
  type MusicStateInput,
} from '../src/audio/musicEngine.ts';
import {
  MAX_SPATIAL_PAN,
  type AudioBufferLike,
  type AudioBufferSourceNodeLike,
  type AudioContextLike,
  type AudioContextStateLike,
  type AudioEndedHandler,
  type AudioNodeLike,
  type AudioParamLike,
  type AudioToneShape,
  type BiquadFilterNodeLike,
  type DynamicsCompressorNodeLike,
  type GainNodeLike,
  type OscillatorNodeLike,
  type StereoPannerNodeLike,
} from '../src/audio/types.ts';
import type { TidebringerId } from '../src/sim/types.ts';

type ParamOpKind =
  | 'setValueAtTime'
  | 'linearRampToValueAtTime'
  | 'exponentialRampToValueAtTime'
  | 'cancelScheduledValues';

interface ParamOpRecord {
  readonly paramName: string;
  readonly op: ParamOpKind;
  readonly value: number;
  readonly time: number;
}

class MockAudioParam implements AudioParamLike {
  private _value: number;
  readonly ops: ParamOpRecord[] = [];
  private lastScheduledValue: number;
  private lastScheduledTime: number | null = null;
  private readonly paramName: string;
  private readonly violations: string[];
  private readonly minAllowed?: number;
  private readonly maxAllowed?: number;

  constructor(
    paramName: string,
    initialValue: number,
    violations: string[],
    minAllowed?: number,
    maxAllowed?: number,
  ) {
    this.paramName = paramName;
    this._value = initialValue;
    this.lastScheduledValue = initialValue;
    this.violations = violations;
    this.minAllowed = minAllowed;
    this.maxAllowed = maxAllowed;
  }

  get value(): number {
    return this._value;
  }

  set value(next: number) {
    this.checkBounds(next, 'value');
    this._value = next;
  }

  private checkBounds(v: number, op: string): void {
    if (!Number.isFinite(v)) {
      this.violations.push(`${this.paramName}.${op}: non-finite ${v}`);
      return;
    }
    if (this.minAllowed !== undefined && v < this.minAllowed) {
      this.violations.push(`${this.paramName}.${op}: ${v} < ${this.minAllowed}`);
    }
    if (this.maxAllowed !== undefined && v > this.maxAllowed) {
      this.violations.push(`${this.paramName}.${op}: ${v} > ${this.maxAllowed}`);
    }
  }

  setValueAtTime(value: number, startTime: number): void {
    this.checkBounds(value, 'setValueAtTime');
    if (!Number.isFinite(startTime) || startTime < 0) {
      this.violations.push(`${this.paramName}.setValueAtTime: invalid time ${startTime}`);
    }
    this.ops.push({ paramName: this.paramName, op: 'setValueAtTime', value, time: startTime });
    this._value = value;
    this.lastScheduledValue = value;
    this.lastScheduledTime = startTime;
  }

  linearRampToValueAtTime(value: number, endTime: number): void {
    this.checkBounds(value, 'linearRampToValueAtTime');
    if (!Number.isFinite(endTime) || endTime < 0) {
      this.violations.push(`${this.paramName}.linearRampToValueAtTime: invalid time ${endTime}`);
    }
    this.ops.push({
      paramName: this.paramName,
      op: 'linearRampToValueAtTime',
      value,
      time: endTime,
    });
    this._value = value;
    this.lastScheduledValue = value;
    this.lastScheduledTime = endTime;
  }

  exponentialRampToValueAtTime(value: number, endTime: number): void {
    if (!Number.isFinite(value) || value < 0.0001) {
      this.violations.push(`${this.paramName}.exp: target ${value} < 0.0001`);
    }
    if (!Number.isFinite(this.lastScheduledValue) || this.lastScheduledValue <= 0) {
      this.violations.push(`${this.paramName}.exp: start ${this.lastScheduledValue} <= 0`);
    }
    if (!Number.isFinite(endTime) || endTime < 0) {
      this.violations.push(`${this.paramName}.exp: invalid time ${endTime}`);
    }
    if (this.lastScheduledTime !== null && endTime <= this.lastScheduledTime) {
      this.violations.push(`${this.paramName}.exp: endTime ${endTime} <= ${this.lastScheduledTime}`);
    }
    this.ops.push({
      paramName: this.paramName,
      op: 'exponentialRampToValueAtTime',
      value,
      time: endTime,
    });
    this._value = value;
    this.lastScheduledValue = value;
    this.lastScheduledTime = endTime;
  }

  cancelScheduledValues(cancelTime: number): void {
    if (!Number.isFinite(cancelTime) || cancelTime < 0) {
      this.violations.push(`${this.paramName}.cancelScheduledValues: invalid time ${cancelTime}`);
    }
    this.ops.push({
      paramName: this.paramName,
      op: 'cancelScheduledValues',
      value: Number.NaN,
      time: cancelTime,
    });
    this.lastScheduledTime = null;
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
  readonly label: string;
  readonly gain: MockAudioParam;

  constructor(label: string, violations: string[]) {
    super();
    this.label = label;
    this.gain = new MockAudioParam(`${label}.gain`, 1, violations);
  }
}

class MockBiquadFilterNode extends MockAudioNode implements BiquadFilterNodeLike {
  readonly label: string;
  type: BiquadFilterType = 'lowpass';
  readonly frequency: MockAudioParam;
  readonly Q: MockAudioParam;

  constructor(label: string, violations: string[]) {
    super();
    this.label = label;
    this.frequency = new MockAudioParam(`${label}.frequency`, 350, violations);
    this.Q = new MockAudioParam(`${label}.Q`, 1, violations);
  }
}

class MockStereoPannerNode extends MockAudioNode implements StereoPannerNodeLike {
  readonly label: string;
  readonly pan: MockAudioParam;

  constructor(label: string, violations: string[]) {
    super();
    this.label = label;
    this.pan = new MockAudioParam(`${label}.pan`, 0, violations, -1, 1);
  }
}

class MockAudioBuffer implements AudioBufferLike {
  readonly length: number;
  readonly sampleRate: number;
  private readonly channels: Float32Array[];

  constructor(numberOfChannels: number, length: number, sampleRate: number) {
    this.length = length;
    this.sampleRate = sampleRate;
    const count = Math.max(1, numberOfChannels);
    this.channels = [];
    for (let i = 0; i < count; i += 1) {
      this.channels.push(new Float32Array(length));
    }
  }

  getChannelData(channel: number): Float32Array {
    const ch = this.channels[channel];
    if (!ch) {
      throw new RangeError(`Invalid channel ${channel}`);
    }
    return ch;
  }
}

class MockOscillatorNode extends MockAudioNode implements OscillatorNodeLike {
  type: OscillatorType = 'sine';
  readonly frequency: MockAudioParam;
  onended: AudioEndedHandler | null = null;
  startedAt: number | null = null;
  stoppedAt: number | null = null;
  stopCount = 0;

  constructor(label: string, violations: string[]) {
    super();
    this.frequency = new MockAudioParam(`${label}.frequency`, 440, violations);
  }

  start(when = 0): void {
    this.startedAt = when;
  }

  stop(when?: number): void {
    this.stopCount += 1;
    if (when !== undefined) {
      this.stoppedAt = when;
    }
  }

  triggerEnded(): void {
    const cb = this.onended;
    if (cb) {
      (cb as unknown as () => void)();
    }
  }
}

class MockBufferSourceNode extends MockAudioNode implements AudioBufferSourceNodeLike {
  buffer: AudioBufferLike | null = null;
  loop = false;
  onended: AudioEndedHandler | null = null;
  startedAt: number | null = null;
  stoppedAt: number | null = null;

  start(when = 0, _offset?: number): void {
    this.startedAt = when;
  }

  stop(when?: number): void {
    if (when !== undefined) {
      this.stoppedAt = when;
    }
  }

  triggerEnded(): void {
    const cb = this.onended;
    if (cb) {
      (cb as unknown as () => void)();
    }
  }
}

class MockEndlessAudioContext implements AudioContextLike {
  state: AudioContextStateLike;
  currentTime = 0;
  readonly sampleRate: number;
  readonly destination: MockAudioNode = new MockAudioNode();

  readonly oscillators: MockOscillatorNode[] = [];
  readonly bufferSources: MockBufferSourceNode[] = [];
  readonly gains: MockGainNode[] = [];
  readonly filters: MockBiquadFilterNode[] = [];
  readonly panners: MockStereoPannerNode[] = [];
  readonly violations: string[] = [];

  createStereoPanner?: () => StereoPannerNodeLike;
  createBufferCalls = 0;

  constructor(sampleRate = 48000, state: AudioContextStateLike = 'running', supportPan = true) {
    this.sampleRate = sampleRate;
    this.state = state;
    if (supportPan) {
      this.createStereoPanner = (): StereoPannerNodeLike => {
        const panner = new MockStereoPannerNode(`panner#${this.panners.length}`, this.violations);
        this.panners.push(panner);
        return panner;
      };
    }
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
    const osc = new MockOscillatorNode(`osc#${this.oscillators.length}`, this.violations);
    this.oscillators.push(osc);
    return osc;
  }

  createGain(): GainNodeLike {
    const gain = new MockGainNode(`gain#${this.gains.length}`, this.violations);
    this.gains.push(gain);
    return gain;
  }

  createBiquadFilter(): BiquadFilterNodeLike {
    const filter = new MockBiquadFilterNode(`filter#${this.filters.length}`, this.violations);
    this.filters.push(filter);
    return filter;
  }

  createBuffer(numberOfChannels: number, length: number, sampleRate: number): AudioBufferLike {
    this.createBufferCalls += 1;
    return new MockAudioBuffer(numberOfChannels, length, sampleRate);
  }

  createBufferSource(): AudioBufferSourceNodeLike {
    const src = new MockBufferSourceNode();
    this.bufferSources.push(src);
    return src;
  }

  createDynamicsCompressor(): DynamicsCompressorNodeLike {
    throw new Error('ProceduralMusicEngine must not create DynamicsCompressorNode');
  }
}

const COMBAT_ROOT_HZ = 73.4;
const ENDLESS_D5_HZ = COMBAT_ROOT_HZ * 8; // semitone 36 = 587.2 Hz
const ENDLESS_EB5_HZ = COMBAT_ROOT_HZ * Math.pow(2, 37 / 12); // ~622.1167 Hz
const ENDLESS_A5_HZ = COMBAT_ROOT_HZ * Math.pow(2, 43 / 12); // ~879.8059 Hz

function makeState(overrides: Partial<MusicStateInput> = {}): MusicStateInput {
  return {
    phase: 'combat',
    tide: 1,
    armoryOpen: false,
    showcaseOpen: false,
    bossWarningActive: false,
    bossWarningProgress: 0,
    activeBossId: null,
    activeBossForm: 1,
    activeBossHpRatio: 1,
    combatIntensity: 0.5,
    turretOverheated: false,
    climaxOutroAct: 'idle',
    tabHidden: false,
    ...overrides,
  };
}

function createHarness(sampleRate = 48000, supportPan = true) {
  const ctx = new MockEndlessAudioContext(sampleRate, 'running', supportPan);
  const masterGain = new MockGainNode('master', ctx.violations);
  const whiteBuf = new MockAudioBuffer(1, sampleRate, sampleRate);
  const pinkBuf = new MockAudioBuffer(1, sampleRate, sampleRate);
  return { ctx, masterGain, whiteBuf, pinkBuf };
}

function stepSimulation(
  engine: ProceduralMusicEngine,
  ctx: MockEndlessAudioContext,
  masterGain: AudioNodeLike,
  whiteBuf: AudioBufferLike | null,
  pinkBuf: AudioBufferLike | null,
  state: MusicStateInput,
  startSec: number,
  durationSec: number,
  dtSec = 0.04,
): number {
  let t = startSec;
  const end = startSec + durationSec;
  while (t <= end + 1e-9) {
    ctx.currentTime = t;
    engine.update(ctx, masterGain, whiteBuf, pinkBuf, state, t);
    t += dtSec;
  }
  return t;
}

function getLastScheduledValue(param: MockAudioParam): number {
  for (let i = param.ops.length - 1; i >= 0; i -= 1) {
    const op = param.ops[i];
    if (op && op.op !== 'cancelScheduledValues') {
      return op.value;
    }
  }
  return param.value;
}

function getVoiceFilter(source: MockAudioNode): MockBiquadFilterNode | null {
  for (const dest of source.connections) {
    if (dest instanceof MockBiquadFilterNode) {
      return dest;
    }
  }
  return null;
}

function getVoiceGain(source: MockAudioNode): MockGainNode | null {
  for (const dest of source.connections) {
    if (dest instanceof MockGainNode) {
      return dest;
    }
    if (dest instanceof MockBiquadFilterNode) {
      for (const fDest of dest.connections) {
        if (fDest instanceof MockGainNode) {
          return fDest;
        }
      }
    }
  }
  return null;
}

function getVoicePanner(source: MockAudioNode): MockStereoPannerNode | null {
  const gain = getVoiceGain(source);
  if (!gain) {
    return null;
  }
  for (const dest of gain.connections) {
    if (dest instanceof MockStereoPannerNode) {
      return dest;
    }
  }
  return null;
}

function getOscStartHz(osc: MockOscillatorNode): number {
  const firstOp = osc.frequency.ops[0];
  return firstOp ? firstOp.value : osc.frequency.value;
}

function getVoicePeakGain(source: MockAudioNode): number {
  const gain = getVoiceGain(source);
  if (!gain) {
    return 0;
  }
  const attackOp = gain.gain.ops[1];
  return attackOp ? attackOp.value : gain.gain.value;
}

function getVoiceAttackSec(source: MockAudioNode): number {
  const gain = getVoiceGain(source);
  if (!gain || gain.gain.ops.length < 2) {
    return 0;
  }
  return gain.gain.ops[1]!.time - gain.gain.ops[0]!.time;
}

function getVoiceSustainSec(source: MockAudioNode): number {
  const gain = getVoiceGain(source);
  if (!gain || gain.gain.ops.length < 3) {
    return 0;
  }
  if (gain.gain.ops[2]?.op === 'setValueAtTime') {
    return gain.gain.ops[2]!.time - gain.gain.ops[1]!.time;
  }
  return 0;
}

function getVoiceDurationSec(source: MockAudioNode): number {
  const gain = getVoiceGain(source);
  if (!gain || gain.gain.ops.length < 4) {
    return 0;
  }
  const startTime = gain.gain.ops[0]!.time;
  const endIdx = gain.gain.ops[2]?.op === 'setValueAtTime' ? 4 : 3;
  const endOp = gain.gain.ops[endIdx];
  return endOp ? endOp.time - startTime : 0;
}

function isEndlessTensionPulseOsc(osc: MockOscillatorNode): boolean {
  const filter = getVoiceFilter(osc);
  const peak = getVoicePeakGain(osc);
  return (
    osc.type === 'triangle' &&
    filter !== null &&
    filter.type === 'bandpass' &&
    Math.abs(filter.Q.value - 2.6) < 1e-4 &&
    peak >= 0.014 - 1e-6 &&
    peak <= 0.026 + 1e-6
  );
}

function isRedlineShimmerOsc(osc: MockOscillatorNode): boolean {
  const filter = getVoiceFilter(osc);
  const peak = getVoicePeakGain(osc);
  return (
    osc.type === 'triangle' &&
    filter !== null &&
    filter.type === 'bandpass' &&
    Math.abs(filter.Q.value - 2.2) < 1e-4 &&
    peak >= 0.028 - 1e-6 &&
    peak <= 0.042 + 1e-6
  );
}

function isBunkerHeartbeatOsc(osc: MockOscillatorNode): boolean {
  const startHz = getOscStartHz(osc);
  const peak = getVoicePeakGain(osc);
  return (
    osc.type === 'sine' &&
    getVoiceFilter(osc) === null &&
    (Math.abs(startHz - 52) < 1e-4 || Math.abs(startHz - 46) < 1e-4) &&
    peak <= 0.045 + 1e-9
  );
}

function assertAllVoiceEnvelopesValid(ctx: MockEndlessAudioContext): void {
  const voiceGains = ctx.gains.slice(2);
  expect(voiceGains.length).toBeGreaterThan(0);

  for (const g of voiceGains) {
    const ops = g.gain.ops;
    expect(ops.length).toBeGreaterThanOrEqual(4);
    expect(ops[0]?.op).toBe('setValueAtTime');
    expect(ops[0]?.value).toBe(0);

    expect(ops[1]?.op).toBe('linearRampToValueAtTime');
    expect(ops[1]?.value).toBeGreaterThanOrEqual(0.0001);
    expect(ops[1]?.value).toBeLessThanOrEqual(0.14 + 1e-9);

    const expIdx = ops[2]?.op === 'setValueAtTime' ? 3 : 2;
    const expOp = ops[expIdx];
    const tailOp = ops[expIdx + 1];
    expect(expOp?.op).toBe('exponentialRampToValueAtTime');
    expect(expOp?.value).toBeGreaterThanOrEqual(0.0001);
    expect(tailOp?.op).toBe('linearRampToValueAtTime');
    expect(tailOp?.value).toBe(0);
    if (expOp && tailOp) {
      expect(tailOp.time - expOp.time).toBeCloseTo(0.005, 5);
    }
  }
}

interface OscSignature {
  readonly type: OscillatorType;
  readonly startHz: number;
  readonly peakGain: number;
  readonly startedAt: number | null;
  readonly filterType: BiquadFilterType | null;
  readonly filterQ: number | null;
  readonly pan: number | null;
}

function snapshotOscillators(ctx: MockEndlessAudioContext): OscSignature[] {
  return ctx.oscillators.map((osc) => ({
    type: osc.type,
    startHz: Number(getOscStartHz(osc).toFixed(4)),
    peakGain: Number(getVoicePeakGain(osc).toFixed(6)),
    startedAt: osc.startedAt !== null ? Number(osc.startedAt.toFixed(6)) : null,
    filterType: getVoiceFilter(osc)?.type ?? null,
    filterQ: getVoiceFilter(osc) !== null ? Number(getVoiceFilter(osc)!.Q.value.toFixed(3)) : null,
    pan: getVoicePanner(osc)?.pan.value ?? null,
  }));
}

interface InternalEndlessAccess {
  readonly activeVoices: readonly { readonly priority: number; readonly fading: boolean }[];
  spawnToneVoice(
    shape: AudioToneShape,
    startHz: number,
    endHz: number | undefined,
    startTime: number,
    durationSec: number,
    attackSec: number,
    sustainSec: number,
    peakGain: number,
    priority: 1 | 2 | 3 | 4,
    pan?: number,
  ): void;
  spawnEndlessTensionPulse(
    step: number,
    bar: number,
    time: number,
    stepDur: number,
    endlessRatio: number,
  ): void;
}

describe('M5.21: Endless Mode (Tide 21+) Progressive Combat Music Escalation', () => {
  describe('1. Tide 1..20 exact regression lock (zero behavior delta)', () => {
    it('locks exact combat BPM 108..124, filter 650..2200Hz (480Hz overheat), and 0 Endless pulse voices across Tide 1..20', () => {
      for (let tide = 1; tide <= 20; tide += 1) {
        const expectedBpm = 108 + ((tide - 1) / 19) * 16;
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.45, seed: 0x5210 + tide });

        stepSimulation(
          engine,
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ phase: 'combat', tide, combatIntensity: 1.0 }),
          0,
          2.2,
        );

        expect(engine.getTelemetry().bpm, `tide ${tide} BPM`).toBeCloseTo(expectedBpm, 8);
        expect(getLastScheduledValue(ctx.filters[0]!.frequency), `tide ${tide} filter`).toBeCloseTo(
          2200,
          4,
        );
        expect(ctx.oscillators.filter(isEndlessTensionPulseOsc).length, `tide ${tide} pulse count`).toBe(0);
        expect(ctx.violations, `tide ${tide} violations`).toEqual([]);
        engine.dispose();
      }

      // Spot-check Tide 1 = 108.0 and Tide 20 = 124.0 exact plus overheat 480 Hz on Tide 20
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.45, seed: 0x5211 });
      engine.update(ctx, masterGain, whiteBuf, pinkBuf, makeState({ tide: 1, combatIntensity: 0 }), 0);
      expect(engine.getTelemetry().bpm).toBe(108);
      expect(getLastScheduledValue(ctx.filters[0]!.frequency)).toBe(650);

      ctx.currentTime = 0.25;
      engine.update(ctx, masterGain, whiteBuf, pinkBuf, makeState({ tide: 20, combatIntensity: 1 }), 0.25);
      expect(engine.getTelemetry().bpm).toBe(124);
      expect(getLastScheduledValue(ctx.filters[0]!.frequency)).toBe(2200);

      ctx.currentTime = 0.5;
      engine.update(
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeState({ tide: 20, combatIntensity: 1, turretOverheated: true }),
        0.5,
      );
      expect(getLastScheduledValue(ctx.filters[0]!.frequency)).toBe(480);
      expect(ctx.oscillators.filter(isEndlessTensionPulseOsc).length).toBe(0);
      expect(ctx.violations).toEqual([]);
      engine.dispose();
    });
  });

  describe('2. Monotonic Endless combat BPM curve (Tide 21..60+ saturation) & bunkerCritical composition', () => {
    it('escalates combat BPM smoothly from 124 (Tide 20) to 136 (Tide 60+) and composes cleanly with bunkerCritical', () => {
      const checkpoints: ReadonlyArray<{ readonly tide: number; readonly expectedBpm: number }> = [
        { tide: 20, expectedBpm: 124.0 },
        { tide: 21, expectedBpm: 124.3 },
        { tide: 25, expectedBpm: 125.5 },
        { tide: 30, expectedBpm: 127.0 },
        { tide: 40, expectedBpm: 130.0 },
        { tide: 50, expectedBpm: 133.0 },
        { tide: 60, expectedBpm: 136.0 },
        { tide: 80, expectedBpm: 136.0 },
        { tide: 120, expectedBpm: 136.0 },
      ];

      let prevBpm = -1;
      for (const cp of checkpoints) {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.45, seed: 0x5212 });

        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ tide: cp.tide, combatIntensity: 0.6, bunkerCritical: false }),
          0,
        );
        const bpm = engine.getTelemetry().bpm;
        expect(bpm, `tide ${cp.tide} base BPM`).toBeCloseTo(cp.expectedBpm, 6);
        expect(bpm, `monotonic at tide ${cp.tide}`).toBeGreaterThanOrEqual(prevBpm);
        if (cp.tide > 20 && cp.tide <= 60) {
          expect(bpm, `strictly rising at tide ${cp.tide}`).toBeGreaterThan(prevBpm);
        }
        prevBpm = bpm;

        // Bunker critical (+4%, capped <= 180) composes cleanly on top
        ctx.currentTime = 0.25;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ tide: cp.tide, combatIntensity: 0.6, bunkerCritical: true }),
          0.25,
        );
        const critBpm = engine.getTelemetry().bpm;
        expect(critBpm, `tide ${cp.tide} critical BPM`).toBeCloseTo(cp.expectedBpm * 1.04, 6);
        expect(critBpm, `tide ${cp.tide} critical <= 180`).toBeLessThanOrEqual(180);

        // Clean recovery back to Endless baseline when bunkerCritical clears
        ctx.currentTime = 0.5;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ tide: cp.tide, combatIntensity: 0.6, bunkerCritical: false }),
          0.5,
        );
        expect(engine.getTelemetry().bpm, `tide ${cp.tide} recovered BPM`).toBeCloseTo(cp.expectedBpm, 6);
        expect(ctx.violations).toEqual([]);
        engine.dispose();
      }
    });

    it('shortens sequencer step spacing proportionally to Endless BPM (Tide 40 & Tide 60)', () => {
      for (const tc of [
        { tide: 40, expectedBpm: 130.0 },
        { tide: 60, expectedBpm: 136.0 },
      ]) {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.45, seed: 0x5213 });
        stepSimulation(
          engine,
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ tide: tc.tide, combatIntensity: 0.5 }),
          0,
          4.2,
          0.025,
        );

        const pulses = ctx.oscillators.filter(isEndlessTensionPulseOsc);
        expect(pulses.length, `tide ${tc.tide} pulse count`).toBeGreaterThanOrEqual(4);
        const expectedStepDur = 60 / tc.expectedBpm / 4;
        // Pulses occur on steps 4 and 12 (8 steps apart)
        expect(pulses[1]!.startedAt! - pulses[0]!.startedAt!).toBeCloseTo(8 * expectedStepDur, 5);
        expect(pulses[2]!.startedAt! - pulses[1]!.startedAt!).toBeCloseTo(8 * expectedStepDur, 5);
        expect(ctx.violations).toEqual([]);
        engine.dispose();
      }
    });
  });

  describe('3. Progressive Endless combat filter lift, cap <= 2440 Hz, overheat 480 Hz preservation & redline composition', () => {
    it('lifts combat lowpass cutoff across Tide 20 -> 40 -> 60 -> 120, caps <= 2440 Hz, preserves 480 Hz overheat, and composes with redline', () => {
      const intensities = [0, 0.5, 1.0];
      for (const intensity of intensities) {
        const baseHz = 650 + intensity * 1550;
        const cases: ReadonlyArray<{ readonly tide: number; readonly expectedHz: number }> = [
          { tide: 20, expectedHz: baseHz },
          { tide: 40, expectedHz: Math.min(2440, baseHz + 120) },
          { tide: 60, expectedHz: Math.min(2440, baseHz + 240) },
          { tide: 120, expectedHz: Math.min(2440, baseHz + 240) },
        ];

        for (const c of cases) {
          const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
          const engine = new ProceduralMusicEngine({ musicVolume: 0.45, seed: 0x5214 });

          // Cold start reflects exact Endless filter cutoff immediately
          engine.update(
            ctx,
            masterGain,
            whiteBuf,
            pinkBuf,
            makeState({ tide: c.tide, combatIntensity: intensity, turretOverheated: false }),
            0,
          );
          const filter = ctx.filters[0]!;
          expect(getLastScheduledValue(filter.frequency), `tide ${c.tide} int ${intensity}`).toBeCloseTo(
            c.expectedHz,
            4,
          );
          expect(getLastScheduledValue(filter.frequency)).toBeLessThanOrEqual(2440 + 1e-6);

          // Redline composes cleanly on top of Endless lift (+14%, capped <= 3200 Hz)
          ctx.currentTime = 0.25;
          engine.update(
            ctx,
            masterGain,
            whiteBuf,
            pinkBuf,
            makeState({
              tide: c.tide,
              combatIntensity: intensity,
              turretOverheated: false,
              turretInRedline: true,
            }),
            0.25,
          );
          expect(
            getLastScheduledValue(filter.frequency),
            `tide ${c.tide} int ${intensity} redline`,
          ).toBeCloseTo(Math.min(3200, c.expectedHz * 1.14), 4);

          // Overheat STILL dips cleanly to 480 Hz even at Tide 60/120 with redline requested!
          ctx.currentTime = 0.5;
          engine.update(
            ctx,
            masterGain,
            whiteBuf,
            pinkBuf,
            makeState({
              tide: c.tide,
              combatIntensity: intensity,
              turretOverheated: true,
              turretInRedline: true,
            }),
            0.5,
          );
          expect(
            getLastScheduledValue(filter.frequency),
            `tide ${c.tide} int ${intensity} overheat`,
          ).toBeCloseTo(480, 4);

          // Recovering from overheat & redline restores exact Endless filter cutoff
          ctx.currentTime = 0.75;
          engine.update(
            ctx,
            masterGain,
            whiteBuf,
            pinkBuf,
            makeState({
              tide: c.tide,
              combatIntensity: intensity,
              turretOverheated: false,
              turretInRedline: false,
            }),
            0.75,
          );
          expect(
            getLastScheduledValue(filter.frequency),
            `tide ${c.tide} int ${intensity} recover`,
          ).toBeCloseTo(c.expectedHz, 4);
          expect(ctx.violations).toEqual([]);
          engine.dispose();
        }
      }

      // Cold-start overheat at Tide 60 must initialize directly to 480 Hz (no Endless bypass)
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.45, seed: 0x5215 });
      engine.update(
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeState({ tide: 60, combatIntensity: 1.0, turretOverheated: true, turretInRedline: true }),
        0,
      );
      expect(ctx.filters[0]!.frequency.ops[0]?.value).toBeCloseTo(480, 4);
      expect(ctx.violations).toEqual([]);
      engine.dispose();
    });
  });

  describe('4. Endless syncopated pulse layer (steps 3 & 11, D-Phrygian D5/Eb5/A5, pan ±0.26, gain 0.014..0.026)', () => {
    it('enforces exact activation gate: tide > 20 && (intensity >= 0.45 || tide >= 31)', () => {
      const gateCases: ReadonlyArray<{
        readonly tide: number;
        readonly intensity: number;
        readonly expectActive: boolean;
      }> = [
        { tide: 20, intensity: 1.0, expectActive: false },
        { tide: 21, intensity: 0.44, expectActive: false },
        { tide: 21, intensity: 0.45, expectActive: true },
        { tide: 30, intensity: 0.0, expectActive: false },
        { tide: 30, intensity: 0.44, expectActive: false },
        { tide: 30, intensity: 0.45, expectActive: true },
        { tide: 31, intensity: 0.0, expectActive: true },
        { tide: 40, intensity: 0.1, expectActive: true },
        { tide: 60, intensity: 0.0, expectActive: true },
      ];

      for (const gc of gateCases) {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.45, seed: 0x5216 });
        stepSimulation(
          engine,
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ tide: gc.tide, combatIntensity: gc.intensity }),
          0,
          2.6,
          0.025,
        );
        const pulses = ctx.oscillators.filter(isEndlessTensionPulseOsc);
        if (gc.expectActive) {
          expect(pulses.length, `tide=${gc.tide}, int=${gc.intensity} should spawn`).toBeGreaterThanOrEqual(2);
        } else {
          expect(pulses.length, `tide=${gc.tide}, int=${gc.intensity} should be silent`).toBe(0);
        }
        expect(ctx.violations).toEqual([]);
        engine.dispose();
      }
    });

    it('emits exact D5/Eb5/A5 D-Phrygian pitches, bandpass sweep, ±0.26 pan, envelope, and scaled gain 0.014..0.026 on steps 3 & 11', () => {
      const gainCases: ReadonlyArray<{ readonly tide: number; readonly expectedGain: number }> = [
        { tide: 21, expectedGain: 0.014 + (1 / 40) * 0.012 },
        { tide: 40, expectedGain: 0.014 + 0.5 * 0.012 },
        { tide: 60, expectedGain: 0.026 },
        { tide: 120, expectedGain: 0.026 },
      ];

      for (const gc of gainCases) {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({
          musicVolume: 0.45,
          spatialPanEnabled: true,
          seed: 0x5217,
        });
        stepSimulation(
          engine,
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ tide: gc.tide, combatIntensity: 0.5 }),
          0,
          4.2,
          0.025,
        );

        const pulses = ctx.oscillators.filter(isEndlessTensionPulseOsc);
        expect(pulses.length, `tide ${gc.tide} >= 4 pulses across 2 bars`).toBeGreaterThanOrEqual(4);

        const bpm = gc.tide >= 60 ? 136 : 124 + ((gc.tide - 20) / 40) * 12;
        const stepDur = 60 / bpm / 4;
        const expectedDur = Math.max(0.032, Math.min(0.25, stepDur * 0.55));
        // Step 0 anchors at t = 0 + REANCHOR_LEAD_SEC (0.02)
        const expectedSteps = [3, 11, 19, 27];
        const expectedHz = [ENDLESS_D5_HZ, ENDLESS_A5_HZ, ENDLESS_EB5_HZ, ENDLESS_A5_HZ];
        const expectedPans = [-0.26, 0.26, -0.26, 0.26];

        for (let i = 0; i < 4; i += 1) {
          const osc = pulses[i]!;
          const filter = getVoiceFilter(osc)!;
          const panner = getVoicePanner(osc)!;
          const hz = getOscStartHz(osc);

          expect(osc.type).toBe('triangle');
          expect(osc.startedAt!, `tide ${gc.tide} pulse[${i}] startTime`).toBeCloseTo(
            0.02 + expectedSteps[i]! * stepDur,
            5,
          );
          expect(hz, `tide ${gc.tide} pulse[${i}] hz`).toBeCloseTo(expectedHz[i]!, 3);
          expect(hz, `tide ${gc.tide} pulse[${i}] >= 580 Hz`).toBeGreaterThanOrEqual(580);

          expect(filter.type).toBe('bandpass');
          expect(filter.Q.value).toBeCloseTo(2.6, 5);
          expect(filter.frequency.ops[0]?.value).toBeCloseTo(hz * 1.35, 2);
          expect(filter.frequency.ops[1]?.op).toBe('exponentialRampToValueAtTime');
          expect(filter.frequency.ops[1]?.value).toBeCloseTo(hz * 0.95, 2);

          expect(getVoicePeakGain(osc), `tide ${gc.tide} pulse[${i}] peakGain`).toBeCloseTo(
            gc.expectedGain,
            6,
          );
          expect(getVoicePeakGain(osc)).toBeLessThanOrEqual(0.026 + 1e-9);
          expect(getVoiceAttackSec(osc)).toBeCloseTo(0.004, 5);
          expect(getVoiceSustainSec(osc)).toBeCloseTo(0.012, 5);
          expect(getVoiceDurationSec(osc)).toBeCloseTo(expectedDur, 5);

          expect(panner).not.toBeNull();
          expect(panner.pan.value).toBeCloseTo(expectedPans[i]!, 5);
          expect(Math.abs(panner.pan.value)).toBeLessThanOrEqual(MAX_SPATIAL_PAN);
        }

        assertAllVoiceEnvelopesValid(ctx);
        expect(ctx.violations).toEqual([]);
        engine.dispose();
      }

      // Spatial pan disabled -> pulse still fires with zero panners created
      const hMono = createHarness(48000, true);
      const eMono = new ProceduralMusicEngine({
        musicVolume: 0.45,
        spatialPanEnabled: false,
        seed: 0x5218,
      });
      stepSimulation(
        eMono,
        hMono.ctx,
        hMono.masterGain,
        hMono.whiteBuf,
        hMono.pinkBuf,
        makeState({ tide: 45, combatIntensity: 0.5 }),
        0,
        2.4,
        0.025,
      );
      const monoPulses = hMono.ctx.oscillators.filter(isEndlessTensionPulseOsc);
      expect(monoPulses.length).toBeGreaterThanOrEqual(2);
      expect(hMono.ctx.panners.length).toBe(0);
      expect(hMono.ctx.violations).toEqual([]);
      eMono.dispose();
    });

    it('fires reliably at high combatIntensity (0.70 / 0.85 / 1.00) with and without redline + bunkerCritical, with zero hot-loop Math.pow', () => {
      const highCases: ReadonlyArray<{
        readonly label: string;
        readonly tide: number;
        readonly intensity: number;
        readonly redline: boolean;
        readonly bunkerCritical: boolean;
      }> = [
        { label: 'T50 int=0.70', tide: 50, intensity: 0.7, redline: false, bunkerCritical: false },
        { label: 'T50 int=0.85', tide: 50, intensity: 0.85, redline: false, bunkerCritical: false },
        { label: 'T60 int=1.00', tide: 60, intensity: 1.0, redline: false, bunkerCritical: false },
        { label: 'T60 int=1.00 + redline + bunker', tide: 60, intensity: 1.0, redline: true, bunkerCritical: true },
        { label: 'T999999 int=1.00', tide: 999999, intensity: 1.0, redline: false, bunkerCritical: false },
      ];

      for (const hc of highCases) {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.45, seed: 0x5219 });
        const powSpy = vi.spyOn(Math, 'pow');
        try {
          stepSimulation(
            engine,
            ctx,
            masterGain,
            whiteBuf,
            pinkBuf,
            makeState({
              tide: hc.tide,
              combatIntensity: hc.intensity,
              turretInRedline: hc.redline,
              bunkerCritical: hc.bunkerCritical,
            }),
            0,
            4.2,
            0.025,
          );
          const endlessPulses = ctx.oscillators.filter(isEndlessTensionPulseOsc);
          expect(endlessPulses.length, `${hc.label} pulses`).toBeGreaterThanOrEqual(2);
          expect(powSpy.mock.calls.length, `${hc.label} hot-loop Math.pow calls`).toBe(0);
        } finally {
          powSpy.mockRestore();
        }
        assertAllVoiceEnvelopesValid(ctx);
        expect(ctx.violations, hc.label).toEqual([]);
        engine.dispose();
      }
    });

    it('coexists cleanly with Redline shimmer (steps 6/14) and Bunker heartbeat (steps 0/3) during Endless combat', () => {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.45, seed: 0x5219 });
      stepSimulation(
        engine,
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeState({
          tide: 50,
          combatIntensity: 0.6,
          turretInRedline: true,
          bunkerCritical: true,
        }),
        0,
        4.2,
        0.025,
      );

      const endlessPulses = ctx.oscillators.filter(isEndlessTensionPulseOsc);
      const redlineShimmers = ctx.oscillators.filter(isRedlineShimmerOsc);
      const heartbeats = ctx.oscillators.filter(isBunkerHeartbeatOsc);

      // Step 3 politely yields when bunker dub brings activeVoices to MAX_MUSIC_VOICES - 1;
      // step 11 fires cleanly every bar alongside redline (6/14) and bunker heartbeat (0/3).
      expect(endlessPulses.length).toBeGreaterThanOrEqual(2);
      expect(redlineShimmers.length).toBeGreaterThanOrEqual(4);
      expect(heartbeats.length).toBeGreaterThanOrEqual(4);
      assertAllVoiceEnvelopesValid(ctx);
      expect(ctx.violations).toEqual([]);
      engine.dispose();
    });
  });

  describe('5. Strict headroom guard (MAX_MUSIC_VOICES - 1), lifecycle guards & zero node leaks', () => {
    it('spawns when activeVoices <= MAX_MUSIC_VOICES - 2, refuses with zero steals at MAX_MUSIC_VOICES - 1 and MAX_MUSIC_VOICES', () => {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.45, seed: 0x521a });
      expect(engine.attachGraphIfNeeded(ctx, masterGain, whiteBuf, pinkBuf, 1.0)).toBe(true);
      const internal = engine as unknown as InternalEndlessAccess;

      // Fill 6 long-lived priority-1 voices (MAX_MUSIC_VOICES - 2)
      for (let i = 0; i < MAX_MUSIC_VOICES - 2; i += 1) {
        internal.spawnToneVoice('sine', 220 + i * 20, undefined, 1.0, 2.0, 0.01, 0.2, 0.03, 1);
      }
      expect(internal.activeVoices.length).toBe(MAX_MUSIC_VOICES - 2);
      const oscCountBefore6 = ctx.oscillators.length;

      // 6 < MAX_MUSIC_VOICES - 1 (7): MUST spawn cleanly, leaving 1 free voice slot
      internal.spawnEndlessTensionPulse(3, 0, 1.05, 0.11, 0.8);
      expect(ctx.oscillators.length).toBe(oscCountBefore6 + 1);
      expect(internal.activeVoices.length).toBe(MAX_MUSIC_VOICES - 1);
      for (let i = 0; i < oscCountBefore6; i += 1) {
        expect(ctx.oscillators[i]!.stopCount).toBe(1);
      }

      // Now at MAX_MUSIC_VOICES - 1 (7): MUST NOT spawn and MUST NOT steal even priority-1 voices
      const oscCountAt7 = ctx.oscillators.length;
      internal.spawnEndlessTensionPulse(11, 0, 1.1, 0.11, 1.0);
      expect(ctx.oscillators.length).toBe(oscCountAt7);
      expect(internal.activeVoices.length).toBe(MAX_MUSIC_VOICES - 1);
      for (let i = 0; i < oscCountAt7; i += 1) {
        expect(ctx.oscillators[i]!.stopCount).toBe(1);
        expect(internal.activeVoices[i]!.fading).toBe(false);
      }

      // Fill the 8th slot to reach MAX_MUSIC_VOICES (8): MUST STILL refuse with zero steals
      internal.spawnToneVoice('sine', 360, undefined, 1.12, 2.0, 0.01, 0.2, 0.03, 1);
      expect(internal.activeVoices.length).toBe(MAX_MUSIC_VOICES);
      const oscCountAt8 = ctx.oscillators.length;
      internal.spawnEndlessTensionPulse(3, 1, 1.15, 0.11, 1.0);
      expect(ctx.oscillators.length).toBe(oscCountAt8);
      expect(internal.activeVoices.length).toBe(MAX_MUSIC_VOICES);
      for (let i = 0; i < oscCountAt8; i += 1) {
        expect(ctx.oscillators[i]!.stopCount).toBe(1);
      }

      expect(ctx.violations).toEqual([]);
      engine.dispose();
    });

    it('blocks spawnEndlessTensionPulse when disposed, suspended, muted, disabled, wrong step, or non-positive/NaN ratio', () => {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.45, seed: 0x521b });
      expect(engine.attachGraphIfNeeded(ctx, masterGain, whiteBuf, pinkBuf, 1.0)).toBe(true);
      const internal = engine as unknown as InternalEndlessAccess;

      // Wrong steps and invalid ratios
      internal.spawnEndlessTensionPulse(0, 0, 1.0, 0.12, 0.8);
      internal.spawnEndlessTensionPulse(4, 0, 1.0, 0.12, 0.8);
      internal.spawnEndlessTensionPulse(6, 0, 1.0, 0.12, 0.8);
      internal.spawnEndlessTensionPulse(12, 0, 1.0, 0.12, 0.8);
      internal.spawnEndlessTensionPulse(14, 0, 1.0, 0.12, 0.8);
      internal.spawnEndlessTensionPulse(3, 0, 1.0, 0.12, 0);
      internal.spawnEndlessTensionPulse(3, 0, 1.0, 0.12, -0.5);
      internal.spawnEndlessTensionPulse(3, 0, 1.0, 0.12, Number.NaN);
      internal.spawnEndlessTensionPulse(3, 0, 1.0, 0.12, Number.POSITIVE_INFINITY);
      expect(ctx.oscillators.length).toBe(0);

      // musicEnabled = false
      engine.setEnabled(false);
      internal.spawnEndlessTensionPulse(3, 0, 1.0, 0.12, 1.0);
      expect(ctx.oscillators.length).toBe(0);
      engine.setEnabled(true);

      // musicVolume = 0
      engine.setVolume(0);
      internal.spawnEndlessTensionPulse(3, 0, 1.0, 0.12, 1.0);
      expect(ctx.oscillators.length).toBe(0);
      engine.setVolume(0.45);

      // suspended
      engine.suspend(1.0);
      internal.spawnEndlessTensionPulse(3, 0, 1.05, 0.12, 1.0);
      expect(ctx.oscillators.length).toBe(0);

      // disposed
      engine.dispose();
      internal.spawnEndlessTensionPulse(3, 0, 1.1, 0.12, 1.0);
      expect(ctx.oscillators.length).toBe(0);
      expect(ctx.violations).toEqual([]);
    });

    it('actively fades and disconnects an in-flight Endless pulse before natural expiry on suspend(), reset(), and dispose()', () => {
      const actions: ReadonlyArray<{
        readonly name: string;
        readonly checkActiveFade: boolean;
        readonly run: (engine: ProceduralMusicEngine, ctx: MockEndlessAudioContext, now: number) => void;
      }> = [
        {
          name: 'suspend() mid-pulse',
          checkActiveFade: true,
          run: (engine, ctx, now) => {
            ctx.currentTime = now;
            engine.suspend(now);
            // Strictly after 5ms fade + 20ms grace (now + 0.025) and strictly before natural expiry (t0 + dur)
            ctx.currentTime = now + 0.03;
            engine.getTelemetry();
          },
        },
        {
          name: 'reset() mid-pulse',
          checkActiveFade: true,
          run: (engine, ctx, now) => {
            ctx.currentTime = now;
            engine.reset(false);
            ctx.currentTime = now + 0.03;
            engine.getTelemetry();
          },
        },
        {
          name: 'dispose() mid-pulse',
          checkActiveFade: false,
          run: (engine, ctx, now) => {
            ctx.currentTime = now;
            engine.dispose();
          },
        },
      ];

      for (const action of actions) {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.45, seed: 0x521c });
        let targetPulse: MockOscillatorNode | null = null;
        let t = 0;
        while (t < 3.0 && targetPulse === null) {
          ctx.currentTime = t;
          engine.update(
            ctx,
            masterGain,
            whiteBuf,
            pinkBuf,
            makeState({ tide: 50, combatIntensity: 0.6 }),
            t,
          );
          const pulses = ctx.oscillators.filter(isEndlessTensionPulseOsc);
          for (let i = pulses.length - 1; i >= 0; i -= 1) {
            const candidate = pulses[i]!;
            if (candidate.startedAt !== null && candidate.stoppedAt !== null && candidate.stoppedAt - candidate.startedAt >= 0.055) {
              targetPulse = candidate;
              break;
            }
          }
          t += 0.025;
        }
        expect(targetPulse, `${action.name}: captured live pulse`).not.toBeNull();
        const pulse = targetPulse!;
        const startSec = pulse.startedAt!;
        const naturalEndSec = pulse.stoppedAt!;
        const cutNow = startSec + 0.015;
        expect(cutNow + 0.03, `${action.name}: prune time strictly < natural end`).toBeLessThan(naturalEndSec);

        // Advance right into the middle of the captured pulse (before natural expiry)
        ctx.currentTime = cutNow;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ tide: 50, combatIntensity: 0.6 }),
          cutNow,
        );
        expect(pulse.disconnectCount, `${action.name}: still active prior to cut`).toBe(0);

        action.run(engine, ctx, cutNow);

        const filter = getVoiceFilter(pulse)!;
        const gain = getVoiceGain(pulse)!;
        const panner = getVoicePanner(pulse)!;
        if (action.checkActiveFade) {
          expect(pulse.stopCount, `${action.name}: rescheduled early stop`).toBeGreaterThanOrEqual(2);
          expect(pulse.stoppedAt!, `${action.name}: stopped <= cutNow + 0.01`).toBeLessThanOrEqual(cutNow + 0.01 + 1e-6);
          const hasCancelAtNow = gain.gain.ops.some(
            (op) => op.op === 'cancelScheduledValues' && Math.abs(op.time - cutNow) < 1e-6,
          );
          expect(hasCancelAtNow, `${action.name}: cancelScheduledValues(cutNow)`).toBe(true);
        }
        expect(pulse.disconnectCount, `${action.name}: osc disconnected`).toBeGreaterThanOrEqual(1);
        expect(filter.disconnectCount, `${action.name}: filter disconnected`).toBeGreaterThanOrEqual(1);
        expect(gain.disconnectCount, `${action.name}: gain disconnected`).toBeGreaterThanOrEqual(1);
        expect(panner.disconnectCount, `${action.name}: panner disconnected`).toBeGreaterThanOrEqual(1);
        expect(ctx.violations, action.name).toEqual([]);
        engine.dispose();
      }
    });
  });

  describe('6. Non-combat modes receive ZERO Endless combat BPM/filter/pulse leaks at Tide 50', () => {
    it('keeps boss themes (all 4 Tidebringers x 3 forms) 100% identical at Tide 50 vs Tide 20', () => {
      const bosses: readonly TidebringerId[] = [
        'tidebringer-ironspine',
        'tidebringer-veilcaster',
        'tidebringer-breachfang',
        'tidebringer-ashencrown',
      ];

      for (const bossId of bosses) {
        for (const form of [1, 2, 3] as const) {
          const h20 = createHarness();
          const e20 = new ProceduralMusicEngine({ musicVolume: 0.45, seed: 0x521d });
          stepSimulation(
            e20,
            h20.ctx,
            h20.masterGain,
            h20.whiteBuf,
            h20.pinkBuf,
            makeState({ phase: 'combat', tide: 20, activeBossId: bossId, activeBossForm: form }),
            0,
            2.2,
          );

          const h50 = createHarness();
          const e50 = new ProceduralMusicEngine({ musicVolume: 0.45, seed: 0x521d });
          stepSimulation(
            e50,
            h50.ctx,
            h50.masterGain,
            h50.whiteBuf,
            h50.pinkBuf,
            makeState({ phase: 'combat', tide: 50, activeBossId: bossId, activeBossForm: form }),
            0,
            2.2,
          );

          expect(e50.getTelemetry().bpm, `${bossId} F${form} BPM`).toBe(e20.getTelemetry().bpm);
          expect(
            getLastScheduledValue(h50.ctx.filters[0]!.frequency),
            `${bossId} F${form} filter`,
          ).toBe(getLastScheduledValue(h20.ctx.filters[0]!.frequency));
          expect(snapshotOscillators(h50.ctx), `${bossId} F${form} oscillators`).toEqual(
            snapshotOscillators(h20.ctx),
          );
          expect(h50.ctx.oscillators.filter(isEndlessTensionPulseOsc).length).toBe(0);
          expect(h50.ctx.violations).toEqual([]);
          e20.dispose();
          e50.dispose();
        }
      }
    });

    it('keeps boss_warning, intermission, armory, victory, defeat, and climax_outro 100% free of Endless combat leaks at Tide 50', () => {
      const nonCombatCases: ReadonlyArray<{
        readonly name: string;
        readonly state: Partial<MusicStateInput>;
        readonly expectedMode: string;
        readonly expectedBpm: number;
        readonly expectedFilterHz: number;
      }> = [
        {
          name: 'boss_warning',
          state: {
            phase: 'combat',
            bossWarningActive: true,
            bossWarningProgress: 0.5,
            activeBossId: 'tidebringer-veilcaster',
          },
          expectedMode: 'boss_warning',
          expectedBpm: 116 + 0.5 * 36,
          expectedFilterHz: 360 + 0.5 * 1640,
        },
        {
          name: 'intermission',
          state: { phase: 'intermission', combatIntensity: 1.0 },
          expectedMode: 'intermission',
          expectedBpm: 84,
          expectedFilterHz: 520,
        },
        {
          name: 'upgrade (intermission)',
          state: { phase: 'upgrade', combatIntensity: 1.0 },
          expectedMode: 'intermission',
          expectedBpm: 84,
          expectedFilterHz: 520,
        },
        {
          name: 'armory',
          state: { phase: 'combat', armoryOpen: true, combatIntensity: 1.0 },
          expectedMode: 'armory',
          expectedBpm: 72,
          expectedFilterHz: 420,
        },
        {
          name: 'victory',
          state: { phase: 'victory', climaxOutroAct: 'settlement', combatIntensity: 1.0 },
          expectedMode: 'victory',
          expectedBpm: 72,
          expectedFilterHz: 1350,
        },
        {
          name: 'defeat',
          state: { phase: 'defeat', combatIntensity: 1.0 },
          expectedMode: 'defeat',
          expectedBpm: 0,
          expectedFilterHz: 380,
        },
        {
          name: 'climax_outro detonation',
          state: { phase: 'combat', climaxOutroAct: 'detonation', combatIntensity: 1.0 },
          expectedMode: 'climax_outro',
          expectedBpm: 0,
          expectedFilterHz: 380,
        },
        {
          name: 'climax_outro tide_recede',
          state: { phase: 'victory', climaxOutroAct: 'tide_recede', combatIntensity: 1.0 },
          expectedMode: 'climax_outro',
          expectedBpm: 68,
          expectedFilterHz: 1450,
        },
      ];

      for (const nc of nonCombatCases) {
        const h20 = createHarness();
        const e20 = new ProceduralMusicEngine({ musicVolume: 0.45, seed: 0x521e });
        stepSimulation(
          e20,
          h20.ctx,
          h20.masterGain,
          h20.whiteBuf,
          h20.pinkBuf,
          makeState({ ...nc.state, tide: 20 }),
          0,
          2.2,
        );

        const h50 = createHarness();
        const e50 = new ProceduralMusicEngine({ musicVolume: 0.45, seed: 0x521e });
        stepSimulation(
          e50,
          h50.ctx,
          h50.masterGain,
          h50.whiteBuf,
          h50.pinkBuf,
          makeState({ ...nc.state, tide: 50 }),
          0,
          2.2,
        );

        expect(e50.getTelemetry().mode, nc.name).toBe(nc.expectedMode);
        expect(e50.getTelemetry().bpm, `${nc.name} BPM`).toBeCloseTo(nc.expectedBpm, 5);
        expect(getLastScheduledValue(h50.ctx.filters[0]!.frequency), `${nc.name} filter`).toBeCloseTo(
          nc.expectedFilterHz,
          4,
        );
        expect(snapshotOscillators(h50.ctx), `${nc.name} oscillators`).toEqual(
          snapshotOscillators(h20.ctx),
        );
        expect(h50.ctx.oscillators.filter(isEndlessTensionPulseOsc).length, `${nc.name} pulses`).toBe(0);
        expect(h50.ctx.violations, nc.name).toEqual([]);
        e20.dispose();
        e50.dispose();
      }
    });
  });

  describe('7. Extreme inputs & low sample-rate Nyquist safety', () => {
    it('handles NaN, Infinity, -Infinity, negative, zero, and huge (999999) tide safely with zero throws', () => {
      const extremeCases: ReadonlyArray<{
        readonly label: string;
        readonly tide: number;
        readonly intensity: number;
        readonly expectedBpm: number;
        readonly expectedFilterHz: number;
        readonly expectPulse: boolean;
      }> = [
        {
          label: 'NaN',
          tide: Number.NaN,
          intensity: 1.0,
          expectedBpm: 108,
          expectedFilterHz: 2200,
          expectPulse: false,
        },
        {
          label: '+Infinity',
          tide: Number.POSITIVE_INFINITY,
          intensity: 1.0,
          expectedBpm: 108,
          expectedFilterHz: 2200,
          expectPulse: false,
        },
        {
          label: '-Infinity',
          tide: Number.NEGATIVE_INFINITY,
          intensity: 1.0,
          expectedBpm: 108,
          expectedFilterHz: 2200,
          expectPulse: false,
        },
        {
          label: '-10',
          tide: -10,
          intensity: 1.0,
          expectedBpm: 108,
          expectedFilterHz: 2200,
          expectPulse: false,
        },
        {
          label: '0',
          tide: 0,
          intensity: 1.0,
          expectedBpm: 108,
          expectedFilterHz: 2200,
          expectPulse: false,
        },
        {
          label: '999999 (moderate intensity -> pulse fires at cap)',
          tide: 999999,
          intensity: 0.6,
          expectedBpm: 136,
          expectedFilterHz: 650 + 0.6 * 1550 + 240,
          expectPulse: true,
        },
        {
          label: '999999 (max intensity -> filter cap 2440 Hz & pulse still fires)',
          tide: 999999,
          intensity: 1.0,
          expectedBpm: 136,
          expectedFilterHz: 2440,
          expectPulse: true,
        },
      ];

      for (const ec of extremeCases) {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.45, seed: 0x521f });

        expect(() =>
          stepSimulation(
            engine,
            ctx,
            masterGain,
            whiteBuf,
            pinkBuf,
            makeState({ tide: ec.tide, combatIntensity: ec.intensity }),
            0,
            2.2,
            0.025,
          ),
        ).not.toThrow();

        const tel = engine.getTelemetry();
        expect(Number.isFinite(tel.bpm), `${ec.label} finite BPM`).toBe(true);
        expect(tel.bpm, `${ec.label} BPM`).toBeCloseTo(ec.expectedBpm, 5);
        expect(getLastScheduledValue(ctx.filters[0]!.frequency), `${ec.label} filter`).toBeCloseTo(
          ec.expectedFilterHz,
          4,
        );
        const pulses = ctx.oscillators.filter(isEndlessTensionPulseOsc);
        if (ec.expectPulse) {
          expect(pulses.length, `${ec.label} pulses`).toBeGreaterThanOrEqual(2);
          for (const p of pulses) {
            expect(getVoicePeakGain(p)).toBeCloseTo(0.026, 6);
          }
        } else if (ec.tide <= 20 || !Number.isFinite(ec.tide)) {
          expect(pulses.length, `${ec.label} zero pulses`).toBe(0);
        }
        expect(ctx.violations, ec.label).toEqual([]);
        engine.dispose();
      }
    });

    it('clamps all Endless filter & pulse frequencies strictly within Nyquist safety on low sample rates (8000/4000/2000/1000 Hz)', () => {
      const sampleRates = [8000, 4000, 2000, 1000];
      for (const sr of sampleRates) {
        const maxNyquistSafe = sr * 0.45;
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness(sr);
        const engine = new ProceduralMusicEngine({ musicVolume: 0.45, seed: 0x5220 + sr });

        stepSimulation(
          engine,
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ tide: 80, combatIntensity: 1.0, turretInRedline: true, bunkerCritical: true }),
          0,
          4.2,
          0.025,
        );

        const pulses = ctx.oscillators.filter(isEndlessTensionPulseOsc);
        expect(pulses.length, `sr=${sr} pulses spawned`).toBeGreaterThanOrEqual(2);

        for (const osc of ctx.oscillators) {
          for (const op of osc.frequency.ops) {
            expect(op.value, `sr=${sr} osc <= ${maxNyquistSafe}`).toBeLessThanOrEqual(
              maxNyquistSafe + 1e-6,
            );
            expect(op.value).toBeGreaterThanOrEqual(20);
          }
        }
        for (const flt of ctx.filters) {
          for (const op of flt.frequency.ops) {
            if (op.op !== 'cancelScheduledValues') {
              expect(op.value, `sr=${sr} filter <= ${maxNyquistSafe}`).toBeLessThanOrEqual(
                maxNyquistSafe + 1e-6,
              );
              expect(op.value).toBeGreaterThanOrEqual(20);
            }
          }
        }

        assertAllVoiceEnvelopesValid(ctx);
        expect(ctx.violations, `sr=${sr} violations`).toEqual([]);
        engine.dispose();
      }
    });
  });

  describe('8. Static hygiene invariants on src/audio/musicEngine.ts', () => {
    it('enforces all hard static hygiene invariants and M5.21 Endless constants', () => {
      const source = readFileSync(resolve(process.cwd(), 'src/audio/musicEngine.ts'), 'utf8');
      const forbiddenStandaloneOrZombie = /(?:^|[^a-z])waves?(?:[^a-z]|$)|\bzombies?\b|僵尸|丧尸/i;
      const forbiddenCamelWave =
        /\b[wW]aves?(?!Shaper)[A-Z0-9_]|[a-z](?<!Periodic)Waves?(?!Shaper)(?![a-z])/;

      expect(forbiddenStandaloneOrZombie.test(source)).toBe(false);
      expect(forbiddenCamelWave.test(source)).toBe(false);
      expect(/\bany\b/.test(source)).toBe(false);
      expect(/\bMath\s*\.\s*random\b/.test(source)).toBe(false);
      expect(/\bsetTargetAtTime\b/.test(source)).toBe(false);
      expect(/\bcreateBuffer\s*\(/.test(source)).toBe(false);
      expect(/\bfor\s*\([^)]*\bof\b/.test(source)).toBe(false);
      expect(source.includes('`')).toBe(false);
      expect(/@ts-ignore|eslint-disable|console\.log/.test(source)).toBe(false);

      expect(source.includes('ENDLESS_START_TIDE = 20')).toBe(true);
      expect(source.includes('ENDLESS_ESCALATION_SPAN_TIDES = 40')).toBe(true);
      expect(source.includes('ENDLESS_COMBAT_MAX_BPM_BONUS = 12')).toBe(true);
      expect(source.includes('ENDLESS_COMBAT_MAX_FILTER_BONUS_HZ = 240')).toBe(true);
      expect(source.includes('ENDLESS_COMBAT_MAX_FILTER_HZ = 2440')).toBe(true);
      expect(source.includes('ENDLESS_PULSE_MAX_GAIN = 0.026')).toBe(true);
      expect(source.includes('ENDLESS_PULSE_PAN = 0.26')).toBe(true);
    });
  });
});
