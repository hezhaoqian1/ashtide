import { describe, expect, it } from 'vitest';
import { CARD_BY_ID } from '../src/data/cards.ts';
import type { CardEffect } from '../src/data/types.ts';
import * as cardsExpansion from '../src/sim/cardsExpansion.ts';
import {
  ALL_IMPLEMENTED_UPGRADE_CARDS,
  DEFAULT_TURRET_SPEC,
  DEFENSE_LINE_Y,
  HIGHWAY_LANES,
  ROAD_TO_WORLD_SCALE,
  TETHER_BREAK_SHIELD_BACKFIRE_RATIO,
  TETHER_BREAK_STAGGER_TICKS,
  TETHER_SINGLE_LINK_SHIELD_BACKFIRE_RATIO,
  TURRET_X,
  applyUpgradeCard,
  createSimState,
  hashSimState,
  makeDataAsherSpec,
  makeWardenSpec,
  stepSim,
  type Asher,
  type BossAbilityEvent,
  type KillEvent,
  type SimEvent,
  type SimState,
  type TideConfig,
  type TurretSpec,
} from '../src/sim/index.ts';

function getSalvageEffect(): Extract<CardEffect, { kind: 'armor_break_salvage_surge' }> {
  const card = CARD_BY_ID['tide-armor-salvage-bounty'];
  if (card === undefined) {
    throw new Error('Expected SSOT card tide-armor-salvage-bounty');
  }
  const eff = card.ruleHook.effects.find(
    (e): e is Extract<CardEffect, { kind: 'armor_break_salvage_surge' }> =>
      e.kind === 'armor_break_salvage_surge',
  );
  if (eff === undefined) {
    throw new Error('Expected armor_break_salvage_surge effect on tide-armor-salvage-bounty');
  }
  return eff;
}

function makePrecisionTurret(overrides: Partial<TurretSpec> = {}): TurretSpec {
  return {
    ...DEFAULT_TURRET_SPEC,
    spreadRad: 0,
    critChance: 0,
    projectileSpeed: 6000,
    fireRate: 10,
    heatPerShot: 0,
    maxHeat: 100,
    coolRate: 0,
    damage: 100,
    ...overrides,
  };
}

function makeVeilcasterSalvageTide(): (tide: number) => TideConfig {
  const carapaceBase = makeDataAsherSpec('slag-carapace', 1);
  return (tide) => ({
    tide: tide === 1 ? 10 : tide,
    name: '灰幕铸潮者破甲回收测试潮',
    isBossTide: true,
    intermissionTicks: 0,
    groups: [
      {
        spec: makeWardenSpec(10),
        count: 1,
        spawnIntervalTicks: 1,
        startDelayTicks: 0,
        laneX: [HIGHWAY_LANES[2]!],
      },
      {
        spec: {
          ...carapaceBase,
          id: 'slag-carapace',
          speed: 0,
          maxHp: 300,
          maxShield: 155,
          radius: 16,
        },
        count: 2,
        spawnIntervalTicks: 1,
        startDelayTicks: 0,
        laneX: [HIGHWAY_LANES[2]!, HIGHWAY_LANES[2]!],
      },
    ],
  });
}

interface TetherSalvageFixture {
  state: SimState;
  boss: Asher;
  escorts: [Asher, Asher];
  nearbyCarapace: Asher;
  farCarapace: Asher;
  eff: Extract<CardEffect, { kind: 'armor_break_salvage_surge' }>;
}

