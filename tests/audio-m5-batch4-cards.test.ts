import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  FILAMENT_SPAWN_THROTTLE_MS,
  GRAVITY_BARRICADE_BLAST_THROTTLE_MS,
  KILN_DRAFT_WIND_THROTTLE_MS,
  MAX_VOICES,
  ProceduralSoundEngine,
  SHATTER_BREACH_CONE_THROTTLE_MS,
  THERMAL_SHIELD_CAPACITOR_THROTTLE_MS,
  VOLATILE_ASHFALL_BLAST_THROTTLE_MS,
} from '../src/audio/soundEngine.ts';
import type { SoundEngineEvent } from '../src/audio/soundEngine.ts';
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

interface RecordedParamOp {
  readonly op: 'set' | 'lin' | 'exp' | 'cancel';
  readonly value: number;
  readonly time: number;
}

class StrictAudioParam implements AudioParamLike {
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

  setValueAtTime(v: number, t: number): void {
    this.checkBounds(v, 'setValueAtTime');
    if (!Number.isFinite(t) || t < 0) {
      this.violations.push(`${this.label}.setValueAtTime: invalid time ${t}`);
    }
    this.ops.push({ op: 'set', value: v, time: t });
    this.value = v;
    this.lastVal = v;
    this.lastTime = t;
  }

  linearRampToValueAtTime(v: number, t: number): void {
    this.checkBounds(v, 'linearRampToValueAtTime');
    if (!Number.isFinite(t) || t < 0) {
      this.violations.push(`${this.label}.linearRampToValueAtTime: invalid time ${t}`);
    }
    if (this.lastTime !== null && t < this.lastTime) {
      this.violations.push(
        `${this.label}.linearRampToValueAtTime: decreasing time ${this.lastTime} -> ${t}`,
      );
    }
    this.ops.push({ op: 'lin', value: v, time: t });
    this.value = v;
    this.lastVal = v;
    this.lastTime = t;
  }

  exponentialRampToValueAtTime(v: number, t: number): void {
    if (!Number.isFinite(v) || v < 0.0001) {
      this.violations.push(`${this.label}.exp: target ${v} < 0.0001`);
    }
    if (!Number.isFinite(this.lastVal) || this.lastVal <= 0) {
      this.violations.push(`${this.label}.exp: start ${this.lastVal} <= 0`);
    }
    if (!Number.isFinite(t) || t < 0) {
      this.violations.push(`${this.label}.exp: invalid time ${t}`);
    }
    if (this.lastTime !== null && t <= this.lastTime) {
      this.violations.push(`${this.label}.exp: non-increasing time ${this.lastTime} -> ${t}`);
    }
    this.ops.push({ op: 'exp', value: v, time: t });
    this.value = v;
    this.lastVal = v;
    this.lastTime = t;
  }

  cancelScheduledValues(t: number): void {
    if (!Number.isFinite(t) || t < 0) {
      this.violations.push(`${this.label}.cancelScheduledValues: invalid time ${t}`);
    }
    this.ops.push({ op: 'cancel', value: Number.NaN, time: t });
    this.lastTime = null;
  }
}

class MockNode implements AudioNodeLike {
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

class MockGainNode extends MockNode implements GainNodeLike {
  readonly gain: StrictAudioParam;

  constructor(label: string, violations: string[]) {
    super();
    this.gain = new StrictAudioParam(1, `${label}.gain`, violations, 0, 2);
  }
}

class MockFilterNode extends MockNode implements BiquadFilterNodeLike {
  type: BiquadFilterType = 'lowpass';
  readonly frequency: StrictAudioParam;
  readonly Q: StrictAudioParam;

  constructor(label: string, violations: string[]) {
    super();
    this.frequency = new StrictAudioParam(350, `${label}.freq`, violations, 1, 24000);
    this.Q = new StrictAudioParam(1, `${label}.Q`, violations, 0.01, 30);
  }
}

class MockCompressorNode extends MockNode implements DynamicsCompressorNodeLike {
  readonly threshold: StrictAudioParam;
  readonly knee: StrictAudioParam;
  readonly ratio: StrictAudioParam;
  readonly attack: StrictAudioParam;
  readonly release: StrictAudioParam;

  constructor(violations: string[]) {
    super();
    this.threshold = new StrictAudioParam(-24, 'comp.threshold', violations);
    this.knee = new StrictAudioParam(30, 'comp.knee', violations);
    this.ratio = new StrictAudioParam(12, 'comp.ratio', violations);
    this.attack = new StrictAudioParam(0.003, 'comp.attack', violations);
    this.release = new StrictAudioParam(0.25, 'comp.release', violations);
  }
}

class MockStereoPannerNode extends MockNode implements StereoPannerNodeLike {
  readonly pan: StrictAudioParam;

  constructor(label: string, violations: string[]) {
    super();
    this.pan = new StrictAudioParam(0, `${label}.pan`, violations, -1, 1);
  }
}

class MockAudioBuffer implements AudioBufferLike {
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

class MockOscillatorNode extends MockNode implements OscillatorNodeLike {
  type: OscillatorType = 'sine';
  readonly frequency: StrictAudioParam;
  onended: AudioEndedHandler | null = null;
  startedAt: number | null = null;
  stoppedAt: number | null = null;

