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
} from '../src/audio/types.ts';
import type {
  BossAbilityEvent,
  BossAbilityKind,
  BossAbilityPhase,
  BossPhaseChangeEvent,
  KillEvent,
  TurretHitEvent,
} from '../src/sim/types.ts';

type ParamOpKind = 'set' | 'lin' | 'exp' | 'cancel';

interface CapturedParamOp {
  readonly op: ParamOpKind;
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

  connect(dest: AudioNodeLike): AudioNodeLike {
    this.connections.push(dest);
    return dest;
  }

  disconnect(): void {
    this.disconnectCount += 1;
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
  onended: AudioEndedHandler | null;
  triggerEnded(): void;
}

class CaptureOscillatorNode
  extends CaptureAudioNode
  implements OscillatorNodeLike, TriggerableCaptureSource
{
  type: OscillatorType = 'sine';
  readonly frequency = new CaptureAudioParam(440);
  onended: AudioEndedHandler | null = null;
  startedAt: number | null = null;
  stoppedAt: number | null = null;
  private endedFired = false;

  start(when = 0): void {
    this.startedAt = when;
  }

  stop(when?: number): void {
    if (when !== undefined) {
      this.stoppedAt = when;
    }
  }

  triggerEnded(): void {
    if (this.endedFired) {
      return;
    }
    this.endedFired = true;
    const handler = this.onended;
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
  onended: AudioEndedHandler | null = null;
  startedAt: number | null = null;
  startedOffset: number | undefined = undefined;
  stoppedAt: number | null = null;
  private endedFired = false;

  start(when = 0, offset?: number): void {
    this.startedAt = when;
    this.startedOffset = offset;
  }

  stop(when?: number): void {
    if (when !== undefined) {
      this.stoppedAt = when;
    }
  }

  triggerEnded(): void {
    if (this.endedFired) {
      return;
    }
    this.endedFired = true;
    const handler = this.onended;
    if (handler !== null) {
      const invoke = handler as unknown as () => unknown;
      invoke();
    }
  }
}

class CaptureAudioContext implements AudioContextLike {
  state: AudioContextStateLike = 'running';
  currentTime = 1.0;
  readonly sampleRate = 44100;
  readonly destination = new CaptureAudioNode();
  readonly oscs: CaptureOscillatorNode[] = [];
  readonly bufs: CaptureBufferSourceNode[] = [];
  readonly createdBuffers: CaptureAudioBuffer[] = [];
  readonly allSources: TriggerableCaptureSource[] = [];
  readonly allVoiceNodes: CaptureAudioNode[] = [];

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
    const n = new CaptureOscillatorNode();
    this.oscs.push(n);
    this.allSources.push(n);
    this.allVoiceNodes.push(n);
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
    const kind: 'white' | 'pink' = this.createdBuffers.length === 0 ? 'white' : 'pink';
    const b = new CaptureAudioBuffer(len, sr, kind);
    this.createdBuffers.push(b);
    return b;
  }

  createBufferSource(): CaptureBufferSourceNode {
    const n = new CaptureBufferSourceNode();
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

interface RenderVoiceSpyTarget {
  renderVoice(
    tones: readonly unknown[],
    noises: readonly unknown[],
    slot: unknown,
  ): boolean;
}

function createHarness(options: { readonly seed?: number; readonly maxVoices?: number } = {}): {
  readonly ctx: CaptureAudioContext;
  readonly engine: ProceduralSoundEngine;
} {
  const ctx = new CaptureAudioContext();
  const engine = new ProceduralSoundEngine({
    contextFactory: () => ctx,
    seed: options.seed ?? 0x62a01,
    maxVoices: options.maxVoices ?? MAX_VOICES,
  });
  engine.unlock();
  ctx.markGraphInitialized();
  return { ctx, engine };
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

function captureSlice(
  ctx: CaptureAudioContext,
  played: boolean,
  oscStart = 0,
  bufStart = 0,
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

function makeBossPhaseChange(toForm = 2, tick = 100): BossPhaseChangeEvent {
  return {
    type: 'boss_phase_change',
    tick,
    targetId: 9001,
    kind: 'tidebringer-veilcaster',
    name: 'Veilcaster',
    fromForm: toForm - 1,
    toForm,
    phaseName: `Form ${toForm}`,
    shieldGranted: 250,
  };
}

function makeBossAbility(
  abilityKind: BossAbilityKind,
  phase: BossAbilityPhase,
  value: number,
  tick = 100,
): BossAbilityEvent {
  return {
    type: 'boss_ability',
    tick,
    targetId: 9001,
    kind: 'tidebringer-veilcaster',
    abilityKind,
    phase,
    x: 270,
    y: 260,
    value,
  };
}

function makeTurretHit(tick = 100): TurretHitEvent {
  return {
    type: 'turret_hit',
    tick,
    targetId: 9010,
    damage: 14,
    remainingHp: 86,
    sourceX: 270,
    sourceY: 740,
    attackKind: 'breach',
  };
}

function makeKill(isBoss = false, tick = 100): KillEvent {
  return {
    type: 'kill',
    tick,
    targetId: isBoss ? 9001 : 9010,
    kind: isBoss ? 'tidebringer-veilcaster' : 'ash-runner',
    x: 270,
    y: 360,
    radius: isBoss ? 42 : 16,
    angle: -Math.PI / 2,
    overkillDamage: 8,
    isCrit: false,
    isBoss,
    isSplit: false,
    reward: isBoss ? 120 : 12,
  };
}

// Pre-refactor bit-exact SHA-256 golden digests captured from unmodified src/audio/soundEngine.ts @ fd1ae49
const GOLDEN_BOSS_DIGESTS: Readonly<
  Record<string, { readonly sha256: string; readonly oscs: number; readonly noises: number }>
> = {
  'kill_boss:ironspine': {
    sha256: 'a2055392fbc197ddab16eb540580dcad078273445c0fd3542cdacd7cfd8cb498',
    oscs: 6,
    noises: 3,
  },
  'kill_boss:veilcaster': {
    sha256: '6e6bee5b59f47f548accdf94b8fe212554179dbc857e1af10eb05f9fc3dfa637',
    oscs: 6,
    noises: 3,
  },
  'kill_boss:breachfang': {
    sha256: 'b855c270efaf2ee7dfa70f4968cef3fe760059dc41421aab28586501659dbb1d',
    oscs: 6,
    noises: 3,
  },
  'kill_boss:ashencrown_climax': {
    sha256: 'a0e67890a8967c177d8778b4a7e9453549e9758d0a6b2c7266c63f23c9c94694',
    oscs: 9,
    noises: 4,
  },
  climax_direct: {
    sha256: 'a0e67890a8967c177d8778b4a7e9453549e9758d0a6b2c7266c63f23c9c94694',
    oscs: 9,
    noises: 4,
  },
  'phase2:ironspine': {
    sha256: 'd5325a239cf88b1d56069d810f40b571e4291614af7c9c0cccdd7a2985eb7423',
    oscs: 4,
    noises: 2,
  },
  'phase3:ironspine': {
    sha256: '1f710329416c7b81f3a78d1fe43ec20ad10983a073956ca9a5141341ce14a3f5',
    oscs: 6,
    noises: 2,
  },
  'phase2:veilcaster': {
    sha256: '8e0b656ffc65cd3bc22fd760d6c03b7570417393c577e14b33b40bd28bd649c4',
    oscs: 4,
    noises: 2,
  },
  'phase3:veilcaster': {
    sha256: 'bb4761322b65216417f2bca87287bbaf83f3c47a88db992ed5d5eab881a5579b',
    oscs: 6,
    noises: 2,
  },
  'phase2:breachfang': {
    sha256: 'fba8c1da53cbd4087834474fe7eca05efdd7c9a16fb18bdd7875b46629b0d321',
    oscs: 4,
    noises: 2,
  },
  'phase3:breachfang': {
    sha256: 'c3a5b6439e775881bd0471056fdc53a8b056d5836d13d4fd19da0c1262b18256',
    oscs: 6,
    noises: 2,
  },
  'phase3:ashencrown': {
    sha256: '1cd1e8f756eda01d24f5c6ae6a1cfdaa4e46b2ece007851f738c957983ab1124',
    oscs: 6,
    noises: 2,
  },
  'ability:heat_flare:telegraph': {
    sha256: '85d1052c2adcf296fa9c9804d0a43c76b87c45d7819dc11a6c7a557ae2b6cb68',
    oscs: 1,
    noises: 0,
  },
  'ability:heat_flare:trigger': {
    sha256: '5a1a7bcfe9cb9080300cfa7b5eedab13fedf806cd1076b7938432d49fa86ed66',
    oscs: 1,
    noises: 1,
  },
  'ability:lunge_surge:telegraph': {
    sha256: '510442506a1142d0562d6298ba8b460ebbce52073c2dd25d2db6cfe320a640e3',
    oscs: 1,
    noises: 0,
  },
  'ability:lunge_surge:trigger': {
    sha256: '15feb32695c08cf972d18836bada3536a9b3faae808317388901e3c82191fea1',
    oscs: 1,
    noises: 1,
  },
  'ability:ranged_barrage:telegraph': {
    sha256: '73afca6a59fa5fcac42b76cfe1131f91b3e138ae0ca6dda3ccdd9fa820f0ea97',
    oscs: 3,
    noises: 1,
  },
  'ability:ranged_barrage:trigger': {
    sha256: '875faa398899b1da8f576f1db50424de80e56d3e02499094cb40c23b6d167f59',
    oscs: 3,
    noises: 3,
  },
  'ability:shield_tether:telegraph': {
    sha256: 'e3e8e7c91c923b27260c8a50bd75edf0c7b23ee605a05563b0a58dbb362dd575',
    oscs: 2,
    noises: 0,
  },
  'ability:shield_tether:trigger_lock': {
    sha256: '9d569595575de73d1ee734fd9ba814d7bf91d43e8692e0b1872eb42f4310444a',
    oscs: 4,
    noises: 1,
  },
  'ability:shield_tether:trigger_break': {
    sha256: '5e88351cfcd4b3c4a4966146b2508627a1f841126c90f09d8aad4081d5c3b2ad',
    oscs: 3,
    noises: 1,
  },
  'ability:charge_interrupt:telegraph': {
    sha256: '85365c2fe97d5a00b6757d9ab87443e8adabd2e29908308d44fb109456b39828',
    oscs: 2,
    noises: 1,
  },
  'ability:charge_interrupt:trigger': {
    sha256: 'f3fb15892618cdb582af9feffc706c01cb1575a8f62fce849f5ae582a9c19717',
    oscs: 4,
    noises: 2,
  },
  'ability:rule_override:telegraph': {
    sha256: '1245fa5168971d8ae600985ce134b7b5270e6c2407aef48a7086787a3b85b4de',
    oscs: 4,
    noises: 1,
  },
  'ability:rule_override:trigger_law1': {
    sha256: 'f02a3bdf8bfd9316fbe5782e6346bdcd44089d199844a11e7d45735644d3303c',
    oscs: 6,
    noises: 2,
  },
  'ability:rule_override:trigger_law2': {
    sha256: 'f5b19a03c454a779fa821061f9297a68ddc70dd59c5242583c017bc88a6cb4d9',
    oscs: 6,
    noises: 2,
  },
  'ability:rule_override:trigger_law3': {
    sha256: '69f9fa9fb24d130026feb791bae97cdc212328b2ae04e231ee3e93b3da73e3da',
    oscs: 6,
    noises: 2,
  },
  'ability:summon:telegraph': {
    sha256: 'fd0e2ddf6ce5ba52ac4b0ec62341fb872507bb11066317b5ba498a41e49af23c',
    oscs: 1,
    noises: 0,
  },
  'ability:summon:trigger': {
    sha256: 'fd0e2ddf6ce5ba52ac4b0ec62341fb872507bb11066317b5ba498a41e49af23c',
    oscs: 1,
    noises: 0,
  },
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('R62-F4 Boss Tether Break Audio Parity & R61-F4 Boss SFX Zero-GC Pooling', () => {
  it('[R62-F4] suppresses false-positive playBossTetherBreak during same-tick boss_phase_change or same-tick tether re-lock regardless of event order', () => {
    // 1. Canonical phase-change tick: boss_phase_change + shield_tether(trigger, 0) + shield_tether(trigger, 2)
    const h1 = createHarness({ seed: 0x62f401 });
    const breakSpy1 = vi.spyOn(h1.engine, 'playBossTetherBreak');
    const phaseSpy1 = vi.spyOn(h1.engine, 'playBossPhaseChange');
    const abilitySpy1 = vi.spyOn(h1.engine, 'playBossAbility');

    h1.engine.consumeSimEvents([
      makeBossPhaseChange(2, 100),
      makeBossAbility('shield_tether', 'trigger', 0, 100),
      makeBossAbility('shield_tether', 'trigger', 2, 100),
    ]);

    expect(breakSpy1).toHaveBeenCalledTimes(0);
    expect(phaseSpy1).toHaveBeenCalledTimes(1);
    expect(abilitySpy1).toHaveBeenCalledTimes(1);
    expect(abilitySpy1).toHaveBeenCalledWith('shield_tether', 'trigger', 2);
    expect(h1.engine.getTelemetry().playedCount).toBe(2);
    h1.engine.dispose();

    // 2. Reversed order: shield_tether(trigger, 0) arrives BEFORE boss_phase_change and re-lock
    const h2 = createHarness({ seed: 0x62f402 });
    const breakSpy2 = vi.spyOn(h2.engine, 'playBossTetherBreak');
    h2.engine.consumeSimEvents([
      makeBossAbility('shield_tether', 'trigger', 0, 101),
      makeBossPhaseChange(3, 101),
      makeBossAbility('shield_tether', 'trigger', 2, 101),
    ]);
    expect(breakSpy2).toHaveBeenCalledTimes(0);
    expect(h2.engine.getTelemetry().playedCount).toBe(2);
    h2.engine.dispose();

    // 3. Phase change clearing tethers without immediate re-lock
    const h3 = createHarness({ seed: 0x62f403 });
    const breakSpy3 = vi.spyOn(h3.engine, 'playBossTetherBreak');
    h3.engine.consumeSimEvents([
      makeBossPhaseChange(2, 102),
      makeBossAbility('shield_tether', 'trigger', 0, 102),
    ]);
    expect(breakSpy3).toHaveBeenCalledTimes(0);
    expect(h3.engine.getTelemetry().playedCount).toBe(1);
    h3.engine.dispose();

    // 4. Same-tick tether break + immediate re-lock without phase change (must not stack break + lock voices)
    const h4 = createHarness({ seed: 0x62f404 });
    const breakSpy4 = vi.spyOn(h4.engine, 'playBossTetherBreak');
    h4.engine.consumeSimEvents([
      makeBossAbility('shield_tether', 'trigger', 0, 103),
      makeBossAbility('shield_tether', 'trigger', 2, 103),
    ]);
    expect(breakSpy4).toHaveBeenCalledTimes(0);
    expect(h4.engine.getTelemetry().playedCount).toBe(1);
    h4.engine.dispose();
  });

  it('[R62-F4] suppresses false-positive playBossTetherBreak on escort turret_hit breach with 0 kills, while preserving kill / turret_hit+kill / standalone / direct breaks', () => {
    // Reference snapshot from direct playBossTetherBreak()
    const ref = createHarness({ seed: 0x62f410 });
    expect(ref.engine.playBossTetherBreak()).toBe(true);
    const refSnap = captureSlice(ref.ctx, true);
    ref.engine.dispose();

    // 1. Breach with 0 kills: [turret_hit, shield_tether(trigger, 0)] -> 0 tether-break calls
    const breach1 = createHarness({ seed: 0x62f410 });
    const breachBreakSpy1 = vi.spyOn(breach1.engine, 'playBossTetherBreak');
    const breachTurretSpy1 = vi.spyOn(breach1.engine, 'playTurretHit');
    breach1.engine.consumeSimEvents([
      makeTurretHit(200),
      makeBossAbility('shield_tether', 'trigger', 0, 200),
    ]);
    expect(breachBreakSpy1).toHaveBeenCalledTimes(0);
    expect(breachTurretSpy1).toHaveBeenCalledTimes(1);
    expect(breach1.engine.getTelemetry().playedCount).toBe(1);
    breach1.engine.dispose();

    // 2. Reversed order breach: [shield_tether(trigger, 0), turret_hit] -> still 0 tether-break calls
    const breach2 = createHarness({ seed: 0x62f410 });
    const breachBreakSpy2 = vi.spyOn(breach2.engine, 'playBossTetherBreak');
    breach2.engine.consumeSimEvents([
      makeBossAbility('shield_tether', 'trigger', 0, 201),
      makeTurretHit(201),
    ]);
    expect(breachBreakSpy2).toHaveBeenCalledTimes(0);
    expect(breach2.engine.getTelemetry().playedCount).toBe(1);
    breach2.engine.dispose();

    // 3. True counterplay kill: [kill, shield_tether(trigger, 0)] -> 1 tether-break call
    const killBreak = createHarness({ seed: 0x62f410 });
    const killBreakSpy = vi.spyOn(killBreak.engine, 'playBossTetherBreak');
    killBreak.engine.consumeSimEvents([
      makeKill(false, 202),
      makeBossAbility('shield_tether', 'trigger', 0, 202),
    ]);
    expect(killBreakSpy).toHaveBeenCalledTimes(1);
    expect(killBreak.engine.getTelemetry().playedCount).toBe(2);
    killBreak.engine.dispose();

    // 4. Simultaneous turret_hit + kill + tether break -> 1 tether-break call
    const mixedBreak = createHarness({ seed: 0x62f410 });
    const mixedBreakSpy = vi.spyOn(mixedBreak.engine, 'playBossTetherBreak');
    mixedBreak.engine.consumeSimEvents([
      makeTurretHit(203),
      makeKill(false, 203),
      makeBossAbility('shield_tether', 'trigger', 0, 203),
    ]);
    expect(mixedBreakSpy).toHaveBeenCalledTimes(1);
    expect(mixedBreak.engine.getTelemetry().playedCount).toBe(3);
    mixedBreak.engine.dispose();

    // 5. Boss kill + tether break -> 1 tether-break call
    const bossKillBreak = createHarness({ seed: 0x62f410 });
    const bossKillBreakSpy = vi.spyOn(bossKillBreak.engine, 'playBossTetherBreak');
    bossKillBreak.engine.consumeSimEvents([
      makeKill(true, 204),
      makeBossAbility('shield_tether', 'trigger', 0, 204),
    ]);
    expect(bossKillBreakSpy).toHaveBeenCalledTimes(1);
    expect(bossKillBreak.engine.getTelemetry().playedCount).toBe(2);
    bossKillBreak.engine.dispose();

    // 6. Standalone consumeSimEvents([shield_tether(trigger, 0)]) -> 1 tether-break call, bit-exact match
    const standalone = createHarness({ seed: 0x62f410 });
    const standaloneSpy = vi.spyOn(standalone.engine, 'playBossTetherBreak');
    standalone.engine.consumeSimEvents([makeBossAbility('shield_tether', 'trigger', 0, 205)]);
    expect(standaloneSpy).toHaveBeenCalledTimes(1);
    expect(captureSlice(standalone.ctx, true)).toEqual(refSnap);
    standalone.engine.dispose();

    // 7. Direct playBossAbility('shield_tether', 'trigger', 0) -> 1 tether-break call, bit-exact match
    const direct = createHarness({ seed: 0x62f410 });
    const directSpy = vi.spyOn(direct.engine, 'playBossTetherBreak');
    expect(direct.engine.playBossAbility('shield_tether', 'trigger', 0)).toBe(true);
    expect(directSpy).toHaveBeenCalledTimes(1);
    expect(captureSlice(direct.ctx, true)).toEqual(refSnap);
    direct.engine.dispose();

    // 8. Telegraph(0) and trigger(NaN) do NOT fire playBossTetherBreak
    const guards = createHarness({ seed: 0x62f410 });
    const guardSpy = vi.spyOn(guards.engine, 'playBossTetherBreak');
    guards.engine.consumeSimEvents([
      makeBossAbility('shield_tether', 'telegraph', 0, 206),
      makeBossAbility('shield_tether', 'trigger', Number.NaN, 206),
    ]);
    expect(guardSpy).toHaveBeenCalledTimes(0);
    expect(guards.engine.getTelemetry().playedCount).toBe(2);
    guards.engine.dispose();
  });

  it('[R61-F4] passes identical pooled scratch tones/noises array & element references into renderVoice across repeated Boss SFX calls and removes boss_ability template string allocation', () => {
    const cases: ReadonlyArray<{
      readonly label: string;
      readonly run: (e: ProceduralSoundEngine) => boolean;
      readonly expectedTones: number;
      readonly expectedNoises: number;
    }> = [
      {
        label: 'playBossAbility(rule_override, trigger)',
        run: (e) => e.playBossAbility('rule_override', 'trigger', 2),
        expectedTones: 6,
        expectedNoises: 2,
      },
      {
        label: 'playBossAbility(rule_override, telegraph)',
        run: (e) => e.playBossAbility('rule_override', 'telegraph'),
        expectedTones: 4,
        expectedNoises: 1,
      },
      {
        label: 'playBossAbility(ranged_barrage, trigger)',
        run: (e) => e.playBossAbility('ranged_barrage', 'trigger'),
        expectedTones: 3,
        expectedNoises: 3,
      },
      {
        label: 'playBossAbility(ranged_barrage, telegraph)',
        run: (e) => e.playBossAbility('ranged_barrage', 'telegraph'),
        expectedTones: 3,
        expectedNoises: 1,
      },
      {
        label: 'playBossAbility(shield_tether, trigger, 2)',
        run: (e) => e.playBossAbility('shield_tether', 'trigger', 2),
        expectedTones: 4,
        expectedNoises: 1,
      },
      {
        label: 'playBossAbility(charge_interrupt, telegraph)',
        run: (e) => e.playBossAbility('charge_interrupt', 'telegraph'),
        expectedTones: 2,
        expectedNoises: 1,
      },
      {
        label: 'playBossAbility(heat_flare, trigger)',
        run: (e) => e.playBossAbility('heat_flare', 'trigger'),
        expectedTones: 1,
        expectedNoises: 1,
      },
      {
        label: 'playBossAbility(lunge_surge, trigger)',
        run: (e) => e.playBossAbility('lunge_surge', 'trigger'),
        expectedTones: 1,
        expectedNoises: 1,
      },
      {
        label: 'playBossAbility(summon, trigger)',
        run: (e) => e.playBossAbility('summon', 'trigger'),
        expectedTones: 1,
        expectedNoises: 0,
      },
      {
        label: 'playBossPhaseChange(2)',
        run: (e) => e.playBossPhaseChange(2, 'tidebringer-ironspine'),
        expectedTones: 4,
        expectedNoises: 2,
      },
      {
        label: 'playBossPhaseChange(3)',
        run: (e) => e.playBossPhaseChange(3, 'tidebringer-veilcaster'),
        expectedTones: 6,
        expectedNoises: 2,
      },
      {
        label: 'playKill(true)',
        run: (e) => e.playKill(true, 'tidebringer-ironspine'),
        expectedTones: 6,
        expectedNoises: 3,
      },
      {
        label: 'playBossClimaxDeath()',
        run: (e) => e.playBossClimaxDeath(),
        expectedTones: 9,
        expectedNoises: 4,
      },
    ];

    for (let cIdx = 0; cIdx < cases.length; cIdx += 1) {
      const c = cases[cIdx]!;
      const { ctx, engine } = createHarness({ seed: 0x62000 + cIdx });
      const spyTarget = engine as unknown as RenderVoiceSpyTarget;
      const renderSpy = vi.spyOn(spyTarget, 'renderVoice');

      expect(c.run(engine), `${c.label} first call`).toBe(true);
      ctx.currentTime += 1.0; // well past max boss cooldown (360ms)
      expect(c.run(engine), `${c.label} second call`).toBe(true);

      expect(renderSpy).toHaveBeenCalledTimes(2);
      const call1Tones = renderSpy.mock.calls[0]![0];
      const call1Noises = renderSpy.mock.calls[0]![1];
      const call2Tones = renderSpy.mock.calls[1]![0];
      const call2Noises = renderSpy.mock.calls[1]![1];

      expect(call1Tones.length, `${c.label} tones length`).toBe(c.expectedTones);
      expect(call1Noises.length, `${c.label} noises length`).toBe(c.expectedNoises);
      expect(Object.is(call1Tones, call2Tones), `${c.label} pooled tonesView ref`).toBe(true);
      expect(Object.is(call1Noises, call2Noises), `${c.label} pooled noisesView ref`).toBe(true);

      for (let i = 0; i < call1Tones.length; i += 1) {
        expect(Object.is(call1Tones[i], call2Tones[i]), `${c.label} pooled tone[${i}] ref`).toBe(
          true,
        );
      }
      for (let i = 0; i < call1Noises.length; i += 1) {
        expect(
          Object.is(call1Noises[i], call2Noises[i]),
          `${c.label} pooled noise[${i}] ref`,
        ).toBe(true);
      }

      ctx.triggerAllEnded();
      expect(engine.getTelemetry().activeVoices).toBe(0);
      engine.dispose();
    }

    // Static zero-GC assertions on src/audio/soundEngine.ts
    const sourcePath = resolve(process.cwd(), 'src/audio/soundEngine.ts');
    const source = readFileSync(sourcePath, 'utf8');
    const bossAbilityBody = extractMethodBody(source, 'playBossAbility(');
    const bossPhaseBody = extractMethodBody(source, 'playBossPhaseChange(');
    const bossDeathBody = extractMethodBody(source, 'playBossDeathExplosion(');
    const bossClimaxBody = extractMethodBody(source, 'playBossClimaxDeath(');
    const consumeBody = extractMethodBody(source, 'consumeSimEvents(');

    expect(bossAbilityBody).not.toContain('`boss_ability:${');
    expect(source).not.toContain('`boss_ability:${');
    expect(source).toContain('BOSS_ABILITY_THROTTLE_KEYS');

    const zeroGcBossMethods: ReadonlyArray<readonly [string, string]> = [
      ['playBossAbility', bossAbilityBody],
      ['playBossPhaseChange', bossPhaseBody],
      ['playBossDeathExplosion', bossDeathBody],
      ['playBossClimaxDeath', bossClimaxBody],
    ];
    for (let i = 0; i < zeroGcBossMethods.length; i += 1) {
      const [name, body] = zeroGcBossMethods[i]!;
      expect(body, `${name} must not allocate inline tones[]`).not.toMatch(
        /this\.renderVoice\s*\(\s*\[/,
      );
      expect(body, `${name} must not allocate inline noises[]`).not.toMatch(
        /this\.renderVoice\s*\([^)]*,\s*\[/,
      );
      expect(body, `${name} must not allocate local ToneLayerSpec[]`).not.toMatch(
        /\bToneLayerSpec\[\]\s*=\s*\[/,
      );
      expect(body, `${name} must not push inline layer objects`).not.toMatch(/\.push\s*\(\s*\{/);
      expect(body, `${name} must not allocate inline filter objects`).not.toMatch(
        /\bfilter\s*:\s*\{/,
      );
    }

    expect(consumeBody).not.toMatch(/\bnew\s+(?:Map|Set|Array)\b/);
    expect(consumeBody).not.toMatch(/\.\s*(?:filter|map|slice|sort)\s*\(/);
  });

  it('[R61-F4] preserves 100% bit-exact acoustic synthesis parity across all 29 Boss SFX variants and zero cross-call scratch leakage', async () => {
    const cases: ReadonlyArray<{
      readonly key: string;
      readonly run: (e: ProceduralSoundEngine) => boolean;
    }> = [
      { key: 'kill_boss:ironspine', run: (e) => e.playKill(true, 'tidebringer-ironspine') },
      { key: 'kill_boss:veilcaster', run: (e) => e.playKill(true, 'tidebringer-veilcaster') },
      { key: 'kill_boss:breachfang', run: (e) => e.playKill(true, 'tidebringer-breachfang') },
      { key: 'kill_boss:ashencrown_climax', run: (e) => e.playKill(true, 'tidebringer-ashencrown') },
      { key: 'climax_direct', run: (e) => e.playBossClimaxDeath() },
      { key: 'phase2:ironspine', run: (e) => e.playBossPhaseChange(2, 'tidebringer-ironspine') },
      { key: 'phase3:ironspine', run: (e) => e.playBossPhaseChange(3, 'tidebringer-ironspine') },
      { key: 'phase2:veilcaster', run: (e) => e.playBossPhaseChange(2, 'tidebringer-veilcaster') },
      { key: 'phase3:veilcaster', run: (e) => e.playBossPhaseChange(3, 'tidebringer-veilcaster') },
      { key: 'phase2:breachfang', run: (e) => e.playBossPhaseChange(2, 'tidebringer-breachfang') },
      { key: 'phase3:breachfang', run: (e) => e.playBossPhaseChange(3, 'tidebringer-breachfang') },
      { key: 'phase3:ashencrown', run: (e) => e.playBossPhaseChange(3, 'tidebringer-ashencrown') },
      { key: 'ability:heat_flare:telegraph', run: (e) => e.playBossAbility('heat_flare', 'telegraph') },
      { key: 'ability:heat_flare:trigger', run: (e) => e.playBossAbility('heat_flare', 'trigger') },
      { key: 'ability:lunge_surge:telegraph', run: (e) => e.playBossAbility('lunge_surge', 'telegraph') },
      { key: 'ability:lunge_surge:trigger', run: (e) => e.playBossAbility('lunge_surge', 'trigger') },
      { key: 'ability:ranged_barrage:telegraph', run: (e) => e.playBossAbility('ranged_barrage', 'telegraph') },
      { key: 'ability:ranged_barrage:trigger', run: (e) => e.playBossAbility('ranged_barrage', 'trigger') },
      { key: 'ability:shield_tether:telegraph', run: (e) => e.playBossAbility('shield_tether', 'telegraph') },
      { key: 'ability:shield_tether:trigger_lock', run: (e) => e.playBossAbility('shield_tether', 'trigger', 2) },
      { key: 'ability:shield_tether:trigger_break', run: (e) => e.playBossAbility('shield_tether', 'trigger', 0) },
      { key: 'ability:charge_interrupt:telegraph', run: (e) => e.playBossAbility('charge_interrupt', 'telegraph') },
      { key: 'ability:charge_interrupt:trigger', run: (e) => e.playBossAbility('charge_interrupt', 'trigger') },
      { key: 'ability:rule_override:telegraph', run: (e) => e.playBossAbility('rule_override', 'telegraph') },
      { key: 'ability:rule_override:trigger_law1', run: (e) => e.playBossAbility('rule_override', 'trigger', 1) },
      { key: 'ability:rule_override:trigger_law2', run: (e) => e.playBossAbility('rule_override', 'trigger', 2) },
      { key: 'ability:rule_override:trigger_law3', run: (e) => e.playBossAbility('rule_override', 'trigger', 3) },
      { key: 'ability:summon:telegraph', run: (e) => e.playBossAbility('summon', 'telegraph') },
      { key: 'ability:summon:trigger', run: (e) => e.playBossAbility('summon', 'trigger') },
    ];

    for (let i = 0; i < cases.length; i += 1) {
      const c = cases[i]!;
      const golden = GOLDEN_BOSS_DIGESTS[c.key]!;
      const { ctx, engine } = createHarness({ seed: 0x62a01 });
      const played = c.run(engine);
      const snap = captureSlice(ctx, played);
      expect(snap.played, `${c.key} must play`).toBe(true);
      expect(snap.oscs.length, `${c.key} osc count`).toBe(golden.oscs);
      expect(snap.noises.length, `${c.key} noise count`).toBe(golden.noises);
      expect(await sha256Json(snap), `${c.key} bit-exact digest`).toBe(golden.sha256);
      ctx.triggerAllEnded();
      expect(engine.getTelemetry().activeVoices).toBe(0);
      for (let n = 0; n < ctx.allVoiceNodes.length; n += 1) {
        expect(ctx.allVoiceNodes[n]!.disconnectCount).toBeGreaterThanOrEqual(1);
      }
      engine.dispose();
    }

    // Interleaved high-risk anti-leakage transitions:
    // 9-tone/4-noise climax (filters + midHz + offsets + sustain) -> 1-tone/0-noise heat_flare telegraph
    // -> 6-tone/2-noise rule_override trigger -> 1-tone/1-noise lunge_surge trigger (no noise endHz)
    const { ctx, engine } = createHarness({ seed: 0x62c01, maxVoices: MAX_VOICES });
    expect(engine.playBossClimaxDeath()).toBe(true);

    ctx.currentTime += 1.0;
    const hfOscStart = ctx.oscs.length;
    const hfBufStart = ctx.bufs.length;
    expect(engine.playBossAbility('heat_flare', 'telegraph')).toBe(true);
    const hfSnap = captureSlice(ctx, true, hfOscStart, hfBufStart);
    expect(hfSnap.oscs.length).toBe(1);
    expect(hfSnap.noises.length).toBe(0);
    expect(hfSnap.oscs[0]!.filter).toBeNull();
    expect(hfSnap.oscs[0]!.startedAt).toBeCloseTo(2.0, 6);

    ctx.currentTime += 1.0;
    expect(engine.playBossAbility('rule_override', 'trigger', 3)).toBe(true);

    ctx.currentTime += 1.0;
    const lsOscStart = ctx.oscs.length;
    const lsBufStart = ctx.bufs.length;
    expect(engine.playBossAbility('lunge_surge', 'trigger')).toBe(true);
    const lsSnap = captureSlice(ctx, true, lsOscStart, lsBufStart);
    expect(lsSnap.oscs.length).toBe(1);
    expect(lsSnap.noises.length).toBe(1);
    expect(lsSnap.noises[0]!.filter?.type).toBe('lowpass');
    expect(lsSnap.noises[0]!.filter?.freqOps.length).toBe(1); // no leaked endHz/midHz from climax/rule_override

    ctx.triggerAllEnded();
    expect(engine.getTelemetry().activeVoices).toBe(0);
    for (let n = 0; n < ctx.allVoiceNodes.length; n += 1) {
      expect(ctx.allVoiceNodes[n]!.disconnectCount).toBeGreaterThanOrEqual(1);
    }
    engine.dispose();
  });
});
