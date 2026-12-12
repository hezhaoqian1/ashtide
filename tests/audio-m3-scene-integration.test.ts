import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_AUDIO_SETTINGS,
  DEFAULT_MUSIC_VOLUME,
  MAX_MUSIC_VOICES,
  MUSIC_CATCHUP_CLAMP_SEC,
  MUSIC_LOOKAHEAD_SEC,
  ProceduralMusicEngine,
  ProceduralSoundEngine,
  normalizeAudioSettings,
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
  type MusicStateInput,
  type MusicTelemetrySnapshot,
  type OscillatorNodeLike,
} from '../src/audio/index.ts';
import type { Asher, SimState, TidebringerId } from '../src/sim/index.ts';

// ── Headless Phaser Mock (for AshtideScene M3 lifecycle integration tests) ──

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
      if (!set) {
        return;
      }
      for (const fn of [...set]) {
        fn(...args);
      }
    }
  }

  class StubKey extends Emitter {
    public isDown = false;
  }

  class StubGraphics {
    public clear(): this {
      return this;
    }
    public setDepth(): this {
      return this;
    }
    public setScrollFactor(): this {
      return this;
    }
    public fillStyle(): this {
      return this;
    }
    public lineStyle(): this {
      return this;
    }
    public fillRect(): this {
      return this;
    }
    public strokeRect(): this {
      return this;
    }
    public fillRoundedRect(): this {
      return this;
    }
    public strokeRoundedRect(): this {
      return this;
    }
    public fillTriangle(): this {
      return this;
    }
    public strokeTriangle(): this {
      return this;
    }
    public fillCircle(): this {
      return this;
    }
    public strokeCircle(): this {
      return this;
    }
    public fillEllipse(): this {
      return this;
    }
    public strokeEllipse(): this {
      return this;
    }
    public lineBetween(): this {
      return this;
    }
    public beginPath(): this {
      return this;
    }
    public moveTo(): this {
      return this;
    }
    public lineTo(): this {
      return this;
    }
    public arc(): this {
      return this;
    }
    public closePath(): this {
      return this;
    }
    public fillPath(): this {
      return this;
    }
    public strokePath(): this {
      return this;
    }
    public fillPoints(): this {
      return this;
    }
    public strokePoints(): this {
      return this;
    }
    public setScale(): this {
      return this;
    }
    public generateTexture(): this {
      return this;
    }
    public destroy(): void {}
  }

  class StubImage {
    public setOrigin(): this {
      return this;
    }
    public setDepth(): this {
      return this;
    }
    public setScrollFactor(): this {
      return this;
    }
    public destroy(): void {}
  }

  class StubText {
    public x = 0;
    public y = 0;
    public text = '';
    public visible = true;
    public alpha = 1;
    public width = 64;
    public height = 16;
    public readonly style: { color: string } = { color: '#ffffff' };

    public constructor(x: number, y: number, text: string, style?: { color?: string }) {
      this.x = x;
      this.y = y;
      this.text = text;
      if (style?.color) {
        this.style.color = style.color;
      }
    }

    public setOrigin(): this {
      return this;
    }
    public setDepth(): this {
      return this;
    }
    public setScrollFactor(): this {
      return this;
    }
    public setResolution(): this {
      return this;
    }
    public setWordWrapWidth(): this {
      return this;
    }
    public setVisible(v: boolean): this {
      this.visible = v;
      return this;
    }
    public setAlpha(a: number): this {
      this.alpha = a;
      return this;
    }
    public setText(t: string): this {
      this.text = t;
      return this;
    }
    public setColor(c: string): this {
      this.style.color = c;
      return this;
    }
    public setPosition(x: number, y: number): this {
      this.x = x;
      this.y = y;
      return this;
    }
    public setFontSize(): this {
      return this;
    }
    public setLineSpacing(): this {
      return this;
    }
    public setScale(): this {
      return this;
    }
    public setStroke(): this {
      return this;
    }
    public setRotation(): this {
      return this;
    }
    public setStyle(next?: { color?: string }): this {
      if (next?.color) {
        this.style.color = next.color;
      }
      return this;
    }
    public destroy(): void {}
  }

  class BaseScene {
    public readonly events = new Emitter();
    public readonly scale = Object.assign(new Emitter(), {
      displaySize: { width: 1280, height: 720 },
      parentSize: { width: 1280, height: 720 },
    });
    public readonly cameras = {
      main: {
        setBackgroundColor: () => {},
        setScroll: () => {},
        scrollX: 0,
        scrollY: 0,
      },
    };
    public readonly textures = {
      exists: () => true,
      remove: () => {},
    };
    public readonly make = {
      graphics: () => new StubGraphics(),
    };
    public readonly add = {
      image: () => new StubImage(),
      graphics: () => new StubGraphics(),
      text: (x: number, y: number, text: string) => new StubText(x, y, text),
    };
    public readonly input = Object.assign(new Emitter(), {
      mouse: { disableContextMenu: () => {} },
      keyboard: {
        addKey: () => new StubKey(),
        resetKeys: () => {},
      },
    });
    public readonly game = {
      canvas: {
        addEventListener: () => {},
        removeEventListener: () => {},
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 1280, height: 720 }),
      },
    };

    public constructor(_key: string) {}
    public update(_time: number, _delta: number): void {}
  }

  return { MockSceneBase: BaseScene };
});

vi.mock('phaser', () => ({
  default: {
    Scene: MockSceneBase,
    Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy', PAUSE: 'pause' } },
    Scale: { Events: { RESIZE: 'resize' } },
    Input: {
      Events: { GAME_OUT: 'gameout' },
      Keyboard: {
        KeyCodes: {
          SPACE: 32,
          R: 82,
          M: 77,
          V: 86,
          B: 66,
          H: 72,
          Q: 81,
          E: 69,
          ESC: 27,
          ENTER: 13,
          ONE: 49,
          TWO: 50,
          THREE: 51,
          FOUR: 52,
          FIVE: 53,
          SIX: 54,
          NUMPAD_ONE: 97,
          NUMPAD_TWO: 98,
          NUMPAD_THREE: 99,
          NUMPAD_FOUR: 100,
          NUMPAD_FIVE: 101,
          NUMPAD_SIX: 102,
        },
      },
    },
  },
}));

import { AshtideScene } from '../src/game/AshtideScene.ts';

// ── Instrumented Mock Web Audio Graph ───────────────────────────────────────

interface ParamOp {
  readonly op:
    | 'setValueAtTime'
    | 'linearRampToValueAtTime'
    | 'exponentialRampToValueAtTime'
    | 'cancelScheduledValues';
  readonly value: number;
  readonly time: number;
}

class MockAudioParam implements AudioParamLike {
  public value: number;
  public readonly ops: ParamOp[] = [];
  private lastScheduledTime: number | null = null;
  private lastScheduledValue: number;

  public constructor(initial = 0) {
    this.value = initial;
    this.lastScheduledValue = initial;
  }

  public setValueAtTime(value: number, startTime: number): this {
    if (!Number.isFinite(value) || !Number.isFinite(startTime) || startTime < 0) {
      throw new RangeError(`Invalid setValueAtTime(${value}, ${startTime})`);
    }
    this.ops.push({ op: 'setValueAtTime', value, time: startTime });
    this.value = value;
    this.lastScheduledTime = startTime;
    this.lastScheduledValue = value;
    return this;
  }

  public linearRampToValueAtTime(value: number, endTime: number): this {
    if (!Number.isFinite(value) || !Number.isFinite(endTime) || endTime < 0) {
      throw new RangeError(`Invalid linearRampToValueAtTime(${value}, ${endTime})`);
    }
    this.ops.push({ op: 'linearRampToValueAtTime', value, time: endTime });
    this.value = value;
    this.lastScheduledTime = endTime;
    this.lastScheduledValue = value;
    return this;
  }

  public exponentialRampToValueAtTime(value: number, endTime: number): this {
    if (!Number.isFinite(value) || !Number.isFinite(endTime) || endTime < 0) {
      throw new RangeError(`Invalid exponentialRampToValueAtTime(${value}, ${endTime})`);
    }
    if (value < 0.0001) {
      throw new RangeError(`exponentialRampToValueAtTime target must be >= 0.0001, got ${value}`);
    }
    if (this.lastScheduledValue <= 0) {
      throw new RangeError(
        `exponentialRampToValueAtTime start value must be > 0, got ${this.lastScheduledValue}`,
      );
    }
    if (this.lastScheduledTime !== null && endTime <= this.lastScheduledTime) {
      throw new RangeError(
        `exponentialRampToValueAtTime endTime (${endTime}) must be > lastScheduledTime (${this.lastScheduledTime})`,
      );
    }
    this.ops.push({ op: 'exponentialRampToValueAtTime', value, time: endTime });
    this.value = value;
    this.lastScheduledTime = endTime;
    this.lastScheduledValue = value;
    return this;
  }

  public cancelScheduledValues(cancelTime: number): this {
    if (!Number.isFinite(cancelTime) || cancelTime < 0) {
      throw new RangeError(`Invalid cancelScheduledValues(${cancelTime})`);
    }
    this.ops.push({ op: 'cancelScheduledValues', value: Number.NaN, time: cancelTime });
    this.lastScheduledTime = null;
    return this;
  }
}

class MockAudioNode implements AudioNodeLike {
  public readonly connections: AudioNodeLike[] = [];
  public disconnectCount = 0;

  public connect(destination: AudioNodeLike): AudioNodeLike {
    this.connections.push(destination);
    return destination;
  }

  public disconnect(): void {
    this.disconnectCount += 1;
  }
}

class MockGainNode extends MockAudioNode implements GainNodeLike {
  public readonly gain = new MockAudioParam(1);
}

class MockBiquadFilterNode extends MockAudioNode implements BiquadFilterNodeLike {
  public type: BiquadFilterType = 'lowpass';
  public readonly frequency = new MockAudioParam(350);
  public readonly Q = new MockAudioParam(1);
}

class MockDynamicsCompressorNode extends MockAudioNode implements DynamicsCompressorNodeLike {
  public readonly threshold = new MockAudioParam(-24);
  public readonly knee = new MockAudioParam(30);
  public readonly ratio = new MockAudioParam(12);
  public readonly attack = new MockAudioParam(0.003);
  public readonly release = new MockAudioParam(0.25);
}

class MockOscillatorNode extends MockAudioNode implements OscillatorNodeLike {
  public type: OscillatorType = 'sine';
  public readonly frequency = new MockAudioParam(440);
  public onended: AudioEndedHandler | null = null;
  public startCalls: number[] = [];
  public stopCalls: Array<number | undefined> = [];
  public ended = false;

  public start(when = 0): void {
    if (this.startCalls.length > 0) {
      throw new Error('OscillatorNode.start() called more than once');
    }
    if (!Number.isFinite(when) || when < 0) {
      throw new RangeError(`Invalid OscillatorNode.start(${when})`);
    }
    this.startCalls.push(when);
  }

  public stop(when?: number): void {
    if (this.startCalls.length === 0) {
      throw new Error('OscillatorNode.stop() called before start()');
    }
    if (when !== undefined) {
      if (!Number.isFinite(when) || when < 0) {
        throw new RangeError(`Invalid OscillatorNode.stop(${when})`);
      }
      const startedAt = this.startCalls[0];
      if (startedAt !== undefined && when < startedAt) {
        throw new RangeError(`OscillatorNode.stop(${when}) < start(${startedAt})`);
      }
    }
    this.stopCalls.push(when);
  }

  public triggerEnded(): void {
    if (this.ended) {
      return;
    }
    this.ended = true;
    const cb = this.onended;
    if (cb) {
      cb.call(undefined as never, undefined as never);
    }
  }
}

class MockAudioBuffer implements AudioBufferLike {
  public readonly length: number;
  public readonly sampleRate: number;
  private readonly channels: Float32Array[];

  public constructor(numberOfChannels: number, length: number, sampleRate: number) {
    this.length = length;
    this.sampleRate = sampleRate;
    this.channels = [];
    for (let i = 0; i < numberOfChannels; i += 1) {
      this.channels.push(new Float32Array(length));
    }
  }

  public getChannelData(channel: number): Float32Array {
    return this.channels[channel] ?? this.channels[0]!;
  }
}

class MockAudioBufferSourceNode extends MockAudioNode implements AudioBufferSourceNodeLike {
  public buffer: AudioBufferLike | null = null;
  public loop = false;
  public onended: AudioEndedHandler | null = null;
  public startCalls: Array<{ readonly when: number; readonly offset: number }> = [];
  public stopCalls: Array<number | undefined> = [];
  public ended = false;

  public start(when = 0, offset = 0): void {
    if (this.startCalls.length > 0) {
      throw new Error('AudioBufferSourceNode.start() called more than once');
    }
    if (!Number.isFinite(when) || when < 0) {
      throw new RangeError(`Invalid AudioBufferSourceNode.start when=${when}`);
    }
    if (!Number.isFinite(offset) || offset < 0) {
      throw new RangeError(`Invalid AudioBufferSourceNode.start offset=${offset}`);
    }
    if (this.buffer !== null && this.buffer.sampleRate > 0 && this.buffer.length > 0) {
      const durationSec = this.buffer.length / this.buffer.sampleRate;
      if (offset >= durationSec) {
        throw new RangeError(
          `AudioBufferSourceNode.start offset (${offset}) >= bufferDuration (${durationSec})`,
        );
      }
    }
    this.startCalls.push({ when, offset });
  }

  public stop(when?: number): void {
    if (this.startCalls.length === 0) {
      throw new Error('AudioBufferSourceNode.stop() called before start()');
    }
    if (when !== undefined) {
      if (!Number.isFinite(when) || when < 0) {
        throw new RangeError(`Invalid AudioBufferSourceNode.stop(${when})`);
      }
      const started = this.startCalls[0];
      if (started !== undefined && when < started.when) {
        throw new RangeError(`AudioBufferSourceNode.stop(${when}) < start(${started.when})`);
      }
    }
    this.stopCalls.push(when);
  }

  public triggerEnded(): void {
    if (this.ended) {
      return;
    }
    this.ended = true;
    const cb = this.onended;
    if (cb) {
      cb.call(undefined as never, undefined as never);
    }
  }
}

