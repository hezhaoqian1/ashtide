import { describe, expect, it } from 'vitest';
import { CARD_BY_ID } from '../src/data/cards.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import type { CardEffect, TurretId } from '../src/data/types.ts';
import {
  ARMORED_ASHER_SPEC,
  ARMOR_MITIGATION_SCALE,
  DEFAULT_ASHER_SPEC,
  DEFAULT_TURRET_SPEC,
  FIXED_DT,
  ROAD_LEFT,
  ROAD_RIGHT,
  ROAD_TO_WORLD_SCALE,
  TICK_RATE,
  TURRET_X,
  applyUpgradeCard,
  createSimState,
  hashSimState,
  stepSim,
  turretDefToCreateSimOptions,
  type AsherSpec,
  type HitEvent,
  type SimInput,
  type SimState,
  type TideConfig,
} from '../src/sim/index.ts';

function getCardEffect<K extends CardEffect['kind']>(
  cardId: string,
  kind: K,
): Extract<CardEffect, { readonly kind: K }> {
  const card = CARD_BY_ID[cardId];
  if (!card) {
    throw new Error(`Missing card ${cardId}`);
  }
  const found = card.ruleHook.effects.find(
    (e): e is Extract<CardEffect, { readonly kind: K }> => e.kind === kind,
  );
  if (!found) {
    throw new Error(`Missing effect ${kind} on card ${cardId}`);
  }
  return found;
}

function makeStaticTideProvider(
  spec: AsherSpec,
  options: {
    readonly count?: number;
    readonly laneX?: readonly number[] | null;
    readonly startDelayTicks?: number;
    readonly spawnIntervalTicks?: number;
    readonly intermissionTicks?: number;
  } = {},
): (tide: number) => TideConfig {
  return (tide: number) => ({
    tide,
    name: `Batch1 第 ${tide} 潮`,
    isBossTide: false,
    intermissionTicks: options.intermissionTicks ?? 60,
    groups: [
      {
        spec,
        count: options.count ?? 1,
        spawnIntervalTicks: options.spawnIntervalTicks ?? 1,
        startDelayTicks: options.startDelayTicks ?? 0,
        ...(options.laneX !== null ? { laneX: options.laneX ?? [TURRET_X] } : {}),
      },
    ],
  });
}

