import { describe, expect, it } from 'vitest';
import { EXPANSION_ASHLING_BY_ID } from '../src/data/ashlingsExpansion.ts';
import { CARD_BY_ID } from '../src/data/cards.ts';
import {
  ALL_UPGRADE_CARDS,
  BATCH3A_CARD_BY_ID,
  BATCH3B_CARD_BY_ID,
  BATCH4A1_CARD_BY_ID,
  BATCH4A1_EXPANSION_CARDS,
  BATCH4B1_EXPANSION_CARDS,
  BATCH4B2_EXPANSION_CARDS,
  EXPANSION_CARD_BY_ID,
} from '../src/data/cardsExpansion.ts';
import { ASHLING_BY_ID } from '../src/data/enemies.ts';
import { FIELD_TUNINGS } from '../src/data/tunings.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import {
  ARMOR_MITIGATION_SCALE,
  DEFAULT_ASHER_SPEC,
  DEFENSE_LINE_Y,
  FIXED_DT,
  THROTTLE_TIERS,
  TICK_RATE,
  TURRET_X,
  applyUpgradeCard,
  createSimState,
  getEffectiveEmberAttachCooldownTicks,
  hashSimState,
  stepSim,
  turretDefToCreateSimOptions,
  type Asher,
  type SimEvent,
  type SimInput,
  type SimState,
  type ThrottleTier,
  type TideConfig,
  type TideProvider,
} from '../src/sim/index.ts';

const FULL_CARD_POOL = [
  ...ALL_UPGRADE_CARDS,
  ...BATCH4A1_EXPANSION_CARDS,
  ...BATCH4B1_EXPANSION_CARDS,
  ...BATCH4B2_EXPANSION_CARDS,
];

const IDLE_INPUT: SimInput = { aimX: TURRET_X, aimY: 360, holdFire: false };

function readEmberDetonatorEffect() {
  const eff = EXPANSION_CARD_BY_ID['ballistics-ember-detonator']?.ruleHook.effects.find(
    (e) => e.kind === 'ember_detonator_charges',
  );
  if (!eff || eff.kind !== 'ember_detonator_charges') {
    throw new Error('Missing ember_detonator_charges effect');
  }
  return eff;
}

function readKilnDraftEffect() {
  const eff = BATCH4A1_CARD_BY_ID['tide-kiln-draft-bellows']?.ruleHook.effects.find(
    (e) => e.kind === 'kiln_draft_bellows_tide',
  );
  if (!eff || eff.kind !== 'kiln_draft_bellows_tide') {
    throw new Error('Missing kiln_draft_bellows_tide effect');
  }
  return eff;
}

function readCryoInversionEffect() {
  const eff = BATCH3A_CARD_BY_ID['chassis-cryo-inversion-core']?.ruleHook.effects.find(
    (e) => e.kind === 'cryo_inversion_redline',
  );
  if (!eff || eff.kind !== 'cryo_inversion_redline') {
    throw new Error('Missing cryo_inversion_redline effect');
  }
  return eff;
}

function readBulkheadEffect() {
  const eff = BATCH3B_CARD_BY_ID['survival-emergency-bulkhead']?.ruleHook.effects.find(
    (e) => e.kind === 'emergency_bulkhead_last_stand',
  );
  if (!eff || eff.kind !== 'emergency_bulkhead_last_stand') {
    throw new Error('Missing emergency_bulkhead_last_stand effect');
  }
  return eff;
}

function readShredResonanceEffect() {
  const eff = BATCH3B_CARD_BY_ID['ballistics-shred-resonance']?.ruleHook.effects.find(
    (e) => e.kind === 'shred_resonance_arc',
  );
  if (!eff || eff.kind !== 'shred_resonance_arc') {
    throw new Error('Missing shred_resonance_arc effect');
  }
  return eff;
}

function readCounterSalvoEffect() {
  const eff = CARD_BY_ID['survival-reactive-counterbarrage']?.ruleHook.effects.find(
    (e) => e.kind === 'hit_triggered_counter_salvo',
  );
  if (!eff || eff.kind !== 'hit_triggered_counter_salvo') {
    throw new Error('Missing hit_triggered_counter_salvo effect');
  }
  return eff;
}

function readCorpseShrapnelEffect() {
  const eff = CARD_BY_ID['ballistics-shrapnel-deathburst']?.ruleHook.effects.find(
    (e) => e.kind === 'corpse_shrapnel_burst',
  );
  if (!eff || eff.kind !== 'corpse_shrapnel_burst') {
    throw new Error('Missing corpse_shrapnel_burst effect');
  }
  return eff;
}

function readFeedServoBonusPerStack(): number {
  const tuning = FIELD_TUNINGS.find((t) => t.effect.kind === 'fire_cadence');
  if (!tuning || tuning.effect.kind !== 'fire_cadence') {
    throw new Error('Missing fire_cadence field tuning');
  }
  return tuning.effect.fireRateBonusRatio;
}

function makeStaticTideProvider(tideConfig: TideConfig): TideProvider {
  return (tide) => ({ ...tideConfig, tide });
}

function makeDormantTideConfig(): TideConfig {
  return {
    tide: 1,
    name: 'Core Slice AW R84 Verification Tide',
    isBossTide: false,
    intermissionTicks: 0,
    groups: [
      {
        startDelayTicks: 99_999,
        count: 1,
        spawnIntervalTicks: 60,
        spec: {
          ...DEFAULT_ASHER_SPEC,
          maxHp: 40,
          armor: 0,
          speed: 30,
          radius: 12,
          contactDamage: 8,
          reward: 5,
        },
      },
    ],
  };
}

function createCombatState(
  seed: number,
  turretId: keyof typeof TURRET_BY_ID,
  startTide = 6,
): SimState {
  const state = createSimState(seed, {
    ...turretDefToCreateSimOptions(TURRET_BY_ID[turretId]),
    startTide,
    enableUpgrades: false,
    upgradeCards: FULL_CARD_POOL,
    tideProvider: makeStaticTideProvider(makeDormantTideConfig()),
  });
  state.phase = 'combat';
  return state;
}

function injectAsher(state: SimState, overrides: Partial<Asher> = {}): Asher {
  const id = state.nextEntityId;
  state.nextEntityId += 1;
  const maxHp = overrides.maxHp ?? overrides.hp ?? 5000;
  const maxShield = overrides.maxShield ?? overrides.shield ?? 0;
  const asher: Asher = {
    id,
    kind: overrides.kind ?? 'ash-crawler',
    name: overrides.name ?? '灰爬者',
    archetype: overrides.archetype ?? 'crawler',
    x: overrides.x ?? TURRET_X,
    y: overrides.y ?? 420,
    vx: overrides.vx ?? 0,
    vy: overrides.vy ?? 0,
    radius: overrides.radius ?? 14,
    hp: overrides.hp ?? maxHp,
    maxHp,
    shield: overrides.shield ?? maxShield,
    maxShield,
    armor: overrides.armor ?? 0,
    hardness: overrides.hardness ?? 0,
    speed: overrides.speed ?? 0,
    contactDamage: overrides.contactDamage ?? 10,
    reward: overrides.reward ?? 10,
    isBoss: overrides.isBoss ?? false,
    formIndex: overrides.formIndex ?? 0,
    hitFlashMs: overrides.hitFlashMs ?? 0,
    ...overrides,
  };
  state.ashers.push(asher);
  return asher;
}

function expectedDotEffDps(
  dps: number,
  shred: number,
  armor: number,
  shield: number,
  shieldDr: number,
  shredResReduction = 0,
): number {
  const effArmor = armor * (1 - shred);
  const afterArmor = dps * (ARMOR_MITIGATION_SCALE / (ARMOR_MITIGATION_SCALE + effArmor));
  if (shield > 0) {
    const debuffedDr = shieldDr * (1 - shredResReduction);
    const effShieldDr = debuffedDr * (1 - shred);
    return afterArmor * (1 - effShieldDr);
  }
  return afterArmor;
}

