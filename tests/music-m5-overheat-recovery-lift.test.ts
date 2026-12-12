import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  MAX_MUSIC_VOICES,
  ProceduralMusicEngine,
  type MusicMode,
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

class MockCompressorNode extends MockAudioNode implements DynamicsCompressorNodeLike {
  readonly threshold: MockAudioParam;
  readonly knee: MockAudioParam;
  readonly ratio: MockAudioParam;
  readonly attack: MockAudioParam;
  readonly release: MockAudioParam;

  constructor(violations: string[]) {
    super();
    this.threshold = new MockAudioParam('comp.threshold', -24, violations);
    this.knee = new MockAudioParam('comp.knee', 30, violations);
    this.ratio = new MockAudioParam('comp.ratio', 12, violations);
    this.attack = new MockAudioParam('comp.attack', 0.003, violations);
    this.release = new MockAudioParam('comp.release', 0.25, violations);
  }
}

class MockLiftAudioContext implements AudioContextLike {
  state: AudioContextStateLike = 'running';
  currentTime = 0;
  readonly sampleRate: number;
  readonly destination = new MockAudioNode();
  readonly violations: string[] = [];

  readonly oscillators: MockOscillatorNode[] = [];
  readonly bufferSources: MockBufferSourceNode[] = [];
  readonly gains: MockGainNode[] = [];
  readonly filters: MockBiquadFilterNode[] = [];
  readonly panners: MockStereoPannerNode[] = [];

