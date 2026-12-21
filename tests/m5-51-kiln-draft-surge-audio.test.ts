import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  KILN_DRAFT_WIND_THROTTLE_MS,
  ProceduralSoundEngine,
} from '../src/audio/soundEngine.ts';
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
} from '../src/audio/types.ts';
import type { KilnDraftWindEvent } from '../src/sim/types.ts';

interface ParamOp {
  readonly kind: 'set' | 'linear' | 'exp';
  readonly value: number;
  readonly time: number;
}

class MockParam implements AudioParamLike {
  value = 0;
  readonly ops: ParamOp[] = [];
  readonly violations: string[];
  readonly label: string;
  private readonly onCancel?: () => void;

  constructor(label: string, violations: string[], onCancel?: () => void) {
    this.label = label;
    this.violations = violations;
    this.onCancel = onCancel;
  }

  private record(kind: ParamOp['kind'], value: number, time: number): void {
    if (!Number.isFinite(value) || !Number.isFinite(time) || time < 0) {
      this.violations.push(`${this.label}.${kind}(${String(value)}, ${String(time)})`);
    }
    if (kind === 'exp' && !(value > 0)) {
      this.violations.push(`${this.label}.exp non-positive value=${String(value)}`);
    }
    this.value = value;
    this.ops.push({ kind, value, time });
  }

  setValueAtTime(value: number, startTime: number): void {
    this.record('set', value, startTime);
  }
  linearRampToValueAtTime(value: number, endTime: number): void {
    this.record('linear', value, endTime);
  }
  exponentialRampToValueAtTime(value: number, endTime: number): void {
    this.record('exp', value, endTime);
  }
  cancelScheduledValues(cancelTime: number): void {
    if (!Number.isFinite(cancelTime) || cancelTime < 0) {
      this.violations.push(`${this.label}.cancel(${String(cancelTime)})`);
      return;
    }
    this.onCancel?.();
    let write = 0;
    for (let i = 0; i < this.ops.length; i += 1) {
      if (this.ops[i]!.time < cancelTime) {
        this.ops[write++] = this.ops[i]!;
      }
    }
    this.ops.length = write;
  }
}

class MockGain implements GainNodeLike {
  readonly gain: MockParam;
  constructor(label: string, violations: string[], onCancel?: () => void) {
    this.gain = new MockParam(`${label}.gain`, violations, onCancel);
  }
  connect(): void {}
  disconnect(): void {}
}

class MockPanner implements StereoPannerNodeLike {
  readonly pan: MockParam;
  constructor(label: string, violations: string[]) {
    this.pan = new MockParam(`${label}.pan`, violations);
  }
  connect(): void {}
  disconnect(): void {}
}

class MockFilter implements BiquadFilterNodeLike {
  type: BiquadFilterType = 'lowpass';
  readonly frequency: MockParam;
  readonly Q: MockParam;
  connectedGain: MockGain | null = null;
  constructor(label: string, violations: string[]) {
    this.frequency = new MockParam(`${label}.frequency`, violations);
    this.Q = new MockParam(`${label}.Q`, violations);
  }
  connect(dest: unknown): void {
    if (dest instanceof MockGain) this.connectedGain = dest;
  }
  disconnect(): void {}
}

class MockOsc implements OscillatorNodeLike {
  type: OscillatorType = 'sine';
  readonly frequency: MockParam;
  onended: (() => void) | null = null;
  startedAt = -1;
  stoppedAt = -1;
  connectedFilter: MockFilter | null = null;
  connectedGain: MockGain | null = null;
  private readonly violations: string[];
  private readonly label: string;

  constructor(label: string, violations: string[]) {
    this.label = label;
    this.violations = violations;
    this.frequency = new MockParam(`${label}.frequency`, violations);
  }
  connect(dest: unknown): void {
    if (dest instanceof MockFilter) this.connectedFilter = dest;
    if (dest instanceof MockGain) this.connectedGain = dest;
  }
  disconnect(): void {}
  start(when = 0): void {
    if (!Number.isFinite(when) || when < 0) {
      this.violations.push(`${this.label}.start(${String(when)})`);
    }
    this.startedAt = when;
  }
  stop(when?: number): void {
    if (when === undefined) {
      return;
    }
    if (!Number.isFinite(when) || when < this.startedAt) {
      this.violations.push(`${this.label}.stop(${String(when)} < ${String(this.startedAt)})`);
    }
    this.stoppedAt = when;
  }
}

class MockBufferSource implements AudioBufferSourceNodeLike {
  buffer: AudioBufferLike | null = null;
  loop = false;
  onended: (() => void) | null = null;
  startedAt = -1;
  stoppedAt = -1;
  connectedFilter: MockFilter | null = null;
  connectedGain: MockGain | null = null;
  private readonly violations: string[];
  private readonly label: string;

  constructor(label: string, violations: string[]) {
    this.label = label;
    this.violations = violations;
  }
  connect(dest: unknown): void {
    if (dest instanceof MockFilter) this.connectedFilter = dest;
    if (dest instanceof MockGain) this.connectedGain = dest;
  }
  disconnect(): void {}
  start(when = 0): void {
    if (!Number.isFinite(when) || when < 0) {
      this.violations.push(`${this.label}.start(${String(when)})`);
    }
    this.startedAt = when;
  }
  stop(when?: number): void {
    if (when === undefined) {
      return;
    }
    if (!Number.isFinite(when) || when < this.startedAt) {
      this.violations.push(`${this.label}.stop(${String(when)} < ${String(this.startedAt)})`);
    }
    this.stoppedAt = when;
  }
}

