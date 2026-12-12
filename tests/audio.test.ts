import { describe, expect, it } from 'vitest';
import {
  BOSS_ABILITY_COOLDOWN_MS,
  DEFAULT_AUDIO_SETTINGS,
  MAX_VOICES,
  OVERHEAT_MISFIRE_COOLDOWN_MS,
  ProceduralSoundEngine,
  normalizeAudioSettings,
  resolveAudioWeaponKind,
} from '../src/audio/index.ts';
import {
  ASHER_ENRAGE_THROTTLE_MS,
  BOSS_HEAT_FLARE_DEFLECT_THROTTLE_MS,
  HEAT_HEX_BOLT_THROTTLE_MS,
  HEAT_VENT_COOLDOWN_MS,
  REDLINE_WARN_COOLDOWN_MS,
  VOLATILE_DETONATE_THROTTLE_MS,
} from '../src/audio/soundEngine.ts';
import type {
  AudioBufferLike,
  AudioBufferSourceNodeLike,
  AudioContextLike,
  AudioContextStateLike,
  AudioNodeLike,
  AudioParamLike,
  AudioWeaponKind,
  BiquadFilterNodeLike,
  DynamicsCompressorNodeLike,
  GainNodeLike,
  OscillatorNodeLike,
  ThrottleChangeEventLike,
} from '../src/audio/index.ts';
import type { BossAbilityKind, BossAbilityPhase, SimEvent } from '../src/sim/types.ts';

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
    this.record('setValueAtTime', value, startTime);
  }

  linearRampToValueAtTime(value: number, endTime: number): void {
    this.record('linearRampToValueAtTime', value, endTime);
  }

  exponentialRampToValueAtTime(value: number, endTime: number): void {
    if (!Number.isFinite(value) || value <= 0) {
      throw new RangeError(`exponentialRampToValueAtTime target must be > 0, got ${value}`);
    }
    if (!Number.isFinite(this.lastScheduledValue) || this.lastScheduledValue <= 0) {
      throw new RangeError(
        `exponentialRampToValueAtTime start must be > 0, got ${this.lastScheduledValue}`,
      );
    }
    if (!Number.isFinite(endTime) || endTime < 0) {
      throw new RangeError(`exponentialRampToValueAtTime time must be >= 0, got ${endTime}`);
    }
    this.record('exponentialRampToValueAtTime', value, endTime);
  }

  cancelScheduledValues(cancelTime: number): void {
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
  readonly gain: MockAudioParam;

  constructor(label: string, sink: ParamOpRecord[]) {
    super();
    this.gain = new MockAudioParam(`${label}.gain`, 1, sink);
  }
}

class MockBiquadFilterNode extends MockAudioNode implements BiquadFilterNodeLike {
  type: BiquadFilterType = 'lowpass';
  readonly frequency: MockAudioParam;
  readonly Q: MockAudioParam;

  constructor(label: string, sink: ParamOpRecord[]) {
    super();
    this.frequency = new MockAudioParam(`${label}.frequency`, 350, sink);
    this.Q = new MockAudioParam(`${label}.Q`, 1, sink);
  }
}

class MockDynamicsCompressorNode
  extends MockAudioNode
  implements DynamicsCompressorNodeLike
{
  readonly threshold: MockAudioParam;
  readonly knee: MockAudioParam;
  readonly ratio: MockAudioParam;
  readonly attack: MockAudioParam;
  readonly release: MockAudioParam;

  constructor(sink: ParamOpRecord[]) {
    super();
    this.threshold = new MockAudioParam('compressor.threshold', -24, sink);
    this.knee = new MockAudioParam('compressor.knee', 30, sink);
    this.ratio = new MockAudioParam('compressor.ratio', 12, sink);
    this.attack = new MockAudioParam('compressor.attack', 0.003, sink);
    this.release = new MockAudioParam('compressor.release', 0.25, sink);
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
    const channelCount = Math.max(1, numberOfChannels);
    for (let i = 0; i < channelCount; i += 1) {
      this.channels.push(new Float32Array(length));
    }
  }

  getChannelData(channel: number): Float32Array {
    const data = this.channels[channel];
    if (!data) {
      throw new RangeError(`Invalid channel index: ${channel}`);
    }
    return data;
  }
}

interface MockTriggerableSource {
  readonly startedAt: number | null;
  readonly stoppedAt: number | null;
  readonly stopCalls: number;
  readonly disconnectCount: number;
  triggerEnded(): void;
}

class MockOscillatorNode
  extends MockAudioNode
  implements OscillatorNodeLike, MockTriggerableSource
{
  type: OscillatorType = 'sine';
  readonly frequency: MockAudioParam;
  onended: (() => unknown) | null = null;
  startedAt: number | null = null;
  stoppedAt: number | null = null;
  stopCalls = 0;
  private endedFired = false;

  constructor(label: string, sink: ParamOpRecord[]) {
    super();
    this.frequency = new MockAudioParam(`${label}.frequency`, 440, sink);
  }

  start(when = 0): void {
    this.startedAt = when;
  }

  stop(when = 0): void {
    this.stopCalls += 1;
    this.stoppedAt = when;
  }

  triggerEnded(): void {
    if (this.endedFired) {
      return;
    }
    this.endedFired = true;
    const handler = this.onended;
    if (handler !== null) {
      handler();
    }
  }
}

class MockAudioBufferSourceNode
  extends MockAudioNode
  implements AudioBufferSourceNodeLike, MockTriggerableSource
{
  buffer: AudioBufferLike | null = null;
  loop = false;
  onended: (() => unknown) | null = null;
  startedAt: number | null = null;
  startedOffset: number | undefined = undefined;
  startedDuration: number | undefined = undefined;
  stoppedAt: number | null = null;
  stopCalls = 0;
  throwOnStart = false;
  private endedFired = false;

  start(when = 0, offset?: number, duration?: number): void {
    if (this.throwOnStart) {
      throw new Error('Injected buffer source start failure');
    }
    this.startedAt = when;
    this.startedOffset = offset;
    this.startedDuration = duration;
  }

  stop(when = 0): void {
    this.stopCalls += 1;
    this.stoppedAt = when;
  }

  triggerEnded(): void {
    if (this.endedFired) {
      return;
    }
    this.endedFired = true;
    const handler = this.onended;
    if (handler !== null) {
      handler();
    }
  }
}

interface MockContextOptions {
  readonly initialState?: AudioContextStateLike;
  readonly sampleRate?: number;
  readonly rejectResume?: boolean;
  readonly pendingResume?: boolean;
  readonly failNextBuffer?: boolean;
}

class MockAudioContext implements AudioContextLike {
  state: AudioContextStateLike;
  currentTime = 0;
  readonly sampleRate: number;
  readonly destination = new MockAudioNode();

  readonly oscillators: MockOscillatorNode[] = [];
  readonly gains: MockGainNode[] = [];
  readonly filters: MockBiquadFilterNode[] = [];
  readonly buffers: MockAudioBuffer[] = [];
  readonly bufferSources: MockAudioBufferSourceNode[] = [];
  readonly compressors: MockDynamicsCompressorNode[] = [];
  readonly allSources: MockTriggerableSource[] = [];
  readonly allParamOps: ParamOpRecord[] = [];

  resumeCalls = 0;
  closeCalls = 0;
  rejectResume: boolean;
  pendingResume: boolean;
  failNextOscillator = false;
  failNextBuffer: boolean;
  failNextBufferSourceStart = false;

  constructor(options: MockContextOptions = {}) {
    this.state = options.initialState ?? 'running';
    this.sampleRate = options.sampleRate ?? 44100;
    this.rejectResume = options.rejectResume ?? false;
    this.pendingResume = options.pendingResume ?? false;
    this.failNextBuffer = options.failNextBuffer ?? false;
  }

  advanceTime(deltaSec: number): void {
    this.currentTime += deltaSec;
  }

  totalVoiceNodeCount(): number {
    return (
      this.oscillators.length +
      this.bufferSources.length +
      this.filters.length +
      this.gains.length
    );
  }

  triggerAllEnded(): void {
    for (const src of this.allSources) {
      src.triggerEnded();
    }
  }

  resume(): Promise<void> {
    this.resumeCalls += 1;
    if (this.pendingResume) {
      return new Promise<void>(() => {
        // Intentionally never settles to mirror browser autoplay pending resume()
      });
    }
    if (this.rejectResume) {
      return Promise.reject(new Error('Autoplay policy blocked'));
    }
    if (this.state === 'suspended' || this.state === 'interrupted') {
      this.state = 'running';
    }
    return Promise.resolve();
  }

  close(): Promise<void> {
    this.closeCalls += 1;
    this.state = 'closed';
    return Promise.resolve();
  }

  createOscillator(): MockOscillatorNode {
    if (this.failNextOscillator) {
      this.failNextOscillator = false;
      throw new Error('Injected oscillator failure');
    }
    const node = new MockOscillatorNode(`osc[${this.oscillators.length}]`, this.allParamOps);
    this.oscillators.push(node);
    this.allSources.push(node);
    return node;
  }

  createGain(): MockGainNode {
    const node = new MockGainNode(`gain[${this.gains.length}]`, this.allParamOps);
    this.gains.push(node);
    return node;
  }

  createBiquadFilter(): MockBiquadFilterNode {
    const node = new MockBiquadFilterNode(`filter[${this.filters.length}]`, this.allParamOps);
    this.filters.push(node);
    return node;
  }

  createBuffer(
    numberOfChannels: number,
    length: number,
    sampleRate: number,
  ): MockAudioBuffer {
    if (this.failNextBuffer) {
      this.failNextBuffer = false;
      throw new Error('Injected buffer creation failure');
    }
    const buffer = new MockAudioBuffer(numberOfChannels, length, sampleRate);
    this.buffers.push(buffer);
    return buffer;
  }

  createBufferSource(): MockAudioBufferSourceNode {
    const node = new MockAudioBufferSourceNode();
    if (this.failNextBufferSourceStart) {
      this.failNextBufferSourceStart = false;
      node.throwOnStart = true;
    }
    this.bufferSources.push(node);
    this.allSources.push(node);
    return node;
  }

  createDynamicsCompressor(): MockDynamicsCompressorNode {
    const node = new MockDynamicsCompressorNode(this.allParamOps);
    this.compressors.push(node);
    return node;
  }
}

function buildFullSimEventBatch(): readonly SimEvent[] {
  return [
    {
      type: 'fire',
      tick: 1,
      weaponId: 'ridgebreaker',
      muzzleX: 640,
      muzzleY: 600,
      angle: -Math.PI / 2,
      heatRatio: 0.2,
    },
    {
      type: 'fire',
      tick: 2,
      weaponId: 'ashrain',
      muzzleX: 640,
      muzzleY: 600,
      angle: -Math.PI / 2,
      heatRatio: 0.9,
    },
    {
      type: 'fire',
      tick: 3,
      weaponId: 'mawbore',
      muzzleX: 640,
      muzzleY: 600,
      angle: -Math.PI / 2,
      heatRatio: 0.3,
    },
    {
      type: 'fire',
      tick: 4,
      weaponId: 'ashlance',
      muzzleX: 640,
      muzzleY: 600,
      angle: -Math.PI / 2,
      heatRatio: 0.3,
    },
    {
      type: 'fire',
      tick: 5,
      weaponId: 'tidereel',
      muzzleX: 640,
      muzzleY: 600,
      angle: -Math.PI / 2,
      heatRatio: 0.3,
    },
    {
      type: 'fire',
      tick: 6,
      weaponId: 'cinderlob',
      muzzleX: 640,
      muzzleY: 600,
      angle: -Math.PI / 2,
      heatRatio: 0.3,
    },
    {
      type: 'hit',
      tick: 7,
      targetId: 101,
      x: 640,
      y: 300,
      damage: 28,
      isCrit: false,
      shieldDamage: 0,
      hpDamage: 28,
      armorMitigated: 0,
      hardness: 0.2,
      piercedCount: 0,
      angle: -Math.PI / 2,
      flashMs: 86,
    },
    {
      type: 'hit',
      tick: 8,
      targetId: 102,
      x: 640,
      y: 280,
      damage: 14,
      isCrit: false,
      shieldDamage: 14,
      hpDamage: 0,
      armorMitigated: 12,
      hardness: 1.0,
      piercedCount: 0,
      angle: -Math.PI / 2,
      flashMs: 32,
    },
    {
      type: 'hit',
      tick: 9,
      targetId: 103,
      x: 640,
      y: 260,
      damage: 74,
      isCrit: true,
      shieldDamage: 0,
      hpDamage: 74,
      armorMitigated: 0,
      hardness: 0.4,
      piercedCount: 1,
      angle: -Math.PI / 2,
      flashMs: 73,
    },
    {
      type: 'kill',
      tick: 10,
      targetId: 101,
      kind: 'crawler',
      x: 640,
      y: 300,
      radius: 20,
      angle: -Math.PI / 2,
      overkillDamage: 8,
      isCrit: false,
      isBoss: false,
      isSplit: false,
      reward: 10,
    },
    {
      type: 'kill',
      tick: 11,
      targetId: 200,
      kind: 'warden',
      x: 640,
      y: 220,
      radius: 48,
      angle: -Math.PI / 2,
      overkillDamage: 20,
      isCrit: true,
      isBoss: true,
      isSplit: false,
      reward: 80,
    },
    {
      type: 'overheat',
      tick: 12,
      entered: true,
    },
    {
      type: 'overheat',
      tick: 13,
      entered: false,
    },
    {
      type: 'overheat_blast',
      tick: 14,
      x: 640,
      y: 590,
      radius: 160,
      hitCount: 4,
    },
    {
      type: 'turret_hit',
      tick: 15,
      targetId: 104,
      damage: 18,
      remainingHp: 82,
      sourceX: 640,
      sourceY: 560,
    },
    {
      type: 'boss_spawn',
      tick: 16,
      bossId: 200,
      name: '铁脊执潮者',
      formIndex: 1,
      x: 640,
      y: 120,
    },
    {
      type: 'boss_phase_change',
      tick: 16,
      targetId: 200,
      kind: 'tidebringer-ironspine',
      name: '铁脊执潮者',
      fromForm: 1,
      toForm: 2,
      phaseName: '裂脊召潮',
      shieldGranted: 0,
    },
    {
      type: 'boss_ability',
      tick: 16,
      targetId: 200,
      kind: 'tidebringer-ironspine',
      abilityKind: 'heat_flare',
      phase: 'trigger',
      x: 640,
      y: 260,
      value: 18,
    },
    {
      type: 'boss_ability',
      tick: 16,
      targetId: 200,
      kind: 'tidebringer-ironspine',
      abilityKind: 'lunge_surge',
      phase: 'trigger',
      x: 640,
      y: 260,
      value: 2.2,
    },
    {
      type: 'boss_ability',
      tick: 16,
      targetId: 200,
      kind: 'tidebringer-ironspine',
      abilityKind: 'summon',
      phase: 'trigger',
      x: 640,
      y: 260,
      value: 3,
    },
    {
      type: 'tide_start',
      tick: 17,
      tide: 2,
      totalTides: 20,
      isBossTide: false,
    },
    {
      type: 'tide_clear',
      tick: 18,
      tide: 2,
    },
    {
      type: 'upgrade_offered',
      tick: 19,
      tide: 2,
      choices: [
        {
          id: 'card_a',
          name: '过热泄压',
          category: '炮体改造',
          summary: '过热时触发冲击爆破',
        },
      ],
    },
    {
      type: 'upgrade_picked',
      tick: 20,
      tide: 2,
      cardId: 'card_a',
      cardName: '过热泄压',
      choiceIndex: 0,
    },
    {
      type: 'run_end',
      tick: 21,
      outcome: 'victory',
      finalTide: 20,
      kills: 240,
      score: 12800,
    },
  ];
}

function assertVoiceGainTailHygiene(gainNode: MockGainNode): void {
  const ops = gainNode.gain.ops;
  const cancelIdx = ops.findIndex((op) => op.op === 'cancelScheduledValues');
  if (cancelIdx === -1) {
    const last = ops[ops.length - 1];
    const prev = ops[ops.length - 2];
    expect(prev?.op).toBe('exponentialRampToValueAtTime');
    expect(prev?.value).toBeGreaterThanOrEqual(0.0001);
    expect(last?.op).toBe('linearRampToValueAtTime');
    expect(last?.value).toBe(0);
    if (last && prev) {
      expect(last.time - prev.time).toBeCloseTo(0.005, 5);
    }
    return;
  }
  // Preempted voice: verify BOTH its original ADR 5ms tail AND its 5ms click-free fade-out!
  const origLast = ops[cancelIdx - 1];
  const origPrev = ops[cancelIdx - 2];
  expect(origPrev?.op).toBe('exponentialRampToValueAtTime');
  expect(origPrev?.value).toBeGreaterThanOrEqual(0.0001);
  expect(origLast?.op).toBe('linearRampToValueAtTime');
  expect(origLast?.value).toBe(0);
  if (origLast && origPrev) {
    expect(origLast.time - origPrev.time).toBeCloseTo(0.005, 5);
  }
  const fadeAnchor = ops[cancelIdx + 1];
  const fadeEnd = ops[cancelIdx + 2];
  expect(fadeAnchor?.op).toBe('setValueAtTime');
  expect(fadeAnchor?.value).toBeGreaterThanOrEqual(0.0001);
  expect(fadeEnd?.op).toBe('linearRampToValueAtTime');
  expect(fadeEnd?.value).toBe(0);
  if (fadeEnd && fadeAnchor) {
    expect(fadeEnd.time - fadeAnchor.time).toBeCloseTo(0.005, 5);
  }
}

function assertExponentialRampIronLaw(ops: readonly ParamOpRecord[]): void {
  const expOps = ops.filter((op) => op.op === 'exponentialRampToValueAtTime');
  expect(expOps.length).toBeGreaterThan(0);

  for (const op of expOps) {
    expect(Number.isFinite(op.value)).toBe(true);
    expect(op.value).toBeGreaterThanOrEqual(0.0001);
    expect(op.previousValue).toBeGreaterThan(0);
    if (op.previousTime !== null) {
      expect(op.time).toBeGreaterThan(op.previousTime);
    }
  }
}

