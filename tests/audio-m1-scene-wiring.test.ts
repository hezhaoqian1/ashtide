import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProceduralSoundEngine } from '../src/audio/index.ts';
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
  StereoPannerNodeLike,
  TurretHitAudioVariant,
} from '../src/audio/index.ts';
import type { Asher, Projectile, SimEvent, SimState } from '../src/sim/index.ts';
import {
  applyUpgradeCard,
  DEFENSE_LINE_Y,
  FIXED_DT_MS,
  stepSim,
  TURRET_X,
} from '../src/sim/index.ts';
import type { AshlingShieldShatterPool } from '../src/render/index.ts';

const { MockSceneBase } = vi.hoisted(() => {
  type Listener = (...args: unknown[]) => void;

  class Emitter {
    private readonly map = new Map<string, Set<Listener>>();
    private readonly onceWrappers = new Map<string, Map<Listener, Set<Listener>>>();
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
        this.map.get(event)?.delete(wrapped);
        const byOriginal = this.onceWrappers.get(event);
        const wrappers = byOriginal?.get(fn);
        if (wrappers) {
          wrappers.delete(wrapped);
          if (wrappers.size === 0) {
            byOriginal!.delete(fn);
          }
        }
        fn(...args);
      };
      let byOriginal = this.onceWrappers.get(event);
      if (!byOriginal) {
        byOriginal = new Map();
        this.onceWrappers.set(event, byOriginal);
      }
      let wrappers = byOriginal.get(fn);
      if (!wrappers) {
        wrappers = new Set();
        byOriginal.set(fn, wrappers);
      }
      wrappers.add(wrapped);
      return this.on(event, wrapped);
    }
    public off(event: string, fn: Listener): this {
      const set = this.map.get(event);
      if (set) {
        set.delete(fn);
      }
      const byOriginal = this.onceWrappers.get(event);
      const wrappers = byOriginal?.get(fn);
      if (wrappers) {
        for (const wrapped of wrappers) {
          set?.delete(wrapped);
        }
        byOriginal!.delete(fn);
      }
      return this;
    }
    public listenerCount(event: string): number {
      return this.map.get(event)?.size ?? 0;
    }
    public emit(event: string, ...args: unknown[]): void {
      const set = this.map.get(event);
      if (!set) return;
      for (const fn of [...set]) {
        fn(...args);
      }
    }
  }

  class StubKey extends Emitter {
    public isDown = false;
  }

  class StubGraphics {
    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public setScale(): this { return this; }
    public setVisible(): this { return this; }
    public setAlpha(): this { return this; }
    public clear(): this { return this; }
    public fillStyle(): this { return this; }
    public lineStyle(): this { return this; }
    public fillRect(): this { return this; }
    public strokeRect(): this { return this; }
    public fillCircle(): this { return this; }
    public strokeCircle(): this { return this; }
    public fillRoundedRect(): this { return this; }
    public strokeRoundedRect(): this { return this; }
    public fillTriangle(): this { return this; }
    public beginPath(): this { return this; }
    public moveTo(): this { return this; }
    public lineTo(): this { return this; }
    public lineBetween(): this { return this; }
    public arc(): this { return this; }
    public slice(): this { return this; }
    public closePath(): this { return this; }
    public strokePath(): this { return this; }
    public fillPath(): this { return this; }
    public generateTexture(): this { return this; }
    public destroy(): void {}
  }

  class StubText {
    public text: string;
    public visible = true;
    public depth = 0;
    public width = 60;
    public height = 16;
    public x: number;
    public y: number;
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
    public setAlpha(): this { return this; }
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

  class MockSceneBase {
    public readonly events = new Emitter();
    public readonly keysByCode = new Map<number, StubKey>();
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
    public readonly input = {
      activePointer: { x: 270, y: 400, leftButtonDown: () => false, rightButtonDown: () => false },
      mouse: { disableContextMenu: () => {} },
      on: () => {},
      off: () => {},
      keyboard: {
        addKey: (code: number) => {
          let k = this.keysByCode.get(code);
          if (!k) {
            k = new StubKey();
            this.keysByCode.set(code, k);
          }
          return k;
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
          R: 82, M: 77, V: 86, B: 66, SPACE: 32, Q: 81, E: 69, H: 72,
          ESC: 27, ENTER: 13,
        },
      },
    },
    Scale: { Events: { RESIZE: 'resize' } },
    Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
  },
}));

import { AshtideScene } from '../src/game/AshtideScene.ts';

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
        `exponentialRampToValueAtTime endTime (${t}) must be > startTime (${this.lastScheduledTime})`,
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
  readonly frequency = new CaptureAudioParam(440);
  onended: (() => unknown) | null = null;
  startedAt: number | null = null;
  stoppedAt: number | null = null;
  private endedFired = false;

  start(when = 0): void {
    if (this.startedAt !== null) {
      throw new Error('OscillatorNode.start() cannot be called more than once');
    }
    if (!Number.isFinite(when) || when < 0) {
      throw new RangeError(`OscillatorNode.start requires finite when >= 0, got ${when}`);
    }
    this.startedAt = when;
  }

  stop(when?: number): void {
    if (this.startedAt === null) {
      throw new Error('OscillatorNode.stop() called before start()');
    }
    if (when !== undefined) {
      if (!Number.isFinite(when) || when < 0) {
        throw new RangeError(`OscillatorNode.stop requires finite when >= 0, got ${when}`);
      }
      if (when < this.startedAt) {
        throw new RangeError(
          `OscillatorNode.stop (${when}) cannot precede start (${this.startedAt})`,
        );
      }
      this.stoppedAt = when;
    }
  }

  triggerEnded(): void {
    if (this.endedFired) return;
    this.endedFired = true;
    const handler = this.onended;
    if (handler !== null) handler();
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
    if (this.startedAt !== null) {
      throw new Error('AudioBufferSourceNode.start() cannot be called more than once');
    }
    if (!Number.isFinite(when) || when < 0) {
      throw new RangeError(`AudioBufferSourceNode.start requires finite when >= 0, got ${when}`);
    }
    if (offset !== undefined) {
      if (!Number.isFinite(offset) || offset < 0) {
        throw new RangeError(
          `AudioBufferSourceNode.start requires finite offset >= 0, got ${offset}`,
        );
      }
      if (this.buffer !== null) {
        const bufferDuration = this.buffer.length / this.buffer.sampleRate;
        if (Number.isFinite(bufferDuration) && bufferDuration > 0) {
          if (offset >= bufferDuration) {
            throw new RangeError(
              `AudioBufferSourceNode.start offset (${offset}) must be < bufferDuration (${bufferDuration})`,
            );
          }
        } else if (offset !== 0) {
          throw new RangeError(
            `AudioBufferSourceNode.start offset (${offset}) must be 0 for degenerate buffer`,
          );
        }
      }
    }
    this.startedAt = when;
    this.startedOffset = offset;
  }

  stop(when?: number): void {
    if (this.startedAt === null) {
      throw new Error('AudioBufferSourceNode.stop() called before start()');
    }
    if (when !== undefined) {
      if (!Number.isFinite(when) || when < 0) {
        throw new RangeError(`AudioBufferSourceNode.stop requires finite when >= 0, got ${when}`);
      }
      if (when < this.startedAt) {
        throw new RangeError(
          `AudioBufferSourceNode.stop (${when}) cannot precede start (${this.startedAt})`,
        );
      }
      this.stoppedAt = when;
    }
  }

  triggerEnded(): void {
    if (this.endedFired) return;
    this.endedFired = true;
    const handler = this.onended;
    if (handler !== null) handler();
  }
}

class CaptureStereoPannerNode extends CaptureAudioNode implements StereoPannerNodeLike {
  readonly pan = new CaptureAudioParam(0);
}

class CaptureAudioContext implements AudioContextLike {
  state: AudioContextStateLike = 'running';
  currentTime = 1.0;
  readonly sampleRate: number;
  readonly destination = new CaptureAudioNode();
  readonly oscs: CaptureOscillatorNode[] = [];
  readonly bufs: CaptureBufferSourceNode[] = [];
  readonly panners: CaptureStereoPannerNode[] = [];
  readonly createdBuffers: CaptureAudioBuffer[] = [];
  readonly allSources: TriggerableCaptureSource[] = [];
  readonly allVoiceNodes: CaptureAudioNode[] = [];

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

  createStereoPanner(): CaptureStereoPannerNode {
    const n = new CaptureStereoPannerNode();
    this.panners.push(n);
    this.allVoiceNodes.push(n);
    return n;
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

function captureIsolated(
  fn: (engine: ProceduralSoundEngine) => boolean,
  seed = 0x41a01,
): { snap: VoiceSnapshot; ctx: CaptureAudioContext } {
  const ctx = new CaptureAudioContext(44100);
  const engine = new ProceduralSoundEngine({
    contextFactory: () => ctx,
    seed,
  });
  engine.unlock();
  ctx.markGraphInitialized();
  const played = fn(engine);
  const snap: VoiceSnapshot = {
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
      loop: b.loop,
      startedAt: b.startedAt,
      startedOffset: b.startedOffset,
      stoppedAt: b.stoppedAt,
      filter: snapFilter(b),
      gainOps: snapGain(b),
    })),
  };
  ctx.triggerAllEnded();
  for (const node of ctx.allVoiceNodes) {
    expect(node.disconnectCount).toBeGreaterThanOrEqual(1);
  }
  engine.dispose();
  return { snap, ctx };
}