class MockAudioCtx implements AudioContextLike {
  state: AudioContextStateLike = 'running';
  currentTime = 1.0;
  readonly sampleRate: number;
  readonly destination: AudioNodeLike = { connect() {}, disconnect() {} };
  readonly oscs: MockOsc[] = [];
  readonly filters: MockFilter[] = [];
  readonly gains: MockGain[] = [];
  readonly sources: MockBufferSource[] = [];
  readonly panners: MockPanner[] = [];
  readonly violations: string[] = [];
  cancelCount = 0;

  constructor(sampleRate = 48000) {
    this.sampleRate = sampleRate;
  }

  createOscillator(): OscillatorNodeLike {
    const o = new MockOsc(`osc[${this.oscs.length}]`, this.violations);
    this.oscs.push(o);
    return o;
  }
  createGain(): GainNodeLike {
    const g = new MockGain(`gain[${this.gains.length}]`, this.violations, () => {
      this.cancelCount += 1;
    });
    this.gains.push(g);
    return g;
  }
  createBiquadFilter(): BiquadFilterNodeLike {
    const f = new MockFilter(`filter[${this.filters.length}]`, this.violations);
    this.filters.push(f);
    return f;
  }
  createStereoPanner(): StereoPannerNodeLike {
    const p = new MockPanner(`pan[${this.panners.length}]`, this.violations);
    this.panners.push(p);
    return p;
  }
  createBufferSource(): AudioBufferSourceNodeLike {
    const s = new MockBufferSource(`buf[${this.sources.length}]`, this.violations);
    this.sources.push(s);
    return s;
  }
  createBuffer(channels: number, length: number, sampleRate: number): AudioBufferLike {
    const data = new Float32Array(length);
    return {
      numberOfChannels: channels,
      length,
      sampleRate,
      duration: length / sampleRate,
      getChannelData: () => data,
    } as unknown as AudioBufferLike;
  }
  createDynamicsCompressor(): DynamicsCompressorNodeLike {
    return {
      threshold: new MockParam('comp.threshold', this.violations),
      knee: new MockParam('comp.knee', this.violations),
      ratio: new MockParam('comp.ratio', this.violations),
      attack: new MockParam('comp.attack', this.violations),
      release: new MockParam('comp.release', this.violations),
      connect() {},
      disconnect() {},
    };
  }
  resume(): Promise<void> {
    this.state = 'running';
    return Promise.resolve();
  }
  close(): Promise<void> {
    this.state = 'closed';
    return Promise.resolve();
  }
  gainForOsc(o: MockOsc): MockGain | undefined {
    return o.connectedGain ?? o.connectedFilter?.connectedGain ?? undefined;
  }
  gainForSource(s: MockBufferSource): MockGain | undefined {
    return s.connectedGain ?? s.connectedFilter?.connectedGain ?? undefined;
  }
  triggerAllEnded(): void {
    for (const o of this.oscs) {
      if (o.onended) {
        const fn = o.onended;
        o.onended = null;
        fn();
      }
    }
    for (const s of this.sources) {
      if (s.onended) {
        const fn = s.onended;
        s.onended = null;
        fn();
      }
    }
  }
}

interface InternalSoundEngineView {
  rngState: number;
  s: {
    a: Array<{ sustainSec?: number }>;
    b: Array<{ midHz?: number; midRatio?: number }>;
  };
}

function createHarness(opts?: {
  seed?: number;
  maxVoices?: number;
  sampleRate?: number;
  startTime?: number;
  unlock?: boolean;
}) {
  const ctx = new MockAudioCtx(opts?.sampleRate ?? 48000);
  if (opts?.startTime !== undefined) ctx.currentTime = opts.startTime;
  const engine = new ProceduralSoundEngine({
    contextFactory: () => ctx,
    seed: opts?.seed ?? 0x51a11,
    maxVoices: opts?.maxVoices ?? 18,
  });
  if (opts?.unlock !== false) {
    engine.unlock();
  }
  return {
    ctx,
    engine,
    internal: engine as unknown as InternalSoundEngineView,
    advanceMs(ms: number) {
      ctx.currentTime += ms / 1000;
    },
  };
}

