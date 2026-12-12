import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  MAX_MUSIC_VOICES,
  ProceduralMusicEngine,
  type MusicStateInput,
} from '../src/audio/musicEngine.ts';
import {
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

class MockFillAudioContext implements AudioContextLike {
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

interface BossFillSpec {
  readonly id: TidebringerId;
  readonly tide: number;
  readonly rootHz: number;
  readonly alignedRootHz: number;
  readonly hit1Hz: number;
  readonly hit2F2Hz: number;
  readonly hit2F3Hz: number;
  readonly hit1ExpectPan: number | null;
  readonly hit2F2ExpectPan: number | null;
  readonly hit2F3ExpectPan: number | null;
}

const REANCHOR_LEAD_SEC = 0.02;
const FILL_STEP_SEC = 0.075;
const FILL_MAX_GAIN = 0.064;
const STEREO_MIN_OSC_HZ = 180;

function expectedSemitoneHz(rootHz: number, semi: number): number {
  return rootHz * Math.fround(Math.pow(2, semi / 12));
}

function buildBossFillSpec(id: TidebringerId, tide: number, rootHz: number): BossFillSpec {
  const alignedRootHz = rootHz < 55 ? rootHz * 2 : rootHz;
  const hit1Hz = expectedSemitoneHz(alignedRootHz, 7);
  const hit2F2Hz = expectedSemitoneHz(alignedRootHz, 12);
  const hit2F3Hz = expectedSemitoneHz(alignedRootHz, 19);
  return {
    id,
    tide,
    rootHz,
    alignedRootHz,
    hit1Hz,
    hit2F2Hz,
    hit2F3Hz,
    hit1ExpectPan: hit1Hz >= STEREO_MIN_OSC_HZ ? -0.24 : null,
    hit2F2ExpectPan: hit2F2Hz >= STEREO_MIN_OSC_HZ ? 0.24 : null,
    hit2F3ExpectPan: hit2F3Hz >= STEREO_MIN_OSC_HZ ? 0.24 : null,
  };
}

const ALL_BOSS_FILL_SPECS: readonly BossFillSpec[] = [
  buildBossFillSpec('tidebringer-ironspine', 5, 55.0),
  buildBossFillSpec('tidebringer-veilcaster', 10, 73.4),
  buildBossFillSpec('tidebringer-breachfang', 15, 46.25),
  buildBossFillSpec('tidebringer-ashencrown', 20, 36.7),
];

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
    combatIntensity: 0.35,
    turretOverheated: false,
    climaxOutroAct: 'idle',
    tabHidden: false,
    ...overrides,
  };
}

function createHarness(sampleRate = 48000, supportPan = true) {
  const ctx = new MockFillAudioContext(sampleRate, 'running', supportPan);
  const masterGain = new MockGainNode('master', ctx.violations);
  const whiteBuf = new MockAudioBuffer(1, sampleRate, sampleRate);
  const pinkBuf = new MockAudioBuffer(1, sampleRate, sampleRate);
  return { ctx, masterGain, whiteBuf, pinkBuf };
}

