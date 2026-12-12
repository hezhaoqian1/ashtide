import { describe, expect, it } from 'vitest';
import { EXPANSION_ASHLING_IDS } from '../src/data/ashlingsExpansion.ts';
import { TIDEBRINGER_BY_ID, TIDEBRINGER_BY_TIDE } from '../src/data/tidebringers.ts';
import type { TidebringerDef } from '../src/data/types.ts';
import {
  DEFAULT_TURRET_SPEC,
  ENDLESS_EHP_REF_SHRED,
  HIGHWAY_LANES,
  TURRET_X,
  buildTideState,
  computeEndlessTidebringerContactDamage,
  computeEndlessTidebringerMaxHp,
  computeEndlessTidebringerReward,
  computeTidebringerTotalEhpMultiplier,
  createSimState,
  getDefaultTideConfig,
  getTideHpScale,
  hashSimState,
  makeTidebringerSpec,
  makeWardenSpec,
  stepSim,
  type Asher,
  type SimState,
  type TideConfig,
  type TurretSpec,
} from '../src/sim/index.ts';

function computeReferenceEhpMultiplier(
  def: TidebringerDef,
  shred = ENDLESS_EHP_REF_SHRED,
): number {
  const safeShred = Math.min(1, Math.max(0, shred));
  let mult = 1;
  for (const phase of def.phases) {
    const grant = Math.min(2, Math.max(0, phase.shieldGrantRatio));
    if (grant <= 0) {
      continue;
    }
    const dr = Math.min(0.9, Math.max(0, phase.shieldDamageReduction));
    const effDr = Math.min(0.9, Math.max(0, dr * (1 - safeShred)));
    mult += grant / Math.max(0.1, 1 - effDr);
  }
  return mult;
}

function computeRoundedPhaseTotalEhp(
  def: TidebringerDef,
  maxHp: number,
  shred = ENDLESS_EHP_REF_SHRED,
): number {
  const safeShred = Math.min(1, Math.max(0, shred));
  let total = maxHp;
  for (const phase of def.phases) {
    const shield = phase.shieldGrantRatio > 0 ? Math.round(maxHp * phase.shieldGrantRatio) : 0;
    const dr = Math.min(0.9, Math.max(0, phase.shieldDamageReduction));
    const effDr = Math.min(0.9, Math.max(0, dr * (1 - safeShred)));
    total += shield / Math.max(0.1, 1 - effDr);
  }
  return total;
}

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

