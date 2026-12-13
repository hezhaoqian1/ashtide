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
    const cb = this.onended;
    if (cb) {
      (cb as unknown as () => void)();
    }
  }
}

class MockCadenceAudioContext implements AudioContextLike {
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

interface BossCadenceSpec {
  readonly id: TidebringerId;
  readonly endlessAlias: string;
  readonly zhAlias: string;
  readonly tide: number;
  readonly endlessTide: number;
  readonly rootHz: number;
  readonly hit1Hz: number;
  readonly hit2Hz: number;
}

const REANCHOR_LEAD_SEC = 0.02;
const CADENCE_MIN_HZ = 220;
const CADENCE_STEP_SEC = 0.11;
const CADENCE_MAX_GAIN = 0.055;
const CADENCE_HIT1_DUR = 0.22;
const CADENCE_HIT1_ATTACK = 0.012;
const CADENCE_HIT1_SUSTAIN = 0.04;
const CADENCE_HIT1_GAIN = 0.048;
const CADENCE_HIT1_PAN = -0.22;
const CADENCE_HIT2_DUR = 0.36;
const CADENCE_HIT2_ATTACK = 0.014;
const CADENCE_HIT2_SUSTAIN = 0.06;
const CADENCE_HIT2_GAIN = 0.052;
const CADENCE_HIT2_PAN = 0.24;
const CADENCE_HIT2_FILTER_START_MULT = 1.5;
const CADENCE_HIT2_FILTER_END_MULT = 1.05;
const CADENCE_HIT2_FILTER_Q = 1.6;

function expectedSemitoneHz(rootHz: number, semi: number): number {
  return rootHz * Math.fround(Math.pow(2, semi / 12));
}

function buildBossCadenceSpec(
  id: TidebringerId,
  endlessAlias: string,
  zhAlias: string,
  tide: number,
  endlessTide: number,
  rootHz: number,
): BossCadenceSpec {
  let hit1Hz = rootHz;
  while (hit1Hz < CADENCE_MIN_HZ) {
    hit1Hz *= 2;
  }
  const hit2Hz = expectedSemitoneHz(hit1Hz, 7);
  return {
    id,
    endlessAlias,
    zhAlias,
    tide,
    endlessTide,
    rootHz,
    hit1Hz,
    hit2Hz,
  };
}

const ALL_BOSS_CADENCE_SPECS: readonly BossCadenceSpec[] = [
  buildBossCadenceSpec('tidebringer-ironspine', 'ash_warden_1', '铁脊执潮者', 5, 25, 55.0),
  buildBossCadenceSpec('tidebringer-veilcaster', 'ash_warden_2', '焦铁执潮者', 10, 30, 73.4),
  buildBossCadenceSpec('tidebringer-breachfang', 'ash_warden_3', '蚀壁执潮者', 15, 35, 46.25),
  buildBossCadenceSpec('tidebringer-ashencrown', 'ash_warden_4', '烬渊执潮者', 20, 40, 36.7),
];

function makeState(overrides: Partial<MusicStateInput> = {}): MusicStateInput {
  return {
    phase: 'combat',
    tide: 5,
    armoryOpen: false,
    showcaseOpen: false,
    bossWarningActive: false,
    bossWarningProgress: 0,
    activeBossId: null,
    activeBossForm: 1,
    activeBossHpRatio: 1,
    combatIntensity: 0.45,
    turretOverheated: false,
    climaxOutroAct: 'idle',
    tabHidden: false,
    ...overrides,
  };
}

function createHarness(sampleRate = 48000, supportPan = true) {
  const ctx = new MockCadenceAudioContext(sampleRate, 'running', supportPan);
  const masterGain = new MockGainNode('master', ctx.violations);
  const whiteBuf = new MockAudioBuffer(1, sampleRate, sampleRate);
  const pinkBuf = new MockAudioBuffer(1, sampleRate, sampleRate);
  return { ctx, masterGain, whiteBuf, pinkBuf };
}

function stepSimulation(
  engine: ProceduralMusicEngine,
  ctx: MockCadenceAudioContext,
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

function isBossDefeatCadenceHit1(osc: MockOscillatorNode): boolean {
  return (
    osc.type === 'triangle' &&
    getVoiceFilter(osc) === null &&
    Math.abs(getVoicePeakGain(osc) - CADENCE_HIT1_GAIN) < 1e-6 &&
    Math.abs(getVoiceDurationSec(osc) - CADENCE_HIT1_DUR) < 1e-5 &&
    Math.abs(getVoiceAttackSec(osc) - CADENCE_HIT1_ATTACK) < 1e-5 &&
    Math.abs(getVoiceSustainSec(osc) - CADENCE_HIT1_SUSTAIN) < 1e-5
  );
}

function isBossDefeatCadenceHit2(osc: MockOscillatorNode): boolean {
  const filter = getVoiceFilter(osc);
  return (
    osc.type === 'triangle' &&
    filter !== null &&
    filter.type === 'bandpass' &&
    Math.abs(filter.Q.value - CADENCE_HIT2_FILTER_Q) < 1e-5 &&
    Math.abs(getVoicePeakGain(osc) - CADENCE_HIT2_GAIN) < 1e-6 &&
    Math.abs(getVoiceDurationSec(osc) - CADENCE_HIT2_DUR) < 1e-5 &&
    Math.abs(getVoiceAttackSec(osc) - CADENCE_HIT2_ATTACK) < 1e-5 &&
    Math.abs(getVoiceSustainSec(osc) - CADENCE_HIT2_SUSTAIN) < 1e-5
  );
}

function isBossDefeatCadenceOsc(osc: MockOscillatorNode): boolean {
  return isBossDefeatCadenceHit1(osc) || isBossDefeatCadenceHit2(osc);
}

function assertAllVoiceEnvelopesValid(ctx: MockCadenceAudioContext): void {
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

function snapshotOscillators(ctx: MockCadenceAudioContext): OscSnapshot[] {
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
      filterEndHz: flt && getFilterEndHz(flt) !== null ? Number(getFilterEndHz(flt)!.toFixed(4)) : null,
      filterQ: flt?.Q.value ?? null,
      pan: getVoicePanner(osc)?.pan.value ?? null,
    };
  });
}

interface InternalCadenceSpawners {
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
  triggerBossDefeatResolutionCadence(defeatedBossId: TidebringerId, nowSec: number): void;
}

