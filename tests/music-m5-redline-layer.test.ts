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

  constructor(label: string, violations: string[]) {
    super();
    this.frequency = new MockAudioParam(`${label}.frequency`, 440, violations);
  }

  start(when = 0): void {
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

class MockRedlineAudioContext implements AudioContextLike {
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
  const ctx = new MockRedlineAudioContext(sampleRate, 'running', supportPan);
  const masterGain = new MockGainNode('master', ctx.violations);
  const whiteBuf = new MockAudioBuffer(1, sampleRate, sampleRate);
  const pinkBuf = new MockAudioBuffer(1, sampleRate, sampleRate);
  return { ctx, masterGain, whiteBuf, pinkBuf };
}

function stepSimulation(
  engine: ProceduralMusicEngine,
  ctx: MockRedlineAudioContext,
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
  readonly hz: number;
  readonly peakGain: number;
  readonly startedAt: number | null;
  readonly filterType: BiquadFilterType | null;
  readonly pan: number | null;
}

function snapshotOscillators(ctx: MockRedlineAudioContext): OscSignature[] {
  return ctx.oscillators.map((osc) => ({
    type: osc.type,
    hz: Number(getOscStartHz(osc).toFixed(4)),
    peakGain: Number(getVoicePeakGain(osc).toFixed(6)),
    startedAt: osc.startedAt !== null ? Number(osc.startedAt.toFixed(6)) : null,
    filterType: getVoiceFilter(osc)?.type ?? null,
    pan: getVoicePanner(osc)?.pan.value ?? null,
  }));
}

function diffExtraOscillators(
  baselineCtx: MockRedlineAudioContext,
  redlineCtx: MockRedlineAudioContext,
): MockOscillatorNode[] {
  const baselineCounts = new Map<string, number>();
  for (const sig of snapshotOscillators(baselineCtx)) {
    const key = `${sig.type}|${sig.hz}|${sig.peakGain}|${sig.startedAt}|${sig.filterType}`;
    baselineCounts.set(key, (baselineCounts.get(key) ?? 0) + 1);
  }
  const extras: MockOscillatorNode[] = [];
  for (const osc of redlineCtx.oscillators) {
    const key = `${osc.type}|${Number(getOscStartHz(osc).toFixed(4))}|${Number(getVoicePeakGain(osc).toFixed(6))}|${osc.startedAt !== null ? Number(osc.startedAt.toFixed(6)) : null}|${getVoiceFilter(osc)?.type ?? null}`;
    const count = baselineCounts.get(key) ?? 0;
    if (count > 0) {
      baselineCounts.set(key, count - 1);
    } else {
      extras.push(osc);
    }
  }
  return extras;
}

function assertAllVoiceEnvelopesValid(ctx: MockRedlineAudioContext): void {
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
  spawnRedlineHarmonicAccent(
    rootHz: number,
    step: number,
    bar: number,
    time: number,
    stepDur: number,
    peakGain: number,
    isBoss: boolean,
  ): void;
}

describe('M5.6-A: Redline Zone Micro-Dynamic Tension Harmonic Layer', () => {
  describe('1. Backward compatibility (omitted or false turretInRedline)', () => {
    it('produces 100% bit-identical filter cutoff, oscillators, noise voices, and panners when turretInRedline is omitted vs false', () => {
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
        const eOmit = new ProceduralMusicEngine({ musicVolume: 0.45, seed: 0x56a0 });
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

        const hFalse = createHarness();
        const eFalse = new ProceduralMusicEngine({ musicVolume: 0.45, seed: 0x56a0 });
        stepSimulation(
          eFalse,
          hFalse.ctx,
          hFalse.masterGain,
          hFalse.whiteBuf,
          hFalse.pinkBuf,
          makeBaselineState({ ...sc.state, turretInRedline: false }),
          0,
          2.6,
        );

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
        expect(hOmit.ctx.violations).toEqual([]);
        expect(hFalse.ctx.violations).toEqual([]);

        // Verify zero redline shimmer voices were spawned in combat baseline
        if (sc.state.activeBossId === undefined) {
          expect(hOmit.ctx.oscillators.filter(isRedlineShimmerOsc).length, sc.name).toBe(0);
        }

        eOmit.dispose();
        eFalse.dispose();
      }
    });
  });

  describe('2. Active redline filter brightness lift (+14%, clamped <= 3200Hz & Nyquist)', () => {
    it('lifts combat lowpass cutoff by +14% across intensity range and smoothly returns on redline exit', () => {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.45 });

      // Intensity 0: baseline 650Hz -> redline 650 * 1.14 = 741Hz
      engine.update(
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeBaselineState({ tide: 1, combatIntensity: 0, turretInRedline: false }),
        0,
      );
      const filter = ctx.filters[0]!;
      expect(getLastScheduledValue(filter.frequency)).toBeCloseTo(650, 1);

      ctx.currentTime = 0.25;
      engine.update(
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeBaselineState({ tide: 1, combatIntensity: 0, turretInRedline: true }),
        0.25,
      );
      expect(getLastScheduledValue(filter.frequency)).toBeCloseTo(650 * 1.14, 1);

      // Intensity 0.5: baseline 1425Hz -> redline 1425 * 1.14 = 1624.5Hz
      ctx.currentTime = 0.5;
      engine.update(
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeBaselineState({ tide: 8, combatIntensity: 0.5, turretInRedline: true }),
        0.5,
      );
      expect(getLastScheduledValue(filter.frequency)).toBeCloseTo(1425 * 1.14, 1);

      // Intensity 1.0: baseline 2200Hz -> redline 2200 * 1.14 = 2508Hz
      ctx.currentTime = 0.75;
      engine.update(
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeBaselineState({ tide: 20, combatIntensity: 1.0, turretInRedline: true }),
        0.75,
      );
      expect(getLastScheduledValue(filter.frequency)).toBeCloseTo(2200 * 1.14, 1);

      // Exit redline -> returns cleanly to baseline 2200Hz
      ctx.currentTime = 1.0;
      engine.update(
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeBaselineState({ tide: 20, combatIntensity: 1.0, turretInRedline: false }),
        1.0,
      );
      expect(getLastScheduledValue(filter.frequency)).toBeCloseTo(2200, 1);
      expect(ctx.violations).toEqual([]);
      engine.dispose();
    });

    it('initializes musicFilter directly to lifted +14% cutoff on cold-start redline and directly to 480Hz on cold-start overheat+redline', () => {
      const hColdRed = createHarness();
      const eColdRed = new ProceduralMusicEngine({ musicVolume: 0.45 });
      eColdRed.update(
        hColdRed.ctx,
        hColdRed.masterGain,
        hColdRed.whiteBuf,
        hColdRed.pinkBuf,
        makeBaselineState({ tide: 1, combatIntensity: 0, turretInRedline: true }),
        0,
      );
      expect(hColdRed.ctx.filters[0]!.frequency.ops[0]?.value).toBeCloseTo(650 * 1.14, 1);
      expect(hColdRed.ctx.violations).toEqual([]);
      eColdRed.dispose();

      const hColdOverheat = createHarness();
      const eColdOverheat = new ProceduralMusicEngine({ musicVolume: 0.45 });
      eColdOverheat.update(
        hColdOverheat.ctx,
        hColdOverheat.masterGain,
        hColdOverheat.whiteBuf,
        hColdOverheat.pinkBuf,
        makeBaselineState({
          tide: 10,
          combatIntensity: 0.8,
          turretInRedline: true,
          turretOverheated: true,
        }),
        0,
      );
      expect(hColdOverheat.ctx.filters[0]!.frequency.ops[0]?.value).toBeCloseTo(480, 1);
      expect(hColdOverheat.ctx.violations).toEqual([]);
      eColdOverheat.dispose();
    });

    it('lifts boss lowpass cutoff by +14% and clamps strictly <= 3200Hz on high-cutoff bosses (Breachfang F3 & Ashencrown F3)', () => {
      const cases: ReadonlyArray<{
        readonly bossId: TidebringerId;
        readonly form: 1 | 2 | 3;
        readonly baselineHz: number;
        readonly expectedRedlineHz: number;
      }> = [
        { bossId: 'tidebringer-ironspine', form: 1, baselineHz: 950, expectedRedlineHz: 950 * 1.14 },
        { bossId: 'tidebringer-veilcaster', form: 2, baselineHz: 1850, expectedRedlineHz: 1850 * 1.14 },
        { bossId: 'tidebringer-veilcaster', form: 3, baselineHz: 2650, expectedRedlineHz: 2650 * 1.14 },
        { bossId: 'tidebringer-breachfang', form: 3, baselineHz: 2850, expectedRedlineHz: 3200 },
        { bossId: 'tidebringer-ashencrown', form: 3, baselineHz: 3200, expectedRedlineHz: 3200 },
      ];

      for (const c of cases) {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.45 });

        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeBaselineState({
            phase: 'combat',
            tide: 20,
            activeBossId: c.bossId,
            activeBossForm: c.form,
            activeBossHpRatio: 1,
            turretInRedline: false,
          }),
          0,
        );
        const filter = ctx.filters[0]!;
        expect(getLastScheduledValue(filter.frequency), `${c.bossId} F${c.form} base`).toBeCloseTo(
          c.baselineHz,
          1,
        );

        ctx.currentTime = 0.25;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeBaselineState({
            phase: 'combat',
            tide: 20,
            activeBossId: c.bossId,
            activeBossForm: c.form,
            activeBossHpRatio: 1,
            turretInRedline: true,
          }),
          0.25,
        );
        const liftedHz = getLastScheduledValue(filter.frequency);
        expect(liftedHz, `${c.bossId} F${c.form} redline`).toBeCloseTo(c.expectedRedlineHz, 1);
        expect(liftedHz, `${c.bossId} F${c.form} <= 3200Hz`).toBeLessThanOrEqual(3200);
        expect(ctx.violations).toEqual([]);
        engine.dispose();
      }
    });

    it('strictly clamps redline filter cutoff and shimmer frequencies to Nyquist ceiling at 8000Hz and 4000Hz sample rates', () => {
      for (const sampleRate of [8000, 4000]) {
        const maxNyquistSafe = sampleRate * 0.45;
        const maxMainLowpass = Math.min(3200, maxNyquistSafe);
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness(sampleRate);
        const engine = new ProceduralMusicEngine({ musicVolume: 0.45 });

        let t = stepSimulation(
          engine,
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeBaselineState({
            phase: 'combat',
            tide: 20,
            combatIntensity: 1.0,
            turretInRedline: true,
          }),
          0,
          2.2,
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
          }),
          t,
          2.2,
        );

        const mainFilter = ctx.filters[0]!;
        for (const op of mainFilter.frequency.ops) {
          if (op.op !== 'cancelScheduledValues') {
            expect(op.value, `sr=${sampleRate} mainFilter <= ${maxMainLowpass}`).toBeLessThanOrEqual(
              maxMainLowpass + 1e-6,
            );
            expect(op.value).toBeGreaterThanOrEqual(20);
          }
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

        expect(ctx.violations).toEqual([]);
        assertAllVoiceEnvelopesValid(ctx);
        engine.dispose();
      }
    });
  });

  describe('3. Redline Ignition Tension Harmonic accents (Combat & Boss, stereo/mono, priority-1)', () => {
    it('spawns syncopated high filtered triangle shimmer accents (>= 440Hz, <= 0.042 peak, L/R stereo panned) in combat and obeys setSpatialPanEnabled(false)', () => {
      const stateBase = makeBaselineState({
        phase: 'combat',
        tide: 8,
        combatIntensity: 0.55,
        turretInRedline: false,
      });
      const stateRedline = makeBaselineState({
        phase: 'combat',
        tide: 8,
        combatIntensity: 0.55,
        turretInRedline: true,
      });

      const hBase = createHarness();
      const eBase = new ProceduralMusicEngine({ musicVolume: 0.45, seed: 0x56a1 });
      stepSimulation(eBase, hBase.ctx, hBase.masterGain, hBase.whiteBuf, hBase.pinkBuf, stateBase, 0, 4.2);

      const hRed = createHarness();
      const eRed = new ProceduralMusicEngine({ musicVolume: 0.45, seed: 0x56a1 });
      stepSimulation(eRed, hRed.ctx, hRed.masterGain, hRed.whiteBuf, hRed.pinkBuf, stateRedline, 0, 4.2);

      const extras = diffExtraOscillators(hBase.ctx, hRed.ctx);
      expect(extras.length).toBeGreaterThanOrEqual(4);

      const extraPans: number[] = [];
      const combatExpectedHz = [587.33, 698.46, 880.0];
      const seenCombatHz = new Set<number>();
      for (const osc of extras) {
        expect(osc.type).toBe('triangle');
        const filter = getVoiceFilter(osc);
        expect(filter).not.toBeNull();
        expect(filter!.type).toBe('bandpass');
        expect(filter!.Q.value).toBeCloseTo(2.2, 2);
        const hz = getOscStartHz(osc);
        expect(hz).toBeGreaterThanOrEqual(440);
        const matchedCombat = combatExpectedHz.find((target) => Math.abs(hz - target) < 0.05);
        expect(matchedCombat, `combat shimmer hz=${hz} matches D5/F5/A5`).toBeDefined();
        seenCombatHz.add(matchedCombat!);
        // Verify bandpass sweep hz * 1.35 -> hz * 0.95
        expect(filter!.frequency.ops.length).toBeGreaterThanOrEqual(2);
        expect(filter!.frequency.ops[0]!.value).toBeCloseTo(hz * 1.35, 1);
        expect(filter!.frequency.ops[1]!.value).toBeCloseTo(hz * 0.95, 1);
        const peak = getVoicePeakGain(osc);
        expect(peak).toBeGreaterThanOrEqual(0.0001);
        expect(peak).toBeLessThanOrEqual(0.042 + 1e-9);

        const panner = getVoicePanner(osc);
        expect(panner).not.toBeNull();
        const panVal = panner!.pan.value;
        expect(Math.abs(panVal)).toBeGreaterThanOrEqual(SPATIAL_PAN_DEADZONE);
        expect(Math.abs(panVal)).toBeLessThanOrEqual(MAX_SPATIAL_PAN + 1e-9);
        extraPans.push(panVal);
      }
      expect(seenCombatHz.size).toBe(3);

      // Must pan across both left and right channels (steps 6 & 14 -> +0.27 / -0.27)
      expect(extraPans.some((v) => v < -0.1)).toBe(true);
      expect(extraPans.some((v) => v > 0.1)).toBe(true);
      expect(hRed.ctx.violations).toEqual([]);

      // Mono mode: setSpatialPanEnabled(false) yields 0 panners on redline accents
      const hMono = createHarness();
      const eMono = new ProceduralMusicEngine({ musicVolume: 0.45, seed: 0x56a1 });
      eMono.setSpatialPanEnabled(false);
      stepSimulation(eMono, hMono.ctx, hMono.masterGain, hMono.whiteBuf, hMono.pinkBuf, stateRedline, 0, 4.2);

      const monoExtras = diffExtraOscillators(hBase.ctx, hMono.ctx);
      expect(monoExtras.length).toBe(extras.length);
      expect(hMono.ctx.panners.length).toBe(0);
      for (const osc of monoExtras) {
        expect(getVoicePanner(osc)).toBeNull();
      }
      expect(hMono.ctx.violations).toEqual([]);

      // Mono fallback when ctx.createStereoPanner is absent: shimmers still wire cleanly to musicFilter
      const hNoPanCtx = createHarness(48000, false);
      const eNoPanCtx = new ProceduralMusicEngine({ musicVolume: 0.45, seed: 0x56a1 });
      stepSimulation(
        eNoPanCtx,
        hNoPanCtx.ctx,
        hNoPanCtx.masterGain,
        hNoPanCtx.whiteBuf,
        hNoPanCtx.pinkBuf,
        stateRedline,
        0,
        4.2,
      );
      const noPanExtras = diffExtraOscillators(hBase.ctx, hNoPanCtx.ctx);
      expect(noPanExtras.length).toBe(extras.length);
      expect(hNoPanCtx.ctx.panners.length).toBe(0);
      for (const osc of noPanExtras) {
        expect(getVoiceGain(osc)?.connections).toContain(hNoPanCtx.ctx.filters[0]!);
      }
      expect(hNoPanCtx.ctx.violations).toEqual([]);

      // Mid-playback setSpatialPanEnabled(false) recenters live shimmer panners to 0 & stops new panner creation
      const hMid = createHarness();
      const eMid = new ProceduralMusicEngine({ musicVolume: 0.45, seed: 0x56a1 });
      let tMid = 0;
      let liveShimmerPanner: MockStereoPannerNode | null = null;
      while (tMid <= 2.5 && liveShimmerPanner === null) {
        hMid.ctx.currentTime = tMid;
        eMid.update(hMid.ctx, hMid.masterGain, hMid.whiteBuf, hMid.pinkBuf, stateRedline, tMid);
        const liveShimmers = hMid.ctx.oscillators.filter(
          (o) => isRedlineShimmerOsc(o) && o.disconnectCount === 0,
        );
        if (liveShimmers.length > 0) {
          liveShimmerPanner = getVoicePanner(liveShimmers[liveShimmers.length - 1]!);
        }
        tMid += 0.02;
      }
      expect(liveShimmerPanner).not.toBeNull();
      const pannersBeforeDisable = hMid.ctx.panners.length;
      eMid.setSpatialPanEnabled(false);
      const lastPanOp = liveShimmerPanner!.pan.ops[liveShimmerPanner!.pan.ops.length - 1];
      expect(lastPanOp?.value).toBe(0);
      stepSimulation(eMid, hMid.ctx, hMid.masterGain, hMid.whiteBuf, hMid.pinkBuf, stateRedline, tMid, 1.5);
      expect(hMid.ctx.panners.length).toBe(pannersBeforeDisable);
      expect(hMid.ctx.violations).toEqual([]);

      // Deterministic reproducibility across identical seeds
      const hDet = createHarness();
      const eDet = new ProceduralMusicEngine({ musicVolume: 0.45, seed: 0x56a1 });
      stepSimulation(eDet, hDet.ctx, hDet.masterGain, hDet.whiteBuf, hDet.pinkBuf, stateRedline, 0, 4.2);
      expect(snapshotOscillators(hDet.ctx)).toEqual(snapshotOscillators(hRed.ctx));

      eBase.dispose();
      eRed.dispose();
      eMono.dispose();
      eNoPanCtx.dispose();
      eMid.dispose();
      eDet.dispose();
    });

    it('spawns root-locked filtered triangle redline harmonic accents (>= 440Hz, <= 0.042 peak, L/R swept) across all 4 Tidebringer bosses and all 3 forms', () => {
      const bossDefs: ReadonlyArray<{ readonly id: TidebringerId; readonly tide: number }> = [
        { id: 'tidebringer-ironspine', tide: 5 },
        { id: 'tidebringer-veilcaster', tide: 10 },
        { id: 'tidebringer-breachfang', tide: 15 },
        { id: 'tidebringer-ashencrown', tide: 20 },
      ];
      const bosses = bossDefs.flatMap((b) =>
        ([1, 2, 3] as const).map((form) => ({ id: b.id, tide: b.tide, form })),
      );

      for (const boss of bosses) {
        const baseState = makeBaselineState({
          phase: 'combat',
          tide: boss.tide,
          activeBossId: boss.id,
          activeBossForm: boss.form,
          turretInRedline: false,
        });
        const redState = makeBaselineState({
          phase: 'combat',
          tide: boss.tide,
          activeBossId: boss.id,
          activeBossForm: boss.form,
          turretInRedline: true,
        });

        const hBase = createHarness();
        const eBase = new ProceduralMusicEngine({ musicVolume: 0.45, seed: 0x56a2 });
        stepSimulation(eBase, hBase.ctx, hBase.masterGain, hBase.whiteBuf, hBase.pinkBuf, baseState, 0, 3.2);

        const hRed = createHarness();
        const eRed = new ProceduralMusicEngine({ musicVolume: 0.45, seed: 0x56a2 });
        stepSimulation(eRed, hRed.ctx, hRed.masterGain, hRed.whiteBuf, hRed.pinkBuf, redState, 0, 3.2);

        const extras = diffExtraOscillators(hBase.ctx, hRed.ctx);
        expect(extras.length, `${boss.id} F${boss.form} spawns redline shimmer accents`).toBeGreaterThanOrEqual(2);

        const bossExpectedHarmonics: Record<TidebringerId, readonly number[]> = {
          'tidebringer-ironspine': [440, 660, 880],
          'tidebringer-veilcaster': [587.2, 880.8, 1174.4],
          'tidebringer-breachfang': [740, 1110, 1480],
          'tidebringer-ashencrown': [587.2, 880.8, 1174.4],
        };
        const expectedHarmonics = bossExpectedHarmonics[boss.id];
        const pans: number[] = [];
        for (const osc of extras) {
          expect(osc.type, `${boss.id} F${boss.form} triangle`).toBe('triangle');
          const flt = getVoiceFilter(osc);
          expect(flt, `${boss.id} F${boss.form} filtered`).not.toBeNull();
          expect(flt!.type).toBe('bandpass');
          expect(flt!.Q.value).toBeCloseTo(2.2, 2);
          const hz = getOscStartHz(osc);
          expect(hz, `${boss.id} F${boss.form} >= 440Hz`).toBeGreaterThanOrEqual(440 - 1e-6);
          expect(
            expectedHarmonics.some((target) => Math.abs(hz - target) < 0.1),
            `${boss.id} F${boss.form} root-locked harmonic hz=${hz}`,
          ).toBe(true);
          expect(flt!.frequency.ops.length).toBeGreaterThanOrEqual(2);
          expect(flt!.frequency.ops[0]!.value).toBeCloseTo(hz * 1.35, 1);
          expect(flt!.frequency.ops[1]!.value).toBeCloseTo(hz * 0.95, 1);
          const peak = getVoicePeakGain(osc);
          expect(peak, `${boss.id} F${boss.form} <= 0.042`).toBeLessThanOrEqual(0.042 + 1e-9);
          expect(peak).toBeGreaterThanOrEqual(0.0001);

          const panner = getVoicePanner(osc);
          expect(panner, `${boss.id} F${boss.form} stereo panner`).not.toBeNull();
          const pVal = panner!.pan.value;
          expect(Math.abs(pVal)).toBeLessThanOrEqual(MAX_SPATIAL_PAN + 1e-9);
          expect(Math.abs(pVal)).toBeGreaterThanOrEqual(SPATIAL_PAN_DEADZONE);
          pans.push(pVal);
        }

        if (pans.length >= 2) {
          expect(pans.some((p) => p < 0), `${boss.id} F${boss.form} left pan`).toBe(true);
          expect(pans.some((p) => p > 0), `${boss.id} F${boss.form} right pan`).toBe(true);
        }

        expect(hRed.ctx.violations, `${boss.id} F${boss.form}`).toEqual([]);
        eBase.dispose();
        eRed.dispose();
      }
    });

    it('never steals bass/kick/boss voices when all 8 voice slots are occupied (strict headroom + priority 1)', () => {
      // A/B verification: fill all 8 slots with priority-4 sustained bass voices, run combat with
      // turretInRedline=false vs true -> ZERO extra disconnects on protectedOscs and ZERO shimmer voices spawned
      const runProtectedCapCase = (inRedline: boolean) => {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.45, seed: 0x56ab });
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
            turretInRedline: inRedline,
          }),
          0.04,
          2.0,
        );

        const disconnects = protectedOscs.map((osc) => osc.disconnectCount);
        const shimmers = ctx.oscillators.slice(MAX_MUSIC_VOICES).filter(isRedlineShimmerOsc).length;
        const activeCount = engine.getTelemetry().activeMusicVoices;
        const violations = [...ctx.violations];
        engine.dispose();
        return { disconnects, shimmers, activeCount, violations };
      };

      const baseProtected = runProtectedCapCase(false);
      const redProtected = runProtectedCapCase(true);
      expect(redProtected.activeCount).toBeLessThanOrEqual(MAX_MUSIC_VOICES);
      expect(redProtected.shimmers).toBe(0);
      expect(redProtected.disconnects).toEqual(baseProtected.disconnects);
      expect(redProtected.violations).toEqual([]);

      // Also verify headroom guard directly: even when all 8 slots are occupied by priority-1 voices,
      // spawnRedlineHarmonicAccent refuses to preempt any voice (0 new oscillators, 0 disconnects)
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
      spawnerP1.spawnRedlineHarmonicAccent(73.4, 6, 0, 0.05, 0.125, 0.04, false);
      spawnerP1.spawnRedlineHarmonicAccent(55.0, 2, 0, 0.05, 0.125, 0.04, true);
      expect(hP1.ctx.oscillators.length).toBe(MAX_MUSIC_VOICES);
      expect(eP1.getTelemetry().activeMusicVoices).toBe(MAX_MUSIC_VOICES);
      for (const v of p1Voices) {
        expect(v.disconnectCount).toBe(0);
      }
      expect(hP1.ctx.violations).toEqual([]);

      // Verify in live Combat L3 & Boss F3 that enabling turretInRedline preserves every baseline oscillator
      for (const liveCase of [
        { phase: 'combat' as const, tide: 16, combatIntensity: 0.9 },
        { phase: 'combat' as const, tide: 20, activeBossId: 'tidebringer-ashencrown' as TidebringerId, activeBossForm: 3 as const },
      ]) {
        const hA = createHarness();
        const eA = new ProceduralMusicEngine({ musicVolume: 0.45, seed: 0x56a9 });
        stepSimulation(eA, hA.ctx, hA.masterGain, hA.whiteBuf, hA.pinkBuf, makeBaselineState({ ...liveCase, turretInRedline: false }), 0, 2.6);

        const hB = createHarness();
        const eB = new ProceduralMusicEngine({ musicVolume: 0.45, seed: 0x56a9 });
        stepSimulation(eB, hB.ctx, hB.masterGain, hB.whiteBuf, hB.pinkBuf, makeBaselineState({ ...liveCase, turretInRedline: true }), 0, 2.6);

        // Every baseline oscillator AND percussion bufferSource still spawns in redline mode (zero stolen hooks/hats)
        expect(hB.ctx.oscillators.length).toBeGreaterThan(hA.ctx.oscillators.length);
        expect(hB.ctx.bufferSources.length).toBe(hA.ctx.bufferSources.length);
        const missingFromRedline = diffExtraOscillators(hB.ctx, hA.ctx);
        expect(missingFromRedline.length).toBe(0);
        eA.dispose();
        eB.dispose();
      }

      eP1.dispose();
    });
  });

  describe('4. Overheat dominance (turretOverheated ALWAYS overrides turretInRedline)', () => {
    it('reverts strictly to 480Hz muffled dip and emits ZERO redline shimmer voices in combat when both turretInRedline and turretOverheated are true', () => {
      // A/B bit-identical check: { turretOverheated: true, turretInRedline: true } === { turretOverheated: true, turretInRedline: false }
      const hNoRed = createHarness();
      const eNoRed = new ProceduralMusicEngine({ musicVolume: 0.45, seed: 0x56a3 });
      stepSimulation(
        eNoRed,
        hNoRed.ctx,
        hNoRed.masterGain,
        hNoRed.whiteBuf,
        hNoRed.pinkBuf,
        makeBaselineState({
          phase: 'combat',
          tide: 12,
          combatIntensity: 0.85,
          turretOverheated: true,
          turretInRedline: false,
        }),
        0,
        3.0,
      );

      const hBoth = createHarness();
      const eBoth = new ProceduralMusicEngine({ musicVolume: 0.45, seed: 0x56a3 });
      stepSimulation(
        eBoth,
        hBoth.ctx,
        hBoth.masterGain,
        hBoth.whiteBuf,
        hBoth.pinkBuf,
        makeBaselineState({
          phase: 'combat',
          tide: 12,
          combatIntensity: 0.85,
          turretOverheated: true,
          turretInRedline: true,
        }),
        0,
        3.0,
      );

      expect(getLastScheduledValue(hBoth.ctx.filters[0]!.frequency)).toBeCloseTo(480, 1);
      expect(getLastScheduledValue(hBoth.ctx.filters[0]!.frequency)).toBe(
        getLastScheduledValue(hNoRed.ctx.filters[0]!.frequency),
      );
      expect(snapshotOscillators(hBoth.ctx)).toEqual(snapshotOscillators(hNoRed.ctx));
      expect(hBoth.ctx.oscillators.filter(isRedlineShimmerOsc).length).toBe(0);
      expect(hBoth.ctx.panners.map((p) => p.pan.value)).toEqual(
        hNoRed.ctx.panners.map((p) => p.pan.value),
      );
      expect(hBoth.ctx.violations).toEqual([]);

      // Live combat transition: active redline -> overheat -> cooldown back into redline
      const hLive = createHarness();
      const eLive = new ProceduralMusicEngine({ musicVolume: 0.45, seed: 0x56a4 });
      let t = stepSimulation(
        eLive,
        hLive.ctx,
        hLive.masterGain,
        hLive.whiteBuf,
        hLive.pinkBuf,
        makeBaselineState({
          phase: 'combat',
          tide: 10,
          combatIntensity: 0.6,
          turretInRedline: true,
          turretOverheated: false,
        }),
        0,
        1.6,
      );
      const expectedRedlineHz = (650 + 0.6 * 1550) * 1.14;
      expect(getLastScheduledValue(hLive.ctx.filters[0]!.frequency)).toBeCloseTo(expectedRedlineHz, 1);
      const shimmersBeforeOverheat = hLive.ctx.oscillators.filter(isRedlineShimmerOsc).length;
      expect(shimmersBeforeOverheat).toBeGreaterThan(0);

      // Overheat hits while turretInRedline stays true -> instant 480Hz muffled dip & 0 new shimmers
      t = stepSimulation(
        eLive,
        hLive.ctx,
        hLive.masterGain,
        hLive.whiteBuf,
        hLive.pinkBuf,
        makeBaselineState({
          phase: 'combat',
          tide: 10,
          combatIntensity: 0.6,
          turretInRedline: true,
          turretOverheated: true,
        }),
        t,
        2.0,
      );
      expect(getLastScheduledValue(hLive.ctx.filters[0]!.frequency)).toBeCloseTo(480, 1);
      expect(hLive.ctx.oscillators.filter(isRedlineShimmerOsc).length).toBe(shimmersBeforeOverheat);

      // Cooldown back into redline -> brightness lift and shimmers immediately resume
      stepSimulation(
        eLive,
        hLive.ctx,
        hLive.masterGain,
        hLive.whiteBuf,
        hLive.pinkBuf,
        makeBaselineState({
          phase: 'combat',
          tide: 10,
          combatIntensity: 0.6,
          turretInRedline: true,
          turretOverheated: false,
        }),
        t,
        2.0,
      );
      expect(getLastScheduledValue(hLive.ctx.filters[0]!.frequency)).toBeCloseTo(expectedRedlineHz, 1);
      expect(hLive.ctx.oscillators.filter(isRedlineShimmerOsc).length).toBeGreaterThan(
        shimmersBeforeOverheat,
      );
      expect(hLive.ctx.violations).toEqual([]);

      eNoRed.dispose();
      eBoth.dispose();
      eLive.dispose();
    });

    it('strictly obeys overheat dominance in boss mode (exact 0.85x overheat dip, ZERO extra shimmer voices)', () => {
      const hNoRed = createHarness();
      const eNoRed = new ProceduralMusicEngine({ musicVolume: 0.45, seed: 0x56a5 });
      stepSimulation(
        eNoRed,
        hNoRed.ctx,
        hNoRed.masterGain,
        hNoRed.whiteBuf,
        hNoRed.pinkBuf,
        makeBaselineState({
          phase: 'combat',
          tide: 5,
          activeBossId: 'tidebringer-ironspine',
          activeBossForm: 2,
          activeBossHpRatio: 1,
          turretOverheated: true,
          turretInRedline: false,
        }),
        0,
        2.6,
      );

      const hBoth = createHarness();
      const eBoth = new ProceduralMusicEngine({ musicVolume: 0.45, seed: 0x56a5 });
      stepSimulation(
        eBoth,
        hBoth.ctx,
        hBoth.masterGain,
        hBoth.whiteBuf,
        hBoth.pinkBuf,
        makeBaselineState({
          phase: 'combat',
          tide: 5,
          activeBossId: 'tidebringer-ironspine',
          activeBossForm: 2,
          activeBossHpRatio: 1,
          turretOverheated: true,
          turretInRedline: true,
        }),
        0,
        2.6,
      );

      expect(getLastScheduledValue(hBoth.ctx.filters[0]!.frequency)).toBeCloseTo(1550 * 0.85, 1);
      expect(snapshotOscillators(hBoth.ctx)).toEqual(snapshotOscillators(hNoRed.ctx));
      expect(hBoth.ctx.panners.map((p) => p.pan.value)).toEqual(
        hNoRed.ctx.panners.map((p) => p.pan.value),
      );
      expect(hBoth.ctx.violations).toEqual([]);

      eNoRed.dispose();
      eBoth.dispose();
    });
  });

  describe('5. Non-combat modes completely ignore turretInRedline (zero cutoff shift, zero extra nodes)', () => {
    it('allocates zero extra voices/panners and applies zero filter shift across armory, intermission, upgrade, victory, defeat, boss_warning, and climax_outro', () => {
      const nonCombatScenarios: ReadonlyArray<{
        readonly name: string;
        readonly state: Partial<MusicStateInput>;
        readonly durationSec: number;
      }> = [
        { name: 'armory', state: { armoryOpen: true, showcaseOpen: false }, durationSec: 2.2 },
        { name: 'armory showcase', state: { armoryOpen: true, showcaseOpen: true }, durationSec: 1.5 },
        { name: 'intermission', state: { phase: 'intermission' }, durationSec: 2.6 },
        { name: 'upgrade', state: { phase: 'upgrade' }, durationSec: 2.6 },
        { name: 'victory', state: { phase: 'victory', tide: 20, climaxOutroAct: 'settlement' }, durationSec: 3.0 },
        { name: 'defeat', state: { phase: 'defeat', tide: 8 }, durationSec: 1.2 },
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
      ];

      for (const sc of nonCombatScenarios) {
        const hOff = createHarness();
        const eOff = new ProceduralMusicEngine({ musicVolume: 0.45, seed: 0x56a6 });
        stepSimulation(
          eOff,
          hOff.ctx,
          hOff.masterGain,
          hOff.whiteBuf,
          hOff.pinkBuf,
          makeBaselineState({ ...sc.state, turretInRedline: false }),
          0,
          sc.durationSec,
        );

        const hOn = createHarness();
        const eOn = new ProceduralMusicEngine({ musicVolume: 0.45, seed: 0x56a6 });
        stepSimulation(
          eOn,
          hOn.ctx,
          hOn.masterGain,
          hOn.whiteBuf,
          hOn.pinkBuf,
          makeBaselineState({ ...sc.state, turretInRedline: true }),
          0,
          sc.durationSec,
        );

        expect(
          getLastScheduledValue(hOn.ctx.filters[0]!.frequency),
          `${sc.name}: filter cutoff identical`,
        ).toBe(getLastScheduledValue(hOff.ctx.filters[0]!.frequency));
        expect(snapshotOscillators(hOn.ctx), `${sc.name}: oscillators identical`).toEqual(
          snapshotOscillators(hOff.ctx),
        );
        expect(hOn.ctx.bufferSources.length, `${sc.name}: noise voices identical`).toBe(
          hOff.ctx.bufferSources.length,
        );
        expect(hOn.ctx.panners.length, `${sc.name}: panner count identical`).toBe(
          hOff.ctx.panners.length,
        );
        expect(hOn.ctx.filters.length, `${sc.name}: filter node count identical`).toBe(
          hOff.ctx.filters.length,
        );
        expect(hOn.ctx.gains.length, `${sc.name}: gain node count identical`).toBe(
          hOff.ctx.gains.length,
        );
        expect(hOn.ctx.violations, sc.name).toEqual([]);

        eOff.dispose();
        eOn.dispose();
      }
    });
  });

  describe('6. MAX_MUSIC_VOICES = 8 cap, ADR iron law, 100% disconnect cleanup & hard static hygiene', () => {
    it('enforces MAX_MUSIC_VOICES <= 8, ADR iron law, mono-bass discipline, and 100% node/panner disconnect across full redline stress session', () => {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.45, seed: 0x56a7 });
      const bosses: readonly TidebringerId[] = [
        'tidebringer-ironspine',
        'tidebringer-veilcaster',
        'tidebringer-breachfang',
        'tidebringer-ashencrown',
      ];

      const sequence: readonly MusicStateInput[] = [
        makeBaselineState({ phase: 'combat', tide: 3, combatIntensity: 0.2, turretInRedline: true }),
        makeBaselineState({ phase: 'combat', tide: 9, combatIntensity: 0.55, turretInRedline: true }),
        makeBaselineState({ phase: 'combat', tide: 16, combatIntensity: 0.9, turretInRedline: true }),
        makeBaselineState({
          phase: 'combat',
          tide: 16,
          combatIntensity: 0.9,
          turretInRedline: true,
          turretOverheated: true,
        }),
        ...bosses.flatMap((bossId) =>
          ([1, 2, 3] as const).map((form) =>
            makeBaselineState({
              phase: 'combat',
              tide: 20,
              activeBossId: bossId,
              activeBossForm: form,
              activeBossHpRatio: 0.4,
              turretInRedline: true,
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
      expect(ctx.panners.length).toBeGreaterThan(20);
      expect(ctx.violations).toEqual([]);
      assertAllVoiceEnvelopesValid(ctx);

      // Mono-bass invariant: zero < 180Hz oscillator may ever allocate a panner
      for (const osc of ctx.oscillators) {
        if (getOscStartHz(osc) < 180) {
          expect(getVoicePanner(osc)).toBeNull();
        }
      }

      // Trigger natural onended + dispose and verify 100% disconnection of every voice node & panner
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

    it('cleanly disconnects all redline shimmer nodes & panners on mid-playback suspend(), reset(), and dispose()', () => {
      const actions: ReadonlyArray<{
        readonly name: string;
        readonly run: (engine: ProceduralMusicEngine, ctx: MockRedlineAudioContext, now: number) => void;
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
        const engine = new ProceduralMusicEngine({ musicVolume: 0.45, seed: 0x56a8 });
        const t = stepSimulation(
          engine,
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeBaselineState({
            phase: 'combat',
            tide: 12,
            combatIntensity: 0.65,
            turretInRedline: true,
          }),
          0,
          2.4,
        );
        const shimmers = ctx.oscillators.filter(isRedlineShimmerOsc);
        expect(shimmers.length, action.name).toBeGreaterThan(0);

        action.run(engine, ctx, t);

        for (const osc of shimmers) {
          expect(osc.disconnectCount, `${action.name}: osc disconnected`).toBeGreaterThanOrEqual(1);
          expect(getVoiceFilter(osc)!.disconnectCount, `${action.name}: filter disconnected`).toBeGreaterThanOrEqual(1);
          expect(getVoiceGain(osc)!.disconnectCount, `${action.name}: gain disconnected`).toBeGreaterThanOrEqual(1);
          expect(getVoicePanner(osc)!.disconnectCount, `${action.name}: panner disconnected`).toBeGreaterThanOrEqual(1);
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
      expect(/\.createBuffer\s*\(/.test(source)).toBe(false);
      expect(/\bfor\s*\([^)]*\bof\b/.test(source)).toBe(false);
      expect(source.includes('`')).toBe(false);
      expect(/@ts-ignore|eslint-disable|console\.log/.test(source)).toBe(false);

      // [R5.8 Part B P2-1] Defensive boundary: non-finite rootHz & peakGain fall back cleanly to 440Hz & MIN_EXP_VALUE
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.45 });
      expect(engine.attachGraphIfNeeded(ctx, masterGain, whiteBuf, pinkBuf, 1.0)).toBe(true);
      const spawner = engine as unknown as InternalVoiceSpawners;
      spawner.spawnRedlineHarmonicAccent(Number.POSITIVE_INFINITY, 2, 0, 1.0, 0.125, Number.NaN, true);
      expect(ctx.oscillators.length).toBe(1);
      expect(getOscStartHz(ctx.oscillators[0]!)).toBeCloseTo(440, 2);
      expect(getVoicePeakGain(ctx.oscillators[0]!)).toBeCloseTo(0.0001, 5);
      expect(ctx.violations).toEqual([]);
      engine.dispose();
    });
  });
});
