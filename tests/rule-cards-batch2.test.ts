import { describe, expect, it } from 'vitest';
import { CARD_BY_ID, UPGRADE_CARDS } from '../src/data/cards.ts';
import { ALL_UPGRADE_CARDS } from '../src/data/cardsExpansion.ts';
import { ASHLING_BY_ID } from '../src/data/enemies.ts';
import { TIDEBRINGER_BY_ID } from '../src/data/tidebringers.ts';
import { FIELD_TUNING_BY_ID } from '../src/data/tunings.ts';
import { TURRETS, TURRET_BY_ID } from '../src/data/turrets.ts';
import type { CardEffect, TurretId, UpgradeCardDef } from '../src/data/types.ts';
import {
  ARMORED_ASHER_SPEC,
  DEFAULT_ASHER_SPEC,
  DEFAULT_TURRET_SPEC,
  DEFENSE_LINE_Y,
  IMPLEMENTED_UPGRADE_CARDS,
  IMPLEMENTED_UPGRADE_CARD_IDS,
  ROAD_TO_WORLD_SCALE,
  TICK_RATE,
  TOP_ENGAGE_Y,
  TURRET_X,
  TURRET_Y,
  applyFieldTuning,
  applyUpgradeCard,
  beginTide,
  createSimState,
  fastForwardSimToTide,
  hashSimState,
  isCardImplemented,
  makeAsherSpecFromDef,
  makeTidebringerSpec,
  stepSim,
  turretDefToCreateSimOptions,
  type Asher,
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
    name: `Batch2 第 ${tide} 潮`,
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

function makeTestAsher(overrides: Partial<Asher> & { readonly id: number }): Asher {
  return {
    kind: 'ash-dragger',
    name: '痂灰蠕者',
    archetype: 'crawler',
    x: TURRET_X,
    y: 420,
    vx: 0,
    vy: 0,
    radius: 14,
    hp: 300,
    maxHp: 300,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0,
    speed: 0,
    contactDamage: 10,
    reward: 10,
    isBoss: false,
    formIndex: 0,
    hitFlashMs: 0,
    ...overrides,
  };
}

describe('Batch 2 canonical rule-rewriting cards (final 5 cards -> 20/20 live)', () => {
  it('registers ALL 20/20 canonical UPGRADE_CARDS in IMPLEMENTED_UPGRADE_CARDS', () => {
    expect(UPGRADE_CARDS.length).toBe(20);
    expect(IMPLEMENTED_UPGRADE_CARDS.length).toBe(20);
    expect(IMPLEMENTED_UPGRADE_CARD_IDS.length).toBe(20);
    expect(IMPLEMENTED_UPGRADE_CARD_IDS).toEqual(UPGRADE_CARDS.map((c) => c.id));

    for (const batch2Id of [
      'survival-ablative-plates',
      'survival-reactive-counterbarrage',
      'survival-emergency-purge-shield',
      'tide-armor-salvage-bounty',
      'tide-split-harvest',
    ]) {
      expect(IMPLEMENTED_UPGRADE_CARD_IDS).toContain(batch2Id);
    }
  });

  it('survival-ablative-plates (regenerating_aegis_plate): scales maxHp 0.94x, blocks 1 enemy hit protecting wager clean-clear, recharges in exact 1.8s, resets on barrier-absorbed hits & self-burn, and never blocks overheat self-burn', () => {
    const eff = getCardEffect('survival-ablative-plates', 'regenerating_aegis_plate');
    const expectedRechargeTicks = Math.round(eff.rechargeSec * TICK_RATE); // 108

    const state = createSimState(2101, {
      maxHp: 100,
      enableUpgrades: false,
      turretSpec: { ...DEFAULT_TURRET_SPEC, coolRate: 0, overheatCoolRate: 0, heatPerShot: 60 },
      tideProvider: makeStaticTideProvider(
        { ...DEFAULT_ASHER_SPEC, maxHp: 999, speed: 0 },
        { count: 0 },
      ),
    });
    expect(applyUpgradeCard(state, 'survival-ablative-plates')).toBe(true);
    expect(applyUpgradeCard(state, 'survival-ablative-plates')).toBe(false); // maxStacks = 1
    expect(applyUpgradeCard(state, 'survival-emergency-purge-shield')).toBe(true);
    expect(applyUpgradeCard(state, 'survival-reactive-counterbarrage')).toBe(true);

    // Tradeoff: permanent maxHpMultiplier (0.90x) & hp clamped to new maxHp
    const expectedScaledMaxHp = Math.round(100 * eff.maxHpMultiplier);
    expect(state.maxHp).toBe(expectedScaledMaxHp);
    expect(state.hp).toBe(expectedScaledMaxHp);
    expect(state.cardMods.maxHpMultiplier).toBeCloseTo(eff.maxHpMultiplier, 4);
    expect(state.cardMods.aegisRechargeSec).toBeCloseTo(eff.rechargeSec, 4);
    expect(state.cardMods.aegisReady).toBe(true);
    expect(state.cardMods.aegisCooldownTicks).toBe(0);

    // Keep Tide 1 active with an off-lane spitter during the overheat self-burn check
    const spitter = makeTestAsher({
      id: 501,
      kind: 'ember-spitter',
      archetype: 'spitter',
      x: 105,
      y: DEFENSE_LINE_Y - 300,
      stopRange: 300,
      rangedAttackIntervalTicks: 200,
      rangedCooldownTicks: 200,
      contactDamage: 14,
      turretHeatOnHit: 25,
      hp: 300,
      maxHp: 300,
    });
    state.ashers.push(spitter);

    // 1. Overheat self-burn bypasses Aegis without consuming aegisReady!
    const expectedHpAfterBurn = expectedScaledMaxHp - 5;
    state.turret.heat = 95;
    state.turret.fireCooldown = 0;
    const burnEvs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: true });
    expect(burnEvs.some((e) => e.type === 'overheat' && e.entered)).toBe(true);
    expect(state.hp).toBe(expectedHpAfterBurn); // maxHp - 5 self-burn
    expect(state.cardMods.aegisReady).toBe(true); // NOT consumed by self-burn!
    // Reset turret & tide counters cleanly to test enemy hit blocking
    state.turret.overheated = false;
    state.turret.heat = 0;
    state.tideState.breachedInTide = 0;
    state.tideState.hullLossInTide = 0;

    // 2. Spitter attack blocked 100% by Aegis: zero hp loss, zero breach/hullLoss (wager safe), zero counter-salvo, turretHeatOnHit negated
    spitter.rangedCooldownTicks = 1;

    const blockEvs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(state.hp).toBe(expectedHpAfterBurn);
    expect(state.turret.heat).toBe(0); // turretHeatOnHit negated
    expect(state.tideState.breachedInTide).toBe(0);
    expect(state.tideState.hullLossInTide).toBe(0);
    expect(spitter.hp).toBe(300); // counter-salvo did NOT fire
    expect(blockEvs.some((e) => e.type === 'turret_hit')).toBe(false);
    expect(state.cardMods.aegisReady).toBe(false);
    expect(state.cardMods.aegisCooldownTicks).toBe(expectedRechargeTicks);

    // 3. After 50 ticks, a hit 100% absorbed by manual_vent_barrier STILL resets Aegis recharge timer!
    for (let t = 0; t < 50; t += 1) {
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    }
    expect(state.cardMods.aegisCooldownTicks).toBe(expectedRechargeTicks - 50);
    state.cardMods.ventBarrierHp = 50;
    spitter.rangedCooldownTicks = 1;
    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(state.hp).toBe(expectedHpAfterBurn); // barrier absorbed 14
    expect(state.cardMods.ventBarrierHp).toBe(36);
    expect(state.cardMods.aegisReady).toBe(false);
    expect(state.cardMods.aegisCooldownTicks).toBe(expectedRechargeTicks); // reset!

    // 4. Advance expectedRechargeTicks - 1 ticks: still recharging; final tick recharges BEFORE enemy attack -> blocks!
    spitter.rangedAttackIntervalTicks = expectedRechargeTicks + 200;
    spitter.rangedCooldownTicks = expectedRechargeTicks + 200;
    for (let t = 0; t < expectedRechargeTicks - 1; t += 1) {
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    }
    expect(state.cardMods.aegisReady).toBe(false);
    expect(state.cardMods.aegisCooldownTicks).toBe(1);

    // Fire spitter on the exact recharge tick -> recharges at start of tick, then blocks this attack!
    spitter.rangedCooldownTicks = 1;
    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(state.hp).toBe(expectedHpAfterBurn);
    expect(state.cardMods.ventBarrierHp).toBe(36); // barrier untouched because regenerated Aegis blocked it!
    expect(state.cardMods.aegisReady).toBe(false);
    expect(state.cardMods.aegisCooldownTicks).toBe(expectedRechargeTicks);

    // 5. Overheat self-burn while recharging resets Aegis timer to 108
    for (let t = 0; t < 30; t += 1) {
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    }
    expect(state.cardMods.aegisCooldownTicks).toBe(expectedRechargeTicks - 30);
    state.turret.heat = 95;
    state.turret.fireCooldown = 0;
    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: true });
    expect(state.cardMods.aegisReady).toBe(false);
    expect(state.cardMods.aegisCooldownTicks).toBe(expectedRechargeTicks);

    // 6. New tide resets Aegis immediately to ready; hull_plating respects maxHpMultiplier
    state.cardMods.maxHpMultiplier = 0.5;
    const maxBeforePlating = state.maxHp;
    const hpBeforePlating = state.hp;
    const bulkhead = FIELD_TUNING_BY_ID['tuning-bulkhead-brace']!;
    const expectedPlatingGain =
      bulkhead.effect.kind === 'hull_plating'
        ? Math.round(bulkhead.effect.maxHpBonus * 0.5)
        : 0;
    expect(expectedPlatingGain).toBeGreaterThan(0);
    expect(applyFieldTuning(state, 'tuning-bulkhead-brace')).toBe(true);
    expect(state.maxHp).toBe(maxBeforePlating + expectedPlatingGain);
    expect(state.hp).toBe(hpBeforePlating + expectedPlatingGain);

    beginTide(state, 2, []);
    expect(state.cardMods.aegisReady).toBe(true);
    expect(state.cardMods.aegisCooldownTicks).toBe(0);
  });

  it('survival-reactive-counterbarrage (hit_triggered_counter_salvo): enforces exclusions, snipes attacker (inheriting falloff/charge/ricochet/snare) even while overheated, refunds heat & caps stagger when non-overheated, resets hold-fire repair, and obeys post-defeat guard', () => {
    const eff = getCardEffect('survival-reactive-counterbarrage', 'hit_triggered_counter_salvo');

    // Excluded turrets: ashrain & tidereel
    for (const tid of ['ashrain', 'tidereel'] as readonly TurretId[]) {
      const st = createSimState(2201, { ...turretDefToCreateSimOptions(TURRET_BY_ID[tid]) });
      expect(applyUpgradeCard(st, 'survival-reactive-counterbarrage')).toBe(false);
    }

    // 1. Mawbore with charge_release_cadence + ricochet_on_hit + impact_snare_anchor + hold_fire_field_repair
    const mawOpts = turretDefToCreateSimOptions(TURRET_BY_ID.mawbore);
    const state = createSimState(2202, {
      ...mawOpts,
      turretSpec: {
        ...mawOpts.turretSpec,
        critChance: 0,
        coolRate: 0,
        overheatCoolRate: 0,
      },
      enableUpgrades: false,
      tideProvider: makeStaticTideProvider(
        { ...DEFAULT_ASHER_SPEC, maxHp: 999, speed: 0 },
        { count: 0 },
      ),
    });
    expect(applyUpgradeCard(state, 'survival-reactive-counterbarrage')).toBe(true);
    expect(applyUpgradeCard(state, 'chassis-charge-capacitor')).toBe(true);
    expect(applyUpgradeCard(state, 'ballistics-ricochet-edge')).toBe(true);
    expect(applyUpgradeCard(state, 'ballistics-gravity-tether')).toBe(true);
    expect(applyUpgradeCard(state, 'survival-recoil-bulwark')).toBe(true);

    const chargedBaseDamage = state.turret.spec.damage; // 56 * 1.62 = 90.72
    const ricoEff = getCardEffect('ballistics-ricochet-edge', 'ricochet_on_hit');
    const snareEff = getCardEffect('ballistics-gravity-tether', 'impact_snare_anchor');

    // Place attacking spitter exactly midway between optimalRangeMax and range -> t = 0.5
    const optMax = state.turret.spec.optimalRangeMax ?? 0;
    const maxRange = state.turret.spec.range ?? 760;
    const midFalloffDist = (optMax + maxRange) * 0.5;
    const attackerY = TURRET_Y - midFalloffDist;
    const spitter = makeTestAsher({
      id: 601,
      kind: 'ember-spitter',
      archetype: 'spitter',
      x: TURRET_X,
      y: attackerY,
      stopRange: DEFENSE_LINE_Y - attackerY,
      rangedAttackIntervalTicks: 100,
      rangedCooldownTicks: 1,
      contactDamage: 8,
      hp: 500,
      maxHp: 500,
    });
    const neighbor = makeTestAsher({
      id: 602,
      kind: 'ash-dragger',
      x: TURRET_X + 45, // within ricochet 68 * 1.15 = 78.2px
      y: attackerY,
      hp: 500,
      maxHp: 500,
    });
    state.ashers.push(spitter, neighbor);

    state.turret.heat = 40;
    state.turret.fireCooldown = 0;
    state.cardMods.fieldRepairHoldTicks = 45;

    const evs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const hits = evs.filter((e): e is HitEvent => e.type === 'hit');
    expect(hits.length).toBe(2);

    const expectedDistMult = 1 - 0.5 * (1 - TURRET_BY_ID.mawbore.stats.farRangeDamageMult);
    const counterDmgMult = eff.counterDamageMultiplier ?? 1;
    const expectedDirect =
      chargedBaseDamage *
      counterDmgMult *
      expectedDistMult *
      ricoEff.directDamageMultiplier *
      snareEff.directDamageMultiplier;
    const expectedBounced =
      chargedBaseDamage * counterDmgMult * expectedDistMult * ricoEff.bouncedDamageMultiplier;

    expect(hits[0]!.targetId).toBe(spitter.id);
    expect(hits[0]!.damage).toBeCloseTo(expectedDirect, 3);
    expect(hits[1]!.targetId).toBe(neighbor.id);
    expect(hits[1]!.damage).toBeCloseTo(expectedBounced, 3);
    expect(spitter.snareTicksLeft).toBeGreaterThan(150);
    expect(neighbor.snareTicksLeft).toBeGreaterThan(150);

    // Zero heat added, 3 heat refunded, shotsFired unchanged, hold-fire repair timer reset, fireCooldown staggered by 0.65s
    expect(state.turret.shotsFired).toBe(0);
    expect(state.turret.heat).toBeCloseTo(40 - eff.heatRefundOnHit, 4);
    expect(state.cardMods.fieldRepairHoldTicks).toBe(0);
    expect(state.turret.fireCooldown).toBeCloseTo(eff.fireStaggerSec, 4);

    // 2. Multi-hit stagger cap: 3 consecutive counter-triggers cap fireCooldown at 1 shotInterval + fireStaggerSec
    const expectedShotInterval = 1 / state.turret.spec.fireRate;
    const expectedCap = expectedShotInterval + eff.fireStaggerSec;
    for (let h = 0; h < 3; h += 1) {
      state.cardMods.counterSalvoCooldownTicks = 0;
      spitter.rangedCooldownTicks = 1;
      spitter.hp = 500;
      neighbor.hp = 500;
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    }
    expect(state.turret.fireCooldown).toBeLessThanOrEqual(expectedCap + 1e-6);
    expect(state.turret.fireCooldown).toBeGreaterThan(eff.fireStaggerSec + 0.1);

    // 3. While OVERHEATED: counter shot STILL fires and resets hold-fire timer, while heat refund & stagger do NOT apply!
    state.turret.overheated = true;
    state.turret.heat = 100;
    state.turret.fireCooldown = 0;
    state.cardMods.counterSalvoCooldownTicks = 0;
    state.cardMods.fieldRepairHoldTicks = 30;
    spitter.rangedCooldownTicks = 1;
    spitter.hp = 500;
    const ohEvs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(ohEvs.some((e) => e.type === 'hit' && e.targetId === spitter.id)).toBe(true);
    expect(state.turret.heat).toBe(100); // NO heat refund while overheated!
    expect(state.turret.fireCooldown).toBe(0); // NO stagger while overheated!
    expect(state.cardMods.fieldRepairHoldTicks).toBe(0);

    // 4. Out-of-range living spitter does NOT get sniped (no fallback when living attacker is out of range)
    state.turret.overheated = false;
    state.turret.heat = 30;
    state.turret.fireCooldown = 0;
    state.cardMods.counterSalvoCooldownTicks = 0;
    const farSpitter = makeTestAsher({
      id: 603,
      kind: 'ember-spitter',
      archetype: 'spitter',
      x: TURRET_X,
      y: TURRET_Y - 780, // > mawbore range 760
      stopRange: DEFENSE_LINE_Y - (TURRET_Y - 780),
      rangedAttackIntervalTicks: 100,
      rangedCooldownTicks: 1,
      contactDamage: 5,
      hp: 300,
      maxHp: 300,
    });
    spitter.rangedCooldownTicks = 200;
    state.ashers.push(farSpitter);
    const farEvs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(farEvs.some((e) => e.type === 'hit')).toBe(false);
    expect(farSpitter.hp).toBe(300);
    expect(state.turret.heat).toBeCloseTo(30 - eff.heatRefundOnHit, 4);

    // 5. Melee breach fallback: despawning melee breacher snipes nearest engageable enemy in range
    const meleeState = createSimState(2203, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker),
      turretSpec: {
        ...turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker).turretSpec,
        critChance: 0,
        coolRate: 0,
      },
      enableUpgrades: false,
      tideProvider: makeStaticTideProvider(
        { ...DEFAULT_ASHER_SPEC, maxHp: 999, speed: 0 },
        { count: 0 },
      ),
    });
    expect(applyUpgradeCard(meleeState, 'survival-reactive-counterbarrage')).toBe(true);
    meleeState.ashers.push(
      makeTestAsher({
        id: 701,
        x: TURRET_X,
        y: DEFENSE_LINE_Y - 0.5,
        vy: 120,
        speed: 120,
        contactDamage: 10,
        hp: 40,
        maxHp: 40,
      }),
      makeTestAsher({
        id: 702,
        x: TURRET_X,
        y: 500,
        hp: 200,
        maxHp: 200,
      }),
    );
    const meleeEvs = stepSim(meleeState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(meleeEvs.some((e) => e.type === 'hit' && e.targetId === 702)).toBe(true);
    expect(meleeState.ashers.find((a) => a.id === 702)!.hp).toBeLessThan(200);

    // 6. CRITICAL Post-defeat guard (R21 Finding 2.3): lethal hit MUST NOT fire counter-salvo or grant kills/scrap!
    const lethalState = createSimState(2204, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker),
      maxHp: 10,
      turretSpec: {
        ...turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker).turretSpec,
        critChance: 0,
        coolRate: 0,
      },
      enableUpgrades: false,
      tideProvider: makeStaticTideProvider(
        { ...DEFAULT_ASHER_SPEC, maxHp: 999, speed: 0 },
        { count: 0 },
      ),
    });
    expect(applyUpgradeCard(lethalState, 'survival-reactive-counterbarrage')).toBe(true);
    lethalState.turret.heat = 50;
    lethalState.ashers.push(
      makeTestAsher({
        id: 801,
        kind: 'ember-spitter',
        archetype: 'spitter',
        x: TURRET_X,
        y: 520,
        stopRange: DEFENSE_LINE_Y - 520,
        rangedAttackIntervalTicks: 100,
        rangedCooldownTicks: 1,
        contactDamage: 12, // lethal against hp = 10
        hp: 30, // would be one-shot if counter-salvo fired post-defeat!
        maxHp: 30,
        reward: 25,
      }),
    );
    const lethalEvs = stepSim(lethalState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(lethalState.phase).toBe('defeat');
    expect(lethalState.hp).toBe(0);
    expect(lethalState.kills).toBe(0);
    expect(lethalState.scrap).toBe(0);
    expect(lethalState.turret.heat).toBe(50); // no post-defeat heat refund
    expect(lethalEvs.some((e) => e.type === 'hit')).toBe(false);
    expect(lethalEvs.some((e) => e.type === 'kill')).toBe(false);
  });

  it('survival-emergency-purge-shield (manual_vent_barrier): arms at >=45% peak heat, grants +62 barrier capped at 96 on manual cool <=35%, blocks mid-spray cooling, absorbs enemy damage, clears on tide change, and punishes overheat with wipe + 5 true damage (1.32x with glass-bounty) + post-defeat blast guard', () => {
    const eff = getCardEffect('survival-emergency-purge-shield', 'manual_vent_barrier');
    const fragEff = getCardEffect('tide-glass-bounty', 'mutual_fragility_pact');

    const state = createSimState(2301, {
      maxHp: 100,
      enableUpgrades: false,
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        heatPerShot: 25,
        coolRate: 60, // 1 heat per tick
        overheatCoolRate: 0,
        fireRate: 60,
        maxHeat: 100,
        critChance: 0,
      },
      tideProvider: makeStaticTideProvider(
        { ...DEFAULT_ASHER_SPEC, maxHp: 9999, speed: 0 },
        { count: 1, laneX: [105] },
      ),
    });
    expect(applyUpgradeCard(state, 'survival-emergency-purge-shield')).toBe(true);
    expect(state.cardMods.hasManualVentBarrier).toBe(true);
    expect(state.cardMods.ventBarrierHp).toBe(0);
    expect(state.cardMods.ventBarrierArmed).toBe(false);

    // 1. Firing once to 25% (< 45%) does NOT arm
    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: true });
    expect(state.cardMods.ventBarrierArmed).toBe(false);
    for (let t = 0; t < 30; t += 1) {
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    }
    expect(state.cardMods.ventBarrierHp).toBe(0);

    // 2. Firing to peak >= minPeakHeat arms ventBarrierArmed
    state.turret.heat = eff.minPeakHeat - 20;
    state.turret.fireCooldown = 0;
    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: true }); // peak >= minPeakHeat + 5 -> cooled 1
    expect(state.cardMods.ventBarrierArmed).toBe(true);
    expect(state.cardMods.ventBarrierHp).toBe(0);

    // Holding fire on Throttle Tier 0 while heat drops below coolTargetHeat MUST NOT grant barrier mid-spray!
    state.turret.heat = eff.coolTargetHeat + 1;
    state.turret.fireCooldown = 5; // waiting between shots while holding fire
    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: true }); // cools to coolTargetHeat while wantsFire === true
    expect(state.turret.heat).toBeLessThanOrEqual(eff.coolTargetHeat);
    expect(state.cardMods.ventBarrierHp).toBe(0);
    expect(state.cardMods.ventBarrierArmed).toBe(true);

    // Releasing fire (manual vent!) while <= coolTargetHeat immediately grants barrierGrant & disarms
    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(state.cardMods.ventBarrierArmed).toBe(false);
    expect(state.cardMods.ventBarrierHp).toBe(eff.barrierGrant);

    // 3. Second vent attempt in the SAME tide is capped by maxGrantsPerTide = 1;
    //    advancing to Tide 2 preserves barrierHp across tides & resets quota so Tide 2 caps strictly at maxBarrier
    state.turret.heat = eff.minPeakHeat - 20;
    state.turret.fireCooldown = 0;
    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: true });
    expect(state.cardMods.ventBarrierArmed).toBe(false);
    for (let t = 0; t < 20; t += 1) {
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    }
    expect(state.cardMods.ventBarrierHp).toBe(eff.barrierGrant); // capped at 1 grant in Tide 1

    beginTide(state, 2, []);
    expect(state.cardMods.ventBarrierHp).toBe(eff.barrierGrant); // persists across tides!
    expect(state.cardMods.ventBarrierArmed).toBe(false);
    state.turret.heat = eff.minPeakHeat - 20;
    state.turret.fireCooldown = 0;
    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: true }); // peak >= minPeakHeat -> armed in Tide 2
    expect(state.cardMods.ventBarrierArmed).toBe(true);
    for (let t = 0; t < 20; t += 1) {
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    }
    expect(state.cardMods.ventBarrierHp).toBe(eff.maxBarrier);

    // 4. Barrier absorbs full hit (no hull damage, no breachedInTide) and partial overflow hits hull
    state.cardMods.ventBarrierHp = 10;
    const spitter = makeTestAsher({
      id: 901,
      kind: 'ember-spitter',
      archetype: 'spitter',
      x: TURRET_X,
      y: DEFENSE_LINE_Y - 300,
      stopRange: 300,
      rangedAttackIntervalTicks: 200,
      rangedCooldownTicks: 1,
      contactDamage: 7,
    });
    state.ashers.push(spitter);
    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(state.cardMods.ventBarrierHp).toBe(3);
    expect(state.hp).toBe(100);
    expect(state.tideState.breachedInTide).toBe(0);

    // Overflow hit: 7 dmg against 3 barrier -> 0 barrier, 4 hull damage!
    spitter.rangedCooldownTicks = 1;
    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(state.cardMods.ventBarrierHp).toBe(0);
    expect(state.hp).toBe(96);
    expect(state.tideState.breachedInTide).toBe(1);
    expect(state.tideState.hullLossInTide).toBe(4);

    // 5. Tide change preserves barrier (clamped to ventBarrierMax) and resets armed state to false
    state.cardMods.ventBarrierHp = 55;
    state.cardMods.ventBarrierArmed = true;
    beginTide(state, 3, []);
    expect(state.cardMods.ventBarrierHp).toBe(eff.maxBarrier);
    expect(state.cardMods.ventBarrierArmed).toBe(false);

    // 6. Overheat wipes existing barrier + deals 5 * 1.32 = 6.6 true damage with mutual_fragility_pact
    expect(applyUpgradeCard(state, 'tide-glass-bounty')).toBe(true);
    state.cardMods.ventBarrierHp = 96;
    state.cardMods.ventBarrierArmed = true;
    state.turret.heat = 90;
    state.turret.fireCooldown = 0;
    const hpBeforeOh = state.hp;
    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: true });
    expect(state.turret.overheated).toBe(true);
    expect(state.cardMods.ventBarrierHp).toBe(0);
    expect(state.cardMods.ventBarrierArmed).toBe(false);
    expect(state.hp).toBeCloseTo(
      hpBeforeOh - eff.overheatSelfDamage * fragEff.incomingDamageMultiplier,
      4,
    );

    // 7. CRITICAL Post-defeat guard (R21 Finding 2.3): lethal overheat self-burn MUST NOT trigger overheat_blast or duplicate run_end!
    const lethalOhState = createSimState(2302, {
      maxHp: 4, // <= 5 self-burn
      enableUpgrades: false,
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        heatPerShot: 50,
        coolRate: 0,
        overheatCoolRate: 0,
      },
      tideProvider: makeStaticTideProvider(
        { ...DEFAULT_ASHER_SPEC, maxHp: 50, speed: 0 },
        { count: 0 },
      ),
    });
    // Canonical survival-emergency-purge-shield & chassis-overheat-blast share exclusiveGroup 'overheat_stance';
    // use a synthetic non-exclusive clone of chassis-overheat-blast to verify the low-level lethal self-burn blast guard.
    const synthOverheatBlast: UpgradeCardDef = {
      ...CARD_BY_ID['chassis-overheat-blast']!,
      id: 'synth-overheat-blast-no-excl',
      draftPolicy: {
        ...CARD_BY_ID['chassis-overheat-blast']!.draftPolicy,
        exclusiveGroup: undefined,
      },
    };
    expect(applyUpgradeCard(lethalOhState, 'survival-emergency-purge-shield')).toBe(true);
    expect(applyUpgradeCard(lethalOhState, 'chassis-overheat-blast')).toBe(false);
    expect(
      applyUpgradeCard(lethalOhState, synthOverheatBlast.id, [synthOverheatBlast]),
    ).toBe(true);
    lethalOhState.ashers.push(
      makeTestAsher({
        id: 950,
        x: TURRET_X,
        y: 740, // well inside overheat_blast range
        hp: 40,
        maxHp: 40,
        reward: 20,
      }),
    );
    lethalOhState.turret.heat = 80;
    lethalOhState.turret.fireCooldown = 0;
    const lethalEvs = stepSim(lethalOhState, { aimX: TURRET_X, aimY: 200, holdFire: true });
    expect(lethalOhState.phase).toBe('defeat');
    expect(lethalOhState.hp).toBe(0);
    expect(lethalOhState.kills).toBe(0);
    expect(lethalOhState.scrap).toBe(0);
    expect(lethalEvs.some((e) => e.type === 'overheat_blast')).toBe(false);
    expect(lethalEvs.some((e) => e.type === 'kill')).toBe(false);
    expect(lethalEvs.filter((e) => e.type === 'run_end').length).toBe(1);
  });

  it('tide-armor-salvage-bounty (armor_break_salvage_surge): enforces minTide=5, injects +2 slag-carapace from tide 5, heals +2 HP and strips 35% nearby shield within 160u (120px) on shield break (including boss shield break before phase transition)', () => {
    const eff = getCardEffect('tide-armor-salvage-bounty', 'armor_break_salvage_surge');
    const pulseWorldRadius = eff.pulseRadius * ROAD_TO_WORLD_SCALE; // 120px

    const state = createSimState(2401, {
      maxHp: 100,
      enableUpgrades: false,
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        spreadRad: 0,
        damage: 100,
        critChance: 0,
        projectileSpeed: 2400,
      },
      tideProvider: makeStaticTideProvider(
        { ...DEFAULT_ASHER_SPEC, maxHp: 50, speed: 0 },
        { count: 1, laneX: [TURRET_X] },
      ),
    });

    // minTide = 5 gate (upcomingTide = state.tide + 1 >= 5)
    state.tide = 3; // upcoming 4 < 5 -> rejected
    expect(applyUpgradeCard(state, 'tide-armor-salvage-bounty')).toBe(false);
    state.tide = 4; // upcoming 5 >= 5 -> accepted
    expect(applyUpgradeCard(state, 'tide-armor-salvage-bounty')).toBe(true);

    // Extra armored spawn injection: Tide 4 gets 0 extra, Tide 5 gets +2 slag-carapace
    beginTide(state, 4, [], makeStaticTideProvider({ ...DEFAULT_ASHER_SPEC }, { count: 1 }));
    expect(state.tideState.totalToSpawn).toBe(1);
    expect(state.tideState.pendingSpawns.filter((p) => p.spec.id === 'slag-carapace').length).toBe(0);

    beginTide(state, 5, [], makeStaticTideProvider({ ...DEFAULT_ASHER_SPEC }, { count: 1 }));
    expect(state.tideState.totalToSpawn).toBe(1 + eff.extraArmoredPerTide); // 3
    expect(state.tideState.pendingSpawns.filter((p) => p.spec.id === 'slag-carapace').length).toBe(
      eff.extraArmoredPerTide,
    );

    // Shield break triggers +2 hull heal + 35% shield strip inside 120px (outside untouched)
    state.ashers.length = 0;
    state.tideState.pendingSpawns.length = 0;
    state.hp = 70;
    const primary = makeTestAsher({
      id: 1001,
      kind: 'slag-carapace',
      archetype: 'armored',
      x: TURRET_X,
      y: 440,
      hp: 300,
      maxHp: 300,
      shield: 60,
      maxShield: 100,
    });
    const nearShielded = makeTestAsher({
      id: 1002,
      kind: 'slag-carapace',
      archetype: 'armored',
      x: TURRET_X + (pulseWorldRadius - 10), // 110px <= 120px
      y: 440,
      hp: 300,
      maxHp: 300,
      shield: 100,
      maxShield: 100,
    });
    const farShielded = makeTestAsher({
      id: 1003,
      kind: 'slag-carapace',
      archetype: 'armored',
      x: TURRET_X + (pulseWorldRadius + 25), // 145px > 120px
      y: 440,
      hp: 300,
      maxHp: 300,
      shield: 100,
      maxShield: 100,
    });
    state.ashers.push(primary, nearShielded, farShielded);

    // Partial hit (does NOT break shield) -> no heal, no strip
    state.turret.spec = { ...state.turret.spec, damage: 30 };
    for (let t = 0; t < 15; t += 1) {
      stepSim(state, { aimX: TURRET_X, aimY: 440, holdFire: t === 0 });
    }
    expect(primary.shield).toBeCloseTo(30, 3);
    expect(nearShielded.shield).toBe(100);
    expect(state.hp).toBe(70);

    // Breaking hit -> breaks primary shield -> +2 HP heal & nearShielded drops to 65 (farShielded stays 100)
    state.turret.spec = { ...state.turret.spec, damage: 60 };
    state.turret.fireCooldown = 0;
    for (let t = 0; t < 15; t += 1) {
      stepSim(state, { aimX: TURRET_X, aimY: 440, holdFire: t === 0 });
    }
    expect(primary.shield).toBe(0);
    expect(state.hp).toBe(70 + eff.hullHealOnBreak); // 72
    expect(nearShielded.shield).toBeCloseTo(100 * (1 - eff.nearbyShieldStripRatio), 4); // 65
    expect(farShielded.shield).toBe(100);

    // Tidebringer boss shield break on same hit as Phase 1 -> 2 transition heals hull & strips escort WITHOUT stripping boss's fresh Phase 2 shield!
    const bossDef = TIDEBRINGER_BY_ID['tidebringer-ironspine']!;
    const bossSpec = makeTidebringerSpec(bossDef, 1);
    const phase2ThresholdHp = Math.ceil(bossSpec.maxHp * bossDef.phases[1].hpThresholdRatio);
    const boss: Asher = makeTestAsher({
      id: 1050,
      kind: bossDef.id,
      name: bossDef.name,
      archetype: 'warden',
      x: TURRET_X,
      y: 320,
      radius: bossSpec.radius,
      hp: phase2ThresholdHp + 5,
      maxHp: bossSpec.maxHp,
      shield: 20,
      maxShield: bossSpec.maxShield,
      isBoss: true,
      formIndex: 1,
      entranceComplete: true,
      tidebringerId: bossDef.id,
      phaseTransitionTicks: 0,
      shieldDamageReduction: 0,
    });
    const escort = makeTestAsher({
      id: 1051,
      x: TURRET_X + 80,
      y: 320,
      hp: 300,
      maxHp: 300,
      shield: 100,
      maxShield: 100,
    });
    state.ashers = [boss, escort];
    state.hp = 80;
    state.turret.spec = { ...state.turret.spec, damage: 150 };
    state.turret.fireCooldown = 0;
    for (let t = 0; t < 15; t += 1) {
      stepSim(state, { aimX: TURRET_X, aimY: 320, holdFire: t === 0 });
    }
    expect(boss.formIndex).toBe(2);
    expect(state.hp).toBe(80 + eff.hullHealOnBreak);
    expect(escort.shield).toBeCloseTo(100 * (1 - eff.nearbyShieldStripRatio), 4);
    expect(boss.shield).toBe(Math.round(boss.maxHp * bossDef.phases[1].shieldGrantRatio));
  });

  it('tide-split-harvest (splitter_frenzy_harvest): enforces minTide=3 & ridgebreaker exclusion, injects +2 fissure-husk from tide 3, splits into 4 isOffspring ash-mites, stacks crit chance & mult up to 12 per tide, and resets stacks on next tide', () => {
    const eff = getCardEffect('tide-split-harvest', 'splitter_frenzy_harvest');

    // Excluded on ridgebreaker even at tide >= 2
    const ridgeState = createSimState(2501, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker),
    });
    ridgeState.tide = 2;
    expect(applyUpgradeCard(ridgeState, 'tide-split-harvest')).toBe(false);

    // minTide = 3 gate (upcomingTide = state.tide + 1 >= 3)
    const state = createSimState(2502, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID.ashrain),
      turretSpec: {
        ...turretDefToCreateSimOptions(TURRET_BY_ID.ashrain).turretSpec,
        spreadRad: 0,
        heatSpreadRad: 0,
        damage: 100,
        critChance: 0,
        critMultiplier: 1.5,
        projectileSpeed: 2400,
      },
      enableUpgrades: false,
      tideProvider: makeStaticTideProvider(
        { ...DEFAULT_ASHER_SPEC, maxHp: 50, speed: 0 },
        { count: 1, laneX: [TURRET_X] },
      ),
    });
    state.tide = 1; // upcoming 2 < 3 -> rejected
    expect(applyUpgradeCard(state, 'tide-split-harvest')).toBe(false);
    state.tide = 2; // upcoming 3 >= 3 -> accepted
    expect(applyUpgradeCard(state, 'tide-split-harvest')).toBe(true);

    // Extra splitter spawns: Tide 2 gets 0 extra, Tide 3 gets +2 fissure-husk
    beginTide(state, 2, [], makeStaticTideProvider({ ...DEFAULT_ASHER_SPEC }, { count: 1 }));
    expect(state.tideState.totalToSpawn).toBe(1);
    expect(state.tideState.pendingSpawns.filter((p) => p.spec.id === 'fissure-husk').length).toBe(0);

    beginTide(state, 3, [], makeStaticTideProvider({ ...DEFAULT_ASHER_SPEC }, { count: 1 }));
    expect(state.tideState.totalToSpawn).toBe(1 + eff.extraSplittersPerTide); // 3
    expect(state.tideState.pendingSpawns.filter((p) => p.spec.id === 'fissure-husk').length).toBe(
      eff.extraSplittersPerTide,
    );

    // Killing fissure-husk (splitCount=3) spawns 3 + 1 = 4 ash-mites all marked isOffspring === true!
    state.ashers.length = 0;
    state.tideState.pendingSpawns.length = 0;
    const huskSpec = makeAsherSpecFromDef(ASHLING_BY_ID['fissure-husk']!, 1);
    const husk = makeTestAsher({
      id: 1101,
      kind: huskSpec.id,
      name: huskSpec.name,
      archetype: 'splitter',
      x: TURRET_X,
      y: 420,
      hp: 40,
      maxHp: 40,
      splitIntoId: huskSpec.splitIntoId,
      splitCount: huskSpec.splitCount,
    });
    // Also place a non-offspring ash-mite to verify ONLY splitter offspring grant stacks
    const nonOffspringMite = makeTestAsher({
      id: 1102,
      kind: 'ash-mite',
      archetype: 'sprinter',
      x: 105,
      y: 420,
      hp: 10,
      maxHp: 10,
      isOffspring: false,
    });
    state.ashers.push(husk, nonOffspringMite);

    // Kill husk -> spawns 4 offspring
    for (let t = 0; t < 15 && state.ashers.some((a) => a.id === husk.id); t += 1) {
      stepSim(state, { aimX: TURRET_X, aimY: 420, holdFire: t === 0 });
    }
    const offspring = state.ashers.filter((a) => a.isOffspring === true);
    expect(offspring.length).toBe(4); // 3 + 1 extra
    expect(state.cardMods.offspringHarvestStacks).toBe(0);

    // Keep an off-lane anchor so Tide 3 remains in combat while testing non-offspring kill and 15-offspring stack cap
    const anchor = makeTestAsher({
      id: 1199,
      x: 435,
      y: 420,
      hp: 9999,
      maxHp: 9999,
      isOffspring: false,
    });
    // Isolate non-offspring mite so piercing shot cannot clip one of the 4 offspring: killing non-offspring mite grants 0 stacks
    state.ashers = [nonOffspringMite, anchor];
    state.turret.fireCooldown = 0;
    for (let t = 0; t < 15 && state.ashers.some((a) => a.id === nonOffspringMite.id); t += 1) {
      stepSim(state, { aimX: 105, aimY: 420, holdFire: t === 0 });
    }
    expect(state.ashers.some((a) => a.id === nonOffspringMite.id)).toBe(false);
    expect(state.cardMods.offspringHarvestStacks).toBe(0);

    // Kill 15 offspring -> stacks cap strictly at maxStacksPerTide = 12
    state.ashers = [anchor];
    for (let i = 0; i < 15; i += 1) {
      state.ashers.push(
        makeTestAsher({
          id: 1200 + i,
          kind: 'ash-mite',
          archetype: 'sprinter',
          x: TURRET_X,
          y: 300 + i * 18,
          hp: 10,
          maxHp: 10,
          isOffspring: true,
        }),
      );
    }
    state.turret.spec = { ...state.turret.spec, pierce: 20 };
    state.turret.fireCooldown = 0;
    for (let t = 0; t < 20 && state.ashers.some((a) => a.isOffspring === true); t += 1) {
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: t === 0 });
    }
    expect(state.ashers.some((a) => a.isOffspring === true)).toBe(false);
    expect(state.cardMods.offspringHarvestStacks).toBe(eff.maxStacksPerTide); // 12

    // Verify 12 stacks grant +18% crit chance (from 0 -> 0.18) and +36% crit mult (1.5 -> 1.86)
    let critsObserved = 0;
    let critDamageSeen = 0;
    for (let s = 0; s < 80; s += 1) {
      const probe = createSimState(3000 + s, {
        ...turretDefToCreateSimOptions(TURRET_BY_ID.ashrain),
        turretSpec: {
          ...turretDefToCreateSimOptions(TURRET_BY_ID.ashrain).turretSpec,
          spreadRad: 0,
          heatSpreadRad: 0,
          damage: 100,
          critChance: 0,
          critMultiplier: 1.5,
          projectileSpeed: 2400,
        },
        enableUpgrades: false,
        tideProvider: makeStaticTideProvider({ ...DEFAULT_ASHER_SPEC, maxHp: 5000, speed: 0 }, { count: 0 }),
      });
      probe.tide = 2;
      expect(applyUpgradeCard(probe, 'tide-split-harvest')).toBe(true);
      probe.cardMods.offspringHarvestStacks = 12;
      probe.ashers.push(makeTestAsher({ id: 99, x: TURRET_X, y: 420, hp: 5000, maxHp: 5000 }));
      for (let t = 0; t < 15; t += 1) {
        const evs = stepSim(probe, { aimX: TURRET_X, aimY: 420, holdFire: t === 0 });
        const hit = evs.find((e): e is HitEvent => e.type === 'hit');
        if (hit) {
          if (hit.isCrit) {
            critsObserved += 1;
            critDamageSeen = hit.damage;
          }
          break;
        }
      }
    }
    expect(critsObserved).toBeGreaterThan(5);
    expect(critDamageSeen).toBeCloseTo(
      100 * (1.5 + eff.maxStacksPerTide * eff.critMultPerOffspringKill), // 186
      3,
    );

    // Tide transition resets stacks to 0
    beginTide(state, 4, []);
    expect(state.cardMods.offspringHarvestStacks).toBe(0);
  });

  it('maintains 100% hashSimState determinism, JSON round-trip parity, and isOffspring hash sensitivity across all 5 Batch 2 cards', () => {
    const runScenario = (seed: number): { readonly hashes: string[]; readonly state: SimState } => {
      const state = createSimState(seed, {
        totalTides: 6,
        maxHp: 200,
        turretSpec: {
          ...DEFAULT_TURRET_SPEC,
          id: 'batch2-unrestricted',
          damage: 65,
          pierce: 2,
          heatPerShot: 14,
          coolRate: 30,
          critChance: 0.1,
          critMultiplier: 1.75,
        },
        tideProvider: makeStaticTideProvider(
          {
            ...ARMORED_ASHER_SPEC,
            maxHp: 120,
            maxShield: 60,
            armor: 10,
            speed: 55,
            radius: 16,
            splitIntoId: 'ash-mite',
            splitCount: 2,
          },
          { count: 3, laneX: null, spawnIntervalTicks: 10, startDelayTicks: 1, intermissionTicks: 0 },
        ),
      });
      state.tide = 4; // allow minTide 3 & 5 cards
      expect(applyUpgradeCard(state, 'survival-ablative-plates')).toBe(true);
      expect(applyUpgradeCard(state, 'survival-reactive-counterbarrage')).toBe(true);
      expect(applyUpgradeCard(state, 'survival-emergency-purge-shield')).toBe(true);
      expect(applyUpgradeCard(state, 'tide-armor-salvage-bounty')).toBe(true);
      expect(applyUpgradeCard(state, 'tide-split-harvest')).toBe(true);

      // Kick off Tide 5 so extra armored + extra splitters both inject cleanly
      beginTide(state, 5, []);

      // Also add a ranged spitter to exercise Aegis + Barrier + Counter-Salvo in the deterministic trace
      state.ashers.push(
        makeTestAsher({
          id: 50000,
          kind: 'ember-spitter',
          archetype: 'spitter',
          x: 140,
          y: DEFENSE_LINE_Y - 300,
          stopRange: 300,
          rangedAttackIntervalTicks: 45,
          rangedCooldownTicks: 15,
          contactDamage: 8,
          hp: 250,
          maxHp: 250,
        }),
      );

      const hashes: string[] = [hashSimState(state)];
      for (let t = 0; t < 320 && state.phase === 'combat'; t += 1) {
        const target = state.ashers
          .filter((a) => a.hp > 0 && a.y + a.radius > TOP_ENGAGE_Y)
          .sort((a, b) => b.y - a.y || a.id - b.id)[0];
        // Alternate firing up to ~55% heat and manual venting down to ~30% heat to trigger vent barrier too!
        const shouldFire =
          target !== undefined &&
          (!state.cardMods.ventBarrierArmed || state.turret.heat < 35);
        const input: SimInput = target
          ? { aimX: target.x, aimY: target.y, holdFire: shouldFire }
          : { aimX: TURRET_X, aimY: 200, holdFire: false };
        stepSim(state, input);
        hashes.push(hashSimState(state));
      }
      return { hashes, state };
    };

    const runA = runScenario(2601);
    const runB = runScenario(2601);
    expect(runA.hashes.length).toBeGreaterThan(100);
    expect(runA.hashes).toEqual(runB.hashes);

    // JSON round-trip & structuredClone preserve exact hash
    const cloned = structuredClone(runA.state);
    const jsonCloned = JSON.parse(JSON.stringify(runA.state)) as SimState;
    expect(hashSimState(cloned)).toBe(hashSimState(runA.state));
    expect(hashSimState(jsonCloned)).toBe(hashSimState(runA.state));

    // Flipping Asher.isOffspring directly mutates hashSimState
    const probe = structuredClone(runA.state);
    probe.ashers.push(makeTestAsher({ id: 99999, isOffspring: false }));
    const hashFalse = hashSimState(probe);
    probe.ashers[probe.ashers.length - 1]!.isOffspring = true;
    const hashTrue = hashSimState(probe);
    expect(hashTrue).not.toBe(hashFalse);
  });

  it('[B2-1] defers and deduplicates counter-salvo knockback after separateMovingAshers (no forward teleport to preYA and zero sideways self-collision on multi-shot)', () => {
    const ridgeOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker);
    const kb = ridgeOpts.turretSpec.knockback ?? 50; // 50px

    // A. Moving target near a neighbor stays pushed back after separateMovingAshers (never teleported forward to preYA)
    const stateA = createSimState(2701, {
      ...ridgeOpts,
      turretSpec: { ...ridgeOpts.turretSpec, critChance: 0, coolRate: 0 },
      enableUpgrades: false,
      tideProvider: makeStaticTideProvider(
        { ...DEFAULT_ASHER_SPEC, maxHp: 999, speed: 0 },
        { count: 0 },
      ),
    });
    expect(applyUpgradeCard(stateA, 'survival-reactive-counterbarrage')).toBe(true);

    const mover = makeTestAsher({
      id: 710,
      x: TURRET_X,
      y: 500,
      vy: 60,
      speed: 60,
      radius: 14,
      kbResist: 0,
      hp: 600,
      maxHp: 600,
    });
    const neighbor = makeTestAsher({
      id: 711,
      x: TURRET_X + 20,
      y: 492,
      vy: 60,
      speed: 60,
      radius: 14,
      kbResist: 0,
      hp: 600,
      maxHp: 600,
    });
    const breacher = makeTestAsher({
      id: 712,
      x: TURRET_X - 80,
      y: DEFENSE_LINE_Y - 0.5,
      vy: 120,
      speed: 120,
      radius: 14,
      contactDamage: 10,
      hp: 40,
      maxHp: 40,
    });
    // Place mover BEFORE breacher so mover moves first and enters separateMovingAshers with preYA = 500
    stateA.ashers.push(mover, neighbor, breacher);

    const evsA = stepSim(stateA, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(evsA.some((e) => e.type === 'hit' && e.targetId === mover.id)).toBe(true);
    // Mover MUST stay pushed back by ~50px (y <= 455), never clamped forward back to preYA (~500)!
    expect(mover.y).toBeLessThanOrEqual(501 - kb + 4);

    // B. Multi-shot counter-salvo (counterSalvoShots = 2) aggregates push (2 * 50 = 100px) with zero sideways self-collision
    const stateB = createSimState(2702, {
      ...ridgeOpts,
      turretSpec: { ...ridgeOpts.turretSpec, critChance: 0, coolRate: 0 },
      enableUpgrades: false,
      tideProvider: makeStaticTideProvider(
        { ...DEFAULT_ASHER_SPEC, maxHp: 999, speed: 0 },
        { count: 0 },
      ),
    });
    expect(applyUpgradeCard(stateB, 'survival-reactive-counterbarrage')).toBe(true);
    stateB.cardMods.counterSalvoShots = 2;

    const targetB = makeTestAsher({
      id: 720,
      x: TURRET_X,
      y: 560,
      vy: 0,
      speed: 0,
      radius: 14,
      kbResist: 0,
      hp: 1000,
      maxHp: 1000,
    });
    const breacherB = makeTestAsher({
      id: 721,
      x: TURRET_X - 80,
      y: DEFENSE_LINE_Y - 0.5,
      vy: 120,
      speed: 120,
      radius: 14,
      contactDamage: 10,
      hp: 40,
      maxHp: 40,
    });
    stateB.ashers.push(targetB, breacherB);

    const evsB = stepSim(stateB, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const targetHitsB = evsB.filter((e) => e.type === 'hit' && e.targetId === targetB.id);
    expect(targetHitsB.length).toBe(2);
    expect(targetB.y).toBeCloseTo(560 - kb * 2, 3);
    expect(targetB.x).toBe(TURRET_X); // ZERO sideways self-collision!
  });

  it('[B2-2] combines live offspringHarvestStacks (+18%) with ballistics-sniper-horizon (+14%) via exact additive conditional crit scaling (0.68 + 0.18 + 0.14 = 100% crits > 560u)', () => {
    const state = createSimState(2801, {
      enableUpgrades: false,
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        id: 'b2-2-crit-probe',
        critChance: 0.68,
        critMultiplier: 1.8,
        damage: 10,
        spreadRad: 0,
        heatSpreadRad: 0,
        projectileSpeed: 2400,
        fireRate: 30,
        heatPerShot: 0,
        pierce: 0,
      },
      tideProvider: makeStaticTideProvider(
        { ...DEFAULT_ASHER_SPEC, maxHp: 100_000, speed: 0 },
        { count: 0 },
      ),
    });
    state.tide = 2; // upcomingTide = 3 -> eligible for tide-split-harvest
    expect(applyUpgradeCard(state, 'tide-split-harvest')).toBe(true);
    expect(applyUpgradeCard(state, 'ballistics-sniper-horizon')).toBe(true);
    state.cardMods.offspringHarvestStacks = 12; // +18% crit chance, +0.36x crit mult

    // Target at y = 200 -> dist = 660 world px = 880 road units (> 560 threshold)
    state.ashers.push(
      makeTestAsher({
        id: 880,
        x: TURRET_X,
        y: 200,
        hp: 100_000,
        maxHp: 100_000,
      }),
    );

    const hits: HitEvent[] = [];
    for (let t = 0; t < 180 && hits.length < 50; t += 1) {
      const evs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: true });
      for (const ev of evs) {
        if (ev.type === 'hit' && ev.targetId === 880) {
          hits.push(ev);
        }
      }
    }
    expect(hits.length).toBeGreaterThanOrEqual(50);
    // 0.68 spec + 0.18 harvest + 0.14 far-range = 1.00 (100% crits!)
    expect(hits.every((h) => h.isCrit)).toBe(true);
    const sniperEff = getCardEffect('ballistics-sniper-horizon', 'long_range_acceleration');
    const splitEff = getCardEffect('tide-split-harvest', 'splitter_frenzy_harvest');
    const expectedCritDmg =
      10 *
      sniperEff.farDamageMultiplier *
      (1.8 + 12 * splitEff.critMultPerOffspringKill);
    for (const h of hits) {
      expect(h.damage).toBeCloseTo(expectedCritDmg, 3);
    }
  });

  it('[B2-3] tags enterTurretOverheat self-burn turret_hit with isSelfBurn: true (distinct from enemy attacks) and stops Tidebringer heat_flare loop cleanly on lethal self-burn', () => {
    const state = createSimState(2901, {
      maxHp: 50,
      enableUpgrades: false,
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        heatPerShot: 60,
        coolRate: 0,
        overheatCoolRate: 0,
      },
      tideProvider: makeStaticTideProvider(
        { ...DEFAULT_ASHER_SPEC, maxHp: 500, speed: 0 },
        { count: 1, laneX: [105] },
      ),
    });
    expect(applyUpgradeCard(state, 'survival-emergency-purge-shield')).toBe(true);
    state.ashers.push(
      makeTestAsher({
        id: 910,
        kind: 'ember-spitter',
        archetype: 'spitter',
        x: 105,
        y: DEFENSE_LINE_Y - 300,
        stopRange: 300,
        rangedAttackIntervalTicks: 200,
        rangedCooldownTicks: 200,
        contactDamage: 6,
      }),
    );

    // Overheat self-burn emits turret_hit with isSelfBurn: true and targetId: 0
    state.turret.heat = 95;
    state.turret.fireCooldown = 0;
    const ohEvs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: true });
    const selfBurnHit = ohEvs.find((e) => e.type === 'turret_hit');
    expect(selfBurnHit).toBeDefined();
    if (selfBurnHit && selfBurnHit.type === 'turret_hit') {
      expect(selfBurnHit.targetId).toBe(0);
      expect(selfBurnHit.isSelfBurn).toBe(true);
      expect(selfBurnHit.damage).toBe(5);
    }

    // Regular enemy attack emits turret_hit WITHOUT isSelfBurn
    const spitter = state.ashers.find((a) => a.id === 910)!;
    spitter.rangedCooldownTicks = 1;
    const enemyEvs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const enemyHit = enemyEvs.find((e) => e.type === 'turret_hit');
    expect(enemyHit).toBeDefined();
    if (enemyHit && enemyHit.type === 'turret_hit') {
      expect(enemyHit.targetId).toBe(910);
      expect(enemyHit.isSelfBurn).toBeUndefined();
    }

    // Tidebringer heat_flare causing lethal self-burn exits stepTidebringerAbilities cleanly without duplicate run_end
    const bossState = createSimState(2902, {
      maxHp: 4, // <= 5 self-burn
      enableUpgrades: false,
      turretSpec: { ...DEFAULT_TURRET_SPEC, coolRate: 0, overheatCoolRate: 0 },
      tideProvider: makeStaticTideProvider(
        { ...DEFAULT_ASHER_SPEC, maxHp: 500, speed: 0 },
        { count: 0 },
      ),
    });
    const synthOverheatBlastBoss: UpgradeCardDef = {
      ...CARD_BY_ID['chassis-overheat-blast']!,
      id: 'synth-overheat-blast-boss-guard',
      draftPolicy: {
        ...CARD_BY_ID['chassis-overheat-blast']!.draftPolicy,
        exclusiveGroup: undefined,
      },
    };
    expect(applyUpgradeCard(bossState, 'survival-emergency-purge-shield')).toBe(true);
    expect(
      applyUpgradeCard(bossState, synthOverheatBlastBoss.id, [synthOverheatBlastBoss]),
    ).toBe(true);
    const ironDef = TIDEBRINGER_BY_ID['tidebringer-ironspine']!;
    const ironSpec = makeTidebringerSpec(ironDef, 1);
    bossState.ashers.push(
      makeTestAsher({
        id: 920,
        kind: ironDef.id,
        name: ironDef.name,
        archetype: 'warden',
        x: TURRET_X,
        y: 300,
        radius: ironSpec.radius,
        hp: ironSpec.maxHp,
        maxHp: ironSpec.maxHp,
        isBoss: true,
        formIndex: 2, // Phase 2 has heat_flare pressure!
        entranceComplete: true,
        tidebringerId: ironDef.id,
        phaseTransitionTicks: 0,
        telegraphKind: 'heat_flare',
        telegraphTicksLeft: 1,
        telegraphTotalTicks: 30,
      }),
    );
    bossState.turret.heat = 95;
    const flareEvs = stepSim(bossState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(bossState.phase).toBe('defeat');
    expect(bossState.hp).toBe(0);
    expect(flareEvs.some((e) => e.type === 'turret_hit' && e.isSelfBurn === true)).toBe(true);
    expect(flareEvs.some((e) => e.type === 'overheat_blast')).toBe(false);
    expect(flareEvs.filter((e) => e.type === 'run_end').length).toBe(1);
  });

  it('integrates regenerating_aegis_plate & hit_triggered_counter_salvo cleanly with Boss melee breach cooldowns and optional counterCooldownSec / counterDamageMultiplier', () => {
    const aegisEff = getCardEffect('survival-ablative-plates', 'regenerating_aegis_plate');
    const canonicalEff = getCardEffect(
      'survival-reactive-counterbarrage',
      'hit_triggered_counter_salvo',
    );
    const expectedAegisTicks = Math.max(1, Math.round(aegisEff.rechargeSec * TICK_RATE));

    // A. Boss melee breach cooldown with Aegis + Counter-Salvo: no double-trigger, Boss persists clamped at defenseLineY,
    //    and Counter-Salvo snipes the living Boss directly at defenseLineY when a melee strike damages hull
    const state = createSimState(3101, {
      maxHp: 200,
      enableUpgrades: false,
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        damage: 50,
        critChance: 0,
        coolRate: 0,
        knockback: 40,
      },
      tideProvider: makeStaticTideProvider(
        { ...DEFAULT_ASHER_SPEC, maxHp: 500, speed: 0 },
        { count: 0 },
      ),
    });
    expect(applyUpgradeCard(state, 'survival-ablative-plates')).toBe(true);
    expect(applyUpgradeCard(state, 'survival-reactive-counterbarrage')).toBe(true);

    const maxHpAfterAegis = state.maxHp; // Math.round(200 * 0.72) = 144
    expect(state.hp).toBe(maxHpAfterAegis);
    expect(state.cardMods.aegisReady).toBe(true);

    const boss = makeTestAsher({
      id: 950,
      kind: 'ash-warden',
      name: '灰狱守卫',
      archetype: 'warden',
      x: TURRET_X,
      y: DEFENSE_LINE_Y - 0.5,
      vy: 60,
      speed: 60,
      radius: 26,
      hp: 2000,
      maxHp: 2000,
      armor: 0,
      kbResist: 1, // immune to knockback so Boss remains clamped at defenseLineY across cooldown cycle
      contactDamage: 25,
      isBoss: true,
      entranceComplete: true,
      meleeAttackIntervalTicks: 90,
      meleeAttackCooldownTicks: 0,
    });
    state.ashers.push(boss);

    // Tick 1: Boss reaches defenseLineY -> Aegis absorbs 1st melee strike, Boss stays alive & sets melee cooldown = 90 (no double-trigger!)
    const evs1 = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(state.hp).toBe(maxHpAfterAegis);
    expect(state.tideState.breachedInTide).toBe(0);
    expect(state.cardMods.aegisReady).toBe(false);
    expect(state.cardMods.aegisCooldownTicks).toBe(expectedAegisTicks);
    expect(evs1.some((e) => e.type === 'turret_hit')).toBe(false);
    expect(evs1.some((e) => e.type === 'hit' && e.targetId === boss.id)).toBe(false);
    expect(boss.hp).toBe(2000);
    expect(boss.y).toBe(DEFENSE_LINE_Y);
    expect(boss.vy).toBe(0);
    expect(boss.meleeAttackCooldownTicks).toBe(90);
    expect(state.ashers.some((a) => a.id === boss.id)).toBe(true);

    // Ticks 2..89: Boss sits on melee cooldown at defenseLineY; zero strikes or counter-salvos fire
    for (let t = 0; t < 89; t += 1) {
      const evsWait = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      expect(evsWait.some((e) => e.type === 'turret_hit')).toBe(false);
      expect(evsWait.some((e) => e.type === 'hit' && e.targetId === boss.id)).toBe(false);
    }
    expect(boss.meleeAttackCooldownTicks).toBe(1);
    expect(state.hp).toBe(maxHpAfterAegis);

    // Keep Aegis down on Tick 90 so the 2nd melee strike hits hull and triggers Counter-Salvo on the living Boss at defenseLineY
    state.cardMods.aegisReady = false;
    state.cardMods.aegisCooldownTicks = 500;
    state.turret.heat = 40;
    const evs2 = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(state.hp).toBe(maxHpAfterAegis - 25);
    expect(state.tideState.breachedInTide).toBe(1);
    expect(evs2.some((e) => e.type === 'turret_hit' && e.targetId === boss.id && e.damage === 25)).toBe(true);
    const bossCounterHits = evs2.filter((e) => e.type === 'hit' && e.targetId === boss.id);
    expect(bossCounterHits.length).toBe(1);
    expect(boss.hp).toBeCloseTo(2000 - 50 * (canonicalEff.counterDamageMultiplier ?? 1), 4);
    expect(boss.meleeAttackCooldownTicks).toBe(90);
    expect(boss.y).toBe(DEFENSE_LINE_Y);
    expect(state.turret.heat).toBeCloseTo(40 - canonicalEff.heatRefundOnHit, 4);

    // B. Forward-compat optional counterDamageMultiplier & counterCooldownSec on hit_triggered_counter_salvo
    //    plus zero null-target crash when Boss is out of spec.range
    const canonicalCounter = CARD_BY_ID['survival-reactive-counterbarrage']!;
    const customCounterCard: UpgradeCardDef = {
      ...canonicalCounter,
      id: 'custom-counter-salvo-tuned',
      ruleHook: {
        ...canonicalCounter.ruleHook,
        effects: [
          {
            ...canonicalEff,
            counterShots: 1,
            heatRefundOnHit: 10,
            fireStaggerSec: 0.2,
            counterDamageMultiplier: 0.6,
            counterCooldownSec: 1.0,
          } as CardEffect,
        ],
      },
    };

    const tunedState = createSimState(3102, {
      maxHp: 300,
      enableUpgrades: false,
      upgradeCards: [customCounterCard],
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        damage: 100,
        critChance: 0,
        coolRate: 0,
        range: 300,
      },
      tideProvider: makeStaticTideProvider(
        { ...DEFAULT_ASHER_SPEC, maxHp: 500, speed: 0 },
        { count: 0 },
      ),
    });
    expect(applyUpgradeCard(tunedState, 'custom-counter-salvo-tuned')).toBe(true);
    expect(tunedState.cardMods.counterSalvoDamageMult).toBeCloseTo(0.6, 4);
    expect(tunedState.cardMods.counterSalvoCooldownSec).toBeCloseTo(1.0, 4);
    expect(tunedState.cardMods.counterSalvoCooldownTicks).toBe(0);

    const tunedBoss = makeTestAsher({
      id: 960,
      kind: 'ash-warden',
      name: '灰狱守卫',
      archetype: 'warden',
      x: TURRET_X,
      y: DEFENSE_LINE_Y,
      vy: 0,
      speed: 60,
      radius: 26,
      hp: 2000,
      maxHp: 2000,
      armor: 0,
      kbResist: 1,
      contactDamage: 10,
      isBoss: true,
      entranceComplete: true,
      meleeAttackIntervalTicks: 10,
      meleeAttackCooldownTicks: 0,
    });
    tunedState.ashers.push(tunedBoss);
    tunedState.turret.heat = 50;

    // Hit 1 (tick 1): Counter-Salvo fires at 0.6x damage (60) and arms 60-tick (1.0s) cooldown
    const tEvs1 = stepSim(tunedState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(tEvs1.filter((e) => e.type === 'hit' && e.targetId === tunedBoss.id).length).toBe(1);
    expect(tunedBoss.hp).toBeCloseTo(2000 - 60, 4);
    expect(tunedState.turret.heat).toBeCloseTo(40, 4);
    expect(tunedState.cardMods.counterSalvoCooldownTicks).toBe(TICK_RATE);

    // Advance 10 ticks -> Boss strikes again while Counter-Salvo is still on cooldown -> NO counter shot, NO extra heat refund
    let hit2Events: readonly ReturnType<typeof stepSim>[number][] = [];
    for (let t = 0; t < 10; t += 1) {
      hit2Events = stepSim(tunedState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    }
    expect(hit2Events.some((e) => e.type === 'turret_hit' && e.targetId === tunedBoss.id)).toBe(true);
    expect(hit2Events.some((e) => e.type === 'hit' && e.targetId === tunedBoss.id)).toBe(false);
    expect(tunedBoss.hp).toBeCloseTo(2000 - 60, 4);
    expect(tunedState.turret.heat).toBeCloseTo(40, 4);
    expect(tunedState.cardMods.counterSalvoCooldownTicks).toBe(TICK_RATE - 10);

    // Advance 50 more ticks (total 60 ticks = 1.0s since Hit 1) -> cooldown hits 0 on tick 61 -> Boss strike triggers Counter-Salvo again!
    let hit3Events: readonly ReturnType<typeof stepSim>[number][] = [];
    for (let t = 0; t < 50; t += 1) {
      hit3Events = stepSim(tunedState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    }
    expect(hit3Events.some((e) => e.type === 'turret_hit' && e.targetId === tunedBoss.id)).toBe(true);
    expect(hit3Events.filter((e) => e.type === 'hit' && e.targetId === tunedBoss.id).length).toBe(1);
    expect(tunedBoss.hp).toBeCloseTo(2000 - 120, 4);
    expect(tunedState.turret.heat).toBeCloseTo(30, 4);
    expect(tunedState.cardMods.counterSalvoCooldownTicks).toBe(TICK_RATE);

    // Out-of-range living Boss + solo breacher edge case: zero null-target crash
    const outOfRangeState = createSimState(3103, {
      maxHp: 200,
      enableUpgrades: false,
      turretSpec: { ...DEFAULT_TURRET_SPEC, range: 10 }, // shorter than turret-to-defenseLine distance (58px)
      tideProvider: makeStaticTideProvider(
        { ...DEFAULT_ASHER_SPEC, maxHp: 500, speed: 0 },
        { count: 0 },
      ),
    });
    expect(applyUpgradeCard(outOfRangeState, 'survival-reactive-counterbarrage')).toBe(true);
    outOfRangeState.ashers.push(
      makeTestAsher({
        id: 970,
        x: TURRET_X,
        y: DEFENSE_LINE_Y,
        hp: 1000,
        maxHp: 1000,
        contactDamage: 10,
        isBoss: true,
        entranceComplete: true,
        meleeAttackIntervalTicks: 60,
        meleeAttackCooldownTicks: 0,
      }),
    );
    const oorEvs = stepSim(outOfRangeState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(outOfRangeState.hp).toBe(190);
    expect(oorEvs.some((e) => e.type === 'hit')).toBe(false);
    expect(outOfRangeState.ashers[0]!.hp).toBe(1000);
  });

  it('fastForwardSimToTide (?tide=10) auto-drafts cleanly across ALL 20/20 canonical cards with bit-identical determinism', () => {
    expect(UPGRADE_CARDS.length).toBe(20);
    expect(IMPLEMENTED_UPGRADE_CARDS.length).toBe(20);
    expect(UPGRADE_CARDS.every((card) => isCardImplemented(card))).toBe(true);

    const batch2CardIds = new Set([
      'survival-ablative-plates',
      'survival-reactive-counterbarrage',
      'survival-emergency-purge-shield',
      'tide-armor-salvage-bounty',
      'tide-split-harvest',
    ]);
    const observedBatch2Cards = new Set<string>();

    // Sweep deterministic seeds across Tide 10 jump to confirm all 5 Batch 2 cards enter the live auto-draft pool
    // and preserve hp === maxHp, clean per-tide resets, and bit-identical hashes
    for (let s = 0; s < 40; s += 1) {
      const seed = 4200 + s;
      const state = createSimState(seed, { startTide: 10 });
      expect(state.tide).toBe(10);
      expect(state.phase).toBe('combat');
      expect(state.hp).toBe(state.maxHp);
      expect(state.appliedUpgrades.length).toBe(9);
      expect(state.cardMods.ventBarrierHp).toBe(0);
      expect(state.cardMods.ventBarrierArmed).toBe(false);
      expect(state.cardMods.offspringHarvestStacks).toBe(0);
      expect(state.cardMods.counterSalvoCooldownTicks).toBe(0);
      expect(state.cardMods.aegisReady).toBe(state.cardMods.aegisRechargeSec > 0);
      expect(state.cardMods.aegisCooldownTicks).toBe(0);

      for (const id of state.appliedUpgrades) {
        if (batch2CardIds.has(id)) {
          observedBatch2Cards.add(id);
        }
      }
    }
    expect(observedBatch2Cards.size).toBe(batch2CardIds.size);

    // Bit-identical determinism across twin startTide: 10 runs + explicit fastForwardSimToTide + JSON round-trip
    // for every canonical turret
    for (const turretDef of TURRETS) {
      const opts = turretDefToCreateSimOptions(turretDef);
      const runA = createSimState(7710, { ...opts, startTide: 10 });
      const runB = createSimState(7710, { ...opts });
      fastForwardSimToTide(runB, 10);

      expect(hashSimState(runA)).toBe(hashSimState(runB));
      expect(runA.appliedUpgrades).toEqual(runB.appliedUpgrades);
      expect(runA.hp).toBe(runA.maxHp);
      expect(hashSimState(JSON.parse(JSON.stringify(runA)) as SimState)).toBe(hashSimState(runA));

      // Step 120 ticks of Tide 10 combat on both runs and verify bit-identical post-combat hash
      for (let t = 0; t < 120; t += 1) {
        const input: SimInput = { aimX: TURRET_X, aimY: 220, holdFire: t % 6 < 4 };
        stepSim(runA, input);
        stepSim(runB, input);
      }
      expect(hashSimState(runA)).toBe(hashSimState(runB));
    }
  });

  it('[Audit R5-1 & R5-2] counterbarrage skips burning cooldown on 0-effect no-op and resyncs preY after self-knockback bulwark_slam', () => {
    // R5-2: turret with 0 heat, 0 fireStaggerSec, and 0 targets in range -> must NOT burn counterSalvoCooldownTicks
    const noopState = createSimState(5102, {
      maxHp: 200,
      enableUpgrades: false,
      turretSpec: { ...DEFAULT_TURRET_SPEC, range: 10, fireRate: 0.01 },
      tideProvider: makeStaticTideProvider(
        { ...DEFAULT_ASHER_SPEC, maxHp: 500, speed: 0 },
        { count: 0 },
      ),
    });
    expect(applyUpgradeCard(noopState, 'survival-reactive-counterbarrage')).toBe(true);
    noopState.cardMods.counterSalvoFireStaggerSec = 0;
    noopState.turret.heat = 0;
    noopState.turret.fireCooldown = 10;
    noopState.ashers.push(
      makeTestAsher({
        id: 983,
        x: TURRET_X,
        y: DEFENSE_LINE_Y,
        hp: 1000,
        maxHp: 1000,
        contactDamage: 10,
        isBoss: true,
        entranceComplete: true,
        meleeAttackIntervalTicks: 60,
        meleeAttackCooldownTicks: 0,
      }),
    );
    const noopEvs = stepSim(noopState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(noopEvs.some((e) => e.type === 'hit')).toBe(false);
    expect(
      noopState.cardMods.counterSalvoCooldownTicks,
      '0-shot / 0-heat-refund / 0-stagger counterbarrage must NOT burn cooldown',
    ).toBe(0);

    // R8-P2-3: fireCooldown already >= staggerCap with 0 counterShots and 0 heat is a 0-delta stagger no-op
    // and must NOT burn counterSalvoCooldownTicks either.
    const staggerNoopState = createSimState(5104, {
      maxHp: 200,
      enableUpgrades: false,
      tideProvider: makeStaticTideProvider(
        { ...DEFAULT_ASHER_SPEC, maxHp: 500, speed: 0 },
        { count: 0 },
      ),
    });
    staggerNoopState.cardMods.counterSalvoShots = 0;
    staggerNoopState.cardMods.counterSalvoCooldownSec = 2.0;
    staggerNoopState.cardMods.counterSalvoHeatRefund = 10;
    staggerNoopState.cardMods.counterSalvoFireStaggerSec = 0.25;
    staggerNoopState.cardMods.counterSalvoCooldownTicks = 0;
    staggerNoopState.turret.heat = 0;
    staggerNoopState.turret.overheated = false;
    staggerNoopState.turret.fireCooldown = 10;
    staggerNoopState.ashers.push(
      makeTestAsher({
        id: 985,
        x: TURRET_X,
        y: DEFENSE_LINE_Y,
        radius: 14,
        hp: 500,
        maxHp: 500,
        speed: 40,
        contactDamage: 10,
      }),
    );
    stepSim(staggerNoopState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(
      staggerNoopState.cardMods.counterSalvoCooldownTicks,
      'R8-P2-3: 0-delta fireStagger when fireCooldown >= staggerCap must NOT burn counterSalvoCooldownTicks',
    ).toBe(0);

    // R5-1: Boss melee at DEFENSE_LINE_Y triggers #50 bulwark_slam knocking BOTH an earlier mover (k < i)
    // and the Boss itself (k === i) backward cleanly with preY resynced and zero forward teleport on separation.
    const ashrainOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ashrain);
    const slamState = createSimState(5103, {
      ...ashrainOpts,
      maxHp: 200,
      enableUpgrades: false,
      turretSpec: { ...ashrainOpts.turretSpec, fireRate: 0.01 },
      tideProvider: makeStaticTideProvider(
        { ...DEFAULT_ASHER_SPEC, maxHp: 500, speed: 0 },
        { count: 0 },
      ),
    });
    slamState.tide = 10;
    expect(
      applyUpgradeCard(slamState, 'survival-kinetic-bulwark-slam', ALL_UPGRADE_CARDS),
    ).toBe(true);
    slamState.cardMods.ventBarrierHp = 24;
    slamState.turret.fireCooldown = 10;
    const frontMover = makeTestAsher({
      id: 983,
      x: TURRET_X,
      y: DEFENSE_LINE_Y - 80,
      radius: 14,
      hp: 500,
      maxHp: 500,
      speed: 40,
      vy: 40,
      contactDamage: 10,
    });
    const slamBoss = makeTestAsher({
      id: 984,
      x: TURRET_X,
      y: DEFENSE_LINE_Y,
      radius: 28.5,
      hp: 2000,
      maxHp: 2000,
      speed: 24,
      contactDamage: 20,
      isBoss: true,
      entranceComplete: true,
      meleeAttackIntervalTicks: 60,
      meleeAttackCooldownTicks: 0,
    });
    slamState.ashers.push(frontMover, slamBoss);
    const slamEvs = stepSim(slamState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(
      slamEvs.some((e) => e.type === 'bulwark_slam'),
      'precondition: bulwark_slam fired on Boss melee barrier absorb',
    ).toBe(true);
    expect(
      slamBoss.y,
      'Boss was knocked backward cleanly away from defenseLineY',
    ).toBeLessThan(DEFENSE_LINE_Y - 40);
    expect(
      frontMover.y,
      'earlier mover knocked back by bulwark_slam must not forward-teleport back toward preY',
    ).toBeLessThan(DEFENSE_LINE_Y - 120);

    // [Merge Audit P1 #2 + R129-3] counterbarrage at heat=0 with incoming breach heat (turretHeatOnHit=25)
    // refunds 15 heat (25 -> 10) AND burns counterSalvoCooldownTicks (never leaks free refund with 0 cooldown).
    const leakState = createSimState(5105, {
      maxHp: 200,
      enableUpgrades: false,
      turretSpec: { ...DEFAULT_TURRET_SPEC, range: 10, fireRate: 0.01 },
      tideProvider: makeStaticTideProvider(
        { ...DEFAULT_ASHER_SPEC, maxHp: 500, speed: 0 },
        { count: 0 },
      ),
    });
    leakState.cardMods.counterSalvoShots = 1;
    leakState.cardMods.counterSalvoHeatRefund = 15;
    leakState.cardMods.counterSalvoCooldownSec = 2.0;
    leakState.cardMods.counterSalvoFireStaggerSec = 0;
    leakState.cardMods.counterSalvoCooldownTicks = 0;
    leakState.turret.heat = 0;
    leakState.turret.overheated = false;
    leakState.turret.fireCooldown = 10;
    // Breaching unit with turretHeatOnHit=25 + 1 anchor out of range so tide remains in combat
    leakState.ashers.push(
      makeTestAsher({
        id: 986,
        x: TURRET_X,
        y: DEFENSE_LINE_Y - 0.1,
        radius: 14,
        hp: 40,
        maxHp: 40,
        speed: 60,
        contactDamage: 8,
        turretHeatOnHit: 25,
        selfDestructOnAttack: true,
      }),
      makeTestAsher({
        id: 987,
        x: TURRET_X,
        y: 120,
        radius: 14,
        hp: 500,
        maxHp: 500,
        speed: 0,
        contactDamage: 10,
      }),
    );
    stepSim(leakState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(
      leakState.cardMods.counterSalvoCooldownTicks,
      'Merge Audit P1 #2 + R129-3: deferred heat refund at heat=0 MUST burn cooldown (no 0-cooldown leak)',
    ).toBe(2 * TICK_RATE);
    expect(
      leakState.turret.heat,
      'R129-3: cold turret refunds 15 heat against incoming 25 breach heat -> 10',
    ).toBeCloseTo(10, 3);
  });
});
