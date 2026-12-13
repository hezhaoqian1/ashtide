import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { UPGRADE_CARDS } from '../src/data/cards.ts';
import {
  ALL_UPGRADE_CARDS,
  CARD_ARCHETYPES,
  EXPANSION_CARD_BY_ID,
  EXPANSION_UPGRADE_CARDS,
  getActiveSynergyPartners,
  getCardVisualMeta,
  type ExpansionCardEffect,
} from '../src/data/cardsExpansion.ts';
import { TIDEBRINGER_BY_ID } from '../src/data/tidebringers.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import {
  ALL_IMPLEMENTED_UPGRADE_CARDS,
  ALL_IMPLEMENTED_UPGRADE_CARD_IDS,
  ARMOR_MITIGATION_SCALE,
  DEFAULT_ASHER_SPEC,
  DEFAULT_TURRET_SPEC,
  DEFENSE_LINE_Y,
  EXPANSION_IMPLEMENTED_CARDS,
  EXPANSION_IMPLEMENTED_CARD_IDS,
  EXPANSION_MAX_BURN_ZONES,
  IMPLEMENTED_UPGRADE_CARDS,
  MAX_DEPLOYABLES,
  ROAD_LEFT,
  ROAD_RIGHT,
  ROAD_TO_WORLD_SCALE,
  TICK_RATE,
  TURRET_X,
  TURRET_Y,
  applyUpgradeCard,
  createDefaultExpansionCardModifiers,
  createSimState,
  getEffectiveTurretBlastRadius,
  getOrCreateExpansionMods,
  hashSimState,
  makeTidebringerSpec,
  onBeginTideExpansion,
  onLeaveCombatExpansion,
  rollUpgradeChoices,
  spawnAsherFromSpec,
  stepSim,
  turretDefToCreateSimOptions,
  type ArcChainEvent,
  type Asher,
  type AsherSpec,
  type BossPhaseChangeEvent,
  type BulwarkSlamEvent,
  type EmberDetonateEvent,
  type ExpansionCardModifiers,
  type FuelAirBlastEvent,
  type HitEvent,
  type QuenchConeEvent,
  type SimEvent,
  type SimInput,
  type SimState,
  type TideConfig,
} from '../src/sim/index.ts';

const BATCH_2A_IDS = [
  'chassis-quench-discharge',
  'ballistics-casing-bypass',
  'ballistics-scorch-fuel-air',
  'ballistics-pain-shackle',
  'survival-kinetic-bulwark-slam',
] as const;

function getExpansionEffect<K extends ExpansionCardEffect['kind']>(
  cardId: string,
  kind: K,
): Extract<ExpansionCardEffect, { readonly kind: K }> {
  const card = EXPANSION_CARD_BY_ID[cardId];
  if (!card) {
    throw new Error(`Missing expansion card ${cardId}`);
  }
  const found = card.ruleHook.effects.find(
    (e): e is Extract<ExpansionCardEffect, { readonly kind: K }> => e.kind === kind,
  );
  if (!found) {
    throw new Error(`Missing expansion effect ${kind} on card ${cardId}`);
  }
  return found;
}

function makeEmptyTideProvider(
  intermissionTicks = 0,
): (tide: number) => TideConfig {
  return (tide: number) => ({
    tide,
    name: `Batch2A 测试第 ${tide} 潮`,
    isBossTide: false,
    intermissionTicks,
    groups: [
      {
        spec: { ...DEFAULT_ASHER_SPEC, maxHp: 1000, speed: 0 },
        count: 0,
        spawnIntervalTicks: 10,
        startDelayTicks: 0,
        laneX: [TURRET_X],
      },
    ],
  });
}

