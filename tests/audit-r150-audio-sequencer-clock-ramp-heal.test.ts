import { describe, expect, it } from 'vitest';
import {
  MAX_MUSIC_VOICES,
  ProceduralMusicEngine,
  type MusicStateInput,
} from '../src/audio/musicEngine.ts';
import { ProceduralSoundEngine } from '../src/audio/soundEngine.ts';
import type {
  AudioBufferLike,
  AudioBufferSourceNodeLike,
  AudioContextLike,
  AudioContextStateLike,
  AudioEndedHandler,
  AudioNodeLike,
  AudioParamLike,
  BiquadFilterNodeLike,
  DynamicsCompressorNodeLike,
  GainNodeLike,
  OscillatorNodeLike,
  StereoPannerNodeLike,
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

class StrictAudioParam implements AudioParamLike {
  private _value: number;
  readonly ops: ParamOpRecord[] = [];
  private readonly paramName: string;
  private readonly violations: string[];
  private readonly minAllowed: number | undefined;
  private readonly maxAllowed: number | undefined;

  constructor(
    paramName: string,
    initialValue: number,
    violations: string[],
    minAllowed?: number,
    maxAllowed?: number,
  ) {
    this.paramName = paramName;
    this._value = initialValue;
    this.violations = violations;
    this.minAllowed = minAllowed;
    this.maxAllowed = maxAllowed;
  }

  get value(): number {
    return this._value;
  }

  set value(next: number) {
    if (!Number.isFinite(next)) {
      const msg = `${this.paramName}.value: non-finite ${String(next)}`;
      this.violations.push(msg);
      throw new TypeError(msg);
    }
    this.checkRange(next, 'value');
    this._value = next;
  }

  private checkRange(v: number, op: string): void {
    if (this.minAllowed !== undefined && v < this.minAllowed) {
      this.violations.push(`${this.paramName}.${op}: ${v} < ${this.minAllowed}`);
    }
    if (this.maxAllowed !== undefined && v > this.maxAllowed) {
      this.violations.push(`${this.paramName}.${op}: ${v} > ${this.maxAllowed}`);
    }
  }

  setValueAtTime(value: number, startTime: number): void {
    if (!Number.isFinite(value) || !Number.isFinite(startTime) || startTime < 0) {
      const msg = `${this.paramName}.setValueAtTime(${String(value)}, ${String(startTime)})`;
      this.violations.push(msg);
      throw new TypeError(msg);
    }
    this.checkRange(value, 'setValueAtTime');
    this.ops.push({ paramName: this.paramName, op: 'setValueAtTime', value, time: startTime });
    this._value = value;
  }

  linearRampToValueAtTime(value: number, endTime: number): void {
    if (!Number.isFinite(value) || !Number.isFinite(endTime) || endTime < 0) {
      const msg = `${this.paramName}.linearRampToValueAtTime(${String(value)}, ${String(endTime)})`;
      this.violations.push(msg);
      throw new TypeError(msg);
    }
    this.checkRange(value, 'linearRampToValueAtTime');
    this.ops.push({
      paramName: this.paramName,
      op: 'linearRampToValueAtTime',
      value,
      time: endTime,
    });
    this._value = value;
  }

  exponentialRampToValueAtTime(value: number, endTime: number): void {
    if (!Number.isFinite(value) || value < 0.0001 || !Number.isFinite(endTime) || endTime < 0) {
      const msg = `${this.paramName}.exponentialRampToValueAtTime(${String(value)}, ${String(endTime)})`;
      this.violations.push(msg);
      throw new TypeError(msg);
    }
    this.ops.push({
      paramName: this.paramName,
      op: 'exponentialRampToValueAtTime',
      value,
      time: endTime,
    });
    this._value = value;
  }

  cancelScheduledValues(cancelTime: number): void {
    if (!Number.isFinite(cancelTime) || cancelTime < 0) {
      const msg = `${this.paramName}.cancelScheduledValues(${String(cancelTime)})`;
      this.violations.push(msg);
      throw new TypeError(msg);
    }
    this.ops.push({
      paramName: this.paramName,
      op: 'cancelScheduledValues',
      value: Number.NaN,
      time: cancelTime,
    });
  }
}

class StrictAudioNode implements AudioNodeLike {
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

class StrictGainNode extends StrictAudioNode implements GainNodeLike {
  readonly label: string;
  readonly gain: StrictAudioParam;

  constructor(label: string, violations: string[]) {
    super();
    this.label = label;
    this.gain = new StrictAudioParam(`${label}.gain`, 1, violations, 0, 1);
  }
}

class StrictBiquadFilterNode extends StrictAudioNode implements BiquadFilterNodeLike {
  readonly label: string;
  type: BiquadFilterType = 'lowpass';
  readonly frequency: StrictAudioParam;
  readonly Q: StrictAudioParam;

  constructor(label: string, violations: string[]) {
    super();
    this.label = label;
    this.frequency = new StrictAudioParam(`${label}.frequency`, 350, violations, 20, 20000);
    this.Q = new StrictAudioParam(`${label}.Q`, 1, violations, 0.5, 20);
  }
}

class StrictStereoPannerNode extends StrictAudioNode implements StereoPannerNodeLike {
  readonly label: string;
  readonly pan: StrictAudioParam;

  constructor(label: string, violations: string[]) {
    super();
    this.label = label;
    this.pan = new StrictAudioParam(`${label}.pan`, 0, violations, -1, 1);
  }
}

class StrictAudioBuffer implements AudioBufferLike {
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

class StrictOscillatorNode extends StrictAudioNode implements OscillatorNodeLike {
  type: OscillatorType = 'sine';
  readonly frequency: StrictAudioParam;
  onended: AudioEndedHandler | null = null;
  startedAt: number | null = null;
  stoppedAt: number | null = null;
  stopCount = 0;

  constructor(label: string, violations: string[]) {
    super();
    this.frequency = new StrictAudioParam(`${label}.frequency`, 440, violations, 20, 20000);
  }

  start(when = 0): void {
    if (!Number.isFinite(when) || when < 0) {
      throw new TypeError(`Invalid osc.start(${String(when)})`);
    }
    this.startedAt = when;
  }

  stop(when?: number): void {
    this.stopCount += 1;
    if (when !== undefined) {
      if (!Number.isFinite(when) || when < 0) {
        throw new TypeError(`Invalid osc.stop(${String(when)})`);
      }
      this.stoppedAt = when;
    }
  }
}

class StrictBufferSourceNode extends StrictAudioNode implements AudioBufferSourceNodeLike {
  buffer: AudioBufferLike | null = null;
  loop = false;
  onended: AudioEndedHandler | null = null;
  startedAt: number | null = null;
  stoppedAt: number | null = null;
  stopCount = 0;

  start(when = 0): void {
    if (!Number.isFinite(when) || when < 0) {
      throw new TypeError(`Invalid bufSrc.start(${String(when)})`);
    }
    this.startedAt = when;
  }

  stop(when?: number): void {
    this.stopCount += 1;
    if (when !== undefined) {
      if (!Number.isFinite(when) || when < 0) {
        throw new TypeError(`Invalid bufSrc.stop(${String(when)})`);
      }
      this.stoppedAt = when;
    }
  }
}

class StrictCompressorNode extends StrictAudioNode implements DynamicsCompressorNodeLike {
  readonly threshold: StrictAudioParam;
  readonly knee: StrictAudioParam;
  readonly ratio: StrictAudioParam;
  readonly attack: StrictAudioParam;
  readonly release: StrictAudioParam;

  constructor(violations: string[]) {
    super();
    this.threshold = new StrictAudioParam('comp.threshold', -24, violations);
    this.knee = new StrictAudioParam('comp.knee', 30, violations);
    this.ratio = new StrictAudioParam('comp.ratio', 12, violations);
    this.attack = new StrictAudioParam('comp.attack', 0.003, violations);
    this.release = new StrictAudioParam('comp.release', 0.25, violations);
  }
}

class StrictAudioContext implements AudioContextLike {
  state: AudioContextStateLike = 'running';
  currentTime = 0;
  readonly sampleRate = 48000;
  readonly destination = new StrictAudioNode();
  readonly violations: string[] = [];

  readonly oscillators: StrictOscillatorNode[] = [];
  readonly bufferSources: StrictBufferSourceNode[] = [];
  readonly gains: StrictGainNode[] = [];
  readonly filters: StrictBiquadFilterNode[] = [];
  readonly panners: StrictStereoPannerNode[] = [];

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
    const osc = new StrictOscillatorNode(`osc#${this.oscillators.length}`, this.violations);
    this.oscillators.push(osc);
    return osc;
  }

  createGain(): GainNodeLike {
    const gain = new StrictGainNode(`gain#${this.gains.length}`, this.violations);
    this.gains.push(gain);
    return gain;
  }

  createBiquadFilter(): BiquadFilterNodeLike {
    const filter = new StrictBiquadFilterNode(`filter#${this.filters.length}`, this.violations);
    this.filters.push(filter);
    return filter;
  }

  createDynamicsCompressor(): DynamicsCompressorNodeLike {
    return new StrictCompressorNode(this.violations);
  }

  createBuffer(numberOfChannels: number, length: number, sampleRate: number): AudioBufferLike {
    return new StrictAudioBuffer(numberOfChannels, length, sampleRate);
  }

  createBufferSource(): AudioBufferSourceNodeLike {
    const src = new StrictBufferSourceNode();
    this.bufferSources.push(src);
    return src;
  }

  createStereoPanner(): StereoPannerNodeLike {
    const panner = new StrictStereoPannerNode(`panner#${this.panners.length}`, this.violations);
    this.panners.push(panner);
    return panner;
  }
}

interface MusicInternals {
  nextStepTime: number;
  stepIndex: number;
  barIndex: number;
  lastOverheatRecoverySec: number;
  lastTideClearCadenceSec: number;
  lastUpdateNowSec: number;
  highWaterNowSec: number;
  lastCtxTime: number;
  highWaterCtxTime: number;
  busRampStartTime: number;
  busRampStartGain: number;
  busRampEndTime: number;
  busRampEndGain: number;
  busLastTargetGain: number;
  qRampStartTime: number;
  qRampStartVal: number;
  qRampEndTime: number;
  qRampEndVal: number;
  qLastTargetVal: number;
  duckStartTime: number;
  duckStartGain: number;
  duckAttackEndTime: number;
  duckTargetGain: number;
  duckHoldEndTime: number;
  duckReleaseEndTime: number;
  musicBus: StrictGainNode | null;
  musicFilter: StrictBiquadFilterNode | null;
  musicDuckGain: StrictGainNode | null;
}

interface SoundInternals {
  lastObservedTimeSec: number;
  rmpT0: number;
  rmpG0: number;
  rmpT1: number;
  rmpG1: number;
  dckRaw: number;
  musicHeavyDuckUntilSec: number;
  lastBunkerAlertTier: 0 | 1 | 2;
  lastPlayedMs: Map<string, number>;
  masterGain: StrictGainNode | null;
}

function makeMusicState(overrides: Partial<MusicStateInput> = {}): MusicStateInput {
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
    combatIntensity: 0.5,
    turretOverheated: false,
    turretInRedline: false,
    bunkerCritical: false,
    climaxOutroAct: 'idle',
    tabHidden: false,
    ...overrides,
  };
}

function createMusicHarness(): {
  ctx: StrictAudioContext;
  masterGain: StrictGainNode;
  whiteBuf: StrictAudioBuffer;
  pinkBuf: StrictAudioBuffer;
  engine: ProceduralMusicEngine;
  internals: MusicInternals;
} {
  const ctx = new StrictAudioContext();
  const masterGain = ctx.createGain() as StrictGainNode;
  const whiteBuf = ctx.createBuffer(1, 48000, 48000) as StrictAudioBuffer;
  const pinkBuf = ctx.createBuffer(1, 48000, 48000) as StrictAudioBuffer;
  const engine = new ProceduralMusicEngine({ musicVolume: 0.5, seed: 0x150a });
  const internals = engine as unknown as MusicInternals;
  return { ctx, masterGain, whiteBuf, pinkBuf, engine, internals };
}

// ============================================================================
// R150-2 [P1]: ProceduralMusicEngine Sequencer, Cooldown, Ramp & Timeline Heal
// ============================================================================

describe('R150-2 [P1]: ProceduralMusicEngine sequencer, cooldown, ramp & timeline self-healing', () => {
  it('2A. heals non-finite nextStepTime (NaN, ±Infinity) without silent deadlock while preserving -1 teardown sentinel', () => {
    for (const badNextStep of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      // Steady-state update (modeChanged = false): high intensity activates Layer 3 pulse on every step
      const h = createMusicHarness();
      const hotCombat = makeMusicState({ combatIntensity: 0.9 });
      h.ctx.currentTime = 1.0;
      h.engine.update(h.ctx, h.masterGain, h.whiteBuf, h.pinkBuf, hotCombat, 1.0);
      expect(h.ctx.oscillators.length).toBeGreaterThan(0);

      h.ctx.currentTime = 2.0;
      h.internals.nextStepTime = badNextStep;
      const stepBefore = h.internals.stepIndex;
      const oscsBefore = h.ctx.oscillators.length;
      h.engine.update(h.ctx, h.masterGain, h.whiteBuf, h.pinkBuf, hotCombat, 2.0);

      expect(
        h.ctx.oscillators.length,
        `steady nextStepTime=${String(badNextStep)} must reanchor and schedule steps`,
      ).toBeGreaterThan(oscsBefore);
      expect(h.internals.stepIndex).not.toBe(stepBefore);
      expect(Number.isFinite(h.internals.nextStepTime)).toBe(true);
      expect(h.internals.nextStepTime).toBeGreaterThan(2.0);
      expect(h.ctx.violations).toEqual([]);

      // Mode-change update (modeChanged = true)
      h.ctx.currentTime = 3.0;
      h.internals.nextStepTime = badNextStep;
      const oscsBeforeMode = h.ctx.oscillators.length;
      h.engine.update(
        h.ctx,
        h.masterGain,
        h.whiteBuf,
        h.pinkBuf,
        makeMusicState({ phase: 'intermission' }),
        3.0,
      );

      expect(
        h.ctx.oscillators.length,
        `mode-change nextStepTime=${String(badNextStep)} must reanchor and schedule steps`,
      ).toBeGreaterThan(oscsBeforeMode);
      expect(Number.isFinite(h.internals.nextStepTime)).toBe(true);
      expect(h.internals.nextStepTime).toBeGreaterThan(3.0);
      expect(h.ctx.violations).toEqual([]);

      // Teardown still preserves exact -1 sentinel
      h.engine.suspend(3.2);
      expect(h.internals.nextStepTime).toBe(-1);
      h.engine.dispose();
      expect(h.internals.nextStepTime).toBe(-1);
    }
  });

  it('2B. sanitizes corrupted stepIndex to integer [0..15] and barIndex to finite non-negative integer before scheduleStep', () => {
    const badSteps = [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      -1,
      -25,
      16,
      99,
      1.5,
      15.9,
    ];
    for (const badStep of badSteps) {
      const h = createMusicHarness();
      h.ctx.currentTime = 1.0;
      h.engine.update(
        h.ctx,
        h.masterGain,
        h.whiteBuf,
        h.pinkBuf,
        makeMusicState({ phase: 'combat', tide: 2, combatIntensity: 0.2 }),
        1.0,
      );

      h.ctx.currentTime = 2.0;
      h.internals.nextStepTime = 2.02;
      h.internals.stepIndex = badStep;
      const oscsBefore = h.ctx.oscillators.length;
      h.engine.update(
        h.ctx,
        h.masterGain,
        h.whiteBuf,
        h.pinkBuf,
        makeMusicState({ phase: 'combat', tide: 2, combatIntensity: 0.2 }),
        2.0,
      );

      expect(Number.isInteger(h.internals.stepIndex), `badStep=${String(badStep)}`).toBe(true);
      expect(h.internals.stepIndex, `badStep=${String(badStep)}`).toBeGreaterThanOrEqual(0);
      expect(h.internals.stepIndex, `badStep=${String(badStep)}`).toBeLessThan(16);
      // Out-of-range / non-finite resets cleanly to downbeat 0, which schedules sub + kick immediately
      if (!Number.isFinite(badStep) || badStep < 0 || badStep >= 16) {
        expect(
          h.ctx.oscillators.length,
          `badStep=${String(badStep)} must not miss downbeat LUT`,
        ).toBeGreaterThan(oscsBefore);
      }
      expect(h.ctx.violations).toEqual([]);
      h.engine.dispose();
    }

    const badBars = [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      -3,
      2.7,
      1e30,
      Number.MAX_SAFE_INTEGER,
    ];
    for (const badBar of badBars) {
      const h = createMusicHarness();
      h.ctx.currentTime = 1.0;
      h.engine.update(
        h.ctx,
        h.masterGain,
        h.whiteBuf,
        h.pinkBuf,
        makeMusicState({ phase: 'victory' }),
        1.0,
      );

      // Force step 15 -> 0 wrap so barIndex increments and victory chime LUT (bar % 4) is exercised
      h.ctx.currentTime = 2.0;
      h.internals.nextStepTime = 2.01;
      h.internals.stepIndex = 0;
      h.internals.barIndex = badBar;
      const oscsBefore = h.ctx.oscillators.length;
      h.engine.update(
        h.ctx,
        h.masterGain,
        h.whiteBuf,
        h.pinkBuf,
        makeMusicState({ phase: 'victory' }),
        2.0,
      );

      expect(h.ctx.oscillators.length, `victory badBar=${String(badBar)}`).toBeGreaterThan(
        oscsBefore,
      );
      expect(Number.isInteger(h.internals.barIndex), `badBar=${String(badBar)}`).toBe(true);
      expect(h.internals.barIndex, `badBar=${String(badBar)}`).toBeGreaterThanOrEqual(0);
      expect(h.internals.barIndex, `badBar=${String(badBar)}`).toBeLessThanOrEqual(
        Number.MAX_SAFE_INTEGER,
      );

      // Step 15 rollover from MAX_SAFE_INTEGER must wrap cleanly instead of stalling
      if (badBar === Number.MAX_SAFE_INTEGER) {
        h.ctx.currentTime = 4.0;
        h.internals.nextStepTime = 4.01;
        h.internals.stepIndex = 15;
        h.internals.barIndex = Number.MAX_SAFE_INTEGER;
        h.engine.update(
          h.ctx,
          h.masterGain,
          h.whiteBuf,
          h.pinkBuf,
          makeMusicState({ phase: 'victory' }),
          4.0,
        );
        expect(h.internals.barIndex).toBe(0);
      }

      expect(h.ctx.violations).toEqual([]);
      h.engine.dispose();
    }
  });

  it('2C. heals NaN and +Infinity on lastOverheatRecoverySec and lastTideClearCadenceSec to -Infinity while preserving -Infinity sentinel', () => {
    // 1. Overheat recovery lift cooldown heal
    for (const badCooldown of [Number.NaN, Number.POSITIVE_INFINITY]) {
      const h = createMusicHarness();
      h.ctx.currentTime = 1.0;
      h.engine.update(
        h.ctx,
        h.masterGain,
        h.whiteBuf,
        h.pinkBuf,
        makeMusicState({ phase: 'combat', turretOverheated: true }),
        1.0,
      );

      h.internals.lastOverheatRecoverySec = badCooldown;
      h.ctx.currentTime = 1.05;
      // Keep nextStepTime outside lookahead so ONLY the overheat recovery lift spawns an oscillator
      h.internals.nextStepTime = 1.25;
      const oscsBefore = h.ctx.oscillators.length;
      h.engine.update(
        h.ctx,
        h.masterGain,
        h.whiteBuf,
        h.pinkBuf,
        makeMusicState({ phase: 'combat', turretOverheated: false }),
        1.05,
      );

      expect(
        h.ctx.oscillators.length,
        `overheat recovery bad=${String(badCooldown)} must fire lift`,
      ).toBeGreaterThan(oscsBefore);
      expect(h.internals.lastOverheatRecoverySec).toBeCloseTo(1.05, 6);
      expect(h.ctx.violations).toEqual([]);
      h.engine.dispose();
      expect(h.internals.lastOverheatRecoverySec).toBe(Number.NEGATIVE_INFINITY);
    }

    // 2. Tide clear resolution cadence cooldown heal (including when transition does NOT occur yet)
    for (const badCooldown of [Number.NaN, Number.POSITIVE_INFINITY]) {
      const h = createMusicHarness();
      h.ctx.currentTime = 2.0;
      h.engine.update(
        h.ctx,
        h.masterGain,
        h.whiteBuf,
        h.pinkBuf,
        makeMusicState({ phase: 'combat', tide: 4 }),
        2.0,
      );

      // Even without transitioning to intermission, corrupted cooldown heals cleanly to -Infinity
      h.internals.lastTideClearCadenceSec = badCooldown;
      h.ctx.currentTime = 2.05;
      h.internals.nextStepTime = 2.25;
      h.engine.update(
        h.ctx,
        h.masterGain,
        h.whiteBuf,
        h.pinkBuf,
        makeMusicState({ phase: 'combat', tide: 4 }),
        2.05,
      );
      expect(h.internals.lastTideClearCadenceSec).toBe(Number.NEGATIVE_INFINITY);

      // Corrupt again right before combat -> intermission transition -> cadence MUST fire
      h.internals.lastTideClearCadenceSec = badCooldown;
      h.ctx.currentTime = 2.1;
      h.internals.nextStepTime = 2.3;
      const oscsBefore = h.ctx.oscillators.length;
      h.engine.update(
        h.ctx,
        h.masterGain,
        h.whiteBuf,
        h.pinkBuf,
        makeMusicState({ phase: 'intermission', tide: 4 }),
        2.1,
      );

      expect(
        h.ctx.oscillators.length,
        `tide clear cadence bad=${String(badCooldown)} must fire`,
      ).toBeGreaterThan(oscsBefore);
      expect(h.internals.lastTideClearCadenceSec).toBeCloseTo(2.1, 6);
      expect(h.ctx.violations).toEqual([]);

      h.engine.reset(false);
      expect(h.internals.lastTideClearCadenceSec).toBe(Number.NEGATIVE_INFINITY);
      expect(h.internals.lastOverheatRecoverySec).toBe(Number.NEGATIVE_INFINITY);
      h.engine.dispose();
    }
  });

  it('2D. sanitizes sampleBusGain, sampleFilterQ, and sampleDuckGain so AudioParam.setValueAtTime never receives NaN or out-of-range values', () => {
    const badScalars = [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -2, 25];

    // 1. sampleBusGain corruption -> rampBusGain & reset() stay finite in [0, 1]
    for (const bad of badScalars) {
      const h = createMusicHarness();
      h.ctx.currentTime = 1.0;
      h.engine.update(h.ctx, h.masterGain, h.whiteBuf, h.pinkBuf, makeMusicState(), 1.0);
      const busNode = h.internals.musicBus!;
      expect(busNode).not.toBeNull();

      // Corrupt start gain + start time (before ramp start)
      h.internals.busRampStartTime = 2.0;
      h.internals.busRampEndTime = 3.0;
      h.internals.busRampStartGain = bad;
      h.internals.busRampEndGain = bad;
      h.ctx.currentTime = 1.5;
      const opsBefore = busNode.gain.ops.length;
      expect(() => h.engine.setVolume(0.7)).not.toThrow();
      const setOps = busNode.gain.ops.slice(opsBefore).filter((o) => o.op === 'setValueAtTime');
      expect(setOps.length).toBeGreaterThan(0);
      for (const op of setOps) {
        expect(Number.isFinite(op.value)).toBe(true);
        expect(op.value).toBeGreaterThanOrEqual(0);
        expect(op.value).toBeLessThanOrEqual(1);
      }

      // Corrupt ramp times too (NaN / Infinity)
      h.internals.busRampStartTime = bad;
      h.internals.busRampEndTime = bad;
      h.internals.busRampEndGain = bad;
      h.ctx.currentTime = 1.8;
      expect(() => h.engine.setVolume(0.4)).not.toThrow();
      expect(Number.isFinite(h.internals.busRampStartTime)).toBe(true);
      expect(Number.isFinite(h.internals.busRampEndTime)).toBe(true);
      expect(Number.isFinite(h.internals.busRampStartGain)).toBe(true);
      expect(Number.isFinite(h.internals.busRampEndGain)).toBe(true);
      expect(h.ctx.violations).toEqual([]);
      h.engine.dispose();
    }

    // 2. sampleFilterQ corruption -> rampFilter stays finite in [0.5, 8] with fallback 1.0
    for (const bad of badScalars) {
      const h = createMusicHarness();
      h.ctx.currentTime = 1.0;
      h.engine.update(
        h.ctx,
        h.masterGain,
        h.whiteBuf,
        h.pinkBuf,
        makeMusicState({ phase: 'combat', combatIntensity: 0.2 }),
        1.0,
      );
      const filterNode = h.internals.musicFilter!;
      expect(filterNode).not.toBeNull();

      h.internals.qRampStartTime = 2.0;
      h.internals.qRampEndTime = 3.0;
      h.internals.qRampStartVal = bad;
      h.internals.qRampEndVal = bad;
      h.ctx.currentTime = 1.5;
      const opsBefore = filterNode.Q.ops.length;
      expect(() =>
        h.engine.update(
          h.ctx,
          h.masterGain,
          h.whiteBuf,
          h.pinkBuf,
          makeMusicState({ phase: 'boss_intro', bossWarningActive: true, bossWarningProgress: 0.9 }),
          1.5,
        ),
      ).not.toThrow();
      const qSetOps = filterNode.Q.ops.slice(opsBefore).filter((o) => o.op === 'setValueAtTime');
      expect(qSetOps.length).toBeGreaterThan(0);
      for (const op of qSetOps) {
        expect(Number.isFinite(op.value)).toBe(true);
        expect(op.value).toBeGreaterThanOrEqual(0.5);
        expect(op.value).toBeLessThanOrEqual(8);
        if (!Number.isFinite(bad)) {
          expect(op.value).toBe(1.0);
        }
      }

      // Corrupt Q ramp timestamps as well
      h.internals.qRampStartTime = bad;
      h.internals.qRampEndTime = bad;
      h.internals.qRampEndVal = bad;
      h.ctx.currentTime = 1.8;
      expect(() => h.engine.reset(false)).not.toThrow();
      expect(Number.isFinite(h.internals.qRampStartVal)).toBe(true);
      expect(h.internals.qRampStartVal).toBeGreaterThanOrEqual(0.5);
      expect(h.internals.qRampStartVal).toBeLessThanOrEqual(8);
      expect(h.ctx.violations).toEqual([]);
      h.engine.dispose();
    }

    // 3. sampleDuckGain corruption -> triggerDuck & getTelemetry stay finite in [0, 1] with 1.0 fallback
    for (const bad of badScalars) {
      const h = createMusicHarness();
      h.ctx.currentTime = 1.0;
      h.engine.update(h.ctx, h.masterGain, h.whiteBuf, h.pinkBuf, makeMusicState(), 1.0);
      const duckNode = h.internals.musicDuckGain!;
      expect(duckNode).not.toBeNull();

      // Corrupt start & target gain while inside hold/pre-start window
      h.internals.duckStartTime = 2.0;
      h.internals.duckAttackEndTime = 2.1;
      h.internals.duckHoldEndTime = 2.5;
      h.internals.duckReleaseEndTime = 3.0;
      h.internals.duckStartGain = bad;
      h.internals.duckTargetGain = bad;

      h.ctx.currentTime = 1.5;
      const telemetryDuck = h.engine.getTelemetry().duckGain;
      expect(Number.isFinite(telemetryDuck)).toBe(true);
      expect(telemetryDuck).toBeGreaterThanOrEqual(0);
      expect(telemetryDuck).toBeLessThanOrEqual(1);
      if (!Number.isFinite(bad)) {
        expect(telemetryDuck).toBe(1.0);
      }

      // Re-corrupt and invoke triggerDuck() -> setValueAtTime MUST NOT throw or emit NaN
      h.internals.duckStartGain = bad;
      h.internals.duckTargetGain = bad;
      h.internals.duckHoldEndTime = bad;
      const opsBefore = duckNode.gain.ops.length;
      expect(() => h.engine.triggerDuck(0.35, 0.02, 0.1, 0.25, 1.6)).not.toThrow();
      const duckSetOps = duckNode.gain.ops
        .slice(opsBefore)
        .filter((o) => o.op === 'setValueAtTime');
      expect(duckSetOps.length).toBeGreaterThan(0);
      for (const op of duckSetOps) {
        expect(Number.isFinite(op.value)).toBe(true);
        expect(op.value).toBeGreaterThanOrEqual(0);
        expect(op.value).toBeLessThanOrEqual(1);
      }
      if (!Number.isFinite(bad)) {
        expect(duckSetOps[0]!.value).toBe(1.0);
      }
      expect(h.ctx.violations).toEqual([]);
      h.engine.dispose();
    }
  });

  it('2E. observeTimeline heals non-finite and negative lastUpdateNowSec / highWaterNowSec without spurious voice wipe', () => {
    const corruptions: ReadonlyArray<{
      readonly label: string;
      readonly lastUpdate: number;
      readonly highWater: number;
    }> = [
      { label: 'highWater=NaN', lastUpdate: 5.0, highWater: Number.NaN },
      { label: 'highWater=+Inf', lastUpdate: 5.0, highWater: Number.POSITIVE_INFINITY },
      { label: 'highWater=-Inf', lastUpdate: 5.0, highWater: Number.NEGATIVE_INFINITY },
      { label: 'highWater=-2', lastUpdate: 5.0, highWater: -2 },
      { label: 'lastUpdate=NaN', lastUpdate: Number.NaN, highWater: 5.0 },
      { label: 'lastUpdate=+Inf', lastUpdate: Number.POSITIVE_INFINITY, highWater: 5.0 },
      { label: 'lastUpdate=-Inf', lastUpdate: Number.NEGATIVE_INFINITY, highWater: 5.0 },
      { label: 'lastUpdate=-5', lastUpdate: -5, highWater: 5.0 },
      { label: 'both=NaN', lastUpdate: Number.NaN, highWater: Number.NaN },
      { label: 'both=+Inf', lastUpdate: Number.POSITIVE_INFINITY, highWater: Number.POSITIVE_INFINITY },
    ];

    for (const c of corruptions) {
      const h = createMusicHarness();
      h.ctx.currentTime = 5.0;
      h.engine.update(h.ctx, h.masterGain, h.whiteBuf, h.pinkBuf, makeMusicState(), 5.0);
      expect(h.engine.getTelemetry().activeMusicVoices).toBeGreaterThan(0);
      const liveOscs = [...h.ctx.oscillators];
      expect(liveOscs.length).toBeGreaterThan(0);

      h.internals.lastUpdateNowSec = c.lastUpdate;
      h.internals.highWaterNowSec = c.highWater;

      // Forward tick to 5.03s: must heal timeline cleanly WITHOUT wiping live voices!
      h.ctx.currentTime = 5.03;
      h.engine.update(h.ctx, h.masterGain, h.whiteBuf, h.pinkBuf, makeMusicState(), 5.03);

      expect(h.internals.lastUpdateNowSec, c.label).toBeCloseTo(5.03, 6);
      expect(h.internals.highWaterNowSec, c.label).toBeCloseTo(5.03, 6);
      expect(h.engine.getTelemetry().activeMusicVoices, c.label).toBeGreaterThan(0);
      for (const osc of liveOscs) {
        expect(osc.disconnectCount, `${c.label}: live voices must survive clean heal`).toBe(0);
      }

      // Subsequent genuine backwards jump (5.03 -> 4.0) MUST still detect and clear stale voices
      h.ctx.currentTime = 4.0;
      h.engine.update(h.ctx, h.masterGain, h.whiteBuf, h.pinkBuf, makeMusicState(), 4.0);
      for (const osc of liveOscs) {
        expect(osc.disconnectCount, `${c.label}: genuine backwards jump must still clear`).toBeGreaterThanOrEqual(1);
      }

      expect(h.ctx.violations).toEqual([]);
      h.engine.dispose();
    }
  });
});

// ============================================================================
// R150-5 (Audio Part) [P2]: ProceduralSoundEngine Clock, Ramp & Duck Heal
// ============================================================================

describe('R150-5 (Audio Part) [P2]: ProceduralSoundEngine clock, ramp & sidechain duck self-healing', () => {
  it('5A. syncAudioClock self-heals non-finite, negative, or out-of-range lastObservedTimeSec without spurious backwards-clock recovery', () => {
    const badTimes = [
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      Number.NaN,
      -10,
      1e9 + 500,
    ];

    for (const badTime of badTimes) {
      const ctx = new StrictAudioContext();
      const engine = new ProceduralSoundEngine({
        contextFactory: () => ctx,
        seed: 0x1505a,
      });
      const internals = engine as unknown as SoundInternals;
      engine.unlock();

      // Establish active throttle entry and bunker alert tier at t = 5.0
      ctx.currentTime = 5.0;
      expect(engine.playBunkerCriticalAlert(0.1)).toBe(true);
      expect(internals.lastBunkerAlertTier).toBe(2);
      expect(internals.lastPlayedMs.size).toBeGreaterThan(0);

      const masterNode = internals.masterGain!;
      const masterOpsBefore = masterNode.gain.ops.length;

      // Corrupt lastObservedTimeSec and play within bunker-alert throttle window (5.02s)
      internals.lastObservedTimeSec = badTime;
      ctx.currentTime = 5.02;
      // If spurious backwards-clock recovery ran, lastPlayedMs would be wiped and this would return true!
      expect(
        engine.playBunkerCriticalAlert(0.1),
        `badTime=${String(badTime)} must NOT trigger spurious backwards-clock throttle wipe`,
      ).toBe(false);

      expect(internals.lastObservedTimeSec, `badTime=${String(badTime)}`).toBeCloseTo(5.02, 6);
      expect(internals.lastBunkerAlertTier, `badTime=${String(badTime)}`).toBe(2);
      expect(
        masterNode.gain.ops.length,
        `badTime=${String(badTime)} must NOT spuriously cancel/reanchor masterGain`,
      ).toBe(masterOpsBefore);

      // Legitimate backwards clock jump (5.02 -> 1.0) still triggers full recovery cleanly
      ctx.currentTime = 1.0;
      expect(engine.playBunkerCriticalAlert(0.1)).toBe(true);
      expect(internals.lastObservedTimeSec).toBeCloseTo(1.0, 6);
      expect(ctx.violations).toEqual([]);
      engine.dispose();
    }
  });

  it('5B. sampleCurrentMasterGain falls back cleanly to clamp01(effGain()) when rmpG0/rmpG1/rmpT0/rmpT1 are non-finite', () => {
    const badVals = [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY];
    const transitions: ReadonlyArray<{
      readonly label: string;
      readonly startMuted: boolean;
      readonly startVol: number;
      readonly trigger: (engine: ProceduralSoundEngine) => void;
      readonly expectedFallback: number;
    }> = [
      {
        label: 'volChange->0.6',
        startMuted: false,
        startVol: 0.72,
        trigger: (eng) => eng.setMasterVolume(0.6),
        expectedFallback: 0.6,
      },
      {
        label: 'mute->0',
        startMuted: false,
        startVol: 0.72,
        trigger: (eng) => eng.setMuted(true),
        expectedFallback: 0,
      },
      {
        label: 'unmute->0.72',
        startMuted: true,
        startVol: 0.72,
        trigger: (eng) => eng.setMuted(false),
        expectedFallback: 0.72,
      },
    ];

    for (const tr of transitions) {
      for (const bad of badVals) {
        for (const phase of ['before', 'mid', 'after', 'badTime'] as const) {
          const ctx = new StrictAudioContext();
          const engine = new ProceduralSoundEngine({
            contextFactory: () => ctx,
            seed: 0x1505b,
            settings: { muted: tr.startMuted, masterVolume: tr.startVol },
          });
          const internals = engine as unknown as SoundInternals;
          engine.unlock();

          const masterNode = internals.masterGain!;
          ctx.currentTime = 2.0;

          if (phase === 'before') {
            internals.rmpT0 = 3.0;
            internals.rmpT1 = 4.0;
            internals.rmpG0 = bad;
            internals.rmpG1 = 0.5;
          } else if (phase === 'mid') {
            internals.rmpT0 = 1.0;
            internals.rmpT1 = 3.0;
            internals.rmpG0 = bad;
            internals.rmpG1 = 0.5;
          } else if (phase === 'after') {
            internals.rmpT0 = 0.5;
            internals.rmpT1 = 1.0;
            internals.rmpG0 = 0.5;
            internals.rmpG1 = bad;
          } else {
            internals.rmpT0 = bad;
            internals.rmpT1 = bad;
            internals.rmpG0 = 0.5;
            internals.rmpG1 = bad;
          }

          const opsBefore = masterNode.gain.ops.length;
          expect(() => tr.trigger(engine)).not.toThrow();

          const setOps = masterNode.gain.ops
            .slice(opsBefore)
            .filter((o) => o.op === 'setValueAtTime');
          expect(
            setOps.length,
            `${tr.label} bad=${String(bad)} phase=${phase} must schedule setValueAtTime`,
          ).toBeGreaterThan(0);
          expect(setOps[0]!.value).toBeCloseTo(tr.expectedFallback, 6);
          expect(Number.isFinite(internals.rmpG0)).toBe(true);
          expect(Number.isFinite(internals.rmpG1)).toBe(true);
          expect(Number.isFinite(internals.rmpT0)).toBe(true);
          expect(Number.isFinite(internals.rmpT1)).toBe(true);
          expect(ctx.violations).toEqual([]);
          engine.dispose();
        }
      }
    }
  });

  it('5C. self-heals non-finite, negative, or out-of-range dckRaw and musicHeavyDuckUntilSec to 0 so P3 sidechain ducking never locks out', () => {
    const badDucks = [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      -5,
      1e9 + 1000,
    ];

    for (const badDuck of badDucks) {
      const ctx = new StrictAudioContext();
      const engine = new ProceduralSoundEngine({
        contextFactory: () => ctx,
        seed: 0x1505c,
      });
      const internals = engine as unknown as SoundInternals;
      engine.unlock();

      // Initialize live music subgraph
      ctx.currentTime = 2.0;
      engine.updateMusic(makeMusicState({ phase: 'combat', tide: 6 }), 2.0);
      expect(engine.getMusicTelemetry().initialized).toBe(true);
      expect(engine.getMusicTelemetry().playing).toBe(true);

      // Music subgraph gains: masterGain(0), voiceBus(1), musicDuckGain(2), musicBus(3)
      const duckGainNode = ctx.gains[2]!;
      expect(duckGainNode).toBeDefined();

      // 1) Corrupt dckRaw only -> P3 sidechain duck MUST heal dckRaw=0 and trigger duck (0.62)
      internals.dckRaw = badDuck;
      internals.musicHeavyDuckUntilSec = 0;
      ctx.currentTime = 2.5;
      const opsBeforeDck = duckGainNode.gain.ops.length;
      expect(engine.playTurretHit()).toBe(true);
      expect(internals.dckRaw, `dckRaw=${String(badDuck)} must heal to 0`).toBe(0);
      expect(
        duckGainNode.gain.ops.length,
        `dckRaw=${String(badDuck)} must NOT lock out P3 duck`,
      ).toBeGreaterThan(opsBeforeDck);

      // 2) Corrupt musicHeavyDuckUntilSec only -> P3 sidechain duck MUST heal to 0 and trigger duck
      internals.dckRaw = 0;
      internals.musicHeavyDuckUntilSec = badDuck;
      ctx.currentTime = 3.2;
      const opsBeforeHeavy = duckGainNode.gain.ops.length;
      expect(engine.playOverheatBlast()).toBe(true);
      expect(
        internals.musicHeavyDuckUntilSec,
        `musicHeavyDuckUntilSec=${String(badDuck)} must heal to 0`,
      ).toBe(0);
      expect(
        duckGainNode.gain.ops.length,
        `musicHeavyDuckUntilSec=${String(badDuck)} must NOT lock out P3 duck`,
      ).toBeGreaterThan(opsBeforeHeavy);

      // 3) Legitimate P4 heavy duck protection window still blocks P3 for 0.465s
      ctx.currentTime = 4.0;
      expect(engine.playBossSpawn('铁脊执潮者')).toBe(true);
      ctx.currentTime = 4.1;
      const opsDuringP4 = duckGainNode.gain.ops.length;
      expect(engine.playTurretHit()).toBe(true);
      expect(duckGainNode.gain.ops.length).toBe(opsDuringP4);

      expect(ctx.violations).toEqual([]);
      engine.dispose();
    }
  });

  it('5D. preserves MAX_MUSIC_VOICES headroom cap and zero violations across repeated corrupted updates', () => {
    const h = createMusicHarness();
    h.ctx.currentTime = 1.0;
    h.engine.update(h.ctx, h.masterGain, h.whiteBuf, h.pinkBuf, makeMusicState(), 1.0);

    for (let i = 0; i < 6; i += 1) {
      const t = 1.5 + i * 0.25;
      h.ctx.currentTime = t;
      h.internals.nextStepTime = Number.NaN;
      h.internals.stepIndex = Number.NaN;
      h.internals.barIndex = Number.NaN;
      h.internals.lastUpdateNowSec = Number.NaN;
      h.internals.highWaterNowSec = Number.POSITIVE_INFINITY;
      h.engine.update(h.ctx, h.masterGain, h.whiteBuf, h.pinkBuf, makeMusicState(), t);
      expect(h.engine.getTelemetry().activeMusicVoices).toBeLessThanOrEqual(MAX_MUSIC_VOICES);
    }
    expect(h.ctx.violations).toEqual([]);
    h.engine.dispose();
  });
});
