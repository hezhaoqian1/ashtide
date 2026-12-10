import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BOSS_HEAT_FLARE_DEFLECT_THROTTLE_MS,
  MAX_VOICES,
  ProceduralSoundEngine,
  type BossAbilityEventLike,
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
import { TIDEBRINGER_BY_ID } from '../src/data/tidebringers.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import type { TidebringerId, TurretId } from '../src/data/types.ts';
import { DEFAULT_ACCESSIBILITY, type AccessibilitySettings } from '../src/render/config.ts';
import {
  DEFAULT_ASHER_SPEC,
  TICK_RATE,
  TURRET_X,
  createSimState,
  turretDefToCreateSimOptions,
  type Asher,
  type AsherSpec,
  type BossAbilityEvent,
  type SimEvent,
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
    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public clear(): this {
      this.rects.length = 0;
      this.triangles.length = 0;
      this.strokedPaths.length = 0;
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

// ---------------------------------------------------------------------------
// Minimal Zero-Dep AudioContext Capture Harness
// ---------------------------------------------------------------------------

interface ParamOp {
  readonly kind: 'set' | 'linear' | 'exp' | 'cancel';
  readonly value: number;
  readonly time: number;
}

class CaptureAudioParam implements AudioParamLike {
  public value = 0;
  public readonly ops: ParamOp[] = [];
  public setValueAtTime(value: number, startTime: number): this {
    this.value = value;
    this.ops.push({ kind: 'set', value, time: startTime });
    return this;
  }
  public linearRampToValueAtTime(value: number, endTime: number): this {
    this.value = value;
    this.ops.push({ kind: 'linear', value, time: endTime });
    return this;
  }
  public exponentialRampToValueAtTime(value: number, endTime: number): this {
    this.value = value;
    this.ops.push({ kind: 'exp', value, time: endTime });
    return this;
  }
  public cancelScheduledValues(cancelTime: number): this {
    this.ops.push({ kind: 'cancel', value: 0, time: cancelTime });
    return this;
  }
}

class CaptureNode implements AudioNodeLike {
  public readonly connections: AudioNodeLike[] = [];
  public connect(dest: AudioNodeLike): AudioNodeLike {
    this.connections.push(dest);
    return dest;
  }
  public disconnect(): void {}
}

class CaptureGainNode extends CaptureNode implements GainNodeLike {
  public readonly gain = new CaptureAudioParam();
}

class CaptureBiquadFilterNode extends CaptureNode implements BiquadFilterNodeLike {
  public type: BiquadFilterType = 'lowpass';
  public readonly frequency = new CaptureAudioParam();
  public readonly Q = new CaptureAudioParam();
}

class CaptureOscillatorNode extends CaptureNode implements OscillatorNodeLike {
  public type: OscillatorType = 'sine';
  public readonly frequency = new CaptureAudioParam();
  public onended: AudioEndedHandler | null = null;
  public startedAt: number | null = null;
  public stoppedAt: number | null = null;
  public start(when = 0): void {
    this.startedAt = when;
  }
  public stop(when = 0): void {
    this.stoppedAt = when;
  }
}

class CaptureBuffer implements AudioBufferLike {
  public readonly length: number;
  public readonly sampleRate: number;
  private readonly channels: Float32Array[];
  public constructor(channelCount: number, length: number, sampleRate: number) {
    this.length = length;
    this.sampleRate = sampleRate;
    this.channels = Array.from({ length: channelCount }, () => new Float32Array(length));
  }
  public getChannelData(channel: number): Float32Array {
    return this.channels[channel] ?? new Float32Array(this.length);
  }
}

class CaptureBufferSourceNode extends CaptureNode implements AudioBufferSourceNodeLike {
  public buffer: AudioBufferLike | null = null;
  public loop = false;
  public onended: AudioEndedHandler | null = null;
  public startedAt: number | null = null;
  public stoppedAt: number | null = null;
  public start(when = 0): void {
    this.startedAt = when;
  }
  public stop(when = 0): void {
    this.stoppedAt = when;
  }
}

class CaptureCompressorNode extends CaptureNode implements DynamicsCompressorNodeLike {
  public readonly threshold = new CaptureAudioParam();
  public readonly knee = new CaptureAudioParam();
  public readonly ratio = new CaptureAudioParam();
  public readonly attack = new CaptureAudioParam();
  public readonly release = new CaptureAudioParam();
}

class CaptureAudioContext implements AudioContextLike {
  public state: AudioContextStateLike = 'running';
  public currentTime = 1.0;
  public readonly sampleRate = 48000;
  public readonly destination: AudioNodeLike = new CaptureNode();
  public readonly oscs: CaptureOscillatorNode[] = [];
  public readonly bufs: CaptureBufferSourceNode[] = [];
  public readonly filters: CaptureBiquadFilterNode[] = [];
  public resume(): Promise<void> {
    this.state = 'running';
    return Promise.resolve();
  }
  public close(): Promise<void> {
    this.state = 'closed';
    return Promise.resolve();
  }
  public createOscillator(): CaptureOscillatorNode {
    const o = new CaptureOscillatorNode();
    this.oscs.push(o);
    return o;
  }
  public createGain(): CaptureGainNode {
    return new CaptureGainNode();
  }
  public createBiquadFilter(): CaptureBiquadFilterNode {
    const f = new CaptureBiquadFilterNode();
    this.filters.push(f);
    return f;
  }
  public createBuffer(ch: number, len: number, sr: number): CaptureBuffer {
    return new CaptureBuffer(ch, len, sr);
  }
  public createBufferSource(): CaptureBufferSourceNode {
    const b = new CaptureBufferSourceNode();
    this.bufs.push(b);
    return b;
  }
  public createDynamicsCompressor(): CaptureCompressorNode {
    return new CaptureCompressorNode();
  }
}

function createAudioHarness(seed = 0x6a0601): {
  readonly ctx: CaptureAudioContext;
  readonly engine: ProceduralSoundEngine;
} {
  const ctx = new CaptureAudioContext();
  const engine = new ProceduralSoundEngine({
    contextFactory: () => ctx,
    seed,
    maxVoices: MAX_VOICES,
  });
  engine.unlock();
  return { ctx, engine };
}

// ---------------------------------------------------------------------------
// Geometry & WCAG Helpers
// ---------------------------------------------------------------------------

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
}

type SceneProbe = InstanceType<typeof MockSceneBase> & {
  sim: SimState;
  aimX: number;
  aimY: number;
  pointerDownLeft: boolean;
  armoryOpen: boolean;
  prefersReducedMotion: boolean;
  reticleCounterplayBreakMs: number;
  reticleCounterplayBreakKind: 0 | 1 | 2;
  reticleCounterplayBreakCooldownMs: number;
  reticleCounterplayBreakVisualActive: boolean;
  manualCoolEngageMs: number;
  overheatUnlockReticleMs: number;
  reticleThrottleShiftMs: number;
  reticleThrottleShiftDir: -1 | 0 | 1;
  reticleHitConfirmMs: number;
  reticleHitConfirmTotalMs: number;
  reticleHitConfirmKind: 0 | 1 | 2 | 3 | 4 | 5;
  lastReticleX: number;
  lastReticleY: number;
  renderInterp: { snap(sim: SimState): void };
  spaceKey?: { isDown: boolean };
  accessibility: AccessibilitySettings & { reducedMotion?: boolean };
  fxGfx: RecordingGfxProbe;
  soundEngine: ProceduralSoundEngine;
  consumeSimEvents(events: readonly SimEvent[], overheatedBeforeTick?: boolean): boolean;
  updateVisualEffects(
    rawDtMs: number,
    effDtMs: number,
    frozenDtMs: number,
    strobeCooldownDtMs?: number,
  ): void;
  renderWorld(alpha?: number): void;
  openArmory(inputLockMs?: number): void;
  closeArmoryResumeRun(fromPointerClick?: boolean): void;
  startNewRun(seed: number): void;
};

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
    { x0: r.x, y0: r.y, x1: r.x + r.w, y1: r.y, x2: r.x + r.w, y2: r.y + r.h, color: r.color, alpha: r.alpha },
    { x0: r.x, y0: r.y, x1: r.x + r.w, y1: r.y + r.h, x2: r.x, y2: r.y + r.h, color: r.color, alpha: r.alpha },
  ];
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