  constructor(label: string, violations: string[]) {
    super();
    this.frequency = new StrictAudioParam(440, `${label}.freq`, violations, 1, 24000);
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

class MockBufferSourceNode extends MockNode implements AudioBufferSourceNodeLike {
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

class Batch4MockAudioContext implements AudioContextLike {
  state: AudioContextStateLike = 'running';
  currentTime = 1.0;
  readonly sampleRate: number;
  readonly destination = new MockNode();

  constructor(sampleRate = 48000) {
    this.sampleRate = sampleRate;
  }

  readonly gains: MockGainNode[] = [];
  readonly filters: MockFilterNode[] = [];
  readonly compressors: MockCompressorNode[] = [];
  readonly buffers: MockAudioBuffer[] = [];
  readonly oscs: MockOscillatorNode[] = [];
  readonly bufferSources: MockBufferSourceNode[] = [];
  readonly panners: MockStereoPannerNode[] = [];
  readonly voiceNodes: MockNode[] = [];
  readonly violations: string[] = [];

  failNextOscillator = false;
  private graphReady = false;

  async resume(): Promise<void> {
    if (this.state !== 'closed') {
      this.state = 'running';
    }
  }

  async close(): Promise<void> {
    this.state = 'closed';
  }

  advanceTime(deltaSec: number): void {
    this.currentTime += deltaSec;
  }

  triggerAllEnded(): void {
    for (const osc of this.oscs) {
      osc.triggerEnded();
    }
    for (const buf of this.bufferSources) {
      buf.triggerEnded();
    }
  }

  totalVoiceNodeCount(): number {
    return this.voiceNodes.length;
  }

  createGain(): GainNodeLike {
    const node = new MockGainNode(`gain#${this.gains.length}`, this.violations);
    this.gains.push(node);
    if (this.graphReady) {
      this.voiceNodes.push(node);
    }
    return node;
  }

  createBiquadFilter(): BiquadFilterNodeLike {
    const node = new MockFilterNode(`flt#${this.filters.length}`, this.violations);
    this.filters.push(node);
    if (this.graphReady) {
      this.voiceNodes.push(node);
    }
    return node;
  }

  createDynamicsCompressor(): DynamicsCompressorNodeLike {
    const node = new MockCompressorNode(this.violations);
    this.compressors.push(node);
    return node;
  }

  createStereoPanner(): StereoPannerNodeLike {
    const node = new MockStereoPannerNode(`pan#${this.panners.length}`, this.violations);
    this.panners.push(node);
    if (this.graphReady) {
      this.voiceNodes.push(node);
    }
    return node;
  }

  createBuffer(channels: number, length: number, sampleRate: number): AudioBufferLike {
    const buf = new MockAudioBuffer(channels, length, sampleRate);
    this.buffers.push(buf);
    if (this.buffers.length >= 2) {
      this.graphReady = true;
    }
    return buf;
  }

  createOscillator(): OscillatorNodeLike {
    if (this.failNextOscillator) {
      this.failNextOscillator = false;
      throw new Error('Injected oscillator creation failure');
    }
    const osc = new MockOscillatorNode(`osc#${this.oscs.length}`, this.violations);
    this.oscs.push(osc);
    if (this.graphReady) {
      this.voiceNodes.push(osc);
    }
    return osc;
  }

  createBufferSource(): AudioBufferSourceNodeLike {
    const src = new MockBufferSourceNode();
    this.bufferSources.push(src);
    if (this.graphReady) {
      this.voiceNodes.push(src);
    }
    return src;
  }
}

function createHarness(seed = 0x520b4, maxVoices = MAX_VOICES, sampleRate = 48000): {
  ctx: Batch4MockAudioContext;
  engine: ProceduralSoundEngine;
} {
  const ctx = new Batch4MockAudioContext(sampleRate);
  const engine = new ProceduralSoundEngine({
    contextFactory: () => ctx,
    seed,
    maxVoices,
  });
  engine.unlock();
  return { ctx, engine };
}

function assertValidVoiceGains(gains: readonly MockGainNode[], label: string): void {
  expect(gains.length, `${label}: expected at least 1 voice gain`).toBeGreaterThan(0);
  let sumPeaks = 0;
  for (let i = 0; i < gains.length; i += 1) {
    const ops = gains[i]!.gain.ops;
    expect(ops.length, `${label} gain[${i}]: enough ADR ops`).toBeGreaterThanOrEqual(4);
    expect(ops[0]?.op, `${label} gain[${i}]: starts with set(0)`).toBe('set');
    expect(ops[0]?.value, `${label} gain[${i}]: starts at 0`).toBe(0);
    expect(ops[1]?.op, `${label} gain[${i}]: linear attack`).toBe('lin');
    const peak = ops[1]!.value;
    expect(peak, `${label} gain[${i}]: positive peak`).toBeGreaterThan(0.02);
    expect(peak, `${label} gain[${i}]: safe non-clipping single layer peak`).toBeLessThan(0.45);
    sumPeaks += peak;
    const prev = ops[ops.length - 2];
    const last = ops[ops.length - 1];
    expect(prev?.op, `${label} gain[${i}]: exponential release`).toBe('exp');
    expect(prev?.value, `${label} gain[${i}]: exp >= 0.0001`).toBeGreaterThanOrEqual(0.0001);
    expect(last?.op, `${label} gain[${i}]: 5ms clickless linear tail`).toBe('lin');
    expect(last?.value, `${label} gain[${i}]: ends at 0`).toBe(0);
    expect(last!.time - prev!.time, `${label} gain[${i}]: 5ms tail`).toBeCloseTo(0.005, 5);
  }
  expect(sumPeaks, `${label}: combined layer peak sum safe`).toBeLessThan(1.0);
}

function assertAllNodesDisconnected(nodes: readonly MockNode[], label: string): void {
  expect(nodes.length, `${label}: expected voice nodes created`).toBeGreaterThan(0);
  for (let i = 0; i < nodes.length; i += 1) {
    expect(nodes[i]!.disconnectCount, `${label} node[${i}] disconnected`).toBeGreaterThanOrEqual(1);
  }
}

function extractMethodBody(source: string, signature: string): string {
  const start = source.indexOf(signature);
  expect(start, `method ${signature} must exist`).toBeGreaterThan(-1);
  const openBrace = source.indexOf('{', start);
  expect(openBrace, `method ${signature} open brace`).toBeGreaterThan(start);
  let depth = 0;
  for (let i = openBrace; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        return source.slice(start, i + 1);
      }
    }
  }
  throw new Error(`Unclosed method body for ${signature}`);
}

describe('M5.20 Batch 4 6-Event Procedural Audio & Spatial Coalescing', () => {
  it('exports all 6 exact Batch 4 *_THROTTLE_MS constants from soundEngine.ts', () => {
    expect(VOLATILE_ASHFALL_BLAST_THROTTLE_MS).toBe(120);
    expect(THERMAL_SHIELD_CAPACITOR_THROTTLE_MS).toBe(180);
    expect(GRAVITY_BARRICADE_BLAST_THROTTLE_MS).toBe(130);
    expect(KILN_DRAFT_WIND_THROTTLE_MS).toBe(260);
    expect(SHATTER_BREACH_CONE_THROTTLE_MS).toBe(100);
    expect(FILAMENT_SPAWN_THROTTLE_MS).toBe(85);
  });

  it('synthesizes distinct spectral signatures & variant contrast for all 6 play* methods with zero node leak and valid ADR', () => {
    // 1. playVolatileAshfallBlast: normal vs hitTurret=true variant contrast + radius scaling
    {
      const norm = createHarness(0x4101);
      const hit = createHarness(0x4101);
      const normNodesStart = norm.ctx.voiceNodes.length;
      const hitNodesStart = hit.ctx.voiceNodes.length;

      expect(norm.engine.playVolatileAshfallBlast(120, false)).toBe(true);
      expect(hit.engine.playVolatileAshfallBlast(120, true)).toBe(true);

      // Normal: deep sine sub drop + lowpass sawtooth + pink rumble + white ash sizzle
      expect(norm.ctx.oscs.length).toBe(2);
      expect(norm.ctx.oscs[0]!.type).toBe('sine');
      expect(norm.ctx.oscs[0]!.frequency.ops[1]!.value).toBeLessThan(
        norm.ctx.oscs[0]!.frequency.ops[0]!.value * 0.5,
      );
      expect(norm.ctx.oscs[1]!.type).toBe('sawtooth');
      expect(norm.ctx.bufferSources.length).toBe(2);
      expect(norm.ctx.bufferSources[0]!.buffer).toBe(norm.ctx.buffers[1]); // pink rumble
      expect(norm.ctx.bufferSources[1]!.buffer).toBe(norm.ctx.buffers[0]); // white ash sizzle tail
      expect(norm.ctx.bufferSources[1]!.startedAt!).toBeGreaterThan(
        norm.ctx.bufferSources[0]!.startedAt!,
      );

      // hitTurret=true adds high-contrast warning impact layer(s)
      expect(hit.ctx.oscs.length).toBeGreaterThan(norm.ctx.oscs.length);
      expect(hit.ctx.oscs.some((o) => o.frequency.ops[0]!.value >= 800)).toBe(true);
      expect(norm.ctx.oscs.some((o) => o.frequency.ops[0]!.value >= 800)).toBe(false);

      assertValidVoiceGains(norm.ctx.gains.slice(2), 'volatileAshfall normal');
      assertValidVoiceGains(hit.ctx.gains.slice(2), 'volatileAshfall hitTurret');

      norm.ctx.triggerAllEnded();
      hit.ctx.triggerAllEnded();
      expect(norm.engine.getTelemetry().activeVoices).toBe(0);
      expect(hit.engine.getTelemetry().activeVoices).toBe(0);
      assertAllNodesDisconnected(norm.ctx.voiceNodes.slice(normNodesStart), 'volatileAshfall norm');
      assertAllNodesDisconnected(hit.ctx.voiceNodes.slice(hitNodesStart), 'volatileAshfall hit');
      expect(norm.ctx.violations).toEqual([]);
      expect(hit.ctx.violations).toEqual([]);
      norm.engine.dispose();
      hit.engine.dispose();

      // Radius scaling (small 40 vs large 220)
      const small = createHarness(0x4102);
      const large = createHarness(0x4102);
      expect(small.engine.playVolatileAshfallBlast(40, false)).toBe(true);
      expect(large.engine.playVolatileAshfallBlast(220, false)).toBe(true);
      const smallDur = small.ctx.oscs[0]!.stoppedAt! - small.ctx.oscs[0]!.startedAt!;
      const largeDur = large.ctx.oscs[0]!.stoppedAt! - large.ctx.oscs[0]!.startedAt!;
      expect(largeDur).toBeGreaterThan(smallDur);
      expect(large.ctx.oscs[0]!.frequency.ops[0]!.value).toBeLessThan(
        small.ctx.oscs[0]!.frequency.ops[0]!.value,
      );
      small.engine.dispose();
      large.engine.dispose();
    }

    // 2. playThermalShieldCapacitor: normal vs cancelledOverheat=true relief contrast + barrier scaling
    {
      const norm = createHarness(0x4201);
      const cancel = createHarness(0x4201);

      expect(norm.engine.playThermalShieldCapacitor(false, 40)).toBe(true);
      expect(cancel.engine.playThermalShieldCapacitor(true, 40)).toBe(true);

      // Ascending resonance tones present in both
      expect(
        norm.ctx.oscs.some(
          (o) => o.frequency.ops[1]!.value > o.frequency.ops[0]!.value * 1.3,
        ),
      ).toBe(true);
      // cancelledOverheat=true adds brighter relief overtone layer and higher target frequency
      expect(cancel.ctx.oscs.length).toBeGreaterThan(norm.ctx.oscs.length);
      const normMaxHz = Math.max(
        ...norm.ctx.oscs.map((o) => Math.max(...o.frequency.ops.map((p) => p.value))),
      );
      const cancelMaxHz = Math.max(
        ...cancel.ctx.oscs.map((o) => Math.max(...o.frequency.ops.map((p) => p.value))),
      );
      expect(cancelMaxHz).toBeGreaterThan(normMaxHz * 1.4);
      expect(cancel.ctx.bufferSources.length).toBe(1);

      assertValidVoiceGains(norm.ctx.gains.slice(2), 'thermalShield normal');
      assertValidVoiceGains(cancel.ctx.gains.slice(2), 'thermalShield cancelledOverheat');

      norm.ctx.triggerAllEnded();
      cancel.ctx.triggerAllEnded();
      expect(norm.engine.getTelemetry().activeVoices).toBe(0);
      expect(cancel.engine.getTelemetry().activeVoices).toBe(0);
      assertAllNodesDisconnected(norm.ctx.voiceNodes, 'thermalShield normal');
      assertAllNodesDisconnected(cancel.ctx.voiceNodes, 'thermalShield cancelled');
      expect(norm.ctx.violations).toEqual([]);
      expect(cancel.ctx.violations).toEqual([]);
      norm.engine.dispose();
      cancel.engine.dispose();
    }

    // 3. playGravityBarricadeBlast: inward suction riser -> outward sub drop + high-Q rail hum
    {
      const { ctx, engine } = createHarness(0x4301);
      expect(engine.playGravityBarricadeBlast(140)).toBe(true);

      // Tone 0 rises inward at t=0; Tone 1 collapses downward AFTER inward suction
      expect(ctx.oscs.length).toBe(4);
      expect(ctx.oscs[0]!.frequency.ops[1]!.value).toBeGreaterThan(
        ctx.oscs[0]!.frequency.ops[0]!.value * 2.0,
      );
      expect(ctx.oscs[1]!.startedAt!).toBeGreaterThan(ctx.oscs[0]!.startedAt!);
      expect(ctx.oscs[1]!.frequency.ops[1]!.value).toBeLessThan(
        ctx.oscs[1]!.frequency.ops[0]!.value * 0.4,
      );
      // High-Q metallic barricade rail hum filter present (Q >= 4.0)
      expect(ctx.filters.some((f) => f.type === 'bandpass' && f.Q.value >= 4.0)).toBe(true);
      // Two noise layers: inward rising whoosh then outward lowpass shock
      expect(ctx.bufferSources.length).toBe(2);
      expect(ctx.bufferSources[1]!.startedAt!).toBeGreaterThan(ctx.bufferSources[0]!.startedAt!);

      assertValidVoiceGains(ctx.gains.slice(2), 'gravityBarricade');
      ctx.triggerAllEnded();
      expect(engine.getTelemetry().activeVoices).toBe(0);
      assertAllNodesDisconnected(ctx.voiceNodes, 'gravityBarricade');
      expect(ctx.violations).toEqual([]);
      engine.dispose();
    }

    // 4. playKilnDraftWind: warm rising cavity tones + arching bandpass wind noise + duration scaling
    {
      const shortH = createHarness(0x4401);
      const longH = createHarness(0x4401);

      expect(shortH.engine.playKilnDraftWind(30)).toBe(true);
      expect(longH.engine.playKilnDraftWind(360)).toBe(true);

      expect(shortH.ctx.oscs.length).toBe(2);
      expect(shortH.ctx.bufferSources.length).toBe(2);
      // Warm ascending cavity tones
      expect(shortH.ctx.oscs[0]!.frequency.ops[1]!.value).toBeGreaterThan(
        shortH.ctx.oscs[0]!.frequency.ops[0]!.value,
      );
      // Filtered wind noise has 3-point arching mid-frequency sweep (set + exp mid + exp end)
      const windFilters = shortH.ctx.filters.filter(
        (f) => f.type === 'bandpass' && f.frequency.ops.length === 3,
      );
      expect(windFilters.length).toBeGreaterThanOrEqual(1);
      const shortDur =
        shortH.ctx.bufferSources[0]!.stoppedAt! - shortH.ctx.bufferSources[0]!.startedAt!;
      const longDur =
        longH.ctx.bufferSources[0]!.stoppedAt! - longH.ctx.bufferSources[0]!.startedAt!;
      expect(longDur).toBeGreaterThan(shortDur * 1.25);

      assertValidVoiceGains(shortH.ctx.gains.slice(2), 'kilnDraft short');
      assertValidVoiceGains(longH.ctx.gains.slice(2), 'kilnDraft long');
      shortH.ctx.triggerAllEnded();
      longH.ctx.triggerAllEnded();
      expect(shortH.engine.getTelemetry().activeVoices).toBe(0);
      expect(longH.engine.getTelemetry().activeVoices).toBe(0);
      assertAllNodesDisconnected(shortH.ctx.voiceNodes, 'kilnDraft');
      expect(shortH.ctx.violations).toEqual([]);
      expect(longH.ctx.violations).toEqual([]);
      shortH.engine.dispose();
      longH.engine.dispose();
    }

    // 5. playShatterBreachCone: crisp crystal shatter + fan debris sweep, sharpness scales with hitCount
    {
      const low = createHarness(0x4501);
      const high = createHarness(0x4501);

      expect(low.engine.playShatterBreachCone(1)).toBe(true);
      expect(high.engine.playShatterBreachCone(10)).toBe(true);

      expect(low.ctx.oscs.length).toBe(3);
      expect(low.ctx.bufferSources.length).toBe(2);
      // High-Q crystalline fracture overtone (startHz >= 2000)
      expect(low.ctx.oscs[0]!.frequency.ops[0]!.value).toBeGreaterThan(2000);
      expect(high.ctx.oscs[0]!.frequency.ops[0]!.value).toBeGreaterThan(
        low.ctx.oscs[0]!.frequency.ops[0]!.value * 1.1,
      );
      // Higher hitCount increases filter sharpness (Q)
      expect(high.ctx.filters[0]!.Q.value).toBeGreaterThan(low.ctx.filters[0]!.Q.value);

      assertValidVoiceGains(low.ctx.gains.slice(2), 'shatterBreach low');
      assertValidVoiceGains(high.ctx.gains.slice(2), 'shatterBreach high');
      low.ctx.triggerAllEnded();
      high.ctx.triggerAllEnded();
      expect(low.engine.getTelemetry().activeVoices).toBe(0);
      assertAllNodesDisconnected(low.ctx.voiceNodes, 'shatterBreach');
      expect(low.ctx.violations).toEqual([]);
      expect(high.ctx.violations).toEqual([]);
      low.engine.dispose();
      high.engine.dispose();
    }

    // 6. playFilamentSpawn: taut rising high-Q metallic wire hum + fine electric spark
    {
      const { ctx, engine } = createHarness(0x4601);
      expect(engine.playFilamentSpawn()).toBe(true);

      expect(ctx.oscs.length).toBe(3);
      expect(ctx.bufferSources.length).toBe(1);
      // Rising tension sawtooth with high-Q >= 6.0 metallic filter
      expect(ctx.oscs[0]!.type).toBe('sawtooth');
      expect(ctx.oscs[0]!.frequency.ops[1]!.value).toBeGreaterThan(
        ctx.oscs[0]!.frequency.ops[0]!.value * 1.5,
      );
      expect(ctx.filters.some((f) => f.type === 'bandpass' && f.Q.value >= 6.0)).toBe(true);
      // High-frequency micro-spark noise (highpass >= 4500 Hz)
      expect(
        ctx.filters.some((f) => f.type === 'highpass' && f.frequency.ops[0]!.value >= 4500),
      ).toBe(true);

      assertValidVoiceGains(ctx.gains.slice(2), 'filamentSpawn');
      ctx.triggerAllEnded();
      expect(engine.getTelemetry().activeVoices).toBe(0);
      assertAllNodesDisconnected(ctx.voiceNodes, 'filamentSpawn');
      expect(ctx.violations).toEqual([]);
      engine.dispose();
    }
  });

  it('clamps NaN, Infinity, negative, and extreme numeric arguments safely without param violations', () => {
    const { ctx, engine } = createHarness(0x4701);
    const badValues = [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      -9999,
      0,
      999999,
    ];

    for (const v of badValues) {
      expect(engine.playVolatileAshfallBlast(v, true)).toBe(true);
      expect(engine.playThermalShieldCapacitor(true, v)).toBe(true);
      expect(engine.playGravityBarricadeBlast(v)).toBe(true);
      expect(engine.playKilnDraftWind(v)).toBe(true);
      expect(engine.playShatterBreachCone(v)).toBe(true);
      expect(engine.playFilamentSpawn()).toBe(true);
      ctx.triggerAllEnded();
      ctx.advanceTime(0.4);
    }

    expect(ctx.violations).toEqual([]);
    expect(engine.getTelemetry().activeVoices).toBe(0);
    engine.dispose();
  });

  it('enforces exact throttle windows, priority tiers (P3 vs P2), silence guards, rollback, and zero stale pan leakage', () => {
    // 1. Exact throttle windows + zero stale pan leak on throttle
    const throttleSpecs: ReadonlyArray<{
      readonly label: string;
      readonly throttleMs: number;
      readonly invoke: (e: ProceduralSoundEngine) => boolean;
    }> = [
      {
        label: 'volatile_ashfall_blast',
        throttleMs: VOLATILE_ASHFALL_BLAST_THROTTLE_MS,
        invoke: (e) => e.playVolatileAshfallBlast(120, false),
      },
      {
        label: 'thermal_shield_capacitor',
        throttleMs: THERMAL_SHIELD_CAPACITOR_THROTTLE_MS,
        invoke: (e) => e.playThermalShieldCapacitor(false, 35),
      },
      {
        label: 'gravity_barricade_blast',
        throttleMs: GRAVITY_BARRICADE_BLAST_THROTTLE_MS,
        invoke: (e) => e.playGravityBarricadeBlast(120),
      },
      {
        label: 'kiln_draft_wind',
        throttleMs: KILN_DRAFT_WIND_THROTTLE_MS,
        invoke: (e) => e.playKilnDraftWind(180),
      },
      {
        label: 'shatter_breach_cone',
        throttleMs: SHATTER_BREACH_CONE_THROTTLE_MS,
        invoke: (e) => e.playShatterBreachCone(3),
      },
      {
        label: 'filament_spawn',
        throttleMs: FILAMENT_SPAWN_THROTTLE_MS,
        invoke: (e) => e.playFilamentSpawn(),
      },
    ];

    // 0. Headless & pre-unlock silence guards allocate zero nodes and return false
    {
      const headless = new ProceduralSoundEngine();
      for (const spec of throttleSpecs) {
        expect(() => spec.invoke(headless), `${spec.label}: headless no-throw`).not.toThrow();
        expect(spec.invoke(headless), `${spec.label}: headless returns false`).toBe(false);
      }
      headless.dispose();

      const preCtx = new Batch4MockAudioContext();
      const preEngine = new ProceduralSoundEngine({ contextFactory: () => preCtx, seed: 0x4800 });
      for (const spec of throttleSpecs) {
        preEngine.setNextVoicePan(0.6);
        expect(spec.invoke(preEngine), `${spec.label}: pre-unlock returns false`).toBe(false);
      }
      expect(preCtx.totalVoiceNodeCount()).toBe(0);
      preEngine.dispose();
    }

    for (const spec of throttleSpecs) {
      const { ctx, engine } = createHarness(0x4801);
      expect(spec.invoke(engine), `${spec.label}: initial play`).toBe(true);

      // Inside throttle window: arm stale pan -> throttled call must return false, allocate 0 nodes, AND clear stale pan!
      ctx.advanceTime((spec.throttleMs - 5) / 1000);
      const nodesBefore = ctx.totalVoiceNodeCount();
      const throttledBefore = engine.getTelemetry().throttledCount;
      engine.setNextVoicePan(0.6);
      expect(spec.invoke(engine), `${spec.label}: throttled inside window`).toBe(false);
      expect(ctx.totalVoiceNodeCount(), `${spec.label}: 0 nodes allocated when throttled`).toBe(
        nodesBefore,
      );
      expect(engine.getTelemetry().throttledCount).toBe(throttledBefore + 1);

      // Subsequent unpanned playFire must NOT inherit the stale +0.6 pan!
      const pannersBeforeFire = ctx.panners.length;
      expect(engine.playFire('ashrain', 0.2)).toBe(true);
      expect(ctx.panners.length, `${spec.label}: zero stale pan leak after throttle`).toBe(
        pannersBeforeFire,
      );

      // Past throttle window: re-enables
      ctx.advanceTime(0.01); // total = throttleMs + 5ms
      expect(spec.invoke(engine), `${spec.label}: replays after throttle window`).toBe(true);

      // Transient oscillator failure rollback does not lock throttle
      ctx.triggerAllEnded();
      ctx.advanceTime(0.4);
      ctx.failNextOscillator = true;
      expect(spec.invoke(engine), `${spec.label}: failure returns false`).toBe(false);
      expect(spec.invoke(engine), `${spec.label}: immediate retry succeeds`).toBe(true);

      // Muted guard allocates 0 nodes AND clears stale pan
      ctx.triggerAllEnded();
      ctx.advanceTime(0.4);
      engine.setMuted(true);
      const mutedNodes = ctx.totalVoiceNodeCount();
      engine.setNextVoicePan(-0.62);
      expect(spec.invoke(engine), `${spec.label}: muted returns false`).toBe(false);
      expect(ctx.totalVoiceNodeCount()).toBe(mutedNodes);
      engine.setMuted(false);
      const pannersAfterUnmute = ctx.panners.length;
      expect(engine.playFire('ridgebreaker', 0.2)).toBe(true);
      expect(ctx.panners.length, `${spec.label}: zero stale pan leak after muted guard`).toBe(
        pannersAfterUnmute,
      );

      // Dispose guard allocates 0 nodes
      engine.dispose();
      const disposedNodes = ctx.totalVoiceNodeCount();
      expect(spec.invoke(engine), `${spec.label}: disposed returns false`).toBe(false);
      expect(ctx.totalVoiceNodeCount()).toBe(disposedNodes);
      expect(ctx.violations).toEqual([]);
    }

    // 2. Centered methods force pan = 0 even when caller pre-armed nextVoicePan
    {
      const { ctx, engine } = createHarness(0x4802);
      engine.setNextVoicePan(0.65);
      expect(engine.playThermalShieldCapacitor(true, 60)).toBe(true);
      expect(ctx.panners.length, 'playThermalShieldCapacitor ignores pre-armed pan').toBe(0);

      engine.setNextVoicePan(-0.65);
      expect(engine.playKilnDraftWind(180)).toBe(true);
      expect(ctx.panners.length, 'playKilnDraftWind ignores pre-armed pan').toBe(0);
      engine.dispose();
    }

    // 3. Priority hierarchy under maxVoices = 1:
    //    P3 (volatile_ashfall, thermal_shield, gravity_barricade, shatter_breach) preempt P2, yield to P4
    //    P2 (kiln_draft_wind, filament_spawn) preempt P1, cannot preempt P2/P3
    const p3Cases: ReadonlyArray<(e: ProceduralSoundEngine) => boolean> = [
      (e) => e.playVolatileAshfallBlast(120, false),
      (e) => e.playThermalShieldCapacitor(false, 40),
      (e) => e.playGravityBarricadeBlast(120),
      (e) => e.playShatterBreachCone(3),
    ];
    for (const invokeP3 of p3Cases) {
      const { ctx, engine } = createHarness(0x4803, 1);
      expect(engine.playKilnDraftWind(180)).toBe(true); // P2 occupies sole slot
      expect(invokeP3(engine)).toBe(true); // P3 preempts P2!
      ctx.advanceTime(0.01);
      expect(engine.playFilamentSpawn()).toBe(false); // P2 cannot preempt P3
      expect(engine.playEmergencyBulkhead(120)).toBe(true); // P4 preempts P3
      ctx.advanceTime(0.22); // past P3 throttle, P4 bulkhead still active
      expect(invokeP3(engine)).toBe(false); // P3 cannot preempt P4
      engine.dispose();
    }

    const p2Cases: ReadonlyArray<(e: ProceduralSoundEngine) => boolean> = [
      (e) => e.playKilnDraftWind(180),
      (e) => e.playFilamentSpawn(),
    ];
    for (const invokeP2 of p2Cases) {
      const { ctx, engine } = createHarness(0x4804, 1);
      expect(engine.playFire('ridgebreaker', 0.2)).toBe(true); // P1 occupies sole slot (220ms)
      expect(invokeP2(engine)).toBe(true); // P2 preempts P1!
      ctx.advanceTime(0.01);
      expect(engine.playHeatVent(false)).toBe(false); // P2 cannot preempt P2
      expect(engine.playVolatileAshfallBlast(120, false)).toBe(true); // P3 preempts P2
      engine.dispose();
    }
  });

  it('wires consumeSimEvents with spatial panning, midpoint pan for filament_spawn, strict centering, and kiln_draft_wind active:false silence', () => {
    const { ctx, engine } = createHarness(0x4901);

    // 1. volatile_ashfall_blast: left vs right spatial pan
    const p1 = ctx.panners.length;
    engine.consumeSimEvents([
      {
        type: 'volatile_ashfall_blast',
        tick: 1,
        targetId: 11,
        x: 60,
        y: 300,
        radiusPx: 110,
        damage: 50,
        hitCount: 3,
        hitTurret: false,
      },
    ]);
    expect(ctx.panners.length).toBe(p1 + 1);
    expect(ctx.panners[p1]!.pan.value).toBeLessThan(-0.5);

    ctx.advanceTime(0.3);
    const p2 = ctx.panners.length;
    engine.consumeSimEvents([
      {
        type: 'volatile_ashfall_blast',
        tick: 2,
        targetId: 12,
        x: 480,
        y: 300,
        radiusPx: 110,
        damage: 50,
        hitCount: 3,
        hitTurret: true,
      },
    ]);
    expect(ctx.panners.length).toBe(p2 + 1);
    expect(ctx.panners[p2]!.pan.value).toBeGreaterThan(0.5);

    // 2. gravity_barricade_blast: left vs right spatial pan
    ctx.advanceTime(0.3);
    const p3 = ctx.panners.length;
    engine.consumeSimEvents([
      {
        type: 'gravity_barricade_blast',
        tick: 3,
        deployableId: 1,
        side: -1,
        x: 60,
        y: 420,
        radiusPx: 130,
        damage: 60,
        hitCount: 4,
      },
    ]);
    expect(ctx.panners.length).toBe(p3 + 1);
    expect(ctx.panners[p3]!.pan.value).toBeLessThan(-0.5);

    ctx.advanceTime(0.3);
    const p4 = ctx.panners.length;
    engine.consumeSimEvents([
      {
        type: 'gravity_barricade_blast',
        tick: 4,
        deployableId: 2,
        side: 1,
        x: 480,
        y: 420,
        radiusPx: 130,
        damage: 60,
        hitCount: 4,
      },
    ]);
    expect(ctx.panners.length).toBe(p4 + 1);
    expect(ctx.panners[p4]!.pan.value).toBeGreaterThan(0.5);

    // 3. shatter_breach_cone: left vs right spatial pan
    ctx.advanceTime(0.3);
    const p5 = ctx.panners.length;
    engine.consumeSimEvents([
      {
        type: 'shatter_breach_cone',
        tick: 5,
        targetId: 21,
        x: 60,
        y: 320,
        dirAngle: -Math.PI / 2,
        lengthPx: 180,
        halfAngleRad: 0.45,
        damage: 45,
        hitCount: 3,
      },
    ]);
    expect(ctx.panners.length).toBe(p5 + 1);
    expect(ctx.panners[p5]!.pan.value).toBeLessThan(-0.5);

    ctx.advanceTime(0.3);
    const p6 = ctx.panners.length;
    engine.consumeSimEvents([
      {
        type: 'shatter_breach_cone',
        tick: 6,
        targetId: 22,
        x: 480,
        y: 320,
        dirAngle: -Math.PI / 2,
        lengthPx: 180,
        halfAngleRad: 0.45,
        damage: 45,
        hitCount: 3,
      },
    ]);
    expect(ctx.panners.length).toBe(p6 + 1);
    expect(ctx.panners[p6]!.pan.value).toBeGreaterThan(0.5);

    // 4. filament_spawn: midpoint (x1 + x2) * 0.5 left, right, center-spanning, and non-finite centered
    ctx.advanceTime(0.3);
    const p7 = ctx.panners.length;
    engine.consumeSimEvents([
      {
        type: 'filament_spawn',
        tick: 7,
        filamentId: 1,
        x1: 40,
        y1: 300,
        x2: 80,
        y2: 340,
        durationTicks: 120,
      },
    ]);
    expect(ctx.panners.length).toBe(p7 + 1);
    expect(ctx.panners[p7]!.pan.value).toBeLessThan(-0.5);

    ctx.advanceTime(0.3);
    const p8 = ctx.panners.length;
    engine.consumeSimEvents([
      {
        type: 'filament_spawn',
        tick: 8,
        filamentId: 2,
        x1: 460,
        y1: 300,
        x2: 500,
        y2: 340,
        durationTicks: 120,
      },
    ]);
    expect(ctx.panners.length).toBe(p8 + 1);
    expect(ctx.panners[p8]!.pan.value).toBeGreaterThan(0.5);

    // Spanning center (x1=60, x2=480 -> mid=270 -> deadzone center -> 0 panners)
    ctx.advanceTime(0.3);
    const p9 = ctx.panners.length;
    const playedBeforeCenterFil = engine.getTelemetry().playedCount;
    engine.consumeSimEvents([
      {
        type: 'filament_spawn',
        tick: 9,
        filamentId: 3,
        x1: 60,
        y1: 300,
        x2: 480,
        y2: 340,
        durationTicks: 120,
      },
    ]);
    expect(engine.getTelemetry().playedCount).toBe(playedBeforeCenterFil + 1);
    expect(ctx.panners.length, 'center-spanning filament creates 0 panners').toBe(p9);

    // Non-finite x1 or x2 -> centered (0 panners)
    for (const [x1, x2] of [
      [Number.NaN, 60],
      [60, Number.POSITIVE_INFINITY],
      [1e308, 1e308],
    ] as const) {
      ctx.advanceTime(0.3);
      const pBefore = ctx.panners.length;
      const playedBefore = engine.getTelemetry().playedCount;
      engine.consumeSimEvents([
        {
          type: 'filament_spawn',
          tick: 10,
          filamentId: 4,
          x1,
          y1: 300,
          x2,
          y2: 340,
          durationTicks: 120,
        },
      ]);
      expect(engine.getTelemetry().playedCount).toBe(playedBefore + 1);
      expect(ctx.panners.length, `non-finite filament (${x1}, ${x2}) must stay centered`).toBe(
        pBefore,
      );
    }

    // 5. thermal_shield_capacitor & kiln_draft_wind(active: true): strictly centered (0 panners)
    ctx.advanceTime(0.4);
    const pCentered = ctx.panners.length;
    const playedBeforeCentered = engine.getTelemetry().playedCount;
    engine.consumeSimEvents([
      {
        type: 'thermal_shield_capacitor',
        tick: 11,
        barrierConsumed: 45,
        cancelledOverheat: true,
        lockCutSec: 1.5,
        resultingHeat: 0.4,
      },
      {
        type: 'kiln_draft_wind',
        tick: 11,
        active: true,
        durationTicks: 240,
      },
    ]);
    expect(engine.getTelemetry().playedCount).toBe(playedBeforeCentered + 2);
    expect(ctx.panners.length, 'centered Batch 4 events allocate 0 panners').toBe(pCentered);

    // 6. kiln_draft_wind(active: false): strictly 0 voices, 0 nodes, does NOT start throttle!
    ctx.triggerAllEnded();
    ctx.advanceTime(0.4);
    const nodesBeforeInactive = ctx.totalVoiceNodeCount();
    const playedBeforeInactive = engine.getTelemetry().playedCount;
    const throttledBeforeInactive = engine.getTelemetry().throttledCount;
    engine.consumeSimEvents([
      {
        type: 'kiln_draft_wind',
        tick: 12,
        active: false,
        durationTicks: 0,
      },
    ]);
    expect(ctx.totalVoiceNodeCount()).toBe(nodesBeforeInactive);
    expect(engine.getTelemetry().playedCount).toBe(playedBeforeInactive);
    expect(engine.getTelemetry().throttledCount).toBe(throttledBeforeInactive);

    // Immediate active:true on next tick MUST play (not blocked by active:false)
    engine.consumeSimEvents([
      {
        type: 'kiln_draft_wind',
        tick: 13,
        active: true,
        durationTicks: 180,
      },
    ]);
    expect(engine.getTelemetry().playedCount).toBe(playedBeforeInactive + 1);

    // 7. upgrade_offered & run_end remain strictly silent
    ctx.triggerAllEnded();
    ctx.advanceTime(0.4);
    const playedBeforeSilent = engine.getTelemetry().playedCount;
    const nodesBeforeSilent = ctx.totalVoiceNodeCount();
    engine.consumeSimEvents([
      { type: 'upgrade_offered', tick: 14, tide: 5, choices: [] },
      { type: 'run_end', tick: 14, outcome: 'defeat', finalTide: 5, kills: 12, score: 100 },
    ]);
    expect(engine.getTelemetry().playedCount).toBe(playedBeforeSilent);
    expect(ctx.totalVoiceNodeCount()).toBe(nodesBeforeSilent);

    expect(ctx.violations).toEqual([]);
    engine.dispose();
  });

  it('coalesces same-tick multi-fire Batch 4 events to 1 voice each and promotes significant spatial X while preserving finite X over NaN/Infinity', () => {
    const { ctx, engine } = createHarness(0x4a01);

    // 1. volatile_ashfall_blast: 3 events in 1 tick -> 1 voice; promotes hitTurret:true & finite X
    {
      const playedBefore = engine.getTelemetry().playedCount;
      const oscBefore = ctx.oscs.length;
      const pBefore = ctx.panners.length;
      engine.consumeSimEvents([
        {
          type: 'volatile_ashfall_blast',
          tick: 20,
          targetId: 1,
          x: 60,
          y: 300,
          radiusPx: 90,
          damage: 40,
          hitCount: 2,
          hitTurret: false,
        },
        {
          type: 'volatile_ashfall_blast',
          tick: 20,
          targetId: 2,
          x: 480,
          y: 300,
          radiusPx: 80,
          damage: 60,
          hitCount: 1,
          hitTurret: true,
        },
        {
          type: 'volatile_ashfall_blast',
          tick: 20,
          targetId: 3,
          x: Number.NaN,
          y: 300,
          radiusPx: 200,
          damage: 90,
          hitCount: 5,
          hitTurret: true,
        },
      ]);
      expect(engine.getTelemetry().playedCount).toBe(playedBefore + 1);
      // hitTurret=true promoted (4 oscs) AND finite x=480 preserved over x=NaN
      expect(ctx.oscs.length - oscBefore).toBe(4);
      expect(ctx.panners.length).toBe(pBefore + 1);
      expect(ctx.panners[pBefore]!.pan.value).toBeGreaterThan(0.5);

      // Mixed batch: huge non-turret blast must not block larger hitTurret blast from promoting X
      ctx.advanceTime(0.4);
      const pBeforeMixed = ctx.panners.length;
      engine.consumeSimEvents([
        {
          type: 'volatile_ashfall_blast',
          tick: 20,
          targetId: 10,
          x: 480,
          y: 300,
          radiusPx: 220,
          damage: 90,
          hitCount: 5,
          hitTurret: false,
        },
        {
          type: 'volatile_ashfall_blast',
          tick: 20,
          targetId: 11,
          x: 480,
          y: 300,
          radiusPx: 80,
          damage: 40,
          hitCount: 1,
          hitTurret: true,
        },
        {
          type: 'volatile_ashfall_blast',
          tick: 20,
          targetId: 12,
          x: 60,
          y: 300,
          radiusPx: 140,
          damage: 65,
          hitCount: 3,
          hitTurret: true,
        },
      ]);
      expect(ctx.panners.length).toBe(pBeforeMixed + 1);
      expect(ctx.panners[pBeforeMixed]!.pan.value).toBeLessThan(-0.5);

      // [Audit 86e74ddb P1 - Repro 1] Mixed batch [x:480/r:220/false, x:60/r:40/true] MUST pass turret radiusPx=40 (NOT 220)
      {
        const ref = createHarness(0x520b401);
        ref.engine.setSpatialBounds(0, 540);
        ref.engine.setNextVoicePanFromX(60);
        expect(ref.engine.playVolatileAshfallBlast(40, true)).toBe(true);
        const refSub = ref.ctx.oscs[0]!;
        const refStartHz = refSub.frequency.ops[0]!.value;
        const refDur = refSub.stoppedAt! - refSub.startedAt!;

        const h = createHarness(0x520b401);
        h.engine.setSpatialBounds(0, 540);
        h.engine.consumeSimEvents([
          {
            type: 'volatile_ashfall_blast',
            tick: 20,
            targetId: 21,
            x: 480,
            y: 300,
            radiusPx: 220,
            damage: 90,
            hitCount: 5,
            hitTurret: false,
          },
          {
            type: 'volatile_ashfall_blast',
            tick: 20,
            targetId: 22,
            x: 60,
            y: 300,
            radiusPx: 40,
            damage: 25,
            hitCount: 1,
            hitTurret: true,
          },
        ]);
        expect(h.ctx.oscs.length).toBe(4);
        expect(h.ctx.panners.length).toBe(1);
        expect(h.ctx.panners[0]!.pan.value).toBeLessThan(-0.5);
        const actualSub = h.ctx.oscs[0]!;
        expect(actualSub.frequency.ops[0]!.value).toBeCloseTo(refStartHz, 6);
        expect(actualSub.stoppedAt! - actualSub.startedAt!).toBeCloseTo(refDur, 6);
        expect(h.ctx.violations).toEqual([]);
      }

      // [Audit 86e74ddb P1 - Repro 2] Finite non-turret x=60 must NOT block later hitTurret x=480 when an earlier hitTurret had x=NaN
      {
        const h = createHarness(0x520b402);
        h.engine.setSpatialBounds(0, 540);
        h.engine.consumeSimEvents([
          {
            type: 'volatile_ashfall_blast',
            tick: 20,
            targetId: 31,
            x: 60,
            y: 300,
            radiusPx: 100,
            damage: 50,
            hitCount: 2,
            hitTurret: false,
          },
          {
            type: 'volatile_ashfall_blast',
            tick: 20,
            targetId: 32,
            x: Number.NaN,
            y: 300,
            radiusPx: 180,
            damage: 80,
            hitCount: 4,
            hitTurret: true,
          },
          {
            type: 'volatile_ashfall_blast',
            tick: 20,
            targetId: 33,
            x: 480,
            y: 300,
            radiusPx: 90,
            damage: 45,
            hitCount: 1,
            hitTurret: true,
          },
        ]);
        expect(h.ctx.oscs.length).toBe(4);
        expect(h.ctx.panners.length).toBe(1);
        expect(h.ctx.panners[0]!.pan.value).toBeGreaterThan(0.5);
        expect(h.ctx.violations).toEqual([]);
      }
    }

    // 2. thermal_shield_capacitor: 2 events in 1 tick -> 1 voice, cancelledOverheat OR-promoted, centered
    {
      ctx.advanceTime(0.4);
      const playedBefore = engine.getTelemetry().playedCount;
      const oscBefore = ctx.oscs.length;
      const pBefore = ctx.panners.length;
      engine.consumeSimEvents([
        {
          type: 'thermal_shield_capacitor',
          tick: 21,
          barrierConsumed: 20,
          cancelledOverheat: false,
          lockCutSec: 0.5,
          resultingHeat: 0.6,
        },
        {
          type: 'thermal_shield_capacitor',
          tick: 21,
          barrierConsumed: 80,
          cancelledOverheat: true,
          lockCutSec: 2.0,
          resultingHeat: 0.3,
        },
      ]);
      expect(engine.getTelemetry().playedCount).toBe(playedBefore + 1);
      expect(ctx.oscs.length - oscBefore).toBe(4); // cancelledOverheat=true 4-tone variant
      expect(ctx.panners.length).toBe(pBefore); // strictly centered
    }

    // 3. gravity_barricade_blast: 3 events -> 1 voice; larger finite radius wins, NaN does not erase finite X
    {
      ctx.advanceTime(0.4);
      const playedBefore = engine.getTelemetry().playedCount;
      const pBefore = ctx.panners.length;
      engine.consumeSimEvents([
        {
          type: 'gravity_barricade_blast',
          tick: 22,
          deployableId: 1,
          side: -1,
          x: 60,
          y: 420,
          radiusPx: 90,
          damage: 40,
          hitCount: 2,
        },
        {
          type: 'gravity_barricade_blast',
          tick: 22,
          deployableId: 2,
          side: 1,
          x: 480,
          y: 420,
          radiusPx: 150,
          damage: 70,
          hitCount: 4,
        },
        {
          type: 'gravity_barricade_blast',
          tick: 22,
          deployableId: 3,
          side: -1,
          x: Number.NEGATIVE_INFINITY,
          y: 420,
          radiusPx: 210,
          damage: 95,
          hitCount: 6,
        },
      ]);
      expect(engine.getTelemetry().playedCount).toBe(playedBefore + 1);
      expect(ctx.panners.length).toBe(pBefore + 1);
      expect(ctx.panners[pBefore]!.pan.value).toBeGreaterThan(0.5);
    }

    // 4. kiln_draft_wind: multiple active:true + active:false -> 1 voice, centered
    {
      ctx.advanceTime(0.4);
      const playedBefore = engine.getTelemetry().playedCount;
      const pBefore = ctx.panners.length;
      engine.consumeSimEvents([
        { type: 'kiln_draft_wind', tick: 23, active: false, durationTicks: 0 },
        { type: 'kiln_draft_wind', tick: 23, active: true, durationTicks: 90 },
        { type: 'kiln_draft_wind', tick: 23, active: true, durationTicks: 300 },
      ]);
      expect(engine.getTelemetry().playedCount).toBe(playedBefore + 1);
      expect(ctx.panners.length).toBe(pBefore);
    }

    // 5. shatter_breach_cone: 3 events -> 1 voice; max hitCount promotes X, Infinity X ignored
    {
      ctx.advanceTime(0.4);
      const playedBefore = engine.getTelemetry().playedCount;
      const pBefore = ctx.panners.length;
      engine.consumeSimEvents([
        {
          type: 'shatter_breach_cone',
          tick: 24,
          targetId: 1,
          x: 480,
          y: 300,
          dirAngle: -1.5,
          lengthPx: 180,
          halfAngleRad: 0.4,
          damage: 30,
          hitCount: 2,
        },
        {
          type: 'shatter_breach_cone',
          tick: 24,
          targetId: 2,
          x: 60,
          y: 300,
          dirAngle: -1.5,
          lengthPx: 180,
          halfAngleRad: 0.4,
          damage: 70,
          hitCount: 6,
        },
        {
          type: 'shatter_breach_cone',
          tick: 24,
          targetId: 3,
          x: Number.POSITIVE_INFINITY,
          y: 300,
          dirAngle: -1.5,
          lengthPx: 180,
          halfAngleRad: 0.4,
          damage: 90,
          hitCount: 9,
        },
      ]);
      expect(engine.getTelemetry().playedCount).toBe(playedBefore + 1);
      expect(ctx.panners.length).toBe(pBefore + 1);
      expect(ctx.panners[pBefore]!.pan.value).toBeLessThan(-0.5);
    }

    // 6. filament_spawn: 3 events (2 left finite + 1 NaN) -> 1 voice panned left
    {
      ctx.advanceTime(0.4);
      const playedBefore = engine.getTelemetry().playedCount;
      const pBefore = ctx.panners.length;
      engine.consumeSimEvents([
        {
          type: 'filament_spawn',
          tick: 25,
          filamentId: 1,
          x1: 40,
          y1: 300,
          x2: 80,
          y2: 320,
          durationTicks: 120,
        },
        {
          type: 'filament_spawn',
          tick: 25,
          filamentId: 2,
          x1: 60,
          y1: 310,
          x2: 100,
          y2: 330,
          durationTicks: 120,
        },
        {
          type: 'filament_spawn',
          tick: 25,
          filamentId: 3,
          x1: Number.NaN,
          y1: 310,
          x2: 490,
          y2: 330,
          durationTicks: 120,
        },
      ]);
      expect(engine.getTelemetry().playedCount).toBe(playedBefore + 1);
      expect(ctx.panners.length).toBe(pBefore + 1);
      expect(ctx.panners[pBefore]!.pan.value).toBeLessThan(-0.5);
    }

    // 7. Disabling spatialPanEnabled routes all spatial Batch 4 events mono (0 panners)
    {
      ctx.advanceTime(0.4);
      engine.setSpatialPanEnabled(false);
      const pBefore = ctx.panners.length;
      const events: readonly SoundEngineEvent[] = [
        {
          type: 'volatile_ashfall_blast',
          tick: 26,
          targetId: 1,
          x: 60,
          y: 300,
          radiusPx: 110,
          damage: 50,
          hitCount: 2,
          hitTurret: false,
        },
        {
          type: 'gravity_barricade_blast',
          tick: 26,
          deployableId: 1,
          side: -1,
          x: 60,
          y: 420,
          radiusPx: 120,
          damage: 50,
          hitCount: 2,
        },
        {
          type: 'shatter_breach_cone',
          tick: 26,
          targetId: 1,
          x: 480,
          y: 300,
          dirAngle: -1.5,
          lengthPx: 180,
          halfAngleRad: 0.4,
          damage: 50,
          hitCount: 2,
        },
        {
          type: 'filament_spawn',
          tick: 26,
          filamentId: 1,
          x1: 460,
          y1: 300,
          x2: 500,
          y2: 340,
          durationTicks: 120,
        },
      ];
      engine.consumeSimEvents(events);
      expect(ctx.panners.length).toBe(pBefore);
    }

    expect(ctx.violations).toEqual([]);
    engine.dispose();
  });

  it('enforces static zero-GC scratch usage, placement order, and full hygiene invariants on src/audio/soundEngine.ts', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/audio/soundEngine.ts'), 'utf8');

    // 1. Exported throttle constants appear after BOSS_HEAT_FLARE_DEFLECT_THROTTLE_MS
    const bossDeflectConstIdx = src.indexOf('export const BOSS_HEAT_FLARE_DEFLECT_THROTTLE_MS');
    expect(bossDeflectConstIdx).toBeGreaterThan(-1);
    const constNames = [
      'export const VOLATILE_ASHFALL_BLAST_THROTTLE_MS',
      'export const THERMAL_SHIELD_CAPACITOR_THROTTLE_MS',
      'export const GRAVITY_BARRICADE_BLAST_THROTTLE_MS',
      'export const KILN_DRAFT_WIND_THROTTLE_MS',
      'export const SHATTER_BREACH_CONE_THROTTLE_MS',
      'export const FILAMENT_SPAWN_THROTTLE_MS',
    ] as const;
    for (const name of constNames) {
      expect(src.indexOf(name), `${name} after BOSS_HEAT_FLARE_DEFLECT_THROTTLE_MS`).toBeGreaterThan(
        bossDeflectConstIdx,
      );
    }

    // 2. Method placement order preserved: Quench -> FuelAir -> Bulwark -> PainShackle -> BossHeatFlareDeflect -> 6 Batch 4 -> dispose
    const quenchIdx = src.indexOf('\n  playQuenchCone(');
    const fuelAirIdx = src.indexOf('\n  playFuelAirBlast(');
    const bulwarkIdx = src.indexOf('\n  playBulwarkSlam(');
    const shackleIdx = src.indexOf('\n  playPainShackleLink(');
    const bossDeflectIdx = src.indexOf('\n  playBossHeatFlareDeflect(');
    const disposeIdx = src.indexOf('\n  dispose(');
    expect(quenchIdx).toBeGreaterThan(-1);
    expect(fuelAirIdx).toBeGreaterThan(quenchIdx);
    expect(bulwarkIdx).toBeGreaterThan(fuelAirIdx);
    expect(shackleIdx).toBeGreaterThan(bulwarkIdx);
    expect(bossDeflectIdx).toBeGreaterThan(shackleIdx);
    expect(disposeIdx).toBeGreaterThan(bossDeflectIdx);

    const batch4Methods = [
      '\n  playVolatileAshfallBlast(',
      '\n  playThermalShieldCapacitor(',
      '\n  playGravityBarricadeBlast(',
      '\n  playKilnDraftWind(',
      '\n  playShatterBreachCone(',
      '\n  playFilamentSpawn(',
    ] as const;

    for (const sig of batch4Methods) {
      const idx = src.indexOf(sig);
      expect(idx, `${sig} after playBossHeatFlareDeflect`).toBeGreaterThan(bossDeflectIdx);
      expect(idx, `${sig} before dispose`).toBeLessThan(disposeIdx);

      const body = extractMethodBody(src, sig);
      expect(body, `${sig}: uses setScratchTone`).toContain('this.setScratchTone(');
      expect(body, `${sig}: uses setScratchNoise`).toContain('this.setScratchNoise(');
      expect(body, `${sig}: uses tonesViews`).toContain('this.tonesViews[');
      expect(body, `${sig}: uses noisesViews`).toContain('this.noisesViews[');
      expect(body, `${sig}: no literal layer arrays`).not.toContain('renderVoice([');

      const canSynthIdx = body.indexOf('if (!this.canSynthesize())');
      const slotIdx = body.indexOf('this.prepareVoiceSlot(');
      const pitchIdx = body.indexOf('this.nextPitchFactor(');
      expect(canSynthIdx, `${sig}: checks canSynthesize`).toBeGreaterThan(-1);
      expect(slotIdx, `${sig}: prepareVoiceSlot after canSynthesize`).toBeGreaterThan(canSynthIdx);
      expect(pitchIdx, `${sig}: nextPitchFactor after prepareVoiceSlot`).toBeGreaterThan(slotIdx);
    }

    // Centered methods explicitly clear nextVoicePan = 0 before canSynthesize
    for (const centeredSig of [
      '\n  playThermalShieldCapacitor(',
      '\n  playKilnDraftWind(',
    ] as const) {
      const body = extractMethodBody(src, centeredSig);
      const panZeroIdx = body.indexOf('this.nextVoicePan = 0;');
      const canSynthIdx = body.indexOf('if (!this.canSynthesize())');
      expect(panZeroIdx, `${centeredSig}: clears nextVoicePan`).toBeGreaterThan(-1);
      expect(panZeroIdx, `${centeredSig}: clears pan before canSynthesize`).toBeLessThan(
        canSynthIdx,
      );
    }

    // 3. Critical slice guards: prepareVoiceSlot..scheduleADREnvelope & consumeSimEvents..playFire
    const prepIdx = src.indexOf('\n  private prepareVoiceSlot(');
    const adrIdx = src.indexOf('\n  private scheduleADREnvelope(');
    expect(prepIdx).toBeGreaterThan(-1);
    expect(adrIdx).toBeGreaterThan(prepIdx);
    expect(src.slice(prepIdx, adrIdx)).not.toContain('return {');

    const consumeIdx = src.indexOf('\n  consumeSimEvents(');
    const playFireIdx = src.indexOf('\n  playFire(');
    expect(consumeIdx).toBeGreaterThan(-1);
    expect(playFireIdx).toBeGreaterThan(consumeIdx);
    expect(src.slice(consumeIdx, playFireIdx)).not.toContain('this.playHit({');

    // 4. Whole-file hygiene invariants
    expect(src, 'no standalone any').not.toMatch(/\bany\b/);
    expect(src, 'no for..of').not.toMatch(/\bfor\s*\([^)]*\bof\b/);
    expect(src, 'no template literal backticks').not.toContain('`');
    expect(src, 'no Math.random').not.toMatch(/\bMath\s*\.\s*random\b/);
    expect(src, 'no setTargetAtTime').not.toContain('setTargetAtTime');
    expect(src, 'no @ts-ignore / eslint-disable / console.log').not.toMatch(
      /@ts-ignore|eslint-disable|console\.log/,
    );
    expect(src, 'no wave/zombie terms').not.toMatch(
      /(?:^|[^a-z])waves?(?:[^a-z]|$)|\bzombies?\b|僵尸|丧尸/i,
    );
    expect(src, 'no camelWave terms').not.toMatch(
      /\b[wW]aves?(?!Shaper)[A-Z0-9_]|[a-z](?<!Periodic)Waves?(?!Shaper)(?![a-z])/,
    );
  });

  it('8. [Audit 86e74ddb Nyquist] clamps all 6 Batch 4 cues safely under low sampleRates (8k, 4k, 2k, 1k Hz) with 0 AudioParam violations and 100% disconnect', () => {
    for (const sr of [8000, 4000, 2000, 1000] as const) {
      const { ctx, engine } = createHarness(0x520b4 + sr, MAX_VOICES, sr);
      const nyquistCeiling = sr * 0.45 + 1e-3;
      expect(engine.playVolatileAshfallBlast(220, true)).toBe(true);
      ctx.advanceTime(0.4);
      expect(engine.playThermalShieldCapacitor(true, 120)).toBe(true);
      ctx.advanceTime(0.4);
      expect(engine.playGravityBarricadeBlast(220)).toBe(true);
      ctx.advanceTime(0.4);
      expect(engine.playKilnDraftWind(480)).toBe(true);
      ctx.advanceTime(0.4);
      expect(engine.playShatterBreachCone(12)).toBe(true);
      ctx.advanceTime(0.4);
      expect(engine.playFilamentSpawn()).toBe(true);

      expect(ctx.violations, `sr=${sr}: 0 violations`).toEqual([]);
      for (const osc of ctx.oscs) {
        for (const op of osc.frequency.ops) {
          expect(op.value, `sr=${sr}: osc freq <= 0.45*sr`).toBeLessThanOrEqual(nyquistCeiling);
        }
      }
      for (const flt of ctx.filters) {
        for (const op of flt.frequency.ops) {
          expect(op.value, `sr=${sr}: filter freq <= 0.45*sr`).toBeLessThanOrEqual(nyquistCeiling);
        }
      }
      ctx.triggerAllEnded();
      assertAllNodesDisconnected(ctx.voiceNodes, `sr=${sr}`);
      engine.dispose();
    }
  });
});