function countConsecutiveEmberAttachments(
  state: SimState,
  target: Asher,
  shotGoal: number,
  throttleTier: ThrottleTier,
  beforeTick?: (s: SimState) => void,
): { shotsFired: number; totalAttached: number; detonations: number; finalCharges: number } {
  const startShots = state.turret.shotsFired;
  let totalAttached = 0;
  let detonations = 0;
  let prevCharges = target.emberChargeCount ?? 0;

  for (let t = 0; t < 600 && state.turret.shotsFired - startShots < shotGoal; t += 1) {
    beforeTick?.(state);
    const evs = stepSim(state, {
      aimX: target.x,
      aimY: target.y,
      holdFire: true,
      throttleTier,
    });
    const detsThisTick = evs.filter((e) => e.type === 'ember_detonate').length;
    detonations += detsThisTick;
    const curCharges = target.emberChargeCount ?? 0;
    if (detsThisTick > 0) {
      const maxPerTarget = state.expansionMods?.emberMaxChargesPerTarget ?? 4;
      totalAttached += maxPerTarget - prevCharges + curCharges;
    } else if (curCharges > prevCharges) {
      totalAttached += curCharges - prevCharges;
    }
    prevCharges = curCharges;
  }

  return {
    shotsFired: state.turret.shotsFired - startShots,
    totalAttached,
    detonations,
    finalCharges: target.emberChargeCount ?? 0,
  };
}

