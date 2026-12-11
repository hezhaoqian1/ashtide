import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  MAX_RETAINED_POOLED_NODES_PER_VOICE,
  MAX_RETAINED_POOLED_SOURCES_PER_VOICE,
  MAX_VOICES,
  ProceduralSoundEngine,
} from '../src/audio/soundEngine.ts';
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
import type { HitEvent, SimEvent } from '../src/sim/types.ts';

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
  readonly stopCalls: number;
  onended: AudioEndedHandler | null;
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
  throwOnStart = false;
  throwOnStop = false;
  throwOnSetOnEnded = false;
  throwOnClearOnEnded = false;
  syncFireOnEndedOnAssign = false;
  private onEndedHandler: AudioEndedHandler | null = null;
  private readonly onEndedObserver: ((fn: AudioEndedHandler) => void) | undefined;
  private endedFired = false;

  constructor(onEndedObserver?: (fn: AudioEndedHandler) => void) {
    super();
    this.onEndedObserver = onEndedObserver;
  }

  get onended(): AudioEndedHandler | null {
    return this.onEndedHandler;
  }

  set onended(fn: AudioEndedHandler | null) {
    if (fn !== null && this.throwOnSetOnEnded) {
      throw new Error('simulated oscillator onended assign failure');
    }
    if (fn === null && this.throwOnClearOnEnded) {
      throw new Error('simulated oscillator onended clear failure');
    }
    this.onEndedHandler = fn;
    if (fn !== null && this.onEndedObserver !== undefined) {
      this.onEndedObserver(fn);
    }
    if (fn !== null && this.syncFireOnEndedOnAssign) {
      this.triggerEnded();
    }
  }

  start(when = 0): void {
    if (this.throwOnStart) {
      throw new Error('simulated oscillator start failure');
    }
    this.startedAt = when;
  }

  stop(when = 0): void {
    this.stopCalls += 1;
    if (this.throwOnStop) {
      throw new Error('simulated oscillator stop failure');
    }
    this.stoppedAt = when;
  }

  triggerEnded(): void {
    if (this.endedFired) {
      return;
    }
    this.endedFired = true;
    const handler = this.onEndedHandler;
    if (handler !== null) {
      Reflect.apply(handler, undefined, []);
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
  throwOnStart = false;
  throwOnStop = false;
  throwOnSetOnEnded = false;
  throwOnClearOnEnded = false;
  syncFireOnEndedOnAssign = false;
  private onEndedHandler: AudioEndedHandler | null = null;
  private readonly onEndedObserver: ((fn: AudioEndedHandler) => void) | undefined;
  private endedFired = false;

  constructor(onEndedObserver?: (fn: AudioEndedHandler) => void) {
    super();
    this.onEndedObserver = onEndedObserver;
  }

  get onended(): AudioEndedHandler | null {
    return this.onEndedHandler;
  }

  set onended(fn: AudioEndedHandler | null) {
    if (fn !== null && this.throwOnSetOnEnded) {
      throw new Error('simulated buffer source onended assign failure');
    }
    if (fn === null && this.throwOnClearOnEnded) {
      throw new Error('simulated buffer source onended clear failure');
    }
    this.onEndedHandler = fn;
    if (fn !== null && this.onEndedObserver !== undefined) {
      this.onEndedObserver(fn);
    }
    if (fn !== null && this.syncFireOnEndedOnAssign) {
      this.triggerEnded();
    }
  }

  start(when = 0, offset?: number): void {
    if (this.throwOnStart) {
      throw new Error('simulated buffer source start failure');
    }
    this.startedAt = when;
    this.startedOffset = offset;
  }

  stop(when = 0): void {
    this.stopCalls += 1;
    if (this.throwOnStop) {
      throw new Error('simulated buffer source stop failure');
    }
    this.stoppedAt = when;
  }

  triggerEnded(): void {
    if (this.endedFired) {
      return;
    }
    this.endedFired = true;
    const handler = this.onEndedHandler;
    if (handler !== null) {
      Reflect.apply(handler, undefined, []);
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
  readonly uniqueOnEndedHandlers = new Set<AudioEndedHandler>();
  onEndedAssignCount = 0;
  private readonly observeOnEnded = (fn: AudioEndedHandler): void => {
    this.uniqueOnEndedHandlers.add(fn);
    this.onEndedAssignCount += 1;
  };

  constructor(sampleRate = 44100) {
    this.sampleRate = sampleRate;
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
    const n = new CaptureOscillatorNode(this.observeOnEnded);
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
    const n = new CaptureBufferSourceNode(this.observeOnEnded);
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

function captureIsolated(fn: (engine: ProceduralSoundEngine) => boolean): VoiceSnapshot {
  const ctx = new CaptureAudioContext(44100);
  const engine = new ProceduralSoundEngine({
    contextFactory: () => ctx,
    seed: 0x41a01,
  });
  engine.unlock();
  const played = fn(engine);
  const snap = sliceVoiceSnapshot(ctx, played, 0, 0);
  engine.dispose();
  return snap;
}

async function sha256Bytes(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', copy.buffer);
  const view = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < view.length; i += 1) {
    hex += view[i]!.toString(16).padStart(2, '0');
  }
  return hex;
}

async function sha256Json(value: unknown): Promise<string> {
  return sha256Bytes(new TextEncoder().encode(JSON.stringify(value)));
}

async function sha256Float32(arr: Float32Array): Promise<string> {
  return sha256Bytes(new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength));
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

function makeHitEvent(
  tick: number,
  index: number,
  overrides: {
    readonly isCrit?: boolean;
    readonly armorMitigated?: number;
    readonly hardness?: number;
    readonly piercedCount?: number;
  } = {},
): HitEvent {
  return {
    type: 'hit',
    tick,
    targetId: 4100 + tick * 32 + index,
    x: 270,
    y: 420 - index * 14,
    damage: 36,
    isCrit: overrides.isCrit ?? false,
    shieldDamage: 0,
    hpDamage: 36,
    armorMitigated: overrides.armorMitigated ?? 0,
    hardness: overrides.hardness ?? 0.35,
    piercedCount: overrides.piercedCount ?? 0,
    angle: -Math.PI / 2,
    flashMs: 65,
  };
}

// Pre-refactor bit-exact SHA-256 golden checksums captured from unmodified src/audio/soundEngine.ts @ 2839361
const GOLDEN_NOISE_BUFFER_DIGESTS: Readonly<
  Record<
    string,
    { readonly sr: number; readonly seed: number; readonly len: number; readonly white: string; readonly pink: string }
  >
> = {
  '44100:0x41a01': {
    sr: 44100,
    seed: 0x41a01,
    len: 44100,
    white: '2c16a229d509d6cad2cbc9abdcd6e008bd41edab7104392d971fa91d1ccf2dc9',
    pink: '3346bf719c3dd0719d6b5c609f3732c5f72c6e8c55fceb4fa417ca057a819ed6',
  },
  '48000:0x41a02': {
    sr: 48000,
    seed: 0x41a02,
    len: 48000,
    white: '95184c086e05fd4cd61cd3e7ac456118655e88f61c40b487931b018e6e5731e6',
    pink: 'd6f5eb1c004de15314384212a7ab5af208f2fe13a751c479afebd7b93eb1021c',
  },
};

const GOLDEN_ISOLATED_DIGESTS: Readonly<
  Record<string, { readonly sha256: string; readonly oscs: number; readonly noises: number }>
> = {
  playTurretHit: {
    sha256: '6f7d13487a128161e69af2f1c7097e51a9234be24ba99ba365d83d496198b430',
    oscs: 3,
    noises: 0,
  },
  'playOverheat:entered': {
    sha256: 'ded6826b1eecd0d21dd1e688f1fbeae98b7a8946bc3c2d71b2ccd81bdbd82386',
    oscs: 2,
    noises: 1,
  },
  'playOverheat:exited': {
    sha256: 'a8985e2f2ddcd524e8aa3d764bd23ba98fd1b6d105ff49768bb5d4a30a36ec34',
    oscs: 1,
    noises: 0,
  },
  playOverheatBlast: {
    sha256: 'ca504df5c2d44fe2e6c951fdde2723ef7ba842d312acd20723c4a1d6ee072dc5',
    oscs: 1,
    noises: 1,
  },
  'playThrottleChange:tier0_down': {
    sha256: 'c7ea5157cbf485641fa746c8bdfeeef99b8b05b492e0a4e8ac32b87523665433',
    oscs: 1,
    noises: 1,
  },
  'playThrottleChange:tier1_up': {
    sha256: 'f7eb92afc4f33c4b046b3b38f1a1419de7196516e261564e1163e80caebc661e',
    oscs: 1,
    noises: 1,
  },
  'playThrottleChange:tier2_flat': {
    sha256: '6908c2f24aba611ea140aa885c0bcf5ef3efe8dee70d71010be4e581c0b2ba35',
    oscs: 1,
    noises: 1,
  },
  'playThrottleChange:tier3_up': {
    sha256: 'a578201f42180852f2ec0ae5f2ec349a4b96286e88687476eb9458880e43c2be',
    oscs: 1,
    noises: 1,
  },
  playRedlineEnter: {
    sha256: '3fc4d7b5a375ed02dc2b6260a2f07b0413c8e8484451750beaef9b3f1d61ee7c',
    oscs: 2,
    noises: 0,
  },
  'playRedlineWarnPulse:default': {
    sha256: '47f9f09d5f63d9005ef885c6862abd813aa883aec182b924ad2069335d6b110a',
    oscs: 2,
    noises: 0,
  },
  'playRedlineWarnPulse:heat095': {
    sha256: 'ad51cf8f97e046c8d4cd7f58382ddeff0d7abe36725d88c17b93a2d0766684f1',
    oscs: 2,
    noises: 0,
  },
  'playRedlineWarnPulse:heat100': {
    sha256: '3fab8bbafd59b6eee291d6121304e8ca82d92fbc78299429e4d3439553cd4578',
    oscs: 2,
    noises: 0,
  },
  'playHeatVent:manual': {
    sha256: '87d83424162a8854a04f82be44bd55cb87fcf9a6b034882ec83e45adf062f38b',
    oscs: 1,
    noises: 1,
  },
  'playHeatVent:kill': {
    sha256: '8c2566f0874f57a22c66339483352a40b7e8ba142297d04ae99a8f9bebacf9e3',
    oscs: 1,
    noises: 1,
  },
  playOverheatLockedClick: {
    sha256: '823c30427b70bcaa6daa7ed57b9a30196e9c49d87cfc90c172f02fe6f784763a',
    oscs: 1,
    noises: 1,
  },
  playOverheatMisfireClick: {
    sha256: '8fdc65d0c1f1d5c0506b549205f4f45917bede493f669bdeaf9c497b5b788073',
    oscs: 2,
    noises: 1,
  },
  playSpitterAcidSpit: {
    sha256: '7312843729039f8d1c55215e720b39976e700e5e8782999b7b54c302bee222b9',
    oscs: 1,
    noises: 1,
  },
  playSplitterRupture: {
    sha256: '0b87bc5d7e64e950ec27dbbc72726f9b02a246d43bcc90f45ff53e6a1ae997a7',
    oscs: 1,
    noises: 1,
  },
  playHeatHexBolt: {
    sha256: '3982f40e4629e99413824fbefdd3fec88838da19005f5d039443c5a1dfa8ce83',
    oscs: 1,
    noises: 2,
  },
  playVolatileDetonate: {
    sha256: '03c2f12f5d2f7ee9af263a1a7dc65274cea322e21b1ac9936f52f4a9e09c6272',
    oscs: 2,
    noises: 1,
  },
  playAsherEnrage: {
    sha256: '5c7a548b0dea8a9bcfa3a2930a27962059d4b62b033e815651cc4d9a71f0ce40',
    oscs: 2,
    noises: 1,
  },
};

const GOLDEN_INTERLEAVED_FULL_SHA256 =
  '265bd24df86c771f97735664f2cf03a33cdeb962a46f579f2577e1ad0a0dfccf';

const GOLDEN_INTERLEAVED_STEP_DIGESTS: Readonly<Record<string, string>> = {
  turret_hit: '0b1005c8350bf2ae638c920413932044e2dee8693b4626a03d6dbf5b4e19a45e',
  overheat_entered: 'b77831a7b2dbbdfefde8e844fd8562ea796a12406ef2cb4f57754f168962474a',
  heat_hex_bolt: '65dd89e10b5a4278e0881fb162bc933ff94d26b4365fa37eec7050670d558089',
  overheat_exited: 'd06183e542dc642575692c9213b213475a0c80233e30f56ee3dffea6765b5a8f',
  redline_warn_100: '91c5786cbf15191fda7410d3ed2296ce315b29155801c1ad4bf65a25936034a9',
  volatile_detonate: '76efaecbc3c195302500e595227b4f558ed9df6e71488dc1e35d1b93bf84effd',
  redline_enter: '164f5ad1d67e9227e2e8041135df71f63297fc58e317fa64ef42d5ec39367b7a',
  overheat_misfire: 'c41795f1982171298c67ee6ff08c2e4459b18f3b46e61dfb30bb619b47854ccd',
  asher_enrage: 'e42f55c7a426ccca309ccee1884f391f31f1d5eb938f8328828dd1f248bd0a1d',
  throttle_flat_t2: 'bfe7fb2220877de0f20d83b10ebc24515f38a7c86e52b2df06a14ee62f2d5757',
  overheat_locked_click: 'c08517753d86d71ec76769c852aa9338aa9483ddbf5f20da3d94e65b3c047e49',
  splitter_rupture: '6c4cb382914c848c17370f99e825c69951992453fe6f9acd4fa57d80be5dc5e6',
  heat_vent_kill: '5168e690262a7cf6ae67a439b8cd688d465e3ccb98376edf339fae4523718cca',
  heat_vent_manual: '83cde3ec7513b1827d8343191c62be12aa1fcdb9c25c014910736c59da2bfe16',
  spitter_acid_spit: '836f536fc4194d4085429fcb4ff15e2ee10d5b76cf6e0afe62e82474bc8b8703',
  overheat_blast: '417df143f4f4098871992e103b9419bbc676513afa803025de0548ed94c85838',
  throttle_up_t3: 'e49b0228c406986d56feb91ad460fb50ebd04bf1e62b33e3802d5df116e77644',
  throttle_down_t0: '707f0cc5479c584e6297768ba483f76e643a87cb55b7c54e85bf31d77066690a',
  redline_warn_default: '94e109a44de6b6481e1c43a5ebd16d84850deb1a0a7e87b4c40d977c7ff76a0e',
  redline_warn_095: '35e34de82a55b153897c4bb78dc0da792e8f0249deed322c8ed08d985499e161',
  mortar_detonate_cross: 'ed5d6d1cb10bc1e4cbd40d4413e60a9049415da81104a1a4fab4971d11a4bc9d',
  turret_hit_after_mortar: '012192b672f76ad2af8e4228932e237bd1dfdd51bcc20d5c5f8dc025dd5f27b4',
  deployable_cannon_cross: 'be3f52a01eec457b656a8d49162aba6078e12b150bc622cb68172cea86408eec',
  volatile_after_cannon: 'b05a015e75556f52cbbc52f8d58109a33aee2fad7fd4aef3cc2200ad1602d11f',
};

// All 33 combat SFX methods (19 from R37-B + 14 newly converted in R38-A)
const ALL_33_ZERO_GC_COMBAT_METHODS = [
  // R37-B (19 methods)
  'playFire(',
  'playTurretFire(',
  'playMortarDetonate(',
  'playBladeHoverOrReturn(',
  'playHit(',
  'playKill(',
  'playBarrierDeflect(',
  'playShieldBlockClang(',
  'playGuardrailBounce(',
  'playOverkillBlast(',
  'playEmberDetonate(',
  'playArcChain(',
  'playShieldDischarge(',
  'playDeployableSpawn(',
  'playDeployableFire(',
  'playQuenchCone(',
  'playFuelAirBlast(',
  'playBulwarkSlam(',
  'playPainShackleLink(',
  // R38-A (14 newly converted methods)
  'playTurretHit(',
  'playOverheat(',
  'playOverheatBlast(',
  'playThrottleChange(',
  'playRedlineEnter(',
  'playRedlineWarnPulse(',
  'playHeatVent(',
  'playOverheatLockedClick(',
  'playOverheatMisfireClick(',
  'playSpitterAcidSpit(',
  'playSplitterRupture(',
  'playHeatHexBolt(',
  'playVolatileDetonate(',
  'playAsherEnrage(',
] as const;

afterEach(() => {
  vi.restoreAllMocks();
});

describe('R38-A Complete Audio Zero-GC & Pierce Coalescing ([R41-J1] & [R41-J2])', () => {
  it('enforces true zero-GC scalar Mulberry32 PRNG (nextRandom & populateNoiseBuffers) and zero inline array/object allocations across all 33 combat SFX methods ([R41-J1])', () => {
    const sourcePath = resolve(process.cwd(), 'src/audio/soundEngine.ts');
    const source = readFileSync(sourcePath, 'utf8');

    // 1. mulberry32Step helper returning { state, value } objects must be completely eliminated
    expect(source).not.toContain('mulberry32Step');

    // 2. nextRandom() must mutate this.rngState in place with zero object allocations
    const nextRandomBody = extractMethodBody(source, 'private nextRandom(');
    expect(nextRandomBody).not.toMatch(/\breturn\s*\{/);
    expect(nextRandomBody).not.toContain('mulberry32Step');
    expect(nextRandomBody).toContain('0x6d2b79f5');
    expect(nextRandomBody).toContain('Math.imul');

    // 3. populateNoiseBuffers() must run an allocation-free scalar Mulberry32 loop (zero { state, value } & zero closure)
    const populateBody = extractMethodBody(source, 'private populateNoiseBuffers(');
    expect(populateBody).not.toContain('mulberry32Step');
    expect(populateBody).not.toMatch(/=>/);
    expect(populateBody).not.toMatch(/\breturn\s*\{/);
    expect(populateBody).toContain('0x6d2b79f5');
    expect(populateBody).toContain('Math.imul');

    // 4. All 33 combat SFX methods (19 from R37-B + 14 newly converted) must allocate ZERO inline tones[]/noises[]/filter objects
    expect(ALL_33_ZERO_GC_COMBAT_METHODS.length).toBe(33);
    const offendingMethods: string[] = [];
    for (const methodSig of ALL_33_ZERO_GC_COMBAT_METHODS) {
      const body = extractMethodBody(source, methodSig);
      expect(body, `${methodSig} must call this.renderVoice`).toContain('this.renderVoice(');

      const hasInlineTones = /this\.renderVoice\s*\(\s*\[/.test(body);
      const hasInlineNoises = /this\.renderVoice\s*\([^)]*,\s*\[/.test(body);
      const hasLocalTonesArray = /\bToneLayerSpec\[\]\s*=\s*\[/.test(body);
      const hasInlinePush = /\.push\s*\(\s*\{/.test(body);
      const hasInlineFilterObj = /\bfilter\s*:\s*\{/.test(body);

      if (
        hasInlineTones ||
        hasInlineNoises ||
        hasLocalTonesArray ||
        hasInlinePush ||
        hasInlineFilterObj
      ) {
        offendingMethods.push(methodSig);
      }
    }
    expect(offendingMethods).toEqual([]);

    // 5. Hygiene redlines across src/audio/soundEngine.ts
    expect(source).not.toMatch(/\bany\b/);
    expect(source).not.toMatch(/@ts-ignore|eslint-disable|console\.log|Math\.random/);
    expect(source).not.toMatch(/Set\s*<\s*ActiveVoiceHandle\s*>/);
    expect(source).not.toMatch(/for\s*\([^)]*\bof\s+this\.activeVoiceHandles\b/);
    expect(source).not.toMatch(/\bwave\b|\bWave\b|\bzombie\b|僵尸|丧尸/);
  });

  it('produces 100% bit-exact white and pink noise buffers across 44.1kHz and 48kHz unlock() with zero PRNG object allocations ([R41-J1])', async () => {
    for (const [key, golden] of Object.entries(GOLDEN_NOISE_BUFFER_DIGESTS)) {
      const ctx = new CaptureAudioContext(golden.sr);
      const engine = new ProceduralSoundEngine({
        contextFactory: () => ctx,
        seed: golden.seed,
      });
      engine.unlock();

      expect(ctx.createdBuffers.length, `${key} buffer count`).toBe(2);
      const whiteBuf = ctx.createdBuffers[0]!;
      const pinkBuf = ctx.createdBuffers[1]!;
      expect(whiteBuf.kind).toBe('white');
      expect(pinkBuf.kind).toBe('pink');
      expect(whiteBuf.length).toBe(golden.len);
      expect(pinkBuf.length).toBe(golden.len);

      expect(await sha256Float32(whiteBuf.data), `${key} white noise SHA-256`).toBe(golden.white);
      expect(await sha256Float32(pinkBuf.data), `${key} pink noise SHA-256`).toBe(golden.pink);
      engine.dispose();
    }
  });

  it('preserves 100% bit-exact acoustic parity across all 14 newly converted combat SFX methods (21 variants) ([R41-J1])', async () => {
    const cases: ReadonlyArray<{ readonly key: string; readonly run: (e: ProceduralSoundEngine) => boolean }> = [
      { key: 'playTurretHit', run: (e) => e.playTurretHit() },
      { key: 'playOverheat:entered', run: (e) => e.playOverheat(true) },
      { key: 'playOverheat:exited', run: (e) => e.playOverheat(false) },
      { key: 'playOverheatBlast', run: (e) => e.playOverheatBlast() },
      { key: 'playThrottleChange:tier0_down', run: (e) => e.playThrottleChange(0, 1) },
      { key: 'playThrottleChange:tier1_up', run: (e) => e.playThrottleChange(1, 0) },
      { key: 'playThrottleChange:tier2_flat', run: (e) => e.playThrottleChange(2, 2) },
      { key: 'playThrottleChange:tier3_up', run: (e) => e.playThrottleChange(3, 2) },
      { key: 'playRedlineEnter', run: (e) => e.playRedlineEnter() },
      { key: 'playRedlineWarnPulse:default', run: (e) => e.playRedlineWarnPulse() },
      { key: 'playRedlineWarnPulse:heat095', run: (e) => e.playRedlineWarnPulse(0.95) },
      { key: 'playRedlineWarnPulse:heat100', run: (e) => e.playRedlineWarnPulse(1.0) },
      { key: 'playHeatVent:manual', run: (e) => e.playHeatVent(false) },
      { key: 'playHeatVent:kill', run: (e) => e.playHeatVent(true) },
      { key: 'playOverheatLockedClick', run: (e) => e.playOverheatLockedClick() },
      { key: 'playOverheatMisfireClick', run: (e) => e.playOverheatMisfireClick() },
      { key: 'playSpitterAcidSpit', run: (e) => e.playSpitterAcidSpit() },
      { key: 'playSplitterRupture', run: (e) => e.playSplitterRupture() },
      { key: 'playHeatHexBolt', run: (e) => e.playHeatHexBolt() },
      { key: 'playVolatileDetonate', run: (e) => e.playVolatileDetonate() },
      { key: 'playAsherEnrage', run: (e) => e.playAsherEnrage() },
    ];

    expect(cases.length).toBe(21);

    for (const c of cases) {
      const golden = GOLDEN_ISOLATED_DIGESTS[c.key];
      expect(golden, `Missing golden entry for ${c.key}`).toBeDefined();
      const snap = captureIsolated(c.run);
      expect(snap.played, `${c.key} must play`).toBe(true);
      expect(snap.oscs.length, `${c.key} osc count`).toBe(golden!.oscs);
      expect(snap.noises.length, `${c.key} noise count`).toBe(golden!.noises);
      expect(await sha256Json(snap), `${c.key} bit-exact acoustic digest`).toBe(golden!.sha256);
    }
  });

  it('guarantees zero stale scratch leakage and bit-exact parity across a 24-step interleaved sequence of all 14 newly converted methods + R37-B cross-transitions ([R41-J1])', async () => {
    const ctx = new CaptureAudioContext(44100);
    const engine = new ProceduralSoundEngine({
      contextFactory: () => ctx,
      maxVoices: 64,
      seed: 0x41a99,
    });
    engine.unlock();
    ctx.markGraphInitialized();

    const steps: ReadonlyArray<{ readonly label: string; readonly run: () => boolean }> = [
      { label: 'turret_hit', run: () => engine.playTurretHit() },
      { label: 'overheat_entered', run: () => engine.playOverheat(true) },
      { label: 'heat_hex_bolt', run: () => engine.playHeatHexBolt() },
      { label: 'overheat_exited', run: () => engine.playOverheat(false) },
      { label: 'redline_warn_100', run: () => engine.playRedlineWarnPulse(1.0) },
      { label: 'volatile_detonate', run: () => engine.playVolatileDetonate() },
      { label: 'redline_enter', run: () => engine.playRedlineEnter() },
      { label: 'overheat_misfire', run: () => engine.playOverheatMisfireClick() },
      { label: 'asher_enrage', run: () => engine.playAsherEnrage() },
      { label: 'throttle_flat_t2', run: () => engine.playThrottleChange(2, 2) },
      { label: 'overheat_locked_click', run: () => engine.playOverheatLockedClick() },
      { label: 'splitter_rupture', run: () => engine.playSplitterRupture() },
      { label: 'heat_vent_kill', run: () => engine.playHeatVent(true) },
      { label: 'heat_vent_manual', run: () => engine.playHeatVent(false) },
      { label: 'spitter_acid_spit', run: () => engine.playSpitterAcidSpit() },
      { label: 'overheat_blast', run: () => engine.playOverheatBlast() },
      { label: 'throttle_up_t3', run: () => engine.playThrottleChange(3, 2) },
      { label: 'throttle_down_t0', run: () => engine.playThrottleChange(0, 1) },
      { label: 'redline_warn_default', run: () => engine.playRedlineWarnPulse() },
      { label: 'redline_warn_095', run: () => engine.playRedlineWarnPulse(0.95) },
      { label: 'mortar_detonate_cross', run: () => engine.playMortarDetonate(95) },
      { label: 'turret_hit_after_mortar', run: () => engine.playTurretHit() },
      { label: 'deployable_cannon_cross', run: () => engine.playDeployableSpawn('shoulder_autocannon') },
      { label: 'volatile_after_cannon', run: () => engine.playVolatileDetonate() },
    ];

    const captured: Record<string, VoiceSnapshot> = {};
    for (const step of steps) {
      ctx.currentTime += 1.0;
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

    expect(await sha256Json(captured)).toBe(GOLDEN_INTERLEAVED_FULL_SHA256);

    // Targeted anti-leakage checks across high-risk scratch transitions:
    // 1. overheat_entered immediately after turret_hit (filters on tone1 & tone2, +150ms offset on tone2)
    const overheatAfterTurretHit = captured['overheat_entered']!;
    expect(overheatAfterTurretHit.oscs.map((o) => o.filter !== null)).toEqual([false, false]);
    expect(overheatAfterTurretHit.oscs[0]!.startedAt).toBe(overheatAfterTurretHit.oscs[1]!.startedAt);

    // 2. overheat_exited immediately after heat_hex_bolt (filtered tone0, 2 noises with +25ms offset on noise1)
    const exitAfterHeatHex = captured['overheat_exited']!;
    expect(exitAfterHeatHex.oscs.length).toBe(1);
    expect(exitAfterHeatHex.oscs[0]!.filter).toBeNull();
    expect(exitAfterHeatHex.noises.length).toBe(0);

    // 3. volatile_detonate immediately after redline_warn_100 (2 filtered tones, +40ms offset on tone1)
    const volatileAfterWarn = captured['volatile_detonate']!;
    expect(volatileAfterWarn.oscs.map((o) => o.filter !== null)).toEqual([false, false]);
    expect(volatileAfterWarn.oscs[0]!.startedAt).toBe(volatileAfterWarn.oscs[1]!.startedAt);

    // 4. throttle_flat_t2 immediately after asher_enrage (swept filtered tone0, swept pink bandpass noise0)
    const flatThrottleAfterEnrage = captured['throttle_flat_t2']!;
    expect(flatThrottleAfterEnrage.oscs[0]!.filter).toBeNull();
    expect(flatThrottleAfterEnrage.oscs[0]!.freqOps.length).toBe(1); // no leaked endHz
    expect(flatThrottleAfterEnrage.noises[0]!.color).toBe('white');
    expect(flatThrottleAfterEnrage.noises[0]!.filter!.type).toBe('highpass');
    expect(flatThrottleAfterEnrage.noises[0]!.filter!.freqOps.length).toBe(1); // no leaked endHz

    // 5. volatile_after_cannon immediately after deployable_cannon_cross (3 filtered tones, staggered offsets)
    const volatileAfterCannon = captured['volatile_after_cannon']!;
    expect(volatileAfterCannon.oscs.map((o) => o.filter !== null)).toEqual([false, false]);
    expect(volatileAfterCannon.oscs[0]!.startedAt).toBe(volatileAfterCannon.oscs[1]!.startedAt);

    ctx.triggerAllEnded();
    expect(engine.getTelemetry().activeVoices).toBe(0);
    for (const node of ctx.allVoiceNodes) {
      expect(node.disconnectCount).toBeGreaterThanOrEqual(1);
    }
    engine.dispose();
  });

  it('coalesces same-tick piercing hit events to max piercedCount + matching hardness so piercedCount>=2 harmonic ping is never swallowed, while preserving Option A telemetry & simultaneous crit/armored/normal hits ([R41-J2])', () => {
    const seed = 0x41b01;

    // 1. Direct reference for piercedCount = 5, hardness = 0.72
    const refCtx = new CaptureAudioContext(44100);
    const refEngine = new ProceduralSoundEngine({ contextFactory: () => refCtx, seed });
    refEngine.unlock();
    expect(
      refEngine.playHit({
        isCrit: false,
        armorMitigated: false,
        hardness: 0.72,
        piercedCount: 5,
      }),
    ).toBe(true);
    const refSnap = sliceVoiceSnapshot(refCtx, true, 0, 0);
    expect(refSnap.oscs.length).toBe(2);
    expect(refSnap.noises.length).toBe(1);
    refEngine.dispose();

    // 2. Bug case: same-tick [hit(piercedCount=1, hardness=0.2), hit(piercedCount=5, hardness=0.72)]
    // Previously piercedCount=1 claimed hit:pierce (18ms throttle) with 1 osc and dropped piercedCount=5's 880*1.30Hz harmonic ping!
    const batchCtx = new CaptureAudioContext(44100);
    const batchEngine = new ProceduralSoundEngine({ contextFactory: () => batchCtx, seed });
    batchEngine.unlock();
    batchCtx.markGraphInitialized();

    const playHitSpy = vi.spyOn(batchEngine, 'playHit');
    batchEngine.consumeSimEvents([
      makeHitEvent(10, 0, { piercedCount: 1, hardness: 0.2 }),
      makeHitEvent(10, 1, { piercedCount: 5, hardness: 0.72 }),
    ]);

    expect(playHitSpy).toHaveBeenCalledTimes(1);
    expect(batchEngine.getTelemetry().playedCount).toBe(1);
    expect(batchEngine.getTelemetry().throttledCount).toBe(1); // Option A: 1 suppressed duplicate pierced hit

    const batchSnap = sliceVoiceSnapshot(batchCtx, true, 0, 0);
    expect(batchSnap.oscs.length).toBe(2);
    expect(batchSnap.noises.length).toBe(1);
    // Verify exact 880 * (1 + 5 * 0.06) = 1144 Hz harmonic ping oscillator + Q=6.0 bandpass filter
    const pingOsc = batchSnap.oscs[1]!;
    expect(pingOsc.type).toBe('sine');
    expect(pingOsc.freqOps[0]!.value).toBeCloseTo(880 * 1.3, 4);
    expect(pingOsc.filter?.type).toBe('bandpass');
    expect(pingOsc.filter?.qOps[0]?.value).toBeCloseTo(6.0, 4);
    // 100% bit-exact match with direct playHit({ piercedCount: 5, hardness: 0.72 })
    expect(batchSnap).toEqual(refSnap);
    batchCtx.triggerAllEnded();
    expect(batchEngine.getTelemetry().activeVoices).toBe(0);
    batchEngine.dispose();

    // 3. Multi-target unordered batch [1, 4, 2, 5, 3] -> plays pierce=5 once, throttles 4 duplicates
    const multiCtx = new CaptureAudioContext(44100);
    const multiEngine = new ProceduralSoundEngine({ contextFactory: () => multiCtx, seed });
    multiEngine.unlock();
    multiEngine.consumeSimEvents([
      makeHitEvent(12, 0, { piercedCount: 1, hardness: 0.1 }),
      makeHitEvent(12, 1, { piercedCount: 4, hardness: 0.4 }),
      makeHitEvent(12, 2, { piercedCount: 2, hardness: 0.2 }),
      makeHitEvent(12, 3, { piercedCount: 5, hardness: 0.72 }),
      makeHitEvent(12, 4, { piercedCount: 3, hardness: 0.3 }),
    ]);
    expect(multiEngine.getTelemetry().playedCount).toBe(1);
    expect(multiEngine.getTelemetry().throttledCount).toBe(4);
    expect(sliceVoiceSnapshot(multiCtx, true, 0, 0)).toEqual(refSnap);
    multiEngine.dispose();

    // 4. Simultaneous crit + armored + normal + pierced(1, 5) in the same batch:
    // ALL 4 distinct hit categories play without cross-throttling or scratch leakage!
    const mixedCtx = new CaptureAudioContext(44100);
    const mixedEngine = new ProceduralSoundEngine({ contextFactory: () => mixedCtx, seed });
    mixedEngine.unlock();
    mixedCtx.markGraphInitialized();

    const mixedSpy = vi.spyOn(mixedEngine, 'playHit');
    mixedEngine.consumeSimEvents([
      makeHitEvent(20, 0, { piercedCount: 1, hardness: 0.2 }),
      makeHitEvent(20, 1, { isCrit: true, piercedCount: 2, hardness: 0.5 }),
      makeHitEvent(20, 2, { armorMitigated: 10, piercedCount: 3, hardness: 1.0 }),
      makeHitEvent(20, 3, { piercedCount: 0, hardness: 0.35 }),
      makeHitEvent(20, 4, { piercedCount: 5, hardness: 0.72 }),
    ]);

    // 4 calls to playHit: crit, armored, normal (immediate) + 1 coalesced pierce(5) at flush
    expect(mixedSpy).toHaveBeenCalledTimes(4);
    expect(mixedEngine.getTelemetry().playedCount).toBe(4);
    expect(mixedEngine.getTelemetry().throttledCount).toBe(1);
    // Total oscillators: crit(2) + armored(2) + normal(1) + pierce5(2) = 7
    expect(mixedCtx.oscs.length).toBe(7);
    // Total noise sources: crit(0) + armored(1) + normal(1) + pierce5(1) = 3
    expect(mixedCtx.bufs.length).toBe(3);
    // Final voice flushed is pierce=5 -> its harmonic ping oscillator is the last osc at 880 * 1.30 Hz
    const finalPingOsc = mixedCtx.oscs[mixedCtx.oscs.length - 1]!;
    expect(finalPingOsc.type).toBe('sine');
    expect(finalPingOsc.frequency.ops[0]!.value).toBeCloseTo(880 * 1.3, 4);

    mixedCtx.triggerAllEnded();
    expect(mixedEngine.getTelemetry().activeVoices).toBe(0);
    for (const node of mixedCtx.allVoiceNodes) {
      expect(node.disconnectCount).toBeGreaterThanOrEqual(1);
    }
    mixedEngine.dispose();

    // 5. Boundary sanitization: NaN / -2 / 0.5 / +Infinity stay normal hits (hit:normal), while 999 clamps to pierce=6
    const edgeCtx = new CaptureAudioContext(44100);
    const edgeEngine = new ProceduralSoundEngine({ contextFactory: () => edgeCtx, seed });
    edgeEngine.unlock();
    edgeEngine.consumeSimEvents([
      makeHitEvent(30, 0, { piercedCount: Number.NaN, hardness: 0.3 }),
      makeHitEvent(30, 1, { piercedCount: 0.5, hardness: 0.3 }),
      makeHitEvent(30, 2, { piercedCount: -2, hardness: 0.3 }),
      makeHitEvent(30, 3, { piercedCount: Number.POSITIVE_INFINITY, hardness: 0.3 }),
    ]);
    // 1 normal hit played (1 osc + 1 noise), 3 throttled by HIT_NORMAL_THROTTLE_MS
    expect(edgeEngine.getTelemetry().playedCount).toBe(1);
    expect(edgeEngine.getTelemetry().throttledCount).toBe(3);
    expect(edgeCtx.oscs.length).toBe(1);

    edgeCtx.currentTime += 0.1;
    const oscBeforeCap = edgeCtx.oscs.length;
    edgeEngine.consumeSimEvents([
      makeHitEvent(31, 0, { piercedCount: 1, hardness: 0.2 }),
      makeHitEvent(31, 1, { piercedCount: 999, hardness: 0.8 }),
    ]);
    const capOscs = edgeCtx.oscs.slice(oscBeforeCap);
    expect(capOscs.length).toBe(2);
    expect(capOscs[1]!.frequency.ops[0]!.value).toBeCloseTo(880 * 1.36, 4);
    edgeEngine.dispose();
  });

  it('does not credit spurious throttledCount when synthesis becomes unavailable mid-batch before deferred pierced-hit flush ([R41-J2])', () => {
    const midBatchEvents: readonly SimEvent[] = [
      makeHitEvent(40, 0, { piercedCount: 1, hardness: 0.2 }),
      makeHitEvent(40, 1, { piercedCount: 4, hardness: 0.5 }),
      makeHitEvent(40, 2, { piercedCount: 5, hardness: 0.72 }),
      {
        type: 'turret_hit',
        tick: 40,
        targetId: 901,
        damage: 10,
        remainingHp: 90,
        sourceX: 270,
        sourceY: 740,
      },
    ];

    // (a1) Mid-batch AudioContext transition to 'suspended' before deferred pierced-hit flush
    const suspendCtx = new CaptureAudioContext(44100);
    const suspendEngine = new ProceduralSoundEngine({
      contextFactory: () => suspendCtx,
      seed: 0x41d01,
    });
    suspendEngine.unlock();
    const origSuspendTurretHit = suspendEngine.playTurretHit.bind(suspendEngine);
    vi.spyOn(suspendEngine, 'playTurretHit').mockImplementationOnce(() => {
      const played = origSuspendTurretHit();
      suspendCtx.state = 'suspended';
      return played;
    });
    const suspendPlayHitSpy = vi.spyOn(suspendEngine, 'playHit');
    suspendEngine.consumeSimEvents(midBatchEvents);
    expect(suspendEngine.getTelemetry().playedCount).toBe(1);
    expect(suspendEngine.getTelemetry().throttledCount).toBe(0);
    expect(suspendPlayHitSpy).not.toHaveBeenCalled();
    suspendEngine.dispose();

    // (a2) Mid-batch mute before deferred pierced-hit flush
    const muteCtx = new CaptureAudioContext(44100);
    const muteEngine = new ProceduralSoundEngine({
      contextFactory: () => muteCtx,
      seed: 0x41d02,
    });
    muteEngine.unlock();
    const origMuteTurretHit = muteEngine.playTurretHit.bind(muteEngine);
    vi.spyOn(muteEngine, 'playTurretHit').mockImplementationOnce(() => {
      const played = origMuteTurretHit();
      muteEngine.setMuted(true);
      return played;
    });
    const mutePlayHitSpy = vi.spyOn(muteEngine, 'playHit');
    muteEngine.consumeSimEvents(midBatchEvents);
    expect(muteEngine.getTelemetry().playedCount).toBe(1);
    expect(muteEngine.getTelemetry().throttledCount).toBe(0);
    expect(mutePlayHitSpy).not.toHaveBeenCalled();
    muteEngine.dispose();

    // (a3) Mid-batch dispose before deferred pierced-hit flush
    const disposeCtx = new CaptureAudioContext(44100);
    const disposeEngine = new ProceduralSoundEngine({
      contextFactory: () => disposeCtx,
      seed: 0x41d03,
    });
    disposeEngine.unlock();
    const origTurretHit = disposeEngine.playTurretHit.bind(disposeEngine);
    vi.spyOn(disposeEngine, 'playTurretHit').mockImplementationOnce(() => {
      const played = origTurretHit();
      disposeEngine.dispose();
      return played;
    });
    const disposePlayHitSpy = vi.spyOn(disposeEngine, 'playHit');
    disposeEngine.consumeSimEvents(midBatchEvents);
    expect(disposeEngine.getTelemetry().playedCount).toBe(1);
    expect(disposeEngine.getTelemetry().throttledCount).toBe(0);
    expect(disposePlayHitSpy).not.toHaveBeenCalled();
  });

  it('does not credit spurious throttledCount when deferred pierced-hit playHit throws in WebAudio ([R41-J2])', () => {
    const faultCtx = new CaptureAudioContext(44100);
    const faultEngine = new ProceduralSoundEngine({
      contextFactory: () => faultCtx,
      seed: 0x41d04,
    });
    faultEngine.unlock();
    faultCtx.markGraphInitialized();
    vi.spyOn(faultCtx, 'createOscillator').mockImplementationOnce(() => {
      throw new Error('simulated WebAudio oscillator failure');
    });
    const faultPlayHitSpy = vi.spyOn(faultEngine, 'playHit');
    faultEngine.consumeSimEvents([
      makeHitEvent(50, 0, { piercedCount: 1, hardness: 0.2 }),
      makeHitEvent(50, 1, { piercedCount: 3, hardness: 0.45 }),
      makeHitEvent(50, 2, { piercedCount: 5, hardness: 0.72 }),
    ]);
    expect(faultPlayHitSpy).toHaveBeenCalledTimes(1);
    expect(faultEngine.getTelemetry().playedCount).toBe(0);
    expect(faultEngine.getTelemetry().throttledCount).toBe(0);
    expect(faultEngine.getTelemetry().activeVoices).toBe(0);

    // Recovery after fault: next pierced batch plays cleanly, and subsequent within-window batch accounts all throttles
    faultEngine.consumeSimEvents([
      makeHitEvent(51, 0, { piercedCount: 1, hardness: 0.2 }),
      makeHitEvent(51, 1, { piercedCount: 4, hardness: 0.6 }),
    ]);
    expect(faultEngine.getTelemetry().playedCount).toBe(1);
    expect(faultEngine.getTelemetry().throttledCount).toBe(1);

    faultCtx.currentTime += 0.005; // 5ms < 18ms HIT_PIERCE_THROTTLE_MS
    faultEngine.consumeSimEvents([
      makeHitEvent(52, 0, { piercedCount: 1, hardness: 0.2 }),
      makeHitEvent(52, 1, { piercedCount: 2, hardness: 0.3 }),
      makeHitEvent(52, 2, { piercedCount: 5, hardness: 0.72 }),
    ]);
    expect(faultEngine.getTelemetry().playedCount).toBe(1);
    expect(faultEngine.getTelemetry().throttledCount).toBe(4);

    faultCtx.triggerAllEnded();
    expect(faultEngine.getTelemetry().activeVoices).toBe(0);
    for (const node of faultCtx.allVoiceNodes) {
      expect(node.disconnectCount).toBeGreaterThanOrEqual(1);
    }
    faultEngine.dispose();
  });

  it('survives a 60-tick 60Hz multi-pierce + combat-SFX storm with zero Set iterators, zero Array copy helpers, bounded MAX_VOICES, and leak-free cleanup', () => {
    const ctx = new CaptureAudioContext(44100);
    const engine = new ProceduralSoundEngine({ contextFactory: () => ctx, seed: 0x41c01 });
    engine.unlock();
    ctx.markGraphInitialized();

    const setIterSpy = vi.spyOn(Set.prototype, Symbol.iterator);
    const setValuesSpy = vi.spyOn(Set.prototype, 'values');
    const filterSpy = vi.spyOn(Array.prototype, 'filter');
    const mapSpy = vi.spyOn(Array.prototype, 'map');
    const sliceSpy = vi.spyOn(Array.prototype, 'slice');
    const sortSpy = vi.spyOn(Array.prototype, 'sort');

    const batch: readonly SimEvent[] = [
      makeHitEvent(1, 0, { piercedCount: 1, hardness: 0.2 }),
      makeHitEvent(1, 1, { piercedCount: 3, hardness: 0.5 }),
      makeHitEvent(1, 2, { piercedCount: 5, hardness: 0.8 }),
      makeHitEvent(1, 3, { isCrit: true, piercedCount: 0, hardness: 0.5 }),
      makeHitEvent(1, 4, { armorMitigated: 8, piercedCount: 0, hardness: 1.0 }),
      {
        type: 'turret_hit',
        tick: 1,
        targetId: 901,
        damage: 10,
        remainingHp: 90,
        sourceX: 270,
        sourceY: 740,
      },
      { type: 'overheat', tick: 1, entered: true },
      { type: 'overheat_blast', tick: 1, x: 270, y: 780, radius: 140, hitCount: 3 },
    ];

    for (let tick = 0; tick < 60; tick += 1) {
      ctx.currentTime = 1.0 + tick / 60;
      engine.consumeSimEvents(batch);
      if (tick % 4 === 0) engine.playThrottleChange((tick / 4) % 4, ((tick / 4) + 3) % 4);
      if (tick % 8 === 0) engine.playRedlineEnter();
      if (tick % 6 === 0) engine.playRedlineWarnPulse(0.92 + (tick % 8) * 0.01);
      if (tick % 5 === 0) engine.playHeatVent(tick % 10 === 0);
      if (tick % 7 === 0) engine.playOverheatLockedClick();
      if (tick % 9 === 0) engine.playOverheatMisfireClick();
      if (tick % 3 === 0) engine.playSpitterAcidSpit();
      if (tick % 4 === 0) engine.playSplitterRupture();
      if (tick % 5 === 0) engine.playHeatHexBolt();
      if (tick % 6 === 0) engine.playVolatileDetonate();
      if (tick % 7 === 0) engine.playAsherEnrage();

      expect(engine.getTelemetry().activeVoices).toBeLessThanOrEqual(MAX_VOICES);
    }

    expect(setIterSpy).not.toHaveBeenCalled();
    expect(setValuesSpy).not.toHaveBeenCalled();
    expect(filterSpy).not.toHaveBeenCalled();
    expect(mapSpy).not.toHaveBeenCalled();
    expect(sliceSpy).not.toHaveBeenCalled();
    expect(sortSpy).not.toHaveBeenCalled();
    expect(engine.getTelemetry().playedCount).toBeGreaterThan(80);

    ctx.triggerAllEnded();
    expect(engine.getTelemetry().activeVoices).toBe(0);
    for (const node of ctx.allVoiceNodes) {
      expect(node.disconnectCount).toBeGreaterThanOrEqual(1);
    }
    engine.dispose();
  });

  it('pools voice handles and onended callbacks across 200 multi-layer voices with bounded callback cardinality, preemption, start/stop fault rollback, zero node retention, and clean dispose', () => {
    const maxVoices = 4;
    const maxLayersPerVoice = 6; // playCinderBroodSplit uses 4 tones + 2 noises = 6 layers
    const ctx = new CaptureAudioContext(44100);
    const engine = new ProceduralSoundEngine({
      contextFactory: () => ctx,
      maxVoices,
      seed: 0x41e01,
    });
    engine.unlock();
    ctx.markGraphInitialized();

    const origCreateOsc = ctx.createOscillator.bind(ctx);
    let sourceCursor = 0;

    for (let i = 0; i < 200; i += 1) {
      // Inject start() failure on 2nd oscillator at iteration 30
      if (i === 30) {
        ctx.currentTime += 0.3;
        const nodesBefore = ctx.allVoiceNodes.length;
        const oscsBefore = ctx.oscs.length;
        let oscCreatedInFault = 0;
        const oscSpy = vi.spyOn(ctx, 'createOscillator').mockImplementation(() => {
          const osc = origCreateOsc();
          oscCreatedInFault += 1;
          if (oscCreatedInFault === 2) {
            osc.throwOnStart = true;
          }
          return osc;
        });
        const played = engine.playVolatileDetonate();
        oscSpy.mockRestore();

        expect(played).toBe(false);
        expect(ctx.oscs.length - oscsBefore).toBe(2);
        // First oscillator started before 2nd threw -> must be stopped & disconnected
        expect(ctx.oscs[oscsBefore]!.stopCalls).toBeGreaterThanOrEqual(2);
        expect(ctx.oscs[oscsBefore]!.onended).toBeNull();
        // Second oscillator never started -> must NOT have stop called, must be disconnected
        expect(ctx.oscs[oscsBefore + 1]!.stopCalls).toBe(0);
        for (let n = nodesBefore; n < ctx.allVoiceNodes.length; n += 1) {
          expect(ctx.allVoiceNodes[n]!.disconnectCount).toBeGreaterThanOrEqual(1);
        }
        sourceCursor = ctx.allSources.length;
        continue;
      }

      // Inject stop() failure on 1st oscillator at iteration 60
      if (i === 60) {
        ctx.currentTime += 0.3;
        const nodesBefore = ctx.allVoiceNodes.length;
        const oscsBefore = ctx.oscs.length;
        const oscSpy = vi.spyOn(ctx, 'createOscillator').mockImplementationOnce(() => {
          const osc = origCreateOsc();
          osc.throwOnStop = true;
          return osc;
        });
        const played = engine.playOverheat(true);
        oscSpy.mockRestore();

        expect(played).toBe(false);
        // 1st osc started then threw on stop() -> rollback calls safeStop() + disconnect()
        expect(ctx.oscs[oscsBefore]!.stopCalls).toBeGreaterThanOrEqual(2);
        expect(ctx.oscs[oscsBefore]!.onended).toBeNull();
        for (let n = nodesBefore; n < ctx.allVoiceNodes.length; n += 1) {
          expect(ctx.allVoiceNodes[n]!.disconnectCount).toBeGreaterThanOrEqual(1);
        }
        sourceCursor = ctx.allSources.length;
        continue;
      }

      // Exercise natural onended reclamation periodically
      if (i % 7 === 0) {
        for (let s = sourceCursor; s < ctx.allSources.length; s += 1) {
          ctx.allSources[s]?.triggerEnded();
        }
        sourceCursor = ctx.allSources.length;
      }

      // Exercise full-capacity preemption bursts every 11 iterations (same timestamp, P1/P2 -> P3/P4)
      if (i % 11 === 0) {
        ctx.currentTime += 1.2;
        engine.playHit({ isCrit: false, armorMitigated: false, piercedCount: 0 });
        engine.playHit({ isCrit: false, armorMitigated: true, piercedCount: 0 });
        engine.playHit({ isCrit: true, armorMitigated: false, piercedCount: 0 });
        engine.playFlareSkitterPounce();
        expect(engine.getTelemetry().activeVoices).toBe(maxVoices);
        // P3/P4 voices preempt lowest-priority active voices
        expect(engine.playCinderBroodSplit()).toBe(true);
        expect(engine.getTelemetry().activeVoices).toBe(maxVoices);
        expect(engine.playBossWarningHorn(i)).toBe(true);
        expect(engine.getTelemetry().activeVoices).toBe(maxVoices);
        continue;
      }

      // Regular multi-layer voices spaced past individual cooldowns
      ctx.currentTime += 0.2;
      const variant = i % 7;
      if (variant === 0) {
        engine.playCinderBroodSplit(); // 4 tones + 2 noises = 6 layers
      } else if (variant === 1) {
        engine.playFlareSkitterDetonate(true); // 3 tones + 2 noises = 5 layers
      } else if (variant === 2) {
        engine.playVolatileDetonate(); // 2 tones + 1 noise = 3 layers
      } else if (variant === 3) {
        engine.playOverheat(true); // 2 tones + 1 noise = 3 layers
      } else if (variant === 4) {
        engine.playFlareSkitterPounce(); // 2 tones + 1 noise = 3 layers
      } else if (variant === 5) {
        engine.playBossSpawn(i); // 2 tones + 1 noise = 3 layers
      } else {
        engine.playHit({ isCrit: false, armorMitigated: false, piercedCount: 3, hardness: 0.6 }); // 2 tones + 1 noise = 3 layers
      }

      expect(engine.getTelemetry().activeVoices).toBeLessThanOrEqual(maxVoices);
    }

    const telemetry = engine.getTelemetry();
    expect(telemetry.playedCount).toBeGreaterThanOrEqual(180);
    expect(ctx.onEndedAssignCount).toBeGreaterThanOrEqual(400);
    // Pooled onended handler reuse: strictly bounded cardinality <= (maxVoices + 2) * maxLayersPerVoice
    expect(ctx.uniqueOnEndedHandlers.size).toBeLessThanOrEqual(
      (maxVoices + 2) * maxLayersPerVoice,
    );

    // Static check: renderVoice, commitVoice, playBossWarningHorn, playBossSpawn allocate zero per-voice temp arrays or per-source closures
    const sourcePath = resolve(process.cwd(), 'src/audio/soundEngine.ts');
    const source = readFileSync(sourcePath, 'utf8');
    for (const methodSig of [
      'private renderVoice(',
      'private commitVoice(',
      'playBossWarningHorn(',
      'playBossSpawn(',
    ] as const) {
      const body = extractMethodBody(source, methodSig);
      expect(body, `${methodSig} must not allocate per-voice nodes[]`).not.toMatch(
        /const\s+nodes\s*:\s*AudioNodeLike\[\]\s*=\s*\[\]/,
      );
      expect(body, `${methodSig} must not allocate per-voice scheduledSources[]`).not.toMatch(
        /const\s+scheduledSources\b[^=]*=\s*\[\]/,
      );
      expect(body, `${methodSig} must not allocate per-voice startedSources[]`).not.toMatch(
        /const\s+startedSources\b[^=]*=\s*\[\]/,
      );
      expect(body, `${methodSig} must not create per-source onended arrow closures`).not.toMatch(
        /\.onended\s*=\s*\(\s*\)\s*=>/,
      );
    }

    // Trigger natural onended on all remaining sources -> zero active voices, all nodes disconnected
    ctx.triggerAllEnded();
    expect(engine.getTelemetry().activeVoices).toBe(0);
    for (let i = 0; i < ctx.allVoiceNodes.length; i += 1) {
      expect(ctx.allVoiceNodes[i]!.disconnectCount).toBeGreaterThanOrEqual(1);
    }
    for (let i = 0; i < ctx.allSources.length; i += 1) {
      expect(ctx.allSources[i]!.onended).toBeNull();
    }

    // Verify pooled slots retain ZERO strong references to released AudioNodes or sources
    const freePool = Reflect.get(engine, 'freeVoicePool') as ReadonlyArray<{
      readonly active: boolean;
      readonly nodeCount: number;
      readonly sourceCount: number;
      readonly nodes: ReadonlyArray<AudioNodeLike | null>;
      readonly sources: ReadonlyArray<{
        readonly source: AudioNodeLike | null;
        readonly ended: boolean;
      }>;
    } | null>;
    expect(Array.isArray(freePool)).toBe(true);
    let inspectedSlots = 0;
    for (let i = 0; i < freePool.length; i += 1) {
      const slot = freePool[i];
      if (slot === null || slot === undefined) {
        continue;
      }
      inspectedSlots += 1;
      expect(slot.active).toBe(false);
      expect(slot.nodeCount).toBe(0);
      expect(slot.sourceCount).toBe(0);
      for (let n = 0; n < slot.nodes.length; n += 1) {
        expect(slot.nodes[n]).toBeNull();
      }
      for (let s = 0; s < slot.sources.length; s += 1) {
        expect(slot.sources[s]!.source).toBeNull();
        expect(slot.sources[s]!.ended).toBe(true);
      }
    }
    expect(inspectedSlots).toBeGreaterThanOrEqual(maxVoices + 1);

    // Spawn an active voice then dispose(): active voice released, pool cleared, subsequent calls safe
    ctx.currentTime += 1.0;
    expect(engine.playCinderBroodSplit()).toBe(true);
    expect(engine.getTelemetry().activeVoices).toBe(1);
    engine.dispose();
    expect(engine.getTelemetry().activeVoices).toBe(0);
    expect(freePool.length).toBe(0);
    for (let i = 0; i < ctx.allVoiceNodes.length; i += 1) {
      expect(ctx.allVoiceNodes[i]!.disconnectCount).toBeGreaterThanOrEqual(1);
    }
    for (let i = 0; i < ctx.allSources.length; i += 1) {
      expect(ctx.allSources[i]!.onended).toBeNull();
    }
    // Idempotent second dispose & post-dispose play no-op
    expect(() => engine.dispose()).not.toThrow();
    expect(engine.playCinderBroodSplit()).toBe(false);
  });

  it('guards reused pooled voice slots with generation & source identity checks so delayed stale onended invocations cannot release a newer active voice', () => {
    const ctx = new CaptureAudioContext(44100);
    const engine = new ProceduralSoundEngine({
      contextFactory: () => ctx,
      maxVoices: 1,
      seed: 0x41e02,
    });
    engine.unlock();
    ctx.markGraphInitialized();

    // 1. Voice A (5 layers: 3 osc + 2 noise, priority 3)
    expect(engine.playFlareSkitterDetonate(true)).toBe(true);
    expect(engine.getTelemetry().activeVoices).toBe(1);
    const voiceASources = ctx.allSources.slice();
    expect(voiceASources.length).toBe(5);
    const staleBindings = voiceASources.map((src) => ({
      src,
      handler: src.onended!,
    }));
    for (const binding of staleBindings) {
      expect(typeof binding.handler).toBe('function');
    }

    // 2. Voice B (priority 4) preempts Voice A -> Voice A sources detached & onended nulled
    const voiceBSourceStart = ctx.allSources.length;
    const voiceBNodeStart = ctx.allVoiceNodes.length;
    expect(engine.playBossWarningHorn(1)).toBe(true);
    expect(engine.getTelemetry().activeVoices).toBe(1);

    for (const binding of staleBindings) {
      expect(binding.src.onended).toBeNull();
      expect(binding.src.disconnectCount).toBeGreaterThanOrEqual(1);
      expect(binding.src.stopCalls).toBeGreaterThanOrEqual(2);
      // Calling triggerEnded on preempted old source must be a no-op
      binding.src.triggerEnded();
    }
    expect(engine.getTelemetry().activeVoices).toBe(1);
    for (let i = voiceBNodeStart; i < ctx.allVoiceNodes.length; i += 1) {
      expect(ctx.allVoiceNodes[i]!.disconnectCount).toBe(0);
    }

    // 3. Finish Voice B naturally, then play 1-layer Voice C so Voice A's original pooled slot is reused!
    for (let i = voiceBSourceStart; i < ctx.allSources.length; i += 1) {
      ctx.allSources[i]!.triggerEnded();
    }
    expect(engine.getTelemetry().activeVoices).toBe(0);

    ctx.currentTime += 1.0;
    const voiceCSourceStart = ctx.allSources.length;
    const voiceCNodeStart = ctx.allVoiceNodes.length;
    expect(engine.playOverheat(false)).toBe(true); // 1 osc, 0 noise
    expect(engine.getTelemetry().activeVoices).toBe(1);
    const voiceCSources = ctx.allSources.slice(voiceCSourceStart);
    expect(voiceCSources.length).toBe(1);
    const voiceCOsc = voiceCSources[0]!;
    // Confirm the exact pooled slot from Voice A was reused (same layer-0 handler reference)
    expect(voiceCOsc.onended).toBe(staleBindings[0]!.handler);
    const voiceCHandler = voiceCOsc.onended!;

    // 4. Fire delayed stale onended callbacks from Voice A AFTER its slot was reused by Voice C:
    //    (a) Browser-style `this === oldSrc` + `{ target: oldSrc, currentTarget: oldSrc }`
    //    (b) Event-target-only `{ target: oldSrc }`
    //    (c) Bare no-arg calls on stale extra layers [1..4] not used by 1-layer Voice C
    for (let i = 0; i < staleBindings.length; i += 1) {
      const { src: oldSrc, handler } = staleBindings[i]!;
      Reflect.apply(handler, oldSrc, [{ target: oldSrc, currentTarget: oldSrc }]);
      Reflect.apply(handler, undefined, [{ target: oldSrc }]);
      if (i >= 1) {
        Reflect.apply(handler, undefined, []);
      }
    }

    // Voice C must remain 100% intact and active!
    expect(engine.getTelemetry().activeVoices).toBe(1);
    for (let i = voiceCNodeStart; i < ctx.allVoiceNodes.length; i += 1) {
      expect(ctx.allVoiceNodes[i]!.disconnectCount).toBe(0);
    }

    // 5. Natural end of Voice C releases it cleanly
    voiceCOsc.triggerEnded();
    expect(engine.getTelemetry().activeVoices).toBe(0);
    for (let i = voiceCNodeStart; i < ctx.allVoiceNodes.length; i += 1) {
      expect(ctx.allVoiceNodes[i]!.disconnectCount).toBeGreaterThanOrEqual(1);
    }

    // 6. Late bare call on Voice C's handler while slot is idle in pool must be an idempotent no-op
    const poolCountBefore = Reflect.get(engine, 'freeVoicePoolCount') as number;
    Reflect.apply(voiceCHandler, undefined, []);
    expect(engine.getTelemetry().activeVoices).toBe(0);
    expect(Reflect.get(engine, 'freeVoicePoolCount')).toBe(poolCountBefore);

    engine.dispose();
  });

  it('caps initial voice pool pre-allocation for huge maxVoices and preserves exact FIFO order on ring-buffer growth when head !== 0', () => {
    const ctx = new CaptureAudioContext(44100);
    const engine = new ProceduralSoundEngine({
      contextFactory: () => ctx,
      maxVoices: 100_000,
      seed: 0x41e03,
    });
    engine.unlock();
    ctx.markGraphInitialized();

    const initialPool = Reflect.get(engine, 'freeVoicePool') as unknown[];
    expect(initialPool.length).toBeLessThanOrEqual(65);
    expect(Reflect.get(engine, 'freeVoicePoolCount')).toBe(initialPool.length);

    // Advance ring-buffer head to a non-zero offset (head = 12)
    for (let i = 0; i < 12; i += 1) {
      const startIdx = ctx.allSources.length;
      expect(engine.playOverheat(false)).toBe(true);
      for (let s = startIdx; s < ctx.allSources.length; s += 1) {
        ctx.allSources[s]!.triggerEnded();
      }
    }
    expect(Reflect.get(engine, 'freeVoicePoolHead')).toBe(12);
    expect(Reflect.get(engine, 'freeVoicePoolTail')).toBe(12);
    expect(Reflect.get(engine, 'freeVoicePoolCount')).toBe(initialPool.length);

    // Allocate 72 concurrent voices (> 65 pre-warmed slots -> triggers lazy acquireVoiceSlot)
    // playOverheatBlast() uses throttleMs=0 and replaceSameTag=false so all 72 stay concurrently active.
    const concurrentCount = 72;
    const voiceSourceRanges: Array<{ start: number; end: number }> = [];
    for (let i = 0; i < concurrentCount; i += 1) {
      const start = ctx.allSources.length;
      expect(engine.playOverheatBlast()).toBe(true);
      voiceSourceRanges.push({ start, end: ctx.allSources.length });
    }
    expect(engine.getTelemetry().activeVoices).toBe(concurrentCount);
    expect(Reflect.get(engine, 'freeVoicePoolCount')).toBe(0);
    expect(Reflect.get(engine, 'freeVoicePoolHead')).toBe(12);

    // Snapshot active slot handles in exact release order before triggering end on all 72
    const activeHandles = (Reflect.get(engine, 'activeVoiceHandles') as unknown[]).slice();
    expect(activeHandles.length).toBe(concurrentCount);

    // End voices in order 0..71: returns 0..64 wrap around index 12..64..11, return 65 triggers grow while head === 12 !== 0
    for (let i = 0; i < concurrentCount; i += 1) {
      const range = voiceSourceRanges[i]!;
      for (let s = range.start; s < range.end; s += 1) {
        ctx.allSources[s]!.triggerEnded();
      }
    }
    expect(engine.getTelemetry().activeVoices).toBe(0);

    const grownPool = Reflect.get(engine, 'freeVoicePool') as unknown[];
    const grownHead = Reflect.get(engine, 'freeVoicePoolHead') as number;
    const grownTail = Reflect.get(engine, 'freeVoicePoolTail') as number;
    const grownCount = Reflect.get(engine, 'freeVoicePoolCount') as number;

    expect(grownPool.length).toBeGreaterThanOrEqual(concurrentCount);
    expect(grownCount).toBe(concurrentCount);
    expect(grownHead).toBe(0);
    expect(grownTail).toBe(concurrentCount);

    // Verify exact FIFO order, zero null holes in active range, all nulls outside, zero duplicates
    const seen = new Set<unknown>();
    for (let i = 0; i < grownPool.length; i += 1) {
      const entry = grownPool[i];
      if (i < concurrentCount) {
        expect(entry).toBe(activeHandles[i]);
        expect(seen.has(entry)).toBe(false);
        seen.add(entry);
      } else {
        expect(entry).toBeNull();
      }
    }

    // Re-acquiring 72 voices must reuse the exact same handles in FIFO order with 0 new closures
    const uniqueBeforeReuse = ctx.uniqueOnEndedHandlers.size;
    for (let i = 0; i < concurrentCount; i += 1) {
      expect(engine.playOverheatBlast()).toBe(true);
    }
    const reacquiredHandles = Reflect.get(engine, 'activeVoiceHandles') as unknown[];
    expect(reacquiredHandles.length).toBe(concurrentCount);
    for (let i = 0; i < concurrentCount; i += 1) {
      expect(reacquiredHandles[i]).toBe(activeHandles[i]);
    }
    expect(ctx.uniqueOnEndedHandlers.size).toBe(uniqueBeforeReuse);

    engine.dispose();
  });

  it('releases legitimate voices under browser-style onended calls, method calls, and null-target Event objects, and ignores post-dispose delayed callbacks', () => {
    const ctx = new CaptureAudioContext(44100);
    const engine = new ProceduralSoundEngine({
      contextFactory: () => ctx,
      maxVoices: 4,
      seed: 0x41e04,
    });
    engine.unlock();
    ctx.markGraphInitialized();

    // 1. Browser-style dispatch: `this === src` and `ev = { target: src, currentTarget: src }`
    let srcStart = ctx.allSources.length;
    let nodeStart = ctx.allVoiceNodes.length;
    expect(engine.playOverheat(false)).toBe(true);
    expect(engine.getTelemetry().activeVoices).toBe(1);
    for (let i = srcStart; i < ctx.allSources.length; i += 1) {
      const src = ctx.allSources[i]!;
      const handler = src.onended!;
      expect(typeof handler).toBe('function');
      Reflect.apply(handler, src, [{ target: src, currentTarget: src }]);
    }
    expect(engine.getTelemetry().activeVoices).toBe(0);
    for (let i = nodeStart; i < ctx.allVoiceNodes.length; i += 1) {
      expect(ctx.allVoiceNodes[i]!.disconnectCount).toBeGreaterThanOrEqual(1);
    }

    // 2. Method-style invocation: `this === src`, `ev === undefined`
    srcStart = ctx.allSources.length;
    nodeStart = ctx.allVoiceNodes.length;
    expect(engine.playOverheat(false)).toBe(true);
    expect(engine.getTelemetry().activeVoices).toBe(1);
    for (let i = srcStart; i < ctx.allSources.length; i += 1) {
      const src = ctx.allSources[i]!;
      expect(typeof src.onended).toBe('function');
      Reflect.apply(src.onended!, src, []);
    }
    expect(engine.getTelemetry().activeVoices).toBe(0);
    for (let i = nodeStart; i < ctx.allVoiceNodes.length; i += 1) {
      expect(ctx.allVoiceNodes[i]!.disconnectCount).toBeGreaterThanOrEqual(1);
    }

    // 3. Undispatched Event object: `{ target: null, currentTarget: null }`
    srcStart = ctx.allSources.length;
    nodeStart = ctx.allVoiceNodes.length;
    expect(engine.playOverheat(false)).toBe(true);
    expect(engine.getTelemetry().activeVoices).toBe(1);
    for (let i = srcStart; i < ctx.allSources.length; i += 1) {
      const src = ctx.allSources[i]!;
      const handler = src.onended!;
      Reflect.apply(handler, undefined, [{ target: null, currentTarget: null }]);
    }
    expect(engine.getTelemetry().activeVoices).toBe(0);
    for (let i = nodeStart; i < ctx.allVoiceNodes.length; i += 1) {
      expect(ctx.allVoiceNodes[i]!.disconnectCount).toBeGreaterThanOrEqual(1);
    }

    // 4. Delayed stale onended callbacks fired AFTER dispose() must not throw or repopulate pool/activeVoices
    srcStart = ctx.allSources.length;
    expect(engine.playFlareSkitterDetonate(true)).toBe(true);
    expect(engine.getTelemetry().activeVoices).toBe(1);
    const cachedBeforeDispose = ctx.allSources.slice(srcStart).map((src) => ({
      src,
      handler: src.onended!,
    }));
    expect(cachedBeforeDispose.length).toBeGreaterThan(0);

    engine.dispose();
    expect(engine.getTelemetry().activeVoices).toBe(0);
    expect((Reflect.get(engine, 'freeVoicePool') as unknown[]).length).toBe(0);
    expect(Reflect.get(engine, 'freeVoicePoolCount')).toBe(0);

    for (const { src, handler } of cachedBeforeDispose) {
      expect(() =>
        Reflect.apply(handler, src, [{ target: src, currentTarget: src }]),
      ).not.toThrow();
      expect(() => Reflect.apply(handler, undefined, [])).not.toThrow();
    }
    expect(engine.getTelemetry().activeVoices).toBe(0);
    expect((Reflect.get(engine, 'freeVoicePool') as unknown[]).length).toBe(0);
    expect(Reflect.get(engine, 'freeVoicePoolCount')).toBe(0);
  });

  it('aborts cleanly without leaking an orphan active voice if dispose() is re-entrantly invoked during source.start()', () => {
    const ctx = new CaptureAudioContext(44100);
    let engineRef: ProceduralSoundEngine | null = null;
    let disposeArmed = false;
    const origCreateOsc = ctx.createOscillator.bind(ctx);
    ctx.createOscillator = () => {
      const osc = origCreateOsc();
      const origStart = osc.start.bind(osc);
      osc.start = (when?: number): void => {
        origStart(when);
        if (disposeArmed && engineRef !== null) {
          disposeArmed = false;
          engineRef.dispose();
        }
      };
      return osc;
    };

    const engine = new ProceduralSoundEngine({
      contextFactory: () => ctx,
      maxVoices: 4,
      seed: 0x41e05,
    });
    engineRef = engine;
    engine.unlock();
    ctx.markGraphInitialized();

    disposeArmed = true;
    expect(engine.playOverheat(false)).toBe(false);
    expect(engine.getTelemetry().activeVoices).toBe(0);
    expect((Reflect.get(engine, 'freeVoicePool') as unknown[]).length).toBe(0);
    expect(Reflect.get(engine, 'freeVoicePoolCount')).toBe(0);
  });

  it('reaps expired voices via pruneExpired() with safeStop, onended clear, node disconnect, live-voice preservation, and pre-unlock/post-dispose idempotency', () => {
    const ctx = new CaptureAudioContext(44100);
    let factoryCalls = 0;
    const engine = new ProceduralSoundEngine({
      contextFactory: () => {
        factoryCalls += 1;
        return ctx;
      },
      maxVoices: 8,
      seed: 0x41f01,
    });

    // Safe idempotent no-op before unlock() (no ctx created)
    expect(engine.pruneExpired()).toBe(0);
    expect(factoryCalls).toBe(0);

    engine.unlock();
    expect(factoryCalls).toBe(1);
    ctx.markGraphInitialized();
    ctx.currentTime = 2.0;

    // Voice 1: short normal hit (~0.07s expiry)
    const shortSrcStart = ctx.allSources.length;
    const shortNodeStart = ctx.allVoiceNodes.length;
    expect(engine.playHit({ isCrit: false, armorMitigated: false, piercedCount: 0 })).toBe(true);
    const shortSrcEnd = ctx.allSources.length;
    const shortNodeEnd = ctx.allVoiceNodes.length;
    expect(shortSrcEnd).toBeGreaterThan(shortSrcStart);

    // Voice 2: long boss warning (~1.08s expiry)
    const longSrcStart = ctx.allSources.length;
    const longNodeStart = ctx.allVoiceNodes.length;
    expect(engine.playBossWarningHorn(1)).toBe(true);
    const longSrcEnd = ctx.allSources.length;
    const longNodeEnd = ctx.allVoiceNodes.length;
    expect(longSrcEnd).toBeGreaterThan(longSrcStart);
    expect(engine.getTelemetry().activeVoices).toBe(2);

    // Before expiry: pruneExpired() reaps 0 and leaves both voices untouched
    expect(engine.pruneExpired()).toBe(0);
    expect(engine.getTelemetry().activeVoices).toBe(2);
    for (let i = shortSrcStart; i < longSrcEnd; i += 1) {
      expect(ctx.allSources[i]!.stopCalls).toBe(1);
      expect(ctx.allSources[i]!.onended).not.toBeNull();
    }

    // Advance past short voice expiry without firing browser onended or playing new SFX
    ctx.currentTime = 2.25;
    const setIterSpy = vi.spyOn(Set.prototype, Symbol.iterator);
    const filterSpy = vi.spyOn(Array.prototype, 'filter');
    const sliceSpy = vi.spyOn(Array.prototype, 'slice');

    expect(engine.pruneExpired()).toBe(1);
    expect(engine.getTelemetry().activeVoices).toBe(1);
    expect(setIterSpy).not.toHaveBeenCalled();
    expect(filterSpy).not.toHaveBeenCalled();
    expect(sliceSpy).not.toHaveBeenCalled();

    // Expired short voice must have executed safeStop (stopCalls >= 2), cleared onended, disconnected all nodes
    for (let i = shortSrcStart; i < shortSrcEnd; i += 1) {
      expect(ctx.allSources[i]!.stopCalls).toBeGreaterThanOrEqual(2);
      expect(ctx.allSources[i]!.onended).toBeNull();
      expect(ctx.allSources[i]!.disconnectCount).toBeGreaterThanOrEqual(1);
    }
    for (let i = shortNodeStart; i < shortNodeEnd; i += 1) {
      expect(ctx.allVoiceNodes[i]!.disconnectCount).toBeGreaterThanOrEqual(1);
    }

    // Live long voice must remain untouched
    for (let i = longSrcStart; i < longSrcEnd; i += 1) {
      expect(ctx.allSources[i]!.stopCalls).toBe(1);
      expect(ctx.allSources[i]!.onended).not.toBeNull();
      expect(ctx.allSources[i]!.disconnectCount).toBe(0);
    }
    for (let i = longNodeStart; i < longNodeEnd; i += 1) {
      expect(ctx.allVoiceNodes[i]!.disconnectCount).toBe(0);
    }

    // Advance past long voice expiry -> pruneExpired() actively stops & releases remaining voice
    ctx.currentTime = 4.0;
    expect(engine.pruneExpired()).toBe(1);
    expect(engine.getTelemetry().activeVoices).toBe(0);
    for (let i = longSrcStart; i < longSrcEnd; i += 1) {
      expect(ctx.allSources[i]!.stopCalls).toBeGreaterThanOrEqual(2);
      expect(ctx.allSources[i]!.onended).toBeNull();
      expect(ctx.allSources[i]!.disconnectCount).toBeGreaterThanOrEqual(1);
    }
    for (let i = longNodeStart; i < longNodeEnd; i += 1) {
      expect(ctx.allVoiceNodes[i]!.disconnectCount).toBeGreaterThanOrEqual(1);
    }

    // Idempotent second call and safe post-dispose call
    expect(engine.pruneExpired()).toBe(0);
    engine.dispose();
    expect(engine.pruneExpired()).toBe(0);
  });

  it('releases active voices via stopAllVoices() and resets run-scoped throttle/scratch via resetRun() without rebuilding audio graph, buffers, or pooled slots', () => {
    const ctx = new CaptureAudioContext(44100);
    let factoryCalls = 0;
    const engine = new ProceduralSoundEngine({
      contextFactory: () => {
        factoryCalls += 1;
        return ctx;
      },
      settings: { masterVolume: 0.65, muted: false },
      maxVoices: 8,
      seed: 0x41f02,
    });

    // Safe idempotent calls before unlock() must not construct AudioContext
    expect(engine.stopAllVoices()).toBe(0);
    expect(() => engine.resetRun()).not.toThrow();
    expect(factoryCalls).toBe(0);

    engine.unlock();
    expect(factoryCalls).toBe(1);
    ctx.markGraphInitialized();
    ctx.currentTime = 5.0;

    // Capture persistent graph & buffer identities
    const voiceBusBefore = Reflect.get(engine, 'voiceBus');
    const compressorBefore = Reflect.get(engine, 'compressor');
    const masterGainBefore = Reflect.get(engine, 'masterGain');
    const whiteBufBefore = Reflect.get(engine, 'whiteNoiseBuffer');
    const pinkBufBefore = Reflect.get(engine, 'pinkNoiseBuffer');
    const buffersCountBefore = ctx.createdBuffers.length;
    const initialPoolSlots = new Set(
      (Reflect.get(engine, 'freeVoicePool') as ReadonlyArray<unknown>).filter((s) => s !== null),
    );
    expect(initialPoolSlots.size).toBe(9); // maxVoices (8) + 1 pre-warmed slots

    // Play 3 active voices with non-zero throttle windows
    expect(engine.playBossWarningHorn(1)).toBe(true); // 1000ms throttle
    expect(engine.playTurretHit()).toBe(true); // 120ms throttle
    expect(engine.playVolatileDetonate()).toBe(true); // 130ms throttle
    expect(engine.getTelemetry().activeVoices).toBe(3);

    // Same timestamp: throttled by lastPlayedMs
    expect(engine.playBossWarningHorn(1)).toBe(false);
    expect(engine.playTurretHit()).toBe(false);

    const stopPhaseSrcEnd = ctx.allSources.length;
    const stopPhaseNodeEnd = ctx.allVoiceNodes.length;

    // 1. stopAllVoices() immediately stops & releases all 3 active voices, returns count
    expect(engine.stopAllVoices()).toBe(3);
    expect(engine.getTelemetry().activeVoices).toBe(0);
    expect(engine.stopAllVoices()).toBe(0); // idempotent

    for (let i = 0; i < stopPhaseSrcEnd; i += 1) {
      expect(ctx.allSources[i]!.stopCalls).toBeGreaterThanOrEqual(2);
      expect(ctx.allSources[i]!.onended).toBeNull();
      expect(ctx.allSources[i]!.disconnectCount).toBeGreaterThanOrEqual(1);
    }
    for (let i = 0; i < stopPhaseNodeEnd; i += 1) {
      expect(ctx.allVoiceNodes[i]!.disconnectCount).toBeGreaterThanOrEqual(1);
    }

    // stopAllVoices() preserves throttle history until resetRun()
    expect(engine.playBossWarningHorn(1)).toBe(false);

    // 2. Spawn another active voice then call resetRun()
    expect(engine.playOverheat(true)).toBe(true);
    expect(engine.getTelemetry().activeVoices).toBe(1);

    // Warm pooled slots & record closure cardinality before resetRun()
    const resetSrcStart = stopPhaseSrcEnd;
    const resetNodeStart = stopPhaseNodeEnd;
    const resetSrcEnd = ctx.allSources.length;
    const resetNodeEnd = ctx.allVoiceNodes.length;

    engine.resetRun();

    expect(engine.getTelemetry().activeVoices).toBe(0);
    expect((Reflect.get(engine, 'lastPlayedMs') as Map<string, number>).size).toBe(0);
    for (let i = resetSrcStart; i < resetSrcEnd; i += 1) {
      expect(ctx.allSources[i]!.stopCalls).toBeGreaterThanOrEqual(2);
      expect(ctx.allSources[i]!.onended).toBeNull();
      expect(ctx.allSources[i]!.disconnectCount).toBeGreaterThanOrEqual(1);
    }
    for (let i = resetNodeStart; i < resetNodeEnd; i += 1) {
      expect(ctx.allVoiceNodes[i]!.disconnectCount).toBeGreaterThanOrEqual(1);
    }

    // Immediately after resetRun() at the EXACT SAME timestamp, previously throttled cues play cleanly!
    expect(engine.playBossWarningHorn(1)).toBe(true);
    expect(engine.playTurretHit()).toBe(true);
    expect(engine.playVolatileDetonate()).toBe(true);
    expect(engine.getTelemetry().activeVoices).toBe(3);

    // Settings, audio graph, noise buffers, and contextFactory count must be untouched (zero rebuild)
    expect(engine.getSettings()).toEqual({ masterVolume: 0.65, muted: false });
    expect(Reflect.get(engine, 'voiceBus')).toBe(voiceBusBefore);
    expect(Reflect.get(engine, 'compressor')).toBe(compressorBefore);
    expect(Reflect.get(engine, 'masterGain')).toBe(masterGainBefore);
    expect(Reflect.get(engine, 'whiteNoiseBuffer')).toBe(whiteBufBefore);
    expect(Reflect.get(engine, 'pinkNoiseBuffer')).toBe(pinkBufBefore);
    expect(ctx.createdBuffers.length).toBe(buffersCountBefore);
    expect(factoryCalls).toBe(1);

    // Pool objects & closures are preserved with zero rebuild across resetRun()
    engine.stopAllVoices();
    const poolAfterReset = (Reflect.get(engine, 'freeVoicePool') as ReadonlyArray<unknown>).filter(
      (s) => s !== null,
    );
    expect(poolAfterReset.length).toBe(initialPoolSlots.size);
    for (let i = 0; i < poolAfterReset.length; i += 1) {
      expect(initialPoolSlots.has(poolAfterReset[i])).toBe(true);
    }

    // Cycle every pre-warmed slot once so all pre-allocated handlers are observed, then verify
    // subsequent resetRun() + plays create ZERO new pooled slots and ZERO new onended closures
    for (let i = 0; i < initialPoolSlots.size; i += 1) {
      expect(engine.playOverheat(true)).toBe(true);
      engine.resetRun();
    }
    const handlersBeforeReuse = ctx.uniqueOnEndedHandlers.size;
    for (let i = 0; i < 12; i += 1) {
      expect(engine.playTurretHit()).toBe(true);
      expect(engine.playVolatileDetonate()).toBe(true);
      engine.resetRun();
    }
    expect(ctx.uniqueOnEndedHandlers.size).toBe(handlersBeforeReuse);
    const poolAfterCycles = (Reflect.get(engine, 'freeVoicePool') as ReadonlyArray<unknown>).filter(
      (s) => s !== null,
    );
    expect(poolAfterCycles.length).toBe(initialPoolSlots.size);
    for (let i = 0; i < poolAfterCycles.length; i += 1) {
      expect(initialPoolSlots.has(poolAfterCycles[i])).toBe(true);
    }

    // Muted setting is also preserved across resetRun()
    engine.setMuted(true);
    engine.resetRun();
    expect(engine.getSettings()).toEqual({ masterVolume: 0.65, muted: true });
    expect(engine.playTurretHit()).toBe(false);

    // Post-dispose idempotency
    engine.dispose();
    expect(engine.stopAllVoices()).toBe(0);
    expect(() => engine.resetRun()).not.toThrow();
  });

  it('shrinks oversized pooled voice slots after playBossClimaxDeath() back to retained high-water bounds while keeping steady-state 5-6 layer combat zero-closure', () => {
    const maxVoices = 4;
    const ctx = new CaptureAudioContext(44100);
    const engine = new ProceduralSoundEngine({
      contextFactory: () => ctx,
      maxVoices,
      seed: 0x41f03,
    });
    engine.unlock();
    ctx.markGraphInitialized();

    expect(MAX_RETAINED_POOLED_SOURCES_PER_VOICE).toBeGreaterThanOrEqual(6);
    expect(MAX_RETAINED_POOLED_SOURCES_PER_VOICE).toBeLessThan(13);
    expect(MAX_RETAINED_POOLED_NODES_PER_VOICE).toBeGreaterThanOrEqual(12);
    expect(MAX_RETAINED_POOLED_NODES_PER_VOICE).toBeLessThan(24);

    type InspectedSlot = {
      readonly active: boolean;
      readonly nodeCount: number;
      readonly sourceCount: number;
      readonly nodes: ReadonlyArray<AudioNodeLike | null>;
      readonly sources: ReadonlyArray<{
        readonly source: AudioNodeLike | null;
        readonly ended: boolean;
      }>;
    };

    const assertPoolWithinRetainedBounds = (): void => {
      const pool = Reflect.get(engine, 'freeVoicePool') as ReadonlyArray<InspectedSlot | null>;
      let inspected = 0;
      for (let i = 0; i < pool.length; i += 1) {
        const slot = pool[i];
        if (slot === null || slot === undefined) {
          continue;
        }
        inspected += 1;
        expect(slot.active).toBe(false);
        expect(slot.nodeCount).toBe(0);
        expect(slot.sourceCount).toBe(0);
        expect(slot.sources.length).toBeLessThanOrEqual(MAX_RETAINED_POOLED_SOURCES_PER_VOICE);
        expect(slot.nodes.length).toBeLessThanOrEqual(MAX_RETAINED_POOLED_NODES_PER_VOICE);
        for (let n = 0; n < slot.nodes.length; n += 1) {
          expect(slot.nodes[n]).toBeNull();
        }
        for (let s = 0; s < slot.sources.length; s += 1) {
          expect(slot.sources[s]!.source).toBeNull();
          expect(slot.sources[s]!.ended).toBe(true);
        }
      }
      expect(inspected).toBeGreaterThanOrEqual(maxVoices + 1);
    };

    // 1. Trigger Tide 20 playBossClimaxDeath() (9 osc + 4 buffer = 13 sources, 24 gain/filter nodes)
    const oscStart = ctx.oscs.length;
    const bufStart = ctx.bufs.length;
    const srcStart = ctx.allSources.length;
    expect(engine.playBossClimaxDeath()).toBe(true);
    expect(ctx.oscs.length - oscStart).toBe(9);
    expect(ctx.bufs.length - bufStart).toBe(4);
    expect(ctx.allSources.length - srcStart).toBe(13);

    const activeHandles = Reflect.get(engine, 'activeVoiceHandles') as ReadonlyArray<InspectedSlot>;
    expect(activeHandles.length).toBe(1);
    expect(activeHandles[0]!.sourceCount).toBe(13);
    expect(activeHandles[0]!.nodeCount).toBe(24);
    expect(activeHandles[0]!.sources.length).toBe(13);
    expect(activeHandles[0]!.nodes.length).toBe(24);

    // Capture truncated-layer handlers [6..12] before natural completion to verify stale-callback safety
    const truncatedLayerBindings = ctx.allSources.slice(srcStart + 6).map((src) => ({
      src,
      handler: src.onended!,
    }));
    expect(truncatedLayerBindings.length).toBe(7);

    // Release naturally via onended -> slot returns to pool and shrinks back to high-water bounds
    ctx.triggerAllEnded();
    expect(engine.getTelemetry().activeVoices).toBe(0);
    assertPoolWithinRetainedBounds();

    // 2. Also verify shrink path via stopAllVoices() and pruneExpired()
    ctx.currentTime += 2.0;
    expect(engine.playBossClimaxDeath()).toBe(true);
    expect(engine.stopAllVoices()).toBe(1);
    assertPoolWithinRetainedBounds();

    ctx.currentTime += 2.0;
    expect(engine.playBossClimaxDeath()).toBe(true);
    ctx.currentTime += 3.0;
    expect(engine.pruneExpired()).toBe(1);
    assertPoolWithinRetainedBounds();

    // 3. Steady-state regular 5-6 layer combat after shrink allocates ZERO new onended closures
    // Warm all pool slots up to 6 layers
    for (let w = 0; w < maxVoices + 2; w += 1) {
      ctx.currentTime += 0.5;
      expect(engine.playCinderBroodSplit()).toBe(true);
      ctx.triggerAllEnded();
    }
    const steadyHandlersBefore = ctx.uniqueOnEndedHandlers.size;

    for (let i = 0; i < 60; i += 1) {
      ctx.currentTime += 1.2;
      const mode = i % 4;
      if (mode === 0) {
        expect(engine.playCinderBroodSplit()).toBe(true); // 6 layers, 11 nodes
      } else if (mode === 1) {
        expect(engine.playFlareSkitterDetonate(true)).toBe(true); // 5 layers, 9 nodes
      } else if (mode === 2) {
        expect(engine.playBossWarningHorn(i)).toBe(true); // 5 layers, 4 nodes
      } else {
        expect(engine.playMortarDetonate(95)).toBe(true); // 5 layers, 9 nodes
      }
      ctx.triggerAllEnded();
    }
    expect(ctx.uniqueOnEndedHandlers.size).toBe(steadyHandlersBefore);

    // 4. Stale callbacks from truncated layers [6..12] fired while a slot is active cannot release it
    ctx.currentTime += 1.0;
    expect(engine.playCinderBroodSplit()).toBe(true);
    expect(engine.getTelemetry().activeVoices).toBe(1);
    for (const { src, handler } of truncatedLayerBindings) {
      expect(() => Reflect.apply(handler, src, [{ target: src, currentTarget: src }])).not.toThrow();
      expect(() => Reflect.apply(handler, undefined, [])).not.toThrow();
    }
    expect(engine.getTelemetry().activeVoices).toBe(1);

    engine.dispose();
  });

  it('does not pollute playedCount or lastPlayedMs when host src.onended assignment throws, and preserves exact state under synchronous onended dispatch', () => {
    const ctx = new CaptureAudioContext(44100);
    const engine = new ProceduralSoundEngine({
      contextFactory: () => ctx,
      maxVoices: 4,
      seed: 0x41f04,
    });
    engine.unlock();
    ctx.markGraphInitialized();
    ctx.currentTime = 3.0;

    // 1. Throw on 2nd oscillator's onended assign AND also throw on clearing onended = null
    const origCreateOsc = ctx.createOscillator.bind(ctx);
    let createdInFault = 0;
    const oscSpy = vi.spyOn(ctx, 'createOscillator').mockImplementation(() => {
      const osc = origCreateOsc();
      createdInFault += 1;
      if (createdInFault === 2) {
        osc.throwOnSetOnEnded = true;
        osc.throwOnClearOnEnded = true;
      }
      return osc;
    });

    const srcBefore = ctx.allSources.length;
    const nodeBefore = ctx.allVoiceNodes.length;
    const poolCountBefore = Reflect.get(engine, 'freeVoicePoolCount') as number;

    const playedOnFault = engine.playVolatileDetonate(); // 2 osc + 1 buffer, 130ms throttle
    oscSpy.mockRestore();

    expect(playedOnFault).toBe(false);
    expect(engine.getTelemetry().playedCount).toBe(0);
    expect(engine.getTelemetry().throttledCount).toBe(0);
    expect(engine.getTelemetry().activeVoices).toBe(0);
    expect(Reflect.get(engine, 'freeVoicePoolCount')).toBe(poolCountBefore);
    expect((Reflect.get(engine, 'lastPlayedMs') as Map<string, number>).size).toBe(0);

    // All started sources stopped & all nodes disconnected despite broken onended setter on osc #2
    expect(ctx.allSources[srcBefore]!.onended).toBeNull();
    for (let i = srcBefore; i < ctx.allSources.length; i += 1) {
      expect(ctx.allSources[i]!.stopCalls).toBeGreaterThanOrEqual(2);
      expect(ctx.allSources[i]!.disconnectCount).toBeGreaterThanOrEqual(1);
    }
    for (let i = nodeBefore; i < ctx.allVoiceNodes.length; i += 1) {
      expect(ctx.allVoiceNodes[i]!.disconnectCount).toBeGreaterThanOrEqual(1);
    }

    // Because lastPlayedMs was NOT polluted, an immediate retry at the EXACT SAME currentTime succeeds!
    expect(engine.playVolatileDetonate()).toBe(true);
    expect(engine.getTelemetry().playedCount).toBe(1);
    expect(engine.getTelemetry().activeVoices).toBe(1);
    ctx.triggerAllEnded();
    expect(engine.getTelemetry().activeVoices).toBe(0);

    // 2. Synchronous onended firing immediately upon src.onended assignment still releases slot cleanly & accounts once
    ctx.currentTime += 1.0;
    const syncSpy = vi.spyOn(ctx, 'createOscillator').mockImplementationOnce(() => {
      const osc = origCreateOsc();
      osc.syncFireOnEndedOnAssign = true;
      return osc;
    });
    const syncNodeBefore = ctx.allVoiceNodes.length;
    expect(engine.playOverheat(false)).toBe(true); // 1 osc, 0 noise
    syncSpy.mockRestore();

    expect(engine.getTelemetry().playedCount).toBe(2);
    expect(engine.getTelemetry().activeVoices).toBe(0);
    expect(Reflect.get(engine, 'freeVoicePoolCount')).toBe(poolCountBefore);
    for (let i = syncNodeBefore; i < ctx.allVoiceNodes.length; i += 1) {
      expect(ctx.allVoiceNodes[i]!.disconnectCount).toBeGreaterThanOrEqual(1);
    }

    // 3. Synchronous onended on a throttled sound (throttleMs > 0) records lastPlayedMs so immediate repeat is throttled
    ctx.currentTime += 1.0;
    const syncThrottledSpy = vi.spyOn(ctx, 'createOscillator').mockImplementation(() => {
      const osc = origCreateOsc();
      osc.syncFireOnEndedOnAssign = true;
      return osc;
    });
    expect(engine.playTurretHit()).toBe(true); // throttled 2-osc voice
    syncThrottledSpy.mockRestore();
    expect(engine.getTelemetry().activeVoices).toBe(0);
    // Same timestamp replay must be throttled by lastPlayedMs
    expect(engine.playTurretHit()).toBe(false);

    // 4. Multi-source: layer 0 fires onended synchronously while layer 1 stays alive, OR layer 1 throws on onended assign
    ctx.currentTime += 1.0;
    let multiIdx = 0;
    const multiSyncSurviveSpy = vi.spyOn(ctx, 'createOscillator').mockImplementation(() => {
      const osc = origCreateOsc();
      multiIdx += 1;
      if (multiIdx === 1) {
        osc.syncFireOnEndedOnAssign = true;
      }
      return osc;
    });
    expect(engine.playVolatileDetonate()).toBe(true); // 2 osc + 1 buffer; osc #1 ends synchronously, osc #2 + buf stay live
    multiSyncSurviveSpy.mockRestore();
    expect(engine.getTelemetry().activeVoices).toBe(1);
    ctx.triggerAllEnded();
    expect(engine.getTelemetry().activeVoices).toBe(0);

    ctx.currentTime += 1.0;
    let multiFaultIdx = 0;
    const playedBeforeMultiFault = engine.getTelemetry().playedCount;
    const multiSyncFaultSpy = vi.spyOn(ctx, 'createOscillator').mockImplementation(() => {
      const osc = origCreateOsc();
      multiFaultIdx += 1;
      if (multiFaultIdx === 1) {
        osc.syncFireOnEndedOnAssign = true;
      } else if (multiFaultIdx === 2) {
        osc.throwOnSetOnEnded = true;
      }
      return osc;
    });
    expect(engine.playVolatileDetonate()).toBe(false);
    multiSyncFaultSpy.mockRestore();
    expect(engine.getTelemetry().playedCount).toBe(playedBeforeMultiFault);
    expect(engine.getTelemetry().activeVoices).toBe(0);
    expect(Reflect.get(engine, 'freeVoicePoolCount')).toBe(poolCountBefore);

    engine.dispose();
  });

  it('aborts cleanly on re-entrant resetRun() during start()/onended, preserves re-entrant voices during stopAllVoices(), and handles non-finite clock & active mute ramps', () => {
    const ctx = new CaptureAudioContext(44100);
    let engineRef: ProceduralSoundEngine | null = null;
    let triggerResetOnStart = false;
    let triggerPlayOnStop = false;
    const origCreateOsc = ctx.createOscillator.bind(ctx);
    ctx.createOscillator = () => {
      const osc = origCreateOsc();
      const origStart = osc.start.bind(osc);
      osc.start = (when?: number): void => {
        origStart(when);
        if (triggerResetOnStart && engineRef !== null) {
          triggerResetOnStart = false;
          engineRef.resetRun();
        }
      };
      const origStop = osc.stop.bind(osc);
      osc.stop = (when?: number): void => {
        origStop(when);
        if (triggerPlayOnStop && engineRef !== null) {
          triggerPlayOnStop = false;
          engineRef.playOverheatBlast();
        }
      };
      return osc;
    };

    const engine = new ProceduralSoundEngine({
      contextFactory: () => ctx,
      maxVoices: 4,
      seed: 0x41f05,
    });
    engineRef = engine;
    engine.unlock();
    ctx.markGraphInitialized();
    ctx.currentTime = 5.0;

    // 1. Re-entrant resetRun() during source.start() must abort the old-run voice (0 orphans, 0 polluted metadata/lastPlayedMs)
    const poolBefore = Reflect.get(engine, 'freeVoicePoolCount') as number;
    const playedBefore = engine.getTelemetry().playedCount;
    triggerResetOnStart = true;
    expect(engine.playVolatileDetonate()).toBe(false);
    expect(engine.getTelemetry().activeVoices).toBe(0);
    expect(engine.getTelemetry().playedCount).toBe(playedBefore);
    expect((Reflect.get(engine, 'lastPlayedMs') as Map<string, number>).size).toBe(0);
    expect(Reflect.get(engine, 'freeVoicePoolCount')).toBe(poolBefore);

    // 2. Re-entrant resetRun() during src.onended assignment must NOT write stale lastPlayedMs into the new run
    ctx.currentTime = 6.0;
    const resetOnEndedSpy = vi.spyOn(ctx, 'createOscillator').mockImplementationOnce(() => {
      const osc = origCreateOsc();
      Object.defineProperty(osc, 'onended', {
        configurable: true,
        get() {
          return null;
        },
        set() {
          engine.resetRun();
        },
      });
      return osc;
    });
    engine.playVolatileDetonate();
    resetOnEndedSpy.mockRestore();
    expect(engine.getTelemetry().activeVoices).toBe(0);
    expect((Reflect.get(engine, 'lastPlayedMs') as Map<string, number>).size).toBe(0);

    // 3. Re-entrant play during stopAllVoices() must NOT be silently dropped/orphaned by handles.length = 0
    ctx.currentTime = 7.0;
    expect(engine.playOverheatBlast()).toBe(true);
    expect(engine.getTelemetry().activeVoices).toBe(1);
    triggerPlayOnStop = true;
    engine.stopAllVoices();
    // The newly spawned re-entrant voice must remain tracked in activeVoices so a subsequent stopAllVoices() can release it cleanly
    expect(engine.getTelemetry().activeVoices).toBe(1);
    expect(engine.stopAllVoices()).toBe(1);
    expect(engine.getTelemetry().activeVoices).toBe(0);

    // 4. Non-finite/negative ctx.currentTime must never kill live voices in pruneExpired()
    ctx.currentTime = 8.0;
    expect(engine.playBossWarningHorn(1)).toBe(true);
    expect(engine.getTelemetry().activeVoices).toBe(1);
    for (const badTime of [Number.NaN, Number.POSITIVE_INFINITY, -5]) {
      ctx.currentTime = badTime;
      expect(engine.pruneExpired()).toBe(0);
      expect(engine.getTelemetry().activeVoices).toBe(1);
    }
    ctx.currentTime = 8.0;
    expect(engine.stopAllVoices()).toBe(1);

    // 5. Active 15ms master mute ramp is preserved across resetRun() (no click/truncation)
    ctx.currentTime = 10.0;
    engine.setMuted(true);
    const rampStartBefore = Reflect.get(engine, 'lastMasterRampStartTime') as number;
    const rampEndBefore = Reflect.get(engine, 'lastMasterRampEndTime') as number;
    expect(rampEndBefore).toBeGreaterThan(10.0);
    ctx.currentTime = 10.005; // mid-ramp
    engine.resetRun();
    expect(Reflect.get(engine, 'lastMasterRampStartTime')).toBe(rampStartBefore);
    expect(Reflect.get(engine, 'lastMasterRampEndTime')).toBe(rampEndBefore);

    // After ramp completes, resetRun() smoothly normalizes ramp timestamps to currentTime
    ctx.currentTime = 10.5;
    engine.resetRun();
    expect(Reflect.get(engine, 'lastMasterRampStartTime')).toBe(10.5);
    expect(Reflect.get(engine, 'lastMasterRampEndTime')).toBe(10.5);

    engine.dispose();
  });

  it('[Audit-56982f9 · P2-1/P2-2/P3-1] guards commitVoice, stopAllVoices, prepareVoiceSlot, and onEndedHandler against synchronous resetRun()/dispose() re-entrancy', () => {
    // --- Case A (P2-1): re-entrant resetRun() & dispose() during src.onended setter in commitVoice() ---
    {
      const ctx = new CaptureAudioContext(44100);
      const engine = new ProceduralSoundEngine({
        contextFactory: () => ctx,
        maxVoices: 4,
        seed: 0x569821,
      });
      engine.unlock();
      ctx.markGraphInitialized();
      ctx.currentTime = 5.0;

      const origCreateOsc = ctx.createOscillator.bind(ctx);
      const spyReset = vi.spyOn(ctx, 'createOscillator').mockImplementationOnce(() => {
        const osc = origCreateOsc();
        Object.defineProperty(osc, 'onended', {
          configurable: true,
          get() {
            return null;
          },
          set() {
            engine.resetRun();
          },
        });
        return osc;
      });
      const playedBefore = engine.getTelemetry().playedCount;
      expect(engine.playVolatileDetonate()).toBe(false);
      spyReset.mockRestore();
      expect(engine.getTelemetry().playedCount).toBe(playedBefore);
      expect(engine.getTelemetry().activeVoices).toBe(0);
      expect((Reflect.get(engine, 'lastPlayedMs') as Map<string, number>).size).toBe(0);

      // Re-entrant dispose() during src.onended setter must also return false and not pollute playedCount
      ctx.currentTime = 6.0;
      const spyDispose = vi.spyOn(ctx, 'createOscillator').mockImplementationOnce(() => {
        const osc = origCreateOsc();
        Object.defineProperty(osc, 'onended', {
          configurable: true,
          get() {
            return null;
          },
          set() {
            engine.dispose();
          },
        });
        return osc;
      });
      expect(engine.playVolatileDetonate()).toBe(false);
      spyDispose.mockRestore();
      expect(engine.getTelemetry().playedCount).toBe(playedBefore);
      expect(engine.getTelemetry().activeVoices).toBe(0);
    }

    // --- Case B (P2-2a): stopAllVoices() with >= 2 active voices must not kill new-run voice spawned via re-entrant resetRun() ---
    {
      const ctx = new CaptureAudioContext(44100);
      let engineRef: ProceduralSoundEngine | null = null;
      let hookNextStopResetAndReplay = false;
      const origCreateOsc = ctx.createOscillator.bind(ctx);
      ctx.createOscillator = () => {
        const osc = origCreateOsc();
        if (hookNextStopResetAndReplay) {
          hookNextStopResetAndReplay = false;
          const origStop = osc.stop.bind(osc);
          osc.stop = (when?: number): void => {
            origStop(when);
            if (when === undefined && engineRef !== null) {
              const target = engineRef;
              engineRef = null;
              target.resetRun();
              target.playBossWarningHorn(2);
            }
          };
        }
        return osc;
      };

      const engine = new ProceduralSoundEngine({
        contextFactory: () => ctx,
        maxVoices: 4,
        seed: 0x569822,
      });
      engineRef = engine;
      engine.unlock();
      ctx.markGraphInitialized();
      ctx.currentTime = 10.0;

      // V1 at index 0, V2 (hooked) at index 1
      expect(engine.playOverheatBlast()).toBe(true);
      hookNextStopResetAndReplay = true;
      expect(engine.playBossWarningHorn(1)).toBe(true);
      expect(engine.getTelemetry().activeVoices).toBe(2);

      // Releasing V2 (i=1) triggers resetRun() + spawns new-run V3 at index 0; outer stopAllVoices must break instead of killing V3
      engine.stopAllVoices();
      expect(engine.getTelemetry().activeVoices).toBe(1);
      expect(engine.stopAllVoices()).toBe(1);
      expect(engine.getTelemetry().activeVoices).toBe(0);
      engine.dispose();
    }

    // --- Case C (P2-2b): prepareVoiceSlot() must abort old-run voice if pruneExpiredVoices() re-enters resetRun() ---
    {
      const ctx = new CaptureAudioContext(44100);
      let engineRef: ProceduralSoundEngine | null = null;
      let hookNextStopReset = false;
      const origCreateOsc = ctx.createOscillator.bind(ctx);
      ctx.createOscillator = () => {
        const osc = origCreateOsc();
        if (hookNextStopReset) {
          hookNextStopReset = false;
          const origStop = osc.stop.bind(osc);
          osc.stop = (when?: number): void => {
            origStop(when);
            if (when === undefined && engineRef !== null) {
              const target = engineRef;
              engineRef = null;
              target.resetRun();
            }
          };
        }
        return osc;
      };

      const engine = new ProceduralSoundEngine({
        contextFactory: () => ctx,
        maxVoices: 4,
        seed: 0x569823,
      });
      engineRef = engine;
      engine.unlock();
      ctx.markGraphInitialized();
      ctx.currentTime = 20.0;

      hookNextStopReset = true;
      expect(engine.playOverheatBlast()).toBe(true);
      expect(engine.getTelemetry().activeVoices).toBe(1);
      const playedBefore = engine.getTelemetry().playedCount;

      // Advance clock past V1 expiry so prepareVoiceSlot's pruneExpiredVoices triggers safeStop -> resetRun()
      ctx.currentTime = 30.0;
      expect(engine.playVolatileDetonate()).toBe(false);
      expect(engine.getTelemetry().activeVoices).toBe(0);
      expect(engine.getTelemetry().playedCount).toBe(playedBefore);
      expect((Reflect.get(engine, 'lastPlayedMs') as Map<string, number>).size).toBe(0);
      engine.dispose();
    }

    // --- Case D (P3-1): onEndedHandler ABA guard when disconnect() re-enters resetRun() + replays into reused FIFO pooled slot ---
    {
      const ctx = new CaptureAudioContext(44100);
      let engineRef: ProceduralSoundEngine | null = null;
      let capturedFirstOsc: CaptureOscillatorNode | null = null;
      const origCreateOsc = ctx.createOscillator.bind(ctx);
      ctx.createOscillator = () => {
        const osc = origCreateOsc();
        if (capturedFirstOsc === null) {
          capturedFirstOsc = osc;
          const origDisconnect = osc.disconnect.bind(osc);
          osc.disconnect = (): void => {
            origDisconnect();
            if (engineRef !== null) {
              const target = engineRef;
              engineRef = null;
              target.resetRun();
              // freeVoicePool is a FIFO ring buffer with initial capacity maxVoices + 1 = 2 ([S0, S1]):
              // after V1 (S0) returns to tail, consume & release S1 once so head advances back to S0,
              // then V2 genuinely reuses the exact same S0 slot object with a newer generation.
              expect(target.playOverheatBlast()).toBe(true);
              expect(target.stopAllVoices()).toBe(1);
              expect(target.playOverheatLockedClick()).toBe(true);
            }
          };
        }
        return osc;
      };

      const engine = new ProceduralSoundEngine({
        contextFactory: () => ctx,
        maxVoices: 1,
        seed: 0x569824,
      });
      engineRef = engine;
      engine.unlock();
      ctx.markGraphInitialized();
      ctx.currentTime = 40.0;

      expect(engine.playOverheatLockedClick()).toBe(true);
      expect(engine.getTelemetry().activeVoices).toBe(1);
      expect(capturedFirstOsc).not.toBeNull();
      const v1Slot = (Reflect.get(engine, 'activeVoiceHandles') as ReadonlyArray<unknown>)[0];
      expect(v1Slot).toBeDefined();

      // Trigger V1's onended -> safeDisconnect re-enters resetRun(), cycles S1, and replays V2 (2 sources: 1 osc + 1 noise) into the SAME S0 slot;
      // stale handler must NOT decrement V2's remainingSources (must stay 2, not 1) or release V2
      const firstOsc = capturedFirstOsc as unknown as CaptureOscillatorNode;
      firstOsc.triggerEnded();
      expect(engine.getTelemetry().activeVoices).toBe(1);
      const activeHandles = Reflect.get(engine, 'activeVoiceHandles') as Array<{
        remainingSources: number;
      }>;
      expect(activeHandles).toHaveLength(1);
      expect(activeHandles[0]).toBe(v1Slot);
      expect(activeHandles[0]?.remainingSources).toBe(2);
      expect(engine.stopAllVoices()).toBe(1);
      expect(engine.getTelemetry().activeVoices).toBe(0);
      engine.dispose();
    }
  });

  it('[Audit-03ef3c6 · P1-1a] resetRun() clears throttle and scratch before stopAllVoices() so new-run callback cues are neither blocked nor wiped', () => {
    {
      const ctx = new CaptureAudioContext(44100);
      let engineRef: ProceduralSoundEngine | null = null;
      let hookNextStopPlayNewRun = false;
      let reentrantSameKeyPlayed = false;
      let reentrantOtherKeyPlayed = false;
      const origCreateOsc = ctx.createOscillator.bind(ctx);
      ctx.createOscillator = () => {
        const osc = origCreateOsc();
        if (hookNextStopPlayNewRun) {
          hookNextStopPlayNewRun = false;
          const origStop = osc.stop.bind(osc);
          osc.stop = (when?: number): void => {
            origStop(when);
            if (when === undefined && engineRef !== null) {
              const target = engineRef;
              engineRef = null;
              reentrantSameKeyPlayed = target.playVolatileDetonate();
              reentrantOtherKeyPlayed = target.playTurretHit();
            }
          };
        }
        return osc;
      };

      const engine = new ProceduralSoundEngine({
        contextFactory: () => ctx,
        maxVoices: 6,
        seed: 0x03ef01,
      });
      engineRef = engine;
      engine.unlock();
      ctx.markGraphInitialized();
      ctx.currentTime = 5.0;

      const v1SrcStart = ctx.allSources.length;
      hookNextStopPlayNewRun = true;
      expect(engine.playVolatileDetonate()).toBe(true);
      const v1SrcEnd = ctx.allSources.length;
      expect(engine.getTelemetry().activeVoices).toBe(1);
      // Confirm old-run throttle is active at the same timestamp before resetRun()
      expect(engine.playVolatileDetonate()).toBe(false);

      engine.resetRun();

      // Old-run throttle must NOT block new-run SFX inside resetRun()->stopAllVoices() callback
      expect(reentrantSameKeyPlayed).toBe(true);
      expect(reentrantOtherKeyPlayed).toBe(true);
      // Both new-run voices survive resetRun() and their throttle timestamps are NOT wiped afterward
      expect(engine.getTelemetry().activeVoices).toBe(2);
      const lastPlayed = Reflect.get(engine, 'lastPlayedMs') as Map<string, number>;
      expect(lastPlayed.get('volatile_detonate')).toBe(5000);
      expect(lastPlayed.get('turret_hit')).toBe(5000);
      expect(engine.playVolatileDetonate()).toBe(false);
      expect(engine.playTurretHit()).toBe(false);

      // Old-run V1 sources must all be stopped and disconnected
      for (let i = v1SrcStart; i < v1SrcEnd; i += 1) {
        expect(ctx.allSources[i]!.stopCalls).toBeGreaterThanOrEqual(2);
        expect(ctx.allSources[i]!.disconnectCount).toBeGreaterThanOrEqual(1);
      }

      expect(engine.stopAllVoices()).toBe(2);
      expect(engine.getTelemetry().activeVoices).toBe(0);
      engine.dispose();
    }
  });

  it('[Audit-03ef3c6 · P1-1b] stopAllVoices() stops all pre-existing voices across swap-remove without killing same-epoch re-entrant V2', () => {
    {
      // Subcase b1: [V0, V1] -> releasing V1 spawns V2 (same epoch) and releases V0 (swap-remove moves V2 to index 0)
      const ctx = new CaptureAudioContext(44100);
      let engineRef: ProceduralSoundEngine | null = null;
      let v0Sources: TriggerableCaptureSource[] = [];
      let hookNextStopSpawnAndReleaseV0 = false;
      let v2Played = false;
      let v2SrcStart = -1;
      let v2SrcEnd = -1;
      const origCreateOsc = ctx.createOscillator.bind(ctx);
      ctx.createOscillator = () => {
        const osc = origCreateOsc();
        if (hookNextStopSpawnAndReleaseV0) {
          hookNextStopSpawnAndReleaseV0 = false;
          const origStop = osc.stop.bind(osc);
          osc.stop = (when?: number): void => {
            origStop(when);
            if (when === undefined && engineRef !== null) {
              const target = engineRef;
              engineRef = null;
              v2SrcStart = ctx.allSources.length;
              v2Played = target.playVolatileDetonate();
              v2SrcEnd = ctx.allSources.length;
              for (let k = 0; k < v0Sources.length; k += 1) {
                v0Sources[k]!.triggerEnded();
              }
            }
          };
        }
        return osc;
      };

      const engine = new ProceduralSoundEngine({
        contextFactory: () => ctx,
        maxVoices: 6,
        seed: 0x03ef02,
      });
      engineRef = engine;
      engine.unlock();
      ctx.markGraphInitialized();
      ctx.currentTime = 10.0;

      const v0Start = ctx.allSources.length;
      expect(engine.playOverheatBlast()).toBe(true);
      v0Sources = ctx.allSources.slice(v0Start);

      const v1Start = ctx.allSources.length;
      hookNextStopSpawnAndReleaseV0 = true;
      expect(engine.playTurretHit()).toBe(true);
      const v1End = ctx.allSources.length;
      expect(engine.getTelemetry().activeVoices).toBe(2);

      engine.stopAllVoices();

      expect(v2Played).toBe(true);
      expect(v2SrcEnd).toBeGreaterThan(v2SrcStart);
      // V0 & V1 are released/disconnected, while newly created V2 survives untouched
      expect(engine.getTelemetry().activeVoices).toBe(1);
      for (let i = 0; i < v0Sources.length; i += 1) {
        expect(v0Sources[i]!.disconnectCount).toBeGreaterThanOrEqual(1);
      }
      for (let i = v1Start; i < v1End; i += 1) {
        expect(ctx.allSources[i]!.stopCalls).toBeGreaterThanOrEqual(2);
        expect(ctx.allSources[i]!.disconnectCount).toBeGreaterThanOrEqual(1);
      }
      for (let i = v2SrcStart; i < v2SrcEnd; i += 1) {
        expect(ctx.allSources[i]!.stopCalls).toBe(1);
        expect(ctx.allSources[i]!.disconnectCount).toBe(0);
      }
      expect(engine.stopAllVoices()).toBe(1);
      expect(engine.getTelemetry().activeVoices).toBe(0);
      engine.dispose();
    }

    {
      // Subcase b2: [V0, V1, V2_old] -> releasing V2_old spawns V3_new & releases V0 (swap-remove leaves [V3_new, V1]);
      // stopAllVoices must still stop V1 while preserving V3_new at index 0
      const ctx = new CaptureAudioContext(44100);
      let engineRef: ProceduralSoundEngine | null = null;
      let v0Sources: TriggerableCaptureSource[] = [];
      let hookNextStop = false;
      let v3Played = false;
      let v3SrcStart = -1;
      let v3SrcEnd = -1;
      const origCreateOsc = ctx.createOscillator.bind(ctx);
      ctx.createOscillator = () => {
        const osc = origCreateOsc();
        if (hookNextStop) {
          hookNextStop = false;
          const origStop = osc.stop.bind(osc);
          osc.stop = (when?: number): void => {
            origStop(when);
            if (when === undefined && engineRef !== null) {
              const target = engineRef;
              engineRef = null;
              v3SrcStart = ctx.allSources.length;
              v3Played = target.playVolatileDetonate();
              v3SrcEnd = ctx.allSources.length;
              for (let k = 0; k < v0Sources.length; k += 1) {
                v0Sources[k]!.triggerEnded();
              }
            }
          };
        }
        return osc;
      };

      const engine = new ProceduralSoundEngine({
        contextFactory: () => ctx,
        maxVoices: 6,
        seed: 0x03ef03,
      });
      engineRef = engine;
      engine.unlock();
      ctx.markGraphInitialized();
      ctx.currentTime = 12.0;

      const v0Start = ctx.allSources.length;
      expect(engine.playOverheatBlast()).toBe(true);
      v0Sources = ctx.allSources.slice(v0Start);

      const v1Start = ctx.allSources.length;
      expect(engine.playHeatHexBolt()).toBe(true);
      const v1End = ctx.allSources.length;
      expect(v1End).toBeGreaterThan(v1Start);

      const v2Start = ctx.allSources.length;
      hookNextStop = true;
      expect(engine.playTurretHit()).toBe(true);
      const v2End = ctx.allSources.length;
      expect(v2End).toBeGreaterThan(v2Start);
      expect(engine.getTelemetry().activeVoices).toBe(3);

      engine.stopAllVoices();

      expect(v3Played).toBe(true);
      expect(v3SrcEnd).toBeGreaterThan(v3SrcStart);
      expect(engine.getTelemetry().activeVoices).toBe(1);
      // Old V1 and V2_old must both be force-stopped & disconnected; V0 ended & disconnected; V3_new untouched
      for (let i = v1Start; i < v1End; i += 1) {
        expect(ctx.allSources[i]!.stopCalls).toBeGreaterThanOrEqual(2);
        expect(ctx.allSources[i]!.disconnectCount).toBeGreaterThanOrEqual(1);
      }
      for (let i = v2Start; i < v2End; i += 1) {
        expect(ctx.allSources[i]!.stopCalls).toBeGreaterThanOrEqual(2);
        expect(ctx.allSources[i]!.disconnectCount).toBeGreaterThanOrEqual(1);
      }
      for (let i = 0; i < v0Sources.length; i += 1) {
        expect(v0Sources[i]!.disconnectCount).toBeGreaterThanOrEqual(1);
      }
      for (let i = v3SrcStart; i < v3SrcEnd; i += 1) {
        expect(ctx.allSources[i]!.stopCalls).toBe(1);
        expect(ctx.allSources[i]!.disconnectCount).toBe(0);
      }
      expect(engine.stopAllVoices()).toBe(1);
      expect(engine.getTelemetry().activeVoices).toBe(0);
      engine.dispose();
    }
  });

  it('[Audit-03ef3c6 · P1-2a] commitVoice() aborts cleanly without incrementing playedCount or writing lastPlayedMs when src.onended setter calls stopAllVoices()', () => {
    {
      const ctx = new CaptureAudioContext(44100);
      const engine = new ProceduralSoundEngine({
        contextFactory: () => ctx,
        maxVoices: 4,
        seed: 0x03ef04,
      });
      engine.unlock();
      ctx.markGraphInitialized();
      ctx.currentTime = 20.0;

      const origCreateOsc = ctx.createOscillator.bind(ctx);
      let oscCount = 0;
      let secondOscOnEndedAssigned = false;
      let firstOscStoredHandler: AudioEndedHandler | null = null;
      const oscSpy = vi.spyOn(ctx, 'createOscillator').mockImplementation(() => {
        const osc = origCreateOsc();
        oscCount += 1;
        if (oscCount === 1) {
          Object.defineProperty(osc, 'onended', {
            configurable: true,
            get() {
              return firstOscStoredHandler;
            },
            set(fn: AudioEndedHandler | null) {
              if (fn !== null) {
                // Deliberately invoke stopAllVoices() BEFORE storing fn to also prove post-setter cleanup
                engine.stopAllVoices();
              }
              firstOscStoredHandler = fn;
            },
          });
        } else if (oscCount === 2) {
          let secondHandler: AudioEndedHandler | null = null;
          Object.defineProperty(osc, 'onended', {
            configurable: true,
            get() {
              return secondHandler;
            },
            set(fn: AudioEndedHandler | null) {
              if (fn !== null) {
                secondOscOnEndedAssigned = true;
              }
              secondHandler = fn;
            },
          });
        }
        return osc;
      });

      const playedBefore = engine.getTelemetry().playedCount;
      const poolBefore = Reflect.get(engine, 'freeVoicePoolCount') as number;
      const srcBefore = ctx.allSources.length;
      const nodeBefore = ctx.allVoiceNodes.length;

      const played = engine.playVolatileDetonate(); // 2 osc + 1 buffer, 130ms throttle
      oscSpy.mockRestore();

      expect(played).toBe(false);
      expect(secondOscOnEndedAssigned).toBe(false);
      expect(firstOscStoredHandler).toBeNull();
      expect(engine.getTelemetry().playedCount).toBe(playedBefore);
      expect(engine.getTelemetry().activeVoices).toBe(0);
      expect(Reflect.get(engine, 'freeVoicePoolCount')).toBe(poolBefore);
      expect((Reflect.get(engine, 'lastPlayedMs') as Map<string, number>).has('volatile_detonate')).toBe(
        false,
      );

      for (let i = srcBefore; i < ctx.allSources.length; i += 1) {
        expect(ctx.allSources[i]!.stopCalls).toBeGreaterThanOrEqual(2);
        expect(ctx.allSources[i]!.disconnectCount).toBeGreaterThanOrEqual(1);
        expect(ctx.allSources[i]!.onended).toBeNull();
      }
      for (let i = nodeBefore; i < ctx.allVoiceNodes.length; i += 1) {
        expect(ctx.allVoiceNodes[i]!.disconnectCount).toBeGreaterThanOrEqual(1);
      }

      // Immediate retry at exact same timestamp succeeds because lastPlayedMs was not polluted
      expect(engine.playVolatileDetonate()).toBe(true);
      expect(engine.getTelemetry().playedCount).toBe(playedBefore + 1);
      expect(engine.stopAllVoices()).toBe(1);
      engine.dispose();
    }
  });

  it('[Audit-03ef3c6 · P1-2b] prepareVoiceSlot() re-checks canSynthesize() and throttle after pruneExpiredVoices() callbacks', () => {
    {
      // Subcase d1: pruneExpiredVoices callback calls setMuted(true)
      const ctx = new CaptureAudioContext(44100);
      let engineRef: ProceduralSoundEngine | null = null;
      let hookNextStopMute = false;
      const origCreateOsc = ctx.createOscillator.bind(ctx);
      ctx.createOscillator = () => {
        const osc = origCreateOsc();
        if (hookNextStopMute) {
          hookNextStopMute = false;
          const origStop = osc.stop.bind(osc);
          osc.stop = (when?: number): void => {
            origStop(when);
            if (when === undefined && engineRef !== null) {
              const target = engineRef;
              engineRef = null;
              target.setMuted(true);
            }
          };
        }
        return osc;
      };

      const engine = new ProceduralSoundEngine({
        contextFactory: () => ctx,
        maxVoices: 4,
        seed: 0x03ef05,
      });
      engineRef = engine;
      engine.unlock();
      ctx.markGraphInitialized();
      ctx.currentTime = 30.0;

      hookNextStopMute = true;
      expect(engine.playOverheatBlast()).toBe(true);
      expect(engine.getTelemetry().activeVoices).toBe(1);

      const playedBefore = engine.getTelemetry().playedCount;
      const srcBefore = ctx.allSources.length;
      ctx.currentTime = 35.0; // expire V1 without prematurely pruning via getTelemetry()
      expect(engine.playVolatileDetonate()).toBe(false);
      expect(ctx.allSources.length).toBe(srcBefore);
      expect(engine.getTelemetry().activeVoices).toBe(0);
      expect(engine.getTelemetry().playedCount).toBe(playedBefore);
      expect((Reflect.get(engine, 'lastPlayedMs') as Map<string, number>).has('volatile_detonate')).toBe(
        false,
      );
      engine.dispose();
    }

    {
      // Subcase d2: pruneExpiredVoices callback plays same-key playVolatileDetonate() -> outer call must not bypass throttle
      const ctx = new CaptureAudioContext(44100);
      let engineRef: ProceduralSoundEngine | null = null;
      let hookNextStopReplaySameKey = false;
      let innerPlayed = false;
      const origCreateOsc = ctx.createOscillator.bind(ctx);
      ctx.createOscillator = () => {
        const osc = origCreateOsc();
        if (hookNextStopReplaySameKey) {
          hookNextStopReplaySameKey = false;
          const origStop = osc.stop.bind(osc);
          osc.stop = (when?: number): void => {
            origStop(when);
            if (when === undefined && engineRef !== null) {
              const target = engineRef;
              engineRef = null;
              innerPlayed = target.playVolatileDetonate();
            }
          };
        }
        return osc;
      };

      const engine = new ProceduralSoundEngine({
        contextFactory: () => ctx,
        maxVoices: 4,
        seed: 0x03ef06,
      });
      engineRef = engine;
      engine.unlock();
      ctx.markGraphInitialized();
      ctx.currentTime = 40.0;

      hookNextStopReplaySameKey = true;
      expect(engine.playOverheatBlast()).toBe(true);

      const playedBefore = engine.getTelemetry().playedCount;
      const throttledBefore = engine.getTelemetry().throttledCount;
      ctx.currentTime = 45.0; // expire V1 without prematurely pruning via getTelemetry()
      const outerPlayed = engine.playVolatileDetonate();

      expect(innerPlayed).toBe(true);
      expect(outerPlayed).toBe(false);
      expect(engine.getTelemetry().playedCount).toBe(playedBefore + 1);
      expect(engine.getTelemetry().throttledCount).toBe(throttledBefore + 1);
      expect(engine.getTelemetry().activeVoices).toBe(1);
      expect(engine.stopAllVoices()).toBe(1);
      engine.dispose();
    }
  });

  it('[Audit-03ef3c6 · P1-2c] renderVoice() guards synthesis-time re-entrancy to preserve preparedSlotScratch, metadata, and singleVoice uniqueness', () => {
    {
      // Subcase e1: re-entrant playTurretHit() during ctx.createOscillator() inside playVolatileDetonate()
      const ctx = new CaptureAudioContext(44100);
      const engine = new ProceduralSoundEngine({
        contextFactory: () => ctx,
        maxVoices: 6,
        seed: 0x03ef07,
      });
      engine.unlock();
      ctx.markGraphInitialized();
      ctx.currentTime = 50.0;

      const origCreateOsc = ctx.createOscillator.bind(ctx);
      let reenterOnce = true;
      let reentrantPlayed = true;
      const oscSpy = vi.spyOn(ctx, 'createOscillator').mockImplementation(() => {
        const osc = origCreateOsc();
        if (reenterOnce) {
          reenterOnce = false;
          reentrantPlayed = engine.playTurretHit();
        }
        return osc;
      });

      const oscBefore = ctx.oscs.length;
      const bufBefore = ctx.bufs.length;
      const outerPlayed = engine.playVolatileDetonate(); // 2 osc + 1 pink noise, priority 3, tag 'volatile_detonate'
      oscSpy.mockRestore();

      expect(reentrantPlayed).toBe(false);
      expect(outerPlayed).toBe(true);
      expect(ctx.oscs.length - oscBefore).toBe(2);
      expect(ctx.bufs.length - bufBefore).toBe(1);
      expect(engine.getTelemetry().activeVoices).toBe(1);

      const activeHandles = Reflect.get(engine, 'activeVoiceHandles') as ReadonlyArray<{
        readonly tag: string;
        readonly priority: number;
        readonly sourceCount: number;
      }>;
      expect(activeHandles).toHaveLength(1);
      expect(activeHandles[0]?.tag).toBe('volatile_detonate');
      expect(activeHandles[0]?.priority).toBe(3);
      expect(activeHandles[0]?.sourceCount).toBe(3);

      const preparedScratch = Reflect.get(engine, 'preparedSlotScratch') as {
        readonly throttleKey: string;
      };
      expect(preparedScratch.throttleKey).toBe('volatile_detonate');
      const lastPlayed = Reflect.get(engine, 'lastPlayedMs') as Map<string, number>;
      expect(lastPlayed.has('volatile_detonate')).toBe(true);
      expect(lastPlayed.has('turret_hit')).toBe(false);

      // After outer synthesis exits, playTurretHit() works normally
      expect(engine.playTurretHit()).toBe(true);
      expect(engine.getTelemetry().activeVoices).toBe(2);
      expect(engine.stopAllVoices()).toBe(2);
      engine.dispose();
    }

    {
      // Subcase e2: re-entrant same-key singleVoice playOverheat(true) during preemptCandidate.release(true)
      const ctx = new CaptureAudioContext(44100);
      let engineRef: ProceduralSoundEngine | null = null;
      let hookNextStopReentrantSingleVoice = false;
      let reentrantSingleVoicePlayed = true;
      const origCreateOsc = ctx.createOscillator.bind(ctx);
      ctx.createOscillator = () => {
        const osc = origCreateOsc();
        if (hookNextStopReentrantSingleVoice) {
          hookNextStopReentrantSingleVoice = false;
          const origStop = osc.stop.bind(osc);
          osc.stop = (when?: number): void => {
            origStop(when);
            if (when === undefined && engineRef !== null) {
              const target = engineRef;
              engineRef = null;
              reentrantSingleVoicePlayed = target.playOverheat(true);
            }
          };
        }
        return osc;
      };

      const engine = new ProceduralSoundEngine({
        contextFactory: () => ctx,
        maxVoices: 6,
        seed: 0x03ef08,
      });
      engineRef = engine;
      engine.unlock();
      ctx.markGraphInitialized();
      ctx.currentTime = 60.0;

      hookNextStopReentrantSingleVoice = true;
      expect(engine.playOverheat(true)).toBe(true); // 2 osc + 1 noise, singleVoice = true
      expect(engine.getTelemetry().activeVoices).toBe(1);

      // playOverheat(false) preempts existing 'overheat' voice; re-entrant playOverheat(true) must be blocked so singleVoice holds
      expect(engine.playOverheat(false)).toBe(true); // 1 osc + 0 noise
      expect(reentrantSingleVoicePlayed).toBe(false);
      expect(engine.getTelemetry().activeVoices).toBe(1);

      const activeHandles = Reflect.get(engine, 'activeVoiceHandles') as ReadonlyArray<{
        readonly tag: string;
        readonly sourceCount: number;
      }>;
      expect(activeHandles).toHaveLength(1);
      expect(activeHandles[0]?.tag).toBe('overheat');
      expect(activeHandles[0]?.sourceCount).toBe(1);

      expect(engine.stopAllVoices()).toBe(1);
      expect(engine.getTelemetry().activeVoices).toBe(0);
      engine.dispose();
    }
  });

  it('[Audit-c81e212 · P1-1] commitVoice aborts on re-entrant mute/volume=0, renderVoice clears scratch on depth>0, and partial-setup throws never orphan connected sources', () => {
    // (a) Re-entrant setMuted(true) inside duplicate.release(true) during commitVoice must abort commit
    // (activeVoices=0, playedCount unchanged, lastPlayedMs NOT poisoned so unmute plays immediately)
    {
      const ctx = new CaptureAudioContext(44100);
      let engineRef: ProceduralSoundEngine | null = null;
      let hookNextStopMute = false;
      const origCreateOsc = ctx.createOscillator.bind(ctx);
      ctx.createOscillator = () => {
        const osc = origCreateOsc();
        if (hookNextStopMute) {
          hookNextStopMute = false;
          const origStop = osc.stop.bind(osc);
          osc.stop = (when?: number): void => {
            origStop(when);
            if (when === undefined && engineRef !== null) {
              const target = engineRef;
              engineRef = null;
              target.setMuted(true);
            }
          };
        }
        return osc;
      };

      const engine = new ProceduralSoundEngine({
        contextFactory: () => ctx,
        maxVoices: 6,
        seed: 0xc81e01,
      });
      engineRef = engine;
      engine.unlock();
      ctx.markGraphInitialized();
      ctx.currentTime = 10.0;

      hookNextStopMute = true;
      // playOverheat has singleVoice=true & throttleMs=0; use a voice with throttle or check playedCount/activeVoices
      expect(engine.playOverheat(true)).toBe(true);
      expect(engine.getTelemetry().playedCount).toBe(1);
      expect(engine.getTelemetry().activeVoices).toBe(1);

      // Re-triggering playOverheat(false) preempts old overheat -> stop() calls setMuted(true)
      const srcStart = ctx.allSources.length;
      expect(engine.playOverheat(false)).toBe(false);
      expect(engine.getTelemetry().activeVoices).toBe(0);
      expect(engine.getTelemetry().playedCount).toBe(1);
      // Newly started source must have been stopped and disconnected on abort
      expect(ctx.allSources.length).toBeGreaterThan(srcStart);
      for (let i = srcStart; i < ctx.allSources.length; i += 1) {
        expect(ctx.allSources[i]!.disconnectCount).toBeGreaterThanOrEqual(1);
      }

      // Also verify preemption of a throttled voice (playVolatileDetonate, throttleMs>0) when stop() calls setMasterVolume(0):
      engine.setMuted(false);
      engine.setMasterVolume(1);
      const max1Ctx = new CaptureAudioContext(44100);
      let max1Ref: ProceduralSoundEngine | null = null;
      let hookZeroVol = false;
      const origMax1Osc = max1Ctx.createOscillator.bind(max1Ctx);
      max1Ctx.createOscillator = () => {
        const osc = origMax1Osc();
        if (hookZeroVol) {
          hookZeroVol = false;
          const origStop = osc.stop.bind(osc);
          osc.stop = (when?: number): void => {
            origStop(when);
            if (when === undefined && max1Ref !== null) {
              const target = max1Ref;
              max1Ref = null;
              target.setMasterVolume(0);
            }
          };
        }
        return osc;
      };
      const max1Engine = new ProceduralSoundEngine({
        contextFactory: () => max1Ctx,
        maxVoices: 1,
        seed: 0xc81e02,
      });
      max1Ref = max1Engine;
      max1Engine.unlock();
      max1Ctx.markGraphInitialized();
      max1Ctx.currentTime = 20.0;
      hookZeroVol = true;
      expect(max1Engine.playHit({ isCrit: false, armorMitigated: false, piercedCount: 0 })).toBe(true);
      // Higher-priority playVolatileDetonate preempts hit -> stop() sets masterVolume=0 -> must abort & NOT poison lastPlayedMs!
      expect(max1Engine.playVolatileDetonate()).toBe(false);
      expect(max1Engine.getTelemetry().activeVoices).toBe(0);
      expect(max1Engine.getTelemetry().playedCount).toBe(1);
      const lastPlayed = Reflect.get(max1Engine, 'lastPlayedMs') as Map<string, number>;
      expect(lastPlayed.has('volatile_detonate')).toBe(false);
      // Restoring volume at the same timestamp plays volatile_detonate cleanly (not throttled)
      max1Engine.setMasterVolume(0.8);
      expect(max1Engine.playVolatileDetonate()).toBe(true);
      engine.dispose();
      max1Engine.dispose();
    }

    // (b) renderVoice() synthesizingDepth > 0 early return must clear populated preparedSlotScratch.preemptCandidate
    {
      const ctx = new CaptureAudioContext(44100);
      const engine = new ProceduralSoundEngine({
        contextFactory: () => ctx,
        maxVoices: 1,
        seed: 0xc81e03,
      });
      engine.unlock();
      ctx.markGraphInitialized();
      ctx.currentTime = 30.0;
      expect(engine.playHit({ isCrit: false, armorMitigated: false, piercedCount: 0 })).toBe(true);
      const scratch = Reflect.get(engine, 'preparedSlotScratch') as { preemptCandidate: unknown };
      // Call prepareVoiceSlot while synthesizingDepth === 0 so preemptCandidate is genuinely populated
      const prepareFn = Reflect.get(engine, 'prepareVoiceSlot') as (
        key: string,
        throttleMs: number,
        priority: number,
        singleVoice?: boolean,
      ) => unknown;
      const renderFn = Reflect.get(engine, 'renderVoice') as (
        tones: readonly unknown[],
        noises: readonly unknown[],
        slot: unknown,
      ) => boolean;
      const slot = prepareFn.call(engine, 'volatile_detonate', 0, 3, true);
      expect(slot).not.toBeNull();
      expect(scratch.preemptCandidate).not.toBeNull();
      // Now enter renderVoice with synthesizingDepth > 0 -> must abort AND clear scratch.preemptCandidate
      Reflect.set(engine, 'synthesizingDepth', 1);
      expect(renderFn.call(engine, [], [], slot)).toBe(false);
      Reflect.set(engine, 'synthesizingDepth', 0);
      expect(scratch.preemptCandidate).toBeNull();
      engine.dispose();
    }

    // (c) Partial-setup throw after osc/source.connect() before add*Source() must still disconnect the source
    {
      const testOrphanThrow = (
        trigger: (eng: ProceduralSoundEngine) => boolean,
        seed: number,
        failGainConnectIndex: number,
      ): void => {
        const ctx = new CaptureAudioContext(44100);
        const engine = new ProceduralSoundEngine({
          contextFactory: () => ctx,
          maxVoices: 6,
          seed,
        });
        engine.unlock();
        ctx.markGraphInitialized();
        ctx.currentTime = 40.0;
        let gainConnects = 0;
        const origCreateGain = ctx.createGain.bind(ctx);
        ctx.createGain = () => {
          const g = origCreateGain();
          const origConnect = g.connect.bind(g);
          g.connect = (dest) => {
            gainConnects += 1;
            if (gainConnects === failGainConnectIndex) {
              throw new Error('simulated gain.connect throw');
            }
            return origConnect(dest);
          };
          return g;
        };
        const nodesBefore = ctx.allVoiceNodes.length;
        expect(trigger(engine)).toBe(false);
        expect(ctx.allVoiceNodes.length).toBeGreaterThan(nodesBefore);
        for (let i = nodesBefore; i < ctx.allVoiceNodes.length; i += 1) {
          expect(
            ctx.allVoiceNodes[i]!.disconnectCount,
            `voice node #${i - nodesBefore} must be disconnected on partial-setup throw`,
          ).toBeGreaterThanOrEqual(1);
        }
        engine.dispose();
      };

      // renderVoice tone: gainNode.connect(voiceBus) throws after osc.connect(gainNode)
      testOrphanThrow((eng) => eng.playTurretHit(), 0xc81e04, 1);
      // playBossWarningHorn airSource: airGain.connect(voiceBus) (2nd gain.connect) throws after airSource.connect(airFilter)
      testOrphanThrow((eng) => eng.playBossWarningHorn(1), 0xc81e05, 2);
      // playBossSpawn noiseSource: noiseGain.connect(voiceBus) (2nd gain.connect) throws after noiseSource.connect(noiseFilter)
      testOrphanThrow((eng) => eng.playBossSpawn(1), 0xc81e06, 2);
    }
  });

  it('[Audit-2a09c19 · P1-4] synthesis loops in playBossWarningHorn, playBossSpawn, and renderVoice abort immediately on mid-synthesis suspend/mute without allocating remaining nodes', () => {
    const verifyMidSynthAbort = (
      mode: 'suspend' | 'mute',
      trigger: (eng: ProceduralSoundEngine) => boolean,
      seed: number,
    ): void => {
      const ctx = new CaptureAudioContext(44100);
      const engine = new ProceduralSoundEngine({
        contextFactory: () => ctx,
        maxVoices: 6,
        seed,
      });
      engine.unlock();
      ctx.markGraphInitialized();
      ctx.currentTime = 50.0;

      let oscCreated = 0;
      const origCreateOsc = ctx.createOscillator.bind(ctx);
      ctx.createOscillator = () => {
        oscCreated += 1;
        const osc = origCreateOsc();
        if (oscCreated === 1) {
          if (mode === 'suspend') {
            ctx.state = 'suspended';
          } else {
            engine.setMuted(true);
          }
        }
        return osc;
      };
      let bufCreated = 0;
      const origCreateBuf = ctx.createBufferSource.bind(ctx);
      ctx.createBufferSource = () => {
        bufCreated += 1;
        return origCreateBuf();
      };
      const nodesBefore = ctx.allVoiceNodes.length;

      expect(trigger(engine)).toBe(false);
      // Must abort immediately after the 1st oscillator instead of building chord[1..N] + air/noise buffer source!
      expect(oscCreated, `${mode} must stop after 1st oscillator`).toBe(1);
      expect(bufCreated, `${mode} must allocate 0 trailing buffer sources`).toBe(0);
      expect(engine.getTelemetry().activeVoices).toBe(0);
      for (let i = nodesBefore; i < ctx.allVoiceNodes.length; i += 1) {
        expect(ctx.allVoiceNodes[i]!.disconnectCount).toBeGreaterThanOrEqual(1);
      }
      engine.dispose();
    };

    verifyMidSynthAbort('suspend', (eng) => eng.playBossWarningHorn(1), 0x2a0901);
    verifyMidSynthAbort('mute', (eng) => eng.playBossWarningHorn(1), 0x2a0902);
    verifyMidSynthAbort('suspend', (eng) => eng.playBossSpawn(1), 0x2a0903);
    verifyMidSynthAbort('mute', (eng) => eng.playVolatileDetonate(), 0x2a0904);
  });

  it('[Audit-4eab85a · P2] mid-layer suspend/mute inside createBiquadFilter or createGain aborts immediately without allocating trailing nodes in playBossWarningHorn, playBossSpawn, and renderVoice', () => {
    const verifyMidLayerAbort = (
      label: string,
      hookKind: 'filter' | 'gain',
      failOnCallIndex: number,
      mode: 'suspend' | 'mute',
      trigger: (eng: ProceduralSoundEngine) => boolean,
      seed: number,
      expectedMaxGains: number,
      expectedMaxOscs: number,
      expectedMaxBufs: number,
    ): void => {
      const ctx = new CaptureAudioContext(44100);
      const engine = new ProceduralSoundEngine({
        contextFactory: () => ctx,
        maxVoices: 6,
        seed,
      });
      engine.unlock();
      ctx.markGraphInitialized();
      ctx.currentTime = 60.0;

      let filterCalls = 0;
      let gainCalls = 0;
      let oscCalls = 0;
      let bufCalls = 0;
      const origCreateFilter = ctx.createBiquadFilter.bind(ctx);
      const origCreateGain = ctx.createGain.bind(ctx);
      const origCreateOsc = ctx.createOscillator.bind(ctx);
      const origCreateBuf = ctx.createBufferSource.bind(ctx);

      const triggerDisable = () => {
        if (mode === 'suspend') {
          ctx.state = 'suspended';
        } else {
          engine.setMuted(true);
        }
      };

      ctx.createBiquadFilter = () => {
        filterCalls += 1;
        const f = origCreateFilter();
        if (hookKind === 'filter' && filterCalls === failOnCallIndex) {
          triggerDisable();
        }
        return f;
      };
      ctx.createGain = () => {
        gainCalls += 1;
        const g = origCreateGain();
        if (hookKind === 'gain' && gainCalls === failOnCallIndex) {
          triggerDisable();
        }
        return g;
      };
      ctx.createOscillator = () => {
        oscCalls += 1;
        return origCreateOsc();
      };
      ctx.createBufferSource = () => {
        bufCalls += 1;
        return origCreateBuf();
      };

      const nodesBefore = ctx.allVoiceNodes.length;
      expect(trigger(engine), `${label} must return false`).toBe(false);
      expect(gainCalls, `${label}: trailing createGain calls`).toBeLessThanOrEqual(expectedMaxGains);
      expect(oscCalls, `${label}: trailing createOscillator calls`).toBeLessThanOrEqual(expectedMaxOscs);
      expect(bufCalls, `${label}: trailing createBufferSource calls`).toBeLessThanOrEqual(expectedMaxBufs);
      expect(engine.getTelemetry().activeVoices).toBe(0);
      for (let i = nodesBefore; i < ctx.allVoiceNodes.length; i += 1) {
        expect(ctx.allVoiceNodes[i]!.disconnectCount).toBeGreaterThanOrEqual(1);
      }
      engine.dispose();
    };

    // 1. playBossWarningHorn: suspend inside hornFilter (1st filter) -> 0 gains, 0 oscs, 0 bufs
    verifyMidLayerAbort('horn-filter1', 'filter', 1, 'suspend', (e) => e.playBossWarningHorn(1), 0x4eab01, 0, 0, 0);
    // 2. playBossWarningHorn: mute inside airFilter (2nd filter) -> only 1 hornGain (no airGain), 0 bufs
    verifyMidLayerAbort('horn-filter2', 'filter', 2, 'mute', (e) => e.playBossWarningHorn(1), 0x4eab02, 1, 99, 0);
    // 3. playBossSpawn: suspend inside hornFilter (1st filter) -> 0 gains, 0 oscs, 0 bufs
    verifyMidLayerAbort('spawn-filter1', 'filter', 1, 'suspend', (e) => e.playBossSpawn(1), 0x4eab03, 0, 0, 0);
    // 4. playBossSpawn: mute inside noiseGain (2nd gain) -> 2 gains, 0 bufs
    verifyMidLayerAbort('spawn-gain2', 'gain', 2, 'mute', (e) => e.playBossSpawn(1), 0x4eab04, 2, 99, 0);
    // 5. renderVoice tone: suspend inside tone createGain (1st gain) -> 1 gain, 0 oscs, 0 bufs
    verifyMidLayerAbort('render-tone-gain1', 'gain', 1, 'suspend', (e) => e.playTurretHit(), 0x4eab05, 1, 0, 0);
    // 6. renderVoice noise: mute inside noise createBiquadFilter (1st filter of playVolatileDetonate noise layer after tones) -> 0 bufs
    verifyMidLayerAbort('render-noise-filter', 'filter', 1, 'mute', (e) => e.playVolatileDetonate(), 0x4eab06, 99, 99, 0);
  });

  it('[Audit-eb49793 · P1] post-scheduling mute/stop inside AudioParam/filter callbacks aborts before connect() in playBossWarningHorn, playBossSpawn, and renderVoice', () => {
    const verifyNoConnectAfterScheduleAbort = (
      label: string,
      hookTarget: 'hornGainRamp' | 'chordOscFreq' | 'toneOscFreq' | 'toneFilterFreq',
      mode: 'mute' | 'stopAll',
      trigger: (eng: ProceduralSoundEngine) => boolean,
      seed: number,
    ): void => {
      const ctx = new CaptureAudioContext(44100);
      const engine = new ProceduralSoundEngine({
        contextFactory: () => ctx,
        maxVoices: 6,
        seed,
      });
      engine.unlock();
      ctx.markGraphInitialized();
      ctx.currentTime = 70.0;

      let aborted = false;
      let connectsAfterAbort = 0;
      const fireAbort = () => {
        if (aborted) return;
        aborted = true;
        if (mode === 'mute') {
          engine.setMuted(true);
        } else {
          engine.stopAllVoices();
        }
      };

      const wrapConnect = <T extends { connect(dest: unknown): unknown }>(node: T): T => {
        const origConnect = node.connect.bind(node);
        node.connect = ((dest: unknown) => {
          if (aborted) {
            connectsAfterAbort += 1;
          }
          return origConnect(dest);
        }) as T['connect'];
        return node;
      };

      let gainIdx = 0;
      const origCreateGain = ctx.createGain.bind(ctx);
      ctx.createGain = () => {
        gainIdx += 1;
        const g = wrapConnect(origCreateGain());
        if (hookTarget === 'hornGainRamp' && gainIdx === 1) {
          const origRamp = g.gain.linearRampToValueAtTime.bind(g.gain);
          g.gain.linearRampToValueAtTime = (v: number, t: number) => {
            origRamp(v, t);
            fireAbort();
          };
        }
        return g;
      };

      let oscIdx = 0;
      const origCreateOsc = ctx.createOscillator.bind(ctx);
      ctx.createOscillator = () => {
        oscIdx += 1;
        const osc = wrapConnect(origCreateOsc());
        if (hookTarget === 'chordOscFreq' && oscIdx === 1) {
          const origSet = osc.frequency.setValueAtTime.bind(osc.frequency);
          osc.frequency.setValueAtTime = (v: number, t: number) => {
            origSet(v, t);
            fireAbort();
          };
        } else if (hookTarget === 'toneOscFreq' && oscIdx === 1) {
          const origSet = osc.frequency.setValueAtTime.bind(osc.frequency);
          osc.frequency.setValueAtTime = (v: number, t: number) => {
            origSet(v, t);
            fireAbort();
          };
        }
        return osc;
      };

      let filterIdx = 0;
      const origCreateFilter = ctx.createBiquadFilter.bind(ctx);
      ctx.createBiquadFilter = () => {
        filterIdx += 1;
        const f = wrapConnect(origCreateFilter());
        if (hookTarget === 'toneFilterFreq' && filterIdx === 1) {
          const origSet = f.frequency.setValueAtTime.bind(f.frequency);
          f.frequency.setValueAtTime = (v: number, t: number) => {
            origSet(v, t);
            fireAbort();
          };
        }
        return f;
      };

      const nodesBefore = ctx.allVoiceNodes.length;
      expect(trigger(engine), `${label} must return false`).toBe(false);
      expect(aborted, `${label} hook must have fired`).toBe(true);
      expect(
        connectsAfterAbort,
        `${label}: zero connect() calls permitted after ${mode} inside AudioParam scheduling`,
      ).toBe(0);
      expect(engine.getTelemetry().activeVoices).toBe(0);
      for (let i = nodesBefore; i < ctx.allVoiceNodes.length; i += 1) {
        expect(ctx.allVoiceNodes[i]!.disconnectCount).toBeGreaterThanOrEqual(1);
      }
      engine.dispose();
    };

    verifyNoConnectAfterScheduleAbort('horn-gain-ramp-mute', 'hornGainRamp', 'mute', (e) => e.playBossWarningHorn(1), 0xeb4901);
    verifyNoConnectAfterScheduleAbort('horn-chord-osc-stop', 'chordOscFreq', 'stopAll', (e) => e.playBossWarningHorn(1), 0xeb4902);
    verifyNoConnectAfterScheduleAbort('spawn-gain-ramp-mute', 'hornGainRamp', 'mute', (e) => e.playBossSpawn(1), 0xeb4903);
    verifyNoConnectAfterScheduleAbort('spawn-chord-osc-stop', 'chordOscFreq', 'stopAll', (e) => e.playBossSpawn(1), 0xeb4904);
    verifyNoConnectAfterScheduleAbort('render-tone-osc-mute', 'toneOscFreq', 'mute', (e) => e.playTurretHit(), 0xeb4905);
    verifyNoConnectAfterScheduleAbort('render-tone-filter-stop', 'toneFilterFreq', 'stopAll', (e) => e.playFire('ashrain'), 0xeb4906);
  });
});
