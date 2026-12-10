import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  HIT_PIERCE_THROTTLE_MS,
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
} from '../src/audio/types.ts';
import type { HitEvent } from '../src/sim/types.ts';

class MockAudioParam implements AudioParamLike {
  value: number;

  constructor(initialValue: number) {
    this.value = initialValue;
  }

  setValueAtTime(value: number, _startTime: number): void {
    this.value = value;
  }

  linearRampToValueAtTime(value: number, _endTime: number): void {
    this.value = value;
  }

  exponentialRampToValueAtTime(value: number, _endTime: number): void {
    this.value = value;
  }

  cancelScheduledValues(_cancelTime: number): void {
    // No-op mock.
  }
}

class MockAudioNode implements AudioNodeLike {
  disconnectCount = 0;

  connect(destination: AudioNodeLike): AudioNodeLike {
    return destination;
  }

  disconnect(): void {
    this.disconnectCount += 1;
  }
}

class MockGainNode extends MockAudioNode implements GainNodeLike {
  readonly gain = new MockAudioParam(1);
}

class MockBiquadFilterNode extends MockAudioNode implements BiquadFilterNodeLike {
  type: BiquadFilterType = 'lowpass';
  readonly frequency = new MockAudioParam(350);
  readonly Q = new MockAudioParam(1);
}

class MockDynamicsCompressorNode
  extends MockAudioNode
  implements DynamicsCompressorNodeLike
{
  readonly threshold = new MockAudioParam(-24);
  readonly knee = new MockAudioParam(30);
  readonly ratio = new MockAudioParam(12);
  readonly attack = new MockAudioParam(0.003);
  readonly release = new MockAudioParam(0.25);
}

class MockAudioBuffer implements AudioBufferLike {
  readonly length: number;
  readonly sampleRate: number;
  private readonly data: Float32Array;

  constructor(_numberOfChannels: number, length: number, sampleRate: number) {
    this.length = length;
    this.sampleRate = sampleRate;
    this.data = new Float32Array(length);
  }

  getChannelData(_channel: number): Float32Array {
    return this.data;
  }
}

interface MockTriggerableSource {
  readonly stopCalls: number;
  readonly disconnectCount: number;
  triggerEnded(): void;
}

class MockOscillatorNode
  extends MockAudioNode
  implements OscillatorNodeLike, MockTriggerableSource
{
  type: OscillatorType = 'sine';
  readonly frequency = new MockAudioParam(440);
  onended: (() => unknown) | null = null;
  stopCalls = 0;
  private endedFired = false;

  start(_when = 0): void {
    // No-op mock.
  }

  stop(_when = 0): void {
    this.stopCalls += 1;
  }

  triggerEnded(): void {
    if (this.endedFired) {
      return;
    }
    this.endedFired = true;
    const handler = this.onended;
    if (handler !== null) {
      handler();
    }
  }
}

class MockAudioBufferSourceNode
  extends MockAudioNode
  implements AudioBufferSourceNodeLike, MockTriggerableSource
{
  buffer: AudioBufferLike | null = null;
  loop = false;
  onended: (() => unknown) | null = null;
  stopCalls = 0;
  private endedFired = false;

  start(_when = 0, _offset?: number, _duration?: number): void {
    // No-op mock.
  }

  stop(_when = 0): void {
    this.stopCalls += 1;
  }

  triggerEnded(): void {
    if (this.endedFired) {
      return;
    }
    this.endedFired = true;
    const handler = this.onended;
    if (handler !== null) {
      handler();
    }
  }
}

class MockAudioContext implements AudioContextLike {
  state: AudioContextStateLike = 'running';
  currentTime = 0;
  readonly sampleRate = 44100;
  readonly destination = new MockAudioNode();

  readonly oscillators: MockOscillatorNode[] = [];
  readonly gains: MockGainNode[] = [];
  readonly filters: MockBiquadFilterNode[] = [];
  readonly bufferSources: MockAudioBufferSourceNode[] = [];
  readonly allSources: MockTriggerableSource[] = [];

