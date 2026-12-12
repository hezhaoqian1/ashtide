import { describe, expect, it } from 'vitest';
import { TIDEBRINGER_BY_ID, TIDEBRINGERS } from '../src/data/tidebringers.ts';
import {
  DEFAULT_TURRET_SPEC,
  HIGHWAY_LANES,
  TURRET_X,
  beginTide,
  computeEndlessTidebringerMaxHp,
  createSimState,
  getActiveTidebringerRuleOverride,
  getDefaultTideConfig,
  getTideHpScale,
  hashSimState,
  makeDataAsherSpec,
  makeWardenSpec,
  stepSim,
  type Asher,
  type BossAbilityEvent,
  type BossPhaseChangeEvent,
  type BossWarningEvent,
  type SimEvent,
  type SimState,
  type TideConfig,
  type TurretSpec,
} from '../src/sim/index.ts';

const IDLE_INPUT = { aimX: TURRET_X, aimY: 200, holdFire: false } as const;

function makePrecisionTurret(overrides: Partial<TurretSpec> = {}): TurretSpec {
  return {
    ...DEFAULT_TURRET_SPEC,
    spreadRad: 0,
    critChance: 0,
    projectileSpeed: 6000,
    fireRate: 60,
    heatPerShot: 0,
    maxHeat: 100,
    coolRate: 0,
    knockback: 0,
    ...overrides,
  };
}

function makeSoloEndlessBossProvider(bossTide: number): (tide: number) => TideConfig {
  return (tide) => ({
    tide: tide === 1 ? bossTide : tide,
    name: `R61 Endless T${bossTide} Solo`,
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
  });
}

function findLiveBoss(state: SimState): Asher {
  const boss = state.ashers.find((a) => a.isBoss && a.hp > 0);
  if (!boss) {
    throw new Error(`Expected live Boss on tide ${state.tide}`);
  }
  return boss;
}

function advanceUntilBossEngaged(state: SimState, maxTicks = 360): { boss: Asher; events: SimEvent[] } {
  const collected: SimEvent[] = [];
  for (let t = 0; t < maxTicks; t += 1) {
    const evs = stepSim(state, IDLE_INPUT);
    collected.push(...evs);
    const boss = state.ashers.find((a) => a.isBoss && a.hp > 0);
    if (boss && boss.entranceComplete === true && boss.phase1SummonTriggered === true) {
      return { boss, events: collected };
    }
  }
  const boss = findLiveBoss(state);
  expect(boss.entranceComplete).toBe(true);
  expect(boss.phase1SummonTriggered).toBe(true);
  return { boss, events: collected };
}

function fireBossIntoPhase(
  state: SimState,
  boss: Asher,
  targetForm: 2 | 3,
  maxTicks = 420,
): { phaseEvents: BossPhaseChangeEvent[]; allEvents: SimEvent[] } {
  const phaseEvents: BossPhaseChangeEvent[] = [];
  const allEvents: SimEvent[] = [];
  for (let t = 0; t < maxTicks && boss.hp > 0 && boss.formIndex < targetForm; t += 1) {
    const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: true });
    allEvents.push(...evs);
    for (const ev of evs) {
      if (ev.type === 'boss_phase_change' && ev.targetId === boss.id) {
        phaseEvents.push(ev);
      }
    }
  }
  return { phaseEvents, allEvents };
}