function sliceVoiceSnapshot(
  ctx: MockAudioCtx,
  played: boolean,
  oscStart: number,
  srcStart: number,
  t0Sec: number,
) {
  const oscs = ctx.oscs.slice(oscStart);
  const sources = ctx.sources.slice(srcStart);
  let sumPeak = 0;
  for (const o of oscs) {
    const g = ctx.gainForOsc(o);
    if (g && g.gain.ops.length > 0) sumPeak += Math.max(...g.gain.ops.map((op) => op.value));
  }
  for (const s of sources) {
    const g = ctx.gainForSource(s);
    if (g && g.gain.ops.length > 0) sumPeak += Math.max(...g.gain.ops.map((op) => op.value));
  }
  return {
    played,
    oscs: oscs.map((o) => ({
      type: o.type,
      startedAt: Number((o.startedAt - t0Sec).toFixed(6)),
      stoppedAt: Number((o.stoppedAt - t0Sec).toFixed(6)),
      freqOps: o.frequency.ops.map((p) => ({
        k: p.kind,
        v: Number(p.value.toFixed(4)),
        t: Number((p.time - t0Sec).toFixed(6)),
      })),
      filter: o.connectedFilter
        ? {
            type: o.connectedFilter.type,
            freqOps: o.connectedFilter.frequency.ops.map((p) => ({
              k: p.kind,
              v: Number(p.value.toFixed(4)),
              t: Number((p.time - t0Sec).toFixed(6)),
            })),
            qOps: o.connectedFilter.Q.ops.map((p) => ({
              k: p.kind,
              v: Number(p.value.toFixed(4)),
              t: Number((p.time - t0Sec).toFixed(6)),
            })),
          }
        : null,
      gainOps: (ctx.gainForOsc(o)?.gain.ops ?? []).map((p) => ({
        k: p.kind,
        v: Number(p.value.toFixed(6)),
        t: Number((p.time - t0Sec).toFixed(6)),
      })),
    })),
    noises: sources.map((s) => ({
      startedAt: Number((s.startedAt - t0Sec).toFixed(6)),
      stoppedAt: Number((s.stoppedAt - t0Sec).toFixed(6)),
      filter: s.connectedFilter
        ? {
            type: s.connectedFilter.type,
            freqOps: s.connectedFilter.frequency.ops.map((p) => ({
              k: p.kind,
              v: Number(p.value.toFixed(4)),
              t: Number((p.time - t0Sec).toFixed(6)),
            })),
            qOps: s.connectedFilter.Q.ops.map((p) => ({
              k: p.kind,
              v: Number(p.value.toFixed(4)),
              t: Number((p.time - t0Sec).toFixed(6)),
            })),
          }
        : null,
      gainOps: (ctx.gainForSource(s)?.gain.ops ?? []).map((p) => ({
        k: p.kind,
        v: Number(p.value.toFixed(6)),
        t: Number((p.time - t0Sec).toFixed(6)),
      })),
    })),
    sumPeak: Number(sumPeak.toFixed(6)),
  };
}

function snapshotCue(durationTicks?: number, seed = 0x51a11) {
  const h = createHarness({ seed });
  const played = h.engine.playKilnDraftWind(durationTicks);
  expect(h.ctx.violations).toEqual([]);
  const snap = sliceVoiceSnapshot(h.ctx, played, 0, 0, 1.0);
  h.engine.dispose();
  return snap;
}

function sha256(obj: unknown): string {
  return createHash('sha256').update(JSON.stringify(obj)).digest('hex');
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
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start + 1, i + 1);
    }
  }
  throw new Error(`Unclosed method body: ${methodSignaturePrefix}`);
}

