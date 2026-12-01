import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MAX_VOICES, ProceduralSoundEngine } from '../src/audio/soundEngine.ts';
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

type OpKind = 'set' | 'lin' | 'exp' | 'cancel';

interface CapturedParamOp {
  readonly op: OpKind;
  readonly value: number;
  readonly time: number;
}

class CaptureAudioParam implements AudioParamLike {
  value: number;
  readonly ops: CapturedParamOp[] = [];
  private lastScheduledValue: number;

  constructor(initial: number) {
    this.value = initial;
    this.lastScheduledValue = initial;
  }

  setValueAtTime(v: number, t: number): void {
    if (!Number.isFinite(v) || !Number.isFinite(t)) {
      throw new RangeError(`setValueAtTime requires finite args, got (${v}, ${t})`);
    }
    this.value = v;
    this.lastScheduledValue = v;
    this.ops.push({ op: 'set', value: v, time: t });
  }

  linearRampToValueAtTime(v: number, t: number): void {
    if (!Number.isFinite(v) || !Number.isFinite(t)) {
      throw new RangeError(`linearRampToValueAtTime requires finite args, got (${v}, ${t})`);
    }
    this.value = v;
    this.lastScheduledValue = v;
    this.ops.push({ op: 'lin', value: v, time: t });
  }

  exponentialRampToValueAtTime(v: number, t: number): void {
    if (!Number.isFinite(v) || v <= 0) {
      throw new RangeError(`exponentialRampToValueAtTime target must be > 0, got ${v}`);
    }
    if (!Number.isFinite(this.lastScheduledValue) || this.lastScheduledValue <= 0) {
      throw new RangeError(
        `exponentialRampToValueAtTime start must be > 0, got ${this.lastScheduledValue}`,
      );
    }
    if (!Number.isFinite(t) || t < 0) {
      throw new RangeError(`exponentialRampToValueAtTime time must be >= 0, got ${t}`);
    }
    this.value = v;
    this.lastScheduledValue = v;
    this.ops.push({ op: 'exp', value: v, time: t });
  }

  cancelScheduledValues(t: number): void {
    this.ops.push({ op: 'cancel', value: 0, time: t });
  }
}

class CaptureAudioNode implements AudioNodeLike {
  readonly connections: AudioNodeLike[] = [];
  disconnectCount = 0;
  onDisconnectHook: ((node: CaptureAudioNode) => void) | null = null;

  connect(dest: AudioNodeLike): AudioNodeLike {
    this.connections.push(dest);
    return dest;
  }

  disconnect(): void {
    this.disconnectCount += 1;
    if (this.onDisconnectHook !== null) {
      this.onDisconnectHook(this);
    }
  }
}

class CaptureGainNode extends CaptureAudioNode implements GainNodeLike {
  readonly gain = new CaptureAudioParam(1);
}

class CaptureBiquadFilterNode extends CaptureAudioNode implements BiquadFilterNodeLike {
  type: BiquadFilterType = 'lowpass';
  readonly frequency = new CaptureAudioParam(350);
  readonly Q = new CaptureAudioParam(1);
}

class CaptureCompressorNode extends CaptureAudioNode implements DynamicsCompressorNodeLike {
  readonly threshold = new CaptureAudioParam(-24);
  readonly knee = new CaptureAudioParam(30);
  readonly ratio = new CaptureAudioParam(12);
  readonly attack = new CaptureAudioParam(0.003);
  readonly release = new CaptureAudioParam(0.25);
}

class CaptureAudioBuffer implements AudioBufferLike {
  readonly length: number;
  readonly sampleRate: number;
  readonly kind: 'white' | 'pink';
  readonly data: Float32Array;

  constructor(length: number, sampleRate: number, kind: 'white' | 'pink') {
    this.length = length;
    this.sampleRate = sampleRate;
    this.kind = kind;
    this.data = new Float32Array(length);
  }

  getChannelData(_channel: number): Float32Array {
    return this.data;
  }
}

interface TriggerableCaptureSource {
  readonly disconnectCount: number;
  readonly stopCalls: number;
  readonly assignedOnEnded: AudioEndedHandler | null;
  onended: AudioEndedHandler | null;
  onDisconnectHook: ((node: CaptureAudioNode) => void) | null;
  triggerEnded(): void;
}

class CaptureOscillatorNode
  extends CaptureAudioNode
  implements OscillatorNodeLike, TriggerableCaptureSource
{
  type: OscillatorType = 'sine';
  readonly frequency = new CaptureAudioParam(440);
  startedAt: number | null = null;
  stoppedAt: number | null = null;
  stopCalls = 0;
  assignedOnEnded: AudioEndedHandler | null = null;
  private currentOnEnded: AudioEndedHandler | null = null;
  private endedFired = false;
  private readonly onHandlerAssigned: (handler: AudioEndedHandler) => void;
  private readonly onStartAttempt: (node: CaptureOscillatorNode) => void;
  private readonly onStopAttempt: (
    node: CaptureOscillatorNode,
    when: number | undefined,
  ) => void;

  constructor(
    onHandlerAssigned: (handler: AudioEndedHandler) => void,
    onStartAttempt: (node: CaptureOscillatorNode) => void,
    onStopAttempt: (node: CaptureOscillatorNode, when: number | undefined) => void,
  ) {
    super();
    this.onHandlerAssigned = onHandlerAssigned;
    this.onStartAttempt = onStartAttempt;
    this.onStopAttempt = onStopAttempt;
  }

  get onended(): AudioEndedHandler | null {
    return this.currentOnEnded;
  }

  set onended(handler: AudioEndedHandler | null) {
    this.currentOnEnded = handler;
    if (handler !== null) {
      this.assignedOnEnded = handler;
      this.onHandlerAssigned(handler);
    }
  }

  start(when = 0): void {
    this.onStartAttempt(this);
    this.startedAt = when;
  }

  stop(when?: number): void {
    this.stopCalls += 1;
    this.onStopAttempt(this, when);
    this.stoppedAt = when ?? 0;
  }

  triggerEnded(): void {
    if (this.endedFired) {
      return;
    }
    this.endedFired = true;
    const handler = this.currentOnEnded;
    if (handler !== null) {
      const invoke = handler as unknown as () => unknown;
      invoke();
    }
  }
}

class CaptureBufferSourceNode
  extends CaptureAudioNode
  implements AudioBufferSourceNodeLike, TriggerableCaptureSource
{
  buffer: AudioBufferLike | null = null;
  loop = false;
  startedAt: number | null = null;
  startedOffset: number | undefined = undefined;
  stoppedAt: number | null = null;
  stopCalls = 0;
  assignedOnEnded: AudioEndedHandler | null = null;
  private currentOnEnded: AudioEndedHandler | null = null;
  private endedFired = false;
  private readonly onHandlerAssigned: (handler: AudioEndedHandler) => void;
  private readonly onStartAttempt: (node: CaptureBufferSourceNode) => void;
  private readonly onStopAttempt: (
    node: CaptureBufferSourceNode,
    when: number | undefined,
  ) => void;

  constructor(
    onHandlerAssigned: (handler: AudioEndedHandler) => void,
    onStartAttempt: (node: CaptureBufferSourceNode) => void,
    onStopAttempt: (node: CaptureBufferSourceNode, when: number | undefined) => void,
  ) {
    super();
    this.onHandlerAssigned = onHandlerAssigned;
    this.onStartAttempt = onStartAttempt;
    this.onStopAttempt = onStopAttempt;
  }

  get onended(): AudioEndedHandler | null {
    return this.currentOnEnded;
  }

  set onended(handler: AudioEndedHandler | null) {
    this.currentOnEnded = handler;
    if (handler !== null) {
      this.assignedOnEnded = handler;
      this.onHandlerAssigned(handler);
    }
  }

  start(when = 0, offset?: number): void {
    this.onStartAttempt(this);
    this.startedAt = when;
    this.startedOffset = offset;
  }

  stop(when?: number): void {
    this.stopCalls += 1;
    this.onStopAttempt(this, when);
    this.stoppedAt = when ?? 0;
  }

  triggerEnded(): void {
    if (this.endedFired) {
      return;
    }
    this.endedFired = true;
    const handler = this.currentOnEnded;
    if (handler !== null) {
      const invoke = handler as unknown as () => unknown;
      invoke();
    }
  }
}

class CaptureAudioContext implements AudioContextLike {
  state: AudioContextStateLike = 'running';
  currentTime = 1.0;
  readonly sampleRate: number;
  readonly destination = new CaptureAudioNode();
  readonly oscs: CaptureOscillatorNode[] = [];
  readonly bufs: CaptureBufferSourceNode[] = [];
  readonly createdBuffers: CaptureAudioBuffer[] = [];
  readonly allSources: TriggerableCaptureSource[] = [];
  readonly allVoiceNodes: CaptureAudioNode[] = [];
  readonly assignedOnEndedHandlers: AudioEndedHandler[] = [];

