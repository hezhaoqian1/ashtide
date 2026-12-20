import { describe, expect, it } from 'vitest';
import {
  ALL_UPGRADE_CARDS,
  BATCH4A1_CARD_BY_ID,
  BATCH4A1_EXPANSION_CARDS,
  BATCH4B1_EXPANSION_CARDS,
  BATCH4B2_EXPANSION_CARDS,
  EXPANSION_CARD_BY_ID,
} from '../src/data/cardsExpansion.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import {
  ARMOR_MITIGATION_SCALE,
  DEFAULT_ASHER_SPEC,
  FIXED_DT,
  REDLINE_DAMAGE_BONUS,
  REDLINE_MIN_RATIO,
  TICK_RATE,
  TURRET_X,
  applyUpgradeCard,
  createSimState,
  hashSimState,
  stepSim,
  turretDefToCreateSimOptions,
  type Asher,
  type SimInput,
  type SimState,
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

function readKilnDraftEffect() {
  const eff = BATCH4A1_CARD_BY_ID['tide-kiln-draft-bellows']?.ruleHook.effects.find(
    (e) => e.kind === 'kiln_draft_bellows_tide',
  );
  if (!eff || eff.kind !== 'kiln_draft_bellows_tide') {
    throw new Error('Missing kiln_draft_bellows_tide effect definition');
  }
  return eff;
}

function readSlagMineEffect() {
  const eff = EXPANSION_CARD_BY_ID['ballistics-slag-mine-stake']?.ruleHook.effects.find(
    (e) => e.kind === 'slag_mine_stake_deploy',
  );
  if (!eff || eff.kind !== 'slag_mine_stake_deploy') {
    throw new Error('Missing slag_mine_stake_deploy effect definition');
  }
  return eff;
}

function readEmberDetonatorEffect() {
  const eff = EXPANSION_CARD_BY_ID['ballistics-ember-detonator']?.ruleHook.effects.find(
    (e) => e.kind === 'ember_detonator_charges',
  );
  if (!eff || eff.kind !== 'ember_detonator_charges') {
    throw new Error('Missing ember_detonator_charges effect definition');
  }
  return eff;
}

function makeStaticTideProvider(tideConfig: TideConfig): TideProvider {
  return (tide) => ({ ...tideConfig, tide });
}

