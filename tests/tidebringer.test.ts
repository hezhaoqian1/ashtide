import { describe, expect, it, vi } from 'vitest';
import { TIDEBRINGER_BY_TIDE } from '../src/data/tidebringers.ts';
import { computeBossVisualRadius } from '../src/render/bossPresentation.ts';
import {
  adaptSimEventsToRenderEvents,
  adaptSimStateToRenderSnapshot,
} from '../src/render/simAdapter.ts';
import {
  BOSS_CORRIDOR_HALF_WIDTH,
  BOSS_ENGAGE_Y,
  BOSS_ENTRANCE_SPEED_MULT,
  BOSS_WARNING_LEAD_TICKS,
  DEFAULT_ASHER_SPEC,
  DEFAULT_TURRET_SPEC,
  DEFENSE_LINE_Y,
  HIGHWAY_LANES,
  ROAD_LEFT,
  ROAD_RIGHT,
  ROAD_TO_WORLD_SCALE,
  TICK_RATE,
  TURRET_X,
  applyUpgradeCard,
  createSimState,
  getBossEngageY,
  getDefaultTideConfig,
  getTideHpScale,
  hashSimState,
  isBossCorridorActive,
  isBossEntering,
  makeDataAsherSpec,
  makeWardenSpec,
  maybeTriggerTidebringerChargeInterrupt,
  spawnAsherFromSpec,
  stepSim,
  stepTidebringerAbilities,
  syncTidebringerPhase1Entrance,
  type Asher,
  type BossAbilityEvent,
  type BossPhaseChangeEvent,
  type BossSpawnEvent,
  type BossWarningEvent,
  type HitEvent,
  type KillEvent,
  type OverheatEvent,
  type SimEvent,
  type SimState,
  type TideConfig,
  type TurretSpec,
} from '../src/sim/index.ts';

function makeIronspineSoloTide(
  extraGroups: TideConfig['groups'] = [],
  startDelayTicks = 0,
): (tide: number) => TideConfig {
  return (tide) => ({
    tide: tide === 1 ? 5 : tide,
    name: '铁脊执潮者单测潮',
    isBossTide: true,
    intermissionTicks: 0,
    groups: [
      {
        spec: makeWardenSpec(5),
        count: 1,
        spawnIntervalTicks: 1,
        startDelayTicks,
        laneX: [HIGHWAY_LANES[2]!],
      },
      ...extraGroups,
    ],
  });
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
    ...overrides,
  };
}

function findBoss(state: SimState): Asher {
  const boss = state.ashers.find((a) => a.isBoss);
  if (!boss) {
    throw new Error('Expected live Tidebringer boss in state.ashers');
  }
  return boss;
}