class MockAudioContext implements AudioContextLike {
  public state: AudioContextStateLike = 'running';
  public currentTime = 1.0;
  public readonly sampleRate: number;
  public readonly destination = new MockAudioNode();
  public readonly gains: MockGainNode[] = [];
  public readonly filters: MockBiquadFilterNode[] = [];
  public readonly compressors: MockDynamicsCompressorNode[] = [];
  public readonly oscillators: MockOscillatorNode[] = [];
  public readonly bufferSources: MockAudioBufferSourceNode[] = [];
  public readonly buffers: MockAudioBuffer[] = [];
  public closeCalls = 0;

  public constructor(sampleRate = 48000) {
    this.sampleRate = sampleRate;
  }

  public resume(): Promise<void> {
    if (this.state !== 'closed') {
      this.state = 'running';
    }
    return Promise.resolve();
  }

  public close(): Promise<void> {
    this.closeCalls += 1;
    this.state = 'closed';
    return Promise.resolve();
  }

  public createGain(): GainNodeLike {
    const node = new MockGainNode();
    this.gains.push(node);
    return node;
  }

  public createBiquadFilter(): BiquadFilterNodeLike {
    const node = new MockBiquadFilterNode();
    this.filters.push(node);
    return node;
  }

  public createDynamicsCompressor(): DynamicsCompressorNodeLike {
    const node = new MockDynamicsCompressorNode();
    this.compressors.push(node);
    return node;
  }

  public createOscillator(): OscillatorNodeLike {
    const node = new MockOscillatorNode();
    this.oscillators.push(node);
    return node;
  }

  public createBuffer(
    numberOfChannels: number,
    length: number,
    sampleRate: number,
  ): AudioBufferLike {
    const buf = new MockAudioBuffer(numberOfChannels, length, sampleRate);
    this.buffers.push(buf);
    return buf;
  }

  public createBufferSource(): AudioBufferSourceNodeLike {
    const node = new MockAudioBufferSourceNode();
    this.bufferSources.push(node);
    return node;
  }

  public triggerAllEnded(): void {
    for (const osc of this.oscillators) {
      osc.triggerEnded();
    }
    for (const bs of this.bufferSources) {
      bs.triggerEnded();
    }
  }
}

function assertExponentialRampIronLaw(ctx: MockAudioContext): void {
  const params: MockAudioParam[] = [];
  for (const g of ctx.gains) {
    params.push(g.gain);
  }
  for (const f of ctx.filters) {
    params.push(f.frequency, f.Q);
  }
  for (const o of ctx.oscillators) {
    params.push(o.frequency);
  }
  for (const param of params) {
    let lastVal: number | null = null;
    let lastTime: number | null = null;
    for (const op of param.ops) {
      expect(Number.isFinite(op.time), `non-finite time in ${op.op}`).toBe(true);
      expect(op.time, `negative time in ${op.op}`).toBeGreaterThanOrEqual(0);
      if (op.op === 'cancelScheduledValues') {
        lastTime = null;
        continue;
      }
      expect(Number.isFinite(op.value), `non-finite value in ${op.op}`).toBe(true);
      if (op.op === 'exponentialRampToValueAtTime') {
        expect(op.value, 'exp ramp target >= 0.0001').toBeGreaterThanOrEqual(0.0001);
        if (lastVal !== null) {
          expect(lastVal, 'exp ramp start > 0').toBeGreaterThan(0);
        }
        if (lastTime !== null) {
          expect(op.time, 'exp ramp time strictly increasing').toBeGreaterThan(lastTime);
        }
      }
      lastVal = op.value;
      lastTime = op.time;
    }
  }
}

function makeMusicState(overrides: Partial<MusicStateInput> = {}): MusicStateInput {
  return {
    phase: 'combat',
    tide: 1,
    armoryOpen: false,
    showcaseOpen: false,
    bossWarningActive: false,
    bossWarningProgress: 0,
    activeBossId: null,
    activeBossForm: 1,
    activeBossHpRatio: 1,
    combatIntensity: 0.4,
    turretOverheated: false,
    climaxOutroAct: 'idle',
    tabHidden: false,
    ...overrides,
  };
}

function makeBossAsher(
  id: number,
  opts: {
    tidebringerId?: TidebringerId;
    kind: string;
    name: string;
    formIndex: number;
    hp: number;
    maxHp: number;
  },
): Asher {
  return {
    id,
    kind: opts.kind,
    name: opts.name,
    archetype: 'warden',
    x: 640,
    y: 260,
    vx: 0,
    vy: 12,
    radius: 44,
    hp: opts.hp,
    maxHp: opts.maxHp,
    shield: 0,
    maxShield: 0,
    armor: 20,
    hardness: 0.5,
    speed: 18,
    contactDamage: 20,
    reward: 100,
    isBoss: true,
    formIndex: opts.formIndex,
    hitFlashMs: 0,
    ...(opts.tidebringerId !== undefined ? { tidebringerId: opts.tidebringerId } : {}),
  };
}

function makeNormalAsher(id: number, y: number): Asher {
  return {
    id,
    kind: 'crawler',
    name: '爬行灰骸',
    archetype: 'crawler',
    x: 640,
    y,
    vx: 0,
    vy: 24,
    radius: 16,
    hp: 40,
    maxHp: 40,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0.1,
    speed: 24,
    contactDamage: 10,
    reward: 5,
    isBoss: false,
    formIndex: 0,
    hitFlashMs: 0,
  };
}

interface SceneAccess {
  sim: SimState;
  soundEngine: ProceduralSoundEngine;
  armoryOpen: boolean;
  turretShowcase: {
    isOpen(): boolean;
    open(turretId: string, opts?: { isUnlock?: boolean }): void;
    close(): void;
  };
  climaxVictoryOutro: {
    start(isClimax: boolean): void;
    update(dtMs: number, a11y: { readonly flashEnabled: boolean; readonly flashIntensity: number; readonly shakeEnabled: boolean; readonly shakeIntensity: number }): void;
    skipToSettlement(): void;
    reset(): void;
    getSnapshot(): { readonly active: boolean; readonly act: string };
  };
  accessibility: {
    readonly flashEnabled: boolean;
    readonly flashIntensity: number;
    readonly shakeEnabled: boolean;
    readonly shakeIntensity: number;
  };
  bossPresentation: {
    getState(): {
      readonly warning: {
        warningActive: boolean;
        ticksUntilSpawn: number;
        warningProgress: number;
      };
    };
  };
  events: {
    emit(event: string, ...args: unknown[]): void;
    listenerCount(event: string): number;
  };
  startNewRun(seed: number, preserveSuppressedPointers?: boolean): void;
}

interface WindowEventHarness {
  windowListeners: Map<string, Set<EventListener>>;
  documentListeners: Map<string, Set<EventListener>>;
  docObj: {
    hidden: boolean;
    addEventListener(type: string, fn: EventListener): void;
    removeEventListener(type: string, fn: EventListener): void;
  };
  winObj: {
    location: { search: string };
    devicePixelRatio: number;
    __ashtideTelemetry?: () => { readonly music?: MusicTelemetrySnapshot };
    addEventListener(type: string, fn: EventListener): void;
    removeEventListener(type: string, fn: EventListener): void;
    dispatch(type: string): void;
  };
  dispatchDocument(type: string): void;
}

function createWindowHarness(): WindowEventHarness {
  const windowListeners = new Map<string, Set<EventListener>>();
  const documentListeners = new Map<string, Set<EventListener>>();

  const winObj = {
    location: { search: '' },
    devicePixelRatio: 1,
    __ashtideTelemetry: undefined as (() => { readonly music?: MusicTelemetrySnapshot }) | undefined,
    addEventListener(type: string, fn: EventListener): void {
      let set = windowListeners.get(type);
      if (!set) {
        set = new Set();
        windowListeners.set(type, set);
      }
      set.add(fn);
    },
    removeEventListener(type: string, fn: EventListener): void {
      windowListeners.get(type)?.delete(fn);
    },
    dispatch(type: string): void {
      const set = windowListeners.get(type);
      if (!set) {
        return;
      }
      for (const fn of [...set]) {
        fn({} as Event);
      }
    },
  };

  const docObj = {
    hidden: false,
    addEventListener(type: string, fn: EventListener): void {
      let set = documentListeners.get(type);
      if (!set) {
        set = new Set();
        documentListeners.set(type, set);
      }
      set.add(fn);
    },
    removeEventListener(type: string, fn: EventListener): void {
      documentListeners.get(type)?.delete(fn);
    },
  };

  const dispatchDocument = (type: string): void => {
    const set = documentListeners.get(type);
    if (!set) {
      return;
    }
    for (const fn of [...set]) {
      fn({} as Event);
    }
  };

  return { windowListeners, documentListeners, docObj, winObj, dispatchDocument };
}