describe('Batch 1 canonical rule-rewriting cards (5 cards)', () => {
  it('chassis-charge-capacitor (蓄压重发): enforces excludedTurrets, scales fireRate/damage/pierce/knockback/heatPerShot, and executes in combat', () => {
    const eff = getCardEffect('chassis-charge-capacitor', 'charge_release_cadence');

    const excludedIds: readonly TurretId[] = ['cinderlob', 'ridgebreaker', 'ashlance', 'tidereel'];
    for (const tid of excludedIds) {
      const opts = turretDefToCreateSimOptions(TURRET_BY_ID[tid]);
      const st = createSimState(1101, { ...opts });
      expect(applyUpgradeCard(st, 'chassis-charge-capacitor')).toBe(false);
    }

    const ashrainOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ashrain);
    const ashrainState = createSimState(1102, {
      ...ashrainOpts,
      turretSpec: {
        ...ashrainOpts.turretSpec,
        spreadRad: 0,
        heatSpreadRad: 0,
        critChance: 0,
      },
      enableUpgrades: false,
      tideProvider: makeStaticTideProvider(
        { ...DEFAULT_ASHER_SPEC, maxHp: 500, armor: 0, speed: 0, radius: 14, kbResist: 0 },
        { count: 3, laneX: [TURRET_X] },
      ),
    });

    const baseSpec = ashrainState.turret.spec;
    expect(applyUpgradeCard(ashrainState, 'chassis-charge-capacitor')).toBe(true);
    expect(applyUpgradeCard(ashrainState, 'chassis-charge-capacitor')).toBe(false); // maxStacks = 1

    expect(ashrainState.turret.spec.fireRate).toBeCloseTo(
      baseSpec.fireRate * eff.fireRateMultiplier,
      4,
    );
    expect(ashrainState.turret.spec.damage).toBeCloseTo(
      baseSpec.damage * eff.damageMultiplier,
      2,
    );
    expect(ashrainState.turret.spec.pierce).toBe(baseSpec.pierce + eff.pierceBonus);
    expect(ashrainState.turret.spec.knockback).toBeCloseTo(
      (baseSpec.knockback ?? 0) * eff.knockbackMultiplier,
      4,
    );
    expect(ashrainState.turret.spec.heatPerShot).toBeCloseTo(
      baseSpec.heatPerShot * eff.heatPerShotMultiplier,
      4,
    );

    // Spawn 3 lined-up targets: ashrain base pierce=1 (2 hits) -> +1 pierce = 3 hits!
    for (let i = 0; i < 3; i += 1) {
      stepSim(ashrainState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    }
    expect(ashrainState.ashers.length).toBe(3);
    const startYs = [640, 520, 400];
    for (let i = 0; i < 3; i += 1) {
      ashrainState.ashers[i]!.x = TURRET_X;
      ashrainState.ashers[i]!.y = startYs[i]!;
    }

    const hits: HitEvent[] = [];
    for (let t = 0; t < 40; t += 1) {
      const evs = stepSim(ashrainState, { aimX: TURRET_X, aimY: 200, holdFire: t === 0 });
      if (t === 0) {
        // 1 shot fired -> verify heatPerShot * 1.72 and fireCooldown = 1 / (fireRate * 0.58)
        expect(ashrainState.turret.shotsFired).toBe(1);
        const expectedFireCooldown = 1 / (baseSpec.fireRate * eff.fireRateMultiplier);
        expect(ashrainState.turret.fireCooldown).toBeCloseTo(expectedFireCooldown, 6);
        const expectedHeat =
          baseSpec.heatPerShot * eff.heatPerShotMultiplier - baseSpec.coolRate * FIXED_DT;
        expect(ashrainState.turret.heat).toBeCloseTo(expectedHeat, 4);
      }
      for (const ev of evs) {
        if (ev.type === 'hit') {
          hits.push(ev);
        }
      }
    }

    expect(hits.length).toBe(3);
    for (let i = 0; i < 3; i += 1) {
      expect(hits[i]!.damage).toBeCloseTo(ashrainState.turret.spec.damage, 3);
      expect(ashrainState.ashers[i]!.y).toBeCloseTo(
        startYs[i]! - (baseSpec.knockback ?? 0) * eff.knockbackMultiplier,
        3,
      );
    }

    // Mawbore also eligible
    const mawboreOpts = turretDefToCreateSimOptions(TURRET_BY_ID.mawbore);
    const mawboreState = createSimState(1103, { ...mawboreOpts });
    expect(applyUpgradeCard(mawboreState, 'chassis-charge-capacitor')).toBe(true);
    expect(mawboreState.turret.spec.pierce).toBe(mawboreOpts.turretSpec.pierce + eff.pierceBonus);
  });

  it('chassis-alternating-barrels (奇偶双膛): enforces minTide=5 & ashrain exclusion, alternates odd/even shots on shotsFired, zeroes all shred on even shots, and ignores BurnZone DPS', () => {
    const eff = getCardEffect('chassis-alternating-barrels', 'alternating_salvo_polarity');

    // Excluded on ashrain even at tide >= 4
    const ashrainOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ashrain);
    const ashrainState = createSimState(1201, { ...ashrainOpts });
    ashrainState.tide = 4;
    expect(applyUpgradeCard(ashrainState, 'chassis-alternating-barrels')).toBe(false);

    // Enforces minTide: 5 (upcomingTide = state.tide + 1 >= 5)
    const lanceOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ashlance);
    const lanceState = createSimState(1202, {
      ...lanceOpts,
      turretSpec: {
        ...lanceOpts.turretSpec,
        spreadRad: 0,
        critChance: 0,
        projectileSpeed: 2400,
      },
      enableUpgrades: false,
      tideProvider: makeStaticTideProvider(
        {
          ...ARMORED_ASHER_SPEC,
          maxHp: 5000,
          maxShield: 0,
          armor: 100,
          speed: 0,
          radius: 16,
          kbResist: 0,
        },
        { count: 2, laneX: [TURRET_X] },
      ),
    });
    lanceState.tide = 3; // upcomingTide = 4 < 5 -> rejected
    expect(applyUpgradeCard(lanceState, 'chassis-alternating-barrels')).toBe(false);
    lanceState.tide = 4; // upcomingTide = 5 >= 5 -> accepted
    expect(applyUpgradeCard(lanceState, 'chassis-alternating-barrels')).toBe(true);

    expect(lanceState.cardMods.hasAlternatingPolarity).toBe(true);
    expect(lanceState.cardMods.oddDamageMult).toBeCloseTo(eff.oddDamageMultiplier, 4);
    expect(lanceState.cardMods.oddArmorShredBonus).toBeCloseTo(eff.oddArmorShredBonus, 4);
    expect(lanceState.cardMods.oddKnockbackMult).toBeCloseTo(eff.oddKnockbackMultiplier, 4);
    expect(lanceState.cardMods.evenDamageMult).toBeCloseTo(eff.evenDamageMultiplier, 4);
    expect(lanceState.cardMods.evenKnockbackMult).toBeCloseTo(eff.evenKnockbackMultiplier, 4);
    expect(lanceState.cardMods.evenArmorShredMult).toBeCloseTo(eff.evenArmorShredMultiplier, 4);

    // Also stack cold_bore_burst to verify even shot zeroes ALL shred (baseArmorShred + coldBore + pierceArmorShredRamp)
    expect(applyUpgradeCard(lanceState, 'chassis-cold-bore-chamber')).toBe(true);

    stepSim(lanceState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    stepSim(lanceState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const front = lanceState.ashers[0]!;
    const rear = lanceState.ashers[1]!;
    front.x = TURRET_X;
    front.y = 560;
    rear.x = TURRET_X;
    rear.y = 400;

    const armorMult = (shred: number): number =>
      ARMOR_MITIGATION_SCALE / (ARMOR_MITIGATION_SCALE + 100 * (1 - shred));
    const coldEff = getCardEffect('chassis-cold-bore-chamber', 'cold_bore_burst');

    // Shot 1 (shotsFired === 0 -> odd): 0.85x dmg, +0.65 shred (clamped <= 1), 0x knockback
    lanceState.turret.heat = 0; // cold bore active (< 24%)
    const oddHits: HitEvent[] = [];
    for (let t = 0; t < 25; t += 1) {
      const evs = stepSim(lanceState, { aimX: TURRET_X, aimY: 200, holdFire: t === 0 });
      for (const ev of evs) {
        if (ev.type === 'hit') {
          oddHits.push(ev);
        }
      }
    }
    expect(lanceState.turret.shotsFired).toBe(1);
    expect(oddHits.length).toBe(2);
    const oddExpectedShred0 = Math.min(
      1,
      lanceOpts.baseArmorShred + coldEff.coldArmorShredBonus + eff.oddArmorShredBonus,
    );
    const oddExpectedRaw0 =
      lanceOpts.turretSpec.damage * coldEff.coldDamageMultiplier * eff.oddDamageMultiplier;
    expect(oddHits[0]!.damage).toBeCloseTo(oddExpectedRaw0 * armorMult(oddExpectedShred0), 3);
    expect(front.y).toBe(560); // 0x knockback on odd shot
    expect(rear.y).toBe(400);

    // Shot 2 (shotsFired === 1 -> even): 1.15x dmg, 2.60x knockback, ALL armor shred multiplied by 0 (including baseArmorShred, coldBore, and pierceArmorShredRamp)!
    lanceState.turret.heat = 0; // cold bore active again
    lanceState.turret.fireCooldown = 0;
    const evenHits: HitEvent[] = [];
    for (let t = 0; t < 25; t += 1) {
      const evs = stepSim(lanceState, { aimX: TURRET_X, aimY: 200, holdFire: t === 0 });
      for (const ev of evs) {
        if (ev.type === 'hit') {
          evenHits.push(ev);
        }
      }
    }
    expect(lanceState.turret.shotsFired).toBe(2);
    expect(evenHits.length).toBe(2);
    const evenExpectedRaw0 =
      lanceOpts.turretSpec.damage * coldEff.coldDamageMultiplier * eff.evenDamageMultiplier;
    const evenExpectedRaw1 =
      evenExpectedRaw0 * (1 + lanceOpts.turretSpec.pierceDamageRamp!);
    // Zero shred on BOTH front target AND pierced rear target!
    expect(evenHits[0]!.damage).toBeCloseTo(evenExpectedRaw0 * armorMult(0), 3);
    expect(evenHits[1]!.damage).toBeCloseTo(evenExpectedRaw1 * armorMult(0), 3);
    const expectedEvenKb = (lanceOpts.turretSpec.knockback ?? 0) * eff.evenKnockbackMultiplier;
    expect(front.y).toBeCloseTo(560 - expectedEvenKb, 3);
    expect(rear.y).toBeCloseTo(400 - expectedEvenKb, 3);

    // Cinderlob BurnZone DPS & shred remain completely decoupled from barrel polarity
    const cinderOpts = turretDefToCreateSimOptions(TURRET_BY_ID.cinderlob);
    const cinderBase = createSimState(1203, {
      ...cinderOpts,
      turretSpec: { ...cinderOpts.turretSpec, spreadRad: 0, heatSpreadRad: 0, critChance: 0 },
      enableUpgrades: false,
    });
    const cinderPolar = createSimState(1203, {
      ...cinderOpts,
      turretSpec: { ...cinderOpts.turretSpec, spreadRad: 0, heatSpreadRad: 0, critChance: 0 },
      enableUpgrades: false,
    });
    cinderPolar.tide = 4;
    expect(applyUpgradeCard(cinderPolar, 'chassis-alternating-barrels')).toBe(true);

    const fuseTicks = Math.round(cinderOpts.turretSpec.fuseSec! * TICK_RATE);
    for (let t = 0; t <= fuseTicks; t += 1) {
      stepSim(cinderBase, { aimX: TURRET_X, aimY: 420, holdFire: t === 0 });
      stepSim(cinderPolar, { aimX: TURRET_X, aimY: 420, holdFire: t === 0 });
    }
    expect(cinderBase.burnZones.length).toBe(1);
    expect(cinderPolar.burnZones.length).toBe(1);
    expect(cinderPolar.burnZones[0]!.dps).toBeCloseTo(cinderBase.burnZones[0]!.dps, 6);
    expect(cinderPolar.burnZones[0]!.armorShred).toBeCloseTo(
      cinderBase.burnZones[0]!.armorShred ?? 0,
      6,
    );
  });

  it('ballistics-gravity-tether (impact_snare_anchor): slows 0.56x for 3.0s non-stacking refresh, kbResist partial resist (0.8 -> 0.736), zeroes global knockback, scales direct & burn DPS 0.95x without burn snare', () => {
    const eff = getCardEffect('ballistics-gravity-tether', 'impact_snare_anchor');
    const expectedTicks = Math.round(eff.durationSec * TICK_RATE); // 180

    // 1. Direct hit snare + 0.95x direct damage + 0x knockback + non-stacking refresh + expiry + kbResist=0.8 -> 0.736x
    const ridgeOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker);
    const state = createSimState(1301, {
      ...ridgeOpts,
      turretSpec: {
        ...ridgeOpts.turretSpec,
        spreadRad: 0,
        critChance: 0,
        damage: 100,
        projectileSpeed: 2400,
      },
      enableUpgrades: false,
      tideProvider: makeStaticTideProvider(
        {
          ...DEFAULT_ASHER_SPEC,
          id: 'snare_probe',
          maxHp: 5000,
          armor: 0,
          speed: 100,
          radius: 14,
          kbResist: 0,
        },
        { count: 1, laneX: [TURRET_X] },
      ),
    });
    expect(applyUpgradeCard(state, 'ballistics-gravity-tether')).toBe(true);
    expect(applyUpgradeCard(state, 'chassis-overheat-blast')).toBe(true);

    expect(state.cardMods.snareSlowSpeedMult).toBeCloseTo(eff.slowSpeedMultiplier, 4);
    expect(state.cardMods.snareDurationSec).toBeCloseTo(eff.durationSec, 4);
    expect(state.cardMods.snareKnockbackMult).toBe(0);
    expect(state.cardMods.snareDirectDamageMult).toBeCloseTo(eff.directDamageMultiplier, 4);

    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const runner = state.ashers[0]!;
    runner.x = TURRET_X;
    runner.y = 200;

    // Fire 1 shot -> hits runner
    let hitEv: HitEvent | undefined;
    for (let t = 0; t < 15 && !hitEv; t += 1) {
      const evs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: t === 0 });
      hitEv = evs.find((e): e is HitEvent => e.type === 'hit');
    }
    expect(hitEv).toBeDefined();
    expect(hitEv!.damage).toBeCloseTo(100 * eff.directDamageMultiplier, 3);
    // Snare applied on hit tick and decremented by 1 in stepAshersAndBreaches on that same tick -> 179 left
    expect(runner.snareTicksLeft).toBe(expectedTicks - 1);
    expect(runner.snareSpeedMult).toBeCloseTo(eff.slowSpeedMultiplier, 4);

    // Verify exact snared speed over next 10 ticks (no knockback jump!)
    const yBefore10 = runner.y;
    for (let t = 0; t < 10; t += 1) {
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    }
    expect(runner.y - yBefore10).toBeCloseTo(100 * eff.slowSpeedMultiplier * 10 * FIXED_DT, 4);
    expect(runner.snareTicksLeft).toBe(expectedTicks - 11);

    // Repeat hit refreshes snareTicksLeft back to 180 (minus 1 tick) without stacking slow!
    state.turret.fireCooldown = 0;
    let secondHit: HitEvent | undefined;
    for (let t = 0; t < 15 && !secondHit; t += 1) {
      const evs = stepSim(state, { aimX: TURRET_X, aimY: runner.y, holdFire: t === 0 });
      secondHit = evs.find((e): e is HitEvent => e.type === 'hit');
    }
    expect(secondHit).toBeDefined();
    expect(runner.snareTicksLeft).toBe(expectedTicks - 1);
    const yBeforeRefreshCheck = runner.y;
    stepSim(state, { aimX: TURRET_X, aimY: runner.y, holdFire: false });
    expect(runner.y - yBeforeRefreshCheck).toBeCloseTo(100 * eff.slowSpeedMultiplier * FIXED_DT, 4);

    // Drain remaining snare ticks and confirm full speed resumes upon expiry
    while ((runner.snareTicksLeft ?? 0) > 0) {
      stepSim(state, { aimX: TURRET_X, aimY: runner.y, holdFire: false });
    }
    expect(runner.snareTicksLeft).toBe(0);
    expect(runner.snareSpeedMult).toBe(1);
    const yAfterExpiry = runner.y;
    stepSim(state, { aimX: TURRET_X, aimY: runner.y, holdFire: false });
    expect(runner.y - yAfterExpiry).toBeCloseTo(100 * FIXED_DT, 4);

    // Verify kbResist = 0.8 -> effective slow = 1 - (1 - slowSpeedMultiplier)*(1 - 0.8 * 0.5)
    runner.kbResist = 0.8;
    runner.y = 220;
    state.turret.fireCooldown = 0;
    state.turret.heat = 0;
    let armoredHit: HitEvent | undefined;
    for (let t = 0; t < 15 && !armoredHit; t += 1) {
      const evs = stepSim(state, { aimX: TURRET_X, aimY: 220, holdFire: t === 0 });
      armoredHit = evs.find((e): e is HitEvent => e.type === 'hit');
    }
    expect(armoredHit).toBeDefined();
    const yHeavyBefore = runner.y;
    stepSim(state, { aimX: TURRET_X, aimY: 220, holdFire: false });
    const expectedHeavyMult = 1 - (1 - eff.slowSpeedMultiplier) * (1 - 0.8 * 0.5);
    expect(runner.y - yHeavyBefore).toBeCloseTo(100 * expectedHeavyMult * FIXED_DT, 4);

    // Overheat blast knockback also multiplied by snareKnockbackMult (0)
    runner.kbResist = 0;
    runner.y = 760;
    const yBeforeOverheat = runner.y;
    state.turret.heat = state.turret.spec.maxHeat - 1;
    state.turret.fireCooldown = 0;
    const ohEvs = stepSim(state, { aimX: TURRET_X, aimY: 760, holdFire: true });
    expect(ohEvs.some((e) => e.type === 'overheat_blast')).toBe(true);
    // Moved forward slightly (snared), zero knockback backward!
    expect(runner.y).toBeGreaterThan(yBeforeOverheat);

    // 2. BurnZone honors 0.95x DPS and does NOT apply/refresh snare
    const cinderOpts = turretDefToCreateSimOptions(TURRET_BY_ID.cinderlob);
    const burnState = createSimState(1302, {
      ...cinderOpts,
      turretSpec: { ...cinderOpts.turretSpec, spreadRad: 0, heatSpreadRad: 0, critChance: 0 },
      enableUpgrades: false,
      tideProvider: makeStaticTideProvider(
        { ...DEFAULT_ASHER_SPEC, maxHp: 5000, armor: 0, speed: 0, radius: 14 },
        { count: 1, laneX: [TURRET_X] },
      ),
    });
    expect(applyUpgradeCard(burnState, 'ballistics-gravity-tether')).toBe(true);
    stepSim(burnState, { aimX: TURRET_X, aimY: 420, holdFire: false });
    const burnDummy = burnState.ashers[0]!;
    burnDummy.x = TURRET_X;
    burnDummy.y = 420;
    // Place burn zone manually to isolate BurnZone DoT without mortar direct hit
    burnState.burnZones.push({
      id: 9001,
      x: TURRET_X,
      y: 420,
      radius: 70,
      dps: 100,
      remainingTicks: 10,
      maxTicks: 10,
    });
    stepSim(burnState, { aimX: TURRET_X, aimY: 420, holdFire: false });
    expect(burnDummy.hp).toBeCloseTo(5000 - 100 * FIXED_DT * eff.directDamageMultiplier, 4);
    expect(burnDummy.snareTicksLeft ?? 0).toBe(0);

    // 3. Ricochet bounced hit applies snare, while bounced damage skips 0.95x direct penalty
    const ricoState = createSimState(1303, {
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        spreadRad: 0,
        damage: 100,
        critChance: 0,
        projectileSpeed: 960,
      },
      enableUpgrades: false,
      tideProvider: makeStaticTideProvider(
        { ...DEFAULT_ASHER_SPEC, maxHp: 5000, armor: 0, speed: 0, radius: 14 },
        { count: 2, laneX: [270, 330] },
      ),
    });
    expect(applyUpgradeCard(ricoState, 'ballistics-gravity-tether')).toBe(true);
    expect(applyUpgradeCard(ricoState, 'ballistics-ricochet-edge')).toBe(true);
    stepSim(ricoState, { aimX: 270, aimY: 440, holdFire: false });
    stepSim(ricoState, { aimX: 270, aimY: 440, holdFire: false });
    const primary = ricoState.ashers[0]!;
    const secondary = ricoState.ashers[1]!;
    primary.x = 270;
    primary.y = 440;
    secondary.x = 330;
    secondary.y = 440;

    const ricoEff = getCardEffect('ballistics-ricochet-edge', 'ricochet_on_hit');
    const ricoHits: HitEvent[] = [];
    for (let t = 0; t < 40; t += 1) {
      const evs = stepSim(ricoState, { aimX: 270, aimY: 440, holdFire: t === 0 });
      for (const ev of evs) {
        if (ev.type === 'hit') {
          ricoHits.push(ev);
        }
      }
    }
    expect(ricoHits.length).toBe(2);
    expect(ricoHits[0]!.damage).toBeCloseTo(
      100 * ricoEff.directDamageMultiplier * eff.directDamageMultiplier,
      3,
    );
    expect(ricoHits[1]!.damage).toBeCloseTo(100 * ricoEff.bouncedDamageMultiplier, 3);
    expect(secondary.snareTicksLeft).toBeGreaterThan(150);

    // 4. Returning blade applies snare on return pass
    const bladeOpts = turretDefToCreateSimOptions(TURRET_BY_ID.tidereel);
    const bladeState = createSimState(1304, {
      ...bladeOpts,
      turretSpec: { ...bladeOpts.turretSpec, spreadRad: 0, heatSpreadRad: 0, critChance: 0 },
      enableUpgrades: false,
      tideProvider: makeStaticTideProvider(
        { ...DEFAULT_ASHER_SPEC, maxHp: 5000, armor: 0, speed: 0, radius: 16 },
        { count: 1, laneX: [TURRET_X] },
      ),
    });
    expect(applyUpgradeCard(bladeState, 'ballistics-gravity-tether')).toBe(true);
    stepSim(bladeState, { aimX: TURRET_X, aimY: 360, holdFire: false });
    const bladeTarget = bladeState.ashers[0]!;
    bladeTarget.x = TURRET_X;
    bladeTarget.y = 360;
    for (let t = 0; t < 60; t += 1) {
      stepSim(bladeState, { aimX: TURRET_X, aimY: 360, holdFire: t === 0 });
    }
    expect(bladeTarget.snareTicksLeft).toBeGreaterThan(100);
  });

  it('ballistics-sniper-horizon (long_range_acceleration): excludes mawbore, scales road-unit far/mid/near damage, rolls deterministic +14% bonus crit only if non-crit, and ignores BurnZone DPS', () => {
    const eff = getCardEffect('ballistics-sniper-horizon', 'long_range_acceleration');

    // Excluded on mawbore
    const mawboreOpts = turretDefToCreateSimOptions(TURRET_BY_ID.mawbore);
    const mawboreState = createSimState(1401, { ...mawboreOpts });
    expect(applyUpgradeCard(mawboreState, 'ballistics-sniper-horizon')).toBe(false);

    // Verify distance bands in road units:
    // distRoad = Math.hypot(asher.x - TURRET_X, asher.y - TURRET_Y) / ROAD_TO_WORLD_SCALE
    // far > 560 -> world dist > 420 -> y < 440 (e.g. y = 260 -> distWorld=600, distRoad=800)
    // mid [260, 560] -> world dist [195, 420] -> y in [440, 665] (e.g. y = 560 -> distWorld=300, distRoad=400)
    // near < 260 -> world dist < 195 -> y > 665 (e.g. y = 740 -> distWorld=120, distRoad=160)
    const measureHitAtY = (
      seed: number,
      targetY: number,
      critChance: number,
    ): { readonly hit: HitEvent; readonly state: SimState } => {
      const st = createSimState(seed, {
        turretSpec: {
          ...DEFAULT_TURRET_SPEC,
          spreadRad: 0,
          damage: 100,
          critChance,
          critMultiplier: 2.0,
          projectileSpeed: 2400,
        },
        enableUpgrades: false,
        tideProvider: makeStaticTideProvider(
          { ...DEFAULT_ASHER_SPEC, maxHp: 5000, armor: 0, speed: 0, radius: 14 },
          { count: 1, laneX: [TURRET_X] },
        ),
      });
      expect(applyUpgradeCard(st, 'ballistics-sniper-horizon')).toBe(true);
      stepSim(st, { aimX: TURRET_X, aimY: targetY, holdFire: false });
      st.ashers[0]!.x = TURRET_X;
      st.ashers[0]!.y = targetY;

      for (let t = 0; t < 25; t += 1) {
        const evs = stepSim(st, { aimX: TURRET_X, aimY: targetY, holdFire: t === 0 });
        const hit = evs.find((e): e is HitEvent => e.type === 'hit');
        if (hit) {
          return { hit, state: st };
        }
      }
      throw new Error(`Expected hit at y=${targetY}`);
    };

    const nearRes = measureHitAtY(1402, 740, 0); // distRoad = 160 < 260
    expect(nearRes.hit.isCrit).toBe(false);
    expect(nearRes.hit.damage).toBeCloseTo(100 * eff.nearDamageMultiplier, 3);

    const midRes = measureHitAtY(1403, 560, 0); // distRoad = 400 in [260, 560]
    expect(midRes.hit.isCrit).toBe(false);
    expect(midRes.hit.damage).toBeCloseTo(100, 3);

    // Far zone with critChance = 0: deterministic +14% bonus crit rolls across seeds
    let bonusCrits = 0;
    let nonCrits = 0;
    for (let s = 0; s < 100; s += 1) {
      const farRes = measureHitAtY(2000 + s, 260, 0); // distRoad = 800 > 560
      if (farRes.hit.isCrit) {
        bonusCrits += 1;
        expect(farRes.hit.damage).toBeCloseTo(100 * eff.farDamageMultiplier * 2.0, 3);
      } else {
        nonCrits += 1;
        expect(farRes.hit.damage).toBeCloseTo(100 * eff.farDamageMultiplier, 3);
      }
    }
    expect(bonusCrits).toBeGreaterThan(5);
    expect(nonCrits).toBeGreaterThan(70);

    // Already-crit projectile (critChance = 1) does NOT double-crit or advance rngState for bonus crit
    const guaranteedCrit = measureHitAtY(1404, 260, 1);
    expect(guaranteedCrit.hit.isCrit).toBe(true);
    expect(guaranteedCrit.hit.damage).toBeCloseTo(100 * 2.0 * eff.farDamageMultiplier, 3);

    // BurnZone DPS is NOT affected by long_range_acceleration at far or near distance
    const burnFarState = createSimState(1405, {
      enableUpgrades: false,
      tideProvider: makeStaticTideProvider(
        { ...DEFAULT_ASHER_SPEC, maxHp: 5000, armor: 0, speed: 0, radius: 14 },
        { count: 1, laneX: [TURRET_X] },
      ),
    });
    expect(applyUpgradeCard(burnFarState, 'ballistics-sniper-horizon')).toBe(true);
    stepSim(burnFarState, { aimX: TURRET_X, aimY: 260, holdFire: false });
    const burnDummy = burnFarState.ashers[0]!;
    burnDummy.x = TURRET_X;
    burnDummy.y = 260; // far distance (800 road units)
    burnFarState.burnZones.push({
      id: 9002,
      x: TURRET_X,
      y: 260,
      radius: 70,
      dps: 120,
      remainingTicks: 10,
      maxTicks: 10,
    });
    stepSim(burnFarState, { aimX: TURRET_X, aimY: 260, holdFire: false });
    expect(burnDummy.hp).toBeCloseTo(5000 - 120 * FIXED_DT, 4);
  });

  it('tide-narrow-choke (corridor_chokepoint_compression): excludes ashrain/mawbore/tidereel, compresses random & explicit spawn X by 65% around road center, and scales enemy HP & shield by 1.15x', () => {
    const eff = getCardEffect('tide-narrow-choke', 'corridor_chokepoint_compression');

    const excludedIds: readonly TurretId[] = ['ashrain', 'mawbore', 'tidereel'];
    for (const tid of excludedIds) {
      const opts = turretDefToCreateSimOptions(TURRET_BY_ID[tid]);
      const st = createSimState(1501, { ...opts });
      expect(applyUpgradeCard(st, 'tide-narrow-choke')).toBe(false);
    }

    const radius = 12;
    const midX = (ROAD_LEFT + ROAD_RIGHT) * 0.5; // 270
    const compressedMinX = midX + (ROAD_LEFT + radius - midX) * eff.spawnWidthMultiplier;
    const compressedMaxX = midX + (ROAD_RIGHT - radius - midX) * eff.spawnWidthMultiplier;

    const baseState = createSimState(1502, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker),
      enableUpgrades: false,
      tideProvider: makeStaticTideProvider(
        {
          ...ARMORED_ASHER_SPEC,
          maxHp: 200,
          maxShield: 100,
          speed: 0,
          radius,
        },
        { count: 40, laneX: null, spawnIntervalTicks: 1, startDelayTicks: 0 },
      ),
    });
    const chokedState = createSimState(1502, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker),
      enableUpgrades: false,
      tideProvider: makeStaticTideProvider(
        {
          ...ARMORED_ASHER_SPEC,
          maxHp: 200,
          maxShield: 100,
          speed: 0,
          radius,
        },
        { count: 40, laneX: null, spawnIntervalTicks: 1, startDelayTicks: 0 },
      ),
    });
    expect(applyUpgradeCard(chokedState, 'tide-narrow-choke')).toBe(true);
    expect(chokedState.cardMods.spawnWidthMultiplier).toBeCloseTo(eff.spawnWidthMultiplier, 4);
    expect(chokedState.cardMods.enemyHpMultiplier).toBeCloseTo(eff.enemyHpMultiplier, 4);

    for (let t = 0; t < 45; t += 1) {
      stepSim(baseState, { aimX: TURRET_X, aimY: 200, holdFire: false });
      stepSim(chokedState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    }

    expect(baseState.ashers.length).toBe(40);
    expect(chokedState.ashers.length).toBe(40);

    // Baseline spawns outside compressed corridor; choked spawns stay strictly inside 65% width!
    const baseOutliers = baseState.ashers.filter(
      (a) => a.x < compressedMinX - 1e-4 || a.x > compressedMaxX + 1e-4,
    );
    expect(baseOutliers.length).toBeGreaterThan(5);
    for (const a of chokedState.ashers) {
      expect(a.x).toBeGreaterThanOrEqual(compressedMinX - 1e-6);
      expect(a.x).toBeLessThanOrEqual(compressedMaxX + 1e-6);
      expect(a.maxHp).toBe(Math.round(200 * eff.enemyHpMultiplier)); // 230
      expect(a.maxShield).toBe(Math.round(100 * eff.enemyHpMultiplier)); // 115
    }

    // Explicit laneX [105, 435] compresses cleanly around midX = 270
    const laneState = createSimState(1503, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID.ashlance),
      enableUpgrades: false,
      tideProvider: makeStaticTideProvider(
        { ...DEFAULT_ASHER_SPEC, maxHp: 100, speed: 0, radius },
        { count: 2, laneX: [105, 435], spawnIntervalTicks: 1, startDelayTicks: 0 },
      ),
    });
    expect(applyUpgradeCard(laneState, 'tide-narrow-choke')).toBe(true);
    stepSim(laneState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    stepSim(laneState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(laneState.ashers[0]!.x).toBeCloseTo(midX + (105 - midX) * eff.spawnWidthMultiplier, 4);
    expect(laneState.ashers[1]!.x).toBeCloseTo(midX + (435 - midX) * eff.spawnWidthMultiplier, 4);
  });

  it('maintains 100% hashSimState determinism, JSON round-trip parity, and snare/shred/cardMods hash sensitivity across all 5 Batch 1 cards', () => {
    const runScenario = (seed: number): { readonly hashes: string[]; readonly state: SimState } => {
      const state = createSimState(seed, {
        totalTides: 3,
        turretSpec: {
          ...DEFAULT_TURRET_SPEC,
          id: 'batch1-unrestricted',
          damage: 32,
          knockback: 12,
          pierce: 1,
          critChance: 0.1,
          critMultiplier: 1.8,
        },
        tideProvider: makeStaticTideProvider(
          {
            ...ARMORED_ASHER_SPEC,
            maxHp: 240,
            maxShield: 80,
            armor: 30,
            speed: 48,
            radius: 16,
            kbResist: 0.5,
          },
          { count: 4, laneX: null, spawnIntervalTicks: 8, startDelayTicks: 2, intermissionTicks: 0 },
        ),
      });
      state.tide = 4; // allow minTide: 5 card too
      expect(applyUpgradeCard(state, 'chassis-charge-capacitor')).toBe(true);
      expect(applyUpgradeCard(state, 'chassis-alternating-barrels')).toBe(true);
      expect(applyUpgradeCard(state, 'ballistics-gravity-tether')).toBe(true);
      expect(applyUpgradeCard(state, 'ballistics-sniper-horizon')).toBe(true);
      expect(applyUpgradeCard(state, 'tide-narrow-choke')).toBe(true);

      const hashes: string[] = [hashSimState(state)];
      for (let t = 0; t < 240; t += 1) {
        const target = state.ashers[0];
        const input: SimInput = target
          ? { aimX: target.x, aimY: target.y, holdFire: true }
          : { aimX: TURRET_X, aimY: 200, holdFire: true };
        stepSim(state, input);
        hashes.push(hashSimState(state));
      }
      return { hashes, state };
    };

    const runA = runScenario(1601);
    const runB = runScenario(1601);
    expect(runA.hashes).toEqual(runB.hashes);

    // JSON round-trip & structuredClone preserve exact hash
    const cloned = structuredClone(runA.state);
    const jsonCloned = JSON.parse(JSON.stringify(runA.state)) as SimState;
    expect(hashSimState(cloned)).toBe(hashSimState(runA.state));
    expect(hashSimState(jsonCloned)).toBe(hashSimState(runA.state));

    // Verify new Asher & Projectile hash fields directly mutate hashSimState
    const probe = structuredClone(runA.state);
    const baseHash = hashSimState(probe);
    probe.ashers.push({
      id: 99999,
      kind: 'ash-dragger',
      name: '灰行者',
      archetype: 'crawler',
      x: 270,
      y: 300,
      vx: 0,
      vy: 40,
      radius: 12,
      hp: 30,
      maxHp: 30,
      shield: 0,
      maxShield: 0,
      armor: 0,
      hardness: 0,
      speed: 40,
      contactDamage: 5,
      reward: 3,
      isBoss: false,
      formIndex: 0,
      hitFlashMs: 0,
      snareTicksLeft: 0,
      snareSpeedMult: 1,
    });
    const withAsherHash = hashSimState(probe);
    expect(withAsherHash).not.toBe(baseHash);

    probe.ashers[probe.ashers.length - 1]!.snareTicksLeft = 120;
    expect(hashSimState(probe)).not.toBe(withAsherHash);
    probe.ashers[probe.ashers.length - 1]!.snareTicksLeft = 0;
    probe.ashers[probe.ashers.length - 1]!.snareSpeedMult = 0.56;
    expect(hashSimState(probe)).not.toBe(withAsherHash);

    const withProj = structuredClone(runA.state);
    withProj.projectiles.push({
      id: 88888,
      weaponId: 'ashlance',
      x: 270,
      y: 500,
      prevX: 270,
      prevY: 510,
      vx: 0,
      vy: -900,
      radius: 5,
      damage: 40,
      baseDamage: 40,
      isCrit: false,
      pierceLeft: 0,
      piercedCount: 0,
      bouncesLeft: 0,
      bouncedCount: 0,
      hitIds: [],
      lifeTicks: 1,
    });
    const baseProjHash = hashSimState(withProj);
    withProj.projectiles[withProj.projectiles.length - 1]!.armorShredMult = 0;
    expect(hashSimState(withProj)).not.toBe(baseProjHash);

    // Check ROAD_TO_WORLD_SCALE consistency sanity
    expect(ROAD_TO_WORLD_SCALE).toBe(0.75);
  });
});
