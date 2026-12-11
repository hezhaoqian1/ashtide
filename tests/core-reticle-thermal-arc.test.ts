import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ProceduralSoundEngine,
  type AudioBufferLike,
  type AudioBufferSourceNodeLike,
  type AudioContextLike,
  type AudioContextStateLike,
  type AudioNodeLike,
  type AudioParamLike,
  type BiquadFilterNodeLike,
  type DynamicsCompressorNodeLike,
  type GainNodeLike,
  type OscillatorNodeLike,
} from '../src/audio/index.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import type { TurretId } from '../src/data/types.ts';
import { DEFAULT_ACCESSIBILITY, type AccessibilitySettings } from '../src/render/config.ts';
import {
  DEFAULT_ASHER_SPEC,
  TICK_RATE,
  TURRET_X,
  createSimState,
  stepSim,
  turretDefToCreateSimOptions,
  type AsherSpec,
  type SimState,
  type TideConfig,
} from '../src/sim/index.ts';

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
    public width = 60;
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

  interface StrokePathRec {
    readonly width: number;
    readonly color: number;
    readonly alpha: number;
    readonly closed: boolean;
    readonly points: ReadonlyArray<{ readonly x: number; readonly y: number }>;
  }

  class StubGraphics {
    public currentFillColor = 0;
    public currentFillAlpha = 1;
    public currentLineWidth = 1;
    public currentLineColor = 0;
    public currentLineAlpha = 1;
    public recordTriangles = false;
    public recordPaths = false;
    public strokePathCalls = 0;
    public fillPathCalls = 0;
    public arcCalls = 0;
    private currentPath: Array<{ x: number; y: number }> = [];
    private currentClosed = false;
    public readonly rects: Array<{
      x: number;
      y: number;
      w: number;
      h: number;
      color: number;
      alpha: number;
    }> = [];
    public readonly triangles: Array<{
      x0: number;
      y0: number;
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      color: number;
      alpha: number;
    }> = [];
    public readonly strokedPaths: StrokePathRec[] = [];
    public readonly filledPaths: Array<ReadonlyArray<{ readonly x: number; readonly y: number }>> = [];
    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public clear(): this {
      this.rects.length = 0;
      this.triangles.length = 0;
      this.strokedPaths.length = 0;
      this.filledPaths.length = 0;
      this.currentPath = [];
      this.currentClosed = false;
      this.strokePathCalls = 0;
      this.fillPathCalls = 0;
      this.arcCalls = 0;
      return this;
    }
    public fillStyle(color = 0, alpha = 1): this {
      this.currentFillColor = color;
      this.currentFillAlpha = alpha;
      return this;
    }
    public lineStyle(width = 1, color = 0, alpha = 1): this {
      this.currentLineWidth = width;
      this.currentLineColor = color;
      this.currentLineAlpha = alpha;
      return this;
    }
    public fillRect(x = 0, y = 0, w = 0, h = 0): this {
      if (this.recordTriangles) {
        this.rects.push({
          x,
          y,
          w,
          h,
          color: this.currentFillColor,
          alpha: this.currentFillAlpha,
        });
      }
      return this;
    }
    public strokeRect(): this { return this; }
    public fillTriangle(
      x0 = 0,
      y0 = 0,
      x1 = 0,
      y1 = 0,
      x2 = 0,
      y2 = 0,
    ): this {
      if (this.recordTriangles) {
        this.triangles.push({
          x0,
          y0,
          x1,
          y1,
          x2,
          y2,
          color: this.currentFillColor,
          alpha: this.currentFillAlpha,
        });
      }
      return this;
    }
    public arc(): this {
      this.arcCalls += 1;
      return this;
    }
    public beginPath(): this {
      this.currentPath = [];
      this.currentClosed = false;
      return this;
    }
    public moveTo(x = 0, y = 0): this {
      if (this.recordPaths) {
        this.currentPath.push({ x, y });
      }
      return this;
    }
    public lineTo(x = 0, y = 0): this {
      if (this.recordPaths) {
        this.currentPath.push({ x, y });
      }
      return this;
    }
    public closePath(): this {
      this.currentClosed = true;
      return this;
    }
    public strokePath(): this {
      this.strokePathCalls += 1;
      if (this.recordPaths) {
        this.strokedPaths.push({
          width: this.currentLineWidth,
          color: this.currentLineColor,
          alpha: this.currentLineAlpha,
          closed: this.currentClosed,
          points: [...this.currentPath],
        });
      }
      return this;
    }
    public fillPath(): this {
      this.fillPathCalls += 1;
      if (this.recordPaths) {
        this.filledPaths.push([...this.currentPath]);
      }
      return this;
    }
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

  return { MockSceneBase, StubGraphics };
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

interface TriRec {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly color: number;
  readonly alpha: number;
}

interface RectRec {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly color: number;
  readonly alpha: number;
}

interface StrokePathRec {
  readonly width: number;
  readonly color: number;
  readonly alpha: number;
  readonly closed: boolean;
  readonly points: ReadonlyArray<{ readonly x: number; readonly y: number }>;
}

interface RecordingGfxProbe {
  recordTriangles: boolean;
  recordPaths: boolean;
  strokePathCalls: number;
  fillPathCalls: number;
  arcCalls: number;
  fillTriangle?: (...args: number[]) => unknown;
  clear(): void;
  rects: RectRec[];
  triangles: TriRec[];
  strokedPaths: StrokePathRec[];
  filledPaths: ReadonlyArray<ReadonlyArray<{ readonly x: number; readonly y: number }>>;
}

type SceneProbe = InstanceType<typeof MockSceneBase> & {
  sim: SimState;
  aimX: number;
  aimY: number;
  pointerDownLeft: boolean;
  pointerDownRight: boolean;
  armoryOpen: boolean;
  prefersReducedMotion: boolean;
  visualTimeMs: number;
  wasInThermalBrink: boolean;
  thermalBrinkAudioCooldownMs: number;
  reticleThermalVisualBrink: boolean;
  reticleThermalVisualBrinkCooldownMs: number;
  manualCoolEngageMs: number;
  overheatUnlockReticleMs: number;
  reticleThrottleShiftMs: number;
  reticleThrottleShiftDir: -1 | 0 | 1;
  lastReticleX: number;
  lastReticleY: number;
  lastReticleColor: number;
  bossLawBadgeVisible: boolean;
  bannerTimerMs: number;
  bannerSubtitleText: string;
  bannerLabel: { visible: boolean; alpha: number };
  onboardingFlow: {
    syncExternalProgress(p: {
      completed: boolean;
      aimed: boolean;
      shiftedThrottle: boolean;
      pickedCard: boolean;
    }): boolean;
  };
  bossPresentation: {
    getState(): {
      bar: { visible: boolean; alpha: number };
      warning: { warningActive: boolean; bannerAlpha: number; bannerSlideOffsetY: number };
    };
  };
  renderInterp: { snap(sim: SimState): void };
  spaceKey?: { isDown: boolean };
  accessibility: AccessibilitySettings & { reducedMotion?: boolean };
  fxGfx: RecordingGfxProbe;
  hudGfx: RecordingGfxProbe;
  touchTracker: {
    isCoolPadHeld(): boolean;
    getLastAimPoint(): { x: number; y: number };
    onPointerDown(ev: {
      pointerId: number;
      x: number;
      y: number;
      wasTouch: boolean;
      role: 'aim' | 'cool';
      nowMs: number;
    }): void;
    onPointerUp(pointerId: number, nowMs: number): void;
  };
  soundEngine: {
    playThermalBrinkTick(): boolean;
  };
  updateVisualEffects(
    rawDtMs: number,
    effDtMs: number,
    frozenDtMs: number,
    strobeCooldownDtMs?: number,
  ): void;
  renderWorld(alpha?: number): void;
  renderHud(): void;
  enterUpgradePhase(): void;
  openArmory(inputLockMs?: number): void;
  openTurretShowcase(
    turretId: TurretId,
    mode: 'unlock' | 'preview',
    applyEntryInputLock?: boolean,
  ): void;
  closeArmoryResumeRun(fromPointerClick?: boolean): void;
  freezeEndPhaseVisuals(endPhase: 'victory' | 'defeat'): void;
  startNewRun(seed: number): void;
  resetHeldInputs(): void;
};

// ---------------------------------------------------------------------------
// Minimal Mock AudioContextLike for ProceduralSoundEngine Direct Unit Tests
// ---------------------------------------------------------------------------

interface ParamOpRecord {
  readonly paramName: string;
  readonly op: string;
  readonly value: number;
  readonly time: number;
}

class MockAudioParam implements AudioParamLike {
  public value: number;
  public readonly ops: ParamOpRecord[] = [];
  private readonly paramName: string;
  private readonly sink: ParamOpRecord[];

  public constructor(paramName: string, initialValue: number, sink: ParamOpRecord[]) {
    this.paramName = paramName;
    this.value = initialValue;
    this.sink = sink;
  }

  public setValueAtTime(value: number, startTime: number): void {
    this.value = value;
    const rec = { paramName: this.paramName, op: 'setValueAtTime', value, time: startTime };
    this.ops.push(rec);
    this.sink.push(rec);
  }

  public linearRampToValueAtTime(value: number, endTime: number): void {
    this.value = value;
    const rec = { paramName: this.paramName, op: 'linearRampToValueAtTime', value, time: endTime };
    this.ops.push(rec);
    this.sink.push(rec);
  }

  public exponentialRampToValueAtTime(value: number, endTime: number): void {
    this.value = value;
    const rec = { paramName: this.paramName, op: 'exponentialRampToValueAtTime', value, time: endTime };
    this.ops.push(rec);
    this.sink.push(rec);
  }

  public cancelScheduledValues(cancelTime: number): void {
    const rec = { paramName: this.paramName, op: 'cancelScheduledValues', value: Number.NaN, time: cancelTime };
    this.ops.push(rec);
    this.sink.push(rec);
  }
}

class MockAudioNode implements AudioNodeLike {
  public connect(destination: AudioNodeLike): AudioNodeLike {
    return destination;
  }
  public disconnect(): void {}
}

class MockGainNode extends MockAudioNode implements GainNodeLike {
  public readonly gain: MockAudioParam;
  public constructor(label: string, sink: ParamOpRecord[]) {
    super();
    this.gain = new MockAudioParam(`${label}.gain`, 1, sink);
  }
}

class MockBiquadFilterNode extends MockAudioNode implements BiquadFilterNodeLike {
  public type: BiquadFilterType = 'lowpass';
  public readonly frequency: MockAudioParam;
  public readonly Q: MockAudioParam;
  public constructor(label: string, sink: ParamOpRecord[]) {
    super();
    this.frequency = new MockAudioParam(`${label}.frequency`, 350, sink);
    this.Q = new MockAudioParam(`${label}.Q`, 1, sink);
  }
}

class MockDynamicsCompressorNode extends MockAudioNode implements DynamicsCompressorNodeLike {
  public readonly threshold: MockAudioParam;
  public readonly knee: MockAudioParam;
  public readonly ratio: MockAudioParam;
  public readonly attack: MockAudioParam;
  public readonly release: MockAudioParam;
  public constructor(sink: ParamOpRecord[]) {
    super();
    this.threshold = new MockAudioParam('comp.threshold', -24, sink);
    this.knee = new MockAudioParam('comp.knee', 30, sink);
    this.ratio = new MockAudioParam('comp.ratio', 12, sink);
    this.attack = new MockAudioParam('comp.attack', 0.003, sink);
    this.release = new MockAudioParam('comp.release', 0.25, sink);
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
    for (let i = 0; i < Math.max(1, numberOfChannels); i += 1) {
      this.channels.push(new Float32Array(length));
    }
  }
  public getChannelData(channel: number): Float32Array {
    return this.channels[channel]!;
  }
}

class MockOscillatorNode extends MockAudioNode implements OscillatorNodeLike {
  public type: OscillatorType = 'sine';
  public readonly frequency: MockAudioParam;
  public onended: (() => unknown) | null = null;
  public startedAt: number | null = null;
  public stoppedAt: number | null = null;
  public constructor(label: string, sink: ParamOpRecord[]) {
    super();
    this.frequency = new MockAudioParam(`${label}.frequency`, 440, sink);
  }
  public start(when = 0): void {
    this.startedAt = when;
  }
  public stop(when = 0): void {
    this.stoppedAt = when;
  }
}

class MockAudioBufferSourceNode extends MockAudioNode implements AudioBufferSourceNodeLike {
  public buffer: AudioBufferLike | null = null;
  public loop = false;
  public onended: (() => unknown) | null = null;
  public startedAt: number | null = null;
  public stoppedAt: number | null = null;
  public start(when = 0): void {
    this.startedAt = when;
  }
  public stop(when = 0): void {
    this.stoppedAt = when;
  }
}

class MockAudioContext implements AudioContextLike {
  public state: AudioContextStateLike = 'running';
  public currentTime = 0;
  public readonly sampleRate = 44100;
  public readonly destination = new MockAudioNode();
  public readonly gains: MockGainNode[] = [];
  public readonly oscillators: MockOscillatorNode[] = [];
  public readonly bufferSources: MockAudioBufferSourceNode[] = [];
  public readonly allParamOps: ParamOpRecord[] = [];

  public createGain(): GainNodeLike {
    const node = new MockGainNode(`gain${this.gains.length}`, this.allParamOps);
    this.gains.push(node);
    return node;
  }
  public createOscillator(): OscillatorNodeLike {
    const node = new MockOscillatorNode(`osc${this.oscillators.length}`, this.allParamOps);
    this.oscillators.push(node);
    return node;
  }
  public createBiquadFilter(): BiquadFilterNodeLike {
    return new MockBiquadFilterNode('filter', this.allParamOps);
  }
  public createDynamicsCompressor(): DynamicsCompressorNodeLike {
    return new MockDynamicsCompressorNode(this.allParamOps);
  }
  public createBuffer(numberOfChannels: number, length: number, sampleRate: number): AudioBufferLike {
    return new MockAudioBuffer(numberOfChannels, length, sampleRate);
  }
  public createBufferSource(): AudioBufferSourceNodeLike {
    const node = new MockAudioBufferSourceNode();
    this.bufferSources.push(node);
    return node;
  }
  public resume(): Promise<void> {
    this.state = 'running';
    return Promise.resolve();
  }
  public close(): Promise<void> {
    this.state = 'closed';
    return Promise.resolve();
  }
}

// ---------------------------------------------------------------------------
// Geometry, Sutherland-Hodgman Overlap & WCAG 2.1 72-Surface Helpers
// ---------------------------------------------------------------------------

interface Pt {
  readonly x: number;
  readonly y: number;
}

function cross2(ax: number, ay: number, bx: number, by: number): number {
  return ax * by - ay * bx;
}

function toCcwTri(t: TriRec): [Pt, Pt, Pt] | null {
  const p0: Pt = { x: t.x0, y: t.y0 };
  const p1: Pt = { x: t.x1, y: t.y1 };
  const p2: Pt = { x: t.x2, y: t.y2 };
  const area2 = cross2(p1.x - p0.x, p1.y - p0.y, p2.x - p0.x, p2.y - p0.y);
  if (Math.abs(area2) <= 1e-12) return null;
  return area2 > 0 ? [p0, p1, p2] : [p0, p2, p1];
}

function triIntersectionArea(a: TriRec, b: TriRec): number {
  const triA = toCcwTri(a);
  const triB = toCcwTri(b);
  if (!triA || !triB) return 0;
  let poly: Pt[] = [triA[0], triA[1], triA[2]];
  for (let e = 0; e < 3; e += 1) {
    const c0 = triB[e]!;
    const c1 = triB[(e + 1) % 3]!;
    const cx = c1.x - c0.x;
    const cy = c1.y - c0.y;
    const input = poly;
    poly = [];
    if (input.length === 0) return 0;
    for (let i = 0; i < input.length; i += 1) {
      const sPt = input[i]!;
      const ePt = input[(i + 1) % input.length]!;
      const sIn = cross2(cx, cy, sPt.x - c0.x, sPt.y - c0.y) >= 0;
      const eIn = cross2(cx, cy, ePt.x - c0.x, ePt.y - c0.y) >= 0;
      const clipHit = (): Pt => {
        const dx = ePt.x - sPt.x;
        const dy = ePt.y - sPt.y;
        const denom = cross2(dx, dy, cx, cy);
        if (Math.abs(denom) <= 1e-15) return sPt;
        const t = cross2(c0.x - sPt.x, c0.y - sPt.y, cx, cy) / denom;
        return { x: sPt.x + t * dx, y: sPt.y + t * dy };
      };
      if (eIn) {
        if (!sIn) poly.push(clipHit());
        poly.push(ePt);
      } else if (sIn) {
        poly.push(clipHit());
      }
    }
  }
  if (poly.length < 3) return 0;
  let area2 = 0;
  for (let i = 0; i < poly.length; i += 1) {
    const p = poly[i]!;
    const q = poly[(i + 1) % poly.length]!;
    area2 += p.x * q.y - q.x * p.y;
  }
  return Math.abs(area2) * 0.5;
}

function totalTriArea(tris: readonly TriRec[]): number {
  return tris.reduce(
    (acc, t) =>
      acc + Math.abs(cross2(t.x1 - t.x0, t.y1 - t.y0, t.x2 - t.x0, t.y2 - t.y0)) * 0.5,
    0,
  );
}

function quadCentroid(tris: readonly TriRec[]): Pt {
  let sx = 0;
  let sy = 0;
  let count = 0;
  for (const t of tris) {
    sx += t.x0 + t.x1 + t.x2;
    sy += t.y0 + t.y1 + t.y2;
    count += 3;
  }
  return { x: sx / count, y: sy / count };
}

function totalTriOverlapArea(tris: readonly TriRec[]): number {
  let sum = 0;
  for (let i = 0; i < tris.length; i += 1) {
    for (let j = i + 1; j < tris.length; j += 1) {
      sum += triIntersectionArea(tris[i]!, tris[j]!);
    }
  }
  return sum;
}

function triPairGroupOverlapArea(groupA: readonly TriRec[], groupB: readonly TriRec[]): number {
  let sum = 0;
  for (let i = 0; i < groupA.length; i += 1) {
    for (let j = 0; j < groupB.length; j += 1) {
      sum += triIntersectionArea(groupA[i]!, groupB[j]!);
    }
  }
  return sum;
}

function srgbToLin(c: number): number {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

function rgbLum(rgb: readonly [number, number, number]): number {
  return 0.2126 * srgbToLin(rgb[0]) + 0.7152 * srgbToLin(rgb[1]) + 0.0722 * srgbToLin(rgb[2]);
}

function contrastRatio(l1: number, l2: number): number {
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function unpackHex(h: number): readonly [number, number, number] {
  return [(h >>> 16) & 255, (h >>> 8) & 255, h & 255] as const;
}

function blendF(
  fg: number,
  a: number,
  bg: readonly [number, number, number],
): readonly [number, number, number] {
  const [r, g, b] = unpackHex(fg);
  return [r * a + bg[0] * (1 - a), g * a + bg[1] * (1 - a), b * a + bg[2] * (1 - a)] as const;
}

function blend8(
  fg: number,
  a: number,
  bg: readonly [number, number, number],
): readonly [number, number, number] {
  const [r, g, b] = unpackHex(fg);
  return [
    Math.round(r * a + bg[0] * (1 - a)),
    Math.round(g * a + bg[1] * (1 - a)),
    Math.round(b * a + bg[2] * (1 - a)),
  ] as const;
}

function buildAll72Surfaces() {
  const auraLayers = [
    { tag: 'warder', hex: 0x67e8f9, alpha: 0.14 },
    { tag: 'bulwarkBlue', hex: 0x38bdf8, alpha: 0.14 },
    { tag: 'bulwarkAmber', hex: 0xfbbf24, alpha: 0.18 },
    { tag: 'emeraldTeal', hex: 0x2dd4bf, alpha: 0.14 },
  ] as const;
  const surfaces: Array<{
    label: string;
    rgbF: readonly [number, number, number];
    rgb8: readonly [number, number, number];
  }> = [];
  for (const hex of [
    0x181c23,
    0x1e2027,
    0x25282f,
    0x2f343e,
    0x333845,
    0x464b56,
    0x4e5460,
    0xbc8025,
  ] as const) {
    const baseRgb = unpackHex(hex);
    surfaces.push({ label: `#${hex.toString(16)}`, rgbF: baseRgb, rgb8: baseRgb });
    for (const aura of auraLayers) {
      const f1 = blendF(aura.hex, aura.alpha, baseRgb);
      const b1 = blend8(aura.hex, aura.alpha, baseRgb);
      surfaces.push({ label: `#${hex.toString(16)}+1x${aura.tag}`, rgbF: f1, rgb8: b1 });
      const f2 = blendF(aura.hex, aura.alpha, f1);
      const b2 = blend8(aura.hex, aura.alpha, b1);
      surfaces.push({ label: `#${hex.toString(16)}+2x${aura.tag}`, rgbF: f2, rgb8: b2 });
    }
  }
  return surfaces;
}

function makeStaticTideProvider(
  spec: AsherSpec,
  options: { readonly count: number; readonly startDelayTicks: number },
): (tide: number) => TideConfig {
  return (tide: number) => ({
    tide,
    name: `ThermalArc 第 ${tide} 潮`,
    isBossTide: false,
    intermissionTicks: 60,
    groups: [
      {
        spec,
        count: options.count,
        spawnIntervalTicks: 60,
        startDelayTicks: options.startDelayTicks,
        laneX: [TURRET_X],
      },
    ],
  });
}

function makeCombatSim(turretId: TurretId, seed: number, withAsher = true): SimState {
  const sim = createSimState(seed, {
    ...turretDefToCreateSimOptions(TURRET_BY_ID[turretId]),
    tideProvider: makeStaticTideProvider(
      { ...DEFAULT_ASHER_SPEC, maxHp: 500, speed: 0 },
      { count: 1, startDelayTicks: 9999 },
    ),
  });
  sim.phase = 'combat';
  sim.ashers = withAsher
    ? [
        {
          id: 951,
          kind: 'ashling',
          name: DEFAULT_ASHER_SPEC.name,
          archetype: DEFAULT_ASHER_SPEC.archetype,
          x: TURRET_X,
          y: 360,
          vx: 0,
          vy: 0,
          radius: 17,
          hp: 500,
          maxHp: 500,
          shield: 0,
          maxShield: 0,
          armor: 0,
          hardness: 0,
          speed: 0,
          contactDamage: 10,
          reward: 5,
          formIndex: 0,
          hitFlashMs: 0,
          isBoss: false,
        },
      ]
    : [];
  sim.turret.overheated = false;
  sim.turret.heat = 0;
  return sim;
}

/**
 * Classifies triangles emitted within the reticle's r=10 dark backing ring (r <= 12.2):
 * - darkBacking: 0x090b10 @ 0.92 (40 tris from 20-seg ring)
 * - baseRing: sightColor (40 tris from 20-seg ring, alpha 0.88 baseline or 0.45 calmed)
 * - thermalArc: w = 2.0 -> vertex radii in [8.99, 11.01], alpha >= 0.80, color !== 0x090b10 & color !== sightColor
 * - redlineTick: 2 tris with vertex radii spanning inner ~8.55..8.58 and outer ~11.45..11.48
 */
function classifyReticleRingTris(
  tris: readonly TriRec[],
  rx: number,
  ry: number,
  sightColor: number,
) {
  const darkBacking: TriRec[] = [];
  const baseRing: TriRec[] = [];
  const thermalArc: TriRec[] = [];
  const redlineTick: TriRec[] = [];

  for (const t of tris) {
    const r0 = Math.hypot(t.x0 - rx, t.y0 - ry);
    const r1 = Math.hypot(t.x1 - rx, t.y1 - ry);
    const r2 = Math.hypot(t.x2 - rx, t.y2 - ry);
    const minR = Math.min(r0, r1, r2);
    const maxR = Math.max(r0, r1, r2);
    if (minR < 7.8 || maxR > 12.2) continue;

    if (t.color === 0x090b10) {
      darkBacking.push(t);
    } else if (
      t.color === sightColor &&
      Math.abs(minR - 9.2) < 0.05 &&
      Math.abs(maxR - 10.8) < 0.05
    ) {
      baseRing.push(t);
    } else if (minR < 8.8 && maxR > 11.2) {
      redlineTick.push(t);
    } else if (Math.abs(minR - 9.0) < 0.05 && Math.abs(maxR - 11.0) < 0.05 && t.alpha >= 0.75) {
      thermalArc.push(t);
    }
  }
  return { darkBacking, baseRing, thermalArc, redlineTick };
}

/** Computes clockwise angle in [0, 2*PI) from 12 o'clock (-PI/2) for a point (x, y) around (rx, ry). */
function clockwiseFrom12Rad(x: number, y: number, rx: number, ry: number): number {
  let a = Math.atan2(y - ry, x - rx) + Math.PI * 0.5;
  while (a < -1e-9) a += Math.PI * 2;
  while (a >= Math.PI * 2 - 1e-9) a -= Math.PI * 2;
  return Math.max(0, a);
}

/** Extracts the exact clockwise end angle of a contiguous thermal arc triangle list emitted from 12 o'clock. */
function getArcEndAngleClockwise(arcTris: readonly TriRec[], rx: number, ry: number): number {
  if (arcTris.length === 0) return 0;
  // Last emitted quad's outer trailing vertex is (x2, y2) of arcTris[length - 2] and (x1, y1) of arcTris[length - 1]
  const lastTri = arcTris[arcTris.length - 1]!;
  const prevTri = arcTris[arcTris.length - 2]!;
  // Check the trailing vertices of the final segment quad
  const pts: Pt[] = [
    { x: lastTri.x1, y: lastTri.y1 },
    { x: lastTri.x2, y: lastTri.y2 },
    { x: prevTri.x2, y: prevTri.y2 },
  ];
  let best = 0;
  for (const p of pts) {
    let cw = clockwiseFrom12Rad(p.x, p.y, rx, ry);
    // For full circle (48 tris), trailing edge closes back at 2*PI
    if (arcTris.length >= 48 && cw < 1e-4) {
      cw = Math.PI * 2;
    }
    if (cw > best) best = cw;
  }
  return best;
}

describe('Core Tactile Feel #3 — Diegetic r=10 Reticle Thermal Arc & Redline Sweet-Spot Edge Feedback', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('1. honors SSOT #22 chassis-redline-governor 90% forced overheat ceiling, per-turret redlineMin, exact sweep angles, color band transitions, Redline tick gating, and non-finite/<=0 guards', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneProbe;

    try {
      s.sim = makeCombatSim('ashrain', 9101);
      s.aimX = 270;
      s.aimY = 360;
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
      s.prefersReducedMotion = false;
      s.fxGfx.recordTriangles = true;

      const maxHeat = s.sim.turret.spec.maxHeat;
      expect(maxHeat).toBeGreaterThan(0);

      // 1a. Baseline (no #22): heat = 10% -> arc visible, Below Redline (0xe0be8a), NO Redline tick (< 15%)
      s.sim.turret.heat = maxHeat * 0.1;
      s.fxGfx.clear();
      s.renderWorld(1);
      let c = classifyReticleRingTris(s.fxGfx.triangles, s.lastReticleX, s.lastReticleY, s.lastReticleColor);
      expect(c.thermalArc.length).toBeGreaterThan(0);
      expect(c.thermalArc[0]!.color).toBe(0xe0be8a);
      expect(c.redlineTick).toHaveLength(0);
      expect(getArcEndAngleClockwise(c.thermalArc, s.lastReticleX, s.lastReticleY)).toBeCloseTo(
        0.1 * Math.PI * 2,
        3,
      );

      // 1b. Baseline: heat = 50% -> Below Redline (0xe0be8a), Redline tick appears at exact 0.70 * 2*PI
      s.sim.turret.heat = maxHeat * 0.5;
      s.fxGfx.clear();
      s.renderWorld(1);
      c = classifyReticleRingTris(s.fxGfx.triangles, s.lastReticleX, s.lastReticleY, s.lastReticleColor);
      expect(c.thermalArc).toHaveLength(24); // 12 full segs * 2 tris
      expect(c.thermalArc[0]!.color).toBe(0xe0be8a);
      expect(getArcEndAngleClockwise(c.thermalArc, s.lastReticleX, s.lastReticleY)).toBeCloseTo(
        Math.PI,
        4,
      );
      expect(c.redlineTick).toHaveLength(2);
      const tickCenter = quadCentroid(c.redlineTick);
      expect(clockwiseFrom12Rad(tickCenter.x, tickCenter.y, s.lastReticleX, s.lastReticleY)).toBeCloseTo(
        0.7 * Math.PI * 2,
        4,
      );

      // 1c. Baseline: heat = 75% -> Redline Sweet Spot (0xf5be58)
      s.sim.turret.heat = maxHeat * 0.75;
      s.fxGfx.clear();
      s.renderWorld(1);
      c = classifyReticleRingTris(s.fxGfx.triangles, s.lastReticleX, s.lastReticleY, s.lastReticleColor);
      expect(c.thermalArc[0]!.color).toBe(0xf5be58);
      expect(getArcEndAngleClockwise(c.thermalArc, s.lastReticleX, s.lastReticleY)).toBeCloseTo(
        0.75 * Math.PI * 2,
        4,
      );

      // 1d. Baseline: heat = 88% -> Overheat Brink (0xf27d5f)
      s.sim.turret.heat = maxHeat * 0.88;
      s.fxGfx.clear();
      s.renderWorld(1);
      c = classifyReticleRingTris(s.fxGfx.triangles, s.lastReticleX, s.lastReticleY, s.lastReticleColor);
      expect(c.thermalArc[0]!.color).toBe(0xf27d5f);
      expect(getArcEndAngleClockwise(c.thermalArc, s.lastReticleX, s.lastReticleY)).toBeCloseTo(
        0.88 * Math.PI * 2,
        3,
      );

      // 1e. #22 chassis-redline-governor active (90% forced overheat ceiling!):
      // effectiveOverheatCap = 0.90 * maxHeat -> heat = 0.45 * maxHeat sweeps 50% (PI),
      // heat = 0.792 * maxHeat hits heatFrac = 0.88 (Overheat Brink!) BEFORE 88% raw heat,
      // and Redline threshold tick shifts to redlineFrac = 0.70 / 0.90 = 0.7778 * 2*PI!
      s.sim.expansionMods = {
        ...(s.sim.expansionMods ?? ({} as NonNullable<SimState['expansionMods']>)),
        hasRedlineGovernor: true,
        redlineGovForcedOverheatRatio: 0.9,
      };
      s.sim.turret.heat = maxHeat * 0.45;
      s.fxGfx.clear();
      s.renderWorld(1);
      c = classifyReticleRingTris(s.fxGfx.triangles, s.lastReticleX, s.lastReticleY, s.lastReticleColor);
      expect(c.thermalArc[0]!.color).toBe(0xe0be8a);
      expect(getArcEndAngleClockwise(c.thermalArc, s.lastReticleX, s.lastReticleY)).toBeCloseTo(
        Math.PI,
        3,
      );
      expect(c.redlineTick).toHaveLength(2);
      const govTickCenter = quadCentroid(c.redlineTick);
      expect(clockwiseFrom12Rad(govTickCenter.x, govTickCenter.y, s.lastReticleX, s.lastReticleY)).toBeCloseTo(
        (0.7 / 0.9) * Math.PI * 2,
        4,
      );

      // Advance >= 340ms visual Brink anti-strobe re-entry guard while cool (heatFrac = 0.50 < 0.80) before verifying #22 Brink entry
      s.updateVisualEffects(340, 340, 0, 340);

      // With #22 at 79.2% raw heat -> heatFrac = 0.792 / 0.90 = 0.88 -> Overheat Brink!
      s.sim.turret.heat = maxHeat * 0.792;
      s.fxGfx.clear();
      s.renderWorld(1);
      c = classifyReticleRingTris(s.fxGfx.triangles, s.lastReticleX, s.lastReticleY, s.lastReticleColor);
      expect(c.thermalArc[0]!.color).toBe(0xf27d5f);
      expect(getArcEndAngleClockwise(c.thermalArc, s.lastReticleX, s.lastReticleY)).toBeCloseTo(
        0.88 * Math.PI * 2,
        3,
      );

      // 1f. Custom per-turret/card redlineMinRatio = 0.55 (without #22): heat = 56% -> Redline Sweet Spot, tick at 0.55 * 2*PI
      s.sim.expansionMods.hasRedlineGovernor = false;
      s.sim.turret.redlineMinRatio = 0.55;
      s.sim.turret.heat = maxHeat * 0.56;
      s.fxGfx.clear();
      s.renderWorld(1);
      c = classifyReticleRingTris(s.fxGfx.triangles, s.lastReticleX, s.lastReticleY, s.lastReticleColor);
      expect(c.thermalArc[0]!.color).toBe(0xf5be58);
      expect(c.redlineTick).toHaveLength(2);
      const customTickCenter = quadCentroid(c.redlineTick);
      expect(clockwiseFrom12Rad(customTickCenter.x, customTickCenter.y, s.lastReticleX, s.lastReticleY)).toBeCloseTo(
        0.55 * Math.PI * 2,
        4,
      );

      // 1f-2. Unreachable Redline (redlineMin >= effectiveOverheatCap): suppress Redline tick
      s.sim.expansionMods.hasRedlineGovernor = true;
      s.sim.expansionMods.redlineGovForcedOverheatRatio = 0.65;
      s.sim.turret.redlineMinRatio = 0.7;
      s.sim.turret.heat = maxHeat * 0.45;
      s.fxGfx.clear();
      s.renderWorld(1);
      c = classifyReticleRingTris(s.fxGfx.triangles, s.lastReticleX, s.lastReticleY, s.lastReticleColor);
      expect(c.thermalArc.length).toBeGreaterThan(0);
      expect(c.redlineTick).toHaveLength(0);
      s.sim.expansionMods.hasRedlineGovernor = false;
      s.sim.expansionMods.redlineGovForcedOverheatRatio = 0.9;

      // 1g. Non-finite / <= 0 guards: zero NaN coordinates, no throw
      const mutableSpec = s.sim.turret.spec as { maxHeat: number };
      for (const badCase of [
        () => { s.sim.turret.heat = Number.NaN; },
        () => { s.sim.turret.heat = -25; },
        () => { s.sim.turret.heat = 50; mutableSpec.maxHeat = 0; },
        () => { s.sim.turret.heat = 50; mutableSpec.maxHeat = Number.NaN; },
        () => {
          mutableSpec.maxHeat = 100;
          s.sim.turret.heat = 50;
          s.sim.turret.redlineMinRatio = Number.NaN;
          s.sim.expansionMods!.hasRedlineGovernor = true;
          s.sim.expansionMods!.redlineGovForcedOverheatRatio = Number.NaN;
        },
      ]) {
        badCase();
        s.fxGfx.clear();
        expect(() => s.renderWorld(1)).not.toThrow();
        for (const t of s.fxGfx.triangles) {
          expect(Number.isFinite(t.x0) && Number.isFinite(t.y0)).toBe(true);
          expect(Number.isFinite(t.x1) && Number.isFinite(t.y1)).toBe(true);
          expect(Number.isFinite(t.x2) && Number.isFinite(t.y2)).toBe(true);
        }
      }

      s.fxGfx.recordTriangles = false;
    } finally {
      scene.events.emit('shutdown');
    }
  });

  it('2. calms base r=10 reticle ring to 0.45 when heatFrac > 0.005 while preserving 100% baseline at <= 0.005, and enforces strict mutual exclusion on overheated / overlay / armory / non-combat', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneProbe;

    try {
      s.sim = makeCombatSim('ashrain', 9102);
      s.aimX = 270;
      s.aimY = 360;
      s.fxGfx.recordTriangles = true;
      const maxHeat = s.sim.turret.spec.maxHeat;

      // 2a. heat = 0 and heatFrac = 0.004 (<= 0.005) -> 0 thermal arc, 0 redline tick, base ring alpha === 0.88 (baseline)
      for (const h of [0, maxHeat * 0.004]) {
        s.sim.turret.heat = h;
        s.fxGfx.clear();
        s.renderWorld(1);
        const c = classifyReticleRingTris(s.fxGfx.triangles, s.lastReticleX, s.lastReticleY, s.lastReticleColor);
        expect(c.darkBacking).toHaveLength(40);
        expect(c.baseRing).toHaveLength(40);
        expect(c.baseRing[0]!.alpha).toBeCloseTo(0.88, 5);
        expect(c.thermalArc).toHaveLength(0);
        expect(c.redlineTick).toHaveLength(0);
      }

      // 2b. heatFrac = 0.50 -> base ring calmed to exact 0.45, dark backing intact at 0.92, thermal arc + tick present
      s.sim.turret.heat = maxHeat * 0.5;
      s.fxGfx.clear();
      s.renderWorld(1);
      let c = classifyReticleRingTris(s.fxGfx.triangles, s.lastReticleX, s.lastReticleY, s.lastReticleColor);
      expect(c.darkBacking).toHaveLength(40);
      expect(c.darkBacking[0]!.alpha).toBeCloseTo(0.92, 5);
      expect(c.baseRing).toHaveLength(40);
      expect(c.baseRing[0]!.alpha).toBeCloseTo(0.45, 5);
      expect(c.thermalArc.length).toBeGreaterThan(0);
      expect(c.redlineTick).toHaveLength(2);

      // 2c. turret.overheated = true -> ZERO thermal arc, ZERO redline tick (clean mutual exclusion with r=18 overheat ring), base ring alpha = 0.94
      s.sim.turret.heat = maxHeat * 0.85;
      s.sim.turret.overheated = true;
      s.fxGfx.clear();
      s.renderWorld(1);
      c = classifyReticleRingTris(s.fxGfx.triangles, s.lastReticleX, s.lastReticleY, s.lastReticleColor);
      expect(c.thermalArc).toHaveLength(0);
      expect(c.redlineTick).toHaveLength(0);
      expect(c.baseRing[0]!.alpha).toBeCloseTo(0.94, 5);
      s.sim.turret.overheated = false;

      // 2d. armoryOpen = true -> ZERO thermal arc, ZERO redline tick, base ring stays baseline 0.88
      s.armoryOpen = true;
      s.fxGfx.clear();
      s.renderWorld(1);
      c = classifyReticleRingTris(s.fxGfx.triangles, s.lastReticleX, s.lastReticleY, s.lastReticleColor);
      expect(c.thermalArc).toHaveLength(0);
      expect(c.redlineTick).toHaveLength(0);
      expect(c.baseRing[0]!.alpha).toBeCloseTo(0.88, 5);
      s.armoryOpen = false;

      // 2e. Non-combat phases ('intermission', 'upgrade', 'victory', 'defeat') -> ZERO thermal arc, ZERO redline tick
      for (const phase of ['intermission', 'upgrade', 'victory', 'defeat'] as const) {
        s.sim.phase = phase;
        s.fxGfx.clear();
        s.renderWorld(1);
        c = classifyReticleRingTris(s.fxGfx.triangles, s.lastReticleX, s.lastReticleY, s.lastReticleColor);
        expect(c.thermalArc, `phase=${phase}: 0 thermal arc tris`).toHaveLength(0);
        expect(c.redlineTick, `phase=${phase}: 0 redline tick tris`).toHaveLength(0);
      }

      s.fxGfx.recordTriangles = false;
    } finally {
      scene.events.emit('shutdown');
    }
  });

  it('3. strictly encloses thermal arc & redline tick inside existing r ∈ [8.2, 11.8] dark backing (0.000000 px² new footprint, 0 self-overlap, 0 overlap vs throttle-shift, cool-vent, unlock ring, top-clamps & touch tether)', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneProbe;

    try {
      s.sim = makeCombatSim('ridgebreaker', 9103);
      s.onboardingFlow.syncExternalProgress({
        completed: true,
        aimed: true,
        shiftedThrottle: true,
        pickedCard: true,
      });
      s.bannerTimerMs = 0;
      s.bannerLabel.visible = false;
      s.aimX = 270;
      s.aimY = 360;
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
      s.prefersReducedMotion = false;
      s.fxGfx.recordTriangles = true;
      s.hudGfx.recordTriangles = true;

      const maxHeat = s.sim.turret.spec.maxHeat;
      // Existing 20-segment dark backing inscribed outer radius = 11.8 * cos(PI/20) = 11.6547
      const backingInscribedOuterR = 11.8 * Math.cos(Math.PI / 20);

      // 3a. Radial enclosure & 0.000000 px² self-overlap across partial & full heat fractions
      for (const frac of [0.08, 0.15, 0.37, 0.7, 0.85, 0.92, 1.0] as const) {
        s.sim.turret.heat = maxHeat * frac;
        s.fxGfx.clear();
        s.renderWorld(1);
        expect(s.fxGfx.strokePathCalls).toBe(0);

        const rx = s.lastReticleX;
        const ry = s.lastReticleY;
        const c = classifyReticleRingTris(s.fxGfx.triangles, rx, ry, s.lastReticleColor);
        expect(c.thermalArc.length, `frac=${frac}: thermal arc rendered`).toBeGreaterThan(0);

        for (const t of c.thermalArc) {
          for (const [px, py] of [
            [t.x0, t.y0],
            [t.x1, t.y1],
            [t.x2, t.y2],
          ] as const) {
            const rad = Math.hypot(px - rx, py - ry);
            expect(rad, `frac=${frac}: arc vertex r >= 8.99 > 8.2`).toBeGreaterThanOrEqual(8.99);
            expect(rad, `frac=${frac}: arc vertex r <= 11.01 < backingInscribedOuterR`).toBeLessThanOrEqual(11.01);
            expect(rad).toBeLessThan(backingInscribedOuterR);
          }
        }
        expect(
          totalTriOverlapArea(c.thermalArc),
          `frac=${frac}: 0.000000 px² pairwise self-overlap among arc triangles`,
        ).toBeLessThanOrEqual(1e-6);

        // Exact 100.0000% area containment inside the existing r=10 w=3.6 dark backing (0.000000 px² new bounding footprint!)
        const thermalGeom = [...c.thermalArc, ...c.redlineTick];
        const thermalArea = totalTriArea(thermalGeom);
        const insideBackingArea = triPairGroupOverlapArea(thermalGeom, c.darkBacking);
        expect(
          Math.abs(thermalArea - insideBackingArea),
          `frac=${frac}: 0.000000 px² protrusion outside existing r=10 dark backing`,
        ).toBeLessThanOrEqual(1e-4);

        if (frac >= 0.15) {
          expect(c.redlineTick, `frac=${frac}: 2 redline tick tris`).toHaveLength(2);
          for (const t of c.redlineTick) {
            for (const [px, py] of [
              [t.x0, t.y0],
              [t.x1, t.y1],
              [t.x2, t.y2],
            ] as const) {
              const rad = Math.hypot(px - rx, py - ry);
              expect(rad, `frac=${frac}: tick vertex r >= 8.5`).toBeGreaterThanOrEqual(8.5);
              expect(rad, `frac=${frac}: tick vertex r <= 11.5 < backingInscribedOuterR`).toBeLessThanOrEqual(11.5);
              expect(rad).toBeLessThan(backingInscribedOuterR);
            }
          }
        } else {
          expect(c.redlineTick).toHaveLength(0);
        }
      }

      // 3b. Simultaneous throttle-shift chevrons + cool-vent chevrons + overheat-unlock ring (r=18 at t=0) -> 0.000000 px² overlap!
      s.sim.turret.heat = maxHeat * 0.92;
      s.spaceKey!.isDown = true;
      s.manualCoolEngageMs = 160;
      s.reticleThrottleShiftMs = 160;
      s.reticleThrottleShiftDir = 1;
      s.overheatUnlockReticleMs = 180;
      s.fxGfx.clear();
      s.renderWorld(1);
      const rx = s.lastReticleX;
      const ry = s.lastReticleY;
      const c = classifyReticleRingTris(s.fxGfx.triangles, rx, ry, s.lastReticleColor);
      const thermalAll = [...c.thermalArc, ...c.redlineTick];
      expect(thermalAll.length).toBeGreaterThan(2);

      const shiftTris = s.fxGfx.triangles.filter((tri) => {
        const cx = (tri.x0 + tri.x1 + tri.x2) / 3;
        const cy = (tri.y0 + tri.y1 + tri.y2) / 3;
        return Math.abs(cx - rx) >= 19 && Math.abs(cx - rx) <= 28 && cy - ry > -7.5 && cy - ry <= 10;
      });
      const coolTris = s.fxGfx.triangles.filter((tri) => {
        const cx = (tri.x0 + tri.x1 + tri.x2) / 3;
        const cy = (tri.y0 + tri.y1 + tri.y2) / 3;
        return Math.abs(cx - rx) >= 19 && Math.abs(cx - rx) <= 29 && cy - ry <= -7.5 && cy - ry >= -14 && tri.alpha <= 0.35;
      });
      const unlockRingTris = s.fxGfx.triangles.filter((tri) => {
        const maxR = Math.max(
          Math.hypot(tri.x0 - rx, tri.y0 - ry),
          Math.hypot(tri.x1 - rx, tri.y1 - ry),
          Math.hypot(tri.x2 - rx, tri.y2 - ry),
        );
        return maxR >= 15.5 && maxR <= 21;
      });
      expect(shiftTris).toHaveLength(8);
      expect(coolTris).toHaveLength(8);
      expect(unlockRingTris.length).toBeGreaterThanOrEqual(48);
      expect(triPairGroupOverlapArea(thermalAll, shiftTris)).toBeLessThanOrEqual(1e-6);
      expect(triPairGroupOverlapArea(thermalAll, coolTris)).toBeLessThanOrEqual(1e-6);
      expect(triPairGroupOverlapArea(thermalAll, unlockRingTris)).toBeLessThanOrEqual(1e-6);

      // 3c. Top HUD (67 @ 85), Boss HP (111.5 @ 126), Law Badge (129 @ 146), and Touch Aim Tether clearance
      s.overheatUnlockReticleMs = 0;
      s.reticleThrottleShiftMs = 0;
      s.spaceKey!.isDown = false;
      for (const [minRetY, hudBottomY, bossBarOn, lawOn] of [
        [85, 67, false, false],
        [126, 111.5, true, false],
        [146, 129, true, true],
      ] as const) {
        const bp = s.bossPresentation.getState();
        bp.bar.visible = bossBarOn;
        bp.bar.alpha = bossBarOn ? 1 : 0;
        s.bossLawBadgeVisible = lawOn;
        s.aimX = 270;
        s.aimY = 10;
        s.fxGfx.clear();
        s.renderWorld(1);
        expect(s.lastReticleY).toBeCloseTo(minRetY, 2);
        const topC = classifyReticleRingTris(s.fxGfx.triangles, s.lastReticleX, s.lastReticleY, s.lastReticleColor);
        const topThermal = [...topC.thermalArc, ...topC.redlineTick];
        const minY = Math.min(...topThermal.flatMap((t) => [t.y0, t.y1, t.y2]));
        expect(minY, `minRetY=${minRetY}: thermal top clears HUD bottom ${hudBottomY}`).toBeGreaterThan(
          hudBottomY + 2.5,
        );
      }

      // Touch Aim Tether normal highway touch (270, 442): reticle at (270, 400), tether at y=442 -> 0 overlap
      const bp = s.bossPresentation.getState();
      bp.bar.visible = false;
      bp.bar.alpha = 0;
      s.bossLawBadgeVisible = false;
      s.touchTracker.onPointerDown({
        pointerId: 1,
        x: 270,
        y: 442,
        wasTouch: true,
        role: 'aim',
        nowMs: 1000,
      });
      const aimPt = s.touchTracker.getLastAimPoint();
      s.aimX = aimPt.x;
      s.aimY = aimPt.y;
      s.sim.turret.aimAngle = Math.atan2(s.aimY - s.sim.turret.y, s.aimX - s.sim.turret.x);
      s.renderInterp.snap(s.sim);
      s.fxGfx.clear();
      s.renderWorld(1);
      s.hudGfx.clear();
      s.renderHud();
      const touchC = classifyReticleRingTris(s.fxGfx.triangles, s.lastReticleX, s.lastReticleY, s.lastReticleColor);
      const tetherDiamondTris = s.hudGfx.triangles.filter(
        (tri) => tri.color === 0x0d1015 && Math.abs(tri.alpha - 0.88) < 1e-4,
      );
      expect(tetherDiamondTris).toHaveLength(2);
      expect(
        triPairGroupOverlapArea([...touchC.thermalArc, ...touchC.redlineTick], tetherDiamondTris),
      ).toBeLessThanOrEqual(1e-6);
      // And verify 0.000000 px² protrusion beyond the existing r=10 dark backing under touch aim
      const touchThermal = [...touchC.thermalArc, ...touchC.redlineTick];
      expect(
        Math.abs(totalTriArea(touchThermal) - triPairGroupOverlapArea(touchThermal, touchC.darkBacking)),
      ).toBeLessThanOrEqual(1e-4);

      s.touchTracker.onPointerUp(1, 1020);
      s.fxGfx.recordTriangles = false;
      s.hudGfx.recordTriangles = false;
    } finally {
      scene.events.emit('shutdown');
    }
  });

  it('4. maintains Zero-GC WebGL fast path (0 strokePath, 0 fillPath, 0 arc) and exact Canvas2D fallback parity across partial and exact segment fractions', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneProbe;

    try {
      s.sim = makeCombatSim('ashrain', 9104);
      s.aimX = 270;
      s.aimY = 360;
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
      const maxHeat = s.sim.turret.spec.maxHeat;
      const origFillTriangle = s.fxGfx.fillTriangle;

      for (const frac of [0.02, 0.31, 0.73, 0.91, 1.0] as const) {
        s.sim.turret.heat = maxHeat * frac;

        // 4a. WebGL fast path
        s.fxGfx.fillTriangle = origFillTriangle;
        s.fxGfx.recordTriangles = true;
        s.fxGfx.recordPaths = false;
        s.fxGfx.clear();
        s.renderWorld(1);
        expect(s.fxGfx.strokePathCalls, `WebGL frac=${frac}: 0 strokePath`).toBe(0);
        expect(s.fxGfx.fillPathCalls, `WebGL frac=${frac}: 0 fillPath`).toBe(0);
        expect(s.fxGfx.arcCalls, `WebGL frac=${frac}: 0 arc`).toBe(0);
        const webglC = classifyReticleRingTris(s.fxGfx.triangles, s.lastReticleX, s.lastReticleY, s.lastReticleColor);
        expect(webglC.thermalArc.length).toBeGreaterThan(0);
        const webglColor = webglC.thermalArc[0]!.color;
        const webglAlpha = webglC.thermalArc[0]!.alpha;
        const webglEndA = getArcEndAngleClockwise(webglC.thermalArc, s.lastReticleX, s.lastReticleY);
        const webglTickColor = webglC.redlineTick[0]?.color;
        const webglTickAlpha = webglC.redlineTick[0]?.alpha;

        // 4b. Canvas2D fallback (remove fillTriangle)
        (s.fxGfx as unknown as { fillTriangle: unknown }).fillTriangle = undefined;
        s.fxGfx.recordTriangles = false;
        s.fxGfx.recordPaths = true;
        s.fxGfx.clear();
        s.renderWorld(1);
        expect(s.fxGfx.arcCalls, `Canvas2D frac=${frac}: 0 arc`).toBe(0);
        const reticleFillPaths = s.fxGfx.filledPaths.filter((pts) =>
          pts.some((p) => Math.hypot(p.x - s.lastReticleX, p.y - s.lastReticleY) <= 15),
        );
        expect(reticleFillPaths, `Canvas2D frac=${frac}: 0 reticle fillPath`).toHaveLength(0);

        const arcPath = s.fxGfx.strokedPaths.find(
          (p) => Math.abs(p.width - 2.0) < 1e-4 && p.color === webglColor,
        );
        expect(arcPath, `Canvas2D frac=${frac}: matching w=2.0 thermal arc strokedPath`).toBeDefined();
        expect(arcPath!.alpha).toBeCloseTo(webglAlpha, 5);
        expect(arcPath!.points.length).toBeGreaterThanOrEqual(2);
        // Start point at 12 o'clock (rx, ry - 10)
        expect(arcPath!.points[0]!.x).toBeCloseTo(s.lastReticleX, 4);
        expect(arcPath!.points[0]!.y).toBeCloseTo(s.lastReticleY - 10, 4);
        // End point matches WebGL exact angle parity
        const lastPt = arcPath!.points[arcPath!.points.length - 1]!;
        let c2dEndA = clockwiseFrom12Rad(lastPt.x, lastPt.y, s.lastReticleX, s.lastReticleY);
        if (frac >= 1 - 1e-6 && c2dEndA < 1e-4) c2dEndA = Math.PI * 2;
        expect(c2dEndA, `Canvas2D frac=${frac}: exact end angle parity with WebGL`).toBeCloseTo(
          webglEndA,
          4,
        );
        expect(Math.hypot(lastPt.x - s.lastReticleX, lastPt.y - s.lastReticleY)).toBeCloseTo(10, 4);

        if (frac >= 0.15) {
          const tickPath = s.fxGfx.strokedPaths.find(
            (p) => Math.abs(p.width - 1.2) < 1e-4 && p.color === webglTickColor,
          );
          expect(tickPath, `Canvas2D frac=${frac}: matching Redline tick strokedPath`).toBeDefined();
          expect(tickPath!.alpha).toBeCloseTo(webglTickAlpha!, 5);
          expect(tickPath!.points).toHaveLength(2);
          const rStart = Math.hypot(
            tickPath!.points[0]!.x - s.lastReticleX,
            tickPath!.points[0]!.y - s.lastReticleY,
          );
          const rEnd = Math.hypot(
            tickPath!.points[1]!.x - s.lastReticleX,
            tickPath!.points[1]!.y - s.lastReticleY,
          );
          expect(Math.min(rStart, rEnd)).toBeGreaterThanOrEqual(8.5);
          expect(Math.max(rStart, rEnd)).toBeLessThanOrEqual(11.5);
        }
      }

      s.fxGfx.fillTriangle = origFillTriangle;
      s.fxGfx.recordTriangles = false;
      s.fxGfx.recordPaths = false;
    } finally {
      scene.events.emit('shutdown');
    }
  });

  it('5. satisfies 72-surface WCAG 2.1 (CR >= 4.5:1 over #090b10 @ 0.92, strict Flash monotonicity, Brink pulse |ΔL| < 0.085, frequency < 2.0 Hz, static 0.86 under reducedMotion or Flash-OFF)', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneProbe;

    try {
      s.sim = makeCombatSim('ashrain', 9105);
      s.aimX = 270;
      s.aimY = 360;
      s.fxGfx.recordTriangles = true;

      const surfaces = buildAll72Surfaces();
      expect(surfaces).toHaveLength(72);
      const maxHeat = s.sim.turret.spec.maxHeat;
      const flashLevels = [
        { flashEnabled: false, flashIntensity: 0 },
        { flashEnabled: true, flashIntensity: 0.01 },
        { flashEnabled: true, flashIntensity: 0.25 },
        { flashEnabled: true, flashIntensity: 0.5 },
        { flashEnabled: true, flashIntensity: 1.0 },
      ] as const;

      // 5a. Sample rendered colors & alphas across all 3 bands + redline tick at all 5 Flash levels (Brink at both trough & peak)
      const bandSamples: Array<{
        readonly label: string;
        readonly heatFrac: number;
        readonly visualTimeMs: number;
        readonly sampleTick: boolean;
      }> = [
        { label: 'below_redline', heatFrac: 0.45, visualTimeMs: 0, sampleTick: true },
        { label: 'redline_sweet', heatFrac: 0.78, visualTimeMs: 0, sampleTick: true },
        { label: 'brink_trough', heatFrac: 0.92, visualTimeMs: 468.75, sampleTick: false },
        { label: 'brink_peak', heatFrac: 0.92, visualTimeMs: 156.25, sampleTick: false },
      ];

      let brinkTroughSample: { color: number; alpha: number } | null = null;
      let brinkPeakSample: { color: number; alpha: number } | null = null;

      for (const band of bandSamples) {
        s.sim.turret.heat = maxHeat * band.heatFrac;
        s.visualTimeMs = band.visualTimeMs;
        s.prefersReducedMotion = false;

        const arcByLevel: Array<{ color: number; alpha: number }> = [];
        const tickByLevel: Array<{ color: number; alpha: number }> = [];

        for (const lvl of flashLevels) {
          s.accessibility = { ...DEFAULT_ACCESSIBILITY, ...lvl, reducedMotion: false };
          s.fxGfx.clear();
          s.renderWorld(1);
          const c = classifyReticleRingTris(s.fxGfx.triangles, s.lastReticleX, s.lastReticleY, s.lastReticleColor);
          expect(c.thermalArc.length, `${band.label} @ fi=${lvl.flashIntensity}`).toBeGreaterThan(0);
          arcByLevel.push({ color: c.thermalArc[0]!.color, alpha: c.thermalArc[0]!.alpha });
          if (band.sampleTick) {
            expect(c.redlineTick).toHaveLength(2);
            tickByLevel.push({ color: c.redlineTick[0]!.color, alpha: c.redlineTick[0]!.alpha });
          }
        }

        if (band.label === 'brink_trough') brinkTroughSample = arcByLevel[arcByLevel.length - 1]!;
        if (band.label === 'brink_peak') brinkPeakSample = arcByLevel[arcByLevel.length - 1]!;

        // Verify CR >= 4.5:1 & strict Flash monotonicity on ALL 72 surfaces (float & 8-bit)
        for (const surf of surfaces) {
          const backF = blendF(0x090b10, 0.92, surf.rgbF);
          const back8 = blend8(0x090b10, 0.92, surf.rgb8);
          const lumBackF = rgbLum(backF);
          const lumBack8 = rgbLum(back8);

          let prevArcF = -1;
          let prevArc8 = -1;
          for (let i = 0; i < arcByLevel.length; i += 1) {
            const samp = arcByLevel[i]!;
            const lF = rgbLum(blendF(samp.color, samp.alpha, backF));
            const l8 = rgbLum(blend8(samp.color, samp.alpha, back8));
            expect(
              contrastRatio(lF, lumBackF),
              `${band.label} ${surf.label} fi=${flashLevels[i]!.flashIntensity} float CR >= 4.5`,
            ).toBeGreaterThanOrEqual(4.5);
            expect(
              contrastRatio(l8, lumBack8),
              `${band.label} ${surf.label} fi=${flashLevels[i]!.flashIntensity} 8-bit CR >= 4.5`,
            ).toBeGreaterThanOrEqual(4.5);
            expect(lF).toBeGreaterThanOrEqual(prevArcF - 1e-9);
            expect(l8).toBeGreaterThanOrEqual(prevArc8 - 1e-9);
            prevArcF = lF;
            prevArc8 = l8;
          }

          if (band.sampleTick) {
            let prevTickF = -1;
            let prevTick8 = -1;
            for (let i = 0; i < tickByLevel.length; i += 1) {
              const samp = tickByLevel[i]!;
              const lF = rgbLum(blendF(samp.color, samp.alpha, backF));
              const l8 = rgbLum(blend8(samp.color, samp.alpha, back8));
              expect(contrastRatio(lF, lumBackF)).toBeGreaterThanOrEqual(4.5);
              expect(contrastRatio(l8, lumBack8)).toBeGreaterThanOrEqual(4.5);
              expect(lF).toBeGreaterThanOrEqual(prevTickF - 1e-9);
              expect(l8).toBeGreaterThanOrEqual(prevTick8 - 1e-9);
              prevTickF = lF;
              prevTick8 = l8;
            }
          }
        }
      }

      // 5b. Brink sinusoidal pulse |ΔL| < 0.085 across ALL 72 surfaces (both over backing and direct)
      expect(brinkTroughSample).not.toBeNull();
      expect(brinkPeakSample).not.toBeNull();
      expect(brinkPeakSample!.alpha).toBeGreaterThan(brinkTroughSample!.alpha + 0.05);
      for (const surf of surfaces) {
        const backF = blendF(0x090b10, 0.92, surf.rgbF);
        const back8 = blend8(0x090b10, 0.92, surf.rgb8);
        const dLBackF = Math.abs(
          rgbLum(blendF(brinkPeakSample!.color, brinkPeakSample!.alpha, backF)) -
            rgbLum(blendF(brinkTroughSample!.color, brinkTroughSample!.alpha, backF)),
        );
        const dLBack8 = Math.abs(
          rgbLum(blend8(brinkPeakSample!.color, brinkPeakSample!.alpha, back8)) -
            rgbLum(blend8(brinkTroughSample!.color, brinkTroughSample!.alpha, back8)),
        );
        const dLDirectF = Math.abs(
          rgbLum(blendF(brinkPeakSample!.color, brinkPeakSample!.alpha, surf.rgbF)) -
            rgbLum(blendF(brinkTroughSample!.color, brinkTroughSample!.alpha, surf.rgbF)),
        );
        expect(dLBackF, `${surf.label} backing float |ΔL| < 0.085`).toBeLessThan(0.085);
        expect(dLBack8, `${surf.label} backing 8-bit |ΔL| < 0.085`).toBeLessThan(0.085);
        expect(dLDirectF, `${surf.label} direct float |ΔL| < 0.085`).toBeLessThan(0.085);
      }

      // 5c. Measure actual Brink pulse frequency strictly < 2.0 Hz (1.6 Hz => < 2 complete cycles per 1000ms)
      s.sim.turret.heat = maxHeat * 0.92;
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0, reducedMotion: false };
      s.prefersReducedMotion = false;
      const alphas: number[] = [];
      for (let t = 0; t <= 1000; t += 10) {
        s.visualTimeMs = t;
        s.fxGfx.clear();
        s.renderWorld(1);
        const c = classifyReticleRingTris(s.fxGfx.triangles, s.lastReticleX, s.lastReticleY, s.lastReticleColor);
        alphas.push(c.thermalArc[0]!.alpha);
      }
      const midAlpha = (Math.min(...alphas) + Math.max(...alphas)) * 0.5;
      let risingCrossings = 0;
      for (let i = 1; i < alphas.length; i += 1) {
        if (alphas[i - 1]! < midAlpha && alphas[i]! >= midAlpha) {
          risingCrossings += 1;
        }
      }
      expect(risingCrossings, 'strictly < 2.0 Hz (< 2 rising crossings in 1.0s)').toBeGreaterThanOrEqual(1);
      expect(risingCrossings, 'strictly < 2.0 Hz (< 2 rising crossings in 1.0s)').toBeLessThan(2);

      // 5d. reducedMotion (via accessibility OR prefersReducedMotion) and !flashVisible lock Brink alpha static at 0.86
      for (const calmCase of [
        { flashEnabled: false, flashIntensity: 0, reducedMotion: false, prefersRM: false },
        { flashEnabled: true, flashIntensity: 1.0, reducedMotion: true, prefersRM: false },
        { flashEnabled: true, flashIntensity: 1.0, reducedMotion: false, prefersRM: true },
      ]) {
        s.accessibility = {
          ...DEFAULT_ACCESSIBILITY,
          flashEnabled: calmCase.flashEnabled,
          flashIntensity: calmCase.flashIntensity,
          reducedMotion: calmCase.reducedMotion,
        };
        s.prefersReducedMotion = calmCase.prefersRM;
        for (const t of [0, 156.25, 312.5, 468.75, 625]) {
          s.visualTimeMs = t;
          s.fxGfx.clear();
          s.renderWorld(1);
          const c = classifyReticleRingTris(s.fxGfx.triangles, s.lastReticleX, s.lastReticleY, s.lastReticleColor);
          expect(c.thermalArc[0]!.alpha).toBeCloseTo(0.86, 5);
        }
      }

      s.fxGfx.recordTriangles = false;
    } finally {
      scene.events.emit('shutdown');
    }
  });

  it('6. ProceduralSoundEngine.playThermalBrinkTick() enforces <= 0.12 gain, ~35ms envelope, >= 850ms internal cooldown, and honors mute / lock / masterVolume / dispose', async () => {
    const ctx = new MockAudioContext();
    const engine = new ProceduralSoundEngine({
      contextFactory: () => ctx,
      settings: { muted: false, masterVolume: 1 },
    });

    // Locked before unlock -> returns false
    expect(engine.playThermalBrinkTick()).toBe(false);

    await engine.unlock();
    ctx.currentTime = 1.0;

    // Unlocked & unmuted -> plays subtle crisp metallic thermal pressure tick
    const gainCountBefore = ctx.gains.length;
    const oscCountBefore = ctx.oscillators.length;
    expect(engine.playThermalBrinkTick()).toBe(true);

    const newGains = ctx.gains.slice(gainCountBefore);
    const newOscs = ctx.oscillators.slice(oscCountBefore);
    expect(newGains.length).toBeGreaterThanOrEqual(1);
    expect(newOscs.length).toBeGreaterThanOrEqual(1);

    // Every layer peak gain <= 0.12 and combined peak gain sum <= 0.12
    let combinedPeakGain = 0;
    for (const g of newGains) {
      const peak = Math.max(
        0,
        ...g.gain.ops.filter((op) => Number.isFinite(op.value)).map((op) => op.value),
      );
      expect(peak).toBeLessThanOrEqual(0.12);
      combinedPeakGain += peak;
    }
    expect(combinedPeakGain).toBeGreaterThan(0.01);
    expect(combinedPeakGain).toBeLessThanOrEqual(0.12);

    // Tone envelope ~35ms (stop time within [1.025, 1.055])
    const toneOsc = newOscs[0]!;
    expect(toneOsc.startedAt).toBeCloseTo(1.0, 4);
    expect(toneOsc.stoppedAt).not.toBeNull();
    const durSec = toneOsc.stoppedAt! - toneOsc.startedAt!;
    expect(durSec).toBeGreaterThanOrEqual(0.025);
    expect(durSec).toBeLessThanOrEqual(0.055);

    // Internal cooldown >= 850ms
    ctx.currentTime = 1.4;
    expect(engine.playThermalBrinkTick()).toBe(false);
    ctx.currentTime = 1.849;
    expect(engine.playThermalBrinkTick()).toBe(false);
    ctx.currentTime = 1.855;
    expect(engine.playThermalBrinkTick()).toBe(true);

    // Honors muted & masterVolume === 0 & disposed
    ctx.currentTime = 3.0;
    engine.setMuted(true);
    expect(engine.playThermalBrinkTick()).toBe(false);
    engine.setMuted(false);
    engine.setMasterVolume(0);
    expect(engine.playThermalBrinkTick()).toBe(false);
    engine.setMasterVolume(0.8);
    expect(engine.playThermalBrinkTick()).toBe(true);

    ctx.currentTime = 5.0;
    engine.dispose();
    expect(engine.playThermalBrinkTick()).toBe(false);
  });

  it('7. triggers playThermalBrinkTick() strictly on rising edge with 0.88/0.80 hysteresis, 850ms cooldown, oscillation immunity around 87-89%, and #22 90% ceiling parity', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneProbe;

    try {
      s.sim = makeCombatSim('ashrain', 9107);
      const brinkSpy = vi.spyOn(s.soundEngine, 'playThermalBrinkTick');
      const maxHeat = s.sim.turret.spec.maxHeat;
      s.pointerDownLeft = true;

      // Below 0.88 -> no trigger
      s.sim.turret.heat = maxHeat * 0.87;
      s.updateVisualEffects(16, 16, 0, 16);
      expect(brinkSpy).not.toHaveBeenCalled();
      expect(s.wasInThermalBrink).toBe(false);

      // Rising edge >= 0.88 while actively firing -> triggers ONCE, latches wasInThermalBrink & 850ms cooldown
      s.sim.turret.heat = maxHeat * 0.88;
      s.updateVisualEffects(16, 16, 0, 16);
      expect(brinkSpy).toHaveBeenCalledTimes(1);
      expect(s.wasInThermalBrink).toBe(true);
      expect(s.thermalBrinkAudioCooldownMs).toBe(850);

      // Oscillate around 87% -> 89% -> 81% -> 90% even after 900ms -> STILL only 1 call (hysteresis never dropped < 0.80!)
      for (const [hFrac, dt] of [
        [0.87, 300],
        [0.89, 300],
        [0.81, 300],
        [0.9, 300],
      ] as const) {
        s.sim.turret.heat = maxHeat * hFrac;
        s.updateVisualEffects(dt, dt, 0, dt);
      }
      expect(brinkSpy).toHaveBeenCalledTimes(1);
      expect(s.wasInThermalBrink).toBe(true);

      // Drop below 0.80 (0.79) -> clears hysteresis latch
      s.sim.turret.heat = maxHeat * 0.79;
      s.updateVisualEffects(16, 16, 0, 16);
      expect(s.wasInThermalBrink).toBe(false);

      // Re-enter >= 0.88 after cooldown already expired -> triggers 2nd time!
      s.sim.turret.heat = maxHeat * 0.89;
      s.updateVisualEffects(16, 16, 0, 16);
      expect(brinkSpy).toHaveBeenCalledTimes(2);
      expect(s.thermalBrinkAudioCooldownMs).toBe(850);

      // Drop < 0.80 and immediately re-enter >= 0.88 at +400ms (< 850ms) -> blocked by cooldown!
      s.sim.turret.heat = maxHeat * 0.75;
      s.updateVisualEffects(200, 200, 0, 200);
      expect(s.wasInThermalBrink).toBe(false);
      s.sim.turret.heat = maxHeat * 0.9;
      s.updateVisualEffects(200, 200, 0, 200);
      expect(brinkSpy).toHaveBeenCalledTimes(2);
      expect(s.thermalBrinkAudioCooldownMs).toBeCloseTo(450, 3);

      // #22 chassis-redline-governor parity: cool < 0.80 & let cooldown finish, then cross heat = 79.2% (79.2/90 = 0.88) -> triggers 3rd time!
      s.sim.expansionMods = {
        ...(s.sim.expansionMods ?? ({} as NonNullable<SimState['expansionMods']>)),
        hasRedlineGovernor: true,
        redlineGovForcedOverheatRatio: 0.9,
      };
      s.sim.turret.heat = maxHeat * 0.6;
      s.updateVisualEffects(500, 500, 0, 500);
      expect(s.wasInThermalBrink).toBe(false);
      expect(s.thermalBrinkAudioCooldownMs).toBe(0);

      s.sim.turret.heat = maxHeat * 0.792;
      s.updateVisualEffects(16, 16, 0, 16);
      expect(brinkSpy).toHaveBeenCalledTimes(3);
      expect(s.wasInThermalBrink).toBe(true);
    } finally {
      scene.events.emit('shutdown');
    }
  });

  it('8. suppresses thermal brink audio during cooling / auto-standby / hitstop / overheat / non-combat / Armory, decays cooldown monotonically across Armory, and resets cleanly across full lifecycle', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneProbe;
    const fixedDtMs = 1000 / TICK_RATE;

    try {
      s.sim = makeCombatSim('ashrain', 9108);
      const initialAshers = [...s.sim.ashers];
      const brinkSpy = vi.spyOn(s.soundEngine, 'playThermalBrinkTick');
      const maxHeat = s.sim.turret.spec.maxHeat;

      // 8a. Manual cool (Space, RMB, Touch Cool Pad) -> NEVER triggers and NEVER silently latches wasInThermalBrink
      s.pointerDownLeft = false;
      s.spaceKey!.isDown = true;
      s.sim.turret.heat = maxHeat * 0.9;
      s.updateVisualEffects(16, 16, 0, 16);
      expect(brinkSpy).not.toHaveBeenCalled();
      expect(s.wasInThermalBrink).toBe(false);
      s.spaceKey!.isDown = false;

      s.pointerDownRight = true;
      s.updateVisualEffects(16, 16, 0, 16);
      expect(brinkSpy).not.toHaveBeenCalled();
      expect(s.wasInThermalBrink).toBe(false);
      s.pointerDownRight = false;

      s.touchTracker.onPointerDown({
        pointerId: 2,
        x: 470,
        y: 874,
        wasTouch: true,
        role: 'cool',
        nowMs: 100,
      });
      s.updateVisualEffects(16, 16, 0, 16);
      expect(brinkSpy).not.toHaveBeenCalled();
      expect(s.wasInThermalBrink).toBe(false);
      s.touchTracker.onPointerUp(2, 120);

      // 8a-repro(a). Boss heat_flare pushes heat 75% -> 92% during manual cool (silent, unlatched),
      // then releasing cool and resuming fire at 91% triggers playThermalBrinkTick() once & latches true
      s.pointerDownLeft = false;
      s.spaceKey!.isDown = true;
      s.sim.turret.heat = maxHeat * 0.75;
      s.updateVisualEffects(16, 16, 0, 16);
      expect(brinkSpy).not.toHaveBeenCalled();
      expect(s.wasInThermalBrink).toBe(false);

      s.sim.turret.heat = maxHeat * 0.92;
      s.updateVisualEffects(16, 16, 0, 16);
      expect(brinkSpy).not.toHaveBeenCalled();
      expect(s.wasInThermalBrink).toBe(false);

      s.spaceKey!.isDown = false;
      s.pointerDownLeft = true;
      s.sim.turret.heat = maxHeat * 0.91;
      s.updateVisualEffects(16, 16, 0, 16);
      expect(brinkSpy).toHaveBeenCalledTimes(1);
      expect(s.wasInThermalBrink).toBe(true);

      // 8a-repro(c). Already latched while firing -> brief cool tap keeping heat >= 80% (85%) ->
      // resuming fire at 90% (even after cooldown expires) MUST NOT re-trigger (0 extra calls)
      s.pointerDownLeft = false;
      s.spaceKey!.isDown = true;
      s.sim.turret.heat = maxHeat * 0.85;
      s.updateVisualEffects(900, 900, 0, 900);
      expect(s.wasInThermalBrink).toBe(true);
      expect(s.thermalBrinkAudioCooldownMs).toBe(0);
      expect(brinkSpy).toHaveBeenCalledTimes(1);

      s.spaceKey!.isDown = false;
      s.pointerDownLeft = true;
      s.sim.turret.heat = maxHeat * 0.9;
      s.updateVisualEffects(16, 16, 0, 16);
      expect(brinkSpy).toHaveBeenCalledTimes(1);
      expect(s.wasInThermalBrink).toBe(true);

      // Cool cleanly below exit hysteresis (< 0.80) before auto-standby checks
      s.sim.turret.heat = maxHeat * 0.7;
      s.updateVisualEffects(16, 16, 0, 16);
      expect(s.wasInThermalBrink).toBe(false);

      // 8b. Auto-standby (road clear, no ashers, no LMB) -> NEVER triggers and NEVER silently latches wasInThermalBrink
      s.sim.ashers = [];
      s.pointerDownLeft = false;
      s.sim.turret.heat = maxHeat * 0.9;
      s.updateVisualEffects(16, 16, 0, 16);
      expect(brinkSpy).toHaveBeenCalledTimes(1);
      expect(s.wasInThermalBrink).toBe(false);

      // 8b-repro(b). Brief auto-standby gap at 89% (hasEngageableAsher() === false, silent, unlatched),
      // then asher enters / auto-fire resumes at 88.5% -> triggers playThermalBrinkTick() once & latches true
      s.sim.turret.heat = maxHeat * 0.89;
      s.updateVisualEffects(16, 16, 0, 16);
      expect(brinkSpy).toHaveBeenCalledTimes(1);
      expect(s.wasInThermalBrink).toBe(false);

      s.sim.ashers = initialAshers;
      s.sim.turret.heat = maxHeat * 0.885;
      s.updateVisualEffects(16, 16, 0, 16);
      expect(brinkSpy).toHaveBeenCalledTimes(2);
      expect(s.wasInThermalBrink).toBe(true);

      // Cool below exit hysteresis & drain cooldown naturally before hitstop check
      s.pointerDownLeft = false;
      s.spaceKey!.isDown = true;
      s.sim.turret.heat = maxHeat * 0.7;
      s.updateVisualEffects(900, 900, 0, 900);
      s.spaceKey!.isDown = false;
      expect(s.wasInThermalBrink).toBe(false);
      expect(s.thermalBrinkAudioCooldownMs).toBe(0);

      // 8c. Hitstop freeze (effDtMs === 0) while firing -> NEVER triggers while frozen, fires on unfreeze
      s.pointerDownLeft = true;
      s.sim.turret.heat = maxHeat * 0.9;
      s.updateVisualEffects(16, 0, 16, 16);
      expect(brinkSpy).toHaveBeenCalledTimes(2);
      expect(s.wasInThermalBrink).toBe(false);
      s.updateVisualEffects(16, 16, 0, 16);
      expect(brinkSpy).toHaveBeenCalledTimes(3);
      expect(s.wasInThermalBrink).toBe(true);

      // 8d. Overheated clears wasInThermalBrink & NEVER triggers, while monotonically decaying cooldown
      s.sim.turret.overheated = true;
      s.updateVisualEffects(50, 50, 0, 50);
      expect(s.wasInThermalBrink).toBe(false);
      expect(s.thermalBrinkAudioCooldownMs).toBeCloseTo(800, 3);
      expect(brinkSpy).toHaveBeenCalledTimes(3);
      s.sim.turret.overheated = false;

      // 8e. Armory & Showcase preserve cooldown (cannot bypass 850ms gate), decay monotonically via wallSafeDt, ignore backwards clock, NEVER trigger
      scene.update(1000, fixedDtMs);
      s.thermalBrinkAudioCooldownMs = 600;
      s.wasInThermalBrink = false;
      s.sim.turret.heat = maxHeat * 0.92;
      s.openArmory(0);
      expect(s.armoryOpen).toBe(true);
      expect(s.thermalBrinkAudioCooldownMs).toBeCloseTo(600, 3);
      scene.update(1040, 40);
      expect(s.thermalBrinkAudioCooldownMs).toBeCloseTo(560, 3);
      // Backwards clock while armoryOpen cannot accelerate decay
      scene.update(1010, 50);
      expect(s.thermalBrinkAudioCooldownMs).toBeCloseTo(560, 3);
      expect(brinkSpy).toHaveBeenCalledTimes(3);

      s.openTurretShowcase('ashrain', 'preview', false);
      expect(s.thermalBrinkAudioCooldownMs).toBeCloseTo(560, 3);
      s.closeArmoryResumeRun(false);

      // resetHeldInputs preserves cooldown
      s.resetHeldInputs();
      expect(s.thermalBrinkAudioCooldownMs).toBeCloseTo(560, 3);

      // 8f. Non-combat ('intermission') NEVER triggers & monotonically decays cooldown
      s.sim.phase = 'intermission';
      s.sim.turret.heat = maxHeat * 0.92;
      s.updateVisualEffects(60, 60, 0, 60);
      expect(s.thermalBrinkAudioCooldownMs).toBeCloseTo(500, 3);
      expect(brinkSpy).toHaveBeenCalledTimes(3);

      // 8g. Clean resets in enterUpgradePhase, freezeEndPhaseVisuals, startNewRun, and shutdown
      s.sim.phase = 'combat';
      s.wasInThermalBrink = true;
      s.thermalBrinkAudioCooldownMs = 700;
      s.enterUpgradePhase();
      expect(s.wasInThermalBrink).toBe(false);
      expect(s.thermalBrinkAudioCooldownMs).toBe(0);

      s.wasInThermalBrink = true;
      s.thermalBrinkAudioCooldownMs = 650;
      s.freezeEndPhaseVisuals('defeat');
      expect(s.wasInThermalBrink).toBe(false);
      expect(s.thermalBrinkAudioCooldownMs).toBe(0);

      s.wasInThermalBrink = true;
      s.thermalBrinkAudioCooldownMs = 550;
      s.startNewRun(9109);
      expect(s.wasInThermalBrink).toBe(false);
      expect(s.thermalBrinkAudioCooldownMs).toBe(0);

      s.wasInThermalBrink = true;
      s.thermalBrinkAudioCooldownMs = 450;
      scene.events.emit('shutdown');
      expect(s.wasInThermalBrink).toBe(false);
      expect(s.thermalBrinkAudioCooldownMs).toBe(0);
    } finally {
      scene.events.emit('shutdown');
    }
  });

  it('9. mirrors sim #24 chassis-furnace-overpressure Redline suppression, honors custom redlineMaxRatio, preserves Brink safety cues, sanitizes non-finite inputs, and keeps Canvas2D parity', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneProbe;

    try {
      s.sim = makeCombatSim('ashrain', 9109);
      s.aimX = 270;
      s.aimY = 360;
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
      s.prefersReducedMotion = false;
      s.fxGfx.recordTriangles = true;

      const maxHeat = s.sim.turret.spec.maxHeat;
      expect(maxHeat).toBeGreaterThan(0);
      const em = (s.sim.expansionMods ??
        (s.sim.expansionMods = {} as NonNullable<SimState['expansionMods']>)) as NonNullable<
        SimState['expansionMods']
      >;

      // 9a. #24 chassis-furnace-overpressure in Tier 3 (70%–87% heat):
      // sim.turret.inRedlineZone === false -> arc stays below-redline (0xe0be8a Flash-ON / 0xc8a472 Flash-OFF), 0 Redline ticks
      em.hasFurnaceOverpressure = true;
      em.furnaceOverpressureArmed = false;
      em.furnaceStacks = 0;
      s.sim.turret.throttleTier = 3;
      s.sim.turret.heat = maxHeat * 0.78;
      stepSim(s.sim, { aimX: s.aimX, aimY: s.aimY, holdFire: false, throttleTier: 3 });
      expect(s.sim.turret.throttleTier).toBe(3);
      expect(s.sim.turret.heat / maxHeat).toBeGreaterThanOrEqual(0.7);
      expect(s.sim.turret.heat / maxHeat).toBeLessThan(0.88);
      expect(s.sim.turret.inRedlineZone).toBe(false);

      for (const heatFrac of [0.72, 0.78, 0.87] as const) {
        s.sim.turret.heat = maxHeat * heatFrac;
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
        s.fxGfx.clear();
        s.renderWorld(1);
        expect(s.fxGfx.strokePathCalls).toBe(0);
        expect(s.fxGfx.fillPathCalls).toBe(0);
        expect(s.fxGfx.arcCalls).toBe(0);
        let c = classifyReticleRingTris(
          s.fxGfx.triangles,
          s.lastReticleX,
          s.lastReticleY,
          s.lastReticleColor,
        );
        expect(c.thermalArc.length, `#24 T3 heat=${heatFrac}: arc rendered`).toBeGreaterThan(0);
        expect(c.thermalArc[0]!.color, `#24 T3 heat=${heatFrac}: below-redline ON color`).toBe(
          0xe0be8a,
        );
        expect(c.redlineTick, `#24 T3 heat=${heatFrac}: 0 Redline ticks`).toHaveLength(0);

        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };
        s.fxGfx.clear();
        s.renderWorld(1);
        c = classifyReticleRingTris(
          s.fxGfx.triangles,
          s.lastReticleX,
          s.lastReticleY,
          s.lastReticleColor,
        );
        expect(c.thermalArc[0]!.color, `#24 T3 heat=${heatFrac}: below-redline OFF color`).toBe(
          0xc8a472,
        );
        expect(c.redlineTick, `#24 T3 Flash-OFF heat=${heatFrac}: 0 Redline ticks`).toHaveLength(0);
      }

      // 9b. #24 in Tier 1 & Tier 2 with furnaceOverpressureArmed = true && furnaceStacks > 0 -> Redline suppressed
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
      for (const tier of [1, 2] as const) {
        s.sim.turret.throttleTier = tier;
        em.furnaceOverpressureArmed = true;
        em.furnaceStacks = 2;
        s.sim.turret.heat = maxHeat * 0.78;
        stepSim(s.sim, { aimX: s.aimX, aimY: s.aimY, holdFire: false, throttleTier: tier });
        expect(s.sim.turret.inRedlineZone, `#24 T${tier} armed sim inRedlineZone`).toBe(false);

        s.fxGfx.clear();
        s.renderWorld(1);
        const c = classifyReticleRingTris(
          s.fxGfx.triangles,
          s.lastReticleX,
          s.lastReticleY,
          s.lastReticleColor,
        );
        expect(c.thermalArc.length).toBeGreaterThan(0);
        expect(c.thermalArc[0]!.color, `#24 T${tier} armed: below-redline color`).toBe(0xe0be8a);
        expect(c.redlineTick, `#24 T${tier} armed: 0 Redline ticks`).toHaveLength(0);
      }

      // 9c. #24 in Tier 1/2 with furnaceOverpressureArmed = false OR furnaceStacks = 0 -> native Redline works normally
      for (const cfg of [
        { label: 'T2 unarmed', tier: 2 as const, armed: false, stacks: 0 },
        { label: 'T1 armed-zero-stacks', tier: 1 as const, armed: true, stacks: 0 },
      ]) {
        s.sim.turret.throttleTier = cfg.tier;
        em.furnaceOverpressureArmed = cfg.armed;
        em.furnaceStacks = cfg.stacks;
        s.sim.turret.heat = maxHeat * 0.78;
        stepSim(s.sim, { aimX: s.aimX, aimY: s.aimY, holdFire: false, throttleTier: cfg.tier });
        expect(s.sim.turret.inRedlineZone, `#24 ${cfg.label} sim inRedlineZone`).toBe(true);

        s.fxGfx.clear();
        s.renderWorld(1);
        const c = classifyReticleRingTris(
          s.fxGfx.triangles,
          s.lastReticleX,
          s.lastReticleY,
          s.lastReticleColor,
        );
        expect(c.thermalArc[0]!.color, `#24 ${cfg.label}: native Redline gold`).toBe(0xf5be58);
        expect(c.redlineTick, `#24 ${cfg.label}: 2 Redline ticks`).toHaveLength(2);
        expect(c.redlineTick[0]!.color, `#24 ${cfg.label}: hot cream tick`).toBe(0xfef3c7);
      }

      // 9d. #24 at Brink (>= 88% heat): Brink crimson arc + playThermalBrinkTick() STILL fire normally
      const brinkSpy = vi.spyOn(s.soundEngine, 'playThermalBrinkTick');
      s.pointerDownLeft = true;
      s.wasInThermalBrink = false;
      s.thermalBrinkAudioCooldownMs = 0;

      // Tier 3 suppressed at 90% heat -> Brink crimson arc, 0 Redline ticks, Brink audio fires once
      s.sim.turret.throttleTier = 3;
      em.furnaceOverpressureArmed = false;
      em.furnaceStacks = 0;
      s.sim.turret.heat = maxHeat * 0.9;
      s.updateVisualEffects(16, 16, 0, 16);
      expect(brinkSpy).toHaveBeenCalledTimes(1);
      expect(s.wasInThermalBrink).toBe(true);

      s.fxGfx.clear();
      s.renderWorld(1);
      let brinkC = classifyReticleRingTris(
        s.fxGfx.triangles,
        s.lastReticleX,
        s.lastReticleY,
        s.lastReticleColor,
      );
      expect(brinkC.thermalArc[0]!.color).toBe(0xf27d5f);
      expect(brinkC.redlineTick).toHaveLength(0);

      // Cool below exit hysteresis & let both audio (850ms) and visual (340ms) Brink cooldowns expire, then verify Tier 1 armed Brink also fires
      s.sim.turret.throttleTier = 1;
      em.furnaceOverpressureArmed = true;
      em.furnaceStacks = 2;
      s.sim.turret.heat = maxHeat * 0.7;
      s.updateVisualEffects(16, 16, 0, 16);
      s.updateVisualEffects(900, 900, 0, 900);
      expect(s.wasInThermalBrink).toBe(false);
      expect(s.thermalBrinkAudioCooldownMs).toBe(0);

      s.sim.turret.heat = maxHeat * 0.9;
      s.updateVisualEffects(16, 16, 0, 16);
      expect(brinkSpy).toHaveBeenCalledTimes(2);
      expect(s.wasInThermalBrink).toBe(true);

      s.fxGfx.clear();
      s.renderWorld(1);
      brinkC = classifyReticleRingTris(
        s.fxGfx.triangles,
        s.lastReticleX,
        s.lastReticleY,
        s.lastReticleColor,
      );
      expect(brinkC.thermalArc[0]!.color).toBe(0xf27d5f);
      expect(brinkC.redlineTick).toHaveLength(0);
      s.pointerDownLeft = false;

      // 9e. Custom redlineMaxRatio < 0.88 (0.80) at 75% vs 84% vs 88% heat, plus inverted redlineMaxRatio < redlineMinRatio
      em.hasFurnaceOverpressure = false;
      em.furnaceOverpressureArmed = false;
      em.furnaceStacks = 0;
      s.sim.turret.throttleTier = 1;
      s.sim.turret.redlineMinRatio = 0.7;
      s.sim.turret.redlineMaxRatio = 0.8;

      // 75% inside [70%, 80%] -> Redline gold arc + hot cream tick
      s.sim.turret.heat = maxHeat * 0.75;
      s.fxGfx.clear();
      s.renderWorld(1);
      let customC = classifyReticleRingTris(
        s.fxGfx.triangles,
        s.lastReticleX,
        s.lastReticleY,
        s.lastReticleColor,
      );
      expect(customC.thermalArc[0]!.color).toBe(0xf5be58);
      expect(customC.redlineTick).toHaveLength(2);
      expect(customC.redlineTick[0]!.color).toBe(0xfef3c7);

      // Advance >= 340ms visual Brink anti-strobe re-entry guard while below exit threshold (heatFrac = 0.75 < 0.80) before verifying 88% Brink entry
      s.updateVisualEffects(340, 340, 0, 340);

      // 84% above redlineMax (80%) and below Brink (88%) -> below-redline arc + tickHot = false (0xf5be58 ON / 0xd4a458 OFF)
      s.sim.turret.heat = maxHeat * 0.84;
      s.fxGfx.clear();
      s.renderWorld(1);
      customC = classifyReticleRingTris(
        s.fxGfx.triangles,
        s.lastReticleX,
        s.lastReticleY,
        s.lastReticleColor,
      );
      expect(customC.thermalArc[0]!.color).toBe(0xe0be8a);
      expect(customC.redlineTick).toHaveLength(2);
      expect(customC.redlineTick[0]!.color).toBe(0xf5be58);

      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };
      s.fxGfx.clear();
      s.renderWorld(1);
      customC = classifyReticleRingTris(
        s.fxGfx.triangles,
        s.lastReticleX,
        s.lastReticleY,
        s.lastReticleColor,
      );
      expect(customC.thermalArc[0]!.color).toBe(0xc8a472);
      expect(customC.redlineTick).toHaveLength(2);
      expect(customC.redlineTick[0]!.color).toBe(0xd4a458);
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };

      // 88% at Brink -> Brink crimson arc
      s.sim.turret.heat = maxHeat * 0.88;
      s.fxGfx.clear();
      s.renderWorld(1);
      customC = classifyReticleRingTris(
        s.fxGfx.triangles,
        s.lastReticleX,
        s.lastReticleY,
        s.lastReticleColor,
      );
      expect(customC.thermalArc[0]!.color).toBe(0xf27d5f);

      // Inverted range redlineMaxRatio (0.60) < redlineMinRatio (0.70) -> below-redline arc + 0 Redline ticks
      s.sim.turret.redlineMaxRatio = 0.6;
      s.sim.turret.heat = maxHeat * 0.75;
      s.fxGfx.clear();
      s.renderWorld(1);
      customC = classifyReticleRingTris(
        s.fxGfx.triangles,
        s.lastReticleX,
        s.lastReticleY,
        s.lastReticleColor,
      );
      expect(customC.thermalArc[0]!.color).toBe(0xe0be8a);
      expect(customC.redlineTick).toHaveLength(0);

      // 9f. Non-finite / invalid furnaceStacks, throttleTier & redlineMaxRatio sanitization guards + Canvas2D fallback parity
      s.sim.turret.redlineMinRatio = 0.7;
      s.sim.turret.redlineMaxRatio = 0.9;
      s.sim.turret.heat = maxHeat * 0.78;
      em.hasFurnaceOverpressure = true;
      em.furnaceOverpressureArmed = true;
      s.sim.turret.throttleTier = 1;
      for (const badStacks of [Number.NaN, Number.POSITIVE_INFINITY, -2] as const) {
        em.furnaceStacks = badStacks;
        s.fxGfx.clear();
        expect(() => s.renderWorld(1)).not.toThrow();
        const c = classifyReticleRingTris(
          s.fxGfx.triangles,
          s.lastReticleX,
          s.lastReticleY,
          s.lastReticleColor,
        );
        expect(c.thermalArc[0]!.color, `bad furnaceStacks=${badStacks}: native Redline`).toBe(
          0xf5be58,
        );
        expect(c.redlineTick, `bad furnaceStacks=${badStacks}: 2 ticks`).toHaveLength(2);
      }

      // Non-finite throttleTier with #24 unarmed falls back via clampThrottleTier to Tier 1 (not suppressed)
      em.furnaceOverpressureArmed = false;
      em.furnaceStacks = 0;
      (s.sim.turret as { throttleTier: number }).throttleTier = Number.NaN;
      s.fxGfx.clear();
      expect(() => s.renderWorld(1)).not.toThrow();
      let sanC = classifyReticleRingTris(
        s.fxGfx.triangles,
        s.lastReticleX,
        s.lastReticleY,
        s.lastReticleColor,
      );
      expect(sanC.thermalArc[0]!.color).toBe(0xf5be58);
      expect(sanC.redlineTick).toHaveLength(2);

      // Non-finite / <= 0 / > 1 redlineMaxRatio sanitization
      em.hasFurnaceOverpressure = false;
      s.sim.turret.throttleTier = 1;
      for (const badMax of [
        Number.NaN,
        Number.POSITIVE_INFINITY,
        Number.NEGATIVE_INFINITY,
        0,
        -0.5,
        1.5,
      ] as const) {
        s.sim.turret.redlineMaxRatio = badMax;
        s.sim.turret.heat = maxHeat * 0.78;
        s.fxGfx.clear();
        expect(() => s.renderWorld(1)).not.toThrow();
        for (const t of s.fxGfx.triangles) {
          expect(Number.isFinite(t.x0) && Number.isFinite(t.y0)).toBe(true);
          expect(Number.isFinite(t.x1) && Number.isFinite(t.y1)).toBe(true);
          expect(Number.isFinite(t.x2) && Number.isFinite(t.y2)).toBe(true);
        }
        sanC = classifyReticleRingTris(
          s.fxGfx.triangles,
          s.lastReticleX,
          s.lastReticleY,
          s.lastReticleColor,
        );
        expect(sanC.thermalArc[0]!.color, `bad redlineMaxRatio=${badMax}: sanitized Redline`).toBe(
          0xf5be58,
        );
        expect(sanC.redlineTick, `bad redlineMaxRatio=${badMax}: 2 ticks`).toHaveLength(2);
      }

      // Canvas2D fallback parity (fillTriangle = undefined)
      const origFillTriangle = s.fxGfx.fillTriangle;
      (s.fxGfx as unknown as { fillTriangle: unknown }).fillTriangle = undefined;
      s.fxGfx.recordTriangles = false;
      s.fxGfx.recordPaths = true;

      // Canvas2D: #24 Tier 3 suppressed at 78% heat -> below-redline arc (0xe0be8a), 0 Redline ticks (w = 1.2)
      em.hasFurnaceOverpressure = true;
      em.furnaceOverpressureArmed = false;
      em.furnaceStacks = 0;
      s.sim.turret.throttleTier = 3;
      s.sim.turret.redlineMaxRatio = 0.9;
      s.sim.turret.heat = maxHeat * 0.78;
      s.fxGfx.clear();
      s.renderWorld(1);
      expect(
        s.fxGfx.strokedPaths.find((p) => Math.abs(p.width - 2.0) < 1e-4 && p.color === 0xe0be8a),
        'Canvas2D #24 T3: below-redline w=2.0 arc',
      ).toBeDefined();
      expect(
        s.fxGfx.strokedPaths.filter((p) => Math.abs(p.width - 1.2) < 1e-4),
        'Canvas2D #24 T3: 0 Redline tick paths',
      ).toHaveLength(0);

      // Canvas2D: #24 Tier 1 armed suppressed at 78% heat -> below-redline arc (0xe0be8a), 0 Redline ticks
      s.sim.turret.throttleTier = 1;
      em.furnaceOverpressureArmed = true;
      em.furnaceStacks = 2;
      s.fxGfx.clear();
      s.renderWorld(1);
      expect(
        s.fxGfx.strokedPaths.find((p) => Math.abs(p.width - 2.0) < 1e-4 && p.color === 0xe0be8a),
        'Canvas2D #24 T1 armed: below-redline w=2.0 arc',
      ).toBeDefined();
      expect(
        s.fxGfx.strokedPaths.filter((p) => Math.abs(p.width - 1.2) < 1e-4),
        'Canvas2D #24 T1 armed: 0 Redline tick paths',
      ).toHaveLength(0);

      // Canvas2D: custom redlineMaxRatio = 0.80 at 84% heat -> below-redline arc (0xe0be8a) + non-hot tick (0xf5be58)
      em.hasFurnaceOverpressure = false;
      em.furnaceOverpressureArmed = false;
      em.furnaceStacks = 0;
      s.sim.turret.redlineMaxRatio = 0.8;
      s.sim.turret.heat = maxHeat * 0.84;
      s.fxGfx.clear();
      s.renderWorld(1);
      expect(
        s.fxGfx.strokedPaths.find((p) => Math.abs(p.width - 2.0) < 1e-4 && p.color === 0xe0be8a),
        'Canvas2D redlineMax=0.80 @ 84%: below-redline w=2.0 arc',
      ).toBeDefined();
      const c2dTick = s.fxGfx.strokedPaths.find((p) => Math.abs(p.width - 1.2) < 1e-4);
      expect(c2dTick, 'Canvas2D redlineMax=0.80 @ 84%: Redline tick present').toBeDefined();
      expect(c2dTick!.color, 'Canvas2D redlineMax=0.80 @ 84%: tickHot=false color').toBe(0xf5be58);

      s.fxGfx.fillTriangle = origFillTriangle;
      s.fxGfx.recordPaths = false;
    } finally {
      scene.events.emit('shutdown');
    }
  });

  it('10. prevents 8.9 Hz visual Brink strobe via 0.88/0.80 hysteresis + >= 340ms monotonic re-entry guard across vanilla ashrain, #22 hover, synthetic kill-refund spikes, Armory/lifecycle & Canvas2D parity', () => {
    const fixedDtMs = 1000 / TICK_RATE;

    // 10a. Real stepSim() vanilla ashrain Tier 1 climb across 88% (heat = 85.2 -> 91+):
    // must produce strictly 1 single OFF -> ON visual Brink transition (0 gold <-> crimson oscillations)
    // under BOTH Flash-ON and Flash-OFF + reducedMotion.
    for (const mode of [
      {
        label: 'Flash-ON',
        accessibility: { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0, reducedMotion: false },
        prefersRM: false,
        brinkColor: 0xf27d5f,
      },
      {
        label: 'Flash-OFF+reducedMotion',
        accessibility: { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0, reducedMotion: true },
        prefersRM: true,
        brinkColor: 0xe86d50,
      },
    ] as const) {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      try {
        s.sim = makeCombatSim('ashrain', 9110);
        s.sim.ashers[0]!.hp = 100_000;
        s.sim.ashers[0]!.maxHp = 100_000;
        s.aimX = TURRET_X;
        s.aimY = 360;
        s.accessibility = { ...mode.accessibility };
        s.prefersReducedMotion = mode.prefersRM;
        s.fxGfx.recordTriangles = true;

        const maxHeat = s.sim.turret.spec.maxHeat;
        s.sim.turret.throttleTier = 1;
        s.sim.turret.heat = maxHeat * 0.852;
        s.sim.turret.fireCooldown = 0;

        let rawCrossUp = 0;
        let rawCrossDown = 0;
        let prevRawBrink = false;
        let visualOnTransitions = 0;
        let visualOffTransitions = 0;
        let prevVisualBrink = false;

        for (let tick = 0; tick < 90 && !s.sim.turret.overheated; tick += 1) {
          s.updateVisualEffects(fixedDtMs, fixedDtMs, 0, fixedDtMs);
          stepSim(s.sim, { aimX: s.aimX, aimY: s.aimY, holdFire: true, throttleTier: 1 });
          if (s.sim.turret.overheated) break;
          const rawBrink = s.sim.turret.heat / maxHeat >= 0.88 - 1e-9;
          if (rawBrink && !prevRawBrink) rawCrossUp += 1;
          if (!rawBrink && prevRawBrink) rawCrossDown += 1;
          prevRawBrink = rawBrink;

          s.fxGfx.clear();
          s.renderWorld(1);
          const c = classifyReticleRingTris(
            s.fxGfx.triangles,
            s.lastReticleX,
            s.lastReticleY,
            s.lastReticleColor,
          );
          expect(c.thermalArc.length, `${mode.label} tick=${tick}: arc rendered`).toBeGreaterThan(0);
          const isVisualBrink = c.thermalArc[0]!.color === mode.brinkColor;
          if (isVisualBrink && !prevVisualBrink) visualOnTransitions += 1;
          if (!isVisualBrink && prevVisualBrink) visualOffTransitions += 1;
          prevVisualBrink = isVisualBrink;
          if (s.sim.turret.heat >= maxHeat * 0.925) break;
        }

        // Confirm real sawtooth genuinely crossed 88% up & down multiple times during climb
        expect(rawCrossUp, `${mode.label}: real ashrain sawtooth crosses >= 88% multiple times`).toBeGreaterThanOrEqual(3);
        expect(rawCrossDown, `${mode.label}: real ashrain sawtooth dips < 88% multiple times`).toBeGreaterThanOrEqual(2);
        // Visual Brink MUST transition OFF -> ON strictly ONCE with 0 gold <-> crimson drop-backs
        expect(visualOnTransitions, `${mode.label}: strictly 1 OFF -> ON visual Brink entry`).toBe(1);
        expect(visualOffTransitions, `${mode.label}: 0 ON -> OFF visual Brink strobe drop-backs`).toBe(0);

        s.fxGfx.recordTriangles = false;
      } finally {
        scene.events.emit('shutdown');
      }
    }

    // 10b. Real stepSim() ashrain Tier 1 + #22 Redline Governor + Armory cooling_manifold Lv5 hover across 79.20:
    // raw heatFrac oscillates across 0.88 dozens of times at 8.9 Hz, yet visual Brink emits 0 flicker cycles!
    {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      try {
        const sim = createSimState(9111, {
          ...turretDefToCreateSimOptions(TURRET_BY_ID.ashrain, { coolRateBonusRatio: 0.15 }),
          tideProvider: makeStaticTideProvider(
            { ...DEFAULT_ASHER_SPEC, maxHp: 100_000, speed: 0 },
            { count: 1, startDelayTicks: 9999 },
          ),
        });
        sim.phase = 'combat';
        sim.ashers = [
          {
            id: 952,
            kind: 'ashling',
            name: DEFAULT_ASHER_SPEC.name,
            archetype: DEFAULT_ASHER_SPEC.archetype,
            x: TURRET_X,
            y: 360,
            vx: 0,
            vy: 0,
            radius: 17,
            hp: 100_000,
            maxHp: 100_000,
            shield: 0,
            maxShield: 0,
            armor: 0,
            hardness: 0,
            speed: 0,
            contactDamage: 10,
            reward: 5,
            formIndex: 0,
            hitFlashMs: 0,
            isBoss: false,
          },
        ];
        sim.turret.overheated = false;
        sim.turret.throttleTier = 1;
        sim.turret.fireCooldown = 0;
        sim.expansionMods = {
          ...(sim.expansionMods ?? ({} as NonNullable<SimState['expansionMods']>)),
          hasRedlineGovernor: true,
          redlineGovHeatMult: 0.88,
          redlineGovForcedOverheatRatio: 0.9,
        };
        const maxHeat = sim.turret.spec.maxHeat;
        const govCap = maxHeat * 0.9;
        sim.turret.heat = maxHeat * 0.764;
        s.sim = sim;
        s.aimX = TURRET_X;
        s.aimY = 360;
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
        s.prefersReducedMotion = false;
        s.fxGfx.recordTriangles = true;

        let rawCrossUp = 0;
        let rawCrossDown = 0;
        let prevRawBrink = false;
        let visualOnTransitions = 0;
        let visualOffTransitions = 0;
        let prevVisualBrink = false;

        for (let tick = 0; tick < 360 && !s.sim.turret.overheated; tick += 1) {
          s.updateVisualEffects(fixedDtMs, fixedDtMs, 0, fixedDtMs);
          stepSim(s.sim, { aimX: s.aimX, aimY: s.aimY, holdFire: true, throttleTier: 1 });
          if (s.sim.turret.overheated) break;
          const rawBrink = s.sim.turret.heat / govCap >= 0.88 - 1e-9;
          if (rawBrink && !prevRawBrink) rawCrossUp += 1;
          if (!rawBrink && prevRawBrink) rawCrossDown += 1;
          prevRawBrink = rawBrink;

          s.fxGfx.clear();
          s.renderWorld(1);
          const c = classifyReticleRingTris(
            s.fxGfx.triangles,
            s.lastReticleX,
            s.lastReticleY,
            s.lastReticleColor,
          );
          const isVisualBrink = c.thermalArc[0]!.color === 0xf27d5f;
          if (isVisualBrink && !prevVisualBrink) visualOnTransitions += 1;
          if (!isVisualBrink && prevVisualBrink) visualOffTransitions += 1;
          prevVisualBrink = isVisualBrink;
        }

        expect(rawCrossUp, '#22 hover: raw 79.20 upward crossings >= 20').toBeGreaterThanOrEqual(20);
        expect(rawCrossDown, '#22 hover: raw 79.20 downward crossings >= 20').toBeGreaterThanOrEqual(20);
        expect(visualOnTransitions, '#22 hover: strictly 1 visual Brink entry').toBe(1);
        expect(visualOffTransitions, '#22 hover: 0 visual Brink flicker cycles').toBe(0);

        s.fxGfx.recordTriangles = false;
      } finally {
        scene.events.emit('shutdown');
      }
    }

    // 10c. Clean 0.88 / 0.80 hysteresis band & strict < 0.80 exit
    {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      try {
        s.sim = makeCombatSim('ashrain', 9112);
        s.aimX = 270;
        s.aimY = 360;
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
        s.prefersReducedMotion = false;
        s.fxGfx.recordTriangles = true;
        const maxHeat = s.sim.turret.spec.maxHeat;

        // Enter Brink at 0.88 -> arms & holds 340ms anti-strobe guard while active
        s.sim.turret.heat = maxHeat * 0.88;
        s.fxGfx.clear();
        s.renderWorld(1);
        let c = classifyReticleRingTris(s.fxGfx.triangles, s.lastReticleX, s.lastReticleY, s.lastReticleColor);
        expect(c.thermalArc[0]!.color).toBe(0xf27d5f);
        expect(s.reticleThermalVisualBrink).toBe(true);
        expect(s.reticleThermalVisualBrinkCooldownMs).toBe(340);

        // Stay latched in [0.80, 0.88) and confirm cooldown does NOT decay while Brink remains active
        for (const frac of [0.875, 0.84, 0.805, 0.8] as const) {
          s.sim.turret.heat = maxHeat * frac;
          s.updateVisualEffects(200, 200, 0, 200);
          s.fxGfx.clear();
          s.renderWorld(1);
          c = classifyReticleRingTris(s.fxGfx.triangles, s.lastReticleX, s.lastReticleY, s.lastReticleColor);
          expect(c.thermalArc[0]!.color, `frac=${frac}: stays Brink crimson in hysteresis band`).toBe(0xf27d5f);
          expect(s.reticleThermalVisualBrink, `frac=${frac}: visualBrink latched true`).toBe(true);
          expect(s.reticleThermalVisualBrinkCooldownMs, `frac=${frac}: 340ms guard held while active`).toBe(340);
        }

        // Drop strictly < 0.80 (0.79) -> exits cleanly back to Redline gold & arms 340ms re-entry guard
        s.sim.turret.heat = maxHeat * 0.79;
        s.fxGfx.clear();
        s.renderWorld(1);
        c = classifyReticleRingTris(s.fxGfx.triangles, s.lastReticleX, s.lastReticleY, s.lastReticleColor);
        expect(c.thermalArc[0]!.color).toBe(0xf5be58);
        expect(s.reticleThermalVisualBrink).toBe(false);
        expect(s.reticleThermalVisualBrinkCooldownMs).toBe(340);

        // Also stays cleanly Below Redline at 0.50
        s.sim.turret.heat = maxHeat * 0.5;
        s.fxGfx.clear();
        s.renderWorld(1);
        c = classifyReticleRingTris(s.fxGfx.triangles, s.lastReticleX, s.lastReticleY, s.lastReticleColor);
        expect(c.thermalArc[0]!.color).toBe(0xe0be8a);
        expect(s.reticleThermalVisualBrink).toBe(false);

        s.fxGfx.recordTriangles = false;
      } finally {
        scene.events.emit('shutdown');
      }
    }

    // 10d. Rapid synthetic kill-refund oscillation (0.90 -> 0.70 -> 0.90 every 50ms over 1500ms)
    // + monotonic re-entry guard across Armory & backwards clock
    {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      try {
        s.sim = makeCombatSim('ashrain', 9113);
        s.aimX = 270;
        s.aimY = 360;
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
        s.prefersReducedMotion = false;
        s.fxGfx.recordTriangles = true;
        const maxHeat = s.sim.turret.spec.maxHeat;

        const transitions: Array<{ readonly t: number; readonly toBrink: boolean }> = [];
        let prevVisualBrink = false;
        for (let step = 0; step <= 30; step += 1) {
          const t = step * 50;
          const frac = step % 2 === 0 ? 0.9 : 0.7;
          s.sim.turret.heat = maxHeat * frac;
          if (step > 0) {
            s.updateVisualEffects(50, 50, 0, 50);
          }
          s.fxGfx.clear();
          s.renderWorld(1);
          const c = classifyReticleRingTris(
            s.fxGfx.triangles,
            s.lastReticleX,
            s.lastReticleY,
            s.lastReticleColor,
          );
          const isVisualBrink = c.thermalArc[0]!.color === 0xf27d5f;
          if (isVisualBrink !== prevVisualBrink) {
            transitions.push({ t, toBrink: isVisualBrink });
            prevVisualBrink = isVisualBrink;
          }
        }

        // Verify Brink actually re-entered after >= 340ms (not permanently stuck OFF)
        const onTimes = transitions.filter((tr) => tr.toBrink).map((tr) => tr.t);
        const offTimes = transitions.filter((tr) => !tr.toBrink).map((tr) => tr.t);
        expect(onTimes.length).toBeGreaterThanOrEqual(3);
        expect(offTimes.length).toBeGreaterThanOrEqual(2);

        // Every OFF -> next ON gap must be >= 340ms
        for (let i = 0; i < offTimes.length; i += 1) {
          const nextOn = onTimes.find((tOn) => tOn > offTimes[i]!);
          if (nextOn !== undefined) {
            expect(
              nextOn - offTimes[i]!,
              `OFF@${offTimes[i]} -> ON@${nextOn} gap >= 340ms`,
            ).toBeGreaterThanOrEqual(340);
          }
        }

        // Every 1000ms sliding window [wStart, wStart + 1000] has strictly <= 6 opposing transitions (<= 3 flashes)
        for (let wStart = 0; wStart <= 500; wStart += 10) {
          const inWindow = transitions.filter((tr) => tr.t >= wStart && tr.t <= wStart + 1000);
          expect(
            inWindow.length,
            `window [${wStart}, ${wStart + 1000}] opposing transitions <= 6 (<= 3 flashes)`,
          ).toBeLessThanOrEqual(6);
        }

        // Monotonic guard across Armory & backwards clock
        s.sim.turret.heat = maxHeat * 0.7;
        s.updateVisualEffects(16, 16, 0, 16);
        s.updateVisualEffects(400, 400, 0, 400);
        s.sim.turret.heat = maxHeat * 0.92;
        s.fxGfx.clear();
        s.renderWorld(1);
        expect(s.reticleThermalVisualBrink).toBe(true);

        scene.update(2000, fixedDtMs);
        s.openArmory(0);
        expect(s.armoryOpen).toBe(true);
        expect(s.reticleThermalVisualBrink).toBe(false);
        expect(s.reticleThermalVisualBrinkCooldownMs).toBeCloseTo(340, 3);

        scene.update(2040, 40);
        expect(s.reticleThermalVisualBrinkCooldownMs).toBeCloseTo(300, 3);
        // Backwards clock while Armory is open cannot accelerate visual Brink cooldown decay
        scene.update(2010, 50);
        expect(s.reticleThermalVisualBrinkCooldownMs).toBeCloseTo(300, 3);

        s.closeArmoryResumeRun(false);
        s.resetHeldInputs();
        expect(s.reticleThermalVisualBrinkCooldownMs).toBeCloseTo(300, 3);

        // Immediately resuming combat at 92% heat stays blocked until the remaining 300ms expires
        s.sim.turret.heat = maxHeat * 0.92;
        s.fxGfx.clear();
        s.renderWorld(1);
        let c = classifyReticleRingTris(s.fxGfx.triangles, s.lastReticleX, s.lastReticleY, s.lastReticleColor);
        expect(c.thermalArc[0]!.color).not.toBe(0xf27d5f);
        expect(s.reticleThermalVisualBrink).toBe(false);

        // 299ms elapsed (< remaining 300ms): still 1ms left, Brink remains blocked
        s.updateVisualEffects(299, 299, 0, 299);
        expect(s.reticleThermalVisualBrinkCooldownMs).toBeCloseTo(1, 3);
        expect(s.reticleThermalVisualBrink).toBe(false);

        // Final +1ms reaches full 340ms guard -> immediately re-enters Brink & re-arms 340ms guard
        s.updateVisualEffects(1, 1, 0, 1);
        expect(s.reticleThermalVisualBrink).toBe(true);
        expect(s.reticleThermalVisualBrinkCooldownMs).toBe(340);
        s.fxGfx.clear();
        s.renderWorld(1);
        c = classifyReticleRingTris(s.fxGfx.triangles, s.lastReticleX, s.lastReticleY, s.lastReticleColor);
        expect(c.thermalArc[0]!.color).toBe(0xf27d5f);
        expect(s.reticleThermalVisualBrink).toBe(true);

        s.fxGfx.recordTriangles = false;
      } finally {
        scene.events.emit('shutdown');
      }
    }

    // 10e. Full lifecycle resets (overheat / non-combat / upgrade / end-phase / startNewRun / shutdown)
    // + Canvas2D fallback parity
    {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      try {
        s.sim = makeCombatSim('ashrain', 9114);
        s.aimX = 270;
        s.aimY = 360;
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
        s.prefersReducedMotion = false;
        const maxHeat = s.sim.turret.spec.maxHeat;

        // Overheated clears visual Brink & arms 340ms anti-strobe cooldown
        s.sim.turret.heat = maxHeat * 0.92;
        s.renderWorld(1);
        expect(s.reticleThermalVisualBrink).toBe(true);
        s.sim.turret.overheated = true;
        s.renderWorld(1);
        expect(s.reticleThermalVisualBrink).toBe(false);
        expect(s.reticleThermalVisualBrinkCooldownMs).toBe(340);
        s.sim.turret.overheated = false;
        s.updateVisualEffects(340, 340, 0, 340);

        // Non-combat ('intermission') clears visual Brink & arms 340ms cooldown
        s.sim.turret.heat = maxHeat * 0.92;
        s.renderWorld(1);
        expect(s.reticleThermalVisualBrink).toBe(true);
        s.sim.phase = 'intermission';
        s.renderWorld(1);
        expect(s.reticleThermalVisualBrink).toBe(false);
        expect(s.reticleThermalVisualBrinkCooldownMs).toBe(340);
        s.sim.phase = 'combat';

        // Live lifecycle transitions clear active visualBrink while preserving the 340ms anti-strobe cooldown
        s.reticleThermalVisualBrink = true;
        s.reticleThermalVisualBrinkCooldownMs = 300;
        s.enterUpgradePhase();
        expect(s.reticleThermalVisualBrink).toBe(false);
        expect(s.reticleThermalVisualBrinkCooldownMs).toBe(300);

        s.reticleThermalVisualBrink = true;
        s.reticleThermalVisualBrinkCooldownMs = 280;
        s.freezeEndPhaseVisuals('defeat');
        expect(s.reticleThermalVisualBrink).toBe(false);
        expect(s.reticleThermalVisualBrinkCooldownMs).toBe(280);

        s.reticleThermalVisualBrink = true;
        s.reticleThermalVisualBrinkCooldownMs = 260;
        s.startNewRun(9115);
        expect(s.reticleThermalVisualBrink).toBe(false);
        expect(s.reticleThermalVisualBrinkCooldownMs).toBe(260);

        // Canvas2D fallback parity for hysteresis band, exit & cooldown-gated re-entry (fresh onset probe)
        s.reticleThermalVisualBrinkCooldownMs = 0;
        s.sim = makeCombatSim('ashrain', 9116);
        const origFillTriangle = s.fxGfx.fillTriangle;
        (s.fxGfx as unknown as { fillTriangle: unknown }).fillTriangle = undefined;
        s.fxGfx.recordTriangles = false;
        s.fxGfx.recordPaths = true;

        s.sim.turret.heat = maxHeat * 0.89;
        s.fxGfx.clear();
        s.renderWorld(1);
        expect(
          s.fxGfx.strokedPaths.find((p) => Math.abs(p.width - 2.0) < 1e-4 && p.color === 0xf27d5f),
          'Canvas2D 89%: enters Brink crimson',
        ).toBeDefined();

        s.sim.turret.heat = maxHeat * 0.84;
        s.fxGfx.clear();
        s.renderWorld(1);
        expect(
          s.fxGfx.strokedPaths.find((p) => Math.abs(p.width - 2.0) < 1e-4 && p.color === 0xf27d5f),
          'Canvas2D 84%: stays latched Brink crimson inside [0.80, 0.88)',
        ).toBeDefined();

        s.sim.turret.heat = maxHeat * 0.79;
        s.fxGfx.clear();
        s.renderWorld(1);
        expect(
          s.fxGfx.strokedPaths.find((p) => Math.abs(p.width - 2.0) < 1e-4 && p.color === 0xf5be58),
          'Canvas2D 79%: exits cleanly to Redline gold',
        ).toBeDefined();

        // Re-entry blocked within 340ms on Canvas2D fallback too
        s.sim.turret.heat = maxHeat * 0.9;
        s.updateVisualEffects(100, 100, 0, 100);
        s.fxGfx.clear();
        s.renderWorld(1);
        expect(
          s.fxGfx.strokedPaths.find((p) => Math.abs(p.width - 2.0) < 1e-4 && p.color === 0xf27d5f),
          'Canvas2D 90% @ 100ms: Brink blocked by 340ms guard',
        ).toBeUndefined();

        s.updateVisualEffects(240, 240, 0, 240);
        s.fxGfx.clear();
        s.renderWorld(1);
        expect(
          s.fxGfx.strokedPaths.find((p) => Math.abs(p.width - 2.0) < 1e-4 && p.color === 0xf27d5f),
          'Canvas2D 90% @ 340ms: Brink re-enters cleanly',
        ).toBeDefined();

        s.fxGfx.fillTriangle = origFillTriangle;
        s.fxGfx.recordPaths = false;

        s.reticleThermalVisualBrink = true;
        s.reticleThermalVisualBrinkCooldownMs = 240;
        scene.events.emit('shutdown');
        expect(s.reticleThermalVisualBrink).toBe(false);
        expect(s.reticleThermalVisualBrinkCooldownMs).toBe(0);
      } finally {
        scene.events.emit('shutdown');
      }
    }
  });
});
