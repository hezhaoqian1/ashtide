import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ASHLING_SHIELD_SHATTER_THROTTLE_MS,
  MAX_VOICES,
  ProceduralSoundEngine,
  SHIELD_BLOCK_CLANG_THROTTLE_MS,
  WARDER_COLLAPSE_THROTTLE_MS,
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

  constructor(initialValue: number) {
    this.value = initialValue;
    this.lastScheduledValue = initialValue;
  }

  setValueAtTime(v: number, t: number): void {
    if (!Number.isFinite(v) || !Number.isFinite(t)) {
      throw new RangeError(`setValueAtTime requires finite args, got (${v}, ${t})`);
    }
    this.value = v;
    this.lastScheduledValue = v;
    this.ops.push({ op: 'set', value: v, time: t });
  }

  linearRampToValueAtTime(v: number, t: number): void {
    if (!Number.isFinite(v) || !Number.isFinite(t)) {
      throw new RangeError(`linearRampToValueAtTime requires finite args, got (${v}, ${t})`);
    }
    this.value = v;
    this.lastScheduledValue = v;
    this.ops.push({ op: 'lin', value: v, time: t });
  }

  exponentialRampToValueAtTime(v: number, t: number): void {
    if (!Number.isFinite(v) || v <= 0) {
      throw new RangeError(`exponentialRampToValueAtTime target must be > 0, got ${v}`);
    }
    if (!Number.isFinite(this.lastScheduledValue) || this.lastScheduledValue <= 0) {
      throw new RangeError(
        `exponentialRampToValueAtTime start must be > 0, got ${this.lastScheduledValue}`,
      );
    }
    if (!Number.isFinite(t) || t < 0) {
      throw new RangeError(`exponentialRampToValueAtTime time must be >= 0, got ${t}`);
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
  private readonly data: Float32Array;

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

interface TriggerableCaptureSource {
  readonly disconnectCount: number;
  onended: AudioEndedHandler | null;
  triggerEnded(): void;
}

class CaptureOscillatorNode
  extends CaptureAudioNode
  implements OscillatorNodeLike, TriggerableCaptureSource
{
  type: OscillatorType = 'sine';
  readonly frequency = new CaptureAudioParam(440);
  onended: AudioEndedHandler | null = null;
  startedAt: number | null = null;
  stoppedAt: number | null = null;
  private endedFired = false;

  start(when = 0): void {
    this.startedAt = when;
  }

  stop(when?: number): void {
    if (when !== undefined) {
      this.stoppedAt = when;
    }
  }

  triggerEnded(): void {
    if (this.endedFired) {
      return;
    }
    this.endedFired = true;
    const handler = this.onended;
    if (handler !== null) {
      const invoke = handler as unknown as () => unknown;
      invoke();
    }
  }
}

class CaptureBufferSourceNode
  extends CaptureAudioNode
  implements AudioBufferSourceNodeLike, TriggerableCaptureSource
{
  buffer: AudioBufferLike | null = null;
  loop = false;
  onended: AudioEndedHandler | null = null;
  startedAt: number | null = null;
  startedOffset: number | undefined = undefined;
  stoppedAt: number | null = null;
  private endedFired = false;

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
    if (this.endedFired) {
      return;
    }
    this.endedFired = true;
    const handler = this.onended;
    if (handler !== null) {
      const invoke = handler as unknown as () => unknown;
      invoke();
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
  readonly allSources: TriggerableCaptureSource[] = [];
  readonly allVoiceNodes: CaptureAudioNode[] = [];

  markGraphInitialized(): void {
    this.allVoiceNodes.length = 0;
  }

  triggerAllEnded(): void {
    for (let i = 0; i < this.allSources.length; i += 1) {
      this.allSources[i]?.triggerEnded();
    }
  }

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
    this.allSources.push(n);
    this.allVoiceNodes.push(n);
    return n;
  }

  createGain(): CaptureGainNode {
    const n = new CaptureGainNode();
    this.allVoiceNodes.push(n);
    return n;
  }

  createBiquadFilter(): CaptureBiquadFilterNode {
    const n = new CaptureBiquadFilterNode();
    this.allVoiceNodes.push(n);
    return n;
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
    this.allSources.push(n);
    this.allVoiceNodes.push(n);
    return n;
  }

  createDynamicsCompressor(): CaptureCompressorNode {
    return new CaptureCompressorNode();
  }
}

interface RenderVoiceSpyTarget {
  renderVoice(
    tones: readonly unknown[],
    noises: readonly unknown[],
    slot: { readonly throttleKey: string; readonly throttleMs: number; readonly priority: number },
  ): boolean;
}

function getFilterNode(node: CaptureAudioNode): CaptureBiquadFilterNode | null {
  const first = node.connections[0];
  return first instanceof CaptureBiquadFilterNode ? first : null;
}

function getGainNode(node: CaptureAudioNode): CaptureGainNode | null {
  const first = node.connections[0];
  if (first instanceof CaptureGainNode) {
    return first;
  }
  if (first instanceof CaptureBiquadFilterNode) {
    const next = first.connections[0];
    if (next instanceof CaptureGainNode) {
      return next;
    }
  }
  return null;
}

function peakGainOf(node: CaptureAudioNode): number {
  const gainNode = getGainNode(node);
  expect(gainNode).not.toBeNull();
  let peak = 0;
  for (const op of gainNode!.gain.ops) {
    if (Number.isFinite(op.value) && op.value > peak) {
      peak = op.value;
    }
  }
  return peak;
}

function durationOf(node: CaptureAudioNode): number {
  const gainNode = getGainNode(node);
  expect(gainNode).not.toBeNull();
  const ops = gainNode!.gain.ops;
  expect(ops.length).toBeGreaterThanOrEqual(2);
  return ops[ops.length - 1]!.time - ops[0]!.time;
}

function createHarness(options: { readonly seed?: number; readonly maxVoices?: number } = {}): {
  readonly ctx: CaptureAudioContext;
  readonly engine: ProceduralSoundEngine;
} {
  const ctx = new CaptureAudioContext();
  const engine = new ProceduralSoundEngine({
    contextFactory: () => ctx,
    seed: options.seed ?? 0x7a541,
    maxVoices: options.maxVoices ?? MAX_VOICES,
  });
  engine.unlock();
  ctx.markGraphInitialized();
  return { ctx, engine };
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

describe('Core Ashling Shield Shatter Audio Interface (ProceduralSoundEngine.playAshlingShieldShatter)', () => {
  it('returns false and schedules zero nodes when locked, muted, masterVolume=0, suspended, or disposed', () => {
    // 1. Locked (before unlock)
    const lockedCtx = new CaptureAudioContext();
    const lockedEngine = new ProceduralSoundEngine({
      contextFactory: () => lockedCtx,
      seed: 0x1001,
    });
    expect(lockedEngine.playAshlingShieldShatter()).toBe(false);
    expect(lockedCtx.oscs.length).toBe(0);
    expect(lockedCtx.bufs.length).toBe(0);
    expect(lockedEngine.getTelemetry().playedCount).toBe(0);
    lockedEngine.dispose();

    // 2. Muted
    const muted = createHarness({ seed: 0x1002 });
    muted.engine.setMuted(true);
    expect(muted.engine.playAshlingShieldShatter()).toBe(false);
    expect(muted.ctx.oscs.length).toBe(0);
    expect(muted.ctx.bufs.length).toBe(0);
    expect(muted.engine.getTelemetry().playedCount).toBe(0);
    muted.engine.dispose();

    // 3. masterVolume = 0
    const zeroVol = createHarness({ seed: 0x1003 });
    zeroVol.engine.setMasterVolume(0);
    expect(zeroVol.engine.playAshlingShieldShatter()).toBe(false);
    expect(zeroVol.ctx.oscs.length).toBe(0);
    expect(zeroVol.ctx.bufs.length).toBe(0);
    expect(zeroVol.engine.getTelemetry().playedCount).toBe(0);
    zeroVol.engine.dispose();

    // 4. Suspended AudioContext
    const suspended = createHarness({ seed: 0x1004 });
    suspended.ctx.state = 'suspended';
    expect(suspended.engine.playAshlingShieldShatter()).toBe(false);
    expect(suspended.ctx.oscs.length).toBe(0);
    expect(suspended.ctx.bufs.length).toBe(0);
    expect(suspended.engine.getTelemetry().playedCount).toBe(0);
    suspended.engine.dispose();

    // 5. Disposed
    const disposed = createHarness({ seed: 0x1005 });
    disposed.engine.dispose();
    expect(disposed.engine.playAshlingShieldShatter()).toBe(false);
    expect(disposed.ctx.oscs.length).toBe(0);
    expect(disposed.ctx.bufs.length).toBe(0);
    expect(disposed.engine.getTelemetry().playedCount).toBe(0);
  });

  it('plays crisp crystalline shatter tones + white bandpass hiss with moderate gain, zero NaN/Infinity, distinct from Warder/Clang/Boss cues, and leak-free cleanup', () => {
    const { ctx, engine } = createHarness({ seed: 0x2001 });
    const played = engine.playAshlingShieldShatter();
    expect(played).toBe(true);
    expect(engine.getTelemetry().playedCount).toBe(1);
    expect(engine.getTelemetry().activeVoices).toBe(1);

    // 2 crystalline tones (crack chirp + brittle shard transient) + 1 white bandpass shatter hiss
    expect(ctx.oscs.length).toBe(2);
    expect(ctx.bufs.length).toBe(1);

    const crackOsc = ctx.oscs[0]!;
    const shardOsc = ctx.oscs[1]!;
    const hissBuf = ctx.bufs[0]!;

    // Tone 0: high crystalline crack descending chirp (~0.11–0.13s, moderate gain)
    expect(['sine', 'triangle']).toContain(crackOsc.type);
    const crackDur = durationOf(crackOsc);
    expect(crackDur).toBeGreaterThanOrEqual(0.11);
    expect(crackDur).toBeLessThanOrEqual(0.13);
    expect(crackOsc.frequency.ops.length).toBe(2);
    const crackStartHz = crackOsc.frequency.ops[0]!.value;
    const crackEndHz = crackOsc.frequency.ops[1]!.value;
    expect(crackStartHz).toBeGreaterThan(1200);
    expect(crackEndHz).toBeGreaterThan(400);
    expect(crackStartHz).toBeGreaterThan(crackEndHz);

    // Tone 1: short brittle shard transient (~0.045–0.06s)
    expect(['sine', 'triangle']).toContain(shardOsc.type);
    const shardDur = durationOf(shardOsc);
    expect(shardDur).toBeGreaterThanOrEqual(0.04);
    expect(shardDur).toBeLessThanOrEqual(0.06);
    expect(shardOsc.frequency.ops.length).toBe(2);
    expect(shardOsc.frequency.ops[0]!.value).toBeGreaterThan(shardOsc.frequency.ops[1]!.value);
    expect(shardOsc.frequency.ops[0]!.value).toBeGreaterThan(1800);

    // Noise 0: bandpassed white crystalline shatter hiss (~0.10–0.12s)
    expect(hissBuf.buffer).toBeInstanceOf(CaptureAudioBuffer);
    expect((hissBuf.buffer as CaptureAudioBuffer).kind).toBe('white');
    const hissFilter = getFilterNode(hissBuf);
    expect(hissFilter).not.toBeNull();
    expect(hissFilter!.type).toBe('bandpass');
    const hissDur = durationOf(hissBuf);
    expect(hissDur).toBeGreaterThanOrEqual(0.1);
    expect(hissDur).toBeLessThanOrEqual(0.12);

    // Moderate gain (cleanly audible above gunfire without overpowering Boss/Warder cues)
    const crackPeak = peakGainOf(crackOsc);
    const shardPeak = peakGainOf(shardOsc);
    const hissPeak = peakGainOf(hissBuf);
    for (const gain of [crackPeak, shardPeak, hissPeak]) {
      expect(Number.isFinite(gain)).toBe(true);
      expect(gain).toBeGreaterThan(0.05);
      expect(gain).toBeLessThanOrEqual(0.24);
    }

    // Zero NaN/Infinity across all oscillator/filter/gain ops and source timings
    for (const osc of ctx.oscs) {
      expect(Number.isFinite(osc.startedAt)).toBe(true);
      expect(Number.isFinite(osc.stoppedAt)).toBe(true);
      expect(osc.stoppedAt!).toBeGreaterThan(osc.startedAt!);
      for (const op of osc.frequency.ops) {
        expect(Number.isFinite(op.value)).toBe(true);
        expect(Number.isFinite(op.time)).toBe(true);
      }
      const flt = getFilterNode(osc);
      if (flt) {
        for (const op of flt.frequency.ops) {
          expect(Number.isFinite(op.value)).toBe(true);
          expect(Number.isFinite(op.time)).toBe(true);
        }
        for (const op of flt.Q.ops) {
          expect(Number.isFinite(op.value)).toBe(true);
          expect(op.value).toBeGreaterThan(0);
        }
      }
      const gain = getGainNode(osc)!;
      for (const op of gain.gain.ops) {
        expect(Number.isFinite(op.value)).toBe(true);
        expect(Number.isFinite(op.time)).toBe(true);
      }
    }
    expect(Number.isFinite(hissBuf.startedAt)).toBe(true);
    expect(Number.isFinite(hissBuf.stoppedAt)).toBe(true);
    expect(hissBuf.stoppedAt!).toBeGreaterThan(hissBuf.startedAt!);

    // Acoustic distinctness vs Warder (has <200Hz body drop & heavier gain) and Clang (low iron <350Hz)
    const warderH = createHarness({ seed: 0x2001 });
    expect(warderH.engine.playWarderBarrierCollapse()).toBe(true);
    expect(warderH.ctx.oscs.length).toBe(3);
    expect(warderH.ctx.oscs[0]!.frequency.ops[0]!.value).toBeLessThan(200);
    expect(peakGainOf(warderH.ctx.oscs[0]!)).toBeGreaterThan(crackPeak);
    warderH.engine.dispose();

    const clangH = createHarness({ seed: 0x2001 });
    expect(clangH.engine.playShieldBlockClang()).toBe(true);
    expect(clangH.ctx.oscs[0]!.frequency.ops[0]!.value).toBeLessThan(350);
    clangH.engine.dispose();

    const bossTetherH = createHarness({ seed: 0x2001 });
    expect(bossTetherH.engine.playBossTetherBreak()).toBe(true);
    expect(bossTetherH.ctx.oscs.length).toBe(3);
    expect(durationOf(bossTetherH.ctx.oscs[1]!)).toBeGreaterThan(crackDur);
    bossTetherH.engine.dispose();

    // Clean leak-free teardown on onended
    ctx.triggerAllEnded();
    expect(engine.getTelemetry().activeVoices).toBe(0);
    for (const node of ctx.allVoiceNodes) {
      expect(node.disconnectCount).toBeGreaterThanOrEqual(1);
    }
    engine.dispose();
  });

  it('throttles rapid repeat calls within ASHLING_SHIELD_SHATTER_THROTTLE_MS and re-allows cleanly after window', () => {
    expect(ASHLING_SHIELD_SHATTER_THROTTLE_MS).toBeGreaterThanOrEqual(65);
    expect(ASHLING_SHIELD_SHATTER_THROTTLE_MS).toBeLessThanOrEqual(75);
    expect(ASHLING_SHIELD_SHATTER_THROTTLE_MS).toBe(65);

    const { ctx, engine } = createHarness({ seed: 0x3001 });
    ctx.currentTime = 1.0;

    // 1. First call plays
    expect(engine.playAshlingShieldShatter()).toBe(true);
    expect(engine.getTelemetry().playedCount).toBe(1);
    expect(engine.getTelemetry().throttledCount).toBe(0);

    // 2. Immediate repeat at t + 0ms is throttled
    expect(engine.playAshlingShieldShatter()).toBe(false);
    expect(engine.getTelemetry().playedCount).toBe(1);
    expect(engine.getTelemetry().throttledCount).toBe(1);

    // 3. Repeat just inside window (throttleMs - 1 ms) is throttled
    ctx.currentTime = 1.0 + (ASHLING_SHIELD_SHATTER_THROTTLE_MS - 1) / 1000;
    expect(engine.playAshlingShieldShatter()).toBe(false);
    expect(engine.getTelemetry().playedCount).toBe(1);
    expect(engine.getTelemetry().throttledCount).toBe(2);

    // 4. Call at/past window re-allows cleanly
    ctx.currentTime = 1.0 + ASHLING_SHIELD_SHATTER_THROTTLE_MS / 1000;
    expect(engine.playAshlingShieldShatter()).toBe(true);
    expect(engine.getTelemetry().playedCount).toBe(2);
    expect(engine.getTelemetry().throttledCount).toBe(2);

    // 5. Repeat immediately after second play is throttled again
    ctx.currentTime += 0.01;
    expect(engine.playAshlingShieldShatter()).toBe(false);
    expect(engine.getTelemetry().throttledCount).toBe(3);

    // 6. Re-allows after second window expires
    ctx.currentTime += ASHLING_SHIELD_SHATTER_THROTTLE_MS / 1000;
    expect(engine.playAshlingShieldShatter()).toBe(true);
    expect(engine.getTelemetry().playedCount).toBe(3);

    ctx.triggerAllEnded();
    expect(engine.getTelemetry().activeVoices).toBe(0);
    engine.dispose();
  });

  it('maintains 100% voice-slot isolation from playWarderBarrierCollapse and playShieldBlockClang (zero cross-throttling in both directions)', () => {
    // Sanity check throttle windows to ensure our 1ms delta is well inside all 3 windows
    expect(ASHLING_SHIELD_SHATTER_THROTTLE_MS).toBeGreaterThan(10);
    expect(WARDER_COLLAPSE_THROTTLE_MS).toBeGreaterThan(10);
    expect(SHIELD_BLOCK_CLANG_THROTTLE_MS).toBeGreaterThan(10);

    const { ctx, engine } = createHarness({ seed: 0x4001 });
    const spyTarget = engine as unknown as RenderVoiceSpyTarget;
    const observedKeys: string[] = [];
    const origRenderVoice = spyTarget.renderVoice.bind(engine);
    const renderSpy = vi.spyOn(spyTarget, 'renderVoice').mockImplementation((tones, noises, slot) => {
      observedKeys.push(slot.throttleKey);
      return origRenderVoice(tones, noises, slot);
    });

    // Direction 1: playAshlingShieldShatter -> (+1ms) playWarderBarrierCollapse -> (+1ms) playShieldBlockClang
    ctx.currentTime = 1.0;
    const r1 = engine.playAshlingShieldShatter();
    ctx.currentTime = 1.001;
    const r2 = engine.playWarderBarrierCollapse();
    ctx.currentTime = 1.002;
    const r3 = engine.playShieldBlockClang();

    expect([r1, r2, r3]).toEqual([true, true, true]);
    expect(engine.getTelemetry().playedCount).toBe(3);
    expect(engine.getTelemetry().throttledCount).toBe(0);

    // Verify dedicated throttle slot key isolation
    expect(renderSpy).toHaveBeenCalledTimes(3);
    expect(observedKeys).toEqual(['fx:ashling_shield_shatter', 'kill:warder', 'hit:shield_block']);

    // Direction 2 (after all windows expire): playWarderBarrierCollapse -> (+1ms) playShieldBlockClang -> (+1ms) playAshlingShieldShatter
    ctx.currentTime = 2.0;
    const rev1 = engine.playWarderBarrierCollapse();
    ctx.currentTime = 2.001;
    const rev2 = engine.playShieldBlockClang();
    ctx.currentTime = 2.002;
    const rev3 = engine.playAshlingShieldShatter();

    expect([rev1, rev2, rev3]).toEqual([true, true, true]);
    expect(engine.getTelemetry().playedCount).toBe(6);
    expect(engine.getTelemetry().throttledCount).toBe(0);

    // Direction 3: playShieldBlockClang -> (+0ms) playAshlingShieldShatter -> (+0ms) playWarderBarrierCollapse -> (+0ms) playBossTetherBreak
    ctx.currentTime = 3.0;
    expect(engine.playShieldBlockClang()).toBe(true);
    expect(engine.playAshlingShieldShatter()).toBe(true);
    expect(engine.playWarderBarrierCollapse()).toBe(true);
    expect(engine.playBossTetherBreak()).toBe(true);
    expect(engine.getTelemetry().playedCount).toBe(10);
    expect(engine.getTelemetry().throttledCount).toBe(0);

    // Even when playAshlingShieldShatter is self-throttled, sibling cues still respect ONLY their own windows
    ctx.currentTime = 3.04; // 40ms > SHIELD_BLOCK_CLANG_THROTTLE_MS (36ms), < ASHLING_SHIELD_SHATTER_THROTTLE_MS (65ms)
    expect(engine.playAshlingShieldShatter()).toBe(false);
    expect(engine.playShieldBlockClang()).toBe(true);

    ctx.triggerAllEnded();
    expect(engine.getTelemetry().activeVoices).toBe(0);
    engine.dispose();
  });

  it('enforces zero-GC steady-state scratch reuse and respects the global voice pool cap', () => {
    // 1. Pooled scratch views identity check across repeated calls
    const { ctx, engine } = createHarness({ seed: 0x5001 });
    const spyTarget = engine as unknown as RenderVoiceSpyTarget;
    const renderSpy = vi.spyOn(spyTarget, 'renderVoice');

    expect(engine.playAshlingShieldShatter()).toBe(true);
    ctx.currentTime += 0.2;
    expect(engine.playAshlingShieldShatter()).toBe(true);

    expect(renderSpy).toHaveBeenCalledTimes(2);
    const call1Tones = renderSpy.mock.calls[0]![0];
    const call1Noises = renderSpy.mock.calls[0]![1];
    const call2Tones = renderSpy.mock.calls[1]![0];
    const call2Noises = renderSpy.mock.calls[1]![1];

    expect(call1Tones.length).toBe(2);
    expect(call1Noises.length).toBe(1);
    expect(Object.is(call1Tones, call2Tones)).toBe(true);
    expect(Object.is(call1Noises, call2Noises)).toBe(true);
    for (let i = 0; i < call1Tones.length; i += 1) {
      expect(Object.is(call1Tones[i], call2Tones[i])).toBe(true);
    }
    expect(Object.is(call1Noises[0], call2Noises[0])).toBe(true);

    // 2. Steady-state loop allocates zero Set iterators and zero Array copy helpers
    const setIterSpy = vi.spyOn(Set.prototype, Symbol.iterator);
    const filterSpy = vi.spyOn(Array.prototype, 'filter');
    const mapSpy = vi.spyOn(Array.prototype, 'map');
    const sliceSpy = vi.spyOn(Array.prototype, 'slice');
    const sortSpy = vi.spyOn(Array.prototype, 'sort');

    for (let tick = 0; tick < 60; tick += 1) {
      ctx.currentTime = 2.0 + tick * 0.08;
      expect(engine.playAshlingShieldShatter()).toBe(true);
      expect(engine.getTelemetry().activeVoices).toBeLessThanOrEqual(MAX_VOICES);
    }

    expect(setIterSpy).not.toHaveBeenCalled();
    expect(filterSpy).not.toHaveBeenCalled();
    expect(mapSpy).not.toHaveBeenCalled();
    expect(sliceSpy).not.toHaveBeenCalled();
    expect(sortSpy).not.toHaveBeenCalled();

    ctx.triggerAllEnded();
    expect(engine.getTelemetry().activeVoices).toBe(0);
    engine.dispose();

    // 3. Respects global voice pool cap (maxVoices = 2)
    const capped = createHarness({ seed: 0x5002, maxVoices: 2 });
    capped.ctx.currentTime = 1.0;
    // Saturate pool with 2 priority-2 voices (Warder + ShieldBlockClang)
    expect(capped.engine.playWarderBarrierCollapse()).toBe(true);
    expect(capped.engine.playShieldBlockClang()).toBe(true);
    expect(capped.engine.getTelemetry().activeVoices).toBe(2);

    // Priority-2 ashling shield shatter cannot preempt priority-2 voices -> gracefully throttled
    expect(capped.engine.playAshlingShieldShatter()).toBe(false);
    expect(capped.engine.getTelemetry().activeVoices).toBe(2);
    expect(capped.engine.getTelemetry().throttledCount).toBe(1);

    // Once active voices finish, pool slot frees up and shatter plays cleanly
    capped.ctx.triggerAllEnded();
    expect(capped.engine.getTelemetry().activeVoices).toBe(0);
    expect(capped.engine.playAshlingShieldShatter()).toBe(true);
    expect(capped.engine.getTelemetry().activeVoices).toBe(1);
    capped.engine.dispose();

    // 4. Static zero-GC assertion on playAshlingShieldShatter method body
    const sourcePath = resolve(process.cwd(), 'src/audio/soundEngine.ts');
    const source = readFileSync(sourcePath, 'utf8');
    const body = extractMethodBody(source, 'playAshlingShieldShatter(');
    expect(body).toMatch(
      /this\.prepareVoiceSlot\s*\(\s*'fx:ashling_shield_shatter'\s*,\s*ASHLING_SHIELD_SHATTER_THROTTLE_MS\s*,\s*2\s*,?\s*\)/,
    );
    expect(body).toContain('this.renderVoice(this.tonesViews[');
    expect(body).not.toMatch(/this\.renderVoice\s*\(\s*\[/);
    expect(body).not.toMatch(/this\.renderVoice\s*\([^)]*,\s*\[/);
    expect(body).not.toMatch(/\bToneLayerSpec\[\]\s*=\s*\[/);
    expect(body).not.toMatch(/\.push\s*\(\s*\{/);
    expect(body).not.toMatch(/\bfilter\s*:\s*\{/);
  });
});
