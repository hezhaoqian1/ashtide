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

class MockCriticalAudioContext implements AudioContextLike {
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

  flushDelayedOnEnded(nowSec: number, delaySec: number): void {
    for (let i = 0; i < this.oscillators.length; i += 1) {
      const osc = this.oscillators[i];
      if (osc && osc.onended !== null && osc.stoppedAt !== null && osc.stoppedAt + delaySec <= nowSec) {
        osc.triggerEnded();
      }
    }
    for (let i = 0; i < this.bufferSources.length; i += 1) {
      const src = this.bufferSources[i];
      if (src && src.onended !== null && src.stoppedAt !== null && src.stoppedAt + delaySec <= nowSec) {
        src.triggerEnded();
      }
    }
  }

  createDynamicsCompressor(): DynamicsCompressorNodeLike {
    throw new Error('ProceduralMusicEngine must not create DynamicsCompressorNode');
  }
}

function makeBaselineState(overrides: Partial<MusicStateInput> = {}): MusicStateInput {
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
    combatIntensity: 0.2,
    turretOverheated: false,
    climaxOutroAct: 'idle',
    tabHidden: false,
    ...overrides,
  };
}

function createHarness(sampleRate = 48000, supportPan = true) {
  const ctx = new MockCriticalAudioContext(sampleRate, 'running', supportPan);
  const masterGain = new MockGainNode('master', ctx.violations);
  const whiteBuf = new MockAudioBuffer(1, sampleRate, sampleRate);
  const pinkBuf = new MockAudioBuffer(1, sampleRate, sampleRate);
  return { ctx, masterGain, whiteBuf, pinkBuf };
}