  advanceTime(deltaSec: number): void {
    this.currentTime += deltaSec;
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

  createOscillator(): MockOscillatorNode {
    const node = new MockOscillatorNode();
    this.oscillators.push(node);
    this.allSources.push(node);
    return node;
  }

  createGain(): MockGainNode {
    const node = new MockGainNode();
    this.gains.push(node);
    return node;
  }

  createBiquadFilter(): MockBiquadFilterNode {
    const node = new MockBiquadFilterNode();
    this.filters.push(node);
    return node;
  }

  createBuffer(
    numberOfChannels: number,
    length: number,
    sampleRate: number,
  ): MockAudioBuffer {
    return new MockAudioBuffer(numberOfChannels, length, sampleRate);
  }

  createBufferSource(): MockAudioBufferSourceNode {
    const node = new MockAudioBufferSourceNode();
    this.bufferSources.push(node);
    this.allSources.push(node);
    return node;
  }

  createDynamicsCompressor(): MockDynamicsCompressorNode {
    return new MockDynamicsCompressorNode();
  }
}

function makeHitEvent(
  tick: number,
  index: number,
  overrides: {
    readonly isCrit?: boolean;
    readonly armorMitigated?: number;
    readonly hardness?: number;
    readonly piercedCount?: number;
  } = {},
): HitEvent {
  return {
    type: 'hit',
    tick,
    targetId: 1000 + tick * 32 + index,
    x: 270,
    y: 420 - index * 12,
    damage: 34,
    isCrit: overrides.isCrit ?? false,
    shieldDamage: 0,
    hpDamage: 34,
    armorMitigated: overrides.armorMitigated ?? 0,
    hardness: overrides.hardness ?? 0.35,
    piercedCount: overrides.piercedCount ?? 2,
    angle: -Math.PI / 2,
    flashMs: 65,
  };
}

interface SetIteratorCounts {
  readonly iterator: number;
  readonly values: number;
  readonly keys: number;
  readonly entries: number;
}

function measureSetIterators(fn: () => void): SetIteratorCounts {
  const iterSpy = vi.spyOn(Set.prototype, Symbol.iterator);
  const valuesSpy = vi.spyOn(Set.prototype, 'values');
  const keysSpy = vi.spyOn(Set.prototype, 'keys');
  const entriesSpy = vi.spyOn(Set.prototype, 'entries');
  try {
    fn();
    return {
      iterator: iterSpy.mock.calls.length,
      values: valuesSpy.mock.calls.length,
      keys: keysSpy.mock.calls.length,
      entries: entriesSpy.mock.calls.length,
    };
  } finally {
    iterSpy.mockRestore();
    valuesSpy.mockRestore();
    keysSpy.mockRestore();
    entriesSpy.mockRestore();
  }
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('R31-A SoundEngine Zero-GC Hot Path', () => {
  it('allocates zero Set iterators across 900 dense pierce hits (15 hits/tick x 60 ticks) while preserving exact throttle/play counts and leak-free cleanup', () => {
    expect(HIT_PIERCE_THROTTLE_MS).toBe(18);

    const ctx = new MockAudioContext();
    const engine = new ProceduralSoundEngine({
      contextFactory: () => ctx,
      seed: 3101,
    });
    engine.unlock();

    // Baseline graph creates 2 gains (voiceBus + masterGain).
    const baselineGainCount = ctx.gains.length;

    const batches: HitEvent[][] = [];
    for (let tick = 0; tick < 60; tick += 1) {
      const batch: HitEvent[] = [];
      for (let i = 0; i < 15; i += 1) {
        batch.push(makeHitEvent(tick, i, { piercedCount: 2, hardness: 0.4 }));
      }
      batches.push(batch);
    }

    const counts = measureSetIterators(() => {
      for (let tick = 0; tick < 60; tick += 1) {
        ctx.currentTime = 1 + tick / 60;
        engine.consumeSimEvents(batches[tick]!);
      }
    });

    expect(counts).toEqual({
      iterator: 0,
      values: 0,
      keys: 0,
      entries: 0,
    });

    // At 60Hz (16.67ms/tick) with 18ms pierce throttle:
    // even ticks (0, 2, ..., 58 => 30 ticks) play 1 hit and throttle 14;
    // odd ticks (1, 3, ..., 59 => 30 ticks) throttle all 15.
    const midTelemetry = engine.getTelemetry();
    expect(midTelemetry.playedCount).toBe(30);
    expect(midTelemetry.throttledCount).toBe(870);
    expect(midTelemetry.playedCount + midTelemetry.throttledCount).toBe(900);

    // Trigger natural onended on all scheduled WebAudio sources and confirm zero leaks.
    const cleanupCounts = measureSetIterators(() => {
      ctx.triggerAllEnded();
    });
    expect(cleanupCounts).toEqual({
      iterator: 0,
      values: 0,
      keys: 0,
      entries: 0,
    });

    expect(engine.getTelemetry().activeVoices).toBe(0);
    expect(ctx.allSources.length).toBeGreaterThan(0);
    for (const src of ctx.allSources) {
      expect(src.disconnectCount).toBeGreaterThanOrEqual(1);
    }
    for (let i = baselineGainCount; i < ctx.gains.length; i += 1) {
      expect(ctx.gains[i]!.disconnectCount).toBeGreaterThanOrEqual(1);
    }
    for (const filter of ctx.filters) {
      expect(filter.disconnectCount).toBeGreaterThanOrEqual(1);
    }

    engine.dispose();
  });

  it('reuses hitOptsScratch in consumeSimEvents without leaking stale fields across crit/armored/pierced/normal hits', () => {
    const ctx = new MockAudioContext();
    const engine = new ProceduralSoundEngine({
      contextFactory: () => ctx,
      seed: 3102,
    });
    engine.unlock();
    ctx.currentTime = 1.0;

    // 1. Crit hit (2 oscillators, 0 buffer sources, priority 2)
    const oscBeforeCrit = ctx.oscillators.length;
    const bufBeforeCrit = ctx.bufferSources.length;
    engine.consumeSimEvents([
      makeHitEvent(1, 0, { isCrit: true, armorMitigated: 15, piercedCount: 4, hardness: 0.9 }),
    ]);
    expect(ctx.oscillators.length - oscBeforeCrit).toBe(2);
    expect(ctx.bufferSources.length - bufBeforeCrit).toBe(0);

    // 2. Immediately follow with normal hit (isCrit=false, armorMitigated=0, piercedCount=0):
    // must NOT inherit crit, armorMitigated, or piercedCount >= 2 harmonic ping!
    const oscBeforeNormal = ctx.oscillators.length;
    const bufBeforeNormal = ctx.bufferSources.length;
    engine.consumeSimEvents([
      makeHitEvent(2, 0, { isCrit: false, armorMitigated: 0, piercedCount: 0, hardness: 0.2 }),
    ]);
    // Normal non-pierced hit uses 1 triangle oscillator + 1 white-noise buffer source.
    expect(ctx.oscillators.length - oscBeforeNormal).toBe(1);
    expect(ctx.bufferSources.length - bufBeforeNormal).toBe(1);

    // 3. Follow with armored hit (armorMitigated > 0): 2 sine oscillators + 1 noise buffer source.
    const oscBeforeArmor = ctx.oscillators.length;
    const bufBeforeArmor = ctx.bufferSources.length;
    engine.consumeSimEvents([
      makeHitEvent(3, 0, { isCrit: false, armorMitigated: 8, piercedCount: 0, hardness: 1.0 }),
    ]);
    expect(ctx.oscillators.length - oscBeforeArmor).toBe(2);
    expect(ctx.bufferSources.length - bufBeforeArmor).toBe(1);

    // 4. Follow with pierced hit (piercedCount: 2): 2 oscillators (triangle + ping) + 1 noise buffer source.
    const oscBeforePierce = ctx.oscillators.length;
    const bufBeforePierce = ctx.bufferSources.length;
    engine.consumeSimEvents([
      makeHitEvent(4, 0, { isCrit: false, armorMitigated: 0, piercedCount: 2, hardness: 0.35 }),
    ]);
    expect(ctx.oscillators.length - oscBeforePierce).toBe(2);
    expect(ctx.bufferSources.length - bufBeforePierce).toBe(1);

    ctx.triggerAllEnded();
    expect(engine.getTelemetry().activeVoices).toBe(0);
    engine.dispose();
  });

  it('preserves priority preemption, singleVoice replacement, swap-pop expiry pruning, and dispose cleanup with zero Set iteration', () => {
    // 1. Priority preemption with maxVoices=2
    const ctx = new MockAudioContext();
    const engine = new ProceduralSoundEngine({
      contextFactory: () => ctx,
      maxVoices: 2,
      seed: 3103,
    });
    engine.unlock();
    ctx.currentTime = 1.0;

    let hitOsc0: MockOscillatorNode | undefined;
    let bladeOsc0: MockOscillatorNode | undefined;
    let playedHit0 = false;
    let playedFire = false;
    let activeAfterFill = 0;
    let playedArmoredWhenFull = true;
    let playedBladeHover = false;
    let activeAfterBlade = 0;
    let playedOverheat = false;
    let activeAfterOverheat = 0;
    let playedBladeHover2 = false;

    const preemptionCounts = measureSetIterators(() => {
      // Fill 2 slots with priority-1 voices at staggered timestamps (t=1.00 and t=1.01)
      const oscIdx0 = ctx.oscillators.length;
      playedHit0 = engine.playHit({ isCrit: false, armorMitigated: false, piercedCount: 0 });
      hitOsc0 = ctx.oscillators[oscIdx0];

      ctx.currentTime = 1.01;
      playedFire = engine.playFire('ashrain', 0.2);
      activeAfterFill = engine.getTelemetry().activeVoices;

      // Equal priority-1 voice cannot preempt when full -> throttled
      ctx.currentTime = 1.015;
      playedArmoredWhenFull = engine.playHit({ isCrit: false, armorMitigated: true });

      // Priority-2 voice preempts the oldest priority-1 voice (hitOsc0 at t=1.00)
      const bladeIdx = ctx.oscillators.length;
      playedBladeHover = engine.playBladeHoverOrReturn('hover');
      bladeOsc0 = ctx.oscillators[bladeIdx];
      activeAfterBlade = engine.getTelemetry().activeVoices;

      // Priority-3 overheat preempts remaining priority-1 voice (fire)
      playedOverheat = engine.playOverheat(true);
      activeAfterOverheat = engine.getTelemetry().activeVoices;

      // singleVoice replacement for blade:hover after cooldown (110ms) replaces bladeOsc0 cleanly
      ctx.currentTime = 1.14;
      playedBladeHover2 = engine.playBladeHoverOrReturn('hover');
    });

    expect(playedHit0).toBe(true);
    expect(playedFire).toBe(true);
    expect(activeAfterFill).toBe(2);
    expect(playedArmoredWhenFull).toBe(false);
    expect(playedBladeHover).toBe(true);
    expect(activeAfterBlade).toBe(2);
    expect(playedOverheat).toBe(true);
    expect(activeAfterOverheat).toBe(2);
    expect(playedBladeHover2).toBe(true);

    expect(preemptionCounts).toEqual({
      iterator: 0,
      values: 0,
      keys: 0,
      entries: 0,
    });
    expect(hitOsc0?.disconnectCount).toBeGreaterThanOrEqual(1);
    expect(hitOsc0?.stopCalls).toBeGreaterThanOrEqual(2); // scheduled stop + preemption fade stop
    expect(bladeOsc0?.stopCalls).toBeGreaterThanOrEqual(2); // scheduled stop + 5ms fade stop
    expect(bladeOsc0?.disconnectCount).toBe(0); // mid-5ms fade at t=1.14
    ctx.currentTime = 1.148; // past 5ms fade + 2ms expiry margin
    expect(engine.getTelemetry().activeVoices).toBe(2);
    expect(bladeOsc0?.disconnectCount).toBeGreaterThanOrEqual(1);

    // 2. Swap-pop reverse-iteration pruning when expired voices are interleaved with live voices
    const ctxPrune = new MockAudioContext();
    const enginePrune = new ProceduralSoundEngine({
      contextFactory: () => ctxPrune,
      maxVoices: 8,
      seed: 3104,
    });
    enginePrune.unlock();
    ctxPrune.currentTime = 2.0;

    // Index 0: short normal hit (~0.07s expiry)
    expect(enginePrune.playHit({ isCrit: false, armorMitigated: false, piercedCount: 0 })).toBe(true);
    // Index 1: long boss warning (~1.075s expiry)
    expect(enginePrune.playBossWarningHorn()).toBe(true);
    // Index 2: short pierce hit (~0.085s expiry)
    expect(enginePrune.playHit({ isCrit: false, armorMitigated: false, piercedCount: 2 })).toBe(true);
    // Index 3: long boss spawn (~1.695s expiry)
    expect(enginePrune.playBossSpawn()).toBe(true);
    expect(enginePrune.getTelemetry().activeVoices).toBe(4);

    // Advance past indices 0 & 2 expiry (0.085s) but well before indices 1 & 3 (1.075s)
    let activeAfterPrune = -1;
    const pruneAndDisposeCounts = measureSetIterators(() => {
      ctxPrune.currentTime = 2.25;
      // Both interleaved expired voices must be pruned without skipping either one!
      activeAfterPrune = enginePrune.getTelemetry().activeVoices;

      // Dispose must cleanly stop & disconnect all remaining active voices
      enginePrune.dispose();
    });

    expect(activeAfterPrune).toBe(2);
    expect(pruneAndDisposeCounts).toEqual({
      iterator: 0,
      values: 0,
      keys: 0,
      entries: 0,
    });
    expect(enginePrune.getTelemetry().activeVoices).toBe(0);
    for (const src of ctxPrune.allSources) {
      expect(src.disconnectCount).toBeGreaterThanOrEqual(1);
    }

    engine.dispose();
    expect(engine.getTelemetry().activeVoices).toBe(0);
  });

  it('enforces source-level zero-GC invariants in src/audio/soundEngine.ts', () => {
    const sourcePath = resolve(process.cwd(), 'src/audio/soundEngine.ts');
    const source = readFileSync(sourcePath, 'utf8');

    // 1. No Set<ActiveVoiceHandle> and no for-of over activeVoiceHandles
    expect(source).not.toMatch(/Set\s*<\s*ActiveVoiceHandle\s*>/);
    expect(source).not.toMatch(/for\s*\([^)]*\bof\s+this\.activeVoiceHandles\b/);

    // 2. prepareVoiceSlot checks lastPlayedMs throttle BEFORE calling pruneExpiredVoices
    const prepareStart = source.indexOf('\n  private prepareVoiceSlot(');
    expect(prepareStart).toBeGreaterThan(-1);
    const prepareEnd = source.indexOf('\n  private scheduleADREnvelope(', prepareStart);
    expect(prepareEnd).toBeGreaterThan(prepareStart);
    const prepareBody = source.slice(prepareStart, prepareEnd);

    const throttleCheckIdx = prepareBody.indexOf('this.lastPlayedMs.get(');
    const pruneCallIdx = prepareBody.indexOf('this.pruneExpiredVoices(');
    expect(throttleCheckIdx).toBeGreaterThan(-1);
    expect(pruneCallIdx).toBeGreaterThan(-1);
    expect(throttleCheckIdx).toBeLessThan(pruneCallIdx);
    expect(prepareBody).toContain('this.preparedSlotScratch');
    expect(prepareBody).not.toMatch(/\breturn\s*\{/);

    // 3. consumeSimEvents case 'hit' reuses hitOptsScratch (no inline this.playHit({ literal)
    const consumeStart = source.indexOf('\n  consumeSimEvents(');
    expect(consumeStart).toBeGreaterThan(-1);
    const consumeEnd = source.indexOf('\n  playFire(', consumeStart);
    expect(consumeEnd).toBeGreaterThan(consumeStart);
    const consumeBody = source.slice(consumeStart, consumeEnd);
    expect(consumeBody).toContain('this.hitOptsScratch');
    expect(consumeBody).not.toMatch(/this\.playHit\s*\(\s*\{/);

    // 4. All prepareVoiceSlot call sites pass positional arguments (no object literal specs)
    expect(source).not.toMatch(/this\.prepareVoiceSlot\s*\(\s*\{/);
  });
});
