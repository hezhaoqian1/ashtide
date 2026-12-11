import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProceduralSoundEngine } from '../src/audio/soundEngine.ts';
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
import {
  ACID_SPIT_TRAVEL_MS,
  BULWARK_AURA_PULSE_HZ,
  DEFAULT_ACCESSIBILITY,
  computeBossVisualRadius,
  computeBossWalkInRenderY,
  createBulwarkAuraToneScratch,
  fillBulwarkAuraVisualTone,
  type AccessibilitySettings,
  type BulwarkAuraTone,
  type DamageNumberPool,
  type GraphicsLike,
  type HitFlashController,
  type KillClusterOutput,
} from '../src/render/index.ts';
import {
  DEFENSE_LINE_Y,
  TURRET_X,
  type Asher,
  type SimEvent,
  type SimState,
} from '../src/sim/index.ts';

// ---------------------------------------------------------------------------
// WCAG 1.4.11 & 2.3.1 Exact Multi-Layer Float & 8-Bit Compositing Helpers
// ---------------------------------------------------------------------------

const MAX_THROTTLED_DELTA_L = 0.09;
const SURFACE_HAZARD_STRIPE = 0xbc8025;
const SPIT_IMPACT_ONSET_MS = ACID_SPIT_TRAVEL_MS * 0.9; // 171ms

const ALL_ROAD_SURFACES = [
  { label: '#181c23', hex: 0x181c23 },
  { label: '#1e2027', hex: 0x1e2027 },
  { label: '#25282f', hex: 0x25282f },
  { label: '#2f343e', hex: 0x2f343e },
  { label: '#333845', hex: 0x333845 },
  { label: '#464b56', hex: 0x464b56 },
  { label: '#4e5460', hex: 0x4e5460 },
] as const;

type RgbTuple = readonly [number, number, number];

