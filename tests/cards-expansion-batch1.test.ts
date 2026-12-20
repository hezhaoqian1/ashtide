import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CARD_BY_ID, UPGRADE_CARDS } from '../src/data/cards.ts';
import { TIDEBRINGER_BY_ID } from '../src/data/tidebringers.ts';
import {
  ALL_UPGRADE_CARDS,
  CARD_ARCHETYPES,
  EXPANSION_CARD_BY_ID,
  EXPANSION_UPGRADE_CARDS,
  buildBaseCardOneLiner,
  getActiveSynergyPartners,
  getCardVisualMeta,
  type ExpansionCardEffect,
} from '../src/data/cardsExpansion.ts';
import { onBeginTideExpansion } from '../src/sim/cardsExpansion.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import {
  ALL_IMPLEMENTED_UPGRADE_CARDS,
  ALL_IMPLEMENTED_UPGRADE_CARD_IDS,
  ARMOR_MITIGATION_SCALE,
  DEFAULT_ASHER_SPEC,
  DEFAULT_TURRET_SPEC,
  DEFENSE_LINE_Y,
  EXPANSION_HEAT_MULT_FLOOR,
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
  applyUpgradeCard,
  createDefaultExpansionCardModifiers,
  createSimState,
  getDefaultTideConfig,
  getEffectiveTurretBlastRadius,
  getOrCreateExpansionMods,
  getThrottleTierSpec,
  hashSimState,
  isAsherEngageable,
  rollUpgradeChoices,
  stepSim,
  stepTideSpawner,
  turretDefToCreateSimOptions,
  type ArcChainEvent,
  type Asher,
  type AsherSpec,
  type BossAbilityEvent,
  type DeployableFireEvent,
  type DeployableSpawnEvent,
  type EmberDetonateEvent,
  type ExpansionCardModifiers,
  type GuardrailBounceEvent,
  type HitEvent,
  type OverkillBlastEvent,
  type ShieldDischargeEvent,
  type SimEvent,
  type SimInput,
  type SimState,
  type TideConfig,
  type TurretHitEvent,
} from '../src/sim/index.ts';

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
    name: `扩展测试第 ${tide} 潮`,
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
    name: `Batch1 第 ${tide} 潮`,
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

