import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { TURRET_DELIVERIES, type TurretDelivery } from '../src/data/types.ts';
import {
  BLADE_PHASE_COOLDOWN_MS,
  MAX_VOICES,
  MORTAR_DETONATE_COOLDOWN_MS,
  ProceduralSoundEngine,
  isTurretDelivery,
  resolveTurretDelivery,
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
import {
  TURRET_FEEL_SAFETY_CAPS,
  TURRET_VISUALS_ASPHALT_HEX,
  drawBurnZone,
  drawDeliveryProjectile,
  drawTurretBarrelProfile,
  getTurretFeelProfile,
  resolveBurnZoneVisualTone,
  resolveTurretThermalPalette,
  type BurnZoneSnapshot,
  type DeliveryProjectileSnapshot,
  type GraphicsLike,
  type ReturningBladePhase,
} from '../src/render/index.ts';

// ---------------------------------------------------------------------------
// WCAG 1.4.11 & Relative Luminance Helpers
// ---------------------------------------------------------------------------

const ASPHALT_HEX = TURRET_VISUALS_ASPHALT_HEX; // 0x25282f

function srgbChannelToLinear(channel8Bit: number): number {
  const s = channel8Bit / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance(hex: number): number {
  const r = (hex >>> 16) & 0xff;
  const g = (hex >>> 8) & 0xff;
  const b = hex & 0xff;
  return (
    0.2126 * srgbChannelToLinear(r) +
    0.7152 * srgbChannelToLinear(g) +
    0.0722 * srgbChannelToLinear(b)
  );
}

function blendOverBg(fgHex: number, alpha: number, bgHex: number): number {
  const a = Math.max(0, Math.min(1, alpha));
  const r = Math.round(((fgHex >>> 16) & 0xff) * a + ((bgHex >>> 16) & 0xff) * (1 - a));
  const g = Math.round(((fgHex >>> 8) & 0xff) * a + ((bgHex >>> 8) & 0xff) * (1 - a));
  const b = Math.round((fgHex & 0xff) * a + (bgHex & 0xff) * (1 - a));
  return ((r << 16) | (g << 8) | b) >>> 0;
}

function wcagContrastRatio(fgHex: number, bgHex: number): number {
  const l1 = relativeLuminance(fgHex);
  const l2 = relativeLuminance(bgHex);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function blendedLuminance(fgHex: number, alpha: number, bgHex = ASPHALT_HEX): number {
  return relativeLuminance(blendOverBg(fgHex, alpha, bgHex));
}

function blendedContrastRatio(fgHex: number, alpha: number, bgHex = ASPHALT_HEX): number {
  return wcagContrastRatio(blendOverBg(fgHex, alpha, bgHex), bgHex);
}

// ---------------------------------------------------------------------------
// Minimal Mock WebAudio Context for Sound Engine Verification
// ---------------------------------------------------------------------------

interface ParamOpRecord {
  readonly op: string;
  readonly value: number;
  readonly time: number;
  readonly previousValue: number;
  readonly previousTime: number | null;
}

class MockAudioParam implements AudioParamLike {
  value: number;
  readonly ops: ParamOpRecord[] = [];
  private lastVal: number;
  private lastTime: number | null = null;
  private readonly sink: ParamOpRecord[];

  constructor(initialValue: number, sink: ParamOpRecord[]) {
    this.value = initialValue;
    this.lastVal = initialValue;
    this.sink = sink;
  }

  private record(op: string, value: number, time: number): void {
    const entry: ParamOpRecord = {
      op,
      value,
      time,
      previousValue: this.lastVal,
      previousTime: this.lastTime,
    };
    this.ops.push(entry);
    this.sink.push(entry);
    if (op !== 'cancelScheduledValues') {
      this.value = value;
      this.lastVal = value;
      this.lastTime = time;
    }
  }

  setValueAtTime(value: number, startTime: number): void {
    this.record('setValueAtTime', value, startTime);
  }

  linearRampToValueAtTime(value: number, endTime: number): void {
    this.record('linearRampToValueAtTime', value, endTime);
  }

  exponentialRampToValueAtTime(value: number, endTime: number): void {
    if (!Number.isFinite(value) || value <= 0) {
      throw new RangeError(`exponentialRampToValueAtTime target must be > 0, got ${value}`);
    }
    if (!Number.isFinite(this.lastVal) || this.lastVal <= 0) {
      throw new RangeError(`exponentialRampToValueAtTime start must be > 0, got ${this.lastVal}`);
    }
    this.record('exponentialRampToValueAtTime', value, endTime);
  }

  cancelScheduledValues(cancelTime: number): void {
    this.record('cancelScheduledValues', Number.NaN, cancelTime);
  }
}

class MockAudioNode implements AudioNodeLike {
  readonly connections: AudioNodeLike[] = [];
  disconnectCount = 0;

  connect(destination: AudioNodeLike): AudioNodeLike {
    this.connections.push(destination);
    return destination;
  }

  disconnect(): void {
    this.disconnectCount += 1;
  }
}

class MockGainNode extends MockAudioNode implements GainNodeLike {
  readonly gain: MockAudioParam;
  constructor(sink: ParamOpRecord[]) {
    super();
    this.gain = new MockAudioParam(1, sink);
  }
}

class MockBiquadFilterNode extends MockAudioNode implements BiquadFilterNodeLike {
  type: BiquadFilterType = 'lowpass';
  readonly frequency: MockAudioParam;
  readonly Q: MockAudioParam;
  constructor(sink: ParamOpRecord[]) {
    super();
    this.frequency = new MockAudioParam(350, sink);
    this.Q = new MockAudioParam(1, sink);
  }
}

class MockCompressorNode extends MockAudioNode implements DynamicsCompressorNodeLike {
  readonly threshold: MockAudioParam;
  readonly knee: MockAudioParam;
  readonly ratio: MockAudioParam;
  readonly attack: MockAudioParam;
  readonly release: MockAudioParam;
  constructor(sink: ParamOpRecord[]) {
    super();
    this.threshold = new MockAudioParam(-24, sink);
    this.knee = new MockAudioParam(30, sink);
    this.ratio = new MockAudioParam(12, sink);
    this.attack = new MockAudioParam(0.003, sink);
    this.release = new MockAudioParam(0.25, sink);
  }
}

class MockAudioBuffer implements AudioBufferLike {
  readonly length: number;
  readonly sampleRate: number;
  private readonly data: Float32Array;
  constructor(length: number, sampleRate: number) {
    this.length = length;
    this.sampleRate = sampleRate;
    this.data = new Float32Array(length);
  }
  getChannelData(): Float32Array {
    return this.data;
  }
}

class MockOscillatorNode extends MockAudioNode implements OscillatorNodeLike {
  type: OscillatorType = 'sine';
  readonly frequency: MockAudioParam;
  onended: (() => unknown) | null = null;
  startedAt: number | null = null;
  stoppedAt: number | null = null;
  stopCalls = 0;
  private ended = false;
  constructor(sink: ParamOpRecord[]) {
    super();
    this.frequency = new MockAudioParam(440, sink);
  }
  start(when = 0): void {
    this.startedAt = when;
  }
  stop(when = 0): void {
    this.stopCalls += 1;
    this.stoppedAt = when;
  }
  triggerEnded(): void {
    if (this.ended) return;
    this.ended = true;
    this.onended?.();
  }
}

class MockBufferSourceNode extends MockAudioNode implements AudioBufferSourceNodeLike {
  buffer: AudioBufferLike | null = null;
  loop = false;
  onended: (() => unknown) | null = null;
  startedAt: number | null = null;
  stoppedAt: number | null = null;
  stopCalls = 0;
  private ended = false;
  start(when = 0): void {
    this.startedAt = when;
  }
  stop(when = 0): void {
    this.stopCalls += 1;
    this.stoppedAt = when;
  }
  triggerEnded(): void {
    if (this.ended) return;
    this.ended = true;
    this.onended?.();
  }
}

class MockAudioContext implements AudioContextLike {
  state: AudioContextStateLike;
  currentTime = 0;
  readonly sampleRate = 44100;
  readonly destination = new MockAudioNode();
  readonly oscillators: MockOscillatorNode[] = [];
  readonly bufferSources: MockBufferSourceNode[] = [];
  readonly filters: MockBiquadFilterNode[] = [];
  readonly gains: MockGainNode[] = [];
  readonly buffers: MockAudioBuffer[] = [];
  readonly allParamOps: ParamOpRecord[] = [];
  closeCalls = 0;

  constructor(initialState: AudioContextStateLike = 'running') {
    this.state = initialState;
  }

  advanceTime(deltaSec: number): void {
    this.currentTime += deltaSec;
  }

  triggerAllEnded(): void {
    for (const o of this.oscillators) o.triggerEnded();
    for (const b of this.bufferSources) b.triggerEnded();
  }

  totalNodeCount(): number {
    return (
      this.oscillators.length +
      this.bufferSources.length +
      this.filters.length +
      this.gains.length
    );
  }

  resume(): Promise<void> {
    if (this.state === 'suspended' || this.state === 'interrupted') {
      this.state = 'running';
    }
    return Promise.resolve();
  }

  close(): Promise<void> {
    this.closeCalls += 1;
    this.state = 'closed';
    return Promise.resolve();
  }

  createOscillator(): MockOscillatorNode {
    const node = new MockOscillatorNode(this.allParamOps);
    this.oscillators.push(node);
    return node;
  }

  createGain(): MockGainNode {
    const node = new MockGainNode(this.allParamOps);
    this.gains.push(node);
    return node;
  }

  createBiquadFilter(): MockBiquadFilterNode {
    const node = new MockBiquadFilterNode(this.allParamOps);
    this.filters.push(node);
    return node;
  }

  createBuffer(_channels: number, length: number, sampleRate: number): MockAudioBuffer {
    const buf = new MockAudioBuffer(length, sampleRate);
    this.buffers.push(buf);
    return buf;
  }

  createBufferSource(): MockBufferSourceNode {
    const node = new MockBufferSourceNode();
    this.bufferSources.push(node);
    return node;
  }

  createDynamicsCompressor(): MockCompressorNode {
    return new MockCompressorNode(this.allParamOps);
  }
}

// ---------------------------------------------------------------------------
// Recording Graphics Spy with Forbidden Earcut/Circle Method Traps
// ---------------------------------------------------------------------------

interface RecordedTriangle {
  readonly color: number;
  readonly alpha: number;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
}

class RecordingGraphics implements GraphicsLike {
  readonly triangles: RecordedTriangle[] = [];
  readonly fillStyles: Array<{ readonly color: number; readonly alpha: number }> = [];
  readonly forbiddenCalls: string[] = [];
  private currentFillColor = 0xffffff;
  private currentFillAlpha = 1;

  fillStyle(color: number, alpha = 1): this {
    this.currentFillColor = color;
    this.currentFillAlpha = alpha;
    this.fillStyles.push({ color, alpha });
    return this;
  }

  lineStyle(_lineWidth: number, _color: number, _alpha = 1): this {
    return this;
  }

  fillRect(x: number, y: number, w: number, h: number): this {
    this.fillTriangle(x, y, x + w, y, x + w, y + h);
    this.fillTriangle(x, y, x + w, y + h, x, y + h);
    return this;
  }

  fillTriangle(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ): this {
    this.triangles.push({
      color: this.currentFillColor,
      alpha: this.currentFillAlpha,
      x0,
      y0,
      x1,
      y1,
      x2,
      y2,
    });
    return this;
  }

  beginPath(): this {
    return this;
  }

  moveTo(_x: number, _y: number): this {
    return this;
  }

  lineTo(_x: number, _y: number): this {
    return this;
  }

  strokePath(): this {
    return this;
  }

  // Forbidden Phaser earcut / circle / rounded-rect API traps
  arc(): this {
    this.forbiddenCalls.push('arc');
    return this;
  }

  fillCircle(): this {
    this.forbiddenCalls.push('fillCircle');
    return this;
  }

  strokeCircle(): this {
    this.forbiddenCalls.push('strokeCircle');
    return this;
  }

  fillRoundedRect(): this {
    this.forbiddenCalls.push('fillRoundedRect');
    return this;
  }

  strokeRoundedRect(): this {
    this.forbiddenCalls.push('strokeRoundedRect');
    return this;
  }

  fillPath(): this {
    this.forbiddenCalls.push('fillPath');
    return this;
  }

  bounds(): {
    readonly minX: number;
    readonly maxX: number;
    readonly minY: number;
    readonly maxY: number;
    readonly width: number;
    readonly height: number;
  } {
    let minX = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    for (const tri of this.triangles) {
      for (const x of [tri.x0, tri.x1, tri.x2]) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
      }
      for (const y of [tri.y0, tri.y1, tri.y2]) {
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
    return {
      minX,
      maxX,
      minY,
      maxY,
      width: maxX - minX,
      height: maxY - minY,
    };
  }

  maxBlendedLuminance(bgHex = ASPHALT_HEX): number {
    let maxLum = 0;
    for (const tri of this.triangles) {
      const lum = blendedLuminance(tri.color, tri.alpha, bgHex);
      if (lum > maxLum) {
        maxLum = lum;
      }
    }
    return maxLum;
  }

  assertAllFinite(): void {
    for (const tri of this.triangles) {
      expect(Number.isFinite(tri.x0)).toBe(true);
      expect(Number.isFinite(tri.y0)).toBe(true);
      expect(Number.isFinite(tri.x1)).toBe(true);
      expect(Number.isFinite(tri.y1)).toBe(true);
      expect(Number.isFinite(tri.x2)).toBe(true);
      expect(Number.isFinite(tri.y2)).toBe(true);
      expect(Number.isFinite(tri.alpha)).toBe(true);
      expect(tri.alpha).toBeGreaterThanOrEqual(0);
      expect(tri.alpha).toBeLessThanOrEqual(1);
    }
  }
}

// ===========================================================================
// PART 1 — Procedural 6-Turret WebAudio Feel
// ===========================================================================

describe('Part 1: 6-Turret Procedural WebAudio Feel', () => {
  it('resolves turret delivery identifiers safely from turret IDs, legacy aliases, and deliveries', () => {
    const cases: ReadonlyArray<readonly [string, TurretDelivery]> = [
      ['ashrain', 'rapid_stream'],
      ['rapid_stream', 'rapid_stream'],
      ['autocannon', 'rapid_stream'],
      ['ridgebreaker', 'pierce_slug'],
      ['pierce_slug', 'pierce_slug'],
      ['heavy_cannon', 'pierce_slug'],
      ['mawbore', 'breach_scatter'],
      ['breach_scatter', 'breach_scatter'],
      ['scattergun', 'breach_scatter'],
      ['ashlance', 'escalating_lance'],
      ['escalating_lance', 'escalating_lance'],
      ['pierce_lance', 'escalating_lance'],
      ['cinderlob', 'delayed_mortar'],
      ['delayed_mortar', 'delayed_mortar'],
      ['incendiary_mortar', 'delayed_mortar'],
      ['tidereel', 'returning_blade'],
      ['returning_blade', 'returning_blade'],
      ['boomerang_blade', 'returning_blade'],
      ['unknown', 'rapid_stream'],
    ];

    for (const [raw, expected] of cases) {
      expect(resolveTurretDelivery(raw)).toBe(expected);
    }
    for (const d of TURRET_DELIVERIES) {
      expect(isTurretDelivery(d)).toBe(true);
    }
    expect(isTurretDelivery('unknown')).toBe(false);
    expect(isTurretDelivery(null)).toBe(false);
  });

  it('produces 6 unmistakable, distinct acoustic fire signatures via playTurretFire and playFire(..., delivery)', () => {
    const ctx = new MockAudioContext();
    const engine = new ProceduralSoundEngine({
      contextFactory: () => ctx,
      seed: 20261130,
    });
    engine.unlock();
    ctx.advanceTime(1.0);

    const whiteBuf = ctx.buffers[0];
    const pinkBuf = ctx.buffers[1];
    expect(whiteBuf).toBeDefined();
    expect(pinkBuf).toBeDefined();

    interface DeliverySignature {
      readonly oscShapes: readonly OscillatorType[];
      readonly primaryStartHz: number;
      readonly primaryEndHz: number;
      readonly filterTypes: readonly BiquadFilterType[];
      readonly maxFilterQ: number;
      readonly noiseColors: readonly ('white' | 'pink')[];
      readonly durationMs: number;
      readonly combinedPeak: number;
      readonly fingerprint: string;
    }

    const signatures = new Map<TurretDelivery, DeliverySignature>();

    for (const delivery of TURRET_DELIVERIES) {
      const oscStart = ctx.oscillators.length;
      const bufStart = ctx.bufferSources.length;
      const fltStart = ctx.filters.length;
      const gainStart = ctx.gains.length;

      expect(engine.playTurretFire(delivery, false, 0.3)).toBe(true);

      const oscs = ctx.oscillators.slice(oscStart);
      const bufs = ctx.bufferSources.slice(bufStart);
      const flts = ctx.filters.slice(fltStart);
      const gains = ctx.gains.slice(gainStart);

      expect(oscs.length).toBeGreaterThanOrEqual(1);
      expect(gains.length).toBeGreaterThanOrEqual(1);

      let combinedPeak = 0;
      for (const g of gains) {
        const peak = g.gain.ops[1]?.value ?? 0;
        expect(peak).toBeGreaterThan(0);
        expect(peak).toBeLessThan(0.5);
        combinedPeak += peak;
      }
      expect(combinedPeak).toBeGreaterThan(0.1);
      expect(combinedPeak).toBeLessThan(0.85);

      const osc0 = oscs[0]!;
      const primaryStartHz = osc0.frequency.ops[0]?.value ?? 0;
      const primaryEndHz = osc0.frequency.ops[1]?.value ?? primaryStartHz;
      const durationMs = Math.round(((osc0.stoppedAt ?? 0) - (osc0.startedAt ?? 0) - 0.005) * 1000);
      const oscShapes = oscs.map((o) => o.type);
      const filterTypes = flts.map((f) => f.type);
      const maxFilterQ = flts.reduce((m, f) => Math.max(m, f.Q.value), 0);
      const noiseColors = bufs.map((b) => (b.buffer === pinkBuf ? 'pink' : 'white'));

      const fingerprint = [
        oscShapes.join('+'),
        filterTypes.join('+'),
        noiseColors.join('+') || 'none',
        `dur:${durationMs}`,
      ].join('|');

      signatures.set(delivery, {
        oscShapes,
        primaryStartHz,
        primaryEndHz,
        filterTypes,
        maxFilterQ,
        noiseColors,
        durationMs,
        combinedPeak,
        fingerprint,
      });
    }

    // All 6 turret deliveries have pairwise distinct acoustic signatures
    const uniqueFingerprints = new Set(Array.from(signatures.values(), (s) => s.fingerprint));
    expect(uniqueFingerprints.size).toBe(6);

    // Acoustic recipe assertions matching design specs
    const rapid = signatures.get('rapid_stream')!;
    expect(rapid.oscShapes).toEqual(['triangle']);
    expect(rapid.durationMs).toBe(60);

    const slug = signatures.get('pierce_slug')!;
    expect(slug.primaryStartHz).toBeGreaterThanOrEqual(110 * 0.95);
    expect(slug.primaryStartHz).toBeLessThanOrEqual(110 * 1.05);
    expect(slug.primaryEndHz).toBeGreaterThanOrEqual(42 * 0.95);
    expect(slug.primaryEndHz).toBeLessThanOrEqual(42 * 1.05);
    expect(slug.maxFilterQ).toBeGreaterThanOrEqual(4.0); // metallic high-Q rail crack

    const scatter = signatures.get('breach_scatter')!;
    expect(scatter.primaryStartHz).toBeGreaterThanOrEqual(140 * 0.95);
    expect(scatter.primaryStartHz).toBeLessThanOrEqual(140 * 1.05);
    expect(scatter.primaryEndHz).toBeGreaterThanOrEqual(38 * 0.95);
    expect(scatter.primaryEndHz).toBeLessThanOrEqual(38 * 1.05);
    expect(scatter.noiseColors).toEqual(['white', 'pink']); // broadband + chesty sub-boom

    const lance = signatures.get('escalating_lance')!;
    expect(lance.oscShapes).toEqual(['sawtooth', 'square']);
    expect(lance.primaryStartHz).toBeGreaterThanOrEqual(1400 * 0.95);
    expect(lance.primaryStartHz).toBeLessThanOrEqual(1400 * 1.05);
    expect(lance.primaryEndHz).toBeGreaterThanOrEqual(420 * 0.95);
    expect(lance.primaryEndHz).toBeLessThanOrEqual(420 * 1.05);

    const mortar = signatures.get('delayed_mortar')!;
    expect(mortar.primaryStartHz).toBeGreaterThanOrEqual(190 * 0.95);
    expect(mortar.primaryStartHz).toBeLessThanOrEqual(190 * 1.05);
    expect(mortar.primaryEndHz).toBeGreaterThanOrEqual(68 * 0.95);
    expect(mortar.primaryEndHz).toBeLessThanOrEqual(68 * 1.05);

    const blade = signatures.get('returning_blade')!;
    expect(blade.noiseColors).toEqual(['pink']);
    expect(blade.oscShapes).toEqual(['triangle', 'sine']);

    // Redline rapid_stream adds brighter metallic chamber snap overtone
    ctx.triggerAllEnded();
    ctx.advanceTime(0.2);
    const redlineOscStart = ctx.oscillators.length;
    const redlineFltStart = ctx.filters.length;
    expect(engine.playFire('ashrain', 0.8, true, 'rapid_stream')).toBe(true);
    expect(ctx.oscillators.length - redlineOscStart).toBe(2);
    expect(ctx.filters[redlineFltStart]?.frequency.ops[0]?.value ?? 0).toBeGreaterThan(2100);

    // Every voice gain satisfies exponential ramp iron law & 5ms anti-click tail to 0
    for (const g of ctx.gains.slice(2)) {
      const ops = g.gain.ops;
      const prev = ops[ops.length - 2];
      const last = ops[ops.length - 1];
      expect(prev?.op).toBe('exponentialRampToValueAtTime');
      expect(prev?.value).toBeGreaterThanOrEqual(0.0001);
      expect(last?.op).toBe('linearRampToValueAtTime');
      expect(last?.value).toBe(0);
      expect((last?.time ?? 0) - (prev?.time ?? 0)).toBeCloseTo(0.005, 5);
    }
  });

  it('synthesizes playMortarDetonate (intensity & radius) and playBladeHoverOrReturn/playBladeReturn with distinct cues and throttles', () => {
    const ctx = new MockAudioContext();
    const engine = new ProceduralSoundEngine({
      contextFactory: () => ctx,
      seed: 31415,
    });
    engine.unlock();
    ctx.advanceTime(1.0);

    // 1. Mortar detonation: deep resonant blast + staggered crackling cinder tail
    const detOsc0 = ctx.oscillators.length;
    const detBuf0 = ctx.bufferSources.length;
    const detGain0 = ctx.gains.length;
    expect(engine.playMortarDetonate(1.0)).toBe(true);

    const detOscs = ctx.oscillators.slice(detOsc0);
    const detBufs = ctx.bufferSources.slice(detBuf0);
    const detGains = ctx.gains.slice(detGain0);

    expect(detOscs.length).toBe(2);
    expect(detOscs[0]?.type).toBe('sine');
    expect(detOscs[0]?.frequency.ops[0]?.value ?? 0).toBeLessThan(110);
    expect(detOscs[0]?.frequency.ops[1]?.value ?? 999).toBeLessThan(36);
    expect(detBufs.length).toBe(3); // pink rumble + 2 staggered crackling cinder tails
    const baseT = detBufs[0]?.startedAt ?? 0;
    expect((detBufs[1]?.startedAt ?? 0) - baseT).toBeCloseTo(0.075, 4);
    expect((detBufs[2]?.startedAt ?? 0) - baseT).toBeCloseTo(0.17, 4);
    // Simultaneous t=0 layers stay cleanly non-clipping (< 0.85)
    const t0Peak =
      (detGains[0]?.gain.ops[1]?.value ?? 0) +
      (detGains[1]?.gain.ops[1]?.value ?? 0) +
      (detGains[2]?.gain.ops[1]?.value ?? 0);
    expect(t0Peak).toBeGreaterThan(0.35);
    expect(t0Peak).toBeLessThan(0.85);

    // Cooldown throttles rapid duplicate detonations within MORTAR_DETONATE_COOLDOWN_MS (90ms)
    expect(MORTAR_DETONATE_COOLDOWN_MS).toBe(90);
    ctx.advanceTime(0.05);
    expect(engine.playMortarDetonate(70)).toBe(false);
    ctx.advanceTime(0.05); // 100ms >= 90ms; accepts blastRadius = 70 smoothly
    expect(engine.playMortarDetonate(70)).toBe(true);

    // 2. Returning blade hover vs return cues are distinct and throttled
    expect(BLADE_PHASE_COOLDOWN_MS).toBe(110);
    ctx.triggerAllEnded();
    ctx.advanceTime(0.5);

    const hoverOsc0 = ctx.oscillators.length;
    expect(engine.playBladeHoverOrReturn('hover')).toBe(true);
    const hoverOscs = ctx.oscillators.slice(hoverOsc0);
    expect(hoverOscs.length).toBe(2);
    expect(hoverOscs.map((o) => o.type)).toEqual(['triangle', 'triangle']);
    // Rhythmic double-pulse hover spacing (+85ms)
    expect((hoverOscs[1]?.startedAt ?? 0) - (hoverOscs[0]?.startedAt ?? 0)).toBeCloseTo(0.085, 4);

    // Rapid hover repeat throttled within 110ms
    ctx.advanceTime(0.06);
    expect(engine.playBladeHoverOrReturn('hover')).toBe(false);

    // Return cue uses independent phase key & rising metallic doppler sweep
    const retOsc0 = ctx.oscillators.length;
    expect(engine.playBladeReturn()).toBe(true);
    const retOscs = ctx.oscillators.slice(retOsc0);
    expect(retOscs.map((o) => o.type)).toEqual(['sawtooth', 'sine']);
    expect(retOscs[0]?.frequency.ops[1]?.value ?? 0).toBeGreaterThan(
      retOscs[0]?.frequency.ops[0]?.value ?? 9999,
    );

    // Event dispatch via consumeSimEvents
    ctx.triggerAllEnded();
    ctx.advanceTime(0.25);
    const beforeEvents = engine.getTelemetry().playedCount;
    engine.consumeSimEvents([
      { type: 'mortar_detonate', tick: 10, radius: 70 },
      { type: 'blade_phase', tick: 11, phase: 'hover' },
      { type: 'blade_return', tick: 12 },
    ]);
    expect(engine.getTelemetry().playedCount - beforeEvents).toBe(3);
  });

  it('honors maxVoices=16 cap, per-cue throttles, mute/volume, suspended/missing AudioContext, and clean dispose()', () => {
    // Headless / missing AudioContext never throws
    const headless = new ProceduralSoundEngine();
    for (const d of TURRET_DELIVERIES) {
      expect(() => headless.playTurretFire(d, true, 0.8)).not.toThrow();
      expect(headless.playTurretFire(d, true, 0.8)).toBe(false);
    }
    expect(headless.playMortarDetonate(70)).toBe(false);
    expect(headless.playBladeHoverOrReturn('hover')).toBe(false);
    expect(headless.playBladeReturn()).toBe(false);
    expect(() => headless.dispose()).not.toThrow();

    // Suspended context that stays suspended does not allocate voice nodes
    const suspendedCtx = new MockAudioContext('suspended');
    suspendedCtx.resume = () => new Promise<void>(() => {});
    const suspendedEngine = new ProceduralSoundEngine({ contextFactory: () => suspendedCtx });
    suspendedEngine.unlock();
    expect(suspendedEngine.playTurretFire('pierce_slug')).toBe(false);
    expect(suspendedEngine.playMortarDetonate()).toBe(false);
    expect(suspendedEngine.playBladeReturn()).toBe(false);
    expect(suspendedCtx.oscillators.length).toBe(0);

    // Running context: saturate maxVoices = 16 hard cap across all 6 turret cues
    const ctx = new MockAudioContext('running');
    const engine = new ProceduralSoundEngine({ contextFactory: () => ctx, seed: 777 });
    engine.unlock();

    // Rapid spam within throttle window is rejected
    expect(engine.playTurretFire('pierce_slug')).toBe(true);
    expect(engine.playTurretFire('pierce_slug')).toBe(false);

    // Fill all 16 voices cleanly by stepping past 80ms cooldown while voices remain alive (dur >= 155ms..240ms)
    ctx.triggerAllEnded();
    ctx.advanceTime(0.5);
    const longDeliveries: readonly TurretDelivery[] = [
      'pierce_slug',
      'breach_scatter',
      'returning_blade',
      'delayed_mortar',
      'escalating_lance',
    ];
    for (let round = 0; round < 4; round += 1) {
      for (const d of longDeliveries) {
        engine.playTurretFire(d);
      }
      ctx.advanceTime(0.085);
    }
    // Never exceeds MAX_VOICES (16)
    expect(engine.getTelemetry().activeVoices).toBeLessThanOrEqual(MAX_VOICES);

    // Strict maxVoices enforcement with exact saturation check
    const capCtx = new MockAudioContext('running');
    const capEngine = new ProceduralSoundEngine({
      contextFactory: () => capCtx,
      maxVoices: 3,
      seed: 888,
    });
    capEngine.unlock();
    expect(capEngine.playTurretFire('pierce_slug')).toBe(true);
    expect(capEngine.playTurretFire('breach_scatter')).toBe(true);
    expect(capEngine.playTurretFire('returning_blade')).toBe(true);
    expect(capEngine.getTelemetry().activeVoices).toBe(3);
    // 4th priority-1 voice is blocked by maxVoices cap
    expect(capEngine.playTurretFire('delayed_mortar')).toBe(false);
    expect(capEngine.getTelemetry().activeVoices).toBe(3);
    // Priority-2 mortar detonation preempts a priority-1 voice while respecting maxVoices = 3
    expect(capEngine.playMortarDetonate(1.0)).toBe(true);
    expect(capEngine.getTelemetry().activeVoices).toBe(3);

    // Mute state allocates zero nodes
    capCtx.triggerAllEnded();
    capCtx.advanceTime(0.5);
    capEngine.setMuted(true);
    const mutedBaseline = capCtx.totalNodeCount();
    expect(capEngine.playTurretFire('pierce_slug')).toBe(false);
    expect(capEngine.playMortarDetonate()).toBe(false);
    expect(capEngine.playBladeHoverOrReturn('hover')).toBe(false);
    expect(capCtx.totalNodeCount()).toBe(mutedBaseline);

    // Dispose stops active voices, closes context, and prevents further playback
    capEngine.setMuted(false);
    const liveOscIdx = capCtx.oscillators.length;
    expect(capEngine.playMortarDetonate()).toBe(true);
    const liveOsc = capCtx.oscillators[liveOscIdx]!;
    const stopsBefore = liveOsc.stopCalls;

    capEngine.dispose();
    expect(liveOsc.stopCalls).toBeGreaterThan(stopsBefore);
    expect(liveOsc.disconnectCount).toBeGreaterThanOrEqual(1);
    expect(capCtx.closeCalls).toBe(1);
    expect(capEngine.getTelemetry().activeVoices).toBe(0);
    expect(capEngine.playTurretFire('rapid_stream')).toBe(false);
    expect(capEngine.playMortarDetonate()).toBe(false);
    expect(capEngine.playBladeReturn()).toBe(false);
  });
});

// ===========================================================================
// PART 2 — Procedural 6-Turret Visuals, Zero-Earcut & WCAG Monotonicity
// ===========================================================================

describe('Part 2: 6-Turret Visual Renderers, Zero-Earcut Discipline & WCAG Monotonicity', () => {
  it('source module turretVisuals.ts contains zero forbidden Phaser earcut/circle/fillPath calls', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/render/turretVisuals.ts'), 'utf8');
    const forbidden = /\.\s*(arc|fillCircle|strokeCircle|fillRoundedRect|strokeRoundedRect|fillPath)\s*\(/g;
    expect(src.match(forbidden)).toBeNull();
  });

  it('draws all 6 distinct turret barrel profiles with zero forbidden calls, recoil kickback, and WCAG-safe monotonic thermal glow', () => {
    const silhouettes = new Map<
      TurretDelivery,
      { readonly triCount: number; readonly width: number; readonly height: number }
    >();

    for (const delivery of TURRET_DELIVERIES) {
      // 1. Standard draw aiming straight up (-PI/2)
      const g = new RecordingGraphics();
      drawTurretBarrelProfile(g, 270, 820, -Math.PI / 2, 0, delivery, 0.78, true, true, 1.0);
      expect(g.forbiddenCalls).toEqual([]);
      expect(g.triangles.length).toBeGreaterThanOrEqual(12);
      g.assertAllFinite();

      const b = g.bounds();
      silhouettes.set(delivery, {
        triCount: g.triangles.length,
        width: b.width,
        height: b.height,
      });

      // 2. Recoil kickback shifts barrel downward (+Y) when aiming up (-PI/2)
      const gRecoil = new RecordingGraphics();
      drawTurretBarrelProfile(gRecoil, 270, 820, -Math.PI / 2, 8, delivery, 0.78, true, true, 1.0);
      expect(gRecoil.forbiddenCalls).toEqual([]);
      const bRecoil = gRecoil.bounds();
      expect(bRecoil.minY).toBeGreaterThan(b.minY + 4);

      // 3. Monotonic luminance lum(0%) <= lum(50%) <= lum(100%) and WCAG >= 3.0:1 across heat states
      for (const [heatRatio, inRedline] of [
        [0.15, false],
        [0.55, false],
        [0.8, true],
        [0.95, false],
      ] as const) {
        const g0 = new RecordingGraphics();
        const g50 = new RecordingGraphics();
        const g100 = new RecordingGraphics();

        drawTurretBarrelProfile(g0, 270, 820, -Math.PI / 2, 0, delivery, heatRatio, inRedline, false, 0);
        drawTurretBarrelProfile(g50, 270, 820, -Math.PI / 2, 0, delivery, heatRatio, inRedline, true, 0.5);
        drawTurretBarrelProfile(g100, 270, 820, -Math.PI / 2, 0, delivery, heatRatio, inRedline, true, 1.0);

        expect(g0.forbiddenCalls).toEqual([]);
        expect(g50.forbiddenCalls).toEqual([]);
        expect(g100.forbiddenCalls).toEqual([]);

        // Verify thermal palette directly
        const t0 = resolveTurretThermalPalette(heatRatio, inRedline, false, 0);
        const t50 = resolveTurretThermalPalette(heatRatio, inRedline, true, 0.5);
        const t100 = resolveTurretThermalPalette(heatRatio, inRedline, true, 1.0);

        const lum0 = blendedLuminance(t0.color, t0.alpha, ASPHALT_HEX);
        const lum50 = blendedLuminance(t50.color, t50.alpha, ASPHALT_HEX);
        const lum100 = blendedLuminance(t100.color, t100.alpha, ASPHALT_HEX);

        expect(blendedContrastRatio(t0.color, t0.alpha, ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
        expect(blendedContrastRatio(t50.color, t50.alpha, ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
        expect(blendedContrastRatio(t100.color, t100.alpha, ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
        expect(blendedContrastRatio(t0.accentColor, t0.accentAlpha, ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
        expect(lum0).toBeLessThanOrEqual(lum50 + 1e-6);
        expect(lum50).toBeLessThanOrEqual(lum100 + 1e-6);

        // Verify rendered peak triangle luminance also satisfies monotonicity & WCAG >= 3.0:1
        const peak0 = g0.maxBlendedLuminance(ASPHALT_HEX);
        const peak50 = g50.maxBlendedLuminance(ASPHALT_HEX);
        const peak100 = g100.maxBlendedLuminance(ASPHALT_HEX);
        expect(peak0).toBeLessThanOrEqual(peak50 + 1e-6);
        expect(peak50).toBeLessThanOrEqual(peak100 + 1e-6);
      }
    }

    // Distinct recognizable geometric footprints across turret archetypes
    const lance = silhouettes.get('escalating_lance')!;
    const scatter = silhouettes.get('breach_scatter')!;
    const mortar = silhouettes.get('delayed_mortar')!;
    const slug = silhouettes.get('pierce_slug')!;
    expect(lance.height).toBeGreaterThan(mortar.height + 12); // ultra-long needle vs stubby mortar
    expect(slug.height).toBeGreaterThan(scatter.height + 10); // long railgun vs short shotgun
    expect(scatter.width).toBeGreaterThan(lance.width + 10); // wide flared maw vs slender spear
  });

  it('renders all 6 delivery projectile styles cleanly with zero forbidden calls, lance pierce escalation, mortar arc+reticle, and hot returning sawblade phases', () => {
    const baseProj: DeliveryProjectileSnapshot = {
      x: 270,
      y: 440,
      vx: 0,
      vy: -900,
      radius: 6,
      isCrit: false,
      inRedline: false,
      piercedCount: 0,
    };

    // 1. All 6 deliveries render zero-earcut finite triangles with WCAG >= 3.0:1 & monotonic flash luminance
    for (const delivery of TURRET_DELIVERIES) {
      const proj: DeliveryProjectileSnapshot = {
        ...baseProj,
        delivery,
        targetX: 270,
        targetY: 260,
        blastRadius: 70,
        fuseProgress: 0.5,
        bladePhase: 'outbound',
      };

      const g0 = new RecordingGraphics();
      const g50 = new RecordingGraphics();
      const g100 = new RecordingGraphics();

      drawDeliveryProjectile(g0, proj, false, 0, 250);
      drawDeliveryProjectile(g50, proj, true, 0.5, 250);
      drawDeliveryProjectile(g100, proj, true, 1.0, 250);

      for (const g of [g0, g50, g100]) {
        expect(g.forbiddenCalls).toEqual([]);
        expect(g.triangles.length).toBeGreaterThanOrEqual(4);
        g.assertAllFinite();
      }

      const l0 = g0.maxBlendedLuminance(ASPHALT_HEX);
      const l50 = g50.maxBlendedLuminance(ASPHALT_HEX);
      const l100 = g100.maxBlendedLuminance(ASPHALT_HEX);
      const cr0 = (l0 + 0.05) / (relativeLuminance(ASPHALT_HEX) + 0.05);
      expect(cr0).toBeGreaterThanOrEqual(3.0);
      expect(l0).toBeLessThanOrEqual(l50 + 1e-6);
      expect(l50).toBeLessThanOrEqual(l100 + 1e-6);
    }

    // 2. escalating_lance intensifies with piercedCount (more chevrons + longer spear + amber-gold escalation)
    const gLance0 = new RecordingGraphics();
    const gLance3 = new RecordingGraphics();
    drawDeliveryProjectile(gLance0, { ...baseProj, delivery: 'escalating_lance', piercedCount: 0 }, true, 1, 100);
    drawDeliveryProjectile(gLance3, { ...baseProj, delivery: 'escalating_lance', piercedCount: 3 }, true, 1, 100);
    expect(gLance3.triangles.length).toBeGreaterThan(gLance0.triangles.length);
    expect(gLance3.bounds().height).toBeGreaterThan(gLance0.bounds().height + 8);

    // 3. delayed_mortar: parabolic mid-arc scaling + ground impact reticle spanning exact blastRadius
    const blastRadius = 70;
    const gMortarStart = new RecordingGraphics();
    const gMortarApex = new RecordingGraphics();
    drawDeliveryProjectile(
      gMortarStart,
      { ...baseProj, delivery: 'delayed_mortar', x: 270, y: 600, targetX: 270, targetY: 220, blastRadius, fuseProgress: 0.0 },
      true,
      1,
      200,
    );
    drawDeliveryProjectile(
      gMortarApex,
      { ...baseProj, delivery: 'delayed_mortar', x: 270, y: 410, targetX: 270, targetY: 220, blastRadius, fuseProgress: 0.5 },
      true,
      1,
      200,
    );
    expect(gMortarApex.forbiddenCalls).toEqual([]);
    // Reticle perimeter centered at (targetX=270, targetY=220) spans +-blastRadius (+4px crosshair tick)
    const apexBounds = gMortarApex.bounds();
    expect(apexBounds.minX).toBeLessThanOrEqual(270 - blastRadius);
    expect(apexBounds.maxX).toBeGreaterThanOrEqual(270 + blastRadius);
    expect(apexBounds.minY).toBeLessThanOrEqual(220 - blastRadius);

    // Compare mortar shell local span near (x=270, y=shellY) at start (progress=0) vs apex (progress=0.5)
    const shellWidthNear = (g: RecordingGraphics, shellY: number): number => {
      let minX = Number.POSITIVE_INFINITY;
      let maxX = Number.NEGATIVE_INFINITY;
      for (const tri of g.triangles) {
        const avgY = (tri.y0 + tri.y1 + tri.y2) / 3;
        if (Math.abs(avgY - shellY) < 28) {
          for (const x of [tri.x0, tri.x1, tri.x2]) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
          }
        }
      }
      return maxX - minX;
    };
    expect(shellWidthNear(gMortarApex, 410)).toBeGreaterThan(shellWidthNear(gMortarStart, 600) * 1.25);

    // 4. returning_blade: rapid spin over timeMs + hotter hover/return phases
    const phases: readonly ReturningBladePhase[] = ['outbound', 'hover', 'return'];
    const phaseStats = new Map<ReturningBladePhase, { readonly width: number; readonly maxLum: number }>();

    for (const bladePhase of phases) {
      const gA = new RecordingGraphics();
      const gB = new RecordingGraphics();
      drawDeliveryProjectile(gA, { ...baseProj, delivery: 'returning_blade', bladePhase }, true, 1, 0);
      drawDeliveryProjectile(gB, { ...baseProj, delivery: 'returning_blade', bladePhase }, true, 1, 95);
      expect(gA.forbiddenCalls).toEqual([]);
      expect(gB.forbiddenCalls).toEqual([]);
      // Rotating sawblade teeth (outermost tips) move cleanly between t=0 and t=95
      const findOutermostToothTip = (g: RecordingGraphics): { x: number; y: number; r: number } => {
        let best = { x: 270, y: 440, r: 0 };
        for (const t of g.triangles) {
          const r = Math.hypot(t.x1 - 270, t.y1 - 440);
          if (r > best.r) {
            best = { x: t.x1, y: t.y1, r };
          }
        }
        return best;
      };
      const toothA = findOutermostToothTip(gA);
      const toothB = findOutermostToothTip(gB);
      expect(toothA.r).toBeGreaterThan(12);
      expect(Math.hypot(toothA.x - toothB.x, toothA.y - toothB.y)).toBeGreaterThan(2.0);

      phaseStats.set(bladePhase, {
        width: gA.bounds().width,
        maxLum: gA.maxBlendedLuminance(ASPHALT_HEX),
      });
    }

    const outbound = phaseStats.get('outbound')!;
    const hover = phaseStats.get('hover')!;
    const ret = phaseStats.get('return')!;
    expect(hover.width).toBeGreaterThan(outbound.width);
    expect(ret.width).toBeGreaterThan(outbound.width);
    expect(hover.maxLum).toBeGreaterThan(outbound.maxLum);
    expect(ret.maxLum).toBeGreaterThan(outbound.maxLum);
  });

  it('renders cinderlob burn zones with zero forbidden calls, WCAG >= 3.0:1 ember rim, and strict 0% <= 50% <= 100% monotonicity across timestamps', () => {
    const zone: BurnZoneSnapshot = {
      x: 270,
      y: 360,
      radius: 70,
      remainingTicks: 100,
      maxTicks: 156,
    };

    for (const timeMs of [0, 160, 320, 640, 1000, 1450]) {
      const tone0 = resolveBurnZoneVisualTone(zone.remainingTicks, zone.maxTicks, false, 0, timeMs);
      const tone50 = resolveBurnZoneVisualTone(zone.remainingTicks, zone.maxTicks, true, 0.5, timeMs);
      const tone100 = resolveBurnZoneVisualTone(zone.remainingTicks, zone.maxTicks, true, 1.0, timeMs);

      // WCAG 1.4.11 >= 3.0:1 over #25282f for ember rim and rising flecks across all 3 flash tiers
      expect(blendedContrastRatio(tone0.rimColor, tone0.rimAlpha, ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
      expect(blendedContrastRatio(tone50.rimColor, tone50.rimAlpha, ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
      expect(blendedContrastRatio(tone100.rimColor, tone100.rimAlpha, ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
      expect(blendedContrastRatio(tone0.fleckColor, tone0.fleckAlpha, ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);

      // Strict luminance monotonicity lum(0%) <= lum(50%) <= lum(100%)
      const lumRim0 = blendedLuminance(tone0.rimColor, tone0.rimAlpha, ASPHALT_HEX);
      const lumRim50 = blendedLuminance(tone50.rimColor, tone50.rimAlpha, ASPHALT_HEX);
      const lumRim100 = blendedLuminance(tone100.rimColor, tone100.rimAlpha, ASPHALT_HEX);
      expect(lumRim0).toBeLessThanOrEqual(lumRim50 + 1e-6);
      expect(lumRim50).toBeLessThanOrEqual(lumRim100 + 1e-6);

      const g0 = new RecordingGraphics();
      const g50 = new RecordingGraphics();
      const g100 = new RecordingGraphics();
      drawBurnZone(g0, zone, false, 0, timeMs);
      drawBurnZone(g50, zone, true, 0.5, timeMs);
      drawBurnZone(g100, zone, true, 1.0, timeMs);

      for (const g of [g0, g50, g100]) {
        expect(g.forbiddenCalls).toEqual([]);
        expect(g.triangles.length).toBeGreaterThan(40); // charred base + veins + ember rings + flecks
        g.assertAllFinite();
      }

      expect(g0.maxBlendedLuminance(ASPHALT_HEX)).toBeLessThanOrEqual(
        g50.maxBlendedLuminance(ASPHALT_HEX) + 1e-6,
      );
      expect(g50.maxBlendedLuminance(ASPHALT_HEX)).toBeLessThanOrEqual(
        g100.maxBlendedLuminance(ASPHALT_HEX) + 1e-6,
      );
    }

    // Expired or zero-radius burn zone draws nothing cleanly
    const gExpired = new RecordingGraphics();
    drawBurnZone(gExpired, { x: 270, y: 360, radius: 70, remainingTicks: 0, maxTicks: 156 }, true, 1, 500);
    drawBurnZone(gExpired, { x: 270, y: 360, radius: 0, remainingTicks: 50, maxTicks: 156 }, true, 1, 500);
    expect(gExpired.triangles.length).toBe(0);
    expect(gExpired.forbiddenCalls).toEqual([]);
  });

  it('provides distinct, frozen feel profiles strictly honoring anti-motion-sickness caps across all 6 turrets', () => {
    const profiles = TURRET_DELIVERIES.map((d) => {
      const first = getTurretFeelProfile(d);
      const second = getTurretFeelProfile(d);
      expect(first).toBe(second);
      expect(Object.isFrozen(first)).toBe(true);
      expect(Object.isFrozen(first.cameraShake)).toBe(true);
      expect(first.delivery).toBe(d);

      // Strict anti-motion-sickness & feel caps
      expect(first.recoilImpulsePx).toBeGreaterThan(0);
      expect(first.recoilImpulsePx).toBeLessThanOrEqual(TURRET_FEEL_SAFETY_CAPS.maxRecoilImpulsePx);
      expect(first.hitstopMsScale).toBeGreaterThan(0);
      expect(first.hitstopMsScale).toBeLessThanOrEqual(TURRET_FEEL_SAFETY_CAPS.maxHitstopScale);
      expect(first.targetHitstopMs).toBeGreaterThanOrEqual(TURRET_FEEL_SAFETY_CAPS.minHitstopMs);
      expect(first.targetHitstopMs).toBeLessThanOrEqual(TURRET_FEEL_SAFETY_CAPS.maxHitstopMs);

      expect(first.cameraShake.fireTrauma).toBeGreaterThanOrEqual(0);
      expect(first.cameraShake.fireTrauma).toBeLessThanOrEqual(
        TURRET_FEEL_SAFETY_CAPS.maxFireShakeTrauma,
      );
      expect(first.cameraShake.impactTrauma).toBeLessThanOrEqual(
        TURRET_FEEL_SAFETY_CAPS.maxDetonationShakeTrauma,
      );
      const offsetCap = first.cameraShake.heavyImpact
        ? TURRET_FEEL_SAFETY_CAPS.maxHeavyShakeOffsetPx
        : TURRET_FEEL_SAFETY_CAPS.maxNormalShakeOffsetPx;
      expect(first.cameraShake.maxOffsetPx).toBeLessThanOrEqual(offsetCap);
      expect(first.cameraShake.maxRotationRad).toBeLessThanOrEqual(
        TURRET_FEEL_SAFETY_CAPS.maxShakeRotationRad,
      );
      if (!first.cameraShake.heavyImpact) {
        expect(first.cameraShake.maxRotationRad).toBe(0);
      }

      return first;
    });

    const byDelivery = new Map(profiles.map((p) => [p.delivery, p]));
    const ashrain = byDelivery.get('rapid_stream')!;
    const ridgebreaker = byDelivery.get('pierce_slug')!;
    const mawbore = byDelivery.get('breach_scatter')!;
    const cinderlob = byDelivery.get('delayed_mortar')!;

    // Archetype feel hierarchy checks
    expect(ashrain.recoilTier).toBe('light');
    expect(ashrain.cameraShake.fireTrauma).toBe(0);
    expect(ridgebreaker.recoilTier).toBe('heavy');
    expect(mawbore.recoilTier).toBe('heavy');
    expect(ridgebreaker.recoilImpulsePx).toBeGreaterThan(ashrain.recoilImpulsePx * 2.5);
    expect(mawbore.recoilImpulsePx).toBeGreaterThan(ashrain.recoilImpulsePx * 2.5);
    expect(cinderlob.cameraShake.impactTrauma).toBeGreaterThan(ridgebreaker.cameraShake.impactTrauma);
    expect(cinderlob.cameraShake.maxOffsetPx).toBeGreaterThan(ashrain.cameraShake.maxOffsetPx);
  });
});