describe('Tide 5 Tidebringer: 铁脊执潮者 (tidebringer-ironspine)', () => {
  it('spawns tidebringer-ironspine on default Tide 5 with exact data-driven Phase 1 stats and boss_spawn event', () => {
    const def = TIDEBRINGER_BY_TIDE[5];
    expect(def).toBeDefined();
    expect(def?.id).toBe('tidebringer-ironspine');

    const t5 = getDefaultTideConfig(5);
    expect(t5.isBossTide).toBe(true);
    const bossGroup = t5.groups.find((g) => g.spec.isBoss);
    expect(bossGroup).toBeDefined();
    expect(bossGroup?.startDelayTicks).toBe(Math.round(3 * TICK_RATE));
    expect(bossGroup?.laneX).toEqual([HIGHWAY_LANES[2]!]);

    const state = createSimState(5001, {
      totalTides: 5,
      enableUpgrades: false,
      maxHp: 10_000,
      tideProvider: () => getDefaultTideConfig(5),
    });

    let spawnEvent: BossSpawnEvent | undefined;
    for (let t = 0; t <= 185; t += 1) {
      const evs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const found = evs.find((e): e is BossSpawnEvent => e.type === 'boss_spawn');
      if (found) {
        spawnEvent = found;
        break;
      }
    }

    expect(spawnEvent).toBeDefined();
    expect(spawnEvent?.name).toBe('铁脊执潮者');
    expect(spawnEvent?.formIndex).toBe(1);
    expect(state.tick).toBe(181);

    const boss = findBoss(state);
    expect(boss.kind).toBe('tidebringer-ironspine');
    expect(boss.tidebringerId).toBe('tidebringer-ironspine');
    expect(boss.name).toBe('铁脊执潮者');
    expect(boss.maxHp).toBe(560);
    expect(boss.hp).toBe(560);
    expect(boss.maxShield).toBe(157);
    expect(boss.shield).toBe(157);
    expect(boss.shieldDamageReduction).toBe(0.48);
    expect(boss.hardness).toBe(0.9);
    expect(boss.kbResist).toBe(0.85);
    expect(boss.radius).toBe(44);
    expect(boss.speed).toBe(30);
    expect(boss.contactDamage).toBe(35);
    expect(boss.reward).toBe(65);
    expect(boss.formIndex).toBe(1);
    expect(boss.stopRange).toBe(0);
    expect(boss.escortAuraRadius).toBe(140 * ROAD_TO_WORLD_SCALE);
    expect(boss.escortDamageReduction).toBe(0.25);
  });

  it('applies Phase 1 shieldDamageReduction with armorShred bypass and escort_bulwark 25% DR inside aura only', () => {
    const state = createSimState(5002, {
      totalTides: 1,
      enableUpgrades: false,
      turretSpec: makePrecisionTurret({ damage: 100 }),
      tideProvider: makeIronspineSoloTide([
        {
          spec: { ...DEFAULT_ASHER_SPEC, id: 'escort_inside', maxHp: 500, speed: 0, armor: 0 },
          count: 1,
          spawnIntervalTicks: 1,
          startDelayTicks: 0,
          laneX: [TURRET_X - 80],
        },
        {
          spec: { ...DEFAULT_ASHER_SPEC, id: 'escort_outside', maxHp: 500, speed: 0, armor: 0 },
          count: 1,
          spawnIntervalTicks: 1,
          startDelayTicks: 0,
          laneX: [TURRET_X + 140],
        },
      ]),
    });

    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const boss = findBoss(state);
    const inside = state.ashers.find((a) => a.kind === 'escort_inside')!;
    const outside = state.ashers.find((a) => a.kind === 'escort_outside')!;

    boss.x = TURRET_X;
    boss.y = 320;
    inside.x = TURRET_X - 80; // dist = 80 <= 105 (inside aura)
    inside.y = 320;
    outside.x = TURRET_X + 140; // dist = 140 > 105 (outside aura)
    outside.y = 320;

    // 1. Hit boss directly with 0% shred -> 48% shield DR => 52 shield damage, hardness 0.9 -> 40ms flash
    let bossHit: HitEvent | undefined;
    for (let t = 0; t < 15; t += 1) {
      const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
      const h = evs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === boss.id);
      if (h) {
        bossHit = h;
        break;
      }
    }
    expect(bossHit).toBeDefined();
    expect(bossHit?.shieldDamage).toBeCloseTo(52, 5);
    expect(bossHit?.hpDamage).toBe(0);
    expect(bossHit?.armorMitigated).toBeCloseTo(48, 5);
    expect(bossHit?.hardness).toBe(0.9);
    expect(bossHit?.flashMs).toBe(Math.round(80 * (1 - 0.9 * 0.55)));
    expect(boss.shield).toBeCloseTo(105, 5);
    expect(boss.hp).toBe(560);

    // 2. Hit boss with 50% armorShred -> effective DR = 24% => 76 shield damage
    state.cardMods.baseArmorShred = 0.5;
    state.turret.fireCooldown = 0;
    let shreddedHit: HitEvent | undefined;
    for (let t = 0; t < 15; t += 1) {
      const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
      const h = evs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === boss.id);
      if (h) {
        shreddedHit = h;
        break;
      }
    }
    expect(shreddedHit?.shieldDamage).toBeCloseTo(76, 5);
    expect(boss.shield).toBeCloseTo(29, 5);

    // 3. Hit escort INSIDE aura -> 25% damage reduction => 75 damage
    state.cardMods.baseArmorShred = 0;
    state.turret.fireCooldown = 0;
    let insideHit: HitEvent | undefined;
    for (let t = 0; t < 15; t += 1) {
      const evs = stepSim(state, { aimX: inside.x, aimY: inside.y, holdFire: t === 0 });
      const h = evs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === inside.id);
      if (h) {
        insideHit = h;
        break;
      }
    }
    expect(insideHit?.damage).toBeCloseTo(75, 5);
    expect(inside.hp).toBeCloseTo(425, 5);

    // 4. Hit escort OUTSIDE aura -> 0% reduction => full 100 damage
    state.turret.fireCooldown = 0;
    let outsideHit: HitEvent | undefined;
    for (let t = 0; t < 15; t += 1) {
      const evs = stepSim(state, { aimX: outside.x, aimY: outside.y, holdFire: t === 0 });
      const h = evs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === outside.id);
      if (h) {
        outsideHit = h;
        break;
      }
    }
    expect(outsideHit?.damage).toBeCloseTo(100, 5);
    expect(outside.hp).toBeCloseTo(400, 5);
  });

  it('clamps massive 9999-damage burst at 65% HP (558) into Phase 2 with 0.45s invulnerability and never skips Phase 2', () => {
    const state = createSimState(5003, {
      totalTides: 1,
      enableUpgrades: false,
      turretSpec: makePrecisionTurret({ damage: 9999 }),
      tideProvider: makeIronspineSoloTide(),
    });

    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const boss = findBoss(state);
    boss.x = TURRET_X;
    boss.y = 320;

    let phaseEv: BossPhaseChangeEvent | undefined;
    let summonEv: BossAbilityEvent | undefined;
    for (let t = 0; t < 15; t += 1) {
      const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
      const pe = evs.find((e): e is BossPhaseChangeEvent => e.type === 'boss_phase_change');
      const se = evs.find(
        (e): e is BossAbilityEvent => e.type === 'boss_ability' && e.abilityKind === 'summon',
      );
      if (pe) {
        phaseEv = pe;
        summonEv = se;
        break;
      }
    }

    expect(phaseEv).toBeDefined();
    expect(phaseEv?.fromForm).toBe(1);
    expect(phaseEv?.toForm).toBe(2);
    expect(phaseEv?.phaseName).toBe('裂脊召潮');
    expect(phaseEv?.shieldGranted).toBe(0);

    // Exact 65% clamp: ceil(560 * 0.65) = 364, never skipped to Phase 3 or killed
    expect(boss.hp).toBe(364);
    expect(boss.formIndex).toBe(2);
    expect(boss.shield).toBe(0);
    expect(boss.maxShield).toBe(0);
    expect(boss.hardness).toBe(0.45);
    expect(boss.kbResist).toBe(0.65);
    expect(boss.stopRange).toBe(440 * ROAD_TO_WORLD_SCALE);
    expect(boss.escortAuraRadius).toBe(0);
    expect(boss.escortDamageReduction).toBe(0);
    expect(boss.phaseTransitionTicks).toBe(27);

    // Entry summon: 3 ash-mites flanked by +-65px, tide counters incremented synchronously
    expect(summonEv?.value).toBe(3);
    expect(boss.summonedInPhaseCount).toBe(3);
    const mites = state.ashers.filter((a) => a.kind === 'ash-mite');
    expect(mites.length).toBe(3);
    expect(mites.map((m) => m.x).sort((a, b) => a - b)).toEqual([
      TURRET_X - 65,
      TURRET_X,
      TURRET_X + 65,
    ]);
    expect(state.tideState.totalToSpawn).toBe(4);
    expect(state.tideState.spawnedCount).toBe(4);

    // Remove mites so turret has clear line of sight to test transition invulnerability
    state.ashers = state.ashers.filter((a) => a.isBoss);
    const yAtTransition = boss.y;

    // Fire 9999-damage rounds during all 26 remaining invulnerability ticks -> zero movement & zero damage
    let hitsDuringInvuln = 0;
    for (let t = 0; t < 26; t += 1) {
      state.turret.fireCooldown = 0;
      const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: true });
      hitsDuringInvuln += evs.filter(
        (e) => e.type === 'hit' && e.targetId === boss.id,
      ).length;
      expect(boss.hp).toBe(364);
      expect(boss.y).toBe(yAtTransition);
    }
    expect(hitsDuringInvuln).toBe(0);
    expect(boss.phaseTransitionTicks).toBe(1);

    // Next tick ends transition stagger -> becomes vulnerable again
    state.projectiles = [];
    stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: false });
    expect(boss.phaseTransitionTicks).toBe(0);
    expect(boss.formIndex).toBe(2);

    // Firing one 9999-damage burst now hits and clamps at 30% (234 HP) into Phase 3!
    state.turret.fireCooldown = 0;
    let postHit = false;
    for (let t = 0; t < 10 && !postHit; t += 1) {
      const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
      postHit = evs.some((e) => e.type === 'hit' && e.targetId === boss.id);
    }
    expect(postHit).toBe(true);
    expect(boss.formIndex).toBe(3);
    expect(boss.hp).toBe(168); // ceil(560 * 0.30) = 168
    expect(boss.phaseTransitionTicks).toBe(30); // 0.50s Phase 3 stagger
  });

  it('holds at Phase 2 stopRange (y=490), caps summoned ash-mites at 7, fires heat_flare (+16 active-fire overheat & -12 cease-fire vent-deflect), and prevents premature tide clear', () => {
    const state = createSimState(5004, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 10_000,
      turretSpec: makePrecisionTurret({ damage: 9999, maxHeat: 100, coolRate: 0 }),
      tideProvider: makeIronspineSoloTide(),
    });

    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const boss = findBoss(state);
    boss.x = TURRET_X;
    boss.y = 460;

    // Trigger Phase 2 with one 9999-damage shot
    for (let t = 0; t < 15 && boss.formIndex === 1; t += 1) {
      stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
    }
    expect(boss.formIndex).toBe(2);
    expect(boss.summonedInPhaseCount).toBe(3);

    // Set turret heat to 85 so +16 heat_flare while actively firing (recoil > 0) pushes it over 100 into overheat!
    state.turret.heat = 85;

    const abilityEvents: BossAbilityEvent[] = [];
    let overheatFromFlare = false;
    let firstTelegraphTick = -1;
    let firstTriggerTick = -1;
    let firstFlareEv: BossAbilityEvent | undefined;
    let secondFlareEv: BossAbilityEvent | undefined;
    let heatAfterSecondFlare = -1;

    // Step 15 seconds (900 ticks): covers 0.45s stagger, stopRange hold, 2 heat_flare cycles (active-fire +16 -> overheat, then cease-fire -12 vent-deflect), and 2 periodic summons (3+2+2=7 cap)
    for (let t = 0; t < 900; t += 1) {
      // Simulate active-firing recoil on the 1st flare detonation only (without firing stray 9999-dmg shots at mites)
      if (
        firstTriggerTick < 0 &&
        boss.telegraphKind === 'heat_flare' &&
        boss.telegraphTicksLeft === 1
      ) {
        state.turret.recoil = 0.5;
      }
      const evs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      for (const ev of evs) {
        if (ev.type === 'boss_ability') {
          abilityEvents.push(ev);
          if (ev.abilityKind === 'heat_flare' && ev.phase === 'telegraph' && firstTelegraphTick < 0) {
            firstTelegraphTick = ev.tick;
          }
          if (ev.abilityKind === 'heat_flare' && ev.phase === 'trigger') {
            if (firstTriggerTick < 0) {
              firstTriggerTick = ev.tick;
              firstFlareEv = ev;
            } else if (!secondFlareEv) {
              secondFlareEv = ev;
              heatAfterSecondFlare = state.turret.heat;
            }
          }
        } else if (ev.type === 'overheat' && ev.entered) {
          overheatFromFlare = true;
        }
      }
      // Keep turret un-overheated on a warm barrel (heat=30) after first flare test so 2nd flare verifies cease-fire vent-deflect cleanly
      if (overheatFromFlare && state.turret.overheated) {
        state.turret.overheated = false;
        state.turret.heat = 30;
      }
    }

    // Stopped exactly at stopY = DEFENSE_LINE_Y - 440 * 0.75 = 490
    expect(boss.y).toBeCloseTo(DEFENSE_LINE_Y - 440 * ROAD_TO_WORLD_SCALE, 5);
    expect(boss.vy).toBe(0);

    // 1st heat_flare (active recoil): telegraphed exact 0.9s (54 ticks), emitted value=16 / counterplayBreak=false, and pushed turret into overheat
    expect(firstTelegraphTick).toBeGreaterThan(0);
    expect(firstTriggerTick - firstTelegraphTick).toBe(Math.round(0.9 * TICK_RATE));
    expect(firstFlareEv?.value).toBe(16);
    expect(firstFlareEv?.counterplayBreak).toBe(false);
    expect(overheatFromFlare).toBe(true);

    // 2nd heat_flare (disciplined cease-fire on warm barrel heat=30): nullified +16 and vented -12 -> heat=18!
    expect(secondFlareEv?.value).toBe(0);
    expect(secondFlareEv?.counterplayBreak).toBe(true);
    expect(heatAfterSecondFlare).toBeCloseTo(18, 5);

    // Periodic summons capped strictly at 7 (entry 3 + periodic 2 + periodic 2 = 7)
    expect(boss.summonedInPhaseCount).toBe(7);
    const periodicSummons = abilityEvents.filter((e) => e.abilityKind === 'summon');
    expect(periodicSummons.length).toBe(2);
    expect(periodicSummons.every((e) => e.value === 2)).toBe(true);
    expect(state.tideState.totalToSpawn).toBe(8); // 1 boss + 7 summoned mites

    // Anti-premature-clear check: spawn a fresh Tide 5 solo run, kill boss while entry mites are alive!
    const clearState = createSimState(5005, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 10_000,
      turretSpec: makePrecisionTurret({ damage: 9999 }),
      tideProvider: makeIronspineSoloTide(),
    });
    stepSim(clearState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const clearBoss = findBoss(clearState);
    clearBoss.x = TURRET_X;
    clearBoss.y = 320;

    // Trigger Phase 2 -> spawns 3 mites
    for (let t = 0; t < 15 && clearBoss.formIndex === 1; t += 1) {
      stepSim(clearState, { aimX: clearBoss.x, aimY: clearBoss.y, holdFire: t === 0 });
    }
    // Freeze mites on road so they remain alive while we kill the boss through Phase 2 -> Phase 3 -> dead
    const liveMites = clearState.ashers.filter((a) => a.kind === 'ash-mite');
    expect(liveMites.length).toBe(3);
    for (const m of liveMites) {
      m.speed = 0;
      m.vy = 0;
      m.x = 100;
      m.y = 300;
    }

    // Wait out Phase 2 stagger (27 ticks), shoot into Phase 3, wait out Phase 3 stagger (30 ticks), then kill boss
    for (let t = 0; t < 35; t += 1) {
      stepSim(clearState, { aimX: clearBoss.x, aimY: clearBoss.y, holdFire: false });
    }
    for (let t = 0; t < 15 && clearBoss.formIndex === 2; t += 1) {
      stepSim(clearState, { aimX: clearBoss.x, aimY: clearBoss.y, holdFire: t === 0 });
    }
    expect(clearBoss.formIndex).toBe(3);
    for (let t = 0; t < 35; t += 1) {
      stepSim(clearState, { aimX: clearBoss.x, aimY: clearBoss.y, holdFire: false });
    }
    let bossKilled = false;
    let clearedEarly = false;
    for (let t = 0; t < 20; t += 1) {
      const evs = stepSim(clearState, { aimX: clearBoss.x, aimY: clearBoss.y, holdFire: t === 0 });
      if (evs.some((e): e is KillEvent => e.type === 'kill' && e.isBoss)) {
        bossKilled = true;
      }
      if (evs.some((e) => e.type === 'tide_clear')) {
        clearedEarly = true;
      }
    }
    expect(bossKilled).toBe(true);
    expect(clearedEarly).toBe(false);
    expect(clearState.phase).toBe('combat');
    expect(clearState.ashers.filter((a) => a.kind === 'ash-mite').length).toBe(3);

    // Now kill remaining 3 mites -> tide finally clears!
    for (let t = 0; t < 120 && clearState.phase === 'combat'; t += 1) {
      const target = clearState.ashers[0];
      stepSim(clearState, {
        aimX: target?.x ?? TURRET_X,
        aimY: target?.y ?? 200,
        holdFire: target !== undefined,
      });
    }
    expect(clearState.phase).toBe('victory');
    expect(clearState.tideProgress).toBe(1);
  });

  it('executes Phase 3 (120 shield @ 35% DR, 0.50s stagger) and lunge_surge (0.75s pause -> 1.1s @ 2.2x speed & 0.95 KB resist)', () => {
    const state = createSimState(5006, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 10_000,
      turretSpec: makePrecisionTurret({ damage: 9999, heatPerShot: 100, maxHeat: 100 }),
      tideProvider: makeIronspineSoloTide(),
    });
    expect(applyUpgradeCard(state, 'chassis-overheat-blast')).toBe(true);

    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const boss = findBoss(state);
    boss.x = TURRET_X;
    boss.y = 200;

    // Step boss cleanly into Phase 2, clear stagger, then Phase 3
    for (let t = 0; t < 15 && boss.formIndex === 1; t += 1) {
      stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
    }
    state.ashers = state.ashers.filter((a) => a.isBoss);
    state.turret.overheated = false;
    state.turret.heat = 0;
    state.turret.overheatExtraLockTicks = 0;
    for (let t = 0; t < 28; t += 1) {
      stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: false });
    }

    let phase3Ev: BossPhaseChangeEvent | undefined;
    for (let t = 0; t < 15 && boss.formIndex === 2; t += 1) {
      const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
      const pe = evs.find((e): e is BossPhaseChangeEvent => e.type === 'boss_phase_change');
      if (pe) {
        phase3Ev = pe;
      }
    }

    expect(phase3Ev).toBeDefined();
    expect(phase3Ev?.fromForm).toBe(2);
    expect(phase3Ev?.toForm).toBe(3);
    expect(phase3Ev?.phaseName).toBe('灼核碾线');
    expect(phase3Ev?.shieldGranted).toBe(78);

    expect(boss.hp).toBe(168);
    expect(boss.shield).toBe(78);
    expect(boss.maxShield).toBe(78);
    expect(boss.shieldDamageReduction).toBe(0.35);
    expect(boss.hardness).toBe(0.78);
    expect(boss.kbResist).toBe(0.75);
    expect(boss.speed).toBe(48);
    expect(boss.stopRange).toBe(0);
    expect(boss.phaseTransitionTicks).toBe(30); // 0.50s

    // Wait out 30-tick transition stagger, then watch lunge_surge telegraph (0.75s = 45 ticks) and surge (1.1s = 66 ticks)
    let teleTick = -1;
    let triggerTick = -1;
    let telegraphPauseTicks = 0;
    let surgeSpeedTicks = 0;
    let kbResistDuringSurge = 0;

    for (let t = 0; t < 450; t += 1) {
      const yBefore = boss.y;
      const evs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      for (const ev of evs) {
        if (ev.type === 'boss_ability' && ev.abilityKind === 'lunge_surge') {
          if (ev.phase === 'telegraph' && teleTick < 0) {
            teleTick = ev.tick;
          } else if (ev.phase === 'trigger' && triggerTick < 0) {
            triggerTick = ev.tick;
          }
        }
      }
      if (teleTick > 0 && triggerTick < 0) {
        if (Math.abs(boss.y - yBefore) < 1e-6) {
          telegraphPauseTicks += 1;
        }
      }
      if (triggerTick > 0 && Math.abs(boss.vy - 48 * 2.2) < 1e-3) {
        surgeSpeedTicks += 1;
        if (boss.surgeTicksLeft && boss.surgeTicksLeft > 0) {
          kbResistDuringSurge = Math.max(kbResistDuringSurge, boss.kbResist ?? 0);
        }
      }
      if (triggerTick > 0 && (boss.surgeTicksLeft ?? 0) === 0 && surgeSpeedTicks >= 66) {
        break;
      }
    }

    expect(teleTick).toBeGreaterThan(0);
    expect(triggerTick - teleTick).toBe(Math.round(1.0 * TICK_RATE)); // 60 ticks (Commit #74B R35-C5-1)
    expect(telegraphPauseTicks).toBe(60);
    expect(surgeSpeedTicks).toBe(Math.round(1.1 * TICK_RATE)); // 66 ticks
    expect(kbResistDuringSurge).toBe(0.95);
    expect(boss.kbResist).toBe(0.75); // Restored after surge

    // Verify overheat_blast knockback honors 0.95 KB resist during active surge!
    // Position boss inside overheat_blast radius (DEFENSE_LINE_Y - 120 = 700), set active surge, fire off-lane to trigger blast
    boss.y = 700;
    boss.x = HIGHWAY_LANES[0]!;
    boss.surgeTicksLeft = 20;
    boss.kbResist = 0.95;
    boss.hp = 258;
    boss.shield = 120;
    state.turret.overheated = false;
    state.turret.heat = 0;
    state.turret.overheatExtraLockTicks = 0;
    state.turret.fireCooldown = 0;

    const yBeforeBlast = boss.y;
    const blastEvs = stepSim(state, { aimX: HIGHWAY_LANES[4]!, aimY: 200, holdFire: true });
    expect(blastEvs.some((e): e is OverheatEvent => e.type === 'overheat' && e.entered)).toBe(true);
    expect(blastEvs.some((e) => e.type === 'overheat_blast')).toBe(true);

    // Expected push: 180 * 0.75 * (1 - 0.95) = 6.75 px upward (minus 1 tick of surge movement = 105.6 / 60 = 1.76 px)
    const netUpwardShift = yBeforeBlast - boss.y;
    expect(netUpwardShift).toBeGreaterThan(3);
    expect(netUpwardShift).toBeLessThan(8);
  });

  it('maintains byte-identical determinism across full Tide 5 Ironspine battle and forwards presentation adapter fields', () => {
    function runTide5Battle(seed: number): {
      readonly hashes: string[];
      readonly phasesSeen: number[];
      readonly abilitiesSeen: string[];
      readonly snapshotChecks: {
        sawAura: boolean;
        sawForm2: boolean;
        sawForm3: boolean;
        sawTelegraph: boolean;
        sawTransition: boolean;
      };
    } {
      const state = createSimState(seed, {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 500,
        tideProvider: () => getDefaultTideConfig(5),
      });
      const hashes: string[] = [hashSimState(state)];
      const phasesSeen: number[] = [];
      const abilitiesSeen: string[] = [];
      const snapshotChecks = {
        sawAura: false,
        sawForm2: false,
        sawForm3: false,
        sawTelegraph: false,
        sawTransition: false,
      };

      for (let t = 0; t < 2400 && state.phase === 'combat'; t += 1) {
        const engageable = state.ashers
          .filter((a) => a.hp > 0 && a.y + a.radius > 74)
          .sort((a, b) => (a.isBoss !== b.isBoss ? (a.isBoss ? -1 : 1) : b.y - a.y));
        const target = engageable[0];
        const evs: readonly SimEvent[] = stepSim(state, {
          aimX: target?.x ?? TURRET_X,
          aimY: target?.y ?? 250,
          holdFire: target !== undefined,
        });
        hashes.push(hashSimState(state));

        const renderSnap = adaptSimStateToRenderSnapshot(state);
        const renderEvs = adaptSimEventsToRenderEvents(evs, state);
        const bossSnap = renderSnap.enemies.find((e) => e.isBoss);
        if (bossSnap) {
          if ((bossSnap.escortAuraRadius ?? 0) > 0) snapshotChecks.sawAura = true;
          if (bossSnap.formIndex === 2) snapshotChecks.sawForm2 = true;
          if (bossSnap.formIndex === 3) snapshotChecks.sawForm3 = true;
          if (bossSnap.telegraphKind !== null && bossSnap.telegraphKind !== undefined) {
            snapshotChecks.sawTelegraph = true;
          }
          if (bossSnap.phaseTransitionActive) snapshotChecks.sawTransition = true;
        }

        for (const rev of renderEvs) {
          if (rev.type === 'boss_phase_change') {
            phasesSeen.push(rev.toForm);
          } else if (rev.type === 'boss_ability') {
            abilitiesSeen.push(`${rev.abilityKind}:${rev.phase}`);
          }
        }
      }

      // Verify JSON round-trip preserves exact state hash
      const roundTripped = JSON.parse(JSON.stringify(state)) as SimState;
      expect(hashSimState(roundTripped)).toBe(hashSimState(state));

      return { hashes, phasesSeen, abilitiesSeen, snapshotChecks };
    }

    const runA = runTide5Battle(20261129);
    const runB = runTide5Battle(20261129);

    expect(runA.hashes).toEqual(runB.hashes);
    expect(runA.phasesSeen).toEqual([2, 3]);
    expect(runA.abilitiesSeen).toContain('summon:trigger');
    expect(runA.snapshotChecks.sawAura).toBe(true);
    expect(runA.snapshotChecks.sawForm2).toBe(true);
    expect(runA.snapshotChecks.sawForm3).toBe(true);
    expect(runA.snapshotChecks.sawTransition).toBe(true);
  });

  it('skips phase-transition-invulnerable Ironspine in projectile collision, pierce reservation, and ricochet targeting', () => {
    const state = createSimState(5099, {
      totalTides: 1,
      enableUpgrades: false,
      turretSpec: makePrecisionTurret({ damage: 100, pierce: 1 }),
      tideProvider: makeIronspineSoloTide([
        {
          spec: { ...DEFAULT_ASHER_SPEC, id: 'mite_left', maxHp: 500, armor: 0, speed: 0, radius: 13 },
          count: 1,
          spawnIntervalTicks: 1,
          startDelayTicks: 0,
          laneX: [TURRET_X - 55],
        },
        {
          spec: { ...DEFAULT_ASHER_SPEC, id: 'mite_right', maxHp: 500, armor: 0, speed: 0, radius: 13 },
          count: 1,
          spawnIntervalTicks: 1,
          startDelayTicks: 0,
          laneX: [TURRET_X + 55],
        },
      ]),
    });
    expect(applyUpgradeCard(state, 'ballistics-ricochet-edge')).toBe(true);

    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const boss = findBoss(state);
    const miteLeft = state.ashers.find((a) => a.kind === 'mite_left')!;
    const miteRight = state.ashers.find((a) => a.kind === 'mite_right')!;

    // Place invulnerable Phase 2 transitioning boss right between two vulnerable mites (closer to miteLeft than miteRight!)
    boss.x = TURRET_X;
    boss.y = 400;
    boss.formIndex = 2;
    boss.escortAuraRadius = 0;
    boss.escortDamageReduction = 0;
    boss.phaseTransitionTicks = 27;
    boss.shield = 0;
    miteLeft.x = TURRET_X - 36;
    miteLeft.y = 400;
    miteRight.x = TURRET_X + 36;
    miteRight.y = 400;

    // 1. Firing directly at invulnerable boss must pass straight through with ZERO hit events & ZERO bogus bounces onto mites
    const directEvents: SimEvent[] = [];
    for (let t = 0; t < 15; t += 1) {
      directEvents.push(
        ...stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 }),
      );
    }
    expect(directEvents.some((e) => e.type === 'hit')).toBe(false);
    expect(miteLeft.hp).toBe(500);
    expect(miteRight.hp).toBe(500);

    // 2. Shooting miteLeft while boss is still invulnerable must ricochet cleanly over to miteRight (90px <= searchRadius*1.15), NOT waste the bounce on boss!
    boss.phaseTransitionTicks = 27;
    state.turret.fireCooldown = 0;
    for (let t = 0; t < 20; t += 1) {
      stepSim(state, { aimX: miteLeft.x, aimY: miteLeft.y, holdFire: t === 0 });
    }
    expect(miteLeft.hp).toBeCloseTo(500 - 100 * state.cardMods.ricochetDirectDamageMult, 3);
    expect(miteRight.hp).toBeCloseTo(500 - 100 * state.cardMods.ricochetBouncedDamageMult, 3);
    expect(boss.hp).toBe(560);
  });

  it('[Quality P1-1] prevents moving ashers from walking through stationary Phase-2 Ironspine while leaving Ironspine untouched', () => {
    const state = createSimState(5101, {
      totalTides: 1,
      enableUpgrades: false,
      tideProvider: makeIronspineSoloTide([
        {
          spec: { ...DEFAULT_ASHER_SPEC, id: 'center_crawler', maxHp: 500, speed: 58, radius: 17 },
          count: 1,
          spawnIntervalTicks: 1,
          startDelayTicks: 0,
          laneX: [TURRET_X],
        },
      ]),
    });

    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const boss = findBoss(state);
    const crawler = state.ashers.find((a) => a.kind === 'center_crawler')!;

    // Place Ironspine halted at Phase 2 stopRange (y = 490, vy = 0) and a moving crawler directly behind it
    boss.formIndex = 2;
    boss.stopRange = 330;
    boss.x = TURRET_X;
    boss.y = 490;
    boss.vy = 0;
    boss.pressureCooldownTicks = 9999;
    boss.summonCooldownTicks = 9999;
    // Keep summon quota non-exhausted (< 7) while summonCooldownTicks=9999 suppresses spawns,
    // so R58-C5-2 standoff exhaustion advance stays inactive during this stationary obstacle test.
    boss.summonedInPhaseCount = 0;

    crawler.x = TURRET_X;
    crawler.y = boss.y - boss.radius - crawler.radius - 5;
    crawler.vy = 58;

    let minCenterDist = Number.POSITIVE_INFINITY;
    for (let t = 0; t < 75; t += 1) {
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const d = Math.hypot(crawler.x - boss.x, crawler.y - boss.y);
      if (d < minCenterDist) {
        minCenterDist = d;
      }
    }

    // Stationary boss stays strictly anchored at (270, 490) while moving crawler steers around without overlapping
    expect(boss.x).toBe(TURRET_X);
    expect(boss.y).toBe(490);
    expect(minCenterDist).toBeGreaterThanOrEqual((boss.radius + crawler.radius) * 0.9);
  });

  it('[Quality P1-2] keeps Ironspine Phase 2 summoned ash-mites overlap-free near road walls and defense line', () => {
    // Case A: Boss hugged against left road wall (x = 50 + 28.5 = 78.5, y = 300)
    const wallState = createSimState(5102, {
      totalTides: 1,
      enableUpgrades: false,
      turretSpec: makePrecisionTurret({ damage: 9999 }),
      tideProvider: makeIronspineSoloTide(),
    });
    stepSim(wallState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const wallBoss = findBoss(wallState);
    wallBoss.x = 78.5;
    wallBoss.y = 300;
    wallBoss.shield = 0;

    for (let t = 0; t < 15; t += 1) {
      stepSim(wallState, { aimX: wallBoss.x, aimY: wallBoss.y, holdFire: t === 0 });
      if (wallBoss.formIndex === 2) break;
    }
    const wallMites = wallState.ashers.filter((a) => !a.isBoss);
    expect(wallMites.length).toBe(3);
    for (let i = 0; i < wallMites.length; i += 1) {
      const m = wallMites[i]!;
      expect(Math.hypot(m.x - wallBoss.x, m.y - wallBoss.y)).toBeGreaterThanOrEqual(
        (wallBoss.radius + m.radius) * 0.95,
      );
      for (let j = i + 1; j < wallMites.length; j += 1) {
        const n = wallMites[j]!;
        expect(Math.hypot(m.x - n.x, m.y - n.y)).toBeGreaterThanOrEqual(
          (m.radius + n.radius) * 0.95,
        );
      }
    }

    // Case B: Boss near defenseLineY (y = 770) when entering Phase 2 -> mites must not spawn inside boss
    const defState = createSimState(5103, {
      totalTides: 1,
      enableUpgrades: false,
      turretSpec: makePrecisionTurret({ damage: 9999 }),
      tideProvider: makeIronspineSoloTide(),
    });
    stepSim(defState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const defBoss = findBoss(defState);
    defBoss.x = TURRET_X;
    defBoss.y = 770;
    defBoss.shield = 0;

    for (let t = 0; t < 15; t += 1) {
      stepSim(defState, { aimX: defBoss.x, aimY: defBoss.y, holdFire: t === 0 });
      if (defBoss.formIndex === 2) break;
    }
    const defMites = defState.ashers.filter((a) => !a.isBoss);
    expect(defMites.length).toBe(3);
    for (const m of defMites) {
      expect(Math.hypot(m.x - defBoss.x, m.y - defBoss.y)).toBeGreaterThanOrEqual(
        (defBoss.radius + m.radius) * 0.95,
      );
    }
  });

  it('[Quality P2-2] resumes advancing non-Tidebringer stopRange ashers after knockback above stopY', () => {
    const state = createSimState(5104, {
      totalTides: 1,
      enableUpgrades: false,
      tideProvider: () => ({
        tide: 1,
        name: '远程驻停击退恢复测试',
        isBossTide: false,
        intermissionTicks: 0,
        groups: [
          {
            spec: {
              ...DEFAULT_ASHER_SPEC,
              id: 'spitter_unit',
              archetype: 'spitter',
              maxHp: 200,
              speed: 60,
              stopRange: 495,
            },
            count: 1,
            spawnIntervalTicks: 1,
            startDelayTicks: 0,
            laneX: [TURRET_X],
          },
        ],
      }),
    });

    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const spitter = state.ashers[0]!;
    const stopY = DEFENSE_LINE_Y - 495; // 325
    spitter.y = stopY - 1;
    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(spitter.y).toBe(stopY);
    expect(spitter.vy).toBe(0);

    // Simulate overheat_blast knocking the halted spitter back to y = 200 (< stopY)
    spitter.y = 200;
    for (let t = 0; t < 30; t += 1) {
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    }
    expect(spitter.vy).toBeGreaterThan(0);
    expect(spitter.y).toBeGreaterThan(220);
  });

  it('emits boss_warning at tick 60 on Tide 5, drives RenderSnapshot warning progress 0->1, and parts center-lane escorts before Boss arrives', () => {
    const state = createSimState(5201, {
      totalTides: 5,
      enableUpgrades: false,
      maxHp: 10_000,
      tideProvider: () => getDefaultTideConfig(5),
    });

    const warnings: BossWarningEvent[] = [];
    const renderWarnings: ReturnType<typeof adaptSimEventsToRenderEvents> = [];
    const progressSamples: number[] = [];
    let progressAtTick60 = -1;
    let progressAtTick120 = -1;
    let progressAtTick180 = -1;
    let warningActiveBefore60 = false;
    let warningActiveAt181 = true;

    for (let t = 0; t < 181; t += 1) {
      const evs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const snap = adaptSimStateToRenderSnapshot(state);
      const rev = adaptSimEventsToRenderEvents(evs, state);

      for (const e of evs) {
        if (e.type === 'boss_warning') {
          warnings.push(e);
        }
      }
      for (const r of rev) {
        if (r.type === 'boss_warning') {
          renderWarnings.push(r);
        }
      }

      if (state.tick < 60 && snap.bossWarningActive) {
        warningActiveBefore60 = true;
      }
      if (state.tick >= 60 && state.tick <= 180) {
        expect(snap.bossWarningActive).toBe(true);
        expect(snap.bossWarningName).toBe('铁脊执潮者');
        expect(snap.bossCorridorCenterX).toBe(TURRET_X);
        expect(snap.bossCorridorHalfWidth).toBe(BOSS_CORRIDOR_HALF_WIDTH);
        progressSamples.push(snap.bossWarningProgress ?? -1);
        if (state.tick === 60) {
          progressAtTick60 = snap.bossWarningProgress ?? -1;
        } else if (state.tick === 120) {
          progressAtTick120 = snap.bossWarningProgress ?? -1;
        } else if (state.tick === 180) {
          progressAtTick180 = snap.bossWarningProgress ?? -1;
        }
      }
      if (state.tick === 181) {
        warningActiveAt181 = Boolean(snap.bossWarningActive);
      }
    }

    expect(warningActiveBefore60).toBe(false);
    expect(warnings.length).toBe(1);
    expect(warnings[0]).toEqual({
      type: 'boss_warning',
      tick: 60,
      tide: 5,
      name: '铁脊执潮者',
      leadTicks: BOSS_WARNING_LEAD_TICKS,
      corridorCenterX: TURRET_X,
      corridorHalfWidth: BOSS_CORRIDOR_HALF_WIDTH,
    });
    expect(renderWarnings).toEqual([
      {
        type: 'boss_warning',
        tide: 5,
        name: '铁脊执潮者',
        leadTicks: BOSS_WARNING_LEAD_TICKS,
        corridorCenterX: TURRET_X,
        corridorHalfWidth: BOSS_CORRIDOR_HALF_WIDTH,
      },
    ]);
    expect(progressAtTick60).toBe(0);
    expect(progressAtTick120).toBeCloseTo(0.5, 6);
    expect(progressAtTick180).toBe(1);
    for (let i = 1; i < progressSamples.length; i += 1) {
      expect(progressSamples[i]!).toBeGreaterThan(progressSamples[i - 1]!);
    }
    expect(warningActiveAt181).toBe(false);

    // Every moving Tide 5 escort in y < 520 has parted out of the center corridor before Boss spawns at tick 181
    const boss = findBoss(state);
    expect(isBossEntering(boss)).toBe(true);
    expect(isBossCorridorActive(state)).toBe(true);
    const escorts = state.ashers.filter((a) => !a.isBoss && a.y < 520);
    expect(escorts.length).toBeGreaterThan(0);
    for (const escort of escorts) {
      expect(Math.abs(escort.x - TURRET_X)).toBeGreaterThanOrEqual(BOSS_CORRIDOR_HALF_WIDTH);
      expect(escort.x).toBeGreaterThanOrEqual(ROAD_LEFT + escort.radius - 1e-6);
      expect(escort.x).toBeLessThanOrEqual(ROAD_RIGHT - escort.radius + 1e-6);
    }

    // Verify center-lane escorts (x=270), outer-flank spawn shifting, stationary dummy safety, and y >= 520 non-displacement
    const customState = createSimState(5202, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 10_000,
      tideProvider: makeIronspineSoloTide(
        [
          {
            spec: { ...DEFAULT_ASHER_SPEC, id: 'center_early', speed: 40, radius: 17 },
            count: 2,
            spawnIntervalTicks: 10,
            startDelayTicks: 10,
            laneX: [TURRET_X, TURRET_X],
          },
          {
            spec: { ...DEFAULT_ASHER_SPEC, id: 'stationary_center', speed: 0, radius: 17 },
            count: 1,
            spawnIntervalTicks: 1,
            startDelayTicks: 10,
            laneX: [TURRET_X],
          },
          {
            spec: { ...DEFAULT_ASHER_SPEC, id: 'deep_center', speed: 40, radius: 17 },
            count: 1,
            spawnIntervalTicks: 1,
            startDelayTicks: 10,
            laneX: [TURRET_X],
          },
          {
            spec: { ...DEFAULT_ASHER_SPEC, id: 'warning_shifted', speed: 40, radius: 17 },
            count: 6,
            spawnIntervalTicks: 25,
            startDelayTicks: 90,
            laneX: [TURRET_X, TURRET_X + 35, TURRET_X - 45, TURRET_X, TURRET_X + 60, TURRET_X - 60],
          },
        ],
        180,
      ),
    });

    const shiftedSpawnXs: number[] = [];
    const seenShiftedIds = new Set<number>();

    for (let t = 0; t < 225; t += 1) {
      stepSim(customState, { aimX: TURRET_X, aimY: 200, holdFire: false });
      if (customState.tick === 25) {
        // Place stationary_center at y=220 and deep_center at y=540 (>= 520)
        const stationary = customState.ashers.find((a) => a.kind === 'stationary_center')!;
        const deep = customState.ashers.find((a) => a.kind === 'deep_center')!;
        stationary.x = TURRET_X;
        stationary.y = 220;
        deep.x = TURRET_X;
        deep.y = 540;
      }
      for (const a of customState.ashers) {
        if (a.kind === 'warning_shifted' && !seenShiftedIds.has(a.id)) {
          seenShiftedIds.add(a.id);
          shiftedSpawnXs.push(a.x);
        }
      }
    }

    // Center-lane moving escorts parted symmetrically outward to >= 95px from center (one left, one right by id % 2)
    const partedCenter = customState.ashers.filter((a) => a.kind === 'center_early');
    expect(partedCenter.length).toBe(2);
    for (const c of partedCenter) {
      expect(Math.abs(c.x - TURRET_X)).toBeGreaterThanOrEqual(BOSS_CORRIDOR_HALF_WIDTH);
    }
    expect(partedCenter.some((c) => c.x < TURRET_X - BOSS_CORRIDOR_HALF_WIDTH)).toBe(true);
    expect(partedCenter.some((c) => c.x > TURRET_X + BOSS_CORRIDOR_HALF_WIDTH)).toBe(true);

    // Stationary center target and deep (y >= 520) asher remain strictly untouched laterally
    const stationary = customState.ashers.find((a) => a.kind === 'stationary_center')!;
    expect(stationary.x).toBe(TURRET_X);
    const deep = customState.ashers.find((a) => a.kind === 'deep_center');
    if (deep) {
      expect(deep.x).toBe(TURRET_X);
    }

    // All 6 center-corridor spawns (4 during warning + 2 during Boss entrance) shifted cleanly to outer flank lanes
    expect(shiftedSpawnXs.length).toBe(6);
    for (const sx of shiftedSpawnXs) {
      expect(sx === HIGHWAY_LANES[0] || sx === HIGHWAY_LANES[4]).toBe(true);
    }
    // spawnedCount before warning_shifted[0..3] = 4,5,6,7 (even,odd,even,odd), then Boss spawns at 8, so warning_shifted[4..5] = 9,10 (odd,even)
    expect(shiftedSpawnXs).toEqual([
      HIGHWAY_LANES[0],
      HIGHWAY_LANES[4],
      HIGHWAY_LANES[0],
      HIGHWAY_LANES[4],
      HIGHWAY_LANES[4],
      HIGHWAY_LANES[0],
    ]);
  });

  it('guards Boss entrance until y >= BOSS_ENGAGE_Y (148) with 1.9x speed, full invulnerability, paused abilities, and permanent post-arrival engagement', () => {
    const state = createSimState(5203, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 10_000,
      turretSpec: makePrecisionTurret({
        damage: 100,
        pierce: 1,
        fireRate: 15,
        heatPerShot: 0,
      }),
      tideProvider: makeIronspineSoloTide(
        [
          {
            spec: { ...DEFAULT_ASHER_SPEC, id: 'mite_left', maxHp: 500, armor: 0, speed: 0, radius: 13 },
            count: 1,
            spawnIntervalTicks: 1,
            startDelayTicks: 0,
            laneX: [TURRET_X - 55],
          },
          {
            spec: { ...DEFAULT_ASHER_SPEC, id: 'mite_right', maxHp: 500, armor: 0, speed: 0, radius: 13 },
            count: 1,
            spawnIntervalTicks: 1,
            startDelayTicks: 0,
            laneX: [TURRET_X + 55],
          },
        ],
        0,
      ),
    });
    expect(applyUpgradeCard(state, 'ballistics-ricochet-edge')).toBe(true);
    expect(applyUpgradeCard(state, 'chassis-overheat-blast')).toBe(true);

    // Tick 1: spawns Boss at y = -28.5 with entranceActive = true and 1.9x march-in velocity
    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const boss = findBoss(state);
    const miteLeft = state.ashers.find((a) => a.kind === 'mite_left')!;
    const miteRight = state.ashers.find((a) => a.kind === 'mite_right')!;

    expect(boss.y).toBe(-boss.radius);
    expect(boss.entranceComplete).toBe(false);
    expect(isBossEntering(boss)).toBe(true);
    expect(boss.vy).toBeCloseTo(boss.speed * BOSS_ENTRANCE_SPEED_MULT, 6);
    expect(adaptSimStateToRenderSnapshot(state).enemies.find((e) => e.isBoss)?.entranceActive).toBe(
      true,
    );

    // Verify abilities stay paused while entering (even with synthetic active cooldowns)
    boss.pressureCooldownTicks = 5;
    boss.summonCooldownTicks = 5;

    // Advance Boss to y = 100 (past TOP_ENGAGE_Y=74 so y + 28.5 = 128.5 > 74, still < BOSS_ENGAGE_Y=148)
    boss.y = 100;
    miteLeft.x = TURRET_X - 36;
    miteLeft.y = 115;
    miteRight.x = TURRET_X + 36;
    miteRight.y = 115;

    // 1. Direct continuous firing at entering Boss: 0 hits, 0 damage, advances at exact 1.9x speed, cooldowns stay paused!
    let hitsWhileEntering = 0;
    const yStart = boss.y;
    for (let t = 0; t < 20; t += 1) {
      const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: true });
      hitsWhileEntering += evs.filter((e) => e.type === 'hit' && e.targetId === boss.id).length;
      expect(isBossEntering(boss)).toBe(true);
      expect(boss.entranceComplete).toBe(false);
      expect(boss.pressureCooldownTicks).toBe(5);
      expect(boss.summonCooldownTicks).toBe(5);
    }
    expect(hitsWhileEntering).toBe(0);
    expect(boss.hp).toBe(560);
    expect(boss.shield).toBe(157);
    // 20 ticks * (30 * 1.9 / 60) = 20 * 0.95 = 19 px
    expect(boss.y).toBeCloseTo(yStart + 20 * ((boss.speed * BOSS_ENTRANCE_SPEED_MULT) / TICK_RATE), 4);

    // 2. Shooting miteLeft while entering Boss sits directly between mites ricochets over to miteRight (0 bounce wasted on Boss!)
    state.projectiles = [];
    state.turret.fireCooldown = 0;
    for (let t = 0; t < 15; t += 1) {
      stepSim(state, { aimX: miteLeft.x, aimY: miteLeft.y, holdFire: t === 0 });
    }
    expect(miteLeft.hp).toBeCloseTo(500 - 100 * state.cardMods.ricochetDirectDamageMult, 3);
    expect(miteRight.hp).toBeCloseTo(500 - 100 * state.cardMods.ricochetBouncedDamageMult, 3);
    expect(boss.hp).toBe(560);
    expect(boss.shield).toBe(157);

    // 3. Even a full-road overheat_blast skips entering Boss completely (0 damage, 0 knockback)
    state.cardMods.overheatBlastRadius = 2000;
    state.turret.spec = { ...state.turret.spec, heatPerShot: 100, maxHeat: 100 };
    state.turret.heat = 0;
    state.turret.overheated = false;
    state.turret.fireCooldown = 0;
    state.projectiles = [];
    const yBeforeBlast = boss.y;
    expect(yBeforeBlast).toBeLessThan(BOSS_ENGAGE_Y - 2);
    const blastEvs = stepSim(state, { aimX: HIGHWAY_LANES[0]!, aimY: 200, holdFire: true });
    expect(blastEvs.some((e) => e.type === 'overheat_blast')).toBe(true);
    expect(blastEvs.some((e) => e.type === 'hit' && e.targetId === boss.id)).toBe(false);
    expect(boss.shield).toBe(157);
    expect(boss.hp).toBe(560);
    expect(boss.y).toBeGreaterThan(yBeforeBlast); // Kept advancing, not knocked back!

    // Clear blast overheat & mites, advance Boss until crossing BOSS_ENGAGE_Y (148)
    state.ashers = state.ashers.filter((a) => a.isBoss);
    state.projectiles = [];
    state.turret.overheated = false;
    state.turret.overheatExtraLockTicks = 0;
    state.turret.heat = 0;
    state.turret.spec = { ...state.turret.spec, heatPerShot: 0 };

    let arrivedTick = -1;
    for (let t = 0; t < 60; t += 1) {
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      if (boss.entranceComplete === true) {
        arrivedTick = state.tick;
        break;
      }
    }
    expect(arrivedTick).toBeGreaterThan(0);
    expect(boss.y).toBe(getBossEngageY(boss));
    expect(boss.y - boss.radius).toBeGreaterThanOrEqual(108);
    expect(boss.entranceComplete).toBe(true);
    expect(isBossEntering(boss)).toBe(false);
    expect(boss.vy).toBe(boss.speed);
    expect(adaptSimStateToRenderSnapshot(state).enemies.find((e) => e.isBoss)?.entranceActive).toBe(
      false,
    );

    // 4. Immediately takes full hits cleanly on arrival!
    state.turret.fireCooldown = 0;
    let firstPostArrivalHit: HitEvent | undefined;
    for (let t = 0; t < 15 && !firstPostArrivalHit; t += 1) {
      const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
      firstPostArrivalHit = evs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === boss.id);
    }
    expect(firstPostArrivalHit).toBeDefined();
    expect(boss.shield).toBeLessThan(157);

    // 5. Even if knocked back slightly above BOSS_ENGAGE_Y later, Boss stays permanently engaged!
    boss.y = BOSS_ENGAGE_Y - 18;
    expect(boss.entranceComplete).toBe(true);
    expect(isBossEntering(boss)).toBe(false);
    expect(adaptSimStateToRenderSnapshot(state).enemies.find((e) => e.isBoss)?.entranceActive).toBe(
      false,
    );
    const shieldBeforeKnockbackShot = boss.shield;
    state.turret.fireCooldown = 0;
    let knockedBackHit: HitEvent | undefined;
    for (let t = 0; t < 15 && !knockedBackHit; t += 1) {
      const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
      knockedBackHit = evs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === boss.id);
    }
    expect(knockedBackHit).toBeDefined();
    expect(boss.shield).toBeLessThan(shieldBeforeKnockbackShot);
  });

  it('hashes all boss warning and entrance fields deterministically with JSON round-trip equality', () => {
    const runWarningAndEntrance = (seed: number) => {
      const state = createSimState(seed, {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 10_000,
        tideProvider: () => getDefaultTideConfig(5),
      });
      const hashes: string[] = [hashSimState(state)];
      for (let t = 0; t < 400; t += 1) {
        stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: t >= 220 });
        hashes.push(hashSimState(state));
        if (state.tick === 120 || state.tick === 250) {
          // Verify JSON round-trip preserves exact hash mid-warning (120) and mid-entrance (250)
          const cloned = JSON.parse(JSON.stringify(state)) as SimState;
          expect(hashSimState(cloned)).toBe(hashSimState(state));
        }
      }
      return { state, hashes };
    };

    const a = runWarningAndEntrance(5204);
    const b = runWarningAndEntrance(5204);
    expect(a.hashes).toEqual(b.hashes);

    // Mutating each new field must alter hashSimState
    const probe = createSimState(5205, {
      totalTides: 1,
      enableUpgrades: false,
      tideProvider: makeIronspineSoloTide([], 0),
    });
    stepSim(probe, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const baseHash = hashSimState(probe);

    const diffTicks = JSON.parse(JSON.stringify(probe)) as SimState;
    diffTicks.tideState.bossWarningTicksLeft = 42;
    expect(hashSimState(diffTicks)).not.toBe(baseHash);

    const diffName = JSON.parse(JSON.stringify(probe)) as SimState;
    diffName.tideState.bossWarningName = '铁脊执潮者';
    expect(hashSimState(diffName)).not.toBe(baseHash);

    const diffEmitted = JSON.parse(JSON.stringify(probe)) as SimState;
    diffEmitted.tideState.bossWarningEmitted = true;
    expect(hashSimState(diffEmitted)).not.toBe(baseHash);

    const diffEntrance = JSON.parse(JSON.stringify(probe)) as SimState;
    diffEntrance.ashers.find((x) => x.isBoss)!.entranceComplete = true;
    expect(hashSimState(diffEntrance)).not.toBe(baseHash);
  });

  it('[Audit BUG 1 P1] steers moving ashers around wall-side stationary obstacles without pinning deadlock or sprinter bulldoze overlap', () => {
    // Case A: Halted Phase-2 Ironspine Boss near left wall (x = 95, r = 28.5) + crawler approaching on narrow left side (x = 88, r = 17)
    const crawlerState = createSimState(5301, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 10_000,
      tideProvider: makeIronspineSoloTide([
        {
          spec: { ...DEFAULT_ASHER_SPEC, id: 'left_crawler', maxHp: 500, speed: 58, radius: 17 },
          count: 1,
          spawnIntervalTicks: 1,
          startDelayTicks: 0,
          laneX: [88],
        },
      ]),
    });
    stepSim(crawlerState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const bossA = findBoss(crawlerState);
    const crawler = crawlerState.ashers.find((a) => a.kind === 'left_crawler')!;
    bossA.entranceComplete = true;
    bossA.formIndex = 2;
    bossA.stopRange = DEFENSE_LINE_Y - 360;
    bossA.x = 95;
    bossA.y = 360;
    bossA.vy = 0;
    bossA.pressureCooldownTicks = 9999;
    bossA.summonCooldownTicks = 9999;
    // Keep summon quota non-exhausted (< 7) while summonCooldownTicks=9999 suppresses spawns,
    // so R58-C5-2 standoff exhaustion advance stays inactive during this wall-side steering test.
    bossA.summonedInPhaseCount = 0;

    crawler.x = 88;
    crawler.y = 300;
    crawler.vy = 58;

    let minCrawlerDist = Number.POSITIVE_INFINITY;
    for (let t = 0; t < 240; t += 1) {
      stepSim(crawlerState, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const d = Math.hypot(crawler.x - bossA.x, crawler.y - bossA.y);
      if (d < minCrawlerDist) minCrawlerDist = d;
    }
    expect(bossA.x).toBe(95);
    expect(bossA.y).toBe(360);
    // Crawler must steer right around Boss and advance well past y = 420 (not pinned dead at y = 326.85)
    expect(crawler.y).toBeGreaterThan(420);
    expect(minCrawlerDist).toBeGreaterThanOrEqual((bossA.radius + crawler.radius) * 0.9);

    // Case B: Halted spitter near left wall (x = 95, r = 17) + armored (x = 85, r = 20, speed = 44)
    const armoredState = createSimState(5302, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 10_000,
      tideProvider: () => ({
        tide: 1,
        name: '靠墙静止绕行测试',
        isBossTide: false,
        intermissionTicks: 0,
        groups: [
          {
            spec: { ...DEFAULT_ASHER_SPEC, id: 'wall_spitter', archetype: 'spitter', maxHp: 500, speed: 50, radius: 17, stopRange: DEFENSE_LINE_Y - 520 },
            count: 1,
            spawnIntervalTicks: 1,
            startDelayTicks: 0,
            laneX: [95],
          },
          {
            spec: { ...DEFAULT_ASHER_SPEC, id: 'wall_armored', archetype: 'armored', maxHp: 500, speed: 44, radius: 20 },
            count: 1,
            spawnIntervalTicks: 1,
            startDelayTicks: 0,
            laneX: [85],
          },
        ],
      }),
    });
    stepSim(armoredState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const spitter = armoredState.ashers.find((a) => a.kind === 'wall_spitter')!;
    const armored = armoredState.ashers.find((a) => a.kind === 'wall_armored')!;
    spitter.x = 95;
    spitter.y = 520;
    spitter.vy = 0;
    armored.x = 85;
    armored.y = 460;
    armored.vy = 44;

    for (let t = 0; t < 240; t += 1) {
      stepSim(armoredState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    }
    expect(spitter.x).toBe(95);
    expect(spitter.y).toBe(520);
    expect(armored.y).toBeGreaterThan(570);

    // Case C: Fast sprinter (r = 14, speed = 96) approaching Boss (x = 95, y = 360) from x = 88 must NOT bulldoze through Boss hitbox
    const sprinterState = createSimState(5303, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 10_000,
      tideProvider: makeIronspineSoloTide([
        {
          spec: { ...DEFAULT_ASHER_SPEC, id: 'left_sprinter', archetype: 'sprinter', maxHp: 500, speed: 96, radius: 14 },
          count: 1,
          spawnIntervalTicks: 1,
          startDelayTicks: 0,
          laneX: [88],
        },
      ]),
    });
    stepSim(sprinterState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const bossC = findBoss(sprinterState);
    const sprinter = sprinterState.ashers.find((a) => a.kind === 'left_sprinter')!;
    bossC.entranceComplete = true;
    bossC.formIndex = 2;
    bossC.stopRange = DEFENSE_LINE_Y - 360;
    bossC.x = 95;
    bossC.y = 360;
    bossC.vy = 0;
    bossC.pressureCooldownTicks = 9999;
    bossC.summonCooldownTicks = 9999;
    // Keep summon quota non-exhausted (< 7) while summonCooldownTicks=9999 suppresses spawns,
    // so R58-C5-2 standoff exhaustion advance stays inactive during this sprinter steering test.
    bossC.summonedInPhaseCount = 0;

    sprinter.x = 88;
    sprinter.y = 300;
    sprinter.vy = 96;

    let minSprinterDist = Number.POSITIVE_INFINITY;
    for (let t = 0; t < 150; t += 1) {
      stepSim(sprinterState, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const d = Math.hypot(sprinter.x - bossC.x, sprinter.y - bossC.y);
      if (d < minSprinterDist) minSprinterDist = d;
    }
    expect(sprinter.y).toBeGreaterThan(420);
    expect(minSprinterDist).toBeGreaterThanOrEqual((bossC.radius + sprinter.radius) * 0.9);
  });

  it('[e738cc6 Horde Wiring] consumes TIDES data (T10>=50, T20>=100 concurrent), splits fissure-husk into 3 ash-mites, and fires ranged ember-spitter attacks deterministically', () => {
    // 1. Verify T10 >= 50 and T20 >= 100 concurrent ashers in live sim
    for (const [tideNum, minPeak] of [[10, 50], [20, 100]] as const) {
      const s = createSimState(6000 + tideNum, {
        totalTides: 1,
        maxHp: 100_000,
        enableUpgrades: false,
        tideProvider: () => ({ ...getDefaultTideConfig(tideNum), tide: 1, intermissionTicks: 0 }),
      });
      let peak = 0;
      for (let t = 0; t < 1500 && s.phase === 'combat'; t += 1) {
        stepSim(s, { aimX: TURRET_X, aimY: 200, holdFire: false });
        if (s.ashers.length > peak) peak = s.ashers.length;
      }
      expect(peak).toBeGreaterThanOrEqual(minPeak);
    }

    // 2. Verify fissure-husk splits into 3 overlap-free ash-mites on death, updates totalToSpawn, and blocks premature tide clear
    const splitState = createSimState(6101, {
      totalTides: 1,
      enableUpgrades: false,
      turretSpec: makePrecisionTurret({ damage: 500 }),
      tideProvider: () => ({
        tide: 1,
        name: '分裂测试',
        isBossTide: false,
        intermissionTicks: 0,
        groups: [
          {
            spec: { ...DEFAULT_ASHER_SPEC, id: 'fissure-husk', archetype: 'splitter', maxHp: 46, speed: 34.5, radius: 15, splitIntoId: 'ash-mite', splitCount: 3 },
            count: 1,
            spawnIntervalTicks: 1,
            startDelayTicks: 0,
            laneX: [TURRET_X],
          },
        ],
      }),
    });
    stepSim(splitState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const husk = splitState.ashers[0]!;
    husk.y = 320;
    for (let t = 0; t < 15 && splitState.ashers.some((a) => a.id === husk.id); t += 1) {
      stepSim(splitState, { aimX: husk.x, aimY: husk.y, holdFire: t === 0 });
    }
    const splitMites = splitState.ashers.filter((a) => a.kind === 'ash-mite');
    expect(splitMites.length).toBe(3);
    expect(splitState.tideState.totalToSpawn).toBe(4);
    expect(splitState.phase).toBe('combat');
    for (let i = 0; i < splitMites.length; i += 1) {
      for (let j = i + 1; j < splitMites.length; j += 1) {
        const a = splitMites[i]!;
        const b = splitMites[j]!;
        expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThanOrEqual((a.radius + b.radius) * 0.9);
      }
    }

    // 3. Verify ember-spitter halts at stopY and fires ranged turret_hit every 2.5s deterministically
    const spitState = createSimState(6102, {
      totalTides: 1,
      maxHp: 100,
      enableUpgrades: false,
      tideProvider: () => ({
        tide: 1,
        name: '吐酸测试',
        isBossTide: false,
        intermissionTicks: 0,
        groups: [
          {
            spec: { ...DEFAULT_ASHER_SPEC, id: 'ember-spitter', archetype: 'spitter', maxHp: 32, speed: 48, radius: 14, contactDamage: 4, stopRange: 495, attackCooldownSec: 2.5 },
            count: 1,
            spawnIntervalTicks: 1,
            startDelayTicks: 0,
            laneX: [TURRET_X],
          },
        ],
      }),
    });
    stepSim(spitState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const spitter = spitState.ashers[0]!;
    spitter.y = DEFENSE_LINE_Y - 495;
    let rangedHits = 0;
    for (let t = 0; t < 240; t += 1) {
      const evs = stepSim(spitState, { aimX: TURRET_X, aimY: 200, holdFire: false });
      rangedHits += evs.filter((e) => e.type === 'turret_hit').length;
    }
    expect(rangedHits).toBeGreaterThanOrEqual(2);
    expect(spitState.hp).toBe(100 - rangedHits * 4);
    expect(hashSimState(JSON.parse(JSON.stringify(spitState)) as SimState)).toBe(hashSimState(spitState));

    // 4. pendingSpawns hash includes splitIntoId/splitCount/attackCooldownSec and getTideHpScale scales past Tide 20
    const pendingState = createSimState(6103, {
      totalTides: 25,
      tideProvider: (t) => getDefaultTideConfig(t),
    });
    const basePendingHash = hashSimState(pendingState);
    expect(pendingState.tideState.pendingSpawns.length).toBeGreaterThan(0);
    const clonedPending = JSON.parse(JSON.stringify(pendingState)) as SimState;
    const firstPending = clonedPending.tideState.pendingSpawns[0]!;
    clonedPending.tideState.pendingSpawns[0] = {
      ...firstPending,
      spec: {
        ...firstPending.spec,
        splitCount: 3,
        splitIntoId: 'ash-mite',
        attackCooldownSec: 2.5,
      },
    };
    expect(hashSimState(clonedPending)).not.toBe(basePendingHash);
    expect(getTideHpScale(21)).toBeCloseTo(1.68, 6);
    expect(getTideHpScale(25)).toBeCloseTo(2.0, 6);
  });

  it('[Audit 2afaf20 P1-2] aligns colossal Boss sim hitbox (44px+) 1:1 with visual hull so aiming at visible shoulder (dx=+-38px) hits 11/11 shots', () => {
    const expectedRadiusByTide: Readonly<Record<number, number>> = {
      5: 44,
      10: 46,
      15: 49,
      20: 51,
    };
    for (const bossTide of [5, 10, 15, 20] as const) {
      const spec = makeWardenSpec(bossTide);
      expect(spec.radius).toBe(expectedRadiusByTide[bossTide]);
      expect(spec.radius).toBeGreaterThanOrEqual(44);
      expect(computeBossVisualRadius(spec.radius)).toBe(spec.radius);
    }

    for (const dx of [38, -38] as const) {
      const state = createSimState(6200 + (dx > 0 ? 1 : 2), {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 10_000,
        turretSpec: makePrecisionTurret({
          damage: 10,
          projectileRadius: 5,
          spreadRad: 0,
          fireRate: 12,
        }),
        tideProvider: makeIronspineSoloTide(),
      });

      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const boss = findBoss(state);
      boss.entranceComplete = true;
      boss.x = TURRET_X;
      boss.y = 320;
      boss.speed = 0;
      boss.vy = 0;
      boss.pressureCooldownTicks = 9999;
      boss.summonCooldownTicks = 9999;

      let shotsFired = 0;
      let hitsLanded = 0;
      for (let t = 0; t < 200 && shotsFired < 11; t += 1) {
        const shouldFire = state.turret.fireCooldown <= 0;
        const evs = stepSim(state, { aimX: boss.x + dx, aimY: boss.y, holdFire: shouldFire });
        shotsFired += evs.filter((e) => e.type === 'fire').length;
        hitsLanded += evs.filter((e) => e.type === 'hit' && e.targetId === boss.id).length;
      }
      // Flush any in-flight projectiles
      for (let t = 0; t < 15; t += 1) {
        const evs = stepSim(state, { aimX: boss.x + dx, aimY: boss.y, holdFire: false });
        hitsLanded += evs.filter((e) => e.type === 'hit' && e.targetId === boss.id).length;
      }

      expect(shotsFired).toBe(11);
      expect(
        hitsLanded,
        `Shoulder aim dx=${dx}px landed ${hitsLanded}/11 hits against boss.radius=${boss.radius}`,
      ).toBe(11);
    }
  });

  it('[Audit 2afaf20 P2-A] stepTidebringerAbilities performs zero Array.prototype.slice allocations on non-Boss tides', () => {
    const state = createSimState(6203, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 10_000,
      tideProvider: () => ({ ...getDefaultTideConfig(3), tide: 1, intermissionTicks: 0 }),
    });

    // Advance until multiple non-boss ashers are active on screen
    for (let t = 0; t < 180; t += 1) {
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    }
    expect(state.ashers.length).toBeGreaterThan(5);
    expect(state.ashers.some((a) => a.tidebringerId !== undefined)).toBe(false);

    const sliceSpy = vi.spyOn(state.ashers, 'slice');
    try {
      for (let t = 0; t < 60; t += 1) {
        stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      }
      expect(sliceSpy).not.toHaveBeenCalled();
    } finally {
      sliceSpy.mockRestore();
    }
  });

  it('[Audit 2afaf20 P2-B] ranged ember-spitter acid hit increments breachedInTide and breaks tide-blood-surge cleanClear without falsely maxing tideProgress', () => {
    const state = createSimState(6204, {
      totalTides: 2,
      maxHp: 100,
      enableUpgrades: true,
      turretSpec: makePrecisionTurret({ damage: 500 }),
      tideProvider: (tide) => ({
        tide,
        name: `酸吐破无伤测试第 ${tide} 潮`,
        isBossTide: false,
        intermissionTicks: 0,
        groups: [
          {
            spec: {
              ...DEFAULT_ASHER_SPEC,
              id: 'ember-spitter',
              archetype: 'spitter',
              maxHp: 40,
              speed: 48,
              radius: 14,
              contactDamage: 4,
              stopRange: 495,
              attackCooldownSec: 1.0,
            },
            count: 1,
            spawnIntervalTicks: 1,
            startDelayTicks: 0,
            laneX: [TURRET_X],
          },
        ],
      }),
    });
    expect(applyUpgradeCard(state, 'tide-blood-surge')).toBe(true);

    // Spawn spitter and place it halted at stopY so it fires ranged acid at the defense line
    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const spitter = state.ashers[0]!;
    spitter.y = DEFENSE_LINE_Y - 495;
    spitter.vy = 0;

    // Compute exact ranged acid hit count needed to exceed tide-blood-surge clean-clear hull loss cap
    const perHitDamage = Math.max(1, Math.round(4 * state.cardMods.breachDamageMultiplier));
    const cleanClearCap = state.maxHp * state.cardMods.cleanClearMaxHullLossRatio;
    const hitsToBreakCleanClear = Math.floor(cleanClearCap / perHitDamage) + 1;
    let spitHitCount = 0;
    for (let t = 0; t < hitsToBreakCleanClear * 90 + 60 && spitHitCount < hitsToBreakCleanClear; t += 1) {
      const evs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      if (evs.some((e) => e.type === 'turret_hit')) {
        spitHitCount += 1;
      }
    }
    expect(spitHitCount).toBe(hitsToBreakCleanClear);
    expect(state.hp).toBeLessThan(state.maxHp - cleanClearCap);
    expect(state.tideState.breachedInTide).toBe(hitsToBreakCleanClear);
    expect(state.tideState.hullLossInTide).toBeGreaterThan(cleanClearCap);
    // Spitter is still alive, so tideProgress must NOT prematurely jump to 1.0
    expect(state.ashers.length).toBe(1);
    expect(state.tideProgress).toBeLessThan(1);

    // Kill the spitter cleanly before any unit crosses defenseLineY
    for (let t = 0; t < 20 && state.phase === 'combat'; t += 1) {
      stepSim(state, { aimX: spitter.x, aimY: spitter.y, holdFire: true });
    }
    expect(state.phase).toBe('upgrade');
    expect(state.tide).toBe(1);
    // Ranged acid broke cleanClear: no overdrive bonuses and only 3 draft choices (not 4)
    expect(state.cardMods.activeTideDamageBonus).toBe(0);
    expect(state.cardMods.activeTideArmorShredBonus).toBe(0);
    expect(state.cardMods.pendingDraftChoicesCount).toBe(3);
    expect(state.upgradeChoices.length).toBe(3);
  });

  it('[Audit P1-3] preserves slag-carapace data-enemy hardness on hit and after shield break instead of wiping to 0.00', () => {
    const slagSpec = makeDataAsherSpec('slag-carapace', 1);
    const state = createSimState(7703, {
      totalTides: 1,
      enableUpgrades: false,
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        damage: 100,
        critChance: 0,
        spreadRad: 0,
        fireRate: 60,
        heatPerShot: 0,
      },
      tideProvider: () => ({
        tide: 1,
        name: '熔壳硬度测验',
        isBossTide: false,
        intermissionTicks: 0,
        groups: [
          {
            spec: slagSpec,
            count: 1,
            spawnIntervalTicks: 1,
            startDelayTicks: 0,
            laneX: [TURRET_X],
          },
        ],
      }),
    });

    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const slag = state.ashers[0]!;
    slag.y = 320;
    slag.vy = 0;
    expect(slag.hardness).toBeCloseTo(0.9, 6);

    const hitEvents: HitEvent[] = [];
    for (let t = 0; t < 40 && state.ashers.length > 0; t += 1) {
      const evs = stepSim(state, { aimX: slag.x, aimY: slag.y, holdFire: true });
      for (const ev of evs) {
        if (ev.type === 'hit' && ev.targetId === slag.id) {
          hitEvents.push(ev);
        }
      }
      if (slag.shield === 0 && hitEvents.some((e) => e.shieldDamage === 0 && e.hpDamage > 0)) {
        break;
      }
    }

    const shieldedHit = hitEvents.find((e) => e.shieldDamage > 0);
    const bodyHit = hitEvents.find((e) => e.shieldDamage === 0 && e.hpDamage > 0);
    expect(shieldedHit).toBeDefined();
    expect(bodyHit).toBeDefined();
    expect(shieldedHit!.hardness).toBeCloseTo(0.9, 5);
    expect(shieldedHit!.flashMs).toBeLessThanOrEqual(41);
    expect(bodyHit!.hardness).toBeGreaterThanOrEqual(0.65);
    expect(bodyHit!.flashMs).toBeLessThanOrEqual(55);
    expect(hashSimState(JSON.parse(JSON.stringify(state)) as SimState)).toBe(hashSimState(state));
  });

  it('[Commit #79B / R39-F5] supports O(B) optional activeBosses hook on syncTidebringerPhase1Entrance & stepTidebringerAbilities with 0 state.ashers reads on 0-boss 200-asher tides and 100% bit-identical parity', () => {
    const noopHelpers = {
      findBestLateralX: (baseX: number) => baseX,
      minClearanceToAshers: () => 50,
    };
    const noopCallbacks = {
      applyTurretHeatFlare: () => {},
      applyRangedBarrageDamage: () => {},
      summonHelpers: noopHelpers,
    };

    // 1. 200 non-boss ashers + activeBosses=[] -> EXACTLY 0 reads on state.ashers!
    const emptyBossState = createSimState(79501, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 10_000,
      tideProvider: () => ({
        tide: 1,
        name: '200灰者零首领代理测验',
        isBossTide: false,
        intermissionTicks: 0,
        groups: [],
      }),
    });
    const fodderSpec = makeDataAsherSpec('ash-dragger', 1);
    for (let i = 0; i < 200; i += 1) {
      spawnAsherFromSpec(
        emptyBossState,
        fodderSpec,
        ROAD_LEFT + 30 + (i % 10) * 38,
        [],
        180 + Math.floor(i / 10) * 26,
      );
    }
    expect(emptyBossState.ashers.length).toBe(200);

    let asherReads = 0;
    const realAshers = emptyBossState.ashers;
    emptyBossState.ashers = new Proxy(realAshers, {
      get(target, prop, receiver) {
        asherReads += 1;
        return Reflect.get(target, prop, receiver);
      },
    });

    const syncEvs: SimEvent[] = [];
    const stepEvs: SimEvent[] = [];
    syncTidebringerPhase1Entrance(emptyBossState, syncEvs, noopHelpers, []);
    stepTidebringerAbilities(emptyBossState, stepEvs, noopCallbacks, []);
    expect(asherReads, 'activeBosses=[] MUST perform 0 reads on state.ashers across both hooks').toBe(0);
    expect(syncEvs.length).toBe(0);
    expect(stepEvs.length).toBe(0);

    // Defensive check: dead / non-tidebringer entries in activeBosses -> 0 reads on state.ashers
    const nonBossFodder = realAshers[0]!;
    syncTidebringerPhase1Entrance(emptyBossState, syncEvs, noopHelpers, [nonBossFodder]);
    stepTidebringerAbilities(emptyBossState, stepEvs, noopCallbacks, [nonBossFodder]);
    expect(asherReads, 'non-tidebringer entry in activeBosses MUST perform 0 reads on state.ashers').toBe(0);

    // 2. 200 fodder + 1 live non-tether Boss (Ironspine P2): activeBosses=[boss] performs 0 reads on state.ashers
    //    on normal ability ticks AND stays 100% bit-identical to legacy full-scan (activeBosses=undefined)!
    const makeOneBossPlus200State = (seed: number, bossTide: 5 | 10) => {
      const s = createSimState(seed, {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 10_000,
        tideProvider: () => ({
          tide: bossTide,
          name: `200灰者加首领T${bossTide}`,
          isBossTide: true,
          intermissionTicks: 0,
          groups: [
            {
              spec: makeWardenSpec(bossTide),
              count: 1,
              spawnIntervalTicks: 1,
              startDelayTicks: 0,
              laneX: [HIGHWAY_LANES[2]!],
            },
          ],
        }),
      });
      stepSim(s, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const boss = findBoss(s);
      boss.entranceComplete = true;
      boss.x = TURRET_X;
      boss.y = 320;
      for (let i = 0; i < 200; i += 1) {
        spawnAsherFromSpec(
          s,
          fodderSpec,
          ROAD_LEFT + 30 + (i % 10) * 38,
          [],
          180 + Math.floor(i / 10) * 26,
        );
      }
      return { s, boss };
    };

    // 2A. Non-tether Boss (Ironspine P2) zero-scan + bit-identical parity
    {
      const { s: sOpt, boss: bOpt } = makeOneBossPlus200State(79502, 5);
      const { s: sLeg, boss: bLeg } = makeOneBossPlus200State(79502, 5);
      for (const b of [bOpt, bLeg]) {
        b.phase1SummonTriggered = true;
        b.formIndex = 2;
        b.summonCooldownTicks = 9999;
        b.pressureCooldownTicks = 2;
      }

      let bossTickReads = 0;
      const optUnderlying = sOpt.ashers;
      sOpt.ashers = new Proxy(optUnderlying, {
        get(target, prop, receiver) {
          bossTickReads += 1;
          return Reflect.get(target, prop, receiver);
        },
      });

      for (let t = 0; t < 60; t += 1) {
        const evOpt: SimEvent[] = [];
        const evLeg: SimEvent[] = [];
        syncTidebringerPhase1Entrance(sOpt, evOpt, noopHelpers, [bOpt]);
        syncTidebringerPhase1Entrance(sLeg, evLeg, noopHelpers);
        stepTidebringerAbilities(sOpt, evOpt, noopCallbacks, [bOpt]);
        stepTidebringerAbilities(sLeg, evLeg, noopCallbacks);
        expect(evOpt).toEqual(evLeg);
        sOpt.tick += 1;
        sLeg.tick += 1;
      }
      expect(bossTickReads, 'non-tether activeBosses=[boss] performs 0 state.ashers reads across 60 ticks').toBe(0);
      sOpt.ashers = optUnderlying;
      expect(hashSimState(sOpt), 'activeBosses=[boss] matches legacy full-scan bit-identically').toBe(
        hashSimState(sLeg),
      );
    }

    // 2B. Tethered Boss (Veilcaster P1): entrance summon + shield-tether sync stays 100% bit-identical to full scan
    {
      const { s: sOpt, boss: bOpt } = makeOneBossPlus200State(79503, 10);
      const { s: sLeg, boss: bLeg } = makeOneBossPlus200State(79503, 10);
      const evOptInit: SimEvent[] = [];
      const evLegInit: SimEvent[] = [];
      syncTidebringerPhase1Entrance(sOpt, evOptInit, noopHelpers, [bOpt]);
      syncTidebringerPhase1Entrance(sLeg, evLegInit, noopHelpers);
      expect(evOptInit).toEqual(evLegInit);
      expect(bOpt.activeTetherCount).toBe(2);

      // Kill all summoned escorts silently so syncTidebringerShieldTetherCount drops 2 -> 0
      for (const a of sOpt.ashers) {
        if (!a.isBoss && a.summonerBossId === bOpt.id) a.hp = 0;
      }
      for (const a of sLeg.ashers) {
        if (!a.isBoss && a.summonerBossId === bLeg.id) a.hp = 0;
      }
      const evOptSync: SimEvent[] = [];
      const evLegSync: SimEvent[] = [];
      stepTidebringerAbilities(sOpt, evOptSync, noopCallbacks, [bOpt]);
      stepTidebringerAbilities(sLeg, evLegSync, noopCallbacks);
      expect(evOptSync).toEqual(evLegSync);
      expect(bOpt.activeTetherCount).toBe(0);
      expect(hashSimState(sOpt), 'Veilcaster P1 tethered activeBosses=[boss] matches full-scan bit-identically').toBe(
        hashSimState(sLeg),
      );
    }

    // 2C. Duplicate activeBosses=[boss, boss] deduplication (zero double-step cooldowns & zero spurious Veilcaster P1 tether drop)
    {
      const { s: sDup, boss: bDup } = makeOneBossPlus200State(79504, 10);
      const { s: sRef, boss: bRef } = makeOneBossPlus200State(79504, 10);
      bDup.summonCooldownTicks = 20;
      bRef.summonCooldownTicks = 20;
      const evDup: SimEvent[] = [];
      const evRef: SimEvent[] = [];
      stepTidebringerAbilities(sDup, evDup, noopCallbacks, [bDup, bDup]);
      stepTidebringerAbilities(sRef, evRef, noopCallbacks);
      expect(bDup.activeTetherCount, 'duplicate [boss, boss] keeps Veilcaster P1 2 anchors').toBe(2);
      expect(
        evDup.some((e) => e.type === 'boss_ability' && e.abilityKind === 'shield_tether' && e.value === 0),
        'duplicate [boss, boss] emits 0 spurious shield_tether(0) break events',
      ).toBe(false);
      expect(bDup.summonCooldownTicks, 'duplicate [boss, boss] decrements cooldown only once').toBe(
        bRef.summonCooldownTicks,
      );
      expect(evDup).toEqual(evRef);
      expect(hashSimState(sDup), 'duplicate [boss, boss] matches full-scan bit-identically').toBe(
        hashSimState(sRef),
      );

      // Standard non-tether Boss cooldown deduplication (T5 Ironspine P2 pressureCooldownTicks)
      const { s: sIronDup, boss: bIronDup } = makeOneBossPlus200State(79505, 5);
      const { s: sIronRef, boss: bIronRef } = makeOneBossPlus200State(79505, 5);
      bIronDup.formIndex = 2;
      bIronRef.formIndex = 2;
      bIronDup.pressureCooldownTicks = 12;
      bIronRef.pressureCooldownTicks = 12;
      const evIronDup: SimEvent[] = [];
      const evIronRef: SimEvent[] = [];
      stepTidebringerAbilities(sIronDup, evIronDup, noopCallbacks, [bIronDup, bIronDup]);
      stepTidebringerAbilities(sIronRef, evIronRef, noopCallbacks);
      expect(bIronDup.pressureCooldownTicks).toBe(11);
      expect(bIronDup.pressureCooldownTicks).toBe(bIronRef.pressureCooldownTicks);
      expect(hashSimState(sIronDup)).toBe(hashSimState(sIronRef));
    }
  });

  it('[Commit #79B / R39-F6 exploratory] shatters T5 Ironspine P1 28% carapace shield into 24-tick stagger + 20u pushback (minBossY guarded) while blocking 1-HP sliver loophole and preserving P1->P2 precedence', () => {
    // 1. Multi-hit organic carapace shatter on Ironspine P1 (157 maxShield):
    //    Shot 1 (52 shield dmg -> 105) + Shot 2 (52 -> 53) + Shot 3 (53 -> 0) triggers iron-carapace shatter!
    {
      const state = createSimState(79651, {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 5000,
        turretSpec: makePrecisionTurret({ damage: 100 }), // 0.48 shieldDR -> 52 shield dmg/shot
        tideProvider: makeIronspineSoloTide(),
      });
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const boss = findBoss(state);
      boss.entranceComplete = true;
      boss.x = TURRET_X;
      boss.y = 320;
      boss.speed = 0;

      // Shot 1 & Shot 2 chip shield 157 -> 105 -> 53 (NO shatter yet)
      for (let shot = 0; shot < 2; shot += 1) {
        state.turret.fireCooldown = 0;
        let hit = false;
        for (let t = 0; t < 10 && !hit; t += 1) {
          const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
          expect(evs.some((e) => e.type === 'boss_ability' && e.abilityKind === 'charge_interrupt')).toBe(false);
          if (evs.some((e) => e.type === 'hit' && e.targetId === boss.id)) hit = true;
        }
        expect(hit).toBe(true);
      }
      expect(boss.shield).toBeCloseTo(53, 5);

      // Shot 3 breaks remaining 53 shield -> 0 (cumulative 157 >= minMeaningfulCarapace) -> SHATTER!
      const yBeforeShatter = boss.y;
      state.turret.fireCooldown = 0;
      state.turret.spec = makePrecisionTurret({ damage: 105 }); // 54.6 shield dmg -> cleanly breaks 53 -> 0 without P2 gate!
      let shatterEv: BossAbilityEvent | undefined;
      for (let t = 0; t < 10 && !shatterEv; t += 1) {
        const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
        shatterEv = evs.find(
          (e): e is BossAbilityEvent =>
            e.type === 'boss_ability' && e.abilityKind === 'charge_interrupt' && e.phase === 'trigger',
        );
      }
      expect(shatterEv, 'Ironspine P1 carapace shatter emits charge_interrupt trigger').toBeDefined();
      expect(shatterEv?.backfireShieldDamage, 'direct hit zeroed shield -> omit backfireShieldDamage (R16 C2-2)').toBeUndefined();
      expect(shatterEv?.value).toBe(157);
      expect(boss.shield).toBe(0);
      expect(boss.formIndex).toBe(1);
      expect(boss.chargeInterruptStaggerTicks).toBe(24);
      expect(yBeforeShatter - boss.y).toBeCloseTo(20 * ROAD_TO_WORLD_SCALE, 4); // 15px
    }

    // 2. minBossY floor guard (boss at y=155 cannot be pushed above minBossY=152)
    {
      const state = createSimState(79652, {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 5000,
        turretSpec: makePrecisionTurret({ damage: 350 }), // 350 * 0.52 = 182 shield dmg -> breaks 157 in 1 hit!
        tideProvider: makeIronspineSoloTide(),
      });
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const boss = findBoss(state);
      boss.entranceComplete = true;
      boss.x = TURRET_X;
      boss.y = 155;
      boss.speed = 0;

      const minBossY = Math.max(BOSS_ENGAGE_Y, 108 + boss.radius); // 152
      let shatterEv: BossAbilityEvent | undefined;
      for (let t = 0; t < 10 && !shatterEv; t += 1) {
        const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
        shatterEv = evs.find(
          (e): e is BossAbilityEvent =>
            e.type === 'boss_ability' && e.abilityKind === 'charge_interrupt' && e.phase === 'trigger',
        );
      }
      expect(shatterEv).toBeDefined();
      expect(shatterEv?.backfireShieldDamage, 'direct 1-hit shatter omits backfireShieldDamage (R16 C2-2)').toBeUndefined();
      expect(shatterEv?.value).toBe(157);
      expect(boss.y).toBe(minBossY);
    }

    // 2B. Sub-0.5 fractional residual shield finishing hit (prevShield = 0.48) stays payload-consistent (value=157, backfireShieldDamage=undefined)
    {
      const state = createSimState(79654, {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 5000,
        turretSpec: makePrecisionTurret({ damage: 301 }), // 301 * 0.52 = 156.52 -> leaves 0.48 shield!
        tideProvider: makeIronspineSoloTide(),
      });
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const boss = findBoss(state);
      boss.entranceComplete = true;
      boss.x = TURRET_X;
      boss.y = 320;
      boss.speed = 0;

      let hit1 = false;
      for (let t = 0; t < 10 && !hit1; t += 1) {
        const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
        if (evs.some((e) => e.type === 'hit' && e.targetId === boss.id)) hit1 = true;
      }
      expect(hit1).toBe(true);
      expect(boss.shield).toBeCloseTo(0.48, 2);

      state.turret.fireCooldown = 0;
      state.turret.spec = makePrecisionTurret({ damage: 5 }); // finishes 0.48 -> 0 cleanly
      let shatterEv: BossAbilityEvent | undefined;
      for (let t = 0; t < 10 && !shatterEv; t += 1) {
        const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
        shatterEv = evs.find(
          (e): e is BossAbilityEvent =>
            e.type === 'boss_ability' && e.abilityKind === 'charge_interrupt' && e.phase === 'trigger',
        );
      }
      expect(shatterEv).toBeDefined();
      expect(shatterEv?.backfireShieldDamage).toBeUndefined();
      expect(shatterEv?.value).toBe(157);
      expect(boss.chargeInterruptStaggerTicks).toBe(24);
    }

    // 3. Anti-loophole guard: 1-HP shield sliver with 0 prior shield dmg MUST NOT trigger carapace shatter
    {
      const state = createSimState(79653, {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 5000,
        turretSpec: makePrecisionTurret({ damage: 20 }),
        tideProvider: makeIronspineSoloTide(),
      });
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const boss = findBoss(state);
      boss.entranceComplete = true;
      boss.x = TURRET_X;
      boss.y = 320;
      boss.shield = 1;
      boss.telegraphShieldDamageTaken = 0;

      const directEvs: SimEvent[] = [];
      boss.shield = 0;
      expect(maybeTriggerTidebringerChargeInterrupt(state, boss, 1, 20, directEvs)).toBe(false);
      expect(directEvs.length).toBe(0);
      expect(boss.chargeInterruptStaggerTicks ?? 0).toBe(0);
    }

    // 4. P1 -> P2 phase-gate precedence: massive burst shattering shield AND crossing <= 364 HP triggers boss_phase_change, NOT P1 shatter
    {
      const state = createSimState(79654, {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 5000,
        turretSpec: makePrecisionTurret({ damage: 5000 }),
        tideProvider: makeIronspineSoloTide(),
      });
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const boss = findBoss(state);
      boss.entranceComplete = true;
      boss.x = TURRET_X;
      boss.y = 320;
      boss.speed = 0;

      let sawPhaseChange = false;
      let sawInterrupt = false;
      for (let t = 0; t < 10 && !sawPhaseChange; t += 1) {
        const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
        if (evs.some((e) => e.type === 'boss_phase_change')) sawPhaseChange = true;
        if (evs.some((e) => e.type === 'boss_ability' && e.abilityKind === 'charge_interrupt')) {
          sawInterrupt = true;
        }
      }
      expect(sawPhaseChange).toBe(true);
      expect(sawInterrupt, 'P1->P2 phase transition takes precedence over P1 carapace shatter').toBe(false);
      expect(boss.formIndex).toBe(2);
    }

    // 5. Twin-run + mid-chip JSON round-trip determinism across P1 carapace shatter
    {
      const runShatterDeterminism = (roundTripMidChip: boolean): string[] => {
        let state = createSimState(79655, {
          totalTides: 1,
          enableUpgrades: false,
          maxHp: 5000,
          turretSpec: makePrecisionTurret({ damage: 105, fireRate: 6 }),
          tideProvider: makeIronspineSoloTide(),
        });
        stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
        const b0 = findBoss(state);
        b0.entranceComplete = true;
        b0.x = TURRET_X;
        b0.y = 320;
        const hashes: string[] = [];
        for (let t = 0; t < 50; t += 1) {
          if (roundTripMidChip && t === 14) {
            state = JSON.parse(JSON.stringify(state)) as SimState;
          }
          const b = findBoss(state);
          stepSim(state, { aimX: b.x, aimY: b.y, holdFire: t < 35 });
          hashes.push(hashSimState(state));
        }
        return hashes;
      };
      const hA = runShatterDeterminism(false);
      const hB = runShatterDeterminism(false);
      const hRt = runShatterDeterminism(true);
      expect(hA).toEqual(hB);
      expect(hRt).toEqual(hA);
    }
  });
});