describe('[M5-51] #27 kiln_draft_wind long-updraft (durationTicks >= 240) staggered forge-ember harmonic resonance', () => {
  it('1. preserves exact sub-threshold 2-osc baseline SHA-256 for durationTicks < 240 (30, 180, 239, 239.99, undefined, NaN, ±Inf, 0, -20)', () => {
    for (const low of [30, 180, 239, 239.99]) {
      const snap = snapshotCue(low);
      expect(snap.played).toBe(true);
      expect(snap.oscs, `durationTicks=${low} must stay 2 oscs`).toHaveLength(2);
      expect(snap.noises, `durationTicks=${low} must stay 2 noises`).toHaveLength(2);
    }

    // Invalid inputs default to 180 with bit-identical SHA-256
    const defHash = sha256(snapshotCue(180));
    expect(sha256(snapshotCue(undefined))).toBe(defHash);
    expect(sha256(snapshotCue(Number.NaN))).toBe(defHash);
    expect(sha256(snapshotCue(Number.POSITIVE_INFINITY))).toBe(defHash);
    expect(sha256(snapshotCue(Number.NEGATIVE_INFINITY))).toBe(defHash);

    // Non-positive inputs clamp to 30 with bit-identical SHA-256
    const minHash = sha256(snapshotCue(30));
    expect(sha256(snapshotCue(0))).toBe(minHash);
    expect(sha256(snapshotCue(-20))).toBe(minHash);

    // Repeatable deterministic SHA-256 at boundary 239 and 239.99
    expect(sha256(snapshotCue(239))).toBe(sha256(snapshotCue(239)));
    expect(sha256(snapshotCue(239.99))).toBe(sha256(snapshotCue(239.99)));
  });

  it('2. activates staggered (+36ms) 3rd ascending warm forge-ember fifth bandpass strictly at >= 240 (240..360) with monotonic escalation, plateau at 360, zero overshoot past Noise 0, and headroom < 0.85', () => {
    const s239_99 = snapshotCue(239.99);
    const s240 = snapshotCue(240);
    const s300 = snapshotCue(300);
    const s360 = snapshotCue(360);
    const s500 = snapshotCue(500);
    const sMaxVal = snapshotCue(Number.MAX_VALUE);

    expect(s239_99.oscs).toHaveLength(2);
    expect(s239_99.noises).toHaveLength(2);
    expect(s240.oscs).toHaveLength(3);
    expect(s240.noises).toHaveLength(2);
    expect(s300.oscs).toHaveLength(3);
    expect(s360.oscs).toHaveLength(3);

    // Exact saturation plateau at 360
    expect(sha256(s500)).toBe(sha256(s360));
    expect(sha256(sMaxVal)).toBe(sha256(s360));

    for (const [ticks, snap] of [
      [240, s240],
      [300, s300],
      [360, s360],
    ] as const) {
      const label = String(ticks);
      const durNorm = (ticks - 30) / 330;
      const durScale = 0.85 + durNorm * 0.32;
      const gainScale = 0.86 + durNorm * 0.14;
      const draftNorm = (ticks - 240) / 120;
      const pitch = snap.oscs[0]!.freqOps[0]!.v / 168;
      expect(pitch, `ticks=${label}: pitch within [0.95, 1.05]`).toBeGreaterThanOrEqual(0.95 - 1e-4);
      expect(pitch, `ticks=${label}: pitch within [0.95, 1.05]`).toBeLessThanOrEqual(1.05 + 1e-4);

      const t2 = snap.oscs[2]!;
      expect(t2.type, `ticks=${label}: triangle`).toBe('triangle');
      expect(t2.startedAt, `ticks=${label}: +36ms onset`).toBeCloseTo(0.036, 5);
      expect(t2.gainOps.length, `ticks=${label}: 4 ADR ops`).toBe(4);
      expect(t2.gainOps[1]!.t - t2.gainOps[0]!.t, `ticks=${label}: 22ms attack`).toBeCloseTo(
        0.022,
        5,
      );
      expect(t2.gainOps[3]!.t - t2.startedAt, `ticks=${label}: exact duration`).toBeCloseTo(
        (0.26 + draftNorm * 0.04) * durScale,
        4,
      );
      expect(t2.filter?.type, `ticks=${label}: bandpass filter`).toBe('bandpass');
      expect(t2.freqOps[0]!.v, `ticks=${label}: exact osc startHz`).toBeCloseTo(
        (740 + draftNorm * 140) * pitch,
        2,
      );
      expect(t2.freqOps[1]!.v, `ticks=${label}: exact osc endHz`).toBeCloseTo(
        (1110 + draftNorm * 210) * pitch,
        2,
      );
      expect(t2.freqOps[1]!.v, `ticks=${label}: ascending frequency`).toBeGreaterThan(
        t2.freqOps[0]!.v,
      );
      expect(
        t2.freqOps[1]!.v / t2.freqOps[0]!.v,
        `ticks=${label}: ascending warm forge fifth (1.5x)`,
      ).toBeCloseTo(1.5, 3);
      expect(t2.freqOps[1]!.v, `ticks=${label}: <= 8000 Hz`).toBeLessThanOrEqual(8000);
      expect(t2.filter!.freqOps[0]!.v, `ticks=${label}: exact bp startHz`).toBeCloseTo(
        (980 + draftNorm * 180) * pitch,
        2,
      );
      expect(t2.filter!.freqOps[1]!.v, `ticks=${label}: exact bp endHz`).toBeCloseTo(
        (1560 + draftNorm * 260) * pitch,
        2,
      );
      expect(t2.filter!.freqOps[1]!.v, `ticks=${label}: ascending bandpass`).toBeGreaterThan(
        t2.filter!.freqOps[0]!.v,
      );
      expect(t2.filter!.qOps[0]!.v, `ticks=${label}: exact bp Q`).toBeCloseTo(
        3.8 + draftNorm * 0.7,
        4,
      );
      expect(t2.gainOps[1]!.v, `ticks=${label}: exact tone2 peakGain`).toBeCloseTo(
        (0.056 + draftNorm * 0.024) * gainScale,
        5,
      );

      // Per-layer peak inside Batch-4 (0.02, 0.45) for all 5 layers
      for (let i = 0; i < snap.oscs.length; i += 1) {
        const peak = snap.oscs[i]!.gainOps[1]!.v;
        expect(peak, `ticks=${label} osc[${i}] peak > 0.02`).toBeGreaterThan(0.02);
        expect(peak, `ticks=${label} osc[${i}] peak < 0.45`).toBeLessThan(0.45);
      }
      for (let i = 0; i < snap.noises.length; i += 1) {
        const peak = snap.noises[i]!.gainOps[1]!.v;
        expect(peak, `ticks=${label} noise[${i}] peak > 0.02`).toBeGreaterThan(0.02);
        expect(peak, `ticks=${label} noise[${i}] peak < 0.45`).toBeLessThan(0.45);
      }

      // Strictly ends >= 100ms BEFORE baseline Noise 0 end (zero duration overshoot)
      expect(
        t2.stoppedAt,
        `ticks=${label}: ends >= 100ms before Noise 0 end`,
      ).toBeLessThanOrEqual(snap.noises[0]!.stoppedAt - 0.1 + 1e-6);

      // Total 5-layer raw peak sum <= 0.563 < 0.85
      expect(snap.sumPeak, `ticks=${label}: sumPeak <= 0.563`).toBeLessThanOrEqual(0.563);
      expect(snap.sumPeak, `ticks=${label}: headroom < 0.85`).toBeLessThan(0.85);
    }

    // Verify Math.trunc(clampedTicks) quantization for draftNorm at fractional 240.9 -> draftNorm=0 (Q=3.8)
    const s240_9 = snapshotCue(240.9);
    expect(s240_9.oscs).toHaveLength(3);
    expect(s240_9.oscs[2]!.filter!.qOps[0]!.v).toBeCloseTo(3.8, 5);

    // Strict monotonic escalation across 240 -> 300 -> 360
    expect(s240.oscs[2]!.freqOps[0]!.v).toBeLessThan(s300.oscs[2]!.freqOps[0]!.v);
    expect(s300.oscs[2]!.freqOps[0]!.v).toBeLessThan(s360.oscs[2]!.freqOps[0]!.v);
    expect(s240.oscs[2]!.freqOps[1]!.v).toBeLessThan(s300.oscs[2]!.freqOps[1]!.v);
    expect(s300.oscs[2]!.freqOps[1]!.v).toBeLessThan(s360.oscs[2]!.freqOps[1]!.v);
    expect(s240.oscs[2]!.filter!.freqOps[0]!.v).toBeLessThan(s300.oscs[2]!.filter!.freqOps[0]!.v);
    expect(s300.oscs[2]!.filter!.freqOps[0]!.v).toBeLessThan(s360.oscs[2]!.filter!.freqOps[0]!.v);
    expect(s240.oscs[2]!.filter!.freqOps[1]!.v).toBeLessThan(s300.oscs[2]!.filter!.freqOps[1]!.v);
    expect(s300.oscs[2]!.filter!.freqOps[1]!.v).toBeLessThan(s360.oscs[2]!.filter!.freqOps[1]!.v);
    expect(s240.oscs[2]!.filter!.qOps[0]!.v).toBeLessThan(s300.oscs[2]!.filter!.qOps[0]!.v);
    expect(s300.oscs[2]!.filter!.qOps[0]!.v).toBeLessThan(s360.oscs[2]!.filter!.qOps[0]!.v);
    expect(s240.oscs[2]!.gainOps[1]!.v).toBeLessThan(s300.oscs[2]!.gainOps[1]!.v);
    expect(s300.oscs[2]!.gainOps[1]!.v).toBeLessThan(s360.oscs[2]!.gainOps[1]!.v);
    expect(s240.oscs[2]!.stoppedAt).toBeLessThan(s300.oscs[2]!.stoppedAt);
    expect(s300.oscs[2]!.stoppedAt).toBeLessThan(s360.oscs[2]!.stoppedAt);
    expect(s240.sumPeak).toBeLessThan(s300.sumPeak);
    expect(s300.sumPeak).toBeLessThan(s360.sumPeak);
  });

  it('3. preserves post-call rngState PRNG parity (239 vs 240/300/360/999), overwrites pre-dirtied scratch slot 2 (sustainSec & midHz/midRatio), and leaves zero bleed into follow-up voices', () => {
    const runSeq = (firstTicks: number) => {
      const h = createHarness({ seed: 0x51b22 });
      // Pre-dirty slot 2 scratch fields before calling playKilnDraftWind
      h.internal.s.a[2]!.sustainSec = 0.07;
      h.internal.s.b[2]!.midHz = 2900;
      h.internal.s.b[2]!.midRatio = 0.45;

      const rngBefore = h.internal.rngState;
      const o0 = h.ctx.oscs.length;
      const s0 = h.ctx.sources.length;
      const t0 = h.ctx.currentTime;
      expect(h.engine.playKilnDraftWind(firstTicks)).toBe(true);
      const rngAfter = h.internal.rngState;
      expect(rngAfter).not.toBe(rngBefore);
      const firstSnap = sliceVoiceSnapshot(h.ctx, true, o0, s0, t0);

      // If long updraft activated, verify pre-dirtied sustainSec & midHz/midRatio were cleared
      if (firstTicks >= 240) {
        expect(firstSnap.oscs).toHaveLength(3);
        expect(firstSnap.oscs[2]!.gainOps).toHaveLength(4);
        expect(firstSnap.oscs[2]!.filter?.freqOps).toHaveLength(2);
      }

      // Follow-up sub-threshold playKilnDraftWind(180) must stay 2 oscs with bit-exact SHA-256
      h.advanceMs(KILN_DRAFT_WIND_THROTTLE_MS + 20);
      const o1 = h.ctx.oscs.length;
      const s1 = h.ctx.sources.length;
      const t1 = h.ctx.currentTime;
      expect(h.engine.playKilnDraftWind(180)).toBe(true);
      const followDraft = sliceVoiceSnapshot(h.ctx, true, o1, s1, t1);

      // Follow-up unfiltered slot-2 cue (bare_core_backfire) must have null filter on slot 2 & exact SHA-256
      h.advanceMs(50);
      const o2 = h.ctx.oscs.length;
      const s2 = h.ctx.sources.length;
      const t2 = h.ctx.currentTime;
      expect(h.engine.playBossInterruptStagger('bare_core_backfire')).toBe(true);
      const followStagger = sliceVoiceSnapshot(h.ctx, true, o2, s2, t2);
      expect(h.ctx.violations).toEqual([]);
      h.engine.dispose();

      return {
        rngAfter,
        followDraftOscs: followDraft.oscs.length,
        followDraftSha: sha256(followDraft),
        followStaggerSlot2Filter: followStagger.oscs[2]!.filter,
        followStaggerSha: sha256(followStagger),
      };
    };

    const base = runSeq(239);
    expect(base.followDraftOscs).toBe(2);
    expect(base.followStaggerSlot2Filter).toBeNull();

    for (const longTicks of [240, 300, 360, 999]) {
      const res = runSeq(longTicks);
      expect(res.rngAfter, `ticks=${longTicks}: exact post-call rngState parity`).toBe(
        base.rngAfter,
      );
      expect(res.followDraftOscs, `ticks=${longTicks}: follow-up stays 2 oscs`).toBe(2);
      expect(res.followDraftSha, `ticks=${longTicks}: follow-up draft SHA-256`).toBe(
        base.followDraftSha,
      );
      expect(
        res.followStaggerSlot2Filter,
        `ticks=${longTicks}: zero filter bleed into slot 2`,
      ).toBeNull();
      expect(res.followStaggerSha, `ticks=${longTicks}: follow-up stagger SHA-256`).toBe(
        base.followStaggerSha,
      );
    }
  });

  it('4. enforces Nyquist bounds across BOTH oscs AND filters at [8000, 4000, 2000, 1000] Hz and #842 MAX_SAFE_AUDIO_TIME_SEC (1e9 & poisoned 1e9+500)', () => {
    for (const sr of [8000, 4000, 2000, 1000]) {
      const h = createHarness({ sampleRate: sr, seed: 0x51c33 });
      expect(h.engine.playKilnDraftWind(360)).toBe(true);
      expect(h.ctx.violations).toEqual([]);
      expect(h.ctx.oscs).toHaveLength(3);
      expect(h.ctx.sources).toHaveLength(2);
      const nyquistCap = sr * 0.45 + 1e-3;
      for (const o of h.ctx.oscs) {
        for (const op of o.frequency.ops) {
          expect(Number.isFinite(op.value), `sr=${sr} osc freq finite`).toBe(true);
          expect(op.value, `sr=${sr} osc freq >= 20`).toBeGreaterThanOrEqual(20);
          expect(op.value, `sr=${sr} osc freq <= 0.45*sr`).toBeLessThanOrEqual(nyquistCap);
        }
      }
      for (const f of h.ctx.filters) {
        for (const op of f.frequency.ops) {
          expect(Number.isFinite(op.value), `sr=${sr} filter freq finite`).toBe(true);
          expect(op.value, `sr=${sr} filter freq >= 20`).toBeGreaterThanOrEqual(20);
          expect(op.value, `sr=${sr} filter freq <= 0.45*sr`).toBeLessThanOrEqual(nyquistCap);
        }
        for (const qop of f.Q.ops) {
          expect(Number.isFinite(qop.value) && qop.value > 0, `sr=${sr} filter Q > 0`).toBe(true);
        }
      }
      h.engine.dispose();
    }

    // #842 MAX_SAFE_AUDIO_TIME_SEC boundary: 1e9 stays within [1e9, 1e9 + 60]
    const hi = createHarness({ startTime: 1e9, seed: 0x51d44 });
    expect(hi.engine.playKilnDraftWind(360)).toBe(true);
    expect(hi.ctx.violations).toEqual([]);
    expect(hi.ctx.oscs).toHaveLength(3);
    expect(hi.ctx.sources).toHaveLength(2);
    expect(hi.engine.getTelemetry().activeVoices).toBe(1);
    for (const o of hi.ctx.oscs) {
      expect(Number.isFinite(o.startedAt) && o.startedAt >= 1e9).toBe(true);
      expect(Number.isFinite(o.stoppedAt) && o.stoppedAt <= 1e9 + 60).toBe(true);
    }
    for (const s of hi.ctx.sources) {
      expect(Number.isFinite(s.startedAt) && s.startedAt >= 1e9).toBe(true);
      expect(Number.isFinite(s.stoppedAt) && s.stoppedAt <= 1e9 + 60).toBe(true);
    }
    hi.engine.dispose();

    // Poisoned currentTime = 1e9 + 500 heals cleanly to finite 0-anchored schedule
    const poisoned = createHarness({ startTime: 1e9 + 500, seed: 0x51d45 });
    expect(poisoned.engine.playKilnDraftWind(360)).toBe(true);
    expect(poisoned.ctx.violations).toEqual([]);
    expect(poisoned.ctx.oscs).toHaveLength(3);
    expect(poisoned.ctx.sources).toHaveLength(2);
    expect(poisoned.engine.getTelemetry().activeVoices).toBe(1);
    for (const o of poisoned.ctx.oscs) {
      expect(o.startedAt).toBeGreaterThanOrEqual(0);
      expect(o.stoppedAt).toBeLessThanOrEqual(1.0);
    }
    for (const s of poisoned.ctx.sources) {
      expect(s.startedAt).toBeGreaterThanOrEqual(0);
      expect(s.stoppedAt).toBeLessThanOrEqual(1.0);
    }
    poisoned.engine.dispose();
  });

  it('5. enforces throttle-first (<260ms 0-node/0-PRNG), all 7 fail-closed guards, P2 priority preemption, centered pan clearing, typed KilnDraftWindEvent coalescing, and anchored method-body Batch-4/zero-GC hygiene', () => {
    // 5A. Throttle-first: reject inside < KILN_DRAFT_WIND_THROTTLE_MS with 0 nodes & 0 PRNG steps, resume post-window
    const thr = createHarness({ seed: 0x51e11 });
    expect(thr.engine.playKilnDraftWind(360)).toBe(true);
    expect(thr.ctx.oscs).toHaveLength(3);
    expect(thr.ctx.sources).toHaveLength(2);
    const oscAfterFirst = thr.ctx.oscs.length;
    const fltAfterFirst = thr.ctx.filters.length;
    const srcAfterFirst = thr.ctx.sources.length;
    const rngAfterFirst = thr.internal.rngState;
    for (const ms of [0, 100, KILN_DRAFT_WIND_THROTTLE_MS - 1]) {
      thr.ctx.currentTime = 1.0 + ms / 1000;
      expect(thr.engine.playKilnDraftWind(360), `throttled at +${ms}ms`).toBe(false);
      expect(thr.ctx.oscs.length).toBe(oscAfterFirst);
      expect(thr.ctx.filters.length).toBe(fltAfterFirst);
      expect(thr.ctx.sources.length).toBe(srcAfterFirst);
      expect(thr.internal.rngState).toBe(rngAfterFirst);
    }
    thr.ctx.currentTime = 1.0 + (KILN_DRAFT_WIND_THROTTLE_MS + 1) / 1000;
    expect(thr.engine.playKilnDraftWind(360)).toBe(true);
    expect(thr.ctx.oscs.length - oscAfterFirst).toBe(3);
    expect(thr.ctx.sources.length - srcAfterFirst).toBe(2);
    thr.ctx.triggerAllEnded();
    expect(thr.engine.getTelemetry().activeVoices).toBe(0);
    expect(thr.ctx.violations).toEqual([]);
    thr.engine.dispose();

    // 5B. ALL 7 fail-closed guards: locked, muted, masterVolume=0, suspended, closed, headless(null), disposed
    const locked = createHarness({ unlock: false, seed: 0x51e20 });
    expect(locked.engine.playKilnDraftWind(360)).toBe(false);
    expect(locked.ctx.oscs).toHaveLength(0);
    locked.engine.dispose();

    const muted = createHarness({ seed: 0x51e21 });
    muted.engine.setMuted(true);
    expect(muted.engine.playKilnDraftWind(360)).toBe(false);
    expect(muted.ctx.oscs).toHaveLength(0);
    muted.engine.dispose();

    const zeroVol = createHarness({ seed: 0x51e22 });
    zeroVol.engine.setMasterVolume(0);
    expect(zeroVol.engine.playKilnDraftWind(360)).toBe(false);
    expect(zeroVol.ctx.oscs).toHaveLength(0);
    zeroVol.engine.dispose();

    for (const badState of ['suspended', 'closed'] as const) {
      const st = createHarness({ seed: 0x51e23 });
      st.ctx.state = badState;
      expect(st.engine.playKilnDraftWind(360), `state=${badState}`).toBe(false);
      expect(st.ctx.oscs).toHaveLength(0);
      st.engine.dispose();
    }

    const headless = new ProceduralSoundEngine({ contextFactory: () => null, seed: 0x51e24 });
    headless.unlock();
    expect(headless.playKilnDraftWind(360)).toBe(false);
    expect(headless.getTelemetry().activeVoices).toBe(0);
    headless.dispose();

    const disp = createHarness({ seed: 0x51e25 });
    disp.engine.dispose();
    expect(disp.engine.playKilnDraftWind(360)).toBe(false);
    expect(disp.ctx.oscs).toHaveLength(0);

    // 5C. Priority P2: preempts P1 playFire('ridgebreaker') with exact +3 osc / +2 noise slice;
    // does NOT preempt equal P2 playKill(false) or higher P3 playOverheat(true)
    {
      const h = createHarness({ maxVoices: 1, seed: 0x51e55 });
      expect(h.engine.playFire('ridgebreaker')).toBe(true);
      const oBefore = h.ctx.oscs.length;
      const sBefore = h.ctx.sources.length;
      const cancelsBefore = h.ctx.cancelCount;
      expect(h.engine.playKilnDraftWind(300), 'P2 preempts P1 playFire').toBe(true);
      expect(h.ctx.oscs.length - oBefore, 'P2 preempt P1 oscs').toBe(3);
      expect(h.ctx.sources.length - sBefore, 'P2 preempt P1 noises').toBe(2);
      expect(h.ctx.cancelCount, 'preemption exercises cancelScheduledValues').toBeGreaterThan(
        cancelsBefore,
      );
      expect(h.ctx.violations).toEqual([]);
      h.engine.dispose();
    }

    for (const [label, seedEqualOrHigher] of [
      ['equal P2 playKill(false)', (e: ProceduralSoundEngine) => e.playKill(false)],
      ['higher P3 playOverheat(true)', (e: ProceduralSoundEngine) => e.playOverheat(true)],
    ] as const) {
      const h = createHarness({ maxVoices: 1, seed: 0x51e56 });
      expect(seedEqualOrHigher(h.engine), label).toBe(true);
      const oBefore = h.ctx.oscs.length;
      const sBefore = h.ctx.sources.length;
      expect(h.engine.playKilnDraftWind(300), `P2 must NOT preempt ${label}`).toBe(false);
      expect(h.ctx.oscs.length, `blocked by ${label} spawns 0 oscs`).toBe(oBefore);
      expect(h.ctx.sources.length, `blocked by ${label} spawns 0 noises`).toBe(sBefore);
      h.engine.dispose();
    }

    // 5D. Centered pan: clears nextVoicePan = 0 before canSynthesize (with non-vacuous panner positive control)
    {
      const h = createHarness({ seed: 0x51e60 });
      // Positive control: panned playFire creates 1 StereoPannerNode
      h.engine.setNextVoicePan(-0.65);
      expect(h.engine.playFire('ridgebreaker')).toBe(true);
      expect(h.ctx.panners).toHaveLength(1);
      expect(h.ctx.panners[0]!.pan.value).toBeCloseTo(-0.65, 4);

      // Pre-armed pan is cleared by playKilnDraftWind(300) -> 0 new panners & zero stale bleed into follow-up cue
      h.advanceMs(100);
      h.engine.setNextVoicePan(-0.65);
      expect(h.engine.playKilnDraftWind(300)).toBe(true);
      expect(h.ctx.panners, 'playKilnDraftWind(300) centered -> 0 new panners').toHaveLength(1);
      h.advanceMs(100);
      expect(h.engine.playFire('ridgebreaker')).toBe(true);
      expect(h.ctx.panners, 'no stale pan leak after playKilnDraftWind').toHaveLength(1);

      // Even when blocked (muted), nextVoicePan = 0 is cleared before canSynthesize()
      h.engine.setMuted(true);
      h.engine.setNextVoicePan(0.75);
      expect(h.engine.playKilnDraftWind(360)).toBe(false);
      h.engine.setMuted(false);
      h.advanceMs(100);
      expect(h.engine.playFire('ridgebreaker')).toBe(true);
      expect(h.ctx.panners, 'pan cleared even when canSynthesize() failed').toHaveLength(1);
      expect(h.ctx.violations).toEqual([]);
      h.engine.dispose();
    }

    // 5E. Typed KilnDraftWindEvent coalescing (6 permutations, active:false silence, boundary/non-finite parity)
    const mkEv = (durationTicks: number, active = true): KilnDraftWindEvent => ({
      type: 'kiln_draft_wind',
      tick: 14,
      active,
      durationTicks,
    });
    const ref300Sha = sha256(snapshotCue(300, 0x51f66));
    const ref240Sha = sha256(snapshotCue(240, 0x51f66));
    const ref360Sha = sha256(snapshotCue(360, 0x51f66));
    const ref180Sha = sha256(snapshotCue(180, 0x51f66));
    const ref239_99Sha = sha256(snapshotCue(239.99, 0x51f66));

    const perms: readonly (readonly [number, number, number])[] = [
      [90, 300, 180],
      [90, 180, 300],
      [180, 90, 300],
      [180, 300, 90],
      [300, 90, 180],
      [300, 180, 90],
    ];
    for (const perm of perms) {
      const h = createHarness({ seed: 0x51f66 });
      h.engine.consumeSimEvents([mkEv(360, false), ...perm.map((v) => mkEv(v, true))]);
      const snap = sliceVoiceSnapshot(h.ctx, h.ctx.oscs.length > 0, 0, 0, 1.0);
      expect(snap.oscs).toHaveLength(3);
      expect(snap.noises).toHaveLength(2);
      expect(h.ctx.panners).toHaveLength(0);
      expect(sha256(snap), `perm ${perm.join(',')} matches direct playKilnDraftWind(300)`).toBe(
        ref300Sha,
      );
      h.engine.dispose();
    }

    // active:false only -> strictly silent (0 oscs, 0 noises, 0 voices)
    {
      const h = createHarness({ seed: 0x51f66 });
      h.engine.consumeSimEvents([mkEv(360, false)]);
      expect(h.ctx.oscs).toHaveLength(0);
      expect(h.ctx.sources).toHaveLength(0);
      expect(h.engine.getTelemetry().playedCount).toBe(0);
      h.engine.dispose();
    }

    for (const [label, events, expectedSha, expectedOscs] of [
      ['active:false 360 ignored when active:true 180 present', [mkEv(360, false), mkEv(180, true)], ref180Sha, 2],
      ['[NaN, 300]', [mkEv(Number.NaN), mkEv(300)], ref300Sha, 3],
      ['[+Inf, 300]', [mkEv(Number.POSITIVE_INFINITY), mkEv(300)], ref300Sha, 3],
      ['[-Inf, 300]', [mkEv(Number.NEGATIVE_INFINITY), mkEv(300)], ref300Sha, 3],
      ['[239.99, 240]', [mkEv(239.99), mkEv(240)], ref240Sha, 3],
      ['[1e308]', [mkEv(1e308)], ref360Sha, 3],
      ['[239.99] sub-threshold', [mkEv(239.99)], ref239_99Sha, 2],
    ] as const) {
      const h = createHarness({ seed: 0x51f66 });
      h.engine.consumeSimEvents(events);
      const snap = sliceVoiceSnapshot(h.ctx, h.ctx.oscs.length > 0, 0, 0, 1.0);
      expect(snap.oscs, label).toHaveLength(expectedOscs);
      expect(snap.noises, label).toHaveLength(2);
      expect(h.ctx.panners, `${label}: centered`).toHaveLength(0);
      expect(sha256(snap), label).toBe(expectedSha);
      h.engine.dispose();
    }

    // 5F. Anchored brace-matched static zero-GC & Batch-4 marker lock on playKilnDraftWind
    const src = readFileSync(resolve(process.cwd(), 'src/audio/soundEngine.ts'), 'utf8');
    expect(src).toContain('\n  playKilnDraftWind(durationTicks?: number): boolean {');
    const body = extractMethodBody(src, 'playKilnDraftWind(');

    const panZeroIdx = body.indexOf('this.nextVoicePan = 0;');
    const canSynthIdx = body.indexOf('if (!this.canSynthesize())');
    const slotIdx = body.indexOf('this.prepareVoiceSlot(');
    const pitchIdx = body.indexOf('this.nextPitchFactor(');
    expect(panZeroIdx).toBeGreaterThan(-1);
    expect(canSynthIdx).toBeGreaterThan(panZeroIdx);
    expect(slotIdx).toBeGreaterThan(canSynthIdx);
    expect(pitchIdx).toBeGreaterThan(slotIdx);

    expect(body).toContain('this.setScratchTone(');
    expect(body).toContain('this.setScratchNoise(');
    expect(body).toContain('Math.trunc(clampedTicks)');
    expect(body).toContain('putFilteredTone(');
    expect(body).toContain('this.tonesViews[3]');
    expect(body).toContain('this.tonesViews[2]');
    expect(body).toContain('this.noisesViews[2]');
    expect(body).toContain('this.renderVoice(');
    expect(body).not.toContain('renderVoice([');
    expect(body).not.toMatch(/\bany\b/);
    expect(body).not.toMatch(/\bfor\s*\([^)]*\bof\b/);
    expect(body).not.toMatch(/\bnew\s+(?:Array|Float32Array|Object|Map|Set)\b/);
    expect(body).not.toMatch(/\bMath\s*\.\s*random\b/);
    expect(body).not.toContain('setTargetAtTime');
    expect(body).not.toMatch(/(?:^|[^a-z])waves?(?:[^a-z]|$)|\bzombies?\b/i);
  });
});