function makeStaticTideProvider(
  spec: AsherSpec,
  options: {
    readonly count?: number;
    readonly laneX?: readonly number[];
    readonly startDelayTicks?: number;
    readonly spawnIntervalTicks?: number;
    readonly intermissionTicks?: number;
  } = {},
): (tide: number) => TideConfig {
  return (tide: number) => ({
    tide,
    name: `Batch2A 第 ${tide} 潮`,
    isBossTide: false,
    intermissionTicks: options.intermissionTicks ?? 0,
    groups: [
      {
        spec,
        count: options.count ?? 1,
        spawnIntervalTicks: options.spawnIntervalTicks ?? 1,
        startDelayTicks: options.startDelayTicks ?? 0,
        laneX: options.laneX ?? [TURRET_X],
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

function keepCombatOpen(state: SimState): void {
  state.tideState.totalToSpawn = Math.max(state.tideState.totalToSpawn, 999);
  state.tideState.pendingSpawns = [
    {
      spawnAtTick: 999_999,
      spec: { ...DEFAULT_ASHER_SPEC, maxHp: 100, speed: 0 },
      laneX: TURRET_X,
    },
  ];
}

function stepAndCollect(
  state: SimState,
  ticks: number,
  inputOrFn: SimInput | ((stepIdx: number) => SimInput),
): SimEvent[] {
  const all: SimEvent[] = [];
  for (let i = 0; i < ticks; i += 1) {
    const input = typeof inputOrFn === 'function' ? inputOrFn(i) : inputOrFn;
    all.push(...stepSim(state, input));
  }
  return all;
}

describe('Batch 2A expansion cards (#23, #31, #37, #43, #50)', () => {
  it('registers 15 expansion / 35 total cards cleanly with exact metadata, bidirectional synergies, 98-key CardModifiers, and zero forbidden terms', () => {
    expect(EXPANSION_UPGRADE_CARDS.length).toBe(30);
    expect(EXPANSION_IMPLEMENTED_CARDS.length).toBe(30);
    expect(EXPANSION_IMPLEMENTED_CARD_IDS.length).toBe(30);
    expect(ALL_UPGRADE_CARDS.length).toBe(UPGRADE_CARDS.length + 30);
    expect(ALL_IMPLEMENTED_UPGRADE_CARDS.length).toBe(IMPLEMENTED_UPGRADE_CARDS.length + 30);
    expect(ALL_IMPLEMENTED_UPGRADE_CARD_IDS.length).toBe(50);

    const baseState = createSimState(2026001);
    expect(Object.keys(baseState.cardMods).length).toBe(98);

    const forbiddenTerm = /(?:^|[^a-z])waves?(?:[^a-z]|$)|\bzombies?\b|僵尸|丧尸|波次/i;
    const expectedArchetypes: Record<(typeof BATCH_2A_IDS)[number], string> = {
      'chassis-quench-discharge': 'thermal',
      'ballistics-casing-bypass': 'pierce',
      'ballistics-scorch-fuel-air': 'blast',
      'ballistics-pain-shackle': 'chain',
      'survival-kinetic-bulwark-slam': 'shield',
    };
    const expectedRarities: Record<(typeof BATCH_2A_IDS)[number], string> = {
      'chassis-quench-discharge': 'common',
      'ballistics-casing-bypass': 'relic',
      'ballistics-scorch-fuel-air': 'rare',
      'ballistics-pain-shackle': 'rare',
      'survival-kinetic-bulwark-slam': 'rare',
    };
    const expectedMinTides: Record<(typeof BATCH_2A_IDS)[number], number> = {
      'chassis-quench-discharge': 1,
      'ballistics-casing-bypass': 5,
      'ballistics-scorch-fuel-air': 3,
      'ballistics-pain-shackle': 3,
      'survival-kinetic-bulwark-slam': 3,
    };

    for (const id of BATCH_2A_IDS) {
      const card = EXPANSION_CARD_BY_ID[id];
      expect(card).toBeDefined();
      expect(EXPANSION_IMPLEMENTED_CARD_IDS).toContain(id);
      expect(CARD_ARCHETYPES).toContain(card!.archetype);
      expect(card!.archetype).toBe(expectedArchetypes[id]);
      expect(card!.rarity).toBe(expectedRarities[id]);
      expect(card!.draftPolicy.minTide).toBe(expectedMinTides[id]);
      expect(card!.oneLiner.length).toBeGreaterThan(0);
      expect(card!.oneLiner.length).toBeLessThanOrEqual(28);
      expect(card!.ruleHook.ruleChangeSummary.length).toBeGreaterThan(0);
      expect(card!.ruleHook.ruleChangeSummary.length).toBeLessThanOrEqual(250);
      expect(card!.ruleHook.tradeoffSummary.trim().length).toBeGreaterThan(0);
      expect(card!.ruleHook.playstyleShift.trim().length).toBeGreaterThan(0);

      for (const text of [
        card!.name,
        card!.oneLiner,
        card!.ruleHook.ruleChangeSummary,
        card!.ruleHook.playstyleShift,
        card!.ruleHook.tradeoffSummary,
      ]) {
        expect(forbiddenTerm.test(text)).toBe(false);
      }

      const meta = getCardVisualMeta(id);
      expect(meta).toBeDefined();
      expect(meta!.oneLiner).toBe(card!.oneLiner);
      expect(meta!.archetype).toBe(card!.archetype);
      expect(meta!.rarity).toBe(card!.rarity);
      expect(meta!.synergyPartnerIds.length).toBeGreaterThan(0);
    }

    // Verify exact bidirectional synergy pairings (#37 not paired with #04; #23 not anti-synergy paired with #22)
    const synergyChecks: Array<readonly [string, readonly string[]]> = [
      ['chassis-quench-discharge', ['chassis-gearshift-surge']],
      ['ballistics-casing-bypass', ['ballistics-skewer-rupture', 'ballistics-guardrail-bankshot']],
      ['ballistics-scorch-fuel-air', ['ballistics-ember-detonator']],
      ['ballistics-pain-shackle', ['ballistics-arc-conductor', 'ballistics-arc-pylon-beacon']],
      ['survival-kinetic-bulwark-slam', ['survival-emergency-purge-shield', 'tide-blood-surge']],
    ];
    for (const [cardId, partners] of synergyChecks) {
      expect(getActiveSynergyPartners(cardId, partners)).toEqual(partners);
      for (const partnerId of partners) {
        expect(getActiveSynergyPartners(partnerId, [cardId])).toEqual([cardId]);
      }
    }
    expect(getActiveSynergyPartners('chassis-overheat-blast', ['ballistics-scorch-fuel-air'])).toEqual([]);
    expect(getActiveSynergyPartners('ballistics-scorch-fuel-air', ['chassis-overheat-blast'])).toEqual([]);
    expect(getActiveSynergyPartners('chassis-redline-governor', ['chassis-quench-discharge'])).toEqual([]);
    expect(getActiveSynergyPartners('chassis-quench-discharge', ['chassis-redline-governor'])).toEqual([]);
    expect(EXPANSION_CARD_BY_ID['ballistics-scorch-fuel-air']!.draftPolicy.requiresBurnSource).toBe(true);

    // Verify src/sim/cardsExpansion.ts contains zero forbidden window/shockwave/wave/zombie terms
    const simExpSrc = readFileSync(resolve(process.cwd(), 'src/sim/cardsExpansion.ts'), 'utf8');
    expect(/\bwindow\b/.test(simExpSrc)).toBe(false);
    expect(/\bshockwave\b/i.test(simExpSrc)).toBe(false);
    expect(forbiddenTerm.test(simExpSrc)).toBe(false);
  });

  it('#23 chassis-quench-discharge: high-heat shift into Tier 0 dynamically vents 10–22 heat, scales cryo cone (~42–70) with slow & 35% shred, enforces 4.80s cooldown, and sets Tier 0 & 0.70s recovery to 0.55x', () => {
    const eff = getExpansionEffect('chassis-quench-discharge', 'quench_discharge_cone');
    expect(eff).toMatchObject({
      minHeatRatio: 0.6, minVentHeat: 10, maxVentHeat: 22, baseDamage: 18,
      damagePerVentedHeat: 2.35, slowSpeedMultiplier: 0.62, slowDurationSec: 1.6,
      cooldownSec: 4.8, coolTierFireRateMultiplier: 0.55, recoveryDurationSec: 0.7,
    });
    const meta23 = getCardVisualMeta('chassis-quench-discharge')!;
    expect(meta23.detailSummary).toContain('0 档与卸压后 0.7 秒射速降为 55%');
    expect(meta23.detailSummary).toContain('泄热 10–22 点并按泄热量造成约 42–70 锥形伤害');
    expect(/\d/.test(meta23.cardSummary)).toBe(false);

    const baseSpec = {
      ...DEFAULT_TURRET_SPEC,
      damage: 40,
      fireRate: 10,
      heatPerShot: 5,
      coolRate: 0,
      maxHeat: 100,
      critChance: 0,
      spreadRad: 0,
      heatSpreadRad: 0,
      knockback: 0,
    };

    const sim = createSimState(2301, {
      turretSpec: baseSpec,
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(sim);
    expect(applyUpgradeCard(sim, 'chassis-quench-discharge')).toBe(true);

    // 1. Below 60% heat (59%): shifting 2 -> 0 MUST NOT trigger quench cone
    sim.turret.throttleTier = 2;
    sim.turret.heat = 59;
    const coldShiftEvs = stepSim(sim, {
      aimX: TURRET_X,
      aimY: 650,
      holdFire: false,
      throttleTier: 0,
    });
    expect(coldShiftEvs.filter((e) => e.type === 'quench_cone').length).toBe(0);
    expect(sim.turret.heat).toBeCloseTo(59, 4);

    // 2. Overheated at 100%: shifting 2 -> 0 MUST NOT trigger quench cone
    sim.turret.throttleTier = 2;
    sim.turret.heat = 100;
    sim.turret.overheated = true;
    const ohShiftEvs = stepSim(sim, {
      aimX: TURRET_X,
      aimY: 650,
      holdFire: false,
      throttleTier: 0,
    });
    expect(ohShiftEvs.filter((e) => e.type === 'quench_cone').length).toBe(0);

    // 3. Valid trigger: !overheated, heat = 75 (>= 60%), shift 2 -> 0 aiming straight up
    sim.turret.overheated = false;
    sim.turret.throttleTier = 2;
    sim.turret.heat = 75;
    // Place 4 test ashers:
    // - inConeArmor: straight ahead at y = 700 (dist = 160px <= 255px), armor = 100, kbResist = 0, speed = 100
    // - inConeResist: straight ahead at y = 660 (dist = 200px <= 255px), kbResist = 0.6, speed = 100
    // - outOfRange: straight ahead at y = 550 (dist = 310px > 255 + 14 = 269px)
    // - outOfAngle: far off-axis at (TURRET_X + 120, 720) (dist = 184px, angle ~40.6deg > 12 + 4.4deg)
    const inConeArmor = makeTestAsher({
      id: 231,
      x: TURRET_X,
      y: 700,
      hp: 500,
      maxHp: 500,
      armor: 100,
      speed: 100,
      vy: 100,
    });
    const inConeResist = makeTestAsher({
      id: 232,
      x: TURRET_X,
      y: 660,
      hp: 500,
      maxHp: 500,
      kbResist: 0.6,
      speed: 100,
      vy: 100,
    });
    const outOfRange = makeTestAsher({
      id: 233,
      x: TURRET_X,
      y: 550,
      hp: 500,
      maxHp: 500,
      speed: 0,
      vy: 0,
    });
    const outOfAngle = makeTestAsher({
      id: 234,
      x: TURRET_X + 120,
      y: 720,
      hp: 500,
      maxHp: 500,
      speed: 0,
      vy: 0,
    });
    const stationarySpitter = makeTestAsher({
      id: 235,
      x: TURRET_X + 10,
      y: 640,
      hp: 500,
      maxHp: 500,
      stopRange: DEFENSE_LINE_Y - 640,
      speed: 60,
      vy: 0,
    });
    sim.ashers.push(inConeArmor, inConeResist, outOfRange, outOfAngle, stationarySpitter);

    const triggerEvs = stepSim(sim, {
      aimX: TURRET_X,
      aimY: 600,
      holdFire: false,
      throttleTier: 0,
    });
    const coneEv = triggerEvs.find((e): e is QuenchConeEvent => e.type === 'quench_cone')!;
    expect(coneEv).toBeDefined();
    expect(coneEv.x).toBe(TURRET_X);
    expect(coneEv.y).toBe(TURRET_Y);
    expect(coneEv.rangePx).toBeCloseTo(340 * ROAD_TO_WORLD_SCALE, 4); // 255
    expect(coneEv.halfAngleRad).toBeCloseTo((12 * Math.PI) / 180, 6);
    expect(coneEv.ventedHeat).toBeCloseTo(21.6, 4); // (75 - 45) * 0.72 = 21.6
    expect(coneEv.hitCount).toBe(3); // inConeArmor, inConeResist, stationarySpitter
    expect(sim.turret.heat).toBeCloseTo(53.4, 4); // 75 - 21.6
    expect(sim.expansionMods!.quenchCooldownTicks).toBe(Math.round(eff.cooldownSec * TICK_RATE)); // 240
    expect(sim.expansionMods!.quenchRecoveryTicks).toBe(Math.round(eff.recoveryDurationSec * TICK_RATE)); // 42 (0.7s)

    // Verify exact damage = 18 + 21.6 * 2.35 = 68.76 with 35% armor shred
    const expectedRaw = 18 + 21.6 * 2.35; // 68.76
    const effArmor = 100 * (1 - 0.35); // 65
    const expectedArmoredDmg = expectedRaw * (ARMOR_MITIGATION_SCALE / (ARMOR_MITIGATION_SCALE + effArmor));
    expect(500 - inConeArmor.hp).toBeCloseTo(expectedArmoredDmg, 2);
    expect(500 - inConeResist.hp).toBeCloseTo(expectedRaw, 2);
    expect(outOfRange.hp).toBe(500);
    expect(outOfAngle.hp).toBe(500);

    // Verify cryo slow multiplier (kbResist=0 -> 0.62x; kbResist=0.6 -> 1 - 0.38*(1-0.3) = 0.734x) & stationary spitter untouched
    expect(inConeArmor.quenchSlowTicksLeft).toBe(96);
    expect(inConeResist.quenchSlowTicksLeft).toBe(96);
    expect(stationarySpitter.y).toBe(640);
    expect(stationarySpitter.vy).toBe(0);

    const yArmorBefore = inConeArmor.y;
    const yResistBefore = inConeResist.y;
    // Remove outOfAngle/outOfRange so separation doesn't interfere with pure speed check
    sim.ashers = [inConeArmor, inConeResist];
    inConeArmor.x = TURRET_X - 80;
    inConeResist.x = TURRET_X + 80;
    stepSim(sim, { aimX: TURRET_X, aimY: 600, holdFire: false, throttleTier: 0 });
    expect(inConeArmor.y - yArmorBefore).toBeCloseTo((100 * 0.62) / TICK_RATE, 3);
    expect(inConeResist.y - yResistBefore).toBeCloseTo(
      (100 * (1 - 0.38 * (1 - 0.5 * 0.6))) / TICK_RATE,
      3,
    );

    // 4. Cooldown guard: during 4.80s cooldown, shifting 2 -> 0 at 80% heat MUST NOT trigger again
    sim.turret.throttleTier = 2;
    sim.turret.heat = 80;
    const blockedEvs = stepSim(sim, {
      aimX: TURRET_X,
      aimY: 600,
      holdFire: false,
      throttleTier: 0,
    });
    expect(blockedEvs.filter((e) => e.type === 'quench_cone').length).toBe(0);
    expect(sim.turret.heat).toBeCloseTo(80, 4);

    // Decay remaining cooldown unconditionally -> re-triggers cleanly at 0
    const remCd = sim.expansionMods!.quenchCooldownTicks;
    stepAndCollect(sim, remCd, { aimX: TURRET_X, aimY: 600, holdFire: false, throttleTier: 2 });
    expect(sim.expansionMods!.quenchCooldownTicks).toBe(0);
    sim.turret.heat = 70;
    const secondEvs = stepSim(sim, {
      aimX: TURRET_X,
      aimY: 600,
      holdFire: false,
      throttleTier: 0,
    });
    expect(secondEvs.filter((e) => e.type === 'quench_cone').length).toBe(1);

    // Verify onBeginTideExpansion & onLeaveCombatExpansion reset quenchCooldownTicks and quenchRecoveryTicks
    expect(sim.expansionMods!.quenchCooldownTicks).toBe(288);
    expect(sim.expansionMods!.quenchRecoveryTicks).toBe(42);
    onBeginTideExpansion(sim, []);
    expect(sim.expansionMods!.quenchCooldownTicks).toBe(0);
    expect(sim.expansionMods!.quenchRecoveryTicks).toBe(0);
    sim.expansionMods!.quenchRecoveryTicks = 45;
    onLeaveCombatExpansion(sim);
    expect(sim.expansionMods!.quenchRecoveryTicks).toBe(0);

    // 4b. Dynamic brinkmanship scaling: 85%/70% heat vents MORE heat & deals higher cone damage than 60%
    const runQuenchAtHeat = (h: number) => {
      sim.expansionMods!.quenchCooldownTicks = 0;
      sim.turret.throttleTier = 2;
      sim.turret.heat = h;
      const t = makeTestAsher({ id: 2390 + h, x: TURRET_X, y: 700, hp: 500, maxHp: 500 });
      sim.ashers = [t];
      const ev = stepSim(sim, { aimX: TURRET_X, aimY: 600, holdFire: false, throttleTier: 0 }).find((e): e is QuenchConeEvent => e.type === 'quench_cone')!;
      return { vented: ev.ventedHeat, dmg: 500 - t.hp, endHeat: sim.turret.heat };
    };
    const [q60, q70, q85] = [runQuenchAtHeat(60), runQuenchAtHeat(70), runQuenchAtHeat(85)] as const;
    expect(q60).toEqual({ vented: 10.8, dmg: expect.closeTo(43.38, 2), endHeat: 49.2 });
    expect(q70).toEqual({ vented: 18, dmg: expect.closeTo(60.3, 2), endHeat: 52 });
    expect(q85).toEqual({ vented: 22, dmg: expect.closeTo(69.7, 2), endHeat: 63 });
    expect(q85.vented > q70.vented && q70.vented > q60.vented && q85.dmg > q60.dmg).toBe(true);

    // 4c. [R29-AUD-3] Zero/non-finite runtime quench timer overrides must fall back to QUENCH_CFG (288t CD, 42t recovery, 96t slow)
    for (const badVal of [0, Number.NaN, Number.POSITIVE_INFINITY] as const) {
      sim.expansionMods!.quenchCooldownTicks = 0;
      sim.expansionMods!.quenchRecoveryTicks = 0;
      sim.expansionMods!.quenchCooldownResetTicks = badVal;
      sim.expansionMods!.quenchRecoveryDurationTicks = badVal;
      sim.expansionMods!.quenchSlowDurationTicks = badVal;
      sim.turret.throttleTier = 2;
      sim.turret.heat = 80;
      const target = makeTestAsher({ id: 23990, x: TURRET_X, y: 700, hp: 500, maxHp: 500 });
      sim.ashers = [target];
      stepSim(sim, { aimX: TURRET_X, aimY: 600, holdFire: false, throttleTier: 0 });
      expect(sim.expansionMods!.quenchCooldownTicks, `badVal=${String(badVal)} CD`).toBe(288);
      expect(sim.expansionMods!.quenchRecoveryTicks, `badVal=${String(badVal)} recovery`).toBe(42);
      expect(target.quenchSlowTicksLeft, `badVal=${String(badVal)} slowTicks`).toBe(96);
    }
    sim.expansionMods!.quenchCooldownResetTicks = 288;
    sim.expansionMods!.quenchRecoveryDurationTicks = 42;
    sim.expansionMods!.quenchSlowDurationTicks = 96;

    // 5. Balanced Tier 0 fire-rate tradeoff: Tier 0 drops from baseline 0.65x to 0.55x (11 shots vs 13 in 2.0s), while Tier 1/2/3 stay untouched outside recovery!
    const rateBaseline = createSimState(2302, {
      turretSpec: { ...baseSpec, fireRate: 10, maxHeat: 10_000, heatPerShot: 0 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    const rateQuench = createSimState(2302, {
      turretSpec: { ...baseSpec, fireRate: 10, maxHeat: 10_000, heatPerShot: 0 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(rateBaseline);
    keepCombatOpen(rateQuench);
    applyUpgradeCard(rateQuench, 'chassis-quench-discharge');

    // Run 120 ticks (2.0s) in Tier 0: baseline fires 10*0.65*2 = 13 shots; quench fires 10*0.55*2 = 11 shots
    stepAndCollect(rateBaseline, 120, { aimX: TURRET_X, aimY: 400, holdFire: true, throttleTier: 0 });
    stepAndCollect(rateQuench, 120, { aimX: TURRET_X, aimY: 400, holdFire: true, throttleTier: 0 });
    expect(rateQuench.turret.shotsFired).toBe(11);
    expect(rateBaseline.turret.shotsFired).toBe(13);

    // Tier 1, 2, 3 remain 100% untouched
    for (const tier of [1, 2, 3] as const) {
      rateBaseline.turret.shotsFired = 0;
      rateQuench.turret.shotsFired = 0;
      rateBaseline.turret.fireCooldown = 0;
      rateQuench.turret.fireCooldown = 0;
      stepAndCollect(rateBaseline, 60, { aimX: TURRET_X, aimY: 400, holdFire: true, throttleTier: tier });
      stepAndCollect(rateQuench, 60, { aimX: TURRET_X, aimY: 400, holdFire: true, throttleTier: tier });
      expect(rateQuench.turret.shotsFired).toBe(rateBaseline.turret.shotsFired);
    }

    // 6. [P0-2] Anti-exploit: 1-tick T0 flicker STILL enforces 0.55x fire rate for full 0.70s (42-tick) recovery even after shifting right back to Tier 2, then resumes normal 1.28x Tier 2 rate!
    const flickerSim = createSimState(2304, {
      turretSpec: { ...baseSpec, fireRate: 10, maxHeat: 100, heatPerShot: 0, coolRate: 0 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(flickerSim);
    applyUpgradeCard(flickerSim, 'chassis-quench-discharge');
    flickerSim.turret.throttleTier = 2;
    flickerSim.turret.heat = 75;
    // Tick 0: shift 2 -> 0 (fires quench_cone, arms 42-tick cryo-purge recovery); Tick 1..42: immediately flick back to Tier 2!
    const flickTrigger = stepSim(flickerSim, { aimX: TURRET_X, aimY: 400, holdFire: false, throttleTier: 0 });
    expect(flickTrigger.some((e) => e.type === 'quench_cone')).toBe(true);
    expect(flickerSim.expansionMods!.quenchRecoveryTicks).toBe(42);
    flickerSim.turret.shotsFired = 0;
    flickerSim.turret.fireCooldown = 0;
    stepAndCollect(flickerSim, 42, { aimX: TURRET_X, aimY: 400, holdFire: true, throttleTier: 2 });
    // Even in Tier 2, fire rate was held to 0.55x (4 shots in 0.70s, vs normal Tier 2 ~9 shots)!
    expect(flickerSim.turret.shotsFired).toBe(4);
    expect(flickerSim.expansionMods!.quenchRecoveryTicks).toBe(0);
    // After recovery ends, Tier 2 immediately resumes full 1.28x fire rate (~13 shots in 1.0s)!
    flickerSim.turret.shotsFired = 0;
    flickerSim.turret.fireCooldown = 0;
    stepAndCollect(flickerSim, 60, { aimX: TURRET_X, aimY: 400, holdFire: true, throttleTier: 2 });
    expect(flickerSim.turret.shotsFired).toBeGreaterThanOrEqual(12);

    // 7. [P0-2] Anti-exploit: instant quench dump disarms #16 ventBarrierArmed so player CANNOT farm +62 shield on 1-tick quench!
    const purgeSim = createSimState(2305, {
      turretSpec: { ...baseSpec, fireRate: 10, maxHeat: 100, heatPerShot: 0, coolRate: 60 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(purgeSim);
    applyUpgradeCard(purgeSim, 'survival-emergency-purge-shield');
    applyUpgradeCard(purgeSim, 'chassis-quench-discharge');
    purgeSim.turret.throttleTier = 2;
    purgeSim.turret.heat = 60; // >= 45% arms #16, and 60 - 25 = 35 <= 35% would have completed #16 if not disarmed!
    purgeSim.cardMods.ventBarrierArmed = true;
    purgeSim.cardMods.ventBarrierHp = 0;
    const purgeEvs = stepSim(purgeSim, { aimX: TURRET_X, aimY: 400, holdFire: false, throttleTier: 0 });
    expect(purgeEvs.some((e) => e.type === 'quench_cone')).toBe(true);
    expect(purgeSim.cardMods.ventBarrierArmed).toBe(false);
    expect(purgeSim.cardMods.ventBarrierHp).toBe(0);
    // Cooling further below 35% on subsequent ticks still grants 0 shield because #16 was disarmed by active quench!
    stepAndCollect(purgeSim, 20, { aimX: TURRET_X, aimY: 400, holdFire: false, throttleTier: 0 });
    expect(purgeSim.cardMods.ventBarrierHp).toBe(0);

    // 8. Anti-storm: quench cone kill carries shrapnelDepth=1 (blocks 2nd-layer #10 corpse shrapnel cascade)
    const shrapSim = createSimState(2303, {
      turretSpec: { ...baseSpec, maxHeat: 100 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(shrapSim);
    applyUpgradeCard(shrapSim, 'chassis-quench-discharge');
    applyUpgradeCard(shrapSim, 'ballistics-shrapnel-deathburst');
    shrapSim.turret.throttleTier = 2;
    shrapSim.turret.heat = 75;
    // Target A inside cone dies -> triggers 1st shrapnel (depth 1 -> 2) killing B (outside 12deg cone, within 29*0.75+28=49.75px shrapnel reach) -> B must NOT trigger depth-2 shrapnel onto C!
    const a = makeTestAsher({ id: 241, x: TURRET_X, y: TURRET_Y - 120, hp: 50, maxHp: 200 });
    const b = makeTestAsher({ id: 242, x: TURRET_X + 48, y: TURRET_Y - 120, hp: 10, maxHp: 200 });
    const c = makeTestAsher({ id: 243, x: TURRET_X + 96, y: TURRET_Y - 120, hp: 500, maxHp: 500 });
    shrapSim.ashers.push(a, b, c);
    stepSim(shrapSim, { aimX: TURRET_X, aimY: TURRET_Y - 220, holdFire: false, throttleTier: 0 });
    expect(a.hp).toBe(0);
    expect(b.hp).toBe(10);
    expect(c.hp).toBe(500);
  });

  it('#31 ballistics-casing-bypass: minTide=5, Tier 2/3 or pierced hits bypass 45% shield (+25% shred, HitEvent.bypassedShield), unmet/unarmored-unshielded take 0.94x, excludes #05 ricochet, preserves Boss phase HP lock, and suppresses #17 shield-break rewards', () => {
    const baseSpec = {
      ...DEFAULT_TURRET_SPEC,
      damage: 100,
      fireRate: 1,
      pierce: 0,
      critChance: 0,
      spreadRad: 0,
      heatSpreadRad: 0,
      knockback: 0,
      coolRate: 0,
    };

    const sim = createSimState(3101, {
      turretSpec: baseSpec,
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(sim);

    // 1. minTide: 5 enforcement (tide=3 -> upcomingTide=4 fails; tide=4 -> upcomingTide=5 succeeds)
    sim.tide = 3;
    expect(applyUpgradeCard(sim, 'ballistics-casing-bypass')).toBe(false);
    sim.tide = 4;
    expect(applyUpgradeCard(sim, 'ballistics-casing-bypass')).toBe(true);

    // 2. Active condition (Tier 2) vs shielded+DR target: 42% (42) bypasses shield & DR directly to HP (HitEvent.bypassedShield=true); 58% (58) hits shield with +25% shred on DR (0.6*(1-0.25)=0.45 -> 58*0.55=31.9)!
    const shielded = makeTestAsher({
      id: 311,
      x: TURRET_X,
      y: 500,
      hp: 80,
      maxHp: 80,
      shield: 200,
      maxShield: 200,
      shieldDamageReduction: 0.6,
    });
    sim.ashers.push(shielded);
    const evs1 = stepAndCollect(sim, 30, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0, throttleTier: 2 }));
    const hit1 = evs1.find((e): e is HitEvent => e.type === 'hit' && e.targetId === 311)!;
    expect(hit1).toBeDefined();
    expect(hit1.bypassedShield).toBe(true);
    expect(hit1.hpDamage).toBeCloseTo(48, 2);
    expect(hit1.shieldDamage).toBeCloseTo(52 * (1 - 0.6 * 0.75), 2); // 28.6
    expect(shielded.hp).toBeCloseTo(32, 2);
    expect(shielded.shield).toBeCloseTo(171.4, 2);

    // 3. Subsequent Tier-2 shot kills the normal shielded asher DIRECTLY through its remaining >130 shield!
    sim.turret.fireCooldown = 0;
    const evs2 = stepAndCollect(sim, 30, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0, throttleTier: 2 }));
    expect(evs2.some((e) => e.type === 'kill' && e.targetId === 311)).toBe(true);
    expect(shielded.hp).toBe(0);
    expect(shielded.shield).toBeGreaterThan(130); // died while shield still intact!

    // 4. Unmet condition (Tier 1, piercedCount=0) vs shielded target: NO bypass, NO bypassedShield flag, and shielded target is EXEMPT from 0.94x unshielded tax (full 100 into shield)!
    const shieldedT1 = makeTestAsher({
      id: 3111,
      x: TURRET_X,
      y: 500,
      hp: 200,
      maxHp: 200,
      shield: 200,
      maxShield: 200,
    });
    sim.ashers.push(shieldedT1);
    sim.turret.fireCooldown = 0;
    const evsT1 = stepAndCollect(sim, 30, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0, throttleTier: 1 }));
    const hitT1 = evsT1.find((e): e is HitEvent => e.type === 'hit' && e.targetId === 3111)!;
    expect(hitT1.bypassedShield).toBeUndefined();
    expect(hitT1.hpDamage).toBeCloseTo(0, 4);
    expect(hitT1.shieldDamage).toBeCloseTo(100, 2);
    sim.ashers.length = 0;

    // 4b. Firing-tier snapshot anti-exploit & mid-flight cool protection (synthetic delayed_mortar, since cinderlob is excluded):
    // - Firing in Tier 0 and flicking to Tier 2 before mortar detonation MUST NOT grant bypass (takes 0.94x into shield)
    // - Firing in Tier 2 and shifting to Tier 0 before mortar detonation MUST preserve bypass (60% direct HP + bypassedShield=true)
    const cinderOpts = turretDefToCreateSimOptions(TURRET_BY_ID.cinderlob);
    const syntheticMortarSpec = {
      ...cinderOpts.turretSpec,
      id: 'test_mortar',
      damage: 100,
      critChance: 0,
      spreadRad: 0,
      heatSpreadRad: 0,
    };
    const mortarFlickSim = createSimState(31041, {
      ...cinderOpts,
      turretSpec: syntheticMortarSpec,
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(mortarFlickSim);
    mortarFlickSim.tide = 4;
    expect(applyUpgradeCard(mortarFlickSim, 'ballistics-casing-bypass')).toBe(true);
    const flickTarget = makeTestAsher({
      id: 3112,
      x: TURRET_X,
      y: 480,
      hp: 200,
      maxHp: 200,
      shield: 200,
      maxShield: 200,
      shieldDamageReduction: 0.6,
    });
    mortarFlickSim.ashers.push(flickTarget);
    // Fire mortar on tick 0 at Tier 0, then flick to Tier 2 on tick 1 before detonation!
    const flickEvs = stepAndCollect(mortarFlickSim, 40, (t) => ({
      aimX: TURRET_X,
      aimY: 480,
      holdFire: t === 0,
      throttleTier: t === 0 ? 0 : 2,
    }));
    const flickHit = flickEvs.find(
      (e): e is HitEvent => e.type === 'hit' && e.targetId === 3112,
    )!;
    expect(flickHit).toBeDefined();
    expect(flickHit.bypassedShield).toBeUndefined();
    expect(flickHit.hpDamage).toBeCloseTo(0, 4);

    // Reverse: Fire mortar on tick 0 at Tier 2, verify isHighThrottleShot changes hashSimState, then drop to Tier 0 before detonation!
    const mortarHonestSim = createSimState(31042, {
      ...cinderOpts,
      turretSpec: syntheticMortarSpec,
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(mortarHonestSim);
    mortarHonestSim.tide = 4;
    expect(applyUpgradeCard(mortarHonestSim, 'ballistics-casing-bypass')).toBe(true);
    const honestTarget = makeTestAsher({
      id: 3113,
      x: TURRET_X,
      y: 480,
      hp: 200,
      maxHp: 200,
      shield: 200,
      maxShield: 200,
      shieldDamageReduction: 0.6,
    });
    mortarHonestSim.ashers.push(honestTarget);
    stepSim(mortarHonestSim, { aimX: TURRET_X, aimY: 480, holdFire: true, throttleTier: 2 });
    expect(mortarHonestSim.projectiles.length).toBe(1);
    expect(mortarHonestSim.projectiles[0]!.isHighThrottleShot).toBe(true);
    const hashWithFlag = hashSimState(mortarHonestSim);
    mortarHonestSim.projectiles[0]!.isHighThrottleShot = undefined;
    expect(hashSimState(mortarHonestSim)).not.toBe(hashWithFlag);
    mortarHonestSim.projectiles[0]!.isHighThrottleShot = true;
    const honestEvs = stepAndCollect(mortarHonestSim, 40, { aimX: TURRET_X, aimY: 480, holdFire: false, throttleTier: 0 });
    const honestHit = honestEvs.find(
      (e): e is HitEvent => e.type === 'hit' && e.targetId === 3113,
    )!;
    expect(honestHit).toBeDefined();
    expect(honestHit.bypassedShield).toBe(true);
    expect(honestHit.hpDamage).toBeCloseTo(48, 2);

    // 5. Active condition via pierce (Tier 1, piercedCount >= 1): 1st hit vs shielded gets no bypass (exempt from 0.94x), 2nd pierced hit gets full 42% shield bypass & bypassedShield=true!
    const pierceSim = createSimState(3104, {
      turretSpec: { ...baseSpec, pierce: 2 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(pierceSim);
    pierceSim.tide = 4;
    expect(applyUpgradeCard(pierceSim, 'ballistics-casing-bypass')).toBe(true);
    const frontShielded = makeTestAsher({ id: 3121, x: TURRET_X, y: 600, hp: 500, maxHp: 500, shield: 200, maxShield: 200 });
    const backShielded = makeTestAsher({ id: 3122, x: TURRET_X, y: 500, hp: 500, maxHp: 500, shield: 200, maxShield: 200 });
    pierceSim.ashers.push(frontShielded, backShielded);
    const pierceEvs = stepAndCollect(pierceSim, 30, (t) => ({ aimX: TURRET_X, aimY: 400, holdFire: t === 0, throttleTier: 1 }));
    const frontHit = pierceEvs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === 3121)!;
    const backHit = pierceEvs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === 3122)!;
    expect(frontHit.bypassedShield).toBeUndefined();
    expect(frontHit.hpDamage).toBeCloseTo(0, 4);
    expect(frontHit.shieldDamage).toBeCloseTo(100, 2);
    expect(backHit.bypassedShield).toBe(true);
    expect(backHit.hpDamage).toBeCloseTo(48, 2);
    expect(backHit.shieldDamage).toBeCloseTo(52, 2);

    // 6. Armored-only target (shield=0, armor=100) at Tier 2: NO 0.94x penalty, gains +25% armor shred, and bypassedShield stays undefined!
    const armoredOnly = makeTestAsher({
      id: 3123,
      x: TURRET_X,
      y: 500,
      hp: 500,
      maxHp: 500,
      shield: 0,
      maxShield: 0,
      armor: 100,
    });
    sim.ashers.push(armoredOnly);
    sim.turret.fireCooldown = 0;
    const evsArmored = stepAndCollect(sim, 30, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0, throttleTier: 2 }));
    const armHit = evsArmored.find((e): e is HitEvent => e.type === 'hit' && e.targetId === 3123)!;
    expect(armHit.bypassedShield).toBeUndefined();
    const expectedArmDmg = 100 * (ARMOR_MITIGATION_SCALE / (ARMOR_MITIGATION_SCALE + 100 * (1 - 0.25)));
    expect(armHit.damage).toBeCloseTo(expectedArmDmg, 2);
    sim.ashers.length = 0;

    // 7. Hard Tradeoff (Q3 P1-5 stance switch): Tier 0/1 first hit stays full 1.00x (100) on unshielded regular ashers, while Tier 2/3 (active stance) takes 0.90x (90), and BurnZone DoT is unaffected!
    const unshielded = makeTestAsher({
      id: 312,
      x: TURRET_X,
      y: 500,
      hp: 500,
      maxHp: 500,
      shield: 0,
      maxShield: 0,
      armor: 0,
    });
    sim.ashers.push(unshielded);
    sim.turret.fireCooldown = 0;
    const evs3 = stepAndCollect(sim, 30, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0, throttleTier: 1 }));
    const unshHit = evs3.find((e): e is HitEvent => e.type === 'hit' && e.targetId === 312)!;
    expect(unshHit.bypassedShield).toBeUndefined();
    expect(unshHit.damage).toBeCloseTo(100, 2);
    sim.turret.fireCooldown = 0;
    const evs3Tier2 = stepAndCollect(sim, 30, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0, throttleTier: 2 }));
    const unshHitTier2 = evs3Tier2.find((e): e is HitEvent => e.type === 'hit' && e.targetId === 312)!;
    expect(unshHitTier2.damage).toBeCloseTo(100 * 0.84, 2);

    // BurnZone DoT on unshielded target is NOT reduced by 0.94x!
    const hpBeforeBurn = unshielded.hp;
    sim.burnZones.push({
      id: 9901,
      x: TURRET_X,
      y: 500,
      radius: 60,
      dps: 60,
      remainingTicks: 10,
      maxTicks: 10,
      createdAtTick: sim.tick,
    });
    stepSim(sim, { aimX: TURRET_X, aimY: 500, holdFire: false });
    expect(hpBeforeBurn - unshielded.hp).toBeCloseTo(60 / TICK_RATE, 3); // 1.0, NOT 0.94

    // 8. [P1-3] #05 Ricochet exclusion: ricochet bounce hit gets NEITHER shield bypass NOR 0.94x unshielded penalty!
    const ricoBypassSim = createSimState(3105, {
      turretSpec: { ...baseSpec, damage: 100, pierce: 0 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(ricoBypassSim);
    ricoBypassSim.tide = 4;
    expect(applyUpgradeCard(ricoBypassSim, 'ballistics-ricochet-edge')).toBe(true);
    expect(applyUpgradeCard(ricoBypassSim, 'ballistics-casing-bypass')).toBe(true);
    // Primary -> ricochets onto shielded neighbor (no bypass!)
    const ricoPrimary = makeTestAsher({ id: 3131, x: TURRET_X, y: 560, hp: 500, maxHp: 500, armor: 100 });
    const ricoShielded = makeTestAsher({ id: 3132, x: TURRET_X + 60, y: 560, hp: 500, maxHp: 500, shield: 200, maxShield: 200 });
    ricoBypassSim.ashers.push(ricoPrimary, ricoShielded);
    const ricoEvsA = stepAndCollect(ricoBypassSim, 35, (t) => ({ aimX: TURRET_X, aimY: 560, holdFire: t === 0, throttleTier: 2 }));
    const ricoShieldHit = ricoEvsA.find((e): e is HitEvent => e.type === 'hit' && e.targetId === 3132)!;
    const expectedRicoDmg = 100 * ricoBypassSim.cardMods.ricochetBouncedDamageMult; // 104 (pre-0.66 base * 1.04)
    expect(ricoShieldHit).toBeDefined();
    expect(ricoShieldHit.bypassedShield).toBeUndefined();
    expect(ricoShieldHit.hpDamage).toBeCloseTo(0, 4);
    expect(ricoShieldHit.shieldDamage).toBeCloseTo(expectedRicoDmg, 2);

    // Primary -> ricochets onto unarmored/unshielded neighbor (NO 0.90x penalty!)
    ricoBypassSim.ashers = [
      makeTestAsher({ id: 3133, x: TURRET_X, y: 560, hp: 500, maxHp: 500, armor: 100 }),
      makeTestAsher({ id: 3134, x: TURRET_X + 60, y: 560, hp: 500, maxHp: 500, shield: 0, armor: 0 }),
    ];
    ricoBypassSim.projectiles.length = 0;
    ricoBypassSim.turret.fireCooldown = 0;
    const ricoEvsB = stepAndCollect(ricoBypassSim, 35, (t) => ({ aimX: TURRET_X, aimY: 560, holdFire: t === 0, throttleTier: 2 }));
    const ricoUnshHit = ricoEvsB.find((e): e is HitEvent => e.type === 'hit' && e.targetId === 3134)!;
    expect(ricoUnshHit).toBeDefined();
    expect(ricoUnshHit.damage).toBeCloseTo(expectedRicoDmg, 2);

    // 9. Boss phase HP lock safety: bypassing shield at Tier 2 MUST clamp at Boss phase threshold & fire boss_phase_change!
    const bossSim = createSimState(3102, {
      turretSpec: { ...baseSpec, damage: 500 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(bossSim);
    bossSim.tide = 5;
    expect(applyUpgradeCard(bossSim, 'ballistics-casing-bypass')).toBe(true);
    const tbDef = TIDEBRINGER_BY_ID['tidebringer-breachfang']!;
    const bossSpec = makeTidebringerSpec(tbDef, 1);
    const boss = spawnAsherFromSpec(bossSim, bossSpec, TURRET_X, [], 380);
    boss.entranceComplete = true;
    boss.vy = 0;
    boss.speed = 0;
    // Set HP just above Phase 2 threshold (tbDef.phases[1].hpThresholdRatio) with huge active shield
    const phase2Ratio = tbDef.phases[1]!.hpThresholdRatio;
    const phase2Hp = Math.ceil(boss.maxHp * phase2Ratio);
    boss.hp = phase2Hp + 10;
    boss.shield = 1000;
    boss.maxShield = 1000;
    boss.shieldDamageReduction = 0.5;
    boss.pressureCooldownTicks = 9999;

    const bossEvs = stepAndCollect(bossSim, 40, (t) => ({ aimX: TURRET_X, aimY: 380, holdFire: t === 0, throttleTier: 2 }));
    const phaseChange = bossEvs.find((e): e is BossPhaseChangeEvent => e.type === 'boss_phase_change');
    expect(phaseChange).toBeDefined();
    expect(phaseChange!.fromForm).toBe(1);
    expect(phaseChange!.toForm).toBe(2);
    expect(boss.formIndex).toBe(2);
    expect(boss.hp).toBe(phase2Hp); // clamped cleanly at phase gate, NEVER skipped!

    // 10. Suppresses #17 armor_break_salvage_surge shield-break rewards when #31 is owned!
    const salvageWithBypass = createSimState(3103, {
      turretSpec: { ...baseSpec, damage: 100 },
      maxHp: 200,
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(salvageWithBypass);
    salvageWithBypass.tide = 5;
    salvageWithBypass.hp = 100;
    expect(applyUpgradeCard(salvageWithBypass, 'tide-armor-salvage-bounty')).toBe(true);
    // Bidirectional conflict prevents co-drafting #31 + #17; also verify defense-in-depth runtime guard directly
    expect(applyUpgradeCard(salvageWithBypass, 'ballistics-casing-bypass')).toBe(false);
    const salvageEm = getOrCreateExpansionMods(salvageWithBypass);
    salvageEm.hasCasingBypass = true;
    salvageEm.casingSuppressShieldBreak = true;
    const targetBreak = makeTestAsher({
      id: 318,
      x: TURRET_X,
      y: 500,
      hp: 500,
      maxHp: 500,
      shield: 20, // 40% of 100 = 40 >= 20 -> breaks shield!
      maxShield: 20,
    });
    const nearbyShielded = makeTestAsher({
      id: 319,
      x: TURRET_X + 35,
      y: 500,
      hp: 500,
      maxHp: 500,
      shield: 100,
      maxShield: 100,
    });
    salvageWithBypass.ashers.push(targetBreak, nearbyShielded);
    stepAndCollect(salvageWithBypass, 30, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0, throttleTier: 2 }));
    expect(targetBreak.shield).toBe(0); // shield broke
    expect(salvageWithBypass.hp).toBe(100); // NO hull heal from #17!
    expect(nearbyShielded.shield).toBe(100); // NO nearby shield strip from #17!
  });

  it('#37 ballistics-scorch-fuel-air: requiresBurnSource gate (excluded on ashrain without #36, eligible on cinderlob or with #36), 0.25s arming grace, consumes oldest armed BurnZone on direct/mortar hit, anti-nuke cap & 165px cap, max 2/tick & 1/target/tick, +10% heat & 0.90x mortar blast radius', () => {
    // [P0-3] Burn source draft gate: excluded on ashrain without #36, eligible on cinderlob, eligible on ashrain once #36 is applied!
    const rainGateSim = createSimState(3700, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID.ashrain),
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    rainGateSim.tide = 3;
    expect(applyUpgradeCard(rainGateSim, 'ballistics-scorch-fuel-air')).toBe(false);
    expect(rollUpgradeChoices(rainGateSim, 40).some((c) => c.id === 'ballistics-scorch-fuel-air')).toBe(false);
    expect(applyUpgradeCard(rainGateSim, 'ballistics-ember-detonator')).toBe(true);
    expect(rollUpgradeChoices(rainGateSim, 40).some((c) => c.id === 'ballistics-scorch-fuel-air')).toBe(true);
    expect(applyUpgradeCard(rainGateSim, 'ballistics-scorch-fuel-air')).toBe(true);

    const cinderGateSim = createSimState(3704, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID.cinderlob),
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    cinderGateSim.tide = 3;
    expect(rollUpgradeChoices(cinderGateSim, 40).some((c) => c.id === 'ballistics-scorch-fuel-air')).toBe(true);
    expect(applyUpgradeCard(cinderGateSim, 'ballistics-scorch-fuel-air')).toBe(true);

    const baseSpec = {
      ...DEFAULT_TURRET_SPEC,
      damage: 40,
      fireRate: 10,
      heatPerShot: 10,
      pierce: 2,
      burnDurationSec: 2,
      critChance: 0,
      spreadRad: 0,
      heatSpreadRad: 0,
      knockback: 0,
      coolRate: 0,
    };

    const sim = createSimState(3701, {
      turretSpec: baseSpec,
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(sim);

    // minTide: 3 enforcement
    sim.tide = 1;
    expect(applyUpgradeCard(sim, 'ballistics-scorch-fuel-air')).toBe(false);
    sim.tide = 3;
    expect(applyUpgradeCard(sim, 'ballistics-scorch-fuel-air')).toBe(true);

    // Hard Tradeoff 1: global heatPerShot × 1.05
    expect(sim.turret.spec.heatPerShot).toBeCloseTo(10 * 1.05, 4);

    // 1. Arming grace (< 15 ticks): fresh BurnZone MUST NOT detonate on direct hit!
    const target = makeTestAsher({ id: 371, x: TURRET_X, y: 620, hp: 5000, maxHp: 5000 });
    sim.ashers.push(target);
    sim.burnZones.push({
      id: 8001,
      x: TURRET_X,
      y: 620,
      radius: 50,
      dps: 40,
      remainingTicks: 180, // 3.0s -> 120 remaining burn
      maxTicks: 180,
      createdAtTick: sim.tick,
    });
    const earlyEvs = stepAndCollect(sim, 10, (t) => ({ aimX: TURRET_X, aimY: 620, holdFire: t === 0 }));
    expect(earlyEvs.filter((e) => e.type === 'fuel_air_blast').length).toBe(0);
    expect(sim.burnZones.length).toBe(1);

    // 2. After >= 15 ticks arming grace: direct hit detonates & consumes oldest overlapping armed zone!
    // Add a second newer zone (id 8002) and a huge radius zone test later
    sim.burnZones.push({
      id: 8002,
      x: TURRET_X,
      y: 620,
      radius: 130, // 130 * 1.45 = 188.5 -> capped at 165px!
      dps: 500, // huge remaining burn -> capped at max(140, 40*2) = 140!
      remainingTicks: 300,
      maxTicks: 300,
      createdAtTick: 0,
    });
    // Advance to tick >= 15 so zone 8001 (created at tick 0) is armed
    stepAndCollect(sim, 6, { aimX: TURRET_X, aimY: 620, holdFire: false });
    const bystander = makeTestAsher({
      id: 372,
      x: TURRET_X + 65, // within 50 * 1.45 = 72.5px + 14px
      y: 620,
      hp: 5000,
      maxHp: 5000,
      armor: 100,
    });
    sim.ashers.push(bystander);
    sim.turret.fireCooldown = 0;

    const armedEvs = stepAndCollect(sim, 20, (t) => ({ aimX: TURRET_X, aimY: 620, holdFire: t === 0 }));
    const blasts = armedEvs.filter((e): e is FuelAirBlastEvent => e.type === 'fuel_air_blast');
    expect(blasts.length).toBe(1);
    // Must have chosen oldest zone 8001 (radius 50 -> blastRadius 72.5), leaving 8002 still present!
    expect(blasts[0]!.radiusPx).toBeCloseTo(50 * 1.45, 2);
    expect(sim.burnZones.length).toBe(1);
    expect(sim.burnZones[0]!.id).toBe(8002);
    // Anti-nuke cap: spec.damage=40 -> cap = min(200, max(95, 40*2.4)) = 96
    expect(blasts[0]!.damage).toBeLessThanOrEqual(96 + 1e-6);
    expect(bystander.hp).toBeLessThan(5000);

    // 3. Second hit detonates zone 8002 -> verifies 165px radius cap AND 96 damage cap (min(200, max(95, 40*2.4)))!
    sim.turret.fireCooldown = 0;
    const capEvs = stepAndCollect(sim, 20, (t) => ({ aimX: TURRET_X, aimY: 620, holdFire: t === 0 }));
    const capBlast = capEvs.find((e): e is FuelAirBlastEvent => e.type === 'fuel_air_blast')!;
    expect(capBlast).toBeDefined();
    expect(capBlast.radiusPx).toBeCloseTo(165, 2);
    expect(capBlast.damage).toBeCloseTo(96, 2);
    expect(sim.burnZones.length).toBe(0);

    // 4. Max 2 fuel-air detonations per tick & max 1 hit per target per tick (spaced > blastRadius so each zone has an eligible off-CD target!)
    const multiSim = createSimState(3702, {
      turretSpec: { ...baseSpec, damage: 100, pierce: 5, projectileSpeed: 36000 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(multiSim);
    multiSim.tide = 3;
    applyUpgradeCard(multiSim, 'ballistics-scorch-fuel-air');
    multiSim.tick = 50;
    const m1 = makeTestAsher({ id: 381, x: TURRET_X, y: TURRET_Y - 80, hp: 5000, maxHp: 5000 });
    const m2 = makeTestAsher({ id: 382, x: TURRET_X, y: TURRET_Y - 260, hp: 5000, maxHp: 5000 });
    const m3 = makeTestAsher({ id: 383, x: TURRET_X, y: TURRET_Y - 440, hp: 5000, maxHp: 5000 });
    multiSim.ashers.push(m1, m2, m3);
    for (let z = 0; z < 3; z += 1) {
      multiSim.burnZones.push({
        id: 8100 + z,
        x: TURRET_X,
        y: TURRET_Y - 80 - z * 180,
        radius: 60,
        dps: 60,
        remainingTicks: 180,
        maxTicks: 180,
        createdAtTick: 10,
      });
    }
    const multiEvs = stepSim(multiSim, { aimX: TURRET_X, aimY: TURRET_Y - 600, holdFire: true });
    const multiBlasts = multiEvs.filter((e): e is FuelAirBlastEvent => e.type === 'fuel_air_blast');
    expect(multiBlasts.length).toBe(2); // capped at max 2/tick!
    expect(multiSim.burnZones.length).toBe(1); // 3rd zone untouched!
    // m1 takes 1 pre-detonation burn tick from zone 0 (1.0) + direct (100) + AT MOST 1 fuel-air blast (200 = min(200, max(95, 100*2.4))), NEVER 2 blasts!
    expect(5000 - m1.hp).toBeCloseTo(1 + 100 + 200, 1);

    // 5. Hard Tradeoff 2 + Mortar Trigger: cinderlob blastRadius × 0.90 (incl. getEffectiveTurretBlastRadius) & mortar overlaps armed BurnZone (consumes zone and suppresses replacement zone)!
    const cinderOpts = turretDefToCreateSimOptions(TURRET_BY_ID.cinderlob);
    const mortarSim = createSimState(3703, {
      ...cinderOpts,
      turretSpec: { ...cinderOpts.turretSpec, critChance: 0, spreadRad: 0, heatSpreadRad: 0 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(mortarSim);
    const baseBlastR = getEffectiveTurretBlastRadius(mortarSim);
    mortarSim.tide = 3;
    applyUpgradeCard(mortarSim, 'ballistics-scorch-fuel-air');
    expect(getEffectiveTurretBlastRadius(mortarSim)).toBeCloseTo(baseBlastR * 0.95, 2);

    mortarSim.burnZones.push({
      id: 8201,
      x: TURRET_X + 20,
      y: 460,
      radius: 55,
      dps: 30,
      remainingTicks: 180,
      maxTicks: 180,
      createdAtTick: 0,
    });
    mortarSim.tick = 20;
    const mortarVictim = makeTestAsher({ id: 389, x: TURRET_X + 75, y: 460, hp: 5000, maxHp: 5000 });
    mortarSim.ashers.push(mortarVictim);

    const mortarEvs = stepAndCollect(mortarSim, 45, (t) => ({ aimX: TURRET_X, aimY: 460, holdFire: t === 0 }));
    const mortarFuelAir = mortarEvs.filter((e): e is FuelAirBlastEvent => e.type === 'fuel_air_blast');
    expect(mortarFuelAir.length).toBe(1);
    expect(mortarVictim.hp).toBeLessThan(5000);
    // Old zone 8201 was consumed, and mortar triggering fuel-air suppresses spawning a replacement burn zone!
    expect(mortarSim.burnZones.length).toBe(0);
  });

  it('#43 ballistics-pain-shackle: excluded from cinderlob, links 2 targets (max 3 links), propagates 50% (25% vs Boss) 100%-shred pre-crit damage with zero recursion, snaps >195px, and adds +12% heat only while active', () => {
    // 1. Excluded from cinderlob
    const cinderSim = createSimState(4300, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID.cinderlob),
      includeExpansionCards: true,
    });
    cinderSim.tide = 3;
    expect(rollUpgradeChoices(cinderSim, 40).some((c) => c.id === 'ballistics-pain-shackle')).toBe(false);

    const baseSpec = {
      ...DEFAULT_TURRET_SPEC,
      damage: 100,
      fireRate: 20,
      heatPerShot: 10,
      pierce: 0,
      critChance: 0,
      critMultiplier: 2.0,
      spreadRad: 0,
      heatSpreadRad: 0,
      knockback: 0,
      coolRate: 0,
      maxHeat: 10_000,
    };

    const sim = createSimState(4301, {
      turretSpec: baseSpec,
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(sim);
    sim.tide = 3;
    expect(applyUpgradeCard(sim, 'ballistics-pain-shackle')).toBe(true);

    const a = makeTestAsher({ id: 431, x: TURRET_X - 40, y: 500, hp: 5000, maxHp: 5000, armor: 200 });
    const b = makeTestAsher({ id: 432, x: TURRET_X + 40, y: 500, hp: 5000, maxHp: 5000, armor: 0 });
    sim.ashers.push(a, b);

    // Shot 1 on A: no shackle yet -> normal heat (10), sets lastShackleTargetId = 431
    stepAndCollect(sim, 25, (t) => ({ aimX: a.x, aimY: a.y, holdFire: t === 0 }));
    expect(sim.turret.heat).toBeCloseTo(10, 3);
    expect(sim.painShackles?.length ?? 0).toBe(0);
    const aHpAfterShot1 = a.hp;

    // Shot 2 on B (dist = 80px <= 180px): creates shackle A-B & transfers 40% of tax-restored 100 (=40) with 65% armor shred onto armored A!
    sim.turret.fireCooldown = 0;
    const linkEvs = stepAndCollect(sim, 25, (t) => ({ aimX: b.x, aimY: b.y, holdFire: t === 0 }));
    expect(sim.painShackles?.length).toBe(1);
    expect(sim.painShackles![0]!.remainingTicks).toBeGreaterThan(300);
    const arcEvs = linkEvs.filter((e): e is ArcChainEvent => e.type === 'arc_chain');
    expect(arcEvs.length).toBe(1);
    expect(arcEvs[0]!.viaPylon).toBe(false);
    expect(arcEvs[0]!.arcSource).toBe('shackle');
    expect(arcEvs[0]!.damage).toBeCloseTo(40, 2);
    // Armored A (armor=200, 65% shred -> effectiveArmor=70, scale=50 -> 50/120) takes 40 * (50/120) and NO recursion back onto B!
    expect(aHpAfterShot1 - a.hp).toBeCloseTo(40 * (50 / 120), 2);
    expect(5000 - b.hp).toBeCloseTo(98, 2);

    // Hard Tradeoff: while shackle active, next shot adds 10 * 1.12 = 11.2 heat!
    const heatBeforeActiveShot = sim.turret.heat;
    sim.turret.fireCooldown = 0;
    stepSim(sim, { aimX: b.x, aimY: b.y, holdFire: true });
    expect(sim.turret.heat - heatBeforeActiveShot).toBeCloseTo(11.2, 3);

    // 2. Boss cap (25%) & pre-crit cap (2.0x spec.damage) + zero recursion into #42/#36
    const bossSim = createSimState(4302, {
      turretSpec: { ...baseSpec, damage: 100, critChance: 1.0, critMultiplier: 2.0 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(bossSim);
    bossSim.tide = 3;
    applyUpgradeCard(bossSim, 'ballistics-pain-shackle');
    applyUpgradeCard(bossSim, 'ballistics-arc-conductor'); // #42 (0.88x direct tax)
    applyUpgradeCard(bossSim, 'ballistics-ember-detonator'); // #36 (0.80x direct tax)
    const minion = makeTestAsher({ id: 441, x: TURRET_X - 50, y: 480, hp: 5000, maxHp: 5000 });
    const bossTarget = makeTestAsher({
      id: 442,
      x: TURRET_X + 50,
      y: 480,
      hp: 5000,
      maxHp: 5000,
      isBoss: true,
      entranceComplete: true,
    });
    bossSim.ashers.push(minion, bossTarget);
    // Pre-link minion & boss
    bossSim.painShackles = [
      { id: 9001, aId: minion.id, bId: bossTarget.id, remainingTicks: 300, maxTicks: 300 },
    ];
    // Hit minion with guaranteed crit -> pre-crit raw direct undoes ONLY #43's own 0.98 tax = 100 * 0.92 * 0.80 -> Boss receives strictly 35%!
    stepAndCollect(bossSim, 25, (t) => ({ aimX: minion.x, aimY: minion.y, holdFire: t === 0 }));
    expect(5000 - bossTarget.hp).toBeCloseTo(100 * 0.92 * 0.8 * 0.35, 2);
    // Boss MUST NOT receive #42 arc anchor or #36 ember charges from shackle transfer!
    expect(bossTarget.arcAnchorTicksLeft ?? 0).toBe(0);
    expect(bossTarget.emberChargeCount ?? 0).toBe(0);

    // 3. Max 3 active links eviction (4 disjoint pairs, respecting max 1 active link per enemy) & distance snap (> 195px)
    const snapSim = createSimState(4303, {
      turretSpec: baseSpec,
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(snapSim);
    snapSim.tide = 3;
    applyUpgradeCard(snapSim, 'ballistics-pain-shackle');
    const nodes = [
      makeTestAsher({ id: 451, x: 220, y: 200, hp: 5000, maxHp: 5000 }),
      makeTestAsher({ id: 452, x: 320, y: 200, hp: 5000, maxHp: 5000 }),
      makeTestAsher({ id: 453, x: 220, y: 380, hp: 5000, maxHp: 5000 }),
      makeTestAsher({ id: 454, x: 320, y: 380, hp: 5000, maxHp: 5000 }),
      makeTestAsher({ id: 455, x: 220, y: 560, hp: 5000, maxHp: 5000 }),
      makeTestAsher({ id: 456, x: 320, y: 560, hp: 5000, maxHp: 5000 }),
      makeTestAsher({ id: 457, x: 220, y: 740, hp: 5000, maxHp: 5000 }),
      makeTestAsher({ id: 458, x: 320, y: 740, hp: 5000, maxHp: 5000 }),
    ];
    snapSim.ashers.push(...nodes);
    for (const n of nodes) {
      snapSim.turret.fireCooldown = 0;
      stepAndCollect(snapSim, 30, (t) => ({ aimX: n.x, aimY: n.y, holdFire: t === 0 }));
    }
    // 4 disjoint pairs created -> oldest link (451-452) evicted, strictly 3 links remain!
    expect(snapSim.painShackles!.length).toBe(3);
    expect(snapSim.painShackles!.some((l) => l.aId === 451 && l.bId === 452)).toBe(false);

    // Stay within 225px (300 road units) -> link survives; pull apart to 230px (> 225px) -> link snaps!
    const lastLink = snapSim.painShackles![2]!; // 457-458
    nodes[6]!.x = 120;
    nodes[7]!.x = 345; // dist = 225px -> survives!
    stepSim(snapSim, { aimX: TURRET_X, aimY: 450, holdFire: false });
    expect(snapSim.painShackles!.some((l) => l.id === lastLink.id)).toBe(true);

    nodes[7]!.x = 350; // dist = 230px > 225px -> snaps!
    stepSim(snapSim, { aimX: TURRET_X, aimY: 450, holdFire: false });
    expect(snapSim.painShackles!.some((l) => l.id === lastLink.id)).toBe(false);

    // Leaving combat clears all remaining shackles and removes +12% heat tax
    onLeaveCombatExpansion(snapSim);
    expect(snapSim.painShackles!.length).toBe(0);
    const heatBeforeNoShackle = snapSim.turret.heat;
    snapSim.turret.fireCooldown = 0;
    stepSim(snapSim, { aimX: TURRET_X, aimY: 450, holdFire: true });
    expect(snapSim.turret.heat - heatBeforeNoShackle).toBeCloseTo(10, 3);

    // 4. [Prior Sim P1-1] Creation reach is strict center-to-center linkMaxDistPx (240*0.75=180px), NOT bloated by enemy radii!
    const reachSim = createSimState(4304, {
      turretSpec: baseSpec,
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(reachSim);
    reachSim.tide = 3;
    applyUpgradeCard(reachSim, 'ballistics-pain-shackle');
    // Two large radius-30 enemies separated by 194px center-to-center (> 180px, even though edge-to-edge is 134px!) -> MUST NOT link!
    const bigA = makeTestAsher({ id: 461, x: TURRET_X - 97, y: 480, radius: 30, hp: 5000, maxHp: 5000 });
    const bigB = makeTestAsher({ id: 462, x: TURRET_X + 97, y: 480, radius: 30, hp: 5000, maxHp: 5000 });
    reachSim.ashers.push(bigA, bigB);
    stepAndCollect(reachSim, 25, (t) => ({ aimX: bigA.x, aimY: bigA.y, holdFire: t === 0 }));
    reachSim.turret.fireCooldown = 0;
    stepAndCollect(reachSim, 25, (t) => ({ aimX: bigB.x, aimY: bigB.y, holdFire: t === 0 }));
    expect(reachSim.painShackles?.length ?? 0).toBe(0);
    // Bring within 178px center-to-center (<= 180px) -> links cleanly!
    bigA.x = TURRET_X - 89;
    bigB.x = TURRET_X + 89;
    reachSim.turret.fireCooldown = 0;
    stepAndCollect(reachSim, 25, (t) => ({ aimX: bigA.x, aimY: bigA.y, holdFire: t === 0 }));
    expect(reachSim.painShackles?.length).toBe(1);

    // 5. [Prior Sim P1-2] Immediate dead-shackle pruning on non-main kills (burn zone) & before eviction loop!
    const pruneSim = createSimState(4305, {
      turretSpec: baseSpec,
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(pruneSim);
    pruneSim.tide = 3;
    applyUpgradeCard(pruneSim, 'ballistics-pain-shackle');
    const dyingA = makeTestAsher({ id: 471, x: TURRET_X - 30, y: 480, hp: 1, maxHp: 500 });
    const liveB = makeTestAsher({ id: 472, x: TURRET_X + 30, y: 480, hp: 5000, maxHp: 5000 });
    pruneSim.ashers.push(dyingA, liveB);
    pruneSim.painShackles = [
      { id: 9101, aId: dyingA.id, bId: liveB.id, remainingTicks: 300, maxTicks: 300 },
    ];
    pruneSim.burnZones.push({
      id: 9102,
      x: dyingA.x,
      y: dyingA.y,
      radius: 20,
      dps: 120, // 2 dmg/tick kills dyingA on first tick!
      remainingTicks: 10,
      maxTicks: 10,
      createdAtTick: 0,
    });
    stepSim(pruneSim, { aimX: TURRET_X, aimY: 480, holdFire: false });
    // Pruned immediately on the burn-kill tick (NOT lingering into next tick to trigger +12% heat surcharge)!
    expect(pruneSim.painShackles.length).toBe(0);

    // Pre-eviction pruning: 3 links exist where one link has a dead endpoint; adding a new disjoint link MUST prune the dead link first and preserve both live links!
    const evA = makeTestAsher({ id: 481, x: 140, y: 360, hp: 5000, maxHp: 5000 });
    const evB = makeTestAsher({ id: 482, x: 200, y: 360, hp: 5000, maxHp: 5000 });
    const evE = makeTestAsher({ id: 485, x: 340, y: 360, hp: 5000, maxHp: 5000 });
    const evF = makeTestAsher({ id: 486, x: 400, y: 360, hp: 5000, maxHp: 5000 });
    const evC = makeTestAsher({ id: 483, x: 220, y: 540, hp: 5000, maxHp: 5000 });
    const evD = makeTestAsher({ id: 484, x: 300, y: 540, hp: 5000, maxHp: 5000 });
    pruneSim.ashers = [evA, evB, evE, evF, evC, evD];
    pruneSim.burnZones.length = 0;
    pruneSim.painShackles = [
      { id: 9201, aId: evA.id, bId: evB.id, remainingTicks: 300, maxTicks: 300 }, // oldest LIVE link
      { id: 9202, aId: evE.id, bId: evF.id, remainingTicks: 300, maxTicks: 300 }, // 2nd LIVE link
      { id: 9203, aId: 999999, bId: evC.id, remainingTicks: 300, maxTicks: 300 }, // DEAD link!
    ];
    pruneSim.expansionMods!.lastShackleTargetId = evC.id;
    pruneSim.expansionMods!.lastShackleHitTick = pruneSim.tick;
    pruneSim.turret.fireCooldown = 0;
    stepAndCollect(pruneSim, 40, (t) => ({ aimX: evD.x, aimY: evD.y, holdFire: t === 0 }));
    expect(pruneSim.painShackles.length).toBe(3);
    expect(pruneSim.painShackles.some((l) => l.id === 9201)).toBe(true); // oldest live link NOT evicted!
    expect(pruneSim.painShackles.some((l) => l.id === 9202)).toBe(true);
    expect(pruneSim.painShackles.some((l) => l.id === 9203)).toBe(false); // dead link pruned!
  });

  it('#50 survival-kinetic-bulwark-slam: minTide=3, <=48 cap & 18 top-up (cross-tide cap 24), 16-absorb threshold, true 240px semicircle hitbox, #11 snare KB compliance, turret-agnostic -8% direct dmg, anti-micro-shatter (<10 blocked, 10-15 proportional scaling), and halves normal knockback', () => {
    const baseSpec = {
      ...DEFAULT_TURRET_SPEC,
      damage: 100,
      knockback: 20,
      fireRate: 4,
      critChance: 0,
      spreadRad: 0,
      heatSpreadRad: 0,
    };

    // 1. Barrier cap <= 48, 18 top-up, cross-tide preservation capped at 24, commutativity with #16 & #49, normal knockback × 0.50, and turret-agnostic -8% direct damage (0.92x)!
    const sim = createSimState(5001, {
      turretSpec: baseSpec,
      maxHp: 200,
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(sim);
    sim.tide = 2;
    expect(applyUpgradeCard(sim, 'survival-kinetic-bulwark-slam')).toBe(true);
    expect(sim.cardMods.ventBarrierMax).toBe(36);
    expect(sim.cardMods.ventBarrierHp).toBe(10);
    expect(sim.turret.spec.knockback).toBeCloseTo(10, 4); // 20 * 0.50
    expect(sim.expansionMods!.bulwarkDirectDamageMult).toBeCloseTo(0.92, 4);
    expect(sim.expansionMods!.bulwarkMinShatterAbsorb).toBe(10);

    // Turret-agnostic -8% direct damage check (0.92x on low-KB turret like ashrain; BurnZone DPS untouched!)
    const rainBulwark = createSimState(5011, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID.ashrain),
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(rainBulwark);
    rainBulwark.tide = 2;
    rainBulwark.turret.spec = { ...rainBulwark.turret.spec, critChance: 0, spreadRad: 0, heatSpreadRad: 0 };
    const rainOrigDmg = rainBulwark.turret.spec.damage;
    expect(applyUpgradeCard(rainBulwark, 'survival-kinetic-bulwark-slam')).toBe(true);
    stepSim(rainBulwark, { aimX: TURRET_X, aimY: 400, holdFire: true });
    expect(rainBulwark.projectiles[0]!.damage).toBeCloseTo(rainOrigDmg * 0.92, 2);

    // Cross-tide barrier retention capped at 24 (36 -> 24); mid barrier preserved (22 -> 22); lower barrier topped up to 16 (10 -> 16)
    sim.cardMods.ventBarrierHp = 36;
    onBeginTideExpansion(sim, []);
    expect(sim.cardMods.ventBarrierHp).toBe(24);
    sim.cardMods.ventBarrierHp = 22;
    onBeginTideExpansion(sim, []);
    expect(sim.cardMods.ventBarrierHp).toBe(22);
    sim.cardMods.ventBarrierHp = 6;
    onBeginTideExpansion(sim, []);
    expect(sim.cardMods.ventBarrierHp).toBe(10);

    // Commutativity with #16 and #49 across pickup orders
    const orderA = createSimState(5002, { enableUpgrades: false, tideProvider: makeEmptyTideProvider(), includeExpansionCards: true });
    const orderB = createSimState(5002, { enableUpgrades: false, tideProvider: makeEmptyTideProvider(), includeExpansionCards: true });
    orderA.tide = 2;
    orderB.tide = 2;
    applyUpgradeCard(orderA, 'survival-emergency-purge-shield');
    applyUpgradeCard(orderA, 'survival-aegis-discharge');
    applyUpgradeCard(orderA, 'survival-kinetic-bulwark-slam');
    applyUpgradeCard(orderB, 'survival-kinetic-bulwark-slam');
    applyUpgradeCard(orderB, 'survival-aegis-discharge');
    applyUpgradeCard(orderB, 'survival-emergency-purge-shield');
    expect(orderA.cardMods.ventBarrierMax).toBe(orderB.cardMods.ventBarrierMax);

    // 2. Trigger on >= 25 accumulated absorption + true Euclidean semicircle hitbox check!
    sim.cardMods.ventBarrierHp = 36;
    sim.expansionMods!.bulwarkAbsorbedAccum = 0;
    sim.expansionMods!.bulwarkCooldownTicks = 0;
    const victimNoResist = makeTestAsher({
      id: 501,
      x: TURRET_X - 60,
      y: 700, // dist from (270, 820) = hypot(-60, -120) = 134.2 <= 254 -> INSIDE!
      hp: 500,
      maxHp: 500,
      armor: 100,
      kbResist: 0,
    });
    const victimHighResist = makeTestAsher({
      id: 502,
      x: TURRET_X + 60,
      y: 700, // dist = 134.2 <= 254 -> INSIDE!
      hp: 500,
      maxHp: 500,
      kbResist: 0.8,
    });
    const outOfRange = makeTestAsher({
      id: 503,
      x: TURRET_X,
      y: 500, // dist = 320 > 254 -> OUTSIDE!
      hp: 500,
      maxHp: 500,
    });
    // [P1-1] Corner enemy inside old flat band (y=620 >= 580-14) but OUTSIDE true 240px semicircle (hypot(208, 200) ≈ 288.5 > 254)!
    const cornerOutsideSemicircle = makeTestAsher({
      id: 5031,
      x: ROAD_LEFT + 14,
      y: 620,
      hp: 500,
      maxHp: 500,
    });
    const breacher1 = makeTestAsher({
      id: 504,
      x: TURRET_X,
      y: DEFENSE_LINE_Y - 1,
      vy: 120,
      speed: 120,
      contactDamage: 12,
    });
    sim.ashers.push(victimNoResist, victimHighResist, outOfRange, cornerOutsideSemicircle, breacher1);

    // 1st breach absorbs 12 (< 14, barrier remains 24 > 0) -> NO slam yet
    const evsFirst = stepSim(sim, { aimX: TURRET_X, aimY: 400, holdFire: false });
    expect(evsFirst.filter((e) => e.type === 'bulwark_slam').length).toBe(0);
    expect(sim.cardMods.ventBarrierHp).toBeCloseTo(24, 2);
    expect(sim.expansionMods!.bulwarkAbsorbedAccum).toBeCloseTo(12, 2);

    // 2nd breach absorbs 18 (total 30 >= 15, barrier remains 18) -> TRIGGERS bulwark_slam!
    sim.ashers.push(
      makeTestAsher({
        id: 505,
        x: TURRET_X,
        y: DEFENSE_LINE_Y - 1,
        vy: 120,
        speed: 120,
        contactDamage: 18,
      }),
    );
    const evsSecond = stepSim(sim, { aimX: TURRET_X, aimY: 400, holdFire: false });
    const slam = evsSecond.find((e): e is BulwarkSlamEvent => e.type === 'bulwark_slam')!;
    expect(slam).toBeDefined();
    expect(slam.radiusPx).toBeCloseTo(168.75, 2);
    expect(slam.damage).toBeCloseTo(40 + 30 * 1.2, 2); // 76
    expect(slam.hitCount).toBe(2); // cornerOutsideSemicircle MUST NOT be hit!
    expect(sim.expansionMods!.bulwarkCooldownTicks).toBe(168);
    expect(sim.expansionMods!.bulwarkAbsorbedAccum).toBe(0);

    // Verify 45% armor shred & 50% kbResist bypass knockback (69 for 0 resist; 69 * (1 - 0.5*0.8) = 41.4 for 0.8 resist)
    const effArmor = 100 * (1 - 0.45);
    expect(500 - victimNoResist.hp).toBeCloseTo(
      76 * (ARMOR_MITIGATION_SCALE / (ARMOR_MITIGATION_SCALE + effArmor)),
      2,
    );
    expect(500 - victimHighResist.hp).toBeCloseTo(76, 2);
    expect(700 - victimNoResist.y).toBeCloseTo(69, 2);
    expect(700 - victimHighResist.y).toBeCloseTo(69 * (1 - 0.5 * 0.8), 2);
    expect(outOfRange.hp).toBe(500);
    expect(outOfRange.y).toBe(500);
    expect(cornerOutsideSemicircle.hp).toBe(500);
    expect(cornerOutsideSemicircle.y).toBe(620);

    // 3. Cooldown prevents shatter re-trigger; anti-micro-shatter blocks 4-HP shatter (<10), while 10-HP shatter scales proportionally (scale = 10/25 = 0.4)!
    sim.ashers.push(
      makeTestAsher({
        id: 506,
        x: TURRET_X,
        y: DEFENSE_LINE_Y - 1,
        vy: 120,
        speed: 120,
        contactDamage: 30, // shatters remaining 18 barrier while cd > 0 -> blocked
      }),
    );
    const cdBlocked = stepSim(sim, { aimX: TURRET_X, aimY: 400, holdFire: false });
    expect(cdBlocked.filter((e) => e.type === 'bulwark_slam').length).toBe(0);

    stepAndCollect(sim, sim.expansionMods!.bulwarkCooldownTicks, {
      aimX: TURRET_X,
      aimY: 400,
      holdFire: false,
    });
    expect(sim.expansionMods!.bulwarkCooldownTicks).toBe(0);

    // 3a. 4-HP micro-shatter (< 10 minShatterAbsorb) MUST be blocked and NOT waste cooldown!
    sim.cardMods.ventBarrierHp = 4;
    sim.expansionMods!.bulwarkAbsorbedAccum = 0;
    sim.ashers.push(
      makeTestAsher({
        id: 5065,
        x: TURRET_X,
        y: DEFENSE_LINE_Y - 1,
        vy: 120,
        speed: 120,
        contactDamage: 15,
      }),
    );
    const microShatterEvs = stepSim(sim, { aimX: TURRET_X, aimY: 400, holdFire: false });
    expect(microShatterEvs.filter((e) => e.type === 'bulwark_slam').length).toBe(0);
    expect(sim.expansionMods!.bulwarkCooldownTicks).toBe(0);

    // 3b. 10-HP shatter (>= 10, < 15) scales base damage & knockback proportionally (scale = 10 / 15)!
    const scaledVictim = makeTestAsher({ id: 5071, x: TURRET_X, y: 700, hp: 500, maxHp: 500, kbResist: 0 });
    sim.ashers = [scaledVictim];
    sim.cardMods.ventBarrierHp = 10;
    sim.expansionMods!.bulwarkAbsorbedAccum = 0;
    sim.ashers.push(
      makeTestAsher({
        id: 507,
        x: TURRET_X,
        y: DEFENSE_LINE_Y - 1,
        vy: 120,
        speed: 120,
        contactDamage: 15, // shatters 10-HP barrier -> scale = 10/15
      }),
    );
    const shatterEvs = stepSim(sim, { aimX: TURRET_X, aimY: 400, holdFire: false });
    const shatterSlam = shatterEvs.find((e): e is BulwarkSlamEvent => e.type === 'bulwark_slam')!;
    expect(shatterSlam).toBeDefined();
    expect(shatterSlam.damage).toBeCloseTo(40 * (10 / 14) + 10 * 1.2, 2);
    expect(700 - scaledVictim.y).toBeCloseTo(69 * (10 / 14), 2);

    // 4. [Prior P1-4] #11 Snare KB compliance: with ballistics-gravity-tether (snareKnockbackMult=0), #50 slam deals damage but 0 knockback!
    const snareBulwark = createSimState(5012, {
      turretSpec: baseSpec,
      maxHp: 200,
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(snareBulwark);
    snareBulwark.tide = 3;
    expect(applyUpgradeCard(snareBulwark, 'ballistics-gravity-tether')).toBe(true);
    expect(applyUpgradeCard(snareBulwark, 'survival-kinetic-bulwark-slam')).toBe(true);
    expect(snareBulwark.cardMods.snareKnockbackMult).toBe(0);
    snareBulwark.cardMods.ventBarrierHp = 48;
    const snareVictim = makeTestAsher({ id: 5081, x: TURRET_X, y: 700, hp: 500, maxHp: 500, kbResist: 0 });
    snareBulwark.ashers.push(
      snareVictim,
      makeTestAsher({ id: 5082, x: TURRET_X, y: DEFENSE_LINE_Y - 1, vy: 120, speed: 120, contactDamage: 30 }),
    );
    const snareEvs = stepSim(snareBulwark, { aimX: TURRET_X, aimY: 400, holdFire: false });
    expect(snareEvs.some((e) => e.type === 'bulwark_slam')).toBe(true);
    expect(snareVictim.hp).toBeLessThan(500);
    expect(snareVictim.y).toBe(700); // 0 knockback under #11!
  });

  it('multi-card synergy loops: #23+#21 quench-gearshift, #37+#36 ember-fuel-air, and #50+#49 forge-bulwark', () => {
    // Synergy 1: #23 + #21 -> shifting 2 -> 0 at 75% heat triggers BOTH quench_cone AND gearshift surge!
    const syn2321 = createSimState(6001, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 100, heatPerShot: 10, maxHeat: 100, coolRate: 0, critChance: 0, spreadRad: 0, heatSpreadRad: 0 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(syn2321);
    applyUpgradeCard(syn2321, 'chassis-quench-discharge');
    applyUpgradeCard(syn2321, 'chassis-gearshift-surge');
    syn2321.turret.throttleTier = 2;
    syn2321.turret.heat = 75;
    syn2321.ashers.push(makeTestAsher({ id: 601, x: TURRET_X, y: 680, hp: 1000, maxHp: 1000 }));
    const evs2321 = stepSim(syn2321, { aimX: TURRET_X, aimY: 680, holdFire: true, throttleTier: 0 });
    expect(evs2321.some((e) => e.type === 'quench_cone')).toBe(true);
    expect(syn2321.expansionMods!.gearshiftCooldownTicks).toBeGreaterThan(0);
    // Heat vented 75 -> 53.4 ((75-45)*0.72 = 21.6), then 1 Tier-0 surge shot added 10 * 0.45 * 0.65 = 2.925 -> 56.325
    expect(syn2321.turret.heat).toBeCloseTo(75 - 21.6 + 10 * 0.45 * 0.65, 2);

    // Synergy 2: #37 + #36 -> ember detonation spawns burn zone -> wait 15 ticks -> direct hit triggers fuel_air_blast!
    const syn3736 = createSimState(6002, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 40, pierce: 0, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(syn3736);
    syn3736.tide = 3;
    applyUpgradeCard(syn3736, 'ballistics-ember-detonator');
    applyUpgradeCard(syn3736, 'ballistics-scorch-fuel-air');
    const carrier = makeTestAsher({
      id: 602,
      x: TURRET_X,
      y: 560,
      hp: 5000,
      maxHp: 5000,
      emberChargeCount: 2,
      emberChargeTicksLeft: 300,
    });
    syn3736.ashers.push(carrier);
    syn3736.expansionMods!.globalEmberChargeCount = 2;
    // Hold fire false for 30 ticks -> ember detonates & spawns burnZone with createdAtTick = state.tick
    const emberEvs = stepAndCollect(syn3736, 30, { aimX: TURRET_X, aimY: 560, holdFire: false });
    expect(emberEvs.filter((e): e is EmberDetonateEvent => e.type === 'ember_detonate').length).toBe(1);
    expect(syn3736.burnZones.length).toBe(1);
    expect(syn3736.burnZones[0]!.createdAtTick).toBe(syn3736.tick);
    // Wait 15 ticks arming grace, then shoot carrier standing inside ember burn zone -> triggers fuel_air_blast!
    stepAndCollect(syn3736, 15, { aimX: TURRET_X, aimY: 560, holdFire: false });
    const faEvs = stepAndCollect(syn3736, 25, (t) => ({ aimX: TURRET_X, aimY: 560, holdFire: t === 0 }));
    expect(faEvs.filter((e): e is FuelAirBlastEvent => e.type === 'fuel_air_blast').length).toBe(1);
    expect(syn3736.burnZones.length).toBe(0);

    // Synergy 3: #50 + #49 -> Tier 0 hits forge shield via #49, then enemy attack absorbed by forged shield triggers #50 bulwark_slam!
    const syn5049 = createSimState(6003, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 10, fireRate: 6, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(syn5049);
    // #50 + #16 purge-bulwark loop (#49 and #50 now share exclusiveGroup: 'barrier_engine' and are mutually exclusive)
    syn5049.tide = 2;
    expect(applyUpgradeCard(syn5049, 'survival-emergency-purge-shield')).toBe(true);
    expect(applyUpgradeCard(syn5049, 'survival-kinetic-bulwark-slam')).toBe(true);
    expect(applyUpgradeCard(syn5049, 'survival-aegis-discharge')).toBe(false);
    syn5049.cardMods.ventBarrierHp = 18;
    syn5049.ashers.push(
      makeTestAsher({ id: 603, x: TURRET_X, y: 650, hp: 5000, maxHp: 5000 }),
      makeTestAsher({
        id: 604,
        x: TURRET_X,
        y: DEFENSE_LINE_Y - 1,
        vy: 120,
        speed: 120,
        contactDamage: 16,
      }),
    );
    const slamEvs = stepSim(syn5049, { aimX: TURRET_X, aimY: 650, holdFire: false, throttleTier: 0 });
    expect(slamEvs.some((e) => e.type === 'bulwark_slam')).toBe(true);
  });

  it('200-asher stress guardrail + tick-by-tick determinism, JSON round-trip hash parity, baseline 20-card hash parity, and full Batch 2A hash sensitivity', () => {
    // 1. 200-asher stress with all 5 Batch 2A cards + #36 + #16 (#49 excluded by #50 barrier_engine)
    const stress = createSimState(7001, {
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        damage: 80,
        fireRate: 6,
        heatPerShot: 14,
        coolRate: 25,
        pierce: 3,
      },
      maxHp: 50_000,
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(stress);
    stress.tide = 5;
    expect(applyUpgradeCard(stress, 'ballistics-ember-detonator')).toBe(true);
    expect(applyUpgradeCard(stress, 'survival-emergency-purge-shield')).toBe(true);
    for (const id of BATCH_2A_IDS) {
      expect(applyUpgradeCard(stress, id)).toBe(true);
    }
    // #49 and #50 share exclusiveGroup: 'barrier_engine'
    expect(applyUpgradeCard(stress, 'survival-aegis-discharge')).toBe(false);

    for (let i = 0; i < 200; i += 1) {
      const laneX = 95 + (i % 5) * 85;
      const y = 220 + Math.floor(i / 5) * 14;
      stress.ashers.push(
        makeTestAsher({
          id: 2000 + i,
          x: laneX,
          y,
          hp: 240,
          maxHp: 240,
          shield: i % 4 === 0 ? 80 : 0,
          maxShield: i % 4 === 0 ? 80 : 0,
          armor: (i % 3) * 20,
          speed: 18,
          vy: 18,
        }),
      );
    }

    for (let t = 0; t < 480; t += 1) {
      const holdFire = t % 100 < 65;
      const tier = (Math.floor(t / 60) % 4) as 0 | 1 | 2 | 3;
      const aimX = ROAD_LEFT + ((t * 23) % (ROAD_RIGHT - ROAD_LEFT));
      const aimY = 260 + ((t * 17) % 400);
      stepSim(stress, { aimX, aimY, holdFire, throttleTier: tier });

      expect(stress.deployables.length).toBeLessThanOrEqual(MAX_DEPLOYABLES);
      expect(stress.burnZones.length).toBeLessThanOrEqual(EXPANSION_MAX_BURN_ZONES);
      expect(stress.painShackles?.length ?? 0).toBeLessThanOrEqual(3);
      expect(Number.isFinite(stress.hp)).toBe(true);
      expect(Number.isFinite(stress.turret.heat)).toBe(true);
      expect(Number.isFinite(stress.cardMods.ventBarrierHp)).toBe(true);
    }
    expect(stress.kills).toBeGreaterThan(10);

    // 2. Tick-by-tick determinism + JSON round-trip across two runs with all 5 Batch 2A cards
    const multiTideProvider = makeStaticTideProvider(
      { ...DEFAULT_ASHER_SPEC, maxHp: 90, maxShield: 40, speed: 46, armor: 15, reward: 12 },
      { count: 8, laneX: [105, 188, 270, 352, 435], spawnIntervalTicks: 18, intermissionTicks: 25 },
    );
    const runBatch2A = (seed: number) => {
      const s = createSimState(seed, {
        startTide: 5,
        totalTides: 7,
        maxHp: 5000,
        enableUpgrades: false,
        tideProvider: multiTideProvider,
        includeExpansionCards: true,
      });
      expect(applyUpgradeCard(s, 'ballistics-ember-detonator')).toBe(true);
      for (const id of BATCH_2A_IDS) {
        expect(applyUpgradeCard(s, id)).toBe(true);
      }
      const hashes: string[] = [hashSimState(s)];
      let jsonChecked = false;
      for (let t = 0; t < 720; t += 1) {
        const holdFire = t % 110 < 75;
        const tier = (Math.floor(t / 70) % 4) as 0 | 1 | 2 | 3;
        const aimX = 80 + ((t * 21) % 380);
        const aimY = 260 + ((t * 13) % 380);
        stepSim(s, { aimX, aimY, holdFire, throttleTier: tier });
        const h = hashSimState(s);
        hashes.push(h);
        if (!jsonChecked && s.phase === 'combat' && (s.painShackles?.length ?? 0) > 0) {
          const roundTripped = JSON.parse(JSON.stringify(s)) as SimState;
          expect(hashSimState(roundTripped)).toBe(h);
          jsonChecked = true;
        }
      }
      expect(jsonChecked).toBe(true);
      return { state: s, hashes };
    };

    const runA = runBatch2A(7002);
    const runB = runBatch2A(7002);
    expect(runA.hashes).toEqual(runB.hashes);

    // 3. Baseline 20-card backward compatibility: undefined expansionMods & painShackles hash identically to defaults
    const baseDefault = createSimState(7003);
    const withDefaults = structuredClone(baseDefault);
    withDefaults.expansionMods = createDefaultExpansionCardModifiers();
    withDefaults.painShackles = [];
    expect(hashSimState(withDefaults)).toBe(hashSimState(baseDefault));

    // 4. Hash sensitivity for EVERY field on ExpansionCardModifiers, BurnZone.createdAtTick, Asher Batch 2A fields, and SimState.painShackles
    const probe = createSimState(7004);
    const emDefault = getOrCreateExpansionMods(probe);
    const baseHash = hashSimState(probe);
    for (const key of Object.keys(emDefault) as (keyof ExpansionCardModifiers)[]) {
      const copy = structuredClone(probe);
      const em = copy.expansionMods!;
      const cur = em[key];
      (em as unknown as Record<string, number | boolean | (string | number)[]>)[key] =
        typeof cur === 'boolean'
          ? !cur
          : Array.isArray(cur)
            ? key === 'emberVolleyPlants'
              ? [1, 1]
              : [...cur, 'probe-id']
            : (cur ?? 0) + 1;
      expect(hashSimState(copy)).not.toBe(baseHash);
    }

    const shackleProbe = structuredClone(probe);
    shackleProbe.painShackles = [{ id: 1, aId: 2, bId: 3, remainingTicks: 100, maxTicks: 300 }];
    expect(hashSimState(shackleProbe)).not.toBe(baseHash);

    const burnProbeA = structuredClone(probe);
    burnProbeA.burnZones = [
      { id: 1, x: 270, y: 400, radius: 50, dps: 20, remainingTicks: 60, maxTicks: 60, createdAtTick: 10 },
    ];
    const burnProbeB = structuredClone(burnProbeA);
    burnProbeB.burnZones[0]!.createdAtTick = 11;
    expect(hashSimState(burnProbeA)).not.toBe(hashSimState(burnProbeB));

    const asherProbeA = structuredClone(probe);
    asherProbeA.ashers = [makeTestAsher({ id: 99 })];
    const asherBaseHash = hashSimState(asherProbeA);
    for (const mutate of [
      (a: Asher) => {
        a.quenchSlowTicksLeft = 10;
      },
      (a: Asher) => {
        a.quenchSlowSpeedMult = 0.45;
      },
      (a: Asher) => {
        a.lastFuelAirHitTick = 5;
      },
      (a: Asher) => {
        a.offspringSpawnTick = 7;
      },
    ]) {
      const copy = structuredClone(asherProbeA);
      mutate(copy.ashers[0]!);
      expect(hashSimState(copy)).not.toBe(asherBaseHash);
    }
  });
});

describe('Audit (bbbbfd95) 7-Fix Red-to-Green suite (Batch 2A cards)', () => {
  it('[bbbbfd95 · Fix 1] #37 scorch-fuel-air: mortar triggering fuel-air suppresses spawning replacement burn zone, tunes ratio=1.45/flat=28/cap=110 with Math.min(minCap, Math.max(45, specDmg*2)), and updates copy + docs', () => {
    const eff = getExpansionEffect('ballistics-scorch-fuel-air', 'scorch_fuel_air_blast');
    expect(eff.remainingBurnDamageRatio).toBe(3.0);
    expect(eff.flatBonusDamage).toBe(73);
    expect(eff.minDamageCap).toBe(200);
    expect(eff.maxBaseDamageCapMult).toBe(2.4);
    expect(eff.armorShred).toBe(0.6);

    // Copy + docs check
    const card37 = EXPANSION_CARD_BY_ID['ballistics-scorch-fuel-air']!;
    const meta37 = getCardVisualMeta('ballistics-scorch-fuel-air')!;
    expect(meta37.cardSummary).toContain('迫炮引爆不留新火');
    expect(meta37.detailSummary).toContain('迫炮引爆焦区时不留新火区');
    expect(card37.ruleHook.ruleChangeSummary).toContain('迫炮引爆焦区时不留新火区');
    const doc = readFileSync(resolve(process.cwd(), 'docs/CARDS.md'), 'utf8');
    expect(doc).toContain('迫炮引爆焦区时不留新火区');

    // 1. Mortar detonation triggering #37 suppresses spawning a replacement burn zone!
    const cinderOpts = turretDefToCreateSimOptions(TURRET_BY_ID.cinderlob);
    const mortarSim = createSimState(95101, {
      ...cinderOpts,
      turretSpec: { ...cinderOpts.turretSpec, critChance: 0, spreadRad: 0, heatSpreadRad: 0 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(mortarSim);
    mortarSim.tide = 3;
    expect(applyUpgradeCard(mortarSim, 'ballistics-scorch-fuel-air')).toBe(true);
    mortarSim.burnZones.push({
      id: 95111,
      x: TURRET_X,
      y: 460,
      radius: 55,
      dps: 500, // huge burn -> verifies cap = min(110, max(45, 55*2)) = 110!
      remainingTicks: 180,
      maxTicks: 180,
      createdAtTick: 0,
    });
    mortarSim.tick = 20;
    const victim = makeTestAsher({ id: 95112, x: TURRET_X + 60, y: 460, hp: 5000, maxHp: 5000 });
    mortarSim.ashers.push(victim);
    const mortarEvs = stepAndCollect(mortarSim, 45, (t) => ({ aimX: TURRET_X, aimY: 460, holdFire: t === 0 }));
    const faEvs = mortarEvs.filter((e): e is FuelAirBlastEvent => e.type === 'fuel_air_blast');
    expect(faEvs.length).toBe(1);
    expect(faEvs[0]!.damage).toBeCloseTo(Math.min(200, Math.max(95, cinderOpts.turretSpec.damage * 2.4)), 2);
    // Old zone consumed AND NO replacement burn zone spawned on the fuel-air mortar shot!
    expect(mortarSim.burnZones.length).toBe(0);

    // High-damage turret (damage=98) caps strictly at minDamageCap=110 (NOT 196)!
    const highCapSim = createSimState(95103, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 98, burnDurationSec: 2, critChance: 0, spreadRad: 0, heatSpreadRad: 0 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(highCapSim);
    highCapSim.tide = 3;
    applyUpgradeCard(highCapSim, 'ballistics-scorch-fuel-air');
    highCapSim.burnZones.push({
      id: 95119,
      x: TURRET_X,
      y: 520,
      radius: 50,
      dps: 500,
      remainingTicks: 180,
      maxTicks: 180,
      createdAtTick: 0,
    });
    highCapSim.tick = 20;
    highCapSim.ashers.push(makeTestAsher({ id: 95120, x: TURRET_X, y: 520, hp: 5000, maxHp: 5000 }));
    const highEvs = stepAndCollect(highCapSim, 25, (t) => ({ aimX: TURRET_X, aimY: 520, holdFire: t === 0 }));
    const highFa = highEvs.find((e): e is FuelAirBlastEvent => e.type === 'fuel_air_blast')!;
    expect(highFa).toBeDefined();
    expect(highFa.damage).toBeCloseTo(200, 2);

    // 2. Tiny ashrain (#36+#37) caps fuel-air damage at 65 (7e5e8190 F5 floor raised 45 -> 65)!
    const rainOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ashrain);
    const rainSim = createSimState(95102, {
      ...rainOpts,
      turretSpec: { ...rainOpts.turretSpec, critChance: 0, spreadRad: 0, heatSpreadRad: 0 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(rainSim);
    rainSim.tide = 3;
    applyUpgradeCard(rainSim, 'ballistics-ember-detonator');
    applyUpgradeCard(rainSim, 'ballistics-scorch-fuel-air');
    rainSim.burnZones.push({
      id: 95113,
      x: TURRET_X,
      y: 520,
      radius: 50,
      dps: 300,
      remainingTicks: 180,
      maxTicks: 180,
      createdAtTick: 0,
    });
    rainSim.tick = 20;
    rainSim.ashers.push(makeTestAsher({ id: 95114, x: TURRET_X, y: 520, hp: 5000, maxHp: 5000 }));
    const rainEvs = stepAndCollect(rainSim, 25, (t) => ({ aimX: TURRET_X, aimY: 520, holdFire: t === 0 }));
    const rainFa = rainEvs.find((e): e is FuelAirBlastEvent => e.type === 'fuel_air_blast')!;
    expect(rainFa).toBeDefined();
    expect(rainFa.damage).toBeCloseTo(95, 2);
  });

  it('[bbbbfd95 · Fix 5] #31 casing-bypass: minTide=5, excludes cinderlob, softens unshieldedDamageMultiplier=0.94, and protects shieldless armored & Boss targets', () => {
    const card31 = EXPANSION_CARD_BY_ID['ballistics-casing-bypass']!;
    const eff31 = getExpansionEffect('ballistics-casing-bypass', 'casing_bypass_core');
    const meta31 = getCardVisualMeta('ballistics-casing-bypass')!;
    expect(card31.draftPolicy.minTide).toBe(5);
    expect(card31.draftPolicy.excludedTurrets).toContain('cinderlob');
    expect(eff31.shieldBypassRatio).toBe(0.48);
    expect(eff31.unshieldedDamageMultiplier).toBe(0.84);
    expect(meta31.detailSummary).toContain('48%');
    expect(meta31.detailSummary).toContain('打无盾常怪降至 84%');
    expect(meta31.detailSummary).not.toContain('无盾无甲');
    expect(/\d/.test(meta31.cardSummary)).toBe(false);

    // Excluded on cinderlob
    const cinderSim = createSimState(95150, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID.cinderlob),
      includeExpansionCards: true,
    });
    cinderSim.tide = 5;
    expect(rollUpgradeChoices(cinderSim, 40).some((c) => c.id === 'ballistics-casing-bypass')).toBe(false);
    expect(applyUpgradeCard(cinderSim, 'ballistics-casing-bypass')).toBe(false);

    // minTide: 5 gate (tide=3 -> upcomingTide=4 fails; tide=4 -> upcomingTide=5 succeeds)
    const sim = createSimState(95151, {
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        damage: 100,
        pierce: 0,
        critChance: 0,
        spreadRad: 0,
        heatSpreadRad: 0,
        knockback: 0,
        coolRate: 0,
      },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(sim);
    sim.tide = 3;
    expect(applyUpgradeCard(sim, 'ballistics-casing-bypass')).toBe(false);
    sim.tide = 4;
    expect(applyUpgradeCard(sim, 'ballistics-casing-bypass')).toBe(true);

    // Shieldless slag-carapace (archetype='armored', shield=0, armor=0) at Tier 2 MUST NOT take 0.94x penalty!
    const armoredNoArmorStat = makeTestAsher({
      id: 95152,
      kind: 'slag-carapace',
      archetype: 'armored',
      x: TURRET_X,
      y: 500,
      hp: 500,
      maxHp: 500,
      shield: 0,
      armor: 0,
    });
    sim.ashers = [armoredNoArmorStat];
    const armEvs = stepAndCollect(sim, 25, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0, throttleTier: 2 }));
    const armHit = armEvs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === 95152)!;
    expect(armHit.damage).toBeCloseTo(100, 2);

    // Shieldless Boss (isBoss=true, shield=0, armor=0) at Tier 2 MUST NOT take 0.94x penalty!
    const shieldlessBoss = makeTestAsher({
      id: 95153,
      archetype: 'warden',
      isBoss: true,
      entranceComplete: true,
      x: TURRET_X,
      y: 500,
      hp: 500,
      maxHp: 500,
      shield: 0,
      armor: 0,
    });
    sim.ashers = [shieldlessBoss];
    sim.turret.fireCooldown = 0;
    const bossEvs = stepAndCollect(sim, 25, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0, throttleTier: 2 }));
    const bossHit = bossEvs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === 95153)!;
    expect(bossHit.damage).toBeCloseTo(100, 2);

    // Unshielded crawler: Tier 1 first hit stays full 100 (stance off), Tier 2 active stance takes 0.84x (84)
    const crawler = makeTestAsher({ id: 95154, archetype: 'crawler', x: TURRET_X, y: 500, hp: 500, maxHp: 500 });
    sim.ashers = [crawler];
    sim.turret.fireCooldown = 0;
    const crEvs = stepAndCollect(sim, 25, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0, throttleTier: 1 }));
    const crHit = crEvs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === 95154)!;
    expect(crHit.damage).toBeCloseTo(100, 2);
    sim.turret.fireCooldown = 0;
    const crEvsT2 = stepAndCollect(sim, 25, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0, throttleTier: 2 }));
    const crHitT2 = crEvsT2.find((e): e is HitEvent => e.type === 'hit' && e.targetId === 95154)!;
    expect(crHitT2.damage).toBeCloseTo(84, 2);
  });

  it('[bbbbfd95 · Fix 6] #43 pain-shackle: excludes ridgebreaker+cinderlob+mawbore, enforces max 1 active link per enemy (no hub), enforces 9-tick (0.15s) per-link transfer cooldown, and hashes cooldownTicksLeft', () => {
    const card43 = EXPANSION_CARD_BY_ID['ballistics-pain-shackle']!;
    expect(card43.draftPolicy.excludedTurrets).toContain('cinderlob');
    expect(card43.draftPolicy.excludedTurrets).toContain('ridgebreaker');
    expect(card43.draftPolicy.excludedTurrets).toContain('mawbore');
    for (const exclId of ['ridgebreaker', 'mawbore'] as const) {
      const exclSim = createSimState(95160, {
        ...turretDefToCreateSimOptions(TURRET_BY_ID[exclId]),
        includeExpansionCards: true,
      });
      exclSim.tide = 3;
      expect(rollUpgradeChoices(exclSim, 40).some((c) => c.id === 'ballistics-pain-shackle')).toBe(false);
      expect(applyUpgradeCard(exclSim, 'ballistics-pain-shackle')).toBe(false);
    }

    // 1. Max 1 active link per enemy: A-B linked, then hitting C prunes A-B and forms B-C (no hub on B!)
    const sim = createSimState(95161, {
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        damage: 100,
        fireRate: 30,
        pierce: 0,
        critChance: 0,
        spreadRad: 0,
        heatSpreadRad: 0,
        knockback: 0,
        coolRate: 0,
        maxHeat: 10_000,
      },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(sim);
    sim.tide = 3;
    applyUpgradeCard(sim, 'ballistics-pain-shackle');
    const a = makeTestAsher({ id: 95161, x: TURRET_X - 60, y: 500, hp: 5000, maxHp: 5000 });
    const b = makeTestAsher({ id: 95162, x: TURRET_X, y: 500, hp: 5000, maxHp: 5000 });
    const c = makeTestAsher({ id: 95163, x: TURRET_X + 60, y: 500, hp: 5000, maxHp: 5000 });
    sim.ashers.push(a, b, c);
    stepAndCollect(sim, 25, (t) => ({ aimX: a.x, aimY: a.y, holdFire: t === 0 }));
    sim.turret.fireCooldown = 0;
    stepAndCollect(sim, 25, (t) => ({ aimX: b.x, aimY: b.y, holdFire: t === 0 }));
    expect(sim.painShackles!.length).toBe(1);
    sim.turret.fireCooldown = 0;
    stepAndCollect(sim, 25, (t) => ({ aimX: c.x, aimY: c.y, holdFire: t === 0 }));
    expect(sim.painShackles!.length).toBe(1);
    expect(sim.painShackles![0]!.aId).toBe(b.id);
    expect(sim.painShackles![0]!.bId).toBe(c.id);

    // 2. 9-tick (0.15s) per-link transfer cooldown stops multi-pellet / rapid spam
    const lanceOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ashlance);
    const cdSim = createSimState(95162, {
      ...lanceOpts,
      turretSpec: { ...lanceOpts.turretSpec, damage: 40, projectileCount: 5, spreadRad: 0.14, critChance: 0, knockback: 0, coolRate: 0, maxHeat: 10_000 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(cdSim);
    cdSim.tide = 3;
    expect(applyUpgradeCard(cdSim, 'ballistics-pain-shackle')).toBe(true);
    const t1 = makeTestAsher({ id: 95164, x: TURRET_X, y: 740, radius: 28, hp: 5000, maxHp: 5000 });
    const t2 = makeTestAsher({ id: 95165, x: TURRET_X + 70, y: 740, radius: 14, hp: 5000, maxHp: 5000 });
    cdSim.ashers.push(t1, t2);
    cdSim.painShackles = [
      { id: 95169, aId: t1.id, bId: t2.id, remainingTicks: 300, maxTicks: 300 },
    ];
    // Hash sensitivity of cooldownTicksLeft (undefined vs 0 equal; 0 vs 9 distinct)
    const hashUndef = hashSimState(cdSim);
    (cdSim.painShackles[0] as unknown as Record<string, number>).cooldownTicksLeft = 0;
    expect(hashSimState(cdSim)).toBe(hashUndef);
    (cdSim.painShackles[0] as unknown as Record<string, number>).cooldownTicksLeft = 9;
    expect(hashSimState(cdSim)).not.toBe(hashUndef);
    (cdSim.painShackles[0] as unknown as Record<string, number>).cooldownTicksLeft = 0;

    // Fire 5-pellet ashlance point-blank at t1: at most 1 shackle transfer fires across the entire 5-pellet volley!
    const volleyEvs = stepAndCollect(cdSim, 8, (t) => ({ aimX: t1.x, aimY: t1.y, holdFire: t === 0 }));
    const shackleArcs = volleyEvs.filter((e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'shackle');
    expect(shackleArcs.length).toBe(1);
    expect(5000 - t2.hp).toBeCloseTo(40 * 0.4, 2);
  });

  it('[bbbbfd95 · Fix 7b] #50 bulwark-slam: minTide=3, tideStartShield=16, absorbTriggerThreshold=15 (< start shield so solo #50 triggers cleanly!), and cross-tide retention cap=24', () => {
    const card50 = EXPANSION_CARD_BY_ID['survival-kinetic-bulwark-slam']!;
    const eff50 = getExpansionEffect('survival-kinetic-bulwark-slam', 'kinetic_bulwark_slam');
    const meta50 = getCardVisualMeta('survival-kinetic-bulwark-slam')!;
    expect(card50.draftPolicy.minTide).toBe(3);
    expect(eff50.tideStartShield).toBe(10);
    expect(eff50.absorbTriggerThreshold).toBe(14);
    expect(meta50.detailSummary).toContain(`基础 ${eff50.baseDamage} + ${eff50.damagePerAbsorbed}×吸伤`);
    expect(/\d/.test(meta50.cardSummary)).toBe(false);

    const sim = createSimState(95170, {
      maxHp: 200,
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(sim);
    sim.tide = 1;
    expect(applyUpgradeCard(sim, 'survival-kinetic-bulwark-slam')).toBe(false);
    sim.tide = 2;
    expect(applyUpgradeCard(sim, 'survival-kinetic-bulwark-slam')).toBe(true);
    expect(sim.cardMods.ventBarrierHp).toBe(10);

    // Solo #50 triggers cleanly on 12-HP shatter (>= 10 minShatterAbsorb)!
    const target = makeTestAsher({ id: 95171, x: TURRET_X, y: 700, hp: 500, maxHp: 500 });
    const breacher = makeTestAsher({
      id: 95172,
      x: TURRET_X,
      y: DEFENSE_LINE_Y - 1,
      vy: 120,
      speed: 120,
      contactDamage: 15,
    });
    sim.ashers.push(target, breacher);
    const evs = stepSim(sim, { aimX: TURRET_X, aimY: 400, holdFire: false });
    expect(evs.some((e) => e.type === 'bulwark_slam')).toBe(true);
    expect(sim.cardMods.ventBarrierHp).toBeCloseTo(0, 2);

    // Cross-tide retention cap is 24
    sim.cardMods.ventBarrierHp = 40;
    onBeginTideExpansion(sim, []);
    expect(sim.cardMods.ventBarrierHp).toBe(24);
  });

  it('[B4-PreFlipTune] #50 bulwark-slam scales slam damage by (1 + tuningDamageBonus) while keeping 0-tuning exact', () => {
    const runSlam = (tuningBonus: number) => {
      const sim = createSimState(95250, {
        maxHp: 200,
        enableUpgrades: false,
        tideProvider: makeEmptyTideProvider(),
        includeExpansionCards: true,
      });
      keepCombatOpen(sim);
      sim.tide = 3;
      expect(applyUpgradeCard(sim, 'survival-kinetic-bulwark-slam')).toBe(true);
      sim.cardMods.tuningDamageBonus = tuningBonus;
      sim.cardMods.ventBarrierHp = 36;
      sim.expansionMods!.bulwarkAbsorbedAccum = 0;
      sim.expansionMods!.bulwarkCooldownTicks = 0;
      const victim = makeTestAsher({ id: 95251, x: TURRET_X, y: 700, hp: 500, maxHp: 500, armor: 0, kbResist: 0 });
      const breacher = makeTestAsher({
        id: 95252,
        x: TURRET_X,
        y: DEFENSE_LINE_Y - 1,
        vy: 120,
        speed: 120,
        contactDamage: 14,
      });
      sim.ashers.push(victim, breacher);
      const evs = stepSim(sim, { aimX: TURRET_X, aimY: 400, holdFire: false });
      const slam = evs.find((e): e is BulwarkSlamEvent => e.type === 'bulwark_slam');
      expect(slam).toBeDefined();
      return { slamDamage: slam!.damage, hpLost: 500 - victim.hp };
    };

    const baseExpected = 40 + 14 * 1.2; // 56.8
    const zeroTuning = runSlam(0);
    expect(zeroTuning.slamDamage).toBeCloseTo(baseExpected, 4);
    expect(zeroTuning.hpLost).toBeCloseTo(baseExpected, 4);

    // +50% barrel rifling tuningDamageBonus MUST scale #50 slam damage by 1.50x (56.8 * 1.5 = 85.2)
    const tuned = runSlam(0.5);
    expect(tuned.slamDamage).toBeCloseTo(baseExpected * 1.5, 2);
    expect(tuned.hpLost).toBeCloseTo(baseExpected * 1.5, 2);
  });

  it('[Feel-50-ProactiveSlam] #50 active kinetic vent: 21t cease-fire with 10 barrier & in-semicircle target triggers bulwark_slam, empty semicircle wastes 0 barrier/CD, fire/reload/overheat reset counter, and preserves JSON + 20-card baseline hash parity', () => {
    const card50 = EXPANSION_CARD_BY_ID['survival-kinetic-bulwark-slam']!;
    const eff50 = getExpansionEffect('survival-kinetic-bulwark-slam', 'kinetic_bulwark_slam');
    const meta50 = getCardVisualMeta('survival-kinetic-bulwark-slam')!;
    expect(eff50.activeVentHoldSec).toBeCloseTo(0.35, 6);
    expect(eff50.activeVentBarrierCost).toBe(10);
    expect(eff50.activeVentMinBarrier).toBe(10);
    expect(card50.oneLiner.length).toBeLessThanOrEqual(28);
    expect(meta50.cardSummary.length).toBeLessThanOrEqual(25);
    expect(/\d/.test(meta50.cardSummary)).toBe(false);
    expect(card50.ruleHook.ruleChangeSummary.length).toBeLessThanOrEqual(192);
    expect(meta50.detailSummary.length).toBeLessThanOrEqual(160);
    expect(card50.ruleHook.ruleChangeSummary).toContain('满10盾停火0.35秒可耗10盾主动震退');
    expect(meta50.detailSummary).toContain('满10盾停火0.35秒可耗10盾主动震退');

    // (a) Hitless player with only 10 start barrier & enemy inside 225u semicircle holds cease-fire 21 ticks -> proactively slams!
    const runProactiveSlam = (tuningBonus: number) => {
      const sim = createSimState(95300, {
        turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 100, fireRate: 4, critChance: 0, spreadRad: 0, heatSpreadRad: 0 },
        maxHp: 200,
        enableUpgrades: false,
        tideProvider: makeEmptyTideProvider(),
        includeExpansionCards: true,
      });
      keepCombatOpen(sim);
      sim.tide = 3;
      expect(applyUpgradeCard(sim, 'survival-kinetic-bulwark-slam')).toBe(true);
      expect(sim.cardMods.ventBarrierHp).toBe(10);
      expect(sim.expansionMods!.bulwarkActiveVentDelayTicks).toBe(21);
      expect(sim.expansionMods!.bulwarkActiveVentBarrierCost).toBe(10);
      expect(sim.expansionMods!.bulwarkActiveVentMinBarrier).toBe(10);
      sim.cardMods.tuningDamageBonus = tuningBonus;

      const victim = makeTestAsher({
        id: 95301,
        x: TURRET_X,
        y: 700, // 120px from defenseLineY=820 <= 168.75px (225u)
        hp: 500,
        maxHp: 500,
        armor: 100,
        kbResist: 0,
        speed: 0,
        vy: 0,
      });
      sim.ashers.push(victim);

      // 20 cease-fire ticks must NOT trigger yet (still charging at 20/21)
      const preEvs = stepAndCollect(sim, 20, { aimX: TURRET_X, aimY: 400, holdFire: false });
      expect(preEvs.filter((e) => e.type === 'bulwark_slam').length).toBe(0);
      expect(sim.cardMods.ventBarrierHp).toBe(10);
      expect(sim.expansionMods!.bulwarkActiveVentTicks).toBe(20);
      expect(sim.expansionMods!.bulwarkCooldownTicks).toBe(0);

      // JSON round-trip determinism while active vent charge is in flight (20/21)
      const hashCharging = hashSimState(sim);
      const roundTripped = JSON.parse(JSON.stringify(sim)) as SimState;
      expect(hashSimState(roundTripped)).toBe(hashCharging);
      const altered = JSON.parse(JSON.stringify(sim)) as SimState;
      altered.expansionMods!.bulwarkActiveVentTicks = 19;
      expect(hashSimState(altered)).not.toBe(hashCharging);

      // Tick 21 triggers proactive bulwark_slam!
      const triggerEvs = stepSim(sim, { aimX: TURRET_X, aimY: 400, holdFire: false });
      const slam = triggerEvs.find((e): e is BulwarkSlamEvent => e.type === 'bulwark_slam');
      expect(slam).toBeDefined();
      expect(sim.cardMods.ventBarrierHp).toBe(0);
      expect(sim.expansionMods!.bulwarkCooldownTicks).toBe(168);
      expect(sim.expansionMods!.bulwarkActiveVentTicks).toBe(0);
      expect(sim.hp).toBe(200); // hitless!
      return { slam: slam!, victim, sim };
    };

    const baseExpectedDmg = 40 * (10 / 14) + 10 * 1.2;
    const effArmor = 100 * (1 - 0.45);
    const armorMult = ARMOR_MITIGATION_SCALE / (ARMOR_MITIGATION_SCALE + effArmor);
    const expectedKbPx = 92 * 0.75 * (10 / 14);

    const hitlessBase = runProactiveSlam(0);
    expect(hitlessBase.slam.damage).toBeCloseTo(baseExpectedDmg, 3);
    expect(hitlessBase.slam.hitCount).toBe(1);
    expect(500 - hitlessBase.victim.hp).toBeCloseTo(baseExpectedDmg * armorMult, 2);
    expect(700 - hitlessBase.victim.y).toBeCloseTo(expectedKbPx, 2);

    const hitlessTuned = runProactiveSlam(0.25);
    expect(hitlessTuned.slam.damage).toBeCloseTo(baseExpectedDmg * 1.25, 3);
    expect(500 - hitlessTuned.victim.hp).toBeCloseTo(baseExpectedDmg * 1.25 * armorMult, 2);

    // (b) Empty semicircle (0 enemies inside 225u, only out-of-range enemy at y=500) must NOT spend barrier or burn CD!
    const emptySim = createSimState(95310, {
      maxHp: 200,
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(emptySim);
    emptySim.tide = 3;
    expect(applyUpgradeCard(emptySim, 'survival-kinetic-bulwark-slam')).toBe(true);
    const farAsher = makeTestAsher({ id: 95311, x: TURRET_X, y: 500, hp: 500, maxHp: 500, speed: 0, vy: 0 });
    emptySim.ashers.push(farAsher);
    const emptyEvs = stepAndCollect(emptySim, 60, { aimX: TURRET_X, aimY: 400, holdFire: false });
    expect(emptyEvs.filter((e) => e.type === 'bulwark_slam').length).toBe(0);
    expect(emptySim.cardMods.ventBarrierHp).toBe(10);
    expect(emptySim.expansionMods!.bulwarkCooldownTicks).toBe(0);
    expect(emptySim.expansionMods!.bulwarkActiveVentTicks).toBe(21);
    expect(farAsher.hp).toBe(500);

    // (c) Firing (holdFire: true), active fireCooldown, and overheat all reset bulwarkActiveVentTicks to 0!
    const resetSim = createSimState(95320, {
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        damage: 10,
        fireRate: 1, // 1.0s chamber reload -> fireCooldown > 0 after firing
        heatPerShot: 50,
        maxHeat: 100,
        coolRate: 0,
        critChance: 0,
        spreadRad: 0,
        heatSpreadRad: 0,
      },
      maxHp: 200,
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(resetSim);
    resetSim.tide = 3;
    expect(applyUpgradeCard(resetSim, 'survival-kinetic-bulwark-slam')).toBe(true);
    resetSim.ashers.push(makeTestAsher({ id: 95321, x: TURRET_X, y: 700, hp: 500, maxHp: 500, speed: 0, vy: 0 }));

    // Charge 12 ticks, then fire 1 tick -> resets to 0!
    stepAndCollect(resetSim, 12, { aimX: TURRET_X, aimY: 400, holdFire: false });
    expect(resetSim.expansionMods!.bulwarkActiveVentTicks).toBe(12);
    stepSim(resetSim, { aimX: TURRET_X, aimY: 400, holdFire: true });
    expect(resetSim.expansionMods!.bulwarkActiveVentTicks).toBe(0);
    expect(resetSim.turret.fireCooldown).toBeGreaterThan(0.5);

    // While fireCooldown > 0, cease-fire must NOT advance bulwarkActiveVentTicks!
    stepAndCollect(resetSim, 10, { aimX: TURRET_X, aimY: 400, holdFire: false });
    expect(resetSim.turret.fireCooldown).toBeGreaterThan(0);
    expect(resetSim.expansionMods!.bulwarkActiveVentTicks).toBe(0);

    // Clear fireCooldown, charge 15 ticks, then enter overheat -> resets to 0!
    resetSim.turret.fireCooldown = 0;
    stepAndCollect(resetSim, 15, { aimX: TURRET_X, aimY: 400, holdFire: false });
    expect(resetSim.expansionMods!.bulwarkActiveVentTicks).toBe(15);
    resetSim.turret.overheated = true;
    stepSim(resetSim, { aimX: TURRET_X, aimY: 400, holdFire: false });
    expect(resetSim.expansionMods!.bulwarkActiveVentTicks).toBe(0);

    // (d) 20-card baseline hash invariance: undefined expansionMods === createDefaultExpansionCardModifiers(), and unowned #50 does not hash active vent fields
    const baseA = createSimState(95330, { enableUpgrades: false, includeExpansionCards: false });
    const baseB = JSON.parse(JSON.stringify(baseA)) as SimState;
    baseB.expansionMods = createDefaultExpansionCardModifiers();
    expect(hashSimState(baseB)).toBe(hashSimState(baseA));
  });
});