describe('ProceduralSoundEngine', () => {
  it('stays structurally compatible with browser DOM AudioContext', () => {
    const assertDomCompatibility = (ctx: AudioContext): AudioContextLike => ctx;
    expect(typeof assertDomCompatibility).toBe('function');
  });

  it('maps all weapon IDs and normalizes audio settings safely', () => {
    const cases: ReadonlyArray<readonly [string, AudioWeaponKind]> = [
      ['ridgebreaker', 'heavy_cannon'],
      ['heavy_cannon', 'heavy_cannon'],
      ['ashrain', 'autocannon'],
      ['autocannon', 'autocannon'],
      ['mawbore', 'scattergun'],
      ['scatter_gun', 'scattergun'],
      ['scattergun', 'scattergun'],
      ['ashlance', 'pierce_lance'],
      ['pierce_lance', 'pierce_lance'],
      ['tidereel', 'boomerang_blade'],
      ['boomerang_blade', 'boomerang_blade'],
      ['cinderlob', 'incendiary_mortar'],
      ['incendiary_mortar', 'incendiary_mortar'],
      ['  RIDGEBREAKER  ', 'heavy_cannon'],
      ['unknown_turret', 'autocannon'],
      ['', 'autocannon'],
    ];

    for (const [input, expected] of cases) {
      expect(resolveAudioWeaponKind(input)).toBe(expected);
    }

    expect(DEFAULT_AUDIO_SETTINGS).toEqual({ masterVolume: 0.8, muted: false });
    expect(normalizeAudioSettings({ masterVolume: -0.4 })).toEqual({
      masterVolume: 0,
      muted: false,
    });
    expect(normalizeAudioSettings({ masterVolume: 1.9, muted: true })).toEqual({
      masterVolume: 1,
      muted: true,
    });
    expect(normalizeAudioSettings({ masterVolume: Number.NaN })).toEqual({
      masterVolume: 0.8,
      muted: false,
    });
  });

  it('degrades safely to no-op in headless environment without AudioContext', () => {
    const engine = new ProceduralSoundEngine();
    const events = buildFullSimEventBatch();

    expect(() => engine.unlock()).not.toThrow();
    expect(() => engine.consumeSimEvents(events)).not.toThrow();
    expect(() => engine.playFire('ridgebreaker', 0.5)).not.toThrow();
    expect(() => engine.playHit({ isCrit: true, armorMitigated: false })).not.toThrow();
    expect(() => engine.playKill(true)).not.toThrow();
    expect(() => engine.playOverheat(true)).not.toThrow();
    expect(() => engine.playOverheat(false)).not.toThrow();
    expect(() => engine.playOverheatBlast()).not.toThrow();
    expect(() => engine.playTurretHit()).not.toThrow();
    expect(() => engine.playBossSpawn()).not.toThrow();
    expect(() => engine.playTideChime()).not.toThrow();
    expect(() => engine.playUpgradeSelect()).not.toThrow();
    expect(() => engine.setMasterVolume(0.5)).not.toThrow();
    expect(() => engine.toggleMute()).not.toThrow();
    expect(() => engine.dispose()).not.toThrow();

    const telemetry = engine.getTelemetry();
    expect(telemetry.unlocked).toBe(false);
    expect(telemetry.activeVoices).toBe(0);
    expect(telemetry.maxVoices).toBe(MAX_VOICES);
    expect(telemetry.playedCount).toBe(0);
    expect(telemetry.throttledCount).toBe(0);
  });

  it('handles null or throwing contextFactory, rejected resume recovery, and interrupted state cleanly', async () => {
    const throwingEngine = new ProceduralSoundEngine({
      contextFactory: () => {
        throw new Error('Audio hardware unavailable');
      },
    });
    expect(() => throwingEngine.unlock()).not.toThrow();
    expect(throwingEngine.getTelemetry().unlocked).toBe(false);

    let factoryCalls = 0;
    const mockCtx = new MockAudioContext({
      initialState: 'suspended',
      rejectResume: true,
    });
    const engine = new ProceduralSoundEngine({
      contextFactory: () => {
        factoryCalls += 1;
        return mockCtx;
      },
    });

    // Lazy initialization: factory is not invoked before unlock().
    expect(factoryCalls).toBe(0);
    expect(engine.getTelemetry().unlocked).toBe(false);
    expect(engine.playFire('ridgebreaker')).toBe(false);
    expect(factoryCalls).toBe(0);

    // Rejected resume() is swallowed cleanly and blocks same-tick playFire() from queueing stale voices.
    expect(() => engine.unlock()).not.toThrow();
    expect(engine.getTelemetry().unlocked).toBe(false);
    expect(engine.playFire('ridgebreaker')).toBe(false);
    expect(mockCtx.oscillators.length).toBe(0);
    await Promise.resolve();
    await Promise.resolve();
    expect(factoryCalls).toBe(1);
    expect(mockCtx.resumeCalls).toBe(1);
    expect(engine.getTelemetry().unlocked).toBe(false);
    expect(engine.playFire('ridgebreaker')).toBe(false);
    expect(mockCtx.oscillators.length).toBe(0);

    // Pending (never-settling) browser autoplay resume() also keeps unlocked=false and creates zero voice nodes.
    const pendingCtx = new MockAudioContext({
      initialState: 'suspended',
      pendingResume: true,
    });
    const pendingEngine = new ProceduralSoundEngine({
      contextFactory: () => pendingCtx,
    });
    pendingEngine.unlock();
    expect(pendingEngine.getTelemetry().unlocked).toBe(false);
    expect(pendingEngine.playFire('ridgebreaker')).toBe(false);
    expect(pendingCtx.oscillators.length).toBe(0);

    // initializeGraph() failure disconnects partial bus nodes and closes the leaked AudioContext.
    const failingGraphCtx = new MockAudioContext({
      initialState: 'running',
      failNextBuffer: true,
    });
    const failingGraphEngine = new ProceduralSoundEngine({
      contextFactory: () => failingGraphCtx,
    });
    expect(() => failingGraphEngine.unlock()).not.toThrow();
    expect(failingGraphEngine.getTelemetry().unlocked).toBe(false);
    expect(failingGraphCtx.closeCalls).toBe(1);
    for (const g of failingGraphCtx.gains) {
      expect(g.disconnectCount).toBeGreaterThanOrEqual(1);
    }
    for (const c of failingGraphCtx.compressors) {
      expect(c.disconnectCount).toBeGreaterThanOrEqual(1);
    }

    // Master bus wiring: VoiceBus -> DynamicsCompressor -> MasterGain -> destination.
    expect(mockCtx.gains.length).toBe(2);
    expect(mockCtx.compressors.length).toBe(1);
    expect(mockCtx.buffers.length).toBe(2);

    const voiceBus = mockCtx.gains[0];
    const masterGain = mockCtx.gains[1];
    const compressor = mockCtx.compressors[0];
    expect(voiceBus).toBeDefined();
    expect(masterGain).toBeDefined();
    expect(compressor).toBeDefined();
    if (voiceBus && masterGain && compressor) {
      expect(voiceBus.connections).toContain(compressor);
      expect(compressor.connections).toContain(masterGain);
      expect(masterGain.connections).toContain(mockCtx.destination);
      expect(compressor.threshold.value).toBe(-10);
      expect(compressor.knee.value).toBe(12);
      expect(compressor.ratio.value).toBe(6);
      expect(compressor.attack.value).toBeCloseTo(0.003, 6);
      expect(compressor.release.value).toBeCloseTo(0.12, 6);
      expect(masterGain.gain.value).toBeCloseTo(0.8, 6);
    }

    // White & pink noise buffers contain finite non-silent samples in [-1, 1], with pink showing stronger lag-1 correlation.
    const lag1Corrs: number[] = [];
    for (const buf of mockCtx.buffers) {
      const channel = buf.getChannelData(0);
      expect(channel.length).toBeGreaterThanOrEqual(256);
      let peak = 0;
      let invalidCount = 0;
      let dot = 0;
      let energy = 0;
      for (let i = 0; i < channel.length; i += 1) {
        const sample = channel[i] ?? 0;
        if (!Number.isFinite(sample) || sample < -1 || sample > 1) {
          invalidCount += 1;
        }
        const abs = Math.abs(sample);
        if (abs > peak) {
          peak = abs;
        }
        energy += sample * sample;
        if (i > 0) {
          dot += sample * (channel[i - 1] ?? 0);
        }
      }
      expect(invalidCount).toBe(0);
      expect(peak).toBeGreaterThan(0.1);
      lag1Corrs.push(energy > 0 ? dot / energy : 0);
    }
    expect(Math.abs(lag1Corrs[0] ?? 1)).toBeLessThan(0.15);
    expect(lag1Corrs[1] ?? 0).toBeGreaterThan(0.6);

    // Subsequent unlock on a valid user gesture resumes without recreating the graph.
    mockCtx.rejectResume = false;
    engine.unlock();
    await Promise.resolve();
    expect(factoryCalls).toBe(1);
    expect(mockCtx.resumeCalls).toBe(2);
    expect(mockCtx.state).toBe('running');
    expect(engine.getTelemetry().unlocked).toBe(true);
    expect(mockCtx.gains.length).toBe(2);

    // Mid-session interruption (e.g. mobile Safari / background tab) stops voice queueing until re-unlocked.
    mockCtx.state = 'interrupted';
    const oscBeforeInterrupt = mockCtx.oscillators.length;
    expect(engine.getTelemetry().unlocked).toBe(false);
    expect(engine.playFire('ridgebreaker')).toBe(false);
    expect(mockCtx.oscillators.length).toBe(oscBeforeInterrupt);
    engine.unlock();
    await Promise.resolve();
    expect(mockCtx.resumeCalls).toBe(3);
    expect(mockCtx.state).toBe('running');
    expect(engine.getTelemetry().unlocked).toBe(true);
    expect(engine.playFire('ridgebreaker')).toBe(true);
    expect(mockCtx.oscillators.length).toBeGreaterThan(oscBeforeInterrupt);

    // applyMasterGainRamp() catches AudioParam errors silently so UI toggles never throw.
    const mg = mockCtx.gains[1];
    if (mg) {
      const origLinear = mg.gain.linearRampToValueAtTime.bind(mg.gain);
      mg.gain.linearRampToValueAtTime = () => {
        throw new Error('Device disconnected');
      };
      expect(() => engine.toggleMute()).not.toThrow();
      mg.gain.linearRampToValueAtTime = origLinear;
      engine.setMuted(false);
    }
    expect(mockCtx.buffers.length).toBe(2);
  });

  it('allocates zero voice nodes when muted or masterVolume is 0 and maintains continuous 15ms anti-click ramps even mid-ramp', () => {
    const mockCtx = new MockAudioContext();
    const engine = new ProceduralSoundEngine({
      contextFactory: () => mockCtx,
      seed: 42,
    });
    engine.unlock();

    const masterGain = mockCtx.gains[1];
    expect(masterGain).toBeDefined();

    mockCtx.advanceTime(0.5);
    const mutedAfterToggle = engine.toggleMute();
    expect(mutedAfterToggle).toBe(true);
    expect(engine.getSettings().muted).toBe(true);

    // Verify 15ms anti-click ramp on mute toggle.
    if (masterGain) {
      const recent = masterGain.gain.ops.slice(-3);
      expect(recent[0]?.op).toBe('cancelScheduledValues');
      expect(recent[0]?.time).toBeCloseTo(0.5, 6);
      expect(recent[1]?.op).toBe('setValueAtTime');
      expect(recent[1]?.value).toBeCloseTo(0.8, 6);
      expect(recent[1]?.time).toBeCloseTo(0.5, 6);
      expect(recent[2]?.op).toBe('linearRampToValueAtTime');
      expect(recent[2]?.value).toBe(0);
      expect(recent[2]?.time).toBeCloseTo(0.515, 6);
    }

    // Zero nodes allocated while muted.
    const baselineNodes = mockCtx.totalVoiceNodeCount();
    engine.playFire('ridgebreaker');
    engine.playHit({ isCrit: true, armorMitigated: false });
    engine.playKill(true);
    engine.playBossSpawn();
    engine.consumeSimEvents(buildFullSimEventBatch());
    expect(mockCtx.totalVoiceNodeCount()).toBe(baselineNodes);
    expect(engine.getTelemetry().playedCount).toBe(0);

    // Mid-ramp unmute at t = 0.505 (1/3 through 0.8 -> 0.0) must hand off from exact interpolated gain ~0.5333.
    mockCtx.advanceTime(0.005);
    engine.setMuted(false);
    if (masterGain) {
      const recent = masterGain.gain.ops.slice(-3);
      expect(recent[0]?.op).toBe('cancelScheduledValues');
      expect(recent[0]?.time).toBeCloseTo(0.505, 6);
      expect(recent[1]?.op).toBe('setValueAtTime');
      expect(recent[1]?.value).toBeCloseTo(0.8 * (2 / 3), 5);
      expect(recent[1]?.time).toBeCloseTo(0.505, 6);
      expect(recent[2]?.op).toBe('linearRampToValueAtTime');
      expect(recent[2]?.value).toBeCloseTo(0.8, 6);
      expect(recent[2]?.time).toBeCloseTo(0.52, 6);
    }

    // Wait for ramp to settle, mute, wait to settle, then unmute cleanly from 0.
    mockCtx.advanceTime(0.5);
    engine.setMuted(true);
    mockCtx.advanceTime(0.5);
    engine.setMuted(false);
    if (masterGain) {
      const recent = masterGain.gain.ops.slice(-3);
      expect(recent[0]?.op).toBe('cancelScheduledValues');
      expect(recent[1]?.op).toBe('setValueAtTime');
      expect(recent[1]?.value).toBe(0);
      expect(recent[2]?.op).toBe('linearRampToValueAtTime');
      expect(recent[2]?.value).toBeCloseTo(0.8, 6);
      expect(recent[2]?.time).toBeCloseTo(1.52, 6);
    }

    // Setting masterVolume = 0 ramps over 15ms and skips all node allocation.
    mockCtx.advanceTime(0.5);
    engine.setMasterVolume(0);
    if (masterGain) {
      const recent = masterGain.gain.ops.slice(-3);
      expect(recent[2]?.op).toBe('linearRampToValueAtTime');
      expect(recent[2]?.value).toBe(0);
      expect(recent[2]?.time).toBeCloseTo(2.02, 6);
    }

    const zeroVolNodes = mockCtx.totalVoiceNodeCount();
    engine.playFire('ashrain', 0.9);
    engine.consumeSimEvents(buildFullSimEventBatch());
    expect(mockCtx.totalVoiceNodeCount()).toBe(zeroVolNodes);
    expect(engine.getTelemetry().playedCount).toBe(0);

    // Pre-unlock muted engine initializes masterGain at 0 without leaking audio.
    const preMutedCtx = new MockAudioContext();
    const preMutedEngine = new ProceduralSoundEngine({
      contextFactory: () => preMutedCtx,
      settings: { muted: true, masterVolume: 0.7 },
    });
    preMutedEngine.unlock();
    expect(preMutedCtx.gains[1]?.gain.value).toBe(0);
    expect(preMutedEngine.playFire('ridgebreaker')).toBe(false);
  });

  it('synthesizes every weapon signature, sound recipe, and SimEvent cleanly with zero <= 0 exponential ramps', () => {
    const mockCtx = new MockAudioContext();
    const engine = new ProceduralSoundEngine({
      contextFactory: () => mockCtx,
      seed: 1337,
    });
    engine.unlock();

    const whiteBuffer = mockCtx.buffers[0];
    const pinkBuffer = mockCtx.buffers[1];
    expect(whiteBuffer).toBeDefined();
    expect(pinkBuffer).toBeDefined();

    // Verify all 6 weapon signatures individually (osc shape, filter type, noise color, duration).
    const weaponSpecs: ReadonlyArray<{
      readonly id: string;
      readonly oscShapes: readonly OscillatorType[];
      readonly filterType: BiquadFilterType;
      readonly noiseColor: 'white' | 'pink' | 'none';
      readonly durationSec: number;
    }> = [
      { id: 'ridgebreaker', oscShapes: ['sine'], filterType: 'bandpass', noiseColor: 'white', durationSec: 0.22 },
      { id: 'ashrain', oscShapes: ['triangle'], filterType: 'highpass', noiseColor: 'white', durationSec: 0.06 },
      { id: 'mawbore', oscShapes: ['sine'], filterType: 'bandpass', noiseColor: 'white', durationSec: 0.165 },
      { id: 'ashlance', oscShapes: ['sawtooth', 'sine'], filterType: 'highpass', noiseColor: 'none', durationSec: 0.13 },
      { id: 'tidereel', oscShapes: ['sine'], filterType: 'bandpass', noiseColor: 'pink', durationSec: 0.18 },
      { id: 'cinderlob', oscShapes: ['sine'], filterType: 'highpass', noiseColor: 'white', durationSec: 0.11 },
    ];

    for (const spec of weaponSpecs) {
      const oscStart = mockCtx.oscillators.length;
      const bufStart = mockCtx.bufferSources.length;
      const fltStart = mockCtx.filters.length;

      expect(engine.playFire(spec.id, 0.25)).toBe(true);

      const createdOscs = mockCtx.oscillators.slice(oscStart);
      const createdBufs = mockCtx.bufferSources.slice(bufStart);
      const createdFilters = mockCtx.filters.slice(fltStart);

      expect(createdOscs.map((o) => o.type)).toEqual(spec.oscShapes);
      expect(createdFilters[0]?.type).toBe(spec.filterType);

      const firstOsc = createdOscs[0];
      expect((firstOsc?.stoppedAt ?? 0) - (firstOsc?.startedAt ?? 0)).toBeCloseTo(
        spec.durationSec + 0.005,
        4,
      );

      if (spec.noiseColor === 'none') {
        expect(createdBufs.length).toBe(0);
      } else {
        expect(createdBufs.length).toBe(1);
        expect(createdBufs[0]?.buffer).toBe(spec.noiseColor === 'pink' ? pinkBuffer : whiteBuffer);
        if (spec.id === 'tidereel') {
          // Verify boomerang_blade 3-stage bandpass sweep (420 -> 1150 -> 520Hz).
          const freqExpOps =
            createdFilters[0]?.frequency.ops.filter((op) => op.op === 'exponentialRampToValueAtTime') ?? [];
          expect(freqExpOps.length).toBe(2);
          expect(freqExpOps[0]?.value ?? 0).toBeGreaterThan(1000);
          expect(freqExpOps[1]?.value ?? 0).toBeLessThan(600);
        }
      }

      mockCtx.triggerAllEnded();
      mockCtx.advanceTime(0.25);
    }

    // Verify autocannon lifts pitch when heatRatio > 0.7.
    const coldIndex = mockCtx.oscillators.length;
    expect(engine.playFire('ashrain', 0.2)).toBe(true);
    const coldFreq = mockCtx.oscillators[coldIndex]?.frequency.ops[0]?.value ?? 0;
    mockCtx.triggerAllEnded();
    mockCtx.advanceTime(0.1);

    const hotIndex = mockCtx.oscillators.length;
    expect(engine.playFire('ashrain', 0.98)).toBe(true);
    const hotFreq = mockCtx.oscillators[hotIndex]?.frequency.ops[0]?.value ?? 0;
    expect(hotFreq).toBeGreaterThan(coldFreq * 1.08);
    mockCtx.triggerAllEnded();
    mockCtx.advanceTime(0.2);

    // Hit tiers: normal, armored, crit.
    expect(engine.playHit({ isCrit: false, armorMitigated: false, hardness: 0.2 })).toBe(true);
    mockCtx.triggerAllEnded();
    mockCtx.advanceTime(0.1);

    const armorOscStart = mockCtx.oscillators.length;
    const armorFilterStart = mockCtx.filters.length;
    expect(engine.playHit({ isCrit: false, armorMitigated: true, hardness: 1.0 })).toBe(true);
    expect(mockCtx.oscillators.length - armorOscStart).toBe(2);
    expect(mockCtx.filters[armorFilterStart]?.Q.value).toBeCloseTo(4.5, 4);
    mockCtx.triggerAllEnded();
    mockCtx.advanceTime(0.1);

    const critOscStart = mockCtx.oscillators.length;
    expect(engine.playHit({ isCrit: true, armorMitigated: false, hardness: 0.4 })).toBe(true);
    expect(mockCtx.oscillators.length - critOscStart).toBe(2);
    mockCtx.triggerAllEnded();
    mockCtx.advanceTime(0.2);

    // Kill (normal 170ms vs boss 320ms).
    const normalKillIdx = mockCtx.oscillators.length;
    expect(engine.playKill(false)).toBe(true);
    const normalKillOsc = mockCtx.oscillators[normalKillIdx];
    const normalKillDur = (normalKillOsc?.stoppedAt ?? 0) - (normalKillOsc?.startedAt ?? 0);
    expect(normalKillDur).toBeCloseTo(0.175, 4);
    mockCtx.triggerAllEnded();
    mockCtx.advanceTime(0.2);

    const bossKillIdx = mockCtx.oscillators.length;
    expect(engine.playKill(true)).toBe(true);
    const bossKillOsc = mockCtx.oscillators[bossKillIdx];
    const bossKillDur = (bossKillOsc?.stoppedAt ?? 0) - (bossKillOsc?.startedAt ?? 0);
    expect(bossKillDur).toBeCloseTo(0.325, 4);
    expect(bossKillDur).toBeGreaterThan(normalKillDur);
    mockCtx.triggerAllEnded();
    mockCtx.advanceTime(0.4);

    // Overheat enter (heavy breach-jam slam + 520ms pressurized steam blowoff) & exit (70ms), blast (320ms), turret hit (240ms).
    const overheatOscStart = mockCtx.oscillators.length;
    const overheatNoiseStart = mockCtx.bufferSources.length;
    const overheatFilterStart = mockCtx.filters.length;
    const overheatGainStart = mockCtx.gains.length;
    expect(engine.playOverheat(true)).toBe(true);
    const overheatOscs = mockCtx.oscillators.slice(overheatOscStart);
    expect(overheatOscs.length).toBe(2);
    expect(overheatOscs[0]?.type).toBe('square');
    expect(overheatOscs[0]?.frequency.ops[0]?.value).toBeCloseTo(180, 3);
    expect(overheatOscs[0]?.frequency.ops[1]?.value).toBeCloseTo(72, 3);
    expect((overheatOscs[0]?.stoppedAt ?? 0) - (overheatOscs[0]?.startedAt ?? 0)).toBeCloseTo(
      0.055,
      4,
    );
    expect(overheatOscs[1]?.type).toBe('sine');
    expect(overheatOscs[1]?.frequency.ops[0]?.value).toBeCloseTo(120, 3);
    expect(overheatOscs[1]?.frequency.ops[1]?.value).toBeCloseTo(46, 3);
    expect((overheatOscs[1]?.stoppedAt ?? 0) - (overheatOscs[1]?.startedAt ?? 0)).toBeCloseTo(
      0.1,
      4,
    );
    const overheatNoise = mockCtx.bufferSources[overheatNoiseStart];
    expect((overheatNoise?.stoppedAt ?? 0) - (overheatNoise?.startedAt ?? 0)).toBeCloseTo(
      0.525,
      4,
    );
    const overheatFilter = mockCtx.filters[overheatFilterStart];
    expect(overheatFilter?.type).toBe('bandpass');
    expect(overheatFilter?.Q.value).toBeCloseTo(2.0, 4);
    expect(overheatFilter?.frequency.ops[0]?.value).toBeCloseTo(3100, 3);
    expect(overheatFilter?.frequency.ops[1]?.value).toBeCloseTo(820, 3);
    const overheatCombinedPeak = mockCtx.gains
      .slice(overheatGainStart)
      .reduce((acc, g) => acc + (g.gain.ops[1]?.value ?? 0), 0);
    expect(overheatCombinedPeak).toBeGreaterThan(0.5);
    expect(overheatCombinedPeak).toBeLessThan(1.0);
    mockCtx.triggerAllEnded();
    mockCtx.advanceTime(0.6);

    const overheatExitOscStart = mockCtx.oscillators.length;
    expect(engine.playOverheat(false)).toBe(true);
    const overheatExitOsc = mockCtx.oscillators[overheatExitOscStart];
    expect(overheatExitOsc?.type).toBe('triangle');
    expect(overheatExitOsc?.frequency.ops[0]?.value).toBeCloseTo(880, 3);
    expect(overheatExitOsc?.frequency.ops[1]?.value).toBeCloseTo(1320, 3);
    expect((overheatExitOsc?.stoppedAt ?? 0) - (overheatExitOsc?.startedAt ?? 0)).toBeCloseTo(
      0.075,
      4,
    );
    expect(engine.playOverheatBlast()).toBe(true);
    const turretOscStart = mockCtx.oscillators.length;
    expect(engine.playTurretHit()).toBe(true);
    expect(mockCtx.oscillators.length - turretOscStart).toBe(3);
    mockCtx.triggerAllEnded();
    mockCtx.advanceTime(0.5);

    // Boss spawn foghorn (1670ms, two detuned sawtooth 55 + 55.8Hz + pink noise).
    const bossOscStart = mockCtx.oscillators.length;
    const bossBufStart = mockCtx.bufferSources.length;
    expect(engine.playBossSpawn()).toBe(true);
    expect(mockCtx.oscillators.length - bossOscStart).toBe(2);
    expect(mockCtx.bufferSources.length - bossBufStart).toBe(1);
    expect(mockCtx.bufferSources[bossBufStart]?.buffer).toBe(pinkBuffer);
    expect(mockCtx.oscillators[bossOscStart]?.type).toBe('sawtooth');
    expect(mockCtx.oscillators[bossOscStart]?.frequency.value).toBeCloseTo(55, 3);
    expect(mockCtx.oscillators[bossOscStart + 1]?.frequency.value).toBeCloseTo(55.8, 3);
    const hornDur =
      (mockCtx.oscillators[bossOscStart]?.stoppedAt ?? 0) -
      (mockCtx.oscillators[bossOscStart]?.startedAt ?? 0);
    expect(hornDur).toBeCloseTo(1.675, 4);
    mockCtx.triggerAllEnded();
    mockCtx.advanceTime(2.0);

    // Tide chime & upgrade select.
    expect(engine.playTideChime()).toBe(true);
    expect(engine.playUpgradeSelect()).toBe(true);
    mockCtx.triggerAllEnded();
    mockCtx.advanceTime(0.5);

    // Full SimEvent batch consumption (individual ticks).
    const beforeBatch = engine.getTelemetry().playedCount;
    const batch = buildFullSimEventBatch();
    for (const event of batch) {
      engine.consumeSimEvents([event]);
      mockCtx.triggerAllEnded();
      mockCtx.advanceTime(0.25);
    }
    // 25 events minus upgrade_offered & run_end = 23 sounding events (including boss_phase_change & 3 boss_ability kinds).
    expect(engine.getTelemetry().playedCount - beforeBatch).toBe(23);

    // Same-tick tide_clear + tide_start deduplicates to a single chime instead of phase-stacking.
    const beforeSameTickTide = engine.getTelemetry().playedCount;
    engine.consumeSimEvents([
      { type: 'tide_clear', tick: 30, tide: 2 },
      { type: 'tide_start', tick: 30, tide: 3, totalTides: 20, isBossTide: false },
    ]);
    expect(engine.getTelemetry().playedCount - beforeSameTickTide).toBe(1);
    mockCtx.triggerAllEnded();
    mockCtx.advanceTime(0.5);

    // Strict RangeError iron law across EVERY recorded automation call.
    assertExponentialRampIronLaw(mockCtx.allParamOps);

    // Every voice gain (excluding voiceBus[0] and masterGain[1]) must finish with 5ms linear ramp to 0.
    const voiceGains = mockCtx.gains.slice(2);
    expect(voiceGains.length).toBeGreaterThan(20);
    for (const gainNode of voiceGains) {
      const ops = gainNode.gain.ops;
      const last = ops[ops.length - 1];
      const prev = ops[ops.length - 2];
      expect(prev?.op).toBe('exponentialRampToValueAtTime');
      expect(prev?.value).toBeGreaterThanOrEqual(0.0001);
      expect(last?.op).toBe('linearRampToValueAtTime');
      expect(last?.value).toBe(0);
      if (last && prev) {
        expect(last.time - prev.time).toBeCloseTo(0.005, 5);
      }
    }
  });

  it('enforces all throttle windows, global 16-voice hard cap, priority preemption, and failure isolation', () => {
    const mockCtx = new MockAudioContext();
    const engine = new ProceduralSoundEngine({
      contextFactory: () => mockCtx,
      seed: 99,
    });
    engine.unlock();

    // Autocannon 38ms throttle: 5 rapid shots within 38ms -> only 1 plays.
    expect(engine.playFire('ashrain', 0.2)).toBe(true);
    const nodesAfterFirst = mockCtx.totalVoiceNodeCount();
    for (let i = 1; i < 5; i += 1) {
      mockCtx.advanceTime(0.008); // 8ms, 16ms, 24ms, 32ms (< 38ms)
      expect(engine.playFire('ashrain', 0.2)).toBe(false);
    }
    expect(mockCtx.totalVoiceNodeCount()).toBe(nodesAfterFirst);
    expect(engine.getTelemetry().playedCount).toBe(1);
    expect(engine.getTelemetry().throttledCount).toBe(4);

    // Advancing past 38ms (40ms total since shot 1) re-enables firing.
    mockCtx.advanceTime(0.008); // now 40ms
    expect(engine.playFire('ashrain', 0.2)).toBe(true);
    expect(engine.getTelemetry().playedCount).toBe(2);

    // Verify remaining throttle windows: heavy_cannon (80ms), normal hit (35ms), armored (40ms), crit (45ms), kill (45ms), turret_hit (120ms).
    mockCtx.triggerAllEnded();
    mockCtx.advanceTime(0.5);
    expect(engine.playFire('ridgebreaker')).toBe(true);
    mockCtx.advanceTime(0.06);
    expect(engine.playFire('ridgebreaker')).toBe(false);
    mockCtx.advanceTime(0.025);
    expect(engine.playFire('ridgebreaker')).toBe(true);

    expect(engine.playHit({ isCrit: false, armorMitigated: false })).toBe(true);
    mockCtx.advanceTime(0.025);
    expect(engine.playHit({ isCrit: false, armorMitigated: false })).toBe(false);
    mockCtx.advanceTime(0.015);
    expect(engine.playHit({ isCrit: false, armorMitigated: false })).toBe(true);

    expect(engine.playHit({ isCrit: false, armorMitigated: true })).toBe(true);
    mockCtx.advanceTime(0.03);
    expect(engine.playHit({ isCrit: false, armorMitigated: true })).toBe(false);
    mockCtx.advanceTime(0.015);
    expect(engine.playHit({ isCrit: false, armorMitigated: true })).toBe(true);

    expect(engine.playHit({ isCrit: true, armorMitigated: false })).toBe(true);
    mockCtx.advanceTime(0.035);
    expect(engine.playHit({ isCrit: true, armorMitigated: false })).toBe(false);
    mockCtx.advanceTime(0.015);
    expect(engine.playHit({ isCrit: true, armorMitigated: false })).toBe(true);

    expect(engine.playKill(false)).toBe(true);
    mockCtx.advanceTime(0.035);
    expect(engine.playKill(false)).toBe(false);
    mockCtx.advanceTime(0.015);
    expect(engine.playKill(false)).toBe(true);

    expect(engine.playTurretHit()).toBe(true);
    mockCtx.advanceTime(0.08);
    expect(engine.playTurretHit()).toBe(false);
    mockCtx.advanceTime(0.05); // 130ms since turret hit
    expect(engine.playTurretHit()).toBe(true);

    // Transient render failure must NOT poison throttle state or leak voice count.
    mockCtx.triggerAllEnded();
    mockCtx.advanceTime(0.5);
    const activeBeforeFail = engine.getTelemetry().activeVoices;
    const playedBeforeFail = engine.getTelemetry().playedCount;
    mockCtx.failNextOscillator = true;
    expect(engine.playFire('ridgebreaker')).toBe(false);
    expect(engine.getTelemetry().activeVoices).toBe(activeBeforeFail);
    expect(engine.getTelemetry().playedCount).toBe(playedBeforeFail);
    // Immediate retry at identical timestamp succeeds because failed call did not poison lastPlayedMs.
    expect(engine.playFire('ridgebreaker')).toBe(true);

    // Single-voice mutual exclusion per ART.md §10.2 for tide_chime, upgrade_select, and overheat enter/exit.
    mockCtx.triggerAllEnded();
    mockCtx.advanceTime(1.0);
    const chimeOsc0 = mockCtx.oscillators.length;
    expect(engine.playTideChime()).toBe(true);
    expect(engine.getTelemetry().activeVoices).toBe(1);
    expect(engine.playTideChime()).toBe(true);
    expect(engine.getTelemetry().activeVoices).toBe(1);
    expect(mockCtx.oscillators[chimeOsc0]?.stopCalls ?? 0).toBeGreaterThan(1);
    expect(mockCtx.oscillators[chimeOsc0]?.stoppedAt).toBeCloseTo(mockCtx.currentTime + 0.006, 5);
    expect(mockCtx.oscillators[chimeOsc0]?.disconnectCount ?? 0).toBe(0); // 5ms click-free fade in flight
    mockCtx.advanceTime(0.007);
    expect(engine.getTelemetry().activeVoices).toBe(1);
    expect(mockCtx.oscillators[chimeOsc0]?.disconnectCount ?? 0).toBeGreaterThanOrEqual(1);

    mockCtx.triggerAllEnded();
    const upgradeOsc0 = mockCtx.oscillators.length;
    expect(engine.playUpgradeSelect()).toBe(true);
    expect(engine.playUpgradeSelect()).toBe(true);
    expect(engine.getTelemetry().activeVoices).toBe(1);
    expect(mockCtx.oscillators[upgradeOsc0]?.stopCalls ?? 0).toBeGreaterThan(1);

    mockCtx.triggerAllEnded();
    const overheatBuf0 = mockCtx.bufferSources.length;
    expect(engine.playOverheat(true)).toBe(true);
    expect(engine.getTelemetry().activeVoices).toBe(1);
    expect(engine.playOverheat(false)).toBe(true);
    expect(engine.getTelemetry().activeVoices).toBe(1);
    expect(mockCtx.bufferSources[overheatBuf0]?.stopCalls ?? 0).toBeGreaterThan(1);
    expect(mockCtx.bufferSources[overheatBuf0]?.stoppedAt).toBeCloseTo(mockCtx.currentTime + 0.006, 5);
    expect(mockCtx.bufferSources[overheatBuf0]?.disconnectCount ?? 0).toBe(0);
    mockCtx.advanceTime(0.007);
    expect(engine.getTelemetry().activeVoices).toBe(1);
    expect(mockCtx.bufferSources[overheatBuf0]?.disconnectCount ?? 0).toBeGreaterThanOrEqual(1);

    // Partial start() rollback: when source #2 throws after source #1 already started,
    // source #1 must be stopped & disconnected, intermediate nodes disconnected, and counts unchanged.
    mockCtx.triggerAllEnded();
    mockCtx.advanceTime(1.0);
    const oscBeforePartial = mockCtx.oscillators.length;
    const gainBeforePartial = mockCtx.gains.length;
    const playedBeforePartial = engine.getTelemetry().playedCount;
    mockCtx.failNextBufferSourceStart = true;
    expect(engine.playFire('ridgebreaker')).toBe(false);
    expect(engine.getTelemetry().activeVoices).toBe(0);
    expect(engine.getTelemetry().playedCount).toBe(playedBeforePartial);
    const rolledBackOsc = mockCtx.oscillators[oscBeforePartial];
    expect(rolledBackOsc?.startedAt).not.toBeNull();
    expect(rolledBackOsc?.stopCalls ?? 0).toBeGreaterThanOrEqual(1);
    expect(rolledBackOsc?.disconnectCount ?? 0).toBeGreaterThanOrEqual(1);
    for (let g = gainBeforePartial; g < mockCtx.gains.length; g += 1) {
      expect(mockCtx.gains[g]?.disconnectCount ?? 0).toBeGreaterThanOrEqual(1);
    }

    // Clear all active voices and saturate global 16-voice hard cap with real multi-voice combat sounds (priority 1).
    mockCtx.triggerAllEnded();
    mockCtx.advanceTime(1.0);
    expect(engine.getTelemetry().activeVoices).toBe(0);

    const playedBeforeCap = engine.getTelemetry().playedCount;
    const throttledBeforeCap = engine.getTelemetry().throttledCount;

    // Track first 3 combat voices' sources & gains to verify onended release and priority preemption teardown.
    const victim0OscIdx = mockCtx.oscillators.length;
    const victim0BufIdx = mockCtx.bufferSources.length;
    expect(engine.playFire('ridgebreaker')).toBe(true); // #1 (dur 0.22s, exp 0.245s)

    const victim1OscIdx = mockCtx.oscillators.length;
    const victim1BufIdx = mockCtx.bufferSources.length;
    const victim1GainIdx = mockCtx.gains.length;
    expect(engine.playFire('mawbore')).toBe(true); // #2 (dur 0.165s, exp 0.190s -> soonest tie-break victim)

    const victim2OscIdx = mockCtx.oscillators.length;
    const victim2GainIdx = mockCtx.gains.length;
    expect(engine.playFire('tidereel')).toBe(true); // #3 (dur 0.18s, exp 0.205s -> next victim)

    mockCtx.advanceTime(0.082); // t = 0.082s (clears all 60-80ms weapon throttles)
    expect(engine.playFire('ridgebreaker')).toBe(true); // #4
    expect(engine.playFire('tidereel')).toBe(true); // #5
    expect(engine.playFire('mawbore')).toBe(true); // #6
    expect(engine.playFire('ashlance')).toBe(true); // #7 (dur 0.13s, exp 0.237s)
    expect(engine.playFire('cinderlob')).toBe(true); // #8 (dur 0.11s, exp 0.217s)
    expect(engine.playHit({ isCrit: false, armorMitigated: true })).toBe(true); // #9 (dur 0.085s, exp 0.192s)

    mockCtx.advanceTime(0.082); // t = 0.164s (all 9 prior voices still active since earliest exp is 0.190s)
    expect(engine.playFire('ridgebreaker')).toBe(true); // #10
    expect(engine.playFire('tidereel')).toBe(true); // #11
    expect(engine.playFire('mawbore')).toBe(true); // #12
    expect(engine.playFire('ashlance')).toBe(true); // #13
    expect(engine.playFire('cinderlob')).toBe(true); // #14
    expect(engine.playHit({ isCrit: false, armorMitigated: true })).toBe(true); // #15
    expect(engine.playHit({ isCrit: false, armorMitigated: false })).toBe(true); // #16

    // 4 additional same-priority combat calls hit the 16-voice hard cap.
    for (let i = 0; i < 4; i += 1) {
      expect(engine.playFire('ashrain')).toBe(false);
    }

    const capSnap = engine.getTelemetry();
    expect(capSnap.activeVoices).toBe(MAX_VOICES);
    expect(capSnap.playedCount - playedBeforeCap).toBe(MAX_VOICES);
    expect(capSnap.throttledCount - throttledBeforeCap).toBe(4);

    // Releasing voice #1 via onended disconnects its nodes and frees 1 slot.
    const voice0Osc = mockCtx.oscillators[victim0OscIdx];
    const voice0Buf = mockCtx.bufferSources[victim0BufIdx];
    expect(voice0Osc).toBeDefined();
    expect(voice0Buf).toBeDefined();
    voice0Osc?.triggerEnded();
    voice0Buf?.triggerEnded();

    expect(voice0Osc?.disconnectCount).toBeGreaterThanOrEqual(1);
    expect(voice0Buf?.disconnectCount).toBeGreaterThanOrEqual(1);
    expect(engine.getTelemetry().activeVoices).toBe(MAX_VOICES - 1);

    // Next voice succeeds and fills slot 16 again.
    expect(engine.playFire('ashrain')).toBe(true);
    expect(engine.getTelemetry().activeVoices).toBe(MAX_VOICES);

    // Failed preemption rollback under 16-voice saturation must NOT kill the pre-selected combat victim (#2).
    const victim1Osc = mockCtx.oscillators[victim1OscIdx];
    const victim1Buf = mockCtx.bufferSources[victim1BufIdx];
    const victim1Gain = mockCtx.gains[victim1GainIdx];
    const victim1StopBeforeFail = victim1Osc?.stopCalls ?? 0;
    mockCtx.failNextBufferSourceStart = true;
    expect(engine.playBossSpawn()).toBe(false);
    expect(engine.getTelemetry().activeVoices).toBe(MAX_VOICES);
    expect(victim1Osc?.stopCalls ?? 0).toBe(victim1StopBeforeFail);
    expect(victim1Osc?.disconnectCount ?? 0).toBe(0);

    // Priority preemption #1: playOverheat(true) (priority 3) cuts through 16 voices and click-free fades victim #2.
    expect(engine.playOverheat(true)).toBe(true);
    expect(engine.getTelemetry().activeVoices).toBe(MAX_VOICES);
    expect(victim1Osc?.stopCalls ?? 0).toBeGreaterThan(victim1StopBeforeFail);
    expect(victim1Osc?.stoppedAt).toBeCloseTo(mockCtx.currentTime + 0.006, 5);
    expect(victim1Osc?.disconnectCount ?? 0).toBe(0);
    victim1Osc?.triggerEnded();
    victim1Buf?.triggerEnded();
    expect(victim1Osc?.disconnectCount ?? 0).toBeGreaterThanOrEqual(1);
    expect(victim1Buf?.disconnectCount ?? 0).toBeGreaterThanOrEqual(1);
    expect(victim1Gain?.disconnectCount ?? 0).toBeGreaterThanOrEqual(1);

    // Priority preemption #2: playBossSpawn() (priority 4) cuts through 16 voices and click-free fades victim #3.
    const victim2Osc = mockCtx.oscillators[victim2OscIdx];
    const victim2Buf = mockCtx.bufferSources[victim1BufIdx + 1];
    const victim2Gain = mockCtx.gains[victim2GainIdx];
    const victim2StopBefore = victim2Osc?.stopCalls ?? 0;
    const bossPreemptOscStart = mockCtx.oscillators.length;
    const bossPreemptBufStart = mockCtx.bufferSources.length;
    expect(engine.playBossSpawn()).toBe(true);
    expect(engine.getTelemetry().activeVoices).toBe(MAX_VOICES);
    expect(victim2Osc?.stopCalls ?? 0).toBeGreaterThan(victim2StopBefore);
    expect(victim2Osc?.stoppedAt).toBeCloseTo(mockCtx.currentTime + 0.006, 5);
    victim2Osc?.triggerEnded();
    victim2Buf?.triggerEnded();
    expect(victim2Osc?.disconnectCount ?? 0).toBeGreaterThanOrEqual(1);
    expect(victim2Gain?.disconnectCount ?? 0).toBeGreaterThanOrEqual(1);

    // Single-voice boss_spawn replacement fades prior horn cleanly without exceeding cap.
    const firstHornOsc = mockCtx.oscillators[bossPreemptOscStart];
    const secondHornOsc = mockCtx.oscillators[bossPreemptOscStart + 1];
    const firstHornBuf = mockCtx.bufferSources[bossPreemptBufStart];
    const stopCallsBeforeReplace = firstHornOsc?.stopCalls ?? 0;
    expect(engine.playBossSpawn()).toBe(true);
    expect(firstHornOsc?.stopCalls ?? 0).toBeGreaterThan(stopCallsBeforeReplace);
    expect(firstHornOsc?.stoppedAt).toBeCloseTo(mockCtx.currentTime + 0.006, 5);
    firstHornOsc?.triggerEnded();
    secondHornOsc?.triggerEnded();
    firstHornBuf?.triggerEnded();
    expect(firstHornOsc?.disconnectCount ?? 0).toBeGreaterThanOrEqual(1);
    expect(engine.getTelemetry().activeVoices).toBe(MAX_VOICES);

    // Fallback expiry cleanup: without firing onended, advancing time reaps all expired voices.
    mockCtx.advanceTime(2.5);
    expect(engine.getTelemetry().activeVoices).toBe(0);
    expect(engine.playFire('ridgebreaker')).toBe(true);
    expect(engine.getTelemetry().activeVoices).toBe(1);
  });

  it('applies deterministic +-5% pitch variance across fire/hit/kill and stops & disconnects active voices on dispose()', () => {
    const ctxA = new MockAudioContext();
    const ctxB = new MockAudioContext();
    const engineA = new ProceduralSoundEngine({
      contextFactory: () => ctxA,
      seed: 20261129,
    });
    const engineB = new ProceduralSoundEngine({
      contextFactory: () => ctxB,
      seed: 20261129,
    });

    engineA.unlock();
    engineB.unlock();

    const freqsA: number[] = [];
    const hitFreqsA: number[] = [];
    const killFreqsA: number[] = [];

    for (let i = 0; i < 6; i += 1) {
      const fireIdxA = ctxA.oscillators.length;
      const fireIdxB = ctxB.oscillators.length;
      expect(engineA.playFire('ridgebreaker')).toBe(true);
      expect(engineB.playFire('ridgebreaker')).toBe(true);
      const fireHzA = ctxA.oscillators[fireIdxA]?.frequency.ops[0]?.value ?? 0;
      const fireHzB = ctxB.oscillators[fireIdxB]?.frequency.ops[0]?.value ?? 0;
      freqsA.push(fireHzA);
      expect(fireHzA).toBeGreaterThanOrEqual(150 * 0.95);
      expect(fireHzA).toBeLessThanOrEqual(150 * 1.05);
      expect(fireHzA).toBe(fireHzB);

      const hitIdxA = ctxA.oscillators.length;
      const hitIdxB = ctxB.oscillators.length;
      expect(engineA.playHit({ isCrit: false, armorMitigated: false })).toBe(true);
      expect(engineB.playHit({ isCrit: false, armorMitigated: false })).toBe(true);
      const hitHzA = ctxA.oscillators[hitIdxA]?.frequency.ops[0]?.value ?? 0;
      const hitHzB = ctxB.oscillators[hitIdxB]?.frequency.ops[0]?.value ?? 0;
      hitFreqsA.push(hitHzA);
      expect(hitHzA).toBeGreaterThanOrEqual(260 * 0.95);
      expect(hitHzA).toBeLessThanOrEqual(260 * 1.05);
      expect(hitHzA).toBe(hitHzB);

      const killIdxA = ctxA.oscillators.length;
      const killIdxB = ctxB.oscillators.length;
      expect(engineA.playKill(false)).toBe(true);
      expect(engineB.playKill(false)).toBe(true);
      const killHzA = ctxA.oscillators[killIdxA]?.frequency.ops[0]?.value ?? 0;
      const killHzB = ctxB.oscillators[killIdxB]?.frequency.ops[0]?.value ?? 0;
      killFreqsA.push(killHzA);
      expect(killHzA).toBeGreaterThanOrEqual(140 * 0.95);
      expect(killHzA).toBeLessThanOrEqual(140 * 1.05);
      expect(killHzA).toBe(killHzB);

      ctxA.triggerAllEnded();
      ctxB.triggerAllEnded();
      ctxA.advanceTime(0.1);
      ctxB.advanceTime(0.1);
    }

    // Consecutive triggers must differ slightly in pitch to prevent robotic phase stacking.
    expect(freqsA[0]).not.toBe(freqsA[1]);
    expect(hitFreqsA[0]).not.toBe(hitFreqsA[1]);
    expect(killFreqsA[0]).not.toBe(killFreqsA[1]);

    // Dispose stops and disconnects active voices, closes AudioContext, and silences future calls.
    const hornOscIdx = ctxA.oscillators.length;
    expect(engineA.playBossSpawn()).toBe(true);
    expect(engineA.getTelemetry().activeVoices).toBe(1);
    const activeHornOsc = ctxA.oscillators[hornOscIdx];
    const stopCallsBeforeDispose = activeHornOsc?.stopCalls ?? 0;

    engineA.dispose();
    engineA.dispose(); // idempotent

    expect(activeHornOsc?.stopCalls ?? 0).toBeGreaterThan(stopCallsBeforeDispose);
    expect(activeHornOsc?.disconnectCount ?? 0).toBeGreaterThanOrEqual(1);
    expect(ctxA.closeCalls).toBe(1);
    expect(engineA.getTelemetry().unlocked).toBe(false);
    expect(engineA.getTelemetry().activeVoices).toBe(0);
    expect(engineA.playFire('ridgebreaker')).toBe(false);
    expect(() => engineA.unlock()).not.toThrow();
    expect(engineA.getTelemetry().unlocked).toBe(false);
  });

  it('synthesizes low-frequency Tide 5 boss pre-arrival war-horn via playBossWarningHorn() and boss_warning event with cooldown and preemption safety', () => {
    // Headless no-op check.
    const headlessEngine = new ProceduralSoundEngine();
    expect(() => headlessEngine.playBossWarningHorn()).not.toThrow();
    expect(headlessEngine.playBossWarningHorn()).toBe(false);
    expect(() =>
      headlessEngine.consumeSimEvents([{ type: 'boss_warning', tick: 120, tide: 5 }]),
    ).not.toThrow();

    const mockCtx = new MockAudioContext();
    const engine = new ProceduralSoundEngine({
      contextFactory: () => mockCtx,
      seed: 505,
    });
    engine.unlock();
    mockCtx.advanceTime(1.0);

    const oscStart = mockCtx.oscillators.length;
    const fltStart = mockCtx.filters.length;
    const gainStart = mockCtx.gains.length;
    const bufStart = mockCtx.bufferSources.length;

    expect(engine.playBossWarningHorn()).toBe(true);

    const createdOscs = mockCtx.oscillators.slice(oscStart);
    const createdFilters = mockCtx.filters.slice(fltStart);
    const createdGains = mockCtx.gains.slice(gainStart);
    const createdBufs = mockCtx.bufferSources.slice(bufStart);

    // 4-voice detuned chord: 55 Hz + 55.6 Hz sawtooth, 82.5 Hz fifth triangle, 110 Hz octave triangle.
    expect(createdOscs.length).toBe(4);
    expect(createdOscs.map((o) => o.type)).toEqual(['sawtooth', 'sawtooth', 'triangle', 'triangle']);
    expect(createdOscs.map((o) => o.frequency.value)).toEqual([55, 55.6, 82.5, 110]);

    // All 4 chord oscillators route into the same dark sweeping low-pass filter (180 -> 420 -> 140 Hz, 1.05s).
    const hornFilter = createdFilters[0];
    expect(hornFilter).toBeDefined();
    expect(hornFilter?.type).toBe('lowpass');
    for (const osc of createdOscs) {
      expect(osc.connections).toContain(hornFilter);
      expect((osc.stoppedAt ?? 0) - (osc.startedAt ?? 0)).toBeCloseTo(1.055, 4);
    }

    const filterStartOp = hornFilter?.frequency.ops.find((op) => op.op === 'setValueAtTime');
    const filterRamps =
      hornFilter?.frequency.ops.filter((op) => op.op === 'exponentialRampToValueAtTime') ?? [];
    expect(filterStartOp?.value).toBeCloseTo(180, 3);
    expect(filterRamps.length).toBe(2);
    expect(filterRamps[0]?.value).toBeCloseTo(420, 3);
    expect(filterRamps[1]?.value).toBeCloseTo(140, 3);
    expect((filterRamps[1]?.time ?? 0) - (filterStartOp?.time ?? 0)).toBeCloseTo(1.05, 4);

    // Slow dramatic 140ms attack + ~910ms heavy decay tail (905ms exp + 5ms anti-click linear ramp to 0).
    const hornGain = createdGains[0];
    expect(hornGain).toBeDefined();
    const gainOps = hornGain?.gain.ops ?? [];
    expect(gainOps[0]?.op).toBe('setValueAtTime');
    expect(gainOps[0]?.value).toBe(0);
    expect(gainOps[1]?.op).toBe('linearRampToValueAtTime');
    expect((gainOps[1]?.time ?? 0) - (gainOps[0]?.time ?? 0)).toBeCloseTo(0.14, 4);
    expect(gainOps[2]?.op).toBe('exponentialRampToValueAtTime');
    expect((gainOps[2]?.time ?? 0) - (gainOps[1]?.time ?? 0)).toBeCloseTo(0.905, 4);
    expect(gainOps[3]?.op).toBe('linearRampToValueAtTime');
    expect(gainOps[3]?.value).toBe(0);
    expect((gainOps[3]?.time ?? 0) - (gainOps[2]?.time ?? 0)).toBeCloseTo(0.005, 5);

    // Pink air-pressure breath layer routed through dark lowpass (< 420 Hz) and cleanly gain-capped.
    expect(createdBufs.length).toBe(1);
    expect(createdBufs[0]?.buffer).toBe(mockCtx.buffers[1]);
    expect(createdFilters[1]?.type).toBe('lowpass');
    const hornPeak = gainOps[1]?.value ?? 0;
    const airPeak = createdGains[1]?.gain.ops[1]?.value ?? 0;
    expect(hornPeak * createdOscs.length + airPeak).toBeLessThan(0.85);

    // Cooldown / rate-limit blocks stacking within 1000ms and allocates zero new nodes.
    const nodesBeforeCooldown = mockCtx.totalVoiceNodeCount();
    const throttledBefore = engine.getTelemetry().throttledCount;
    mockCtx.advanceTime(0.4);
    expect(engine.playBossWarningHorn()).toBe(false);
    expect(mockCtx.totalVoiceNodeCount()).toBe(nodesBeforeCooldown);
    expect(engine.getTelemetry().throttledCount).toBe(throttledBefore + 1);

    // Triggering via boss_warning SimEvent right after cooldown (t + 1.01s, while prior tail is still alive)
    // replaces prior single-voice horn cleanly without stacking or exceeding activeVoices === 1.
    const firstHornOsc = createdOscs[0];
    const stopsBeforeReplace = firstHornOsc?.stopCalls ?? 0;
    mockCtx.advanceTime(0.61); // 1.01s since first horn
    const playedBeforeEvent = engine.getTelemetry().playedCount;
    engine.consumeSimEvents([
      { type: 'boss_warning', tick: 300, tide: 5, name: '铁脊执潮者' },
      { type: 'boss_warning', tick: 300, tide: 5, name: '铁脊执潮者' },
    ]);
    expect(engine.getTelemetry().playedCount - playedBeforeEvent).toBe(1);
    expect(engine.getTelemetry().activeVoices).toBe(1);
    expect(firstHornOsc?.stopCalls ?? 0).toBeGreaterThan(stopsBeforeReplace);
    expect(firstHornOsc?.stoppedAt).toBeCloseTo(mockCtx.currentTime + 0.006, 5);
    expect(firstHornOsc?.disconnectCount ?? 0).toBe(0);
    mockCtx.advanceTime(0.007);
    expect(engine.getTelemetry().activeVoices).toBe(1);
    expect(firstHornOsc?.disconnectCount ?? 0).toBeGreaterThanOrEqual(1);

    // Muted engine skips boss_warning allocation completely.
    mockCtx.triggerAllEnded();
    mockCtx.advanceTime(1.5);
    engine.setMuted(true);
    const mutedNodes = mockCtx.totalVoiceNodeCount();
    expect(engine.playBossWarningHorn()).toBe(false);
    engine.consumeSimEvents([{ type: 'boss_warning', tick: 350, tide: 5 }]);
    expect(mockCtx.totalVoiceNodeCount()).toBe(mutedNodes);
    engine.setMuted(false);

    // Render failure rollback does not poison boss_warning cooldown.
    mockCtx.advanceTime(1.5);
    mockCtx.failNextOscillator = true;
    expect(engine.playBossWarningHorn()).toBe(false);
    expect(engine.playBossWarningHorn()).toBe(true);

    // Priority 4 preemption cuts through saturated 16-voice combat cap.
    mockCtx.triggerAllEnded();
    mockCtx.advanceTime(1.5);
    // Batch 0: 3 long-duration voices (exp >= 0.190s).
    expect(engine.playFire('ridgebreaker')).toBe(true);
    expect(engine.playFire('mawbore')).toBe(true);
    expect(engine.playFire('tidereel')).toBe(true);
    // Batch 1 (+82ms): 6 voices (all exp >= 0.192s).
    mockCtx.advanceTime(0.082);
    expect(engine.playFire('ridgebreaker')).toBe(true);
    expect(engine.playFire('tidereel')).toBe(true);
    expect(engine.playFire('mawbore')).toBe(true);
    expect(engine.playFire('ashlance')).toBe(true);
    expect(engine.playFire('cinderlob')).toBe(true);
    expect(engine.playHit({ isCrit: false, armorMitigated: true })).toBe(true);
    // Batch 2 (+164ms): 7 voices -> exact 16 active voices.
    mockCtx.advanceTime(0.082);
    expect(engine.playFire('ridgebreaker')).toBe(true);
    expect(engine.playFire('tidereel')).toBe(true);
    expect(engine.playFire('mawbore')).toBe(true);
    expect(engine.playFire('ashlance')).toBe(true);
    expect(engine.playFire('cinderlob')).toBe(true);
    expect(engine.playHit({ isCrit: false, armorMitigated: true })).toBe(true);
    expect(engine.playHit({ isCrit: false, armorMitigated: false })).toBe(true);
    expect(engine.getTelemetry().activeVoices).toBe(MAX_VOICES);
    expect(engine.playBossWarningHorn()).toBe(true);
    expect(engine.getTelemetry().activeVoices).toBe(MAX_VOICES);

    assertExponentialRampIronLaw(mockCtx.allParamOps);
    for (const gainNode of mockCtx.gains.slice(2)) {
      assertVoiceGainTailHygiene(gainNode);
    }
  });

  it('synthesizes weighty metallic boss_phase_change audio with distinct Form 3 rising molten hum', () => {
    const mockCtx = new MockAudioContext();
    const engine = new ProceduralSoundEngine({
      contextFactory: () => mockCtx,
      seed: 606,
    });
    engine.unlock();
    mockCtx.advanceTime(1.0);

    // Form 2 transition: deep sub drop + armored growl + metallic armor-shear clang + white crunch + pink rumble.
    const f2OscStart = mockCtx.oscillators.length;
    const f2BufStart = mockCtx.bufferSources.length;
    const f2FltStart = mockCtx.filters.length;

    engine.consumeSimEvents([
      {
        type: 'boss_phase_change',
        tick: 400,
        targetId: 200,
        kind: 'tidebringer-ironspine',
        name: '铁脊执潮者',
        fromForm: 1,
        toForm: 2,
        phaseName: '裂脊召潮',
        shieldGranted: 0,
      },
    ]);

    const f2Oscs = mockCtx.oscillators.slice(f2OscStart);
    const f2Bufs = mockCtx.bufferSources.slice(f2BufStart);
    const f2Filters = mockCtx.filters.slice(f2FltStart);

    expect(f2Oscs.length).toBe(4);
    expect(f2Bufs.length).toBe(2);
    expect(f2Bufs[0]?.buffer).toBe(mockCtx.buffers[0]); // white armor-shear crunch
    expect(f2Bufs[1]?.buffer).toBe(mockCtx.buffers[1]); // pink low armor rumble

    // Deep pitch-drop sub impact (84 Hz -> 30 Hz).
    const f2Sub = f2Oscs[0];
    expect(f2Sub?.type).toBe('sine');
    expect(f2Sub?.frequency.ops[0]?.value).toBeCloseTo(84, 3);
    expect(f2Sub?.frequency.ops[1]?.value).toBeCloseTo(30, 3);

    // Metallic armor-shear filters include bandpass clang + highpass steel ring.
    expect(f2Filters.some((f) => f.type === 'bandpass' && f.Q.value >= 3.0)).toBe(true);
    expect(f2Filters.some((f) => f.type === 'highpass')).toBe(true);

    // Form 2 has no upward-rising molten hum oscillators.
    const f2RisingOscs = f2Oscs.filter((osc) => {
      const start = osc.frequency.ops[0]?.value ?? 0;
      const end = osc.frequency.ops[1]?.value ?? start;
      return end > start;
    });
    expect(f2RisingOscs.length).toBe(0);

    // Throttle prevents double-triggering within 120ms.
    mockCtx.advanceTime(0.06);
    expect(engine.playBossPhaseChange(3)).toBe(false);

    // Form 3 transition: includes all Form 2 impact/shear layers PLUS 2 rising molten hum oscillators.
    mockCtx.triggerAllEnded();
    mockCtx.advanceTime(0.2);
    const f3OscStart = mockCtx.oscillators.length;
    const f3BufStart = mockCtx.bufferSources.length;

    engine.consumeSimEvents([
      {
        type: 'boss_phase_change',
        tick: 520,
        targetId: 200,
        kind: 'tidebringer-ironspine',
        name: '铁脊执潮者',
        fromForm: 2,
        toForm: 3,
        phaseName: '熔脊狂潮',
        shieldGranted: 0,
      },
    ]);

    const f3Oscs = mockCtx.oscillators.slice(f3OscStart);
    const f3Bufs = mockCtx.bufferSources.slice(f3BufStart);
    expect(f3Oscs.length).toBe(6);
    expect(f3Bufs.length).toBe(2);

    const f3RisingOscs = f3Oscs.filter((osc) => {
      const start = osc.frequency.ops[0]?.value ?? 0;
      const end = osc.frequency.ops[1]?.value ?? start;
      return end > start;
    });
    expect(f3RisingOscs.length).toBe(2);
    expect(f3RisingOscs[0]?.frequency.ops[0]?.value).toBeCloseTo(74, 3);
    expect(f3RisingOscs[0]?.frequency.ops[1]?.value).toBeCloseTo(148, 3);
    expect(f3RisingOscs[1]?.frequency.ops[0]?.value).toBeCloseTo(111, 3);
    expect(f3RisingOscs[1]?.frequency.ops[1]?.value).toBeCloseTo(222, 3);

    // Form 3 total voice span exceeds Form 2 due to the rising molten hum tail.
    const f2MaxEnd = Math.max(...f2Oscs.map((o) => (o.stoppedAt ?? 0) - (f2Sub?.startedAt ?? 0)));
    const f3BaseTime = f3Oscs[0]?.startedAt ?? 0;
    const f3MaxEnd = Math.max(...f3Oscs.map((o) => (o.stoppedAt ?? 0) - f3BaseTime));
    expect(f3MaxEnd).toBeGreaterThan(f2MaxEnd + 0.15);

    // Non-finite form index safely degrades to Form 2 without throwing.
    mockCtx.triggerAllEnded();
    mockCtx.advanceTime(0.3);
    expect(engine.playBossPhaseChange(Number.NaN)).toBe(true);

    assertExponentialRampIronLaw(mockCtx.allParamOps);
    for (const gainNode of mockCtx.gains.slice(2)) {
      const ops = gainNode.gain.ops;
      const last = ops[ops.length - 1];
      const prev = ops[ops.length - 2];
      expect(prev?.op).toBe('exponentialRampToValueAtTime');
      expect(last?.op).toBe('linearRampToValueAtTime');
      expect(last?.value).toBe(0);
      if (last && prev) {
        expect(last.time - prev.time).toBeCloseTo(0.005, 5);
      }
    }
  });

  it('synthesizes colossal boss death detonation with sub-bass drop, secondary blast crack, and metallic debris clatter cleanly gain-capped', () => {
    const headlessEngine = new ProceduralSoundEngine();
    expect(headlessEngine.playBossDeathExplosion()).toBe(false);

    const mockCtx = new MockAudioContext();
    const engine = new ProceduralSoundEngine({
      contextFactory: () => mockCtx,
      seed: 707,
    });
    engine.unlock();
    mockCtx.advanceTime(2.0);

    // Direct playBossDeathExplosion() verification.
    const oscStart = mockCtx.oscillators.length;
    const bufStart = mockCtx.bufferSources.length;
    const fltStart = mockCtx.filters.length;
    const gainStart = mockCtx.gains.length;

    expect(engine.playBossDeathExplosion()).toBe(true);

    const oscs = mockCtx.oscillators.slice(oscStart);
    const bufs = mockCtx.bufferSources.slice(bufStart);
    const filters = mockCtx.filters.slice(fltStart);
    const gains = mockCtx.gains.slice(gainStart);
    const baseTime = 2.0;

    expect(oscs.length).toBe(6);
    expect(bufs.length).toBe(3);

    // Primary heavy sub-bass drop: 68 Hz -> 26 Hz sine.
    const subDrop = oscs[0];
    expect(subDrop?.type).toBe('sine');
    expect(subDrop?.startedAt).toBeCloseTo(baseTime, 5);
    expect(subDrop?.frequency.ops[0]?.value).toBeCloseTo(68, 3);
    expect(subDrop?.frequency.ops[1]?.value).toBeCloseTo(26, 3);

    // Broadband explosion rumble burst (pink lowpass) + initial white detonation crack.
    expect(bufs[0]?.buffer).toBe(mockCtx.buffers[1]); // pink
    expect(bufs[0]?.startedAt).toBeCloseTo(baseTime, 5);
    expect((bufs[0]?.stoppedAt ?? 0) - baseTime).toBeGreaterThan(0.55);
    expect(bufs[1]?.buffer).toBe(mockCtx.buffers[0]); // white

    // Staggered secondary blast crack at +140ms (osc punch + white noise crack).
    const secondaryOsc = oscs[2];
    const secondaryNoise = bufs[2];
    expect((secondaryOsc?.startedAt ?? 0) - baseTime).toBeCloseTo(0.14, 4);
    expect((secondaryNoise?.startedAt ?? 0) - baseTime).toBeCloseTo(0.14, 4);
    expect(secondaryNoise?.buffer).toBe(mockCtx.buffers[0]);

    // Brief metallic debris clatter transients at +260ms..+480ms routed through high-pass filters.
    const clatterOscs = oscs.slice(3, 6);
    expect(clatterOscs.length).toBe(3);
    for (const clink of clatterOscs) {
      const offsetSec = (clink.startedAt ?? 0) - baseTime;
      const durSec = (clink.stoppedAt ?? 0) - (clink.startedAt ?? 0);
      expect(offsetSec).toBeGreaterThanOrEqual(0.26 - 1e-6);
      expect(offsetSec).toBeLessThanOrEqual(0.48 + 1e-6);
      expect(durSec).toBeLessThanOrEqual(0.11);
      const attachedFilter = clink.connections.find((node) =>
        filters.includes(node as MockBiquadFilterNode),
      ) as MockBiquadFilterNode | undefined;
      expect(attachedFilter?.type).toBe('highpass');
      expect(attachedFilter?.frequency.ops[0]?.value ?? 0).toBeGreaterThanOrEqual(1000);
    }

    // Clean gain-capping: every individual layer peak < 0.5 and simultaneous t=0 layers sum < 1.0.
    const layerPeaks = gains.map((g) => g.gain.ops[1]?.value ?? 0);
    for (const peak of layerPeaks) {
      expect(peak).toBeGreaterThan(0);
      expect(peak).toBeLessThan(0.5);
    }
    // Gains order from renderVoice: 6 tone gains [0..5], then 3 noise gains [6..8].
    // Simultaneous t=0 layers: tone[0] + noise[0] (idx 6) + noise[1] (idx 7).
    const initialSimultaneousPeak =
      (layerPeaks[0] ?? 0) + (layerPeaks[6] ?? 0) + (layerPeaks[7] ?? 0);
    expect(initialSimultaneousPeak).toBeLessThan(1.0);

    // Throttle blocks rapid duplicate boss death detonation within 180ms.
    mockCtx.advanceTime(0.1);
    expect(engine.playKill(true)).toBe(false);

    // kill SimEvent with isBoss: true routes cleanly to the same colossal boss death recipe after cooldown.
    mockCtx.triggerAllEnded();
    mockCtx.advanceTime(0.2);
    const killEventOscStart = mockCtx.oscillators.length;
    const killEventBufStart = mockCtx.bufferSources.length;
    engine.consumeSimEvents([
      {
        type: 'kill',
        tick: 900,
        targetId: 200,
        kind: 'tidebringer-ironspine',
        x: 640,
        y: 260,
        radius: 48,
        angle: -Math.PI / 2,
        overkillDamage: 40,
        isCrit: true,
        isBoss: true,
        isSplit: false,
        reward: 120,
      },
    ]);
    expect(mockCtx.oscillators.length - killEventOscStart).toBe(6);
    expect(mockCtx.bufferSources.length - killEventBufStart).toBe(3);
    expect(mockCtx.oscillators[killEventOscStart]?.frequency.ops[0]?.value).toBeCloseTo(68, 3);
    expect(mockCtx.oscillators[killEventOscStart]?.frequency.ops[1]?.value).toBeCloseTo(26, 3);

    assertExponentialRampIronLaw(mockCtx.allParamOps);
    for (const gainNode of mockCtx.gains.slice(2)) {
      const ops = gainNode.gain.ops;
      const last = ops[ops.length - 1];
      const prev = ops[ops.length - 2];
      expect(prev?.op).toBe('exponentialRampToValueAtTime');
      expect(last?.op).toBe('linearRampToValueAtTime');
      expect(last?.value).toBe(0);
      if (last && prev) {
        expect(last.time - prev.time).toBeCloseTo(0.005, 5);
      }
    }
  });

  it('synthesizes 4-tier throttle ratchet cues via playThrottleChange() and throttle_change events with monotonic pitch steps, 45ms cooldown, and mute/dispose guards', () => {
    // Headless no-op guard.
    const headlessEngine = new ProceduralSoundEngine();
    expect(() => headlessEngine.playThrottleChange(1, 0)).not.toThrow();
    expect(headlessEngine.playThrottleChange(1, 0)).toBe(false);
    const sampleEvent: ThrottleChangeEventLike = {
      type: 'throttle_change',
      tick: 100,
      tier: 2,
      prevTier: 1,
    };
    expect(() => headlessEngine.consumeSimEvents([sampleEvent])).not.toThrow();

    const mockCtx = new MockAudioContext();
    const engine = new ProceduralSoundEngine({
      contextFactory: () => mockCtx,
      seed: 808,
    });
    // Locked engine before unlock() produces zero voices.
    expect(engine.playThrottleChange(2, 1)).toBe(false);
    expect(mockCtx.oscillators.length).toBe(0);

    engine.unlock();
    mockCtx.advanceTime(1.0);

    // Step across all 4 tiers (0 -> 1 -> 2 -> 3): strictly monotonically ascending base pitch [380, 510, 660, 840] Hz.
    const expectedPitches = [380, 510, 660, 840] as const;
    const observedBasePitches: number[] = [];

    for (let tier = 0; tier < 4; tier += 1) {
      const oscStart = mockCtx.oscillators.length;
      const bufStart = mockCtx.bufferSources.length;
      const fltStart = mockCtx.filters.length;
      const gainStart = mockCtx.gains.length;

      const prevTier = tier > 0 ? tier - 1 : 0;
      expect(engine.playThrottleChange(tier, prevTier)).toBe(true);

      const createdOscs = mockCtx.oscillators.slice(oscStart);
      const createdBufs = mockCtx.bufferSources.slice(bufStart);
      const createdFilters = mockCtx.filters.slice(fltStart);
      const createdGains = mockCtx.gains.slice(gainStart);

      expect(createdOscs.length).toBe(1);
      expect(createdBufs.length).toBe(1);
      expect(createdBufs[0]?.buffer).toBe(mockCtx.buffers[0]); // high-passed white noise click
      expect(createdFilters[0]?.type).toBe('highpass');

      const bodyOsc = createdOscs[0];
      expect(bodyOsc?.type).toBe('triangle');
      const startHz = bodyOsc?.frequency.ops[0]?.value ?? 0;
      observedBasePitches.push(startHz);
      expect(startHz).toBeCloseTo(expectedPitches[tier] ?? 0, 3);
      expect((bodyOsc?.stoppedAt ?? 0) - (bodyOsc?.startedAt ?? 0)).toBeCloseTo(0.053, 4);

      const clickBuf = createdBufs[0];
      expect((clickBuf?.stoppedAt ?? 0) - (clickBuf?.startedAt ?? 0)).toBeCloseTo(0.027, 4);

      // Upward step glides x1.12; steady step (tier 0 -> 0) holds pitch without ramp.
      const freqRamp = bodyOsc?.frequency.ops.find(
        (op) => op.op === 'exponentialRampToValueAtTime',
      );
      if (tier > prevTier) {
        expect(freqRamp?.value ?? 0).toBeCloseTo((expectedPitches[tier] ?? 0) * 1.12, 3);
      } else {
        expect(freqRamp).toBeUndefined();
      }

      // Conservative gain cap: every layer and total combined peak <= 0.22.
      let totalPeak = 0;
      for (const g of createdGains) {
        const peak = g.gain.ops[1]?.value ?? 0;
        expect(peak).toBeGreaterThan(0);
        expect(peak).toBeLessThanOrEqual(0.22);
        totalPeak += peak;
      }
      expect(totalPeak).toBeLessThanOrEqual(0.22);

      mockCtx.triggerAllEnded();
      mockCtx.advanceTime(0.06); // > 45ms cooldown
    }

    expect(observedBasePitches).toEqual([380, 510, 660, 840]);
    for (let i = 1; i < observedBasePitches.length; i += 1) {
      expect(observedBasePitches[i] ?? 0).toBeGreaterThan(observedBasePitches[i - 1] ?? 0);
    }

    // Downward gear step (tier < prevTier) glides x0.90.
    const downOscIdx = mockCtx.oscillators.length;
    expect(engine.playThrottleChange(1, 3)).toBe(true);
    const downOsc = mockCtx.oscillators[downOscIdx];
    expect(downOsc?.frequency.ops[0]?.value).toBeCloseTo(510, 3);
    expect(downOsc?.frequency.ops[1]?.value).toBeCloseTo(510 * 0.9, 3);

    // Out-of-range / non-finite tier sanitization clamps safely to 0..3.
    mockCtx.advanceTime(0.06);
    const clampLowIdx = mockCtx.oscillators.length;
    expect(engine.playThrottleChange(-4)).toBe(true);
    expect(mockCtx.oscillators[clampLowIdx]?.frequency.ops[0]?.value).toBeCloseTo(380, 3);

    mockCtx.advanceTime(0.06);
    const clampHighIdx = mockCtx.oscillators.length;
    expect(engine.playThrottleChange(9, 2)).toBe(true);
    expect(mockCtx.oscillators[clampHighIdx]?.frequency.ops[0]?.value).toBeCloseTo(840, 3);
    expect(mockCtx.oscillators[clampHighIdx]?.frequency.ops[1]?.value).toBeCloseTo(840 * 1.12, 3);

    mockCtx.advanceTime(0.06);
    const nanIdx = mockCtx.oscillators.length;
    expect(engine.playThrottleChange(Number.NaN)).toBe(true);
    expect(mockCtx.oscillators[nanIdx]?.frequency.ops[0]?.value).toBeCloseTo(380, 3);

    // 45ms throttle cooldown blocks fast scroll spam and re-enables cleanly after 45ms.
    mockCtx.triggerAllEnded();
    mockCtx.advanceTime(0.1);
    expect(engine.playThrottleChange(2, 1)).toBe(true);
    const nodesAfterRatchet = mockCtx.totalVoiceNodeCount();
    const throttledBefore = engine.getTelemetry().throttledCount;
    mockCtx.advanceTime(0.02); // 20ms < 45ms
    expect(engine.playThrottleChange(3, 2)).toBe(false);
    mockCtx.advanceTime(0.02); // 40ms < 45ms
    expect(engine.playThrottleChange(3, 2)).toBe(false);
    expect(mockCtx.totalVoiceNodeCount()).toBe(nodesAfterRatchet);
    expect(engine.getTelemetry().throttledCount).toBe(throttledBefore + 2);
    mockCtx.advanceTime(0.006); // 46ms >= 45ms
    expect(engine.playThrottleChange(3, 2)).toBe(true);

    // consumeSimEvents dispatches throttle_change events to throttle ratchet synthesis.
    mockCtx.triggerAllEnded();
    mockCtx.advanceTime(0.1);
    const playedBeforeEvent = engine.getTelemetry().playedCount;
    const eventOscIdx = mockCtx.oscillators.length;
    const eventBufIdx = mockCtx.bufferSources.length;
    engine.consumeSimEvents([{ type: 'throttle_change', tick: 100, tier: 2, prevTier: 1 }]);
    expect(engine.getTelemetry().playedCount).toBe(playedBeforeEvent + 1);
    expect(mockCtx.oscillators.length - eventOscIdx).toBe(1);
    expect(mockCtx.bufferSources.length - eventBufIdx).toBe(1);
    expect(mockCtx.oscillators[eventOscIdx]?.frequency.ops[0]?.value).toBeCloseTo(660, 3);
    expect(mockCtx.oscillators[eventOscIdx]?.frequency.ops[1]?.value).toBeCloseTo(660 * 1.12, 3);

    // Muted engine allocates zero nodes for direct call and event dispatch.
    mockCtx.triggerAllEnded();
    mockCtx.advanceTime(0.1);
    engine.setMuted(true);
    const mutedNodes = mockCtx.totalVoiceNodeCount();
    expect(engine.playThrottleChange(3, 2)).toBe(false);
    engine.consumeSimEvents([{ type: 'throttle_change', tick: 101, tier: 1, prevTier: 2 }]);
    expect(mockCtx.totalVoiceNodeCount()).toBe(mutedNodes);
    engine.setMuted(false);

    // Disposed engine refuses further throttle ratchet playback cleanly.
    mockCtx.advanceTime(0.1);
    engine.dispose();
    const disposedNodes = mockCtx.totalVoiceNodeCount();
    expect(engine.playThrottleChange(2, 1)).toBe(false);
    engine.consumeSimEvents([{ type: 'throttle_change', tick: 102, tier: 3, prevTier: 2 }]);
    expect(mockCtx.totalVoiceNodeCount()).toBe(disposedNodes);

    assertExponentialRampIronLaw(mockCtx.allParamOps);
    for (const gainNode of mockCtx.gains.slice(2)) {
      assertVoiceGainTailHygiene(gainNode);
    }
  });

  it('synthesizes warm rising harmonic redline entry swell via playRedlineEnter() with 750ms anti-spam cooldown and mute/dispose guards', () => {
    // Headless no-op guard.
    const headlessEngine = new ProceduralSoundEngine();
    expect(() => headlessEngine.playRedlineEnter()).not.toThrow();
    expect(headlessEngine.playRedlineEnter()).toBe(false);

    const mockCtx = new MockAudioContext();
    const engine = new ProceduralSoundEngine({
      contextFactory: () => mockCtx,
      seed: 909,
    });
    expect(engine.playRedlineEnter()).toBe(false);
    expect(mockCtx.oscillators.length).toBe(0);

    engine.unlock();
    mockCtx.advanceTime(1.0);

    const oscStart = mockCtx.oscillators.length;
    const fltStart = mockCtx.filters.length;
    const gainStart = mockCtx.gains.length;
    expect(engine.playRedlineEnter()).toBe(true);

    const createdOscs = mockCtx.oscillators.slice(oscStart);
    const createdFilters = mockCtx.filters.slice(fltStart);
    const createdGains = mockCtx.gains.slice(gainStart);

    // Warm unmistakable rising turbine swell: 240->440Hz triangle (resonant lowpass 750->2100Hz Q 2.0) + 360->660Hz fifth sine, 210ms (+5ms stop pad = 0.215s).
    expect(createdOscs.length).toBe(2);
    expect(createdFilters.length).toBe(1);
    expect(createdGains.length).toBe(2);

    const osc0 = createdOscs[0];
    const osc0StartHz = osc0?.frequency.ops[0]?.value ?? 0;
    const osc0Ramp = osc0?.frequency.ops[1];
    expect(osc0?.type).toBe('triangle');
    expect(osc0StartHz).toBeCloseTo(240, 3);
    expect(osc0Ramp?.op).toBe('exponentialRampToValueAtTime');
    expect(osc0Ramp?.value).toBeCloseTo(440, 3);
    expect(osc0Ramp?.value ?? 0).toBeGreaterThan(osc0StartHz);
    expect((osc0?.stoppedAt ?? 0) - (osc0?.startedAt ?? 0)).toBeCloseTo(0.215, 4);

    const osc1 = createdOscs[1];
    const osc1StartHz = osc1?.frequency.ops[0]?.value ?? 0;
    const osc1Ramp = osc1?.frequency.ops[1];
    expect(osc1?.type).toBe('sine');
    expect(osc1StartHz).toBeCloseTo(360, 3);
    expect(osc1Ramp?.op).toBe('exponentialRampToValueAtTime');
    expect(osc1Ramp?.value).toBeCloseTo(660, 3);
    expect(osc1Ramp?.value ?? 0).toBeGreaterThan(osc1StartHz);
    expect((osc1?.stoppedAt ?? 0) - (osc1?.startedAt ?? 0)).toBeCloseTo(0.215, 4);

    // Resonant rising lowpass filter sweep on Osc 0: 750Hz -> 2100Hz, Q = 2.0.
    const swellFilter = createdFilters[0];
    expect(swellFilter?.type).toBe('lowpass');
    expect(swellFilter?.Q.value).toBeCloseTo(2.0, 4);
    const filterStartHz = swellFilter?.frequency.ops[0]?.value ?? 0;
    const filterRamp = swellFilter?.frequency.ops[1];
    expect(filterStartHz).toBeCloseTo(750, 3);
    expect(filterRamp?.op).toBe('exponentialRampToValueAtTime');
    expect(filterRamp?.value).toBeCloseTo(2100, 3);
    expect(filterRamp?.value ?? 0).toBeGreaterThan(filterStartHz);

    // Gain-capped conservatively <= 0.14 per layer and combined so gunfire is never drowned.
    let combinedPeak = 0;
    for (const g of createdGains) {
      const peak = g.gain.ops[1]?.value ?? 0;
      expect(peak).toBeGreaterThan(0);
      expect(peak).toBeLessThanOrEqual(0.14);
      combinedPeak += peak;
    }
    expect(createdGains[0]?.gain.ops[1]?.value).toBeCloseTo(0.082, 5);
    expect(createdGains[1]?.gain.ops[1]?.value).toBeCloseTo(0.056, 5);
    expect(combinedPeak).toBeCloseTo(0.138, 5);
    expect(combinedPeak).toBeLessThanOrEqual(0.14);

    // 750ms anti-spam cooldown blocks hovering around the 70% boundary and re-enables after 750ms.
    const nodesAfterCue = mockCtx.totalVoiceNodeCount();
    const throttledBefore = engine.getTelemetry().throttledCount;
    const playedBefore = engine.getTelemetry().playedCount;

    mockCtx.advanceTime(0.15); // 150ms
    expect(engine.playRedlineEnter()).toBe(false);
    mockCtx.advanceTime(0.3); // 450ms
    expect(engine.playRedlineEnter()).toBe(false);
    mockCtx.advanceTime(0.29); // 740ms < 750ms
    expect(engine.playRedlineEnter()).toBe(false);

    expect(mockCtx.totalVoiceNodeCount()).toBe(nodesAfterCue);
    expect(engine.getTelemetry().playedCount).toBe(playedBefore);
    expect(engine.getTelemetry().throttledCount).toBe(throttledBefore + 3);

    // Advancing past 750ms (755ms total) re-enables cleanly.
    mockCtx.triggerAllEnded();
    mockCtx.advanceTime(0.015); // 755ms >= 750ms
    expect(engine.playRedlineEnter()).toBe(true);
    expect(engine.getTelemetry().playedCount).toBe(playedBefore + 1);

    // Muted and disposed guards allocate zero nodes.
    mockCtx.triggerAllEnded();
    mockCtx.advanceTime(0.8);
    engine.setMuted(true);
    const mutedNodes = mockCtx.totalVoiceNodeCount();
    expect(engine.playRedlineEnter()).toBe(false);
    expect(mockCtx.totalVoiceNodeCount()).toBe(mutedNodes);
    engine.setMuted(false);

    engine.dispose();
    const disposedNodes = mockCtx.totalVoiceNodeCount();
    expect(engine.playRedlineEnter()).toBe(false);
    expect(mockCtx.totalVoiceNodeCount()).toBe(disposedNodes);

    assertExponentialRampIronLaw(mockCtx.allParamOps);
    for (const gainNode of mockCtx.gains.slice(2)) {
      const ops = gainNode.gain.ops;
      const last = ops[ops.length - 1];
      const prev = ops[ops.length - 2];
      expect(prev?.op).toBe('exponentialRampToValueAtTime');
      expect(last?.op).toBe('linearRampToValueAtTime');
      expect(last?.value).toBe(0);
      if (last && prev) {
        expect(last.time - prev.time).toBeCloseTo(0.005, 5);
      }
    }
  });

  it('synthesizes ranged acid-spit cue via playSpitterAcidSpit() with 110ms cooldown, ramp hygiene, and locked/muted/disposed guards', () => {
    // Headless no-op guard.
    const headlessEngine = new ProceduralSoundEngine();
    expect(() => headlessEngine.playSpitterAcidSpit()).not.toThrow();
    expect(headlessEngine.playSpitterAcidSpit()).toBe(false);

    const mockCtx = new MockAudioContext();
    const engine = new ProceduralSoundEngine({
      contextFactory: () => mockCtx,
      seed: 1010,
    });
    // Locked engine before unlock() allocates zero nodes.
    expect(engine.playSpitterAcidSpit()).toBe(false);
    expect(mockCtx.oscillators.length).toBe(0);
    expect(mockCtx.bufferSources.length).toBe(0);

    engine.unlock();
    mockCtx.advanceTime(1.0);

    const oscStart = mockCtx.oscillators.length;
    const bufStart = mockCtx.bufferSources.length;
    const fltStart = mockCtx.filters.length;
    const gainStart = mockCtx.gains.length;
    expect(engine.playSpitterAcidSpit()).toBe(true);

    const createdOscs = mockCtx.oscillators.slice(oscStart);
    const createdBufs = mockCtx.bufferSources.slice(bufStart);
    const createdFilters = mockCtx.filters.slice(fltStart);
    const createdGains = mockCtx.gains.slice(gainStart);

    // Descending liquid-ember triangle chirp: 580Hz -> 240Hz, 75ms (+5ms stop pad).
    expect(createdOscs.length).toBe(1);
    const chirpOsc = createdOscs[0];
    expect(chirpOsc?.type).toBe('triangle');
    expect(chirpOsc?.frequency.ops[0]?.value).toBeCloseTo(580, 3);
    expect(chirpOsc?.frequency.ops[1]?.op).toBe('exponentialRampToValueAtTime');
    expect(chirpOsc?.frequency.ops[1]?.value).toBeCloseTo(240, 3);
    expect((chirpOsc?.stoppedAt ?? 0) - (chirpOsc?.startedAt ?? 0)).toBeCloseTo(0.08, 4);

    // Pressurized bandpass-filtered noise hiss: 1400Hz -> 520Hz, Q = 2.4, 90ms (+5ms stop pad).
    expect(createdBufs.length).toBe(1);
    const hissBuf = createdBufs[0];
    expect(hissBuf?.buffer).toBe(mockCtx.buffers[0]);
    expect((hissBuf?.stoppedAt ?? 0) - (hissBuf?.startedAt ?? 0)).toBeCloseTo(0.095, 4);

    expect(createdFilters.length).toBe(1);
    const hissFilter = createdFilters[0];
    expect(hissFilter?.type).toBe('bandpass');
    expect(hissFilter?.Q.value).toBeCloseTo(2.4, 4);
    expect(hissFilter?.frequency.ops[0]?.value).toBeCloseTo(1400, 3);
    expect(hissFilter?.frequency.ops[1]?.op).toBe('exponentialRampToValueAtTime');
    expect(hissFilter?.frequency.ops[1]?.value).toBeCloseTo(520, 3);

    // Gain peaks: 0.065 tone + 0.095 hiss = 0.16 <= 0.18.
    expect(createdGains.length).toBe(2);
    const tonePeak = createdGains[0]?.gain.ops[1]?.value ?? 0;
    const hissPeak = createdGains[1]?.gain.ops[1]?.value ?? 0;
    expect(tonePeak).toBeCloseTo(0.065, 5);
    expect(hissPeak).toBeCloseTo(0.095, 5);
    expect(tonePeak + hissPeak).toBeLessThanOrEqual(0.18);

    // 110ms cooldown blocks rapid spam and allocates zero new nodes.
    const nodesAfterFirst = mockCtx.totalVoiceNodeCount();
    const throttledBefore = engine.getTelemetry().throttledCount;
    const playedBefore = engine.getTelemetry().playedCount;

    mockCtx.advanceTime(0.04); // 40ms < 110ms
    expect(engine.playSpitterAcidSpit()).toBe(false);
    mockCtx.advanceTime(0.065); // 105ms < 110ms
    expect(engine.playSpitterAcidSpit()).toBe(false);

    expect(mockCtx.totalVoiceNodeCount()).toBe(nodesAfterFirst);
    expect(engine.getTelemetry().playedCount).toBe(playedBefore);
    expect(engine.getTelemetry().throttledCount).toBe(throttledBefore + 2);

    // Passing 110ms (112ms total, prior voice still live before 115ms expiry) re-enables and replaces single voice cleanly.
    const stopsBeforeReplace = hissBuf?.stopCalls ?? 0;
    mockCtx.advanceTime(0.007); // 112ms >= 110ms
    expect(engine.playSpitterAcidSpit()).toBe(true);
    expect(engine.getTelemetry().playedCount).toBe(playedBefore + 1);
    expect(engine.getTelemetry().activeVoices).toBe(1);
    expect(hissBuf?.stopCalls ?? 0).toBeGreaterThan(stopsBeforeReplace);
    expect(hissBuf?.stoppedAt ?? Number.POSITIVE_INFINITY).toBeLessThanOrEqual(
      mockCtx.currentTime + 0.006,
    );
    expect(hissBuf?.disconnectCount ?? 0).toBe(0);
    mockCtx.advanceTime(0.007);
    expect(engine.getTelemetry().activeVoices).toBe(1);
    expect(hissBuf?.disconnectCount ?? 0).toBeGreaterThanOrEqual(1);

    // Voice-budget guard: cannot preempt higher-priority active voice under saturated budget.
    const budgetCtx = new MockAudioContext();
    const budgetEngine = new ProceduralSoundEngine({
      contextFactory: () => budgetCtx,
      maxVoices: 1,
      seed: 1011,
    });
    budgetEngine.unlock();
    budgetCtx.advanceTime(1.0);
    expect(budgetEngine.playOverheat(true)).toBe(true); // priority 3 occupies sole voice
    expect(budgetEngine.playSpitterAcidSpit()).toBe(false); // priority 2 blocked by voice cap
    expect(budgetEngine.getTelemetry().throttledCount).toBe(1);

    // Muted and disposed guards allocate zero nodes.
    mockCtx.triggerAllEnded();
    mockCtx.advanceTime(0.2);
    engine.setMuted(true);
    const mutedNodes = mockCtx.totalVoiceNodeCount();
    expect(engine.playSpitterAcidSpit()).toBe(false);
    expect(mockCtx.totalVoiceNodeCount()).toBe(mutedNodes);
    engine.setMuted(false);

    engine.dispose();
    const disposedNodes = mockCtx.totalVoiceNodeCount();
    expect(engine.playSpitterAcidSpit()).toBe(false);
    expect(mockCtx.totalVoiceNodeCount()).toBe(disposedNodes);

    assertExponentialRampIronLaw(mockCtx.allParamOps);
    for (const gainNode of mockCtx.gains.slice(2)) {
      assertVoiceGainTailHygiene(gainNode);
    }
  });

  it('synthesizes biological pod rupture cue via playSplitterRupture() with 90ms cooldown, ramp hygiene, and locked/muted/disposed guards', () => {
    // Headless no-op guard.
    const headlessEngine = new ProceduralSoundEngine();
    expect(() => headlessEngine.playSplitterRupture()).not.toThrow();
    expect(headlessEngine.playSplitterRupture()).toBe(false);

    const mockCtx = new MockAudioContext();
    const engine = new ProceduralSoundEngine({
      contextFactory: () => mockCtx,
      seed: 1111,
    });
    // Locked engine before unlock() allocates zero nodes.
    expect(engine.playSplitterRupture()).toBe(false);
    expect(mockCtx.oscillators.length).toBe(0);
    expect(mockCtx.bufferSources.length).toBe(0);

    engine.unlock();
    mockCtx.advanceTime(1.0);

    const oscStart = mockCtx.oscillators.length;
    const bufStart = mockCtx.bufferSources.length;
    const fltStart = mockCtx.filters.length;
    const gainStart = mockCtx.gains.length;
    expect(engine.playSplitterRupture()).toBe(true);

    const createdOscs = mockCtx.oscillators.slice(oscStart);
    const createdBufs = mockCtx.bufferSources.slice(bufStart);
    const createdFilters = mockCtx.filters.slice(fltStart);
    const createdGains = mockCtx.gains.slice(gainStart);

    // Short low-mid carapace pop: 240Hz -> 130Hz triangle, 55ms (+5ms stop pad).
    expect(createdOscs.length).toBe(1);
    const popOsc = createdOscs[0];
    expect(popOsc?.type).toBe('triangle');
    expect(popOsc?.frequency.ops[0]?.value).toBeCloseTo(240, 3);
    expect(popOsc?.frequency.ops[1]?.op).toBe('exponentialRampToValueAtTime');
    expect(popOsc?.frequency.ops[1]?.value).toBeCloseTo(130, 3);
    expect((popOsc?.stoppedAt ?? 0) - (popOsc?.startedAt ?? 0)).toBeCloseTo(0.06, 4);

    // Crisp high-passed spore crackle burst: 1900Hz, 70ms (+5ms stop pad).
    expect(createdBufs.length).toBe(1);
    const crackleBuf = createdBufs[0];
    expect(crackleBuf?.buffer).toBe(mockCtx.buffers[0]);
    expect((crackleBuf?.stoppedAt ?? 0) - (crackleBuf?.startedAt ?? 0)).toBeCloseTo(0.075, 4);

    expect(createdFilters.length).toBe(1);
    const crackleFilter = createdFilters[0];
    expect(crackleFilter?.type).toBe('highpass');
    expect(crackleFilter?.frequency.ops[0]?.value).toBeCloseTo(1900, 3);

    // Gain peaks: 0.085 carapace pop + 0.075 spore crackle = 0.16 <= 0.18.
    expect(createdGains.length).toBe(2);
    const popPeak = createdGains[0]?.gain.ops[1]?.value ?? 0;
    const cracklePeak = createdGains[1]?.gain.ops[1]?.value ?? 0;
    expect(popPeak).toBeCloseTo(0.085, 5);
    expect(cracklePeak).toBeCloseTo(0.075, 5);
    expect(popPeak + cracklePeak).toBeLessThanOrEqual(0.18);

    // 90ms cooldown blocks rapid spam and allocates zero new nodes.
    const nodesAfterFirst = mockCtx.totalVoiceNodeCount();
    const throttledBefore = engine.getTelemetry().throttledCount;
    const playedBefore = engine.getTelemetry().playedCount;

    mockCtx.advanceTime(0.03); // 30ms < 90ms
    expect(engine.playSplitterRupture()).toBe(false);
    mockCtx.advanceTime(0.055); // 85ms < 90ms
    expect(engine.playSplitterRupture()).toBe(false);

    expect(mockCtx.totalVoiceNodeCount()).toBe(nodesAfterFirst);
    expect(engine.getTelemetry().playedCount).toBe(playedBefore);
    expect(engine.getTelemetry().throttledCount).toBe(throttledBefore + 2);

    // Passing 90ms (92ms total, prior voice still live before 95ms expiry) re-enables and replaces single voice cleanly.
    const stopsBeforeReplace = crackleBuf?.stopCalls ?? 0;
    mockCtx.advanceTime(0.007); // 92ms >= 90ms
    expect(engine.playSplitterRupture()).toBe(true);
    expect(engine.getTelemetry().playedCount).toBe(playedBefore + 1);
    expect(engine.getTelemetry().activeVoices).toBe(1);
    expect(crackleBuf?.stopCalls ?? 0).toBeGreaterThan(stopsBeforeReplace);
    expect(crackleBuf?.stoppedAt ?? Number.POSITIVE_INFINITY).toBeLessThanOrEqual(
      mockCtx.currentTime + 0.006,
    );
    expect(crackleBuf?.disconnectCount ?? 0).toBe(0);
    mockCtx.advanceTime(0.007);
    expect(engine.getTelemetry().activeVoices).toBe(1);
    expect(crackleBuf?.disconnectCount ?? 0).toBeGreaterThanOrEqual(1);

    // Voice-budget guard: cannot preempt higher-priority active voice under saturated budget.
    const budgetCtx = new MockAudioContext();
    const budgetEngine = new ProceduralSoundEngine({
      contextFactory: () => budgetCtx,
      maxVoices: 1,
      seed: 1112,
    });
    budgetEngine.unlock();
    budgetCtx.advanceTime(1.0);
    expect(budgetEngine.playOverheat(true)).toBe(true); // priority 3 occupies sole voice
    expect(budgetEngine.playSplitterRupture()).toBe(false); // priority 2 blocked by voice cap
    expect(budgetEngine.getTelemetry().throttledCount).toBe(1);

    // Muted and disposed guards allocate zero nodes.
    mockCtx.triggerAllEnded();
    mockCtx.advanceTime(0.2);
    engine.setMuted(true);
    const mutedNodes = mockCtx.totalVoiceNodeCount();
    expect(engine.playSplitterRupture()).toBe(false);
    expect(mockCtx.totalVoiceNodeCount()).toBe(mutedNodes);
    engine.setMuted(false);

    engine.dispose();
    const disposedNodes = mockCtx.totalVoiceNodeCount();
    expect(engine.playSplitterRupture()).toBe(false);
    expect(mockCtx.totalVoiceNodeCount()).toBe(disposedNodes);

    assertExponentialRampIronLaw(mockCtx.allParamOps);
    for (const gainNode of mockCtx.gains.slice(2)) {
      assertVoiceGainTailHygiene(gainNode);
    }
  });

  it('synthesizes tight double-tick imminent-overheat cue via playRedlineWarnPulse() with 900ms anti-spam cooldown, <=0.12 gain cap, and mute/dispose guards', () => {
    expect(REDLINE_WARN_COOLDOWN_MS).toBe(900);

    // Headless no-op guard.
    const headlessEngine = new ProceduralSoundEngine();
    expect(() => headlessEngine.playRedlineWarnPulse()).not.toThrow();
    expect(headlessEngine.playRedlineWarnPulse()).toBe(false);

    const mockCtx = new MockAudioContext();
    const engine = new ProceduralSoundEngine({
      contextFactory: () => mockCtx,
      seed: 1212,
    });
    // Locked engine before unlock() allocates zero nodes.
    expect(engine.playRedlineWarnPulse()).toBe(false);
    expect(mockCtx.oscillators.length).toBe(0);

    engine.unlock();
    mockCtx.advanceTime(1.0);

    const oscStart = mockCtx.oscillators.length;
    const fltStart = mockCtx.filters.length;
    const gainStart = mockCtx.gains.length;
    expect(engine.playRedlineWarnPulse()).toBe(true);

    const createdOscs = mockCtx.oscillators.slice(oscStart);
    const createdFilters = mockCtx.filters.slice(fltStart);
    const createdGains = mockCtx.gains.slice(gainStart);

    // Tight double metallic tick / crisp rising thermal chirp (distinct from 330/495Hz redline enter & steam overheat).
    expect(createdOscs.length).toBe(2);
    expect(createdFilters.length).toBe(2);
    expect(createdGains.length).toBe(2);

    const tick1 = createdOscs[0];
    const tick2 = createdOscs[1];
    expect(tick1?.type).toBe('triangle');
    expect(tick1?.frequency.ops[0]?.value).toBeCloseTo(1180, 3);
    expect(tick1?.frequency.ops[1]?.op).toBe('exponentialRampToValueAtTime');
    expect(tick1?.frequency.ops[1]?.value).toBeCloseTo(1420, 3);
    expect(tick1?.startedAt).toBeCloseTo(1.0, 5);
    expect((tick1?.stoppedAt ?? 0) - (tick1?.startedAt ?? 0)).toBeCloseTo(0.041, 4);

    expect(tick2?.type).toBe('triangle');
    expect(tick2?.frequency.ops[0]?.value).toBeCloseTo(1360, 3);
    expect(tick2?.frequency.ops[1]?.op).toBe('exponentialRampToValueAtTime');
    expect(tick2?.frequency.ops[1]?.value).toBeCloseTo(1680, 3);
    expect((tick2?.startedAt ?? 0) - (tick1?.startedAt ?? 0)).toBeCloseTo(0.058, 5);
    expect((tick2?.stoppedAt ?? 0) - (tick2?.startedAt ?? 0)).toBeCloseTo(0.047, 4);

    expect(createdFilters[0]?.type).toBe('bandpass');
    expect(createdFilters[1]?.type).toBe('bandpass');

    // Non-fatiguing combined peak gain strictly <= 0.12 across all layers.
    let combinedPeak = 0;
    for (const g of createdGains) {
      const peak = g.gain.ops[1]?.value ?? 0;
      expect(peak).toBeGreaterThan(0);
      expect(peak).toBeLessThanOrEqual(0.12);
      combinedPeak += peak;
    }
    expect(combinedPeak).toBeLessThanOrEqual(0.12);

    // Strict >= 900ms anti-spam cooldown prevents oscillation chatter around 89%-91%.
    const nodesAfterCue = mockCtx.totalVoiceNodeCount();
    const throttledBefore = engine.getTelemetry().throttledCount;
    const playedBefore = engine.getTelemetry().playedCount;

    mockCtx.advanceTime(0.12); // 120ms < 900ms
    expect(engine.playRedlineWarnPulse()).toBe(false);
    mockCtx.advanceTime(0.38); // 500ms < 900ms
    expect(engine.playRedlineWarnPulse()).toBe(false);
    mockCtx.advanceTime(0.39); // 890ms < 900ms
    expect(engine.playRedlineWarnPulse()).toBe(false);

    expect(mockCtx.totalVoiceNodeCount()).toBe(nodesAfterCue);
    expect(engine.getTelemetry().playedCount).toBe(playedBefore);
    expect(engine.getTelemetry().throttledCount).toBe(throttledBefore + 3);

    // Independent throttle key: playRedlineEnter() is not blocked by warn pulse cooldown.
    expect(engine.playRedlineEnter()).toBe(true);
    const playedAfterEnter = engine.getTelemetry().playedCount;

    // Advancing past 900ms (905ms total since first warn) re-enables cleanly.
    mockCtx.triggerAllEnded();
    mockCtx.advanceTime(0.015); // 905ms >= 900ms
    expect(engine.playRedlineWarnPulse()).toBe(true);
    expect(engine.getTelemetry().playedCount).toBe(playedAfterEnter + 1);

    // Priority 2 voice-budget guard: cannot preempt priority 3 overheat, can preempt priority 1 gunfire.
    const budgetCtx = new MockAudioContext();
    const budgetEngine = new ProceduralSoundEngine({
      contextFactory: () => budgetCtx,
      maxVoices: 1,
      seed: 1213,
    });
    budgetEngine.unlock();
    budgetCtx.advanceTime(1.0);
    expect(budgetEngine.playOverheat(true)).toBe(true); // priority 3 occupies sole voice
    expect(budgetEngine.playRedlineWarnPulse()).toBe(false); // priority 2 blocked by cap
    expect(budgetEngine.getTelemetry().throttledCount).toBe(1);

    budgetCtx.triggerAllEnded();
    budgetCtx.advanceTime(1.0);
    expect(budgetEngine.playFire('autocannon', 0.92)).toBe(true); // priority 1 occupies sole voice
    expect(budgetEngine.playRedlineWarnPulse()).toBe(true); // priority 2 preempts priority 1 cleanly

    // Mute and dispose guards allocate zero nodes.
    mockCtx.triggerAllEnded();
    mockCtx.advanceTime(1.0);
    engine.setMuted(true);
    const mutedNodes = mockCtx.totalVoiceNodeCount();
    expect(engine.playRedlineWarnPulse()).toBe(false);
    expect(mockCtx.totalVoiceNodeCount()).toBe(mutedNodes);
    engine.setMuted(false);

    engine.dispose();
    const disposedNodes = mockCtx.totalVoiceNodeCount();
    expect(engine.playRedlineWarnPulse()).toBe(false);
    expect(mockCtx.totalVoiceNodeCount()).toBe(disposedNodes);

    // Clickless exponential ramp to 0.0001 + 5ms linear tail to exact 0.
    assertExponentialRampIronLaw(mockCtx.allParamOps);
    for (const gainNode of mockCtx.gains.slice(2)) {
      const ops = gainNode.gain.ops;
      const last = ops[ops.length - 1];
      const prev = ops[ops.length - 2];
      expect(prev?.op).toBe('exponentialRampToValueAtTime');
      expect(prev?.value).toBeGreaterThanOrEqual(0.0001);
      expect(last?.op).toBe('linearRampToValueAtTime');
      expect(last?.value).toBe(0);
      if (last && prev) {
        expect(last.time - prev.time).toBeCloseTo(0.005, 5);
      }
    }
  });

  it('synthesizes passive and kill-vent pneumatic cues via playHeatVent() with 260ms anti-spam cooldown, <=0.09 gain cap, independent throttle key, and headless/locked/muted/disposed guards', () => {
    expect(HEAT_VENT_COOLDOWN_MS).toBe(260);

    // Headless no-op guard.
    const headlessEngine = new ProceduralSoundEngine();
    expect(() => headlessEngine.playHeatVent()).not.toThrow();
    expect(headlessEngine.playHeatVent()).toBe(false);
    expect(() => headlessEngine.playHeatVent(false)).not.toThrow();
    expect(headlessEngine.playHeatVent(false)).toBe(false);
    expect(() => headlessEngine.playHeatVent(true)).not.toThrow();
    expect(headlessEngine.playHeatVent(true)).toBe(false);

    const mockCtx = new MockAudioContext();
    const engine = new ProceduralSoundEngine({
      contextFactory: () => mockCtx,
      seed: 1313,
    });
    // Locked engine before unlock() allocates zero nodes.
    expect(engine.playHeatVent(false)).toBe(false);
    expect(engine.playHeatVent(true)).toBe(false);
    expect(mockCtx.oscillators.length).toBe(0);
    expect(mockCtx.bufferSources.length).toBe(0);
    expect(mockCtx.filters.length).toBe(0);

    engine.unlock();
    mockCtx.advanceTime(1.0);

    // Passive [Space] heat vent (isKillVent = false).
    const passiveOscStart = mockCtx.oscillators.length;
    const passiveBufStart = mockCtx.bufferSources.length;
    const passiveFltStart = mockCtx.filters.length;
    const passiveGainStart = mockCtx.gains.length;
    expect(engine.playHeatVent(false)).toBe(true);

    const passiveOscs = mockCtx.oscillators.slice(passiveOscStart);
    const passiveBufs = mockCtx.bufferSources.slice(passiveBufStart);
    const passiveFilters = mockCtx.filters.slice(passiveFltStart);
    const passiveGains = mockCtx.gains.slice(passiveGainStart);

    expect(passiveOscs.length).toBe(1);
    expect(passiveBufs.length).toBe(1);
    expect(passiveFilters.length).toBe(1);
    expect(passiveGains.length).toBe(2);

    const passiveValveOsc = passiveOscs[0];
    expect(passiveValveOsc?.type).toBe('triangle');
    const passiveValveStartHz = passiveValveOsc?.frequency.ops[0]?.value ?? 0;
    expect(passiveValveStartHz).toBeCloseTo(1720, 3);
    expect(passiveValveOsc?.frequency.ops[1]?.op).toBe('exponentialRampToValueAtTime');
    expect(passiveValveOsc?.frequency.ops[1]?.value).toBeCloseTo(1120, 3);
    expect((passiveValveOsc?.stoppedAt ?? 0) - (passiveValveOsc?.startedAt ?? 0)).toBeCloseTo(
      0.029,
      4,
    );

    const passiveHissBuf = passiveBufs[0];
    expect(passiveHissBuf?.buffer).toBe(mockCtx.buffers[0]);
    const passiveHissDurSec = (passiveHissBuf?.stoppedAt ?? 0) - (passiveHissBuf?.startedAt ?? 0);
    expect(passiveHissDurSec).toBeCloseTo(0.077, 4); // 72ms burst + 5ms stop pad
    expect(passiveHissDurSec - 0.005).toBeGreaterThanOrEqual(0.065);
    expect(passiveHissDurSec - 0.005).toBeLessThanOrEqual(0.09);

    const passiveFilter = passiveFilters[0];
    expect(passiveFilter?.type).toBe('bandpass');
    const passiveFilterStartHz = passiveFilter?.frequency.ops[0]?.value ?? 0;
    expect(passiveFilterStartHz).toBeCloseTo(2800, 3);
    expect(passiveFilter?.frequency.ops[1]?.op).toBe('exponentialRampToValueAtTime');
    expect(passiveFilter?.frequency.ops[1]?.value).toBeCloseTo(1350, 3);
    expect(passiveFilter?.Q.value).toBeCloseTo(2.0, 4);

    let passiveCombinedPeak = 0;
    for (const g of passiveGains) {
      const peak = g.gain.ops[1]?.value ?? 0;
      expect(peak).toBeGreaterThan(0);
      expect(peak).toBeLessThanOrEqual(0.09);
      passiveCombinedPeak += peak;
    }
    expect(passiveCombinedPeak).toBeCloseTo(0.065, 5);
    expect(passiveCombinedPeak).toBeLessThanOrEqual(0.09);

    // Strict 260ms anti-spam cooldown prevents sustained cooling chatter.
    const nodesAfterPassive = mockCtx.totalVoiceNodeCount();
    const throttledBefore = engine.getTelemetry().throttledCount;
    const playedBefore = engine.getTelemetry().playedCount;

    mockCtx.advanceTime(0.05); // 50ms < 260ms
    expect(engine.playHeatVent(false)).toBe(false);
    mockCtx.advanceTime(0.12); // 170ms < 260ms
    expect(engine.playHeatVent(true)).toBe(false);
    mockCtx.advanceTime(0.085); // 255ms < 260ms
    expect(engine.playHeatVent()).toBe(false);

    expect(mockCtx.totalVoiceNodeCount()).toBe(nodesAfterPassive);
    expect(engine.getTelemetry().playedCount).toBe(playedBefore);
    expect(engine.getTelemetry().throttledCount).toBe(throttledBefore + 3);

    // Independent throttle key: heat_vent cooldown does not block overheat, redline enter, or redline warn pulse.
    expect(engine.playOverheat(true)).toBe(true);
    expect(engine.playRedlineEnter()).toBe(true);
    expect(engine.playRedlineWarnPulse()).toBe(true);
    const playedAfterOthers = engine.getTelemetry().playedCount;

    // Advancing past 260ms (265ms total since first vent) re-enables immediately even while other thermal cues are on cooldown.
    mockCtx.triggerAllEnded();
    mockCtx.advanceTime(0.01); // 265ms >= 260ms
    const killOscStart = mockCtx.oscillators.length;
    const killBufStart = mockCtx.bufferSources.length;
    const killFltStart = mockCtx.filters.length;
    const killGainStart = mockCtx.gains.length;

    expect(engine.playHeatVent(true)).toBe(true);
    expect(engine.getTelemetry().playedCount).toBe(playedAfterOthers + 1);

    const killOscs = mockCtx.oscillators.slice(killOscStart);
    const killBufs = mockCtx.bufferSources.slice(killBufStart);
    const killFilters = mockCtx.filters.slice(killFltStart);
    const killGains = mockCtx.gains.slice(killGainStart);

    expect(killOscs.length).toBe(1);
    expect(killBufs.length).toBe(1);
    expect(killFilters.length).toBe(1);
    expect(killGains.length).toBe(2);

    // Kill-vent has a brighter valve pop & brighter bandpass steam hiss than passive vent.
    const killValveOsc = killOscs[0];
    expect(killValveOsc?.type).toBe('triangle');
    const killValveStartHz = killValveOsc?.frequency.ops[0]?.value ?? 0;
    expect(killValveStartHz).toBeCloseTo(2480, 3);
    expect(killValveStartHz).toBeGreaterThan(passiveValveStartHz);
    expect(killValveOsc?.frequency.ops[1]?.op).toBe('exponentialRampToValueAtTime');
    expect(killValveOsc?.frequency.ops[1]?.value).toBeCloseTo(1480, 3);
    expect((killValveOsc?.stoppedAt ?? 0) - (killValveOsc?.startedAt ?? 0)).toBeCloseTo(0.037, 4);

    const killHissBuf = killBufs[0];
    expect(killHissBuf?.buffer).toBe(mockCtx.buffers[0]);
    const killHissDurSec = (killHissBuf?.stoppedAt ?? 0) - (killHissBuf?.startedAt ?? 0);
    expect(killHissDurSec).toBeCloseTo(0.093, 4); // 88ms burst + 5ms stop pad
    expect(killHissDurSec - 0.005).toBeGreaterThanOrEqual(0.065);
    expect(killHissDurSec - 0.005).toBeLessThanOrEqual(0.09);

    const killFilter = killFilters[0];
    expect(killFilter?.type).toBe('bandpass');
    const killFilterStartHz = killFilter?.frequency.ops[0]?.value ?? 0;
    expect(killFilterStartHz).toBeCloseTo(3600, 3);
    expect(killFilterStartHz).toBeGreaterThan(passiveFilterStartHz);
    expect(killFilter?.frequency.ops[1]?.op).toBe('exponentialRampToValueAtTime');
    expect(killFilter?.frequency.ops[1]?.value).toBeCloseTo(1650, 3);
    expect(killFilter?.Q.value).toBeCloseTo(2.4, 4);

    let killCombinedPeak = 0;
    for (const g of killGains) {
      const peak = g.gain.ops[1]?.value ?? 0;
      expect(peak).toBeGreaterThan(0);
      expect(peak).toBeLessThanOrEqual(0.09);
      killCombinedPeak += peak;
    }
    expect(killCombinedPeak).toBeCloseTo(0.088, 5);
    expect(killCombinedPeak).toBeGreaterThan(passiveCombinedPeak);
    expect(killCombinedPeak).toBeLessThanOrEqual(0.09);

    // Transient render failure rollback does not poison heat_vent cooldown.
    mockCtx.triggerAllEnded();
    mockCtx.advanceTime(0.3);
    mockCtx.failNextOscillator = true;
    expect(engine.playHeatVent(false)).toBe(false);
    expect(engine.playHeatVent(false)).toBe(true);

    // Priority 2 voice-budget guard: cannot preempt priority 3 overheat, can preempt priority 1 gunfire.
    const budgetCtx = new MockAudioContext();
    const budgetEngine = new ProceduralSoundEngine({
      contextFactory: () => budgetCtx,
      maxVoices: 1,
      seed: 1314,
    });
    budgetEngine.unlock();
    budgetCtx.advanceTime(1.0);
    expect(budgetEngine.playOverheat(true)).toBe(true); // priority 3 occupies sole voice
    expect(budgetEngine.playHeatVent(false)).toBe(false); // priority 2 blocked by cap
    expect(budgetEngine.playHeatVent(true)).toBe(false);
    expect(budgetEngine.getTelemetry().throttledCount).toBe(2);

    budgetCtx.triggerAllEnded();
    budgetCtx.advanceTime(1.0);
    expect(budgetEngine.playFire('ashrain', 0.85)).toBe(true); // priority 1 occupies sole voice
    expect(budgetEngine.playHeatVent(false)).toBe(true); // priority 2 preempts priority 1 cleanly

    // Mute, zero masterVolume, and dispose guards allocate zero nodes.
    mockCtx.triggerAllEnded();
    mockCtx.advanceTime(0.5);
    engine.setMuted(true);
    const mutedNodes = mockCtx.totalVoiceNodeCount();
    expect(engine.playHeatVent(false)).toBe(false);
    expect(engine.playHeatVent(true)).toBe(false);
    expect(mockCtx.totalVoiceNodeCount()).toBe(mutedNodes);
    engine.setMuted(false);

    engine.setMasterVolume(0);
    const zeroVolNodes = mockCtx.totalVoiceNodeCount();
    expect(engine.playHeatVent(true)).toBe(false);
    expect(mockCtx.totalVoiceNodeCount()).toBe(zeroVolNodes);
    engine.setMasterVolume(0.8);

    engine.dispose();
    const disposedNodes = mockCtx.totalVoiceNodeCount();
    expect(engine.playHeatVent(false)).toBe(false);
    expect(engine.playHeatVent(true)).toBe(false);
    expect(mockCtx.totalVoiceNodeCount()).toBe(disposedNodes);

    // Clickless exponential ramp to 0.0001 + 5ms linear tail to exact 0.
    assertExponentialRampIronLaw(mockCtx.allParamOps);
    for (const gainNode of mockCtx.gains.slice(2)) {
      const ops = gainNode.gain.ops;
      const last = ops[ops.length - 1];
      const prev = ops[ops.length - 2];
      expect(prev?.op).toBe('exponentialRampToValueAtTime');
      expect(prev?.value).toBeGreaterThanOrEqual(0.0001);
      expect(last?.op).toBe('linearRampToValueAtTime');
      expect(last?.value).toBe(0);
      if (last && prev) {
        expect(last.time - prev.time).toBeCloseTo(0.005, 5);
      }
    }
  });

  it('synthesizes distinct, non-clipping fire audio across all 6 weapon kinds (ashrain, ridgebreaker, cinderlob, mawbore, ashlance, tidereel)', () => {
    const mockCtx = new MockAudioContext();
    const engine = new ProceduralSoundEngine({
      contextFactory: () => mockCtx,
      seed: 1414,
    });
    engine.unlock();
    mockCtx.advanceTime(1.0);

    const whiteBuffer = mockCtx.buffers[0];
    const pinkBuffer = mockCtx.buffers[1];
    expect(whiteBuffer).toBeDefined();
    expect(pinkBuffer).toBeDefined();

    const weaponIds = [
      'ashrain',
      'ridgebreaker',
      'cinderlob',
      'mawbore',
      'ashlance',
      'tidereel',
    ] as const;

    interface WeaponFireProfile {
      readonly id: (typeof weaponIds)[number];
      readonly oscShapes: readonly OscillatorType[];
      readonly oscStartHz: number;
      readonly filterType: BiquadFilterType | 'none';
      readonly filterStartHz: number;
      readonly filterRampCount: number;
      readonly noiseColor: 'white' | 'pink' | 'none';
      readonly durationMs: number;
      readonly combinedPeakGain: number;
      readonly fingerprint: string;
    }

    const profiles = new Map<(typeof weaponIds)[number], WeaponFireProfile>();

    // All 6 weapons fire back-to-back at identical timestamp without cross-throttling or erroring.
    for (const weaponId of weaponIds) {
      const oscStart = mockCtx.oscillators.length;
      const bufStart = mockCtx.bufferSources.length;
      const fltStart = mockCtx.filters.length;
      const gainStart = mockCtx.gains.length;

      expect(engine.playFire(weaponId, 0.35)).toBe(true);
      // Each weapon has its own fire:<kind> throttle slot so none blocks another.
      const createdOscs = mockCtx.oscillators.slice(oscStart);
      const createdBufs = mockCtx.bufferSources.slice(bufStart);
      const createdFilters = mockCtx.filters.slice(fltStart);
      const createdGains = mockCtx.gains.slice(gainStart);

      expect(createdOscs.length).toBeGreaterThanOrEqual(1);
      expect(createdGains.length).toBeGreaterThanOrEqual(1);

      let combinedPeakGain = 0;
      for (const g of createdGains) {
        const peak = g.gain.ops[1]?.value ?? 0;
        expect(Number.isFinite(peak)).toBe(true);
        expect(peak).toBeGreaterThan(0);
        // Individual layer stays well below 0.5 headroom before master compressor.
        expect(peak).toBeLessThan(0.5);
        combinedPeakGain += peak;
      }
      // Combined peak gain across all simultaneous layers stays cleanly non-clipping (< 0.85 < 1.0).
      expect(combinedPeakGain).toBeGreaterThan(0.1);
      expect(combinedPeakGain).toBeLessThan(0.85);

      const firstOsc = createdOscs[0];
      const oscStartHz = firstOsc?.frequency.ops[0]?.value ?? 0;
      const durationMs = Math.round(((firstOsc?.stoppedAt ?? 0) - (firstOsc?.startedAt ?? 0) - 0.005) * 1000);
      const firstFilter = createdFilters[0];
      const filterType: BiquadFilterType | 'none' = firstFilter?.type ?? 'none';
      const filterStartHz = firstFilter?.frequency.ops[0]?.value ?? 0;
      const filterRampCount =
        firstFilter?.frequency.ops.filter((op) => op.op === 'exponentialRampToValueAtTime')
          .length ?? 0;
      const noiseColor: 'white' | 'pink' | 'none' =
        createdBufs.length === 0
          ? 'none'
          : createdBufs[0]?.buffer === pinkBuffer
            ? 'pink'
            : 'white';
      const oscShapes = createdOscs.map((o) => o.type);
      const fingerprint = [
        oscShapes.join('+'),
        filterType,
        `ramps:${filterRampCount}`,
        noiseColor,
        `dur:${durationMs}`,
      ].join('|');

      profiles.set(weaponId, {
        id: weaponId,
        oscShapes,
        oscStartHz,
        filterType,
        filterStartHz,
        filterRampCount,
        noiseColor,
        durationMs,
        combinedPeakGain,
        fingerprint,
      });
    }

    // All 6 weapons must have pairwise distinct acoustic signatures.
    const uniqueFingerprints = new Set(Array.from(profiles.values(), (p) => p.fingerprint));
    expect(uniqueFingerprints.size).toBe(6);

    // Distinctness spot-checks across all 6 weapon identities.
    const ashrain = profiles.get('ashrain');
    const ridgebreaker = profiles.get('ridgebreaker');
    const cinderlob = profiles.get('cinderlob');
    const mawbore = profiles.get('mawbore');
    const ashlance = profiles.get('ashlance');
    const tidereel = profiles.get('tidereel');

    expect(ashrain?.durationMs).toBe(60);
    expect(ridgebreaker?.durationMs).toBe(220);
    expect(cinderlob?.durationMs).toBe(110);
    expect(mawbore?.durationMs).toBe(165);
    expect(ashlance?.durationMs).toBe(130);
    expect(tidereel?.durationMs).toBe(180);

    expect(ashrain?.oscShapes).toEqual(['triangle']);
    expect(ashlance?.oscShapes).toEqual(['sawtooth', 'sine']);
    expect(ashlance?.noiseColor).toBe('none');
    expect(tidereel?.noiseColor).toBe('pink');
    expect(tidereel?.filterRampCount).toBe(2);
    expect(mawbore?.filterRampCount).toBe(1);
    expect(cinderlob?.filterType).toBe('highpass');
    expect(cinderlob?.filterStartHz ?? 0).toBeGreaterThan(2800);
    expect(ridgebreaker?.filterType).toBe('bandpass');
    expect(ridgebreaker?.filterStartHz ?? 0).toBeLessThan(600);
    expect(ashlance?.oscStartHz ?? 0).toBeGreaterThan(1500);
    expect(ridgebreaker?.combinedPeakGain ?? 0).toBeGreaterThan(ashrain?.combinedPeakGain ?? 1);

    // Extreme heatRatio inputs (including edge/non-finite) via SimEvents never throw or clip.
    mockCtx.triggerAllEnded();
    mockCtx.advanceTime(0.3);
    const extremeHeats = [0, 0.72, 1.0, -0.5, 2.5, Number.NaN] as const;
    const beforeSimBatch = engine.getTelemetry().playedCount;
    for (let i = 0; i < weaponIds.length; i += 1) {
      const weaponId = weaponIds[i] ?? 'ashrain';
      const heatRatio = extremeHeats[i] ?? 0;
      expect(() =>
        engine.consumeSimEvents([
          {
            type: 'fire',
            tick: 500 + i,
            weaponId,
            muzzleX: 640,
            muzzleY: 600,
            angle: -Math.PI / 2,
            heatRatio,
          },
        ]),
      ).not.toThrow();
    }
    expect(engine.getTelemetry().playedCount - beforeSimBatch).toBe(6);

    // Strict exponential ramp iron law & 5ms anti-click tail across all 6 weapon fire renders.
    assertExponentialRampIronLaw(mockCtx.allParamOps);
    for (const gainNode of mockCtx.gains.slice(2)) {
      const ops = gainNode.gain.ops;
      const last = ops[ops.length - 1];
      const prev = ops[ops.length - 2];
      expect(prev?.op).toBe('exponentialRampToValueAtTime');
      expect(prev?.value).toBeGreaterThanOrEqual(0.0001);
      expect(last?.op).toBe('linearRampToValueAtTime');
      expect(last?.value).toBe(0);
      if (last && prev) {
        expect(last.time - prev.time).toBeCloseTo(0.005, 5);
      }
    }
  });

  it('adds resonant redline harmonic inside [70%, 90%] autocannon shots and throttles playOverheatLockedClick at 280ms', () => {
    const mockCtx = new MockAudioContext();
    const engine = new ProceduralSoundEngine({
      contextFactory: () => mockCtx,
      seed: 2026,
    });
    engine.unlock();
    mockCtx.advanceTime(1.0);

    // 1. Cold (20%) & critical (>90%) autocannon shots use 1 oscillator; redline (80%) adds 2nd resonant sine overtone
    const coldOsc0 = mockCtx.oscillators.length;
    expect(engine.playFire('autocannon', 0.2)).toBe(true);
    expect(mockCtx.oscillators.length - coldOsc0).toBe(1);
    mockCtx.triggerAllEnded();
    mockCtx.advanceTime(0.1);

    const redlineOsc0 = mockCtx.oscillators.length;
    expect(engine.playFire('autocannon', 0.8)).toBe(true);
    expect(mockCtx.oscillators.length - redlineOsc0).toBe(2);
    expect(mockCtx.oscillators[redlineOsc0 + 1]?.type).toBe('sine');
    mockCtx.triggerAllEnded();
    mockCtx.advanceTime(0.1);

    const critOsc0 = mockCtx.oscillators.length;
    expect(engine.playFire('autocannon', 0.95)).toBe(true);
    expect(mockCtx.oscillators.length - critOsc0).toBe(1);
    mockCtx.triggerAllEnded();
    mockCtx.advanceTime(0.1);

    // 1b. consumeSimEvents honors explicit pre-shot FireEvent.inRedline over post-shot heatRatio
    const overrideFalseOsc0 = mockCtx.oscillators.length;
    engine.consumeSimEvents([
      {
        type: 'fire',
        tick: 700,
        weaponId: 'autocannon',
        muzzleX: 270,
        muzzleY: 820,
        angle: -Math.PI / 2,
        heatRatio: 0.72,
        inRedline: false,
      },
    ]);
    expect(mockCtx.oscillators.length - overrideFalseOsc0).toBe(1);
    mockCtx.triggerAllEnded();
    mockCtx.advanceTime(0.1);

    const overrideTrueOsc0 = mockCtx.oscillators.length;
    engine.consumeSimEvents([
      {
        type: 'fire',
        tick: 701,
        weaponId: 'autocannon',
        muzzleX: 270,
        muzzleY: 820,
        angle: -Math.PI / 2,
        heatRatio: 0.95,
        inRedline: true,
      },
    ]);
    expect(mockCtx.oscillators.length - overrideTrueOsc0).toBe(2);
    mockCtx.triggerAllEnded();
    mockCtx.advanceTime(0.1);

    // 2. playOverheatLockedClick synthesizes dry-fire clack and obeys 280ms cooldown & mute gating
    expect(engine.playOverheatLockedClick()).toBe(true);
    mockCtx.advanceTime(0.15);
    expect(engine.playOverheatLockedClick()).toBe(false);
    mockCtx.triggerAllEnded();
    mockCtx.advanceTime(0.16);
    expect(engine.playOverheatLockedClick()).toBe(true);

    engine.setMuted(true);
    mockCtx.advanceTime(0.4);
    expect(engine.playOverheatLockedClick()).toBe(false);
    assertExponentialRampIronLaw(mockCtx.allParamOps);
  });

  it('scales playRedlineWarnPulse(heatRatio) with sharper pitch, tighter inter-tick spacing, and faster dynamic cooldown (520ms -> 280ms) from 90% to 100% heat', () => {
    const mockCtx = new MockAudioContext();
    const engine = new ProceduralSoundEngine({
      contextFactory: () => mockCtx,
      seed: 1515,
    });
    engine.unlock();
    mockCtx.advanceTime(1.0);
    // Trigger at heatRatio = 0.91 (urgency = 0.1 -> pitchScale = 1.042, offset = 0.0562s, cooldown = 496ms).
    const lowOscStart = mockCtx.oscillators.length;
    const lowFltStart = mockCtx.filters.length;
    const lowGainStart = mockCtx.gains.length;
    expect(engine.playRedlineWarnPulse(0.91)).toBe(true);

    const lowOscs = mockCtx.oscillators.slice(lowOscStart);
    const lowFilters = mockCtx.filters.slice(lowFltStart);
    const lowGains = mockCtx.gains.slice(lowGainStart);
    expect(lowOscs.length).toBe(2);
    expect(lowFilters.length).toBe(2);
    expect(lowGains.length).toBe(2);

    const lowScale = 1 + 0.1 * 0.42;
    const lowTick1Start = lowOscs[0]?.frequency.ops[0]?.value ?? 0;
    const lowTick1End = lowOscs[0]?.frequency.ops[1]?.value ?? 0;
    const lowTick2Start = lowOscs[1]?.frequency.ops[0]?.value ?? 0;
    const lowTick2End = lowOscs[1]?.frequency.ops[1]?.value ?? 0;
    const lowFilter1Hz = lowFilters[0]?.frequency.ops[0]?.value ?? 0;
    const lowFilter2Hz = lowFilters[1]?.frequency.ops[0]?.value ?? 0;
    const lowInterTickSec = (lowOscs[1]?.startedAt ?? 0) - (lowOscs[0]?.startedAt ?? 0);

    expect(lowTick1Start).toBeCloseTo(1180 * lowScale, 2);
    expect(lowTick1End).toBeCloseTo(1420 * lowScale, 2);
    expect(lowTick2Start).toBeCloseTo(1360 * lowScale, 2);
    expect(lowTick2End).toBeCloseTo(1680 * lowScale, 2);
    expect(lowFilter1Hz).toBeCloseTo(1650 * lowScale, 2);
    expect(lowFilter2Hz).toBeCloseTo(1950 * lowScale, 2);
    expect(lowInterTickSec).toBeCloseTo(0.058 - 0.1 * 0.018, 5);

    const lowCombinedPeak = lowGains.reduce((acc, g) => acc + (g.gain.ops[1]?.value ?? 0), 0);
    expect(lowCombinedPeak).toBeGreaterThan(0);
    expect(lowCombinedPeak).toBeLessThanOrEqual(0.12);

    // At 0.91, dynamic cooldown is 496ms: blocked at 490ms with zero node allocations.
    const nodesAfterLow = mockCtx.totalVoiceNodeCount();
    mockCtx.advanceTime(0.49); // 490ms < 496ms
    expect(engine.playRedlineWarnPulse(0.91)).toBe(false);
    expect(mockCtx.totalVoiceNodeCount()).toBe(nodesAfterLow);

    // Escalating heat to 0.99 at the same moment (490ms >= 304ms) fires immediately with sharper pitch & tighter spacing.
    const highOscStart = mockCtx.oscillators.length;
    const highFltStart = mockCtx.filters.length;
    const highGainStart = mockCtx.gains.length;
    expect(engine.playRedlineWarnPulse(0.99)).toBe(true);

    const highOscs = mockCtx.oscillators.slice(highOscStart);
    const highFilters = mockCtx.filters.slice(highFltStart);
    const highGains = mockCtx.gains.slice(highGainStart);
    expect(highOscs.length).toBe(2);
    expect(highFilters.length).toBe(2);
    expect(highGains.length).toBe(2);

    const highScale = 1 + 0.9 * 0.42;
    const highTick1Start = highOscs[0]?.frequency.ops[0]?.value ?? 0;
    const highTick1End = highOscs[0]?.frequency.ops[1]?.value ?? 0;
    const highTick2Start = highOscs[1]?.frequency.ops[0]?.value ?? 0;
    const highTick2End = highOscs[1]?.frequency.ops[1]?.value ?? 0;
    const highFilter1Hz = highFilters[0]?.frequency.ops[0]?.value ?? 0;
    const highFilter2Hz = highFilters[1]?.frequency.ops[0]?.value ?? 0;
    const highInterTickSec = (highOscs[1]?.startedAt ?? 0) - (highOscs[0]?.startedAt ?? 0);

    expect(highTick1Start).toBeCloseTo(1180 * highScale, 2);
    expect(highTick1End).toBeCloseTo(1420 * highScale, 2);
    expect(highTick2Start).toBeCloseTo(1360 * highScale, 2);
    expect(highTick2End).toBeCloseTo(1680 * highScale, 2);
    expect(highFilter1Hz).toBeCloseTo(1650 * highScale, 2);
    expect(highFilter2Hz).toBeCloseTo(1950 * highScale, 2);
    expect(highInterTickSec).toBeCloseTo(0.058 - 0.9 * 0.018, 5);

    // Strictly higher pitch, higher filter centers, and tighter inter-tick spacing at 0.99 vs 0.91.
    expect(highTick1Start).toBeGreaterThan(lowTick1Start);
    expect(highTick1End).toBeGreaterThan(lowTick1End);
    expect(highTick2Start).toBeGreaterThan(lowTick2Start);
    expect(highTick2End).toBeGreaterThan(lowTick2End);
    expect(highFilter1Hz).toBeGreaterThan(lowFilter1Hz);
    expect(highFilter2Hz).toBeGreaterThan(lowFilter2Hz);
    expect(highInterTickSec).toBeLessThan(lowInterTickSec);

    const highCombinedPeak = highGains.reduce((acc, g) => acc + (g.gain.ops[1]?.value ?? 0), 0);
    expect(highCombinedPeak).toBeGreaterThan(0);
    expect(highCombinedPeak).toBeLessThanOrEqual(0.12);

    // At 0.99, dynamic cooldown is 304ms: blocked at 300ms, fires at 308ms.
    const nodesAfterHigh = mockCtx.totalVoiceNodeCount();
    mockCtx.advanceTime(0.3); // 300ms < 304ms
    expect(engine.playRedlineWarnPulse(0.99)).toBe(false);
    expect(mockCtx.totalVoiceNodeCount()).toBe(nodesAfterHigh);
    mockCtx.advanceTime(0.008); // 308ms >= 304ms
    expect(engine.playRedlineWarnPulse(0.99)).toBe(true);

    // Exact endpoint verification: 90% -> 520ms cooldown / 0.058s offset; 100% -> 280ms cooldown / 0.040s offset.
    mockCtx.triggerAllEnded();
    mockCtx.advanceTime(1.0);
    const bound90OscStart = mockCtx.oscillators.length;
    expect(engine.playRedlineWarnPulse(0.9)).toBe(true);
    expect(mockCtx.oscillators[bound90OscStart]?.frequency.ops[0]?.value).toBeCloseTo(1180, 2);
    expect(
      (mockCtx.oscillators[bound90OscStart + 1]?.startedAt ?? 0) -
        (mockCtx.oscillators[bound90OscStart]?.startedAt ?? 0),
    ).toBeCloseTo(0.058, 5);
    const nodesAt90 = mockCtx.totalVoiceNodeCount();
    mockCtx.advanceTime(0.515); // 515ms < 520ms
    expect(engine.playRedlineWarnPulse(0.9)).toBe(false);
    expect(mockCtx.totalVoiceNodeCount()).toBe(nodesAt90);
    mockCtx.advanceTime(0.01); // 525ms >= 520ms
    expect(engine.playRedlineWarnPulse(0.9)).toBe(true);

    mockCtx.triggerAllEnded();
    mockCtx.advanceTime(1.0);
    const bound100OscStart = mockCtx.oscillators.length;
    expect(engine.playRedlineWarnPulse(1.0)).toBe(true);
    expect(mockCtx.oscillators[bound100OscStart]?.frequency.ops[0]?.value).toBeCloseTo(
      1180 * 1.42,
      2,
    );
    expect(
      (mockCtx.oscillators[bound100OscStart + 1]?.startedAt ?? 0) -
        (mockCtx.oscillators[bound100OscStart]?.startedAt ?? 0),
    ).toBeCloseTo(0.04, 5);
    const nodesAt100 = mockCtx.totalVoiceNodeCount();
    mockCtx.advanceTime(0.275); // 275ms < 280ms
    expect(engine.playRedlineWarnPulse(1.0)).toBe(false);
    expect(mockCtx.totalVoiceNodeCount()).toBe(nodesAt100);
    mockCtx.advanceTime(0.01); // 285ms >= 280ms
    expect(engine.playRedlineWarnPulse(1.0)).toBe(true);

    // Non-finite heatRatio safely falls back to default 900ms cooldown and base frequencies without throwing.
    mockCtx.triggerAllEnded();
    mockCtx.advanceTime(1.0);
    const nanOscStart = mockCtx.oscillators.length;
    expect(engine.playRedlineWarnPulse(Number.NaN)).toBe(true);
    expect(mockCtx.oscillators[nanOscStart]?.frequency.ops[0]?.value).toBeCloseTo(1180, 2);
    mockCtx.advanceTime(0.6); // 600ms < 900ms default
    expect(engine.playRedlineWarnPulse(Number.NaN)).toBe(false);
    mockCtx.advanceTime(0.31); // 910ms >= 900ms default
    expect(engine.playRedlineWarnPulse(Number.NaN)).toBe(true);

    // Clickless exponential ramp to 0.0001 + 5ms linear tail to exact 0.
    assertExponentialRampIronLaw(mockCtx.allParamOps);
    for (const gainNode of mockCtx.gains.slice(2)) {
      const ops = gainNode.gain.ops;
      const last = ops[ops.length - 1];
      const prev = ops[ops.length - 2];
      expect(prev?.op).toBe('exponentialRampToValueAtTime');
      expect(prev?.value).toBeGreaterThanOrEqual(0.0001);
      expect(last?.op).toBe('linearRampToValueAtTime');
      expect(last?.value).toBe(0);
      if (last && prev) {
        expect(last.time - prev.time).toBeCloseTo(0.005, 5);
      }
    }
  });

  it('synthesizes heavy breach-jam slam + pressurized steam blowoff on playOverheat(true) while keeping playOverheat(false) unlock chime crisp', () => {
    const mockCtx = new MockAudioContext();
    const engine = new ProceduralSoundEngine({
      contextFactory: () => mockCtx,
      seed: 1616,
    });
    expect(engine.playOverheat(true)).toBe(false);
    expect(mockCtx.oscillators.length).toBe(0);
    expect(mockCtx.bufferSources.length).toBe(0);

    engine.unlock();
    mockCtx.advanceTime(1.0);

    const oscStart = mockCtx.oscillators.length;
    const bufStart = mockCtx.bufferSources.length;
    const fltStart = mockCtx.filters.length;
    const gainStart = mockCtx.gains.length;
    expect(engine.playOverheat(true)).toBe(true);

    const oscs = mockCtx.oscillators.slice(oscStart);
    const bufs = mockCtx.bufferSources.slice(bufStart);
    const filters = mockCtx.filters.slice(fltStart);
    const gains = mockCtx.gains.slice(gainStart);

    // Heavy metallic breach-jam slam (square 180->72Hz 50ms) + sub-thud (sine 120->46Hz 95ms).
    expect(oscs.length).toBe(2);
    expect(oscs[0]?.type).toBe('square');
    expect(oscs[0]?.frequency.ops[0]?.value).toBeCloseTo(180, 3);
    expect(oscs[0]?.frequency.ops[1]?.op).toBe('exponentialRampToValueAtTime');
    expect(oscs[0]?.frequency.ops[1]?.value).toBeCloseTo(72, 3);
    expect((oscs[0]?.stoppedAt ?? 0) - (oscs[0]?.startedAt ?? 0)).toBeCloseTo(0.055, 4);

    expect(oscs[1]?.type).toBe('sine');
    expect(oscs[1]?.frequency.ops[0]?.value).toBeCloseTo(120, 3);
    expect(oscs[1]?.frequency.ops[1]?.op).toBe('exponentialRampToValueAtTime');
    expect(oscs[1]?.frequency.ops[1]?.value).toBeCloseTo(46, 3);
    expect((oscs[1]?.stoppedAt ?? 0) - (oscs[1]?.startedAt ?? 0)).toBeCloseTo(0.1, 4);

    // Pressurized steam blowoff hiss (white noise bandpass 3100->820Hz Q 2.0, 520ms).
    expect(bufs.length).toBe(1);
    expect(bufs[0]?.buffer).toBe(mockCtx.buffers[0]);
    expect((bufs[0]?.stoppedAt ?? 0) - (bufs[0]?.startedAt ?? 0)).toBeCloseTo(0.525, 4);
    expect(filters.length).toBe(1);
    expect(filters[0]?.type).toBe('bandpass');
    expect(filters[0]?.Q.value).toBeCloseTo(2.0, 4);
    expect(filters[0]?.frequency.ops[0]?.value).toBeCloseTo(3100, 3);
    expect(filters[0]?.frequency.ops[1]?.op).toBe('exponentialRampToValueAtTime');
    expect(filters[0]?.frequency.ops[1]?.value).toBeCloseTo(820, 3);

    // Non-clipping headroom across all 3 simultaneous layers.
    expect(gains.length).toBe(3);
    let combinedPeak = 0;
    for (const g of gains) {
      const peak = g.gain.ops[1]?.value ?? 0;
      expect(peak).toBeGreaterThan(0);
      expect(peak).toBeLessThan(0.5);
      combinedPeak += peak;
    }
    expect(combinedPeak).toBeLessThan(1.0);

    // Single-voice overheat replacement on entered=false replaces prior steam voice and plays crisp 880->1320Hz 70ms unlock chime.
    const steamStopsBefore = bufs[0]?.stopCalls ?? 0;
    const exitOscStart = mockCtx.oscillators.length;
    const exitBufStart = mockCtx.bufferSources.length;
    expect(engine.playOverheat(false)).toBe(true);
    expect(engine.getTelemetry().activeVoices).toBe(1);
    expect(bufs[0]?.stopCalls ?? 0).toBeGreaterThan(steamStopsBefore);
    expect(bufs[0]?.stoppedAt).toBeCloseTo(mockCtx.currentTime + 0.006, 5);
    expect(bufs[0]?.disconnectCount ?? 0).toBe(0);
    mockCtx.advanceTime(0.007);
    expect(engine.getTelemetry().activeVoices).toBe(1);
    expect(bufs[0]?.disconnectCount ?? 0).toBeGreaterThanOrEqual(1);
    expect(mockCtx.bufferSources.length - exitBufStart).toBe(0);
    const exitOsc = mockCtx.oscillators[exitOscStart];
    expect(exitOsc?.type).toBe('triangle');
    expect(exitOsc?.frequency.ops[0]?.value).toBeCloseTo(880, 3);
    expect(exitOsc?.frequency.ops[1]?.value).toBeCloseTo(1320, 3);
    expect((exitOsc?.stoppedAt ?? 0) - (exitOsc?.startedAt ?? 0)).toBeCloseTo(0.075, 4);

    assertExponentialRampIronLaw(mockCtx.allParamOps);
    for (const gainNode of mockCtx.gains.slice(2)) {
      assertVoiceGainTailHygiene(gainNode);
    }
  });

  it('synthesizes dry hollow dead-gun misfire cue via playOverheatMisfireClick() with 320ms cooldown, priority-2 budget rules, and headless/locked/muted/disposed guards', () => {
    expect(OVERHEAT_MISFIRE_COOLDOWN_MS).toBe(320);

    // Headless no-op guard.
    const headlessEngine = new ProceduralSoundEngine();
    expect(() => headlessEngine.playOverheatMisfireClick()).not.toThrow();
    expect(headlessEngine.playOverheatMisfireClick()).toBe(false);

    const mockCtx = new MockAudioContext();
    const engine = new ProceduralSoundEngine({
      contextFactory: () => mockCtx,
      seed: 1717,
    });
    // Locked engine before unlock() allocates zero nodes.
    expect(engine.playOverheatMisfireClick()).toBe(false);
    expect(mockCtx.oscillators.length).toBe(0);
    expect(mockCtx.bufferSources.length).toBe(0);
    expect(mockCtx.filters.length).toBe(0);

    engine.unlock();
    mockCtx.advanceTime(1.0);

    const oscStart = mockCtx.oscillators.length;
    const bufStart = mockCtx.bufferSources.length;
    const fltStart = mockCtx.filters.length;
    const gainStart = mockCtx.gains.length;
    expect(engine.playOverheatMisfireClick()).toBe(true);

    const createdOscs = mockCtx.oscillators.slice(oscStart);
    const createdBufs = mockCtx.bufferSources.slice(bufStart);
    const createdFilters = mockCtx.filters.slice(fltStart);
    const createdGains = mockCtx.gains.slice(gainStart);

    // 3-layer dead-gun misfire: triangle striker (340->150Hz, 44ms) + sine bolt thud (145->76Hz, 50ms) + white noise firing-pin click (BP 2600->1200Hz Q 3.2, 22ms).
    expect(createdOscs.length).toBe(2);
    expect(createdBufs.length).toBe(1);
    expect(createdFilters.length).toBe(1);
    expect(createdGains.length).toBe(3);

    const strikerOsc = createdOscs[0];
    expect(strikerOsc?.type).toBe('triangle');
    expect(strikerOsc?.frequency.ops[0]?.value).toBeCloseTo(340, 3);
    expect(strikerOsc?.frequency.ops[1]?.op).toBe('exponentialRampToValueAtTime');
    expect(strikerOsc?.frequency.ops[1]?.value).toBeCloseTo(150, 3);
    expect((strikerOsc?.stoppedAt ?? 0) - (strikerOsc?.startedAt ?? 0)).toBeCloseTo(0.049, 4);

    const boltOsc = createdOscs[1];
    expect(boltOsc?.type).toBe('sine');
    expect(boltOsc?.frequency.ops[0]?.value).toBeCloseTo(145, 3);
    expect(boltOsc?.frequency.ops[1]?.op).toBe('exponentialRampToValueAtTime');
    expect(boltOsc?.frequency.ops[1]?.value).toBeCloseTo(76, 3);
    expect((boltOsc?.stoppedAt ?? 0) - (boltOsc?.startedAt ?? 0)).toBeCloseTo(0.055, 4);

    const clickBuf = createdBufs[0];
    expect(clickBuf?.buffer).toBe(mockCtx.buffers[0]);
    expect((clickBuf?.stoppedAt ?? 0) - (clickBuf?.startedAt ?? 0)).toBeCloseTo(0.027, 4);

    const clickFilter = createdFilters[0];
    expect(clickFilter?.type).toBe('bandpass');
    expect(clickFilter?.Q.value).toBeCloseTo(3.2, 4);
    expect(clickFilter?.frequency.ops[0]?.value).toBeCloseTo(2600, 3);
    expect(clickFilter?.frequency.ops[1]?.op).toBe('exponentialRampToValueAtTime');
    expect(clickFilter?.frequency.ops[1]?.value).toBeCloseTo(1200, 3);

    // Layer gains (0.036 + 0.028 + 0.042 = 0.106) strictly <= 0.11.
    expect(createdGains[0]?.gain.ops[1]?.value).toBeCloseTo(0.036, 5);
    expect(createdGains[1]?.gain.ops[1]?.value).toBeCloseTo(0.028, 5);
    expect(createdGains[2]?.gain.ops[1]?.value).toBeCloseTo(0.042, 5);
    const combinedPeak = createdGains.reduce((acc, g) => acc + (g.gain.ops[1]?.value ?? 0), 0);
    expect(combinedPeak).toBeCloseTo(0.106, 5);
    expect(combinedPeak).toBeLessThanOrEqual(0.11);

    // Strict 320ms cooldown blocks rapid trigger-mashing during overheat lock with zero node allocations.
    const nodesAfterFirst = mockCtx.totalVoiceNodeCount();
    const throttledBefore = engine.getTelemetry().throttledCount;
    const playedBefore = engine.getTelemetry().playedCount;

    mockCtx.advanceTime(0.08); // 80ms < 320ms
    expect(engine.playOverheatMisfireClick()).toBe(false);
    mockCtx.advanceTime(0.12); // 200ms < 320ms
    expect(engine.playOverheatMisfireClick()).toBe(false);
    mockCtx.advanceTime(0.115); // 315ms < 320ms
    expect(engine.playOverheatMisfireClick()).toBe(false);

    expect(mockCtx.totalVoiceNodeCount()).toBe(nodesAfterFirst);
    expect(engine.getTelemetry().playedCount).toBe(playedBefore);
    expect(engine.getTelemetry().throttledCount).toBe(throttledBefore + 3);

    // Independent throttle key: overheat_misfire cooldown does not block other thermal cues.
    expect(engine.playOverheat(true)).toBe(true);
    expect(engine.playHeatVent(false)).toBe(true);
    const playedAfterOthers = engine.getTelemetry().playedCount;

    // Advancing past 320ms (325ms total since first click) re-enables cleanly.
    mockCtx.triggerAllEnded();
    mockCtx.advanceTime(0.01); // 325ms >= 320ms
    expect(engine.playOverheatMisfireClick()).toBe(true);
    expect(engine.getTelemetry().playedCount).toBe(playedAfterOthers + 1);

    // Transient render failure rollback does not poison overheat_misfire cooldown.
    mockCtx.triggerAllEnded();
    mockCtx.advanceTime(0.35);
    mockCtx.failNextOscillator = true;
    expect(engine.playOverheatMisfireClick()).toBe(false);
    expect(engine.playOverheatMisfireClick()).toBe(true);

    // Priority-2 voice-budget guard: cannot preempt priority-3 overheat, can preempt priority-1 gunfire.
    const budgetCtx = new MockAudioContext();
    const budgetEngine = new ProceduralSoundEngine({
      contextFactory: () => budgetCtx,
      maxVoices: 1,
      seed: 1718,
    });
    budgetEngine.unlock();
    budgetCtx.advanceTime(1.0);
    expect(budgetEngine.playOverheat(true)).toBe(true); // priority 3 occupies sole voice
    expect(budgetEngine.playOverheatMisfireClick()).toBe(false); // priority 2 blocked by cap
    expect(budgetEngine.getTelemetry().throttledCount).toBe(1);

    budgetCtx.triggerAllEnded();
    budgetCtx.advanceTime(1.0);
    const fireOscIdx = budgetCtx.oscillators.length;
    expect(budgetEngine.playFire('ashrain', 0.95)).toBe(true); // priority 1 occupies sole voice
    const fireOsc = budgetCtx.oscillators[fireOscIdx];
    const fireStopCallsBefore = fireOsc?.stopCalls ?? 0;
    expect(budgetEngine.playOverheatMisfireClick()).toBe(true); // priority 2 preempts priority 1 cleanly
    expect(fireOsc?.stopCalls ?? 0).toBeGreaterThan(fireStopCallsBefore);
    expect(fireOsc?.stoppedAt).toBeCloseTo(budgetCtx.currentTime + 0.006, 5);
    expect(fireOsc?.disconnectCount ?? 0).toBe(0);
    budgetCtx.advanceTime(0.007);
    expect(budgetEngine.getTelemetry().activeVoices).toBe(1);
    expect(fireOsc?.disconnectCount ?? 0).toBeGreaterThanOrEqual(1);

    // Mute, zero masterVolume, and dispose guards allocate zero nodes.
    mockCtx.triggerAllEnded();
    mockCtx.advanceTime(0.5);
    engine.setMuted(true);
    const mutedNodes = mockCtx.totalVoiceNodeCount();
    expect(engine.playOverheatMisfireClick()).toBe(false);
    expect(mockCtx.totalVoiceNodeCount()).toBe(mutedNodes);
    engine.setMuted(false);

    engine.setMasterVolume(0);
    const zeroVolNodes = mockCtx.totalVoiceNodeCount();
    expect(engine.playOverheatMisfireClick()).toBe(false);
    expect(mockCtx.totalVoiceNodeCount()).toBe(zeroVolNodes);
    engine.setMasterVolume(0.8);

    engine.dispose();
    const disposedNodes = mockCtx.totalVoiceNodeCount();
    expect(engine.playOverheatMisfireClick()).toBe(false);
    expect(mockCtx.totalVoiceNodeCount()).toBe(disposedNodes);

    // Clickless exponential ramp to 0.0001 + 5ms linear tail to exact 0.
    assertExponentialRampIronLaw(mockCtx.allParamOps);
    for (const gainNode of mockCtx.gains.slice(2)) {
      const ops = gainNode.gain.ops;
      const last = ops[ops.length - 1];
      const prev = ops[ops.length - 2];
      expect(prev?.op).toBe('exponentialRampToValueAtTime');
      expect(prev?.value).toBeGreaterThanOrEqual(0.0001);
      expect(last?.op).toBe('linearRampToValueAtTime');
      expect(last?.value).toBe(0);
      if (last && prev) {
        expect(last.time - prev.time).toBeCloseTo(0.005, 5);
      }
    }
  });

  it('synthesizes scorching thermal bolt via playHeatHexBolt() with 120ms cooldown, full node cleanup, priority-2 budget, and mute/suspended guards', () => {
    expect(HEAT_HEX_BOLT_THROTTLE_MS).toBe(120);

    // Headless no-op guard.
    const headlessEngine = new ProceduralSoundEngine();
    expect(() => headlessEngine.playHeatHexBolt()).not.toThrow();
    expect(headlessEngine.playHeatHexBolt()).toBe(false);

    // Suspended context with pending autoplay resume allocates zero nodes.
    const suspendedCtx = new MockAudioContext({
      initialState: 'suspended',
      pendingResume: true,
    });
    const suspendedEngine = new ProceduralSoundEngine({
      contextFactory: () => suspendedCtx,
      seed: 1801,
    });
    suspendedEngine.unlock();
    expect(suspendedEngine.playHeatHexBolt()).toBe(false);
    expect(suspendedCtx.oscillators.length).toBe(0);
    expect(suspendedCtx.bufferSources.length).toBe(0);

    const mockCtx = new MockAudioContext();
    const engine = new ProceduralSoundEngine({
      contextFactory: () => mockCtx,
      seed: 1802,
    });
    // Locked engine before unlock() allocates zero nodes.
    expect(engine.playHeatHexBolt()).toBe(false);
    expect(mockCtx.oscillators.length).toBe(0);
    expect(mockCtx.bufferSources.length).toBe(0);

    engine.unlock();
    mockCtx.advanceTime(1.0);

    const oscStart = mockCtx.oscillators.length;
    const bufStart = mockCtx.bufferSources.length;
    const fltStart = mockCtx.filters.length;
    const gainStart = mockCtx.gains.length;
    expect(engine.playHeatHexBolt()).toBe(true);

    const createdOscs = mockCtx.oscillators.slice(oscStart);
    const createdBufs = mockCtx.bufferSources.slice(bufStart);
    const createdFilters = mockCtx.filters.slice(fltStart);
    const createdGains = mockCtx.gains.slice(gainStart);

    // Lowpass-filtered sawtooth thermal zap (560Hz -> 210Hz, 145ms) + bandpass plasma hiss (2800Hz -> 920Hz, Q 2.4, 190ms) + highpass sear sizzle.
    expect(createdOscs.length).toBe(1);
    expect(createdBufs.length).toBe(2);
    expect(createdFilters.length).toBe(3);
    expect(createdGains.length).toBe(3);

    const zapOsc = createdOscs[0];
    expect(zapOsc?.type).toBe('sawtooth');
    expect(zapOsc?.frequency.ops[0]?.value).toBeCloseTo(560, 3);
    expect(zapOsc?.frequency.ops[1]?.op).toBe('exponentialRampToValueAtTime');
    expect(zapOsc?.frequency.ops[1]?.value).toBeCloseTo(210, 3);
    expect((zapOsc?.stoppedAt ?? 0) - (zapOsc?.startedAt ?? 0)).toBeCloseTo(0.15, 4);

    const zapFilter = createdFilters[0];
    expect(zapFilter?.type).toBe('lowpass');
    expect(zapFilter?.frequency.ops[0]?.value).toBeCloseTo(1850, 3);
    expect(zapFilter?.frequency.ops[1]?.value).toBeCloseTo(540, 3);

    const hissBuf = createdBufs[0];
    expect(hissBuf?.buffer).toBe(mockCtx.buffers[0]); // white noise
    expect((hissBuf?.stoppedAt ?? 0) - (hissBuf?.startedAt ?? 0)).toBeCloseTo(0.195, 4);

    const hissFilter = createdFilters[1];
    expect(hissFilter?.type).toBe('bandpass');
    expect(hissFilter?.Q.value).toBeCloseTo(2.4, 4);
    expect(hissFilter?.frequency.ops[0]?.value).toBeCloseTo(2800, 3);
    expect(hissFilter?.frequency.ops[1]?.op).toBe('exponentialRampToValueAtTime');
    expect(hissFilter?.frequency.ops[1]?.value).toBeCloseTo(920, 3);

    const sizzleBuf = createdBufs[1];
    expect(sizzleBuf?.buffer).toBe(mockCtx.buffers[0]); // white noise
    expect((sizzleBuf?.startedAt ?? 0) - (hissBuf?.startedAt ?? 0)).toBeCloseTo(0.025, 4);
    expect((sizzleBuf?.stoppedAt ?? 0) - (sizzleBuf?.startedAt ?? 0)).toBeCloseTo(0.08, 4);

    const sizzleFilter = createdFilters[2];
    expect(sizzleFilter?.type).toBe('highpass');
    expect(sizzleFilter?.frequency.ops[0]?.value).toBeCloseTo(3800, 3);
    expect(sizzleFilter?.frequency.ops[1]?.value).toBeCloseTo(2400, 3);

    // Finite positive gain peaks well below clipping headroom.
    let combinedPeak = 0;
    for (const g of createdGains) {
      const peak = g.gain.ops[1]?.value ?? 0;
      expect(Number.isFinite(peak)).toBe(true);
      expect(peak).toBeGreaterThan(0);
      expect(peak).toBeLessThan(0.5);
      combinedPeak += peak;
    }
    expect(combinedPeak).toBeLessThan(0.5);

    // Every source, filter, and gain node disconnects cleanly on ended.
    expect(engine.getTelemetry().activeVoices).toBe(1);
    mockCtx.triggerAllEnded();
    expect(engine.getTelemetry().activeVoices).toBe(0);
    for (const osc of createdOscs) {
      expect(osc.disconnectCount).toBeGreaterThanOrEqual(1);
    }
    for (const buf of createdBufs) {
      expect(buf.disconnectCount).toBeGreaterThanOrEqual(1);
    }
    for (const flt of createdFilters) {
      expect(flt.disconnectCount).toBeGreaterThanOrEqual(1);
    }
    for (const gain of createdGains) {
      expect(gain.disconnectCount).toBeGreaterThanOrEqual(1);
    }

    // Strict 120ms cooldown blocks rapid spam with zero allocations and re-enables past 120ms.
    const nodesAfterFirst = mockCtx.totalVoiceNodeCount();
    const throttledBefore = engine.getTelemetry().throttledCount;
    const playedBefore = engine.getTelemetry().playedCount;

    mockCtx.advanceTime(0.05); // 50ms < 120ms
    expect(engine.playHeatHexBolt()).toBe(false);
    mockCtx.advanceTime(0.065); // 115ms < 120ms
    expect(engine.playHeatHexBolt()).toBe(false);
    expect(mockCtx.totalVoiceNodeCount()).toBe(nodesAfterFirst);
    expect(engine.getTelemetry().playedCount).toBe(playedBefore);
    expect(engine.getTelemetry().throttledCount).toBe(throttledBefore + 2);

    mockCtx.advanceTime(0.01); // 125ms >= 120ms
    expect(engine.playHeatHexBolt()).toBe(true);
    expect(engine.getTelemetry().playedCount).toBe(playedBefore + 1);

    // Transient render failure rollback does not poison cooldown.
    mockCtx.triggerAllEnded();
    mockCtx.advanceTime(0.15);
    mockCtx.failNextOscillator = true;
    expect(engine.playHeatHexBolt()).toBe(false);
    expect(engine.playHeatHexBolt()).toBe(true);

    // Priority-2 voice-budget guard: cannot preempt priority-3, can preempt priority-1.
    const budgetCtx = new MockAudioContext();
    const budgetEngine = new ProceduralSoundEngine({
      contextFactory: () => budgetCtx,
      maxVoices: 1,
      seed: 1803,
    });
    budgetEngine.unlock();
    budgetCtx.advanceTime(1.0);
    expect(budgetEngine.playOverheat(true)).toBe(true); // priority 3 occupies sole voice
    expect(budgetEngine.playHeatHexBolt()).toBe(false); // priority 2 blocked by voice cap
    expect(budgetEngine.getTelemetry().throttledCount).toBe(1);

    budgetCtx.triggerAllEnded();
    budgetCtx.advanceTime(1.0);
    expect(budgetEngine.playFire('ashrain', 0.4)).toBe(true); // priority 1 occupies sole voice
    expect(budgetEngine.playHeatHexBolt()).toBe(true); // priority 2 preempts priority 1 cleanly

    // Mute, runtime suspended state, zero masterVolume, and dispose guards allocate zero nodes.
    mockCtx.triggerAllEnded();
    mockCtx.advanceTime(0.2);
    engine.setMuted(true);
    const mutedNodes = mockCtx.totalVoiceNodeCount();
    expect(engine.playHeatHexBolt()).toBe(false);
    expect(mockCtx.totalVoiceNodeCount()).toBe(mutedNodes);
    engine.setMuted(false);

    mockCtx.state = 'suspended';
    const runtimeSuspendedNodes = mockCtx.totalVoiceNodeCount();
    expect(engine.playHeatHexBolt()).toBe(false);
    expect(mockCtx.totalVoiceNodeCount()).toBe(runtimeSuspendedNodes);
    mockCtx.state = 'running';

    engine.setMasterVolume(0);
    const zeroVolNodes = mockCtx.totalVoiceNodeCount();
    expect(engine.playHeatHexBolt()).toBe(false);
    expect(mockCtx.totalVoiceNodeCount()).toBe(zeroVolNodes);
    engine.setMasterVolume(0.8);

    engine.dispose();
    const disposedNodes = mockCtx.totalVoiceNodeCount();
    expect(engine.playHeatHexBolt()).toBe(false);
    expect(mockCtx.totalVoiceNodeCount()).toBe(disposedNodes);

    assertExponentialRampIronLaw(mockCtx.allParamOps);
    for (const gainNode of mockCtx.gains.slice(2)) {
      const ops = gainNode.gain.ops;
      const last = ops[ops.length - 1];
      const prev = ops[ops.length - 2];
      expect(prev?.op).toBe('exponentialRampToValueAtTime');
      expect(prev?.value).toBeGreaterThanOrEqual(0.0001);
      expect(last?.op).toBe('linearRampToValueAtTime');
      expect(last?.value).toBe(0);
      if (last && prev) {
        expect(last.time - prev.time).toBeCloseTo(0.005, 5);
      }
    }
  });

  it('synthesizes crisp volatile wall detonation via playVolatileDetonate() with 130ms cooldown, full node cleanup, priority-3 budget, and mute/suspended guards', () => {
    expect(VOLATILE_DETONATE_THROTTLE_MS).toBe(130);

    // Headless no-op guard.
    const headlessEngine = new ProceduralSoundEngine();
    expect(() => headlessEngine.playVolatileDetonate()).not.toThrow();
    expect(headlessEngine.playVolatileDetonate()).toBe(false);

    // Suspended context guard.
    const suspendedCtx = new MockAudioContext({
      initialState: 'suspended',
      pendingResume: true,
    });
    const suspendedEngine = new ProceduralSoundEngine({
      contextFactory: () => suspendedCtx,
      seed: 1901,
    });
    suspendedEngine.unlock();
    expect(suspendedEngine.playVolatileDetonate()).toBe(false);
    expect(suspendedCtx.oscillators.length).toBe(0);
    expect(suspendedCtx.bufferSources.length).toBe(0);

    const mockCtx = new MockAudioContext();
    const engine = new ProceduralSoundEngine({
      contextFactory: () => mockCtx,
      seed: 1902,
    });
    expect(engine.playVolatileDetonate()).toBe(false);
    expect(mockCtx.oscillators.length).toBe(0);

    engine.unlock();
    mockCtx.advanceTime(1.0);

    const oscStart = mockCtx.oscillators.length;
    const bufStart = mockCtx.bufferSources.length;
    const fltStart = mockCtx.filters.length;
    const gainStart = mockCtx.gains.length;
    expect(engine.playVolatileDetonate()).toBe(true);

    const createdOscs = mockCtx.oscillators.slice(oscStart);
    const createdBufs = mockCtx.bufferSources.slice(bufStart);
    const createdFilters = mockCtx.filters.slice(fltStart);
    const createdGains = mockCtx.gains.slice(gainStart);

    // Punchy sine thump (155->42Hz, 220ms) + sharp triangle crack (980->240Hz, 70ms) + white noise bandpass burst (3200->680Hz, 190ms).
    expect(createdOscs.length).toBe(2);
    expect(createdBufs.length).toBe(1);
    expect(createdFilters.length).toBe(1);
    expect(createdGains.length).toBe(3);

    const thumpOsc = createdOscs[0];
    expect(thumpOsc?.type).toBe('sine');
    expect(thumpOsc?.frequency.ops[0]?.value).toBeCloseTo(155, 3);
    expect(thumpOsc?.frequency.ops[1]?.op).toBe('exponentialRampToValueAtTime');
    expect(thumpOsc?.frequency.ops[1]?.value).toBeCloseTo(42, 3);
    expect((thumpOsc?.stoppedAt ?? 0) - (thumpOsc?.startedAt ?? 0)).toBeCloseTo(0.225, 4);

    const crackOsc = createdOscs[1];
    expect(crackOsc?.type).toBe('triangle');
    expect(crackOsc?.frequency.ops[0]?.value).toBeCloseTo(980, 3);
    expect(crackOsc?.frequency.ops[1]?.op).toBe('exponentialRampToValueAtTime');
    expect(crackOsc?.frequency.ops[1]?.value).toBeCloseTo(240, 3);
    expect((crackOsc?.stoppedAt ?? 0) - (crackOsc?.startedAt ?? 0)).toBeCloseTo(0.075, 4);

    const burstBuf = createdBufs[0];
    expect(burstBuf?.buffer).toBe(mockCtx.buffers[0]); // white noise
    expect((burstBuf?.stoppedAt ?? 0) - (burstBuf?.startedAt ?? 0)).toBeCloseTo(0.195, 4);

    const burstFilter = createdFilters[0];
    expect(burstFilter?.type).toBe('bandpass');
    expect(burstFilter?.frequency.ops[0]?.value).toBeCloseTo(3200, 3);
    expect(burstFilter?.frequency.ops[1]?.op).toBe('exponentialRampToValueAtTime');
    expect(burstFilter?.frequency.ops[1]?.value).toBeCloseTo(680, 3);

    // Finite positive non-clipping envelopes.
    let combinedPeak = 0;
    for (const g of createdGains) {
      const peak = g.gain.ops[1]?.value ?? 0;
      expect(Number.isFinite(peak)).toBe(true);
      expect(peak).toBeGreaterThan(0);
      expect(peak).toBeLessThan(0.5);
      combinedPeak += peak;
    }
    expect(combinedPeak).toBeLessThan(0.85);

    // Clean node disconnection on ended.
    expect(engine.getTelemetry().activeVoices).toBe(1);
    mockCtx.triggerAllEnded();
    expect(engine.getTelemetry().activeVoices).toBe(0);
    for (const osc of createdOscs) {
      expect(osc.disconnectCount).toBeGreaterThanOrEqual(1);
    }
    for (const buf of createdBufs) {
      expect(buf.disconnectCount).toBeGreaterThanOrEqual(1);
    }
    for (const flt of createdFilters) {
      expect(flt.disconnectCount).toBeGreaterThanOrEqual(1);
    }
    for (const gain of createdGains) {
      expect(gain.disconnectCount).toBeGreaterThanOrEqual(1);
    }

    // Strict 130ms cooldown blocks rapid spam with zero allocations and re-enables past 130ms.
    const nodesAfterFirst = mockCtx.totalVoiceNodeCount();
    const throttledBefore = engine.getTelemetry().throttledCount;
    const playedBefore = engine.getTelemetry().playedCount;

    mockCtx.advanceTime(0.06); // 60ms < 130ms
    expect(engine.playVolatileDetonate()).toBe(false);
    mockCtx.advanceTime(0.065); // 125ms < 130ms
    expect(engine.playVolatileDetonate()).toBe(false);
    expect(mockCtx.totalVoiceNodeCount()).toBe(nodesAfterFirst);
    expect(engine.getTelemetry().playedCount).toBe(playedBefore);
    expect(engine.getTelemetry().throttledCount).toBe(throttledBefore + 2);

    mockCtx.advanceTime(0.01); // 135ms >= 130ms
    expect(engine.playVolatileDetonate()).toBe(true);
    expect(engine.getTelemetry().playedCount).toBe(playedBefore + 1);

    // Transient render failure rollback does not poison cooldown.
    mockCtx.triggerAllEnded();
    mockCtx.advanceTime(0.15);
    mockCtx.failNextOscillator = true;
    expect(engine.playVolatileDetonate()).toBe(false);
    expect(engine.playVolatileDetonate()).toBe(true);

    // Priority-3 voice-budget guard: preempts priority-2, blocked by priority-3 and priority-4.
    const budgetCtx = new MockAudioContext();
    const budgetEngine = new ProceduralSoundEngine({
      contextFactory: () => budgetCtx,
      maxVoices: 1,
      seed: 1903,
    });
    budgetEngine.unlock();
    budgetCtx.advanceTime(1.0);
    expect(budgetEngine.playHeatHexBolt()).toBe(true); // priority 2 occupies sole voice
    expect(budgetEngine.playVolatileDetonate()).toBe(true); // priority 3 preempts priority 2 cleanly

    budgetCtx.triggerAllEnded();
    budgetCtx.advanceTime(0.2);
    expect(budgetEngine.playOverheat(true)).toBe(true); // priority 3 occupies sole voice
    expect(budgetEngine.playVolatileDetonate()).toBe(false); // same priority 3 blocked by voice cap

    budgetCtx.triggerAllEnded();
    budgetCtx.advanceTime(0.2);
    expect(budgetEngine.playBossSpawn()).toBe(true); // priority 4 occupies sole voice
    expect(budgetEngine.playVolatileDetonate()).toBe(false); // priority 3 cannot preempt priority 4

    // Mute, runtime suspended state, and dispose guards allocate zero nodes.
    mockCtx.triggerAllEnded();
    mockCtx.advanceTime(0.2);
    engine.setMuted(true);
    const mutedNodes = mockCtx.totalVoiceNodeCount();
    expect(engine.playVolatileDetonate()).toBe(false);
    expect(mockCtx.totalVoiceNodeCount()).toBe(mutedNodes);
    engine.setMuted(false);

    mockCtx.state = 'suspended';
    const suspendedNodes = mockCtx.totalVoiceNodeCount();
    expect(engine.playVolatileDetonate()).toBe(false);
    expect(mockCtx.totalVoiceNodeCount()).toBe(suspendedNodes);
    mockCtx.state = 'running';

    engine.dispose();
    const disposedNodes = mockCtx.totalVoiceNodeCount();
    expect(engine.playVolatileDetonate()).toBe(false);
    expect(mockCtx.totalVoiceNodeCount()).toBe(disposedNodes);

    assertExponentialRampIronLaw(mockCtx.allParamOps);
    for (const gainNode of mockCtx.gains.slice(2)) {
      const ops = gainNode.gain.ops;
      const last = ops[ops.length - 1];
      const prev = ops[ops.length - 2];
      expect(prev?.op).toBe('exponentialRampToValueAtTime');
      expect(prev?.value).toBeGreaterThanOrEqual(0.0001);
      expect(last?.op).toBe('linearRampToValueAtTime');
      expect(last?.value).toBe(0);
      if (last && prev) {
        expect(last.time - prev.time).toBeCloseTo(0.005, 5);
      }
    }
  });

  it('synthesizes rising metallic furnace roar via playAsherEnrage() with 220ms cooldown, full node cleanup, priority-2 budget, and mute/suspended guards', () => {
    expect(ASHER_ENRAGE_THROTTLE_MS).toBe(220);

    // Headless no-op guard.
    const headlessEngine = new ProceduralSoundEngine();
    expect(() => headlessEngine.playAsherEnrage()).not.toThrow();
    expect(headlessEngine.playAsherEnrage()).toBe(false);

    // Suspended context guard.
    const suspendedCtx = new MockAudioContext({
      initialState: 'suspended',
      pendingResume: true,
    });
    const suspendedEngine = new ProceduralSoundEngine({
      contextFactory: () => suspendedCtx,
      seed: 2001,
    });
    suspendedEngine.unlock();
    expect(suspendedEngine.playAsherEnrage()).toBe(false);
    expect(suspendedCtx.oscillators.length).toBe(0);
    expect(suspendedCtx.bufferSources.length).toBe(0);

    const mockCtx = new MockAudioContext();
    const engine = new ProceduralSoundEngine({
      contextFactory: () => mockCtx,
      seed: 2002,
    });
    expect(engine.playAsherEnrage()).toBe(false);
    expect(mockCtx.oscillators.length).toBe(0);

    engine.unlock();
    mockCtx.advanceTime(1.0);

    const oscStart = mockCtx.oscillators.length;
    const bufStart = mockCtx.bufferSources.length;
    const fltStart = mockCtx.filters.length;
    const gainStart = mockCtx.gains.length;
    expect(engine.playAsherEnrage()).toBe(true);

    const createdOscs = mockCtx.oscillators.slice(oscStart);
    const createdBufs = mockCtx.bufferSources.slice(bufStart);
    const createdFilters = mockCtx.filters.slice(fltStart);
    const createdGains = mockCtx.gains.slice(gainStart);

    // Rising sawtooth growl (88->168Hz, LP 420->980Hz, 280ms) + sub-sine (72->118Hz, 240ms) + pink noise draft (BP 450->1350Hz, 260ms).
    expect(createdOscs.length).toBe(2);
    expect(createdBufs.length).toBe(1);
    expect(createdFilters.length).toBe(2);
    expect(createdGains.length).toBe(3);

    const growlOsc = createdOscs[0];
    expect(growlOsc?.type).toBe('sawtooth');
    expect(growlOsc?.frequency.ops[0]?.value).toBeCloseTo(88, 3);
    expect(growlOsc?.frequency.ops[1]?.op).toBe('exponentialRampToValueAtTime');
    expect(growlOsc?.frequency.ops[1]?.value).toBeCloseTo(168, 3);
    expect((growlOsc?.stoppedAt ?? 0) - (growlOsc?.startedAt ?? 0)).toBeCloseTo(0.285, 4);

    const growlFilter = createdFilters[0];
    expect(growlFilter?.type).toBe('lowpass');
    expect(growlFilter?.frequency.ops[0]?.value).toBeCloseTo(420, 3);
    expect(growlFilter?.frequency.ops[1]?.op).toBe('exponentialRampToValueAtTime');
    expect(growlFilter?.frequency.ops[1]?.value).toBeCloseTo(980, 3);

    const subOsc = createdOscs[1];
    expect(subOsc?.type).toBe('sine');
    expect(subOsc?.frequency.ops[0]?.value).toBeCloseTo(72, 3);
    expect(subOsc?.frequency.ops[1]?.op).toBe('exponentialRampToValueAtTime');
    expect(subOsc?.frequency.ops[1]?.value).toBeCloseTo(118, 3);
    expect((subOsc?.stoppedAt ?? 0) - (subOsc?.startedAt ?? 0)).toBeCloseTo(0.245, 4);

    const draftBuf = createdBufs[0];
    expect(draftBuf?.buffer).toBe(mockCtx.buffers[1]); // pink noise
    expect((draftBuf?.stoppedAt ?? 0) - (draftBuf?.startedAt ?? 0)).toBeCloseTo(0.265, 4);

    const draftFilter = createdFilters[1];
    expect(draftFilter?.type).toBe('bandpass');
    expect(draftFilter?.frequency.ops[0]?.value).toBeCloseTo(450, 3);
    expect(draftFilter?.frequency.ops[1]?.op).toBe('exponentialRampToValueAtTime');
    expect(draftFilter?.frequency.ops[1]?.value).toBeCloseTo(1350, 3);

    // Finite positive non-clipping envelopes.
    let combinedPeak = 0;
    for (const g of createdGains) {
      const peak = g.gain.ops[1]?.value ?? 0;
      expect(Number.isFinite(peak)).toBe(true);
      expect(peak).toBeGreaterThan(0);
      expect(peak).toBeLessThan(0.5);
      combinedPeak += peak;
    }
    expect(combinedPeak).toBeLessThan(0.85);

    // Clean node disconnection on ended.
    expect(engine.getTelemetry().activeVoices).toBe(1);
    mockCtx.triggerAllEnded();
    expect(engine.getTelemetry().activeVoices).toBe(0);
    for (const osc of createdOscs) {
      expect(osc.disconnectCount).toBeGreaterThanOrEqual(1);
    }
    for (const buf of createdBufs) {
      expect(buf.disconnectCount).toBeGreaterThanOrEqual(1);
    }
    for (const flt of createdFilters) {
      expect(flt.disconnectCount).toBeGreaterThanOrEqual(1);
    }
    for (const gain of createdGains) {
      expect(gain.disconnectCount).toBeGreaterThanOrEqual(1);
    }

    // Strict 220ms cooldown blocks rapid spam with zero allocations and re-enables past 220ms.
    const nodesAfterFirst = mockCtx.totalVoiceNodeCount();
    const throttledBefore = engine.getTelemetry().throttledCount;
    const playedBefore = engine.getTelemetry().playedCount;

    mockCtx.advanceTime(0.1); // 100ms < 220ms
    expect(engine.playAsherEnrage()).toBe(false);
    mockCtx.advanceTime(0.115); // 215ms < 220ms
    expect(engine.playAsherEnrage()).toBe(false);
    expect(mockCtx.totalVoiceNodeCount()).toBe(nodesAfterFirst);
    expect(engine.getTelemetry().playedCount).toBe(playedBefore);
    expect(engine.getTelemetry().throttledCount).toBe(throttledBefore + 2);

    mockCtx.advanceTime(0.01); // 225ms >= 220ms
    expect(engine.playAsherEnrage()).toBe(true);
    expect(engine.getTelemetry().playedCount).toBe(playedBefore + 1);

    // Transient render failure rollback does not poison cooldown.
    mockCtx.triggerAllEnded();
    mockCtx.advanceTime(0.25);
    mockCtx.failNextOscillator = true;
    expect(engine.playAsherEnrage()).toBe(false);
    expect(engine.playAsherEnrage()).toBe(true);

    // Priority-2 voice-budget guard: cannot preempt priority-3, can preempt priority-1.
    const budgetCtx = new MockAudioContext();
    const budgetEngine = new ProceduralSoundEngine({
      contextFactory: () => budgetCtx,
      maxVoices: 1,
      seed: 2003,
    });
    budgetEngine.unlock();
    budgetCtx.advanceTime(1.0);
    expect(budgetEngine.playVolatileDetonate()).toBe(true); // priority 3 occupies sole voice
    expect(budgetEngine.playAsherEnrage()).toBe(false); // priority 2 blocked by voice cap
    expect(budgetEngine.getTelemetry().throttledCount).toBe(1);

    budgetCtx.triggerAllEnded();
    budgetCtx.advanceTime(0.3);
    expect(budgetEngine.playFire('ashrain', 0.4)).toBe(true); // priority 1 occupies sole voice
    expect(budgetEngine.playAsherEnrage()).toBe(true); // priority 2 preempts priority 1 cleanly

    // Mute, runtime suspended state, and dispose guards allocate zero nodes.
    mockCtx.triggerAllEnded();
    mockCtx.advanceTime(0.3);
    engine.setMuted(true);
    const mutedNodes = mockCtx.totalVoiceNodeCount();
    expect(engine.playAsherEnrage()).toBe(false);
    expect(mockCtx.totalVoiceNodeCount()).toBe(mutedNodes);
    engine.setMuted(false);

    mockCtx.state = 'suspended';
    const suspendedNodes = mockCtx.totalVoiceNodeCount();
    expect(engine.playAsherEnrage()).toBe(false);
    expect(mockCtx.totalVoiceNodeCount()).toBe(suspendedNodes);
    mockCtx.state = 'running';

    engine.dispose();
    const disposedNodes = mockCtx.totalVoiceNodeCount();
    expect(engine.playAsherEnrage()).toBe(false);
    expect(mockCtx.totalVoiceNodeCount()).toBe(disposedNodes);

    assertExponentialRampIronLaw(mockCtx.allParamOps);
    for (const gainNode of mockCtx.gains.slice(2)) {
      const ops = gainNode.gain.ops;
      const last = ops[ops.length - 1];
      const prev = ops[ops.length - 2];
      expect(prev?.op).toBe('exponentialRampToValueAtTime');
      expect(prev?.value).toBeGreaterThanOrEqual(0.0001);
      expect(last?.op).toBe('linearRampToValueAtTime');
      expect(last?.value).toBe(0);
      if (last && prev) {
        expect(last.time - prev.time).toBeCloseTo(0.005, 5);
      }
    }
  });

  it('keeps playHeatHexBolt, playVolatileDetonate, and playAsherEnrage acoustically distinct from playSpitterAcidSpit, playTurretHit, and playMortarDetonate while obeying MAX_VOICES', () => {
    const mockCtx = new MockAudioContext();
    const engine = new ProceduralSoundEngine({
      contextFactory: () => mockCtx,
      seed: 2101,
    });
    engine.unlock();
    mockCtx.advanceTime(1.0);

    const whiteBuffer = mockCtx.buffers[0];
    const pinkBuffer = mockCtx.buffers[1];

    const captureProfile = (play: () => boolean) => {
      const oscStart = mockCtx.oscillators.length;
      const bufStart = mockCtx.bufferSources.length;
      const fltStart = mockCtx.filters.length;
      expect(play()).toBe(true);
      const oscs = mockCtx.oscillators.slice(oscStart);
      const bufs = mockCtx.bufferSources.slice(bufStart);
      const filters = mockCtx.filters.slice(fltStart);
      const oscShapes = oscs.map((o) => o.type);
      const oscDirections = oscs.map((o) => {
        const s = o.frequency.ops[0]?.value ?? 0;
        const e = o.frequency.ops[1]?.value ?? s;
        return e > s ? 'up' : e < s ? 'down' : 'flat';
      });
      const noiseColors = bufs.map((b) =>
        b.buffer === pinkBuffer ? 'pink' : b.buffer === whiteBuffer ? 'white' : 'other',
      );
      const filterTypes = filters.map((f) => f.type);
      const firstOscStartHz = oscs[0]?.frequency.ops[0]?.value ?? 0;
      const firstFilterStartHz = filters[0]?.frequency.ops[0]?.value ?? 0;
      const fingerprint = [
        oscShapes.join('+'),
        oscDirections.join('+'),
        noiseColors.join('+') || 'none',
        filterTypes.join('+') || 'none',
      ].join('|');
      return {
        oscs,
        bufs,
        filters,
        oscShapes,
        oscDirections,
        noiseColors,
        filterTypes,
        firstOscStartHz,
        firstFilterStartHz,
        fingerprint,
      };
    };

    // Independent throttle keys: all 6 combat cues fire at identical timestamp without cross-throttling.
    const hexBolt = captureProfile(() => engine.playHeatHexBolt());
    const spitterSpit = captureProfile(() => engine.playSpitterAcidSpit());
    const volatileDet = captureProfile(() => engine.playVolatileDetonate());
    const turretHit = captureProfile(() => engine.playTurretHit());
    const mortarDet = captureProfile(() => engine.playMortarDetonate(1.0));
    const asherEnrage = captureProfile(() => engine.playAsherEnrage());

    // All 6 cues have pairwise unique acoustic fingerprints.
    const fingerprints = new Set([
      hexBolt.fingerprint,
      spitterSpit.fingerprint,
      volatileDet.fingerprint,
      turretHit.fingerprint,
      mortarDet.fingerprint,
      asherEnrage.fingerprint,
    ]);
    expect(fingerprints.size).toBe(6);

    // playHeatHexBolt vs playSpitterAcidSpit: sawtooth+lowpass + 2 white noise layers (BP 2800Hz + HP sizzle) vs triangle + 1 white BP 1400Hz.
    expect(hexBolt.oscShapes).toEqual(['sawtooth']);
    expect(spitterSpit.oscShapes).toEqual(['triangle']);
    expect(hexBolt.bufs.length).toBe(2);
    expect(spitterSpit.bufs.length).toBe(1);
    expect(hexBolt.filters[1]?.frequency.ops[0]?.value ?? 0).toBeGreaterThan(
      spitterSpit.firstFilterStartHz * 1.5,
    );

    // playVolatileDetonate vs playTurretHit & playMortarDetonate:
    expect(volatileDet.oscShapes).toEqual(['sine', 'triangle']);
    expect(turretHit.oscShapes).toEqual(['sine', 'square', 'square']);
    expect(volatileDet.noiseColors).toEqual(['white']);
    expect(turretHit.noiseColors).toEqual([]);
    expect(mortarDet.noiseColors).toEqual(['pink', 'white', 'white']);
    expect(volatileDet.firstOscStartHz).toBeGreaterThan(turretHit.firstOscStartHz * 1.4);

    // playAsherEnrage sweeps upward with pink-noise furnace draft, distinct from all downward combat cues.
    expect(asherEnrage.oscDirections).toEqual(['up', 'up']);
    expect(asherEnrage.noiseColors).toEqual(['pink']);

    // MAX_VOICES strict ceiling across mixed concurrent combat voices.
    const capCtx = new MockAudioContext();
    const capEngine = new ProceduralSoundEngine({
      contextFactory: () => capCtx,
      seed: 2102,
    });
    capEngine.unlock();
    capCtx.advanceTime(1.0);

    // Saturate all MAX_VOICES slots with priority-3 turret hits spaced past TURRET_HIT_THROTTLE_MS.
    // Use playOverheatBlast (priority 3, throttleMs: 0, no singleVoice) to fill every slot immediately.
    for (let i = 0; i < MAX_VOICES; i += 1) {
      expect(capEngine.playOverheatBlast()).toBe(true);
    }
    expect(capEngine.getTelemetry().activeVoices).toBe(MAX_VOICES);

    // Under a full MAX_VOICES pool of priority-3 voices, all 3 new cues are cleanly blocked (never exceed MAX_VOICES).
    expect(capEngine.playHeatHexBolt()).toBe(false);
    expect(capEngine.playVolatileDetonate()).toBe(false);
    expect(capEngine.playAsherEnrage()).toBe(false);
    expect(capEngine.getTelemetry().activeVoices).toBe(MAX_VOICES);

    // Once active voices end and disconnect, all 3 cues synthesize again and remain within MAX_VOICES.
    capCtx.triggerAllEnded();
    expect(capEngine.getTelemetry().activeVoices).toBe(0);
    expect(capEngine.playHeatHexBolt()).toBe(true);
    expect(capEngine.playVolatileDetonate()).toBe(true);
    expect(capEngine.playAsherEnrage()).toBe(true);
    expect(capEngine.getTelemetry().activeVoices).toBe(3);
    expect(capEngine.getTelemetry().activeVoices).toBeLessThanOrEqual(MAX_VOICES);
  });

  it('synthesizes Boss ranged_barrage telegraph (rising triple-pip staircase) and trigger (staggered 3-burst volley) with 180ms cooldown and mute guards', () => {
    expect(BOSS_ABILITY_COOLDOWN_MS.ranged_barrage).toEqual({ telegraph: 180, trigger: 180 });

    // Headless & locked no-op guards.
    const headlessEngine = new ProceduralSoundEngine();
    expect(headlessEngine.playBossAbility('ranged_barrage', 'telegraph')).toBe(false);
    expect(headlessEngine.playBossAbility('ranged_barrage', 'trigger')).toBe(false);

    const mockCtx = new MockAudioContext();
    const engine = new ProceduralSoundEngine({
      contextFactory: () => mockCtx,
      seed: 2201,
    });
    expect(engine.playBossAbility('ranged_barrage', 'telegraph')).toBe(false);
    expect(mockCtx.oscillators.length).toBe(0);

    engine.unlock();
    mockCtx.advanceTime(1.0);

    // 1. Telegraph: rising triple-pip bandpass chirp staircase + subtle rising shimmer.
    const teleOscStart = mockCtx.oscillators.length;
    const teleBufStart = mockCtx.bufferSources.length;
    const teleFltStart = mockCtx.filters.length;
    const teleGainStart = mockCtx.gains.length;
    expect(engine.playBossAbility('ranged_barrage', 'telegraph')).toBe(true);

    const teleOscs = mockCtx.oscillators.slice(teleOscStart);
    const teleBufs = mockCtx.bufferSources.slice(teleBufStart);
    const teleFilters = mockCtx.filters.slice(teleFltStart);
    const teleGains = mockCtx.gains.slice(teleGainStart);

    expect(teleOscs.length).toBe(3);
    expect(teleBufs.length).toBe(1);
    expect(teleFilters.length).toBe(4);
    expect(teleGains.length).toBe(4);

    // Verify rising triple-pip spacing (0ms, 75ms, 150ms) and monotonically climbing bandpass chirps.
    const teleBaseTime = 1.0;
    const expectedTeleOffsets = [0, 0.075, 0.15] as const;
    const expectedTeleStartHz = [620, 840, 1140] as const;
    const expectedTeleEndHz = [780, 1060, 1480] as const;
    for (let i = 0; i < 3; i += 1) {
      const pip = teleOscs[i];
      expect(pip?.type).toBe('triangle');
      expect((pip?.startedAt ?? 0) - teleBaseTime).toBeCloseTo(expectedTeleOffsets[i] ?? 0, 5);
      expect(pip?.frequency.ops[0]?.value).toBeCloseTo(expectedTeleStartHz[i] ?? 0, 3);
      expect(pip?.frequency.ops[1]?.op).toBe('exponentialRampToValueAtTime');
      expect(pip?.frequency.ops[1]?.value).toBeCloseTo(expectedTeleEndHz[i] ?? 0, 3);
      expect(teleFilters[i]?.type).toBe('bandpass');
      expect(teleFilters[i]?.Q.value ?? 0).toBeGreaterThanOrEqual(3.0);
    }
    expect(teleBufs[0]?.buffer).toBe(mockCtx.buffers[0]); // white shimmer
    expect(teleFilters[3]?.type).toBe('bandpass');
    for (const g of teleGains) {
      const peak = g.gain.ops[1]?.value ?? 0;
      expect(peak).toBeGreaterThan(0);
      expect(peak).toBeLessThan(0.3);
    }

    // 2. Trigger (independent throttle key — fires immediately without being blocked by telegraph).
    const trigOscStart = mockCtx.oscillators.length;
    const trigBufStart = mockCtx.bufferSources.length;
    const trigFltStart = mockCtx.filters.length;
    const trigGainStart = mockCtx.gains.length;
    expect(engine.playBossAbility('ranged_barrage', 'trigger')).toBe(true);

    const trigOscs = mockCtx.oscillators.slice(trigOscStart);
    const trigBufs = mockCtx.bufferSources.slice(trigBufStart);
    const trigFilters = mockCtx.filters.slice(trigFltStart);
    const trigGains = mockCtx.gains.slice(trigGainStart);

    expect(trigOscs.length).toBe(3);
    expect(trigBufs.length).toBe(3);
    expect(trigFilters.length).toBe(6);
    expect(trigGains.length).toBe(6);

    // Verify 3 well-spaced staggered pitch-drop caustic volley pips (0ms, 68ms, 136ms) + aligned white puffs.
    const expectedTrigOffsets = [0, 0.068, 0.136] as const;
    const expectedTrigStartHz = [1180, 1290, 1420] as const;
    const expectedTrigEndHz = [340, 370, 320] as const;
    for (let i = 0; i < 3; i += 1) {
      const bolt = trigOscs[i];
      const puff = trigBufs[i];
      expect(bolt?.type).toBe('sawtooth');
      expect((bolt?.startedAt ?? 0) - teleBaseTime).toBeCloseTo(expectedTrigOffsets[i] ?? 0, 5);
      expect((puff?.startedAt ?? 0) - teleBaseTime).toBeCloseTo(expectedTrigOffsets[i] ?? 0, 5);
      expect(bolt?.frequency.ops[0]?.value).toBeCloseTo(expectedTrigStartHz[i] ?? 0, 3);
      expect(bolt?.frequency.ops[1]?.op).toBe('exponentialRampToValueAtTime');
      expect(bolt?.frequency.ops[1]?.value).toBeCloseTo(expectedTrigEndHz[i] ?? 0, 3);
      expect(puff?.buffer).toBe(mockCtx.buffers[0]);
      // Zero clipping: each burst's simultaneous tone + noise peak stays safely < 0.45.
      const tonePeak = trigGains[i]?.gain.ops[1]?.value ?? 0;
      const puffPeak = trigGains[3 + i]?.gain.ops[1]?.value ?? 0;
      expect(tonePeak + puffPeak).toBeLessThan(0.45);
    }

    // Node cleanup on ended.
    expect(engine.getTelemetry().activeVoices).toBe(2);
    mockCtx.triggerAllEnded();
    expect(engine.getTelemetry().activeVoices).toBe(0);
    for (const node of [...teleOscs, ...teleBufs, ...teleFilters, ...teleGains, ...trigOscs, ...trigBufs, ...trigFilters, ...trigGains]) {
      expect(node.disconnectCount).toBeGreaterThanOrEqual(1);
    }

    // Cooldown throttling: rapid calls within 180ms allocate zero nodes and re-enable past 180ms.
    const nodesAfterFirst = mockCtx.totalVoiceNodeCount();
    const throttledBefore = engine.getTelemetry().throttledCount;
    mockCtx.advanceTime(0.09); // 90ms < 180ms
    expect(engine.playBossAbility('ranged_barrage', 'telegraph')).toBe(false);
    expect(engine.playBossAbility('ranged_barrage', 'trigger')).toBe(false);
    mockCtx.advanceTime(0.085); // 175ms < 180ms
    expect(engine.playBossAbility('ranged_barrage', 'telegraph')).toBe(false);
    expect(engine.playBossAbility('ranged_barrage', 'trigger')).toBe(false);
    expect(mockCtx.totalVoiceNodeCount()).toBe(nodesAfterFirst);
    expect(engine.getTelemetry().throttledCount).toBe(throttledBefore + 4);

    mockCtx.advanceTime(0.01); // 185ms >= 180ms
    expect(engine.playBossAbility('ranged_barrage', 'telegraph')).toBe(true);
    expect(engine.playBossAbility('ranged_barrage', 'trigger')).toBe(true);

    // Transient render failure rollback does not poison cooldown.
    mockCtx.triggerAllEnded();
    mockCtx.advanceTime(0.2);
    mockCtx.failNextOscillator = true;
    expect(engine.playBossAbility('ranged_barrage', 'trigger')).toBe(false);
    expect(engine.playBossAbility('ranged_barrage', 'trigger')).toBe(true);

    // Mute, zero masterVolume, suspended, and dispose guards allocate zero nodes.
    mockCtx.triggerAllEnded();
    mockCtx.advanceTime(0.25);
    engine.setMuted(true);
    const mutedNodes = mockCtx.totalVoiceNodeCount();
    expect(engine.playBossAbility('ranged_barrage', 'telegraph')).toBe(false);
    expect(engine.playBossAbility('ranged_barrage', 'trigger')).toBe(false);
    expect(mockCtx.totalVoiceNodeCount()).toBe(mutedNodes);
    engine.setMuted(false);

    mockCtx.state = 'suspended';
    const suspendedNodes = mockCtx.totalVoiceNodeCount();
    expect(engine.playBossAbility('ranged_barrage', 'trigger')).toBe(false);
    expect(mockCtx.totalVoiceNodeCount()).toBe(suspendedNodes);
    mockCtx.state = 'running';

    engine.dispose();
    const disposedNodes = mockCtx.totalVoiceNodeCount();
    expect(engine.playBossAbility('ranged_barrage', 'telegraph')).toBe(false);
    expect(engine.playBossAbility('ranged_barrage', 'trigger')).toBe(false);
    expect(mockCtx.totalVoiceNodeCount()).toBe(disposedNodes);

    assertExponentialRampIronLaw(mockCtx.allParamOps);
    for (const gainNode of mockCtx.gains.slice(2)) {
      const ops = gainNode.gain.ops;
      const last = ops[ops.length - 1];
      const prev = ops[ops.length - 2];
      expect(prev?.op).toBe('exponentialRampToValueAtTime');
      expect(prev?.value).toBeGreaterThanOrEqual(0.0001);
      expect(last?.op).toBe('linearRampToValueAtTime');
      expect(last?.value).toBe(0);
      if (last && prev) {
        expect(last.time - prev.time).toBeCloseTo(0.005, 5);
      }
    }
  });

  it('synthesizes Boss shield_tether telegraph (crystalline dual-osc lock sweep) and trigger (glass chord snap + steady fifth lock hum) distinct from summon', () => {
    expect(BOSS_ABILITY_COOLDOWN_MS.shield_tether).toEqual({ telegraph: 200, trigger: 200 });

    const mockCtx = new MockAudioContext();
    const engine = new ProceduralSoundEngine({
      contextFactory: () => mockCtx,
      seed: 2202,
    });
    engine.unlock();
    mockCtx.advanceTime(1.0);

    // 1. Telegraph: crystalline/metallic dual-oscillator rising phase-lock sweep, pure tonal (0 noise).
    const teleOscStart = mockCtx.oscillators.length;
    const teleBufStart = mockCtx.bufferSources.length;
    const teleFltStart = mockCtx.filters.length;
    const teleGainStart = mockCtx.gains.length;
    expect(engine.playBossAbility('shield_tether', 'telegraph')).toBe(true);

    const teleOscs = mockCtx.oscillators.slice(teleOscStart);
    const teleBufs = mockCtx.bufferSources.slice(teleBufStart);
    const teleFilters = mockCtx.filters.slice(teleFltStart);
    const teleGains = mockCtx.gains.slice(teleGainStart);

    expect(teleOscs.length).toBe(2);
    expect(teleBufs.length).toBe(0);
    expect(teleFilters.length).toBe(1);
    expect(teleGains.length).toBe(2);

    expect(teleOscs[0]?.type).toBe('sine');
    expect(teleOscs[0]?.frequency.ops[0]?.value).toBeCloseTo(540, 3);
    expect(teleOscs[0]?.frequency.ops[1]?.value).toBeCloseTo(1080, 3);

    expect(teleOscs[1]?.type).toBe('triangle');
    expect(teleOscs[1]?.frequency.ops[0]?.value).toBeCloseTo(816, 3);
    expect(teleOscs[1]?.frequency.ops[1]?.value).toBeCloseTo(1624, 3);
    expect(teleFilters[0]?.type).toBe('bandpass');
    expect(teleFilters[0]?.Q.value).toBeCloseTo(4.5, 4);

    const telePeakSum = teleGains.reduce((acc, g) => acc + (g.gain.ops[1]?.value ?? 0), 0);
    expect(telePeakSum).toBeLessThan(0.5);

    // 2. Trigger: metallic-glass harmonic chord snap + steady fifth lock hum with sustain plateau.
    const trigOscStart = mockCtx.oscillators.length;
    const trigBufStart = mockCtx.bufferSources.length;
    const trigFltStart = mockCtx.filters.length;
    const trigGainStart = mockCtx.gains.length;
    expect(engine.playBossAbility('shield_tether', 'trigger')).toBe(true);

    const trigOscs = mockCtx.oscillators.slice(trigOscStart);
    const trigBufs = mockCtx.bufferSources.slice(trigBufStart);
    const trigFilters = mockCtx.filters.slice(trigFltStart);
    const trigGains = mockCtx.gains.slice(trigGainStart);

    expect(trigOscs.length).toBe(4);
    expect(trigBufs.length).toBe(1);
    expect(trigFilters.length).toBe(3);
    expect(trigGains.length).toBe(5);

    // High crystalline chord snap partials at t = 0.
    expect(trigOscs[0]?.type).toBe('sine');
    expect(trigOscs[0]?.frequency.ops[0]?.value).toBeCloseTo(1760, 3);
    expect(trigOscs[0]?.frequency.ops[1]?.value).toBeCloseTo(1568, 3);
    expect(trigOscs[1]?.type).toBe('triangle');
    expect(trigOscs[1]?.frequency.ops[0]?.value).toBeCloseTo(2637, 3);
    expect(trigOscs[1]?.frequency.ops[1]?.value).toBeCloseTo(2349, 3);
    expect(trigFilters[0]?.type).toBe('bandpass');
    expect(trigFilters[0]?.Q.value).toBeCloseTo(5.0, 4);

    // Steady lock hum fifth (440 Hz sine + 660 Hz triangle) starting at +20ms with steady pitch & sustain hold.
    expect((trigOscs[2]?.startedAt ?? 0) - 1.0).toBeCloseTo(0.02, 5);
    expect(trigOscs[2]?.type).toBe('sine');
    expect(trigOscs[2]?.frequency.ops.length).toBe(1); // steady pitch, no glide
    expect(trigOscs[2]?.frequency.ops[0]?.value).toBeCloseTo(440, 3);

    expect((trigOscs[3]?.startedAt ?? 0) - 1.0).toBeCloseTo(0.02, 5);
    expect(trigOscs[3]?.type).toBe('triangle');
    expect(trigOscs[3]?.frequency.ops.length).toBe(1); // steady fifth, no glide
    expect(trigOscs[3]?.frequency.ops[0]?.value).toBeCloseTo(660, 3);

    // Sustain plateau verification on lock hum gains (setValueAtTime holds peak before exponential decay).
    const humGainOps = trigGains[2]?.gain.ops ?? [];
    expect(humGainOps[1]?.op).toBe('linearRampToValueAtTime');
    expect(humGainOps[2]?.op).toBe('setValueAtTime');
    expect(humGainOps[2]?.value).toBeCloseTo(humGainOps[1]?.value ?? -1, 5);
    expect((humGainOps[2]?.time ?? 0) - (humGainOps[1]?.time ?? 0)).toBeCloseTo(0.11, 4);

    // Crisp high-passed white glass snap transient.
    expect(trigBufs[0]?.buffer).toBe(mockCtx.buffers[0]);
    expect(trigFilters[2]?.type).toBe('highpass');
    expect(trigFilters[2]?.frequency.ops[0]?.value).toBeCloseTo(4200, 3);

    // Clearly distinct from summon (1 osc, 0 noise, 0 filters).
    const sumOscStart = mockCtx.oscillators.length;
    const sumBufStart = mockCtx.bufferSources.length;
    const sumFltStart = mockCtx.filters.length;
    expect(engine.playBossAbility('summon', 'trigger')).toBe(true);
    expect(mockCtx.oscillators.length - sumOscStart).toBe(1);
    expect(mockCtx.bufferSources.length - sumBufStart).toBe(0);
    expect(mockCtx.filters.length - sumFltStart).toBe(0);

    // Cooldown throttling: 200ms per phase blocks rapid spam with zero allocations.
    mockCtx.triggerAllEnded();
    const nodesAfterInitial = mockCtx.totalVoiceNodeCount();
    const throttledBefore = engine.getTelemetry().throttledCount;
    mockCtx.advanceTime(0.19); // 190ms < 200ms
    expect(engine.playBossAbility('shield_tether', 'telegraph')).toBe(false);
    expect(engine.playBossAbility('shield_tether', 'trigger')).toBe(false);
    expect(mockCtx.totalVoiceNodeCount()).toBe(nodesAfterInitial);
    expect(engine.getTelemetry().throttledCount).toBe(throttledBefore + 2);

    mockCtx.advanceTime(0.015); // 205ms >= 200ms
    expect(engine.playBossAbility('shield_tether', 'telegraph')).toBe(true);
    expect(engine.playBossAbility('shield_tether', 'trigger')).toBe(true);

    // Mute silence guard allocates zero nodes.
    mockCtx.triggerAllEnded();
    mockCtx.advanceTime(0.25);
    engine.setMuted(true);
    const mutedNodes = mockCtx.totalVoiceNodeCount();
    expect(engine.playBossAbility('shield_tether', 'telegraph')).toBe(false);
    expect(engine.playBossAbility('shield_tether', 'trigger')).toBe(false);
    expect(mockCtx.totalVoiceNodeCount()).toBe(mutedNodes);
    engine.setMuted(false);

    assertExponentialRampIronLaw(mockCtx.allParamOps);
    for (const gainNode of mockCtx.gains.slice(2)) {
      const ops = gainNode.gain.ops;
      const last = ops[ops.length - 1];
      const prev = ops[ops.length - 2];
      expect(prev?.op).toBe('exponentialRampToValueAtTime');
      expect(prev?.value).toBeGreaterThanOrEqual(0.0001);
      expect(last?.op).toBe('linearRampToValueAtTime');
      expect(last?.value).toBe(0);
      if (last && prev) {
        expect(last.time - prev.time).toBeCloseTo(0.005, 5);
      }
    }
  });

  it('synthesizes Boss charge_interrupt telegraph (hydraulic vent + low iron groan) and trigger (hydraulic slam + 3-step descending clang stagger)', () => {
    expect(BOSS_ABILITY_COOLDOWN_MS.charge_interrupt).toEqual({ telegraph: 180, trigger: 200 });

    const mockCtx = new MockAudioContext();
    const engine = new ProceduralSoundEngine({
      contextFactory: () => mockCtx,
      seed: 2203,
    });
    engine.unlock();
    mockCtx.advanceTime(1.0);

    // 1. Telegraph: low iron groan + white bandpass hydraulic pressure vent.
    const teleOscStart = mockCtx.oscillators.length;
    const teleBufStart = mockCtx.bufferSources.length;
    const teleFltStart = mockCtx.filters.length;
    const teleGainStart = mockCtx.gains.length;
    expect(engine.playBossAbility('charge_interrupt', 'telegraph')).toBe(true);

    const teleOscs = mockCtx.oscillators.slice(teleOscStart);
    const teleBufs = mockCtx.bufferSources.slice(teleBufStart);
    const teleFilters = mockCtx.filters.slice(teleFltStart);
    const teleGains = mockCtx.gains.slice(teleGainStart);

    expect(teleOscs.length).toBe(2);
    expect(teleBufs.length).toBe(1);
    expect(teleFilters.length).toBe(2);
    expect(teleGains.length).toBe(3);

    expect(teleOscs[0]?.type).toBe('sawtooth');
    expect(teleOscs[0]?.frequency.ops[0]?.value).toBeCloseTo(108, 3);
    expect(teleOscs[0]?.frequency.ops[1]?.value).toBeCloseTo(76, 3);
    expect(teleOscs[1]?.type).toBe('triangle');
    expect(teleOscs[1]?.frequency.ops[0]?.value).toBeCloseTo(72, 3);
    expect(teleOscs[1]?.frequency.ops[1]?.value).toBeCloseTo(54, 3);
    expect(teleBufs[0]?.buffer).toBe(mockCtx.buffers[0]); // white vent hiss
    expect(teleFilters[0]?.type).toBe('lowpass');
    expect(teleFilters[1]?.type).toBe('bandpass');
    expect(teleFilters[1]?.frequency.ops[0]?.value).toBeCloseTo(2600, 3);
    expect(teleFilters[1]?.frequency.ops[1]?.value).toBeCloseTo(940, 3);

    const telePeakSum = teleGains.reduce((acc, g) => acc + (g.gain.ops[1]?.value ?? 0), 0);
    expect(telePeakSum).toBeLessThan(0.65);

    // 2. Trigger: delegates to zero-GC playBossInterruptStagger() (armor-break drop + crack + 2-step downward confirmation chime).
    const trigOscStart = mockCtx.oscillators.length;
    const trigBufStart = mockCtx.bufferSources.length;
    const trigFltStart = mockCtx.filters.length;
    const trigGainStart = mockCtx.gains.length;
    expect(engine.playBossAbility('charge_interrupt', 'trigger')).toBe(true);

    const trigOscs = mockCtx.oscillators.slice(trigOscStart);
    const trigBufs = mockCtx.bufferSources.slice(trigBufStart);
    const trigFilters = mockCtx.filters.slice(trigFltStart);
    const trigGains = mockCtx.gains.slice(trigGainStart);

    expect(trigOscs.length).toBe(4);
    expect(trigBufs.length).toBe(2);
    expect(trigFilters.length).toBe(4);
    expect(trigGains.length).toBe(6);

    // Core armor-break drop (142 -> 42 Hz * pitch sine) + white BP shatter crack + pink LP recoil rumble.
    expect(trigOscs[0]?.type).toBe('sine');
    const pitch = (trigOscs[0]?.frequency.ops[0]?.value ?? 0) / 142;
    expect(pitch).toBeGreaterThanOrEqual(0.95);
    expect(pitch).toBeLessThanOrEqual(1.05);
    expect(trigOscs[0]?.frequency.ops[1]?.value).toBeCloseTo(42 * pitch, 3);
    expect(trigBufs[0]?.buffer).toBe(mockCtx.buffers[0]); // white shatter crack
    expect(trigBufs[1]?.buffer).toBe(mockCtx.buffers[1]); // pink recoil rumble

    // Armor crack + 2 staggered descending confirmation chimes (+0ms 1480->380, +26ms 1046->880, +105ms 784->523 * pitch).
    const stepOffsets = [0, 0.026, 0.105] as const;
    const stepStarts = [1480, 1046, 784] as const;
    const stepEnds = [380, 880, 523] as const;
    for (let i = 0; i < 3; i += 1) {
      const layer = trigOscs[i + 1];
      expect((layer?.startedAt ?? 0) - 1.0).toBeCloseTo(stepOffsets[i] ?? 0, 5);
      expect(layer?.frequency.ops[0]?.value).toBeCloseTo((stepStarts[i] ?? 0) * pitch, 3);
      expect(layer?.frequency.ops[1]?.value).toBeCloseTo((stepEnds[i] ?? 0) * pitch, 3);
    }

    // Safe gain headroom: every individual peak < 0.35 and initial simultaneous slam sum < 0.75.
    for (const g of trigGains) {
      const peak = g.gain.ops[1]?.value ?? 0;
      expect(peak).toBeGreaterThan(0);
      expect(peak).toBeLessThan(0.35);
    }
    const slamSimultaneousSum =
      (trigGains[0]?.gain.ops[1]?.value ?? 0) +
      (trigGains[1]?.gain.ops[1]?.value ?? 0) +
      (trigGains[4]?.gain.ops[1]?.value ?? 0) +
      (trigGains[5]?.gain.ops[1]?.value ?? 0);
    expect(slamSimultaneousSum).toBeLessThan(0.75);

    // Cooldown verification: 180ms telegraph, 200ms trigger.
    mockCtx.triggerAllEnded();
    const nodesAfterFirst = mockCtx.totalVoiceNodeCount();
    mockCtx.advanceTime(0.175); // 175ms < 180ms & < 200ms
    expect(engine.playBossAbility('charge_interrupt', 'telegraph')).toBe(false);
    expect(engine.playBossAbility('charge_interrupt', 'trigger')).toBe(false);
    expect(mockCtx.totalVoiceNodeCount()).toBe(nodesAfterFirst);

    mockCtx.advanceTime(0.01); // 185ms >= 180ms (telegraph re-enabled, trigger still throttled < 200ms)
    expect(engine.playBossAbility('charge_interrupt', 'telegraph')).toBe(true);
    expect(engine.playBossAbility('charge_interrupt', 'trigger')).toBe(false);

    mockCtx.advanceTime(0.02); // 205ms >= 200ms (trigger re-enabled)
    expect(engine.playBossAbility('charge_interrupt', 'trigger')).toBe(true);

    // Mute guard allocates zero nodes.
    mockCtx.triggerAllEnded();
    mockCtx.advanceTime(0.3);
    engine.setMuted(true);
    const mutedNodes = mockCtx.totalVoiceNodeCount();
    expect(engine.playBossAbility('charge_interrupt', 'telegraph')).toBe(false);
    expect(engine.playBossAbility('charge_interrupt', 'trigger')).toBe(false);
    expect(mockCtx.totalVoiceNodeCount()).toBe(mutedNodes);
    engine.setMuted(false);

    assertExponentialRampIronLaw(mockCtx.allParamOps);
    for (const gainNode of mockCtx.gains.slice(2)) {
      const ops = gainNode.gain.ops;
      const last = ops[ops.length - 1];
      const prev = ops[ops.length - 2];
      expect(prev?.op).toBe('exponentialRampToValueAtTime');
      expect(prev?.value).toBeGreaterThanOrEqual(0.0001);
      expect(last?.op).toBe('linearRampToValueAtTime');
      expect(last?.value).toBe(0);
      if (last && prev) {
        expect(last.time - prev.time).toBeCloseTo(0.005, 5);
      }
    }
  });

  it('synthesizes Boss rule_override telegraph (low-brass sub-fifth swell) and trigger (anvil strike + dark brass power chord) with priority-4 preemption, bounded gains, and SimEvent dispatch', () => {
    expect(BOSS_ABILITY_COOLDOWN_MS.rule_override).toEqual({ telegraph: 320, trigger: 360 });

    const mockCtx = new MockAudioContext();
    const engine = new ProceduralSoundEngine({
      contextFactory: () => mockCtx,
      seed: 2204,
    });
    engine.unlock();
    mockCtx.advanceTime(1.0);

    // 1. Telegraph: ominous slow low-brass (65.4 / 66.1 / 98.1 Hz) + 49 Hz sub-fifth + pink LP swell.
    const teleOscStart = mockCtx.oscillators.length;
    const teleBufStart = mockCtx.bufferSources.length;
    const teleFltStart = mockCtx.filters.length;
    const teleGainStart = mockCtx.gains.length;
    expect(engine.playBossAbility('rule_override', 'telegraph')).toBe(true);

    const teleOscs = mockCtx.oscillators.slice(teleOscStart);
    const teleBufs = mockCtx.bufferSources.slice(teleBufStart);
    const teleFilters = mockCtx.filters.slice(teleFltStart);
    const teleGains = mockCtx.gains.slice(teleGainStart);

    expect(teleOscs.length).toBe(4);
    expect(teleBufs.length).toBe(1);
    expect(teleFilters.length).toBe(4);
    expect(teleGains.length).toBe(5);

    expect(teleOscs.map((o) => o.type)).toEqual(['sawtooth', 'sawtooth', 'triangle', 'sine']);
    expect(teleOscs.map((o) => o.frequency.ops[0]?.value)).toEqual([65.4, 66.1, 98.1, 49]);
    expect(teleBufs[0]?.buffer).toBe(mockCtx.buffers[1]); // pink dark swell
    for (const flt of teleFilters) {
      expect(flt.type).toBe('lowpass');
    }
    // Slow ominous attack (~140ms) on brass sawtooths.
    expect((teleGains[0]?.gain.ops[1]?.time ?? 0) - (teleGains[0]?.gain.ops[0]?.time ?? 0)).toBeCloseTo(
      0.14,
      4,
    );
    const teleSum = teleGains.reduce((acc, g) => acc + (g.gain.ops[1]?.value ?? 0), 0);
    expect(teleSum).toBeLessThan(0.65);

    // 2. Trigger: solemn industrial anvil strike + dark low-brass C2/G2/C3 power chord, safely gain-bounded.
    const trigOscStart = mockCtx.oscillators.length;
    const trigBufStart = mockCtx.bufferSources.length;
    const trigFltStart = mockCtx.filters.length;
    const trigGainStart = mockCtx.gains.length;
    expect(engine.playBossAbility('rule_override', 'trigger')).toBe(true);

    const trigOscs = mockCtx.oscillators.slice(trigOscStart);
    const trigBufs = mockCtx.bufferSources.slice(trigBufStart);
    const trigFilters = mockCtx.filters.slice(trigFltStart);
    const trigGains = mockCtx.gains.slice(trigGainStart);

    expect(trigOscs.length).toBe(6);
    expect(trigBufs.length).toBe(2);
    expect(trigFilters.length).toBe(7);
    expect(trigGains.length).toBe(8);

    // Anvil strike (sub drop + high-Q iron ring 1180 Hz + inharmonic steel overtone 2840 Hz).
    expect(trigOscs[0]?.type).toBe('sine');
    expect(trigOscs[0]?.frequency.ops[0]?.value).toBeCloseTo(98, 3);
    expect(trigOscs[0]?.frequency.ops[1]?.value).toBeCloseTo(36, 3);
    expect(trigOscs[1]?.type).toBe('square');
    expect(trigOscs[1]?.frequency.ops[0]?.value).toBeCloseTo(1180, 3);
    expect(trigFilters[0]?.type).toBe('bandpass');
    expect(trigFilters[0]?.Q.value).toBeCloseTo(6.5, 4);
    expect(trigOscs[2]?.type).toBe('triangle');
    expect(trigOscs[2]?.frequency.ops[0]?.value).toBeCloseTo(2840, 3);
    expect(trigFilters[1]?.type).toBe('highpass');

    // Dark low-brass power chord (C2 65.4 / G2 98.1 / C3 130.8) blossoming at +18ms..+22ms.
    expect(trigOscs[3]?.type).toBe('sawtooth');
    expect(trigOscs[3]?.frequency.ops[0]?.value).toBeCloseTo(65.4, 3);
    expect(trigOscs[4]?.type).toBe('sawtooth');
    expect(trigOscs[4]?.frequency.ops[0]?.value).toBeCloseTo(98.1, 3);
    expect(trigOscs[5]?.type).toBe('triangle');
    expect(trigOscs[5]?.frequency.ops[0]?.value).toBeCloseTo(130.8, 3);
    expect(trigBufs[0]?.buffer).toBe(mockCtx.buffers[0]); // white hammer spark
    expect(trigBufs[1]?.buffer).toBe(mockCtx.buffers[1]); // pink industrial tail

    // Gain safety bound under dense Tide 20 combat: every layer < 0.25 and total sum across ALL 8 layers < 0.85.
    let allLayersPeakSum = 0;
    for (const g of trigGains) {
      const peak = g.gain.ops[1]?.value ?? 0;
      expect(peak).toBeGreaterThan(0);
      expect(peak).toBeLessThan(0.25);
      allLayersPeakSum += peak;
    }
    expect(allLayersPeakSum).toBeLessThan(0.85);

    // Cooldown throttling (320ms telegraph / 360ms trigger) + single-voice tail replacement at +370ms.
    const firstAnvilOsc = trigOscs[0];
    const stopsBeforeReplace = firstAnvilOsc?.stopCalls ?? 0;
    const nodesAfterFirst = mockCtx.totalVoiceNodeCount();

    mockCtx.advanceTime(0.31); // 310ms < 320ms & < 360ms
    expect(engine.playBossAbility('rule_override', 'telegraph')).toBe(false);
    expect(engine.playBossAbility('rule_override', 'trigger')).toBe(false);
    expect(mockCtx.totalVoiceNodeCount()).toBe(nodesAfterFirst);

    mockCtx.advanceTime(0.06); // 370ms >= 360ms (previous 638ms trigger tail still active -> singleVoice replaces cleanly)
    expect(engine.playBossAbility('rule_override', 'trigger')).toBe(true);
    expect(firstAnvilOsc?.stopCalls ?? 0).toBeGreaterThan(stopsBeforeReplace);
    expect(firstAnvilOsc?.stoppedAt ?? Number.POSITIVE_INFINITY).toBeLessThanOrEqual(
      mockCtx.currentTime + 0.006,
    );
    expect(firstAnvilOsc?.disconnectCount ?? 0).toBe(0);
    mockCtx.advanceTime(0.007);
    expect(engine.getTelemetry().activeVoices).toBeGreaterThanOrEqual(1);
    expect(firstAnvilOsc?.disconnectCount ?? 0).toBeGreaterThanOrEqual(1);

    // Priority-4 preemption: rule_override trigger cuts cleanly through a full MAX_VOICES pool of priority-3 voices.
    const capCtx = new MockAudioContext();
    const capEngine = new ProceduralSoundEngine({
      contextFactory: () => capCtx,
      seed: 2205,
    });
    capEngine.unlock();
    capCtx.advanceTime(1.0);
    for (let i = 0; i < MAX_VOICES; i += 1) {
      expect(capEngine.playOverheatBlast()).toBe(true);
    }
    expect(capEngine.getTelemetry().activeVoices).toBe(MAX_VOICES);
    expect(capEngine.playBossAbility('rule_override', 'telegraph')).toBe(false); // priority 2 blocked by priority-3 pool
    expect(capEngine.playBossAbility('rule_override', 'trigger')).toBe(true); // priority 4 preempts cleanly
    expect(capEngine.getTelemetry().activeVoices).toBe(MAX_VOICES);

    // Full SimEvent consumeSimEvents dispatch for all 4 new Boss #2-#4 abilities (telegraph + trigger).
    mockCtx.triggerAllEnded();
    mockCtx.advanceTime(1.0);
    const newAbilities: readonly BossAbilityKind[] = [
      'ranged_barrage',
      'shield_tether',
      'charge_interrupt',
      'rule_override',
    ];
    const phases: readonly BossAbilityPhase[] = ['telegraph', 'trigger'];
    const beforeSimDispatch = engine.getTelemetry().playedCount;
    for (const abilityKind of newAbilities) {
      for (const phase of phases) {
        const event: SimEvent = {
          type: 'boss_ability',
          tick: 1200,
          targetId: 900,
          kind: 'tidebringer-ashencrown',
          abilityKind,
          phase,
          x: 640,
          y: 220,
          value: 3,
        };
        engine.consumeSimEvents([event]);
      }
    }
    expect(engine.getTelemetry().playedCount - beforeSimDispatch).toBe(8);

    // Muted consumeSimEvents allocates zero nodes across all 4 new abilities.
    mockCtx.triggerAllEnded();
    mockCtx.advanceTime(1.0);
    engine.setMuted(true);
    const mutedNodes = mockCtx.totalVoiceNodeCount();
    engine.consumeSimEvents(
      newAbilities.flatMap((abilityKind) =>
        phases.map(
          (phase): SimEvent => ({
            type: 'boss_ability',
            tick: 1300,
            targetId: 900,
            kind: 'tidebringer-ashencrown',
            abilityKind,
            phase,
            x: 640,
            y: 220,
            value: 1,
          }),
        ),
      ),
    );
    expect(mockCtx.totalVoiceNodeCount()).toBe(mutedNodes);
    engine.setMuted(false);

    assertExponentialRampIronLaw(mockCtx.allParamOps);
    for (const gainNode of mockCtx.gains.slice(2)) {
      assertVoiceGainTailHygiene(gainNode);
    }
  });

  it('keeps all 4 new Boss #2-#4 abilities acoustically distinct from each other and from heat_flare, lunge_surge, and summon', () => {
    const mockCtx = new MockAudioContext();
    const engine = new ProceduralSoundEngine({
      contextFactory: () => mockCtx,
      seed: 2206,
    });
    engine.unlock();
    mockCtx.advanceTime(1.0);

    const whiteBuffer = mockCtx.buffers[0];
    const pinkBuffer = mockCtx.buffers[1];

    const captureBossCue = (abilityKind: BossAbilityKind, phase: BossAbilityPhase) => {
      const baseTime = mockCtx.currentTime;
      const oscStart = mockCtx.oscillators.length;
      const bufStart = mockCtx.bufferSources.length;
      const fltStart = mockCtx.filters.length;
      expect(engine.playBossAbility(abilityKind, phase)).toBe(true);

      const oscs = mockCtx.oscillators.slice(oscStart);
      const bufs = mockCtx.bufferSources.slice(bufStart);
      const filters = mockCtx.filters.slice(fltStart);
      const shapes = oscs.map((o) => o.type).join('+');
      const directions = oscs
        .map((o) => {
          const s = o.frequency.ops[0]?.value ?? 0;
          const e = o.frequency.ops[1]?.value ?? s;
          return e > s ? 'up' : e < s ? 'down' : 'flat';
        })
        .join('+');
      const offsets = oscs.map((o) => Math.round(((o.startedAt ?? baseTime) - baseTime) * 1000)).join(',');
      const noiseColors =
        bufs
          .map((b) => (b.buffer === pinkBuffer ? 'pink' : b.buffer === whiteBuffer ? 'white' : 'other'))
          .join('+') || 'none';
      const filterTypes = filters.map((f) => f.type).join('+') || 'none';

      mockCtx.triggerAllEnded();
      mockCtx.advanceTime(0.5);
      return `${shapes}|${directions}|${offsets}|${noiseColors}|${filterTypes}`;
    };

    const fingerprints = new Map<string, string>();
    const allCombos: ReadonlyArray<readonly [BossAbilityKind, BossAbilityPhase]> = [
      ['heat_flare', 'telegraph'],
      ['heat_flare', 'trigger'],
      ['lunge_surge', 'telegraph'],
      ['lunge_surge', 'trigger'],
      ['summon', 'trigger'],
      ['ranged_barrage', 'telegraph'],
      ['ranged_barrage', 'trigger'],
      ['shield_tether', 'telegraph'],
      ['shield_tether', 'trigger'],
      ['charge_interrupt', 'telegraph'],
      ['charge_interrupt', 'trigger'],
      ['rule_override', 'telegraph'],
      ['rule_override', 'trigger'],
    ];

    for (const [abilityKind, phase] of allCombos) {
      fingerprints.set(`${abilityKind}:${phase}`, captureBossCue(abilityKind, phase));
    }

    // All 13 distinct boss ability cues (including all 8 new Boss #2-#4 cues) have pairwise unique fingerprints.
    const uniqueFingerprints = new Set(fingerprints.values());
    expect(uniqueFingerprints.size).toBe(allCombos.length);

    // Explicit contrast checks requested for Boss #2-#4 clarity.
    expect(fingerprints.get('ranged_barrage:telegraph')).not.toBe(
      fingerprints.get('heat_flare:telegraph'),
    );
    expect(fingerprints.get('ranged_barrage:trigger')).not.toBe(
      fingerprints.get('heat_flare:trigger'),
    );
    expect(fingerprints.get('shield_tether:trigger')).not.toBe(fingerprints.get('summon:trigger'));
    expect(fingerprints.get('charge_interrupt:trigger')).not.toBe(
      fingerprints.get('lunge_surge:trigger'),
    );
    expect(fingerprints.get('rule_override:trigger')).not.toBe(
      fingerprints.get('rule_override:telegraph'),
    );
  });

  it('plays Ashencrown climax 6-stage death + brass victory fanfare and ascends rule_override decree pitch across Laws 1/2/3', () => {
    const mockCtx = new MockAudioContext();
    const engine = new ProceduralSoundEngine({
      contextFactory: () => mockCtx,
      seed: 202612,
    });
    engine.unlock();
    mockCtx.advanceTime(1.0);

    // 1. Law 1 -> Law 2 -> Law 3 rule_override trigger ascends fundamental frequencies strictly
    const roots: number[] = [];
    for (const lawIdx of [1, 2, 3] as const) {
      const oscBefore = mockCtx.oscillators.length;
      expect(engine.playBossAbility('rule_override', 'trigger', lawIdx)).toBe(true);
      const added = mockCtx.oscillators.slice(oscBefore);
      expect(added.length).toBeGreaterThanOrEqual(4);
      roots.push(added[0]!.frequency.ops[0]!.value);
      mockCtx.triggerAllEnded();
      mockCtx.advanceTime(0.5);
    }
    expect(roots[1]!).toBeGreaterThan(roots[0]!);
    expect(roots[2]!).toBeGreaterThan(roots[1]!);

    // 2. consumeSimEvents kill(isBoss: true, kind: 'tidebringer-ashencrown') triggers playBossClimaxDeath with +580ms D-major brass victory triad
    const baseTime = mockCtx.currentTime;
    const oscBefore = mockCtx.oscillators.length;
    const bufBefore = mockCtx.bufferSources.length;
    engine.consumeSimEvents([
      {
        type: 'kill',
        tick: 2400,
        targetId: 2001,
        kind: 'tidebringer-ashencrown',
        x: 270,
        y: 340,
        radius: 51,
        angle: -Math.PI / 2,
        overkillDamage: 30,
        isCrit: true,
        isBoss: true,
        isSplit: false,
        reward: 220,
      },
    ]);
    const climaxOscs = mockCtx.oscillators.slice(oscBefore);
    const climaxBufs = mockCtx.bufferSources.slice(bufBefore);
    expect(climaxOscs.length).toBe(9);
    expect(climaxBufs.length).toBe(4);
    // Verify brass victory chord starts at +580ms..+615ms with D3/A3/D4/F#4 frequencies
    const fanfareOscs = climaxOscs.filter((o) => (o.startedAt ?? baseTime) - baseTime >= 0.57);
    expect(fanfareOscs.length).toBe(4);
    const fanfareFreqs = fanfareOscs.map((o) => Math.round(o.frequency.ops[0]!.value));
    expect(fanfareFreqs).toEqual([147, 220, 294, 370]);

    // 3. Muted playBossClimaxDeath allocates zero audio nodes
    mockCtx.triggerAllEnded();
    mockCtx.advanceTime(1.0);
    engine.setMuted(true);
    const mutedNodes = mockCtx.totalVoiceNodeCount();
    expect(engine.playBossClimaxDeath()).toBe(false);
    expect(mockCtx.totalVoiceNodeCount()).toBe(mutedNodes);
    engine.setMuted(false);

    // 4. Strict exponentialRamp iron law & voice cap across all generated nodes
    assertExponentialRampIronLaw(mockCtx.allParamOps);
    expect(engine.getTelemetry().activeVoices).toBeLessThanOrEqual(MAX_VOICES);
  });

  it('Commit #43: differentiates all 4 Tidebringer acoustic profiles across warning, spawn, phase change, and non-climax death while keeping Ironspine/default bit-identical', () => {
    const mockCtx = new MockAudioContext();
    const engine = new ProceduralSoundEngine({ contextFactory: () => mockCtx });
    engine.unlock();

    // 1. boss_warning via consumeSimEvents differentiates T5 (55Hz), T10 (73.4Hz), T15 (46Hz), T20 (36.7Hz)
    const warningRoots: number[] = [];
    for (const tide of [5, 10, 15, 20]) {
      const oscBefore = mockCtx.oscillators.length;
      engine.consumeSimEvents([
        {
          type: 'boss_warning',
          tick: tide * 100,
          tide,
          name: tide === 5 ? '铁脊执潮者' : tide === 10 ? '灰幕铸潮者' : tide === 15 ? '蚀壁冲潮者' : '终烬执潮者',
        },
      ]);
      const added = mockCtx.oscillators.slice(oscBefore);
      expect(added.length, `T${tide} warning allocates exact 4 chord oscillators`).toBe(4);
      warningRoots.push(Math.round(added[0]!.frequency.ops[0]!.value * 10) / 10);
      mockCtx.triggerAllEnded();
      mockCtx.advanceTime(2.0);
    }
    expect(warningRoots).toEqual([55, 73.4, 46, 36.7]);
    expect(new Set(warningRoots).size).toBe(4);

    // 2. boss_spawn via consumeSimEvents differentiates all 4 Boss names while preserving 55/55.8Hz default
    const spawnRoots: number[] = [];
    for (const [idx, name] of ['铁脊执潮者', '灰幕铸潮者', '蚀壁冲潮者', '终烬执潮者'].entries()) {
      const oscBefore = mockCtx.oscillators.length;
      engine.consumeSimEvents([
        {
          type: 'boss_spawn',
          tick: 1000 + idx * 100,
          bossId: 4300 + idx,
          name,
          formIndex: 1,
          x: 270,
          y: 120,
        },
      ]);
      const added = mockCtx.oscillators.slice(oscBefore);
      expect(added.length, `${name} spawn allocates exact 2 oscillators`).toBe(2);
      spawnRoots.push(Math.round(added[0]!.frequency.ops[0]!.value * 10) / 10);
      mockCtx.triggerAllEnded();
      mockCtx.advanceTime(2.0);
    }
    expect(spawnRoots).toEqual([55, 73.4, 46, 36.7]);
    expect(new Set(spawnRoots).size).toBe(4);

    // 3. boss_phase_change differentiates all 4 Boss kinds (Ironspine 84Hz, Veilcaster >95Hz, Breachfang <75Hz, Ashencrown ~91Hz)
    const phaseRoots: number[] = [];
    for (const [idx, kind] of [
      'tidebringer-ironspine',
      'tidebringer-veilcaster',
      'tidebringer-breachfang',
      'tidebringer-ashencrown',
    ].entries()) {
      const oscBefore = mockCtx.oscillators.length;
      engine.consumeSimEvents([
        {
          type: 'boss_phase_change',
          tick: 2000 + idx * 100,
          targetId: 4400 + idx,
          kind,
          name: kind,
          fromForm: 1,
          toForm: 2,
          phaseName: 'P2',
          shieldGranted: 0,
        },
      ]);
      const added = mockCtx.oscillators.slice(oscBefore);
      expect(added.length).toBe(4);
      phaseRoots.push(Math.round(added[0]!.frequency.ops[0]!.value));
      mockCtx.triggerAllEnded();
      mockCtx.advanceTime(1.0);
    }
    expect(phaseRoots[0]).toBe(84); // Ironspine bit-identical
    expect(phaseRoots[1]!).toBeGreaterThan(95); // Veilcaster bright prism
    expect(phaseRoots[2]!).toBeLessThan(75); // Breachfang heavy abyssal
    expect(new Set(phaseRoots).size).toBe(4);

    // 4. Non-climax boss kill differentiates Ironspine (standard 1720Hz debris), Veilcaster (heavy prism >2100Hz), Breachfang (abyssal <1400Hz)
    const deathDebrisHz: number[] = [];
    for (const [idx, kind] of [
      'tidebringer-ironspine',
      'tidebringer-veilcaster',
      'tidebringer-breachfang',
    ].entries()) {
      const oscBefore = mockCtx.oscillators.length;
      const bufBefore = mockCtx.bufferSources.length;
      engine.consumeSimEvents([
        {
          type: 'kill',
          tick: 3000 + idx * 100,
          targetId: 4500 + idx,
          kind,
          x: 270,
          y: 360,
          radius: 46,
          angle: -Math.PI / 2,
          overkillDamage: 15,
          isCrit: false,
          isBoss: true,
          isSplit: false,
          reward: 120,
        },
      ]);
      const added = mockCtx.oscillators.slice(oscBefore);
      expect(added.length, `${kind} death preserves exact 6 oscillators`).toBe(6);
      expect(mockCtx.bufferSources.length - bufBefore, `${kind} death preserves exact 3 noise buffers`).toBe(3);
      deathDebrisHz.push(Math.round(added[3]!.frequency.ops[0]!.value));
      mockCtx.triggerAllEnded();
      mockCtx.advanceTime(1.5);
    }
    expect(deathDebrisHz[0]).toBe(1720); // Ironspine bit-identical
    expect(deathDebrisHz[1]!).toBeGreaterThan(2100); // Veilcaster prism chime
    expect(deathDebrisHz[2]!).toBeLessThan(1400); // Breachfang heavy anvil

    assertExponentialRampIronLaw(mockCtx.allParamOps);
    expect(engine.getTelemetry().activeVoices).toBeLessThanOrEqual(MAX_VOICES);
  });

  it('[R18-AUD-5] playBossAbility returns strict boolean false on unknown/prototype abilityKind without poisoning slots', () => {
    const mockCtx = new MockAudioContext();
    const engine = new ProceduralSoundEngine({
      contextFactory: () => mockCtx,
      seed: 1805,
    });
    engine.unlock();

    expect(engine.playBossAbility('heat_flare', 'telegraph')).toBe(true);
    mockCtx.advanceTime(0.5);

    const unknownResult = engine.playBossAbility(
      'unknown_ability' as Parameters<ProceduralSoundEngine['playBossAbility']>[0],
      'trigger',
    );
    expect(unknownResult, '[R18-AUD-5] unrecognized abilityKind must return false, not undefined').toBe(false);

    const protoResult = engine.playBossAbility(
      'toString' as Parameters<ProceduralSoundEngine['playBossAbility']>[0],
      'trigger',
    );
    expect(protoResult, '[R18-AUD-5] Object.prototype key abilityKind must return false').toBe(false);

    // [RedTeam P2] Prototype phase key must not resolve Object.prototype.toString as throttleMs/key,
    // and unrecognized abilityKind must not inflate throttledCount under voice saturation.
    const throttledBefore = engine.getTelemetry().throttledCount;
    expect(
      engine.playBossAbility(
        'unknown_ability' as Parameters<ProceduralSoundEngine['playBossAbility']>[0],
        'trigger',
      ),
    ).toBe(false);
    expect(engine.getTelemetry().throttledCount).toBe(throttledBefore);

    mockCtx.advanceTime(0.5);
    const nodesBeforeProtoPhase = mockCtx.totalVoiceNodeCount();
    const throttledBeforeProtoPhase = engine.getTelemetry().throttledCount;
    expect(
      engine.playBossAbility(
        'heat_flare',
        'toString' as Parameters<ProceduralSoundEngine['playBossAbility']>[1],
      ),
    ).toBe(false);
    expect(mockCtx.totalVoiceNodeCount()).toBe(nodesBeforeProtoPhase);
    expect(engine.getTelemetry().throttledCount).toBe(throttledBeforeProtoPhase);

    mockCtx.advanceTime(0.5);
    expect(engine.playBossAbility('heat_flare', 'trigger')).toBe(true);
  });

  it('R52-C5-1 [P1]: routes Boss heat_flare counterplay deflect to dedicated priority-3 boss:heat_flare_deflect cue (200ms, >=0.10 peak, non-colliding with [Space] playHeatVent, direct playBossAbility e7fa6dfb #3 lockstep, silence guards)', () => {
    expect(BOSS_HEAT_FLARE_DEFLECT_THROTTLE_MS).toBe(200);

    // 1. Headless & pre-unlock silence guards allocate zero nodes
    const headless = new ProceduralSoundEngine();
    expect(() => headless.playBossHeatFlareDeflect()).not.toThrow();
    expect(headless.playBossHeatFlareDeflect()).toBe(false);
    expect(headless.playBossAbility('heat_flare', 'trigger', 0, undefined, true)).toBe(false);

    const mockCtx = new MockAudioContext();
    const engine = new ProceduralSoundEngine({
      contextFactory: () => mockCtx,
      seed: 0x52c501,
    });
    expect(engine.playBossHeatFlareDeflect()).toBe(false);
    expect(engine.playBossAbility('heat_flare', 'trigger', 0, undefined, true)).toBe(false);
    expect(mockCtx.totalVoiceNodeCount()).toBe(0);

    engine.unlock();
    mockCtx.advanceTime(1.0); // t = 1000ms

    // 2. Non-collision with active [Space] cooling: playHeatVent(false) at t=1000ms followed by
    //    heat_flare counterplayBreak:true, value:0 at t=1150ms (inside 260ms heat_vent cooldown)
    //    MUST NOT throttle/drop the Boss deflect audio!
    expect(engine.playHeatVent(false)).toBe(true);
    mockCtx.advanceTime(0.15); // t = 1150ms (< 260ms HEAT_VENT_COOLDOWN_MS)
    const playedBeforeDeflect = engine.getTelemetry().playedCount;
    const throttledBeforeDeflect = engine.getTelemetry().throttledCount;
    const oscStart = mockCtx.oscillators.length;
    const bufStart = mockCtx.bufferSources.length;
    const gainStart = mockCtx.gains.length;

    const observedKeys: string[] = [];
    const internal = engine as unknown as {
      renderVoice: (
        tones: readonly unknown[],
        noises: readonly unknown[],
        slot: { throttleKey: string },
      ) => boolean;
    };
    const origRender = internal.renderVoice.bind(engine);
    internal.renderVoice = (tones, noises, slot) => {
      observedKeys.push(slot.throttleKey);
      return origRender(tones, noises, slot);
    };

    try {
      engine.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 520,
          targetId: 901,
          kind: 'tidebringer-ironspine',
          abilityKind: 'heat_flare',
          phase: 'trigger',
          x: 270,
          y: 260,
          value: 0,
          counterplayBreak: true,
        },
      ]);
    } finally {
      internal.renderVoice = origRender;
    }

    expect(observedKeys).toEqual(['boss:heat_flare_deflect']);
    expect(engine.getTelemetry().playedCount).toBe(playedBeforeDeflect + 1);
    expect(engine.getTelemetry().throttledCount).toBe(throttledBeforeDeflect);

    const deflectOscs = mockCtx.oscillators.slice(oscStart);
    const deflectBufs = mockCtx.bufferSources.slice(bufStart);
    const deflectGains = mockCtx.gains.slice(gainStart);
    expect(deflectOscs.length).toBeGreaterThanOrEqual(2);
    expect(deflectOscs.some((o) => o.type === 'sawtooth')).toBe(false);
    expect(deflectOscs[0]?.type).toBe('triangle');
    // Ascending harmonic confirmation chime present
    expect(
      deflectOscs.some((o) => {
        const startHz = o.frequency.ops[0]?.value ?? 0;
        const endHz = o.frequency.ops[1]?.value ?? 0;
        return endHz > startHz * 1.2;
      }),
    ).toBe(true);
    expect(deflectBufs.length).toBe(1);
    expect(deflectBufs[0]?.buffer).toBe(mockCtx.buffers[0]); // white coolant steam burst

    // Boss-counterplay-level gain (>= 0.10 individual layer peak, well above old 0.026 whisper)
    let maxLayerPeak = 0;
    let sumLayerPeaks = 0;
    for (const g of deflectGains) {
      const peak = g.gain.ops[1]?.value ?? 0;
      expect(peak).toBeGreaterThanOrEqual(0.1);
      if (peak > maxLayerPeak) maxLayerPeak = peak;
      sumLayerPeaks += peak;
    }
    expect(maxLayerPeak).toBeGreaterThanOrEqual(0.12);
    expect(sumLayerPeaks).toBeLessThan(0.75);

    // Reverse non-collision: active boss:heat_flare_deflect cooldown does not block playHeatVent(false) once heat_vent window re-opens
    mockCtx.advanceTime(0.12); // t = 1270ms (270ms since heat_vent, 120ms since deflect)
    expect(engine.playHeatVent(false)).toBe(true);

    // 3. Dedicated 200ms self-dedupe on boss:heat_flare_deflect & transient render failure rollback
    mockCtx.triggerAllEnded();
    mockCtx.advanceTime(1.0);
    expect(engine.playBossHeatFlareDeflect()).toBe(true);
    const nodesBeforeSelfThrottle = mockCtx.totalVoiceNodeCount();
    const throttledBeforeSelf = engine.getTelemetry().throttledCount;
    mockCtx.advanceTime(0.195); // 195ms < 200ms
    expect(engine.playBossHeatFlareDeflect()).toBe(false);
    expect(mockCtx.totalVoiceNodeCount()).toBe(nodesBeforeSelfThrottle);
    expect(engine.getTelemetry().throttledCount).toBe(throttledBeforeSelf + 1);
    mockCtx.advanceTime(0.01); // 205ms >= 200ms
    expect(engine.playBossHeatFlareDeflect()).toBe(true);

    mockCtx.triggerAllEnded();
    mockCtx.advanceTime(0.25);
    mockCtx.failNextOscillator = true;
    expect(engine.playBossHeatFlareDeflect()).toBe(false);
    expect(engine.playBossHeatFlareDeflect()).toBe(true);

    // 4. Priority = 3 preemption hierarchy under maxVoices = 1:
    //    preempts saturated priority = 2 combat voices, resists priority = 2, yields to priority = 4
    const prioCtx = new MockAudioContext();
    const prioEngine = new ProceduralSoundEngine({
      contextFactory: () => prioCtx,
      maxVoices: 1,
      seed: 0x52c502,
    });
    prioEngine.unlock();
    prioCtx.advanceTime(1.0);
    expect(prioEngine.playHeatVent(false)).toBe(true); // priority 2 occupies sole voice
    expect(prioEngine.playBossHeatFlareDeflect()).toBe(true); // priority 3 preempts priority 2!
    expect(prioEngine.getTelemetry().activeVoices).toBe(1);
    prioCtx.advanceTime(0.02); // deflect voice still active (~233ms)
    expect(prioEngine.playRedlineEnter()).toBe(false); // priority 2 cannot preempt priority 3
    expect(prioEngine.playEmergencyBulkhead(120)).toBe(true); // priority 4 preempts priority 3
    prioCtx.advanceTime(0.22); // past 200ms deflect cooldown, bulkhead still active (~320ms)
    expect(prioEngine.playBossHeatFlareDeflect()).toBe(false); // priority 3 cannot preempt priority 4
    prioCtx.triggerAllEnded();
    prioEngine.dispose();

    // 5. Direct playBossAbility('heat_flare', ...) routing & strict e7fa6dfb #3 zero/undefined finite guard
    for (const validVal of [0, -0, undefined] as const) {
      const refCtx = new MockAudioContext();
      const refEng = new ProceduralSoundEngine({ contextFactory: () => refCtx, seed: 0x52c503 });
      const dirCtx = new MockAudioContext();
      const dirEng = new ProceduralSoundEngine({ contextFactory: () => dirCtx, seed: 0x52c503 });
      refEng.unlock();
      dirEng.unlock();
      refCtx.advanceTime(1.0);
      dirCtx.advanceTime(1.0);

      expect(refEng.playBossHeatFlareDeflect()).toBe(true);
      expect(dirEng.playBossAbility('heat_flare', 'trigger', validVal, undefined, true)).toBe(true);
      expect(dirCtx.oscillators.length).toBe(refCtx.oscillators.length);
      expect(dirCtx.oscillators.map((o) => o.type)).toEqual(refCtx.oscillators.map((o) => o.type));
      expect(dirCtx.oscillators[0]?.frequency.ops).toEqual(refCtx.oscillators[0]?.frequency.ops);
      expect(dirCtx.bufferSources.length).toBe(refCtx.bufferSources.length);

      refEng.dispose();
      dirEng.dispose();
    }

    // Invalid / punitive values or counterplayBreak != true or telegraph MUST play punitive scorch / telegraph (NOT deflect)
    const scorchCases: ReadonlyArray<{
      readonly label: string;
      readonly phase: BossAbilityPhase;
      readonly value: number | undefined;
      readonly counterplayBreak: boolean | undefined;
      readonly expectedOscType: OscillatorType;
      readonly expectedStartHz: number;
    }> = [
      { label: 'value=12 cb=true', phase: 'trigger', value: 12, counterplayBreak: true, expectedOscType: 'sawtooth', expectedStartHz: 420 },
      { label: 'value=-5 cb=true', phase: 'trigger', value: -5, counterplayBreak: true, expectedOscType: 'sawtooth', expectedStartHz: 420 },
      { label: 'value=NaN cb=true', phase: 'trigger', value: Number.NaN, counterplayBreak: true, expectedOscType: 'sawtooth', expectedStartHz: 420 },
      { label: 'value=+Inf cb=true', phase: 'trigger', value: Number.POSITIVE_INFINITY, counterplayBreak: true, expectedOscType: 'sawtooth', expectedStartHz: 420 },
      { label: 'value=-Inf cb=true', phase: 'trigger', value: Number.NEGATIVE_INFINITY, counterplayBreak: true, expectedOscType: 'sawtooth', expectedStartHz: 420 },
      { label: 'value=0 cb=false', phase: 'trigger', value: 0, counterplayBreak: false, expectedOscType: 'sawtooth', expectedStartHz: 420 },
      { label: 'value=0 cb=undefined', phase: 'trigger', value: 0, counterplayBreak: undefined, expectedOscType: 'sawtooth', expectedStartHz: 420 },
      { label: 'telegraph value=0 cb=true', phase: 'telegraph', value: 0, counterplayBreak: true, expectedOscType: 'sine', expectedStartHz: 280 },
    ];
    for (const tc of scorchCases) {
      const cCtx = new MockAudioContext();
      const cEng = new ProceduralSoundEngine({ contextFactory: () => cCtx, seed: 0x52c504 });
      cEng.unlock();
      cCtx.advanceTime(1.0);
      expect(
        cEng.playBossAbility('heat_flare', tc.phase, tc.value, undefined, tc.counterplayBreak),
        `${tc.label}: plays fallback boss ability`,
      ).toBe(true);
      expect(cCtx.oscillators.length, `${tc.label}: exact 1 osc`).toBe(1);
      expect(cCtx.oscillators[0]?.type, `${tc.label}: osc type`).toBe(tc.expectedOscType);
      expect(cCtx.oscillators[0]?.frequency.ops[0]?.value, `${tc.label}: start Hz`).toBeCloseTo(
        tc.expectedStartHz,
        2,
      );
      cEng.dispose();
    }

    // 6. Mute, masterVolume=0, and dispose guards allocate zero nodes
    mockCtx.triggerAllEnded();
    mockCtx.advanceTime(0.5);
    engine.setMuted(true);
    const mutedNodes = mockCtx.totalVoiceNodeCount();
    expect(engine.playBossHeatFlareDeflect()).toBe(false);
    expect(engine.playBossAbility('heat_flare', 'trigger', 0, undefined, true)).toBe(false);
    expect(mockCtx.totalVoiceNodeCount()).toBe(mutedNodes);
    engine.setMuted(false);

    engine.setMasterVolume(0);
    const zeroVolNodes = mockCtx.totalVoiceNodeCount();
    expect(engine.playBossHeatFlareDeflect()).toBe(false);
    expect(engine.playBossAbility('heat_flare', 'trigger', 0, undefined, true)).toBe(false);
    expect(mockCtx.totalVoiceNodeCount()).toBe(zeroVolNodes);
    engine.setMasterVolume(0.8);

    engine.dispose();
    const disposedNodes = mockCtx.totalVoiceNodeCount();
    expect(engine.playBossHeatFlareDeflect()).toBe(false);
    expect(engine.playBossAbility('heat_flare', 'trigger', 0, undefined, true)).toBe(false);
    expect(mockCtx.totalVoiceNodeCount()).toBe(disposedNodes);

    // 7. Clickless exponential ramp iron law & active voice cap
    assertExponentialRampIronLaw(mockCtx.allParamOps);
    expect(engine.getTelemetry().activeVoices).toBeLessThanOrEqual(MAX_VOICES);
  });
});
