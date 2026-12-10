import { describe, expect, it, vi } from 'vitest';
import { MAX_VOICES, ProceduralSoundEngine } from '../src/audio/soundEngine.ts';
import type { SoundEngineEvent } from '../src/audio/soundEngine.ts';
import type { MusicStateInput } from '../src/audio/musicEngine.ts';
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
  TurretDelivery,
} from '../src/audio/types.ts';
import type { BossAbilityKind, BossAbilityPhase, SimEvent } from '../src/sim/types.ts';

type ParamOpKind = 'set' | 'lin' | 'exp' | 'cancel';

interface RecordedParamOp {
  readonly op: ParamOpKind;
  readonly value: number;
  readonly time: number;
  readonly prevValue: number;
  readonly prevTime: number | null;
}

class StrictAudioParam implements AudioParamLike {
  value: number;
  readonly ops: RecordedParamOp[] = [];
  throwOnCancel = false;
  private lastVal: number;
  private lastTime: number | null = null;
  private readonly label: string;
  private readonly onViolation: (msg: string) => void;
  private readonly onOp?: () => void;

  constructor(
    label: string,
    initialValue: number,
    onViolation: (msg: string) => void,
    onOp?: () => void,
  ) {
    this.label = label;
    this.value = initialValue;
    this.lastVal = initialValue;
    this.onViolation = onViolation;
    this.onOp = onOp;
  }

  setValueAtTime(v: number, t: number): void {
    this.onOp?.();
    if (!Number.isFinite(v) || !Number.isFinite(t) || t < 0) {
      const msg = `${this.label}.setValueAtTime invalid (${v}, ${t})`;
      this.onViolation(msg);
      throw new RangeError(msg);
    }
    this.ops.push({ op: 'set', value: v, time: t, prevValue: this.lastVal, prevTime: this.lastTime });
    this.value = v;
    this.lastVal = v;
    this.lastTime = t;
  }

  linearRampToValueAtTime(v: number, t: number): void {
    this.onOp?.();
    if (!Number.isFinite(v) || !Number.isFinite(t) || t < 0) {
      const msg = `${this.label}.linearRampToValueAtTime invalid (${v}, ${t})`;
      this.onViolation(msg);
      throw new RangeError(msg);
    }
    if (this.lastTime !== null && t < this.lastTime) {
      const msg = `${this.label}.linearRampToValueAtTime decreasing time (${this.lastTime} -> ${t})`;
      this.onViolation(msg);
      throw new RangeError(msg);
    }
    this.ops.push({ op: 'lin', value: v, time: t, prevValue: this.lastVal, prevTime: this.lastTime });
    this.value = v;
    this.lastVal = v;
    this.lastTime = t;
  }

  exponentialRampToValueAtTime(v: number, t: number): void {
    this.onOp?.();
    if (!Number.isFinite(v) || v < 0.0001) {
      const msg = `${this.label}.exponentialRampToValueAtTime target < 0.0001 (${v})`;
      this.onViolation(msg);
      throw new RangeError(msg);
    }
    if (!Number.isFinite(this.lastVal) || this.lastVal <= 0) {
      const msg = `${this.label}.exponentialRampToValueAtTime start <= 0 (${this.lastVal})`;
      this.onViolation(msg);
      throw new RangeError(msg);
    }
    if (!Number.isFinite(t) || t < 0) {
      const msg = `${this.label}.exponentialRampToValueAtTime invalid time (${t})`;
      this.onViolation(msg);
      throw new RangeError(msg);
    }
    if (this.lastTime !== null && t <= this.lastTime) {
      const msg = `${this.label}.exponentialRampToValueAtTime non-increasing time (${this.lastTime} -> ${t})`;
      this.onViolation(msg);
      throw new RangeError(msg);
    }
    this.ops.push({ op: 'exp', value: v, time: t, prevValue: this.lastVal, prevTime: this.lastTime });
    this.value = v;
    this.lastVal = v;
    this.lastTime = t;
  }

  cancelScheduledValues(t: number): void {
    this.onOp?.();
    if (this.throwOnCancel) {
      throw new Error(`Injected cancelScheduledValues failure on ${this.label}`);
    }
    if (!Number.isFinite(t) || t < 0) {
      const msg = `${this.label}.cancelScheduledValues invalid time (${t})`;
      this.onViolation(msg);
      throw new RangeError(msg);
    }
    this.ops.push({
      op: 'cancel',
      value: Number.NaN,
      time: t,
      prevValue: this.lastVal,
      prevTime: this.lastTime,
    });
    this.lastTime = null;
  }
}

class StrictAudioNode implements AudioNodeLike {
  disconnectCount = 0;

  connect(destination: AudioNodeLike): AudioNodeLike {
    return destination;
  }

  disconnect(): void {
    this.disconnectCount += 1;
  }
}

class StrictGainNode extends StrictAudioNode implements GainNodeLike {
  readonly gain: StrictAudioParam;

  constructor(label: string, onViolation: (msg: string) => void) {
    super();
    this.gain = new StrictAudioParam(`${label}.gain`, 1, onViolation);
  }
}

/**
 * Mirrors real browser Web Audio BiquadFilterNode which ALSO exposes a `.gain` AudioParam
 * (used for peaking/shelf filters). Ensures preemption fade logic never touches filter.gain!
 */
class StrictBiquadFilterNode extends StrictAudioNode implements BiquadFilterNodeLike {
  type: BiquadFilterType = 'lowpass';
  readonly frequency: StrictAudioParam;
  readonly Q: StrictAudioParam;
  readonly gain: StrictAudioParam;

  constructor(label: string, onViolation: (msg: string) => void, onFilterGainOp: () => void) {
    super();
    this.frequency = new StrictAudioParam(`${label}.frequency`, 350, onViolation);
    this.Q = new StrictAudioParam(`${label}.Q`, 1, onViolation);
    this.gain = new StrictAudioParam(`${label}.gain`, 0, onViolation, onFilterGainOp);
  }
}

class StrictCompressorNode extends StrictAudioNode implements DynamicsCompressorNodeLike {
  readonly threshold: StrictAudioParam;
  readonly knee: StrictAudioParam;
  readonly ratio: StrictAudioParam;
  readonly attack: StrictAudioParam;
  readonly release: StrictAudioParam;

  constructor(onViolation: (msg: string) => void) {
    super();
    this.threshold = new StrictAudioParam('comp.threshold', -24, onViolation);
    this.knee = new StrictAudioParam('comp.knee', 30, onViolation);
    this.ratio = new StrictAudioParam('comp.ratio', 12, onViolation);
    this.attack = new StrictAudioParam('comp.attack', 0.003, onViolation);
    this.release = new StrictAudioParam('comp.release', 0.25, onViolation);
  }
}

class StrictAudioBuffer implements AudioBufferLike {
  readonly length: number;
  readonly sampleRate: number;
  private readonly data: Float32Array;

  constructor(length: number, sampleRate: number) {
    this.length = length;
    this.sampleRate = sampleRate;
    this.data = new Float32Array(length);
  }

  getChannelData(_channel: number): Float32Array {
    return this.data;
  }
}

interface StrictSourceNode extends StrictAudioNode {
  readonly startedAt: number | null;
  readonly stoppedAt: number | null;
  readonly stopCalls: number;
  readonly stopTimes: readonly (number | undefined)[];
  triggerEnded(): void;
}

class StrictOscillatorNode extends StrictAudioNode implements OscillatorNodeLike, StrictSourceNode {
  type: OscillatorType = 'sine';
  readonly frequency: StrictAudioParam;
  onended: AudioEndedHandler | null = null;
  startedAt: number | null = null;
  stoppedAt: number | null = null;
  stopCalls = 0;
  readonly stopTimes: Array<number | undefined> = [];
  throwOnStart = false;
  private endedFired = false;
  private readonly label: string;
  private readonly getCurrentTime: () => number;
  private readonly isSyncEndOnPastStop: () => boolean;
  private readonly onSourceViolation: (msg: string) => void;

  constructor(
    label: string,
    getCurrentTime: () => number,
    isSyncEndOnPastStop: () => boolean,
    onParamViolation: (msg: string) => void,
    onSourceViolation: (msg: string) => void,
  ) {
    super();
    this.label = label;
    this.getCurrentTime = getCurrentTime;
    this.isSyncEndOnPastStop = isSyncEndOnPastStop;
    this.frequency = new StrictAudioParam(`${label}.frequency`, 440, onParamViolation);
    this.onSourceViolation = onSourceViolation;
  }

  start(when = 0): void {
    if (this.throwOnStart) {
      throw new Error(`Injected start failure on ${this.label}`);
    }
    if (!Number.isFinite(when) || when < 0) {
      const msg = `${this.label}.start invalid time (${when})`;
      this.onSourceViolation(msg);
      throw new RangeError(msg);
    }
    this.startedAt = when;
  }

