import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BOSS_INTERRUPT_STAGGER_THROTTLE_MS,
  COOLANT_BACKWASH_SNAP_THROTTLE_MS,
  HEAT_VENT_COOLDOWN_MS,
  MAX_VOICES,
  ProceduralSoundEngine,
  QUENCH_CONE_THROTTLE_MS,
  type BossAbilityEventLike,
  type BossInterruptAudioVariant,
  type SoundEngineEvent,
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
import type { BossAbilityEvent, SimEvent, SimState } from '../src/sim/types.ts';

const { MockSceneBase } = vi.hoisted(() => {
  type Listener = (...args: unknown[]) => void;

  class Emitter {
    private readonly map = new Map<string, Set<Listener>>();
    public on(event: string, fn: Listener): this {
      let set = this.map.get(event);
      if (!set) {
        set = new Set();
        this.map.set(event, set);
      }
      set.add(fn);
      return this;
    }
    public once(event: string, fn: Listener): this {
      const wrapped: Listener = (...args: unknown[]) => {
        this.off(event, wrapped);
        fn(...args);
      };
      return this.on(event, wrapped);
    }
    public off(event: string, fn: Listener): this {
      this.map.get(event)?.delete(fn);
      return this;
    }
    public emit(event: string, ...args: unknown[]): void {
      const set = this.map.get(event);
      if (!set) return;
      for (const fn of [...set]) {
        fn(...args);
      }
    }
    public listenerCount(event?: string): number {
      if (event !== undefined) {
        return this.map.get(event)?.size ?? 0;
      }
      let sum = 0;
      for (const set of this.map.values()) {
        sum += set.size;
      }
      return sum;
    }
  }

  class StubKey extends Emitter {
    public isDown = false;
    public readonly code: number;
    public constructor(code: number) {
      super();
      this.code = code;
    }
  }

  class StubText {
    public text: string;
    public visible = true;
    public depth = 0;
    public width = 76;
    public height = 16;
    public x: number;
    public y: number;
    public alpha = 1;
    public style: Record<string, unknown>;
    public constructor(x: number, y: number, text: string, style: Record<string, unknown> = {}) {
      this.x = x;
      this.y = y;
      this.text = text;
      this.style = { ...style };
    }
    public setOrigin(): this { return this; }
    public setDepth(d: number): this { this.depth = d; return this; }
    public setScrollFactor(): this { return this; }
    public setVisible(v: boolean): this { this.visible = v; return this; }
    public setPosition(x: number, y: number): this { this.x = x; this.y = y; return this; }
    public setText(t: string): this { this.text = t; return this; }
    public setColor(): this { return this; }
    public setAlpha(a = 1): this { this.alpha = a; return this; }
    public setScale(): this { return this; }
    public setRotation(): this { return this; }
    public setResolution(): this { return this; }
    public setStyle(s: Record<string, unknown>): this { this.style = { ...this.style, ...s }; return this; }
    public setWordWrapWidth(): this { return this; }
    public setLineSpacing(): this { return this; }
    public setFontSize(): this { return this; }
    public destroy(): void {}
  }

  class StubImage {
    public setOrigin(): this { return this; }
    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public setVisible(): this { return this; }
    public setPosition(): this { return this; }
    public setAlpha(): this { return this; }
    public setScale(): this { return this; }
    public setTexture(): this { return this; }
    public setDisplaySize(): this { return this; }
    public destroy(): void {}
  }

  class StubGraphics {
    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public clear(): this { return this; }
    public fillStyle(): this { return this; }
    public lineStyle(): this { return this; }
    public fillRect(): this { return this; }
    public strokeRect(): this { return this; }
    public fillTriangle(): this { return this; }
    public arc(): this { return this; }
    public beginPath(): this { return this; }
    public moveTo(): this { return this; }
    public lineTo(): this { return this; }
    public closePath(): this { return this; }
    public strokePath(): this { return this; }
    public fillPath(): this { return this; }
    public generateTexture(): this { return this; }
    public destroy(): void {}
  }

  class MockSceneBase {
    public readonly events = new Emitter();
    public readonly keysByCode = new Map<number, StubKey>();
    public readonly canvasListeners = new Map<string, Set<Listener>>();
    public readonly game = {
      canvas: {
        addEventListener: (type: string, fn: Listener) => {
          let set = this.canvasListeners.get(type);
          if (!set) {
            set = new Set();
            this.canvasListeners.set(type, set);
          }
          set.add(fn);
        },
        removeEventListener: (type: string, fn: Listener) => {
          this.canvasListeners.get(type)?.delete(fn);
        },
      },
    };
    public readonly scale = {
      width: 540,
      height: 960,
      on: () => {},
      off: () => {},
    };
    public readonly cameras = {
      main: {
        scrollX: 0,
        scrollY: 0,
        setBackgroundColor: () => {},
        setViewport: () => {},
        setOrigin: () => {},
        setZoom: () => {},
        setScroll: function (x: number, y: number) {
          this.scrollX = x;
          this.scrollY = y;
        },
        setRotation: () => {},
      },
    };
    public readonly textures = {
      exists: () => false,
      addCanvas: () => null,
      remove: () => {},
    };
    public readonly add = {
      graphics: () => new StubGraphics(),
      text: (x: number, y: number, text: string, style?: Record<string, unknown>) =>
        new StubText(x, y, text, style),
      image: () => new StubImage(),
    };
    private readonly inputEmitter = new Emitter();
    public readonly input = {
      activePointer: { x: 270, y: 400, leftButtonDown: () => false, rightButtonDown: () => false },
      mouse: { disableContextMenu: () => {} },
      on: (ev: string, fn: Listener) => {
        this.inputEmitter.on(ev, fn);
        return this.input;
      },
      off: (ev: string, fn: Listener) => {
        this.inputEmitter.off(ev, fn);
        return this.input;
      },
      emit: (ev: string, ...args: unknown[]) => {
        this.inputEmitter.emit(ev, ...args);
      },
      listenerCount: () => this.inputEmitter.listenerCount(),
      keyboard: {
        addKey: (code: number) => {
          let k = this.keysByCode.get(code);
          if (!k) {
            k = new StubKey(code);
            this.keysByCode.set(code, k);
          }
          return k;
        },
        resetKeys: () => {
          for (const k of this.keysByCode.values()) {
            k.isDown = false;
          }
        },
      },
    };
  }

  return { MockSceneBase };
});

vi.mock('phaser', () => ({
  default: {
    Scene: MockSceneBase,
    Input: {
      Events: { GAME_OUT: 'gameout' },
      Keyboard: {
        KeyCodes: {
          ONE: 49, TWO: 50, THREE: 51, FOUR: 52, FIVE: 53, SIX: 54,
          NUMPAD_ONE: 97, NUMPAD_TWO: 98, NUMPAD_THREE: 99, NUMPAD_FOUR: 100,
          NUMPAD_FIVE: 101, NUMPAD_SIX: 102,
          R: 82, M: 77, V: 86, B: 66, SPACE: 32, Q: 81, E: 69,
          W: 87, S: 83, UP: 38, DOWN: 40, H: 72, ESC: 27, ENTER: 13,
        },
      },
    },
    Scale: { Events: { RESIZE: 'resize' } },
    Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
  },
}));

import { AshtideScene } from '../src/game/AshtideScene.ts';

type LiveSceneAudioProbe = InstanceType<typeof MockSceneBase> & {
  sim: SimState;
  soundEngine: ProceduralSoundEngine;
  consumeSimEvents(events: readonly SimEvent[], overheatedBeforeTick?: boolean): boolean;
};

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
  startedAt: number | null = null;
  stoppedAt: number | null = null;
  private currentOnEnded: AudioEndedHandler | null = null;
  private endedFired = false;
  private readonly onHandlerAssigned: (handler: AudioEndedHandler) => void;

  constructor(onHandlerAssigned: (handler: AudioEndedHandler) => void) {
    super();
    this.onHandlerAssigned = onHandlerAssigned;
  }

  get onended(): AudioEndedHandler | null {
    return this.currentOnEnded;
  }

  set onended(handler: AudioEndedHandler | null) {
    this.currentOnEnded = handler;
    if (handler !== null) {
      this.onHandlerAssigned(handler);
    }
  }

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
  private currentOnEnded: AudioEndedHandler | null = null;
  private endedFired = false;
  private readonly onHandlerAssigned: (handler: AudioEndedHandler) => void;

  constructor(onHandlerAssigned: (handler: AudioEndedHandler) => void) {
    super();
    this.onHandlerAssigned = onHandlerAssigned;
  }

  get onended(): AudioEndedHandler | null {
    return this.currentOnEnded;
  }

  set onended(handler: AudioEndedHandler | null) {
    this.currentOnEnded = handler;
    if (handler !== null) {
      this.onHandlerAssigned(handler);
    }
  }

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
    const handler = this.currentOnEnded;
    if (handler !== null) {
      const invoke = handler as unknown as () => unknown;
      invoke();
    }
  }
}

