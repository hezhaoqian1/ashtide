import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MAX_VOICES, ProceduralSoundEngine } from '../src/audio/soundEngine.ts';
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
  private lastScheduledTime: number | null = null;

  constructor(initial: number) {
    this.value = initial;
    this.lastScheduledValue = initial;
  }

  setValueAtTime(v: number, t: number): void {
    if (!Number.isFinite(v) || !Number.isFinite(t) || t < 0) {
      throw new RangeError(`setValueAtTime requires finite args and time >= 0, got (${v}, ${t})`);
    }
    this.value = v;
    this.lastScheduledValue = v;
    this.lastScheduledTime = t;
    this.ops.push({ op: 'set', value: v, time: t });
  }

  linearRampToValueAtTime(v: number, t: number): void {
    if (!Number.isFinite(v) || !Number.isFinite(t) || t < 0) {
      throw new RangeError(
        `linearRampToValueAtTime requires finite args and time >= 0, got (${v}, ${t})`,
      );
    }
    this.value = v;
    this.lastScheduledValue = v;
    this.lastScheduledTime = t;
    this.ops.push({ op: 'lin', value: v, time: t });
  }

  exponentialRampToValueAtTime(v: number, t: number): void {
    if (!Number.isFinite(v) || v < 0.0001) {
      throw new RangeError(`exponentialRampToValueAtTime target must be >= 0.0001, got ${v}`);
    }
    if (!Number.isFinite(this.lastScheduledValue) || this.lastScheduledValue <= 0) {
      throw new RangeError(
        `exponentialRampToValueAtTime start must be > 0, got ${this.lastScheduledValue}`,
      );
    }
    if (!Number.isFinite(t) || t < 0) {
      throw new RangeError(`exponentialRampToValueAtTime time must be >= 0, got ${t}`);
    }
    if (this.lastScheduledTime !== null && t <= this.lastScheduledTime) {
      throw new RangeError(
        `exponentialRampToValueAtTime time (${t}) must be > lastScheduledTime (${this.lastScheduledTime})`,
      );
    }
    this.value = v;
    this.lastScheduledValue = v;
    this.lastScheduledTime = t;
    this.ops.push({ op: 'exp', value: v, time: t });
  }

  cancelScheduledValues(t: number): void {
    if (!Number.isFinite(t) || t < 0) {
      throw new RangeError(`cancelScheduledValues requires finite time >= 0, got ${t}`);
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
  private readonly data: Float32Array;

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
  readonly frequency = new CaptureAudioParam(440);
  onended: (() => unknown) | null = null;
  startedAt: number | null = null;
  stoppedAt: number | null = null;
  private endedFired = false;

  start(when = 0): void {
    this.startedAt = when;
  }

  stop(when = 0): void {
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

  start(when = 0, offset?: number): void {
    this.startedAt = when;
    this.startedOffset = offset;
  }

  stop(when = 0): void {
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

class CaptureAudioContext implements AudioContextLike {
  state: AudioContextStateLike = 'running';
  currentTime = 1.0;
  readonly sampleRate = 44100;
  readonly destination = new CaptureAudioNode();
  readonly oscs: CaptureOscillatorNode[] = [];
  readonly bufs: CaptureBufferSourceNode[] = [];
  readonly allSources: TriggerableCaptureSource[] = [];
  readonly allVoiceNodes: CaptureAudioNode[] = [];
  private bufCount = 0;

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
    const kind: 'white' | 'pink' = this.bufCount === 0 ? 'white' : 'pink';
    this.bufCount += 1;
    return new CaptureAudioBuffer(len, sr, kind);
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
  const ctx = new CaptureAudioContext();
  const engine = new ProceduralSoundEngine({
    contextFactory: () => ctx,
    seed: 0x37b01,
  });
  engine.unlock();
  const played = fn(engine);
  const snap = sliceVoiceSnapshot(ctx, played, 0, 0);
  engine.dispose();
  return snap;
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

/**
 * Extracts the exact class method body from `src/audio/soundEngine.ts` using balanced brace scanning.
 */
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

/**
 * Extracts top-level argument lists for every `this.renderVoice(...)` call using balanced delimiter scanning,
 * preventing nested parentheses in argument 0 from hiding an inline array literal in argument 1.
 */
function extractRenderVoiceArgLists(body: string): string[][] {
  const results: string[][] = [];
  const needle = 'this.renderVoice(';
  let searchFrom = 0;
  while (searchFrom < body.length) {
    const idx = body.indexOf(needle, searchFrom);
    if (idx === -1) {
      break;
    }
    let i = idx + needle.length;
    let parenDepth = 1;
    let bracketDepth = 0;
    let braceDepth = 0;
    const args: string[] = [];
    let argStart = i;
    while (i < body.length && parenDepth > 0) {
      const ch = body[i]!;
      if (ch === '(') parenDepth += 1;
      else if (ch === ')') {
        parenDepth -= 1;
        if (parenDepth === 0) {
          args.push(body.slice(argStart, i));
          break;
        }
      } else if (ch === '[') bracketDepth += 1;
      else if (ch === ']') bracketDepth -= 1;
      else if (ch === '{') braceDepth += 1;
      else if (ch === '}') braceDepth -= 1;
      else if (ch === ',' && parenDepth === 1 && bracketDepth === 0 && braceDepth === 0) {
        args.push(body.slice(argStart, i));
        argStart = i + 1;
      }
      i += 1;
    }
    results.push(args);
    searchFrom = i + 1;
  }
  return results;
}

// Pre-refactor bit-exact SHA-256 golden digests captured from unmodified src/audio/soundEngine.ts @ ae6bca2
const GOLDEN_ISOLATED_DIGESTS: Readonly<
  Record<string, { readonly sha256: string; readonly oscs: number; readonly noises: number }>
> = {
  'playFire:heavy_cannon:normal': {
    sha256: 'e3fda941cae5af0796637ec147011f6a5949d79acd165b8da8a2057ad070e465',
    oscs: 1,
    noises: 1,
  },
  'playFire:autocannon:normal': {
    sha256: '3c291b3fcda9145577757a039c5331fba7f1dbf4f1875846090a3fbf543cf155',
    oscs: 1,
    noises: 1,
  },
  'playFire:scattergun:normal': {
    sha256: 'd1b6b61585d10989518413eb81b609c200a3089d2e0683e8f5b4d83c50930a1e',
    oscs: 1,
    noises: 1,
  },
  'playFire:pierce_lance:normal': {
    sha256: '15c3a7d4fafcfe75be96a3fbf0db4026fe7179f7a1e954d136f341fbbfe296d2',
    oscs: 2,
    noises: 0,
  },
  'playFire:boomerang_blade:normal': {
    sha256: '8c62c40790fa6304ece418e871dd9104dc94a1c73de26a0e963cc26055ce6f82',
    oscs: 1,
    noises: 1,
  },
  'playFire:incendiary_mortar:normal': {
    sha256: '86bc97d7b2da5b85bedce24b4e930f4f48f618cc589f5e078c4926a313f24dc5',
    oscs: 1,
    noises: 1,
  },
  'playFire:autocannon:redline': {
    sha256: '88de43cc458898eeff266a9429e73c2fe26cf6fc006dde6e2761bfd3658b8994',
    oscs: 2,
    noises: 1,
  },
  'playTurretFire:rapid_stream:normal': {
    sha256: '3c291b3fcda9145577757a039c5331fba7f1dbf4f1875846090a3fbf543cf155',
    oscs: 1,
    noises: 1,
  },
  'playTurretFire:rapid_stream:redline': {
    sha256: '0cfc53efa55c4dc2f41d8fa26acc451a17b401f48c31bcc9076740c61f2e06f6',
    oscs: 2,
    noises: 1,
  },
  'playTurretFire:pierce_slug:normal': {
    sha256: '488f36a413fcc627179b0fdf11ec3a6a3c3c7ed611fa7a00ad9112d0183d1626',
    oscs: 2,
    noises: 1,
  },
  'playTurretFire:pierce_slug:redline': {
    sha256: '1561f9343769625bd48fe8e755f2b221fb087ee57da6b022d7df6232be46a19f',
    oscs: 2,
    noises: 1,
  },
  'playTurretFire:breach_scatter:normal': {
    sha256: '57e8ba372ff937940101614f9eaa4272de788b26be6e54c94749eb65cb6a9eb5',
    oscs: 1,
    noises: 2,
  },
  'playTurretFire:breach_scatter:redline': {
    sha256: 'faf20b340ec7ea0d41acea05d18c79122f4952e17f7525028bcf4c12f904a051',
    oscs: 1,
    noises: 2,
  },
  'playTurretFire:escalating_lance:normal': {
    sha256: 'c7815bf344adc5c3f137295a49d0d865c3b7cb852b176e1b7e91a2ce4220f429',
    oscs: 2,
    noises: 1,
  },
  'playTurretFire:escalating_lance:redline': {
    sha256: '1272d32f1b295939d7238a86b0cce6bd8080a1ee1d462b54a6b1b8207c82589a',
    oscs: 2,
    noises: 1,
  },
  'playTurretFire:delayed_mortar:normal': {
    sha256: '9c330978870cf7cadfaa62d97e1fb1a2b962276193d52877eac9503bf4d08a55',
    oscs: 2,
    noises: 1,
  },
  'playTurretFire:delayed_mortar:redline': {
    sha256: '49de06f369813bff5234f689731c70a1be86a1ddf1e2a85df9e76650883b4049',
    oscs: 2,
    noises: 1,
  },
  'playTurretFire:returning_blade:normal': {
    sha256: 'e24b7014fd53ba7e87656e533fda33436846123fd01a71eaa6ecaf8873857391',
    oscs: 2,
    noises: 1,
  },
  'playTurretFire:returning_blade:redline': {
    sha256: '3b37462fe5f7fc614dbb7fbea9701d99ac677bc3587b9d859ce4edb060db6393',
    oscs: 2,
    noises: 1,
  },
  'playMortarDetonate:default': {
    sha256: 'c6f04ddf968ef727cb51d5018a10d7898cc87fcab80482cc420ebf3b87172b42',
    oscs: 2,
    noises: 3,
  },
  'playMortarDetonate:radius45': {
    sha256: 'bab0e92222542940b5d66dbf658c21a6e9873fadaee9cf3814c93efcd4667c49',
    oscs: 2,
    noises: 3,
  },
  'playBladeHoverOrReturn:hover': {
    sha256: 'f93e9d32089850cb0b6077978ed0c26f7c6a69bae5ee9b4776afcdb39346d9c5',
    oscs: 2,
    noises: 1,
  },
  'playBladeHoverOrReturn:return': {
    sha256: '29759daf4ca20b5450d0a220c435cf7cff46dc293ebfd907f97c129fb4f891f6',
    oscs: 2,
    noises: 1,
  },
  'playHit:normal': {
    sha256: '0b1e17588d7ffd08f6a8ea2a8e95e446267929804486dc0720d1d990947bd47e',
    oscs: 1,
    noises: 1,
  },
  'playHit:pierce1': {
    sha256: '6f2be4e37b9c93f3d0c205d9d246c1d592dd8e4b9b348af1f8575545c5c43ba0',
    oscs: 1,
    noises: 1,
  },
  'playHit:pierce4': {
    sha256: '66a26ea87f0c9b1b9c20c3a1924c31fc121b411d5fcaaddc1cdb624a54e5c23e',
    oscs: 2,
    noises: 1,
  },
  'playHit:armored': {
    sha256: '8fd68317feb61aea648e98d85c980e8f074f234ffc449bddaba3cb9e793dada0',
    oscs: 2,
    noises: 1,
  },
  'playHit:crit': {
    sha256: '32d5230737cf65db1a13ebb5adca4cd031921e51a9bb2f9d21d874b75cb3bdbf',
    oscs: 2,
    noises: 0,
  },
  'playKill:regular': {
    sha256: 'd72cae4ba929d712f88d8ba1d99dc3755a94f3097fada350c8711c969b2aa73d',
    oscs: 1,
    noises: 1,
  },
  playBarrierDeflect: {
    sha256: 'ff63e5abc82abd0d3bdd2fcbbb806da710aa7e48fdb444c97845244bba35deed',
    oscs: 2,
    noises: 1,
  },
  playShieldBlockClang: {
    sha256: '1148455d893d2e921f2e0c8814bad9d327b44629b83d56caf03699e358cf58e7',
    oscs: 2,
    noises: 1,
  },
  'playGuardrailBounce:left': {
    sha256: '6b5c8aa39f019378a3a73f1525b28cb6fd04bbe8c1e85dcb03bf4d25bae279ef',
    oscs: 2,
    noises: 1,
  },
  'playGuardrailBounce:right': {
    sha256: 'bb48afa587dacf72709d964dc75ec22a98497d71165b1f9bb55c51241675a727',
    oscs: 2,
    noises: 1,
  },
  'playGuardrailBounce:center': {
    sha256: '0dfe1f4853ea5e90e256edc5c312a8a08470f78531894b75c84ef23eef8ee864',
    oscs: 2,
    noises: 1,
  },
  'playOverkillBlast:120': {
    sha256: 'a1eb1ef0257b017be2101a38a2845e66aae6676a6191274ac74e751a223d25d6',
    oscs: 2,
    noises: 1,
  },
  'playEmberDetonate:1': {
    sha256: 'ca270480fa1842863269e72257ec288559af4927d19de854336e431a8211b79e',
    oscs: 2,
    noises: 1,
  },
  'playEmberDetonate:3': {
    sha256: '3d8c528c3c2daf698960497da529fe654c4120c40867f0d537b110befbe088f4',
    oscs: 2,
    noises: 1,
  },
  'playArcChain:direct': {
    sha256: 'e3441aa6d254acced264a0df0e0daaef2081bf2306ba9e88aa1e3821cc8a9baf',
    oscs: 1,
    noises: 1,
  },
  'playArcChain:pylon': {
    sha256: 'a7c64dce32477879a44a97c381ed39752efcc10847fc0856a7b6e9e0ae5797e6',
    oscs: 2,
    noises: 1,
  },
  'playShieldDischarge:18': {
    sha256: '439f2d102f296054617cc7dfb72895d86d9739a0c4f46b79f47335650f0c337b',
    oscs: 2,
    noises: 1,
  },
  'playDeployableSpawn:arc_pylon': {
    sha256: '795e2038b467174c40786d920c13879a325aaca3a9fb0c7b7f8ac8563a51ac8f',
    oscs: 2,
    noises: 1,
  },
  'playDeployableSpawn:shoulder_autocannon': {
    sha256: '25646204f803ca27433a87e8cb9678c924ff49a6c6ce5c47f428d9b5b8550233',
    oscs: 3,
    noises: 1,
  },
  'playDeployableFire:arc_pylon': {
    sha256: 'cedc9c41b5d6bc2a26dc2e18357d3c76399ca2c6e44a0ddd131c4a86838169c4',
    oscs: 1,
    noises: 1,
  },
  'playDeployableFire:shoulder_autocannon': {
    sha256: '6d0a3583570afb7115f9692470bb5275ea3e217fa7ce77f90a9e0238956d74d9',
    oscs: 1,
    noises: 1,
  },
  'playQuenchCone:38': {
    sha256: '1f76e14455f01688462709d7918c8de25918e9fea5e22d61c585434768c590e3',
    oscs: 3,
    noises: 1,
  },
  'playFuelAirBlast:145': {
    sha256: '1a0bdc12c3b6ea882370bf8f4b414c91d516746b912a39b45e76661a8dc5fb98',
    oscs: 2,
    noises: 2,
  },
  'playBulwarkSlam:165': {
    sha256: 'eae15e2c0c2184831465fb42b3f584eea3a5d1c1601b54afbd8172ed7f97bfdc',
    oscs: 2,
    noises: 1,
  },
  playPainShackleLink: {
    sha256: 'd0026beda2d6a57ff2e198cabb81ebd2c9887020e5ee7becaf77dfdcb17e0033',
    oscs: 2,
    noises: 1,
  },
};

const GOLDEN_INTERLEAVED_FULL_SHA256 =
  'a37b7e5c3f8077143d6bb43479b7639512df32776efd9b628bfc1d2634576c9b';

const GOLDEN_INTERLEAVED_STEP_DIGESTS: Readonly<Record<string, string>> = {
  mortar_detonate: '030d0462c7a93162222bc115efc227e65648d9be974380f0e544191fa4bc04b1',
  blade_hover: '9c4ddea7137a94b888eeb018a8b09588335de8ac5e9f83906fe5b09b8e4e31e7',
  returning_blade: '574c486c601ebf2bdbff345edbcb7b83d0748189786f99e69454ab32c37baee1',
  deployable_spawn_cannon: '5a7836b33992803bf94d6908eff2f89aa6ddefe2ffafe94cc63a61aaee6d1aae',
  quench_cone: '38f71d43483a484ce54b10840706792753424a22dadf65ba2ebc3d634d61995a',
  hit_crit: 'd3966588b19551d26ea92c6da7190c8f3601da735d556689d8287f02982d5edd',
  fuel_air_blast: '97f1ff5de94960a24c5303204955fd101b5451e4311442c09817499a871f75e2',
  hit_normal: 'e071769f3ccd50db7966397b8f091e92934ab250949aa86c98661b6cb1fb3299',
  escalating_lance: '97b31902e5aa78997b6f91f6a3875bfe549b46353d371d24b6405db56246a017',
  rapid_stream_normal: '8597da8ebc1a2e72bc7f7753659267b1793e3ba6cc7f62f67bf45a13ca2e3e19',
  arc_chain_pylon: 'bd8e2e7193b8bd2870f9676c19264aa96c46e0d8152c11b193a767ab5a338bd5',
  arc_chain_direct: 'b92815a950af635545d757a42e4f1bfd3cc978ce18ad4b7fd093d834a449f62d',
  hit_pierce5: '59c6500bd85d81375f90775f7d7557d6219c5cde0fd8dbd679de41ec7116aa41',
  hit_armored: '76054732392db0b19f9bae26cc886a72dcc7448fab63e42d144c3ad111dd1bd8',
  ember_detonate_4: '664da6da9d2002f59fd65cb607b94a5060242b54152ae70bdfda379eba0ff4f9',
  kill_regular: 'c372121ff15dce10bf6df9c2613adf81db95eb2434f3f8bc8ec09d892344271f',
  barrier_deflect: '442dde42170f672edc68e6f9abbac1bd2a361b4e840bc60bd5a1376becdf7063',
  shield_block_clang: 'fdf919a8d94991bbb0d70e0e0bd9237ebc510cbd430a41b033331e29153780ba',
  guardrail_bounce_left: '447269f5748164af036373878f6630b173aca6db6f4f6f78c723b83c87666b9b',
  overkill_blast: '44a9d38a6efc8ab694b219b748a60755fcea611d7b3ef9adb2e85ad651ff278d',
  shield_discharge: '783424db62b2e5ff12f8518cde119eab21af356ece1d02fcff7ebc09349fe2f6',
  deployable_spawn_pylon: 'cda8c00a40f2c6449ed63d4f5b75edf1bb147aa01adacc34a40e1d96616386d2',
  deployable_fire_pylon: 'b383a4c534c6b8ea8270a14ac1a2cf64e12078965c8a711df6e2a8e89d940850',
  deployable_fire_cannon: '878e7903c86a273481ac65b4ef5a7de9df7139c52c07af840d71b2f890c17f95',
  bulwark_slam: '65a0735d9861e9100456353cd0f8ade0c9f5baaf22e6b263bf0de944692154fb',
  pain_shackle_link: '12c0f747652f924e03d11b2a00564fdd3a151ed85ac6618f16c4ac0d5ce3bffc',
  breach_scatter: '0b8d9963a7176dc80727b44ed6d5cac914eba5c50558afd4b3f4c5259ec33f6a',
  pierce_slug: '337c7d8be56dcdf7c4332bedc97eef8af1aa4170a88d8fdb04b4d18193d09e4f',
  delayed_mortar: '5d2260c478f0309b7ff2ccab9d82638fa21dfa337c1d598b08ff042fbe77e7d0',
  blade_return: '7e85d5ae93cfcb99194408e1876a07b004a34ed2430a4d554a21626bf1ce33f5',
  fire_boomerang: 'fca3ea0e2535e1ad119571528ac09bf76db02443eb3eb19b211a235b059e5104',
  fire_pierce_lance: '2cf8e9a6861ddf426f650ad64e5ea053e9a4d82ca99ccaeeb819a8b02c9cfc83',
};

const ZERO_GC_COMBAT_METHODS = [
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
  'playTurretHit(',
] as const;

afterEach(() => {
  vi.restoreAllMocks();
});

describe('R37-B Audio Hot-Path Zero-GC Refactor ([R38-5a])', () => {
  it('enforces zero inline tones[]/noises[]/filter object allocations across all 20 combat SFX methods', () => {
    const sourcePath = resolve(process.cwd(), 'src/audio/soundEngine.ts');
    const source = readFileSync(sourcePath, 'utf8');

    const offendingMethods: string[] = [];
    for (const methodSig of ZERO_GC_COMBAT_METHODS) {
      const body = extractMethodBody(source, methodSig);
      expect(body, `${methodSig} must call this.renderVoice`).toContain('this.renderVoice(');

      const renderVoiceCalls = extractRenderVoiceArgLists(body);
      expect(renderVoiceCalls.length, `${methodSig} must have parsed renderVoice call`).toBeGreaterThan(0);
      const hasInlineTones = renderVoiceCalls.some((args) => (args[0]?.trim() ?? '').startsWith('['));
      const hasInlineNoises = renderVoiceCalls.some((args) => (args[1]?.trim() ?? '').startsWith('['));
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
  });

  it('verifies unified non-aliasing scratch pool, readonly tuple views, full-overwrite reset helpers, and hygiene redlines', () => {
    const sourcePath = resolve(process.cwd(), 'src/audio/soundEngine.ts');
    const source = readFileSync(sourcePath, 'utf8');

    // 1. Unified scratch pool + non-aliasing per-slot filter pools + readonly tuple views + full-reset helpers
    expect(source).toContain('private readonly toneFilterScratchPool:');
    expect(source).toContain('private readonly toneScratchPool:');
    expect(source).toContain('private readonly noiseScratchPool:');
    expect(source).toContain('private readonly tonesViews:');
    expect(source).toContain('private readonly noisesViews:');
    expect(source).toContain('private setScratchTone(');
    expect(source).toContain('private setScratchToneFilter(');
    expect(source).toContain('private setScratchNoise(');

    // 2. Verify full-field unconditional overwrite inside scratch helper bodies
    const setToneBody = extractMethodBody(source, 'private setScratchTone(');
    for (const field of [
      'tone.shape =',
      'tone.startHz =',
      'tone.endHz =',
      'tone.startOffsetSec =',
      'tone.durationSec =',
      'tone.attackSec =',
      'tone.sustainSec =',
      'tone.peakGain =',
      'tone.filter = undefined',
    ]) {
      expect(setToneBody).toContain(field);
    }

    const setToneFilterBody = extractMethodBody(source, 'private setScratchToneFilter(');
    for (const field of [
      'flt.type =',
      'flt.startHz =',
      'flt.midHz =',
      'flt.midRatio =',
      'flt.endHz =',
      'flt.q =',
      'this.toneScratchPool[idx].filter = flt',
    ]) {
      expect(setToneFilterBody).toContain(field);
    }

    const setNoiseBody = extractMethodBody(source, 'private setScratchNoise(');
    for (const field of [
      'noise.color =',
      'noise.startOffsetSec =',
      'noise.durationSec =',
      'noise.attackSec =',
      'noise.sustainSec =',
      'noise.peakGain =',
      'flt.type =',
      'flt.startHz =',
      'flt.midHz =',
      'flt.midRatio =',
      'flt.endHz =',
      'flt.q =',
    ]) {
      expect(setNoiseBody).toContain(field);
    }

    // 3. Hygiene redlines across src/audio/soundEngine.ts
    expect(source).not.toMatch(/\bany\b/);
    expect(source).not.toMatch(/@ts-ignore|eslint-disable|console\.log|Math\.random/);
    expect(source).not.toMatch(/Set\s*<\s*ActiveVoiceHandle\s*>/);
    expect(source).not.toMatch(/for\s*\([^)]*\bof\s+this\.activeVoiceHandles\b/);
    expect(source).not.toMatch(/(?:^|[^a-z])waves?(?:[^a-z]|$)|\bzombies?\b|僵尸|丧尸/i);
    expect(source).not.toMatch(
      /\b[wW]aves?(?!Shaper)[A-Z0-9_]|[a-z](?<!Periodic)Waves?(?!Shaper)(?![a-z])/,
    );
  });

  it('preserves 100% bit-exact acoustic parity (oscillators, freqs, filters, Qs, gains, timings, PRNG) across all 48 isolated combat SFX variants', async () => {
    const deliveries: readonly TurretDelivery[] = [
      'rapid_stream',
      'pierce_slug',
      'breach_scatter',
      'escalating_lance',
      'delayed_mortar',
      'returning_blade',
    ];

    const cases: Array<{ readonly key: string; readonly run: (e: ProceduralSoundEngine) => boolean }> = [
      { key: 'playFire:heavy_cannon:normal', run: (e) => e.playFire('heavy_cannon', 0.3, false) },
      { key: 'playFire:autocannon:normal', run: (e) => e.playFire('autocannon', 0.3, false) },
      { key: 'playFire:scattergun:normal', run: (e) => e.playFire('scattergun', 0.3, false) },
      { key: 'playFire:pierce_lance:normal', run: (e) => e.playFire('pierce_lance', 0.3, false) },
      { key: 'playFire:boomerang_blade:normal', run: (e) => e.playFire('boomerang_blade', 0.3, false) },
      { key: 'playFire:incendiary_mortar:normal', run: (e) => e.playFire('incendiary_mortar', 0.3, false) },
      { key: 'playFire:autocannon:redline', run: (e) => e.playFire('autocannon', 0.85, true) },
    ];

    for (const d of deliveries) {
      cases.push({
        key: `playTurretFire:${d}:normal`,
        run: (e) => e.playTurretFire(d, false, 0.3),
      });
      cases.push({
        key: `playTurretFire:${d}:redline`,
        run: (e) => e.playTurretFire(d, true, 0.85),
      });
    }

    cases.push(
      { key: 'playMortarDetonate:default', run: (e) => e.playMortarDetonate(1.0) },
      { key: 'playMortarDetonate:radius45', run: (e) => e.playMortarDetonate(45) },
      { key: 'playBladeHoverOrReturn:hover', run: (e) => e.playBladeHoverOrReturn('hover') },
      { key: 'playBladeHoverOrReturn:return', run: (e) => e.playBladeHoverOrReturn('return') },
      {
        key: 'playHit:normal',
        run: (e) => e.playHit({ isCrit: false, armorMitigated: false, hardness: 0.4, piercedCount: 0 }),
      },
      {
        key: 'playHit:pierce1',
        run: (e) => e.playHit({ isCrit: false, armorMitigated: false, hardness: 0.35, piercedCount: 1 }),
      },
      {
        key: 'playHit:pierce4',
        run: (e) => e.playHit({ isCrit: false, armorMitigated: false, hardness: 0.6, piercedCount: 4 }),
      },
      {
        key: 'playHit:armored',
        run: (e) => e.playHit({ isCrit: false, armorMitigated: true, hardness: 1.0, piercedCount: 0 }),
      },
      {
        key: 'playHit:crit',
        run: (e) => e.playHit({ isCrit: true, armorMitigated: false, hardness: 0.5, piercedCount: 2 }),
      },
      { key: 'playKill:regular', run: (e) => e.playKill(false, 'crawler') },
      { key: 'playBarrierDeflect', run: (e) => e.playBarrierDeflect() },
      { key: 'playShieldBlockClang', run: (e) => e.playShieldBlockClang() },
      { key: 'playGuardrailBounce:left', run: (e) => e.playGuardrailBounce('left') },
      { key: 'playGuardrailBounce:right', run: (e) => e.playGuardrailBounce('right') },
      { key: 'playGuardrailBounce:center', run: (e) => e.playGuardrailBounce() },
      { key: 'playOverkillBlast:120', run: (e) => e.playOverkillBlast(120) },
      { key: 'playEmberDetonate:1', run: (e) => e.playEmberDetonate(1) },
      { key: 'playEmberDetonate:3', run: (e) => e.playEmberDetonate(3) },
      { key: 'playArcChain:direct', run: (e) => e.playArcChain(false) },
      { key: 'playArcChain:pylon', run: (e) => e.playArcChain(true) },
      { key: 'playShieldDischarge:18', run: (e) => e.playShieldDischarge(18) },
      { key: 'playDeployableSpawn:arc_pylon', run: (e) => e.playDeployableSpawn('arc_pylon') },
      {
        key: 'playDeployableSpawn:shoulder_autocannon',
        run: (e) => e.playDeployableSpawn('shoulder_autocannon'),
      },
      { key: 'playDeployableFire:arc_pylon', run: (e) => e.playDeployableFire('arc_pylon') },
      {
        key: 'playDeployableFire:shoulder_autocannon',
        run: (e) => e.playDeployableFire('shoulder_autocannon'),
      },
      { key: 'playQuenchCone:38', run: (e) => e.playQuenchCone(38) },
      { key: 'playFuelAirBlast:145', run: (e) => e.playFuelAirBlast(145) },
      { key: 'playBulwarkSlam:165', run: (e) => e.playBulwarkSlam(165) },
      { key: 'playPainShackleLink', run: (e) => e.playPainShackleLink() },
    );

    expect(cases.length).toBe(48);

    for (const c of cases) {
      const golden = GOLDEN_ISOLATED_DIGESTS[c.key];
      expect(golden, `Missing golden entry for ${c.key}`).toBeDefined();
      const snap = captureIsolated(c.run);
      expect(snap.played, `${c.key} must play`).toBe(true);
      expect(snap.oscs.length, `${c.key} osc count`).toBe(golden!.oscs);
      expect(snap.noises.length, `${c.key} noise count`).toBe(golden!.noises);
      expect(await sha256Json(snap), `${c.key} acoustic snapshot must be bit-exact`).toBe(
        golden!.sha256,
      );
    }
  });

  it('guarantees zero stale filter/offset/midHz/endHz/sustain leakage and bit-exact parity across a 32-step interleaved sequence of all 19 combat & card SFX', async () => {
    const ctx = new CaptureAudioContext();
    const engine = new ProceduralSoundEngine({
      contextFactory: () => ctx,
      maxVoices: 64,
      seed: 0x37b99,
    });
    engine.unlock();
    ctx.markGraphInitialized();

    const steps: ReadonlyArray<{ readonly label: string; readonly run: () => boolean }> = [
      { label: 'mortar_detonate', run: () => engine.playMortarDetonate(85) },
      { label: 'blade_hover', run: () => engine.playBladeHoverOrReturn('hover') },
      { label: 'returning_blade', run: () => engine.playTurretFire('returning_blade', true, 0.8) },
      { label: 'deployable_spawn_cannon', run: () => engine.playDeployableSpawn('shoulder_autocannon') },
      { label: 'quench_cone', run: () => engine.playQuenchCone(45) },
      { label: 'hit_crit', run: () => engine.playHit({ isCrit: true, armorMitigated: false }) },
      { label: 'fuel_air_blast', run: () => engine.playFuelAirBlast(170) },
      {
        label: 'hit_normal',
        run: () => engine.playHit({ isCrit: false, armorMitigated: false, hardness: 0.3, piercedCount: 0 }),
      },
      { label: 'escalating_lance', run: () => engine.playTurretFire('escalating_lance', true, 0.78) },
      { label: 'rapid_stream_normal', run: () => engine.playTurretFire('rapid_stream', false, 0.2) },
      { label: 'arc_chain_pylon', run: () => engine.playArcChain(true) },
      { label: 'arc_chain_direct', run: () => engine.playArcChain(false) },
      {
        label: 'hit_pierce5',
        run: () => engine.playHit({ isCrit: false, armorMitigated: false, hardness: 0.5, piercedCount: 5 }),
      },
      {
        label: 'hit_armored',
        run: () => engine.playHit({ isCrit: false, armorMitigated: true, hardness: 1.0 }),
      },
      { label: 'ember_detonate_4', run: () => engine.playEmberDetonate(4) },
      { label: 'kill_regular', run: () => engine.playKill(false, 'crawler') },
      { label: 'barrier_deflect', run: () => engine.playBarrierDeflect() },
      { label: 'shield_block_clang', run: () => engine.playShieldBlockClang() },
      { label: 'guardrail_bounce_left', run: () => engine.playGuardrailBounce('left') },
      { label: 'overkill_blast', run: () => engine.playOverkillBlast(150) },
      { label: 'shield_discharge', run: () => engine.playShieldDischarge(24) },
      { label: 'deployable_spawn_pylon', run: () => engine.playDeployableSpawn('arc_pylon') },
      { label: 'deployable_fire_pylon', run: () => engine.playDeployableFire('arc_pylon') },
      { label: 'deployable_fire_cannon', run: () => engine.playDeployableFire('shoulder_autocannon') },
      { label: 'bulwark_slam', run: () => engine.playBulwarkSlam(180) },
      { label: 'pain_shackle_link', run: () => engine.playPainShackleLink() },
      { label: 'breach_scatter', run: () => engine.playTurretFire('breach_scatter', false, 0.1) },
      { label: 'pierce_slug', run: () => engine.playTurretFire('pierce_slug', true, 0.82) },
      { label: 'delayed_mortar', run: () => engine.playTurretFire('delayed_mortar', false, 0.4) },
      { label: 'blade_return', run: () => engine.playBladeHoverOrReturn('return') },
      { label: 'fire_boomerang', run: () => engine.playFire('boomerang_blade', 0.2) },
      { label: 'fire_pierce_lance', run: () => engine.playFire('pierce_lance', 0.2) },
    ];

    const captured: Record<string, VoiceSnapshot> = {};
    for (const step of steps) {
      ctx.currentTime += 0.25;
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

    // Explicit targeted anti-leakage assertions on highest-risk scratch transitions:
    // 1. deployable_spawn_cannon attaches filters to all 3 tone slots [0..2];
    //    quench_cone immediately after uses 3 tones and must clear ALL 3 tone filters!
    const cannonSpawn = captured['deployable_spawn_cannon']!;
    expect(cannonSpawn.oscs.map((o) => o.filter !== null)).toEqual([true, true, true]);
    const quenchAfterCannon = captured['quench_cone']!;
    expect(quenchAfterCannon.oscs.map((o) => o.filter !== null)).toEqual([false, false, false]);

    // 2. hit_crit immediately after quench_cone must have 0 noises and 0ms startOffset on both tones
    const critAfterQuench = captured['hit_crit']!;
    expect(critAfterQuench.noises.length).toBe(0);
    expect(critAfterQuench.oscs[0]!.startedAt).toBe(critAfterQuench.oscs[1]!.startedAt);

    // 3. hit_normal immediately after fuel_air_blast (+26ms stagger, tone1 filter, 2 pink noises)
    //    must have 1 unfiltered tone at +0ms and 1 white noise at +0ms (no leaked endHz/midHz!)
    const normalAfterFuelAir = captured['hit_normal']!;
    expect(normalAfterFuelAir.oscs.length).toBe(1);
    expect(normalAfterFuelAir.oscs[0]!.filter).toBeNull();
    expect(normalAfterFuelAir.noises.length).toBe(1);
    expect(normalAfterFuelAir.noises[0]!.color).toBe('white');
    expect(normalAfterFuelAir.noises[0]!.startedAt).toBe(normalAfterFuelAir.oscs[0]!.startedAt);
    expect(normalAfterFuelAir.noises[0]!.filter!.freqOps.length).toBe(1); // constant bandpass, no leaked endHz/midHz

    // 4. rapid_stream_normal after escalating_lance (2 filtered tones) must have 1 unfiltered tone and 1 constant highpass noise
    const rapidAfterLance = captured['rapid_stream_normal']!;
    expect(rapidAfterLance.oscs.length).toBe(1);
    expect(rapidAfterLance.oscs[0]!.filter).toBeNull();
    expect(rapidAfterLance.noises[0]!.filter!.freqOps.length).toBe(1);

    // 5. hit_armored after hit_pierce5 (tone1 filter) must have 2 unfiltered constant-frequency sine tones
    const armoredAfterPierce = captured['hit_armored']!;
    expect(armoredAfterPierce.oscs.length).toBe(2);
    expect(armoredAfterPierce.oscs[0]!.filter).toBeNull();
    expect(armoredAfterPierce.oscs[1]!.filter).toBeNull();
    expect(armoredAfterPierce.oscs[0]!.freqOps.length).toBe(1);
    expect(armoredAfterPierce.oscs[1]!.freqOps.length).toBe(1);

    // 6. kill_regular after ember_detonate_4 (+14ms stagger) must have +0ms alignment on tone0 & noise0
    const killAfterEmber = captured['kill_regular']!;
    expect(killAfterEmber.oscs[0]!.startedAt).toBe(killAfterEmber.noises[0]!.startedAt);

    ctx.triggerAllEnded();
    expect(engine.getTelemetry().activeVoices).toBe(0);
    for (const node of ctx.allVoiceNodes) {
      expect(node.disconnectCount).toBeGreaterThanOrEqual(1);
    }
    engine.dispose();
  });

  it('survives a dense 120-tick 60Hz horde combat storm with zero Set iterators, bounded MAX_VOICES, and leak-free cleanup', () => {
    const ctx = new CaptureAudioContext();
    const engine = new ProceduralSoundEngine({
      contextFactory: () => ctx,
      seed: 0x37b55,
    });
    engine.unlock();
    ctx.markGraphInitialized();

    const iterSpy = vi.spyOn(Set.prototype, Symbol.iterator);
    const valuesSpy = vi.spyOn(Set.prototype, 'values');

    const deliveries: readonly TurretDelivery[] = [
      'rapid_stream',
      'pierce_slug',
      'breach_scatter',
      'escalating_lance',
      'delayed_mortar',
      'returning_blade',
    ];

    for (let tick = 0; tick < 120; tick += 1) {
      ctx.currentTime = 1.0 + tick / 60;
      const d = deliveries[tick % deliveries.length]!;
      engine.playTurretFire(d, tick % 3 === 0, (tick % 10) / 10);
      engine.playHit({
        isCrit: tick % 7 === 0,
        armorMitigated: tick % 5 === 0,
        hardness: 0.4,
        piercedCount: tick % 4,
      });
      if (tick % 3 === 0) engine.playKill(false, 'crawler');
      if (tick % 4 === 0) engine.playGuardrailBounce(tick % 8 === 0 ? 'left' : 'right');
      if (tick % 5 === 0) engine.playBarrierDeflect();
      if (tick % 6 === 0) engine.playShieldBlockClang();
      if (tick % 8 === 0) engine.playArcChain(tick % 16 === 0);
      if (tick % 9 === 0) engine.playOverkillBlast(95);
      if (tick % 10 === 0) engine.playEmberDetonate(2);
      if (tick % 11 === 0) engine.playDeployableFire(tick % 22 === 0 ? 'arc_pylon' : 'shoulder_autocannon');
      if (tick % 15 === 0) engine.playQuenchCone(32);
      if (tick % 17 === 0) engine.playFuelAirBlast(130);
      if (tick % 19 === 0) engine.playBulwarkSlam(140);
      if (tick % 13 === 0) engine.playPainShackleLink();
      if (tick % 20 === 0) engine.playShieldDischarge(15);
      if (tick % 25 === 0) engine.playDeployableSpawn(tick % 50 === 0 ? 'arc_pylon' : 'shoulder_autocannon');

      expect(engine.getTelemetry().activeVoices).toBeLessThanOrEqual(MAX_VOICES);
    }

    expect(iterSpy).not.toHaveBeenCalled();
    expect(valuesSpy).not.toHaveBeenCalled();
    expect(engine.getTelemetry().playedCount).toBeGreaterThan(80);

    ctx.triggerAllEnded();
    expect(engine.getTelemetry().activeVoices).toBe(0);
    for (const node of ctx.allVoiceNodes) {
      expect(node.disconnectCount).toBeGreaterThanOrEqual(1);
    }
    engine.dispose();
  });

  it('prevents scratch bleed across interleaved post-R37 high-frequency combat methods (playHit tiers/shield, playMultiKillSweep 4-slot, playWarderBarrierCollapse, playEnemyShieldBreak, playCinderBroodSplit)', () => {
    const ctx = new CaptureAudioContext();
    const engine = new ProceduralSoundEngine({
      contextFactory: () => ctx,
      maxVoices: 64,
      seed: 0x37c01,
    });
    engine.unlock();
    ctx.markGraphInitialized();

    const steps: ReadonlyArray<{
      readonly label: string;
      readonly run: (e: ProceduralSoundEngine) => boolean;
    }> = [
      // Producers that populate tone0.filter, noise midHz/midRatio, and all 4 tone slots
      { label: 'seed_ashlance', run: (e) => e.playFire('ashlance', 0.5) },
      { label: 'seed_blade_hover', run: (e) => e.playBladeHoverOrReturn('hover') },
      { label: 'seed_mortar', run: (e) => e.playMortarDetonate(120) },
      // Post-R37 methods interleaved with scratch-heavy methods
      { label: 'multikill_collapse_warder_crit', run: (e) => e.playMultiKillSweep(8, true, true) },
      { label: 'multikill_sweep_warder_crit', run: (e) => e.playMultiKillSweep(4, true, true) },
      { label: 'hit_light', run: (e) => e.playHit({ isCrit: false, armorMitigated: false, damage: 10, hpDamage: 10, hardness: 0.3 }) },
      { label: 'cinder_brood_split', run: (e) => e.playCinderBroodSplit() },
      { label: 'hit_heavy', run: (e) => e.playHit({ isCrit: false, armorMitigated: false, damage: 72, hpDamage: 72, hardness: 0.6 }) },
      { label: 'seed_blade_return', run: (e) => e.playBladeHoverOrReturn('return') },
      { label: 'hit_heavy_crit', run: (e) => e.playHit({ isCrit: true, armorMitigated: false, damage: 72, hpDamage: 72 }) },
      { label: 'warder_barrier_collapse', run: (e) => e.playWarderBarrierCollapse() },
      { label: 'hit_shield_absorb', run: (e) => e.playHit({ isCrit: false, armorMitigated: false, damage: 22, shieldDamage: 22, hpDamage: 0 }) },
      { label: 'enemy_shield_break_normal', run: (e) => e.playEnemyShieldBreak(false) },
      { label: 'hit_shield_bypass', run: (e) => e.playHit({ isCrit: false, armorMitigated: false, damage: 45, hpDamage: 45, bypassedShield: true }) },
      { label: 'enemy_shield_break_boss', run: (e) => e.playEnemyShieldBreak(true) },
      { label: 'multikill_sweep_plain', run: (e) => e.playMultiKillSweep(3, false, false) },
      { label: 'hit_light_after_boss_break', run: (e) => e.playHit({ isCrit: false, armorMitigated: false, damage: 8, hpDamage: 8 }) },
    ];

    const structureOf = (snap: VoiceSnapshot) => ({
      played: snap.played,
      oscs: snap.oscs.map((o) => ({
        type: o.type,
        freqOpCount: o.freqOps.length,
        filterType: o.filter?.type ?? null,
        filterFreqOpCount: o.filter?.freqOps.length ?? 0,
        gainOpCount: o.gainOps?.length ?? 0,
        offsetMs: Math.round(((o.startedAt ?? 0) - (snap.oscs[0]?.startedAt ?? 0)) * 1000),
      })),
      noises: snap.noises.map((n) => ({
        color: n.color,
        filterType: n.filter?.type ?? null,
        filterFreqOpCount: n.filter?.freqOps.length ?? 0,
        gainOpCount: n.gainOps?.length ?? 0,
        offsetMs: Math.round(((n.startedAt ?? 0) - (snap.oscs[0]?.startedAt ?? 0)) * 1000),
      })),
    });

    const captured: Record<string, VoiceSnapshot> = {};
    for (const step of steps) {
      ctx.currentTime += 0.3;
      const oscStart = ctx.oscs.length;
      const bufStart = ctx.bufs.length;
      const played = step.run(engine);
      const snap = sliceVoiceSnapshot(ctx, played, oscStart, bufStart);
      captured[step.label] = snap;

      expect(snap.played, `${step.label} must play`).toBe(true);
      // Structural parity against clean isolated invocation guarantees zero filter/midHz/offset/sustain bleed!
      const isolated = captureIsolated(step.run);
      expect(structureOf(snap), `${step.label} structural parity vs isolated`).toEqual(
        structureOf(isolated),
      );
    }

    // Explicit high-risk slot-3 filter bleed assertion:
    // multikill_collapse_warder_crit filters tone3; multikill_sweep_warder_crit uses 4 tones with tone3 UNFILTERED!
    expect(captured['multikill_collapse_warder_crit']!.oscs[3]!.filter).not.toBeNull();
    expect(captured['multikill_sweep_warder_crit']!.oscs.length).toBe(4);
    expect(captured['multikill_sweep_warder_crit']!.oscs[3]!.filter).toBeNull();

    // cinder_brood_split uses all 4 tone slots [1..3] filtered + 2 noises; hit_heavy after it clears tone0/tone2 and keeps 1 noise
    expect(captured['cinder_brood_split']!.oscs.length).toBe(4);
    expect(captured['cinder_brood_split']!.noises.length).toBe(2);
    expect(captured['hit_heavy']!.oscs.length).toBe(2);
    expect(captured['hit_heavy']!.oscs[0]!.filter).toBeNull();
    expect(captured['hit_heavy']!.noises.length).toBe(1);

    // hit_heavy_crit immediately after blade_return (tone0.filter + noise0.midHz) has 3 unfiltered tones + 1 constant highpass noise
    expect(captured['hit_heavy_crit']!.oscs.map((o) => o.filter !== null)).toEqual([false, false, false]);
    expect(captured['hit_heavy_crit']!.noises[0]!.filter!.freqOps.length).toBe(1);

    ctx.triggerAllEnded();
    expect(engine.getTelemetry().activeVoices).toBe(0);
    for (const node of ctx.allVoiceNodes) {
      expect(node.disconnectCount).toBeGreaterThanOrEqual(1);
    }
    engine.dispose();
  });
});
