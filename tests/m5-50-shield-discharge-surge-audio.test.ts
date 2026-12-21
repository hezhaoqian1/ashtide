import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ProceduralSoundEngine,
  SHIELD_DISCHARGE_THROTTLE_MS,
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
} from '../src/audio/types.ts';
import type { ShieldDischargeEvent } from '../src/sim/types.ts';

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
    if (!Number.isFinite(when) || when < 0) this.violations.push(`${this.label}.start(${String(when)})`);
    this.startedAt = when;
  }
  stop(when = 0): void {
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
    if (!Number.isFinite(when) || when < 0) this.violations.push(`${this.label}.start(${String(when)})`);
    this.startedAt = when;
  }
  stop(when = 0): void {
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
    seed: opts?.seed ?? 0x50a11,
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
    })),
    sumPeak: Number(sumPeak.toFixed(6)),
  };
}

function snapshotCue(spent?: number, seed = 0x50a11) {
  const h = createHarness({ seed });
  const played = h.engine.playShieldDischarge(spent);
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

describe('[M5-50] #14 shield_discharge full-barrier (shieldSpent >= 25) crystalline capacitive surge resonance', () => {
  it('1. preserves exact sub-threshold 2-osc baseline for shieldSpent < 25 (1, 10, 18, 24, 24.99, undefined, NaN, ±Inf, <=0)', () => {
    for (const low of [1, 10, 18, 24, 24.99]) {
      const snap = snapshotCue(low);
      expect(snap.played).toBe(true);
      expect(snap.oscs, `shieldSpent=${low} must stay 2 oscs`).toHaveLength(2);
      expect(snap.noises).toHaveLength(1);
    }
    const defHash = sha256(snapshotCue(10));
    expect(sha256(snapshotCue(undefined))).toBe(defHash);
    expect(sha256(snapshotCue(Number.NaN))).toBe(defHash);
    expect(sha256(snapshotCue(Number.POSITIVE_INFINITY))).toBe(defHash);
    expect(sha256(snapshotCue(Number.NEGATIVE_INFINITY))).toBe(defHash);

    const minHash = sha256(snapshotCue(1));
    expect(sha256(snapshotCue(0))).toBe(minHash);
    expect(sha256(snapshotCue(-12))).toBe(minHash);
  });

  it('2. activates staggered (+22ms) 3rd ascending triangle bandpass resonance strictly at shieldSpent >= 25 (25..30) with exact monotonic escalation and plateau at 30', () => {
    const s24 = snapshotCue(24.99);
    const s25 = snapshotCue(25);
    const s27 = snapshotCue(27);
    const s30 = snapshotCue(30);
    const sOver = snapshotCue(999);
    const sMaxVal = snapshotCue(Number.MAX_VALUE);

    expect(s24.oscs).toHaveLength(2);
    expect(s25.oscs).toHaveLength(3);
    expect(s27.oscs).toHaveLength(3);
    expect(s30.oscs).toHaveLength(3);
    expect(sha256(sOver)).toBe(sha256(s30));
    expect(sha256(sMaxVal)).toBe(sha256(s30));

    for (const [label, snap] of [['25', s25], ['27', s27], ['30', s30]] as const) {
      const t2 = snap.oscs[2]!;
      expect(t2.type, `spent=${label} triangle`).toBe('triangle');
      expect(t2.startedAt, `spent=${label} +22ms offset`).toBeCloseTo(0.022, 5);
      expect(t2.filter?.type, `spent=${label} bandpass`).toBe('bandpass');
      expect(t2.freqOps[1]!.v, `spent=${label} ascending chime`).toBeGreaterThan(t2.freqOps[0]!.v);
      expect(t2.freqOps[1]!.v, `spent=${label} <= 8000 Hz`).toBeLessThanOrEqual(8000);
      expect(t2.stoppedAt, `spent=${label} zero duration overshoot`).toBeLessThanOrEqual(
        snap.noises[0]!.stoppedAt + 1e-6,
      );
      expect(snap.sumPeak, `spent=${label} sumPeak < 0.50`).toBeLessThan(0.5);
    }

    expect(s25.oscs[2]!.freqOps[0]!.v).toBeLessThan(s27.oscs[2]!.freqOps[0]!.v);
    expect(s27.oscs[2]!.freqOps[0]!.v).toBeLessThan(s30.oscs[2]!.freqOps[0]!.v);
    expect(s25.oscs[2]!.gainOps[1]!.v).toBeLessThan(s27.oscs[2]!.gainOps[1]!.v);
    expect(s27.oscs[2]!.gainOps[1]!.v).toBeLessThan(s30.oscs[2]!.gainOps[1]!.v);
    expect(s25.oscs[2]!.filter!.qOps[0]!.v).toBeLessThan(s30.oscs[2]!.filter!.qOps[0]!.v);
    expect(s25.sumPeak).toBeLessThan(s27.sumPeak);
    expect(s27.sumPeak).toBeLessThan(s30.sumPeak);
  });

  it('3. consumes ZERO extra PRNG steps (post-call rngState & follow-up SHA-256), overwrites pre-dirtied scratch slot 2, and leaks ZERO filter/scratch into follow-up voices', () => {
    const runSeq = (firstSpent: number) => {
      const h = createHarness({ seed: 0x50b22 });
      // Pre-dirty slot 2 scratch fields before calling playShieldDischarge
      h.internal.s.a[2]!.sustainSec = 0.05;
      h.internal.s.b[2]!.midHz = 3100;
      h.internal.s.b[2]!.midRatio = 0.42;

      const rngBefore = h.internal.rngState;
      expect(h.engine.playShieldDischarge(firstSpent)).toBe(true);
      const rngAfter = h.internal.rngState;
      expect(rngAfter).not.toBe(rngBefore);

      // Follow-up sub-threshold playShieldDischarge(20) must stay 2 oscs with bit-exact SHA-256
      h.advanceMs(SHIELD_DISCHARGE_THROTTLE_MS + 20);
      const o1 = h.ctx.oscs.length;
      const s1 = h.ctx.sources.length;
      const t1 = h.ctx.currentTime;
      expect(h.engine.playShieldDischarge(20)).toBe(true);
      const followDischarge = sliceVoiceSnapshot(h.ctx, true, o1, s1, t1);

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
        followDischargeOscs: followDischarge.oscs.length,
        followDischargeSha: sha256(followDischarge),
        followStaggerSlot2Filter: followStagger.oscs[2]!.filter,
        followStaggerSha: sha256(followStagger),
      };
    };

    const base = runSeq(24);
    expect(base.followDischargeOscs).toBe(2);
    expect(base.followStaggerSlot2Filter).toBeNull();

    for (const highSpent of [25, 27, 30, 999]) {
      const res = runSeq(highSpent);
      expect(res.rngAfter, `spent=${highSpent}: exact post-call rngState parity`).toBe(base.rngAfter);
      expect(res.followDischargeOscs, `spent=${highSpent}: follow-up stays 2 oscs`).toBe(2);
      expect(res.followDischargeSha, `spent=${highSpent}: follow-up discharge SHA-256`).toBe(base.followDischargeSha);
      expect(res.followStaggerSlot2Filter, `spent=${highSpent}: zero filter bleed into slot 2`).toBeNull();
      expect(res.followStaggerSha, `spent=${highSpent}: follow-up stagger SHA-256`).toBe(base.followStaggerSha);
    }
  });

  it('4. enforces Nyquist bounds across oscs AND filters at [8000, 4000, 2000, 1000] Hz and #842 MAX_SAFE_AUDIO_TIME_SEC (1e9 & poisoned 1e9+500)', () => {
    for (const sr of [8000, 4000, 2000, 1000]) {
      const h = createHarness({ sampleRate: sr, seed: 0x50c33 });
      expect(h.engine.playShieldDischarge(30)).toBe(true);
      expect(h.ctx.violations).toEqual([]);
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
    const hi = createHarness({ startTime: 1e9, seed: 0x50d44 });
    expect(hi.engine.playShieldDischarge(30)).toBe(true);
    expect(hi.ctx.violations).toEqual([]);
    expect(hi.ctx.oscs).toHaveLength(3);
    expect(hi.engine.getTelemetry().activeVoices).toBe(1);
    for (const o of hi.ctx.oscs) {
      expect(Number.isFinite(o.startedAt) && o.startedAt >= 1e9).toBe(true);
      expect(Number.isFinite(o.stoppedAt) && o.stoppedAt <= 1e9 + 60).toBe(true);
    }
    hi.engine.dispose();

    // Poisoned currentTime = 1e9 + 500 heals cleanly to finite 0-anchored schedule
    const poisoned = createHarness({ startTime: 1e9 + 500, seed: 0x50d45 });
    expect(poisoned.engine.playShieldDischarge(30)).toBe(true);
    expect(poisoned.ctx.violations).toEqual([]);
    expect(poisoned.ctx.oscs).toHaveLength(3);
    expect(poisoned.engine.getTelemetry().activeVoices).toBe(1);
    for (const o of poisoned.ctx.oscs) {
      expect(o.startedAt).toBeGreaterThanOrEqual(0);
      expect(o.stoppedAt).toBeLessThanOrEqual(1.0);
    }
    poisoned.engine.dispose();
  });

  it('5. enforces throttle-first (<110ms 0-node/0-PRNG), all fail-closed guards, P3 preemption rules, 6-perm typed coalescing, and anchored method-body zero-GC hygiene', () => {
    // 5A. Throttle-first: reject inside < SHIELD_DISCHARGE_THROTTLE_MS with 0 nodes & 0 PRNG steps, resume at window
    const thr = createHarness({ seed: 0x50e11 });
    expect(thr.engine.playShieldDischarge(30)).toBe(true);
    expect(thr.ctx.oscs).toHaveLength(3);
    const oscAfterFirst = thr.ctx.oscs.length;
    const fltAfterFirst = thr.ctx.filters.length;
    const srcAfterFirst = thr.ctx.sources.length;
    const rngAfterFirst = thr.internal.rngState;
    for (const ms of [0, 50, SHIELD_DISCHARGE_THROTTLE_MS - 1]) {
      thr.ctx.currentTime = 1.0 + ms / 1000;
      expect(thr.engine.playShieldDischarge(30), `throttled at +${ms}ms`).toBe(false);
      expect(thr.ctx.oscs.length).toBe(oscAfterFirst);
      expect(thr.ctx.filters.length).toBe(fltAfterFirst);
      expect(thr.ctx.sources.length).toBe(srcAfterFirst);
      expect(thr.internal.rngState).toBe(rngAfterFirst);
    }
    thr.ctx.currentTime = 1.0 + (SHIELD_DISCHARGE_THROTTLE_MS + 1) / 1000;
    expect(thr.engine.playShieldDischarge(30)).toBe(true);
    expect(thr.ctx.oscs.length - oscAfterFirst).toBe(3);
    thr.ctx.triggerAllEnded();
    expect(thr.engine.getTelemetry().activeVoices).toBe(0);
    thr.engine.dispose();

    // 5B. Fail-closed guards: locked, muted, masterVolume=0, suspended, closed, headless(null), disposed
    const locked = createHarness({ unlock: false, seed: 0x50e20 });
    expect(locked.engine.playShieldDischarge(30)).toBe(false);
    expect(locked.ctx.oscs).toHaveLength(0);
    locked.engine.dispose();

    const muted = createHarness({ seed: 0x50e21 });
    muted.engine.setMuted(true);
    expect(muted.engine.playShieldDischarge(30)).toBe(false);
    expect(muted.ctx.oscs).toHaveLength(0);
    muted.engine.dispose();

    const zeroVol = createHarness({ seed: 0x50e22 });
    zeroVol.engine.setMasterVolume(0);
    expect(zeroVol.engine.playShieldDischarge(30)).toBe(false);
    expect(zeroVol.ctx.oscs).toHaveLength(0);
    zeroVol.engine.dispose();

    for (const badState of ['suspended', 'closed'] as const) {
      const st = createHarness({ seed: 0x50e23 });
      st.ctx.state = badState;
      expect(st.engine.playShieldDischarge(30), `state=${badState}`).toBe(false);
      expect(st.ctx.oscs).toHaveLength(0);
      st.engine.dispose();
    }

    const headless = new ProceduralSoundEngine({ contextFactory: () => null, seed: 0x50e24 });
    headless.unlock();
    expect(headless.playShieldDischarge(30)).toBe(false);
    expect(headless.getTelemetry().activeVoices).toBe(0);
    headless.dispose();

    const disp = createHarness({ seed: 0x50e25 });
    disp.engine.dispose();
    expect(disp.engine.playShieldDischarge(30)).toBe(false);
    expect(disp.ctx.oscs).toHaveLength(0);

    // 5C. Priority P3: preempts P1 & P2 (+3 oscs, +1 noise), does NOT preempt equal P3 or higher P4
    for (const [label, seedLower] of [
      ['P1 playFire', (e: ProceduralSoundEngine) => e.playFire('ridgebreaker')],
      ['P2 playCapacitorStrike(2)', (e: ProceduralSoundEngine) => e.playCapacitorStrike(2)],
    ] as const) {
      const h = createHarness({ maxVoices: 1, seed: 0x50e55 });
      expect(seedLower(h.engine), label).toBe(true);
      const oBefore = h.ctx.oscs.length;
      const sBefore = h.ctx.sources.length;
      expect(h.engine.playShieldDischarge(28), `P3 preempts ${label}`).toBe(true);
      expect(h.ctx.oscs.length - oBefore, `P3 preempt ${label} oscs`).toBe(3);
      expect(h.ctx.sources.length - sBefore, `P3 preempt ${label} noises`).toBe(1);
      h.engine.dispose();
    }

    for (const [label, seedHigherOrEqual] of [
      ['equal P3 playOverheat(true)', (e: ProceduralSoundEngine) => e.playOverheat(true)],
      ['higher P4 playEmergencyBulkhead(132)', (e: ProceduralSoundEngine) => e.playEmergencyBulkhead(132)],
    ] as const) {
      const h = createHarness({ maxVoices: 1, seed: 0x50e56 });
      expect(seedHigherOrEqual(h.engine), label).toBe(true);
      const oBefore = h.ctx.oscs.length;
      expect(h.engine.playShieldDischarge(28), `P3 must NOT preempt ${label}`).toBe(false);
      expect(h.ctx.oscs.length, `blocked by ${label} spawns 0 oscs`).toBe(oBefore);
      h.engine.dispose();
    }

    // 5D. Typed ShieldDischargeEvent 6-permutation coalescing & boundary/non-finite parity vs direct playShieldDischarge
    const mkEv = (shieldSpent: number, shieldRemaining = 0): ShieldDischargeEvent => ({
      type: 'shield_discharge',
      tick: 10,
      shieldSpent,
      shieldRemaining,
    });
    const ref28Sha = sha256(snapshotCue(28, 0x50f66));
    const ref25Sha = sha256(snapshotCue(25, 0x50f66));
    const ref30Sha = sha256(snapshotCue(30, 0x50f66));
    const perms: readonly (readonly [number, number, number])[] = [
      [6, 28, 12],
      [6, 12, 28],
      [12, 6, 28],
      [12, 28, 6],
      [28, 6, 12],
      [28, 12, 6],
    ];
    for (const perm of perms) {
      const h = createHarness({ seed: 0x50f66 });
      h.engine.consumeSimEvents(perm.map((v) => mkEv(v)));
      const snap = sliceVoiceSnapshot(h.ctx, h.ctx.oscs.length > 0, 0, 0, 1.0);
      expect(snap.oscs).toHaveLength(3);
      expect(sha256(snap), `perm ${perm.join(',')} matches direct playShieldDischarge(28)`).toBe(ref28Sha);
      h.engine.dispose();
    }
    for (const [label, vals, expectedSha, expectedOscs] of [
      ['[NaN, 28]', [Number.NaN, 28], ref28Sha, 3],
      ['[+Inf, 28]', [Number.POSITIVE_INFINITY, 28], ref28Sha, 3],
      ['[-Inf, 28]', [Number.NEGATIVE_INFINITY, 28], ref28Sha, 3],
      ['[24.99, 25]', [24.99, 25], ref25Sha, 3],
      ['[1e308]', [1e308], ref30Sha, 3],
      ['[24.99] sub-threshold', [24.99], sha256(snapshotCue(24.99, 0x50f66)), 2],
    ] as const) {
      const h = createHarness({ seed: 0x50f66 });
      h.engine.consumeSimEvents(vals.map((v) => mkEv(v)));
      const snap = sliceVoiceSnapshot(h.ctx, h.ctx.oscs.length > 0, 0, 0, 1.0);
      expect(snap.oscs, label).toHaveLength(expectedOscs);
      expect(sha256(snap), label).toBe(expectedSha);
      h.engine.dispose();
    }

    // 5E. Anchored method-body zero-GC & hygiene lock on actual playShieldDischarge definition
    const src = readFileSync(resolve(process.cwd(), 'src/audio/soundEngine.ts'), 'utf8');
    expect(src).toContain('\n  playShieldDischarge(shieldSpent?: number): boolean {');
    const body = extractMethodBody(src, 'playShieldDischarge(');
    expect(body).toContain('Math.trunc(clampedSpent)');
    expect(body).toContain('putFilteredTone(');
    expect(body).toContain('s.t[3]');
    expect(body).toContain('s.t[2]');
    expect(body).toContain('s.n[1]');
    expect(body).toContain('this.renderVoice(');
    expect(body).not.toContain('renderVoice([');
    expect(body).not.toMatch(/\bany\b/);
    expect(body).not.toMatch(/\bfor\s*\([^)]*\bof\b/);
    expect(body).not.toMatch(/\bnew\s+(?:Array|Float32Array|Object|Map|Set)\b/);
  });
});