  stop(when?: number): void {
    this.stopCalls += 1;
    this.stopTimes.push(when);
    if (when !== undefined) {
      if (!Number.isFinite(when) || when < 0) {
        const msg = `${this.label}.stop invalid time (${when})`;
        this.onSourceViolation(msg);
        throw new RangeError(msg);
      }
      if (this.startedAt !== null && when < this.startedAt) {
        const msg = `${this.label}.stop(${when}) < start(${this.startedAt})`;
        this.onSourceViolation(msg);
        throw new RangeError(msg);
      }
      this.stoppedAt = when;
      if (this.isSyncEndOnPastStop() && when <= this.getCurrentTime()) {
        this.triggerEnded();
      }
    }
  }

  triggerEnded(): void {
    if (this.endedFired) {
      return;
    }
    this.endedFired = true;
    const handler = this.onended;
    if (handler !== null) {
      (handler as () => void)();
    }
  }
}

class StrictBufferSourceNode
  extends StrictAudioNode
  implements AudioBufferSourceNodeLike, StrictSourceNode
{
  buffer: AudioBufferLike | null = null;
  loop = false;
  onended: AudioEndedHandler | null = null;
  startedAt: number | null = null;
  startedOffset: number | undefined = undefined;
  stoppedAt: number | null = null;
  stopCalls = 0;
  readonly stopTimes: Array<number | undefined> = [];
  private endedFired = false;
  private readonly label: string;
  private readonly getCurrentTime: () => number;
  private readonly isSyncEndOnPastStop: () => boolean;
  private readonly onSourceViolation: (msg: string) => void;

  constructor(
    label: string,
    getCurrentTime: () => number,
    isSyncEndOnPastStop: () => boolean,
    onSourceViolation: (msg: string) => void,
  ) {
    super();
    this.label = label;
    this.getCurrentTime = getCurrentTime;
    this.isSyncEndOnPastStop = isSyncEndOnPastStop;
    this.onSourceViolation = onSourceViolation;
  }

  start(when = 0, offset?: number, duration?: number): void {
    if (!Number.isFinite(when) || when < 0) {
      const msg = `${this.label}.start invalid time (${when})`;
      this.onSourceViolation(msg);
      throw new RangeError(msg);
    }
    if (offset !== undefined) {
      const bufDur =
        this.buffer !== null && this.buffer.sampleRate > 0
          ? this.buffer.length / this.buffer.sampleRate
          : 0;
      if (!Number.isFinite(offset) || offset < 0 || (bufDur > 0 && offset >= bufDur)) {
        const msg = `${this.label}.start invalid offset (${offset}) for buffer duration ${bufDur}`;
        this.onSourceViolation(msg);
        throw new RangeError(msg);
      }
    }
    if (duration !== undefined && (!Number.isFinite(duration) || duration < 0)) {
      const msg = `${this.label}.start invalid duration (${duration})`;
      this.onSourceViolation(msg);
      throw new RangeError(msg);
    }
    this.startedAt = when;
    this.startedOffset = offset;
  }

  stop(when?: number): void {
    this.stopCalls += 1;
    this.stopTimes.push(when);
    if (when !== undefined) {
      if (!Number.isFinite(when) || when < 0) {
        const msg = `${this.label}.stop invalid time (${when})`;
        this.onSourceViolation(msg);
        throw new RangeError(msg);
      }
      if (this.startedAt !== null && when < this.startedAt) {
        const msg = `${this.label}.stop(${when}) < start(${this.startedAt})`;
        this.onSourceViolation(msg);
        throw new RangeError(msg);
      }
      this.stoppedAt = when;
      if (this.isSyncEndOnPastStop() && when <= this.getCurrentTime()) {
        this.triggerEnded();
      }
    }
  }

  triggerEnded(): void {
    if (this.endedFired) {
      return;
    }
    this.endedFired = true;
    const handler = this.onended;
    if (handler !== null) {
      (handler as () => void)();
    }
  }
}

class StrictAudioContext implements AudioContextLike {
  state: AudioContextStateLike = 'running';
  currentTime = 0;
  syncEndOnPastStop = false;
  readonly sampleRate = 44100;
  readonly destination = new StrictAudioNode();

  readonly oscs: StrictOscillatorNode[] = [];
  readonly bufs: StrictBufferSourceNode[] = [];
  readonly gains: StrictGainNode[] = [];
  readonly filters: StrictBiquadFilterNode[] = [];
  readonly compressors: StrictCompressorNode[] = [];
  readonly buffers: StrictAudioBuffer[] = [];
  readonly voiceNodes: StrictAudioNode[] = [];

  readonly paramViolations: string[] = [];
  readonly sourceViolations: string[] = [];
  filterGainOps = 0;
  private graphInitialized = false;

  markGraphInitialized(): void {
    this.graphInitialized = true;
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
    const node = new StrictOscillatorNode(
      `osc[${this.oscs.length}]`,
      () => this.currentTime,
      () => this.syncEndOnPastStop,
      (msg) => this.paramViolations.push(msg),
      (msg) => this.sourceViolations.push(msg),
    );
    this.oscs.push(node);
    if (this.graphInitialized) {
      this.voiceNodes.push(node);
    }
    return node;
  }

  createGain(): GainNodeLike {
    const node = new StrictGainNode(`gain[${this.gains.length}]`, (msg) =>
      this.paramViolations.push(msg),
    );
    this.gains.push(node);
    if (this.graphInitialized) {
      this.voiceNodes.push(node);
    }
    return node;
  }

  createBiquadFilter(): BiquadFilterNodeLike {
    const node = new StrictBiquadFilterNode(
      `filter[${this.filters.length}]`,
      (msg) => this.paramViolations.push(msg),
      () => {
        this.filterGainOps += 1;
      },
    );
    this.filters.push(node);
    if (this.graphInitialized) {
      this.voiceNodes.push(node);
    }
    return node;
  }

  createBuffer(_channels: number, length: number, sampleRate: number): AudioBufferLike {
    const buf = new StrictAudioBuffer(length, sampleRate);
    this.buffers.push(buf);
    return buf;
  }

  createBufferSource(): AudioBufferSourceNodeLike {
    const node = new StrictBufferSourceNode(
      `buf[${this.bufs.length}]`,
      () => this.currentTime,
      () => this.syncEndOnPastStop,
      (msg) => this.sourceViolations.push(msg),
    );
    this.bufs.push(node);
    if (this.graphInitialized) {
      this.voiceNodes.push(node);
    }
    return node;
  }

  createDynamicsCompressor(): DynamicsCompressorNodeLike {
    const node = new StrictCompressorNode((msg) => this.paramViolations.push(msg));
    this.compressors.push(node);
    return node;
  }

  advanceTime(deltaSec: number): void {
    this.currentTime += deltaSec;
  }

  triggerEndedFor(sources: readonly StrictSourceNode[]): void {
    for (let i = 0; i < sources.length; i += 1) {
      sources[i]!.triggerEnded();
    }
  }
}

function createStrictHarness(options: { maxVoices?: number; seed?: number } = {}) {
  const ctx = new StrictAudioContext();
  const engine = new ProceduralSoundEngine({
    contextFactory: () => ctx,
    maxVoices: options.maxVoices,
    seed: options.seed ?? 0x42001,
  });
  engine.unlock();
  // Verify initializeGraph invariant: exact 2 GainNodes, 1 Compressor, 2 AudioBuffers.
  expect(ctx.gains.length).toBe(2);
  expect(ctx.compressors.length).toBe(1);
  expect(ctx.buffers.length).toBe(2);
  ctx.markGraphInitialized();
  ctx.currentTime = 1.0;
  return { ctx, engine };
}

function assertClickFreeFadeEnvelope(
  gainNode: StrictGainNode,
  expectedFadeStart: number,
  expectedAnchorGain?: number,
): void {
  const ops = gainNode.gain.ops;
  expect(ops.length).toBeGreaterThanOrEqual(8);
  const cancelOp = ops[ops.length - 4]!;
  const anchorOp = ops[ops.length - 3]!;
  const expOp = ops[ops.length - 2]!;
  const linOp = ops[ops.length - 1]!;

  expect(cancelOp.op).toBe('cancel');
  expect(cancelOp.time).toBeCloseTo(expectedFadeStart, 5);
  expect(anchorOp.op).toBe('set');
  expect(anchorOp.time).toBeCloseTo(expectedFadeStart, 5);
  expect(anchorOp.value).toBeGreaterThanOrEqual(0.0001);
  if (expectedAnchorGain !== undefined) {
    expect(anchorOp.value).toBeCloseTo(expectedAnchorGain, 5);
  }
  expect(expOp.op).toBe('exp');
  expect(expOp.value).toBeCloseTo(0.0001, 6);
  expect(expOp.time - anchorOp.time).toBeCloseTo(0.002, 5);
  expect(linOp.op).toBe('lin');
  expect(linOp.value).toBe(0);
  expect(linOp.time - expOp.time).toBeCloseTo(0.005, 5);
}

