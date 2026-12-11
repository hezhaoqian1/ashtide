import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BOSS_ABILITY_COOLDOWN_MS,
  MAX_VOICES,
  ProceduralSoundEngine,
} from '../src/audio/soundEngine.ts';
import type {
  AudioBufferLike,
  AudioBufferSourceNodeLike,
  AudioContextLike,
  AudioContextStateLike,
  AudioNodeLike,
  AudioParamLike,
  BiquadFilterNodeLike,
  DynamicsCompressorNodeLike,
  GainNodeLike,
  OscillatorNodeLike,
} from '../src/audio/types.ts';
import type { BossAbilityKind, BossAbilityPhase, SimEvent } from '../src/sim/types.ts';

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
  private lastScheduledTime: number | null = null;
  private readonly onViolation?: ((msg: string) => void) | undefined;

  constructor(initial: number, onViolation?: (msg: string) => void) {
    this.value = initial;
    this.lastScheduledValue = initial;
    this.onViolation = onViolation;
  }

  setValueAtTime(v: number, t: number): void {
    if (!Number.isFinite(v) || !Number.isFinite(t) || t < 0) {
      const msg = `setValueAtTime requires finite args and time >= 0, got (${v}, ${t})`;
      this.onViolation?.(msg);
      throw new RangeError(msg);
    }
    this.value = v;
    this.lastScheduledValue = v;
    this.lastScheduledTime = t;
    this.ops.push({ op: 'set', value: v, time: t });
  }

  linearRampToValueAtTime(v: number, t: number): void {
    if (!Number.isFinite(v) || !Number.isFinite(t) || t < 0) {
      const msg = `linearRampToValueAtTime requires finite args and time >= 0, got (${v}, ${t})`;
      this.onViolation?.(msg);
      throw new RangeError(msg);
    }
    if (this.lastScheduledTime !== null && t < this.lastScheduledTime) {
      const msg = `linearRampToValueAtTime time (${t}) < lastScheduledTime (${this.lastScheduledTime})`;
      this.onViolation?.(msg);
      throw new RangeError(msg);
    }
    this.value = v;
    this.lastScheduledValue = v;
    this.lastScheduledTime = t;
    this.ops.push({ op: 'lin', value: v, time: t });
  }

  exponentialRampToValueAtTime(v: number, t: number): void {
    if (!Number.isFinite(v) || v < 0.0001) {
      const msg = `exponentialRampToValueAtTime target must be >= 0.0001, got ${v}`;
      this.onViolation?.(msg);
      throw new RangeError(msg);
    }
    if (!Number.isFinite(this.lastScheduledValue) || this.lastScheduledValue <= 0) {
      const msg = `exponentialRampToValueAtTime start must be > 0, got ${this.lastScheduledValue}`;
      this.onViolation?.(msg);
      throw new RangeError(msg);
    }
    if (!Number.isFinite(t) || t < 0) {
      const msg = `exponentialRampToValueAtTime time must be >= 0, got ${t}`;
      this.onViolation?.(msg);
      throw new RangeError(msg);
    }
    if (this.lastScheduledTime !== null && t <= this.lastScheduledTime) {
      const msg = `exponentialRampToValueAtTime time (${t}) must be > lastScheduledTime (${this.lastScheduledTime})`;
      this.onViolation?.(msg);
      throw new RangeError(msg);
    }
    this.value = v;
    this.lastScheduledValue = v;
    this.lastScheduledTime = t;
    this.ops.push({ op: 'exp', value: v, time: t });
  }

  cancelScheduledValues(t: number): void {
    if (!Number.isFinite(t) || t < 0) {
      const msg = `cancelScheduledValues time must be >= 0, got ${t}`;
      this.onViolation?.(msg);
      throw new RangeError(msg);
    }
    this.lastScheduledTime = null;
    this.ops.push({ op: 'cancel', value: 0, time: t });
  }
}

class CaptureAudioNode implements AudioNodeLike {
  readonly connections: AudioNodeLike[] = [];
  disconnectCount = 0;

  connect(dest: AudioNodeLike): AudioNodeLike {
    this.connections.push(dest);
    return dest;
  }

  disconnect(): void {
    this.disconnectCount += 1;
  }
}

class CaptureGainNode extends CaptureAudioNode implements GainNodeLike {
  readonly gain: CaptureAudioParam;

  constructor(onViolation?: (msg: string) => void) {
    super();
    this.gain = new CaptureAudioParam(1, onViolation);
  }
}

class CaptureBiquadFilterNode extends CaptureAudioNode implements BiquadFilterNodeLike {
  type: BiquadFilterType = 'lowpass';
  readonly frequency: CaptureAudioParam;
  readonly Q: CaptureAudioParam;

  constructor(onViolation?: (msg: string) => void) {
    super();
    this.frequency = new CaptureAudioParam(350, onViolation);
    this.Q = new CaptureAudioParam(1, onViolation);
  }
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
  triggerEnded(): void;
}

