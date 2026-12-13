import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  MAX_MUSIC_VOICES,
  ProceduralMusicEngine,
  type MusicStateInput,
} from '../src/audio/musicEngine.ts';
import {
  MAX_SPATIAL_PAN,
  SPATIAL_PAN_DEADZONE,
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
    if (this.onended) {
      (this.onended as unknown as (this: unknown, ev?: unknown) => void).call(this, {
        target: this,
      });
    }
  }
}

class MockBufferSourceNode extends MockAudioNode implements AudioBufferSourceNodeLike {
  buffer: AudioBufferLike | null = null;
  loop = false;
  onended: AudioEndedHandler | null = null;
  startedAt: number | null = null;
  stoppedAt: number | null = null;
  stopCount = 0;

  start(when = 0, _offset?: number): void {
    this.startedAt = when;
  }

  stop(when?: number): void {
    this.stopCount += 1;
    if (when !== undefined) {
      this.stoppedAt = when;
    }
  }

  triggerEnded(): void {
    if (this.onended) {
      (this.onended as unknown as (this: unknown, ev?: unknown) => void).call(this, {
        target: this,
      });
    }
  }
}

class MockTideClearAudioContext implements AudioContextLike {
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

  constructor(
    options: {
      sampleRate?: number;
      state?: AudioContextStateLike;
      withStereoPanner?: boolean;
      throwOnStereoPanner?: boolean;
    } = {},
  ) {
    this.sampleRate = options.sampleRate ?? 48000;
    this.state = options.state ?? 'running';
    if (options.withStereoPanner !== false) {
      this.createStereoPanner = (): StereoPannerNodeLike => {
        if (options.throwOnStereoPanner) {
          throw new Error('StereoPanner unsupported');
        }
        const panner = new MockStereoPannerNode(`panner#${this.panners.length}`, this.violations);
        this.panners.push(panner);
        return panner;
      };
    }
  }