function unpackHex(hex: number): RgbTuple {
  return [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
}

function srgbToLinear(c: number): number {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function rgbLum(rgb: RgbTuple): number {
  return (
    0.2126 * srgbToLinear(rgb[0]) +
    0.7152 * srgbToLinear(rgb[1]) +
    0.0722 * srgbToLinear(rgb[2])
  );
}

function blendFloat(fg: RgbTuple, alpha: number, bg: RgbTuple): RgbTuple {
  const a = Math.max(0, Math.min(1, alpha));
  return [
    fg[0] * a + bg[0] * (1 - a),
    fg[1] * a + bg[1] * (1 - a),
    fg[2] * a + bg[2] * (1 - a),
  ];
}

function blend8Bit(fg: RgbTuple, alpha: number, bg: RgbTuple): RgbTuple {
  const a = Math.max(0, Math.min(1, alpha));
  return [
    Math.round(fg[0] * a + bg[0] * (1 - a)),
    Math.round(fg[1] * a + bg[1] * (1 - a)),
    Math.round(fg[2] * a + bg[2] * (1 - a)),
  ];
}

function resolveAuraBg(
  baseHex: number,
  aura: BulwarkAuraTone,
  layers: 0 | 1 | 2,
): { readonly f: RgbTuple; readonly b8: RgbTuple } {
  const fill = unpackHex(aura.fillColor);
  let f = unpackHex(baseHex);
  let b8 = unpackHex(baseHex);
  for (let i = 0; i < layers; i += 1) {
    f = blendFloat(fill, aura.fillAlpha, f);
    b8 = blend8Bit(fill, aura.fillAlpha, b8);
  }
  return { f, b8 };
}

interface BgSurface {
  readonly label: string;
  readonly f: RgbTuple;
  readonly b8: RgbTuple;
}

function buildAllAuditBackgrounds(): BgSurface[] {
  const out: BgSurface[] = [];
  const auraOff = fillBulwarkAuraVisualTone(createBulwarkAuraToneScratch(), false, 0, 0);
  const auraOnPeak = fillBulwarkAuraVisualTone(
    createBulwarkAuraToneScratch(),
    true,
    1.0,
    (1000 / BULWARK_AURA_PULSE_HZ) * 0.25,
  );
  for (const surf of ALL_ROAD_SURFACES) {
    out.push({ label: surf.label, f: unpackHex(surf.hex), b8: unpackHex(surf.hex) });
    for (const layers of [1, 2] as const) {
      const bgOff = resolveAuraBg(surf.hex, auraOff, layers);
      out.push({ label: `${surf.label}+${layers}x-OFF`, f: bgOff.f, b8: bgOff.b8 });
      const bgPeak = resolveAuraBg(surf.hex, auraOnPeak, layers);
      out.push({ label: `${surf.label}+${layers}x-ON-peak`, f: bgPeak.f, b8: bgPeak.b8 });
    }
  }
  out.push({
    label: '#bc8025',
    f: unpackHex(SURFACE_HAZARD_STRIPE),
    b8: unpackHex(SURFACE_HAZARD_STRIPE),
  });
  return out;
}

// ---------------------------------------------------------------------------
// Recording WebGL Graphics Spy & Exact Multi-Layer Raster Audit
// ---------------------------------------------------------------------------

interface RecordedTri {
  readonly order: number;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly color: number;
  readonly alpha: number;
}

function pointInTri(px: number, py: number, t: RecordedTri): boolean {
  const d1 = (px - t.x1) * (t.y0 - t.y1) - (t.x0 - t.x1) * (py - t.y1);
  const d2 = (px - t.x2) * (t.y1 - t.y2) - (t.x1 - t.x2) * (py - t.y2);
  const d3 = (px - t.x0) * (t.y2 - t.y0) - (t.x2 - t.x0) * (py - t.y0);
  const hasNeg = d1 < -1e-9 || d2 < -1e-9 || d3 < -1e-9;
  const hasPos = d1 > 1e-9 || d2 > 1e-9 || d3 > 1e-9;
  return !(hasNeg && hasPos);
}

function measureMaxRasterDeltaL(
  tris: readonly RecordedTri[],
  bgs: readonly BgSurface[],
  step = 0.5,
  region?: { readonly minX: number; readonly maxX: number; readonly minY: number; readonly maxY: number },
): {
  readonly maxFloat: number;
  readonly max8Bit: number;
  readonly maxLayers: number;
  readonly worstLabel: string;
} {
  if (tris.length === 0) {
    return { maxFloat: 0, max8Bit: 0, maxLayers: 0, worstLabel: 'none' };
  }
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  if (region !== undefined) {
    minX = region.minX;
    maxX = region.maxX;
    minY = region.minY;
    maxY = region.maxY;
  } else {
    for (let i = 0; i < tris.length; i += 1) {
      const t = tris[i]!;
      minX = Math.min(minX, t.x0, t.x1, t.x2);
      maxX = Math.max(maxX, t.x0, t.x1, t.x2);
      minY = Math.min(minY, t.y0, t.y1, t.y2);
      maxY = Math.max(maxY, t.y0, t.y1, t.y2);
    }
  }

  let maxFloat = 0;
  let max8Bit = 0;
  let maxLayers = 0;
  let worstLabel = '';
  const hits: RecordedTri[] = [];

  for (let y = minY + 0.13; y <= maxY; y += step) {
    for (let x = minX + 0.17; x <= maxX; x += step) {
      hits.length = 0;
      for (let i = 0; i < tris.length; i += 1) {
        if (pointInTri(x, y, tris[i]!)) {
          hits.push(tris[i]!);
        }
      }
      if (hits.length === 0) {
        continue;
      }
      if (hits.length > maxLayers) {
        maxLayers = hits.length;
      }
      for (let b = 0; b < bgs.length; b += 1) {
        const bg = bgs[b]!;
        let cf = bg.f;
        let c8 = bg.b8;
        for (let h = 0; h < hits.length; h += 1) {
          const fg = unpackHex(hits[h]!.color);
          cf = blendFloat(fg, hits[h]!.alpha, cf);
          c8 = blend8Bit(fg, hits[h]!.alpha, c8);
        }
        const dF = Math.abs(rgbLum(cf) - rgbLum(bg.f));
        const d8 = Math.abs(rgbLum(c8) - rgbLum(bg.b8));
        if (dF > maxFloat) {
          maxFloat = dF;
          worstLabel = `(${x.toFixed(1)},${y.toFixed(1)}) ${bg.label} layers=${hits.length}`;
        }
        if (d8 > max8Bit) {
          max8Bit = d8;
        }
      }
    }
  }

  return { maxFloat, max8Bit, maxLayers, worstLabel };
}

class R41RecordingGraphics implements GraphicsLike {
  public fillColor = 0xffffff;
  public fillAlpha = 1;
  public lineWidth = 1;
  public lineColor = 0xffffff;
  public lineAlpha = 1;
  public opSeq = 0;
  public triangles: RecordedTri[] = [];
  public strokePathCalls = 0;
  public fillPathCalls = 0;

  public clear(): this {
    this.opSeq = 0;
    this.triangles.length = 0;
    this.strokePathCalls = 0;
    this.fillPathCalls = 0;
    return this;
  }
  public setDepth(): this { return this; }
  public setScrollFactor(): this { return this; }
  public fillStyle(color: number, alpha = 1): this {
    this.fillColor = color;
    this.fillAlpha = alpha;
    return this;
  }
  public lineStyle(width: number, color: number, alpha = 1): this {
    this.lineWidth = width;
    this.lineColor = color;
    this.lineAlpha = alpha;
    return this;
  }
  public fillRect(): this { return this; }
  public strokeRect(): this { return this; }
  public fillTriangle(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ): this {
    this.triangles.push({
      order: this.opSeq++,
      x0,
      y0,
      x1,
      y1,
      x2,
      y2,
      color: this.fillColor,
      alpha: this.fillAlpha,
    });
    return this;
  }
  public beginPath(): this { return this; }
  public moveTo(): this { return this; }
  public lineTo(): this { return this; }
  public closePath(): this { return this; }
  public fillPath(): this {
    this.fillPathCalls += 1;
    return this;
  }
  public strokePath(): this {
    this.strokePathCalls += 1;
    return this;
  }
  public generateTexture(): this { return this; }
  public destroy(): void {}
}

// ---------------------------------------------------------------------------
// Minimal Live AudioContext Mock for SoundEngine Live Synthesis Verification
// ---------------------------------------------------------------------------

class SpyAudioParam implements AudioParamLike {
  value: number;
  constructor(initial: number) {
    this.value = initial;
  }
  setValueAtTime(v: number): void { this.value = v; }
  linearRampToValueAtTime(v: number): void { this.value = v; }
  exponentialRampToValueAtTime(v: number): void { this.value = v; }
  cancelScheduledValues(): void {}
}

class SpyAudioNode implements AudioNodeLike {
  connect(dest: AudioNodeLike): AudioNodeLike { return dest; }
  disconnect(): void {}
}

class SpyGainNode extends SpyAudioNode implements GainNodeLike {
  readonly gain = new SpyAudioParam(1);
}

class SpyBiquadFilterNode extends SpyAudioNode implements BiquadFilterNodeLike {
  type: BiquadFilterType = 'lowpass';
  readonly frequency = new SpyAudioParam(350);
  readonly Q = new SpyAudioParam(1);
}

class SpyCompressorNode extends SpyAudioNode implements DynamicsCompressorNodeLike {
  readonly threshold = new SpyAudioParam(-24);
  readonly knee = new SpyAudioParam(30);
  readonly ratio = new SpyAudioParam(12);
  readonly attack = new SpyAudioParam(0.003);
  readonly release = new SpyAudioParam(0.25);
}

class SpyAudioBuffer implements AudioBufferLike {
  readonly length: number;
  readonly sampleRate: number;
  private readonly data: Float32Array;
  constructor(length: number, sampleRate: number) {
    this.length = length;
    this.sampleRate = sampleRate;
    this.data = new Float32Array(length);
  }
  getChannelData(): Float32Array { return this.data; }
}

class SpyOscillatorNode extends SpyAudioNode implements OscillatorNodeLike {
  type: OscillatorType = 'sine';
  readonly frequency = new SpyAudioParam(440);
  onended: (() => unknown) | null = null;
  start(): void {}
  stop(): void {}
  triggerEnded(): void {
    const fn = this.onended;
    this.onended = null;
    if (fn) fn();
  }
}

class SpyBufferSourceNode extends SpyAudioNode implements AudioBufferSourceNodeLike {
  buffer: AudioBufferLike | null = null;
  loop = false;
  onended: (() => unknown) | null = null;
  start(): void {}
  stop(): void {}
  triggerEnded(): void {
    const fn = this.onended;
    this.onended = null;
    if (fn) fn();
  }
}

class SpyAudioContext implements AudioContextLike {
  state: AudioContextStateLike = 'running';
  currentTime = 1.0;
  readonly sampleRate = 44100;
  readonly destination = new SpyAudioNode();
  private readonly sources: Array<{ triggerEnded: () => void }> = [];

  resume(): Promise<void> {
    this.state = 'running';
    return Promise.resolve();
  }
  close(): Promise<void> {
    this.state = 'closed';
    return Promise.resolve();
  }
  createOscillator(): OscillatorNodeLike {
    const o = new SpyOscillatorNode();
    this.sources.push(o);
    return o;
  }
  createGain(): GainNodeLike { return new SpyGainNode(); }
  createBiquadFilter(): BiquadFilterNodeLike { return new SpyBiquadFilterNode(); }
  createBuffer(_ch: number, len: number, sr: number): AudioBufferLike {
    return new SpyAudioBuffer(len, sr);
  }
  createBufferSource(): AudioBufferSourceNodeLike {
    const b = new SpyBufferSourceNode();
    this.sources.push(b);
    return b;
  }
  createDynamicsCompressor(): DynamicsCompressorNodeLike { return new SpyCompressorNode(); }
  triggerAllEnded(): void {
    for (let i = 0; i < this.sources.length; i += 1) {
      this.sources[i]!.triggerEnded();
    }
    this.sources.length = 0;
  }
}

// ---------------------------------------------------------------------------
// Headless Phaser Scene Harness
// ---------------------------------------------------------------------------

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
  }

  class StubText {
    public text: string;
    public visible = true;
    public depth = 0;
    public width = 64;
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
    public setStroke(): this { return this; }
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
    public readonly scale = { width: 540, height: 960, on: () => {}, off: () => {} };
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
    public readonly textures = { exists: () => false, addCanvas: () => null, remove: () => {} };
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

interface ParticleSlot {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: number;
  alpha: number;
  elapsedMs: number;
  lifeMs: number;
  kind: 'spark' | 'shard' | 'steam';
  bright?: boolean;
}

interface ChainSweepSlot {
  active: boolean;
  tier: 'sweep' | 'collapse';
  x: number;
  y: number;
  spanRadius: number;
  ringAlpha: number;
  bright: boolean;
  pointCount: number;
  xs: number[];
  ys: number[];
  elapsedMs: number;
  lifeMs: number;
}

interface R41SceneAccess {
  sim: SimState;
  worldGfx: R41RecordingGraphics;
  fxGfx: R41RecordingGraphics;
  hudGfx: R41RecordingGraphics;
  accessibility: AccessibilitySettings;
  soundEngine: ProceduralSoundEngine;
  hitFlashController: HitFlashController;
  damageNumberPool: DamageNumberPool;
  particles: ParticleSlot[];
  impactRings: Array<{ active: boolean; bright?: boolean }>;
  chainSweeps: ChainSweepSlot[];
  chainSweepBrightCooldownMs: number;
  sparkBrightCooldownMs: number;
  aegisDischargeFlashMs: number;
  aegisDischargeBrightCooldownMs: number;
  aegisDischargeFlashBright: boolean;
  muzzleFlash: { remainingMs: number };
  bannerTimerMs: number;
  bannerLabel: { setVisible: (v: boolean) => void };
  onboardingHintMs: number;
  onboardingHintLabel: { setVisible: (v: boolean) => void };
  onboardingFlow: { syncExternalProgress: (p: { completed: boolean }) => boolean };
  aimX: number;
  aimY: number;
  hordeSpecialFx: {
    reset: () => void;
    update: (dtMs: number, a11y: AccessibilitySettings) => void;
    triggerSpitterAttack: (
      sx: number,
      sy: number,
      tx: number,
      ty: number,
      a11y: AccessibilitySettings,
      variant?: 'acid' | 'heat',
    ) => void;
    triggerSplitterRupture: (
      x: number,
      y: number,
      radius: number,
      a11y: AccessibilitySettings,
      splitCount?: number,
    ) => void;
    triggerVolatileDetonation: (
      x: number,
      y: number,
      radius: number,
      a11y: AccessibilitySettings,
      heatAdded?: number,
    ) => void;
    triggerEnrageIgnition: (
      x: number,
      y: number,
      radius: number,
      a11y: AccessibilitySettings,
    ) => void;
    getActiveSpitsView: () => ReadonlyArray<{ bright: boolean; trailAlpha: number; muzzleAlpha: number; impactAlpha: number }>;
    getActiveSplitsView: () => ReadonlyArray<{ bright: boolean; alpha: number }>;
    getActiveVolatileDetonationsView: () => ReadonlyArray<{ bright: boolean; alpha: number }>;
    getActiveEnrageIgnitionsView: () => ReadonlyArray<{ bright: boolean; alpha: number }>;
  };
  ashlingAuraCollapsePool: {
    isActive: () => boolean;
    reset: () => void;
  };
  renderInterp: { snap: (sim: SimState) => void };
  capturePreStepAsherSnapshots: () => void;
  consumeSimEvents: (events: readonly SimEvent[]) => boolean;
  dispatchKillClusters: (
    clusters: readonly KillClusterOutput[],
    flashVisible: boolean,
    suppressShake: boolean,
    coalesceIntoTick?: boolean,
  ) => void;
  emitHitSparks: (
    x: number,
    y: number,
    angle: number,
    isCrit: boolean,
    flashVisible: boolean,
    isRedline?: boolean,
    isLawCounter?: boolean,
    tick?: number,
  ) => void;
  emitShieldPierceBlockSparks: (
    x: number,
    y: number,
    angle: number,
    flashVisible: boolean,
    tick?: number,
  ) => void;
  emitBarrierDeflectFeedback: (
    hitX: number,
    defenseLineY: number,
    flashVisible: boolean,
    tick?: number,
  ) => void;
  drawAsher: (
    g: R41RecordingGraphics,
    asher: Asher,
    renderX?: number,
    renderY?: number,
    activeCount?: number,
    lodTier?: 'elite' | 'standard' | 'swarm_lod',
    skipGroundAura?: boolean,
  ) => void;
  drawHordeSpecialFx: (fx: R41RecordingGraphics, flashVisible: boolean) => void;
  drawTurret: (
    g: R41RecordingGraphics,
    fx: R41RecordingGraphics,
    renderAngle: number,
    renderRecoil: number,
  ) => void;
  renderWorld: (alpha?: number) => void;
  resetTransientWorldFxPools: () => void;
  enterUpgradePhase: () => void;
  freezeEndPhaseVisuals: (phase: 'victory' | 'defeat') => void;
  startNewRun: (seed?: number) => void;
  events: { emit: (ev: string, ...args: unknown[]) => void };
}

function createHarness(): {
  readonly scene: AshtideScene;
  readonly s: R41SceneAccess;
  readonly worldGfx: R41RecordingGraphics;
  readonly fxGfx: R41RecordingGraphics;
} {
  const scene = new AshtideScene();
  scene.create();
  const s = scene as unknown as R41SceneAccess;
  const worldGfx = new R41RecordingGraphics();
  const fxGfx = new R41RecordingGraphics();
  const hudGfx = new R41RecordingGraphics();
  s.worldGfx = worldGfx;
  s.fxGfx = fxGfx;
  s.hudGfx = hudGfx;
  s.sim.phase = 'combat';
  s.sim.ashers = [];
  s.sim.projectiles = [];
  s.sim.deployables = [];
  s.sim.burnZones = [];
  s.bannerTimerMs = 0;
  s.bannerLabel.setVisible(false);
  s.onboardingHintMs = 0;
  s.onboardingHintLabel.setVisible(false);
  s.onboardingFlow.syncExternalProgress({ completed: true });
  s.muzzleFlash.remainingMs = 0;
  s.aegisDischargeFlashMs = 0;
  s.aegisDischargeBrightCooldownMs = 0;
  s.aegisDischargeFlashBright = false;
  s.aimX = TURRET_X;
  s.aimY = 760;
  s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
  s.renderInterp.snap(s.sim);
  return { scene, s, worldGfx, fxGfx };
}

function makeAsher(overrides: Partial<Asher> = {}): Asher {
  return {
    id: 4101,
    kind: 'ash-dragger',
    name: '灰爬行者',
    archetype: 'crawler',
    x: 270,
    y: 360,
    vx: 0,
    vy: 24,
    radius: 16,
    hp: 100,
    maxHp: 100,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0.25,
    speed: 36,
    contactDamage: 8,
    reward: 8,
    isBoss: false,
    formIndex: 0,
    hitFlashMs: 0,
    enraged: false,
    ...overrides,
  };
}

function makeBossCluster(tier: 'sweep' | 'collapse', x = 270, y = 360): KillClusterOutput {
  return {
    tier,
    count: tier === 'collapse' ? 5 : 3,
    x,
    y,
    spanRadius: tier === 'collapse' ? 68 : 52,
    angle: -Math.PI / 2,
    hasCrit: tier === 'collapse',
    isBoss: true,
    particleBudget: 6,
    ringCount: 1,
    ringRadius: 72,
    ringAlpha: tier === 'collapse' ? 0.56 : 0.46,
    colorHex: tier === 'collapse' ? 0xf59e0b : 0xfbbf24,
    shakePower: 0,
    calloutText: null,
    chainPointCount: 3,
    chainPointsX: [x - 36, x, x, 0, 0, 0],
    chainPointsY: [y - 24, y - 24, y + 12, 0, 0, 0],
  };
}

describe('R41-D1 Closure: AshtideScene P0 Strobe & Live Wiring Audit (6 Groups)', () => {
  const allAuditBgs = buildAllAuditBackgrounds();

  beforeEach(() => {
    vi.restoreAllMocks();
    const storage = new Map<string, string>();
    vi.stubGlobal('window', {
      devicePixelRatio: 1,
      location: { search: '' },
      localStorage: {
        getItem: (k: string) => storage.get(k) ?? null,
        setItem: (k: string, v: string) => { storage.set(k, v); },
        removeItem: (k: string) => { storage.delete(k); },
      },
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

  // -------------------------------------------------------------------------
  // 1. [R45-J2 Part B · P0] HitFlash suppressedStrobe dark-backing omission
  // -------------------------------------------------------------------------
  it('1. [R45-J2 Part B · P0] omits 0x0d1015 dark backing strokes when controlledFlash.suppressedStrobe===true in BOTH swarm_lod and standard drawAsher while keeping unthrottled dark-backed cues intact and combined |ΔL| < 0.09', () => {
    const { s, worldGfx } = createHarness();

    const targets: ReadonlyArray<{
      readonly label: string;
      readonly asher: Asher;
      readonly lod: 'swarm_lod' | 'standard';
      readonly activeCount: number;
    }> = [
      {
        label: 'swarm_lod-ash-dragger-r12',
        asher: makeAsher({ id: 4110, kind: 'ash-dragger', archetype: 'crawler', radius: 12 }),
        lod: 'swarm_lod',
        activeCount: 90,
      },
      {
        label: 'standard-flare-skitter-r11',
        asher: makeAsher({ id: 4111, kind: 'flare-skitter', archetype: 'sprinter', radius: 11 }),
        lod: 'standard',
        activeCount: 1,
      },
      {
        label: 'standard-ash-dragger-r12',
        asher: makeAsher({ id: 4112, kind: 'ash-dragger', archetype: 'crawler', radius: 12 }),
        lod: 'standard',
        activeCount: 1,
      },
      {
        label: 'standard-scorch-hexer-r14',
        asher: makeAsher({ id: 4113, kind: 'scorch-hexer', archetype: 'spitter', radius: 14 }),
        lod: 'standard',
        activeCount: 1,
      },
      {
        label: 'standard-slag-aegis-r20',
        asher: makeAsher({
          id: 4114,
          kind: 'slag-aegis',
          archetype: 'armored',
          radius: 20,
          shield: 120,
          maxShield: 120,
          hardness: 0.85,
        }),
        lod: 'standard',
        activeCount: 1,
      },
    ];

    for (const tc of targets) {
      // Capture baseline triangles with NO hit flash active
      s.hitFlashController.reset();
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };
      worldGfx.clear();
      s.drawAsher(worldGfx, tc.asher, 270, 360, tc.activeCount, tc.lod, true);
      const baselineCount = worldGfx.triangles.length;

      // 1A. First unthrottled hit (suppressedStrobe === false) in Flash-OFF -> MUST draw 0x0d1015 dark backing (+ shrinking hit ring on standard)
      const key = String(tc.asher.id);
      s.hitFlashController.trigger(key, tc.asher.hardness, tc.asher.shield > 0);
      expect(s.hitFlashController.getFlashState(key, s.accessibility).suppressedStrobe).toBe(false);
      worldGfx.clear();
      s.drawAsher(worldGfx, tc.asher, 270, 360, tc.activeCount, tc.lod, true);
      expect(worldGfx.strokePathCalls).toBe(0);
      const unthrottledDelta = worldGfx.triangles.slice(baselineCount);
      const unthrottledDark = unthrottledDelta.filter((t) => t.color === 0x0d1015);
      expect(
        unthrottledDark.length,
        `${tc.label} unthrottled hit preserves 0x0d1015 dark-backing strokes`,
      ).toBeGreaterThanOrEqual(10);
      const unthrottledCueColor = tc.asher.hardness >= 0.7 || tc.asher.shield > 0 ? 0x9fd4e8 : 0xe6e8ec;
      const unthrottledCueTris = unthrottledDelta.filter((t) => t.color === unthrottledCueColor);

      // 1B. Rapid repeat (< 340ms) -> suppressedStrobe === true -> ZERO 0x0d1015 dark backing & single outer contour (no shrinking hit ring overlap) in BOTH Flash-OFF and Flash-ON!
      s.hitFlashController.update(120);
      s.hitFlashController.trigger(key, tc.asher.hardness, tc.asher.shield > 0);
      for (const flashEnabled of [false, true]) {
        s.accessibility = {
          ...DEFAULT_ACCESSIBILITY,
          flashEnabled,
          flashIntensity: flashEnabled ? 1.0 : 0,
        };
        const st = s.hitFlashController.getFlashState(key, s.accessibility);
        expect(st.suppressedStrobe, `${tc.label} flash=${flashEnabled} is suppressedStrobe`).toBe(true);
        expect(st.nonFlashCueAlpha).toBeGreaterThan(0.01);
        expect(st.nonFlashCueAlpha).toBeLessThanOrEqual(0.11 + 1e-6);

        worldGfx.clear();
        s.drawAsher(worldGfx, tc.asher, 270, 360, tc.activeCount, tc.lod, true);
        expect(worldGfx.strokePathCalls).toBe(0);

        const supDelta = worldGfx.triangles.slice(baselineCount);
        expect(supDelta.length, `${tc.label} flash=${flashEnabled} still renders calm unbacked cue`).toBeGreaterThanOrEqual(3);
        expect(
          supDelta.filter((t) => t.color === 0x0d1015).length,
          `${tc.label} flash=${flashEnabled} suppressedStrobe emits ZERO 0x0d1015 dark-backing tris`,
        ).toBe(0);
        const raster = measureMaxRasterDeltaL(supDelta, allAuditBgs, 0.5);
        expect(
          raster.maxFloat,
          `${tc.label} flash=${flashEnabled} suppressed float |ΔL|=${raster.maxFloat.toFixed(4)} (${raster.worstLabel}) < 0.09`,
        ).toBeLessThan(MAX_THROTTLED_DELTA_L);
        expect(
          raster.max8Bit,
          `${tc.label} flash=${flashEnabled} suppressed 8-bit |ΔL|=${raster.max8Bit.toFixed(4)} (${raster.worstLabel}) < 0.09`,
        ).toBeLessThan(MAX_THROTTLED_DELTA_L);
        if (tc.lod === 'standard') {
          const supCueTris = supDelta.filter((t) => t.color === unthrottledCueColor);
          // Standard unthrottled includes 12-seg shrinking hit ring (+24 tris); suppressedStrobe omits it (single contour only)
          expect(
            unthrottledCueTris.length - supCueTris.length,
            `${tc.label} flash=${flashEnabled} suppressedStrobe omits standard shrinking hit ring while unthrottled keeps it`,
          ).toBeGreaterThanOrEqual(24);
        }
      }
    }

    s.events.emit('shutdown');
  });

  // -------------------------------------------------------------------------
  // 2. [R46-J1 · P0] + [R45-J4 · P1] Single-primitive throttled !bright drawHordeSpecialFx
  // -------------------------------------------------------------------------
  it('2. [R46-J1 · P0] + [R45-J4 · P1] gates secondary primitives behind bright in all 4 drawHordeSpecialFx pools so throttled !bright renders ONLY a single unbacked primitive (1 layer, float & 8-bit ΔL < 0.09 across all surfaces)', () => {
    const { s, fxGfx } = createHarness();
    const flashOn100: AccessibilitySettings = {
      ...DEFAULT_ACCESSIBILITY,
      flashEnabled: true,
      flashIntensity: 1.0,
    };
    s.accessibility = flashOn100;

    // Pool 1: spits (acid & heat) — mid-travel (60ms: muzzle+trail+head active) & impact onset (180ms: trail+impact active)
    for (const variant of ['acid', 'heat'] as const) {
      for (const sampleMs of [60, 180] as const) {
        s.hordeSpecialFx.reset();
        // Ensure #1 expires (>= 400ms) while #2 is spawned within < 340ms (!bright) and lands at mid-travel (66ms) or impact onset (180ms)
        s.hordeSpecialFx.triggerSpitterAttack(240, 200, 270, DEFENSE_LINE_Y - 4, flashOn100, variant);
        const preStepMs = sampleMs === 60 ? 335 : 225;
        const postStepMs = sampleMs === 60 ? 66 : 180;
        s.hordeSpecialFx.update(preStepMs, flashOn100);
        s.hordeSpecialFx.triggerSpitterAttack(270, 220, 270, DEFENSE_LINE_Y - 4, flashOn100, variant);
        s.hordeSpecialFx.update(postStepMs, flashOn100);

        const activeSpits = s.hordeSpecialFx.getActiveSpitsView();
        expect(activeSpits.length, `${variant}@${sampleMs}ms: only throttled #2 active`).toBe(1);
        expect(activeSpits[0]!.bright).toBe(false);
        expect(activeSpits[0]!.trailAlpha).toBeGreaterThan(0.05);

        fxGfx.clear();
        s.drawHordeSpecialFx(fxGfx, true);
        expect(fxGfx.strokePathCalls).toBe(0);
        expect(fxGfx.triangles.filter((t) => t.color === 0x0d1015).length).toBe(0);
        // Single unbacked thick line trail = EXACTLY 2 triangles (0 muzzle ring, 0 head orb, 0 impact ring, 0 heat diamond)!
        expect(
          fxGfx.triangles.length,
          `!bright ${variant} spit@${sampleMs}ms renders ONLY single trail (2 tris)`,
        ).toBe(2);

        const raster = measureMaxRasterDeltaL(fxGfx.triangles, allAuditBgs, 0.75);
        expect(raster.maxLayers, `!bright ${variant} spit@${sampleMs}ms max 1 layer`).toBe(1);
        expect(raster.maxFloat, `!bright ${variant} spit@${sampleMs}ms float ΔL`).toBeLessThan(MAX_THROTTLED_DELTA_L);
        expect(raster.max8Bit, `!bright ${variant} spit@${sampleMs}ms 8-bit ΔL`).toBeLessThan(MAX_THROTTLED_DELTA_L);
      }

      // Bright control preserves muzzle + trail + head + impact (+ diamond for heat)
      s.hordeSpecialFx.reset();
      s.hordeSpecialFx.triggerSpitterAttack(270, 220, 270, DEFENSE_LINE_Y - 4, flashOn100, variant);
      s.hordeSpecialFx.update(SPIT_IMPACT_ONSET_MS, flashOn100);
      fxGfx.clear();
      s.drawHordeSpecialFx(fxGfx, true);
      expect(fxGfx.triangles.filter((t) => t.color === 0x0d1015).length).toBeGreaterThanOrEqual(18);
      expect(fxGfx.triangles.length).toBeGreaterThan(40);
    }

    // Pool 2: splits (2-way & 3-way) — !bright renders ONLY 14-seg outer ring (28 tris, 0 filaments, 0 core)
    for (const splitCount of [2, 3] as const) {
      s.hordeSpecialFx.reset();
      s.hordeSpecialFx.triggerSplitterRupture(270, 360, 16, flashOn100, splitCount);
      s.hordeSpecialFx.update(200, flashOn100);
      s.hordeSpecialFx.triggerSplitterRupture(270, 360, 16, flashOn100, splitCount);
      s.hordeSpecialFx.update(85, flashOn100); // #1 expires at 280ms; #2 active & !bright at 85ms
      expect(s.hordeSpecialFx.getActiveSplitsView().length).toBe(1);
      expect(s.hordeSpecialFx.getActiveSplitsView()[0]!.bright).toBe(false);

      fxGfx.clear();
      s.drawHordeSpecialFx(fxGfx, true);
      expect(fxGfx.strokePathCalls).toBe(0);
      // 14-segment ring = 28 triangles; ZERO filaments (which would add +4/+6 tris) and ZERO core disk
      expect(
        fxGfx.triangles.length,
        `!bright ${splitCount}-way split renders ONLY 14-seg outer ring (28 tris)`,
      ).toBe(28);
      const raster = measureMaxRasterDeltaL(fxGfx.triangles, allAuditBgs, 0.75);
      expect(raster.maxLayers, `!bright ${splitCount}-way split max 1 layer`).toBe(1);
      expect(raster.maxFloat).toBeLessThan(MAX_THROTTLED_DELTA_L);
      expect(raster.max8Bit).toBeLessThan(MAX_THROTTLED_DELTA_L);

      // Bright control preserves ring + filaments + core
      s.hordeSpecialFx.reset();
      s.hordeSpecialFx.triggerSplitterRupture(270, 360, 16, flashOn100, splitCount);
      fxGfx.clear();
      s.drawHordeSpecialFx(fxGfx, true);
      expect(fxGfx.triangles.length).toBeGreaterThan(28);
    }

    // Pool 3: detonations (with heatSpike) — !bright renders ONLY 16-seg unbacked primary outer ring (32 tris, 0 heatRing, 0 shards)
    s.hordeSpecialFx.reset();
    s.hordeSpecialFx.triggerVolatileDetonation(270, 360, 16, flashOn100, 12);
    s.hordeSpecialFx.update(220, flashOn100);
    s.hordeSpecialFx.triggerVolatileDetonation(270, 360, 16, flashOn100, 12);
    s.hordeSpecialFx.update(105, flashOn100); // #1 expires at 320ms; #2 active & !bright at 105ms
    expect(s.hordeSpecialFx.getActiveVolatileDetonationsView().length).toBe(1);
    expect(s.hordeSpecialFx.getActiveVolatileDetonationsView()[0]!.bright).toBe(false);
    fxGfx.clear();
    s.drawHordeSpecialFx(fxGfx, true);
    expect(fxGfx.strokePathCalls).toBe(0);
    expect(fxGfx.triangles.filter((t) => t.color === 0x0d1015).length).toBe(0);
    // 16-segment outer ring = 32 triangles (0 heatRing, 0 radial shards, 0 core)
    expect(fxGfx.triangles.length, '!bright volatile renders ONLY 16-seg primary ring (32 tris)').toBe(32);
    const detRaster = measureMaxRasterDeltaL(fxGfx.triangles, allAuditBgs, 0.75);
    expect(detRaster.maxLayers, '!bright volatile max 1 layer').toBe(1);
    expect(detRaster.maxFloat).toBeLessThan(MAX_THROTTLED_DELTA_L);
    expect(detRaster.max8Bit).toBeLessThan(MAX_THROTTLED_DELTA_L);

    // Pool 4: enrages — !bright renders ONLY 16-seg outer ignition ring (32 tris, 0 vent streaks, 0 core)
    s.hordeSpecialFx.reset();
    s.hordeSpecialFx.triggerEnrageIgnition(270, 360, 18, flashOn100);
    s.hordeSpecialFx.update(260, flashOn100);
    s.hordeSpecialFx.triggerEnrageIgnition(270, 360, 18, flashOn100);
    s.hordeSpecialFx.update(85, flashOn100); // #1 expires at 340ms; #2 active & !bright at 85ms
    expect(s.hordeSpecialFx.getActiveEnrageIgnitionsView().length).toBe(1);
    expect(s.hordeSpecialFx.getActiveEnrageIgnitionsView()[0]!.bright).toBe(false);
    fxGfx.clear();
    s.drawHordeSpecialFx(fxGfx, true);
    expect(fxGfx.strokePathCalls).toBe(0);
    // 16-segment ignition ring = 32 triangles (0 furnace vent streaks, 0 core)
    expect(fxGfx.triangles.length, '!bright enrage renders ONLY 16-seg outer ring (32 tris)').toBe(32);
    const enrRaster = measureMaxRasterDeltaL(fxGfx.triangles, allAuditBgs, 0.75);
    expect(enrRaster.maxLayers, '!bright enrage max 1 layer').toBe(1);
    expect(enrRaster.maxFloat).toBeLessThan(MAX_THROTTLED_DELTA_L);
    expect(enrRaster.max8Bit).toBeLessThan(MAX_THROTTLED_DELTA_L);

    // Bright enrage control preserves ring + 4 vent streaks + core
    s.hordeSpecialFx.reset();
    s.hordeSpecialFx.triggerEnrageIgnition(270, 360, 18, flashOn100);
    fxGfx.clear();
    s.drawHordeSpecialFx(fxGfx, true);
    expect(fxGfx.triangles.length).toBeGreaterThan(32);

    s.events.emit('shutdown');
  });

  // -------------------------------------------------------------------------
  // 3. [R46-J2 · P1] #49 shield_discharge throttled outerAlphaBase = 0.26
  // -------------------------------------------------------------------------
  it('3. [R46-J2 · P1] lowers throttled !aegisDischargeFlashBright outerAlphaBase to 0.26 (float & 8-bit ΔL <= 0.076 < 0.09 over #333845+2xBW and #464b56) while keeping bright===true 0.70..0.90 unchanged', () => {
    const { s, worldGfx, fxGfx } = createHarness();

    // Throttled repeat (!bright)
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
    s.aegisDischargeFlashMs = 0;
    s.aegisDischargeBrightCooldownMs = 150;
    s.consumeSimEvents([{ type: 'shield_discharge', tick: 20, shieldSpent: 6, shieldRemaining: 24 }]);
    expect(s.aegisDischargeFlashBright).toBe(false);
    expect(s.aegisDischargeFlashMs).toBe(220);

    worldGfx.clear();
    fxGfx.clear();
    s.drawTurret(worldGfx, fxGfx, -Math.PI / 2, 0);
    expect(fxGfx.strokePathCalls).toBe(0);
    const outerTris = fxGfx.triangles.filter((t) => t.color === 0x38d9c4);
    expect(outerTris.length).toBe(40);
    expect(outerTris[0]!.alpha).toBeCloseTo(0.14, 5);
    expect(fxGfx.triangles.some((t) => t.color === 0xeab34c || t.color === 0xfde047)).toBe(false);

    const raster = measureMaxRasterDeltaL(outerTris, allAuditBgs, 0.75);
    expect(raster.maxLayers).toBe(1);
    expect(
      raster.maxFloat,
      `throttled shield_discharge float ΔL=${raster.maxFloat.toFixed(4)} (${raster.worstLabel}) <= 0.076`,
    ).toBeLessThanOrEqual(0.076);
    expect(
      raster.max8Bit,
      `throttled shield_discharge 8-bit ΔL=${raster.max8Bit.toFixed(4)} (${raster.worstLabel}) <= 0.076`,
    ).toBeLessThanOrEqual(0.076);

    // Bright control: 0.70 Flash-OFF, 0.90 Flash-ON 100%
    for (const [flashEnabled, expectedAlpha] of [
      [false, 0.7],
      [true, 0.9],
    ] as const) {
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled, flashIntensity: flashEnabled ? 1 : 0 };
      s.aegisDischargeFlashMs = 0;
      s.aegisDischargeBrightCooldownMs = 0;
      s.consumeSimEvents([{ type: 'shield_discharge', tick: 30, shieldSpent: 6, shieldRemaining: 18 }]);
      expect(s.aegisDischargeFlashBright).toBe(true);
      worldGfx.clear();
      fxGfx.clear();
      s.drawTurret(worldGfx, fxGfx, -Math.PI / 2, 0);
      const brightOuterCol = flashEnabled ? 0x7efce8 : 0x38d9c4;
      const brightOuter = fxGfx.triangles.find((t) => t.color === brightOuterCol);
      expect(brightOuter).toBeDefined();
      expect(brightOuter!.alpha).toBeCloseTo(expectedAlpha, 5);
    }

    s.events.emit('shutdown');
  });

  // -------------------------------------------------------------------------
  // 4. [R45-J5] + [R46-J3] + @tide-core [06:11] chainSweeps & Spark 340ms Gate
  // -------------------------------------------------------------------------
  it('4. [R45-J5 + R46-J3 + R35 Boss-bypass] removes cluster.isBoss bypass on chainSweepBrightCooldownMs, caps !sweep.bright ash cloud <= 0.14 (|ΔL| < 0.09 over #bc8025), and gates rapid combat sparks via 340ms sparkBrightCooldownMs', () => {
    const { scene, s, fxGfx } = createHarness();

    // 4A. Multi-warden rapid Boss kills MUST obey 340ms chainSweepBrightCooldownMs (NO cluster.isBoss bypass!)
    s.resetTransientWorldFxPools();
    s.sim.tick = 10;
    s.dispatchKillClusters([makeBossCluster('collapse', 270, 360)], true, true);
    expect(s.chainSweepBrightCooldownMs).toBe(340);
    expect(s.chainSweeps.find((sw) => sw.active)?.bright).toBe(true);

    // Advance 120ms (< 340ms) and dispatch 2nd Boss kill cluster -> MUST be throttled (!bright) and NOT extend cooldown!
    for (let i = 0; i < 6; i += 1) {
      scene.update(100 + i * 20, 20);
    }
    const cdBefore2nd = s.chainSweepBrightCooldownMs;
    expect(cdBefore2nd).toBeGreaterThan(0);
    expect(cdBefore2nd).toBeLessThan(340);
    for (const sw of s.chainSweeps) sw.active = false;
    for (const r of s.impactRings) r.active = false;
    for (const p of s.particles) p.active = false;

    s.sim.tick = 18;
    s.dispatchKillClusters([makeBossCluster('collapse', 270, DEFENSE_LINE_Y - 12)], true, true);
    const secondBossSweep = s.chainSweeps.find((sw) => sw.active)!;
    expect(secondBossSweep, '2nd rapid Boss kill cluster spawned chainSweep').toBeDefined();
    expect(secondBossSweep.bright, '2nd rapid Boss kill cluster MUST be throttled (!bright)').toBe(false);
    expect(s.chainSweepBrightCooldownMs, 'throttled Boss sweep must NOT re-arm cooldown').toBe(cdBefore2nd);

    // 4B. Throttled !sweep.bright ash cloud (0x1f242d) capped <= 0.14 * fade AND non-collinear bent polyline emits single non-overlapping chord (2 tris, 0 bent-joint 2x self-overlap, |ΔL| < 0.09)
    for (const r of s.impactRings) r.active = false;
    for (const p of s.particles) p.active = false;
    fxGfx.clear();
    s.renderWorld(1);
    expect(fxGfx.strokePathCalls).toBe(0);
    const cloudTris = fxGfx.triangles.filter((t) => t.color === 0x1f242d);
    expect(cloudTris.length).toBeGreaterThanOrEqual(10);
    expect(cloudTris[0]!.alpha, '!sweep.bright ash cloud alpha <= 0.14').toBeLessThanOrEqual(0.14 + 1e-6);

    const sweepTris = fxGfx.triangles.filter((t) => t.color === 0x1f242d || t.color === 0xb6c5d6);
    const sweepRaster = measureMaxRasterDeltaL(sweepTris, allAuditBgs, 0.5);
    expect(
      sweepRaster.maxFloat,
      `!sweep.bright cloud+arc float |ΔL|=${sweepRaster.maxFloat.toFixed(4)} (${sweepRaster.worstLabel}) < 0.09`,
    ).toBeLessThan(MAX_THROTTLED_DELTA_L);
    expect(
      sweepRaster.max8Bit,
      `!sweep.bright cloud+arc 8-bit |ΔL|=${sweepRaster.max8Bit.toFixed(4)} (${sweepRaster.worstLabel}) < 0.09`,
    ).toBeLessThan(MAX_THROTTLED_DELTA_L);

    // 4B-2. Dedicated 90-degree bent 3-point polyline (320,420) -> (460,420) -> (460,560):
    // Verify !sweepBright emits exact 2-tri chord (0 bent-joint overlap at interior vertex (460,420), |ΔL| < 0.09),
    // closed-loop falls back to index 1, fully degenerate emits 0 arc tris, and sweepBright===true preserves full polyline + inner core!
    for (const sw of s.chainSweeps) sw.active = false;
    const bentSlot = s.chainSweeps[0]!;
    bentSlot.active = true;
    bentSlot.tier = 'collapse';
    bentSlot.x = 390;
    bentSlot.y = 490;
    bentSlot.spanRadius = 52;
    bentSlot.ringAlpha = 0.56;
    bentSlot.bright = false;
    bentSlot.pointCount = 3;
    bentSlot.xs[0] = 320;
    bentSlot.ys[0] = 420;
    bentSlot.xs[1] = 460;
    bentSlot.ys[1] = 420;
    bentSlot.xs[2] = 460;
    bentSlot.ys[2] = 560;
    bentSlot.elapsedMs = 0;
    bentSlot.lifeMs = 260;

    fxGfx.clear();
    s.renderWorld(1);
    const bentArcTris = fxGfx.triangles.filter((t) => t.color === 0xb6c5d6);
    const bentVertexRaster = measureMaxRasterDeltaL(bentArcTris, allAuditBgs, 0.25, {
      minX: 454,
      maxX: 466,
      minY: 414,
      maxY: 426,
    });
    const bentFullRaster = measureMaxRasterDeltaL(bentArcTris, allAuditBgs, 0.5);
    expect(
      bentVertexRaster.maxFloat,
      `!sweep.bright bent interior vertex (460,420) float |ΔL|=${bentVertexRaster.maxFloat.toFixed(4)} (${bentVertexRaster.worstLabel}) < 0.09`,
    ).toBeLessThan(MAX_THROTTLED_DELTA_L);
    expect(
      bentVertexRaster.max8Bit,
      `!sweep.bright bent interior vertex (460,420) 8-bit |ΔL|=${bentVertexRaster.max8Bit.toFixed(4)} (${bentVertexRaster.worstLabel}) < 0.09`,
    ).toBeLessThan(MAX_THROTTLED_DELTA_L);
    expect(
      bentFullRaster.maxFloat,
      `!sweep.bright bent polyline full float |ΔL|=${bentFullRaster.maxFloat.toFixed(4)} (${bentFullRaster.worstLabel}) < 0.09`,
    ).toBeLessThan(MAX_THROTTLED_DELTA_L);
    expect(
      bentFullRaster.max8Bit,
      `!sweep.bright bent polyline full 8-bit |ΔL|=${bentFullRaster.max8Bit.toFixed(4)} (${bentFullRaster.worstLabel}) < 0.09`,
    ).toBeLessThan(MAX_THROTTLED_DELTA_L);
    expect(bentArcTris.length, '!sweep.bright bent 3-pt polyline emits exact 2-tri chord').toBe(2);
    expect(bentFullRaster.maxLayers, '!sweep.bright bent chord max 1 layer').toBe(1);
    const bentCombinedTris = fxGfx.triangles.filter((t) => t.color === 0x1f242d || t.color === 0xb6c5d6);
    const bentCombinedRaster = measureMaxRasterDeltaL(bentCombinedTris, allAuditBgs, 0.5);
    expect(
      bentCombinedRaster.maxFloat,
      `!sweep.bright bent cloud+chord float |ΔL|=${bentCombinedRaster.maxFloat.toFixed(4)} (${bentCombinedRaster.worstLabel}) < 0.09`,
    ).toBeLessThan(MAX_THROTTLED_DELTA_L);
    expect(
      bentCombinedRaster.max8Bit,
      `!sweep.bright bent cloud+chord 8-bit |ΔL|=${bentCombinedRaster.max8Bit.toFixed(4)} (${bentCombinedRaster.worstLabel}) < 0.09`,
    ).toBeLessThan(MAX_THROTTLED_DELTA_L);

    // Closed loop (xs[last],ys[last]) === (xs[0],ys[0]) falls back to index 1 (exact 2 tris)
    bentSlot.xs[2] = 320;
    bentSlot.ys[2] = 420;
    fxGfx.clear();
    s.renderWorld(1);
    const closedLoopArcTris = fxGfx.triangles.filter((t) => t.color === 0xb6c5d6);
    expect(closedLoopArcTris.length, '!sweep.bright closed-loop falls back to index 1 (2 tris)').toBe(2);

    // Fully degenerate (all vertices coincident) emits 0 arc tris
    bentSlot.xs[1] = 320;
    bentSlot.ys[1] = 420;
    fxGfx.clear();
    s.renderWorld(1);
    expect(fxGfx.triangles.filter((t) => t.color === 0xb6c5d6).length, '!sweep.bright degenerate emits 0 arc tris').toBe(0);

    // Bright control (sweepBright === true) keeps full bent 2-segment polyline (4 outer amber + 4 inner core tris) unchanged
    bentSlot.bright = true;
    bentSlot.xs[1] = 460;
    bentSlot.ys[1] = 420;
    bentSlot.xs[2] = 460;
    bentSlot.ys[2] = 560;
    fxGfx.clear();
    s.renderWorld(1);
    expect(fxGfx.triangles.filter((t) => t.color === 0xfbbf24).length, 'sweepBright===true keeps all 2 outer segments (4 tris)').toBe(4);
    expect(fxGfx.triangles.filter((t) => t.color === 0xfef3c7).length, 'sweepBright===true keeps all 2 inner core segments (4 tris)').toBe(4);

    // 4C. Shared 340ms sparkBrightCooldownMs refractory gate across emitHitSparks, emitShieldPierceBlockSparks, emitBarrierDeflectFeedback, & mortar_detonate
    s.resetTransientWorldFxPools();
    s.aimY = 180; // keep aim reticle outside spark inspection band [300..DEFENSE_LINE_Y+40]
    expect(s.sparkBrightCooldownMs).toBe(0);
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };

    // First hit spark burst arms 340ms cooldown & spawns bright===true sparks
    s.sim.tick = 50;
    s.emitHitSparks(270, 360, -Math.PI / 2, true, true, true, false, 50);
    expect(s.sparkBrightCooldownMs).toBe(340);
    const brightHitSparks = s.particles.filter((p) => p.active && p.kind === 'spark');
    expect(brightHitSparks.length).toBe(14);
    expect(brightHitSparks.every((p) => p.bright !== false)).toBe(true);

    // Advance 100ms (< 340ms) -> verify ALL 4 spark emitters spawn throttled bright===false sparks with ΔL < 0.09 & zero white/yellow core
    for (let i = 0; i < 5; i += 1) {
      scene.update(400 + i * 20, 20);
    }
    const sparkCdMid = s.sparkBrightCooldownMs;
    expect(sparkCdMid).toBeGreaterThan(0);
    expect(sparkCdMid).toBeLessThan(340);

    const sparkEmitters: ReadonlyArray<{ readonly label: string; readonly emit: (tick: number) => void }> = [
      {
        label: 'emitHitSparks(crit+redline)',
        emit: (tick) => s.emitHitSparks(270, 360, -Math.PI / 2, true, true, true, false, tick),
      },
      {
        label: 'emitShieldPierceBlockSparks',
        emit: (tick) => s.emitShieldPierceBlockSparks(270, 360, -Math.PI / 2, true, tick),
      },
      {
        label: 'emitBarrierDeflectFeedback',
        emit: (tick) => s.emitBarrierDeflectFeedback(270, DEFENSE_LINE_Y, true, tick),
      },
      {
        label: 'mortar_detonate',
        emit: (tick) =>
          s.consumeSimEvents([
            {
              type: 'mortar_detonate',
              tick,
              x: 270,
              y: 360,
              radius: 70,
              damage: 55,
              burnDurationTicks: 120,
              hitCount: 2,
            },
          ]),
      },
    ];

    let testTick = 60;
    for (const em of sparkEmitters) {
      for (const p of s.particles) p.active = false;
      for (const r of s.impactRings) r.active = false;
      s.sparkBrightCooldownMs = sparkCdMid;
      testTick += 1;
      em.emit(testTick);
      for (const r of s.impactRings) r.active = false;

      expect(s.sparkBrightCooldownMs, `${em.label}: throttled burst must NOT extend cooldown`).toBe(sparkCdMid);
      const activeSparks = s.particles.filter((p) => p.active && p.kind === 'spark');
      expect(activeSparks.length, `${em.label}: spawns throttled sparks`).toBeGreaterThan(0);
      expect(
        activeSparks.every((p) => p.bright === false),
        `${em.label}: all rapid-repeat sparks have bright===false`,
      ).toBe(true);

      fxGfx.clear();
      s.renderWorld(1);
      expect(fxGfx.strokePathCalls).toBe(0);
      const sparkTris = fxGfx.triangles.filter((t) => {
        const cy = (t.y0 + t.y1 + t.y2) / 3;
        return cy >= 300 && cy <= DEFENSE_LINE_Y + 40;
      });
      expect(sparkTris.length, `${em.label}: renders calm spark tris`).toBeGreaterThanOrEqual(4);
      for (const tri of sparkTris) {
        expect(tri.alpha, `${em.label}: throttled spark alpha <= 0.14`).toBeLessThanOrEqual(0.14 + 1e-6);
        expect(
          tri.color === 0xffffff ||
            tri.color === 0xfff7ed ||
            tri.color === 0xfef08a ||
            tri.color === 0xfde047 ||
            tri.color === 0xe0f2fe,
          `${em.label}: zero white/yellow/ice-cyan flash color (got 0x${tri.color.toString(16)})`,
        ).toBe(false);
      }

      const sparkRaster = measureMaxRasterDeltaL(sparkTris, allAuditBgs, 0.5);
      expect(
        sparkRaster.maxFloat,
        `${em.label}: throttled spark float |ΔL|=${sparkRaster.maxFloat.toFixed(4)} (${sparkRaster.worstLabel}) <= 0.076`,
      ).toBeLessThanOrEqual(0.076);
      expect(
        sparkRaster.max8Bit,
        `${em.label}: throttled spark 8-bit |ΔL|=${sparkRaster.max8Bit.toFixed(4)} (${sparkRaster.worstLabel}) <= 0.076`,
      ).toBeLessThanOrEqual(0.076);
    }

    // Drain remaining cooldown >= 340ms -> next burst re-arms bright===true!
    for (let i = 0; i < 18; i += 1) {
      scene.update(600 + i * 20, 20);
    }
    expect(s.sparkBrightCooldownMs).toBe(0);
    for (const p of s.particles) p.active = false;
    s.emitHitSparks(270, 360, -Math.PI / 2, true, true, false, false, 99);
    expect(s.sparkBrightCooldownMs).toBe(340);
    expect(s.particles.filter((p) => p.active && p.kind === 'spark').every((p) => p.bright !== false)).toBe(true);

    // [R68-P1-1] Direct reset & shutdown clear sparkBrightCooldownMs; live transitions preserve it
    s.sparkBrightCooldownMs = 200;
    s.resetTransientWorldFxPools();
    expect(s.sparkBrightCooldownMs).toBe(0);
    s.sparkBrightCooldownMs = 200;
    s.enterUpgradePhase();
    expect(s.sparkBrightCooldownMs).toBe(200);
    s.sparkBrightCooldownMs = 200;
    s.freezeEndPhaseVisuals('victory');
    expect(s.sparkBrightCooldownMs).toBe(200);
    s.sparkBrightCooldownMs = 200;
    s.startNewRun(4242);
    expect(s.sparkBrightCooldownMs).toBe(200);
    s.sparkBrightCooldownMs = 200;
    s.events.emit('shutdown');
    expect(s.sparkBrightCooldownMs).toBe(0);
  });

  // -------------------------------------------------------------------------
  // 5. [R46-J4 · P1] Live Wiring of DamageNumberPool.setBossSilhouetteExclusion()
  // -------------------------------------------------------------------------
  it('5. [R46-J4 · P1] live-wires DamageNumberPool.setBossSilhouetteExclusion() from exact rendered Boss hull coordinates and clears it on Boss death & phase/run resets', () => {
    const { scene, s } = createHarness();
    const setSpy = vi.spyOn(s.damageNumberPool, 'setBossSilhouetteExclusion');
    const clearSpy = vi.spyOn(s.damageNumberPool, 'clearBossSilhouetteExclusion');

    const boss = makeAsher({
      id: 4150,
      kind: 'tidebringer-ironspine',
      name: '铁脊潮主',
      archetype: 'warden',
      isBoss: true,
      tidebringerId: 'tidebringer-ironspine',
      x: 270,
      y: 280,
      radius: 42,
      hp: 2000,
      maxHp: 2000,
      shield: 300,
      maxShield: 300,
    });
    const visualR = computeBossVisualRadius(boss.radius);
    const expectedWalkInY = computeBossWalkInRenderY(boss.y, visualR).renderY;
    const escort = makeAsher({
      id: 4151,
      kind: 'ash-dragger',
      x: boss.x - visualR * 0.95,
      y: expectedWalkInY + 12,
      radius: 14,
      hp: 80,
      maxHp: 80,
      summonerBossId: boss.id,
    });

    s.sim.ashers = [boss, escort];
    s.renderInterp.snap(s.sim);

    // Live scene.update() syncs exact rendered Boss silhouette box to damageNumberPool
    scene.update(100, 16);
    expect(setSpy).toHaveBeenCalled();
    const lastCall = setSpy.mock.calls[setSpy.mock.calls.length - 1]!;
    expect(lastCall[0]).toBeCloseTo(boss.x, 1);
    expect(lastCall[1]).toBeCloseTo(expectedWalkInY, 1);
    expect(lastCall[2]).toBeCloseTo(visualR, 4);

    // Flank escort hit spawned via live consumeSimEvents dodges the Boss silhouette box completely!
    s.damageNumberPool.clear();
    s.capturePreStepAsherSnapshots();
    s.consumeSimEvents([
      {
        type: 'hit',
        tick: 15,
        targetId: escort.id,
        x: escort.x,
        y: escort.y,
        damage: 42,
        hpDamage: 42,
        shieldDamage: 0,
        armorMitigated: 0,
        isCrit: false,
        angle: -Math.PI / 2,
        hardness: 0.2,
        flashMs: 60,
        piercedCount: 0,
      },
    ]);
    s.damageNumberPool.advancePendingReveals(500);
    s.renderWorld(1);
    const popups = s.damageNumberPool.getActiveView();
    expect(popups.length).toBe(1);
    const pop = popups[0]!;
    const halfW = pop.boxWidth * 0.5;
    const halfH = pop.boxHeight * 0.5;
    const bossHalfX = visualR * 0.9;
    const bossTopY = expectedWalkInY - visualR;
    const bossBottomY = expectedWalkInY + visualR * 0.85;
    const overlapsBoss =
      Math.abs(pop.x - boss.x) < halfW + bossHalfX - 1e-4 &&
      pop.y + halfH > bossTopY + 1e-4 &&
      pop.y - halfH < bossBottomY - 1e-4;
    expect(
      overlapsBoss,
      `flank escort popup (${pop.x.toFixed(1)}, ${pop.y.toFixed(1)}) must dodge Boss hull (${boss.x}, ${expectedWalkInY}, r=${visualR})`,
    ).toBe(false);

    // Boss death / removal clears exclusion immediately
    clearSpy.mockClear();
    s.sim.ashers = [escort];
    s.renderWorld(1);
    expect(clearSpy).toHaveBeenCalled();

    // Re-arm and verify lifecycle resets call clearBossSilhouetteExclusion()
    s.sim.ashers = [boss];
    s.renderInterp.snap(s.sim);
    s.renderWorld(1);
    clearSpy.mockClear();
    s.enterUpgradePhase();
    expect(clearSpy).toHaveBeenCalled();

    s.sim.phase = 'combat';
    s.sim.ashers = [boss];
    s.renderWorld(1);
    clearSpy.mockClear();
    s.freezeEndPhaseVisuals('victory');
    expect(clearSpy).toHaveBeenCalled();

    s.sim.phase = 'combat';
    s.sim.ashers = [boss];
    s.renderWorld(1);
    clearSpy.mockClear();
    s.startNewRun(4141);
    expect(clearSpy).toHaveBeenCalled();

    s.sim.phase = 'combat';
    s.sim.ashers = [boss];
    s.renderWorld(1);
    clearSpy.mockClear();
    s.events.emit('shutdown');
    expect(clearSpy).toHaveBeenCalled();
  });

  // -------------------------------------------------------------------------
  // 6. Live Wiring of #9 ash-warder, #10 flare-skitter, & #11 cinder-brood Bespoke Audio
  // -------------------------------------------------------------------------
  it('6. live-wires #10 flare-skitter (playFlareSkitterDetonate(hasHeatSpike)), #11 cinder-brood (playCinderBroodSplit), and verifies #9 ash-warder (playWarderBarrierCollapse / multi-kill) while preserving generic fallbacks', () => {
    const { s } = createHarness();
    const spyCtx = new SpyAudioContext();
    const liveEngine = new ProceduralSoundEngine({
      contextFactory: () => spyCtx as unknown as AudioContext,
      seed: 4106,
    });
    liveEngine.unlock();
    spyCtx.currentTime = 2.0;
    s.soundEngine.dispose();
    s.soundEngine = liveEngine;

    const skitterDetSpy = vi.spyOn(s.soundEngine, 'playFlareSkitterDetonate');
    const genericVolSpy = vi.spyOn(s.soundEngine, 'playVolatileDetonate');
    const turretHitSpy = vi.spyOn(s.soundEngine, 'playTurretHit');
    const cinderSplitSpy = vi.spyOn(s.soundEngine, 'playCinderBroodSplit');
    const genericSplitSpy = vi.spyOn(s.soundEngine, 'playSplitterRupture');
    const warderCollapseSpy = vi.spyOn(s.soundEngine, 'playWarderBarrierCollapse');
    const multiKillSpy = vi.spyOn(s.soundEngine, 'playMultiKillSweep');
    const playKillSpy = vi.spyOn(s.soundEngine, 'playKill');

    // 6A. #10 flare-skitter volatile breach with heat spike -> playFlareSkitterDetonate(true) ONLY
    const playedBefore1 = liveEngine.getTelemetry().playedCount;
    const skitterHot = makeAsher({
      id: 4160,
      kind: 'flare-skitter',
      archetype: 'sprinter',
      x: 260,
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
        tick: 10,
        targetId: skitterHot.id,
        damage: 14,
        remainingHp: 86,
        sourceX: skitterHot.x,
        sourceY: skitterHot.y,
        attackKind: 'breach',
      },
    ]);
    expect(skitterDetSpy).toHaveBeenCalledTimes(1);
    expect(skitterDetSpy).toHaveBeenCalledWith(true);
    expect(genericVolSpy).toHaveBeenCalledTimes(0);
    expect(turretHitSpy).toHaveBeenCalledTimes(0);
    expect(liveEngine.getTelemetry().playedCount - playedBefore1).toBe(1);

    // 6B. #10 flare-skitter volatile breach blockedByAegis -> playFlareSkitterDetonate(false) ONLY
    spyCtx.triggerAllEnded();
    spyCtx.currentTime += 0.5;
    skitterDetSpy.mockClear();
    genericVolSpy.mockClear();
    turretHitSpy.mockClear();
    const skitterBlocked = makeAsher({
      id: 4161,
      kind: 'flare-skitter',
      archetype: 'sprinter',
      x: 270,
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
        tick: 12,
        targetId: skitterBlocked.id,
        damage: 14,
        remainingHp: 72,
        sourceX: skitterBlocked.x,
        sourceY: skitterBlocked.y,
        attackKind: 'breach',
        blockedByAegis: true,
      },
    ]);
    expect(skitterDetSpy).toHaveBeenCalledTimes(1);
    expect(skitterDetSpy).toHaveBeenCalledWith(false);
    expect(genericVolSpy).toHaveBeenCalledTimes(0);
    expect(turretHitSpy).toHaveBeenCalledTimes(0);

    // 6C. Non-flare-skitter volatile asher falls back to playVolatileDetonate()
    spyCtx.triggerAllEnded();
    spyCtx.currentTime += 0.5;
    skitterDetSpy.mockClear();
    genericVolSpy.mockClear();
    const customVol = makeAsher({
      id: 4162,
      kind: 'custom-volatile-husk',
      archetype: 'sprinter',
      x: 280,
      y: DEFENSE_LINE_Y - 1,
      selfDestructOnAttack: true,
      turretHeatOnHit: 8,
    });
    s.sim.ashers = [customVol];
    s.capturePreStepAsherSnapshots();
    s.sim.ashers = [];
    s.consumeSimEvents([
      {
        type: 'turret_hit',
        tick: 14,
        targetId: customVol.id,
        damage: 10,
        remainingHp: 62,
        sourceX: customVol.x,
        sourceY: customVol.y,
        attackKind: 'breach',
      },
    ]);
    expect(genericVolSpy).toHaveBeenCalledTimes(1);
    expect(skitterDetSpy).toHaveBeenCalledTimes(0);

    // 6D. #11 cinder-brood split kill -> playCinderBroodSplit() ONLY (0 playSplitterRupture)
    spyCtx.triggerAllEnded();
    spyCtx.currentTime += 0.5;
    cinderSplitSpy.mockClear();
    genericSplitSpy.mockClear();
    const brood = makeAsher({
      id: 4163,
      kind: 'cinder-brood',
      archetype: 'splitter',
      x: 270,
      y: 340,
      radius: 17,
      splitIntoId: 'ash-mite',
      splitCount: 2,
    });
    s.sim.ashers = [brood];
    s.capturePreStepAsherSnapshots();
    s.sim.ashers = [];
    s.consumeSimEvents([
      {
        type: 'kill',
        tick: 16,
        targetId: brood.id,
        kind: 'cinder-brood',
        x: brood.x,
        y: brood.y,
        radius: brood.radius,
        angle: -Math.PI / 2,
        overkillDamage: 8,
        isCrit: false,
        isBoss: false,
        isSplit: true,
        reward: 12,
      },
    ]);
    expect(cinderSplitSpy).toHaveBeenCalledTimes(1);
    expect(genericSplitSpy).toHaveBeenCalledTimes(0);

    // 6E. 3-way fissure-husk split kill keeps playSplitterRupture() (0 playCinderBroodSplit)
    spyCtx.triggerAllEnded();
    spyCtx.currentTime += 0.5;
    cinderSplitSpy.mockClear();
    genericSplitSpy.mockClear();
    const husk = makeAsher({
      id: 4164,
      kind: 'fissure-husk',
      archetype: 'splitter',
      x: 270,
      y: 340,
      radius: 16,
      splitIntoId: 'ash-mite',
      splitCount: 3,
    });
    s.sim.ashers = [husk];
    s.capturePreStepAsherSnapshots();
    s.sim.ashers = [];
    s.consumeSimEvents([
      {
        type: 'kill',
        tick: 18,
        targetId: husk.id,
        kind: 'fissure-husk',
        x: husk.x,
        y: husk.y,
        radius: husk.radius,
        angle: -Math.PI / 2,
        overkillDamage: 8,
        isCrit: false,
        isBoss: false,
        isSplit: true,
        reward: 12,
      },
    ]);
    expect(genericSplitSpy).toHaveBeenCalledTimes(1);
    expect(cinderSplitSpy).toHaveBeenCalledTimes(0);

    // 6F. #9 ash-warder solo kill -> playWarderBarrierCollapse() (1x) + aura collapse pool + 0 generic playKill
    spyCtx.triggerAllEnded();
    spyCtx.currentTime += 0.5;
    warderCollapseSpy.mockClear();
    multiKillSpy.mockClear();
    playKillSpy.mockClear();
    s.ashlingAuraCollapsePool.reset();
    const warder = makeAsher({
      id: 4165,
      kind: 'ash-warder',
      archetype: 'armored',
      x: 270,
      y: 340,
      radius: 20,
      bulwarkAura: { radius: 135, damageReduction: 0.32 },
    });
    s.sim.ashers = [warder];
    s.capturePreStepAsherSnapshots();
    s.sim.ashers = [];
    s.consumeSimEvents([
      {
        type: 'kill',
        tick: 20,
        targetId: warder.id,
        kind: 'ash-warder',
        x: warder.x,
        y: warder.y,
        radius: warder.radius,
        angle: -Math.PI / 2,
        overkillDamage: 12,
        isCrit: false,
        isBoss: false,
        isSplit: false,
        reward: 16,
      },
    ]);
    expect(warderCollapseSpy).toHaveBeenCalledTimes(1);
    expect(playKillSpy).toHaveBeenCalledTimes(0);
    expect(s.ashlingAuraCollapsePool.isActive()).toBe(true);

    // 6G. #9 ash-warder inside 3-kill multi-kill sweep -> playMultiKillSweep(3, false, true)
    spyCtx.triggerAllEnded();
    spyCtx.currentTime += 0.5;
    warderCollapseSpy.mockClear();
    multiKillSpy.mockClear();
    s.consumeSimEvents([
      {
        type: 'kill',
        tick: 22,
        targetId: 4166,
        kind: 'ash-dragger',
        x: 240,
        y: 350,
        radius: 14,
        angle: -Math.PI / 2,
        overkillDamage: 4,
        isCrit: false,
        isBoss: false,
        isSplit: false,
        reward: 8,
      },
      {
        type: 'kill',
        tick: 22,
        targetId: 4167,
        kind: 'ash-dragger',
        x: 300,
        y: 350,
        radius: 14,
        angle: -Math.PI / 2,
        overkillDamage: 4,
        isCrit: false,
        isBoss: false,
        isSplit: false,
        reward: 8,
      },
      {
        type: 'kill',
        tick: 22,
        targetId: 4168,
        kind: 'ash-warder',
        x: 270,
        y: 340,
        radius: 20,
        angle: -Math.PI / 2,
        overkillDamage: 10,
        isCrit: false,
        isBoss: false,
        isSplit: false,
        reward: 16,
      },
    ]);
    expect(multiKillSpy).toHaveBeenCalledTimes(1);
    expect(multiKillSpy).toHaveBeenCalledWith(3, false, true);

    s.events.emit('shutdown');
  });
});