function setupVeilcasterSalvageFixture(
  seed: number,
  bossShield: number,
  options?: {
    readonly equipSalvageCard?: boolean;
    readonly initialTurretHp?: number;
  },
): TetherSalvageFixture {
  const eff = getSalvageEffect();
  const state = createSimState(seed, {
    totalTides: 1,
    enableUpgrades: false,
    maxHp: 200,
    turretSpec: makePrecisionTurret(),
    tideProvider: makeVeilcasterSalvageTide(),
  });
  state.hp = options?.initialTurretHp ?? 80;
  if (options?.equipSalvageCard !== false) {
    expect(
      applyUpgradeCard(state, 'tide-armor-salvage-bounty', ALL_IMPLEMENTED_UPGRADE_CARDS),
    ).toBe(true);
  }

  // Spawn Boss + 2 slag-carapace fixtures (2 ticks because count:2 has spawnIntervalTicks:1)
  stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
  stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });

  const boss = state.ashers.find((a) => a.isBoss);
  if (boss === undefined) {
    throw new Error('Expected live Tide 10 Veilcaster boss');
  }
  const carapaces = state.ashers.filter((a) => !a.isBoss && a.kind === 'slag-carapace');
  expect(carapaces.length).toBe(2);
  const nearbyCarapace = carapaces[0]!;
  const farCarapace = carapaces[1]!;

  // Park Boss past entrance line to trigger Phase 1 tether escort summon cleanly
  boss.x = TURRET_X;
  boss.y = 300;
  boss.speed = 0;
  boss.vy = 0;

  const pulseWorldR = eff.pulseRadius * ROAD_TO_WORLD_SCALE;
  const nearbyOffsetY = Math.min(90, Math.floor(pulseWorldR * 0.65));
  nearbyCarapace.x = TURRET_X;
  nearbyCarapace.y = boss.y - nearbyOffsetY; // strictly inside salvage pulse radius & above TOP_ENGAGE_Y
  nearbyCarapace.speed = 0;
  nearbyCarapace.vy = 0;
  nearbyCarapace.hp = 300;
  nearbyCarapace.maxHp = 300;
  nearbyCarapace.shield = 155;
  nearbyCarapace.maxShield = 155;

  farCarapace.x = TURRET_X;
  farCarapace.y = Math.min(DEFENSE_LINE_Y - 120, boss.y + Math.ceil(pulseWorldR + farCarapace.radius + 80));
  farCarapace.speed = 0;
  farCarapace.vy = 0;
  farCarapace.hp = 300;
  farCarapace.maxHp = 300;
  farCarapace.shield = 155;
  farCarapace.maxShield = 155;

  // Complete entrance & summon 2 tethered fissure-husk escorts
  stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
  expect(boss.entranceComplete).toBe(true);
  expect(boss.activeTetherCount).toBe(2);
  expect(boss.maxShield).toBe(182);

  const escorts = state.ashers.filter(
    (a) => !a.isBoss && a.hp > 0 && a.summonerBossId === boss.id,
  );
  expect(escorts.length).toBe(2);
  const escortA = escorts[0]!;
  const escortB = escorts[1]!;

  // Park escorts on clear flanks with shield=0 so killing them never triggers escort-own salvage
  escortA.x = TURRET_X - 120;
  escortA.y = 460;
  escortA.speed = 0;
  escortA.vy = 0;
  escortA.shield = 0;
  escortA.hp = 10;
  escortA.splitCount = 0;
  escortA.splitIntoId = undefined;

  escortB.x = TURRET_X + 120;
  escortB.y = 460;
  escortB.speed = 0;
  escortB.vy = 0;
  escortB.shield = 0;
  escortB.hp = 10;
  escortB.splitCount = 0;
  escortB.splitIntoId = undefined;

  boss.shield = bossShield;
  boss.phaseTransitionTicks = 0;
  state.turret.fireCooldown = 0;

  return {
    state,
    boss,
    escorts: [escortA, escortB],
    nearbyCarapace,
    farCarapace,
    eff,
  };
}

function shootUntilKilled(state: SimState, target: Asher): SimEvent[] {
  const collected: SimEvent[] = [];
  state.turret.fireCooldown = 0;
  for (let t = 0; t < 20 && target.hp > 0; t += 1) {
    const evs = stepSim(state, {
      aimX: target.x,
      aimY: target.y,
      holdFire: t === 0,
    });
    collected.push(...evs);
  }
  expect(target.hp).toBe(0);
  const killEv = collected.find(
    (e): e is KillEvent => e.type === 'kill' && e.targetId === target.id,
  );
  expect(killEv).toBeDefined();
  return collected;
}