  totalCreatedNodes(): number {
    return (
      this.oscillators.length +
      this.bufferSources.length +
      this.gains.length +
      this.filters.length +
      this.panners.length
    );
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

// ============================================================================
// Constants & Helpers
// ============================================================================

const REANCHOR_LEAD_SEC = 0.02;
const COMBAT_ROOT_HZ = 73.4;
const HIT1_HZ = COMBAT_ROOT_HZ * 4; // 293.6 Hz (D4)
const HIT2_HZ = HIT1_HZ * Math.fround(Math.pow(2, 7 / 12)); // ~439.903 Hz (A4 ascending +7st)
const CADENCE_STEP_SEC = 0.13;
const CADENCE_COOLDOWN_SEC = 0.8;
const HIT1_DUR_SEC = 0.22;
const HIT1_ATTACK_SEC = 0.012;
const HIT1_SUSTAIN_SEC = 0.04;
const HIT1_GAIN = 0.052;
const HIT1_FILTER_Q = 1.5;
const HIT1_PAN = -0.18;
const HIT2_DUR_SEC = 0.34;
const HIT2_ATTACK_SEC = 0.014;
const HIT2_SUSTAIN_SEC = 0.06;
const HIT2_GAIN = 0.048;
const HIT2_FILTER_Q = 1.6;
const HIT2_PAN = 0.2;
const FILTER_START_MULT = 1.45;
const FILTER_END_MULT = 1.05;

interface InternalTideClearAccess {
  triggerTideClearResolutionCadence(nowSec: number): void;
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
  readonly activeVoices: ReadonlyArray<{
    readonly source: MockOscillatorNode | MockBufferSourceNode | null;
    readonly priority: number;
  }>;
  lastTideClearCadenceSec: number;
  nextStepTime: number;
  stepIndex: number;
  barIndex: number;
}

function createHarness(
  options: {
    sampleRate?: number;
    state?: AudioContextStateLike;
    withStereoPanner?: boolean;
    throwOnStereoPanner?: boolean;
  } = {},
) {
  const ctx = new MockTideClearAudioContext(options);
  const masterGain = new MockGainNode('master', ctx.violations);
  const whiteBuf = new MockAudioBuffer(1, 24000, ctx.sampleRate);
  const pinkBuf = new MockAudioBuffer(1, 24000, ctx.sampleRate);
  return { ctx, masterGain, whiteBuf, pinkBuf };
}

function makeState(overrides: Partial<MusicStateInput> = {}): MusicStateInput {
  return {
    phase: 'combat',
    tide: 4,
    armoryOpen: false,
    showcaseOpen: false,
    bossWarningActive: false,
    bossWarningProgress: 0,
    activeBossId: null,
    activeBossForm: 1,
    activeBossHpRatio: 1,
    combatIntensity: 0.45,
    turretOverheated: false,
    turretInRedline: false,
    bunkerCritical: false,
    climaxOutroAct: 'idle',
    tabHidden: false,
    ...overrides,
  };
}

function stepSimulation(
  engine: ProceduralMusicEngine,
  ctx: MockTideClearAudioContext,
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

function getVoiceFilter(source: MockAudioNode): MockBiquadFilterNode | null {
  for (let i = 0; i < source.connections.length; i += 1) {
    const dest = source.connections[i];
    if (dest instanceof MockBiquadFilterNode) {
      return dest;
    }
  }
  return null;
}

function getVoiceGain(source: MockAudioNode): MockGainNode | null {
  for (let i = 0; i < source.connections.length; i += 1) {
    const dest = source.connections[i];
    if (dest instanceof MockGainNode) {
      return dest;
    }
    if (dest instanceof MockBiquadFilterNode) {
      for (let j = 0; j < dest.connections.length; j += 1) {
        const fDest = dest.connections[j];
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
  for (let i = 0; i < gain.connections.length; i += 1) {
    const dest = gain.connections[i];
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

function getFilterStartHz(filter: MockBiquadFilterNode): number {
  const firstOp = filter.frequency.ops[0];
  return firstOp ? firstOp.value : filter.frequency.value;
}

function getFilterEndHz(filter: MockBiquadFilterNode): number | null {
  const secondOp = filter.frequency.ops[1];
  return secondOp && secondOp.op === 'exponentialRampToValueAtTime' ? secondOp.value : null;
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

function getLastScheduledValue(param: MockAudioParam): number | undefined {
  for (let i = param.ops.length - 1; i >= 0; i -= 1) {
    const op = param.ops[i];
    if (op !== undefined && op.op !== 'cancelScheduledValues' && Number.isFinite(op.value)) {
      return op.value;
    }
  }
  return undefined;
}

/**
 * Unique M5.19 Tide-Clear Resolution Cadence signatures:
 * - Hit 1: triangle + bandpass (Q=1.5), peakGain=0.052, dur=0.22s, attack=0.012s, sustain=0.04s
 * - Hit 2: triangle + bandpass (Q=1.6), peakGain=0.048, dur=0.34s, attack=0.014s, sustain=0.06s
 * Completely disjoint from:
 * - M5.13 Boss Defeat Hit 1 (unfiltered triangle, gain=0.048) & Hit 2 (Q=1.6, gain=0.052, dur=0.36s)
 * - M5.16 Overheat Recovery Lift (Q=1.8, gain=0.036, dur=0.24s, ascending osc & filter sweep)
 * - Intermission sub (unfiltered sine, gain=0.085) & shimmer (unfiltered triangle, gain=0.044)
 */
function isTideClearHit1(osc: MockOscillatorNode): boolean {
  const filter = getVoiceFilter(osc);
  return (
    osc.type === 'triangle' &&
    filter !== null &&
    filter.type === 'bandpass' &&
    Math.abs(filter.Q.value - HIT1_FILTER_Q) < 1e-5 &&
    Math.abs(getVoicePeakGain(osc) - HIT1_GAIN) < 1e-6 &&
    Math.abs(getVoiceDurationSec(osc) - HIT1_DUR_SEC) < 1e-5 &&
    Math.abs(getVoiceAttackSec(osc) - HIT1_ATTACK_SEC) < 1e-5 &&
    Math.abs(getVoiceSustainSec(osc) - HIT1_SUSTAIN_SEC) < 1e-5
  );
}

function isTideClearHit2(osc: MockOscillatorNode): boolean {
  const filter = getVoiceFilter(osc);
  return (
    osc.type === 'triangle' &&
    filter !== null &&
    filter.type === 'bandpass' &&
    Math.abs(filter.Q.value - HIT2_FILTER_Q) < 1e-5 &&
    Math.abs(getVoicePeakGain(osc) - HIT2_GAIN) < 1e-6 &&
    Math.abs(getVoiceDurationSec(osc) - HIT2_DUR_SEC) < 1e-5 &&
    Math.abs(getVoiceAttackSec(osc) - HIT2_ATTACK_SEC) < 1e-5 &&
    Math.abs(getVoiceSustainSec(osc) - HIT2_SUSTAIN_SEC) < 1e-5
  );
}

function isTideClearOsc(osc: MockOscillatorNode): boolean {
  return isTideClearHit1(osc) || isTideClearHit2(osc);
}

function isBossDefeatCadenceHit2(osc: MockOscillatorNode): boolean {
  const filter = getVoiceFilter(osc);
  return (
    osc.type === 'triangle' &&
    filter !== null &&
    filter.type === 'bandpass' &&
    Math.abs(filter.Q.value - 1.6) < 1e-5 &&
    Math.abs(getVoicePeakGain(osc) - 0.052) < 1e-6 &&
    Math.abs(getVoiceDurationSec(osc) - 0.36) < 1e-5
  );
}

function isOverheatRecoveryLiftOsc(osc: MockOscillatorNode): boolean {
  const filter = getVoiceFilter(osc);
  return (
    osc.type === 'triangle' &&
    filter !== null &&
    filter.type === 'bandpass' &&
    Math.abs(filter.Q.value - 1.8) < 1e-4 &&
    Math.abs(getVoicePeakGain(osc) - 0.036) < 1e-5
  );
}

function assertAllVoiceEnvelopesValid(ctx: MockTideClearAudioContext): void {
  const voiceGains = ctx.gains.slice(2);
  expect(voiceGains.length).toBeGreaterThan(0);

  for (let i = 0; i < voiceGains.length; i += 1) {
    const g = voiceGains[i]!;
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

function assertTideClearPairMatchesContract(
  hit1: MockOscillatorNode,
  hit2: MockOscillatorNode,
  transitionNowSec: number,
  expectStereo: boolean,
  label: string,
): void {
  // Hit 1: D4 (293.6Hz) bandpass triangle, dur=0.22s, attack=0.012s, sustain=0.04s, gain=0.052, Q=1.5, pan=-0.18
  expect(hit1.type, `${label} hit1 type`).toBe('triangle');
  const actualHit1Hz = getOscStartHz(hit1);
  expect(actualHit1Hz, `${label} hit1 exact D4 Hz`).toBeCloseTo(HIT1_HZ, 3);
  expect(actualHit1Hz, `${label} hit1 literal 293.6Hz`).toBeCloseTo(293.6, 3);
  expect(hit1.startedAt, `${label} hit1 t0`).toBeCloseTo(transitionNowSec + REANCHOR_LEAD_SEC, 6);
  expect(hit1.stoppedAt, `${label} hit1 stopTime`).toBeCloseTo(
    transitionNowSec + REANCHOR_LEAD_SEC + HIT1_DUR_SEC + 0.005,
    6,
  );
  expect(getVoiceDurationSec(hit1), `${label} hit1 dur`).toBeCloseTo(HIT1_DUR_SEC, 5);
  expect(getVoiceAttackSec(hit1), `${label} hit1 attack`).toBeCloseTo(HIT1_ATTACK_SEC, 5);
  expect(getVoiceSustainSec(hit1), `${label} hit1 sustain`).toBeCloseTo(HIT1_SUSTAIN_SEC, 5);
  expect(getVoicePeakGain(hit1), `${label} hit1 gain`).toBeCloseTo(HIT1_GAIN, 6);

  const hit1Filter = getVoiceFilter(hit1);
  expect(hit1Filter, `${label} hit1 filter`).not.toBeNull();
  expect(hit1Filter!.type, `${label} hit1 bandpass`).toBe('bandpass');
  expect(hit1Filter!.Q.value, `${label} hit1 Q`).toBeCloseTo(HIT1_FILTER_Q, 5);
  expect(getFilterStartHz(hit1Filter!), `${label} hit1 filterStart`).toBeCloseTo(
    HIT1_HZ * FILTER_START_MULT,
    2,
  );
  expect(getFilterEndHz(hit1Filter!), `${label} hit1 filterEnd`).toBeCloseTo(
    HIT1_HZ * FILTER_END_MULT,
    2,
  );

  const hit1Panner = getVoicePanner(hit1);
  if (expectStereo) {
    expect(hit1Panner, `${label} hit1 panner`).not.toBeNull();
    expect(hit1Panner!.pan.value, `${label} hit1 pan`).toBeCloseTo(HIT1_PAN, 5);
    expect(Math.abs(hit1Panner!.pan.value)).toBeGreaterThanOrEqual(SPATIAL_PAN_DEADZONE);
    expect(Math.abs(hit1Panner!.pan.value)).toBeLessThanOrEqual(MAX_SPATIAL_PAN);
  } else {
    expect(hit1Panner, `${label} hit1 mono`).toBeNull();
  }

  // Hit 2: A4 (~440.0Hz, +7st from D4) bandpass triangle, dur=0.34s, attack=0.014s, sustain=0.06s, gain=0.048, Q=1.6, pan=+0.20
  expect(hit2.type, `${label} hit2 type`).toBe('triangle');
  const actualHit2Hz = getOscStartHz(hit2);
  expect(actualHit2Hz, `${label} hit2 exact +7st Hz`).toBeCloseTo(HIT2_HZ, 3);
  expect(actualHit2Hz, `${label} hit2 within 0.15Hz of A4 440.0Hz`).toBeCloseTo(440.0, 0);
  expect(Math.abs(actualHit2Hz - 440.0), `${label} hit2 A4 precision`).toBeLessThan(0.15);
  expect(actualHit2Hz / actualHit1Hz, `${label} exact perfect-5th ratio`).toBeCloseTo(
    Math.pow(2, 7 / 12),
    4,
  );
  expect(hit2.startedAt, `${label} hit2 t1`).toBeCloseTo(
    transitionNowSec + REANCHOR_LEAD_SEC + CADENCE_STEP_SEC,
    6,
  );
  expect(hit2.startedAt! - hit1.startedAt!, `${label} exact 0.13s spacing`).toBeCloseTo(
    CADENCE_STEP_SEC,
    6,
  );
  expect(hit2.stoppedAt, `${label} hit2 stopTime`).toBeCloseTo(
    transitionNowSec + REANCHOR_LEAD_SEC + CADENCE_STEP_SEC + HIT2_DUR_SEC + 0.005,
    6,
  );
  expect(getVoiceDurationSec(hit2), `${label} hit2 dur`).toBeCloseTo(HIT2_DUR_SEC, 5);
  expect(getVoiceAttackSec(hit2), `${label} hit2 attack`).toBeCloseTo(HIT2_ATTACK_SEC, 5);
  expect(getVoiceSustainSec(hit2), `${label} hit2 sustain`).toBeCloseTo(HIT2_SUSTAIN_SEC, 5);
  expect(getVoicePeakGain(hit2), `${label} hit2 gain`).toBeCloseTo(HIT2_GAIN, 6);

  const hit2Filter = getVoiceFilter(hit2);
  expect(hit2Filter, `${label} hit2 filter`).not.toBeNull();
  expect(hit2Filter!.type, `${label} hit2 bandpass`).toBe('bandpass');
  expect(hit2Filter!.Q.value, `${label} hit2 Q`).toBeCloseTo(HIT2_FILTER_Q, 5);
  expect(getFilterStartHz(hit2Filter!), `${label} hit2 filterStart`).toBeCloseTo(
    HIT2_HZ * FILTER_START_MULT,
    2,
  );
  expect(getFilterEndHz(hit2Filter!), `${label} hit2 filterEnd`).toBeCloseTo(
    HIT2_HZ * FILTER_END_MULT,
    2,
  );

  const hit2Panner = getVoicePanner(hit2);
  if (expectStereo) {
    expect(hit2Panner, `${label} hit2 panner`).not.toBeNull();
    expect(hit2Panner!.pan.value, `${label} hit2 pan`).toBeCloseTo(HIT2_PAN, 5);
    expect(Math.abs(hit2Panner!.pan.value)).toBeGreaterThanOrEqual(SPATIAL_PAN_DEADZONE);
    expect(Math.abs(hit2Panner!.pan.value)).toBeLessThanOrEqual(MAX_SPATIAL_PAN);
  } else {
    expect(hit2Panner, `${label} hit2 mono`).toBeNull();
  }
}

interface OscSnapshot {
  readonly type: OscillatorType;
  readonly startHz: number;
  readonly peakGain: number;
  readonly startedAt: number | null;
  readonly dur: number;
  readonly filterType: BiquadFilterType | null;
  readonly filterStartHz: number | null;
  readonly filterEndHz: number | null;
  readonly filterQ: number | null;
  readonly pan: number | null;
}

function snapshotOscillators(ctx: MockTideClearAudioContext): OscSnapshot[] {
  return ctx.oscillators.map((osc) => {
    const flt = getVoiceFilter(osc);
    return {
      type: osc.type,
      startHz: Number(getOscStartHz(osc).toFixed(4)),
      peakGain: Number(getVoicePeakGain(osc).toFixed(6)),
      startedAt: osc.startedAt !== null ? Number(osc.startedAt.toFixed(6)) : null,
      dur: Number(getVoiceDurationSec(osc).toFixed(6)),
      filterType: flt?.type ?? null,
      filterStartHz: flt ? Number(getFilterStartHz(flt).toFixed(4)) : null,
      filterEndHz:
        flt && getFilterEndHz(flt) !== null ? Number(getFilterEndHz(flt)!.toFixed(4)) : null,
      filterQ: flt?.Q.value ?? null,
      pan: getVoicePanner(osc)?.pan.value ?? null,
    };
  });
}

// ============================================================================
// M5.19 Test Suite: Tide-Clear Modal Resolution Cadence (combat -> intermission)
// ============================================================================

describe('M5.19: ProceduralMusicEngine Tide-Clear Modal Resolution Cadence (combat -> intermission)', () => {
  describe('1. Exact 2-hit synthesis contract (D4 293.6Hz -> A4 ~440Hz, 0.13s spacing, bandpass, stereo & mono fallback)', () => {
    it('emits exact 2-hit ascending perfect-5th cadence on live combat -> intermission without re-firing in steady intermission', () => {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({
        musicVolume: 0.45,
        spatialPanEnabled: true,
        seed: 0x5190,
      });

      // Warm up active combat cleanly (0 tide-clear cadences)
      const clearNow = stepSimulation(
        engine,
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeState({ phase: 'combat', tide: 4, combatIntensity: 0.55 }),
        0,
        0.32,
        0.04,
      );
      expect(engine.getTelemetry().mode).toBe('combat');
      expect(ctx.oscillators.filter(isTideClearOsc).length).toBe(0);

      // Clear normal combat tide -> enter intermission
      const before = ctx.oscillators.length;
      ctx.currentTime = clearNow;
      engine.update(
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeState({ phase: 'intermission', tide: 4, combatIntensity: 0 }),
        clearNow,
      );

      expect(engine.getTelemetry().mode).toBe('intermission');
      expect(getLastScheduledValue(ctx.filters[0]!.frequency)).toBeCloseTo(520, 1);

      const spawned = ctx.oscillators.slice(before);
      const hit1s = spawned.filter(isTideClearHit1);
      const hit2s = spawned.filter(isTideClearHit2);
      expect(hit1s.length).toBe(1);
      expect(hit2s.length).toBe(1);

      assertTideClearPairMatchesContract(
        hit1s[0]!,
        hit2s[0]!,
        clearNow,
        true,
        'combat->intermission',
      );

      // Staying in steady intermission for 1.5s MUST emit 0 additional tide-clear cadences
      const countAfterTrigger = ctx.oscillators.filter(isTideClearOsc).length;
      stepSimulation(
        engine,
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeState({ phase: 'intermission', tide: 4, combatIntensity: 0 }),
        clearNow + 0.04,
        1.5,
        0.04,
      );
      expect(ctx.oscillators.filter(isTideClearOsc).length).toBe(countAfterTrigger);
      expect(ctx.createBufferCalls).toBe(0);
      expect(ctx.violations).toEqual([]);
      assertAllVoiceEnvelopesValid(ctx);
      engine.dispose();
    });

    it('fires exact 2-hit cadence on combat -> upgrade, does not double-fire on upgrade -> intermission, and stays mutually exclusive with M5.16 overheat recovery', () => {
      for (const tide of [1, 4, 9, 14, 19, 24] as const) {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({
          musicVolume: 0.45,
          spatialPanEnabled: true,
          seed: 0x5191 + tide,
        });

        // Prime combat (including simultaneous turretOverheated=true so combat->upgrade clears overheat on same frame)
        ctx.currentTime = 0;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({
            phase: 'combat',
            tide,
            combatIntensity: 0.6,
            turretOverheated: true,
            turretInRedline: false,
            bunkerCritical: tide >= 14,
          }),
          0,
        );
        expect(engine.getTelemetry().mode).toBe('combat');

        // Transition combat -> upgrade (maps to mode='intermission'), clearing turretOverheated simultaneously
        const clearNow = 0.08;
        const before = ctx.oscillators.length;
        ctx.currentTime = clearNow;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({
            phase: 'upgrade',
            tide,
            combatIntensity: 0,
            turretOverheated: false,
            bunkerCritical: tide >= 14,
          }),
          clearNow,
        );

        const spawned = ctx.oscillators.slice(before);
        const hit1s = spawned.filter(isTideClearHit1);
        const hit2s = spawned.filter(isTideClearHit2);
        expect(hit1s.length, `tide ${tide}: 1 hit1`).toBe(1);
        expect(hit2s.length, `tide ${tide}: 1 hit2`).toBe(1);
        // M5.16 must NOT stack when leaving combat into intermission/upgrade
        expect(spawned.filter(isOverheatRecoveryLiftOsc).length, `tide ${tide}: 0 M5.16 lifts`).toBe(
          0,
        );
        assertTideClearPairMatchesContract(
          hit1s[0]!,
          hit2s[0]!,
          clearNow,
          true,
          `tide ${tide} combat->upgrade`,
        );

        // Moving upgrade -> intermission stays in mode='intermission' -> 0 extra cadence hits
        const beforeIntermission = ctx.oscillators.length;
        ctx.currentTime = 1.2;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ phase: 'intermission', tide, combatIntensity: 0 }),
          1.2,
        );
        expect(ctx.oscillators.slice(beforeIntermission).filter(isTideClearOsc).length).toBe(0);
        expect(ctx.violations, `tide ${tide}`).toEqual([]);
        engine.dispose();
      }
    });

    it('recenters live & future-scheduled cadence panners on setSpatialPanEnabled(false) and falls back cleanly to mono when disabled, absent, or throwing', () => {
      // 1) Live setSpatialPanEnabled(false) mid-cadence: Hit 1 playing -> 15ms ramp; Hit 2 future -> snap to 0
      {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.45, spatialPanEnabled: true });

        ctx.currentTime = 0;
        engine.update(ctx, masterGain, whiteBuf, pinkBuf, makeState({ phase: 'combat', tide: 3 }), 0);

        const before = ctx.oscillators.length;
        ctx.currentTime = 0.01;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ phase: 'intermission', tide: 3 }),
          0.01,
        );

        const spawned = ctx.oscillators.slice(before);
        const hit1 = spawned.find(isTideClearHit1)!;
        const hit2 = spawned.find(isTideClearHit2)!;
        const hit1Panner = getVoicePanner(hit1)!;
        const hit2Panner = getVoicePanner(hit2)!;
        expect(hit1Panner).not.toBeNull();
        expect(hit2Panner).not.toBeNull();
        expect(hit1Panner.pan.value).toBeCloseTo(HIT1_PAN, 5);
        expect(hit2Panner.pan.value).toBeCloseTo(HIT2_PAN, 5);

        // At t = 0.08: Hit 1 started at 0.03 (playing), Hit 2 starts at 0.16 (future-scheduled)
        ctx.currentTime = 0.08;
        engine.setSpatialPanEnabled(false);

        const hit1LastOp = hit1Panner.pan.ops[hit1Panner.pan.ops.length - 1]!;
        expect(hit1LastOp.op).toBe('linearRampToValueAtTime');
        expect(hit1LastOp.value).toBe(0);
        expect(hit1LastOp.time).toBeCloseTo(0.08 + 0.015, 6);
        expect(hit1Panner.pan.value).toBe(0);

        const hit2LastOp = hit2Panner.pan.ops[hit2Panner.pan.ops.length - 1]!;
        expect(hit2LastOp.op).toBe('setValueAtTime');
        expect(hit2LastOp.value).toBe(0);
        expect(hit2Panner.pan.value).toBe(0);

        // Redundant setSpatialPanEnabled(false) must not re-cancel in-flight recenter ramp
        const hit1OpCount = hit1Panner.pan.ops.length;
        const hit2OpCount = hit2Panner.pan.ops.length;
        ctx.currentTime = 0.085;
        engine.setSpatialPanEnabled(false);
        expect(hit1Panner.pan.ops.length).toBe(hit1OpCount);
        expect(hit2Panner.pan.ops.length).toBe(hit2OpCount);

        expect(ctx.violations).toEqual([]);
        engine.dispose();
      }

      // 2) Mono fallback matrix: spatialPanEnabled=false, missing createStereoPanner, throwing createStereoPanner
      const monoConfigs: ReadonlyArray<{
        readonly label: string;
        readonly spatialPanEnabled: boolean;
        readonly withStereoPanner: boolean;
        readonly throwOnStereoPanner: boolean;
      }> = [
        {
          label: 'spatialPanEnabled=false',
          spatialPanEnabled: false,
          withStereoPanner: true,
          throwOnStereoPanner: false,
        },
        {
          label: 'no createStereoPanner',
          spatialPanEnabled: true,
          withStereoPanner: false,
          throwOnStereoPanner: false,
        },
        {
          label: 'createStereoPanner throws',
          spatialPanEnabled: true,
          withStereoPanner: true,
          throwOnStereoPanner: true,
        },
      ];

      for (const cfg of monoConfigs) {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness({
          withStereoPanner: cfg.withStereoPanner,
          throwOnStereoPanner: cfg.throwOnStereoPanner,
        });
        const engine = new ProceduralMusicEngine({
          musicVolume: 0.45,
          spatialPanEnabled: cfg.spatialPanEnabled,
        });

        ctx.currentTime = 0;
        engine.update(ctx, masterGain, whiteBuf, pinkBuf, makeState({ phase: 'combat', tide: 3 }), 0);

        const before = ctx.oscillators.length;
        ctx.currentTime = 0.08;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ phase: 'intermission', tide: 3 }),
          0.08,
        );

        const spawned = ctx.oscillators.slice(before);
        const hit1 = spawned.find(isTideClearHit1)!;
        const hit2 = spawned.find(isTideClearHit2)!;
        expect(hit1, `${cfg.label}: hit1`).toBeDefined();
        expect(hit2, `${cfg.label}: hit2`).toBeDefined();
        assertTideClearPairMatchesContract(hit1, hit2, 0.08, false, cfg.label);

        expect(getVoiceGain(hit1)!.connections[0], `${cfg.label}: hit1 wired directly to master filter`).toBe(
          ctx.filters[0],
        );
        expect(getVoiceGain(hit2)!.connections[0], `${cfg.label}: hit2 wired directly to master filter`).toBe(
          ctx.filters[0],
        );
        expect(ctx.panners.length, `${cfg.label}: 0 panners allocated`).toBe(0);
        expect(ctx.violations, cfg.label).toEqual([]);
        engine.dispose();
      }
    });
  });

  describe('2. End-to-end engine.update() same-frame lookahead survival (6/8 P3/P4-only occupancy, zero P1/P2 fodder)', () => {
    it('protects both Hit 1 & Hit 2 (priority 4, disconnectCount=0, stopCount=1, cancelScheduledValues=0) against same-frame intermission lookahead step 0', () => {
      const scenarios: ReadonlyArray<{
        readonly name: string;
        readonly seedPriorities: ReadonlyArray<3 | 4>;
        readonly nextStepOffsetSec: number;
        readonly targetPhase: 'intermission' | 'upgrade';
      }> = [
        {
          name: '6/8 [4,4,3,3,3,3] with nextStepTime in [now, now+0.02) -> intermission',
          seedPriorities: [4, 4, 3, 3, 3, 3],
          nextStepOffsetSec: 0.01,
          targetPhase: 'intermission',
        },
        {
          name: '6/8 [4,4,4,3,3,3] with nextStepTime in [now+0.02, now+0.12) -> upgrade',
          seedPriorities: [4, 4, 4, 3, 3, 3],
          nextStepOffsetSec: 0.06,
          targetPhase: 'upgrade',
        },
      ];

      for (const sc of scenarios) {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.45, spatialPanEnabled: true });
        const internal = engine as unknown as InternalTideClearAccess;

        // Frame 1: prime active combat playback
        ctx.currentTime = 0;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ phase: 'combat', tide: 8, combatIntensity: 0.85 }),
          0,
        );

        // Advance past initial voices so we control exact 6/8 P3/P4-only occupancy (ZERO P1/P2 fodder)
        const now = 2.0;
        ctx.currentTime = now;
        engine.getTelemetry();
        expect(engine.getTelemetry().activeMusicVoices, `${sc.name}: clean before seeding`).toBe(0);

        for (let i = 0; i < sc.seedPriorities.length; i += 1) {
          internal.spawnToneVoice(
            'sawtooth',
            160 + i * 20,
            undefined,
            now - 0.05,
            1.4,
            0.01,
            0.2,
            0.05,
            sc.seedPriorities[i]!,
          );
        }
        expect(engine.getTelemetry().activeMusicVoices, `${sc.name}: seeded 6/8`).toBe(6);

        // Position nextStepTime directly inside the same-frame lookahead window
        internal.stepIndex = 4;
        internal.barIndex = 1;
        internal.nextStepTime = now + sc.nextStepOffsetSec;

        const oscBefore = ctx.oscillators.length;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ phase: sc.targetPhase, tide: 8, combatIntensity: 0 }),
          now,
        );

        const spawned = ctx.oscillators.slice(oscBefore);
        const hit1s = spawned.filter(isTideClearHit1);
        const hit2s = spawned.filter(isTideClearHit2);
        expect(hit1s.length, `${sc.name}: Hit 1 spawned`).toBe(1);
        expect(hit2s.length, `${sc.name}: Hit 2 spawned`).toBe(1);
        // Confirm same-frame lookahead actually scheduled intermission step 0 sub voice too
        expect(spawned.length, `${sc.name}: lookahead scheduled step 0 sub`).toBeGreaterThan(2);

        const hit1 = hit1s[0]!;
        const hit2 = hit2s[0]!;
        for (const [label, osc] of [
          ['Hit 1', hit1],
          ['Hit 2', hit2],
        ] as const) {
          const gain = getVoiceGain(osc);
          expect(gain, `${sc.name} ${label}: gain attached`).not.toBeNull();
          expect(osc.disconnectCount, `${sc.name} ${label}: disconnectCount === 0`).toBe(0);
          expect(osc.stopCount, `${sc.name} ${label}: stopCount === 1`).toBe(1);
          expect(
            gain!.gain.ops.filter((op) => op.op === 'cancelScheduledValues').length,
            `${sc.name} ${label}: cancelScheduledValues === 0`,
          ).toBe(0);
          expect(
            internal.activeVoices.some((v) => v.source === osc),
            `${sc.name} ${label}: remains active`,
          ).toBe(true);
          expect(
            internal.activeVoices.find((v) => v.source === osc)?.priority,
            `${sc.name} ${label}: priority === 4`,
          ).toBe(4);
        }

        expect(engine.getTelemetry().activeMusicVoices).toBeLessThanOrEqual(MAX_MUSIC_VOICES);
        expect(ctx.violations, sc.name).toEqual([]);
        assertAllVoiceEnvelopesValid(ctx);
        engine.dispose();
      }

      // Live high-intensity combat warmup (redline + bunkerCritical) -> intermission
      {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.45, spatialPanEnabled: true });
        const internal = engine as unknown as InternalTideClearAccess;

        const t = stepSimulation(
          engine,
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({
            phase: 'combat',
            tide: 14,
            combatIntensity: 1.0,
            turretInRedline: true,
            bunkerCritical: true,
          }),
          0,
          0.6,
          0.03,
        );
        const before = ctx.oscillators.length;
        ctx.currentTime = t;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ phase: 'intermission', tide: 14, combatIntensity: 0 }),
          t,
        );

        const cadence = ctx.oscillators.slice(before).filter(isTideClearOsc);
        expect(cadence.length).toBeGreaterThanOrEqual(1);
        for (let i = 0; i < cadence.length; i += 1) {
          const osc = cadence[i]!;
          expect(osc.disconnectCount).toBe(0);
          expect(osc.stopCount).toBe(1);
          expect(
            getVoiceGain(osc)!.gain.ops.filter((op) => op.op === 'cancelScheduledValues').length,
          ).toBe(0);
          expect(internal.activeVoices.find((v) => v.source === osc)?.priority).toBe(4);
        }
        expect(engine.getTelemetry().activeMusicVoices).toBeLessThanOrEqual(MAX_MUSIC_VOICES);
        expect(ctx.violations).toEqual([]);
        engine.dispose();
      }
    });
  });

  describe('3. Strict zero-preemption headroom discipline (8/8 full, 7/8 partial, 6/8 exact full 2-hit)', () => {
    it('emits 0 voices, steals 0 voices, and preserves cooldown at 8/8 full capacity (for both P1 and P4 beds)', () => {
      for (const existingPriority of [1, 4] as const) {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.45, spatialPanEnabled: true });
        const internal = engine as unknown as InternalTideClearAccess;

        // Prime combat so engine.update() transition is live
        ctx.currentTime = 0;
        engine.update(ctx, masterGain, whiteBuf, pinkBuf, makeState({ phase: 'combat', tide: 4 }), 0);

        // Advance past warmup voices and seed exact 8/8 capacity
        const tFull = 2.0;
        ctx.currentTime = tFull;
        engine.getTelemetry();
        expect(engine.getTelemetry().activeMusicVoices).toBe(0);

        for (let i = 0; i < MAX_MUSIC_VOICES; i += 1) {
          internal.spawnToneVoice(
            'sine',
            220 + i * 20,
            undefined,
            tFull - 0.05,
            1.5,
            0.01,
            0.2,
            0.05,
            existingPriority,
          );
        }
        expect(engine.getTelemetry().activeMusicVoices).toBe(MAX_MUSIC_VOICES);
        const existingOscs = ctx.oscillators.slice(-MAX_MUSIC_VOICES);
        const nodesBeforeDirect = ctx.totalCreatedNodes();

        // Direct call at 8/8 MUST allocate 0 nodes and steal 0 voices
        internal.triggerTideClearResolutionCadence(tFull);
        expect(ctx.totalCreatedNodes(), `8/8 direct P${existingPriority}: 0 nodes`).toBe(
          nodesBeforeDirect,
        );
        expect(internal.lastTideClearCadenceSec, `8/8 direct P${existingPriority}: cooldown untouched`).toBe(
          Number.NEGATIVE_INFINITY,
        );
        for (let i = 0; i < existingOscs.length; i += 1) {
          expect(existingOscs[i]!.disconnectCount).toBe(0);
          expect(existingOscs[i]!.stopCount).toBe(1);
        }

        // End-to-end engine.update() combat -> intermission at 8/8
        // Keep nextStepTime in [now+0.12, now+0.22] so update() neither reanchors nor fires step 0 on this frame
        internal.nextStepTime = tFull + 0.15;
        const oscBeforeUpdate = ctx.oscillators.length;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ phase: 'intermission', tide: 4 }),
          tFull,
        );
        expect(
          ctx.oscillators.slice(oscBeforeUpdate).filter(isTideClearOsc).length,
          `8/8 update P${existingPriority}: 0 tide-clear voices`,
        ).toBe(0);
        expect(internal.lastTideClearCadenceSec, `8/8 update P${existingPriority}: cooldown NOT burned`).toBe(
          Number.NEGATIVE_INFINITY,
        );
        for (let i = 0; i < existingOscs.length; i += 1) {
          expect(existingOscs[i]!.disconnectCount).toBe(0);
          expect(existingOscs[i]!.stopCount).toBe(1);
        }

        // Re-enter combat at tFull + 0.05, then free 2 active slots so exact 6/8 headroom is open for retry at tFull + 0.10
        ctx.currentTime = tFull + 0.05;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ phase: 'combat', tide: 4 }),
          tFull + 0.05,
        );
        for (let i = 0; i < existingOscs.length; i += 1) {
          existingOscs[i]!.triggerEnded();
        }
        expect(engine.getTelemetry().activeMusicVoices).toBeLessThanOrEqual(MAX_MUSIC_VOICES - 2);

        const beforeRetry = ctx.oscillators.length;
        ctx.currentTime = tFull + 0.1;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ phase: 'intermission', tide: 4 }),
          tFull + 0.1,
        );
        expect(
          ctx.oscillators.slice(beforeRetry).filter(isTideClearOsc).length,
          `8/8 retry P${existingPriority}: fires full 2-hit cadence after headroom clears`,
        ).toBe(2);

        expect(ctx.violations, `8/8 P${existingPriority}`).toEqual([]);
        engine.dispose();
      }
    });

    it('emits ONLY Hit 1, skips Hit 2 with 0 steals, and updates cooldown timestamp at 7/8 capacity', () => {
      for (const existingPriority of [1, 4] as const) {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.45, spatialPanEnabled: true });
        expect(engine.attachGraphIfNeeded(ctx, masterGain, whiteBuf, pinkBuf, 0)).toBe(true);
        const internal = engine as unknown as InternalTideClearAccess;

        // Seed 7/8 slots
        for (let i = 0; i < MAX_MUSIC_VOICES - 1; i += 1) {
          internal.spawnToneVoice(
            'sine',
            220 + i * 22,
            undefined,
            0.05,
            1.5,
            0.01,
            0.2,
            0.05,
            existingPriority,
          );
        }
        expect(engine.getTelemetry().activeMusicVoices).toBe(7);
        const existingOscs = ctx.oscillators.slice();

        // Trigger at 7/8 -> emits ONLY Hit 1, skips Hit 2, 0 steals, updates lastTideClearCadenceSec
        ctx.currentTime = 0.2;
        internal.triggerTideClearResolutionCadence(0.2);

        expect(engine.getTelemetry().activeMusicVoices).toBe(MAX_MUSIC_VOICES);
        const spawned = ctx.oscillators.slice(existingOscs.length);
        expect(spawned.length, `7/8 P${existingPriority}: exactly 1 voice`).toBe(1);
        expect(isTideClearHit1(spawned[0]!), `7/8 P${existingPriority}: emitted voice is Hit 1`).toBe(
          true,
        );
        expect(isTideClearHit2(spawned[0]!), `7/8 P${existingPriority}: Hit 2 skipped`).toBe(false);
        expect(internal.activeVoices.find((v) => v.source === spawned[0])?.priority).toBe(4);
        expect(internal.lastTideClearCadenceSec, `7/8 P${existingPriority}: cooldown recorded`).toBeCloseTo(
          0.2,
          6,
        );

        for (let i = 0; i < existingOscs.length; i += 1) {
          expect(existingOscs[i]!.disconnectCount, `7/8 P${existingPriority} osc#${i} untouched`).toBe(0);
          expect(existingOscs[i]!.stopCount, `7/8 P${existingPriority} osc#${i} not stolen`).toBe(1);
        }

        // Verify recorded cooldown actually suppresses an immediate combat -> intermission within < 0.8s even after slots free up
        for (let i = 0; i < existingOscs.length; i += 1) {
          existingOscs[i]!.triggerEnded();
        }
        spawned[0]!.triggerEnded();
        ctx.currentTime = 0.3;
        engine.update(ctx, masterGain, whiteBuf, pinkBuf, makeState({ phase: 'combat', tide: 4 }), 0.3);
        const beforeSuppressed = ctx.oscillators.length;
        ctx.currentTime = 0.4;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ phase: 'intermission', tide: 4 }),
          0.4,
        );
        expect(
          ctx.oscillators.slice(beforeSuppressed).filter(isTideClearOsc).length,
          `7/8 P${existingPriority}: cooldown suppresses repeat within <0.8s`,
        ).toBe(0);

        expect(ctx.violations, `7/8 P${existingPriority}`).toEqual([]);
        engine.dispose();
      }
    });

    it('emits complete 2-hit cadence with 0 steals at exact 6/8 capacity', () => {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.45, spatialPanEnabled: true });
      expect(engine.attachGraphIfNeeded(ctx, masterGain, whiteBuf, pinkBuf, 0)).toBe(true);
      const internal = engine as unknown as InternalTideClearAccess;

      const priorities: ReadonlyArray<1 | 2 | 3 | 4> = [1, 1, 2, 2, 3, 4];
      for (let i = 0; i < priorities.length; i += 1) {
        internal.spawnToneVoice(
          'sine',
          220 + i * 25,
          undefined,
          0.05,
          1.5,
          0.01,
          0.2,
          0.05,
          priorities[i]!,
        );
      }
      expect(engine.getTelemetry().activeMusicVoices).toBe(6);
      const existingOscs = ctx.oscillators.slice();

      ctx.currentTime = 0.2;
      internal.triggerTideClearResolutionCadence(0.2);

      expect(engine.getTelemetry().activeMusicVoices).toBe(MAX_MUSIC_VOICES);
      const spawned = ctx.oscillators.slice(existingOscs.length);
      expect(spawned.length).toBe(2);
      expect(isTideClearHit1(spawned[0]!)).toBe(true);
      expect(isTideClearHit2(spawned[1]!)).toBe(true);
      expect(internal.lastTideClearCadenceSec).toBeCloseTo(0.2, 6);

      for (let i = 0; i < existingOscs.length; i += 1) {
        expect(existingOscs[i]!.disconnectCount).toBe(0);
        expect(existingOscs[i]!.stopCount).toBe(1);
      }
      expect(ctx.violations).toEqual([]);
      engine.dispose();
    });
  });

  describe('4. Complete zero-false-trigger matrix (cold start, all non-combat transitions, & lifecycle wakes)', () => {
    it('emits 0 tide-clear cadences on cold start into intermission/upgrade and on armory/boss/boss_warning/victory/defeat/climax_outro -> intermission', () => {
      // 1) Cold start directly into intermission or upgrade
      for (const coldPhase of ['intermission', 'upgrade'] as const) {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.45 });
        ctx.currentTime = 0;
        engine.update(ctx, masterGain, whiteBuf, pinkBuf, makeState({ phase: coldPhase, tide: 2 }), 0);
        expect(
          ctx.oscillators.filter(isTideClearOsc).length,
          `cold start ${coldPhase}: 0 cadences`,
        ).toBe(0);
        expect(ctx.violations).toEqual([]);
        engine.dispose();
      }

      // 2) Every non-combat source mode -> intermission
      const sourceModes: ReadonlyArray<{
        readonly label: string;
        readonly patch: Partial<MusicStateInput>;
        readonly expectBossDefeatCadence?: boolean;
      }> = [
        { label: 'armory -> intermission', patch: { armoryOpen: true } },
        {
          label: 'boss -> intermission (M5.13 fires, 0 M5.19)',
          patch: { phase: 'combat', tide: 5, activeBossId: 'tidebringer-ironspine', activeBossForm: 2 },
          expectBossDefeatCadence: true,
        },
        {
          label: 'boss_warning -> intermission',
          patch: { phase: 'boss_intro', bossWarningActive: true, bossWarningProgress: 0.6 },
        },
        { label: 'victory -> intermission', patch: { phase: 'victory' } },
        { label: 'defeat -> intermission', patch: { phase: 'defeat' } },
        {
          label: 'climax_outro detonation -> intermission',
          patch: { climaxOutroAct: 'detonation' },
        },
        {
          label: 'climax_outro tide_recede -> intermission',
          patch: { climaxOutroAct: 'tide_recede' },
        },
      ];

      for (const src of sourceModes) {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.45, spatialPanEnabled: true });

        ctx.currentTime = 0;
        engine.update(ctx, masterGain, whiteBuf, pinkBuf, makeState(src.patch), 0);

        const before = ctx.oscillators.length;
        ctx.currentTime = 0.08;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ phase: 'intermission', tide: 5, activeBossId: null }),
          0.08,
        );

        const spawned = ctx.oscillators.slice(before);
        expect(spawned.filter(isTideClearOsc).length, `${src.label}: 0 M5.19 cadences`).toBe(0);
        if (src.expectBossDefeatCadence) {
          expect(
            spawned.some(isBossDefeatCadenceHit2),
            `${src.label}: M5.13 boss defeat cadence fired`,
          ).toBe(true);
        }
        expect(ctx.violations, src.label).toEqual([]);
        engine.dispose();
      }
    });

    it('emits 0 tide-clear cadences when transitioning out of combat into boss, boss_warning, armory, defeat, victory, climax_outro, or steady combat', () => {
      const targetModes: ReadonlyArray<{
        readonly label: string;
        readonly patch: Partial<MusicStateInput>;
      }> = [
        {
          label: 'combat -> boss',
          patch: { phase: 'combat', tide: 5, activeBossId: 'tidebringer-ironspine', activeBossForm: 1 },
        },
        {
          label: 'combat -> boss_warning',
          patch: { phase: 'boss_intro', bossWarningActive: true, bossWarningProgress: 0.4 },
        },
        { label: 'combat -> armory', patch: { armoryOpen: true } },
        { label: 'combat -> defeat', patch: { phase: 'defeat' } },
        { label: 'combat -> victory', patch: { phase: 'victory' } },
        { label: 'combat -> climax_outro detonation', patch: { climaxOutroAct: 'detonation' } },
        { label: 'combat -> climax_outro tide_recede', patch: { climaxOutroAct: 'tide_recede' } },
        { label: 'combat -> combat', patch: { phase: 'combat', tide: 4, combatIntensity: 0.7 } },
      ];

      for (const target of targetModes) {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.45 });

        ctx.currentTime = 0;
        engine.update(ctx, masterGain, whiteBuf, pinkBuf, makeState({ phase: 'combat', tide: 4 }), 0);

        const before = ctx.oscillators.length;
        ctx.currentTime = 0.08;
        engine.update(ctx, masterGain, whiteBuf, pinkBuf, makeState(target.patch), 0.08);

        expect(
          ctx.oscillators.slice(before).filter(isTideClearOsc).length,
          `${target.label}: 0 M5.19 cadences`,
        ).toBe(0);
        expect(ctx.violations, target.label).toEqual([]);
        engine.dispose();
      }
    });

    it('emits 0 spurious tide-clear cadences waking into intermission from suspend, tabHidden, reset, setEnabled(false), setVolume(0), ctx.suspended, or context switch', () => {
      const wakeCases: ReadonlyArray<{
        readonly name: string;
        readonly interruptAndRestore: (
          engine: ProceduralMusicEngine,
          ctx: MockTideClearAudioContext,
          masterGain: AudioNodeLike,
          whiteBuf: AudioBufferLike,
          pinkBuf: AudioBufferLike,
        ) => {
          readonly wakeCtx: MockTideClearAudioContext;
          readonly wakeMaster: AudioNodeLike;
          readonly wakeTime: number;
        };
      }> = [
        {
          name: 'suspend()',
          interruptAndRestore: (engine, ctx, masterGain) => {
            ctx.currentTime = 0.1;
            engine.suspend(0.1);
            return { wakeCtx: ctx, wakeMaster: masterGain, wakeTime: 0.2 };
          },
        },
        {
          name: 'tabHidden true -> false',
          interruptAndRestore: (engine, ctx, masterGain, whiteBuf, pinkBuf) => {
            ctx.currentTime = 0.1;
            engine.update(
              ctx,
              masterGain,
              whiteBuf,
              pinkBuf,
              makeState({ phase: 'combat', tabHidden: true }),
              0.1,
            );
            return { wakeCtx: ctx, wakeMaster: masterGain, wakeTime: 0.2 };
          },
        },
        {
          name: 'reset(false)',
          interruptAndRestore: (engine, ctx, masterGain) => {
            ctx.currentTime = 0.1;
            engine.reset(false);
            return { wakeCtx: ctx, wakeMaster: masterGain, wakeTime: 0.2 };
          },
        },
        {
          name: 'reset(true)',
          interruptAndRestore: (engine, ctx, masterGain) => {
            ctx.currentTime = 0.1;
            engine.reset(true);
            return { wakeCtx: ctx, wakeMaster: masterGain, wakeTime: 0.2 };
          },
        },
        {
          name: 'setEnabled(false) -> setEnabled(true) direct',
          interruptAndRestore: (engine, ctx, masterGain) => {
            ctx.currentTime = 0.1;
            engine.setEnabled(false);
            engine.setEnabled(true);
            return { wakeCtx: ctx, wakeMaster: masterGain, wakeTime: 0.2 };
          },
        },
        {
          name: 'setEnabled(false) with update -> setEnabled(true)',
          interruptAndRestore: (engine, ctx, masterGain, whiteBuf, pinkBuf) => {
            ctx.currentTime = 0.1;
            engine.setEnabled(false);
            engine.update(
              ctx,
              masterGain,
              whiteBuf,
              pinkBuf,
              makeState({ phase: 'intermission' }),
              0.12,
            );
            engine.setEnabled(true);
            return { wakeCtx: ctx, wakeMaster: masterGain, wakeTime: 0.2 };
          },
        },
        {
          name: 'setVolume(0) -> setVolume(0.45) direct',
          interruptAndRestore: (engine, ctx, masterGain) => {
            ctx.currentTime = 0.1;
            engine.setVolume(0);
            engine.setVolume(0.45);
            return { wakeCtx: ctx, wakeMaster: masterGain, wakeTime: 0.2 };
          },
        },
        {
          name: 'setVolume(0) with update -> setVolume(0.45)',
          interruptAndRestore: (engine, ctx, masterGain, whiteBuf, pinkBuf) => {
            ctx.currentTime = 0.1;
            engine.setVolume(0);
            engine.update(
              ctx,
              masterGain,
              whiteBuf,
              pinkBuf,
              makeState({ phase: 'intermission' }),
              0.12,
            );
            engine.setVolume(0.45);
            return { wakeCtx: ctx, wakeMaster: masterGain, wakeTime: 0.2 };
          },
        },
        {
          name: 'ctx.state suspended -> running',
          interruptAndRestore: (engine, ctx, masterGain, whiteBuf, pinkBuf) => {
            ctx.state = 'suspended';
            ctx.currentTime = 0.1;
            engine.update(
              ctx,
              masterGain,
              whiteBuf,
              pinkBuf,
              makeState({ phase: 'intermission' }),
              0.1,
            );
            ctx.state = 'running';
            return { wakeCtx: ctx, wakeMaster: masterGain, wakeTime: 0.2 };
          },
        },
        {
          name: 'context switch (ctx1 -> ctx2)',
          interruptAndRestore: () => {
            const next = createHarness();
            return { wakeCtx: next.ctx, wakeMaster: next.masterGain, wakeTime: 0.2 };
          },
        },
      ];

      for (const wc of wakeCases) {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.45 });

        // Establish active combat first
        ctx.currentTime = 0;
        engine.update(ctx, masterGain, whiteBuf, pinkBuf, makeState({ phase: 'combat', tide: 6 }), 0);

        const { wakeCtx, wakeMaster, wakeTime } = wc.interruptAndRestore(
          engine,
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
        );

        // Wake directly into intermission MUST emit 0 tide-clear cadences
        const before = wakeCtx.oscillators.length;
        wakeCtx.currentTime = wakeTime;
        engine.update(
          wakeCtx,
          wakeMaster,
          whiteBuf,
          pinkBuf,
          makeState({ phase: 'intermission', tide: 6 }),
          wakeTime,
        );
        expect(
          wakeCtx.oscillators.slice(before).filter(isTideClearOsc).length,
          `${wc.name}: 0 spurious cadences on wake`,
        ).toBe(0);
        expect(wakeCtx.violations, wc.name).toEqual([]);
        engine.dispose();
      }
    });
  });

  describe('5. Cooldown anti-spam (0.8s), backwards clock jump recovery, & reset/dispose/context-switch clear', () => {
    it('suppresses rapid combat <-> intermission jitter inside 0.8s cooldown and fires cleanly at/after >= 0.8s', () => {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.45, spatialPanEnabled: true });

      // Start combat at t = 0
      ctx.currentTime = 0;
      engine.update(ctx, masterGain, whiteBuf, pinkBuf, makeState({ phase: 'combat', tide: 4 }), 0);

      // Clear #1 at t = 0.25 -> FIRES (2 hits)
      ctx.currentTime = 0.25;
      engine.update(
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeState({ phase: 'intermission', tide: 4 }),
        0.25,
      );
      expect(ctx.oscillators.filter(isTideClearOsc).length).toBe(2);

      // Rapid jitter A (combat at 0.35 -> intermission at 0.40, delta = 0.15s < 0.8s) -> SUPPRESSED
      ctx.currentTime = 0.35;
      engine.update(
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeState({ phase: 'combat', tide: 4 }),
        0.35,
      );
      ctx.currentTime = 0.4;
      engine.update(
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeState({ phase: 'intermission', tide: 4 }),
        0.4,
      );
      expect(ctx.oscillators.filter(isTideClearOsc).length).toBe(2);

      // Rapid jitter B (combat at 0.90 -> intermission at 1.00, delta = 0.75s < 0.8s) -> SUPPRESSED
      ctx.currentTime = 0.9;
      engine.update(ctx, masterGain, whiteBuf, pinkBuf, makeState({ phase: 'combat', tide: 4 }), 0.9);
      ctx.currentTime = 1.0;
      engine.update(
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeState({ phase: 'intermission', tide: 4 }),
        1.0,
      );
      expect(ctx.oscillators.filter(isTideClearOsc).length).toBe(2);

      // Clear #2 at t = 1.05 (exact delta = 0.80s >= 0.8s after t = 0.25) -> FIRES (total 4 hits)
      ctx.currentTime = 1.02;
      engine.update(
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeState({ phase: 'combat', tide: 4 }),
        1.02,
      );
      ctx.currentTime = 1.05;
      engine.update(
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeState({ phase: 'intermission', tide: 4 }),
        1.05,
      );
      expect(ctx.oscillators.filter(isTideClearOsc).length).toBe(4);
      expect(1.05 - 0.25).toBeCloseTo(CADENCE_COOLDOWN_SEC, 6);
      expect(ctx.violations).toEqual([]);
      engine.dispose();
    });

    it('recovers cooldown after large & small backwards clock jumps and clears cooldown on reset(), context switch, and dispose()', () => {
      // 1) Large backwards clock jump (> 0.05s) + backwards jump directly on transition frame
      {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.45, spatialPanEnabled: true });

        ctx.currentTime = 5.0;
        engine.update(ctx, masterGain, whiteBuf, pinkBuf, makeState({ phase: 'combat', tide: 4 }), 5.0);
        ctx.currentTime = 5.1;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ phase: 'intermission', tide: 4 }),
          5.1,
        );
        expect(ctx.oscillators.filter(isTideClearOsc).length).toBe(2);

        // Jump backwards to 1.0 (combat) -> 1.1 (intermission, < 5.1)
        ctx.currentTime = 1.0;
        engine.update(ctx, masterGain, whiteBuf, pinkBuf, makeState({ phase: 'combat', tide: 4 }), 1.0);
        ctx.currentTime = 1.1;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ phase: 'intermission', tide: 4 }),
          1.1,
        );
        expect(ctx.oscillators.filter(isTideClearOsc).length).toBe(4);

        // Jump backwards directly ON the combat -> intermission transition frame (1.2 -> 0.5)
        ctx.currentTime = 1.2;
        engine.update(ctx, masterGain, whiteBuf, pinkBuf, makeState({ phase: 'combat', tide: 4 }), 1.2);
        ctx.currentTime = 0.5;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ phase: 'intermission', tide: 4 }),
          0.5,
        );
        expect(ctx.oscillators.filter(isTideClearOsc).length).toBe(6);
        expect(ctx.violations).toEqual([]);
        engine.dispose();
      }

      // 2) Small backwards clock drift (< 0.05s, below handleBackwardsClockJump threshold) still unblocks via safeNow < lastTideClearCadenceSec
      {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.45 });

        ctx.currentTime = 5.0;
        engine.update(ctx, masterGain, whiteBuf, pinkBuf, makeState({ phase: 'combat', tide: 4 }), 5.0);
        ctx.currentTime = 5.1;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ phase: 'intermission', tide: 4 }),
          5.1,
        );
        expect(ctx.oscillators.filter(isTideClearOsc).length).toBe(2);

        ctx.currentTime = 5.09;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ phase: 'combat', tide: 4 }),
          5.09,
        );
        ctx.currentTime = 5.08;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ phase: 'intermission', tide: 4 }),
          5.08,
        );
        expect(ctx.oscillators.filter(isTideClearOsc).length).toBe(4);
        expect(ctx.violations).toEqual([]);
        engine.dispose();
      }

      // 3) reset() clears cooldown immediately
      {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.45 });
        const internal = engine as unknown as InternalTideClearAccess;

        ctx.currentTime = 2.0;
        engine.update(ctx, masterGain, whiteBuf, pinkBuf, makeState({ phase: 'combat', tide: 4 }), 2.0);
        ctx.currentTime = 2.1;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ phase: 'intermission', tide: 4 }),
          2.1,
        );
        expect(ctx.oscillators.filter(isTideClearOsc).length).toBe(2);
        expect(internal.lastTideClearCadenceSec).toBeCloseTo(2.1, 6);

        ctx.currentTime = 2.15;
        engine.reset(false);
        expect(internal.lastTideClearCadenceSec).toBe(Number.NEGATIVE_INFINITY);

        // New run only 0.15s after first clear -> MUST fire cleanly
        ctx.currentTime = 2.2;
        engine.update(ctx, masterGain, whiteBuf, pinkBuf, makeState({ phase: 'combat', tide: 4 }), 2.2);
        ctx.currentTime = 2.25;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ phase: 'intermission', tide: 4 }),
          2.25,
        );
        expect(ctx.oscillators.filter(isTideClearOsc).length).toBe(4);
        expect(ctx.violations).toEqual([]);
        engine.dispose();
        expect(internal.lastTideClearCadenceSec).toBe(Number.NEGATIVE_INFINITY);
      }

      // 4) Context switch clears cooldown immediately so new context is never wedged by old context's timestamp
      {
        const h1 = createHarness();
        const h2 = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.45 });
        const internal = engine as unknown as InternalTideClearAccess;

        h1.ctx.currentTime = 5.0;
        engine.update(
          h1.ctx,
          h1.masterGain,
          h1.whiteBuf,
          h1.pinkBuf,
          makeState({ phase: 'combat', tide: 4 }),
          5.0,
        );
        h1.ctx.currentTime = 5.1;
        engine.update(
          h1.ctx,
          h1.masterGain,
          h1.whiteBuf,
          h1.pinkBuf,
          makeState({ phase: 'intermission', tide: 4 }),
          5.1,
        );
        expect(h1.ctx.oscillators.filter(isTideClearOsc).length).toBe(2);

        // Context switch to ctx2 at t = 5.2 (inside old 0.8s cooldown) -> combat -> intermission at 5.3 MUST fire!
        h2.ctx.currentTime = 5.2;
        engine.update(
          h2.ctx,
          h2.masterGain,
          h2.whiteBuf,
          h2.pinkBuf,
          makeState({ phase: 'combat', tide: 4 }),
          5.2,
        );
        expect(internal.lastTideClearCadenceSec).toBe(Number.NEGATIVE_INFINITY);

        h2.ctx.currentTime = 5.3;
        engine.update(
          h2.ctx,
          h2.masterGain,
          h2.whiteBuf,
          h2.pinkBuf,
          makeState({ phase: 'intermission', tide: 4 }),
          5.3,
        );
        expect(h2.ctx.oscillators.filter(isTideClearOsc).length).toBe(2);
        expect(h1.ctx.violations).toEqual([]);
        expect(h2.ctx.violations).toEqual([]);
        engine.dispose();
      }
    });
  });

  describe('6. Mid-cadence teardown (defeat, detonation, suspend, reset, setEnabled(false), dispose) & natural onended cleanup', () => {
    it('hard-asserts stopCount>=2, stoppedAt<=now+0.01, cancelScheduledValues, and 100% 4-node disconnect strictly before natural end across all 6 teardown paths', () => {
      const teardownCases: ReadonlyArray<{
        readonly name: string;
        readonly expectFade: boolean;
        readonly trigger: (
          engine: ProceduralMusicEngine,
          ctx: MockTideClearAudioContext,
          masterGain: AudioNodeLike,
          whiteBuf: AudioBufferLike,
          pinkBuf: AudioBufferLike,
          nowSec: number,
        ) => void;
      }> = [
        {
          name: 'mid-cadence defeat',
          expectFade: true,
          trigger: (engine, ctx, masterGain, whiteBuf, pinkBuf, now) => {
            ctx.currentTime = now;
            engine.update(
              ctx,
              masterGain,
              whiteBuf,
              pinkBuf,
              makeState({ phase: 'defeat', tide: 6 }),
              now,
            );
            // Strictly between faded expiry (now + 0.028) and Hit 1 natural end (0.25) / Hit 2 natural end (0.50)
            ctx.currentTime = now + 0.05;
            engine.getTelemetry();
          },
        },
        {
          name: 'mid-cadence detonation',
          expectFade: true,
          trigger: (engine, ctx, masterGain, whiteBuf, pinkBuf, now) => {
            ctx.currentTime = now;
            engine.update(
              ctx,
              masterGain,
              whiteBuf,
              pinkBuf,
              makeState({ phase: 'combat', tide: 20, climaxOutroAct: 'detonation' }),
              now,
            );
            ctx.currentTime = now + 0.05;
            engine.getTelemetry();
          },
        },
        {
          name: 'mid-cadence suspend()',
          expectFade: true,
          trigger: (engine, ctx, _m, _w, _p, now) => {
            ctx.currentTime = now;
            engine.suspend(now);
            ctx.currentTime = now + 0.05;
            engine.getTelemetry();
          },
        },
        {
          name: 'mid-cadence reset(false)',
          expectFade: true,
          trigger: (engine, ctx, _m, _w, _p, now) => {
            ctx.currentTime = now;
            engine.reset(false);
            ctx.currentTime = now + 0.05;
            engine.getTelemetry();
          },
        },
        {
          name: 'mid-cadence setEnabled(false)',
          expectFade: true,
          trigger: (engine, ctx, _m, _w, _p, now) => {
            ctx.currentTime = now;
            engine.setEnabled(false);
            ctx.currentTime = now + 0.05;
            engine.getTelemetry();
          },
        },
        {
          name: 'mid-cadence dispose()',
          expectFade: false,
          trigger: (engine) => {
            engine.dispose();
          },
        },
      ];

      // Case A: Interrupt at t = 0.18 while BOTH Hit 1 (0.03..0.25) and Hit 2 (0.16..0.50) are actively playing.
      // Advancing fade cases to now + 0.05 = 0.23 is STRICTLY earlier than Hit 1 natural end (0.25) AND Hit 2 natural end (0.50).
      for (const tc of teardownCases) {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.45, spatialPanEnabled: true });

        ctx.currentTime = 0;
        engine.update(ctx, masterGain, whiteBuf, pinkBuf, makeState({ phase: 'combat', tide: 6 }), 0);

        const before = ctx.oscillators.length;
        ctx.currentTime = 0.01;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ phase: 'intermission', tide: 6 }),
          0.01,
        );

        const spawned = ctx.oscillators.slice(before);
        const hit1 = spawned.find(isTideClearHit1)!;
        const hit2 = spawned.find(isTideClearHit2)!;
        expect(hit1, `${tc.name} (both playing): hit1`).toBeDefined();
        expect(hit2, `${tc.name} (both playing): hit2`).toBeDefined();
        expect(hit1.startedAt).toBeCloseTo(0.03, 6);
        expect(hit2.startedAt).toBeCloseTo(0.16, 6);

        const interruptNow = 0.18;
        tc.trigger(engine, ctx, masterGain, whiteBuf, pinkBuf, interruptNow);

        for (const [label, osc] of [
          ['Hit 1', hit1],
          ['Hit 2', hit2],
        ] as const) {
          const filter = getVoiceFilter(osc)!;
          const gain = getVoiceGain(osc)!;
          const panner = getVoicePanner(osc)!;
          expect(osc.stopCount, `${tc.name} ${label}: stopCount >= 2`).toBeGreaterThanOrEqual(2);
          if (tc.expectFade) {
            expect(osc.stoppedAt, `${tc.name} ${label}: stoppedAt set`).not.toBeNull();
            expect(
              osc.stoppedAt!,
              `${tc.name} ${label}: stoppedAt <= now + 0.01`,
            ).toBeLessThanOrEqual(interruptNow + 0.01);
            expect(
              gain.gain.ops.some(
                (op) => op.op === 'cancelScheduledValues' && Math.abs(op.time - interruptNow) < 1e-6,
              ),
              `${tc.name} ${label}: cancelScheduledValues at ${interruptNow}`,
            ).toBe(true);
          }
          expect(osc.disconnectCount, `${tc.name} ${label}: osc disconnected`).toBeGreaterThanOrEqual(1);
          expect(filter.disconnectCount, `${tc.name} ${label}: filter disconnected`).toBeGreaterThanOrEqual(1);
          expect(gain.disconnectCount, `${tc.name} ${label}: gain disconnected`).toBeGreaterThanOrEqual(1);
          expect(panner.disconnectCount, `${tc.name} ${label}: panner disconnected`).toBeGreaterThanOrEqual(1);
        }
        expect(ctx.violations, `${tc.name} (both playing)`).toEqual([]);
        engine.dispose();
      }

      // Case B: Interrupt at t = 0.08 while Hit 1 (0.03..0.25) is playing and Hit 2 (0.16..0.50) is future-scheduled.
      // Advancing fade cases to now + 0.05 = 0.13 is STRICTLY earlier than Hit 1 natural end (0.25) and Hit 2 start (0.16).
      for (const tc of teardownCases) {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.45, spatialPanEnabled: true });

        ctx.currentTime = 0;
        engine.update(ctx, masterGain, whiteBuf, pinkBuf, makeState({ phase: 'combat', tide: 6 }), 0);

        const before = ctx.oscillators.length;
        ctx.currentTime = 0.01;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ phase: 'intermission', tide: 6 }),
          0.01,
        );

        const spawned = ctx.oscillators.slice(before);
        const hit1 = spawned.find(isTideClearHit1)!;
        const hit2 = spawned.find(isTideClearHit2)!;

        const interruptNow = 0.08;
        tc.trigger(engine, ctx, masterGain, whiteBuf, pinkBuf, interruptNow);

        // Hit 1 (actively playing at 0.08)
        expect(hit1.stopCount, `${tc.name} early Hit 1: stopCount >= 2`).toBeGreaterThanOrEqual(2);
        if (tc.expectFade) {
          expect(hit1.stoppedAt!).toBeLessThanOrEqual(interruptNow + 0.01);
          expect(
            getVoiceGain(hit1)!.gain.ops.some(
              (op) => op.op === 'cancelScheduledValues' && Math.abs(op.time - interruptNow) < 1e-6,
            ),
          ).toBe(true);
        }
        // Hit 2 (future-scheduled at 0.16 > 0.08 -> cancelled at startedAt & immediately disconnected)
        expect(hit2.stopCount, `${tc.name} early Hit 2: stopCount >= 2`).toBeGreaterThanOrEqual(2);
        if (tc.expectFade) {
          expect(hit2.stoppedAt).toBeCloseTo(hit2.startedAt!, 6);
          expect(
            getVoiceGain(hit2)!.gain.ops.some(
              (op) => op.op === 'cancelScheduledValues' && Math.abs(op.time - interruptNow) < 1e-6,
            ),
          ).toBe(true);
        }

        for (const [label, osc] of [
          ['Hit 1', hit1],
          ['Hit 2', hit2],
        ] as const) {
          expect(osc.disconnectCount, `${tc.name} early ${label}: osc`).toBeGreaterThanOrEqual(1);
          expect(getVoiceFilter(osc)!.disconnectCount, `${tc.name} early ${label}: filter`).toBeGreaterThanOrEqual(1);
          expect(getVoiceGain(osc)!.disconnectCount, `${tc.name} early ${label}: gain`).toBeGreaterThanOrEqual(1);
          expect(getVoicePanner(osc)!.disconnectCount, `${tc.name} early ${label}: panner`).toBeGreaterThanOrEqual(1);
        }
        expect(ctx.violations, `${tc.name} (early)`).toEqual([]);
        engine.dispose();
      }

      // Natural onended completion releases 100% of all 4 nodes for both hits & returns activeMusicVoices to 0
      {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.45, spatialPanEnabled: true });
        expect(engine.attachGraphIfNeeded(ctx, masterGain, whiteBuf, pinkBuf, 0)).toBe(true);
        const internal = engine as unknown as InternalTideClearAccess;

        internal.triggerTideClearResolutionCadence(0.1);
        expect(engine.getTelemetry().activeMusicVoices).toBe(2);
        const hit1 = ctx.oscillators[0]!;
        const hit2 = ctx.oscillators[1]!;

        hit1.triggerEnded();
        hit2.triggerEnded();
        expect(engine.getTelemetry().activeMusicVoices).toBe(0);
        for (const osc of [hit1, hit2]) {
          expect(osc.disconnectCount).toBeGreaterThanOrEqual(1);
          expect(getVoiceFilter(osc)!.disconnectCount).toBeGreaterThanOrEqual(1);
          expect(getVoiceGain(osc)!.disconnectCount).toBeGreaterThanOrEqual(1);
          expect(getVoicePanner(osc)!.disconnectCount).toBeGreaterThanOrEqual(1);
        }
        expect(ctx.violations).toEqual([]);
        engine.dispose();
      }
    });
  });

  describe('7. Low sampleRate Nyquist (8k/4k/2k/1k Hz), non-finite time, defensive guards, determinism, & static hygiene', () => {
    it('enforces Nyquist ceiling and ADR iron law across 8000Hz, 4000Hz, 2000Hz, and 1000Hz sample rates', () => {
      for (const sr of [8000, 4000, 2000, 1000] as const) {
        const nyquistSafe = sr * 0.45;
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness({ sampleRate: sr });
        const engine = new ProceduralMusicEngine({ musicVolume: 0.45, spatialPanEnabled: true });

        ctx.currentTime = 0;
        engine.update(ctx, masterGain, whiteBuf, pinkBuf, makeState({ phase: 'combat', tide: 5 }), 0);

        const before = ctx.oscillators.length;
        ctx.currentTime = 0.08;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ phase: 'intermission', tide: 5 }),
          0.08,
        );

        const cadence = ctx.oscillators.slice(before).filter(isTideClearOsc);
        expect(cadence.length, `sr=${sr}: 2 cadence hits`).toBe(2);

        for (let i = 0; i < ctx.oscillators.length; i += 1) {
          const osc = ctx.oscillators[i]!;
          for (let j = 0; j < osc.frequency.ops.length; j += 1) {
            const op = osc.frequency.ops[j]!;
            if (op.op !== 'cancelScheduledValues') {
              expect(Number.isFinite(op.value), `sr=${sr} osc#${i} finite`).toBe(true);
              expect(op.value, `sr=${sr} osc#${i} >= 20`).toBeGreaterThanOrEqual(20);
              expect(op.value, `sr=${sr} osc#${i} <= ${nyquistSafe}`).toBeLessThanOrEqual(
                nyquistSafe + 1e-6,
              );
            }
          }
        }
        for (let i = 0; i < ctx.filters.length; i += 1) {
          const flt = ctx.filters[i]!;
          for (let j = 0; j < flt.frequency.ops.length; j += 1) {
            const op = flt.frequency.ops[j]!;
            if (op.op !== 'cancelScheduledValues') {
              expect(Number.isFinite(op.value), `sr=${sr} flt#${i} finite`).toBe(true);
              expect(op.value, `sr=${sr} flt#${i} >= 20`).toBeGreaterThanOrEqual(20);
              expect(op.value, `sr=${sr} flt#${i} <= ${nyquistSafe}`).toBeLessThanOrEqual(
                nyquistSafe + 1e-6,
              );
            }
          }
        }
        expect(ctx.violations, `sr=${sr}`).toEqual([]);
        assertAllVoiceEnvelopesValid(ctx);
        engine.dispose();
      }
    });

    it('handles non-finite/negative/ceiling nowSec, enforces unmasked defensive guards with positive control, and stays 100% deterministic', () => {
      // 1) Unmasked direct defensive guards + positive control + non-finite nowSec
      {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.45, spatialPanEnabled: true });
        expect(engine.attachGraphIfNeeded(ctx, masterGain, whiteBuf, pinkBuf, 1.0)).toBe(true);
        const internal = engine as unknown as InternalTideClearAccess;

        // Suspended guard
        ctx.currentTime = 1.0;
        engine.suspend(1.0);
        const nodesAfterSuspend = ctx.totalCreatedNodes();
        internal.triggerTideClearResolutionCadence(1.1);
        expect(ctx.totalCreatedNodes(), 'suspended blocks allocations').toBe(nodesAfterSuspend);
        engine.reset(false);

        // Disabled guard
        engine.setEnabled(false);
        const nodesWhileDisabled = ctx.totalCreatedNodes();
        internal.triggerTideClearResolutionCadence(1.2);
        expect(ctx.totalCreatedNodes(), 'setEnabled(false) blocks allocations').toBe(
          nodesWhileDisabled,
        );
        engine.setEnabled(true);

        // Muted guard
        engine.setVolume(0);
        const nodesWhileMuted = ctx.totalCreatedNodes();
        internal.triggerTideClearResolutionCadence(1.3);
        expect(ctx.totalCreatedNodes(), 'setVolume(0) blocks allocations').toBe(nodesWhileMuted);
        engine.setVolume(0.45);

        // Context non-running guard
        ctx.state = 'suspended';
        const nodesWhileCtxSuspended = ctx.totalCreatedNodes();
        internal.triggerTideClearResolutionCadence(1.4);
        expect(ctx.totalCreatedNodes(), 'ctx suspended blocks allocations').toBe(
          nodesWhileCtxSuspended,
        );
        ctx.state = 'running';

        // Positive control
        const oscBeforeControl = ctx.oscillators.length;
        ctx.currentTime = 2.0;
        internal.triggerTideClearResolutionCadence(2.0);
        const control = ctx.oscillators.slice(oscBeforeControl);
        expect(control.length).toBe(2);
        expect(isTideClearHit1(control[0]!)).toBe(true);
        expect(isTideClearHit2(control[1]!)).toBe(true);
        control[0]!.triggerEnded();
        control[1]!.triggerEnded();

        // Non-finite / negative / huge nowSec values
        for (const badNow of [
          Number.NaN,
          Number.POSITIVE_INFINITY,
          Number.NEGATIVE_INFINITY,
          -5,
          1e12,
        ]) {
          ctx.currentTime = 2.5;
          const before = ctx.oscillators.length;
          internal.triggerTideClearResolutionCadence(badNow);
          const spawned = ctx.oscillators.slice(before);
          expect(spawned.length, `badNow=${badNow}: 2 safe hits`).toBe(2);
          expect(Number.isFinite(spawned[0]!.startedAt!)).toBe(true);
          expect(spawned[0]!.startedAt!).toBeGreaterThanOrEqual(0);
          expect(spawned[1]!.startedAt! - spawned[0]!.startedAt!).toBeCloseTo(CADENCE_STEP_SEC, 6);
          spawned[0]!.triggerEnded();
          spawned[1]!.triggerEnded();
        }

        // Disposed guard
        engine.dispose();
        const nodesAfterDispose = ctx.totalCreatedNodes();
        internal.triggerTideClearResolutionCadence(3.0);
        expect(ctx.totalCreatedNodes(), 'disposed blocks allocations').toBe(nodesAfterDispose);
        expect(ctx.violations).toEqual([]);
        assertAllVoiceEnvelopesValid(ctx);
      }

      // 2) Bit-identical determinism across repeated seeded runs
      const runOnce = () => {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({
          musicVolume: 0.45,
          spatialPanEnabled: true,
          seed: 0x519d,
        });
        let t = 0;
        for (let tide = 1; tide <= 3; tide += 1) {
          t = stepSimulation(
            engine,
            ctx,
            masterGain,
            whiteBuf,
            pinkBuf,
            makeState({ phase: 'combat', tide, combatIntensity: 0.45 }),
            t,
            0.36,
            0.04,
          );
          t = stepSimulation(
            engine,
            ctx,
            masterGain,
            whiteBuf,
            pinkBuf,
            makeState({ phase: 'intermission', tide, combatIntensity: 0 }),
            t,
            0.52,
            0.04,
          );
        }
        const snap = snapshotOscillators(ctx);
        const cadenceCount = ctx.oscillators.filter(isTideClearOsc).length;
        const violations = [...ctx.violations];
        engine.dispose();
        return { snap, cadenceCount, violations };
      };

      const runA = runOnce();
      const runB = runOnce();
      expect(runA.cadenceCount).toBe(6);
      expect(runA.snap).toEqual(runB.snap);
      expect(runA.violations).toEqual([]);
    });

    it('enforces all hard static hygiene invariants and M5.19 module-scope constants on src/audio/musicEngine.ts', () => {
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

      // Module-scope M5.19 constants present (zero hot-path allocations)
      expect(source.includes('TIDE_CLEAR_CADENCE_MIN_HZ = 220')).toBe(true);
      expect(source.includes('TIDE_CLEAR_CADENCE_FIFTH_SEMITONES = 7')).toBe(true);
      expect(source.includes('TIDE_CLEAR_CADENCE_STEP_SEC = 0.13')).toBe(true);
      expect(source.includes('TIDE_CLEAR_CADENCE_MAX_GAIN = 0.055')).toBe(true);
      expect(source.includes('TIDE_CLEAR_CADENCE_HIT1_DUR_SEC = 0.22')).toBe(true);
      expect(source.includes('TIDE_CLEAR_CADENCE_HIT1_ATTACK_SEC = 0.012')).toBe(true);
      expect(source.includes('TIDE_CLEAR_CADENCE_HIT1_SUSTAIN_SEC = 0.04')).toBe(true);
      expect(source.includes('TIDE_CLEAR_CADENCE_HIT1_GAIN = 0.052')).toBe(true);
      expect(source.includes('TIDE_CLEAR_CADENCE_HIT1_FILTER_Q = 1.5')).toBe(true);
      expect(source.includes('TIDE_CLEAR_CADENCE_HIT1_PAN = -0.18')).toBe(true);
      expect(source.includes('TIDE_CLEAR_CADENCE_HIT2_DUR_SEC = 0.34')).toBe(true);
      expect(source.includes('TIDE_CLEAR_CADENCE_HIT2_ATTACK_SEC = 0.014')).toBe(true);
      expect(source.includes('TIDE_CLEAR_CADENCE_HIT2_SUSTAIN_SEC = 0.06')).toBe(true);
      expect(source.includes('TIDE_CLEAR_CADENCE_HIT2_GAIN = 0.048')).toBe(true);
      expect(source.includes('TIDE_CLEAR_CADENCE_HIT2_FILTER_Q = 1.6')).toBe(true);
      expect(source.includes('TIDE_CLEAR_CADENCE_HIT2_PAN = 0.2')).toBe(true);
      expect(source.includes('TIDE_CLEAR_CADENCE_FILTER_START_MULT = 1.45')).toBe(true);
      expect(source.includes('TIDE_CLEAR_CADENCE_FILTER_END_MULT = 1.05')).toBe(true);
      expect(source.includes('TIDE_CLEAR_CADENCE_COOLDOWN_SEC = 0.8')).toBe(true);
    });
  });
});
