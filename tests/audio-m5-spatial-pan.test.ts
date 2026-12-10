import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SPATIAL_ROAD_LEFT,
  DEFAULT_SPATIAL_ROAD_RIGHT,
  MAX_SPATIAL_PAN,
  ProceduralSoundEngine,
  SPATIAL_PAN_DEADZONE,
  computeSpatialPan,
  type AudioBufferLike,
  type AudioBufferSourceNodeLike,
  type AudioContextLike,
  type AudioContextStateLike,
  type AudioEndedHandler,
  type AudioNodeLike,
  type AudioParamLike,
  type BiquadFilterNodeLike,
  type DynamicsCompressorNodeLike,
  type GainNodeLike,
  type OscillatorNodeLike,
  type SoundEngineEvent,
  type StereoPannerNodeLike,
} from '../src/audio/index.ts';

interface RecordedParamOp {
  readonly op: 'set' | 'lin' | 'exp' | 'cancel';
  readonly value: number;
  readonly time: number;
}

class SpatialAudioParam implements AudioParamLike {
  value: number;
  readonly ops: RecordedParamOp[] = [];
  private readonly violations: string[];
  private readonly label: string;
  private lastVal: number;
  private lastTime: number | null = null;
  private readonly minAllowed?: number;
  private readonly maxAllowed?: number;

  constructor(
    initial: number,
    label: string,
    violations: string[],
    minAllowed?: number,
    maxAllowed?: number,
  ) {
    this.value = initial;
    this.lastVal = initial;
    this.label = label;
    this.violations = violations;
    this.minAllowed = minAllowed;
    this.maxAllowed = maxAllowed;
  }

  private checkBounds(v: number, op: string): void {
    if (!Number.isFinite(v)) {
      this.violations.push(`${this.label}.${op}: non-finite ${v}`);
      return;
    }
    if (this.minAllowed !== undefined && v < this.minAllowed) {
      this.violations.push(`${this.label}.${op}: ${v} < ${this.minAllowed}`);
    }
    if (this.maxAllowed !== undefined && v > this.maxAllowed) {
      this.violations.push(`${this.label}.${op}: ${v} > ${this.maxAllowed}`);
    }
  }

  setValueAtTime(value: number, startTime: number): void {
    this.checkBounds(value, 'setValueAtTime');
    if (!Number.isFinite(startTime) || startTime < 0) {
      this.violations.push(`${this.label}.setValueAtTime: invalid time ${startTime}`);
    }
    this.ops.push({ op: 'set', value, time: startTime });
    this.lastVal = value;
    this.lastTime = startTime;
  }

  linearRampToValueAtTime(value: number, endTime: number): void {
    this.checkBounds(value, 'linearRampToValueAtTime');
    if (!Number.isFinite(endTime) || endTime < 0) {
      this.violations.push(`${this.label}.linearRampToValueAtTime: invalid time ${endTime}`);
    }
    this.ops.push({ op: 'lin', value, time: endTime });
    this.lastVal = value;
    this.lastTime = endTime;
  }

  exponentialRampToValueAtTime(value: number, endTime: number): void {
    if (!Number.isFinite(value) || value < 0.0001) {
      this.violations.push(`${this.label}.exp: target ${value} < 0.0001`);
    }
    if (!Number.isFinite(this.lastVal) || this.lastVal <= 0) {
      this.violations.push(`${this.label}.exp: start ${this.lastVal} <= 0`);
    }
    if (this.lastTime !== null && endTime <= this.lastTime) {
      this.violations.push(`${this.label}.exp: endTime ${endTime} <= ${this.lastTime}`);
    }
    this.ops.push({ op: 'exp', value, time: endTime });
    this.lastVal = value;
    this.lastTime = endTime;
  }

  cancelScheduledValues(cancelTime: number): void {
    if (!Number.isFinite(cancelTime) || cancelTime < 0) {
      this.violations.push(`${this.label}.cancelScheduledValues: invalid time ${cancelTime}`);
    }
    this.ops.push({ op: 'cancel', value: Number.NaN, time: cancelTime });
    this.lastTime = null;
  }
}

class SpatialNode implements AudioNodeLike {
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

class SpatialGainNode extends SpatialNode implements GainNodeLike {
  readonly gain: SpatialAudioParam;

  constructor(label: string, violations: string[]) {
    super();
    this.gain = new SpatialAudioParam(1, `${label}.gain`, violations);
  }
}

class SpatialFilterNode extends SpatialNode implements BiquadFilterNodeLike {
  type: BiquadFilterType = 'lowpass';
  readonly frequency: SpatialAudioParam;
  readonly Q: SpatialAudioParam;

  constructor(label: string, violations: string[]) {
    super();
    this.frequency = new SpatialAudioParam(350, `${label}.freq`, violations);
    this.Q = new SpatialAudioParam(1, `${label}.Q`, violations);
  }
}

class SpatialCompressorNode extends SpatialNode implements DynamicsCompressorNodeLike {
  readonly threshold: SpatialAudioParam;
  readonly knee: SpatialAudioParam;
  readonly ratio: SpatialAudioParam;
  readonly attack: SpatialAudioParam;
  readonly release: SpatialAudioParam;

  constructor(violations: string[]) {
    super();
    this.threshold = new SpatialAudioParam(-24, 'comp.threshold', violations);
    this.knee = new SpatialAudioParam(30, 'comp.knee', violations);
    this.ratio = new SpatialAudioParam(12, 'comp.ratio', violations);
    this.attack = new SpatialAudioParam(0.003, 'comp.attack', violations);
    this.release = new SpatialAudioParam(0.25, 'comp.release', violations);
  }
}

class SpatialStereoPannerNode extends SpatialNode implements StereoPannerNodeLike {
  readonly pan: SpatialAudioParam;
  throwOnPanSet = false;
  throwOnConnect = false;