describe('M4.2 Click-Free Preemption Fade-Out, Category-Budget-Aware Preemption & 200-Asher Stress Benchmark', () => {
  describe('1. Click-Free Preemption Fade-Out & Bounded fadingVoiceHandles', () => {
    it('schedules exact 7ms click-free fade (2ms exp(0.0001) + 5ms lin(0)) from live gain, clamps stop >= start, and never mutates BiquadFilterNode.gain', () => {
      const { ctx, engine } = createStrictHarness({ maxVoices: 1, seed: 0x42101 });

      // Play a filtered multi-layer voice (fire:heavy_cannon has 1 osc + 1 filtered noise buffer)
      const oscIdx = ctx.oscs.length;
      const bufIdx = ctx.bufs.length;
      const gainStart = ctx.gains.length;
      expect(engine.playFire('ridgebreaker')).toBe(true);
      const voiceGains = ctx.gains.slice(gainStart);
      expect(voiceGains.length).toBe(2);

      // Advance 25ms and preempt with Priority 3 overheat (NO manual gain.value hack: must sample live ADR envelope analytically!)
      ctx.advanceTime(0.025);
      const fadeStart = ctx.currentTime;
      expect(engine.playOverheat(true)).toBe(true);

      // Immediately after preemption: activeVoices stays exact at 1, fadingVoices === 1, preemptCount === 1
      const midSnap = engine.getTelemetry();
      expect(midSnap.activeVoices).toBe(1);
      expect(midSnap.fadingVoices).toBe(1);
      expect(midSnap.preemptCount).toBe(1);

      // Both voice GainNodes received the exact 7ms anti-click fade anchored from real live analytical gain (> 0.05)
      assertClickFreeFadeEnvelope(voiceGains[0]!, fadeStart);
      assertClickFreeFadeEnvelope(voiceGains[1]!, fadeStart);
      expect(voiceGains[0]!.gain.ops[voiceGains[0]!.gain.ops.length - 3]!.value).toBeGreaterThan(
        0.05,
      );
      expect(voiceGains[1]!.gain.ops[voiceGains[1]!.gain.ops.length - 3]!.value).toBeGreaterThan(
        0.05,
      );

      // Both sources received scheduled stop at fadeStart + 0.010 (>= startTime) and stay connected during fade
      const osc = ctx.oscs[oscIdx]!;
      const buf = ctx.bufs[bufIdx]!;
      expect(osc.stopCalls).toBe(2);
      expect(buf.stopCalls).toBe(2);
      expect(osc.stoppedAt).toBeCloseTo(fadeStart + 0.01, 5);
      expect(buf.stoppedAt).toBeCloseTo(fadeStart + 0.01, 5);
      expect(osc.disconnectCount).toBe(0);
      expect(voiceGains[0]!.disconnectCount).toBe(0);

      // Real-browser safety: BiquadFilterNode.gain was NEVER touched!
      expect(ctx.filterGainOps).toBe(0);

      // Multi-stage voice with future startOffsetSec (+580ms in playBossClimaxDeath): stop clamps >= entry.startTime
      ctx.advanceTime(0.02); // prunes prior fading voice cleanly
      expect(engine.getTelemetry().fadingVoices).toBe(0);
      expect(osc.disconnectCount).toBeGreaterThanOrEqual(1);
      expect(buf.disconnectCount).toBeGreaterThanOrEqual(1);
      expect(voiceGains[0]!.disconnectCount).toBeGreaterThanOrEqual(1);
      expect(voiceGains[1]!.disconnectCount).toBeGreaterThanOrEqual(1);

      const climaxOscStart = ctx.oscs.length;
      const climaxGainStart = ctx.gains.length;
      expect(engine.playBossClimaxDeath()).toBe(true);
      const climaxOscs = ctx.oscs.slice(climaxOscStart);
      const climaxGains = ctx.gains.slice(climaxGainStart);
      // Verify some climax oscillators genuinely start in the future (+580ms)
      expect(climaxOscs.some((o) => (o.startedAt ?? 0) > ctx.currentTime + 0.5)).toBe(true);

      // Replace climax at +190ms (past 180ms cooldown while +580ms stage is still in the future!)
      ctx.advanceTime(0.19);
      const climaxFadeStart = ctx.currentTime;
      expect(engine.playBossClimaxDeath()).toBe(true);
      expect(ctx.sourceViolations).toEqual([]);
      expect(ctx.paramViolations).toEqual([]);
      for (const g of climaxGains) {
        const firstOpTime = g.gain.ops[0]?.time ?? 0;
        if (firstOpTime > climaxFadeStart) {
          // Future unstarted layers must be silenced cleanly to pure 0 without turning on early
          const last = g.gain.ops[g.gain.ops.length - 1]!;
          expect(last.op).toBe('set');
          expect(last.value).toBe(0);
          expect(last.time).toBeCloseTo(climaxFadeStart, 5);
        } else {
          assertClickFreeFadeEnvelope(g, climaxFadeStart);
        }
      }
      for (const o of climaxOscs) {
        expect(o.stoppedAt).toBeGreaterThanOrEqual(o.startedAt ?? 0);
      }

      engine.dispose();
      expect(ctx.paramViolations).toEqual([]);
      expect(ctx.sourceViolations).toEqual([]);
      expect(ctx.filterGainOps).toBe(0);
      for (const node of ctx.voiceNodes) {
        expect(node.disconnectCount).toBeGreaterThanOrEqual(1);
      }
    });

    it('cleans up fading voices with zero leaks across onended, pruneExpiredVoices (+12ms), backwards clock rollback, and dispose()', () => {
      // (a) onended cleanup
      {
        const { ctx, engine } = createStrictHarness({ maxVoices: 1, seed: 0x42102 });
        const oscIdx = ctx.oscs.length;
        const bufIdx = ctx.bufs.length;
        expect(engine.playFire('ridgebreaker')).toBe(true);
        ctx.advanceTime(0.01);
        expect(engine.playOverheat(true)).toBe(true);
        expect(engine.getTelemetry().fadingVoices).toBe(1);
        ctx.triggerEndedFor([ctx.oscs[oscIdx]!, ctx.bufs[bufIdx]!]);
        expect(engine.getTelemetry().fadingVoices).toBe(0);
        expect(ctx.oscs[oscIdx]!.disconnectCount).toBeGreaterThanOrEqual(1);
        expect(ctx.bufs[bufIdx]!.disconnectCount).toBeGreaterThanOrEqual(1);
        engine.dispose();
      }

      // (b) pruneExpiredVoices at +12ms without onended
      {
        const { ctx, engine } = createStrictHarness({ maxVoices: 1, seed: 0x42103 });
        const nodeStart = ctx.voiceNodes.length;
        expect(engine.playFire('mawbore')).toBe(true);
        const victimNodes = ctx.voiceNodes.slice(nodeStart);
        ctx.advanceTime(0.01);
        expect(engine.playOverheat(true)).toBe(true);
        // At +10ms (< 12ms expiry) still fading
        ctx.advanceTime(0.01);
        expect(engine.getTelemetry().fadingVoices).toBe(1);
        // At +13ms (>= 12ms expiry) pruned & disconnected
        ctx.advanceTime(0.003);
        expect(engine.getTelemetry().fadingVoices).toBe(0);
        for (const n of victimNodes) {
          expect(n.disconnectCount).toBeGreaterThanOrEqual(1);
        }
        engine.dispose();
      }

      // (c) Backwards clock rollback immediately releases all fading voices
      {
        const { ctx, engine } = createStrictHarness({ maxVoices: 1, seed: 0x42104 });
        ctx.currentTime = 10.0;
        const nodeStart = ctx.voiceNodes.length;
        expect(engine.playFire('tidereel')).toBe(true);
        const victimNodes = ctx.voiceNodes.slice(nodeStart);
        ctx.advanceTime(0.01);
        expect(engine.playBossSpawn()).toBe(true);
        expect(engine.getTelemetry().fadingVoices).toBe(1);

        ctx.currentTime = 0.0; // clock jump backwards
        expect(engine.getTelemetry().fadingVoices).toBe(0);
        expect(engine.getTelemetry().activeVoices).toBe(0);
        for (const n of victimNodes) {
          expect(n.disconnectCount).toBeGreaterThanOrEqual(1);
        }
        engine.dispose();
      }

      // (d) dispose() while fading handles are active disconnects every node
      {
        const { ctx, engine } = createStrictHarness({ maxVoices: 1, seed: 0x42105 });
        expect(engine.playFire('ridgebreaker')).toBe(true);
        ctx.advanceTime(0.005);
        expect(engine.playOverheat(true)).toBe(true);
        ctx.advanceTime(0.002);
        expect(engine.playBossSpawn()).toBe(true);
        expect(engine.getTelemetry().fadingVoices).toBe(2);

        engine.dispose();
        expect(engine.getTelemetry().fadingVoices).toBe(0);
        expect(engine.getTelemetry().activeVoices).toBe(0);
        for (const n of ctx.voiceNodes) {
          expect(n.disconnectCount).toBeGreaterThanOrEqual(1);
        }
      }
    });

    it('bounds fadingVoiceHandles strictly <= 32 with earliest-expiry overflow eviction and falls back safely on gain param errors', () => {
      const { ctx, engine } = createStrictHarness({ maxVoices: 4, seed: 0x42106 });

      // Trigger 40 rapid singleVoice replacements spaced 0.1ms apart (total span 4ms < 12ms expiry)
      const voiceGroups: StrictAudioNode[][] = [];
      for (let i = 0; i < 40; i += 1) {
        const start = ctx.voiceNodes.length;
        expect(engine.playBossSpawn()).toBe(true);
        voiceGroups.push(ctx.voiceNodes.slice(start));
        // Fading count MUST NEVER exceed 32!
        expect(engine.getTelemetry().fadingVoices).toBeLessThanOrEqual(32);
        ctx.advanceTime(0.0001);
      }

      // 39 preemptions occurred (voice #0..#38 faded, voice #39 active):
      // oldest 7 (#0..#6) were evicted on overflow, newest 32 (#7..#38) remain fading!
      expect(engine.getTelemetry().preemptCount).toBe(39);
      expect(engine.getTelemetry().fadingVoices).toBe(32);
      expect(engine.getTelemetry().activeVoices).toBe(1);

      for (let i = 0; i < 7; i += 1) {
        for (const n of voiceGroups[i]!) {
          expect(n.disconnectCount, `overflow-evicted group[${i}] disconnected`).toBeGreaterThanOrEqual(1);
        }
      }
      for (let i = 7; i < 39; i += 1) {
        for (const n of voiceGroups[i]!) {
          expect(n.disconnectCount, `still-fading group[${i}] still connected`).toBe(0);
        }
      }

      // Advance 15ms -> all 32 remaining fading voices expire and disconnect cleanly
      ctx.advanceTime(0.015);
      expect(engine.getTelemetry().fadingVoices).toBe(0);
      for (let i = 0; i < 39; i += 1) {
        for (const n of voiceGroups[i]!) {
          expect(n.disconnectCount, `expired group[${i}] disconnected`).toBeGreaterThanOrEqual(1);
        }
      }

      // Fault injection: gain.cancelScheduledValues throws -> gracefully falls back to hard release(true)
      const failStart = ctx.gains.length;
      const failNodeStart = ctx.voiceNodes.length;
      expect(engine.playBossSpawn()).toBe(true);
      const failNodes = ctx.voiceNodes.slice(failNodeStart);
      ctx.advanceTime(0.02); // expire prior voice #39's fade so fadingVoices is cleanly 0 before fault check
      expect(engine.getTelemetry().fadingVoices).toBe(0);
      ctx.gains[failStart]!.gain.throwOnCancel = true;
      ctx.advanceTime(0.002);
      expect(() => engine.playBossSpawn()).not.toThrow();
      expect(engine.getTelemetry().fadingVoices).toBe(0);
      for (const n of failNodes) {
        expect(n.disconnectCount).toBeGreaterThanOrEqual(1);
      }

      engine.dispose();
      expect(ctx.paramViolations).toEqual([]);
      expect(ctx.sourceViolations).toEqual([]);
    });

    it('[Audit P1-1 & P1-2] analytically samples live ADR gain without relying on AudioParam.value (no 0.0001 click snap) and silences/detaches future-offset layers without orphaning oscillators', () => {
      // [P1-1] Un-mutated StrictAudioParam (gain.value === 0 after scheduleADREnvelope) must STILL fade from real live envelope amplitude (> 0.05), NOT snap to 0.0001!
      {
        const { ctx, engine } = createStrictHarness({ maxVoices: 1, seed: 0x42901 });
        const gainStart = ctx.gains.length;
        expect(engine.playFire('ridgebreaker')).toBe(true);
        const voiceGains = ctx.gains.slice(gainStart);
        expect(voiceGains.length).toBe(2);
        // Confirm mock AudioParam.value is 0 (matching scheduleADREnvelope tail / real browser lag)
        expect(voiceGains[0]!.gain.value).toBe(0);
        expect(voiceGains[1]!.gain.value).toBe(0);

        ctx.advanceTime(0.025);
        const fadeStart = ctx.currentTime;
        expect(engine.playOverheat(true)).toBe(true);
        expect(engine.getTelemetry().fadingVoices).toBe(1);

        // Both active layers MUST anchor at real analytical mid-envelope gain (> 0.05), NOT degenerate 0.0001 snap!
        for (const g of voiceGains) {
          const ops = g.gain.ops;
          const anchor = ops[ops.length - 3]!;
          const expOp = ops[ops.length - 2]!;
          const linOp = ops[ops.length - 1]!;
          expect(anchor.op).toBe('set');
          expect(anchor.time).toBeCloseTo(fadeStart, 5);
          expect(anchor.value).toBeGreaterThan(0.05);
          expect(expOp.op).toBe('exp');
          expect(expOp.value).toBeCloseTo(0.0001, 6);
          expect(expOp.time - anchor.time).toBeCloseTo(0.002, 5);
          expect(linOp.op).toBe('lin');
          expect(linOp.value).toBe(0);
          expect(linOp.time - expOp.time).toBeCloseTo(0.005, 5);
        }

        ctx.advanceTime(0.015);
        expect(engine.getTelemetry().fadingVoices).toBe(0);
        engine.dispose();
        expect(ctx.paramViolations).toEqual([]);
        expect(ctx.sourceViolations).toEqual([]);
      }

      // [P1-2] Multi-stage playBossClimaxDeath preempted at +190ms: future layers (+245ms..+580ms) must be silenced to pure 0, stopped at startedAt, and immediately detached (never turned on early or orphaned)
      {
        const { ctx, engine } = createStrictHarness({ maxVoices: 1, seed: 0x42902 });
        const oscStart = ctx.oscs.length;
        const gainStart = ctx.gains.length;
        expect(engine.playBossClimaxDeath()).toBe(true);
        const climaxOscs = ctx.oscs.slice(oscStart);
        const climaxGains = ctx.gains.slice(gainStart);

        ctx.advanceTime(0.19);
        const fadeStart = ctx.currentTime;
        expect(engine.playBossClimaxDeath()).toBe(true);

        const futureOscs = climaxOscs.filter((o) => (o.startedAt ?? 0) > fadeStart);
        expect(futureOscs.length).toBeGreaterThan(0);
        for (const o of futureOscs) {
          expect(o.stoppedAt).toBeCloseTo(o.startedAt ?? 0, 6);
          expect(o.onended).toBeNull();
          expect(o.disconnectCount).toBeGreaterThanOrEqual(1);
        }

        // Future gains (first scheduled setValueAtTime time > fadeStart) must end with setValueAtTime(0, fadeStart), NOT raised to >= 0.0001!
        const futureGains = climaxGains.filter((g) => (g.gain.ops[0]?.time ?? 0) > fadeStart);
        expect(futureGains.length).toBeGreaterThan(0);
        for (const g of futureGains) {
          const ops = g.gain.ops;
          const cancel = ops[ops.length - 2]!;
          const zeroAnchor = ops[ops.length - 1]!;
          expect(cancel.op).toBe('cancel');
          expect(cancel.time).toBeCloseTo(fadeStart, 5);
          expect(zeroAnchor.op).toBe('set');
          expect(zeroAnchor.value).toBe(0);
          expect(zeroAnchor.time).toBeCloseTo(fadeStart, 5);
        }

        // Started gains (first op time <= fadeStart) must receive exact 7ms click-free fade; live active layers fade from real analytical amplitude (not snapped to 0.0001)
        const startedGains = climaxGains.filter((g) => (g.gain.ops[0]?.time ?? 0) <= fadeStart);
        expect(startedGains.length).toBeGreaterThan(0);
        let maxStartedAnchor = 0;
        for (const g of startedGains) {
          assertClickFreeFadeEnvelope(g, fadeStart);
          const anchor = g.gain.ops[g.gain.ops.length - 3]!;
          if (anchor.value > maxStartedAnchor) {
            maxStartedAnchor = anchor.value;
          }
        }
        // Sustained furnace rumble & Stage 2 layers at +190ms are still loudly active (> 0.05)
        expect(maxStartedAnchor).toBeGreaterThan(0.05);

        ctx.advanceTime(0.015);
        expect(engine.getTelemetry().fadingVoices).toBe(0);
        engine.dispose();
        expect(ctx.paramViolations).toEqual([]);
        expect(ctx.sourceViolations).toEqual([]);
      }
    });

    it('[Red-Team R1 | P1-1] does not leak a dead handle into fadingVoiceHandles when safeStop() triggers onended synchronously during the VOICE_EXPIRY_MARGIN_SEC window', () => {
      const { ctx, engine } = createStrictHarness({ maxVoices: 1, seed: 0x42107 });
      ctx.syncEndOnPastStop = true;

      // ashrain autocannon: duration 0.060s -> stopTime = 1.065s, expiresAtSec = 1.085s
      const nodeStart = ctx.voiceNodes.length;
      expect(engine.playFire('ashrain', 0.2)).toBe(true);
      const victimNodes = ctx.voiceNodes.slice(nodeStart);
      expect(engine.getTelemetry().activeVoices).toBe(1);

      // Advance into the 20ms [stopTime, expiresAtSec] margin window (1.072s: stopTime <= now < expiresAtSec)
      ctx.advanceTime(0.072);
      expect(engine.getTelemetry().activeVoices).toBe(1);

      // Preempt with P3 overheat: safeStop(source, 1.065) fires onended synchronously -> handle.release(false)
      expect(engine.playOverheat(true)).toBe(true);

      // MUST NOT push an already-released dead handle into fadingVoiceHandles!
      const internal = engine as unknown as { fadingVoiceHandles: unknown[] };
      expect(engine.getTelemetry().fadingVoices).toBe(0);
      expect(internal.fadingVoiceHandles.length).toBe(0);
      for (const n of victimNodes) {
        expect(n.disconnectCount).toBeGreaterThanOrEqual(1);
      }

      // Advancing past fade expiry must keep fadingVoices === 0 with zero stuck dead handles
      ctx.advanceTime(0.02);
      expect(engine.getTelemetry().fadingVoices).toBe(0);
      expect(internal.fadingVoiceHandles.length).toBe(0);

      engine.dispose();
      expect(ctx.paramViolations).toEqual([]);
      expect(ctx.sourceViolations).toEqual([]);
    });

    it('[Red-Team R1 | P2-2] stays immune to poisoned gain.value (NaN, +-Infinity, negative) via analytical ADR sampling and preserves strict fade invariants at near-ceiling ctx.currentTime = 1e9', () => {
      // (a) Poisoned node.gain.value values are bypassed by analytical ADR sampling (smooth live fade > 0.05, zero paramViolations)
      const poisonedValues = [
        Number.NaN,
        Number.POSITIVE_INFINITY,
        Number.NEGATIVE_INFINITY,
        -0.5,
      ] as const;
      for (let i = 0; i < poisonedValues.length; i += 1) {
        const badVal = poisonedValues[i]!;
        const { ctx, engine } = createStrictHarness({ maxVoices: 1, seed: 0x42120 + i });
        const gainStart = ctx.gains.length;
        expect(engine.playFire('ridgebreaker')).toBe(true);
        const voiceGains = ctx.gains.slice(gainStart);
        expect(voiceGains.length).toBe(2);
        voiceGains[0]!.gain.value = badVal;
        voiceGains[1]!.gain.value = badVal;

        ctx.advanceTime(0.01);
        const fadeStart = ctx.currentTime;
        expect(engine.playOverheat(true)).toBe(true);
        expect(engine.getTelemetry().fadingVoices).toBe(1);
        // Analytical ADR sampling is completely immune to poisoned AudioParam.value (still fades smoothly from live gain > 0.05!)
        assertClickFreeFadeEnvelope(voiceGains[0]!, fadeStart);
        assertClickFreeFadeEnvelope(voiceGains[1]!, fadeStart);
        expect(voiceGains[0]!.gain.ops[voiceGains[0]!.gain.ops.length - 3]!.value).toBeGreaterThan(
          0.05,
        );
        expect(voiceGains[1]!.gain.ops[voiceGains[1]!.gain.ops.length - 3]!.value).toBeGreaterThan(
          0.05,
        );

        ctx.advanceTime(0.015);
        expect(engine.getTelemetry().fadingVoices).toBe(0);
        expect(voiceGains[0]!.disconnectCount).toBeGreaterThanOrEqual(1);
        expect(ctx.paramViolations).toEqual([]);
        expect(ctx.sourceViolations).toEqual([]);
        engine.dispose();
      }

      // (b) Near-ceiling ctx.currentTime = 1e9 (MAX_SAFE_AUDIO_TIME_SEC): strictly increasing fade times + clean post-fade prune
      {
        const { ctx, engine } = createStrictHarness({ maxVoices: 1, seed: 0x42130 });
        ctx.currentTime = 1e9 - 0.05;
        const oscIdx = ctx.oscs.length;
        const gainStart = ctx.gains.length;
        expect(engine.playFire('ridgebreaker')).toBe(true);
        const voiceGains = ctx.gains.slice(gainStart);

        ctx.currentTime = 1e9;
        const fadeStart = ctx.currentTime;
        expect(engine.playOverheat(true)).toBe(true);
        expect(engine.getTelemetry().fadingVoices).toBe(1);
        assertClickFreeFadeEnvelope(voiceGains[0]!, fadeStart);
        const osc = ctx.oscs[oscIdx]!;
        expect(osc.stoppedAt).toBeCloseTo(fadeStart + 0.01, 4);
        expect(osc.stoppedAt ?? 0).toBeGreaterThan(fadeStart + 0.007);

        // Post-fade expiry at 1e9 + 0.015 (note: > MAX_SAFE_AUDIO_TIME_SEC triggers sanitize -> 0 rollback cleanup cleanly)
        ctx.currentTime = 1e9 + 0.015;
        expect(engine.getTelemetry().fadingVoices).toBe(0);
        expect(osc.disconnectCount).toBeGreaterThanOrEqual(1);
        expect(voiceGains[0]!.disconnectCount).toBeGreaterThanOrEqual(1);
        expect(ctx.paramViolations).toEqual([]);
        expect(ctx.sourceViolations).toEqual([]);
        engine.dispose();
      }

      // (c) Within-ceiling near-1e9 post-fade natural expiry (1e9 - 0.030 -> fade at 1e9 - 0.020 -> prune at 1e9 - 0.005)
      {
        const { ctx, engine } = createStrictHarness({ maxVoices: 1, seed: 0x42131 });
        ctx.currentTime = 1e9 - 0.03;
        const oscIdx = ctx.oscs.length;
        const gainStart = ctx.gains.length;
        expect(engine.playFire('ridgebreaker')).toBe(true);
        const voiceGains = ctx.gains.slice(gainStart);

        ctx.currentTime = 1e9 - 0.02;
        const fadeStart = ctx.currentTime;
        expect(engine.playOverheat(true)).toBe(true);
        expect(engine.getTelemetry().fadingVoices).toBe(1);
        assertClickFreeFadeEnvelope(voiceGains[0]!, fadeStart);

        ctx.currentTime = 1e9 - 0.005; // +15ms natural expiry still strictly <= 1e9!
        expect(engine.getTelemetry().fadingVoices).toBe(0);
        expect(ctx.oscs[oscIdx]!.disconnectCount).toBeGreaterThanOrEqual(1);
        expect(ctx.paramViolations).toEqual([]);
        expect(ctx.sourceViolations).toEqual([]);
        engine.dispose();
      }
    });
  });

  describe('2. Category-Budget-Aware Preemption (2B) & Small-Cap Parity', () => {
    it('allows full 16-slot utilization with headroom, then prioritizes evicting over-budget fire (>5, incl. turret_fire & deployable_fire) ahead of under-budget voices', () => {
      const { ctx, engine } = createStrictHarness({ maxVoices: MAX_VOICES, seed: 0x42201 });

      // 1. Place EARLIEST P1 non-spam voice (ui:card_hover, category 0) at t=1.000
      const hoverOscIdx = ctx.oscs.length;
      expect(engine.playCardHover(0)).toBe(true); // P1, other, t=1.000

      // 2. Place under-budget P1 hit voice (category 2, count 1 <= 6) at t=1.002
      ctx.advanceTime(0.002);
      const hitOscIdx = ctx.oscs.length;
      expect(engine.playHit({ isCrit: false, armorMitigated: true })).toBe(true); // P1, hit, t=1.002

      // 3. Place 7 fire voices across fire:, turret_fire:, and card:deployable_fire (category 1, 7 > budget 5!) at t=1.004..1.016
      const fireFirstOscs: StrictOscillatorNode[] = [];
      const fireFillers: Array<() => boolean> = [
        () => engine.playFire('ridgebreaker'),
        () => engine.playTurretFire('pierce_slug', false, 0.2),
        () => engine.playFire('mawbore'),
        () => engine.playTurretFire('breach_scatter', false, 0.2),
        () => engine.playFire('tidereel'),
        () => engine.playTurretFire('returning_blade', false, 0.2),
        () => engine.playDeployableFire('shoulder_autocannon'),
      ];
      for (let i = 0; i < fireFillers.length; i += 1) {
        ctx.advanceTime(0.002);
        const idx = ctx.oscs.length;
        expect(fireFillers[i]!()).toBe(true);
        fireFirstOscs.push(ctx.oscs[idx]!);
      }

      // 4. Fill remaining 7 slots with P3 overheat_blast (category 0) -> exact 16/16 saturation
      for (let i = 0; i < 7; i += 1) {
        expect(engine.playOverheatBlast()).toBe(true);
      }
      expect(engine.getTelemetry().activeVoices).toBe(MAX_VOICES);

      // 5. Same-priority P1 fire cannot preempt P1 under saturation (preserves strict P1-vs-P1 cap)
      expect(engine.playFire('ashrain')).toBe(false);
      expect(engine.getTelemetry().activeVoices).toBe(MAX_VOICES);

      // 6. P2 kill #1 MUST evict oldest over-budget fire voice (#0), SPARING earlier ui:card_hover & hit!
      expect(engine.playKill(false)).toBe(true);
      expect(fireFirstOscs[0]!.stopCalls).toBe(2);
      expect(ctx.oscs[hoverOscIdx]!.stopCalls).toBe(1); // SPARED!
      expect(ctx.oscs[hitOscIdx]!.stopCalls).toBe(1); // SPARED!

      // 7. P2 mortar_detonate MUST evict next over-budget fire voice (#1, turret_fire:pierce_slug) while fire is 6 > 5!
      expect(engine.playMortarDetonate(1)).toBe(true);
      expect(fireFirstOscs[1]!.stopCalls).toBe(2);
      expect(ctx.oscs[hoverOscIdx]!.stopCalls).toBe(1); // STILL SPARED!
      expect(ctx.oscs[hitOscIdx]!.stopCalls).toBe(1); // STILL SPARED!

      // 8. Now fire count is 5 (at budget, NOT over budget) -> next P2 falls back to earliest P1 (ui:card_hover at t=1.000)!
      expect(engine.playGuardrailBounce('left')).toBe(true);
      expect(ctx.oscs[hoverOscIdx]!.stopCalls).toBe(2); // now evicted as oldest P1!
      expect(fireFirstOscs[2]!.stopCalls).toBe(1); // fire #2 stayed alive!

      engine.dispose();
      expect(ctx.paramViolations).toEqual([]);
      expect(ctx.sourceViolations).toEqual([]);
    });

    it('prioritizes evicting over-budget hit (>6, excluding shield_break) ahead of under-budget kill/fire/shield_break voices', () => {
      const { ctx, engine } = createStrictHarness({ maxVoices: MAX_VOICES, seed: 0x42202 });

      // 1. Place EARLIEST P2 kill voice (category 0) at t=1.000 & under-budget P1 fire voice (count 1 <= 5) at t=1.002
      const killOscIdx = ctx.oscs.length;
      expect(engine.playKill(false)).toBe(true); // P2, other, t=1.000
      ctx.advanceTime(0.002);
      const fireOscIdx = ctx.oscs.length;
      expect(engine.playFire('ridgebreaker')).toBe(true); // P1, fire (under budget 1 <= 5), t=1.002

      // 2. Place 8 hit voices (category 2, 8 > budget 6!) using distinct hit keys & P1/P2 tiers
      const hitFirstOscs: StrictOscillatorNode[] = [];
      const hitSteps: Array<() => boolean> = [
        () => engine.playHit({ isCrit: false, armorMitigated: true }), // P1 hit:armored (#0 -> oldest P1 hit)
        () => engine.playHit({ isCrit: false, armorMitigated: false, shieldDamage: 15, hpDamage: 0 }), // P1 hit:shield_absorb (#1)
        () => engine.playHit({ isCrit: false, armorMitigated: false, damage: 12 }), // P1 hit:light (#2)
        () => engine.playHit({ isCrit: false, armorMitigated: false, damage: 30 }), // P1 hit:normal (#3)
        () => engine.playHit({ isCrit: false, armorMitigated: false, piercedCount: 1, damage: 20 }), // P1 hit:pierce (#4)
        () => engine.playShieldBlockClang(), // P1 hit:shield_block (#5)
        () => engine.playHit({ isCrit: true, armorMitigated: false, damage: 60 }), // P2 hit:crit (#6)
        () => engine.playHit({ isCrit: false, armorMitigated: false, bypassedShield: true }), // P2 hit:shield_bypass (#7)
      ];
      for (let i = 0; i < hitSteps.length; i += 1) {
        ctx.advanceTime(0.001);
        const idx = ctx.oscs.length;
        expect(hitSteps[i]!()).toBe(true);
        hitFirstOscs.push(ctx.oscs[idx]!);
      }

      // 3. Place 2 high-impact shield breaks (hit:shield_break & hit:shield_break:boss -> category 0 protected!) + 4 overheat_blast -> 16 total
      const shieldBreakOscIdx = ctx.oscs.length;
      expect(engine.playEnemyShieldBreak(false)).toBe(true);
      expect(engine.playEnemyShieldBreak(true)).toBe(true);
      for (let i = 0; i < 4; i += 1) {
        expect(engine.playOverheatBlast()).toBe(true);
      }
      expect(engine.getTelemetry().activeVoices).toBe(MAX_VOICES);

      // 4. P3 turret_hit MUST evict over-budget P1 hit (#0 hit:armored) FIRST, SPARING earlier P1 fire & P2 kill & shield_break!
      expect(engine.playTurretHit('breach')).toBe(true);
      expect(hitFirstOscs[0]!.stopCalls).toBe(2);
      expect(ctx.oscs[fireOscIdx]!.stopCalls).toBe(1); // SPARED!
      expect(ctx.oscs[killOscIdx]!.stopCalls).toBe(1); // SPARED!
      expect(ctx.oscs[shieldBreakOscIdx]!.stopCalls).toBe(1); // SPARED!

      // 5. Second P3 turret_hit (self_burn) MUST evict over-budget P1 hit (#1 hit:shield_absorb) while hit is 7 > 6!
      expect(engine.playTurretHit('self_burn')).toBe(true);
      expect(hitFirstOscs[1]!.stopCalls).toBe(2);
      expect(ctx.oscs[fireOscIdx]!.stopCalls).toBe(1); // STILL SPARED!

      // 6. Now hit is 6 (at budget, NOT over budget) -> next P3 falls back to earliest P1 (fire:heavy_cannon at t=1.002)!
      expect(engine.playTurretHit('boss_melee')).toBe(true);
      expect(ctx.oscs[fireOscIdx]!.stopCalls).toBe(2);
      expect(ctx.oscs[killOscIdx]!.stopCalls).toBe(1); // P2 kill still spared over P1 fire!

      engine.dispose();
      expect(ctx.paramViolations).toEqual([]);
      expect(ctx.sourceViolations).toEqual([]);
    });

    it('[Red-Team R1 | P2-1] preserves strict P1 < P2 priority dominance: never evicts an over-budget P2 hit ahead of an under-budget P1 voice, then evicts over-budget P2 hit ahead of under-budget P2', () => {
      const { ctx, engine } = createStrictHarness({ maxVoices: MAX_VOICES, seed: 0x42209 });

      // 1. At t=1.000: 1 under-budget P1 fire (dur 0.22s -> exp 1.245s) + 1 under-budget P2 blade:hover (dur 0.185s -> exp 1.210s)
      const p1FireOscIdx = ctx.oscs.length;
      expect(engine.playFire('ridgebreaker')).toBe(true); // P1, fire (1 <= 5)
      const p2HoverOscIdx = ctx.oscs.length;
      expect(engine.playBladeHoverOrReturn('hover')).toBe(true); // P2, other

      // 2. Accumulate 7 live P2 hit voices (> budget 6!) spaced past per-key throttles while all remain active at t=1.100
      const p2HitFirstOscs: StrictOscillatorNode[] = [];
      const pushP2Hit = (fn: () => boolean): void => {
        const idx = ctx.oscs.length;
        expect(fn()).toBe(true);
        p2HitFirstOscs.push(ctx.oscs[idx]!);
      };

      // t=1.005: hit:crit (heavy, exp 1.180s)
      ctx.advanceTime(0.005);
      pushP2Hit(() => engine.playHit({ isCrit: true, armorMitigated: false, damage: 70 }));
      // t=1.055: hit:crit #2 (exp 1.230s), hit:heavy #1 (exp 1.185s), hit:pierce #1 (heavy, exp 1.185s)
      ctx.advanceTime(0.05);
      pushP2Hit(() => engine.playHit({ isCrit: true, armorMitigated: false, damage: 70 }));
      pushP2Hit(() => engine.playHit({ isCrit: false, armorMitigated: false, damage: 70 }));
      pushP2Hit(() =>
        engine.playHit({ isCrit: false, armorMitigated: false, damage: 70, piercedCount: 2 }),
      );
      // t=1.075: hit:pierce #2 (heavy, exp 1.205s)
      ctx.advanceTime(0.02);
      pushP2Hit(() =>
        engine.playHit({ isCrit: false, armorMitigated: false, damage: 70, piercedCount: 3 }),
      );
      // t=1.105: hit:crit #3 (exp 1.280s) + hit:heavy #2 (exp 1.235s) -> total 7 live P2 hits (> budget 6)!
      ctx.advanceTime(0.03);
      pushP2Hit(() => engine.playHit({ isCrit: true, armorMitigated: false, damage: 70 }));
      pushP2Hit(() => engine.playHit({ isCrit: false, armorMitigated: false, damage: 70 }));

      // 3. Fill remaining 7 slots with P3 overheat_blast -> exact 16/16 saturation
      for (let i = 0; i < 7; i += 1) {
        expect(engine.playOverheatBlast()).toBe(true);
      }
      expect(engine.getTelemetry().activeVoices).toBe(MAX_VOICES);

      // 4. Incoming P3 turret_hit #1: strict P1 < P2 dominance MUST evict the under-budget P1 fire voice FIRST,
      //    NOT any of the 7 over-budget P2 hit voices!
      expect(engine.playTurretHit('breach')).toBe(true);
      expect(ctx.oscs[p1FireOscIdx]!.stopCalls).toBe(2); // P1 evicted first!
      for (let i = 0; i < p2HitFirstOscs.length; i += 1) {
        expect(p2HitFirstOscs[i]!.stopCalls, `P2 hit[${i}] spared while P1 exists`).toBe(1);
      }
      expect(ctx.oscs[p2HoverOscIdx]!.stopCalls).toBe(1);

      // 5. Incoming P3 turret_hit #2: now NO P1 voices remain (all eligible are P2: under-budget blade:hover at t=1.000
      //    vs 7 over-budget P2 hits at t=1.005..1.105) -> MUST evict oldest over-budget P2 hit (#0), SPARING blade:hover!
      expect(engine.playTurretHit('self_burn')).toBe(true);
      expect(p2HitFirstOscs[0]!.stopCalls).toBe(2); // over-budget P2 hit evicted!
      expect(ctx.oscs[p2HoverOscIdx]!.stopCalls).toBe(1); // earlier under-budget P2 blade:hover SPARED!

      engine.dispose();
      expect(ctx.paramViolations).toEqual([]);
      expect(ctx.sourceViolations).toEqual([]);
    });

    it('preserves exact legacy priority/timestamp preemption on small caps (maxVoices = 1, 2, 4)', () => {
      for (const cap of [1, 2, 4] as const) {
        const { ctx, engine } = createStrictHarness({ maxVoices: cap, seed: 0x42210 + cap });

        // Oldest P1 voice is ui:card_hover (category 0) at t=1.000
        const hoverOscIdx = ctx.oscs.length;
        expect(engine.playCardHover(0)).toBe(true);
        for (let i = 1; i < cap; i += 1) {
          ctx.advanceTime(0.002);
          const weapons = ['ridgebreaker', 'mawbore', 'tidereel'] as const;
          expect(engine.playFire(weapons[(i - 1) % weapons.length]!)).toBe(true);
        }
        expect(engine.getTelemetry().activeVoices).toBe(cap);

        // On small caps (< 8), category budgets do NOT alter classic oldest-P1 eviction -> ui:card_hover evicted!
        ctx.advanceTime(0.002);
        expect(engine.playKill(false)).toBe(true);
        expect(ctx.oscs[hoverOscIdx]!.stopCalls).toBe(2);
        expect(engine.getTelemetry().activeVoices).toBe(cap);
        engine.dispose();
      }
    });
  });

  describe('3. Extended Telemetry (peakActiveVoices, preemptCount, fadingVoices)', () => {
    it('tracks peakActiveVoices, preemptCount, and fadingVoices accurately and resets cleanly on dispose()', () => {
      const { ctx, engine } = createStrictHarness({ maxVoices: 4, seed: 0x42301 });

      const initSnap = engine.getTelemetry();
      expect(initSnap.peakActiveVoices).toBe(0);
      expect(initSnap.preemptCount).toBe(0);
      expect(initSnap.fadingVoices).toBe(0);

      // Play 3 distinct voices -> peakActiveVoices = 3
      expect(engine.playFire('ridgebreaker')).toBe(true);
      expect(engine.playFire('mawbore')).toBe(true);
      expect(engine.playFire('tidereel')).toBe(true);
      expect(engine.getTelemetry().peakActiveVoices).toBe(3);

      // Let all 3 voices expire naturally -> activeVoices = 0, peakActiveVoices stays 3!
      ctx.advanceTime(0.5);
      expect(engine.getTelemetry().activeVoices).toBe(0);
      expect(engine.getTelemetry().peakActiveVoices).toBe(3);
      expect(engine.getTelemetry().preemptCount).toBe(0);

      // Fill to 4/4 -> peakActiveVoices = 4
      expect(engine.playFire('ridgebreaker')).toBe(true);
      expect(engine.playFire('mawbore')).toBe(true);
      expect(engine.playFire('tidereel')).toBe(true);
      expect(engine.playFire('ashlance')).toBe(true);
      expect(engine.getTelemetry().peakActiveVoices).toBe(4);

      // Rejected P1 call does NOT increment preemptCount
      expect(engine.playFire('ashrain')).toBe(false);
      expect(engine.getTelemetry().preemptCount).toBe(0);

      // Failed commit rollback does NOT increment preemptCount
      const nextOscStart = ctx.oscs.length;
      const origCreateOsc = ctx.createOscillator.bind(ctx);
      ctx.createOscillator = () => {
        const osc = origCreateOsc() as StrictOscillatorNode;
        if (ctx.oscs.length - 1 === nextOscStart) {
          osc.throwOnStart = true;
        }
        return osc;
      };
      expect(engine.playOverheat(true)).toBe(false);
      ctx.createOscillator = origCreateOsc;
      expect(engine.getTelemetry().preemptCount).toBe(0);
      expect(engine.getTelemetry().fadingVoices).toBe(0);

      // Priority preemption increments preemptCount (1) & fadingVoices (1)
      expect(engine.playOverheat(true)).toBe(true);
      expect(engine.getTelemetry().preemptCount).toBe(1);
      expect(engine.getTelemetry().fadingVoices).toBe(1);
      expect(engine.getTelemetry().peakActiveVoices).toBe(4);

      // Single-voice replacement increments preemptCount (2) & fadingVoices (2)
      expect(engine.playOverheat(false)).toBe(true);
      expect(engine.getTelemetry().preemptCount).toBe(2);
      expect(engine.getTelemetry().fadingVoices).toBe(2);

      // dispose() resets peakActiveVoices, preemptCount, fadingVoices, activeVoices to 0
      engine.dispose();
      const disposedSnap = engine.getTelemetry();
      expect(disposedSnap.activeVoices).toBe(0);
      expect(disposedSnap.peakActiveVoices).toBe(0);
      expect(disposedSnap.preemptCount).toBe(0);
      expect(disposedSnap.fadingVoices).toBe(0);
    });
  });

  describe('4. 200-Asher 3,600-Tick Horde Stress Benchmark (60s @ 60Hz)', () => {
    it('survives a 3,600-tick 200-Asher horde + 4-Boss + adaptive music storm within all budgets, zero param/source violations, zero GC helpers, and zero node leaks', () => {
      const { ctx, engine } = createStrictHarness({ maxVoices: MAX_VOICES, seed: 0x42400 });

      const deliveries: readonly TurretDelivery[] = [
        'rapid_stream',
        'pierce_slug',
        'breach_scatter',
        'escalating_lance',
        'delayed_mortar',
        'returning_blade',
      ];
      const bossAbilities: readonly BossAbilityKind[] = [
        'heat_flare',
        'lunge_surge',
        'summon',
        'ranged_barrage',
        'shield_tether',
        'charge_interrupt',
        'rule_override',
      ];
      const bossIds = [
        'tidebringer-ironspine',
        'tidebringer-veilcaster',
        'tidebringer-breachfang',
        'tidebringer-ashencrown',
      ] as const;

      // Pre-allocate reusable tick event batch & music state to benchmark pure engine hot-path cost
      const tickEvents: SoundEngineEvent[] = [];
      const musicState = {
        phase: 'combat' as MusicStateInput['phase'],
        tide: 5,
        armoryOpen: false,
        showcaseOpen: false,
        bossWarningActive: false,
        bossWarningProgress: 0,
        activeBossId: null as string | null,
        activeBossForm: 1 as 1 | 2 | 3,
        activeBossHpRatio: 1,
        combatIntensity: 0.9,
        turretOverheated: false,
        climaxOutroAct: 'idle' as MusicStateInput['climaxOutroAct'],
        tabHidden: false,
      };

      // Warm up music graph before spying on Array copy helpers
      engine.updateMusic(musicState, ctx.currentTime);

      const filterSpy = vi.spyOn(Array.prototype, 'filter');
      const mapSpy = vi.spyOn(Array.prototype, 'map');
      const sliceSpy = vi.spyOn(Array.prototype, 'slice');
      const sortSpy = vi.spyOn(Array.prototype, 'sort');

      const totalTicks = 3600;
      const dtSec = 1 / 60;
      let maxObservedActive = 0;
      let maxObservedFading = 0;

      const t0 = performance.now();

      for (let tick = 1; tick <= totalTicks; tick += 1) {
        ctx.advanceTime(dtSec);
        const bossWindow = tick % 900;
        const bossIdx = Math.floor((tick - 1) / 900) % bossIds.length;
        const bossId = bossIds[bossIdx]!;
        const isBossActive = bossWindow >= 120 && bossWindow < 780;
        const heatRatio = ((tick * 13) % 100) / 100;
        const delivery = deliveries[(tick >> 5) % deliveries.length]!;

        // Turret fire + deployable fire
        engine.playTurretFire(delivery, heatRatio >= 0.7 && heatRatio <= 0.9, heatRatio);
        if (tick % 4 === 0) {
          engine.playDeployableFire(tick % 8 === 0 ? 'arc_pylon' : 'shoulder_autocannon');
        }

        // Shield breaks (escort + boss) — triggered via dedicated M1.1 API
        if (tick % 11 === 0) {
          engine.playEnemyShieldBreak(isBossActive && tick % 33 === 0);
        }

        // Build realistic dense 200-Asher per-tick SimEvent burst
        tickEvents.length = 0;

        // Multi-hit + pierce + shield absorb/bypass barrage (8 hits/tick representing 200-Asher saturation)
        for (let h = 0; h < 8; h += 1) {
          const hitMod = (tick + h) % 6;
          const ev: SimEvent = {
            type: 'hit',
            tick,
            targetId: (tick * 7 + h) % 200,
            x: 200 + h * 20,
            y: 260,
            damage: hitMod === 0 ? 72 : hitMod === 1 ? 14 : 32,
            isCrit: hitMod === 0,
            shieldDamage: hitMod === 4 ? 18 : 0,
            hpDamage: hitMod === 4 ? 0 : 24,
            armorMitigated: hitMod === 2 ? 12 : 0,
            hardness: hitMod === 2 ? 0.55 : 0,
            piercedCount: hitMod === 3 ? (h % 6) + 1 : 0,
            angle: -Math.PI / 2,
            flashMs: 80,
            bypassedShield: hitMod === 5,
          };
          tickEvents.push(ev);
        }

        // Single kills & multi-kill sweeps/collapses (up to 8 kills in a single mortar/overkill tick!)
        if (tick % 5 === 0) {
          const killBurst = tick % 45 === 0 ? 8 : tick % 15 === 0 ? 4 : 1;
          for (let k = 0; k < killBurst; k += 1) {
            tickEvents.push({
              type: 'kill',
              tick,
              targetId: (tick + k) % 200,
              kind: k === 0 && tick % 20 === 0 ? 'ash-warder' : 'swarmer',
              x: 220 + k * 12,
              y: 340,
              radius: 16,
              angle: 0,
              overkillDamage: 0,
              isCrit: k === 0,
              isBoss: false,
              isSplit: false,
              reward: 1,
            });
          }
        }

        // Expansion card / combat specials
        if (tick % 13 === 0) {
          tickEvents.push({
            type: 'overkill_blast',
            tick,
            x: 270,
            y: 320,
            radiusPx: 120,
            damage: 45,
            hitCount: 4,
          });
        }
        if (tick % 17 === 0) {
          tickEvents.push({
            type: 'ember_detonate',
            tick,
            x: 240,
            y: 310,
            radiusPx: 88,
            charges: (tick % 4) + 1,
            damage: 38,
            hitCount: 3,
          });
        }
        if (tick % 19 === 0) {
          tickEvents.push({
            type: 'arc_chain',
            tick,
            fromX: 240,
            fromY: 300,
            toX: 300,
            toY: 280,
            damage: 26,
            viaPylon: tick % 38 === 0,
          });
        }
        if (tick % 23 === 0) {
          tickEvents.push({
            type: 'guardrail_bounce',
            tick,
            x: tick % 46 === 0 ? 20 : 520,
            y: 420,
            side: tick % 46 === 0 ? 'left' : 'right',
          });
        }

        // Turret hits across all 4 variants
        if (tick % 29 === 0) {
          const variantMod = (tick / 29) % 4;
          const attackKind: 'breach' | 'melee' | 'barrage' =
            variantMod === 2 ? 'melee' : variantMod === 3 ? 'barrage' : 'breach';
          tickEvents.push({
            type: 'turret_hit',
            tick,
            targetId: variantMod === 0 ? -1 : 10,
            damage: 8,
            remainingHp: 70,
            sourceX: 270,
            sourceY: 700,
            attackKind,
            isSelfBurn: variantMod === 0,
          });
        }

        // Boss encounter lifecycle + abilities + climax
        if (bossWindow === 60) {
          tickEvents.push({ type: 'boss_warning', tick, tide: 5 + bossIdx * 5, bossName: bossId });
        } else if (bossWindow === 120) {
          tickEvents.push({
            type: 'boss_spawn',
            tick,
            bossId: 900 + bossIdx,
            name: bossId,
            formIndex: 1,
            x: 270,
            y: 220,
          });
        } else if (bossWindow === 360 || bossWindow === 560) {
          const toForm = bossWindow === 360 ? 2 : 3;
          tickEvents.push({
            type: 'boss_phase_change',
            tick,
            targetId: 900 + bossIdx,
            kind: bossId,
            name: bossId,
            fromForm: toForm - 1,
            toForm,
            phaseName: `Form ${toForm}`,
            shieldGranted: 200,
          });
        } else if (isBossActive && tick % 40 === 0) {
          const abilityKind = bossAbilities[(tick / 40) % bossAbilities.length]!;
          const phase: BossAbilityPhase = tick % 80 === 0 ? 'trigger' : 'telegraph';
          tickEvents.push({
            type: 'boss_ability',
            tick,
            targetId: 900 + bossIdx,
            kind: bossId,
            abilityKind,
            phase,
            x: 270,
            y: 220,
            value: 1,
          });
        } else if (bossWindow === 780) {
          if (bossIdx === 3) {
            engine.playBossClimaxDeath();
          } else {
            tickEvents.push({
              type: 'kill',
              tick,
              targetId: 900 + bossIdx,
              kind: bossId,
              x: 270,
              y: 220,
              radius: 44,
              angle: 0,
              overkillDamage: 0,
              isCrit: true,
              isBoss: true,
              isSplit: false,
              reward: 50,
            });
          }
        }

        // Overheat enter/exit pulses
        if (tick % 180 === 90) {
          tickEvents.push({ type: 'overheat', tick, entered: true });
        } else if (tick % 180 === 150) {
          tickEvents.push({ type: 'overheat', tick, entered: false });
        }

        engine.consumeSimEvents(tickEvents);

        // Adaptive music update every tick (tests live music ducking interaction under 200-Asher storm)
        musicState.tide = Math.min(20, 1 + Math.floor(tick / 180));
        musicState.bossWarningActive = bossWindow >= 60 && bossWindow < 120;
        musicState.bossWarningProgress =
          bossWindow >= 60 && bossWindow < 120 ? (bossWindow - 60) / 60 : 0;
        musicState.activeBossId = isBossActive ? bossId : null;
        musicState.activeBossForm = bossWindow >= 560 ? 3 : bossWindow >= 360 ? 2 : 1;
        musicState.activeBossHpRatio = isBossActive ? Math.max(0.05, 1 - (bossWindow - 120) / 660) : 1;
        musicState.combatIntensity = 0.85 + heatRatio * 0.15;
        musicState.turretOverheated = tick % 180 >= 90 && tick % 180 < 150;
        engine.updateMusic(musicState, ctx.currentTime);

        const snap = engine.getTelemetry();
        if (snap.activeVoices > maxObservedActive) {
          maxObservedActive = snap.activeVoices;
        }
        const fading = snap.fadingVoices ?? 0;
        if (fading > maxObservedFading) {
          maxObservedFading = fading;
        }
        expect(snap.activeVoices).toBeLessThanOrEqual(MAX_VOICES);
        expect(fading).toBeLessThanOrEqual(32);
      }

      const elapsedMs = performance.now() - t0;
      const usPerTick = (elapsedMs * 1000) / totalTicks;

      const filterCalls = filterSpy.mock.calls.length;
      const mapCalls = mapSpy.mock.calls.length;
      const sliceCalls = sliceSpy.mock.calls.length;
      const sortCalls = sortSpy.mock.calls.length;
      filterSpy.mockRestore();
      mapSpy.mockRestore();
      sliceSpy.mockRestore();
      sortSpy.mockRestore();

      const finalSnap = engine.getTelemetry();
      const musicSnap = engine.getMusicTelemetry();

      console.info(
        `[M4.2 Benchmark] 200-Asher 3,600-tick horde + 4-Boss + music storm: ` +
          `${elapsedMs.toFixed(2)} ms total (${usPerTick.toFixed(2)} us/tick) | ` +
          `played=${finalSnap.playedCount}, throttled=${finalSnap.throttledCount}, ` +
          `peakActive=${finalSnap.peakActiveVoices}/${MAX_VOICES}, maxFading=${maxObservedFading}/32, ` +
          `preempts=${finalSnap.preemptCount}, voiceNodes=${ctx.voiceNodes.length}, ` +
          `musicInitialized=${musicSnap.initialized}`,
      );

      expect(filterCalls).toBe(0);
      expect(mapCalls).toBe(0);
      expect(sliceCalls).toBe(0);
      expect(sortCalls).toBe(0);
      expect(maxObservedActive).toBeLessThanOrEqual(MAX_VOICES);
      expect(maxObservedFading).toBeLessThanOrEqual(32);
      expect(finalSnap.peakActiveVoices).toBeLessThanOrEqual(MAX_VOICES);
      expect(finalSnap.peakActiveVoices ?? 0).toBeGreaterThanOrEqual(10);
      expect(finalSnap.playedCount).toBeGreaterThan(500);
      expect(finalSnap.preemptCount ?? 0).toBeGreaterThan(50);
      expect(musicSnap.initialized).toBe(true);
      expect(ctx.paramViolations).toEqual([]);
      expect(ctx.sourceViolations).toEqual([]);
      expect(ctx.filterGainOps).toBe(0);

      // Full teardown & zero-leak verification across ALL created voice + music nodes
      engine.dispose();
      const disposedSnap = engine.getTelemetry();
      expect(disposedSnap.activeVoices).toBe(0);
      expect(disposedSnap.fadingVoices).toBe(0);
      expect(disposedSnap.peakActiveVoices).toBe(0);
      expect(disposedSnap.preemptCount).toBe(0);
      expect(ctx.voiceNodes.length).toBeGreaterThan(1000);
      for (let i = 0; i < ctx.voiceNodes.length; i += 1) {
        expect(ctx.voiceNodes[i]!.disconnectCount, `voiceNode[${i}] leaked`).toBeGreaterThanOrEqual(
          1,
        );
      }
    });
  });
});
