import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ProceduralSoundEngine,
  THERMAL_SHIELD_CAPACITOR_THROTTLE_MS,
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
import type { ThermalShieldCapacitorEvent } from '../src/sim/types.ts';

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

  constructor(label: string, violations: string[]) {
    this.label = label;
    this.violations = violations;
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
  constructor(label: string, violations: string[]) {
    this.gain = new MockParam(`${label}.gain`, violations);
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

class MockStereoPanner implements StereoPannerNodeLike {
  readonly pan: MockParam;
  constructor(label: string, violations: string[]) {
    this.pan = new MockParam(`${label}.pan`, violations);
  }
  connect(): void {}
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
  readonly panners: MockStereoPanner[] = [];
  readonly violations: string[] = [];

  constructor(sampleRate = 48000) {
    this.sampleRate = sampleRate;
  }

  createOscillator(): OscillatorNodeLike {
    const o = new MockOsc(`osc[${this.oscs.length}]`, this.violations);
    this.oscs.push(o);
    return o;
  }
  createGain(): GainNodeLike {
    const g = new MockGain(`gain[${this.gains.length}]`, this.violations);
    this.gains.push(g);
    return g;
  }
  createBiquadFilter(): BiquadFilterNodeLike {
    const f = new MockFilter(`filter[${this.filters.length}]`, this.violations);
    this.filters.push(f);
    return f;
  }
  createBufferSource(): AudioBufferSourceNodeLike {
    const s = new MockBufferSource(`buf[${this.sources.length}]`, this.violations);
    this.sources.push(s);
    return s;
  }
  createStereoPanner(): StereoPannerNodeLike {
    const p = new MockStereoPanner(`pan[${this.panners.length}]`, this.violations);
    this.panners.push(p);
    return p;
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
  nextVoicePan: number;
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
    seed: opts?.seed ?? 0x52a11,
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
  const layerPeaks: number[] = [];
  for (const o of oscs) {
    const g = ctx.gainForOsc(o);
    if (g && g.gain.ops.length > 0) {
      const pk = Math.max(...g.gain.ops.map((op) => op.value));
      layerPeaks.push(Number(pk.toFixed(6)));
      sumPeak += pk;
    }
  }
  for (const s of sources) {
    const g = ctx.gainForSource(s);
    if (g && g.gain.ops.length > 0) {
      const pk = Math.max(...g.gain.ops.map((op) => op.value));
      layerPeaks.push(Number(pk.toFixed(6)));
      sumPeak += pk;
    }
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
    layerPeaks,
    sumPeak: Number(sumPeak.toFixed(6)),
  };
}

function snapshotCue(cancelledOverheat?: boolean, barrierConsumed?: number, seed = 0x52a11) {
  const h = createHarness({ seed });
  const played = h.engine.playThermalShieldCapacitor(cancelledOverheat, barrierConsumed);
  expect(h.ctx.violations).toEqual([]);
  expect(h.ctx.panners).toHaveLength(0);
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

describe('[M5-52] #58 thermal_shield_capacitor heavy barrier heat dump (!isCancelled && barrier >= 60) crystalline condenser harmonic bell', () => {
  it('1. preserves exact sub-threshold 3-osc baseline (< 60) and untouched 4-osc cancelledOverheat=true relief bloom with SHA-256 bit-identity', () => {
    // Pinned pre-M5-52 baseline SHA-256 digests (captured on unmodified src/audio/soundEngine.ts)
    const BASELINE_FALSE_SHA: Readonly<Record<string, string>> = {
      '0': '18762b5d45aff49af92a9e2e0cf14dee19b16aaad5f13d528020a337806240d6',
      '30': '866eab778b7a87acca6ff1f34a6e8a765f7cc62753af68537f87036fcd2aed64',
      '40': 'd20f4b9416711aaa03445b55d0d4fa18f4cd5bc2f77051ae0ad2587e7c50b208',
      '59': '2fc0c6df03a08c5b27f3d1470bbdfcb3a854cfe3516c12777726a81cd69b590b',
      '59.99': 'c21e20203bfc28d7f2867c1de6b45accca7ee6338f01c52a9a62d93083efde82',
    };
    const BASELINE_TRUE_SHA: Readonly<Record<string, string>> = {
      '30': 'df54ccb2a8f0c64dd5d736adc89e7db18706e43915adf808d5504fac9d53cf54',
      '40': 'a69968ea344a12eb242c423f922a850e5aaff96aef7045853214a902a663a6ac',
      '60': '53234081de74c6afa6258340f7ef83c3c9e84b2475641c59932539a22a2b5a42',
      '120': '8f84fd2757b5c578638459fd267461418aa43be9f6e3543b88122c11a6e0b158',
    };

    for (const low of [0, 30, 40, 59, 59.99]) {
      const snap = snapshotCue(false, low);
      expect(snap.played).toBe(true);
      expect(snap.oscs, `(!cancel, barrier=${low}) must stay 3 oscs`).toHaveLength(3);
      expect(snap.noises).toHaveLength(1);
      expect(sha256(snap), `(!cancel, barrier=${low}) bit-identical SHA-256`).toBe(
        BASELINE_FALSE_SHA[String(low)],
      );
    }

    // Fallback & lower-clamp SHA-256 bit-identity for !isCancelled
    const defHash = BASELINE_FALSE_SHA['30']!;
    expect(sha256(snapshotCue(false, undefined))).toBe(defHash);
    expect(sha256(snapshotCue(false, Number.NaN))).toBe(defHash);
    expect(sha256(snapshotCue(false, Number.POSITIVE_INFINITY))).toBe(defHash);
    expect(sha256(snapshotCue(false, Number.NEGATIVE_INFINITY))).toBe(defHash);
    expect(sha256(snapshotCue(undefined, undefined))).toBe(defHash);

    const zeroHash = BASELINE_FALSE_SHA['0']!;
    expect(sha256(snapshotCue(false, -10))).toBe(zeroHash);

    // cancelledOverheat=true MUST keep untouched 4-osc highpass sine relief bloom at ALL barrier values
    for (const b of [30, 40, 60, 120] as const) {
      const snap = snapshotCue(true, b);
      expect(snap.played).toBe(true);
      expect(snap.oscs, `(cancel=true, barrier=${b}) must stay 4 oscs`).toHaveLength(4);
      expect(snap.noises).toHaveLength(1);
      expect(sha256(snap), `(cancel=true, barrier=${b}) bit-identical SHA-256`).toBe(
        BASELINE_TRUE_SHA[String(b)],
      );

      const barrierNorm = b / 120;
      const gainScale = 0.85 + barrierNorm * 0.16;
      const durScale = 0.9 + barrierNorm * 0.2;
      const pitch = snap.oscs[2]!.freqOps[0]!.v / 1175;
      const t3 = snap.oscs[3]!;
      expect(t3.type, `(cancel=true, barrier=${b}) tone 3 remains sine`).toBe('sine');
      expect(t3.startedAt, `(cancel=true, barrier=${b}) tone 3 +82ms`).toBeCloseTo(0.082, 5);
      expect(
        t3.gainOps[t3.gainOps.length - 1]!.t - t3.startedAt,
        `(cancel=true, barrier=${b}) tone 3 envelope dur`,
      ).toBeCloseTo(0.22 * durScale, 4);
      expect(t3.freqOps[0]!.v).toBeCloseTo(1976 * pitch, 1);
      expect(t3.freqOps[1]!.v).toBeCloseTo(2637 * pitch, 1);
      expect(t3.filter?.type, `(cancel=true, barrier=${b}) tone 3 remains highpass`).toBe(
        'highpass',
      );
      expect(t3.filter?.freqOps).toHaveLength(1);
      expect(t3.filter?.freqOps[0]!.v).toBeCloseTo(1500 * pitch, 1);
      expect(t3.filter?.qOps[0]!.v).toBeCloseTo(1.8, 4);
      expect(t3.gainOps[1]!.v).toBeCloseTo(0.105 * gainScale, 5);
    }

    // cancelledOverheat=true fallback & clamp SHA-256 identity
    expect(sha256(snapshotCue(true, undefined))).toBe(sha256(snapshotCue(true, 30)));
    expect(sha256(snapshotCue(true, Number.NaN))).toBe(sha256(snapshotCue(true, 30)));
    expect(sha256(snapshotCue(true, 500))).toBe(sha256(snapshotCue(true, 120)));

    // Locked Batch-4 contrast invariant at barrier=40
    const norm40 = snapshotCue(false, 40);
    const cancel40 = snapshotCue(true, 40);
    expect(norm40.oscs).toHaveLength(3);
    expect(cancel40.oscs).toHaveLength(4);
    const normMaxHz = Math.max(...norm40.oscs.flatMap((o) => o.freqOps.map((p) => p.v)));
    const cancelMaxHz = Math.max(...cancel40.oscs.flatMap((o) => o.freqOps.map((p) => p.v)));
    expect(cancelMaxHz).toBeGreaterThan(normMaxHz * 1.4);
  });

  it('2. activates staggered (+42ms) 4th crystalline triangle bandpass bell strictly at (!isCancelled && Math.trunc(clampedBarrier) >= 60) with monotonic 60->90->120 escalation, saturation plateau, zero overshoot, and <0.85 headroom', () => {
    const s59 = snapshotCue(false, 59.99);
    const s60 = snapshotCue(false, 60);
    const s60Half = snapshotCue(false, 60.5);
    const s90 = snapshotCue(false, 90);
    const s120 = snapshotCue(false, 120);
    const s500 = snapshotCue(false, 500);
    const sMaxVal = snapshotCue(false, Number.MAX_VALUE);

    expect(s59.oscs).toHaveLength(3);
    expect(s60.oscs).toHaveLength(4);
    expect(s60Half.oscs).toHaveLength(4);
    expect(s90.oscs).toHaveLength(4);
    expect(s120.oscs).toHaveLength(4);
    expect(sha256(s500)).toBe(sha256(s120));
    expect(sha256(sMaxVal)).toBe(sha256(s120));

    // Math.trunc quantization check: 60.5 uses heavyBarrier = 60 -> identical heavyNorm = 0 frequencies & Q
    expect(s60Half.oscs[3]!.freqOps[0]!.v).toBeCloseTo(s60.oscs[3]!.freqOps[0]!.v, 4);
    expect(s60Half.oscs[3]!.freqOps[1]!.v).toBeCloseTo(s60.oscs[3]!.freqOps[1]!.v, 4);
    expect(s60Half.oscs[3]!.filter!.freqOps[0]!.v).toBeCloseTo(
      s60.oscs[3]!.filter!.freqOps[0]!.v,
      4,
    );
    expect(s60Half.oscs[3]!.filter!.freqOps[1]!.v).toBeCloseTo(
      s60.oscs[3]!.filter!.freqOps[1]!.v,
      4,
    );
    expect(s60Half.oscs[3]!.filter!.qOps[0]!.v).toBeCloseTo(s60.oscs[3]!.filter!.qOps[0]!.v, 4);

    for (const [barrier, snap] of [
      [60, s60],
      [90, s90],
      [120, s120],
    ] as const) {
      const barrierNorm = barrier / 120;
      const heavyNorm = (barrier - 60) / 60;
      const gainScale = 0.85 + barrierNorm * 0.16;
      const durScale = 0.9 + barrierNorm * 0.2;
      const pitch = snap.oscs[2]!.freqOps[0]!.v / 880;
      const t2 = snap.oscs[2]!;
      const t3 = snap.oscs[3]!;

      expect(t3.type, `barrier=${barrier} triangle`).toBe('triangle');
      expect(t3.startedAt, `barrier=${barrier} +42ms offset`).toBeCloseTo(0.042, 5);
      expect(t3.gainOps[1]!.t - t3.gainOps[0]!.t, `barrier=${barrier} 3ms attack`).toBeCloseTo(
        0.003,
        5,
      );
      expect(
        t3.gainOps[t3.gainOps.length - 1]!.t - t3.startedAt,
        `barrier=${barrier} exact envelope duration`,
      ).toBeCloseTo((0.165 + heavyNorm * 0.025) * durScale, 4);
      expect(t3.freqOps[0]!.v, `barrier=${barrier} startHz`).toBeCloseTo(
        (1520 + heavyNorm * 280) * pitch,
        1,
      );
      expect(t3.freqOps[1]!.v, `barrier=${barrier} endHz`).toBeCloseTo(
        (2140 + heavyNorm * 380) * pitch,
        1,
      );
      expect(t3.freqOps[1]!.v, `barrier=${barrier} ascending chime`).toBeGreaterThan(
        t3.freqOps[0]!.v,
      );
      expect(t3.freqOps[1]!.v, `barrier=${barrier} <= 8000 Hz`).toBeLessThanOrEqual(8000);

      expect(t3.filter?.type, `barrier=${barrier} bandpass`).toBe('bandpass');
      expect(t3.filter!.freqOps[0]!.v, `barrier=${barrier} filter startHz`).toBeCloseTo(
        (1860 + heavyNorm * 340) * pitch,
        1,
      );
      expect(t3.filter!.freqOps[1]!.v, `barrier=${barrier} filter endHz`).toBeCloseTo(
        (2580 + heavyNorm * 440) * pitch,
        1,
      );
      expect(t3.filter!.qOps[0]!.v, `barrier=${barrier} filter Q`).toBeCloseTo(
        4.4 + heavyNorm * 0.8,
        4,
      );

      const expectedPeak = (0.052 + heavyNorm * 0.024) * gainScale;
      expect(t3.gainOps[1]!.v, `barrier=${barrier} peakGain`).toBeCloseTo(expectedPeak, 5);
      expect(t3.gainOps[1]!.v, `barrier=${barrier} tone3 peak in (0.02, 0.45)`).toBeGreaterThan(
        0.02,
      );
      expect(t3.gainOps[1]!.v, `barrier=${barrier} tone3 peak in (0.02, 0.45)`).toBeLessThan(0.45);
      for (const pk of snap.layerPeaks) {
        expect(pk, `barrier=${barrier} layer peak > 0.02`).toBeGreaterThan(0.02);
        expect(pk, `barrier=${barrier} layer peak < 0.45`).toBeLessThan(0.45);
      }

      // Zero duration overshoot past Tone 2
      expect(
        t3.stoppedAt,
        `barrier=${barrier} zero duration overshoot past Tone 2`,
      ).toBeLessThanOrEqual(t2.stoppedAt + 1e-6);

      // 5-layer headroom budget (< 0.72 < 0.85)
      expect(snap.sumPeak, `barrier=${barrier} sumPeak < 0.72`).toBeLessThan(0.72);
      expect(snap.sumPeak, `barrier=${barrier} sumPeak < 0.85`).toBeLessThan(0.85);
    }

    // Strict monotonic escalation 60 -> 90 -> 120 across all heavy condenser dimensions
    expect(s60.oscs[3]!.freqOps[0]!.v).toBeLessThan(s90.oscs[3]!.freqOps[0]!.v);
    expect(s90.oscs[3]!.freqOps[0]!.v).toBeLessThan(s120.oscs[3]!.freqOps[0]!.v);
    expect(s60.oscs[3]!.freqOps[1]!.v).toBeLessThan(s90.oscs[3]!.freqOps[1]!.v);
    expect(s90.oscs[3]!.freqOps[1]!.v).toBeLessThan(s120.oscs[3]!.freqOps[1]!.v);
    expect(s60.oscs[3]!.stoppedAt - s60.oscs[3]!.startedAt).toBeLessThan(
      s90.oscs[3]!.stoppedAt - s90.oscs[3]!.startedAt,
    );
    expect(s90.oscs[3]!.stoppedAt - s90.oscs[3]!.startedAt).toBeLessThan(
      s120.oscs[3]!.stoppedAt - s120.oscs[3]!.startedAt,
    );
    expect(s60.oscs[3]!.gainOps[1]!.v).toBeLessThan(s90.oscs[3]!.gainOps[1]!.v);
    expect(s90.oscs[3]!.gainOps[1]!.v).toBeLessThan(s120.oscs[3]!.gainOps[1]!.v);
    expect(s60.oscs[3]!.filter!.freqOps[0]!.v).toBeLessThan(s90.oscs[3]!.filter!.freqOps[0]!.v);
    expect(s90.oscs[3]!.filter!.freqOps[0]!.v).toBeLessThan(s120.oscs[3]!.filter!.freqOps[0]!.v);
    expect(s60.oscs[3]!.filter!.freqOps[1]!.v).toBeLessThan(s90.oscs[3]!.filter!.freqOps[1]!.v);
    expect(s90.oscs[3]!.filter!.freqOps[1]!.v).toBeLessThan(s120.oscs[3]!.filter!.freqOps[1]!.v);
    expect(s60.oscs[3]!.filter!.qOps[0]!.v).toBeLessThan(s90.oscs[3]!.filter!.qOps[0]!.v);
    expect(s90.oscs[3]!.filter!.qOps[0]!.v).toBeLessThan(s120.oscs[3]!.filter!.qOps[0]!.v);
    expect(s60.sumPeak).toBeLessThan(s90.sumPeak);
    expect(s90.sumPeak).toBeLessThan(s120.sumPeak);
  });

  it('3. preserves exact post-call rngState parity (59 vs 60/90/120/500), overwrites pre-dirtied scratch slot 3, and leaks ZERO state into follow-up sub-threshold & unfiltered slot-3 voices', () => {
    const runSeq = (firstBarrier: number) => {
      const h = createHarness({ seed: 0x52b22 });
      // Pre-dirty slot 3 scratch fields before calling playThermalShieldCapacitor
      h.internal.s.a[3]!.sustainSec = 0.05;
      h.internal.s.b[3]!.midHz = 3100;
      h.internal.s.b[3]!.midRatio = 0.42;

      const rngBefore = h.internal.rngState;
      expect(h.engine.playThermalShieldCapacitor(false, firstBarrier)).toBe(true);
      const rngAfter = h.internal.rngState;
      expect(rngAfter).not.toBe(rngBefore);
      const postSustainSec = h.internal.s.a[3]!.sustainSec;
      const postMidHz = h.internal.s.b[3]!.midHz;
      const postMidRatio = h.internal.s.b[3]!.midRatio;
      const firstSnap = sliceVoiceSnapshot(h.ctx, true, 0, 0, 1.0);

      // Follow-up sub-threshold playThermalShieldCapacitor(false, 40) must stay 3 oscs with bit-exact SHA-256
      h.advanceMs(THERMAL_SHIELD_CAPACITOR_THROTTLE_MS + 20);
      const o1 = h.ctx.oscs.length;
      const s1 = h.ctx.sources.length;
      const t1 = h.ctx.currentTime;
      expect(h.engine.playThermalShieldCapacitor(false, 40)).toBe(true);
      const followCap = sliceVoiceSnapshot(h.ctx, true, o1, s1, t1);

      // Follow-up unfiltered slot-3 cue (playEmergencyBulkhead(132)) must have null filter on slot 3 & exact SHA-256
      h.advanceMs(50);
      const o2 = h.ctx.oscs.length;
      const s2 = h.ctx.sources.length;
      const t2 = h.ctx.currentTime;
      expect(h.engine.playEmergencyBulkhead(132)).toBe(true);
      const followBulkhead = sliceVoiceSnapshot(h.ctx, true, o2, s2, t2);
      expect(h.ctx.violations).toEqual([]);
      expect(h.ctx.panners).toHaveLength(0);
      h.engine.dispose();

      return {
        rngAfter,
        postSustainSec,
        postMidHz,
        postMidRatio,
        firstSnap,
        followCapOscs: followCap.oscs.length,
        followCapSha: sha256(followCap),
        followBulkheadOscs: followBulkhead.oscs.length,
        followBulkheadSlot3Filter: followBulkhead.oscs[3]!.filter,
        followBulkheadSha: sha256(followBulkhead),
      };
    };

    const base = runSeq(59);
    expect(base.firstSnap.oscs).toHaveLength(3);
    expect(base.followCapOscs).toBe(3);
    expect(base.followBulkheadOscs).toBe(4);
    expect(base.followBulkheadSlot3Filter).toBeNull();

    for (const highBarrier of [60, 90, 120, 500]) {
      const res = runSeq(highBarrier);
      const cleanSnap = snapshotCue(false, highBarrier, 0x52b22);
      expect(res.rngAfter, `barrier=${highBarrier}: exact post-call rngState parity`).toBe(
        base.rngAfter,
      );
      expect(res.firstSnap.oscs, `barrier=${highBarrier}: heavy 4-osc voice`).toHaveLength(4);
      // Verify pre-dirtied sustainSec & midHz/midRatio on slot 3 were cleanly overwritten (exact SHA-256 match vs clean harness)
      expect(res.postSustainSec, `barrier=${highBarrier}: sustainSec cleared to 0`).toBe(0);
      expect(res.postMidHz, `barrier=${highBarrier}: midHz cleared`).toBeUndefined();
      expect(res.postMidRatio, `barrier=${highBarrier}: midRatio cleared`).toBeUndefined();
      expect(
        sha256(res.firstSnap),
        `barrier=${highBarrier}: pre-dirtied slot 3 matches clean SHA-256 bit-for-bit`,
      ).toBe(sha256(cleanSnap));
      expect(
        res.firstSnap.oscs[3]!.filter!.freqOps,
        `barrier=${highBarrier}: no midpoint op from pre-dirtied midHz/midRatio`,
      ).toHaveLength(2);
      expect(res.followCapOscs, `barrier=${highBarrier}: follow-up stays 3 oscs`).toBe(3);
      expect(res.followCapSha, `barrier=${highBarrier}: follow-up sub-threshold SHA-256`).toBe(
        base.followCapSha,
      );
      expect(
        res.followBulkheadSlot3Filter,
        `barrier=${highBarrier}: zero filter bleed into bulkhead slot 3`,
      ).toBeNull();
      expect(
        res.followBulkheadSha,
        `barrier=${highBarrier}: follow-up bulkhead SHA-256`,
      ).toBe(base.followBulkheadSha);
    }
  });

  it('4. enforces Nyquist bounds across BOTH oscs AND filters at [8000, 4000, 2000, 1000] Hz, real cancelScheduledValues, and #842 MAX_SAFE_AUDIO_TIME_SEC (1e9 & poisoned 1e9+500 heal)', () => {
    // Explicit verification that MockParam.cancelScheduledValues truncates future ops
    const probeViolations: string[] = [];
    const probeParam = new MockParam('probe', probeViolations);
    probeParam.setValueAtTime(100, 1.0);
    probeParam.linearRampToValueAtTime(200, 1.5);
    probeParam.exponentialRampToValueAtTime(50, 2.0);
    probeParam.cancelScheduledValues(1.5);
    expect(probeParam.ops).toHaveLength(1);
    expect(probeParam.ops[0]!.time).toBe(1.0);
    expect(probeViolations).toEqual([]);

    for (const sr of [8000, 4000, 2000, 1000]) {
      const h = createHarness({ sampleRate: sr, seed: 0x52c33 });
      expect(h.engine.playThermalShieldCapacitor(false, 120)).toBe(true);
      expect(h.ctx.violations).toEqual([]);
      expect(h.ctx.oscs).toHaveLength(4);
      expect(h.ctx.filters).toHaveLength(4);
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
    const hi = createHarness({ startTime: 1e9, seed: 0x52d44 });
    expect(hi.engine.playThermalShieldCapacitor(false, 120)).toBe(true);
    expect(hi.ctx.violations).toEqual([]);
    expect(hi.ctx.oscs).toHaveLength(4);
    expect(hi.ctx.sources).toHaveLength(1);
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
    const poisoned = createHarness({ startTime: 1e9 + 500, seed: 0x52d45 });
    expect(poisoned.engine.playThermalShieldCapacitor(false, 120)).toBe(true);
    expect(poisoned.ctx.violations).toEqual([]);
    expect(poisoned.ctx.oscs).toHaveLength(4);
    expect(poisoned.ctx.sources).toHaveLength(1);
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

  it('5. enforces throttle-first, all 7 fail-closed guards, P3 preemption rules, centered pan (nextVoicePan=0), 6-perm typed coalescing (cancelledOverheat priority), and anchored zero-GC/Batch-4 static hygiene', () => {
    // 5A. Throttle-first: reject inside < THERMAL_SHIELD_CAPACITOR_THROTTLE_MS with 0 nodes & 0 PRNG steps, resume post-window
    const thr = createHarness({ seed: 0x52e11 });
    expect(thr.engine.playThermalShieldCapacitor(false, 120)).toBe(true);
    expect(thr.ctx.oscs).toHaveLength(4);
    const oscAfterFirst = thr.ctx.oscs.length;
    const fltAfterFirst = thr.ctx.filters.length;
    const srcAfterFirst = thr.ctx.sources.length;
    const rngAfterFirst = thr.internal.rngState;
    for (const ms of [0, 90, THERMAL_SHIELD_CAPACITOR_THROTTLE_MS - 1]) {
      thr.ctx.currentTime = 1.0 + ms / 1000;
      expect(thr.engine.playThermalShieldCapacitor(false, 120), `throttled at +${ms}ms`).toBe(
        false,
      );
      expect(thr.ctx.oscs.length).toBe(oscAfterFirst);
      expect(thr.ctx.filters.length).toBe(fltAfterFirst);
      expect(thr.ctx.sources.length).toBe(srcAfterFirst);
      expect(thr.internal.rngState).toBe(rngAfterFirst);
    }
    thr.ctx.currentTime = 1.0 + (THERMAL_SHIELD_CAPACITOR_THROTTLE_MS + 1) / 1000;
    expect(thr.engine.playThermalShieldCapacitor(false, 120)).toBe(true);
    expect(thr.ctx.oscs.length - oscAfterFirst).toBe(4);
    expect(thr.ctx.sources.length - srcAfterFirst).toBe(1);
    thr.ctx.triggerAllEnded();
    expect(thr.engine.getTelemetry().activeVoices).toBe(0);
    thr.engine.dispose();

    // 5B. All 7 fail-closed guards: locked, muted, masterVolume=0, suspended, closed, headless(null), disposed
    const locked = createHarness({ unlock: false, seed: 0x52e20 });
    expect(locked.engine.playThermalShieldCapacitor(false, 120)).toBe(false);
    expect(locked.ctx.oscs).toHaveLength(0);
    expect(locked.ctx.sources).toHaveLength(0);
    locked.engine.dispose();

    const muted = createHarness({ seed: 0x52e21 });
    muted.engine.setMuted(true);
    expect(muted.engine.playThermalShieldCapacitor(false, 120)).toBe(false);
    expect(muted.ctx.oscs).toHaveLength(0);
    expect(muted.ctx.sources).toHaveLength(0);
    muted.engine.dispose();

    const zeroVol = createHarness({ seed: 0x52e22 });
    zeroVol.engine.setMasterVolume(0);
    expect(zeroVol.engine.playThermalShieldCapacitor(false, 120)).toBe(false);
    expect(zeroVol.ctx.oscs).toHaveLength(0);
    expect(zeroVol.ctx.sources).toHaveLength(0);
    zeroVol.engine.dispose();

    for (const badState of ['suspended', 'closed'] as const) {
      const st = createHarness({ seed: 0x52e23 });
      st.ctx.state = badState;
      expect(st.engine.playThermalShieldCapacitor(false, 120), `state=${badState}`).toBe(false);
      expect(st.ctx.oscs).toHaveLength(0);
      expect(st.ctx.sources).toHaveLength(0);
      st.engine.dispose();
    }

    const headless = new ProceduralSoundEngine({ contextFactory: () => null, seed: 0x52e24 });
    headless.unlock();
    expect(headless.playThermalShieldCapacitor(false, 120)).toBe(false);
    expect(headless.getTelemetry().activeVoices).toBe(0);
    headless.dispose();

    const disp = createHarness({ seed: 0x52e25 });
    disp.engine.dispose();
    expect(disp.engine.playThermalShieldCapacitor(false, 120)).toBe(false);
    expect(disp.ctx.oscs).toHaveLength(0);
    expect(disp.ctx.sources).toHaveLength(0);

    // 5C. Priority P3: preempts P1 & P2 (+4 oscs, +1 noise), does NOT preempt equal P3 or higher P4
    for (const [label, seedLower] of [
      ['P1 playFire', (e: ProceduralSoundEngine) => e.playFire('ridgebreaker')],
      ['P2 playCapacitorStrike(2)', (e: ProceduralSoundEngine) => e.playCapacitorStrike(2)],
    ] as const) {
      const h = createHarness({ maxVoices: 1, seed: 0x52e55 });
      expect(seedLower(h.engine), label).toBe(true);
      const oBefore = h.ctx.oscs.length;
      const sBefore = h.ctx.sources.length;
      expect(h.engine.playThermalShieldCapacitor(false, 90), `P3 preempts ${label}`).toBe(true);
      expect(h.ctx.oscs.length - oBefore, `P3 preempt ${label} oscs`).toBe(4);
      expect(h.ctx.sources.length - sBefore, `P3 preempt ${label} noises`).toBe(1);
      expect(h.ctx.violations).toEqual([]);
      h.engine.dispose();
    }

    for (const [label, seedHigherOrEqual] of [
      ['equal P3 playOverheat(true)', (e: ProceduralSoundEngine) => e.playOverheat(true)],
      [
        'higher P4 playEmergencyBulkhead(132)',
        (e: ProceduralSoundEngine) => e.playEmergencyBulkhead(132),
      ],
    ] as const) {
      const h = createHarness({ maxVoices: 1, seed: 0x52e56 });
      expect(seedHigherOrEqual(h.engine), label).toBe(true);
      const oBefore = h.ctx.oscs.length;
      expect(h.engine.playThermalShieldCapacitor(false, 90), `P3 must NOT preempt ${label}`).toBe(
        false,
      );
      expect(h.ctx.oscs.length, `blocked by ${label} spawns 0 oscs`).toBe(oBefore);
      h.engine.dispose();
    }

    // 5D. Centered pan: clears pre-set nextVoicePan = 0 both on play and before canSynthesize fail-closed
    {
      const h = createHarness({ seed: 0x52e60 });
      h.internal.nextVoicePan = 0.55;
      expect(h.engine.playThermalShieldCapacitor(false, 90)).toBe(true);
      expect(h.internal.nextVoicePan).toBe(0);
      expect(h.ctx.panners).toHaveLength(0);

      h.engine.setMuted(true);
      h.internal.nextVoicePan = -0.45;
      expect(h.engine.playThermalShieldCapacitor(false, 90)).toBe(false);
      expect(h.internal.nextVoicePan).toBe(0);
      h.engine.dispose();
    }

    // 5E. Typed ThermalShieldCapacitorEvent 6-perm coalescing (all-false heavy AND cancelledOverheat=true priority)
    const mkEv = (
      cancelledOverheat: boolean,
      barrierConsumed: number,
    ): ThermalShieldCapacitorEvent => ({
      type: 'thermal_shield_capacitor',
      tick: 21,
      barrierConsumed,
      cancelledOverheat,
      lockCutSec: cancelledOverheat ? 2.0 : 0.6,
      resultingHeat: 0.35,
    });

    const refFalse90Sha = sha256(snapshotCue(false, 90, 0x52f66));
    const refTrue90Sha = sha256(snapshotCue(true, 90, 0x52f66));
    const refFalse60Sha = sha256(snapshotCue(false, 60, 0x52f66));
    const refFalse120Sha = sha256(snapshotCue(false, 120, 0x52f66));
    const refFalse59Sha = sha256(snapshotCue(false, 59.99, 0x52f66));

    // 6 perms with cancelledOverheat=false -> max finite barrier (90) wins with heavy 4-osc triangle BP bell
    const falsePerms: readonly (readonly [number, number, number])[] = [
      [25, 90, 45],
      [25, 45, 90],
      [45, 25, 90],
      [45, 90, 25],
      [90, 25, 45],
      [90, 45, 25],
    ];
    for (const perm of falsePerms) {
      const h = createHarness({ seed: 0x52f66 });
      h.engine.consumeSimEvents(perm.map((b) => mkEv(false, b)));
      const snap = sliceVoiceSnapshot(h.ctx, h.ctx.oscs.length > 0, 0, 0, 1.0);
      expect(snap.oscs).toHaveLength(4);
      expect(snap.oscs[3]!.type).toBe('triangle');
      expect(snap.oscs[3]!.filter?.type).toBe('bandpass');
      expect(h.ctx.panners).toHaveLength(0);
      expect(sha256(snap), `false perm ${perm.join(',')} matches direct (false, 90)`).toBe(
        refFalse90Sha,
      );
      h.engine.dispose();
    }

    // 6 perms mixing cancelledOverheat=true (barrier=25) with false (barrier=90 & 45) -> cancel=true wins + max barrier=90
    const mixedItems: readonly (readonly [boolean, number])[] = [
      [false, 90],
      [true, 25],
      [false, 45],
    ];
    const mixedOrderings: readonly (readonly [number, number, number])[] = [
      [0, 1, 2],
      [0, 2, 1],
      [1, 0, 2],
      [1, 2, 0],
      [2, 0, 1],
      [2, 1, 0],
    ];
    for (const ord of mixedOrderings) {
      const h = createHarness({ seed: 0x52f66 });
      h.engine.consumeSimEvents(ord.map((i) => mkEv(mixedItems[i]![0], mixedItems[i]![1])));
      const snap = sliceVoiceSnapshot(h.ctx, h.ctx.oscs.length > 0, 0, 0, 1.0);
      expect(snap.oscs).toHaveLength(4);
      expect(snap.oscs[3]!.type, 'cancel=true wins -> sine relief bloom').toBe('sine');
      expect(snap.oscs[3]!.filter?.type, 'cancel=true wins -> highpass').toBe('highpass');
      expect(h.ctx.panners).toHaveLength(0);
      expect(sha256(snap), `mixed perm ${ord.join(',')} matches direct (true, 90)`).toBe(
        refTrue90Sha,
      );
      h.engine.dispose();
    }

    // Boundary & non-finite coalescing parity
    for (const [label, events, expectedSha, expectedOscs] of [
      ['[false NaN, false 90]', [mkEv(false, Number.NaN), mkEv(false, 90)], refFalse90Sha, 4],
      [
        '[false +Inf, false 90]',
        [mkEv(false, Number.POSITIVE_INFINITY), mkEv(false, 90)],
        refFalse90Sha,
        4,
      ],
      [
        '[false -Inf, false 90]',
        [mkEv(false, Number.NEGATIVE_INFINITY), mkEv(false, 90)],
        refFalse90Sha,
        4,
      ],
      ['[false 59.99, false 60]', [mkEv(false, 59.99), mkEv(false, 60)], refFalse60Sha, 4],
      ['[false 1e308]', [mkEv(false, 1e308)], refFalse120Sha, 4],
      ['[false 59.99] sub-threshold', [mkEv(false, 59.99)], refFalse59Sha, 3],
    ] as const) {
      const h = createHarness({ seed: 0x52f66 });
      h.engine.consumeSimEvents(events);
      const snap = sliceVoiceSnapshot(h.ctx, h.ctx.oscs.length > 0, 0, 0, 1.0);
      expect(snap.oscs, label).toHaveLength(expectedOscs);
      expect(h.ctx.panners, `${label}: centered pan`).toHaveLength(0);
      expect(sha256(snap), label).toBe(expectedSha);
      h.engine.dispose();
    }

    // 5F. Anchored brace-matched static zero-GC & Batch-4 hygiene lock on playThermalShieldCapacitor
    const src = readFileSync(resolve(process.cwd(), 'src/audio/soundEngine.ts'), 'utf8');
    expect(src).toContain(
      '\n  playThermalShieldCapacitor(cancelledOverheat?: boolean, barrierConsumed?: number): boolean {',
    );
    const body = extractMethodBody(src, 'playThermalShieldCapacitor(');

    // Locked Batch-4 call & ordering invariants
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
    expect(body).toContain('this.tonesViews[');
    expect(body).toContain('this.noisesViews[');
    expect(body).toContain('Math.trunc(clampedBarrier)');
    expect(body).toContain('putFilteredTone(');
    expect(body).toContain('this.renderVoice(');

    expect(body).not.toContain('renderVoice([');
    expect(body).not.toContain('`');
    expect(body).not.toMatch(/\bany\b/);
    expect(body).not.toMatch(/\bfor\s*\([^)]*\bof\b/);
    expect(body).not.toMatch(/\bMath\s*\.\s*random\b/);
    expect(body).not.toContain('setTargetAtTime');
    expect(body).not.toMatch(/\bnew\s+(?:Array|Float32Array|Object|Map|Set)\b/);
  });
});