function makeSoloBossProvider(bossTide: number): (tide: number) => TideConfig {
  return (tide) => ({
    tide: tide === 1 ? bossTide : tide,
    name: `R64 Endless T${bossTide} Solo`,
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

function advanceUntilBossEngaged(state: SimState, maxTicks = 360): Asher {
  for (let t = 0; t < maxTicks; t += 1) {
    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const boss = state.ashers.find((a) => a.isBoss && a.hp > 0);
    if (boss && boss.entranceComplete === true && boss.phase1SummonTriggered === true) {
      return boss;
    }
  }
  throw new Error(`Boss on tide ${state.tide} did not finish entrance within ${maxTicks} ticks`);
}

describe('[Commit #89L2 / #89L3 / R64-#13 / R47-1] Endless Boss EHP-Normalized Balance (ENDLESS_EHP_REF_SHRED=0.55), Monotonic Reward & Bounded Contact Damage', () => {
  it('eliminates T25/T45 sawtooth & T25->T30 endgame shred cliff: ENDLESS_EHP_REF_SHRED=0.55 yields monotonic raw maxHp, smooth 1.338x (±0.02) ref EHP, and bounded <= 1.40x T25->T30 across multi-shred (0.00..1.00)', () => {
    expect(ENDLESS_EHP_REF_SHRED).toBe(0.55);

    const t20Def = TIDEBRINGER_BY_TIDE[20]!;
    const t20Spec = makeWardenSpec(20);
    expect(t20Spec.maxHp).toBe(7200);

    const expectedT20ToT45 = [
      { tide: 20, id: 'tidebringer-ashencrown', maxHp: 7200, p1Shield: 288, reward: 220, contactDamage: 15 },
      { tide: 25, id: 'tidebringer-ironspine', maxHp: 8160, p1Shield: 2285, reward: 255, contactDamage: 26 },
      { tide: 30, id: 'tidebringer-veilcaster', maxHp: 11865, p1Shield: 1898, reward: 296, contactDamage: 26 },
      { tide: 35, id: 'tidebringer-breachfang', maxHp: 16940, p1Shield: 2372, reward: 343, contactDamage: 24 },
      { tide: 40, id: 'tidebringer-ashencrown', maxHp: 23091, p1Shield: 924, reward: 397, contactDamage: 15 },
      { tide: 45, id: 'tidebringer-ironspine', maxHp: 26171, p1Shield: 7328, reward: 461, contactDamage: 26 },
    ] as const;

    for (const row of expectedT20ToT45) {
      const spec = makeWardenSpec(row.tide);
      expect(spec.tidebringerId, `T${row.tide} id`).toBe(row.id);
      expect(spec.maxHp, `T${row.tide} maxHp`).toBe(row.maxHp);
      expect(spec.maxShield, `T${row.tide} p1Shield`).toBe(row.p1Shield);
      expect(spec.reward, `T${row.tide} reward`).toBe(row.reward);
      expect(spec.contactDamage, `T${row.tide} contactDamage`).toBe(row.contactDamage);
    }

    // T20 -> T25 raw HP avoids the old +2.1% over-compression (>= +13.3%), and T25 -> T30 raw jump stays < +46%
    expect(makeWardenSpec(25).maxHp / makeWardenSpec(20).maxHp).toBeGreaterThanOrEqual(1.13);
    expect(makeWardenSpec(30).maxHp / makeWardenSpec(25).maxHp).toBeLessThan(1.46);

    let prevHp = t20Spec.maxHp;
    let prevAnalyticalEhp = t20Spec.maxHp * computeReferenceEhpMultiplier(t20Def, ENDLESS_EHP_REF_SHRED);
    let prevRoundedEhp = computeRoundedPhaseTotalEhp(t20Def, t20Spec.maxHp, ENDLESS_EHP_REF_SHRED);
    let prevReward = t20Spec.reward;

    for (let tide = 25; tide <= 100; tide += 5) {
      const spec = makeWardenSpec(tide);
      const def = TIDEBRINGER_BY_ID[spec.tidebringerId!]!;
      const analyticalEhp = spec.maxHp * computeReferenceEhpMultiplier(def, ENDLESS_EHP_REF_SHRED);
      const roundedEhp = computeRoundedPhaseTotalEhp(def, spec.maxHp, ENDLESS_EHP_REF_SHRED);
      const analyticalStep = analyticalEhp / prevAnalyticalEhp;
      const roundedStep = roundedEhp / prevRoundedEhp;

      // Raw HP must stay strictly monotonic (no dips on high-shield Ironspine tides)
      expect(spec.maxHp, `T${tide} raw maxHp > T${tide - 5}`).toBeGreaterThan(prevHp);

      // Reference-shred (0.55) Total EHP 5-tide step must track 1.06^5 (~1.3382x) within ±0.02
      expect(analyticalStep, `T${tide} analytical EHP step @ 0.55 shred`).toBeGreaterThanOrEqual(1.318);
      expect(analyticalStep, `T${tide} analytical EHP step @ 0.55 shred`).toBeLessThanOrEqual(1.358);
      expect(roundedStep, `T${tide} rounded EHP step @ 0.55 shred`).toBeGreaterThanOrEqual(1.318);
      expect(roundedStep, `T${tide} rounded EHP step @ 0.55 shred`).toBeLessThanOrEqual(1.358);

      // Monotonic non-regressive reward >= T20 Ashencrown (220)
      expect(spec.reward, `T${tide} reward >= 220`).toBeGreaterThanOrEqual(220);
      expect(spec.reward, `T${tide} reward > T${tide - 5}`).toBeGreaterThan(prevReward);
      expect(spec.reward, `T${tide} exact reward formula`).toBe(
        Math.max(def.reward, Math.round(220 * Math.pow(1.03, tide - 20))),
      );

      // Bounded contactDamage <= 26 (no 2.33x spike on T25/T45 Ironspine)
      expect(spec.contactDamage, `T${tide} contactDamage <= 26`).toBeLessThanOrEqual(26);
      expect(spec.contactDamage, `T${tide} contactDamage >= 15`).toBeGreaterThanOrEqual(15);

      prevHp = spec.maxHp;
      prevAnalyticalEhp = analyticalEhp;
      prevRoundedEhp = roundedEhp;
      prevReward = spec.reward;
    }

    // Explicit multi-shred (0.00, 0.55, 0.68, 0.85, 1.00) T20->T25->T30->T35->T40->T45 monotonicity & bounded jump
    for (const shred of [0.0, 0.55, 0.68, 0.85, 1.0] as const) {
      let prevShredEhp =
        t20Spec.maxHp * computeTidebringerTotalEhpMultiplier(t20Def, shred);
      for (const tide of [25, 30, 35, 40, 45] as const) {
        const spec = makeWardenSpec(tide);
        const def = TIDEBRINGER_BY_ID[spec.tidebringerId!]!;
        const curShredEhp = spec.maxHp * computeTidebringerTotalEhpMultiplier(def, shred);
        const ratio = curShredEhp / prevShredEhp;

        // Strictly monotonic across ALL shred tiers (0%..100%)
        expect(ratio, `shred=${shred} T${tide - 5}->T${tide} strictly monotonic > 1.25x`).toBeGreaterThan(1.25);
        expect(ratio, `shred=${shred} T${tide - 5}->T${tide} bounded < 1.50x`).toBeLessThan(1.5);

        // At realistic endgame armor shred >= 0.55, every 5-tide step (including T25->T30) stays <= 1.40x (tight +27%..+38% band)
        if (shred >= 0.55) {
          expect(ratio, `shred=${shred} T${tide - 5}->T${tide} >= 1.27x`).toBeGreaterThanOrEqual(1.27);
          expect(ratio, `shred=${shred} T${tide - 5}->T${tide} <= 1.40x`).toBeLessThanOrEqual(1.4);
        }

        prevShredEhp = curShredEhp;
      }
    }
  });

  it('preserves 90-tick Endless Boss entrance delay ahead of #7..#12 expansion groups (>= 120t) and 0 elites on T25..T60', () => {
    for (const tide of [25, 30, 35, 40, 45, 50, 55, 60] as const) {
      const cfg = getDefaultTideConfig(tide);
      expect(cfg.isBossTide, `T${tide} isBossTide`).toBe(true);
      const ts = buildTideState(cfg);
      const bossSpawns = ts.pendingSpawns.filter((p) => p.spec.isBoss);
      const eliteSpawns = ts.pendingSpawns.filter((p) => p.spec.eliteAffix !== undefined);
      const nonBossSpawns = ts.pendingSpawns.filter((p) => !p.spec.isBoss);

      expect(bossSpawns, `T${tide} single boss`).toHaveLength(1);
      expect(bossSpawns[0]!.spawnAtTick, `T${tide} boss delay 90t`).toBe(90);
      expect(bossSpawns[0]!.spec, `T${tide} config boss matches makeWardenSpec`).toEqual(
        makeWardenSpec(tide),
      );
      expect(eliteSpawns, `T${tide} zero elites`).toHaveLength(0);

      for (const p of nonBossSpawns) {
        if ((EXPANSION_ASHLING_IDS as readonly string[]).includes(p.spec.id)) {
          expect(p.spawnAtTick, `T${tide} ${p.spec.id} spawns >= 120t`).toBeGreaterThanOrEqual(120);
        }
      }
    }
  });

  it('delivers live T25 Ironspine combat with normalized HP/shields, bounded contactDamage=26, monotonic scrap reward=255, and twin-run determinism', () => {
    const runT25 = () => {
      const state = createSimState(64025, {
        totalTides: 30,
        enableUpgrades: false,
        maxHp: 5000,
        turretSpec: makePrecisionTurret({ damage: 650 }),
        tideProvider: makeSoloBossProvider(25),
      });
      const boss = advanceUntilBossEngaged(state);
      expect(boss.tidebringerId).toBe('tidebringer-ironspine');
      expect(boss.maxHp).toBe(8160);
      expect(boss.maxShield).toBe(2285);
      expect(boss.contactDamage).toBe(26);
      expect(boss.reward).toBe(255);

      const scrapBeforeKill = state.scrap;
      let sawP2 = false;
      let sawP3 = false;
      let p3Shield = 0;
      let killed = false;

      for (let t = 0; t < 500 && !killed; t += 1) {
        const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: true });
        if (boss.formIndex === 2) {
          sawP2 = true;
        }
        if (boss.formIndex === 3 && !sawP3) {
          sawP3 = true;
          p3Shield = boss.maxShield;
        }
        if (evs.some((e) => e.type === 'kill' && e.targetId === boss.id)) {
          killed = true;
        }
      }

      expect(sawP2).toBe(true);
      expect(sawP3).toBe(true);
      expect(p3Shield).toBe(Math.round(8160 * 0.14));
      expect(killed).toBe(true);
      // Boss reward alone must contribute at least 255 scrap (non-regressive vs T20's 220)
      expect(state.scrap - scrapBeforeKill).toBeGreaterThanOrEqual(255);

      return hashSimState(state);
    };

    const hashA = runT25();
    const hashB = runT25();
    expect(hashA).toBe(hashB);
  });

  it('keeps T1..T20 Boss specs (HP, shield, contactDamage, reward, delay) and T1/T20 golden hashes 100% bit-identical', () => {
    const canonical = [
      { tide: 5, id: 'tidebringer-ironspine', maxHp: 560, maxShield: 157, contactDamage: 35, reward: 65, delay: 180 },
      { tide: 10, id: 'tidebringer-veilcaster', maxHp: 1140, maxShield: 182, contactDamage: 26, reward: 95, delay: 180 },
      { tide: 15, id: 'tidebringer-breachfang', maxHp: 2100, maxShield: 294, contactDamage: 24, reward: 130, delay: 180 },
      { tide: 20, id: 'tidebringer-ashencrown', maxHp: 7200, maxShield: 288, contactDamage: 15, reward: 220, delay: 90 },
    ] as const;

    for (const c of canonical) {
      const spec = makeWardenSpec(c.tide);
      expect(spec.tidebringerId).toBe(c.id);
      expect(spec.maxHp).toBe(c.maxHp);
      expect(spec.maxShield).toBe(c.maxShield);
      expect(spec.contactDamage).toBe(c.contactDamage);
      expect(spec.reward).toBe(c.reward);

      const cfg = getDefaultTideConfig(c.tide);
      const bossGroup = cfg.groups.find((g) => g.spec.isBoss)!;
      expect(bossGroup.startDelayTicks).toBe(c.delay);
      expect(bossGroup.spec).toEqual(spec);
    }

    // Golden hash parity: Natural T1 (7fba545d) & Natural T20 (01ae6b67)
    const s1 = createSimState(20260401);
    for (let t = 0; t < 300; t += 1) {
      stepSim(s1, { aimX: 270, aimY: 260, holdFire: true });
    }
    expect(hashSimState(s1)).toBe('7fba545d');

    const s20 = createSimState(7, {
      startTide: 20,
      maxHp: 1_000_000,
      enableUpgrades: false,
    });
    for (let t = 0; t < 360; t += 1) {
      stepSim(s20, { aimX: TURRET_X, aimY: 200 });
    }
    expect(hashSimState(s20)).toBe('01ae6b67');
  });

  it('validates pure helper contracts (computeTidebringerTotalEhpMultiplier, makeTidebringerSpec endlessTide, extreme caps & non-finite safety)', () => {
    const iron = TIDEBRINGER_BY_ID['tidebringer-ironspine'];
    const veil = TIDEBRINGER_BY_ID['tidebringer-veilcaster'];
    const breach = TIDEBRINGER_BY_ID['tidebringer-breachfang'];
    const crown = TIDEBRINGER_BY_ID['tidebringer-ashencrown'];

    // Default refArmorShred = ENDLESS_EHP_REF_SHRED (0.55)
    expect(computeTidebringerTotalEhpMultiplier(iron)).toBeCloseTo(
      1 + 0.28 / (1 - 0.48 * 0.45) + 0.14 / (1 - 0.35 * 0.45),
      10,
    );
    expect(computeTidebringerTotalEhpMultiplier(veil)).toBeCloseTo(
      1 + 0.16 / (1 - 0.4 * 0.45) + 0.1 / (1 - 0.32 * 0.45) + 0.08 / (1 - 0.25 * 0.45),
      10,
    );
    expect(computeTidebringerTotalEhpMultiplier(breach)).toBeCloseTo(
      1 + 0.14 / (1 - 0.35 * 0.45) + 0.05 / (1 - 0.22 * 0.45) + 0.08 / (1 - 0.3 * 0.45),
      10,
    );
    expect(computeTidebringerTotalEhpMultiplier(crown)).toBeCloseTo(
      1 + 0.04 / (1 - 0.24 * 0.45) + 0.1 / (1 - 0.24 * 0.45) + 0.12 / (1 - 0.22 * 0.45),
      10,
    );

    // Explicit refArmorShred = 0.00 (unshredded), 1.00 (full shred), and non-finite / out-of-range sanitization
    expect(computeTidebringerTotalEhpMultiplier(iron, 0)).toBeCloseTo(
      1 + 0.28 / 0.52 + 0.14 / 0.65,
      10,
    );
    expect(computeTidebringerTotalEhpMultiplier(iron, 1)).toBeCloseTo(1 + 0.28 + 0.14, 10);
    expect(computeTidebringerTotalEhpMultiplier(iron, Number.NaN)).toBeCloseTo(
      computeTidebringerTotalEhpMultiplier(iron, ENDLESS_EHP_REF_SHRED),
      10,
    );
    expect(computeTidebringerTotalEhpMultiplier(iron, -5)).toBeCloseTo(
      computeTidebringerTotalEhpMultiplier(iron, 0),
      10,
    );
    expect(computeTidebringerTotalEhpMultiplier(iron, 5)).toBeCloseTo(
      computeTidebringerTotalEhpMultiplier(iron, 1),
      10,
    );

    // Direct makeTidebringerSpec with endlessTide matches makeWardenSpec; without endlessTide stays canonical T5
    expect(makeTidebringerSpec(iron, getTideHpScale(25), undefined, 25)).toEqual(makeWardenSpec(25));
    expect(makeTidebringerSpec(iron, getTideHpScale(5))).toEqual(makeWardenSpec(5));
    expect(makeTidebringerSpec(iron, getTideHpScale(5), undefined, 20)).toEqual(makeWardenSpec(5));

    // Helper direct outputs
    expect(computeEndlessTidebringerMaxHp(iron, 25)).toBe(8160);
    expect(computeEndlessTidebringerReward(iron, 25)).toBe(255);
    expect(computeEndlessTidebringerReward(iron, 20)).toBe(65);
    expect(computeEndlessTidebringerContactDamage(iron)).toBe(26);
    expect(computeEndlessTidebringerContactDamage(veil)).toBe(26);
    expect(computeEndlessTidebringerContactDamage(breach)).toBe(24);
    expect(computeEndlessTidebringerContactDamage(crown)).toBe(15);

    // Extreme tides & non-finite safety stay cleanly finite and capped
    for (const extremeTide of [250, 500, 1000] as const) {
      const spec = makeWardenSpec(extremeTide);
      expect(Number.isFinite(spec.maxHp)).toBe(true);
      expect(spec.maxHp).toBeGreaterThan(7200);
      expect(spec.maxHp).toBeLessThanOrEqual(1_000_000_000);
      expect(Number.isFinite(spec.reward)).toBe(true);
      expect(spec.reward).toBeGreaterThanOrEqual(220);
      expect(spec.reward).toBeLessThanOrEqual(1_000_000);
      expect(spec.contactDamage).toBeLessThanOrEqual(26);
    }

    // Custom extreme shieldDR (>= 1) & NaN ratios clamp safely without division-by-zero or NaN
    const extremeDef: TidebringerDef = {
      ...iron,
      phases: [
        { ...iron.phases[0], shieldGrantRatio: 5, shieldDamageReduction: 0.99 },
        { ...iron.phases[1], shieldGrantRatio: Number.NaN, shieldDamageReduction: Number.NaN },
        { ...iron.phases[2], shieldGrantRatio: -1, shieldDamageReduction: -1 },
      ],
    };
    const safeMultDefault = computeTidebringerTotalEhpMultiplier(extremeDef);
    expect(Number.isFinite(safeMultDefault)).toBe(true);
    expect(safeMultDefault).toBeCloseTo(1 + 2 / (1 - 0.9 * 0.45), 10);
    const safeMultZeroShred = computeTidebringerTotalEhpMultiplier(extremeDef, 0);
    expect(Number.isFinite(safeMultZeroShred)).toBe(true);
    expect(safeMultZeroShred).toBeCloseTo(1 + 2 / 0.1, 10);
  });
});