function stepSimulation(
  engine: ProceduralMusicEngine,
  ctx: MockCriticalAudioContext,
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

function getOscEndHz(osc: MockOscillatorNode): number | null {
  const secondOp = osc.frequency.ops[1];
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

function isHeartbeatLubOsc(osc: MockOscillatorNode): boolean {
  const startHz = getOscStartHz(osc);
  const endHz = getOscEndHz(osc);
  const peak = getVoicePeakGain(osc);
  return (
    osc.type === 'sine' &&
    getVoiceFilter(osc) === null &&
    Math.abs(startHz - 52) < 1e-4 &&
    endHz !== null &&
    Math.abs(endHz - 34) < 1e-4 &&
    peak <= 0.045 + 1e-9
  );
}

function isHeartbeatDubOsc(osc: MockOscillatorNode): boolean {
  const startHz = getOscStartHz(osc);
  const endHz = getOscEndHz(osc);
  const peak = getVoicePeakGain(osc);
  return (
    osc.type === 'sine' &&
    getVoiceFilter(osc) === null &&
    Math.abs(startHz - 46) < 1e-4 &&
    endHz !== null &&
    Math.abs(endHz - 32) < 1e-4 &&
    peak <= 0.045 + 1e-9
  );
}

function isBunkerHeartbeatOsc(osc: MockOscillatorNode): boolean {
  return isHeartbeatLubOsc(osc) || isHeartbeatDubOsc(osc);
}

function isRedlineShimmerOsc(osc: MockOscillatorNode): boolean {
  const filter = getVoiceFilter(osc);
  const startHz = getOscStartHz(osc);
  const peakGain = getVoicePeakGain(osc);
  return (
    osc.type === 'triangle' &&
    filter !== null &&
    filter.type === 'bandpass' &&
    startHz >= 440 - 1e-6 &&
    peakGain <= 0.042 + 1e-9
  );
}

interface OscSignature {
  readonly type: OscillatorType;
  readonly startHz: number;
  readonly endHz: number | null;
  readonly peakGain: number;
  readonly startedAt: number | null;
  readonly filterType: BiquadFilterType | null;
  readonly pan: number | null;
}

function snapshotOscillators(ctx: MockCriticalAudioContext): OscSignature[] {
  return ctx.oscillators.map((osc) => ({
    type: osc.type,
    startHz: Number(getOscStartHz(osc).toFixed(4)),
    endHz: getOscEndHz(osc) !== null ? Number(getOscEndHz(osc)!.toFixed(4)) : null,
    peakGain: Number(getVoicePeakGain(osc).toFixed(6)),
    startedAt: osc.startedAt !== null ? Number(osc.startedAt.toFixed(6)) : null,
    filterType: getVoiceFilter(osc)?.type ?? null,
    pan: getVoicePanner(osc)?.pan.value ?? null,
  }));
}

function buildVoiceMultisetKey(osc: MockOscillatorNode): string {
  const startHz = Number(getOscStartHz(osc).toFixed(3));
  const endHz = getOscEndHz(osc) !== null ? Number(getOscEndHz(osc)!.toFixed(3)) : null;
  const peakGain = Number(getVoicePeakGain(osc).toFixed(5));
  const filterType = getVoiceFilter(osc)?.type ?? null;
  return `${osc.type}|${startHz}|${endHz}|${peakGain}|${filterType}`;
}

function assertAllVoiceEnvelopesValid(ctx: MockCriticalAudioContext): void {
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
  spawnBunkerHeartbeatAccent(step: number, time: number, stepDur: number): void;
}

const ALL_BOSS_CASES: ReadonlyArray<{
  readonly id: TidebringerId;
  readonly tide: number;
  readonly form: 1 | 2 | 3;
  readonly baseBpm: number;
  readonly baseFilterHz: number;
}> = [
  { id: 'tidebringer-ironspine', tide: 5, form: 1, baseBpm: 118, baseFilterHz: 950 },
  { id: 'tidebringer-ironspine', tide: 5, form: 2, baseBpm: 124, baseFilterHz: 1550 },
  { id: 'tidebringer-ironspine', tide: 5, form: 3, baseBpm: 132, baseFilterHz: 2300 },
  { id: 'tidebringer-veilcaster', tide: 10, form: 1, baseBpm: 122, baseFilterHz: 1150 },
  { id: 'tidebringer-veilcaster', tide: 10, form: 2, baseBpm: 128, baseFilterHz: 1850 },
  { id: 'tidebringer-veilcaster', tide: 10, form: 3, baseBpm: 136, baseFilterHz: 2650 },
  { id: 'tidebringer-breachfang', tide: 15, form: 1, baseBpm: 132, baseFilterHz: 1250 },
  { id: 'tidebringer-breachfang', tide: 15, form: 2, baseBpm: 140, baseFilterHz: 2000 },
  { id: 'tidebringer-breachfang', tide: 15, form: 3, baseBpm: 148, baseFilterHz: 2850 },
  { id: 'tidebringer-ashencrown', tide: 20, form: 1, baseBpm: 126, baseFilterHz: 1200 },
  { id: 'tidebringer-ashencrown', tide: 20, form: 2, baseBpm: 136, baseFilterHz: 2150 },
  { id: 'tidebringer-ashencrown', tide: 20, form: 3, baseBpm: 146, baseFilterHz: 3200 },
];

describe('M5.9-A: Bunker Critical-HP Adaptive Music Urgency & Sub-Heartbeat Layer', () => {
  describe('1. Backward compatibility (bunkerCritical omitted vs false)', () => {
    it('produces 100% bit-identical BPM, filter cutoff, oscillators, noise voices, and panners when bunkerCritical is omitted vs false', () => {
      const scenarios: ReadonlyArray<{ readonly name: string; readonly state: Partial<MusicStateInput> }> = [
        { name: 'combat L1', state: { phase: 'combat', tide: 2, combatIntensity: 0.15 } },
        { name: 'combat L2', state: { phase: 'combat', tide: 7, combatIntensity: 0.5 } },
        { name: 'combat L3', state: { phase: 'combat', tide: 16, combatIntensity: 0.9 } },
        {
          name: 'boss ironspine F2',
          state: { phase: 'combat', tide: 5, activeBossId: 'tidebringer-ironspine', activeBossForm: 2 },
        },
        {
          name: 'boss veilcaster F3',
          state: { phase: 'combat', tide: 10, activeBossId: 'tidebringer-veilcaster', activeBossForm: 3 },
        },
        {
          name: 'boss breachfang F2',
          state: { phase: 'combat', tide: 15, activeBossId: 'tidebringer-breachfang', activeBossForm: 2 },
        },
        {
          name: 'boss ashencrown F3',
          state: { phase: 'combat', tide: 20, activeBossId: 'tidebringer-ashencrown', activeBossForm: 3 },
        },
      ];

      for (const sc of scenarios) {
        const hOmit = createHarness();
        const eOmit = new ProceduralMusicEngine({ musicVolume: 0.45, seed: 0x59a0 });
        expect(Object.prototype.hasOwnProperty.call(eOmit.getTelemetry(), 'spatialPanEnabled')).toBe(false);
        stepSimulation(
          eOmit,
          hOmit.ctx,
          hOmit.masterGain,
          hOmit.whiteBuf,
          hOmit.pinkBuf,
          makeBaselineState(sc.state),
          0,
          2.6,
        );
        expect(Object.prototype.hasOwnProperty.call(eOmit.getTelemetry(), 'spatialPanEnabled')).toBe(true);

        const hFalse = createHarness();
        const eFalse = new ProceduralMusicEngine({ musicVolume: 0.45, seed: 0x59a0 });
        stepSimulation(
          eFalse,
          hFalse.ctx,
          hFalse.masterGain,
          hFalse.whiteBuf,
          hFalse.pinkBuf,
          makeBaselineState({ ...sc.state, bunkerCritical: false }),
          0,
          2.6,
        );

        expect(eFalse.getTelemetry().bpm, `${sc.name}: bpm`).toBe(eOmit.getTelemetry().bpm);
        expect(
          getLastScheduledValue(hFalse.ctx.filters[0]!.frequency),
          `${sc.name}: filter cutoff`,
        ).toBe(getLastScheduledValue(hOmit.ctx.filters[0]!.frequency));
        expect(snapshotOscillators(hFalse.ctx), `${sc.name}: oscillators`).toEqual(
          snapshotOscillators(hOmit.ctx),
        );
        expect(hFalse.ctx.bufferSources.length, `${sc.name}: noise voices`).toBe(
          hOmit.ctx.bufferSources.length,
        );
        expect(
          hFalse.ctx.panners.map((p) => p.pan.value),
          `${sc.name}: panners`,
        ).toEqual(hOmit.ctx.panners.map((p) => p.pan.value));
        expect(hOmit.ctx.oscillators.filter(isBunkerHeartbeatOsc).length, `${sc.name}: zero heartbeats`).toBe(0);
        expect(hOmit.ctx.violations).toEqual([]);
        expect(hFalse.ctx.violations).toEqual([]);

        eOmit.dispose();
        eFalse.dispose();
      }
    });
  });

  describe('2. Exact +4% BPM urgency lift (combat tides & all 4 bosses x 3 forms, clamped <= 180, clean baseline return)', () => {
    it('lifts combat BPM by exact +4% across tides (clamped <= 180), shortens step spacing proportionally, and cleanly returns to baseline', () => {
      const tides = [1, 5, 10, 15, 20];
      for (const tide of tides) {
        const expectedBaseBpm = 108 + ((tide - 1) / 19) * 16;
        const expectedCritBpm = Math.min(180, expectedBaseBpm * 1.04);

        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.45, seed: 0x59a1 });

        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeBaselineState({ phase: 'combat', tide, combatIntensity: 0.4, bunkerCritical: false }),
          0,
        );
        expect(engine.getTelemetry().bpm, `tide ${tide} base`).toBeCloseTo(expectedBaseBpm, 6);

        ctx.currentTime = 0.25;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeBaselineState({ phase: 'combat', tide, combatIntensity: 0.4, bunkerCritical: true }),
          0.25,
        );
        const critBpm = engine.getTelemetry().bpm;
        expect(critBpm, `tide ${tide} critical`).toBeCloseTo(expectedCritBpm, 6);
        expect(critBpm, `tide ${tide} <= 180`).toBeLessThanOrEqual(180);

        // Return cleanly to baseline BPM when bunkerCritical becomes false
        ctx.currentTime = 0.5;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeBaselineState({ phase: 'combat', tide, combatIntensity: 0.4, bunkerCritical: false }),
          0.5,
        );
        expect(engine.getTelemetry().bpm, `tide ${tide} recovered`).toBeCloseTo(expectedBaseBpm, 6);
        expect(ctx.violations).toEqual([]);
        engine.dispose();
      }

      // Verify actual sequencer step timing reflects +4% BPM lift (stepDur = 60 / (baseBpm * 1.04) / 4)
      const hStep = createHarness();
      const eStep = new ProceduralMusicEngine({ musicVolume: 0.45, seed: 0x59a2 });
      stepSimulation(
        eStep,
        hStep.ctx,
        hStep.masterGain,
        hStep.whiteBuf,
        hStep.pinkBuf,
        makeBaselineState({ phase: 'combat', tide: 1, combatIntensity: 0.2, bunkerCritical: true }),
        0,
        4.4,
      );
      const expectedStepDur = 60 / (108 * 1.04) / 4;
      const lubs = hStep.ctx.oscillators.filter(isHeartbeatLubOsc);
      const dubs = hStep.ctx.oscillators.filter(isHeartbeatDubOsc);
      expect(lubs.length).toBeGreaterThanOrEqual(2);
      expect(dubs.length).toBeGreaterThanOrEqual(2);
      expect(dubs[0]!.startedAt! - lubs[0]!.startedAt!).toBeCloseTo(3 * expectedStepDur, 5);
      expect(lubs[1]!.startedAt! - lubs[0]!.startedAt!).toBeCloseTo(16 * expectedStepDur, 5);
      expect(hStep.ctx.violations).toEqual([]);
      eStep.dispose();
    });

    it('lifts BPM by exact +4% across all 4 Tidebringer bosses x 3 forms (clamped <= 180) and cleanly returns to baseline', () => {
      for (const c of ALL_BOSS_CASES) {
        const expectedCritBpm = Math.min(180, c.baseBpm * 1.04);
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.45, seed: 0x59a3 });

        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeBaselineState({
            phase: 'combat',
            tide: c.tide,
            activeBossId: c.id,
            activeBossForm: c.form,
            bunkerCritical: false,
          }),
          0,
        );
        expect(engine.getTelemetry().bpm, `${c.id} F${c.form} base`).toBeCloseTo(c.baseBpm, 6);

        ctx.currentTime = 0.25;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeBaselineState({
            phase: 'combat',
            tide: c.tide,
            activeBossId: c.id,
            activeBossForm: c.form,
            bunkerCritical: true,
          }),
          0.25,
        );
        const critBpm = engine.getTelemetry().bpm;
        expect(critBpm, `${c.id} F${c.form} critical`).toBeCloseTo(expectedCritBpm, 6);
        expect(critBpm, `${c.id} F${c.form} <= 180`).toBeLessThanOrEqual(180);

        ctx.currentTime = 0.5;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeBaselineState({
            phase: 'combat',
            tide: c.tide,
            activeBossId: c.id,
            activeBossForm: c.form,
            bunkerCritical: false,
          }),
          0.5,
        );
        expect(engine.getTelemetry().bpm, `${c.id} F${c.form} recovered`).toBeCloseTo(c.baseBpm, 6);
        expect(ctx.violations).toEqual([]);
        engine.dispose();
      }
    });
  });

  describe('3. Rhythmic mono sub-heartbeat undertone (lub step 0, dub step 3, strictly 0 StereoPannerNode)', () => {
    it('spawns exact lub (52->34Hz, <=0.042) on step 0 and dub (46->32Hz, <=0.034) on step 3 in combat with 0 StereoPannerNode even when spatialPanEnabled = true', () => {
      const stateCrit = makeBaselineState({
        phase: 'combat',
        tide: 8,
        combatIntensity: 0.55,
        bunkerCritical: true,
      });

      const hCrit = createHarness();
      const eCrit = new ProceduralMusicEngine({ musicVolume: 0.45, spatialPanEnabled: true, seed: 0x59a4 });
      stepSimulation(eCrit, hCrit.ctx, hCrit.masterGain, hCrit.whiteBuf, hCrit.pinkBuf, stateCrit, 0, 4.4);

      const expectedBpm = Math.min(180, (108 + (7 / 19) * 16) * 1.04);
      const expectedStepDur = 60 / expectedBpm / 4;
      const expectedLubDur = Math.min(0.11, expectedStepDur * 0.82);
      const expectedDubDur = Math.min(0.095, expectedStepDur * 0.72);

      const lubs = hCrit.ctx.oscillators.filter(isHeartbeatLubOsc);
      const dubs = hCrit.ctx.oscillators.filter(isHeartbeatDubOsc);
      expect(lubs.length).toBeGreaterThanOrEqual(2);
      expect(dubs.length).toBeGreaterThanOrEqual(2);
      expect(hCrit.ctx.panners.length).toBeGreaterThan(0); // Hats still pan stereo!

      for (const osc of lubs) {
        expect(osc.type).toBe('sine');
        expect(getVoiceFilter(osc)).toBeNull();
        expect(getOscStartHz(osc)).toBeCloseTo(52, 4);
        expect(getOscEndHz(osc)).toBeCloseTo(34, 4);
        expect(getVoicePeakGain(osc)).toBeCloseTo(0.042, 6);
        expect(getVoicePeakGain(osc)).toBeLessThanOrEqual(0.042 + 1e-9);
        expect(getVoiceAttackSec(osc)).toBeCloseTo(0.004, 5);
        expect(getVoiceSustainSec(osc)).toBeCloseTo(0.012, 5);
        expect(getVoiceDurationSec(osc)).toBeCloseTo(expectedLubDur, 5);
        // Strictly MONO: 0 StereoPannerNode allocated, gain connects directly to musicFilter
        expect(getVoicePanner(osc)).toBeNull();
        expect(getVoiceGain(osc)?.connections).toContain(hCrit.ctx.filters[0]!);
      }

      for (const osc of dubs) {
        expect(osc.type).toBe('sine');
        expect(getVoiceFilter(osc)).toBeNull();
        expect(getOscStartHz(osc)).toBeCloseTo(46, 4);
        expect(getOscEndHz(osc)).toBeCloseTo(32, 4);
        expect(getVoicePeakGain(osc)).toBeCloseTo(0.034, 6);
        expect(getVoicePeakGain(osc)).toBeLessThanOrEqual(0.034 + 1e-9);
        expect(getVoiceAttackSec(osc)).toBeCloseTo(0.004, 5);
        expect(getVoiceSustainSec(osc)).toBeCloseTo(0.008, 5);
        expect(getVoiceDurationSec(osc)).toBeCloseTo(expectedDubDur, 5);
        // Strictly MONO: 0 StereoPannerNode allocated, gain connects directly to musicFilter
        expect(getVoicePanner(osc)).toBeNull();
        expect(getVoiceGain(osc)?.connections).toContain(hCrit.ctx.filters[0]!);
      }

      // Exact rhythmic alignment: dub follows lub by 3 steps; next lub follows by 16 steps
      for (let i = 0; i < Math.min(lubs.length, dubs.length); i += 1) {
        expect(dubs[i]!.startedAt! - lubs[i]!.startedAt!).toBeCloseTo(3 * expectedStepDur, 5);
      }
      for (let i = 1; i < lubs.length; i += 1) {
        expect(lubs[i]!.startedAt! - lubs[i - 1]!.startedAt!).toBeCloseTo(16 * expectedStepDur, 5);
      }

      // Deterministic reproducibility across identical seeds
      const hDet = createHarness();
      const eDet = new ProceduralMusicEngine({ musicVolume: 0.45, spatialPanEnabled: true, seed: 0x59a4 });
      stepSimulation(eDet, hDet.ctx, hDet.masterGain, hDet.whiteBuf, hDet.pinkBuf, stateCrit, 0, 4.4);
      expect(snapshotOscillators(hDet.ctx)).toEqual(snapshotOscillators(hCrit.ctx));
      expect(hCrit.ctx.violations).toEqual([]);

      eCrit.dispose();
      eDet.dispose();
    });

    it('spawns exact mono lub (step 0) & dub (step 3) sub-heartbeat accents across all 4 Tidebringer bosses x 3 forms with 0 StereoPannerNode on heartbeats', () => {
      for (const c of ALL_BOSS_CASES) {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.45, spatialPanEnabled: true, seed: 0x59a5 });
        stepSimulation(
          engine,
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeBaselineState({
            phase: 'combat',
            tide: c.tide,
            activeBossId: c.id,
            activeBossForm: c.form,
            bunkerCritical: true,
          }),
          0,
          3.6,
        );

        const expectedBpm = Math.min(180, c.baseBpm * 1.04);
        const expectedStepDur = 60 / expectedBpm / 4;
        const expectedLubDur = Math.min(0.11, expectedStepDur * 0.82);
        const expectedDubDur = Math.min(0.095, expectedStepDur * 0.72);

        const lubs = ctx.oscillators.filter(isHeartbeatLubOsc);
        const dubs = ctx.oscillators.filter(isHeartbeatDubOsc);
        expect(lubs.length, `${c.id} F${c.form} lubs`).toBeGreaterThanOrEqual(1);
        expect(dubs.length, `${c.id} F${c.form} dubs`).toBeGreaterThanOrEqual(1);

        for (const osc of lubs) {
          expect(getOscStartHz(osc)).toBeCloseTo(52, 4);
          expect(getOscEndHz(osc)).toBeCloseTo(34, 4);
          expect(getVoicePeakGain(osc)).toBeCloseTo(0.042, 6);
          expect(getVoiceDurationSec(osc)).toBeCloseTo(expectedLubDur, 5);
          expect(getVoicePanner(osc), `${c.id} F${c.form} lub mono`).toBeNull();
        }
        for (const osc of dubs) {
          expect(getOscStartHz(osc)).toBeCloseTo(46, 4);
          expect(getOscEndHz(osc)).toBeCloseTo(32, 4);
          expect(getVoicePeakGain(osc)).toBeCloseTo(0.034, 6);
          expect(getVoiceDurationSec(osc)).toBeCloseTo(expectedDubDur, 5);
          expect(getVoicePanner(osc), `${c.id} F${c.form} dub mono`).toBeNull();
        }
        expect(ctx.violations, `${c.id} F${c.form}`).toEqual([]);
        engine.dispose();
      }
    });

    it('handles defensive boundaries on direct spawnBunkerHeartbeatAccent calls (non-0/3 steps, non-finite stepDur)', () => {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.45, spatialPanEnabled: true });
      expect(engine.attachGraphIfNeeded(ctx, masterGain, whiteBuf, pinkBuf, 1.0)).toBe(true);
      const spawner = engine as unknown as InternalVoiceSpawners;

      // Non-lub/dub steps spawn nothing
      spawner.spawnBunkerHeartbeatAccent(1, 1.0, 0.125);
      spawner.spawnBunkerHeartbeatAccent(6, 1.0, 0.125);
      spawner.spawnBunkerHeartbeatAccent(14, 1.0, 0.125);
      expect(ctx.oscillators.length).toBe(0);

      // Non-finite or non-positive stepDur falls back cleanly with 0 violations and 0 panners
      spawner.spawnBunkerHeartbeatAccent(0, 1.0, Number.NaN);
      spawner.spawnBunkerHeartbeatAccent(3, 1.2, -0.5);
      expect(ctx.oscillators.length).toBe(2);
      expect(isHeartbeatLubOsc(ctx.oscillators[0]!)).toBe(true);
      expect(isHeartbeatDubOsc(ctx.oscillators[1]!)).toBe(true);
      expect(ctx.panners.length).toBe(0);
      expect(ctx.violations).toEqual([]);
      assertAllVoiceEnvelopesValid(ctx);
      engine.dispose();
    });
  });

  describe('4. Strict headroom guard & zero voice theft (MAX_MUSIC_VOICES = 8)', () => {
    it('never steals any existing voice when all 8 voice slots are full (A/B protected cap + direct priority-1 guard + live Combat L3 & Boss F3 survival)', () => {
      // A/B verification: fill all 8 slots with priority-4 sustained voices, run combat with
      // bunkerCritical=false vs true -> ZERO extra disconnects on protectedOscs and ZERO heartbeats spawned
      const runProtectedCapCase = (critical: boolean) => {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.45, seed: 0x59ab });
        expect(engine.attachGraphIfNeeded(ctx, masterGain, whiteBuf, pinkBuf, 0)).toBe(true);
        const spawner = engine as unknown as InternalVoiceSpawners;

        const protectedOscs: MockOscillatorNode[] = [];
        for (let i = 0; i < MAX_MUSIC_VOICES; i += 1) {
          const before = ctx.oscillators.length;
          spawner.spawnToneVoice('sine', 73.4, undefined, 0, 5.0, 0.01, 2.0, 0.09, 4);
          protectedOscs.push(ctx.oscillators[before]!);
        }
        expect(engine.getTelemetry().activeMusicVoices).toBe(MAX_MUSIC_VOICES);

        stepSimulation(
          engine,
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeBaselineState({
            phase: 'combat',
            tide: 4,
            combatIntensity: 0.2,
            bunkerCritical: critical,
          }),
          0.04,
          2.0,
        );

        const disconnects = protectedOscs.map((osc) => osc.disconnectCount);
        const heartbeats = ctx.oscillators.slice(MAX_MUSIC_VOICES).filter(isBunkerHeartbeatOsc).length;
        const activeCount = engine.getTelemetry().activeMusicVoices;
        const violations = [...ctx.violations];
        engine.dispose();
        return { disconnects, heartbeats, activeCount, violations };
      };

      const baseProtected = runProtectedCapCase(false);
      const critProtected = runProtectedCapCase(true);
      expect(critProtected.activeCount).toBeLessThanOrEqual(MAX_MUSIC_VOICES);
      expect(critProtected.heartbeats).toBe(0);
      expect(critProtected.disconnects).toEqual(baseProtected.disconnects);
      expect(critProtected.violations).toEqual([]);

      // Direct headroom guard: even when all 8 slots hold priority-1 voices,
      // spawnBunkerHeartbeatAccent refuses to preempt any voice (0 new oscillators, 0 disconnects)
      const hP1 = createHarness();
      const eP1 = new ProceduralMusicEngine({ musicVolume: 0.45 });
      expect(eP1.attachGraphIfNeeded(hP1.ctx, hP1.masterGain, hP1.whiteBuf, hP1.pinkBuf, 0)).toBe(true);
      const spawnerP1 = eP1 as unknown as InternalVoiceSpawners;
      const p1Voices: MockOscillatorNode[] = [];
      for (let i = 0; i < MAX_MUSIC_VOICES; i += 1) {
        const before = hP1.ctx.oscillators.length;
        spawnerP1.spawnToneVoice('triangle', 330, undefined, 0, 5.0, 0.01, 2.0, 0.04, 1);
        p1Voices.push(hP1.ctx.oscillators[before]!);
      }
      expect(eP1.getTelemetry().activeMusicVoices).toBe(MAX_MUSIC_VOICES);
      spawnerP1.spawnBunkerHeartbeatAccent(0, 0.05, 0.125);
      spawnerP1.spawnBunkerHeartbeatAccent(3, 0.425, 0.125);
      expect(hP1.ctx.oscillators.length).toBe(MAX_MUSIC_VOICES);
      expect(eP1.getTelemetry().activeMusicVoices).toBe(MAX_MUSIC_VOICES);
      for (const v of p1Voices) {
        expect(v.disconnectCount).toBe(0);
      }
      expect(hP1.ctx.violations).toEqual([]);
      eP1.dispose();

      // Live Combat L3 & Boss F3 survival: over an identical 2-bar musical span (32 steps),
      // every primary oscillator AND every percussion bufferSource still spawns with ZERO voice theft
      const liveCases: ReadonlyArray<{
        readonly name: string;
        readonly state: Partial<MusicStateInput>;
        readonly baseBpm: number;
      }> = [
        {
          name: 'Combat L3',
          state: { phase: 'combat', tide: 16, combatIntensity: 0.9 },
          baseBpm: 108 + (15 / 19) * 16,
        },
        {
          name: 'Ironspine F3',
          state: { phase: 'combat', tide: 5, activeBossId: 'tidebringer-ironspine', activeBossForm: 3 },
          baseBpm: 132,
        },
        {
          name: 'Veilcaster F3',
          state: { phase: 'combat', tide: 10, activeBossId: 'tidebringer-veilcaster', activeBossForm: 3 },
          baseBpm: 136,
        },
        {
          name: 'Breachfang F3',
          state: { phase: 'combat', tide: 15, activeBossId: 'tidebringer-breachfang', activeBossForm: 3 },
          baseBpm: 148,
        },
        {
          name: 'Ashencrown F3',
          state: { phase: 'combat', tide: 20, activeBossId: 'tidebringer-ashencrown', activeBossForm: 3 },
          baseBpm: 146,
        },
      ];

      for (const lc of liveCases) {
        // Compute exact wall-clock window that schedules 32 steps (step 0..31) under each BPM
        // First step anchors at t = 0.02, lookahead = 0.12 -> step 31 fires when nextStepTime < now + 0.12
        const baseStepDur = 60 / lc.baseBpm / 4;
        const critStepDur = 60 / Math.min(180, lc.baseBpm * 1.04) / 4;
        const baseEndSec = 0.02 + 31.5 * baseStepDur - 0.12;
        const critEndSec = 0.02 + 31.5 * critStepDur - 0.12;

        const hBase = createHarness();
        const eBase = new ProceduralMusicEngine({ musicVolume: 0.45, seed: 0x59ac });
        stepSimulation(
          eBase,
          hBase.ctx,
          hBase.masterGain,
          hBase.whiteBuf,
          hBase.pinkBuf,
          makeBaselineState({ ...lc.state, bunkerCritical: false }),
          0,
          baseEndSec,
          0.02,
        );

        const hCrit = createHarness();
        const eCrit = new ProceduralMusicEngine({ musicVolume: 0.45, seed: 0x59ac });
        let t = 0;
        while (t <= critEndSec + 1e-9) {
          hCrit.ctx.currentTime = t;
          eCrit.update(
            hCrit.ctx,
            hCrit.masterGain,
            hCrit.whiteBuf,
            hCrit.pinkBuf,
            makeBaselineState({ ...lc.state, bunkerCritical: true }),
            t,
          );
          expect(eCrit.getTelemetry().activeMusicVoices, `${lc.name} cap`).toBeLessThanOrEqual(
            MAX_MUSIC_VOICES,
          );
          t += 0.02;
        }

        // Every baseline percussion bufferSource survives identically
        expect(hCrit.ctx.bufferSources.length, `${lc.name}: bufferSources survival`).toBe(
          hBase.ctx.bufferSources.length,
        );

        // Every baseline oscillator survives identically (compare non-heartbeat multiset)
        const baseKeys = hBase.ctx.oscillators.map(buildVoiceMultisetKey).sort();
        const critPrimaryKeys = hCrit.ctx.oscillators
          .filter((osc) => !isBunkerHeartbeatOsc(osc))
          .map(buildVoiceMultisetKey)
          .sort();
        expect(critPrimaryKeys, `${lc.name}: primary oscillators survival`).toEqual(baseKeys);

        // Heartbeat accents also spawned without stealing any primary voices
        const critHeartbeats = hCrit.ctx.oscillators.filter(isBunkerHeartbeatOsc);
        expect(critHeartbeats.length, `${lc.name}: heartbeats spawned`).toBeGreaterThanOrEqual(2);
        for (const hb of critHeartbeats) {
          expect(getVoicePanner(hb), `${lc.name}: heartbeat mono`).toBeNull();
        }
        expect(hCrit.ctx.violations, lc.name).toEqual([]);

        eBase.dispose();
        eCrit.dispose();
      }
    });

    it('[R5.11 Audit P1/P2] preserves primary percussion & heartbeat cadence under +16ms delayed onended and avoids double-stop/post-end gain churn on Ashencrown F3 lookahead', () => {
      // (a) +16ms realistic browser onended IPC delay on Ashencrown F3 (2 bars, dt=0.02s)
      const baseStepDur = 60 / 146 / 4;
      const critStepDur = 60 / (146 * 1.04) / 4;
      const baseEndSec = 0.02 + 31.5 * baseStepDur - 0.12;
      const critEndSec = 0.02 + 31.5 * critStepDur - 0.12;

      const hBase = createHarness();
      const eBase = new ProceduralMusicEngine({ musicVolume: 0.45, seed: 0x59ad });
      for (let t = 0; t <= baseEndSec + 1e-9; t += 0.02) {
        hBase.ctx.currentTime = t;
        hBase.ctx.flushDelayedOnEnded(t, 0.016);
        eBase.update(
          hBase.ctx,
          hBase.masterGain,
          hBase.whiteBuf,
          hBase.pinkBuf,
          makeBaselineState({
            phase: 'combat',
            tide: 20,
            activeBossId: 'tidebringer-ashencrown',
            activeBossForm: 3,
            bunkerCritical: false,
          }),
          t,
        );
      }

      const hCrit = createHarness();
      const eCrit = new ProceduralMusicEngine({ musicVolume: 0.45, seed: 0x59ad });
      for (let t = 0; t <= critEndSec + 1e-9; t += 0.02) {
        hCrit.ctx.currentTime = t;
        hCrit.ctx.flushDelayedOnEnded(t, 0.016);
        eCrit.update(
          hCrit.ctx,
          hCrit.masterGain,
          hCrit.whiteBuf,
          hCrit.pinkBuf,
          makeBaselineState({
            phase: 'combat',
            tide: 20,
            activeBossId: 'tidebringer-ashencrown',
            activeBossForm: 3,
            bunkerCritical: true,
          }),
          t,
        );
        expect(eCrit.getTelemetry().activeMusicVoices).toBeLessThanOrEqual(MAX_MUSIC_VOICES);
      }

      // Zero dropped ASHEN_F3_HAT primary percussion bufferSources
      expect(hCrit.ctx.bufferSources.length).toBe(hBase.ctx.bufferSources.length);
      const ashenHeartbeats = hCrit.ctx.oscillators.filter(isBunkerHeartbeatOsc);
      expect(ashenHeartbeats.length).toBeGreaterThanOrEqual(2);
      expect(hCrit.ctx.violations).toEqual([]);
      eBase.dispose();
      eCrit.dispose();

      // (b) +16ms realistic onended on Breachfang F3 + turretInRedline + bunkerCritical (3.6s, dt=0.03s)
      const hBreach = createHarness();
      const eBreach = new ProceduralMusicEngine({ musicVolume: 0.45, seed: 0x59ae });
      for (let t = 0; t <= 3.6 + 1e-9; t += 0.03) {
        hBreach.ctx.currentTime = t;
        hBreach.ctx.flushDelayedOnEnded(t, 0.016);
        eBreach.update(
          hBreach.ctx,
          hBreach.masterGain,
          hBreach.whiteBuf,
          hBreach.pinkBuf,
          makeBaselineState({
            phase: 'combat',
            tide: 15,
            activeBossId: 'tidebringer-breachfang',
            activeBossForm: 3,
            turretInRedline: true,
            bunkerCritical: true,
          }),
          t,
        );
        expect(eBreach.getTelemetry().activeMusicVoices).toBeLessThanOrEqual(MAX_MUSIC_VOICES);
      }
      expect(hBreach.ctx.oscillators.filter(isHeartbeatLubOsc).length).toBeGreaterThanOrEqual(1);
      expect(hBreach.ctx.oscillators.filter(isHeartbeatDubOsc).length).toBeGreaterThanOrEqual(1);
      expect(hBreach.ctx.oscillators.filter(isRedlineShimmerOsc).length).toBeGreaterThanOrEqual(2);
      expect(hBreach.ctx.violations).toEqual([]);
      eBreach.dispose();

      // (c) [Audit P2] Lookahead Ashencrown F3 step 0 lub vs step 1 hat at t=0:
      // lub finishes naturally BEFORE step 1 starts -> MUST NOT be double-stopped,
      // MUST NOT receive post-endTime AudioParam ops, and MUST NOT disconnect at t=0.
      const hLook = createHarness();
      const eLook = new ProceduralMusicEngine({ musicVolume: 0.45, seed: 0x59af });
      hLook.ctx.currentTime = 0;
      eLook.update(
        hLook.ctx,
        hLook.masterGain,
        hLook.whiteBuf,
        hLook.pinkBuf,
        makeBaselineState({
          phase: 'combat',
          tide: 20,
          activeBossId: 'tidebringer-ashencrown',
          activeBossForm: 3,
          bunkerCritical: true,
        }),
        0,
      );
      const step0Lubs = hLook.ctx.oscillators.filter(isHeartbeatLubOsc);
      expect(step0Lubs.length).toBe(1);
      const lubOsc = step0Lubs[0]!;
      expect(lubOsc.stopCount).toBe(1);
      expect(lubOsc.disconnectCount).toBe(0);
      const lubGain = getVoiceGain(lubOsc)!;
      const naturalEndSec = lubOsc.startedAt! + Math.min(0.11, critStepDur * 0.82);
      for (const op of lubGain.gain.ops) {
        expect(op.time).toBeLessThanOrEqual(naturalEndSec + 1e-6);
      }
      expect(hLook.ctx.violations).toEqual([]);
      eLook.dispose();
    });
  });

  describe('5. Composability with turretOverheated (independent) and turretInRedline (additive)', () => {
    it('remains active during turretOverheated (480Hz combat filter & 0.85x boss filter preserved while +4% BPM and mono heartbeat persist)', () => {
      // Combat with turretOverheated = true + bunkerCritical = true
      const hCombat = createHarness();
      const eCombat = new ProceduralMusicEngine({ musicVolume: 0.45, seed: 0x59ad });
      let t = stepSimulation(
        eCombat,
        hCombat.ctx,
        hCombat.masterGain,
        hCombat.whiteBuf,
        hCombat.pinkBuf,
        makeBaselineState({
          phase: 'combat',
          tide: 12,
          combatIntensity: 0.85,
          turretOverheated: true,
          bunkerCritical: true,
        }),
        0,
        3.2,
      );

      const expectedCombatBaseBpm = 108 + (11 / 19) * 16;
      expect(getLastScheduledValue(hCombat.ctx.filters[0]!.frequency)).toBeCloseTo(480, 1);
      expect(eCombat.getTelemetry().bpm).toBeCloseTo(expectedCombatBaseBpm * 1.04, 6);
      const combatLubs = hCombat.ctx.oscillators.filter(isHeartbeatLubOsc);
      const combatDubs = hCombat.ctx.oscillators.filter(isHeartbeatDubOsc);
      expect(combatLubs.length).toBeGreaterThanOrEqual(1);
      expect(combatDubs.length).toBeGreaterThanOrEqual(1);
      for (const hb of [...combatLubs, ...combatDubs]) {
        expect(getVoicePanner(hb)).toBeNull();
      }

      // Recover bunker while still overheated -> BPM returns to baseline, filter stays 480Hz, no new heartbeats
      const hbCountBeforeRecover = combatLubs.length + combatDubs.length;
      stepSimulation(
        eCombat,
        hCombat.ctx,
        hCombat.masterGain,
        hCombat.whiteBuf,
        hCombat.pinkBuf,
        makeBaselineState({
          phase: 'combat',
          tide: 12,
          combatIntensity: 0.85,
          turretOverheated: true,
          bunkerCritical: false,
        }),
        t,
        2.0,
      );
      expect(getLastScheduledValue(hCombat.ctx.filters[0]!.frequency)).toBeCloseTo(480, 1);
      expect(eCombat.getTelemetry().bpm).toBeCloseTo(expectedCombatBaseBpm, 6);
      expect(hCombat.ctx.oscillators.filter(isBunkerHeartbeatOsc).length).toBe(hbCountBeforeRecover);
      expect(hCombat.ctx.violations).toEqual([]);
      eCombat.dispose();

      // Boss with turretOverheated = true + bunkerCritical = true
      const hBoss = createHarness();
      const eBoss = new ProceduralMusicEngine({ musicVolume: 0.45, seed: 0x59ae });
      stepSimulation(
        eBoss,
        hBoss.ctx,
        hBoss.masterGain,
        hBoss.whiteBuf,
        hBoss.pinkBuf,
        makeBaselineState({
          phase: 'combat',
          tide: 5,
          activeBossId: 'tidebringer-ironspine',
          activeBossForm: 2,
          activeBossHpRatio: 1,
          turretOverheated: true,
          bunkerCritical: true,
        }),
        0,
        3.2,
      );
      expect(getLastScheduledValue(hBoss.ctx.filters[0]!.frequency)).toBeCloseTo(1550 * 0.85, 1);
      expect(eBoss.getTelemetry().bpm).toBeCloseTo(124 * 1.04, 6);
      expect(hBoss.ctx.oscillators.filter(isHeartbeatLubOsc).length).toBeGreaterThanOrEqual(1);
      expect(hBoss.ctx.oscillators.filter(isHeartbeatDubOsc).length).toBeGreaterThanOrEqual(1);
      expect(hBoss.ctx.violations).toEqual([]);
      eBoss.dispose();

      // Triple combo: turretOverheated + turretInRedline + bunkerCritical
      // Overheat overrides redline (480Hz filter, 0 shimmers), while bunkerCritical persists!
      const hTriple = createHarness();
      const eTriple = new ProceduralMusicEngine({ musicVolume: 0.45, seed: 0x59af });
      stepSimulation(
        eTriple,
        hTriple.ctx,
        hTriple.masterGain,
        hTriple.whiteBuf,
        hTriple.pinkBuf,
        makeBaselineState({
          phase: 'combat',
          tide: 10,
          combatIntensity: 0.75,
          turretOverheated: true,
          turretInRedline: true,
          bunkerCritical: true,
        }),
        0,
        3.0,
      );
      expect(getLastScheduledValue(hTriple.ctx.filters[0]!.frequency)).toBeCloseTo(480, 1);
      expect(eTriple.getTelemetry().bpm).toBeCloseTo((108 + (9 / 19) * 16) * 1.04, 6);
      expect(hTriple.ctx.oscillators.filter(isRedlineShimmerOsc).length).toBe(0);
      expect(hTriple.ctx.oscillators.filter(isBunkerHeartbeatOsc).length).toBeGreaterThanOrEqual(2);
      expect(hTriple.ctx.violations).toEqual([]);
      eTriple.dispose();
    });

    it('composes cleanly with turretInRedline (both stereo redline shimmers and mono sub-heartbeats coexist under MAX_MUSIC_VOICES = 8)', () => {
      const comboScenarios: ReadonlyArray<{
        readonly name: string;
        readonly state: Partial<MusicStateInput>;
        readonly expectedFilterHz: number;
        readonly expectedBpm: number;
      }> = [
        {
          name: 'combat L3 + redline + critical',
          state: {
            phase: 'combat',
            tide: 16,
            combatIntensity: 0.85,
            turretInRedline: true,
            bunkerCritical: true,
          },
          expectedFilterHz: (650 + 0.85 * 1550) * 1.14,
          expectedBpm: (108 + (15 / 19) * 16) * 1.04,
        },
        {
          name: 'boss breachfang F3 + redline + critical',
          state: {
            phase: 'combat',
            tide: 15,
            activeBossId: 'tidebringer-breachfang',
            activeBossForm: 3,
            activeBossHpRatio: 1,
            turretInRedline: true,
            bunkerCritical: true,
          },
          expectedFilterHz: 3200,
          expectedBpm: 148 * 1.04,
        },
      ];

      for (const sc of comboScenarios) {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.45, spatialPanEnabled: true, seed: 0x59b0 });
        let t = 0;
        while (t <= 3.6 + 1e-9) {
          ctx.currentTime = t;
          engine.update(ctx, masterGain, whiteBuf, pinkBuf, makeBaselineState(sc.state), t);
          expect(engine.getTelemetry().activeMusicVoices, sc.name).toBeLessThanOrEqual(MAX_MUSIC_VOICES);
          t += 0.03;
        }

        expect(getLastScheduledValue(ctx.filters[0]!.frequency), `${sc.name}: filter`).toBeCloseTo(
          sc.expectedFilterHz,
          1,
        );
        expect(engine.getTelemetry().bpm, `${sc.name}: bpm`).toBeCloseTo(sc.expectedBpm, 6);

        const shimmers = ctx.oscillators.filter(isRedlineShimmerOsc);
        const heartbeats = ctx.oscillators.filter(isBunkerHeartbeatOsc);
        expect(shimmers.length, `${sc.name}: redline shimmers`).toBeGreaterThanOrEqual(2);
        expect(heartbeats.length, `${sc.name}: bunker heartbeats`).toBeGreaterThanOrEqual(2);

        // Redline shimmers remain stereo panned while heartbeats remain strictly mono (0 panners)
        for (const s of shimmers) {
          expect(getVoicePanner(s), `${sc.name}: shimmer stereo`).not.toBeNull();
        }
        for (const hb of heartbeats) {
          expect(getVoicePanner(hb), `${sc.name}: heartbeat mono`).toBeNull();
        }
        expect(ctx.violations, sc.name).toEqual([]);
        assertAllVoiceEnvelopesValid(ctx);
        engine.dispose();
      }
    });
  });

  describe('6. Strict non-combat isolation (0 BPM shift, 0 extra voices, 0 extra nodes)', () => {
    it('completely ignores bunkerCritical across armory, intermission, upgrade, boss_warning, climax_outro, victory, defeat, and silent modes', () => {
      const nonCombatScenarios: ReadonlyArray<{
        readonly name: string;
        readonly state: Partial<MusicStateInput>;
        readonly durationSec: number;
      }> = [
        { name: 'armory', state: { armoryOpen: true, showcaseOpen: false }, durationSec: 2.2 },
        { name: 'armory showcase', state: { armoryOpen: true, showcaseOpen: true }, durationSec: 1.5 },
        { name: 'intermission', state: { phase: 'intermission' }, durationSec: 2.6 },
        { name: 'upgrade', state: { phase: 'upgrade' }, durationSec: 2.6 },
        {
          name: 'boss_warning',
          state: { phase: 'boss_intro', tide: 10, bossWarningActive: true, bossWarningProgress: 0.75 },
          durationSec: 2.0,
        },
        {
          name: 'climax_outro detonation',
          state: { phase: 'combat', tide: 20, climaxOutroAct: 'detonation' },
          durationSec: 1.0,
        },
        {
          name: 'climax_outro tide_recede',
          state: { phase: 'victory', tide: 20, climaxOutroAct: 'tide_recede' },
          durationSec: 3.0,
        },
        { name: 'victory', state: { phase: 'victory', tide: 20, climaxOutroAct: 'settlement' }, durationSec: 3.0 },
        { name: 'defeat', state: { phase: 'defeat', tide: 8 }, durationSec: 1.2 },
        { name: 'silent (tabHidden)', state: { phase: 'combat', tide: 12, tabHidden: true }, durationSec: 1.0 },
      ];

      for (const sc of nonCombatScenarios) {
        const hOff = createHarness();
        const eOff = new ProceduralMusicEngine({ musicVolume: 0.45, seed: 0x59b1 });
        stepSimulation(
          eOff,
          hOff.ctx,
          hOff.masterGain,
          hOff.whiteBuf,
          hOff.pinkBuf,
          makeBaselineState({ ...sc.state, bunkerCritical: false }),
          0,
          sc.durationSec,
        );

        const hOn = createHarness();
        const eOn = new ProceduralMusicEngine({ musicVolume: 0.45, seed: 0x59b1 });
        stepSimulation(
          eOn,
          hOn.ctx,
          hOn.masterGain,
          hOn.whiteBuf,
          hOn.pinkBuf,
          makeBaselineState({ ...sc.state, bunkerCritical: true }),
          0,
          sc.durationSec,
        );

        expect(eOn.getTelemetry().bpm, `${sc.name}: 0 BPM shift`).toBe(eOff.getTelemetry().bpm);
        expect(snapshotOscillators(hOn.ctx), `${sc.name}: oscillators identical`).toEqual(
          snapshotOscillators(hOff.ctx),
        );
        expect(hOn.ctx.oscillators.filter(isBunkerHeartbeatOsc).length, `${sc.name}: 0 heartbeats`).toBe(0);
        expect(hOn.ctx.bufferSources.length, `${sc.name}: bufferSources identical`).toBe(
          hOff.ctx.bufferSources.length,
        );
        expect(hOn.ctx.gains.length, `${sc.name}: gains identical`).toBe(hOff.ctx.gains.length);
        expect(hOn.ctx.filters.length, `${sc.name}: filters identical`).toBe(hOff.ctx.filters.length);
        expect(hOn.ctx.panners.length, `${sc.name}: panners identical`).toBe(hOff.ctx.panners.length);
        expect(hOn.ctx.violations, sc.name).toEqual([]);

        eOff.dispose();
        eOn.dispose();
      }
    });
  });

  describe('7. ADR exponential-ramp iron law, low-SR 8kHz/4kHz safety, 100% node disconnect & hard static hygiene', () => {
    it('enforces ADR iron law, MAX_MUSIC_VOICES <= 8, mono-bass discipline, and 100% disconnect across full bunker-critical stress session', () => {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.45, seed: 0x59b2 });
      const bosses: readonly TidebringerId[] = [
        'tidebringer-ironspine',
        'tidebringer-veilcaster',
        'tidebringer-breachfang',
        'tidebringer-ashencrown',
      ];

      const sequence: readonly MusicStateInput[] = [
        makeBaselineState({ phase: 'combat', tide: 2, combatIntensity: 0.2, bunkerCritical: true }),
        makeBaselineState({ phase: 'combat', tide: 9, combatIntensity: 0.55, bunkerCritical: true }),
        makeBaselineState({
          phase: 'combat',
          tide: 16,
          combatIntensity: 0.9,
          turretInRedline: true,
          bunkerCritical: true,
        }),
        makeBaselineState({
          phase: 'combat',
          tide: 16,
          combatIntensity: 0.9,
          turretOverheated: true,
          bunkerCritical: true,
        }),
        ...bosses.flatMap((bossId) =>
          ([1, 2, 3] as const).map((form) =>
            makeBaselineState({
              phase: 'combat',
              tide: 20,
              activeBossId: bossId,
              activeBossForm: form,
              activeBossHpRatio: 0.35,
              bunkerCritical: true,
            }),
          ),
        ),
      ];

      let t = 0;
      let peakActive = 0;
      for (const st of sequence) {
        const end = t + 1.2;
        while (t <= end + 1e-9) {
          ctx.currentTime = t;
          engine.update(ctx, masterGain, whiteBuf, pinkBuf, st, t);
          const active = engine.getTelemetry().activeMusicVoices;
          if (active > peakActive) {
            peakActive = active;
          }
          expect(active).toBeLessThanOrEqual(MAX_MUSIC_VOICES);
          t += 0.03;
        }
      }

      expect(peakActive).toBeGreaterThan(0);
      expect(peakActive).toBeLessThanOrEqual(MAX_MUSIC_VOICES);
      expect(ctx.createBufferCalls).toBe(0);
      expect(ctx.oscillators.filter(isBunkerHeartbeatOsc).length).toBeGreaterThan(10);
      expect(ctx.violations).toEqual([]);
      assertAllVoiceEnvelopesValid(ctx);

      // Mono-bass invariant: zero < 180Hz oscillator (including all heartbeats) may allocate a panner
      for (const osc of ctx.oscillators) {
        if (getOscStartHz(osc) < 180) {
          expect(getVoicePanner(osc)).toBeNull();
        }
      }

      for (const osc of ctx.oscillators) {
        osc.triggerEnded();
      }
      for (const src of ctx.bufferSources) {
        src.triggerEnded();
      }
      expect(engine.getTelemetry().activeMusicVoices).toBe(0);

      engine.dispose();
      for (const osc of ctx.oscillators) {
        expect(osc.disconnectCount).toBeGreaterThanOrEqual(1);
      }
      for (const src of ctx.bufferSources) {
        expect(src.disconnectCount).toBeGreaterThanOrEqual(1);
      }
      for (const g of ctx.gains) {
        expect(g.disconnectCount).toBeGreaterThanOrEqual(1);
      }
      for (const f of ctx.filters) {
        expect(f.disconnectCount).toBeGreaterThanOrEqual(1);
      }
      for (const p of ctx.panners) {
        expect(p.disconnectCount).toBeGreaterThanOrEqual(1);
      }
    });

    it('strictly obeys Nyquist ceiling and ADR laws at low sample rates (8000Hz and 4000Hz) with bunkerCritical active', () => {
      for (const sampleRate of [8000, 4000]) {
        const maxNyquistSafe = sampleRate * 0.45;
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness(sampleRate);
        const engine = new ProceduralMusicEngine({ musicVolume: 0.45, seed: 0x59b3 });

        let t = stepSimulation(
          engine,
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeBaselineState({
            phase: 'combat',
            tide: 20,
            combatIntensity: 0.95,
            turretInRedline: true,
            bunkerCritical: true,
          }),
          0,
          2.4,
        );
        stepSimulation(
          engine,
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeBaselineState({
            phase: 'combat',
            tide: 20,
            activeBossId: 'tidebringer-breachfang',
            activeBossForm: 3,
            activeBossHpRatio: 0.2,
            turretInRedline: true,
            bunkerCritical: true,
          }),
          t,
          2.4,
        );

        const heartbeats = ctx.oscillators.filter(isBunkerHeartbeatOsc);
        expect(heartbeats.length, `sr=${sampleRate}: heartbeats spawned`).toBeGreaterThanOrEqual(2);
        for (const hb of heartbeats) {
          expect(getVoicePanner(hb), `sr=${sampleRate}: heartbeat mono`).toBeNull();
        }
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
              expect(op.value, `sr=${sampleRate} filter <= ${maxNyquistSafe}`).toBeLessThanOrEqual(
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

    it('cleanly disconnects 100% of bunker heartbeat nodes on mid-playback suspend(), reset(), and dispose()', () => {
      const actions: ReadonlyArray<{
        readonly name: string;
        readonly run: (engine: ProceduralMusicEngine, ctx: MockCriticalAudioContext, now: number) => void;
      }> = [
        {
          name: 'suspend() + prune',
          run: (engine, ctx, now) => {
            ctx.currentTime = now;
            engine.suspend(now);
            ctx.currentTime = now + 0.5;
            engine.getTelemetry();
          },
        },
        {
          name: 'reset() + prune',
          run: (engine, ctx, now) => {
            ctx.currentTime = now;
            engine.reset(false);
            ctx.currentTime = now + 0.5;
            engine.getTelemetry();
          },
        },
        {
          name: 'dispose()',
          run: (engine) => {
            engine.dispose();
          },
        },
      ];

      for (const action of actions) {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.45, seed: 0x59b4 });
        const t = stepSimulation(
          engine,
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeBaselineState({
            phase: 'combat',
            tide: 10,
            combatIntensity: 0.65,
            bunkerCritical: true,
          }),
          0,
          2.6,
        );
        const heartbeats = ctx.oscillators.filter(isBunkerHeartbeatOsc);
        expect(heartbeats.length, action.name).toBeGreaterThan(0);

        action.run(engine, ctx, t);

        for (const osc of heartbeats) {
          expect(osc.disconnectCount, `${action.name}: osc disconnected`).toBeGreaterThanOrEqual(1);
          expect(getVoiceGain(osc)!.disconnectCount, `${action.name}: gain disconnected`).toBeGreaterThanOrEqual(1);
          expect(getVoicePanner(osc), `${action.name}: zero panner`).toBeNull();
        }
        expect(ctx.violations, action.name).toEqual([]);
        engine.dispose();
      }
    });

    it('enforces all hard static hygiene invariants on src/audio/musicEngine.ts', () => {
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

      // Module-scope M5.9-A constants present
      expect(source.includes('BUNKER_CRITICAL_BPM_MULT = 1.04')).toBe(true);
      expect(source.includes('BUNKER_CRITICAL_MAX_BPM = 180')).toBe(true);
      expect(source.includes('BUNKER_HEARTBEAT_MAX_GAIN = 0.045')).toBe(true);
    });
  });
});
