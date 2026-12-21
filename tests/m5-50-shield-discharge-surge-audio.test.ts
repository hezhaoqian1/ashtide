import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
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
import type { SimEvent } from '../src/sim/types.ts';

interface ParamOp {
  readonly kind: 'set' | 'linear' | 'exp';
  readonly value: number;
  readonly time: number;
}

class MockParam implements AudioParamLike {
  value = 0;
  readonly ops: ParamOp[] = [];
  setValueAtTime(value: number, startTime: number): void {
    this.value = value;
    this.ops.push({ kind: 'set', value, time: startTime });
  }
  linearRampToValueAtTime(value: number, endTime: number): void {
    this.value = value;
    this.ops.push({ kind: 'linear', value, time: endTime });
  }
  exponentialRampToValueAtTime(value: number, endTime: number): void {
    this.value = value;
    this.ops.push({ kind: 'exp', value, time: endTime });
  }
  cancelScheduledValues(): void {}
}

class MockGain implements GainNodeLike {
  readonly gain = new MockParam();
  connect(): void {}
  disconnect(): void {}
}

class MockFilter implements BiquadFilterNodeLike {
  type: BiquadFilterType = 'lowpass';
  readonly frequency = new MockParam();
  readonly Q = new MockParam();
  connect(dest: unknown): void {
    void dest;
  }
  disconnect(): void {}
}

class MockOsc implements OscillatorNodeLike {
  type: OscillatorType = 'sine';
  readonly frequency = new MockParam();
  onended: (() => void) | null = null;
  startedAt = -1;
  stoppedAt = -1;
  connectedFilter: MockFilter | null = null;
  connectedGain: MockGain | null = null;
  connect(dest: unknown): void {
    if (dest instanceof MockFilter) this.connectedFilter = dest;
    if (dest instanceof MockGain) this.connectedGain = dest;
  }
  disconnect(): void {}
  start(when = 0): void { this.startedAt = when; }
  stop(when = 0): void { this.stoppedAt = when; }
}

class MockBufferSource implements AudioBufferSourceNodeLike {
  buffer: AudioBufferLike | null = null;
  loop = false;
  onended: (() => void) | null = null;
  startedAt = -1;
  stoppedAt = -1;
  connectedFilter: MockFilter | null = null;
  connect(dest: unknown): void {
    if (dest instanceof MockFilter) this.connectedFilter = dest;
  }
  disconnect(): void {}
  start(when = 0): void { this.startedAt = when; }
  stop(when = 0): void { this.stoppedAt = when; }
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
  private readonly filterToGain = new Map<MockFilter, MockGain>();

  constructor(sampleRate = 48000) {
    this.sampleRate = sampleRate;
  }

