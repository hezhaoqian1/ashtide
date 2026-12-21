import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import { ProceduralSoundEngine, computeSpatialPan } from '../src/audio/index.ts';
import type { SimEvent } from '../src/sim/types.ts';

class MinimalParam {
  value: number;
  constructor(initial = 0) {
    this.value = initial;
  }
  setValueAtTime(v: number): void {
    this.value = v;
  }
  linearRampToValueAtTime(v: number): void {
    this.value = v;
  }
  exponentialRampToValueAtTime(v: number): void {
    this.value = v;
  }
  cancelScheduledValues(): void {}
}

class MinimalNode {
  connect(): void {}
  disconnect(): void {}
}

class MinimalPanner extends MinimalNode {
  readonly pan = new MinimalParam(0);
}

class MinimalAudioContext {
  state: 'running' | 'suspended' | 'closed' = 'running';
  currentTime = 1.0;
  readonly sampleRate = 48000;
  readonly destination = new MinimalNode();
  readonly panners: MinimalPanner[] = [];
  createGain() {
    return Object.assign(new MinimalNode(), { gain: new MinimalParam(1) });
  }
  createDynamicsCompressor() {
    return Object.assign(new MinimalNode(), {
      threshold: new MinimalParam(-12),
      knee: new MinimalParam(18),
      ratio: new MinimalParam(4),
      attack: new MinimalParam(0.003),
      release: new MinimalParam(0.1),
    });
  }
  createBiquadFilter() {
    return Object.assign(new MinimalNode(), {
      type: 'lowpass',
      frequency: new MinimalParam(1000),
      Q: new MinimalParam(1),
    });
  }
  createStereoPanner() {
    const p = new MinimalPanner();
    this.panners.push(p);
    return p;
  }
  createOscillator() {
    return Object.assign(new MinimalNode(), {
      type: 'sine',
      frequency: new MinimalParam(440),
      onended: null as null | (() => void),
      start() {},
      stop() {},
    });
  }
  createBuffer(_ch: number, len: number, sr: number) {
    const data = new Float32Array(len);
    return {
      sampleRate: sr,
      length: len,
      numberOfChannels: 1,
      getChannelData: () => data,
    };
  }
  createBufferSource() {
    return Object.assign(new MinimalNode(), {
      buffer: null as unknown,
      onended: null as null | (() => void),
      start() {},
      stop() {},
    });
  }
  resume(): Promise<void> {
    this.state = 'running';
    return Promise.resolve();
  }
  close(): Promise<void> {
    this.state = 'closed';
    return Promise.resolve();
  }
}

function createHarness(seed = 0x63001) {
  const ctx = new MinimalAudioContext();
  const engine = new ProceduralSoundEngine({
    contextFactory: () => ctx as unknown as AudioContext,
    seed,
  });
  engine.unlock();
  return { ctx, engine };
}

function all6Perms<T>(a: T, b: T, c: T): ReadonlyArray<readonly [T, T, T]> {
  return [
    [a, b, c],
    [a, c, b],
    [b, a, c],
    [b, c, a],
    [c, a, b],
    [c, b, a],
  ];
}