async function sha256Json(value: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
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

function assertVoiceEnvelopeHygieneAndHeadroom(snap: VoiceSnapshot, maxHeadroom: number): number {
  expect(snap.played).toBe(true);
  let peakSum = 0;
  const allGainOps: Array<readonly CapturedParamOp[] | null> = [
    ...snap.oscs.map((o) => o.gainOps),
    ...snap.noises.map((n) => n.gainOps),
  ];
  expect(allGainOps.length).toBeGreaterThan(0);
  for (const ops of allGainOps) {
    expect(ops).not.toBeNull();
    const list = ops!;
    expect(list.length).toBeGreaterThanOrEqual(4);
    expect(list[0]!.op).toBe('set');
    expect(list[0]!.value).toBe(0);
    expect(list[1]!.op).toBe('lin');
    expect(list[1]!.value).toBeGreaterThan(0.0001);
    peakSum += list[1]!.value;
    const secondLast = list[list.length - 2]!;
    const last = list[list.length - 1]!;
    expect(secondLast.op).toBe('exp');
    expect(secondLast.value).toBeGreaterThanOrEqual(0.0001);
    expect(last.op).toBe('lin');
    expect(last.value).toBe(0);
    expect(last.time).toBeGreaterThan(secondLast.time);
    expect(last.time - secondLast.time).toBeCloseTo(0.005, 5);
  }
  expect(peakSum).toBeLessThan(maxHeadroom);
  expect(peakSum).toBeGreaterThan(0.35);
  return peakSum;
}

interface M1SceneAccess {
  sim: SimState;
  soundEngine: ProceduralSoundEngine;
  ashlingShatterPool: AshlingShieldShatterPool;
  preShieldedAegisIds: Int32Array;
  preShieldedAegisCount: number;
  preShieldedEntityIds: Int32Array;
  preShieldedEntityIsBoss: Uint8Array;
  preShieldedEntityShield?: Float32Array;
  preShieldedEntityBypassHit?: Uint8Array;
  preShieldedEntityCount: number;
  bossPhaseChangedIds: Int32Array;
  bossPhaseChangedCount: number;
  hasBossPhaseChangedId(id: number): boolean;
  recordBossPhaseChangedId(id: number): void;
  pouncedSkitterIds: Int32Array;
  pouncedSkitterCount: number;
  events: { emit: (ev: string, ...args: unknown[]) => void };
  capturePreStepAsherSnapshots(): void;
  consumeSimEvents(events: readonly SimEvent[]): boolean;
  detectAshlingShieldShatters(): void;
  detectFlareSkitterPounces(): void;
  recordPouncedSkitterId(id: number): void;
  recordPreShieldedEntity(id: number, isBoss: boolean, shield?: number): void;
  enterUpgradePhase(): void;
  freezeEndPhaseVisuals(endPhase: 'victory' | 'defeat'): void;
  startNewRun(seed?: number): void;
}

function makeDirectProjectile(
  id: number,
  targetX: number,
  targetY: number,
  overrides: Partial<Projectile> = {},
): Projectile {
  return {
    id,
    weaponId: 'autocannon',
    x: targetX,
    y: targetY + 8,
    prevX: targetX,
    prevY: targetY + 8,
    vx: 0,
    vy: -600,
    radius: 6,
    damage: 50,
    baseDamage: 50,
    isCrit: false,
    pierceLeft: 0,
    piercedCount: 0,
    bouncesLeft: 0,
    bouncedCount: 0,
    hitIds: [],
    lifeTicks: 0,
    delivery: 'rapid_stream',
    ...overrides,
  };
}

function makeAsher(id: number, kind: string, overrides: Partial<Asher> = {}): Asher {
  return {
    id,
    kind,
    name: kind,
    archetype: 'crawler',
    x: 270,
    y: 320,
    vx: 0,
    vy: 30,
    radius: 15,
    hp: 60,
    maxHp: 60,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0.2,
    speed: 30,
    contactDamage: 5,
    reward: 8,
    isBoss: false,
    formIndex: 0,
    hitFlashMs: 0,
    ...overrides,
  };
}

function createWiredScene(seed = 0x11a01): {
  scene: AshtideScene;
  s: M1SceneAccess;
  audioCtx: CaptureAudioContext;
  engine: ProceduralSoundEngine;
} {
  const scene = new AshtideScene();
  scene.create();
  const s = scene as unknown as M1SceneAccess;
  const audioCtx = new CaptureAudioContext(44100);
  const engine = new ProceduralSoundEngine({
    contextFactory: () => audioCtx,
    seed,
  });
  engine.unlock();
  audioCtx.markGraphInitialized();
  audioCtx.currentTime = 2.0;
  s.soundEngine.dispose();
  s.soundEngine = engine;
  s.sim.phase = 'combat';
  return { scene, s, audioCtx, engine };
}

describe('M1.1 Combat Audio Wiring, Enemy/Boss Shield-Break Wiring & Turret-Hit Layering', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.stubGlobal('window', {
      devicePixelRatio: 1,
      location: { search: '' },
      addEventListener: () => {},
      removeEventListener: () => {},
    });
    vi.stubGlobal('document', {
      hidden: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  // ── 1. playTurretHit(variant?) synthesis, SHA-256 lock, headroom & routing ──

  it('preserves bit-exact legacy SHA-256 on playTurretHit() & playTurretHit("breach") and synthesizes acoustically distinct self_burn / boss_melee / boss_barrage variants within headroom', async () => {
    const LEGACY_SHA256 = '6f7d13487a128161e69af2f1c7097e51a9234be24ba99ba365d83d496198b430';

    const { snap: defaultSnap } = captureIsolated((e) => e.playTurretHit(), 0x41a01);
    const { snap: breachSnap } = captureIsolated((e) => e.playTurretHit('breach'), 0x41a01);
    expect(defaultSnap.oscs.length).toBe(3);
    expect(defaultSnap.noises.length).toBe(0);
    expect(await sha256Json(defaultSnap)).toBe(LEGACY_SHA256);
    expect(await sha256Json(breachSnap)).toBe(LEGACY_SHA256);

    const { snap: selfBurnSnap } = captureIsolated((e) => e.playTurretHit('self_burn'), 0x41a01);
    const { snap: bossMeleeSnap } = captureIsolated((e) => e.playTurretHit('boss_melee'), 0x41a01);
    const { snap: bossBarrageSnap } = captureIsolated((e) => e.playTurretHit('boss_barrage'), 0x41a01);

    // Layer shapes & headroom budgets
    expect(selfBurnSnap.oscs.length).toBe(2);
    expect(selfBurnSnap.noises.length).toBe(1);
    expect(selfBurnSnap.noises[0]!.color).toBe('white');
    expect(selfBurnSnap.noises[0]!.filter?.type).toBe('bandpass');
    assertVoiceEnvelopeHygieneAndHeadroom(selfBurnSnap, 0.78);

    expect(bossMeleeSnap.oscs.length).toBe(3);
    expect(bossMeleeSnap.noises.length).toBe(1);
    expect(bossMeleeSnap.oscs[0]!.type).toBe('sine');
    expect(bossMeleeSnap.oscs[0]!.freqOps[0]!.value).toBeLessThan(82);
    expect(bossMeleeSnap.oscs[0]!.freqOps[1]!.value).toBeLessThan(34);
    expect(bossMeleeSnap.noises[0]!.color).toBe('pink');
    assertVoiceEnvelopeHygieneAndHeadroom(bossMeleeSnap, 0.82);

    expect(bossBarrageSnap.oscs.length).toBe(2);
    expect(bossBarrageSnap.noises.length).toBe(1);
    expect(bossBarrageSnap.oscs[0]!.type).toBe('sine');
    expect(bossBarrageSnap.oscs[0]!.freqOps[0]!.value).toBeGreaterThan(135);
    expect(bossBarrageSnap.oscs[0]!.freqOps[0]!.value).toBeLessThan(165);
    expect(bossBarrageSnap.noises[0]!.color).toBe('white');
    expect(bossBarrageSnap.noises[0]!.filter?.type).toBe('bandpass');
    assertVoiceEnvelopeHygieneAndHeadroom(bossBarrageSnap, 0.78);

    // Boss melee sub is deeper & longer than boss barrage
    const meleeSubStart = bossMeleeSnap.oscs[0]!.freqOps[0]!.value;
    const barrageSubStart = bossBarrageSnap.oscs[0]!.freqOps[0]!.value;
    expect(meleeSubStart).toBeLessThan(barrageSubStart * 0.6);
    const meleeDur = (bossMeleeSnap.oscs[0]!.stoppedAt ?? 0) - (bossMeleeSnap.oscs[0]!.startedAt ?? 0);
    const barrageDur = (bossBarrageSnap.oscs[0]!.stoppedAt ?? 0) - (bossBarrageSnap.oscs[0]!.startedAt ?? 0);
    expect(meleeDur).toBeGreaterThan(barrageDur + 0.1);

    // Pairwise SHA-256 uniqueness across all 4 variants
    const digests = new Set([
      await sha256Json(breachSnap),
      await sha256Json(selfBurnSnap),
      await sha256Json(bossMeleeSnap),
      await sha256Json(bossBarrageSnap),
    ]);
    expect(digests.size).toBe(4);

    // Deterministic repeatability for each new variant
    for (const v of ['self_burn', 'boss_melee', 'boss_barrage'] as const) {
      const a = captureIsolated((e) => e.playTurretHit(v), 0x55b01).snap;
      const b = captureIsolated((e) => e.playTurretHit(v), 0x55b01).snap;
      expect(a).toEqual(b);
    }

    // Priority 3 preemption: all playTurretHit variants preempt REAL P2 voices under maxVoices = 1,
    // and P3 does NOT preempt active P3 voices (both directions).
    for (const v of ['breach', 'self_burn', 'boss_melee', 'boss_barrage'] as const) {
      const capCtx = new CaptureAudioContext(44100);
      const capEng = new ProceduralSoundEngine({
        contextFactory: () => capCtx,
        maxVoices: 1,
        seed: 0x55b02,
      });
      capEng.unlock();
      // Real P2 voice #1: playKill(false, 'crawler')
      expect(capEng.playKill(false, 'crawler')).toBe(true); // P2
      expect(capEng.playTurretHit(v)).toBe(true); // P3 preempts P2
      capCtx.triggerAllEnded();
      capCtx.currentTime += 0.25;
      // Real P2 voice #2: playGuardrailBounce('left')
      expect(capEng.playGuardrailBounce('left')).toBe(true); // P2
      expect(capEng.playTurretHit(v)).toBe(true); // P3 preempts P2
      capEng.dispose();
    }

    // P3 vs P3: playTurretHit('boss_melee') MUST NOT preempt active P3 playOverheat(true) and vice versa
    {
      const capCtxA = new CaptureAudioContext(44100);
      const capEngA = new ProceduralSoundEngine({
        contextFactory: () => capCtxA,
        maxVoices: 1,
        seed: 0x55b03,
      });
      capEngA.unlock();
      expect(capEngA.playOverheat(true)).toBe(true); // P3
      expect(capEngA.playTurretHit('boss_melee')).toBe(false); // P3 cannot preempt P3
      capEngA.dispose();

      const capCtxB = new CaptureAudioContext(44100);
      const capEngB = new ProceduralSoundEngine({
        contextFactory: () => capCtxB,
        maxVoices: 1,
        seed: 0x55b04,
      });
      capEngB.unlock();
      expect(capEngB.playTurretHit('boss_melee')).toBe(true); // P3
      expect(capEngB.playOverheat(true)).toBe(false); // P3 cannot preempt P3
      capEngB.dispose();
    }

    // Zero-GC static check on playTurretHit + strict hygiene across src/audio/
    const soundEngineSrc = readFileSync(resolve(process.cwd(), 'src/audio/soundEngine.ts'), 'utf8');
    const forbiddenStandaloneOrZombie = /(?:^|[^a-z])waves?(?:[^a-z]|$)|\bzombies?\b|僵尸|丧尸/i;
    const forbiddenCamelWave =
      /\b[wW]aves?(?!Shaper)[A-Z0-9_]|[a-z](?<!Periodic)Waves?(?!Shaper)(?![a-z])/;
    expect(soundEngineSrc).not.toMatch(/\bany\b/);
    expect(forbiddenStandaloneOrZombie.test(soundEngineSrc)).toBe(false);
    expect(forbiddenCamelWave.test(soundEngineSrc)).toBe(false);
  });

  it('routes consumeSimEvents(turret_hit) to self_burn / boss_melee / boss_barrage / legacy breach without allocations', () => {
    const ctx = new CaptureAudioContext(44100);
    const engine = new ProceduralSoundEngine({
      contextFactory: () => ctx,
      seed: 0x11b01,
    });
    engine.unlock();
    ctx.markGraphInitialized();

    const hitSpy = vi.spyOn(engine, 'playTurretHit');
    const filterSpy = vi.spyOn(Array.prototype, 'filter');
    const mapSpy = vi.spyOn(Array.prototype, 'map');
    const sliceSpy = vi.spyOn(Array.prototype, 'slice');
    const sortSpy = vi.spyOn(Array.prototype, 'sort');

    const cases: ReadonlyArray<{ readonly ev: SimEvent; readonly expected: TurretHitAudioVariant | undefined }> = [
      {
        ev: {
          type: 'turret_hit',
          tick: 1,
          targetId: 10,
          damage: 6,
          remainingHp: 94,
          sourceX: 270,
          sourceY: DEFENSE_LINE_Y,
          isSelfBurn: true,
        },
        expected: 'self_burn',
      },
      {
        ev: {
          type: 'turret_hit',
          tick: 2,
          targetId: -1,
          damage: 4,
          remainingHp: 90,
          sourceX: 270,
          sourceY: DEFENSE_LINE_Y,
        },
        expected: 'self_burn',
      },
      {
        ev: {
          type: 'turret_hit',
          tick: 3,
          targetId: 0,
          damage: 4,
          remainingHp: 86,
          sourceX: 270,
          sourceY: DEFENSE_LINE_Y,
        },
        expected: 'self_burn',
      },
      {
        ev: {
          type: 'turret_hit',
          tick: 4,
          targetId: 200,
          damage: 20,
          remainingHp: 66,
          sourceX: 270,
          sourceY: DEFENSE_LINE_Y,
          attackKind: 'melee',
        },
        expected: 'boss_melee',
      },
      {
        ev: {
          type: 'turret_hit',
          tick: 5,
          targetId: 200,
          damage: 10,
          remainingHp: 56,
          sourceX: 270,
          sourceY: 360,
          attackKind: 'barrage',
        },
        expected: 'boss_barrage',
      },
      {
        ev: {
          type: 'turret_hit',
          tick: 6,
          targetId: 104,
          damage: 8,
          remainingHp: 48,
          sourceX: 270,
          sourceY: DEFENSE_LINE_Y,
          attackKind: 'breach',
        },
        expected: undefined,
      },
      {
        ev: {
          type: 'turret_hit',
          tick: 7,
          targetId: 105,
          damage: 8,
          remainingHp: 40,
          sourceX: 270,
          sourceY: DEFENSE_LINE_Y,
        },
        expected: undefined,
      },
    ];

    let totalArrayHelperCalls = 0;
    for (const c of cases) {
      ctx.currentTime += 0.3;
      hitSpy.mockClear();
      filterSpy.mockClear();
      mapSpy.mockClear();
      sliceSpy.mockClear();
      sortSpy.mockClear();
      engine.consumeSimEvents([c.ev]);
      totalArrayHelperCalls +=
        filterSpy.mock.calls.length +
        mapSpy.mock.calls.length +
        sliceSpy.mock.calls.length +
        sortSpy.mock.calls.length;
      expect(hitSpy).toHaveBeenCalledTimes(1);
      expect(hitSpy).toHaveBeenCalledWith(c.expected);
    }

    expect(totalArrayHelperCalls).toBe(0);
    ctx.triggerAllEnded();
    engine.dispose();
  });

  // ── 2. cinder-brood vs fissure-husk splitter wiring ──

  it('wires cinder-brood kills to playCinderBroodSplit() while keeping fissure-husk and custom splitters on playSplitterRupture()', () => {
    const { s, audioCtx, engine } = createWiredScene(0x11c01);
    const broodSpy = vi.spyOn(engine, 'playCinderBroodSplit');
    const ruptureSpy = vi.spyOn(engine, 'playSplitterRupture');

    try {
      // 1. cinder-brood kill -> playCinderBroodSplit ONLY
      s.sim.ashers = [
        makeAsher(301, 'cinder-brood', {
          archetype: 'splitter',
          splitIntoId: 'ash-mite',
          splitCount: 2,
        }),
      ];
      s.capturePreStepAsherSnapshots();
      s.sim.ashers = [];
      s.consumeSimEvents([
        {
          type: 'kill',
          tick: 20,
          targetId: 301,
          kind: 'cinder-brood',
          x: 270,
          y: 340,
          radius: 19,
          angle: -Math.PI / 2,
          overkillDamage: 8,
          isCrit: false,
          isBoss: false,
          isSplit: true,
          reward: 18,
        },
      ]);
      expect(broodSpy).toHaveBeenCalledTimes(1);
      expect(ruptureSpy).not.toHaveBeenCalled();

      // 2. fissure-husk kill -> playSplitterRupture ONLY
      audioCtx.currentTime += 0.4;
      broodSpy.mockClear();
      ruptureSpy.mockClear();
      s.sim.ashers = [
        makeAsher(302, 'fissure-husk', {
          archetype: 'splitter',
          splitIntoId: 'ash-mite',
          splitCount: 3,
        }),
      ];
      s.capturePreStepAsherSnapshots();
      s.sim.ashers = [];
      s.consumeSimEvents([
        {
          type: 'kill',
          tick: 25,
          targetId: 302,
          kind: 'fissure-husk',
          x: 250,
          y: 360,
          radius: 17,
          angle: -Math.PI / 2,
          overkillDamage: 6,
          isCrit: false,
          isBoss: false,
          isSplit: true,
          reward: 14,
        },
      ]);
      expect(ruptureSpy).toHaveBeenCalledTimes(1);
      expect(broodSpy).not.toHaveBeenCalled();

      // 3. custom splitter -> playSplitterRupture ONLY
      audioCtx.currentTime += 0.4;
      broodSpy.mockClear();
      ruptureSpy.mockClear();
      s.sim.ashers = [
        makeAsher(303, 'custom-pod-carrier', {
          archetype: 'crawler',
          splitIntoId: 'ash-mite',
          splitCount: 2,
        }),
      ];
      s.capturePreStepAsherSnapshots();
      s.sim.ashers = [];
      s.consumeSimEvents([
        {
          type: 'kill',
          tick: 30,
          targetId: 303,
          kind: 'custom-pod-carrier',
          x: 290,
          y: 380,
          radius: 15,
          angle: -Math.PI / 2,
          overkillDamage: 4,
          isCrit: false,
          isBoss: false,
          isSplit: true,
          reward: 10,
        },
      ]);
      expect(ruptureSpy).toHaveBeenCalledTimes(1);
      expect(broodSpy).not.toHaveBeenCalled();
    } finally {
      s.events.emit('shutdown');
    }
  });

  // ── 3. flare-skitter detonate (heatSpike true/false) & non-skitter volatile fallback ──

  it('wires flare-skitter breaches to playFlareSkitterDetonate(hasHeatSpike) and keeps non-skitter volatile species on playVolatileDetonate()', () => {
    const { s, audioCtx, engine } = createWiredScene(0x11d01);
    const skitterDetSpy = vi.spyOn(engine, 'playFlareSkitterDetonate');
    const volatileSpy = vi.spyOn(engine, 'playVolatileDetonate');
    const barrierSpy = vi.spyOn(engine, 'playBarrierDeflect');
    const turretHitSpy = vi.spyOn(engine, 'playTurretHit');

    try {
      // 1. Unblocked flare-skitter with turretHeatOnHit > 0 -> playFlareSkitterDetonate(true)
      const skitterHot = makeAsher(401, 'flare-skitter', {
        archetype: 'sprinter',
        y: DEFENSE_LINE_Y - 1,
        selfDestructOnAttack: true,
        turretHeatOnHit: 10,
      });
      s.sim.ashers = [skitterHot];
      s.capturePreStepAsherSnapshots();
      s.sim.ashers = [];
      s.consumeSimEvents([
        {
          type: 'turret_hit',
          tick: 40,
          targetId: 401,
          damage: 14,
          remainingHp: 86,
          sourceX: 270,
          sourceY: DEFENSE_LINE_Y,
          attackKind: 'breach',
        },
      ]);
      expect(skitterDetSpy).toHaveBeenCalledTimes(1);
      expect(skitterDetSpy).toHaveBeenCalledWith(true);
      expect(volatileSpy).not.toHaveBeenCalled();
      expect(barrierSpy).not.toHaveBeenCalled();
      expect(turretHitSpy).not.toHaveBeenCalled();

      // 2. Aegis-blocked flare-skitter (blockedByAegis: true, damage: 0) -> playFlareSkitterDetonate(false) + playBarrierDeflect
      audioCtx.currentTime += 0.4;
      skitterDetSpy.mockClear();
      volatileSpy.mockClear();
      barrierSpy.mockClear();
      turretHitSpy.mockClear();
      const skitterBlocked = makeAsher(402, 'flare-skitter', {
        archetype: 'sprinter',
        y: DEFENSE_LINE_Y - 1,
        selfDestructOnAttack: true,
        turretHeatOnHit: 10,
      });
      s.sim.ashers = [skitterBlocked];
      s.capturePreStepAsherSnapshots();
      s.sim.ashers = [];
      s.consumeSimEvents([
        {
          type: 'turret_hit',
          tick: 45,
          targetId: 402,
          damage: 0,
          remainingHp: 86,
          sourceX: 270,
          sourceY: DEFENSE_LINE_Y,
          attackKind: 'breach',
          blockedByAegis: true,
        },
      ]);
      expect(skitterDetSpy).toHaveBeenCalledTimes(1);
      expect(skitterDetSpy).toHaveBeenCalledWith(false);
      expect(barrierSpy).toHaveBeenCalledTimes(1);
      expect(volatileSpy).not.toHaveBeenCalled();
      expect(turretHitSpy).not.toHaveBeenCalled();

      // 3. Non-flare-skitter volatile species -> playVolatileDetonate ONLY
      audioCtx.currentTime += 0.4;
      skitterDetSpy.mockClear();
      volatileSpy.mockClear();
      barrierSpy.mockClear();
      turretHitSpy.mockClear();
      const customVolatile = makeAsher(403, 'custom-ember-mine', {
        archetype: 'sprinter',
        y: DEFENSE_LINE_Y - 1,
        selfDestructOnAttack: true,
        turretHeatOnHit: 8,
      });
      s.sim.ashers = [customVolatile];
      s.capturePreStepAsherSnapshots();
      s.sim.ashers = [];
      s.consumeSimEvents([
        {
          type: 'turret_hit',
          tick: 50,
          targetId: 403,
          damage: 12,
          remainingHp: 74,
          sourceX: 270,
          sourceY: DEFENSE_LINE_Y,
          attackKind: 'breach',
        },
      ]);
      expect(volatileSpy).toHaveBeenCalledTimes(1);
      expect(skitterDetSpy).not.toHaveBeenCalled();
      expect(turretHitSpy).not.toHaveBeenCalled();
    } finally {
      s.events.emit('shutdown');
    }
  });

  // ── 4. flare-skitter pounce detection (zero-GC, once per entity, lifecycle resets) ──

  it('triggers playFlareSkitterPounce() once per flare-skitter upon crossing defenseLineY - 170 and clears across tides/lifecycle', () => {
    const { s, audioCtx, engine } = createWiredScene(0x11e01);
    const pounceSpy = vi.spyOn(engine, 'playFlareSkitterPounce');

    try {
      const thresholdY = s.sim.world.defenseLineY - 170;
      const skitter1 = makeAsher(501, 'flare-skitter', { y: thresholdY - 25 });
      const nonSkitter = makeAsher(502, 'cinder-dart', { y: thresholdY + 40 });
      const boss = makeAsher(503, 'tidebringer-ironspine', { isBoss: true, y: thresholdY + 40 });
      s.sim.ashers = [skitter1, nonSkitter, boss];

      // Before threshold -> silent
      s.detectFlareSkitterPounces();
      expect(pounceSpy).not.toHaveBeenCalled();
      expect(s.pouncedSkitterCount).toBe(0);

      // Crosses threshold in combat -> fires exactly once
      skitter1.y = thresholdY;
      s.detectFlareSkitterPounces();
      expect(pounceSpy).toHaveBeenCalledTimes(1);
      expect(s.pouncedSkitterCount).toBe(1);

      // Subsequent ticks (and even knockback + re-advance) do NOT re-trigger for same ID
      audioCtx.currentTime += 0.3;
      skitter1.y = thresholdY + 30;
      s.detectFlareSkitterPounces();
      skitter1.y = thresholdY - 10;
      s.detectFlareSkitterPounces();
      skitter1.y = thresholdY + 15;
      s.detectFlareSkitterPounces();
      expect(pounceSpy).toHaveBeenCalledTimes(1);

      // Second distinct flare-skitter DOES fire pounce
      audioCtx.currentTime += 0.3;
      const skitter2 = makeAsher(504, 'flare-skitter', { y: thresholdY + 5 });
      s.sim.ashers.push(skitter2);
      s.detectFlareSkitterPounces();
      expect(pounceSpy).toHaveBeenCalledTimes(2);
      expect(s.pouncedSkitterCount).toBe(2);

      // Non-combat phases suppress pounce
      audioCtx.currentTime += 0.3;
      s.sim.phase = 'upgrade';
      s.sim.ashers.push(makeAsher(505, 'flare-skitter', { y: thresholdY + 10 }));
      s.detectFlareSkitterPounces();
      expect(pounceSpy).toHaveBeenCalledTimes(2);
      s.sim.phase = 'combat';

      // Killing skitter1 prunes its ID immediately
      s.consumeSimEvents([
        {
          type: 'kill',
          tick: 60,
          targetId: 501,
          kind: 'flare-skitter',
          x: 270,
          y: thresholdY + 15,
          radius: 11,
          angle: -Math.PI / 2,
          overkillDamage: 5,
          isCrit: false,
          isBoss: false,
          isSplit: false,
          reward: 10,
        },
      ]);
      expect(s.pouncedSkitterCount).toBe(1);

      // tide_clear & tide_start reset pouncedSkitterCount cleanly
      s.consumeSimEvents([{ type: 'tide_clear', tick: 61, tide: 1 }]);
      expect(s.pouncedSkitterCount).toBe(0);

      // Dynamic growth > 64 skitters without dropping entries
      const horde: Asher[] = [];
      for (let i = 0; i < 70; i += 1) {
        horde.push(makeAsher(600 + i, 'flare-skitter', { y: thresholdY + 2 }));
      }
      s.sim.ashers = horde;
      s.detectFlareSkitterPounces();
      expect(s.pouncedSkitterCount).toBe(70);
      expect(s.pouncedSkitterIds.length).toBeGreaterThanOrEqual(70);

      // Lifecycle resets: enterUpgradePhase, startNewRun, run_end, shutdown
      s.enterUpgradePhase();
      expect(s.pouncedSkitterCount).toBe(0);

      s.sim.phase = 'combat';
      s.sim.ashers = [makeAsher(701, 'flare-skitter', { y: thresholdY + 2 })];
      s.detectFlareSkitterPounces();
      expect(s.pouncedSkitterCount).toBe(1);
      s.startNewRun(12345);
      expect(s.pouncedSkitterCount).toBe(0);

      s.sim.phase = 'combat';
      s.sim.ashers = [makeAsher(702, 'flare-skitter', { y: thresholdY + 2 })];
      s.detectFlareSkitterPounces();
      expect(s.pouncedSkitterCount).toBe(1);
      s.consumeSimEvents([
        { type: 'run_end', tick: 99, outcome: 'defeat', finalTide: 1, kills: 1, score: 10 },
      ]);
      expect(s.pouncedSkitterCount).toBe(0);
    } finally {
      s.events.emit('shutdown');
      expect(s.pouncedSkitterCount).toBe(0);
    }
  });

  // ── 5. Enemy & Boss Shield-Break Wiring (slag-aegis, slag-carapace, ash-warder, Boss, phase guard) ──

  it('wires slag-aegis, slag-carapace, ash-warder, and Boss shield breaks to playEnemyShieldBreak(isBoss) with zero false trigger on Boss phase transition', () => {
    const { s, audioCtx, engine } = createWiredScene(0x11f01);
    const shieldBreakSpy = vi.spyOn(engine, 'playEnemyShieldBreak');

    try {
      // 1. Partial shield hit on slag-aegis (shield still > 0) -> NO shield break
      const aegis = makeAsher(801, 'slag-aegis', { shield: 80, maxShield: 80, radius: 20 });
      s.sim.ashers = [aegis];
      s.capturePreStepAsherSnapshots();
      expect(s.preShieldedAegisCount).toBe(1);
      expect(s.preShieldedEntityCount).toBe(1);
      aegis.shield = 30;
      s.consumeSimEvents([
        {
          type: 'hit',
          tick: 10,
          targetId: 801,
          x: 270,
          y: 320,
          damage: 50,
          isCrit: false,
          shieldDamage: 50,
          hpDamage: 0,
          armorMitigated: 0,
          hardness: 0.7,
          piercedCount: 0,
          angle: -Math.PI / 2,
          flashMs: 65,
        },
      ]);
      s.detectAshlingShieldShatters();
      expect(shieldBreakSpy).not.toHaveBeenCalled();
      expect(s.ashlingShatterPool.getActiveCount()).toBe(0);

      // 2. Breaking slag-aegis shield -> playEnemyShieldBreak(false) ONCE + ashlingShatterPool visual
      s.capturePreStepAsherSnapshots();
      aegis.shield = 0;
      s.consumeSimEvents([
        {
          type: 'hit',
          tick: 11,
          targetId: 801,
          x: 270,
          y: 320,
          damage: 40,
          isCrit: false,
          shieldDamage: 30,
          hpDamage: 10,
          armorMitigated: 0,
          hardness: 0.7,
          piercedCount: 0,
          angle: -Math.PI / 2,
          flashMs: 65,
        },
      ]);
      s.detectAshlingShieldShatters();
      expect(shieldBreakSpy).toHaveBeenCalledTimes(1);
      expect(shieldBreakSpy).toHaveBeenCalledWith(false);
      expect(s.ashlingShatterPool.getActiveCount()).toBe(1);

      // 3. slag-carapace & ash-warder shield breaks -> playEnemyShieldBreak(false), preShieldedAegisCount stays 0
      audioCtx.currentTime += 0.3;
      shieldBreakSpy.mockClear();
      s.ashlingShatterPool.reset();
      const carapace = makeAsher(802, 'slag-carapace', { shield: 50, maxShield: 50 });
      s.sim.ashers = [carapace];
      s.capturePreStepAsherSnapshots();
      expect(s.preShieldedAegisCount).toBe(0);
      expect(s.preShieldedEntityCount).toBe(1);
      carapace.shield = 0;
      s.consumeSimEvents([
        {
          type: 'hit',
          tick: 12,
          targetId: 802,
          x: 260,
          y: 340,
          damage: 60,
          isCrit: false,
          shieldDamage: 50,
          hpDamage: 10,
          armorMitigated: 0,
          hardness: 0.9,
          piercedCount: 0,
          angle: -Math.PI / 2,
          flashMs: 65,
        },
      ]);
      s.detectAshlingShieldShatters();
      expect(shieldBreakSpy).toHaveBeenCalledTimes(1);
      expect(shieldBreakSpy).toHaveBeenCalledWith(false);
      expect(s.ashlingShatterPool.getActiveCount()).toBe(0);

      // ash-warder non-hit shield strip (e.g. salvage pulse / DoT -> detectAshlingShieldShatters catches it)
      audioCtx.currentTime += 0.3;
      shieldBreakSpy.mockClear();
      const warder = makeAsher(803, 'ash-warder', { shield: 60, maxShield: 60 });
      s.sim.ashers = [warder];
      s.capturePreStepAsherSnapshots();
      warder.shield = 0;
      s.consumeSimEvents([]);
      s.detectAshlingShieldShatters();
      expect(shieldBreakSpy).toHaveBeenCalledTimes(1);
      expect(shieldBreakSpy).toHaveBeenCalledWith(false);

      // 4. One-shot kill (hit + kill same tick) fires playEnemyShieldBreak AT MOST ONCE
      audioCtx.currentTime += 0.3;
      shieldBreakSpy.mockClear();
      const oneShotWarder = makeAsher(804, 'ash-warder', { shield: 40, maxShield: 40, hp: 20 });
      s.sim.ashers = [oneShotWarder];
      s.capturePreStepAsherSnapshots();
      s.sim.ashers = [];
      s.consumeSimEvents([
        {
          type: 'hit',
          tick: 14,
          targetId: 804,
          x: 270,
          y: 350,
          damage: 120,
          isCrit: true,
          shieldDamage: 40,
          hpDamage: 80,
          armorMitigated: 0,
          hardness: 0.6,
          piercedCount: 0,
          angle: -Math.PI / 2,
          flashMs: 65,
        },
        {
          type: 'kill',
          tick: 14,
          targetId: 804,
          kind: 'ash-warder',
          x: 270,
          y: 350,
          radius: 18,
          angle: -Math.PI / 2,
          overkillDamage: 60,
          isCrit: true,
          isBoss: false,
          isSplit: false,
          reward: 24,
        },
      ]);
      s.detectAshlingShieldShatters();
      expect(shieldBreakSpy).toHaveBeenCalledTimes(1);
      expect(shieldBreakSpy).toHaveBeenCalledWith(false);

      // 5. DoT kill-only (no hit event) on shielded enemy -> fires once via case 'kill'
      audioCtx.currentTime += 0.3;
      shieldBreakSpy.mockClear();
      const dotCarapace = makeAsher(805, 'slag-carapace', { shield: 25, maxShield: 50, hp: 5 });
      s.sim.ashers = [dotCarapace];
      s.capturePreStepAsherSnapshots();
      s.sim.ashers = [];
      s.consumeSimEvents([
        {
          type: 'kill',
          tick: 15,
          targetId: 805,
          kind: 'slag-carapace',
          x: 270,
          y: 360,
          radius: 19,
          angle: 0,
          overkillDamage: 2,
          isCrit: false,
          isBoss: false,
          isSplit: false,
          reward: 20,
        },
      ]);
      expect(shieldBreakSpy).toHaveBeenCalledTimes(1);
      expect(shieldBreakSpy).toHaveBeenCalledWith(false);

      // 6. Boss shield break via hit -> playEnemyShieldBreak(true)
      audioCtx.currentTime += 0.3;
      shieldBreakSpy.mockClear();
      const boss = makeAsher(900, 'tidebringer-ironspine', {
        isBoss: true,
        archetype: 'warden',
        hp: 800,
        maxHp: 1000,
        shield: 120,
        maxShield: 120,
        radius: 44,
      });
      s.sim.ashers = [boss];
      s.capturePreStepAsherSnapshots();
      boss.shield = 0;
      s.consumeSimEvents([
        {
          type: 'hit',
          tick: 20,
          targetId: 900,
          x: 270,
          y: 260,
          damage: 140,
          isCrit: false,
          shieldDamage: 120,
          hpDamage: 20,
          armorMitigated: 0,
          hardness: 0.85,
          piercedCount: 0,
          angle: -Math.PI / 2,
          flashMs: 65,
        },
      ]);
      s.detectAshlingShieldShatters();
      expect(shieldBreakSpy).toHaveBeenCalledTimes(1);
      expect(shieldBreakSpy).toHaveBeenCalledWith(true);

      // 7. Boss phase transition clearing shield WITHOUT breaking it -> ZERO false playEnemyShieldBreak!
      audioCtx.currentTime += 0.3;
      shieldBreakSpy.mockClear();
      boss.shield = 200;
      boss.maxShield = 200;
      s.sim.ashers = [boss];
      s.capturePreStepAsherSnapshots();
      boss.shield = 0; // Phase transition cleared shield (shieldGranted: 0)
      s.consumeSimEvents([
        {
          type: 'boss_phase_change',
          tick: 25,
          targetId: 900,
          kind: 'tidebringer-ironspine',
          name: '铁脊执潮者',
          fromForm: 1,
          toForm: 2,
          phaseName: '裂脊召潮',
          shieldGranted: 0,
        },
      ]);
      expect(s.bossPhaseChangedCount).toBe(1);
      expect(s.hasBossPhaseChangedId(900)).toBe(true);
      s.detectAshlingShieldShatters();
      expect(shieldBreakSpy).not.toHaveBeenCalled();

      // 7b. Casing-bypass hit + same-tick Boss phase transition clearing shield -> ZERO false trigger!
      audioCtx.currentTime += 0.3;
      shieldBreakSpy.mockClear();
      boss.shield = 200;
      s.sim.ashers = [boss];
      s.capturePreStepAsherSnapshots();
      boss.shield = 0;
      s.consumeSimEvents([
        {
          type: 'hit',
          tick: 26,
          targetId: 900,
          x: 270,
          y: 260,
          damage: 90,
          isCrit: false,
          shieldDamage: 30,
          hpDamage: 60,
          armorMitigated: 0,
          hardness: 0.85,
          piercedCount: 0,
          angle: -Math.PI / 2,
          flashMs: 65,
          bypassedShield: true,
        },
        {
          type: 'boss_phase_change',
          tick: 26,
          targetId: 900,
          kind: 'tidebringer-ironspine',
          name: '铁脊执潮者',
          fromForm: 2,
          toForm: 3,
          phaseName: '终末脊潮',
          shieldGranted: 0,
        },
      ]);
      s.detectAshlingShieldShatters();
      expect(shieldBreakSpy).not.toHaveBeenCalled();

      // 8. On the NEXT tick (no boss_phase_change), Boss non-hit backfire shield break DOES fire playEnemyShieldBreak(true)!
      audioCtx.currentTime += 0.3;
      shieldBreakSpy.mockClear();
      boss.shield = 150;
      s.sim.ashers = [boss];
      s.capturePreStepAsherSnapshots();
      boss.shield = 0;
      s.consumeSimEvents([]); // Clears bossPhaseChangedIds even on empty batch
      expect(s.bossPhaseChangedCount).toBe(0);
      expect(s.hasBossPhaseChangedId(900)).toBe(false);
      s.detectAshlingShieldShatters();
      expect(shieldBreakSpy).toHaveBeenCalledTimes(1);
      expect(shieldBreakSpy).toHaveBeenCalledWith(true);

      // 9. Shielded enemy breaching defense line (removed without hit/kill) -> ZERO false shield-break audio
      audioCtx.currentTime += 0.3;
      shieldBreakSpy.mockClear();
      const breachingAegis = makeAsher(806, 'slag-aegis', { shield: 80, maxShield: 80, y: DEFENSE_LINE_Y - 1 });
      s.sim.ashers = [breachingAegis];
      s.capturePreStepAsherSnapshots();
      s.sim.ashers = [];
      s.consumeSimEvents([
        {
          type: 'turret_hit',
          tick: 30,
          targetId: 806,
          damage: 10,
          remainingHp: 90,
          sourceX: 270,
          sourceY: DEFENSE_LINE_Y,
          attackKind: 'breach',
        },
      ]);
      s.detectAshlingShieldShatters();
      expect(shieldBreakSpy).not.toHaveBeenCalled();

      // 10. Dynamic growth > 64 shielded entities + lifecycle resets
      const manyShielded: Asher[] = [];
      for (let i = 0; i < 70; i += 1) {
        manyShielded.push(makeAsher(1000 + i, 'slag-carapace', { shield: 50, maxShield: 50 }));
      }
      s.sim.ashers = manyShielded;
      s.capturePreStepAsherSnapshots();
      expect(s.preShieldedEntityCount).toBe(70);
      expect(s.preShieldedEntityIds.length).toBeGreaterThanOrEqual(70);
      expect(s.preShieldedEntityIsBoss.length).toBeGreaterThanOrEqual(70);
      expect(s.preShieldedEntityShield?.length).toBeGreaterThanOrEqual(70);
      expect(s.preShieldedEntityBypassHit?.length).toBeGreaterThanOrEqual(70);

      s.enterUpgradePhase();
      expect(s.preShieldedEntityCount).toBe(0);
      expect(s.bossPhaseChangedCount).toBe(0);

      s.sim.phase = 'combat';
      s.sim.ashers = [makeAsher(1101, 'slag-carapace', { shield: 50, maxShield: 50 })];
      s.capturePreStepAsherSnapshots();
      expect(s.preShieldedEntityCount).toBe(1);
      s.freezeEndPhaseVisuals('defeat');
      expect(s.preShieldedEntityCount).toBe(0);

      s.sim.phase = 'combat';
      s.sim.ashers = [makeAsher(1102, 'slag-carapace', { shield: 50, maxShield: 50 })];
      s.capturePreStepAsherSnapshots();
      expect(s.preShieldedEntityCount).toBe(1);
      s.startNewRun(9876);
      expect(s.preShieldedEntityCount).toBe(0);
    } finally {
      s.events.emit('shutdown');
      expect(s.preShieldedEntityCount).toBe(0);
    }
  });

  // ── 6. AshtideScene turret_hit variant layering (self_burn, boss_melee, boss_barrage, breach) ──

  it('routes AshtideScene turret_hit hull impacts to self_burn / boss_melee / boss_barrage / breach without double-firing or firing on zero-damage deflects', () => {
    const { s, audioCtx, engine } = createWiredScene(0x11a09);
    const turretHitSpy = vi.spyOn(engine, 'playTurretHit');
    const barrierSpy = vi.spyOn(engine, 'playBarrierDeflect');

    try {
      const boss = makeAsher(950, 'tidebringer-ironspine', {
        isBoss: true,
        archetype: 'warden',
        x: 270,
        y: DEFENSE_LINE_Y,
        radius: 44,
        hp: 1000,
        maxHp: 1000,
      });

      // 1. Self-burn (damage > 0) -> playTurretHit('self_burn') ONCE (+1 voice)
      const beforeSelf = engine.getTelemetry().playedCount;
      s.sim.ashers = [boss];
      s.capturePreStepAsherSnapshots();
      s.consumeSimEvents([
        {
          type: 'turret_hit',
          tick: 10,
          targetId: -1,
          damage: 3,
          remainingHp: 97,
          sourceX: 270,
          sourceY: DEFENSE_LINE_Y,
          isSelfBurn: true,
        },
      ]);
      expect(turretHitSpy).toHaveBeenCalledTimes(1);
      expect(turretHitSpy).toHaveBeenCalledWith('self_burn');
      expect(engine.getTelemetry().playedCount - beforeSelf).toBe(1);

      // 2. Self-burn (damage === 0) -> 0 audio
      audioCtx.triggerAllEnded();
      audioCtx.currentTime += 0.4;
      turretHitSpy.mockClear();
      barrierSpy.mockClear();
      s.consumeSimEvents([
        {
          type: 'turret_hit',
          tick: 11,
          targetId: -1,
          damage: 0,
          remainingHp: 97,
          sourceX: 270,
          sourceY: DEFENSE_LINE_Y,
          isSelfBurn: true,
        },
      ]);
      expect(turretHitSpy).not.toHaveBeenCalled();
      expect(barrierSpy).not.toHaveBeenCalled();

      // 3. Boss melee (damage > 0) -> playTurretHit('boss_melee') ONCE (+1 voice)
      audioCtx.triggerAllEnded();
      audioCtx.currentTime += 0.4;
      turretHitSpy.mockClear();
      const beforeMelee = engine.getTelemetry().playedCount;
      s.consumeSimEvents([
        {
          type: 'turret_hit',
          tick: 12,
          targetId: boss.id,
          damage: 24,
          remainingHp: 73,
          sourceX: 270,
          sourceY: DEFENSE_LINE_Y,
          attackKind: 'melee',
        },
      ]);
      expect(turretHitSpy).toHaveBeenCalledTimes(1);
      expect(turretHitSpy).toHaveBeenCalledWith('boss_melee');
      expect(engine.getTelemetry().playedCount - beforeMelee).toBe(1);

      // 4. Boss melee (damage === 0 -> barrier deflect) -> 0 playTurretHit, 1 playBarrierDeflect
      audioCtx.triggerAllEnded();
      audioCtx.currentTime += 0.4;
      turretHitSpy.mockClear();
      barrierSpy.mockClear();
      s.consumeSimEvents([
        {
          type: 'turret_hit',
          tick: 13,
          targetId: boss.id,
          damage: 0,
          remainingHp: 73,
          sourceX: 270,
          sourceY: DEFENSE_LINE_Y,
          attackKind: 'melee',
        },
      ]);
      expect(turretHitSpy).not.toHaveBeenCalled();
      expect(barrierSpy).toHaveBeenCalledTimes(1);

      // 5. Boss barrage (damage > 0) -> playTurretHit('boss_barrage') ONCE (+1 voice)
      audioCtx.triggerAllEnded();
      audioCtx.currentTime += 0.4;
      turretHitSpy.mockClear();
      barrierSpy.mockClear();
      const beforeBarrage = engine.getTelemetry().playedCount;
      boss.y = 320;
      s.consumeSimEvents([
        {
          type: 'turret_hit',
          tick: 14,
          targetId: boss.id,
          damage: 10,
          remainingHp: 63,
          sourceX: 270,
          sourceY: 320,
          attackKind: 'barrage',
        },
      ]);
      expect(turretHitSpy).toHaveBeenCalledTimes(1);
      expect(turretHitSpy).toHaveBeenCalledWith('boss_barrage');
      expect(engine.getTelemetry().playedCount - beforeBarrage).toBe(1);

      // 6. Boss barrage (damage === 0 -> barrier deflect) -> 0 playTurretHit, 1 playBarrierDeflect
      audioCtx.triggerAllEnded();
      audioCtx.currentTime += 0.4;
      turretHitSpy.mockClear();
      barrierSpy.mockClear();
      s.consumeSimEvents([
        {
          type: 'turret_hit',
          tick: 15,
          targetId: boss.id,
          damage: 0,
          remainingHp: 63,
          sourceX: 270,
          sourceY: 320,
          attackKind: 'barrage',
        },
      ]);
      expect(turretHitSpy).not.toHaveBeenCalled();
      expect(barrierSpy).toHaveBeenCalledTimes(1);

      // 7. Normal breach (damage > 0) -> legacy playTurretHit(undefined) ONCE (+1 voice)
      audioCtx.triggerAllEnded();
      audioCtx.currentTime += 0.4;
      turretHitSpy.mockClear();
      barrierSpy.mockClear();
      const beforeBreach = engine.getTelemetry().playedCount;
      const dragger = makeAsher(951, 'ash-dragger', { y: DEFENSE_LINE_Y - 1 });
      s.sim.ashers = [dragger];
      s.capturePreStepAsherSnapshots();
      s.sim.ashers = [];
      s.consumeSimEvents([
        {
          type: 'turret_hit',
          tick: 16,
          targetId: dragger.id,
          damage: 6,
          remainingHp: 57,
          sourceX: 270,
          sourceY: DEFENSE_LINE_Y,
          attackKind: 'breach',
        },
      ]);
      expect(turretHitSpy).toHaveBeenCalledTimes(1);
      expect(turretHitSpy).toHaveBeenCalledWith(undefined);
      expect(engine.getTelemetry().playedCount - beforeBreach).toBe(1);
    } finally {
      s.events.emit('shutdown');
    }
  });

  // ── 7. Red-Team R1 Regressions (Real stepSim / scene.update integration + cross-variant throttle + boundary guards) ──

  it('[R1 P1-1A] real stepSim()/scene.update(): #31 Casing Bypass lethal hit on slag-aegis leaving shield > 0 MUST NOT fire playEnemyShieldBreak', () => {
    const { scene, s, engine } = createWiredScene(0x1101a);
    const shieldBreakSpy = vi.spyOn(engine, 'playEnemyShieldBreak');

    try {
      s.sim.tide = 6;
      expect(applyUpgradeCard(s.sim, 'ballistics-casing-bypass')).toBe(true);
      s.sim.tideState.pendingSpawns = [];
      const aegis = makeAsher(1401, 'slag-aegis', {
        archetype: 'armored',
        x: TURRET_X,
        y: 340,
        radius: 20,
        hp: 42,
        maxHp: 42,
        shield: 155,
        maxShield: 155,
        shieldDamageReduction: 0.78,
        shieldBlocksPierce: true,
        armor: 0,
        hardness: 0.95,
        speed: 0,
        vy: 0,
      });
      const keeper = makeAsher(1402, 'ash-dragger', {
        x: TURRET_X + 120,
        y: 260,
        hp: 200,
        maxHp: 200,
        speed: 0,
        vy: 0,
      });
      s.sim.ashers = [aegis, keeper];
      s.sim.projectiles = [
        makeDirectProjectile(9001, TURRET_X, 340, {
          damage: 80,
          baseDamage: 80,
          isHighThrottleShot: true,
        }),
      ];

      // Run a real scene.update() frame (capturePreStepAsherSnapshots -> stepSim -> consumeSimEvents -> detectAshlingShieldShatters)
      scene.update(16, FIXED_DT_MS);

      // slag-aegis was killed through its unbroken shield by #31 Casing Bypass (~44 HP bypass >= 42 HP, ~8 shield dmg << 155 shield)
      expect(s.sim.ashers.some((a) => a.id === aegis.id)).toBe(false);
      expect(shieldBreakSpy).not.toHaveBeenCalled();

      // Verify the exact sim event shape directly via stepSim() as well
      const aegis2 = makeAsher(1403, 'slag-aegis', {
        archetype: 'armored',
        x: TURRET_X,
        y: 340,
        radius: 20,
        hp: 42,
        maxHp: 42,
        shield: 155,
        maxShield: 155,
        shieldDamageReduction: 0.78,
        shieldBlocksPierce: true,
        armor: 0,
        hardness: 0.95,
        speed: 0,
        vy: 0,
      });
      s.sim.ashers = [aegis2, keeper];
      s.sim.projectiles = [
        makeDirectProjectile(9002, TURRET_X, 340, {
          damage: 80,
          baseDamage: 80,
          isHighThrottleShot: true,
        }),
      ];
      s.capturePreStepAsherSnapshots();
      const events = stepSim(s.sim, { aimX: TURRET_X, aimY: 340, holdFire: false });
      const hitEv = events.find((e) => e.type === 'hit' && e.targetId === aegis2.id);
      const killEv = events.find((e) => e.type === 'kill' && e.targetId === aegis2.id);
      expect(hitEv).toBeDefined();
      expect(hitEv && hitEv.type === 'hit' ? hitEv.bypassedShield : false).toBe(true);
      expect(hitEv && hitEv.type === 'hit' ? hitEv.shieldDamage : 0).toBeGreaterThan(0);
      expect(hitEv && hitEv.type === 'hit' ? hitEv.shieldDamage : 999).toBeLessThan(aegis2.maxShield * 0.3);
      expect(killEv).toBeDefined();
      s.consumeSimEvents(events);
      s.detectAshlingShieldShatters();
      expect(shieldBreakSpy).not.toHaveBeenCalled();
    } finally {
      s.events.emit('shutdown');
    }
  });

  it('[R1 P1-1B] real stepSim()/scene.update(): mixed-hit tidebringer-ironspine P1->P2 phase transition (non-bypass chip + #31 bypass crossing threshold) MUST NOT fire playEnemyShieldBreak(true)', () => {
    const { scene, s, engine } = createWiredScene(0x1101b);
    const shieldBreakSpy = vi.spyOn(engine, 'playEnemyShieldBreak');

    try {
      s.sim.tide = 4;
      expect(applyUpgradeCard(s.sim, 'ballistics-casing-bypass')).toBe(true);
      s.sim.tideState.pendingSpawns = [];
      const ironspine = makeAsher(1501, 'tidebringer-ironspine', {
        tidebringerId: 'tidebringer-ironspine',
        isBoss: true,
        archetype: 'warden',
        formIndex: 1,
        entranceComplete: true,
        x: TURRET_X,
        y: 300,
        radius: 44,
        hp: 365,
        maxHp: 560,
        shield: 80,
        maxShield: 157,
        armor: 0,
        hardness: 0.85,
        speed: 0,
        vy: 0,
      });
      s.sim.ashers = [ironspine];
      // Same-tick mixed projectiles: Hit #1 (non-bypass chip, 12 shield dmg) + Hit #2 (#31 bypass, ~8 shield dmg + ~10 HP dmg crossing P2 gate 364 where shieldGrantRatio === 0)
      s.sim.projectiles = [
        makeDirectProjectile(9101, TURRET_X, 300, {
          damage: 12,
          baseDamage: 12,
          isHighThrottleShot: false,
        }),
        makeDirectProjectile(9102, TURRET_X, 300, {
          damage: 18,
          baseDamage: 18,
          isHighThrottleShot: true,
        }),
      ];

      scene.update(16, FIXED_DT_MS);

      expect(ironspine.formIndex).toBe(2);
      expect(ironspine.shield).toBe(0);
      expect(shieldBreakSpy).not.toHaveBeenCalled();
    } finally {
      s.events.emit('shutdown');
    }
  });

  it('[R1 P1-1C] real stepSim()/scene.update(): same-tick genuine Boss shield break + phase transition granting NEW shield MUST fire playEnemyShieldBreak(true) once, while bypass transition + P2 chip stays silent', () => {
    const { scene, s, engine } = createWiredScene(0x1101c);
    const shieldBreakSpy = vi.spyOn(engine, 'playEnemyShieldBreak');

    try {
      s.sim.tide = 8;
      s.sim.tideState.pendingSpawns = [];
      // Veilcaster P1->P2 threshold is 0.65 * 950 = 617.5; P2 grants 0.10 * 950 = 95 NEW shield
      const veilcaster = makeAsher(1601, 'tidebringer-veilcaster', {
        tidebringerId: 'tidebringer-veilcaster',
        isBoss: true,
        archetype: 'warden',
        formIndex: 1,
        entranceComplete: true,
        x: TURRET_X,
        y: 300,
        radius: 44,
        hp: 625,
        maxHp: 950,
        shield: 20,
        maxShield: 152,
        armor: 0,
        hardness: 0.7,
        speed: 0,
        vy: 0,
      });
      s.sim.ashers = [veilcaster];
      // Single normal hit: 20 shieldDamage genuinely shatters P1 shield + 25 overflow HP crosses P2 threshold -> grants 95 new shield post-step!
      s.sim.projectiles = [
        makeDirectProjectile(9201, TURRET_X, 300, {
          damage: 45,
          baseDamage: 45,
        }),
      ];

      scene.update(16, FIXED_DT_MS);

      expect(veilcaster.formIndex).toBe(2);
      expect(veilcaster.shield).toBeGreaterThan(0);
      expect(shieldBreakSpy).toHaveBeenCalledTimes(1);
      expect(shieldBreakSpy).toHaveBeenCalledWith(true);

      // Bonus regression A (real scene.update()): #31 bypass triggers P2->P3 WITHOUT breaking P2 shield;
      // P3 invulnerability (phaseTransitionTicks > 0) protects the newly granted 76 shield from same-tick Hit #2 -> ZERO false shield break!
      const wired2 = createWiredScene(0x1101d);
      const shieldBreakSpy2 = vi.spyOn(wired2.engine, 'playEnemyShieldBreak');
      try {
        wired2.s.sim.tide = 8;
        wired2.s.sim.tideState.pendingSpawns = [];
        expect(applyUpgradeCard(wired2.s.sim, 'ballistics-casing-bypass')).toBe(true);
        const veilcaster2 = makeAsher(1602, 'tidebringer-veilcaster', {
          tidebringerId: 'tidebringer-veilcaster',
          isBoss: true,
          archetype: 'warden',
          formIndex: 2,
          entranceComplete: true,
          x: TURRET_X,
          y: 300,
          radius: 44,
          hp: 306, // P3 threshold = 0.32 * 950 = 304; P3 grants 0.08 * 950 = 76 new shield
          maxHp: 950,
          shield: 50,
          maxShield: 95,
          armor: 0,
          hardness: 0.7,
          speed: 0,
          vy: 0,
        });
        wired2.s.sim.ashers = [veilcaster2];
        wired2.s.sim.projectiles = [
          // Hit #1 (#31 bypass): ~9 shield dmg (41 unbroken P2 shield left) + ~11 HP dmg -> crosses P3 threshold, replacing shield with 76 & granting phaseTransitionTicks > 0
          makeDirectProjectile(9202, TURRET_X, 300, {
            damage: 20,
            baseDamage: 20,
            isHighThrottleShot: true,
          }),
          // Hit #2 (same tick, non-bypass): blocked by P3 phase-transition invulnerability window
          makeDirectProjectile(9203, TURRET_X, 300, {
            damage: 45,
            baseDamage: 45,
            isHighThrottleShot: false,
          }),
        ];

        wired2.scene.update(16, FIXED_DT_MS);

        expect(veilcaster2.formIndex).toBe(3);
        expect(veilcaster2.phaseTransitionTicks).toBeGreaterThan(0);
        expect(veilcaster2.shield).toBe(76);
        expect(shieldBreakSpy2).not.toHaveBeenCalled();

        // Bonus regression B (direct consumeSimEvents batch): proves case 'boss_phase_change' removes targetId from preShieldedEntityIds;
        // without that removal, Hit #1 (9) + Hit #2 (45) = 54 >= 50 would falsely fire playEnemyShieldBreak(true)!
        shieldBreakSpy2.mockClear();
        wired2.s.preShieldedEntityCount = 0;
        wired2.s.recordPreShieldedEntity(1602, true, 50);
        wired2.s.consumeSimEvents([
          {
            type: 'hit',
            tick: 70,
            targetId: 1602,
            x: TURRET_X,
            y: 300,
            damage: 20,
            isCrit: false,
            shieldDamage: 9,
            hpDamage: 11,
            armorMitigated: 0,
            hardness: 0.7,
            piercedCount: 0,
            angle: -Math.PI / 2,
            flashMs: 65,
            bypassedShield: true,
          },
          {
            type: 'boss_phase_change',
            tick: 70,
            targetId: 1602,
            kind: 'tidebringer-veilcaster',
            name: '幕影执潮者',
            fromForm: 2,
            toForm: 3,
            phaseName: '幽幕终潮',
            shieldGranted: 76,
          },
          {
            type: 'hit',
            tick: 70,
            targetId: 1602,
            x: TURRET_X,
            y: 300,
            damage: 45,
            isCrit: false,
            shieldDamage: 45,
            hpDamage: 0,
            armorMitigated: 0,
            hardness: 0.7,
            piercedCount: 0,
            angle: -Math.PI / 2,
            flashMs: 65,
            bypassedShield: false,
          },
        ]);
        wired2.s.detectAshlingShieldShatters();
        expect(shieldBreakSpy2).not.toHaveBeenCalled();
      } finally {
        wired2.s.events.emit('shutdown');
      }
    } finally {
      s.events.emit('shutdown');
    }
  });

  it('[P1-3A] real stepSim()/scene.update(): BurnZone DoT pre-chip + same-tick non-bypass Boss shield break with phase transition fires playEnemyShieldBreak(true)', () => {
    // BurnZone DoT strips 10 shield (50 -> 40) silently, then same-tick non-bypass projectile breaks shield (shieldDamage=40, hpDamage=15) & triggers P1->P2 (shield=95)
    const wiredA = createWiredScene(0x1103a);
    const shieldBreakSpyA = vi.spyOn(wiredA.engine, 'playEnemyShieldBreak');
    try {
      wiredA.s.sim.tide = 8;
      wiredA.s.sim.tideState.pendingSpawns = [];
      const veilcaster = makeAsher(1610, 'tidebringer-veilcaster', {
        tidebringerId: 'tidebringer-veilcaster',
        isBoss: true,
        archetype: 'warden',
        formIndex: 1,
        entranceComplete: true,
        x: TURRET_X,
        y: 300,
        radius: 44,
        hp: 625, // P1->P2 threshold = 0.65 * 950 = 617.5; P2 grants 95 new shield
        maxHp: 950,
        shield: 50,
        maxShield: 152,
        armor: 0,
        hardness: 0.7,
        speed: 0,
        vy: 0,
      });
      wiredA.s.sim.ashers = [veilcaster];
      wiredA.s.sim.burnZones = [
        {
          id: 7001,
          x: TURRET_X,
          y: 300,
          radius: 90,
          dps: 600, // 600 * (1/60) = 10 silent DoT shield damage -> shield drops 50 -> 40
          remainingTicks: 30,
          maxTicks: 30,
        },
      ];
      wiredA.s.sim.projectiles = [
        makeDirectProjectile(9301, TURRET_X, 300, {
          damage: 55, // 40 breaks remaining shield + 15 overflow HP crosses P1->P2 gate (625 - 15 = 610 <= 617.5)
          baseDamage: 55,
        }),
      ];

      wiredA.scene.update(16, FIXED_DT_MS);

      expect(veilcaster.formIndex).toBe(2);
      expect(veilcaster.shield).toBe(95);
      expect(shieldBreakSpyA).toHaveBeenCalledTimes(1);
      expect(shieldBreakSpyA).toHaveBeenCalledWith(true);
    } finally {
      wiredA.s.events.emit('shutdown');
    }
  });

  it('[P1-3B] real stepSim()/scene.update(): multi-boss phase change on Boss #1 never suppresses genuine BurnZone DoT shield break on Boss #2 in the same tick', () => {
    // Multi-boss same tick: Boss #1 transitions P1->P2 via #31 bypass (unbroken shield cleared by phase gate),
    // while Boss #2 loses its entire shield silently to BurnZone DoT -> Boss #2's playEnemyShieldBreak(true) MUST still fire!
    const wiredB = createWiredScene(0x1103b);
    const shieldBreakSpyB = vi.spyOn(wiredB.engine, 'playEnemyShieldBreak');
    try {
      wiredB.s.sim.tide = 8;
      wiredB.s.sim.tideState.pendingSpawns = [];
      expect(applyUpgradeCard(wiredB.s.sim, 'ballistics-casing-bypass')).toBe(true);
      const boss1 = makeAsher(1611, 'tidebringer-ironspine', {
        tidebringerId: 'tidebringer-ironspine',
        isBoss: true,
        archetype: 'warden',
        formIndex: 1,
        entranceComplete: true,
        x: TURRET_X,
        y: 300,
        radius: 44,
        hp: 365, // P1->P2 gate at 0.65 * 560 = 364; shieldGrantRatio = 0
        maxHp: 560,
        shield: 80,
        maxShield: 157,
        armor: 0,
        hardness: 0.85,
        speed: 0,
        vy: 0,
      });
      const boss2 = makeAsher(1612, 'tidebringer-veilcaster', {
        tidebringerId: 'tidebringer-veilcaster',
        isBoss: true,
        archetype: 'warden',
        formIndex: 1,
        entranceComplete: true,
        x: TURRET_X + 160,
        y: 300,
        radius: 44,
        hp: 900, // Well above P1->P2 gate (617.5)
        maxHp: 950,
        shield: 5, // BurnZone DoT strips all 5 shield silently without emitting a 'hit' event
        maxShield: 152,
        armor: 0,
        hardness: 0.7,
        speed: 0,
        vy: 0,
      });
      wiredB.s.sim.ashers = [boss1, boss2];
      wiredB.s.sim.burnZones = [
        {
          id: 7002,
          x: TURRET_X + 160,
          y: 300,
          radius: 70,
          dps: 600, // 10 DoT damage -> shatters Boss #2's 5 shield + 5 HP
          remainingTicks: 30,
          maxTicks: 30,
        },
      ];
      wiredB.s.sim.projectiles = [
        makeDirectProjectile(9302, TURRET_X, 300, {
          damage: 18,
          baseDamage: 18,
          isHighThrottleShot: true, // #31 bypass triggers Boss #1 P1->P2 without breaking Boss #1's 80 shield
        }),
      ];

      wiredB.scene.update(16, FIXED_DT_MS);

      expect(boss1.formIndex).toBe(2);
      expect(boss1.shield).toBe(0);
      expect(boss2.formIndex).toBe(1);
      expect(boss2.shield).toBe(0);
      expect(shieldBreakSpyB).toHaveBeenCalledTimes(1);
      expect(shieldBreakSpyB).toHaveBeenCalledWith(true);
      expect(wiredB.s.hasBossPhaseChangedId(1611)).toBe(true);
      expect(wiredB.s.hasBossPhaseChangedId(1612)).toBe(false);
    } finally {
      wiredB.s.events.emit('shutdown');
    }
  });

  it('[R1 P1-2] playTurretHit(variant) uses per-variant throttle keys so mixed same-tick / <120ms causes never starve each other while same-variant duplicates remain throttled', () => {
    const { s, audioCtx, engine } = createWiredScene(0x1102a);
    try {
      // 1. Direct same-tick (0ms delta) mixed variants: self_burn + boss_melee -> BOTH play
      audioCtx.currentTime = 5.0;
      expect(engine.playTurretHit('self_burn')).toBe(true);
      expect(engine.playTurretHit('boss_melee')).toBe(true);

      // 2. Adjacent-tick (<120ms, +50ms) mixed variants: breach + boss_barrage -> BOTH play
      audioCtx.currentTime = 5.05;
      expect(engine.playTurretHit(undefined)).toBe(true);
      expect(engine.playTurretHit('boss_barrage')).toBe(true);

      // 3. Same-variant duplicates within <120ms (+50ms later) MUST remain throttled
      audioCtx.currentTime = 5.1;
      expect(engine.playTurretHit('self_burn')).toBe(false);
      expect(engine.playTurretHit('boss_melee')).toBe(false);
      expect(engine.playTurretHit(undefined)).toBe(false);
      expect(engine.playTurretHit('breach')).toBe(false);
      expect(engine.playTurretHit('boss_barrage')).toBe(false);

      // 4. After >= 120ms cooldown expires, all 4 variants play again
      audioCtx.currentTime = 5.25;
      expect(engine.playTurretHit('self_burn')).toBe(true);
      expect(engine.playTurretHit('boss_melee')).toBe(true);
      expect(engine.playTurretHit('breach')).toBe(true);
      expect(engine.playTurretHit('boss_barrage')).toBe(true);

      // 5. Through AshtideScene.consumeSimEvents(): same-tick mixed turret_hit batches synthesize BOTH voices
      audioCtx.triggerAllEnded();
      audioCtx.currentTime = 6.0;
      const boss = makeAsher(1701, 'tidebringer-ironspine', {
        isBoss: true,
        archetype: 'warden',
        x: TURRET_X,
        y: DEFENSE_LINE_Y,
        radius: 44,
        hp: 900,
        maxHp: 1000,
      });
      const dragger = makeAsher(1702, 'ash-dragger', {
        x: TURRET_X,
        y: DEFENSE_LINE_Y - 1,
      });
      s.sim.ashers = [boss, dragger];
      s.capturePreStepAsherSnapshots();
      const beforeSelfAndMelee = engine.getTelemetry().playedCount;
      s.consumeSimEvents([
        {
          type: 'turret_hit',
          tick: 100,
          targetId: -1,
          damage: 3,
          remainingHp: 97,
          sourceX: TURRET_X,
          sourceY: DEFENSE_LINE_Y,
          isSelfBurn: true,
        },
        {
          type: 'turret_hit',
          tick: 100,
          targetId: boss.id,
          damage: 20,
          remainingHp: 77,
          sourceX: TURRET_X,
          sourceY: DEFENSE_LINE_Y,
          attackKind: 'melee',
        },
      ]);
      expect(engine.getTelemetry().playedCount - beforeSelfAndMelee).toBe(2);

      // Adjacent-tick (+50ms < 120ms): breach + boss_barrage -> BOTH synthesize (+2 voices)
      audioCtx.currentTime = 6.05;
      s.sim.ashers = [boss];
      const beforeBreachAndBarrage = engine.getTelemetry().playedCount;
      s.consumeSimEvents([
        {
          type: 'turret_hit',
          tick: 103,
          targetId: dragger.id,
          damage: 6,
          remainingHp: 71,
          sourceX: TURRET_X,
          sourceY: DEFENSE_LINE_Y,
          attackKind: 'breach',
        },
        {
          type: 'turret_hit',
          tick: 103,
          targetId: boss.id,
          damage: 10,
          remainingHp: 61,
          sourceX: TURRET_X,
          sourceY: 320,
          attackKind: 'barrage',
        },
      ]);
      expect(engine.getTelemetry().playedCount - beforeBreachAndBarrage).toBe(2);
    } finally {
      s.events.emit('shutdown');
    }
  });

  it('[R1 P2-5 / P1-1] non-Int32 entity IDs (non-finite, fractional, out-of-range) and non-finite shields never grow pouncedSkitterIds or preShieldedEntity typed arrays or spam pounce SFX', () => {
    const { s, engine } = createWiredScene(0x1105a);
    const pounceSpy = vi.spyOn(engine, 'playFlareSkitterPounce');
    try {
      const initialSkitterCap = s.pouncedSkitterIds.length;
      const initialShieldCap = s.preShieldedEntityIds.length;
      const initialBossPhaseCap = s.bossPhaseChangedIds.length;
      const badIds = [
        Number.NaN,
        Number.POSITIVE_INFINITY,
        Number.NEGATIVE_INFINITY,
        1.5,
        -0.5,
        2147483648,
        -2147483649,
      ];

      for (let i = 0; i < 200; i += 1) {
        const badId = badIds[i % badIds.length]!;
        s.recordPouncedSkitterId(badId);
        s.recordPreShieldedEntity(badId, i % 2 === 0, 50);
        s.recordBossPhaseChangedId(badId);
      }

      // Non-finite shields with valid IDs are also safely ignored
      s.recordPreShieldedEntity(2001, false, Number.NaN);
      s.recordPreShieldedEntity(2002, true, Number.POSITIVE_INFINITY);
      s.recordPreShieldedEntity(2003, false, -20);

      expect(s.pouncedSkitterCount).toBe(0);
      expect(s.pouncedSkitterIds.length).toBe(initialSkitterCap);
      expect(s.preShieldedEntityCount).toBe(0);
      expect(s.preShieldedEntityIds.length).toBe(initialShieldCap);
      expect(s.bossPhaseChangedCount).toBe(0);
      expect(s.bossPhaseChangedIds.length).toBe(initialBossPhaseCap);
      for (const badId of badIds) {
        expect(s.hasBossPhaseChangedId(badId)).toBe(false);
      }

      // Verify bossPhaseChangedIds grows cleanly beyond initial capacity (8 -> 16) and deduplicates signed-Int32 boundaries
      const bossIdsToRecord = [2147483647, -2147483648, 3001, 3002, 3003, 3004, 3005, 3006, 3007, 3008];
      for (const bid of bossIdsToRecord) {
        s.recordBossPhaseChangedId(bid);
        s.recordBossPhaseChangedId(bid);
      }
      expect(s.bossPhaseChangedCount).toBe(bossIdsToRecord.length);
      expect(s.bossPhaseChangedIds.length).toBe(initialBossPhaseCap * 2);
      for (const bid of bossIdsToRecord) {
        expect(s.hasBossPhaseChangedId(bid)).toBe(true);
      }
      s.bossPhaseChangedCount = 0;

      // Also verify through detectFlareSkitterPounces / capturePreStepAsherSnapshots across ALL badIds
      const thresholdY = s.sim.world.defenseLineY - 170;
      s.sim.ashers = [
        ...badIds.map((badId) =>
          makeAsher(badId, 'flare-skitter', { y: thresholdY + 10, shield: 40, maxShield: 40 }),
        ),
        makeAsher(2004, 'slag-carapace', { shield: Number.POSITIVE_INFINITY, maxShield: 80 }),
      ];
      for (let i = 0; i < 100; i += 1) {
        s.capturePreStepAsherSnapshots();
        s.detectFlareSkitterPounces();
      }
      expect(s.pouncedSkitterCount).toBe(0);
      expect(s.pouncedSkitterIds.length).toBe(initialSkitterCap);
      expect(s.preShieldedEntityCount).toBe(0);
      expect(s.preShieldedEntityIds.length).toBe(initialShieldCap);
      expect(pounceSpy).not.toHaveBeenCalled();

      // Valid signed-Int32 boundary IDs still deduplicate cleanly and play pounce SFX once each
      s.sim.ashers = [
        makeAsher(2147483647, 'flare-skitter', { y: thresholdY + 10, shield: 40, maxShield: 40 }),
        makeAsher(-2147483648, 'flare-skitter', { y: thresholdY + 10, shield: 40, maxShield: 40 }),
      ];
      for (let i = 0; i < 10; i += 1) {
        s.capturePreStepAsherSnapshots();
        s.detectFlareSkitterPounces();
      }
      expect(s.pouncedSkitterCount).toBe(2);
      expect(s.preShieldedEntityCount).toBe(2);
      expect(pounceSpy).toHaveBeenCalledTimes(2);
    } finally {
      s.events.emit('shutdown');
    }
  });

  it('[R1 P2-4] keeps playOverheatMisfireClick() as the sole overheat click cue in AshtideScene while preserving legacy playOverheatLockedClick() API', () => {
    const sceneSrc = readFileSync(resolve(process.cwd(), 'src/game/AshtideScene.ts'), 'utf8');
    expect(sceneSrc).toContain('playOverheatMisfireClick(');
    expect(sceneSrc).not.toContain('playOverheatLockedClick(');

    const { snap } = captureIsolated((e) => e.playOverheatLockedClick(), 0x1104a);
    expect(snap.played).toBe(true);
  });

  it('[Cross-Audit P1-1] real stepSim()/scene.update(): fires playEnemyShieldBreak(true) once when BurnZone DoT finishes Boss shield and a same-tick non-bypass hit triggers P1->P2 shield refresh (shieldDamage === 0, hpDamage > 0)', () => {
    const wired = createWiredScene(0x1106a);
    const shieldBreakSpy = vi.spyOn(wired.engine, 'playEnemyShieldBreak');
    try {
      wired.s.sim.tide = 8;
      wired.s.sim.tideState.pendingSpawns = [];
      const veilcaster = makeAsher(1620, 'tidebringer-veilcaster', {
        tidebringerId: 'tidebringer-veilcaster',
        isBoss: true,
        archetype: 'warden',
        formIndex: 1,
        entranceComplete: true,
        x: TURRET_X,
        y: 300,
        radius: 44,
        hp: 625, // P1->P2 threshold = 0.65 * 950 = 617.5; P2 grants 95 fresh shield
        maxHp: 950,
        shield: 5, // BurnZone 600 dps * (1/60) = 10 drains all 5 shield + 5 HP silently (isDot: true)
        maxShield: 152,
        armor: 0,
        hardness: 0.7,
        speed: 0,
        vy: 0,
      });
      wired.s.sim.ashers = [veilcaster];
      wired.s.sim.burnZones = [
        {
          id: 7020,
          x: TURRET_X,
          y: 300,
          radius: 90,
          dps: 600,
          remainingTicks: 30,
          maxTicks: 30,
        },
      ];
      wired.s.sim.projectiles = [
        makeDirectProjectile(9320, TURRET_X, 300, {
          damage: 15, // Hits post-DoT (shield === 0), so hit event has shieldDamage: 0, hpDamage: 15, bypassedShield: undefined -> crosses P1->P2 (620 - 15 = 605 <= 617.5)
          baseDamage: 15,
        }),
      ];

      wired.scene.update(16, FIXED_DT_MS);

      expect(veilcaster.formIndex).toBe(2);
      expect(veilcaster.shield).toBe(95);
      expect(shieldBreakSpy).toHaveBeenCalledTimes(1);
      expect(shieldBreakSpy).toHaveBeenCalledWith(true);

      // Guard against false positive: a bypassedShield: true hit with shieldDamage === 0 must NOT fire shield break while shield remains intact
      shieldBreakSpy.mockClear();
      wired.s.sim.burnZones = [];
      wired.s.sim.projectiles = [];
      wired.s.capturePreStepAsherSnapshots();
      wired.s.consumeSimEvents([
        {
          type: 'hit',
          tick: wired.s.sim.tick + 1,
          targetId: veilcaster.id,
          x: veilcaster.x,
          y: veilcaster.y,
          damage: 20,
          hpDamage: 20,
          shieldDamage: 0,
          bypassedShield: true,
          armorMitigated: 0,
          hardness: 0.7,
          isCrit: false,
          piercedCount: 0,
          angle: 0,
          flashMs: 60,
        },
      ]);
      expect(shieldBreakSpy).not.toHaveBeenCalled();
    } finally {
      wired.s.events.emit('shutdown');
    }
  });

  it('[M5.1-B] AshtideScene syncs spatial road bounds on startNewRun() and pans direct battlefield combat cues (shield break, splitter, skitter pounce/detonate, spitter/heat-hex, boss melee/interrupt, barrier deflect) without panning self_burn', () => {
    const wired = createWiredScene(0x51b01);
    const boundsSpy = vi.spyOn(wired.engine, 'setSpatialBounds');
    const panXSpy = vi.spyOn(wired.engine, 'setNextVoicePanFromX');
    const shieldBreakSpy = vi.spyOn(wired.engine, 'playEnemyShieldBreak');
    const broodSpy = vi.spyOn(wired.engine, 'playCinderBroodSplit');
    const pounceSpy = vi.spyOn(wired.engine, 'playFlareSkitterPounce');
    const skitterDetSpy = vi.spyOn(wired.engine, 'playFlareSkitterDetonate');
    const spitterSpy = vi.spyOn(wired.engine, 'playSpitterAcidSpit');
    const deflectSpy = vi.spyOn(wired.engine, 'playBarrierDeflect');
    const turretHitSpy = vi.spyOn(wired.engine, 'playTurretHit');
    const bossAbilitySpy = vi.spyOn(wired.engine, 'playBossAbility');

    try {
      // 1. startNewRun() syncs exact sim.world road bounds into soundEngine
      wired.s.startNewRun(0x51b02);
      expect(boundsSpy).toHaveBeenCalledWith(
        wired.s.sim.world.roadLeft,
        wired.s.sim.world.roadRight,
      );

      // 2. Left-flank cinder-brood kill + shield break -> BOTH voices create StereoPannerNodes panning left (x = 72) in strict call order
      panXSpy.mockClear();
      shieldBreakSpy.mockClear();
      broodSpy.mockClear();
      wired.audioCtx.currentTime += 0.3;
      const pStart2 = wired.audioCtx.panners.length;
      wired.s.sim.ashers = [
        makeAsher(501, 'cinder-brood', {
          archetype: 'splitter',
          splitIntoId: 'ash-mite',
          splitCount: 2,
          x: 72,
          y: 340,
          shield: 40,
          maxShield: 40,
        }),
      ];
      wired.s.capturePreStepAsherSnapshots();
      wired.s.sim.ashers = [];
      wired.s.consumeSimEvents([
        {
          type: 'kill',
          tick: 10,
          targetId: 501,
          kind: 'cinder-brood',
          x: 72,
          y: 340,
          radius: 19,
          angle: -Math.PI / 2,
          overkillDamage: 5,
          isCrit: false,
          isBoss: false,
          isSplit: true,
          reward: 18,
        },
      ]);
      expect(shieldBreakSpy).toHaveBeenCalledTimes(1);
      expect(broodSpy).toHaveBeenCalledTimes(1);
      expect(panXSpy).toHaveBeenCalledWith(72);
      expect(panXSpy.mock.invocationCallOrder[0]!).toBeLessThan(
        shieldBreakSpy.mock.invocationCallOrder[0]!,
      );
      expect(panXSpy.mock.invocationCallOrder[1]!).toBeLessThan(
        broodSpy.mock.invocationCallOrder[0]!,
      );
      const pBatch2 = wired.audioCtx.panners.slice(pStart2);
      expect(pBatch2.length).toBeGreaterThanOrEqual(2);
      for (const p of pBatch2) {
        expect(p.pan.value).toBeLessThan(-0.5);
      }

      // 3. Right-flank flare-skitter pounce -> pan set BEFORE playFlareSkitterPounce, actual panner > +0.5
      panXSpy.mockClear();
      pounceSpy.mockClear();
      wired.audioCtx.currentTime += 0.3;
      const pStart3 = wired.audioCtx.panners.length;
      wired.s.sim.ashers = [
        makeAsher(502, 'flare-skitter', {
          x: 468,
          y: DEFENSE_LINE_Y - 120,
          selfDestructOnAttack: true,
          turretHeatOnHit: 18,
        }),
      ];
      wired.s.detectFlareSkitterPounces();
      expect(pounceSpy).toHaveBeenCalledTimes(1);
      expect(panXSpy).toHaveBeenCalledWith(468);
      expect(panXSpy.mock.invocationCallOrder[0]!).toBeLessThan(
        pounceSpy.mock.invocationCallOrder[0]!,
      );
      const pBatch3 = wired.audioCtx.panners.slice(pStart3);
      expect(pBatch3.length).toBe(1);
      expect(pBatch3[0]!.pan.value).toBeGreaterThan(0.5);

      // 4. Right-flank flare-skitter breach detonate + barrier deflect -> BOTH create right panners (> +0.5) in strict order
      panXSpy.mockClear();
      skitterDetSpy.mockClear();
      deflectSpy.mockClear();
      wired.audioCtx.currentTime += 0.3;
      const pStart4 = wired.audioCtx.panners.length;
      wired.s.capturePreStepAsherSnapshots();
      wired.s.sim.ashers = [];
      wired.s.consumeSimEvents([
        {
          type: 'turret_hit',
          tick: 12,
          targetId: 502,
          damage: 0,
          remainingHp: 100,
          sourceX: 468,
          sourceY: DEFENSE_LINE_Y,
          blockedByAegis: true,
        },
      ]);
      expect(skitterDetSpy).toHaveBeenCalledTimes(1);
      expect(deflectSpy).toHaveBeenCalledTimes(1);
      expect(panXSpy.mock.invocationCallOrder[0]!).toBeLessThan(
        skitterDetSpy.mock.invocationCallOrder[0]!,
      );
      expect(panXSpy.mock.invocationCallOrder[1]!).toBeLessThan(
        deflectSpy.mock.invocationCallOrder[0]!,
      );
      const pBatch4 = wired.audioCtx.panners.slice(pStart4);
      expect(pBatch4.length).toBe(2);
      expect(pBatch4[0]!.pan.value).toBeGreaterThan(0.5);
      expect(pBatch4[1]!.pan.value).toBeGreaterThan(0.5);

      // 5. Left-flank spitter acid spit -> pan set BEFORE playSpitterAcidSpit, actual panner < -0.5
      panXSpy.mockClear();
      spitterSpy.mockClear();
      wired.audioCtx.currentTime += 0.3;
      const pStart5 = wired.audioCtx.panners.length;
      wired.s.sim.ashers = [
        makeAsher(503, 'ember-spitter', {
          archetype: 'spitter',
          x: 84,
          y: 360,
        }),
      ];
      wired.s.capturePreStepAsherSnapshots();
      wired.s.consumeSimEvents([
        {
          type: 'turret_hit',
          tick: 14,
          targetId: 503,
          damage: 6,
          remainingHp: 94,
          sourceX: 84,
          sourceY: 360,
          attackKind: 'spit',
        },
      ]);
      expect(spitterSpy).toHaveBeenCalledTimes(1);
      expect(panXSpy.mock.invocationCallOrder[0]!).toBeLessThan(
        spitterSpy.mock.invocationCallOrder[0]!,
      );
      const pBatch5 = wired.audioCtx.panners.slice(pStart5);
      expect(pBatch5.length).toBe(1);
      expect(pBatch5[0]!.pan.value).toBeLessThan(-0.5);

      // 6. Boss melee strike on right (x = 450) -> actual panner > +0.5; self_burn stays centered (0 panners!)
      panXSpy.mockClear();
      turretHitSpy.mockClear();
      wired.audioCtx.currentTime += 0.3;
      const pStart6 = wired.audioCtx.panners.length;
      wired.s.sim.ashers = [
        makeAsher(504, 'tidebringer-ironspine', {
          isBoss: true,
          tidebringerId: 'tidebringer-ironspine',
          x: 450,
          y: DEFENSE_LINE_Y - 20,
        }),
      ];
      wired.s.capturePreStepAsherSnapshots();
      wired.s.consumeSimEvents([
        {
          type: 'turret_hit',
          tick: 16,
          targetId: 504,
          damage: 14,
          remainingHp: 80,
          sourceX: 450,
          sourceY: DEFENSE_LINE_Y,
          attackKind: 'melee',
        },
      ]);
      expect(turretHitSpy).toHaveBeenCalledWith('boss_melee');
      expect(panXSpy.mock.invocationCallOrder[0]!).toBeLessThan(
        turretHitSpy.mock.invocationCallOrder[0]!,
      );
      const pBatch6 = wired.audioCtx.panners.slice(pStart6);
      expect(pBatch6.length).toBe(1);
      expect(pBatch6[0]!.pan.value).toBeGreaterThan(0.5);

      panXSpy.mockClear();
      wired.audioCtx.currentTime += 0.3;
      const pStartSelfBurn = wired.audioCtx.panners.length;
      wired.s.consumeSimEvents([
        {
          type: 'turret_hit',
          tick: 17,
          targetId: -1,
          damage: 4,
          remainingHp: 76,
          sourceX: 60,
          sourceY: DEFENSE_LINE_Y,
          isSelfBurn: true,
        },
      ]);
      expect(turretHitSpy).toHaveBeenCalledWith('self_burn');
      expect(panXSpy).not.toHaveBeenCalled();
      expect(wired.audioCtx.panners.length).toBe(pStartSelfBurn);

      // 7. Boss charge_interrupt on left (x = 92) -> actual panner < -0.5 in strict order
      panXSpy.mockClear();
      bossAbilitySpy.mockClear();
      wired.audioCtx.currentTime += 0.3;
      const pStart7 = wired.audioCtx.panners.length;
      wired.s.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 18,
          targetId: 504,
          kind: 'tidebringer-ironspine',
          abilityKind: 'charge_interrupt',
          phase: 'trigger',
          x: 92,
          y: 260,
          value: 1,
        },
      ]);
      expect(bossAbilitySpy).toHaveBeenCalledWith('charge_interrupt', 'trigger');
      expect(panXSpy.mock.invocationCallOrder[0]!).toBeLessThan(
        bossAbilitySpy.mock.invocationCallOrder[0]!,
      );
      const pBatch7 = wired.audioCtx.panners.slice(pStart7);
      expect(pBatch7.length).toBe(1);
      expect(pBatch7[0]!.pan.value).toBeLessThan(-0.5);

      // 8. Custom spatial bounds shift measured panner.pan.value directly
      wired.engine.setSpatialBounds(0, 200);
      wired.audioCtx.currentTime += 0.3;
      const pStart8 = wired.audioCtx.panners.length;
      wired.s.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 19,
          targetId: 504,
          kind: 'tidebringer-ironspine',
          abilityKind: 'charge_interrupt',
          phase: 'trigger',
          x: 190,
          y: 260,
          value: 1,
        },
      ]);
      const pBatch8 = wired.audioCtx.panners.slice(pStart8);
      expect(pBatch8.length).toBe(1);
      expect(pBatch8[0]!.pan.value).toBeGreaterThan(0.5);
    } finally {
      wired.s.events.emit('shutdown');
    }
  });

  it('[M5.7-B] wires hull-damaging turret_hit events at <=30% HP to playBunkerCriticalAlert(hpRatio) without disturbing panned hits, Aegis blocks, or fatal run_end', () => {
    const wired = createWiredScene(0x57b01);
    const alertSpy = vi.spyOn(wired.engine, 'playBunkerCriticalAlert');
    const runEndSpy = vi.spyOn(wired.engine, 'playRunEnd');
    const turretHitSpy = vi.spyOn(wired.engine, 'playTurretHit');

    try {
      wired.s.sim.maxHp = 100;

      // 1. Healthy bunker (70/100 > 30%) taking hull damage -> silent (no critical alert)
      wired.s.sim.hp = 70;
      wired.s.consumeSimEvents([
        {
          type: 'turret_hit',
          tick: 10,
          targetId: 901,
          damage: 10,
          remainingHp: 70,
          sourceX: 270,
          sourceY: DEFENSE_LINE_Y,
          attackKind: 'breach',
        },
      ]);
      expect(alertSpy).not.toHaveBeenCalled();

      // 2. Aegis-blocked hit (damage = 0) while already at 24% HP -> NO critical alert
      wired.s.sim.hp = 24;
      wired.audioCtx.currentTime += 1.6;
      wired.s.consumeSimEvents([
        {
          type: 'turret_hit',
          tick: 11,
          targetId: 902,
          damage: 0,
          remainingHp: 24,
          sourceX: 270,
          sourceY: DEFENSE_LINE_Y,
          attackKind: 'breach',
          blockedByAegis: true,
        },
      ]);
      expect(alertSpy).not.toHaveBeenCalled();

      // 3. Hull-damaging breach at 26% HP -> Amber Critical alert fires ONCE (even with 2 breaches in same tick)
      wired.s.sim.hp = 26;
      wired.audioCtx.currentTime += 1.6;
      wired.s.consumeSimEvents([
        {
          type: 'turret_hit',
          tick: 12,
          targetId: 903,
          damage: 6,
          remainingHp: 26,
          sourceX: 270,
          sourceY: DEFENSE_LINE_Y,
          attackKind: 'breach',
        },
        {
          type: 'turret_hit',
          tick: 12,
          targetId: 904,
          damage: 6,
          remainingHp: 26,
          sourceX: 290,
          sourceY: DEFENSE_LINE_Y,
          attackKind: 'breach',
        },
      ]);
      expect(alertSpy).toHaveBeenCalledTimes(1);
      expect(alertSpy).toHaveBeenCalledWith(0.26);

      // 4. Boss melee on far left (x = 92) at 12% HP -> boss_melee keeps its left pan (< -0.4) AND Crimson alert fires centered afterward!
      alertSpy.mockClear();
      turretHitSpy.mockClear();
      wired.s.sim.hp = 12;
      wired.s.sim.ashers = [
        makeAsher(905, 'tidebringer-ironspine', { isBoss: true, x: 92, y: DEFENSE_LINE_Y }),
      ];
      wired.s.capturePreStepAsherSnapshots();
      wired.audioCtx.currentTime += 1.6;
      const pStart = wired.audioCtx.panners.length;
      wired.s.consumeSimEvents([
        {
          type: 'turret_hit',
          tick: 13,
          targetId: 905,
          damage: 14,
          remainingHp: 12,
          sourceX: 92,
          sourceY: DEFENSE_LINE_Y,
          attackKind: 'melee',
        },
      ]);
      expect(turretHitSpy).toHaveBeenCalledWith('boss_melee');
      expect(alertSpy).toHaveBeenCalledTimes(1);
      expect(alertSpy).toHaveBeenCalledWith(0.12);
      expect(turretHitSpy.mock.invocationCallOrder[0]!).toBeLessThan(
        alertSpy.mock.invocationCallOrder[0]!,
      );
      const newPanners = wired.audioCtx.panners.slice(pStart);
      expect(newPanners.length).toBe(1);
      expect(newPanners[0]!.pan.value).toBeLessThan(-0.4);

      // 5. Fatal hit with run_end('defeat') -> playRunEnd('defeat') owns death, NO critical alert
      alertSpy.mockClear();
      runEndSpy.mockClear();
      wired.s.sim.hp = 0;
      wired.s.sim.phase = 'defeat';
      wired.audioCtx.currentTime += 1.6;
      wired.s.consumeSimEvents([
        {
          type: 'turret_hit',
          tick: 14,
          targetId: 906,
          damage: 12,
          remainingHp: 0,
          sourceX: 270,
          sourceY: DEFENSE_LINE_Y,
          attackKind: 'breach',
        },
        {
          type: 'run_end',
          tick: 14,
          outcome: 'defeat',
          finalTide: 5,
          kills: 40,
          score: 500,
        },
      ]);
      expect(runEndSpy).toHaveBeenCalledWith('defeat');
      expect(alertSpy).not.toHaveBeenCalled();

      // 6. Armory open suppresses critical alert even on synthetic hull hit at 12% HP
      wired.s.sim.phase = 'combat';
      wired.s.sim.hp = 12;
      (wired.s as unknown as { armoryOpen: boolean }).armoryOpen = true;
      wired.audioCtx.currentTime += 1.6;
      wired.s.consumeSimEvents([
        {
          type: 'turret_hit',
          tick: 15,
          targetId: 907,
          damage: 5,
          remainingHp: 12,
          sourceX: 270,
          sourceY: DEFENSE_LINE_Y,
          attackKind: 'breach',
        },
      ]);
      expect(alertSpy).not.toHaveBeenCalled();

      // 7. [R5.10 Audit P1-2 & P2-4] Non-combat phases (upgrade, intermission, boss_intro, victory),
      //    turretShowcase open, maxHp === 0, and repeat run_end with runEndAudioPlayed === true MUST suppress alert;
      //    exact upper boundary hpRatio === 0.30 (30/100) in combat MUST fire!
      (wired.s as unknown as { armoryOpen: boolean }).armoryOpen = false;
      for (const nonCombatPhase of ['upgrade', 'intermission', 'boss_intro', 'victory'] as const) {
        wired.s.sim.phase = nonCombatPhase;
        wired.s.sim.hp = 15;
        wired.s.sim.maxHp = 100;
        wired.audioCtx.currentTime += 1.6;
        wired.s.consumeSimEvents([
          {
            type: 'turret_hit',
            tick: 16,
            targetId: 908,
            damage: 5,
            remainingHp: 15,
            sourceX: 270,
            sourceY: DEFENSE_LINE_Y,
            attackKind: 'breach',
          },
        ]);
        expect(alertSpy, `suppressed in phase=${nonCombatPhase}`).not.toHaveBeenCalled();
      }

      // turretShowcase open suppresses alert
      wired.s.sim.phase = 'combat';
      wired.s.sim.hp = 15;
      (wired.s as unknown as { turretShowcase: { open(id: string): void; close(): void } }).turretShowcase.open('ashrain');
      wired.audioCtx.currentTime += 1.6;
      wired.s.consumeSimEvents([
        {
          type: 'turret_hit',
          tick: 17,
          targetId: 909,
          damage: 5,
          remainingHp: 15,
          sourceX: 270,
          sourceY: DEFENSE_LINE_Y,
          attackKind: 'breach',
        },
      ]);
      expect(alertSpy).not.toHaveBeenCalled();
      (wired.s as unknown as { turretShowcase: { close(): void } }).turretShowcase.close();

      // maxHp === 0 safe guard
      wired.s.sim.maxHp = 0;
      wired.s.sim.hp = 10;
      wired.audioCtx.currentTime += 1.6;
      wired.s.consumeSimEvents([
        {
          type: 'turret_hit',
          tick: 18,
          targetId: 910,
          damage: 5,
          remainingHp: 10,
          sourceX: 270,
          sourceY: DEFENSE_LINE_Y,
          attackKind: 'breach',
        },
      ]);
      expect(alertSpy).not.toHaveBeenCalled();

      // Same-tick run_end when runEndAudioPlayed is ALREADY true MUST still suppress alert
      wired.s.sim.maxHp = 100;
      wired.s.sim.hp = 15;
      wired.audioCtx.currentTime += 1.6;
      wired.s.consumeSimEvents([
        {
          type: 'turret_hit',
          tick: 19,
          targetId: 911,
          damage: 5,
          remainingHp: 15,
          sourceX: 270,
          sourceY: DEFENSE_LINE_Y,
          attackKind: 'breach',
        },
        {
          type: 'run_end',
          tick: 19,
          outcome: 'defeat',
          finalTide: 5,
          kills: 40,
          score: 500,
        },
      ]);
      expect(alertSpy).not.toHaveBeenCalled();

      // Exact upper boundary hpRatio === 0.30 (30/100) in combat fires playBunkerCriticalAlert(0.3)
      wired.s.sim.phase = 'combat';
      wired.s.sim.maxHp = 100;
      wired.s.sim.hp = 30;
      wired.audioCtx.currentTime += 1.6;
      wired.s.consumeSimEvents([
        {
          type: 'turret_hit',
          tick: 20,
          targetId: 912,
          damage: 5,
          remainingHp: 30,
          sourceX: 270,
          sourceY: DEFENSE_LINE_Y,
          attackKind: 'breach',
        },
      ]);
      expect(alertSpy).toHaveBeenCalledTimes(1);
      expect(alertSpy).toHaveBeenCalledWith(0.3);
    } finally {
      wired.s.events.emit('shutdown');
    }
  });
});