  createOscillator(): OscillatorNodeLike {
    const o = new MockOsc();
    this.oscs.push(o);
    return o;
  }
  createGain(): GainNodeLike {
    const g = new MockGain();
    this.gains.push(g);
    return g;
  }
  createBiquadFilter(): BiquadFilterNodeLike {
    const f = new MockFilter();
    const origConnect = f.connect.bind(f);
    f.connect = (dest: unknown) => {
      origConnect(dest);
      if (dest instanceof MockGain) this.filterToGain.set(f, dest);
    };
    this.filters.push(f);
    return f;
  }
  createBufferSource(): AudioBufferSourceNodeLike {
    const s = new MockBufferSource();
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
      threshold: new MockParam(),
      knee: new MockParam(),
      ratio: new MockParam(),
      attack: new MockParam(),
      release: new MockParam(),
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
  voiceGains(): MockGain[] {
    // Exclude master + bus gains (first 5 created during unlock/init)
    return this.gains.filter((g) => g.gain.ops.some((op) => op.kind === 'linear' || op.kind === 'exp'));
  }
  gainForOsc(o: MockOsc): MockGain | undefined {
    return o.connectedGain ?? (o.connectedFilter ? this.filterToGain.get(o.connectedFilter) : undefined);
  }
}

function createHarness(opts?: { seed?: number; maxVoices?: number; sampleRate?: number; startTime?: number }) {
  const ctx = new MockAudioCtx(opts?.sampleRate ?? 48000);
  if (opts?.startTime !== undefined) ctx.currentTime = opts.startTime;
  const engine = new ProceduralSoundEngine({
    contextFactory: () => ctx,
    seed: opts?.seed ?? 0x50a11,
    maxVoices: opts?.maxVoices ?? 18,
  });
  engine.unlock();
  return {
    ctx,
    engine,
    advanceMs(ms: number) {
      ctx.currentTime += ms / 1000;
    },
  };
}

function snapshotCue(spent?: number, seed = 0x50a11) {
  const h = createHarness({ seed });
  const played = h.engine.playShieldDischarge(spent);
  const voiceGains = h.ctx.voiceGains();
  const snap = {
    played,
    oscs: h.ctx.oscs.map((o) => ({
      type: o.type,
      startedAt: Number(o.startedAt.toFixed(6)),
      stoppedAt: Number(o.stoppedAt.toFixed(6)),
      freqOps: o.frequency.ops.map((p) => ({ k: p.kind, v: Number(p.value.toFixed(4)), t: Number(p.time.toFixed(6)) })),
      filter: o.connectedFilter
        ? {
            type: o.connectedFilter.type,
            freqOps: o.connectedFilter.frequency.ops.map((p) => ({ k: p.kind, v: Number(p.value.toFixed(4)), t: Number(p.time.toFixed(6)) })),
            qOps: o.connectedFilter.Q.ops.map((p) => ({ k: p.kind, v: Number(p.value.toFixed(4)), t: Number(p.time.toFixed(6)) })),
          }
        : null,
      gainOps: (h.ctx.gainForOsc(o)?.gain.ops ?? []).map((p) => ({ k: p.kind, v: Number(p.value.toFixed(6)), t: Number(p.time.toFixed(6)) })),
    })),
    noises: h.ctx.sources.map((s) => ({
      startedAt: Number(s.startedAt.toFixed(6)),
      stoppedAt: Number(s.stoppedAt.toFixed(6)),
      filter: s.connectedFilter
        ? {
            type: s.connectedFilter.type,
            freqOps: s.connectedFilter.frequency.ops.map((p) => ({ k: p.kind, v: Number(p.value.toFixed(4)), t: Number(p.time.toFixed(6)) })),
            qOps: s.connectedFilter.Q.ops.map((p) => ({ k: p.kind, v: Number(p.value.toFixed(4)), t: Number(p.time.toFixed(6)) })),
          }
        : null,
    })),
    sumPeak: voiceGains.reduce((acc, g) => acc + Math.max(...g.gain.ops.map((op) => op.value), 0), 0),
    maxEndOffsetSec: Math.max(
      ...h.ctx.oscs.map((o) => o.stoppedAt - 1.0),
      ...h.ctx.sources.map((s) => s.stoppedAt - 1.0),
    ),
  };
  h.engine.dispose();
  return snap;
}

function sha256(obj: unknown): string {
  return createHash('sha256').update(JSON.stringify(obj)).digest('hex');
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

    // Tone 2 structure & timing
    for (const [label, snap] of [['25', s25], ['27', s27], ['30', s30]] as const) {
      const t2 = snap.oscs[2]!;
      expect(t2.type, `spent=${label} triangle`).toBe('triangle');
      expect(t2.startedAt - 1.0, `spent=${label} +22ms offset`).toBeCloseTo(0.022, 5);
      expect(t2.filter?.type, `spent=${label} bandpass`).toBe('bandpass');
      expect(t2.freqOps[1]!.v, `spent=${label} ascending chime`).toBeGreaterThan(t2.freqOps[0]!.v);
      expect(t2.freqOps[1]!.v, `spent=${label} <= 8000 Hz`).toBeLessThanOrEqual(8000);
      // Must NOT extend beyond baseline Noise 0 end
      expect(t2.stoppedAt, `spent=${label} zero duration overshoot`).toBeLessThanOrEqual(
        snap.noises[0]!.stoppedAt + 1e-6,
      );
      // Locked audit-r35 headroom: sumPeak < 0.50
      expect(snap.sumPeak, `spent=${label} sumPeak < 0.50`).toBeLessThan(0.5);
    }

    // Monotonic escalation 25 -> 27 -> 30 in pitch, gain, filter Q, and sumPeak
    expect(s25.oscs[2]!.freqOps[0]!.v).toBeLessThan(s27.oscs[2]!.freqOps[0]!.v);
    expect(s27.oscs[2]!.freqOps[0]!.v).toBeLessThan(s30.oscs[2]!.freqOps[0]!.v);
    expect(s25.oscs[2]!.gainOps[1]!.v).toBeLessThan(s27.oscs[2]!.gainOps[1]!.v);
    expect(s27.oscs[2]!.gainOps[1]!.v).toBeLessThan(s30.oscs[2]!.gainOps[1]!.v);
    expect(s25.oscs[2]!.filter!.qOps[0]!.v).toBeLessThan(s30.oscs[2]!.filter!.qOps[0]!.v);
    expect(s25.sumPeak).toBeLessThan(s27.sumPeak);
    expect(s27.sumPeak).toBeLessThan(s30.sumPeak);
  });

  it('3. preserves exact PRNG parity, dirty-scratch isolation, Nyquist safety at 4000Hz, and #842 MAX_SAFE_AUDIO_TIME_SEC (1e9)', () => {
    // PRNG parity: identical pitch factor between spent=24 and spent=25 on same seed
    const s24 = snapshotCue(24, 0x7771);
    const s25 = snapshotCue(25, 0x7771);
    expect(s25.oscs[0]!.freqOps[0]!.v / (210 + (24 / 29) * 50)).toBeCloseTo(
      s24.oscs[0]!.freqOps[0]!.v / (210 + (23 / 29) * 50),
      3,
    );

    // Dirty-scratch isolation: heavy shield discharge (uses filtered slot 2) followed by unfiltered tone 2 cue
    const h = createHarness({ seed: 0x50b22 });
    expect(h.engine.playShieldDischarge(30)).toBe(true);
    h.advanceMs(SHIELD_DISCHARGE_THROTTLE_MS + 20);
    const oBefore = h.ctx.oscs.length;
    expect(h.engine.playBossInterruptStagger('bare_core_backfire')).toBe(true);
    const followOscs = h.ctx.oscs.slice(oBefore);
    expect(followOscs).toHaveLength(5);
    expect(followOscs[2]!.connectedFilter).toBeNull();
    h.engine.dispose();

    // Low sampleRate Nyquist clamp
    const lowSr = createHarness({ sampleRate: 4000, seed: 0x50c33 });
    expect(lowSr.engine.playShieldDischarge(30)).toBe(true);
    for (const o of lowSr.ctx.oscs) {
      for (const op of o.frequency.ops) expect(op.value).toBeLessThanOrEqual(4000 * 0.45 + 1e-3);
    }
    lowSr.engine.dispose();

    // #842 MAX_SAFE_AUDIO_TIME_SEC (1e9) safety
    const highTime = createHarness({ startTime: 1e9, seed: 0x50d44 });
    expect(highTime.engine.playShieldDischarge(30)).toBe(true);
    expect(highTime.ctx.oscs).toHaveLength(3);
    expect(highTime.engine.getTelemetry().activeVoices).toBe(1);
    highTime.engine.dispose();
  });

  it('4. preserves P3 priority, throttle-first, consumeSimEvents coalescing, fail-closed guards, and zero-GC hygiene', () => {
    // P3 preempts P2 playCapacitorStrike(2), does NOT preempt P4 playEmergencyBulkhead(132)
    const p3 = createHarness({ maxVoices: 1, seed: 0x50e55 });
    expect(p3.engine.playCapacitorStrike(2)).toBe(true);
    const oscBefore = p3.ctx.oscs.length;
    expect(p3.engine.playShieldDischarge(28)).toBe(true);
    expect(p3.ctx.oscs.length - oscBefore).toBe(3);
    p3.engine.dispose();

    const p4 = createHarness({ maxVoices: 1, seed: 0x50e56 });
    expect(p4.engine.playEmergencyBulkhead(132)).toBe(true);
    expect(p4.engine.playShieldDischarge(28)).toBe(false);
    p4.engine.dispose();

    // Coalescing across mixed shieldSpent in consumeSimEvents picks max (28 -> 3 oscs)
    const coal = createHarness({ seed: 0x50f66 });
    coal.engine.consumeSimEvents([
      { type: 'shield_discharge', tick: 10, shieldSpent: 6, damageBonus: 0.1 } as unknown as SimEvent,
      { type: 'shield_discharge', tick: 10, shieldSpent: 28, damageBonus: 0.4 } as unknown as SimEvent,
      { type: 'shield_discharge', tick: 10, shieldSpent: Number.NaN, damageBonus: 0 } as unknown as SimEvent,
    ]);
    expect(coal.ctx.oscs).toHaveLength(3);
    coal.engine.dispose();

    // Zero-GC static hygiene on playShieldDischarge body
    const src = readFileSync(resolve(process.cwd(), 'src/audio/soundEngine.ts'), 'utf8');
    const start = src.indexOf('playShieldDischarge(');
    const end = src.indexOf('playDeployableSpawn(', start);
    const body = src.slice(start, end);
    expect(body).not.toContain('renderVoice([');
    expect(body).not.toMatch(/\bnew\s+(Array|Float32Array|Object|Map|Set)\b/);
  });
});