function assertCadencePairMatchesSpec(
  hit1: MockOscillatorNode,
  hit2: MockOscillatorNode,
  spec: BossCadenceSpec,
  defeatNowSec: number,
  spatialPanEnabled: boolean,
  label: string,
): void {
  // Hit 1: bright modal-root triangle (>= 220Hz, < 440Hz, stereo-eligible)
  expect(hit1.type, `${label} hit1 type`).toBe('triangle');
  expect(getVoiceFilter(hit1), `${label} hit1 unfiltered`).toBeNull();
  const actualHit1Hz = getOscStartHz(hit1);
  expect(actualHit1Hz, `${label} hit1 >= 220Hz`).toBeGreaterThanOrEqual(CADENCE_MIN_HZ - 1e-6);
  expect(actualHit1Hz, `${label} hit1 < 440Hz`).toBeLessThan(440);
  expect(actualHit1Hz, `${label} hit1 exact Hz`).toBeCloseTo(spec.hit1Hz, 3);
  expect(hit1.startedAt, `${label} hit1 t0`).toBeCloseTo(defeatNowSec + REANCHOR_LEAD_SEC, 6);
  expect(getVoiceDurationSec(hit1), `${label} hit1 dur`).toBeCloseTo(CADENCE_HIT1_DUR, 5);
  expect(getVoiceAttackSec(hit1), `${label} hit1 attack`).toBeCloseTo(CADENCE_HIT1_ATTACK, 5);
  expect(getVoiceSustainSec(hit1), `${label} hit1 sustain`).toBeCloseTo(CADENCE_HIT1_SUSTAIN, 5);
  expect(getVoicePeakGain(hit1), `${label} hit1 gain`).toBeCloseTo(CADENCE_HIT1_GAIN, 6);
  expect(getVoicePeakGain(hit1)).toBeLessThanOrEqual(CADENCE_MAX_GAIN + 1e-9);

  const hit1Panner = getVoicePanner(hit1);
  if (spatialPanEnabled) {
    expect(hit1Panner, `${label} hit1 panner`).not.toBeNull();
    expect(hit1Panner!.pan.value, `${label} hit1 pan`).toBeCloseTo(CADENCE_HIT1_PAN, 5);
    expect(Math.abs(hit1Panner!.pan.value)).toBeLessThanOrEqual(MAX_SPATIAL_PAN + 1e-9);
    expect(Math.abs(hit1Panner!.pan.value)).toBeGreaterThanOrEqual(SPATIAL_PAN_DEADZONE - 1e-9);
  } else {
    expect(hit1Panner, `${label} hit1 mono`).toBeNull();
  }

  // Hit 2: ascending perfect-5th (+7st) bandpass-filtered triangle resolution bloom
  expect(hit2.type, `${label} hit2 type`).toBe('triangle');
  const actualHit2Hz = getOscStartHz(hit2);
  expect(actualHit2Hz, `${label} hit2 exact +7st Hz`).toBeCloseTo(spec.hit2Hz, 3);
  expect(actualHit2Hz / actualHit1Hz, `${label} exact perfect 5th ratio`).toBeCloseTo(
    Math.pow(2, 7 / 12),
    4,
  );
  expect(hit2.startedAt, `${label} hit2 t1`).toBeCloseTo(
    defeatNowSec + REANCHOR_LEAD_SEC + CADENCE_STEP_SEC,
    6,
  );
  expect(hit2.startedAt! - hit1.startedAt!, `${label} spacing`).toBeCloseTo(CADENCE_STEP_SEC, 6);
  expect(getVoiceDurationSec(hit2), `${label} hit2 dur`).toBeCloseTo(CADENCE_HIT2_DUR, 5);
  expect(getVoiceAttackSec(hit2), `${label} hit2 attack`).toBeCloseTo(CADENCE_HIT2_ATTACK, 5);
  expect(getVoiceSustainSec(hit2), `${label} hit2 sustain`).toBeCloseTo(CADENCE_HIT2_SUSTAIN, 5);
  expect(getVoicePeakGain(hit2), `${label} hit2 gain`).toBeCloseTo(CADENCE_HIT2_GAIN, 6);
  expect(getVoicePeakGain(hit2)).toBeLessThanOrEqual(CADENCE_MAX_GAIN + 1e-9);

  const hit2Filter = getVoiceFilter(hit2);
  expect(hit2Filter, `${label} hit2 filter`).not.toBeNull();
  expect(hit2Filter!.type, `${label} hit2 bandpass`).toBe('bandpass');
  expect(hit2Filter!.Q.value, `${label} hit2 Q`).toBeCloseTo(CADENCE_HIT2_FILTER_Q, 5);
  expect(getFilterStartHz(hit2Filter!), `${label} hit2 filterStart`).toBeCloseTo(
    spec.hit2Hz * CADENCE_HIT2_FILTER_START_MULT,
    2,
  );
  expect(getFilterEndHz(hit2Filter!), `${label} hit2 filterEnd`).toBeCloseTo(
    spec.hit2Hz * CADENCE_HIT2_FILTER_END_MULT,
    2,
  );

  const hit2Panner = getVoicePanner(hit2);
  if (spatialPanEnabled) {
    expect(hit2Panner, `${label} hit2 panner`).not.toBeNull();
    expect(hit2Panner!.pan.value, `${label} hit2 pan`).toBeCloseTo(CADENCE_HIT2_PAN, 5);
    expect(Math.abs(hit2Panner!.pan.value)).toBeLessThanOrEqual(MAX_SPATIAL_PAN + 1e-9);
    expect(Math.abs(hit2Panner!.pan.value)).toBeGreaterThanOrEqual(SPATIAL_PAN_DEADZONE - 1e-9);
  } else {
    expect(hit2Panner, `${label} hit2 mono`).toBeNull();
  }
}

