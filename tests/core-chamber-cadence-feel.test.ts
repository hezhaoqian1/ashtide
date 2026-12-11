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
  TOP_ENGAGE_Y,
  TURRET_X,
  createSimState,
  turretDefToCreateSimOptions,
  type AsherSpec,
  type SimState,
  type ThrottleTier,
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

  interface FillPathRec {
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
    public readonly filledPaths: FillPathRec[] = [];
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
        this.filledPaths.push({
          color: this.currentFillColor,
          alpha: this.currentFillAlpha,
          closed: this.currentClosed,
          points: [...this.currentPath],
        });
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

interface FillPathRec {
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
  filledPaths: FillPathRec[];
}

type SceneProbe = InstanceType<typeof MockSceneBase> & {
  sim: SimState;
  aimX: number;
  aimY: number;
  pointerDownLeft: boolean;
  pointerDownRight: boolean;
  fireInputBufferMs: number;
  armoryOpen: boolean;
  prefersReducedMotion: boolean;
  frameHitstopFrozen: boolean;
  visualTimeMs: number;
  wasChamberingHeavyShot: boolean;
  reticleChamberReadyMs: number;
  chamberReadyAudioCooldownMs: number;
  lastChamberShotIntervalSec: number;
  reticleChamberBackingCooldownMs: number;
  reticleChamberVisualActive: boolean;
  manualCoolEngageMs: number;
  overheatUnlockReticleMs: number;
  reticleThrottleShiftMs: number;
  reticleThrottleShiftDir: -1 | 0 | 1;
  reticleHitConfirmMs: number;
  reticleHitConfirmTotalMs: number;
  reticleHitConfirmKind: 0 | 1 | 2 | 3 | 4 | 5;
  lastReticleX: number;
  lastReticleY: number;
  lastReticleColor: number;
  bossLawBadgeVisible: boolean;
  bannerTimerMs: number;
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
    playChamberReadyClick(): boolean;
    playTurretFire?: (...args: unknown[]) => boolean;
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
  resetReticleChamberState(preserveVisualCooldown?: boolean, preserveAudioCooldown?: boolean): void;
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
  public readonly filters: MockBiquadFilterNode[] = [];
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
    const node = new MockBiquadFilterNode(`filter${this.filters.length}`, this.allParamOps);
    this.filters.push(node);
    return node;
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

function rectToTris(r: RectRec): TriRec[] {
  return [
    {
      x0: r.x,
      y0: r.y,
      x1: r.x + r.w,
      y1: r.y,
      x2: r.x + r.w,
      y2: r.y + r.h,
      color: r.color,
      alpha: r.alpha,
    },
    {
      x0: r.x,
      y0: r.y,
      x1: r.x + r.w,
      y1: r.y + r.h,
      x2: r.x,
      y2: r.y + r.h,
      color: r.color,
      alpha: r.alpha,
    },
  ];
}

function totalTriArea(tris: readonly TriRec[]): number {
  return tris.reduce(
    (acc, t) =>
      acc + Math.abs(cross2(t.x1 - t.x0, t.y1 - t.y0, t.x2 - t.x0, t.y2 - t.y0)) * 0.5,
    0,
  );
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
    name: `ChamberCadence 第 ${tide} 潮`,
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

function makeCombatSim(turretId: TurretId, seed: number, withAsher = false): SimState {
  const sim = createSimState(seed, {
    ...turretDefToCreateSimOptions(TURRET_BY_ID[turretId]),
    tideProvider: makeStaticTideProvider(
      { ...DEFAULT_ASHER_SPEC, maxHp: 5000, speed: 0 },
      { count: 1, startDelayTicks: 9999 },
    ),
  });
  sim.phase = 'combat';
  sim.ashers = withAsher
    ? [
        {
          id: 961,
          kind: 'ashling',
          name: DEFAULT_ASHER_SPEC.name,
          archetype: DEFAULT_ASHER_SPEC.archetype,
          x: TURRET_X,
          y: 260,
          vx: 0,
          vy: 0,
          radius: 17,
          hp: 5000,
          maxHp: 5000,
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
  sim.turret.fireCooldown = 0;
  return sim;
}

/**
 * Classifies inner-bore triangles strictly inside r <= 3.6 around reticle (rx, ry):
 * - boreBacking: dark 0x090b10 @ 0.92 backing disc (vertices at r <= 3.5)
 * - chamberArc: clockwise sweep arc (vertices at r in [1.4, 2.8], non-backing color)
 * - readyPip: center bore-pip disc (all vertices at uniform r in [1.55, 2.05], non-backing color)
 */
function classifyInnerBoreTris(tris: readonly TriRec[], rx: number, ry: number) {
  const boreBacking: TriRec[] = [];
  const chamberArc: TriRec[] = [];
  const readyPip: TriRec[] = [];

  for (const t of tris) {
    const r0 = Math.hypot(t.x0 - rx, t.y0 - ry);
    const r1 = Math.hypot(t.x1 - rx, t.y1 - ry);
    const r2 = Math.hypot(t.x2 - rx, t.y2 - ry);
    const minR = Math.min(r0, r1, r2);
    const maxR = Math.max(r0, r1, r2);
    if (maxR > 3.65) continue;

    if (t.color === 0x090b10) {
      boreBacking.push(t);
    } else if (maxR - minR > 0.5 && minR >= 1.35 && maxR <= 2.85) {
      chamberArc.push(t);
    } else if (maxR - minR < 0.05 && maxR >= 1.5 && maxR <= 2.1) {
      readyPip.push(t);
    }
  }
  return { boreBacking, chamberArc, readyPip };
}

function clockwiseFrom12Rad(x: number, y: number, rx: number, ry: number): number {
  let a = Math.atan2(y - ry, x - rx) + Math.PI * 0.5;
  while (a < -1e-9) a += Math.PI * 2;
  while (a >= Math.PI * 2 - 1e-9) a -= Math.PI * 2;
  return Math.max(0, a);
}

function getArcEndAngleClockwise(arcTris: readonly TriRec[], rx: number, ry: number): number {
  if (arcTris.length === 0) return 0;
  const lastTri = arcTris[arcTris.length - 1]!;
  const prevTri = arcTris[arcTris.length - 2]!;
  const pts: Pt[] = [
    { x: lastTri.x1, y: lastTri.y1 },
    { x: lastTri.x2, y: lastTri.y2 },
    { x: prevTri.x2, y: prevTri.y2 },
  ];
  let best = 0;
  for (const p of pts) {
    let cw = clockwiseFrom12Rad(p.x, p.y, rx, ry);
    if (arcTris.length >= 48 && cw < 1e-4) {
      cw = Math.PI * 2;
    }
    if (cw > best) best = cw;
  }
  return best;
}

describe('Core Tactile Feel Rank #4 — Diegetic Inner-Bore Heavy-Shot Chamber Readiness & Bolt-Seat Snap', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('1. enforces >= 0.34s (<= 2.94 Hz) heavy-cadence gate across all 6 turrets & throttle tiers, sweeps exact chamberProgress * 2PI, and guards non-finite/<=0 inputs', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneProbe;

    try {
      s.aimX = 270;
      s.aimY = 360;
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
      s.prefersReducedMotion = false;
      s.fxGfx.recordTriangles = true;

      // 1a. Heavy turrets (>= 0.34s / <= 2.94 Hz): all 4 heavy turrets across all 4 tiers + ashlance T0/T1 ALL active with exact clockwise sweep!
      const heavyCases: ReadonlyArray<{ readonly id: TurretId; readonly tier: ThrottleTier; readonly expectedInterval: number }> = [
        { id: 'cinderlob', tier: 1, expectedInterval: 1 / 1.16 },
        { id: 'cinderlob', tier: 3, expectedInterval: 1 / (1.16 * 1.55) },
        { id: 'mawbore', tier: 1, expectedInterval: 1 / 1.6 },
        { id: 'mawbore', tier: 3, expectedInterval: 1 / (1.6 * 1.55) },
        { id: 'ridgebreaker', tier: 1, expectedInterval: 1 / 1.62 },
        { id: 'ridgebreaker', tier: 3, expectedInterval: 1 / (1.62 * 1.55) },
        { id: 'tidereel', tier: 1, expectedInterval: 1 / 1.68 },
        { id: 'tidereel', tier: 3, expectedInterval: 1 / (1.68 * 1.55) },
        { id: 'ashlance', tier: 0, expectedInterval: 1 / (2.55 * 0.65) },
        { id: 'ashlance', tier: 1, expectedInterval: 1 / 2.55 },
      ];

      for (const tc of heavyCases) {
        expect(tc.expectedInterval).toBeGreaterThanOrEqual(0.34);
        s.sim = makeCombatSim(tc.id, 9401);
        s.sim.turret.throttleTier = tc.tier;
        // 50% chamber progress -> exact PI clockwise sweep
        s.sim.turret.fireCooldown = tc.expectedInterval * 0.5;
        s.fxGfx.clear();
        s.renderWorld(1);
        const c = classifyInnerBoreTris(s.fxGfx.triangles, s.lastReticleX, s.lastReticleY);
        expect(c.boreBacking.length, `${tc.id} T${tc.tier}: dark bore backing rendered`).toBeGreaterThanOrEqual(10);
        expect(c.chamberArc.length, `${tc.id} T${tc.tier}: chamber arc rendered`).toBe(24);
        expect(c.readyPip, `${tc.id} T${tc.tier}: no ready pip while chambering`).toHaveLength(0);
        expect(getArcEndAngleClockwise(c.chamberArc, s.lastReticleX, s.lastReticleY)).toBeCloseTo(Math.PI, 3);
      }

      // 1b. Exact sweep progression across partial & high chamberProgress values on ridgebreaker
      s.sim = makeCombatSim('ridgebreaker', 9402);
      const rbInterval = 1 / s.sim.turret.spec.fireRate;
      for (const progress of [0.12, 0.37, 0.75, 0.95] as const) {
        s.sim.turret.fireCooldown = rbInterval * (1 - progress);
        s.fxGfx.clear();
        s.renderWorld(1);
        const c = classifyInnerBoreTris(s.fxGfx.triangles, s.lastReticleX, s.lastReticleY);
        expect(c.chamberArc.length, `progress=${progress}: arc present`).toBeGreaterThan(0);
        expect(getArcEndAngleClockwise(c.chamberArc, s.lastReticleX, s.lastReticleY)).toBeCloseTo(
          progress * Math.PI * 2,
          3,
        );
      }

      // 1c. Rapid-fire (< 0.34s / > 2.94 Hz): ashrain ALL 4 tiers, ashlance Tier 2 (0.306s / 3.264 Hz) & Tier 3 (0.253s / 3.953 Hz), and card-buffed turret -> 0 inner-bore triangles & 0 audio clicks!
      const clickSpy = vi.spyOn(s.soundEngine, 'playChamberReadyClick');
      for (const tier of [0, 1, 2, 3] as const) {
        s.sim = makeCombatSim('ashrain', 9403);
        s.sim.turret.throttleTier = tier;
        s.sim.turret.fireCooldown = 0.05;
        s.updateVisualEffects(16, 16, 0, 16);
        s.fxGfx.clear();
        s.renderWorld(1);
        const c = classifyInnerBoreTris(s.fxGfx.triangles, s.lastReticleX, s.lastReticleY);
        expect(c.boreBacking, `ashrain T${tier}: 0 bore backing`).toHaveLength(0);
        expect(c.chamberArc, `ashrain T${tier}: 0 chamber arc`).toHaveLength(0);
        expect(c.readyPip, `ashrain T${tier}: 0 ready pip`).toHaveLength(0);
        expect(s.wasChamberingHeavyShot, `ashrain T${tier}: unlatched`).toBe(false);
        expect(s.lastChamberShotIntervalSec, `ashrain T${tier}: interval 0`).toBe(0);
        s.sim.turret.fireCooldown = 0;
        s.updateVisualEffects(16, 16, 0, 16);
      }
      expect(clickSpy).not.toHaveBeenCalled();

      // ashlance Tier 2 (rapid 1.28x -> 0.306s / 3.264 Hz < 0.34s) & Tier 3 (overclock 1.55x -> 0.253s < 0.34s): 100% excluded!
      for (const rapidTier of [2, 3] as const) {
        s.sim = makeCombatSim('ashlance', 9404);
        s.sim.turret.throttleTier = rapidTier;
        s.sim.turret.fireCooldown = 0.15;
        s.updateVisualEffects(16, 16, 0, 16);
        s.fxGfx.clear();
        s.renderWorld(1);
        const cRapid = classifyInnerBoreTris(s.fxGfx.triangles, s.lastReticleX, s.lastReticleY);
        expect(cRapid.boreBacking, `ashlance T${rapidTier}: 0 bore backing`).toHaveLength(0);
        expect(cRapid.chamberArc, `ashlance T${rapidTier}: 0 chamber arc`).toHaveLength(0);
        expect(cRapid.readyPip, `ashlance T${rapidTier}: 0 ready pip`).toHaveLength(0);
        s.sim.turret.fireCooldown = 0;
        s.updateVisualEffects(16, 16, 0, 16);
      }
      expect(clickSpy).not.toHaveBeenCalled();

      // Mid-cooldown upshift on ashlance T1 (0.392s >= 0.34s) -> T2 (0.306s < 0.34s) clears latch silently
      s.sim = makeCombatSim('ashlance', 9405);
      s.sim.turret.throttleTier = 1;
      s.sim.turret.fireCooldown = 0.2;
      s.updateVisualEffects(16, 16, 0, 16);
      expect(s.wasChamberingHeavyShot).toBe(true);
      s.sim.turret.throttleTier = 2;
      s.sim.turret.fireCooldown = 0;
      s.updateVisualEffects(16, 16, 0, 16);
      expect(s.wasChamberingHeavyShot).toBe(false);
      expect(s.reticleChamberReadyMs).toBe(0);
      expect(clickSpy).not.toHaveBeenCalled();

      // Card-buffed ridgebreaker pushed < 0.34s via tuningFireRateBonus (+100% => 3.24/s => 0.309s) -> 100% inactive!
      s.sim = makeCombatSim('ridgebreaker', 9406);
      s.sim.cardMods.tuningFireRateBonus = 1.0;
      s.sim.turret.fireCooldown = 0.15;
      s.updateVisualEffects(16, 16, 0, 16);
      s.fxGfx.clear();
      s.renderWorld(1);
      const cBuffed = classifyInnerBoreTris(s.fxGfx.triangles, s.lastReticleX, s.lastReticleY);
      expect(cBuffed.boreBacking).toHaveLength(0);
      expect(cBuffed.chamberArc).toHaveLength(0);

      // 1d. Non-finite / <= 0 guards: zero NaN coordinates, zero throws
      s.sim = makeCombatSim('ridgebreaker', 9407);
      const mutableSpec = s.sim.turret.spec as { fireRate: number };
      for (const badCase of [
        () => { s.sim.turret.fireCooldown = Number.NaN; },
        () => { s.sim.turret.fireCooldown = -0.5; },
        () => { s.sim.turret.fireCooldown = Number.POSITIVE_INFINITY; },
        () => { s.sim.turret.fireCooldown = 0.3; mutableSpec.fireRate = 0; },
        () => { s.sim.turret.fireCooldown = 0.3; mutableSpec.fireRate = Number.NaN; },
        () => { s.sim.turret.fireCooldown = 0.3; mutableSpec.fireRate = -2; },
        () => {
          mutableSpec.fireRate = 1.62;
          s.sim.turret.fireCooldown = 0;
          s.reticleChamberReadyMs = Number.NaN;
        },
      ]) {
        badCase();
        s.fxGfx.clear();
        expect(() => s.updateVisualEffects(16, 16, 0, 16)).not.toThrow();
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

  it('2. enforces strict mutual exclusion on overheated / armory / overlay / non-combat, preserves clean idle baseline, and never renders arc + ready-pip simultaneously', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneProbe;

    try {
      s.sim = makeCombatSim('ridgebreaker', 9410);
      s.aimX = 270;
      s.aimY = 360;
      s.fxGfx.recordTriangles = true;

      // 2a. Idle (fireCooldown === 0, reticleChamberReadyMs === 0) -> 0 inner-bore triangles
      s.sim.turret.fireCooldown = 0;
      s.reticleChamberReadyMs = 0;
      s.fxGfx.clear();
      s.renderWorld(1);
      let c = classifyInnerBoreTris(s.fxGfx.triangles, s.lastReticleX, s.lastReticleY);
      expect(c.boreBacking).toHaveLength(0);
      expect(c.chamberArc).toHaveLength(0);
      expect(c.readyPip).toHaveLength(0);

      // 2b. Overheated -> 0 inner-bore triangles even with fireCooldown > 0 or reticleChamberReadyMs > 0
      s.sim.turret.overheated = true;
      s.sim.turret.fireCooldown = 0.3;
      s.reticleChamberReadyMs = 60;
      s.fxGfx.clear();
      s.renderWorld(1);
      c = classifyInnerBoreTris(s.fxGfx.triangles, s.lastReticleX, s.lastReticleY);
      expect(c.boreBacking).toHaveLength(0);
      expect(c.chamberArc).toHaveLength(0);
      expect(c.readyPip).toHaveLength(0);
      s.sim.turret.overheated = false;

      // 2c. armoryOpen -> 0 inner-bore triangles
      s.armoryOpen = true;
      s.sim.turret.fireCooldown = 0.3;
      s.reticleChamberReadyMs = 60;
      s.fxGfx.clear();
      s.renderWorld(1);
      c = classifyInnerBoreTris(s.fxGfx.triangles, s.lastReticleX, s.lastReticleY);
      expect(c.boreBacking).toHaveLength(0);
      expect(c.chamberArc).toHaveLength(0);
      expect(c.readyPip).toHaveLength(0);
      s.armoryOpen = false;

      // 2d. Non-combat phases ('intermission', 'upgrade', 'victory', 'defeat') -> 0 inner-bore triangles
      for (const phase of ['intermission', 'upgrade', 'victory', 'defeat'] as const) {
        s.sim.phase = phase;
        s.sim.turret.fireCooldown = 0.3;
        s.reticleChamberReadyMs = 60;
        s.fxGfx.clear();
        s.renderWorld(1);
        c = classifyInnerBoreTris(s.fxGfx.triangles, s.lastReticleX, s.lastReticleY);
        expect(c.boreBacking, `phase=${phase}: 0 bore backing`).toHaveLength(0);
        expect(c.chamberArc, `phase=${phase}: 0 chamber arc`).toHaveLength(0);
        expect(c.readyPip, `phase=${phase}: 0 ready pip`).toHaveLength(0);
      }

      // 2e. Mutual exclusion between chambering arc and ready-pip if both happen to be non-zero
      s.sim.phase = 'combat';
      s.sim.turret.fireCooldown = 0.3;
      s.reticleChamberReadyMs = 50;
      s.fxGfx.clear();
      s.renderWorld(1);
      c = classifyInnerBoreTris(s.fxGfx.triangles, s.lastReticleX, s.lastReticleY);
      expect(c.chamberArc.length).toBeGreaterThan(0);
      expect(c.readyPip).toHaveLength(0);

      // 2f. Ready-pip renders when fireCooldown === 0 and reticleChamberReadyMs > 0
      s.sim.turret.fireCooldown = 0;
      s.reticleChamberReadyMs = 50;
      s.fxGfx.clear();
      s.renderWorld(1);
      c = classifyInnerBoreTris(s.fxGfx.triangles, s.lastReticleX, s.lastReticleY);
      expect(c.boreBacking.length).toBeGreaterThanOrEqual(10);
      expect(c.chamberArc).toHaveLength(0);
      expect(c.readyPip.length).toBeGreaterThanOrEqual(8);

      s.fxGfx.recordTriangles = false;
    } finally {
      scene.events.emit('shutdown');
    }
  });

  it('3. confines ALL inner-bore geometry strictly inside r <= 3.5 with 0.000000 px² self-overlap and 0.000000 px² overlap against EVERY existing reticle & HUD layer', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneProbe;

    try {
      s.sim = makeCombatSim('ridgebreaker', 9412);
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

      const rbInterval = 1 / s.sim.turret.spec.fireRate;
      const maxHeat = s.sim.turret.spec.maxHeat;

      // 3a. Verify radial bounds, full containment in dark backing, and 0.000000 px² self-overlap across chambering fractions + ready-pip
      for (const progress of [0.05, 0.25, 0.62, 0.97] as const) {
        s.sim.turret.fireCooldown = rbInterval * (1 - progress);
        s.reticleChamberReadyMs = 0;
        s.fxGfx.clear();
        s.renderWorld(1);
        const rx = s.lastReticleX;
        const ry = s.lastReticleY;
        const c = classifyInnerBoreTris(s.fxGfx.triangles, rx, ry);
        expect(c.boreBacking.length).toBeGreaterThanOrEqual(10);
        expect(c.chamberArc.length).toBeGreaterThan(0);

        for (const t of c.boreBacking) {
          for (const [px, py] of [
            [t.x0, t.y0],
            [t.x1, t.y1],
            [t.x2, t.y2],
          ] as const) {
            expect(Math.hypot(px - rx, py - ry)).toBeLessThanOrEqual(3.501);
          }
        }
        for (const t of c.chamberArc) {
          for (const [px, py] of [
            [t.x0, t.y0],
            [t.x1, t.y1],
            [t.x2, t.y2],
          ] as const) {
            const rad = Math.hypot(px - rx, py - ry);
            expect(rad).toBeGreaterThanOrEqual(1.39);
            expect(rad).toBeLessThanOrEqual(2.81);
          }
        }
        expect(totalTriOverlapArea(c.boreBacking)).toBeLessThanOrEqual(1e-6);
        expect(totalTriOverlapArea(c.chamberArc)).toBeLessThanOrEqual(1e-6);
        // 100.0000% of chamber arc area enclosed inside r = 3.5 dark backing disc
        expect(
          Math.abs(totalTriArea(c.chamberArc) - triPairGroupOverlapArea(c.chamberArc, c.boreBacking)),
        ).toBeLessThanOrEqual(1e-4);
      }

      // Ready-pip containment & self-overlap
      s.sim.turret.fireCooldown = 0;
      s.reticleChamberReadyMs = 75;
      s.fxGfx.clear();
      s.renderWorld(1);
      let rx = s.lastReticleX;
      let ry = s.lastReticleY;
      let readyC = classifyInnerBoreTris(s.fxGfx.triangles, rx, ry);
      expect(readyC.readyPip.length).toBeGreaterThanOrEqual(8);
      for (const t of readyC.readyPip) {
        for (const [px, py] of [
          [t.x0, t.y0],
          [t.x1, t.y1],
          [t.x2, t.y2],
        ] as const) {
          expect(Math.hypot(px - rx, py - ry)).toBeLessThanOrEqual(2.01);
        }
      }
      expect(totalTriOverlapArea(readyC.readyPip)).toBeLessThanOrEqual(1e-6);
      expect(
        Math.abs(totalTriArea(readyC.readyPip) - triPairGroupOverlapArea(readyC.readyPip, readyC.boreBacking)),
      ).toBeLessThanOrEqual(1e-4);

      // 3b. Simultaneous ALL reticle layers (cardinal bars at 0 recoil, ALL 5 hit-confirm tiers including inward shield-block kind=3,
      //     r=10 base ring + thermal arc + redline tick, throttle-shift chevrons, cool-vent chevrons, overheat unlock ring) -> 0.000000 px² overlap!
      s.sim.turret.heat = maxHeat * 0.92;
      s.sim.turret.recoil = 0;
      s.renderInterp.snap(s.sim);
      s.spaceKey!.isDown = true;
      s.manualCoolEngageMs = 160;
      s.reticleThrottleShiftMs = 160;
      s.reticleThrottleShiftDir = 1;
      s.overheatUnlockReticleMs = 180;

      for (const boreMode of ['chambering', 'readyPip'] as const) {
        for (const hitKind of [1, 2, 3, 4, 5] as const) {
          s.sim.turret.fireCooldown = boreMode === 'chambering' ? rbInterval * 0.45 : 0;
          s.reticleChamberReadyMs = boreMode === 'readyPip' ? 75 : 0;
          s.reticleHitConfirmKind = hitKind;
          s.reticleHitConfirmTotalMs = 110;
          s.reticleHitConfirmMs = 110;
          s.fxGfx.clear();
          s.renderWorld(1);

          rx = s.lastReticleX;
          ry = s.lastReticleY;
          const bore = classifyInnerBoreTris(s.fxGfx.triangles, rx, ry);
          const boreAll = [...bore.boreBacking, ...bore.chamberArc, ...bore.readyPip];
          expect(boreAll.length, `${boreMode} hitKind=${hitKind}: bore rendered`).toBeGreaterThan(10);

          // All non-bore reticle triangles (min/max radius > 3.65, within reticle neighborhood <= 40px)
          const nonBoreReticleTris = s.fxGfx.triangles.filter((t) => {
            const maxR = Math.max(
              Math.hypot(t.x0 - rx, t.y0 - ry),
              Math.hypot(t.x1 - rx, t.y1 - ry),
              Math.hypot(t.x2 - rx, t.y2 - ry),
            );
            return maxR > 3.65 && maxR <= 40;
          });
          // Cardinal crosshair bar rects (dark backing + sight bars)
          const cardinalBarTris = s.fxGfx.rects
            .filter((r) => {
              const cx = r.x + r.w * 0.5;
              const cy = r.y + r.h * 0.5;
              return Math.hypot(cx - rx, cy - ry) <= 25;
            })
            .flatMap(rectToTris);

          expect(nonBoreReticleTris.length).toBeGreaterThan(80);
          expect(cardinalBarTris.length).toBe(16); // 8 rects * 2 tris
          expect(
            triPairGroupOverlapArea(boreAll, nonBoreReticleTris),
            `${boreMode} hitKind=${hitKind}: 0.000000 px² overlap vs ALL non-bore reticle tris`,
          ).toBeLessThanOrEqual(1e-6);
          expect(
            triPairGroupOverlapArea(boreAll, cardinalBarTris),
            `${boreMode} hitKind=${hitKind}: 0.000000 px² overlap vs cardinal crosshair bars`,
          ).toBeLessThanOrEqual(1e-6);
        }
      }

      // 3c. Top HUD / Boss HP / Live Law Badge clamps & Touch Aim Tether -> 0 overlap
      s.overheatUnlockReticleMs = 0;
      s.reticleThrottleShiftMs = 0;
      s.reticleHitConfirmMs = 0;
      s.spaceKey!.isDown = false;
      s.sim.turret.fireCooldown = rbInterval * 0.5;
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
        const bore = classifyInnerBoreTris(s.fxGfx.triangles, s.lastReticleX, s.lastReticleY);
        const minY = Math.min(...bore.boreBacking.flatMap((t) => [t.y0, t.y1, t.y2]));
        expect(minY).toBeGreaterThan(hudBottomY + 10);
      }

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
      const touchBore = classifyInnerBoreTris(s.fxGfx.triangles, s.lastReticleX, s.lastReticleY);
      const tetherDiamondTris = s.hudGfx.triangles.filter(
        (tri) => tri.color === 0x0d1015 && Math.abs(tri.alpha - 0.88) < 1e-4,
      );
      expect(tetherDiamondTris).toHaveLength(2);
      expect(
        triPairGroupOverlapArea(
          [...touchBore.boreBacking, ...touchBore.chamberArc],
          tetherDiamondTris,
        ),
      ).toBeLessThanOrEqual(1e-6);

      s.touchTracker.onPointerUp(1, 1020);
      s.fxGfx.recordTriangles = false;
      s.hudGfx.recordTriangles = false;
    } finally {
      scene.events.emit('shutdown');
    }
  });

  it('4. maintains Zero-GC WebGL fast path (0 strokePath, 0 fillPath, 0 arc) and exact Canvas2D fallback parity for chambering arc & ready-pip', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneProbe;

    try {
      s.sim = makeCombatSim('ridgebreaker', 9414);
      s.aimX = 270;
      s.aimY = 360;
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
      s.prefersReducedMotion = false;
      const rbInterval = 1 / s.sim.turret.spec.fireRate;
      const origFillTriangle = s.fxGfx.fillTriangle;

      // 4a. Chambering fractions (unbuffered & buffered)
      for (const [progress, buffered] of [
        [0.18, false],
        [0.5, false],
        [0.83, true],
      ] as const) {
        s.sim.turret.fireCooldown = rbInterval * (1 - progress);
        s.reticleChamberReadyMs = 0;
        s.pointerDownLeft = buffered;

        // WebGL fast path
        s.fxGfx.fillTriangle = origFillTriangle;
        s.fxGfx.recordTriangles = true;
        s.fxGfx.recordPaths = false;
        s.fxGfx.clear();
        s.renderWorld(1);
        expect(s.fxGfx.strokePathCalls, `WebGL p=${progress}: 0 strokePath`).toBe(0);
        expect(s.fxGfx.fillPathCalls, `WebGL p=${progress}: 0 fillPath`).toBe(0);
        expect(s.fxGfx.arcCalls, `WebGL p=${progress}: 0 arc`).toBe(0);
        const webgl = classifyInnerBoreTris(s.fxGfx.triangles, s.lastReticleX, s.lastReticleY);
        expect(webgl.boreBacking.length).toBeGreaterThanOrEqual(10);
        expect(webgl.chamberArc.length).toBeGreaterThan(0);
        const webglArcColor = webgl.chamberArc[0]!.color;
        const webglArcAlpha = webgl.chamberArc[0]!.alpha;
        const webglEndA = getArcEndAngleClockwise(webgl.chamberArc, s.lastReticleX, s.lastReticleY);

        // Canvas2D fallback
        (s.fxGfx as unknown as { fillTriangle: unknown }).fillTriangle = undefined;
        s.fxGfx.recordTriangles = false;
        s.fxGfx.recordPaths = true;
        s.fxGfx.clear();
        s.renderWorld(1);
        expect(s.fxGfx.arcCalls, `Canvas2D p=${progress}: 0 arc`).toBe(0);

        const backingPath = s.fxGfx.filledPaths.find(
          (p) =>
            p.color === 0x090b10 &&
            Math.abs(p.alpha - 0.92) < 1e-4 &&
            p.closed &&
            p.points.length >= 12 &&
            p.points.every((pt) => Math.abs(Math.hypot(pt.x - s.lastReticleX, pt.y - s.lastReticleY) - 3.5) < 0.05),
        );
        expect(backingPath, `Canvas2D p=${progress}: matching r=3.5 dark bore backing fillPath`).toBeDefined();

        const arcPath = s.fxGfx.strokedPaths.find(
          (p) => Math.abs(p.width - 1.4) < 1e-4 && p.color === webglArcColor,
        );
        expect(arcPath, `Canvas2D p=${progress}: matching w=1.4 chamber arc strokedPath`).toBeDefined();
        expect(arcPath!.alpha).toBeCloseTo(webglArcAlpha, 5);
        expect(arcPath!.points[0]!.x).toBeCloseTo(s.lastReticleX, 4);
        expect(arcPath!.points[0]!.y).toBeCloseTo(s.lastReticleY - 2.1, 4);
        const lastPt = arcPath!.points[arcPath!.points.length - 1]!;
        expect(Math.hypot(lastPt.x - s.lastReticleX, lastPt.y - s.lastReticleY)).toBeCloseTo(2.1, 4);
        expect(clockwiseFrom12Rad(lastPt.x, lastPt.y, s.lastReticleX, s.lastReticleY)).toBeCloseTo(
          webglEndA,
          4,
        );
      }

      // 4b. Ready-pip snap parity (WebGL vs Canvas2D)
      s.pointerDownLeft = false;
      s.sim.turret.fireCooldown = 0;
      s.reticleChamberReadyMs = 75;

      s.fxGfx.fillTriangle = origFillTriangle;
      s.fxGfx.recordTriangles = true;
      s.fxGfx.recordPaths = false;
      s.fxGfx.clear();
      s.renderWorld(1);
      expect(s.fxGfx.strokePathCalls).toBe(0);
      expect(s.fxGfx.fillPathCalls).toBe(0);
      expect(s.fxGfx.arcCalls).toBe(0);
      const webglReady = classifyInnerBoreTris(s.fxGfx.triangles, s.lastReticleX, s.lastReticleY);
      expect(webglReady.readyPip.length).toBeGreaterThanOrEqual(8);
      const pipColor = webglReady.readyPip[0]!.color;
      const pipAlpha = webglReady.readyPip[0]!.alpha;
      const pipRadius = Math.hypot(
        webglReady.readyPip[0]!.x0 - s.lastReticleX,
        webglReady.readyPip[0]!.y0 - s.lastReticleY,
      );

      (s.fxGfx as unknown as { fillTriangle: unknown }).fillTriangle = undefined;
      s.fxGfx.recordTriangles = false;
      s.fxGfx.recordPaths = true;
      s.fxGfx.clear();
      s.renderWorld(1);
      expect(s.fxGfx.arcCalls).toBe(0);
      const pipPath = s.fxGfx.filledPaths.find(
        (p) =>
          p.color === pipColor &&
          Math.abs(p.alpha - pipAlpha) < 1e-4 &&
          p.closed &&
          p.points.length >= 10 &&
          p.points.every(
            (pt) => Math.abs(Math.hypot(pt.x - s.lastReticleX, pt.y - s.lastReticleY) - pipRadius) < 0.05,
          ),
      );
      expect(pipPath, 'Canvas2D ready-pip matching fillPath').toBeDefined();

      s.fxGfx.fillTriangle = origFillTriangle;
      s.fxGfx.recordTriangles = false;
      s.fxGfx.recordPaths = false;
    } finally {
      scene.events.emit('shutdown');
    }
  });

  it('5. satisfies 72-surface WCAG 2.1 (CR >= 4.5:1 over #090b10 @ 0.92, strict Flash monotonicity, buffered & ready-pip |ΔL| < 0.085, static under reducedMotion & Flash-OFF)', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneProbe;

    try {
      s.sim = makeCombatSim('ridgebreaker', 9415);
      s.aimX = 270;
      s.aimY = 360;
      s.fxGfx.recordTriangles = true;

      const surfaces = buildAll72Surfaces();
      expect(surfaces).toHaveLength(72);
      const rbInterval = 1 / s.sim.turret.spec.fireRate;
      const flashLevels = [
        { flashEnabled: false, flashIntensity: 0 },
        { flashEnabled: true, flashIntensity: 0.01 },
        { flashEnabled: true, flashIntensity: 0.25 },
        { flashEnabled: true, flashIntensity: 0.5 },
        { flashEnabled: true, flashIntensity: 1.0 },
      ] as const;

      const sampleArc = (buffered: boolean, viaBufferMs: boolean, lvl: (typeof flashLevels)[number]) => {
        s.sim.turret.fireCooldown = rbInterval * 0.5;
        s.reticleChamberReadyMs = 0;
        s.pointerDownLeft = buffered && !viaBufferMs;
        s.fireInputBufferMs = buffered && viaBufferMs ? 80 : 0;
        s.prefersReducedMotion = false;
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, ...lvl, reducedMotion: false };
        s.fxGfx.clear();
        s.renderWorld(1);
        const c = classifyInnerBoreTris(s.fxGfx.triangles, s.lastReticleX, s.lastReticleY);
        expect(c.chamberArc.length).toBeGreaterThan(0);
        return { color: c.chamberArc[0]!.color, alpha: c.chamberArc[0]!.alpha };
      };

      const samplePip = (readyMs: number, lvl: (typeof flashLevels)[number], reducedMotion = false, prefersRM = false) => {
        s.sim.turret.fireCooldown = 0;
        s.reticleChamberReadyMs = readyMs;
        s.pointerDownLeft = false;
        s.fireInputBufferMs = 0;
        s.prefersReducedMotion = prefersRM;
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, ...lvl, reducedMotion };
        s.fxGfx.clear();
        s.renderWorld(1);
        const c = classifyInnerBoreTris(s.fxGfx.triangles, s.lastReticleX, s.lastReticleY);
        expect(c.readyPip.length).toBeGreaterThanOrEqual(8);
        const r = Math.hypot(
          c.readyPip[0]!.x0 - s.lastReticleX,
          c.readyPip[0]!.y0 - s.lastReticleY,
        );
        return { color: c.readyPip[0]!.color, alpha: c.readyPip[0]!.alpha, radius: r };
      };

      const unbufByLevel = flashLevels.map((lvl) => sampleArc(false, false, lvl));
      const bufHoldByLevel = flashLevels.map((lvl) => sampleArc(true, false, lvl));
      const bufMsByLevel = flashLevels.map((lvl) => sampleArc(true, true, lvl));
      const pipPeakByLevel = flashLevels.map((lvl) => samplePip(75, lvl));
      const pipEndByLevel = flashLevels.map((lvl) => samplePip(1, lvl));

      // Buffered via fireInputBufferMs and buffered via pointerDownLeft produce identical lift
      for (let i = 0; i < flashLevels.length; i += 1) {
        expect(bufMsByLevel[i]!.color).toBe(bufHoldByLevel[i]!.color);
        expect(bufMsByLevel[i]!.alpha).toBeCloseTo(bufHoldByLevel[i]!.alpha, 6);
      }

      // 5a. CR >= 4.5:1 & strict Flash monotonicity & strobe |ΔL| < 0.085 across ALL 72 surfaces (float & 8-bit)
      for (const surf of surfaces) {
        const backF = blendF(0x090b10, 0.92, surf.rgbF);
        const back8 = blend8(0x090b10, 0.92, surf.rgb8);
        const lumBackF = rgbLum(backF);
        const lumBack8 = rgbLum(back8);

        for (const [label, series] of [
          ['arc_unbuf', unbufByLevel],
          ['arc_buf', bufHoldByLevel],
          ['pip_peak', pipPeakByLevel],
          ['pip_end', pipEndByLevel],
        ] as const) {
          let prevF = -1;
          let prev8 = -1;
          for (let i = 0; i < series.length; i += 1) {
            const samp = series[i]!;
            const lF = rgbLum(blendF(samp.color, samp.alpha, backF));
            const l8 = rgbLum(blend8(samp.color, samp.alpha, back8));
            expect(
              contrastRatio(lF, lumBackF),
              `${label} ${surf.label} fi=${flashLevels[i]!.flashIntensity} float CR >= 4.5`,
            ).toBeGreaterThanOrEqual(4.5);
            expect(
              contrastRatio(l8, lumBack8),
              `${label} ${surf.label} fi=${flashLevels[i]!.flashIntensity} 8-bit CR >= 4.5`,
            ).toBeGreaterThanOrEqual(4.5);
            expect(lF).toBeGreaterThanOrEqual(prevF - 1e-9);
            expect(l8).toBeGreaterThanOrEqual(prev8 - 1e-9);
            prevF = lF;
            prev8 = l8;
          }
        }

        // Buffered lifts luminance strictly > unbuffered while staying |ΔL| < 0.085
        for (let i = 0; i < flashLevels.length; i += 1) {
          const u = unbufByLevel[i]!;
          const b = bufHoldByLevel[i]!;
          const lUF = rgbLum(blendF(u.color, u.alpha, backF));
          const lBF = rgbLum(blendF(b.color, b.alpha, backF));
          const lU8 = rgbLum(blend8(u.color, u.alpha, back8));
          const lB8 = rgbLum(blend8(b.color, b.alpha, back8));
          expect(lBF).toBeGreaterThan(lUF + 0.01);
          expect(Math.abs(lBF - lUF)).toBeLessThan(0.085);
          expect(Math.abs(lB8 - lU8)).toBeLessThan(0.085);
        }

        // Ready-pip start->end, chambering->ready-pip, and Flash-OFF->Flash-ON ALL stay |ΔL| < 0.085
        const pairsToCheck = [
          [unbufByLevel[0]!, unbufByLevel[4]!],
          [bufHoldByLevel[0]!, bufHoldByLevel[4]!],
          [unbufByLevel[4]!, pipPeakByLevel[4]!],
          [pipPeakByLevel[0]!, pipPeakByLevel[4]!],
          [pipEndByLevel[4]!, pipPeakByLevel[4]!],
        ] as const;
        for (const [a, b] of pairsToCheck) {
          const dLF = Math.abs(
            rgbLum(blendF(b.color, b.alpha, backF)) - rgbLum(blendF(a.color, a.alpha, backF)),
          );
          const dL8 = Math.abs(
            rgbLum(blend8(b.color, b.alpha, back8)) - rgbLum(blend8(a.color, a.alpha, back8)),
          );
          expect(dLF).toBeLessThan(0.085);
          expect(dL8).toBeLessThan(0.085);
        }
      }

      // 5b. Ready-pip settles r = 2.0 -> 1.6 under normal motion
      const pStart = samplePip(75, flashLevels[4], false, false);
      const pMid = samplePip(37.5, flashLevels[4], false, false);
      const pEnd = samplePip(0.01, flashLevels[4], false, false);
      expect(pStart.radius).toBeCloseTo(2.0, 2);
      expect(pMid.radius).toBeCloseTo(1.8, 2);
      expect(pEnd.radius).toBeCloseTo(1.6, 2);

      // 5c. Static r = 1.8 and static color/alpha under reducedMotion (accessibility OR prefersReducedMotion); static color/alpha under Flash-OFF
      for (const rmCase of [
        { lvl: flashLevels[4], reducedMotion: true, prefersRM: false, expectStaticR: true },
        { lvl: flashLevels[4], reducedMotion: false, prefersRM: true, expectStaticR: true },
        { lvl: flashLevels[0], reducedMotion: false, prefersRM: false, expectStaticR: false },
      ] as const) {
        const s0 = samplePip(75, rmCase.lvl, rmCase.reducedMotion, rmCase.prefersRM);
        const s1 = samplePip(37.5, rmCase.lvl, rmCase.reducedMotion, rmCase.prefersRM);
        const s2 = samplePip(5, rmCase.lvl, rmCase.reducedMotion, rmCase.prefersRM);
        expect(s0.color).toBe(s1.color);
        expect(s1.color).toBe(s2.color);
        expect(s0.alpha).toBeCloseTo(s1.alpha, 6);
        expect(s1.alpha).toBeCloseTo(s2.alpha, 6);
        if (rmCase.expectStaticR) {
          expect(s0.radius).toBeCloseTo(1.8, 3);
          expect(s1.radius).toBeCloseTo(1.8, 3);
          expect(s2.radius).toBeCloseTo(1.8, 3);
        }
      }

      // 5d. WCAG 2.1 SC 2.3.1 anti-strobe (<= 2.94 Hz): rapid Q/E throttle oscillation across the 0.34s boundary (ashlance T1 <-> T2 and T1 <-> T3)
      //     during fireCooldown > 0 MUST be gated by the 340ms wall-clock backing re-entry refractory cooldown!
      for (const fastTier of [2, 3] as const) {
        s.startNewRun(9416);
        s.sim = makeCombatSim('ashlance', 9416);
        s.aimX = 270;
        s.aimY = 360;
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0, reducedMotion: false };
        s.prefersReducedMotion = false;
        s.fxGfx.recordTriangles = true;

        const emergenceTimesMs: number[] = [];
        let prevBackingVisible = false;
        for (let step = 0; step <= 20; step += 1) {
          const tMs = step * 50;
          if (step > 0) {
            s.updateVisualEffects(50, 50, 0, 50);
          }
          // Oscillate T1 (0.392s >= 0.34s) <-> fastTier (< 0.34s) every 50ms (10 Hz attempt rate!) while fireCooldown > 0
          s.sim.turret.throttleTier = step % 2 === 0 ? 1 : fastTier;
          s.sim.turret.fireCooldown = 0.22;
          s.reticleChamberReadyMs = 0;
          s.fxGfx.clear();
          s.renderWorld(1);
          const bore = classifyInnerBoreTris(s.fxGfx.triangles, s.lastReticleX, s.lastReticleY);
          const visibleNow = bore.boreBacking.length > 0;
          if (!prevBackingVisible && visibleNow) {
            emergenceTimesMs.push(tMs);
          }
          prevBackingVisible = visibleNow;
        }
        expect(emergenceTimesMs.length, `T1<->T${fastTier}: initial emergence occurs at t=0`).toBeGreaterThanOrEqual(2);
        expect(emergenceTimesMs.length, `T1<->T${fastTier}: strictly <= 3 emergences across [0..1000ms] (<= 2.94 Hz)`).toBeLessThanOrEqual(3);
        for (let i = 1; i < emergenceTimesMs.length; i += 1) {
          expect(
            emergenceTimesMs[i]! - emergenceTimesMs[i - 1]!,
            `T1<->T${fastTier}: every hidden->visible backing re-entry spaced >= 340ms`,
          ).toBeGreaterThanOrEqual(340);
        }
      }

      // 5e. [R3 P1] Backing refractory cooldown MUST stay armed at 340ms while continuously visible (>= 400ms),
      //     preventing 60 Hz ON->OFF->ON blinks after a long heavy cycle, capping opposing luminance transitions <= 6
      //     (<= 3 full flashes) in EVERY 1000ms sliding window, while keeping rhythmic firing & <=75ms ready-pip re-fire seamless!
      for (const oscStepMs of [1000 / TICK_RATE, 50] as const) {
        s.startNewRun(9417);
        s.reticleChamberBackingCooldownMs = 0;
        s.sim = makeCombatSim('ashlance', 9417);
        s.aimX = 270;
        s.aimY = 360;
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0, reducedMotion: false };
        s.prefersReducedMotion = false;
        s.fxGfx.recordTriangles = true;

        // Hold inner-bore continuously visible for 25 frames = 416.7ms (> 340ms!) on ashlance T0 (603ms)
        const fixedDtMs = 1000 / TICK_RATE;
        let simClockMs = 0;
        s.sim.turret.throttleTier = 0;
        for (let f = 0; f < 25; f += 1) {
          if (f > 0) {
            simClockMs += fixedDtMs;
            s.updateVisualEffects(fixedDtMs, fixedDtMs, 0, fixedDtMs);
          }
          s.sim.turret.fireCooldown = 0.45;
          s.fxGfx.clear();
          s.renderWorld(1);
          const bore = classifyInnerBoreTris(s.fxGfx.triangles, s.lastReticleX, s.lastReticleY);
          expect(bore.boreBacking.length, `stepMs=${oscStepMs} warmup f=${f}: continuously visible`).toBeGreaterThanOrEqual(10);
          expect(
            s.reticleChamberBackingCooldownMs,
            `stepMs=${oscStepMs} warmup f=${f}: cooldown stays armed at 340ms while visible`,
          ).toBeCloseTo(340, 3);
        }

        // Now oscillate T1 (0.392s >= 0.34s) <-> T2 (0.306s < 0.34s) across 1500ms at oscStepMs cadence
        const transitions: Array<{ readonly timeMs: number; readonly kind: 'ON_TO_OFF' | 'OFF_TO_ON' }> = [];
        let prevVisible = true;
        let lastOffTimeMs = Number.NEGATIVE_INFINITY;
        const steps = Math.ceil(1500 / oscStepMs);
        for (let k = 1; k <= steps; k += 1) {
          simClockMs += oscStepMs;
          // Start immediately on T2 (k=1 -> ON->OFF!) then alternate T1 / T2
          s.sim.turret.throttleTier = k % 2 === 1 ? 2 : 1;
          s.sim.turret.fireCooldown = 0.22;
          s.reticleChamberReadyMs = 0;
          s.updateVisualEffects(oscStepMs, oscStepMs, 0, oscStepMs);
          s.fxGfx.clear();
          s.renderWorld(1);
          const bore = classifyInnerBoreTris(s.fxGfx.triangles, s.lastReticleX, s.lastReticleY);
          const visibleNow = bore.boreBacking.length > 0;
          if (prevVisible && !visibleNow) {
            transitions.push({ timeMs: simClockMs, kind: 'ON_TO_OFF' });
            lastOffTimeMs = simClockMs;
          } else if (!prevVisible && visibleNow) {
            expect(
              simClockMs - lastOffTimeMs,
              `stepMs=${oscStepMs} t=${simClockMs.toFixed(1)}ms: OFF->ON re-entry must wait >= 340ms after ON->OFF`,
            ).toBeGreaterThanOrEqual(340 - 1e-6);
            transitions.push({ timeMs: simClockMs, kind: 'OFF_TO_ON' });
          }
          prevVisible = visibleNow;
        }
        expect(transitions.length, `stepMs=${oscStepMs}: observed transitions`).toBeGreaterThanOrEqual(3);
        // Sliding 1000ms window check: strictly <= 6 opposing transitions (<= 3 full flashes) in EVERY 1000ms window!
        for (let i = 0; i < transitions.length; i += 1) {
          const winStart = transitions[i]!.timeMs;
          let countInWindow = 0;
          for (let j = i; j < transitions.length && transitions[j]!.timeMs < winStart + 1000 - 1e-6; j += 1) {
            countInWindow += 1;
          }
          expect(
            countInWindow,
            `stepMs=${oscStepMs} window [${winStart.toFixed(1)}, ${(winStart + 1000).toFixed(1)}): <= 6 opposing transitions (<= 3 flashes)`,
          ).toBeLessThanOrEqual(6);
        }
      }

      // 5e-2. Rhythmic firing on ridgebreaker T1: chambering -> 75ms ready-pip -> click-fire within 75ms -> next chambering cycle has ZERO suppression!
      s.startNewRun(9418);
      s.reticleChamberBackingCooldownMs = 0;
      s.sim = makeCombatSim('ridgebreaker', 9418, false);
      s.aimX = 270;
      s.aimY = 360;
      s.fxGfx.recordTriangles = true;
      const fixedDtMs = 1000 / TICK_RATE;
      let nowMs = 5000;
      s.pointerDownLeft = true;
      nowMs += fixedDtMs;
      scene.update(nowMs, fixedDtMs);
      expect(s.sim.turret.shotsFired).toBe(1);
      s.pointerDownLeft = false;

      // Step through full chambering (ticks 1..37) + 2 ticks (33.3ms < 75ms) into ready-pip, then click-fire on tick 40!
      for (let tick = 1; tick <= 45; tick += 1) {
        if (tick === 40) {
          s.pointerDownLeft = true;
        } else if (tick === 41) {
          s.pointerDownLeft = false;
        }
        nowMs += fixedDtMs;
        scene.update(nowMs, fixedDtMs);
        s.fxGfx.clear();
        s.renderWorld(1);
        const bore = classifyInnerBoreTris(s.fxGfx.triangles, s.lastReticleX, s.lastReticleY);
        expect(
          bore.boreBacking.length,
          `rhythmic ready-pip re-fire tick ${tick}: zero suppression across chambering -> ready-pip -> fire -> chambering`,
        ).toBeGreaterThanOrEqual(10);
      }
      expect(s.sim.turret.shotsFired).toBe(2);

      // 5e-3. Rapid Armory open/close after >= 400ms continuously visible MUST also respect 340ms off-time refractory gate
      s.openArmory(0);
      expect(s.reticleChamberVisualActive).toBe(false);
      expect(s.reticleChamberBackingCooldownMs).toBeCloseTo(340, 3);
      nowMs += 50;
      scene.update(nowMs, 50);
      expect(s.reticleChamberBackingCooldownMs).toBeCloseTo(290, 3);
      s.closeArmoryResumeRun(false);
      s.sim.turret.fireCooldown = 0.4;
      s.fxGfx.clear();
      s.renderWorld(1);
      expect(
        classifyInnerBoreTris(s.fxGfx.triangles, s.lastReticleX, s.lastReticleY).boreBacking,
        'rapid Armory toggle after >= 400ms visible blocked while 290ms refractory remains',
      ).toHaveLength(0);
      s.updateVisualEffects(295, 295, 0, 295);
      expect(s.reticleChamberBackingCooldownMs).toBe(0);
      s.fxGfx.clear();
      s.renderWorld(1);
      expect(
        classifyInnerBoreTris(s.fxGfx.triangles, s.lastReticleX, s.lastReticleY).boreBacking.length,
        're-emerges cleanly once full 340ms off-time expires',
      ).toBeGreaterThanOrEqual(10);

      s.fxGfx.recordTriangles = false;
    } finally {
      scene.events.emit('shutdown');
    }
  });

  it('6. ProceduralSoundEngine.playChamberReadyClick() enforces gain <= 0.085, ~22ms duration, >= 260ms cooldown, dedicated slot, and honors mute / lock / masterVolume / dispose', async () => {
    const ctx = new MockAudioContext();
    const engine = new ProceduralSoundEngine({
      contextFactory: () => ctx,
      settings: { muted: false, masterVolume: 1 },
    });

    // Locked before unlock -> returns false
    expect(engine.playChamberReadyClick()).toBe(false);

    await engine.unlock();
    ctx.currentTime = 1.0;

    // Unlocked & unmuted -> crisp metallic bolt-seat click
    const gainCountBefore = ctx.gains.length;
    const oscCountBefore = ctx.oscillators.length;
    const bufCountBefore = ctx.bufferSources.length;
    expect(engine.playChamberReadyClick()).toBe(true);

    const newGains = ctx.gains.slice(gainCountBefore);
    const newOscs = ctx.oscillators.slice(oscCountBefore);
    const newBufs = ctx.bufferSources.slice(bufCountBefore);
    expect(newGains.length).toBeGreaterThanOrEqual(1);
    expect(newOscs.length).toBeGreaterThanOrEqual(1);
    expect(newBufs.length).toBeGreaterThanOrEqual(1);

    // Every layer peak gain <= 0.085 and combined peak gain sum <= 0.085
    let combinedPeakGain = 0;
    for (const g of newGains) {
      const peak = Math.max(
        0,
        ...g.gain.ops.filter((op) => Number.isFinite(op.value)).map((op) => op.value),
      );
      expect(peak).toBeLessThanOrEqual(0.085);
      combinedPeakGain += peak;
    }
    expect(combinedPeakGain).toBeGreaterThan(0.01);
    expect(combinedPeakGain).toBeLessThanOrEqual(0.085);

    // Tone duration ~22ms (+ 5ms stop pad => within [0.015, 0.035])
    const toneOsc = newOscs[0]!;
    expect(toneOsc.startedAt).toBeCloseTo(1.0, 4);
    expect(toneOsc.stoppedAt).not.toBeNull();
    const durSec = toneOsc.stoppedAt! - toneOsc.startedAt!;
    expect(durSec).toBeGreaterThanOrEqual(0.015);
    expect(durSec).toBeLessThanOrEqual(0.035);
    expect(ctx.filters.some((f) => f.type === 'highpass')).toBe(true);
    expect(ctx.filters.some((f) => f.type === 'bandpass')).toBe(true);

    // Dedicated voice slot: zero throttle collision with turret fire, hit, brink tick, shield clang
    expect(engine.playTurretFire('pierce_slug', false, 0.3)).toBe(true);
    expect(engine.playHit({ isCrit: false, armorMitigated: false })).toBe(true);
    expect(engine.playThermalBrinkTick()).toBe(true);
    expect(engine.playShieldBlockClang()).toBe(true);

    // Internal cooldown >= 260ms on 'ui:chamber_ready'
    ctx.currentTime = 1.1;
    expect(engine.playChamberReadyClick()).toBe(false);
    ctx.currentTime = 1.259;
    expect(engine.playChamberReadyClick()).toBe(false);
    ctx.currentTime = 1.265;
    expect(engine.playChamberReadyClick()).toBe(true);

    // Honors muted, masterVolume === 0, and dispose()
    ctx.currentTime = 2.0;
    engine.setMuted(true);
    expect(engine.playChamberReadyClick()).toBe(false);
    engine.setMuted(false);
    engine.setMasterVolume(0);
    expect(engine.playChamberReadyClick()).toBe(false);
    engine.setMasterVolume(0.75);
    expect(engine.playChamberReadyClick()).toBe(true);

    ctx.currentTime = 3.0;
    engine.dispose();
    expect(engine.playChamberReadyClick()).toBe(false);
  });

  it('7. suppresses bolt-click & ready-pip during continuous LMB hold (firedThisTick) while emitting 1 crisp bolt-click + 75ms bore-pip snap on deliberate ready transition with zero idle repeats', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneProbe;
    const fixedDtMs = 1000 / TICK_RATE;

    try {
      // 7a. Continuous LMB hold across 3+ heavy shots on ridgebreaker -> ZERO bolt-clicks & ZERO ready-pip!
      s.sim = makeCombatSim('ridgebreaker', 9417, false);
      s.aimX = 270;
      s.aimY = 360;
      const clickSpy = vi.spyOn(s.soundEngine, 'playChamberReadyClick');
      s.pointerDownLeft = true;

      let nowMs = 1000;
      for (let i = 0; i < 130; i += 1) {
        nowMs += fixedDtMs;
        scene.update(nowMs, fixedDtMs);
        expect(s.reticleChamberReadyMs, `continuous hold frame ${i}: no ready-pip flash`).toBe(0);
      }
      expect(s.sim.turret.shotsFired).toBeGreaterThanOrEqual(3);
      expect(clickSpy).not.toHaveBeenCalled();

      // 7b. Deliberate single shot on ridgebreaker (fire 1 round, then release LMB and wait for chamber to seat)
      s.sim = makeCombatSim('ridgebreaker', 9418, false);
      s.sim.turret.heat = 0;
      s.sim.turret.fireCooldown = 0;
      s.wasChamberingHeavyShot = false;
      s.reticleChamberReadyMs = 0;
      s.chamberReadyAudioCooldownMs = 0;
      clickSpy.mockClear();

      // Fire 1 shot on the first tick, then release trigger
      s.pointerDownLeft = true;
      nowMs += fixedDtMs;
      scene.update(nowMs, fixedDtMs);
      expect(s.sim.turret.shotsFired).toBe(1);
      expect(s.sim.turret.fireCooldown).toBeGreaterThan(0.5);
      expect(s.wasChamberingHeavyShot).toBe(true);
      expect(s.reticleChamberReadyMs).toBe(0);
      expect(clickSpy).not.toHaveBeenCalled();

      s.pointerDownLeft = false;
      let readyFrameIndex = -1;
      for (let i = 0; i < 80; i += 1) {
        nowMs += fixedDtMs;
        scene.update(nowMs, fixedDtMs);
        if (readyFrameIndex < 0 && s.reticleChamberReadyMs > 0) {
          readyFrameIndex = i;
          expect(s.reticleChamberReadyMs).toBeCloseTo(75, 2);
          expect(s.wasChamberingHeavyShot).toBe(false);
          expect(s.chamberReadyAudioCooldownMs).toBeCloseTo(260, 2);
          expect(clickSpy).toHaveBeenCalledTimes(1);
        }
      }
      expect(readyFrameIndex).toBeGreaterThan(20);
      // After 80 frames (~1.33s, well past 75ms snap & 260ms cooldown), still ONLY 1 click and readyMs === 0!
      expect(s.reticleChamberReadyMs).toBe(0);
      expect(clickSpy).toHaveBeenCalledTimes(1);

      // 7c. Re-firing immediately during active 75ms ready-pip cancels ready-pip cleanly and re-latches chambering
      s.sim.turret.fireCooldown = 0;
      s.reticleChamberReadyMs = 60;
      s.pointerDownLeft = true;
      nowMs += fixedDtMs;
      scene.update(nowMs, fixedDtMs);
      expect(s.sim.turret.shotsFired).toBe(2);
      expect(s.reticleChamberReadyMs).toBe(0);
      expect(s.wasChamberingHeavyShot).toBe(true);
      expect(clickSpy).toHaveBeenCalledTimes(1);

      // 7d. Rapid-fire ashrain single shot + pause -> 0 bolt-clicks & 0 ready-pip
      s.sim = makeCombatSim('ashrain', 9419, false);
      s.pointerDownLeft = true;
      nowMs += fixedDtMs;
      scene.update(nowMs, fixedDtMs);
      expect(s.sim.turret.shotsFired).toBe(1);
      s.pointerDownLeft = false;
      for (let i = 0; i < 20; i += 1) {
        nowMs += fixedDtMs;
        scene.update(nowMs, fixedDtMs);
        expect(s.reticleChamberReadyMs).toBe(0);
      }
      expect(clickSpy).toHaveBeenCalledTimes(1);
    } finally {
      scene.events.emit('shutdown');
    }
  });

  it('8. suppresses bolt-click during manual cool-vent / hitstop / overheat / armory / non-combat, decays cooldown monotonically across Armory, and resets cleanly across full lifecycle', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneProbe;
    const fixedDtMs = 1000 / TICK_RATE;

    try {
      s.sim = makeCombatSim('ridgebreaker', 9420, false);
      const clickSpy = vi.spyOn(s.soundEngine, 'playChamberReadyClick');

      // 8a. Manual cool-vent (Space, RMB, Touch Cool Pad): suppresses bolt-click while visual snap completes; releasing cool later emits 0 late clicks
      for (const engageCool of [
        () => { s.spaceKey!.isDown = true; },
        () => { s.pointerDownRight = true; },
        () => {
          s.touchTracker.onPointerDown({
            pointerId: 7,
            x: 470,
            y: 874,
            wasTouch: true,
            role: 'cool',
            nowMs: 100,
          });
        },
      ]) {
        s.spaceKey!.isDown = false;
        s.pointerDownRight = false;
        s.touchTracker.onPointerUp(7, 101);
        s.sim.turret.fireCooldown = 0.4;
        s.updateVisualEffects(16, 16, 0, 16);
        expect(s.wasChamberingHeavyShot).toBe(true);

        engageCool();
        s.sim.turret.fireCooldown = 0;
        s.updateVisualEffects(16, 16, 0, 16);
        expect(clickSpy).not.toHaveBeenCalled();
        expect(s.wasChamberingHeavyShot).toBe(false);
        expect(s.reticleChamberReadyMs).toBeCloseTo(75, 2);

        // Release cool while idle -> 0 late clicks
        s.spaceKey!.isDown = false;
        s.pointerDownRight = false;
        s.touchTracker.onPointerUp(7, 120);
        s.updateVisualEffects(16, 16, 0, 16);
        expect(clickSpy).not.toHaveBeenCalled();
      }

      // 8b. Hitstop freeze (effDtMs === 0 or frameHitstopFrozen === true): suppresses trigger while frozen, fires on unfreeze
      s.sim.turret.fireCooldown = 0.4;
      s.reticleChamberReadyMs = 0;
      s.updateVisualEffects(16, 16, 0, 16);
      expect(s.wasChamberingHeavyShot).toBe(true);

      s.sim.turret.fireCooldown = 0;
      s.updateVisualEffects(16, 0, 16, 16);
      expect(clickSpy).not.toHaveBeenCalled();
      expect(s.reticleChamberReadyMs).toBe(0);
      expect(s.wasChamberingHeavyShot).toBe(true);

      s.frameHitstopFrozen = true;
      s.updateVisualEffects(16, 16, 0, 16);
      expect(clickSpy).not.toHaveBeenCalled();
      expect(s.reticleChamberReadyMs).toBe(0);
      s.frameHitstopFrozen = false;

      // Unfreeze -> triggers cleanly ONCE
      s.updateVisualEffects(16, 16, 0, 16);
      expect(clickSpy).toHaveBeenCalledTimes(1);
      expect(s.reticleChamberReadyMs).toBeCloseTo(75, 2);
      expect(s.chamberReadyAudioCooldownMs).toBeCloseTo(260, 2);

      // 8c. Overheat mid-cooldown clears latch, readyMs, lastInterval, and monotonically decays audio cooldown
      s.sim.turret.fireCooldown = 0.4;
      s.updateVisualEffects(16, 16, 0, 16);
      expect(s.wasChamberingHeavyShot).toBe(true);
      s.sim.turret.overheated = true;
      s.updateVisualEffects(40, 40, 0, 40);
      expect(s.wasChamberingHeavyShot).toBe(false);
      expect(s.reticleChamberReadyMs).toBe(0);
      expect(s.lastChamberShotIntervalSec).toBe(0);
      expect(s.chamberReadyAudioCooldownMs).toBeCloseTo(204, 2);
      expect(clickSpy).toHaveBeenCalledTimes(1);
      s.sim.turret.overheated = false;

      // 8d. Armory & Showcase clear visual latch/readyMs/active flag while preserving & monotonically decaying audio + backing cooldowns via wallSafeDt (ignoring backwards clock)
      scene.update(2000, fixedDtMs);
      s.wasChamberingHeavyShot = true;
      s.reticleChamberReadyMs = 60;
      s.lastChamberShotIntervalSec = 0.617;
      s.chamberReadyAudioCooldownMs = 200;
      s.reticleChamberBackingCooldownMs = 300;
      s.reticleChamberVisualActive = true;
      s.openArmory(0);
      expect(s.armoryOpen).toBe(true);
      expect(s.wasChamberingHeavyShot).toBe(false);
      expect(s.reticleChamberReadyMs).toBe(0);
      expect(s.lastChamberShotIntervalSec).toBe(0);
      expect(s.reticleChamberVisualActive).toBe(false);
      expect(s.chamberReadyAudioCooldownMs).toBeCloseTo(200, 3);
      expect(s.reticleChamberBackingCooldownMs).toBeCloseTo(300, 3);

      scene.update(2040, 40);
      expect(s.chamberReadyAudioCooldownMs).toBeCloseTo(160, 3);
      expect(s.reticleChamberBackingCooldownMs).toBeCloseTo(260, 3);
      // Backwards clock cannot accelerate decay
      scene.update(2010, 50);
      expect(s.chamberReadyAudioCooldownMs).toBeCloseTo(160, 3);
      expect(s.reticleChamberBackingCooldownMs).toBeCloseTo(260, 3);
      expect(clickSpy).toHaveBeenCalledTimes(1);

      s.openTurretShowcase('ridgebreaker', 'preview', false);
      expect(s.chamberReadyAudioCooldownMs).toBeCloseTo(160, 3);
      expect(s.reticleChamberBackingCooldownMs).toBeCloseTo(260, 3);
      s.closeArmoryResumeRun(false);

      // 8e. Non-combat ('intermission') clears latch & readyMs, decays audio cooldown monotonically, 0 clicks
      s.wasChamberingHeavyShot = true;
      s.reticleChamberReadyMs = 50;
      s.sim.phase = 'intermission';
      s.sim.turret.fireCooldown = 0;
      s.updateVisualEffects(50, 50, 0, 50);
      expect(s.wasChamberingHeavyShot).toBe(false);
      expect(s.reticleChamberReadyMs).toBe(0);
      expect(s.lastChamberShotIntervalSec).toBe(0);
      expect(s.chamberReadyAudioCooldownMs).toBeCloseTo(110, 3);
      expect(clickSpy).toHaveBeenCalledTimes(1);

      // 8f. Turret switch mid-combat clears stale chamber latch without triggering ghost click
      s.sim = makeCombatSim('ridgebreaker', 9421, false);
      s.chamberReadyAudioCooldownMs = 0;
      s.sim.turret.fireCooldown = 0.4;
      s.updateVisualEffects(16, 16, 0, 16);
      expect(s.wasChamberingHeavyShot).toBe(true);
      s.sim = makeCombatSim('cinderlob', 9422, false);
      s.sim.turret.fireCooldown = 0;
      s.updateVisualEffects(16, 16, 0, 16);
      expect(s.wasChamberingHeavyShot).toBe(false);
      expect(s.reticleChamberReadyMs).toBe(0);
      expect(clickSpy).toHaveBeenCalledTimes(1);

      // 8g. Full lifecycle resets: live transitions clear active visual state & audio-only cooldown
      //     while preserving the 340ms visual backing anti-strobe cooldown; direct resetReticleChamberState()
      //     and shutdown zero every field including reticleChamberBackingCooldownMs.
      for (const [label, resetAction] of [
        ['enterUpgradePhase', () => s.enterUpgradePhase()],
        ['freezeEndPhaseVisuals(defeat)', () => s.freezeEndPhaseVisuals('defeat')],
        ['startNewRun', () => s.startNewRun(9423)],
      ] as const) {
        s.wasChamberingHeavyShot = true;
        s.reticleChamberReadyMs = 70;
        s.chamberReadyAudioCooldownMs = 240;
        s.lastChamberShotIntervalSec = 0.617;
        s.reticleChamberBackingCooldownMs = 310;
        s.reticleChamberVisualActive = true;
        resetAction();
        expect(s.wasChamberingHeavyShot, `${label}: wasChamberingHeavyShot`).toBe(false);
        expect(s.reticleChamberReadyMs, `${label}: reticleChamberReadyMs`).toBe(0);
        expect(s.chamberReadyAudioCooldownMs, `${label}: audio-only cooldown zeroed`).toBe(0);
        expect(s.lastChamberShotIntervalSec, `${label}: lastChamberShotIntervalSec`).toBe(0);
        expect(
          s.reticleChamberBackingCooldownMs,
          `${label}: visual strobe cooldown preserved across live transition`,
        ).toBe(310);
        expect(s.reticleChamberVisualActive, `${label}: reticleChamberVisualActive`).toBe(false);
      }
      for (const [label, hardResetAction] of [
        ['resetReticleChamberState()', () => s.resetReticleChamberState()],
        ['shutdown', () => scene.events.emit('shutdown')],
      ] as const) {
        s.wasChamberingHeavyShot = true;
        s.reticleChamberReadyMs = 70;
        s.chamberReadyAudioCooldownMs = 240;
        s.lastChamberShotIntervalSec = 0.617;
        s.reticleChamberBackingCooldownMs = 310;
        s.reticleChamberVisualActive = true;
        hardResetAction();
        expect(s.wasChamberingHeavyShot, `${label}: wasChamberingHeavyShot`).toBe(false);
        expect(s.reticleChamberReadyMs, `${label}: reticleChamberReadyMs`).toBe(0);
        expect(s.chamberReadyAudioCooldownMs, `${label}: chamberReadyAudioCooldownMs`).toBe(0);
        expect(s.lastChamberShotIntervalSec, `${label}: lastChamberShotIntervalSec`).toBe(0);
        expect(s.reticleChamberBackingCooldownMs, `${label}: visual cooldown zeroed`).toBe(0);
        expect(s.reticleChamberVisualActive, `${label}: reticleChamberVisualActive`).toBe(false);
      }
    } finally {
      scene.events.emit('shutdown');
    }
  });

  it('9. [R2 P1 #2] eliminates deterministic 1-frame visual blink-off on default starter ridgebreaker T1 tick 37 across deliberate & continuous-hold cycles', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneProbe;
    const fixedDtMs = 1000 / TICK_RATE;

    try {
      // 9a. Deliberate single shot on starter ridgebreaker T1 (1/1.62s = 0.617284s):
      //     Tick 37 has residual fireCooldown = 0.000617s > 1e-9 (chamberProgress = 0.999000) -> MUST NOT blink off!
      s.sim = makeCombatSim('ridgebreaker', 9425, false);
      s.aimX = 270;
      s.aimY = 360;
      s.fxGfx.recordTriangles = true;

      let nowMs = 1000;
      s.pointerDownLeft = true;
      nowMs += fixedDtMs;
      scene.update(nowMs, fixedDtMs);
      expect(s.sim.turret.shotsFired).toBe(1);
      s.pointerDownLeft = false;

      let sawTick37HighProgress = false;
      let readyStartTick = -1;
      for (let tick = 1; tick <= 41; tick += 1) {
        nowMs += fixedDtMs;
        scene.update(nowMs, fixedDtMs);
        s.fxGfx.clear();
        s.renderWorld(1);
        const bore = classifyInnerBoreTris(s.fxGfx.triangles, s.lastReticleX, s.lastReticleY);
        expect(
          bore.boreBacking.length,
          `deliberate tick ${tick}: continuous dark bore backing (0 blink-off frames)`,
        ).toBeGreaterThanOrEqual(10);
        if (readyStartTick < 0) {
          if (bore.readyPip.length > 0) {
            readyStartTick = tick;
          } else {
            expect(
              bore.chamberArc.length,
              `deliberate tick ${tick}: chamber arc continuously visible through tick 37`,
            ).toBeGreaterThan(0);
            if (tick === 37) {
              sawTick37HighProgress = true;
              expect(s.sim.turret.fireCooldown).toBeGreaterThan(1e-9);
            }
          }
        } else {
          // Seamless handoff into 75ms (~4.5 ticks) ready-pip with 0 blank frames
          expect(bore.readyPip.length, `ready tick ${tick}: ready-pip visible`).toBeGreaterThanOrEqual(8);
        }
      }
      expect(sawTick37HighProgress, 'verified ridgebreaker T1 tick 37 residual cooldown without blank-off').toBe(true);
      expect(readyStartTick).toBe(38);

      // 9b. Continuous LMB hold across 2 full cycles (ticks 1..80): ZERO blank-off frames on tick 37 or tick 74!
      s.startNewRun(9426);
      s.reticleChamberBackingCooldownMs = 0;
      s.sim = makeCombatSim('ridgebreaker', 9426, false);
      s.aimX = 270;
      s.aimY = 360;
      s.pointerDownLeft = true;
      nowMs += fixedDtMs;
      scene.update(nowMs, fixedDtMs);
      expect(s.sim.turret.shotsFired).toBe(1);

      for (let tick = 1; tick <= 80; tick += 1) {
        nowMs += fixedDtMs;
        scene.update(nowMs, fixedDtMs);
        s.fxGfx.clear();
        s.renderWorld(1);
        const bore = classifyInnerBoreTris(s.fxGfx.triangles, s.lastReticleX, s.lastReticleY);
        expect(
          bore.boreBacking.length,
          `continuous hold tick ${tick}: zero blank-off frames`,
        ).toBeGreaterThanOrEqual(10);
      }
      expect(s.sim.turret.shotsFired).toBeGreaterThanOrEqual(3);

      s.fxGfx.recordTriangles = false;
    } finally {
      scene.events.emit('shutdown');
    }
  });

  it('10. [R2 P2 #3] defers chamber-ready commit across 2-step catchup frames (delta = 36ms) to eliminate phantom bolt-clicks simultaneous with Tick-2 fire or phase exit', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneProbe;
    const fixedDtMs = 1000 / TICK_RATE;

    try {
      const clickSpy = vi.spyOn(s.soundEngine, 'playChamberReadyClick');

      // 10a. 2-step catchup frame (delta = 36ms, ticksRan = 2):
      //      Tick 1 finishes fireCooldown (0.010 -> 0) while asher is just above TOP_ENGAGE_Y (auto-fire off);
      //      asher crosses TOP_ENGAGE_Y during Tick 1 so Tick 2 auto-fires in the SAME frame -> 0 bolt-clicks & 0 ready-pip!
      s.sim = makeCombatSim('ridgebreaker', 9430, false);
      s.aimX = TURRET_X;
      s.aimY = TOP_ENGAGE_Y + 20;
      s.pointerDownLeft = false;
      const asherR = 17;
      s.sim.ashers = [
        {
          id: 971,
          kind: 'ashling',
          name: DEFAULT_ASHER_SPEC.name,
          archetype: DEFAULT_ASHER_SPEC.archetype,
          x: TURRET_X,
          y: TOP_ENGAGE_Y - asherR - 1.5,
          vx: 0,
          vy: 180,
          radius: asherR,
          hp: 5000,
          maxHp: 5000,
          shield: 0,
          maxShield: 0,
          armor: 0,
          hardness: 0,
          speed: 180,
          contactDamage: 10,
          reward: 5,
          formIndex: 0,
          hitFlashMs: 0,
          isBoss: false,
        },
      ];
      // Seed wall clock cleanly and latch wasChamberingHeavyShot with fireCooldown = 0.010
      let nowMs = 3000;
      scene.update(nowMs, 1);
      s.sim.turret.fireCooldown = 0.01;
      s.wasChamberingHeavyShot = true;
      s.lastChamberShotIntervalSec = 1 / s.sim.turret.spec.fireRate;
      s.reticleChamberReadyMs = 0;
      s.chamberReadyAudioCooldownMs = 0;
      clickSpy.mockClear();

      const tickBefore10a = s.sim.tick;
      nowMs += 36;
      scene.update(nowMs, 36);
      expect(s.sim.tick - tickBefore10a, '10a executed 2 catchup ticks').toBe(2);
      expect(s.sim.turret.shotsFired, '10a auto-fired on Tick 2').toBe(1);
      expect(clickSpy, '10a: ZERO phantom bolt-click simultaneous with Tick-2 gunshot').not.toHaveBeenCalled();
      expect(s.reticleChamberReadyMs, '10a: ZERO ready-pip flash').toBe(0);

      // 10b. 2-step catchup frame (delta = 36ms, ticksRan = 2):
      //      Tick 1 finishes fireCooldown (0.010 -> 0) with !firedThisTick (asher out of turret auto-fire range);
      //      Tick 2 in-flight projectile kills last asher & exits combat -> upgrade -> 0 bolt-clicks & 0 ready-pip!
      s.startNewRun(9431);
      s.sim = makeCombatSim('ridgebreaker', 9431, false);
      (s.sim.turret.spec as { range: number }).range = 120;
      s.aimX = TURRET_X;
      s.aimY = 260;
      s.pointerDownLeft = false;
      const targetY = 260;
      s.sim.ashers = [
        {
          id: 972,
          kind: 'ashling',
          name: DEFAULT_ASHER_SPEC.name,
          archetype: DEFAULT_ASHER_SPEC.archetype,
          x: TURRET_X,
          y: targetY,
          vx: 0,
          vy: 0,
          radius: asherR,
          hp: 10,
          maxHp: 10,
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
      s.sim.tideState.pendingSpawns = [];
      s.sim.tideState.totalToSpawn = 1;
      s.sim.tideState.spawnedCount = 1;
      s.sim.tideState.killedInTide = 0;
      s.sim.tideState.intermissionDurationTicks = 0;
      s.sim.tideState.pendingUpgradeAfterClear = true;
      s.sim.projectiles = [
        {
          id: 9801,
          weaponId: s.sim.turret.spec.id,
          x: TURRET_X,
          y: targetY + 46,
          prevX: TURRET_X,
          prevY: targetY + 46,
          vx: 0,
          vy: -1200,
          radius: 5,
          damage: 100,
          baseDamage: 100,
          isCrit: false,
          pierceLeft: 2,
          piercedCount: 0,
          bouncesLeft: 0,
          bouncedCount: 0,
          hitIds: [],
          lifeTicks: 60,
          delivery: 'pierce_slug',
          originX: TURRET_X,
          originY: 700,
          traveledDist: 0,
          maxRange: 980,
        },
      ];
      nowMs += fixedDtMs;
      scene.update(nowMs, 1);
      s.sim.turret.fireCooldown = 0.01;
      s.wasChamberingHeavyShot = true;
      s.lastChamberShotIntervalSec = 1 / s.sim.turret.spec.fireRate;
      s.reticleChamberReadyMs = 0;
      s.chamberReadyAudioCooldownMs = 0;
      clickSpy.mockClear();

      const tickBefore10b = s.sim.tick;
      nowMs += 36;
      scene.update(nowMs, 36);
      expect(s.sim.tick - tickBefore10b, '10b executed 2 catchup ticks').toBe(2);
      expect(s.sim.turret.shotsFired, '10b did not fire (pure phase-exit cancellation)').toBe(0);
      expect(s.sim.phase, '10b exited combat to upgrade on Tick 2').toBe('upgrade');
      expect(clickSpy, '10b: ZERO phantom bolt-click simultaneous with Tick-2 phase exit').not.toHaveBeenCalled();
      expect(s.reticleChamberReadyMs, '10b: ZERO ready-pip on phase exit').toBe(0);

      // 10c. Control: 2-step catchup frame where Tick 1 finishes chambering and Tick 2 stays idle in combat -> commits ONCE cleanly!
      s.startNewRun(9432);
      s.sim = makeCombatSim('ridgebreaker', 9432, false);
      s.pointerDownLeft = false;
      nowMs += fixedDtMs;
      scene.update(nowMs, 1);
      s.sim.turret.fireCooldown = 0.01;
      s.wasChamberingHeavyShot = true;
      s.lastChamberShotIntervalSec = 1 / s.sim.turret.spec.fireRate;
      s.reticleChamberReadyMs = 0;
      s.chamberReadyAudioCooldownMs = 0;
      clickSpy.mockClear();

      const tickBefore10c = s.sim.tick;
      nowMs += 36;
      scene.update(nowMs, 36);
      expect(s.sim.tick - tickBefore10c, '10c executed 2 catchup ticks').toBe(2);
      expect(s.sim.phase).toBe('combat');
      expect(clickSpy, '10c: commits 1 bolt-click cleanly when staying idle in combat').toHaveBeenCalledTimes(1);
      expect(s.reticleChamberReadyMs).toBeCloseTo(75, 2);
    } finally {
      scene.events.emit('shutdown');
    }
  });
});
