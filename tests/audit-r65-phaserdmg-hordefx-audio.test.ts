import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type Phaser from 'phaser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MAX_VOICES, ProceduralSoundEngine, type SoundEngineEvent } from '../src/audio/soundEngine.ts';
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
import {
  ASH_WARDER_AURA_MAX_FILL_ALPHA,
  ASH_WARDER_FLASH_TEAL_HEX,
} from '../src/render/ashlingVisuals.ts';
import { DEFAULT_ACCESSIBILITY, type AccessibilitySettings } from '../src/render/config.ts';
import type { DamageNumberItem } from '../src/render/damageNumbers.ts';
import {
  ACID_SPIT_LIFE_MS,
  BULWARK_AURA_PULSE_HZ,
  HORDE_BRIGHT_COOLDOWN_MS,
  HordeSpecialFxController,
  MAX_ACID_SPIT_BOLTS,
  MAX_ENRAGE_IGNITIONS,
  MAX_SPLIT_POD_BURSTS,
  MAX_VOLATILE_DETONATIONS,
  createBulwarkAuraToneScratch,
  fillBulwarkAuraVisualTone,
} from '../src/render/hordeSpecialFx.ts';
import { PALETTE } from '../src/render/palette.ts';
import { PhaserDamageNumberRenderer } from '../src/render/phaserDamageNumbers.ts';
import type {
  BossAbilityEvent,
  BossAbilityKind,
  BossAbilityPhase,
  BossPhaseChangeEvent,
  KillEvent,
  TurretHitEvent,
} from '../src/sim/types.ts';

// ---------------------------------------------------------------------------
// WCAG 1.4.11 Float & 8-Bit Compositing Helpers
// ---------------------------------------------------------------------------

type RgbTuple = readonly [number, number, number];