  constructor(label: string, violations: string[]) {
    super();
    const param = new SpatialAudioParam(0, `${label}.pan`, violations, -1, 1);
    const origSet = param.setValueAtTime.bind(param);
    param.setValueAtTime = (value: number, startTime: number): void => {
      if (this.throwOnPanSet) {
        throw new Error('panner.pan.setValueAtTime failed');
      }
      origSet(value, startTime);
    };
    this.pan = param;
  }

  override connect(destination: AudioNodeLike): AudioNodeLike {
    if (this.throwOnConnect) {
      throw new Error('panner.connect failed');
    }
    return super.connect(destination);
  }
}

class SpatialAudioBuffer implements AudioBufferLike {
  readonly length: number;
  readonly sampleRate: number;
  private readonly channels: Float32Array[];

  constructor(channels: number, length: number, sampleRate: number) {
    this.length = length;
    this.sampleRate = sampleRate;
    this.channels = Array.from({ length: Math.max(1, channels) }, () => new Float32Array(length));
  }

  getChannelData(channel: number): Float32Array {
    return this.channels[channel]!;
  }
}

class SpatialOscillatorNode extends SpatialNode implements OscillatorNodeLike {
  type: OscillatorType = 'sine';
  readonly frequency: SpatialAudioParam;
  onended: AudioEndedHandler | null = null;
  startedAt: number | null = null;
  stoppedAt: number | null = null;

  constructor(label: string, violations: string[]) {
    super();
    this.frequency = new SpatialAudioParam(440, `${label}.freq`, violations);
  }

  start(when = 0): void {
    this.startedAt = when;
  }

  stop(when = 0): void {
    this.stoppedAt = when;
  }

  triggerEnded(): void {
    const cb = this.onended as ((this: unknown, ev?: unknown) => void) | null;
    if (cb !== null) {
      cb.call(this, { target: this });
    }
  }
}

class SpatialBufferSourceNode extends SpatialNode implements AudioBufferSourceNodeLike {
  buffer: AudioBufferLike | null = null;
  loop = false;
  onended: AudioEndedHandler | null = null;
  startedAt: number | null = null;
  stoppedAt: number | null = null;

  start(when = 0): void {
    this.startedAt = when;
  }

  stop(when = 0): void {
    this.stoppedAt = when;
  }

  triggerEnded(): void {
    const cb = this.onended as ((this: unknown, ev?: unknown) => void) | null;
    if (cb !== null) {
      cb.call(this, { target: this });
    }
  }
}

class SpatialMockAudioContext implements AudioContextLike {
  state: AudioContextStateLike = 'running';
  currentTime = 1.0;
  readonly sampleRate = 48000;
  readonly destination = new SpatialNode();

  readonly gains: SpatialGainNode[] = [];
  readonly filters: SpatialFilterNode[] = [];
  readonly compressors: SpatialCompressorNode[] = [];
  readonly buffers: SpatialAudioBuffer[] = [];
  readonly oscs: SpatialOscillatorNode[] = [];
  readonly bufferSources: SpatialBufferSourceNode[] = [];
  readonly panners: SpatialStereoPannerNode[] = [];
  readonly allSources: Array<SpatialOscillatorNode | SpatialBufferSourceNode> = [];
  readonly voiceNodes: SpatialNode[] = [];
  readonly violations: string[] = [];

  throwOnCreatePanner = false;
  throwOnPannerSetValue = false;
  throwOnPannerConnect = false;
  throwOnOscAt = -1;
  private oscFaultCounter = 0;
  private graphReady = false;

  resetFaults(): void {
    this.throwOnCreatePanner = false;
    this.throwOnPannerSetValue = false;
    this.throwOnPannerConnect = false;
    this.throwOnOscAt = -1;
    this.oscFaultCounter = 0;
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
    const idx = this.oscFaultCounter;
    this.oscFaultCounter += 1;
    if (this.throwOnOscAt >= 0 && idx === this.throwOnOscAt) {
      throw new Error(`createOscillator failed @${idx}`);
    }
    const node = new SpatialOscillatorNode(`osc#${this.oscs.length}`, this.violations);
    this.oscs.push(node);
    this.allSources.push(node);
    this.voiceNodes.push(node);
    return node;
  }

  createGain(): GainNodeLike {
    const node = new SpatialGainNode(`gain#${this.gains.length}`, this.violations);
    this.gains.push(node);
    if (this.graphReady) {
      this.voiceNodes.push(node);
    }
    return node;
  }

  createBiquadFilter(): BiquadFilterNodeLike {
    const node = new SpatialFilterNode(`flt#${this.filters.length}`, this.violations);
    this.filters.push(node);
    this.voiceNodes.push(node);
    return node;
  }

  createBuffer(channels: number, length: number, sampleRate: number): AudioBufferLike {
    const buf = new SpatialAudioBuffer(channels, length, sampleRate);
    this.buffers.push(buf);
    if (this.buffers.length === 2) {
      this.graphReady = true;
    }
    return buf;
  }

  createBufferSource(): AudioBufferSourceNodeLike {
    const node = new SpatialBufferSourceNode();
    this.bufferSources.push(node);
    this.allSources.push(node);
    this.voiceNodes.push(node);
    return node;
  }

  createDynamicsCompressor(): DynamicsCompressorNodeLike {
    const node = new SpatialCompressorNode(this.violations);
    this.compressors.push(node);
    return node;
  }

  createStereoPanner(): StereoPannerNodeLike {
    if (this.throwOnCreatePanner) {
      throw new Error('createStereoPanner failed');
    }
    const node = new SpatialStereoPannerNode(`pan#${this.panners.length}`, this.violations);
    node.throwOnPanSet = this.throwOnPannerSetValue;
    node.throwOnConnect = this.throwOnPannerConnect;
    this.panners.push(node);
    this.voiceNodes.push(node);
    return node;
  }