describe('Core Slice AW — R84-1 [P1]: #36 Ember Detonator effective fire-rate attach cooldown scaling', () => {
  it('1) scales getEffectiveEmberAttachCooldownTicks with T2/T3, tuningFireRateBonus, #03, #26, and #53 while keeping T1 exact, ashrain floored, and slowed states uninflated', () => {
    const emberEff = readEmberDetonatorEffect();
    const cryoEff = readCryoInversionEffect();
    const bulkheadEff = readBulkheadEffect();
    const feedServoPerStack = readFeedServoBonusPerStack();
    const floorSec = emberEff.perTargetAttachCooldownSec;
    const floorTicks = Math.round(floorSec * TICK_RATE);

    // 1A: T1 baseline bit-exact, T2 & T3 scale smoothly downward on slow/mid turrets
    for (const turretId of ['ridgebreaker', 'cinderlob', 'mawbore', 'ashlance'] as const) {
      const state = createCombatState(840101, turretId);
      expect(applyUpgradeCard(state, 'ballistics-ember-detonator', FULL_CARD_POOL)).toBe(true);
      const baseFr = state.turret.spec.fireRate;

      state.turret.throttleTier = 1;
      const t1Expected = Math.round(Math.max(floorSec, 0.9 / baseFr) * TICK_RATE);
      expect(getEffectiveEmberAttachCooldownTicks(state)).toBe(t1Expected);

      state.turret.throttleTier = 2;
      const t2Fr = baseFr * THROTTLE_TIERS[2].fireRateMult;
      const t2Expected = Math.round(Math.max(floorSec, 0.9 / t2Fr) * TICK_RATE);
      expect(getEffectiveEmberAttachCooldownTicks(state)).toBe(t2Expected);
      expect(t2Expected).toBeLessThan(t1Expected);

      state.turret.throttleTier = 3;
      const t3Fr = baseFr * THROTTLE_TIERS[3].fireRateMult;
      const t3Expected = Math.round(Math.max(floorSec, 0.9 / t3Fr) * TICK_RATE);
      expect(getEffectiveEmberAttachCooldownTicks(state)).toBe(t3Expected);
      expect(t3Expected).toBeLessThan(t2Expected);

      // Slowed T0 must NEVER inflate cooldown above T1 baseline
      state.turret.throttleTier = 0;
      expect(getEffectiveEmberAttachCooldownTicks(state)).toBe(t1Expected);
    }

    // 1B: tuningFireRateBonus (feed servo), #03 low-HP overdrive, #26 cryo cold window, #53 bulkhead invuln
    const modState = createCombatState(840102, 'ridgebreaker');
    expect(applyUpgradeCard(modState, 'ballistics-ember-detonator', FULL_CARD_POOL)).toBe(true);
    const baseFr = modState.turret.spec.fireRate;
    const t1Cd = getEffectiveEmberAttachCooldownTicks(modState);

    // Feed servo bonus
    modState.cardMods.tuningFireRateBonus = feedServoPerStack * 15;
    const servoCd = getEffectiveEmberAttachCooldownTicks(modState);
    expect(servoCd).toBe(
      Math.round(Math.max(floorSec, 0.9 / (baseFr * (1 + modState.cardMods.tuningFireRateBonus))) * TICK_RATE),
    );
    expect(servoCd).toBeLessThan(t1Cd);
    modState.cardMods.tuningFireRateBonus = 0;

    // #03 Adrenaline low-HP overdrive
    expect(applyUpgradeCard(modState, 'survival-redline-adrenaline', FULL_CARD_POOL)).toBe(true);
    modState.hp = modState.maxHp * 0.2;
    const adrCd = getEffectiveEmberAttachCooldownTicks(modState);
    expect(adrCd).toBeLessThan(t1Cd);
    expect(adrCd).toBeGreaterThanOrEqual(floorTicks);

    // #53 Emergency Bulkhead invuln fire-rate boost
    const bulkState = createCombatState(840103, 'ridgebreaker');
    expect(applyUpgradeCard(bulkState, 'ballistics-ember-detonator', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(bulkState, 'survival-emergency-bulkhead', FULL_CARD_POOL)).toBe(true);
    bulkState.expansionMods!.bulkheadInvulnTicksLeft = Math.round(bulkheadEff.invulnDurationSec * TICK_RATE);
    const bulkExpected = Math.round(
      Math.max(floorSec, 0.9 / (bulkState.turret.spec.fireRate * bulkheadEff.fireRateBoostMultiplier)) *
        TICK_RATE,
    );
    expect(getEffectiveEmberAttachCooldownTicks(bulkState)).toBe(bulkExpected);
    expect(bulkExpected).toBeLessThan(t1Cd);

    // #26 Cryo Inversion cold-zone fire-rate boost at T2
    const cryoState = createCombatState(840104, 'ridgebreaker');
    expect(applyUpgradeCard(cryoState, 'ballistics-ember-detonator', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(cryoState, 'chassis-cryo-inversion-core', FULL_CARD_POOL)).toBe(true);
    cryoState.turret.throttleTier = 2;
    cryoState.turret.heat =
      cryoState.turret.spec.maxHeat * ((cryoEff.lowRedlineMinRatio + cryoEff.lowRedlineMaxRatio) * 0.5);
    const cryoT2Expected = Math.round(
      Math.max(
        floorSec,
        0.9 /
          (cryoState.turret.spec.fireRate *
            THROTTLE_TIERS[2].fireRateMult *
            cryoEff.coldFireRateMultiplier),
      ) * TICK_RATE,
    );
    expect(getEffectiveEmberAttachCooldownTicks(cryoState)).toBe(cryoT2Expected);

    // #08 slowed state must NOT inflate attach cooldown above base fire rate (valid on mawbore)
    const slow08State = createCombatState(840105, 'mawbore');
    expect(applyUpgradeCard(slow08State, 'ballistics-ember-detonator', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(slow08State, 'chassis-charge-capacitor', FULL_CARD_POOL)).toBe(true);
    const post08BaseFr = slow08State.turret.spec.fireRate;
    const expected08T1 = Math.round(Math.max(floorSec, 0.9 / post08BaseFr) * TICK_RATE);
    slow08State.turret.throttleTier = 0;
    expect(getEffectiveEmberAttachCooldownTicks(slow08State)).toBe(expected08T1);

    // Fast turret ashrain respects floorSec (0.25s = 15t) under stacked fire-rate boosts
    const rainState = createCombatState(840106, 'ashrain');
    expect(applyUpgradeCard(rainState, 'ballistics-ember-detonator', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(rainState, 'survival-redline-adrenaline', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(rainState, 'survival-emergency-bulkhead', FULL_CARD_POOL)).toBe(true);
    rainState.turret.throttleTier = 3;
    rainState.hp = 1;
    rainState.cardMods.tuningFireRateBonus = feedServoPerStack * 20;
    rainState.expansionMods!.bulkheadInvulnTicksLeft = 60;
    expect(getEffectiveEmberAttachCooldownTicks(rainState)).toBe(floorTicks);
  });

  it('2) attaches 3/3 and 6/6 consecutive shots cleanly across T2, T3, feed servo, #03, #26, and #53 while honoring floorSec on ashrain', () => {
    const emberEff = readEmberDetonatorEffect();
    const cryoEff = readCryoInversionEffect();
    const bulkheadEff = readBulkheadEffect();
    const feedServoPerStack = readFeedServoBonusPerStack();
    const floorTicks = Math.round(emberEff.perTargetAttachCooldownSec * TICK_RATE);

    const makeInstantHitSetup = (seed: number, turretId: keyof typeof TURRET_BY_ID) => {
      const state = createCombatState(seed, turretId);
      expect(applyUpgradeCard(state, 'ballistics-ember-detonator', FULL_CARD_POOL)).toBe(true);
      state.turret.spec = {
        ...state.turret.spec,
        damage: 10,
        critChance: 0,
        spreadRad: 0,
        heatSpreadRad: 0,
        heatPerShot: 0,
        projectileSpeed: 60_000,
        knockback: 0,
      };
      const target = injectAsher(state, {
        x: TURRET_X,
        y: 420,
        hp: 20_000,
        maxHp: 20_000,
        speed: 0,
        vy: 0,
      });
      return { state, target };
    };

    // 2A: ridgebreaker T2 -> 3/3 and 6/6 consecutive shots attach
    {
      const { state, target } = makeInstantHitSetup(840201, 'ridgebreaker');
      const r3 = countConsecutiveEmberAttachments(state, target, 3, 2);
      expect(r3.shotsFired).toBe(3);
      expect(r3.totalAttached).toBe(3);
      expect(r3.finalCharges).toBe(3);

      const { state: s6, target: t6 } = makeInstantHitSetup(840202, 'ridgebreaker');
      const r6 = countConsecutiveEmberAttachments(s6, t6, 6, 2);
      expect(r6.shotsFired).toBe(6);
      expect(r6.totalAttached).toBe(6);
      expect(r6.detonations).toBe(1);
    }

    // 2B: ridgebreaker T3 -> 3/3 and 6/6 consecutive shots attach
    {
      const { state, target } = makeInstantHitSetup(840203, 'ridgebreaker');
      const r3 = countConsecutiveEmberAttachments(state, target, 3, 3);
      expect(r3.shotsFired).toBe(3);
      expect(r3.totalAttached).toBe(3);

      const { state: s6, target: t6 } = makeInstantHitSetup(840204, 'ridgebreaker');
      const r6 = countConsecutiveEmberAttachments(s6, t6, 6, 3);
      expect(r6.shotsFired).toBe(6);
      expect(r6.totalAttached).toBe(6);
      expect(r6.detonations).toBe(1);
    }

    // 2C: ashlance T2 + feed servo AND ashlance T3 bare AND ridgebreaker T3 + feed servo -> 3/3 and 6/6 attach
    {
      const { state, target } = makeInstantHitSetup(840205, 'ashlance');
      state.cardMods.tuningFireRateBonus = feedServoPerStack * 10;
      const r3 = countConsecutiveEmberAttachments(state, target, 3, 2);
      expect(r3.shotsFired).toBe(3);
      expect(r3.totalAttached).toBe(3);

      const { state: s6, target: t6 } = makeInstantHitSetup(840206, 'ashlance');
      s6.cardMods.tuningFireRateBonus = feedServoPerStack * 10;
      const r6 = countConsecutiveEmberAttachments(s6, t6, 6, 2);
      expect(r6.shotsFired).toBe(6);
      expect(r6.totalAttached).toBe(6);
      expect(r6.detonations).toBe(1);

      const { state: s6t3, target: t6t3 } = makeInstantHitSetup(840211, 'ashlance');
      const r6t3 = countConsecutiveEmberAttachments(s6t3, t6t3, 6, 3);
      expect(r6t3.shotsFired).toBe(6);
      expect(r6t3.totalAttached).toBe(6);
      expect(r6t3.detonations).toBe(1);

      const { state: rbServo, target: rbServoT } = makeInstantHitSetup(840212, 'ridgebreaker');
      rbServo.cardMods.tuningFireRateBonus = feedServoPerStack * 10;
      const r6rb = countConsecutiveEmberAttachments(rbServo, rbServoT, 6, 3);
      expect(r6rb.shotsFired).toBe(6);
      expect(r6rb.totalAttached).toBe(6);
      expect(r6rb.detonations).toBe(1);
    }

    // 2D: ridgebreaker + #03 Adrenaline overdrive at low HP -> 3/3 and 6/6 attach
    {
      const { state: s6, target: t6 } = makeInstantHitSetup(840207, 'ridgebreaker');
      expect(applyUpgradeCard(s6, 'survival-redline-adrenaline', FULL_CARD_POOL)).toBe(true);
      s6.hp = s6.maxHp * 0.25;
      const r6 = countConsecutiveEmberAttachments(s6, t6, 6, 1);
      expect(r6.shotsFired).toBe(6);
      expect(r6.totalAttached).toBe(6);
      expect(r6.detonations).toBe(1);
    }

    // 2E: ridgebreaker + #26 Cryo Inversion cold redline + T2 -> 3/3 and 6/6 attach
    {
      const { state: s6, target: t6 } = makeInstantHitSetup(840208, 'ridgebreaker');
      expect(applyUpgradeCard(s6, 'chassis-cryo-inversion-core', FULL_CARD_POOL)).toBe(true);
      const midColdHeat =
        s6.turret.spec.maxHeat * ((cryoEff.lowRedlineMinRatio + cryoEff.lowRedlineMaxRatio) * 0.5);
      const r6 = countConsecutiveEmberAttachments(s6, t6, 6, 2, (st) => {
        st.turret.heat = midColdHeat;
      });
      expect(r6.shotsFired).toBe(6);
      expect(r6.totalAttached).toBe(6);
      expect(r6.detonations).toBe(1);
    }

    // 2F: ridgebreaker + #53 Emergency Bulkhead invuln overdrive -> 3/3 and 6/6 attach
    {
      const { state: s6, target: t6 } = makeInstantHitSetup(840209, 'ridgebreaker');
      expect(applyUpgradeCard(s6, 'survival-emergency-bulkhead', FULL_CARD_POOL)).toBe(true);
      const invulnTicks = Math.round(bulkheadEff.invulnDurationSec * TICK_RATE);
      s6.expansionMods!.bulkheadInvulnTicksLeft = invulnTicks;
      const r6 = countConsecutiveEmberAttachments(s6, t6, 6, 1, (st) => {
        if ((st.expansionMods!.bulkheadInvulnTicksLeft ?? 0) < 20) {
          st.expansionMods!.bulkheadInvulnTicksLeft = invulnTicks;
        }
      });
      expect(r6.shotsFired).toBe(6);
      expect(r6.totalAttached).toBe(6);
      expect(r6.detonations).toBe(1);
    }

    // 2G: fast turret ashrain at T3 respects floorSec (0.25s = 15t) — consecutive shots < floorTicks apart do NOT bypass floor
    {
      const { state, target } = makeInstantHitSetup(840210, 'ashrain');
      const r6 = countConsecutiveEmberAttachments(state, target, 6, 3);
      expect(r6.shotsFired).toBe(6);
      // 6 shots at 8.9 * 1.35 = 12.015/s take ~25 ticks -> at most 2 attaches with 15t floor, strictly < 6
      expect(getEffectiveEmberAttachCooldownTicks(state)).toBe(floorTicks);
      expect(r6.totalAttached).toBeLessThan(6);
      expect(r6.totalAttached).toBeGreaterThanOrEqual(2);
    }
  });
});

describe('Core Slice AW — R84-2 [P1] + R162-2.1/2.2 [P2]: Coupled (dps, armorShred) Effective-DPS DoT Selection & Contagion Integrity', () => {
  it('1) preserves high-shred BurnZone effective DPS vs lower-shred #27 scorch on slag-aegis & slag-carapace, switches on shield break, and resists mid-tick shield-break double-tick', () => {
    const kilnEff = readKilnDraftEffect();
    const shredResEff = readShredResonanceEffect();
    const slagAegis = EXPANSION_ASHLING_BY_ID['slag-aegis']!;
    const slagCarapace = ASHLING_BY_ID['slag-carapace']!;
    const aegisDr = slagAegis.shieldDamageReduction ?? 0;
    const carapaceDr = slagCarapace.shieldDamageReduction ?? 0;
    expect(aegisDr).toBeGreaterThan(0);
    expect(carapaceDr).toBeGreaterThan(0);

    // Construct coupled source pair: high-shred BurnZone with raw DPS < kilnEff.burnDps
    // whose post-mitigation effective DPS on slag-aegis & slag-carapace strictly beats #27 scorch.
    const highShredZoneDps = Number((kilnEff.burnDps * 0.8845).toFixed(2));
    const highShred = 0.96;
    const zoneEffAegis = expectedDotEffDps(highShredZoneDps, highShred, 0, slagAegis.shield, aegisDr);
    const scorchEffAegis = expectedDotEffDps(
      kilnEff.burnDps,
      kilnEff.burnArmorShred,
      0,
      slagAegis.shield,
      aegisDr,
    );
    expect(zoneEffAegis).toBeGreaterThan(scorchEffAegis + 5);

    const zoneEffCarapace = expectedDotEffDps(
      highShredZoneDps,
      highShred,
      0,
      slagCarapace.shield,
      carapaceDr,
    );
    const scorchEffCarapace = expectedDotEffDps(
      kilnEff.burnDps,
      kilnEff.burnArmorShred,
      0,
      slagCarapace.shield,
      carapaceDr,
    );
    expect(zoneEffCarapace).toBeGreaterThan(scorchEffCarapace + 4);

    // 1A: Overlap on slag-aegis, slag-carapace, and unshielded ash-crawler simultaneously
    const state = createCombatState(840301, 'cinderlob');
    expect(applyUpgradeCard(state, 'tide-kiln-draft-bellows', FULL_CARD_POOL)).toBe(true);
    const kilnTicks = Math.round(kilnEff.burnDurationSec * TICK_RATE);

    const aegisMob = injectAsher(state, {
      kind: slagAegis.id,
      name: slagAegis.name,
      x: 150,
      y: 420,
      hp: 4000,
      maxHp: 4000,
      shield: slagAegis.shield,
      maxShield: slagAegis.shield,
      shieldDamageReduction: aegisDr,
      armor: 0,
      scorchBurnTicksLeft: kilnTicks,
      scorchBurnDps: kilnEff.burnDps,
      scorchBurnArmorShred: kilnEff.burnArmorShred,
    });
    const carapaceMob = injectAsher(state, {
      kind: slagCarapace.id,
      name: slagCarapace.name,
      x: 270,
      y: 420,
      hp: 4000,
      maxHp: 4000,
      shield: slagCarapace.shield,
      maxShield: slagCarapace.shield,
      shieldDamageReduction: carapaceDr,
      armor: 0,
      scorchBurnTicksLeft: kilnTicks,
      scorchBurnDps: kilnEff.burnDps,
      scorchBurnArmorShred: kilnEff.burnArmorShred,
    });
    const unshieldedMob = injectAsher(state, {
      x: 390,
      y: 420,
      hp: 4000,
      maxHp: 4000,
      shield: 0,
      maxShield: 0,
      armor: 0,
      scorchBurnTicksLeft: kilnTicks,
      scorchBurnDps: kilnEff.burnDps,
      scorchBurnArmorShred: kilnEff.burnArmorShred,
    });
    state.burnZones.push(
      {
        id: state.nextEntityId++,
        x: aegisMob.x,
        y: aegisMob.y,
        radius: 40,
        dps: highShredZoneDps,
        armorShred: highShred,
        remainingTicks: 120,
        maxTicks: 120,
        createdAtTick: state.tick,
      },
      {
        id: state.nextEntityId++,
        x: carapaceMob.x,
        y: carapaceMob.y,
        radius: 40,
        dps: highShredZoneDps,
        armorShred: highShred,
        remainingTicks: 120,
        maxTicks: 120,
        createdAtTick: state.tick,
      },
      {
        id: state.nextEntityId++,
        x: unshieldedMob.x,
        y: unshieldedMob.y,
        radius: 40,
        dps: highShredZoneDps,
        armorShred: highShred,
        remainingTicks: 120,
        maxTicks: 120,
        createdAtTick: state.tick,
      },
    );

    const aegisShieldBefore = aegisMob.shield;
    const carapaceShieldBefore = carapaceMob.shield;
    const unshieldedHpBefore = unshieldedMob.hp;
    for (let t = 0; t < 60; t += 1) {
      stepSim(state, IDLE_INPUT);
    }

    // slag-aegis & slag-carapace MUST receive the full high-shred BurnZone effective DPS (NOT downgraded to #27!)
    expect(aegisShieldBefore - aegisMob.shield).toBeCloseTo(zoneEffAegis, 3);
    expect(carapaceShieldBefore - carapaceMob.shield).toBeCloseTo(zoneEffCarapace, 3);
    // Unshielded target MUST receive full #27 scorch DPS (raw DPS wins when unshielded & unarmored)
    expect(unshieldedHpBefore - unshieldedMob.hp).toBeCloseTo(kilnEff.burnDps, 3);

    // 1B: Shield-break transition — once slag-aegis shield becomes 0, #27 seamlessly takes over on the next tick
    aegisMob.shield = 0;
    const hpBeforeUnshieldedTick = aegisMob.hp;
    stepSim(state, IDLE_INPUT);
    expect(hpBeforeUnshieldedTick - aegisMob.hp).toBeCloseTo(kilnEff.burnDps * FIXED_DT, 4);

    // 1C: Mid-tick shield-break immunity — scorchBurn wins while shielded & breaks shield on tick T:
    // stepBurnZones MUST NOT double-tick on the same tick even though BurnZone raw DPS > scorch raw DPS!
    const raceState = createCombatState(840302, 'cinderlob');
    expect(applyUpgradeCard(raceState, 'tide-kiln-draft-bellows', FULL_CARD_POOL)).toBe(true);
    const higherRawZoneDps = kilnEff.burnDps * 1.3;
    const lowShred = 0.1;
    const sliverShield = 0.05;
    const raceMob = injectAsher(raceState, {
      kind: slagAegis.id,
      x: TURRET_X,
      y: 420,
      hp: 4000,
      maxHp: 4000,
      shield: sliverShield,
      maxShield: slagAegis.shield,
      shieldDamageReduction: aegisDr,
      armor: 0,
      scorchBurnTicksLeft: 60,
      scorchBurnDps: highShredZoneDps,
      scorchBurnArmorShred: highShred,
    });
    raceState.burnZones.push({
      id: raceState.nextEntityId++,
      x: raceMob.x,
      y: raceMob.y,
      radius: 40,
      dps: higherRawZoneDps,
      armorShred: lowShred,
      remainingTicks: 60,
      maxTicks: 60,
      createdAtTick: raceState.tick,
    });

    // While shielded: scorch (37.15 @ 0.96 -> 35.99/s) beats zone (54.6 @ 0.10 -> 16.27/s)
    // On tick 1: scorch breaks 0.05 shield and spills exact remainder to HP; BurnZone MUST skip this tick!
    const effShieldDrScorch = aegisDr * (1 - highShred);
    const singleTickRaw = highShredZoneDps * FIXED_DT;
    const shieldIncoming = singleTickRaw * (1 - effShieldDrScorch);
    const expectedOverflowHp = singleTickRaw * (1 - sliverShield / shieldIncoming);
    stepSim(raceState, IDLE_INPUT);
    expect(raceMob.shield).toBe(0);
    expect(4000 - raceMob.hp).toBeCloseTo(expectedOverflowHp, 5);

    // 1D: shredResonance debuff parity — debuffed shield DR matches applyDamageToAsher when choosing winner
    const resState = createCombatState(840303, 'cinderlob');
    expect(applyUpgradeCard(resState, 'tide-kiln-draft-bellows', FULL_CARD_POOL)).toBe(true);
    const shredResRed = shredResEff.shieldMitigationReduction;
    const resMob = injectAsher(resState, {
      kind: slagAegis.id,
      x: TURRET_X,
      y: 420,
      hp: 4000,
      maxHp: 4000,
      shield: slagAegis.shield,
      maxShield: slagAegis.shield,
      shieldDamageReduction: aegisDr,
      armor: 0,
      shredResonanceTicksLeft: 120,
      shredResonanceReduction: shredResRed,
      scorchBurnTicksLeft: 120,
      scorchBurnDps: kilnEff.burnDps,
      scorchBurnArmorShred: kilnEff.burnArmorShred,
    });
    resState.burnZones.push({
      id: resState.nextEntityId++,
      x: resMob.x,
      y: resMob.y,
      radius: 40,
      dps: highShredZoneDps,
      armorShred: highShred,
      remainingTicks: 120,
      maxTicks: 120,
      createdAtTick: resState.tick,
    });
    const expectedResZone = expectedDotEffDps(
      highShredZoneDps,
      highShred,
      0,
      slagAegis.shield,
      aegisDr,
      shredResRed,
    );
    const expectedResScorch = expectedDotEffDps(
      kilnEff.burnDps,
      kilnEff.burnArmorShred,
      0,
      slagAegis.shield,
      aegisDr,
      shredResRed,
    );
    const shieldBeforeRes = resMob.shield;
    for (let t = 0; t < 30; t += 1) {
      stepSim(resState, IDLE_INPUT);
    }
    expect(shieldBeforeRes - resMob.shield).toBeCloseTo(
      Math.max(expectedResZone, expectedResScorch) * 30 * FIXED_DT,
      3,
    );
  });

  it('2) selects coupled (dps, armorShred) winner across two overlapping BurnZones without downgrading or mixing', () => {
    const kilnEff = readKilnDraftEffect();
    const slagAegis = EXPANSION_ASHLING_BY_ID['slag-aegis']!;
    const aegisDr = slagAegis.shieldDamageReduction ?? 0;
    const highShredDps = Number((kilnEff.burnDps * 0.8845).toFixed(2));
    const highShred = 0.96;

    const state = createCombatState(840304, 'cinderlob');
    const aegisMob = injectAsher(state, {
      kind: slagAegis.id,
      x: TURRET_X - 60,
      y: 420,
      hp: 4000,
      maxHp: 4000,
      shield: slagAegis.shield,
      maxShield: slagAegis.shield,
      shieldDamageReduction: aegisDr,
      armor: 0,
    });
    const bareMob = injectAsher(state, {
      x: TURRET_X + 60,
      y: 420,
      hp: 4000,
      maxHp: 4000,
      shield: 0,
      maxShield: 0,
      armor: 0,
    });
    for (const mob of [aegisMob, bareMob]) {
      state.burnZones.push(
        {
          id: state.nextEntityId++,
          x: mob.x,
          y: mob.y,
          radius: 40,
          dps: highShredDps,
          armorShred: highShred,
          remainingTicks: 120,
          maxTicks: 120,
          createdAtTick: state.tick,
        },
        {
          id: state.nextEntityId++,
          x: mob.x,
          y: mob.y,
          radius: 40,
          dps: kilnEff.burnDps,
          armorShred: kilnEff.burnArmorShred,
          remainingTicks: 120,
          maxTicks: 120,
          createdAtTick: state.tick,
        },
      );
    }

    const aegisShieldBefore = aegisMob.shield;
    for (let t = 0; t < 60; t += 1) {
      stepSim(state, IDLE_INPUT);
    }
    const expectedAegis = expectedDotEffDps(
      highShredDps,
      highShred,
      0,
      slagAegis.shield,
      aegisDr,
    );
    expect(aegisShieldBefore - aegisMob.shield).toBeCloseTo(expectedAegis, 3);
    expect(4000 - bareMob.hp).toBeCloseTo(kilnEff.burnDps, 3);
  });

  it('3) #45 Slag Contagion transfers strictly coupled (dps, armorShred) per target (zero Frankenstein max(dps) x max(shred)) and #27 hit never downgrades stronger high-shred burn', () => {
    const kilnEff = readKilnDraftEffect();
    const slagAegis = EXPANSION_ASHLING_BY_ID['slag-aegis']!;
    const aegisDr = slagAegis.shieldDamageReduction ?? 0;
    const highShredZoneDps = Number((kilnEff.burnDps * 0.8845).toFixed(2));
    const highShred = 0.96;

    // 3A: Carrier dies carrying #27 scorch inside high-shred BurnZone -> shielded neighbor gets zone tuple,
    // unshielded neighbor gets #27 tuple; NEITHER gets Frankenstein (kilnEff.burnDps, highShred)!
    const state = createCombatState(840305, 'cinderlob');
    expect(applyUpgradeCard(state, 'tide-kiln-draft-bellows', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(state, 'ballistics-slag-contagion', FULL_CARD_POOL)).toBe(true);
    state.turret.spec = {
      ...state.turret.spec,
      damage: 200,
      critChance: 0,
      spreadRad: 0,
      heatSpreadRad: 0,
      projectileSpeed: 60_000,
      pierce: 0,
      knockback: 0,
    };

    // [R166-1] Match duration (105t) so high-shred BurnZone genuinely beats #27 on slag-aegis in total effective damage.
    const carrier = injectAsher(state, {
      x: TURRET_X,
      y: 420,
      hp: 10,
      maxHp: 100,
      shield: 0,
      armor: 0,
      scorchBurnTicksLeft: 105,
      scorchBurnDps: kilnEff.burnDps,
      scorchBurnArmorShred: kilnEff.burnArmorShred,
    });
    const shieldedNeighbor = injectAsher(state, {
      kind: slagAegis.id,
      x: TURRET_X - 45,
      y: 420,
      hp: 4000,
      maxHp: 4000,
      shield: slagAegis.shield,
      maxShield: slagAegis.shield,
      shieldDamageReduction: aegisDr,
      armor: 0,
    });
    const bareNeighbor = injectAsher(state, {
      x: TURRET_X + 45,
      y: 420,
      hp: 4000,
      maxHp: 4000,
      shield: 0,
      maxShield: 0,
      armor: 0,
    });
    // Zone covers ONLY carrier (radius 20 + 14 = 34 < 45)
    state.burnZones.push({
      id: state.nextEntityId++,
      x: carrier.x,
      y: carrier.y,
      radius: 20,
      dps: highShredZoneDps,
      armorShred: highShred,
      remainingTicks: 105,
      maxTicks: 105,
      createdAtTick: state.tick,
    });

    // Kill carrier via BurnZone/scorch tick (let it die directly or via shot)
    carrier.hp = 0.2;
    const evs = stepSim(state, IDLE_INPUT);
    expect(evs.some((e) => e.type === 'slag_contagion')).toBe(true);

    expect(shieldedNeighbor.scorchBurnDps).toBeCloseTo(highShredZoneDps, 4);
    expect(shieldedNeighbor.scorchBurnArmorShred).toBeCloseTo(highShred, 4);
    expect(shieldedNeighbor.scorchBurnTicksLeft).toBe(105);
    expect(bareNeighbor.scorchBurnDps).toBeCloseTo(kilnEff.burnDps, 4);
    expect(bareNeighbor.scorchBurnArmorShred).toBeCloseTo(kilnEff.burnArmorShred, 4);
    expect(bareNeighbor.scorchBurnTicksLeft).toBe(105);

    // 3A-ii [AW-R1-1 + R166-1]: Coupled duration invariants — loser's ticks NEVER leak onto winner's (dps, shred)
    // Repro 1: carrier has 120t #27 (25.62*120=3074.4) + shorter 90t high-shred BurnZone (35.99*90=3239.1)
    // -> unburned slag-aegis gets coupled (zone.dps, zone.shred, 90t), NEVER grafting 120t!
    const r1State = createCombatState(840308, 'cinderlob');
    expect(applyUpgradeCard(r1State, 'tide-kiln-draft-bellows', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(r1State, 'ballistics-slag-contagion', FULL_CARD_POOL)).toBe(true);
    const r1Carrier = injectAsher(r1State, {
      x: TURRET_X,
      y: 420,
      hp: 0.2,
      maxHp: 100,
      scorchBurnTicksLeft: 120,
      scorchBurnDps: kilnEff.burnDps,
      scorchBurnArmorShred: kilnEff.burnArmorShred,
    });
    const r1Aegis = injectAsher(r1State, {
      kind: slagAegis.id,
      x: TURRET_X + 45,
      y: 420,
      hp: 4000,
      maxHp: 4000,
      shield: slagAegis.shield,
      maxShield: slagAegis.shield,
      shieldDamageReduction: aegisDr,
      armor: 0,
    });
    r1State.burnZones.push({
      id: r1State.nextEntityId++,
      x: r1Carrier.x,
      y: r1Carrier.y,
      radius: 20,
      dps: highShredZoneDps,
      armorShred: highShred,
      remainingTicks: 90,
      maxTicks: 90,
      createdAtTick: r1State.tick,
    });
    stepSim(r1State, IDLE_INPUT);
    expect(r1Carrier.hp).toBeLessThanOrEqual(0);
    expect(r1Aegis.scorchBurnDps).toBeCloseTo(highShredZoneDps, 4);
    expect(r1Aegis.scorchBurnArmorShred).toBeCloseTo(highShred, 4);
    expect(r1Aegis.scorchBurnTicksLeft).toBe(90);

    // Repro 2: carrier has shorter 40t #27 (42*40=1680) + longer 105t lower-DPS BurnZone (14*105=1470)
    // -> unburned crawler gets coupled (42, 0.50, 40t), NEVER grafting 105t!
    const r2State = createCombatState(840309, 'cinderlob');
    expect(applyUpgradeCard(r2State, 'tide-kiln-draft-bellows', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(r2State, 'ballistics-slag-contagion', FULL_CARD_POOL)).toBe(true);
    const r2Carrier = injectAsher(r2State, {
      x: TURRET_X,
      y: 420,
      hp: 0.2,
      maxHp: 100,
      scorchBurnTicksLeft: 40,
      scorchBurnDps: kilnEff.burnDps,
      scorchBurnArmorShred: kilnEff.burnArmorShred,
    });
    const r2Crawler = injectAsher(r2State, {
      x: TURRET_X + 45,
      y: 420,
      hp: 4000,
      maxHp: 4000,
      shield: 0,
      maxShield: 0,
      armor: 0,
    });
    r2State.burnZones.push({
      id: r2State.nextEntityId++,
      x: r2Carrier.x,
      y: r2Carrier.y,
      radius: 20,
      dps: 14,
      armorShred: 0.35,
      remainingTicks: 105,
      maxTicks: 105,
      createdAtTick: r2State.tick,
    });
    stepSim(r2State, IDLE_INPUT);
    expect(r2Carrier.hp).toBeLessThanOrEqual(0);
    expect(r2Crawler.scorchBurnDps).toBeCloseTo(kilnEff.burnDps, 4);
    expect(r2Crawler.scorchBurnArmorShred).toBeCloseTo(kilnEff.burnArmorShred, 4);
    expect(r2Crawler.scorchBurnTicksLeft).toBe(40);

    // Repro 3: carrier ONLY in dying 10t high-shred BurnZone dies next to slag-aegis carrying 180t #27
    // -> MUST NOT graft 180t onto dying 10t BurnZone AND MUST NOT truncate 180t #27 to 10t!
    const r3State = createCombatState(840310, 'cinderlob');
    expect(applyUpgradeCard(r3State, 'tide-kiln-draft-bellows', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(r3State, 'ballistics-slag-contagion', FULL_CARD_POOL)).toBe(true);
    const r3Carrier = injectAsher(r3State, {
      x: TURRET_X,
      y: 420,
      hp: 0.2,
      maxHp: 100,
    });
    const r3Aegis = injectAsher(r3State, {
      kind: slagAegis.id,
      x: TURRET_X + 45,
      y: 420,
      hp: 4000,
      maxHp: 4000,
      shield: slagAegis.shield,
      maxShield: slagAegis.shield,
      shieldDamageReduction: aegisDr,
      armor: 0,
      scorchBurnTicksLeft: 180,
      scorchBurnDps: kilnEff.burnDps,
      scorchBurnArmorShred: kilnEff.burnArmorShred,
    });
    r3State.burnZones.push({
      id: r3State.nextEntityId++,
      x: r3Carrier.x,
      y: r3Carrier.y,
      radius: 20,
      dps: highShredZoneDps,
      armorShred: highShred,
      remainingTicks: 10,
      maxTicks: 10,
      createdAtTick: r3State.tick,
    });
    stepSim(r3State, IDLE_INPUT);
    expect(r3Carrier.hp).toBeLessThanOrEqual(0);
    // Existing 180t #27 total effective damage (25.62 * 180 = 4611.6) >> dying 10t zone (35.99 * 10 = 359.9)
    // so slag-aegis keeps its coupled #27 tuple (179t after tick decay), never grafting 179t onto 37.15@0.96!
    expect(r3Aegis.scorchBurnDps).toBeCloseTo(kilnEff.burnDps, 4);
    expect(r3Aegis.scorchBurnArmorShred).toBeCloseTo(kilnEff.burnArmorShred, 4);
    expect(r3Aegis.scorchBurnTicksLeft).toBe(179);

    // 3B: Existing-burn merge on contagion target NEVER creates Frankenstein (kilnEff.burnDps, highShred)
    // [R164-1] Match duration (180t) so high-shred burn genuinely exceeds #27 in total remaining effective damage.
    const mergeState = createCombatState(840306, 'ridgebreaker');
    expect(applyUpgradeCard(mergeState, 'tide-kiln-draft-bellows', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(mergeState, 'ballistics-slag-contagion', FULL_CARD_POOL)).toBe(true);
    const kilnCarrier = injectAsher(mergeState, {
      x: TURRET_X,
      y: 420,
      hp: 0.2,
      maxHp: 100,
      scorchBurnTicksLeft: 180,
      scorchBurnDps: kilnEff.burnDps,
      scorchBurnArmorShred: kilnEff.burnArmorShred,
    });
    const alreadyHighShredAegis = injectAsher(mergeState, {
      kind: slagAegis.id,
      x: TURRET_X + 40,
      y: 420,
      hp: 4000,
      maxHp: 4000,
      shield: slagAegis.shield,
      maxShield: slagAegis.shield,
      shieldDamageReduction: aegisDr,
      armor: 0,
      scorchBurnTicksLeft: 180,
      scorchBurnDps: highShredZoneDps,
      scorchBurnArmorShred: highShred,
    });
    const mergeEvs = stepSim(mergeState, IDLE_INPUT);
    expect(kilnCarrier.hp).toBeLessThanOrEqual(0);
    expect(mergeEvs.some((e) => e.type === 'slag_contagion')).toBe(true);
    expect(alreadyHighShredAegis.scorchBurnDps).toBeCloseTo(highShredZoneDps, 4);
    expect(alreadyHighShredAegis.scorchBurnArmorShred).toBeCloseTo(highShred, 4);

    // 3C: Direct #27 hit (applyKilnDraftBurnOnHit) on slag-aegis carrying stronger high-shred burn
    // MUST NOT downgrade to #27 OR mix dps/shred; on unshielded mob it cleanly upgrades to coupled #27.
    const hitState = createCombatState(840307, 'ridgebreaker');
    expect(applyUpgradeCard(hitState, 'tide-kiln-draft-bellows', FULL_CARD_POOL)).toBe(true);
    hitState.expansionMods!.kilnDraftCooldownTicks = 0;
    hitState.expansionMods!.kilnDraftActiveTicks = 300;
    hitState.turret.spec = {
      ...hitState.turret.spec,
      damage: 10,
      critChance: 0,
      spreadRad: 0,
      heatSpreadRad: 0,
      projectileSpeed: 60_000,
      pierce: 4,
      knockback: 0,
    };
    const kilnHitTicks = Math.round(kilnEff.burnDurationSec * TICK_RATE);
    const shieldedHitTarget = injectAsher(hitState, {
      kind: slagAegis.id,
      x: TURRET_X,
      y: 440,
      hp: 4000,
      maxHp: 4000,
      shield: slagAegis.shield,
      maxShield: slagAegis.shield,
      shieldDamageReduction: aegisDr,
      armor: 0,
      scorchBurnTicksLeft: kilnHitTicks,
      scorchBurnDps: highShredZoneDps,
      scorchBurnArmorShred: highShred,
    });
    const bareHitTarget = injectAsher(hitState, {
      x: TURRET_X,
      y: 380,
      hp: 4000,
      maxHp: 4000,
      shield: 0,
      maxShield: 0,
      armor: 0,
      scorchBurnTicksLeft: kilnHitTicks,
      scorchBurnDps: highShredZoneDps,
      scorchBurnArmorShred: highShred,
    });
    stepSim(hitState, { aimX: TURRET_X, aimY: 380, holdFire: true, throttleTier: 1 });
    expect(shieldedHitTarget.scorchBurnDps).toBeCloseTo(highShredZoneDps, 4);
    expect(shieldedHitTarget.scorchBurnArmorShred).toBeCloseTo(highShred, 4);
    expect(bareHitTarget.scorchBurnDps).toBeCloseTo(kilnEff.burnDps, 4);
    expect(bareHitTarget.scorchBurnArmorShred).toBeCloseTo(kilnEff.burnArmorShred, 4);
  });

  it('4) [R162-2.1] eliminates 1-ULP Union-AABB vs queryBestActiveBurnZoneAtAsher tangent mismatch (zero 0-damage ticks)', () => {
    const kilnEff = readKilnDraftEffect();
    const zr = 63.65;
    const ar = 14;
    const zx = 100;
    const zy = 420;
    const exactTangentX = zx - (zr + ar); // 22.349999999999994 -> asher.x + ar is 1 ULP < zx - zr

    // Confirm the exact floating-point 1-ULP discrepancy exists in IEEE-754
    expect(exactTangentX + ar).toBeLessThan(zx - zr);
    expect(exactTangentX - zx).toBeGreaterThanOrEqual(-(zr + ar));

    const state = createCombatState(840308, 'cinderlob');
    expect(applyUpgradeCard(state, 'tide-kiln-draft-bellows', FULL_CARD_POOL)).toBe(true);
    const tangentMob = injectAsher(state, {
      x: exactTangentX,
      y: zy,
      radius: ar,
      hp: 4000,
      maxHp: 4000,
      armor: 0,
      shield: 0,
      scorchBurnTicksLeft: 60,
      scorchBurnDps: kilnEff.burnDps,
      scorchBurnArmorShred: kilnEff.burnArmorShred,
    });
    state.burnZones.push({
      id: state.nextEntityId++,
      x: zx,
      y: zy,
      radius: zr,
      dps: kilnEff.burnDps,
      armorShred: kilnEff.burnArmorShred,
      remainingTicks: 60,
      maxTicks: 60,
      createdAtTick: state.tick,
    });

    stepSim(state, IDLE_INPUT);
    const dmgDealt = 4000 - tangentMob.hp;
    expect(dmgDealt).toBeGreaterThan(0);
    expect(dmgDealt).toBeCloseTo(kilnEff.burnDps * FIXED_DT, 5);
  });

  it('5) [R162-2.2] maintains atomic #10 corpse-shrapnel parity across hp=0.1 vs hp=0.6 inside BurnZone + #27 scorch and preserves JSON round-trip determinism', () => {
    const kilnEff = readKilnDraftEffect();
    const shrapEff = readCorpseShrapnelEffect();
    const cinderBurnDps = TURRET_BY_ID.cinderlob.stats.burnDps ?? 0;
    expect(cinderBurnDps).toBeGreaterThan(0);
    expect(kilnEff.burnDps).toBeGreaterThan(cinderBurnDps);

    const runCase = (seed: number, victimHp: number) => {
      const state = createCombatState(seed, 'ridgebreaker');
      expect(applyUpgradeCard(state, 'ballistics-shrapnel-deathburst', FULL_CARD_POOL)).toBe(true);
      expect(applyUpgradeCard(state, 'tide-kiln-draft-bellows', FULL_CARD_POOL)).toBe(true);
      const victim = injectAsher(state, {
        x: TURRET_X,
        y: 420,
        hp: victimHp,
        maxHp: 400,
        armor: 0,
        shield: 0,
        scorchBurnTicksLeft: 60,
        scorchBurnDps: kilnEff.burnDps,
        scorchBurnArmorShred: kilnEff.burnArmorShred,
      });
      const bystander = injectAsher(state, {
        x: TURRET_X + 20,
        y: 420,
        hp: 1000,
        maxHp: 1000,
        armor: 0,
        shield: 0,
      });
      state.burnZones.push({
        id: state.nextEntityId++,
        x: victim.x,
        y: victim.y,
        radius: 10, // covers victim (dist 0 <= 24), does NOT cover bystander (dist 20 <= 24 -> put radius 5 so dist 20 > 19)
        dps: cinderBurnDps,
        armorShred: TURRET_BY_ID.cinderlob.stats.armorShred,
        remainingTicks: 60,
        maxTicks: 60,
        createdAtTick: state.tick,
      });
      // Adjust zone radius so victim is inside (0 <= 5+14=19) and bystander is strictly outside (20 > 5+14=19)
      state.burnZones[0]!.radius = 5;

      stepSim(state, IDLE_INPUT);
      return {
        victimHpAfter: victim.hp,
        bystanderDamage: 1000 - bystander.hp,
      };
    };

    const expectedShrapDmg = 400 * shrapEff.maxHpDamageRatio;
    const lowHpRes = runCase(840309, 0.1);
    const highHpRes = runCase(840310, 0.6);

    expect(lowHpRes.victimHpAfter).toBe(0);
    expect(highHpRes.victimHpAfter).toBe(0);
    expect(lowHpRes.bystanderDamage).toBeCloseTo(expectedShrapDmg, 3);
    expect(highHpRes.bystanderDamage).toBeCloseTo(expectedShrapDmg, 3);
    expect(lowHpRes.bystanderDamage).toBeCloseTo(highHpRes.bystanderDamage, 6);

    // JSON round-trip determinism across coupled shield-break + contagion transition
    const detState = createCombatState(840311, 'cinderlob');
    expect(applyUpgradeCard(detState, 'tide-kiln-draft-bellows', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(detState, 'ballistics-slag-contagion', FULL_CARD_POOL)).toBe(true);
    const slagAegis = EXPANSION_ASHLING_BY_ID['slag-aegis']!;
    const aegisDet = injectAsher(detState, {
      kind: slagAegis.id,
      x: TURRET_X,
      y: 420,
      hp: 1000,
      maxHp: 1000,
      shield: 20,
      maxShield: slagAegis.shield,
      shieldDamageReduction: slagAegis.shieldDamageReduction,
      armor: 0,
      scorchBurnTicksLeft: 120,
      scorchBurnDps: kilnEff.burnDps,
      scorchBurnArmorShred: kilnEff.burnArmorShred,
    });
    detState.burnZones.push({
      id: detState.nextEntityId++,
      x: aegisDet.x,
      y: aegisDet.y,
      radius: 40,
      dps: Number((kilnEff.burnDps * 0.8845).toFixed(2)),
      armorShred: 0.96,
      remainingTicks: 90,
      maxTicks: 90,
      createdAtTick: detState.tick,
    });
    for (let t = 0; t < 15; t += 1) {
      stepSim(detState, IDLE_INPUT);
    }
    const cloned = JSON.parse(JSON.stringify(detState)) as SimState;
    expect(hashSimState(cloned)).toBe(hashSimState(detState));
    for (let t = 0; t < 60; t += 1) {
      stepSim(detState, IDLE_INPUT);
      stepSim(cloned, IDLE_INPUT);
      expect(hashSimState(cloned)).toBe(hashSimState(detState));
    }
  });
});

describe('Core Slice AW — R84-3 [P2]: #53 Emergency Bulkhead + #15 Counter Salvo zero-stagger emergency comeback synergy', () => {
  it('1) fires #15 counter-salvo shot cleanly WITHOUT applying fireStaggerSec when #53 Emergency Bulkhead saves lethal hit, preserving full emergency overdrive output', () => {
    const counterEff = readCounterSalvoEffect();
    const bulkheadEff = readBulkheadEffect();
    const invulnTicks = Math.round(bulkheadEff.invulnDurationSec * TICK_RATE);
    expect(counterEff.fireStaggerSec).toBeGreaterThan(0);

    // 1A: Direct trigger tick check — #53 saves lethal breach while #15 fires free counter shot with ZERO stagger
    const setupSynergyState = (seed: number, withCounterSalvo: boolean) => {
      const state = createCombatState(seed, 'ridgebreaker');
      expect(applyUpgradeCard(state, 'survival-emergency-bulkhead', FULL_CARD_POOL)).toBe(true);
      if (withCounterSalvo) {
        expect(applyUpgradeCard(state, 'survival-reactive-counterbarrage', FULL_CARD_POOL)).toBe(
          true,
        );
      }
      state.turret.spec = {
        ...state.turret.spec,
        critChance: 0,
        spreadRad: 0,
        heatSpreadRad: 0,
        heatPerShot: 0,
        projectileSpeed: 60_000,
        knockback: 0,
      };
      state.hp = 5;
      state.turret.heat = 0;
      state.turret.fireCooldown = 0;

      // Breacher right at defense line deals lethal contact damage on tick 1
      injectAsher(state, {
        x: TURRET_X - 40,
        y: DEFENSE_LINE_Y - 0.5,
        hp: 200,
        maxHp: 200,
        speed: 60,
        vy: 60,
        contactDamage: 25,
      });
      // Durable target in range for #15 counter-salvo & emergency overdrive window firing
      const dummy = injectAsher(state, {
        x: TURRET_X,
        y: 420,
        hp: 20_000,
        maxHp: 20_000,
        speed: 0,
        vy: 0,
      });
      return { state, dummy };
    };

    const syn = setupSynergyState(840401, true);
    const solo = setupSynergyState(840401, false);

    // Trigger tick (do NOT holdFire yet so we inspect pure post-trigger fireCooldown!)
    const synTriggerEvs: readonly SimEvent[] = stepSim(syn.state, IDLE_INPUT);
    const soloTriggerEvs: readonly SimEvent[] = stepSim(solo.state, IDLE_INPUT);

    expect(synTriggerEvs.some((e) => e.type === 'emergency_bulkhead')).toBe(true);
    expect(soloTriggerEvs.some((e) => e.type === 'emergency_bulkhead')).toBe(true);
    expect(
      synTriggerEvs.some((e) => e.type === 'hit' && e.isCounterSalvo === true),
      '#15 must still fire its free counter-salvo shot on #53 emergency trigger',
    ).toBe(true);
    expect(syn.state.cardMods.counterSalvoCooldownTicks).toBeGreaterThan(0);

    // Crucial R84-3 invariant: fireCooldown MUST NOT be staggered by +counterEff.fireStaggerSec!
    expect(syn.state.turret.fireCooldown).toBe(0);
    expect(syn.state.turret.fireCooldown).toBe(solo.state.turret.fireCooldown);

    // Now fire continuously across the entire #53 emergency invuln window:
    // #53 + #15 MUST fire >= shots of #53 alone and deal strictly MORE total damage!
    const synShotsBefore = syn.state.turret.shotsFired;
    const soloShotsBefore = solo.state.turret.shotsFired;
    for (let t = 0; t < invulnTicks; t += 1) {
      stepSim(syn.state, { aimX: syn.dummy.x, aimY: syn.dummy.y, holdFire: true, throttleTier: 1 });
      stepSim(solo.state, {
        aimX: solo.dummy.x,
        aimY: solo.dummy.y,
        holdFire: true,
        throttleTier: 1,
      });
    }
    const synShots = syn.state.turret.shotsFired - synShotsBefore;
    const soloShots = solo.state.turret.shotsFired - soloShotsBefore;
    expect(synShots).toBe(soloShots);
    expect(20_000 - syn.dummy.hp).toBeGreaterThan(20_000 - solo.dummy.hp);

    // 1B: Overheated #53 rescue + #15 counter-salvo ALSO preserves fireCooldown === 0 (zero stagger!)
    const ovh = setupSynergyState(840403, true);
    ovh.state.turret.heat = ovh.state.turret.spec.maxHeat;
    ovh.state.turret.overheated = true;
    ovh.state.turret.fireCooldown = 3.5;
    const ovhEvs = stepSim(ovh.state, IDLE_INPUT);
    expect(ovhEvs.some((e) => e.type === 'emergency_bulkhead')).toBe(true);
    expect(ovhEvs.some((e) => e.type === 'hit' && e.isCounterSalvo === true)).toBe(true);
    expect(ovh.state.turret.overheated).toBe(false);
    expect(ovh.state.turret.fireCooldown).toBe(0);
  });

  it('2) still applies normal #15 fireStaggerSec on non-lethal hull hits (no regression to #15 normal tradeoff)', () => {
    const counterEff = readCounterSalvoEffect();
    const state = createCombatState(840402, 'ridgebreaker');
    expect(applyUpgradeCard(state, 'survival-emergency-bulkhead', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(state, 'survival-reactive-counterbarrage', FULL_CARD_POOL)).toBe(true);
    state.hp = state.maxHp; // Non-lethal hit -> #53 does NOT trigger
    state.turret.heat = 0;
    state.turret.fireCooldown = 0;

    injectAsher(state, {
      x: TURRET_X - 40,
      y: DEFENSE_LINE_Y - 0.5,
      hp: 200,
      maxHp: 200,
      speed: 60,
      vy: 60,
      contactDamage: 10,
    });
    injectAsher(state, {
      x: TURRET_X,
      y: 420,
      hp: 5000,
      maxHp: 5000,
      speed: 0,
      vy: 0,
    });

    const evs = stepSim(state, IDLE_INPUT);
    expect(evs.some((e) => e.type === 'emergency_bulkhead')).toBe(false);
    expect(evs.some((e) => e.type === 'hit' && e.isCounterSalvo === true)).toBe(true);
    expect(state.turret.fireCooldown).toBeCloseTo(counterEff.fireStaggerSec, 4);
  });
});