  startThrowPredicate: ((startCallIndex: number) => boolean) | null = null;
  stopThrowPredicate: ((stopCallIndex: number) => boolean) | null = null;
  onStopAttemptCallback:
    | ((node: TriggerableCaptureSource, when: number | undefined) => void)
    | null = null;
  onCreateOscillatorCallback: ((node: CaptureOscillatorNode) => void) | null = null;
  createBufferThrows = false;
  private startCallCounter = 0;
  private stopCallCounter = 0;

  constructor(sampleRate = 44100) {
    this.sampleRate = sampleRate;
  }

  markGraphInitialized(): void {
    this.allVoiceNodes.length = 0;
  }

  resetStartStopCounters(): void {
    this.startCallCounter = 0;
    this.stopCallCounter = 0;
  }

  triggerAllEnded(): void {
    for (let i = 0; i < this.allSources.length; i += 1) {
      this.allSources[i]?.triggerEnded();
    }
  }

  triggerEndedFrom(startIndex: number): void {
    for (let i = startIndex; i < this.allSources.length; i += 1) {
      this.allSources[i]?.triggerEnded();
    }
  }

  resume(): Promise<void> {
    this.state = 'running';
    return Promise.resolve();
  }

  close(): Promise<void> {
    this.state = 'closed';
    return Promise.resolve();
  }

  private readonly recordHandler = (handler: AudioEndedHandler): void => {
    this.assignedOnEndedHandlers.push(handler);
  };

  private readonly checkStartThrow = (): void => {
    const idx = this.startCallCounter;
    this.startCallCounter += 1;
    if (this.startThrowPredicate !== null && this.startThrowPredicate(idx)) {
      throw new Error(`simulated WebAudio start() fault at source #${idx}`);
    }
  };

  private readonly checkStopThrow = (
    node: TriggerableCaptureSource,
    when: number | undefined,
  ): void => {
    const idx = this.stopCallCounter;
    this.stopCallCounter += 1;
    if (this.stopThrowPredicate !== null && this.stopThrowPredicate(idx)) {
      throw new Error(`simulated WebAudio stop() fault at call #${idx}`);
    }
    if (this.onStopAttemptCallback !== null) {
      this.onStopAttemptCallback(node, when);
    }
  };

  createOscillator(): CaptureOscillatorNode {
    const n = new CaptureOscillatorNode(
      this.recordHandler,
      this.checkStartThrow,
      this.checkStopThrow,
    );
    this.oscs.push(n);
    this.allSources.push(n);
    this.allVoiceNodes.push(n);
    if (this.onCreateOscillatorCallback !== null) {
      this.onCreateOscillatorCallback(n);
    }
    return n;
  }

  createGain(): CaptureGainNode {
    const n = new CaptureGainNode();
    this.allVoiceNodes.push(n);
    return n;
  }

  createBiquadFilter(): CaptureBiquadFilterNode {
    const n = new CaptureBiquadFilterNode();
    this.allVoiceNodes.push(n);
    return n;
  }

  createBuffer(_ch: number, len: number, sr: number): CaptureAudioBuffer {
    if (this.createBufferThrows) {
      throw new Error('simulated WebAudio createBuffer failure during initializeGraph');
    }
    const kind: 'white' | 'pink' = this.createdBuffers.length === 0 ? 'white' : 'pink';
    const b = new CaptureAudioBuffer(len, sr, kind);
    this.createdBuffers.push(b);
    return b;
  }

  createBufferSource(): CaptureBufferSourceNode {
    const n = new CaptureBufferSourceNode(
      this.recordHandler,
      this.checkStartThrow,
      this.checkStopThrow,
    );
    this.bufs.push(n);
    this.allSources.push(n);
    this.allVoiceNodes.push(n);
    return n;
  }

  createDynamicsCompressor(): CaptureCompressorNode {
    return new CaptureCompressorNode();
  }
}

interface InspectedSourceEntry {
  readonly source: unknown;
  readonly bufferSource?: unknown;
  readonly ended?: boolean;
}

interface InspectedVoiceRecord {
  readonly poolIndex: number;
  readonly inUse: boolean;
  readonly released: boolean;
  readonly generation: number;
  readonly scheduledCount: number;
  readonly remainingSources: number;
  readonly nodes: readonly unknown[];
  readonly startedSources: readonly unknown[];
  readonly scheduledSources: readonly InspectedSourceEntry[];
}

function inspectVoiceRecordPool(engine: ProceduralSoundEngine): readonly InspectedVoiceRecord[] {
  const raw: unknown = Reflect.get(engine, 'voiceRecordPool');
  if (!Array.isArray(raw)) {
    throw new Error('Expected ProceduralSoundEngine to own a preallocated voiceRecordPool array');
  }
  const records: InspectedVoiceRecord[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const item: unknown = raw[i];
    if (typeof item !== 'object' || item === null) {
      throw new Error(`voiceRecordPool[${i}] is not an object`);
    }
    const poolIndex = Reflect.get(item, 'poolIndex');
    const inUse = Reflect.get(item, 'inUse');
    const released = Reflect.get(item, 'released');
    const generation = Reflect.get(item, 'generation');
    const scheduledCount = Reflect.get(item, 'scheduledCount');
    const remainingSources = Reflect.get(item, 'remainingSources');
    const nodes = Reflect.get(item, 'nodes');
    const startedSources = Reflect.get(item, 'startedSources');
    const scheduledSources = Reflect.get(item, 'scheduledSources');
    if (
      typeof poolIndex !== 'number' ||
      typeof inUse !== 'boolean' ||
      typeof released !== 'boolean' ||
      typeof generation !== 'number' ||
      typeof scheduledCount !== 'number' ||
      typeof remainingSources !== 'number' ||
      !Array.isArray(nodes) ||
      !Array.isArray(startedSources) ||
      !Array.isArray(scheduledSources)
    ) {
      throw new Error(`voiceRecordPool[${i}] is missing expected pooled voice record fields`);
    }
    records.push({
      poolIndex,
      inUse,
      released,
      generation,
      scheduledCount,
      remainingSources,
      nodes,
      startedSources,
      scheduledSources: scheduledSources as readonly InspectedSourceEntry[],
    });
  }
  return records;
}

function assertPoolCompletelyClean(engine: ProceduralSoundEngine): void {
  const pool = inspectVoiceRecordPool(engine);
  expect(pool.length).toBeGreaterThanOrEqual(2);
  for (let i = 0; i < pool.length; i += 1) {
    const rec = pool[i]!;
    expect(rec.inUse, `pool[${i}].inUse must be false`).toBe(false);
    expect(rec.released, `pool[${i}].released must be true`).toBe(true);
    expect(rec.scheduledCount, `pool[${i}].scheduledCount must be 0`).toBe(0);
    expect(rec.remainingSources, `pool[${i}].remainingSources must be 0`).toBe(0);
    expect(rec.nodes.length, `pool[${i}].nodes must be empty`).toBe(0);
    expect(rec.startedSources.length, `pool[${i}].startedSources must be empty`).toBe(0);
    for (let j = 0; j < rec.scheduledSources.length; j += 1) {
      const entry = rec.scheduledSources[j]!;
      expect(entry.source, `pool[${i}].scheduledSources[${j}].source must be null`).toBeNull();
      if ('bufferSource' in entry) {
        expect(
          entry.bufferSource,
          `pool[${i}].scheduledSources[${j}].bufferSource must be null`,
        ).toBeNull();
      }
    }
  }
}

function extractMethodBody(source: string, methodSignaturePrefix: string): string {
  const needle = `\n  ${methodSignaturePrefix}`;
  const start = source.indexOf(needle);
  if (start === -1) {
    throw new Error(`Method signature not found: ${methodSignaturePrefix}`);
  }
  const openBrace = source.indexOf('{', start);
  if (openBrace === -1) {
    throw new Error(`Opening brace not found for: ${methodSignaturePrefix}`);
  }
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
  throw new Error(`Unclosed method body for: ${methodSignaturePrefix}`);
}

async function sha256Json(value: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  const view = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < view.length; i += 1) {
    hex += view[i]!.toString(16).padStart(2, '0');
  }
  return hex;
}

const TURRET_DELIVERIES: readonly TurretDelivery[] = [
  'rapid_stream',
  'pierce_slug',
  'breach_scatter',
  'escalating_lance',
  'delayed_mortar',
  'returning_blade',
];