class CaptureAudioContext implements AudioContextLike {
  state: AudioContextStateLike;
  currentTime = 1.0;
  readonly sampleRate: number;
  readonly destination = new CaptureAudioNode();
  readonly oscs: CaptureOscillatorNode[] = [];
  readonly bufs: CaptureBufferSourceNode[] = [];
  readonly gains: CaptureGainNode[] = [];
  readonly filters: CaptureBiquadFilterNode[] = [];
  readonly createdBuffers: CaptureAudioBuffer[] = [];
  readonly allSources: TriggerableCaptureSource[] = [];
  readonly allVoiceNodes: CaptureAudioNode[] = [];
  readonly assignedOnEndedHandlers: AudioEndedHandler[] = [];
  private graphInitGainCount = 0;

  constructor(
    options: { readonly sampleRate?: number; readonly state?: AudioContextStateLike } = {},
  ) {
    this.sampleRate = options.sampleRate ?? 44100;
    this.state = options.state ?? 'running';
  }

  markGraphInitialized(): void {
    this.graphInitGainCount = this.gains.length;
    this.allVoiceNodes.length = 0;
  }

  voiceGains(): readonly CaptureGainNode[] {
    return this.gains.slice(this.graphInitGainCount);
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

  createOscillator(): CaptureOscillatorNode {
    const n = new CaptureOscillatorNode(this.recordHandler);
    this.oscs.push(n);
    this.allSources.push(n);
    this.allVoiceNodes.push(n);
    return n;
  }

  createGain(): CaptureGainNode {
    const n = new CaptureGainNode();
    this.gains.push(n);
    this.allVoiceNodes.push(n);
    return n;
  }

  createBiquadFilter(): CaptureBiquadFilterNode {
    const n = new CaptureBiquadFilterNode();
    this.filters.push(n);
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
    const n = new CaptureBufferSourceNode(this.recordHandler);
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
    slot: { readonly throttleKey: string; readonly throttleMs: number; readonly priority: number },
  ): boolean;
}

function createHarness(
  options: {
    readonly seed?: number;
    readonly maxVoices?: number;
    readonly state?: AudioContextStateLike;
    readonly autoUnlock?: boolean;
  } = {},
) {
  const ctx = new CaptureAudioContext({ sampleRate: 44100, state: options.state ?? 'running' });
  const engine = new ProceduralSoundEngine({
    contextFactory: () => ctx,
    seed: options.seed ?? 0x82a01,
    maxVoices: options.maxVoices,
  });
  if (options.autoUnlock !== false) {
    engine.unlock();
    ctx.markGraphInitialized();
  }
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

function captureSnapshot(ctx: CaptureAudioContext, played = true): VoiceSnapshot {
  return {
    played,
    oscs: ctx.oscs.map((o) => ({
      type: o.type,
      startedAt: o.startedAt,
      stoppedAt: o.stoppedAt,
      freqOps: o.frequency.ops,
      filter: snapFilter(o),
      gainOps: snapGain(o),
    })),
    noises: ctx.bufs.map((b) => ({
      color: b.buffer instanceof CaptureAudioBuffer ? b.buffer.kind : null,
      startedAt: b.startedAt,
      startedOffset: b.startedOffset,
      stoppedAt: b.stoppedAt,
      filter: snapFilter(b),
      gainOps: snapGain(b),
    })),
  };
}

function assertWebAudioParamHygiene(ctx: CaptureAudioContext): void {
  const nyquistSafeMax = ctx.sampleRate * 0.45;
  for (let i = 0; i < ctx.oscs.length; i += 1) {
    const osc = ctx.oscs[i]!;
    expect(osc.startedAt).not.toBeNull();
    expect(osc.stoppedAt).not.toBeNull();
    expect(osc.stoppedAt!).toBeGreaterThan(osc.startedAt!);
    for (let j = 0; j < osc.frequency.ops.length; j += 1) {
      const op = osc.frequency.ops[j]!;
      expect(Number.isFinite(op.value)).toBe(true);
      expect(op.value).toBeGreaterThanOrEqual(20);
      expect(op.value).toBeLessThanOrEqual(nyquistSafeMax);
    }
  }
  for (let i = 0; i < ctx.bufs.length; i += 1) {
    const buf = ctx.bufs[i]!;
    expect(buf.startedAt).not.toBeNull();
    expect(buf.stoppedAt).not.toBeNull();
    expect(buf.stoppedAt!).toBeGreaterThan(buf.startedAt!);
  }
  for (let i = 0; i < ctx.filters.length; i += 1) {
    const flt = ctx.filters[i]!;
    for (let j = 0; j < flt.frequency.ops.length; j += 1) {
      const op = flt.frequency.ops[j]!;
      expect(Number.isFinite(op.value)).toBe(true);
      expect(op.value).toBeGreaterThanOrEqual(20);
      expect(op.value).toBeLessThanOrEqual(nyquistSafeMax);
    }
    for (let j = 0; j < flt.Q.ops.length; j += 1) {
      const op = flt.Q.ops[j]!;
      expect(Number.isFinite(op.value)).toBe(true);
      expect(op.value).toBeGreaterThan(0);
    }
  }
  const gains = ctx.voiceGains();
  for (let i = 0; i < gains.length; i += 1) {
    const ops = gains[i]!.gain.ops;
    for (let j = 0; j < ops.length; j += 1) {
      expect(Number.isFinite(ops[j]!.value)).toBe(true);
      expect(Number.isFinite(ops[j]!.time)).toBe(true);
    }
  }
}

function captureIsolated(
  invoke: (engine: ProceduralSoundEngine) => boolean,
  seed = 0x82b01,
): VoiceSnapshot {
  const { ctx, engine } = createHarness({ seed });
  const played = invoke(engine);
  assertWebAudioParamHygiene(ctx);
  const snap = captureSnapshot(ctx, played);
  ctx.triggerAllEnded();
  expect(engine.getTelemetry().activeVoices).toBe(0);
  for (let i = 0; i < ctx.allVoiceNodes.length; i += 1) {
    expect(ctx.allVoiceNodes[i]!.disconnectCount).toBeGreaterThanOrEqual(1);
  }
  engine.dispose();
  return snap;
}

function evalGainOpsAt(ops: readonly CapturedParamOp[] | null, t: number): number {
  if (!ops || ops.length === 0) {
    return 0;
  }
  if (t < ops[0]!.time || t > ops[ops.length - 1]!.time) {
    return 0;
  }
  let prevVal = ops[0]!.value;
  let prevTime = ops[0]!.time;
  for (let i = 1; i < ops.length; i += 1) {
    const op = ops[i]!;
    if (t <= op.time) {
      const span = op.time - prevTime;
      if (span <= 1e-9) {
        return op.value;
      }
      const alpha = (t - prevTime) / span;
      if (op.op === 'exp' && prevVal > 0 && op.value > 0) {
        return prevVal * Math.pow(op.value / prevVal, alpha);
      }
      if (op.op === 'lin') {
        return prevVal + (op.value - prevVal) * alpha;
      }
      return prevVal;
    }
    prevVal = op.value;
    prevTime = op.time;
  }
  return 0;
}

function measureEnvelopePeak(
  snap: VoiceSnapshot,
  originSec = 1.0,
): { readonly peak: number; readonly sumLayerPeak: number; readonly totalDurationSec: number } {
  const allGainOps: Array<readonly CapturedParamOp[] | null> = [];
  let maxEndSec = originSec;
  for (const o of snap.oscs) {
    allGainOps.push(o.gainOps);
    if (o.gainOps && o.gainOps.length > 0) {
      maxEndSec = Math.max(maxEndSec, o.gainOps[o.gainOps.length - 1]!.time);
    }
  }
  for (const n of snap.noises) {
    allGainOps.push(n.gainOps);
    if (n.gainOps && n.gainOps.length > 0) {
      maxEndSec = Math.max(maxEndSec, n.gainOps[n.gainOps.length - 1]!.time);
    }
  }

  let sumLayerPeak = 0;
  for (const ops of allGainOps) {
    if (!ops) continue;
    let layerMax = 0;
    for (const op of ops) {
      if (op.value > layerMax) {
        layerMax = op.value;
      }
    }
    sumLayerPeak += layerMax;
  }

  const totalDurationSec = Math.max(0, maxEndSec - originSec);
  let peak = 0;
  const steps = Math.max(60, Math.ceil(totalDurationSec * 1000));
  for (let i = 0; i <= steps; i += 1) {
    const t = originSec + (totalDurationSec * i) / steps;
    let instantSum = 0;
    for (const ops of allGainOps) {
      instantSum += evalGainOpsAt(ops, t);
    }
    if (instantSum > peak) {
      peak = instantSum;
    }
  }
  return { peak, sumLayerPeak, totalDurationSec };
}

function makeChargeInterruptEvent(
  overrides: Partial<BossAbilityEvent> = {},
): BossAbilityEvent {
  return {
    type: 'boss_ability',
    tick: 60,
    targetId: 8080,
    kind: 'tidebringer-ashencrown',
    abilityKind: 'charge_interrupt',
    phase: 'trigger',
    x: 270,
    y: 280,
    value: 185,
    ...overrides,
  };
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

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Core Tactile Feel Rank #8 — #82A Coolant-Backwash Cryo-Snap & #80B Boss Counterplay Audio Discrimination', () => {
  it('1. exports COOLANT_BACKWASH_SNAP_THROTTLE_MS = 220 and synthesizes headroom-safe, duration-bounded, unmistakable #82A Cryo-Snap and #80B Boss Counterplay variants', () => {
    expect(Number.isFinite(COOLANT_BACKWASH_SNAP_THROTTLE_MS)).toBe(true);
    expect(COOLANT_BACKWASH_SNAP_THROTTLE_MS).toBe(220);

    const seed = 0x82c01;
    const bossDeathEnv = measureEnvelopePeak(
      captureIsolated((e) => e.playBossDeathExplosion(), seed),
    );

    const backwashBase = captureIsolated((e) => e.playCoolantBackwashSnap(0), seed);
    const backwashHorde = captureIsolated((e) => e.playCoolantBackwashSnap(30), seed);
    const staggerStd = captureIsolated((e) => e.playBossInterruptStagger('standard'), seed);
    const staggerDefault = captureIsolated((e) => e.playBossInterruptStagger(), seed);
    const staggerShieldLow = captureIsolated(
      (e) => e.playBossInterruptStagger('shield_shatter', 20),
      seed,
    );
    const staggerShieldHigh = captureIsolated(
      (e) => e.playBossInterruptStagger('shield_shatter', 260),
      seed,
    );
    const staggerBareCore = captureIsolated(
      (e) => e.playBossInterruptStagger('bare_core_backfire'),
      seed,
    );

    // Sibling cues that must remain acoustically distinct from Rank #8 cues
    const heatVentKill = captureIsolated((e) => e.playHeatVent(true), seed);
    const quenchCone = captureIsolated((e) => e.playQuenchCone(25), seed);
    const tetherBreak = captureIsolated((e) => e.playBossTetherBreak(), seed);
    const ashlingShatter = captureIsolated((e) => e.playAshlingShieldShatter(), seed);

    // Standard variant preserves exact 0-arg parity
    expect(staggerStd).toEqual(staggerDefault);
    expect(staggerStd.oscs.length).toBe(4);
    expect(staggerStd.noises.length).toBe(2);

    const rank8Variants = [
      { name: 'coolant_backwash_0', snap: backwashBase },
      { name: 'coolant_backwash_30', snap: backwashHorde },
      { name: 'interrupt_standard', snap: staggerStd },
      { name: 'interrupt_shield_shatter_20', snap: staggerShieldLow },
      { name: 'interrupt_shield_shatter_260', snap: staggerShieldHigh },
      { name: 'interrupt_bare_core_backfire', snap: staggerBareCore },
    ] as const;

    const seen = new Set<string>();
    for (const v of rank8Variants) {
      expect(v.snap.played, `${v.name} must play`).toBe(true);
      const env = measureEnvelopePeak(v.snap);
      expect(env.peak, `${v.name} peak must be clearly audible`).toBeGreaterThan(0.18);
      expect(env.peak, `${v.name} peak must remain strictly below 0.85 headroom`).toBeLessThan(0.85);
      expect(env.peak, `${v.name} peak must stay below BossDeath`).toBeLessThan(bossDeathEnv.peak);
      expect(env.totalDurationSec, `${v.name} duration must be <= 0.42s`).toBeLessThanOrEqual(
        0.42,
      );
      const serialized = JSON.stringify(v.snap);
      expect(seen.has(serialized), `${v.name} signature must be unique`).toBe(false);
      seen.add(serialized);
    }

    // Distinct from nearest cryo/vent/shatter siblings
    expect(JSON.stringify(backwashBase)).not.toBe(JSON.stringify(heatVentKill));
    expect(JSON.stringify(backwashBase)).not.toBe(JSON.stringify(quenchCone));
    expect(JSON.stringify(backwashBase)).not.toBe(JSON.stringify(tetherBreak));
    expect(JSON.stringify(backwashBase)).not.toBe(JSON.stringify(ashlingShatter));
    expect(JSON.stringify(staggerShieldHigh)).not.toBe(JSON.stringify(tetherBreak));
    expect(JSON.stringify(staggerShieldHigh)).not.toBe(JSON.stringify(ashlingShatter));

    // #82A Coolant-Backwash Cryo-Snap architecture: sub-drop + crystal snap + dual ascending cryo-shimmers + dual white sweeps
    expect(backwashHorde.oscs.length).toBe(4);
    expect(backwashHorde.noises.length).toBe(2);
    expect(backwashHorde.oscs[0]!.type).toBe('sine');
    expect(backwashHorde.oscs[0]!.freqOps[0]!.value).toBeLessThan(160);
    expect(backwashHorde.oscs[0]!.freqOps[1]!.value).toBeLessThan(55);
    expect(backwashHorde.oscs[1]!.type).toBe('triangle');
    expect(backwashHorde.oscs[1]!.freqOps[0]!.value).toBeGreaterThan(2600);
    expect(backwashHorde.oscs[1]!.filter?.qOps[0]!.value).toBeGreaterThanOrEqual(4.0);
    // Dual ascending frost shimmers
    expect(backwashHorde.oscs[2]!.freqOps[1]!.value).toBeGreaterThan(
      backwashHorde.oscs[2]!.freqOps[0]!.value,
    );
    expect(backwashHorde.oscs[3]!.freqOps[1]!.value).toBeGreaterThan(
      backwashHorde.oscs[3]!.freqOps[0]!.value,
    );
    expect(backwashHorde.noises[0]!.color).toBe('white');
    expect(backwashHorde.noises[1]!.color).toBe('white');
    // Horde-snare scaling increases perceived peak & tail smoothly
    expect(measureEnvelopePeak(backwashHorde).peak).toBeGreaterThan(
      measureEnvelopePeak(backwashBase).peak,
    );
    expect(measureEnvelopePeak(backwashHorde).totalDurationSec).toBeGreaterThan(
      measureEnvelopePeak(backwashBase).totalDurationSec,
    );

    // #80B Shield-Shatter Crunch: 5 oscs + 2 noises, high-Q crystalline splinters + square fracture + highpass white + bandpass pink
    expect(staggerShieldHigh.oscs.length).toBe(5);
    expect(staggerShieldHigh.noises.length).toBe(2);
    expect(staggerShieldHigh.oscs.some((o) => o.type === 'square')).toBe(true);
    expect(
      staggerShieldHigh.oscs.filter((o) => (o.filter?.qOps[0]?.value ?? 0) >= 5.0).length,
    ).toBeGreaterThanOrEqual(2);
    expect(staggerShieldHigh.noises[0]!.color).toBe('white');
    expect(staggerShieldHigh.noises[0]!.filter?.type).toBe('highpass');
    expect(staggerShieldHigh.noises[1]!.color).toBe('pink');
    expect(staggerShieldHigh.noises[1]!.filter?.type).toBe('bandpass');
    expect(measureEnvelopePeak(staggerShieldHigh).peak).toBeGreaterThan(
      measureEnvelopePeak(staggerShieldLow).peak,
    );

    // #80B Bare-Core Backfire Detonation Chime: 5 oscs + 2 noises, deeper core drop + ascending harmonic bell chimes + LP pink blast
    expect(staggerBareCore.oscs.length).toBe(5);
    expect(staggerBareCore.noises.length).toBe(2);
    expect(staggerBareCore.oscs[0]!.type).toBe('sine');
    expect(staggerBareCore.oscs[0]!.freqOps[0]!.value).toBeLessThan(135);
    expect(staggerBareCore.oscs[0]!.freqOps[1]!.value).toBeLessThan(36);
    const ascendingCoreChimes = staggerBareCore.oscs.filter((o) => {
      const s = o.freqOps[0]?.value ?? 0;
      const e = o.freqOps[o.freqOps.length - 1]?.value ?? 0;
      return s >= 750 && e > s * 1.3;
    });
    expect(ascendingCoreChimes.length).toBeGreaterThanOrEqual(2);
    expect(staggerBareCore.noises[1]!.color).toBe('pink');
    expect(staggerBareCore.noises[1]!.filter?.type).toBe('lowpass');

    // Combined scene-wiring headroom check: playBossHeatFlareDeflect() + playCoolantBackwashSnap(30)
    // AND playHeatVent(true) + playCoolantBackwashSnap(30) on same tick stay < 0.85
    const combinedDeflect = createHarness({ seed });
    expect(combinedDeflect.engine.playBossHeatFlareDeflect()).toBe(true);
    expect(combinedDeflect.engine.playCoolantBackwashSnap(30)).toBe(true);
    expect(combinedDeflect.engine.getTelemetry().playedCount).toBe(2);
    expect(combinedDeflect.engine.getTelemetry().throttledCount).toBe(0);
    const combinedDeflectEnv = measureEnvelopePeak(captureSnapshot(combinedDeflect.ctx));
    expect(combinedDeflectEnv.peak).toBeLessThan(0.85);
    combinedDeflect.engine.dispose();

    const combined = createHarness({ seed });
    expect(combined.engine.playHeatVent(true)).toBe(true);
    expect(combined.engine.playCoolantBackwashSnap(30)).toBe(true);
    expect(combined.engine.getTelemetry().playedCount).toBe(2);
    expect(combined.engine.getTelemetry().throttledCount).toBe(0);
    const combinedEnv = measureEnvelopePeak(captureSnapshot(combined.ctx));
    expect(combinedEnv.peak).toBeLessThan(0.85);
    combined.engine.dispose();

    // Deterministic replay on identical seed
    expect(captureIsolated((e) => e.playCoolantBackwashSnap(18), seed)).toEqual(
      captureIsolated((e) => e.playCoolantBackwashSnap(18), seed),
    );
    expect(captureIsolated((e) => e.playBossInterruptStagger('bare_core_backfire'), seed)).toEqual(
      staggerBareCore,
    );
  });

  it('2. routes #80B charge_interrupt variants via consumeSimEvents & playBossAbility with same-tick priority coalescing and preserves heat_flare parity', () => {
    const seed = 0x82d01;

    const refStd = captureIsolated((e) => e.playBossInterruptStagger(), seed);
    const refShield140 = captureIsolated(
      (e) => e.playBossInterruptStagger('shield_shatter', 140),
      seed,
    );
    const refBareCore = captureIsolated(
      (e) => e.playBossInterruptStagger('bare_core_backfire'),
      seed,
    );

    // 2a. consumeSimEvents: backfireShieldDamage > 0 -> shield_shatter
    {
      const h = createHarness({ seed });
      const spy = vi.spyOn(h.engine, 'playBossInterruptStagger');
      h.engine.consumeSimEvents([
        makeChargeInterruptEvent({ backfireShieldDamage: 140, counterplayBreak: false }),
      ]);
      expect(spy).toHaveBeenCalledTimes(1);
      expect(spy).toHaveBeenCalledWith('shield_shatter', 140);
      expect(h.engine.getTelemetry().playedCount).toBe(1);
      expect(h.engine.getTelemetry().throttledCount).toBe(0);
      expect(captureSnapshot(h.ctx)).toEqual(refShield140);
      h.engine.dispose();
    }

    // 2b. consumeSimEvents: backfireShieldDamage === 0/undefined & counterplayBreak === true -> bare_core_backfire
    for (const backfireVal of [undefined, 0] as const) {
      const h = createHarness({ seed });
      const spy = vi.spyOn(h.engine, 'playBossInterruptStagger');
      h.engine.consumeSimEvents([
        makeChargeInterruptEvent({ backfireShieldDamage: backfireVal, counterplayBreak: true }),
      ]);
      expect(spy).toHaveBeenCalledTimes(1);
      expect(spy).toHaveBeenCalledWith('bare_core_backfire');
      expect(h.engine.getTelemetry().playedCount).toBe(1);
      expect(captureSnapshot(h.ctx)).toEqual(refBareCore);
      h.engine.dispose();
    }

    // 2c. consumeSimEvents: standard interrupt -> 0-arg playBossInterruptStagger()
    {
      const h = createHarness({ seed });
      const spy = vi.spyOn(h.engine, 'playBossInterruptStagger');
      h.engine.consumeSimEvents([makeChargeInterruptEvent()]);
      expect(spy).toHaveBeenCalledTimes(1);
      expect(spy).toHaveBeenCalledWith();
      expect(captureSnapshot(h.ctx)).toEqual(refStd);
      h.engine.dispose();
    }

    // 2d. Direct playBossAbility('charge_interrupt', 'trigger', value, backfireShieldDamage, counterplayBreak)
    {
      const hShield = createHarness({ seed });
      const spyShield = vi.spyOn(hShield.engine, 'playBossInterruptStagger');
      expect(hShield.engine.playBossAbility('charge_interrupt', 'trigger', 180, 140, false)).toBe(
        true,
      );
      expect(spyShield).toHaveBeenCalledWith('shield_shatter', 140);
      expect(captureSnapshot(hShield.ctx)).toEqual(refShield140);
      hShield.engine.dispose();

      const hCore = createHarness({ seed });
      const spyCore = vi.spyOn(hCore.engine, 'playBossInterruptStagger');
      expect(hCore.engine.playBossAbility('charge_interrupt', 'trigger', 220, 0, true)).toBe(true);
      expect(spyCore).toHaveBeenCalledWith('bare_core_backfire');
      expect(captureSnapshot(hCore.ctx)).toEqual(refBareCore);
      hCore.engine.dispose();

      const hStd = createHarness({ seed });
      const spyStd = vi.spyOn(hStd.engine, 'playBossInterruptStagger');
      expect(hStd.engine.playBossAbility('charge_interrupt', 'trigger', 145)).toBe(true);
      expect(spyStd).toHaveBeenCalledWith();
      expect(captureSnapshot(hStd.ctx)).toEqual(refStd);
      hStd.engine.dispose();
    }

    // 2e. Same-tick coalescing priority: shield_shatter (max finite shield) > bare_core_backfire > standard
    {
      const batchPriorityCases: ReadonlyArray<{
        readonly label: string;
        readonly events: readonly SoundEngineEvent[];
        readonly expectedSnap: VoiceSnapshot;
      }> = [
        {
          label: '[standard, bare_core] -> bare_core',
          events: [
            makeChargeInterruptEvent({ targetId: 1 }),
            makeChargeInterruptEvent({ targetId: 2, counterplayBreak: true }),
          ],
          expectedSnap: refBareCore,
        },
        {
          label: '[bare_core, standard] -> bare_core',
          events: [
            makeChargeInterruptEvent({ targetId: 1, counterplayBreak: true }),
            makeChargeInterruptEvent({ targetId: 2 }),
          ],
          expectedSnap: refBareCore,
        },
        {
          label: '[standard, bare_core, shield(60), shield(140)] -> shield(140)',
          events: [
            makeChargeInterruptEvent({ targetId: 1 }),
            makeChargeInterruptEvent({ targetId: 2, counterplayBreak: true }),
            makeChargeInterruptEvent({ targetId: 3, backfireShieldDamage: 60 }),
            makeChargeInterruptEvent({ targetId: 4, backfireShieldDamage: 140 }),
          ],
          expectedSnap: refShield140,
        },
        {
          label: 'both backfireShieldDamage>0 and counterplayBreak=true on one event -> shield_shatter wins',
          events: [
            makeChargeInterruptEvent({
              targetId: 5,
              backfireShieldDamage: 140,
              counterplayBreak: true,
            }),
          ],
          expectedSnap: refShield140,
        },
      ];

      for (const tc of batchPriorityCases) {
        const h = createHarness({ seed });
        const spy = vi.spyOn(h.engine, 'playBossInterruptStagger');
        h.engine.consumeSimEvents(tc.events);
        expect(spy, `${tc.label}: exactly 1 dispatch`).toHaveBeenCalledTimes(1);
        expect(h.engine.getTelemetry().playedCount, `${tc.label}: 1 voice`).toBe(1);
        expect(h.engine.getTelemetry().throttledCount, `${tc.label}: 0 throttled`).toBe(0);
        expect(captureSnapshot(h.ctx), tc.label).toEqual(tc.expectedSnap);
        h.engine.dispose();
      }
    }

    // 2f. Negative controls: telegraph never delegates to playBossInterruptStagger; truthy non-boolean counterplayBreak rejected
    {
      const hTele = createHarness({ seed });
      const teleSpy = vi.spyOn(hTele.engine, 'playBossInterruptStagger');
      hTele.engine.consumeSimEvents([
        makeChargeInterruptEvent({
          phase: 'telegraph',
          backfireShieldDamage: 140,
          counterplayBreak: true,
        }),
      ]);
      expect(teleSpy).not.toHaveBeenCalled();
      expect(hTele.engine.getTelemetry().playedCount).toBe(1);
      hTele.engine.dispose();

      for (const badCb of [1, 'true', {}] as const) {
        const hBad = createHarness({ seed });
        const spyBad = vi.spyOn(hBad.engine, 'playBossInterruptStagger');
        const badEv: BossAbilityEventLike = {
          ...makeChargeInterruptEvent(),
          counterplayBreak: badCb as unknown as boolean,
        };
        hBad.engine.consumeSimEvents([badEv]);
        expect(spyBad).toHaveBeenCalledWith();
        expect(captureSnapshot(hBad.ctx)).toEqual(refStd);
        hBad.engine.dispose();
      }
    }

    // 2g. [R52-C5-1] heat_flare counterplayBreak === true routes bit-identically to dedicated playBossHeatFlareDeflect()
    {
      const refDeflect = captureIsolated((e) => e.playBossHeatFlareDeflect(), seed);
      const hHf = createHarness({ seed });
      const deflectSpy = vi.spyOn(hHf.engine, 'playBossHeatFlareDeflect');
      const ventSpy = vi.spyOn(hHf.engine, 'playHeatVent');
      const backwashSpy = vi.spyOn(hHf.engine, 'playCoolantBackwashSnap');
      hHf.engine.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 100,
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
      expect(deflectSpy).toHaveBeenCalledTimes(1);
      expect(deflectSpy).toHaveBeenCalledWith();
      expect(ventSpy).not.toHaveBeenCalled();
      expect(backwashSpy).not.toHaveBeenCalled();
      expect(captureSnapshot(hHf.ctx)).toEqual(refDeflect);
      hHf.engine.dispose();
    }
  });

  it('3. strictly clamps NaN, +/-Infinity, negative, and huge (1e9) payloads across direct calls and consumeSimEvents', () => {
    const seed = 0x82e01;

    // 3a. playCoolantBackwashSnap clamping: undefined / NaN / +-Inf / -5 / 0 -> baseline 0; 140 / 1e9 -> clamped 30
    const refBackwash0 = captureIsolated((e) => e.playCoolantBackwashSnap(0), seed);
    const refBackwash30 = captureIsolated((e) => e.playCoolantBackwashSnap(30), seed);

    for (const badLow of [
      undefined,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      -5,
      0,
    ] as const) {
      expect(
        captureIsolated((e) => e.playCoolantBackwashSnap(badLow), seed),
        `backwash(${String(badLow)})`,
      ).toEqual(refBackwash0);
    }
    for (const highVal of [30, 140, 1e9] as const) {
      expect(
        captureIsolated((e) => e.playCoolantBackwashSnap(highVal), seed),
        `backwash(${String(highVal)})`,
      ).toEqual(refBackwash30);
    }

    // 3b. playBossInterruptStagger('shield_shatter', dmg) clamping: non-finite -> default 60, <=1 -> 1, >=300 -> 300
    const refShieldDefault = captureIsolated(
      (e) => e.playBossInterruptStagger('shield_shatter', 60),
      seed,
    );
    const refShieldMin = captureIsolated(
      (e) => e.playBossInterruptStagger('shield_shatter', 1),
      seed,
    );
    const refShieldMax = captureIsolated(
      (e) => e.playBossInterruptStagger('shield_shatter', 300),
      seed,
    );

    for (const nonFin of [
      undefined,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
    ] as const) {
      expect(
        captureIsolated((e) => e.playBossInterruptStagger('shield_shatter', nonFin), seed),
        `shield_shatter(${String(nonFin)})`,
      ).toEqual(refShieldDefault);
    }
    for (const lowVal of [-5, 0, 1] as const) {
      expect(
        captureIsolated((e) => e.playBossInterruptStagger('shield_shatter', lowVal), seed),
        `shield_shatter(${String(lowVal)})`,
      ).toEqual(refShieldMin);
    }
    for (const hugeVal of [300, 1e9] as const) {
      expect(
        captureIsolated((e) => e.playBossInterruptStagger('shield_shatter', hugeVal), seed),
        `shield_shatter(${String(hugeVal)})`,
      ).toEqual(refShieldMax);
    }

    // Unknown runtime variant safely falls back to standard
    const refStd = captureIsolated((e) => e.playBossInterruptStagger(), seed);
    expect(
      captureIsolated(
        (e) => e.playBossInterruptStagger('unknown_variant' as unknown as BossInterruptAudioVariant),
        seed,
      ),
    ).toEqual(refStd);

    // 3c. consumeSimEvents sanitization for NaN / +-Inf / -5 / 1e9 backfireShieldDamage
    const refBareCore = captureIsolated(
      (e) => e.playBossInterruptStagger('bare_core_backfire'),
      seed,
    );

    for (const badShield of [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      -5,
      0,
    ] as const) {
      const hStd = createHarness({ seed });
      expect(() =>
        hStd.engine.consumeSimEvents([
          makeChargeInterruptEvent({ backfireShieldDamage: badShield, counterplayBreak: false }),
        ]),
      ).not.toThrow();
      expect(captureSnapshot(hStd.ctx), `badShield=${String(badShield)} cb=false -> std`).toEqual(
        refStd,
      );
      assertWebAudioParamHygiene(hStd.ctx);
      hStd.engine.dispose();

      const hCore = createHarness({ seed });
      expect(() =>
        hCore.engine.consumeSimEvents([
          makeChargeInterruptEvent({ backfireShieldDamage: badShield, counterplayBreak: true }),
        ]),
      ).not.toThrow();
      expect(
        captureSnapshot(hCore.ctx),
        `badShield=${String(badShield)} cb=true -> bare_core`,
      ).toEqual(refBareCore);
      assertWebAudioParamHygiene(hCore.ctx);
      hCore.engine.dispose();
    }

    // Mixed [NaN, 1e9] resolves cleanly to clamped shield_shatter(300)
    const hMixed = createHarness({ seed });
    expect(() =>
      hMixed.engine.consumeSimEvents([
        makeChargeInterruptEvent({ targetId: 1, backfireShieldDamage: Number.NaN }),
        makeChargeInterruptEvent({ targetId: 2, backfireShieldDamage: 1e9 }),
      ]),
    ).not.toThrow();
    expect(captureSnapshot(hMixed.ctx)).toEqual(refShieldMax);
    assertWebAudioParamHygiene(hMixed.ctx);
    hMixed.engine.dispose();
  });

  it('4. enforces independent throttle windows, Priority-3 preemption hierarchy, silence guards, and leak-free onended cleanup', () => {
    // 4a. COOLANT_BACKWASH_SNAP_THROTTLE_MS = 220ms exact window & 0 cross-throttling with siblings
    const { ctx, engine } = createHarness({ seed: 0x82f01 });
    const spyTarget = engine as unknown as RenderVoiceSpyTarget;
    const observedKeys: string[] = [];
    const origRender = spyTarget.renderVoice.bind(engine);
    vi.spyOn(spyTarget, 'renderVoice').mockImplementation((tones, noises, slot) => {
      observedKeys.push(slot.throttleKey);
      return origRender(tones, noises, slot);
    });

    expect(engine.playCoolantBackwashSnap(24)).toBe(true);
    // Siblings at t+0ms MUST NOT cross-throttle
    expect(engine.playHeatVent(true)).toBe(true);
    expect(engine.playQuenchCone(30)).toBe(true);
    expect(engine.playBossInterruptStagger('shield_shatter', 120)).toBe(true);
    expect(engine.playBossTetherBreak()).toBe(true);
    expect(engine.getTelemetry().playedCount).toBe(5);
    expect(engine.getTelemetry().throttledCount).toBe(0);
    expect(observedKeys).toEqual([
      'boss:coolant_backwash_snap',
      'heat_vent',
      'card:quench_cone',
      'boss:interrupt_stagger',
      'boss:tether_break',
    ]);

    // Inside 220ms window -> throttled with 0 node allocations
    const nodesBeforeThrottle = ctx.allVoiceNodes.length;
    ctx.currentTime += (COOLANT_BACKWASH_SNAP_THROTTLE_MS - 5) / 1000;
    expect(engine.playCoolantBackwashSnap(30)).toBe(false);
    expect(ctx.allVoiceNodes.length).toBe(nodesBeforeThrottle);
    expect(engine.getTelemetry().throttledCount).toBe(1);

    // Past 220ms window -> re-armed cleanly (even while HEAT_VENT_COOLDOWN_MS 260ms is still closed!)
    expect(COOLANT_BACKWASH_SNAP_THROTTLE_MS).toBeLessThan(HEAT_VENT_COOLDOWN_MS);
    expect(QUENCH_CONE_THROTTLE_MS).toBeLessThan(COOLANT_BACKWASH_SNAP_THROTTLE_MS);
    ctx.currentTime += 0.01; // 225ms >= 220ms, < 260ms
    expect(engine.playCoolantBackwashSnap(12)).toBe(true);
    expect(engine.playHeatVent(true)).toBe(false);

    // BOSS_INTERRUPT_STAGGER_THROTTLE_MS = 200ms enforced across variants
    ctx.currentTime = 5.0;
    expect(engine.playBossInterruptStagger('bare_core_backfire')).toBe(true);
    ctx.currentTime += (BOSS_INTERRUPT_STAGGER_THROTTLE_MS - 5) / 1000;
    expect(engine.playBossInterruptStagger('shield_shatter', 100)).toBe(false);
    ctx.currentTime += 0.01;
    expect(engine.playBossInterruptStagger('shield_shatter', 100)).toBe(true);

    ctx.triggerAllEnded();
    expect(engine.getTelemetry().activeVoices).toBe(0);
    for (let i = 0; i < ctx.allVoiceNodes.length; i += 1) {
      expect(ctx.allVoiceNodes[i]!.disconnectCount).toBeGreaterThanOrEqual(1);
    }
    engine.dispose();

    // 4b. Priority-3 preemption hierarchy under maxVoices = 1
    const prio = createHarness({ seed: 0x82f02, maxVoices: 1 });
    expect(prio.engine.playHeatVent(true)).toBe(true); // P2
    expect(prio.engine.playCoolantBackwashSnap(25)).toBe(true); // P3 preempts P2!
    expect(prio.engine.getTelemetry().activeVoices).toBe(1);
    expect(prio.engine.playHeatVent(false)).toBe(false); // P2 cannot preempt P3
    expect(prio.engine.playEmergencyBulkhead(132)).toBe(true); // P4 preempts P3!
    prio.ctx.currentTime += 0.25; // bulkhead still active (~320ms), past backwash 220ms cooldown
    expect(prio.engine.playCoolantBackwashSnap(25)).toBe(false); // P3 cannot preempt P4
    expect(prio.engine.playBossInterruptStagger('shield_shatter', 120)).toBe(false); // P3 cannot preempt P4
    prio.ctx.triggerAllEnded();
    expect(prio.engine.getTelemetry().activeVoices).toBe(0);
    prio.engine.dispose();

    // 4c. Silence guards: locked, muted, masterVolume=0, suspended/closed, headless, disposed
    const invokeRank8 = (e: ProceduralSoundEngine): readonly boolean[] => [
      e.playCoolantBackwashSnap(20),
      e.playBossInterruptStagger('shield_shatter', 120),
      e.playBossInterruptStagger('bare_core_backfire'),
    ];

    const locked = createHarness({ seed: 0x82f10, autoUnlock: false });
    expect(invokeRank8(locked.engine)).toEqual([false, false, false]);
    expect(locked.ctx.allVoiceNodes.length).toBe(0);
    locked.engine.dispose();

    const muted = createHarness({ seed: 0x82f11 });
    muted.engine.setMuted(true);
    expect(invokeRank8(muted.engine)).toEqual([false, false, false]);
    expect(muted.ctx.allVoiceNodes.length).toBe(0);
    muted.engine.setMuted(false);
    muted.engine.setMasterVolume(0);
    expect(invokeRank8(muted.engine)).toEqual([false, false, false]);
    expect(muted.ctx.allVoiceNodes.length).toBe(0);
    muted.engine.dispose();
    expect(invokeRank8(muted.engine)).toEqual([false, false, false]);

    const suspended = createHarness({ seed: 0x82f12 });
    suspended.ctx.state = 'suspended';
    expect(invokeRank8(suspended.engine)).toEqual([false, false, false]);
    suspended.ctx.state = 'closed';
    expect(invokeRank8(suspended.engine)).toEqual([false, false, false]);
    expect(suspended.ctx.allVoiceNodes.length).toBe(0);
    suspended.engine.dispose();

    const headless = new ProceduralSoundEngine({ contextFactory: () => null, seed: 0x82f13 });
    headless.unlock();
    expect(invokeRank8(headless)).toEqual([false, false, false]);
    expect(() =>
      headless.consumeSimEvents([
        makeChargeInterruptEvent({ backfireShieldDamage: 120 }),
        makeChargeInterruptEvent({ counterplayBreak: true }),
      ]),
    ).not.toThrow();
    headless.dispose();
  });

  it('5. proves zero-GC scratch reuse, preallocated onended reuse across 60-tick storm, and static hygiene in src/audio/soundEngine.ts', () => {
    // 5a. Exact pooled scratch reference identity across repeated calls for every new Rank #8 path
    const scratchCases: ReadonlyArray<{
      readonly label: string;
      readonly run: (e: ProceduralSoundEngine) => boolean;
      readonly expectedTones: number;
      readonly expectedNoises: number;
    }> = [
      {
        label: 'playCoolantBackwashSnap',
        run: (e) => e.playCoolantBackwashSnap(24),
        expectedTones: 4,
        expectedNoises: 2,
      },
      {
        label: 'playBossInterruptStagger:shield_shatter',
        run: (e) => e.playBossInterruptStagger('shield_shatter', 150),
        expectedTones: 5,
        expectedNoises: 2,
      },
      {
        label: 'playBossInterruptStagger:bare_core_backfire',
        run: (e) => e.playBossInterruptStagger('bare_core_backfire'),
        expectedTones: 5,
        expectedNoises: 2,
      },
    ];

    for (let c = 0; c < scratchCases.length; c += 1) {
      const sc = scratchCases[c]!;
      const { ctx, engine } = createHarness({ seed: 0x82900 + c });
      const spyTarget = engine as unknown as RenderVoiceSpyTarget;
      const renderSpy = vi.spyOn(spyTarget, 'renderVoice');

      expect(sc.run(engine), `${sc.label} call 1`).toBe(true);
      ctx.currentTime += 0.5;
      expect(sc.run(engine), `${sc.label} call 2`).toBe(true);

      expect(renderSpy).toHaveBeenCalledTimes(2);
      const [t1, n1] = renderSpy.mock.calls[0]!;
      const [t2, n2] = renderSpy.mock.calls[1]!;
      expect(t1.length).toBe(sc.expectedTones);
      expect(n1.length).toBe(sc.expectedNoises);
      expect(Object.is(t1, t2), `${sc.label} reuses tonesViews`).toBe(true);
      expect(Object.is(n1, n2), `${sc.label} reuses noisesViews`).toBe(true);
      for (let i = 0; i < t1.length; i += 1) {
        expect(Object.is(t1[i], t2[i]), `${sc.label} reuses tone[${i}]`).toBe(true);
      }
      for (let i = 0; i < n1.length; i += 1) {
        expect(Object.is(n1[i], n2[i]), `${sc.label} reuses noise[${i}]`).toBe(true);
      }
      ctx.triggerAllEnded();
      expect(engine.getTelemetry().activeVoices).toBe(0);
      engine.dispose();
    }

    // 5b. Steady-state 60-tick storm: 0 Array/Set churn, bounded pool <= 22 (16 + 6 spare), 100% preallocated onended reuse
    const defaultPoolHarness = createHarness({ seed: 0x82949, maxVoices: MAX_VOICES });
    const defaultPoolRaw: unknown = Reflect.get(defaultPoolHarness.engine, 'voiceRecordPool');
    expect(Array.isArray(defaultPoolRaw)).toBe(true);
    expect((defaultPoolRaw as readonly unknown[]).length).toBeLessThanOrEqual(MAX_VOICES + 6);
    expect(defaultPoolHarness.engine.playCoolantBackwashSnap(30)).toBe(true);
    expect(defaultPoolHarness.engine.getTelemetry().activeVoices).toBeLessThanOrEqual(MAX_VOICES);
    defaultPoolHarness.ctx.triggerAllEnded();
    expect(defaultPoolHarness.engine.getTelemetry().activeVoices).toBe(0);
    defaultPoolHarness.engine.dispose();

    const rt = createHarness({ seed: 0x82950, maxVoices: 4 });
    const seenWarmup = new Set<AudioEndedHandler>();
    const warmupCycles = (4 + 6) * 4 + 6;
    for (let i = 0; i < warmupCycles; i += 1) {
      rt.ctx.currentTime = 1.0 + i * 0.4;
      const srcStart = rt.ctx.allSources.length;
      expect(rt.engine.playBossInterruptStagger('shield_shatter', 120)).toBe(true);
      rt.ctx.triggerEndedFrom(srcStart);
    }
    for (let i = 0; i < rt.ctx.assignedOnEndedHandlers.length; i += 1) {
      seenWarmup.add(rt.ctx.assignedOnEndedHandlers[i]!);
    }

    const steadyStart = rt.ctx.assignedOnEndedHandlers.length;
    const setIterSpy = vi.spyOn(Set.prototype, Symbol.iterator);
    const filterSpy = vi.spyOn(Array.prototype, 'filter');
    const mapSpy = vi.spyOn(Array.prototype, 'map');
    const sliceSpy = vi.spyOn(Array.prototype, 'slice');
    const sortSpy = vi.spyOn(Array.prototype, 'sort');

    const batchShield: readonly SoundEngineEvent[] = [
      makeChargeInterruptEvent({ targetId: 1, backfireShieldDamage: 40 }),
      makeChargeInterruptEvent({ targetId: 2, backfireShieldDamage: 160 }),
    ];
    const batchCore: readonly SoundEngineEvent[] = [
      makeChargeInterruptEvent({ targetId: 3 }),
      makeChargeInterruptEvent({ targetId: 4, counterplayBreak: true }),
    ];

    for (let tick = 0; tick < 60; tick += 1) {
      rt.ctx.currentTime = 30.0 + tick * 0.35;
      const srcStart = rt.ctx.allSources.length;
      if (tick % 3 === 0) {
        expect(rt.engine.playCoolantBackwashSnap(tick % 35)).toBe(true);
      } else if (tick % 3 === 1) {
        rt.engine.consumeSimEvents(batchShield);
      } else {
        rt.engine.consumeSimEvents(batchCore);
      }
      expect(rt.engine.getTelemetry().activeVoices).toBeLessThanOrEqual(4);
      rt.ctx.triggerEndedFrom(srcStart);
    }

    expect(setIterSpy).not.toHaveBeenCalled();
    expect(filterSpy).not.toHaveBeenCalled();
    expect(mapSpy).not.toHaveBeenCalled();
    expect(sliceSpy).not.toHaveBeenCalled();
    expect(sortSpy).not.toHaveBeenCalled();

    let unseenHandlers = 0;
    for (let i = steadyStart; i < rt.ctx.assignedOnEndedHandlers.length; i += 1) {
      if (!seenWarmup.has(rt.ctx.assignedOnEndedHandlers[i]!)) {
        unseenHandlers += 1;
      }
    }
    expect(rt.ctx.assignedOnEndedHandlers.length - steadyStart).toBeGreaterThan(350);
    expect(unseenHandlers).toBe(0);
    expect(rt.engine.getTelemetry().activeVoices).toBe(0);
    rt.engine.dispose();

    // 5c. Static zero-GC & hygiene verification in src/audio/soundEngine.ts
    const source = readFileSync(resolve(process.cwd(), 'src/audio/soundEngine.ts'), 'utf8');
    for (const sig of ['playCoolantBackwashSnap(', 'playBossInterruptStagger('] as const) {
      const body = extractMethodBody(source, sig);
      expect(body, `${sig} must call renderVoice`).toContain('this.renderVoice(');
      expect(body, `${sig} must not allocate inline tones`).not.toMatch(
        /this\.renderVoice\s*\(\s*\[/,
      );
      expect(body, `${sig} must not allocate inline noises`).not.toMatch(
        /this\.renderVoice\s*\([^)]*,\s*\[/,
      );
      expect(body, `${sig} must not push inline layer objects`).not.toMatch(/\.push\s*\(\s*\{/);
      expect(body, `${sig} must not allocate inline filters`).not.toMatch(/\bfilter\s*:\s*\{/);
      expect(body, `${sig} must not allocate closures`).not.toMatch(/=>/);
      expect(body, `${sig} must not declare inline helpers`).not.toMatch(/\bfunction\b/);
      expect(body, `${sig} must not use for-of iterators`).not.toMatch(/\bfor\s*\([^)]*\bof\b/);
    }
    const consumeBody = extractMethodBody(source, 'consumeSimEvents(');
    expect(consumeBody).not.toMatch(/\bnew\s+(?:Map|Set|Array)\b/);
    expect(consumeBody).not.toMatch(/\.\s*(?:filter|map|slice|sort)\s*\(/);
    expect(source).not.toMatch(/\bany\b/);
    expect(source).not.toMatch(
      /@ts-ignore|@ts-expect-error|eslint-disable|console\.log|Math\.random/,
    );
    expect(source).not.toMatch(/(?:^|[^a-z])waves?(?:[^a-z]|$)|\bzombies?\b|僵尸|丧尸/i);
  });

  it('6. [P1-1] wires live AshtideScene.consumeSimEvents() to dispatch coalesced #80B shield_shatter, bare_core_backfire, and standard charge_interrupt audio without throttle-locking or double-playback', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as LiveSceneAudioProbe;
    const { ctx, engine } = createHarness({ seed: 0x82990 });
    s.soundEngine.dispose();
    s.soundEngine = engine;
    s.sim.phase = 'combat';

    try {
      const abilitySpy = vi.spyOn(engine, 'playBossAbility');
      const staggerSpy = vi.spyOn(engine, 'playBossInterruptStagger');
      const consumeAudioSpy = vi.spyOn(engine, 'consumeSimEvents');

      // 6a. Live AshtideScene: shield_shatter (backfireShieldDamage: 140)
      {
        ctx.currentTime = 2.0;
        abilitySpy.mockClear();
        staggerSpy.mockClear();
        consumeAudioSpy.mockClear();
        const oscBefore = ctx.oscs.length;
        const throttledBefore = engine.getTelemetry().throttledCount;

        s.consumeSimEvents([
          makeChargeInterruptEvent({
            value: 185,
            backfireShieldDamage: 140,
            counterplayBreak: false,
          }),
        ]);

        expect(abilitySpy).toHaveBeenCalledTimes(1);
        expect(abilitySpy).toHaveBeenCalledWith('charge_interrupt', 'trigger', 185, 140, true);
        expect(staggerSpy).toHaveBeenCalledTimes(1);
        expect(staggerSpy).toHaveBeenCalledWith('shield_shatter', 140);
        expect(engine.getTelemetry().throttledCount).toBe(throttledBefore);
        const passed = consumeAudioSpy.mock.calls.flatMap((c) => c[0] ?? []);
        expect(
          passed.some(
            (ev) =>
              ev.type === 'boss_ability' &&
              ev.abilityKind === 'charge_interrupt' &&
              ev.phase === 'trigger',
          ),
          '6a: dispatchAudioEvents strips charge_interrupt trigger to prevent double-playback',
        ).toBe(false);
        // Includes shield_shatter 5 oscs (with square fracture) alongside playShieldBlockClang
        expect(ctx.oscs.slice(oscBefore).some((o) => o.type === 'square')).toBe(true);
      }

      // 6b. Live AshtideScene: bare_core_backfire (no backfireShieldDamage, counterplayBreak: true)
      {
        ctx.currentTime = 3.0;
        abilitySpy.mockClear();
        staggerSpy.mockClear();
        consumeAudioSpy.mockClear();
        const oscBefore = ctx.oscs.length;
        const playedBefore = engine.getTelemetry().playedCount;
        const throttledBefore = engine.getTelemetry().throttledCount;

        s.consumeSimEvents([
          makeChargeInterruptEvent({
            value: 220,
            counterplayBreak: true,
          }),
        ]);

        expect(abilitySpy).toHaveBeenCalledTimes(1);
        expect(abilitySpy).toHaveBeenCalledWith('charge_interrupt', 'trigger', 220, undefined, true);
        expect(staggerSpy).toHaveBeenCalledTimes(1);
        expect(staggerSpy).toHaveBeenCalledWith('bare_core_backfire');
        expect(engine.getTelemetry().playedCount - playedBefore).toBe(1);
        expect(engine.getTelemetry().throttledCount).toBe(throttledBefore);
        const newOscs = ctx.oscs.slice(oscBefore);
        expect(newOscs).toHaveLength(5);
        expect(newOscs[0]!.frequency.ops[0]!.value).toBeLessThan(135);
        expect(newOscs[0]!.frequency.ops[1]!.value).toBeLessThan(36);
      }

      // 6c. Live AshtideScene: same-tick [standard, shield_shatter(60), shield_shatter(165)] MUST NOT lock throttle on standard!
      {
        ctx.currentTime = 4.0;
        abilitySpy.mockClear();
        staggerSpy.mockClear();
        const throttledBefore = engine.getTelemetry().throttledCount;

        s.consumeSimEvents([
          makeChargeInterruptEvent({ targetId: 1, value: 95 }),
          makeChargeInterruptEvent({ targetId: 2, value: 140, backfireShieldDamage: 60 }),
          makeChargeInterruptEvent({ targetId: 3, value: 210, backfireShieldDamage: 165 }),
        ]);

        expect(abilitySpy).toHaveBeenCalledTimes(1);
        expect(abilitySpy).toHaveBeenCalledWith('charge_interrupt', 'trigger', 210, 165, true);
        expect(staggerSpy).toHaveBeenCalledTimes(1);
        expect(staggerSpy).toHaveBeenCalledWith('shield_shatter', 165);
        expect(staggerSpy).toHaveReturnedWith(true);
        // Zero boss:interrupt_stagger self-throttling (standard did not prematurely fire)
        expect(engine.getTelemetry().throttledCount - throttledBefore).toBeLessThanOrEqual(1);
      }

      // 6c-2. Live AshtideScene: same-tick [standard, shield_shatter(140)] has strictly 0 throttled voices
      {
        ctx.currentTime = 4.5;
        abilitySpy.mockClear();
        staggerSpy.mockClear();
        const throttledBefore = engine.getTelemetry().throttledCount;

        s.consumeSimEvents([
          makeChargeInterruptEvent({ targetId: 1, value: 95 }),
          makeChargeInterruptEvent({ targetId: 2, value: 185, backfireShieldDamage: 140 }),
        ]);

        expect(abilitySpy).toHaveBeenCalledTimes(1);
        expect(abilitySpy).toHaveBeenCalledWith('charge_interrupt', 'trigger', 185, 140, true);
        expect(staggerSpy).toHaveBeenCalledTimes(1);
        expect(staggerSpy).toHaveBeenCalledWith('shield_shatter', 140);
        expect(staggerSpy).toHaveReturnedWith(true);
        expect(engine.getTelemetry().throttledCount).toBe(throttledBefore);
      }

      // 6d. Live AshtideScene: same-tick [standard, bare_core_backfire] upgrades cleanly to bare_core_backfire
      {
        ctx.currentTime = 5.0;
        abilitySpy.mockClear();
        staggerSpy.mockClear();
        const playedBefore = engine.getTelemetry().playedCount;
        const throttledBefore = engine.getTelemetry().throttledCount;

        s.consumeSimEvents([
          makeChargeInterruptEvent({ targetId: 1, value: 95 }),
          makeChargeInterruptEvent({ targetId: 2, value: 230, counterplayBreak: true }),
        ]);

        expect(abilitySpy).toHaveBeenCalledTimes(1);
        expect(abilitySpy).toHaveBeenCalledWith('charge_interrupt', 'trigger', 230, undefined, true);
        expect(staggerSpy).toHaveBeenCalledTimes(1);
        expect(staggerSpy).toHaveBeenCalledWith('bare_core_backfire');
        expect(engine.getTelemetry().playedCount - playedBefore).toBe(1);
        expect(engine.getTelemetry().throttledCount).toBe(throttledBefore);
      }

      // 6e. Live AshtideScene: standard charge_interrupt preserves exact 2-arg playBossAbility('charge_interrupt', 'trigger') call
      {
        ctx.currentTime = 6.0;
        abilitySpy.mockClear();
        staggerSpy.mockClear();
        const oscBefore = ctx.oscs.length;
        const playedBefore = engine.getTelemetry().playedCount;
        const throttledBefore = engine.getTelemetry().throttledCount;

        s.consumeSimEvents([makeChargeInterruptEvent({ value: 95 })]);

        expect(abilitySpy).toHaveBeenCalledTimes(1);
        expect(abilitySpy).toHaveBeenCalledWith('charge_interrupt', 'trigger');
        expect(staggerSpy).toHaveBeenCalledTimes(1);
        expect(staggerSpy).toHaveBeenCalledWith();
        expect(engine.getTelemetry().playedCount - playedBefore).toBe(1);
        expect(engine.getTelemetry().throttledCount).toBe(throttledBefore);
        expect(ctx.oscs.slice(oscBefore)).toHaveLength(4);
      }
    } finally {
      scene.events.emit('shutdown');
      engine.dispose();
    }

    let leakedCanvas = 0;
    for (const set of s.canvasListeners.values()) leakedCanvas += set.size;
    expect(leakedCanvas, '0 leaked canvas listeners after shutdown').toBe(0);
    expect(s.input.listenerCount(), '0 leaked input listeners after shutdown').toBe(0);
  });
});
