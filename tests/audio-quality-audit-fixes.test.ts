import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ProceduralSoundEngine,
  resolveAudioWeaponKind,
  resolveBossAudioProfile,
  resolveTurretDelivery,
} from '../src/audio/index.ts';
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
} from '../src/audio/index.ts';
import type {
  BossAbilityKind,
  BossAbilityPhase,
  HitEvent,
  KillEvent,
} from '../src/sim/types.ts';

class AuditAudioParam implements AudioParamLike {
  value: number;
  readonly ops: Array<{ readonly op: string; readonly value: number; readonly time: number }> = [];
  private lastVal: number;
  private lastTime: number | null = null;

  constructor(initial: number) {
    this.value = initial;
    this.lastVal = initial;
  }

  setValueAtTime(v: number, t: number): void {
    if (!Number.isFinite(v) || !Number.isFinite(t) || t < 0) {
      throw new RangeError(`Invalid setValueAtTime (${v} @ ${t})`);
    }
    this.value = v;
    this.lastVal = v;
    this.lastTime = t;
    this.ops.push({ op: 'set', value: v, time: t });
  }

  linearRampToValueAtTime(v: number, t: number): void {
    if (!Number.isFinite(v) || !Number.isFinite(t) || t < 0) {
      throw new RangeError(`Invalid linearRampToValueAtTime (${v} @ ${t})`);
    }
    this.value = v;
    this.lastVal = v;
    this.lastTime = t;
    this.ops.push({ op: 'lin', value: v, time: t });
  }

  exponentialRampToValueAtTime(v: number, t: number): void {
    if (
      !Number.isFinite(v) ||
      v < 0.0001 ||
      !Number.isFinite(this.lastVal) ||
      this.lastVal <= 0 ||
      !Number.isFinite(t) ||
      t < 0
    ) {
      throw new RangeError(`Invalid exponentialRamp (${this.lastVal} -> ${v} @ ${t})`);
    }
    if (this.lastTime !== null && t <= this.lastTime) {
      throw new RangeError(
        `Non-increasing exponentialRamp time (${this.lastTime} -> ${t}, value ${v})`,
      );
    }
    this.value = v;
    this.lastVal = v;
    this.lastTime = t;
    this.ops.push({ op: 'exp', value: v, time: t });
  }

  cancelScheduledValues(t: number): void {
    if (!Number.isFinite(t) || t < 0) {
      throw new RangeError(`Invalid cancelScheduledValues (${t})`);
    }
    this.lastTime = null;
    this.ops.push({ op: 'cancel', value: 0, time: t });
  }
}

class AuditNode implements AudioNodeLike {
  disconnectCount = 0;
  throwOnConnect = false;

  connect(dest: AudioNodeLike): AudioNodeLike {
    if (this.throwOnConnect) {
      throw new Error('Injected connect error');
    }
    return dest;
  }

  disconnect(): void {
    this.disconnectCount += 1;
  }
}

class AuditGain extends AuditNode implements GainNodeLike {
  readonly gain = new AuditAudioParam(1);
}

class AuditFilter extends AuditNode implements BiquadFilterNodeLike {
  type: BiquadFilterType = 'lowpass';
  readonly frequency = new AuditAudioParam(350);
  readonly Q = new AuditAudioParam(1);
}

class AuditCompressor extends AuditNode implements DynamicsCompressorNodeLike {
  readonly threshold = new AuditAudioParam(-24);
  readonly knee = new AuditAudioParam(30);
  readonly ratio = new AuditAudioParam(12);
  readonly attack = new AuditAudioParam(0.003);
  readonly release = new AuditAudioParam(0.25);
}

class AuditBuffer implements AudioBufferLike {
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

class AuditOsc extends AuditNode implements OscillatorNodeLike {
  type: OscillatorType = 'sine';
  readonly frequency = new AuditAudioParam(440);
  onended: (() => unknown) | null = null;
  startedAt: number | null = null;
  stoppedAt: number | null = null;
  stopCalls = 0;
  throwOnStart = false;
  throwOnStop = false;

  start(when = 0): void {
    if (!Number.isFinite(when) || when < 0) {
      throw new RangeError(`Invalid AuditOsc.start(${when})`);
    }
    if (this.throwOnStart) {
      throw new Error('Injected osc start error');
    }
    this.startedAt = when;
  }

  stop(when?: number): void {
    this.stopCalls += 1;
    if (this.throwOnStop) {
      throw new Error('Injected osc stop error');
    }
    if (when !== undefined) {
      if (!Number.isFinite(when) || when < 0) {
        throw new RangeError(`Invalid AuditOsc.stop(${when})`);
      }
      if (this.startedAt !== null && when < this.startedAt) {
        throw new RangeError(`AuditOsc.stop(${when}) cannot precede start(${this.startedAt})`);
      }
      this.stoppedAt = when;
    }
  }
}

class AuditBufSrc extends AuditNode implements AudioBufferSourceNodeLike {
  buffer: AudioBufferLike | null = null;
  loop = false;
  onended: (() => unknown) | null = null;
  startedAt: number | null = null;
  startOffset: number | null = null;
  stoppedAt: number | null = null;
  stopCalls = 0;
  throwOnStart = false;
  throwOnStop = false;

  start(when = 0, offset?: number): void {
    if (!Number.isFinite(when) || when < 0) {
      throw new RangeError(`Invalid AuditBufSrc.start(${when})`);
    }
    if (offset !== undefined) {
      if (!Number.isFinite(offset) || offset < 0) {
        throw new RangeError(`Invalid AuditBufSrc offset(${offset})`);
      }
      if (this.buffer !== null) {
        const bufferDuration = this.buffer.length / this.buffer.sampleRate;
        if (Number.isFinite(bufferDuration) && bufferDuration > 0) {
          if (offset >= bufferDuration) {
            throw new RangeError(
              `AuditBufSrc offset (${offset}) must be < bufferDuration (${bufferDuration})`,
            );
          }
        } else if (offset !== 0) {
          throw new RangeError(`AuditBufSrc offset (${offset}) must be 0 for degenerate buffer`);
        }
      }
    }
    if (this.throwOnStart) {
      throw new Error('Injected buf start error');
    }
    this.startedAt = when;
    this.startOffset = offset ?? null;
  }

  stop(when?: number): void {
    this.stopCalls += 1;
    if (this.throwOnStop) {
      throw new Error('Injected buf stop error');
    }
    if (when !== undefined) {
      if (!Number.isFinite(when) || when < 0) {
        throw new RangeError(`Invalid AuditBufSrc.stop(${when})`);
      }
      if (this.startedAt !== null && when < this.startedAt) {
        throw new RangeError(`AuditBufSrc.stop(${when}) cannot precede start(${this.startedAt})`);
      }
      this.stoppedAt = when;
    }
  }
}

class AuditAudioContext implements AudioContextLike {
  state: AudioContextStateLike = 'running';
  currentTime = 1.0;
  readonly sampleRate = 44100;
  readonly destination = new AuditNode();
  readonly oscs: AuditOsc[] = [];
  readonly bufs: AuditBufSrc[] = [];
  readonly gains: AuditGain[] = [];
  readonly filters: AuditFilter[] = [];
  readonly allVoiceNodes: AuditNode[] = [];
  onOscCreated?: (osc: AuditOsc, index: number) => void;
  onBufCreated?: (buf: AuditBufSrc, index: number) => void;
  onGainCreated?: (gain: AuditGain, index: number) => void;
  onFilterCreated?: (filter: AuditFilter, index: number) => void;

  markReady(): void {
    this.allVoiceNodes.length = 0;
  }

  resume(): Promise<void> {
    this.state = 'running';
    return Promise.resolve();
  }

  close(): Promise<void> {
    this.state = 'closed';
    return Promise.resolve();
  }

  createOscillator(): AuditOsc {
    const n = new AuditOsc();
    this.oscs.push(n);
    this.allVoiceNodes.push(n);
    this.onOscCreated?.(n, this.oscs.length - 1);
    return n;
  }

  createGain(): AuditGain {
    const n = new AuditGain();
    this.gains.push(n);
    this.allVoiceNodes.push(n);
    this.onGainCreated?.(n, this.gains.length - 1);
    return n;
  }

  createBiquadFilter(): AuditFilter {
    const n = new AuditFilter();
    this.filters.push(n);
    this.allVoiceNodes.push(n);
    this.onFilterCreated?.(n, this.filters.length - 1);
    return n;
  }

