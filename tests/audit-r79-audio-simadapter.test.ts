import { describe, expect, it, vi } from 'vitest';
import {
  ProceduralSoundEngine,
  type BossAbilityEventLike,
  type SoundEngineEvent,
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
import {
  adaptSimEventsToRenderEvents,
  createSimPresentationAdapter,
} from '../src/render/simAdapter.ts';
import { createSimState } from '../src/sim/engine.ts';
import type { Asher, AsherArchetype, SimEvent, SimState } from '../src/sim/types.ts';

// ---------------------------------------------------------------------------
// Minimal AudioContext Capture Harness
// ---------------------------------------------------------------------------

interface ParamOp {
  readonly kind: 'set' | 'linear' | 'exp' | 'cancel';
  readonly value: number;
  readonly time: number;
}

class CaptureAudioParam implements AudioParamLike {
  public value = 0;
  public readonly ops: ParamOp[] = [];
  public setValueAtTime(value: number, startTime: number): this {
    this.value = value;
    this.ops.push({ kind: 'set', value, time: startTime });
    return this;
  }
  public linearRampToValueAtTime(value: number, endTime: number): this {
    this.value = value;
    this.ops.push({ kind: 'linear', value, time: endTime });
    return this;
  }
  public exponentialRampToValueAtTime(value: number, endTime: number): this {
    this.value = value;
    this.ops.push({ kind: 'exp', value, time: endTime });
    return this;
  }
  public cancelScheduledValues(cancelTime: number): this {
    this.ops.push({ kind: 'cancel', value: 0, time: cancelTime });
    return this;
  }
}

class CaptureNode implements AudioNodeLike {
  public connect(dest: AudioNodeLike): AudioNodeLike {
    return dest;
  }
  public disconnect(): void {}
}

class CaptureGainNode extends CaptureNode implements GainNodeLike {
  public readonly gain = new CaptureAudioParam();
}

class CaptureBiquadFilterNode extends CaptureNode implements BiquadFilterNodeLike {
  public type: BiquadFilterType = 'lowpass';
  public readonly frequency = new CaptureAudioParam();
  public readonly Q = new CaptureAudioParam();
}

class CaptureOscillatorNode extends CaptureNode implements OscillatorNodeLike {
  public type: OscillatorType = 'sine';
  public readonly frequency = new CaptureAudioParam();
  public onended: AudioEndedHandler | null = null;
  public start(): void {}
  public stop(): void {}
}

class CaptureBuffer implements AudioBufferLike {
  public readonly length: number;
  public readonly sampleRate: number;
  private readonly channels: Float32Array[];
  public constructor(channelCount: number, length: number, sampleRate: number) {
    this.length = length;
    this.sampleRate = sampleRate;
    this.channels = Array.from({ length: channelCount }, () => new Float32Array(length));
  }
  public getChannelData(channel: number): Float32Array {
    return this.channels[channel] ?? new Float32Array(this.length);
  }
}

class CaptureBufferSourceNode extends CaptureNode implements AudioBufferSourceNodeLike {
  public buffer: AudioBufferLike | null = null;
  public loop = false;
  public onended: AudioEndedHandler | null = null;
  public start(): void {}
  public stop(): void {}
}

class CaptureCompressorNode extends CaptureNode implements DynamicsCompressorNodeLike {
  public readonly threshold = new CaptureAudioParam();
  public readonly knee = new CaptureAudioParam();
  public readonly ratio = new CaptureAudioParam();
  public readonly attack = new CaptureAudioParam();
  public readonly release = new CaptureAudioParam();
}

class CaptureAudioContext implements AudioContextLike {
  public state: AudioContextStateLike = 'running';
  public currentTime = 1.0;
  public readonly sampleRate = 48000;
  public readonly destination: AudioNodeLike = new CaptureNode();
  public readonly oscs: CaptureOscillatorNode[] = [];
  public readonly bufs: CaptureBufferSourceNode[] = [];
  public resume(): Promise<void> {
    this.state = 'running';
    return Promise.resolve();
  }
  public close(): Promise<void> {
    this.state = 'closed';
    return Promise.resolve();
  }
  public createOscillator(): CaptureOscillatorNode {
    const o = new CaptureOscillatorNode();
    this.oscs.push(o);
    return o;
  }
  public createGain(): CaptureGainNode {
    return new CaptureGainNode();
  }
  public createBiquadFilter(): CaptureBiquadFilterNode {
    return new CaptureBiquadFilterNode();
  }
  public createBuffer(ch: number, len: number, sr: number): CaptureBuffer {
    return new CaptureBuffer(ch, len, sr);
  }
  public createBufferSource(): CaptureBufferSourceNode {
    const b = new CaptureBufferSourceNode();
    this.bufs.push(b);
    return b;
  }
  public createDynamicsCompressor(): CaptureCompressorNode {
    return new CaptureCompressorNode();
  }
}

function createAudioHarness(seed: number): {
  readonly ctx: CaptureAudioContext;
  readonly engine: ProceduralSoundEngine;
} {
  const ctx = new CaptureAudioContext();
  const engine = new ProceduralSoundEngine({
    seed,
    contextFactory: () => ctx,
  });
  engine.unlock();
  return { ctx, engine };
}

function makeHeatFlareEvent(
  phase: 'telegraph' | 'trigger',
  extra: {
    readonly targetId?: number;
    readonly value?: number | undefined;
    readonly hasValue?: boolean;
    readonly counterplayBreak?: boolean | undefined;
  } = {},
): BossAbilityEventLike {
  const base: BossAbilityEventLike = {
    type: 'boss_ability',
    tick: 120,
    targetId: extra.targetId ?? 901,
    kind: 'tidebringer-ironspine',
    abilityKind: 'heat_flare',
    phase,
    x: 270,
    y: 260,
    ...(extra.hasValue === false ? {} : { value: extra.value }),
    ...(extra.counterplayBreak !== undefined ? { counterplayBreak: extra.counterplayBreak } : {}),
  };
  return base;
}

// ---------------------------------------------------------------------------
// SimAdapter Fixtures
// ---------------------------------------------------------------------------

function makeAsher(
  id: number,
  archetype: AsherArchetype,
  extra: Partial<Asher> = {},
): Asher {
  return {
    id,
    kind: `unit-${id}`,
    name: `unit-${id}`,
    archetype,
    x: 200,
    y: 260,
    vx: 0,
    vy: 40,
    radius: 16,
    hp: 80,
    maxHp: 80,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0.2,
    speed: 40,
    contactDamage: 8,
    reward: 10,
    isBoss: false,
    formIndex: 0,
    hitFlashMs: 0,
    ...extra,
  };
}

function makeStateAtTick(tick: number, ashers: Asher[]): SimState {
  const sim = createSimState(20267901, { enableUpgrades: false });
  sim.tick = tick;
  sim.ashers = ashers;
  sim.turret.x = 270;
  sim.turret.y = 860;
  sim.turret.heat = 74;
  sim.turret.spec = { ...sim.turret.spec, maxHeat: 100 };
  sim.tide = 5;
  sim.totalTides = 20;
  return sim;
}

describe('[R79-F1 · P1] soundEngine heat_flare counterplayBreak fail-closed value guard', () => {
  it('routes heat_flare counterplayBreak === true with positive, negative, or non-finite value (12, 0.001, +Infinity, -12, NaN, -Infinity) to playBossAbility instead of playBossHeatFlareDeflect / playHeatVent', () => {
    const rejectedValues: readonly number[] = [
      12,
      0.001,
      Number.POSITIVE_INFINITY,
      -12,
      Number.NaN,
      Number.NEGATIVE_INFINITY,
    ];
    for (const val of rejectedValues) {
      const { ctx, engine } = createAudioHarness(0x79f101);
      try {
        const deflectSpy = vi.spyOn(engine, 'playBossHeatFlareDeflect');
        const ventSpy = vi.spyOn(engine, 'playHeatVent');
        const bossSpy = vi.spyOn(engine, 'playBossAbility');
        const ev = makeHeatFlareEvent('trigger', { counterplayBreak: true, value: val });

        engine.consumeSimEvents([ev]);

        expect(
          bossSpy,
          `heat_flare counterplayBreak=true value=${String(val)} must call playBossAbility`,
        ).toHaveBeenCalledTimes(1);
        expect(bossSpy).toHaveBeenCalledWith('heat_flare', 'trigger', val);
        expect(
          deflectSpy,
          `heat_flare counterplayBreak=true value=${String(val)} must NOT call playBossHeatFlareDeflect`,
        ).toHaveBeenCalledTimes(0);
        expect(
          ventSpy,
          `heat_flare counterplayBreak=true value=${String(val)} must NOT call playHeatVent`,
        ).toHaveBeenCalledTimes(0);
        // Punitive heat_flare trigger synthesizes a sawtooth blast starting at 420Hz
        expect(ctx.oscs).toHaveLength(1);
        expect(ctx.oscs[0]!.type).toBe('sawtooth');
        expect(ctx.oscs[0]!.frequency.ops[0]?.value).toBeCloseTo(420, 1);
      } finally {
        engine.dispose();
      }
    }
  });

  it('preserves playBossHeatFlareDeflect() routing and playBossAbility suppression for counterplayBreak === true ONLY with value 0, -0, undefined, or omitted', () => {
    const ventCases: ReadonlyArray<{
      readonly label: string;
      readonly ev: BossAbilityEventLike;
    }> = [
      { label: 'value=0', ev: makeHeatFlareEvent('trigger', { counterplayBreak: true, value: 0 }) },
      { label: 'value=-0', ev: makeHeatFlareEvent('trigger', { counterplayBreak: true, value: -0 }) },
      {
        label: 'value=undefined',
        ev: makeHeatFlareEvent('trigger', { counterplayBreak: true, value: undefined }),
      },
      {
        label: 'value omitted',
        ev: makeHeatFlareEvent('trigger', { counterplayBreak: true, hasValue: false }),
      },
    ];

    for (const tc of ventCases) {
      const { ctx, engine } = createAudioHarness(0x79f102);
      try {
        const deflectSpy = vi.spyOn(engine, 'playBossHeatFlareDeflect');
        const ventSpy = vi.spyOn(engine, 'playHeatVent');
        const bossSpy = vi.spyOn(engine, 'playBossAbility');

        engine.consumeSimEvents([tc.ev]);

        expect(deflectSpy, `${tc.label}: must call playBossHeatFlareDeflect()`).toHaveBeenCalledTimes(1);
        expect(deflectSpy).toHaveBeenCalledWith();
        expect(ventSpy, `${tc.label}: must not share playHeatVent`).toHaveBeenCalledTimes(0);
        expect(bossSpy, `${tc.label}: must suppress playBossAbility`).toHaveBeenCalledTimes(0);
        // Counterplay deflect synthesizes dedicated triangle valve snap + dual ascending confirmation chimes
        expect(ctx.oscs).toHaveLength(3);
        expect(ctx.oscs[0]!.type).toBe('triangle');
        expect(ctx.oscs.some((o) => o.type === 'sawtooth')).toBe(false);
      } finally {
        engine.dispose();
      }
    }
  });

  it('handles mixed same-batch vent (value=0) + punitive positive-value (12 / +Infinity) heat_flare events independently', () => {
    for (const punitiveVal of [12, Number.POSITIVE_INFINITY] as const) {
      const { ctx, engine } = createAudioHarness(0x79f103);
      try {
        const deflectSpy = vi.spyOn(engine, 'playBossHeatFlareDeflect');
        const bossSpy = vi.spyOn(engine, 'playBossAbility');
        const batch: readonly SoundEngineEvent[] = [
          makeHeatFlareEvent('trigger', { targetId: 1, counterplayBreak: true, value: 0 }),
          makeHeatFlareEvent('trigger', {
            targetId: 2,
            counterplayBreak: true,
            value: punitiveVal,
          }),
        ];

        engine.consumeSimEvents(batch);

        expect(deflectSpy).toHaveBeenCalledTimes(1);
        expect(deflectSpy).toHaveBeenCalledWith();
        expect(bossSpy).toHaveBeenCalledTimes(1);
        expect(bossSpy).toHaveBeenCalledWith('heat_flare', 'trigger', punitiveVal);
        expect(ctx.oscs.map((o) => o.type).sort()).toEqual(['sawtooth', 'sine', 'sine', 'triangle']);
      } finally {
        engine.dispose();
      }
    }
  });

  it('keeps telegraph phase and counterplayBreak=false/omitted at value=0 routed to playBossAbility', () => {
    const nonVentCases: readonly BossAbilityEventLike[] = [
      makeHeatFlareEvent('telegraph', { counterplayBreak: true, value: 0 }),
      makeHeatFlareEvent('trigger', { counterplayBreak: false, value: 0 }),
      makeHeatFlareEvent('trigger', { value: 0 }),
    ];

    for (const ev of nonVentCases) {
      const { engine } = createAudioHarness(0x79f104);
      try {
        const deflectSpy = vi.spyOn(engine, 'playBossHeatFlareDeflect');
        const ventSpy = vi.spyOn(engine, 'playHeatVent');
        const bossSpy = vi.spyOn(engine, 'playBossAbility');

        engine.consumeSimEvents([ev]);

        expect(deflectSpy).toHaveBeenCalledTimes(0);
        expect(ventSpy).toHaveBeenCalledTimes(0);
        expect(bossSpy).toHaveBeenCalledTimes(1);
        expect(bossSpy).toHaveBeenCalledWith('heat_flare', ev.phase, 0);
      } finally {
        engine.dispose();
      }
    }
  });
});

describe('[R76-F5 · P2] createSimPresentationAdapter().toRenderEvents pooling & zero-leak parity', () => {
  it('reuses output array and per-shape event slots across steady-state frames with zero stale optional field leakage across diverse batches', () => {
    const adapter = createSimPresentationAdapter();

    // Frame 1: Rich batch exercising ALL 12 renderable event kinds + optional-field shapes + expansion/chain events
    const state1 = makeStateAtTick(10, [
      makeAsher(101, 'armored', { x: 240, y: 310, radius: 22 }),
      makeAsher(102, 'sprinter', { x: 300, y: 280, radius: 15 }),
    ]);
    const batch1: readonly SimEvent[] = [
      {
        type: 'fire',
        tick: 10,
        weaponId: 'ashrain',
        muzzleX: 270,
        muzzleY: 820,
        angle: -Math.PI / 2,
        heatRatio: 0.82,
        inRedline: true,
      },
      {
        type: 'hit',
        tick: 10,
        targetId: 101,
        x: 242,
        y: 312,
        damage: 45,
        isCrit: true,
        shieldDamage: 15,
        hpDamage: 30,
        armorMitigated: 4,
        hardness: 0.6,
        piercedCount: 1,
        angle: -1.4,
        flashMs: 64,
      },
      {
        type: 'kill',
        tick: 10,
        targetId: 102,
        kind: 'custom-tag',
        x: 300,
        y: 280,
        radius: 15,
        angle: -1.5,
        overkillDamage: 8,
        isCrit: false,
        isBoss: false,
        isSplit: false,
        reward: 12,
      },
      {
        type: 'boss_ability',
        tick: 10,
        targetId: 500,
        kind: 'tidebringer-veilcaster',
        abilityKind: 'shield_tether',
        phase: 'trigger',
        x: 270,
        y: 220,
        value: 0,
        backfireShieldDamage: 140,
        counterplayBreak: true,
      },
      {
        type: 'turret_hit',
        tick: 10,
        targetId: 101,
        damage: 14,
        remainingHp: 86,
        sourceX: 240,
        sourceY: 810,
      },
      {
        type: 'overheat',
        tick: 10,
        entered: true,
      },
      {
        type: 'throttle_change',
        tick: 10,
        tier: 3,
        prevTier: 2,
      },
      {
        type: 'tide_start',
        tick: 10,
        tide: 5,
        totalTides: 20,
        isBossTide: true,
      },
      {
        type: 'tide_clear',
        tick: 10,
        tide: 4,
      },
      {
        type: 'boss_warning',
        tick: 10,
        tide: 5,
        name: '铁脊执潮者',
        leadTicks: 90,
        corridorCenterX: 270,
        corridorHalfWidth: 110,
      },
      {
        type: 'boss_spawn',
        tick: 10,
        bossId: 500,
        name: '铁脊执潮者',
        formIndex: 1,
        x: 270,
        y: 120,
      },
      {
        type: 'boss_phase_change',
        tick: 10,
        targetId: 500,
        kind: 'tidebringer-ironspine',
        name: '铁脊执潮者',
        fromForm: 1,
        toForm: 2,
        phaseName: '裂脊召潮',
        shieldGranted: 220,
      },
      // Non-renderable chain & expansion events mixed into active combat batch
      {
        type: 'arc_chain',
        tick: 10,
        fromX: 240,
        fromY: 310,
        toX: 300,
        toY: 280,
        damage: 22,
        viaPylon: true,
        arcSource: 'pylon',
      },
      {
        type: 'overkill_blast',
        tick: 10,
        x: 300,
        y: 280,
        radiusPx: 92,
        damage: 35,
        hitCount: 3,
      },
      {
        type: 'slag_contagion',
        tick: 10,
        x: 300,
        y: 280,
        radiusPx: 84,
        damage: 18,
        targetCount: 2,
        chainDepth: 1,
      },
      {
        type: 'capacitor_strike',
        tick: 10,
        x: 270,
        y: 260,
        radiusPx: 75,
        damage: 40,
        hopCount: 2,
        stunnedCount: 1,
      },
    ];

    const out1 = adapter.toRenderEvents(batch1, state1);
    expect(out1).toHaveLength(12);
    const frame1Slots = out1.slice();

    expect(out1[0]).toEqual({
      type: 'fire',
      weaponId: 'autocannon',
      x: 270,
      y: 820,
      angle: -Math.PI / 2,
      inRedline: true,
    });
    expect(out1[1]).toEqual({
      type: 'hit',
      targetId: '101',
      x: 242,
      y: 312,
      damage: 45,
      isCrit: true,
      shieldDamage: 15,
      hpDamage: 30,
      armorMitigated: true,
      hardness: 0.6,
      piercedCount: 1,
      angle: -1.4,
      entityX: 240,
      entityY: 310,
      entityRadius: 22,
    });
    expect(out1[2]).toEqual({
      type: 'kill',
      targetId: '102',
      kind: 'rusher',
      x: 300,
      y: 280,
      radius: 15,
      angle: -1.5,
      overkillDamage: 8,
      isBoss: false,
      isSplit: false,
    });
    expect(out1[3]).toEqual({
      type: 'boss_ability',
      targetId: '500',
      kind: 'tidebringer-veilcaster',
      abilityKind: 'shield_tether',
      phase: 'trigger',
      x: 270,
      y: 220,
      value: 0,
      backfireShieldDamage: 140,
      counterplayBreak: true,
    });

    // Frame 2: Smaller batch where optional fields are ABSENT or partial -> ZERO leakage and SAME output array!
    const state2 = makeStateAtTick(11, []);
    const batch2: readonly SimEvent[] = [
      {
        type: 'fire',
        tick: 11,
        weaponId: 'ridgebreaker',
        muzzleX: 265,
        muzzleY: 824,
        angle: -1.6,
        heatRatio: 0.25,
        inRedline: false,
      },
      {
        type: 'hit',
        tick: 11,
        targetId: 999,
        x: 310,
        y: 350,
        damage: 19,
        isCrit: false,
        shieldDamage: 0,
        hpDamage: 19,
        armorMitigated: 0,
        hardness: 0.1,
        piercedCount: 0,
        angle: -1.5,
        flashMs: 50,
      },
      {
        type: 'boss_ability',
        tick: 11,
        targetId: 501,
        kind: 'tidebringer-ironspine',
        abilityKind: 'heat_flare',
        phase: 'telegraph',
        x: 280,
        y: 200,
        value: 16,
      },
      {
        type: 'boss_ability',
        tick: 11,
        targetId: 502,
        kind: 'tidebringer-ashencrown',
        abilityKind: 'charge_interrupt',
        phase: 'trigger',
        x: 290,
        y: 210,
        value: 150,
        backfireShieldDamage: 0,
      },
      {
        type: 'boss_ability',
        tick: 11,
        targetId: 503,
        kind: 'tidebringer-veilcaster',
        abilityKind: 'shield_tether',
        phase: 'trigger',
        x: 260,
        y: 230,
        value: 0,
        counterplayBreak: false,
      },
      {
        type: 'overheat_blast',
        tick: 11,
        x: 270,
        y: 830,
        radius: 130,
        hitCount: 4,
      },
    ];

    const out2 = adapter.toRenderEvents(batch2, state2);
    expect(out2, 'steady-state toRenderEvents must reuse the exact output array').toBe(out1);
    expect(out2, 'shorter frame must truncate stale trailing elements cleanly').toHaveLength(6);

    expect(out2[0]).toEqual({
      type: 'fire',
      weaponId: 'heavy_cannon',
      x: 265,
      y: 824,
      angle: -1.6,
    });
    expect('inRedline' in out2[0]!).toBe(false);

    expect(out2[1]).toEqual({
      type: 'hit',
      targetId: '999',
      x: 310,
      y: 350,
      damage: 19,
      isCrit: false,
      shieldDamage: 0,
      hpDamage: 19,
      armorMitigated: false,
      hardness: 0.1,
      piercedCount: 0,
      angle: -1.5,
    });
    expect('entityX' in out2[1]!).toBe(false);
    expect('entityY' in out2[1]!).toBe(false);
    expect('entityRadius' in out2[1]!).toBe(false);

    expect(out2[2]).toEqual({
      type: 'boss_ability',
      targetId: '501',
      kind: 'tidebringer-ironspine',
      abilityKind: 'heat_flare',
      phase: 'telegraph',
      x: 280,
      y: 200,
      value: 16,
    });
    expect('backfireShieldDamage' in out2[2]!).toBe(false);
    expect('counterplayBreak' in out2[2]!).toBe(false);

    expect(out2[3]).toEqual({
      type: 'boss_ability',
      targetId: '502',
      kind: 'tidebringer-ashencrown',
      abilityKind: 'charge_interrupt',
      phase: 'trigger',
      x: 290,
      y: 210,
      value: 150,
      backfireShieldDamage: 0,
    });
    expect('backfireShieldDamage' in out2[3]!).toBe(true);
    expect('counterplayBreak' in out2[3]!).toBe(false);

    expect(out2[4]).toEqual({
      type: 'boss_ability',
      targetId: '503',
      kind: 'tidebringer-veilcaster',
      abilityKind: 'shield_tether',
      phase: 'trigger',
      x: 260,
      y: 230,
      value: 0,
      counterplayBreak: false,
    });
    expect('backfireShieldDamage' in out2[4]!).toBe(false);
    expect('counterplayBreak' in out2[4]!).toBe(true);

    // overheat_blast reuses the exact pooled overheat slot from Frame 1 (index 5)
    expect(out2[5]).toBe(frame1Slots[5]);
    expect(out2[5]).toEqual({
      type: 'overheat',
      x: 270,
      y: 830,
      heat: 74,
      maxHeat: 100,
    });
    const frame2OptionalSlots = out2.slice(0, 5);

    // Frame 3: Re-emit all 12 Frame 1 shapes with completely NEW values -> exact pooled slot object reuse!
    const state3 = makeStateAtTick(12, [
      makeAsher(201, 'spitter', { x: 180, y: 290, radius: 17 }),
      makeAsher(202, 'splitter', { x: 340, y: 250, radius: 19 }),
    ]);
    state3.turret.heat = 98;
    state3.tide = 10;
    const batch3: readonly SimEvent[] = [
      {
        type: 'fire',
        tick: 12,
        weaponId: 'ashlance',
        muzzleX: 272,
        muzzleY: 818,
        angle: -1.45,
        heatRatio: 0.91,
        inRedline: true,
      },
      {
        type: 'hit',
        tick: 12,
        targetId: 201,
        x: 182,
        y: 292,
        damage: 88,
        isCrit: false,
        shieldDamage: 0,
        hpDamage: 88,
        armorMitigated: 0,
        hardness: 0.25,
        piercedCount: 3,
        angle: -1.3,
        flashMs: 42,
      },
      {
        type: 'kill',
        tick: 12,
        targetId: 202,
        kind: 'other-tag',
        x: 340,
        y: 250,
        radius: 19,
        angle: -1.2,
        overkillDamage: 16,
        isCrit: true,
        isBoss: false,
        isSplit: true,
        reward: 24,
      },
      {
        type: 'boss_ability',
        tick: 12,
        targetId: 600,
        kind: 'tidebringer-breachfang',
        abilityKind: 'charge_interrupt',
        phase: 'trigger',
        x: 260,
        y: 240,
        value: 200,
        backfireShieldDamage: 75,
        counterplayBreak: false,
      },
      {
        type: 'turret_hit',
        tick: 12,
        targetId: 201,
        damage: 22,
        remainingHp: 64,
        sourceX: 270,
        sourceY: 790,
      },
      {
        type: 'overheat',
        tick: 12,
        entered: true,
      },
      {
        type: 'throttle_change',
        tick: 12,
        tier: 0,
        prevTier: 3,
      },
      {
        type: 'tide_start',
        tick: 12,
        tide: 10,
        totalTides: 20,
        isBossTide: true,
      },
      {
        type: 'tide_clear',
        tick: 12,
        tide: 9,
      },
      {
        type: 'boss_warning',
        tick: 12,
        tide: 10,
        name: '裂穹执潮者',
        leadTicks: 72,
        corridorCenterX: 280,
        corridorHalfWidth: 125,
      },
      {
        type: 'boss_spawn',
        tick: 12,
        bossId: 600,
        name: '裂穹执潮者',
        formIndex: 1,
        x: 280,
        y: 110,
      },
      {
        type: 'boss_phase_change',
        tick: 12,
        targetId: 600,
        kind: 'tidebringer-breachfang',
        name: '裂穹执潮者',
        fromForm: 1,
        toForm: 2,
        phaseName: '炽潮震裂',
        shieldGranted: 310,
      },
    ];

    const out3 = adapter.toRenderEvents(batch3, state3);
    expect(out3).toBe(out1);
    expect(out3).toHaveLength(12);
    for (let i = 0; i < frame1Slots.length; i += 1) {
      expect(out3[i], `slot[${i}] (${out3[i]!.type}) must reuse Frame 1 pooled object`).toBe(
        frame1Slots[i],
      );
    }
    expect(out3[0]).toEqual({
      type: 'fire',
      weaponId: 'pierce_lance',
      x: 272,
      y: 818,
      angle: -1.45,
      inRedline: true,
    });
    expect(out3[1]).toEqual({
      type: 'hit',
      targetId: '201',
      x: 182,
      y: 292,
      damage: 88,
      isCrit: false,
      shieldDamage: 0,
      hpDamage: 88,
      armorMitigated: false,
      hardness: 0.25,
      piercedCount: 3,
      angle: -1.3,
      entityX: 180,
      entityY: 290,
      entityRadius: 17,
    });
    expect(out3[2]).toEqual({
      type: 'kill',
      targetId: '202',
      kind: 'splitter',
      x: 340,
      y: 250,
      radius: 19,
      angle: -1.2,
      overkillDamage: 16,
      isBoss: false,
      isSplit: true,
    });
    expect(out3[3]).toEqual({
      type: 'boss_ability',
      targetId: '600',
      kind: 'tidebringer-breachfang',
      abilityKind: 'charge_interrupt',
      phase: 'trigger',
      x: 260,
      y: 240,
      value: 200,
      backfireShieldDamage: 75,
      counterplayBreak: false,
    });
    expect(out3[5]).toEqual({
      type: 'overheat',
      x: 270,
      y: 860,
      heat: 98,
      maxHeat: 100,
    });
    expect(out3[11]).toEqual({
      type: 'boss_phase_change',
      targetId: '600',
      kind: 'tidebringer-breachfang',
      name: '裂穹执潮者',
      fromForm: 1,
      toForm: 2,
      phaseName: '炽潮震裂',
      shieldGranted: 310,
    });

    // Frame 4: Re-emit Frame 2 optional-field variants -> exact slot reuse for firePlain, hitPlain, bossAbilityPlain/Backfire/Counterplay
    const out4 = adapter.toRenderEvents(batch2, makeStateAtTick(13, []));
    expect(out4).toBe(out1);
    expect(out4).toHaveLength(6);
    for (let i = 0; i < frame2OptionalSlots.length; i += 1) {
      expect(out4[i], `optional slot[${i}] must reuse Frame 2 pooled object`).toBe(
        frame2OptionalSlots[i],
      );
    }

    // Frame 5: Expansion/chain-only non-renderable batch returns shared frozen empty array
    const expansionOnlyBatch: readonly SimEvent[] = [
      {
        type: 'arc_chain',
        tick: 14,
        fromX: 100,
        fromY: 200,
        toX: 200,
        toY: 300,
        damage: 15,
        viaPylon: false,
      },
      {
        type: 'ember_detonate',
        tick: 14,
        x: 250,
        y: 300,
        radiusPx: 64,
        charges: 3,
        damage: 42,
        hitCount: 2,
      },
      {
        type: 'guardrail_bounce',
        tick: 14,
        x: 50,
        y: 420,
        side: 'left',
      },
      {
        type: 'overheat',
        tick: 14,
        entered: false,
      },
    ];
    const out5 = adapter.toRenderEvents(expansionOnlyBatch, makeStateAtTick(14, []));
    expect(out5).toBe(adapter.toRenderEvents([]));
    expect(Object.isFrozen(out5)).toBe(true);
    expect(out5).toHaveLength(0);

    // Multi-instance isolation: independent adapters never share output array or pooled event slots
    const adapterB = createSimPresentationAdapter();
    const outB = adapterB.toRenderEvents(batch2, makeStateAtTick(15, []));
    expect(outB).not.toBe(out1);
    expect(outB[0]).not.toBe(frame2OptionalSlots[0]);

    // reset() keeps steady-state pooling healthy on subsequent runs
    adapter.reset();
    const outAfterReset = adapter.toRenderEvents(batch2, makeStateAtTick(1, []));
    expect(outAfterReset).toBe(out1);
    expect(outAfterReset[0]).toBe(frame2OptionalSlots[0]);
  });

  it('keeps standalone adaptSimEventsToRenderEvents returning independent fresh arrays and event objects across calls', () => {
    const sim = makeStateAtTick(20, [
      makeAsher(301, 'armored', { x: 250, y: 310, radius: 20 }),
    ]);
    const batch: readonly SimEvent[] = [
      {
        type: 'fire',
        tick: 20,
        weaponId: 'mawbore',
        muzzleX: 270,
        muzzleY: 820,
        angle: -Math.PI / 2,
        heatRatio: 0.85,
        inRedline: true,
      },
      {
        type: 'hit',
        tick: 20,
        targetId: 301,
        x: 251,
        y: 311,
        damage: 36,
        isCrit: true,
        shieldDamage: 12,
        hpDamage: 24,
        armorMitigated: 2,
        hardness: 0.5,
        piercedCount: 1,
        angle: -1.5,
        flashMs: 60,
      },
      {
        type: 'boss_ability',
        tick: 20,
        targetId: 700,
        kind: 'tidebringer-veilcaster',
        abilityKind: 'shield_tether',
        phase: 'trigger',
        x: 270,
        y: 220,
        value: 0,
        backfireShieldDamage: 90,
        counterplayBreak: true,
      },
      {
        type: 'turret_hit',
        tick: 20,
        targetId: 301,
        damage: 10,
        remainingHp: 90,
        sourceX: 250,
        sourceY: 810,
      },
      {
        type: 'overheat',
        tick: 20,
        entered: true,
      },
    ];

    const first = adaptSimEventsToRenderEvents(batch, sim);
    const second = adaptSimEventsToRenderEvents(batch, sim);

    expect(first).not.toBe(second);
    expect(first).toEqual(second);
    for (let i = 0; i < first.length; i += 1) {
      expect(first[i], `standalone event[${i}] must be a distinct fresh object`).not.toBe(
        second[i],
      );
    }

    // Empty standalone calls remain distinct fresh arrays
    const empty1 = adaptSimEventsToRenderEvents([], sim);
    const empty2 = adaptSimEventsToRenderEvents([], sim);
    expect(empty1).not.toBe(empty2);
    expect(Object.isFrozen(empty1)).toBe(false);
  });
});