describe('Core Tether Backfire -> Armor-Break Salvage Hook Integration (onBossShieldBroken)', () => {
  it('1. triggers #17 armor_break_salvage_surge when single-anchor 10% tether backfire shatters remaining T10 Veilcaster shield (and does not double-trigger on anchor #2)', () => {
    const singleBackfire = Math.round(182 * TETHER_SINGLE_LINK_SHIELD_BACKFIRE_RATIO);
    expect(singleBackfire).toBe(18);

    const { state, boss, escorts, nearbyCarapace, farCarapace, eff } =
      setupVeilcasterSalvageFixture(74201, 15);

    // Kill anchor #1 (2 -> 1): 10% backfire (-18) shatters remaining 15 -> 0
    shootUntilKilled(state, escorts[0]);

    expect(boss.activeTetherCount).toBe(1);
    expect(boss.shield).toBe(0);
    expect(state.hp).toBe(Number((80 + eff.hullHealOnBreak).toFixed(2)));
    expect(nearbyCarapace.shield).toBeCloseTo(155 * (1 - eff.nearbyShieldStripRatio), 4);
    expect(farCarapace.shield).toBe(155);

    // Kill anchor #2 (1 -> 0): Boss shield is already 0, so salvage MUST NOT fire a second time
    const hpAfterSingle = state.hp;
    const nearbyShieldAfterSingle = nearbyCarapace.shield;
    const evs2 = shootUntilKilled(state, escorts[1]);

    expect(boss.activeTetherCount).toBe(0);
    expect(boss.shield).toBe(0);
    expect(state.hp).toBe(hpAfterSingle);
    expect(nearbyCarapace.shield).toBe(nearbyShieldAfterSingle);
    expect(farCarapace.shield).toBe(155);
    const tetherEv = evs2.find(
      (e): e is BossAbilityEvent =>
        e.type === 'boss_ability' &&
        e.abilityKind === 'shield_tether' &&
        e.phase === 'trigger',
    );
    expect(tetherEv).toBeDefined();
    expect(tetherEv?.backfireShieldDamage).toBeUndefined();
  });

  it('2. triggers #17 armor_break_salvage_surge when full-break 25% tether backfire shatters remaining T10 Veilcaster shield', () => {
    const singleBackfire = Math.round(182 * TETHER_SINGLE_LINK_SHIELD_BACKFIRE_RATIO); // 18
    const fullBackfire = Math.round(182 * TETHER_BREAK_SHIELD_BACKFIRE_RATIO); // 46
    expect(singleBackfire).toBe(18);
    expect(fullBackfire).toBe(46);

    // Shield=60 -> anchor #1 leaves 42 (>0, no salvage), anchor #2 shatters 42->0 (salvage!)
    const { state, boss, escorts, nearbyCarapace, farCarapace, eff } =
      setupVeilcasterSalvageFixture(74202, 60);

    shootUntilKilled(state, escorts[0]);
    expect(boss.activeTetherCount).toBe(1);
    expect(boss.shield).toBe(60 - singleBackfire); // 42 > 0
    expect(state.hp).toBe(80);
    expect(nearbyCarapace.shield).toBe(155);

    const evs2 = shootUntilKilled(state, escorts[1]);
    expect(boss.activeTetherCount).toBe(0);
    expect(boss.shield).toBe(0);
    expect(boss.chargeInterruptStaggerTicks).toBeGreaterThan(0);
    expect(boss.chargeInterruptStaggerTicks).toBeLessThanOrEqual(TETHER_BREAK_STAGGER_TICKS);

    const tetherEv = evs2.find(
      (e): e is BossAbilityEvent =>
        e.type === 'boss_ability' &&
        e.abilityKind === 'shield_tether' &&
        e.phase === 'trigger',
    );
    expect(tetherEv?.backfireShieldDamage).toBe(60 - singleBackfire);

    expect(state.hp).toBe(Number((80 + eff.hullHealOnBreak).toFixed(2)));
    expect(nearbyCarapace.shield).toBeCloseTo(155 * (1 - eff.nearbyShieldStripRatio), 4);
    expect(farCarapace.shield).toBe(155);
  });

  it('3A. negative control: backfire reduces shield without breaking (182 -> 164 -> 118) MUST NOT trigger #17 salvage', () => {
    const { state, boss, escorts, nearbyCarapace, farCarapace } =
      setupVeilcasterSalvageFixture(74203, 182);

    shootUntilKilled(state, escorts[0]);
    expect(boss.shield).toBe(164); // 182 - 18
    expect(state.hp).toBe(80);
    expect(nearbyCarapace.shield).toBe(155);

    shootUntilKilled(state, escorts[1]);
    expect(boss.shield).toBe(118); // 164 - 46
    expect(state.hp).toBe(80);
    expect(nearbyCarapace.shield).toBe(155);
    expect(farCarapace.shield).toBe(155);
  });

  it('3B. negative control: Boss shield already 0 MUST NOT trigger #17 salvage on either anchor kill', () => {
    const { state, boss, escorts, nearbyCarapace, farCarapace } =
      setupVeilcasterSalvageFixture(74204, 0);

    shootUntilKilled(state, escorts[0]);
    expect(boss.activeTetherCount).toBe(1);
    expect(boss.shield).toBe(0);
    expect(state.hp).toBe(80);
    expect(nearbyCarapace.shield).toBe(155);

    shootUntilKilled(state, escorts[1]);
    expect(boss.activeTetherCount).toBe(0);
    expect(boss.shield).toBe(0);
    expect(state.hp).toBe(80);
    expect(nearbyCarapace.shield).toBe(155);
    expect(farCarapace.shield).toBe(155);
  });

  it('3C. negative control: tethered escorts breaching defense line (non-player loss) MUST NOT trigger backfire or #17 salvage', () => {
    const { state, boss, escorts, nearbyCarapace, farCarapace } =
      setupVeilcasterSalvageFixture(74205, 10, { initialTurretHp: 120 });

    // Move escorts right to the defense line so they breach without any player shot
    escorts[0].y = DEFENSE_LINE_Y - 1;
    escorts[0].speed = 300;
    escorts[0].vy = 300;
    escorts[1].y = DEFENSE_LINE_Y - 1;
    escorts[1].speed = 300;
    escorts[1].vy = 300;

    let killEvents = 0;
    for (let t = 0; t < 5 && boss.activeTetherCount! > 0; t += 1) {
      const evs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      killEvents += evs.filter((e) => e.type === 'kill').length;
    }

    expect(killEvents).toBe(0);
    expect(escorts[0].hp).toBe(0);
    expect(escorts[1].hp).toBe(0);
    expect(boss.activeTetherCount).toBe(0);
    expect(boss.shield).toBe(10); // No backfire on breach
    expect(nearbyCarapace.shield).toBe(155); // No salvage strip
    expect(farCarapace.shield).toBe(155);
    expect(state.hp).toBeLessThan(120); // Took breach damage without any salvage heal
  });

  it('3D. defense-in-depth: suppresses tether backfire salvage when isShieldBreakSuppressedExpansion (#31 ballistics-casing-bypass) is active', () => {
    for (const scenario of [
      { label: 'single-link 10% shatter', seed: 74206, initialShield: 15, killSecond: false },
      { label: 'full-break 25% shatter', seed: 74207, initialShield: 60, killSecond: true },
    ]) {
      const { state, boss, escorts, nearbyCarapace } = setupVeilcasterSalvageFixture(
        scenario.seed,
        scenario.initialShield,
      );
      const em = cardsExpansion.getOrCreateExpansionMods(state);
      em.hasCasingBypass = true;
      em.casingSuppressShieldBreak = true;
      expect(cardsExpansion.isShieldBreakSuppressedExpansion(state)).toBe(true);

      shootUntilKilled(state, escorts[0]);
      if (scenario.killSecond) {
        shootUntilKilled(state, escorts[1]);
      }

      expect(boss.shield, scenario.label).toBe(0);
      expect(state.hp, scenario.label).toBe(80);
      expect(nearbyCarapace.shield, scenario.label).toBe(155);
    }
  });

  it('4. preserves bit-identical twin-run determinism and mid-combat JSON save/load round-trip across tether backfire salvage', () => {
    const runScenario = (roundTripBetweenAnchors: boolean): {
      readonly hashes: string[];
      readonly finalHp: number;
      readonly finalNearbyShield: number;
      readonly finalBossShield: number;
    } => {
      const fixture = setupVeilcasterSalvageFixture(74208, 60);
      let { state } = fixture;
      const bossId = fixture.boss.id;
      const nearbyId = fixture.nearbyCarapace.id;
      const escortIds = [fixture.escorts[0].id, fixture.escorts[1].id] as const;

      const hashes: string[] = [hashSimState(state)];

      const shootById = (targetId: number): void => {
        state.turret.fireCooldown = 0;
        for (let t = 0; t < 20; t += 1) {
          const target = state.ashers.find((a) => a.id === targetId);
          if (target === undefined || target.hp <= 0) {
            break;
          }
          stepSim(state, {
            aimX: target.x,
            aimY: target.y,
            holdFire: t === 0,
          });
          hashes.push(hashSimState(state));
        }
      };

      // Kill anchor #1 (60 -> 42)
      shootById(escortIds[0]);

      if (roundTripBetweenAnchors) {
        const beforeHash = hashSimState(state);
        state = JSON.parse(JSON.stringify(state)) as SimState;
        expect(hashSimState(state)).toBe(beforeHash);
      }

      // Kill anchor #2 (42 -> 0, triggers full-break backfire + #17 salvage)
      shootById(escortIds[1]);

      // Advance 20 post-salvage ticks to cover full stagger + cooldown lifecycle
      for (let t = 0; t < 20; t += 1) {
        stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
        hashes.push(hashSimState(state));
      }

      const boss = state.ashers.find((a) => a.id === bossId)!;
      const nearby = state.ashers.find((a) => a.id === nearbyId)!;
      return {
        hashes,
        finalHp: state.hp,
        finalNearbyShield: nearby.shield,
        finalBossShield: boss.shield,
      };
    };

    const eff = getSalvageEffect();
    const runA = runScenario(false);
    const runB = runScenario(false);
    const runRoundTrip = runScenario(true);

    expect(runA.finalBossShield).toBe(0);
    expect(runA.finalHp).toBe(Number((80 + eff.hullHealOnBreak).toFixed(2)));
    expect(runA.finalNearbyShield).toBeCloseTo(155 * (1 - eff.nearbyShieldStripRatio), 4);
    expect(runB).toEqual(runA);
    expect(runRoundTrip).toEqual(runA);
  });
});