function makeDormantTideConfig(): TideConfig {
  return {
    tide: 1,
    name: 'Core Slice AT R82 Burn Dedup Tide',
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

function createCombatState(seed: number, turretId: keyof typeof TURRET_BY_ID): SimState {
  const state = createSimState(seed, {
    ...turretDefToCreateSimOptions(TURRET_BY_ID[turretId]),
    startTide: 5,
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
  const maxHp = overrides.maxHp ?? overrides.hp ?? 2000;
  const maxShield = overrides.maxShield ?? overrides.shield ?? 0;
  const asher: Asher = {
    id,
    kind: overrides.kind ?? 'ash-crawler',
    name: overrides.name ?? '灰爬者',
    archetype: overrides.archetype ?? 'crawler',
    x: overrides.x ?? TURRET_X,
    y: overrides.y ?? 360,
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

function stepMany(state: SimState, ticks: number, input: SimInput = IDLE_INPUT): void {
  for (let i = 0; i < ticks; i += 1) {
    stepSim(state, input);
  }
}

function armorMitigationMult(armor: number, shred: number): number {
  const effArmor = armor * (1 - shred);
  return ARMOR_MITIGATION_SCALE / (ARMOR_MITIGATION_SCALE + effArmor);
}

describe('Core Slice AT — R82-1: #27 Kiln Draft Scorch Burn vs BurnZone Max-DPS Deduplication', () => {
  it('1) cinderlob + #27 bare T1 & Redline deduplicate to Math.max(zoneDps, scorchDps) and seamlessly continue #27 after BurnZone expiry', () => {
    const kilnEff = readKilnDraftEffect();
    const cinderStats = TURRET_BY_ID.cinderlob.stats;
    const cinderBurnDps = cinderStats.burnDps ?? 0;
    const cinderBurnTicks = Math.round((cinderStats.burnDurationSec ?? 0) * TICK_RATE);
    const kilnBurnTicks = Math.round(kilnEff.burnDurationSec * TICK_RATE);
    expect(cinderBurnDps).toBeGreaterThan(0);
    expect(kilnEff.burnDps).toBeGreaterThan(0);
    expect(kilnBurnTicks).toBeGreaterThan(cinderBurnTicks);

    // 1A: Bare T1 cinderlob + #27
    const bareState = createCombatState(820101, 'cinderlob');
    expect(applyUpgradeCard(bareState, 'tide-kiln-draft-bellows', FULL_CARD_POOL)).toBe(true);
    bareState.expansionMods!.kilnDraftCooldownTicks = 0;
    bareState.expansionMods!.kilnDraftActiveTicks = 300;
    bareState.turret.spec = {
      ...bareState.turret.spec,
      critChance: 0,
      spreadRad: 0,
      heatSpreadRad: 0,
      knockback: 0,
    };
    const bareTarget = injectAsher(bareState, {
      x: TURRET_X,
      y: 420,
      hp: 4000,
      maxHp: 4000,
      armor: 0,
      speed: 0,
      vy: 0,
    });
    // Fire one mortar shell during active kiln wind, then let it detonate
    stepSim(bareState, { aimX: bareTarget.x, aimY: bareTarget.y, holdFire: true, throttleTier: 1 });
    let detonated = false;
    for (let t = 0; t < 60; t += 1) {
      const evs = stepSim(bareState, IDLE_INPUT);
      if (evs.some((e) => e.type === 'mortar_detonate')) {
        detonated = true;
        break;
      }
    }
    expect(detonated).toBe(true);
    expect(bareState.burnZones.length).toBe(1);
    const bareZone = bareState.burnZones[0]!;
    expect(bareZone.dps).toBeCloseTo(cinderBurnDps, 4);
    expect(bareTarget.scorchBurnDps).toBeCloseTo(kilnEff.burnDps, 4);
    expect(bareTarget.scorchBurnTicksLeft).toBe(kilnBurnTicks);

    // Measure 60 ticks (1.0s) while BOTH cinderlob BurnZone and #27 scorchBurn are live
    const expectedBareMaxDps = Math.max(bareZone.dps, kilnEff.burnDps);
    const hpBeforeOverlap = bareTarget.hp;
    stepMany(bareState, 60);
    const bareOverlapLoss = hpBeforeOverlap - bareTarget.hp;
    expect(bareOverlapLoss).toBeCloseTo(expectedBareMaxDps, 3);
    // Explicitly assert NOT additive (zone + scorch)
    expect(bareOverlapLoss).toBeLessThan(bareZone.dps + kilnEff.burnDps - 1);
    expect(bareTarget.scorchBurnFromZone).toBeUndefined();

    // Step right up to BurnZone's exact expiry boundary and across it -> ZERO off-by-1 gap or double-tick
    const ticksUntilZoneExpires = bareZone.remainingTicks;
    expect(ticksUntilZoneExpires).toBeGreaterThan(0);
    const hpBeforeBoundary = bareTarget.hp;
    stepMany(bareState, ticksUntilZoneExpires);
    expect(bareState.burnZones.length).toBe(0);
    expect(hpBeforeBoundary - bareTarget.hp).toBeCloseTo(
      expectedBareMaxDps * ticksUntilZoneExpires * FIXED_DT,
      3,
    );

    // Post-BurnZone expiry: remaining #27 scorchBurn ticks MUST continue seamlessly at full kilnEff.burnDps
    const remainingScorchTicks = bareTarget.scorchBurnTicksLeft ?? 0;
    expect(remainingScorchTicks).toBe(kilnBurnTicks - 60 - ticksUntilZoneExpires);
    expect(remainingScorchTicks).toBeGreaterThan(0);
    const hpAfterZoneExpired = bareTarget.hp;
    stepMany(bareState, remainingScorchTicks);
    expect(hpAfterZoneExpired - bareTarget.hp).toBeCloseTo(
      kilnEff.burnDps * remainingScorchTicks * FIXED_DT,
      3,
    );
    expect(bareTarget.scorchBurnTicksLeft).toBe(0);

    // 1B: Redline cinderlob + #27
    const redState = createCombatState(820102, 'cinderlob');
    expect(applyUpgradeCard(redState, 'tide-kiln-draft-bellows', FULL_CARD_POOL)).toBe(true);
    redState.expansionMods!.kilnDraftCooldownTicks = 0;
    redState.expansionMods!.kilnDraftActiveTicks = 300;
    redState.turret.spec = {
      ...redState.turret.spec,
      critChance: 0,
      spreadRad: 0,
      heatSpreadRad: 0,
      knockback: 0,
    };
    // Place heat cleanly inside Redline window so mortar stamps redline burnDps
    redState.turret.heat = redState.turret.spec.maxHeat * (REDLINE_MIN_RATIO + 0.08);
    const redTarget = injectAsher(redState, {
      x: TURRET_X,
      y: 420,
      hp: 4000,
      maxHp: 4000,
      armor: 0,
      speed: 0,
      vy: 0,
    });
    stepSim(redState, { aimX: redTarget.x, aimY: redTarget.y, holdFire: true, throttleTier: 1 });
    let redDetonated = false;
    for (let t = 0; t < 60; t += 1) {
      const evs = stepSim(redState, IDLE_INPUT);
      if (evs.some((e) => e.type === 'mortar_detonate')) {
        redDetonated = true;
        break;
      }
    }
    expect(redDetonated).toBe(true);
    expect(redState.burnZones.length).toBe(1);
    const redZone = redState.burnZones[0]!;
    const expectedRedZoneDps = cinderBurnDps * (1 + REDLINE_DAMAGE_BONUS);
    expect(redZone.dps).toBeCloseTo(expectedRedZoneDps, 3);
    expect(redTarget.scorchBurnDps).toBeCloseTo(kilnEff.burnDps, 4);

    const expectedRedMaxDps = Math.max(redZone.dps, kilnEff.burnDps);
    const redHpBefore = redTarget.hp;
    stepMany(redState, 60);
    const redOverlapLoss = redHpBefore - redTarget.hp;
    expect(redOverlapLoss).toBeCloseTo(expectedRedMaxDps, 3);
    expect(redOverlapLoss).toBeLessThan(redZone.dps + kilnEff.burnDps - 1);
  });

  it('2) ridgebreaker + #27 + #57 slag mine empowered BurnZone deduplicates to Math.max(zoneDps, scorchDps)', () => {
    const kilnEff = readKilnDraftEffect();
    const mineEff = readSlagMineEffect();
    const state = createCombatState(820201, 'ridgebreaker');
    expect(applyUpgradeCard(state, 'tide-kiln-draft-bellows', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(state, 'ballistics-slag-mine-stake', FULL_CARD_POOL)).toBe(true);
    state.expansionMods!.kilnDraftCooldownTicks = 0;
    state.expansionMods!.kilnDraftActiveTicks = 300;
    state.turret.spec = {
      ...state.turret.spec,
      damage: 20,
      critChance: 0,
      spreadRad: 0,
      heatSpreadRad: 0,
      projectileSpeed: 50_000,
      pierce: 2,
      knockback: 0,
    };

    const target = injectAsher(state, {
      x: TURRET_X,
      y: 420,
      hp: 4000,
      maxHp: 4000,
      armor: 0,
      speed: 0,
      vy: 0,
    });
    // Place an armed #57 slag mine stake strictly outside proximity trigger radius (42*0.75+14=45.5px)
    // yet inside empowered burn zone reach (95*0.75+14=85.25px), directly in line with target so 1 piercing shot detonates stake + hits target
    state.deployables.push({
      id: state.nextEntityId++,
      kind: 'slag_mine_stake',
      x: TURRET_X,
      y: 480,
      radius: 14,
      permanent: false,
      remainingTicks: 600,
      maxTicks: 600,
      actionCooldownTicks: 0,
      relayCooldownTicks: 0,
      hp: 0,
      maxHp: 0,
      createdAtTick: state.tick,
      side: 0,
    });

    const evs = stepSim(state, { aimX: target.x, aimY: target.y, holdFire: true, throttleTier: 1 });
    expect(evs.some((e) => e.type === 'slag_mine_detonate' && e.empowered === true)).toBe(true);
    expect(state.burnZones.length).toBe(1);
    const mineZone = state.burnZones[0]!;
    expect(mineZone.dps).toBeCloseTo(mineEff.burnDps, 4);
    expect(target.scorchBurnDps).toBeCloseTo(kilnEff.burnDps, 4);
    expect(target.scorchBurnTicksLeft ?? 0).toBeGreaterThan(100);

    const expectedMaxDps = Math.max(mineZone.dps, kilnEff.burnDps);
    const hpBefore = target.hp;
    stepMany(state, 60);
    const loss = hpBefore - target.hp;
    expect(loss).toBeCloseTo(expectedMaxDps, 3);
    expect(loss).toBeLessThan(mineZone.dps + kilnEff.burnDps - 1);
  });

  it('3) ridgebreaker + #27 + #36 ember detonator BurnZone deduplicates to Math.max(zoneDps, scorchDps)', () => {
    const kilnEff = readKilnDraftEffect();
    const emberEff = readEmberDetonatorEffect();
    const state = createCombatState(820301, 'ridgebreaker');
    expect(applyUpgradeCard(state, 'tide-kiln-draft-bellows', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(state, 'ballistics-ember-detonator', FULL_CARD_POOL)).toBe(true);
    state.expansionMods!.kilnDraftCooldownTicks = 0;
    state.expansionMods!.kilnDraftActiveTicks = 300;
    state.turret.spec = {
      ...state.turret.spec,
      damage: 20,
      critChance: 0,
      spreadRad: 0,
      heatSpreadRad: 0,
      projectileSpeed: 50_000,
      knockback: 0,
    };

    const target = injectAsher(state, {
      x: TURRET_X,
      y: 420,
      hp: 4000,
      maxHp: 4000,
      armor: 0,
      speed: 0,
      vy: 0,
    });
    // Hit target during kiln wind -> attaches 1 #36 ember charge + applies #27 scorchBurn
    stepSim(state, { aimX: target.x, aimY: target.y, holdFire: true, throttleTier: 1 });
    expect(target.emberChargeCount).toBe(1);
    expect(target.scorchBurnDps).toBeCloseTo(kilnEff.burnDps, 4);

    // Release fire for holdFireDetonateSec to trigger intentional #36 ember detonation with BurnZone
    const holdTicks = Math.ceil(emberEff.holdFireDetonateSec * TICK_RATE) + 5;
    let emberDetonated = false;
    for (let t = 0; t < holdTicks; t += 1) {
      const evs = stepSim(state, IDLE_INPUT);
      if (evs.some((e) => e.type === 'ember_detonate')) {
        emberDetonated = true;
        break;
      }
    }
    expect(emberDetonated).toBe(true);
    expect(state.burnZones.length).toBe(1);
    const emberZone = state.burnZones[0]!;
    expect(emberZone.dps).toBeCloseTo(emberEff.burnDps, 4);
    expect(target.scorchBurnTicksLeft ?? 0).toBeGreaterThan(60);

    const sampleTicks = Math.min(30, emberZone.remainingTicks);
    const expectedMaxDps = Math.max(emberZone.dps, kilnEff.burnDps);
    const hpBefore = target.hp;
    stepMany(state, sampleTicks);
    const loss = hpBefore - target.hp;
    expect(loss).toBeCloseTo(expectedMaxDps * sampleTicks * FIXED_DT, 3);
    expect(loss).toBeLessThan((emberZone.dps + kilnEff.burnDps) * sampleTicks * FIXED_DT - 0.5);
  });

  it('4) enforces exact armor-shred winner parity, #11 snareDirectDamageMult parity, stronger-zone suppression + exit/expiry resume, and legacy scorchBurnFromZone=false dedup', () => {
    const kilnEff = readKilnDraftEffect();
    const kilnBurnTicks = Math.round(kilnEff.burnDurationSec * TICK_RATE);

    // 4A: Armored target parity — standing in a weaker lower-shred zone OR equal-DPS lower-shred zone
    // must deal EXACTLY the winning #27 post-armor damage (neither over-ticking nor losing #27's armorShred!)
    const armorState = createCombatState(820401, 'ridgebreaker');
    expect(applyUpgradeCard(armorState, 'tide-kiln-draft-bellows', FULL_CARD_POOL)).toBe(true);
    const armor = 50;
    const pureScorch = injectAsher(armorState, {
      x: 120,
      y: 420,
      hp: 4000,
      maxHp: 4000,
      armor,
      speed: 0,
      vy: 0,
      scorchBurnTicksLeft: kilnBurnTicks,
      scorchBurnDps: kilnEff.burnDps,
      scorchBurnArmorShred: kilnEff.burnArmorShred,
    });
    const inWeakerZone = injectAsher(armorState, {
      x: 270,
      y: 420,
      hp: 4000,
      maxHp: 4000,
      armor,
      speed: 0,
      vy: 0,
      scorchBurnTicksLeft: kilnBurnTicks,
      scorchBurnDps: kilnEff.burnDps,
      scorchBurnArmorShred: kilnEff.burnArmorShred,
    });
    const inEqualLowerShredZone = injectAsher(armorState, {
      x: 420,
      y: 420,
      hp: 4000,
      maxHp: 4000,
      armor,
      speed: 0,
      vy: 0,
      scorchBurnTicksLeft: kilnBurnTicks,
      scorchBurnDps: kilnEff.burnDps,
      scorchBurnArmorShred: kilnEff.burnArmorShred,
    });
    armorState.burnZones.push(
      {
        id: armorState.nextEntityId++,
        x: inWeakerZone.x,
        y: inWeakerZone.y,
        radius: 40,
        dps: kilnEff.burnDps * 0.25,
        armorShred: 0.2,
        remainingTicks: 120,
        maxTicks: 120,
        createdAtTick: armorState.tick,
      },
      {
        id: armorState.nextEntityId++,
        x: inEqualLowerShredZone.x,
        y: inEqualLowerShredZone.y,
        radius: 40,
        dps: kilnEff.burnDps,
        armorShred: 0,
        remainingTicks: 120,
        maxTicks: 120,
        createdAtTick: armorState.tick,
      },
    );
    stepMany(armorState, 60);
    const expectedArmoredLoss = kilnEff.burnDps * armorMitigationMult(armor, kilnEff.burnArmorShred);
    expect(4000 - pureScorch.hp).toBeCloseTo(expectedArmoredLoss, 4);
    expect(4000 - inWeakerZone.hp).toBeCloseTo(expectedArmoredLoss, 4);
    expect(4000 - inEqualLowerShredZone.hp).toBeCloseTo(expectedArmoredLoss, 4);

    // 4B: Stronger BurnZone (> #27 DPS) suppresses #27 while inside, then #27 resumes cleanly on expiry AND on walking out
    const strongerZoneDps = kilnEff.burnDps + 24;
    const resumeState = createCombatState(820402, 'ridgebreaker');
    expect(applyUpgradeCard(resumeState, 'tide-kiln-draft-bellows', FULL_CARD_POOL)).toBe(true);
    const expiryMob = injectAsher(resumeState, {
      x: 180,
      y: 420,
      hp: 4000,
      maxHp: 4000,
      armor: 0,
      speed: 0,
      vy: 0,
      scorchBurnTicksLeft: kilnBurnTicks,
      scorchBurnDps: kilnEff.burnDps,
      scorchBurnArmorShred: kilnEff.burnArmorShred,
    });
    const walkerMob = injectAsher(resumeState, {
      x: 360,
      y: 420,
      hp: 4000,
      maxHp: 4000,
      armor: 0,
      speed: 180,
      vy: 180,
      radius: 14,
      scorchBurnTicksLeft: kilnBurnTicks,
      scorchBurnDps: kilnEff.burnDps,
      scorchBurnArmorShred: kilnEff.burnArmorShred,
    });
    resumeState.burnZones.push(
      {
        id: resumeState.nextEntityId++,
        x: expiryMob.x,
        y: expiryMob.y,
        radius: 40,
        dps: strongerZoneDps,
        armorShred: 0.2,
        remainingTicks: 20,
        maxTicks: 20,
        createdAtTick: resumeState.tick,
      },
      {
        id: resumeState.nextEntityId++,
        x: walkerMob.x,
        y: walkerMob.y,
        radius: 20,
        dps: strongerZoneDps,
        armorShred: 0.2,
        remainingTicks: 120,
        maxTicks: 120,
        createdAtTick: resumeState.tick,
      },
    );

    // First 20 ticks: expiryMob stays in stronger zone (including final tick remainingTicks === 1)
    for (let t = 0; t < 20; t += 1) {
      const hpPre = expiryMob.hp;
      stepSim(resumeState, IDLE_INPUT);
      expect(hpPre - expiryMob.hp).toBeCloseTo(strongerZoneDps * FIXED_DT, 5);
    }
    expect(expiryMob.scorchBurnTicksLeft).toBe(kilnBurnTicks - 20);
    // Tick 21 (immediately after zone expired): expiryMob MUST resume #27 scorchBurn at exact kilnEff.burnDps
    const hpAtTick21 = expiryMob.hp;
    stepSim(resumeState, IDLE_INPUT);
    expect(hpAtTick21 - expiryMob.hp).toBeCloseTo(kilnEff.burnDps * FIXED_DT, 5);
    expect(expiryMob.scorchBurnTicksLeft).toBe(kilnBurnTicks - 21);

    // walkerMob moved 21 * (180 / 60) = 63px > (20 + 14) = 34px -> strictly outside persistent zone now!
    const walkerHpPre = walkerMob.hp;
    stepSim(resumeState, IDLE_INPUT);
    expect(walkerHpPre - walkerMob.hp).toBeCloseTo(kilnEff.burnDps * FIXED_DT, 5);

    // 4C: #11 Gravity Tether snareDirectDamageMult parity + legacy scorchBurnFromZone: false defense-in-depth
    const snareState = createCombatState(820403, 'ridgebreaker');
    expect(applyUpgradeCard(snareState, 'ballistics-gravity-tether', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(snareState, 'tide-kiln-draft-bellows', FULL_CARD_POOL)).toBe(true);
    const snareMult = snareState.cardMods.snareDirectDamageMult;
    expect(snareMult).toBeGreaterThan(0);
    expect(snareMult).toBeLessThan(1);

    const legacyInZone = injectAsher(snareState, {
      x: TURRET_X,
      y: 420,
      hp: 4000,
      maxHp: 4000,
      armor: 0,
      speed: 0,
      vy: 0,
      scorchBurnTicksLeft: 90,
      scorchBurnDps: kilnEff.burnDps,
      scorchBurnArmorShred: kilnEff.burnArmorShred,
      scorchBurnFromZone: false,
    });
    snareState.burnZones.push({
      id: snareState.nextEntityId++,
      x: legacyInZone.x,
      y: legacyInZone.y,
      radius: 40,
      dps: kilnEff.burnDps * 0.4,
      armorShred: 0.35,
      remainingTicks: 90,
      maxTicks: 90,
      createdAtTick: snareState.tick,
    });
    stepMany(snareState, 60);
    expect(4000 - legacyInZone.hp).toBeCloseTo(kilnEff.burnDps * snareMult, 4);
  });

  it('5) #27 + #45 contagion spreading into another BurnZone stays deduped to Math.max and preserves bit-identical mid-burn JSON round-trip determinism', () => {
    const kilnEff = readKilnDraftEffect();
    const state = createCombatState(820501, 'ridgebreaker');
    expect(applyUpgradeCard(state, 'tide-kiln-draft-bellows', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(state, 'ballistics-slag-contagion', FULL_CARD_POOL)).toBe(true);
    state.expansionMods!.kilnDraftCooldownTicks = 0;
    state.expansionMods!.kilnDraftActiveTicks = 300;
    state.turret.spec = {
      ...state.turret.spec,
      damage: 200,
      critChance: 0,
      spreadRad: 0,
      heatSpreadRad: 0,
      projectileSpeed: 50_000,
      pierce: 0,
      knockback: 0,
    };

    const carrier = injectAsher(state, {
      x: TURRET_X - 35,
      y: 420,
      hp: 20,
      maxHp: 100,
      armor: 0,
      speed: 0,
      vy: 0,
    });
    const neighborInZone = injectAsher(state, {
      x: TURRET_X + 20,
      y: 420,
      hp: 4000,
      maxHp: 4000,
      armor: 25,
      speed: 0,
      vy: 0,
    });
    const zoneDps = Math.max(10, kilnEff.burnDps * 0.45);
    state.burnZones.push({
      id: state.nextEntityId++,
      x: neighborInZone.x,
      y: neighborInZone.y,
      radius: 40,
      dps: zoneDps,
      armorShred: 0.35,
      remainingTicks: 45,
      maxTicks: 45,
      createdAtTick: state.tick,
    });

    // Kill carrier during kiln wind -> #45 spreads #27 scorchBurn to neighborInZone standing in BurnZone
    const evs = stepSim(state, { aimX: carrier.x, aimY: carrier.y, holdFire: true, throttleTier: 1 });
    expect(evs.some((e) => e.type === 'slag_contagion')).toBe(true);
    expect(neighborInZone.scorchBurnTicksLeft ?? 0).toBeGreaterThan(100);
    expect(neighborInZone.scorchBurnDps).toBeCloseTo(kilnEff.burnDps, 4);

    // Advance 10 ticks into overlap, then snapshot via JSON round-trip and compare continuation bit-identically
    stepMany(state, 10);
    const cloned = JSON.parse(JSON.stringify(state)) as SimState;
    expect(hashSimState(cloned)).toBe(hashSimState(state));

    // Measure 30 ticks while STILL inside BurnZone (ticks 11..40 of 45t BurnZone)
    const hpBefore30 = neighborInZone.hp;
    for (let t = 0; t < 30; t += 1) {
      stepSim(state, IDLE_INPUT);
      stepSim(cloned, IDLE_INPUT);
      expect(hashSimState(cloned)).toBe(hashSimState(state));
    }
    const expected30 =
      Math.max(zoneDps, kilnEff.burnDps) *
      armorMitigationMult(25, kilnEff.burnArmorShred) *
      30 *
      FIXED_DT;
    expect(hpBefore30 - neighborInZone.hp).toBeCloseTo(expected30, 4);
    expect(neighborInZone.scorchBurnFromZone).toBeUndefined();

    // Continue 150 more ticks across BurnZone expiry and scorchBurn expiry -> bit-identical hash throughout
    for (let t = 0; t < 150; t += 1) {
      stepSim(state, IDLE_INPUT);
      stepSim(cloned, IDLE_INPUT);
    }
    expect(state.burnZones.length).toBe(0);
    expect(neighborInZone.scorchBurnTicksLeft).toBe(0);
    expect(hashSimState(cloned)).toBe(hashSimState(state));
  });
});