describe('[Audit R63] Coalescing Hardening Across All Audio Buckets (B1..B4)', () => {
  it('B1 [P2]: coalesceSlot keeps order-independent spatial pan across all 6 permutations of [low@110, mid@450, high@NaN] for all 6 active coalesceSlot events', () => {
    const expectedRightPan = computeSpatialPan(450);

    const batches: ReadonlyArray<{
      readonly label: string;
      readonly events: readonly [SimEvent, SimEvent, SimEvent];
    }> = [
      {
        label: 'resonance_crater',
        events: [
          { type: 'resonance_crater', tick: 10, x: 110, y: 360, radiusPx: 80, damage: 50, hitCount: 2 },
          { type: 'resonance_crater', tick: 10, x: 450, y: 360, radiusPx: 80, damage: 50, hitCount: 5 },
          { type: 'resonance_crater', tick: 10, x: Number.NaN, y: 360, radiusPx: 80, damage: 50, hitCount: 8 },
        ],
      },
      {
        label: 'capacitor_strike',
        events: [
          { type: 'capacitor_strike', tick: 10, x: 110, y: 360, radiusPx: 80, damage: 50, hopCount: 1, stunnedCount: 1 },
          { type: 'capacitor_strike', tick: 10, x: 450, y: 360, radiusPx: 80, damage: 50, hopCount: 4, stunnedCount: 2 },
          { type: 'capacitor_strike', tick: 10, x: Number.NaN, y: 360, radiusPx: 80, damage: 50, hopCount: 6, stunnedCount: 3 },
        ],
      },
      {
        label: 'cinderlet_detonate',
        events: [
          { type: 'cinderlet_detonate', tick: 10, mineId: 1, x: 110, y: 360, radiusPx: 60, damage: 40, hitCount: 1 },
          { type: 'cinderlet_detonate', tick: 10, mineId: 2, x: 450, y: 360, radiusPx: 60, damage: 40, hitCount: 4 },
          { type: 'cinderlet_detonate', tick: 10, mineId: 3, x: Number.NaN, y: 360, radiusPx: 60, damage: 40, hitCount: 6 },
        ],
      },
      {
        label: 'trench_spike',
        events: [
          { type: 'trench_spike', tick: 10, x: 110, y: 360, radiusPx: 60, damage: 40, hitCount: 2 },
          { type: 'trench_spike', tick: 10, x: 450, y: 360, radiusPx: 60, damage: 40, hitCount: 5 },
          { type: 'trench_spike', tick: 10, x: Number.NaN, y: 360, radiusPx: 60, damage: 40, hitCount: 8 },
        ],
      },
      {
        label: 'slag_contagion',
        events: [
          { type: 'slag_contagion', tick: 10, x: 110, y: 360, radiusPx: 80, damage: 40, targetCount: 1, chainDepth: 1 },
          { type: 'slag_contagion', tick: 10, x: 450, y: 360, radiusPx: 80, damage: 40, targetCount: 4, chainDepth: 2 },
          { type: 'slag_contagion', tick: 10, x: Number.NaN, y: 360, radiusPx: 80, damage: 40, targetCount: 6, chainDepth: 3 },
        ],
      },
      {
        label: 'shatter_breach_cone',
        events: [
          { type: 'shatter_breach_cone', tick: 10, targetId: 1, x: 110, y: 360, dirAngle: -1.5, lengthPx: 140, halfAngleRad: 0.4, damage: 50, hitCount: 2 },
          { type: 'shatter_breach_cone', tick: 10, targetId: 2, x: 450, y: 360, dirAngle: -1.5, lengthPx: 140, halfAngleRad: 0.4, damage: 50, hitCount: 6 },
          { type: 'shatter_breach_cone', tick: 10, targetId: 3, x: Number.NaN, y: 360, dirAngle: -1.5, lengthPx: 140, halfAngleRad: 0.4, damage: 50, hitCount: 9 },
        ],
      },
    ];

    for (const b of batches) {
      const perms = all6Perms(b.events[0], b.events[1], b.events[2]);
      for (let p = 0; p < perms.length; p += 1) {
        const { ctx, engine } = createHarness(0x63100 + p);
        engine.consumeSimEvents(perms[p]!);
        expect(ctx.panners.length, `${b.label} perm ${p}: single panned voice`).toBe(1);
        expect(ctx.panners[0]!.pan.value, `${b.label} perm ${p}: mid finite x=450 wins consistently`).toBeCloseTo(
          expectedRightPan,
          6,
        );
        engine.dispose();
      }
    }
  });

  it('B2 [P2]: all 8 single-bucket ranked coalescers preserve finite secondary metric & ranked finite pan x across all 6 permutations when winner has NaN metric & NaN x', () => {
    const expectedRightPan = computeSpatialPan(450);

    // 1. gravity_barricade_blast: gA(h=2, r=100, x=110), gB(h=6, r=200, x=450), gC(h=8, r=NaN, x=NaN)
    {
      const gA: SimEvent = { type: 'gravity_barricade_blast', tick: 10, deployableId: 1, side: -1, x: 110, y: 400, radiusPx: 100, damage: 50, hitCount: 2 };
      const gB: SimEvent = { type: 'gravity_barricade_blast', tick: 10, deployableId: 2, side: 1, x: 450, y: 400, radiusPx: 200, damage: 50, hitCount: 6 };
      const gC: SimEvent = { type: 'gravity_barricade_blast', tick: 10, deployableId: 3, side: 1, x: Number.NaN, y: 400, radiusPx: Number.NaN, damage: 50, hitCount: 8 };
      for (const [idx, perm] of all6Perms(gA, gB, gC).entries()) {
        const { ctx, engine } = createHarness(0x63200 + idx);
        const spy = vi.spyOn(engine, 'playGravityBarricadeBlast');
        engine.consumeSimEvents(perm);
        expect(spy, `gravity perm ${idx}: preserves finite radius=200`).toHaveBeenLastCalledWith(200);
        expect(ctx.panners.length, `gravity perm ${idx}: 1 panner`).toBe(1);
        expect(ctx.panners[0]!.pan.value, `gravity perm ${idx}: ranked x=450 wins`).toBeCloseTo(expectedRightPan, 6);
        engine.dispose();
      }
    }

    // 2. overkill_blast
    {
      const eA: SimEvent = { type: 'overkill_blast', tick: 10, x: 110, y: 400, radiusPx: 70, damage: 50, hitCount: 2 };
      const eB: SimEvent = { type: 'overkill_blast', tick: 10, x: 450, y: 400, radiusPx: 160, damage: 50, hitCount: 5 };
      const eC: SimEvent = { type: 'overkill_blast', tick: 10, x: Number.NaN, y: 400, radiusPx: Number.NaN, damage: 50, hitCount: 7 };
      for (const [idx, perm] of all6Perms(eA, eB, eC).entries()) {
        const { ctx, engine } = createHarness(0x63210 + idx);
        const spy = vi.spyOn(engine, 'playOverkillBlast');
        engine.consumeSimEvents(perm);
        expect(spy, `overkill perm ${idx}: preserves finite radius=160`).toHaveBeenLastCalledWith(160);
        expect(ctx.panners[0]!.pan.value, `overkill perm ${idx}: ranked x=450 wins`).toBeCloseTo(expectedRightPan, 6);
        engine.dispose();
      }
    }

    // 3. quench_cone
    {
      const eA: SimEvent = { type: 'quench_cone', tick: 10, x: 110, y: 400, angle: -1.5, rangePx: 180, halfAngleRad: 0.4, ventedHeat: 15, hitCount: 2 };
      const eB: SimEvent = { type: 'quench_cone', tick: 10, x: 450, y: 400, angle: -1.5, rangePx: 180, halfAngleRad: 0.4, ventedHeat: 45, hitCount: 6 };
      const eC: SimEvent = { type: 'quench_cone', tick: 10, x: Number.NaN, y: 400, angle: -1.5, rangePx: 180, halfAngleRad: 0.4, ventedHeat: Number.NaN, hitCount: 8 };
      for (const [idx, perm] of all6Perms(eA, eB, eC).entries()) {
        const { ctx, engine } = createHarness(0x63220 + idx);
        const spy = vi.spyOn(engine, 'playQuenchCone');
        engine.consumeSimEvents(perm);
        expect(spy, `quench perm ${idx}: preserves finite ventedHeat=45`).toHaveBeenLastCalledWith(45);
        expect(ctx.panners[0]!.pan.value, `quench perm ${idx}: ranked x=450 wins`).toBeCloseTo(expectedRightPan, 6);
        engine.dispose();
      }
    }

    // 4. fuel_air_blast
    {
      const eA: SimEvent = { type: 'fuel_air_blast', tick: 10, x: 110, y: 400, radiusPx: 90, damage: 50, hitCount: 2 };
      const eB: SimEvent = { type: 'fuel_air_blast', tick: 10, x: 450, y: 400, radiusPx: 170, damage: 50, hitCount: 5 };
      const eC: SimEvent = { type: 'fuel_air_blast', tick: 10, x: Number.NaN, y: 400, radiusPx: Number.NaN, damage: 50, hitCount: 7 };
      for (const [idx, perm] of all6Perms(eA, eB, eC).entries()) {
        const { ctx, engine } = createHarness(0x63230 + idx);
        const spy = vi.spyOn(engine, 'playFuelAirBlast');
        engine.consumeSimEvents(perm);
        expect(spy, `fuel_air perm ${idx}: preserves finite radius=170`).toHaveBeenLastCalledWith(170);
        expect(ctx.panners[0]!.pan.value, `fuel_air perm ${idx}: ranked x=450 wins`).toBeCloseTo(expectedRightPan, 6);
        engine.dispose();
      }
    }

    // 5. bulwark_slam
    {
      const eA: SimEvent = { type: 'bulwark_slam', tick: 10, x: 110, y: 400, radiusPx: 90, damage: 50, hitCount: 2 };
      const eB: SimEvent = { type: 'bulwark_slam', tick: 10, x: 450, y: 400, radiusPx: 180, damage: 50, hitCount: 7 };
      const eC: SimEvent = { type: 'bulwark_slam', tick: 10, x: Number.NaN, y: 400, radiusPx: Number.NaN, damage: 50, hitCount: 9 };
      for (const [idx, perm] of all6Perms(eA, eB, eC).entries()) {
        const { ctx, engine } = createHarness(0x63240 + idx);
        const spy = vi.spyOn(engine, 'playBulwarkSlam');
        engine.consumeSimEvents(perm);
        expect(spy, `bulwark perm ${idx}: preserves finite radius=180`).toHaveBeenLastCalledWith(180);
        expect(ctx.panners[0]!.pan.value, `bulwark perm ${idx}: ranked x=450 wins`).toBeCloseTo(expectedRightPan, 6);
        engine.dispose();
      }
    }

    // 6. furnace_blast
    {
      const eA: SimEvent = { type: 'furnace_blast', tick: 10, x: 110, y: 400, radiusPx: 110, damage: 50, stacks: 2, hitCount: 2 };
      const eB: SimEvent = { type: 'furnace_blast', tick: 10, x: 450, y: 400, radiusPx: 110, damage: 50, stacks: 6, hitCount: 6 };
      const eC: SimEvent = { type: 'furnace_blast', tick: 10, x: Number.NaN, y: 400, radiusPx: 110, damage: 50, stacks: Number.NaN, hitCount: 8 };
      for (const [idx, perm] of all6Perms(eA, eB, eC).entries()) {
        const { ctx, engine } = createHarness(0x63250 + idx);
        const spy = vi.spyOn(engine, 'playFurnaceBlast');
        engine.consumeSimEvents(perm);
        expect(spy, `furnace perm ${idx}: preserves finite stacks=6`).toHaveBeenLastCalledWith(6);
        expect(ctx.panners[0]!.pan.value, `furnace perm ${idx}: ranked x=450 wins`).toBeCloseTo(expectedRightPan, 6);
        engine.dispose();
      }
    }

    // 7. mortar_detonate
    {
      const eA: SimEvent = { type: 'mortar_detonate', tick: 10, x: 110, y: 400, radius: 55, damage: 60, burnDurationTicks: 60, hitCount: 1 };
      const eB: SimEvent = { type: 'mortar_detonate', tick: 10, x: 450, y: 400, radius: 95, damage: 60, burnDurationTicks: 60, hitCount: 4 };
      const eC: SimEvent = { type: 'mortar_detonate', tick: 10, x: Number.NaN, y: 400, radius: Number.NaN, damage: 60, burnDurationTicks: 60, hitCount: 6 };
      for (const [idx, perm] of all6Perms(eA, eB, eC).entries()) {
        const { ctx, engine } = createHarness(0x63260 + idx);
        const spy = vi.spyOn(engine, 'playMortarDetonate');
        engine.consumeSimEvents(perm);
        expect(spy, `mortar perm ${idx}: preserves finite radius=95 & hitCount=6`).toHaveBeenLastCalledWith(95, 6);
        expect(ctx.panners[0]!.pan.value, `mortar perm ${idx}: ranked x=450 wins`).toBeCloseTo(expectedRightPan, 6);
        engine.dispose();
      }
    }

    // 8. ember_detonate
    {
      const eA: SimEvent = { type: 'ember_detonate', tick: 10, x: 110, y: 360, radiusPx: 72, charges: 1, damage: 30, hitCount: 2 };
      const eB: SimEvent = { type: 'ember_detonate', tick: 10, x: 450, y: 360, radiusPx: 72, charges: 4, damage: 90, hitCount: 6 };
      const eC: SimEvent = { type: 'ember_detonate', tick: 10, x: Number.NaN, y: 360, radiusPx: 72, charges: Number.NaN, damage: 120, hitCount: 8 };
      for (const [idx, perm] of all6Perms(eA, eB, eC).entries()) {
        const { ctx, engine } = createHarness(0x63270 + idx);
        const spy = vi.spyOn(engine, 'playEmberDetonate');
        engine.consumeSimEvents(perm);
        expect(spy, `ember perm ${idx}: preserves finite charges=4`).toHaveBeenLastCalledWith(4);
        expect(ctx.panners[0]!.pan.value, `ember perm ${idx}: ranked x=450 wins`).toBeCloseTo(expectedRightPan, 6);
        engine.dispose();
      }
    }
  });

  it('B3/A4 [P3]: ScratchPools compacts bh/bv/bx from 15 to 6 active coalesceSlot entries (zero orphaned slots)', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/audio/soundEngine.ts'), 'utf8');
    expect(src).toContain('bh: new Array<number>(6).fill(0)');
    expect(src).not.toContain('new Array<number>(15)');
    expect(src).not.toContain('for (let k = 0; k < 15; k += 1)');
  });

  it('B4 [P3]: filament_spawn multi-event spatial mean resists 0.8e308 x 3 sum overflow while preserving locked [1e308, 1e308] centered behavior', () => {
    // 3 events each with finite midX = 0.8e308 -> naive sum 2.4e308 overflows to Infinity -> must pan +0.65!
    const { ctx, engine } = createHarness(0x63401);
    engine.consumeSimEvents([
      { type: 'filament_spawn', tick: 10, filamentId: 1, x1: 0.8e308, y1: 300, x2: 0.8e308, y2: 340, durationTicks: 120 },
      { type: 'filament_spawn', tick: 10, filamentId: 2, x1: 0.8e308, y1: 300, x2: 0.8e308, y2: 340, durationTicks: 120 },
      { type: 'filament_spawn', tick: 10, filamentId: 3, x1: 0.8e308, y1: 300, x2: 0.8e308, y2: 340, durationTicks: 120 },
    ]);
    expect(ctx.panners.length, '3x 0.8e308 filament_spawn must NOT overflow sum to center').toBe(1);
    expect(ctx.panners[0]!.pan.value).toBeCloseTo(computeSpatialPan(0.8e308), 6);
    engine.dispose();

    // Locked regression check: single [1e308, 1e308] stays centered (0 panners, per audio-m5-batch4-cards.test.ts:1035)
    const locked = createHarness(0x63402);
    locked.engine.consumeSimEvents([
      { type: 'filament_spawn', tick: 11, filamentId: 4, x1: 1e308, y1: 300, x2: 1e308, y2: 340, durationTicks: 120 },
    ]);
    expect(locked.ctx.panners.length, 'locked [1e308, 1e308] filament_spawn remains centered').toBe(0);
    locked.engine.dispose();
  });
});