function stepSimulation(
  engine: ProceduralMusicEngine,
  ctx: MockFillAudioContext,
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

function isBossFormFillHit1(osc: MockOscillatorNode): boolean {
  return (
    osc.type === 'triangle' &&
    getVoiceFilter(osc) === null &&
    Math.abs(getVoicePeakGain(osc) - 0.052) < 1e-6 &&
    Math.abs(getVoiceDurationSec(osc) - 0.085) < 1e-5 &&
    Math.abs(getVoiceAttackSec(osc) - 0.004) < 1e-5 &&
    Math.abs(getVoiceSustainSec(osc) - 0.01) < 1e-5
  );
}

function isBossFormFillHit2(osc: MockOscillatorNode): boolean {
  const filter = getVoiceFilter(osc);
  const peak = getVoicePeakGain(osc);
  return (
    osc.type === 'sawtooth' &&
    filter !== null &&
    filter.type === 'bandpass' &&
    Math.abs(filter.Q.value - 1.8) < 1e-5 &&
    (Math.abs(peak - 0.054) < 1e-6 || Math.abs(peak - 0.062) < 1e-6) &&
    Math.abs(getVoiceDurationSec(osc) - 0.14) < 1e-5 &&
    Math.abs(getVoiceAttackSec(osc) - 0.005) < 1e-5 &&
    Math.abs(getVoiceSustainSec(osc) - 0.02) < 1e-5
  );
}

function isBossFormFillOsc(osc: MockOscillatorNode): boolean {
  return isBossFormFillHit1(osc) || isBossFormFillHit2(osc);
}

function assertAllVoiceEnvelopesValid(ctx: MockFillAudioContext): void {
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
  readonly filterQ: number | null;
  readonly pan: number | null;
}

function snapshotOscillators(ctx: MockFillAudioContext): OscSnapshot[] {
  return ctx.oscillators.map((osc) => ({
    type: osc.type,
    startHz: Number(getOscStartHz(osc).toFixed(4)),
    peakGain: Number(getVoicePeakGain(osc).toFixed(6)),
    startedAt: osc.startedAt !== null ? Number(osc.startedAt.toFixed(6)) : null,
    dur: Number(getVoiceDurationSec(osc).toFixed(6)),
    filterType: getVoiceFilter(osc)?.type ?? null,
    filterQ: getVoiceFilter(osc)?.Q.value ?? null,
    pan: getVoicePanner(osc)?.pan.value ?? null,
  }));
}

interface InternalVoiceSpawners {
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
  triggerBossFormEscalationFill(bossId: TidebringerId, form: 1 | 2 | 3, nowSec: number): void;
}

function assertFillPairMatchesSpec(
  hit1: MockOscillatorNode,
  hit2: MockOscillatorNode,
  spec: BossFillSpec,
  targetForm: 2 | 3,
  escalNowSec: number,
  spatialPanEnabled: boolean,
): void {
  const expectedHit2Hz = targetForm === 3 ? spec.hit2F3Hz : spec.hit2F2Hz;
  const expectedHit2Gain = targetForm === 3 ? 0.062 : 0.054;
  const expectedHit1Pan = spatialPanEnabled ? spec.hit1ExpectPan : null;
  const expectedHit2Pan =
    spatialPanEnabled ? (targetForm === 3 ? spec.hit2F3ExpectPan : spec.hit2F2ExpectPan) : null;

  // Hit 1: ascending fifth triangle swell
  expect(hit1.type, `${spec.id} F${targetForm} hit1 type`).toBe('triangle');
  expect(getVoiceFilter(hit1), `${spec.id} F${targetForm} hit1 unfiltered`).toBeNull();
  expect(getOscStartHz(hit1), `${spec.id} F${targetForm} hit1 Hz`).toBeCloseTo(spec.hit1Hz, 3);
  expect(hit1.startedAt, `${spec.id} F${targetForm} hit1 t0`).toBeCloseTo(
    escalNowSec + REANCHOR_LEAD_SEC,
    6,
  );
  expect(getVoiceDurationSec(hit1), `${spec.id} F${targetForm} hit1 dur`).toBeCloseTo(0.085, 5);
  expect(getVoiceAttackSec(hit1), `${spec.id} F${targetForm} hit1 attack`).toBeCloseTo(0.004, 5);
  expect(getVoiceSustainSec(hit1), `${spec.id} F${targetForm} hit1 sustain`).toBeCloseTo(0.01, 5);
  expect(getVoicePeakGain(hit1), `${spec.id} F${targetForm} hit1 gain`).toBeCloseTo(0.052, 6);
  expect(getVoicePeakGain(hit1)).toBeLessThanOrEqual(FILL_MAX_GAIN + 1e-9);

  const hit1Panner = getVoicePanner(hit1);
  if (expectedHit1Pan === null) {
    expect(hit1Panner, `${spec.id} F${targetForm} hit1 mono`).toBeNull();
  } else {
    expect(hit1Panner, `${spec.id} F${targetForm} hit1 panner`).not.toBeNull();
    expect(hit1Panner!.pan.value, `${spec.id} F${targetForm} hit1 pan`).toBeCloseTo(
      expectedHit1Pan,
      5,
    );
  }

  // Hit 2: bandpass-filtered sawtooth climax
  expect(hit2.type, `${spec.id} F${targetForm} hit2 type`).toBe('sawtooth');
  expect(getOscStartHz(hit2), `${spec.id} F${targetForm} hit2 Hz`).toBeCloseTo(expectedHit2Hz, 3);
  expect(hit2.startedAt, `${spec.id} F${targetForm} hit2 t1`).toBeCloseTo(
    escalNowSec + REANCHOR_LEAD_SEC + FILL_STEP_SEC,
    6,
  );
  expect(hit2.startedAt! - hit1.startedAt!, `${spec.id} F${targetForm} spacing`).toBeCloseTo(
    FILL_STEP_SEC,
    6,
  );
  expect(getVoiceDurationSec(hit2), `${spec.id} F${targetForm} hit2 dur`).toBeCloseTo(0.14, 5);
  expect(getVoiceAttackSec(hit2), `${spec.id} F${targetForm} hit2 attack`).toBeCloseTo(0.005, 5);
  expect(getVoiceSustainSec(hit2), `${spec.id} F${targetForm} hit2 sustain`).toBeCloseTo(0.02, 5);
  expect(getVoicePeakGain(hit2), `${spec.id} F${targetForm} hit2 gain`).toBeCloseTo(
    expectedHit2Gain,
    6,
  );
  expect(getVoicePeakGain(hit2)).toBeLessThanOrEqual(FILL_MAX_GAIN + 1e-9);

  const hit2Filter = getVoiceFilter(hit2);
  expect(hit2Filter, `${spec.id} F${targetForm} hit2 filter`).not.toBeNull();
  expect(hit2Filter!.type, `${spec.id} F${targetForm} hit2 bandpass`).toBe('bandpass');
  expect(hit2Filter!.Q.value, `${spec.id} F${targetForm} hit2 Q`).toBeCloseTo(1.8, 5);
  expect(getFilterStartHz(hit2Filter!), `${spec.id} F${targetForm} hit2 filter startHz`).toBeCloseTo(
    expectedHit2Hz * 1.45,
    2,
  );
  expect(getFilterEndHz(hit2Filter!), `${spec.id} F${targetForm} hit2 filter endHz`).toBeCloseTo(
    expectedHit2Hz * 0.95,
    2,
  );

  const hit2Panner = getVoicePanner(hit2);
  if (expectedHit2Pan === null) {
    expect(hit2Panner, `${spec.id} F${targetForm} hit2 mono`).toBeNull();
  } else {
    expect(hit2Panner, `${spec.id} F${targetForm} hit2 panner`).not.toBeNull();
    expect(hit2Panner!.pan.value, `${spec.id} F${targetForm} hit2 pan`).toBeCloseTo(
      expectedHit2Pan,
      5,
    );
  }
}

describe('M5.11: ProceduralMusicEngine Tidebringer Form-Escalation Musical Transition Fill', () => {
  describe('1. Exact 2-hit ascending musical fill across all 4 Tidebringers (Form 1 -> 2, Form 2 -> 3, Form 1 -> 3)', () => {
    it('emits exact 2-hit in-key ascending fill on live Form 1 -> 2 and Form 2 -> 3 for Ironspine, Veilcaster, Breachfang, and Ashencrown', () => {
      for (const spec of ALL_BOSS_FILL_SPECS) {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({
          musicVolume: 0.45,
          spatialPanEnabled: true,
          seed: 0x5110,
        });

        // Warm up in Form 1 cleanly (no fill on cold start)
        const f1State = makeState({
          phase: 'combat',
          tide: spec.tide,
          activeBossId: spec.id,
          activeBossForm: 1,
        });
        let t = stepSimulation(engine, ctx, masterGain, whiteBuf, pinkBuf, f1State, 0, 0.36, 0.04);
        expect(ctx.oscillators.filter(isBossFormFillOsc).length, `${spec.id} warmup 0 fills`).toBe(
          0,
        );

        // Escalate live Form 1 -> Form 2
        const f2EscalNow = t;
        const beforeF2 = ctx.oscillators.length;
        ctx.currentTime = f2EscalNow;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({
            phase: 'combat',
            tide: spec.tide,
            activeBossId: spec.id,
            activeBossForm: 2,
          }),
          f2EscalNow,
        );

        const f2NewOscs = ctx.oscillators.slice(beforeF2);
        const f2Hit1s = f2NewOscs.filter(isBossFormFillHit1);
        const f2Hit2s = f2NewOscs.filter(isBossFormFillHit2);
        expect(f2Hit1s.length, `${spec.id} 1->2 hit1 count`).toBe(1);
        expect(f2Hit2s.length, `${spec.id} 1->2 hit2 count`).toBe(1);
        assertFillPairMatchesSpec(f2Hit1s[0]!, f2Hit2s[0]!, spec, 2, f2EscalNow, true);

        // Continue running in Form 2 -> zero additional fills on same form
        t = stepSimulation(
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
          }),
          f2EscalNow + 0.04,
          0.36,
          0.04,
        );
        expect(ctx.oscillators.filter(isBossFormFillOsc).length, `${spec.id} steady F2 total=2`).toBe(
          2,
        );

        // Escalate live Form 2 -> Form 3
        const f3EscalNow = t;
        const beforeF3 = ctx.oscillators.length;
        ctx.currentTime = f3EscalNow;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({
            phase: 'combat',
            tide: spec.tide,
            activeBossId: spec.id,
            activeBossForm: 3,
          }),
          f3EscalNow,
        );

        const f3NewOscs = ctx.oscillators.slice(beforeF3);
        const f3Hit1s = f3NewOscs.filter(isBossFormFillHit1);
        const f3Hit2s = f3NewOscs.filter(isBossFormFillHit2);
        expect(f3Hit1s.length, `${spec.id} 2->3 hit1 count`).toBe(1);
        expect(f3Hit2s.length, `${spec.id} 2->3 hit2 count`).toBe(1);
        assertFillPairMatchesSpec(f3Hit1s[0]!, f3Hit2s[0]!, spec, 3, f3EscalNow, true);

        // Form 3 climax Hit 2 is strictly brighter (higher Hz) and louder (0.062 > 0.054) than Form 2 Hit 2
        expect(getOscStartHz(f3Hit2s[0]!)).toBeGreaterThan(getOscStartHz(f2Hit2s[0]!));
        expect(getVoicePeakGain(f3Hit2s[0]!)).toBeGreaterThan(getVoicePeakGain(f2Hit2s[0]!));

        // Continue running in Form 3 -> zero additional fills
        stepSimulation(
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
          }),
          f3EscalNow + 0.04,
          0.36,
          0.04,
        );
        expect(ctx.oscillators.filter(isBossFormFillOsc).length, `${spec.id} final total=4`).toBe(4);
        expect(ctx.violations, spec.id).toEqual([]);
        assertAllVoiceEnvelopesValid(ctx);
        engine.dispose();
      }
    });

    it('emits Form 3 climax fill on direct upward jump Form 1 -> Form 3 and works across canonical boss aliases', () => {
      const ashenSpec = ALL_BOSS_FILL_SPECS[3]!;
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.45, spatialPanEnabled: true });

      // Start via endless alias 'ash_warden_4' in Form 1
      ctx.currentTime = 0;
      engine.update(
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeState({ phase: 'combat', tide: 20, activeBossId: 'ash_warden_4', activeBossForm: 1 }),
        0,
      );
      expect(ctx.oscillators.filter(isBossFormFillOsc).length).toBe(0);

      // Jump directly 1 -> 3 using canonical ID 'tidebringer-ashencrown'
      const escalNow = 0.02;
      const before = ctx.oscillators.length;
      ctx.currentTime = escalNow;
      engine.update(
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeState({
          phase: 'combat',
          tide: 20,
          activeBossId: 'tidebringer-ashencrown',
          activeBossForm: 3,
        }),
        escalNow,
      );

      const newOscs = ctx.oscillators.slice(before);
      const hit1s = newOscs.filter(isBossFormFillHit1);
      const hit2s = newOscs.filter(isBossFormFillHit2);
      expect(hit1s.length).toBe(1);
      expect(hit2s.length).toBe(1);
      assertFillPairMatchesSpec(hit1s[0]!, hit2s[0]!, ashenSpec, 3, escalNow, true);
      expect(ctx.violations).toEqual([]);
      engine.dispose();
    });
  });

  describe('2. Stereo pan discipline (>= 180Hz stereo vs < 180Hz mono), spatialPanEnabled=false collapse, and determinism', () => {
    it('enforces strict mono (< 180Hz) vs stereo (+0.24 >= 180Hz), collapses to 0 panners when spatialPanEnabled=false, and falls back gracefully without StereoPannerNode', () => {
      for (const spec of ALL_BOSS_FILL_SPECS) {
        for (const modeCfg of [
          { label: 'spatialPanEnabled=false', spatialPan: false, supportPan: true },
          { label: 'no StereoPanner support', spatialPan: true, supportPan: false },
        ]) {
          const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness(48000, modeCfg.supportPan);
          const engine = new ProceduralMusicEngine({
            musicVolume: 0.45,
            spatialPanEnabled: modeCfg.spatialPan,
            seed: 0x5112,
          });

          let t = stepSimulation(
            engine,
            ctx,
            masterGain,
            whiteBuf,
            pinkBuf,
            makeState({ phase: 'combat', tide: spec.tide, activeBossId: spec.id, activeBossForm: 1 }),
            0,
            0.2,
            0.04,
          );

          for (const targetForm of [2, 3] as const) {
            const escalNow = t;
            const before = ctx.oscillators.length;
            ctx.currentTime = escalNow;
            engine.update(
              ctx,
              masterGain,
              whiteBuf,
              pinkBuf,
              makeState({
                phase: 'combat',
                tide: spec.tide,
                activeBossId: spec.id,
                activeBossForm: targetForm,
              }),
              escalNow,
            );
            const newOscs = ctx.oscillators.slice(before);
            const hit1s = newOscs.filter(isBossFormFillHit1);
            const hit2s = newOscs.filter(isBossFormFillHit2);
            expect(hit1s.length, `${spec.id} F${targetForm} ${modeCfg.label} hit1`).toBe(1);
            expect(hit2s.length, `${spec.id} F${targetForm} ${modeCfg.label} hit2`).toBe(1);
            assertFillPairMatchesSpec(hit1s[0]!, hit2s[0]!, spec, targetForm, escalNow, false);
            t = stepSimulation(
              engine,
              ctx,
              masterGain,
              whiteBuf,
              pinkBuf,
              makeState({
                phase: 'combat',
                tide: spec.tide,
                activeBossId: spec.id,
                activeBossForm: targetForm,
              }),
              escalNow + 0.04,
              0.28,
              0.04,
            );
          }

          expect(ctx.panners.length, `${spec.id} ${modeCfg.label} zero panners`).toBe(0);
          expect(ctx.violations, `${spec.id} ${modeCfg.label}`).toEqual([]);
          engine.dispose();
        }
      }

      // Mid-fill setSpatialPanEnabled(false) recenters active stereo Hit 2 panner cleanly to 0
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
      ctx.currentTime = 0.02;
      const before = ctx.oscillators.length;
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
        0.02,
      );
      const hit2 = ctx.oscillators.slice(before).filter(isBossFormFillHit2)[0]!;
      const hit2Panner = getVoicePanner(hit2);
      expect(hit2Panner).not.toBeNull();
      expect(hit2Panner!.pan.value).toBeCloseTo(0.24, 5);

      ctx.currentTime = 0.03;
      engine.setSpatialPanEnabled(false);
      expect(hit2Panner!.pan.value).toBe(0);
      expect(ctx.violations).toEqual([]);
      engine.dispose();
    });

    it('produces 100% bit-identical deterministic output across repeated seeded Form 1 -> 2 -> 3 runs', () => {
      const runOnce = () => {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({
          musicVolume: 0.45,
          spatialPanEnabled: true,
          seed: 0x511d,
        });
        let t = 0;
        for (const spec of ALL_BOSS_FILL_SPECS) {
          for (const form of [1, 2, 3] as const) {
            t = stepSimulation(
              engine,
              ctx,
              masterGain,
              whiteBuf,
              pinkBuf,
              makeState({
                phase: 'combat',
                tide: spec.tide,
                activeBossId: spec.id,
                activeBossForm: form,
              }),
              t,
              0.32,
              0.04,
            );
          }
        }
        const snap = snapshotOscillators(ctx);
        const fillCount = ctx.oscillators.filter(isBossFormFillOsc).length;
        const violations = [...ctx.violations];
        engine.dispose();
        return { snap, fillCount, violations };
      };

      const runA = runOnce();
      const runB = runOnce();
      // 4 bosses x 2 escalations (1->2, 2->3) x 2 hits = 16 fill voices
      expect(runA.fillCount).toBe(16);
      expect(runA.snap).toEqual(runB.snap);
      expect(runA.violations).toEqual([]);
    });
  });

  describe('3. Zero spurious fills on excluded transitions, downgrades, wakes, and non-boss modes', () => {
    it('emits 0 fills on cold start directly into Form 2/3 and on boss_warning/combat/armory/intermission/victory/defeat/climax_outro -> boss', () => {
      // Cold start directly in Form 2 and Form 3 for all 4 bosses
      for (const spec of ALL_BOSS_FILL_SPECS) {
        for (const form of [2, 3] as const) {
          const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
          const engine = new ProceduralMusicEngine({ musicVolume: 0.45 });
          stepSimulation(
            engine,
            ctx,
            masterGain,
            whiteBuf,
            pinkBuf,
            makeState({ phase: 'combat', tide: spec.tide, activeBossId: spec.id, activeBossForm: form }),
            0,
            0.32,
          );
          expect(
            ctx.oscillators.filter(isBossFormFillOsc).length,
            `cold start ${spec.id} F${form}`,
          ).toBe(0);
          expect(ctx.violations).toEqual([]);
          engine.dispose();
        }
      }

      // Entry from every non-boss mode directly into Boss Form 2 or Form 3
      const preludeModes: ReadonlyArray<{
        readonly name: string;
        readonly state: MusicStateInput;
      }> = [
        {
          name: 'boss_warning -> boss',
          state: makeState({
            phase: 'boss_intro',
            tide: 15,
            bossWarningActive: true,
            bossWarningProgress: 0.85,
            activeBossId: 'tidebringer-breachfang',
            activeBossForm: 1,
          }),
        },
        {
          name: 'combat -> boss',
          state: makeState({ phase: 'combat', tide: 15, combatIntensity: 0.7 }),
        },
        {
          name: 'armory -> boss',
          state: makeState({
            phase: 'combat',
            tide: 15,
            armoryOpen: true,
            activeBossId: 'tidebringer-breachfang',
            activeBossForm: 1,
          }),
        },
        {
          name: 'intermission -> boss',
          state: makeState({ phase: 'intermission', tide: 15 }),
        },
        {
          name: 'upgrade -> boss',
          state: makeState({ phase: 'upgrade', tide: 15 }),
        },
        {
          name: 'victory -> boss',
          state: makeState({ phase: 'victory', tide: 20, climaxOutroAct: 'settlement' }),
        },
        {
          name: 'defeat -> boss',
          state: makeState({ phase: 'defeat', tide: 15 }),
        },
        {
          name: 'climax_outro detonation -> boss',
          state: makeState({ phase: 'combat', tide: 20, climaxOutroAct: 'detonation' }),
        },
      ];

      for (const prelude of preludeModes) {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.45 });
        const t = stepSimulation(
          engine,
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          prelude.state,
          0,
          0.24,
        );
        stepSimulation(
          engine,
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({
            phase: 'combat',
            tide: 15,
            activeBossId: 'tidebringer-breachfang',
            activeBossForm: 3,
          }),
          t,
          0.24,
        );
        expect(ctx.oscillators.filter(isBossFormFillOsc).length, prelude.name).toBe(0);
        expect(ctx.violations, prelude.name).toEqual([]);
        engine.dispose();
      }
    });

    it('emits 0 fills on boss ID change, same-form repeat, form downgrades (3 -> 2, 2 -> 1, 3 -> 1), and non-boss form mutations', () => {
      // 1) Boss ID change simultaneously with form increase
      {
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
            tide: 5,
            activeBossId: 'tidebringer-ironspine',
            activeBossForm: 1,
          }),
          0,
          0.24,
        );
        t = stepSimulation(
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
          t,
          0.24,
        );
        stepSimulation(
          engine,
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({
            phase: 'combat',
            tide: 15,
            activeBossId: 'tidebringer-breachfang',
            activeBossForm: 3,
          }),
          t,
          0.24,
        );
        expect(ctx.oscillators.filter(isBossFormFillOsc).length).toBe(0);
        expect(ctx.violations).toEqual([]);
        engine.dispose();
      }

      // 2) Form downgrades: 3 -> 2 -> 1 and 3 -> 1
      {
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
            tide: 20,
            activeBossId: 'tidebringer-ashencrown',
            activeBossForm: 3,
          }),
          0,
          0.24,
        );
        t = stepSimulation(
          engine,
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({
            phase: 'combat',
            tide: 20,
            activeBossId: 'tidebringer-ashencrown',
            activeBossForm: 2,
          }),
          t,
          0.24,
        );
        stepSimulation(
          engine,
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({
            phase: 'combat',
            tide: 20,
            activeBossId: 'tidebringer-ashencrown',
            activeBossForm: 1,
          }),
          t,
          0.24,
        );
        expect(ctx.oscillators.filter(isBossFormFillOsc).length).toBe(0);
        expect(ctx.violations).toEqual([]);
        engine.dispose();
      }

      // 3) Same-form sustained boss playback + non-boss modes changing activeBossForm 1 -> 2 -> 3
      {
        const nonBossModes: ReadonlyArray<Partial<MusicStateInput>> = [
          { phase: 'combat', tide: 8, activeBossId: null },
          { phase: 'combat', tide: 10, armoryOpen: true, activeBossId: 'tidebringer-veilcaster' },
          { phase: 'intermission', tide: 10, activeBossId: 'tidebringer-veilcaster' },
          { phase: 'upgrade', tide: 10, activeBossId: 'tidebringer-veilcaster' },
          {
            phase: 'boss_intro',
            tide: 10,
            bossWarningActive: true,
            bossWarningProgress: 0.6,
            activeBossId: 'tidebringer-veilcaster',
          },
          { phase: 'victory', tide: 20, climaxOutroAct: 'tide_recede', activeBossId: 'tidebringer-ashencrown' },
          { phase: 'victory', tide: 20, climaxOutroAct: 'settlement', activeBossId: 'tidebringer-ashencrown' },
          { phase: 'defeat', tide: 10, activeBossId: 'tidebringer-veilcaster' },
        ];

        for (const base of nonBossModes) {
          const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
          const engine = new ProceduralMusicEngine({ musicVolume: 0.45 });
          let t = 0;
          for (const form of [1, 2, 3] as const) {
            t = stepSimulation(
              engine,
              ctx,
              masterGain,
              whiteBuf,
              pinkBuf,
              makeState({ ...base, activeBossForm: form }),
              t,
              0.2,
            );
          }
          expect(ctx.oscillators.filter(isBossFormFillOsc).length).toBe(0);
          expect(ctx.violations).toEqual([]);
          engine.dispose();
        }
      }
    });

    it('emits 0 fills when waking from tabHidden, suspend(), setEnabled(false), setVolume(0), reset(), or host AudioContext suspended state', () => {
      const wakeScenarios: ReadonlyArray<{
        readonly name: string;
        readonly interrupt: (
          engine: ProceduralMusicEngine,
          ctx: MockFillAudioContext,
          masterGain: AudioNodeLike,
          whiteBuf: AudioBufferLike,
          pinkBuf: AudioBufferLike,
          t: number,
        ) => void;
        readonly resume: (engine: ProceduralMusicEngine, ctx: MockFillAudioContext) => void;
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
                tide: 15,
                activeBossId: 'tidebringer-breachfang',
                activeBossForm: 1,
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
                tide: 15,
                activeBossId: 'tidebringer-breachfang',
                activeBossForm: 1,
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
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.45 });

        // Warm up live in Form 1
        const t1 = stepSimulation(
          engine,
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
          0.2,
        );

        // Interrupt / suspend
        sc.interrupt(engine, ctx, masterGain, whiteBuf, pinkBuf, t1);

        // Resume directly in Form 2 -> MUST NOT fire fill
        sc.resume(engine, ctx);
        const t2 = stepSimulation(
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
          t1 + 0.1,
          0.2,
        );
        expect(ctx.oscillators.filter(isBossFormFillOsc).length, `${sc.name}: 0 fill on wake`).toBe(
          0,
        );

        // Subsequent live escalation 2 -> 3 AFTER clean resume DOES fire exact 2-hit fill
        ctx.currentTime = t2;
        const before = ctx.oscillators.length;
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
          }),
          t2,
        );
        const postResumeFills = ctx.oscillators.slice(before).filter(isBossFormFillOsc);
        expect(postResumeFills.length, `${sc.name}: post-wake live 2->3 fires 2 hits`).toBe(2);
        expect(ctx.violations, sc.name).toEqual([]);
        engine.dispose();
      }
    });
  });

  describe('4. Strict headroom guard (MAX_MUSIC_VOICES = 8) & zero voice theft', () => {
    it('emits 0 fill voices and 0 disconnects when all 8 slots hold P4 or P1 voices (both direct and via live update)', () => {
      for (const existingPriority of [1, 4] as const) {
        // Direct call at 8/8 full
        const hDir = createHarness();
        const eDir = new ProceduralMusicEngine({ musicVolume: 0.45 });
        expect(
          eDir.attachGraphIfNeeded(hDir.ctx, hDir.masterGain, hDir.whiteBuf, hDir.pinkBuf, 0),
        ).toBe(true);
        const spawner = eDir as unknown as InternalVoiceSpawners;
        const existingOscs: MockOscillatorNode[] = [];
        for (let i = 0; i < MAX_MUSIC_VOICES; i += 1) {
          const idx = hDir.ctx.oscillators.length;
          spawner.spawnToneVoice('triangle', 220, undefined, 0, 5.0, 0.01, 2.0, 0.05, existingPriority);
          existingOscs.push(hDir.ctx.oscillators[idx]!);
        }
        expect(eDir.getTelemetry().activeMusicVoices).toBe(MAX_MUSIC_VOICES);

        spawner.triggerBossFormEscalationFill('tidebringer-breachfang', 2, 0.1);
        spawner.triggerBossFormEscalationFill('tidebringer-breachfang', 3, 0.2);

        expect(hDir.ctx.oscillators.length, `direct P${existingPriority}: 0 new oscs`).toBe(
          MAX_MUSIC_VOICES,
        );
        expect(eDir.getTelemetry().activeMusicVoices).toBe(MAX_MUSIC_VOICES);
        for (const osc of existingOscs) {
          expect(osc.disconnectCount, `direct P${existingPriority}: 0 disconnects`).toBe(0);
        }
        expect(hDir.ctx.violations).toEqual([]);
        eDir.dispose();

        // Live update() Form 1 -> 2 at 8/8 full (between steps so only fill attempts spawn)
        const hLive = createHarness();
        const eLive = new ProceduralMusicEngine({ musicVolume: 0.45 });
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
        const spawnerLive = eLive as unknown as InternalVoiceSpawners;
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

        const beforeEscal = hLive.ctx.oscillators.length;
        hLive.ctx.currentTime = 0.01;
        eLive.update(
          hLive.ctx,
          hLive.masterGain,
          hLive.whiteBuf,
          hLive.pinkBuf,
          makeState({
            phase: 'combat',
            tide: 15,
            activeBossId: 'tidebringer-breachfang',
            activeBossForm: 2,
          }),
          0.01,
        );
        expect(
          hLive.ctx.oscillators.slice(beforeEscal).filter(isBossFormFillOsc).length,
          `live P${existingPriority}: 0 fill voices`,
        ).toBe(0);
        expect(eLive.getTelemetry().activeMusicVoices).toBe(MAX_MUSIC_VOICES);
        for (const osc of liveProtected) {
          expect(osc.disconnectCount, `live P${existingPriority}: 0 disconnects`).toBe(0);
        }
        expect(hLive.ctx.violations).toEqual([]);
        eLive.dispose();
      }
    });

    it('emits Hit 1 ONLY (1 voice, never steals slot for Hit 2) when exactly 7 slots hold P1 or P4 voices', () => {
      for (const existingPriority of [1, 4] as const) {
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

        const spawner = engine as unknown as InternalVoiceSpawners;
        const existingOscs: MockOscillatorNode[] = [...ctx.oscillators];
        while (engine.getTelemetry().activeMusicVoices < MAX_MUSIC_VOICES - 1) {
          const idx = ctx.oscillators.length;
          spawner.spawnToneVoice('triangle', 220, undefined, 0.005, 5.0, 0.01, 2.0, 0.05, existingPriority);
          existingOscs.push(ctx.oscillators[idx]!);
        }
        expect(engine.getTelemetry().activeMusicVoices).toBe(MAX_MUSIC_VOICES - 1);

        // Trigger Form 1 -> 2 at t = 0.01 (between steps)
        const before = ctx.oscillators.length;
        ctx.currentTime = 0.01;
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
          0.01,
        );

        const spawned = ctx.oscillators.slice(before);
        expect(spawned.length, `7/8 P${existingPriority}: exactly 1 voice`).toBe(1);
        expect(isBossFormFillHit1(spawned[0]!), `7/8 P${existingPriority}: Hit 1 ONLY`).toBe(true);
        expect(spawned.filter(isBossFormFillHit2).length, `7/8 P${existingPriority}: 0 Hit 2`).toBe(
          0,
        );
        expect(engine.getTelemetry().activeMusicVoices).toBe(MAX_MUSIC_VOICES);
        for (const osc of existingOscs) {
          expect(osc.disconnectCount, `7/8 P${existingPriority}: zero theft`).toBe(0);
        }
        expect(ctx.violations).toEqual([]);
        engine.dispose();
      }
    });

    it('composes cleanly with turretInRedline and bunkerCritical across all 4 bosses Form 1 -> 2 -> 3 without exceeding MAX_MUSIC_VOICES', () => {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.45, spatialPanEnabled: true, seed: 0x511c });

      let t = 0;
      for (const spec of ALL_BOSS_FILL_SPECS) {
        for (const form of [1, 2, 3] as const) {
          const end = t + 0.6;
          while (t <= end + 1e-9) {
            ctx.currentTime = t;
            engine.update(
              ctx,
              masterGain,
              whiteBuf,
              pinkBuf,
              makeState({
                phase: 'combat',
                tide: spec.tide,
                activeBossId: spec.id,
                activeBossForm: form,
                activeBossHpRatio: 0.3,
                turretInRedline: true,
                bunkerCritical: true,
              }),
              t,
            );
            expect(engine.getTelemetry().activeMusicVoices).toBeLessThanOrEqual(MAX_MUSIC_VOICES);
            t += 0.03;
          }
        }
      }

      expect(ctx.oscillators.filter(isBossFormFillOsc).length).toBe(16);
      expect(ctx.createBufferCalls).toBe(0);
      expect(ctx.violations).toEqual([]);
      assertAllVoiceEnvelopesValid(ctx);
      engine.dispose();
    });

    it('[Red-Team Finding #2] delivers BOTH M5.11 escalation fill hits even when Form 2 -> 3 triggers on a dense Ashencrown downbeat (step 0) under redline + bunkerCritical', () => {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.45, spatialPanEnabled: true, seed: 0x511d });
      // Prime Ashencrown Form 2 with redline + bunkerCritical through bar 0 up to right before bar 1 step 0
      const form2State = makeState({
        phase: 'combat',
        tide: 20,
        activeBossId: 'tidebringer-ashencrown',
        activeBossForm: 2,
        activeBossHpRatio: 0.45,
        turretInRedline: true,
        bunkerCritical: true,
      });
      // Advance step-by-step until stepIndex === 0 (next lookahead update will schedule dense step 0 + step 1)
      let t = 0;
      let sawStep0Ready = false;
      for (let i = 0; i < 80; i += 1) {
        ctx.currentTime = t;
        engine.update(ctx, masterGain, whiteBuf, pinkBuf, form2State, t);
        const internal = engine as unknown as { stepIndex: number; nextStepTime: number };
        if (i >= 10 && internal.stepIndex === 0) {
          // Jump to right when step 0 enters lookaheadHorizon and escalate Form 2 -> Form 3 on the exact dense downbeat
          t = Math.max(t + 0.01, internal.nextStepTime - 0.04);
          sawStep0Ready = true;
          break;
        }
        t += 0.04;
      }
      expect(sawStep0Ready).toBe(true);

      const fillsBefore = ctx.oscillators.filter(isBossFormFillOsc).length;
      ctx.currentTime = t;
      engine.update(
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeState({
          phase: 'combat',
          tide: 20,
          activeBossId: 'tidebringer-ashencrown',
          activeBossForm: 3,
          activeBossHpRatio: 0.25,
          turretInRedline: true,
          bunkerCritical: true,
        }),
        t,
      );
      const fillsAdded = ctx.oscillators.filter(isBossFormFillOsc).length - fillsBefore;
      expect(fillsAdded).toBe(2);
      expect(engine.getTelemetry().activeMusicVoices).toBeLessThanOrEqual(MAX_MUSIC_VOICES);
      expect(ctx.violations).toEqual([]);
      engine.dispose();
    });

    it('handles defensive direct triggerBossFormEscalationFill boundaries (form=1, muted, disabled, non-running ctx, non-finite nowSec)', () => {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.45, spatialPanEnabled: true });
      expect(engine.attachGraphIfNeeded(ctx, masterGain, whiteBuf, pinkBuf, 1.0)).toBe(true);
      const spawner = engine as unknown as InternalVoiceSpawners;

      // form=1 is never an upward escalation -> 0 voices
      spawner.triggerBossFormEscalationFill('tidebringer-ironspine', 1, 1.0);
      expect(ctx.oscillators.length).toBe(0);

      // non-running context -> 0 voices
      ctx.state = 'suspended';
      spawner.triggerBossFormEscalationFill('tidebringer-breachfang', 2, 1.0);
      expect(ctx.oscillators.length).toBe(0);
      ctx.state = 'running';

      // disabled engine -> 0 voices
      engine.setEnabled(false);
      spawner.triggerBossFormEscalationFill('tidebringer-breachfang', 2, 1.0);
      expect(ctx.oscillators.length).toBe(0);
      engine.setEnabled(true);

      // volume = 0 -> 0 voices
      engine.setVolume(0);
      spawner.triggerBossFormEscalationFill('tidebringer-breachfang', 2, 1.0);
      expect(ctx.oscillators.length).toBe(0);
      engine.setVolume(0.45);

      // non-finite nowSec falls back safely with 0 AudioParam violations
      spawner.triggerBossFormEscalationFill('tidebringer-breachfang', 3, Number.NaN);
      expect(ctx.oscillators.length).toBe(2);
      expect(isBossFormFillHit1(ctx.oscillators[0]!)).toBe(true);
      expect(isBossFormFillHit2(ctx.oscillators[1]!)).toBe(true);
      expect(ctx.violations).toEqual([]);
      assertAllVoiceEnvelopesValid(ctx);
      engine.dispose();
    });
  });

  describe('5. Low-SR Nyquist safety (8000Hz & 4000Hz), ADR iron law, mid-fill teardown 100% disconnect, and static hygiene', () => {
    it('strictly obeys Nyquist ceiling and ADR iron law across all 4 bosses Form 1 -> 2 -> 3 at 8000Hz and 4000Hz', () => {
      for (const sampleRate of [8000, 4000]) {
        const maxNyquistSafe = sampleRate * 0.45;
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness(sampleRate);
        const engine = new ProceduralMusicEngine({ musicVolume: 0.45, seed: 0x511e });

        let t = 0;
        for (const spec of ALL_BOSS_FILL_SPECS) {
          for (const form of [1, 2, 3] as const) {
            t = stepSimulation(
              engine,
              ctx,
              masterGain,
              whiteBuf,
              pinkBuf,
              makeState({
                phase: 'combat',
                tide: spec.tide,
                activeBossId: spec.id,
                activeBossForm: form,
              }),
              t,
              0.32,
              0.04,
            );
          }
        }

        expect(ctx.oscillators.filter(isBossFormFillOsc).length, `sr=${sampleRate}`).toBe(16);
        for (const osc of ctx.oscillators) {
          for (const op of osc.frequency.ops) {
            expect(op.value, `sr=${sampleRate} osc <= ${maxNyquistSafe}`).toBeLessThanOrEqual(
              maxNyquistSafe + 1e-6,
            );
            expect(op.value).toBeGreaterThanOrEqual(20);
          }
        }
        for (const flt of ctx.filters) {
          for (const op of flt.frequency.ops) {
            if (op.op !== 'cancelScheduledValues') {
              expect(op.value, `sr=${sampleRate} flt <= ${maxNyquistSafe}`).toBeLessThanOrEqual(
                maxNyquistSafe + 1e-6,
              );
              expect(op.value).toBeGreaterThanOrEqual(20);
            }
          }
        }
        expect(ctx.violations, `sr=${sampleRate}`).toEqual([]);
        assertAllVoiceEnvelopesValid(ctx);
        engine.dispose();
      }
    });

    it('cleanly fades/cancels and 100% disconnects both Hit 1 (playing) and Hit 2 (future-scheduled) on mid-fill defeat, detonation, suspend, reset, and dispose', () => {
      const teardownCases: ReadonlyArray<{
        readonly name: string;
        readonly trigger: (
          engine: ProceduralMusicEngine,
          ctx: MockFillAudioContext,
          masterGain: AudioNodeLike,
          whiteBuf: AudioBufferLike,
          pinkBuf: AudioBufferLike,
          nowSec: number,
        ) => void;
      }> = [
        {
          name: 'mid-fill defeat',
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
          name: 'mid-fill detonation',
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
          name: 'mid-fill suspend()',
          trigger: (engine, ctx, _m, _w, _p, now) => {
            ctx.currentTime = now;
            engine.suspend(now);
            expect(engine.getTelemetry().playing).toBe(false);
            ctx.currentTime = now + 0.5;
            engine.getTelemetry();
          },
        },
        {
          name: 'mid-fill reset(false)',
          trigger: (engine, ctx, _m, _w, _p, now) => {
            ctx.currentTime = now;
            engine.reset(false);
            expect(engine.getTelemetry().playing).toBe(false);
            ctx.currentTime = now + 0.5;
            engine.getTelemetry();
          },
        },
        {
          name: 'mid-fill dispose()',
          trigger: (engine) => {
            engine.dispose();
          },
        },
      ];

      for (const tc of teardownCases) {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.45, spatialPanEnabled: true });

        // Warm up in Breachfang Form 1 (Hit 2 will be stereo-panned at +0.24 so panner disconnect is also proven!)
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

        // Escalate 1 -> 2 at t = 0.01 -> Hit 1 starts at 0.03, Hit 2 starts at 0.105
        const before = ctx.oscillators.length;
        ctx.currentTime = 0.01;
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
          0.01,
        );
        const fills = ctx.oscillators.slice(before).filter(isBossFormFillOsc);
        expect(fills.length, `${tc.name}: 2 fill hits spawned`).toBe(2);
        const hit1 = fills.find(isBossFormFillHit1)!;
        const hit2 = fills.find(isBossFormFillHit2)!;
        expect(hit1.startedAt).toBeCloseTo(0.03, 6);
        expect(hit2.startedAt).toBeCloseTo(0.105, 6);
        const hit2Filter = getVoiceFilter(hit2)!;
        const hit2Panner = getVoicePanner(hit2)!;
        expect(hit2Filter).not.toBeNull();
        expect(hit2Panner).not.toBeNull();

        // Interrupt at t = 0.05: Hit 1 is mid-playback (0.03 < 0.05 < 0.115), Hit 2 is future-scheduled (0.105 > 0.05)
        tc.trigger(engine, ctx, masterGain, whiteBuf, pinkBuf, 0.05);

        expect(hit1.disconnectCount, `${tc.name}: hit1 osc disconnected`).toBeGreaterThanOrEqual(1);
        expect(
          getVoiceGain(hit1)!.disconnectCount,
          `${tc.name}: hit1 gain disconnected`,
        ).toBeGreaterThanOrEqual(1);
        expect(hit2.disconnectCount, `${tc.name}: hit2 osc disconnected`).toBeGreaterThanOrEqual(1);
        expect(
          hit2Filter.disconnectCount,
          `${tc.name}: hit2 filter disconnected`,
        ).toBeGreaterThanOrEqual(1);
        expect(
          getVoiceGain(hit2)!.disconnectCount,
          `${tc.name}: hit2 gain disconnected`,
        ).toBeGreaterThanOrEqual(1);
        expect(
          hit2Panner.disconnectCount,
          `${tc.name}: hit2 panner disconnected`,
        ).toBeGreaterThanOrEqual(1);
        expect(ctx.violations, tc.name).toEqual([]);
        engine.dispose();
      }
    });

    it('enforces all hard static hygiene invariants and M5.11 module-scope constants on src/audio/musicEngine.ts', () => {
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

      // Module-scope M5.11 constants present
      expect(source.includes('BOSS_FORM_FILL_MAX_GAIN = 0.064')).toBe(true);
      expect(source.includes('BOSS_FORM_FILL_STEP_SEC = 0.075')).toBe(true);
    });
  });
});