describe('M5.13: ProceduralMusicEngine Boss-Defeated Modal Resolution Cadence', () => {
  describe('1. Exact 2-hit ascending perfect-5th cadence on live boss -> combat and boss -> intermission across all 4 Tidebringers & Endless aliases', () => {
    it('emits exact 2-hit ascending perfect-5th cadence on live boss -> combat for Ironspine, Veilcaster, Breachfang, and Ashencrown without re-firing', () => {
      for (const spec of ALL_BOSS_CADENCE_SPECS) {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({
          musicVolume: 0.45,
          spatialPanEnabled: true,
          seed: 0x5130,
        });

        // Warm up live boss fight cleanly (0 cadence hits)
        let t = stepSimulation(
          engine,
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({
            phase: 'combat',
            tide: spec.tide,
            activeBossId: spec.id,
            activeBossForm: 2,
            activeBossHpRatio: 0.15,
          }),
          0,
          0.36,
          0.04,
        );
        expect(engine.getTelemetry().mode).toBe('boss');
        expect(ctx.oscillators.filter(isBossDefeatCadenceOsc).length, `${spec.id} warmup 0`).toBe(0);

        // Boss defeated with remaining escorts still active -> boss -> combat
        const defeatNow = t;
        const beforeDefeat = ctx.oscillators.length;
        ctx.currentTime = defeatNow;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({
            phase: 'combat',
            tide: spec.tide,
            activeBossId: null,
            activeBossForm: 1,
            combatIntensity: 0.55,
          }),
          defeatNow,
        );
        expect(engine.getTelemetry().mode).toBe('combat');

        const newOscs = ctx.oscillators.slice(beforeDefeat);
        const hit1s = newOscs.filter(isBossDefeatCadenceHit1);
        const hit2s = newOscs.filter(isBossDefeatCadenceHit2);
        expect(hit1s.length, `${spec.id} boss->combat hit1 count`).toBe(1);
        expect(hit2s.length, `${spec.id} boss->combat hit2 count`).toBe(1);
        assertCadencePairMatchesSpec(
          hit1s[0]!,
          hit2s[0]!,
          spec,
          defeatNow,
          true,
          `${spec.id} boss->combat`,
        );

        // Continuing combat + later clearing escorts into intermission MUST NOT re-fire cadence
        t = stepSimulation(
          engine,
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ phase: 'combat', tide: spec.tide, activeBossId: null, combatIntensity: 0.4 }),
          defeatNow + 0.04,
          0.36,
          0.04,
        );
        stepSimulation(
          engine,
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ phase: 'intermission', tide: spec.tide, activeBossId: null }),
          t,
          0.36,
          0.04,
        );

        expect(ctx.oscillators.filter(isBossDefeatCadenceOsc).length, `${spec.id} single fire`).toBe(2);
        expect(ctx.createBufferCalls).toBe(0);
        expect(ctx.violations, spec.id).toEqual([]);
        assertAllVoiceEnvelopesValid(ctx);
        engine.dispose();
      }
    });

    it('emits exact 2-hit ascending perfect-5th cadence on live boss -> intermission (both intermission and upgrade phases) across all 4 Tidebringers', () => {
      for (const targetPhase of ['intermission', 'upgrade'] as const) {
        for (const spec of ALL_BOSS_CADENCE_SPECS) {
          const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
          const engine = new ProceduralMusicEngine({
            musicVolume: 0.45,
            spatialPanEnabled: true,
            seed: 0x5131,
          });

          const t = stepSimulation(
            engine,
            ctx,
            masterGain,
            whiteBuf,
            pinkBuf,
            makeState({
              phase: 'combat',
              tide: spec.tide,
              activeBossId: spec.id,
              activeBossForm: 3,
              activeBossHpRatio: 0.05,
            }),
            0,
            0.36,
            0.04,
          );

          // Transition straight to intermission/upgrade (even if activeBossId lingers for a frame)
          const defeatNow = t;
          const before = ctx.oscillators.length;
          ctx.currentTime = defeatNow;
          engine.update(
            ctx,
            masterGain,
            whiteBuf,
            pinkBuf,
            makeState({
              phase: targetPhase,
              tide: spec.tide,
              activeBossId: targetPhase === 'upgrade' ? spec.id : null,
            }),
            defeatNow,
          );
          expect(engine.getTelemetry().mode).toBe('intermission');

          const newOscs = ctx.oscillators.slice(before);
          const hit1s = newOscs.filter(isBossDefeatCadenceHit1);
          const hit2s = newOscs.filter(isBossDefeatCadenceHit2);
          expect(hit1s.length, `${spec.id} boss->${targetPhase} hit1`).toBe(1);
          expect(hit2s.length, `${spec.id} boss->${targetPhase} hit2`).toBe(1);
          assertCadencePairMatchesSpec(
            hit1s[0]!,
            hit2s[0]!,
            spec,
            defeatNow,
            true,
            `${spec.id} boss->${targetPhase}`,
          );

          // Steady intermission/upgrade MUST NOT re-fire cadence
          stepSimulation(
            engine,
            ctx,
            masterGain,
            whiteBuf,
            pinkBuf,
            makeState({ phase: targetPhase, tide: spec.tide, activeBossId: null }),
            defeatNow + 0.04,
            0.4,
            0.04,
          );
          expect(
            ctx.oscillators.filter(isBossDefeatCadenceOsc).length,
            `${spec.id} boss->${targetPhase} single fire`,
          ).toBe(2);
          expect(ctx.violations, `${spec.id} ${targetPhase}`).toEqual([]);
          assertAllVoiceEnvelopesValid(ctx);
          engine.dispose();
        }
      }
    });

    it('locks cadence pitch accurately to Endless ash_warden_1..4 and Chinese aliases across boss -> combat and boss -> intermission', () => {
      for (const spec of ALL_BOSS_CADENCE_SPECS) {
        for (const alias of [spec.endlessAlias, spec.zhAlias]) {
          for (const targetMode of ['combat', 'intermission'] as const) {
            const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
            const engine = new ProceduralMusicEngine({
              musicVolume: 0.45,
              spatialPanEnabled: true,
              seed: 0x5132,
            });

            const t = stepSimulation(
              engine,
              ctx,
              masterGain,
              whiteBuf,
              pinkBuf,
              makeState({
                phase: 'combat',
                tide: spec.endlessTide,
                activeBossId: alias,
                activeBossForm: 2,
              }),
              0,
              0.28,
              0.04,
            );
            expect(engine.getTelemetry().bossId).toBe(spec.id);

            const before = ctx.oscillators.length;
            ctx.currentTime = t;
            engine.update(
              ctx,
              masterGain,
              whiteBuf,
              pinkBuf,
              makeState({
                phase: targetMode === 'intermission' ? 'intermission' : 'combat',
                tide: spec.endlessTide,
                activeBossId: null,
              }),
              t,
            );

            const newOscs = ctx.oscillators.slice(before);
            const hit1s = newOscs.filter(isBossDefeatCadenceHit1);
            const hit2s = newOscs.filter(isBossDefeatCadenceHit2);
            expect(hit1s.length, `${alias} -> ${targetMode} hit1`).toBe(1);
            expect(hit2s.length, `${alias} -> ${targetMode} hit2`).toBe(1);
            assertCadencePairMatchesSpec(
              hit1s[0]!,
              hit2s[0]!,
              spec,
              t,
              true,
              `${alias} -> ${targetMode}`,
            );
            expect(ctx.violations, `${alias} -> ${targetMode}`).toEqual([]);
            engine.dispose();
          }
        }
      }
    });
  });

  describe('2. Zero spurious cadence on ALL excluded transitions, cold starts, and wake paths', () => {
    it('emits 0 cadence voices on boss -> armory/defeat/climax_outro/victory/boss_warning/boss and non-boss -> combat/intermission', () => {
      const excludedFromBoss: ReadonlyArray<{
        readonly name: string;
        readonly nextState: MusicStateInput;
        readonly followUpState?: MusicStateInput;
      }> = [
        {
          name: 'boss -> armory (mid-boss pause)',
          nextState: makeState({
            phase: 'combat',
            tide: 15,
            armoryOpen: true,
            activeBossId: 'tidebringer-breachfang',
            activeBossForm: 2,
          }),
          followUpState: makeState({
            phase: 'combat',
            tide: 15,
            armoryOpen: false,
            activeBossId: 'tidebringer-breachfang',
            activeBossForm: 2,
          }),
        },
        {
          name: 'boss -> armory -> combat',
          nextState: makeState({
            phase: 'combat',
            tide: 15,
            armoryOpen: true,
            activeBossId: 'tidebringer-breachfang',
          }),
          followUpState: makeState({
            phase: 'combat',
            tide: 15,
            armoryOpen: false,
            activeBossId: null,
          }),
        },
        {
          name: 'boss -> defeat',
          nextState: makeState({ phase: 'defeat', tide: 15, activeBossId: null }),
        },
        {
          name: 'boss -> climax_outro detonation',
          nextState: makeState({
            phase: 'combat',
            tide: 20,
            activeBossId: null,
            climaxOutroAct: 'detonation',
          }),
        },
        {
          name: 'boss -> climax_outro tide_recede',
          nextState: makeState({
            phase: 'victory',
            tide: 20,
            activeBossId: null,
            climaxOutroAct: 'tide_recede',
          }),
        },
        {
          name: 'boss -> victory settlement',
          nextState: makeState({
            phase: 'victory',
            tide: 20,
            activeBossId: null,
            climaxOutroAct: 'settlement',
          }),
        },
        {
          name: 'boss -> boss_warning',
          nextState: makeState({
            phase: 'boss_intro',
            tide: 15,
            bossWarningActive: true,
            bossWarningProgress: 0.7,
            activeBossId: 'tidebringer-breachfang',
          }),
        },
        {
          name: 'boss -> boss form escalation (1 -> 2 -> 3)',
          nextState: makeState({
            phase: 'combat',
            tide: 15,
            activeBossId: 'tidebringer-breachfang',
            activeBossForm: 2,
          }),
          followUpState: makeState({
            phase: 'combat',
            tide: 15,
            activeBossId: 'tidebringer-breachfang',
            activeBossForm: 3,
          }),
        },
        {
          name: 'boss -> boss form downgrade (2 -> 1)',
          nextState: makeState({
            phase: 'combat',
            tide: 15,
            activeBossId: 'tidebringer-breachfang',
            activeBossForm: 1,
          }),
        },
        {
          name: 'boss -> boss ID switch (breachfang -> ashencrown)',
          nextState: makeState({
            phase: 'combat',
            tide: 20,
            activeBossId: 'tidebringer-ashencrown',
            activeBossForm: 1,
          }),
        },
      ];

      for (const tc of excludedFromBoss) {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.45 });

        let t = stepSimulation(
          engine,
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({
            phase: 'combat',
            tide: 15,
            activeBossId: 'tidebringer-breachfang',
            activeBossForm: 2,
          }),
          0,
          0.28,
          0.04,
        );
        t = stepSimulation(engine, ctx, masterGain, whiteBuf, pinkBuf, tc.nextState, t, 0.28, 0.04);
        if (tc.followUpState) {
          stepSimulation(engine, ctx, masterGain, whiteBuf, pinkBuf, tc.followUpState, t, 0.28, 0.04);
        }

        expect(ctx.oscillators.filter(isBossDefeatCadenceOsc).length, tc.name).toBe(0);
        expect(ctx.violations, tc.name).toEqual([]);
        engine.dispose();
      }

      // Non-boss -> combat / intermission transitions MUST emit 0 cadence hits
      const nonBossTransitions: ReadonlyArray<{
        readonly name: string;
        readonly from: MusicStateInput;
        readonly to: MusicStateInput;
      }> = [
        {
          name: 'combat -> intermission',
          from: makeState({ phase: 'combat', tide: 6, combatIntensity: 0.8 }),
          to: makeState({ phase: 'intermission', tide: 6 }),
        },
        {
          name: 'combat -> upgrade',
          from: makeState({ phase: 'combat', tide: 6, combatIntensity: 0.8 }),
          to: makeState({ phase: 'upgrade', tide: 6 }),
        },
        {
          name: 'intermission -> combat',
          from: makeState({ phase: 'intermission', tide: 6 }),
          to: makeState({ phase: 'combat', tide: 7, combatIntensity: 0.5 }),
        },
        {
          name: 'armory -> intermission',
          from: makeState({ phase: 'combat', tide: 5, armoryOpen: true }),
          to: makeState({ phase: 'intermission', tide: 5 }),
        },
        {
          name: 'boss_warning -> combat (without entering boss)',
          from: makeState({
            phase: 'boss_intro',
            tide: 5,
            bossWarningActive: true,
            bossWarningProgress: 0.9,
            activeBossId: 'tidebringer-ironspine',
          }),
          to: makeState({ phase: 'combat', tide: 5, activeBossId: null }),
        },
        {
          name: 'boss_warning -> intermission',
          from: makeState({
            phase: 'boss_intro',
            tide: 10,
            bossWarningActive: true,
            bossWarningProgress: 0.9,
            activeBossId: 'tidebringer-veilcaster',
          }),
          to: makeState({ phase: 'intermission', tide: 10, activeBossId: null }),
        },
      ];

      for (const tc of nonBossTransitions) {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.45 });
        const t = stepSimulation(engine, ctx, masterGain, whiteBuf, pinkBuf, tc.from, 0, 0.24, 0.04);
        stepSimulation(engine, ctx, masterGain, whiteBuf, pinkBuf, tc.to, t, 0.28, 0.04);
        expect(ctx.oscillators.filter(isBossDefeatCadenceOsc).length, tc.name).toBe(0);
        expect(ctx.violations, tc.name).toEqual([]);
        engine.dispose();
      }
    });

    it('emits 0 cadence voices on cold start and on wake from tabHidden, suspend, setEnabled(false), setVolume(0), reset, or host ctx suspended', () => {
      // Cold starts directly in combat, intermission, upgrade
      for (const coldPhase of ['combat', 'intermission', 'upgrade'] as const) {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.45 });
        stepSimulation(
          engine,
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ phase: coldPhase, tide: 5 }),
          0,
          0.32,
          0.04,
        );
        expect(ctx.oscillators.filter(isBossDefeatCadenceOsc).length, `cold ${coldPhase}`).toBe(0);
        expect(ctx.violations, `cold ${coldPhase}`).toEqual([]);
        engine.dispose();
      }

      const wakeScenarios: ReadonlyArray<{
        readonly name: string;
        readonly interrupt: (
          engine: ProceduralMusicEngine,
          ctx: MockCadenceAudioContext,
          masterGain: AudioNodeLike,
          whiteBuf: AudioBufferLike,
          pinkBuf: AudioBufferLike,
          t: number,
        ) => void;
        readonly resume: (engine: ProceduralMusicEngine, ctx: MockCadenceAudioContext) => void;
      }> = [
        {
          name: 'tabHidden wake',
          interrupt: (engine, ctx, masterGain, whiteBuf, pinkBuf, t) => {
            ctx.currentTime = t;
            engine.update(
              ctx,
              masterGain,
              whiteBuf,
              pinkBuf,
              makeState({
                phase: 'combat',
                tide: 10,
                activeBossId: 'tidebringer-veilcaster',
                tabHidden: true,
              }),
              t,
            );
          },
          resume: () => {},
        },
        {
          name: 'engine.suspend() wake',
          interrupt: (engine, ctx, _m, _w, _p, t) => {
            ctx.currentTime = t;
            engine.suspend(t);
          },
          resume: () => {},
        },
        {
          name: 'setEnabled(false) wake',
          interrupt: (engine, ctx, _m, _w, _p, t) => {
            ctx.currentTime = t;
            engine.setEnabled(false);
          },
          resume: (engine) => {
            engine.setEnabled(true);
          },
        },
        {
          name: 'setVolume(0) wake',
          interrupt: (engine, ctx, _m, _w, _p, t) => {
            ctx.currentTime = t;
            engine.setVolume(0);
          },
          resume: (engine) => {
            engine.setVolume(0.45);
          },
        },
        {
          name: 'reset(false) wake',
          interrupt: (engine, ctx, _m, _w, _p, t) => {
            ctx.currentTime = t;
            engine.reset(false);
          },
          resume: () => {},
        },
        {
          name: 'reset(true) wake',
          interrupt: (engine, ctx, _m, _w, _p, t) => {
            ctx.currentTime = t;
            engine.reset(true);
          },
          resume: () => {},
        },
        {
          name: 'host ctx.state=suspended wake',
          interrupt: (engine, ctx, masterGain, whiteBuf, pinkBuf, t) => {
            ctx.state = 'suspended';
            ctx.currentTime = t;
            engine.update(
              ctx,
              masterGain,
              whiteBuf,
              pinkBuf,
              makeState({
                phase: 'combat',
                tide: 10,
                activeBossId: 'tidebringer-veilcaster',
              }),
              t,
            );
          },
          resume: (_engine, ctx) => {
            ctx.state = 'running';
          },
        },
      ];

      for (const sc of wakeScenarios) {
        for (const wakeMode of ['combat', 'intermission'] as const) {
          const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
          const engine = new ProceduralMusicEngine({ musicVolume: 0.45 });

          // Live boss fight first
          const t1 = stepSimulation(
            engine,
            ctx,
            masterGain,
            whiteBuf,
            pinkBuf,
            makeState({
              phase: 'combat',
              tide: 10,
              activeBossId: 'tidebringer-veilcaster',
              activeBossForm: 2,
            }),
            0,
            0.24,
            0.04,
          );

          // Interrupt / silence engine
          sc.interrupt(engine, ctx, masterGain, whiteBuf, pinkBuf, t1);
          expect(ctx.oscillators.filter(isBossDefeatCadenceOsc).length, `${sc.name}: 0 on interrupt`).toBe(
            0,
          );

          // Wake directly into combat or intermission -> MUST NOT play boss-defeat cadence
          sc.resume(engine, ctx);
          const t2 = stepSimulation(
            engine,
            ctx,
            masterGain,
            whiteBuf,
            pinkBuf,
            makeState({
              phase: wakeMode === 'intermission' ? 'intermission' : 'combat',
              tide: 10,
              activeBossId: null,
            }),
            t1 + 0.1,
            0.24,
            0.04,
          );
          expect(
            ctx.oscillators.filter(isBossDefeatCadenceOsc).length,
            `${sc.name} -> ${wakeMode}: 0 cadence on wake`,
          ).toBe(0);

          // Positive control: a subsequent live boss fight -> defeat DOES fire exact 2-hit cadence
          const t3 = stepSimulation(
            engine,
            ctx,
            masterGain,
            whiteBuf,
            pinkBuf,
            makeState({
              phase: 'combat',
              tide: 10,
              activeBossId: 'tidebringer-veilcaster',
              activeBossForm: 1,
            }),
            t2,
            0.2,
            0.04,
          );
          const beforeControl = ctx.oscillators.length;
          ctx.currentTime = t3;
          engine.update(
            ctx,
            masterGain,
            whiteBuf,
            pinkBuf,
            makeState({
              phase: wakeMode === 'intermission' ? 'intermission' : 'combat',
              tide: 10,
              activeBossId: null,
            }),
            t3,
          );
          expect(
            ctx.oscillators.slice(beforeControl).filter(isBossDefeatCadenceOsc).length,
            `${sc.name} -> ${wakeMode}: post-wake live defeat fires 2 hits`,
          ).toBe(2);
          expect(ctx.violations, `${sc.name} -> ${wakeMode}`).toEqual([]);
          engine.dispose();
        }
      }
    });
  });

  describe('3. Strict zero-preemption headroom guard (MAX_MUSIC_VOICES = 8) & dense follow-up', () => {
    it('emits 0 cadence hits and 0 voice steals at 8/8 capacity for both P1 and P4 voices (direct & live update)', () => {
      for (const existingPriority of [1, 4] as const) {
        // Direct call at 8/8 full
        const hDir = createHarness();
        const eDir = new ProceduralMusicEngine({ musicVolume: 0.45, spatialPanEnabled: true });
        expect(
          eDir.attachGraphIfNeeded(hDir.ctx, hDir.masterGain, hDir.whiteBuf, hDir.pinkBuf, 0),
        ).toBe(true);
        const spawnerDir = eDir as unknown as InternalCadenceSpawners;
        const protectedDir: MockOscillatorNode[] = [];
        for (let i = 0; i < MAX_MUSIC_VOICES; i += 1) {
          const idx = hDir.ctx.oscillators.length;
          spawnerDir.spawnToneVoice('triangle', 220, undefined, 0, 5.0, 0.01, 2.0, 0.05, existingPriority);
          protectedDir.push(hDir.ctx.oscillators[idx]!);
        }
        expect(eDir.getTelemetry().activeMusicVoices).toBe(MAX_MUSIC_VOICES);

        spawnerDir.triggerBossDefeatResolutionCadence('tidebringer-breachfang', 0.1);

        expect(hDir.ctx.oscillators.length, `direct 8/8 P${existingPriority}: 0 new oscs`).toBe(
          MAX_MUSIC_VOICES,
        );
        expect(eDir.getTelemetry().activeMusicVoices).toBe(MAX_MUSIC_VOICES);
        for (const osc of protectedDir) {
          expect(osc.disconnectCount, `direct 8/8 P${existingPriority}: 0 disconnects`).toBe(0);
          expect(osc.stopCount, `direct 8/8 P${existingPriority}: original stop only`).toBe(1);
        }
        expect(hDir.ctx.violations).toEqual([]);
        eDir.dispose();

        // Live update() boss -> combat AND boss -> intermission at 8/8 full (between lookahead steps)
        for (const targetPhase of ['combat', 'intermission'] as const) {
          const hLive = createHarness();
          const eLive = new ProceduralMusicEngine({ musicVolume: 0.45, spatialPanEnabled: true });
          hLive.ctx.currentTime = 0;
          eLive.update(
            hLive.ctx,
            hLive.masterGain,
            hLive.whiteBuf,
            hLive.pinkBuf,
            makeState({
              phase: 'combat',
              tide: 15,
              activeBossId: 'tidebringer-breachfang',
              activeBossForm: 1,
            }),
            0,
          );
          const spawnerLive = eLive as unknown as InternalCadenceSpawners;
          const liveProtected: MockOscillatorNode[] = [];
          while (eLive.getTelemetry().activeMusicVoices < MAX_MUSIC_VOICES) {
            const idx = hLive.ctx.oscillators.length;
            spawnerLive.spawnToneVoice(
              'sine',
              110,
              undefined,
              0.005,
              5.0,
              0.01,
              2.0,
              0.05,
              existingPriority,
            );
            liveProtected.push(hLive.ctx.oscillators[idx]!);
          }
          expect(eLive.getTelemetry().activeMusicVoices).toBe(MAX_MUSIC_VOICES);

          const before = hLive.ctx.oscillators.length;
          hLive.ctx.currentTime = 0.01;
          eLive.update(
            hLive.ctx,
            hLive.masterGain,
            hLive.whiteBuf,
            hLive.pinkBuf,
            makeState({ phase: targetPhase, tide: 15, activeBossId: null }),
            0.01,
          );
          expect(
            hLive.ctx.oscillators.slice(before).filter(isBossDefeatCadenceOsc).length,
            `live 8/8 P${existingPriority} -> ${targetPhase}: 0 cadence hits`,
          ).toBe(0);
          expect(eLive.getTelemetry().activeMusicVoices).toBe(MAX_MUSIC_VOICES);
          for (const osc of liveProtected) {
            expect(osc.disconnectCount, `live 8/8 P${existingPriority} -> ${targetPhase}: 0 theft`).toBe(
              0,
            );
          }
          expect(hLive.ctx.violations).toEqual([]);
          eLive.dispose();
        }
      }
    });

    it('emits Hit 1 ONLY (1 voice, 0 Hit 2, 0 steals) at 7/8 capacity for both P1 and P4 voices (direct & live update)', () => {
      for (const existingPriority of [1, 4] as const) {
        // Direct call at 7/8 full
        const hDir = createHarness();
        const eDir = new ProceduralMusicEngine({ musicVolume: 0.45, spatialPanEnabled: true });
        expect(
          eDir.attachGraphIfNeeded(hDir.ctx, hDir.masterGain, hDir.whiteBuf, hDir.pinkBuf, 0),
        ).toBe(true);
        const spawnerDir = eDir as unknown as InternalCadenceSpawners;
        const protectedDir: MockOscillatorNode[] = [];
        for (let i = 0; i < MAX_MUSIC_VOICES - 1; i += 1) {
          const idx = hDir.ctx.oscillators.length;
          spawnerDir.spawnToneVoice('triangle', 220, undefined, 0, 5.0, 0.01, 2.0, 0.05, existingPriority);
          protectedDir.push(hDir.ctx.oscillators[idx]!);
        }
        expect(eDir.getTelemetry().activeMusicVoices).toBe(MAX_MUSIC_VOICES - 1);

        spawnerDir.triggerBossDefeatResolutionCadence('tidebringer-ironspine', 0.1);
        const dirSpawned = hDir.ctx.oscillators.slice(MAX_MUSIC_VOICES - 1);
        expect(dirSpawned.length, `direct 7/8 P${existingPriority}: exactly 1 voice`).toBe(1);
        expect(isBossDefeatCadenceHit1(dirSpawned[0]!), `direct 7/8 P${existingPriority}: Hit 1 ONLY`).toBe(
          true,
        );
        expect(dirSpawned.filter(isBossDefeatCadenceHit2).length).toBe(0);
        expect(eDir.getTelemetry().activeMusicVoices).toBe(MAX_MUSIC_VOICES);
        for (const osc of protectedDir) {
          expect(osc.disconnectCount, `direct 7/8 P${existingPriority}: 0 steals`).toBe(0);
          expect(osc.stopCount).toBe(1);
        }
        expect(hDir.ctx.violations).toEqual([]);
        eDir.dispose();

        // Live update() boss -> combat at 7/8 full (between steps)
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
            activeBossForm: 1,
          }),
          0,
        );

        const spawner = engine as unknown as InternalCadenceSpawners;
        const existingOscs: MockOscillatorNode[] = [...ctx.oscillators];
        while (engine.getTelemetry().activeMusicVoices < MAX_MUSIC_VOICES - 1) {
          const idx = ctx.oscillators.length;
          spawner.spawnToneVoice('triangle', 220, undefined, 0.005, 5.0, 0.01, 2.0, 0.05, existingPriority);
          existingOscs.push(ctx.oscillators[idx]!);
        }
        expect(engine.getTelemetry().activeMusicVoices).toBe(MAX_MUSIC_VOICES - 1);

        const before = ctx.oscillators.length;
        ctx.currentTime = 0.01;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ phase: 'combat', tide: 15, activeBossId: null }),
          0.01,
        );

        const spawned = ctx.oscillators.slice(before);
        expect(spawned.length, `live 7/8 P${existingPriority}: exactly 1 voice`).toBe(1);
        expect(isBossDefeatCadenceHit1(spawned[0]!), `live 7/8 P${existingPriority}: Hit 1 ONLY`).toBe(
          true,
        );
        expect(spawned.filter(isBossDefeatCadenceHit2).length).toBe(0);
        expect(engine.getTelemetry().activeMusicVoices).toBe(MAX_MUSIC_VOICES);
        for (const osc of existingOscs) {
          expect(osc.disconnectCount, `live 7/8 P${existingPriority}: zero theft`).toBe(0);
        }
        expect(ctx.violations).toEqual([]);
        engine.dispose();
      }
    });

    it('delivers BOTH cadence hits before lookahead steps even on dense Form 3 downbeat boss -> high-intensity combat/intermission under redline + bunkerCritical', () => {
      for (const followMode of ['combat', 'intermission'] as const) {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({
          musicVolume: 0.45,
          spatialPanEnabled: true,
          seed: 0x513c,
        });

        const bossF3State = makeState({
          phase: 'combat',
          tide: 15,
          activeBossId: 'tidebringer-breachfang',
          activeBossForm: 3,
          activeBossHpRatio: 0.1,
          turretInRedline: true,
          bunkerCritical: true,
        });

        // Advance right up to stepIndex === 0 so the next lookahead frame schedules a dense downbeat
        let t = 0;
        let sawStep0Ready = false;
        for (let i = 0; i < 80; i += 1) {
          ctx.currentTime = t;
          engine.update(ctx, masterGain, whiteBuf, pinkBuf, bossF3State, t);
          expect(engine.getTelemetry().activeMusicVoices).toBeLessThanOrEqual(MAX_MUSIC_VOICES);
          const internal = engine as unknown as { stepIndex: number; nextStepTime: number };
          if (i >= 10 && internal.stepIndex === 0) {
            t = Math.max(t + 0.01, internal.nextStepTime - 0.04);
            sawStep0Ready = true;
            break;
          }
          t += 0.04;
        }
        expect(sawStep0Ready).toBe(true);

        const cadenceOscsBefore = ctx.oscillators.filter(isBossDefeatCadenceOsc).length;
        ctx.currentTime = t;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({
            phase: followMode === 'intermission' ? 'intermission' : 'combat',
            tide: 15,
            activeBossId: null,
            combatIntensity: 1.0,
            turretInRedline: true,
            bunkerCritical: true,
          }),
          t,
        );
        const cadenceSpawned = ctx.oscillators.filter(isBossDefeatCadenceOsc).slice(cadenceOscsBefore);
        expect(
          cadenceSpawned.length,
          `dense downbeat -> ${followMode}: both hits spawned`,
        ).toBe(2);
        // [Audit P1] Both cadence hits MUST survive the same-frame lookahead sequencer loop un-preempted
        for (const osc of cadenceSpawned) {
          expect(osc.disconnectCount, `dense downbeat -> ${followMode}: cadence un-disconnected`).toBe(0);
          expect(osc.stopCount, `dense downbeat -> ${followMode}: single natural stop only`).toBe(1);
          const gain = getVoiceGain(osc);
          expect(gain, `dense downbeat -> ${followMode}: voice gain attached`).not.toBeNull();
          const cancels = gain!.gain.ops.filter((op) => op.op === 'cancelScheduledValues');
          expect(cancels.length, `dense downbeat -> ${followMode}: zero fadeOut cancel ops`).toBe(0);
        }
        expect(engine.getTelemetry().activeMusicVoices).toBeLessThanOrEqual(MAX_MUSIC_VOICES);

        // Continue running dense follow-up for 1.0s
        stepSimulation(
          engine,
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({
            phase: followMode === 'intermission' ? 'intermission' : 'combat',
            tide: 15,
            activeBossId: null,
            combatIntensity: 1.0,
            turretInRedline: true,
            bunkerCritical: true,
          }),
          t + 0.03,
          1.0,
          0.03,
        );
        expect(engine.getTelemetry().activeMusicVoices).toBeLessThanOrEqual(MAX_MUSIC_VOICES);
        expect(ctx.createBufferCalls).toBe(0);
        expect(ctx.violations, followMode).toEqual([]);
        assertAllVoiceEnvelopesValid(ctx);
        engine.dispose();
      }
    });

    it('[Audit P1] protects Hit 1 & Hit 2 from same-frame lookahead self-preemption when leaving P3/P4-heavy boss voices into high-intensity combat downbeat', () => {
      for (const bossForm of [1, 3] as const) {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({
          musicVolume: 0.45,
          spatialPanEnabled: true,
          seed: 0x513e + bossForm,
        });
        const spawner = engine as unknown as InternalCadenceSpawners;

        const ashenState = makeState({
          phase: 'combat',
          tide: 20,
          activeBossId: 'tidebringer-ashencrown',
          activeBossForm: bossForm,
          activeBossHpRatio: 0.15,
        });

        // Prime live boss playback and align right onto a combat downbeat (stepIndex === 0)
        // with 5 lingering P3/P4 boss voices (sub P4 + brass/kick P3, zero P1/P2 voices).
        let t = 0;
        ctx.currentTime = t;
        engine.update(ctx, masterGain, whiteBuf, pinkBuf, ashenState, t);
        t = 0.02;
        ctx.currentTime = t;
        engine.update(ctx, masterGain, whiteBuf, pinkBuf, ashenState, t);

        // Ensure exactly 5 active P3/P4 lingering boss voices and stepIndex === 0 due inside lookahead
        const internal = engine as unknown as {
          stepIndex: number;
          nextStepTime: number;
          activeVoices: Array<{ priority: number }>;
        };
        engine.reset(false);
        ctx.currentTime = 1.0;
        engine.update(ctx, masterGain, whiteBuf, pinkBuf, ashenState, 1.0);
        // Clear any P1/P2 voices and seed 5 P3/P4 boss voices (matching Ashencrown sub P4 + dual brass P3 + kick P3)
        // while keeping live boss mode active and stepIndex = 0 at t + 0.025 (inside 0.12s lookahead).
        while (engine.getTelemetry().activeMusicVoices < 5) {
          const prio: 3 | 4 = engine.getTelemetry().activeMusicVoices === 0 ? 4 : 3;
          spawner.spawnToneVoice('sawtooth', 110, undefined, 1.0, 1.2, 0.01, 0.4, 0.05, prio);
        }
        for (const v of internal.activeVoices) {
          if (v.priority < 3) {
            v.priority = 3;
          }
        }
        internal.stepIndex = 0;
        internal.nextStepTime = 1.055;
        expect(engine.getTelemetry().activeMusicVoices).toBeGreaterThanOrEqual(5);
        expect(engine.getTelemetry().activeMusicVoices).toBeLessThanOrEqual(6);

        const defeatNow = 1.04;
        const cadenceBefore = ctx.oscillators.filter(isBossDefeatCadenceOsc).length;
        ctx.currentTime = defeatNow;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({
            phase: 'combat',
            tide: 20,
            activeBossId: null,
            combatIntensity: 0.9,
            turretInRedline: bossForm === 3,
            bunkerCritical: bossForm === 3,
          }),
          defeatNow,
        );

        const spawned = ctx.oscillators.filter(isBossDefeatCadenceOsc).slice(cadenceBefore);
        expect(spawned.length, `ashencrown F${bossForm} -> combat: both cadence hits spawned`).toBe(2);
        const hit1 = spawned.find(isBossDefeatCadenceHit1);
        const hit2 = spawned.find(isBossDefeatCadenceHit2);
        expect(hit1, `ashencrown F${bossForm}: Hit 1 present`).toBeDefined();
        expect(hit2, `ashencrown F${bossForm}: Hit 2 present`).toBeDefined();

        for (const [label, osc] of [
          ['Hit 1', hit1!],
          ['Hit 2', hit2!],
        ] as const) {
          expect(osc.disconnectCount, `ashencrown F${bossForm} ${label}: must NOT be disconnected before playback`).toBe(0);
          expect(osc.stopCount, `ashencrown F${bossForm} ${label}: must NOT receive preemption stop()`).toBe(1);
          const gain = getVoiceGain(osc);
          expect(gain, `ashencrown F${bossForm} ${label}: gain attached`).not.toBeNull();
          const cancels = gain!.gain.ops.filter((op) => op.op === 'cancelScheduledValues');
          expect(cancels.length, `ashencrown F${bossForm} ${label}: must NOT be cancelled/silenced by same-frame combat steps`).toBe(0);
        }

        expect(engine.getTelemetry().activeMusicVoices).toBeLessThanOrEqual(MAX_MUSIC_VOICES);
        expect(ctx.violations).toEqual([]);
        assertAllVoiceEnvelopesValid(ctx);
        engine.dispose();
      }
    });
  });

  describe('4. Stereo pan width (-0.22 / +0.24), live recentering, mono collapse & fallback', () => {
    it('pans Hit 1 (-0.22) and Hit 2 (+0.24) and cleanly recenters both active & lookahead panners on live setSpatialPanEnabled(false)', () => {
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
          activeBossForm: 2,
        }),
        0,
      );

      // Defeat at t = 0.01 -> Hit 1 starts at 0.03 (pan -0.22), Hit 2 starts at 0.14 (pan +0.24)
      const before = ctx.oscillators.length;
      ctx.currentTime = 0.01;
      engine.update(
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeState({ phase: 'intermission', tide: 5, activeBossId: null }),
        0.01,
      );

      const newOscs = ctx.oscillators.slice(before);
      const hit1 = newOscs.find(isBossDefeatCadenceHit1)!;
      const hit2 = newOscs.find(isBossDefeatCadenceHit2)!;
      const hit1Panner = getVoicePanner(hit1)!;
      const hit2Panner = getVoicePanner(hit2)!;
      expect(hit1Panner).not.toBeNull();
      expect(hit2Panner).not.toBeNull();
      expect(hit1Panner.pan.value).toBeCloseTo(CADENCE_HIT1_PAN, 5);
      expect(hit2Panner.pan.value).toBeCloseTo(CADENCE_HIT2_PAN, 5);

      // Disable spatial pan at t = 0.06: Hit 1 is playing (0.03 <= 0.06) -> linearRamp to 0 over 15ms;
      // Hit 2 is future-scheduled (0.14 > 0.06) -> immediate setValueAtTime(0, 0.06)
      ctx.currentTime = 0.06;
      engine.setSpatialPanEnabled(false);

      const hit1LastOp = hit1Panner.pan.ops[hit1Panner.pan.ops.length - 1]!;
      expect(hit1LastOp.op).toBe('linearRampToValueAtTime');
      expect(hit1LastOp.value).toBe(0);
      expect(hit1LastOp.time).toBeCloseTo(0.075, 5);
      expect(hit1Panner.pan.value).toBe(0);

      const hit2LastOp = hit2Panner.pan.ops[hit2Panner.pan.ops.length - 1]!;
      expect(hit2LastOp.op).toBe('setValueAtTime');
      expect(hit2LastOp.value).toBe(0);
      expect(hit2Panner.pan.value).toBe(0);

      // Redundant setSpatialPanEnabled(false) MUST NOT re-cancel in-flight recenter ramp
      const hit1OpCount = hit1Panner.pan.ops.length;
      const hit2OpCount = hit2Panner.pan.ops.length;
      ctx.currentTime = 0.065;
      engine.setSpatialPanEnabled(false);
      expect(hit1Panner.pan.ops.length).toBe(hit1OpCount);
      expect(hit2Panner.pan.ops.length).toBe(hit2OpCount);

      // Subsequent boss defeat with spatialPanEnabled=false allocates 0 new panners
      const pannersBeforeMono = ctx.panners.length;
      const t2 = stepSimulation(
        engine,
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeState({ phase: 'combat', tide: 10, activeBossId: 'tidebringer-veilcaster' }),
        0.5,
        0.2,
        0.04,
      );
      ctx.currentTime = t2;
      engine.update(
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeState({ phase: 'combat', tide: 10, activeBossId: null }),
        t2,
      );
      expect(ctx.panners.length).toBe(pannersBeforeMono);
      expect(ctx.violations).toEqual([]);
      engine.dispose();
    });

    it('allocates 0 panners when spatialPanEnabled=false or createStereoPanner is unavailable across all 4 Tidebringers', () => {
      const monoConfigs: ReadonlyArray<{
        readonly label: string;
        readonly spatialPan: boolean;
        readonly supportPan: boolean;
      }> = [
        { label: 'spatialPanEnabled=false', spatialPan: false, supportPan: true },
        { label: 'no createStereoPanner', spatialPan: true, supportPan: false },
      ];

      for (const cfg of monoConfigs) {
        for (const spec of ALL_BOSS_CADENCE_SPECS) {
          for (const targetPhase of ['combat', 'intermission'] as const) {
            const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness(48000, cfg.supportPan);
            const engine = new ProceduralMusicEngine({
              musicVolume: 0.45,
              spatialPanEnabled: cfg.spatialPan,
              seed: 0x5134,
            });

            const t = stepSimulation(
              engine,
              ctx,
              masterGain,
              whiteBuf,
              pinkBuf,
              makeState({ phase: 'combat', tide: spec.tide, activeBossId: spec.id, activeBossForm: 1 }),
              0,
              0.24,
              0.04,
            );
            const before = ctx.oscillators.length;
            ctx.currentTime = t;
            engine.update(
              ctx,
              masterGain,
              whiteBuf,
              pinkBuf,
              makeState({ phase: targetPhase, tide: spec.tide, activeBossId: null }),
              t,
            );

            const newOscs = ctx.oscillators.slice(before);
            const hit1s = newOscs.filter(isBossDefeatCadenceHit1);
            const hit2s = newOscs.filter(isBossDefeatCadenceHit2);
            expect(hit1s.length, `${cfg.label} ${spec.id} ${targetPhase} hit1`).toBe(1);
            expect(hit2s.length, `${cfg.label} ${spec.id} ${targetPhase} hit2`).toBe(1);
            assertCadencePairMatchesSpec(
              hit1s[0]!,
              hit2s[0]!,
              spec,
              t,
              false,
              `${cfg.label} ${spec.id} ${targetPhase}`,
            );
            expect(ctx.panners.length, `${cfg.label} ${spec.id} ${targetPhase}: 0 panners`).toBe(0);
            expect(ctx.violations, `${cfg.label} ${spec.id} ${targetPhase}`).toEqual([]);
            engine.dispose();
          }
        }
      }
    });
  });

  describe('5. Determinism, low sampleRate Nyquist clamping, non-finite nowSec & unmasked defensive boundaries', () => {
    it('produces 100% bit-identical deterministic output across repeated seeded runs covering all 4 Tidebringers', () => {
      const runOnce = () => {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({
          musicVolume: 0.45,
          spatialPanEnabled: true,
          seed: 0x513d,
        });
        let t = 0;
        for (const spec of ALL_BOSS_CADENCE_SPECS) {
          // Boss -> combat
          t = stepSimulation(
            engine,
            ctx,
            masterGain,
            whiteBuf,
            pinkBuf,
            makeState({ phase: 'combat', tide: spec.tide, activeBossId: spec.id, activeBossForm: 2 }),
            t,
            0.24,
            0.04,
          );
          t = stepSimulation(
            engine,
            ctx,
            masterGain,
            whiteBuf,
            pinkBuf,
            makeState({ phase: 'combat', tide: spec.tide, activeBossId: null }),
            t,
            0.24,
            0.04,
          );
          // Boss -> intermission
          t = stepSimulation(
            engine,
            ctx,
            masterGain,
            whiteBuf,
            pinkBuf,
            makeState({ phase: 'combat', tide: spec.tide, activeBossId: spec.id, activeBossForm: 3 }),
            t,
            0.24,
            0.04,
          );
          t = stepSimulation(
            engine,
            ctx,
            masterGain,
            whiteBuf,
            pinkBuf,
            makeState({ phase: 'intermission', tide: spec.tide, activeBossId: null }),
            t,
            0.24,
            0.04,
          );
        }
        const snap = snapshotOscillators(ctx);
        const cadenceCount = ctx.oscillators.filter(isBossDefeatCadenceOsc).length;
        const violations = [...ctx.violations];
        engine.dispose();
        return { snap, cadenceCount, violations };
      };

      const runA = runOnce();
      const runB = runOnce();
      // 4 bosses x 2 transition types x 2 hits = 16 cadence voices
      expect(runA.cadenceCount).toBe(16);
      expect(runA.snap).toEqual(runB.snap);
      expect(runA.violations).toEqual([]);
    });

    it('strictly obeys Nyquist ceiling and ADR iron law across 8000Hz, 4000Hz, 2000Hz, and extreme 1000Hz sample rates', () => {
      for (const sampleRate of [8000, 4000, 2000, 1000]) {
        const maxNyquistSafe = sampleRate * 0.45;
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness(sampleRate);
        const engine = new ProceduralMusicEngine({ musicVolume: 0.45, seed: 0x513e });

        let t = 0;
        for (const spec of ALL_BOSS_CADENCE_SPECS) {
          t = stepSimulation(
            engine,
            ctx,
            masterGain,
            whiteBuf,
            pinkBuf,
            makeState({ phase: 'combat', tide: spec.tide, activeBossId: spec.id, activeBossForm: 2 }),
            t,
            0.28,
            0.04,
          );
          t = stepSimulation(
            engine,
            ctx,
            masterGain,
            whiteBuf,
            pinkBuf,
            makeState({ phase: 'intermission', tide: spec.tide, activeBossId: null }),
            t,
            0.28,
            0.04,
          );
        }

        expect(ctx.oscillators.filter(isBossDefeatCadenceOsc).length, `sr=${sampleRate}`).toBe(8);
        for (const osc of ctx.oscillators) {
          for (const op of osc.frequency.ops) {
            expect(Number.isFinite(op.value), `sr=${sampleRate} osc finite`).toBe(true);
            expect(op.value, `sr=${sampleRate} osc >= 20`).toBeGreaterThanOrEqual(20);
            expect(op.value, `sr=${sampleRate} osc <= ${maxNyquistSafe}`).toBeLessThanOrEqual(
              maxNyquistSafe + 1e-6,
            );
          }
        }
        for (const flt of ctx.filters) {
          for (const op of flt.frequency.ops) {
            if (op.op !== 'cancelScheduledValues') {
              expect(Number.isFinite(op.value), `sr=${sampleRate} flt finite`).toBe(true);
              expect(op.value, `sr=${sampleRate} flt >= 20`).toBeGreaterThanOrEqual(20);
              expect(op.value, `sr=${sampleRate} flt <= ${maxNyquistSafe}`).toBeLessThanOrEqual(
                maxNyquistSafe + 1e-6,
              );
            }
          }
        }
        expect(ctx.violations, `sr=${sampleRate}`).toEqual([]);
        assertAllVoiceEnvelopesValid(ctx);
        engine.dispose();
      }
    });

    it('enforces unmasked defensive direct boundary guards (suspended, disabled, volume=0, ctx non-running, bad bossId, non-finite nowSec, disposed) with positive control', () => {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.45, spatialPanEnabled: true });
      expect(engine.attachGraphIfNeeded(ctx, masterGain, whiteBuf, pinkBuf, 1.0)).toBe(true);
      const spawner = engine as unknown as InternalCadenceSpawners;

      // 1. Unmasked suspended guard
      ctx.currentTime = 1.0;
      engine.suspend(1.0);
      const nodesAfterSuspend = ctx.totalCreatedNodes();
      spawner.triggerBossDefeatResolutionCadence('tidebringer-breachfang', 1.1);
      expect(ctx.totalCreatedNodes(), 'suspended guard blocks allocations').toBe(nodesAfterSuspend);

      // Clear suspended flag while keeping graph attached so subsequent guards are unmasked
      engine.reset(false);
      expect(engine.isGraphInitialized()).toBe(true);

      // 2. Unmasked setEnabled(false) guard
      engine.setEnabled(false);
      const nodesWhileDisabled = ctx.totalCreatedNodes();
      spawner.triggerBossDefeatResolutionCadence('tidebringer-breachfang', 1.2);
      expect(ctx.totalCreatedNodes(), 'setEnabled(false) guard blocks allocations').toBe(
        nodesWhileDisabled,
      );
      engine.setEnabled(true);

      // 3. Unmasked setVolume(0) guard
      engine.setVolume(0);
      const nodesWhileMuted = ctx.totalCreatedNodes();
      spawner.triggerBossDefeatResolutionCadence('tidebringer-breachfang', 1.3);
      expect(ctx.totalCreatedNodes(), 'setVolume(0) guard blocks allocations').toBe(nodesWhileMuted);
      engine.setVolume(0.45);

      // 4. Unmasked non-running AudioContext guard
      ctx.state = 'suspended';
      const nodesWhileCtxSuspended = ctx.totalCreatedNodes();
      spawner.triggerBossDefeatResolutionCadence('tidebringer-breachfang', 1.4);
      expect(ctx.totalCreatedNodes(), 'ctx suspended guard blocks allocations').toBe(
        nodesWhileCtxSuspended,
      );
      ctx.state = 'running';

      // 5. Unmasked unknown / prototype-key bossId guard
      const nodesBeforeBadId = ctx.totalCreatedNodes();
      spawner.triggerBossDefeatResolutionCadence('unknown-boss' as unknown as TidebringerId, 1.5);
      spawner.triggerBossDefeatResolutionCadence('toString' as unknown as TidebringerId, 1.5);
      expect(ctx.totalCreatedNodes(), 'invalid bossId blocks allocations').toBe(nodesBeforeBadId);

      // 6. Positive control: valid state spawns exact 2-hit cadence
      const oscBeforeControl = ctx.oscillators.length;
      ctx.currentTime = 2.0;
      spawner.triggerBossDefeatResolutionCadence('tidebringer-breachfang', 2.0);
      const controlOscs = ctx.oscillators.slice(oscBeforeControl);
      expect(controlOscs.length, 'positive control spawns 2 hits').toBe(2);
      expect(isBossDefeatCadenceHit1(controlOscs[0]!)).toBe(true);
      expect(isBossDefeatCadenceHit2(controlOscs[1]!)).toBe(true);

      // Release control voices so headroom is clear for non-finite nowSec checks
      for (const osc of controlOscs) {
        osc.triggerEnded();
      }
      expect(engine.getTelemetry().activeMusicVoices).toBe(0);

      // 7. Non-finite / negative nowSec falls back cleanly with 0 AudioParam violations
      for (const badNow of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -5]) {
        const beforeBadNow = ctx.oscillators.length;
        spawner.triggerBossDefeatResolutionCadence('tidebringer-ironspine', badNow);
        const spawned = ctx.oscillators.slice(beforeBadNow);
        expect(spawned.length, `badNow=${badNow}: spawns 2 safe hits`).toBe(2);
        expect(isBossDefeatCadenceHit1(spawned[0]!)).toBe(true);
        expect(isBossDefeatCadenceHit2(spawned[1]!)).toBe(true);
        expect(Number.isFinite(spawned[0]!.startedAt!)).toBe(true);
        expect(spawned[0]!.startedAt!).toBeGreaterThanOrEqual(0);
        expect(spawned[1]!.startedAt! - spawned[0]!.startedAt!).toBeCloseTo(CADENCE_STEP_SEC, 6);
        for (const osc of spawned) {
          osc.triggerEnded();
        }
      }

      // 8. Disposed guard blocks all subsequent allocations
      engine.dispose();
      const nodesAfterDispose = ctx.totalCreatedNodes();
      spawner.triggerBossDefeatResolutionCadence('tidebringer-veilcaster', 3.0);
      expect(ctx.totalCreatedNodes(), 'disposed guard blocks allocations').toBe(nodesAfterDispose);

      expect(ctx.violations).toEqual([]);
      assertAllVoiceEnvelopesValid(ctx);
    });
  });

  describe('6. Mid-cadence teardown (100% disconnect), natural onended cleanup & static hygiene', () => {
    it('cleanly fades/cancels and 100% disconnects Hit 1 (playing) and Hit 2 (future-scheduled) on defeat, detonation, suspend, reset, dispose, and natural onended', () => {
      const teardownCases: ReadonlyArray<{
        readonly name: string;
        readonly trigger: (
          engine: ProceduralMusicEngine,
          ctx: MockCadenceAudioContext,
          masterGain: AudioNodeLike,
          whiteBuf: AudioBufferLike,
          pinkBuf: AudioBufferLike,
          nowSec: number,
        ) => void;
      }> = [
        {
          name: 'mid-cadence defeat',
          trigger: (engine, ctx, masterGain, whiteBuf, pinkBuf, now) => {
            ctx.currentTime = now;
            engine.update(
              ctx,
              masterGain,
              whiteBuf,
              pinkBuf,
              makeState({ phase: 'defeat', tide: 15 }),
              now,
            );
            ctx.currentTime = now + 0.5;
            engine.getTelemetry();
          },
        },
        {
          name: 'mid-cadence detonation',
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
            expect(engine.getTelemetry().playing).toBe(false);
            ctx.currentTime = now + 0.5;
            engine.getTelemetry();
          },
        },
        {
          name: 'mid-cadence suspend()',
          trigger: (engine, ctx, _m, _w, _p, now) => {
            ctx.currentTime = now;
            engine.suspend(now);
            expect(engine.getTelemetry().playing).toBe(false);
            ctx.currentTime = now + 0.5;
            engine.getTelemetry();
          },
        },
        {
          name: 'mid-cadence reset(false)',
          trigger: (engine, ctx, _m, _w, _p, now) => {
            ctx.currentTime = now;
            engine.reset(false);
            expect(engine.getTelemetry().playing).toBe(false);
            ctx.currentTime = now + 0.5;
            engine.getTelemetry();
          },
        },
        {
          name: 'mid-cadence dispose()',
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
          makeState({
            phase: 'combat',
            tide: 15,
            activeBossId: 'tidebringer-breachfang',
            activeBossForm: 2,
          }),
          0,
        );

        // Defeat at t = 0.01 -> Hit 1 starts at 0.03 (ends 0.25), Hit 2 starts at 0.14 (ends 0.50)
        const before = ctx.oscillators.length;
        ctx.currentTime = 0.01;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ phase: 'intermission', tide: 15, activeBossId: null }),
          0.01,
        );

        const cadence = ctx.oscillators.slice(before).filter(isBossDefeatCadenceOsc);
        expect(cadence.length, `${tc.name}: 2 cadence hits`).toBe(2);
        const hit1 = cadence.find(isBossDefeatCadenceHit1)!;
        const hit2 = cadence.find(isBossDefeatCadenceHit2)!;
        expect(hit1.startedAt).toBeCloseTo(0.03, 6);
        expect(hit2.startedAt).toBeCloseTo(0.14, 6);
        const hit1Panner = getVoicePanner(hit1)!;
        const hit2Filter = getVoiceFilter(hit2)!;
        const hit2Panner = getVoicePanner(hit2)!;
        expect(hit1Panner).not.toBeNull();
        expect(hit2Filter).not.toBeNull();
        expect(hit2Panner).not.toBeNull();

        // Interrupt at t = 0.08: Hit 1 is playing (0.03 < 0.08 < 0.25), Hit 2 is future-scheduled (0.14 > 0.08)
        tc.trigger(engine, ctx, masterGain, whiteBuf, pinkBuf, 0.08);

        expect(hit1.disconnectCount, `${tc.name}: hit1 osc disconnected`).toBeGreaterThanOrEqual(1);
        expect(
          getVoiceGain(hit1)!.disconnectCount,
          `${tc.name}: hit1 gain disconnected`,
        ).toBeGreaterThanOrEqual(1);
        expect(hit1Panner.disconnectCount, `${tc.name}: hit1 panner disconnected`).toBeGreaterThanOrEqual(
          1,
        );
        expect(hit2.disconnectCount, `${tc.name}: hit2 osc disconnected`).toBeGreaterThanOrEqual(1);
        expect(hit2Filter.disconnectCount, `${tc.name}: hit2 filter disconnected`).toBeGreaterThanOrEqual(
          1,
        );
        expect(
          getVoiceGain(hit2)!.disconnectCount,
          `${tc.name}: hit2 gain disconnected`,
        ).toBeGreaterThanOrEqual(1);
        expect(hit2Panner.disconnectCount, `${tc.name}: hit2 panner disconnected`).toBeGreaterThanOrEqual(
          1,
        );
        expect(ctx.violations, tc.name).toEqual([]);
        engine.dispose();
      }

      // Natural onended completion releases 100% of cadence nodes & returns activeMusicVoices to 0
      {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.45, spatialPanEnabled: true });
        expect(engine.attachGraphIfNeeded(ctx, masterGain, whiteBuf, pinkBuf, 0)).toBe(true);
        const spawner = engine as unknown as InternalCadenceSpawners;
        spawner.triggerBossDefeatResolutionCadence('tidebringer-ashencrown', 0.1);
        expect(engine.getTelemetry().activeMusicVoices).toBe(2);
        const hit1 = ctx.oscillators[0]!;
        const hit2 = ctx.oscillators[1]!;

        hit1.triggerEnded();
        hit2.triggerEnded();
        expect(engine.getTelemetry().activeMusicVoices).toBe(0);
        expect(hit1.disconnectCount).toBeGreaterThanOrEqual(1);
        expect(getVoiceGain(hit1)!.disconnectCount).toBeGreaterThanOrEqual(1);
        expect(getVoicePanner(hit1)!.disconnectCount).toBeGreaterThanOrEqual(1);
        expect(hit2.disconnectCount).toBeGreaterThanOrEqual(1);
        expect(getVoiceFilter(hit2)!.disconnectCount).toBeGreaterThanOrEqual(1);
        expect(getVoiceGain(hit2)!.disconnectCount).toBeGreaterThanOrEqual(1);
        expect(getVoicePanner(hit2)!.disconnectCount).toBeGreaterThanOrEqual(1);
        expect(ctx.violations).toEqual([]);
        engine.dispose();
      }
    });

    it('enforces all hard static hygiene invariants and M5.13 module-scope constants on src/audio/musicEngine.ts', () => {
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

      // Module-scope M5.13 constants present (zero hot-path allocations)
      expect(source.includes('BOSS_DEFEAT_CADENCE_MIN_HZ = 220')).toBe(true);
      expect(source.includes('BOSS_DEFEAT_CADENCE_FIFTH_SEMITONES = 7')).toBe(true);
      expect(source.includes('BOSS_DEFEAT_CADENCE_STEP_SEC = 0.11')).toBe(true);
      expect(source.includes('BOSS_DEFEAT_CADENCE_MAX_GAIN = 0.055')).toBe(true);
      expect(source.includes('BOSS_DEFEAT_CADENCE_HIT1_DUR_SEC = 0.22')).toBe(true);
      expect(source.includes('BOSS_DEFEAT_CADENCE_HIT1_ATTACK_SEC = 0.012')).toBe(true);
      expect(source.includes('BOSS_DEFEAT_CADENCE_HIT1_SUSTAIN_SEC = 0.04')).toBe(true);
      expect(source.includes('BOSS_DEFEAT_CADENCE_HIT1_GAIN = 0.048')).toBe(true);
      expect(source.includes('BOSS_DEFEAT_CADENCE_HIT1_PAN = -0.22')).toBe(true);
      expect(source.includes('BOSS_DEFEAT_CADENCE_HIT2_DUR_SEC = 0.36')).toBe(true);
      expect(source.includes('BOSS_DEFEAT_CADENCE_HIT2_ATTACK_SEC = 0.014')).toBe(true);
      expect(source.includes('BOSS_DEFEAT_CADENCE_HIT2_SUSTAIN_SEC = 0.06')).toBe(true);
      expect(source.includes('BOSS_DEFEAT_CADENCE_HIT2_GAIN = 0.052')).toBe(true);
      expect(source.includes('BOSS_DEFEAT_CADENCE_HIT2_PAN = 0.24')).toBe(true);
      expect(source.includes('BOSS_DEFEAT_CADENCE_HIT2_FILTER_Q = 1.6')).toBe(true);
    });
  });
});