describe('M3.3 Adaptive Music Integration & R2 Polish', () => {
  let env: WindowEventHarness;

  beforeEach(() => {
    env = createWindowHarness();
    vi.stubGlobal('window', env.winObj);
    vi.stubGlobal('document', env.docObj);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  // ==========================================================================
  // 1. R2 Polish Items in ProceduralMusicEngine + Barrel Exports
  // ==========================================================================
  describe('1. R2 polish in ProceduralMusicEngine & src/audio/index.ts exports', () => {
    it('exports M3 music symbols from src/audio/index.ts and keeps AudioSettings exact', () => {
      expect(ProceduralMusicEngine).toBeTypeOf('function');
      expect(DEFAULT_MUSIC_VOLUME).toBe(0.36);
      expect(MAX_MUSIC_VOICES).toBe(8);
      expect(MUSIC_LOOKAHEAD_SEC).toBe(0.12);
      expect(MUSIC_CATCHUP_CLAMP_SEC).toBe(0.25);
      expect(DEFAULT_AUDIO_SETTINGS).toEqual({ masterVolume: 0.8, muted: false });
      expect(Object.keys(DEFAULT_AUDIO_SETTINGS).sort()).toEqual(['masterVolume', 'muted']);
      expect(normalizeAudioSettings({ masterVolume: 0.65, muted: true })).toEqual({
        masterVolume: 0.65,
        muted: true,
      });
    });

    it('[R2 Polish #1] pushFadingVoice() evicts the earliest-expiring entry (not blindly [0]) and calls safeStop + disconnect', () => {
      const ctx = new MockAudioContext();
      const masterGain = ctx.createGain();
      const whiteBuf = ctx.createBuffer(1, 48000, 48000);
      const pinkBuf = ctx.createBuffer(1, 48000, 48000);
      const music = new ProceduralMusicEngine({ seed: 0x33101 });
      music.attachGraphIfNeeded(ctx, masterGain, whiteBuf, pinkBuf, 1.0);

      // Access internal fadingVoices / pushFadingVoice to verify exact earliest-expiresAtSec selection
      // even when swap-pop order puts a LATER expiry at index 0 and an EARLIER expiry in the middle.
      const internals = music as unknown as {
        fadingVoices: Array<{
          source: MockOscillatorNode;
          filter: MockBiquadFilterNode | null;
          gain: MockGainNode;
          priority: 1 | 2 | 3 | 4;
          startedAtSec: number;
          peakGain: number;
          attackEndSec: number;
          sustainEndSec: number;
          expEndSec: number;
          endTimeSec: number;
          expiresAtSec: number;
          released: boolean;
        }>;
        pushFadingVoice(voice: unknown): void;
      };

      const makeFakeFading = (expiresAtSec: number) => {
        const source = ctx.createOscillator() as MockOscillatorNode;
        const filter = ctx.createBiquadFilter() as MockBiquadFilterNode;
        const gain = ctx.createGain() as MockGainNode;
        source.start(1.0);
        source.onended = () => {};
        return {
          source,
          filter,
          gain,
          priority: 1 as const,
          startedAtSec: 1.0,
          peakGain: 0.08,
          attackEndSec: 1.01,
          sustainEndSec: 1.02,
          expEndSec: 1.08,
          endTimeSec: 1.09,
          expiresAtSec,
          released: true,
        };
      };

      const cap = MAX_MUSIC_VOICES * 4; // 32
      // Fill to capacity with index 0 having a LATE expiry (50.0s) and index 17 having the EARLIEST expiry (2.5s)
      const created: ReturnType<typeof makeFakeFading>[] = [];
      for (let i = 0; i < cap; i += 1) {
        const exp = i === 0 ? 50.0 : i === 17 ? 2.5 : 10.0 + i * 0.5;
        const entry = makeFakeFading(exp);
        created.push(entry);
        internals.fadingVoices.push(entry);
      }
      expect(internals.fadingVoices.length).toBe(cap);

      const earliest = created[17]!;
      const indexZero = created[0]!;
      const incoming = makeFakeFading(30.0);

      internals.pushFadingVoice(incoming);

      // Capacity bound preserved
      expect(internals.fadingVoices.length).toBe(cap);
      // Earliest-expiring voice (index 17) MUST be evicted, stopped, onended cleared, and disconnected!
      expect(internals.fadingVoices).not.toContain(earliest);
      expect(earliest.source.stopCalls.length).toBe(1);
      expect(earliest.source.onended).toBeNull();
      expect(earliest.source.disconnectCount).toBe(1);
      expect(earliest.filter!.disconnectCount).toBe(1);
      expect(earliest.gain.disconnectCount).toBe(1);
      // Index 0 (late expiry 50.0s) MUST remain untouched in fadingVoices!
      expect(internals.fadingVoices).toContain(indexZero);
      expect(indexZero.source.stopCalls.length).toBe(0);
      expect(indexZero.source.disconnectCount).toBe(0);
      expect(internals.fadingVoices).toContain(incoming);

      music.dispose();
    });

    it('[R2 Polish #2] teardownGraphImmediate() uniformly resets playing=false and nextStepTime=-1 even when triggered via getTelemetry() on a closed context', () => {
      const ctx1 = new MockAudioContext();
      const mg1 = ctx1.createGain();
      const w1 = ctx1.createBuffer(1, 48000, 48000);
      const p1 = ctx1.createBuffer(1, 48000, 48000);
      const music = new ProceduralMusicEngine({ seed: 0x33102 });

      music.update(ctx1, mg1, w1, p1, makeMusicState({ phase: 'combat', tide: 3 }), 1.0);
      expect(music.getTelemetry().playing).toBe(true);
      expect(music.getTelemetry().initialized).toBe(true);

      // Close ctx1 and call ONLY getTelemetry() (not update())
      ctx1.state = 'closed';
      const closedTel = music.getTelemetry();
      expect(closedTel.initialized).toBe(false);
      expect(closedTel.playing).toBe(false);
      expect(closedTel.activeMusicVoices).toBe(0);

      const internals = music as unknown as { playing: boolean; nextStepTime: number };
      expect(internals.playing).toBe(false);
      expect(internals.nextStepTime).toBe(-1);

      // Re-attaching a fresh context at t = 0.2s cleanly re-anchors without stale nextStepTime
      const ctx2 = new MockAudioContext();
      ctx2.currentTime = 0.2;
      const mg2 = ctx2.createGain();
      const w2 = ctx2.createBuffer(1, 48000, 48000);
      const p2 = ctx2.createBuffer(1, 48000, 48000);
      music.update(ctx2, mg2, w2, p2, makeMusicState({ phase: 'combat', tide: 3 }), 0.2);
      expect(music.getTelemetry().initialized).toBe(true);
      expect(music.getTelemetry().playing).toBe(true);
      expect(internals.nextStepTime).toBeGreaterThan(0.2);
      expect(internals.nextStepTime).toBeLessThan(0.6);
      // Advance across a full beat to guarantee non-rest steps fire on ctx2
      for (let t = 0.3; t <= 0.7; t += 0.1) {
        ctx2.currentTime = t;
        music.update(ctx2, mg2, w2, p2, makeMusicState({ phase: 'combat', tide: 3 }), t);
      }
      expect(ctx2.oscillators.length).toBeGreaterThan(0);

      music.dispose();
    });
  });

  // ==========================================================================
  // 2. ProceduralSoundEngine Lazy Delegation, Lifecycle & Sidechain Ducking
  // ==========================================================================
  describe('2. ProceduralSoundEngine lazy delegation, controls, lifecycle & sidechain ducking', () => {
    it('enforces lazy music graph invariant: unlock() creates exact 2 GainNodes until first active updateMusic()', () => {
      const ctx = new MockAudioContext();
      const engine = new ProceduralSoundEngine({
        contextFactory: () => ctx,
        seed: 0x33201,
      });

      engine.unlock();
      // HARD INVARIANT: exact 2 GainNodes (voiceBus, masterGain), 1 compressor, 2 buffers, 0 filters
      expect(ctx.gains.length).toBe(2);
      expect(ctx.compressors.length).toBe(1);
      expect(ctx.buffers.length).toBe(2);
      expect(ctx.filters.length).toBe(0);
      expect(engine.getMusicTelemetry()).toEqual({
        initialized: false,
        playing: false,
        mode: 'silent',
        bossId: null,
        bossForm: 1,
        bpm: 0,
        musicVolume: DEFAULT_MUSIC_VOLUME,
        musicEnabled: true,
        activeMusicVoices: 0,
        duckGain: 1,
      });

      // Calling volume/enable/reset/suspend/SFX before updateMusic() MUST NOT attach music graph
      engine.setMusicVolume(0.5);
      expect(engine.getMusicVolume()).toBe(0.5);
      engine.setMusicEnabled(false);
      expect(engine.isMusicEnabled()).toBe(false);
      engine.updateMusic(makeMusicState());
      expect(ctx.gains.length).toBe(2);
      expect(ctx.filters.length).toBe(0);

      // Re-enable, but call updateMusic while tabHidden or muted: STILL zero music bus nodes!
      engine.setMusicEnabled(true);
      engine.updateMusic(makeMusicState({ tabHidden: true }));
      expect(ctx.gains.length).toBe(2);
      expect(ctx.filters.length).toBe(0);

      engine.setMuted(true);
      engine.updateMusic(makeMusicState());
      expect(ctx.gains.length).toBe(2);
      expect(ctx.filters.length).toBe(0);

      engine.setMuted(false);
      engine.resetMusic();
      engine.suspendMusic();
      expect(ctx.gains.length).toBe(2);
      expect(ctx.filters.length).toBe(0);

      // First active updateMusic() lazily attaches musicFilter -> musicDuckGain -> musicBus -> masterGain
      engine.updateMusic(makeMusicState({ phase: 'combat', tide: 2 }), 1.0);
      const tel = engine.getMusicTelemetry();
      expect(tel.initialized).toBe(true);
      expect(tel.playing).toBe(true);
      expect(tel.mode).toBe('combat');
      expect(tel.musicVolume).toBe(0.5);
      expect(tel.activeMusicVoices).toBeGreaterThan(0);

      // Subgraph verification: gains[2]=musicDuckGain -> gains[3]=musicBus -> gains[1]=masterGain
      const masterGain = ctx.gains[1]!;
      const musicFilter = ctx.filters[0]!;
      const musicDuckGain = ctx.gains[2]!;
      const musicBus = ctx.gains[3]!;
      expect(musicFilter.connections).toContain(musicDuckGain);
      expect(musicDuckGain.connections).toContain(musicBus);
      expect(musicBus.connections).toContain(masterGain);

      engine.dispose();
    });

    it('supports setMusicVolume, setMusicEnabled, mute/unmute, resetMusic, suspendMusic, and leak-free dispose()', () => {
      const ctx = new MockAudioContext();
      const engine = new ProceduralSoundEngine({
        contextFactory: () => ctx,
        seed: 0x33202,
      });
      engine.unlock();
      engine.updateMusic(makeMusicState({ phase: 'combat', tide: 4 }), 1.0);
      expect(engine.getMusicTelemetry().playing).toBe(true);

      const musicFilter = ctx.filters[0]!;
      const musicDuckGain = ctx.gains[2]!;
      const musicBus = ctx.gains[3]!;

      // setMusicVolume clamping & non-finite guard
      engine.setMusicVolume(Number.NaN);
      expect(engine.getMusicVolume()).toBe(DEFAULT_MUSIC_VOLUME);
      engine.setMusicVolume(1.5);
      expect(engine.getMusicVolume()).toBe(1);
      engine.setMusicVolume(-0.2);
      expect(engine.getMusicVolume()).toBe(0);
      expect(engine.getMusicTelemetry().playing).toBe(false);
      expect(engine.getMusicTelemetry().mode).toBe('silent');

      engine.setMusicVolume(0.45);
      ctx.currentTime = 1.2;
      engine.updateMusic(makeMusicState({ phase: 'combat', tide: 4 }), 1.2);
      expect(engine.getMusicTelemetry().playing).toBe(true);
      expect(engine.getMusicTelemetry().musicVolume).toBe(0.45);

      // setMusicEnabled(false) silences & stops voices; re-enabling resumes on next updateMusic()
      engine.setMusicEnabled(false);
      expect(engine.isMusicEnabled()).toBe(false);
      expect(engine.getMusicTelemetry().playing).toBe(false);
      expect(engine.getMusicTelemetry().activeMusicVoices).toBe(0);

      engine.setMusicEnabled(true);
      ctx.currentTime = 1.4;
      engine.updateMusic(makeMusicState({ phase: 'combat', tide: 4 }), 1.4);
      expect(engine.getMusicTelemetry().playing).toBe(true);

      // setSettings({ muted: true }) suspends music; repeated muted frames allocate 0 voices and 0 bus param spam
      engine.setSettings({ muted: true });
      expect(engine.getMusicTelemetry().playing).toBe(false);
      const busOpsAfterMute = musicBus.gain.ops.length;
      const oscsAfterMute = ctx.oscillators.length;
      for (let i = 0; i < 10; i += 1) {
        ctx.currentTime += 0.05;
        engine.updateMusic(makeMusicState({ phase: 'combat', tide: 4 }), ctx.currentTime);
      }
      expect(musicBus.gain.ops.length).toBe(busOpsAfterMute);
      expect(ctx.oscillators.length).toBe(oscsAfterMute);

      // Unmuting resumes seamlessly on next updateMusic()
      engine.setSettings({ muted: false });
      ctx.currentTime += 0.05;
      engine.updateMusic(makeMusicState({ phase: 'combat', tide: 4 }), ctx.currentTime);
      expect(engine.getMusicTelemetry().playing).toBe(true);

      // suspendMusic() suspends cleanly and is idempotent
      engine.suspendMusic(ctx.currentTime);
      expect(engine.getMusicTelemetry().playing).toBe(false);
      const opsAfterSuspend = musicBus.gain.ops.length;
      engine.suspendMusic(ctx.currentTime + 0.02);
      expect(musicBus.gain.ops.length).toBe(opsAfterSuspend);

      // Resume then resetMusic() clears voices & resets to silent while preserving bus
      ctx.currentTime += 0.1;
      engine.updateMusic(makeMusicState({ phase: 'combat', tide: 4 }), ctx.currentTime);
      expect(engine.getMusicTelemetry().activeMusicVoices).toBeGreaterThan(0);

      engine.resetMusic();
      expect(engine.getMusicTelemetry().activeMusicVoices).toBe(0);
      expect(engine.getMusicTelemetry().mode).toBe('silent');
      expect(engine.getMusicTelemetry().initialized).toBe(true);

      // Play once more, then dispose() -> ZERO leaked nodes
      ctx.currentTime += 0.1;
      engine.updateMusic(makeMusicState({ phase: 'combat', tide: 4 }), ctx.currentTime);
      expect(engine.getMusicTelemetry().activeMusicVoices).toBeGreaterThan(0);

      engine.dispose();
      expect(engine.getMusicTelemetry().initialized).toBe(false);
      expect(engine.getMusicTelemetry().playing).toBe(false);
      expect(engine.getMusicTelemetry().activeMusicVoices).toBe(0);
      expect(musicFilter.disconnectCount).toBeGreaterThanOrEqual(1);
      expect(musicDuckGain.disconnectCount).toBeGreaterThanOrEqual(1);
      expect(musicBus.disconnectCount).toBeGreaterThanOrEqual(1);
      for (const osc of ctx.oscillators) {
        expect(osc.disconnectCount).toBeGreaterThanOrEqual(1);
      }
      for (const bs of ctx.bufferSources) {
        expect(bs.disconnectCount).toBeGreaterThanOrEqual(1);
      }

      // Calling updateMusic after dispose is a safe no-op
      const oscCountAfterDispose = ctx.oscillators.length;
      expect(() => engine.updateMusic(makeMusicState(), 9.0)).not.toThrow();
      expect(ctx.oscillators.length).toBe(oscCountAfterDispose);
    });

    it('triggers automatic sidechain ducking in commitVoice() ONLY for priority >= 3 when music is attached (heavy on priority 4, normal on priority 3, none on <= 2)', () => {
      // Part A: SFX-only engine without music -> zero ducking, zero music nodes
      const sfxOnlyCtx = new MockAudioContext();
      const sfxOnlyEngine = new ProceduralSoundEngine({
        contextFactory: () => sfxOnlyCtx,
        seed: 0x33203,
      });
      sfxOnlyEngine.unlock();
      expect(sfxOnlyEngine.playTurretHit()).toBe(true); // priority 3
      expect(sfxOnlyEngine.playBossWarningHorn('铁脊执潮者')).toBe(true); // priority 4
      expect(sfxOnlyEngine.getMusicTelemetry().initialized).toBe(false);
      sfxOnlyEngine.dispose();

      // Part B: Engine with music attached
      const ctx = new MockAudioContext();
      const engine = new ProceduralSoundEngine({
        contextFactory: () => ctx,
        seed: 0x33204,
      });
      engine.unlock();
      ctx.currentTime = 2.0;
      engine.updateMusic(makeMusicState({ phase: 'combat', tide: 5 }), 2.0);

      const musicDuckGain = ctx.gains[2]!;
      const initialDuckOps = musicDuckGain.gain.ops.length;
      expect(engine.getMusicTelemetry().duckGain).toBeCloseTo(1.0, 5);

      // Priority 1 & 2 SFX MUST NOT duck music
      expect(engine.playFire('ashrain', 0.2)).toBe(true); // priority 1
      expect(engine.playHit({ isCrit: false, armorMitigated: false, damage: 20 })).toBe(true); // priority 1
      expect(engine.playHit({ isCrit: true, armorMitigated: false, damage: 70 })).toBe(true); // priority 2
      expect(engine.playKill(false, 'crawler')).toBe(true); // priority 2
      expect(engine.playCardHover(0)).toBe(true); // priority 1
      expect(engine.playCardDeal({ choiceCount: 3 })).toBe(true); // priority 2
      expect(musicDuckGain.gain.ops.length).toBe(initialDuckOps);
      expect(engine.getMusicTelemetry().duckGain).toBeCloseTo(1.0, 5);

      // Priority 3 SFX (playTurretHit) MUST trigger normal duck (~0.62)
      ctx.currentTime = 2.5;
      expect(engine.playTurretHit()).toBe(true);
      expect(musicDuckGain.gain.ops.length).toBeGreaterThan(initialDuckOps);
      // After 15ms attack (t = 2.52s), duckGain should be in normal hold (~0.62)
      ctx.currentTime = 2.52;
      const normalDuckGain = engine.getMusicTelemetry().duckGain;
      expect(normalDuckGain).toBeCloseTo(0.62, 2);
      // After full release (t = 3.0s), duckGain returns to 1.0
      ctx.currentTime = 3.0;
      expect(engine.getMusicTelemetry().duckGain).toBeCloseTo(1.0, 3);

      // Priority 4 SFX (playBossWarningHorn) MUST trigger heavy duck (~0.30, deeper than priority 3)
      ctx.currentTime = 3.5;
      expect(engine.playBossWarningHorn('铁脊执潮者')).toBe(true);
      ctx.currentTime = 3.52;
      const heavyDuckGain = engine.getMusicTelemetry().duckGain;
      expect(heavyDuckGain).toBeCloseTo(0.3, 2);
      expect(heavyDuckGain).toBeLessThan(normalDuckGain);

      // Still ducked during 220ms hold (t = 3.70s), fully recovered after 15+220+500ms (t = 4.30s)
      ctx.currentTime = 3.7;
      expect(engine.getMusicTelemetry().duckGain).toBeCloseTo(0.3, 2);
      ctx.currentTime = 4.3;
      expect(engine.getMusicTelemetry().duckGain).toBeCloseTo(1.0, 3);

      assertExponentialRampIronLaw(ctx);
      engine.dispose();
    });

    it('[P1-1 & P1-4] guards updateMusic() against null/undefined/non-object state, handles non-finite volume & coerced enabled, and supports setMasterVolume(0 -> 0.8) suspend/resume', () => {
      const ctx = new MockAudioContext();
      const engine = new ProceduralSoundEngine({
        contextFactory: () => ctx,
        seed: 0x33205,
      });
      engine.unlock();

      // [P1-1] Null / undefined / primitive state must never throw or lazily attach music graph
      expect(() => engine.updateMusic(null as unknown as MusicStateInput)).not.toThrow();
      expect(() => engine.updateMusic(undefined as unknown as MusicStateInput)).not.toThrow();
      expect(() => engine.updateMusic(123 as unknown as MusicStateInput)).not.toThrow();
      expect(() => engine.updateMusic('combat' as unknown as MusicStateInput)).not.toThrow();
      expect(engine.getMusicTelemetry().initialized).toBe(false);
      expect(ctx.gains.length).toBe(2);

      // [P1-4] Boundary volume & boolean coercion
      engine.setMusicVolume(Number.POSITIVE_INFINITY);
      expect(engine.getMusicVolume()).toBe(DEFAULT_MUSIC_VOLUME);
      engine.setMusicVolume(Number.NEGATIVE_INFINITY);
      expect(engine.getMusicVolume()).toBe(DEFAULT_MUSIC_VOLUME);
      engine.setMusicVolume(Number.NaN);
      expect(engine.getMusicVolume()).toBe(DEFAULT_MUSIC_VOLUME);
      engine.setMusicVolume(-1);
      expect(engine.getMusicVolume()).toBe(0);
      engine.setMusicVolume(2);
      expect(engine.getMusicVolume()).toBe(1);
      engine.setMusicVolume(DEFAULT_MUSIC_VOLUME);

      engine.setMusicEnabled(0 as unknown as boolean);
      expect(engine.isMusicEnabled()).toBe(false);
      engine.setMusicEnabled(1 as unknown as boolean);
      expect(engine.isMusicEnabled()).toBe(true);

      // Start playback, then setMasterVolume(0) -> suspends cleanly -> setMasterVolume(0.8) -> resumes cleanly
      ctx.currentTime = 1.0;
      engine.updateMusic(makeMusicState({ phase: 'combat', tide: 3 }), 1.0);
      expect(engine.getMusicTelemetry().playing).toBe(true);

      engine.setMasterVolume(0);
      expect(engine.getMusicTelemetry().playing).toBe(false);
      const oscCountAtZero = ctx.oscillators.length;
      ctx.currentTime = 1.15;
      engine.updateMusic(makeMusicState({ phase: 'combat', tide: 3 }), 1.15);
      expect(engine.getMusicTelemetry().playing).toBe(false);
      expect(ctx.oscillators.length).toBe(oscCountAtZero);

      engine.setMasterVolume(0.8);
      ctx.currentTime = 1.3;
      engine.updateMusic(makeMusicState({ phase: 'combat', tide: 3 }), 1.3);
      expect(engine.getMusicTelemetry().playing).toBe(true);

      // Null state AFTER music is attached must also be a safe no-op
      expect(() => engine.updateMusic(null as unknown as MusicStateInput, 1.4)).not.toThrow();

      assertExponentialRampIronLaw(ctx);
      engine.dispose();
    });

    it('[P1-2] isolates commitVoice() from throwing musicEngine.triggerDuck() or isGraphInitialized() without corrupting voice slots or playedCount', () => {
      const ctx = new MockAudioContext();
      const engine = new ProceduralSoundEngine({
        contextFactory: () => ctx,
        seed: 0x33206,
      });
      engine.unlock();
      ctx.currentTime = 1.0;
      engine.updateMusic(makeMusicState({ phase: 'combat', tide: 5 }), 1.0);

      const internals = engine as unknown as {
        musicEngine: {
          triggerDuck: (...args: unknown[]) => void;
          isGraphInitialized: () => boolean;
        };
      };
      const origTriggerDuck = internals.musicEngine.triggerDuck.bind(internals.musicEngine);
      const origIsInit = internals.musicEngine.isGraphInitialized.bind(internals.musicEngine);

      // Case 1: triggerDuck throws during priority-3 and priority-4 SFX commit
      internals.musicEngine.triggerDuck = () => {
        throw new Error('Injected triggerDuck fault');
      };

      const playedBefore = engine.getTelemetry().playedCount;
      expect(engine.playTurretHit()).toBe(true);
      expect(engine.getTelemetry().playedCount).toBe(playedBefore + 1);
      expect(engine.getTelemetry().activeVoices).toBe(1);

      ctx.currentTime = 1.02;
      expect(engine.playBossWarningHorn('铁脊执潮者')).toBe(true);
      expect(engine.getTelemetry().playedCount).toBe(playedBefore + 2);
      expect(engine.getTelemetry().activeVoices).toBe(2);

      // Case 2: isGraphInitialized throws during priority-4 SFX commit
      internals.musicEngine.triggerDuck = origTriggerDuck;
      internals.musicEngine.isGraphInitialized = () => {
        throw new Error('Injected isGraphInitialized fault');
      };
      ctx.currentTime = 1.04;
      expect(engine.playBossSpawn('铁脊执潮者')).toBe(true);
      expect(engine.getTelemetry().playedCount).toBe(playedBefore + 3);
      expect(engine.getTelemetry().activeVoices).toBe(3);

      // All committed SFX handles clean up cleanly with zero leaks on source end
      internals.musicEngine.isGraphInitialized = origIsInit;
      ctx.triggerAllEnded();
      expect(engine.getTelemetry().activeVoices).toBe(0);

      engine.dispose();
    });

    it('[P2-5] protects Priority-4 heavy duck from being cancelled/reverse-pumped by Priority-3 normal duck and resets guard on backwards clock jump', () => {
      const ctx = new MockAudioContext();
      const engine = new ProceduralSoundEngine({
        contextFactory: () => ctx,
        seed: 0x33207,
      });
      engine.unlock();
      ctx.currentTime = 5.0;
      engine.updateMusic(makeMusicState({ phase: 'combat', tide: 10 }), 5.0);

      // Trigger Priority 4 heavy duck (depth 0.30, attack 0.015, hold 0.22, release 0.50 -> protected through ~5.465s)
      expect(engine.playBossWarningHorn('灰幕执潮者')).toBe(true);
      ctx.currentTime = 5.05;
      expect(engine.getMusicTelemetry().duckGain).toBeCloseTo(0.3, 2);

      // Trigger Priority 3 SFX during heavy duck hold -> MUST NOT reverse-pump duckGain up to 0.62!
      const duckGainNode = ctx.gains[2]!;
      const opsBeforeP3 = duckGainNode.gain.ops.length;
      expect(engine.playTurretHit()).toBe(true);
      expect(duckGainNode.gain.ops.length).toBe(opsBeforeP3);

      ctx.currentTime = 5.15;
      expect(engine.getMusicTelemetry().duckGain).toBeCloseTo(0.3, 2);

      // After protection window elapses (t = 5.50s), Priority 3 normal duck works again
      ctx.currentTime = 5.5;
      expect(engine.playOverheatBlast()).toBe(true);
      expect(duckGainNode.gain.ops.length).toBeGreaterThan(opsBeforeP3);

      // Backwards clock jump clears musicHeavyDuckUntilSec so P3 is never permanently locked out
      ctx.currentTime = 8.0;
      expect(engine.playBossSpawn('灰幕执潮者')).toBe(true);
      // Jump backwards to t = 1.0s (well below 8.465s)
      ctx.currentTime = 1.0;
      engine.updateMusic(makeMusicState({ phase: 'combat', tide: 10 }), 1.0);
      ctx.currentTime = 1.05;
      expect(engine.playTurretHit()).toBe(true);
      ctx.currentTime = 1.08;
      expect(engine.getMusicTelemetry().duckGain).toBeCloseTo(0.62, 2);

      assertExponentialRampIronLaw(ctx);
      engine.dispose();
    });

    it('[Cross-Audit P1-2] prevents extreme nowSec (1e15) in suspendMusic()/updateMusic(tabHidden) from poisoning music clock or skipping stop(), and aligns commitVoice() heavy duck with MAX_SAFE_MUSIC_TIME_SEC at ctx.currentTime = 40_000_000', () => {
      const ctx = new MockAudioContext();
      const engine = new ProceduralSoundEngine({
        contextFactory: () => ctx,
        seed: 0x33208,
      });
      engine.unlock();

      // 1. Start live combat music at t = 1.0 -> 1.8 so active oscillators are playing
      ctx.currentTime = 1.0;
      engine.updateMusic(makeMusicState({ phase: 'combat', tide: 6, combatIntensity: 0.8 }), 1.0);
      ctx.currentTime = 1.8;
      engine.updateMusic(makeMusicState({ phase: 'combat', tide: 6, combatIntensity: 0.8 }), 1.8);
      expect(engine.getMusicTelemetry().activeMusicVoices).toBeGreaterThan(0);

      const musicBus = ctx.gains[3]!;
      const liveOscsBeforeSuspend = ctx.oscillators.filter((o) => !o.ended);
      expect(liveOscsBeforeSuspend.length).toBeGreaterThan(0);

      // 2. Host suspend with extreme timestamp (1e15) while real ctx.currentTime = 2.0
      ctx.currentTime = 2.0;
      const busOpsBeforeSuspend = musicBus.gain.ops.length;
      engine.suspendMusic(1e15);

      expect(engine.getMusicTelemetry().playing).toBe(false);
      expect(engine.getMusicTelemetry().activeMusicVoices).toBe(0);
      // Previously active voices MUST be cleanly stopped & faded near t = 2.0 (never 1 year ahead!)
      for (const osc of liveOscsBeforeSuspend) {
        expect(osc.stopCalls.length).toBeGreaterThanOrEqual(1);
        const lastStop = osc.stopCalls[osc.stopCalls.length - 1];
        if (lastStop !== undefined) {
          expect(lastStop).toBeLessThan(10);
        }
      }
      const suspendBusOps = musicBus.gain.ops.slice(busOpsBeforeSuspend);
      expect(suspendBusOps.length).toBeGreaterThan(0);
      for (const op of suspendBusOps) {
        expect(op.time).toBeLessThan(10);
      }

      // While suspended, setMusicVolume(0.6) updates volume without un-silencing suspended bus;
      // resuming and adjusting volume at ctx.currentTime = 2.55 MUST schedule at ~2.55, NOT 31_535_940
      const busOpsBeforeVolWhileSuspended = musicBus.gain.ops.length;
      engine.setMusicVolume(0.6);
      expect(musicBus.gain.ops.length).toBe(busOpsBeforeVolWhileSuspended);
      expect(engine.getMusicVolume()).toBe(0.6);

      ctx.currentTime = 2.5;
      const busOpsBeforeResume = musicBus.gain.ops.length;
      engine.updateMusic(makeMusicState({ phase: 'combat', tide: 6, combatIntensity: 0.8 }), 2.5);
      expect(engine.getMusicTelemetry().playing).toBe(true);
      const resumeBusOps = musicBus.gain.ops.slice(busOpsBeforeResume);
      expect(resumeBusOps.length).toBeGreaterThan(0);
      for (const op of resumeBusOps) {
        expect(op.time).toBeLessThan(10);
      }

      ctx.currentTime = 2.55;
      const busOpsBeforeVol = musicBus.gain.ops.length;
      engine.setMusicVolume(0.55);
      const volOps = musicBus.gain.ops.slice(busOpsBeforeVol);
      expect(volOps.length).toBeGreaterThan(0);
      for (const op of volOps) {
        expect(op.time).toBeLessThan(10);
      }

      // 3. Trigger tabHidden suspend with extreme nowSec = 1e15 at ctx.currentTime = 2.6
      ctx.currentTime = 2.6;
      const busOpsBeforeTabHide = musicBus.gain.ops.length;
      engine.updateMusic(
        makeMusicState({ phase: 'combat', tide: 6, combatIntensity: 0.8, tabHidden: true }),
        1e15,
      );
      expect(engine.getMusicTelemetry().playing).toBe(false);
      const tabHideBusOps = musicBus.gain.ops.slice(busOpsBeforeTabHide);
      expect(tabHideBusOps.length).toBeGreaterThan(0);
      for (const op of tabHideBusOps) {
        expect(op.time).toBeLessThan(10);
      }
      ctx.currentTime = 2.7;
      engine.updateMusic(makeMusicState({ phase: 'combat', tide: 6, combatIntensity: 0.8 }), 2.7);
      const busOpsBeforeVol2 = musicBus.gain.ops.length;
      engine.setMusicVolume(0.5);
      const vol2Ops = musicBus.gain.ops.slice(busOpsBeforeVol2);
      expect(vol2Ops.length).toBeGreaterThan(0);
      for (const op of vol2Ops) {
        expect(op.time).toBeLessThan(10);
      }

      // 4. Clock ceiling alignment: ctx.currentTime = 40_000_000 (above MAX_SAFE_MUSIC_TIME_SEC = 31_535_940, below 1e9)
      ctx.currentTime = 40_000_000;
      engine.updateMusic(makeMusicState({ phase: 'combat', tide: 10, combatIntensity: 0.9 }));
      expect(engine.getMusicTelemetry().playing).toBe(true);

      const duckGainNode = ctx.gains[2]!;
      const duckOpsBeforeP4 = duckGainNode.gain.ops.length;
      expect(engine.playBossWarningHorn('铁脊执潮者')).toBe(true);
      const p4DuckOps = duckGainNode.gain.ops.slice(duckOpsBeforeP4);
      expect(p4DuckOps.length).toBeGreaterThan(0);
      for (const op of p4DuckOps) {
        expect(op.time).toBeLessThanOrEqual(31_535_945);
      }

      // Verify musicHeavyDuckUntilSec was anchored in MAX_SAFE_MUSIC_TIME_SEC (31_535_940), NOT 40_000_000.465!
      const internals = engine as unknown as { musicHeavyDuckUntilSec: number };
      expect(internals.musicHeavyDuckUntilSec).toBeLessThanOrEqual(31_535_945);

      // Clock returns to normal domain (t = 3.0) -> P3 duck recovers cleanly
      ctx.currentTime = 3.0;
      engine.updateMusic(makeMusicState({ phase: 'combat', tide: 10 }), 3.0);
      ctx.currentTime = 3.1;
      const duckOpsBeforeP3 = duckGainNode.gain.ops.length;
      expect(engine.playTurretHit()).toBe(true);
      expect(duckGainNode.gain.ops.length).toBeGreaterThan(duckOpsBeforeP3);

      assertExponentialRampIronLaw(ctx);
      engine.dispose();
    });

    it('[Cross-Audit P1-3] suppresses commitVoice() sidechain ducking completely when music is disabled, volume is 0, or host-suspended', () => {
      const ctx = new MockAudioContext();
      const engine = new ProceduralSoundEngine({
        contextFactory: () => ctx,
        seed: 0x33209,
      });
      engine.unlock();

      // Attach music graph via active combat frame
      ctx.currentTime = 1.0;
      engine.updateMusic(makeMusicState({ phase: 'combat', tide: 6 }), 1.0);
      expect(engine.getMusicTelemetry().initialized).toBe(true);
      expect(engine.getMusicTelemetry().playing).toBe(true);
      const duckGainNode = ctx.gains[2]!;

      // Case A: setMusicEnabled(false) -> P3 & P4 SFX emit 0 ops on musicDuckGain and keep duckGain === 1
      engine.setMusicEnabled(false);
      const opsDisabledBefore = duckGainNode.gain.ops.length;
      ctx.currentTime = 1.2;
      expect(engine.playTurretHit()).toBe(true);
      ctx.currentTime = 1.3;
      expect(engine.playUpgradeSelect({ rarity: 'rare', category: '炮体改造' })).toBe(true);
      ctx.currentTime = 1.4;
      expect(engine.playRunEnd('defeat')).toBe(true);
      expect(duckGainNode.gain.ops.length).toBe(opsDisabledBefore);
      expect(engine.getMusicTelemetry().duckGain).toBe(1);

      // Case B: setMusicVolume(0) -> P3 & P4 SFX emit 0 ops on musicDuckGain and keep duckGain === 1
      engine.setMusicEnabled(true);
      engine.setMusicVolume(0);
      const opsZeroVolBefore = duckGainNode.gain.ops.length;
      ctx.currentTime = 1.6;
      expect(engine.playTurretHit()).toBe(true);
      ctx.currentTime = 1.7;
      expect(engine.playBossWarningHorn('铁脊执潮者')).toBe(true);
      expect(duckGainNode.gain.ops.length).toBe(opsZeroVolBefore);
      expect(engine.getMusicTelemetry().duckGain).toBe(1);

      // Case C: host suspendMusic() -> P3 & P4 SFX emit 0 ops on musicDuckGain and keep duckGain === 1
      engine.setMusicVolume(0.45);
      ctx.currentTime = 2.0;
      engine.updateMusic(makeMusicState({ phase: 'combat', tide: 6 }), 2.0);
      expect(engine.getMusicTelemetry().playing).toBe(true);
      ctx.currentTime = 2.05;
      engine.suspendMusic(2.05);
      expect(engine.getMusicTelemetry().playing).toBe(false);
      const opsSuspendedBefore = duckGainNode.gain.ops.length;
      ctx.currentTime = 2.1;
      expect(engine.playTurretHit()).toBe(true);
      ctx.currentTime = 2.2;
      expect(engine.playBossSpawn('铁脊执潮者')).toBe(true);
      expect(duckGainNode.gain.ops.length).toBe(opsSuspendedBefore);
      expect(engine.getMusicTelemetry().duckGain).toBe(1);

      // Case D: resuming active music restores sidechain ducking cleanly
      ctx.currentTime = 2.5;
      engine.updateMusic(makeMusicState({ phase: 'combat', tide: 6 }), 2.5);
      expect(engine.getMusicTelemetry().playing).toBe(true);
      const opsResumedBefore = duckGainNode.gain.ops.length;
      ctx.currentTime = 2.55;
      expect(engine.playTurretHit()).toBe(true);
      expect(duckGainNode.gain.ops.length).toBeGreaterThan(opsResumedBefore);
      ctx.currentTime = 2.58;
      expect(engine.getMusicTelemetry().duckGain).toBeCloseTo(0.62, 2);

      assertExponentialRampIronLaw(ctx);
      engine.dispose();
    });
  });

  // ==========================================================================
  // 3. AshtideScene Live Adaptive Music State Mapping & Lifecycle Hooks
  // ==========================================================================
  describe('3. AshtideScene live adaptive music mapping, zero-GC scratch & lifecycle', () => {
    function createLiveSceneHarness() {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneAccess;

      const audioCtx = new MockAudioContext();
      const soundEngine = new ProceduralSoundEngine({
        contextFactory: () => audioCtx,
        seed: 0x33301,
      });
      soundEngine.unlock();
      s.soundEngine.dispose();
      s.soundEngine = soundEngine;

      // Clear random enemies for deterministic state control
      s.sim.ashers = [];
      s.sim.projectiles = [];
      s.sim.tideState.pendingSpawns = [];
      return { scene, s, audioCtx, soundEngine };
    }

    it('reuses a single pre-allocated MusicStateInput scratch object across frames (zero per-frame allocation)', () => {
      const { scene, audioCtx, soundEngine } = createLiveSceneHarness();
      const observedRefs: MusicStateInput[] = [];
      const origUpdateMusic = soundEngine.updateMusic.bind(soundEngine);
      vi.spyOn(soundEngine, 'updateMusic').mockImplementation((state, nowSec) => {
        observedRefs.push(state);
        origUpdateMusic(state, nowSec);
      });

      for (let i = 0; i < 6; i += 1) {
        audioCtx.currentTime = 1.0 + i * 0.05;
        scene.update(i * 16, 16);
      }

      expect(observedRefs.length).toBe(6);
      const firstRef = observedRefs[0]!;
      for (let i = 1; i < observedRefs.length; i += 1) {
        expect(observedRefs[i]).toBe(firstRef);
      }

      // Also verify window.__ashtideTelemetry().music reports live state
      const liveTel = env.winObj.__ashtideTelemetry?.();
      expect(liveTel?.music?.initialized).toBe(true);
      expect(liveTel?.music?.playing).toBe(true);

      scene.events.emit('shutdown');
    });

    it('maps calm/armory/showcase, intermission/upgrade, combat intensity & turret overheat accurately', () => {
      const { scene, s, audioCtx, soundEngine } = createLiveSceneHarness();

      // 1. Armory open (without showcase) -> mode 'armory', bpm 72 (runs even though update() returns early!)
      s.armoryOpen = true;
      audioCtx.currentTime = 1.0;
      scene.update(0, 16);
      expect(soundEngine.getMusicTelemetry().mode).toBe('armory');
      expect(soundEngine.getMusicTelemetry().bpm).toBe(72);
      const armoryBus = audioCtx.gains[3]!;
      const armoryNormalTarget = armoryBus.gain.value;

      // 2. Armory + Turret Showcase open -> mode 'armory' with deeply attenuated showcase mix
      s.turretShowcase.open('ridgebreaker');
      audioCtx.currentTime = 1.1;
      scene.update(16, 16);
      expect(soundEngine.getMusicTelemetry().mode).toBe('armory');
      expect(armoryBus.gain.value).toBeLessThan(armoryNormalTarget * 0.4);
      s.turretShowcase.close();
      s.armoryOpen = false;

      // 3. Intermission & Upgrade -> mode 'intermission', bpm 84
      s.sim.phase = 'intermission';
      audioCtx.currentTime = 1.25;
      scene.update(32, 16);
      expect(soundEngine.getMusicTelemetry().mode).toBe('intermission');
      expect(soundEngine.getMusicTelemetry().bpm).toBe(84);

      s.sim.phase = 'upgrade';
      audioCtx.currentTime = 1.4;
      scene.update(48, 16);
      expect(soundEngine.getMusicTelemetry().mode).toBe('intermission');
      expect(soundEngine.getMusicTelemetry().bpm).toBe(84);

      // 4. Normal combat: quiet Tide 1 vs tense Tide 14 + Overheat filter muffle
      let lastInput: MusicStateInput | null = null;
      const origUpdate = soundEngine.updateMusic.bind(soundEngine);
      vi.spyOn(soundEngine, 'updateMusic').mockImplementation((state, nowSec) => {
        lastInput = { ...state };
        origUpdate(state, nowSec);
      });

      s.sim.phase = 'combat';
      s.sim.tide = 1;
      s.sim.hp = s.sim.maxHp;
      s.sim.turret.heat = 0;
      s.sim.turret.overheated = false;
      s.sim.ashers = [makeNormalAsher(1, 140)];
      audioCtx.currentTime = 1.6;
      scene.update(64, 16);
      expect(soundEngine.getMusicTelemetry().mode).toBe('combat');
      expect(soundEngine.getMusicTelemetry().bpm).toBeCloseTo(108, 1);
      expect(lastInput!.combatIntensity).toBeLessThan(0.35);

      // Escalate to Tide 14 with crowded close enemies, hot turret, and damaged hull
      s.sim.tide = 14;
      s.sim.hp = Math.round(s.sim.maxHp * 0.4);
      s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.85;
      s.sim.ashers = [];
      for (let i = 0; i < 20; i += 1) {
        s.sim.ashers.push(makeNormalAsher(10 + i, 520));
      }
      audioCtx.currentTime = 1.8;
      scene.update(80, 16);
      expect(soundEngine.getMusicTelemetry().mode).toBe('combat');
      expect(soundEngine.getMusicTelemetry().bpm).toBeGreaterThan(118);
      expect(lastInput!.combatIntensity).toBeGreaterThanOrEqual(0.7);
      const musicFilter = audioCtx.filters[0]!;
      const hotFilterHz = musicFilter.frequency.value;

      // Turret overheated -> muffled lowpass cutoff (~480 Hz)
      s.sim.turret.overheated = true;
      audioCtx.currentTime = 2.0;
      scene.update(96, 16);
      expect(lastInput!.turretOverheated).toBe(true);
      expect(musicFilter.frequency.value).toBeLessThan(hotFilterHz);
      expect(musicFilter.frequency.value).toBeCloseTo(480, 0);

      scene.events.emit('shutdown');
    });

    it('[M5.6-B] threads zero-GC turretInRedline from AshtideScene.syncAdaptiveMusic() into ProceduralMusicEngine (lifted cutoff + shimmers; overheat overrides)', () => {
      const { scene, s, audioCtx, soundEngine } = createLiveSceneHarness();

      let lastInput: MusicStateInput | null = null;
      const observedRefs: MusicStateInput[] = [];
      const origUpdate = soundEngine.updateMusic.bind(soundEngine);
      vi.spyOn(soundEngine, 'updateMusic').mockImplementation((state, nowSec) => {
        observedRefs.push(state);
        lastInput = { ...state };
        origUpdate(state, nowSec);
      });

      s.sim.phase = 'combat';
      s.sim.tide = 8;
      s.sim.hp = s.sim.maxHp;
      s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.5;
      s.sim.turret.overheated = false;
      s.sim.turret.inRedlineZone = false;
      s.sim.ashers = [makeNormalAsher(1, 300), makeNormalAsher(2, 340)];

      // 1. Baseline non-redline combat (50% heat < 70% redline threshold)
      audioCtx.currentTime = 1.0;
      scene.update(0, 16);
      expect(lastInput!.turretInRedline).toBe(false);
      const musicFilter = audioCtx.filters[0]!;
      const baselineFilterHz = musicFilter.frequency.value;
      // Non-redline combat MUST emit 0 redline shimmer bandpass filters (Q = 2.2)
      const baselineRedlineShimmers = audioCtx.filters.filter(
        (f) => f.type === 'bandpass' && Math.abs(f.Q.value - 2.2) < 0.05,
      );
      expect(baselineRedlineShimmers.length).toBe(0);

      // 2. Enter real 70%~90% redline sweet spot (82% heat -> real stepSim derives inRedlineZone = true WITHOUT manual override)
      s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.82;
      s.sim.turret.inRedlineZone = false;
      audioCtx.currentTime = 1.25;
      scene.update(16, 16);
      expect(s.sim.turret.inRedlineZone).toBe(true);
      expect(lastInput!.turretInRedline).toBe(true);
      // Filter lifts significantly above baseline (+14% redline lift on top of intensity cutoff)
      expect(musicFilter.frequency.value).toBeGreaterThan(baselineFilterHz * 1.13);

      // Step through one bar while riding 82% redline heat to verify redline bandpass (Q = 2.2) shimmers spawn end-to-end
      const oscBeforeRedlineRun = audioCtx.oscillators.length;
      const fltBeforeRedlineRun = audioCtx.filters.length;
      for (let step = 1; step <= 20; step += 1) {
        s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.82;
        audioCtx.currentTime = 1.25 + step * 0.1;
        scene.update(16 + step * 16, 16);
      }
      const newRedlineShimmerFilters = audioCtx.filters
        .slice(fltBeforeRedlineRun)
        .filter((f) => f.type === 'bandpass' && Math.abs(f.Q.value - 2.2) < 0.05);
      expect(audioCtx.oscillators.length).toBeGreaterThan(oscBeforeRedlineRun);
      expect(newRedlineShimmerFilters.length).toBeGreaterThan(0);

      // 3. Overheat overrides redline even if inRedlineZone remains true
      s.sim.turret.overheated = true;
      s.sim.turret.inRedlineZone = true;
      audioCtx.currentTime = 3.5;
      scene.update(400, 16);
      expect(lastInput!.turretOverheated).toBe(true);
      expect(lastInput!.turretInRedline).toBe(false);
      expect(musicFilter.frequency.value).toBeCloseTo(480, 0);

      // 4. Zero-GC verification: every single updateMusic call reused the exact same scratch object reference
      expect(observedRefs.length).toBeGreaterThan(10);
      for (let i = 1; i < observedRefs.length; i += 1) {
        expect(observedRefs[i]).toBe(observedRefs[0]);
      }

      scene.events.emit('shutdown');
    });

    it('[M5.9-B] threads zero-GC bunkerCritical (<=25% HP) from AshtideScene.syncAdaptiveMusic() into ProceduralMusicEngine (+4% BPM + mono sub-heartbeat; false at >25% or hp<=0)', () => {
      const { scene, s, audioCtx, soundEngine } = createLiveSceneHarness();

      let lastInput: MusicStateInput | null = null;
      const observedRefs: MusicStateInput[] = [];
      const origUpdate = soundEngine.updateMusic.bind(soundEngine);
      vi.spyOn(soundEngine, 'updateMusic').mockImplementation((state, nowSec) => {
        observedRefs.push(state);
        lastInput = { ...state };
        origUpdate(state, nowSec);
      });

      const isHeartbeatOsc = (osc: MockOscillatorNode): boolean => {
        if (osc.type !== 'sine') {
          return false;
        }
        const ops = osc.frequency.ops;
        const startHz = ops.find((op) => op.op === 'setValueAtTime')?.value ?? osc.frequency.value;
        const endHz = ops.find((op) => op.op === 'exponentialRampToValueAtTime')?.value;
        const isLub = Math.abs(startHz - 52) < 0.01 && endHz !== undefined && Math.abs(endHz - 34) < 0.01;
        const isDub = Math.abs(startHz - 46) < 0.01 && endHz !== undefined && Math.abs(endHz - 32) < 0.01;
        return isLub || isDub;
      };

      s.sim.phase = 'combat';
      s.sim.tide = 8;
      s.sim.maxHp = 100;
      s.sim.hp = 100;
      s.sim.turret.heat = 0;
      s.sim.turret.overheated = false;
      s.sim.turret.inRedlineZone = false;
      s.sim.ashers = [makeNormalAsher(1, 300), makeNormalAsher(2, 340)];

      // 1. Healthy bunker (100% HP) -> bunkerCritical = false, baseline BPM, 0 heartbeats
      audioCtx.currentTime = 1.0;
      scene.update(0, 16);
      expect(lastInput!.bunkerCritical).toBe(false);
      const baseBpm = soundEngine.getMusicTelemetry().bpm;
      expect(baseBpm).toBeGreaterThan(100);
      expect(audioCtx.oscillators.filter(isHeartbeatOsc).length).toBe(0);

      // 2. Just above threshold (26% HP > 25%) -> still bunkerCritical = false
      s.sim.hp = 26;
      audioCtx.currentTime = 1.15;
      scene.update(16, 16);
      expect(lastInput!.bunkerCritical).toBe(false);
      expect(soundEngine.getMusicTelemetry().bpm).toBeCloseTo(baseBpm, 5);

      // 3. Exact critical threshold (25% HP <= 25%) -> bunkerCritical = true, +4% BPM lift, mono heartbeats spawn
      s.sim.hp = 25;
      audioCtx.currentTime = 1.3;
      scene.update(32, 16);
      expect(lastInput!.bunkerCritical).toBe(true);
      expect(soundEngine.getMusicTelemetry().bpm).toBeCloseTo(baseBpm * 1.04, 4);

      const oscStartIdx = audioCtx.oscillators.length;
      for (let step = 1; step <= 28; step += 1) {
        s.sim.hp = 20;
        audioCtx.currentTime = 1.3 + step * 0.08;
        scene.update(32 + step * 16, 16);
      }
      const spawnedHeartbeats = audioCtx.oscillators.slice(oscStartIdx).filter(isHeartbeatOsc);
      expect(spawnedHeartbeats.length).toBeGreaterThanOrEqual(2);
      // Every heartbeat MUST stay strictly mono (gain connects directly to musicFilter with 0 StereoPannerNode)
      const musicFilter = audioCtx.filters[0]!;
      for (const osc of spawnedHeartbeats) {
        const gainNode = osc.connections.find((n): n is MockGainNode => n instanceof MockGainNode);
        expect(gainNode).toBeDefined();
        expect(gainNode!.connections).toContain(musicFilter);
        expect(gainNode!.connections.every((n) => !('pan' in n))).toBe(true);
      }

      // 4. Healing back above 25% HP in live combat cleanly clears bunkerCritical and restores baseline BPM
      s.sim.hp = 40;
      audioCtx.currentTime = 3.85;
      scene.update(484, 16);
      expect(lastInput!.bunkerCritical).toBe(false);
      expect(soundEngine.getMusicTelemetry().bpm).toBeCloseTo(baseBpm, 4);

      // 5. Malformed maxHp (0 / NaN) & dead bunker (hp <= 0) -> bunkerCritical = false (never stays stuck true)
      s.sim.hp = 10;
      s.sim.maxHp = 0;
      audioCtx.currentTime = 4.0;
      scene.update(500, 16);
      expect(lastInput!.bunkerCritical).toBe(false);

      s.sim.maxHp = Number.NaN;
      audioCtx.currentTime = 4.15;
      scene.update(516, 16);
      expect(lastInput!.bunkerCritical).toBe(false);

      s.sim.maxHp = 100;
      s.sim.hp = 0;
      audioCtx.currentTime = 4.3;
      scene.update(532, 16);
      expect(lastInput!.bunkerCritical).toBe(false);

      // 6. Zero-GC verification: every single updateMusic call reused the exact same scratch object reference
      expect(observedRefs.length).toBeGreaterThan(25);
      for (let i = 1; i < observedRefs.length; i += 1) {
        expect(observedRefs[i]).toBe(observedRefs[0]);
      }

      scene.events.emit('shutdown');
    });

    it('maps boss_warning, all 4 Tidebringer Bosses x Forms 1/2/3, Endless Wardens, and bossHpRatio', () => {
      const { scene, s, audioCtx, soundEngine } = createLiveSceneHarness();

      let lastInput: MusicStateInput | null = null;
      const origUpdate = soundEngine.updateMusic.bind(soundEngine);
      vi.spyOn(soundEngine, 'updateMusic').mockImplementation((state, nowSec) => {
        lastInput = { ...state };
        origUpdate(state, nowSec);
      });

      // 1. Pre-arrival Boss Warning before Boss spawns
      s.sim.phase = 'combat';
      s.sim.tide = 5;
      s.sim.ashers = [];
      s.sim.tideState.bossWarningTicksLeft = 60;
      s.sim.tideState.bossWarningName = '铁脊执潮者';
      audioCtx.currentTime = 1.0;
      scene.update(0, 16);
      expect(lastInput!.bossWarningActive).toBe(true);
      expect(lastInput!.bossWarningProgress).toBeGreaterThan(0.4);
      expect(lastInput!.activeBossId).toBe('铁脊执潮者');
      expect(soundEngine.getMusicTelemetry().mode).toBe('boss_warning');

      // 2. All 4 Tidebringer Bosses × Forms 1, 2, 3 + bossHpRatio
      const bossCases: ReadonlyArray<{
        readonly tidebringerId: TidebringerId;
        readonly tide: number;
        readonly name: string;
        readonly bpms: readonly [number, number, number];
      }> = [
        { tidebringerId: 'tidebringer-ironspine', tide: 5, name: '铁脊执潮者', bpms: [118, 124, 132] },
        { tidebringerId: 'tidebringer-veilcaster', tide: 10, name: '灰幕执潮者', bpms: [122, 128, 136] },
        { tidebringerId: 'tidebringer-breachfang', tide: 15, name: '蚀壁执潮者', bpms: [132, 140, 148] },
        { tidebringerId: 'tidebringer-ashencrown', tide: 20, name: '终烬冠王', bpms: [126, 136, 146] },
      ];

      let t = 1.2;
      for (const bc of bossCases) {
        s.sim.tide = bc.tide;
        for (const form of [1, 2, 3] as const) {
          const hpRatio = form === 1 ? 0.9 : form === 2 ? 0.55 : 0.2;
          s.sim.ashers = [
            makeBossAsher(500 + bc.tide * 10 + form, {
              tidebringerId: bc.tidebringerId,
              kind: bc.tidebringerId,
              name: bc.name,
              formIndex: form,
              hp: Math.round(1000 * hpRatio),
              maxHp: 1000,
            }),
          ];
          // Even if sim still had residual warning ticks, living Boss immediately enters 'boss' mode!
          s.sim.tideState.bossWarningTicksLeft = 10;
          t += 0.12;
          audioCtx.currentTime = t;
          scene.update(Math.round(t * 1000), 16);

          const tel = soundEngine.getMusicTelemetry();
          expect(lastInput!.bossWarningActive, `${bc.tidebringerId} f${form}`).toBe(false);
          expect(lastInput!.activeBossHpRatio, `${bc.tidebringerId} f${form} hp`).toBeCloseTo(hpRatio, 2);
          expect(tel.mode, `${bc.tidebringerId} f${form} mode`).toBe('boss');
          expect(tel.bossId, `${bc.tidebringerId} f${form} id`).toBe(bc.tidebringerId);
          expect(tel.bossForm, `${bc.tidebringerId} f${form} form`).toBe(form);
          expect(tel.bpm, `${bc.tidebringerId} f${form} bpm`).toBe(bc.bpms[form - 1]);
        }
      }

      // 3. Endless Wardens (ash_warden_1..4, including formIndex=4 clamped to 3)
      const wardenCases: ReadonlyArray<{
        readonly kind: string;
        readonly expectedId: TidebringerId;
        readonly formIndex: number;
        readonly expectedForm: 1 | 2 | 3;
      }> = [
        { kind: 'ash_warden_1', expectedId: 'tidebringer-ironspine', formIndex: 1, expectedForm: 1 },
        { kind: 'ash_warden_2', expectedId: 'tidebringer-veilcaster', formIndex: 2, expectedForm: 2 },
        { kind: 'ash_warden_3', expectedId: 'tidebringer-breachfang', formIndex: 3, expectedForm: 3 },
        { kind: 'ash_warden_4', expectedId: 'tidebringer-ashencrown', formIndex: 4, expectedForm: 3 },
      ];

      for (const wc of wardenCases) {
        s.sim.tide = 25;
        s.sim.ashers = [
          makeBossAsher(900 + wc.formIndex, {
            kind: wc.kind,
            name: '灰狱领主',
            formIndex: wc.formIndex,
            hp: 600,
            maxHp: 1000,
          }),
        ];
        t += 0.12;
        audioCtx.currentTime = t;
        scene.update(Math.round(t * 1000), 16);
        const tel = soundEngine.getMusicTelemetry();
        expect(tel.mode, wc.kind).toBe('boss');
        expect(tel.bossId, wc.kind).toBe(wc.expectedId);
        expect(tel.bossForm, wc.kind).toBe(wc.expectedForm);
      }

      scene.events.emit('shutdown');
    });

    it('maps climax_outro (detonation -> tide_recede -> settlement/victory), defeat, startNewRun reset, and blur/visibility/pause/shutdown lifecycle', () => {
      const { scene, s, audioCtx, soundEngine } = createLiveSceneHarness();

      // Start in active combat
      s.sim.phase = 'combat';
      s.sim.tide = 20;
      audioCtx.currentTime = 1.0;
      scene.update(0, 16);
      expect(soundEngine.getMusicTelemetry().mode).toBe('combat');

      // 1. Tide 20 Grand Climax Outro: Act 1 detonation -> Act 2 tide_recede -> Act 3 settlement (victory)
      s.sim.phase = 'victory';
      s.climaxVictoryOutro.start(true);
      audioCtx.currentTime = 1.2;
      scene.update(16, 16);
      expect(s.climaxVictoryOutro.getSnapshot().act).toBe('detonation');
      expect(soundEngine.getMusicTelemetry().mode).toBe('climax_outro');
      expect(soundEngine.getMusicTelemetry().playing).toBe(false);

      // Advance climax outro past 1500ms into Act 2 'tide_recede'
      s.climaxVictoryOutro.update(1650, s.accessibility);
      expect(s.climaxVictoryOutro.getSnapshot().act).toBe('tide_recede');
      audioCtx.currentTime = 2.8;
      scene.update(1700, 16);
      expect(soundEngine.getMusicTelemetry().mode).toBe('climax_outro');
      expect(soundEngine.getMusicTelemetry().playing).toBe(true);
      expect(soundEngine.getMusicTelemetry().bpm).toBe(68);

      // Skip to Act 3 'settlement' -> transitions cleanly to 'victory' mode
      s.climaxVictoryOutro.skipToSettlement();
      expect(s.climaxVictoryOutro.getSnapshot().act).toBe('settlement');
      audioCtx.currentTime = 3.2;
      scene.update(2000, 16);
      expect(soundEngine.getMusicTelemetry().mode).toBe('victory');
      expect(soundEngine.getMusicTelemetry().bpm).toBe(72);

      // 2. Defeat -> mode 'defeat', bpm 0, decay pad triggered
      s.climaxVictoryOutro.reset();
      s.sim.phase = 'defeat';
      audioCtx.currentTime = 3.6;
      scene.update(2100, 16);
      expect(soundEngine.getMusicTelemetry().mode).toBe('defeat');
      expect(soundEngine.getMusicTelemetry().bpm).toBe(0);
      expect(soundEngine.getMusicTelemetry().activeMusicVoices).toBeGreaterThan(0);

      // 3. startNewRun() invokes soundEngine.resetMusic() and clears prior voices cleanly
      const resetSpy = vi.spyOn(soundEngine, 'resetMusic');
      s.startNewRun(999);
      expect(resetSpy).toHaveBeenCalledTimes(1);
      expect(soundEngine.getMusicTelemetry().mode).toBe('silent');
      expect(soundEngine.getMusicTelemetry().activeMusicVoices).toBe(0);

      // Resume playback in new run
      audioCtx.currentTime = 4.0;
      scene.update(2200, 16);
      expect(soundEngine.getMusicTelemetry().mode).toBe('combat');
      expect(soundEngine.getMusicTelemetry().playing).toBe(true);

      // 4. [P1-3] Window blur suspends music AND stays suspended across subsequent frames until focus!
      const suspendSpy = vi.spyOn(soundEngine, 'suspendMusic');
      env.winObj.dispatch('blur');
      expect(suspendSpy).toHaveBeenCalledTimes(1);
      expect(soundEngine.getMusicTelemetry().playing).toBe(false);

      // Multiple frames while blurred MUST keep music suspended (zero 16ms stutter/resume!)
      for (let i = 1; i <= 3; i += 1) {
        audioCtx.currentTime = 4.0 + i * 0.05;
        scene.update(2200 + i * 16, 16);
        expect(soundEngine.getMusicTelemetry().playing, `blurred frame ${i}`).toBe(false);
      }

      // Focus restores playback seamlessly on next update()
      env.winObj.dispatch('focus');
      audioCtx.currentTime = 4.25;
      scene.update(2300, 16);
      expect(soundEngine.getMusicTelemetry().playing).toBe(true);

      // User keydown interaction while blurred also clears windowBlurred and resumes cleanly
      env.winObj.dispatch('blur');
      expect(soundEngine.getMusicTelemetry().playing).toBe(false);
      env.winObj.dispatch('keydown');
      audioCtx.currentTime = 4.32;
      scene.update(2332, 16);
      expect(soundEngine.getMusicTelemetry().playing).toBe(true);

      // 5. Document visibilitychange (hidden=true) -> suspends and stays suspended while hidden
      env.docObj.hidden = true;
      env.dispatchDocument('visibilitychange');
      expect(suspendSpy).toHaveBeenCalledTimes(3);
      expect(soundEngine.getMusicTelemetry().playing).toBe(false);
      audioCtx.currentTime = 4.4;
      scene.update(2400, 16);
      expect(soundEngine.getMusicTelemetry().playing).toBe(false);

      // Tab returns visible -> resumes on next update()
      env.docObj.hidden = false;
      env.dispatchDocument('visibilitychange');
      audioCtx.currentTime = 4.6;
      scene.update(2500, 16);
      expect(soundEngine.getMusicTelemetry().playing).toBe(true);

      // 6. Phaser Scene PAUSE event -> suspends cleanly
      s.events.emit('pause');
      expect(suspendSpy).toHaveBeenCalledTimes(4);
      expect(soundEngine.getMusicTelemetry().playing).toBe(false);

      // Resume, then Scene SHUTDOWN -> disposes SFX + music with zero leaked nodes
      audioCtx.currentTime = 4.8;
      scene.update(2600, 16);
      expect(soundEngine.getMusicTelemetry().playing).toBe(true);

      const musicFilter = audioCtx.filters[0]!;
      const musicDuckGain = audioCtx.gains[2]!;
      const musicBus = audioCtx.gains[3]!;

      s.events.emit('shutdown');
      expect(soundEngine.getMusicTelemetry().initialized).toBe(false);
      expect(soundEngine.getMusicTelemetry().playing).toBe(false);
      expect(soundEngine.getMusicTelemetry().activeMusicVoices).toBe(0);
      expect(musicFilter.disconnectCount).toBeGreaterThanOrEqual(1);
      expect(musicDuckGain.disconnectCount).toBeGreaterThanOrEqual(1);
      expect(musicBus.disconnectCount).toBeGreaterThanOrEqual(1);

      assertExponentialRampIronLaw(audioCtx);
    });

    it('[P2-6 & P2-7] gates stale walk-in bossWarningActive when ticksUntilSpawn === 0 and resolves pending non-canonical boss IDs via Chinese name', () => {
      const { scene, s, audioCtx, soundEngine } = createLiveSceneHarness();

      let lastInput: MusicStateInput | null = null;
      const origUpdate = soundEngine.updateMusic.bind(soundEngine);
      vi.spyOn(soundEngine, 'updateMusic').mockImplementation((state, nowSec) => {
        lastInput = { ...state };
        origUpdate(state, nowSec);
      });

      // [P2-6] Boss burst-killed during walk-in: warningActive still true, ticksUntilSpawn === 0, activeBoss === null
      s.sim.phase = 'combat';
      s.sim.tide = 5;
      s.sim.ashers = [];
      s.sim.tideState.bossWarningTicksLeft = 0;
      const warnState = s.bossPresentation.getState().warning;
      warnState.warningActive = true;
      warnState.ticksUntilSpawn = 0;
      warnState.warningProgress = 1;

      audioCtx.currentTime = 1.0;
      // Avoid bossPresentation.update resetting warningActive by calling syncAdaptiveMusic via update in hitstop/steady frame
      // Actually call update() with delta=0? No, bossPresentation.update runs even at delta=0; verify directly with a pending boss warning mock:
      // Let's keep bossPresentation.update() from clearing our simulated stale walk-in state by spying on update once.
      const presSpy = vi
        .spyOn(s.bossPresentation as unknown as { update: (...args: unknown[]) => unknown }, 'update')
        .mockReturnValue(s.bossPresentation.getState());
      scene.update(0, 16);
      presSpy.mockRestore();

      expect(lastInput!.bossWarningActive).toBe(false);
      expect(soundEngine.getMusicTelemetry().mode).toBe('combat');

      // [P2-7] Pending Boss with non-canonical sp.id ('custom_warden_boss') and recognized Chinese sp.name ('灰幕执潮者')
      s.sim.phase = 'combat';
      s.sim.tide = 10;
      s.sim.ashers = [];
      s.sim.tideState.bossWarningTicksLeft = 60;
      s.sim.tideState.bossWarningName = '';
      s.sim.tideState.pendingSpawns = [
        {
          spawnAtTick: s.sim.tideState.tideTick + 60,
          laneX: 640,
          spec: {
            id: 'custom_warden_boss',
            name: '灰幕执潮者',
            archetype: 'warden',
            maxHp: 1200,
            maxShield: 300,
            armor: 20,
            speed: 18,
            radius: 44,
            contactDamage: 20,
            reward: 100,
            isBoss: true,
            formIndex: 1,
          },
        },
      ];
      audioCtx.currentTime = 1.2;
      scene.update(16, 16);
      expect(lastInput!.bossWarningActive).toBe(true);
      expect(lastInput!.activeBossId).toBe('灰幕执潮者');
      expect(soundEngine.getMusicTelemetry().mode).toBe('boss_warning');

      scene.events.emit('shutdown');
    });

    it('[P1-4] leaves zero leaked blur/focus/visibilitychange/pause/shutdown/destroy listeners across startNewRun(), re-entrant create(), and shutdown/destroy', () => {
      const { scene, s, soundEngine } = createLiveSceneHarness();

      expect(env.windowListeners.get('blur')?.size ?? 0).toBe(1);
      expect(env.windowListeners.get('focus')?.size ?? 0).toBe(1);
      expect(env.documentListeners.get('visibilitychange')?.size ?? 0).toBe(1);
      expect(s.events.listenerCount('pause')).toBe(1);
      expect(s.events.listenerCount('shutdown')).toBe(1);
      expect(s.events.listenerCount('destroy')).toBe(1);

      // Multiple startNewRun() calls must not add duplicate listeners
      s.startNewRun(101);
      s.startNewRun(102);
      s.startNewRun(103);
      expect(env.windowListeners.get('blur')?.size ?? 0).toBe(1);
      expect(env.windowListeners.get('focus')?.size ?? 0).toBe(1);
      expect(env.documentListeners.get('visibilitychange')?.size ?? 0).toBe(1);
      expect(s.events.listenerCount('pause')).toBe(1);
      expect(s.events.listenerCount('shutdown')).toBe(1);
      expect(s.events.listenerCount('destroy')).toBe(1);

      // Re-entrant create() without prior shutdown must clean up previous listeners (size stays 1)
      scene.create();
      expect(env.windowListeners.get('blur')?.size ?? 0).toBe(1);
      expect(env.windowListeners.get('focus')?.size ?? 0).toBe(1);
      expect(env.documentListeners.get('visibilitychange')?.size ?? 0).toBe(1);
      expect(s.events.listenerCount('pause')).toBe(1);
      expect(s.events.listenerCount('shutdown')).toBe(1);
      expect(s.events.listenerCount('destroy')).toBe(1);

      // Attach a fresh spy on the post-create soundEngine, then trigger shutdown
      const postCreateSuspendSpy = vi.spyOn(s.soundEngine, 'suspendMusic');
      const preCreateSuspendSpy = vi.spyOn(soundEngine, 'suspendMusic');
      s.events.emit('shutdown');

      expect(env.windowListeners.get('blur')?.size ?? 0).toBe(0);
      expect(env.windowListeners.get('focus')?.size ?? 0).toBe(0);
      expect(env.documentListeners.get('visibilitychange')?.size ?? 0).toBe(0);
      expect(s.events.listenerCount('pause')).toBe(0);
      expect(s.events.listenerCount('shutdown')).toBe(0);
      expect(s.events.listenerCount('destroy')).toBe(0);

      // Post-shutdown events MUST NOT invoke suspendMusic
      env.winObj.dispatch('blur');
      env.winObj.dispatch('focus');
      env.docObj.hidden = true;
      env.dispatchDocument('visibilitychange');
      s.events.emit('pause');
      expect(postCreateSuspendSpy).not.toHaveBeenCalled();
      expect(preCreateSuspendSpy).not.toHaveBeenCalled();

      // Also verify destroy lifecycle path cleans up all listeners identically
      env.docObj.hidden = false;
      scene.create();
      expect(env.windowListeners.get('blur')?.size ?? 0).toBe(1);
      expect(env.windowListeners.get('focus')?.size ?? 0).toBe(1);
      expect(env.documentListeners.get('visibilitychange')?.size ?? 0).toBe(1);
      expect(s.events.listenerCount('pause')).toBe(1);
      expect(s.events.listenerCount('shutdown')).toBe(1);
      expect(s.events.listenerCount('destroy')).toBe(1);
      s.events.emit('destroy');
      expect(env.windowListeners.get('blur')?.size ?? 0).toBe(0);
      expect(env.windowListeners.get('focus')?.size ?? 0).toBe(0);
      expect(env.documentListeners.get('visibilitychange')?.size ?? 0).toBe(0);
      expect(s.events.listenerCount('pause')).toBe(0);
      expect(s.events.listenerCount('shutdown')).toBe(0);
      expect(s.events.listenerCount('destroy')).toBe(0);
    });

    it('[Audit P1-3] preserves host-suspended music state across resetMusic() while muted and across AshtideScene.startNewRun() while windowBlurred/tabHidden so P3/P4 SFX emit 0 duck ops', () => {
      // (a) Engine level: setMuted(true) -> resetMusic() must keep musicSuspendedByHost=true
      const ctx = new MockAudioContext();
      const engine = new ProceduralSoundEngine({
        contextFactory: () => ctx,
        seed: 0x33210,
      });
      engine.unlock();
      ctx.currentTime = 1.0;
      engine.updateMusic(makeMusicState({ phase: 'combat', tide: 5 }), 1.0);
      expect(engine.getMusicTelemetry().playing).toBe(true);

      engine.setMuted(true);
      engine.resetMusic();
      const internals = engine as unknown as { musicSuspendedByHost: boolean };
      expect(internals.musicSuspendedByHost).toBe(true);
      engine.dispose();

      // (b) Scene level: windowBlurred=true -> startNewRun() (which calls resetMusic()) -> P3/P4 SFX BEFORE next update() MUST NOT write duck ops!
      const { scene, s, audioCtx, soundEngine } = createLiveSceneHarness();
      audioCtx.currentTime = 1.0;
      scene.update(16, 16);
      expect(soundEngine.getMusicTelemetry().playing).toBe(true);
      const sceneDuckGain = audioCtx.gains[2]!;

      env.winObj.dispatch('blur');
      expect(soundEngine.getMusicTelemetry().playing).toBe(false);

      // startNewRun() calls resetMusic() while window is STILL blurred
      s.startNewRun(202);
      const opsBeforeP3WhileBlurred = sceneDuckGain.gain.ops.length;
      audioCtx.currentTime = 1.3;
      expect(soundEngine.playTurretHit()).toBe(true);
      audioCtx.currentTime = 1.4;
      expect(soundEngine.playBossSpawn('铁脊执潮者')).toBe(true);
      expect(sceneDuckGain.gain.ops.length).toBe(opsBeforeP3WhileBlurred);
      expect(soundEngine.getMusicTelemetry().duckGain).toBe(1);

      // Focus returns -> next update() resumes music cleanly
      env.winObj.dispatch('focus');
      audioCtx.currentTime = 1.6;
      scene.update(64, 16);
      expect(soundEngine.getMusicTelemetry().playing).toBe(true);

      s.events.emit('shutdown');
    });

    it('[R3 Audit P1-1] preserves host-suspended music state across suspendMusic()/tabHidden/Phaser pause -> resetMusic()/startNewRun() with zero spurious duck or bus ramp ops', () => {
      // (a) suspendMusic() -> resetMusic() on unmuted running context
      {
        const ctx = new MockAudioContext();
        const engine = new ProceduralSoundEngine({
          contextFactory: () => ctx,
          seed: 0x33211,
        });
        engine.unlock();
        ctx.currentTime = 1.0;
        engine.updateMusic(makeMusicState({ phase: 'combat', tide: 5 }), 1.0);
        expect(engine.getMusicTelemetry().playing).toBe(true);
        const duckGainNode = ctx.gains[2]!;
        const musicBus = ctx.gains[3]!;

        ctx.currentTime = 1.1;
        engine.suspendMusic(1.1);
        const busOpsAfterSuspend = musicBus.gain.ops.length;

        // resetMusic() while host-suspended MUST NOT clear musicSuspendedByHost or spam duplicate bus ramps
        engine.resetMusic();
        expect(musicBus.gain.ops.length).toBe(busOpsAfterSuspend);
        const duckOpsAfterReset = duckGainNode.gain.ops.length;

        ctx.currentTime = 1.2;
        expect(engine.playTurretHit()).toBe(true);
        expect(engine.playBossSpawn('铁脊执潮者')).toBe(true);
        expect(duckGainNode.gain.ops.length).toBe(duckOpsAfterReset);
        expect(engine.getMusicTelemetry().duckGain).toBe(1);

        // setMusicVolume(0.6) while still suspended MUST emit 0 bus ops
        engine.setMusicVolume(0.6);
        expect(musicBus.gain.ops.length).toBe(busOpsAfterSuspend);

        // Next active updateMusic() cleanly resumes
        ctx.currentTime = 1.5;
        engine.updateMusic(makeMusicState({ phase: 'combat', tide: 5 }), 1.5);
        expect(engine.getMusicTelemetry().playing).toBe(true);
        engine.dispose();
      }

      // (b) updateMusic({ tabHidden: true }) -> resetMusic()
      {
        const ctx = new MockAudioContext();
        const engine = new ProceduralSoundEngine({
          contextFactory: () => ctx,
          seed: 0x33212,
        });
        engine.unlock();
        ctx.currentTime = 1.0;
        engine.updateMusic(makeMusicState({ phase: 'combat', tide: 5 }), 1.0);
        const duckGainNode = ctx.gains[2]!;
        const musicBus = ctx.gains[3]!;

        ctx.currentTime = 1.1;
        engine.updateMusic(makeMusicState({ phase: 'combat', tide: 5, tabHidden: true }), 1.1);
        const busOpsAfterHide = musicBus.gain.ops.length;

        engine.resetMusic();
        const duckOpsAfterReset = duckGainNode.gain.ops.length;
        ctx.currentTime = 1.2;
        expect(engine.playTurretHit()).toBe(true);
        engine.setMusicVolume(0.5);
        expect(duckGainNode.gain.ops.length).toBe(duckOpsAfterReset);
        expect(musicBus.gain.ops.length).toBe(busOpsAfterHide);
        engine.dispose();
      }

      // (c) Phaser PAUSE -> startNewRun() (on unblurred visible tab) keeps music suspended until next update()
      {
        const { scene, s, audioCtx, soundEngine } = createLiveSceneHarness();
        audioCtx.currentTime = 1.0;
        scene.update(16, 16);
        expect(soundEngine.getMusicTelemetry().playing).toBe(true);
        const duckGain = audioCtx.gains[2]!;
        const musicBus = audioCtx.gains[3]!;

        s.events.emit('pause');
        const busOpsAfterPause = musicBus.gain.ops.length;

        s.startNewRun(303);
        const duckOpsAfterRestart = duckGain.gain.ops.length;
        audioCtx.currentTime = 1.25;
        expect(soundEngine.playTurretHit()).toBe(true);
        soundEngine.setMusicVolume(0.55);
        expect(duckGain.gain.ops.length).toBe(duckOpsAfterRestart);
        expect(musicBus.gain.ops.length).toBe(busOpsAfterPause);

        s.events.emit('shutdown');
      }
    });

    it('[R4 Cross-System Audit P2-4] P3 sidechain ducking recovers cleanly after P4 heavy duck even when ctx.currentTime exceeds MAX_SAFE_MUSIC_TIME_SEC', () => {
      const audioCtx = new MockAudioContext();
      // Above MAX_SAFE_MUSIC_TIME_SEC (31_535_940), below MAX_SAFE_SCHEDULE_TIME_SEC (1e9)
      audioCtx.currentTime = 40_000_000;
      const engine = new ProceduralSoundEngine({
        contextFactory: () => audioCtx,
      });
      engine.unlock();
      engine.updateMusic(
        {
          phase: 'combat',
          tide: 5,
          armoryOpen: false,
          showcaseOpen: false,
          bossWarningActive: false,
          bossWarningProgress: 0,
          activeBossId: null,
          activeBossForm: 1,
          activeBossHpRatio: 1,
          combatIntensity: 0.7,
          turretOverheated: false,
          climaxOutroAct: 'idle',
          tabHidden: false,
        },
        audioCtx.currentTime,
      );

      // Music duckGain is created right after voiceBus (0) & masterGain (1) -> gains[2]
      const duckGain = audioCtx.gains[2]!;
      expect(engine.playBossSpawn('ironspine_horn')).toBe(true);
      const opsAfterHeavyDuck = duckGain.gain.ops.length;

      // Advance 2 seconds (> 0.465s heavy duck window) while still above MAX_SAFE_MUSIC_TIME_SEC
      audioCtx.currentTime = 40_000_002;
      expect(engine.playTurretHit('breach')).toBe(true);
      // P3 SFX MUST NOT be permanently locked out of sidechain ducking!
      expect(duckGain.gain.ops.length).toBeGreaterThan(opsAfterHeavyDuck);

      engine.dispose();
    });

    it('[Red-Team Finding #1 & #5] rescans sim.ashers on stepSim frames that trigger hitstop (immediate M5.11 boss form escalation), resets musicStateScratch on startNewRun, and uses 90-tick Endless warning lead', () => {
      const { scene, s, audioCtx, soundEngine } = createLiveSceneHarness();
      const extra = s as unknown as {
        musicStateScratch: {
          activeBossId: string | null;
          activeBossForm: 1 | 2 | 3;
          activeBossHpRatio: number;
          combatIntensity: number;
          bossWarningActive: boolean;
          bossWarningProgress: number;
        };
        hitstopController: { trigger(kind: 'crit' | 'overheat' | 'boss_kill'): void; isFrozen: boolean };
        startNewRun(seed: number): void;
        syncAdaptiveMusic(): void;
      };

      let lastInput: MusicStateInput | null = null;
      const origUpdate = soundEngine.updateMusic.bind(soundEngine);
      vi.spyOn(soundEngine, 'updateMusic').mockImplementation((state, nowSec) => {
        lastInput = { ...state };
        origUpdate(state, nowSec);
      });

      // 1. Seed Form-1 Ironspine Boss in combat so hasMusicAsherScan = true and music enters 'boss' form 1
      s.sim.phase = 'combat';
      s.sim.tide = 5;
      s.sim.tideState.pendingSpawns = [];
      const boss = makeBossAsher(7701, {
        tidebringerId: 'tidebringer-ironspine',
        kind: 'tidebringer-ironspine',
        name: '铁脊执潮者',
        formIndex: 1,
        hp: 650,
        maxHp: 1000,
      });
      s.sim.ashers = [boss];
      audioCtx.currentTime = 1.0;
      scene.update(16, 16);
      expect(soundEngine.getMusicTelemetry().mode).toBe('boss');
      expect(soundEngine.getMusicTelemetry().bossForm).toBe(1);

      // 2. On the next update() frame, a real stepSim tick runs (dt=20ms >= FIXED_DT_MS),
      //    mutates boss.formIndex -> 2 AND triggers hitstop (e.g. crit/boss_phase_change freeze on same frame)!
      boss.formIndex = 2;
      boss.hp = 520;
      // Inject a crit projectile hit on the boss to trigger real crit hitstop during consumeSimEvents, OR trigger hitstop inside consumeSimEvents
      const origConsume = (s as unknown as { consumeSimEvents(ev: unknown[]): void }).consumeSimEvents.bind(s);
      vi.spyOn(s as unknown as { consumeSimEvents(ev: unknown[]): void }, 'consumeSimEvents').mockImplementation((ev: unknown[]) => {
        origConsume(ev);
        extra.hitstopController.trigger('crit');
      });

      audioCtx.currentTime = 1.05;
      scene.update(36, 20);

      // MUST rescan sim.ashers on the stepSim frame even though hitstop froze on the same frame!
      expect(extra.hitstopController.isFrozen).toBe(true);
      expect(lastInput!.activeBossForm).toBe(2);
      expect(soundEngine.getMusicTelemetry().bossForm).toBe(2);

      // 3. startNewRun() MUST immediately clear stale musicStateScratch boss fields
      extra.startNewRun(4242);
      expect(extra.musicStateScratch.activeBossId).toBeNull();
      expect(extra.musicStateScratch.activeBossForm).toBe(1);
      expect(extra.musicStateScratch.combatIntensity).toBe(0);

      // 4. Endless Boss Tide 25 uses 90-tick warning lead (not 120-tick): at 90 ticks left progress === 0, at 45 ticks left progress === 0.5
      s.sim.phase = 'combat';
      s.sim.tide = 25;
      s.sim.ashers = [];
      s.sim.tideState.pendingSpawns = [];
      s.sim.tideState.bossWarningTicksLeft = 90;
      s.sim.tideState.bossWarningName = '';
      extra.syncAdaptiveMusic();
      expect(lastInput!.bossWarningActive).toBe(true);
      expect(lastInput!.bossWarningProgress).toBeCloseTo(0, 5);

      s.sim.tideState.bossWarningTicksLeft = 45;
      extra.syncAdaptiveMusic();
      expect(lastInput!.bossWarningProgress).toBeCloseTo(0.5, 5);

      scene.events.emit('shutdown');
    });

    it('[Audit 44215f05 Finding #2 P1] preserves boss_warning mode during hitstop frozen frames without premature boss switch or spurious M5.13 defeat cadence', () => {
      const { scene, s, audioCtx, soundEngine } = createLiveSceneHarness();
      const extra = s as unknown as {
        musicStateScratch: {
          activeBossId: string | null;
          bossWarningActive: boolean;
        };
        frameHitstopFrozen: boolean;
        syncAdaptiveMusicAllowAsherScan: boolean;
        syncAdaptiveMusic(): void;
      };

      let lastInput: MusicStateInput | null = null;
      const origUpdateMusic = soundEngine.updateMusic.bind(soundEngine);
      vi.spyOn(soundEngine, 'updateMusic').mockImplementation((input) => {
        lastInput = { ...input };
        origUpdateMusic(input);
      });

      // 1. Live combat during Tide 5 boss_warning (approaching Ironspine pending, NO live boss in sim.ashers)
      s.sim.phase = 'combat';
      s.sim.tide = 5;
      s.sim.ashers = [];
      s.sim.tideState.bossWarningTicksLeft = 60;
      s.sim.tideState.bossWarningName = '执潮者·铁脊';
      s.sim.tideState.pendingSpawns = [
        {
          atTick: 120,
          spec: {
            id: 'tidebringer-ironspine',
            name: '执潮者·铁脊',
            isBoss: true,
            tidebringerId: 'tidebringer-ironspine',
          },
        } as unknown as (typeof s.sim.tideState.pendingSpawns)[number],
      ];

      audioCtx.currentTime = 1.0;
      extra.frameHitstopFrozen = false;
      extra.syncAdaptiveMusicAllowAsherScan = true;
      extra.syncAdaptiveMusic();

      expect(lastInput!.bossWarningActive).toBe(true);
      expect(lastInput!.activeBossId).toBe('tidebringer-ironspine');
      expect(soundEngine.getMusicTelemetry().mode).toBe('boss_warning');

      // 2. Escort kill triggers hitstop frozen frame (reuseFrozenAsherScan === true)
      audioCtx.currentTime = 1.02;
      extra.frameHitstopFrozen = true;
      extra.syncAdaptiveMusicAllowAsherScan = false;
      extra.syncAdaptiveMusic();

      // MUST stay in boss_warning — MUST NOT conflate approaching warning bossId with a live boss!
      expect(lastInput!.bossWarningActive, 'hitstop frozen frame keeps bossWarningActive=true').toBe(true);
      expect(soundEngine.getMusicTelemetry().mode, 'hitstop frozen frame stays in boss_warning').toBe('boss_warning');

      // 3. Unfreeze & clear warning without ever spawning a live boss -> must enter combat with 0 spurious M5.13 cadence hits
      const oscCountBeforeUnfreeze = audioCtx.oscillators.length;
      audioCtx.currentTime = 1.04;
      extra.frameHitstopFrozen = false;
      extra.syncAdaptiveMusicAllowAsherScan = true;
      s.sim.tideState.bossWarningTicksLeft = 0;
      s.sim.tideState.bossWarningName = '';
      s.sim.tideState.pendingSpawns = [];
      extra.syncAdaptiveMusic();

      expect(soundEngine.getMusicTelemetry().mode).toBe('combat');
      // Inspect newly created oscillators: zero M5.13 cadence triangles (220Hz/329.63Hz) should be triggered
      const newOscs = audioCtx.oscillators.slice(oscCountBeforeUnfreeze);
      const spuriousCadence = newOscs.filter(
        (o) =>
          o.type === 'triangle' &&
          Math.abs((o.frequency.ops[0]?.value ?? o.frequency.value) - 220) < 1,
      );
      expect(spuriousCadence.length, 'zero spurious M5.13 defeat cadence after warning hitstop').toBe(0);

      scene.events.emit('shutdown');
    });
  });

  // ==========================================================================
  // 4. Static Hygiene Invariants across ALL Touched src/ Files
  // ==========================================================================
  describe('4. Static hygiene invariants across all M3.3 touched src/ files', () => {
    const audioFiles = [
      'src/audio/index.ts',
      'src/audio/musicEngine.ts',
      'src/audio/soundEngine.ts',
    ] as const;

    const allTouchedFiles = [...audioFiles, 'src/game/AshtideScene.ts'] as const;

    it('forbids standalone/camelCase wave & zombie terminology across all touched src/ files', () => {
      const forbiddenStandaloneOrZombie =
        /(?:^|[^a-z])waves?(?:[^a-z]|$)|\bzombies?\b|僵尸|丧尸/i;
      const forbiddenCamelWave =
        /\b[wW]aves?(?!Shaper)[A-Z0-9_]|[a-z](?<!Periodic)Waves?(?!Shaper)(?![a-z])/;

      for (const relPath of allTouchedFiles) {
        const src = readFileSync(resolve(process.cwd(), relPath), 'utf8');
        expect(src, `${relPath} standalone wave/zombie`).not.toMatch(forbiddenStandaloneOrZombie);
        expect(src, `${relPath} camelCase wave`).not.toMatch(forbiddenCamelWave);
      }
    });

    it('forbids any, setTargetAtTime, for..of (in soundEngine), @ts-ignore, eslint-disable, console.log, and Math.random in src/audio/', () => {
      for (const relPath of audioFiles) {
        const src = readFileSync(resolve(process.cwd(), relPath), 'utf8');
        expect(src, `${relPath} any`).not.toMatch(/\bany\b/);
        expect(src, `${relPath} setTargetAtTime`).not.toContain('setTargetAtTime');
        expect(src, `${relPath} forbidden directives/APIs`).not.toMatch(
          /@ts-ignore|eslint-disable|console\.log|Math\.random/,
        );
      }
      const soundSrc = readFileSync(resolve(process.cwd(), 'src/audio/soundEngine.ts'), 'utf8');
      expect(soundSrc, 'soundEngine.ts zero for..of').not.toMatch(/\bfor\s*\([^)]*\bof\b/);
    });

    it('enforces zero-GC pre-allocated scratch usage inside AshtideScene.syncAdaptiveMusic()', () => {
      const sceneSrc = readFileSync(resolve(process.cwd(), 'src/game/AshtideScene.ts'), 'utf8');
      const start = sceneSrc.indexOf('\n  private syncAdaptiveMusic(): void {');
      expect(start).toBeGreaterThan(-1);
      const end = sceneSrc.indexOf('\n  private getSimPhase(): SimPhase {', start);
      expect(end).toBeGreaterThan(start);
      const body = sceneSrc.slice(start, end);

      expect(body).toContain('this.musicStateScratch');
      expect(body).toContain('engine.updateMusic(scratch)');
      expect(body).not.toMatch(/updateMusic\s*\(\s*\{/);
      expect(body).not.toMatch(/\bnew\s+(?:Array|Map|Set|Float32Array)\b/);
    });
  });
});