  createBuffer(_ch: number, len: number, sr: number): AuditBuffer {
    return new AuditBuffer(len, sr);
  }

  createBufferSource(): AuditBufSrc {
    const n = new AuditBufSrc();
    this.bufs.push(n);
    this.allVoiceNodes.push(n);
    this.onBufCreated?.(n, this.bufs.length - 1);
    return n;
  }

  createDynamicsCompressor(): AuditCompressor {
    return new AuditCompressor();
  }
}

function createHarness(maxVoices?: number) {
  const ctx = new AuditAudioContext();
  const engine = new ProceduralSoundEngine({
    contextFactory: () => ctx,
    seed: 0x77a01,
    maxVoices,
  });
  engine.unlock();
  ctx.markReady();
  return { ctx, engine };
}

function makeHit(
  tick: number,
  idx: number,
  damage: number,
  piercedCount: number,
  hardness = 0.4,
): HitEvent {
  return {
    type: 'hit',
    tick,
    targetId: 9000 + tick * 16 + idx,
    x: 270,
    y: 420 - idx * 12,
    damage,
    isCrit: false,
    shieldDamage: 0,
    hpDamage: Number.isFinite(damage) ? damage : 0,
    armorMitigated: 0,
    hardness,
    piercedCount,
    angle: -Math.PI / 2,
    flashMs: 65,
  };
}

function makeKill(tick: number, idx: number, kind: string): KillEvent {
  return {
    type: 'kill',
    tick,
    targetId: 8000 + tick * 16 + idx,
    kind,
    x: 270,
    y: 360 - idx * 10,
    radius: 16,
    reward: 6,
    isBoss: false,
    isCrit: false,
    angle: -Math.PI / 2,
    overkillDamage: 0,
    isSplit: false,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Quality Audit Regression Reproduction & Fixes (Recent Audio Commits)', () => {
  it('[Audit #2 | P1] routes endless Warden names, blank boss_warning.name, and non-ID finale Boss death hints without degrading to Ironspine', () => {
    // 1. Endless Warden names & IDs resolve to distinct escalating profiles
    expect(resolveBossAudioProfile('烬渊执潮者')).toBe('finale_brass_choir');
    expect(resolveBossAudioProfile('ash_warden_4')).toBe('finale_brass_choir');
    expect(resolveBossAudioProfile('蚀骨执潮者')).toBe('abyss_drone');
    expect(resolveBossAudioProfile('ash_warden_3')).toBe('abyss_drone');
    expect(resolveBossAudioProfile('焦铁执潮者')).toBe('molten_siren');
    expect(resolveBossAudioProfile('ash_warden_2')).toBe('molten_siren');
    expect(resolveBossAudioProfile('ash_warden_1')).toBe('ironspine_horn');

    // 2. Blank/whitespace boss_warning.name falls back to event.tide (T20 -> finale_brass_choir 36.7Hz, NOT ironspine 55Hz)
    const { ctx, engine } = createHarness();
    const oscStart = ctx.oscs.length;
    engine.consumeSimEvents([
      {
        type: 'boss_warning',
        tick: 1,
        tide: 20,
        name: '   ',
        leadTicks: 90,
      },
    ]);
    const warnOscs = ctx.oscs.slice(oscStart);
    expect(warnOscs.length).toBeGreaterThanOrEqual(2);
    // finale_brass_choir warning uses 36.7 Hz fundamental (vs ironspine 55 Hz)
    expect(warnOscs[0]!.frequency.ops[0]!.value).toBeCloseTo(36.7, 1);

    // 3. playKill(true, '终烬执潮者' | 'tidebringer-sovereign' | 'finale_brass_choir' | '烬渊执潮者') routes to playBossClimaxDeath
    const climaxSpy = vi.spyOn(engine, 'playBossClimaxDeath');
    for (const hint of [
      '终烬执潮者',
      'tidebringer-sovereign',
      'finale_brass_choir',
      '烬渊执潮者',
    ] as const) {
      ctx.currentTime += 2.0;
      expect(engine.playKill(true, hint)).toBe(true);
    }
    expect(climaxSpy).toHaveBeenCalledTimes(4);

    // 4. Direct playBossDeathExplosion('tidebringer-ashencrown') uses a deeper finale sub-bass & debris HPFs than Ironspine
    const hIron = createHarness();
    expect(hIron.engine.playBossDeathExplosion('tidebringer-ironspine')).toBe(true);
    const ironSubHz = hIron.ctx.oscs[0]!.frequency.ops[0]!.value;
    const ironDebrisHpfStartHz = hIron.ctx.filters
      .filter((f) => f.type === 'highpass')
      .map((f) => f.frequency.ops[0]!.value);

    const hFinale = createHarness();
    expect(hFinale.engine.playBossDeathExplosion('tidebringer-ashencrown')).toBe(true);
    const finaleSubHz = hFinale.ctx.oscs[0]!.frequency.ops[0]!.value;
    const finaleDebrisHpfStartHz = hFinale.ctx.filters
      .filter((f) => f.type === 'highpass')
      .map((f) => f.frequency.ops[0]!.value);
    expect(finaleSubHz).toBeLessThan(ironSubHz);
    expect(finaleDebrisHpfStartHz).toHaveLength(3);
    for (let i = 0; i < 3; i += 1) {
      expect(finaleDebrisHpfStartHz[i]!).toBeLessThan(ironDebrisHpfStartHz[i]!);
    }

    // 5. Blank boss_warning.name MUST NOT shadow a valid event.bossName
    const hBossName = createHarness();
    const bnOscStart = hBossName.ctx.oscs.length;
    hBossName.engine.consumeSimEvents([
      {
        type: 'boss_warning',
        tick: 2,
        tide: 5,
        name: '   ',
        bossName: '终烬执潮者',
        leadTicks: 90,
      } as unknown as Parameters<ProceduralSoundEngine['consumeSimEvents']>[0][number],
    ]);
    // Must resolve bossName ('终烬执潮者' -> 36.7 Hz), NOT fall through to tide 5 (55 Hz)
    expect(hBossName.ctx.oscs[bnOscStart]!.frequency.ops[0]!.value).toBeCloseTo(36.7, 1);

    engine.dispose();
    hIron.engine.dispose();
    hFinale.engine.dispose();
    hBossName.engine.dispose();
  });

  it('[Audit #3 | P1] falls back to playWarderBarrierCollapse when multi-kill sweep is throttled during an ash-warder kill batch', () => {
    const { ctx, engine } = createHarness();
    const warderSpy = vi.spyOn(engine, 'playWarderBarrierCollapse');

    // Tick 1 (t=1.000): 3 non-warder kills -> triggers 'kill:sweep' (65ms cooldown)
    engine.consumeSimEvents([
      makeKill(1, 0, 'crawler'),
      makeKill(1, 1, 'crawler'),
      makeKill(1, 2, 'ash-mite'),
    ]);
    expect(engine.getTelemetry().playedCount).toBe(1);
    expect(warderSpy).not.toHaveBeenCalled();

    // Tick 3 (+33ms < 65ms cooldown): 3 kills INCLUDING 'ash-warder'
    // Sweep is throttled -> MUST fall back to playWarderBarrierCollapse() instead of dropping the cue!
    ctx.currentTime += 0.033;
    engine.consumeSimEvents([
      makeKill(3, 0, 'crawler'),
      makeKill(3, 1, 'ash-warder'),
      makeKill(3, 2, 'sprinter'),
    ]);
    expect(warderSpy).toHaveBeenCalledTimes(1);
    expect(engine.getTelemetry().playedCount).toBe(2);

    // Also verify Tier 2 collapse (>=7 kills) cooldown starvation fallback
    ctx.currentTime += 0.2;
    const sevenNormal = Array.from({ length: 7 }, (_, i) => makeKill(10, i, 'crawler'));
    engine.consumeSimEvents(sevenNormal); // starts 90ms 'kill:collapse' cooldown
    const playedAfterCollapse = engine.getTelemetry().playedCount;

    ctx.currentTime += 0.04; // 40ms < 90ms collapse cooldown (and > 75ms since previous warder cue)
    const sevenWithWarder = [
      makeKill(12, 0, 'ash-warder'),
      ...Array.from({ length: 6 }, (_, i) => makeKill(12, i + 1, 'crawler')),
    ];
    engine.consumeSimEvents(sevenWithWarder);
    expect(warderSpy).toHaveBeenCalledTimes(2);
    expect(engine.getTelemetry().playedCount).toBe(playedAfterCollapse + 1);

    // Back-to-back ash-warder sweeps within WARDER_COLLAPSE_THROTTLE_MS (75ms) must NOT double-fire barrier shatter
    ctx.currentTime += 0.25;
    const beforeDoubleCheck = engine.getTelemetry().playedCount;
    engine.consumeSimEvents([
      makeKill(20, 0, 'ash-warder'),
      makeKill(20, 1, 'crawler'),
      makeKill(20, 2, 'crawler'),
    ]); // plays multi-kill sweep WITH embedded warder shatter chime
    expect(engine.getTelemetry().playedCount).toBe(beforeDoubleCheck + 1);

    ctx.currentTime += 0.017; // 17ms < 65ms sweep AND < 75ms warder cooldown
    engine.consumeSimEvents([
      makeKill(21, 0, 'ash-warder'),
      makeKill(21, 1, 'crawler'),
      makeKill(21, 2, 'crawler'),
    ]);
    // Must remain throttled rather than double-firing playWarderBarrierCollapse() 17ms later
    expect(engine.getTelemetry().playedCount).toBe(beforeDoubleCheck + 1);

    engine.dispose();
  });

  it('[Audit #4 | P1] preserves max finite heavy damage across coalesced pierced hits even when a higher piercedCount hit has lower or NaN damage', () => {
    const { ctx, engine } = createHarness();

    // Target 1: heavy (72 dmg, pc=1), Target 2: medium (35 dmg, pc=2) in same tick
    const oscStart1 = ctx.oscs.length;
    engine.consumeSimEvents([makeHit(1, 0, 72, 1), makeHit(1, 1, 35, 2)]);
    const created1 = ctx.oscs.slice(oscStart1);
    // Heavy pierce2 produces 3 oscillators (sub sine + lowpass triangle + harmonic ping), NOT medium's 2 oscillators!
    expect(created1.length).toBe(3);
    expect(created1[0]!.type).toBe('sine');
    expect(created1[2]!.frequency.ops[0]!.value).toBeCloseTo(880 * (1 + 2 * 0.06), 3);

    // Target 1: heavy (72 dmg, pc=1), Target 2: malformed NaN damage (pc=3) -> must NOT overwrite 72 with NaN
    ctx.currentTime += 0.1;
    const oscStart2 = ctx.oscs.length;
    engine.consumeSimEvents([makeHit(5, 0, 72, 1), makeHit(5, 1, Number.NaN, 3)]);
    const created2 = ctx.oscs.slice(oscStart2);
    expect(created2.length).toBe(3);
    expect(created2[0]!.type).toBe('sine');
    expect(created2[2]!.frequency.ops[0]!.value).toBeCloseTo(880 * (1 + 3 * 0.06), 3);

    // Tie-break at maxPiercedCount uses max damage AT maxPiercedCount, not global maxPiercedDamage from lower pc
    ctx.currentTime += 0.1;
    const gStart = ctx.gains.length;
    engine.consumeSimEvents([
      makeHit(10, 0, 72, 1, 0.9),
      makeHit(10, 1, 20, 2, 0.1),
      makeHit(10, 2, 60, 2, 0.8),
    ]);
    const hDirect = createHarness();
    const dGStart = hDirect.ctx.gains.length;
    hDirect.engine.playHit({
      isCrit: false,
      armorMitigated: false,
      damage: 72,
      piercedCount: 2,
      hardness: 0.8,
    });
    const batchNoiseGain = ctx.gains[ctx.gains.length - 1]!.gain.ops[1]!.value;
    const directNoiseGain = hDirect.ctx.gains[hDirect.ctx.gains.length - 1]!.gain.ops[1]!.value;
    expect(ctx.gains.length - gStart).toBe(hDirect.ctx.gains.length - dGStart);
    expect(batchNoiseGain).toBeCloseTo(directNoiseGain, 5);
    hDirect.engine.dispose();

    engine.dispose();
  });

  it('[Audit #5 | P1] guards resolveAudioWeaponKind, resolveTurretDelivery, and playFire against undefined or non-string inputs without throwing', () => {
    expect(() => resolveTurretDelivery(undefined as unknown as string)).not.toThrow();
    expect(() => resolveTurretDelivery(null as unknown as string)).not.toThrow();
    expect(() => resolveTurretDelivery(123 as unknown as string)).not.toThrow();
    expect(resolveTurretDelivery(undefined as unknown as string)).toBe('rapid_stream');

    expect(() => resolveAudioWeaponKind(undefined as unknown as string)).not.toThrow();
    expect(() => resolveAudioWeaponKind(null as unknown as string)).not.toThrow();
    expect(() => resolveAudioWeaponKind(123 as unknown as string)).not.toThrow();
    expect(resolveAudioWeaponKind(undefined as unknown as string)).toBe('autocannon');

    const { engine } = createHarness();
    let fired = false;
    expect(() => {
      fired = engine.playFire(undefined as unknown as string, 0.2);
    }).not.toThrow();
    expect(fired).toBe(true);
    engine.dispose();
  });

  it('[Audit #6 | P1] rejects unknown or prototype-key abilityKind / invalid phase in playBossAbility with strict boolean false and zero slot/state leak', () => {
    const { ctx, engine } = createHarness(1);
    expect(engine.playFire('ashrain', 0.2)).toBe(true);
    expect(engine.getTelemetry().activeVoices).toBe(1);
    const nodesBefore = ctx.allVoiceNodes.length;

    const unknownRes = engine.playBossAbility(
      'unknown_ability' as BossAbilityKind,
      'trigger',
    );
    expect(unknownRes).toBe(false);

    const protoRes = engine.playBossAbility(
      'toString' as unknown as BossAbilityKind,
      'trigger',
    );
    expect(protoRes).toBe(false);

    const badPhaseRes = engine.playBossAbility(
      'heat_flare',
      'invalid_phase' as BossAbilityPhase,
    );
    expect(badPhaseRes).toBe(false);

    // Original voice was untouched and zero nodes were allocated
    expect(engine.getTelemetry().activeVoices).toBe(1);
    expect(ctx.allVoiceNodes.length).toBe(nodesBefore);

    // Ensure preparedSlotScratch.preemptCandidate was not leaked
    const internal = engine as unknown as {
      preparedSlotScratch: { preemptCandidate: unknown };
    };
    expect(internal.preparedSlotScratch.preemptCandidate).toBeNull();

    engine.dispose();
  });

  it('[Audit #7 | P2] releases wedged voice slots, ghost throttle windows, and future master gain ramps cleanly when ctx.currentTime jumps backwards', () => {
    const { ctx, engine } = createHarness(2);
    ctx.currentTime = 120.0;
    expect(engine.playBossSpawn()).toBe(true);
    expect(engine.playBossWarningHorn('tidebringer-ironspine')).toBe(true);
    expect(engine.getTelemetry().activeVoices).toBe(2);
    const bossOsc = ctx.oscs[0]!;

    // Trigger mute ramp at t=120.0 (0.8 -> 0.0 over 15ms)
    engine.setSettings({ muted: true });
    const masterGain = ctx.gains[1]!;

    // Simulate Web Audio clock reset backwards to 0.0 without onended firing
    ctx.currentTime = 0.0;
    expect(engine.getTelemetry().activeVoices).toBe(0);
    expect(bossOsc.stopCalls).toBeGreaterThanOrEqual(2);
    expect(bossOsc.disconnectCount).toBeGreaterThanOrEqual(1);

    // Unmute at t=5.0 after clock reset: ramp MUST start from settled 0.0 (NOT stale startGain 0.8)
    ctx.currentTime = 5.0;
    const opsBeforeUnmute = masterGain.gain.ops.length;
    engine.setSettings({ muted: false });
    const unmuteOps = masterGain.gain.ops.slice(opsBeforeUnmute);
    const unmuteSet = unmuteOps.find((op) => op.op === 'set');
    const unmuteLin = unmuteOps.find((op) => op.op === 'lin');
    expect(unmuteSet?.value).toBeCloseTo(0, 4);
    expect(unmuteSet?.time).toBeCloseTo(5.0, 4);
    expect(unmuteLin?.value).toBeCloseTo(0.8, 4);

    // Throttled cue (boss_warning 1000ms cooldown, previously stamped at 120,000ms) MUST NOT be ghost-throttled after rollback
    const hThrottle = createHarness(4);
    hThrottle.ctx.currentTime = 1.0;
    expect(hThrottle.engine.playBossWarningHorn('tidebringer-ironspine')).toBe(true);
    hThrottle.ctx.currentTime = 0.0; // clock reset
    expect(hThrottle.engine.getTelemetry().activeVoices).toBe(0);
    hThrottle.ctx.currentTime = 1.2; // 1.2s after reset (past 1000ms cooldown)
    expect(hThrottle.engine.playBossWarningHorn('tidebringer-ironspine')).toBe(true);

    // New voice plays immediately without being wedged for 121.7 seconds
    expect(engine.playFire('ashrain', 0.2)).toBe(true);
    expect(engine.getTelemetry().activeVoices).toBe(1);

    hThrottle.engine.dispose();
    engine.dispose();
  });

  it('[Audit #9 | P2] eliminates per-voice startedSources array allocation and preserves exact rollback across start/stop failures at indices 0, 1, and N-1', () => {
    const source = readFileSync(resolve(process.cwd(), 'src/audio/soundEngine.ts'), 'utf8');
    const commitIdx = source.indexOf('\n  private commitVoice(');
    expect(commitIdx).toBeGreaterThan(-1);
    const commitSection = source.slice(commitIdx);
    expect(commitSection).not.toMatch(/const\s+startedSources\s*:\s*ScheduledSourceEntry\[\]\s*=\s*\[\]/);

    // Runtime rollback parity on playTurretHit() (3 oscillators = 3 scheduled sources: indices 0, 1, 2)
    const cases: ReadonlyArray<{ readonly failIndex: number; readonly phase: 'start' | 'stop' }> = [
      { failIndex: 0, phase: 'start' },
      { failIndex: 1, phase: 'start' },
      { failIndex: 2, phase: 'start' },
      { failIndex: 0, phase: 'stop' },
      { failIndex: 1, phase: 'stop' },
      { failIndex: 2, phase: 'stop' },
    ];

    for (const tc of cases) {
      const { ctx, engine } = createHarness(4);
      let createdSources: Array<AuditOsc | AuditBufSrc> = [];
      ctx.onOscCreated = (osc) => {
        const idx = createdSources.length;
        createdSources.push(osc);
        if (idx === tc.failIndex) {
          if (tc.phase === 'start') osc.throwOnStart = true;
          else osc.throwOnStop = true;
        }
      };
      ctx.onBufCreated = (buf) => {
        const idx = createdSources.length;
        createdSources.push(buf);
        if (idx === tc.failIndex) {
          if (tc.phase === 'start') buf.throwOnStart = true;
          else buf.throwOnStop = true;
        }
      };

      const nodesBefore = ctx.allVoiceNodes.length;
      const result = engine.playTurretHit();
      expect(result, `${tc.phase} throw at ${tc.failIndex}`).toBe(false);
      expect(createdSources.length).toBe(3);

      const expectedStartedCount = tc.phase === 'start' ? tc.failIndex : tc.failIndex + 1;
      for (let i = 0; i < createdSources.length; i += 1) {
        const src = createdSources[i]!;
        if (i < expectedStartedCount) {
          // Started source MUST have been stopped during rollback (either scheduled stop + safeStop >= 2, or failing stop + safeStop >= 2)
          expect(src.stopCalls, `${tc.phase}@${tc.failIndex} started src[${i}]`).toBeGreaterThanOrEqual(2);
        } else {
          // Unstarted source MUST NEVER have stop() invoked
          expect(src.stopCalls, `${tc.phase}@${tc.failIndex} unstarted src[${i}]`).toBe(0);
        }
        expect(src.disconnectCount, `${tc.phase}@${tc.failIndex} src[${i}] disconnected`).toBeGreaterThanOrEqual(1);
      }

      for (let i = nodesBefore; i < ctx.allVoiceNodes.length; i += 1) {
        expect(ctx.allVoiceNodes[i]!.disconnectCount).toBeGreaterThanOrEqual(1);
      }
      expect(engine.getTelemetry().activeVoices).toBe(0);
      expect(engine.getTelemetry().playedCount).toBe(0);
      const internal = engine as unknown as {
        preparedSlotScratch: { preemptCandidate: unknown };
      };
      expect(internal.preparedSlotScratch.preemptCandidate).toBeNull();

      // Throttle key must not be poisoned by the failed commit
      ctx.onOscCreated = undefined;
      ctx.onBufCreated = undefined;
      expect(engine.playTurretHit()).toBe(true);
      expect(engine.getTelemetry().activeVoices).toBe(1);

      createdSources = [];
      engine.dispose();
    }
  });

  it('[Spot-Check 255986b | P1/P2] guards playHit against null/undefined/primitive opts and rejects non-finite damage in isPureShieldAbsorbHit', () => {
    const { ctx, engine } = createHarness(4);
    const nodesBefore = ctx.allVoiceNodes.length;

    expect(() => engine.playHit(null as unknown as Parameters<ProceduralSoundEngine['playHit']>[0])).not.toThrow();
    expect(engine.playHit(null as unknown as Parameters<ProceduralSoundEngine['playHit']>[0])).toBe(false);
    expect(() => engine.playHit(undefined as unknown as Parameters<ProceduralSoundEngine['playHit']>[0])).not.toThrow();
    expect(engine.playHit(undefined as unknown as Parameters<ProceduralSoundEngine['playHit']>[0])).toBe(false);
    expect(engine.playHit(123 as unknown as Parameters<ProceduralSoundEngine['playHit']>[0])).toBe(false);
    expect(engine.playHit('hit' as unknown as Parameters<ProceduralSoundEngine['playHit']>[0])).toBe(false);
    expect(ctx.allVoiceNodes.length).toBe(nodesBefore);
    expect(engine.getTelemetry().playedCount).toBe(0);

    // Non-finite damage with hpDamage omitted MUST NOT route to hit:shield_absorb (2 oscs sine+triangle)
    const oscBeforeNan = ctx.oscs.length;
    expect(
      engine.playHit({
        isCrit: false,
        armorMitigated: false,
        shieldDamage: 20,
        damage: Number.NaN,
      }),
    ).toBe(true);
    // Medium fallback hit:normal creates 1 osc (triangle), NOT 2 oscs (shield_absorb)
    expect(ctx.oscs.length - oscBeforeNan).toBe(1);

    ctx.currentTime += 0.1;
    const oscBeforeInf = ctx.oscs.length;
    expect(
      engine.playHit({
        isCrit: false,
        armorMitigated: false,
        shieldDamage: 20,
        damage: Number.POSITIVE_INFINITY,
      }),
    ).toBe(true);
    expect(ctx.oscs.length - oscBeforeInf).toBe(1);

    engine.dispose();
  });

  it('[Deep Audit P1-1] sanitizes huge/non-finite ctx.currentTime (1e9..1e306, NaN, -5, Infinity) to preserve exponential ramp iron law, 5ms tail fade, voice lifetimes, throttling, MAX_VOICES, and clock rollback', () => {
    const assertVoiceEnvelopesStrict = (gains: readonly AuditGain[], label: string): void => {
      expect(gains.length, `${label} created voice gains`).toBeGreaterThan(0);
      for (const g of gains) {
        const ops = g.gain.ops;
        expect(ops.length, `${label} envelope ops`).toBeGreaterThanOrEqual(4);
        for (let i = 1; i < ops.length; i += 1) {
          expect(ops[i]!.time, `${label} strictly increasing op[${i}]`).toBeGreaterThan(
            ops[i - 1]!.time,
          );
        }
        const expEnd = ops[ops.length - 2]!;
        const tailEnd = ops[ops.length - 1]!;
        expect(expEnd.op, `${label} exp decay`).toBe('exp');
        expect(expEnd.value, `${label} exp floor`).toBeGreaterThanOrEqual(0.0001);
        expect(tailEnd.op, `${label} linear tail`).toBe('lin');
        expect(tailEnd.value, `${label} tail zero`).toBe(0);
        expect(tailEnd.time - expEnd.time, `${label} exact 5ms tail fade`).toBeCloseTo(0.005, 5);
      }
    };

    // 1. Test boundary valid 1e9 and out-of-range huge / invalid timestamps across playGuardrailBounce, playFire, playBossClimaxDeath
    const extremeTimes = [
      1e9,
      1e14,
      1e15,
      1e306,
      Number.NaN,
      -5,
      Number.POSITIVE_INFINITY,
    ] as const;

    for (const ts of extremeTimes) {
      const cues: ReadonlyArray<{
        readonly name: string;
        readonly run: (e: ProceduralSoundEngine) => boolean;
      }> = [
        { name: 'playGuardrailBounce', run: (e) => e.playGuardrailBounce('left') },
        { name: 'playFire', run: (e) => e.playFire('ashlance', 0.4) },
        { name: 'playBossClimaxDeath', run: (e) => e.playBossClimaxDeath() },
      ];

      for (const cue of cues) {
        const { ctx, engine } = createHarness(4);
        ctx.currentTime = ts;
        const gainStart = ctx.gains.length;
        const played = cue.run(engine);
        expect(played, `${cue.name} @ ${String(ts)} must succeed`).toBe(true);
        assertVoiceEnvelopesStrict(ctx.gains.slice(gainStart), `${cue.name}@${String(ts)}`);
        // Voice must NOT self-expire at the same timestamp!
        expect(engine.getTelemetry().activeVoices, `${cue.name}@${String(ts)} stays alive`).toBe(1);
        engine.dispose();
      }
    }

    // 2. initializeGraph at huge ctx.currentTime = 1e15 seeds safe clock = 0 cleanly
    const initCtx = new AuditAudioContext();
    initCtx.currentTime = 1e15;
    const initEngine = new ProceduralSoundEngine({
      contextFactory: () => initCtx,
      seed: 0x77a11,
    });
    initEngine.unlock();
    initCtx.markReady();
    const initGainStart = initCtx.gains.length;
    expect(initEngine.playGuardrailBounce('right')).toBe(true);
    assertVoiceEnvelopesStrict(initCtx.gains.slice(initGainStart), 'init@1e15');
    expect(initEngine.getTelemetry().activeVoices).toBe(1);
    initEngine.setSettings({ muted: true });
    initEngine.dispose();

    // 3. Throttling and MAX_VOICES remain strictly enforced even at ctx.currentTime = 1e306
    const cap = createHarness(2);
    cap.ctx.currentTime = 1e306;
    expect(cap.engine.playGuardrailBounce('left')).toBe(true);
    const nodesAfterFirst = cap.ctx.allVoiceNodes.length;
    const throttledBefore = cap.engine.getTelemetry().throttledCount;
    // Same-timestamp repeat MUST be throttled (not bypassed by Infinity - Infinity = NaN)
    expect(cap.engine.playGuardrailBounce('left')).toBe(false);
    expect(cap.ctx.allVoiceNodes.length).toBe(nodesAfterFirst);
    expect(cap.engine.getTelemetry().throttledCount).toBe(throttledBefore + 1);
    expect(cap.engine.getTelemetry().activeVoices).toBe(1);

    // Fill 2nd slot with priority-2 voice -> 3rd equal-priority voice MUST be rejected by MAX_VOICES (no self-expiry!)
    expect(cap.engine.playArcChain(false)).toBe(true);
    expect(cap.engine.getTelemetry().activeVoices).toBe(2);
    const nodesAtCap = cap.ctx.allVoiceNodes.length;
    expect(cap.engine.playPainShackleLink()).toBe(false);
    expect(cap.ctx.allVoiceNodes.length).toBe(nodesAtCap);
    expect(cap.engine.getTelemetry().activeVoices).toBe(2);
    cap.engine.dispose();

    // 4. syncAudioClock smooth rollback transition: normal 10.0 -> huge 1e15 (sanitized to 0) -> 1.0
    const trans = createHarness(4);
    trans.ctx.currentTime = 10.0;
    expect(trans.engine.playBossSpawn()).toBe(true);
    expect(trans.engine.getTelemetry().activeVoices).toBe(1);
    const firstBossOsc = trans.ctx.oscs[0]!;

    // Jump to 1e15 -> sanitized to 0 -> triggers rollback cleanup of t=10.0 voice and schedules cleanly at 0
    trans.ctx.currentTime = 1e15;
    const gStartAtHuge = trans.ctx.gains.length;
    expect(trans.engine.playGuardrailBounce('left')).toBe(true);
    expect(firstBossOsc.stopCalls).toBeGreaterThanOrEqual(2);
    expect(firstBossOsc.disconnectCount).toBeGreaterThanOrEqual(1);
    assertVoiceEnvelopesStrict(trans.ctx.gains.slice(gStartAtHuge), 'rollback@1e15');
    expect(trans.engine.getTelemetry().activeVoices).toBe(1);

    // Jump back to normal 1.0 -> prunes short t=0 guardrail bounce and plays new voice cleanly at 1.0
    trans.ctx.currentTime = 1.0;
    const gStartAtOne = trans.ctx.gains.length;
    expect(trans.engine.playFire('ridgebreaker', 0.2)).toBe(true);
    assertVoiceEnvelopesStrict(trans.ctx.gains.slice(gStartAtOne), 'recover@1.0');
    expect(trans.engine.getTelemetry().activeVoices).toBe(1);

    // 5. Direct internal defense-in-depth check: scheduleADREnvelope & scheduleFreqParam sanitize huge startTime > 1e9 + 60
    const schedInternal = trans.engine as unknown as {
      scheduleADREnvelope(
        param: AudioParamLike,
        startTime: number,
        peakGain: number,
        attackSec: number,
        totalDurationSec: number,
        sustainSec?: number,
      ): number;
      scheduleFreqParam(
        param: AudioParamLike,
        startTime: number,
        durationSec: number,
        startHz: number,
        endHz?: number,
        midHz?: number,
        midRatio?: number,
      ): void;
    };
    for (const badStart of [1e14, 1e15, 1e306, Number.NaN, -1]) {
      const testGainParam = new AuditAudioParam(1);
      const endT = schedInternal.scheduleADREnvelope(testGainParam, badStart, 0.2, 0.002, 0.08, 0.01);
      expect(endT).toBeCloseTo(0.08, 6);
      expect(testGainParam.ops[testGainParam.ops.length - 1]!.time - testGainParam.ops[testGainParam.ops.length - 2]!.time).toBeCloseTo(0.005, 5);

      const testFreqParam = new AuditAudioParam(440);
      schedInternal.scheduleFreqParam(testFreqParam, badStart, 0.08, 880, 220, 440, 0.5);
      expect(testFreqParam.ops.length).toBe(3);
      expect(testFreqParam.ops[0]!.time).toBe(0);
      expect(testFreqParam.ops[1]!.time).toBeCloseTo(0.04, 6);
      expect(testFreqParam.ops[2]!.time).toBeCloseTo(0.08, 6);
    }

    trans.engine.dispose();
  });

  it('[Deep Audit P1-2] guards ProceduralSoundEngine constructor and consumeSimEvents against null, undefined, and non-object inputs without throwing', () => {
    // Constructor null / undefined / primitive inputs
    let nullEngine: ProceduralSoundEngine | undefined;
    expect(() => {
      nullEngine = new ProceduralSoundEngine(
        null as unknown as ConstructorParameters<typeof ProceduralSoundEngine>[0],
      );
    }).not.toThrow();
    expect(nullEngine?.getTelemetry().maxVoices).toBeGreaterThan(0);
    nullEngine?.dispose();

    let primEngine: ProceduralSoundEngine | undefined;
    expect(() => {
      primEngine = new ProceduralSoundEngine(
        123 as unknown as ConstructorParameters<typeof ProceduralSoundEngine>[0],
      );
    }).not.toThrow();
    primEngine?.dispose();

    // consumeSimEvents with null, undefined, primitive, and arrays containing null/undefined/primitives
    const { ctx, engine } = createHarness(4);
    const nodesBefore = ctx.allVoiceNodes.length;

    expect(() =>
      engine.consumeSimEvents(
        null as unknown as Parameters<ProceduralSoundEngine['consumeSimEvents']>[0],
      ),
    ).not.toThrow();
    expect(() =>
      engine.consumeSimEvents(
        undefined as unknown as Parameters<ProceduralSoundEngine['consumeSimEvents']>[0],
      ),
    ).not.toThrow();
    expect(() =>
      engine.consumeSimEvents(
        123 as unknown as Parameters<ProceduralSoundEngine['consumeSimEvents']>[0],
      ),
    ).not.toThrow();
    expect(() =>
      engine.consumeSimEvents(
        'bad' as unknown as Parameters<ProceduralSoundEngine['consumeSimEvents']>[0],
      ),
    ).not.toThrow();
    expect(() =>
      engine.consumeSimEvents([
        null as unknown as Parameters<ProceduralSoundEngine['consumeSimEvents']>[0][number],
        undefined as unknown as Parameters<ProceduralSoundEngine['consumeSimEvents']>[0][number],
        123 as unknown as Parameters<ProceduralSoundEngine['consumeSimEvents']>[0][number],
        'bad' as unknown as Parameters<ProceduralSoundEngine['consumeSimEvents']>[0][number],
      ]),
    ).not.toThrow();

    expect(ctx.allVoiceNodes.length).toBe(nodesBefore);
    expect(engine.getTelemetry().playedCount).toBe(0);

    // Mixed array: malformed entries are skipped and valid event still synthesizes cleanly
    engine.consumeSimEvents([
      null as unknown as Parameters<ProceduralSoundEngine['consumeSimEvents']>[0][number],
      { type: 'guardrail_bounce', tick: 1, x: 50, y: 400, side: 'left' },
      undefined as unknown as Parameters<ProceduralSoundEngine['consumeSimEvents']>[0][number],
      42 as unknown as Parameters<ProceduralSoundEngine['consumeSimEvents']>[0][number],
    ]);
    expect(engine.getTelemetry().playedCount).toBe(1);
    expect(engine.getTelemetry().activeVoices).toBe(1);
    engine.dispose();
  });

  it('[Deep Audit P2-1] disconnects every newly created node on mid-construction .connect() throws and uses indexed loops across renderVoice/commitVoice/boss builders', () => {
    const scenarios: ReadonlyArray<{
      readonly label: string;
      readonly targetKind: 'osc' | 'buf' | 'filter' | 'gain';
      readonly targetIndex: number;
      readonly run: (e: ProceduralSoundEngine) => boolean;
    }> = [
      // renderVoice filtered tone: filter.connect(gainNode) and gainNode.connect(voiceBus)
      { label: 'pierce_lance:filter0', targetKind: 'filter', targetIndex: 0, run: (e) => e.playFire('pierce_lance', 0.2) },
      { label: 'pierce_lance:gain0', targetKind: 'gain', targetIndex: 0, run: (e) => e.playFire('pierce_lance', 0.2) },
      { label: 'pierce_lance:osc0', targetKind: 'osc', targetIndex: 0, run: (e) => e.playFire('pierce_lance', 0.2) },
      // renderVoice tone + filtered noise: noise filter.connect & noise gain.connect
      { label: 'ridgebreaker:toneGain0', targetKind: 'gain', targetIndex: 0, run: (e) => e.playFire('ridgebreaker', 0.2) },
      { label: 'ridgebreaker:noiseFilter0', targetKind: 'filter', targetIndex: 0, run: (e) => e.playFire('ridgebreaker', 0.2) },
      { label: 'ridgebreaker:noiseGain1', targetKind: 'gain', targetIndex: 1, run: (e) => e.playFire('ridgebreaker', 0.2) },
      { label: 'ridgebreaker:buf0', targetKind: 'buf', targetIndex: 0, run: (e) => e.playFire('ridgebreaker', 0.2) },
      // playBossWarningHorn: chord osc.connect, airFilter.connect, airGain.connect
      { label: 'bossWarning:osc2', targetKind: 'osc', targetIndex: 2, run: (e) => e.playBossWarningHorn('tidebringer-ironspine') },
      { label: 'bossWarning:airFilter1', targetKind: 'filter', targetIndex: 1, run: (e) => e.playBossWarningHorn('tidebringer-ironspine') },
      { label: 'bossWarning:airGain1', targetKind: 'gain', targetIndex: 1, run: (e) => e.playBossWarningHorn('tidebringer-ironspine') },
      // playBossSpawn: chord osc.connect, noiseFilter.connect, noiseGain.connect
      { label: 'bossSpawn:osc1', targetKind: 'osc', targetIndex: 1, run: (e) => e.playBossSpawn('tidebringer-ironspine') },
      { label: 'bossSpawn:noiseFilter1', targetKind: 'filter', targetIndex: 1, run: (e) => e.playBossSpawn('tidebringer-ironspine') },
      { label: 'bossSpawn:noiseGain1', targetKind: 'gain', targetIndex: 1, run: (e) => e.playBossSpawn('tidebringer-ironspine') },
    ];

    for (const sc of scenarios) {
      const { ctx, engine } = createHarness(4);
      const baseGains = ctx.gains.length;
      const baseFilters = ctx.filters.length;
      let injected = false;

      if (sc.targetKind === 'osc') {
        ctx.onOscCreated = (osc, idx) => {
          if (idx === sc.targetIndex) {
            osc.throwOnConnect = true;
            injected = true;
          }
        };
      } else if (sc.targetKind === 'buf') {
        ctx.onBufCreated = (buf, idx) => {
          if (idx === sc.targetIndex) {
            buf.throwOnConnect = true;
            injected = true;
          }
        };
      } else if (sc.targetKind === 'filter') {
        ctx.onFilterCreated = (flt, idx) => {
          if (idx - baseFilters === sc.targetIndex) {
            flt.throwOnConnect = true;
            injected = true;
          }
        };
      } else {
        ctx.onGainCreated = (g, idx) => {
          if (idx - baseGains === sc.targetIndex) {
            g.throwOnConnect = true;
            injected = true;
          }
        };
      }

      const nodesBefore = ctx.allVoiceNodes.length;
      const played = sc.run(engine);
      expect(injected, `${sc.label} must trigger fault injection`).toBe(true);
      expect(played, `${sc.label} must return false on connect throw`).toBe(false);
      expect(ctx.allVoiceNodes.length, `${sc.label} created nodes`).toBeGreaterThan(nodesBefore);

      // EVERY created node (osc, bufSrc, filter, gain) MUST have disconnectCount >= 1
      for (let i = nodesBefore; i < ctx.allVoiceNodes.length; i += 1) {
        expect(
          ctx.allVoiceNodes[i]!.disconnectCount,
          `${sc.label} node[${i - nodesBefore}] disconnected`,
        ).toBeGreaterThanOrEqual(1);
      }

      expect(engine.getTelemetry().activeVoices, `${sc.label} activeVoices === 0`).toBe(0);
      expect(engine.getTelemetry().playedCount, `${sc.label} playedCount === 0`).toBe(0);
      const internal = engine as unknown as {
        preparedSlotScratch: { preemptCandidate: unknown };
      };
      expect(internal.preparedSlotScratch.preemptCandidate, `${sc.label} preemptCandidate cleared`).toBeNull();

      // Throttle not poisoned: retry after removing fault injection succeeds cleanly
      ctx.onOscCreated = undefined;
      ctx.onBufCreated = undefined;
      ctx.onFilterCreated = undefined;
      ctx.onGainCreated = undefined;
      expect(sc.run(engine), `${sc.label} recovery play succeeds`).toBe(true);
      expect(engine.getTelemetry().activeVoices).toBe(1);
      engine.dispose();
    }

    // Static check: zero for..of loops remain in src/audio/soundEngine.ts
    const source = readFileSync(resolve(process.cwd(), 'src/audio/soundEngine.ts'), 'utf8');
    const renderIdx = source.indexOf('\n  private renderVoice(');
    expect(renderIdx).toBeGreaterThan(-1);
    expect(source.slice(renderIdx)).not.toMatch(/for\s*\([^)]*\bof\b/);
    const warnIdx = source.indexOf('\n  playBossWarningHorn(');
    const phaseIdx = source.indexOf('\n  playBossPhaseChange(');
    expect(warnIdx).toBeGreaterThan(-1);
    expect(phaseIdx).toBeGreaterThan(warnIdx);
    expect(source.slice(warnIdx, phaseIdx)).not.toMatch(/for\s*\([^)]*\bof\b/);
  });

  it('[Ruthless Audit #3 | P1] cancels and re-anchors orphaned future masterGain.gain automation events on backwards clock reset', () => {
    // Path A: rollback triggered via playFire('ashrain')
    {
      const { ctx, engine } = createHarness(4);
      const masterGain = ctx.gains[1]!;
      ctx.currentTime = 5.0;
      engine.setMasterVolume(0.2);
      const opsAfterVol = masterGain.gain.ops.length;
      expect(masterGain.gain.ops[opsAfterVol - 1]!.time).toBeGreaterThan(5.0);

      // Clock resets backwards to 0.0 -> orphaned t=5.0..5.015 automation must be cancelled & anchored at 0.0
      ctx.currentTime = 0.0;
      expect(engine.playFire('ashrain', 0.2)).toBe(true);

      const added = masterGain.gain.ops.slice(opsAfterVol);
      expect(added.length).toBeGreaterThanOrEqual(2);
      const tailCancel = added[added.length - 2]!;
      const tailSet = added[added.length - 1]!;
      expect(tailCancel.op).toBe('cancel');
      expect(tailCancel.time).toBe(0);
      expect(tailSet.op).toBe('set');
      expect(tailSet.value).toBeCloseTo(0.2, 6);
      expect(tailSet.time).toBe(0);
      expect(masterGain.gain.value).toBeCloseTo(0.2, 6);
      engine.dispose();
    }

    // Path B: rollback triggered via getTelemetry()
    {
      const { ctx, engine } = createHarness(4);
      const masterGain = ctx.gains[1]!;
      ctx.currentTime = 5.0;
      engine.setMasterVolume(0.2);
      const opsAfterVol = masterGain.gain.ops.length;

      ctx.currentTime = 0.0;
      engine.getTelemetry();

      const added = masterGain.gain.ops.slice(opsAfterVol);
      expect(added.length).toBeGreaterThanOrEqual(2);
      const tailCancel = added[added.length - 2]!;
      const tailSet = added[added.length - 1]!;
      expect(tailCancel.op).toBe('cancel');
      expect(tailCancel.time).toBe(0);
      expect(tailSet.op).toBe('set');
      expect(tailSet.value).toBeCloseTo(0.2, 6);
      expect(tailSet.time).toBe(0);
      expect(masterGain.gain.value).toBeCloseTo(0.2, 6);
      engine.dispose();
    }

    // Path C: rollback directly followed by setMasterVolume(0.8) smoothly ramps 0.2 -> 0.8 at t=0.0
    {
      const { ctx, engine } = createHarness(4);
      const masterGain = ctx.gains[1]!;
      ctx.currentTime = 5.0;
      engine.setMasterVolume(0.2);
      const opsAfterVol = masterGain.gain.ops.length;

      ctx.currentTime = 0.0;
      engine.setMasterVolume(0.8);

      const added = masterGain.gain.ops.slice(opsAfterVol);
      expect(added.length).toBe(3);
      expect(added[0]!.op).toBe('cancel');
      expect(added[0]!.time).toBe(0);
      expect(added[1]!.op).toBe('set');
      expect(added[1]!.value).toBeCloseTo(0.2, 6);
      expect(added[1]!.time).toBe(0);
      expect(added[2]!.op).toBe('lin');
      expect(added[2]!.value).toBeCloseTo(0.8, 6);
      expect(added[2]!.time).toBeCloseTo(0.015, 6);
      engine.dispose();
    }
  });

  it('[Merge Audit P1 #1] backwards clock jump (10.0 -> 0.0) clears stale t=0 lastPlayedMs with zero MapIterator GC while preserving [R49-D4] re-entrant rollback', () => {
    // Part A: 0.0 -> 10.0 -> 0.0 must clear stale t=0 throttle entry without Map.prototype.entries allocation
    {
      const { ctx, engine } = createHarness(8);
      ctx.currentTime = 0.0;
      expect(engine.playBunkerCriticalAlert(0.1)).toBe(true);

      // Advance clock and play another cue so lastObservedTimeSec = 10.0
      ctx.currentTime = 10.0;
      expect(engine.playFire('ashrain', 0.2)).toBe(true);

      // Reset audio clock back to 0.0 (context recreation / timeline reset)
      const entriesSpy = vi.spyOn(Map.prototype, 'entries');
      try {
        ctx.currentTime = 0.0;
        expect(engine.playBunkerCriticalAlert(0.1)).toBe(true);
        expect(entriesSpy).not.toHaveBeenCalled();
      } finally {
        entriesSpy.mockRestore();
      }
      engine.dispose();
    }

    // Part B: [R49-D4] re-entrant 1.25 -> 1.65 -> 1.35 keeps outer voice alive & throttled without false rollback wipe
    {
      const { ctx, engine } = createHarness(8);
      ctx.currentTime = 1.25;
      let reentered = false;
      ctx.onOscCreated = () => {
        if (reentered) return;
        reentered = true;
        ctx.currentTime = 1.65;
        expect(engine.playBossPhaseChange(2)).toBe(true);
      };

      expect(engine.playAsherEnrage()).toBe(true);
      ctx.onOscCreated = undefined;

      // Follow-up asher_enrage at t=1.35 (within 220ms throttle of 1.25s, after commitVoice lowered lastObservedTimeSec to 1.25)
      // must remain throttled (proving 1.35 did NOT trigger a spurious rollback wipe of lastPlayedMs)
      ctx.currentTime = 1.35;
      expect(engine.playAsherEnrage()).toBe(false);
      // Both inner boss phase change (t=1.65) and outer asher enrage (t=1.25) were committed,
      // and outer asher_enrage (expires ~1.555s) remains alive at t=1.35
      expect(engine.getTelemetry().playedCount).toBe(2);
      expect(engine.getTelemetry().activeVoices).toBe(1);
      engine.dispose();
    }
  });

  it('[Merge Audit P1 #2] playBossAbility & consumeSimEvents reject invalid phase on counterplay abilities and clear nextVoicePan', () => {
    const { ctx, engine } = createHarness(8);
    ctx.currentTime = 2.0;

    // 1. charge_interrupt with invalid phase -> rejected & clears nextVoicePan
    engine.setNextVoicePan(0.85);
    expect(
      engine.playBossAbility(
        'charge_interrupt',
        'invalid' as unknown as BossAbilityPhase,
      ),
    ).toBe(false);
    expect(engine.getTelemetry().activeVoices).toBe(0);

    // 2. shield_tether counterplay (value = 0) with prototype-polluting phase -> rejected
    engine.setNextVoicePan(-0.75);
    expect(
      engine.playBossAbility(
        'shield_tether',
        '__proto__' as unknown as BossAbilityPhase,
        0,
      ),
    ).toBe(false);
    expect(engine.getTelemetry().activeVoices).toBe(0);

    // 3. heat_flare counterplay break (counterplayBreak = true) with undefined phase -> rejected
    engine.setNextVoicePan(0.6);
    expect(
      engine.playBossAbility(
        'heat_flare',
        undefined as unknown as BossAbilityPhase,
        0,
        0,
        true,
      ),
    ).toBe(false);
    expect(engine.getTelemetry().activeVoices).toBe(0);

    // Verify nextVoicePan was cleared (internal field check + next unpanned play succeeds cleanly)
    const internal = engine as unknown as { nextVoicePan: number };
    expect(internal.nextVoicePan).toBe(0);

    // 4. consumeSimEvents rejects invalid phase for charge_interrupt & counterplay boss abilities
    const playedBefore = engine.getTelemetry().playedCount;
    engine.consumeSimEvents([
      {
        type: 'boss_ability',
        tick: 10,
        bossId: 1,
        bossKind: 'tidebringer-ironspine',
        abilityKind: 'charge_interrupt',
        phase: 'invalid' as unknown as BossAbilityPhase,
        x: 120,
        y: 260,
      },
      {
        type: 'boss_ability',
        tick: 10,
        bossId: 2,
        bossKind: 'tidebringer-kiln-overseer',
        abilityKind: 'shield_tether',
        phase: 'bogus' as unknown as BossAbilityPhase,
        x: 240,
        y: 260,
        value: 0,
      },
      {
        type: 'boss_ability',
        tick: 10,
        bossId: 3,
        bossKind: 'tidebringer-ashen-crown',
        abilityKind: 'heat_flare',
        phase: 'bogus' as unknown as BossAbilityPhase,
        x: 360,
        y: 260,
        counterplayBreak: true,
      },
    ]);
    expect(engine.getTelemetry().playedCount).toBe(playedBefore);
    engine.dispose();
  });

  it('[Merge Audit P2 #3] consumeSimEvents slag_mine_detonate preserves finite pan X when empowered follow-up has NaN X', () => {
    const { ctx, engine } = createHarness(8);
    engine.setSpatialBounds(0, 540);
    const panSpy = vi.spyOn(engine, 'setNextVoicePanFromX');
    const detSpy = vi.spyOn(engine, 'playSlagMineDetonate');

    // Case A: non-empowered finite x=60 followed by empowered NaN x -> keeps x=60 and promotes empowered=true
    ctx.currentTime = 2.0;
    engine.consumeSimEvents([
      {
        type: 'slag_mine_detonate',
        tick: 5,
        deployableId: 1,
        x: 60,
        y: 300,
        radiusPx: 64,
        damage: 40,
        empowered: false,
        hitCount: 2,
      },
      {
        type: 'slag_mine_detonate',
        tick: 5,
        deployableId: 2,
        x: Number.NaN,
        y: 300,
        radiusPx: 80,
        damage: 75,
        empowered: true,
        hitCount: 4,
      },
    ]);
    expect(detSpy).toHaveBeenCalledTimes(1);
    expect(detSpy).toHaveBeenLastCalledWith(true);
    expect(panSpy).toHaveBeenCalledWith(60);

    // Case B: non-empowered finite x=60 followed by empowered finite x=480 -> empowered finite x=480 wins
    panSpy.mockClear();
    detSpy.mockClear();
    ctx.currentTime = 3.0;
    engine.consumeSimEvents([
      {
        type: 'slag_mine_detonate',
        tick: 6,
        deployableId: 3,
        x: 60,
        y: 300,
        radiusPx: 64,
        damage: 40,
        empowered: false,
        hitCount: 1,
      },
      {
        type: 'slag_mine_detonate',
        tick: 6,
        deployableId: 4,
        x: 480,
        y: 300,
        radiusPx: 80,
        damage: 75,
        empowered: true,
        hitCount: 3,
      },
    ]);
    expect(detSpy).toHaveBeenCalledTimes(1);
    expect(detSpy).toHaveBeenLastCalledWith(true);
    expect(panSpy).toHaveBeenCalledWith(480);
    engine.dispose();
  });

  it('[Merge Audit P2 #4] playMultiKillSweep & playBunkerCriticalAlert stamp outer slotNowMs even when renderVoice re-enters prepareVoiceSlot', () => {
    // Part A: playMultiKillSweep(3 & 7, hasWarder=true) stamps kill:warder with outer slotNowMs (WARDER_COLLAPSE_THROTTLE_MS = 75ms)
    for (const count of [3, 7] as const) {
      const { ctx, engine } = createHarness(8);
      ctx.currentTime = 2.0;
      let reentered = false;
      ctx.onOscCreated = () => {
        if (reentered) return;
        reentered = true;
        // Re-entrantly advance clock by 40ms and overwrite preparedSlotScratch.nowMs -> 2040
        ctx.currentTime = 2.04;
        engine.playHit({ hardness: 0.4, damage: 12, isCrit: false, armorMitigated: false });
      };
      expect(engine.playMultiKillSweep(count, false, true)).toBe(true);
      ctx.onOscCreated = undefined;

      // At t=2.090 (90ms > 75ms after outer 2.000, but 50ms < 75ms after inner 2.040):
      // Must succeed if kill:warder stamped outer slotNowMs=2000; would throttle if clobbered to 2040!
      ctx.currentTime = 2.09;
      expect(engine.playWarderBarrierCollapse(), `count=${count} warder cooldown uses outer slotNowMs`).toBe(true);
      engine.dispose();
    }

    // Part B: playBunkerCriticalAlert (throttle = 1400ms)
    {
      const { ctx, engine } = createHarness(8);
      ctx.currentTime = 2.0;
      let reentered = false;
      ctx.onOscCreated = () => {
        if (reentered) return;
        reentered = true;
        // Re-entrantly advance clock by 500ms and overwrite preparedSlotScratch.nowMs -> 2500
        ctx.currentTime = 2.5;
        engine.playHit({ hardness: 0.4, damage: 12, isCrit: false, armorMitigated: false });
      };
      expect(engine.playBunkerCriticalAlert(0.1)).toBe(true);
      ctx.onOscCreated = undefined;

      // At t=3.45 (1450ms after outer 2.000, only 950ms after inner 2.500):
      // Must succeed if outer slotNowMs=2000 was captured, would throttle if clobbered to 2500!
      ctx.currentTime = 3.45;
      expect(engine.playBunkerCriticalAlert(0.1)).toBe(true);
      engine.dispose();
    }
  });

  it('[Merge Audit P2 #5] re-entrant preemption of the same active voice increments preemptCount once, not twice', () => {
    const { ctx, engine } = createHarness(1);
    ctx.currentTime = 2.0;
    expect(engine.playFire('ashrain', 0.2)).toBe(true);
    expect(engine.getTelemetry().activeVoices).toBe(1);
    expect(engine.getTelemetry().preemptCount).toBe(0);

    // Hook the active Priority-1 voice's gain node so its fade-out cancelScheduledValues re-entrantly triggers Priority-4 preemption
    const victimGain = ctx.gains[ctx.gains.length - 1]!;
    const origCancel = victimGain.gain.cancelScheduledValues.bind(victimGain.gain);
    let reentered = false;
    victimGain.gain.cancelScheduledValues = (t: number) => {
      origCancel(t);
      if (reentered) return;
      reentered = true;
      // Inner Priority-4 voice preempts the SAME Priority-1 victim first
      expect(engine.playBossSpawn('ironspine_horn')).toBe(true);
    };

    // Outer Priority-3 voice initiates preemption on the same victim
    ctx.currentTime = 2.05;
    const outerPlayed = engine.playEnemyShieldBreak(true);
    expect(outerPlayed).toBe(false);
    expect(engine.getTelemetry().preemptCount).toBe(1);
    expect(engine.getTelemetry().activeVoices).toBe(1);
    engine.dispose();
  });

  it('[Red-Team Finding #5] cycles Endless Boss T25+ audio profiles and approaching boss_warning music roots across all 4 Tidebringers', () => {
    // T1..T20 preserve exact legacy thresholds
    expect(resolveBossAudioProfile(5)).toBe('ironspine_horn');
    expect(resolveBossAudioProfile(10)).toBe('molten_siren');
    expect(resolveBossAudioProfile(15)).toBe('abyss_drone');
    expect(resolveBossAudioProfile(20)).toBe('finale_brass_choir');

    // Endless Boss T25+ cycle deterministically matching src/sim/tide.ts resolveTidebringerForTide:
    // T25 -> Ironspine, T30 -> Veilcaster, T35 -> Breachfang, T40 -> Ashencrown, T45 -> Ironspine
    expect(resolveBossAudioProfile(25)).toBe('ironspine_horn');
    expect(resolveBossAudioProfile(30)).toBe('molten_siren');
    expect(resolveBossAudioProfile(35)).toBe('abyss_drone');
    expect(resolveBossAudioProfile(40)).toBe('finale_brass_choir');
    expect(resolveBossAudioProfile(45)).toBe('ironspine_horn');
    expect(resolveBossAudioProfile(50)).toBe('molten_siren');
    expect(resolveBossAudioProfile(55)).toBe('abyss_drone');
    expect(resolveBossAudioProfile(60)).toBe('finale_brass_choir');

    // ProceduralSoundEngine.updateMusic() in boss_warning mode with activeBossId=null cycles root frequencies for T25..T40
    const expectedRoots: readonly { readonly tide: number; readonly rootHz: number }[] = [
      { tide: 25, rootHz: 55.0 },
      { tide: 30, rootHz: 73.4 },
      { tide: 35, rootHz: 46.25 },
      { tide: 40, rootHz: 36.7 },
    ];
    for (const tc of expectedRoots) {
      const { ctx, engine } = createHarness(8);
      ctx.currentTime = 1.0;
      const oscBefore = ctx.oscs.length;
      engine.updateMusic(
        {
          phase: 'combat',
          tide: tc.tide,
          armoryOpen: false,
          showcaseOpen: false,
          bossWarningActive: true,
          bossWarningProgress: 0.4,
          activeBossId: null,
          activeBossForm: 1,
          activeBossHpRatio: 1,
          combatIntensity: 0.5,
          turretOverheated: false,
          turretInRedline: false,
          bunkerCritical: false,
          climaxOutroAct: 'idle',
          tabHidden: false,
        },
        1.0,
      );
      const sawOscs = ctx.oscs.slice(oscBefore).filter((o) => o.type === 'sawtooth');
      expect(sawOscs.length, `tide=${tc.tide} spawned warning pulse`).toBeGreaterThan(0);
      expect(sawOscs[0]!.frequency.value, `tide=${tc.tide} approaching boss rootHz`).toBeCloseTo(
        tc.rootHz,
        1,
      );
      engine.dispose();
    }
  });
});
