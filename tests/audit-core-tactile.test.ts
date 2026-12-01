import { describe, expect, it } from 'vitest';
import { CARD_BY_ID } from '../src/data/cards.ts';
import { ASHLING_BY_ID } from '../src/data/enemies.ts';
import { EXPANSION_ASHLING_BY_ID } from '../src/data/ashlingsExpansion.ts';
import { TIDEBRINGER_BY_ID } from '../src/data/tidebringers.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import type { CardEffect, UpgradeCardDef } from '../src/data/types.ts';
import {
  DEFAULT_ASHER_SPEC,
  DEFAULT_TURRET_SPEC,
  DEFENSE_LINE_Y,
  ROAD_TO_WORLD_SCALE,
  TICK_RATE,
  TURRET_X,
  TURRET_Y,
  applyUpgradeCard,
  beginTide,
  createSimState,
  hashSimState,
  makeAsherSpecFromDef,
  makeTidebringerSpec,
  stepSim,
  turretDefToCreateSimOptions,
  type Asher,
  type AsherSpec,
  type HitEvent,
  type KillEvent,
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
    name: `TactileAudit 第 ${tide} 潮`,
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

function isNormalized2dp(value: number): boolean {
  return Number.isFinite(value) && value === Math.round(value * 100) / 100 && !Object.is(value, -0);
}

describe('Core Tactile & Card-Rule Parity Audit Batch', () => {
  describe('1. #16 紧急泄压罩 (manual_vent_barrier) cap parity, per-tide grant limit, persistence & intermission vent', () => {
    it('keeps ventBarrierMax pick-order independent via Math.max (never double-stacks 96+96=192)', () => {
      const canonical = CARD_BY_ID['survival-emergency-purge-shield']!;
      const canonicalEff = getCardEffect('survival-emergency-purge-shield', 'manual_vent_barrier');

      const cardA: UpgradeCardDef = {
        ...canonical,
        id: 'synth-vent-cap-a',
        ruleHook: {
          ...canonical.ruleHook,
          effects: [{ ...canonicalEff, maxBarrier: 96, barrierGrant: 20 }],
        },
        draftPolicy: { ...canonical.draftPolicy, exclusiveGroup: undefined },
      };
      const cardB: UpgradeCardDef = {
        ...canonical,
        id: 'synth-vent-cap-b',
        ruleHook: {
          ...canonical.ruleHook,
          effects: [{ ...canonicalEff, maxBarrier: 60, barrierGrant: 15 }],
        },
        draftPolicy: { ...canonical.draftPolicy, exclusiveGroup: undefined },
      };
      const cardC: UpgradeCardDef = {
        ...canonical,
        id: 'synth-vent-cap-c',
        ruleHook: {
          ...canonical.ruleHook,
          effects: [{ ...canonicalEff, maxBarrier: 96, barrierGrant: 20 }],
        },
        draftPolicy: { ...canonical.draftPolicy, exclusiveGroup: undefined },
      };

      const orderAB = createSimState(5101, {
        enableUpgrades: false,
        upgradeCards: [cardA, cardB],
      });
      expect(applyUpgradeCard(orderAB, 'synth-vent-cap-a')).toBe(true);
      expect(applyUpgradeCard(orderAB, 'synth-vent-cap-b')).toBe(true);

      const orderBA = createSimState(5101, {
        enableUpgrades: false,
        upgradeCards: [cardA, cardB],
      });
      expect(applyUpgradeCard(orderBA, 'synth-vent-cap-b')).toBe(true);
      expect(applyUpgradeCard(orderBA, 'synth-vent-cap-a')).toBe(true);

      expect(orderAB.cardMods.ventBarrierMax).toBe(96);
      expect(orderBA.cardMods.ventBarrierMax).toBe(96);

      // Two identical 96-cap barrier cards must still cap at 96 (never double-stack to 192)
      const twinCap = createSimState(5102, {
        enableUpgrades: false,
        upgradeCards: [cardA, cardC],
      });
      expect(applyUpgradeCard(twinCap, 'synth-vent-cap-a')).toBe(true);
      expect(applyUpgradeCard(twinCap, 'synth-vent-cap-c')).toBe(true);
      expect(twinCap.cardMods.ventBarrierMax).toBe(96);
    });

    it('enforces maxGrantsPerTide (1/tide), persists ventBarrierHp across tides (clamped to maxBarrier), resets quota each tide, and wipes on overheat', () => {
      const eff = getCardEffect('survival-emergency-purge-shield', 'manual_vent_barrier');
      expect(eff.maxGrantsPerTide).toBe(1);

      const state = createSimState(5103, {
        maxHp: 100,
        enableUpgrades: false,
        turretSpec: {
          ...DEFAULT_TURRET_SPEC,
          heatPerShot: 25,
          coolRate: 60, // 1 heat/tick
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

      // Tide 1 Grant #1: heat peaks >= minPeakHeat (55), then manual vent cools <= coolTargetHeat (48) -> +20 barrier
      state.turret.heat = eff.minPeakHeat - 20;
      state.turret.fireCooldown = 0;
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: true });
      expect(state.cardMods.ventBarrierArmed).toBe(true);
      for (let t = 0; t < 20; t += 1) {
        stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      }
      expect(state.cardMods.ventBarrierHp).toBe(eff.barrierGrant); // 20
      expect(state.cardMods.ventBarrierArmed).toBe(false);

      // Tide 1 Grant #2 attempt: MUST be blocked by maxGrantsPerTide = 1!
      state.turret.heat = eff.minPeakHeat - 20;
      state.turret.fireCooldown = 0;
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: true });
      expect(state.cardMods.ventBarrierArmed).toBe(false);
      for (let t = 0; t < 20; t += 1) {
        stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      }
      expect(state.cardMods.ventBarrierHp).toBe(eff.barrierGrant); // STILL 20, NOT 36!

      // Tide 2 transition: ventBarrierHp PERSISTS at 20 across tides, armed resets, per-tide quota resets!
      beginTide(state, 2, []);
      expect(state.cardMods.ventBarrierHp).toBe(eff.barrierGrant); // 20 preserved!
      expect(state.cardMods.ventBarrierArmed).toBe(false);

      // Tide 2 Grant #1: stacks 20 + 20 -> capped strictly at maxBarrier (36)
      state.turret.heat = eff.minPeakHeat - 20;
      state.turret.fireCooldown = 0;
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: true });
      expect(state.cardMods.ventBarrierArmed).toBe(true);
      for (let t = 0; t < 20; t += 1) {
        stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      }
      expect(state.cardMods.ventBarrierHp).toBe(eff.maxBarrier); // 36

      // Overheat STILL wipes accumulated barrier to 0 and inflicts self-burn
      state.turret.heat = 90;
      state.turret.fireCooldown = 0;
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: true });
      expect(state.turret.overheated).toBe(true);
      expect(state.cardMods.ventBarrierHp).toBe(0);
      expect(state.hp).toBe(100 - eff.overheatSelfDamage);
    });

    it('awards armed manual_vent_barrier during intermission cooldown and on post-clear upgrade cool-down', () => {
      const eff = getCardEffect('survival-emergency-purge-shield', 'manual_vent_barrier');

      // Case A: enableUpgrades: false, tide clears into intermission while armed -> cools <= 48% during intermission -> grants & persists into Tide 2!
      const intermissionState = createSimState(5104, {
        totalTides: 2,
        maxHp: 100,
        enableUpgrades: false,
        turretSpec: {
          ...DEFAULT_TURRET_SPEC,
          damage: 200,
          spreadRad: 0,
          projectileSpeed: 2400,
          heatPerShot: 25,
          coolRate: 30,
          maxHeat: 100,
          critChance: 0,
        },
        tideProvider: makeStaticTideProvider(
          { ...DEFAULT_ASHER_SPEC, maxHp: 50, speed: 0 },
          { count: 1, laneX: [TURRET_X], intermissionTicks: 90 },
        ),
      });
      expect(applyUpgradeCard(intermissionState, 'survival-emergency-purge-shield')).toBe(true);

      // Spawn the lone enemy and move into corridor
      stepSim(intermissionState, { aimX: TURRET_X, aimY: 400, holdFire: false });
      intermissionState.ashers[0]!.y = 400;

      // Fire killing shot from heat = 45 -> peaks at 70% (>= 55%, armed!) and kills enemy on same/next tick -> enters intermission
      intermissionState.turret.heat = 45;
      intermissionState.turret.fireCooldown = 0;
      let sawIntermissionGrant = false;
      for (let t = 0; t < 150 && intermissionState.tide === 1; t += 1) {
        stepSim(intermissionState, { aimX: TURRET_X, aimY: 400, holdFire: t === 0 });
        if (
          intermissionState.phase === 'intermission' &&
          intermissionState.cardMods.ventBarrierHp === eff.barrierGrant
        ) {
          sawIntermissionGrant = true;
        }
      }
      expect(sawIntermissionGrant).toBe(true);
      expect(intermissionState.tide).toBe(2);
      expect(intermissionState.cardMods.ventBarrierHp).toBe(eff.barrierGrant); // persisted into Tide 2!

      // Case B: enableUpgrades: true, high heat (88%) doesn't finish cooling during short POST_CLEAR_PAUSE_TICKS before upgrade modal ->
      // picking an upgrade cools barrel to 0 and awards the armed Tide 1 barrier into Tide 2!
      const draftState = createSimState(5105, {
        totalTides: 2,
        maxHp: 100,
        enableUpgrades: true,
        turretSpec: {
          ...DEFAULT_TURRET_SPEC,
          damage: 200,
          spreadRad: 0,
          projectileSpeed: 2400,
          heatPerShot: 10,
          coolRate: 15,
          maxHeat: 100,
          critChance: 0,
        },
        tideProvider: makeStaticTideProvider(
          { ...DEFAULT_ASHER_SPEC, maxHp: 50, speed: 0 },
          { count: 1, laneX: [TURRET_X], intermissionTicks: 36 },
        ),
      });
      expect(applyUpgradeCard(draftState, 'survival-emergency-purge-shield')).toBe(true);

      stepSim(draftState, { aimX: TURRET_X, aimY: 400, holdFire: false });
      draftState.ashers[0]!.y = 400;
      draftState.turret.heat = 78; // 78 + 10 = 88% (armed, still > 48% after 36 ticks of 15*1.6=24/s -> 88 - 14.4 = 73.6%)
      draftState.turret.fireCooldown = 0;
      for (let t = 0; t < 100 && draftState.phase !== 'upgrade'; t += 1) {
        stepSim(draftState, { aimX: TURRET_X, aimY: 400, holdFire: t === 0 });
      }
      expect(draftState.phase).toBe('upgrade');
      expect(draftState.cardMods.ventBarrierArmed).toBe(true);
      expect(draftState.cardMods.ventBarrierHp).toBe(0);

      // Pick choice 0 -> barrel resets to 0 heat, awarding Tide 1's armed barrier and carrying it into Tide 2!
      stepSim(draftState, { aimX: TURRET_X, aimY: 400, holdFire: false, selectedCardIndex: 0 });
      expect(draftState.phase).toBe('combat');
      expect(draftState.tide).toBe(2);
      expect(draftState.cardMods.ventBarrierHp).toBe(eff.barrierGrant);
      expect(draftState.cardMods.ventBarrierArmed).toBe(false);
    });
  });

  describe('2. dev-sys@fb4dcdc CardEffect parity (maxRepairPerTide + counterCooldownSec/counterDamageMultiplier)', () => {
    it('enforces hold_fire_field_repair maxRepairPerTide (18 HP/tide) across multiple hold streaks and resets quota on next tide', () => {
      const eff = getCardEffect('survival-recoil-bulwark', 'hold_fire_field_repair');
      expect(eff.maxRepairPerTide).toBe(18);
      const delayTicks = Math.round(eff.holdDelaySec * TICK_RATE);

      const state = createSimState(5201, {
        totalTides: 2,
        maxHp: 100,
        enableUpgrades: false,
        turretSpec: {
          ...DEFAULT_TURRET_SPEC,
          spreadRad: 0,
          damage: 10,
          critChance: 0,
          heatPerShot: 5,
        },
        tideProvider: makeStaticTideProvider(
          { ...DEFAULT_ASHER_SPEC, maxHp: 5000, speed: 0 },
          { count: 1, laneX: [TURRET_X] },
        ),
      });
      expect(applyUpgradeCard(state, 'survival-recoil-bulwark')).toBe(true);

      // Spawn engageable enemy, fire 1 off-lane shot to satisfy engaged guard, and drop turret HP to 40
      stepSim(state, { aimX: 105, aimY: 400, holdFire: true });
      state.ashers[0]!.y = 400;
      state.hp = 40;
      state.cardMods.fieldRepairHoldTicks = 0;

      // Hold fire for delay + 5 full seconds (uncapped would be 34 HP -> 74); MUST cap at 40 + 18 = 58!
      for (let t = 0; t < delayTicks + TICK_RATE * 5; t += 1) {
        stepSim(state, { aimX: TURRET_X, aimY: 400, holdFire: false });
      }
      expect(state.hp).toBe(40 + eff.maxRepairPerTide!); // exact 58!

      // Firing a shot resets hold streak, then holding another 4s in the SAME tide MUST still heal 0!
      stepSim(state, { aimX: 105, aimY: 400, holdFire: true });
      for (let t = 0; t < delayTicks + TICK_RATE * 4; t += 1) {
        stepSim(state, { aimX: TURRET_X, aimY: 400, holdFire: false });
      }
      expect(state.hp).toBe(58);

      // Tide 2 transition resets per-tide repair quota -> 1.0s heals exact 6.8 HP, and total Tide 2 caps at +18 HP (76)
      state.ashers.length = 0;
      beginTide(
        state,
        2,
        [],
        makeStaticTideProvider({ ...DEFAULT_ASHER_SPEC, maxHp: 5000, speed: 0 }, { count: 1, laneX: [TURRET_X] }),
      );
      stepSim(state, { aimX: 105, aimY: 400, holdFire: true });
      state.ashers[0]!.y = 400;
      state.cardMods.fieldRepairHoldTicks = 0;

      for (let t = 0; t < delayTicks + TICK_RATE; t += 1) {
        stepSim(state, { aimX: TURRET_X, aimY: 400, holdFire: false });
      }
      expect(state.hp).toBe(64.8); // 58 + 6.8 exact!

      for (let t = 0; t < TICK_RATE * 4; t += 1) {
        stepSim(state, { aimX: TURRET_X, aimY: 400, holdFire: false });
      }
      expect(state.hp).toBe(58 + eff.maxRepairPerTide!); // exact 76!
    });

    it('enforces canonical survival-reactive-counterbarrage counterCooldownSec (0.70s = 42 ticks) and counterDamageMultiplier (0.68x)', () => {
      const eff = getCardEffect('survival-reactive-counterbarrage', 'hit_triggered_counter_salvo');
      const expectedCdTicks = Math.round((eff.counterCooldownSec ?? 0) * TICK_RATE);
      expect(expectedCdTicks).toBe(42);
      expect(eff.counterDamageMultiplier).toBe(0.68);

      const state = createSimState(5202, {
        maxHp: 300,
        enableUpgrades: false,
        turretSpec: {
          ...DEFAULT_TURRET_SPEC,
          damage: 100,
          critChance: 0,
          coolRate: 0,
        },
        tideProvider: makeStaticTideProvider(
          { ...DEFAULT_ASHER_SPEC, maxHp: 999, speed: 0 },
          { count: 0 },
        ),
      });
      expect(applyUpgradeCard(state, 'survival-reactive-counterbarrage')).toBe(true);

      const spitter = makeTestAsher({
        id: 5201,
        kind: 'ember-spitter',
        archetype: 'spitter',
        x: TURRET_X,
        y: DEFENSE_LINE_Y - 260,
        stopRange: 260,
        rangedAttackIntervalTicks: 10,
        rangedCooldownTicks: 1,
        contactDamage: 5,
        hp: 1000,
        maxHp: 1000,
      });
      state.ashers.push(spitter);

      // Tick 1: triggers counter-salvo for exact 68 dmg and starts 42-tick cooldown
      const evs1 = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const hits1 = evs1.filter((e): e is HitEvent => e.type === 'hit' && e.isCounterSalvo === true);
      expect(hits1.length).toBe(1);
      expect(hits1[0]!.damage).toBeCloseTo(68, 4);
      expect(state.cardMods.counterSalvoCooldownTicks).toBe(expectedCdTicks);

      // Ticks 2..42 (41 ticks): hits on ticks 11, 21, 31, 41 MUST NOT trigger counter-salvo!
      let midCounterHits = 0;
      for (let t = 0; t < expectedCdTicks - 1; t += 1) {
        const evs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
        midCounterHits += evs.filter((e) => e.type === 'hit' && e.isCounterSalvo === true).length;
      }
      expect(midCounterHits).toBe(0);
      expect(spitter.hp).toBeCloseTo(1000 - 68, 4);

      // Tick 43 (exact 42nd tick after Hit 1): cooldown hits 0 -> next spit triggers counter-salvo again!
      spitter.rangedCooldownTicks = 1;
      const evs2 = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const hits2 = evs2.filter((e): e is HitEvent => e.type === 'hit' && e.isCounterSalvo === true);
      expect(hits2.length).toBe(1);
      expect(spitter.hp).toBeCloseTo(1000 - 136, 4);
    });
  });

  describe('3. #17 破甲熔炉 (armor_break_salvage_surge) pulse radius includes other.radius', () => {
    it('strips shield on large elites (slag-aegis r=20) and Tidebringers (r=44..51) whose visible body overlaps pulseRadius, while excluding targets outside pulseRadius + other.radius', () => {
      const eff = getCardEffect('tide-armor-salvage-bounty', 'armor_break_salvage_surge');
      const pulseWorldR = eff.pulseRadius * ROAD_TO_WORLD_SCALE; // 160 * 0.75 = 120px

      const state = createSimState(5301, {
        maxHp: 100,
        enableUpgrades: false,
        turretSpec: {
          ...DEFAULT_TURRET_SPEC,
          spreadRad: 0,
          damage: 80,
          critChance: 0,
          projectileSpeed: 2400,
        },
        tideProvider: makeStaticTideProvider(
          { ...DEFAULT_ASHER_SPEC, maxHp: 50, speed: 0 },
          { count: 0 },
        ),
      });
      state.tide = 4; // upcoming 5 >= minTide 5
      expect(applyUpgradeCard(state, 'tide-armor-salvage-bounty')).toBe(true);

      const aegisSpec = makeAsherSpecFromDef(EXPANSION_ASHLING_BY_ID['slag-aegis']!, 1);
      expect(aegisSpec.radius).toBe(20);
      const bossSpec = makeTidebringerSpec(TIDEBRINGER_BY_ID['tidebringer-veilcaster']!, 1);
      expect(bossSpec.radius).toBeGreaterThanOrEqual(44);

      const primary = makeTestAsher({
        id: 5301,
        kind: 'slag-carapace',
        archetype: 'armored',
        x: TURRET_X,
        y: 440,
        radius: 20,
        hp: 300,
        maxHp: 300,
        shield: 50,
        maxShield: 100,
      });
      // Center distance 135px: > 120px center-to-center, but <= 120 + 20 = 140px (visible body overlaps ring!)
      const overlappingAegis = makeTestAsher({
        id: 5302,
        kind: aegisSpec.id,
        name: aegisSpec.name,
        archetype: 'armored',
        x: TURRET_X + (pulseWorldR + 15), // 135px
        y: 440,
        radius: aegisSpec.radius, // 20px
        hp: 300,
        maxHp: 300,
        shield: 100,
        maxShield: 100,
      });
      // Center distance 158px: > 120px center-to-center, but <= 120 + 46 = 166px (Tidebringer overlaps ring!)
      const overlappingBoss = makeTestAsher({
        id: 5303,
        kind: bossSpec.id,
        name: bossSpec.name,
        archetype: 'warden',
        x: TURRET_X - (pulseWorldR + 38), // 158px left
        y: 440,
        radius: bossSpec.radius, // 46px
        hp: 1000,
        maxHp: 1000,
        shield: 200,
        maxShield: 200,
        isBoss: true,
        formIndex: 1,
        entranceComplete: true,
        tidebringerId: bossSpec.tidebringerId,
        phaseTransitionTicks: 0,
      });
      // Center distance 145px: > 120 + 20 = 140px -> MUST stay untouched!
      const outsideAegis = makeTestAsher({
        id: 5304,
        kind: aegisSpec.id,
        name: aegisSpec.name,
        archetype: 'armored',
        x: TURRET_X,
        y: 440 - (pulseWorldR + 25), // 145px above
        radius: aegisSpec.radius, // 20px
        hp: 300,
        maxHp: 300,
        shield: 100,
        maxShield: 100,
      });

      state.ashers.push(primary, overlappingAegis, overlappingBoss, outsideAegis);
      state.hp = 80;

      for (let t = 0; t < 15 && primary.shield > 0; t += 1) {
        stepSim(state, { aimX: TURRET_X, aimY: 440, holdFire: t === 0 });
      }
      expect(primary.shield).toBe(0);
      expect(state.hp).toBe(80 + eff.hullHealOnBreak);
      expect(overlappingAegis.shield).toBeCloseTo(100 * (1 - eff.nearbyShieldStripRatio), 4);
      expect(overlappingBoss.shield).toBeCloseTo(200 * (1 - eff.nearbyShieldStripRatio), 4);
      expect(outsideAegis.shield).toBe(100);
    });
  });

  describe('4. mawbore same-tick split-offspring protection', () => {
    it('prevents remaining pellets of a mawbore shotgun blast from vaporizing freshly split fissure-husk & cinder-brood offspring on the split tick, while making them immediately targetable on tick + 1', () => {
      const mawOpts = turretDefToCreateSimOptions(TURRET_BY_ID.mawbore);

      const testSplitterSurvival = (
        seed: number,
        splitterDef: typeof ASHLING_BY_ID[string],
        expectedChildKind: string,
        expectedChildCount: number,
      ) => {
        const splitterSpec = makeAsherSpecFromDef(splitterDef, 1);
        const state = createSimState(seed, {
          ...mawOpts,
          turretSpec: {
            ...mawOpts.turretSpec,
            critChance: 0,
            spreadRad: 0.04, // tight cone so all 5 pellets sweep directly through the splitter & split zone on the same tick!
            heatSpreadRad: 0,
          },
          enableUpgrades: false,
          tideProvider: makeStaticTideProvider(
            { ...DEFAULT_ASHER_SPEC, maxHp: 9999, speed: 0 },
            { count: 0 },
          ),
        });

        // Keep an off-lane anchor so tide stays in combat
        const anchor = makeTestAsher({ id: 5499, x: 90, y: 260, hp: 9999, maxHp: 9999 });
        const splitter = makeTestAsher({
          id: 5401,
          kind: splitterSpec.id,
          name: splitterSpec.name,
          archetype: 'splitter',
          x: TURRET_X,
          y: TURRET_Y - 120, // close range so all 5 pellets overlap the split area on the exact kill tick
          radius: splitterSpec.radius,
          hp: 40, // killed by pellet #1 (56 dmg), leaving pellets #2..#5 sweeping the exact same space on the same tick!
          maxHp: splitterSpec.maxHp,
          splitIntoId: splitterSpec.splitIntoId,
          splitCount: splitterSpec.splitCount,
        });
        state.ashers.push(splitter, anchor);

        let splitTick = -1;
        let killEventsOnSplitTick: KillEvent[] = [];
        for (let t = 0; t < 20; t += 1) {
          const evs = stepSim(state, { aimX: splitter.x, aimY: splitter.y, holdFire: t === 0 });
          const kills = evs.filter((e): e is KillEvent => e.type === 'kill');
          if (kills.some((k) => k.targetId === splitter.id)) {
            splitTick = state.tick;
            killEventsOnSplitTick = kills;
            break;
          }
        }

        expect(splitTick).toBeGreaterThan(0);
        // On the exact split tick, ONLY the splitter parent dies — zero freshly split offspring are silently vaporized!
        expect(killEventsOnSplitTick.length).toBe(1);
        expect(killEventsOnSplitTick[0]!.targetId).toBe(splitter.id);

        const offspring = state.ashers.filter((a) => a.isOffspring === true);
        expect(offspring.length).toBe(expectedChildCount);
        for (const child of offspring) {
          expect(child.kind).toBe(expectedChildKind);
          expect(child.hp).toBe(child.maxHp);
        }

        // On the VERY NEXT tick (splitTick + 1), offspring MUST be immediately targetable!
        const firstChild = offspring[0]!;
        state.projectiles.length = 0;
        state.turret.spec = {
          ...state.turret.spec,
          projectileCount: 1,
          spreadRad: 0,
          projectileSpeed: 20_000, // reaches offspring within the single tick splitTick + 1
          damage: 200,
        };
        state.turret.fireCooldown = 0;
        const nextTickEvs = stepSim(state, {
          aimX: firstChild.x,
          aimY: firstChild.y,
          holdFire: true,
        });
        expect(state.tick).toBe(splitTick + 1);
        expect(
          nextTickEvs.some((e) => e.type === 'hit' && e.targetId === firstChild.id),
        ).toBe(true);
        expect(
          nextTickEvs.some((e) => e.type === 'kill' && e.targetId === firstChild.id),
        ).toBe(true);
      };

      const cinderBroodDef = {
        id: 'cinder-brood',
        name: '灰巢重母',
        archetype: 'splitter' as const,
        hp: 76,
        shield: 0,
        shieldDamageReduction: 0,
        speed: 36,
        contactDamage: 12,
        attackRange: 0,
        attackCooldownSec: 1.5,
        splitIntoId: 'cinder-dart',
        splitCount: 2,
        armorHardness: 0.72,
        knockbackResist: 0.5,
        threatWeight: 2.6,
      };
      testSplitterSurvival(5401, ASHLING_BY_ID['fissure-husk']!, 'ash-mite', 3);
      testSplitterSurvival(5402, cinderBroodDef, 'cinder-dart', 2);
    });
  });

  describe('5. sim.hp floating-point precision normalization (2dp, clamped [0, maxHp])', () => {
    it('keeps state.hp exact to 2 decimal places across hold_fire_field_repair with zero IEEE-754 drift', () => {
      const eff = getCardEffect('survival-recoil-bulwark', 'hold_fire_field_repair');
      const delayTicks = Math.round(eff.holdDelaySec * TICK_RATE);

      const state = createSimState(5501, {
        maxHp: 100,
        enableUpgrades: false,
        tideProvider: makeStaticTideProvider(
          { ...DEFAULT_ASHER_SPEC, maxHp: 5000, speed: 0 },
          { count: 1, laneX: [TURRET_X] },
        ),
      });
      expect(applyUpgradeCard(state, 'survival-recoil-bulwark')).toBe(true);

      stepSim(state, { aimX: 105, aimY: 400, holdFire: true });
      state.ashers[0]!.y = 400;
      state.hp = 15.1;
      state.cardMods.fieldRepairHoldTicks = 0;

      for (let t = 0; t < delayTicks + TICK_RATE * 2; t += 1) {
        stepSim(state, { aimX: TURRET_X, aimY: 400, holdFire: false });
        expect(isNormalized2dp(state.hp)).toBe(true);
        expect(state.hp).toBeGreaterThanOrEqual(0);
        expect(state.hp).toBeLessThanOrEqual(state.maxHp);
      }
      // After exact 2.0s of 6.8 HP/s welding -> 15.1 + 13.6 = 28.7 exact (no 28.699999999999996!)
      expect(state.hp).toBe(28.7);
    });

    it('normalizes state.hp across armor_break_salvage_surge, tide_clear repair, overheatSelfDamage, and breach damage without phantom residue', () => {
      const state = createSimState(5502, {
        totalTides: 2,
        maxHp: 100,
        enableUpgrades: false,
        turretSpec: {
          ...DEFAULT_TURRET_SPEC,
          damage: 100,
          spreadRad: 0,
          projectileSpeed: 2400,
          heatPerShot: 50,
          coolRate: 0,
          critChance: 0,
        },
        tideProvider: makeStaticTideProvider(
          { ...DEFAULT_ASHER_SPEC, maxHp: 20, speed: 0 },
          { count: 0, intermissionTicks: 0 },
        ),
      });
      state.tide = 4;
      expect(applyUpgradeCard(state, 'tide-armor-salvage-bounty')).toBe(true);
      expect(applyUpgradeCard(state, 'survival-emergency-purge-shield')).toBe(true);

      // 1. Seed classic R19 IEEE-754 noise: 15.099999999999985 + 3 (armor_break_salvage_surge) -> exact 18.1!
      state.hp = 15.099999999999985;
      const shielded = makeTestAsher({
        id: 5510,
        kind: 'slag-carapace',
        archetype: 'armored',
        x: TURRET_X,
        y: 440,
        hp: 300,
        maxHp: 300,
        shield: 40,
        maxShield: 40,
      });
      state.ashers.push(shielded);
      for (let t = 0; t < 15 && shielded.shield > 0; t += 1) {
        stepSim(state, { aimX: TURRET_X, aimY: 440, holdFire: t === 0 });
      }
      expect(state.hp).toBe(18.1);
      expect(isNormalized2dp(state.hp)).toBe(true);

      // 2. Seed R19 IEEE-754 noise before tide_clear repair: 15.099999999999985 + 10 -> exact 25.1!
      state.hp = 15.099999999999985;
      state.ashers.length = 0;
      state.tideState.pendingSpawns.length = 0;
      state.totalTides = 10;
      stepSim(state, { aimX: TURRET_X, aimY: 400, holdFire: false });
      expect(state.hp).toBe(25.1);
      expect(isNormalized2dp(state.hp)).toBe(true);

      // 3. Repeated 0.1 breach hits from 0.3 HP -> 0.2 -> 0.1 -> exact 0 (defeat, no phantom 2.77e-17!)
      const residueState = createSimState(5503, {
        maxHp: 100,
        enableUpgrades: false,
        tideProvider: makeStaticTideProvider(
          { ...DEFAULT_ASHER_SPEC, maxHp: 999, speed: 0 },
          { count: 0 },
        ),
      });
      residueState.hp = 0.3;
      const microSpitter = makeTestAsher({
        id: 5520,
        kind: 'ember-spitter',
        archetype: 'spitter',
        x: TURRET_X,
        y: DEFENSE_LINE_Y - 240,
        stopRange: 240,
        rangedAttackIntervalTicks: 1,
        rangedCooldownTicks: 1,
        contactDamage: 0.1,
      });
      residueState.ashers.push(microSpitter);

      stepSim(residueState, { aimX: TURRET_X, aimY: 200, holdFire: false });
      expect(residueState.hp).toBe(0.2);
      stepSim(residueState, { aimX: TURRET_X, aimY: 200, holdFire: false });
      expect(residueState.hp).toBe(0.1);
      stepSim(residueState, { aimX: TURRET_X, aimY: 200, holdFire: false });
      expect(residueState.hp).toBe(0);
      expect(residueState.phase).toBe('defeat');
    });
  });

  describe('6. Legacy-snapshot hash parity & determinism for new optional fields', () => {
    it('hashes undefined identically to 0 for all new optional tracking fields and remains deterministic across JSON round-trip', () => {
      const stateA = createSimState(5601, {
        totalTides: 3,
        maxHp: 100,
        enableUpgrades: false,
        tideProvider: makeStaticTideProvider(
          { ...DEFAULT_ASHER_SPEC, maxHp: 100, speed: 0 },
          { count: 1, laneX: [TURRET_X] },
        ),
      });
      expect(applyUpgradeCard(stateA, 'survival-emergency-purge-shield')).toBe(true);
      expect(applyUpgradeCard(stateA, 'survival-recoil-bulwark')).toBe(true);

      const legacySnap = structuredClone(stateA) as SimState;
      const explicitZeroSnap = structuredClone(stateA) as SimState;

      // Clear optional fields on legacySnap, set explicit 0 on explicitZeroSnap
      const legacyCm = legacySnap.cardMods as unknown as Record<string, unknown>;
      const zeroCm = explicitZeroSnap.cardMods as unknown as Record<string, unknown>;
      for (const key of [
        'fieldRepairMaxPerTide',
        'fieldRepairUsedInTide',
        'ventBarrierMaxGrantsPerTide',
        'ventBarrierGrantsInTide',
      ]) {
        delete legacyCm[key];
        zeroCm[key] = 0;
      }
      expect(hashSimState(legacySnap)).toBe(hashSimState(explicitZeroSnap));

      // Each new optional field MUST affect hashSimState when mutated to non-zero
      for (const key of [
        'fieldRepairMaxPerTide',
        'fieldRepairUsedInTide',
        'ventBarrierMaxGrantsPerTide',
        'ventBarrierGrantsInTide',
      ]) {
        const probe = structuredClone(explicitZeroSnap) as SimState;
        (probe.cardMods as unknown as Record<string, unknown>)[key] = 7;
        expect(hashSimState(probe), `hashSimState must include cardMods.${key}`).not.toBe(
          hashSimState(explicitZeroSnap),
        );
      }

      // Asher.offspringSpawnTick: undefined === 0 in hashSimState, non-zero diverges
      const asherLegacy = structuredClone(explicitZeroSnap) as SimState;
      const asherZero = structuredClone(explicitZeroSnap) as SimState;
      const asherNonZero = structuredClone(explicitZeroSnap) as SimState;
      const baseAsher = makeTestAsher({ id: 5699, isOffspring: true });
      const zeroAsher = makeTestAsher({ id: 5699, isOffspring: true });
      (zeroAsher as unknown as Record<string, unknown>).offspringSpawnTick = 0;
      const nonZeroAsher = makeTestAsher({ id: 5699, isOffspring: true });
      (nonZeroAsher as unknown as Record<string, unknown>).offspringSpawnTick = 12;
      asherLegacy.ashers.push(baseAsher);
      asherZero.ashers.push(zeroAsher);
      asherNonZero.ashers.push(nonZeroAsher);

      expect(hashSimState(asherLegacy)).toBe(hashSimState(asherZero));
      expect(hashSimState(asherNonZero)).not.toBe(hashSimState(asherZero));

      // Twin deterministic run + JSON round-trip check
      const runTrace = () => {
        const mawOpts = turretDefToCreateSimOptions(TURRET_BY_ID.mawbore);
        const s = createSimState(5602, {
          ...mawOpts,
          totalTides: 2,
          enableUpgrades: false,
          tideProvider: makeStaticTideProvider(
            makeAsherSpecFromDef(ASHLING_BY_ID['fissure-husk']!, 1),
            { count: 2, laneX: [TURRET_X, TURRET_X + 30], spawnIntervalTicks: 15, intermissionTicks: 30 },
          ),
        });
        expect(applyUpgradeCard(s, 'survival-emergency-purge-shield')).toBe(true);
        expect(applyUpgradeCard(s, 'survival-recoil-bulwark')).toBe(true);
        const hashes: string[] = [];
        for (let t = 0; t < 180 && s.phase !== 'victory' && s.phase !== 'defeat'; t += 1) {
          const input: SimInput = { aimX: TURRET_X, aimY: 420, holdFire: t % 50 < 20 };
          stepSim(s, input);
          hashes.push(hashSimState(s));
        }
        return { hashes, state: s };
      };

      const traceA = runTrace();
      const traceB = runTrace();
      expect(traceA.hashes).toEqual(traceB.hashes);
      expect(hashSimState(JSON.parse(JSON.stringify(traceA.state)) as SimState)).toBe(
        hashSimState(traceA.state),
      );
    });
  });

  describe('7. #14 静默自修 (hold_fire_field_repair) opener idle guard (hasFiredInTide || breachedInTide > 0)', () => {
    it('blocks opener AFK healing at tick 0 on long-range turrets (ridgebreaker) and close-range turrets (mawbore) until turret fires or takes hull damage', () => {
      const eff = getCardEffect('survival-recoil-bulwark', 'hold_fire_field_repair');
      const delayTicks = Math.round(eff.holdDelaySec * TICK_RATE);

      // A. Ridgebreaker (optimalRangeMax === range === 980): enemy right in range, 0 shots & 0 hull damage -> MUST heal 0!
      const ridgeOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker);
      const ridgeState = createSimState(5701, {
        ...ridgeOpts,
        enableUpgrades: false,
        tideProvider: makeStaticTideProvider(
          { ...DEFAULT_ASHER_SPEC, maxHp: 5000, speed: 0 },
          { count: 0 },
        ),
      });
      expect(applyUpgradeCard(ridgeState, 'survival-recoil-bulwark')).toBe(true);
      ridgeState.hp = 50;
      ridgeState.ashers.push(
        makeTestAsher({ id: 5710, x: TURRET_X, y: 400, hp: 5000, maxHp: 5000 }),
      );

      for (let t = 0; t < delayTicks + TICK_RATE * 2; t += 1) {
        stepSim(ridgeState, { aimX: TURRET_X, aimY: 400, holdFire: false });
      }
      expect(ridgeState.turret.shotsFired).toBe(0);
      expect(ridgeState.tideState.breachedInTide).toBe(0);
      expect(ridgeState.cardMods.fieldRepairHoldTicks).toBe(0);
      expect(ridgeState.hp).toBe(50);

      // Taking hull damage (breachedInTide > 0) WITHOUT firing unlocks field repair!
      const spitter = makeTestAsher({
        id: 5711,
        kind: 'ember-spitter',
        archetype: 'spitter',
        x: 105,
        y: DEFENSE_LINE_Y - 260,
        stopRange: 260,
        rangedAttackIntervalTicks: 600,
        rangedCooldownTicks: 1,
        contactDamage: 5,
        hp: 5000,
        maxHp: 5000,
      });
      ridgeState.ashers.push(spitter);
      stepSim(ridgeState, { aimX: TURRET_X, aimY: 400, holdFire: false }); // takes 5 hull dmg -> hp = 45, breachedInTide = 1
      expect(ridgeState.hp).toBe(45);
      expect(ridgeState.tideState.breachedInTide).toBe(1);
      expect(ridgeState.turret.shotsFired).toBe(0);
      ridgeState.cardMods.fieldRepairHoldTicks = 0;

      for (let t = 0; t < delayTicks + TICK_RATE; t += 1) {
        stepSim(ridgeState, { aimX: TURRET_X, aimY: 400, holdFire: false });
      }
      expect(ridgeState.hp).toBe(51.8); // 45 + 6.8 exact!

      // B. Mawbore even inside optimalRangeMax (dist = 200 <= 220): 0 shots & 0 hull damage -> MUST heal 0 until fired!
      const mawOpts = turretDefToCreateSimOptions(TURRET_BY_ID.mawbore);
      const mawState = createSimState(5702, {
        ...mawOpts,
        enableUpgrades: false,
        tideProvider: makeStaticTideProvider(
          { ...DEFAULT_ASHER_SPEC, maxHp: 5000, speed: 0 },
          { count: 0 },
        ),
      });
      expect(applyUpgradeCard(mawState, 'survival-recoil-bulwark')).toBe(true);
      mawState.hp = 60;
      mawState.ashers.push(
        makeTestAsher({ id: 5720, x: TURRET_X, y: TURRET_Y - 200, hp: 5000, maxHp: 5000 }),
      );

      for (let t = 0; t < delayTicks + TICK_RATE * 2; t += 1) {
        stepSim(mawState, { aimX: TURRET_X, aimY: 600, holdFire: false });
      }
      expect(mawState.cardMods.fieldRepairHoldTicks).toBe(0);
      expect(mawState.hp).toBe(60);

      // Firing 1 off-lane shot sets hasFiredInTide = true -> holding fire heals +6.8 HP in 1.0s!
      stepSim(mawState, { aimX: 60, aimY: 700, holdFire: true });
      expect(mawState.tideState.hasFiredInTide).toBe(true);
      for (let t = 0; t < delayTicks + TICK_RATE; t += 1) {
        stepSim(mawState, { aimX: TURRET_X, aimY: 600, holdFire: false });
      }
      expect(mawState.hp).toBe(66.8);
    });
  });

  describe('8. #02 杀烬急冷 (kill_heat_vent) no overheat double-deduction', () => {
    it('applies ONLY overheatLockCutSec (0.15s) per kill while overheated without also subtracting rawKillRefund (3.0 heat)', () => {
      const ventEff = getCardEffect('chassis-kill-vent', 'kill_heat_vent');
      const mawOpts = turretDefToCreateSimOptions(TURRET_BY_ID.mawbore);

      // A. Base overheat lock on mawbore (overheatCoolRate = 6.70/s): 1 kill shaves EXACT 0.15s (~1.005 heat), NOT 0.60s (~4.005 heat)!
      const state = createSimState(5801, {
        ...mawOpts,
        enableUpgrades: false,
        tideProvider: makeStaticTideProvider(
          { ...DEFAULT_ASHER_SPEC, maxHp: 5000, speed: 0 },
          { count: 0 },
        ),
      });
      expect(applyUpgradeCard(state, 'chassis-kill-vent')).toBe(true);
      const ohCoolRate = state.turret.spec.overheatCoolRate; // ~6.70
      const baseCoolSec = (state.turret.spec.maxHeat * (1 - state.turret.spec.overheatUnlockRatio)) / ohCoolRate;

      state.ashers.push(
        makeTestAsher({ id: 5810, x: TURRET_X, y: 740, hp: 10, maxHp: 10 }),
        makeTestAsher({ id: 5811, x: 105, y: 300, hp: 5000, maxHp: 5000 }),
      );
      state.projectiles.push({
        id: state.nextEntityId++,
        weaponId: state.turret.spec.id,
        x: TURRET_X,
        y: 770,
        prevX: TURRET_X,
        prevY: 770,
        vx: 0,
        vy: -3600,
        radius: 5,
        damage: 100,
        baseDamage: 100,
        isCrit: false,
        pierceLeft: 0,
        piercedCount: 0,
        bouncesLeft: 0,
        bouncedCount: 0,
        hitIds: [],
        lifeTicks: 0,
      });

      state.turret.overheated = true;
      state.turret.heat = 100;
      state.turret.overheatExtraLockTicks = 0;
      state.turret.overheatCycleInitialLockSec = baseCoolSec;
      state.turret.overheatCycleLockCutUsedSec = 0;

      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      expect(state.kills).toBe(1);
      expect(state.turret.overheated).toBe(true);
      // Lock cut MUST be exact 0.15s (NOT 0.15 + 3.0/6.70 = 0.60s!)
      expect(state.turret.overheatCycleLockCutUsedSec).toBeCloseTo(ventEff.overheatLockCutSec, 4);
      const expectedHeatAfterOneTick = 100 - ohCoolRate / TICK_RATE - ohCoolRate * ventEff.overheatLockCutSec;
      expect(state.turret.heat).toBeCloseTo(expectedHeatAfterOneTick, 3);

      // B. Overheat with extraLockTicks > 0: 1 kill shaves ONLY cutTicks off extraLockTicks and leaves heat untouched at 100!
      const extraState = createSimState(5802, {
        ...mawOpts,
        enableUpgrades: false,
        tideProvider: makeStaticTideProvider(
          { ...DEFAULT_ASHER_SPEC, maxHp: 5000, speed: 0 },
          { count: 0 },
        ),
      });
      expect(applyUpgradeCard(extraState, 'chassis-kill-vent')).toBe(true);
      expect(applyUpgradeCard(extraState, 'chassis-overheat-blast')).toBe(true);
      extraState.ashers.push(
        makeTestAsher({ id: 5820, x: TURRET_X, y: 740, hp: 10, maxHp: 10 }),
        makeTestAsher({ id: 5821, x: 105, y: 300, hp: 5000, maxHp: 5000 }),
      );
      extraState.projectiles.push({
        id: extraState.nextEntityId++,
        weaponId: extraState.turret.spec.id,
        x: TURRET_X,
        y: 770,
        prevX: TURRET_X,
        prevY: 770,
        vx: 0,
        vy: -3600,
        radius: 5,
        damage: 100,
        baseDamage: 100,
        isCrit: false,
        pierceLeft: 0,
        piercedCount: 0,
        bouncesLeft: 0,
        bouncedCount: 0,
        hitIds: [],
        lifeTicks: 0,
      });

      const initialExtra = 50;
      extraState.turret.overheated = true;
      extraState.turret.heat = 100;
      extraState.turret.overheatExtraLockTicks = initialExtra;
      extraState.turret.overheatCycleInitialLockSec = baseCoolSec + initialExtra / TICK_RATE;
      extraState.turret.overheatCycleLockCutUsedSec = 0;

      stepSim(extraState, { aimX: TURRET_X, aimY: 200, holdFire: false });
      expect(extraState.kills).toBe(1);
      const expectedCutTicks = Math.round(ventEff.overheatLockCutSec * TICK_RATE); // 9
      // 1 passive tick decrement + 9 cut ticks = 40 remaining
      expect(extraState.turret.overheatExtraLockTicks).toBe(initialExtra - 1 - expectedCutTicks);
      // Heat MUST remain 100 (NO extra 3.0 rawKillRefund deduction while overheated!)
      expect(extraState.turret.heat).toBe(100);
      expect(extraState.turret.overheatCycleLockCutUsedSec).toBeCloseTo(
        expectedCutTicks / TICK_RATE,
        4,
      );
    });
  });
});