class CaptureOscillatorNode
  extends CaptureAudioNode
  implements OscillatorNodeLike, TriggerableCaptureSource
{
  type: OscillatorType = 'sine';
  readonly frequency: CaptureAudioParam;
  onended: (() => unknown) | null = null;
  startedAt: number | null = null;
  stoppedAt: number | null = null;
  private endedFired = false;

  private readonly onViolation?: ((msg: string) => void) | undefined;

  constructor(onViolation?: (msg: string) => void) {
    super();
    this.onViolation = onViolation;
    this.frequency = new CaptureAudioParam(440, onViolation);
  }

  start(when = 0): void {
    if (this.startedAt !== null) {
      const msg = 'OscillatorNode.start() cannot be called more than once';
      this.onViolation?.(msg);
      throw new Error(msg);
    }
    if (!Number.isFinite(when) || when < 0) {
      const msg = `OscillatorNode.start requires finite when >= 0, got ${when}`;
      this.onViolation?.(msg);
      throw new RangeError(msg);
    }
    this.startedAt = when;
  }

  stop(when?: number): void {
    if (this.startedAt === null) {
      const msg = 'OscillatorNode.stop() called before start()';
      this.onViolation?.(msg);
      throw new Error(msg);
    }
    if (when !== undefined) {
      if (!Number.isFinite(when) || when < 0) {
        const msg = `OscillatorNode.stop requires finite when >= 0, got ${when}`;
        this.onViolation?.(msg);
        throw new RangeError(msg);
      }
      if (when < this.startedAt) {
        const msg = `OscillatorNode.stop (${when}) cannot precede start (${this.startedAt})`;
        this.onViolation?.(msg);
        throw new RangeError(msg);
      }
      this.stoppedAt = when;
    } else {
      this.stoppedAt = this.startedAt;
    }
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

class CaptureBufferSourceNode
  extends CaptureAudioNode
  implements AudioBufferSourceNodeLike, TriggerableCaptureSource
{
  buffer: AudioBufferLike | null = null;
  loop = false;
  onended: (() => unknown) | null = null;
  startedAt: number | null = null;
  startedOffset: number | undefined = undefined;
  stoppedAt: number | null = null;
  private endedFired = false;
  private readonly onViolation?: ((msg: string) => void) | undefined;

  constructor(onViolation?: (msg: string) => void) {
    super();
    this.onViolation = onViolation;
  }

  start(when = 0, offset?: number): void {
    if (this.startedAt !== null) {
      const msg = 'AudioBufferSourceNode.start() cannot be called more than once';
      this.onViolation?.(msg);
      throw new Error(msg);
    }
    if (!Number.isFinite(when) || when < 0) {
      const msg = `AudioBufferSourceNode.start requires finite when >= 0, got ${when}`;
      this.onViolation?.(msg);
      throw new RangeError(msg);
    }
    if (offset !== undefined) {
      if (!Number.isFinite(offset) || offset < 0) {
        const msg = `AudioBufferSourceNode.start requires finite offset >= 0, got ${offset}`;
        this.onViolation?.(msg);
        throw new RangeError(msg);
      }
      if (this.buffer !== null && this.buffer.sampleRate > 0 && this.buffer.length > 0) {
        const durationSec = this.buffer.length / this.buffer.sampleRate;
        if (offset >= durationSec) {
          const msg = `AudioBufferSourceNode.start offset (${offset}) >= bufferDuration (${durationSec})`;
          this.onViolation?.(msg);
          throw new RangeError(msg);
        }
      }
    }
    this.startedAt = when;
    this.startedOffset = offset;
  }

  stop(when?: number): void {
    if (this.startedAt === null) {
      const msg = 'AudioBufferSourceNode.stop() called before start()';
      this.onViolation?.(msg);
      throw new Error(msg);
    }
    if (when !== undefined) {
      if (!Number.isFinite(when) || when < 0) {
        const msg = `AudioBufferSourceNode.stop requires finite when >= 0, got ${when}`;
        this.onViolation?.(msg);
        throw new RangeError(msg);
      }
      if (when < this.startedAt) {
        const msg = `AudioBufferSourceNode.stop (${when}) cannot precede start (${this.startedAt})`;
        this.onViolation?.(msg);
        throw new RangeError(msg);
      }
      this.stoppedAt = when;
    } else {
      this.stoppedAt = this.startedAt;
    }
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
  readonly paramViolations: string[] = [];
  private readonly onViolation: (msg: string) => void;

  constructor(sampleRate = 44100) {
    this.sampleRate = sampleRate;
    this.onViolation = (msg: string) => {
      this.paramViolations.push(msg);
    };
  }

  markGraphInitialized(): void {
    this.allVoiceNodes.length = 0;
  }

  triggerAllEnded(): void {
    for (let i = 0; i < this.allSources.length; i += 1) {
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

  createOscillator(): CaptureOscillatorNode {
    const n = new CaptureOscillatorNode(this.onViolation);
    this.oscs.push(n);
    this.allSources.push(n);
    this.allVoiceNodes.push(n);
    return n;
  }

  createGain(): CaptureGainNode {
    const n = new CaptureGainNode(this.onViolation);
    this.allVoiceNodes.push(n);
    return n;
  }

  createBiquadFilter(): CaptureBiquadFilterNode {
    const n = new CaptureBiquadFilterNode(this.onViolation);
    this.allVoiceNodes.push(n);
    return n;
  }

  createBuffer(_ch: number, len: number, sr: number): CaptureAudioBuffer {
    const kind: 'white' | 'pink' = this.createdBuffers.length === 0 ? 'white' : 'pink';
    const b = new CaptureAudioBuffer(len, sr, kind);
    this.createdBuffers.push(b);
    return b;
  }

  createBufferSource(): CaptureBufferSourceNode {
    const n = new CaptureBufferSourceNode(this.onViolation);
    this.bufs.push(n);
    this.allSources.push(n);
    this.allVoiceNodes.push(n);
    return n;
  }

  createDynamicsCompressor(): CaptureCompressorNode {
    return new CaptureCompressorNode();
  }
}

interface FilterSnapshot {
  readonly type: BiquadFilterType;
  readonly qOps: readonly CapturedParamOp[];
  readonly freqOps: readonly CapturedParamOp[];
}

interface OscSnapshot {
  readonly type: OscillatorType;
  readonly startedAt: number | null;
  readonly stoppedAt: number | null;
  readonly freqOps: readonly CapturedParamOp[];
  readonly filter: FilterSnapshot | null;
  readonly gainOps: readonly CapturedParamOp[] | null;
}

interface NoiseSnapshot {
  readonly color: 'white' | 'pink' | null;
  readonly loop: boolean;
  readonly startedAt: number | null;
  readonly startedOffset: number | undefined;
  readonly stoppedAt: number | null;
  readonly filter: FilterSnapshot | null;
  readonly gainOps: readonly CapturedParamOp[] | null;
}

interface VoiceSnapshot {
  readonly played: boolean;
  readonly oscs: readonly OscSnapshot[];
  readonly noises: readonly NoiseSnapshot[];
}

function snapFilter(node: CaptureAudioNode): FilterSnapshot | null {
  const first = node.connections[0];
  if (first instanceof CaptureBiquadFilterNode) {
    return {
      type: first.type,
      qOps: first.Q.ops,
      freqOps: first.frequency.ops,
    };
  }
  return null;
}

function snapGain(node: CaptureAudioNode): readonly CapturedParamOp[] | null {
  const first = node.connections[0];
  if (first instanceof CaptureGainNode) {
    return first.gain.ops;
  }
  if (first instanceof CaptureBiquadFilterNode) {
    const next = first.connections[0];
    if (next instanceof CaptureGainNode) {
      return next.gain.ops;
    }
  }
  return null;
}

function sliceVoiceSnapshot(
  ctx: CaptureAudioContext,
  played: boolean,
  oscStart: number,
  bufStart: number,
): VoiceSnapshot {
  return {
    played,
    oscs: ctx.oscs.slice(oscStart).map((o) => ({
      type: o.type,
      startedAt: o.startedAt,
      stoppedAt: o.stoppedAt,
      freqOps: o.frequency.ops,
      filter: snapFilter(o),
      gainOps: snapGain(o),
    })),
    noises: ctx.bufs.slice(bufStart).map((b) => ({
      color: b.buffer instanceof CaptureAudioBuffer ? b.buffer.kind : null,
      loop: b.loop,
      startedAt: b.startedAt,
      startedOffset: b.startedOffset,
      stoppedAt: b.stoppedAt,
      filter: snapFilter(b),
      gainOps: snapGain(b),
    })),
  };
}

function captureIsolated(fn: (engine: ProceduralSoundEngine) => boolean): {
  readonly snap: VoiceSnapshot;
  readonly tag: string | null;
  readonly priority: number | null;
  readonly violations: readonly string[];
} {
  const ctx = new CaptureAudioContext(44100);
  const engine = new ProceduralSoundEngine({
    contextFactory: () => ctx,
    seed: 0x44101,
  });
  engine.unlock();
  const played = fn(engine);
  const snap = sliceVoiceSnapshot(ctx, played, 0, 0);
  const internal = engine as unknown as {
    activeVoiceHandles: Array<{ tag: string; priority: number }>;
  };
  const tag = internal.activeVoiceHandles[0]?.tag ?? null;
  const priority = internal.activeVoiceHandles[0]?.priority ?? null;
  const violations = ctx.paramViolations.slice();
  engine.dispose();
  return { snap, tag, priority, violations };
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

// Pre-refactor bit-exact SHA-256 golden checksums captured from unmodified src/audio/soundEngine.ts @ a535bd7
const GOLDEN_ISOLATED_DIGESTS: Readonly<
  Record<
    string,
    {
      readonly sha256: string;
      readonly oscs: number;
      readonly noises: number;
      readonly tag: string;
      readonly priority: number;
    }
  >
> = {
  'playBossDeathExplosion:default': {
    sha256: '2a9465553172b5c5ed15af135ae03718fce37700d17b33538d57cb6416914637',
    oscs: 6,
    noises: 3,
    tag: 'kill:boss',
    priority: 4,
  },
  'playBossDeathExplosion:ironspine_horn': {
    sha256: '2a9465553172b5c5ed15af135ae03718fce37700d17b33538d57cb6416914637',
    oscs: 6,
    noises: 3,
    tag: 'kill:boss',
    priority: 4,
  },
  'playBossDeathExplosion:molten_siren': {
    sha256: '272df6bb0050cc0e663f74886bae05c8d6dbab33e478a13fb629df3c09d28c03',
    oscs: 6,
    noises: 3,
    tag: 'kill:boss',
    priority: 4,
  },
  'playBossDeathExplosion:abyss_drone': {
    sha256: 'f1e6e78896dd36e29be3922ff969d304b16dc0cc305cba7a0395b5e2797c9ef8',
    oscs: 6,
    noises: 3,
    tag: 'kill:boss',
    priority: 4,
  },
  'playBossDeathExplosion:finale_brass_choir': {
    sha256: 'b3add2ca9f9f07875d7b0c49efcb109eab271b1b957f6fe57dc3cd1463870941',
    oscs: 6,
    noises: 3,
    tag: 'kill:boss',
    priority: 4,
  },
  playBossClimaxDeath: {
    sha256: '2127279034b0eb36524a269331b8417044ed53d1a423b67833b2d82a86bb7fcb',
    oscs: 9,
    noises: 4,
    tag: 'kill:boss',
    priority: 4,
  },
  'playBossPhaseChange:default': {
    sha256: '0762ace8fade67a5297a3039a3e022b2eb72fe7cf9d0fd03c74fad7b249d8844',
    oscs: 4,
    noises: 2,
    tag: 'boss_phase_change',
    priority: 4,
  },
  'playBossPhaseChange:form2:ironspine_horn': {
    sha256: '0762ace8fade67a5297a3039a3e022b2eb72fe7cf9d0fd03c74fad7b249d8844',
    oscs: 4,
    noises: 2,
    tag: 'boss_phase_change',
    priority: 4,
  },
  'playBossPhaseChange:form2:molten_siren': {
    sha256: '7fdef55515fa9eab1eea0351525514dd5c3d4dec6861b033940bf4dbf1dae262',
    oscs: 4,
    noises: 2,
    tag: 'boss_phase_change',
    priority: 4,
  },
  'playBossPhaseChange:form2:abyss_drone': {
    sha256: 'b3e3cfd997bbc0e6bb400b1783c28b9f93388153fe6eda2b7968d99f93d4fbb1',
    oscs: 4,
    noises: 2,
    tag: 'boss_phase_change',
    priority: 4,
  },
  'playBossPhaseChange:form2:finale_brass_choir': {
    sha256: 'f88dad1f060a26967ab21433b1f0fb8da62f9dd886c6d4cab91792cf41230393',
    oscs: 4,
    noises: 2,
    tag: 'boss_phase_change',
    priority: 4,
  },
  'playBossPhaseChange:form3:ironspine_horn': {
    sha256: 'b63ce5cbd42362314bd9263fad603cb3129e1863092965aca21b888befd4c7dc',
    oscs: 6,
    noises: 2,
    tag: 'boss_phase_change',
    priority: 4,
  },
  'playBossPhaseChange:form3:molten_siren': {
    sha256: '31e3392a5cfd7ef87b2b19605ef333f611d37de32e753b22685298dd884d141c',
    oscs: 6,
    noises: 2,
    tag: 'boss_phase_change',
    priority: 4,
  },
  'playBossPhaseChange:form3:abyss_drone': {
    sha256: '00dd58ff553a4dd118a4da8ba9fec73714db1124834ac77e8164518743bb728a',
    oscs: 6,
    noises: 2,
    tag: 'boss_phase_change',
    priority: 4,
  },
  'playBossPhaseChange:form3:finale_brass_choir': {
    sha256: '112f1316530de8e2132a625d81a21fb0bd3d4cf12dbf0624b720e6cceccac815',
    oscs: 6,
    noises: 2,
    tag: 'boss_phase_change',
    priority: 4,
  },
  'playBossAbility:heat_flare:telegraph': {
    sha256: '85d1052c2adcf296fa9c9804d0a43c76b87c45d7819dc11a6c7a557ae2b6cb68',
    oscs: 1,
    noises: 0,
    tag: 'boss_ability:heat_flare:telegraph',
    priority: 2,
  },
  'playBossAbility:heat_flare:trigger': {
    sha256: 'e7b3aa5ded7b9aa504a4d280c8c1a0c8bc49c651d1e94a20d3a40404388faced',
    oscs: 1,
    noises: 1,
    tag: 'boss_ability:heat_flare:trigger',
    priority: 3,
  },
  'playBossAbility:lunge_surge:telegraph': {
    sha256: '510442506a1142d0562d6298ba8b460ebbce52073c2dd25d2db6cfe320a640e3',
    oscs: 1,
    noises: 0,
    tag: 'boss_ability:lunge_surge:telegraph',
    priority: 2,
  },
  'playBossAbility:lunge_surge:trigger': {
    sha256: '40cf4f691a9369dc1a78ecb35effe1da3ad902e9bff4dcee801375162cd589c1',
    oscs: 1,
    noises: 1,
    tag: 'boss_ability:lunge_surge:trigger',
    priority: 3,
  },
  'playBossAbility:summon:telegraph': {
    sha256: 'fd0e2ddf6ce5ba52ac4b0ec62341fb872507bb11066317b5ba498a41e49af23c',
    oscs: 1,
    noises: 0,
    tag: 'boss_ability:summon:telegraph',
    priority: 2,
  },
  'playBossAbility:summon:trigger': {
    sha256: 'fd0e2ddf6ce5ba52ac4b0ec62341fb872507bb11066317b5ba498a41e49af23c',
    oscs: 1,
    noises: 0,
    tag: 'boss_ability:summon:trigger',
    priority: 3,
  },
  'playBossAbility:ranged_barrage:telegraph': {
    sha256: '5df34f145b54892d8f625bf1979f6bc5bb9b0e03078c2779aa1ea9af1f05766a',
    oscs: 3,
    noises: 1,
    tag: 'boss_ability:ranged_barrage:telegraph',
    priority: 2,
  },
  'playBossAbility:ranged_barrage:trigger': {
    sha256: '16971a1def57a5e75ad6a1566ba2366c385d133ee9f2d7338598192badd80d38',
    oscs: 3,
    noises: 3,
    tag: 'boss_ability:ranged_barrage:trigger',
    priority: 3,
  },
  'playBossAbility:shield_tether:telegraph': {
    sha256: 'e3e8e7c91c923b27260c8a50bd75edf0c7b23ee605a05563b0a58dbb362dd575',
    oscs: 2,
    noises: 0,
    tag: 'boss_ability:shield_tether:telegraph',
    priority: 2,
  },
  'playBossAbility:shield_tether:trigger': {
    sha256: '8ba3fcd738f4132043c3b290ce48977843295c6b5ceb4dba81e3b513f5c36baf',
    oscs: 4,
    noises: 1,
    tag: 'boss_ability:shield_tether:trigger',
    priority: 3,
  },
  'playBossAbility:charge_interrupt:telegraph': {
    sha256: '29ca533c77b756dc754522c6943ac40a4709b8e07e690cbc147691dc45b67c72',
    oscs: 2,
    noises: 1,
    tag: 'boss_ability:charge_interrupt:telegraph',
    priority: 2,
  },
  'playBossAbility:charge_interrupt:trigger': {
    sha256: '951fc0247b9946e8f9cab6f960c761f6cdda7e23230b693966eb15259fdf6479',
    oscs: 4,
    noises: 2,
    tag: 'boss:interrupt_stagger',
    priority: 3,
  },
  'playBossAbility:rule_override:telegraph': {
    sha256: 'f9776de12584dbd61a43c771cd17324da96d6ffad2f6136973e6410f2958788a',
    oscs: 4,
    noises: 1,
    tag: 'boss_ability:rule_override:telegraph',
    priority: 2,
  },
  'playBossAbility:rule_override:trigger:law1': {
    sha256: '97243ef8fac203d1b8f231339a067c9e61f6b8852ea11ee547ae3b8011de9481',
    oscs: 6,
    noises: 2,
    tag: 'boss_ability:rule_override:trigger',
    priority: 4,
  },
  'playBossAbility:rule_override:trigger:law2': {
    sha256: '2b69346043727693c04f2ffaca64babad60a0764127fca1be3523f44487ae4aa',
    oscs: 6,
    noises: 2,
    tag: 'boss_ability:rule_override:trigger',
    priority: 4,
  },
  'playBossAbility:rule_override:trigger:law3': {
    sha256: 'd59bd98beedaa2ad8638ca33c0f21dc963f41bea1aaecac4b685b828ed22d693',
    oscs: 6,
    noises: 2,
    tag: 'boss_ability:rule_override:trigger',
    priority: 4,
  },
  playTideChime: {
    sha256: '5d53d4fe7177d730cac9d405574c2db64354911b58fb678d09cd55bf2e1279d3',
    oscs: 2,
    noises: 0,
    tag: 'tide_chime',
    priority: 2,
  },
};

const GOLDEN_INTERLEAVED_FULL_SHA256 =
  '1a4d7f89f46ee95050029b78d7ae3465fdaf9ad7cd8a31171b6b4f1f3a95acc1';

const GOLDEN_INTERLEAVED_STEP_DIGESTS: Readonly<Record<string, string>> = {
  climax_death: '49052a8305871ef1a4f51f76aa35c2bdaab011dea53f0db3e5396804664fbc56',
  tide_chime_after_climax: '25ad3c3db9e180640cac0bd587dbf651675dda639e911c626edc2b3033a2e3fd',
  boss_death_finale: 'c910f91900689a8c929fa5b9ed19ddac3c2097d76b838f60c1a2adbf6e31bd4d',
  ability_heat_flare_telegraph: '003718b20c4b5d14ecc50d2192ebf32bc40cedda45d701c289ee37f09b88e2b6',
  phase_form3_molten: '4525078ed19f6cf2b9c91e52f7ed428cc02e093118d121979bd16d702cc23043',
  phase_form2_abyss: '15bf47c2c8aaf72fc93611cf010bc74ed2f4c2f4b2997cf4ddab6bb60f0af08d',
  ability_rule_override_trigger_law3:
    'ed1e3c2b2afc5fccb72609f5f2a570ad3552c3a46c7d3539bd9aaefb93ebd1df',
  ability_ranged_barrage_trigger: 'bbfb73750e95e5d785c1d7499a458cb939e8fd5656da3e1d5a4c92b36752e652',
  ability_shield_tether_trigger: '0808bd500312f8856d6e19a2cf4cc894c221eecb2fd0336a4654f35a0dfc6ed3',
  ability_charge_interrupt_telegraph:
    '6239b44903e24d63ee87e26ab0383cc7a25cbd793d120812bcb98b5368509004',
  ability_charge_interrupt_trigger:
    '6d401630cdc5260bbb615ab355d5a5d3e042dccf604e29d6a91ea662b324f44a',
  ability_lunge_surge_trigger: '15cbfe99ebaf2673337e4157c2c51b09cbc44696c03821eea9ad9e773a8c184d',
  ability_summon_telegraph: 'e99e5a8478ecf264be66fc38df80a9d50a41fb50e482a4e3066f18fa45a6792a',
  ability_rule_override_telegraph:
    'e7d44d01418adf87f5e30022e8fe899a6a875155a5b2447fa21c31aa719c651f',
  ability_ranged_barrage_telegraph:
    '0be9d0eefc142a5089c5284bc8c22265d836d3b2992a9f04ed4f815284913b8d',
  ability_shield_tether_telegraph:
    '4fa1bb65f8aaebb4de2558cc316414b9f9f4f822b532f9b6eabe7f41d2e20bc3',
  ability_heat_flare_trigger: '2e268c820f146ccfdb1f5fdeddd11813c2a5be41a4c81c1d0a622d135d5f0339',
  boss_death_molten: 'b26c830efca1010cd42861ac7895fc6ceb6b5ddec16a6d8096c4d28c2b421e12',
  mortar_detonate_cross: '68ad194d53e704057d2510d7b3e7e5af3ddf7f18af55c0dd6aa070a0f16e1107',
  tide_chime_after_mortar: '93c0b85ab75cf5966b44f33880cbb2eeb2e2ced8abda7c6d925a73dbfa0bc68b',
};

const M4_1_TARGET_METHODS = [
  'playBossDeathExplosion(',
  'playBossClimaxDeath(',
  'playBossPhaseChange(',
  'playBossAbility(',
  'playTideChime(',
] as const;

const ALL_BOSS_ABILITY_KINDS: readonly BossAbilityKind[] = [
  'heat_flare',
  'lunge_surge',
  'summon',
  'ranged_barrage',
  'shield_tether',
  'charge_interrupt',
  'rule_override',
];

const ALL_BOSS_ABILITY_PHASES: readonly BossAbilityPhase[] = ['telegraph', 'trigger'];

const ALL_BOSS_PROFILES = [
  'ironspine_horn',
  'molten_siren',
  'abyss_drone',
  'finale_brass_choir',
] as const;

afterEach(() => {
  vi.restoreAllMocks();
});

describe('M4.1 Complete Zero-GC Scratch Pooling for Boss & Tide Cue Methods', () => {
  it('enforces ZERO inline renderVoice layer arrays, ZERO ToneLayerSpec[] literals, and ZERO boss_ability template strings anywhere in src/audio/soundEngine.ts', () => {
    const sourcePath = resolve(process.cwd(), 'src/audio/soundEngine.ts');
    const source = readFileSync(sourcePath, 'utf8');

    // 1. Global source check: ZERO inline array arguments passed to this.renderVoice(...) anywhere in soundEngine.ts
    expect(source).not.toMatch(/this\.renderVoice\s*\(\s*\[/);
    expect(source).not.toMatch(/this\.renderVoice\s*\([^)]*,\s*\[/);
    expect(source).not.toMatch(/\bconst\s+tones\s*:\s*ToneLayerSpec\[\]\s*=\s*\[/);
    expect(source).not.toMatch(/\b(?:ToneLayerSpec|NoiseLayerSpec)\[\]\s*=\s*\[/);

    // 2. Global source check: ZERO template string allocation for boss_ability throttle keys
    expect(source).not.toContain('`boss_ability:${');
    expect(source).not.toContain('`');
    expect(source).toContain('BOSS_ABILITY_THROTTLE_KEYS');

    // 3. Per-method check across all 5 M4.1 target methods
    const offending: string[] = [];
    for (const sig of M4_1_TARGET_METHODS) {
      const body = extractMethodBody(source, sig);
      expect(body, `${sig} must call this.renderVoice`).toContain('this.renderVoice(');
      if (
        /this\.renderVoice\s*\(\s*\[/.test(body) ||
        /this\.renderVoice\s*\([^)]*,\s*\[/.test(body) ||
        /\bToneLayerSpec\[\]\s*=\s*\[/.test(body) ||
        /\.push\s*\(\s*\{/.test(body) ||
        /\bfilter\s*:\s*\{/.test(body) ||
        body.includes('`')
      ) {
        offending.push(sig);
      }
    }
    expect(offending).toEqual([]);

    // 4. Verify expanded scratch pool capacities (9 tones / 4 noises)
    const setToneBody = extractMethodBody(source, 'private setScratchTone(');
    expect(setToneBody).toContain('0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8');
    const setToneFilterBody = extractMethodBody(source, 'private setScratchToneFilter(');
    expect(setToneFilterBody).toContain('0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8');
    const setNoiseBody = extractMethodBody(source, 'private setScratchNoise(');
    expect(setNoiseBody).toContain('0 | 1 | 2 | 3');

    // 5. Project hard invariants on src/audio/soundEngine.ts
    expect(source).not.toMatch(/\bany\b/);
    expect(source).not.toMatch(/@ts-ignore|eslint-disable|console\.log|Math\.random|setTargetAtTime/);
    expect(source).not.toMatch(/\bfor\s*\([^)]*\bof\b/);
    expect(source).not.toMatch(/(?:^|[^a-z])waves?(?:[^a-z]|$)|\bzombies?\b|僵尸|丧尸/i);
    expect(source).not.toMatch(/\b[wW]aves?(?!Shaper)[A-Z0-9_]|[a-z](?<!Periodic)Waves?(?!Shaper)(?![a-z])/);
  });

  it('preserves 100% bit-exact SHA-256 acoustic parity, osc/noise counts, voice tags, and priorities across all 32 isolated Boss & Tide cue variants', async () => {
    const cases: ReadonlyArray<{
      readonly key: string;
      readonly run: (e: ProceduralSoundEngine) => boolean;
    }> = [
      { key: 'playBossDeathExplosion:default', run: (e) => e.playBossDeathExplosion() },
      {
        key: 'playBossDeathExplosion:ironspine_horn',
        run: (e) => e.playBossDeathExplosion('ironspine_horn'),
      },
      {
        key: 'playBossDeathExplosion:molten_siren',
        run: (e) => e.playBossDeathExplosion('molten_siren'),
      },
      {
        key: 'playBossDeathExplosion:abyss_drone',
        run: (e) => e.playBossDeathExplosion('abyss_drone'),
      },
      {
        key: 'playBossDeathExplosion:finale_brass_choir',
        run: (e) => e.playBossDeathExplosion('finale_brass_choir'),
      },
      { key: 'playBossClimaxDeath', run: (e) => e.playBossClimaxDeath() },
      { key: 'playBossPhaseChange:default', run: (e) => e.playBossPhaseChange() },
      {
        key: 'playBossPhaseChange:form2:ironspine_horn',
        run: (e) => e.playBossPhaseChange(2, 'ironspine_horn'),
      },
      {
        key: 'playBossPhaseChange:form2:molten_siren',
        run: (e) => e.playBossPhaseChange(2, 'molten_siren'),
      },
      {
        key: 'playBossPhaseChange:form2:abyss_drone',
        run: (e) => e.playBossPhaseChange(2, 'abyss_drone'),
      },
      {
        key: 'playBossPhaseChange:form2:finale_brass_choir',
        run: (e) => e.playBossPhaseChange(2, 'finale_brass_choir'),
      },
      {
        key: 'playBossPhaseChange:form3:ironspine_horn',
        run: (e) => e.playBossPhaseChange(3, 'ironspine_horn'),
      },
      {
        key: 'playBossPhaseChange:form3:molten_siren',
        run: (e) => e.playBossPhaseChange(3, 'molten_siren'),
      },
      {
        key: 'playBossPhaseChange:form3:abyss_drone',
        run: (e) => e.playBossPhaseChange(3, 'abyss_drone'),
      },
      {
        key: 'playBossPhaseChange:form3:finale_brass_choir',
        run: (e) => e.playBossPhaseChange(3, 'finale_brass_choir'),
      },
      {
        key: 'playBossAbility:heat_flare:telegraph',
        run: (e) => e.playBossAbility('heat_flare', 'telegraph'),
      },
      {
        key: 'playBossAbility:heat_flare:trigger',
        run: (e) => e.playBossAbility('heat_flare', 'trigger'),
      },
      {
        key: 'playBossAbility:lunge_surge:telegraph',
        run: (e) => e.playBossAbility('lunge_surge', 'telegraph'),
      },
      {
        key: 'playBossAbility:lunge_surge:trigger',
        run: (e) => e.playBossAbility('lunge_surge', 'trigger'),
      },
      {
        key: 'playBossAbility:summon:telegraph',
        run: (e) => e.playBossAbility('summon', 'telegraph'),
      },
      {
        key: 'playBossAbility:summon:trigger',
        run: (e) => e.playBossAbility('summon', 'trigger'),
      },
      {
        key: 'playBossAbility:ranged_barrage:telegraph',
        run: (e) => e.playBossAbility('ranged_barrage', 'telegraph'),
      },
      {
        key: 'playBossAbility:ranged_barrage:trigger',
        run: (e) => e.playBossAbility('ranged_barrage', 'trigger'),
      },
      {
        key: 'playBossAbility:shield_tether:telegraph',
        run: (e) => e.playBossAbility('shield_tether', 'telegraph'),
      },
      {
        key: 'playBossAbility:shield_tether:trigger',
        run: (e) => e.playBossAbility('shield_tether', 'trigger'),
      },
      {
        key: 'playBossAbility:charge_interrupt:telegraph',
        run: (e) => e.playBossAbility('charge_interrupt', 'telegraph'),
      },
      {
        key: 'playBossAbility:charge_interrupt:trigger',
        run: (e) => e.playBossAbility('charge_interrupt', 'trigger'),
      },
      {
        key: 'playBossAbility:rule_override:telegraph',
        run: (e) => e.playBossAbility('rule_override', 'telegraph'),
      },
      {
        key: 'playBossAbility:rule_override:trigger:law1',
        run: (e) => e.playBossAbility('rule_override', 'trigger', 1),
      },
      {
        key: 'playBossAbility:rule_override:trigger:law2',
        run: (e) => e.playBossAbility('rule_override', 'trigger', 2),
      },
      {
        key: 'playBossAbility:rule_override:trigger:law3',
        run: (e) => e.playBossAbility('rule_override', 'trigger', 3),
      },
      { key: 'playTideChime', run: (e) => e.playTideChime() },
    ];

    expect(cases.length).toBe(32);

    for (const c of cases) {
      const golden = GOLDEN_ISOLATED_DIGESTS[c.key];
      expect(golden, `Missing golden entry for ${c.key}`).toBeDefined();
      const { snap, tag, priority, violations } = captureIsolated(c.run);
      expect(violations, `${c.key} AudioParam iron law violations`).toEqual([]);
      expect(snap.played, `${c.key} must play`).toBe(true);
      expect(snap.oscs.length, `${c.key} osc count`).toBe(golden!.oscs);
      expect(snap.noises.length, `${c.key} noise count`).toBe(golden!.noises);
      expect(tag, `${c.key} voice tag`).toBe(golden!.tag);
      expect(priority, `${c.key} voice priority`).toBe(golden!.priority);
      expect(await sha256Json(snap), `${c.key} bit-exact SHA-256`).toBe(golden!.sha256);
    }
  });

  it('guarantees zero stale scratch leakage and 100% bit-exact parity across a 20-step interleaved high-slot Boss + Tide + Mortar sequence', async () => {
    const ctx = new CaptureAudioContext(44100);
    const engine = new ProceduralSoundEngine({
      contextFactory: () => ctx,
      maxVoices: 64,
      seed: 0x44199,
    });
    engine.unlock();
    ctx.markGraphInitialized();

    const steps: ReadonlyArray<{ readonly label: string; readonly run: () => boolean }> = [
      { label: 'climax_death', run: () => engine.playBossClimaxDeath() },
      { label: 'tide_chime_after_climax', run: () => engine.playTideChime() },
      { label: 'boss_death_finale', run: () => engine.playBossDeathExplosion('finale_brass_choir') },
      {
        label: 'ability_heat_flare_telegraph',
        run: () => engine.playBossAbility('heat_flare', 'telegraph'),
      },
      { label: 'phase_form3_molten', run: () => engine.playBossPhaseChange(3, 'molten_siren') },
      { label: 'phase_form2_abyss', run: () => engine.playBossPhaseChange(2, 'abyss_drone') },
      {
        label: 'ability_rule_override_trigger_law3',
        run: () => engine.playBossAbility('rule_override', 'trigger', 3),
      },
      {
        label: 'ability_ranged_barrage_trigger',
        run: () => engine.playBossAbility('ranged_barrage', 'trigger'),
      },
      {
        label: 'ability_shield_tether_trigger',
        run: () => engine.playBossAbility('shield_tether', 'trigger'),
      },
      {
        label: 'ability_charge_interrupt_telegraph',
        run: () => engine.playBossAbility('charge_interrupt', 'telegraph'),
      },
      {
        label: 'ability_charge_interrupt_trigger',
        run: () => engine.playBossAbility('charge_interrupt', 'trigger'),
      },
      {
        label: 'ability_lunge_surge_trigger',
        run: () => engine.playBossAbility('lunge_surge', 'trigger'),
      },
      {
        label: 'ability_summon_telegraph',
        run: () => engine.playBossAbility('summon', 'telegraph'),
      },
      {
        label: 'ability_rule_override_telegraph',
        run: () => engine.playBossAbility('rule_override', 'telegraph'),
      },
      {
        label: 'ability_ranged_barrage_telegraph',
        run: () => engine.playBossAbility('ranged_barrage', 'telegraph'),
      },
      {
        label: 'ability_shield_tether_telegraph',
        run: () => engine.playBossAbility('shield_tether', 'telegraph'),
      },
      {
        label: 'ability_heat_flare_trigger',
        run: () => engine.playBossAbility('heat_flare', 'trigger'),
      },
      { label: 'boss_death_molten', run: () => engine.playBossDeathExplosion('molten_siren') },
      { label: 'mortar_detonate_cross', run: () => engine.playMortarDetonate(95) },
      { label: 'tide_chime_after_mortar', run: () => engine.playTideChime() },
    ];

    const captured: Record<string, VoiceSnapshot> = {};
    for (const step of steps) {
      ctx.currentTime += 2.0;
      const oscStart = ctx.oscs.length;
      const bufStart = ctx.bufs.length;
      const played = step.run();
      const snap = sliceVoiceSnapshot(ctx, played, oscStart, bufStart);
      captured[step.label] = snap;

      expect(snap.played, `interleaved step ${step.label} must play`).toBe(true);
      expect(await sha256Json(snap), `interleaved step ${step.label} bit-exact digest`).toBe(
        GOLDEN_INTERLEAVED_STEP_DIGESTS[step.label],
      );
    }

    expect(ctx.paramViolations).toEqual([]);
    expect(await sha256Json(captured)).toBe(GOLDEN_INTERLEAVED_FULL_SHA256);

    // Targeted anti-leakage checks across max-slot (9-tone / 4-noise) -> minimal-slot transitions:
    // 1. tide_chime immediately after 9-tone / 4-noise playBossClimaxDeath
    const tideAfterClimax = captured['tide_chime_after_climax']!;
    expect(tideAfterClimax.oscs.length).toBe(2);
    expect(tideAfterClimax.noises.length).toBe(0);
    expect(tideAfterClimax.oscs.map((o) => o.filter !== null)).toEqual([false, false]);
    expect(tideAfterClimax.oscs[0]!.freqOps.length).toBe(1);
    expect(tideAfterClimax.oscs[1]!.freqOps.length).toBe(1);
    expect(tideAfterClimax.oscs[0]!.startedAt).toBe(tideAfterClimax.oscs[1]!.startedAt);

    // 2. phase_form2_abyss immediately after 6-tone Form 3 phase_form3_molten
    const form2AfterForm3 = captured['phase_form2_abyss']!;
    expect(form2AfterForm3.oscs.length).toBe(4);
    expect(form2AfterForm3.noises.length).toBe(2);

    // 3. shield_tether:trigger immediately after 3-noise ranged_barrage:trigger
    const tetherAfterBarrage = captured['ability_shield_tether_trigger']!;
    expect(tetherAfterBarrage.oscs.length).toBe(4);
    expect(tetherAfterBarrage.noises.length).toBe(1);
    expect(tetherAfterBarrage.noises[0]!.filter!.type).toBe('highpass');
    expect(tetherAfterBarrage.noises[0]!.filter!.freqOps.length).toBe(1);

    // 4. charge_interrupt:trigger immediately after charge_interrupt:telegraph (midHz-filtered tone 0)
    const interruptAfterTelegraph = captured['ability_charge_interrupt_trigger']!;
    expect(interruptAfterTelegraph.oscs[0]!.filter).toBeNull();

    // 5. lunge_surge:trigger immediately after charge_interrupt:trigger
    const lungeAfterInterrupt = captured['ability_lunge_surge_trigger']!;
    expect(lungeAfterInterrupt.oscs.length).toBe(1);
    expect(lungeAfterInterrupt.noises.length).toBe(1);
    expect(lungeAfterInterrupt.noises[0]!.color).toBe('pink');
    expect(lungeAfterInterrupt.noises[0]!.filter!.type).toBe('lowpass');
    expect(lungeAfterInterrupt.noises[0]!.filter!.freqOps.length).toBe(1);

    // 6. summon:telegraph immediately after lunge_surge:trigger
    const summonAfterLunge = captured['ability_summon_telegraph']!;
    expect(summonAfterLunge.oscs.length).toBe(1);
    expect(summonAfterLunge.oscs[0]!.filter).toBeNull();
    expect(summonAfterLunge.noises.length).toBe(0);

    ctx.triggerAllEnded();
    expect(engine.getTelemetry().activeVoices).toBe(0);
    for (const node of ctx.allVoiceNodes) {
      expect(node.disconnectCount).toBeGreaterThanOrEqual(1);
    }
    engine.dispose();
  });

  it('uses exact static boss_ability throttle keys with independent telegraph/trigger cooldowns and guards invalid inputs safely', () => {
    const ctx = new CaptureAudioContext(44100);
    const engine = new ProceduralSoundEngine({
      contextFactory: () => ctx,
      maxVoices: 32,
      seed: 0x44155,
    });
    engine.unlock();
    ctx.currentTime = 1.0;

    const internal = engine as unknown as {
      lastPlayedMs: Map<string, number>;
      preparedSlotScratch: { preemptCandidate: unknown };
    };

    for (const kind of ALL_BOSS_ABILITY_KINDS) {
      for (const phase of ALL_BOSS_ABILITY_PHASES) {
        const expectedKey =
          kind === 'charge_interrupt' && phase === 'trigger'
            ? 'boss:interrupt_stagger'
            : `boss_ability:${kind}:${phase}`;
        const cooldownMs = BOSS_ABILITY_COOLDOWN_MS[kind][phase];

        expect(engine.playBossAbility(kind, phase)).toBe(true);
        expect(internal.lastPlayedMs.has(expectedKey)).toBe(true);

        // Immediately repeating within cooldown must throttle
        ctx.currentTime += (cooldownMs * 0.5) / 1000;
        expect(engine.playBossAbility(kind, phase)).toBe(false);

        // Advancing past cooldown allows replay cleanly
        ctx.currentTime += (cooldownMs * 0.6) / 1000;
        expect(engine.playBossAbility(kind, phase)).toBe(true);
      }
    }

    // Invalid inputs return false without corrupting scratch state
    expect(
      engine.playBossAbility('unknown_ability' as unknown as BossAbilityKind, 'telegraph'),
    ).toBe(false);
    expect(engine.playBossAbility('heat_flare', 'invalid' as unknown as BossAbilityPhase)).toBe(
      false,
    );
    expect(internal.preparedSlotScratch.preemptCandidate).toBeNull();

    ctx.triggerAllEnded();
    expect(engine.getTelemetry().activeVoices).toBe(0);
    engine.dispose();
  });

  it('survives a 120-tick 60Hz Boss & Tide cue stress loop with zero Array/Set allocations, strict AudioParam iron law, bounded active/fading voices, and 100% leak-free disconnect', () => {
    const ctx = new CaptureAudioContext(44100);
    const engine = new ProceduralSoundEngine({
      contextFactory: () => ctx,
      seed: 0x441cc,
    });
    engine.unlock();
    ctx.markGraphInitialized();

    const filterSpy = vi.spyOn(Array.prototype, 'filter');
    const mapSpy = vi.spyOn(Array.prototype, 'map');
    const sliceSpy = vi.spyOn(Array.prototype, 'slice');
    const sortSpy = vi.spyOn(Array.prototype, 'sort');
    const setIterSpy = vi.spyOn(Set.prototype, Symbol.iterator);
    const setValuesSpy = vi.spyOn(Set.prototype, 'values');

    const simEventBatches: readonly (readonly SimEvent[])[] = [
      [
        {
          type: 'boss_phase_change',
          tick: 1,
          targetId: 1,
          kind: 'molten_siren',
          name: 'Veilcaster',
          fromForm: 1,
          toForm: 2,
          phaseName: 'Form II',
          shieldGranted: 0,
        },
        {
          type: 'boss_ability',
          tick: 1,
          targetId: 1,
          kind: 'molten_siren',
          abilityKind: 'ranged_barrage',
          phase: 'telegraph',
          x: 270,
          y: 220,
          value: 1,
        },
      ],
      [
        {
          type: 'boss_ability',
          tick: 2,
          targetId: 1,
          kind: 'finale_brass_choir',
          abilityKind: 'rule_override',
          phase: 'trigger',
          x: 270,
          y: 220,
          value: 3,
        },
        {
          type: 'tide_start',
          tick: 2,
          tide: 4,
          totalTides: 20,
          isBossTide: false,
        },
      ],
    ];

    for (let tick = 0; tick < 120; tick += 1) {
      ctx.currentTime = 1.0 + tick / 60;

      const profile = ALL_BOSS_PROFILES[tick % ALL_BOSS_PROFILES.length]!;
      const abilityKind = ALL_BOSS_ABILITY_KINDS[tick % ALL_BOSS_ABILITY_KINDS.length]!;
      const phase: BossAbilityPhase = tick % 2 === 0 ? 'telegraph' : 'trigger';
      const lawValue = (tick % 3) + 1;

      engine.playBossAbility(abilityKind, phase, lawValue);
      if (tick % 3 === 0) {
        engine.playBossPhaseChange(tick % 6 === 0 ? 3 : 2, profile);
      }
      if (tick % 5 === 0) {
        engine.playBossDeathExplosion(profile);
      }
      if (tick % 11 === 0) {
        engine.playBossClimaxDeath();
      }
      if (tick % 4 === 0) {
        engine.playTideChime();
      }
      if (tick % 7 === 0) {
        engine.consumeSimEvents(simEventBatches[(tick / 7) % simEventBatches.length]!);
      }

      const telemetry = engine.getTelemetry();
      expect(telemetry.activeVoices).toBeLessThanOrEqual(MAX_VOICES);
      expect(telemetry.fadingVoices ?? 0).toBeLessThanOrEqual(32);
    }

    expect(filterSpy).not.toHaveBeenCalled();
    expect(mapSpy).not.toHaveBeenCalled();
    expect(sliceSpy).not.toHaveBeenCalled();
    expect(sortSpy).not.toHaveBeenCalled();
    expect(setIterSpy).not.toHaveBeenCalled();
    expect(setValuesSpy).not.toHaveBeenCalled();

    expect(ctx.paramViolations).toEqual([]);
    expect(engine.getTelemetry().playedCount).toBeGreaterThan(100);

    // Trigger natural onended across all created sources + advance past any 12ms fade window
    ctx.triggerAllEnded();
    ctx.currentTime += 0.05;
    const postCleanup = engine.getTelemetry();
    expect(postCleanup.activeVoices).toBe(0);
    expect(postCleanup.fadingVoices ?? 0).toBe(0);
    expect(ctx.allVoiceNodes.length).toBeGreaterThan(0);
    for (const node of ctx.allVoiceNodes) {
      expect(node.disconnectCount).toBeGreaterThanOrEqual(1);
    }

    engine.dispose();
    const postDispose = engine.getTelemetry();
    expect(postDispose.activeVoices).toBe(0);
    expect(postDispose.fadingVoices ?? 0).toBe(0);
  });
});