function invokeStressVoice(engine: ProceduralSoundEngine, step: number): boolean {
  switch (step % 10) {
    case 0:
      return engine.playHit({
        isCrit: false,
        armorMitigated: false,
        hardness: 0.35,
        piercedCount: step % 4,
      });
    case 1:
      return engine.playHit({
        isCrit: true,
        armorMitigated: false,
        hardness: 0.6,
        piercedCount: 0,
      });
    case 2:
      return engine.playHit({
        isCrit: false,
        armorMitigated: true,
        hardness: 0.9,
        piercedCount: 0,
      });
    case 3:
      return engine.playKill(false, step % 20 === 3 ? 'ash-warder' : 'cinder-mite');
    case 4:
      return engine.playMultiKillSweep(2 + (step % 5), step % 2 === 0, step % 3 === 0);
    case 5:
      return engine.playTurretFire(
        TURRET_DELIVERIES[step % TURRET_DELIVERIES.length]!,
        step % 2 === 0,
        (step % 10) * 0.1,
      );
    case 6:
      return engine.playFlareSkitterDetonate(step % 2 === 0);
    case 7:
      return engine.playCinderBroodSplit();
    case 8:
      return engine.playBossDeathExplosion();
    default:
      return engine.playTurretFire(
        TURRET_DELIVERIES[(step + 3) % TURRET_DELIVERIES.length]!,
        true,
        0.92,
      );
  }
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('R41-B / [R45-J8] Zero-GC Audio Voice Record & Callback Pool', () => {
  it('enforces source-level zero-allocation patterns in renderVoice, commitVoice, playBossWarningHorn, and playBossSpawn with preallocated pool lifecycle', () => {
    const sourcePath = resolve(process.cwd(), 'src/audio/soundEngine.ts');
    const source = readFileSync(sourcePath, 'utf8');

    const renderBody = extractMethodBody(source, 'private renderVoice(');
    const commitBody = extractMethodBody(source, 'private commitVoice(');
    const hornBody = extractMethodBody(source, 'playBossWarningHorn(');
    const spawnBody = extractMethodBody(source, 'playBossSpawn(');
    const disposeBody = extractMethodBody(source, 'dispose(');
    const teardownBody = extractMethodBody(source, 'private teardownGraphReferences(');

    // 1. renderVoice & commitVoice must NOT allocate per-call arrays, source entries, handles, or closures
    for (const [name, body] of [
      ['renderVoice', renderBody],
      ['commitVoice', commitBody],
    ] as const) {
      expect(body, `${name} must not allocate local empty arrays`).not.toMatch(/=\s*\[\s*\]/);
      expect(body, `${name} must not push object literals`).not.toMatch(/\.push\s*\(\s*\{/);
      expect(body, `${name} must not allocate per-call arrow closures`).not.toMatch(/=>/);
      expect(body, `${name} must not allocate per-call function expressions`).not.toMatch(
        /\bfunction\b/,
      );
      expect(body, `${name} must not create ActiveVoiceHandle object literals`).not.toMatch(
        /\brelease\s*:\s*\(/,
      );
      expect(body, `${name} must not use for-of array iterators`).not.toMatch(
        /for\s*\(\s*const\s+\w+\s+of\b/,
      );
    }

    // 2. Direct commitVoice callers (playBossWarningHorn & playBossSpawn) also acquire pooled records
    // and MUST NOT allocate inline arrays, inline filter/chord object literals, closures, or for-of iterators
    for (const [name, body] of [
      ['playBossWarningHorn', hornBody],
      ['playBossSpawn', spawnBody],
    ] as const) {
      expect(body, `${name} must not allocate inline array literals`).not.toMatch(
        /(?:=|,|\()\s*\[/,
      );
      expect(body, `${name} must not allocate inline object literals`).not.toMatch(
        /(?:=|\[|,|\()\s*\{/,
      );
      expect(body, `${name} must not inline filter/chord spec properties`).not.toMatch(
        /\{\s*(?:type|shape|startHz|hz)\s*:/,
      );
      expect(body, `${name} must not use for-of array iterators`).not.toMatch(
        /\bfor\s*\([^)]*\bof\b/,
      );
      expect(body, `${name} must not allocate per-call arrow closures`).not.toMatch(/=>/);
      expect(body, `${name} must not allocate per-call function expressions`).not.toMatch(
        /\bfunction\b/,
      );
    }
    expect(source).toContain('const BOSS_WARNING_HORN_FILTER');
    expect(source).toContain('const BOSS_WARNING_CHORD_SPECS');
    expect(source).toContain('const BOSS_WARNING_AIR_FILTER');
    expect(source).toContain('const BOSS_SPAWN_HORN_FILTER');
    expect(source).toContain('const BOSS_SPAWN_HORN_FREQS');
    expect(source).toContain('const BOSS_SPAWN_NOISE_FILTER');

    // 3. Constructor preallocates fixed voice record pool + free queue, cleaned in dispose & teardown
    expect(source).toContain('private readonly voiceRecordPool:');
    expect(source).toContain('private readonly freeVoiceQueue:');
    expect(source).toContain('generation:');
    expect(source).toContain('remainingSources:');
    expect(source).toContain('inUse:');
    expect(disposeBody).toContain('teardownGraphReferences');
    expect(teardownBody).toContain('resetVoiceRecordPool');

    // 4. Hygiene redlines across src/audio/soundEngine.ts
    expect(source).not.toMatch(/\bany\b/);
    expect(source).not.toMatch(/@ts-ignore|eslint-disable|console\.log|Math\.random/);
    expect(source).not.toMatch(/Set\s*<\s*ActiveVoiceHandle\s*>/);
    expect(source).not.toMatch(/for\s*\([^)]*\bof\s+this\.activeVoiceHandles\b/);
    expect(source).not.toMatch(/\bwave\b|\bWave\b|\bzombie\b|僵尸|丧尸/);
  });

  it('reuses identical preallocated onended function references across pool cycles after warmup with zero per-voice closure allocations', () => {
    const ctx = new CaptureAudioContext(44100);
    const maxVoices = 4;
    const engine = new ProceduralSoundEngine({
      contextFactory: () => ctx,
      maxVoices,
      seed: 0x45001,
    });
    engine.unlock();
    ctx.markGraphInitialized();

    const seenDuringWarmup = new Set<AudioEndedHandler>();
    const warmupVoices = (Math.max(maxVoices, MAX_VOICES) + 2) * 4 + 4;
    for (let i = 0; i < warmupVoices; i += 1) {
      ctx.currentTime = 1.0 + i * 0.25;
      const srcStart = ctx.allSources.length;
      const played = engine.playHit({
        isCrit: false,
        armorMitigated: false,
        hardness: 0.4,
        piercedCount: 2,
      });
      expect(played).toBe(true);
      ctx.triggerEndedFrom(srcStart);
    }

    expect(ctx.assignedOnEndedHandlers.length).toBeGreaterThan(0);
    for (let i = 0; i < ctx.assignedOnEndedHandlers.length; i += 1) {
      seenDuringWarmup.add(ctx.assignedOnEndedHandlers[i]!);
    }

    const steadyHandlerStart = ctx.assignedOnEndedHandlers.length;
    const setIterSpy = vi.spyOn(Set.prototype, Symbol.iterator);
    const mapSpy = vi.spyOn(Array.prototype, 'map');
    const filterSpy = vi.spyOn(Array.prototype, 'filter');
    const sliceSpy = vi.spyOn(Array.prototype, 'slice');

    const steadyVoices = 120;
    for (let i = 0; i < steadyVoices; i += 1) {
      ctx.currentTime = 100.0 + i * 0.25;
      const srcStart = ctx.allSources.length;
      const played = engine.playHit({
        isCrit: false,
        armorMitigated: false,
        hardness: 0.4,
        piercedCount: 2,
      });
      expect(played).toBe(true);
      ctx.triggerEndedFrom(srcStart);
    }

    expect(setIterSpy).not.toHaveBeenCalled();
    expect(mapSpy).not.toHaveBeenCalled();
    expect(filterSpy).not.toHaveBeenCalled();
    expect(sliceSpy).not.toHaveBeenCalled();

    // Every single onended handler attached during the 120 steady-state voices (360 source attachments)
    // MUST be strictly === to a preallocated handler already seen during warmup!
    const steadyAttachments = ctx.assignedOnEndedHandlers.length - steadyHandlerStart;
    expect(steadyAttachments).toBe(steadyVoices * 3);
    let unseenCount = 0;
    for (let i = steadyHandlerStart; i < ctx.assignedOnEndedHandlers.length; i += 1) {
      if (!seenDuringWarmup.has(ctx.assignedOnEndedHandlers[i]!)) {
        unseenCount += 1;
      }
    }
    expect(unseenCount).toBe(0);
    expect(engine.getTelemetry().activeVoices).toBe(0);
    assertPoolCompletelyClean(engine);
    engine.dispose();
  });

  it('survives stress-200 rapid voice churn across combat + boss SFX with bounded activeVoices, pool slot reuse, and 0 leaked slots or nodes', () => {
    const ctx = new CaptureAudioContext(44100);
    const engine = new ProceduralSoundEngine({
      contextFactory: () => ctx,
      maxVoices: MAX_VOICES,
      seed: 0x45002,
    });
    engine.unlock();
    ctx.markGraphInitialized();

    const pool = inspectVoiceRecordPool(engine);
    expect(pool.length).toBeGreaterThanOrEqual(MAX_VOICES + 2);

    let totalPlayed = 0;
    let endedCursor = 0;
    for (let step = 0; step < 240; step += 1) {
      ctx.currentTime = 1.0 + step * 0.095;
      if (invokeStressVoice(engine, step)) {
        totalPlayed += 1;
      }
      expect(engine.getTelemetry().activeVoices).toBeLessThanOrEqual(MAX_VOICES);

      // Interleave periodic natural onended completions so pool slots continuously recycle
      if (step % 7 === 6) {
        const endUntil = Math.min(ctx.allSources.length, endedCursor + 20);
        for (let i = endedCursor; i < endUntil; i += 1) {
          ctx.allSources[i]?.triggerEnded();
        }
        endedCursor = endUntil;
      }
    }

    // Also exercise direct commitVoice callers and 13-source grand climax voice
    ctx.currentTime += 1.5;
    expect(engine.playBossWarningHorn()).toBe(true);
    totalPlayed += 1;
    ctx.currentTime += 1.5;
    expect(engine.playBossSpawn()).toBe(true);
    totalPlayed += 1;
    ctx.currentTime += 2.0;
    expect(engine.playKill(true, 'tidebringer-ashencrown')).toBe(true);
    totalPlayed += 1;

    expect(totalPlayed).toBeGreaterThanOrEqual(210);
    expect(engine.getTelemetry().playedCount).toBe(totalPlayed);

    // Every pool slot should have been recycled multiple times across 210+ voices
    const afterPool = inspectVoiceRecordPool(engine);
    for (let i = 0; i < afterPool.length; i += 1) {
      expect(afterPool[i]!.generation, `pool[${i}] should have been reused`).toBeGreaterThanOrEqual(
        2,
      );
    }

    // Complete all remaining Web Audio sources and verify 0 leaks everywhere
    ctx.triggerAllEnded();
    expect(engine.getTelemetry().activeVoices).toBe(0);
    assertPoolCompletelyClean(engine);

    for (let i = 0; i < ctx.allVoiceNodes.length; i += 1) {
      expect(ctx.allVoiceNodes[i]!.disconnectCount).toBeGreaterThanOrEqual(1);
    }
    engine.dispose();
  });

  it('guarantees immunity to stale onended callbacks after preemption and immediate pool-slot reuse (both bare no-arg and EventTarget forms) plus double-fire protection', () => {
    // Part A: Force exact pool slot reuse with maxVoices = 1 (pool capacity = 3)
    const ctx = new CaptureAudioContext(44100);
    const engine = new ProceduralSoundEngine({
      contextFactory: () => ctx,
      maxVoices: 1,
      seed: 0x45003,
    });
    engine.unlock();
    ctx.markGraphInitialized();

    const pool = inspectVoiceRecordPool(engine);
    expect(pool.length).toBeGreaterThanOrEqual(3);

    // 1. Voice A (priority 1) acquires slot 0
    ctx.currentTime = 1.0;
    expect(
      engine.playHit({ isCrit: false, armorMitigated: false, hardness: 0.4, piercedCount: 0 }),
    ).toBe(true);
    const voiceASrcs = ctx.allSources.slice(0);
    expect(voiceASrcs.length).toBe(2);
    const savedVoiceAHandlers = voiceASrcs.map((s) => s.assignedOnEnded!);
    expect(savedVoiceAHandlers.every((h) => typeof h === 'function')).toBe(true);

    const activeSlotA = inspectVoiceRecordPool(engine).find((r) => r.inUse);
    expect(activeSlotA).toBeDefined();
    const slotIndexA = activeSlotA!.poolIndex;
    const generationA = activeSlotA!.generation;

    // 2. Preempt Voice A and cycle voices until a NEW live voice reuses the EXACT same slotIndexA!
    ctx.currentTime = 1.01;
    expect(engine.playKill(false)).toBe(true); // priority 2 preempts Voice A
    for (const srcA of voiceASrcs) {
      expect(srcA.onended).toBeNull();
      expect(srcA.disconnectCount).toBeGreaterThanOrEqual(1);
    }

    // Advance cleanly through free slots until slotIndexA is re-acquired by a fresh active voice
    let reusedSlotActive = false;
    let liveVoiceSrcStart = 0;
    for (let cycle = 0; cycle < pool.length + 2; cycle += 1) {
      ctx.triggerAllEnded();
      expect(engine.getTelemetry().activeVoices).toBe(0);
      ctx.currentTime = 2.0 + cycle * 0.5;
      liveVoiceSrcStart = ctx.allSources.length;
      expect(engine.playCinderBroodSplit()).toBe(true);
      const currentActive = inspectVoiceRecordPool(engine).find((r) => r.inUse);
      if (currentActive !== undefined && currentActive.poolIndex === slotIndexA) {
        expect(currentActive.generation).toBeGreaterThan(generationA);
        reusedSlotActive = true;
        break;
      }
    }
    expect(reusedSlotActive).toBe(true);
    expect(engine.getTelemetry().activeVoices).toBe(1);

    const liveVoiceSrcs = ctx.allSources.slice(liveVoiceSrcStart);
    expect(liveVoiceSrcs.length).toBe(6); // playCinderBroodSplit = 4 tones + 2 noises

    // 3. Fire Voice A's SAVED stale onended callbacks (no-arg AND EventTarget form) while slotIndexA owns liveVoice!
    for (let i = 0; i < savedVoiceAHandlers.length; i += 1) {
      const stale = savedVoiceAHandlers[i] as unknown as (ev?: unknown) => unknown;
      stale();
      stale.call(voiceASrcs[i], { target: voiceASrcs[i] });
    }

    // Live voice MUST remain 100% active and untouched!
    expect(engine.getTelemetry().activeVoices).toBe(1);
    for (const liveSrc of liveVoiceSrcs) {
      expect(liveSrc.disconnectCount).toBe(0);
      expect(liveSrc.onended).not.toBeNull();
    }

    // 4. Double-fire liveVoiceSrcs[0]'s onended 5 times — must count ONLY ONCE and NOT release the 6-source voice!
    const firstLiveHandler = liveVoiceSrcs[0]!.assignedOnEnded as unknown as () => unknown;
    for (let repeat = 0; repeat < 5; repeat += 1) {
      firstLiveHandler();
    }
    expect(engine.getTelemetry().activeVoices).toBe(1);
    expect(liveVoiceSrcs[0]!.disconnectCount).toBe(1);
    expect(liveVoiceSrcs[1]!.disconnectCount).toBe(0);

    // 5. Complete remaining 5 sources of liveVoice -> releases cleanly!
    for (let i = 1; i < liveVoiceSrcs.length; i += 1) {
      liveVoiceSrcs[i]!.triggerEnded();
    }
    expect(engine.getTelemetry().activeVoices).toBe(0);
    assertPoolCompletelyClean(engine);

    // Part B: Even after 20+ full cycles (wrapping the epoch ring multiple times!),
    // a real Web Audio EventTarget stale callback ({ target: oldSrc }) MUST still be ignored!
    const wrapCycleCount = pool.length * 8;
    let wrappedLiveStart = 0;
    let wrappedSlotMatched = false;
    for (let i = 0; i < wrapCycleCount + pool.length; i += 1) {
      ctx.currentTime = 20.0 + i * 0.5;
      wrappedLiveStart = ctx.allSources.length;
      expect(
        engine.playHit({ isCrit: false, armorMitigated: false, hardness: 0.3, piercedCount: 0 }),
      ).toBe(true);
      const cur = inspectVoiceRecordPool(engine).find((r) => r.inUse);
      if (i >= wrapCycleCount && cur !== undefined && cur.poolIndex === slotIndexA) {
        wrappedSlotMatched = true;
        break;
      }
      ctx.triggerEndedFrom(wrappedLiveStart);
    }
    expect(wrappedSlotMatched).toBe(true);
    expect(engine.getTelemetry().activeVoices).toBe(1);
    const wrappedLiveSrcs = ctx.allSources.slice(wrappedLiveStart);

    for (let i = 0; i < savedVoiceAHandlers.length; i += 1) {
      const stale = savedVoiceAHandlers[i] as unknown as (ev?: unknown) => unknown;
      stale.call(voiceASrcs[i], { target: voiceASrcs[i] });
    }
    expect(engine.getTelemetry().activeVoices).toBe(1);
    for (const s of wrappedLiveSrcs) {
      expect(s.disconnectCount).toBe(0);
    }

    ctx.triggerEndedFrom(wrappedLiveStart);
    expect(engine.getTelemetry().activeVoices).toBe(0);
    assertPoolCompletelyClean(engine);
    engine.dispose();
  });

  it('recycles pooled voice records cleanly on mid-voice source.start(), source.stop(), and createBiquadFilter() throws with zero slot or node leaks', () => {
    const ctx = new CaptureAudioContext(44100);
    const engine = new ProceduralSoundEngine({
      contextFactory: () => ctx,
      maxVoices: 2,
      seed: 0x45004,
    });
    engine.unlock();
    ctx.markGraphInitialized();

    const pool = inspectVoiceRecordPool(engine);
    expect(pool.length).toBeGreaterThanOrEqual(4);

    // 1. Force source.start() to throw on the 2nd source of a 3-source voice 20 consecutive times
    // (5x pool capacity! If even 1 slot leaked, the pool would exhaust after 4 failures.)
    for (let attempt = 0; attempt < 20; attempt += 1) {
      ctx.currentTime = 1.0 + attempt * 0.5;
      ctx.resetStartStopCounters();
      ctx.startThrowPredicate = (idx) => idx === 1;
      const nodeStart = ctx.allVoiceNodes.length;
      const srcStart = ctx.allSources.length;

      const played = engine.playHit({
        isCrit: false,
        armorMitigated: false,
        hardness: 0.5,
        piercedCount: 2,
      });
      expect(played).toBe(false);
      expect(engine.getTelemetry().activeVoices).toBe(0);
      expect(engine.getTelemetry().playedCount).toBe(0);
      expect(engine.getTelemetry().throttledCount).toBe(0);

      // Source #0 started and was rolled back with stop() + disconnect(); all voice nodes disconnected
      const attemptSrcs = ctx.allSources.slice(srcStart);
      expect(attemptSrcs.length).toBe(3);
      expect(attemptSrcs[0]!.stopCalls).toBeGreaterThanOrEqual(2);
      expect(attemptSrcs[0]!.disconnectCount).toBeGreaterThanOrEqual(1);
      expect(attemptSrcs[1]!.disconnectCount).toBeGreaterThanOrEqual(1);
      expect(attemptSrcs[2]!.disconnectCount).toBeGreaterThanOrEqual(1);
      for (let n = nodeStart; n < ctx.allVoiceNodes.length; n += 1) {
        expect(ctx.allVoiceNodes[n]!.disconnectCount).toBeGreaterThanOrEqual(1);
      }
      assertPoolCompletelyClean(engine);
    }
    ctx.startThrowPredicate = null;

    // 2. Force source.stop() to throw on the 1st scheduled stop 10 consecutive times
    for (let attempt = 0; attempt < 10; attempt += 1) {
      ctx.currentTime = 20.0 + attempt * 0.5;
      ctx.resetStartStopCounters();
      ctx.stopThrowPredicate = (idx) => idx === 0;
      const nodeStart = ctx.allVoiceNodes.length;
      expect(engine.playFlareSkitterDetonate(true)).toBe(false);
      expect(engine.getTelemetry().activeVoices).toBe(0);
      for (let n = nodeStart; n < ctx.allVoiceNodes.length; n += 1) {
        expect(ctx.allVoiceNodes[n]!.disconnectCount).toBeGreaterThanOrEqual(1);
      }
      assertPoolCompletelyClean(engine);
    }
    ctx.stopThrowPredicate = null;

    // 3. Force createBiquadFilter() to throw mid-renderVoice 10 consecutive times
    const origCreateFilter = ctx.createBiquadFilter.bind(ctx);
    let filterCalls = 0;
    const filterSpy = vi.spyOn(ctx, 'createBiquadFilter').mockImplementation(() => {
      filterCalls += 1;
      if (filterCalls % 2 === 0) {
        throw new Error('simulated WebAudio createBiquadFilter failure');
      }
      return origCreateFilter();
    });
    for (let attempt = 0; attempt < 10; attempt += 1) {
      ctx.currentTime = 40.0 + attempt * 0.5;
      filterCalls = 0;
      const nodeStart = ctx.allVoiceNodes.length;
      expect(engine.playCinderBroodSplit()).toBe(false);
      expect(engine.getTelemetry().activeVoices).toBe(0);
      for (let n = nodeStart; n < ctx.allVoiceNodes.length; n += 1) {
        expect(ctx.allVoiceNodes[n]!.disconnectCount).toBeGreaterThanOrEqual(1);
      }
      assertPoolCompletelyClean(engine);
    }
    filterSpy.mockRestore();

    // 4. Full recovery after 40 consecutive mid-voice faults: fill maxVoices = 2 concurrently!
    ctx.currentTime = 60.0;
    const recoveryStart = ctx.allSources.length;
    expect(engine.playTurretFire('rapid_stream', false, 0.2)).toBe(true);
    expect(engine.playCinderBroodSplit()).toBe(true);
    expect(engine.getTelemetry().activeVoices).toBe(2);
    expect(engine.getTelemetry().playedCount).toBe(2);

    ctx.triggerEndedFrom(recoveryStart);
    expect(engine.getTelemetry().activeVoices).toBe(0);
    assertPoolCompletelyClean(engine);
    engine.dispose();
  });

  it('disconnects all active nodes and resets all pool slots cleanly on dispose(), ignoring late post-dispose onended callbacks', () => {
    const ctx = new CaptureAudioContext(44100);
    const engine = new ProceduralSoundEngine({
      contextFactory: () => ctx,
      maxVoices: 6,
      seed: 0x45005,
    });
    engine.unlock();
    ctx.markGraphInitialized();

    ctx.currentTime = 1.0;
    expect(engine.playHit({ isCrit: true, armorMitigated: false, piercedCount: 0 })).toBe(true);
    expect(engine.playKill(false)).toBe(true);
    expect(engine.playMultiKillSweep(4, true, true)).toBe(true);
    expect(engine.playFlareSkitterDetonate(true)).toBe(true);
    expect(engine.playCinderBroodSplit()).toBe(true);
    expect(engine.playBossDeathExplosion()).toBe(true);
    expect(engine.getTelemetry().activeVoices).toBe(6);

    const savedHandlers = ctx.allSources.map((s) => s.assignedOnEnded!);
    expect(savedHandlers.length).toBeGreaterThan(15);

    engine.dispose();

    expect(engine.getTelemetry().activeVoices).toBe(0);
    assertPoolCompletelyClean(engine);

    for (const src of ctx.allSources) {
      expect(src.onended).toBeNull();
      expect(src.stopCalls).toBeGreaterThanOrEqual(2); // scheduled stop + dispose stop
      expect(src.disconnectCount).toBeGreaterThanOrEqual(1);
    }
    for (const node of ctx.allVoiceNodes) {
      expect(node.disconnectCount).toBeGreaterThanOrEqual(1);
    }

    // Firing all saved onended callbacks after dispose must be a safe no-op
    expect(() => {
      for (let i = 0; i < savedHandlers.length; i += 1) {
        const invoke = savedHandlers[i] as unknown as (ev?: unknown) => unknown;
        invoke();
        invoke.call(ctx.allSources[i], { target: ctx.allSources[i] });
      }
    }).not.toThrow();
    expect(engine.getTelemetry().activeVoices).toBe(0);
    assertPoolCompletelyClean(engine);
  });

  it('produces bit-identical deterministic audio schedules and telemetry across repeated runs with the voice record pool', async () => {
    const runDeterministicTrace = async (): Promise<string> => {
      const ctx = new CaptureAudioContext(44100);
      const engine = new ProceduralSoundEngine({
        contextFactory: () => ctx,
        maxVoices: 6,
        seed: 0x45006,
      });
      engine.unlock();
      ctx.markGraphInitialized();

      const results: boolean[] = [];
      for (let step = 0; step < 60; step += 1) {
        ctx.currentTime = 1.0 + step * 0.08;
        results.push(invokeStressVoice(engine, step));
        if (step % 5 === 4) {
          ctx.triggerAllEnded();
        }
      }
      ctx.triggerAllEnded();

      const telemetry = engine.getTelemetry();
      assertPoolCompletelyClean(engine);
      const trace = {
        results,
        telemetry,
        oscs: ctx.oscs.map((o) => ({
          type: o.type,
          startedAt: o.startedAt,
          stoppedAt: o.stoppedAt,
          freqOps: o.frequency.ops,
        })),
        bufs: ctx.bufs.map((b) => ({
          loop: b.loop,
          startedAt: b.startedAt,
          startedOffset: b.startedOffset,
          stoppedAt: b.stoppedAt,
        })),
      };
      engine.dispose();
      return sha256Json(trace);
    };

    const digestA = await runDeterministicTrace();
    const digestB = await runDeterministicTrace();
    expect(digestA).toBe(digestB);
    expect(digestA.length).toBe(64);
  });

  it('handles synchronous onended invoked inside source.stop() during preemption and dispose() without double-release or pool corruption', () => {
    // Part A: Preemption where source.stop() synchronously fires onended (both live and cached EventTarget forms)
    const ctxPreempt = new CaptureAudioContext(44100);
    const enginePreempt = new ProceduralSoundEngine({
      contextFactory: () => ctxPreempt,
      maxVoices: 1,
      seed: 0x45010,
    });
    enginePreempt.unlock();
    ctxPreempt.markGraphInitialized();

    ctxPreempt.currentTime = 1.0;
    expect(
      enginePreempt.playHit({
        isCrit: false,
        armorMitigated: false,
        hardness: 0.4,
        piercedCount: 0,
      }),
    ).toBe(true);
    const voiceASrcs = ctxPreempt.allSources.slice(0);
    expect(voiceASrcs.length).toBe(2);

    let syncPreemptCallbacks = 0;
    ctxPreempt.onStopAttemptCallback = (node, when) => {
      if (when !== undefined) {
        return;
      }
      node.triggerEnded();
      if (node.assignedOnEnded !== null) {
        const invoke = node.assignedOnEnded as unknown as (ev?: unknown) => unknown;
        invoke();
        invoke.call(node, { target: node });
        syncPreemptCallbacks += 1;
      }
    };

    ctxPreempt.currentTime = 1.05;
    const voiceBSrcStart = ctxPreempt.allSources.length;
    expect(enginePreempt.playKill(false)).toBe(true);
    expect(syncPreemptCallbacks).toBe(voiceASrcs.length);
    expect(enginePreempt.getTelemetry().activeVoices).toBe(1);
    expect(enginePreempt.getTelemetry().playedCount).toBe(2);

    for (const srcA of voiceASrcs) {
      expect(srcA.onended).toBeNull();
      expect(srcA.disconnectCount).toBeGreaterThanOrEqual(1);
    }
    const voiceBSrcs = ctxPreempt.allSources.slice(voiceBSrcStart);
    expect(voiceBSrcs.length).toBeGreaterThanOrEqual(2);
    for (const srcB of voiceBSrcs) {
      expect(srcB.disconnectCount).toBe(0);
      expect(srcB.onended).not.toBeNull();
    }

    ctxPreempt.onStopAttemptCallback = null;
    ctxPreempt.triggerEndedFrom(voiceBSrcStart);
    expect(enginePreempt.getTelemetry().activeVoices).toBe(0);
    assertPoolCompletelyClean(enginePreempt);
    enginePreempt.dispose();

    // Part B: dispose() where every source.stop() synchronously fires onended
    const ctxDispose = new CaptureAudioContext(44100);
    const engineDispose = new ProceduralSoundEngine({
      contextFactory: () => ctxDispose,
      maxVoices: 3,
      seed: 0x45011,
    });
    engineDispose.unlock();
    ctxDispose.markGraphInitialized();

    ctxDispose.currentTime = 2.0;
    expect(
      engineDispose.playHit({ isCrit: true, armorMitigated: false, hardness: 0.6, piercedCount: 0 }),
    ).toBe(true);
    expect(engineDispose.playKill(false)).toBe(true);
    expect(engineDispose.playCinderBroodSplit()).toBe(true);
    expect(engineDispose.getTelemetry().activeVoices).toBe(3);

    let syncDisposeCallbacks = 0;
    ctxDispose.onStopAttemptCallback = (node, when) => {
      if (when !== undefined) {
        return;
      }
      node.triggerEnded();
      if (node.assignedOnEnded !== null) {
        const invoke = node.assignedOnEnded as unknown as (ev?: unknown) => unknown;
        invoke();
        invoke.call(node, { target: node });
        syncDisposeCallbacks += 1;
      }
    };

    expect(() => engineDispose.dispose()).not.toThrow();
    expect(syncDisposeCallbacks).toBeGreaterThanOrEqual(ctxDispose.allSources.length);
    expect(engineDispose.getTelemetry().activeVoices).toBe(0);
    assertPoolCompletelyClean(engineDispose);
    for (const src of ctxDispose.allSources) {
      expect(src.onended).toBeNull();
      expect(src.disconnectCount).toBeGreaterThanOrEqual(1);
    }
    for (const node of ctxDispose.allVoiceNodes) {
      expect(node.disconnectCount).toBeGreaterThanOrEqual(1);
    }
  });

  it('guards re-entrant dispose() inside preemptCandidate stop(), mid-renderVoice createOscillator(), and >= maxVoices abort with 0 activeVoices and 0 leaked connected nodes', () => {
    // Part A: Re-entrant dispose() inside preemptCandidate.stop() during commitVoice
    const ctxPreemptDispose = new CaptureAudioContext(44100);
    const enginePreemptDispose = new ProceduralSoundEngine({
      contextFactory: () => ctxPreemptDispose,
      maxVoices: 1,
      seed: 0x45012,
    });
    enginePreemptDispose.unlock();
    ctxPreemptDispose.markGraphInitialized();

    ctxPreemptDispose.currentTime = 1.0;
    expect(
      enginePreemptDispose.playHit({
        isCrit: false,
        armorMitigated: false,
        hardness: 0.35,
        piercedCount: 0,
      }),
    ).toBe(true);
    expect(enginePreemptDispose.getTelemetry().activeVoices).toBe(1);

    let preemptDisposeTriggered = false;
    ctxPreemptDispose.onStopAttemptCallback = (_node, when) => {
      if (when === undefined && !preemptDisposeTriggered) {
        preemptDisposeTriggered = true;
        enginePreemptDispose.dispose();
      }
    };

    ctxPreemptDispose.currentTime = 1.05;
    const playedDuringPreemptDispose = enginePreemptDispose.playKill(false);
    expect(preemptDisposeTriggered).toBe(true);
    expect(playedDuringPreemptDispose).toBe(false);
    expect(enginePreemptDispose.getTelemetry().activeVoices).toBe(0);
    expect(enginePreemptDispose.getTelemetry().unlocked).toBe(false);
    expect(enginePreemptDispose.getTelemetry().playedCount).toBe(1);
    assertPoolCompletelyClean(enginePreemptDispose);
    for (const src of ctxPreemptDispose.allSources) {
      expect(src.onended).toBeNull();
      expect(src.disconnectCount).toBeGreaterThanOrEqual(1);
    }
    for (const node of ctxPreemptDispose.allVoiceNodes) {
      expect(node.disconnectCount).toBeGreaterThanOrEqual(1);
    }

    // Part B: Re-entrant dispose() inside createOscillator() during renderVoice (0 leaked connected nodes)
    const ctxOscDispose = new CaptureAudioContext(44100);
    const engineOscDispose = new ProceduralSoundEngine({
      contextFactory: () => ctxOscDispose,
      maxVoices: 4,
      seed: 0x45013,
    });
    engineOscDispose.unlock();
    ctxOscDispose.markGraphInitialized();

    ctxOscDispose.currentTime = 1.0;
    expect(engineOscDispose.playKill(false)).toBe(true);
    expect(engineOscDispose.getTelemetry().activeVoices).toBe(1);

    let oscDisposeTriggered = false;
    ctxOscDispose.onCreateOscillatorCallback = () => {
      if (!oscDisposeTriggered) {
        oscDisposeTriggered = true;
        engineOscDispose.dispose();
      }
    };

    ctxOscDispose.currentTime = 1.2;
    const playedDuringOscDispose = engineOscDispose.playCinderBroodSplit();
    expect(oscDisposeTriggered).toBe(true);
    expect(playedDuringOscDispose).toBe(false);
    expect(engineOscDispose.getTelemetry().activeVoices).toBe(0);
    assertPoolCompletelyClean(engineOscDispose);
    for (const src of ctxOscDispose.allSources) {
      expect(src.onended).toBeNull();
      expect(src.disconnectCount).toBeGreaterThanOrEqual(1);
    }
    for (const node of ctxOscDispose.allVoiceNodes) {
      expect(node.disconnectCount).toBeGreaterThanOrEqual(1);
    }

    // Part C: >= maxVoices abort ordering sets record.released & bumps generation BEFORE safeStop/safeDisconnect
    // and skips throttledCount increment if dispose() occurs inside the abort loop
    const ctxAbortDispose = new CaptureAudioContext(44100);
    const engineAbortDispose = new ProceduralSoundEngine({
      contextFactory: () => ctxAbortDispose,
      maxVoices: 1,
      seed: 0x45014,
    });
    engineAbortDispose.unlock();
    ctxAbortDispose.markGraphInitialized();

    let voice1SlotIndex = -1;
    let voice1AcquiredGen = 0;
    let reentrantFillTriggered = false;
    let reentrantVoice2Played = false;
    let abortStopObserved = false;
    let releasedBeforeAbortStop = false;
    let genDeltaBeforeAbortStop = 0;

    ctxAbortDispose.onCreateOscillatorCallback = () => {
      if (reentrantFillTriggered) {
        return;
      }
      reentrantFillTriggered = true;
      const inFlight = inspectVoiceRecordPool(engineAbortDispose).find((r) => r.inUse);
      if (inFlight !== undefined) {
        voice1SlotIndex = inFlight.poolIndex;
        voice1AcquiredGen = inFlight.generation;
      }

      // Fill maxVoices = 1 re-entrantly while Voice 1 is mid-build with preemptCandidate = null
      ctxAbortDispose.currentTime += 0.01;
      reentrantVoice2Played = engineAbortDispose.playKill(false);

      // Arm stop hook for Voice 1's >= maxVoices abort loop
      ctxAbortDispose.onStopAttemptCallback = (_node, when) => {
        if (when === undefined && !abortStopObserved && voice1SlotIndex >= 0) {
          abortStopObserved = true;
          const rec1 = inspectVoiceRecordPool(engineAbortDispose)[voice1SlotIndex]!;
          releasedBeforeAbortStop = rec1.released;
          genDeltaBeforeAbortStop = rec1.generation - voice1AcquiredGen;
          engineAbortDispose.dispose();
        }
      };
    };

    ctxAbortDispose.currentTime = 1.0;
    const playedVoice1 = engineAbortDispose.playHit({
      isCrit: false,
      armorMitigated: false,
      hardness: 0.4,
      piercedCount: 0,
    });
    expect(reentrantFillTriggered).toBe(true);
    expect(voice1SlotIndex).toBeGreaterThanOrEqual(0);
    expect(reentrantVoice2Played).toBe(true);
    expect(abortStopObserved).toBe(true);
    expect(playedVoice1).toBe(false);
    expect(releasedBeforeAbortStop).toBe(true);
    expect(genDeltaBeforeAbortStop).toBeGreaterThanOrEqual(1);
    expect(engineAbortDispose.getTelemetry().throttledCount).toBe(0);
    expect(engineAbortDispose.getTelemetry().activeVoices).toBe(0);
    assertPoolCompletelyClean(engineAbortDispose);
    for (const node of ctxAbortDispose.allVoiceNodes) {
      expect(node.disconnectCount).toBeGreaterThanOrEqual(1);
    }
  });

  it('guards re-entrant source.disconnect() triggering preemption and same-slot reuse inside onPooledSourceEnded so remainingSources never goes negative and reused voices survive', () => {
    const ctx = new CaptureAudioContext(44100);
    const engine = new ProceduralSoundEngine({
      contextFactory: () => ctx,
      maxVoices: 1,
      seed: 0x45015,
    });
    engine.unlock();
    ctx.markGraphInitialized();

    // Part A: Re-entrant disconnect() triggers immediate preemption on a 2-source voice -> remainingSources must stay 0 (never -1)
    ctx.currentTime = 1.0;
    expect(
      engine.playHit({ isCrit: false, armorMitigated: false, hardness: 0.4, piercedCount: 0 }),
    ).toBe(true);
    const voiceASrcs = ctx.allSources.slice(0);
    expect(voiceASrcs.length).toBe(2);
    const slotA = inspectVoiceRecordPool(engine).find((r) => r.inUse)!;
    const slotIndexA = slotA.poolIndex;

    let preemptInDisconnectFired = false;
    voiceASrcs[0]!.onDisconnectHook = () => {
      if (preemptInDisconnectFired) {
        return;
      }
      preemptInDisconnectFired = true;
      ctx.currentTime = 1.05;
      expect(engine.playKill(false)).toBe(true);
    };

    voiceASrcs[0]!.triggerEnded();
    expect(preemptInDisconnectFired).toBe(true);
    expect(engine.getTelemetry().activeVoices).toBe(1);
    const slotAAfter = inspectVoiceRecordPool(engine)[slotIndexA]!;
    expect(slotAAfter.inUse).toBe(false);
    expect(slotAAfter.released).toBe(true);
    expect(slotAAfter.remainingSources).toBe(0);

    ctx.triggerAllEnded();
    expect(engine.getTelemetry().activeVoices).toBe(0);
    assertPoolCompletelyClean(engine);

    // Part B: Re-entrant disconnect() on the LAST source preempts Voice B AND cycles until the EXACT same slot
    // is reused by a live 1-source voice -> reused voice MUST NOT be prematurely killed or have remainingSources decremented!
    ctx.currentTime = 5.0;
    const voiceBStart = ctx.allSources.length;
    expect(
      engine.playHit({ isCrit: false, armorMitigated: false, hardness: 0.5, piercedCount: 0 }),
    ).toBe(true);
    const voiceBSrcs = ctx.allSources.slice(voiceBStart);
    expect(voiceBSrcs.length).toBe(2);
    const slotB = inspectVoiceRecordPool(engine).find((r) => r.inUse)!;
    const slotIndexB = slotB.poolIndex;

    // Complete first source normally so remainingSources drops to 1 (next source sets shouldRelease = true)
    voiceBSrcs[0]!.triggerEnded();
    expect(inspectVoiceRecordPool(engine)[slotIndexB]!.remainingSources).toBe(1);

    let reusedSlotActive = false;
    let reusedGen = 0;
    let reusedSrc: TriggerableCaptureSource | null = null;
    let reuseHookFired = false;
    const poolLen = inspectVoiceRecordPool(engine).length;

    voiceBSrcs[1]!.onDisconnectHook = () => {
      if (reuseHookFired) {
        return;
      }
      reuseHookFired = true;
      ctx.currentTime += 0.5;
      expect(engine.playKill(false)).toBe(true); // preempts Voice B and returns slotIndexB to free queue
      for (let cycle = 0; cycle < poolLen + 2; cycle += 1) {
        ctx.triggerAllEnded();
        ctx.currentTime += 0.5;
        const srcIdx = ctx.allSources.length;
        expect(engine.playOverheat(false)).toBe(true); // 1-source voice (remainingSources = 1)
        const active = inspectVoiceRecordPool(engine).find((r) => r.inUse);
        if (active !== undefined && active.poolIndex === slotIndexB) {
          reusedSlotActive = true;
          reusedGen = active.generation;
          reusedSrc = ctx.allSources[srcIdx]!;
          break;
        }
      }
    };

    voiceBSrcs[1]!.triggerEnded();
    expect(reuseHookFired).toBe(true);
    expect(reusedSlotActive).toBe(true);
    expect(reusedSrc).not.toBeNull();

    // Reused 1-source voice occupying slotIndexB MUST still be alive and untouched!
    expect(engine.getTelemetry().activeVoices).toBe(1);
    const slotBAfter = inspectVoiceRecordPool(engine)[slotIndexB]!;
    expect(slotBAfter.inUse).toBe(true);
    expect(slotBAfter.released).toBe(false);
    expect(slotBAfter.generation).toBe(reusedGen);
    expect(slotBAfter.remainingSources).toBe(1);
    expect(reusedSrc!.disconnectCount).toBe(0);
    expect(reusedSrc!.onended).not.toBeNull();

    // Completing the reused voice's own source releases it cleanly
    reusedSrc!.triggerEnded();
    expect(reusedSrc!.disconnectCount).toBe(1);
    expect(engine.getTelemetry().activeVoices).toBe(0);
    assertPoolCompletelyClean(engine);
    engine.dispose();
  });

  it('supports fallback source-slot growth beyond INITIAL_POOLED_SOURCE_CAPACITY (> 14 sources), recovers full pool capacity after failed initializeGraph() teardown, and gracefully falls back on acquireVoiceRecord() exhaustion', () => {
    // Part A: Fallback growth beyond INITIAL_POOLED_SOURCE_CAPACITY (16 > 14 sources)
    const ctxGrow = new CaptureAudioContext(44100);
    const engineGrow = new ProceduralSoundEngine({
      contextFactory: () => ctxGrow,
      maxVoices: 1,
      seed: 0x45016,
    });
    engineGrow.unlock();
    ctxGrow.markGraphInitialized();

    expect(inspectVoiceRecordPool(engineGrow)[0]!.scheduledSources.length).toBe(14);

    const prepareVoiceSlotFn = Reflect.get(engineGrow, 'prepareVoiceSlot') as (
      key: string,
      throttleMs: number,
      priority: 1 | 2 | 3 | 4,
      singleVoice?: boolean,
    ) => unknown;
    const renderVoiceFn = Reflect.get(engineGrow, 'renderVoice') as (
      tones: ReadonlyArray<{
        readonly shape: 'sine';
        readonly startHz: number;
        readonly durationSec: number;
        readonly attackSec: number;
        readonly peakGain: number;
      }>,
      noises: readonly [],
      slot: unknown,
    ) => boolean;

    const sixteenTones = Array.from({ length: 16 }, (_, idx) => ({
      shape: 'sine' as const,
      startHz: 220 + idx * 25,
      durationSec: 0.08,
      attackSec: 0.005,
      peakGain: 0.04,
    }));

    ctxGrow.currentTime = 1.0;
    const growSlot = prepareVoiceSlotFn.call(engineGrow, 'overflow_16', 0, 4, false);
    expect(growSlot).not.toBeNull();
    expect(renderVoiceFn.call(engineGrow, sixteenTones, [], growSlot)).toBe(true);
    expect(engineGrow.getTelemetry().activeVoices).toBe(1);
    expect(ctxGrow.allSources.length).toBe(16);

    const grownRecord = inspectVoiceRecordPool(engineGrow).find((r) => r.inUse)!;
    const grownSlotIndex = grownRecord.poolIndex;
    expect(grownRecord.scheduledSources.length).toBe(16);
    expect(grownRecord.scheduledCount).toBe(16);
    expect(grownRecord.remainingSources).toBe(16);

    // Complete first 15 sources -> 16th (dynamically grown) source keeps voice active until it ends
    for (let i = 0; i < 15; i += 1) {
      ctxGrow.allSources[i]!.triggerEnded();
    }
    expect(engineGrow.getTelemetry().activeVoices).toBe(1);
    expect(inspectVoiceRecordPool(engineGrow)[grownSlotIndex]!.remainingSources).toBe(1);

    ctxGrow.allSources[15]!.triggerEnded();
    expect(engineGrow.getTelemetry().activeVoices).toBe(0);
    assertPoolCompletelyClean(engineGrow);
    for (const node of ctxGrow.allVoiceNodes) {
      expect(node.disconnectCount).toBeGreaterThanOrEqual(1);
    }

    // Cycle back to the grown slot and verify no further array growth on a second 16-source voice
    let secondGrownRun = false;
    const growPoolLen = inspectVoiceRecordPool(engineGrow).length;
    for (let cycle = 0; cycle < growPoolLen + 2; cycle += 1) {
      ctxGrow.currentTime = 5.0 + cycle * 0.5;
      const startIdx = ctxGrow.allSources.length;
      const slotNext = prepareVoiceSlotFn.call(engineGrow, 'overflow_16', 0, 4, false);
      expect(renderVoiceFn.call(engineGrow, sixteenTones, [], slotNext)).toBe(true);
      const cur = inspectVoiceRecordPool(engineGrow).find((r) => r.inUse)!;
      if (cur.poolIndex === grownSlotIndex) {
        expect(cur.scheduledSources.length).toBe(16);
        secondGrownRun = true;
      }
      ctxGrow.triggerEndedFrom(startIdx);
      if (secondGrownRun) {
        break;
      }
    }
    expect(secondGrownRun).toBe(true);
    assertPoolCompletelyClean(engineGrow);
    engineGrow.dispose();

    // Part B: teardownGraphReferences() recovery on failed initializeGraph() -> re-unlock() with full pool capacity
    const ctxFail = new CaptureAudioContext(44100);
    ctxFail.createBufferThrows = true;
    const ctxGood = new CaptureAudioContext(44100);
    let factoryCalls = 0;

    const engineRecover = new ProceduralSoundEngine({
      contextFactory: () => {
        factoryCalls += 1;
        return factoryCalls === 1 ? ctxFail : ctxGood;
      },
      maxVoices: 3,
      seed: 0x45017,
    });

    expect(() => engineRecover.unlock()).not.toThrow();
    expect(factoryCalls).toBe(1);
    expect(ctxFail.state).toBe('closed');
    expect(engineRecover.getTelemetry().unlocked).toBe(false);
    expect(engineRecover.getTelemetry().activeVoices).toBe(0);
    expect(Reflect.get(engineRecover, 'freeVoiceCount')).toBe(5);
    assertPoolCompletelyClean(engineRecover);

    // Re-unlock with healthy context and exercise full maxVoices = 3 capacity
    engineRecover.unlock();
    ctxGood.markGraphInitialized();
    expect(factoryCalls).toBe(2);
    expect(engineRecover.getTelemetry().unlocked).toBe(true);
    expect(Reflect.get(engineRecover, 'freeVoiceCount')).toBe(5);

    ctxGood.currentTime = 1.0;
    expect(
      engineRecover.playHit({ isCrit: false, armorMitigated: false, hardness: 0.3, piercedCount: 0 }),
    ).toBe(true);
    expect(engineRecover.playKill(false)).toBe(true);
    expect(engineRecover.playCinderBroodSplit()).toBe(true);
    expect(engineRecover.getTelemetry().activeVoices).toBe(3);

    ctxGood.triggerAllEnded();
    expect(engineRecover.getTelemetry().activeVoices).toBe(0);
    expect(Reflect.get(engineRecover, 'freeVoiceCount')).toBe(5);
    assertPoolCompletelyClean(engineRecover);
    engineRecover.dispose();

    // Part C: acquireVoiceRecord() exhaustion graceful fallback across renderVoice, playBossWarningHorn, and playBossSpawn
    const ctxExhaust = new CaptureAudioContext(44100);
    const engineExhaust = new ProceduralSoundEngine({
      contextFactory: () => ctxExhaust,
      maxVoices: 1,
      seed: 0x45018,
    });
    engineExhaust.unlock();
    ctxExhaust.markGraphInitialized();

    // Occupy slot 0 (1 active voice -> freeVoiceCount = 2)
    ctxExhaust.currentTime = 1.0;
    expect(
      engineExhaust.playHit({ isCrit: false, armorMitigated: false, hardness: 0.4, piercedCount: 0 }),
    ).toBe(true);
    expect(Reflect.get(engineExhaust, 'freeVoiceCount')).toBe(2);

    let nestStage = 0;
    let freeAtStage0 = -1;
    let freeAtStage1 = -1;
    const exhaustionResults: Array<{
      readonly label: string;
      readonly returned: boolean;
      readonly throttledDelta: number;
      readonly threw: boolean;
    }> = [];

    ctxExhaust.onCreateOscillatorCallback = () => {
      if (nestStage === 0) {
        nestStage = 1;
        // Slot 1 is currently held by playKill(false) -> acquire slot 2 with playBossDeathExplosion()
        freeAtStage0 = Reflect.get(engineExhaust, 'freeVoiceCount') as number;
        engineExhaust.playBossDeathExplosion();
        return;
      }
      if (nestStage === 1) {
        nestStage = 2;
        // All 3 pool slots (0, 1, 2) are now held -> freeVoiceCount === 0!
        freeAtStage1 = Reflect.get(engineExhaust, 'freeVoiceCount') as number;

        const cases: ReadonlyArray<{ readonly label: string; readonly fn: () => boolean }> = [
          { label: 'renderVoice', fn: () => engineExhaust.playOverheatBlast() },
          { label: 'playBossWarningHorn', fn: () => engineExhaust.playBossWarningHorn() },
          { label: 'playBossSpawn', fn: () => engineExhaust.playBossSpawn() },
        ];
        for (const item of cases) {
          const before = engineExhaust.getTelemetry().throttledCount;
          let returned = true;
          let threw = false;
          try {
            returned = item.fn();
          } catch {
            threw = true;
          }
          const after = engineExhaust.getTelemetry().throttledCount;
          exhaustionResults.push({
            label: item.label,
            returned,
            throttledDelta: after - before,
            threw,
          });
        }
      }
    };

    ctxExhaust.currentTime = 1.01;
    expect(() => engineExhaust.playKill(false)).not.toThrow();
    expect(freeAtStage0).toBe(1);
    expect(freeAtStage1).toBe(0);
    expect(exhaustionResults).toEqual([
      { label: 'renderVoice', returned: false, throttledDelta: 1, threw: false },
      { label: 'playBossWarningHorn', returned: false, throttledDelta: 1, threw: false },
      { label: 'playBossSpawn', returned: false, throttledDelta: 1, threw: false },
    ]);

    ctxExhaust.onCreateOscillatorCallback = null;
    ctxExhaust.triggerAllEnded();
    expect(engineExhaust.getTelemetry().activeVoices).toBe(0);
    expect(Reflect.get(engineExhaust, 'freeVoiceCount')).toBe(3);
    assertPoolCompletelyClean(engineExhaust);
    engineExhaust.dispose();
  });
});
