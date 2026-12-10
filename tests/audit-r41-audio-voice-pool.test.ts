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
  onStartAttemptCallback: ((node: TriggerableCaptureSource) => void) | null = null;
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

  private readonly checkStartThrow = (node: TriggerableCaptureSource): void => {
    const idx = this.startCallCounter;
    this.startCallCounter += 1;
    if (this.startThrowPredicate !== null && this.startThrowPredicate(idx)) {
      throw new Error(`simulated WebAudio start() fault at source #${idx}`);
    }
    if (this.onStartAttemptCallback !== null) {
      this.onStartAttemptCallback(node);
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
  readonly tag: string;
  readonly priority: number;
  readonly startedAtSec: number;
  readonly scheduledCount: number;
  readonly remainingSources: number;
  readonly nodes: readonly unknown[];
  readonly startedSources: readonly unknown[];
  readonly scheduledSources: readonly InspectedSourceEntry[];
}

function readInspectedVoiceRecord(item: unknown, label: string): InspectedVoiceRecord {
  if (typeof item !== 'object' || item === null) {
    throw new Error(`${label} is not an object`);
  }
  const poolIndex = Reflect.get(item, 'poolIndex');
  const inUse = Reflect.get(item, 'inUse');
  const released = Reflect.get(item, 'released');
  const generation = Reflect.get(item, 'generation');
  const tag = Reflect.get(item, 'tag');
  const priority = Reflect.get(item, 'priority');
  const startedAtSec = Reflect.get(item, 'startedAtSec');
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
    typeof tag !== 'string' ||
    typeof priority !== 'number' ||
    typeof startedAtSec !== 'number' ||
    typeof scheduledCount !== 'number' ||
    typeof remainingSources !== 'number' ||
    !Array.isArray(nodes) ||
    !Array.isArray(startedSources) ||
    !Array.isArray(scheduledSources)
  ) {
    throw new Error(`${label} is missing expected pooled voice record fields`);
  }
  return {
    poolIndex,
    inUse,
    released,
    generation,
    tag,
    priority,
    startedAtSec,
    scheduledCount,
    remainingSources,
    nodes,
    startedSources,
    scheduledSources: scheduledSources as readonly InspectedSourceEntry[],
  };
}

function inspectVoiceRecordPool(engine: ProceduralSoundEngine): readonly InspectedVoiceRecord[] {
  const raw: unknown = Reflect.get(engine, 'voiceRecordPool');
  if (!Array.isArray(raw)) {
    throw new Error('Expected ProceduralSoundEngine to own a preallocated voiceRecordPool array');
  }
  const records: InspectedVoiceRecord[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    records.push(readInspectedVoiceRecord(raw[i], `voiceRecordPool[${i}]`));
  }
  return records;
}

function inspectActiveVoiceRecords(engine: ProceduralSoundEngine): readonly InspectedVoiceRecord[] {
  const raw: unknown = Reflect.get(engine, 'activeVoiceHandles');
  if (!Array.isArray(raw)) {
    throw new Error('Expected ProceduralSoundEngine to own an activeVoiceHandles array');
  }
  const records: InspectedVoiceRecord[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    records.push(readInspectedVoiceRecord(raw[i], `activeVoiceHandles[${i}]`));
  }
  return records;
}

