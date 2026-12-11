import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_MUSIC_VOLUME,
  MAX_MUSIC_VOICES,
  MUSIC_CATCHUP_CLAMP_SEC,
  MUSIC_LOOKAHEAD_SEC,
  ProceduralMusicEngine,
} from '../src/audio/musicEngine.ts';
import type { MusicMode, MusicStateInput } from '../src/audio/musicEngine.ts';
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
  readonly previousValue: number;
  readonly previousTime: number | null;
}

class MockAudioParam implements AudioParamLike {
  value: number;
  readonly ops: ParamOpRecord[] = [];
  private lastScheduledValue: number;
  private lastScheduledTime: number | null = null;
  private readonly paramName: string;
  private readonly sink: ParamOpRecord[];

  constructor(paramName: string, initialValue: number, sink: ParamOpRecord[]) {
    this.paramName = paramName;
    this.value = initialValue;
    this.lastScheduledValue = initialValue;
    this.sink = sink;
  }

  private record(op: ParamOpKind, value: number, time: number): void {
    const entry: ParamOpRecord = {
      paramName: this.paramName,
      op,
      value,
      time,
      previousValue: this.lastScheduledValue,
      previousTime: this.lastScheduledTime,
    };
    this.ops.push(entry);
    this.sink.push(entry);
    if (op !== 'cancelScheduledValues') {
      this.value = value;
      this.lastScheduledValue = value;
      this.lastScheduledTime = time;
    }
  }

  setValueAtTime(value: number, startTime: number): void {
    if (!Number.isFinite(value) || !Number.isFinite(startTime) || startTime < 0) {
      throw new RangeError(`Invalid setValueAtTime(${value}, ${startTime})`);
    }
    this.record('setValueAtTime', value, startTime);
  }

  linearRampToValueAtTime(value: number, endTime: number): void {
    if (!Number.isFinite(value) || !Number.isFinite(endTime) || endTime < 0) {
      throw new RangeError(`Invalid linearRampToValueAtTime(${value}, ${endTime})`);
    }
    this.record('linearRampToValueAtTime', value, endTime);
  }

  exponentialRampToValueAtTime(value: number, endTime: number): void {
    if (!Number.isFinite(value) || value < 0.0001) {
      throw new RangeError(`exponentialRampToValueAtTime target must be >= 0.0001, got ${value}`);
    }
    if (!Number.isFinite(this.lastScheduledValue) || this.lastScheduledValue <= 0) {
      throw new RangeError(
        `exponentialRampToValueAtTime start must be > 0, got ${this.lastScheduledValue}`,
      );
    }
    if (!Number.isFinite(endTime) || endTime < 0) {
      throw new RangeError(`exponentialRampToValueAtTime time must be >= 0, got ${endTime}`);
    }
    if (this.lastScheduledTime !== null && endTime <= this.lastScheduledTime) {
      throw new RangeError(
        `exponentialRampToValueAtTime endTime (${endTime}) must be > startTime (${this.lastScheduledTime})`,
      );
    }
    this.record('exponentialRampToValueAtTime', value, endTime);
  }

  cancelScheduledValues(cancelTime: number): void {
    if (!Number.isFinite(cancelTime) || cancelTime < 0) {
      throw new RangeError(`Invalid cancelScheduledValues(${cancelTime})`);
    }
    this.lastScheduledTime = null;
    this.record('cancelScheduledValues', Number.NaN, cancelTime);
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

  constructor(label: string, sink: ParamOpRecord[]) {
    super();
    this.label = label;
    this.gain = new MockAudioParam(`${label}.gain`, 1, sink);
  }
}

class MockBiquadFilterNode extends MockAudioNode implements BiquadFilterNodeLike {
  readonly label: string;
  type: BiquadFilterType = 'lowpass';
  readonly frequency: MockAudioParam;
  readonly Q: MockAudioParam;

  constructor(label: string, sink: ParamOpRecord[]) {
    super();
    this.label = label;
    this.frequency = new MockAudioParam(`${label}.frequency`, 350, sink);
    this.Q = new MockAudioParam(`${label}.Q`, 1, sink);
  }
}

class MockAudioBuffer implements AudioBufferLike {
  readonly length: number;
  readonly sampleRate: number;
  private readonly channels: Float32Array[];

  constructor(numberOfChannels: number, length: number, sampleRate: number) {
    this.length = length;
    this.sampleRate = sampleRate;
    this.channels = [];
    const count = Math.max(1, numberOfChannels);
    for (let i = 0; i < count; i += 1) {
      this.channels.push(new Float32Array(length));
    }
  }

  getChannelData(channel: number): Float32Array {
    const data = this.channels[channel];
    if (!data) {
      throw new RangeError(`Invalid channel ${channel}`);
    }
    return data;
  }
}

class MockOscillatorNode extends MockAudioNode implements OscillatorNodeLike {
  type: OscillatorType = 'sine';
  readonly frequency: MockAudioParam;
  onended: AudioEndedHandler | null = null;
  startedAt: number | null = null;
  stoppedAt: number | null = null;
  stopCalls = 0;

  constructor(label: string, sink: ParamOpRecord[]) {
    super();
    this.frequency = new MockAudioParam(`${label}.frequency`, 440, sink);
  }

  start(when = 0): void {
    if (!Number.isFinite(when) || when < 0) {
      throw new RangeError(`Invalid OscillatorNode.start(${when})`);
    }
    this.startedAt = when;
  }

  stop(when?: number): void {
    this.stopCalls += 1;
    if (when !== undefined) {
      if (!Number.isFinite(when) || when < 0) {
        throw new RangeError(`Invalid OscillatorNode.stop(${when})`);
      }
      if (this.startedAt !== null && when < this.startedAt) {
        throw new RangeError(
          `OscillatorNode.stop(${when}) cannot precede start(${this.startedAt})`,
        );
      }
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
  startOffset: number | null = null;
  stoppedAt: number | null = null;
  stopCalls = 0;

  start(when = 0, offset?: number): void {
    if (!Number.isFinite(when) || when < 0) {
      throw new RangeError(`Invalid AudioBufferSourceNode.start(${when})`);
    }
    if (offset !== undefined) {
      if (!Number.isFinite(offset) || offset < 0) {
        throw new RangeError(`Invalid AudioBufferSourceNode startOffset(${offset})`);
      }
      if (this.buffer !== null) {
        const bufferDuration = this.buffer.length / this.buffer.sampleRate;
        if (Number.isFinite(bufferDuration) && bufferDuration > 0) {
          if (offset >= bufferDuration) {
            throw new RangeError(
              `AudioBufferSourceNode startOffset (${offset}) must be < bufferDuration (${bufferDuration})`,
            );
          }
        } else if (offset !== 0) {
          throw new RangeError(
            `AudioBufferSourceNode startOffset (${offset}) must be 0 for degenerate buffer`,
          );
        }
      }
    }
    this.startedAt = when;
    this.startOffset = offset ?? null;
  }

  stop(when?: number): void {
    this.stopCalls += 1;
    if (when !== undefined) {
      if (!Number.isFinite(when) || when < 0) {
        throw new RangeError(`Invalid AudioBufferSourceNode.stop(${when})`);
      }
      if (this.startedAt !== null && when < this.startedAt) {
        throw new RangeError(
          `AudioBufferSourceNode.stop(${when}) cannot precede start(${this.startedAt})`,
        );
      }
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

class MockAudioContext implements AudioContextLike {
  state: AudioContextStateLike;
  currentTime = 0;
  readonly sampleRate: number;
  readonly destination: MockAudioNode = new MockAudioNode();

  readonly oscillators: MockOscillatorNode[] = [];
  readonly bufferSources: MockBufferSourceNode[] = [];
  readonly gains: MockGainNode[] = [];
  readonly filters: MockBiquadFilterNode[] = [];
  readonly paramOps: ParamOpRecord[] = [];
  createBufferCalls = 0;

  constructor(sampleRate = 48000, state: AudioContextStateLike = 'running') {
    this.sampleRate = sampleRate;
    this.state = state;
  }

  totalCreatedNodes(): number {
    return (
      this.oscillators.length +
      this.bufferSources.length +
      this.gains.length +
      this.filters.length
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
    const node = new MockOscillatorNode(`osc#${this.oscillators.length}`, this.paramOps);
    this.oscillators.push(node);
    return node;
  }

  createGain(): GainNodeLike {
    const node = new MockGainNode(`gain#${this.gains.length}`, this.paramOps);
    this.gains.push(node);
    return node;
  }

  createBiquadFilter(): BiquadFilterNodeLike {
    const node = new MockBiquadFilterNode(`filter#${this.filters.length}`, this.paramOps);
    this.filters.push(node);
    return node;
  }

  createBuffer(numberOfChannels: number, length: number, sampleRate: number): AudioBufferLike {
    this.createBufferCalls += 1;
    return new MockAudioBuffer(numberOfChannels, length, sampleRate);
  }

  createBufferSource(): AudioBufferSourceNodeLike {
    const node = new MockBufferSourceNode();
    this.bufferSources.push(node);
    return node;
  }

  createDynamicsCompressor(): DynamicsCompressorNodeLike {
    throw new Error('MusicEngine must not create DynamicsCompressorNode');
  }
}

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
    combatIntensity: 0.2,
    turretOverheated: false,
    climaxOutroAct: 'idle',
    tabHidden: false,
    ...overrides,
  };
}

function createHarness(sampleRate = 48000, state: AudioContextStateLike = 'running') {
  const ctx = new MockAudioContext(sampleRate, state);
  const masterGain = new MockGainNode('master', ctx.paramOps);
  const whiteBuf = new MockAudioBuffer(1, sampleRate, sampleRate);
  const pinkBuf = new MockAudioBuffer(1, sampleRate, sampleRate);
  return { ctx, masterGain, whiteBuf, pinkBuf };
}

function stepSimulation(
  engine: ProceduralMusicEngine,
  ctx: MockAudioContext,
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

function findVoiceGainNode(source: MockAudioNode): MockGainNode | null {
  for (const dest of source.connections) {
    if (dest instanceof MockGainNode) {
      return dest;
    }
    if (dest instanceof MockBiquadFilterNode) {
      for (const filterDest of dest.connections) {
        if (filterDest instanceof MockGainNode) {
          return filterDest;
        }
      }
    }
  }
  return null;
}

function assertAllVoiceEnvelopesValid(ctx: MockAudioContext): void {
  // First 2 gain nodes created by MusicEngine are musicDuckGain (gains[0]) and musicBus (gains[1]).
  // Every subsequent gain node belongs to a scheduled music voice.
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

    // Optional sustain hold at ops[2] before exponential decay + 5ms linear tail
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

    // Optional graceful fade-out tail(s): cancel -> setValueAtTime -> 5ms linearRamp to 0.
    // A lookahead-preempted voice may be tightened once by an earlier stopAllVoicesWithFade(now).
    const remaining = ops.slice(expIdx + 2);
    if (remaining.length > 0) {
      expect(remaining.length % 3).toBe(0);
      expect(remaining.length).toBeLessThanOrEqual(6);
      for (let i = 0; i < remaining.length; i += 3) {
        expect(remaining[i]?.op).toBe('cancelScheduledValues');
        expect(remaining[i + 1]?.op).toBe('setValueAtTime');
        expect(remaining[i + 1]?.value).toBeGreaterThanOrEqual(0);
        expect(remaining[i + 1]?.value).toBeLessThanOrEqual(0.14 + 1e-9);
        expect(remaining[i + 2]?.op).toBe('linearRampToValueAtTime');
        expect(remaining[i + 2]?.value).toBe(0);
        expect((remaining[i + 2]?.time ?? 0) - (remaining[i + 1]?.time ?? 0)).toBeCloseTo(0.005, 5);
        if (i > 0) {
          expect(remaining[i]!.time).toBeLessThan(remaining[i - 3]!.time);
        }
      }
    }
  }

  for (const osc of ctx.oscillators) {
    expect(osc.startedAt).not.toBeNull();
    expect(osc.stoppedAt).not.toBeNull();
    expect(Number.isFinite(osc.startedAt!)).toBe(true);
    expect(osc.startedAt!).toBeGreaterThanOrEqual(0);
    expect(osc.stoppedAt!).toBeGreaterThanOrEqual(osc.startedAt!);

    const voiceGain = findVoiceGainNode(osc);
    expect(voiceGain).not.toBeNull();
    expect(voiceGain!.gain.ops[0]?.time).toBe(osc.startedAt);
    expect(osc.frequency.ops[0]?.time).toBe(osc.startedAt);
  }

  for (const src of ctx.bufferSources) {
    expect(src.startedAt).not.toBeNull();
    expect(src.stoppedAt).not.toBeNull();
    expect(Number.isFinite(src.startedAt!)).toBe(true);
    expect(src.startedAt!).toBeGreaterThanOrEqual(0);
    expect(src.stoppedAt!).toBeGreaterThanOrEqual(src.startedAt!);
    if (src.buffer !== null && src.startOffset !== null) {
      const dur = src.buffer.length / src.buffer.sampleRate;
      if (Number.isFinite(dur) && dur > 0) {
        expect(src.startOffset).toBeGreaterThanOrEqual(0);
        expect(src.startOffset).toBeLessThan(dur);
      } else {
        expect(src.startOffset).toBe(0);
      }
    }

    const voiceGain = findVoiceGainNode(src);
    expect(voiceGain).not.toBeNull();
    expect(voiceGain!.gain.ops[0]?.time).toBe(src.startedAt);
  }

  for (const op of ctx.paramOps) {
    if (op.op === 'exponentialRampToValueAtTime') {
      expect(Number.isFinite(op.previousValue)).toBe(true);
      expect(op.previousValue).toBeGreaterThan(0);
      expect(Number.isFinite(op.value)).toBe(true);
      expect(op.value).toBeGreaterThanOrEqual(0.0001);
      expect(Number.isFinite(op.time)).toBe(true);
      if (op.previousTime !== null) {
        expect(op.time).toBeGreaterThan(op.previousTime);
      }
    }
  }
}

describe('ProceduralMusicEngine', () => {
  describe('lazy initialization, subgraph topology & zero buffer creation', () => {
    it('exports required constants with exact values', () => {
      expect(MAX_MUSIC_VOICES).toBe(8);
      expect(DEFAULT_MUSIC_VOLUME).toBe(0.36);
      expect(MUSIC_LOOKAHEAD_SEC).toBe(0.12);
      expect(MUSIC_CATCHUP_CLAMP_SEC).toBe(0.25);
    });

    it('allocates zero audio nodes in constructor and before first active update', () => {
      const { ctx } = createHarness();
      const engine = new ProceduralMusicEngine();

      expect(engine.isGraphInitialized()).toBe(false);
      expect(engine.getVolume()).toBe(DEFAULT_MUSIC_VOLUME);
      expect(engine.isEnabled()).toBe(true);
      expect(ctx.totalCreatedNodes()).toBe(0);
      expect(ctx.createBufferCalls).toBe(0);

      const tel = engine.getTelemetry();
      expect(tel).toEqual({
        initialized: false,
        playing: false,
        mode: 'silent',
        bossId: null,
        bossForm: 1,
        bpm: 0,
        musicVolume: DEFAULT_MUSIC_VOLUME,
        musicEnabled: true,
        activeMusicVoices: 0,
        duckGain: 1,
      });
    });

    it('lazily creates musicFilter -> musicDuckGain -> musicBus -> masterGain on first active update and never calls createBuffer', () => {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });

      engine.update(ctx, masterGain, whiteBuf, pinkBuf, makeState({ combatIntensity: 0.1 }), 0);

      expect(engine.isGraphInitialized()).toBe(true);
      expect(ctx.createBufferCalls).toBe(0);

      const musicFilter = ctx.filters[0];
      const musicDuckGain = ctx.gains[0];
      const musicBus = ctx.gains[1];

      expect(musicFilter).toBeDefined();
      expect(musicDuckGain).toBeDefined();
      expect(musicBus).toBeDefined();

      expect(musicFilter?.type).toBe('lowpass');
      expect(musicFilter?.connections).toContain(musicDuckGain);
      expect(musicDuckGain?.connections).toContain(musicBus);
      expect(musicBus?.connections).toContain(masterGain);

      expect(musicDuckGain?.gain.ops[0]?.value).toBeCloseTo(1.0, 5);
      // Combat mode mix gain at intensity 0.1 = 0.84 + 0.1 * 0.12 = 0.852 -> musicBus init = 0.5 * 0.852
      expect(musicBus?.gain.ops[0]?.value).toBeCloseTo(0.5 * (0.84 + 0.1 * 0.12), 4);
    });

    it('supports explicit idempotent attachGraphIfNeeded without duplicating bus nodes', () => {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.4 });

      expect(engine.attachGraphIfNeeded(ctx, masterGain, whiteBuf, pinkBuf, 0)).toBe(true);
      expect(engine.isGraphInitialized()).toBe(true);
      expect(ctx.filters.length).toBe(1);
      expect(ctx.gains.length).toBe(2);

      expect(engine.attachGraphIfNeeded(ctx, masterGain, whiteBuf, pinkBuf, 0.5)).toBe(true);
      expect(ctx.filters.length).toBe(1);
      expect(ctx.gains.length).toBe(2);
      expect(ctx.createBufferCalls).toBe(0);
    });
  });

  describe('zero allocation guards', () => {
    it('allocates zero nodes when disabled, volume=0, non-running context, tabHidden, or disposed', () => {
      const scenarios: ReadonlyArray<{
        readonly name: string;
        readonly setup: () => { engine: ProceduralMusicEngine; ctx: MockAudioContext; state: MusicStateInput };
      }> = [
        {
          name: 'disabled',
          setup: () => ({
            engine: new ProceduralMusicEngine({ musicEnabled: false }),
            ctx: createHarness().ctx,
            state: makeState(),
          }),
        },
        {
          name: 'volume=0',
          setup: () => ({
            engine: new ProceduralMusicEngine({ musicVolume: 0 }),
            ctx: createHarness().ctx,
            state: makeState(),
          }),
        },
        {
          name: 'ctx suspended',
          setup: () => ({
            engine: new ProceduralMusicEngine(),
            ctx: createHarness(48000, 'suspended').ctx,
            state: makeState(),
          }),
        },
        {
          name: 'ctx interrupted',
          setup: () => ({
            engine: new ProceduralMusicEngine(),
            ctx: createHarness(48000, 'interrupted').ctx,
            state: makeState(),
          }),
        },
        {
          name: 'ctx closed',
          setup: () => ({
            engine: new ProceduralMusicEngine(),
            ctx: createHarness(48000, 'closed').ctx,
            state: makeState(),
          }),
        },
        {
          name: 'tabHidden',
          setup: () => ({
            engine: new ProceduralMusicEngine(),
            ctx: createHarness().ctx,
            state: makeState({ tabHidden: true }),
          }),
        },
        {
          name: 'disposed',
          setup: () => {
            const engine = new ProceduralMusicEngine();
            engine.dispose();
            return {
              engine,
              ctx: createHarness().ctx,
              state: makeState(),
            };
          },
        },
      ];

      for (const scenario of scenarios) {
        const { engine, ctx, state } = scenario.setup();
        const masterGain = new MockGainNode('master', ctx.paramOps);
        const whiteBuf = new MockAudioBuffer(1, 48000, 48000);
        const pinkBuf = new MockAudioBuffer(1, 48000, 48000);

        stepSimulation(engine, ctx, masterGain, whiteBuf, pinkBuf, state, 0, 0.5);

        expect(ctx.totalCreatedNodes(), `scenario: ${scenario.name}`).toBe(0);
        expect(ctx.createBufferCalls, `scenario: ${scenario.name}`).toBe(0);
        expect(engine.isGraphInitialized(), `scenario: ${scenario.name}`).toBe(false);
        expect(engine.getTelemetry().playing, `scenario: ${scenario.name}`).toBe(false);
      }
    });
  });

  describe('all 9 MusicMode transitions & priority resolution', () => {
    it('transitions cleanly across all 9 MusicModes and enforces mode priority order', () => {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });
      const seenModes = new Set<MusicMode>();

      seenModes.add(engine.getTelemetry().mode); // 'silent'

      let t = 0;
      const runMode = (state: MusicStateInput, expected: MusicMode, dur = 0.2) => {
        t = stepSimulation(engine, ctx, masterGain, whiteBuf, pinkBuf, state, t, dur);
        const tel = engine.getTelemetry();
        expect(tel.mode).toBe(expected);
        seenModes.add(tel.mode);
        return tel;
      };

      runMode(makeState({ armoryOpen: true }), 'armory');
      runMode(makeState({ phase: 'intermission' }), 'intermission');
      runMode(makeState({ phase: 'upgrade' }), 'intermission');
      runMode(makeState({ phase: 'combat', tide: 3, combatIntensity: 0.4 }), 'combat');
      runMode(makeState({ phase: 'boss_intro', tide: 5, bossWarningActive: true, bossWarningProgress: 0.5 }), 'boss_warning');
      runMode(makeState({ phase: 'combat', tide: 5, activeBossId: 'tidebringer-ironspine', activeBossForm: 2 }), 'boss');
      const detTel = runMode(makeState({ phase: 'combat', tide: 20, activeBossId: 'tidebringer-ashencrown', climaxOutroAct: 'detonation' }), 'climax_outro');
      expect(detTel.playing).toBe(false);
      expect(detTel.bpm).toBe(0);
      const recedeTel = runMode(makeState({ phase: 'victory', tide: 20, climaxOutroAct: 'tide_recede' }), 'climax_outro', 0.4);
      expect(recedeTel.playing).toBe(true);
      runMode(makeState({ phase: 'victory', tide: 20, climaxOutroAct: 'settlement' }), 'victory');
      runMode(makeState({ phase: 'defeat', tide: 8 }), 'defeat');

      // Priority check: armoryOpen overrides boss & victory; tabHidden overrides armoryOpen
      runMode(makeState({ armoryOpen: true, activeBossId: 'tidebringer-ashencrown', phase: 'victory' }), 'armory');
      const hiddenTel = runMode(makeState({ armoryOpen: true, tabHidden: true }), 'silent', 0.08);
      expect(hiddenTel.playing).toBe(false);

      expect(seenModes).toEqual(
        new Set<MusicMode>([
          'silent',
          'armory',
          'intermission',
          'combat',
          'boss_warning',
          'boss',
          'climax_outro',
          'victory',
          'defeat',
        ]),
      );
    });

    it('attenuates armory mix from ~0.42x to ~0.08x when showcaseOpen is true', () => {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });

      engine.update(ctx, masterGain, whiteBuf, pinkBuf, makeState({ armoryOpen: true, showcaseOpen: false }), 0);
      const musicFilter = ctx.filters[0];
      const musicBus = ctx.gains[1];
      expect(musicFilter).toBeDefined();
      expect(musicBus).toBeDefined();

      expect(getLastScheduledValue(musicFilter!.frequency)).toBeCloseTo(420, 0);
      expect(getLastScheduledValue(musicBus!.gain)).toBeCloseTo(0.5 * 0.42, 3);

      ctx.currentTime = 0.2;
      engine.update(ctx, masterGain, whiteBuf, pinkBuf, makeState({ armoryOpen: true, showcaseOpen: true }), 0.2);
      expect(engine.getTelemetry().mode).toBe('armory');
      expect(getLastScheduledValue(musicBus!.gain)).toBeCloseTo(0.5 * 0.08, 3);
      expect(getLastScheduledValue(musicFilter!.frequency)).toBeLessThan(420);
    });

