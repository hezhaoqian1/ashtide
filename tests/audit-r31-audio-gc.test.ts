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
  readonly ops: Array<{ readonly op: string; readonly value: number; readonly time: number }> = [];
  private lastScheduledValue: number;
  private lastScheduledTime: number | null = null;

  constructor(initialValue: number) {
    this.value = initialValue;
    this.lastScheduledValue = initialValue;
  }

  setValueAtTime(value: number, startTime: number): void {
    if (!Number.isFinite(value) || !Number.isFinite(startTime) || startTime < 0) {
      throw new RangeError(`setValueAtTime requires finite value and time >= 0, got (${value}, ${startTime})`);
    }
    this.value = value;
    this.lastScheduledValue = value;
    this.lastScheduledTime = startTime;
    this.ops.push({ op: 'setValueAtTime', value, time: startTime });
  }

  linearRampToValueAtTime(value: number, endTime: number): void {
    if (!Number.isFinite(value) || !Number.isFinite(endTime) || endTime < 0) {
      throw new RangeError(
        `linearRampToValueAtTime requires finite value and time >= 0, got (${value}, ${endTime})`,
      );
    }
    this.value = value;
    this.lastScheduledValue = value;
    this.lastScheduledTime = endTime;
    this.ops.push({ op: 'linearRampToValueAtTime', value, time: endTime });
  }

  exponentialRampToValueAtTime(value: number, endTime: number): void {
    if (!Number.isFinite(value) || value < 0.0001) {
      throw new RangeError(`exponentialRampToValueAtTime target must be >= 0.0001, got ${value}`);
    }
    if (!Number.isFinite(this.lastScheduledValue) || this.lastScheduledValue <= 0) {
      throw new RangeError(
        `exponentialRampToValueAtTime start must be > 0, got ${this.lastScheduledValue}`,
      );
    }
    if (!Number.isFinite(endTime) || endTime < 0) {
      throw new RangeError(`exponentialRampToValueAtTime time must be >= 0, got ${endTime}`);
    }
    if (this.lastScheduledTime !== null && endTime <= this.lastScheduledTime) {
      throw new RangeError(
        `exponentialRampToValueAtTime endTime (${endTime}) must be > lastScheduledTime (${this.lastScheduledTime})`,
      );
    }
    this.value = value;
    this.lastScheduledValue = value;
    this.lastScheduledTime = endTime;
    this.ops.push({ op: 'exponentialRampToValueAtTime', value, time: endTime });
  }

  cancelScheduledValues(cancelTime: number): void {
    if (!Number.isFinite(cancelTime) || cancelTime < 0) {
      throw new RangeError(`cancelScheduledValues requires finite time >= 0, got ${cancelTime}`);
    }
    this.lastScheduledTime = null;
    this.ops.push({ op: 'cancelScheduledValues', value: Number.NaN, time: cancelTime });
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
    readonly damage?: number;
    readonly isCrit?: boolean;
    readonly shieldDamage?: number;
    readonly hpDamage?: number;
    readonly armorMitigated?: number;
    readonly hardness?: number;
    readonly piercedCount?: number;
    readonly bypassedShield?: boolean;
  } = {},
): HitEvent {
  const damage = overrides.damage ?? 34;
  return {
    type: 'hit',
    tick,
    targetId: 1000 + tick * 32 + index,
    x: 270,
    y: 420 - index * 12,
    damage,
    isCrit: overrides.isCrit ?? false,
    shieldDamage: overrides.shieldDamage ?? 0,
    hpDamage: overrides.hpDamage ?? damage,
    armorMitigated: overrides.armorMitigated ?? 0,
    hardness: overrides.hardness ?? 0.35,
    piercedCount: overrides.piercedCount ?? 2,
    bypassedShield: overrides.bypassedShield,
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

  it('reuses hitOptsScratch in consumeSimEvents without leaking stale fields across all 9 fields (crit/armored/pierced/normal/damage/shield/bypass/impactTier)', () => {
    const ctx = new MockAudioContext();
    const engine = new ProceduralSoundEngine({
      contextFactory: () => ctx,
      seed: 3102,
    });
    engine.unlock();
    ctx.currentTime = 1.0;

    // 1. Heavy crit hit populating isCrit, damage(85), shieldDamage(20), hpDamage(65), armorMitigated(15), piercedCount(4), hardness(0.9), bypassedShield(true)
    const oscBeforeHeavyCrit = ctx.oscillators.length;
    const bufBeforeHeavyCrit = ctx.bufferSources.length;
    engine.consumeSimEvents([
      makeHitEvent(1, 0, {
        isCrit: true,
        damage: 85,
        shieldDamage: 20,
        hpDamage: 65,
        armorMitigated: 15,
        piercedCount: 4,
        hardness: 0.9,
        bypassedShield: true,
      }),
    ]);
    // Heavy crit produces 3 oscillators + 1 highpass noise
    expect(ctx.oscillators.length - oscBeforeHeavyCrit).toBe(3);
    expect(ctx.bufferSources.length - bufBeforeHeavyCrit).toBe(1);

    // 2. Medium crit hit (damage: 34): must NOT inherit damage: 85 (heavy 3-osc crit)
    ctx.advanceTime(0.1);
    const oscBeforeCrit = ctx.oscillators.length;
    const bufBeforeCrit = ctx.bufferSources.length;
    engine.consumeSimEvents([
      makeHitEvent(2, 0, { isCrit: true, damage: 34, armorMitigated: 15, piercedCount: 4, hardness: 0.9 }),
    ]);
    expect(ctx.oscillators.length - oscBeforeCrit).toBe(2);
    expect(ctx.bufferSources.length - bufBeforeCrit).toBe(0);

    // 3. Light normal hit (damage: 10): must NOT inherit crit, armorMitigated, bypassedShield, shieldDamage, or piercedCount
    ctx.advanceTime(0.1);
    const oscBeforeLight = ctx.oscillators.length;
    const bufBeforeLight = ctx.bufferSources.length;
    engine.consumeSimEvents([
      makeHitEvent(3, 0, {
        isCrit: false,
        damage: 10,
        shieldDamage: 0,
        hpDamage: 10,
        armorMitigated: 0,
        piercedCount: 0,
        hardness: 0.2,
        bypassedShield: false,
      }),
    ]);
    expect(ctx.oscillators.length - oscBeforeLight).toBe(1);
    expect(ctx.bufferSources.length - bufBeforeLight).toBe(1);
    expect(ctx.oscillators[oscBeforeLight]!.type).toBe('triangle');

    // 4. Shield bypass hit (bypassedShield: true): 2 oscillators (triangle + sawtooth) + 1 highpass noise
    ctx.advanceTime(0.1);
    const oscBeforeBypass = ctx.oscillators.length;
    const bufBeforeBypass = ctx.bufferSources.length;
    engine.consumeSimEvents([
      makeHitEvent(4, 0, {
        isCrit: false,
        damage: 40,
        shieldDamage: 0,
        hpDamage: 40,
        armorMitigated: 0,
        piercedCount: 0,
        bypassedShield: true,
      }),
    ]);
    expect(ctx.oscillators.length - oscBeforeBypass).toBe(2);
    expect(ctx.bufferSources.length - bufBeforeBypass).toBe(1);
    expect(ctx.oscillators[oscBeforeBypass + 1]!.type).toBe('sawtooth');

    // 5. Pure shield absorb hit (shieldDamage: 25, hpDamage: 0): must NOT inherit bypassedShield: true
    ctx.advanceTime(0.1);
    const oscBeforeAbsorb = ctx.oscillators.length;
    const bufBeforeAbsorb = ctx.bufferSources.length;
    engine.consumeSimEvents([
      makeHitEvent(5, 0, {
        isCrit: false,
        damage: 25,
        shieldDamage: 25,
        hpDamage: 0,
        armorMitigated: 0,
        piercedCount: 0,
        bypassedShield: false,
      }),
    ]);
    expect(ctx.oscillators.length - oscBeforeAbsorb).toBe(2);
    expect(ctx.bufferSources.length - bufBeforeAbsorb).toBe(1);
    expect(ctx.oscillators[oscBeforeAbsorb]!.type).toBe('sine');
    expect(ctx.oscillators[oscBeforeAbsorb + 1]!.type).toBe('triangle');

    // 6. Medium normal hit immediately after pure shield absorb: must NOT inherit shieldDamage: 25 or hpDamage: 0
    ctx.advanceTime(0.1);
    const oscBeforeNormal = ctx.oscillators.length;
    const bufBeforeNormal = ctx.bufferSources.length;
    engine.consumeSimEvents([
      makeHitEvent(6, 0, {
        isCrit: false,
        damage: 34,
        shieldDamage: 0,
        hpDamage: 34,
        armorMitigated: 0,
        piercedCount: 0,
        hardness: 0.2,
      }),
    ]);
    expect(ctx.oscillators.length - oscBeforeNormal).toBe(1);
    expect(ctx.bufferSources.length - bufBeforeNormal).toBe(1);

    // 7. Armored hit (armorMitigated > 0): 2 sine oscillators + 1 noise buffer source
    ctx.advanceTime(0.1);
    const oscBeforeArmor = ctx.oscillators.length;
    const bufBeforeArmor = ctx.bufferSources.length;
    engine.consumeSimEvents([
      makeHitEvent(7, 0, { isCrit: false, armorMitigated: 8, piercedCount: 0, hardness: 1.0 }),
    ]);
    expect(ctx.oscillators.length - oscBeforeArmor).toBe(2);
    expect(ctx.bufferSources.length - bufBeforeArmor).toBe(1);

    // 8. Heavy non-crit hit (damage: 80 -> 2 oscs + 1 noise) followed by medium pierced hit (damage: 34, piercedCount: 2 -> 2 oscs, NOT heavy 3 oscs)
    ctx.advanceTime(0.1);
    const oscBeforeHeavy = ctx.oscillators.length;
    engine.consumeSimEvents([
      makeHitEvent(8, 0, { isCrit: false, damage: 80, hpDamage: 80, armorMitigated: 0, piercedCount: 0 }),
    ]);
    expect(ctx.oscillators.length - oscBeforeHeavy).toBe(2);
    expect(ctx.oscillators[oscBeforeHeavy]!.type).toBe('sine');

    ctx.advanceTime(0.1);
    const oscBeforePierce = ctx.oscillators.length;
    const bufBeforePierce = ctx.bufferSources.length;
    engine.consumeSimEvents([
      makeHitEvent(9, 0, { isCrit: false, damage: 34, armorMitigated: 0, piercedCount: 2, hardness: 0.35 }),
    ]);
    expect(ctx.oscillators.length - oscBeforePierce).toBe(2);
    expect(ctx.bufferSources.length - bufBeforePierce).toBe(1);

    // 9. Stale impactTier on hitOptsScratch MUST be cleared to undefined by consumeSimEvents (both direct & coalesced pierce paths)
    const internal = engine as unknown as {
      hitOptsScratch: { impactTier: 'light' | 'medium' | 'heavy' | undefined };
    };
    internal.hitOptsScratch.impactTier = 'heavy';
    ctx.advanceTime(0.1);
    const oscBeforeTierReset = ctx.oscillators.length;
    engine.consumeSimEvents([
      makeHitEvent(10, 0, { isCrit: false, damage: 10, hpDamage: 10, armorMitigated: 0, piercedCount: 0 }),
    ]);
    // Light hit produces 1 triangle osc (if impactTier='heavy' leaked, it would produce 2 oscs starting with sine!)
    expect(ctx.oscillators.length - oscBeforeTierReset).toBe(1);
    expect(ctx.oscillators[oscBeforeTierReset]!.type).toBe('triangle');
    expect(internal.hitOptsScratch.impactTier).toBeUndefined();

    internal.hitOptsScratch.impactTier = 'heavy';
    ctx.advanceTime(0.1);
    const oscBeforePierceTierReset = ctx.oscillators.length;
    engine.consumeSimEvents([
      makeHitEvent(11, 0, { isCrit: false, damage: 34, hpDamage: 34, armorMitigated: 0, piercedCount: 1 }),
    ]);
    // Medium pierce1 produces 1 osc (if impactTier='heavy' leaked, it would produce 2 oscs!)
    expect(ctx.oscillators.length - oscBeforePierceTierReset).toBe(1);
    expect(internal.hitOptsScratch.impactTier).toBeUndefined();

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
      const bladeGainIdx = ctx.gains.length;
      playedBladeHover = engine.playBladeHoverOrReturn('hover');
      bladeOsc0 = ctx.oscillators[bladeIdx];
      activeAfterBlade = engine.getTelemetry().activeVoices;

      // Priority-3 overheat preempts remaining priority-1 voice (fire)
      playedOverheat = engine.playOverheat(true);
      activeAfterOverheat = engine.getTelemetry().activeVoices;

      // singleVoice replacement for blade:hover after cooldown (110ms) schedules click-free 7ms fade on bladeOsc0
      ctx.currentTime = 1.14;
      playedBladeHover2 = engine.playBladeHoverOrReturn('hover');
      const bladeGain0 = ctx.gains[bladeGainIdx];
      expect(bladeGain0).toBeDefined();
      const fadeOps = bladeGain0!.gain.ops;
      expect(fadeOps[fadeOps.length - 4]?.op).toBe('cancelScheduledValues');
      expect(fadeOps[fadeOps.length - 3]?.op).toBe('setValueAtTime');
      expect(fadeOps[fadeOps.length - 3]?.value ?? 0).toBeGreaterThanOrEqual(0.0001);
      expect(fadeOps[fadeOps.length - 2]?.op).toBe('exponentialRampToValueAtTime');
      expect(fadeOps[fadeOps.length - 2]?.value ?? 0).toBeGreaterThanOrEqual(0.0001);
      expect(fadeOps[fadeOps.length - 2]!.time - fadeOps[fadeOps.length - 3]!.time).toBeCloseTo(
        0.002,
        5,
      );
      expect(fadeOps[fadeOps.length - 1]?.op).toBe('linearRampToValueAtTime');
      expect(fadeOps[fadeOps.length - 1]?.value).toBe(0);
      expect(fadeOps[fadeOps.length - 1]!.time - fadeOps[fadeOps.length - 2]!.time).toBeCloseTo(
        0.005,
        5,
      );

      // Post-fade expiry cleanup (+15ms > 12ms fade window) disconnects bladeOsc0 cleanly with zero Set iteration
      ctx.currentTime = 1.155;
      expect(engine.getTelemetry().fadingVoices).toBe(0);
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
    expect(hitOsc0?.stopCalls).toBeGreaterThanOrEqual(2); // scheduled stop + preemption stop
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