function unpackHex(h: number): readonly [number, number, number] {
  return [(h >>> 16) & 255, (h >>> 8) & 255, h & 255] as const;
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

function blendF(fg: number, a: number, bg: readonly [number, number, number]): readonly [number, number, number] {
  const [r, g, b] = unpackHex(fg);
  return [r * a + bg[0] * (1 - a), g * a + bg[1] * (1 - a), b * a + bg[2] * (1 - a)] as const;
}

function blend8(fg: number, a: number, bg: readonly [number, number, number]): readonly [number, number, number] {
  const [r, g, b] = unpackHex(fg);
  return [
    Math.round(r * a + bg[0] * (1 - a)),
    Math.round(g * a + bg[1] * (1 - a)),
    Math.round(b * a + bg[2] * (1 - a)),
  ] as const;
}

function buildAll74Surfaces() {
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
  for (const hex of [0x181c23, 0x1e2027, 0x25282f, 0x2f343e, 0x333845, 0x464b56, 0x4e5460, 0xbc8025] as const) {
    const base = unpackHex(hex);
    surfaces.push({ label: `#${hex.toString(16)}`, rgbF: base, rgb8: base });
    for (const aura of auraLayers) {
      const f1 = blendF(aura.hex, aura.alpha, base);
      const b1 = blend8(aura.hex, aura.alpha, base);
      surfaces.push({ label: `#${hex.toString(16)}+1x${aura.tag}`, rgbF: f1, rgb8: b1 });
      surfaces.push({
        label: `#${hex.toString(16)}+2x${aura.tag}`,
        rgbF: blendF(aura.hex, aura.alpha, f1),
        rgb8: blend8(aura.hex, aura.alpha, b1),
      });
    }
  }
  surfaces.push({ label: '#fffdf7', rgbF: unpackHex(0xfffdf7), rgb8: unpackHex(0xfffdf7) });
  surfaces.push({ label: '#ffffff', rgbF: unpackHex(0xffffff), rgb8: unpackHex(0xffffff) });
  return surfaces;
}

function classifyWingChevronTris(tris: readonly TriRec[], rx: number, ry: number) {
  const backing: TriRec[] = [];
  const fg: TriRec[] = [];
  for (const t of tris) {
    const dxs = [t.x0 - rx, t.x1 - rx, t.x2 - rx];
    const dys = [t.y0 - ry, t.y1 - ry, t.y2 - ry];
    const minAbsDx = Math.min(Math.abs(dxs[0]!), Math.abs(dxs[1]!), Math.abs(dxs[2]!));
    const maxAbsDx = Math.max(Math.abs(dxs[0]!), Math.abs(dxs[1]!), Math.abs(dxs[2]!));
    const minDy = Math.min(dys[0]!, dys[1]!, dys[2]!);
    const maxDy = Math.max(dys[0]!, dys[1]!, dys[2]!);
    if (minAbsDx < 29.5 || maxAbsDx > 40.5 || minDy < -16 || maxDy > -6.5) continue;
    const isLeft = dxs[0]! < 0 && dxs[1]! < 0 && dxs[2]! < 0;
    const isRight = dxs[0]! > 0 && dxs[1]! > 0 && dxs[2]! > 0;
    if (!isLeft && !isRight) continue;
    if (t.color === 0x090b10) backing.push(t);
    else fg.push(t);
  }
  return { backing, fg };
}

function makeStaticTideProvider(spec: AsherSpec): (tide: number) => TideConfig {
  return (tide: number) => ({
    tide,
    name: `Rank6 第 ${tide} 潮`,
    isBossTide: false,
    intermissionTicks: 60,
    groups: [{ spec, count: 1, spawnIntervalTicks: 60, startDelayTicks: 9999, laneX: [TURRET_X] }],
  });
}

function makeCombatSim(turretId: TurretId, seed: number): SimState {
  const sim = createSimState(seed, {
    ...turretDefToCreateSimOptions(TURRET_BY_ID[turretId]),
    tideProvider: makeStaticTideProvider({ ...DEFAULT_ASHER_SPEC, maxHp: 5000, speed: 0 }),
  });
  sim.phase = 'combat';
  sim.ashers = [];
  sim.turret.overheated = false;
  sim.turret.heat = 0;
  sim.turret.shotsFired = 0;
  sim.turret.recoil = 0;
  sim.turret.fireCooldown = 0;
  return sim;
}

function makeHeatFlareBoss(
  id: number,
  tidebringerId: TidebringerId,
  formIndex: 1 | 2,
  telegraphTicksLeft = 1,
): Asher {
  const def = TIDEBRINGER_BY_ID[tidebringerId];
  const phase = def.phases[formIndex - 1]!;
  return {
    id,
    kind: tidebringerId,
    name: def.name,
    archetype: 'warden',
    x: TURRET_X,
    y: 260,
    vx: 0,
    vy: 0,
    radius: 44,
    hp: formIndex === 2 ? 1500 : 3000,
    maxHp: 3000,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0,
    speed: 0,
    contactDamage: 20,
    reward: 100,
    isBoss: true,
    formIndex,
    hitFlashMs: 0,
    entranceComplete: true,
    tidebringerId,
    kbResist: phase.knockbackResist,
    pressureCooldownTicks: 0,
    summonCooldownTicks: 600,
    phase1SummonTriggered: true,
    telegraphKind: 'heat_flare',
    telegraphTicksLeft,
    telegraphTotalTicks: 54,
    telegraphDamageTaken: 0,
  };
}

function makeBossAbilityEv(
  abilityKind: BossAbilityEvent['abilityKind'],
  phase: BossAbilityEvent['phase'],
  overrides: Partial<BossAbilityEvent> = {},
): BossAbilityEvent {
  return {
    type: 'boss_ability',
    tick: 42,
    targetId: 960,
    kind: 'tidebringer-ironspine',
    abilityKind,
    phase,
    x: TURRET_X,
    y: 260,
    value: 0,
    ...overrides,
  };
}

describe('Core Tactile Feel Rank #6 — Boss heat_flare Cease-Fire Reticle Wing-Chevrons & Direct consumeSimEvents Audio Parity', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('1. arms Kind 2 (Crystalline Cyan) eye-line reticle wing-chevrons via live stepSim + scene.update() on T5/T15/T20 heat_flare cease-fire vent-deflect (counterplayBreak === true) with 0 strokePath, Canvas2D parity, and ZERO double-playback', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneProbe;
    const fixedDtMs = 1000 / TICK_RATE;
    const { ctx, engine } = createAudioHarness(0x6a0610);
    s.soundEngine.dispose();
    s.soundEngine = engine;

    try {
      const cases = [
        { label: 'T5 Ironspine P2 (-12)', tide: 5, id: 'tidebringer-ironspine' as const, form: 2 as const, expectedCool: 12 },
        { label: 'T15 Breachfang P2 (-12)', tide: 15, id: 'tidebringer-breachfang' as const, form: 2 as const, expectedCool: 12 },
        { label: 'T20 Ashencrown P1 (-8)', tide: 20, id: 'tidebringer-ashencrown' as const, form: 1 as const, expectedCool: 8 },
      ] as const;

      let nowMs = 1000;
      const deflectSpy = vi.spyOn(engine, 'playBossHeatFlareDeflect');
      const abilitySpy = vi.spyOn(engine, 'playBossAbility');
      const consumeAudioSpy = vi.spyOn(engine, 'consumeSimEvents');

      for (const tc of cases) {
        s.startNewRun(9600 + tc.tide);
        s.reticleCounterplayBreakCooldownMs = 0;
        s.sim = makeCombatSim('ridgebreaker', 9600 + tc.tide);
        s.sim.tide = tc.tide;
        s.sim.turret.shotsFired = 3;
        s.sim.turret.heat = 40;
        s.sim.turret.recoil = 0;
        s.sim.turret.fireCooldown = 0;
        s.sim.ashers = [makeHeatFlareBoss(960 + tc.tide, tc.id, tc.form, 1)];
        s.pointerDownLeft = false;
        s.spaceKey!.isDown = true; // hold Space (cease-fire manual cool) during telegraph
        s.aimX = TURRET_X;
        s.aimY = 360;
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
        s.prefersReducedMotion = false;
        s.fxGfx.recordTriangles = true;

        // Prime one sub-tick frame so Space cease-fire is already engaged (matching holding during 0.9s telegraph)
        nowMs += 100;
        scene.update(nowMs, 1);

        ctx.currentTime += 1.0; // advance well past BOSS_HEAT_FLARE_DEFLECT_THROTTLE_MS (200ms)
        const beforePlayed = engine.getTelemetry().playedCount;
        const beforeThrottled = engine.getTelemetry().throttledCount;
        const oscBefore = ctx.oscs.length;
        deflectSpy.mockClear();
        abilitySpy.mockClear();
        consumeAudioSpy.mockClear();

        nowMs += fixedDtMs;
        scene.update(nowMs, fixedDtMs);

        const sawVentDeflect = s.sim.lastEvents.some(
          (ev) =>
            ev.type === 'boss_ability' &&
            ev.abilityKind === 'heat_flare' &&
            ev.phase === 'trigger' &&
            ev.value === 0 &&
            ev.counterplayBreak === true,
        );
        expect(sawVentDeflect, `${tc.label}: live sim emitted heat_flare counterplayBreak === true`).toBe(true);
        expect(s.sim.turret.heat, `${tc.label}: vented at least -${tc.expectedCool} heat`).toBeLessThanOrEqual(
          40 - tc.expectedCool + 0.01,
        );

        // Reticle eye-line wing-chevron state
        expect(s.reticleCounterplayBreakKind, `${tc.label}: armed Kind 2 (Crystalline Cyan)`).toBe(2);
        expect(s.reticleCounterplayBreakMs, `${tc.label}: burst 220ms`).toBeCloseTo(220, 2);
        expect(s.reticleCounterplayBreakVisualActive, `${tc.label}: visual active`).toBe(true);
        expect(s.reticleCounterplayBreakCooldownMs, `${tc.label}: refractory pinned at 340ms`).toBeCloseTo(340, 2);

        // ZERO double-playback & zero punitive scorch blast
        expect(deflectSpy, `${tc.label}: playBossHeatFlareDeflect called exactly once`).toHaveBeenCalledTimes(1);
        expect(deflectSpy).toHaveBeenCalledWith();
        expect(abilitySpy, `${tc.label}: playBossAbility NOT called`).toHaveBeenCalledTimes(0);
        const passedToConsume = consumeAudioSpy.mock.calls.flatMap((c) => c[0] ?? []);
        expect(
          passedToConsume.some(
            (ev) => ev.type === 'boss_ability' && ev.abilityKind === 'heat_flare' && ev.phase === 'trigger',
          ),
          `${tc.label}: heat_flare trigger filtered out by suppressedBossAbilityAudioEventsScratch`,
        ).toBe(false);
        expect(engine.getTelemetry().playedCount - beforePlayed, `${tc.label}: exactly 1 audio voice played`).toBe(1);
        expect(engine.getTelemetry().throttledCount - beforeThrottled, `${tc.label}: 0 self-throttled voices`).toBe(0);
        const newOscs = ctx.oscs.slice(oscBefore);
        expect(newOscs).toHaveLength(3);
        expect(newOscs[0]!.type, `${tc.label}: bright triangle vent valve snap (not sawtooth scorch)`).toBe('triangle');
        expect(newOscs.some((o) => o.type === 'sawtooth'), `${tc.label}: zero sawtooth scorch`).toBe(false);
        const snapStartHz = newOscs[0]!.frequency.ops[0]?.value ?? 0;
        expect(snapStartHz).toBeGreaterThanOrEqual(2520 * 0.94);
        expect(snapStartHz).toBeLessThanOrEqual(2520 * 1.06);

        // WebGL fast path: 8 dark backing + 8 cyan fg tris, 0 strokePath / 0 fillPath / 0 arc
        s.fxGfx.clear();
        s.renderWorld(1);
        expect(s.fxGfx.strokePathCalls, `${tc.label}: 0 strokePath`).toBe(0);
        expect(s.fxGfx.fillPathCalls, `${tc.label}: 0 fillPath`).toBe(0);
        expect(s.fxGfx.arcCalls, `${tc.label}: 0 arc`).toBe(0);
        const wing = classifyWingChevronTris(s.fxGfx.triangles, s.lastReticleX, s.lastReticleY);
        expect(wing.backing, `${tc.label}: 8 backing tris`).toHaveLength(8);
        expect(wing.fg, `${tc.label}: 8 cyan fg tris`).toHaveLength(8);
        expect(wing.backing[0]!.alpha).toBeGreaterThanOrEqual(0.92);
        expect(wing.fg[0]!.color).toBe(0x6dccec);
      }

      // Canvas2D fallback parity check for heat_flare-armed Kind 2
      const origFillTriangle = s.fxGfx.fillTriangle;
      (s.fxGfx as unknown as { fillTriangle: unknown }).fillTriangle = undefined;
      s.fxGfx.recordTriangles = false;
      s.fxGfx.recordPaths = true;
      s.fxGfx.clear();
      s.renderWorld(1);
      expect(
        s.fxGfx.strokedPaths.some((p) => p.color === 0x090b10 && Math.abs(p.width - 3.2) < 1e-4 && p.points.length === 6),
        'Canvas2D fallback renders 6-vertex dark backing path',
      ).toBe(true);
      expect(
        s.fxGfx.strokedPaths.some((p) => p.color === 0x6dccec && Math.abs(p.width - 1.6) < 1e-4 && p.points.length === 6),
        'Canvas2D fallback renders 6-vertex cyan fg path',
      ).toBe(true);
      s.fxGfx.fillTriangle = origFillTriangle;
      s.fxGfx.recordPaths = false;
    } finally {
      scene.events.emit('shutdown');
      engine.dispose();
    }
  });

  it('2. strictly rejects punitive heat_flare, telegraph (even with counterplayBreak: true), undefined/false/non-boolean counterplayBreak, non-combat phases, armoryOpen, and same-batch run_end', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneProbe;
    const fixedDtMs = 1000 / TICK_RATE;

    try {
      // 2a. Live sim punitive heat_flare (recoil > 0 -> active firing -> counterplayBreak: false)
      s.sim = makeCombatSim('ridgebreaker', 9620);
      s.sim.tide = 5;
      s.sim.turret.shotsFired = 3;
      s.sim.turret.heat = 40;
      s.sim.turret.recoil = 0.85; // actively firing!
      s.sim.turret.fireCooldown = 0.4;
      s.sim.ashers = [makeHeatFlareBoss(962, 'tidebringer-ironspine', 2, 1)];
      s.aimX = TURRET_X;
      s.aimY = 360;
      s.fxGfx.recordTriangles = true;

      let nowMs = 2000;
      scene.update(nowMs, 1);
      nowMs += fixedDtMs;
      scene.update(nowMs, fixedDtMs);

      const sawPunitive = s.sim.lastEvents.some(
        (ev) =>
          ev.type === 'boss_ability' &&
          ev.abilityKind === 'heat_flare' &&
          ev.phase === 'trigger' &&
          ev.counterplayBreak === false,
      );
      expect(sawPunitive, '2a: live sim emitted punitive heat_flare counterplayBreak: false').toBe(true);
      expect(s.reticleCounterplayBreakKind).toBe(0);
      expect(s.reticleCounterplayBreakMs).toBe(0);
      expect(s.reticleCounterplayBreakVisualActive).toBe(false);
      s.fxGfx.clear();
      s.renderWorld(1);
      expect(classifyWingChevronTris(s.fxGfx.triangles, s.lastReticleX, s.lastReticleY).backing).toHaveLength(0);

      // 2b. Exhaustive synthetic negative & truthy non-boolean matrix
      const rejected: ReadonlyArray<{ label: string; ev: SimEvent }> = [
        { label: 'telegraph plain', ev: makeBossAbilityEv('heat_flare', 'telegraph', { value: 16 }) },
        { label: 'telegraph cb=true', ev: makeBossAbilityEv('heat_flare', 'telegraph', { value: 0, counterplayBreak: true }) },
        { label: 'trigger omitted cb v=16', ev: makeBossAbilityEv('heat_flare', 'trigger', { value: 16 }) },
        { label: 'trigger omitted cb v=0', ev: makeBossAbilityEv('heat_flare', 'trigger', { value: 0 }) },
        { label: 'trigger cb=undefined', ev: makeBossAbilityEv('heat_flare', 'trigger', { value: 0, counterplayBreak: undefined }) },
        { label: 'trigger cb=false v=16', ev: makeBossAbilityEv('heat_flare', 'trigger', { value: 16, counterplayBreak: false }) },
        { label: 'trigger cb=false v=0', ev: makeBossAbilityEv('heat_flare', 'trigger', { value: 0, counterplayBreak: false }) },
        {
          label: 'trigger cb=1 (truthy number)',
          ev: { ...makeBossAbilityEv('heat_flare', 'trigger', { value: 0 }), counterplayBreak: 1 } as unknown as SimEvent,
        },
        {
          label: 'trigger cb="true" (truthy string)',
          ev: { ...makeBossAbilityEv('heat_flare', 'trigger', { value: 0 }), counterplayBreak: 'true' } as unknown as SimEvent,
        },
        {
          label: 'trigger cb={} (truthy object)',
          ev: { ...makeBossAbilityEv('heat_flare', 'trigger', { value: 0 }), counterplayBreak: {} } as unknown as SimEvent,
        },
      ];

      for (const tc of rejected) {
        s.startNewRun(9621);
        s.sim = makeCombatSim('ridgebreaker', 9621);
        s.consumeSimEvents([tc.ev]);
        expect(s.reticleCounterplayBreakMs, `2b ${tc.label}: ms === 0`).toBe(0);
        expect(s.reticleCounterplayBreakKind, `2b ${tc.label}: kind === 0`).toBe(0);
        expect(s.reticleCounterplayBreakVisualActive, `2b ${tc.label}: visualActive === false`).toBe(false);
      }

      // 2c. Non-combat phases, armoryOpen, and same-batch run_end
      const validBreak = makeBossAbilityEv('heat_flare', 'trigger', { value: 0, counterplayBreak: true });
      for (const phase of ['intermission', 'upgrade', 'boss_intro', 'victory', 'defeat'] as const) {
        s.startNewRun(9622);
        s.sim = makeCombatSim('ridgebreaker', 9622);
        s.sim.phase = phase;
        s.consumeSimEvents([validBreak]);
        expect(s.reticleCounterplayBreakMs, `2c phase=${phase}: rejected`).toBe(0);
        expect(s.reticleCounterplayBreakKind).toBe(0);
      }
      s.startNewRun(9623);
      s.sim = makeCombatSim('ridgebreaker', 9623);
      s.armoryOpen = true;
      s.consumeSimEvents([validBreak]);
      expect(s.reticleCounterplayBreakMs, '2c armoryOpen: rejected').toBe(0);
      s.armoryOpen = false;

      s.startNewRun(9624);
      s.sim = makeCombatSim('ridgebreaker', 9624);
      s.consumeSimEvents([
        validBreak,
        { type: 'run_end', tick: 42, outcome: 'defeat', finalTide: 5, kills: 12, score: 100 },
      ]);
      expect(s.reticleCounterplayBreakMs, '2c run_end in batch: rejected').toBe(0);

      s.fxGfx.recordTriangles = false;
    } finally {
      scene.events.emit('shutdown');
    }
  });

  it('3. preserves Kind 1 (charge_interrupt Imperial Gold) priority over heat_flare Kind 2 (Crystalline Cyan) regardless of same-tick order, and deduplicates multiple Kind 2 events', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneProbe;

    try {
      const hfBreak = makeBossAbilityEv('heat_flare', 'trigger', { value: 0, counterplayBreak: true });
      const interrupt = makeBossAbilityEv('charge_interrupt', 'trigger', { value: 150 });
      const tetherBreak = makeBossAbilityEv('shield_tether', 'trigger', {
        kind: 'tidebringer-veilcaster',
        value: 0,
        counterplayBreak: true,
      });

      for (const [label, batch, expectedKind] of [
        ['heat_flare then charge_interrupt -> Gold (1)', [hfBreak, interrupt], 1],
        ['charge_interrupt then heat_flare -> Gold (1)', [interrupt, hfBreak], 1],
        ['heat_flare + tether + interrupt -> Gold (1)', [hfBreak, tetherBreak, interrupt], 1],
        ['heat_flare + shield_tether -> Cyan (2)', [hfBreak, tetherBreak], 2],
        ['dual heat_flare counterplayBreak -> Cyan (2)', [hfBreak, { ...hfBreak, targetId: 961 }], 2],
      ] as const) {
        s.startNewRun(9630);
        s.reticleCounterplayBreakCooldownMs = 0;
        s.sim = makeCombatSim('ridgebreaker', 9630);
        s.consumeSimEvents(batch);
        expect(s.reticleCounterplayBreakKind, label).toBe(expectedKind);
        expect(s.reticleCounterplayBreakMs, `${label}: 220ms`).toBeCloseTo(220, 2);
        expect(s.reticleCounterplayBreakCooldownMs, `${label}: 340ms`).toBeCloseTo(340, 2);
        expect(s.reticleCounterplayBreakVisualActive, `${label}: visualActive`).toBe(true);
      }
    } finally {
      scene.events.emit('shutdown');
    }
  });

  it('4. enforces 220ms burst, 340ms fail-closed anti-strobe refractory cooldown (strictStrobeDtMs NaN/Infinity/0/negative guard), <= 3 Hz sliding 1000ms window, and Armory toggle protection on heat_flare breaks', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneProbe;
    const fixedDtMs = 1000 / TICK_RATE;
    const hfBreak = makeBossAbilityEv('heat_flare', 'trigger', { value: 0, counterplayBreak: true });

    try {
      s.sim = makeCombatSim('ridgebreaker', 9640);
      s.aimX = TURRET_X;
      s.aimY = 360;
      s.fxGfx.recordTriangles = true;

      s.consumeSimEvents([hfBreak]);
      expect(s.reticleCounterplayBreakKind).toBe(2);
      expect(s.reticleCounterplayBreakMs).toBeCloseTo(220, 3);
      expect(s.reticleCounterplayBreakCooldownMs).toBeCloseTo(340, 3);

      // Step 220ms -> expires cleanly, refractory stays pinned at 340ms on exit frame
      s.updateVisualEffects(200, 200, 0, 200);
      expect(s.reticleCounterplayBreakMs).toBeCloseTo(20, 3);
      expect(s.reticleCounterplayBreakCooldownMs).toBeCloseTo(340, 3);
      s.updateVisualEffects(25, 25, 0, 25);
      expect(s.reticleCounterplayBreakMs).toBe(0);
      expect(s.reticleCounterplayBreakKind).toBe(0);
      expect(s.reticleCounterplayBreakVisualActive).toBe(false);
      expect(s.reticleCounterplayBreakCooldownMs).toBeCloseTo(340, 3);

      // Bad strictStrobeDtMs values MUST fail closed (0 decay, NO rawDtMs fallback!)
      for (const badDt of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 0, -32] as const) {
        s.updateVisualEffects(16, 16, 0, badDt);
        expect(s.reticleCounterplayBreakCooldownMs, `bad strobeDt=${String(badDt)}: 0 decay`).toBeCloseTo(340, 3);
      }

      // Blocked while 10ms refractory remains
      s.updateVisualEffects(330, 330, 0, 330);
      expect(s.reticleCounterplayBreakCooldownMs).toBeCloseTo(10, 3);
      s.consumeSimEvents([hfBreak]);
      expect(s.reticleCounterplayBreakMs, 'blocked while 10ms refractory remains').toBe(0);
      expect(s.reticleCounterplayBreakVisualActive).toBe(false);

      // Arms again once remaining 10ms clears
      s.updateVisualEffects(10, 10, 0, 10);
      expect(s.reticleCounterplayBreakCooldownMs).toBe(0);
      s.consumeSimEvents([hfBreak]);
      expect(s.reticleCounterplayBreakKind).toBe(2);
      expect(s.reticleCounterplayBreakMs).toBeCloseTo(220, 3);
      expect(s.reticleCounterplayBreakCooldownMs).toBeCloseTo(340, 3);

      // Armory open mid-burst clears visual immediately while preserving 340ms refractory
      s.openArmory(0);
      expect(s.reticleCounterplayBreakMs).toBe(0);
      expect(s.reticleCounterplayBreakVisualActive).toBe(false);
      expect(s.reticleCounterplayBreakCooldownMs).toBeCloseTo(340, 3);
      s.closeArmoryResumeRun(false);
      s.consumeSimEvents([hfBreak]);
      expect(s.reticleCounterplayBreakMs, 'blocked right after armory close').toBe(0);

      // Sliding 1000ms window <= 6 opposing transitions (<= 3 Hz) under relentless 16.67ms & 50ms spam
      for (const stepMs of [fixedDtMs, 50] as const) {
        s.startNewRun(9641);
        s.reticleCounterplayBreakCooldownMs = 0;
        s.sim = makeCombatSim('ridgebreaker', 9641);
        s.aimX = TURRET_X;
        s.aimY = 360;

        const transitions: number[] = [];
        let prevVisible = false;
        let lastOffMs = Number.NEGATIVE_INFINITY;
        let clockMs = 0;
        const steps = Math.ceil(2500 / stepMs);

        for (let i = 0; i <= steps; i += 1) {
          if (i > 0) {
            clockMs += stepMs;
            s.updateVisualEffects(stepMs, stepMs, 0, stepMs);
          }
          if (!prevVisible) {
            s.consumeSimEvents([
              i % 2 === 0 ? hfBreak : makeBossAbilityEv('charge_interrupt', 'trigger', { value: 120 }),
            ]);
          }
          s.fxGfx.clear();
          s.renderWorld(1);
          const vis = classifyWingChevronTris(s.fxGfx.triangles, s.lastReticleX, s.lastReticleY).backing.length > 0;
          if (!prevVisible && vis) {
            if (Number.isFinite(lastOffMs)) {
              expect(clockMs - lastOffMs).toBeGreaterThanOrEqual(340 - 1e-6);
            }
            transitions.push(clockMs);
          } else if (prevVisible && !vis) {
            transitions.push(clockMs);
            lastOffMs = clockMs;
          }
          prevVisible = vis;
        }
        expect(transitions.length).toBeGreaterThanOrEqual(6);
        for (let i = 0; i < transitions.length; i += 1) {
          const t0 = transitions[i]!;
          let count = 0;
          for (let j = i; j < transitions.length && transitions[j]! < t0 + 1000 - 1e-6; j += 1) {
            count += 1;
          }
          expect(count, `stepMs=${stepMs}: <= 6 transitions per 1000ms`).toBeLessThanOrEqual(6);
        }
      }

      s.fxGfx.recordTriangles = false;
    } finally {
      scene.events.emit('shutdown');
    }
  });

  it('5. meets 74-surface WCAG >= 6.578:1, |ΔL| <= 0.083, reduced-motion/low-flash calm hold, 0.000000 px² overlap against active reticle zones, and 0 leaked listeners on shutdown', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneProbe;
    const hfBreak = makeBossAbilityEv('heat_flare', 'trigger', { value: 0, counterplayBreak: true });

    try {
      s.sim = makeCombatSim('ridgebreaker', 9650);
      s.aimX = TURRET_X;
      s.aimY = 360;
      s.fxGfx.recordTriangles = true;

      s.consumeSimEvents([hfBreak]);
      expect(s.reticleCounterplayBreakKind).toBe(2);

      const surfaces = buildAll74Surfaces();
      const tiers = [
        { flashEnabled: false, flashIntensity: 0 },
        { flashEnabled: true, flashIntensity: 0 },
        { flashEnabled: true, flashIntensity: 0.01 },
        { flashEnabled: true, flashIntensity: 0.15 },
        { flashEnabled: true, flashIntensity: 0.25 },
        { flashEnabled: true, flashIntensity: 0.5 },
        { flashEnabled: true, flashIntensity: 0.75 },
        { flashEnabled: true, flashIntensity: 1.0 },
      ] as const;

      const sample = (remMs: number, tier: (typeof tiers)[number], rm = false) => {
        s.reticleCounterplayBreakMs = remMs;
        s.reticleCounterplayBreakVisualActive = true;
        s.prefersReducedMotion = rm;
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, ...tier, reducedMotion: rm };
        s.fxGfx.clear();
        s.renderWorld(1);
        const w = classifyWingChevronTris(s.fxGfx.triangles, s.lastReticleX, s.lastReticleY);
        expect(w.backing).toHaveLength(8);
        expect(w.fg).toHaveLength(8);
        const maxX = Math.max(...w.backing.flatMap((t) => [t.x0, t.x1, t.x2])) - s.lastReticleX;
        return { backAlpha: w.backing[0]!.alpha, color: w.fg[0]!.color, alpha: w.fg[0]!.alpha, maxX };
      };

      const peak = tiers.map((t) => sample(220, t));
      const tail = tiers.map((t) => sample(1, t));
      let minCr = Number.POSITIVE_INFINITY;
      let maxDl = 0;
      for (const surf of surfaces) {
        const backF = blendF(0x090b10, peak[0]!.backAlpha, surf.rgbF);
        const back8 = blend8(0x090b10, peak[0]!.backAlpha, surf.rgb8);
        const lBackF = rgbLum(backF);
        const lBack8 = rgbLum(back8);
        for (const samp of [...peak, ...tail]) {
          minCr = Math.min(
            minCr,
            contrastRatio(rgbLum(blendF(samp.color, samp.alpha, backF)), lBackF),
            contrastRatio(rgbLum(blend8(samp.color, samp.alpha, back8)), lBack8),
          );
        }
        const dlF = Math.abs(
          rgbLum(blendF(peak[7]!.color, peak[7]!.alpha, backF)) -
            rgbLum(blendF(peak[0]!.color, peak[0]!.alpha, backF)),
        );
        const dl8 = Math.abs(
          rgbLum(blend8(peak[7]!.color, peak[7]!.alpha, back8)) -
            rgbLum(blend8(peak[0]!.color, peak[0]!.alpha, back8)),
        );
        maxDl = Math.max(maxDl, dlF, dl8);
      }
      expect(minCr, '74-surface min CR >= 6.578:1').toBeGreaterThanOrEqual(6.578);
      expect(maxDl, '74-surface max |ΔL| <= 0.083').toBeLessThanOrEqual(0.083);

      // Reduced-motion calm static hold (0 pop, static off-color, static alpha 0.88)
      const rmStart = sample(220, tiers[7], true);
      const rmEnd = sample(1, tiers[7], true);
      expect(rmStart.color).toBe(0x62c2e4);
      expect(rmEnd.color).toBe(0x62c2e4);
      expect(rmStart.alpha).toBeCloseTo(0.88, 6);
      expect(rmEnd.alpha).toBeCloseTo(0.88, 6);
      expect(rmStart.maxX).toBeCloseTo(rmEnd.maxX, 5);

      // Simultaneous busy reticle overlap === 0.000000 px²
      s.prefersReducedMotion = false;
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0, reducedMotion: false };
      s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.92;
      s.sim.turret.inRedlineZone = true;
      s.sim.turret.recoil = 1;
      s.renderInterp.snap(s.sim);
      s.spaceKey!.isDown = true;
      s.manualCoolEngageMs = 160;
      s.overheatUnlockReticleMs = 180;
      s.reticleThrottleShiftDir = 1;
      s.reticleThrottleShiftMs = 160;
      s.reticleHitConfirmKind = 5;
      s.reticleHitConfirmTotalMs = 145;
      s.reticleHitConfirmMs = 145;
      s.reticleCounterplayBreakMs = 220;
      s.reticleCounterplayBreakVisualActive = true;
      s.fxGfx.clear();
      s.renderWorld(1);
      const wing = classifyWingChevronTris(s.fxGfx.triangles, s.lastReticleX, s.lastReticleY);
      const wingAll = [...wing.backing, ...wing.fg];
      const wingSet = new Set(wingAll);
      const otherTris = s.fxGfx.triangles.filter((t) => !wingSet.has(t));
      const barTris = s.fxGfx.rects
        .filter((r) => Math.hypot(r.x + r.w * 0.5 - s.lastReticleX, r.y + r.h * 0.5 - s.lastReticleY) <= 30)
        .flatMap(rectToTris);
      expect(wingAll).toHaveLength(16);
      expect(triPairGroupOverlapArea(wingAll, otherTris)).toBeLessThanOrEqual(1e-6);
      expect(triPairGroupOverlapArea(wingAll, barTris)).toBeLessThanOrEqual(1e-6);

      s.fxGfx.recordTriangles = false;
    } finally {
      scene.events.emit('shutdown');
    }

    let leakedCanvas = 0;
    for (const set of s.canvasListeners.values()) leakedCanvas += set.size;
    expect(leakedCanvas, '0 leaked canvas listeners after shutdown').toBe(0);
    expect(s.input.listenerCount(), '0 leaked input listeners after shutdown').toBe(0);
  });

  it('6. direct soundEngine.consumeSimEvents() routes heat_flare counterplayBreak === true to playBossHeatFlareDeflect() (bit-exact deflect audio, batch dedup, zero-GC scratch reuse) while preserving punitive scorch & telegraph SFX', () => {
    // 6a. Direct counterplayBreak === true across valid value = 0, -0, undefined -> playBossHeatFlareDeflect(), 0 playBossAbility
    for (const val of [0, -0, undefined] as const) {
      const ref = createAudioHarness(0x6a0660);
      const direct = createAudioHarness(0x6a0660);
      try {
        expect(ref.engine.playBossHeatFlareDeflect()).toBe(true);

        const deflectSpy = vi.spyOn(direct.engine, 'playBossHeatFlareDeflect');
        const bossSpy = vi.spyOn(direct.engine, 'playBossAbility');
        const ev: BossAbilityEventLike = {
          type: 'boss_ability',
          tick: 100,
          targetId: 901,
          kind: 'tidebringer-ironspine',
          abilityKind: 'heat_flare',
          phase: 'trigger',
          value: val,
          counterplayBreak: true,
        };
        direct.engine.consumeSimEvents([ev]);

        expect(deflectSpy, `val=${String(val)}: calls playBossHeatFlareDeflect() once`).toHaveBeenCalledTimes(1);
        expect(deflectSpy).toHaveBeenCalledWith();
        expect(bossSpy, `val=${String(val)}: does NOT call playBossAbility scorch blast`).toHaveBeenCalledTimes(0);

        // Bit-exact synthesis match vs direct playBossHeatFlareDeflect()
        expect(direct.ctx.oscs).toHaveLength(ref.ctx.oscs.length);
        expect(direct.ctx.oscs[0]!.type).toBe('triangle');
        expect(direct.ctx.oscs[0]!.frequency.ops).toEqual(ref.ctx.oscs[0]!.frequency.ops);
        expect(direct.ctx.bufs).toHaveLength(ref.ctx.bufs.length);
        expect(direct.ctx.filters.map((f) => ({ type: f.type, freq: f.frequency.ops, q: f.Q.ops }))).toEqual(
          ref.ctx.filters.map((f) => ({ type: f.type, freq: f.frequency.ops, q: f.Q.ops })),
        );
      } finally {
        ref.engine.dispose();
        direct.engine.dispose();
      }
    }

    // 6b. Same-batch deduplication: 2 heat_flare counterplayBreak === true -> playBossHeatFlareDeflect() called ONCE, 0 throttled
    {
      const h = createAudioHarness(0x6a0661);
      try {
        const deflectSpy = vi.spyOn(h.engine, 'playBossHeatFlareDeflect');
        const bossSpy = vi.spyOn(h.engine, 'playBossAbility');
        h.engine.consumeSimEvents([
          makeBossAbilityEv('heat_flare', 'trigger', { targetId: 1, value: 0, counterplayBreak: true }),
          makeBossAbilityEv('heat_flare', 'trigger', { targetId: 2, value: 0, counterplayBreak: true }),
        ]);
        expect(deflectSpy, 'batch dedup calls playBossHeatFlareDeflect() once').toHaveBeenCalledTimes(1);
        expect(deflectSpy).toHaveBeenCalledWith();
        expect(bossSpy).toHaveBeenCalledTimes(0);
        expect(h.engine.getTelemetry().playedCount).toBe(1);
        expect(h.engine.getTelemetry().throttledCount).toBe(0);
      } finally {
        h.engine.dispose();
      }
    }

    // 6c. Mixed batch: counterplayBreak === true + punitive counterplayBreak === false -> plays BOTH cues cleanly
    {
      const h = createAudioHarness(0x6a0662);
      try {
        const deflectSpy = vi.spyOn(h.engine, 'playBossHeatFlareDeflect');
        const bossSpy = vi.spyOn(h.engine, 'playBossAbility');
        h.engine.consumeSimEvents([
          makeBossAbilityEv('heat_flare', 'trigger', { targetId: 1, value: 0, counterplayBreak: true }),
          makeBossAbilityEv('heat_flare', 'trigger', { targetId: 2, value: 16, counterplayBreak: false }),
        ]);
        expect(deflectSpy).toHaveBeenCalledTimes(1);
        expect(deflectSpy).toHaveBeenCalledWith();
        expect(bossSpy).toHaveBeenCalledTimes(1);
        expect(bossSpy).toHaveBeenCalledWith('heat_flare', 'trigger', 16);
        expect(h.ctx.oscs.map((o) => o.type).sort()).toEqual(['sawtooth', 'sine', 'sine', 'triangle']);
      } finally {
        h.engine.dispose();
      }
    }

    // 6d. Negative controls: punitive trigger (false / undefined / non-boolean) & telegraph (with or without cb=true) keep exact playBossAbility behavior
    const negativeCases: ReadonlyArray<{
      label: string;
      ev: SoundEngineEvent;
      expectedPhase: 'telegraph' | 'trigger';
      expectedOscType: OscillatorType;
      expectedStartHz: number;
    }> = [
      {
        label: 'trigger cb=false',
        ev: makeBossAbilityEv('heat_flare', 'trigger', { value: 16, counterplayBreak: false }),
        expectedPhase: 'trigger',
        expectedOscType: 'sawtooth',
        expectedStartHz: 420,
      },
      {
        label: 'trigger cb omitted',
        ev: makeBossAbilityEv('heat_flare', 'trigger', { value: 16 }),
        expectedPhase: 'trigger',
        expectedOscType: 'sawtooth',
        expectedStartHz: 420,
      },
      {
        label: 'trigger cb=1 (truthy number)',
        ev: { ...makeBossAbilityEv('heat_flare', 'trigger', { value: 16 }), counterplayBreak: 1 } as unknown as SoundEngineEvent,
        expectedPhase: 'trigger',
        expectedOscType: 'sawtooth',
        expectedStartHz: 420,
      },
      {
        label: 'trigger cb="true" (truthy string)',
        ev: { ...makeBossAbilityEv('heat_flare', 'trigger', { value: 16 }), counterplayBreak: 'true' } as unknown as SoundEngineEvent,
        expectedPhase: 'trigger',
        expectedOscType: 'sawtooth',
        expectedStartHz: 420,
      },
      {
        label: 'telegraph plain',
        ev: makeBossAbilityEv('heat_flare', 'telegraph', { value: 16 }),
        expectedPhase: 'telegraph',
        expectedOscType: 'sine',
        expectedStartHz: 280,
      },
      {
        label: 'telegraph cb=true',
        ev: makeBossAbilityEv('heat_flare', 'telegraph', { value: 16, counterplayBreak: true }),
        expectedPhase: 'telegraph',
        expectedOscType: 'sine',
        expectedStartHz: 280,
      },
    ];

    for (const tc of negativeCases) {
      const h = createAudioHarness(0x6a0663);
      try {
        const deflectSpy = vi.spyOn(h.engine, 'playBossHeatFlareDeflect');
        const ventSpy = vi.spyOn(h.engine, 'playHeatVent');
        const bossSpy = vi.spyOn(h.engine, 'playBossAbility');
        h.engine.consumeSimEvents([tc.ev]);
        expect(deflectSpy, `${tc.label}: 0 playBossHeatFlareDeflect`).toHaveBeenCalledTimes(0);
        expect(ventSpy, `${tc.label}: 0 playHeatVent`).toHaveBeenCalledTimes(0);
        expect(bossSpy, `${tc.label}: 1 playBossAbility`).toHaveBeenCalledTimes(1);
        expect(bossSpy).toHaveBeenCalledWith('heat_flare', tc.expectedPhase, 16);
        expect(h.ctx.oscs[0]!.type, `${tc.label}: osc type`).toBe(tc.expectedOscType);
        expect(h.ctx.oscs[0]!.frequency.ops[0]?.value, `${tc.label}: start Hz`).toBeCloseTo(tc.expectedStartHz, 1);
      } finally {
        h.engine.dispose();
      }
    }

    // 6e. Zero-GC pooled scratch reference identity across repeated consumeSimEvents calls & zero cross-call residue
    {
      const h = createAudioHarness(0x6a0664);
      try {
        const engineInternal = h.engine as unknown as {
          renderVoice: (tones: readonly unknown[], noises: readonly unknown[], slot: unknown) => boolean;
        };
        const renderSpy = vi.spyOn(engineInternal, 'renderVoice');
        const batch: readonly SoundEngineEvent[] = [
          makeBossAbilityEv('heat_flare', 'trigger', { value: 0, counterplayBreak: true }),
        ];

        h.engine.consumeSimEvents(batch);
        h.ctx.currentTime += BOSS_HEAT_FLARE_DEFLECT_THROTTLE_MS / 1000 + 0.05;
        h.engine.consumeSimEvents(batch);

        expect(renderSpy).toHaveBeenCalledTimes(2);
        const [tones1, noises1] = renderSpy.mock.calls[0]!;
        const [tones2, noises2] = renderSpy.mock.calls[1]!;
        expect(tones1, 'reuses exact pooled tonesViews[3] reference').toBe(tones2);
        expect(noises1, 'reuses exact pooled noisesViews[1] reference').toBe(noises2);
        expect(tones1[0], 'reuses exact pooled tone scratch element').toBe(tones2[0]);
        expect(noises1[0], 'reuses exact pooled noise scratch element').toBe(noises2[0]);

        // Subsequent heat_flare telegraph has zero filter/noise residue
        const oscBefore = h.ctx.oscs.length;
        const bufBefore = h.ctx.bufs.length;
        h.engine.consumeSimEvents([makeBossAbilityEv('heat_flare', 'telegraph', { value: 16 })]);
        expect(h.ctx.oscs.length - oscBefore).toBe(1);
        expect(h.ctx.bufs.length - bufBefore).toBe(0);
        expect(h.ctx.oscs[oscBefore]!.type).toBe('sine');
      } finally {
        h.engine.dispose();
      }
    }
  });
});