  advanceTime(dtSec: number): void {
    this.currentTime += dtSec;
    for (let i = 0; i < this.allSources.length; i += 1) {
      const src = this.allSources[i]!;
      if (src.onended !== null && src.stoppedAt !== null && src.stoppedAt <= this.currentTime) {
        src.triggerEnded();
      }
    }
  }
}

function createSpatialHarness(options?: {
  readonly omitStereoPanner?: boolean;
  readonly maxVoices?: number;
}) {
  const ctx = new SpatialMockAudioContext();
  if (options?.omitStereoPanner) {
    (ctx as unknown as { createStereoPanner: undefined }).createStereoPanner = undefined;
  }
  const engine = new ProceduralSoundEngine({
    contextFactory: () => ctx,
    maxVoices: options?.maxVoices,
    seed: 0x51a71a1,
  });
  engine.unlock();
  return { ctx, engine };
}

describe('M5.1 Zero-GC Battlefield Stereo Spatial Panning', () => {
  it('computes clamped, deadzoned, and malformed-safe stereo pan values from battlefield X', () => {
    expect(DEFAULT_SPATIAL_ROAD_LEFT).toBe(50);
    expect(DEFAULT_SPATIAL_ROAD_RIGHT).toBe(490);
    expect(MAX_SPATIAL_PAN).toBeCloseTo(0.65, 5);
    expect(SPATIAL_PAN_DEADZONE).toBeCloseTo(0.02, 5);

    // Exact edges clamp to ±MAX_SPATIAL_PAN
    expect(computeSpatialPan(50)).toBeCloseTo(-0.65, 5);
    expect(computeSpatialPan(490)).toBeCloseTo(0.65, 5);
    expect(computeSpatialPan(-500)).toBeCloseTo(-0.65, 5);
    expect(computeSpatialPan(2000)).toBeCloseTo(0.65, 5);

    // Exact center & inside deadzone snap cleanly to 0
    expect(computeSpatialPan(270)).toBe(0);
    expect(computeSpatialPan(274)).toBe(0);
    expect(computeSpatialPan(266)).toBe(0);

    // Custom maxPan scaling (e.g. subtle turret fire pan ±0.22)
    expect(computeSpatialPan(50, 50, 490, 0.22)).toBeCloseTo(-0.22, 5);
    expect(computeSpatialPan(490, 50, 490, 0.22)).toBeCloseTo(0.22, 5);

    // Malformed / inverted bounds return 0 safely
    expect(computeSpatialPan(Number.NaN)).toBe(0);
    expect(computeSpatialPan(Number.POSITIVE_INFINITY)).toBe(0);
    expect(computeSpatialPan(100, 490, 50)).toBe(0);
    expect(computeSpatialPan(100, 200, 200)).toBe(0);
    expect(computeSpatialPan(100, 50, 490, 0)).toBe(0);
  });

  it('keeps initializeGraph() exact (2 GainNodes, 0 StereoPannerNodes) and creates 0 panners for centered or mono voices', () => {
    const { ctx, engine } = createSpatialHarness();
    expect(ctx.gains.length).toBe(2);
    expect(ctx.compressors.length).toBe(1);
    expect(ctx.buffers.length).toBe(2);
    expect(ctx.panners.length).toBe(0);

    // Centered battlefield event (x = 270) skips StereoPannerNode completely
    engine.setNextVoicePanFromX(270);
    expect(engine.playHit({ damage: 34, isCrit: false, armorMitigated: false })).toBe(true);
    expect(ctx.panners.length).toBe(0);

    // Disabling spatial pan forces mono zero-panner path even at extreme edges
    engine.setSpatialPanEnabled(false);
    expect(engine.isSpatialPanEnabled()).toBe(false);
    ctx.advanceTime(0.2);
    engine.setNextVoicePanFromX(50);
    expect(engine.playHit({ damage: 72, isCrit: true, armorMitigated: false })).toBe(true);
    expect(engine.playGuardrailBounce('left')).toBe(true);
    expect(ctx.panners.length).toBe(0);

    engine.dispose();
  });

  it('pans left/right guardrail bounces and spatial SimEvents cleanly across stereo field with zero pan leakage to UI/global cues', () => {
    const { ctx, engine } = createSpatialHarness();
    const voiceBus = ctx.gains[0]!;

    // 1. Direct playGuardrailBounce left/right auto-pan even without explicit setNextVoicePan
    expect(engine.playGuardrailBounce('left')).toBe(true);
    expect(ctx.panners.length).toBe(1);
    expect(ctx.panners[0]!.pan.value).toBeLessThan(-0.5);
    expect(ctx.panners[0]!.connections).toContain(voiceBus);

    ctx.advanceTime(0.2);
    expect(engine.playGuardrailBounce('right')).toBe(true);
    expect(ctx.panners.length).toBe(2);
    expect(ctx.panners[1]!.pan.value).toBeGreaterThan(0.5);

    // 2. consumeSimEvents pans spatial events (hit left, boss_spawn right, arc_chain midpoint right, turret_hit left vs centered self_burn)
    ctx.advanceTime(0.5);
    const batch1: SoundEngineEvent[] = [
      {
        type: 'hit',
        tick: 10,
        targetId: 1,
        x: 60,
        y: 300,
        damage: 72,
        isCrit: true,
        shieldDamage: 0,
        hpDamage: 72,
        armorMitigated: 0,
        hardness: 0,
        piercedCount: 0,
        angle: -Math.PI / 2,
        flashMs: 80,
      },
      {
        type: 'boss_spawn',
        tick: 10,
        bossId: 901,
        name: 'tidebringer-ironspine',
        formIndex: 1,
        x: 470,
        y: 180,
      },
      {
        type: 'arc_chain',
        tick: 10,
        fromX: 400,
        fromY: 300,
        toX: 480,
        toY: 280,
        damage: 28,
        viaPylon: false,
      },
      {
        type: 'turret_hit',
        tick: 10,
        targetId: -1,
        damage: 6,
        remainingHp: 90,
        sourceX: 60,
        sourceY: 700,
        isSelfBurn: true,
      },
    ];
    const pannersBeforeBatch1 = ctx.panners.length;
    engine.consumeSimEvents(batch1);
    const batch1Panners = ctx.panners.slice(pannersBeforeBatch1);
    // hit (left), boss_spawn (right), arc_chain (right); self_burn stays centered (0 panner)
    expect(batch1Panners.length).toBe(3);
    expect(batch1Panners[0]!.pan.value).toBeLessThan(-0.5);
    expect(batch1Panners[1]!.pan.value).toBeGreaterThan(0.5);
    expect(batch1Panners[2]!.pan.value).toBeGreaterThan(0.4);

    // 3. Stale-pan immunity: throttled hit OR muted call OR global UI cue NEVER inherits leftover pan
    ctx.advanceTime(0.5);
    expect(engine.playHit({ damage: 34, isCrit: false, armorMitigated: false })).toBe(true); // starts throttle window
    engine.setNextVoicePanFromX(50);
    // Immediate second hit is throttled -> MUST consume and discard the pending -0.65 pan!
    expect(engine.playHit({ damage: 34, isCrit: false, armorMitigated: false })).toBe(false);
    const pannersBeforeKill = ctx.panners.length;
    expect(engine.playKill(false)).toBe(true);
    expect(ctx.panners.length).toBe(pannersBeforeKill);

    // Even if caller sets pan before a global/UI cue, UI cue forces centered pan = 0
    ctx.advanceTime(0.5);
    engine.setNextVoicePan(-0.65);
    const pannersBeforeUi = ctx.panners.length;
    expect(engine.playCardDeal({ choiceCount: 3, draftKind: 'rule_card', highestRarity: 'relic' })).toBe(true);
    expect(engine.playCardHover(0, 'rare')).toBe(true);
    expect(engine.playArmoryAction('equip')).toBe(true);
    expect(engine.playTideChime()).toBe(true);
    expect(ctx.panners.length).toBe(pannersBeforeUi);

    expect(ctx.violations).toEqual([]);
    engine.dispose();
  });

  it('falls back cleanly to mono when createStereoPanner is unavailable and rolls back with zero leaks when it throws', () => {
    // (a) Context without createStereoPanner -> plays mono cleanly with 0 errors
    {
      const { ctx, engine } = createSpatialHarness({ omitStereoPanner: true });
      engine.setNextVoicePanFromX(50);
      expect(engine.playFire('ridgebreaker')).toBe(true);
      expect(engine.playGuardrailBounce('right')).toBe(true);
      expect(engine.getTelemetry().playedCount).toBe(2);
      expect(ctx.panners.length).toBe(0);
      expect(ctx.violations).toEqual([]);
      engine.dispose();
    }

    // (b) Rollback across createStereoPanner, panner.pan.setValueAtTime, panner.connect, and post-panner createOscillator throws
    //     for both renderVoice() and playBossSpawn() — non-vacuously verifying voiceNodes.length > 0 & 100% disconnect!
    const rollbackCases: ReadonlyArray<{
      readonly label: string;
      readonly setup: (c: SpatialMockAudioContext) => void;
      readonly run: (e: ProceduralSoundEngine) => boolean;
      readonly expectNodesCreated: boolean;
    }> = [
      {
        label: 'renderVoice createStereoPanner throw',
        setup: (c) => {
          c.throwOnCreatePanner = true;
        },
        run: (e) => e.playFire('ridgebreaker'),
        expectNodesCreated: false,
      },
      {
        label: 'renderVoice panner.pan.setValueAtTime throw',
        setup: (c) => {
          c.throwOnPannerSetValue = true;
        },
        run: (e) => e.playFire('ridgebreaker'),
        expectNodesCreated: true,
      },
      {
        label: 'renderVoice panner.connect throw',
        setup: (c) => {
          c.throwOnPannerConnect = true;
        },
        run: (e) => e.playFire('ridgebreaker'),
        expectNodesCreated: true,
      },
      {
        label: 'renderVoice post-panner createOscillator throw',
        setup: (c) => {
          c.throwOnOscAt = 0;
        },
        run: (e) => e.playFire('ridgebreaker'),
        expectNodesCreated: true,
      },
      {
        label: 'playBossSpawn panner.pan.setValueAtTime throw',
        setup: (c) => {
          c.throwOnPannerSetValue = true;
        },
        run: (e) => e.playBossSpawn('ironspine_horn'),
        expectNodesCreated: true,
      },
      {
        label: 'playBossSpawn post-panner createOscillator throw',
        setup: (c) => {
          c.throwOnOscAt = 0;
        },
        run: (e) => e.playBossSpawn('ironspine_horn'),
        expectNodesCreated: true,
      },
    ];

    for (let i = 0; i < rollbackCases.length; i += 1) {
      const tc = rollbackCases[i]!;
      const { ctx, engine } = createSpatialHarness();
      const voiceBus = ctx.gains[0]!;
      ctx.resetFaults();
      tc.setup(ctx);
      engine.setNextVoicePanFromX(50);
      expect(tc.run(engine), tc.label).toBe(false);
      expect(engine.getTelemetry().activeVoices, tc.label).toBe(0);
      if (tc.expectNodesCreated) {
        expect(ctx.voiceNodes.length, `${tc.label}: non-vacuous nodes created`).toBeGreaterThan(0);
        expect(ctx.panners.length, `${tc.label}: panner created before fault`).toBe(1);
      }
      for (const node of ctx.voiceNodes) {
        expect(node.disconnectCount, `${tc.label}: node disconnected`).toBeGreaterThanOrEqual(1);
      }

      // Recover cleanly once fault clears and verify gainNode -> panner -> voiceBus routing!
      ctx.resetFaults();
      ctx.advanceTime(0.2);
      const gainStart = ctx.gains.length;
      const pannerStart = ctx.panners.length;
      engine.setNextVoicePanFromX(490);
      expect(tc.run(engine), `${tc.label} recovery`).toBe(true);
      expect(ctx.panners.length).toBe(pannerStart + 1);
      const activePanner = ctx.panners[pannerStart]!;
      expect(activePanner.pan.value).toBeCloseTo(0.65, 5);
      expect(activePanner.connections).toContain(voiceBus);
      const newVoiceGains = ctx.gains.slice(gainStart);
      expect(newVoiceGains.length).toBeGreaterThan(0);
      for (const g of newVoiceGains) {
        expect(g.connections).toContain(activePanner);
        expect(g.connections).not.toContain(voiceBus);
      }
      expect(ctx.violations).toEqual([]);
      engine.dispose();
    }
  });

  it('disconnects 100% of StereoPannerNodes across real preemption fades (preemptCount > 0, fadingVoices > 0) and mid-flight dispose()', () => {
    const { ctx, engine } = createSpatialHarness({ maxVoices: 4 });
    let sawLiveFadingVoices = false;

    // Hammer maxVoices=4 with overlapping 155ms+ panned voices so preemption fade-outs genuinely trigger
    for (let i = 0; i < 120; i += 1) {
      ctx.advanceTime(0.005);
      const x = i % 2 === 0 ? 55 : 485;
      engine.setNextVoicePanFromX(x);
      if (i % 4 === 0) {
        engine.playFire('ridgebreaker');
      } else if (i % 4 === 1) {
        engine.playHit({ damage: 72, isCrit: true, armorMitigated: false });
      } else if (i % 4 === 2) {
        engine.playOverkillBlast(110);
      } else {
        engine.playTurretHit('boss_melee');
      }
      if (engine.getTelemetry().fadingVoices! > 0) {
        sawLiveFadingVoices = true;
      }
    }

    expect(engine.getTelemetry().preemptCount!).toBeGreaterThan(0);
    expect(sawLiveFadingVoices).toBe(true);
    expect(ctx.panners.length).toBeGreaterThan(10);

    // Keep live panned voices active RIGHT when dispose() executes (proves mid-flight dispose disconnects active panners!)
    ctx.advanceTime(0.05);
    engine.setNextVoicePanFromX(60);
    expect(engine.playBossSpawn('ironspine_horn')).toBe(true);
    const livePanner = ctx.panners[ctx.panners.length - 1]!;
    expect(livePanner.disconnectCount).toBe(0);
    expect(engine.getTelemetry().activeVoices).toBeGreaterThan(0);

    engine.dispose();
    expect(engine.getTelemetry().activeVoices).toBe(0);
    expect(engine.getTelemetry().fadingVoices).toBe(0);
    for (let i = 0; i < ctx.panners.length; i += 1) {
      expect(ctx.panners[i]!.disconnectCount, `panner[${i}] disconnected`).toBeGreaterThanOrEqual(1);
    }
    expect(ctx.violations).toEqual([]);
  });

  it('[R5 Audit P1-1..P2-2] clears stale pan on rejected calls, centers turret/HUD cues, guards extreme bounds overflow, coalesces NaN metrics, and preserves forwarding', () => {
    // [P1-3] Extreme finite bounds (-1e308, 1e308) must NEVER return NaN or abort voices
    expect(computeSpatialPan(1e308, -1e308, 1e308)).toBeCloseTo(0.65, 5);
    expect(computeSpatialPan(-1e308, -1e308, 1e308)).toBeCloseTo(-0.65, 5);
    expect(computeSpatialPan(0, -1e308, 1e308)).toBe(0);
    expect(computeSpatialPan(5e307, -1e308, 1e308)).toBeCloseTo(0.325, 5);

    const { ctx, engine } = createSpatialHarness();

    // [P1-3] Engine setSpatialBounds(-1e308, 1e308) plays cleanly with clamped pan (never NaN)
    engine.setSpatialBounds(-1e308, 1e308);
    engine.setNextVoicePanFromX(1e308);
    expect(engine.playFire('ridgebreaker')).toBe(true);
    expect(ctx.panners[ctx.panners.length - 1]!.pan.value).toBeCloseTo(0.65, 5);

    // Custom spatial bounds (e.g. narrow lane [100, 300])
    engine.setSpatialBounds(100, 300);
    ctx.advanceTime(0.2);
    engine.setNextVoicePanFromX(100);
    expect(engine.playFire('ridgebreaker')).toBe(true);
    expect(ctx.panners[ctx.panners.length - 1]!.pan.value).toBeCloseTo(-0.65, 5);
    ctx.advanceTime(0.2);
    engine.setNextVoicePanFromX(200);
    const pannersBeforeMid = ctx.panners.length;
    expect(engine.playFire('ridgebreaker')).toBe(true);
    expect(ctx.panners.length).toBe(pannersBeforeMid);
    engine.setSpatialBounds(DEFAULT_SPATIAL_ROAD_LEFT, DEFAULT_SPATIAL_ROAD_RIGHT);

    // [P1-1] Rejected early returns BEFORE prepareVoiceSlot MUST clear stale nextVoicePan
    ctx.advanceTime(0.3);
    const pannersBeforeRejected = ctx.panners.length;
    engine.setNextVoicePanFromX(50);
    expect(engine.playMultiKillSweep(2)).toBe(false);
    expect(engine.playKill(false)).toBe(true);

    ctx.advanceTime(0.3);
    engine.setNextVoicePanFromX(50);
    expect(engine.playHit(null as unknown as Parameters<ProceduralSoundEngine['playHit']>[0])).toBe(false);
    expect(engine.playKill(false)).toBe(true);

    ctx.advanceTime(0.3);
    engine.setNextVoicePanFromX(50);
    expect(
      engine.playBossAbility(
        'unknown_ability' as unknown as Parameters<ProceduralSoundEngine['playBossAbility']>[0],
        'trigger',
      ),
    ).toBe(false);
    expect(engine.playKill(false)).toBe(true);
    expect(ctx.panners.length).toBe(pannersBeforeRejected);

    // [P1-2] Direct calls to turret-local / HUD cues MUST force centered pan (0 panners)
    const centeredDirectCalls: ReadonlyArray<() => boolean> = [
      () => engine.playTurretHit('self_burn'),
      () => engine.playOverheatBlast(),
      () => engine.playBossPhaseChange(2, 'tidebringer-ironspine'),
      () => engine.playThrottleChange(2, 1),
      () => engine.playRedlineEnter(),
      () => engine.playRedlineWarnPulse(0.95),
      () => engine.playHeatVent(false),
      () => engine.playOverheatLockedClick(),
      () => engine.playOverheatMisfireClick(),
      () => engine.playShieldDischarge(25),
    ];
    const pannersBeforeCentered = ctx.panners.length;
    for (let i = 0; i < centeredDirectCalls.length; i += 1) {
      ctx.advanceTime(0.6);
      engine.setNextVoicePan(-0.65);
      expect(centeredDirectCalls[i]!(), `centered cue #${i} must play`).toBe(true);
    }
    expect(ctx.panners.length).toBe(pannersBeforeCentered);

    // [P2-1] Max-coalesced events with NaN first metric promote winning event's X (x=490 -> +0.65, not x=50)
    ctx.advanceTime(0.6);
    const pannersBeforeCoalesce = ctx.panners.length;
    engine.consumeSimEvents([
      {
        type: 'overkill_blast',
        tick: 100,
        x: 50,
        y: 300,
        radiusPx: Number.NaN,
        damage: 40,
        hitCount: 2,
      },
      {
        type: 'overkill_blast',
        tick: 100,
        x: 490,
        y: 300,
        radiusPx: 140,
        damage: 80,
        hitCount: 5,
      },
    ]);
    expect(ctx.panners.length).toBe(pannersBeforeCoalesce + 1);
    expect(ctx.panners[pannersBeforeCoalesce]!.pan.value).toBeCloseTo(0.65, 5);

    // [P2-2] Forwarding checks: playFire -> playTurretFire preserves pan; playKill(true, ashencrown) centered vs ironspine panned
    ctx.advanceTime(0.6);
    engine.setNextVoicePanFromX(50);
    expect(engine.playFire('pierce_slug', 0.8, true)).toBe(true);
    expect(ctx.panners[ctx.panners.length - 1]!.pan.value).toBeCloseTo(-0.65, 5);

    ctx.advanceTime(0.6);
    const pannersBeforeClimax = ctx.panners.length;
    engine.setNextVoicePanFromX(50);
    expect(engine.playKill(true, 'tidebringer-ashencrown')).toBe(true);
    expect(ctx.panners.length).toBe(pannersBeforeClimax);

    ctx.advanceTime(2.5);
    engine.setNextVoicePanFromX(490);
    expect(engine.playKill(true, 'tidebringer-ironspine')).toBe(true);
    expect(ctx.panners[ctx.panners.length - 1]!.pan.value).toBeCloseTo(0.65, 5);

    expect(ctx.violations).toEqual([]);
    engine.dispose();
  });

  it('[R5.2 Audit P2-1] preserves finite pan X across coalesced deployable/guardrail NaN batches and extracts optional x on blade_phase/blade_return in consumeSimEvents()', () => {
    const { ctx, engine } = createSpatialHarness();

    // 1. deployable_fire: valid arc_pylon at x=60 followed by NaN arc_pylon MUST NOT clobber x=60
    const pStart1 = ctx.panners.length;
    engine.consumeSimEvents([
      {
        type: 'deployable_fire',
        tick: 1,
        deployableId: 1,
        kind: 'arc_pylon',
        x: 60,
        y: 320,
        targetX: 80,
        targetY: 220,
      },
      {
        type: 'deployable_fire',
        tick: 1,
        deployableId: 2,
        kind: 'arc_pylon',
        x: Number.NaN,
        y: 320,
        targetX: 80,
        targetY: 220,
      },
    ]);
    expect(ctx.panners.length).toBe(pStart1 + 1);
    expect(ctx.panners[pStart1]!.pan.value).toBeLessThan(-0.5);

    // 2. deployable_fire: initial NaN shoulder_autocannon followed by valid x=480 MUST promote x=480
    ctx.advanceTime(0.3);
    const pStart2 = ctx.panners.length;
    engine.consumeSimEvents([
      {
        type: 'deployable_fire',
        tick: 2,
        deployableId: 3,
        kind: 'shoulder_autocannon',
        x: Number.NaN,
        y: 320,
        targetX: 460,
        targetY: 220,
      },
      {
        type: 'deployable_fire',
        tick: 2,
        deployableId: 4,
        kind: 'shoulder_autocannon',
        x: 480,
        y: 320,
        targetX: 460,
        targetY: 220,
      },
    ]);
    expect(ctx.panners.length).toBe(pStart2 + 1);
    expect(ctx.panners[pStart2]!.pan.value).toBeGreaterThan(0.5);

    // 3. deployable_spawn: valid arc_pylon at x=65 followed by NaN arc_pylon preserves x=65
    ctx.advanceTime(0.3);
    const pStart3 = ctx.panners.length;
    engine.consumeSimEvents([
      { type: 'deployable_spawn', tick: 3, deployableId: 5, kind: 'arc_pylon', x: 65, y: 340 },
      { type: 'deployable_spawn', tick: 3, deployableId: 6, kind: 'arc_pylon', x: Number.NaN, y: 340 },
    ]);
    expect(ctx.panners.length).toBe(pStart3 + 1);
    expect(ctx.panners[pStart3]!.pan.value).toBeLessThan(-0.5);

    // 4. guardrail_bounce with missing side: initial x=NaN followed by finite x=480 promotes x=480
    ctx.advanceTime(0.3);
    const pStart4 = ctx.panners.length;
    engine.consumeSimEvents([
      {
        type: 'guardrail_bounce',
        tick: 4,
        x: Number.NaN,
        y: 300,
        side: undefined as unknown as 'left',
      },
      {
        type: 'guardrail_bounce',
        tick: 4,
        x: 480,
        y: 300,
        side: undefined as unknown as 'right',
      },
    ]);
    expect(ctx.panners.length).toBe(pStart4 + 1);
    expect(ctx.panners[pStart4]!.pan.value).toBeGreaterThan(0.5);

    // 5. blade_phase & blade_return with optional x pan spatially (and stay centered when x is omitted)
    ctx.advanceTime(0.3);
    const pStart5 = ctx.panners.length;
    engine.consumeSimEvents([
      { type: 'blade_phase', phase: 'hover', x: 60 } as unknown as SoundEngineEvent,
    ]);
    expect(ctx.panners.length).toBe(pStart5 + 1);
    expect(ctx.panners[pStart5]!.pan.value).toBeLessThan(-0.5);

    ctx.advanceTime(0.3);
    const pStart6 = ctx.panners.length;
    engine.consumeSimEvents([
      { type: 'blade_return', tick: 6, x: 480 } as unknown as SoundEngineEvent,
    ]);
    expect(ctx.panners.length).toBe(pStart6 + 1);
    expect(ctx.panners[pStart6]!.pan.value).toBeGreaterThan(0.5);

    ctx.advanceTime(0.3);
    const pStart7 = ctx.panners.length;
    engine.consumeSimEvents([{ type: 'blade_phase', phase: 'return' }]);
    expect(ctx.panners.length).toBe(pStart7);

    expect(ctx.violations).toEqual([]);
    engine.dispose();
  });

  it('[R5.3 Audit P1-2] shouldPromoteCoalescedX preserves finite spatial X when a higher-metric event carries NaN/Infinity across all 5 coalesced combat events', () => {
    const { ctx, engine } = createSpatialHarness();

    const batches: ReadonlyArray<{
      readonly label: string;
      readonly events: readonly SoundEngineEvent[];
    }> = [
      {
        label: 'overkill_blast',
        events: [
          {
            type: 'overkill_blast',
            tick: 10,
            x: 60,
            y: 300,
            radiusPx: 80,
            damage: 40,
            hitCount: 2,
          },
          {
            type: 'overkill_blast',
            tick: 10,
            x: Number.NaN,
            y: 300,
            radiusPx: 140,
            damage: 90,
            hitCount: 5,
          },
        ],
      },
      {
        label: 'ember_detonate',
        events: [
          {
            type: 'ember_detonate',
            tick: 11,
            x: 60,
            y: 300,
            radiusPx: 60,
            charges: 2,
            damage: 30,
            hitCount: 1,
          },
          {
            type: 'ember_detonate',
            tick: 11,
            x: Number.POSITIVE_INFINITY,
            y: 300,
            radiusPx: 120,
            charges: 6,
            damage: 80,
            hitCount: 4,
          },
        ],
      },
      {
        label: 'quench_cone',
        events: [
          {
            type: 'quench_cone',
            tick: 12,
            x: 60,
            y: 300,
            angle: -Math.PI / 2,
            rangePx: 180,
            halfAngleRad: 0.4,
            ventedHeat: 25,
            hitCount: 2,
          },
          {
            type: 'quench_cone',
            tick: 12,
            x: Number.NaN,
            y: 300,
            angle: -Math.PI / 2,
            rangePx: 220,
            halfAngleRad: 0.5,
            ventedHeat: 75,
            hitCount: 6,
          },
        ],
      },
      {
        label: 'fuel_air_blast',
        events: [
          {
            type: 'fuel_air_blast',
            tick: 13,
            x: 60,
            y: 300,
            radiusPx: 90,
            damage: 50,
            hitCount: 2,
          },
          {
            type: 'fuel_air_blast',
            tick: 13,
            x: Number.NaN,
            y: 300,
            radiusPx: 160,
            damage: 110,
            hitCount: 5,
          },
        ],
      },
      {
        label: 'bulwark_slam',
        events: [
          {
            type: 'bulwark_slam',
            tick: 14,
            x: 60,
            y: 300,
            radiusPx: 90,
            damage: 45,
            hitCount: 2,
          },
          {
            type: 'bulwark_slam',
            tick: 14,
            x: Number.NEGATIVE_INFINITY,
            y: 300,
            radiusPx: 150,
            damage: 95,
            hitCount: 5,
          },
        ],
      },
    ];

    for (let i = 0; i < batches.length; i += 1) {
      const batch = batches[i]!;
      ctx.advanceTime(0.4);
      const pBefore = ctx.panners.length;
      engine.consumeSimEvents(batch.events);
      expect(ctx.panners.length, `${batch.label}: must preserve finite left panner`).toBe(
        pBefore + 1,
      );
      expect(ctx.panners[pBefore]!.pan.value, `${batch.label}: pan left < -0.5`).toBeLessThan(-0.5);
    }

    expect(ctx.violations).toEqual([]);
    engine.dispose();
  });

  it('[R5.4 Audit P1-2] applyMasterGainRamp snaps masterGain.gain immediately on suspended/interrupted contexts with zero frozen-clock leak', () => {
    for (const ctxState of ['suspended', 'interrupted'] as const) {
      const { ctx, engine } = createSpatialHarness();
      const masterGain = ctx.gains[1]!;

      // Active running master gain at 0.8
      expect(engine.playFire('gatling', 0.2, false)).toBe(true);
      ctx.advanceTime(0.1);

      // OS suspends/interrupts context while clock freezes
      ctx.state = ctxState;
      const opsBeforeMute = masterGain.gain.ops.length;
      engine.setMuted(true);

      const muteOps = masterGain.gain.ops.slice(opsBeforeMute);
      expect(masterGain.gain.value, `${ctxState}: masterGain.gain.value snapped to 0`).toBe(0);
      expect(
        muteOps.some((o) => o.op === 'set' && o.value === 0),
        `${ctxState}: setValueAtTime(0) emitted`,
      ).toBe(true);
      expect(
        muteOps.some((o) => o.op === 'lin'),
        `${ctxState}: no frozen-clock linearRampToValueAtTime emitted`,
      ).toBe(false);

      // Resuming 2ms later and unmuting MUST ramp cleanly UP from 0 (never anchor near 0.72!)
      ctx.state = 'running';
      ctx.advanceTime(0.002);
      const opsBeforeUnmute = masterGain.gain.ops.length;
      engine.setMuted(false);
      const unmuteOps = masterGain.gain.ops.slice(opsBeforeUnmute);
      const unmuteAnchor = unmuteOps.find((o) => o.op === 'set');
      expect(unmuteAnchor).toBeDefined();
      expect(unmuteAnchor!.value, `${ctxState}: unmute starts cleanly from 0`).toBeLessThanOrEqual(
        0.001,
      );

      expect(ctx.violations).toEqual([]);
      engine.dispose();
    }
  });

  it('[M5.3-B] forwards spatialPanEnabled from ProceduralSoundEngine to lazy-created and live ProceduralMusicEngine', () => {
    const { ctx, engine } = createSpatialHarness();

    // 1. Disabling spatial pan BEFORE first updateMusic() keeps lazy music engine strictly mono (0 panners)
    engine.setSpatialPanEnabled(false);
    for (let i = 0; i < 12; i += 1) {
      ctx.advanceTime(0.05);
      engine.updateMusic({
        phase: 'combat',
        tide: 10,
        armoryOpen: false,
        showcaseOpen: false,
        bossWarningActive: false,
        bossWarningProgress: 0,
        activeBossId: 'tidebringer-veilcaster',
        activeBossForm: 2,
        activeBossHpRatio: 0.5,
        combatIntensity: 0.9,
        turretOverheated: false,
        climaxOutroAct: 'idle',
        tabHidden: false,
      });
    }
    expect(engine.getMusicTelemetry().spatialPanEnabled).toBe(false);
    expect(ctx.panners.length).toBe(0);

    // 2. Enabling spatial pan mid-session propagates live to musicEngine -> stereo arps/ticks allocate panners
    engine.setSpatialPanEnabled(true);
    expect(engine.getMusicTelemetry().spatialPanEnabled).toBe(true);
    for (let i = 0; i < 12; i += 1) {
      ctx.advanceTime(0.05);
      engine.updateMusic({
        phase: 'combat',
        tide: 10,
        armoryOpen: false,
        showcaseOpen: false,
        bossWarningActive: false,
        bossWarningProgress: 0,
        activeBossId: 'tidebringer-veilcaster',
        activeBossForm: 2,
        activeBossHpRatio: 0.5,
        combatIntensity: 0.9,
        turretOverheated: false,
        climaxOutroAct: 'idle',
        tabHidden: false,
      });
    }
    const pannersWhenEnabled = ctx.panners.length;
    expect(pannersWhenEnabled).toBeGreaterThan(0);

    // 3. Disabling spatial pan mid-session stops new music panners AND recenters in-flight/lookahead panners
    engine.setSpatialPanEnabled(false);
    expect(engine.getMusicTelemetry().spatialPanEnabled).toBe(false);
    const activeBeforeDisablePanners = ctx.panners.slice(0, pannersWhenEnabled);
    expect(
      activeBeforeDisablePanners.some((p) => {
        const last = p.pan.ops[p.pan.ops.length - 1];
        return last !== undefined && last.value === 0;
      }),
    ).toBe(true);
    for (let i = 0; i < 10; i += 1) {
      ctx.advanceTime(0.05);
      engine.updateMusic({
        phase: 'combat',
        tide: 10,
        armoryOpen: false,
        showcaseOpen: false,
        bossWarningActive: false,
        bossWarningProgress: 0,
        activeBossId: 'tidebringer-veilcaster',
        activeBossForm: 2,
        activeBossHpRatio: 0.5,
        combatIntensity: 0.9,
        turretOverheated: false,
        climaxOutroAct: 'idle',
        tabHidden: false,
      });
    }
    expect(ctx.panners.length).toBe(pannersWhenEnabled);

    expect(ctx.violations).toEqual([]);
    engine.dispose();
  });

  it('preserves project hard hygiene invariants across src/audio/types.ts, index.ts & soundEngine.ts', () => {
    for (const relPath of [
      'src/audio/types.ts',
      'src/audio/index.ts',
      'src/audio/soundEngine.ts',
    ] as const) {
      const src = readFileSync(resolve(process.cwd(), relPath), 'utf8');
      expect(src, `${relPath} any`).not.toMatch(/\bany\b/);
      expect(src, `${relPath} setTargetAtTime`).not.toContain('setTargetAtTime');
      expect(src, `${relPath} wave/zombie`).not.toMatch(
        /(?:^|[^a-z])waves?(?:[^a-z]|$)|\bzombies?\b|僵尸|丧尸/i,
      );
      expect(src, `${relPath} camelWave`).not.toMatch(
        /\b[wW]aves?(?!Shaper)[A-Z0-9_]|[a-z](?<!Periodic)Waves?(?!Shaper)(?![a-z])/,
      );
    }
    const soundSrc = readFileSync(resolve(process.cwd(), 'src/audio/soundEngine.ts'), 'utf8');
    expect(soundSrc).not.toMatch(/\bfor\s*\([^)]*\bof\b/);
    expect(soundSrc).not.toContain('`');
  });
});
