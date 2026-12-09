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

  constructor(initial: number) {
    this.value = initial;
    this.lastVal = initial;
  }

  setValueAtTime(v: number, t: number): void {
    this.value = v;
    this.lastVal = v;
    this.ops.push({ op: 'set', value: v, time: t });
  }

  linearRampToValueAtTime(v: number, t: number): void {
    this.value = v;
    this.lastVal = v;
    this.ops.push({ op: 'lin', value: v, time: t });
  }

  exponentialRampToValueAtTime(v: number, t: number): void {
    if (!Number.isFinite(v) || v <= 0 || !Number.isFinite(this.lastVal) || this.lastVal <= 0) {
      throw new RangeError(`Invalid exponentialRamp (${this.lastVal} -> ${v} @ ${t})`);
    }
    this.value = v;
    this.lastVal = v;
    this.ops.push({ op: 'exp', value: v, time: t });
  }

  cancelScheduledValues(t: number): void {
    this.ops.push({ op: 'cancel', value: 0, time: t });
  }
}

class AuditNode implements AudioNodeLike {
  disconnectCount = 0;

  connect(dest: AudioNodeLike): AudioNodeLike {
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
  stopCalls = 0;
  throwOnStart = false;
  throwOnStop = false;

  start(): void {
    if (this.throwOnStart) {
      throw new Error('Injected osc start error');
    }
  }

  stop(): void {
    this.stopCalls += 1;
    if (this.throwOnStop) {
      throw new Error('Injected osc stop error');
    }
  }
}

class AuditBufSrc extends AuditNode implements AudioBufferSourceNodeLike {
  buffer: AudioBufferLike | null = null;
  loop = false;
  onended: (() => unknown) | null = null;
  stopCalls = 0;
  throwOnStart = false;
  throwOnStop = false;

  start(): void {
    if (this.throwOnStart) {
      throw new Error('Injected buf start error');
    }
  }

  stop(): void {
    this.stopCalls += 1;
    if (this.throwOnStop) {
      throw new Error('Injected buf stop error');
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
    return n;
  }

  createBiquadFilter(): AuditFilter {
    const n = new AuditFilter();
    this.filters.push(n);
    this.allVoiceNodes.push(n);
    return n;
  }

  createBuffer(_ch: number, len: number, sr: number): AuditBuffer {
    return new AuditBuffer(len, sr);
  }

  createBufferSource(): AuditBufSrc {
    const n = new AuditBufSrc();
    this.bufs.push(n);
    this.allVoiceNodes.push(n);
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
});