    it('strips percussion in intermission and upgrade phases with ~520Hz LP and ~0.55x mix', () => {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });

      stepSimulation(engine, ctx, masterGain, whiteBuf, pinkBuf, makeState({ phase: 'intermission' }), 0, 2.0);
      expect(engine.getTelemetry().mode).toBe('intermission');
      expect(ctx.bufferSources.length).toBe(0);
      expect(ctx.oscillators.length).toBeGreaterThan(0);

      const musicFilter = ctx.filters[0]!;
      const musicBus = ctx.gains[1]!;
      expect(getLastScheduledValue(musicFilter.frequency)).toBeCloseTo(520, 0);
      expect(getLastScheduledValue(musicBus.gain)).toBeCloseTo(0.5 * 0.55, 3);

      // Verify upgrade phase also stays percussion-free
      const beforeNoise = ctx.bufferSources.length;
      stepSimulation(engine, ctx, masterGain, whiteBuf, pinkBuf, makeState({ phase: 'upgrade' }), 2.04, 1.5);
      expect(engine.getTelemetry().mode).toBe('intermission');
      expect(ctx.bufferSources.length).toBe(beforeNoise);
    });

    it('scales combat BPM (108..124), filter (650..2200Hz), layers with intensity, and dips filter to 480Hz on overheat', () => {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.4 });

      // Tide 1, low intensity -> 108 BPM, 650Hz LP
      engine.update(ctx, masterGain, whiteBuf, pinkBuf, makeState({ tide: 1, combatIntensity: 0 }), 0);
      const musicFilter = ctx.filters[0]!;
      expect(engine.getTelemetry().bpm).toBeCloseTo(108, 2);
      expect(getLastScheduledValue(musicFilter.frequency)).toBeCloseTo(650, 0);

      // Tide 20, max intensity -> 124 BPM, 2200Hz LP
      ctx.currentTime = 0.25;
      engine.update(ctx, masterGain, whiteBuf, pinkBuf, makeState({ tide: 20, combatIntensity: 1 }), 0.25);
      expect(engine.getTelemetry().bpm).toBeCloseTo(124, 2);
      expect(getLastScheduledValue(musicFilter.frequency)).toBeCloseTo(2200, 0);

      // Turret overheated -> LP dips to 480Hz
      ctx.currentTime = 0.5;
      engine.update(
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeState({ tide: 20, combatIntensity: 1, turretOverheated: true }),
        0.5,
      );
      expect(getLastScheduledValue(musicFilter.frequency)).toBeCloseTo(480, 0);

      // Measure voice density across intensity tiers (Layer 1 < Layer 1+2 < Layer 1+2+3)
      const countVoicesForIntensity = (intensity: number) => {
        const h = createHarness();
        const e = new ProceduralMusicEngine({ musicVolume: 0.4 });
        stepSimulation(
          e,
          h.ctx,
          h.masterGain,
          h.whiteBuf,
          h.pinkBuf,
          makeState({ tide: 1, combatIntensity: intensity }),
          0,
          2.2,
          0.03,
        );
        return h.ctx.oscillators.length + h.ctx.bufferSources.length;
      };

      const l1 = countVoicesForIntensity(0.1);
      const l2 = countVoicesForIntensity(0.45);
      const l3 = countVoicesForIntensity(0.85);
      expect(l1).toBeGreaterThan(0);
      expect(l2).toBeGreaterThan(l1);
      expect(l3).toBeGreaterThan(l2);

      // Layer 2 also activates at tide >= 6 even when combatIntensity < 0.35
      const hTide6 = createHarness();
      const eTide6 = new ProceduralMusicEngine({ musicVolume: 0.4 });
      stepSimulation(
        eTide6,
        hTide6.ctx,
        hTide6.masterGain,
        hTide6.whiteBuf,
        hTide6.pinkBuf,
        makeState({ tide: 6, combatIntensity: 0.1 }),
        0,
        2.2,
        0.03,
      );
      expect(hTide6.ctx.oscillators.length + hTide6.ctx.bufferSources.length).toBeGreaterThan(l1);
    });

    it('keys boss_warning root Hz to approaching Tidebringer tide (T5/T10/T15/T20) and accelerates with progress', () => {
      const expectedRoots: ReadonlyArray<{ readonly tide: number; readonly rootHz: number }> = [
        { tide: 5, rootHz: 55.0 },
        { tide: 10, rootHz: 73.4 },
        { tide: 15, rootHz: 46.25 },
        { tide: 20, rootHz: 36.7 },
      ];

      for (const entry of expectedRoots) {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.4 });

        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ tide: entry.tide, bossWarningActive: true, bossWarningProgress: 0.1 }),
          0,
        );
        const lowBpm = engine.getTelemetry().bpm;
        const lowFilter = getLastScheduledValue(ctx.filters[0]!.frequency);

        const sawFreqs = ctx.oscillators
          .filter((o) => o.type === 'sawtooth')
          .map((o) => o.frequency.ops[0]?.value ?? 0);
        expect(sawFreqs.some((hz) => Math.abs(hz - entry.rootHz) < 0.15)).toBe(true);

        ctx.currentTime = 0.25;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ tide: entry.tide, bossWarningActive: true, bossWarningProgress: 0.9 }),
          0.25,
        );
        const highBpm = engine.getTelemetry().bpm;
        const highFilter = getLastScheduledValue(ctx.filters[0]!.frequency);

        expect(highBpm).toBeGreaterThan(lowBpm);
        expect(highFilter).toBeGreaterThan(lowFilter);
      }
    });

    it('renders climax_outro detonation duck (0.05x, 0 new voices) and tide_recede D-major dawn pad (146.83/220/293.66/369.99Hz)', () => {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });

      // Start in Ashencrown boss combat
      let t = stepSimulation(
        engine,
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeState({ tide: 20, activeBossId: 'tidebringer-ashencrown', activeBossForm: 3 }),
        0,
        0.5,
      );

      // Enter climax detonation
      const oscBeforeDet = ctx.oscillators.length;
      const bufBeforeDet = ctx.bufferSources.length;
      t = stepSimulation(
        engine,
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeState({ tide: 20, climaxOutroAct: 'detonation' }),
        t,
        0.4,
      );
      expect(engine.getTelemetry().mode).toBe('climax_outro');
      expect(engine.getTelemetry().playing).toBe(false);
      expect(engine.getTelemetry().activeMusicVoices).toBe(0);
      expect(ctx.oscillators.length).toBe(oscBeforeDet);
      expect(ctx.bufferSources.length).toBe(bufBeforeDet);
      expect(getLastScheduledValue(ctx.gains[1]!.gain)).toBeCloseTo(0.5 * 0.05, 3);

      // Transition into tide_recede dawn harmonic pad
      const oscBeforeRecede = ctx.oscillators.length;
      stepSimulation(
        engine,
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeState({ tide: 20, climaxOutroAct: 'tide_recede' }),
        t,
        3.5,
      );
      expect(engine.getTelemetry().mode).toBe('climax_outro');
      expect(engine.getTelemetry().playing).toBe(true);

      const dawnFreqs = ctx.oscillators
        .slice(oscBeforeRecede)
        .map((o) => o.frequency.ops[0]?.value ?? 0);
      for (const expectedHz of [146.83, 220.0, 293.66, 369.99]) {
        expect(
          dawnFreqs.some((hz) => Math.abs(hz - expectedHz) < 0.2),
          `Expected dawn harmonic ${expectedHz}Hz in [${dawnFreqs.join(', ')}]`,
        ).toBe(true);
      }
    });

    it('renders defeat mode with stopped rhythm, lowpass ~380Hz, and descending D-minor decay pad', () => {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.4 });

      stepSimulation(engine, ctx, masterGain, whiteBuf, pinkBuf, makeState({ phase: 'defeat' }), 0, 0.5);

      expect(engine.getTelemetry().mode).toBe('defeat');
      expect(engine.getTelemetry().bpm).toBe(0);
      expect(ctx.bufferSources.length).toBe(0);
      expect(getLastScheduledValue(ctx.filters[0]!.frequency)).toBeCloseTo(380, 0);

      const padFreqs = ctx.oscillators.map((o) => o.frequency.ops[0]?.value ?? 0);
      expect(padFreqs.length).toBe(5);
      for (let i = 1; i < padFreqs.length; i += 1) {
        expect(padFreqs[i]!).toBeLessThan(padFreqs[i - 1]!);
      }
      // Verify D minor pitches present (F3 174.61 -> D2 73.42)
      expect(padFreqs[0]).toBeCloseTo(174.61, 1);
      expect(padFreqs[padFreqs.length - 1]).toBeCloseTo(73.42, 1);

      // No additional rhythmic notes scheduled while remaining in defeat
      const countAfterEntry = ctx.oscillators.length;
      stepSimulation(engine, ctx, masterGain, whiteBuf, pinkBuf, makeState({ phase: 'defeat' }), 0.6, 2.0);
      expect(ctx.oscillators.length).toBe(countAfterEntry);
    });
  });

  describe('4 bespoke Tidebringer boss themes across forms 1 -> 2 -> 3', () => {
    const bossSpecs: ReadonlyArray<{
      readonly id: TidebringerId;
      readonly tide: number;
      readonly rootHz: number;
      readonly bpms: readonly [number, number, number];
    }> = [
      { id: 'tidebringer-ironspine', tide: 5, rootHz: 55.0, bpms: [118, 124, 132] },
      { id: 'tidebringer-veilcaster', tide: 10, rootHz: 73.4, bpms: [122, 128, 136] },
      { id: 'tidebringer-breachfang', tide: 15, rootHz: 46.25, bpms: [132, 140, 148] },
      { id: 'tidebringer-ashencrown', tide: 20, rootHz: 36.7, bpms: [126, 136, 146] },
    ];

    it('gives each of the 4 Tidebringers distinct root pitch, exact form BPMs, and monotonically escalating filter & note density from Form 1 -> 2 -> 3', () => {
      let ashenForm3FilterHz = 0;
      let maxOtherBossFilterHz = 0;

      for (const boss of bossSpecs) {
        const densities: number[] = [];
        const filters: number[] = [];

        for (const form of [1, 2, 3] as const) {
          const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
          const engine = new ProceduralMusicEngine({ musicVolume: 0.45 });

          // Run 2.4 seconds (~1+ full bar at every boss BPM)
          stepSimulation(
            engine,
            ctx,
            masterGain,
            whiteBuf,
            pinkBuf,
            makeState({
              phase: 'combat',
              tide: boss.tide,
              activeBossId: boss.id,
              activeBossForm: form,
              activeBossHpRatio: 1,
            }),
            0,
            2.4,
            0.03,
          );

          const tel = engine.getTelemetry();
          expect(tel.mode).toBe('boss');
          expect(tel.bossId).toBe(boss.id);
          expect(tel.bossForm).toBe(form);
          expect(tel.bpm).toBe(boss.bpms[form - 1]);

          const filterHz = getLastScheduledValue(ctx.filters[0]!.frequency);
          filters.push(filterHz);

          const totalNotes = ctx.oscillators.length + ctx.bufferSources.length;
          densities.push(totalNotes);

          // Confirm boss pitch root appears in oscillator output
          const oscStartFreqs = ctx.oscillators.map((o) => o.frequency.ops[0]?.value ?? 0);
          expect(
            oscStartFreqs.some((hz) => Math.abs(hz - boss.rootHz) < 0.2),
            `${boss.id} form ${form} should contain root ${boss.rootHz}Hz`,
          ).toBe(true);

          if (boss.id === 'tidebringer-ashencrown' && form === 3) {
            ashenForm3FilterHz = filterHz;
          } else if (filterHz > maxOtherBossFilterHz) {
            maxOtherBossFilterHz = filterHz;
          }
        }

        // Strict monotonic escalation across Form 1 -> 2 -> 3
        expect(filters[1]!, `${boss.id} filter F2 > F1`).toBeGreaterThan(filters[0]!);
        expect(filters[2]!, `${boss.id} filter F3 > F2`).toBeGreaterThan(filters[1]!);

        expect(densities[1]!, `${boss.id} density F2 > F1`).toBeGreaterThan(densities[0]!);
        expect(densities[2]!, `${boss.id} density F3 > F2`).toBeGreaterThan(densities[1]!);
      }

      // Ashencrown Law 3 reaches widest filter (3200Hz) across all bosses
      expect(ashenForm3FilterHz).toBeCloseTo(3200, 0);
      expect(ashenForm3FilterHz).toBeGreaterThan(maxOtherBossFilterHz);
    });

    it('escalates seamlessly in-place from Form 1 -> Form 2 -> Form 3 on a single live engine instance', () => {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.45 });

      let t = stepSimulation(
        engine,
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeState({ tide: 5, activeBossId: 'tidebringer-ironspine', activeBossForm: 1 }),
        0,
        0.4,
      );
      const f1Filter = getLastScheduledValue(ctx.filters[0]!.frequency);
      expect(engine.getTelemetry().bpm).toBe(118);

      t = stepSimulation(
        engine,
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeState({ tide: 5, activeBossId: 'tidebringer-ironspine', activeBossForm: 2 }),
        t,
        0.4,
      );
      const f2Filter = getLastScheduledValue(ctx.filters[0]!.frequency);
      expect(engine.getTelemetry().bpm).toBe(124);
      expect(f2Filter).toBeGreaterThan(f1Filter);

      stepSimulation(
        engine,
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeState({ tide: 5, activeBossId: 'tidebringer-ironspine', activeBossForm: 3 }),
        t,
        0.4,
      );
      const f3Filter = getLastScheduledValue(ctx.filters[0]!.frequency);
      expect(engine.getTelemetry().bpm).toBe(132);
      expect(f3Filter).toBeGreaterThan(f2Filter);
    });
  });

  describe('triggerDuck, piecewise-linear transitions, suspend & catchup clamp', () => {
    it('executes triggerDuck using only AudioParamLike methods with smooth attack, hold, and recovery', () => {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.4 });

      engine.update(ctx, masterGain, whiteBuf, pinkBuf, makeState(), 1.0);
      const duckGainNode = ctx.gains[0]!;

      engine.triggerDuck(0.25, 0.05, 0.2, 0.5, 1.0);

      // Verify exact AudioParamLike op sequence
      const ops = duckGainNode.gain.ops;
      const cancelIdx = ops.findIndex((o) => o.op === 'cancelScheduledValues');
      expect(cancelIdx).toBeGreaterThanOrEqual(0);
      expect(ops[cancelIdx + 1]).toMatchObject({ op: 'setValueAtTime', value: 1, time: 1.0 });
      expect(ops[cancelIdx + 2]).toMatchObject({ op: 'linearRampToValueAtTime', value: 0.25, time: 1.05 });
      expect(ops[cancelIdx + 3]).toMatchObject({ op: 'setValueAtTime', value: 0.25, time: 1.25 });
      expect(ops[cancelIdx + 4]).toMatchObject({ op: 'linearRampToValueAtTime', value: 1.0, time: 1.75 });

      // Sample telemetry through attack -> hold -> mid-release
      ctx.currentTime = 1.025;
      expect(engine.getTelemetry().duckGain).toBeCloseTo(0.625, 3);

      ctx.currentTime = 1.15;
      expect(engine.getTelemetry().duckGain).toBeCloseTo(0.25, 3);

      ctx.currentTime = 1.5;
      expect(engine.getTelemetry().duckGain).toBeCloseTo(0.625, 3);

      // Overlapping re-duck mid-release starts smoothly from sampled 0.625 (no click jump to 1.0)
      const opsBeforeReduck = duckGainNode.gain.ops.length;
      engine.triggerDuck(0.2, 0.04, 0.1, 0.2, 1.5);
      const reduckOps = duckGainNode.gain.ops.slice(opsBeforeReduck);
      expect(reduckOps[0]).toMatchObject({ op: 'cancelScheduledValues', time: 1.5 });
      expect(reduckOps[1]?.op).toBe('setValueAtTime');
      expect(reduckOps[1]?.value).toBeCloseTo(0.625, 3);
      expect(reduckOps[2]).toMatchObject({ op: 'linearRampToValueAtTime', value: 0.2, time: 1.54 });

      ctx.currentTime = 1.54;
      expect(engine.getTelemetry().duckGain).toBeCloseTo(0.2, 3);

      ctx.currentTime = 1.9;
      expect(engine.getTelemetry().duckGain).toBeCloseTo(1.0, 3);
    });

    it('supports pre-initialization triggerDuck and runtime setEnabled / setVolume toggling', () => {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });

      // Trigger duck before graph is lazily created
      engine.triggerDuck(0.3, 0.05, 0.2, 0.4, 0);
      expect(engine.isGraphInitialized()).toBe(false);

      ctx.currentTime = 0.05;
      engine.update(ctx, masterGain, whiteBuf, pinkBuf, makeState(), 0.05);
      expect(engine.isGraphInitialized()).toBe(true);
      expect(engine.getTelemetry().duckGain).toBeCloseTo(0.3, 3);

      // Disable mid-playback -> stops voices, ramps bus to 0, allocates 0 nodes while disabled
      engine.setEnabled(false);
      expect(engine.isEnabled()).toBe(false);
      expect(engine.getTelemetry().activeMusicVoices).toBe(0);
      expect(getLastScheduledValue(ctx.gains[1]!.gain)).toBe(0);
      const countWhileDisabled = ctx.totalCreatedNodes();
      stepSimulation(engine, ctx, masterGain, whiteBuf, pinkBuf, makeState(), 0.2, 0.3);
      expect(ctx.totalCreatedNodes()).toBe(countWhileDisabled);

      // Re-enable -> smoothly resumes playback
      engine.setEnabled(true);
      expect(engine.isEnabled()).toBe(true);
      stepSimulation(engine, ctx, masterGain, whiteBuf, pinkBuf, makeState(), 0.6, 0.25);
      expect(engine.getTelemetry().playing).toBe(true);
      expect(ctx.totalCreatedNodes()).toBeGreaterThan(countWhileDisabled);

      // Volume=0 silences; raising volume resumes cleanly
      engine.setVolume(0);
      expect(engine.getTelemetry().playing).toBe(false);
      expect(engine.getTelemetry().activeMusicVoices).toBe(0);
      const countAtZeroVol = ctx.totalCreatedNodes();
      stepSimulation(engine, ctx, masterGain, whiteBuf, pinkBuf, makeState(), 1.0, 0.2);
      expect(ctx.totalCreatedNodes()).toBe(countAtZeroVol);

      engine.setVolume(0.4);
      stepSimulation(engine, ctx, masterGain, whiteBuf, pinkBuf, makeState(), 1.3, 0.25);
      expect(engine.getTelemetry().playing).toBe(true);
      expect(ctx.totalCreatedNodes()).toBeGreaterThan(countAtZeroVol);
    });

    it('suspends cleanly on tabHidden and clamps 30s time jumps without a note storm', () => {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.45 });
      const bossState = makeState({
        tide: 15,
        activeBossId: 'tidebringer-breachfang',
        activeBossForm: 3,
      });

      stepSimulation(engine, ctx, masterGain, whiteBuf, pinkBuf, bossState, 0, 0.4);
      expect(engine.getTelemetry().playing).toBe(true);

      // 1) 30-second frame stall while active -> catchup clamp prevents note storm!
      const nodesBeforeStall = ctx.oscillators.length + ctx.bufferSources.length;
      ctx.currentTime = 30.5;
      engine.update(ctx, masterGain, whiteBuf, pinkBuf, bossState, 30.5);
      const nodesAfterStall = ctx.oscillators.length + ctx.bufferSources.length;
      const spawnedOnJump = nodesAfterStall - nodesBeforeStall;
      // At most 1-2 steps (<= 6 voices), NEVER ~300 steps (~800 voices)
      expect(spawnedOnJump).toBeGreaterThan(0);
      expect(spawnedOnJump).toBeLessThanOrEqual(8);

      // 2) Tab hidden -> suspends, stops active voices, ramps bus gain to 0, spawns 0 new voices
      const nodesBeforeHide = ctx.oscillators.length + ctx.bufferSources.length;
      ctx.currentTime = 30.6;
      engine.update(ctx, masterGain, whiteBuf, pinkBuf, makeState({ ...bossState, tabHidden: true }), 30.6);
      expect(engine.getTelemetry().playing).toBe(false);
      expect(engine.getTelemetry().activeMusicVoices).toBe(0);
      expect(getLastScheduledValue(ctx.gains[1]!.gain)).toBe(0);
      expect(ctx.oscillators.length + ctx.bufferSources.length).toBe(nodesBeforeHide);

      // 3) Tab returns 30 seconds later -> resumes cleanly with no note storm
      ctx.currentTime = 60.6;
      engine.update(ctx, masterGain, whiteBuf, pinkBuf, bossState, 60.6);
      expect(engine.getTelemetry().playing).toBe(true);
      const spawnedOnResume = ctx.oscillators.length + ctx.bufferSources.length - nodesBeforeHide;
      expect(spawnedOnResume).toBeGreaterThan(0);
      expect(spawnedOnResume).toBeLessThanOrEqual(8);
    });
  });

  describe('voice cap (MAX_MUSIC_VOICES = 8), onended cleanup, reset & dispose', () => {
    it('enforces MAX_MUSIC_VOICES = 8 hard cap at all times and cleans up all nodes on onended', () => {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });

      const heavyState = makeState({
        tide: 20,
        activeBossId: 'tidebringer-ashencrown',
        activeBossForm: 3,
      });

      let peakActive = 0;
      let t = 0;
      while (t <= 3.0) {
        ctx.currentTime = t;
        engine.update(ctx, masterGain, whiteBuf, pinkBuf, heavyState, t);
        const active = engine.getTelemetry().activeMusicVoices;
        if (active > peakActive) {
          peakActive = active;
        }
        expect(active).toBeLessThanOrEqual(MAX_MUSIC_VOICES);
        t += 0.025;
      }
      expect(peakActive).toBeGreaterThan(0);
      expect(peakActive).toBeLessThanOrEqual(MAX_MUSIC_VOICES);

      // Fire onended on every created source and verify full node disconnection
      for (const osc of ctx.oscillators) {
        osc.triggerEnded();
      }
      for (const src of ctx.bufferSources) {
        src.triggerEnded();
      }
      expect(engine.getTelemetry().activeMusicVoices).toBe(0);

      for (const osc of ctx.oscillators) {
        expect(osc.disconnectCount).toBeGreaterThanOrEqual(1);
        expect(osc.onended).toBeNull();
      }
      for (const src of ctx.bufferSources) {
        expect(src.disconnectCount).toBeGreaterThanOrEqual(1);
        expect(src.onended).toBeNull();
      }
      // Every voice gain node (gains[2..]) and voice filter node (filters[1..]) disconnected
      for (const g of ctx.gains.slice(2)) {
        expect(g.disconnectCount).toBeGreaterThanOrEqual(1);
      }
      for (const f of ctx.filters.slice(1)) {
        expect(f.disconnectCount).toBeGreaterThanOrEqual(1);
      }
    });

    it('reset() clears voices & sequencer state without tearing down bus graph, while dispose() stops and disconnects everything', () => {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.45 });

      stepSimulation(
        engine,
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeState({ tide: 10, activeBossId: 'tidebringer-veilcaster', activeBossForm: 2 }),
        0,
        0.4,
      );
      engine.triggerDuck(0.2, 0.02, 0.5, 0.5, 0.4);
      expect(engine.getTelemetry().activeMusicVoices).toBeGreaterThan(0);

      engine.reset();
      expect(engine.isGraphInitialized()).toBe(true);
      expect(engine.getTelemetry().activeMusicVoices).toBe(0);
      expect(engine.getTelemetry().mode).toBe('silent');
      expect(engine.getTelemetry().duckGain).toBe(1);

      // Resume playing after reset
      stepSimulation(engine, ctx, masterGain, whiteBuf, pinkBuf, makeState({ combatIntensity: 0.8 }), 1.0, 0.3);
      expect(engine.getTelemetry().activeMusicVoices).toBeGreaterThan(0);

      const musicFilter = ctx.filters[0]!;
      const musicDuckGain = ctx.gains[0]!;
      const musicBus = ctx.gains[1]!;

      engine.dispose();
      // Idempotent second dispose
      engine.dispose();

      expect(engine.isGraphInitialized()).toBe(false);
      expect(engine.getTelemetry().playing).toBe(false);
      expect(engine.getTelemetry().activeMusicVoices).toBe(0);

      expect(musicFilter.disconnectCount).toBeGreaterThanOrEqual(1);
      expect(musicDuckGain.disconnectCount).toBeGreaterThanOrEqual(1);
      expect(musicBus.disconnectCount).toBeGreaterThanOrEqual(1);

      for (const osc of ctx.oscillators) {
        expect(osc.disconnectCount).toBeGreaterThanOrEqual(1);
      }
      for (const src of ctx.bufferSources) {
        expect(src.disconnectCount).toBeGreaterThanOrEqual(1);
      }

      // Post-dispose updates allocate 0 nodes
      const totalAfterDispose = ctx.totalCreatedNodes();
      stepSimulation(engine, ctx, masterGain, whiteBuf, pinkBuf, makeState(), 2.0, 0.4);
      expect(ctx.totalCreatedNodes()).toBe(totalAfterDispose);
    });
  });

  describe('ADR exponential ramp iron law, malformed inputs & extreme sample rates', () => {
    it('strictly obeys ADR exponential ramp iron law and peakGain <= 0.14 across every mode & boss form', () => {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });

      const states: readonly MusicStateInput[] = [
        makeState({ armoryOpen: true }),
        makeState({ phase: 'intermission' }),
        makeState({ phase: 'combat', tide: 1, combatIntensity: 0.1 }),
        makeState({ phase: 'combat', tide: 8, combatIntensity: 0.5 }),
        makeState({ phase: 'combat', tide: 16, combatIntensity: 0.9, turretOverheated: true }),
        makeState({ phase: 'boss_intro', tide: 5, bossWarningActive: true, bossWarningProgress: 0.8 }),
        makeState({ tide: 5, activeBossId: 'tidebringer-ironspine', activeBossForm: 1 }),
        makeState({ tide: 5, activeBossId: 'tidebringer-ironspine', activeBossForm: 2 }),
        makeState({ tide: 5, activeBossId: 'tidebringer-ironspine', activeBossForm: 3 }),
        makeState({ tide: 10, activeBossId: 'tidebringer-veilcaster', activeBossForm: 1 }),
        makeState({ tide: 10, activeBossId: 'tidebringer-veilcaster', activeBossForm: 2 }),
        makeState({ tide: 10, activeBossId: 'tidebringer-veilcaster', activeBossForm: 3 }),
        makeState({ tide: 15, activeBossId: 'tidebringer-breachfang', activeBossForm: 1 }),
        makeState({ tide: 15, activeBossId: 'tidebringer-breachfang', activeBossForm: 2 }),
        makeState({ tide: 15, activeBossId: 'tidebringer-breachfang', activeBossForm: 3 }),
        makeState({ tide: 20, activeBossId: 'tidebringer-ashencrown', activeBossForm: 1 }),
        makeState({ tide: 20, activeBossId: 'tidebringer-ashencrown', activeBossForm: 2 }),
        makeState({ tide: 20, activeBossId: 'tidebringer-ashencrown', activeBossForm: 3 }),
        makeState({ tide: 20, climaxOutroAct: 'detonation' }),
        makeState({ tide: 20, climaxOutroAct: 'tide_recede' }),
        makeState({ phase: 'victory', tide: 20, climaxOutroAct: 'settlement' }),
        makeState({ phase: 'defeat', tide: 12 }),
      ];

      let t = 0;
      for (const s of states) {
        t = stepSimulation(engine, ctx, masterGain, whiteBuf, pinkBuf, s, t, 0.35, 0.04);
      }

      assertAllVoiceEnvelopesValid(ctx);
      expect(ctx.createBufferCalls).toBe(0);
    });

    it('handles NaN, Infinity, negative values, real & null buffers, extreme sample rates (8000 / 96000), and normal playback recovery after nowSec = 1e18', () => {
      for (const sampleRate of [8000, 96000]) {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness(sampleRate);
        const engine = new ProceduralMusicEngine({
          musicVolume: Number.NaN,
          seed: Number.POSITIVE_INFINITY,
        });

        expect(engine.getVolume()).toBe(DEFAULT_MUSIC_VOLUME);
        expect(engine.setVolume(Number.NaN)).toBe(DEFAULT_MUSIC_VOLUME);
        expect(engine.setVolume(-2)).toBe(0);
        expect(engine.setVolume(5)).toBe(1);
        expect(engine.setVolume(0.5)).toBe(0.5);

        const malformedState = {
          phase: 'combat' as const,
          tide: Number.NaN,
          armoryOpen: false,
          showcaseOpen: false,
          bossWarningActive: false,
          bossWarningProgress: Number.POSITIVE_INFINITY,
          activeBossId: 'tidebringer-ashencrown' as TidebringerId,
          activeBossForm: 99 as unknown as 1 | 2 | 3,
          activeBossHpRatio: -10,
          combatIntensity: Number.NEGATIVE_INFINITY,
          turretOverheated: false,
          climaxOutroAct: 'idle' as const,
          tabHidden: false,
        };

        // Pass null buffers + real whiteBuf/pinkBuf + extreme/malformed timestamps
        engine.update(ctx, masterGain, null, null, malformedState, Number.NaN);
        engine.update(ctx, masterGain, whiteBuf, pinkBuf, malformedState, -100);
        engine.update(ctx, masterGain, whiteBuf, pinkBuf, malformedState, Number.POSITIVE_INFINITY);
        engine.update(ctx, masterGain, whiteBuf, pinkBuf, malformedState, 1e18);
        engine.triggerDuck(Number.NaN, -5, Number.POSITIVE_INFINITY, 0, Number.NaN);

        // Verify normal playback and getTelemetry() recover completely after nowSec = 1e18
        const oscBeforeRecover = ctx.oscillators.length;
        ctx.currentTime = 2.0;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ phase: 'combat', tide: 10, combatIntensity: 0.9 }),
          2.0,
        );
        ctx.currentTime = 2.04;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ phase: 'combat', tide: 10, combatIntensity: 0.9 }),
          2.04,
        );

        const tel = engine.getTelemetry();
        expect(tel.playing).toBe(true);
        expect(tel.mode).toBe('combat');
        expect(tel.activeMusicVoices).toBeGreaterThan(0);
        expect(tel.duckGain).toBeCloseTo(1.0, 3);
        expect(ctx.oscillators.length).toBeGreaterThan(oscBeforeRecover);

        // Ensure setVolume after 1e18 recovery schedules at current ~2.04s timeline, not 1 year ahead
        engine.setVolume(0.6);
        const lastBusOp = ctx.gains[1]!.gain.ops[ctx.gains[1]!.gain.ops.length - 1]!;
        expect(lastBusOp.time).toBeLessThan(10);

        const maxAllowedHz = Math.min(20000, sampleRate * 0.45);
        for (const osc of ctx.oscillators) {
          for (const op of osc.frequency.ops) {
            expect(Number.isFinite(op.value)).toBe(true);
            expect(op.value).toBeGreaterThanOrEqual(20);
            expect(op.value).toBeLessThanOrEqual(maxAllowedHz + 1e-6);
          }
        }
        for (const flt of ctx.filters) {
          for (const op of flt.frequency.ops) {
            if (op.op !== 'cancelScheduledValues') {
              expect(Number.isFinite(op.value)).toBe(true);
              expect(op.value).toBeGreaterThanOrEqual(20);
              expect(op.value).toBeLessThanOrEqual(maxAllowedHz + 1e-6);
            }
          }
        }

        expect(ctx.bufferSources.length).toBeGreaterThan(0);
        assertAllVoiceEnvelopesValid(ctx);
      }
    });

    it('produces deterministic buffer offsets and schedules for identical seeds', () => {
      const runWithSeed = (seed: number) => {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ seed, musicVolume: 0.4 });
        stepSimulation(
          engine,
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ tide: 12, combatIntensity: 0.9 }),
          0,
          1.2,
          0.03,
        );
        return {
          offsets: ctx.bufferSources.map((s) => s.startOffset),
          freqs: ctx.oscillators.map((o) => o.frequency.ops[0]?.value),
        };
      };

      const a = runWithSeed(1337);
      const b = runWithSeed(1337);
      expect(a.offsets.length).toBeGreaterThan(0);
      expect(a).toEqual(b);
    });

    it('degrades gracefully without leaking nodes when oscillator start throws', () => {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const origCreateOsc = ctx.createOscillator.bind(ctx);
      ctx.createOscillator = () => {
        const osc = origCreateOsc() as MockOscillatorNode;
        osc.start = () => {
          throw new Error('simulated Web Audio start failure');
        };
        return osc;
      };

      const engine = new ProceduralMusicEngine({ musicVolume: 0.4 });
      expect(() => {
        engine.update(ctx, masterGain, whiteBuf, pinkBuf, makeState({ phase: 'intermission' }), 0);
      }).not.toThrow();

      expect(engine.getTelemetry().activeMusicVoices).toBe(0);
      for (const osc of ctx.oscillators) {
        expect(osc.disconnectCount).toBeGreaterThanOrEqual(1);
      }
      for (const g of ctx.gains.slice(2)) {
        expect(g.disconnectCount).toBeGreaterThanOrEqual(1);
      }
    });
  });

  describe('Red-Team R1 regression & edge coverage (P1-1..P2-3)', () => {
    it('[P1-1] recovers cleanly from backwards clock resets in update(), getTelemetry(), setVolume(), and reset()', () => {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });

      // Advance normally to t = 50s with active duck
      stepSimulation(engine, ctx, masterGain, whiteBuf, pinkBuf, makeState({ combatIntensity: 0.7 }), 50.0, 0.4);
      engine.triggerDuck(0.25, 0.05, 1.0, 1.0, 50.4);
      expect(engine.getTelemetry().activeMusicVoices).toBeGreaterThan(0);

      // Clock jumps backwards from ~50.4s -> 1.0s
      const oscCountBeforeReset = ctx.oscillators.length;
      ctx.currentTime = 1.0;
      engine.update(ctx, masterGain, whiteBuf, pinkBuf, makeState({ combatIntensity: 0.7 }), 1.0);

      // New voices should be scheduled around t = 1.0s, and getTelemetry() must NOT kill them
      const newOscs = ctx.oscillators.slice(oscCountBeforeReset);
      expect(newOscs.length).toBeGreaterThan(0);
      expect(newOscs[0]!.startedAt).toBeGreaterThanOrEqual(1.0);
      expect(newOscs[0]!.startedAt).toBeLessThan(2.0);

      const tel = engine.getTelemetry();
      expect(tel.playing).toBe(true);
      expect(tel.activeMusicVoices).toBeGreaterThan(0);
      expect(tel.duckGain).toBeCloseTo(1.0, 3);

      // setVolume() must schedule ramps at ~1.0s, NOT latched at 50.4s
      const opsBeforeVol = ctx.gains[1]!.gain.ops.length;
      engine.setVolume(0.7);
      const volOps = ctx.gains[1]!.gain.ops.slice(opsBeforeVol);
      expect(volOps.length).toBeGreaterThan(0);
      for (const op of volOps) {
        expect(op.time).toBeLessThan(2.0);
      }

      // reset() resets lastUpdateNowSec to sanitized ctx.currentTime (or 0 when unattached)
      ctx.currentTime = 0.25;
      engine.reset();
      engine.setVolume(0.5);
      const resetVolOp = ctx.gains[1]!.gain.ops[ctx.gains[1]!.gain.ops.length - 1]!;
      expect(resetVolOp.time).toBeLessThan(1.0);

      // Unattached engine reset resets clock to 0
      const unattached = new ProceduralMusicEngine({ musicVolume: 0.5 });
      unattached.triggerDuck(0.3, 0.05, 0.5, 0.5, 100);
      unattached.reset();
      expect(unattached.getTelemetry().duckGain).toBe(1);
    });

    it('[P1-1] switches audio contexts cleanly (ctx1 -> ctx2) and rolls back with zero stale refs when re-attach throws', () => {
      const h1 = createHarness();
      const h2 = createHarness();
      const hFail = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });

      // Run on ctx1 up to t = 40s with active duck
      stepSimulation(engine, h1.ctx, h1.masterGain, h1.whiteBuf, h1.pinkBuf, makeState({ combatIntensity: 0.8 }), 40.0, 0.3);
      engine.triggerDuck(0.2, 0.05, 2.0, 2.0, 40.3);
      expect(engine.isGraphInitialized()).toBe(true);
      const ctx1Filter = h1.ctx.filters[0]!;
      const ctx1Duck = h1.ctx.gains[0]!;
      const ctx1Bus = h1.ctx.gains[1]!;

      // Switch to ctx2 starting at t = 0.0s
      h2.ctx.currentTime = 0;
      stepSimulation(engine, h2.ctx, h2.masterGain, h2.whiteBuf, h2.pinkBuf, makeState({ combatIntensity: 0.8 }), 0, 0.25);

      // Old ctx1 nodes must be disconnected and old voices stopped
      expect(ctx1Filter.disconnectCount).toBeGreaterThanOrEqual(1);
      expect(ctx1Duck.disconnectCount).toBeGreaterThanOrEqual(1);
      expect(ctx1Bus.disconnectCount).toBeGreaterThanOrEqual(1);
      for (const osc of h1.ctx.oscillators) {
        expect(osc.disconnectCount).toBeGreaterThanOrEqual(1);
      }

      // New ctx2 must be playing with fresh duckGain = 1 and timestamps near 0s (no leaked 40s state)
      expect(engine.isGraphInitialized()).toBe(true);
      const tel2 = engine.getTelemetry();
      expect(tel2.playing).toBe(true);
      expect(tel2.activeMusicVoices).toBeGreaterThan(0);
      expect(tel2.duckGain).toBeCloseTo(1.0, 3);
      expect(h2.ctx.oscillators.length).toBeGreaterThan(0);
      expect(h2.ctx.oscillators[0]!.startedAt).toBeLessThan(1.0);

      // Failing re-attach (ctx2 -> hFail where createGain throws on bus creation) must leave zero stale refs
      let gainCalls = 0;
      const origCreateGain = hFail.ctx.createGain.bind(hFail.ctx);
      hFail.ctx.createGain = () => {
        gainCalls += 1;
        if (gainCalls === 2) {
          throw new Error('simulated bus gain creation failure');
        }
        return origCreateGain();
      };

      const ctx2Filter = h2.ctx.filters[0]!;
      const ctx2Bus = h2.ctx.gains[1]!;
      expect(engine.attachGraphIfNeeded(hFail.ctx, hFail.masterGain, hFail.whiteBuf, hFail.pinkBuf, 0)).toBe(false);

      // Old ctx2 graph torn down, partial hFail nodes rolled back, zero stale refs
      expect(ctx2Filter.disconnectCount).toBeGreaterThanOrEqual(1);
      expect(ctx2Bus.disconnectCount).toBeGreaterThanOrEqual(1);
      expect(hFail.ctx.filters[0]?.disconnectCount).toBeGreaterThanOrEqual(1);
      expect(hFail.ctx.gains[0]?.disconnectCount).toBeGreaterThanOrEqual(1);
      expect(engine.isGraphInitialized()).toBe(false);
      expect(engine.getTelemetry().playing).toBe(false);
      expect(engine.getTelemetry().activeMusicVoices).toBe(0);

      // Subsequent setVolume must NOT touch old ctx2 bus (zero stale ctx/bus reference)
      const ctx2BusOpsBefore = ctx2Bus.gain.ops.length;
      engine.setVolume(0.2);
      expect(ctx2Bus.gain.ops.length).toBe(ctx2BusOpsBefore);
    });

    it('[P1-2] preserves stopTime > endTime > safeStart and gain/source start alignment at extreme timestamps (1e18)', () => {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });

      // Armory step 0 spawns tone + pink noise; combat step 0 spawns tone + filtered tone
      engine.update(ctx, masterGain, whiteBuf, pinkBuf, makeState({ armoryOpen: true }), 1e18);
      engine.update(
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeState({ phase: 'combat', tide: 16, combatIntensity: 0.95 }),
        1e18,
      );

      expect(ctx.oscillators.length).toBeGreaterThan(0);
      expect(ctx.bufferSources.length).toBeGreaterThan(0);
      expect(ctx.filters.length).toBeGreaterThan(1);
      for (const osc of ctx.oscillators) {
        expect(osc.stoppedAt!).toBeGreaterThan(osc.startedAt!);
        const g = findVoiceGainNode(osc)!;
        expect(g.gain.ops[0]!.time).toBe(osc.startedAt);
        const tailTime = g.gain.ops[g.gain.ops.length - 1]!.time;
        expect(tailTime).toBeGreaterThan(osc.startedAt!);
        expect(osc.stoppedAt!).toBeGreaterThan(tailTime);
      }
      for (const src of ctx.bufferSources) {
        expect(src.stoppedAt!).toBeGreaterThan(src.startedAt!);
        const g = findVoiceGainNode(src)!;
        expect(g.gain.ops[0]!.time).toBe(src.startedAt);
        const tailTime = g.gain.ops[g.gain.ops.length - 1]!.time;
        expect(tailTime).toBeGreaterThan(src.startedAt!);
        expect(src.stoppedAt!).toBeGreaterThan(tailTime);
      }
      assertAllVoiceEnvelopesValid(ctx);
    });

    it('[P1-3] maps endless Warden IDs/names, Chinese canonical names, and legacy aliases, rejects unknown strings, and honors activeBossId in boss_warning', () => {
      const aliasCases: ReadonlyArray<{
        readonly input: string;
        readonly expectedId: TidebringerId;
        readonly expectedRootHz: number;
      }> = [
        { input: 'ash_warden_1', expectedId: 'tidebringer-ironspine', expectedRootHz: 55.0 },
        { input: '裂灰执潮者', expectedId: 'tidebringer-ironspine', expectedRootHz: 55.0 },
        { input: '执潮者 · 铁脊', expectedId: 'tidebringer-ironspine', expectedRootHz: 55.0 },
        { input: 'ash_warden_2', expectedId: 'tidebringer-veilcaster', expectedRootHz: 73.4 },
        { input: '焦铁执潮者', expectedId: 'tidebringer-veilcaster', expectedRootHz: 73.4 },
        { input: '执潮者 · 灰幕', expectedId: 'tidebringer-veilcaster', expectedRootHz: 73.4 },
        { input: 'tidebringer-slagcore', expectedId: 'tidebringer-veilcaster', expectedRootHz: 73.4 },
        { input: 'ash_warden_3', expectedId: 'tidebringer-breachfang', expectedRootHz: 46.25 },
        { input: '蚀骨执潮者', expectedId: 'tidebringer-breachfang', expectedRootHz: 46.25 },
        { input: '执潮者 · 蚀壁', expectedId: 'tidebringer-breachfang', expectedRootHz: 46.25 },
        { input: 'tidebringer-abyssal', expectedId: 'tidebringer-breachfang', expectedRootHz: 46.25 },
        { input: 'ash_warden_4', expectedId: 'tidebringer-ashencrown', expectedRootHz: 36.7 },
        { input: '烬渊执潮者', expectedId: 'tidebringer-ashencrown', expectedRootHz: 36.7 },
        { input: '执潮者 · 终烬', expectedId: 'tidebringer-ashencrown', expectedRootHz: 36.7 },
        { input: 'tidebringer-sovereign', expectedId: 'tidebringer-ashencrown', expectedRootHz: 36.7 },
      ];

      for (const tc of aliasCases) {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.45 });
        stepSimulation(
          engine,
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ phase: 'combat', tide: 25, activeBossId: tc.input, activeBossForm: 1 }),
          0,
          0.6,
        );
        const tel = engine.getTelemetry();
        expect(tel.mode, `alias ${tc.input}`).toBe('boss');
        expect(tel.bossId, `alias ${tc.input}`).toBe(tc.expectedId);

        const freqs = ctx.oscillators.map((o) => o.frequency.ops[0]?.value ?? 0);
        expect(
          freqs.some((hz) => Math.abs(hz - tc.expectedRootHz) < 0.2),
          `alias ${tc.input} should play root ${tc.expectedRootHz}Hz`,
        ).toBe(true);
      }

      // Empty or unrecognized strings MUST return null (stay in combat, NEVER default to Ironspine)
      for (const unknownId of ['', '   ', 'unknown-enemy', 'ash_warden_99', 'random-mob']) {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.45 });
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ phase: 'combat', tide: 5, activeBossId: unknownId }),
          0,
        );
        const tel = engine.getTelemetry();
        expect(tel.mode, `unknown "${unknownId}"`).toBe('combat');
        expect(tel.bossId, `unknown "${unknownId}"`).toBeNull();
      }

      // boss_warning / boss_intro MUST honor explicit activeBossId BEFORE tide bucketing
      // e.g. tide=5 (normally Ironspine 55Hz) with activeBossId='tidebringer-breachfang' -> 46.25Hz!
      // and tide=25 (normally Ashencrown 36.7Hz) with activeBossId='ash_warden_1' -> 55.0Hz!
      const warningOverrides: ReadonlyArray<{
        readonly tide: number;
        readonly activeBossId: string;
        readonly expectedRootHz: number;
      }> = [
        { tide: 5, activeBossId: 'tidebringer-breachfang', expectedRootHz: 46.25 },
        { tide: 5, activeBossId: '烬渊执潮者', expectedRootHz: 36.7 },
        { tide: 25, activeBossId: 'ash_warden_1', expectedRootHz: 55.0 },
        { tide: 20, activeBossId: '焦铁执潮者', expectedRootHz: 73.4 },
      ];

      for (const wo of warningOverrides) {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.45 });
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({
            phase: 'boss_intro',
            tide: wo.tide,
            bossWarningActive: true,
            bossWarningProgress: 0.3,
            activeBossId: wo.activeBossId,
          }),
          0,
        );
        expect(engine.getTelemetry().mode).toBe('boss_warning');
        const sawFreqs = ctx.oscillators
          .filter((o) => o.type === 'sawtooth')
          .map((o) => o.frequency.ops[0]?.value ?? 0);
        expect(
          sawFreqs.some((hz) => Math.abs(hz - wo.expectedRootHz) < 0.15),
          `boss_warning override (${wo.tide}, ${wo.activeBossId}) expected ${wo.expectedRootHz}Hz in [${sawFreqs.join(', ')}]`,
        ).toBe(true);
      }
    });

    it('[P2-1] prevents step stacking on 240ms frame hitches so at most one catch-up step triggers at safeNow', () => {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.45 });
      // Breachfang F3 = 148 BPM -> stepDurationSec ≈ 0.10135s
      const state = makeState({
        phase: 'combat',
        tide: 15,
        activeBossId: 'tidebringer-breachfang',
        activeBossForm: 3,
      });
      const stepDur = 60 / 148 / 4;

      // Steady start up to t = 0.50s
      stepSimulation(engine, ctx, masterGain, whiteBuf, pinkBuf, state, 0, 0.5, 0.025);
      const oscBeforeHitch = ctx.oscillators.length;

      // Simulate a 240ms hitch (< MUSIC_CATCHUP_CLAMP_SEC = 0.25s, > 2x stepDurationSec)
      const hitchNow = 0.74;
      ctx.currentTime = hitchNow;
      engine.update(ctx, masterGain, whiteBuf, pinkBuf, state, hitchNow);

      const hitchedOscs = ctx.oscillators.slice(oscBeforeHitch);
      expect(hitchedOscs.length).toBeGreaterThan(0);

      // Extract unique step timestamps scheduled during the hitch recovery
      const uniqueTimes = Array.from(
        new Set(hitchedOscs.map((o) => Number((o.startedAt ?? -1).toFixed(5)))),
      ).sort((a, b) => a - b);

      // Check voices at hitchNow: at most 1 step's worth of oscillators (<= 3 per step in Breachfang F3),
      // NEVER 2 or 3 stacked steps (which would be 6+ oscillators all starting at exact hitchNow).
      const oscsAtHitchNow = hitchedOscs.filter(
        (o) => Math.abs((o.startedAt ?? -1) - hitchNow) < 1e-4,
      );
      expect(oscsAtHitchNow.length).toBeLessThanOrEqual(3);

      // Subsequent scheduled steps must be spaced by ~stepDurationSec
      for (let i = 1; i < uniqueTimes.length; i += 1) {
        expect(uniqueTimes[i]! - uniqueTimes[i - 1]!).toBeCloseTo(stepDur, 3);
      }
    });

    it('[P2-2] fades live voices smoothly over 5ms on mute/disable/suspend/detonation/preemption and cleans up closed contexts', () => {
      const verifySmoothFade = (
        label: string,
        triggerStop: (
          engine: ProceduralMusicEngine,
          ctx: MockAudioContext,
          masterGain: MockGainNode,
          whiteBuf: MockAudioBuffer,
          pinkBuf: MockAudioBuffer,
          now: number,
        ) => void,
      ) => {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });
        stepSimulation(
          engine,
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ phase: 'combat', tide: 5, activeBossId: 'tidebringer-ironspine', activeBossForm: 1 }),
          0,
          0.2,
          0.02,
        );
        expect(engine.getTelemetry().activeMusicVoices, label).toBeGreaterThan(0);

        const stopNow = 0.22;
        ctx.currentTime = stopNow;
        triggerStop(engine, ctx, masterGain, whiteBuf, pinkBuf, stopNow);

        // Synchronous activeMusicVoices accounting drops immediately to 0
        expect(engine.getTelemetry().activeMusicVoices, `${label} sync count`).toBe(0);

        // At least one previously live voice must have a 5ms linear fade to 0 and stop at stopNow + 0.008
        const fadedGains = ctx.gains.slice(2).filter((g) => {
          const ops = g.gain.ops;
          const last = ops[ops.length - 1];
          const prev = ops[ops.length - 2];
          const cancel = ops[ops.length - 3];
          return (
            cancel?.op === 'cancelScheduledValues' &&
            prev?.op === 'setValueAtTime' &&
            last?.op === 'linearRampToValueAtTime' &&
            last.value === 0 &&
            Math.abs(last.time - prev.time - 0.005) < 1e-5
          );
        });
        expect(fadedGains.length, `${label} should schedule 5ms linear fade-out`).toBeGreaterThan(0);
        const stoppedWithPad = ctx.oscillators.some(
          (o) => o.stoppedAt !== null && Math.abs(o.stoppedAt - (stopNow + 0.008)) < 1e-5,
        );
        expect(stoppedWithPad, `${label} should schedule source.stop(now + 0.008)`).toBe(true);

        // Firing onended disconnects fading voices cleanly
        for (const osc of ctx.oscillators) {
          osc.triggerEnded();
        }
        for (const src of ctx.bufferSources) {
          src.triggerEnded();
        }
        for (const g of ctx.gains.slice(2)) {
          expect(g.disconnectCount, `${label} gain disconnect`).toBeGreaterThanOrEqual(1);
        }
        assertAllVoiceEnvelopesValid(ctx);
      };

      verifySmoothFade('setVolume(0)', (engine) => engine.setVolume(0));
      verifySmoothFade('setEnabled(false)', (engine) => engine.setEnabled(false));
      verifySmoothFade('suspend()', (engine, _ctx, _m, _w, _p, now) => engine.suspend(now));
      verifySmoothFade('climax_outro detonation', (engine, ctx, m, w, p, now) =>
        engine.update(ctx, m, w, p, makeState({ tide: 20, climaxOutroAct: 'detonation' }), now),
      );

      // Voice preemption in checkVoiceSlot() also uses a genuine 5ms live fade-out
      {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });
        stepSimulation(
          engine,
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ tide: 20, activeBossId: 'tidebringer-ashencrown', activeBossForm: 3 }),
          0,
          1.2,
          0.02,
        );
        assertAllVoiceEnvelopesValid(ctx);

        // Saturate all 8 active voice slots with live overlapping tones, then preempt at t=2.05s
        // while every victim is mid-envelope (currentGain > 0) to verify true 5ms live fade-out.
        const spawner = engine as unknown as {
          spawnToneVoice(
            shape: OscillatorType,
            startHz: number,
            endHz: number | undefined,
            startTime: number,
            durationSec: number,
            attackSec: number,
            sustainSec: number,
            peakGain: number,
            priority: 1 | 2 | 3 | 4,
          ): void;
        };
        ctx.currentTime = 2.0;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ phase: 'combat', tide: 1, combatIntensity: 0.2 }),
          2.0,
        );
        const gainsBeforePreempt = ctx.gains.length;
        for (let i = 0; i < MAX_MUSIC_VOICES; i += 1) {
          spawner.spawnToneVoice('sine', 220 + i * 20, undefined, 2.0, 0.5, 0.01, 0.2, 0.06, 2);
        }
        ctx.currentTime = 2.05;
        spawner.spawnToneVoice('sawtooth', 440, undefined, 2.05, 0.25, 0.005, 0.05, 0.08, 4);

        const preemptedFades = ctx.gains.slice(gainsBeforePreempt).filter((g) => {
          const cancelIdx = g.gain.ops.findIndex(
            (op) => op.op === 'cancelScheduledValues' && Math.abs(op.time - 2.05) < 1e-6,
          );
          if (cancelIdx < 0) {
            return false;
          }
          const anchor = g.gain.ops[cancelIdx + 1];
          const ramp = g.gain.ops[cancelIdx + 2];
          return (
            anchor?.op === 'setValueAtTime' &&
            anchor.value > 0 &&
            Math.abs(anchor.time - 2.05) < 1e-6 &&
            ramp?.op === 'linearRampToValueAtTime' &&
            ramp.value === 0 &&
            Math.abs(ramp.time - 2.055) < 1e-6
          );
        });
        expect(preemptedFades.length).toBeGreaterThan(0);
        assertAllVoiceEnvelopesValid(ctx);
      }

      // Closed context: isGraphInitialized() returns false & update() releases stale activeVoices immediately
      {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });
        stepSimulation(engine, ctx, masterGain, whiteBuf, pinkBuf, makeState({ combatIntensity: 0.8 }), 0, 0.25);
        expect(engine.isGraphInitialized()).toBe(true);
        expect(engine.getTelemetry().activeMusicVoices).toBeGreaterThan(0);

        ctx.state = 'closed';
        expect(engine.isGraphInitialized()).toBe(false);

        engine.update(ctx, masterGain, whiteBuf, pinkBuf, makeState({ combatIntensity: 0.8 }), 0.3);
        expect(engine.getTelemetry().initialized).toBe(false);
        expect(engine.getTelemetry().playing).toBe(false);
        expect(engine.getTelemetry().activeMusicVoices).toBe(0);
        for (const osc of ctx.oscillators) {
          expect(osc.disconnectCount).toBeGreaterThanOrEqual(1);
        }
      }

      // nextBufferOffset handles overflowing length / sampleRate === Infinity cleanly (offset === 0)
      {
        const { ctx, masterGain } = createHarness();
        const overflowBuf: AudioBufferLike = {
          length: 1e308,
          sampleRate: 1e-10,
          getChannelData: () => new Float32Array(1),
        };
        const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });
        stepSimulation(
          engine,
          ctx,
          masterGain,
          overflowBuf,
          overflowBuf,
          makeState({ combatIntensity: 0.9 }),
          0,
          0.5,
          0.03,
        );
        expect(ctx.bufferSources.length).toBeGreaterThan(0);
        for (const src of ctx.bufferSources) {
          expect(src.startOffset).toBe(0);
        }
      }
    });

    it('[P2-3] rolls back cleanly when spawnFilteredToneVoice or spawnNoiseVoice start()/stop() throws', () => {
      // Filtered tone voice: start() throws & stop() throws
      for (const failOn of ['start', 'stop'] as const) {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const origCreateOsc = ctx.createOscillator.bind(ctx);
        ctx.createOscillator = () => {
          const osc = origCreateOsc() as MockOscillatorNode;
          if (failOn === 'start') {
            osc.start = () => {
              throw new Error('simulated filtered osc start failure');
            };
          } else {
            osc.stop = () => {
              throw new Error('simulated filtered osc stop failure');
            };
          }
          return osc;
        };

        const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });
        expect(() => {
          // Veilcaster F1 spawns filtered tone arpeggio + plain tone sub
          stepSimulation(
            engine,
            ctx,
            masterGain,
            whiteBuf,
            pinkBuf,
            makeState({ tide: 10, activeBossId: 'tidebringer-veilcaster', activeBossForm: 1 }),
            0,
            0.25,
          );
        }).not.toThrow();

        expect(engine.getTelemetry().activeMusicVoices).toBe(0);
        expect(ctx.filters.length).toBeGreaterThan(1);
        for (const osc of ctx.oscillators) {
          expect(osc.disconnectCount).toBeGreaterThanOrEqual(1);
        }
        for (const flt of ctx.filters.slice(1)) {
          expect(flt.disconnectCount).toBeGreaterThanOrEqual(1);
        }
        for (const g of ctx.gains.slice(2)) {
          expect(g.disconnectCount).toBeGreaterThanOrEqual(1);
        }
      }

      // Noise voice: start() throws & stop() throws
      for (const failOn of ['start', 'stop'] as const) {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const origCreateBufSrc = ctx.createBufferSource.bind(ctx);
        ctx.createBufferSource = () => {
          const src = origCreateBufSrc() as MockBufferSourceNode;
          if (failOn === 'start') {
            src.start = () => {
              throw new Error('simulated noise start failure');
            };
          } else {
            src.stop = () => {
              throw new Error('simulated noise stop failure');
            };
          }
          return src;
        };

        const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });
        expect(() => {
          stepSimulation(
            engine,
            ctx,
            masterGain,
            whiteBuf,
            pinkBuf,
            makeState({ phase: 'armory' as unknown as MusicStateInput['phase'], armoryOpen: true }),
            0,
            0.25,
          );
        }).not.toThrow();

        expect(ctx.bufferSources.length).toBeGreaterThan(0);
        for (const src of ctx.bufferSources) {
          expect(src.disconnectCount).toBeGreaterThanOrEqual(1);
          expect(src.onended).toBeNull();
        }
        // Voice filter attached to failed noise source must be disconnected
        for (const flt of ctx.filters.slice(1)) {
          expect(flt.disconnectCount).toBeGreaterThanOrEqual(1);
        }
      }
    });

    it('[P2-3] covers showcaseOpen && !armoryOpen, turretOverheated in boss mode, and activeBossHpRatio filter boost', () => {
      // 1) showcaseOpen && !armoryOpen multiplies modeMixGain by 0.1x
      {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ phase: 'combat', tide: 1, combatIntensity: 0, armoryOpen: false, showcaseOpen: false }),
          0,
        );
        const normalGain = getLastScheduledValue(ctx.gains[1]!.gain);
        expect(normalGain).toBeCloseTo(0.5 * 0.84, 3);

        ctx.currentTime = 0.2;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ phase: 'combat', tide: 1, combatIntensity: 0, armoryOpen: false, showcaseOpen: true }),
          0.2,
        );
        const showcaseGain = getLastScheduledValue(ctx.gains[1]!.gain);
        expect(showcaseGain).toBeCloseTo(normalGain * 0.1, 4);
      }

      // 2) turretOverheated in boss mode applies 0.85x filter dip, and activeBossHpRatio boosts filter by (1 - hpRatio) * 100Hz
      {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({
            phase: 'combat',
            tide: 5,
            activeBossId: 'tidebringer-ironspine',
            activeBossForm: 1,
            activeBossHpRatio: 1.0,
            turretOverheated: false,
          }),
          0,
        );
        const fullHpHz = getLastScheduledValue(ctx.filters[0]!.frequency);
        expect(fullHpHz).toBeCloseTo(950, 0);

        // Low HP (0.2) -> +80Hz boost (950 + 80 = 1030Hz)
        ctx.currentTime = 0.25;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({
            phase: 'combat',
            tide: 5,
            activeBossId: 'tidebringer-ironspine',
            activeBossForm: 1,
            activeBossHpRatio: 0.2,
            turretOverheated: false,
          }),
          0.25,
        );
        const lowHpHz = getLastScheduledValue(ctx.filters[0]!.frequency);
        expect(lowHpHz).toBeCloseTo(1030, 0);

        // Turret overheated in boss mode -> 1030 * 0.85 = 875.5Hz
        ctx.currentTime = 0.5;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({
            phase: 'combat',
            tide: 5,
            activeBossId: 'tidebringer-ironspine',
            activeBossForm: 1,
            activeBossHpRatio: 0.2,
            turretOverheated: true,
          }),
          0.5,
        );
        const overheatedBossHz = getLastScheduledValue(ctx.filters[0]!.frequency);
        expect(overheatedBossHz).toBeCloseTo(1030 * 0.85, 0);

        // Ashencrown Law 3 stays pinned at 3200Hz regardless of HP ratio (no extra boost past 3200Hz)
        ctx.currentTime = 0.75;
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
            activeBossHpRatio: 0.1,
            turretOverheated: false,
          }),
          0.75,
        );
        expect(getLastScheduledValue(ctx.filters[0]!.frequency)).toBeCloseTo(3200, 0);
      }
    });
  });

  describe('ruthless audit regression coverage (P1/P2 defects)', () => {
    it('[Audit #1 | P1] 60fps tabHidden loop schedules one exact 25ms fade, emits 0 extra bus ops after frame 1, prunes fadingVoices, and cleanly re-fades after resume', () => {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });

      // Start combat music so active voices exist
      stepSimulation(
        engine,
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeState({ phase: 'combat', tide: 8, combatIntensity: 0.9 }),
        0,
        0.48,
        0.02,
      );
      expect(engine.getTelemetry().activeMusicVoices).toBeGreaterThan(0);

      const musicBusGain = ctx.gains[1]!.gain;
      const opsBeforeHide = musicBusGain.ops.length;
      const hideStartSec = 0.5;

      // Simulate 12 frames at 60fps with tabHidden=true (NO onended fired!)
      const frameDt = 1 / 60;
      for (let frame = 0; frame < 12; frame += 1) {
        const t = hideStartSec + frame * frameDt;
        ctx.currentTime = t;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ phase: 'combat', tide: 8, combatIntensity: 0.9, tabHidden: true }),
          t,
        );
      }

      // Frame 1 schedules exactly ONE 25ms fade [cancel, set, lin(0, hideStartSec + 0.025)].
      // Frames 2..12 must add ZERO redundant AudioParam ops and NEVER Zeno-extend the ramp!
      const hideOps = musicBusGain.ops.slice(opsBeforeHide);
      expect(hideOps.length).toBe(3);
      expect(hideOps[0]!.op).toBe('cancelScheduledValues');
      expect(hideOps[0]!.time).toBeCloseTo(hideStartSec, 6);
      expect(hideOps[1]!.op).toBe('setValueAtTime');
      expect(hideOps[1]!.time).toBeCloseTo(hideStartSec, 6);
      expect(hideOps[2]!.op).toBe('linearRampToValueAtTime');
      expect(hideOps[2]!.value).toBe(0);
      expect(hideOps[2]!.time).toBeCloseTo(hideStartSec + 0.025, 6);

      // Fading voices must have been pruned and disconnected while tab was hidden (by t ~= 0.683s > 0.528s)
      const internal = engine as unknown as {
        fadingVoices: unknown[];
      };
      expect(internal.fadingVoices.length).toBe(0);
      for (const osc of ctx.oscillators) {
        expect(osc.disconnectCount).toBeGreaterThanOrEqual(1);
      }
      for (const g of ctx.gains.slice(2)) {
        expect(g.disconnectCount).toBeGreaterThanOrEqual(1);
      }

      // Resume playback at t = 0.75s, then hide again at t = 0.95s -> fresh 25ms fade schedules cleanly
      stepSimulation(
        engine,
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeState({ phase: 'combat', tide: 8, combatIntensity: 0.9, tabHidden: false }),
        0.75,
        0.16,
        0.02,
      );
      expect(engine.getTelemetry().playing).toBe(true);
      expect(engine.getTelemetry().activeMusicVoices).toBeGreaterThan(0);

      const opsBeforeSecondHide = musicBusGain.ops.length;
      const secondHideStart = 0.95;
      for (let frame = 0; frame < 6; frame += 1) {
        const t = secondHideStart + frame * frameDt;
        ctx.currentTime = t;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ phase: 'combat', tide: 8, combatIntensity: 0.9, tabHidden: true }),
          t,
        );
      }
      const secondHideOps = musicBusGain.ops.slice(opsBeforeSecondHide);
      expect(secondHideOps.length).toBe(3);
      expect(secondHideOps[2]!.op).toBe('linearRampToValueAtTime');
      expect(secondHideOps[2]!.value).toBe(0);
      expect(secondHideOps[2]!.time).toBeCloseTo(secondHideStart + 0.025, 6);
    });

    it('[Audit #2A | P1] closed ctx1 with active duck -> getTelemetry() -> attachGraphIfNeeded(ctx2) emits zero ghost duck ops while preserving pre-init triggerDuck', () => {
      const h1 = createHarness();
      const h2 = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });

      // Active duck scheduled on ctx1 at t = 40..50.05s
      stepSimulation(
        engine,
        h1.ctx,
        h1.masterGain,
        h1.whiteBuf,
        h1.pinkBuf,
        makeState({ combatIntensity: 0.7 }),
        40.0,
        0.2,
      );
      engine.triggerDuck(0.2, 0.05, 5, 5, 40);

      // ctx1 closes and getTelemetry() tears down the graph
      h1.ctx.state = 'closed';
      const closedTel = engine.getTelemetry();
      expect(closedTel.initialized).toBe(false);
      expect(closedTel.duckGain).toBeCloseTo(1.0, 6);
      expect(closedTel.mode).toBe('silent');

      // Attach ctx2 starting at t = 0: must have duckGain === 1.0 and ZERO ghost duck ops at 40..50s
      h2.ctx.currentTime = 0;
      expect(engine.attachGraphIfNeeded(h2.ctx, h2.masterGain, h2.whiteBuf, h2.pinkBuf, 0)).toBe(true);
      const ctx2DuckGain = h2.ctx.gains[0]!;
      expect(ctx2DuckGain.gain.ops.length).toBe(1);
      expect(ctx2DuckGain.gain.ops[0]!.op).toBe('setValueAtTime');
      expect(ctx2DuckGain.gain.ops[0]!.value).toBe(1);
      expect(ctx2DuckGain.gain.ops[0]!.time).toBe(0);
      expect(engine.getTelemetry().duckGain).toBeCloseTo(1.0, 6);

      // Pre-init triggerDuck (before any context was ever attached) MUST STILL apply on first attach!
      const hFresh = createHarness();
      const freshEngine = new ProceduralMusicEngine({ musicVolume: 0.5 });
      freshEngine.triggerDuck(0.25, 0.05, 0.2, 0.4, 0);
      expect(
        freshEngine.attachGraphIfNeeded(hFresh.ctx, hFresh.masterGain, hFresh.whiteBuf, hFresh.pinkBuf, 0),
      ).toBe(true);
      const freshDuckOps = hFresh.ctx.gains[0]!.gain.ops;
      expect(freshDuckOps.some((op) => op.op === 'linearRampToValueAtTime' && Math.abs(op.value - 0.25) < 1e-6)).toBe(
        true,
      );
    });

    it('[Audit #2B | P1] defeat mode on ctx1 -> switching to ctx2 in defeat cleanly fires triggerDefeatDecayPad', () => {
      // Case 1: Live switch ctx1 -> ctx2 while both in defeat mode
      {
        const h1 = createHarness();
        const h2 = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });

        h1.ctx.currentTime = 1.0;
        engine.update(h1.ctx, h1.masterGain, h1.whiteBuf, h1.pinkBuf, makeState({ phase: 'defeat' }), 1.0);
        expect(engine.getTelemetry().mode).toBe('defeat');
        expect(engine.getTelemetry().activeMusicVoices).toBeGreaterThan(0);

        h2.ctx.currentTime = 0.0;
        engine.update(h2.ctx, h2.masterGain, h2.whiteBuf, h2.pinkBuf, makeState({ phase: 'defeat' }), 0.0);
        expect(engine.getTelemetry().mode).toBe('defeat');
        expect(engine.getTelemetry().activeMusicVoices).toBeGreaterThan(0);
        expect(h2.ctx.oscillators.length).toBeGreaterThan(0);
      }

      // Case 2: ctx1 enters defeat -> ctx1 closes -> ctx2 enters defeat
      {
        const h1 = createHarness();
        const h2 = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });

        h1.ctx.currentTime = 2.0;
        engine.update(h1.ctx, h1.masterGain, h1.whiteBuf, h1.pinkBuf, makeState({ phase: 'defeat' }), 2.0);
        expect(engine.getTelemetry().activeMusicVoices).toBeGreaterThan(0);

        h1.ctx.state = 'closed';
        expect(engine.getTelemetry().initialized).toBe(false);

        h2.ctx.currentTime = 0.0;
        engine.update(h2.ctx, h2.masterGain, h2.whiteBuf, h2.pinkBuf, makeState({ phase: 'defeat' }), 0.0);
        expect(engine.getTelemetry().mode).toBe('defeat');
        expect(engine.getTelemetry().activeMusicVoices).toBeGreaterThan(0);
        expect(h2.ctx.oscillators.length).toBeGreaterThan(0);
      }
    });

    it('[Audit #4A | P1] saturated voice cap (8/8) preserves healthy voices on spawn failure and never stops unstarted sources', () => {
      type SpawnKind = 'tone' | 'filtered' | 'noise';
      type FailPhase = 'create' | 'start' | 'stop';

      const matrix: ReadonlyArray<{ readonly kind: SpawnKind; readonly phase: FailPhase }> = [
        { kind: 'tone', phase: 'create' },
        { kind: 'tone', phase: 'start' },
        { kind: 'tone', phase: 'stop' },
        { kind: 'filtered', phase: 'create' },
        { kind: 'filtered', phase: 'start' },
        { kind: 'filtered', phase: 'stop' },
        { kind: 'noise', phase: 'create' },
        { kind: 'noise', phase: 'start' },
        { kind: 'noise', phase: 'stop' },
      ];

      type InternalMusicSpawner = {
        spawnToneVoice(
          shape: OscillatorType,
          startHz: number,
          endHz: number | undefined,
          startTime: number,
          durationSec: number,
          attackSec: number,
          sustainSec: number,
          peakGain: number,
          priority: 1 | 2 | 3 | 4,
        ): void;
        spawnFilteredToneVoice(
          shape: OscillatorType,
          startHz: number,
          endHz: number | undefined,
          startTime: number,
          durationSec: number,
          attackSec: number,
          sustainSec: number,
          peakGain: number,
          filterType: BiquadFilterType,
          filterStartHz: number,
          filterEndHz: number | undefined,
          filterQ: number,
          priority: 1 | 2 | 3 | 4,
        ): void;
        spawnNoiseVoice(
          color: 'white' | 'pink',
          startTime: number,
          durationSec: number,
          attackSec: number,
          peakGain: number,
          filterType: BiquadFilterType,
          filterStartHz: number,
          filterEndHz: number | undefined,
          filterQ: number,
          priority: 1 | 2 | 3 | 4,
        ): void;
      };

      for (const tc of matrix) {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });
        ctx.currentTime = 0.0;
        expect(engine.attachGraphIfNeeded(ctx, masterGain, whiteBuf, pinkBuf, 0)).toBe(true);

        const spawner = engine as unknown as InternalMusicSpawner;
        // Fill all 8 voice slots with long priority-1 voices
        for (let i = 0; i < MAX_MUSIC_VOICES; i += 1) {
          spawner.spawnToneVoice('sine', 110 + i * 20, undefined, 0.01, 4.0, 0.01, 2.0, 0.05, 1);
        }
        expect(engine.getTelemetry().activeMusicVoices, `${tc.kind}:${tc.phase} filled 8/8`).toBe(
          MAX_MUSIC_VOICES,
        );
        const healthyOscs = ctx.oscillators.slice();
        const healthyGains = ctx.gains.slice(2);

        // Inject fault on the 9th (preempting priority-4) voice
        let failedSource: MockOscillatorNode | MockBufferSourceNode | null = null;
        if (tc.kind === 'noise') {
          const origCreateBuf = ctx.createBufferSource.bind(ctx);
          ctx.createBufferSource = () => {
            if (tc.phase === 'create') {
              throw new Error('injected createBufferSource failure');
            }
            const src = origCreateBuf() as MockBufferSourceNode;
            failedSource = src;
            if (tc.phase === 'start') {
              src.start = () => {
                throw new Error('injected noise start failure');
              };
            } else {
              src.stop = () => {
                src.stopCalls += 1;
                throw new Error('injected noise stop failure');
              };
            }
            return src;
          };
          spawner.spawnNoiseVoice('white', 0.05, 0.5, 0.01, 0.05, 'bandpass', 1200, undefined, 1.5, 4);
        } else {
          const origCreateOsc = ctx.createOscillator.bind(ctx);
          ctx.createOscillator = () => {
            if (tc.phase === 'create') {
              throw new Error('injected createOscillator failure');
            }
            const osc = origCreateOsc() as MockOscillatorNode;
            failedSource = osc;
            if (tc.phase === 'start') {
              osc.start = () => {
                throw new Error('injected osc start failure');
              };
            } else {
              osc.stop = () => {
                osc.stopCalls += 1;
                throw new Error('injected osc stop failure');
              };
            }
            return osc;
          };
          if (tc.kind === 'tone') {
            spawner.spawnToneVoice('triangle', 220, undefined, 0.05, 0.5, 0.01, 0.2, 0.05, 4);
          } else {
            spawner.spawnFilteredToneVoice(
              'sawtooth',
              220,
              undefined,
              0.05,
              0.5,
              0.01,
              0.2,
              0.05,
              'lowpass',
              1200,
              600,
              1.5,
              4,
            );
          }
        }

        // Existing 8 healthy voices MUST ALL survive untouched (zero premature preemption!)
        expect(engine.getTelemetry().activeMusicVoices, `${tc.kind}:${tc.phase} survivors`).toBe(
          MAX_MUSIC_VOICES,
        );
        for (const osc of healthyOscs) {
          expect(osc.disconnectCount, `${tc.kind}:${tc.phase} healthy osc intact`).toBe(0);
          expect(osc.stopCalls, `${tc.kind}:${tc.phase} healthy osc not re-stopped`).toBe(1);
        }
        for (const g of healthyGains) {
          expect(
            g.gain.ops.some((op) => op.op === 'cancelScheduledValues'),
            `${tc.kind}:${tc.phase} healthy gain not faded`,
          ).toBe(false);
        }

        // Unstarted failed source MUST have stopCalls === 0; started source whose stop() threw MUST have safeStop called
        if (tc.phase === 'start') {
          expect(failedSource, `${tc.kind}:start created source`).not.toBeNull();
          expect(failedSource!.stopCalls, `${tc.kind}:start unstarted stopCalls === 0`).toBe(0);
          expect(failedSource!.disconnectCount, `${tc.kind}:start disconnected`).toBeGreaterThanOrEqual(1);
        } else if (tc.phase === 'stop') {
          expect(failedSource, `${tc.kind}:stop created source`).not.toBeNull();
          expect(failedSource!.stopCalls, `${tc.kind}:stop started rollback stop`).toBeGreaterThanOrEqual(2);
          expect(failedSource!.disconnectCount, `${tc.kind}:stop disconnected`).toBeGreaterThanOrEqual(1);
        }
      }
    });

    it('[Audit #4B | P1] pushFadingVoice evicts earliest expiresAtSec (not swap-popped index 0) and calls stop() on victim', () => {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });
      expect(engine.attachGraphIfNeeded(ctx, masterGain, whiteBuf, pinkBuf, 0)).toBe(true);

      interface MockFadingVoice {
        readonly source: MockOscillatorNode;
        readonly filter: null;
        readonly gain: MockGainNode;
        readonly priority: 1;
        readonly startedAtSec: number;
        readonly peakGain: number;
        readonly attackEndSec: number;
        readonly sustainEndSec: number;
        readonly expEndSec: number;
        readonly endTimeSec: number;
        expiresAtSec: number;
        released: boolean;
      }

      const internal = engine as unknown as {
        fadingVoices: MockFadingVoice[];
        pushFadingVoice(voice: MockFadingVoice): void;
        finalizeFadingVoice(voice: MockFadingVoice): void;
      };

      const makeFadingVoice = (idx: number): MockFadingVoice => {
        const osc = new MockOscillatorNode(`fadeOsc#${idx}`, ctx.paramOps);
        osc.start(0);
        const gain = new MockGainNode(`fadeGain#${idx}`, ctx.paramOps);
        const v: MockFadingVoice = {
          source: osc,
          filter: null,
          gain,
          priority: 1,
          startedAtSec: 0,
          peakGain: 0.05,
          attackEndSec: 0.01,
          sustainEndSec: 0.02,
          expEndSec: 0.05,
          endTimeSec: 0.055,
          expiresAtSec: 1.0 + idx * 0.01,
          released: true,
        };
        osc.onended = () => {
          internal.finalizeFadingVoice(v);
        };
        return v;
      };

      // Push 32 fading voices v0..v31 with expiresAtSec = 1.00 .. 1.31
      const voices: MockFadingVoice[] = [];
      for (let i = 0; i < MAX_MUSIC_VOICES * 4; i += 1) {
        const v = makeFadingVoice(i);
        voices.push(v);
        internal.pushFadingVoice(v);
      }
      expect(internal.fadingVoices.length).toBe(32);

      // Fire v0.onended() -> swap-pop places v31 (expiresAtSec=1.31) into index 0!
      voices[0]!.source.triggerEnded();
      expect(internal.fadingVoices.length).toBe(31);
      expect(internal.fadingVoices[0]).toBe(voices[31]);

      // Push v32 (back to 32) and v33 (triggers eviction!)
      const v32 = makeFadingVoice(32);
      const v33 = makeFadingVoice(33);
      internal.pushFadingVoice(v32);
      internal.pushFadingVoice(v33);

      expect(internal.fadingVoices.length).toBe(32);

      // v1 (minimum expiresAtSec = 1.01) MUST be the evicted victim, stopped and disconnected!
      const v1 = voices[1]!;
      const v31 = voices[31]!;
      expect(internal.fadingVoices.includes(v1)).toBe(false);
      expect(v1.source.stopCalls).toBeGreaterThanOrEqual(1);
      expect(v1.source.disconnectCount).toBeGreaterThanOrEqual(1);
      expect(v1.gain.disconnectCount).toBeGreaterThanOrEqual(1);

      // v31 (newest at index 0, expiresAtSec = 1.31) MUST survive untouched!
      expect(internal.fadingVoices.includes(v31)).toBe(true);
      expect(v31.source.stopCalls).toBe(0);
      expect(v31.source.disconnectCount).toBe(0);
      expect(v31.gain.disconnectCount).toBe(0);
    });

    it('[Audit #5 | P2] guards null/undefined/primitive inputs in constructor, attachGraphIfNeeded, and update, coerces musicEnabled, and fast-paths canonical boss IDs without string allocation', () => {
      // Constructor null/primitive guards & boolean coercion
      let nullEngine: ProceduralMusicEngine | undefined;
      expect(() => {
        nullEngine = new ProceduralMusicEngine(null as never);
      }).not.toThrow();
      expect(nullEngine?.isEnabled()).toBe(true);
      expect(nullEngine?.getVolume()).toBeCloseTo(DEFAULT_MUSIC_VOLUME, 6);

      let primEngine: ProceduralMusicEngine | undefined;
      expect(() => {
        primEngine = new ProceduralMusicEngine(42 as never);
      }).not.toThrow();
      expect(primEngine?.isEnabled()).toBe(true);

      const zeroEnabled = new ProceduralMusicEngine({ musicEnabled: 0 as never });
      expect(zeroEnabled.isEnabled()).toBe(false);
      expect(zeroEnabled.getTelemetry().musicEnabled).toBe(false);

      const emptyStrEnabled = new ProceduralMusicEngine({ musicEnabled: '' as never });
      expect(emptyStrEnabled.isEnabled()).toBe(false);

      // Null/undefined/primitive guards on attachGraphIfNeeded & update
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });

      expect(engine.attachGraphIfNeeded(null as never, masterGain, whiteBuf, pinkBuf, 0)).toBe(false);
      expect(engine.attachGraphIfNeeded(ctx, null as never, whiteBuf, pinkBuf, 0)).toBe(false);
      expect(engine.attachGraphIfNeeded(undefined as never, undefined as never, null, null, 0)).toBe(
        false,
      );

      expect(() =>
        engine.update(null as never, masterGain, whiteBuf, pinkBuf, makeState(), 0),
      ).not.toThrow();
      expect(() =>
        engine.update(ctx, null as never, whiteBuf, pinkBuf, makeState(), 0),
      ).not.toThrow();
      expect(() =>
        engine.update(ctx, masterGain, whiteBuf, pinkBuf, null as never, 0),
      ).not.toThrow();
      expect(() =>
        engine.update(ctx, masterGain, whiteBuf, pinkBuf, undefined as never, 0),
      ).not.toThrow();
      expect(engine.isGraphInitialized()).toBe(false);

      // Zero-alloc fast path in sanitizeBossId for all 4 canonical TidebringerId strings
      const trimSpy = vi.spyOn(String.prototype, 'trim');
      const lowerSpy = vi.spyOn(String.prototype, 'toLowerCase');
      try {
        const canonicalBossIds: readonly TidebringerId[] = [
          'tidebringer-ironspine',
          'tidebringer-veilcaster',
          'tidebringer-breachfang',
          'tidebringer-ashencrown',
        ];
        for (let i = 0; i < canonicalBossIds.length; i += 1) {
          const bossId = canonicalBossIds[i]!;
          const t = i * 0.2;
          ctx.currentTime = t;
          engine.update(
            ctx,
            masterGain,
            whiteBuf,
            pinkBuf,
            makeState({ phase: 'combat', tide: 5 * (i + 1), activeBossId: bossId, activeBossForm: 1 }),
            t,
          );
          expect(engine.getTelemetry().mode).toBe('boss');
          expect(engine.getTelemetry().bossId).toBe(bossId);
        }
        expect(trimSpy).not.toHaveBeenCalled();
        expect(lowerSpy).not.toHaveBeenCalled();
      } finally {
        trimSpy.mockRestore();
        lowerSpy.mockRestore();
      }
    });

    it('[P1-2A] update(closedCtx) on fresh unattached engine preserves pre-init triggerDuck for subsequent attachGraphIfNeeded(goodCtx)', () => {
      const closedH = createHarness();
      closedH.ctx.state = 'closed';
      const goodH = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });

      engine.triggerDuck(0.25, 0.05, 0.2, 0.4, 0);
      engine.update(
        closedH.ctx,
        closedH.masterGain,
        closedH.whiteBuf,
        closedH.pinkBuf,
        makeState({ phase: 'combat', tide: 3, combatIntensity: 0.7 }),
        0.02,
      );
      expect(engine.isGraphInitialized()).toBe(false);

      goodH.ctx.currentTime = 0;
      expect(
        engine.attachGraphIfNeeded(goodH.ctx, goodH.masterGain, goodH.whiteBuf, goodH.pinkBuf, 0),
      ).toBe(true);
      const goodDuckOps = goodH.ctx.gains[0]!.gain.ops;
      expect(
        goodDuckOps.some(
          (op) =>
            op.op === 'linearRampToValueAtTime' &&
            Math.abs(op.value - 0.25) < 1e-6 &&
            Math.abs(op.time - 0.05) < 1e-6,
        ),
      ).toBe(true);
      expect(
        goodDuckOps.some(
          (op) =>
            op.op === 'linearRampToValueAtTime' &&
            Math.abs(op.value - 1.0) < 1e-6 &&
            Math.abs(op.time - 0.65) < 1e-6,
        ),
      ).toBe(true);
    });

    it('[P1-2B] update(closedCtx2) while playing on healthy ctx1 leaves ctx1 graph and voices alive and untouched', () => {
      const h1 = createHarness();
      const hClosed2 = createHarness();
      hClosed2.ctx.state = 'closed';
      const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });

      stepSimulation(
        engine,
        h1.ctx,
        h1.masterGain,
        h1.whiteBuf,
        h1.pinkBuf,
        makeState({ phase: 'combat', tide: 6, combatIntensity: 0.85 }),
        0,
        0.35,
        0.02,
      );
      const voicesBefore = engine.getTelemetry().activeMusicVoices;
      expect(engine.isGraphInitialized()).toBe(true);
      expect(voicesBefore).toBeGreaterThan(0);

      const oscDisconnectsBefore = h1.ctx.oscillators.map((o) => o.disconnectCount);
      const gainDisconnectsBefore = h1.ctx.gains.map((g) => g.disconnectCount);
      const filterDisconnectsBefore = h1.ctx.filters.map((f) => f.disconnectCount);

      engine.update(
        hClosed2.ctx,
        hClosed2.masterGain,
        hClosed2.whiteBuf,
        hClosed2.pinkBuf,
        makeState({ phase: 'combat', tide: 6, combatIntensity: 0.85 }),
        0.37,
      );

      expect(engine.isGraphInitialized()).toBe(true);
      expect(engine.getTelemetry().playing).toBe(true);
      expect(engine.getTelemetry().activeMusicVoices).toBe(voicesBefore);
      expect(h1.ctx.oscillators.map((o) => o.disconnectCount)).toEqual(oscDisconnectsBefore);
      expect(h1.ctx.gains.map((g) => g.disconnectCount)).toEqual(gainDisconnectsBefore);
      expect(h1.ctx.filters.map((f) => f.disconnectCount)).toEqual(filterDisconnectsBefore);
    });

    it('[P2-5A] failed context switch to throwing ctx2 never pollutes time/duck trackers before attachGraphIfNeeded(ctx3)', () => {
      const h1 = createHarness();
      const h2 = createHarness();
      const h3 = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });

      h1.ctx.currentTime = 1.0;
      expect(engine.attachGraphIfNeeded(h1.ctx, h1.masterGain, h1.whiteBuf, h1.pinkBuf, 1.0)).toBe(
        true,
      );

      h2.ctx.currentTime = 50.0;
      h2.ctx.createBiquadFilter = () => {
        throw new Error('simulated ctx2 createBiquadFilter failure');
      };
      expect(engine.attachGraphIfNeeded(h2.ctx, h2.masterGain, h2.whiteBuf, h2.pinkBuf, 50.0)).toBe(
        false,
      );
      expect(engine.isGraphInitialized()).toBe(false);

      engine.triggerDuck(0.25, 0.05, 0.2, 0.4, Number.NaN);

      h3.ctx.currentTime = 0;
      expect(engine.attachGraphIfNeeded(h3.ctx, h3.masterGain, h3.whiteBuf, h3.pinkBuf, 0)).toBe(
        true,
      );
      const h3DuckOps = h3.ctx.gains[0]!.gain.ops;
      expect(
        h3DuckOps.some(
          (op) =>
            op.op === 'linearRampToValueAtTime' &&
            Math.abs(op.value - 0.25) < 1e-6 &&
            Math.abs(op.time - 0.05) < 1e-6,
        ),
      ).toBe(true);
      expect(
        h3DuckOps.some(
          (op) =>
            op.op === 'linearRampToValueAtTime' &&
            Math.abs(op.value - 1.0) < 1e-6 &&
            Math.abs(op.time - 0.65) < 1e-6,
        ),
      ).toBe(true);
      expect(h3DuckOps.every((op) => op.time < 10)).toBe(true);
    });

    it('[P2-5B] suspend() -> ctx1 closed -> getTelemetry() teardown resets suspended so setVolume() ramps cleanly on ctx2', () => {
      const h1 = createHarness();
      const h2 = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });

      stepSimulation(
        engine,
        h1.ctx,
        h1.masterGain,
        h1.whiteBuf,
        h1.pinkBuf,
        makeState({ phase: 'combat', tide: 4, combatIntensity: 0.8 }),
        0,
        0.3,
        0.02,
      );
      expect(engine.getTelemetry().playing).toBe(true);

      h1.ctx.currentTime = 1.0;
      engine.suspend(1.0);
      h1.ctx.state = 'closed';
      expect(engine.getTelemetry().initialized).toBe(false);

      h2.ctx.currentTime = 0;
      expect(engine.attachGraphIfNeeded(h2.ctx, h2.masterGain, h2.whiteBuf, h2.pinkBuf, 0)).toBe(
        true,
      );
      const busGain = h2.ctx.gains[1]!.gain;
      const opsBeforeVol = busGain.ops.length;
      expect(engine.setVolume(0.9)).toBeCloseTo(0.9, 6);
      const volOps = busGain.ops.slice(opsBeforeVol);
      expect(volOps.length).toBe(3);
      expect(volOps[0]!.op).toBe('cancelScheduledValues');
      expect(volOps[1]!.op).toBe('setValueAtTime');
      expect(volOps[2]!.op).toBe('linearRampToValueAtTime');
    });

    it('[Cross-Audit P1-2] suspend(1e15) fades & stops live voices at real ctx.currentTime without poisoning clock, and setVolume() recovers after direct update(1e18)', () => {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });

      stepSimulation(
        engine,
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeState({ phase: 'combat', tide: 6, combatIntensity: 0.8 }),
        1.0,
        0.4,
        0.02,
      );
      expect(engine.getTelemetry().activeMusicVoices).toBeGreaterThan(0);

      // Extreme suspend(1e15) at real ctx.currentTime = 1.5 MUST fade & stop live voices near 1.5 (NOT 31_535_940!)
      const liveOscsBeforeSuspend = ctx.oscillators.filter((o) => o.stoppedAt === null || o.stoppedAt > 1.5);
      expect(liveOscsBeforeSuspend.length).toBeGreaterThan(0);
      ctx.currentTime = 1.5;
      const busGain = ctx.gains[1]!.gain;
      const opsBeforeSuspend = busGain.ops.length;
      engine.suspend(1e15);
      expect(engine.getTelemetry().playing).toBe(false);
      expect(engine.getTelemetry().activeMusicVoices).toBe(0);
      const suspendBusOps = busGain.ops.slice(opsBeforeSuspend);
      expect(suspendBusOps.length).toBeGreaterThan(0);
      for (const op of suspendBusOps) {
        expect(op.time).toBeLessThan(10);
      }
      for (const osc of liveOscsBeforeSuspend) {
        expect(osc.stoppedAt).not.toBeNull();
        expect(osc.stoppedAt!).toBeLessThan(10);
      }

      // While suspended, setVolume(0.7) keeps suspended bus silent; resuming + setVolume schedules at ~1.6s, not 1 year ahead
      const opsBeforeVolSuspended = busGain.ops.length;
      engine.setVolume(0.7);
      expect(busGain.ops.length).toBe(opsBeforeVolSuspended);

      ctx.currentTime = 1.6;
      engine.update(
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeState({ phase: 'combat', tide: 6, combatIntensity: 0.8 }),
        1.6,
      );
      const opsBeforeVol = busGain.ops.length;
      engine.setVolume(0.65);
      const volOps = busGain.ops.slice(opsBeforeVol);
      expect(volOps.length).toBeGreaterThan(0);
      for (const op of volOps) {
        expect(op.time).toBeLessThan(10);
      }

      // Direct update(..., { tabHidden: true }, 1e15) MUST fade & stop live voices at real ctx.currentTime (NOT 31_535_940!)
      expect(engine.getTelemetry().activeMusicVoices).toBeGreaterThan(0);
      const liveOscsBeforeTabHide = ctx.oscillators.filter(
        (o) => o.stoppedAt === null || o.stoppedAt > 1.7,
      );
      expect(liveOscsBeforeTabHide.length).toBeGreaterThan(0);
      ctx.currentTime = 1.7;
      const opsBeforeTabHide = busGain.ops.length;
      engine.update(
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeState({ phase: 'combat', tide: 6, combatIntensity: 0.8, tabHidden: true }),
        1e15,
      );
      expect(engine.getTelemetry().playing).toBe(false);
      expect(engine.getTelemetry().activeMusicVoices).toBe(0);
      const tabHideBusOps = busGain.ops.slice(opsBeforeTabHide);
      expect(tabHideBusOps.length).toBeGreaterThan(0);
      for (const op of tabHideBusOps) {
        expect(op.time).toBeLessThan(10);
      }
      for (const osc of liveOscsBeforeTabHide) {
        expect(osc.stoppedAt).not.toBeNull();
        expect(osc.stoppedAt!).toBeLessThan(10);
      }

      // Direct update(..., 1e18) followed immediately by setVolume(0.4) at real ctx.currentTime = 2.0 reconciles to ~2.0s
      ctx.currentTime = 2.0;
      engine.update(
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeState({ phase: 'combat', tide: 6, combatIntensity: 0.8 }),
        1e18,
      );
      const opsBeforeRecoverVol = busGain.ops.length;
      engine.setVolume(0.4);
      const recoverOps = busGain.ops.slice(opsBeforeRecoverVol);
      expect(recoverOps.length).toBeGreaterThan(0);
      for (const op of recoverOps) {
        expect(op.time).toBeLessThan(10);
      }
      assertAllVoiceEnvelopesValid(ctx);
    });

    it('[Audit P1-4] maps stress Boss 重甲执潮者 / 执潮者 · 重甲 to tidebringer-ironspine boss mode while keeping unknown IDs null', () => {
      for (const alias of ['重甲执潮者', '执潮者 · 重甲']) {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.45 });
        ctx.currentTime = 1.0;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ phase: 'combat', tide: 1, activeBossId: alias, activeBossForm: 1 }),
          1.0,
        );
        const tel = engine.getTelemetry();
        expect(tel.mode, alias).toBe('boss');
        expect(tel.bossId, alias).toBe('tidebringer-ironspine');
        expect(tel.bpm, alias).toBe(118);
        engine.dispose();
      }
    });

    it('[Audit P2-1] catches cumulative sub-threshold backwards clock drift (< 50ms per step) and clears stale future voices instead of ratcheting lastUpdateNowSec down', () => {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });

      // Spawn active voices at t = 10.0s (expiring around ~10.4s..10.8s)
      stepSimulation(
        engine,
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeState({ phase: 'combat', tide: 6, combatIntensity: 0.8 }),
        10.0,
        0.1,
        0.02,
      );
      expect(engine.getTelemetry().activeMusicVoices).toBeGreaterThan(0);
      const staleOscs = [...ctx.oscillators];
      expect(staleOscs.length).toBeGreaterThan(0);

      // Drift backwards by 0.03s per step (< 0.05s single-step threshold) across 10 steps (10.10 -> 9.80s)
      for (let step = 1; step <= 10; step += 1) {
        const t = 10.1 - step * 0.03;
        ctx.currentTime = t;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ phase: 'combat', tide: 6, combatIntensity: 0.8 }),
          t,
        );
      }

      // Cumulative drift (> 0.05s below high-water 10.10s) MUST have triggered handleBackwardsClockJump and disconnected all stale 10.x oscillators!
      for (const osc of staleOscs) {
        expect(osc.disconnectCount).toBeGreaterThanOrEqual(1);
      }
      assertAllVoiceEnvelopesValid(ctx);
      engine.dispose();
    });

    it('[R3 Audit P1-2] syncs highWaterNowSec in attachGraphInternal() so pre-init triggerDuck survives attach(0) and ctx1->ctx2 switch catches cumulative drift', () => {
      // Repro A: pre-init triggerDuck(..., 5.0) -> attachGraphIfNeeded(..., 0) -> update(..., 0.02)
      {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });
        engine.triggerDuck(0.25, 0.05, 0.2, 0.4, 5.0);
        ctx.currentTime = 0;
        expect(engine.attachGraphIfNeeded(ctx, masterGain, whiteBuf, pinkBuf, 0)).toBe(true);
        ctx.currentTime = 0.02;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ phase: 'combat', tide: 4, combatIntensity: 0.6 }),
          0.02,
        );
        // Must NOT trigger spurious backwards jump from stale highWaterNowSec=5.0 -> pre-init duck scheduled at t=5.0..5.65 must survive intact!
        ctx.currentTime = 5.05;
        expect(engine.getTelemetry().duckGain).toBeCloseTo(0.25, 2);
        engine.dispose();
      }

      // Repro B: ctx1 -> ctx2 switch at t = 10.0 followed by 30ms backwards drift (9.97 -> 9.94)
      {
        const h1 = createHarness();
        const h2 = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });
        h1.ctx.currentTime = 1.0;
        engine.update(
          h1.ctx,
          h1.masterGain,
          h1.whiteBuf,
          h1.pinkBuf,
          makeState({ phase: 'combat', tide: 4 }),
          1.0,
        );

        // Switch directly to ctx2 at t = 10.0
        h2.ctx.currentTime = 10.0;
        engine.update(
          h2.ctx,
          h2.masterGain,
          h2.whiteBuf,
          h2.pinkBuf,
          makeState({ phase: 'combat', tide: 6, combatIntensity: 0.8 }),
          10.0,
        );
        expect(engine.getTelemetry().activeMusicVoices).toBeGreaterThan(0);
        const staleOscs = [...h2.ctx.oscillators];
        expect(staleOscs.length).toBeGreaterThan(0);

        // Drift backwards in two 30ms steps (9.97 -> 9.94 = -60ms below 10.0 > 50ms threshold)
        h2.ctx.currentTime = 9.97;
        engine.update(
          h2.ctx,
          h2.masterGain,
          h2.whiteBuf,
          h2.pinkBuf,
          makeState({ phase: 'combat', tide: 6, combatIntensity: 0.8 }),
          9.97,
        );
        h2.ctx.currentTime = 9.94;
        engine.update(
          h2.ctx,
          h2.masterGain,
          h2.whiteBuf,
          h2.pinkBuf,
          makeState({ phase: 'combat', tide: 6, combatIntensity: 0.8 }),
          9.94,
        );

        for (const osc of staleOscs) {
          expect(osc.disconnectCount).toBeGreaterThanOrEqual(1);
        }
        assertAllVoiceEnvelopesValid(h2.ctx);
        engine.dispose();
      }
    });

    it('[R3 Audit P1-3] honors highWaterNowSec in resolveNowSec() so getTelemetry()/setVolume() never ratchet lastUpdateNowSec backwards without clearing stale voices', () => {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });

      // Spawn voices ending cleanly at lastUpdateNowSec = 10.00
      ctx.currentTime = 10.0;
      engine.update(
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeState({ phase: 'combat', tide: 6, combatIntensity: 0.8 }),
        10.0,
      );
      expect(engine.getTelemetry().activeMusicVoices).toBeGreaterThan(0);
      const staleOscs = [...ctx.oscillators];
      expect(staleOscs.length).toBeGreaterThan(0);

      // Advance ctx.currentTime to 10.03 via getTelemetry(), then jump back to 9.96 (-70ms vs 10.03, only -40ms vs lastUpdateNowSec=10.00) and call setVolume(0.6)
      ctx.currentTime = 10.03;
      engine.getTelemetry();

      ctx.currentTime = 9.96;
      engine.setVolume(0.6);

      // Repeat ratcheting: 9.99 -> getTelemetry() -> 9.92 (-80ms below original 10.00!) -> setVolume(0.5)
      ctx.currentTime = 9.99;
      engine.getTelemetry();
      ctx.currentTime = 9.92;
      engine.setVolume(0.5);

      // Regression exceeds 50ms from highWater (10.03 -> 9.96 / 9.92): MUST have triggered handleBackwardsClockJump & cleared stale 10.x oscillators!
      for (const osc of staleOscs) {
        expect(osc.disconnectCount).toBeGreaterThanOrEqual(1);
      }

      // Cumulative 30ms ctx.currentTime drift via setVolume() (10.00 -> 9.97 -> 9.94 = -60ms > 50ms) MUST also clear stale 10.x voices!
      {
        const hDrift = createHarness();
        const engDrift = new ProceduralMusicEngine({ musicVolume: 0.5 });
        hDrift.ctx.currentTime = 10.0;
        engDrift.update(
          hDrift.ctx,
          hDrift.masterGain,
          hDrift.whiteBuf,
          hDrift.pinkBuf,
          makeState({ phase: 'combat', tide: 6, combatIntensity: 0.8 }),
          10.0,
        );
        const driftOscs = [...hDrift.ctx.oscillators];
        expect(driftOscs.length).toBeGreaterThan(0);

        hDrift.ctx.currentTime = 9.97;
        engDrift.setVolume(0.6);
        hDrift.ctx.currentTime = 9.94;
        engDrift.setVolume(0.5);

        for (const osc of driftOscs) {
          expect(osc.disconnectCount).toBeGreaterThanOrEqual(1);
        }
        assertAllVoiceEnvelopesValid(hDrift.ctx);
        engDrift.dispose();
      }

      // Repro A: valid lookahead triggerDuck(1.2) at unchanged ctx.currentTime=1.0 -> read-only getTelemetry() MUST preserve active voices and future duck!
      {
        const hA = createHarness();
        const engA = new ProceduralMusicEngine({ musicVolume: 0.5 });
        hA.ctx.currentTime = 1.0;
        engA.update(
          hA.ctx,
          hA.masterGain,
          hA.whiteBuf,
          hA.pinkBuf,
          makeState({ phase: 'combat', tide: 6, combatIntensity: 0.8 }),
          1.0,
        );
        expect(engA.getTelemetry().activeMusicVoices).toBeGreaterThan(0);
        engA.triggerDuck(0.3, 0.02, 0.2, 0.4, 1.2);
        // ctx.currentTime is STILL 1.0 -> getTelemetry() MUST NOT kill voices or wipe the t=1.2 duck!
        const telA = engA.getTelemetry();
        expect(telA.activeMusicVoices).toBeGreaterThan(0);
        hA.ctx.currentTime = 1.25;
        expect(engA.getTelemetry().duckGain).toBeCloseTo(0.3, 2);
        assertAllVoiceEnvelopesValid(hA.ctx);
        engA.dispose();
      }

      // Repro B: caller-driven virtual time (ctx.currentTime = 0, update(..., 1.0)) -> getTelemetry()/setVolume() MUST preserve active voices!
      {
        const hB = createHarness();
        const engB = new ProceduralMusicEngine({ musicVolume: 0.5 });
        hB.ctx.currentTime = 0;
        engB.update(
          hB.ctx,
          hB.masterGain,
          hB.whiteBuf,
          hB.pinkBuf,
          makeState({ phase: 'combat', tide: 5, combatIntensity: 0.7 }),
          1.0,
        );
        expect(engB.getTelemetry().activeMusicVoices).toBeGreaterThan(0);
        engB.setVolume(0.6);
        expect(engB.getTelemetry().activeMusicVoices).toBeGreaterThan(0);
        assertAllVoiceEnvelopesValid(hB.ctx);
        engB.dispose();
      }

      assertAllVoiceEnvelopesValid(ctx);
      engine.dispose();
    });

    it('[R3 Audit P2-1] prevents setVolume(0) and setEnabled(false) from emitting spurious ops while suspended or Zeno-restarting active fade-to-0 ramps', () => {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });

      ctx.currentTime = 1.0;
      engine.update(
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeState({ phase: 'combat', tide: 5, combatIntensity: 0.7 }),
        1.0,
      );
      const busGain = ctx.gains[1]!.gain;

      // 1. Repeated setVolume(0) across consecutive frames MUST NOT cancel & Zeno-restart the 25ms fade-to-0
      ctx.currentTime = 1.1;
      engine.setVolume(0);
      const opsAfterFirstZero = busGain.ops.length;
      ctx.currentTime = 1.11;
      engine.setVolume(0);
      ctx.currentTime = 1.12;
      engine.setVolume(0);
      expect(busGain.ops.length).toBe(opsAfterFirstZero);

      // 2. While suspended (busLastTargetGain === 0), setVolume(0) and setEnabled(false) emit 0 spurious bus ops
      ctx.currentTime = 1.3;
      engine.setVolume(0.5);
      engine.update(
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeState({ phase: 'combat', tide: 5, combatIntensity: 0.7 }),
        1.3,
      );
      ctx.currentTime = 1.4;
      engine.suspend(1.4);
      const opsAfterSuspend = busGain.ops.length;
      ctx.currentTime = 1.41;
      engine.setVolume(0);
      engine.setEnabled(false);
      expect(busGain.ops.length).toBe(opsAfterSuspend);

      assertAllVoiceEnvelopesValid(ctx);
      engine.dispose();
    });

    it('[R4 Cross-System Audit P1-1] reset() smoothly fades live bus gain and active voices instead of hard-snapping 0->0 click on run restart', () => {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });

      stepSimulation(
        engine,
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeState({ phase: 'combat', tide: 5, combatIntensity: 0.8 }),
        0,
        0.5,
      );
      expect(engine.getTelemetry().activeMusicVoices).toBeGreaterThan(0);

      const musicBus = ctx.gains[1]!;
      const activeOscCountBeforeReset = ctx.oscillators.filter((o) => o.disconnectCount === 0).length;
      expect(activeOscCountBeforeReset).toBeGreaterThan(0);

      const opsBeforeReset = musicBus.gain.ops.length;
      ctx.currentTime = 0.52;
      engine.reset(false);

      // Active voice count clears immediately for sequencer reset, while bus gain smoothly ramps liveGain (> 0.1) -> 0 over 20ms
      expect(engine.getTelemetry().activeMusicVoices).toBe(0);
      const resetOps = musicBus.gain.ops.slice(opsBeforeReset);
      const anchorOp = resetOps.find((op) => op.op === 'setValueAtTime');
      const rampOp = resetOps.find((op) => op.op === 'linearRampToValueAtTime');
      expect(anchorOp, 'reset() must anchor bus gain at live gain (> 0.1) instead of snapping 0->0').toBeDefined();
      expect(anchorOp!.value).toBeGreaterThan(0.1);
      expect(rampOp).toBeDefined();
      expect(rampOp!.value).toBe(0);
      expect(rampOp!.time - anchorOp!.time).toBeCloseTo(0.02, 5);

      // Live oscillators running at resetNow must fade out smoothly rather than instant hard-disconnect
      const liveVoicesStillFading = ctx.oscillators.filter(
        (o) =>
          o.startedAt !== null &&
          o.startedAt <= 0.52 &&
          (o.stoppedAt === null || o.stoppedAt > 0.52) &&
          o.disconnectCount === 0,
      );
      expect(liveVoicesStillFading.length).toBeGreaterThan(0);

      // After 20ms, fading voices finish and disconnect cleanly via pruning on next update or dispose
      ctx.currentTime = 0.6;
      engine.update(ctx, masterGain, whiteBuf, pinkBuf, makeState({ phase: 'combat', tide: 1 }), 0.6);
      for (const osc of liveVoicesStillFading) {
        expect(osc.disconnectCount).toBeGreaterThanOrEqual(1);
      }

      assertAllVoiceEnvelopesValid(ctx);
      engine.dispose();
    });

    it('[R4 Cross-System Audit P1-2] defeat decay pad does NOT spuriously re-trigger after tabHidden, suspend(), setEnabled(false), or setVolume(0) on the same defeat screen', () => {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });

      ctx.currentTime = 1.0;
      engine.update(ctx, masterGain, whiteBuf, pinkBuf, makeState({ phase: 'defeat', tide: 8 }), 1.0);
      expect(engine.getTelemetry().mode).toBe('defeat');
      const oscCountAfterFirstDefeat = ctx.oscillators.length;
      expect(oscCountAfterFirstDefeat).toBeGreaterThanOrEqual(4);

      // 1. Tab hide -> return while still on defeat screen
      ctx.currentTime = 2.5;
      engine.update(ctx, masterGain, whiteBuf, pinkBuf, makeState({ phase: 'defeat', tide: 8, tabHidden: true }), 2.5);
      ctx.currentTime = 3.0;
      engine.update(ctx, masterGain, whiteBuf, pinkBuf, makeState({ phase: 'defeat', tide: 8, tabHidden: false }), 3.0);
      expect(ctx.oscillators.length).toBe(oscCountAfterFirstDefeat);

      // 2. Window blur suspend() -> focus return while still on defeat screen
      ctx.currentTime = 3.5;
      engine.suspend(3.5);
      ctx.currentTime = 4.0;
      engine.update(ctx, masterGain, whiteBuf, pinkBuf, makeState({ phase: 'defeat', tide: 8 }), 4.0);
      expect(ctx.oscillators.length).toBe(oscCountAfterFirstDefeat);

      // 3. Mute setEnabled(false) -> unmute setEnabled(true) while still on defeat screen
      ctx.currentTime = 4.5;
      engine.setEnabled(false);
      ctx.currentTime = 5.0;
      engine.setEnabled(true);
      engine.update(ctx, masterGain, whiteBuf, pinkBuf, makeState({ phase: 'defeat', tide: 8 }), 5.0);
      expect(ctx.oscillators.length).toBe(oscCountAfterFirstDefeat);

      // 4. Volume 0 -> >0 while still on defeat screen
      ctx.currentTime = 5.5;
      engine.setVolume(0);
      ctx.currentTime = 6.0;
      engine.setVolume(0.5);
      engine.update(ctx, masterGain, whiteBuf, pinkBuf, makeState({ phase: 'defeat', tide: 8 }), 6.0);
      expect(ctx.oscillators.length).toBe(oscCountAfterFirstDefeat);

      // 5. Legitimate new run (reset() or combat -> defeat) MUST trigger the defeat pad fresh!
      ctx.currentTime = 7.0;
      engine.reset(false);
      ctx.currentTime = 7.1;
      engine.update(ctx, masterGain, whiteBuf, pinkBuf, makeState({ phase: 'defeat', tide: 3 }), 7.1);
      expect(ctx.oscillators.length).toBeGreaterThan(oscCountAfterFirstDefeat);

      assertAllVoiceEnvelopesValid(ctx);
      engine.dispose();
    });

    it('[R4 Cross-System Audit P1-3] fadeOutVoice() immediately silences, stops at startTime, and detaches future-scheduled music voices with zero lingering fadingVoices', () => {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });

      // Defeat decay pad schedules 5 staggered oscillators starting at +0.00, +0.22, +0.46, +0.70, +0.94s
      ctx.currentTime = 10.0;
      engine.update(ctx, masterGain, whiteBuf, pinkBuf, makeState({ phase: 'defeat', tide: 8 }), 10.0);
      const futureOscs = ctx.oscillators.filter((o) => o.startedAt !== null && o.startedAt > 10.05);
      expect(futureOscs.length).toBeGreaterThanOrEqual(3);

      // Suspend at t = 10.05 (before future pad notes have even started)
      ctx.currentTime = 10.05;
      engine.suspend(10.05);

      // Every future-scheduled oscillator MUST be stopped at its startedAt and immediately disconnected (not left dangling for ~1s)
      for (const osc of futureOscs) {
        expect(osc.stoppedAt).toBeCloseTo(osc.startedAt!, 6);
        expect(osc.onended).toBeNull();
        expect(osc.disconnectCount).toBeGreaterThanOrEqual(1);
      }

      // Internal fadingVoices must NOT retain future-scheduled voices
      const internal = engine as unknown as { fadingVoices: Array<{ startedAtSec: number }> };
      expect(internal.fadingVoices.every((v) => v.startedAtSec <= 10.05)).toBe(true);

      assertAllVoiceEnvelopesValid(ctx);
      engine.dispose();
    });

    it('[R4.2 Audit P1-1] reset() flushes fadingVoices and activeVoices immediately on backwards clock regression instead of trapping them for 50s', () => {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });

      ctx.currentTime = 50.0;
      stepSimulation(
        engine,
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeState({ phase: 'combat', tide: 5, combatIntensity: 0.8 }),
        50.0,
        0.2,
      );
      ctx.currentTime = 50.2;
      engine.suspend(50.2);

      const internal = engine as unknown as {
        fadingVoices: Array<{ startedAtSec: number; expiresAtSec: number }>;
      };
      expect(internal.fadingVoices.length).toBeGreaterThan(0);

      // Clock regresses from 50.2 -> 0.25, then reset(false) runs on a running context
      ctx.currentTime = 0.25;
      engine.reset(false);

      expect(internal.fadingVoices.length).toBe(0);
      expect(engine.getTelemetry().activeMusicVoices).toBe(0);
      for (const osc of ctx.oscillators) {
        expect(osc.disconnectCount).toBeGreaterThanOrEqual(1);
      }

      assertAllVoiceEnvelopesValid(ctx);
      engine.dispose();
    });

    it('[R4.2 Audit P1-2] reset() keeps duck tracker synchronized with its 20ms musicDuckGain recovery ramp (no +6.5..14dB snap click or telemetry desync)', () => {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });

      ctx.currentTime = 1.0;
      engine.update(
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeState({ phase: 'combat', tide: 5, combatIntensity: 0.8 }),
        1.0,
      );
      engine.triggerDuck(0.3, 0.015, 0.22, 0.5, 1.0);

      // At t = 1.10 (mid-hold, liveDuckGain = 0.3), reset(false) schedules 0.3 -> 1.0 over [1.10, 1.12]
      ctx.currentTime = 1.1;
      engine.reset(false);

      // 5ms later (t = 1.105): hardware gain is 0.3 + 0.7 * (0.005 / 0.02) = 0.475
      ctx.currentTime = 1.105;
      expect(engine.getTelemetry().duckGain).toBeCloseTo(0.475, 2);

      // Triggering a new duck at t = 1.105 MUST anchor setValueAtTime at ~0.475 (NOT hard-snap to 1.0!)
      const duckGain = ctx.gains[0]!.gain;
      const opsBefore = duckGain.ops.length;
      engine.triggerDuck(0.62, 0.015, 0.08, 0.26, 1.105);
      const newDuckOps = duckGain.ops.slice(opsBefore);
      const anchorOp = newDuckOps.find((op) => op.op === 'setValueAtTime');
      expect(anchorOp).toBeDefined();
      expect(anchorOp!.value).toBeCloseTo(0.475, 2);

      // After full 20ms recovery window (no second duck), telemetry settles cleanly at 1.0
      ctx.currentTime = 1.6;
      expect(engine.getTelemetry().duckGain).toBeCloseTo(1.0, 3);

      assertAllVoiceEnvelopesValid(ctx);
      engine.dispose();
    });

    it('[R4.2 Audit P2-1] reset(true) during an active suspend() bus fade preserves live bus ramp tracking without emitting duplicate bus ops', () => {
      const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
      const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });

      ctx.currentTime = 10.0;
      engine.update(
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeState({ phase: 'combat', tide: 5, combatIntensity: 0.8 }),
        10.0,
      );
      const musicBus = ctx.gains[1]!.gain;

      // Suspend starts a 25ms ramp from live gain (~0.32..0.5) -> 0 over [10.000, 10.025]
      engine.suspend(10.0);
      const opsAfterSuspend = musicBus.ops.length;

      // 5ms into suspend fade-out, reset(true) runs (e.g. restart while muted/paused)
      ctx.currentTime = 10.005;
      engine.reset(true);
      // Must NOT emit a duplicate bus ramp while suspend fade-to-0 is already in progress
      expect(musicBus.ops.length).toBe(opsAfterSuspend);

      // 5ms later (t = 10.010), user unmutes/resumes while hardware bus gain is still > 0.1
      ctx.currentTime = 10.01;
      const opsBeforeResume = musicBus.ops.length;
      engine.update(
        ctx,
        masterGain,
        whiteBuf,
        pinkBuf,
        makeState({ phase: 'combat', tide: 1, combatIntensity: 0.6 }),
        10.01,
      );
      const resumeOps = musicBus.ops.slice(opsBeforeResume);
      const anchorOp = resumeOps.find((op) => op.op === 'setValueAtTime');
      expect(anchorOp, 'resume after mid-fade reset(true) must anchor at live bus gain (> 0.1), not 0').toBeDefined();
      expect(anchorOp!.value).toBeGreaterThan(0.1);

      assertAllVoiceEnvelopesValid(ctx);
      engine.dispose();
    });

    it('[R5.2 Audit P1-1] suspend(), setEnabled(false), and setVolume(0) on a suspended/interrupted AudioContext immediately stop & disconnect voices with zero lingering fadingVoices', () => {
      const scenarios: ReadonlyArray<{
        readonly label: string;
        readonly state: 'suspended' | 'interrupted';
        readonly trigger: (eng: ProceduralMusicEngine) => void;
      }> = [
        {
          label: 'suspend() on suspended ctx',
          state: 'suspended',
          trigger: (eng) => eng.suspend(10.0),
        },
        {
          label: 'setEnabled(false) on suspended ctx',
          state: 'suspended',
          trigger: (eng) => eng.setEnabled(false),
        },
        {
          label: 'setVolume(0) on interrupted ctx',
          state: 'interrupted',
          trigger: (eng) => eng.setVolume(0),
        },
      ];

      for (let i = 0; i < scenarios.length; i += 1) {
        const sc = scenarios[i]!;
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });

        ctx.currentTime = 10.0;
        stepSimulation(
          engine,
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ phase: 'combat', tide: 5, combatIntensity: 0.85 }),
          9.6,
          0.4,
        );
        expect(engine.getTelemetry().activeMusicVoices, sc.label).toBeGreaterThan(0);

        // OS/browser suspends or interrupts the AudioContext while clock freezes at 10.0
        ctx.state = sc.state;
        sc.trigger(engine);

        const internal = engine as unknown as { fadingVoices: unknown[] };
        expect(engine.getTelemetry().activeMusicVoices, sc.label).toBe(0);
        expect(internal.fadingVoices.length, `${sc.label}: zero lingering fadingVoices`).toBe(0);
        for (const osc of ctx.oscillators) {
          expect(osc.disconnectCount, `${sc.label}: osc disconnected`).toBeGreaterThanOrEqual(1);
        }

        assertAllVoiceEnvelopesValid(ctx);
        engine.dispose();
      }
    });

    it('[R5.2 Audit P1-2] reset() anchors musicFilter frequency & Q at live mid-sweep values (no +2300Hz snap) and cancels stale future filter ramps on backwards clock regression', () => {
      // Case A: Mid-sweep reset(false) during 420Hz -> 3200Hz armory->boss transition
      {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });

        ctx.currentTime = 10.0;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ phase: 'combat', tide: 1, armoryOpen: true }),
          10.0,
        );
        const musicFilter = ctx.filters[0]!;

        // At t = 10.02, transition armory (420Hz, Q=1.1) -> Boss Form 3 (Ashencrown, ~3200Hz, Q~2.2) over 220ms
        ctx.currentTime = 10.02;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({
            phase: 'combat',
            tide: 20,
            armoryOpen: false,
            activeBossId: 'tidebringer-ashencrown',
            activeBossForm: 3,
            activeBossHpRatio: 0.2,
            combatIntensity: 1.0,
          }),
          10.02,
        );

        // At t = 10.04 (20ms into 220ms ramp, live cutoff is ~670Hz, live Q is ~1.2), reset(false) runs
        ctx.currentTime = 10.04;
        const freqOpsBeforeReset = musicFilter.frequency.ops.length;
        const qOpsBeforeReset = musicFilter.Q.ops.length;
        engine.reset(false);

        // [R5.3 Audit P2-3] reset(false) itself must cancel in-flight 3200Hz/Q=2.2 ramps and anchor live values
        const freqResetOps = musicFilter.frequency.ops.slice(freqOpsBeforeReset);
        const qResetOps = musicFilter.Q.ops.slice(qOpsBeforeReset);
        expect(freqResetOps.some((op) => op.op === 'cancelScheduledValues')).toBe(true);
        const resetFreqAnchor = freqResetOps.find((op) => op.op === 'setValueAtTime');
        expect(resetFreqAnchor).toBeDefined();
        expect(resetFreqAnchor!.value).toBeGreaterThan(450);
        expect(resetFreqAnchor!.value).toBeLessThan(1100);
        expect(qResetOps.some((op) => op.op === 'cancelScheduledValues')).toBe(true);
        const resetQAnchor = qResetOps.find((op) => op.op === 'setValueAtTime');
        expect(resetQAnchor).toBeDefined();
        expect(resetQAnchor!.value).toBeGreaterThan(1.0);
        expect(resetQAnchor!.value).toBeLessThan(1.5);

        // Next frame (t = 10.056) starts new run Tide 1 combat -> filter anchor MUST stay < 1100Hz (not snap to 3200Hz!)
        ctx.currentTime = 10.056;
        const opsBeforeNewRun = musicFilter.frequency.ops.length;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ phase: 'combat', tide: 1, combatIntensity: 0.2 }),
          10.056,
        );
        const newRunFreqOps = musicFilter.frequency.ops.slice(opsBeforeNewRun);
        const anchorOp = newRunFreqOps.find((op) => op.op === 'setValueAtTime');
        expect(anchorOp).toBeDefined();
        expect(anchorOp!.value).toBeLessThan(1100);
        // Also verify no op after reset(false) jumped near 3200Hz
        for (const op of newRunFreqOps) {
          if (op.op === 'setValueAtTime' || op.op === 'linearRampToValueAtTime') {
            expect(op.value).toBeLessThan(1200);
          }
        }

        assertAllVoiceEnvelopesValid(ctx);
        engine.dispose();
      }

      // Case B: Backwards clock regression on reset() MUST cancel future scheduled filter frequency & Q ops
      {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });

        ctx.currentTime = 50.0;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ phase: 'combat', tide: 1, armoryOpen: true }),
          50.0,
        );
        ctx.currentTime = 50.02;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ phase: 'combat', tide: 15, combatIntensity: 0.9 }),
          50.02,
        );
        const musicFilter = ctx.filters[0]!;
        const freqOpsBefore = musicFilter.frequency.ops.length;
        const qOpsBefore = musicFilter.Q.ops.length;

        ctx.currentTime = 0.25;
        engine.reset(false);

        const freqResetOps = musicFilter.frequency.ops.slice(freqOpsBefore);
        const qResetOps = musicFilter.Q.ops.slice(qOpsBefore);
        expect(freqResetOps.some((op) => op.op === 'cancelScheduledValues' && op.time <= 0.25)).toBe(
          true,
        );
        const freqReanchor = freqResetOps.find(
          (op) => op.op === 'setValueAtTime' && op.time <= 0.25,
        );
        expect(freqReanchor).toBeDefined();
        expect(Number.isFinite(freqReanchor!.value)).toBe(true);
        expect(qResetOps.some((op) => op.op === 'cancelScheduledValues' && op.time <= 0.25)).toBe(
          true,
        );
        const qReanchor = qResetOps.find((op) => op.op === 'setValueAtTime' && op.time <= 0.25);
        expect(qReanchor).toBeDefined();
        expect(Number.isFinite(qReanchor!.value)).toBe(true);

        assertAllVoiceEnvelopesValid(ctx);
        engine.dispose();
      }
    });

    it('[R5.3 Audit P1-1] snaps musicBus.gain to 0 immediately on suspended/interrupted silence & reset (zero resume spike) and ramps sub-0.002 live gains to 0', () => {
      // Case A: suspend(), setEnabled(false), setVolume(0), and suspend()+reset(true) on suspended/interrupted ctx
      const scenarios: ReadonlyArray<{
        readonly label: string;
        readonly state: AudioContextStateLike;
        readonly trigger: (engine: ProceduralMusicEngine) => void;
        readonly restore?: (engine: ProceduralMusicEngine) => void;
      }> = [
        {
          label: 'suspend() on suspended ctx',
          state: 'suspended',
          trigger: (eng) => eng.suspend(10.0),
        },
        {
          label: 'suspend() + reset(true) on suspended ctx',
          state: 'suspended',
          trigger: (eng) => {
            eng.suspend(10.0);
            eng.reset(true);
          },
        },
        {
          label: 'reset(false) on suspended ctx',
          state: 'suspended',
          trigger: (eng) => eng.reset(false),
        },
        {
          label: 'setEnabled(false) on suspended ctx',
          state: 'suspended',
          trigger: (eng) => eng.setEnabled(false),
          restore: (eng) => eng.setEnabled(true),
        },
        {
          label: 'setVolume(0) on interrupted ctx',
          state: 'interrupted',
          trigger: (eng) => eng.setVolume(0),
          restore: (eng) => eng.setVolume(0.5),
        },
      ];

      for (let i = 0; i < scenarios.length; i += 1) {
        const sc = scenarios[i]!;
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });

        ctx.currentTime = 10.0;
        stepSimulation(
          engine,
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ phase: 'combat', tide: 5, combatIntensity: 0.9 }),
          9.6,
          0.4,
        );
        const musicBus = ctx.gains[1]!;

        // OS/browser suspends or interrupts AudioContext while clock freezes at 10.0
        ctx.state = sc.state;
        sc.trigger(engine);
        expect(musicBus.gain.value, `${sc.label}: immediate zero gain`).toBe(0);

        // Resume 4ms later into quiet armory+showcase (~0.04 target): MUST fade up from 0, NEVER spike to ~0.35!
        ctx.state = 'running';
        ctx.currentTime = 10.004;
        const opsBeforeResume = musicBus.gain.ops.length;
        sc.restore?.(engine);
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ phase: 'combat', tide: 1, armoryOpen: true, showcaseOpen: true }),
          10.004,
        );
        const resumeOps = musicBus.gain.ops.slice(opsBeforeResume);
        const firstAnchor = resumeOps.find((op) => op.op === 'setValueAtTime');
        expect(firstAnchor, `${sc.label}: resume anchor emitted`).toBeDefined();
        expect(firstAnchor!.value, `${sc.label}: no phantom resume volume spike`).toBeLessThanOrEqual(
          0.001,
        );

        assertAllVoiceEnvelopesValid(ctx);
        engine.dispose();
      }

      // Case B: Sub-0.002 live bus target (musicVolume=0.02 in armory+showcase => target ~0.0016) MUST still ramp to 0 on setEnabled(false) & setVolume(0)
      for (const action of ['setEnabled', 'setVolume'] as const) {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.02 });
        ctx.currentTime = 5.0;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ phase: 'combat', tide: 1, armoryOpen: true, showcaseOpen: true }),
          5.0,
        );
        const musicBus = ctx.gains[1]!;
        ctx.currentTime = 5.2;
        const opsBefore = musicBus.gain.ops.length;
        if (action === 'setEnabled') {
          engine.setEnabled(false);
        } else {
          engine.setVolume(0);
        }
        const muteOps = musicBus.gain.ops.slice(opsBefore);
        expect(
          muteOps.some((op) => op.op === 'linearRampToValueAtTime' && op.value === 0),
          `${action}: sub-0.002 target must still ramp bus gain to 0`,
        ).toBe(true);
        engine.dispose();
      }
    });

    it('[R5.4 Audit P1-1] setVolume(v > 0) never schedules phantom bus ramps on suspended/interrupted contexts or silent mode', () => {
      // Case A: suspended/interrupted context while this.suspended === false (OS audio interruption)
      for (const state of ['suspended', 'interrupted'] as const) {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.36 });
        ctx.currentTime = 8.0;
        stepSimulation(
          engine,
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ phase: 'combat', tide: 3, combatIntensity: 0.8 }),
          7.6,
          0.4,
        );
        const musicBus = ctx.gains[1]!;

        ctx.state = state;
        const opsBefore = musicBus.gain.ops.length;
        engine.setVolume(0.78);
        expect(musicBus.gain.ops.length, `${state}: setVolume(0.78) must emit 0 frozen-clock bus ops`).toBe(
          opsBefore,
        );
        expect(engine.getVolume()).toBeCloseTo(0.78, 5);
        engine.dispose();
      }

      // Case B: silent mode (currentModeMixGain === 0 after setVolume(0)) -> raising volume emits 0 spurious 0->0 ramps
      {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.36 });
        ctx.currentTime = 4.0;
        engine.update(
          ctx,
          masterGain,
          whiteBuf,
          pinkBuf,
          makeState({ phase: 'combat', tide: 1, combatIntensity: 0.5 }),
          4.0,
        );
        const musicBus = ctx.gains[1]!;
        ctx.currentTime = 4.2;
        engine.setVolume(0);
        ctx.currentTime = 4.3;
        const opsBefore = musicBus.gain.ops.length;
        engine.setVolume(0.56);
        expect(musicBus.gain.ops.length, 'silent mode setVolume(0.56) must emit 0 spurious 0->0 ops').toBe(
          opsBefore,
        );
        expect(engine.getVolume()).toBeCloseTo(0.56, 5);
        engine.dispose();
      }
    });

    it('[R5.12 Audit P1] stopAllVoicesWithFade() silences future-started fadingVoices and fades un-faded lookahead-preempted voices across defeat, detonation, suspend, and reset', () => {
      type SpawnerInternal = {
        spawnToneVoice(
          shape: OscillatorType,
          startHz: number,
          endHz: number | undefined,
          startTime: number,
          durationSec: number,
          attackSec: number,
          sustainSec: number,
          peakGain: number,
          priority: 1 | 2 | 3 | 4,
        ): void;
        fadingVoices: Array<{
          source: MockOscillatorNode;
          gain: MockGainNode;
          startedAtSec: number;
          endTimeSec: number;
        }>;
      };

      const runTransition = (
        label: string,
        trigger: (
          engine: ProceduralMusicEngine,
          ctx: MockAudioContext,
          m: MockGainNode,
          w: MockAudioBuffer,
          p: MockAudioBuffer,
        ) => void,
      ) => {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });
        ctx.currentTime = 1.0;
        engine.update(ctx, masterGain, whiteBuf, pinkBuf, makeState({ phase: 'combat', tide: 1 }), 1.0);
        engine.reset(false);
        ctx.currentTime = 1.0;
        engine.update(ctx, masterGain, whiteBuf, pinkBuf, makeState({ phase: 'combat', tide: 1 }), 1.0);

        const internal = engine as unknown as SpawnerInternal;
        const beforeShort = ctx.oscillators.length;
        internal.spawnToneVoice('sine', 52, 34, 0.98, 0.11, 0.004, 0.012, 0.042, 1);
        const vShortOsc = ctx.oscillators[beforeShort]!;
        const vShortGain = ctx.gains[ctx.gains.length - 1]!;

        const beforeFuture = ctx.oscillators.length;
        internal.spawnToneVoice('triangle', 330, undefined, 1.03, 0.32, 0.005, 0.1, 0.06, 1);
        const vFutureOsc = ctx.oscillators[beforeFuture]!;
        const vFutureGain = ctx.gains[ctx.gains.length - 1]!;

        // Pad activeVoices to exact MAX_MUSIC_VOICES = 8 without preempting V_short or V_future yet
        let padIdx = 0;
        while (engine.getTelemetry().activeMusicVoices < MAX_MUSIC_VOICES) {
          internal.spawnToneVoice('sine', 110 + padIdx * 10, undefined, 1.0, 0.6, 0.005, 0.2, 0.05, 4);
          padIdx += 1;
        }
        // Now lookahead step at t=1.10s preempts V_short (endTimeSec 1.09 <= 1.10) & V_future (startedAt 1.03 <= 1.10)
        internal.spawnToneVoice('sawtooth', 440, undefined, 1.1, 0.2, 0.005, 0.05, 0.05, 4);
        internal.spawnToneVoice('sawtooth', 480, undefined, 1.1, 0.2, 0.005, 0.05, 0.05, 4);

        expect(internal.fadingVoices.some((v) => v.source === vShortOsc), `${label}: V_short in fadingVoices`).toBe(true);
        expect(internal.fadingVoices.some((v) => v.source === vFutureOsc), `${label}: V_future in fadingVoices`).toBe(true);

        ctx.currentTime = 1.01;
        trigger(engine, ctx, masterGain, whiteBuf, pinkBuf);

        // 1. V_future (startedAt 1.03 > 1.01) MUST be silenced at 1.01, stopped at 1.03, and disconnected/removed!
        expect(
          vFutureGain.gain.ops.some((op) => op.op === 'cancelScheduledValues' && Math.abs(op.time - 1.01) < 1e-6),
          `${label}: V_future silenced at 1.01`,
        ).toBe(true);
        expect(vFutureOsc.disconnectCount, `${label}: V_future immediately disconnected`).toBeGreaterThanOrEqual(1);
        expect(internal.fadingVoices.some((v) => v.source === vFutureOsc), `${label}: V_future removed`).toBe(false);

        // 2. V_short (playing 0.98..1.09, previously un-faded) MUST receive a 5ms fade NOW at 1.01 -> 1.015!
        const cancelIdx = vShortGain.gain.ops.findIndex(
          (op) => op.op === 'cancelScheduledValues' && Math.abs(op.time - 1.01) < 1e-6,
        );
        expect(cancelIdx, `${label}: V_short canceled at 1.01`).toBeGreaterThanOrEqual(0);
        const anchor = vShortGain.gain.ops[cancelIdx + 1];
        const ramp = vShortGain.gain.ops[cancelIdx + 2];
        expect(anchor?.op, `${label}: V_short anchored`).toBe('setValueAtTime');
        expect(anchor?.value ?? 0, `${label}: V_short non-zero live gain`).toBeGreaterThan(0);
        expect(ramp?.op, `${label}: V_short ramped to 0`).toBe('linearRampToValueAtTime');
        expect(ramp?.value, `${label}: V_short ramp target 0`).toBe(0);
        expect(ramp?.time ?? 0, `${label}: V_short 5ms fade end`).toBeCloseTo(1.015, 5);
        expect(vShortOsc.stoppedAt ?? 99, `${label}: V_short stop tightened <= 1.018`).toBeLessThanOrEqual(1.018 + 1e-6);

        assertAllVoiceEnvelopesValid(ctx);
        engine.dispose();
      };

      runTransition('defeat', (e, ctx, m, w, p) => e.update(ctx, m, w, p, makeState({ phase: 'defeat' }), 1.01));
      runTransition('detonation', (e, ctx, m, w, p) =>
        e.update(ctx, m, w, p, makeState({ phase: 'victory', tide: 20, climaxOutroAct: 'detonation' }), 1.01),
      );
      runTransition('suspend', (e) => e.suspend(1.01));
      runTransition('reset', (e) => e.reset(false));
    });

    it('[R5.13 Audit P2-3 & P2-4] reuses single source.onended handler across retireStoppedVoice & fadeOutVoice (zero closure reallocation) and prevents double-finalize on sync stop() onended', () => {
      type VoiceInternal = {
        spawnToneVoice(
          shape: OscillatorType,
          startHz: number,
          endHz: number | undefined,
          startTime: number,
          durationSec: number,
          attackSec: number,
          sustainSec: number,
          peakGain: number,
          priority: 1 | 2 | 3 | 4,
        ): void;
        fadingVoices: Array<{ source: MockOscillatorNode }>;
      };

      // (a) retireStoppedVoice preserves exact source.onended reference (zero closure churn) & drains cleanly
      {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });
        ctx.currentTime = 1.0;
        engine.attachGraphIfNeeded(ctx, masterGain, whiteBuf, pinkBuf, 1.0);
        const internal = engine as unknown as VoiceInternal;

        internal.spawnToneVoice('sine', 220, undefined, 1.0, 0.08, 0.004, 0.01, 0.05, 1);
        const osc = ctx.oscillators[0]!;
        const initialHandler = osc.onended;
        expect(initialHandler).toBeTypeOf('function');

        // Advance to stopTime (1.085) <= now < expiresAtSec (1.105) -> retireStoppedVoice moves to fadingVoices
        ctx.currentTime = 1.09;
        engine.getTelemetry(); // triggers pruneExpiredVoices(1.09)
        expect(internal.fadingVoices.some((v) => v.source === osc)).toBe(true);
        expect(osc.onended).toBe(initialHandler); // ZERO closure reallocation!

        osc.triggerEnded();
        expect(internal.fadingVoices.length).toBe(0);
        expect(osc.disconnectCount).toBe(1);
        engine.dispose();
      }

      // (b) fadeOutVoice (live & post-endTime branches) preserves exact source.onended reference
      {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });
        ctx.currentTime = 1.0;
        engine.attachGraphIfNeeded(ctx, masterGain, whiteBuf, pinkBuf, 1.0);
        const internal = engine as unknown as VoiceInternal;

        internal.spawnToneVoice('sine', 220, undefined, 1.0, 0.4, 0.005, 0.1, 0.05, 1);
        const liveOsc = ctx.oscillators[0]!;
        const liveHandler = liveOsc.onended;
        ctx.currentTime = 1.05;
        engine.suspend(1.05);
        expect(internal.fadingVoices.some((v) => v.source === liveOsc)).toBe(true);
        expect(liveOsc.onended).toBe(liveHandler); // ZERO closure reallocation!
        liveOsc.triggerEnded();
        expect(liveOsc.disconnectCount).toBe(1);
        engine.dispose();
      }

      // (c) [Audit P2-4] Sync onended fired inside stop() during stopAllVoicesWithFade MUST NOT double-disconnect!
      {
        const { ctx, masterGain, whiteBuf, pinkBuf } = createHarness();
        const engine = new ProceduralMusicEngine({ musicVolume: 0.5 });
        ctx.currentTime = 1.0;
        engine.update(ctx, masterGain, whiteBuf, pinkBuf, makeState({ phase: 'combat', tide: 1 }), 1.0);
        engine.reset(false);
        ctx.currentTime = 1.0;
        engine.update(ctx, masterGain, whiteBuf, pinkBuf, makeState({ phase: 'combat', tide: 1 }), 1.0);

        const internal = engine as unknown as VoiceInternal;
        const idx = ctx.oscillators.length;
        internal.spawnToneVoice('triangle', 330, undefined, 1.03, 0.32, 0.005, 0.1, 0.06, 1);
        const futureOsc = ctx.oscillators[idx]!;
        let pad = 0;
        while (engine.getTelemetry().activeMusicVoices < MAX_MUSIC_VOICES) {
          internal.spawnToneVoice('sine', 110 + pad * 10, undefined, 1.0, 0.6, 0.005, 0.2, 0.05, 4);
          pad += 1;
        }
        // Preempt futureOsc at lookahead 1.10s -> moves into fadingVoices with startedAtSec=1.03
        internal.spawnToneVoice('sawtooth', 440, undefined, 1.1, 0.2, 0.005, 0.05, 0.05, 4);
        expect(internal.fadingVoices.some((v) => v.source === futureOsc)).toBe(true);

        // Simulate synchronous onended fired by stop() inside stopAllVoicesWithFade()
        const origStop = futureOsc.stop.bind(futureOsc);
        futureOsc.stop = (when?: number): void => {
          origStop(when);
          futureOsc.triggerEnded();
        };

        ctx.currentTime = 1.01;
        engine.update(ctx, masterGain, whiteBuf, pinkBuf, makeState({ phase: 'defeat' }), 1.01);
        expect(futureOsc.disconnectCount).toBe(1); // MUST be exactly 1 (never double-finalized!)
        expect(internal.fadingVoices.some((v) => v.source === futureOsc)).toBe(false);
        engine.dispose();
      }
    });
  });

  describe('static hygiene invariants on src/audio/musicEngine.ts', () => {
    const source = readFileSync(resolve(process.cwd(), 'src/audio/musicEngine.ts'), 'utf8');

    it('forbids wave/zombie terminology, explicit any, Math.random, setTargetAtTime, createBuffer, and lint suppressions', () => {
      const forbiddenStandaloneOrZombie = /(?:^|[^a-z])waves?(?:[^a-z]|$)|\bzombies?\b|僵尸|丧尸/i;
      const forbiddenCamelWave =
        /\b[wW]aves?(?!Shaper)[A-Z0-9_]|[a-z](?<!Periodic)Waves?(?!Shaper)(?![a-z])/;

      expect(forbiddenStandaloneOrZombie.test(source)).toBe(false);
      expect(forbiddenCamelWave.test(source)).toBe(false);
      expect(/\bany\b/.test(source)).toBe(false);
      expect(/\bMath\s*\.\s*random\b/.test(source)).toBe(false);
      expect(/\bsetTargetAtTime\b/.test(source)).toBe(false);
      expect(/\.createBuffer\s*\(/.test(source)).toBe(false);
      expect(/@ts-ignore/.test(source)).toBe(false);
      expect(/eslint-disable/.test(source)).toBe(false);
      expect(/\bconsole\s*\.\s*log\b/.test(source)).toBe(false);
    });
  });
});