function unpackHex(hex: number): RgbTuple {
  return [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
}

function srgbToLinear(channel: number): number {
  const s = channel / 255;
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

function contrastRatio(l1: number, l2: number): number {
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

// ---------------------------------------------------------------------------
// Recording Graphics & Mock Phaser Scene for PhaserDamageNumberRenderer
// ---------------------------------------------------------------------------

interface RecordedTriangle {
  readonly order: number;
  readonly color: number;
  readonly alpha: number;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
}

interface RecordedPolyFill {
  readonly order: number;
  readonly color: number;
  readonly alpha: number;
  readonly points: readonly (readonly [number, number])[];
}

interface RecordedStroke {
  readonly order: number;
  readonly width: number;
  readonly color: number;
  readonly alpha: number;
  readonly points: readonly (readonly [number, number])[];
}

class RecordingGraphics {
  public readonly triangles: RecordedTriangle[] = [];
  public readonly fills: RecordedPolyFill[] = [];
  public readonly strokes: RecordedStroke[] = [];
  public strokePathCalls = 0;
  private fillColor = 0xffffff;
  private fillAlpha = 1;
  private lineWidth = 1;
  private lineColor = 0xffffff;
  private lineAlpha = 1;
  private seq = 0;
  private curPoints: Array<readonly [number, number]> = [];

  public clear(): this {
    this.triangles.length = 0;
    this.fills.length = 0;
    this.strokes.length = 0;
    this.strokePathCalls = 0;
    this.seq = 0;
    this.curPoints = [];
    return this;
  }

  public setDepth(): this {
    return this;
  }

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

  public fillRect(): this {
    return this;
  }

  public fillTriangle(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ): this {
    this.triangles.push({
      order: this.seq++,
      color: this.fillColor,
      alpha: this.fillAlpha,
      x0,
      y0,
      x1,
      y1,
      x2,
      y2,
    });
    return this;
  }

  public beginPath(): this {
    this.curPoints = [];
    return this;
  }

  public moveTo(x: number, y: number): this {
    this.curPoints.push([x, y]);
    return this;
  }

  public lineTo(x: number, y: number): this {
    this.curPoints.push([x, y]);
    return this;
  }

  public closePath(): this {
    return this;
  }

  public fillPath(): this {
    this.fills.push({
      order: this.seq++,
      color: this.fillColor,
      alpha: this.fillAlpha,
      points: this.curPoints.slice(),
    });
    return this;
  }

  public strokePath(): this {
    this.strokePathCalls += 1;
    this.strokes.push({
      order: this.seq++,
      width: this.lineWidth,
      color: this.lineColor,
      alpha: this.lineAlpha,
      points: this.curPoints.slice(),
    });
    return this;
  }

  public destroy(): void {
    // no-op
  }
}

interface MockTextSlot {
  text: string;
  visible: boolean;
  depth: number;
  scale: number;
  alpha: number;
  x: number;
  y: number;
  fontSize: string;
  styleCalls: number;
  textCalls: number;
}

function createMockDamageScene(
  webgl = true,
  initialTimeNow = 0,
): {
  readonly scene: Phaser.Scene;
  readonly baseGfx: RecordingGraphics;
  readonly critGfx: RecordingGraphics;
  readonly mainTexts: MockTextSlot[];
  readonly badgeTexts: MockTextSlot[];
  readonly setTimeNow: (nowMs: number) => void;
} {
  const baseGfx = new RecordingGraphics();
  const critGfx = new RecordingGraphics();
  if (!webgl) {
    (baseGfx as unknown as { fillTriangle: undefined }).fillTriangle = undefined;
    (critGfx as unknown as { fillTriangle: undefined }).fillTriangle = undefined;
  }
  let gfxIdx = 0;
  const mainTexts: MockTextSlot[] = [];
  const badgeTexts: MockTextSlot[] = [];
  const timeState = { now: initialTimeNow };

  const scene = {
    time: timeState,
    add: {
      graphics: () => {
        const g = gfxIdx === 0 ? baseGfx : critGfx;
        gfxIdx += 1;
        return g;
      },
      text: (_x: number, _y: number, initText: string, initStyle?: Record<string, unknown>) => {
        const rec: MockTextSlot = {
          text: initText,
          visible: true,
          depth: 0,
          scale: 1,
          alpha: 1,
          x: 0,
          y: 0,
          fontSize: typeof initStyle?.fontSize === 'string' ? initStyle.fontSize : '26px',
          styleCalls: 0,
          textCalls: 0,
        };
        if (initText === '暴击') {
          badgeTexts.push(rec);
        } else {
          mainTexts.push(rec);
        }
        let metrics: { ascent: number; descent: number; fontSize: number } | null = {
          ascent: 20,
          descent: 6,
          fontSize: Number.parseFloat(rec.fontSize) || 26,
        };
        const styleObj = {
          resolution: 2,
          metrics,
          setStyle(payload: Record<string, unknown>, updateText = true) {
            rec.styleCalls += 1;
            if (typeof payload.fontSize === 'string') {
              rec.fontSize = payload.fontSize;
            }
            const nextMetrics = payload.metrics as
              | { ascent: number; descent: number; fontSize: number }
              | undefined;
            if (nextMetrics !== undefined) {
              metrics = { ...nextMetrics };
              styleObj.metrics = metrics;
            } else if (updateText || !styleObj.metrics) {
              const px = Number.parseFloat(rec.fontSize) || 26;
              metrics = { ascent: px - 4, descent: 4, fontSize: px };
              styleObj.metrics = metrics;
            }
          },
          getTextMetrics() {
            return metrics ? { ...metrics } : { ascent: 0, descent: 0, fontSize: 0 };
          },
        };
        return {
          style: styleObj,
          setOrigin() {
            return this;
          },
          setDepth(d: number) {
            rec.depth = d;
            return this;
          },
          setVisible(v: boolean) {
            rec.visible = v;
            return this;
          },
          setPosition(x: number, y: number) {
            rec.x = x;
            rec.y = y;
            return this;
          },
          setRotation() {
            return this;
          },
          setScale(s: number) {
            rec.scale = s;
            return this;
          },
          setAlpha(a: number) {
            rec.alpha = a;
            return this;
          },
          setResolution() {
            return this;
          },
          setStyle(payload: Record<string, unknown>) {
            styleObj.setStyle(payload, true);
            return this;
          },
          setText(t: string) {
            rec.textCalls += 1;
            rec.text = t;
            return this;
          },
          destroy() {},
        };
      },
    },
  } as unknown as Phaser.Scene;

  return {
    scene,
    baseGfx,
    critGfx,
    mainTexts,
    badgeTexts,
    setTimeNow: (nowMs: number) => {
      timeState.now = nowMs;
    },
  };
}

function makeDamageItem(
  id: number,
  tier: 'normal' | 'armored' | 'crit',
  overrides: Partial<DamageNumberItem> = {},
): DamageNumberItem {
  const isCrit = tier === 'crit';
  const isArmored = tier === 'armored';
  return {
    id,
    text: isCrit ? '180' : isArmored ? '12' : '40',
    damage: isCrit ? 180 : isArmored ? 12 : 40,
    x: 270,
    y: 340,
    tier,
    fontSizePx: isCrit ? 28 : isArmored ? 20 : 26,
    color: isCrit
      ? PALETTE.damageNumber.crit
      : isArmored
        ? PALETTE.damageNumber.armored
        : PALETTE.damageNumber.normal,
    strokeColor: isCrit ? PALETTE.damageNumber.critStroke : PALETTE.damageNumber.stroke,
    scale: 1,
    alpha: 1,
    ageMs: 0,
    lifetimeMs: isCrit ? 720 : 560,
    targetId: `target-${id}`,
    originX: 252,
    originY: 360,
    comboIndex: 0,
    boxWidth: isCrit ? 96 : 52,
    boxHeight: isCrit ? 54 : 34,
    tiltRad: 0,
    slashAlpha: isCrit ? 1 : 0,
    ...overrides,
  };
}

function boundsOfTriangles(tris: readonly RecordedTriangle[]): {
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
} {
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < tris.length; i += 1) {
    const t = tris[i]!;
    minX = Math.min(minX, t.x0, t.x1, t.x2);
    maxX = Math.max(maxX, t.x0, t.x1, t.x2);
    minY = Math.min(minY, t.y0, t.y1, t.y2);
    maxY = Math.max(maxY, t.y0, t.y1, t.y2);
  }
  return { minX, maxX, minY, maxY };
}

function boundsOfPoints(points: readonly (readonly [number, number])[]): {
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
} {
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < points.length; i += 1) {
    const [x, y] = points[i]!;
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }
  return { minX, maxX, minY, maxY };
}

// ---------------------------------------------------------------------------
// WebAudio Capture Harness for ProceduralSoundEngine
// ---------------------------------------------------------------------------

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
    this.value = v;
    this.lastScheduledValue = v;
    this.ops.push({ op: 'set', value: v, time: t });
  }

  linearRampToValueAtTime(v: number, t: number): void {
    this.value = v;
    this.lastScheduledValue = v;
    this.ops.push({ op: 'lin', value: v, time: t });
  }

  exponentialRampToValueAtTime(v: number, t: number): void {
    if (!Number.isFinite(v) || v <= 0 || this.lastScheduledValue <= 0) {
      throw new RangeError(`invalid exp ramp (${this.lastScheduledValue} -> ${v} @ ${t})`);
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

class CaptureOscillatorNode extends CaptureAudioNode implements OscillatorNodeLike {
  type: OscillatorType = 'sine';
  readonly frequency = new CaptureAudioParam(440);
  onended: AudioEndedHandler | null = null;
  startedAt: number | null = null;
  stoppedAt: number | null = null;

  start(when = 0): void {
    this.startedAt = when;
  }

  stop(when?: number): void {
    if (when !== undefined) {
      this.stoppedAt = when;
    }
  }

  triggerEnded(): void {
    const handler = this.onended;
    if (handler !== null) {
      (handler as unknown as () => unknown)();
    }
  }
}

class CaptureBufferSourceNode extends CaptureAudioNode implements AudioBufferSourceNodeLike {
  buffer: AudioBufferLike | null = null;
  loop = false;
  onended: AudioEndedHandler | null = null;
  startedAt: number | null = null;
  startedOffset: number | undefined = undefined;
  stoppedAt: number | null = null;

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
    const handler = this.onended;
    if (handler !== null) {
      (handler as unknown as () => unknown)();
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
    return n;
  }

  createGain(): CaptureGainNode {
    return new CaptureGainNode();
  }

  createBiquadFilter(): CaptureBiquadFilterNode {
    return new CaptureBiquadFilterNode();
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
    return n;
  }

  createDynamicsCompressor(): CaptureCompressorNode {
    return new CaptureCompressorNode();
  }
}

interface VoiceSnapshot {
  readonly played: boolean;
  readonly oscs: ReadonlyArray<{
    readonly type: OscillatorType;
    readonly startedAt: number | null;
    readonly stoppedAt: number | null;
    readonly freqOps: readonly CapturedParamOp[];
    readonly hasFilter: boolean;
    readonly gainOps: readonly CapturedParamOp[] | null;
  }>;
  readonly noiseCount: number;
}

function captureVoiceSlice(
  ctx: CaptureAudioContext,
  played: boolean,
  oscStart = 0,
  bufStart = 0,
): VoiceSnapshot {
  return {
    played,
    oscs: ctx.oscs.slice(oscStart).map((o) => {
      const first = o.connections[0];
      const hasFilter = first instanceof CaptureBiquadFilterNode;
      const gainOps =
        first instanceof CaptureGainNode
          ? first.gain.ops
          : first instanceof CaptureBiquadFilterNode && first.connections[0] instanceof CaptureGainNode
            ? first.connections[0].gain.ops
            : null;
      return {
        type: o.type,
        startedAt: o.startedAt,
        stoppedAt: o.stoppedAt,
        freqOps: o.frequency.ops,
        hasFilter,
        gainOps,
      };
    }),
    noiseCount: ctx.bufs.length - bufStart,
  };
}

function createAudioHarness(seed = 0x65a01): {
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

function makeBossPhaseChange(targetId: number | undefined, toForm = 2, tick = 100): BossPhaseChangeEvent {
  return {
    type: 'boss_phase_change',
    tick,
    targetId: targetId as number,
    kind: 'tidebringer-veilcaster',
    name: 'Veilcaster',
    fromForm: toForm - 1,
    toForm,
    phaseName: `Form ${toForm}`,
    shieldGranted: 200,
  };
}

function makeBossAbility(
  targetId: number | undefined,
  abilityKind: BossAbilityKind,
  phase: BossAbilityPhase,
  value: number,
  counterplayBreak?: boolean,
  tick = 100,
): SoundEngineEvent {
  const base: BossAbilityEvent & { readonly counterplayBreak?: boolean } = {
    type: 'boss_ability',
    tick,
    targetId: targetId as number,
    kind: 'tidebringer-veilcaster',
    abilityKind,
    phase,
    x: 270,
    y: 260,
    value,
    ...(counterplayBreak !== undefined ? { counterplayBreak } : {}),
  };
  return base;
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

// ===========================================================================
// 1. [R65-F3 · P1] PhaserDamageNumberRenderer Crit Priority & Cache Bounds
// ===========================================================================

describe('R65-F3 [P1]: PhaserDamageNumberRenderer crit slot priority & bounded fontSizePx/scale caches', () => {
  it('acquires slots in crit -> normal -> armored priority on pool saturation (both cold and warm pools) without starving crits', () => {
    // 1A. Cold-pool saturation: capacity=4 with 2 armored + 2 normal + 2 crit -> BOTH crits + BOTH normals win; armored dropped
    const coldMock = createMockDamageScene(true, 0);
    const coldRenderer = new PhaserDamageNumberRenderer(coldMock.scene, 4);
    coldRenderer.render([
      makeDamageItem(1, 'armored', { text: '11' }),
      makeDamageItem(2, 'armored', { text: '12' }),
      makeDamageItem(3, 'normal', { text: '31' }),
      makeDamageItem(4, 'normal', { text: '32' }),
      makeDamageItem(5, 'crit', { text: '201' }),
      makeDamageItem(6, 'crit', { text: '202' }),
    ]);

    const visibleCold = coldMock.mainTexts.filter((t) => t.visible);
    expect(visibleCold.length).toBe(4);
    const visibleColdTexts = visibleCold.map((t) => t.text).sort();
    expect(visibleColdTexts).toEqual(['201', '202', '31', '32']);
    expect(visibleCold.filter((t) => t.depth === 39).length).toBe(2);
    expect(visibleCold.filter((t) => t.depth === 37).length).toBe(2);
    expect(coldMock.badgeTexts.filter((b) => b.visible).length).toBe(2);
    coldRenderer.destroy();

    // 1B. Warm-pool saturation: 4 normals already bound on frame 1 -> frame 2 adds 2 crits while normals survive -> BOTH crits displace normals!
    const warmMock = createMockDamageScene(true, 0);
    const warmRenderer = new PhaserDamageNumberRenderer(warmMock.scene, 4);
    const n1 = makeDamageItem(10, 'normal', { text: '41', ageMs: 10 });
    const n2 = makeDamageItem(11, 'normal', { text: '42', ageMs: 20 });
    const n3 = makeDamageItem(12, 'normal', { text: '43', ageMs: 30 });
    const n4 = makeDamageItem(13, 'normal', { text: '44', ageMs: 40 });
    warmRenderer.render([n1, n2, n3, n4]);
    expect(warmMock.mainTexts.filter((t) => t.visible).length).toBe(4);

    warmMock.setTimeNow(16);
    const c1 = makeDamageItem(14, 'crit', { text: '310', ageMs: 0 });
    const c2 = makeDamageItem(15, 'crit', { text: '320', ageMs: 0 });
    warmRenderer.render([
      { ...n1, ageMs: 26 },
      { ...n2, ageMs: 36 },
      { ...n3, ageMs: 46 },
      { ...n4, ageMs: 56 },
      c1,
      c2,
    ]);
    const visibleWarm = warmMock.mainTexts.filter((t) => t.visible);
    expect(visibleWarm.length).toBe(4);
    expect(visibleWarm.some((t) => t.text === '310' && t.depth === 39)).toBe(true);
    expect(visibleWarm.some((t) => t.text === '320' && t.depth === 39)).toBe(true);
    expect(warmMock.badgeTexts.filter((b) => b.visible).length).toBe(2);
    const internals = warmRenderer as unknown as {
      mainSlotById: Map<number, number>;
      badgeSlotById: Map<number, number>;
    };
    expect(internals.mainSlotById.size).toBe(4);
    expect(internals.badgeSlotById.size).toBe(2);
    warmRenderer.destroy();
  });

  it('quantizes and clamps fontSizePx to integer [8, 48] and scale to [0.5, 2.5], bounding metricsCacheByTier <= 41 keys and eliminating fractional texture churn', () => {
    const mock = createMockDamageScene(true, 0);
    const renderer = new PhaserDamageNumberRenderer(mock.scene, 16);
    const internals = renderer as unknown as {
      metricsCacheByTier: readonly [Map<number, unknown>, Map<number, unknown>, Map<number, unknown>];
    };

    // Sweep 150 fractional & extreme fontSizePx values across all 3 tiers + extreme scale values
    const extremeFonts = [
      -100,
      0,
      3.7,
      7.49,
      8.0,
      26.01,
      26.15,
      26.49,
      48.4,
      48.6,
      96.5,
      999,
      Number.NaN,
      Number.POSITIVE_INFINITY,
    ];
    for (let step = 0; step < 150; step += 1) {
      const fractionalPx = 10 + step * 0.27;
      const tiers = ['normal', 'armored', 'crit'] as const;
      const tier = tiers[step % 3]!;
      const fontPx = step < extremeFonts.length ? extremeFonts[step]! : fractionalPx;
      renderer.render([
        makeDamageItem(1000 + step, tier, {
          text: String(50 + (step % 7)),
          fontSizePx: fontPx,
          scale: step % 2 === 0 ? 12.5 : 0.05,
        }),
      ]);
      const activeSlot = mock.mainTexts.find((t) => t.visible);
      expect(activeSlot).toBeDefined();
      expect(activeSlot!.scale).toBeGreaterThanOrEqual(0.5);
      expect(activeSlot!.scale).toBeLessThanOrEqual(2.5);
      const renderedPx = Number.parseFloat(activeSlot!.fontSize);
      expect(Number.isInteger(renderedPx), `fontSize ${activeSlot!.fontSize} must be integer`).toBe(
        true,
      );
      expect(renderedPx).toBeGreaterThanOrEqual(8);
      expect(renderedPx).toBeLessThanOrEqual(48);
    }

    // Strict upper bound: <= 41 integer keys (8..48) in every tier's metrics cache
    for (let t = 0; t < 3; t += 1) {
      const cache = internals.metricsCacheByTier[t]!;
      expect(cache.size, `metricsCacheByTier[${t}].size <= 41`).toBeLessThanOrEqual(41);
      for (const key of cache.keys()) {
        expect(Number.isInteger(key), `metrics key ${key} must be integer`).toBe(true);
        expect(key).toBeGreaterThanOrEqual(8);
        expect(key).toBeLessThanOrEqual(48);
      }
    }

    // Exact clamp assertions on boundary & non-finite inputs
    renderer.clear();
    renderer.render([
      makeDamageItem(5001, 'normal', { text: '1', fontSizePx: 2.3, scale: 0.01 }),
      makeDamageItem(5002, 'normal', { text: '2', fontSizePx: 140.9, scale: 99 }),
      makeDamageItem(5003, 'normal', { text: '3', fontSizePx: Number.NaN, scale: Number.NaN }),
    ]);
    const slotLow = mock.mainTexts.find((t) => t.visible && t.text === '1')!;
    const slotHigh = mock.mainTexts.find((t) => t.visible && t.text === '2')!;
    const slotNan = mock.mainTexts.find((t) => t.visible && t.text === '3')!;
    expect(slotLow.fontSize).toBe('8px');
    expect(slotLow.scale).toBe(0.5);
    expect(slotHigh.fontSize).toBe('48px');
    expect(slotHigh.scale).toBe(2.5);
    expect(slotNan.fontSize).toBe('26px');
    expect(slotNan.scale).toBe(1);

    // Zero redundant setStyle churn on fractional jitter that rounds to the same integer px
    renderer.clear();
    renderer.render([makeDamageItem(6001, 'crit', { text: '240', fontSizePx: 28.05 })]);
    const jitterSlot = mock.mainTexts.find((t) => t.visible && t.text === '240')!;
    const styleCallsBefore = jitterSlot.styleCalls;
    for (const jitterPx of [28.12, 28.25, 28.38, 28.49, 27.51, 27.89]) {
      renderer.render([makeDamageItem(6001, 'crit', { text: '240', fontSizePx: jitterPx })]);
    }
    expect(jitterSlot.styleCalls, 'fractional fontSizePx rounding to 28 must trigger 0 setStyle calls').toBe(
      styleCallsBefore,
    );

    renderer.destroy();
  });
});

// ===========================================================================
// 2. [R65-F4 · P1] Phaser Crit Plate & Protruding '暴击' Tab Dark Backing
// ===========================================================================

describe('R65-F4 [P1]: PhaserDamageNumberRenderer #0E1116 (+2.0px, 0.90*alpha) fill-only outer dark contour on crit plate & tab', () => {
  const COLOR_STROKE = 0x0e1116;
  const COLOR_CRIT_GOLD = 0xffe066;
  const COLOR_CRIT_ACCENT = 0xff6b2b;

  it('paints +2.0px expanded #0E1116 (0.90*alpha) fill-only outer contour strictly BEFORE crit gold border AND BEFORE protruding tab & gold top edge on WebGL & Canvas2D', () => {
    for (const flashIntensity of [0, 1] as const) {
      const mock = createMockDamageScene(true, 0);
      const renderer = new PhaserDamageNumberRenderer(mock.scene, 4);
      const crit = makeDamageItem(101, 'crit', {
        x: 270,
        y: 340,
        text: '148',
        fontSizePx: 28,
        scale: 1,
        alpha: 1,
        tiltRad: 0,
        slashAlpha: 1,
      });
      renderer.render([crit], [], flashIntensity);

      expect(mock.critGfx.strokePathCalls, `WebGL flash=${flashIntensity}: 0 strokePath`).toBe(0);
      expect(mock.baseGfx.strokePathCalls, `WebGL baseGfx flash=${flashIntensity}: 0 strokePath`).toBe(0);

      const COLOR_CRIT_PLATE_BG = 0x120d0a;
      const tris = mock.critGfx.triangles;
      const firstPlateFillIdx = tris.findIndex((t) => t.color === COLOR_CRIT_PLATE_BG);
      expect(firstPlateFillIdx, 'plate obsidian fill rendered').toBeGreaterThan(0);
      const firstGoldPlateIdx = tris.findIndex((t) => t.color === COLOR_CRIT_GOLD && t.alpha === 1);
      expect(firstGoldPlateIdx, 'plate gold border rendered').toBeGreaterThan(firstPlateFillIdx);

      // Plate dark contour: 0x0e1116 @ 0.90 strictly BEFORE plate obsidian fill & gold plate border
      const plateBackTris = tris.filter(
        (t) =>
          t.order < tris[firstPlateFillIdx]!.order &&
          t.color === COLOR_STROKE &&
          Math.abs(t.alpha - 0.9) < 1e-4,
      );
      expect(
        plateBackTris.length,
        `plate outer dark contour (0x0e1116@0.90) must paint before #FFE066 plate border (flash=${flashIntensity})`,
      ).toBeGreaterThanOrEqual(6);

      const plateW = Math.max(58, '148'.length * 28 * 0.68 + 20);
      const plateH = Math.max(30, 28 + 4);
      const halfW = plateW * 0.5;
      const halfH = plateH * 0.5;
      const plateBackBox = boundsOfTriangles(plateBackTris);
      expect(plateBackBox.minX).toBeLessThanOrEqual(270 - halfW - 2.0 + 1e-4);
      expect(plateBackBox.maxX).toBeGreaterThanOrEqual(270 + halfW + 2.0 - 1e-4);
      expect(plateBackBox.minY).toBeLessThanOrEqual(340 - halfH - 2.0 + 1e-4);
      expect(plateBackBox.maxY).toBeGreaterThanOrEqual(340 + halfH + 2.0 - 1e-4);

      // Protruding '暴击' tab fill (0xff6b2b @ 0.96) & top gold edge (0xffe066 @ 1.0 after tab fill)
      const tabFillTris = tris.filter(
        (t) => t.color === COLOR_CRIT_ACCENT && Math.abs(t.alpha - 0.96) < 1e-4,
      );
      expect(tabFillTris.length, 'protruding tab fill triangles').toBe(2);
      const tabFirstOrder = tabFillTris[0]!.order;
      const tabTopGoldTris = tris.filter(
        (t) => t.order > tabFirstOrder && t.color === COLOR_CRIT_GOLD && Math.abs(t.alpha - 1) < 1e-4,
      );
      expect(tabTopGoldTris.length, 'tab gold top edge rendered after tab fill').toBeGreaterThanOrEqual(2);

      // Tab dark contour: 0x0e1116 @ 0.90 positioned around tab strictly BEFORE #FFE066 plate border, #FF6B2B tab & #FFE066 top edge (strict 2-Pass)
      const tabLeft = -halfW + 3;
      const tabRight = -halfW + 39;
      const tabTop = -halfH - 11;
      const tabBottom = -halfH + 1.5;
      const tabBackTris = tris.filter(
        (t) =>
          t.order > tris[firstPlateFillIdx]!.order &&
          t.order < tris[firstGoldPlateIdx]!.order &&
          t.order < tabFirstOrder &&
          t.color === COLOR_STROKE &&
          Math.abs(t.alpha - 0.9) < 1e-4,
      );
      expect(
        tabBackTris.length,
        `tab outer dark contour (0x0e1116@0.90) must paint strictly before #FF6B2B tab & #FFE066 top edge (flash=${flashIntensity})`,
      ).toBeGreaterThanOrEqual(2);

      const tabBackBox = boundsOfTriangles(tabBackTris);
      expect(tabBackBox.minX).toBeLessThanOrEqual(270 + tabLeft - 2.0 + 1e-4);
      expect(tabBackBox.maxX).toBeGreaterThanOrEqual(270 + tabRight + 2.0 - 1e-4);
      expect(tabBackBox.minY).toBeLessThanOrEqual(340 + tabTop - 2.0 + 1e-4);
      expect(tabBackBox.maxY).toBeGreaterThanOrEqual(340 + tabBottom + 2.0 - 1e-4);

      // Linear alpha scaling at alpha = 0.5 -> backing alpha = 0.45
      renderer.render([{ ...crit, alpha: 0.5 }], [], flashIntensity);
      const halfAlphaBackTris = mock.critGfx.triangles.filter(
        (t) => t.color === COLOR_STROKE && Math.abs(t.alpha - 0.45) < 1e-4,
      );
      expect(halfAlphaBackTris.length).toBeGreaterThanOrEqual(8);

      renderer.destroy();
    }

    // Canvas2D fallback: both plate & tab dark contours use fillPath (NOT strokePath!) strictly before gold border / tab fill
    const fbMock = createMockDamageScene(false, 0);
    const fbRenderer = new PhaserDamageNumberRenderer(fbMock.scene, 4);
    fbRenderer.render([makeDamageItem(102, 'crit', { x: 270, y: 340, text: '148', alpha: 1 })], [], 0);

    const fbDarkFills = fbMock.critGfx.fills.filter(
      (f) => f.color === COLOR_STROKE && Math.abs(f.alpha - 0.9) < 1e-4,
    );
    expect(fbDarkFills.length, 'Canvas2D fallback must emit 2 fill-only dark contours (plate + tab)').toBe(2);
    const fbGoldStroke = fbMock.critGfx.strokes.find((s) => s.color === COLOR_CRIT_GOLD);
    const fbTabFill = fbMock.critGfx.fills.find(
      (f) => f.color === COLOR_CRIT_ACCENT && Math.abs(f.alpha - 0.96) < 1e-4,
    );
    expect(fbGoldStroke).toBeDefined();
    expect(fbTabFill).toBeDefined();
    expect(fbDarkFills[0]!.order).toBeLessThan(fbGoldStroke!.order);
    expect(fbDarkFills[1]!.order).toBeLessThan(fbTabFill!.order);
    const fbTabBox = boundsOfPoints(fbDarkFills[1]!.points);
    const fbTabFgBox = boundsOfPoints(fbTabFill!.points);
    expect(fbTabBox.minX).toBeLessThanOrEqual(fbTabFgBox.minX - 2.0 + 1e-4);
    expect(fbTabBox.maxX).toBeGreaterThanOrEqual(fbTabFgBox.maxX + 2.0 - 1e-4);
    expect(fbTabBox.minY).toBeLessThanOrEqual(fbTabFgBox.minY - 2.0 + 1e-4);
    expect(fbTabBox.maxY).toBeGreaterThanOrEqual(fbTabFgBox.maxY + 2.0 - 1e-4);
    fbRenderer.destroy();
  });

  it('clears exact float & 8-bit WCAG 1.4.11 CR >= 3.05:1 over #4e5460, #4e5460+2xWarderON, #bc8025, and #fffdf7 with Flash-OFF/ON monotonicity and zero polyScratch allocations', () => {
    const warderFillRgb = unpackHex(ASH_WARDER_FLASH_TEAL_HEX);
    const bulwarkPeak = fillBulwarkAuraVisualTone(
      createBulwarkAuraToneScratch(),
      true,
      1.0,
      (1000 / BULWARK_AURA_PULSE_HZ) * 0.25,
    );
    const bulwarkFillRgb = unpackHex(bulwarkPeak.fillColor);

    const apply2xLayer = (
      baseHex: number,
      layerRgb: RgbTuple,
      layerAlpha: number,
    ): { readonly f: RgbTuple; readonly b8: RgbTuple } => {
      let f = unpackHex(baseHex);
      let b8 = unpackHex(baseHex);
      for (let i = 0; i < 2; i += 1) {
        f = blendFloat(layerRgb, layerAlpha, f);
        b8 = blend8Bit(layerRgb, layerAlpha, b8);
      }
      return { f, b8 };
    };

    const surfaces: ReadonlyArray<{
      readonly label: string;
      readonly f: RgbTuple;
      readonly b8: RgbTuple;
    }> = [
      { label: '#4e5460', f: unpackHex(0x4e5460), b8: unpackHex(0x4e5460) },
      {
        label: '#4e5460+2xWarderON',
        ...apply2xLayer(0x4e5460, warderFillRgb, ASH_WARDER_AURA_MAX_FILL_ALPHA),
      },
      {
        label: '#4e5460+2xBulwarkON',
        ...apply2xLayer(0x4e5460, bulwarkFillRgb, bulwarkPeak.fillAlpha),
      },
      { label: '#bc8025', f: unpackHex(0xbc8025), b8: unpackHex(0xbc8025) },
      { label: '#fffdf7', f: unpackHex(0xfffdf7), b8: unpackHex(0xfffdf7) },
    ];

    const backRgb = unpackHex(COLOR_STROKE);
    const tabRgb = unpackHex(COLOR_CRIT_ACCENT);
    const goldRgb = unpackHex(COLOR_CRIT_GOLD);
    const backAlpha = 0.9;

    for (const surf of surfaces) {
      const bkF = blendFloat(backRgb, backAlpha, surf.f);
      const bk8 = blend8Bit(backRgb, backAlpha, surf.b8);

      // 1. Protruding '暴击' tab (#FF6B2B @ 0.96) over #0E1116 @ 0.90 backing
      const tabOutF = blendFloat(tabRgb, 0.96, bkF);
      const tabOut8 = blend8Bit(tabRgb, 0.96, bk8);
      const tabCrF = contrastRatio(rgbLum(tabOutF), rgbLum(bkF));
      const tabCr8 = contrastRatio(rgbLum(tabOut8), rgbLum(bk8));
      expect(tabCrF, `tab float CR over ${surf.label}`).toBeGreaterThanOrEqual(3.05);
      expect(tabCr8, `tab 8-bit CR over ${surf.label}`).toBeGreaterThanOrEqual(3.05);

      // 2. Crit plate gold border & tab top edge (#FFE066 @ 1.0) over #0E1116 @ 0.90 backing
      const goldOutF = blendFloat(goldRgb, 1.0, bkF);
      const goldOut8 = blend8Bit(goldRgb, 1.0, bk8);
      const goldCrF = contrastRatio(rgbLum(goldOutF), rgbLum(bkF));
      const goldCr8 = contrastRatio(rgbLum(goldOut8), rgbLum(bk8));
      expect(goldCrF, `gold border float CR over ${surf.label}`).toBeGreaterThanOrEqual(3.05);
      expect(goldCr8, `gold border 8-bit CR over ${surf.label}`).toBeGreaterThanOrEqual(3.05);

      // 3. Dark backing contour itself separates cleanly from bright surfaces (#bc8025, #fffdf7)
      if (surf.label === '#bc8025' || surf.label === '#fffdf7') {
        expect(contrastRatio(rgbLum(bkF), rgbLum(surf.f)), `backing vs ${surf.label} float`).toBeGreaterThanOrEqual(
          3.05,
        );
        expect(contrastRatio(rgbLum(bk8), rgbLum(surf.b8)), `backing vs ${surf.label} 8-bit`).toBeGreaterThanOrEqual(
          3.05,
        );
      }
    }

    // Verify drawCritBackdrop reuses polyScratch with zero array allocations
    const src = readFileSync(resolve(process.cwd(), 'src/render/phaserDamageNumbers.ts'), 'utf8');
    const body = extractMethodBody(src, 'private drawCritBackdrop(');
    expect(body).not.toMatch(/\bnew\s+(?:Float64Array|Float32Array|Array)\b/);
  });
});

// ===========================================================================
// 3. [R65-F6 · P2] HordeSpecialFxController Preserve Active bright===true Slot
// ===========================================================================

describe('R65-F6 [P2]: HordeSpecialFxController preserves active bright===true burst on pool saturation', () => {
  const flashOn100: AccessibilitySettings = {
    ...DEFAULT_ACCESSIBILITY,
    flashEnabled: true,
    flashIntensity: 1.0,
  };

  it('preserves the active bright===true slot across all 4 pools when flooded with !bright bursts during 340ms cooldown, drops incoming !bright on all-bright saturation [R72-F7], and still evicts oldest slot on incoming bright===true', () => {
    // Pool 1: Spitter (cap 16)
    const fxSpit = new HordeSpecialFxController();
    fxSpit.triggerSpitterAttack(999, 120, 270, 820, flashOn100, 'acid');
    expect(fxSpit.getActiveSpitsView()[0]!.bright).toBe(true);
    fxSpit.update(50, flashOn100);
    for (let i = 0; i < MAX_ACID_SPIT_BOLTS * 2; i += 1) {
      fxSpit.triggerSpitterAttack(100 + i * 5, 160, 270, 820, flashOn100, 'acid');
    }
    const activeSpits = fxSpit.getActiveSpitsView();
    expect(activeSpits.length).toBe(MAX_ACID_SPIT_BOLTS);
    const preservedSpit = activeSpits.find((b) => b.sourceX === 999);
    expect(preservedSpit, 'active bright spit must survive dim pool saturation').toBeDefined();
    expect(preservedSpit!.bright).toBe(true);

    // Pool 2: Splitter (cap 12)
    const fxSplit = new HordeSpecialFxController();
    fxSplit.triggerSplitterRupture(888, 300, 16, flashOn100, 3);
    expect(fxSplit.getActiveSplitsView()[0]!.bright).toBe(true);
    fxSplit.update(40, flashOn100);
    for (let i = 0; i < MAX_SPLIT_POD_BURSTS * 2; i += 1) {
      fxSplit.triggerSplitterRupture(100 + i * 5, 320, 16, flashOn100, 3);
    }
    const activeSplits = fxSplit.getActiveSplitsView();
    expect(activeSplits.length).toBe(MAX_SPLIT_POD_BURSTS);
    const preservedSplit = activeSplits.find((b) => b.x === 888);
    expect(preservedSplit, 'active bright split must survive dim pool saturation').toBeDefined();
    expect(preservedSplit!.bright).toBe(true);

    // Pool 3: Volatile (cap 10)
    const fxVol = new HordeSpecialFxController();
    fxVol.triggerVolatileDetonation(777, 260, 18, flashOn100, 12);
    expect(fxVol.getActiveVolatileDetonationsView()[0]!.bright).toBe(true);
    fxVol.update(40, flashOn100);
    for (let i = 0; i < MAX_VOLATILE_DETONATIONS * 2; i += 1) {
      fxVol.triggerVolatileDetonation(100 + i * 5, 280, 18, flashOn100, 8);
    }
    const activeVols = fxVol.getActiveVolatileDetonationsView();
    expect(activeVols.length).toBe(MAX_VOLATILE_DETONATIONS);
    const preservedVol = activeVols.find((b) => b.x === 777);
    expect(preservedVol, 'active bright volatile must survive dim pool saturation').toBeDefined();
    expect(preservedVol!.bright).toBe(true);

    // Pool 4: Enrage (cap 10)
    const fxEnr = new HordeSpecialFxController();
    fxEnr.triggerEnrageIgnition(666, 310, 18, flashOn100);
    expect(fxEnr.getActiveEnrageIgnitionsView()[0]!.bright).toBe(true);
    fxEnr.update(50, flashOn100);
    for (let i = 0; i < MAX_ENRAGE_IGNITIONS * 2; i += 1) {
      fxEnr.triggerEnrageIgnition(100 + i * 5, 330, 18, flashOn100);
    }
    const activeEnrs = fxEnr.getActiveEnrageIgnitionsView();
    expect(activeEnrs.length).toBe(MAX_ENRAGE_IGNITIONS);
    const preservedEnr = activeEnrs.find((p) => p.x === 666);
    expect(preservedEnr, 'active bright enrage must survive dim pool saturation').toBeDefined();
    expect(preservedEnr!.bright).toBe(true);

    // Incoming bright===true after 340ms cooldown evicts oldest overall slot cleanly (spit life=400ms > 340ms!)
    const fxBrightEvict = new HordeSpecialFxController();
    fxBrightEvict.triggerSpitterAttack(999, 120, 270, 820, flashOn100, 'acid'); // t=0, bright=true
    fxBrightEvict.update(10, flashOn100);
    for (let i = 0; i < MAX_ACID_SPIT_BOLTS - 1; i += 1) {
      fxBrightEvict.triggerSpitterAttack(100 + i * 5, 160, 270, 820, flashOn100, 'acid'); // t=10, dim
    }
    // Advance 330ms -> total 340ms (< 400ms ACID_SPIT_LIFE_MS), cooldown === 0!
    expect(HORDE_BRIGHT_COOLDOWN_MS).toBeLessThan(ACID_SPIT_LIFE_MS);
    fxBrightEvict.update(330, flashOn100);
    expect(fxBrightEvict.getActiveSpitsView().length).toBe(MAX_ACID_SPIT_BOLTS);
    fxBrightEvict.triggerSpitterAttack(555, 140, 270, 820, flashOn100, 'heat'); // incomingBright=true!
    const afterIncomingBright = fxBrightEvict.getActiveSpitsView();
    expect(afterIncomingBright.length).toBe(MAX_ACID_SPIT_BOLTS);
    expect(afterIncomingBright.some((b) => b.sourceX === 999)).toBe(false); // oldest slot evicted by new bright
    expect(afterIncomingBright.find((b) => b.sourceX === 555)?.bright).toBe(true);

    // All-dim pool FIFO eviction: prime global cooldown on enrage so spit pool holds 100% dim slots,
    // verify oldest-elapsed then FIFO spawnSeq eviction still holds cleanly
    const fxAllDim = new HordeSpecialFxController();
    fxAllDim.triggerEnrageIgnition(270, 360, 18, flashOn100); // arms 340ms global bright cd
    fxAllDim.update(10, flashOn100);
    fxAllDim.triggerSpitterAttack(701, 120, 270, 820, flashOn100, 'acid'); // oldest dim (elapsed=30 after update)
    expect(fxAllDim.getActiveSpitsView()[0]!.bright).toBe(false);
    fxAllDim.update(30, flashOn100);
    for (let i = 0; i < MAX_ACID_SPIT_BOLTS; i += 1) {
      fxAllDim.triggerSpitterAttack(800 + i * 5, 160, 270, 820, flashOn100, 'acid'); // all dim
    }
    expect(fxAllDim.getActiveSpitsView().length).toBe(MAX_ACID_SPIT_BOLTS);
    expect(fxAllDim.getActiveSpitsView().every((b) => !b.bright)).toBe(true);
    expect(fxAllDim.getActiveSpitsView().some((b) => b.sourceX === 701)).toBe(false); // oldest elapsed dim evicted
    fxAllDim.triggerSpitterAttack(950, 160, 270, 820, flashOn100, 'acid');
    expect(fxAllDim.getActiveSpitsView().some((b) => b.sourceX === 800)).toBe(false); // FIFO oldest same-frame dim evicted
    expect(fxAllDim.getActiveSpitsView().some((b) => b.sourceX === 950)).toBe(true);

    // [R72-F7] All-bright pool strict dim-only eviction when !incomingBright:
    // drops incoming throttled !bright burst cleanly instead of evicting any active bright slot,
    // while an incoming bright===true burst after cooldown still evicts the oldest bright slot!
    const fxAllBright = new HordeSpecialFxController();
    for (let i = 0; i < MAX_ACID_SPIT_BOLTS; i += 1) {
      fxAllBright.triggerSpitterAttack(200 + i * 5, 160, 270, 820, flashOn100, 'acid');
    }
    const spitMeta = (
      fxAllBright as unknown as {
        spitMeta: Array<{
          active: boolean;
          elapsedMs: number;
          spawnSeq: number;
          bright: boolean;
          impactBrightEvaluated: boolean;
        }>;
      }
    ).spitMeta;
    for (let i = 0; i < MAX_ACID_SPIT_BOLTS; i += 1) {
      spitMeta[i]!.bright = true;
      spitMeta[i]!.elapsedMs = i === 3 ? 50 : 10; // slot 3 (sourceX = 215) is oldest
      spitMeta[i]!.impactBrightEvaluated = true;
    }
    fxAllBright.triggerSpitterAttack(444, 150, 270, 820, flashOn100, 'acid'); // incomingBright=false -> dropped
    expect(fxAllBright.getActiveSpitsView().length).toBe(MAX_ACID_SPIT_BOLTS);
    expect(fxAllBright.getActiveSpitsView().some((b) => b.sourceX === 215)).toBe(true);
    expect(fxAllBright.getActiveSpitsView().some((b) => b.sourceX === 444)).toBe(false);

    // After 340ms cooldown drains, incoming bright===true burst evicts oldest bright slot 3 (sourceX = 215)
    fxAllBright.update(HORDE_BRIGHT_COOLDOWN_MS, flashOn100);
    fxAllBright.triggerSpitterAttack(556, 150, 270, 820, flashOn100, 'acid'); // incomingBright=true
    expect(fxAllBright.getActiveSpitsView().length).toBe(MAX_ACID_SPIT_BOLTS);
    expect(fxAllBright.getActiveSpitsView().some((b) => b.sourceX === 215)).toBe(false);
    expect(fxAllBright.getActiveSpitsView().find((b) => b.sourceX === 556)?.bright).toBe(true);
  });
});

// ===========================================================================
// 4. [R64-F2] + [R65-D1] Per-targetId Tether Suppression & counterplayBreak
// ===========================================================================

describe('R64-F2 & R65-D1: Per-targetId boss tether suppression & explicit counterplayBreak flag', () => {
  it('[R64-F2] scopes boss_phase_change and shield_tether(value>0) lock suppression per-targetId using pre-allocated Int32Array scratch (zero GC)', () => {
    // 1. Boss A (101) phase change + Boss B (202) tether break -> MUST play Boss B's tether break (both orders!)
    for (const reversed of [false, true] as const) {
      const { engine } = createAudioHarness(0x64f201);
      const breakSpy = vi.spyOn(engine, 'playBossTetherBreak');
      const phaseSpy = vi.spyOn(engine, 'playBossPhaseChange');
      const events: SoundEngineEvent[] = reversed
        ? [
            makeBossAbility(202, 'shield_tether', 'trigger', 0),
            makeBossPhaseChange(101, 2),
          ]
        : [
            makeBossPhaseChange(101, 2),
            makeBossAbility(202, 'shield_tether', 'trigger', 0),
          ];
      engine.consumeSimEvents(events);
      expect(phaseSpy).toHaveBeenCalledTimes(1);
      expect(
        breakSpy,
        `Boss A (101) phase change must NOT suppress Boss B (202) tether break (reversed=${reversed})`,
      ).toHaveBeenCalledTimes(1);
      engine.dispose();
    }

    // 2. Boss A (101) tether re-lock (value=2) + Boss B (202) tether break (value=0) -> MUST play BOTH!
    for (const reversed of [false, true] as const) {
      const { engine } = createAudioHarness(0x64f202);
      const breakSpy = vi.spyOn(engine, 'playBossTetherBreak');
      const abilitySpy = vi.spyOn(engine, 'playBossAbility');
      const events: SoundEngineEvent[] = reversed
        ? [
            makeBossAbility(202, 'shield_tether', 'trigger', 0),
            makeBossAbility(101, 'shield_tether', 'trigger', 2),
          ]
        : [
            makeBossAbility(101, 'shield_tether', 'trigger', 2),
            makeBossAbility(202, 'shield_tether', 'trigger', 0),
          ];
      engine.consumeSimEvents(events);
      expect(abilitySpy).toHaveBeenCalledTimes(1);
      expect(
        breakSpy,
        `Boss A (101) tether lock must NOT suppress Boss B (202) tether break (reversed=${reversed})`,
      ).toHaveBeenCalledTimes(1);
      engine.dispose();
    }

    // 3. Same Boss A (101) phase change OR re-lock + Boss A (101) break -> STILL suppressed (0 calls)
    const { engine: sameEng } = createAudioHarness(0x64f203);
    const sameBreakSpy = vi.spyOn(sameEng, 'playBossTetherBreak');
    sameEng.consumeSimEvents([
      makeBossPhaseChange(101, 2),
      makeBossAbility(101, 'shield_tether', 'trigger', 0),
    ]);
    sameEng.consumeSimEvents([
      makeBossAbility(101, 'shield_tether', 'trigger', 0),
      makeBossAbility(101, 'shield_tether', 'trigger', 2),
    ]);
    expect(sameBreakSpy).toHaveBeenCalledTimes(0);
    sameEng.dispose();

    // 4. targetId === undefined handled safely via fallback sentinel -1
    const { engine: undefEng } = createAudioHarness(0x64f204);
    const undefBreakSpy = vi.spyOn(undefEng, 'playBossTetherBreak');
    // Both undefined -> suppressed
    undefEng.consumeSimEvents([
      makeBossPhaseChange(undefined, 2),
      makeBossAbility(undefined, 'shield_tether', 'trigger', 0),
    ]);
    // Phase undefined + break concrete -> fail-safe suppressed
    undefEng.consumeSimEvents([
      makeBossPhaseChange(undefined, 2),
      makeBossAbility(202, 'shield_tether', 'trigger', 0),
    ]);
    // Phase concrete + break undefined -> fail-safe suppressed
    undefEng.consumeSimEvents([
      makeBossPhaseChange(101, 2),
      makeBossAbility(undefined, 'shield_tether', 'trigger', 0),
    ]);
    expect(undefBreakSpy).toHaveBeenCalledTimes(0);

    // Standalone break with targetId === undefined (no phase/lock/turret_hit) -> plays cleanly!
    undefEng.consumeSimEvents([makeBossAbility(undefined, 'shield_tether', 'trigger', 0)]);
    expect(undefBreakSpy).toHaveBeenCalledTimes(1);
    undefEng.dispose();
  });

  it('[R65-D1] honors explicit counterplayBreak===true (allow) and counterplayBreak===false (suppress) while keeping counterplayBreak===undefined fallback intact', () => {
    // 1. counterplayBreak === true: explicitly plays EVEN with turret_hit (no kill) or same-boss phase_change / re-lock
    const h1 = createAudioHarness(0x65d101);
    const spy1 = vi.spyOn(h1.engine, 'playBossTetherBreak');
    h1.engine.consumeSimEvents([
      makeTurretHit(100),
      makeBossAbility(101, 'shield_tether', 'trigger', 0, true, 100),
    ]);
    expect(spy1, 'counterplayBreak===true must allow break even with turret_hit & 0 kills').toHaveBeenCalledTimes(1);
    h1.engine.dispose();

    const h2 = createAudioHarness(0x65d102);
    const spy2 = vi.spyOn(h2.engine, 'playBossTetherBreak');
    h2.engine.consumeSimEvents([
      makeBossPhaseChange(101, 2, 101),
      makeBossAbility(101, 'shield_tether', 'trigger', 0, true, 101),
    ]);
    expect(spy2, 'counterplayBreak===true must allow break even alongside boss_phase_change').toHaveBeenCalledTimes(1);
    h2.engine.dispose();

    // 2. counterplayBreak === false: explicitly suppresses EVEN with unrelated trash kill in same tick OR standalone (#14 Aegis absorbed breach!)
    const h3 = createAudioHarness(0x65d103);
    const spy3 = vi.spyOn(h3.engine, 'playBossTetherBreak');
    const abSpy3 = vi.spyOn(h3.engine, 'playBossAbility');
    h3.engine.consumeSimEvents([
      makeKill(false, 102),
      makeBossAbility(101, 'shield_tether', 'trigger', 0, false, 102),
    ]);
    expect(spy3, 'counterplayBreak===false must suppress even when unrelated enemy died same tick').toHaveBeenCalledTimes(0);
    expect(abSpy3, 'counterplayBreak===false must not fall through to playBossAbility').toHaveBeenCalledTimes(0);
    h3.engine.dispose();

    const h4 = createAudioHarness(0x65d104);
    const spy4 = vi.spyOn(h4.engine, 'playBossTetherBreak');
    h4.engine.consumeSimEvents([
      makeBossAbility(101, 'shield_tether', 'trigger', 0, false, 103),
    ]);
    expect(spy4, 'counterplayBreak===false must suppress even with no turret_hit (Aegis absorbed breach)').toHaveBeenCalledTimes(0);
    h4.engine.dispose();

    // 3. Mixed batch: Boss A counterplayBreak=false + Boss B counterplayBreak=true -> plays once
    const h5 = createAudioHarness(0x65d105);
    const spy5 = vi.spyOn(h5.engine, 'playBossTetherBreak');
    h5.engine.consumeSimEvents([
      makeBossAbility(101, 'shield_tether', 'trigger', 0, false, 104),
      makeBossAbility(202, 'shield_tether', 'trigger', 0, true, 104),
    ]);
    expect(spy5).toHaveBeenCalledTimes(1);
    h5.engine.dispose();

    // 4. Static zero-GC check: fixed pre-allocated Int32Array scratch on engine & zero heap alloc in consumeSimEvents
    const { engine } = createAudioHarness(0x65d106);
    const internals = engine as unknown as {
      bossPhaseTargetIdsScratch?: unknown;
      bossTetherLockTargetIdsScratch?: unknown;
      bossTetherBreakTargetIdsScratch?: unknown;
    };
    expect(internals.bossPhaseTargetIdsScratch).toBeInstanceOf(Int32Array);
    expect(internals.bossTetherLockTargetIdsScratch).toBeInstanceOf(Int32Array);
    expect(internals.bossTetherBreakTargetIdsScratch).toBeInstanceOf(Int32Array);
    engine.dispose();
  });
});

// ===========================================================================
// 5. [R64-F5] Zero-GC Pooling of playTideChime() & playUpgradeSelect()
// ===========================================================================

describe('R64-F5: Zero-GC pooling of playTideChime() & playUpgradeSelect() with bit-exact acoustic parity', () => {
  interface RenderVoiceSpyTarget {
    renderVoice(tones: readonly unknown[], noises: readonly unknown[], slot: unknown): boolean;
  }

  // Exact pre-refactor acoustic snapshots derived from unmodified src/audio/soundEngine.ts @ c364341
  const EXPECTED_TIDE_CHIME_SNAPSHOT: VoiceSnapshot = {
    played: true,
    oscs: [
      {
        type: 'sine',
        startedAt: 1.0,
        stoppedAt: 1.0 + 0.38 + 0.005,
        freqOps: [{ op: 'set', value: 440, time: 1.0 }],
        hasFilter: false,
        gainOps: [
          { op: 'set', value: 0, time: 1.0 },
          { op: 'lin', value: Math.pow(10, -9 / 20) * 0.7, time: 1.0 + 0.01 },
          { op: 'exp', value: 0.0001, time: 1.0 + 0.38 - 0.005 },
          { op: 'lin', value: 0, time: 1.0 + 0.38 },
        ],
      },
      {
        type: 'sine',
        startedAt: 1.0,
        stoppedAt: 1.0 + 0.38 + 0.005,
        freqOps: [{ op: 'set', value: 660, time: 1.0 }],
        hasFilter: false,
        gainOps: [
          { op: 'set', value: 0, time: 1.0 },
          { op: 'lin', value: Math.pow(10, -9 / 20) * 0.45, time: 1.0 + 0.01 },
          { op: 'exp', value: 0.0001, time: 1.0 + 0.38 - 0.005 },
          { op: 'lin', value: 0, time: 1.0 + 0.38 },
        ],
      },
    ],
    noiseCount: 0,
  };

  const EXPECTED_UPGRADE_SELECT_SNAPSHOT: VoiceSnapshot = {
    played: true,
    oscs: [
      {
        type: 'triangle',
        startedAt: 1.0,
        stoppedAt: 1.0 + 0.09 + 0.005,
        freqOps: [
          { op: 'set', value: 520, time: 1.0 },
          { op: 'exp', value: 780, time: 1.0 + 0.09 },
        ],
        hasFilter: false,
        gainOps: [
          { op: 'set', value: 0, time: 1.0 },
          { op: 'lin', value: Math.pow(10, -8 / 20) * 0.85, time: 1.0 + 0.001 },
          { op: 'exp', value: 0.0001, time: 1.0 + 0.09 - 0.005 },
          { op: 'lin', value: 0, time: 1.0 + 0.09 },
        ],
      },
    ],
    noiseCount: 0,
  };

  it('passes identical pooled tonesViews/noisesViews & toneScratchPool element references into renderVoice across repeated calls', () => {
    const { ctx, engine } = createAudioHarness(0x64f501);
    const spyTarget = engine as unknown as RenderVoiceSpyTarget;
    const renderSpy = vi.spyOn(spyTarget, 'renderVoice');

    // playTideChime x2
    expect(engine.playTideChime()).toBe(true);
    ctx.currentTime += 0.5;
    expect(engine.playTideChime()).toBe(true);

    // playUpgradeSelect x2
    ctx.currentTime += 0.5;
    expect(engine.playUpgradeSelect()).toBe(true);
    ctx.currentTime += 0.5;
    expect(engine.playUpgradeSelect()).toBe(true);

    expect(renderSpy).toHaveBeenCalledTimes(4);
    const [tideTones1, tideNoises1] = renderSpy.mock.calls[0]!;
    const [tideTones2, tideNoises2] = renderSpy.mock.calls[1]!;
    const [upgTones1, upgNoises1] = renderSpy.mock.calls[2]!;
    const [upgTones2, upgNoises2] = renderSpy.mock.calls[3]!;

    expect(tideTones1.length).toBe(2);
    expect(tideNoises1.length).toBe(0);
    expect(Object.is(tideTones1, tideTones2), 'playTideChime reuses pooled tonesViews[2]').toBe(true);
    expect(Object.is(tideNoises1, tideNoises2), 'playTideChime reuses pooled noisesViews[0]').toBe(true);
    expect(Object.is(tideTones1[0], tideTones2[0]), 'playTideChime reuses toneScratchPool[0]').toBe(true);
    expect(Object.is(tideTones1[1], tideTones2[1]), 'playTideChime reuses toneScratchPool[1]').toBe(true);

    expect(upgTones1.length).toBe(1);
    expect(upgNoises1.length).toBe(0);
    expect(Object.is(upgTones1, upgTones2), 'playUpgradeSelect reuses pooled tonesViews[1]').toBe(true);
    expect(Object.is(upgNoises1, upgNoises2), 'playUpgradeSelect reuses pooled noisesViews[0]').toBe(true);
    expect(Object.is(upgTones1[0], upgTones2[0]), 'playUpgradeSelect reuses toneScratchPool[0]').toBe(true);

    // Shared pool slots across both methods
    expect(Object.is(tideNoises1, upgNoises1), 'both methods share pooled noisesViews[0]').toBe(true);
    expect(Object.is(tideTones1[0], upgTones1[0]), 'both methods share toneScratchPool[0]').toBe(true);

    engine.dispose();

    // Static check: zero inline renderVoice([...]) allocations in playTideChime / playUpgradeSelect
    const src = readFileSync(resolve(process.cwd(), 'src/audio/soundEngine.ts'), 'utf8');
    const tideBody = extractMethodBody(src, 'playTideChime(');
    const upgradeBody = extractMethodBody(src, 'playUpgradeSelect(');
    expect(tideBody).not.toMatch(/this\.renderVoice\s*\(\s*\[/);
    expect(upgradeBody).not.toMatch(/this\.renderVoice\s*\(\s*\[/);
    expect(src).not.toMatch(/this\.renderVoice\s*\(\s*\[/);
  });

  it('preserves 100% bit-exact acoustic output for playTideChime() & playUpgradeSelect() cleanly and after filtered/offset Boss SFX (zero scratch leakage)', () => {
    // 1. Clean fresh-instance bit-exact parity
    const hTide = createAudioHarness(0x64f502);
    const tidePlayed = hTide.engine.playTideChime();
    expect(captureVoiceSlice(hTide.ctx, tidePlayed)).toEqual(EXPECTED_TIDE_CHIME_SNAPSHOT);
    hTide.engine.dispose();

    const hUpg = createAudioHarness(0x64f503);
    const upgPlayed = hUpg.engine.playUpgradeSelect();
    expect(captureVoiceSlice(hUpg.ctx, upgPlayed)).toEqual(EXPECTED_UPGRADE_SELECT_SNAPSHOT);
    hUpg.engine.dispose();

    // 2. Anti-leakage after playBossClimaxDeath (populates filters, endHz, midHz, offsets, sustain, 4 noises)
    const hMix = createAudioHarness(0x64f504);
    expect(hMix.engine.playBossClimaxDeath()).toBe(true);

    hMix.ctx.currentTime = 1.0; // reset to match exact timestamps after climax
    // Actually advance clock cleanly to t=5.0 so voices don't collide, then verify exact shifted ops
    hMix.ctx.currentTime = 5.0;
    const oscStart1 = hMix.ctx.oscs.length;
    const bufStart1 = hMix.ctx.bufs.length;
    expect(hMix.engine.playTideChime()).toBe(true);
    const postClimaxTide = captureVoiceSlice(hMix.ctx, true, oscStart1, bufStart1);
    expect(postClimaxTide.noiseCount).toBe(0);
    expect(postClimaxTide.oscs.length).toBe(2);
    expect(postClimaxTide.oscs[0]!.hasFilter).toBe(false);
    expect(postClimaxTide.oscs[1]!.hasFilter).toBe(false);
    expect(postClimaxTide.oscs[0]!.freqOps).toEqual([{ op: 'set', value: 440, time: 5.0 }]);
    expect(postClimaxTide.oscs[1]!.freqOps).toEqual([{ op: 'set', value: 660, time: 5.0 }]);
    expect(postClimaxTide.oscs[0]!.startedAt).toBe(5.0);
    expect(postClimaxTide.oscs[0]!.stoppedAt).toBe(5.0 + 0.38 + 0.005);

    hMix.ctx.currentTime = 6.0;
    const oscStart2 = hMix.ctx.oscs.length;
    const bufStart2 = hMix.ctx.bufs.length;
    expect(hMix.engine.playUpgradeSelect()).toBe(true);
    const postClimaxUpg = captureVoiceSlice(hMix.ctx, true, oscStart2, bufStart2);
    expect(postClimaxUpg.noiseCount).toBe(0);
    expect(postClimaxUpg.oscs.length).toBe(1);
    expect(postClimaxUpg.oscs[0]!.hasFilter).toBe(false);
    expect(postClimaxUpg.oscs[0]!.freqOps).toEqual([
      { op: 'set', value: 520, time: 6.0 },
      { op: 'exp', value: 780, time: 6.0 + 0.09 },
    ]);
    expect(postClimaxUpg.oscs[0]!.startedAt).toBe(6.0);
    expect(postClimaxUpg.oscs[0]!.stoppedAt).toBe(6.0 + 0.09 + 0.005);

    hMix.engine.dispose();
  });
});