  createStereoPanner?: () => StereoPannerNodeLike;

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
      this.createStereoPanner = () => {
        if (options.throwOnStereoPanner) {
          throw new Error('StereoPanner unsupported');
        }
        const panner = new MockStereoPannerNode(`panner#${this.panners.length}`, this.violations);
        this.panners.push(panner);
        return panner;
      };
    }
  }

  resume(): Promise<void> {
    if (this.state !== 'closed') {
      this.state = 'running';
    }
    return Promise.resolve();
  }

  close(): Promise<void> {
    this.state = 'closed';
    return Promise.resolve();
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

  createDynamicsCompressor(): DynamicsCompressorNodeLike {
    return new MockCompressorNode(this.violations);
  }

  createBuffer(numberOfChannels: number, length: number, sampleRate: number): AudioBufferLike {
    return new MockAudioBuffer(numberOfChannels, length, sampleRate);
  }

  createBufferSource(): AudioBufferSourceNodeLike {
    const src = new MockBufferSourceNode();
    this.bufferSources.push(src);
    return src;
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
}

// ============================================================================
// Constants & Helpers
// ============================================================================

const REANCHOR_LEAD_SEC = 0.02;
const LIFT_MIN_HZ = 330;
const LIFT_FIFTH_SEMITONES = 7;
const LIFT_DUR_SEC = 0.24;
const LIFT_ATTACK_SEC = 0.015;
const LIFT_SUSTAIN_SEC = 0.03;
const LIFT_MAX_GAIN = 0.036;
const LIFT_FILTER_START_MULT = 1.15;
const LIFT_FILTER_END_MULT = 2.4;
const LIFT_FILTER_Q = 1.8;
const LIFT_PAN = 0.2;
const LIFT_COOLDOWN_SEC = 0.8;

const COMBAT_ROOT_HZ = 73.4;

const BOSS_CASES: ReadonlyArray<{ readonly id: TidebringerId; readonly rootHz: number; readonly tide: number }> = [
  { id: 'tidebringer-ironspine', rootHz: 55.0, tide: 5 },
  { id: 'tidebringer-veilcaster', rootHz: 73.4, tide: 10 },
  { id: 'tidebringer-breachfang', rootHz: 46.25, tide: 15 },
  { id: 'tidebringer-ashencrown', rootHz: 36.7, tide: 20 },
];

interface InternalLiftAccess {
  triggerOverheatRecoveryLift(
    mode: MusicMode,
    bossId: TidebringerId | null,
    tide: number,
    nowSec: number,
  ): void;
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
  const ctx = new MockLiftAudioContext(options);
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

function expectedOctavedRootHz(rootHz: number): number {
  let hz = rootHz;
  let octaves = 0;
  while (hz < LIFT_MIN_HZ && octaves < 8) {
    hz *= 2;
    octaves += 1;
  }
  return hz;
}

function getVoiceFilter(osc: MockOscillatorNode): MockBiquadFilterNode | null {
  const first = osc.connections[0];
  return first instanceof MockBiquadFilterNode ? first : null;
}

function getVoiceGain(osc: MockOscillatorNode): MockGainNode | null {
  const first = osc.connections[0];
  if (first instanceof MockGainNode) {
    return first;
  }
  if (first instanceof MockBiquadFilterNode) {
    const second = first.connections[0];
    return second instanceof MockGainNode ? second : null;
  }
  return null;
}

function getVoicePanner(osc: MockOscillatorNode): MockStereoPannerNode | null {
  const gain = getVoiceGain(osc);
  if (!gain) {
    return null;
  }
  const dest = gain.connections[0];
  return dest instanceof MockStereoPannerNode ? dest : null;
}

function getPeakGain(gainNode: MockGainNode): number {
  let max = 0;
  for (let i = 0; i < gainNode.gain.ops.length; i += 1) {
    const op = gainNode.gain.ops[i];
    if (op !== undefined && Number.isFinite(op.value) && op.value > max) {
      max = op.value;
    }
  }
  return max;
}

function getStartFreq(param: MockAudioParam): number | undefined {
  for (let i = 0; i < param.ops.length; i += 1) {
    const op = param.ops[i];
    if (op !== undefined && op.op === 'setValueAtTime') {
      return op.value;
    }
  }
  return undefined;
}

function getEndFreq(param: MockAudioParam): number | undefined {
  for (let i = 0; i < param.ops.length; i += 1) {
    const op = param.ops[i];
    if (op !== undefined && op.op === 'exponentialRampToValueAtTime') {
      return op.value;
    }
  }
  return undefined;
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
 * Unique M5.16 overheat-recovery musical lift voice signature:
 * - triangle oscillator -> bandpass filter (Q === 1.8) -> gain (peakGain === 0.036, dur === 0.24s)
 * - ascending pitch glide (or Nyquist-clamped equal start/end at ultra-low sampleRate)
 * - ascending bandpass sweep (start <= end)
 * Completely distinct from:
 * - Redline shimmer (Q=2.2, no osc pitch glide, descending bandpass)
 * - Boss defeat Hit 2 (Q=1.6, no osc pitch glide, descending bandpass, dur=0.36s, gain=0.052)
 * - Boss form fill Hit 2 (sawtooth, dur=0.14s)
 * - Veilcaster arp (Q=2.6/3.0, descending bandpass, no osc pitch glide)
 */
function isOverheatRecoveryLiftOsc(osc: MockOscillatorNode): boolean {
  if (osc.type !== 'triangle') {
    return false;
  }
  const filter = getVoiceFilter(osc);
  if (filter === null || filter.type !== 'bandpass') {
    return false;
  }
  if (Math.abs(filter.Q.value - LIFT_FILTER_Q) > 1e-4) {
    return false;
  }
  const gain = getVoiceGain(osc);
  if (gain === null) {
    return false;
  }
  const peak = getPeakGain(gain);
  if (Math.abs(peak - LIFT_MAX_GAIN) > 1e-5) {
    return false;
  }
  const startHz = getStartFreq(osc.frequency);
  const endHz = getEndFreq(osc.frequency);
  if (startHz === undefined || endHz === undefined || endHz < startHz - 1e-6) {
    return false;
  }
  const fStart = getStartFreq(filter.frequency);
  const fEnd = getEndFreq(filter.frequency);
  if (fStart === undefined || fEnd === undefined || fEnd < fStart - 1e-6) {
    return false;
  }
  return true;
}

function assertAllVoiceEnvelopesValid(ctx: MockLiftAudioContext): void {
  for (let i = 0; i < ctx.oscillators.length; i += 1) {
    const osc = ctx.oscillators[i]!;
    const gain = getVoiceGain(osc);
    expect(gain, `osc#${i} must have gain node`).not.toBeNull();
    const ops = gain!.gain.ops;
    const setZero = ops.find((op) => op.op === 'setValueAtTime' && op.value === 0);
    expect(setZero, `osc#${i} starts at 0 gain`).toBeDefined();
    const expOps = ops.filter((op) => op.op === 'exponentialRampToValueAtTime');
    expect(expOps.length, `osc#${i} has exponential decay`).toBeGreaterThanOrEqual(1);
    for (let j = 0; j < expOps.length; j += 1) {
      expect(expOps[j]!.value).toBeGreaterThanOrEqual(0.0001);
    }
    const lastOp = ops[ops.length - 1];
    expect(lastOp?.op).toBe('linearRampToValueAtTime');
    expect(lastOp?.value).toBe(0);
  }
}

// ============================================================================
// M5.16 Test Suite: Turret Overheat-Recovery Musical Relief Lift
// ============================================================================

describe('M5.16: Turret Overheat-Recovery Musical Relief Lift in ProceduralMusicEngine', () => {
  describe('1. Exact 1-hit synthesis contract & modal-root lock (combat + all 4 bosses)', () => {
    it('emits exact 1-hit upward filtered triangle lift synchronized with 480Hz -> normal filter reopen on combat turretOverheated: true -> false', () => {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.45, spatialPanEnabled: true });

      // Frame 0: establish active combat playback while overheated (480Hz muffled dip)
      ctx.currentTime = 0;
      engine.update(
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeState({ phase: 'combat', tide: 6, combatIntensity: 0.5, turretOverheated: true }),
        0,
      );
      expect(ctx.oscillators.filter(isOverheatRecoveryLiftOsc).length).toBe(0);
      expect(getLastScheduledValue(ctx.filters[0]!.frequency)).toBeCloseTo(480, 1);

      // Frame 1: stay overheated (no spurious trigger)
      ctx.currentTime = 0.05;
      engine.update(
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeState({ phase: 'combat', tide: 6, combatIntensity: 0.5, turretOverheated: true }),
        0.05,
      );
      expect(ctx.oscillators.filter(isOverheatRecoveryLiftOsc).length).toBe(0);

      // Frame 2: overheat recovers (true -> false) at t = 0.1
      const before = ctx.oscillators.length;
      ctx.currentTime = 0.1;
      engine.update(
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeState({ phase: 'combat', tide: 6, combatIntensity: 0.5, turretOverheated: false }),
        0.1,
      );

      // Master filter ramps back up from 480Hz to normal combat cutoff (650 + 0.5 * 1550 = 1425Hz)
      expect(getLastScheduledValue(ctx.filters[0]!.frequency)).toBeCloseTo(1425, 1);

      // Exactly 1 overheat-recovery lift voice spawned
      const lifts = ctx.oscillators.slice(before).filter(isOverheatRecoveryLiftOsc);
      expect(lifts.length).toBe(1);
      const lift = lifts[0]!;
      const filter = getVoiceFilter(lift)!;
      const gain = getVoiceGain(lift)!;
      const panner = getVoicePanner(lift)!;

      // Exact modal-locked pitch glide: COMBAT_ROOT_HZ (73.4Hz D2) octaved >= 330Hz -> 587.2Hz (D5) -> +7st (A5)
      const expectedStartHz = expectedOctavedRootHz(COMBAT_ROOT_HZ);
      const expectedEndHz = expectedStartHz * Math.pow(2, LIFT_FIFTH_SEMITONES / 12);
      expect(expectedStartHz).toBeCloseTo(587.2, 2);
      expect(getStartFreq(lift.frequency)).toBeCloseTo(expectedStartHz, 2);
      expect(getEndFreq(lift.frequency)).toBeCloseTo(expectedEndHz, 1);
      expect(getEndFreq(lift.frequency)!).toBeGreaterThan(getStartFreq(lift.frequency)!);

      // Exact ascending bandpass sweep (startHz * 1.15 -> endHz * 2.4, Q = 1.8)
      expect(filter.type).toBe('bandpass');
      expect(filter.Q.value).toBeCloseTo(LIFT_FILTER_Q, 5);
      expect(getStartFreq(filter.frequency)).toBeCloseTo(
        expectedStartHz * LIFT_FILTER_START_MULT,
        1,
      );
      expect(getEndFreq(filter.frequency)).toBeCloseTo(expectedEndHz * LIFT_FILTER_END_MULT, 0);
      expect(getEndFreq(filter.frequency)!).toBeGreaterThan(getStartFreq(filter.frequency)!);

      // Exact ADR envelope timing & subtle gain ceiling
      const t0 = 0.1 + REANCHOR_LEAD_SEC;
      expect(lift.startedAt).toBeCloseTo(t0, 6);
      expect(lift.stoppedAt).toBeCloseTo(t0 + LIFT_DUR_SEC + 0.005, 6);
      expect(getPeakGain(gain)).toBeCloseTo(LIFT_MAX_GAIN, 6);
      expect(getPeakGain(gain)).toBeLessThanOrEqual(LIFT_MAX_GAIN);

      const gainOps = gain.gain.ops;
      const attackOp = gainOps.find(
        (op) => op.op === 'linearRampToValueAtTime' && Math.abs(op.value - LIFT_MAX_GAIN) < 1e-6,
      );
      const sustainOp = gainOps.find(
        (op) => op.op === 'setValueAtTime' && Math.abs(op.value - LIFT_MAX_GAIN) < 1e-6,
      );
      expect(attackOp).toBeDefined();
      expect(sustainOp).toBeDefined();
      expect(attackOp!.time - t0).toBeCloseTo(LIFT_ATTACK_SEC, 6);
      expect(sustainOp!.time - attackOp!.time).toBeCloseTo(LIFT_SUSTAIN_SEC, 6);

      // First recovery pans deterministically to +0.2
      expect(panner).not.toBeNull();
      expect(panner.pan.value).toBeCloseTo(LIFT_PAN, 6);

      expect(ctx.violations).toEqual([]);
      assertAllVoiceEnvelopesValid(ctx);
      engine.dispose();
    });

    it('locks recovery lift pitch and ascending bandpass sweep to each of the 4 Tidebringer modal roots across boss forms', () => {
      for (const boss of BOSS_CASES) {
        for (const form of [1, 2, 3] as const) {
          const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
          const engine = new ProceduralMusicEngine({ musicVolume: 0.45, spatialPanEnabled: true });

          // Frame 0: active boss combat while overheated (0.85x master filter dip)
          ctx.currentTime = 0;
          engine.update(
            ctx,
            masterGain,
            whiteBuf,
            pinkBuf,
            makeState({
              phase: 'combat',
              tide: boss.tide,
              activeBossId: boss.id,
              activeBossForm: form,
              activeBossHpRatio: 0.6,
              turretOverheated: true,
            }),
            0,
          );
          const overheatedMasterHz = getLastScheduledValue(ctx.filters[0]!.frequency)!;

          // Frame 1: recover overheat while remaining on same boss & form
          const before = ctx.oscillators.length;
          ctx.currentTime = 0.08;
          engine.update(
            ctx,
            masterGain,
            whiteBuf,
            pinkBuf,
            makeState({
              phase: 'combat',
              tide: boss.tide,
              activeBossId: boss.id,
              activeBossForm: form,
              activeBossHpRatio: 0.6,
              turretOverheated: false,
            }),
            0.08,
          );

          const recoveredMasterHz = getLastScheduledValue(ctx.filters[0]!.frequency)!;
          expect(
            recoveredMasterHz,
            `${boss.id} F${form}: master filter recovers from 0.85x dip`,
          ).toBeGreaterThan(overheatedMasterHz);

          const lifts = ctx.oscillators.slice(before).filter(isOverheatRecoveryLiftOsc);
          expect(lifts.length, `${boss.id} F${form}: exact 1 lift`).toBe(1);
          const lift = lifts[0]!;
          const filter = getVoiceFilter(lift)!;
          const gain = getVoiceGain(lift)!;
          const panner = getVoicePanner(lift)!;

          const expectedStartHz = expectedOctavedRootHz(boss.rootHz);
          const expectedEndHz = expectedStartHz * Math.pow(2, LIFT_FIFTH_SEMITONES / 12);
          expect(expectedStartHz).toBeGreaterThanOrEqual(LIFT_MIN_HZ);
          expect(getStartFreq(lift.frequency), `${boss.id} F${form} startHz`).toBeCloseTo(
            expectedStartHz,
            2,
          );
          expect(getEndFreq(lift.frequency), `${boss.id} F${form} endHz`).toBeCloseTo(
            expectedEndHz,
            1,
          );
          expect(getStartFreq(filter.frequency), `${boss.id} F${form} filterStart`).toBeCloseTo(
            expectedStartHz * LIFT_FILTER_START_MULT,
            1,
          );
          expect(getEndFreq(filter.frequency), `${boss.id} F${form} filterEnd`).toBeCloseTo(
            expectedEndHz * LIFT_FILTER_END_MULT,
            0,
          );
          expect(getPeakGain(gain)).toBeCloseTo(LIFT_MAX_GAIN, 6);
          expect(panner.pan.value).toBeCloseTo(LIFT_PAN, 6);
          expect(ctx.violations, `${boss.id} F${form}`).toEqual([]);
          engine.dispose();
        }
      }
    });

    it('fires modal-locked incoming boss lift on combat -> boss overheat recovery and composes cleanly with redline + bunkerCritical', () => {
      // 1) combat -> boss simultaneous with turretOverheated: true -> false
      {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.45, spatialPanEnabled: true });

        ctx.currentTime = 0;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ phase: 'combat', tide: 15, turretOverheated: true }),
          0,
        );

        const before = ctx.oscillators.length;
        ctx.currentTime = 0.08;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({
            phase: 'combat',
            tide: 15,
            activeBossId: 'tidebringer-breachfang',
            activeBossForm: 1,
            turretOverheated: false,
          }),
          0.08,
        );

        const lifts = ctx.oscillators.slice(before).filter(isOverheatRecoveryLiftOsc);
        expect(lifts.length).toBe(1);
        expect(getStartFreq(lifts[0]!.frequency)).toBeCloseTo(expectedOctavedRootHz(46.25), 2);
        expect(ctx.violations).toEqual([]);
        engine.dispose();
      }

      // 2) Composability with turretInRedline + bunkerCritical on combat overheat recovery
      {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.45, spatialPanEnabled: true });

        ctx.currentTime = 0;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({
            phase: 'combat',
            tide: 10,
            combatIntensity: 0.6,
            turretOverheated: true,
            turretInRedline: true,
            bunkerCritical: true,
          }),
          0,
        );

        const before = ctx.oscillators.length;
        ctx.currentTime = 0.06;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({
            phase: 'combat',
            tide: 10,
            combatIntensity: 0.6,
            turretOverheated: false,
            turretInRedline: true,
            bunkerCritical: true,
          }),
          0.06,
        );

        const lifts = ctx.oscillators.slice(before).filter(isOverheatRecoveryLiftOsc);
        expect(lifts.length).toBe(1);
        expect(ctx.violations).toEqual([]);
        assertAllVoiceEnvelopesValid(ctx);
        engine.dispose();
      }
    });
  });

  describe('2. Zero spurious triggers (strict gating, lifecycle wakes, & M5.11/M5.13 mutual exclusion)', () => {
    it('emits 0 lifts on cold start, steady false->false, false->true overheat entry, and steady true->true', () => {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.45 });

      // Cold start false -> steady false -> enter overheat (false -> true) -> steady true
      const frames: ReadonlyArray<{ readonly t: number; readonly overheated: boolean }> = [
        { t: 0.0, overheated: false },
        { t: 0.1, overheated: false },
        { t: 0.2, overheated: false },
        { t: 0.3, overheated: true },
        { t: 0.4, overheated: true },
        { t: 0.5, overheated: true },
      ];
      for (const frame of frames) {
        ctx.currentTime = frame.t;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ phase: 'combat', tide: 8, turretOverheated: frame.overheated }),
          frame.t,
        );
      }
      expect(ctx.oscillators.filter(isOverheatRecoveryLiftOsc).length).toBe(0);
      expect(ctx.violations).toEqual([]);
      engine.dispose();

      // Cold start directly with turretOverheated: true on frame 0
      const h2 = createHarness();
      const e2 = new ProceduralMusicEngine({ musicVolume: 0.45 });
      h2.ctx.currentTime = 0;
      e2.update(
        h2.ctx,
        h2.masterGain,
        h2.whiteBuf,
        h2.pinkBuf,
        makeState({ phase: 'combat', tide: 8, turretOverheated: true }),
        0,
      );
      expect(h2.ctx.oscillators.filter(isOverheatRecoveryLiftOsc).length).toBe(0);
      expect(h2.ctx.violations).toEqual([]);
      e2.dispose();
    });

    it('emits 0 lifts inside or crossing non-combat/non-boss modes (armory, intermission, boss_warning, victory, defeat, climax_outro)', () => {
      const nonCombatModes: ReadonlyArray<{
        readonly label: string;
        readonly patch: Partial<MusicStateInput>;
      }> = [
        { label: 'armory', patch: { armoryOpen: true } },
        { label: 'intermission', patch: { phase: 'intermission' } },
        { label: 'upgrade', patch: { phase: 'upgrade' } },
        { label: 'boss_warning', patch: { bossWarningActive: true, bossWarningProgress: 0.5 } },
        { label: 'victory', patch: { phase: 'victory' } },
        { label: 'defeat', patch: { phase: 'defeat' } },
        { label: 'climax_outro detonation', patch: { climaxOutroAct: 'detonation' } },
        { label: 'climax_outro tide_recede', patch: { climaxOutroAct: 'tide_recede' } },
      ];

      for (const modeCase of nonCombatModes) {
        // Case A: true -> false staying inside non-combat mode
        {
          const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
          const engine = new ProceduralMusicEngine({ musicVolume: 0.45 });
          ctx.currentTime = 0;
          engine.update(
            ctx,
            masterGain,
            whiteBuf,
            pinkBuf,
            makeState({ ...modeCase.patch, turretOverheated: true }),
            0,
          );
          ctx.currentTime = 0.08;
          engine.update(
            ctx,
            masterGain,
            whiteBuf,
            pinkBuf,
            makeState({ ...modeCase.patch, turretOverheated: false }),
            0.08,
          );
          expect(
            ctx.oscillators.filter(isOverheatRecoveryLiftOsc).length,
            `${modeCase.label}: in-mode true->false`,
          ).toBe(0);
          engine.dispose();
        }

        // Case B: combat (true) -> non-combat mode (false)
        {
          const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
          const engine = new ProceduralMusicEngine({ musicVolume: 0.45 });
          ctx.currentTime = 0;
          engine.update(
            ctx,
            masterGain,
            whiteBuf,
            pinkBuf,
            makeState({ phase: 'combat', turretOverheated: true }),
            0,
          );
          ctx.currentTime = 0.08;
          engine.update(
            ctx,
            masterGain,
            whiteBuf,
            pinkBuf,
            makeState({ ...modeCase.patch, turretOverheated: false }),
            0.08,
          );
          expect(
            ctx.oscillators.filter(isOverheatRecoveryLiftOsc).length,
            `${modeCase.label}: combat(true)->mode(false)`,
          ).toBe(0);
          engine.dispose();
        }

        // Case C: non-combat mode (true) -> combat (false)
        {
          const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
          const engine = new ProceduralMusicEngine({ musicVolume: 0.45 });
          ctx.currentTime = 0;
          engine.update(
            ctx,
            masterGain,
            whiteBuf,
            pinkBuf,
            makeState({ ...modeCase.patch, turretOverheated: true }),
            0,
          );
          ctx.currentTime = 0.08;
          engine.update(
            ctx,
            masterGain,
            whiteBuf,
            pinkBuf,
            makeState({ phase: 'combat', turretOverheated: false }),
            0.08,
          );
          expect(
            ctx.oscillators.filter(isOverheatRecoveryLiftOsc).length,
            `${modeCase.label}: mode(true)->combat(false)`,
          ).toBe(0);
          engine.dispose();
        }
      }
    });

    it('emits 0 spurious lifts waking from suspend, tabHidden, reset, setEnabled(false), setVolume(0), ctx.suspended, or context switch', () => {
      const wakeCases: ReadonlyArray<{
        readonly name: string;
        readonly interruptAndRestore: (
          engine: ProceduralMusicEngine,
          ctx: MockLiftAudioContext,
          masterGain: AudioNodeLike,
          whiteBuf: AudioBufferLike,
          pinkBuf: AudioBufferLike,
        ) => {
          readonly wakeCtx: MockLiftAudioContext;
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
              makeState({ phase: 'combat', turretOverheated: true, tabHidden: true }),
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
              makeState({ phase: 'combat', turretOverheated: true }),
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
              makeState({ phase: 'combat', turretOverheated: true }),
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
              makeState({ phase: 'combat', turretOverheated: true }),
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

        // Active overheated combat frame
        ctx.currentTime = 0;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ phase: 'combat', tide: 6, turretOverheated: true }),
          0,
        );

        const { wakeCtx, wakeMaster, wakeTime } = wc.interruptAndRestore(
          engine,
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
        );

        // Wake frame with turretOverheated: false MUST emit 0 lifts
        const before = wakeCtx.oscillators.length;
        wakeCtx.currentTime = wakeTime;
        engine.update(
          wakeCtx,
          wakeMaster,
          whiteBuf,
          pinkBuf,
          makeState({ phase: 'combat', tide: 6, turretOverheated: false }),
          wakeTime,
        );
        expect(
          wakeCtx.oscillators.slice(before).filter(isOverheatRecoveryLiftOsc).length,
          `${wc.name}: 0 spurious lifts on wake`,
        ).toBe(0);
        expect(wakeCtx.violations, wc.name).toEqual([]);
        engine.dispose();
      }
    });

    it('never stacks on top of M5.11 boss form escalation fill or M5.13 boss defeat resolution cadence on the same frame', () => {
      // 1) M5.11 Boss form escalation (F1->F2, F2->F3, F1->F3) same frame as overheat recovery
      for (const [fromForm, toForm] of [
        [1, 2],
        [2, 3],
        [1, 3],
      ] as const) {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.45, spatialPanEnabled: true });

        ctx.currentTime = 0;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({
            phase: 'combat',
            tide: 5,
            activeBossId: 'tidebringer-ironspine',
            activeBossForm: fromForm,
            turretOverheated: true,
          }),
          0,
        );

        const before = ctx.oscillators.length;
        ctx.currentTime = 0.08;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({
            phase: 'combat',
            tide: 5,
            activeBossId: 'tidebringer-ironspine',
            activeBossForm: toForm,
            turretOverheated: false,
          }),
          0.08,
        );

        // M5.11 fill sawtooth stab present, 0 M5.16 overheat recovery lifts
        const spawned = ctx.oscillators.slice(before);
        expect(
          spawned.filter(isOverheatRecoveryLiftOsc).length,
          `M5.11 F${fromForm}->F${toForm}: 0 overheat lifts`,
        ).toBe(0);
        const sawStab = spawned.find(
          (osc) => osc.type === 'sawtooth' && getVoiceFilter(osc)?.type === 'bandpass',
        );
        expect(sawStab, `M5.11 F${fromForm}->F${toForm}: form escalation fill fired`).toBeDefined();

        // Next steady frame (false -> false) MUST NOT emit a delayed overheat lift
        const beforeNext = ctx.oscillators.length;
        ctx.currentTime = 0.16;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({
            phase: 'combat',
            tide: 5,
            activeBossId: 'tidebringer-ironspine',
            activeBossForm: toForm,
            turretOverheated: false,
          }),
          0.16,
        );
        expect(ctx.oscillators.slice(beforeNext).filter(isOverheatRecoveryLiftOsc).length).toBe(0);
        expect(ctx.violations).toEqual([]);
        engine.dispose();
      }

      // 2) M5.13 Boss defeat resolution cadence (boss -> combat AND boss -> intermission) same frame as overheat recovery
      for (const nextPhase of ['combat', 'intermission'] as const) {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.45, spatialPanEnabled: true });

        ctx.currentTime = 0;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({
            phase: 'combat',
            tide: 15,
            activeBossId: 'tidebringer-breachfang',
            activeBossForm: 3,
            turretOverheated: true,
          }),
          0,
        );

        const before = ctx.oscillators.length;
        ctx.currentTime = 0.08;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({
            phase: nextPhase,
            tide: 15,
            activeBossId: null,
            turretOverheated: false,
          }),
          0.08,
        );

        const spawned = ctx.oscillators.slice(before);
        expect(
          spawned.filter(isOverheatRecoveryLiftOsc).length,
          `M5.13 boss->${nextPhase}: 0 overheat lifts`,
        ).toBe(0);
        // Confirm M5.13 cadence Hit 2 (triangle bandpass Q=1.6) fired
        const cadenceHit2 = spawned.find(
          (osc) =>
            osc.type === 'triangle' &&
            getVoiceFilter(osc)?.type === 'bandpass' &&
            Math.abs((getVoiceFilter(osc)?.Q.value ?? 0) - 1.6) < 1e-4,
        );
        expect(cadenceHit2, `M5.13 boss->${nextPhase}: boss defeat cadence fired`).toBeDefined();

        // Next frame MUST NOT fire delayed overheat lift
        const beforeNext = ctx.oscillators.length;
        ctx.currentTime = 0.16;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({
            phase: nextPhase,
            tide: 15,
            activeBossId: null,
            turretOverheated: false,
          }),
          0.16,
        );
        expect(ctx.oscillators.slice(beforeNext).filter(isOverheatRecoveryLiftOsc).length).toBe(0);
        expect(ctx.violations).toEqual([]);
        engine.dispose();
      }
    });
  });

  describe('3. Cooldown anti-spam (0.8s), backwards clock jump recovery, & reset() clear', () => {
    it('suppresses rapid overheat jitter inside 0.8s cooldown and fires cleanly at/after >= 0.8s', () => {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.45, spatialPanEnabled: true });

      // Start overheated at t = 0
      ctx.currentTime = 0;
      engine.update(
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeState({ phase: 'combat', tide: 4, turretOverheated: true }),
        0,
      );

      // Recovery #1 at t = 0.25 -> FIRES (+0.2 pan)
      ctx.currentTime = 0.25;
      engine.update(
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeState({ phase: 'combat', tide: 4, turretOverheated: false }),
        0.25,
      );
      expect(ctx.oscillators.filter(isOverheatRecoveryLiftOsc).length).toBe(1);

      // Jitter cycle A (t = 0.35 overheated -> t = 0.40 recovered, delta = 0.15s < 0.8s) -> SUPPRESSED
      ctx.currentTime = 0.35;
      engine.update(
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeState({ phase: 'combat', tide: 4, turretOverheated: true }),
        0.35,
      );
      ctx.currentTime = 0.4;
      engine.update(
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeState({ phase: 'combat', tide: 4, turretOverheated: false }),
        0.4,
      );
      expect(ctx.oscillators.filter(isOverheatRecoveryLiftOsc).length).toBe(1);

      // Jitter cycle B (t = 0.90 overheated -> t = 1.00 recovered, delta = 0.75s < 0.8s) -> SUPPRESSED
      ctx.currentTime = 0.9;
      engine.update(
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeState({ phase: 'combat', tide: 4, turretOverheated: true }),
        0.9,
      );
      ctx.currentTime = 1.0;
      engine.update(
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeState({ phase: 'combat', tide: 4, turretOverheated: false }),
        1.0,
      );
      expect(ctx.oscillators.filter(isOverheatRecoveryLiftOsc).length).toBe(1);

      // Recovery #2 at t = 1.05 (exact delta = 0.80s >= 0.8s after t = 0.25) -> FIRES (-0.2 pan)
      ctx.currentTime = 1.02;
      engine.update(
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeState({ phase: 'combat', tide: 4, turretOverheated: true }),
        1.02,
      );
      ctx.currentTime = 1.05;
      engine.update(
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeState({ phase: 'combat', tide: 4, turretOverheated: false }),
        1.05,
      );
      const lifts = ctx.oscillators.filter(isOverheatRecoveryLiftOsc);
      expect(lifts.length).toBe(2);
      expect(getVoicePanner(lifts[0]!)!.pan.value).toBeCloseTo(LIFT_PAN, 6);
      expect(getVoicePanner(lifts[1]!)!.pan.value).toBeCloseTo(-LIFT_PAN, 6);
      expect(ctx.violations).toEqual([]);
      engine.dispose();
    });

    it('recovers cooldown cleanly after backwards clock jumps (large & small) and clears cooldown + pan sign on reset()', () => {
      // 1) Large backwards clock jump (> 0.05s) while overheated -> never wedges cooldown
      {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.45, spatialPanEnabled: true });

        ctx.currentTime = 5.0;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ phase: 'combat', tide: 4, turretOverheated: true }),
          5.0,
        );
        ctx.currentTime = 5.1;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ phase: 'combat', tide: 4, turretOverheated: false }),
          5.1,
        );
        expect(ctx.oscillators.filter(isOverheatRecoveryLiftOsc).length).toBe(1);

        // Clock jumps backwards to t = 1.0 (overheated), then recovers at t = 1.1 (< 5.1!)
        ctx.currentTime = 1.0;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ phase: 'combat', tide: 4, turretOverheated: true }),
          1.0,
        );
        ctx.currentTime = 1.1;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ phase: 'combat', tide: 4, turretOverheated: false }),
          1.1,
        );
        expect(ctx.oscillators.filter(isOverheatRecoveryLiftOsc).length).toBe(2);

        // Also test backwards jump occurring directly ON the recovery frame
        ctx.currentTime = 1.2;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ phase: 'combat', tide: 4, turretOverheated: true }),
          1.2,
        );
        ctx.currentTime = 0.5;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ phase: 'combat', tide: 4, turretOverheated: false }),
          0.5,
        );
        expect(ctx.oscillators.filter(isOverheatRecoveryLiftOsc).length).toBe(3);
        expect(ctx.violations).toEqual([]);
        engine.dispose();
      }

      // 2) Small backwards clock drift (< 0.05s, below handleBackwardsClockJump threshold) still unblocks cooldown
      {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.45 });

        ctx.currentTime = 5.0;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ phase: 'combat', tide: 4, turretOverheated: true }),
          5.0,
        );
        ctx.currentTime = 5.1;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ phase: 'combat', tide: 4, turretOverheated: false }),
          5.1,
        );
        expect(ctx.oscillators.filter(isOverheatRecoveryLiftOsc).length).toBe(1);

        ctx.currentTime = 5.09;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ phase: 'combat', tide: 4, turretOverheated: true }),
          5.09,
        );
        ctx.currentTime = 5.08;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ phase: 'combat', tide: 4, turretOverheated: false }),
          5.08,
        );
        expect(ctx.oscillators.filter(isOverheatRecoveryLiftOsc).length).toBe(2);
        expect(ctx.violations).toEqual([]);
        engine.dispose();
      }

      // 3) reset() clears cooldown immediately & resets pan alternation sign back to +0.2
      {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.45, spatialPanEnabled: true });

        ctx.currentTime = 2.0;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ phase: 'combat', tide: 4, turretOverheated: true }),
          2.0,
        );
        ctx.currentTime = 2.1;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ phase: 'combat', tide: 4, turretOverheated: false }),
          2.1,
        );
        const firstLift = ctx.oscillators.filter(isOverheatRecoveryLiftOsc)[0]!;
        expect(getVoicePanner(firstLift)!.pan.value).toBeCloseTo(LIFT_PAN, 6);

        // Reset at t = 2.15 (well inside 0.8s cooldown)
        ctx.currentTime = 2.15;
        engine.reset(false);

        // New run: overheated at 2.20 -> recovered at 2.25 (only 0.15s after first lift, MUST fire with +0.2 pan)
        ctx.currentTime = 2.2;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ phase: 'combat', tide: 4, turretOverheated: true }),
          2.2,
        );
        ctx.currentTime = 2.25;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ phase: 'combat', tide: 4, turretOverheated: false }),
          2.25,
        );
        const allLifts = ctx.oscillators.filter(isOverheatRecoveryLiftOsc);
        expect(allLifts.length).toBe(2);
        expect(getVoicePanner(allLifts[1]!)!.pan.value).toBeCloseTo(LIFT_PAN, 6);
        expect(ctx.violations).toEqual([]);
        engine.dispose();
      }
    });
  });

  describe('4. Strict zero-preemption headroom discipline (8/8 vs 7/8 capacity) & same-frame P1/P2 survival', () => {
    it('emits 0 voices and steals 0 existing voices at 8/8 capacity (for both P1 and P4 active beds)', () => {
      for (const existingPriority of [1, 4] as const) {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.45, spatialPanEnabled: true });
        expect(engine.attachGraphIfNeeded(ctx, masterGain, whiteBuf, pinkBuf, 0)).toBe(true);
        const internal = engine as unknown as InternalLiftAccess;

        // Fill all 8 voice slots
        for (let i = 0; i < MAX_MUSIC_VOICES; i += 1) {
          internal.spawnToneVoice('sine', 220 + i * 20, undefined, 0.05, 1.5, 0.01, 0.2, 0.05, existingPriority);
        }
        expect(engine.getTelemetry().activeMusicVoices).toBe(MAX_MUSIC_VOICES);

        const existingOscs = ctx.oscillators.slice();
        const nodesBefore = ctx.totalCreatedNodes();

        // Direct trigger at 8/8 MUST be a complete no-op (0 allocations, 0 steals)
        ctx.currentTime = 0.2;
        internal.triggerOverheatRecoveryLift('combat', null, 4, 0.2);
        internal.triggerOverheatRecoveryLift('boss', 'tidebringer-ironspine', 5, 0.2);

        expect(ctx.totalCreatedNodes(), `8/8 P${existingPriority}: 0 new nodes`).toBe(nodesBefore);
        expect(engine.getTelemetry().activeMusicVoices).toBe(MAX_MUSIC_VOICES);
        for (let i = 0; i < existingOscs.length; i += 1) {
          const osc = existingOscs[i]!;
          expect(osc.disconnectCount, `8/8 P${existingPriority} osc#${i} untouched`).toBe(0);
          expect(osc.stopCount, `8/8 P${existingPriority} osc#${i} not preempt-stopped`).toBe(1);
        }

        // Release 1 slot -> 7/8 -> first spawn MUST still get panSign +1 (+0.2) because failed 8/8 attempts did not flip state
        existingOscs[0]!.triggerEnded();
        expect(engine.getTelemetry().activeMusicVoices).toBe(MAX_MUSIC_VOICES - 1);
        internal.triggerOverheatRecoveryLift('combat', null, 4, 0.25);
        expect(engine.getTelemetry().activeMusicVoices).toBe(MAX_MUSIC_VOICES);
        const lifts = ctx.oscillators.filter(isOverheatRecoveryLiftOsc);
        expect(lifts.length).toBe(1);
        expect(getVoicePanner(lifts[0]!)!.pan.value).toBeCloseTo(LIFT_PAN, 6);

        expect(ctx.violations).toEqual([]);
        engine.dispose();
      }
    });

    it('spawns cleanly at 7/8 capacity with 0 steals and survives same-frame P1/P2/P3 combat voices', () => {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.45, spatialPanEnabled: true });
      expect(engine.attachGraphIfNeeded(ctx, masterGain, whiteBuf, pinkBuf, 0)).toBe(true);
      const internal = engine as unknown as InternalLiftAccess;

      // Fill 7/8 slots with mixed priorities (P1, P2, P3, P4)
      const priorities: ReadonlyArray<1 | 2 | 3 | 4> = [1, 1, 2, 2, 3, 4, 4];
      for (let i = 0; i < priorities.length; i += 1) {
        internal.spawnToneVoice('sine', 240 + i * 25, undefined, 0.05, 1.5, 0.01, 0.2, 0.05, priorities[i]!);
      }
      expect(engine.getTelemetry().activeMusicVoices).toBe(7);
      const existingOscs = ctx.oscillators.slice();

      // Spawn lift at 7/8 -> reaches 8/8 with ZERO steals
      ctx.currentTime = 0.2;
      internal.triggerOverheatRecoveryLift('boss', 'tidebringer-veilcaster', 10, 0.2);
      expect(engine.getTelemetry().activeMusicVoices).toBe(MAX_MUSIC_VOICES);
      const liftOsc = ctx.oscillators.find(isOverheatRecoveryLiftOsc)!;
      expect(liftOsc).toBeDefined();
      for (let i = 0; i < existingOscs.length; i += 1) {
        expect(existingOscs[i]!.disconnectCount).toBe(0);
        expect(existingOscs[i]!.stopCount).toBe(1);
      }

      // Now at 8/8, attempt to spawn same-frame P1, P2, and P3 voices -> lift (P4) MUST survive untouched
      internal.spawnToneVoice('triangle', 880, undefined, 0.22, 0.1, 0.004, 0.01, 0.04, 1);
      internal.spawnToneVoice('sawtooth', 660, undefined, 0.22, 0.1, 0.004, 0.01, 0.04, 2);
      internal.spawnToneVoice('sawtooth', 520, undefined, 0.22, 0.1, 0.004, 0.01, 0.04, 3);
      expect(liftOsc.disconnectCount).toBe(0);
      expect(liftOsc.stopCount).toBe(1);
      expect(internal.activeVoices.some((v) => v.source === liftOsc)).toBe(true);
      expect(internal.activeVoices.find((v) => v.source === liftOsc)?.priority).toBe(4);

      expect(ctx.violations).toEqual([]);
      engine.dispose();
    });

    it('[Audit 86e74ddb P1] survives same-frame engine.update() lookahead P3/P4 steps in Ashencrown F1/F2 and high-intensity combat downbeats', () => {
      const scenarios: ReadonlyArray<{
        readonly name: string;
        readonly stateBase: Partial<MusicStateInput>;
        readonly nextStepOffsetSec: number;
      }> = [
        {
          name: 'Ashencrown F1 downbeat (nextStepTime in [now, now+0.02))',
          stateBase: {
            phase: 'combat',
            tide: 20,
            activeBossId: 'tidebringer-ashencrown',
            activeBossForm: 1,
            combatIntensity: 0.9,
          },
          nextStepOffsetSec: 0.01,
        },
        {
          name: 'Ashencrown F2 lookahead (nextStepTime in [now+0.02, now+0.12))',
          stateBase: {
            phase: 'combat',
            tide: 20,
            activeBossId: 'tidebringer-ashencrown',
            activeBossForm: 2,
            combatIntensity: 0.9,
          },
          nextStepOffsetSec: 0.06,
        },
        {
          name: 'High-intensity combat downbeat (nextStepTime in [now, now+0.02))',
          stateBase: {
            phase: 'combat',
            tide: 12,
            activeBossId: null,
            activeBossForm: 1,
            combatIntensity: 0.95,
          },
          nextStepOffsetSec: 0.01,
        },
      ];

      for (const sc of scenarios) {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.45, spatialPanEnabled: true });
        const internal = engine as unknown as InternalLiftAccess;

        // Frame 1: prime mode with turretOverheated = true
        ctx.currentTime = 0;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ ...sc.stateBase, turretOverheated: true }),
          0,
        );

        // Advance past initial voices so we control exact 7/8 P3/P4 occupancy (ZERO P1/P2 fodder)
        const now = 2.0;
        ctx.currentTime = now;
        engine.getTelemetry();
        expect(engine.getTelemetry().activeMusicVoices, `${sc.name}: clean before seeding`).toBe(0);

        const seedPriorities: ReadonlyArray<3 | 4> = [4, 4, 4, 3, 3, 3, 3];
        for (let i = 0; i < seedPriorities.length; i += 1) {
          internal.spawnToneVoice(
            'sawtooth',
            180 + i * 20,
            undefined,
            now - 0.05,
            1.4,
            0.01,
            0.2,
            0.05,
            seedPriorities[i]!,
          );
        }
        expect(engine.getTelemetry().activeMusicVoices, `${sc.name}: seeded 7/8`).toBe(7);

        // Align sequencer to step 0 downbeat within the same-frame lookahead window
        internal.stepIndex = 0;
        internal.barIndex = 0;
        internal.nextStepTime = now + sc.nextStepOffsetSec;

        const oscBefore = ctx.oscillators.length;
        // Frame 2: full production engine.update() transition turretOverheated: true -> false
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ ...sc.stateBase, turretOverheated: false }),
          now,
        );

        const spawnedOscs = ctx.oscillators.slice(oscBefore);
        const lifts = spawnedOscs.filter(isOverheatRecoveryLiftOsc);
        expect(lifts.length, `${sc.name}: lift spawned`).toBe(1);
        // Confirm same-frame lookahead actually emitted additional step voices
        expect(spawnedOscs.length, `${sc.name}: lookahead scheduled step voices`).toBeGreaterThan(1);

        const lift = lifts[0]!;
        const gain = getVoiceGain(lift)!;
        expect(gain, `${sc.name}: lift gain`).not.toBeNull();
        expect(lift.disconnectCount, `${sc.name}: lift not disconnected`).toBe(0);
        expect(lift.stopCount, `${sc.name}: lift not preempt-stopped`).toBe(1);
        expect(
          gain.gain.ops.filter((op) => op.op === 'cancelScheduledValues').length,
          `${sc.name}: lift gain not cancelled by preempt fade`,
        ).toBe(0);
        expect(
          internal.activeVoices.some((v) => v.source === lift),
          `${sc.name}: lift remains in activeVoices`,
        ).toBe(true);
        expect(
          internal.activeVoices.find((v) => v.source === lift)?.priority,
          `${sc.name}: lift priority is 4`,
        ).toBe(4);
        expect(ctx.violations, sc.name).toEqual([]);
        engine.dispose();
      }
    });
  });

  describe('5. Stereo alternation, live recentering, mono fallback, low sampleRate Nyquist, non-finite time, & defensive guards', () => {
    it('alternates stereo pan (+0.2 / -0.2 / +0.2 / -0.2) across consecutive recoveries and honors spatialPanEnabled + mono fallback', () => {
      // 1) Stereo alternation across 4 consecutive recoveries
      {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.45, spatialPanEnabled: true });

        const expectedPans = [LIFT_PAN, -LIFT_PAN, LIFT_PAN, -LIFT_PAN];
        let t = 0;
        for (let i = 0; i < expectedPans.length; i += 1) {
          ctx.currentTime = t;
          engine.update(
            ctx,
            masterGain,
            whiteBuf,
            pinkBuf,
            makeState({ phase: 'combat', tide: 6, turretOverheated: true }),
            t,
          );
          t += 0.1;
          ctx.currentTime = t;
          engine.update(
            ctx,
            masterGain,
            whiteBuf,
            pinkBuf,
            makeState({ phase: 'combat', tide: 6, turretOverheated: false }),
            t,
          );
          t += LIFT_COOLDOWN_SEC + 0.1;
        }

        const lifts = ctx.oscillators.filter(isOverheatRecoveryLiftOsc);
        expect(lifts.length).toBe(4);
        for (let i = 0; i < expectedPans.length; i += 1) {
          const panner = getVoicePanner(lifts[i]!)!;
          expect(panner, `lift #${i} has panner`).not.toBeNull();
          expect(Math.abs(panner.pan.value)).toBeGreaterThanOrEqual(SPATIAL_PAN_DEADZONE);
          expect(Math.abs(panner.pan.value)).toBeLessThanOrEqual(MAX_SPATIAL_PAN);
          expect(panner.pan.value, `lift #${i} alternating pan`).toBeCloseTo(expectedPans[i]!, 6);
        }
        expect(ctx.violations).toEqual([]);
        engine.dispose();
      }

      // 2) Live setSpatialPanEnabled(false) recentering (both playing and future-scheduled lift)
      {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.45, spatialPanEnabled: true });
        expect(engine.attachGraphIfNeeded(ctx, masterGain, whiteBuf, pinkBuf, 0)).toBe(true);
        const internal = engine as unknown as InternalLiftAccess;

        // Playing lift: starts at 0.02, disable stereo at t = 0.08 -> smooth 15ms linear ramp to 0
        ctx.currentTime = 0;
        internal.triggerOverheatRecoveryLift('combat', null, 4, 0);
        const playingLift = ctx.oscillators[0]!;
        const playingPanner = getVoicePanner(playingLift)!;
        expect(playingPanner.pan.value).toBeCloseTo(LIFT_PAN, 6);

        // Future-scheduled lift: starts at 0.52, disable stereo at t = 0.08 -> instant snap to 0
        internal.triggerOverheatRecoveryLift('combat', null, 4, 0.5);
        const futureLift = ctx.oscillators[1]!;
        const futurePanner = getVoicePanner(futureLift)!;
        expect(futurePanner.pan.value).toBeCloseTo(-LIFT_PAN, 6);

        ctx.currentTime = 0.08;
        engine.setSpatialPanEnabled(false);

        const smoothRamp = playingPanner.pan.ops.find(
          (op) => op.op === 'linearRampToValueAtTime' && op.value === 0,
        );
        expect(smoothRamp).toBeDefined();
        expect(smoothRamp!.time).toBeCloseTo(0.08 + 0.015, 6);
        expect(futurePanner.pan.value).toBe(0);

        // Subsequent lift while spatialPanEnabled === false creates 0 panners
        const pannersBefore = ctx.panners.length;
        ctx.currentTime = 1.5;
        internal.triggerOverheatRecoveryLift('combat', null, 4, 1.5);
        expect(ctx.panners.length).toBe(pannersBefore);
        expect(getVoicePanner(ctx.oscillators[2]!)).toBeNull();
        expect(ctx.violations).toEqual([]);
        engine.dispose();
      }

      // 3) Mono fallback when createStereoPanner is absent or throws
      for (const fallbackOpts of [
        { withStereoPanner: false },
        { withStereoPanner: true, throwOnStereoPanner: true },
      ]) {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness(fallbackOpts);
        const engine = new ProceduralMusicEngine({ musicVolume: 0.45, spatialPanEnabled: true });
        expect(engine.attachGraphIfNeeded(ctx, masterGain, whiteBuf, pinkBuf, 0)).toBe(true);
        const internal = engine as unknown as InternalLiftAccess;

        internal.triggerOverheatRecoveryLift('combat', null, 4, 0.1);
        const lifts = ctx.oscillators.filter(isOverheatRecoveryLiftOsc);
        expect(lifts.length).toBe(1);
        expect(getVoicePanner(lifts[0]!)).toBeNull();
        expect(getVoiceGain(lifts[0]!)!.connections[0]).toBe(ctx.filters[0]);
        expect(ctx.violations).toEqual([]);
        engine.dispose();
      }
    });

    it('enforces Nyquist clamping across low sampleRates (8k, 4k, 2k, 1k Hz) and handles non-finite nowSec & defensive guards', () => {
      // 1) Low sampleRate Nyquist safety
      for (const sr of [8000, 4000, 2000, 1000] as const) {
        const nyquistSafe = sr * 0.45;
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness({ sampleRate: sr });
        const engine = new ProceduralMusicEngine({ musicVolume: 0.45, spatialPanEnabled: true });
        expect(engine.attachGraphIfNeeded(ctx, masterGain, whiteBuf, pinkBuf, 0)).toBe(true);
        const internal = engine as unknown as InternalLiftAccess;

        internal.triggerOverheatRecoveryLift('combat', null, 4, 0.1);
        for (const boss of BOSS_CASES) {
          internal.triggerOverheatRecoveryLift('boss', boss.id, boss.tide, 0.1);
        }

        expect(ctx.oscillators.length).toBe(5);
        for (let i = 0; i < ctx.oscillators.length; i += 1) {
          const osc = ctx.oscillators[i]!;
          const filter = getVoiceFilter(osc)!;
          const sHz = getStartFreq(osc.frequency)!;
          const eHz = getEndFreq(osc.frequency)!;
          const fsHz = getStartFreq(filter.frequency)!;
          const feHz = getEndFreq(filter.frequency)!;

          expect(sHz, `sr=${sr} osc#${i} startHz <= nyquistSafe`).toBeLessThanOrEqual(nyquistSafe + 1e-6);
          expect(eHz, `sr=${sr} osc#${i} endHz <= nyquistSafe`).toBeLessThanOrEqual(nyquistSafe + 1e-6);
          expect(fsHz, `sr=${sr} osc#${i} fStart <= nyquistSafe`).toBeLessThanOrEqual(nyquistSafe + 1e-6);
          expect(feHz, `sr=${sr} osc#${i} fEnd <= nyquistSafe`).toBeLessThanOrEqual(nyquistSafe + 1e-6);
          expect(sHz).toBeGreaterThanOrEqual(20);
          expect(eHz).toBeGreaterThanOrEqual(sHz - 1e-6);
          expect(feHz).toBeGreaterThanOrEqual(fsHz - 1e-6);
        }
        expect(ctx.violations, `sr=${sr}`).toEqual([]);
        assertAllVoiceEnvelopesValid(ctx);
        engine.dispose();
      }

      // 2) Non-finite / negative / huge nowSec + defensive early guards
      {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.45, spatialPanEnabled: true });
        expect(engine.attachGraphIfNeeded(ctx, masterGain, whiteBuf, pinkBuf, 0)).toBe(true);
        const internal = engine as unknown as InternalLiftAccess;

        for (const badNow of [Number.NaN, Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY, -5, 1e12]) {
          ctx.currentTime = 1.0;
          const before = ctx.oscillators.length;
          internal.triggerOverheatRecoveryLift('combat', null, 4, badNow);
          const spawned = ctx.oscillators.slice(before);
          expect(spawned.length).toBe(1);
          expect(Number.isFinite(spawned[0]!.startedAt!)).toBe(true);
          expect(spawned[0]!.startedAt!).toBeGreaterThanOrEqual(0);
          spawned[0]!.triggerEnded();
        }

        // Invalid mode / null bossId / unknown bossId / disabled / muted / suspended / non-running / disposed -> 0 allocations
        const nodesBeforeGuards = ctx.totalCreatedNodes();
        internal.triggerOverheatRecoveryLift('armory', null, 4, 2.0);
        internal.triggerOverheatRecoveryLift('silent', null, 4, 2.0);
        internal.triggerOverheatRecoveryLift('boss', null, 5, 2.0);
        internal.triggerOverheatRecoveryLift('boss', 'unknown-boss' as TidebringerId, 5, 2.0);

        engine.setEnabled(false);
        internal.triggerOverheatRecoveryLift('combat', null, 4, 2.0);
        engine.setEnabled(true);

        engine.setVolume(0);
        internal.triggerOverheatRecoveryLift('combat', null, 4, 2.0);
        engine.setVolume(0.45);

        engine.suspend(2.1);
        internal.triggerOverheatRecoveryLift('combat', null, 4, 2.2);
        engine.reset(false);

        ctx.state = 'suspended';
        internal.triggerOverheatRecoveryLift('combat', null, 4, 2.3);
        ctx.state = 'running';

        engine.dispose();
        internal.triggerOverheatRecoveryLift('combat', null, 4, 2.4);

        expect(ctx.totalCreatedNodes()).toBe(nodesBeforeGuards);
        expect(ctx.violations).toEqual([]);
        assertAllVoiceEnvelopesValid(ctx);
      }
    });
  });

  describe('6. Mid-lift teardown (100% node disconnect), natural onended cleanup, & static hygiene', () => {
    it('100% disconnects osc, bandpass filter, gain, and panner on mid-lift defeat, detonation, suspend, reset, setEnabled(false), dispose, and natural onended', () => {
      const teardownCases: ReadonlyArray<{
        readonly name: string;
        readonly expectFade: boolean;
        readonly trigger: (
          engine: ProceduralMusicEngine,
          ctx: MockLiftAudioContext,
          masterGain: AudioNodeLike,
          whiteBuf: AudioBufferLike,
          pinkBuf: AudioBufferLike,
          nowSec: number,
        ) => void;
      }> = [
        {
          name: 'mid-lift defeat',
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
            // Strictly between faded expiry (~0.108) and natural end (0.27)
            ctx.currentTime = now + 0.05;
            engine.getTelemetry();
          },
        },
        {
          name: 'mid-lift detonation',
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
          name: 'mid-lift suspend()',
          expectFade: true,
          trigger: (engine, ctx, _m, _w, _p, now) => {
            ctx.currentTime = now;
            engine.suspend(now);
            ctx.currentTime = now + 0.05;
            engine.getTelemetry();
          },
        },
        {
          name: 'mid-lift reset(false)',
          expectFade: true,
          trigger: (engine, ctx, _m, _w, _p, now) => {
            ctx.currentTime = now;
            engine.reset(false);
            ctx.currentTime = now + 0.05;
            engine.getTelemetry();
          },
        },
        {
          name: 'mid-lift setEnabled(false)',
          expectFade: true,
          trigger: (engine, ctx, _m, _w, _p, now) => {
            ctx.currentTime = now;
            engine.setEnabled(false);
            ctx.currentTime = now + 0.05;
            engine.getTelemetry();
          },
        },
        {
          name: 'mid-lift dispose()',
          expectFade: false,
          trigger: (engine) => {
            engine.dispose();
          },
        },
      ];

      for (const tc of teardownCases) {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.45, spatialPanEnabled: true });

        ctx.currentTime = 0;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ phase: 'combat', tide: 6, turretOverheated: true }),
          0,
        );

        const before = ctx.oscillators.length;
        ctx.currentTime = 0.01;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ phase: 'combat', tide: 6, turretOverheated: false }),
          0.01,
        );

        const lift = ctx.oscillators.slice(before).find(isOverheatRecoveryLiftOsc)!;
        expect(lift, `${tc.name}: lift spawned`).toBeDefined();
        const filter = getVoiceFilter(lift)!;
        const gain = getVoiceGain(lift)!;
        const panner = getVoicePanner(lift)!;

        // Interrupt mid-lift (t = 0.08 while lift spans 0.03 .. 0.27)
        tc.trigger(engine, ctx, masterGain, whiteBuf, pinkBuf, 0.08);

        expect(lift.stopCount, `${tc.name}: stop called for early teardown`).toBeGreaterThanOrEqual(2);
        if (tc.expectFade) {
          expect(lift.stoppedAt, `${tc.name}: early faded stop time`).not.toBeNull();
          expect(lift.stoppedAt!, `${tc.name}: stopped via fadeOutVoice before natural end`).toBeLessThanOrEqual(
            0.08 + 0.01,
          );
          expect(
            gain.gain.ops.some(
              (op) => op.op === 'cancelScheduledValues' && Math.abs(op.time - 0.08) < 1e-6,
            ),
            `${tc.name}: cancelScheduledValues at fade start 0.08`,
          ).toBe(true);
        }
        expect(lift.disconnectCount, `${tc.name}: osc disconnected`).toBeGreaterThanOrEqual(1);
        expect(filter.disconnectCount, `${tc.name}: filter disconnected`).toBeGreaterThanOrEqual(1);
        expect(gain.disconnectCount, `${tc.name}: gain disconnected`).toBeGreaterThanOrEqual(1);
        expect(panner.disconnectCount, `${tc.name}: panner disconnected`).toBeGreaterThanOrEqual(1);
        expect(ctx.violations, tc.name).toEqual([]);
        engine.dispose();
      }

      // Natural onended completion releases 100% of lift nodes & returns activeMusicVoices to 0
      {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.45, spatialPanEnabled: true });
        expect(engine.attachGraphIfNeeded(ctx, masterGain, whiteBuf, pinkBuf, 0)).toBe(true);
        const internal = engine as unknown as InternalLiftAccess;

        internal.triggerOverheatRecoveryLift('boss', 'tidebringer-ashencrown', 20, 0.1);
        expect(engine.getTelemetry().activeMusicVoices).toBe(1);
        const lift = ctx.oscillators[0]!;
        lift.triggerEnded();

        expect(engine.getTelemetry().activeMusicVoices).toBe(0);
        expect(lift.disconnectCount).toBeGreaterThanOrEqual(1);
        expect(getVoiceFilter(lift)!.disconnectCount).toBeGreaterThanOrEqual(1);
        expect(getVoiceGain(lift)!.disconnectCount).toBeGreaterThanOrEqual(1);
        expect(getVoicePanner(lift)!.disconnectCount).toBeGreaterThanOrEqual(1);
        expect(ctx.violations).toEqual([]);
        engine.dispose();
      }
    });

    it('enforces all hard static hygiene invariants and M5.16 module-scope constants on src/audio/musicEngine.ts', () => {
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

      // Module-scope M5.16 constants present (zero hot-path allocations)
      expect(source.includes('OVERHEAT_RECOVERY_MIN_HZ = 330')).toBe(true);
      expect(source.includes('OVERHEAT_RECOVERY_FIFTH_SEMITONES = 7')).toBe(true);
      expect(source.includes('OVERHEAT_RECOVERY_DUR_SEC = 0.24')).toBe(true);
      expect(source.includes('OVERHEAT_RECOVERY_ATTACK_SEC = 0.015')).toBe(true);
      expect(source.includes('OVERHEAT_RECOVERY_SUSTAIN_SEC = 0.03')).toBe(true);
      expect(source.includes('OVERHEAT_RECOVERY_MAX_GAIN = 0.036')).toBe(true);
      expect(source.includes('OVERHEAT_RECOVERY_FILTER_START_MULT = 1.15')).toBe(true);
      expect(source.includes('OVERHEAT_RECOVERY_FILTER_END_MULT = 2.4')).toBe(true);
      expect(source.includes('OVERHEAT_RECOVERY_FILTER_Q = 1.8')).toBe(true);
      expect(source.includes('OVERHEAT_RECOVERY_PAN = 0.2')).toBe(true);
      expect(source.includes('OVERHEAT_RECOVERY_COOLDOWN_SEC = 0.8')).toBe(true);
    });
  });
});
