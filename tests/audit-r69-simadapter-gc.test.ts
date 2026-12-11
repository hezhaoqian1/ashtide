import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  adaptSimEventsToRenderEvents,
  createSimPresentationAdapter,
} from '../src/render/simAdapter.ts';
import type { EnemyArchetype, RenderSimEvent } from '../src/render/contracts.ts';
import { createSimState } from '../src/sim/engine.ts';
import type {
  Asher,
  AsherArchetype,
  BossAbilityEvent,
  BossAbilityKind,
  BossAbilityPhase,
  SimEvent,
  SimState,
} from '../src/sim/types.ts';

const SIM_ADAPTER_PATH = resolve(process.cwd(), 'src/render/simAdapter.ts');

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
  const sim = createSimState(20266901, { enableUpgrades: false });
  sim.tick = tick;
  sim.ashers = ashers;
  return sim;
}

describe('[R68-NEW-F4] simAdapter zero-GC empty batches, dense Uint8Array kind lookup & zero-spread events', () => {
  it('1. returns shared frozen EMPTY_RENDER_EVENTS from toRenderEvents([]) and non-render-only batches while preserving standalone adaptSimEventsToRenderEvents([]) parity', () => {
    const adapterA = createSimPresentationAdapter();
    const adapterB = createSimPresentationAdapter();

    // Repeated empty batches with no snapshot return identical frozen array (zero fresh [] allocs)
    const empty1 = adapterA.toRenderEvents([]);
    const empty2 = adapterA.toRenderEvents([]);
    const emptyB = adapterB.toRenderEvents([]);
    expect(Array.isArray(empty1)).toBe(true);
    expect(empty1).toHaveLength(0);
    expect(empty1).toEqual([]);
    expect(empty1).toBe(empty2);
    expect(empty1).toBe(emptyB);
    expect(Object.isFrozen(empty1)).toBe(true);
    expect(() => {
      empty1.push({
        type: 'tide_start',
        tide: 1,
        totalTides: 20,
      });
    }).toThrow(TypeError);

    const src = readFileSync(SIM_ADAPTER_PATH, 'utf8');
    expect(src).toContain('EMPTY_RENDER_EVENTS');
    expect(src).toMatch(/EMPTY_RENDER_EVENTS[^=]*=\s*Object\.freeze\(\[\]\)/);

    // Empty batches with advancing & same-tick snapshots also return shared EMPTY_RENDER_EVENTS
    const s10 = makeStateAtTick(10, [makeAsher(7, 'sprinter', { x: 310, y: 240, radius: 19 })]);
    const emptyWithSnap1 = adapterA.toRenderEvents([], s10);
    const emptyWithSnap2 = adapterA.toRenderEvents([], s10);
    expect(emptyWithSnap1).toBe(empty1);
    expect(emptyWithSnap2).toBe(empty1);

    // Non-renderable-only event batches (overheat exit, upgrade_offered, run_end) also avoid array allocation
    const nonRenderBatch: readonly SimEvent[] = [
      { type: 'overheat', tick: 11, entered: false },
      {
        type: 'upgrade_offered',
        tick: 11,
        tide: 1,
        choices: [{ id: 'c1', name: '改装', category: '炮体', summary: '测试' }],
      },
      { type: 'run_end', tick: 11, outcome: 'victory', finalTide: 20, kills: 100, score: 5000 },
    ];
    const s11 = makeStateAtTick(11, []);
    const nonRenderOut = adapterA.toRenderEvents(nonRenderBatch, s11);
    expect(nonRenderOut).toBe(empty1);
    expect(Object.isFrozen(nonRenderOut)).toBe(true);

    // Snapshot tracking from tick 10 -> tick 11 remained intact across empty + non-render batches
    const followUp = adapterA.toRenderEvents([
      {
        type: 'hit',
        tick: 11,
        targetId: 7,
        x: 311,
        y: 241,
        damage: 20,
        isCrit: false,
        shieldDamage: 0,
        hpDamage: 20,
        armorMitigated: 0,
        hardness: 0.2,
        piercedCount: 0,
        angle: -Math.PI / 2,
        flashMs: 60,
      },
      {
        type: 'kill',
        tick: 11,
        targetId: 7,
        kind: 'unknown-tag',
        x: 310,
        y: 240,
        radius: 19,
        angle: -Math.PI / 2,
        overkillDamage: 4,
        isCrit: false,
        isBoss: false,
        isSplit: false,
        reward: 10,
      },
    ]);
    expect(followUp).toHaveLength(2);
    expect(followUp[0]).toMatchObject({
      type: 'hit',
      targetId: '7',
      entityX: 310,
      entityY: 240,
      entityRadius: 19,
    });
    expect(followUp[1]).toMatchObject({
      type: 'kill',
      targetId: '7',
      kind: 'rusher',
    });

    // Empty batch on tick rollback still purges cached Run 1 context while returning EMPTY_RENDER_EVENTS
    const rollbackEmpty = adapterA.toRenderEvents([], makeStateAtTick(0, []));
    expect(rollbackEmpty).toBe(empty1);
    const postRollback = adapterA.toRenderEvents([
      {
        type: 'hit',
        tick: 1,
        targetId: 7,
        x: 150,
        y: 350,
        damage: 12,
        isCrit: false,
        shieldDamage: 0,
        hpDamage: 12,
        armorMitigated: 0,
        hardness: 0.1,
        piercedCount: 0,
        angle: -Math.PI / 2,
        flashMs: 60,
      },
    ]);
    expect(postRollback).toHaveLength(1);
    expect('entityX' in postRollback[0]!).toBe(false);

    // Standalone adaptSimEventsToRenderEvents([]) keeps distinct fresh empty arrays (R33-3 contract)
    const standaloneA = adaptSimEventsToRenderEvents([], s10);
    const standaloneB = adaptSimEventsToRenderEvents([], s10);
    expect(standaloneA).toEqual([]);
    expect(standaloneB).toEqual([]);
    expect(standaloneA).not.toBe(standaloneB);
  });

  it('2. replaces holey eventFlatKindTable JS array with dense Uint8Array encoding (0=unset, 1..6=archetypes) with full sparse-ID & overflow parity', () => {
    const src = readFileSync(SIM_ADAPTER_PATH, 'utf8');
    // Holey JS array declaration must be completely gone
    expect(src).not.toContain('eventFlatKindTable');
    // Dense Uint8Array kind-code table must exist and grow in ensureEventFlatLookupCapacity
    expect(src).toMatch(/let\s+eventFlatKindCodeTable\s*=\s*new\s+Uint8Array\(/);
    expect(src).toContain('EVENT_FLAT_LOOKUP_MAX_ID = 65536');
    expect(src).toContain('EVENT_ENEMY_KINDS_SCRATCH');

    const ensureStart = src.indexOf('function ensureEventFlatLookupCapacity(');
    expect(ensureStart).toBeGreaterThan(-1);
    const ensureSlice = src.slice(ensureStart, ensureStart + 900);
    expect(ensureSlice).toContain('new Uint8Array(nextCap)');
    expect(ensureSlice).toContain('eventFlatKindCodeTable');

    // Behavioral parity across all 6 archetypes + isBoss override at sparse/boundary flat IDs (0..65535)
    const cases: ReadonlyArray<{
      readonly id: number;
      readonly archetype: AsherArchetype;
      readonly isBoss: boolean;
      readonly expected: EnemyArchetype;
    }> = [
      { id: 0, archetype: 'crawler', isBoss: false, expected: 'crawler' },
      { id: 1, archetype: 'sprinter', isBoss: false, expected: 'rusher' },
      { id: 255, archetype: 'armored', isBoss: false, expected: 'armored' },
      { id: 256, archetype: 'splitter', isBoss: false, expected: 'splitter' },
      { id: 4096, archetype: 'spitter', isBoss: false, expected: 'spitter' },
      { id: 51001, archetype: 'warden', isBoss: false, expected: 'boss' },
      { id: 65535, archetype: 'crawler', isBoss: true, expected: 'boss' },
    ];

    const sparseSim = makeStateAtTick(
      40,
      cases.map((c, idx) =>
        makeAsher(c.id, c.archetype, {
          isBoss: c.isBoss,
          x: 100 + idx * 40,
          y: 200 + idx * 15,
          radius: 14 + idx,
        }),
      ),
    );

    const sparseEvents: SimEvent[] = cases.flatMap((c, idx) => [
      {
        type: 'hit',
        tick: 40,
        targetId: c.id,
        x: 100 + idx * 40,
        y: 200 + idx * 15,
        damage: 25,
        isCrit: false,
        shieldDamage: 0,
        hpDamage: 25,
        armorMitigated: 0,
        hardness: 0.2,
        piercedCount: 0,
        angle: -Math.PI / 2,
        flashMs: 60,
      },
      {
        type: 'kill',
        tick: 40,
        targetId: c.id,
        kind: 'unrecognized-species',
        x: 100 + idx * 40,
        y: 200 + idx * 15,
        radius: 14 + idx,
        angle: -Math.PI / 2,
        overkillDamage: 2,
        isCrit: false,
        isBoss: false,
        isSplit: false,
        reward: 10,
      },
    ]);

    // Warm once so flat typed-array tables reach 65536 capacity
    const warmOut = adaptSimEventsToRenderEvents(sparseEvents, sparseSim);
    expect(warmOut).toHaveLength(cases.length * 2);

    // Steady-state sparse flat IDs up to 65535 must incur ZERO Map.set / Map.clear calls
    const mapSetSpy = vi.spyOn(Map.prototype, 'set');
    const mapClearSpy = vi.spyOn(Map.prototype, 'clear');
    let steadyOut: RenderSimEvent[] = [];
    try {
      steadyOut = adaptSimEventsToRenderEvents(sparseEvents, sparseSim);
      expect(mapSetSpy).toHaveBeenCalledTimes(0);
      expect(mapClearSpy).toHaveBeenCalledTimes(0);
    } finally {
      mapSetSpy.mockRestore();
      mapClearSpy.mockRestore();
    }

    for (let i = 0; i < cases.length; i += 1) {
      const c = cases[i]!;
      const hitEv = steadyOut[i * 2]!;
      const killEv = steadyOut[i * 2 + 1]!;
      expect(hitEv).toMatchObject({
        type: 'hit',
        targetId: String(c.id),
        entityX: 100 + i * 40,
        entityY: 200 + i * 15,
        entityRadius: 14 + i,
      });
      expect(killEv).toMatchObject({
        type: 'kill',
        targetId: String(c.id),
        kind: c.expected,
      });
    }

    // Stale generation invalidation: after removing id=51001 and id=65535, neither leaks prior kind/anchor
    const reducedSim = makeStateAtTick(41, [makeAsher(1, 'sprinter', { x: 140, y: 215, radius: 15 })]);
    const postRemove = adaptSimEventsToRenderEvents(
      [
        {
          type: 'hit',
          tick: 41,
          targetId: 51001,
          x: 300,
          y: 275,
          damage: 10,
          isCrit: false,
          shieldDamage: 0,
          hpDamage: 10,
          armorMitigated: 0,
          hardness: 0.2,
          piercedCount: 0,
          angle: -Math.PI / 2,
          flashMs: 60,
        },
        {
          type: 'kill',
          tick: 41,
          targetId: 51001,
          kind: 'unrecognized-species',
          x: 300,
          y: 275,
          radius: 19,
          angle: -Math.PI / 2,
          overkillDamage: 0,
          isCrit: false,
          isBoss: false,
          isSplit: true,
          reward: 5,
        },
      ],
      reducedSim,
    );
    expect('entityX' in postRemove[0]!).toBe(false);
    // Falls back to mapKillEnemyKind('unrecognized-species', false, true) -> 'splitter' (NOT stale 'boss')
    expect(postRemove[1]).toMatchObject({ type: 'kill', targetId: '51001', kind: 'splitter' });

    // Overflow IDs (>= 65536, negative, non-integer) preserve 100% parity and leave zero stale entries
    const overflowSim = makeStateAtTick(42, [
      makeAsher(65536, 'armored', { x: 410, y: 310, radius: 22 }),
      makeAsher(-7, 'spitter', { x: 420, y: 320, radius: 18 }),
      makeAsher(42.5, 'splitter', { x: 430, y: 330, radius: 20 }),
    ]);
    const overflowEvents: readonly SimEvent[] = [
      {
        type: 'hit',
        tick: 42,
        targetId: 65536,
        x: 411,
        y: 311,
        damage: 15,
        isCrit: false,
        shieldDamage: 0,
        hpDamage: 15,
        armorMitigated: 2,
        hardness: 0.6,
        piercedCount: 0,
        angle: -Math.PI / 2,
        flashMs: 60,
      },
      {
        type: 'kill',
        tick: 42,
        targetId: 65536,
        kind: 'unrecognized-species',
        x: 410,
        y: 310,
        radius: 22,
        angle: -Math.PI / 2,
        overkillDamage: 1,
        isCrit: false,
        isBoss: false,
        isSplit: false,
        reward: 10,
      },
      {
        type: 'kill',
        tick: 42,
        targetId: -7,
        kind: 'unrecognized-species',
        x: 420,
        y: 320,
        radius: 18,
        angle: -Math.PI / 2,
        overkillDamage: 1,
        isCrit: false,
        isBoss: false,
        isSplit: false,
        reward: 10,
      },
      {
        type: 'hit',
        tick: 42,
        targetId: 42.5,
        x: 431,
        y: 331,
        damage: 15,
        isCrit: false,
        shieldDamage: 0,
        hpDamage: 15,
        armorMitigated: 0,
        hardness: 0.2,
        piercedCount: 0,
        angle: -Math.PI / 2,
        flashMs: 60,
      },
      {
        type: 'kill',
        tick: 42,
        targetId: 42.5,
        kind: 'unrecognized-species',
        x: 430,
        y: 330,
        radius: 20,
        angle: -Math.PI / 2,
        overkillDamage: 1,
        isCrit: false,
        isBoss: false,
        isSplit: false,
        reward: 10,
      },
    ];
    const overflowOut = adaptSimEventsToRenderEvents(overflowEvents, overflowSim);
    expect(overflowOut[0]).toMatchObject({
      type: 'hit',
      targetId: '65536',
      entityX: 410,
      entityY: 310,
      entityRadius: 22,
    });
    expect(overflowOut[1]).toMatchObject({ type: 'kill', targetId: '65536', kind: 'armored' });
    expect(overflowOut[2]).toMatchObject({ type: 'kill', targetId: '-7', kind: 'spitter' });
    expect(overflowOut[3]).toMatchObject({
      type: 'hit',
      targetId: '42.5',
      entityX: 430,
      entityY: 330,
      entityRadius: 20,
    });
    expect(overflowOut[4]).toMatchObject({ type: 'kill', targetId: '42.5', kind: 'splitter' });

    // Confirm overflow scratch maps were cleared cleanly after overflow call
    const emptyAsherSim = makeStateAtTick(43, []);
    const postOverflow = adaptSimEventsToRenderEvents([overflowEvents[0]!, overflowEvents[1]!], emptyAsherSim);
    expect('entityX' in postOverflow[0]!).toBe(false);
    expect(postOverflow[1]).toMatchObject({ type: 'kill', targetId: '65536', kind: 'crawler' });
  });

  it('3. eliminates object spreads in adaptSimEventsToRenderEvents (boss_ability, hit, fire) with exact field & own-key parity', () => {
    const src = readFileSync(SIM_ADAPTER_PATH, 'utf8');
    // Zero object spreads anywhere in simAdapter.ts
    expect(src).not.toMatch(/\.\.\.\s*\(/);
    expect(src).not.toMatch(/\{\s*\.\.\./);

    // Exhaustive BossAbilityKind + phase parity
    const abilityKinds: readonly BossAbilityKind[] = [
      'heat_flare',
      'lunge_surge',
      'summon',
      'ranged_barrage',
      'shield_tether',
      'charge_interrupt',
      'rule_override',
    ];
    const phases: readonly BossAbilityPhase[] = ['telegraph', 'trigger'];
    const allKindsBatch: BossAbilityEvent[] = [];
    for (let i = 0; i < abilityKinds.length; i += 1) {
      const abilityKind = abilityKinds[i]!;
      const phase = phases[i % 2]!;
      allKindsBatch.push({
        type: 'boss_ability',
        tick: 500 + i,
        targetId: 700 + i,
        kind: 'tidebringer-ashencrown',
        abilityKind,
        phase,
        x: 270 + i * 5,
        y: 180 + i * 8,
        value: 10 + i * 3,
      });
    }
    const adaptedKinds = adaptSimEventsToRenderEvents(allKindsBatch);
    expect(adaptedKinds).toHaveLength(abilityKinds.length);
    for (let i = 0; i < abilityKinds.length; i += 1) {
      const ev = adaptedKinds[i]!;
      expect(ev).toEqual({
        type: 'boss_ability',
        targetId: String(700 + i),
        kind: 'tidebringer-ashencrown',
        abilityKind: abilityKinds[i],
        phase: phases[i % 2],
        x: 270 + i * 5,
        y: 180 + i * 8,
        value: 10 + i * 3,
      });
      expect('backfireShieldDamage' in ev).toBe(false);
      expect('counterplayBreak' in ev).toBe(false);
    }

    // All 4 optional-key combinations for boss_ability (including falsy 0 and false values!)
    const optionMatrix: readonly BossAbilityEvent[] = [
      // (a) neither optional field
      {
        type: 'boss_ability',
        tick: 600,
        targetId: 801,
        kind: 'tidebringer-veilcaster',
        abilityKind: 'shield_tether',
        phase: 'trigger',
        x: 270,
        y: 220,
        value: 2,
      },
      // (b) backfireShieldDamage only (including 0)
      {
        type: 'boss_ability',
        tick: 601,
        targetId: 802,
        kind: 'tidebringer-ashencrown',
        abilityKind: 'charge_interrupt',
        phase: 'trigger',
        x: 270,
        y: 230,
        value: 180,
        backfireShieldDamage: 210,
      },
      {
        type: 'boss_ability',
        tick: 602,
        targetId: 802,
        kind: 'tidebringer-ashencrown',
        abilityKind: 'charge_interrupt',
        phase: 'trigger',
        x: 270,
        y: 230,
        value: 180,
        backfireShieldDamage: 0,
      },
      // (c) counterplayBreak only (true and false)
      {
        type: 'boss_ability',
        tick: 603,
        targetId: 803,
        kind: 'tidebringer-veilcaster',
        abilityKind: 'shield_tether',
        phase: 'trigger',
        x: 270,
        y: 240,
        value: 0,
        counterplayBreak: true,
      },
      {
        type: 'boss_ability',
        tick: 604,
        targetId: 803,
        kind: 'tidebringer-veilcaster',
        abilityKind: 'shield_tether',
        phase: 'trigger',
        x: 270,
        y: 240,
        value: 0,
        counterplayBreak: false,
      },
      // (d) both optional fields (truthy + falsy edge values)
      {
        type: 'boss_ability',
        tick: 605,
        targetId: 804,
        kind: 'tidebringer-veilcaster',
        abilityKind: 'shield_tether',
        phase: 'trigger',
        x: 270,
        y: 250,
        value: 0,
        backfireShieldDamage: 71,
        counterplayBreak: true,
      },
      {
        type: 'boss_ability',
        tick: 606,
        targetId: 804,
        kind: 'tidebringer-veilcaster',
        abilityKind: 'shield_tether',
        phase: 'trigger',
        x: 270,
        y: 250,
        value: 0,
        backfireShieldDamage: 0,
        counterplayBreak: false,
      },
    ];

    const adapter = createSimPresentationAdapter();
    const matrixOut = adapter.toRenderEvents(optionMatrix);
    expect(matrixOut).toHaveLength(7);

    expect(matrixOut[0]).toEqual({
      type: 'boss_ability',
      targetId: '801',
      kind: 'tidebringer-veilcaster',
      abilityKind: 'shield_tether',
      phase: 'trigger',
      x: 270,
      y: 220,
      value: 2,
    });
    expect('backfireShieldDamage' in matrixOut[0]!).toBe(false);
    expect('counterplayBreak' in matrixOut[0]!).toBe(false);

    expect(matrixOut[1]).toEqual({
      type: 'boss_ability',
      targetId: '802',
      kind: 'tidebringer-ashencrown',
      abilityKind: 'charge_interrupt',
      phase: 'trigger',
      x: 270,
      y: 230,
      value: 180,
      backfireShieldDamage: 210,
    });
    expect('counterplayBreak' in matrixOut[1]!).toBe(false);

    expect(matrixOut[2]).toEqual({
      type: 'boss_ability',
      targetId: '802',
      kind: 'tidebringer-ashencrown',
      abilityKind: 'charge_interrupt',
      phase: 'trigger',
      x: 270,
      y: 230,
      value: 180,
      backfireShieldDamage: 0,
    });
    expect('backfireShieldDamage' in matrixOut[2]!).toBe(true);
    expect('counterplayBreak' in matrixOut[2]!).toBe(false);

    expect(matrixOut[3]).toEqual({
      type: 'boss_ability',
      targetId: '803',
      kind: 'tidebringer-veilcaster',
      abilityKind: 'shield_tether',
      phase: 'trigger',
      x: 270,
      y: 240,
      value: 0,
      counterplayBreak: true,
    });
    expect('backfireShieldDamage' in matrixOut[3]!).toBe(false);

    expect(matrixOut[4]).toEqual({
      type: 'boss_ability',
      targetId: '803',
      kind: 'tidebringer-veilcaster',
      abilityKind: 'shield_tether',
      phase: 'trigger',
      x: 270,
      y: 240,
      value: 0,
      counterplayBreak: false,
    });
    expect('backfireShieldDamage' in matrixOut[4]!).toBe(false);
    expect('counterplayBreak' in matrixOut[4]!).toBe(true);

    expect(matrixOut[5]).toEqual({
      type: 'boss_ability',
      targetId: '804',
      kind: 'tidebringer-veilcaster',
      abilityKind: 'shield_tether',
      phase: 'trigger',
      x: 270,
      y: 250,
      value: 0,
      backfireShieldDamage: 71,
      counterplayBreak: true,
    });

    expect(matrixOut[6]).toEqual({
      type: 'boss_ability',
      targetId: '804',
      kind: 'tidebringer-veilcaster',
      abilityKind: 'shield_tether',
      phase: 'trigger',
      x: 270,
      y: 250,
      value: 0,
      backfireShieldDamage: 0,
      counterplayBreak: false,
    });

    // Fire (redline vs non-redline) and Hit (anchored vs unanchored) own-key parity
    const sFireHit = makeStateAtTick(610, [makeAsher(90, 'armored', { x: 240, y: 310, radius: 21 })]);
    const fireHitOut = adapter.toRenderEvents(
      [
        {
          type: 'fire',
          tick: 610,
          weaponId: 'ashrain',
          muzzleX: 270,
          muzzleY: 820,
          angle: -Math.PI / 2,
          heatRatio: 0.8,
          inRedline: true,
        },
        {
          type: 'fire',
          tick: 610,
          weaponId: 'ashrain',
          muzzleX: 270,
          muzzleY: 820,
          angle: -Math.PI / 2,
          heatRatio: 0.3,
          inRedline: false,
        },
        {
          type: 'hit',
          tick: 610,
          targetId: 90,
          x: 242,
          y: 312,
          damage: 34,
          isCrit: true,
          shieldDamage: 10,
          hpDamage: 24,
          armorMitigated: 3,
          hardness: 0.5,
          piercedCount: 1,
          angle: -Math.PI / 2,
          flashMs: 60,
        },
        {
          type: 'hit',
          tick: 610,
          targetId: 91,
          x: 280,
          y: 340,
          damage: 18,
          isCrit: false,
          shieldDamage: 0,
          hpDamage: 18,
          armorMitigated: 0,
          hardness: 0.1,
          piercedCount: 0,
          angle: -Math.PI / 2,
          flashMs: 60,
        },
      ],
      sFireHit,
    );
    expect(fireHitOut[0]).toEqual({
      type: 'fire',
      weaponId: 'autocannon',
      x: 270,
      y: 820,
      angle: -Math.PI / 2,
      inRedline: true,
    });
    expect(fireHitOut[1]).toEqual({
      type: 'fire',
      weaponId: 'autocannon',
      x: 270,
      y: 820,
      angle: -Math.PI / 2,
    });
    expect('inRedline' in fireHitOut[1]!).toBe(false);
    expect(fireHitOut[2]).toEqual({
      type: 'hit',
      targetId: '90',
      x: 242,
      y: 312,
      damage: 34,
      isCrit: true,
      shieldDamage: 10,
      hpDamage: 24,
      armorMitigated: true,
      hardness: 0.5,
      piercedCount: 1,
      angle: -Math.PI / 2,
      entityX: 240,
      entityY: 310,
      entityRadius: 21,
    });
    expect(fireHitOut[3]).toEqual({
      type: 'hit',
      targetId: '91',
      x: 280,
      y: 340,
      damage: 18,
      isCrit: false,
      shieldDamage: 0,
      hpDamage: 18,
      armorMitigated: false,
      hardness: 0.1,
      piercedCount: 0,
      angle: -Math.PI / 2,
    });
    expect('entityX' in fireHitOut[3]!).toBe(false);
    expect('entityY' in fireHitOut[3]!).toBe(false);
    expect('entityRadius' in fireHitOut[3]!).toBe(false);
  });
});