describe('[Commit #89L / R61] Endless Boss Tides (T25 / T30 / T35 / T40+) Tidebringer Cycle & Monotonic Scaling', () => {
  it('cycles all 4 registered Tidebringers deterministically on T25/T30/T35/T40/T45/T50 with monotonic HP > T20 Ashencrown (7200) and proportional P1 shields', () => {
    const t20 = makeWardenSpec(20);
    expect(t20.tidebringerId).toBe('tidebringer-ashencrown');
    expect(t20.maxHp).toBe(7200);
    expect(t20.maxShield).toBe(288);

    const expectedEndless = [
      {
        tide: 25,
        id: 'tidebringer-ironspine',
        name: '铁脊执潮者',
        radius: 44,
        delayTicks: 90,
      },
      {
        tide: 30,
        id: 'tidebringer-veilcaster',
        name: '灰幕铸潮者',
        radius: 46,
        delayTicks: 90,
      },
      {
        tide: 35,
        id: 'tidebringer-breachfang',
        name: '蚀壁冲潮者',
        radius: 49,
        delayTicks: 90,
      },
      {
        tide: 40,
        id: 'tidebringer-ashencrown',
        name: '终烬执潮者',
        radius: 51,
        delayTicks: 90,
      },
      {
        tide: 45,
        id: 'tidebringer-ironspine',
        name: '铁脊执潮者',
        radius: 44,
        delayTicks: 90,
      },
      {
        tide: 50,
        id: 'tidebringer-veilcaster',
        name: '灰幕铸潮者',
        radius: 46,
        delayTicks: 90,
      },
    ] as const;

    let prevHp = t20.maxHp;
    for (const row of expectedEndless) {
      const def = TIDEBRINGER_BY_ID[row.id];
      const spec = makeWardenSpec(row.tide);
      const expectedHp = computeEndlessTidebringerMaxHp(def, row.tide);
      const expectedShield = Math.round(expectedHp * def.phases[0].shieldGrantRatio);

      expect(spec.isBoss).toBe(true);
      expect(spec.id).toBe(row.id);
      expect(spec.tidebringerId).toBe(row.id);
      expect(spec.name).toBe(row.name);
      expect(spec.formIndex).toBe(1);
      expect(spec.radius).toBe(row.radius);
      expect(spec.maxHp).toBe(expectedHp);
      expect(spec.maxHp).toBeGreaterThan(prevHp);
      expect(spec.maxHp).toBeGreaterThan(7200);
      expect(spec.maxShield).toBe(expectedShield);
      expect(spec.maxShield).toBeGreaterThan(0);
      expect(spec.hardness).toBe(def.phases[0].armorHardness);
      expect(spec.shieldDamageReduction).toBe(def.phases[0].shieldDamageReduction);
      expect(spec.kbResist).toBe(def.phases[0].knockbackResist);

      const tideCfg = getDefaultTideConfig(row.tide);
      expect(tideCfg.isBossTide).toBe(true);
      const bossGroup = tideCfg.groups.find((g) => g.spec.isBoss);
      expect(bossGroup).toBeDefined();
      expect(bossGroup!.spec).toEqual(spec);
      expect(bossGroup!.startDelayTicks).toBe(row.delayTicks);

      prevHp = spec.maxHp;
    }

    // Verify signature Phase 1 combat fields are preserved on cycled specs
    expect(makeWardenSpec(25).escortAuraRadius).toBeGreaterThan(0);
    expect(makeWardenSpec(25).escortDamageReduction).toBe(0.25);
    expect(makeWardenSpec(30).shieldTetherReduction).toBe(0.45);
    expect(makeWardenSpec(30).shieldTetherMaxLinks).toBe(2);
    expect(makeWardenSpec(35).chargeInterruptThresholdRatio).toBe(0.06);

    // T40 Endless Boss must vastly dwarf a single non-elite T40 #7 slag-aegis (2389 unshredded EHP)
    const t40Aegis = makeDataAsherSpec('slag-aegis', getTideHpScale(40));
    const t40AegisEhp =
      t40Aegis.maxHp + t40Aegis.maxShield / (1 - (t40Aegis.shieldDamageReduction ?? 0));
    const t40Boss = makeWardenSpec(40);
    expect(t40Boss.maxHp).toBeGreaterThan(t40AegisEhp * 8);
  });

  it('keeps T1..T20 Boss specs, getTideHpScale, and non-Boss-tide fallback wardens 100% bit-identical', () => {
    const canonical: ReadonlyArray<{
      readonly tide: number;
      readonly id: string;
      readonly maxHp: number;
      readonly maxShield: number;
      readonly radius: number;
      readonly delayTicks: number;
    }> = [
      { tide: 5, id: 'tidebringer-ironspine', maxHp: 560, maxShield: 157, radius: 44, delayTicks: 180 },
      { tide: 10, id: 'tidebringer-veilcaster', maxHp: 1140, maxShield: 182, radius: 46, delayTicks: 180 },
      { tide: 15, id: 'tidebringer-breachfang', maxHp: 2100, maxShield: 294, radius: 49, delayTicks: 180 },
      { tide: 20, id: 'tidebringer-ashencrown', maxHp: 7200, maxShield: 288, radius: 51, delayTicks: 90 },
    ];

    for (const c of canonical) {
      const spec = makeWardenSpec(c.tide);
      expect(spec.id).toBe(c.id);
      expect(spec.tidebringerId).toBe(c.id);
      expect(spec.maxHp).toBe(c.maxHp);
      expect(spec.maxShield).toBe(c.maxShield);
      expect(spec.radius).toBe(c.radius);
      expect(spec.formIndex).toBe(1);

      const cfg = getDefaultTideConfig(c.tide);
      const bossGroup = cfg.groups.find((g) => g.spec.isBoss)!;
      expect(bossGroup.spec).toEqual(spec);
      expect(bossGroup.startDelayTicks).toBe(c.delayTicks);
    }

    // getTideHpScale past T20 remains untouched
    expect(getTideHpScale(20)).toBeCloseTo(1.6, 8);
    expect(getTideHpScale(21)).toBeCloseTo(1.68, 8);
    expect(getTideHpScale(25)).toBeCloseTo(2.0, 8);
    expect(getTideHpScale(40)).toBeCloseTo(3.2, 8);

    // Non-multiple-of-5 tides (e.g. T1, T21, T24) keep legacy fallback behavior
    expect(makeWardenSpec(1).tidebringerId).toBeUndefined();
    expect(makeWardenSpec(1).id).toBe('ash_warden_1');
    expect(makeWardenSpec(24).tidebringerId).toBeUndefined();
    expect(makeWardenSpec(24).id).toBe('ash_warden_4');
    expect(makeWardenSpec(24).formIndex).toBe(4);
  });

  it('clamps extreme endless tides and non-finite inputs safely to finite positive bounds', () => {
    for (const extremeTide of [100, 250, 500, 1000] as const) {
      const spec = makeWardenSpec(extremeTide);
      const expectedDef = TIDEBRINGERS[(Math.floor(extremeTide / 5) - 1) % TIDEBRINGERS.length]!;
      expect(spec.tidebringerId).toBe(expectedDef.id);
      expect(Number.isFinite(spec.maxHp)).toBe(true);
      expect(spec.maxHp).toBeGreaterThan(7200);
      expect(spec.maxHp).toBeLessThanOrEqual(1_000_000_000);
      expect(Number.isFinite(spec.maxShield)).toBe(true);
      expect(spec.maxShield).toBeGreaterThan(0);
      expect(spec.maxShield).toBeLessThanOrEqual(1_000_000_000);
    }

    // Non-finite tideNumber falls back safely to T5 Ironspine (matching sanitizeFinite(..., 5, 1, 1000))
    const nanSpec = makeWardenSpec(Number.NaN);
    expect(nanSpec).toEqual(makeWardenSpec(5));
    const infSpec = makeWardenSpec(Number.POSITIVE_INFINITY);
    expect(infSpec).toEqual(makeWardenSpec(5));
  });

  it('executes full live 3-phase transitions, scaled shields, summons, and signature mechanics in stepSim for T25 / T30 / T35 / T40', () => {
    // 1) T25 Ironspine: P1 carapace -> P2 ash-mite summons (hpScale=2.0) + heat_flare -> P3 scaled shield (14%) + lunge_surge
    {
      const state = createSimState(61025, {
        totalTides: 30,
        enableUpgrades: false,
        maxHp: 5000,
        turretSpec: makePrecisionTurret({ damage: 600 }),
        tideProvider: makeSoloEndlessBossProvider(25),
      });
      const { boss } = advanceUntilBossEngaged(state);
      expect(state.tide).toBe(25);
      expect(boss.tidebringerId).toBe('tidebringer-ironspine');
      expect(boss.maxHp).toBe(8160);
      expect(boss.maxShield).toBe(Math.round(8160 * 0.28));

      const p2Res = fireBossIntoPhase(state, boss, 2);
      expect(boss.formIndex).toBe(2);
      expect(p2Res.phaseEvents.some((e) => e.toForm === 2)).toBe(true);
      const mites = state.ashers.filter((a) => !a.isBoss && a.kind === 'ash-mite');
      expect(mites.length).toBeGreaterThanOrEqual(3);
      expect(mites[0]!.maxHp).toBe(makeDataAsherSpec('ash-mite', getTideHpScale(25)).maxHp);

      const p3Res = fireBossIntoPhase(state, boss, 3);
      expect(boss.formIndex).toBe(3);
      expect(p3Res.phaseEvents.some((e) => e.toForm === 3)).toBe(true);
      expect(boss.maxShield).toBe(Math.round(8160 * 0.14));
      expect(boss.chargeInterruptThresholdRatio).toBe(0.06);
    }

    // 2) T30 Veilcaster: P1 tethered fissure-husks (hpScale=2.4) -> P2 scaled shield (10%) + ember-spitter -> P3 scaled shield (8%) + cinder-dart
    {
      const state = createSimState(61030, {
        totalTides: 35,
        enableUpgrades: false,
        maxHp: 5000,
        turretSpec: makePrecisionTurret({ damage: 900 }),
        tideProvider: makeSoloEndlessBossProvider(30),
      });
      const { boss, events: introEvs } = advanceUntilBossEngaged(state);
      expect(state.tide).toBe(30);
      expect(boss.tidebringerId).toBe('tidebringer-veilcaster');
      expect(boss.maxHp).toBe(11865);
      expect(boss.activeTetherCount).toBe(2);
      expect(
        introEvs.some(
          (e): e is BossAbilityEvent =>
            e.type === 'boss_ability' && e.abilityKind === 'shield_tether' && e.value === 2,
        ),
      ).toBe(true);
      const husks = state.ashers.filter((a) => !a.isBoss && a.kind === 'fissure-husk');
      expect(husks.length).toBe(2);
      expect(husks[0]!.maxHp).toBe(makeDataAsherSpec('fissure-husk', getTideHpScale(30)).maxHp);

      const p2Res = fireBossIntoPhase(state, boss, 2);
      expect(boss.formIndex).toBe(2);
      expect(p2Res.phaseEvents.some((e) => e.toForm === 2)).toBe(true);
      expect(boss.maxShield).toBe(Math.round(11865 * 0.1));
      expect(state.ashers.some((a) => !a.isBoss && a.kind === 'ember-spitter')).toBe(true);

      const p3Res = fireBossIntoPhase(state, boss, 3);
      expect(boss.formIndex).toBe(3);
      expect(p3Res.phaseEvents.some((e) => e.toForm === 3)).toBe(true);
      expect(boss.maxShield).toBe(Math.round(11865 * 0.08));
      expect(state.ashers.some((a) => !a.isBoss && a.kind === 'cinder-dart')).toBe(true);
    }

    // 3) T35 Breachfang: P1 lunge_surge + cinder-dart -> P2 expansion flare-skitter (hpScale=2.8) + scaled shield (5%) -> P3 scaled shield (8%) + thermal duel
    {
      const state = createSimState(61035, {
        totalTides: 40,
        enableUpgrades: false,
        maxHp: 5000,
        turretSpec: makePrecisionTurret({ damage: 1100 }),
        tideProvider: makeSoloEndlessBossProvider(35),
      });
      const { boss } = advanceUntilBossEngaged(state);
      expect(state.tide).toBe(35);
      expect(boss.tidebringerId).toBe('tidebringer-breachfang');
      expect(boss.maxHp).toBe(16940);
      expect(state.ashers.some((a) => !a.isBoss && a.kind === 'cinder-dart')).toBe(true);

      const p2Res = fireBossIntoPhase(state, boss, 2);
      expect(boss.formIndex).toBe(2);
      expect(p2Res.phaseEvents.some((e) => e.toForm === 2)).toBe(true);
      expect(boss.maxShield).toBe(Math.round(16940 * 0.05));
      const skitters = state.ashers.filter((a) => !a.isBoss && a.kind === 'flare-skitter');
      expect(skitters.length).toBeGreaterThanOrEqual(2);
      expect(skitters[0]!.maxHp).toBe(makeDataAsherSpec('flare-skitter', getTideHpScale(35)).maxHp);

      const p3Res = fireBossIntoPhase(state, boss, 3);
      expect(boss.formIndex).toBe(3);
      expect(p3Res.phaseEvents.some((e) => e.toForm === 3)).toBe(true);
      expect(boss.maxShield).toBe(Math.round(16940 * 0.08));
      expect(boss.chargeInterruptThresholdRatio).toBe(0.07);
    }

    // 4) T40 Ashencrown: P1 thermal_suppression -> P2 swarm_tempo_surge + ash-warder (hpScale=3.2) -> P3 redline_brinkmanship + climax banish on death
    {
      const state = createSimState(61040, {
        totalTides: 45,
        enableUpgrades: false,
        maxHp: 5000,
        turretSpec: makePrecisionTurret({ damage: 1500 }),
        tideProvider: makeSoloEndlessBossProvider(40),
      });
      const { boss } = advanceUntilBossEngaged(state);
      expect(state.tide).toBe(40);
      expect(boss.tidebringerId).toBe('tidebringer-ashencrown');
      expect(boss.maxHp).toBe(23091);
      expect(getActiveTidebringerRuleOverride(state)?.kind).toBe('thermal_suppression');

      fireBossIntoPhase(state, boss, 2);
      expect(boss.formIndex).toBe(2);
      expect(boss.maxShield).toBe(Math.round(23091 * 0.1));
      expect(getActiveTidebringerRuleOverride(state)?.kind).toBe('swarm_tempo_surge');
      const warders = state.ashers.filter((a) => !a.isBoss && a.kind === 'ash-warder');
      expect(warders.length).toBeGreaterThanOrEqual(1);
      expect(warders[0]!.maxHp).toBe(makeDataAsherSpec('ash-warder', getTideHpScale(40)).maxHp);

      fireBossIntoPhase(state, boss, 3);
      expect(boss.formIndex).toBe(3);
      expect(boss.maxShield).toBe(Math.round(23091 * 0.12));
      expect(getActiveTidebringerRuleOverride(state)?.kind).toBe('redline_brinkmanship');
      expect(state.ashers.some((a) => !a.isBoss && a.kind === 'flare-skitter')).toBe(true);

      // Kill T40 Ashencrown -> climax banishment clears surviving escorts and rule override immediately
      let bossKilled = false;
      for (let t = 0; t < 240 && !bossKilled; t += 1) {
        const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: true });
        if (evs.some((e) => e.type === 'kill' && e.targetId === boss.id)) {
          bossKilled = true;
        }
      }
      expect(bossKilled).toBe(true);
      expect(getActiveTidebringerRuleOverride(state)).toBeNull();
      expect(state.ashers.filter((a) => a.hp > 0).length).toBe(0);
    }
  });

  it('maintains bit-exact twin-run determinism (hashSimState) and boss_warning cadence on full default T25 and T40 tides', () => {
    for (const endlessTide of [25, 40] as const) {
      const runOnce = (): { hashes: string[]; warning: BossWarningEvent | undefined; bossId: string } => {
        const state = createSimState(61900 + endlessTide, {
          totalTides: 50,
          enableUpgrades: false,
          maxHp: 5000,
          turretSpec: makePrecisionTurret({ damage: 800, fireRate: 12 }),
          tideProvider: getDefaultTideConfig,
        });
        beginTide(state, endlessTide, [], getDefaultTideConfig);

        const hashes: string[] = [hashSimState(state)];
        let warning: BossWarningEvent | undefined;
        let bossId = '';
        for (let t = 0; t < 420; t += 1) {
          const boss = state.ashers.find((a) => a.isBoss && a.hp > 0);
          const input = boss
            ? { aimX: boss.x, aimY: boss.y, holdFire: t % 2 === 0 }
            : { aimX: TURRET_X, aimY: 260, holdFire: t % 3 === 0 };
          const evs = stepSim(state, input);
          for (const ev of evs) {
            if (ev.type === 'boss_warning' && warning === undefined) {
              warning = ev;
            }
          }
          if (boss && !bossId) {
            bossId = boss.tidebringerId ?? '';
          }
          if (t === 90 || t === 180 || t === 300 || t === 419) {
            hashes.push(hashSimState(state));
          }
        }
        return { hashes, warning, bossId };
      };

      const a = runOnce();
      const b = runOnce();
      expect(a.hashes).toEqual(b.hashes);
      expect(a.warning).toBeDefined();
      expect(a.warning).toEqual(b.warning);
      expect(a.bossId).toBe(endlessTide === 25 ? 'tidebringer-ironspine' : 'tidebringer-ashencrown');
      // Endless Boss tides (T25+): spawnAtTick=90 (1.5s, clearing #7..#12 expansion groups >= 120t)
      // -> warning fires on first tick (tideTick=1) => leadTicks=89 (T20 parity).
      expect(a.warning!.leadTicks).toBe(89);
    }
  });
});