function inspectLastPlayedMs(engine: ProceduralSoundEngine): ReadonlyMap<string, number> {
  const raw: unknown = Reflect.get(engine, 'lastPlayedMs');
  if (!(raw instanceof Map)) {
    throw new Error('Expected ProceduralSoundEngine to own a lastPlayedMs Map');
  }
  return raw as ReadonlyMap<string, number>;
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
    expect(source).toContain('const BOSS_WARNING_RECIPES:');
    expect(source).toContain('const BOSS_SPAWN_RECIPES:');
    expect(source).toContain('noiseFilter: { type:');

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

    // 2. Preempt Voice A (click-free 5ms fade-out), finish its fade, and cycle voices until a NEW live voice reuses slotIndexA!
    ctx.currentTime = 1.01;
    expect(engine.playKill(false)).toBe(true); // priority 2 preempts Voice A via 5ms fade-out
    for (const srcA of voiceASrcs) {
      expect(srcA.stopCalls).toBeGreaterThanOrEqual(2);
      expect(srcA.disconnectCount).toBe(0); // mid-5ms fade-out at t=1.01
    }
    // Complete Voice A's 5ms fade-out -> disconnects cleanly and clears onended
    ctx.currentTime = 1.018;
    expect(engine.getTelemetry().activeVoices).toBe(1);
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
      if (when === undefined || !voiceASrcs.includes(node)) {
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
    const preemptDisposeVoice1Srcs = ctxPreemptDispose.allSources.slice(0);

    let preemptDisposeTriggered = false;
    ctxPreemptDispose.onStopAttemptCallback = (node, when) => {
      if (when !== undefined && preemptDisposeVoice1Srcs.includes(node) && !preemptDisposeTriggered) {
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

    // Part C: >= maxVoices pre-start abort ordering sets record.released & bumps generation BEFORE safeDisconnect,
    // NEVER calls src.start()/src.stop(), and skips throttledCount increment if dispose() occurs inside the abort loop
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
    let abortDisconnectObserved = false;
    let releasedBeforeAbortDisconnect = false;
    let genDeltaBeforeAbortDisconnect = 0;
    const voice1CapturedOscs: CaptureOscillatorNode[] = [];

    ctxAbortDispose.onCreateOscillatorCallback = (osc) => {
      if (reentrantFillTriggered) {
        return;
      }
      reentrantFillTriggered = true;
      voice1CapturedOscs.push(osc);
      const inFlight = inspectVoiceRecordPool(engineAbortDispose).find((r) => r.inUse);
      if (inFlight !== undefined) {
        voice1SlotIndex = inFlight.poolIndex;
        voice1AcquiredGen = inFlight.generation;
      }

      // Fill maxVoices = 1 re-entrantly while Voice 1 is mid-build with preemptCandidate = null
      ctxAbortDispose.currentTime += 0.01;
      reentrantVoice2Played = engineAbortDispose.playKill(false);

      // Arm disconnect hook for Voice 1's pre-start >= maxVoices abort loop
      osc.onDisconnectHook = () => {
        if (!abortDisconnectObserved && voice1SlotIndex >= 0) {
          abortDisconnectObserved = true;
          const rec1 = inspectVoiceRecordPool(engineAbortDispose)[voice1SlotIndex]!;
          releasedBeforeAbortDisconnect = rec1.released;
          genDeltaBeforeAbortDisconnect = rec1.generation - voice1AcquiredGen;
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
    expect(abortDisconnectObserved).toBe(true);
    expect(playedVoice1).toBe(false);
    expect(voice1CapturedOscs.length).toBe(1);
    expect(voice1CapturedOscs[0]!.startedAt).toBeNull();
    expect(voice1CapturedOscs[0]!.stopCalls).toBe(0);
    expect(releasedBeforeAbortDisconnect).toBe(true);
    expect(genDeltaBeforeAbortDisconnect).toBeGreaterThanOrEqual(1);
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
    // Voice A entered click-free 5ms fade-out with 1 remaining source (never negative!)
    const slotAMidFade = inspectVoiceRecordPool(engine)[slotIndexA]!;
    expect(slotAMidFade.inUse).toBe(true);
    expect(slotAMidFade.released).toBe(false);
    expect(slotAMidFade.remainingSources).toBe(1);

    // Completing remaining fading source releases slotIndexA cleanly with remainingSources === 0
    voiceASrcs[1]!.triggerEnded();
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
    expect(Reflect.get(engineRecover, 'freeVoiceCount')).toBe(9);
    assertPoolCompletelyClean(engineRecover);

    // Re-unlock with healthy context and exercise full maxVoices = 3 capacity
    engineRecover.unlock();
    ctxGood.markGraphInitialized();
    expect(factoryCalls).toBe(2);
    expect(engineRecover.getTelemetry().unlocked).toBe(true);
    expect(Reflect.get(engineRecover, 'freeVoiceCount')).toBe(9);

    ctxGood.currentTime = 1.0;
    expect(
      engineRecover.playHit({ isCrit: false, armorMitigated: false, hardness: 0.3, piercedCount: 0 }),
    ).toBe(true);
    expect(engineRecover.playKill(false)).toBe(true);
    expect(engineRecover.playCinderBroodSplit()).toBe(true);
    expect(engineRecover.getTelemetry().activeVoices).toBe(3);

    ctxGood.triggerAllEnded();
    expect(engineRecover.getTelemetry().activeVoices).toBe(0);
    expect(Reflect.get(engineRecover, 'freeVoiceCount')).toBe(9);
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

    // Occupy slot 0 (1 active voice -> freeVoiceCount = 6 out of 1 + 6 = 7 pool slots)
    ctxExhaust.currentTime = 1.0;
    expect(
      engineExhaust.playHit({ isCrit: false, armorMitigated: false, hardness: 0.4, piercedCount: 0 }),
    ).toBe(true);
    expect(Reflect.get(engineExhaust, 'freeVoiceCount')).toBe(6);

    let nestStage = 0;
    let freeAtStage0 = -1;
    let freeAtExhaustion = -1;
    const exhaustionResults: Array<{
      readonly label: string;
      readonly returned: boolean;
      readonly throttledDelta: number;
      readonly threw: boolean;
    }> = [];

    ctxExhaust.onCreateOscillatorCallback = () => {
      if (nestStage < 4) {
        if (nestStage === 0) {
          freeAtStage0 = Reflect.get(engineExhaust, 'freeVoiceCount') as number;
        }
        nestStage += 1;
        // Acquire nested in-flight slots 2..5 with priority-3 playOverheatBlast() (0ms throttle)
        engineExhaust.playOverheatBlast();
        return;
      }
      if (nestStage === 4) {
        nestStage = 5;
        // Acquire final pool slot 6 with priority-4 playBossDeathExplosion()
        engineExhaust.playBossDeathExplosion();
        return;
      }
      if (nestStage === 5) {
        nestStage = 6;
        // All 7 pool slots (0..6) are now held -> freeVoiceCount === 0 (and 0 fading voices)!
        freeAtExhaustion = Reflect.get(engineExhaust, 'freeVoiceCount') as number;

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
    expect(freeAtStage0).toBe(5);
    expect(freeAtExhaustion).toBe(0);
    expect(exhaustionResults).toEqual([
      { label: 'renderVoice', returned: false, throttledDelta: 1, threw: false },
      { label: 'playBossWarningHorn', returned: false, throttledDelta: 1, threw: false },
      { label: 'playBossSpawn', returned: false, throttledDelta: 1, threw: false },
    ]);

    ctxExhaust.onCreateOscillatorCallback = null;
    ctxExhaust.triggerAllEnded();
    expect(engineExhaust.getTelemetry().activeVoices).toBe(0);
    expect(Reflect.get(engineExhaust, 'freeVoiceCount')).toBe(7);
    assertPoolCompletelyClean(engineExhaust);
    engineExhaust.dispose();
  });

  it('[R49-D4] preserves outer voice tag, priority, startedAtSec, and lastPlayedMs when preemptCandidate stop() synchronously re-enters play*() during releaseVoiceRecord (singleVoice and priority preemption)', () => {
    // Part A: singleVoice preemption with maxVoices = 2 where preemptCandidate.stop() invokes playBossPhaseChange(2)
    // playAsherEnrage() has throttle = 220ms and duration = 280ms (expires at +305ms), so +250ms preempts live Voice 1.
    const ctxSingle = new CaptureAudioContext(44100);
    const engineSingle = new ProceduralSoundEngine({
      contextFactory: () => ctxSingle,
      maxVoices: 2,
      seed: 0x49001,
    });
    engineSingle.unlock();
    ctxSingle.markGraphInitialized();

    ctxSingle.currentTime = 1.0;
    expect(engineSingle.playAsherEnrage()).toBe(true);
    expect(engineSingle.getTelemetry().activeVoices).toBe(1);
    const singleVoice1Srcs = ctxSingle.allSources.slice(0);

    let singleReentrantFired = false;
    let singleInnerPlayed = false;
    ctxSingle.onStopAttemptCallback = (node, when) => {
      if (when !== undefined && singleVoice1Srcs.includes(node) && !singleReentrantFired) {
        singleReentrantFired = true;
        ctxSingle.currentTime = 1.65;
        singleInnerPlayed = engineSingle.playBossPhaseChange(2);
      }
    };

    ctxSingle.currentTime = 1.25;
    const singleOuterPlayed = engineSingle.playAsherEnrage();
    expect(singleReentrantFired).toBe(true);
    expect(singleInnerPlayed).toBe(true);
    expect(singleOuterPlayed).toBe(true);

    const activeSingle = inspectActiveVoiceRecords(engineSingle);
    expect(activeSingle.length).toBe(2);
    const singleBossRecords = activeSingle.filter((r) => r.tag === 'boss_phase_change');
    const singleAsherRecords = activeSingle.filter((r) => r.tag === 'asher_enrage');
    expect(singleBossRecords.length).toBe(1);
    expect(singleAsherRecords.length).toBe(1);
    expect(singleBossRecords[0]!.priority).toBe(4);
    expect(singleBossRecords[0]!.startedAtSec).toBe(1.65);
    expect(singleAsherRecords[0]!.priority).toBe(2);
    expect(singleAsherRecords[0]!.startedAtSec).toBe(1.25);

    const singleLastPlayed = inspectLastPlayedMs(engineSingle);
    expect(singleLastPlayed.get('boss_phase_change')).toBe(1650);
    expect(singleLastPlayed.get('asher_enrage')).toBe(1250);

    // Follow-up asher_enrage within ASHER_ENRAGE_THROTTLE_MS (220ms) of 1.25s must be throttled
    ctxSingle.onStopAttemptCallback = null;
    ctxSingle.currentTime = 1.35;
    expect(engineSingle.playAsherEnrage()).toBe(false);

    ctxSingle.triggerAllEnded();
    expect(engineSingle.getTelemetry().activeVoices).toBe(0);
    assertPoolCompletelyClean(engineSingle);
    engineSingle.dispose();

    // Part B: priority preemption with maxVoices = 2 where preemptCandidate.stop() invokes singleVoice playBossPhaseChange(3)
    const ctxPrio = new CaptureAudioContext(44100);
    const enginePrio = new ProceduralSoundEngine({
      contextFactory: () => ctxPrio,
      maxVoices: 2,
      seed: 0x49002,
    });
    enginePrio.unlock();
    ctxPrio.markGraphInitialized();

    ctxPrio.currentTime = 1.0;
    expect(
      enginePrio.playHit({ isCrit: false, armorMitigated: false, hardness: 0.4, piercedCount: 0 }),
    ).toBe(true);
    const prioVoice1Srcs = ctxPrio.allSources.slice(0);
    expect(enginePrio.playBossPhaseChange(2)).toBe(true);
    expect(enginePrio.getTelemetry().activeVoices).toBe(2);

    let prioReentrantFired = false;
    let prioInnerPlayed = false;
    ctxPrio.onStopAttemptCallback = (node, when) => {
      if (when !== undefined && prioVoice1Srcs.includes(node) && !prioReentrantFired) {
        prioReentrantFired = true;
        ctxPrio.currentTime = 1.25;
        prioInnerPlayed = enginePrio.playBossPhaseChange(3);
      }
    };

    ctxPrio.currentTime = 1.03;
    const prioOuterPlayed = enginePrio.playKill(false);
    expect(prioReentrantFired).toBe(true);
    expect(prioInnerPlayed).toBe(true);
    expect(prioOuterPlayed).toBe(true);

    const activePrio = inspectActiveVoiceRecords(enginePrio);
    expect(activePrio.length).toBe(2);
    const prioBossRecords = activePrio.filter((r) => r.tag === 'boss_phase_change');
    const prioKillRecords = activePrio.filter((r) => r.tag === 'kill:normal');
    expect(prioBossRecords.length).toBe(1);
    expect(prioKillRecords.length).toBe(1);
    expect(prioBossRecords[0]!.priority).toBe(4);
    expect(prioBossRecords[0]!.startedAtSec).toBe(1.25);
    expect(prioKillRecords[0]!.priority).toBe(2);
    expect(prioKillRecords[0]!.startedAtSec).toBe(1.03);

    const prioLastPlayed = inspectLastPlayedMs(enginePrio);
    expect(prioLastPlayed.get('boss_phase_change')).toBe(1250);
    expect(prioLastPlayed.get('kill:normal')).toBe(1030);

    ctxPrio.onStopAttemptCallback = null;
    ctxPrio.triggerAllEnded();
    expect(enginePrio.getTelemetry().activeVoices).toBe(0);
    assertPoolCompletelyClean(enginePrio);
    enginePrio.dispose();
  });

  it('[R49-D4] preserves outer voice tag, priority, startedAtSec, and lastPlayedMs when source.start() or source.stop() synchronously re-enters play*() inside commitVoice', () => {
    // Part A: Re-entrant playBossPhaseChange(2) inside src.start()
    const ctxStart = new CaptureAudioContext(44100);
    const engineStart = new ProceduralSoundEngine({
      contextFactory: () => ctxStart,
      maxVoices: 4,
      seed: 0x49003,
    });
    engineStart.unlock();
    ctxStart.markGraphInitialized();

    let startReentrantFired = false;
    let startInnerPlayed = false;
    ctxStart.onStartAttemptCallback = () => {
      if (!startReentrantFired) {
        startReentrantFired = true;
        ctxStart.currentTime = 2.35;
        startInnerPlayed = engineStart.playBossPhaseChange(2);
      }
    };

    ctxStart.currentTime = 2.0;
    const startOuterPlayed = engineStart.playKill(false);
    expect(startReentrantFired).toBe(true);
    expect(startInnerPlayed).toBe(true);
    expect(startOuterPlayed).toBe(true);

    const activeStart = inspectActiveVoiceRecords(engineStart);
    expect(activeStart.length).toBe(2);
    const startBossRecords = activeStart.filter((r) => r.tag === 'boss_phase_change');
    const startKillRecords = activeStart.filter((r) => r.tag === 'kill:normal');
    expect(startBossRecords.length).toBe(1);
    expect(startKillRecords.length).toBe(1);
    expect(startBossRecords[0]!.priority).toBe(4);
    expect(startBossRecords[0]!.startedAtSec).toBe(2.35);
    expect(startKillRecords[0]!.priority).toBe(2);
    expect(startKillRecords[0]!.startedAtSec).toBe(2.0);

    const startLastPlayed = inspectLastPlayedMs(engineStart);
    expect(startLastPlayed.get('boss_phase_change')).toBe(2350);
    expect(startLastPlayed.get('kill:normal')).toBe(2000);

    ctxStart.onStartAttemptCallback = null;
    ctxStart.triggerAllEnded();
    expect(engineStart.getTelemetry().activeVoices).toBe(0);
    assertPoolCompletelyClean(engineStart);
    engineStart.dispose();

    // Part B: Re-entrant playBossPhaseChange(3) inside scheduled src.stop(stopTime)
    const ctxStop = new CaptureAudioContext(44100);
    const engineStop = new ProceduralSoundEngine({
      contextFactory: () => ctxStop,
      maxVoices: 4,
      seed: 0x49004,
    });
    engineStop.unlock();
    ctxStop.markGraphInitialized();

    let stopReentrantFired = false;
    let stopInnerPlayed = false;
    ctxStop.onStopAttemptCallback = (_node, when) => {
      if (when !== undefined && !stopReentrantFired) {
        stopReentrantFired = true;
        ctxStop.currentTime = 3.45;
        stopInnerPlayed = engineStop.playBossPhaseChange(3);
      }
    };

    ctxStop.currentTime = 3.0;
    const stopOuterPlayed = engineStop.playHit({
      isCrit: true,
      armorMitigated: false,
      hardness: 0.5,
      piercedCount: 0,
    });
    expect(stopReentrantFired).toBe(true);
    expect(stopInnerPlayed).toBe(true);
    expect(stopOuterPlayed).toBe(true);

    const activeStop = inspectActiveVoiceRecords(engineStop);
    expect(activeStop.length).toBe(2);
    const stopBossRecords = activeStop.filter((r) => r.tag === 'boss_phase_change');
    const stopCritRecords = activeStop.filter((r) => r.tag === 'hit:crit');
    expect(stopBossRecords.length).toBe(1);
    expect(stopCritRecords.length).toBe(1);
    expect(stopBossRecords[0]!.priority).toBe(4);
    expect(stopBossRecords[0]!.startedAtSec).toBe(3.45);
    expect(stopCritRecords[0]!.priority).toBe(2);
    expect(stopCritRecords[0]!.startedAtSec).toBe(3.0);

    const stopLastPlayed = inspectLastPlayedMs(engineStop);
    expect(stopLastPlayed.get('boss_phase_change')).toBe(3450);
    expect(stopLastPlayed.get('hit:crit')).toBe(3000);

    ctxStop.onStopAttemptCallback = null;
    ctxStop.triggerAllEnded();
    expect(engineStop.getTelemetry().activeVoices).toBe(0);
    assertPoolCompletelyClean(engineStop);
    engineStop.dispose();
  });

  it('[R49-D4] preserves outer preparedSlotScratch fields and preemptCandidate when createOscillator() synchronously re-enters play*() across renderVoice, playBossWarningHorn, and playBossSpawn', () => {
    const ctx = new CaptureAudioContext(44100);
    const engine = new ProceduralSoundEngine({
      contextFactory: () => ctx,
      maxVoices: 4,
      seed: 0x49005,
    });
    engine.unlock();
    ctx.markGraphInitialized();

    // Case 1: renderVoice (singleVoice asher_enrage, dur=280ms, throttle=220ms) re-entered mid-createOscillator by playBossPhaseChange(2)
    ctx.currentTime = 4.0;
    const case1Voice1SrcStart = ctx.allSources.length;
    expect(engine.playAsherEnrage()).toBe(true);
    const case1Voice1Srcs = ctx.allSources.slice(case1Voice1SrcStart);

    let case1Fired = false;
    let case1InnerPlayed = false;
    ctx.onCreateOscillatorCallback = () => {
      if (!case1Fired) {
        case1Fired = true;
        ctx.currentTime = 4.28;
        case1InnerPlayed = engine.playBossPhaseChange(2);
      }
    };

    ctx.currentTime = 4.25;
    expect(engine.playAsherEnrage()).toBe(true);
    expect(case1Fired).toBe(true);
    expect(case1InnerPlayed).toBe(true);
    ctx.onCreateOscillatorCallback = null;

    // Voice 1 must have been click-free preempted (5ms fade stop scheduled), leaving exactly 2 active voices
    for (const s of case1Voice1Srcs) {
      expect(s.stopCalls).toBeGreaterThanOrEqual(2);
    }
    const activeCase1 = inspectActiveVoiceRecords(engine);
    expect(activeCase1.length).toBe(2);
    const case1Boss = activeCase1.filter((r) => r.tag === 'boss_phase_change');
    const case1Asher = activeCase1.filter((r) => r.tag === 'asher_enrage');
    expect(case1Boss.length).toBe(1);
    expect(case1Asher.length).toBe(1);
    expect(case1Asher[0]!.priority).toBe(2);
    expect(case1Asher[0]!.startedAtSec).toBe(4.25);
    expect(inspectLastPlayedMs(engine).get('asher_enrage')).toBe(4250);
    expect(inspectLastPlayedMs(engine).get('boss_phase_change')).toBe(4280);

    ctx.triggerAllEnded();
    for (const s of case1Voice1Srcs) {
      expect(s.disconnectCount).toBeGreaterThanOrEqual(1);
    }
    assertPoolCompletelyClean(engine);

    // Case 2: playBossWarningHorn (singleVoice boss_warning, dur=1.05s, throttle=1000ms) re-entered mid-createOscillator by playKill(false)
    ctx.currentTime = 10.0;
    const case2Voice1SrcStart = ctx.allSources.length;
    expect(engine.playBossWarningHorn()).toBe(true);
    const case2Voice1Srcs = ctx.allSources.slice(case2Voice1SrcStart);

    let case2Fired = false;
    let case2InnerPlayed = false;
    ctx.onCreateOscillatorCallback = () => {
      if (!case2Fired) {
        case2Fired = true;
        ctx.currentTime = 11.05;
        case2InnerPlayed = engine.playKill(false);
      }
    };

    ctx.currentTime = 11.02;
    expect(engine.playBossWarningHorn()).toBe(true);
    expect(case2Fired).toBe(true);
    expect(case2InnerPlayed).toBe(true);
    ctx.onCreateOscillatorCallback = null;

    for (const s of case2Voice1Srcs) {
      expect(s.stopCalls).toBeGreaterThanOrEqual(2);
    }
    const activeCase2 = inspectActiveVoiceRecords(engine);
    expect(activeCase2.length).toBe(2);
    const case2Warn = activeCase2.filter((r) => r.tag === 'boss_warning');
    const case2Kill = activeCase2.filter((r) => r.tag === 'kill:normal');
    expect(case2Warn.length).toBe(1);
    expect(case2Kill.length).toBe(1);
    expect(case2Warn[0]!.priority).toBe(4);
    expect(case2Warn[0]!.startedAtSec).toBe(11.02);
    expect(case2Kill[0]!.priority).toBe(2);
    expect(case2Kill[0]!.startedAtSec).toBe(11.05);
    expect(inspectLastPlayedMs(engine).get('boss_warning')).toBe(11020);
    expect(inspectLastPlayedMs(engine).get('kill:normal')).toBe(11050);

    ctx.triggerAllEnded();
    for (const s of case2Voice1Srcs) {
      expect(s.disconnectCount).toBeGreaterThanOrEqual(1);
    }
    assertPoolCompletelyClean(engine);

    // Case 3: playBossSpawn (singleVoice boss_spawn, dur=1.67s, throttle=0ms) re-entered mid-createOscillator by playKill(false)
    ctx.currentTime = 20.0;
    const case3Voice1SrcStart = ctx.allSources.length;
    expect(engine.playBossSpawn()).toBe(true);
    const case3Voice1Srcs = ctx.allSources.slice(case3Voice1SrcStart);

    let case3Fired = false;
    let case3InnerPlayed = false;
    ctx.onCreateOscillatorCallback = () => {
      if (!case3Fired) {
        case3Fired = true;
        ctx.currentTime = 21.55;
        case3InnerPlayed = engine.playKill(false);
      }
    };

    ctx.currentTime = 21.2;
    expect(engine.playBossSpawn()).toBe(true);
    expect(case3Fired).toBe(true);
    expect(case3InnerPlayed).toBe(true);
    ctx.onCreateOscillatorCallback = null;

    for (const s of case3Voice1Srcs) {
      expect(s.stopCalls).toBeGreaterThanOrEqual(2);
    }
    const activeCase3 = inspectActiveVoiceRecords(engine);
    expect(activeCase3.length).toBe(2);
    const case3Spawn = activeCase3.filter((r) => r.tag === 'boss_spawn');
    const case3Kill = activeCase3.filter((r) => r.tag === 'kill:normal');
    expect(case3Spawn.length).toBe(1);
    expect(case3Kill.length).toBe(1);
    expect(case3Spawn[0]!.priority).toBe(4);
    expect(case3Spawn[0]!.startedAtSec).toBe(21.2);
    expect(case3Kill[0]!.priority).toBe(2);
    expect(case3Kill[0]!.startedAtSec).toBe(21.55);
    expect(inspectLastPlayedMs(engine).get('kill:normal')).toBe(21550);

    ctx.triggerAllEnded();
    for (const s of case3Voice1Srcs) {
      expect(s.disconnectCount).toBeGreaterThanOrEqual(1);
    }
    expect(engine.getTelemetry().activeVoices).toBe(0);
    assertPoolCompletelyClean(engine);
    engine.dispose();
  });
});