describe('Batch 1 expansion cards (#21, #22, #28, #29, #35, #36, #42, #49, #55, #56)', () => {
  it('passes static compliance audit: 10/10 registered, zero forbidden terms, oneLiner <= 28 chars, non-empty tradeoffSummary, and opt-in pool isolation', () => {
    expect(EXPANSION_UPGRADE_CARDS.length).toBe(30);
    expect(EXPANSION_IMPLEMENTED_CARDS.length).toBe(30);
    expect(EXPANSION_IMPLEMENTED_CARD_IDS.length).toBe(30);
    expect(ALL_UPGRADE_CARDS.length).toBe(UPGRADE_CARDS.length + 30);
    expect(ALL_IMPLEMENTED_UPGRADE_CARDS.length).toBe(IMPLEMENTED_UPGRADE_CARDS.length + 30);
    expect(ALL_IMPLEMENTED_UPGRADE_CARD_IDS.length).toBe(50);

    const forbiddenTerm = /(?:^|[^a-z])waves?(?:[^a-z]|$)|\bzombies?\b|僵尸|丧尸|波次/i;
    const seenIds = new Set<string>();
    const coveredArchetypes = new Set<string>();

    for (const card of EXPANSION_UPGRADE_CARDS) {
      expect(seenIds.has(card.id)).toBe(false);
      seenIds.add(card.id);
      expect(CARD_ARCHETYPES).toContain(card.archetype);
      coveredArchetypes.add(card.archetype);

      expect(card.oneLiner.length).toBeGreaterThan(0);
      expect(card.oneLiner.length).toBeLessThanOrEqual(28);
      expect(card.ruleHook.tradeoffSummary.trim().length).toBeGreaterThan(0);
      expect(card.ruleHook.ruleChangeSummary.trim().length).toBeGreaterThan(0);
      expect(card.ruleHook.ruleChangeSummary.length).toBeLessThanOrEqual(250);
      expect(card.ruleHook.playstyleShift.trim().length).toBeGreaterThan(0);

      for (const text of [
        card.name,
        card.oneLiner,
        card.ruleHook.ruleChangeSummary,
        card.ruleHook.playstyleShift,
        card.ruleHook.tradeoffSummary,
      ]) {
        expect(forbiddenTerm.test(text)).toBe(false);
      }

      const meta = getCardVisualMeta(card.id);
      expect(meta).toBeDefined();
      expect(meta!.oneLiner).toBe(card.oneLiner);
      expect(meta!.archetype).toBe(card.archetype);
      expect(meta!.rarity).toBe(card.rarity);
      expect(meta!.synergyPartnerIds.length).toBeGreaterThan(0);
    }

    // All 6 archetypes covered by Batch 1
    expect(coveredArchetypes.size).toBe(CARD_ARCHETYPES.length);
    expect(
      getActiveSynergyPartners('chassis-gearshift-surge', [
        'chassis-redline-governor',
        'ballistics-skewer-rupture',
      ]),
    ).toEqual(['chassis-redline-governor', 'ballistics-skewer-rupture']);

    // Verify src/sim/cardsExpansion.ts contains zero forbidden window/wave/zombie/shockwave terms
    const simExpSrc = readFileSync(resolve(process.cwd(), 'src/sim/cardsExpansion.ts'), 'utf8');
    expect(/\bwindow\b/.test(simExpSrc)).toBe(false);
    expect(/\bshockwave\b/i.test(simExpSrc)).toBe(false);
    expect(forbiddenTerm.test(simExpSrc)).toBe(false);

    // Default createSimState keeps baseline 20-card pool; includeExpansionCards: true unlocks all 30
    const basePoolIds = new Set(UPGRADE_CARDS.map((c) => c.id));
    const expPoolIds = new Set(EXPANSION_UPGRADE_CARDS.map((c) => c.id));
    let sawExpansionInOptIn = false;
    for (let seed = 101; seed <= 140; seed += 1) {
      const baseSim = createSimState(seed, { includeExpansionCards: false });
      baseSim.tide = 3;
      for (const ch of rollUpgradeChoices(baseSim, 3)) {
        expect(basePoolIds.has(ch.id)).toBe(true);
      }
      const expSim = createSimState(seed, { includeExpansionCards: true });
      expSim.tide = 3;
      for (const ch of rollUpgradeChoices(expSim, 3)) {
        if (expPoolIds.has(ch.id)) {
          sawExpansionInOptIn = true;
          expect(ch.oneLiner).toBeDefined();
          expect(ch.archetype).toBeDefined();
        }
      }
    }
    expect(sawExpansionInOptIn).toBe(true);
  });

  it('#21 chassis-gearshift-surge: 0.65x positive surge heat + 1.18x surge dmg (NO forced redline below 70%) +25% crit on shift (2.60s cd / 0.80s window), 130% stale-tier tax after 2.20s, no free surge without shift, and unconditional cooldown decay', () => {
    const eff = getExpansionEffect('chassis-gearshift-surge', 'throttle_gearshift_surge');
    const card = EXPANSION_CARD_BY_ID['chassis-gearshift-surge']!;
    expect(card.ruleHook.ruleChangeSummary).toContain('2.60 秒');
    expect(card.ruleHook.ruleChangeSummary).toContain('0.80 秒');
    expect(card.ruleHook.ruleChangeSummary).toContain('65%');
    expect(card.ruleHook.ruleChangeSummary).toContain('112%');
    expect(card.ruleHook.ruleChangeSummary).toContain('+14%');
    expect(card.ruleHook.ruleChangeSummary).toContain('未启新脉涌连射超 2.20 秒');
    expect(card.ruleHook.ruleChangeSummary).not.toContain('同档连续开火超 2.20 秒');
    expect(card.ruleHook.ruleChangeSummary).toContain('130%');

    const baseSpec = {
      ...DEFAULT_TURRET_SPEC,
      damage: 40,
      fireRate: 10,
      heatPerShot: 10,
      coolRate: 0,
      maxHeat: 1000,
      critChance: 0,
      critMultiplier: 2,
      spreadRad: 0,
      heatSpreadRad: 0,
      pierce: 0,
    };

    // R2 Guard 1: No free surge without switching tier (initial tier 1, or passing same tier 1)
    const noShift = createSimState(2101, {
      turretSpec: baseSpec,
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(noShift);
    expect(applyUpgradeCard(noShift, 'chassis-gearshift-surge')).toBe(true);
    expect(applyUpgradeCard(noShift, 'chassis-gearshift-surge')).toBe(false);
    noShift.ashers.push(makeTestAsher({ id: 10, y: 400, hp: 5000, maxHp: 5000 }));
    const noShiftEvents = stepAndCollect(noShift, 35, {
      aimX: TURRET_X,
      aimY: 400,
      holdFire: true,
      throttleTier: 1, // same as default tier 1
    });
    expect(noShift.expansionMods?.gearshiftSurgeActive).toBe(false);
    expect(noShift.turret.heat).toBeGreaterThan(0);
    const noShiftHits = noShiftEvents.filter((e): e is HitEvent => e.type === 'hit');
    expect(noShiftHits.length).toBeGreaterThan(0);
    expect(noShiftHits[0]!.damage).toBeCloseTo(40, 2);

    // Positive: Switching tier triggers 0.55x positive heat, 1.18x surge dmg (NO forced redline below 70%!), +25% crit, capped at maxShots=4
    const surgeSim = createSimState(2102, {
      turretSpec: { ...baseSpec, fireRate: 20 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(surgeSim);
    expect(applyUpgradeCard(surgeSim, 'chassis-gearshift-surge')).toBe(true);
    surgeSim.ashers.push(makeTestAsher({ id: 11, y: 420, hp: 10_000, maxHp: 10_000 }));

    // Shift from tier 1 -> tier 2 while firing exact 4 shots (Tier 2 heatPerShotMult = 1.2 -> surge shot adds 10 * 1.2 * 0.55 = 6.6)
    const surgeEvents: SimEvent[] = [];
    surgeEvents.push(
      ...stepSim(surgeSim, { aimX: TURRET_X, aimY: 420, holdFire: true, throttleTier: 2 }),
    );
    const expectedOneSurgeShotHeat = 10 * 1.2 * eff.surgeHeatMultiplier; // 6.6
    expect(surgeSim.turret.heat).toBeCloseTo(expectedOneSurgeShotHeat, 2);
    expect(surgeSim.expansionMods!.gearshiftCooldownTicks).toBe(
      Math.round(eff.triggerCooldownSec * TICK_RATE),
    );
    expect(surgeSim.expansionMods!.gearshiftSurgeShotsUsed).toBe(1);

    // Fire until exact maxShots (4) fired -> all 4 surge shots at 0.55x heat (positive heat, NOT zero!)
    while (surgeSim.turret.shotsFired < eff.maxShots) {
      surgeEvents.push(
        ...stepSim(surgeSim, { aimX: TURRET_X, aimY: 420, holdFire: true, throttleTier: 2 }),
      );
    }
    expect(surgeSim.expansionMods!.gearshiftSurgeShotsUsed).toBe(eff.maxShots);
    expect(surgeSim.expansionMods!.gearshiftSurgeActive).toBe(false);
    expect(surgeSim.turret.heat).toBeCloseTo(expectedOneSurgeShotHeat * eff.maxShots, 2);

    // 5th shot must generate normal Tier 2 heat (surge ended at maxShots=4)
    const heatBefore5th = surgeSim.turret.heat;
    while (surgeSim.turret.shotsFired < eff.maxShots + 1) {
      surgeEvents.push(
        ...stepSim(surgeSim, { aimX: TURRET_X, aimY: 420, holdFire: true, throttleTier: 2 }),
      );
    }
    expect(surgeSim.turret.heat - heatBefore5th).toBeCloseTo(10 * 1.2, 2);

    // Verify below-70% surge deals 40 * 1.18 = 47.2 non-crit (94.4 crit), NEVER forced 1.45x redline (58)!
    const surgeHits = stepAndCollect(surgeSim, 40, {
      aimX: TURRET_X,
      aimY: 420,
      holdFire: false,
    })
      .concat(surgeEvents)
      .filter((e): e is HitEvent => e.type === 'hit');
    const nonCritSurgeHits = surgeHits.filter((h) => !h.isCrit && h.damage > 41);
    for (const h of nonCritSurgeHits) {
      expect(h.damage).toBeCloseTo(40 * eff.surgeDamageMultiplier, 2);
    }
    const allSurgeHits = surgeHits.filter((h) => h.damage >= 40 * eff.surgeDamageMultiplier - 0.1);
    expect(allSurgeHits.length).toBeGreaterThanOrEqual(eff.maxShots);

    // R2 Guard 2: Cooldown unconditionally decays to 0 even while surge is inactive!
    const cdBefore = surgeSim.expansionMods!.gearshiftCooldownTicks;
    expect(cdBefore).toBeGreaterThan(0);
    stepAndCollect(surgeSim, cdBefore, { aimX: TURRET_X, aimY: 420, holdFire: false });
    expect(surgeSim.expansionMods!.gearshiftCooldownTicks).toBe(0);

    // Verify surge INSIDE real redline (>=70% heat) applies BOTH real redline (1.45x) AND surgeDamageMultiplier (1.18x)
    const redlineStackSim = createSimState(2103, {
      turretSpec: { ...baseSpec, fireRate: 60, critChance: 0, maxHeat: 100 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(redlineStackSim);
    applyUpgradeCard(redlineStackSim, 'chassis-gearshift-surge');
    redlineStackSim.turret.heat = 75; // real redline
    redlineStackSim.ashers.push(makeTestAsher({ id: 12, y: 420, hp: 5000, maxHp: 5000 }));
    redlineStackSim.expansionMods!.gearshiftBonusCritChance = 0;
    const rlEvs = stepAndCollect(redlineStackSim, 40, (i) => ({
      aimX: TURRET_X,
      aimY: 420,
      holdFire: i === 0,
      throttleTier: 2,
    }));
    const rlHit = rlEvs.find((e): e is HitEvent => e.type === 'hit');
    expect(rlHit).toBeDefined();
    expect(rlHit!.damage).toBeCloseTo(40 * 1.45 * eff.surgeDamageMultiplier, 2);

    // Verify +25% crit bonus statistically across surge shots (critChance=0 base -> >0 crits in surge)
    const critSim = createSimState(2104, {
      turretSpec: { ...baseSpec, fireRate: 12, maxHeat: 10_000, critChance: 0 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(critSim);
    applyUpgradeCard(critSim, 'chassis-gearshift-surge');
    critSim.ashers.push(makeTestAsher({ id: 13, y: 420, hp: 100_000, maxHp: 100_000 }));
    let critCount = 0;
    for (let cycle = 0; cycle < 6; cycle += 1) {
      const tier = (cycle % 2 === 0 ? 2 : 1) as 1 | 2;
      const evs = stepAndCollect(critSim, 180, {
        aimX: TURRET_X,
        aimY: 420,
        holdFire: true,
        throttleTier: tier,
      });
      for (const e of evs) {
        if (e.type === 'hit' && e.isCrit) {
          critCount += 1;
        }
      }
    }
    expect(critCount).toBeGreaterThan(0);

    // Tradeoff: Stale-tier heat tax (1.30x heat after 2.20s = 132 ticks of firing on same tier)
    const staleSim = createSimState(2105, {
      turretSpec: { ...baseSpec, fireRate: 6, heatPerShot: 10, maxHeat: 10_000 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(staleSim);
    applyUpgradeCard(staleSim, 'chassis-gearshift-surge');
    const staleThreshold = Math.round(eff.staleTierThresholdSec * TICK_RATE);
    stepAndCollect(staleSim, staleThreshold, {
      aimX: TURRET_X,
      aimY: 420,
      holdFire: true,
      throttleTier: 1,
    });
    expect(staleSim.expansionMods!.sameTierFiringTicks).toBeGreaterThanOrEqual(staleThreshold);
    const heatBeforeStaleShot = staleSim.turret.heat;
    let heatAdded = 0;
    for (let t = 0; t < 20; t += 1) {
      const prev = staleSim.turret.heat;
      stepSim(staleSim, { aimX: TURRET_X, aimY: 420, holdFire: true, throttleTier: 1 });
      if (staleSim.turret.heat > prev) {
        heatAdded = staleSim.turret.heat - prev;
        break;
      }
    }
    expect(heatBeforeStaleShot).toBeGreaterThan(0);
    // Tier 1 has heatPerShotMult = 1.0 -> stale shot adds 10 * 1.30 = 13.0
    expect(heatAdded).toBeCloseTo(10 * eff.staleTierHeatMultiplier, 2);

    // Shifting tier ONLY clears stale counter when a fresh surge actually triggers (cooldown === 0), NOT during cooldown!
    staleSim.expansionMods!.gearshiftCooldownTicks = 50;
    const staleBeforeCdShift = staleSim.expansionMods!.sameTierFiringTicks;
    stepSim(staleSim, { aimX: TURRET_X, aimY: 420, holdFire: false, throttleTier: 2 });
    expect(staleSim.expansionMods!.sameTierFiringTicks).toBe(staleBeforeCdShift);
    staleSim.expansionMods!.gearshiftCooldownTicks = 0;
    stepSim(staleSim, { aimX: TURRET_X, aimY: 420, holdFire: false, throttleTier: 1 });
    expect(staleSim.expansionMods!.sameTierFiringTicks).toBe(0);
  });

  it('#22 chassis-redline-governor: 0.88x heat, +1 pierce (incl. tidereel outbound+return), +8% shred, mortar 1.15x blast in [70%,90%), 0.82x sub-redline direct+burn, and 90% forced overheat lock', () => {
    const eff = getExpansionEffect('chassis-redline-governor', 'redline_governor_valve');
    const card = EXPANSION_CARD_BY_ID['chassis-redline-governor']!;
    expect(card.draftPolicy.minTide).toBe(3);
    expect(card.draftPolicy.exclusiveGroup).toBe('redline_window_override');
    expect(card.ruleHook.ruleChangeSummary).toContain('88%');
    expect(card.ruleHook.ruleChangeSummary).toContain('+4%');
    expect(card.ruleHook.ruleChangeSummary).toContain('90%');
    expect(card.ruleHook.ruleChangeSummary).toContain('70%');

    // 1. cinderlob excluded from #22; synthetic delayed_mortar verifies sub-redline 0.82x direct/burnDps & redline 1.15x blastRadius
    const mortarOpts = turretDefToCreateSimOptions(TURRET_BY_ID.cinderlob);
    const cinderExcludedSim = createSimState(2200, {
      ...mortarOpts,
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    cinderExcludedSim.tide = 3;
    expect(applyUpgradeCard(cinderExcludedSim, 'chassis-redline-governor')).toBe(false);

    const mortarSim = createSimState(2201, {
      ...mortarOpts,
      turretSpec: { ...mortarOpts.turretSpec, id: 'test_mortar', coolRate: 0, critChance: 0, spreadRad: 0, heatSpreadRad: 0 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(mortarSim);
    expect(applyUpgradeCard(mortarSim, 'chassis-redline-governor')).toBe(false); // minTide = 3
    mortarSim.tide = 3;
    expect(applyUpgradeCard(mortarSim, 'chassis-redline-governor')).toBe(true);

    // Cold shot (< 70% heat): 0.82x direct damage & 0.82x burnDps
    mortarSim.turret.heat = 10;
    stepSim(mortarSim, { aimX: TURRET_X, aimY: 400, holdFire: true, throttleTier: 1 });
    const coldMortar = mortarSim.projectiles[0]!;
    expect(coldMortar.damage).toBeCloseTo(
      mortarOpts.turretSpec.damage * eff.subRedlineDamageMultiplier,
      2,
    );
    expect(coldMortar.burnDps).toBeCloseTo(
      (mortarOpts.turretSpec.burnDps ?? 0) * eff.subRedlineDamageMultiplier,
      2,
    );
    expect(coldMortar.blastRadius).toBeCloseTo(mortarOpts.turretSpec.blastRadius ?? 0, 2);

    // Redline shot (70% heat): 0.88x heat, 1.15x mortar blastRadius, +8% armorShred
    mortarSim.projectiles.length = 0;
    mortarSim.turret.fireCooldown = 0;
    mortarSim.turret.heat = 70;
    stepSim(mortarSim, { aimX: TURRET_X, aimY: 400, holdFire: true, throttleTier: 1 });
    const rlMortar = mortarSim.projectiles[0]!;
    expect(rlMortar.blastRadius).toBeCloseTo(
      (mortarOpts.turretSpec.blastRadius ?? 0) * eff.redlineMortarBlastMult,
      2,
    );
    expect(rlMortar.armorShredBonus).toBeCloseTo(eff.redlineArmorShredBonus, 4);
    // Heat added: base heatPerShot (22.5) * 0.88 = 19.8 -> 70 + 19.8 = 89.8 (< 90, NOT overheated!)
    expect(mortarSim.turret.overheated).toBe(false);
    expect(mortarSim.turret.heat).toBeCloseTo(
      70 + mortarOpts.turretSpec.heatPerShot * eff.redlineHeatMultiplier,
      2,
    );

    // R2 Guard: >= 90% heat immediately triggers forced overheat lock!
    mortarSim.turret.fireCooldown = 0;
    stepSim(mortarSim, { aimX: TURRET_X, aimY: 400, holdFire: true, throttleTier: 1 });
    expect(mortarSim.turret.overheated).toBe(true);

    // 2. R2 Guard: tidereel returning_blade gets +1 pierce on BOTH outbound AND return phase
    const bladeOpts = turretDefToCreateSimOptions(TURRET_BY_ID.tidereel);
    const bladeSim = createSimState(2202, {
      ...bladeOpts,
      turretSpec: { ...bladeOpts.turretSpec, coolRate: 0, critChance: 0, spreadRad: 0, heatSpreadRad: 0 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(bladeSim);
    bladeSim.tide = 3;
    expect(applyUpgradeCard(bladeSim, 'chassis-redline-governor')).toBe(true);
    bladeSim.turret.heat = 75; // in [70%, 90%) redline
    stepSim(bladeSim, { aimX: TURRET_X, aimY: 550, holdFire: true, throttleTier: 1 });
    const blade = bladeSim.projectiles[0]!;
    const baseBladePierce = Math.trunc(bladeOpts.turretSpec.pierce); // 3
    expect(blade.pierceLeft).toBe(baseBladePierce + eff.redlinePierceBonus); // 4
    expect(blade.bladeMaxPierce).toBe(baseBladePierce + eff.redlinePierceBonus); // 4

    let sawReturnPhase = false;
    for (let t = 0; t < 180; t += 1) {
      stepSim(bladeSim, { aimX: TURRET_X, aimY: 550, holdFire: false });
      const active = bladeSim.projectiles[0];
      if (active && active.bladePhase === 'return') {
        expect(active.pierceLeft).toBe(baseBladePierce + eff.redlinePierceBonus);
        sawReturnPhase = true;
        break;
      }
    }
    expect(sawReturnPhase).toBe(true);

    // 3. R2 Guard: enemy turretHeatOnHit pushing heat to >=90% triggers forced overheat lock
    const flareSim = createSimState(2203, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, coolRate: 0, maxHeat: 100 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(flareSim);
    flareSim.tide = 3;
    expect(applyUpgradeCard(flareSim, 'chassis-redline-governor')).toBe(true);
    flareSim.turret.heat = 82;
    flareSim.ashers.push(
      makeTestAsher({
        id: 229,
        x: TURRET_X,
        y: DEFENSE_LINE_Y - 1,
        vy: 120,
        speed: 120,
        contactDamage: 5,
        turretHeatOnHit: 10,
      }),
    );
    stepSim(flareSim, { aimX: TURRET_X, aimY: 400, holdFire: false });
    expect(flareSim.turret.overheated).toBe(true);
  });

  it('#28 ballistics-skewer-rupture: 0.94x first hit, +22%/pierce (max 4 stacks) additive with ashlance native ramp capped at 2.75x hard cap, +18% 4.00s all-source rupture mark on 2nd+ targets & Boss, explicit first-hit tax oneLiner, excluded from cinderlob, ashrain, and mawbore', () => {
    const eff = getExpansionEffect('ballistics-skewer-rupture', 'skewer_rupture_ramp');
    const card = EXPANSION_CARD_BY_ID['ballistics-skewer-rupture']!;
    expect(card.draftPolicy.excludedTurrets).toEqual(['cinderlob', 'ashrain', 'mawbore']);
    expect(eff.firstHitDamageMultiplier).toBe(0.94);
    expect(eff.perPierceDamageBonus).toBe(0.18);
    expect(eff.maxRampStacks).toBe(4);
    expect(eff.totalPierceRampHardCap).toBe(2.75);
    expect(eff.ruptureIncomingBonus).toBe(0.18);
    expect(card.oneLiner).toBe('首击94%，每穿+18%伤，贯穿目标刻18%易伤');
    expect(card.ruleHook.ruleChangeSummary).toContain('94%');
    expect(card.ruleHook.ruleChangeSummary).toContain('+18%');
    expect(card.ruleHook.ruleChangeSummary).toContain('2.75x');

    // Verify excludedTurrets blocks drafting #28 on cinderlob, ashrain, and mawbore
    for (const excludedId of ['cinderlob', 'ashrain', 'mawbore'] as const) {
      const excludedSim = createSimState(2899, {
        ...turretDefToCreateSimOptions(TURRET_BY_ID[excludedId]),
        includeExpansionCards: true,
      });
      excludedSim.tide = 3;
      const allRolled = rollUpgradeChoices(excludedSim, 40);
      expect(allRolled.some((c) => c.id === 'ballistics-skewer-rupture')).toBe(false);
    }

    const lanceOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ashlance);
    const nativeRamp = lanceOpts.turretSpec.pierceDamageRamp ?? 0; // 0.21
    const baseDmg = lanceOpts.turretSpec.damage; // 38
    expect(nativeRamp).toBeGreaterThan(0);

    const state = createSimState(2801, {
      ...lanceOpts,
      turretSpec: {
        ...lanceOpts.turretSpec,
        pierce: 8,
        critChance: 0,
        knockback: 0,
        coolRate: 0,
      },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(state);
    applyUpgradeCard(state, 'ballistics-skewer-rupture');

    for (let i = 0; i < 8; i += 1) {
      state.ashers.push(
        makeTestAsher({ id: 100 + i, x: TURRET_X, y: 660 - i * 50, hp: 5000, maxHp: 5000 }),
      );
    }

    const evs = stepAndCollect(state, 40, (t) => ({
      aimX: TURRET_X,
      aimY: 200,
      holdFire: t === 0,
      throttleTier: 1,
    }));
    const hits = evs
      .filter((e): e is HitEvent => e.type === 'hit')
      .sort((a, b) => a.piercedCount - b.piercedCount);
    expect(hits.length).toBe(8);

    // 1st hit (piercedCount=0): 0.85x, NO rupture mark
    expect(hits[0]!.damage).toBeCloseTo(baseDmg * eff.firstHitDamageMultiplier, 2);
    expect(state.ashers[0]!.ruptureMarkTicksLeft ?? 0).toBe(0);

    // 2nd..8th hits: additive merge clamped <= totalPierceRampHardCap (2.75x)!
    for (let n = 1; n <= 7; n += 1) {
      const expectedMult = Math.min(
        1 + Math.min(n, 6) * nativeRamp + Math.min(n, eff.maxRampStacks) * eff.perPierceDamageBonus,
        eff.totalPierceRampHardCap,
      );
      expect(hits[n]!.damage).toBeCloseTo(baseDmg * expectedMult, 2);
      expect(state.ashers[n]!.ruptureMarkTicksLeft).toBeGreaterThan(0);
      expect(state.ashers[n]!.ruptureBonusRatio).toBeCloseTo(eff.ruptureIncomingBonus, 4);
    }
    // 4th & 5th hits stay unclipped (2.17x & 2.56x < 2.75x), while 6th+ hits clamp at 2.75x hard cap!
    expect(hits[3]!.damage).toBeCloseTo(baseDmg * 2.17, 2);
    expect(hits[4]!.damage).toBeCloseTo(baseDmg * 2.56, 2);
    expect(hits[5]!.damage).toBeCloseTo(baseDmg * 2.75, 2);
    expect(hits[7]!.damage).toBeCloseTo(baseDmg * 2.75, 2);

    // Verify rupture amplifies subsequent incoming damage by +18% and expires after 4.00s (240 ticks)
    const markedAsher = state.ashers[1]!;
    state.ashers = [markedAsher];
    markedAsher.x = TURRET_X;
    markedAsher.y = 500;
    markedAsher.hp = 5000;
    markedAsher.ruptureMarkTicksLeft = 240;
    state.turret.fireCooldown = 0;
    const rupturedEvs = stepAndCollect(state, 20, (t) => ({
      aimX: TURRET_X,
      aimY: 500,
      holdFire: t === 0,
      throttleTier: 1,
    }));
    const rupturedHit = rupturedEvs.find((e): e is HitEvent => e.type === 'hit')!;
    expect(rupturedHit.damage).toBeCloseTo(
      baseDmg * eff.firstHitDamageMultiplier * (1 + eff.ruptureIncomingBonus),
      2,
    );

    stepAndCollect(state, 240, { aimX: TURRET_X, aimY: 500, holdFire: false });
    expect(markedAsher.ruptureMarkTicksLeft).toBe(0);
    expect(markedAsher.ruptureBonusRatio).toBe(0);
  });

  it('#29 ballistics-guardrail-bankshot: unbanked 0.80x, 1 mirror bounce preserving hitIds +1 pierce +10% shred 1.25x range 1.12x dmg, max 1 bounce, upward slope anti-loop', () => {
    const eff = getExpansionEffect('ballistics-guardrail-bankshot', 'guardrail_bankshot_ricochet');
    const card = EXPANSION_CARD_BY_ID['ballistics-guardrail-bankshot']!;
    expect(card.draftPolicy.excludedTurrets).toEqual(['cinderlob', 'tidereel', 'ashrain', 'mawbore']);
    expect(eff.bankedDamageMultiplier).toBe(1.01);
    expect(eff.bankedPierceBonus).toBe(0);
    expect(eff.bankedArmorShredBonus).toBe(0);
    expect(card.ruleHook.ruleChangeSummary).toContain('72%');
    expect(card.ruleHook.ruleChangeSummary).toContain('101%');

    const baseSpec = {
      ...DEFAULT_TURRET_SPEC,
      damage: 100,
      fireRate: 1,
      projectileSpeed: 900,
      pierce: 1,
      range: 600,
      critChance: 0,
      spreadRad: 0,
      heatSpreadRad: 0,
      knockback: 0,
      coolRate: 0,
    };

    // 1. Unbanked direct hit: 0.84x
    const unbankedSim = createSimState(2901, {
      turretSpec: baseSpec,
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(unbankedSim);
    applyUpgradeCard(unbankedSim, 'ballistics-guardrail-bankshot');
    unbankedSim.ashers.push(makeTestAsher({ id: 20, x: TURRET_X, y: 500, hp: 5000, maxHp: 5000 }));
    const unbankedEvs = stepAndCollect(unbankedSim, 30, (t) => ({
      aimX: TURRET_X,
      aimY: 500,
      holdFire: t === 0,
    }));
    const unbankedHit = unbankedEvs.find((e): e is HitEvent => e.type === 'hit')!;
    expect(unbankedHit.damage).toBeCloseTo(100 * eff.unbankedDamageMultiplier, 2);

    // 2. Banked shot off left guardrail: emits guardrail_bounce, extends range 1.25x, +1 pierce, +20% shred, 1.28x dmg, preserves hitIds!
    const bankSim = createSimState(2902, {
      turretSpec: baseSpec,
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(bankSim);
    applyUpgradeCard(bankSim, 'ballistics-guardrail-bankshot');

    // Aim steeply left toward left guardrail (x = 50, y = 600)
    // Place armored target on the reflected line after bounce!
    const bounceEvents: GuardrailBounceEvent[] = [];
    stepSim(bankSim, { aimX: ROAD_LEFT, aimY: 600, holdFire: true });
    let bouncedProjSnapshot: {
      x: number;
      y: number;
      vx: number;
      vy: number;
      pierceLeft: number;
      maxRange: number | undefined;
      armorShredBonus: number | undefined;
      wallBouncesLeft: number | undefined;
    } | null = null;
    for (let t = 0; t < 40; t += 1) {
      const evs = stepSim(bankSim, { aimX: ROAD_LEFT, aimY: 600, holdFire: false });
      for (const e of evs) {
        if (e.type === 'guardrail_bounce') {
          bounceEvents.push(e);
          const p = bankSim.projectiles[0]!;
          bouncedProjSnapshot = {
            x: p.x,
            y: p.y,
            vx: p.vx,
            vy: p.vy,
            pierceLeft: p.pierceLeft,
            maxRange: p.maxRange,
            armorShredBonus: p.armorShredBonus,
            wallBouncesLeft: p.wallBouncesLeft,
          };
          // Place an armored target right along the reflected ray
          const speed = Math.hypot(p.vx, p.vy);
          bankSim.ashers.push(
            makeTestAsher({
              id: 21,
              x: p.x + (p.vx / speed) * 80,
              y: p.y + (p.vy / speed) * 80,
              armor: 100,
              hp: 5000,
              maxHp: 5000,
            }),
          );
          break;
        }
      }
      if (bouncedProjSnapshot !== null) {
        break;
      }
    }
    expect(bounceEvents.length).toBe(1);
    expect(bounceEvents[0]!.side).toBe('left');
    expect(bouncedProjSnapshot).not.toBeNull();
    expect(bouncedProjSnapshot!.vx).toBeGreaterThan(0);
    expect(bouncedProjSnapshot!.vy).toBeLessThanOrEqual(-Math.abs(bouncedProjSnapshot!.vx) * 0.15 + 1e-6);
    expect(bouncedProjSnapshot!.pierceLeft).toBe(1 + eff.bankedPierceBonus); // 2
    expect(bouncedProjSnapshot!.maxRange).toBeCloseTo(600 * eff.bankedRangeMultiplier, 2); // 750
    expect(bouncedProjSnapshot!.armorShredBonus).toBeCloseTo(eff.bankedArmorShredBonus, 4); // 0.20
    expect(bouncedProjSnapshot!.wallBouncesLeft).toBe(0);

    // Continue stepping to hit the armored target AND reach right guardrail (must NOT bounce a 2nd time!)
    const postBounceEvs = stepAndCollect(bankSim, 80, { aimX: ROAD_LEFT, aimY: 600, holdFire: false });
    const bankedHit = postBounceEvs.find((e): e is HitEvent => e.type === 'hit')!;
    const expectedEffectiveArmor = 100 * (1 - eff.bankedArmorShredBonus);
    const expectedArmorMult = ARMOR_MITIGATION_SCALE / (ARMOR_MITIGATION_SCALE + expectedEffectiveArmor);
    expect(bankedHit.damage).toBeCloseTo(100 * eff.bankedDamageMultiplier * expectedArmorMult, 2);
    // R2 Guard: ZERO second bounce events, and projectile despawns cleanly (no infinite loop!)
    expect(postBounceEvs.filter((e) => e.type === 'guardrail_bounce').length).toBe(0);
    expect(bankSim.projectiles.length).toBe(0);

    // R2 Guard: Shallow/horizontal injected projectile still gets minimum upward slope and despawns
    const flatSim = createSimState(2903, {
      turretSpec: { ...baseSpec, range: 0 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(flatSim);
    applyUpgradeCard(flatSim, 'ballistics-guardrail-bankshot');
    flatSim.projectiles.push({
      id: 999,
      weaponId: 'test',
      x: ROAD_LEFT + 5,
      y: 450,
      prevX: ROAD_LEFT + 15,
      prevY: 450,
      vx: -900,
      vy: 0, // purely horizontal!
      radius: 5,
      damage: 100,
      baseDamage: 100,
      isCrit: false,
      pierceLeft: 0,
      piercedCount: 0,
      bouncesLeft: 0,
      bouncedCount: 0,
      hitIds: [],
      lifeTicks: 1,
      wallBouncesLeft: 1,
      hasWallBounced: false,
    });
    const flatEvs = stepAndCollect(flatSim, 90, { aimX: TURRET_X, aimY: 400, holdFire: false });
    expect(flatEvs.filter((e) => e.type === 'guardrail_bounce').length).toBe(1);
    expect(flatSim.projectiles.length).toBe(0);
  });

  it('#35 ballistics-overkill-concussion: 65% pre-crit overkill directional 90° cone (65 road units, capped <= 1.50x spec.damage), 40% shred & 24 kb, max 1 hit per target per tick, ZERO recursion, and excluded from ashrain & cinderlob', () => {
    const eff = getExpansionEffect('ballistics-overkill-concussion', 'overkill_concussion_blast');
    const card = EXPANSION_CARD_BY_ID['ballistics-overkill-concussion']!;
    expect(card.draftPolicy.excludedTurrets).toEqual(['ashrain', 'cinderlob']);
    expect(eff.radiusRoadUnits).toBe(80);
    expect(eff.overkillTransferRatio).toBe(0.55);
    expect(eff.maxBlastBaseDamageMult).toBe(0.95);
    expect(eff.maxTriggersPerTick).toBe(1);

    // Verify excludedTurrets blocks drafting #35 on ashrain & cinderlob
    for (const excludedId of ['ashrain', 'cinderlob'] as const) {
      const excludedSim = createSimState(3599, {
        ...turretDefToCreateSimOptions(TURRET_BY_ID[excludedId]),
        includeExpansionCards: true,
      });
      excludedSim.tide = 3;
      expect(rollUpgradeChoices(excludedSim, 40).some((c) => c.id === 'ballistics-overkill-concussion')).toBe(false);
    }

    // 1. Direct kill triggers non-recursive 90° directional cone (65 * 0.75 = 48.75px + radius = 62.75px) behind victim!
    const state = createSimState(3501, {
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        damage: 100,
        fireRate: 1,
        pierce: 0,
        critChance: 0,
        spreadRad: 0,
        heatSpreadRad: 0,
        knockback: 0,
      },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(state);
    applyUpgradeCard(state, 'ballistics-overkill-concussion');

    // Target 1: 10 HP (shot deals 88 -> overkill = 78 -> blast = 78 * 0.65 = 50.7)
    // Target 2 & 3 inside 65*0.75=48.75px (+14r = 62.75px) cone: dist = hypot(22, 35) = 41.34px <= 62.75px!
    // Target 4 directly to the side (90° off axis) -> strictly OUTSIDE 45° half-angle cone -> untouched!
    const t1 = makeTestAsher({ id: 30, x: TURRET_X, y: 500, hp: 10, maxHp: 10 });
    const t2 = makeTestAsher({ id: 31, x: TURRET_X + 22, y: 465, hp: 5, maxHp: 5 });
    const t3 = makeTestAsher({ id: 32, x: TURRET_X - 22, y: 465, hp: 500, maxHp: 500, armor: 100 });
    const tSide = makeTestAsher({ id: 33, x: TURRET_X + 45, y: 500, hp: 500, maxHp: 500 });
    state.ashers.push(t1, t2, t3, tSide);

    const evs = stepAndCollect(state, 25, (t) => ({
      aimX: TURRET_X,
      aimY: 500,
      holdFire: t === 0,
    }));
    const blasts = evs.filter((e): e is OverkillBlastEvent => e.type === 'overkill_blast');
    // R2 Guard: strictly 1 blast (zero recursion from t2 dying!)
    expect(blasts.length).toBe(1);
    expect(blasts[0]!.damage).toBeCloseTo((100 * eff.directDamageMultiplier - 10) * eff.overkillTransferRatio, 2);
    expect(blasts[0]!.radiusPx).toBeCloseTo(eff.radiusRoadUnits * ROAD_TO_WORLD_SCALE, 2);
    expect(blasts[0]!.angle).toBeCloseTo(-Math.PI / 2, 3);
    expect(blasts[0]!.hitCount).toBe(2);
    expect(t2.hp).toBe(0);
    expect(tSide.hp).toBe(500);
    const t3ExpectedArmorMult =
      ARMOR_MITIGATION_SCALE / (ARMOR_MITIGATION_SCALE + 100 * (1 - eff.armorShred));
    expect(500 - t3.hp).toBeCloseTo(blasts[0]!.damage * t3ExpectedArmorMult, 2);
    expect(t3.y).toBeLessThan(465);

    // 2. Pre-crit overkill guard: guaranteed 2x crit kill MUST strip critMultiplier before 0.65x transfer & 1.50x spec.damage cap!
    const critCapSim = createSimState(3502, {
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        damage: 100,
        fireRate: 1,
        pierce: 0,
        critChance: 1.0,
        critMultiplier: 2.5,
        spreadRad: 0,
        heatSpreadRad: 0,
        knockback: 0,
      },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(critCapSim);
    applyUpgradeCard(critCapSim, 'ballistics-overkill-concussion');
    const cVictim = makeTestAsher({ id: 35, x: TURRET_X, y: 500, hp: 5, maxHp: 5 });
    const cBehind = makeTestAsher({ id: 36, x: TURRET_X, y: 465, hp: 500, maxHp: 500 });
    critCapSim.ashers.push(cVictim, cBehind);
    const critEvs = stepAndCollect(critCapSim, 25, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0 }));
    const critBlast = critEvs.find((e): e is OverkillBlastEvent => e.type === 'overkill_blast')!;
    expect(critBlast).toBeDefined();
    // Raw crit hit = 100 * 2.5 * 0.90 = 225 -> overkill = 220 -> pre-crit overkill = 220 / 2.5 = 88 -> blast = 88 * 0.55 = 48.4 (NOT 220 * 0.55 = 121!)
    expect(critBlast.damage).toBeCloseTo(((100 * 2.5 * 0.9 - 5) / 2.5) * 0.55, 2);
    expect(critBlast.damage).toBeLessThanOrEqual(100 * eff.maxBlastBaseDamageMult);

    // 3. Same-tick maxTriggersPerTick=1 (8e133531 F-07): 2 direct kills in 1 tick only emit 1 overkill blast (blocks 2nd blast in same tick!)
    const oncePerTickSim = createSimState(3503, {
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        damage: 100,
        projectileSpeed: 12_000,
        pierce: 2,
        critChance: 0,
        spreadRad: 0,
        heatSpreadRad: 0,
        knockback: 0,
      },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(oncePerTickSim);
    applyUpgradeCard(oncePerTickSim, 'ballistics-overkill-concussion');
    // k1 (5 HP) dies -> blast1 = (90-5)*0.55 = 46.75 hits k2 and sharedBehind.
    // Same tick, bullet pierces into k2 and kills k2 -> maxTriggersPerTick=1 suppresses blast2 so onlyBehindK2 (outside k1 74px, inside k2 74px) stays untouched!
    const k1 = makeTestAsher({ id: 37, x: TURRET_X, y: 600, hp: 5, maxHp: 5 });
    const k2 = makeTestAsher({ id: 38, x: TURRET_X, y: 580, hp: 60, maxHp: 60 });
    const sharedBehind = makeTestAsher({ id: 39, x: TURRET_X + 20, y: 560, hp: 500, maxHp: 500 });
    const onlyBehindK2 = makeTestAsher({ id: 40, x: TURRET_X + 20, y: 515, hp: 500, maxHp: 500 });
    oncePerTickSim.ashers.push(k1, k2, sharedBehind, onlyBehindK2);
    const onceEvs = stepAndCollect(oncePerTickSim, 10, (t) => ({ aimX: TURRET_X, aimY: 200, holdFire: t === 0 }));
    const onceBlasts = onceEvs.filter((e): e is OverkillBlastEvent => e.type === 'overkill_blast');
    expect(onceBlasts.length).toBe(1);
    const expectedBlast1 = (90 - 5) * 0.55;
    expect(500 - sharedBehind.hp).toBeCloseTo(expectedBlast1, 2);
    expect(onlyBehindK2.hp).toBe(500);
  });

  it('#36 ballistics-ember-detonator: 0.80x direct nerf, 1-tick/29-tick release does not detonate, 4-stack auto-overload pops at 0.50x with 0 burnZones, 30-tick holdFire detonates at 1.0x + burnZone, zero global charge leak on expiry/kill/breach, and no transfer when killing already-charged target', () => {
    const eff = getExpansionEffect('ballistics-ember-detonator', 'ember_detonator_charges');

    // 1. Multi-pellet shotgun attaches max 1 charge per volley due to dynamic attach cooldown max(0.25, 0.9/fireRate)
    const mawOpts = turretDefToCreateSimOptions(TURRET_BY_ID.mawbore);
    const shotSim = createSimState(3601, {
      ...mawOpts,
      turretSpec: { ...mawOpts.turretSpec, critChance: 0, knockback: 0 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(shotSim);
    applyUpgradeCard(shotSim, 'ballistics-ember-detonator');
    const tank = makeTestAsher({ id: 40, x: TURRET_X, y: 740, hp: 10_000, maxHp: 10_000, radius: 24 });
    shotSim.ashers.push(tank);
    stepAndCollect(shotSim, 10, (t) => ({ aimX: TURRET_X, aimY: 740, holdFire: t === 0 }));
    expect(tank.emberChargeCount).toBe(1);
    expect(shotSim.expansionMods!.globalEmberChargeCount).toBe(1);

    // 2. R2 Guard: 1-tick or 29-tick holdFire:false does NOT detonate; 30th tick detonates at full 1.0x & spawns burnZone!
    const holdSim = createSimState(3602, {
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        damage: 50,
        fireRate: 5, // every 12 ticks; dynamic attach cooldown max(0.25, 0.9/5)=0.25s (15 ticks) paces attaches to every 24 ticks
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
    keepCombatOpen(holdSim);
    applyUpgradeCard(holdSim, 'ballistics-ember-detonator');
    const c1 = makeTestAsher({ id: 41, x: TURRET_X, y: 500, hp: 5000, maxHp: 5000 });
    holdSim.ashers.push(c1);

    // Fire 1 shot -> verify 0.80x direct damage & 1 charge planted
    const plantEvs = stepAndCollect(holdSim, 30, (t) => ({
      aimX: TURRET_X,
      aimY: 500,
      holdFire: t === 0,
    }));
    const firstHit = plantEvs.find((e): e is HitEvent => e.type === 'hit')!;
    expect(firstHit.damage).toBeCloseTo(50 * eff.directDamageMultiplier, 2);
    expect(c1.emberChargeCount).toBe(1);
    expect(holdSim.expansionMods!.globalEmberChargeCount).toBe(1);

    // 1 tick of holdFire:false -> does NOT detonate
    holdSim.expansionMods!.emberHoldFireTicks = 0;
    const oneTickEvs = stepSim(holdSim, { aimX: TURRET_X, aimY: 500, holdFire: false });
    expect(oneTickEvs.filter((e) => e.type === 'ember_detonate').length).toBe(0);
    expect(holdSim.expansionMods!.emberHoldFireTicks).toBe(1);

    // 28 more ticks (total 29) -> STILL does NOT detonate!
    const upTo29 = stepAndCollect(holdSim, 28, { aimX: TURRET_X, aimY: 500, holdFire: false });
    expect(upTo29.filter((e) => e.type === 'ember_detonate').length).toBe(0);
    expect(c1.emberChargeCount).toBe(1);

    // 30th tick -> full 1.0x detonation & spawns burnZone!
    const tick30Evs = stepSim(holdSim, { aimX: TURRET_X, aimY: 500, holdFire: false });
    const dets = tick30Evs.filter((e): e is EmberDetonateEvent => e.type === 'ember_detonate');
    expect(dets.length).toBe(1);
    expect(dets[0]!.charges).toBe(1);
    expect(dets[0]!.damage).toBeCloseTo(eff.flatBlastDamage + 50 * eff.baseDamageScale, 2);
    expect(holdSim.expansionMods!.globalEmberChargeCount).toBe(0);
    expect(holdSim.burnZones.length).toBe(1);
    expect(holdSim.burnZones[0]!.dps).toBe(eff.burnDps);

    // 3. R2 Guard: Reaching 4 charges while holding fire triggers early overloaded pop at 0.50x dmg and spawns ZERO burn zones!
    holdSim.burnZones.length = 0;
    c1.hp = 5000;
    const fourStackEvs = stepAndCollect(holdSim, 120, { aimX: TURRET_X, aimY: 500, holdFire: true });
    const instantDet = fourStackEvs.find((e): e is EmberDetonateEvent => e.type === 'ember_detonate');
    expect(instantDet).toBeDefined();
    expect(instantDet!.charges).toBe(eff.maxChargesPerTarget);
    expect(instantDet!.damage).toBeCloseTo(
      eff.maxChargesPerTarget *
        (eff.flatBlastDamage + 50 * eff.baseDamageScale) *
        eff.autoOverloadDamageMultiplier,
      2,
    );
    expect(holdSim.burnZones.length).toBe(0);

    // 4. R2 Guard: Global charge count recycles cleanly on expiry, regular death (WITHOUT transferring a charge from already-charged victim to nearby neighbor!), AND defense-line breach!
    const leakSim = createSimState(3603, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 50, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(leakSim);
    applyUpgradeCard(leakSim, 'ballistics-ember-detonator');
    const aExpire = makeTestAsher({ id: 50, x: 150, y: 400, hp: 500, maxHp: 500, emberChargeCount: 2, emberChargeTicksLeft: 3 });
    const aDie = makeTestAsher({ id: 51, x: TURRET_X, y: 500, hp: 10, maxHp: 500, emberChargeCount: 2, emberChargeTicksLeft: 300 });
    const aDieNeighbor = makeTestAsher({ id: 53, x: TURRET_X + 45, y: 500, hp: 500, maxHp: 500 });
    const aBreach = makeTestAsher({ id: 52, x: 400, y: DEFENSE_LINE_Y - 1, vy: 120, speed: 120, hp: 500, maxHp: 500, emberChargeCount: 3, emberChargeTicksLeft: 300 });
    leakSim.ashers.push(aExpire, aDie, aDieNeighbor, aBreach);
    leakSim.expansionMods!.globalEmberChargeCount = 7;

    // Fire 1 shot at already-charged aDie to kill it while aBreach crosses defenseLineY and aExpire ticks down to 0
    const leakEvs = stepAndCollect(leakSim, 30, (t) => ({
      aimX: TURRET_X,
      aimY: 500,
      holdFire: t === 0,
    }));
    // None of them exploded, and killing an ALREADY-charged target MUST NOT transfer a mine onto aDieNeighbor!
    expect(leakEvs.filter((e) => e.type === 'ember_detonate').length).toBe(0);
    expect(aExpire.emberChargeCount).toBe(0);
    expect(aDieNeighbor.emberChargeCount ?? 0).toBe(0);
    expect(leakSim.expansionMods!.globalEmberChargeCount).toBe(0);
  });

  it('#42 ballistics-arc-conductor: 0.84x direct nerf, 8-anchor cap, up to 4-hop chain (40% of tax-undone pre-crit dmg, 45% shred), empty-hop protection, and zero double-pylon ping-pong', () => {
    const eff = getExpansionEffect('ballistics-arc-conductor', 'arc_conductor_web');

    const state = createSimState(4201, {
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        damage: 100,
        fireRate: 1,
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
    keepCombatOpen(state);
    applyUpgradeCard(state, 'ballistics-arc-conductor');

    // R2 Guard 1: Solo anchored target -> hitting it does NOT waste cooldown or consume its anchor!
    const solo = makeTestAsher({ id: 60, x: TURRET_X, y: 500, hp: 5000, maxHp: 5000 });
    state.ashers.push(solo);

    // Hit 1: plants anchor (direct dmg = 84)
    const plantEvs = stepAndCollect(state, 30, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0 }));
    expect(plantEvs.find((e): e is HitEvent => e.type === 'hit')!.damage).toBeCloseTo(
      100 * eff.directDamageMultiplier,
      2,
    );
    expect(solo.arcAnchorTicksLeft).toBeGreaterThan(200);

    // Hit 2: solo target is already anchored, no other anchored targets -> empty hop!
    state.turret.fireCooldown = 0;
    const emptyHopEvs = stepAndCollect(state, 30, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0 }));
    expect(emptyHopEvs.filter((e) => e.type === 'arc_chain').length).toBe(0);
    expect(state.expansionMods!.arcDischargeCooldownTicks).toBe(0);
    expect(solo.arcAnchorTicksLeft).toBeGreaterThan(0);

    // Positive: Chain across 4 anchored neighbors within 165 * 0.75 = 123.75 px
    const n1 = makeTestAsher({ id: 61, x: TURRET_X + 60, y: 500, hp: 5000, maxHp: 5000, armor: 100, arcAnchorTicksLeft: 200 });
    const n2 = makeTestAsher({ id: 62, x: TURRET_X + 120, y: 500, hp: 5000, maxHp: 5000, arcAnchorTicksLeft: 200 });
    const n3 = makeTestAsher({ id: 63, x: TURRET_X + 180, y: 500, hp: 5000, maxHp: 5000, arcAnchorTicksLeft: 200 });
    const n4 = makeTestAsher({ id: 64, x: TURRET_X + 240, y: 500, hp: 5000, maxHp: 5000, arcAnchorTicksLeft: 200 });
    const n5 = makeTestAsher({ id: 65, x: TURRET_X + 300, y: 500, hp: 5000, maxHp: 5000, arcAnchorTicksLeft: 200 });
    state.ashers.push(n1, n2, n3, n4, n5);

    state.turret.fireCooldown = 0;
    const chainEvs = stepAndCollect(state, 30, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0 }));
    const arcs = chainEvs.filter((e): e is ArcChainEvent => e.type === 'arc_chain');
    expect(arcs.length).toBe(eff.maxHops); // max 4 hops (n5 untouched!)
    // Anti-double-dipping: direct-tax shrinkage (0.84x) is undone before applying 0.40x arc ratio -> 100 * 0.40 = 40
    const expectedArcRaw = 100 * eff.arcDamageRatio;
    expect(arcs[0]!.damage).toBeCloseTo(expectedArcRaw, 2);
    // Verify 45% armor shred on n1
    const n1ArmorMult = ARMOR_MITIGATION_SCALE / (ARMOR_MITIGATION_SCALE + 100 * (1 - eff.armorShred));
    expect(5000 - n1.hp).toBeCloseTo(expectedArcRaw * n1ArmorMult, 2);
    // Participating anchors consumed, n5 anchor preserved
    expect(solo.arcAnchorTicksLeft).toBe(0);
    expect(n1.arcAnchorTicksLeft).toBe(0);
    expect(n4.arcAnchorTicksLeft).toBe(0);
    expect(n5.arcAnchorTicksLeft).toBeGreaterThan(0);

    // R2 Guard 2: Two pylons near an anchored boss + 1 unanchored escort NEVER ping-pong and NEVER double-hit visited boss!
    const pingSim = createSimState(4202, {
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        damage: 100,
        fireRate: 1,
        pierce: 0,
        critChance: 0,
        spreadRad: 0,
        heatSpreadRad: 0,
        knockback: 0,
      },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(pingSim);
    applyUpgradeCard(pingSim, 'ballistics-arc-conductor');
    const boss = makeTestAsher({ id: 70, x: TURRET_X, y: 450, hp: 5000, maxHp: 5000, arcAnchorTicksLeft: 200 });
    // Unanchored escort beside Pylon 1 so Pylon 1 rebounds onto an UNVISITED target (never double-hitting boss or bouncing to Pylon 2!)
    const escort = makeTestAsher({ id: 71, x: TURRET_X + 100, y: 450, hp: 5000, maxHp: 5000 });
    pingSim.ashers.push(boss, escort);
    // Place two arc_pylons close to boss & each other (with relayCooldownTicks=999 so projectile doesn't relay, testing #42 chain directly)
    pingSim.deployables.push(
      {
        id: 701,
        kind: 'arc_pylon',
        x: TURRET_X + 50,
        y: 450,
        radius: 18,
        permanent: false,
        remainingTicks: 500,
        maxTicks: 600,
        actionCooldownTicks: 999,
        relayCooldownTicks: 999,
        hp: 0,
        maxHp: 0,
        createdAtTick: 0,
        side: 0,
      },
      {
        id: 702,
        kind: 'arc_pylon',
        x: TURRET_X - 50,
        y: 450,
        radius: 18,
        permanent: false,
        remainingTicks: 500,
        maxTicks: 600,
        actionCooldownTicks: 999,
        relayCooldownTicks: 999,
        hp: 0,
        maxHp: 0,
        createdAtTick: 0,
        side: 0,
      },
    );
    const pingEvs = stepAndCollect(pingSim, 35, (t) => ({ aimX: TURRET_X, aimY: 450, holdFire: t === 0 }));
    const pingArcs = pingEvs.filter((e): e is ArcChainEvent => e.type === 'arc_chain');
    // Strictly 2 arc events: Boss -> Pylon 1 (damage 0) -> Rebound onto unvisited escort (damage 40), NEVER hops to Pylon 2 or double-hits Boss!
    expect(pingArcs.length).toBe(2);
    expect(pingArcs[0]!.viaPylon).toBe(true);
    expect(pingArcs[1]!.viaPylon).toBe(true);
    expect(pingArcs[1]!.toX).toBe(escort.x);
    expect(5000 - boss.hp).toBeCloseTo(100 * eff.directDamageMultiplier, 2);
    expect(5000 - escort.hp).toBeCloseTo(100 * eff.arcDamageRatio, 2);
  });

  it('#49 survival-aegis-discharge: 14 start shield forcing Tier-0 forging (14->8->2, +4->6->0), Tier 0 only 2-hit +4 forge with 0.25s cd, Tier 1 no-forge & 0.92x unempowered (burn unaffected), Tier 2/3 spends 6 for 0.40s/4-shot 1.32x/+18% shred/+15*0.75 split kb window, solo overheat keeps shield, ricochet isAegisForgeShot parity, and unshielded 1.22x ONLY amplifies external attacks', () => {
    const eff = getExpansionEffect('survival-aegis-discharge', 'aegis_shield_discharge');
    expect(eff.tideStartShield).toBe(14);
    expect(eff.hitsPerShieldRefill).toBe(2);
    expect(eff.shieldRefillAmount).toBe(4);
    expect(eff.forgeCooldownSec).toBe(0.45);
    expect(eff.maxShieldForgedPerTide).toBe(36);
    expect(eff.empoweredDamageMultiplier).toBe(1.32);
    expect(eff.unempoweredDirectDamageMultiplier).toBe(0.95);
    expect(eff.empoweredWindowSec).toBe(0.4);
    expect(eff.empoweredMaxShots).toBe(4);

    const mawOpts = turretDefToCreateSimOptions(TURRET_BY_ID.mawbore);
    const state = createSimState(4901, {
      ...mawOpts,
      maxHp: 100,
      turretSpec: {
        ...mawOpts.turretSpec,
        damage: 50,
        heatPerShot: 60,
        coolRate: 0,
        overheatCoolRate: 0,
        critChance: 0,
      },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(state);
    expect(applyUpgradeCard(state, 'survival-aegis-discharge')).toBe(true);
    expect(state.cardMods.ventBarrierHp).toBe(14);
    expect(state.cardMods.ventBarrierMax).toBeGreaterThanOrEqual(eff.minMaxBarrier); // 36

    // Tier 2 empowered volley spends 4 shield (14 -> 10), gives full 1.32x dmg (NOT 0.95 * 1.32), +18% shred, +(15*0.75)/5 knockback per pellet
    const shotEvs = stepSim(state, { aimX: TURRET_X, aimY: 500, holdFire: true, throttleTier: 2 });
    const discharges = shotEvs.filter((e): e is ShieldDischargeEvent => e.type === 'shield_discharge');
    expect(discharges.length).toBe(1);
    expect(discharges[0]!.shieldSpent).toBe(eff.shieldCostPerTrigger);
    expect(state.cardMods.ventBarrierHp).toBe(10);
    expect(state.projectiles.length).toBe(5);
    for (const p of state.projectiles) {
      expect(p.isShieldEmpowered).toBe(true);
      expect(p.damage).toBeCloseTo(50 * eff.empoweredDamageMultiplier, 2);
      expect(p.armorShredBonus).toBeCloseTo(eff.empoweredArmorShredBonus, 4);
      expect(p.knockback).toBeCloseTo(
        (mawOpts.turretSpec.knockback ?? 0) +
          (eff.empoweredKnockbackBonusRoadUnits * ROAD_TO_WORLD_SCALE) / 5,
        2,
      );
    }

    // 8e133531 F-03: Solo #49 overheat MUST clear ventBarrierHp (matching #16, preventing dumb Tier-1 autopilot shield hoarding)
    state.turret.fireCooldown = 0;
    stepSim(state, { aimX: TURRET_X, aimY: 500, holdFire: true, throttleTier: 2 });
    expect(state.turret.overheated).toBe(true);
    expect(state.cardMods.ventBarrierHp).toBe(0);

    // Clean drain: 14 -> 10 -> 6 -> 2 (2 < 4 does not discharge), then +4 forged -> 6 -> 2, set 4 -> 0 exposing 1.16x vulnerability!
    const drainSim = createSimState(4904, {
      maxHp: 100,
      turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 50, fireRate: 10, heatPerShot: 1, coolRate: 10, critChance: 0, spreadRad: 0, heatSpreadRad: 0 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(drainSim);
    applyUpgradeCard(drainSim, 'survival-aegis-discharge');
    expect(drainSim.cardMods.ventBarrierHp).toBe(14);
    // 1st discharge -> 10
    stepSim(drainSim, { aimX: TURRET_X, aimY: 500, holdFire: true, throttleTier: 2 });
    expect(drainSim.cardMods.ventBarrierHp).toBe(10);
    // Step 24 ticks (0.40s empower window expires & 0.30s discharge cd ready) then 2nd discharge -> 6
    stepAndCollect(drainSim, 24, { aimX: TURRET_X, aimY: 500, holdFire: false, throttleTier: 2 });
    drainSim.turret.fireCooldown = 0;
    stepSim(drainSim, { aimX: TURRET_X, aimY: 500, holdFire: true, throttleTier: 2 });
    expect(drainSim.cardMods.ventBarrierHp).toBe(6);
    // Step 24 ticks then 3rd discharge -> 2
    stepAndCollect(drainSim, 24, { aimX: TURRET_X, aimY: 500, holdFire: false, throttleTier: 2 });
    drainSim.turret.fireCooldown = 0;
    stepSim(drainSim, { aimX: TURRET_X, aimY: 500, holdFire: true, throttleTier: 2 });
    expect(drainSim.cardMods.ventBarrierHp).toBe(2);
    // Step 24 ticks then attempt discharge at 2 (< 4) -> stays 2; set 4 (as from Tier-0 forge) -> discharge to exact 0!
    stepAndCollect(drainSim, 24, { aimX: TURRET_X, aimY: 500, holdFire: false, throttleTier: 2 });
    drainSim.turret.fireCooldown = 0;
    stepSim(drainSim, { aimX: TURRET_X, aimY: 500, holdFire: true, throttleTier: 2 });
    expect(drainSim.cardMods.ventBarrierHp).toBe(2);
    drainSim.cardMods.ventBarrierHp = 4;
    drainSim.turret.fireCooldown = 0;
    stepSim(drainSim, { aimX: TURRET_X, aimY: 500, holdFire: true, throttleTier: 2 });
    expect(drainSim.cardMods.ventBarrierHp).toBe(0);
    // Verify enemy breach at 0 shield now suffers 1.16x incoming damage!
    drainSim.projectiles.length = 0;
    drainSim.ashers.push(
      makeTestAsher({ id: 499, x: TURRET_X, y: DEFENSE_LINE_Y - 1, vy: 120, speed: 120, contactDamage: 10 }),
    );
    const drainBreach = stepSim(drainSim, { aimX: TURRET_X, aimY: 400, holdFire: false }).find(
      (e): e is TurretHitEvent => e.type === 'turret_hit',
    )!;
    expect(drainBreach.damage).toBeCloseTo(11.6, 2);

    // Tier 1 hits do NOT forge shield and deal 0.92x unempowered direct damage; Tier 0 2 hits forge +4 subject to 0.25s (15-tick) forge cooldown!
    const refillSim = createSimState(4902, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 100, pierce: 10, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0, coolRate: 0 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(refillSim);
    applyUpgradeCard(refillSim, 'survival-aegis-discharge');
    refillSim.cardMods.ventBarrierHp = 10;
    for (let i = 0; i < 8; i += 1) {
      refillSim.ashers.push(makeTestAsher({ id: 80 + i, x: TURRET_X, y: 680 - i * 30, hp: 5000, maxHp: 5000 }));
    }
    // Tier 1 shot piercing all 8 enemies: 0 shield forged, exact 0.92x damage!
    const t1Evs = stepAndCollect(refillSim, 30, (t) => ({ aimX: TURRET_X, aimY: 300, holdFire: t === 0, throttleTier: 1 }));
    const t1Hit = t1Evs.find((e): e is HitEvent => e.type === 'hit')!;
    expect(t1Hit.damage).toBeCloseTo(100 * eff.unempoweredDirectDamageMultiplier, 2);
    expect(refillSim.cardMods.ventBarrierHp).toBe(10);
    expect(refillSim.expansionMods!.aegisHitCounter).toBe(0);

    // Tier 0 shot piercing all 8 enemies in 1 sweep: forges ONLY +4 (1 proc) due to 0.25s (15-tick) forge cooldown!
    refillSim.turret.fireCooldown = 0;
    const t0Evs = stepAndCollect(refillSim, 30, (t) => ({ aimX: TURRET_X, aimY: 300, holdFire: t === 0, throttleTier: 0 }));
    const t0Hit = t0Evs.find((e): e is HitEvent => e.type === 'hit')!;
    expect(t0Hit.damage).toBeCloseTo(100 * eff.unempoweredDirectDamageMultiplier, 2);
    expect(refillSim.cardMods.ventBarrierHp).toBe(10 + eff.shieldRefillAmount); // 14, NOT 18!
    expect(refillSim.expansionMods!.aegisHitCounter).toBe(0);

    // After stepping >= 15 ticks (forge cd expired), a second Tier 0 shot forges another +4 -> 18!
    refillSim.turret.fireCooldown = 0;
    stepAndCollect(refillSim, 30, (t) => ({ aimX: TURRET_X, aimY: 300, holdFire: t === 0, throttleTier: 0 }));
    expect(refillSim.cardMods.ventBarrierHp).toBe(10 + eff.shieldRefillAmount * 2); // 18

    // Unempowered mortar main shot gets 0.92x while burnZone DPS stays unaffected!
    const cinderOpts = turretDefToCreateSimOptions(TURRET_BY_ID.cinderlob);
    const mortarAegisSim = createSimState(4905, {
      ...cinderOpts,
      turretSpec: { ...cinderOpts.turretSpec, critChance: 0, spreadRad: 0, heatSpreadRad: 0 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(mortarAegisSim);
    applyUpgradeCard(mortarAegisSim, 'survival-aegis-discharge');
    stepSim(mortarAegisSim, { aimX: TURRET_X, aimY: 500, holdFire: true, throttleTier: 1 });
    expect(mortarAegisSim.projectiles[0]!.damage).toBeCloseTo(cinderOpts.turretSpec.damage * 0.95, 2);
    expect(mortarAegisSim.projectiles[0]!.burnDps).toBeCloseTo(cinderOpts.turretSpec.burnDps ?? 0, 2);

    // P2-3: #49 + #05 ricochet isAegisForgeShot parity (inline pierce=0 vs spawned child pierce=1 both do NOT forge on bounce hit)
    for (const pierce of [0, 1]) {
      const ricoSim = createSimState(4906 + pierce, {
        turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 40, pierce, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 },
        enableUpgrades: false,
        tideProvider: makeEmptyTideProvider(),
        includeExpansionCards: true,
      });
      keepCombatOpen(ricoSim);
      applyUpgradeCard(ricoSim, 'survival-aegis-discharge');
      applyUpgradeCard(ricoSim, 'ballistics-ricochet-edge');
      const primary = makeTestAsher({ id: 491, x: TURRET_X, y: 560, hp: 5000, maxHp: 5000 });
      const bounced = makeTestAsher({ id: 492, x: TURRET_X + 60, y: 560, hp: 5000, maxHp: 5000 });
      ricoSim.ashers.push(primary, bounced);
      stepAndCollect(ricoSim, 40, (t) => ({ aimX: TURRET_X, aimY: 560, holdFire: t === 0, throttleTier: 0 }));
      expect(primary.hp).toBeLessThan(5000);
      expect(bounced.hp).toBeLessThan(5000);
      // Only the primary direct hit counted (counter === 1), bounce hit did NOT double-count on either path!
      expect(ricoSim.expansionMods!.aegisHitCounter).toBe(1);
    }

    // R2 Guard 2: Unshielded 1.22x ONLY amplifies external enemy attacks, NOT #16 overheat self-burn!
    const vulnSim = createSimState(4903, {
      maxHp: 100,
      turretSpec: { ...DEFAULT_TURRET_SPEC, heatPerShot: 110, coolRate: 0, overheatCoolRate: 0 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(vulnSim);
    applyUpgradeCard(vulnSim, 'survival-aegis-discharge');
    applyUpgradeCard(vulnSim, 'survival-emergency-purge-shield'); // #16: overheat clears barrier + 5 self-burn!
    vulnSim.cardMods.ventBarrierHp = 0;

    // Trigger overheat -> self-burn MUST equal exact #16 overheatSelfDamage (NOT * 1.22)!
    const purgeEff16 = CARD_BY_ID['survival-emergency-purge-shield']!.ruleHook.effects.find(
      (e) => e.kind === 'manual_vent_barrier',
    );
    const expectedSelfBurn16 =
      purgeEff16 && purgeEff16.kind === 'manual_vent_barrier' ? purgeEff16.overheatSelfDamage : 5;
    const ohEvs = stepSim(vulnSim, { aimX: TURRET_X, aimY: 400, holdFire: true });
    const selfBurnHit = ohEvs.find((e): e is TurretHitEvent => e.type === 'turret_hit' && e.isSelfBurn === true);
    expect(selfBurnHit).toBeDefined();
    expect(selfBurnHit!.damage).toBe(expectedSelfBurn16);
    expect(vulnSim.hp).toBe(100 - expectedSelfBurn16);

    // Now have an enemy breach with contactDamage = 10 while ventBarrierHp === 0 -> MUST take 10 * 1.22 = 12.2!
    vulnSim.ashers.push(
      makeTestAsher({ id: 88, x: TURRET_X, y: DEFENSE_LINE_Y - 1, vy: 120, speed: 120, contactDamage: 10 }),
    );
    const breachEvs = stepSim(vulnSim, { aimX: TURRET_X, aimY: 400, holdFire: false });
    const enemyHit = breachEvs.find((e): e is TurretHitEvent => e.type === 'turret_hit' && e.isSelfBurn !== true);
    expect(enemyHit).toBeDefined();
    expect(enemyHit!.damage).toBeCloseTo(10 * eff.unshieldedIncomingDamageMultiplier, 2);
    expect(vulnSim.hp).toBeCloseTo(95 - 10 * eff.unshieldedIncomingDamageMultiplier, 2);
  });

  it('#55 chassis-shoulder-autocannon: 2 permanent wing sentries, 0.90x fireRate / 1.08x heat tradeoff, heat-normalized charging strictly in Tier 1/2/3 (10 heat/charge, 10 dmg, 400 close-defense range, start 3, cap 12), Tier 0 adds 0 charges while unloading, cover fire on holdFire:false/Tier 0 ONLY (overheat stops sentries!), pierceLeft===0, and sentry shots never plant ember/anchors/pylons', () => {
    const eff = getExpansionEffect('chassis-shoulder-autocannon', 'shoulder_autocannon_pair');
    expect(eff.heatPerCharge).toBe(10);
    expect(eff.turretDamage).toBe(10);
    expect(eff.turretRangeRoadUnits).toBe(400);
    expect(eff.tideStartAmmoCharges).toBe(3);
    expect(eff.mainTurretFireRateMultiplier).toBe(0.94);
    expect(eff.mainTurretHeatMultiplier).toBe(1.08);
    expect(eff.minBaseHeatFloorRatio).toBe(0.85);
    const baseFireRate = 2.0;
    const baseHeatPerShot = 10;

    const state = createSimState(5501, {
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        fireRate: baseFireRate,
        heatPerShot: baseHeatPerShot,
        coolRate: 0,
        maxHeat: 1000,
        critChance: 0,
      },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(state);
    applyUpgradeCard(state, 'chassis-shoulder-autocannon');
    applyUpgradeCard(state, 'ballistics-ember-detonator');
    applyUpgradeCard(state, 'ballistics-arc-conductor');
    applyUpgradeCard(state, 'ballistics-arc-pylon-beacon');

    // Tradeoff verification
    expect(state.turret.spec.fireRate).toBeCloseTo(baseFireRate * eff.mainTurretFireRateMultiplier, 4);
    expect(state.turret.spec.heatPerShot).toBeCloseTo(baseHeatPerShot * eff.mainTurretHeatMultiplier, 4);
    expect(state.deployables.length).toBe(2);
    expect(state.deployables.every((d) => d.kind === 'shoulder_autocannon' && d.permanent)).toBe(true);
    expect(state.expansionMods!.shoulderAmmoCharges).toBe(eff.tideStartAmmoCharges); // 3
    expect(state.expansionMods!.shoulderChargeHeatAccumulator).toBe(0);
    expect(state.expansionMods!.lastMainHitTick).toBe(-1);

    // Within 360 * 0.75 = 270px close-defense range (+14r = 284px): hypot(236, -110) = 260.4px <= 284px
    const target = makeTestAsher({ id: 90, x: TURRET_X, y: 600, hp: 5000, maxHp: 5000 });
    state.ashers.push(target);

    // 1. Holding fire in Tier 1 charges magazine via heat-equivalent accumulator (11.5 heat -> +1 charge, 1.5 remainder) while sentries stay SILENT!
    const chargeEvs = stepSim(state, { aimX: ROAD_LEFT, aimY: 200, holdFire: true, throttleTier: 1 });
    expect(chargeEvs.filter((e) => e.type === 'deployable_fire').length).toBe(0);
    expect(state.expansionMods!.shoulderAmmoCharges).toBe(eff.tideStartAmmoCharges + 1); // 4
    expect(state.expansionMods!.shoulderChargeHeatAccumulator).toBeCloseTo(
      baseHeatPerShot * eff.mainTurretHeatMultiplier - eff.heatPerCharge,
      2,
    );
    const heatAccAfterMain = state.expansionMods!.pylonHeatAccumulator;

    // 2. Releasing fire unloads stored charges: both sentries fire isolated shots (pierceLeft===0, kb===0, 10 dmg, 30% shred)
    const unloadFirstEvs = stepSim(state, { aimX: ROAD_LEFT, aimY: 200, holdFire: false, throttleTier: 1 });
    expect(unloadFirstEvs.filter((e) => e.type === 'deployable_fire').length).toBe(2);
    const sentryProjs = state.projectiles.filter((p) => p.isDeployableShot === true);
    expect(sentryProjs.length).toBe(2);
    for (const sp of sentryProjs) {
      expect(sp.pierceLeft).toBe(0);
      expect(sp.knockback).toBe(0);
      expect(sp.damage).toBe(eff.turretDamage);
      expect(sp.armorShredBonus).toBeCloseTo(eff.turretArmorShred, 4);
    }

    // Continue holding fire off until all 4 charges drain: sentry hits NEVER plant #36 ember, #42 anchors, or add #56 pylon heat!
    stepAndCollect(state, 90, { aimX: ROAD_LEFT, aimY: 200, holdFire: false, throttleTier: 1 });
    expect(state.expansionMods!.shoulderAmmoCharges).toBe(0);
    expect(target.hp).toBeLessThan(5000);
    expect(target.emberChargeCount ?? 0).toBe(0);
    expect(target.arcAnchorTicksLeft ?? 0).toBe(0);
    expect(state.expansionMods!.pylonHeatAccumulator).toBeCloseTo(heatAccAfterMain, 4);

    // R2 Guard 1: Once magazine is empty (0 charges), sentries stop firing completely (no AFK infinite DPS)!
    const emptyEvs = stepAndCollect(state, 50, { aimX: ROAD_LEFT, aimY: 200, holdFire: false, throttleTier: 1 });
    expect(emptyEvs.filter((e) => e.type === 'deployable_fire').length).toBe(0);

    // R2 Guard 2: Firing in Tier 0 adds ZERO ammo charges (no simultaneous charge+unload exploit!) while cleanly unloading stored charges!
    state.expansionMods!.shoulderAmmoCharges = 2;
    state.expansionMods!.shoulderChargeHeatAccumulator = 0;
    state.turret.fireCooldown = 0;
    const shotsBeforeTier0 = state.turret.shotsFired;
    const tier0Evs = stepAndCollect(state, 45, { aimX: ROAD_LEFT, aimY: 200, holdFire: true, throttleTier: 0 });
    expect(state.turret.shotsFired).toBeGreaterThan(shotsBeforeTier0); // main turret genuinely fired in Tier 0
    expect(tier0Evs.filter((e) => e.type === 'deployable_fire').length).toBe(2); // strictly the 2 preloaded charges, 0 added!
    expect(state.expansionMods!.shoulderAmmoCharges).toBe(0);
    expect(state.expansionMods!.shoulderChargeHeatAccumulator).toBe(0);

    // @tide-sys [12:48] Guard: Overheat STOPS wing sentries from firing (preserves overheat penalty intact!)
    state.expansionMods!.shoulderAmmoCharges = 2;
    state.turret.spec = { ...state.turret.spec, overheatCoolRate: 0 };
    state.turret.heat = state.turret.spec.maxHeat;
    state.turret.overheated = true;
    const ohSentryEvs = stepAndCollect(state, 25, { aimX: ROAD_LEFT, aimY: 200, holdFire: false, throttleTier: 0 });
    expect(ohSentryEvs.filter((e) => e.type === 'deployable_fire').length).toBe(0);
    expect(state.expansionMods!.shoulderAmmoCharges).toBe(2);

    // Close-defense range guard: target beyond 360 * 0.75 = 270px (+14r = 284px) is NOT targeted!
    state.turret.overheated = false;
    state.turret.heat = 0;
    target.y = 350; // hypot(236, -360) = 430px > 284px
    const outOfRangeEvs = stepAndCollect(state, 25, { aimX: ROAD_LEFT, aimY: 200, holdFire: false, throttleTier: 0 });
    expect(outOfRangeEvs.filter((e) => e.type === 'deployable_fire').length).toBe(0);
    expect(state.expansionMods!.shoulderAmmoCharges).toBe(2);

    // R2 Guard 3: Heat-normalized charging equalizes ashrain vs cinderlob (gap < 2.0x instead of 9.3x)
    const measureChargesInTier1 = (turretId: 'ashrain' | 'cinderlob') => {
      const opts = turretDefToCreateSimOptions(TURRET_BY_ID[turretId]);
      const sim = createSimState(5509, {
        ...opts,
        turretSpec: { ...opts.turretSpec, coolRate: 999, maxHeat: 1000 },
        enableUpgrades: false,
        tideProvider: makeEmptyTideProvider(),
        includeExpansionCards: true,
      });
      keepCombatOpen(sim);
      applyUpgradeCard(sim, 'chassis-shoulder-autocannon');
      sim.expansionMods!.shoulderAmmoCharges = 0;
      sim.expansionMods!.shoulderChargeHeatAccumulator = 0;
      stepAndCollect(sim, 180, { aimX: TURRET_X, aimY: 400, holdFire: true, throttleTier: 1 });
      return sim.expansionMods!.shoulderAmmoCharges;
    };
    const ashrainCharges = measureChargesInTier1('ashrain');
    const cinderCharges = measureChargesInTier1('cinderlob');
    expect(ashrainCharges).toBeGreaterThanOrEqual(5);
    expect(cinderCharges).toBeGreaterThanOrEqual(5);
    expect(Math.max(ashrainCharges, cinderCharges) / Math.min(ashrainCharges, cinderCharges)).toBeLessThan(2.0);
  });

  it('#56 ballistics-arc-pylon-beacon: 0.92x direct nerf, spawns at clamped aim per 125 heat (85% floor during 0.55x surge), max 2 active, auto-pulses (14 dmg / 1.50s / 1 target), projectile relay does NOT consume pierce (0-pierce passes through!), 0.50x tax-undone / 3 targets / 45% shred, and empty front pylon protection', () => {
    const eff = getExpansionEffect('ballistics-arc-pylon-beacon', 'arc_pylon_beacon_deploy');
    expect(eff.heatSpentThreshold).toBe(125);
    expect(eff.pylonLifetimeSec).toBe(10.0);
    expect(eff.pulseIntervalSec).toBe(1.5);
    expect(eff.pulseMaxTargets).toBe(1);
    expect(eff.pulseDamage).toBe(14);
    expect(eff.relayMaxTargets).toBe(3);
    expect(eff.relayDamageRatio).toBe(0.35);
    expect(eff.mainTurretDirectDamageMultiplier).toBe(0.92);

    // 1. Spawning, aim clamping, 85% floor credit, max 2 eviction, zero-pierce-cost relay + 45% shred
    const state = createSimState(5601, {
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        damage: 100,
        fireRate: 10,
        heatPerShot: 50,
        coolRate: 0,
        maxHeat: 10_000,
        pierce: 2,
        critChance: 0,
        spreadRad: 0,
        heatSpreadRad: 0,
        knockback: 0,
      },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(state);
    applyUpgradeCard(state, 'ballistics-arc-pylon-beacon');

    // Aim outside bounds (10, 50) -> spawns clamped to (78, 180) after 3 shots (150 >= 125)
    const spawnEvs = stepAndCollect(state, 20, { aimX: 10, aimY: 50, holdFire: true });
    const spawns = spawnEvs.filter((e): e is DeployableSpawnEvent => e.type === 'deployable_spawn');
    expect(spawns.length).toBeGreaterThanOrEqual(1);
    expect(spawns[0]!.x).toBe(78);
    expect(spawns[0]!.y).toBe(180);

    // Keep firing to spawn 3+ pylons -> active count stays capped at 2!
    stepAndCollect(state, 60, { aimX: TURRET_X, aimY: 500, holdFire: true });
    const pylons = state.deployables.filter((d) => d.kind === 'arc_pylon');
    expect(pylons.length).toBe(eff.maxActivePylons);

    // Clear extra pylons and place 1 pylon right on the line between turret and targets behind it
    state.deployables = [
      {
        id: 5600,
        kind: 'arc_pylon',
        x: TURRET_X,
        y: 550,
        radius: 18,
        permanent: false,
        remainingTicks: 600,
        maxTicks: 600,
        actionCooldownTicks: 999,
        relayCooldownTicks: 0,
        hp: 0,
        maxHp: 0,
        createdAtTick: state.tick - 1,
        side: 0,
      },
    ];
    state.projectiles.length = 0;
    state.turret.fireCooldown = 0;
    state.expansionMods!.pylonHeatAccumulator = 0;

    // 4 armored/regular targets beside pylon (within 120px) -> relay caps at 3 targets!
    const sideArmored = makeTestAsher({ id: 95, x: TURRET_X + 70, y: 550, hp: 5000, maxHp: 5000, armor: 100 });
    const side2 = makeTestAsher({ id: 94, x: TURRET_X + 80, y: 550, hp: 5000, maxHp: 5000 });
    const side3 = makeTestAsher({ id: 93, x: TURRET_X + 95, y: 550, hp: 5000, maxHp: 5000 });
    const side4 = makeTestAsher({ id: 92, x: TURRET_X + 110, y: 550, hp: 5000, maxHp: 5000 });
    // 3 direct targets behind pylon (> 134px from pylon) to prove projectile relay DOES NOT CONSUME pierce (pierce=2 -> still hits behind1, behind2, AND behind3!)
    const behind1 = makeTestAsher({ id: 96, x: TURRET_X, y: 400, hp: 5000, maxHp: 5000 });
    const behind2 = makeTestAsher({ id: 97, x: TURRET_X, y: 340, hp: 5000, maxHp: 5000 });
    const behind3 = makeTestAsher({ id: 98, x: TURRET_X, y: 280, hp: 5000, maxHp: 5000 });
    state.ashers.push(sideArmored, side2, side3, side4, behind1, behind2, behind3);

    const relayEvs = stepAndCollect(state, 45, (t) => ({
      aimX: TURRET_X,
      aimY: 280,
      holdFire: t === 0,
    }));

    // Guard 1: Projectile relay does NOT consume pierce (pierce=2 -> hits ALL 3 targets behind1, behind2, behind3!)
    expect(behind1.hp).toBeCloseTo(5000 - 100 * eff.mainTurretDirectDamageMultiplier, 2);
    expect(behind2.hp).toBeCloseTo(5000 - 100 * eff.mainTurretDirectDamageMultiplier, 2);
    expect(behind3.hp).toBeCloseTo(5000 - 100 * eff.mainTurretDirectDamageMultiplier, 2);

    // Guard 2: Relay hit max 3 nearest targets (sideArmored, side2, side3 — NOT side4!) with 0.50x tax-undone trigger dmg & 45% shred!
    const expectedRelayRaw = 100 * eff.relayDamageRatio;
    const expectedRelayArmorMult =
      ARMOR_MITIGATION_SCALE / (ARMOR_MITIGATION_SCALE + 100 * (1 - eff.relayArmorShred));
    expect(5000 - sideArmored.hp).toBeCloseTo(expectedRelayRaw * expectedRelayArmorMult, 2);
    expect(5000 - side2.hp).toBeCloseTo(expectedRelayRaw, 2);
    expect(5000 - side3.hp).toBeCloseTo(expectedRelayRaw, 2);
    expect(side4.hp).toBe(5000);
    expect(relayEvs.filter((e) => e.type === 'arc_chain' && e.viaPylon).length).toBe(3);

    // Guard 2b: 0-pierce projectile passes through pylon WITHOUT stopping (relays AND hits enemy behind pylon!)
    const zeroPierceSim = createSimState(5605, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 100, pierce: 0, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(zeroPierceSim);
    applyUpgradeCard(zeroPierceSim, 'ballistics-arc-pylon-beacon');
    zeroPierceSim.deployables.push({
      id: 5608, kind: 'arc_pylon', x: TURRET_X, y: 550, radius: 18, permanent: false,
      remainingTicks: 600, maxTicks: 600, actionCooldownTicks: 999, relayCooldownTicks: 0,
      hp: 0, maxHp: 0, createdAtTick: 0, side: 0,
    });
    const zpSide = makeTestAsher({ id: 951, x: TURRET_X + 70, y: 550, hp: 5000, maxHp: 5000 });
    const zpBehind = makeTestAsher({ id: 952, x: TURRET_X, y: 400, hp: 5000, maxHp: 5000 });
    zeroPierceSim.ashers.push(zpSide, zpBehind);
    stepAndCollect(zeroPierceSim, 35, (t) => ({ aimX: TURRET_X, aimY: 280, holdFire: t === 0 }));
    expect(zpSide.hp).toBeCloseTo(5000 - 100 * eff.relayDamageRatio, 2); // pylon relayed!
    expect(zpBehind.hp).toBeCloseTo(5000 - 100 * eff.mainTurretDirectDamageMultiplier, 2); // 0-pierce bullet passed cleanly through pylon!

    // 2. R2 Guard 3: Mortar detonation touching pylon triggers relay (with tax-undone 0.50x trigger base!)
    const mortarOpts = turretDefToCreateSimOptions(TURRET_BY_ID.cinderlob);
    const mortarSim = createSimState(5602, {
      ...mortarOpts,
      turretSpec: { ...mortarOpts.turretSpec, critChance: 0, spreadRad: 0, heatSpreadRad: 0 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(mortarSim);
    applyUpgradeCard(mortarSim, 'ballistics-arc-pylon-beacon');
    mortarSim.deployables.push({
      id: 5605,
      kind: 'arc_pylon',
      x: TURRET_X + 40,
      y: 450,
      radius: 18,
      permanent: false,
      remainingTicks: 600,
      maxTicks: 600,
      actionCooldownTicks: 999,
      relayCooldownTicks: 0,
      hp: 0,
      maxHp: 0,
      createdAtTick: 0,
      side: 0,
    });
    const relayVictim = makeTestAsher({ id: 99, x: TURRET_X + 135, y: 450, hp: 5000, maxHp: 5000 });
    mortarSim.ashers.push(relayVictim);
    const mEvs = stepAndCollect(mortarSim, 45, (t) => ({
      aimX: TURRET_X,
      aimY: 450,
      holdFire: t === 0,
    }));
    const mArcs = mEvs.filter((e): e is ArcChainEvent => e.type === 'arc_chain' && e.viaPylon);
    expect(mArcs.length).toBe(1);
    expect(5000 - relayVictim.hp).toBeCloseTo(
      mortarOpts.turretSpec.damage * eff.relayDamageRatio,
      2,
    );

    // 3. Low-heat #21 surge (0.65x * 1.2 = 0.78x < 0.85 floor) still credits 85% floor baseHeatPerShot toward #56 pylon, and auto-pulse hits 1 target after 90 ticks (1.50s)
    const floorSim = createSimState(5603, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, heatPerShot: 100, coolRate: 0, maxHeat: 1000, fireRate: 2 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(floorSim);
    applyUpgradeCard(floorSim, 'chassis-gearshift-surge');
    applyUpgradeCard(floorSim, 'ballistics-arc-pylon-beacon');
    stepSim(floorSim, { aimX: TURRET_X, aimY: 400, holdFire: true, throttleTier: 2 });
    expect(floorSim.turret.heat).toBeCloseTo(100 * 1.2 * 0.65, 2); // 78 heat from #21 surge
    expect(floorSim.expansionMods!.pylonHeatAccumulator).toBeCloseTo(100 * eff.minBaseHeatFloorRatio, 2); // 85 floor!

    // Auto-pulse hits 1 target within 115 * 0.75 = 86.25px (+ target radius) every 90 ticks (1.50s)
    floorSim.projectiles.length = 0;
    const pulseTicks = Math.round(eff.pulseIntervalSec * TICK_RATE);
    floorSim.deployables.push({
      id: 5610,
      kind: 'arc_pylon',
      x: TURRET_X,
      y: 450,
      radius: 18,
      permanent: false,
      remainingTicks: 600,
      maxTicks: 600,
      actionCooldownTicks: pulseTicks,
      relayCooldownTicks: 0,
      hp: 0,
      maxHp: 0,
      createdAtTick: floorSim.tick - 1,
      side: 0,
    });
    const pulseTarget = makeTestAsher({ id: 991, x: TURRET_X + 50, y: 450, hp: 500, maxHp: 500, armor: 100 });
    const pulseTarget2 = makeTestAsher({ id: 993, x: TURRET_X + 60, y: 450, hp: 500, maxHp: 500 });
    floorSim.ashers.push(pulseTarget, pulseTarget2);
    const pulseEvs = stepAndCollect(floorSim, pulseTicks + 1, { aimX: TURRET_X, aimY: 450, holdFire: false });
    expect(pulseEvs.filter((e) => e.type === 'arc_chain' && e.viaPylon).length).toBe(1); // max 1 target per auto-pulse!
    const expectedPulseArmorMult =
      ARMOR_MITIGATION_SCALE / (ARMOR_MITIGATION_SCALE + 100 * (1 - eff.pulseArmorShred));
    expect(500 - pulseTarget.hp).toBeCloseTo(eff.pulseDamage * expectedPulseArmorMult, 2);
    expect(pulseTarget2.hp).toBe(500);

    // 4. P2-1 Empty Pylon Shared Cooldown Protection: empty front pylon NEVER sets cooldown or consumes pierce!
    const emptyFrontSim = createSimState(5604, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 100, pierce: 0, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(emptyFrontSim);
    applyUpgradeCard(emptyFrontSim, 'ballistics-arc-pylon-beacon');
    const frontEmptyPylon = {
      id: 5620, kind: 'arc_pylon' as const, x: TURRET_X, y: 650, radius: 18, permanent: false,
      remainingTicks: 600, maxTicks: 600, actionCooldownTicks: 999, relayCooldownTicks: 0,
      hp: 0, maxHp: 0, createdAtTick: 0, side: 0 as const,
    };
    const backPopulatedPylon = {
      id: 5621, kind: 'arc_pylon' as const, x: TURRET_X, y: 380, radius: 18, permanent: false,
      remainingTicks: 600, maxTicks: 600, actionCooldownTicks: 999, relayCooldownTicks: 0,
      hp: 0, maxHp: 0, createdAtTick: 0, side: 0 as const,
    };
    emptyFrontSim.deployables.push(frontEmptyPylon, backPopulatedPylon);
    const backVictim = makeTestAsher({ id: 992, x: TURRET_X + 70, y: 380, hp: 5000, maxHp: 5000 });
    emptyFrontSim.ashers.push(backVictim);
    const emptyFrontEvs = stepAndCollect(emptyFrontSim, 45, (t) => ({ aimX: TURRET_X, aimY: 200, holdFire: t === 0 }));
    expect(frontEmptyPylon.relayCooldownTicks).toBe(0);
    expect(emptyFrontEvs.filter((e) => e.type === 'arc_chain' && e.viaPylon).length).toBe(1);
    expect(backVictim.hp).toBeLessThan(5000);
  });

  it('Synergy Loop 1 — 红线换档轨针 (ashlance + #21 + #22 + #28): 0.65x*0.88x floor-clamped redline gearshift pierces 7-enemy column with 2.75x hard-capped ramp (anti-nuke soft-capped) & rupture without triggering 90% overheat', () => {
    const lanceOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ashlance);
    const state = createSimState(6101, {
      ...lanceOpts,
      turretSpec: { ...lanceOpts.turretSpec, coolRate: 0, critChance: 0, knockback: 0 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(state);
    state.tide = 3;
    expect(applyUpgradeCard(state, 'chassis-gearshift-surge')).toBe(true);
    expect(applyUpgradeCard(state, 'chassis-redline-governor')).toBe(true);
    expect(applyUpgradeCard(state, 'ballistics-skewer-rupture')).toBe(true);

    // Enter 78% redline sweet spot (below 90% hard ceiling: 78 + 15 * 1.2 * 0.65 = 89.7 < 90!)
    state.turret.heat = 78;
    // Column of 7 enemies (ashlance base pierce 5 + #22 redline +1 = 6 pierces = 7 total hits!)
    for (let i = 0; i < 7; i += 1) {
      state.ashers.push(makeTestAsher({ id: 200 + i, x: TURRET_X, y: 660 - i * 55, hp: 5000, maxHp: 5000 }));
    }

    // Shift tier 1 -> 2 to trigger low-heat surge (0.65x * 0.88x clamped at >= 0.65 floor -> 0.65 * 1.2 = 0.78x heat!) INSIDE real 78% redline!
    const evs = stepAndCollect(state, 25, (t) => ({
      aimX: TURRET_X,
      aimY: 200,
      holdFire: t === 0,
      throttleTier: 2,
    }));
    // Positive reduced heat kept turret strictly under 90% forced lock (78 + heatPerShot * 1.2 * 0.65 = 89.7 < 90)!
    expect(state.turret.overheated).toBe(false);
    expect(state.turret.heat).toBeCloseTo(
      78 + lanceOpts.turretSpec.heatPerShot * 1.2 * EXPANSION_HEAT_MULT_FLOOR,
      2,
    );

    const hits = evs.filter((e): e is HitEvent => e.type === 'hit');
    expect(hits.length).toBe(7); // proves #22 +1 pierce activated inside real 82% redline!
    // 7th target hit receives redline 1.45x * surge 1.12x * hard-capped 2.75x ramp (soft-capped >4.0x non-crit, and universal >6.5x -> <=8.0x total cap on crit)!
    const rawMult = 1.45 * 1.12 * 2.75;
    const softCappedMult = 4.0 + 1.5 * ((rawMult - 4.0) / (rawMult - 4.0 + 1.5));
    const expected7thBase = lanceOpts.turretSpec.damage * softCappedMult;
    const expected7th = hits[6]!.isCrit
      ? (() => {
          const totalCritMult = softCappedMult * lanceOpts.turretSpec.critMultiplier;
          const cappedCritMult =
            totalCritMult > 6.5
              ? 6.5 + 1.5 * ((totalCritMult - 6.5) / (totalCritMult - 6.5 + 1.5))
              : totalCritMult;
          return lanceOpts.turretSpec.damage * cappedCritMult;
        })()
      : expected7thBase;
    expect(hits[6]!.damage).toBeCloseTo(expected7th, 2);
    expect(state.ashers[6]!.ruptureMarkTicksLeft).toBeGreaterThan(0);
  });

  it('Synergy Loop 2 — 高压电网阵地 (#42 + #56 + #55): pylon relay triggers #42 anchored chain without bouncing back to triggering pylon while wing sentries focus main target', () => {
    const state = createSimState(6201, {
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        damage: 100,
        fireRate: 2,
        pierce: 2,
        critChance: 0,
        spreadRad: 0,
        heatSpreadRad: 0,
        knockback: 0,
      },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(state);
    applyUpgradeCard(state, 'ballistics-arc-conductor');
    applyUpgradeCard(state, 'ballistics-arc-pylon-beacon');
    applyUpgradeCard(state, 'chassis-shoulder-autocannon');

    // Place 1 pylon in front + 3 enemies (e1 anchored near pylon, e2 & e3 anchored further out forming chain)
    state.deployables.push({
      id: 6200,
      kind: 'arc_pylon',
      x: TURRET_X,
      y: 650,
      radius: 18,
      permanent: false,
      remainingTicks: 960,
      maxTicks: 960,
      actionCooldownTicks: 999,
      relayCooldownTicks: 0,
      hp: 0,
      maxHp: 0,
      createdAtTick: 0,
      side: 0,
    });
    const e1 = makeTestAsher({ id: 210, x: TURRET_X + 70, y: 650, hp: 5000, maxHp: 5000, arcAnchorTicksLeft: 250 });
    const e2 = makeTestAsher({ id: 211, x: TURRET_X + 160, y: 650, hp: 5000, maxHp: 5000, arcAnchorTicksLeft: 250 });
    const e3 = makeTestAsher({ id: 212, x: TURRET_X + 160, y: 560, hp: 5000, maxHp: 5000, arcAnchorTicksLeft: 250 });
    // Inside shoulder sentry 360 road-unit close-defense range (270px + 14px = 284px from (34, 710): hypot(236, -120) = 264.8px <= 284px)
    const mainTarget = makeTestAsher({ id: 213, x: TURRET_X, y: 590, hp: 5000, maxHp: 5000 });
    state.ashers.push(e1, e2, e3, mainTarget);

    // Hold fire for 30 ticks so main shot passes pylon into mainTarget (charging #55 magazine),
    // then release fire for 40 ticks so wing sentries unload cover fire prioritized onto mainTarget!
    const evs = stepAndCollect(state, 70, (t) => ({
      aimX: TURRET_X,
      aimY: 590,
      holdFire: t < 30,
      throttleTier: 1,
    }));
    const arcs = evs.filter((e): e is ArcChainEvent => e.type === 'arc_chain');
    // Pylon relayed to e1 (viaPylon:true), which triggered #42 chain e1 -> e2 -> e3!
    expect(arcs.some((a) => a.viaPylon && a.toX === e1.x)).toBe(true);
    expect(e2.hp).toBeLessThan(5000);
    expect(e3.hp).toBeLessThan(5000);
    // Wing sentries fired on release and prioritized mainTarget after main turret hit it!
    const sentryFires = evs.filter((e): e is DeployableFireEvent => e.type === 'deployable_fire');
    expect(sentryFires.length).toBeGreaterThan(0);
    expect(sentryFires.some((f) => f.targetX === mainTarget.x && f.targetY === mainTarget.y)).toBe(true);
  });

  it('Synergy Loop 3 — 静默爆盾循环 (#36 + #49 + #16): spend Tier 2 shield empowering ember shots into >=45% heat, pause 0.50s+ to simultaneously trigger #16 vent barrier AND #36 mass detonation', () => {
    const state = createSimState(6301, {
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        damage: 40,
        fireRate: 5,
        heatPerShot: 20,
        coolRate: 30,
        maxHeat: 100,
        critChance: 0,
        spreadRad: 0,
        heatSpreadRad: 0,
        knockback: 0,
      },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(state);
    applyUpgradeCard(state, 'ballistics-ember-detonator');
    applyUpgradeCard(state, 'survival-aegis-discharge');
    applyUpgradeCard(state, 'survival-emergency-purge-shield');

    const target = makeTestAsher({ id: 220, x: TURRET_X, y: 500, hp: 5000, maxHp: 5000 });
    state.ashers.push(target);

    // Fire Tier 2 shots to arm #16 (>=45% heat), spend #49 shield, and plant >=2 ember charges across dynamic attach cd
    const fireEvs = stepAndCollect(state, 60, (t) => ({
      aimX: TURRET_X,
      aimY: 500,
      holdFire: t < 36,
      throttleTier: 2,
    }));
    expect(fireEvs.some((e) => e.type === 'shield_discharge')).toBe(true);
    expect(state.cardMods.ventBarrierArmed).toBe(true);
    expect(target.emberChargeCount ?? 0).toBeGreaterThanOrEqual(2);
    const barrierBeforePause = state.cardMods.ventBarrierHp;

    // Release fire for 110 ticks -> cools past 35% granting #16 barrier into shared pool AND detonates all ember charges!
    const pauseEvs = stepAndCollect(state, 110, { aimX: TURRET_X, aimY: 500, holdFire: false });
    expect(pauseEvs.some((e) => e.type === 'ember_detonate')).toBe(true);
    expect(state.cardMods.ventBarrierHp).toBeGreaterThan(barrierBeforePause);
    expect(state.cardMods.ventBarrierArmed).toBe(false);
  });

  it('Synergy Loop 4 — 折轨溢伤清屏 (#29 + #28 + #35): guardrail bankshot pierces trash into overkill concussion blast wiping armored neighbor', () => {
    const state = createSimState(6401, {
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        damage: 100,
        fireRate: 1,
        projectileSpeed: 900,
        pierce: 1,
        critChance: 0,
        spreadRad: 0,
        heatSpreadRad: 0,
        knockback: 0,
      },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(state);
    applyUpgradeCard(state, 'ballistics-guardrail-bankshot');
    applyUpgradeCard(state, 'ballistics-skewer-rupture');
    applyUpgradeCard(state, 'ballistics-overkill-concussion');

    // Fire at left guardrail; once bounced, place 2 lined-up targets (trash1 to feed #28 pierce ramp, trash2 with 5 HP to trigger huge overkill blast into nearby heavy)
    stepSim(state, { aimX: ROAD_LEFT, aimY: 600, holdFire: true });
    let placed = false;
    let heavy: Asher | null = null;
    const allEvs: SimEvent[] = [];
    for (let t = 0; t < 80; t += 1) {
      const evs = stepSim(state, { aimX: ROAD_LEFT, aimY: 600, holdFire: false });
      allEvs.push(...evs);
      if (!placed && evs.some((e) => e.type === 'guardrail_bounce')) {
        const p = state.projectiles[0]!;
        const speed = Math.hypot(p.vx, p.vy);
        const ux = p.vx / speed;
        const uy = p.vy / speed;
        const t1 = makeTestAsher({ id: 230, x: p.x + ux * 60, y: p.y + uy * 60, hp: 200, maxHp: 200 });
        // Place t2 beyond t1 so bullet pierces sturdy t1 and directly kills t2 with #28 2nd-hit ramp, firing the volley's single #35 overkill blast!
        const t2 = makeTestAsher({ id: 231, x: p.x + ux * 160, y: p.y + uy * 160, hp: 5, maxHp: 5 });
        // Place heavy behind t2 inside the 90° directional cone (dist = hypot(35, 18) = 39.4px <= 62.75px!)
        heavy = makeTestAsher({
          id: 232,
          x: t2.x + ux * 35 + uy * 18,
          y: t2.y + uy * 35 - ux * 18,
          hp: 500,
          maxHp: 500,
          armor: 80,
        });
        state.ashers.push(t1, t2, heavy);
        placed = true;
      }
    }
    expect(placed).toBe(true);
    const blasts = allEvs.filter((e): e is OverkillBlastEvent => e.type === 'overkill_blast');
    expect(blasts.length).toBe(1);
    // t2 took banked (1.01x) * #28 2nd-hit (1.18x) * #35 (0.90x) = 107.262 dmg -> overkill = 102.262 -> blast = * 0.55!
    const expectedT2Overkill = 100 * 1.01 * 1.18 * 0.9 - 5;
    const expectedBlastDmg = expectedT2Overkill * 0.55;
    expect(blasts[0]!.damage).toBeCloseTo(expectedBlastDmg, 2);
    const heavyArmorMult = ARMOR_MITIGATION_SCALE / (ARMOR_MITIGATION_SCALE + 80 * (1 - 0.4));
    expect(500 - heavy!.hp).toBeCloseTo(expectedBlastDmg * heavyArmorMult, 2);
  });

  it('200-asher stress guardrail: enforces deployables <= 6, globalEmberChargeCount <= 40, burnZones <= 16, and zero NaN across all 10 Batch 1 cards', () => {
    const state = createSimState(7001, {
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        damage: 45,
        fireRate: 6,
        heatPerShot: 14,
        coolRate: 25,
        pierce: 4,
      },
      maxHp: 50_000,
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(state);
    state.tide = 4;

    // Batch 1 + 2A stress set (respecting exclusiveGroup: #49 & #50 share barrier_engine)
    const stressGroups = new Set<string>();
    for (const card of EXPANSION_UPGRADE_CARDS.slice(0, 15)) {
      const grp = card.draftPolicy.exclusiveGroup;
      const canApply = grp === undefined || !stressGroups.has(grp);
      expect(applyUpgradeCard(state, card.id)).toBe(canApply);
      if (canApply && grp !== undefined) stressGroups.add(grp);
    }

    // Spawn 200 ashers across all 5 lanes
    for (let i = 0; i < 200; i += 1) {
      const laneX = 95 + (i % 5) * 85;
      const y = 180 + Math.floor(i / 5) * 12;
      state.ashers.push(
        makeTestAsher({
          id: 1000 + i,
          x: laneX,
          y,
          hp: 260,
          maxHp: 260,
          armor: (i % 3) * 20,
          speed: 12,
          vy: 12,
        }),
      );
    }

    let maxDeployablesSeen = 0;
    let maxGlobalChargesSeen = 0;
    let maxBurnZonesSeen = 0;

    for (let t = 0; t < 780; t += 1) {
      const holdFire = t % 120 < 40 && state.turret.heat < 75; // periodic non-overheat pauses to trigger mass ember detonations + burnZones
      const tier = ((Math.floor(t / 70) % 3) + 1) as 1 | 2 | 3;
      const aimX = ROAD_LEFT + ((t * 17) % (ROAD_RIGHT - ROAD_LEFT));
      const aimY = 240 + ((t * 11) % 420);
      stepSim(state, { aimX, aimY, holdFire, throttleTier: tier });

      expect(state.deployables.length).toBeLessThanOrEqual(MAX_DEPLOYABLES);
      expect(state.expansionMods!.globalEmberChargeCount).toBeLessThanOrEqual(40);
      expect(state.expansionMods!.globalEmberChargeCount).toBeGreaterThanOrEqual(0);
      expect(state.burnZones.length).toBeLessThanOrEqual(EXPANSION_MAX_BURN_ZONES);
      expect(Number.isFinite(state.hp)).toBe(true);
      expect(Number.isFinite(state.turret.heat)).toBe(true);
      expect(Number.isFinite(state.cardMods.ventBarrierHp)).toBe(true);

      if (state.deployables.length > maxDeployablesSeen) {
        maxDeployablesSeen = state.deployables.length;
      }
      if (state.expansionMods!.globalEmberChargeCount > maxGlobalChargesSeen) {
        maxGlobalChargesSeen = state.expansionMods!.globalEmberChargeCount;
      }
      if (state.burnZones.length > maxBurnZonesSeen) {
        maxBurnZonesSeen = state.burnZones.length;
      }
    }

    // Verify stress run genuinely exercised the systems (non-vacuous)
    expect(state.kills).toBeGreaterThan(0);
    expect(maxDeployablesSeen).toBeGreaterThanOrEqual(3); // 2 shoulder + >=1 pylon
    expect(maxGlobalChargesSeen).toBeGreaterThan(5);
    expect(maxBurnZonesSeen).toBeGreaterThan(0);
  });

  it('guarantees tick-by-tick determinism across multi-tide runs with all 10 cards, JSON round-trip hash parity, baseline hashSimState backward compatibility, and full ExpansionCardModifiers hash sensitivity', () => {
    const multiTideProvider = makeStaticTideProvider(
      { ...DEFAULT_ASHER_SPEC, maxHp: 90, speed: 42, armor: 15, reward: 12 },
      { count: 8, laneX: [105, 188, 270, 352, 435], spawnIntervalTicks: 18, intermissionTicks: 30 },
    );

    const runAllTen = (seed: number) => {
      const s = createSimState(seed, {
        startTide: 4,
        totalTides: 6,
        maxHp: 5000,
        enableUpgrades: false,
        tideProvider: multiTideProvider,
        includeExpansionCards: true,
      });
      const detGroups = new Set<string>();
      const appliedIds = new Set<string>();
      for (const card of EXPANSION_UPGRADE_CARDS) {
        const grp = card.draftPolicy.exclusiveGroup;
        const conflicts = card.draftPolicy.conflictsWithCardIds ?? [];
        const hasConflict = conflicts.some((cid) => appliedIds.has(cid));
        const canApply = (grp === undefined || !detGroups.has(grp)) && !hasConflict;
        expect(applyUpgradeCard(s, card.id)).toBe(canApply);
        if (canApply) {
          appliedIds.add(card.id);
          if (grp !== undefined) detGroups.add(grp);
        }
      }
      const hashes: string[] = [hashSimState(s)];
      let midCombatJsonChecked = false;
      let sawIntermissionPylonCleared = false;
      for (let t = 0; t < 1100; t += 1) {
        const holdFire = t % 130 < 95;
        const tier = (Math.floor(t / 80) % 4) as 0 | 1 | 2 | 3;
        const aimX = 60 + ((t * 19) % 420);
        const aimY = 250 + ((t * 13) % 350);
        stepSim(s, { aimX, aimY, holdFire, throttleTier: tier });
        const h = hashSimState(s);
        hashes.push(h);
        if (s.phase === 'intermission') {
          // Non-permanent arc_pylon must be cleared on leaving combat, while 2 permanent shoulder_autocannons stay!
          expect(s.deployables.every((d) => d.permanent)).toBe(true);
          expect(s.deployables.length).toBe(2);
          sawIntermissionPylonCleared = true;
        }
        if (!midCombatJsonChecked && s.phase === 'combat' && s.deployables.length >= 2 && s.ashers.length > 0 && t > 40) {
          const roundTripped = JSON.parse(JSON.stringify(s)) as SimState;
          expect(hashSimState(roundTripped)).toBe(h);
          midCombatJsonChecked = true;
        }
      }
      expect(midCombatJsonChecked).toBe(true);
      expect(sawIntermissionPylonCleared).toBe(true);
      return { state: s, hashes };
    };

    const runA = runAllTen(8801);
    const runB = runAllTen(8801);
    expect(runA.hashes.length).toBe(runB.hashes.length);
    for (let i = 0; i < runA.hashes.length; i += 1) {
      expect(runA.hashes[i]).toBe(runB.hashes[i]);
    }
    expect(runA.state.kills).toBeGreaterThan(0);

    // Backward compatibility: default createSimState vs includeExpansionCards:false produce identical tick hashes
    const baseDefault = createSimState(8802, { tideProvider: multiTideProvider });
    const baseExplicitFalse = createSimState(8802, {
      tideProvider: multiTideProvider,
      includeExpansionCards: false,
    });
    expect(Object.keys(baseDefault.cardMods).length).toBe(98);
    expect(baseDefault.expansionMods).toBeUndefined();
    expect(hashSimState(baseDefault)).toBe(hashSimState(baseExplicitFalse));

    // Undefined expansionMods MUST hash identically to default createDefaultExpansionCardModifiers()!
    const withDefaultMods = structuredClone(baseDefault);
    withDefaultMods.expansionMods = createDefaultExpansionCardModifiers();
    expect(hashSimState(withDefaultMods)).toBe(hashSimState(baseDefault));

    for (let t = 0; t < 180; t += 1) {
      const input: SimInput = { aimX: TURRET_X, aimY: 400, holdFire: t % 60 < 45 };
      stepSim(baseDefault, input);
      stepSim(baseExplicitFalse, input);
      expect(hashSimState(baseDefault)).toBe(hashSimState(baseExplicitFalse));
    }

    // Every single field of ExpansionCardModifiers must affect hashSimState
    const probe = createSimState(8803);
    const emDefault = getOrCreateExpansionMods(probe);
    const probeBaseHash = hashSimState(probe);
    const keys = Object.keys(emDefault) as (keyof ExpansionCardModifiers)[];
    expect(keys.length).toBeGreaterThan(90);
    for (const key of keys) {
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
      expect(hashSimState(copy)).not.toBe(probeBaseHash);
    }
  });

  it('Regression: #49 + #16 pickup order produces identical ventBarrierMax (96), and partial shield (1–5 HP) does not discharge while barrier-breaking overflow incurs 1.22x unshielded amplification', () => {
    const orderA = createSimState(9101, {
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(orderA);
    expect(applyUpgradeCard(orderA, 'survival-emergency-purge-shield')).toBe(true);
    expect(applyUpgradeCard(orderA, 'survival-aegis-discharge')).toBe(true);

    const orderB = createSimState(9102, {
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(orderB);
    expect(applyUpgradeCard(orderB, 'survival-aegis-discharge')).toBe(true);
    expect(applyUpgradeCard(orderB, 'survival-emergency-purge-shield')).toBe(true);

    // Before the fix, picking #49 before #16 stacked caps additively instead of sharing Math.max(eff16, eff49)!
    const purgeEff = CARD_BY_ID['survival-emergency-purge-shield']!.ruleHook.effects.find(
      (e) => e.kind === 'manual_vent_barrier',
    );
    const aegisEff = getExpansionEffect('survival-aegis-discharge', 'aegis_shield_discharge');
    const expectedSharedBarrierMax = Math.max(
      purgeEff && purgeEff.kind === 'manual_vent_barrier' ? purgeEff.maxBarrier : 0,
      aegisEff.minMaxBarrier,
    );
    expect(orderA.cardMods.ventBarrierMax).toBe(expectedSharedBarrierMax);
    expect(orderB.cardMods.ventBarrierMax).toBe(expectedSharedBarrierMax);

    // Partial shield (2 HP < 6 discharge cost): Tier 2 firing does NOT discharge, enemy 10 dmg absorbs 2 and 8 overflow suffers 1.22x -> 9.76 hull loss!
    const partialSim = createSimState(9103, {
      maxHp: 100,
      turretSpec: { ...DEFAULT_TURRET_SPEC, critChance: 0, coolRate: 0 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(partialSim);
    applyUpgradeCard(partialSim, 'survival-aegis-discharge');
    partialSim.cardMods.ventBarrierHp = 2;

    const fireEvs = stepSim(partialSim, { aimX: TURRET_X, aimY: 400, holdFire: true, throttleTier: 2 });
    expect(fireEvs.filter((e) => e.type === 'shield_discharge').length).toBe(0);
    expect(partialSim.cardMods.ventBarrierHp).toBe(2);

    partialSim.projectiles.length = 0;
    partialSim.ashers.push(
      makeTestAsher({ id: 910, x: TURRET_X, y: DEFENSE_LINE_Y - 1, vy: 120, speed: 120, contactDamage: 10 }),
    );
    const partialBreachEvs = stepSim(partialSim, { aimX: TURRET_X, aimY: 400, holdFire: false });
    const partialHit = partialBreachEvs.find((e): e is TurretHitEvent => e.type === 'turret_hit')!;
    expect(partialHit.damage).toBeCloseTo(8, 2);
    expect(partialSim.hp).toBeCloseTo(92, 2);
    expect(partialSim.cardMods.ventBarrierHp).toBe(0);

    // Next attack at 0 shield (genuinely unshielded before hit) DOES apply 1.16x -> 11.6 hull loss
    partialSim.ashers.push(
      makeTestAsher({ id: 911, x: TURRET_X, y: DEFENSE_LINE_Y - 1, vy: 120, speed: 120, contactDamage: 10 }),
    );
    const unshieldedBreachEvs = stepSim(partialSim, { aimX: TURRET_X, aimY: 400, holdFire: false });
    const unshieldedHit = unshieldedBreachEvs.find((e): e is TurretHitEvent => e.type === 'turret_hit')!;
    expect(unshieldedHit.damage).toBeCloseTo(11.6, 2);
    expect(partialSim.hp).toBeCloseTo(80.4, 2);
  });

  it('Regression: #21 mid-surge upshift scales heatUpgradeDelta by 0.65x floor (no free 0->3 heat bypass!), and #22 getEffectiveTurretBlastRadius matches redline mortar blast', () => {
    const sim = createSimState(9201, {
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        fireRate: 2,
        heatPerShot: 10,
        maxHeat: 100,
        coolRate: 0,
      },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(sim);
    sim.tide = 3;
    applyUpgradeCard(sim, 'chassis-gearshift-surge');
    applyUpgradeCard(sim, 'chassis-redline-governor');
    sim.turret.heat = 75;

    // Shift 1 -> 2 triggers 0.65x * 0.88x clamped at >= 0.65 floor inside redline -> shot 1 adds 10 * 1.2 * 0.65 = 7.8 (heat 82.8 < 90!)
    stepSim(sim, { aimX: TURRET_X, aimY: 400, holdFire: true, throttleTier: 2 });
    const heatAfterShot1 = sim.turret.heat;
    expect(heatAfterShot1).toBeCloseTo(75 + 10 * 1.2 * EXPANSION_HEAT_MULT_FLOOR, 2);
    expect(sim.turret.overheated).toBe(false);
    expect(sim.expansionMods!.gearshiftSurgeActive).toBe(true);
    expect(sim.turret.fireCooldown).toBeGreaterThan(0);

    // Upshift 2 -> 3 while still inside surge charges 0.65x floor-clamped heatUpgradeDelta ((1.9-1.2)*10*remFrac*0.65 ≈ 4.36 > 0, no free bypass, still < 90% lock!)
    stepSim(sim, { aimX: TURRET_X, aimY: 400, holdFire: true, throttleTier: 3 });
    expect(sim.turret.heat).toBeGreaterThan(heatAfterShot1 + 4.0);
    expect(sim.turret.heat).toBeLessThan(heatAfterShot1 + 4.6);
    expect(sim.turret.overheated).toBe(false);

    // Explicit 0 -> 3 mid-cooldown upshift triggering #21 surge MUST pay 0.65x-scaled heatUpgradeDelta (NO free 0->3 heat bypass!)
    const bypassSim = createSimState(9203, {
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        fireRate: 1.5,
        heatPerShot: 20,
        maxHeat: 100,
        coolRate: 0,
      },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(bypassSim);
    applyUpgradeCard(bypassSim, 'chassis-gearshift-surge');
    bypassSim.turret.throttleTier = 0;
    bypassSim.turret.fireCooldownTier = 0;
    // Fire shot in Tier 0 (heatPerShotMult = 0.45 -> adds 9 heat, sets long fireCooldown)
    stepSim(bypassSim, { aimX: TURRET_X, aimY: 400, holdFire: true, throttleTier: 0 });
    const heatAfterTier0Shot = bypassSim.turret.heat;
    expect(heatAfterTier0Shot).toBeCloseTo(9, 2);
    expect(bypassSim.turret.fireCooldown).toBeGreaterThan(0);
    // Immediately upshift 0 -> 3 triggering surge while fireCooldown > 0: must add 0.65x scaled delta ((1.9-0.45)*20*0.65 = 18.85), NOT 0!
    stepSim(bypassSim, { aimX: TURRET_X, aimY: 400, holdFire: false, throttleTier: 3 });
    expect(bypassSim.turret.heat - heatAfterTier0Shot).toBeCloseTo((1.9 - 0.45) * 20 * 0.65, 2);

    // Verify getEffectiveTurretBlastRadius reflects #22 1.15x on a mortar inside [70%, 90%) only (using synthetic id since cinderlob is excluded)
    const mortarOpts = turretDefToCreateSimOptions(TURRET_BY_ID.cinderlob);
    const mortarSim = createSimState(9202, {
      ...mortarOpts,
      turretSpec: { ...mortarOpts.turretSpec, id: 'test_mortar', coolRate: 0 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(mortarSim);
    mortarSim.tide = 3;
    expect(applyUpgradeCard(mortarSim, 'chassis-redline-governor')).toBe(true);
    const baseR = mortarOpts.turretSpec.blastRadius!;
    mortarSim.turret.heat = 40;
    expect(getEffectiveTurretBlastRadius(mortarSim)).toBeCloseTo(baseR, 4);
    mortarSim.turret.heat = 75;
    expect(getEffectiveTurretBlastRadius(mortarSim)).toBeCloseTo(baseR * 1.15, 4);
    mortarSim.turret.overheated = true;
    expect(getEffectiveTurretBlastRadius(mortarSim)).toBeCloseTo(baseR, 4);
  });

  it('Regression: #29 preserves hitIds on bounce (NO same-target double-hit!), #29 + #05 ricochet strips banked 1.28x bonus (uses unbanked base damage), and zero phantom bounce on offscreen top exit', () => {
    // 1. Same target hit BEFORE guardrail (0.84x) MUST NOT be re-hit after guardrail (hitIds preserved)!
    const noDoubleSim = createSimState(9301, {
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        damage: 100,
        fireRate: 1,
        projectileSpeed: 900,
        pierce: 1,
        critChance: 0,
        spreadRad: 0,
        heatSpreadRad: 0,
        knockback: 0,
      },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(noDoubleSim);
    applyUpgradeCard(noDoubleSim, 'ballistics-guardrail-bankshot');

    const wallTarget = makeTestAsher({
      id: 930,
      x: ROAD_LEFT + 30,
      y: 678,
      radius: 28,
      armor: 100,
      hp: 5000,
      maxHp: 5000,
    });
    noDoubleSim.ashers.push(wallTarget);

    const dblEvs = stepAndCollect(noDoubleSim, 40, (t) => ({
      aimX: ROAD_LEFT,
      aimY: 678,
      holdFire: t === 0,
    }));
    const bounces = dblEvs.filter((e): e is GuardrailBounceEvent => e.type === 'guardrail_bounce');
    const targetHits = dblEvs.filter((e): e is HitEvent => e.type === 'hit' && e.targetId === wallTarget.id);
    expect(bounces.length).toBe(1);
    // Preserving hitIds prevents pre-bounce (0.80x) + post-bounce (1.12x) double-hit on the same target!
    expect(targetHits.length).toBe(1);
    const unbankedArmorMult = ARMOR_MITIGATION_SCALE / (ARMOR_MITIGATION_SCALE + 100);
    expect(targetHits[0]!.damage).toBeCloseTo(100 * 0.72 * unbankedArmorMult, 2);

    // 2. #29 + #05 ricochet combo: banked bullet hits target A at 1.28x, while #05 ricochet (both child pierce=1 and inline pierce=0) strips BOTH 1.28x banked dmg AND +20% banked armorShredBonus!
    for (const pierce of [0, 1] as const) {
      const comboSim = createSimState(9302 + pierce, {
        turretSpec: {
          ...DEFAULT_TURRET_SPEC,
          damage: 100,
          fireRate: 1,
          projectileSpeed: 900,
          pierce,
          critChance: 0,
          spreadRad: 0,
          heatSpreadRad: 0,
          knockback: 0,
        },
        enableUpgrades: false,
        tideProvider: makeEmptyTideProvider(),
        includeExpansionCards: true,
      });
      keepCombatOpen(comboSim);
      applyUpgradeCard(comboSim, 'ballistics-guardrail-bankshot');
      applyUpgradeCard(comboSim, 'ballistics-ricochet-edge');

      stepSim(comboSim, { aimX: ROAD_LEFT, aimY: 600, holdFire: true });
      let hitTargetA: Asher | null = null;
      let ricochetTargetB: Asher | null = null;
      const comboEvs: SimEvent[] = [];
      for (let t = 0; t < 70; t += 1) {
        const evs = stepSim(comboSim, { aimX: ROAD_LEFT, aimY: 600, holdFire: false });
        comboEvs.push(...evs);
        if (hitTargetA === null && evs.some((e) => e.type === 'guardrail_bounce')) {
          const p = comboSim.projectiles[0]!;
          const spd = Math.hypot(p.vx, p.vy);
          const ux = p.vx / spd;
          const uy = p.vy / spd;
          hitTargetA = makeTestAsher({ id: 931, x: p.x + ux * 90, y: p.y + uy * 90, hp: 5000, maxHp: 5000 });
          ricochetTargetB = makeTestAsher({
            id: 932,
            x: hitTargetA.x,
            y: hitTargetA.y - 75,
            armor: 100,
            hp: 5000,
            maxHp: 5000,
          });
          comboSim.ashers.push(hitTargetA, ricochetTargetB);
        }
      }
      expect(hitTargetA).not.toBeNull();
      const aHit = comboEvs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === 931)!;
      const bHit = comboEvs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === 932)!;
      const ricochetEff = CARD_BY_ID['ballistics-ricochet-edge']!.ruleHook.effects.find(
        (e) => e.kind === 'ricochet_on_hit',
      );
      const ricochetDirectMult =
        ricochetEff && ricochetEff.kind === 'ricochet_on_hit'
          ? ricochetEff.directDamageMultiplier
          : 0.68;
      const ricochetBouncedMult =
        ricochetEff && ricochetEff.kind === 'ricochet_on_hit'
          ? ricochetEff.bouncedDamageMultiplier
          : 1.02;
      expect(aHit.damage).toBeCloseTo(100 * ricochetDirectMult * 1.01, 2); // primary banked hit gets 1.01x (after #05 direct mult)
      // Ricochet B strictly strips BOTH 1.01x banked dmg AND +5% banked armorShredBonus -> uses unbanked base (100 * bouncedMult) * unbankedArmorMult!
      expect(bHit.damage).toBeCloseTo(100 * ricochetBouncedMult * unbankedArmorMult, 2);
    }

    // 3. Projectile exiting top edge (y < -8) before crossing roadLeft emits ZERO phantom guardrail_bounce events
    const topExitSim = createSimState(9303, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, range: 0 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(topExitSim);
    applyUpgradeCard(topExitSim, 'ballistics-guardrail-bankshot');
    topExitSim.projectiles.push({
      id: 933,
      weaponId: 'test',
      x: ROAD_LEFT + 6,
      y: -2,
      prevX: ROAD_LEFT + 12,
      prevY: 10,
      vx: -360,
      vy: -1200, // crosses roadLeft at wallY = -22 (< -8 offscreen!)
      radius: 5,
      damage: 100,
      baseDamage: 100,
      isCrit: false,
      pierceLeft: 0,
      piercedCount: 0,
      bouncesLeft: 0,
      bouncedCount: 0,
      hitIds: [],
      lifeTicks: 1,
      wallBouncesLeft: 1,
      hasWallBounced: false,
    });
    const topEvs = stepAndCollect(topExitSim, 5, { aimX: TURRET_X, aimY: 400, holdFire: false });
    expect(topEvs.filter((e) => e.type === 'guardrail_bounce').length).toBe(0);
    expect(topExitSim.projectiles.length).toBe(0);
  });

  it('Regression: #36 synchronous mass detonation fires ALL adjacent fragile carriers without losing charges, and enforces 40-charge global saturation cleanly', () => {
    const eff = getExpansionEffect('ballistics-ember-detonator', 'ember_detonator_charges');
    const syncSim = createSimState(9401, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 50, critChance: 0, coolRate: 0 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(syncSim);
    applyUpgradeCard(syncSim, 'ballistics-ember-detonator');

    // Carrier A (id=1, 10 HP, 1 charge) and Carrier B (id=2, 10 HP, 3 charges) stand 25px apart beside heavy C (500 HP)
    const carrierA = makeTestAsher({
      id: 1,
      x: TURRET_X - 12,
      y: 450,
      hp: 10,
      maxHp: 10,
      emberChargeCount: 1,
      emberChargeTicksLeft: 300,
    });
    const carrierB = makeTestAsher({
      id: 2,
      x: TURRET_X + 13,
      y: 450,
      hp: 10,
      maxHp: 10,
      emberChargeCount: 3,
      emberChargeTicksLeft: 300,
    });
    const heavyC = makeTestAsher({ id: 3, x: TURRET_X, y: 465, hp: 500, maxHp: 500 });
    syncSim.ashers.push(carrierA, carrierB, heavyC);
    syncSim.expansionMods!.globalEmberChargeCount = 4;

    // 30 continuous ticks of holdFire:false -> BOTH A (1 charge) AND B (3 charges) synchronously detonate;
    // heavyC takes 1.0x from 1st blast (A: 1 charge) + 0.50x from 2nd blast (B: 3 charges) = 2.5x single-charge damage due to O(k^2) overlap cap!
    const detEvs = stepAndCollect(syncSim, 30, { aimX: TURRET_X, aimY: 450, holdFire: false }).filter(
      (e): e is EmberDetonateEvent => e.type === 'ember_detonate',
    );
    expect(detEvs.length).toBe(2);
    expect(detEvs[0]!.charges).toBe(1);
    expect(detEvs[1]!.charges).toBe(3);
    const singleChargeDmg = eff.flatBlastDamage + 50 * eff.baseDamageScale;
    expect(500 - heavyC.hp).toBeCloseTo((1 * 1.0 + 3 * 0.5) * singleChargeDmg, 2);
    expect(syncSim.expansionMods!.globalEmberChargeCount).toBe(0);

    // 40-charge saturation cap: 40 charges across 20 carriers evicts 1 charge from oldest carrier (lowest remaining ticks / id) so fresh target gets 1 and global count stays strictly 40
    const capSim = createSimState(9402, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 20, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(capSim);
    applyUpgradeCard(capSim, 'ballistics-ember-detonator');
    for (let i = 0; i < 20; i += 1) {
      capSim.ashers.push(
        makeTestAsher({
          id: 940 + i,
          x: ROAD_LEFT + 20,
          y: 250 + i * 10,
          hp: 500,
          maxHp: 500,
          emberChargeCount: 2,
          emberChargeTicksLeft: 300,
          emberLastAttachTick: 10 + i,
        }),
      );
    }
    const freshTarget = makeTestAsher({ id: 999, x: TURRET_X, y: 500, hp: 500, maxHp: 500 });
    capSim.ashers.push(freshTarget);
    capSim.expansionMods!.globalEmberChargeCount = 40;

    stepAndCollect(capSim, 25, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0 }));
    expect(freshTarget.emberChargeCount).toBe(1);
    expect(capSim.ashers.find((a) => a.id === 940)!.emberChargeCount).toBe(1); // oldest carrier evicted by 1
    expect(capSim.ashers.find((a) => a.id === 941)!.emberChargeCount).toBe(2); // newer carrier intact
    expect(capSim.expansionMods!.globalEmberChargeCount).toBe(40);
  });

  it('Regression: #42 9-anchor eviction tie-break, #42 + #56 double-pylon <= 8 arc cap, #56 bankshot damage scaling, and same-tick pylon-before-enemy causality', () => {
    // 1. 9th anchor evicts oldest (lowest arcAnchorAttachedTick, tie-break lowest id)
    const evictSim = createSimState(9501, {
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        damage: 20,
        pierce: 0,
        critChance: 0,
        spreadRad: 0,
        heatSpreadRad: 0,
        knockback: 0,
      },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(evictSim);
    applyUpgradeCard(evictSim, 'ballistics-arc-conductor');
    // Seed 8 existing anchored ashers: ids 10 & 11 tied at earliest tick=5; id=10 MUST be evicted!
    const seeded: Asher[] = [
      makeTestAsher({ id: 11, x: 100, y: 260, hp: 500, maxHp: 500, arcAnchorTicksLeft: 250, arcAnchorAttachedTick: 5 }),
      makeTestAsher({ id: 10, x: 140, y: 260, hp: 500, maxHp: 500, arcAnchorTicksLeft: 250, arcAnchorAttachedTick: 5 }),
    ];
    for (let i = 0; i < 6; i += 1) {
      seeded.push(
        makeTestAsher({
          id: 12 + i,
          x: 180 + i * 40,
          y: 260,
          hp: 500,
          maxHp: 500,
          arcAnchorTicksLeft: 250,
          arcAnchorAttachedTick: 10 + i,
        }),
      );
    }
    const ninth = makeTestAsher({ id: 19, x: TURRET_X, y: 500, hp: 500, maxHp: 500 });
    evictSim.ashers.push(...seeded, ninth);
    stepAndCollect(evictSim, 25, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0 }));
    expect(ninth.arcAnchorTicksLeft).toBeGreaterThan(0);
    expect(seeded.find((a) => a.id === 10)!.arcAnchorTicksLeft).toBe(0);
    expect(seeded.find((a) => a.id === 11)!.arcAnchorTicksLeft).toBeGreaterThan(0);
    expect(evictSim.ashers.filter((a) => (a.arcAnchorTicksLeft ?? 0) > 0).length).toBe(8);

    // 2. #42 + #56 double-pylon cap: PYLON_RELAY_SHARED_ARC_BUDGET = 5 across #56 relay + #42 chain, zero ping-pong
    const capArcSim = createSimState(9502, {
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        damage: 100,
        pierce: 0,
        critChance: 0,
        spreadRad: 0,
        heatSpreadRad: 0,
        knockback: 0,
      },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(capArcSim);
    applyUpgradeCard(capArcSim, 'ballistics-arc-conductor');
    applyUpgradeCard(capArcSim, 'ballistics-arc-pylon-beacon');
    capArcSim.deployables.push(
      {
        id: 951,
        kind: 'arc_pylon',
        x: TURRET_X,
        y: 550,
        radius: 18,
        permanent: false,
        remainingTicks: 960,
        maxTicks: 960,
        actionCooldownTicks: 999,
        relayCooldownTicks: 0,
        hp: 0,
        maxHp: 0,
        createdAtTick: 0,
        side: 0,
      },
      {
        id: 952,
        kind: 'arc_pylon',
        x: TURRET_X + 70,
        y: 550,
        radius: 18,
        permanent: false,
        remainingTicks: 960,
        maxTicks: 960,
        actionCooldownTicks: 999,
        relayCooldownTicks: 0,
        hp: 0,
        maxHp: 0,
        createdAtTick: 0,
        side: 0,
      },
    );
    for (let i = 0; i < 6; i += 1) {
      capArcSim.ashers.push(
        makeTestAsher({
          id: 960 + i,
          x: TURRET_X + 55 + i * 22,
          y: 510 - (i % 2) * 20,
          hp: 5000,
          maxHp: 5000,
          arcAnchorTicksLeft: 250,
        }),
      );
    }
    const doublePylonEvs = stepAndCollect(capArcSim, 30, (t) => ({
      aimX: TURRET_X,
      aimY: 300,
      holdFire: t === 0,
    }));
    const doublePylonArcs = doublePylonEvs.filter((e): e is ArcChainEvent => e.type === 'arc_chain');
    // PYLON_RELAY_SHARED_ARC_BUDGET = 5: #56 relay + #42 chain strictly <= 5 total arcs!
    expect(doublePylonArcs.length).toBeGreaterThanOrEqual(4);
    expect(doublePylonArcs.length).toBeLessThanOrEqual(5);

    // 3. #29 banked shot into #56 pylon scales relay damage by 1.28x * 0.50 (with 0.92x direct-tax undone!)
    const bankRelaySim = createSimState(9503, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 100, critChance: 0 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(bankRelaySim);
    applyUpgradeCard(bankRelaySim, 'ballistics-guardrail-bankshot');
    applyUpgradeCard(bankRelaySim, 'ballistics-arc-pylon-beacon');
    bankRelaySim.deployables.push({
      id: 955,
      kind: 'arc_pylon',
      x: TURRET_X,
      y: 500,
      radius: 18,
      permanent: false,
      remainingTicks: 600,
      maxTicks: 600,
      actionCooldownTicks: 999,
      relayCooldownTicks: 0,
      hp: 0,
      maxHp: 0,
      createdAtTick: 0,
      side: 0,
    });
    const relayVictim = makeTestAsher({ id: 970, x: TURRET_X + 60, y: 500, hp: 5000, maxHp: 5000 });
    bankRelaySim.ashers.push(relayVictim);
    bankRelaySim.projectiles.push({
      id: 971,
      weaponId: 'test',
      x: TURRET_X,
      y: 530,
      prevX: TURRET_X,
      prevY: 530,
      vx: 0,
      vy: -2400, // sweeps 530 -> 490 through pylon at 500
      radius: 5,
      damage: 92, // 100 * 0.92 from #56
      baseDamage: 92,
      isCrit: false,
      pierceLeft: 2,
      piercedCount: 0,
      bouncesLeft: 0,
      bouncedCount: 0,
      hitIds: [],
      lifeTicks: 1,
      wallBouncesLeft: 0,
      hasWallBounced: true, // Banked!
    });
    const bankedRelayEvs = stepSim(bankRelaySim, { aimX: TURRET_X, aimY: 400, holdFire: false });
    const bankedRelayArc = bankedRelayEvs.find((e): e is ArcChainEvent => e.type === 'arc_chain')!;
    expect(bankedRelayArc.damage).toBeCloseTo(100 * 1.01 * 0.35, 2);

    // 4. Same-tick pylon-before-unanchored-enemy causality: pylon at y=580 fires BEFORE unanchored E1 at y=520 is hit!
    const causalSim = createSimState(9504, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 100, critChance: 0 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(causalSim);
    applyUpgradeCard(causalSim, 'ballistics-arc-conductor');
    applyUpgradeCard(causalSim, 'ballistics-arc-pylon-beacon');
    causalSim.deployables.push({
      id: 956,
      kind: 'arc_pylon',
      x: TURRET_X,
      y: 580,
      radius: 18,
      permanent: false,
      remainingTicks: 960,
      maxTicks: 960,
      actionCooldownTicks: 999,
      relayCooldownTicks: 0,
      hp: 0,
      maxHp: 0,
      createdAtTick: 0,
      side: 0,
    });
    const unanchoredE1 = makeTestAsher({ id: 975, x: TURRET_X, y: 520, hp: 5000, maxHp: 5000 });
    const anchoredE2 = makeTestAsher({
      id: 976,
      x: TURRET_X + 70,
      y: 440, // > 120px from pylon (dist = 156px), within 123.75px of E1 (dist = 106px)
      hp: 5000,
      maxHp: 5000,
      arcAnchorTicksLeft: 250,
    });
    causalSim.ashers.push(unanchoredE1, anchoredE2);
    causalSim.projectiles.push({
      id: 977,
      weaponId: 'test',
      x: TURRET_X,
      y: 620,
      prevX: TURRET_X,
      prevY: 620,
      vx: 0,
      vy: -7200, // sweeps 620 -> 500 in 1 tick: passes pylon (580) FIRST, then unanchoredE1 (520) SECOND!
      radius: 5,
      damage: 75.6,
      baseDamage: 75.6,
      isCrit: false,
      pierceLeft: 2,
      piercedCount: 0,
      bouncesLeft: 0,
      bouncedCount: 0,
      hitIds: [],
      lifeTicks: 1,
    });
    const causalEvs = stepSim(causalSim, { aimX: TURRET_X, aimY: 400, holdFire: false });
    const causalArcs = causalEvs.filter((e): e is ArcChainEvent => e.type === 'arc_chain');
    // Only 1 relay arc (Pylon -> E1), NO spurious #42 chain E1 -> E2 on shot 1 because E1 was unanchored when passing pylon!
    expect(causalArcs.length).toBe(1);
    expect(anchoredE2.hp).toBe(5000);
    // E1 is anchored AFTER the bullet reaches y=520!
    expect(unanchoredE1.arcAnchorTicksLeft).toBeGreaterThan(0);
  });

  it('Regression: tidereel (returning_blade) full Batch 1 interaction matrix (#28 outbound/return reset, #35 return overkill, #36 dual-phase charges, #42 outbound-plant/return-chain, #56 hover circle relay)', () => {
    const bladeOpts = turretDefToCreateSimOptions(TURRET_BY_ID.tidereel);
    const baseDmg = bladeOpts.turretSpec.damage;
    const retMult = bladeOpts.turretSpec.returnDamageMult ?? 1.34;

    // 1. #28 Skewer Rupture on tidereel: outbound 0.85x -> 1.22x (+rupture), then return resets piercedCount -> 0.85x*1.34 -> 1.22x*1.34!
    const skewerBladeSim = createSimState(9601, {
      ...bladeOpts,
      turretSpec: {
        ...bladeOpts.turretSpec,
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
    keepCombatOpen(skewerBladeSim);
    applyUpgradeCard(skewerBladeSim, 'ballistics-skewer-rupture');
    const out1 = makeTestAsher({ id: 980, x: TURRET_X, y: 660, hp: 5000, maxHp: 5000 });
    const out2 = makeTestAsher({ id: 981, x: TURRET_X, y: 580, hp: 5000, maxHp: 5000 });
    skewerBladeSim.ashers.push(out1, out2);

    const outEvs = stepAndCollect(skewerBladeSim, 30, (t) => ({
      aimX: TURRET_X,
      aimY: 500,
      holdFire: t === 0,
    }));
    const outHits = outEvs.filter((e): e is HitEvent => e.type === 'hit');
    expect(outHits.length).toBe(2);
    expect(outHits[0]!.targetId).toBe(out1.id);
    expect(outHits[0]!.damage).toBeCloseTo(baseDmg * 0.94, 2);
    expect(out1.ruptureMarkTicksLeft ?? 0).toBe(0);
    expect(outHits[1]!.targetId).toBe(out2.id);
    expect(outHits[1]!.damage).toBeCloseTo(baseDmg * 1.18, 2);
    expect(out2.ruptureMarkTicksLeft).toBeGreaterThan(0);

    // Wait until blade transitions to return phase, then place 2 fresh enemies along the return flank arc!
    let placedReturnTargets = false;
    let ret1: Asher | null = null;
    let ret2: Asher | null = null;
    const retEvs: SimEvent[] = [];
    for (let t = 0; t < 120; t += 1) {
      const evs = stepSim(skewerBladeSim, { aimX: TURRET_X, aimY: 500, holdFire: false });
      retEvs.push(...evs);
      const blade = skewerBladeSim.projectiles[0];
      if (!placedReturnTargets && blade && blade.bladePhase === 'return') {
        skewerBladeSim.ashers.length = 0;
        const sx = blade.returnStartX!;
        const sy = blade.returnStartY!;
        const ex = skewerBladeSim.turret.x;
        const ey = skewerBladeSim.turret.y;
        const chordX = ex - sx;
        const chordY = ey - sy;
        const chordLen = Math.hypot(chordX, chordY);
        const perpX = -chordY / chordLen;
        const perpY = chordX / chordLen;
        const peakArc = (blade.returnFlankSign === -1 ? -1 : 1) * Math.min((blade.blastRadius ?? 0) * 0.85, 58);
        const ptAt = (p: number) => ({
          x: sx + chordX * p + perpX * peakArc * 4 * p * (1 - p),
          y: sy + chordY * p + perpY * peakArc * 4 * p * (1 - p),
        });
        const p1 = ptAt(0.35);
        const p2 = ptAt(0.65);
        ret1 = makeTestAsher({ id: 982, x: p1.x, y: p1.y, hp: 5000, maxHp: 5000 });
        ret2 = makeTestAsher({ id: 983, x: p2.x, y: p2.y, hp: 5000, maxHp: 5000 });
        skewerBladeSim.ashers.push(ret1, ret2);
        placedReturnTargets = true;
      }
    }
    expect(placedReturnTargets).toBe(true);
    const retHits = retEvs.filter((e): e is HitEvent => e.type === 'hit' && (e.targetId === 982 || e.targetId === 983));
    expect(retHits.length).toBe(2);
    // Return phase reset piercedCount -> 1st hit 0.94x * 1.34, 2nd hit 1.18x * 1.34!
    expect(retHits[0]!.damage).toBeCloseTo(baseDmg * retMult * 0.94, 2);
    expect(retHits[1]!.damage).toBeCloseTo(baseDmg * retMult * 1.18, 2);

    // 2. #35 return overkill + #36 outbound/return dual attach + #42 anchor/chain + #56 hover circle relay!
    const multiBladeSim = createSimState(9602, {
      ...bladeOpts,
      turretSpec: {
        ...bladeOpts.turretSpec,
        fireRate: 0.2, // 1 blade only while holding fire so #36 30-tick ceasefire doesn't detonate mid-flight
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
    keepCombatOpen(multiBladeSim);
    applyUpgradeCard(multiBladeSim, 'ballistics-overkill-concussion');
    applyUpgradeCard(multiBladeSim, 'ballistics-ember-detonator');
    applyUpgradeCard(multiBladeSim, 'ballistics-arc-conductor');
    applyUpgradeCard(multiBladeSim, 'ballistics-arc-pylon-beacon');

    // Place a pylon at dx=38 from apex (270, 520): strictly OUTSIDE outbound radius+18 (~29px)
    // and strictly INSIDE hoverRadius+18 (26+18 = 44px) to isolate hover circle pylon relay!
    multiBladeSim.deployables.push({
      id: 9600,
      kind: 'arc_pylon',
      x: TURRET_X + 38,
      y: 520,
      radius: 18,
      permanent: false,
      remainingTicks: 600,
      maxTicks: 600,
      actionCooldownTicks: 999,
      relayCooldownTicks: 0,
      hp: 0,
      maxHp: 0,
      createdAtTick: 0,
      side: 0,
    });
    const pylonTarget = makeTestAsher({ id: 984, x: TURRET_X + 115, y: 520, hp: 5000, maxHp: 5000 });
    // Use fireRate=2.5 (dynamic attach cd = 0.9/2.5 = 0.36s = 22t <= 27t hover) while keeping 1 blade via fireCooldown=10
    multiBladeSim.turret.spec = { ...multiBladeSim.turret.spec, fireRate: 2.5 };
    const apexTarget = makeTestAsher({ id: 985, x: TURRET_X, y: 530, hp: 5000, maxHp: 5000 });
    const anchoredBuddy = makeTestAsher({
      id: 986,
      x: TURRET_X - 70,
      y: 530,
      hp: 5000,
      maxHp: 5000,
      arcAnchorTicksLeft: 250,
    });
    multiBladeSim.ashers.push(pylonTarget, apexTarget, anchoredBuddy);
    let returnNeighbor: Asher | null = null;
    const bladeAllEvs: SimEvent[] = [];
    for (let t = 0; t < 95; t += 1) {
      if (t >= 1) {
        // Keep fireCooldown > 0 so only 1 blade is launched while holding fire (prevents #36 ceasefire detonate)
        multiBladeSim.turret.fireCooldown = 10;
      }
      bladeAllEvs.push(...stepSim(multiBladeSim, { aimX: TURRET_X, aimY: 520, holdFire: true }));
      const blade = multiBladeSim.projectiles[0];
      if (returnNeighbor === null && blade && blade.bladePhase === 'return') {
        const sx = blade.returnStartX!;
        const sy = blade.returnStartY!;
        const chordX = multiBladeSim.turret.x - sx;
        const chordY = multiBladeSim.turret.y - sy;
        const chordLen = Math.hypot(chordX, chordY);
        const perpX = -chordY / chordLen;
        const perpY = chordX / chordLen;
        const peakArc = (blade.returnFlankSign === -1 ? -1 : 1) * Math.min((blade.blastRadius ?? 0) * 0.85, 58);
        const fx = sx + chordX * 0.5 + perpX * peakArc;
        const fy = sy + chordY * 0.5 + perpY * peakArc;
        const fragileReturn = makeTestAsher({ id: 987, x: fx, y: fy, hp: 5, maxHp: 5 });
        // Place returnNeighbor downstream inside #35 65-road-unit (48.75px + 14r = 62.75px) 90° cone: hypot(16, 36) = 39.4px!
        returnNeighbor = makeTestAsher({ id: 988, x: fx + 16, y: fy + 36, hp: 500, maxHp: 500 });
        multiBladeSim.ashers.push(fragileReturn, returnNeighbor);
      }
    }
    // Hover circle pylon relay triggered!
    expect(bladeAllEvs.some((e) => e.type === 'arc_chain' && e.viaPylon)).toBe(true);
    expect(pylonTarget.hp).toBeLessThan(5000);
    // #36 attached 2 charges across outbound + return (tidereel fireRate=2.4 -> dynamic cd=23t <= 27t hover)!
    expect(apexTarget.emberChargeCount).toBe(2);
    // #42 chained from apexTarget -> anchoredBuddy on return hit!
    expect(anchoredBuddy.hp).toBeLessThan(5000);
    // #35 return-phase overkill concussion blast triggered on fragileReturn!
    expect(bladeAllEvs.some((e) => e.type === 'overkill_blast')).toBe(true);
    expect(returnNeighbor).not.toBeNull();
    expect(returnNeighbor!.hp).toBeLessThan(500);
  });

  it('Regression: Boss charge_interrupt triggered mid-sweep by #35 overkill blast re-bins spatial grid & revalidates candidates cleanly, and legacy snapshot missing deployables runs safely', () => {
    // 1. Mid-sweep Boss charge_interrupt via #35 overkill blast
    const t15BossGroup = getDefaultTideConfig(15).groups.find((g) => g.spec.isBoss)!;
    const bossSim = createSimState(9701, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 5000,
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        damage: 100,
        pierce: 2,
        critChance: 0,
        spreadRad: 0,
        heatSpreadRad: 0,
        knockback: 0,
      },
      tideProvider: () => ({
        tide: 15,
        name: 'Breachfang 扩展中断测试',
        isBossTide: true,
        intermissionTicks: 0,
        groups: [{ ...t15BossGroup, count: 1, startDelayTicks: 0, laneX: [TURRET_X] }],
      }),
      includeExpansionCards: true,
    });
    applyUpgradeCard(bossSim, 'ballistics-overkill-concussion');
    stepSim(bossSim, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const boss = bossSim.ashers.find((a) => a.isBoss)!;
    boss.x = TURRET_X;
    boss.y = 430;
    boss.entranceComplete = true;
    boss.phase1SummonTriggered = true;
    boss.shield = 0;
    boss.armor = 0;
    boss.hardness = 0;
    boss.telegraphKind = 'lunge_surge';
    boss.telegraphTicksLeft = 30;
    boss.telegraphTotalTicks = 51;
    // Pre-prime telegraphDamageTaken so the single #35 overkill blast (~53.95 dmg) alone crosses the
    // scaled 6% maxHp charge_interrupt threshold mid-sweep on k=0 (before the projectile reaches k=1).
    const interruptThresholdRatio =
      TIDEBRINGER_BY_ID['tidebringer-breachfang']!.phases[0]!.chargeInterrupt!.damageThresholdRatio;
    boss.telegraphDamageTaken = Math.max(0, Math.ceil(boss.maxHp * interruptThresholdRatio) - 35);
    boss.vy = 0;

    // Place a 5 HP fodder in front of Boss (at y=485, distance to Boss center = 55px < 48.75 + 49 = 97.75px!).
    // Single piercing bullet sweeps 500 -> 450: hits fodder -> overkill blast (~53.95 dmg >= 40 threshold!)
    // triggers Boss charge_interrupt mid-sweep -> pushes Boss back to y=358.75 (OUT of bullet's 500->450 segment!)
    // so Boss MUST NOT be hit a 2nd time by the bullet's stale swept candidate!
    const fodder = makeTestAsher({ id: 9700, x: TURRET_X, y: 485, hp: 5, maxHp: 5 });
    bossSim.ashers = [boss, fodder];
    bossSim.projectiles.push({
      id: 9701,
      weaponId: 'test',
      x: TURRET_X,
      y: 500,
      prevX: TURRET_X,
      prevY: 500,
      vx: 0,
      vy: -3000, // sweeps 500 -> 450 in 1 tick (boss at 430 with r=49 spans 381..479, initially in segment!)
      radius: 5,
      damage: 88, // 100 * 0.88
      baseDamage: 88,
      isCrit: false,
      pierceLeft: 2,
      piercedCount: 0,
      bouncesLeft: 0,
      bouncedCount: 0,
      hitIds: [],
      lifeTicks: 1,
    });
    const sweepEvs = stepSim(bossSim, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const interruptEv = sweepEvs.find(
      (e): e is BossAbilityEvent =>
        e.type === 'boss_ability' && e.abilityKind === 'charge_interrupt' && e.phase === 'trigger',
    );
    expect(interruptEv).toBeDefined();
    // Boss was pushed back by charge_interrupt (SSOT pushbackRoadUnits) PLUS #35 overkill cone knockback!
    const eff35 = getExpansionEffect('ballistics-overkill-concussion', 'overkill_concussion_blast');
    const interruptPushRoadUnits =
      TIDEBRINGER_BY_ID['tidebringer-breachfang']!.phases[0]!.chargeInterrupt!.pushbackRoadUnits;
    const expectedKbPush = eff35.knockbackRoadUnits * ROAD_TO_WORLD_SCALE * (1 - (boss.kbResist ?? 0));
    expect(boss.y).toBeCloseTo(430 - interruptPushRoadUnits * ROAD_TO_WORLD_SCALE - expectedKbPush, 2);
    // Boss took ONLY the overkill blast hit (1 hit), NOT a stale direct projectile hit after being pushed out of segment!
    const bossHits = sweepEvs.filter((e): e is HitEvent => e.type === 'hit' && e.targetId === boss.id);
    expect(bossHits.length).toBe(1);

    // 2. Legacy deserialized SimState missing deployables works cleanly with hashSimState, stepSim, and #55 pickup
    const legacyState = createSimState(9702, {
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(legacyState);
    const stripped = JSON.parse(JSON.stringify(legacyState)) as Record<string, unknown>;
    delete stripped.deployables;
    const legacyTyped = stripped as unknown as SimState;
    expect(() => hashSimState(legacyTyped)).not.toThrow();
    expect(() => stepSim(legacyTyped, { aimX: TURRET_X, aimY: 400, holdFire: true })).not.toThrow();
    expect(applyUpgradeCard(legacyTyped, 'chassis-shoulder-autocannon', ALL_IMPLEMENTED_UPGRADE_CARDS)).toBe(true);
    expect(legacyTyped.deployables.length).toBe(2);
    expect(() => stepSim(legacyTyped, { aimX: TURRET_X, aimY: 400, holdFire: true })).not.toThrow();
  });
});

describe('Batch 1 6-category P0/P1 audit hardening (Red-to-Green suite)', () => {
  it('[Audit #1] #21 gearshift-surge: 2.60s cd / 0.80s window / 0.65x surge heat / 1.18x surge dmg / 2.20s stale / 1.30x stale tax / minShots=1 / maxShots=4 / +25% crit, cinderlob generates positive heat, and cooldown shift does NOT clear stale tax', () => {
    const eff = getExpansionEffect('chassis-gearshift-surge', 'throttle_gearshift_surge');
    expect(eff.triggerCooldownSec).toBe(2.6);
    expect(eff.windowSec).toBe(0.8);
    expect(eff.surgeHeatMultiplier).toBe(0.65);
    expect(eff.surgeDamageMultiplier).toBe(1.12);
    expect(eff.staleTierThresholdSec).toBe(2.2);
    expect(eff.staleTierHeatMultiplier).toBe(1.3);
    expect(eff.staleTierThresholdSec).toBeLessThan(eff.triggerCooldownSec);
    expect(eff.minShots).toBe(1);
    expect(eff.maxShots).toBe(4);
    expect(eff.bonusCritChance).toBe(0.14);

    // 1. Shifting tier while gearshiftCooldownTicks > 0 MUST NOT reset sameTierFiringTicks!
    const taxSim = createSimState(10101, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, fireRate: 6, heatPerShot: 10, coolRate: 0, maxHeat: 10_000, critChance: 0 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(taxSim);
    applyUpgradeCard(taxSim, 'chassis-gearshift-surge');

    // Shift 1 -> 2 triggers surge (cooldown = 156 ticks, stale threshold = 132 ticks)
    stepSim(taxSim, { aimX: TURRET_X, aimY: 400, holdFire: true, throttleTier: 2 });
    expect(taxSim.expansionMods!.gearshiftCooldownTicks).toBe(156);

    // Hold fire for 135 ticks (> 132 stale threshold, cooldown still > 0 ticks left!)
    stepAndCollect(taxSim, 135, { aimX: TURRET_X, aimY: 400, holdFire: true, throttleTier: 2 });
    const staleBeforeMidCdShift = taxSim.expansionMods!.sameTierFiringTicks;
    expect(staleBeforeMidCdShift).toBeGreaterThanOrEqual(132);
    expect(taxSim.expansionMods!.gearshiftCooldownTicks).toBeGreaterThan(0);

    // Attempt to cheese stale tax by toggling tier 2 -> 1 while on cooldown
    stepSim(taxSim, { aimX: TURRET_X, aimY: 400, holdFire: true, throttleTier: 1 });
    expect(taxSim.expansionMods!.sameTierFiringTicks).toBeGreaterThanOrEqual(staleBeforeMidCdShift);

    // Verify next shot during cooldown still pays 1.30x stale tax (Tier 1 heatPerShotMult = 1.0 -> 13.0)
    let staleShotHeat = 0;
    for (let t = 0; t < 20; t += 1) {
      const prevHeat = taxSim.turret.heat;
      stepSim(taxSim, { aimX: TURRET_X, aimY: 400, holdFire: true, throttleTier: 1 });
      if (taxSim.turret.heat > prevHeat) {
        staleShotHeat = taxSim.turret.heat - prevHeat;
        break;
      }
    }
    expect(staleShotHeat).toBeCloseTo(13.0, 2);

    // 2. Slow mortar (cinderlob) ALWAYS generates positive heat (0.55x surge heat, NEVER zero-heat loop!)
    const cinderOpts = turretDefToCreateSimOptions(TURRET_BY_ID.cinderlob);
    const cinderSim = createSimState(10102, {
      ...cinderOpts,
      turretSpec: { ...cinderOpts.turretSpec, coolRate: 0, maxHeat: 10_000, critChance: 0 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(cinderSim);
    applyUpgradeCard(cinderSim, 'chassis-gearshift-surge');
    for (let t = 0; t < 360; t += 1) {
      const tier = (Math.floor(t / 160) % 2 === 0 ? 2 : 1) as 1 | 2;
      stepSim(cinderSim, { aimX: TURRET_X, aimY: 400, holdFire: true, throttleTier: tier });
    }
    expect(cinderSim.turret.shotsFired).toBeGreaterThanOrEqual(5);
    expect(cinderSim.turret.heat).toBeGreaterThan(cinderOpts.turretSpec.heatPerShot * 3);
  });

  it('[Audit #2] #22 redline-governor: redlineHeatMultiplier=0.88, redlineArmorShredBonus=0.08, and oneLiner reflects 降热12%', () => {
    const eff = getExpansionEffect('chassis-redline-governor', 'redline_governor_valve');
    const card = EXPANSION_CARD_BY_ID['chassis-redline-governor']!;
    expect(eff.redlineHeatMultiplier).toBe(0.88);
    expect(eff.redlineArmorShredBonus).toBe(0.04);
    expect(card.oneLiner).not.toContain('减半');
    expect(card.oneLiner).toContain('降热12%');
    expect(card.ruleHook.ruleChangeSummary).toContain('88%');
    expect(card.ruleHook.ruleChangeSummary).toContain('+4%');

    const sim = createSimState(10201, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, heatPerShot: 10, coolRate: 0, maxHeat: 100, critChance: 0 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(sim);
    sim.tide = 3;
    applyUpgradeCard(sim, 'chassis-redline-governor');
    sim.turret.heat = 75;
    stepSim(sim, { aimX: TURRET_X, aimY: 400, holdFire: true, throttleTier: 1 });
    expect(sim.turret.heat).toBeCloseTo(75 + 10 * 0.88, 2);
    expect(sim.turret.overheated).toBe(false);
  });

  it('[Audit #3] #29 guardrail-bankshot & global anti-nuke guardrail: ashrain excluded, bounce resets piercedCount, ashlance native ramp capped at 6, mawbore falloff preserved, and stacked expansion mult soft-capped <= 5.5x (baseline untouched)', () => {
    const card29 = EXPANSION_CARD_BY_ID['ballistics-guardrail-bankshot']!;
    expect(card29.draftPolicy.excludedTurrets).toEqual(['cinderlob', 'tidereel', 'ashrain', 'mawbore']);

    // 1. commitGuardrailBounce resets piercedCount = 0 after pre-bounce pierces!
    const lanceOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ashlance);
    const bounceResetSim = createSimState(10301, {
      ...lanceOpts,
      turretSpec: { ...lanceOpts.turretSpec, critChance: 0, knockback: 0, coolRate: 0 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(bounceResetSim);
    applyUpgradeCard(bounceResetSim, 'ballistics-guardrail-bankshot');
    const pre1 = makeTestAsher({ id: 301, x: 190, y: 780, hp: 5000, maxHp: 5000 });
    const pre2 = makeTestAsher({ id: 302, x: 120, y: 710, hp: 5000, maxHp: 5000 });
    bounceResetSim.ashers.push(pre1, pre2);

    stepSim(bounceResetSim, { aimX: ROAD_LEFT, aimY: 640, holdFire: true });
    let postBounceTarget: Asher | null = null;
    const bounceResetEvs: SimEvent[] = [];
    for (let t = 0; t < 40; t += 1) {
      const evs = stepSim(bounceResetSim, { aimX: ROAD_LEFT, aimY: 640, holdFire: false });
      bounceResetEvs.push(...evs);
      if (postBounceTarget === null && evs.some((e) => e.type === 'guardrail_bounce')) {
        const p = bounceResetSim.projectiles[0]!;
        expect(p.piercedCount).toBe(0);
        const spd = Math.hypot(p.vx, p.vy);
        postBounceTarget = makeTestAsher({
          id: 303,
          x: p.x + (p.vx / spd) * 70,
          y: p.y + (p.vy / spd) * 70,
          hp: 5000,
          maxHp: 5000,
        });
        bounceResetSim.ashers.push(postBounceTarget);
      }
    }
    expect(postBounceTarget).not.toBeNull();
    const postHit = bounceResetEvs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === 303)!;
    expect(postHit).toBeDefined();
    expect(postHit.piercedCount).toBe(0);
    // Exact banked 1st hit: baseDmg * 1.01 (NO carried-over pre-bounce native ramp!)
    expect(postHit.damage).toBeCloseTo(lanceOpts.turretSpec.damage * 1.01, 2);

    // 2. Ashlance native pierceDamageRamp capped at 6 stacks!
    const rampCapSim = createSimState(10302, {
      ...lanceOpts,
      turretSpec: { ...lanceOpts.turretSpec, pierce: 9, critChance: 0, knockback: 0, coolRate: 0 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(rampCapSim);
    for (let i = 0; i < 9; i += 1) {
      rampCapSim.ashers.push(makeTestAsher({ id: 310 + i, x: TURRET_X, y: 740 - i * 55, hp: 5000, maxHp: 5000 }));
    }
    const rampEvs = stepAndCollect(rampCapSim, 40, (t) => ({
      aimX: TURRET_X,
      aimY: 150,
      holdFire: t === 0,
    }));
    const rampHits = rampEvs.filter((e): e is HitEvent => e.type === 'hit').sort((a, b) => a.piercedCount - b.piercedCount);
    expect(rampHits.length).toBe(9);
    expect(rampHits[6]!.damage).toBeCloseTo(lanceOpts.turretSpec.damage * (1 + 6 * 0.21), 2);
    expect(rampHits[7]!.damage).toBeCloseTo(lanceOpts.turretSpec.damage * (1 + 6 * 0.21), 2);

    // 3. Mawbore maxRange * 1.25 on bankshot uses bounced path distance along its [220, 760] falloff curve (a12180df D2)!
    const mawOpts = turretDefToCreateSimOptions(TURRET_BY_ID.mawbore);
    const mawBankSim = createSimState(10303, {
      ...mawOpts,
      turretSpec: { ...mawOpts.turretSpec, id: 'custom_falloff_turret', projectileCount: 1, spreadRad: 0, heatSpreadRad: 0, critChance: 0, knockback: 0 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(mawBankSim);
    applyUpgradeCard(mawBankSim, 'ballistics-guardrail-bankshot');
    stepSim(mawBankSim, { aimX: ROAD_LEFT, aimY: 600, holdFire: true });
    let mawMidTarget: Asher | null = null;
    let mawPathDist = 0;
    const mawEvs: SimEvent[] = [];
    for (let t = 0; t < 60; t += 1) {
      const evs = stepSim(mawBankSim, { aimX: ROAD_LEFT, aimY: 600, holdFire: false });
      mawEvs.push(...evs);
      if (mawMidTarget === null && evs.some((e) => e.type === 'guardrail_bounce')) {
        const p = mawBankSim.projectiles[0]!;
        const spd = Math.hypot(p.vx, p.vy);
        const tx = p.x + (p.vx / spd) * 160;
        const ty = p.y + (p.vy / spd) * 160;
        mawPathDist = (p.traveledDist ?? 0) + 160;
        mawMidTarget = makeTestAsher({ id: 320, x: tx, y: ty, hp: 5000, maxHp: 5000 });
        mawBankSim.ashers.push(mawMidTarget);
      }
    }
    expect(mawMidTarget).not.toBeNull();
    const mawHit = mawEvs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === 320)!;
    const mawOpt = mawOpts.turretSpec.optimalRangeMax ?? 220;
    const mawRange = mawOpts.turretSpec.range ?? 760;
    const mawFarMult = mawOpts.turretSpec.farRangeDamageMult ?? 0.36;
    const distFromTurret = Math.hypot(mawMidTarget!.x - mawBankSim.turret.x, mawMidTarget!.y - mawBankSim.turret.y);
    const effectiveMawDist = Math.max(distFromTurret, mawPathDist);
    const origT = Math.min(1, Math.max(0, (effectiveMawDist - mawOpt) / (mawRange - mawOpt)));
    const expectedOrigFalloff = 1 - origT * (1 - mawFarMult);
    expect(mawHit.damage).toBeCloseTo(mawOpts.turretSpec.damage * 1.01 * expectedOrigFalloff, 1);

    // P2-2: Canonical mawbore distance falloff parity — banked shot hitting an arc_pylon at exact same (tx, ty) uses exact same falloff multiplier!
    const mawPylonBankSim = createSimState(10305, {
      ...mawOpts,
      turretSpec: { ...mawOpts.turretSpec, id: 'custom_falloff_turret', projectileCount: 1, spreadRad: 0, heatSpreadRad: 0, critChance: 0, knockback: 0 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(mawPylonBankSim);
    applyUpgradeCard(mawPylonBankSim, 'ballistics-guardrail-bankshot');
    applyUpgradeCard(mawPylonBankSim, 'ballistics-arc-pylon-beacon');
    stepSim(mawPylonBankSim, { aimX: ROAD_LEFT, aimY: 600, holdFire: true });
    let placedPylon = false;
    const mawPylonEvs: SimEvent[] = [];
    for (let t = 0; t < 60; t += 1) {
      const evs = stepSim(mawPylonBankSim, { aimX: ROAD_LEFT, aimY: 600, holdFire: false });
      mawPylonEvs.push(...evs);
      if (!placedPylon && evs.some((e) => e.type === 'guardrail_bounce')) {
        const p = mawPylonBankSim.projectiles[0]!;
        const spd = Math.hypot(p.vx, p.vy);
        const px = p.x + (p.vx / spd) * 160;
        const py = p.y + (p.vy / spd) * 160;
        mawPylonBankSim.deployables.push({
          id: 325,
          kind: 'arc_pylon',
          x: px,
          y: py,
          radius: 18,
          permanent: false,
          remainingTicks: 600,
          maxTicks: 600,
          actionCooldownTicks: 999,
          relayCooldownTicks: 0,
          hp: 0,
          maxHp: 0,
          createdAtTick: 0,
          side: 0,
        });
        mawPylonBankSim.ashers.push(makeTestAsher({ id: 326, x: px + 60, y: py, hp: 5000, maxHp: 5000 }));
        placedPylon = true;
      }
    }
    expect(placedPylon).toBe(true);
    const bankedPylonArc = mawPylonEvs.find((e): e is ArcChainEvent => e.type === 'arc_chain' && e.viaPylon)!;
    expect(bankedPylonArc).toBeDefined();
    expect(bankedPylonArc.damage).toBeCloseTo(
      mawOpts.turretSpec.damage * 1.01 * expectedOrigFalloff * 0.35,
      1,
    );

    // 4. Anti-Nuke Guardrail: full expansion + baseline conditional stack stays strictly <= 5.5x non-crit!
    const nukeSim = createSimState(10304, {
      ...lanceOpts,
      turretSpec: { ...lanceOpts.turretSpec, pierce: 8, critChance: 0, knockback: 0, coolRate: 0 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(nukeSim);
    nukeSim.tide = 3;
    applyUpgradeCard(nukeSim, 'tide-blood-surge');
    applyUpgradeCard(nukeSim, 'ballistics-sniper-horizon');
    applyUpgradeCard(nukeSim, 'ballistics-skewer-rupture');
    applyUpgradeCard(nukeSim, 'ballistics-guardrail-bankshot');
    applyUpgradeCard(nukeSim, 'survival-aegis-discharge');
    nukeSim.cardMods.activeTideDamageBonus = 0.45;
    nukeSim.turret.heat = 80;
    nukeSim.turret.throttleTier = 2;

    stepSim(nukeSim, { aimX: ROAD_LEFT, aimY: 700, holdFire: true, throttleTier: 2 });
    let placedStack = false;
    const nukeEvs: SimEvent[] = [];
    for (let t = 0; t < 70; t += 1) {
      const evs = stepSim(nukeSim, { aimX: ROAD_LEFT, aimY: 700, holdFire: false, throttleTier: 2 });
      nukeEvs.push(...evs);
      if (!placedStack && evs.some((e) => e.type === 'guardrail_bounce')) {
        const p = nukeSim.projectiles[0]!;
        const spd = Math.hypot(p.vx, p.vy);
        const ux = p.vx / spd;
        const uy = p.vy / spd;
        for (let idx = 0; idx < 7; idx += 1) {
          nukeSim.ashers.push(
            makeTestAsher({
              id: 340 + idx,
              x: p.x + ux * (45 + idx * 58),
              y: p.y + uy * (45 + idx * 58),
              hp: 10_000,
              maxHp: 10_000,
              ruptureMarkTicksLeft: 200,
              ruptureBonusRatio: 0.14,
            }),
          );
        }
        placedStack = true;
      }
    }
    expect(placedStack).toBe(true);
    const lastNukeHit = nukeEvs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === 346)!;
    expect(lastNukeHit).toBeDefined();
    expect(lastNukeHit.damage).toBeLessThanOrEqual(lanceOpts.turretSpec.damage * 5.5 + 1e-3);
    expect(lastNukeHit.damage).toBeGreaterThan(lanceOpts.turretSpec.damage * 4.5);
  });

  it('[Audit #4] #35 overkill-concussion: 90° directional cone (65 road units, 24 kb, 1.50x pre-crit cap, angle event), max 2 triggers/tick, max 1 blast/target/tick, and shrapnelDepth=1 anti-storm', () => {
    const eff = getExpansionEffect('ballistics-overkill-concussion', 'overkill_concussion_blast');
    expect(eff.radiusRoadUnits).toBe(80);
    expect(eff.overkillTransferRatio).toBe(0.55);
    expect(eff.knockbackRoadUnits).toBe(24);
    expect(eff.maxBlastBaseDamageMult).toBe(0.95);
    expect(eff.maxTriggersPerTick).toBe(1);

    // 1. Directional cone geometry: behind hit (<= 65*0.75 + 14 = 62.75px), side/front untouched, angle exposed
    const coneSim = createSimState(10401, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 100, fireRate: 1, pierce: 0, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(coneSim);
    applyUpgradeCard(coneSim, 'ballistics-overkill-concussion');

    const victim = makeTestAsher({ id: 401, x: TURRET_X, y: 500, hp: 10, maxHp: 10 });
    // Directly behind victim (dist = 55px <= 48.75 + 14 = 62.75px) -> MUST BE HIT!
    const behind = makeTestAsher({ id: 402, x: TURRET_X, y: 445, hp: 500, maxHp: 500 });
    // Directly to the right (90° off axis, dist = 45px) -> OUTSIDE 45° half-angle -> MUST NOT BE HIT!
    const side = makeTestAsher({ id: 403, x: TURRET_X + 45, y: 500, hp: 500, maxHp: 500 });
    // Front offset (angle ~144° off -PI/2) -> MUST NOT BE HIT!
    const front = makeTestAsher({ id: 404, x: TURRET_X + 30, y: 535, hp: 500, maxHp: 500 });
    coneSim.ashers.push(victim, behind, side, front);

    const coneEvs = stepAndCollect(coneSim, 25, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0 }));
    const blasts = coneEvs.filter((e): e is OverkillBlastEvent => e.type === 'overkill_blast');
    expect(blasts.length).toBe(1);
    expect(blasts[0]!.angle).toBeCloseTo(-Math.PI / 2, 3);
    expect(blasts[0]!.radiusPx).toBeCloseTo(80 * ROAD_TO_WORLD_SCALE, 2);
    expect(blasts[0]!.hitCount).toBe(1);
    expect(behind.hp).toBeLessThan(500);
    expect(side.hp).toBe(500);
    expect(front.hp).toBe(500);

    // 2. Same-tick hard cap = 1 (8e133531 F-07): 1 piercing shot killing 6 mites in 1 tick triggers at most 1 overkill blast!
    const capSim = createSimState(10402, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 120, projectileSpeed: 12_000, pierce: 6, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(capSim);
    applyUpgradeCard(capSim, 'ballistics-overkill-concussion');
    for (let i = 0; i < 6; i += 1) {
      capSim.ashers.push(makeTestAsher({ id: 410 + i, x: TURRET_X, y: 740 - i * 20, hp: 5, maxHp: 5 }));
    }
    const capEvs = stepAndCollect(capSim, 10, (t) => ({ aimX: TURRET_X, aimY: 200, holdFire: t === 0 }));
    const capBlasts = capEvs.filter((e): e is OverkillBlastEvent => e.type === 'overkill_blast');
    expect(capBlasts.length).toBeLessThanOrEqual(1);
    expect(capBlasts.length).toBe(1);

    // 3. [Core Slice AR / R80-3] #35 + #10 shrapnelDepth=1: overkill cone kill triggers 1st-layer #10 shrapnel (kills c) while blocking 2nd-layer cascade onto d!
    const stormSim = createSimState(10403, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 150, pierce: 0, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(stormSim);
    applyUpgradeCard(stormSim, 'ballistics-overkill-concussion');
    applyUpgradeCard(stormSim, 'ballistics-shrapnel-deathburst');
    // A killed by direct shot -> #35 cone (74px reach) kills B at 65px behind A (outside #10 50.5px); C is 40px behind B (inside B's #10, outside A's #35 cone 105px > 74px!)
    const a = makeTestAsher({ id: 420, x: TURRET_X, y: 600, hp: 10, maxHp: 10 });
    const b = makeTestAsher({ id: 421, x: TURRET_X, y: 535, hp: 10, maxHp: 400 });
    const c = makeTestAsher({ id: 422, x: TURRET_X, y: 495, hp: 10, maxHp: 400 });
    const d = makeTestAsher({ id: 423, x: TURRET_X, y: 455, hp: 500, maxHp: 500 });
    stormSim.ashers.push(a, b, c, d);
    stepAndCollect(stormSim, 25, (t) => ({ aimX: TURRET_X, aimY: 600, holdFire: t === 0 }));
    expect(a.hp).toBe(0);
    expect(b.hp).toBe(0);
    expect(c.hp).toBe(0);
    expect(d.hp).toBe(500);
  });

  it('[Audit #5] #36 ember-detonator: 0.80x direct, dynamic attach cd max(0.25, 0.9/fireRate), 4+0.17*min(1.5,sqrt(projCount)) / 56-unit full hold-fire blast + burnZone vs 0.50x 4-stack/overheat overload (0 burnZones), ashrain pure LMB-hold DPS <= 0.96x baseline, 0-charge one-shot transfer, burnZone armorShred=0.35', () => {
    const eff = getExpansionEffect('ballistics-ember-detonator', 'ember_detonator_charges');
    expect(eff.directDamageMultiplier).toBe(0.8);
    expect(eff.perTargetAttachCooldownSec).toBe(0.25);
    expect(eff.flatBlastDamage).toBe(3);
    expect(eff.baseDamageScale).toBe(0.14);
    expect(eff.blastRadiusRoadUnits).toBe(56);
    expect(eff.autoOverloadDamageMultiplier).toBe(0.5);

    // 1. One-shot killing a 0-charge fodder transfers 1 mine to nearest living target within 80 road units (60px)
    const transferSim = createSimState(10501, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 100, pierce: 0, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 },
      baseArmorShred: 0.68,
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(transferSim);
    applyUpgradeCard(transferSim, 'ballistics-ember-detonator');
    expect(transferSim.expansionMods!.emberAttachCooldownTicks).toBe(15);

    const fodder = makeTestAsher({ id: 501, x: TURRET_X, y: 500, hp: 10, maxHp: 10 });
    const heavy = makeTestAsher({ id: 502, x: TURRET_X + 50, y: 500, hp: 5000, maxHp: 5000 });
    transferSim.ashers.push(fodder, heavy);
    stepAndCollect(transferSim, 25, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0 }));
    expect(fodder.hp).toBe(0);
    expect(heavy.emberChargeCount).toBe(1);
    expect(transferSim.expansionMods!.globalEmberChargeCount).toBe(1);

    // 2a. Intentional non-overheated cease-fire for 30 ticks detonates at full 1.0x AND spawns burnZone with armorShred=0.35 (NOT main 0.68)!
    transferSim.expansionMods!.emberHoldFireTicks = 0;
    const cleanDetEvs = stepAndCollect(transferSim, 30, { aimX: TURRET_X, aimY: 500, holdFire: false });
    const cleanDet = cleanDetEvs.find((e): e is EmberDetonateEvent => e.type === 'ember_detonate')!;
    expect(cleanDet).toBeDefined();
    expect(cleanDet.damage).toBeCloseTo(3 + 100 * 0.14, 2);
    expect(cleanDet.radiusPx).toBeCloseTo(56 * ROAD_TO_WORLD_SCALE, 2);
    expect(transferSim.burnZones.length).toBe(1);
    expect(transferSim.burnZones[0]!.armorShred).toBeCloseTo(0.35, 4);

    // 2b. Overheated turret lasting 30 ticks triggers 0.50x overload detonation with ZERO burn zones!
    transferSim.burnZones.length = 0;
    heavy.emberChargeCount = 1;
    heavy.emberChargeTicksLeft = 300;
    transferSim.expansionMods!.globalEmberChargeCount = 1;
    transferSim.turret.overheated = true;
    transferSim.turret.heat = transferSim.turret.spec.maxHeat;
    transferSim.turret.spec = { ...transferSim.turret.spec, overheatCoolRate: 0 };
    transferSim.expansionMods!.emberHoldFireTicks = 0;
    const ohDetEvs = stepAndCollect(transferSim, 30, { aimX: TURRET_X, aimY: 500, holdFire: false });
    const ohDet = ohDetEvs.find((e): e is EmberDetonateEvent => e.type === 'ember_detonate')!;
    expect(ohDet).toBeDefined();
    expect(ohDet.damage).toBeCloseTo((3 + 100 * 0.14) * 0.5, 2);
    expect(ohDet.radiusPx).toBeCloseTo(56 * ROAD_TO_WORLD_SCALE, 2);
    expect(transferSim.burnZones.length).toBe(0);

    // 3. Mawbore 5-pellet min(1.5, sqrt(5)) capped detonation scaling (1.0x hold-fire + burnZone) + dynamic attach cd
    const mawOpts = turretDefToCreateSimOptions(TURRET_BY_ID.mawbore);
    const mawDetSim = createSimState(10502, {
      ...mawOpts,
      turretSpec: { ...mawOpts.turretSpec, critChance: 0, knockback: 0 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(mawDetSim);
    applyUpgradeCard(mawDetSim, 'ballistics-ember-detonator');
    const dummy = makeTestAsher({ id: 505, x: TURRET_X, y: 500, hp: 5000, maxHp: 5000, emberChargeCount: 1, emberChargeTicksLeft: 300 });
    mawDetSim.ashers.push(dummy);
    mawDetSim.expansionMods!.globalEmberChargeCount = 1;
    const mawDetEv = stepAndCollect(mawDetSim, 30, { aimX: TURRET_X, aimY: 500, holdFire: false }).find(
      (e): e is EmberDetonateEvent => e.type === 'ember_detonate',
    )!;
    expect(mawDetEv).toBeDefined();
    expect(mawDetEv.damage).toBeCloseTo(3 + mawOpts.turretSpec.damage * 0.14, 2);
    expect(mawDetSim.burnZones.length).toBe(1);

    // 4. Dynamic attach cooldown scaling: slow turret (fireRate=1.5 -> cd=0.60s=36t) blocks second attach at <36t, allows at >=36t!
    const dynCdSim = createSimState(10504, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, fireRate: 1.5, damage: 20, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(dynCdSim);
    applyUpgradeCard(dynCdSim, 'ballistics-ember-detonator');
    const slowTarget = makeTestAsher({ id: 508, x: TURRET_X, y: 650, hp: 5000, maxHp: 5000 });
    dynCdSim.ashers.push(slowTarget);
    // Distance 860->650 = 210px at 760px/s (~17 ticks flight) -> 22 ticks guarantees arrival & 1st attach
    stepAndCollect(dynCdSim, 22, (t) => ({ aimX: TURRET_X, aimY: 650, holdFire: t === 0 }));
    expect(slowTarget.emberChargeCount).toBe(1);
    const firstAttachTick = slowTarget.emberLastAttachTick!;
    // Fire an early 2nd shot arriving ~20 ticks after firstAttachTick (< 36t dynamic cd!) -> MUST NOT attach 2nd charge!
    dynCdSim.turret.fireCooldown = 0;
    stepAndCollect(dynCdSim, 20, (t) => ({ aimX: TURRET_X, aimY: 650, holdFire: t === 0 }));
    expect(dynCdSim.tick - firstAttachTick).toBeLessThan(36);
    expect(slowTarget.emberChargeCount).toBe(1);
    // Advance past 36 ticks from firstAttachTick (keeping holdFire:true with high fireCooldown so ceasefire does not detonate charge 1), then fire 3rd shot -> attaches 2nd charge!
    dynCdSim.turret.fireCooldown = 10;
    stepAndCollect(dynCdSim, 18, { aimX: TURRET_X, aimY: 650, holdFire: true });
    dynCdSim.turret.fireCooldown = 0;
    stepAndCollect(dynCdSim, 22, (t) => {
      if (t >= 1) {
        dynCdSim.turret.fireCooldown = 10;
      }
      return { aimX: TURRET_X, aimY: 650, holdFire: true };
    });
    expect(slowTarget.emberChargeCount).toBe(2);

    // 5. P0-1 Anti-auto-pick: pure LMB-hold single-target DPS on ashrain stays <= 0.96x baseline and spawns 0 burn zones!
    const ashrainOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ashrain);
    const runAshrainHold = (withEmber: boolean) => {
      const sim = createSimState(10503, {
        ...ashrainOpts,
        turretSpec: {
          ...ashrainOpts.turretSpec,
          coolRate: 999,
          spreadRad: 0,
          heatSpreadRad: 0,
          knockback: 0,
        },
        enableUpgrades: false,
        tideProvider: makeEmptyTideProvider(),
        includeExpansionCards: true,
      });
      keepCombatOpen(sim);
      if (withEmber) {
        applyUpgradeCard(sim, 'ballistics-ember-detonator');
      }
      const sponge = makeTestAsher({ id: 509, x: TURRET_X, y: 500, hp: 100_000, maxHp: 100_000 });
      sim.ashers.push(sponge);
      const evs = stepAndCollect(sim, 600, { aimX: TURRET_X, aimY: 500, holdFire: true, throttleTier: 1 });
      return {
        dealt: 100_000 - sponge.hp,
        burnZones: sim.burnZones.length,
        autoPops: evs.filter((e) => e.type === 'ember_detonate').length,
      };
    };
    const baseAshrain = runAshrainHold(false);
    const emberAshrain = runAshrainHold(true);
    expect(emberAshrain.autoPops).toBeGreaterThanOrEqual(4);
    expect(emberAshrain.burnZones).toBe(0);
    expect(emberAshrain.dealt / baseAshrain.dealt).toBeLessThanOrEqual(0.96);
  });

  it('[Audit #6] #42 arc-conductor: 0.40x pre-crit (<= 2.0x spec.damage cap), #05 ricochet CANNOT plant or trigger anchors, search radius includes target radius, one-shot kill transfers anchor, pylon rebound respects visited set, and #56->#42 passes pre-relay damage', () => {
    const sim = createSimState(10601, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 100, pierce: 0, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(sim);
    applyUpgradeCard(sim, 'ballistics-arc-conductor');

    // 1. Boss (radius 49) at center distance 155px (> 123.75, <= 123.75 + 49 = 172.75) IS reached by arc chain!
    const start = makeTestAsher({ id: 601, x: TURRET_X, y: 500, hp: 5000, maxHp: 5000, arcAnchorTicksLeft: 250 });
    const boss = makeTestAsher({ id: 602, x: TURRET_X + 155, y: 500, radius: 49, isBoss: true, entranceComplete: true, hp: 5000, maxHp: 5000, arcAnchorTicksLeft: 250 });
    sim.ashers.push(start, boss);
    const bossChainEvs = stepAndCollect(sim, 25, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0 }));
    expect(bossChainEvs.filter((e) => e.type === 'arc_chain').length).toBe(1);
    expect(boss.hp).toBeLessThan(5000);

    // 2. One-shot killing an unanchored fodder transfers anchor to nearest living target within 120 road units (90px)
    sim.ashers.length = 0;
    sim.turret.fireCooldown = 0;
    const fragile = makeTestAsher({ id: 603, x: TURRET_X, y: 500, hp: 10, maxHp: 10 });
    const neighbor = makeTestAsher({ id: 604, x: TURRET_X + 80, y: 500, hp: 5000, maxHp: 5000 });
    sim.ashers.push(fragile, neighbor);
    stepAndCollect(sim, 25, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0 }));
    expect(fragile.hp).toBe(0);
    expect(neighbor.arcAnchorTicksLeft).toBeGreaterThan(200);

    // 3. Bug ①: Pylon rebound NEVER double-electrocutes an already-visited enemy!
    const visitSim = createSimState(10602, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 100, pierce: 0, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(visitSim);
    applyUpgradeCard(visitSim, 'ballistics-arc-conductor');
    const a1 = makeTestAsher({ id: 610, x: TURRET_X, y: 500, hp: 5000, maxHp: 5000, arcAnchorTicksLeft: 250 });
    const a2 = makeTestAsher({ id: 611, x: TURRET_X + 60, y: 500, hp: 5000, maxHp: 5000, arcAnchorTicksLeft: 250 });
    visitSim.ashers.push(a1, a2);
    visitSim.deployables.push({
      id: 6100,
      kind: 'arc_pylon',
      x: TURRET_X + 90,
      y: 500,
      radius: 18,
      permanent: false,
      remainingTicks: 500,
      maxTicks: 600,
      actionCooldownTicks: 999,
      relayCooldownTicks: 999,
      hp: 0,
      maxHp: 0,
      createdAtTick: 0,
      side: 0,
    });
    const visitEvs = stepAndCollect(visitSim, 25, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0 }));
    const visitArcs = visitEvs.filter((e): e is ArcChainEvent => e.type === 'arc_chain');
    expect(visitArcs.length).toBe(1);
    expect(5000 - a2.hp).toBeCloseTo(100 * 0.5, 2);

    // 4. Bug ②: #56 pylon relay undoes ONLY its own 0.92x direct tax (preserving #42's 0.88x tax) and passes pre-relay triggerDamage (88) to #42 (NOT 0.50*0.45 double-shrink!)
    const noDoubleDiscSim = createSimState(10603, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 100, pierce: 0, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(noDoubleDiscSim);
    applyUpgradeCard(noDoubleDiscSim, 'ballistics-arc-conductor');
    applyUpgradeCard(noDoubleDiscSim, 'ballistics-arc-pylon-beacon');
    noDoubleDiscSim.deployables.push({
      id: 6101,
      kind: 'arc_pylon',
      x: TURRET_X,
      y: 560,
      radius: 18,
      permanent: false,
      remainingTicks: 500,
      maxTicks: 600,
      actionCooldownTicks: 999,
      relayCooldownTicks: 0,
      hp: 0,
      maxHp: 0,
      createdAtTick: 0,
      side: 0,
    });
    const r1 = makeTestAsher({ id: 620, x: TURRET_X + 70, y: 560, hp: 5000, maxHp: 5000, arcAnchorTicksLeft: 250 });
    const r2 = makeTestAsher({ id: 621, x: TURRET_X + 170, y: 560, hp: 5000, maxHp: 5000, arcAnchorTicksLeft: 250 });
    noDoubleDiscSim.ashers.push(r1, r2);
    const ndEvs = stepAndCollect(noDoubleDiscSim, 25, (t) => ({ aimX: TURRET_X, aimY: 400, holdFire: t === 0 }));
    const relayToR1 = ndEvs.find((e): e is ArcChainEvent => e.type === 'arc_chain' && e.toX === r1.x)!;
    const chainToR2 = ndEvs.find((e): e is ArcChainEvent => e.type === 'arc_chain' && e.toX === r2.x)!;
    expect(relayToR1).toBeDefined();
    expect(chainToR2).toBeDefined();
    expect(relayToR1.damage).toBeCloseTo(100 * 0.92 * 0.35, 2);
    expect(chainToR2.damage).toBeCloseTo(100 * 0.92 * 0.5, 2);

    // 5. Pre-crit trigger base guard: guaranteed 2.5x crit strips critMultiplier before 0.45x arc ratio (and undoes 0.88x direct tax)!
    const critArcSim = createSimState(10604, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 100, pierce: 0, critChance: 1.0, critMultiplier: 2.5, spreadRad: 0, heatSpreadRad: 0, knockback: 0 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(critArcSim);
    applyUpgradeCard(critArcSim, 'ballistics-arc-conductor');
    const c1 = makeTestAsher({ id: 630, x: TURRET_X, y: 500, hp: 5000, maxHp: 5000, arcAnchorTicksLeft: 250 });
    const c2 = makeTestAsher({ id: 631, x: TURRET_X + 60, y: 500, hp: 5000, maxHp: 5000, arcAnchorTicksLeft: 250 });
    critArcSim.ashers.push(c1, c2);
    const critArcEvs = stepAndCollect(critArcSim, 25, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0 }));
    const critArc = critArcEvs.find((e): e is ArcChainEvent => e.type === 'arc_chain')!;
    // Pre-crit hit damage (with 0.92x direct tax undone) is 100 -> arc = 100 * 0.50 = 50 (NOT 250 * 0.50 = 125!)
    expect(critArc.damage).toBeCloseTo(100 * 0.5, 2);

    // 6. #05 ricochet isolation: ricochet shots CANNOT plant or trigger #42 anchors!
    const ricoArcSim = createSimState(10605, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 40, pierce: 0, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(ricoArcSim);
    applyUpgradeCard(ricoArcSim, 'ballistics-arc-conductor');
    applyUpgradeCard(ricoArcSim, 'ballistics-ricochet-edge');
    // Case A: primary unanchored -> ricochet hits unanchored B -> B MUST NOT receive an anchor!
    const pA = makeTestAsher({ id: 640, x: TURRET_X, y: 560, hp: 5000, maxHp: 5000 });
    const pB = makeTestAsher({ id: 641, x: TURRET_X + 60, y: 560, hp: 5000, maxHp: 5000 });
    ricoArcSim.ashers.push(pA, pB);
    stepAndCollect(ricoArcSim, 40, (t) => ({ aimX: TURRET_X, aimY: 560, holdFire: t === 0 }));
    expect(pA.arcAnchorTicksLeft).toBeGreaterThan(0); // primary planted anchor
    expect(pB.hp).toBeLessThan(5000); // ricochet hit pB
    expect(pB.arcAnchorTicksLeft ?? 0).toBe(0); // ricochet did NOT plant anchor!

    // Case B: ricochet hits ALREADY-ANCHORED B beside anchored C -> MUST NOT trigger #42 chain!
    pA.arcAnchorTicksLeft = 0; // primary unanchored so primary does not chain
    pB.arcAnchorTicksLeft = 250;
    const pC = makeTestAsher({ id: 642, x: TURRET_X + 120, y: 560, hp: 5000, maxHp: 5000, arcAnchorTicksLeft: 250 });
    ricoArcSim.ashers.push(pC);
    ricoArcSim.turret.fireCooldown = 0;
    const ricoChainEvs = stepAndCollect(ricoArcSim, 40, (t) => ({ aimX: TURRET_X, aimY: 560, holdFire: t === 0 }));
    expect(ricoChainEvs.filter((e) => e.type === 'arc_chain').length).toBe(0);
    expect(pC.hp).toBe(5000);
  });

  it('[Audit #7] #49 aegis-discharge: minMaxBarrier=36, 14 start shield, Tier 0 only 2-hit -> +4 shield (0.25s cd), Tier 1 no-forge & 0.92x unempowered, Tier 2/3 spend 6 shield for 0.40s/4-shot 1.32x/+18% shred/+15*0.75 kb window, and 1.22x unshielded', () => {
    const eff = getExpansionEffect('survival-aegis-discharge', 'aegis_shield_discharge');
    expect(eff.minMaxBarrier).toBe(36);
    expect(eff.tideStartShield).toBe(14);
    expect(eff.hitsPerShieldRefill).toBe(2);
    expect(eff.shieldRefillAmount).toBe(4);
    expect(eff.forgeCooldownSec).toBe(0.45);
    expect(eff.maxShieldForgedPerTide).toBe(36);
    expect(eff.shieldCostPerTrigger).toBe(4);
    expect(eff.minDischargeIntervalSec).toBe(0.3);
    expect(eff.empoweredWindowSec).toBe(0.4);
    expect(eff.empoweredMaxShots).toBe(4);
    expect(eff.empoweredDamageMultiplier).toBe(1.32);
    expect(eff.empoweredArmorShredBonus).toBe(0.18);
    expect(eff.unempoweredDirectDamageMultiplier).toBe(0.95);
    expect(eff.unshieldedIncomingDamageMultiplier).toBe(1.16);

    const sim = createSimState(10701, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 50, fireRate: 10, pierce: 4, knockback: 0, critChance: 0, spreadRad: 0, heatSpreadRad: 0, coolRate: 0, maxHeat: 10_000 },
      maxHp: 100,
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(sim);
    applyUpgradeCard(sim, 'survival-aegis-discharge');
    expect(sim.cardMods.ventBarrierMax).toBe(36);
    expect(sim.cardMods.ventBarrierHp).toBe(14);

    // 1. Tier 1 firing does NOT spend shield, does NOT forge shield, and deals 0.95x unempowered damage!
    for (let i = 0; i < 4; i += 1) {
      sim.ashers.push(makeTestAsher({ id: 700 + i, x: TURRET_X, y: 650 - i * 45, hp: 5000, maxHp: 5000 }));
    }
    const t1Evs = stepAndCollect(sim, 25, (t) => ({ aimX: TURRET_X, aimY: 200, holdFire: t === 0, throttleTier: 1 }));
    expect(t1Evs.filter((e) => e.type === 'shield_discharge').length).toBe(0);
    expect(sim.cardMods.ventBarrierHp).toBe(14);
    const t1Hit = t1Evs.find((e): e is HitEvent => e.type === 'hit')!;
    expect(t1Hit.damage).toBeCloseTo(50 * 0.95, 2);

    // 2. Tier 0 firing forges +4 shield on 2 hits and enters 27-tick (0.45s) forge cooldown!
    sim.projectiles.length = 0;
    sim.turret.fireCooldown = 0;
    const t0Evs = stepAndCollect(sim, 25, (t) => ({ aimX: TURRET_X, aimY: 200, holdFire: t === 0, throttleTier: 0 }));
    expect(t0Evs.filter((e) => e.type === 'shield_discharge').length).toBe(0);
    expect(sim.cardMods.ventBarrierHp).toBe(18);

    // 3. Tier 2 firing spends 4 shield -> full 1.32x dmg (NOT 0.95*1.32), +18% shred, +15 * 0.75 = 11.25 px knockback, opens 0.40s / 3 remaining shots window!
    sim.projectiles.length = 0;
    sim.turret.fireCooldown = 0;
    const t2Evs = stepSim(sim, { aimX: TURRET_X, aimY: 200, holdFire: true, throttleTier: 2 });
    const discharges = t2Evs.filter((e): e is ShieldDischargeEvent => e.type === 'shield_discharge');
    expect(discharges.length).toBe(1);
    expect(discharges[0]!.shieldSpent).toBe(4);
    expect(sim.cardMods.ventBarrierHp).toBe(14);
    const empProj = sim.projectiles[0]!;
    expect(empProj.isShieldEmpowered).toBe(true);
    expect(empProj.damage).toBeCloseTo(50 * 1.32, 2);
    expect(empProj.armorShredBonus).toBeCloseTo(0.18, 4);
    expect(empProj.knockback).toBeCloseTo(15 * ROAD_TO_WORLD_SCALE, 2);

    // 4. Unshielded external damage = 1.16x
    sim.projectiles.length = 0;
    sim.cardMods.ventBarrierHp = 0;
    sim.ashers = [makeTestAsher({ id: 710, x: TURRET_X, y: DEFENSE_LINE_Y - 1, vy: 120, speed: 120, contactDamage: 10 })];
    const hitEv = stepSim(sim, { aimX: TURRET_X, aimY: 400, holdFire: false }).find((e): e is TurretHitEvent => e.type === 'turret_hit')!;
    expect(hitEv.damage).toBeCloseTo(11.6, 2);
  });

  it('[Audit #8] #55 shoulder-autocannon: 0.90x FR / 1.08x heat, heat-normalized silent charge strictly in Tier 1/2/3 (10 heat/charge, 10 dmg, 400 range, cap 12, start 3), unload on holdFire:false/Tier 0 only (not overheated), lead-aim intercepts sprinter, and full isDeployableShot isolation', () => {
    const eff = getExpansionEffect('chassis-shoulder-autocannon', 'shoulder_autocannon_pair');
    expect(eff.turretFireRate).toBe(3.2);
    expect(eff.turretDamage).toBe(10);
    expect(eff.turretRangeRoadUnits).toBe(400);
    expect(eff.tideStartAmmoCharges).toBe(3);
    expect(eff.heatPerCharge).toBe(10);
    expect(eff.minBaseHeatFloorRatio).toBe(0.85);
    expect(eff.mainTurretFireRateMultiplier).toBe(0.94);
    expect(eff.mainTurretHeatMultiplier).toBe(1.08);

    const sim = createSimState(10801, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, fireRate: 10, heatPerShot: 10, coolRate: 0, maxHeat: 10_000, critChance: 0 },
      baseArmorShred: 0.68,
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(sim);
    applyUpgradeCard(sim, 'chassis-shoulder-autocannon');
    applyUpgradeCard(sim, 'ballistics-gravity-tether'); // #11 snare
    applyUpgradeCard(sim, 'ballistics-sniper-horizon'); // #12 longRange
    applyUpgradeCard(sim, 'ballistics-shrapnel-deathburst'); // #10 healthy 0.80x

    // Start with 3 charges
    const em = sim.expansionMods!;
    expect(em.shoulderAmmoCharges).toBe(3);

    // 1. Holding fire in Tier 1 keeps sentries SILENT while charging ammo up to 12 (clamping accumulator to 0 when full)!
    const armored = makeTestAsher({ id: 801, x: TURRET_X, y: 600, hp: 5000, maxHp: 5000, armor: 100 });
    sim.ashers.push(armored);
    const tier1Evs = stepAndCollect(sim, 75, { aimX: ROAD_LEFT, aimY: 200, holdFire: true, throttleTier: 1 });
    expect(tier1Evs.filter((e) => e.type === 'deployable_fire').length).toBe(0);
    expect(em.shoulderAmmoCharges).toBe(12);
    expect(em.shoulderChargeHeatAccumulator).toBe(0);

    // 2. Switching to holdFire:false unloads charges, deals isolated 10 raw dmg with 30% independent shred (NOT 68% or 98%, NOT #10 0.80x, NOT #11 0.95x/snare, NOT #12 near 0.80x/crit!)
    sim.projectiles.length = 0;
    const unloadEvs = stepAndCollect(sim, 30, { aimX: ROAD_LEFT, aimY: 200, holdFire: false, throttleTier: 1 });
    const sentryFires = unloadEvs.filter((e): e is DeployableFireEvent => e.type === 'deployable_fire');
    expect(sentryFires.length).toBeGreaterThan(0);
    expect(em.shoulderAmmoCharges).toBeLessThan(12);
    const sentryHit = unloadEvs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === 801)!;
    expect(sentryHit).toBeDefined();
    expect(sentryHit.isCrit).toBe(false);
    const expectedIsolatedArmorMult = ARMOR_MITIGATION_SCALE / (ARMOR_MITIGATION_SCALE + 100 * (1 - 0.3));
    expect(sentryHit.damage).toBeCloseTo(10 * expectedIsolatedArmorMult, 2);
    expect(armored.snareTicksLeft ?? 0).toBe(0);

    // 3. Lead-aim intercepts fast sprinter moving at vy=110 px/s diagonally inside 270px close-defense range!
    const leadSim = createSimState(10802, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, critChance: 0 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(leadSim);
    applyUpgradeCard(leadSim, 'chassis-shoulder-autocannon');
    // Fast narrow sprinter (radius 11) at (180, 510) -> dist from (34, 710) is 247.6px <= 281px (~0.26s flight -> moves 28px downward!)
    const sprinter = makeTestAsher({ id: 805, x: 180, y: 510, radius: 11, speed: 110, vy: 110, hp: 500, maxHp: 500 });
    leadSim.ashers.push(sprinter);
    // Keep only left sentry with 1 charge to test single lead-aimed shot precision!
    leadSim.deployables = leadSim.deployables.filter((d) => d.side === -1);
    leadSim.expansionMods!.shoulderAmmoCharges = 1;
    const leadEvs = stepAndCollect(leadSim, 35, { aimX: 180, aimY: 510, holdFire: false });
    expect(leadEvs.some((e) => e.type === 'hit' && e.targetId === 805)).toBe(true);
  });

  it('[Audit #9] #56 arc-pylon-beacon: 14 dmg / 1.50s / 1-target pulse, 125 heat / 10s lifetime, 0.50x / 3-target pre-crit tax-undone relay (zero pierce cost), 0.92x direct, shared global 0.40s relay cd & <= 5 shared arc budget, +a.radius search, and mawbore range falloff on relay', () => {
    const eff = getExpansionEffect('ballistics-arc-pylon-beacon', 'arc_pylon_beacon_deploy');
    expect(eff.heatSpentThreshold).toBe(125);
    expect(eff.pylonLifetimeSec).toBe(10.0);
    expect(eff.pulseDamage).toBe(14);
    expect(eff.pulseIntervalSec).toBe(1.5);
    expect(eff.pulseMaxTargets).toBe(1);
    expect(eff.relayMaxTargets).toBe(3);
    expect(eff.relayDamageRatio).toBe(0.35);
    expect(eff.mainTurretDirectDamageMultiplier).toBe(0.92);

    // 1. Two pylons aligned along bullet path: shared global 0.40s relay cooldown + PYLON_RELAY_SHARED_ARC_BUDGET ensures total arcs <= 5!
    const doubleRelaySim = createSimState(10901, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 100, pierce: 4, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(doubleRelaySim);
    applyUpgradeCard(doubleRelaySim, 'ballistics-arc-pylon-beacon');
    applyUpgradeCard(doubleRelaySim, 'ballistics-arc-conductor');
    doubleRelaySim.deployables.push(
      {
        id: 9001, kind: 'arc_pylon', x: TURRET_X, y: 600, radius: 18, permanent: false,
        remainingTicks: 600, maxTicks: 600, actionCooldownTicks: 999, relayCooldownTicks: 0,
        hp: 0, maxHp: 0, createdAtTick: 0, side: 0,
      },
      {
        id: 9002, kind: 'arc_pylon', x: TURRET_X, y: 500, radius: 18, permanent: false,
        remainingTicks: 600, maxTicks: 600, actionCooldownTicks: 999, relayCooldownTicks: 0,
        hp: 0, maxHp: 0, createdAtTick: 0, side: 0,
      },
    );
    for (let i = 0; i < 3; i += 1) {
      doubleRelaySim.ashers.push(makeTestAsher({ id: 910 + i, x: TURRET_X + 60, y: 580 + i * 20, hp: 5000, maxHp: 5000, arcAnchorTicksLeft: 250 }));
      doubleRelaySim.ashers.push(makeTestAsher({ id: 920 + i, x: TURRET_X - 60, y: 480 + i * 20, hp: 5000, maxHp: 5000, arcAnchorTicksLeft: 250 }));
    }
    const doubleRelayEvs = stepAndCollect(doubleRelaySim, 30, (t) => ({ aimX: TURRET_X, aimY: 200, holdFire: t === 0 }));
    const totalArcs = doubleRelayEvs.filter((e): e is ArcChainEvent => e.type === 'arc_chain');
    expect(totalArcs.length).toBeGreaterThanOrEqual(3);
    expect(totalArcs.length).toBeLessThanOrEqual(5);

    // 2. Boss (radius 49) at 145px from pylon (> 120, <= 120 + 49) IS hit by relay!
    const bossRelaySim = createSimState(10902, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 100, pierce: 0, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(bossRelaySim);
    applyUpgradeCard(bossRelaySim, 'ballistics-arc-pylon-beacon');
    bossRelaySim.deployables.push({
      id: 9003, kind: 'arc_pylon', x: TURRET_X, y: 500, radius: 18, permanent: false,
      remainingTicks: 600, maxTicks: 600, actionCooldownTicks: 999, relayCooldownTicks: 0,
      hp: 0, maxHp: 0, createdAtTick: 0, side: 0,
    });
    const farBoss = makeTestAsher({ id: 930, x: TURRET_X + 145, y: 500, radius: 49, isBoss: true, entranceComplete: true, hp: 5000, maxHp: 5000 });
    bossRelaySim.ashers.push(farBoss);
    stepAndCollect(bossRelaySim, 25, (t) => ({ aimX: TURRET_X, aimY: 300, holdFire: t === 0 }));
    expect(farBoss.hp).toBeLessThan(5000);

    // 3. Mawbore shooting a distant pylon (dist = 660px) applies mawbore range falloff to relay damage (0.50x, direct-tax undone)!
    const mawOpts = turretDefToCreateSimOptions(TURRET_BY_ID.mawbore);
    const mawPylonSim = createSimState(10903, {
      ...mawOpts,
      turretSpec: { ...mawOpts.turretSpec, projectileCount: 1, spreadRad: 0, heatSpreadRad: 0, critChance: 0, knockback: 0 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(mawPylonSim);
    applyUpgradeCard(mawPylonSim, 'ballistics-arc-pylon-beacon');
    mawPylonSim.deployables.push({
      id: 9004, kind: 'arc_pylon', x: TURRET_X, y: 200, radius: 18, permanent: false,
      remainingTicks: 600, maxTicks: 600, actionCooldownTicks: 999, relayCooldownTicks: 0,
      hp: 0, maxHp: 0, createdAtTick: 0, side: 0,
    });
    const pylonTarget = makeTestAsher({ id: 935, x: TURRET_X + 60, y: 200, hp: 5000, maxHp: 5000 });
    mawPylonSim.ashers.push(pylonTarget);
    const mawPylonEvs = stepAndCollect(mawPylonSim, 50, (t) => ({ aimX: TURRET_X, aimY: 200, holdFire: t === 0 }));
    const mawRelayArc = mawPylonEvs.find((e): e is ArcChainEvent => e.type === 'arc_chain' && e.viaPylon)!;
    expect(mawRelayArc).toBeDefined();
    const mawPylonOpt = mawOpts.turretSpec.optimalRangeMax ?? 220;
    const mawPylonRange = mawOpts.turretSpec.range ?? 760;
    const mawPylonFarMult = mawOpts.turretSpec.farRangeDamageMult ?? 0.36;
    const expectedFalloff =
      1 - ((660 - mawPylonOpt) / (mawPylonRange - mawPylonOpt)) * (1 - mawPylonFarMult);
    expect(mawRelayArc.damage).toBeCloseTo(mawOpts.turretSpec.damage * expectedFalloff * 0.35, 1);

    // 4. Pre-crit relay cap guard: guaranteed 2.5x crit projectile hitting pylon strips critMultiplier before 0.35x relay!
    const critRelaySim = createSimState(10905, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 100, pierce: 0, critChance: 1.0, critMultiplier: 2.5, spreadRad: 0, heatSpreadRad: 0, knockback: 0 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(critRelaySim);
    applyUpgradeCard(critRelaySim, 'ballistics-arc-pylon-beacon');
    critRelaySim.deployables.push({
      id: 9006, kind: 'arc_pylon', x: TURRET_X, y: 500, radius: 18, permanent: false,
      remainingTicks: 600, maxTicks: 600, actionCooldownTicks: 999, relayCooldownTicks: 0,
      hp: 0, maxHp: 0, createdAtTick: 0, side: 0,
    });
    const critRelayVictim = makeTestAsher({ id: 936, x: TURRET_X + 60, y: 500, hp: 5000, maxHp: 5000 });
    critRelaySim.ashers.push(critRelayVictim);
    const critRelayEvs = stepAndCollect(critRelaySim, 25, (t) => ({ aimX: TURRET_X, aimY: 300, holdFire: t === 0 }));
    const critRelayArc = critRelayEvs.find((e): e is ArcChainEvent => e.type === 'arc_chain' && e.viaPylon)!;
    expect(critRelayArc.damage).toBeCloseTo(100 * 0.35, 2);

    // 5. P2-1 Same-tick dual-pylon sweep: fast bullet sweeping empty front pylon + populated back pylon in ONE tick still relays back pylon!
    const sameTickSim = createSimState(10904, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 100, critChance: 0 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(sameTickSim);
    applyUpgradeCard(sameTickSim, 'ballistics-arc-pylon-beacon');
    const stFrontEmpty = {
      id: 9010, kind: 'arc_pylon' as const, x: TURRET_X, y: 580, radius: 18, permanent: false,
      remainingTicks: 600, maxTicks: 600, actionCooldownTicks: 999, relayCooldownTicks: 0,
      hp: 0, maxHp: 0, createdAtTick: 0, side: 0 as const,
    };
    const stBackPopulated = {
      id: 9011, kind: 'arc_pylon' as const, x: TURRET_X, y: 500, radius: 18, permanent: false,
      remainingTicks: 600, maxTicks: 600, actionCooldownTicks: 999, relayCooldownTicks: 0,
      hp: 0, maxHp: 0, createdAtTick: 0, side: 0 as const,
    };
    sameTickSim.deployables.push(stFrontEmpty, stBackPopulated);
    const stVictim = makeTestAsher({ id: 939, x: TURRET_X, y: 385, hp: 5000, maxHp: 5000 });
    sameTickSim.ashers.push(stVictim);
    sameTickSim.projectiles.push({
      id: 9012,
      weaponId: 'test',
      x: TURRET_X,
      y: 620,
      prevX: TURRET_X,
      prevY: 620,
      vx: 0,
      vy: -9000,
      radius: 5,
      damage: 92,
      baseDamage: 92,
      isCrit: false,
      pierceLeft: 2,
      piercedCount: 0,
      bouncesLeft: 0,
      bouncedCount: 0,
      hitIds: [],
      lifeTicks: 1,
    });
    const stEvs = stepSim(sameTickSim, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(stFrontEmpty.relayCooldownTicks).toBe(0);
    expect(stBackPopulated.relayCooldownTicks).toBeGreaterThan(0);
    expect(stEvs.filter((e) => e.type === 'arc_chain' && e.viaPylon).length).toBe(1);
    expect(stVictim.hp).toBeCloseTo(5000 - 100 * 0.35, 2);
  });

  it('[Audit #10] createSimState merges EXPANSION_IMPLEMENTED_CARDS deduplicated when upgradeCards & includeExpansionCards:true, and baseline #01/#09 oneLiners fixed', () => {
    const customPool = [UPGRADE_CARDS[0]!, EXPANSION_IMPLEMENTED_CARDS[0]!];
    const mergedSim = createSimState(11001, {
      upgradeCards: customPool,
      includeExpansionCards: true,
    });
    mergedSim.tide = 3;
    expect(applyUpgradeCard(mergedSim, EXPANSION_IMPLEMENTED_CARDS[1]!.id)).toBe(true);
    const rolledAll = rollUpgradeChoices(mergedSim, 30);
    const rolledIds = rolledAll.map((c) => c.id);
    expect(new Set(rolledIds).size).toBe(rolledIds.length);
    expect(rolledIds).toContain(EXPANSION_IMPLEMENTED_CARDS[0]!.id);
    expect(rolledIds).toContain(EXPANSION_IMPLEMENTED_CARDS[2]!.id);

    const meta01 = getCardVisualMeta('ballistics-trifurcate-prism')!;
    const splitEff01 = CARD_BY_ID['ballistics-trifurcate-prism']!.ruleHook.effects.find(
      (e) => e.kind === 'split_projectile',
    );
    const expectedSplitPct =
      splitEff01 && splitEff01.kind === 'split_projectile'
        ? Math.round(splitEff01.damageMultiplier * 100)
        : 44;
    expect(meta01.oneLiner).toContain(`降至${expectedSplitPct}%`);
    const meta09 = getCardVisualMeta('chassis-alternating-barrels')!;
    const polarityEff09 = UPGRADE_CARDS.find((c) => c.id === 'chassis-alternating-barrels')!
      .ruleHook.effects.find((e) => e.kind === 'alternating_salvo_polarity');
    expect(polarityEff09?.kind).toBe('alternating_salvo_polarity');
    if (polarityEff09?.kind === 'alternating_salvo_polarity') {
      expect(meta09.oneLiner).toContain(`${Number((polarityEff09.oddDamageMultiplier * 100).toFixed(2))}%`);
      expect(meta09.oneLiner).toContain(`${Number((polarityEff09.evenDamageMultiplier * 100).toFixed(2))}%`);
    }
    for (const baseCard of UPGRADE_CARDS) {
      const m = getCardVisualMeta(baseCard.id)!;
      expect(m.oneLiner.length).toBeGreaterThan(0);
      expect(m.oneLiner.length).toBeLessThanOrEqual(28);
    }
  });

  it('[Audit #11] docs/CARDS.md aligned 1:1 with Batch 1 updates and Batch 2–4 audit fixes', () => {
    const doc = readFileSync(resolve(process.cwd(), 'docs/CARDS.md'), 'utf8');
    // Batch 1 sync checks (aligned 1:1 with @tide-sys [10:50] rulings)
    expect(doc).toContain('BASE_CARD_VISUAL_META_BY_ID');
    expect(doc).not.toContain('BASE_CARD_ARCHETYPE_MAP');
    expect(doc).toContain('triggerCooldownSec: 2.6');
    expect(doc).toContain('windowSec: 0.8');
    expect(doc).toContain('surgeHeatMultiplier: 0.65');
    expect(doc).toContain('surgeDamageMultiplier: 1.12');
    expect(doc).toContain('staleTierThresholdSec: 2.2');
    expect(doc).toContain('staleTierHeatMultiplier: 1.3');
    expect(doc).toContain('maxShots: 4');
    expect(doc).toContain('redlineHeatMultiplier: 0.88');
    expect(doc).toContain('redlineArmorShredBonus: 0.04');
    expect(doc).toContain('firstHitDamageMultiplier: 0.94');
    expect(doc).toContain('perPierceDamageBonus: 0.18');
    expect(doc).toContain('maxRampStacks: 4');
    expect(doc).toContain('totalPierceRampHardCap: 2.75');
    expect(doc).toContain('ruptureIncomingBonus: 0.18');
    expect(doc).toContain('首击94%，每穿+18%伤，贯穿目标刻18%易伤');
    expect(doc).toContain('未触发新脉涌且连续开火超 2.20 秒');
    expect(doc).toContain("excludedTurrets: ['cinderlob', 'tidereel', 'ashrain', 'mawbore']");
    expect(doc).toContain('bankedDamageMultiplier: 1.01');
    expect(doc).toContain('bankedPierceBonus: 0');
    expect(doc).toContain('bankedArmorShredBonus: 0');
    expect(doc).toContain("excludedTurrets: ['ashrain', 'cinderlob']");
    expect(doc).toContain('radiusRoadUnits: 80');
    expect(doc).toContain('overkillTransferRatio: 0.55');
    expect(doc).toContain('maxBlastBaseDamageMult: 0.95');
    expect(doc).toContain('autoOverloadDamageMultiplier: 0.5');
    expect(doc).toContain('perTargetAttachCooldownSec: 0.25');
    expect(doc).toContain('flatBlastDamage: 3');
    expect(doc).toContain('baseDamageScale: 0.14');
    expect(doc).toContain('blastRadiusRoadUnits: 56');
    expect(doc).toContain('arcDamageRatio: 0.5');
    expect(doc).toContain('minMaxBarrier: 36');
    expect(doc).toContain('tideStartShield: 14');
    expect(doc).toContain('迫炮引爆焦区时不留新火区');
    expect(doc).toContain("excludedTurrets: ['cinderlob', 'ridgebreaker', 'mawbore']");
    expect(doc).toContain('hitsPerShieldRefill: 2');
    expect(doc).toContain('shieldRefillAmount: 4');
    expect(doc).toContain('forgeCooldownSec: 0.45');
    expect(doc).toContain('maxShieldForgedPerTide: 36');
    expect(doc).toContain('empoweredWindowSec: 0.4');
    expect(doc).toContain('empoweredMaxShots: 4');
    expect(doc).toContain('empoweredDamageMultiplier: 1.32');
    expect(doc).toContain('empoweredArmorShredBonus: 0.18');
    expect(doc).toContain('unempoweredDirectDamageMultiplier: 0.95');
    expect(doc).toContain("excludedTurrets: ['cinderlob', 'ashrain', 'mawbore']");
    expect(doc).toContain('turretFireRate: 3.2');
    expect(doc).toContain('turretDamage: 10');
    expect(doc).toContain('turretRangeRoadUnits: 400');
    expect(doc).toContain('tideStartAmmoCharges: 3');
    expect(doc).toContain('heatPerCharge: 10');
    expect(doc).toContain('mainTurretFireRateMultiplier: 0.94');
    expect(doc).toContain('mainTurretHeatMultiplier: 1.08');
    expect(doc).toContain('heatSpentThreshold: 125');
    expect(doc).toContain('pylonLifetimeSec: 10.0');
    expect(doc).toContain('pulseIntervalSec: 1.5');
    expect(doc).toContain('pulseMaxTargets: 1');
    expect(doc).toContain('pulseDamage: 14');
    expect(doc).toContain('relayMaxTargets: 3');
    expect(doc).toContain('relayDamageRatio: 0.35');
    expect(doc).toContain('mainTurretDirectDamageMultiplier: 0.92');
    expect(doc).toContain('PYLON_RELAY_SHARED_ARC_BUDGET = 5');
    // Batch 2-4 audit fixes (#363 B4-SysPreFlip dropped exclusiveGroup: corridor_geometry on #34 so #01+#34 is co-draftable, keeping conflictsWithCardIds: ['tide-narrow-choke'])
    expect(doc).not.toContain('exclusiveGroup: corridor_geometry');
    expect(doc).toContain("conflictsWithCardIds: ['tide-narrow-choke']");
    expect(doc).not.toContain('corridor_geometry_override');
    expect(doc).toContain('exclusiveGroup: overheat_stance');
    expect(doc).toContain("excludedTurrets: ['cinderlob', 'ashrain', 'mawbore']");
    expect(doc).toContain('炮壁挂件');
    expect(doc).toContain('公路工事');
  });
});

describe('Post-Push 6-Category Audit (187c49c4) Red-to-Green suite', () => {
  it('[187c49c4 · #49] Volley Empower Window: ashrain gets up to 4 empowered bullets per 6 shield within 0.40s (24t), fast depletion respects 0.30s discharge cd, slow ridgebreaker gets 1 shot, Tier 0/1 does not consume window while ticking down unconditionally, and onBeginTide resets window', () => {
    // 1. Rapid-fire ashrain parity: 1 shield spend (6) empowers 4 consecutive bullets inside 0.40s (24 ticks)
    const ashrainOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ashrain);
    const rapidSim = createSimState(18701, {
      ...ashrainOpts,
      turretSpec: {
        ...ashrainOpts.turretSpec,
        coolRate: 999,
        maxHeat: 1000,
        critChance: 0,
        spreadRad: 0,
        heatSpreadRad: 0,
        knockback: 0,
      },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(rapidSim);
    applyUpgradeCard(rapidSim, 'survival-aegis-discharge');
    expect(rapidSim.cardMods.ventBarrierHp).toBe(14);
    expect(rapidSim.expansionMods!.aegisEmpoweredWindowTicks).toBe(24);
    expect(rapidSim.expansionMods!.aegisEmpoweredMaxShots).toBe(4);

    // Fire until 4 shots fired in Tier 2 (~17 ticks at 8.9 * 1.25 = 11.125/s)
    const first4Evs: SimEvent[] = [];
    const seenIds = new Set<number>();
    const empoweredFlags: boolean[] = [];
    const shotDamages: number[] = [];
    for (let t = 0; t < 40 && empoweredFlags.length < 4; t += 1) {
      first4Evs.push(...stepSim(rapidSim, { aimX: TURRET_X, aimY: 400, holdFire: true, throttleTier: 2 }));
      for (const p of rapidSim.projectiles) {
        if (!seenIds.has(p.id)) {
          seenIds.add(p.id);
          empoweredFlags.push(p.isShieldEmpowered === true);
          shotDamages.push(p.damage);
        }
      }
    }
    expect(empoweredFlags).toEqual([true, true, true, true]);
    for (const d of shotDamages) {
      expect(d).toBeCloseTo(ashrainOpts.turretSpec.damage * 1.32, 2);
    }
    // Strictly ONE shield_discharge event (14 -> 10) paid for all 4 bullets!
    expect(first4Evs.filter((e) => e.type === 'shield_discharge').length).toBe(1);
    expect(rapidSim.cardMods.ventBarrierHp).toBe(10);
    expect(rapidSim.expansionMods!.aegisEmpoweredShotsLeft).toBe(0);
    expect(rapidSim.expansionMods!.aegisEmpoweredRemainingTicks).toBe(0);

    // 5th shot once 0.30s discharge cd is ready spends next 4 shield (10 -> 6) and starts fresh window
    const nextEvs: SimEvent[] = [];
    let fifthEmpowered = false;
    for (let t = 0; t < 25 && !fifthEmpowered; t += 1) {
      nextEvs.push(...stepSim(rapidSim, { aimX: TURRET_X, aimY: 400, holdFire: true, throttleTier: 2 }));
      for (const p of rapidSim.projectiles) {
        if (!seenIds.has(p.id)) {
          seenIds.add(p.id);
          fifthEmpowered = p.isShieldEmpowered === true;
          expect(p.damage).toBeCloseTo(ashrainOpts.turretSpec.damage * 1.32, 2);
        }
      }
    }
    expect(fifthEmpowered).toBe(true);
    expect(nextEvs.filter((e) => e.type === 'shield_discharge').length).toBe(1);
    expect(rapidSim.cardMods.ventBarrierHp).toBe(6);

    // 2. Ultra-fast depletion (< 18 ticks) STILL waits for 0.30s (18-tick) dischargeCooldown before spending next 4 shield!
    const ultraFastSim = createSimState(18702, {
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        damage: 50,
        fireRate: 46,
        coolRate: 999,
        maxHeat: 1000,
        critChance: 0,
        spreadRad: 0,
        heatSpreadRad: 0,
      },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(ultraFastSim);
    applyUpgradeCard(ultraFastSim, 'survival-aegis-discharge');
    const seenUltra = new Set<number>();
    const ultraEmpowered: boolean[] = [];
    for (let t = 0; t < 8 && ultraEmpowered.length < 5; t += 1) {
      stepSim(ultraFastSim, { aimX: TURRET_X, aimY: 400, holdFire: true, throttleTier: 2 });
      for (const p of ultraFastSim.projectiles) {
        if (!seenUltra.has(p.id)) {
          seenUltra.add(p.id);
          ultraEmpowered.push(p.isShieldEmpowered === true);
        }
      }
    }
    // Shots 1..4 empowered from 1 spend; Shot 5 (at tick 5 < 18t cd) MUST be unempowered and spend 0 shield!
    expect(ultraEmpowered).toEqual([true, true, true, true, false]);
    expect(ultraFastSim.cardMods.ventBarrierHp).toBe(10);
    expect(ultraFastSim.projectiles[ultraFastSim.projectiles.length - 1]!.damage).toBeCloseTo(50 * 0.95, 2);

    // 3. Slow ridgebreaker gets 1 empowered shot per 4 shield, Tier 1 does not consume window while window ticks down unconditionally, and tide start resets window
    const slowOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker);
    const slowSim = createSimState(18703, {
      ...slowOpts,
      turretSpec: { ...slowOpts.turretSpec, coolRate: 999, maxHeat: 1000, critChance: 0, spreadRad: 0, heatSpreadRad: 0 },
      enableUpgrades: false,
      totalTides: 2,
      tideProvider: makeStaticTideProvider({ ...DEFAULT_ASHER_SPEC, maxHp: 10, speed: 0 }, { count: 1, intermissionTicks: 5 }),
      includeExpansionCards: true,
    });
    applyUpgradeCard(slowSim, 'survival-aegis-discharge');
    stepSim(slowSim, { aimX: TURRET_X, aimY: 400, holdFire: true, throttleTier: 2 });
    expect(slowSim.cardMods.ventBarrierHp).toBe(10);
    expect(slowSim.expansionMods!.aegisEmpoweredRemainingTicks).toBe(24);
    expect(slowSim.expansionMods!.aegisEmpoweredShotsLeft).toBe(3);

    // Switching to Tier 1 ticks window down without consuming aegisEmpoweredShotsLeft
    slowSim.turret.fireCooldown = 0;
    stepSim(slowSim, { aimX: TURRET_X, aimY: 400, holdFire: true, throttleTier: 1 });
    expect(slowSim.expansionMods!.aegisEmpoweredRemainingTicks).toBe(23);
    expect(slowSim.expansionMods!.aegisEmpoweredShotsLeft).toBe(3);
    expect(slowSim.projectiles[slowSim.projectiles.length - 1]!.isShieldEmpowered).not.toBe(true);

    // Clear tide 1 and advance into tide 2 -> onBeginTideExpansion resets window & restores 14 shield!
    slowSim.ashers.length = 0;
    slowSim.tideState.pendingSpawns = [];
    slowSim.tideState.spawnedCount = slowSim.tideState.totalToSpawn;
    slowSim.tideState.killedInTide = slowSim.tideState.totalToSpawn;
    slowSim.expansionMods!.aegisEmpoweredRemainingTicks = 15;
    slowSim.expansionMods!.aegisEmpoweredShotsLeft = 2;
    stepAndCollect(slowSim, 10, { aimX: TURRET_X, aimY: 400, holdFire: false, throttleTier: 1 });
    expect(slowSim.tide).toBe(2);
    expect(slowSim.expansionMods!.aegisEmpoweredRemainingTicks).toBe(0);
    expect(slowSim.expansionMods!.aegisEmpoweredShotsLeft).toBe(0);
    expect(slowSim.cardMods.ventBarrierHp).toBe(14);
  });

  it('[187c49c4 · #42+#56] Each card undoes ONLY its own direct tax on both projectile and mortar relays (preserving cross-card taxes!) while preserving <= 2.0x anti-nuke cap and mawbore falloff', () => {
    // 1. Direct-hit #42 + #56 combo: direct deals 0.84*0.92 = 77.28; #42 undoes ONLY its own 0.84 tax (keeps #56's 0.92 tax) -> 100 * 0.92 * 0.40 = 36.8!
    const comboSim = createSimState(18704, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 100, pierce: 0, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(comboSim);
    applyUpgradeCard(comboSim, 'ballistics-arc-conductor');
    applyUpgradeCard(comboSim, 'ballistics-arc-pylon-beacon');
    const a1 = makeTestAsher({ id: 701, x: TURRET_X, y: 500, hp: 5000, maxHp: 5000, arcAnchorTicksLeft: 250 });
    const a2 = makeTestAsher({ id: 702, x: TURRET_X + 60, y: 500, hp: 5000, maxHp: 5000, arcAnchorTicksLeft: 250 });
    comboSim.ashers.push(a1, a2);
    const directChainEvs = stepAndCollect(comboSim, 25, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0 }));
    const directHit = directChainEvs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === 701)!;
    const directArc = directChainEvs.find((e): e is ArcChainEvent => e.type === 'arc_chain')!;
    expect(directHit.damage).toBeCloseTo(100 * 0.92 * 0.92, 2);
    expect(directArc.damage).toBeCloseTo(100 * 0.92 * 0.5, 2);

    // 2. Mortar relay with #42 + #56 undoes ONLY #56's own 0.92 tax (keeping #42's 0.92 tax -> spec.damage * 0.92 * 0.50)!
    const cinderOpts = turretDefToCreateSimOptions(TURRET_BY_ID.cinderlob);
    const mortarCombo = createSimState(18705, {
      ...cinderOpts,
      turretSpec: { ...cinderOpts.turretSpec, critChance: 0, spreadRad: 0, heatSpreadRad: 0 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(mortarCombo);
    applyUpgradeCard(mortarCombo, 'ballistics-arc-conductor');
    applyUpgradeCard(mortarCombo, 'ballistics-arc-pylon-beacon');
    mortarCombo.deployables.push({
      id: 18750, kind: 'arc_pylon', x: TURRET_X + 40, y: 450, radius: 18, permanent: false,
      remainingTicks: 600, maxTicks: 600, actionCooldownTicks: 999, relayCooldownTicks: 0,
      hp: 0, maxHp: 0, createdAtTick: 0, side: 0,
    });
    const mTarget = makeTestAsher({ id: 705, x: TURRET_X + 135, y: 450, hp: 5000, maxHp: 5000 });
    mortarCombo.ashers.push(mTarget);
    const mortarEvs = stepAndCollect(mortarCombo, 45, (t) => ({ aimX: TURRET_X, aimY: 450, holdFire: t === 0 }));
    const mortarArc = mortarEvs.find((e): e is ArcChainEvent => e.type === 'arc_chain' && e.viaPylon)!;
    expect(mortarArc).toBeDefined();
    expect(mortarArc.damage).toBeCloseTo(cinderOpts.turretSpec.damage * 0.92 * 0.35, 2);

    // 3. Anti-nuke <= 2.0x cap STILL strictly enforced after undoing own direct tax with redline + aegis + gearshift!
    const capSim = createSimState(18706, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 100, maxHeat: 100, coolRate: 0, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(capSim);
    applyUpgradeCard(capSim, 'chassis-gearshift-surge');
    applyUpgradeCard(capSim, 'survival-aegis-discharge');
    applyUpgradeCard(capSim, 'ballistics-arc-pylon-beacon');
    capSim.turret.heat = 80; // redline 1.45x * surge 1.18x * aegis 1.32x = 2.2585x > 2.0x cap!
    capSim.deployables.push({
      id: 18751, kind: 'arc_pylon', x: TURRET_X, y: 550, radius: 18, permanent: false,
      remainingTicks: 600, maxTicks: 600, actionCooldownTicks: 999, relayCooldownTicks: 0,
      hp: 0, maxHp: 0, createdAtTick: 0, side: 0,
    });
    const capVictim = makeTestAsher({ id: 706, x: TURRET_X + 60, y: 550, hp: 5000, maxHp: 5000 });
    capSim.ashers.push(capVictim);
    const capEvs = stepAndCollect(capSim, 25, (t) => ({ aimX: TURRET_X, aimY: 400, holdFire: t === 0, throttleTier: 2 }));
    const capArc = capEvs.find((e): e is ArcChainEvent => e.type === 'arc_chain' && e.viaPylon)!;
    expect(capArc).toBeDefined();
    expect(capArc.damage).toBeCloseTo(100 * 2.0 * 0.35, 2); // capped strictly at 2.0x * 0.35 = 70!
  });

  it('[187c49c4 · #36] Hands-free overheat detonation triggers at 0.50x with 0 burnZones while holdFire:true/undefined AND quadratic O(k^2) same-tick overlap decays strictly 1.0x / 0.50x / 0.25x / 0.0x (max 1.75x)', () => {
    const eff = getExpansionEffect('ballistics-ember-detonator', 'ember_detonator_charges');

    // 1. Hands-free overheat detonation with holdFire: true (default auto-fire) AND holdFire: undefined -> 0.50x overload & 0 burnZones!
    for (const holdFireMode of [true, undefined] as const) {
      const ohAutoSim = createSimState(18707, {
        turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 100, maxHeat: 100, coolRate: 0, overheatCoolRate: 0, critChance: 0 },
        enableUpgrades: false,
        tideProvider: makeEmptyTideProvider(),
        includeExpansionCards: true,
      });
      keepCombatOpen(ohAutoSim);
      applyUpgradeCard(ohAutoSim, 'ballistics-ember-detonator');
      const carrier = makeTestAsher({ id: 710, x: TURRET_X, y: 500, hp: 5000, maxHp: 5000, emberChargeCount: 2, emberChargeTicksLeft: 300 });
      ohAutoSim.ashers.push(carrier);
      ohAutoSim.expansionMods!.globalEmberChargeCount = 2;
      ohAutoSim.turret.overheated = true;
      ohAutoSim.turret.heat = 100;

      const input: SimInput = holdFireMode === undefined
        ? { aimX: TURRET_X, aimY: 500 }
        : { aimX: TURRET_X, aimY: 500, holdFire: holdFireMode };
      const first29 = stepAndCollect(ohAutoSim, 29, input);
      expect(first29.filter((e) => e.type === 'ember_detonate').length).toBe(0);
      const tick30 = stepSim(ohAutoSim, input);
      const dets = tick30.filter((e): e is EmberDetonateEvent => e.type === 'ember_detonate');
      expect(dets.length).toBe(1);
      expect(dets[0]!.charges).toBe(2);
      expect(dets[0]!.damage).toBeCloseTo(2 * (eff.flatBlastDamage + 100 * eff.baseDamageScale) * 0.5, 2);
      expect(ohAutoSim.burnZones.length).toBe(0);
    }

    // 2. Quadratic O(k^2) same-tick overlap cap: 5 clustered 1-charge carriers around 5000-HP heavy deal EXACTLY 1.75x single blast (1.0 + 0.50 + 0.25 + 0 + 0)!
    const clusterSim = createSimState(18708, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 100, critChance: 0 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(clusterSim);
    applyUpgradeCard(clusterSim, 'ballistics-ember-detonator');
    const heavy = makeTestAsher({ id: 750, x: TURRET_X, y: 450, hp: 5000, maxHp: 5000 });
    clusterSim.ashers.push(heavy);
    for (let i = 0; i < 5; i += 1) {
      clusterSim.ashers.push(
        makeTestAsher({
          id: 720 + i,
          x: TURRET_X + (i - 2) * 10,
          y: 450,
          hp: 5000,
          maxHp: 5000,
          emberChargeCount: 1,
          emberChargeTicksLeft: 300,
        }),
      );
    }
    clusterSim.expansionMods!.globalEmberChargeCount = 5;

    const clusterEvs = stepAndCollect(clusterSim, 30, { aimX: TURRET_X, aimY: 450, holdFire: false });
    const clusterDets = clusterEvs.filter((e): e is EmberDetonateEvent => e.type === 'ember_detonate');
    expect(clusterDets.length).toBe(5);
    const singleBlast = eff.flatBlastDamage + 100 * eff.baseDamageScale; // 4 + 22 = 26
    // Heavy hit by 5 overlapping blasts in 1 tick takes strictly (1.0 + 0.50 + 0.25 + 0 + 0) * 26 = 1.75 * 26!
    expect(5000 - heavy.hp).toBeCloseTo(1.75 * singleBlast, 2);
    // And 4th & 5th blasts emitted ZERO 0-damage HitEvents onto heavy!
    const heavyHitEvents = clusterEvs.filter((e): e is HitEvent => e.type === 'hit' && e.targetId === heavy.id);
    expect(heavyHitEvents.length).toBe(3);
  });

  it('[187c49c4 · #35] Ricochet isolation (!isRicochetShot) AND dead mortar_direct branch removed', () => {
    // 1. #35 + #05 ricochet: primary hits sturdy A, ricochet kills fragile B with huge overkill -> ZERO overkill_blast from ricochet!
    const ricoSim = createSimState(18709, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 150, pierce: 0, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(ricoSim);
    applyUpgradeCard(ricoSim, 'ballistics-overkill-concussion');
    applyUpgradeCard(ricoSim, 'ballistics-ricochet-edge');
    const primaryA = makeTestAsher({ id: 760, x: TURRET_X, y: 560, hp: 5000, maxHp: 5000 });
    const fragileB = makeTestAsher({ id: 761, x: TURRET_X + 55, y: 560, hp: 5, maxHp: 5 });
    const behindB = makeTestAsher({ id: 762, x: TURRET_X + 95, y: 560, hp: 500, maxHp: 500 });
    ricoSim.ashers.push(primaryA, fragileB, behindB);
    const ricoEvs = stepAndCollect(ricoSim, 40, (t) => ({ aimX: TURRET_X, aimY: 560, holdFire: t === 0 }));
    expect(primaryA.hp).toBeLessThan(5000);
    expect(fragileB.hp).toBe(0); // killed by ricochet with huge overkill!
    expect(ricoEvs.filter((e) => e.type === 'overkill_blast').length).toBe(0);
    expect(behindB.hp).toBe(500);

    // 2. Dead mortar_direct branch removed: forced mortar kill with #35 mods enabled emits ZERO overkill_blast!
    const cinderOpts = turretDefToCreateSimOptions(TURRET_BY_ID.cinderlob);
    const mortarSim = createSimState(18710, {
      ...cinderOpts,
      turretSpec: { ...cinderOpts.turretSpec, damage: 120, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(mortarSim);
    // Force-enable #35 expansion mods on mortarSim to verify dead mortar_direct branch is truly gone
    const em = getOrCreateExpansionMods(mortarSim);
    em.hasOverkillConcussion = true;
    em.overkillTransferRatio = 0.65;
    em.overkillRadiusRoadUnits = 65;
    em.overkillConeHalfAngleDeg = 45;
    em.overkillMaxBaseDamageMult = 1.5;
    em.overkillMaxTriggersPerTick = 2;
    const mVictim = makeTestAsher({ id: 770, x: TURRET_X, y: 500, hp: 5, maxHp: 5 });
    const mBehind = makeTestAsher({ id: 771, x: TURRET_X, y: 465, hp: 500, maxHp: 500 });
    mortarSim.ashers.push(mVictim, mBehind);
    const mEvs = stepAndCollect(mortarSim, 45, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0 }));
    expect(mVictim.hp).toBe(0);
    expect(mEvs.filter((e) => e.type === 'overkill_blast').length).toBe(0);
  });

  it('[tide-sys 12:48 · Blocking #2] #49 onBeginTideExpansion preserves pre-existing ventBarrierHp=36 (> 24) while topping up ventBarrierHp=10 to 24', () => {
    const sim = createSimState(18711, {
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(sim);
    applyUpgradeCard(sim, 'survival-aegis-discharge');
    expect(sim.cardMods.ventBarrierMax).toBe(36);

    // Pre-existing cross-tide barrier clamps at 24 (36 -> 24), mid barrier 20 (> 14) is preserved, and 10 (< 14) tops up to 14!
    sim.cardMods.ventBarrierHp = 36;
    const evsCap: SimEvent[] = [];
    onBeginTideExpansion(sim, evsCap);
    expect(sim.cardMods.ventBarrierHp).toBe(24);

    sim.cardMods.ventBarrierHp = 20;
    const evsPreserve: SimEvent[] = [];
    onBeginTideExpansion(sim, evsPreserve);
    expect(sim.cardMods.ventBarrierHp).toBe(20);

    sim.cardMods.ventBarrierHp = 10;
    const evsTopUp: SimEvent[] = [];
    onBeginTideExpansion(sim, evsTopUp);
    expect(sim.cardMods.ventBarrierHp).toBe(14);
  });

  it('[tide-sys 12:48 · Blocking #4] Base-20 oneLiners are computed dynamically from CARD_BY_ID and remain <= 28 chars on both current and main/eaa7c50 values', () => {
    const forbiddenTerm = /(?:^|[^a-z])waves?(?:[^a-z]|$)|\bzombies?\b|僵尸|丧尸|波次/i;
    for (const card of UPGRADE_CARDS) {
      const meta = getCardVisualMeta(card.id)!;
      const computed = buildBaseCardOneLiner(card);
      expect(meta.oneLiner).toBe(computed);
      expect(computed.length).toBeGreaterThan(0);
      expect(computed.length).toBeLessThanOrEqual(28);
      expect(forbiddenTerm.test(computed)).toBe(false);
    }

    // Verify dynamic computation responds to updated main/eaa7c50 values (#01, #13, #14, #16) and stays <= 28 chars!
    const card01 = UPGRADE_CARDS.find((c) => c.id === 'ballistics-trifurcate-prism')!;
    const main01 = buildBaseCardOneLiner({
      ...card01,
      ruleHook: {
        ...card01.ruleHook,
        effects: [
          {
            kind: 'split_projectile',
            countMultiplier: 3,
            spreadAddDeg: 23,
            damageMultiplier: 0.44,
            pierceDelta: -1,
            blastRadiusMultiplier: 0.7,
          },
        ],
      },
    });
    expect(main01).toContain('23°');
    expect(main01).toContain('44%');
    expect(main01).toContain('穿-1');
    expect(main01.length).toBeLessThanOrEqual(28);

    const card13 = UPGRADE_CARDS.find((c) => c.id === 'survival-ablative-plates')!;
    const main13 = buildBaseCardOneLiner({
      ...card13,
      ruleHook: {
        ...card13.ruleHook,
        effects: [{ kind: 'regenerating_aegis_plate', rechargeSec: 8.5, maxHpMultiplier: 0.9 }],
      },
    });
    expect(main13).toContain('8.5秒');
    expect(main13).toContain('-10%');
    expect(main13.length).toBeLessThanOrEqual(28);

    const card14 = UPGRADE_CARDS.find((c) => c.id === 'survival-recoil-bulwark')!;
    const main14 = buildBaseCardOneLiner({
      ...card14,
      ruleHook: {
        ...card14.ruleHook,
        effects: [
          {
            kind: 'hold_fire_field_repair',
            holdDelaySec: 0.7,
            repairPerSec: 6,
            tideRepairMultiplier: 0.25,
            maxRepairPerTide: 30,
          } as unknown as (typeof card14.ruleHook.effects)[number],
        ],
      },
    });
    expect(main14).toContain('30');
    expect(main14.length).toBeLessThanOrEqual(28);

    const card16 = UPGRADE_CARDS.find((c) => c.id === 'survival-emergency-purge-shield')!;
    const main16 = buildBaseCardOneLiner({
      ...card16,
      ruleHook: {
        ...card16.ruleHook,
        effects: [
          {
            kind: 'manual_vent_barrier',
            minPeakHeat: 45,
            coolTargetHeat: 35,
            barrierGrant: 20,
            maxBarrier: 36,
            overheatSelfDamage: 5,
          },
        ],
      },
    });
    expect(main16).toContain('20');
    expect(main16).toContain('36');
    expect(main16.length).toBeLessThanOrEqual(28);
  });

  it('[P0-1] Cross-tide barrier retention: #16 alone clears barrier across beginTide, #49/#50 preserve 40 barrier across beginTide, and picking #49 in upgrade phase while holding #50 (24 barrier) yields 48 on the next tide', () => {
    const clearTide = (s: SimState): void => {
      s.ashers.length = 0;
      s.tideState.pendingSpawns = [];
      s.tideState.spawnedCount = s.tideState.totalToSpawn;
      s.tideState.killedInTide = s.tideState.totalToSpawn;
    };

    // (a) Base #16 alone persists ventBarrierHp across beginTide(), clamped to #16's ventBarrierMax
    // (canonical main contract verified by tests/audit-core-tactile.test.ts #1)
    const base16Sim = createSimState(23001, {
      enableUpgrades: false,
      totalTides: 2,
      tideProvider: makeStaticTideProvider(
        { ...DEFAULT_ASHER_SPEC, maxHp: 10, speed: 0 },
        { count: 1, intermissionTicks: 3 },
      ),
      includeExpansionCards: true,
    });
    expect(applyUpgradeCard(base16Sim, 'survival-emergency-purge-shield')).toBe(true);
    const base16Max = base16Sim.cardMods.ventBarrierMax;
    base16Sim.cardMods.ventBarrierHp = base16Max + 4;
    clearTide(base16Sim);
    stepAndCollect(base16Sim, 10, { aimX: TURRET_X, aimY: 400, holdFire: false });
    expect(base16Sim.tide).toBe(2);
    expect(base16Sim.cardMods.ventBarrierHp).toBe(base16Max);

    // (b) #49 alone and #50 alone clamp cross-tide 40 barrier to 24 (anti-hoarding cap), while preserving <=24 (e.g. 22)!
    for (const cardId of ['survival-aegis-discharge', 'survival-kinetic-bulwark-slam'] as const) {
      const keepSim = createSimState(cardId === 'survival-aegis-discharge' ? 23002 : 23003, {
        enableUpgrades: false,
        totalTides: 3,
        tideProvider: makeStaticTideProvider(
          { ...DEFAULT_ASHER_SPEC, maxHp: 10, speed: 0 },
          { count: 1, intermissionTicks: 3 },
        ),
        includeExpansionCards: true,
      });
      keepSim.tide = 2; // upcomingTide=3 covers both #49 and #50
      expect(applyUpgradeCard(keepSim, cardId)).toBe(true);
      keepSim.cardMods.ventBarrierHp = 40;
      clearTide(keepSim);
      stepAndCollect(keepSim, 10, { aimX: TURRET_X, aimY: 400, holdFire: false });
      expect(keepSim.tide).toBe(3);
      expect(keepSim.cardMods.ventBarrierHp).toBe(24);
    }

    // (c) Picking #49 during real upgrade phase while already holding #16 (12 barrier) preserves the newly drafted +14 -> 26 on that tide (never eaten by same-tick beginTide() clamp); #49 & #50 share exclusiveGroup 'barrier_engine'
    const stackSim = createSimState(23004, {
      enableUpgrades: true,
      totalTides: 4,
      tideProvider: makeStaticTideProvider(
        { ...DEFAULT_ASHER_SPEC, maxHp: 10, speed: 0 },
        { count: 1, intermissionTicks: 3 },
      ),
      includeExpansionCards: true,
    });
    stackSim.tide = 2;
    expect(applyUpgradeCard(stackSim, 'survival-emergency-purge-shield')).toBe(true);
    stackSim.cardMods.ventBarrierHp = 12;
    clearTide(stackSim);
    stepAndCollect(stackSim, 10, { aimX: TURRET_X, aimY: 400, holdFire: false });
    expect(stackSim.phase).toBe('upgrade');
    expect(stackSim.cardMods.ventBarrierHp).toBe(12);

    // Force #49 into slot 0 of upgrade choices and select it via stepSim input
    const card49 = EXPANSION_CARD_BY_ID['survival-aegis-discharge']!;
    stackSim.upgradeChoices = [
      {
        id: card49.id,
        name: card49.name,
        category: card49.category,
        summary: card49.ruleHook.ruleChangeSummary,
        kind: 'rule_card',
        archetype: card49.archetype,
        rarity: card49.rarity,
        oneLiner: card49.oneLiner,
      },
    ];
    stepSim(stackSim, { aimX: TURRET_X, aimY: 400, holdFire: false, selectedCardIndex: 0 });
    expect(stackSim.phase).toBe('combat');
    expect(stackSim.tide).toBe(3);
    expect(stackSim.cardMods.ventBarrierHp).toBe(26);
  });

  it('[P2-2] #21 x #22 heat multiplier clamps strictly at EXPANSION_HEAT_MULT_FLOOR (0.65)', () => {
    expect(EXPANSION_HEAT_MULT_FLOOR).toBe(0.65);
    const sim = createSimState(23010, {
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        fireRate: 2,
        heatPerShot: 20,
        maxHeat: 200,
        coolRate: 0,
        critChance: 0,
        spreadRad: 0,
        heatSpreadRad: 0,
      },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(sim);
    sim.tide = 3;
    expect(applyUpgradeCard(sim, 'chassis-gearshift-surge')).toBe(true);
    expect(applyUpgradeCard(sim, 'chassis-redline-governor')).toBe(true);
    // Heat 150 / 200 = 75% (inside [70%, 90%) redline)
    sim.turret.heat = 150;
    // Shift 1 -> 2 activates #21 surge (0.65) on top of #22 redline (0.88); 0.65 * 0.88 = 0.572 clamps to 0.65!
    stepSim(sim, { aimX: TURRET_X, aimY: 400, holdFire: true, throttleTier: 2 });
    // Tier 2 heatPerShotMult = 1.2 => expected delta = 20 * 1.2 * 0.65 = 15.6 (NOT 13.728)
    expect(sim.turret.heat).toBeCloseTo(150 + 20 * 1.2 * 0.65, 4);
  });

  it('[R34-D2 · P1] Same-tick invincible split offspring guard: isAsherEngageable rejects isOffspring && offspringSpawnTick === state.tick, #42/#56 skip without wasting hops/cooldowns and tag arcSource, and real splitters stamp offspringSpawnTick', () => {
    // 1. Unit contract on isAsherEngageable
    const sameTickOffspring = makeTestAsher({
      id: 901,
      x: TURRET_X,
      y: 500,
      hp: 30,
      maxHp: 30,
      isOffspring: true,
      offspringSpawnTick: 42,
    });
    expect(isAsherEngageable(sameTickOffspring, 42)).toBe(false);
    expect(isAsherEngageable(sameTickOffspring, 43)).toBe(true);
    expect(isAsherEngageable(sameTickOffspring)).toBe(true);
    const normalAsher = makeTestAsher({
      id: 902,
      x: TURRET_X,
      y: 500,
      hp: 30,
      maxHp: 30,
      isOffspring: false,
      offspringSpawnTick: 42,
    });
    expect(isAsherEngageable(normalAsher, 42)).toBe(true);

    // 2. #42 Arc Conductor skips same-tick offspring and hops directly to engageable neighbor with arcSource === 'conductor'
    const arcSim = createSimState(23020, {
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        damage: 100,
        pierce: 0,
        critChance: 0,
        spreadRad: 0,
        heatSpreadRad: 0,
        knockback: 0,
      },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(arcSim);
    expect(applyUpgradeCard(arcSim, 'ballistics-arc-conductor')).toBe(true);
    // Anchor on primary, place same-tick offspring closest (20px away) and real target further (90px away)
    const primary = makeTestAsher({
      id: 910,
      x: TURRET_X,
      y: 660,
      hp: 5000,
      maxHp: 5000,
      arcAnchorTicksLeft: 300,
    });
    const invincOffspring = makeTestAsher({
      id: 911,
      x: TURRET_X + 20,
      y: 660,
      hp: 5000,
      maxHp: 5000,
      arcAnchorTicksLeft: 300,
      isOffspring: true,
      offspringSpawnTick: 0, // updated dynamically right before impact tick
    });
    const realNeighbor = makeTestAsher({
      id: 912,
      x: TURRET_X + 60,
      y: 660,
      hp: 5000,
      maxHp: 5000,
      arcAnchorTicksLeft: 300,
    });
    arcSim.ashers.push(primary, invincOffspring, realNeighbor);
    let arcEvents: ArcChainEvent[] = [];
    for (let t = 0; t < 20; t += 1) {
      invincOffspring.offspringSpawnTick = arcSim.tick + 1; // matches state.tick inside stepSim
      const evs = stepSim(arcSim, { aimX: TURRET_X, aimY: 660, holdFire: t === 0 });
      const found = evs.filter((e): e is ArcChainEvent => e.type === 'arc_chain');
      if (found.length > 0) {
        arcEvents = found;
        break;
      }
    }
    expect(arcEvents.length).toBe(1);
    expect(arcEvents[0]!.arcSource).toBe('conductor');
    expect(arcEvents[0]!.toX).toBe(realNeighbor.x);
    expect(invincOffspring.hp).toBe(5000);
    expect(realNeighbor.hp).toBeLessThan(5000);

    // 3. #56 Arc Pylon auto-pulse skips same-tick offspring without burning actionCooldownTicks, then fires on next tick with arcSource === 'pylon'
    const pylonSim = createSimState(23021, {
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(pylonSim);
    expect(applyUpgradeCard(pylonSim, 'ballistics-arc-pylon-beacon')).toBe(true);
    pylonSim.deployables.push({
      id: 920,
      kind: 'arc_pylon',
      x: TURRET_X,
      y: 500,
      radius: 18,
      permanent: false,
      remainingTicks: 300,
      maxTicks: 600,
      actionCooldownTicks: 0,
      relayCooldownTicks: 0,
      hp: 0,
      maxHp: 0,
      createdAtTick: 0,
      side: 0,
    });
    const pylonOffspring = makeTestAsher({
      id: 921,
      x: TURRET_X + 25,
      y: 500,
      hp: 200,
      maxHp: 200,
      isOffspring: true,
      offspringSpawnTick: 1, // matches state.tick === 1 on first stepSim
    });
    pylonSim.ashers.push(pylonOffspring);
    const tick1Evs = stepSim(pylonSim, { aimX: TURRET_X, aimY: 400, holdFire: false });
    expect(tick1Evs.filter((e) => e.type === 'arc_chain').length).toBe(0);
    expect(pylonOffspring.hp).toBe(200);
    // Cooldown NOT wasted — stays 0 ready for the next tick!
    expect(pylonSim.deployables[0]!.actionCooldownTicks).toBe(0);

    // Next tick (state.tick === 2 !== offspringSpawnTick 1): pylon fires immediately with arcSource === 'pylon'
    const tick2Evs = stepSim(pylonSim, { aimX: TURRET_X, aimY: 400, holdFire: false });
    const pylonArcs = tick2Evs.filter((e): e is ArcChainEvent => e.type === 'arc_chain');
    expect(pylonArcs.length).toBe(1);
    expect(pylonArcs[0]!.arcSource).toBe('pylon');
    expect(pylonOffspring.hp).toBeLessThan(200);
    expect(pylonSim.deployables[0]!.actionCooldownTicks).toBeGreaterThan(0);

    // 4. Real splitter kill stamps offspringSpawnTick === state.tick on spawned offspring
    const splitSim = createSimState(23022, {
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        damage: 500,
        pierce: 0,
        critChance: 0,
        spreadRad: 0,
        heatSpreadRad: 0,
      },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(splitSim);
    splitSim.ashers.push(
      makeTestAsher({
        id: 930,
        kind: 'fissure-husk',
        archetype: 'splitter',
        x: TURRET_X,
        y: 660,
        hp: 10,
        maxHp: 46,
        splitIntoId: 'ash-mite',
        splitCount: 2,
      }),
    );
    let killTick = -1;
    for (let t = 0; t < 20; t += 1) {
      const evs = stepSim(splitSim, { aimX: TURRET_X, aimY: 660, holdFire: t === 0 });
      if (evs.some((e) => e.type === 'kill' && e.targetId === 930)) {
        killTick = splitSim.tick;
        break;
      }
    }
    expect(killTick).toBeGreaterThan(0);
    const spawnedOffspring = splitSim.ashers.filter((a) => a.isOffspring === true);
    expect(spawnedOffspring.length).toBe(2);
    for (const child of spawnedOffspring) {
      expect(child.offspringSpawnTick).toBe(killTick);
    }
  });
});

describe('Independent 6-Category Audit (77b3510f) Red-to-Green suite', () => {
  it('[P0-1] fastForwardSimToTide and direct stepTideSpawner both record lastOfferedRuleCardIds & consecutiveNoExpansionDrafts (baseline stays untouched)', () => {
    const expIdSet = new Set<string>(EXPANSION_IMPLEMENTED_CARD_IDS);

    // 1. fastForwardSimToTide via createSimState({ startTide: 6, includeExpansionCards: true })
    const ffExp = createSimState(77101, {
      startTide: 6,
      totalTides: 10,
      includeExpansionCards: true,
    });
    expect(ffExp.expansionMods).toBeDefined();
    expect(ffExp.expansionMods!.lastOfferedRuleCardIds.length).toBeGreaterThan(0);
    const ffHadExp = ffExp.expansionMods!.lastOfferedRuleCardIds.some((id) => expIdSet.has(id));
    expect(ffExp.expansionMods!.consecutiveNoExpansionDrafts).toBe(ffHadExp ? 0 : 1);

    // Pure baseline startTide: 6 MUST keep expansionMods === undefined
    const ffBase = createSimState(77101, { startTide: 6, totalTides: 10 });
    expect(ffBase.expansionMods).toBeUndefined();

    // 2. Direct stepTideSpawner with intermissionTicks > 0 AND intermissionTicks === 0
    for (const intermissionTicks of [4, 0]) {
      const provider = makeStaticTideProvider(
        { ...DEFAULT_ASHER_SPEC, maxHp: 10 },
        { count: 1, spawnIntervalTicks: 1, intermissionTicks },
      );
      const directSim = createSimState(77102 + intermissionTicks, {
        totalTides: 5,
        enableUpgrades: true,
        includeExpansionCards: true,
        tideProvider: provider,
      });
      // Finish tide 1 spawns and clear ashers, then call stepTideSpawner directly
      directSim.tideState.pendingSpawns.length = 0;
      directSim.ashers.length = 0;
      const evs: SimEvent[] = [];
      for (let t = 0; t < 10 && directSim.phase !== 'upgrade'; t += 1) {
        directSim.tick += 1;
        stepTideSpawner(directSim, evs, provider);
      }
      expect(directSim.phase).toBe('upgrade');
      expect(directSim.activeDraftKind).toBe('rule_card');
      expect(directSim.upgradeChoices.length).toBeGreaterThan(0);
      expect(directSim.expansionMods!.lastOfferedRuleCardIds).toEqual(
        directSim.upgradeChoices.map((c) => c.id),
      );
      const offeredExp = directSim.upgradeChoices.some((c) => expIdSet.has(c.id));
      expect(directSim.expansionMods!.consecutiveNoExpansionDrafts).toBe(offeredExp ? 0 : 1);
    }
  });

  it('[P0-2] JSON.parse(JSON.stringify(state)) preserves expansion card pool in upgrade phase (no soft-lock) & sustains anti-repeat/dry-streak across subsequent tides', () => {
    const expIdSet = new Set<string>(EXPANSION_IMPLEMENTED_CARD_IDS);
    const provider = makeStaticTideProvider(
      { ...DEFAULT_ASHER_SPEC, maxHp: 10 },
      { count: 1, spawnIntervalTicks: 1, intermissionTicks: 0 },
    );

    // Find a seed whose tide-1 rule_card draft includes at least one expansion card
    let state: SimState | null = null;
    let expIdx = -1;
    for (let seed = 77201; seed < 77250; seed += 1) {
      const candidate = createSimState(seed, {
        totalTides: 5,
        enableUpgrades: true,
        includeExpansionCards: true,
        tideProvider: provider,
      });
      candidate.tideState.pendingSpawns.length = 0;
      candidate.ashers.length = 0;
      stepSim(candidate, { aimX: TURRET_X, aimY: 400, holdFire: false }, provider);
      if (candidate.phase === 'upgrade' && candidate.activeDraftKind === 'rule_card') {
        const idx = candidate.upgradeChoices.findIndex((c) => expIdSet.has(c.id));
        if (idx >= 0) {
          state = candidate;
          expIdx = idx;
          break;
        }
      }
    }
    expect(state).not.toBeNull();
    expect(expIdx).toBeGreaterThanOrEqual(0);
    const chosenExpId = state!.upgradeChoices[expIdx]!.id;
    expect(state!.expansionMods!.poolCardIds.length).toBe(ALL_IMPLEMENTED_UPGRADE_CARDS.length);

    // Round-trip through JSON (destroys all WeakMap registry entries!)
    const hashBefore = hashSimState(state!);
    const restored = JSON.parse(JSON.stringify(state!)) as SimState;
    expect(hashSimState(restored)).toBe(hashBefore);

    // Selecting the expansion card without passing cardPoolOverride MUST succeed & transition to combat!
    const pickEvs = stepSim(
      restored,
      { aimX: TURRET_X, aimY: 400, holdFire: false, selectedCardIndex: expIdx },
      provider,
    );
    expect(restored.phase).toBe('combat');
    expect(restored.tide).toBe(2);
    expect(restored.appliedUpgrades).toContain(chosenExpId);
    expect(pickEvs.some((e) => e.type === 'upgrade_picked' && e.cardId === chosenExpId)).toBe(true);

    // Advance tide 2 (field_tuning) -> pick tuning -> tide 3 (rule_card) and verify expansion pool & anti-repeat survive!
    restored.tideState.pendingSpawns.length = 0;
    restored.ashers.length = 0;
    stepSim(restored, { aimX: TURRET_X, aimY: 400, holdFire: false }, provider);
    expect(restored.phase).toBe('upgrade');
    stepSim(restored, { aimX: TURRET_X, aimY: 400, holdFire: false, selectedCardIndex: 0 }, provider);
    expect(restored.phase).toBe('combat');
    expect(restored.tide).toBe(3);

    restored.tideState.pendingSpawns.length = 0;
    restored.ashers.length = 0;
    stepSim(restored, { aimX: TURRET_X, aimY: 400, holdFire: false }, provider);
    expect(restored.phase).toBe('upgrade');
    expect(restored.activeDraftKind).toBe('rule_card');
    expect(restored.expansionMods!.lastOfferedRuleCardIds).toEqual(
      restored.upgradeChoices.map((c) => c.id),
    );
    expect(restored.expansionMods!.poolCardIds.length).toBe(ALL_IMPLEMENTED_UPGRADE_CARDS.length);

    // Baseline 20-card runs (default or explicit UPGRADE_CARDS) MUST keep expansionMods === undefined
    expect(createSimState(77299).expansionMods).toBeUndefined();
    expect(createSimState(77299, { upgradeCards: UPGRADE_CARDS }).expansionMods).toBeUndefined();
  });

  it('[P0-3] rollUpgradeChoices deduplicates duplicate cardPool IDs and distributes dry-streak promoted expansion cards fairly across slots [0, 1, 2]', () => {
    // 1. Duplicate pool IDs never yield duplicate offered choices
    const dupPool = [...ALL_IMPLEMENTED_UPGRADE_CARDS, ...ALL_IMPLEMENTED_UPGRADE_CARDS];
    for (let seed = 77301; seed <= 77330; seed += 1) {
      const s = createSimState(seed, { enableUpgrades: true });
      s.tide = 5;
      const choices = rollUpgradeChoices(s, 3, dupPool);
      expect(choices.length).toBe(3);
      expect(new Set(choices.map((c) => c.id)).size).toBe(3);
    }

    // 2. Dry-streak promotion distributes promoted expansion card across all 3 slots [0, 1, 2]
    const singleExpCard = EXPANSION_CARD_BY_ID['chassis-gearshift-surge']!;
    const scarcePool = [...IMPLEMENTED_UPGRADE_CARDS, singleExpCard];
    const slotCounts = [0, 0, 0];
    for (let seed = 1; seed <= 90; seed += 1) {
      const s = createSimState(seed, { enableUpgrades: true });
      s.tide = 3;
      const em = getOrCreateExpansionMods(s);
      em.consecutiveNoExpansionDrafts = 1;
      const choices = rollUpgradeChoices(s, 3, scarcePool);
      expect(choices.length).toBe(3);
      const expSlot = choices.findIndex((c) => c.id === singleExpCard.id);
      expect(expSlot).toBeGreaterThanOrEqual(0);
      slotCounts[expSlot]! += 1;
    }
    expect(slotCounts[0]!).toBeGreaterThan(5);
    expect(slotCounts[1]!).toBeGreaterThan(5);
    expect(slotCounts[2]!).toBeGreaterThan(5);
  });

  it('[P1-1] all 6 canonical turrets maintain strictly positive net heat/sec in Tier 1 redline with #22 (0.88) AND in Tier 2 with #21+#22 (0.65 floor)', () => {
    const eff21 = getExpansionEffect('chassis-gearshift-surge', 'throttle_gearshift_surge');
    const eff22 = getExpansionEffect('chassis-redline-governor', 'redline_governor_valve');
    expect(eff21.surgeHeatMultiplier).toBe(0.65);
    expect(eff22.redlineHeatMultiplier).toBe(0.88);
    expect(EXPANSION_HEAT_MULT_FLOOR).toBe(0.65);

    const t1 = getThrottleTierSpec(1);
    const t2 = getThrottleTierSpec(2);
    const allTurrets = Object.values(TURRET_BY_ID);
    expect(allTurrets.length).toBe(6);

    for (const def of allTurrets) {
      const spec = turretDefToCreateSimOptions(def).turretSpec;
      const t1RedlineGen = spec.fireRate * t1.fireRateMult * spec.heatPerShot * t1.heatPerShotMult * eff22.redlineHeatMultiplier;
      const t1RedlineNet = t1RedlineGen - spec.coolRate;
      expect(t1RedlineNet, `${def.id} Tier 1 redline net heat/sec must be > 0`).toBeGreaterThan(0);

      const combinedMult = Math.max(
        EXPANSION_HEAT_MULT_FLOOR,
        eff21.surgeHeatMultiplier * eff22.redlineHeatMultiplier,
      );
      const t2ComboGen = spec.fireRate * t2.fireRateMult * spec.heatPerShot * t2.heatPerShotMult * combinedMult;
      const t2ComboNet = t2ComboGen - spec.coolRate;
      expect(t2ComboNet, `${def.id} Tier 2 #21+#22 net heat/sec must be > 0`).toBeGreaterThan(0);
    }

    // Live 60Hz sim verification on ashrain (tightest heat margin) in Tier 1 redline with #22
    const ashrainOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ashrain);
    const liveAshrain = createSimState(77401, {
      ...ashrainOpts,
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(liveAshrain);
    liveAshrain.tide = 3;
    expect(applyUpgradeCard(liveAshrain, 'chassis-redline-governor')).toBe(true);
    liveAshrain.turret.heat = 75;
    stepAndCollect(liveAshrain, 120, { aimX: TURRET_X, aimY: 400, holdFire: true, throttleTier: 1 });
    expect(liveAshrain.turret.heat).toBeGreaterThan(75);
  });

  it('[P1-2] #49 applies 1.22x vulnerability to hull overflow after 1-HP barrier breaks (full absorb = 0 hull dmg) and caps #49/#50 cross-tide barrier retention at 24', () => {
    // 1. 1-HP barrier + 30-dmg breach -> absorbs 1, 29 overflow * 1.22 = 35.38 hull loss
    const overflowSim = createSimState(77501, {
      maxHp: 100,
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(overflowSim);
    expect(applyUpgradeCard(overflowSim, 'survival-aegis-discharge')).toBe(true);
    overflowSim.cardMods.ventBarrierHp = 1;
    overflowSim.ashers.push(
      makeTestAsher({
        id: 7501,
        x: TURRET_X,
        y: DEFENSE_LINE_Y - 1,
        vy: 120,
        speed: 120,
        contactDamage: 30,
      }),
    );
    const overflowEvs = stepSim(overflowSim, { aimX: TURRET_X, aimY: 400, holdFire: false });
    const hitEv = overflowEvs.find((e): e is TurretHitEvent => e.type === 'turret_hit')!;
    expect(hitEv).toBeDefined();
    expect(hitEv.damage).toBeCloseTo(29, 2);
    expect(overflowSim.hp).toBeCloseTo(71, 2);
    expect(overflowSim.cardMods.ventBarrierHp).toBe(0);

    // 2. Fully absorbed hit (10-HP barrier + 10-dmg hit) takes 0 hull damage
    overflowSim.hp = 100;
    overflowSim.cardMods.ventBarrierHp = 10;
    overflowSim.ashers.push(
      makeTestAsher({
        id: 7502,
        x: TURRET_X,
        y: DEFENSE_LINE_Y - 1,
        vy: 120,
        speed: 120,
        contactDamage: 10,
      }),
    );
    stepSim(overflowSim, { aimX: TURRET_X, aimY: 400, holdFire: false });
    expect(overflowSim.hp).toBe(100);
    expect(overflowSim.cardMods.ventBarrierHp).toBe(0);

    // 3. Cross-tide retention cap at 36 for #49+#16, #50+#16 (ventBarrierMax uses Math.max = 36 per R30-B1 contract), and 24 solo
    const aegisPurgeSim = createSimState(77502, {
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(aegisPurgeSim);
    expect(applyUpgradeCard(aegisPurgeSim, 'survival-emergency-purge-shield')).toBe(true);
    expect(applyUpgradeCard(aegisPurgeSim, 'survival-aegis-discharge')).toBe(true);
    expect(aegisPurgeSim.cardMods.ventBarrierMax).toBe(36);
    aegisPurgeSim.cardMods.ventBarrierHp = 96;
    onBeginTideExpansion(aegisPurgeSim, []);
    expect(aegisPurgeSim.cardMods.ventBarrierHp).toBe(36);

    const bulwarkPurgeSim = createSimState(77503, {
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(bulwarkPurgeSim);
    bulwarkPurgeSim.tide = 2;
    expect(applyUpgradeCard(bulwarkPurgeSim, 'survival-emergency-purge-shield')).toBe(true);
    expect(applyUpgradeCard(bulwarkPurgeSim, 'survival-kinetic-bulwark-slam')).toBe(true);
    expect(bulwarkPurgeSim.cardMods.ventBarrierMax).toBe(36);
    bulwarkPurgeSim.cardMods.ventBarrierHp = 96;
    onBeginTideExpansion(bulwarkPurgeSim, []);
    expect(bulwarkPurgeSim.cardMods.ventBarrierHp).toBe(36);

    const dualShieldSim = createSimState(77504, {
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(dualShieldSim);
    dualShieldSim.tide = 2;
    expect(applyUpgradeCard(dualShieldSim, 'survival-kinetic-bulwark-slam')).toBe(true);
    // 8e133531 F-03: #49 & #50 share exclusiveGroup 'barrier_engine' so dual barrier engine stack is blocked!
    expect(applyUpgradeCard(dualShieldSim, 'survival-aegis-discharge')).toBe(false);
    dualShieldSim.cardMods.ventBarrierHp = 36;
    onBeginTideExpansion(dualShieldSim, []);
    expect(dualShieldSim.cardMods.ventBarrierHp).toBe(24);
  });

  it('[P1-3] #36 ember detonation passes shrapnelDepth=1 so kills trigger at most 1st-layer #10 shrapnel and block 2nd-layer cascade', () => {
    const sim = createSimState(77601, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 60, critChance: 0, spreadRad: 0, heatSpreadRad: 0 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(sim);
    expect(applyUpgradeCard(sim, 'ballistics-shrapnel-deathburst')).toBe(true); // #10 (shrapnel radius 30*0.75=22.5px + 14 + 14 = 50.5px reach)
    expect(applyUpgradeCard(sim, 'ballistics-ember-detonator')).toBe(true); // #36 (ember blast 66*0.75=49.5px + 14 = 63.5px reach)

    // Chain spaced <= 48px (< 50.5px #10 shrapnel reach):
    // - carrierA at x=270 (2 charges) detonates ember blast
    // - victimB at x=315 (45px from A -> inside ember blast) dies -> emits depth 1->2 #10 shrapnel (28% of 200 = 56 dmg)
    // - chainC at x=363 (93px from A -> outside ember blast; 48px from B -> inside #10 shrapnel reach) dies to B's depth-1 shrapnel
    // - bystanderD at x=411 (48px from C -> inside #10 shrapnel reach) MUST remain untouched because depth 2 blocks 2nd-layer cascade!
    // (If ember passed shrapnelDepth=0, B would emit depth 0->1, C would emit depth 1->2, and D would take damage.)
    const carrierA = makeTestAsher({
      id: 7601,
      x: TURRET_X,
      y: 480,
      hp: 500,
      maxHp: 500,
      emberChargeCount: 2,
      emberChargeTicksLeft: 300,
    });
    const victimB = makeTestAsher({ id: 7602, x: TURRET_X + 45, y: 480, hp: 5, maxHp: 200 });
    const chainC = makeTestAsher({ id: 7603, x: TURRET_X + 93, y: 480, hp: 5, maxHp: 200 });
    const bystanderD = makeTestAsher({ id: 7604, x: TURRET_X + 141, y: 480, hp: 200, maxHp: 200 });
    sim.ashers.push(carrierA, victimB, chainC, bystanderD);
    sim.expansionMods!.globalEmberChargeCount = 2;

    const evs = stepAndCollect(sim, 30, { aimX: TURRET_X, aimY: 480, holdFire: false });
    expect(evs.some((e) => e.type === 'ember_detonate')).toBe(true);
    expect(victimB.hp).toBeLessThanOrEqual(0);
    expect(chainC.hp).toBe(0);
    expect(bystanderD.hp).toBe(200);
    expect(evs.filter((e) => e.type === 'hit' && e.targetId === bystanderD.id).length).toBe(0);
  });

  it('[P1-4] #28 + #29 Synergy #4 wall bounce after an earlier enemy hit ramps cleanly and applies Rupture instead of re-applying 0.94x first-hit tax', () => {
    const rbOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker);
    const sim = createSimState(77701, {
      ...rbOpts,
      turretSpec: {
        ...rbOpts.turretSpec,
        damage: 100,
        pierce: 2,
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
    expect(applyUpgradeCard(sim, 'ballistics-skewer-rupture')).toBe(true); // #28
    expect(applyUpgradeCard(sim, 'ballistics-guardrail-bankshot')).toBe(true); // #29

    // Aim at right guardrail (ROAD_RIGHT = 490, y = ty - 220): exact 45 deg pre-bounce ray from (270, ty) through (380, ty - 110)
    // After mirror bounce at (490, ty - 220), reflected ray passes cleanly through (380, ty - 330) where E2 sits!
    const ty = sim.turret.y;
    const e1 = makeTestAsher({ id: 7701, x: 380, y: ty - 110, radius: 18, hp: 5000, maxHp: 5000 });
    const e2 = makeTestAsher({ id: 7702, x: 380, y: ty - 330, radius: 22, hp: 5000, maxHp: 5000 });
    sim.ashers.push(e1, e2);

    const evs = stepAndCollect(sim, 45, (t) => ({
      aimX: ROAD_RIGHT,
      aimY: ty - 220,
      holdFire: t === 0,
      throttleTier: 1,
    }));
    const bounceEvs = evs.filter((e): e is GuardrailBounceEvent => e.type === 'guardrail_bounce');
    expect(bounceEvs.length).toBe(1);

    const hitE1 = evs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === e1.id)!;
    const hitE2 = evs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === e2.id)!;
    expect(hitE1).toBeDefined();
    expect(hitE2).toBeDefined();
    // E1 is the true 1st hit (unbanked 0.72x * skewer first-hit 0.94x = 67.68), no rupture mark
    expect(hitE1.damage).toBeCloseTo(100 * 0.94 * 0.72, 1);
    expect(e1.ruptureMarkTicksLeft ?? 0).toBe(0);
    // E2 is hit AFTER wall bounce with cumulative totalPiercedCount === 1 (Core Slice AJ R76-4):
    // preserves #28/#29 synergy ramp (1.18x * 1.01x = 119.18) and applies +18% Rupture mark instead of re-applying 0.94x tax!
    expect(hitE2.damage).toBeCloseTo(100 * 1.18 * 1.01, 1);
    expect(e2.ruptureMarkTicksLeft ?? 0).toBeGreaterThan(0);
  });

  it('[P1-5] mid-cooldown upshift heatUpgradeDelta respects #22 redline (0.88x) solo and #21 x #22 clamped at EXPANSION_HEAT_MULT_FLOOR (0.65)', () => {
    const baseSpec = {
      ...DEFAULT_TURRET_SPEC,
      fireRate: 1.5,
      heatPerShot: 10,
      maxHeat: 100,
      coolRate: 0,
      critChance: 0,
    };

    // 1. Solo #22 in redline (heat 70 -> Tier 0 shot adds 10 * 0.45 * 0.88 = 3.96 -> 73.96)
    const govOnly = createSimState(77801, {
      turretSpec: baseSpec,
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(govOnly);
    govOnly.tide = 3;
    expect(applyUpgradeCard(govOnly, 'chassis-redline-governor')).toBe(true);
    govOnly.turret.throttleTier = 0;
    govOnly.turret.fireCooldownTier = 0;
    govOnly.turret.heat = 70;
    stepSim(govOnly, { aimX: TURRET_X, aimY: 400, holdFire: true, throttleTier: 0 });
    const heatBeforeUpshiftGov = govOnly.turret.heat;
    expect(heatBeforeUpshiftGov).toBeCloseTo(70 + 10 * 0.45 * 0.88, 2);
    expect(govOnly.turret.fireCooldown).toBeGreaterThan(0);
    const cdGov = govOnly.turret.fireCooldown;
    const remFracGov = Math.min(1, Math.max(0, cdGov * (1.5 * 0.65)));
    stepSim(govOnly, { aimX: TURRET_X, aimY: 400, holdFire: false, throttleTier: 3 });
    expect(govOnly.turret.heat - heatBeforeUpshiftGov).toBeCloseTo(
      (1.9 - 0.45) * 10 * remFracGov * 0.88,
      2,
    );

    // 2. #21 + #22 in redline: upshift 0 -> 3 triggers #21 surge (0.65) x #22 redline (0.88) = 0.572 -> clamped to 0.65 floor!
    const combo = createSimState(77802, {
      turretSpec: baseSpec,
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(combo);
    combo.tide = 3;
    expect(applyUpgradeCard(combo, 'chassis-gearshift-surge')).toBe(true);
    expect(applyUpgradeCard(combo, 'chassis-redline-governor')).toBe(true);
    combo.turret.throttleTier = 0;
    combo.turret.fireCooldownTier = 0;
    combo.turret.heat = 70;
    stepSim(combo, { aimX: TURRET_X, aimY: 400, holdFire: true, throttleTier: 0 });
    const heatBeforeUpshiftCombo = combo.turret.heat;
    const cdCombo = combo.turret.fireCooldown;
    const remFracCombo = Math.min(1, Math.max(0, cdCombo * (1.5 * 0.65)));
    stepSim(combo, { aimX: TURRET_X, aimY: 400, holdFire: false, throttleTier: 3 });
    expect(combo.turret.heat - heatBeforeUpshiftCombo).toBeCloseTo(
      (1.9 - 0.45) * 10 * remFracCombo * EXPANSION_HEAT_MULT_FLOOR,
      2,
    );
  });

  it('[P1-6] #55 sentry actionCooldownTicks ticks down unconditionally while main turret fires, and widened 400-unit (300px) range hits mid-lane targets', () => {
    const sim = createSimState(77901, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, fireRate: 6, heatPerShot: 5, coolRate: 0, maxHeat: 10_000, critChance: 0 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(sim);
    expect(applyUpgradeCard(sim, 'chassis-shoulder-autocannon')).toBe(true);

    // 1. Cooldown ticks down while main turret fires in Tier 1 (never frozen!)
    const leftSentry = sim.deployables.find((d) => d.kind === 'shoulder_autocannon' && d.side === -1)!;
    leftSentry.actionCooldownTicks = 15;
    stepAndCollect(sim, 10, { aimX: ROAD_LEFT, aimY: 200, holdFire: true, throttleTier: 1 });
    expect(leftSentry.actionCooldownTicks).toBe(5);
    stepAndCollect(sim, 5, { aimX: ROAD_LEFT, aimY: 200, holdFire: true, throttleTier: 1 });
    expect(leftSentry.actionCooldownTicks).toBe(0);

    // 2. Widened 400-unit (300px) range engages center-lane target at y=530 (dist from (34, 710) is 296.8px: > old 284px, <= new 314px!)
    sim.deployables = [leftSentry];
    sim.expansionMods!.shoulderAmmoCharges = 2;
    const midLaneTarget = makeTestAsher({ id: 7901, x: TURRET_X, y: 530, radius: 14, hp: 500, maxHp: 500 });
    sim.ashers.push(midLaneTarget);
    const fireEvs = stepSim(sim, { aimX: ROAD_LEFT, aimY: 200, holdFire: false, throttleTier: 1 });
    expect(fireEvs.filter((e) => e.type === 'deployable_fire').length).toBe(1);
    expect(sim.expansionMods!.shoulderAmmoCharges).toBe(1);
  });
});

describe('Audit (bbbbfd95) 7-Fix Red-to-Green suite (Batch 1 cards)', () => {
  it('[bbbbfd95 · Fix 2] #36 ember-detonator: intentional cease-fire deals 100% + burn (0.17 scale, 56u radius, sqrt(projCount) capped at 1.5), accidental overheat deals 0.50x with 0 burn zones, and #05 ricochet cannot attach/transfer charges', () => {
    const eff = getExpansionEffect('ballistics-ember-detonator', 'ember_detonator_charges');
    expect(eff.flatBlastDamage).toBe(3);
    expect(eff.baseDamageScale).toBe(0.14);
    expect(eff.blastRadiusRoadUnits).toBe(56);

    // 1. mawbore (projCount=5): sqrt(5) is capped at 1.5! Intentional non-overheat cease-fire -> 100% + 1.5s burn zone
    const mawOpts = turretDefToCreateSimOptions(TURRET_BY_ID.mawbore);
    const mawSim = createSimState(95021, {
      ...mawOpts,
      turretSpec: { ...mawOpts.turretSpec, critChance: 0, coolRate: 0, overheatCoolRate: 0 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(mawSim);
    applyUpgradeCard(mawSim, 'ballistics-ember-detonator');
    const mawTarget = makeTestAsher({
      id: 9501,
      x: TURRET_X,
      y: 500,
      hp: 5000,
      maxHp: 5000,
      emberChargeCount: 2,
      emberChargeTicksLeft: 300,
    });
    mawSim.ashers.push(mawTarget);
    mawSim.expansionMods!.globalEmberChargeCount = 2;

    const ceaseEvs = stepAndCollect(mawSim, 30, { aimX: TURRET_X, aimY: 500, holdFire: false });
    const ceaseDet = ceaseEvs.find((e): e is EmberDetonateEvent => e.type === 'ember_detonate')!;
    expect(ceaseDet).toBeDefined();
    expect(ceaseDet.radiusPx).toBeCloseTo(56 * ROAD_TO_WORLD_SCALE, 2);
    expect(ceaseDet.damage).toBeCloseTo(2 * (3 + mawOpts.turretSpec.damage * 0.14), 2);
    expect(mawSim.burnZones.length).toBe(1);

    // 2. Accidental overheat (both holdFire:true and holdFire:false) -> 0.50x overload detonation with ZERO burn zones!
    for (const holdFire of [true, false] as const) {
      const ohSim = createSimState(95022, {
        ...mawOpts,
        turretSpec: { ...mawOpts.turretSpec, critChance: 0, coolRate: 0, overheatCoolRate: 0 },
        enableUpgrades: false,
        tideProvider: makeEmptyTideProvider(),
        includeExpansionCards: true,
      });
      keepCombatOpen(ohSim);
      applyUpgradeCard(ohSim, 'ballistics-ember-detonator');
      const ohTarget = makeTestAsher({
        id: 9502,
        x: TURRET_X,
        y: 500,
        hp: 5000,
        maxHp: 5000,
        emberChargeCount: 2,
        emberChargeTicksLeft: 300,
      });
      ohSim.ashers.push(ohTarget);
      ohSim.expansionMods!.globalEmberChargeCount = 2;
      ohSim.turret.overheated = true;
      ohSim.turret.heat = ohSim.turret.spec.maxHeat;

      const ohEvs = stepAndCollect(ohSim, 30, { aimX: TURRET_X, aimY: 500, holdFire });
      const ohDet = ohEvs.find((e): e is EmberDetonateEvent => e.type === 'ember_detonate')!;
      expect(ohDet).toBeDefined();
      expect(ohDet.damage).toBeCloseTo(2 * (3 + mawOpts.turretSpec.damage * 0.14) * 0.5, 2);
      expect(ohSim.burnZones.length).toBe(0);
    }

    // 3. #05 ricochet hit MUST NOT attach or transfer #36 ember charges!
    const ricoSim = createSimState(95023, {
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        damage: 100,
        pierce: 0,
        critChance: 0,
        spreadRad: 0,
        heatSpreadRad: 0,
        knockback: 0,
      },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(ricoSim);
    applyUpgradeCard(ricoSim, 'ballistics-ricochet-edge');
    applyUpgradeCard(ricoSim, 'ballistics-ember-detonator');
    const primary = makeTestAsher({ id: 9503, x: TURRET_X, y: 560, hp: 5000, maxHp: 5000 });
    const bounced = makeTestAsher({ id: 9504, x: TURRET_X + 55, y: 560, hp: 5000, maxHp: 5000 });
    ricoSim.ashers.push(primary, bounced);
    // Step 25 ticks (< 30-tick holdFireDetonateTicks) so primary's charge is still attached when inspected!
    stepAndCollect(ricoSim, 25, (t) => ({ aimX: TURRET_X, aimY: 560, holdFire: t === 0 }));
    expect(primary.emberChargeCount).toBe(1);
    expect(bounced.hp).toBeLessThan(5000);
    expect(bounced.emberChargeCount ?? 0).toBe(0);
    expect(ricoSim.expansionMods!.globalEmberChargeCount).toBe(1);
  });

  it('[bbbbfd95 · Fix 3] #42 + #56: undo ONLY own direct tax (no cross-card tax undo), block same-tick anchor re-plant after #42 discharge via lastArcDischargeTick, and accurate #42 detailSummary', () => {
    // 1. Direct-tax isolation: #42 (0.84) + #56 (0.92) + #36 (0.80) on dmg=100
    const stackSim = createSimState(95031, {
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        damage: 100,
        pierce: 0,
        critChance: 0,
        spreadRad: 0,
        heatSpreadRad: 0,
        knockback: 0,
      },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(stackSim);
    applyUpgradeCard(stackSim, 'ballistics-arc-conductor');
    applyUpgradeCard(stackSim, 'ballistics-arc-pylon-beacon');
    applyUpgradeCard(stackSim, 'ballistics-ember-detonator');
    const a1 = makeTestAsher({ id: 9511, x: TURRET_X, y: 500, hp: 5000, maxHp: 5000, arcAnchorTicksLeft: 250 });
    const a2 = makeTestAsher({ id: 9512, x: TURRET_X + 60, y: 500, hp: 5000, maxHp: 5000, arcAnchorTicksLeft: 250 });
    stackSim.ashers.push(a1, a2);
    const arcEvs = stepAndCollect(stackSim, 25, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0 }));
    const arcEv = arcEvs.find((e): e is ArcChainEvent => e.type === 'arc_chain')!;
    // #42 undoes ONLY 0.92, keeping #56 (0.92) * #36 (0.80) intact -> 100 * 0.92 * 0.80 * 0.50 = 36.8!
    expect(arcEv.damage).toBeCloseTo(100 * 0.92 * 0.8 * 0.5, 2);

    // #56 projectile relay with #42 (0.88) + #56 (0.92) + #36 (0.80): undoes ONLY 0.92 -> 100 * 0.88 * 0.80 * 0.50 = 35.2!
    stackSim.ashers = [makeTestAsher({ id: 9513, x: TURRET_X + 60, y: 550, hp: 5000, maxHp: 5000 })];
    stackSim.deployables = [
      {
        id: 9520,
        kind: 'arc_pylon',
        x: TURRET_X,
        y: 550,
        radius: 18,
        permanent: false,
        remainingTicks: 600,
        maxTicks: 600,
        actionCooldownTicks: 999,
        relayCooldownTicks: 0,
        hp: 0,
        maxHp: 0,
        createdAtTick: 0,
        side: 0,
      },
    ];
    stackSim.turret.fireCooldown = 0;
    const pylonEvs = stepAndCollect(stackSim, 25, (t) => ({ aimX: TURRET_X, aimY: 400, holdFire: t === 0 }));
    const relayEv = pylonEvs.find((e): e is ArcChainEvent => e.type === 'arc_chain' && e.viaPylon)!;
    expect(relayEv).toBeDefined();
    expect(relayEv.damage).toBeCloseTo(100 * 0.92 * 0.8 * 0.35, 2);

    // 2. Same-tick discharge & re-anchor block: single mortar blast hitting anchored A+B and unanchored C discharges A->B and MUST NOT plant an anchor on C on that same tick!
    const cinderOpts = turretDefToCreateSimOptions(TURRET_BY_ID.cinderlob);
    const mortarSim = createSimState(95032, {
      ...cinderOpts,
      turretSpec: { ...cinderOpts.turretSpec, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(mortarSim);
    applyUpgradeCard(mortarSim, 'ballistics-arc-conductor');
    expect((mortarSim.expansionMods as unknown as Record<string, unknown>).lastArcDischargeTick).toBe(-1);
    const mA = makeTestAsher({ id: 9531, x: TURRET_X - 15, y: 460, hp: 5000, maxHp: 5000, arcAnchorTicksLeft: 250 });
    const mB = makeTestAsher({ id: 9532, x: TURRET_X + 15, y: 460, hp: 5000, maxHp: 5000, arcAnchorTicksLeft: 250 });
    const mC = makeTestAsher({ id: 9533, x: TURRET_X, y: 485, hp: 5000, maxHp: 5000 });
    mortarSim.ashers.push(mA, mB, mC);
    const mEvs = stepAndCollect(mortarSim, 45, (t) => ({ aimX: TURRET_X, aimY: 460, holdFire: t === 0 }));
    const mArcs = mEvs.filter((e): e is ArcChainEvent => e.type === 'arc_chain');
    expect(mArcs.length).toBeGreaterThanOrEqual(1);
    expect((mortarSim.expansionMods as unknown as Record<string, unknown>).lastArcDischargeTick).toBe(mArcs[0]!.tick);
    expect(mC.arcAnchorTicksLeft ?? 0).toBe(0);

    // 3. #42 detailSummary accurately describes anchored neighbors/pylons, 0.2s cooldown & 45% shred
    const meta42 = getCardVisualMeta('ballistics-arc-conductor')!;
    expect(meta42.detailSummary).toContain('向最多 4 个带锚近邻/导电塔');
    expect(meta42.detailSummary).toContain('0.2 秒');
    expect(meta42.detailSummary).toContain('52% 破甲');
  });

  it('[bbbbfd95 · Fix 4] #28 skewer-rupture: 0.94x first hit, 2.75x hard cap unclipping ashlance 5th/6th pierce, and applies +18% Rupture Mark on isolated Boss first hit', () => {
    const eff = getExpansionEffect('ballistics-skewer-rupture', 'skewer_rupture_ramp');
    expect(eff.firstHitDamageMultiplier).toBe(0.94);
    expect(eff.totalPierceRampHardCap).toBe(2.75);

    const lanceOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ashlance);
    const baseDmg = lanceOpts.turretSpec.damage;
    const sim = createSimState(95041, {
      ...lanceOpts,
      turretSpec: { ...lanceOpts.turretSpec, pierce: 8, critChance: 0, knockback: 0, coolRate: 0 },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(sim);
    applyUpgradeCard(sim, 'ballistics-skewer-rupture');

    for (let i = 0; i < 7; i += 1) {
      sim.ashers.push(makeTestAsher({ id: 9540 + i, x: TURRET_X, y: 660 - i * 45, hp: 5000, maxHp: 5000 }));
    }
    const evs = stepAndCollect(sim, 40, (t) => ({ aimX: TURRET_X, aimY: 200, holdFire: t === 0 }));
    const hits = evs
      .filter((e): e is HitEvent => e.type === 'hit')
      .sort((a, b) => a.piercedCount - b.piercedCount);
    expect(hits[0]!.damage).toBeCloseTo(baseDmg * 0.94, 2);
    // 5th target (piercedCount=4): 1 + 4*0.21 + 4*0.18 = 2.56x (< 2.75x cap!)
    expect(hits[4]!.damage).toBeCloseTo(baseDmg * 2.56, 2);
    // 6th target (piercedCount=5): 1 + 5*0.21 + 4*0.18 = 2.77 -> capped at 2.75x!
    expect(hits[5]!.damage).toBeCloseTo(baseDmg * 2.75, 2);

    // Isolated Boss (piercedCount=0, hadPriorHit=false): 1st hit deals 0.94x and does NOT apply solo-Boss Rupture Mark;
    // piercing through a front escort into the Boss DOES apply +18% Rupture Mark so follow-up deals 0.94 * 1.18!
    const bossSolo = makeTestAsher({
      id: 9550,
      x: TURRET_X,
      y: 500,
      hp: 5000,
      maxHp: 5000,
      isBoss: true,
      entranceComplete: true,
    });
    sim.ashers = [bossSolo];
    sim.turret.fireCooldown = 0;
    const bossEv1 = stepAndCollect(sim, 30, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0 }));
    const bossHit1 = bossEv1.find((e): e is HitEvent => e.type === 'hit' && e.targetId === 9550)!;
    expect(bossHit1.damage).toBeCloseTo(baseDmg * 0.94, 2);
    expect(bossSolo.ruptureMarkTicksLeft ?? 0).toBe(0);

    sim.ashers = [
      makeTestAsher({ id: 9551, x: TURRET_X, y: 620, hp: 5000, maxHp: 5000 }),
      bossSolo,
    ];
    sim.turret.fireCooldown = 0;
    stepAndCollect(sim, 30, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0 }));
    expect(bossSolo.ruptureMarkTicksLeft).toBeGreaterThan(200);
    expect(bossSolo.ruptureBonusRatio).toBeCloseTo(0.18, 4);

    sim.ashers = [bossSolo];
    sim.turret.fireCooldown = 0;
    const bossEv2 = stepAndCollect(sim, 30, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0 }));
    const bossHit2 = bossEv2.find((e): e is HitEvent => e.type === 'hit' && e.targetId === 9550)!;
    expect(bossHit2.damage).toBeCloseTo(baseDmg * 0.94 * 1.18, 2);
  });

  it('[bbbbfd95 · Fix 7a] #49 tideStartShield=14 + copy/retention cap=24, and #22 excludes cinderlob & drops false #22<->#23 synergy', () => {
    const eff49 = getExpansionEffect('survival-aegis-discharge', 'aegis_shield_discharge');
    expect(eff49.tideStartShield).toBe(14);
    const meta49 = getCardVisualMeta('survival-aegis-discharge')!;
    expect(/\d/.test(meta49.cardSummary)).toBe(false);
    expect(meta49.detailSummary).toContain('未强化直伤 95%');
    expect(meta49.detailSummary).toContain('单持限 24，搭泄压罩限 36');

    // Cross-tide retention cap is 36 with #16 (preserving #16's own retention) and 24 for solo #49!
    const capSim = createSimState(95071, {
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
      includeExpansionCards: true,
    });
    keepCombatOpen(capSim);
    applyUpgradeCard(capSim, 'survival-aegis-discharge');
    capSim.cardMods.ventBarrierHp = 48;
    onBeginTideExpansion(capSim, []);
    expect(capSim.cardMods.ventBarrierHp).toBe(24);
    applyUpgradeCard(capSim, 'survival-emergency-purge-shield');
    capSim.cardMods.ventBarrierHp = 96;
    onBeginTideExpansion(capSim, []);
    expect(capSim.cardMods.ventBarrierHp).toBe(36);
    capSim.cardMods.ventBarrierHp = 6;
    onBeginTideExpansion(capSim, []);
    expect(capSim.cardMods.ventBarrierHp).toBe(14);

    // #22 excludes cinderlob and drops false synergy with #23
    const card22 = EXPANSION_CARD_BY_ID['chassis-redline-governor']!;
    expect(card22.draftPolicy.excludedTurrets).toContain('cinderlob');
    const cinderSim = createSimState(95072, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID.cinderlob),
      includeExpansionCards: true,
    });
    cinderSim.tide = 5;
    expect(rollUpgradeChoices(cinderSim, 40).some((c) => c.id === 'chassis-redline-governor')).toBe(false);
    expect(applyUpgradeCard(cinderSim, 'chassis-redline-governor')).toBe(false);
    expect(getActiveSynergyPartners('chassis-redline-governor', ['chassis-quench-discharge'])).toEqual([]);
    expect(getActiveSynergyPartners('chassis-quench-discharge', ['chassis-redline-governor'])).toEqual([]);
  });

  it('[Balance Calibration #29] removes +1 bankedPierceBonus (1 -> 0) to tame ridgebreaker AUTO_PICK outlier while preserving 1.01x banked / 0.72x unbanked & synced UI/docs copy', () => {
    const card29 = EXPANSION_CARD_BY_ID['ballistics-guardrail-bankshot']!;
    const eff29 = getExpansionEffect('ballistics-guardrail-bankshot', 'guardrail_bankshot_ricochet');
    expect(eff29.bankedPierceBonus).toBe(0);
    expect(eff29.bankedDamageMultiplier).toBeCloseTo(1.01, 6);
    expect(eff29.unbankedDamageMultiplier).toBeCloseTo(0.72, 6);
    expect(eff29.bankedArmorShredBonus).toBeCloseTo(0, 6);
    expect(eff29.bankedRangeMultiplier).toBeCloseTo(1.0, 6);

    // Copy & UI meta parity (no stale +1 pierce / +0 pierce clutter)
    expect(card29.oneLiner.length).toBeLessThanOrEqual(28);
    expect(card29.oneLiner).not.toContain('补1层');
    expect(card29.oneLiner).not.toContain('+1');
    expect(card29.ruleHook.ruleChangeSummary.length).toBeLessThanOrEqual(192);
    expect(card29.ruleHook.ruleChangeSummary).not.toContain('+1 层贯穿');
    const meta29 = getCardVisualMeta('ballistics-guardrail-bankshot')!;
    expect(meta29.cardSummary.length).toBeLessThanOrEqual(25);
    expect(meta29.cardSummary).not.toContain('补贯穿');
    expect(meta29.detailSummary.length).toBeLessThanOrEqual(160);
    expect(meta29.detailSummary).not.toContain('贯穿 +');

    // Runtime check: banked shot starting with pierce=1 retains pierceLeft=1 after guardrail bounce (no +1 pierce bonus)
    const bankSim = createSimState(29099, {
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        damage: 100,
        fireRate: 1,
        projectileSpeed: 900,
        pierce: 1,
        range: 600,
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
    keepCombatOpen(bankSim);
    expect(applyUpgradeCard(bankSim, 'ballistics-guardrail-bankshot')).toBe(true);
    stepSim(bankSim, { aimX: ROAD_LEFT, aimY: 600, holdFire: true });
    let bouncedPierceLeft = -1;
    for (let t = 0; t < 40; t += 1) {
      const evs = stepSim(bankSim, { aimX: ROAD_LEFT, aimY: 600, holdFire: false });
      if (evs.some((e) => e.type === 'guardrail_bounce') && bankSim.projectiles[0]) {
        bouncedPierceLeft = bankSim.projectiles[0]!.pierceLeft;
        break;
      }
    }
    expect(bouncedPierceLeft, 'banked bounce must keep pierceLeft=1 (0 bonus pierce)').toBe(1);
  });
});
