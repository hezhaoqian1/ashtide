import { describe, expect, it } from 'vitest';
import { EXPANSION_ASHLING_BY_ID } from '../src/data/ashlingsExpansion.ts';
import { CARD_BY_ID, UPGRADE_CARDS } from '../src/data/cards.ts';
import {
  ALL_CARD_BY_ID,
  ALL_UPGRADE_CARDS,
  BATCH3A_CARD_BY_ID,
  BATCH3B_CARD_BY_ID,
  BATCH4B1_CARD_BY_ID,
  BATCH4B1_EXPANSION_CARDS,
  BATCH4B1_VISUAL_META_BY_ID,
  BATCH4B2_CARD_BY_ID,
  EXPANSION_CARD_BY_ID,
  EXPANSION_UPGRADE_CARDS,
  getCardVisualMeta,
  type AnyUpgradeCardDef,
} from '../src/data/cardsExpansion.ts';
import { ASHLING_BY_ID } from '../src/data/enemies.ts';
import { TURRETS, TURRET_BY_ID } from '../src/data/turrets.ts';
import {
  ALL_IMPLEMENTED_UPGRADE_CARDS,
  ARMOR_MITIGATION_SCALE,
  DEFAULT_ASHER_SPEC,
  DEFAULT_TURRET_SPEC,
  DEFENSE_LINE_Y,
  EXPANSION_IMPLEMENTED_CARDS,
  FIXED_DT,
  ROAD_TO_WORLD_SCALE,
  TURRET_X,
  TURRET_Y,
  applyFieldTuning,
  applyUpgradeCard,
  beginTide,
  createSimState,
  getDefaultTideConfig,
  hashSimState,
  makeAsherSpecFromDef,
  spawnAsherFromSpec,
  stepSim,
  turretDefToCreateSimOptions,
  type ArcChainEvent,
  type Asher,
  type EmergencyBulkheadEvent,
  type HitEvent,
  type OverheatEvent,
  type SimEvent,
  type SimState,
  type ThermalShieldCapacitorEvent,
  type TideConfig,
  type TurretHitEvent,
  type VolatileAshfallBlastEvent,
} from '../src/sim/index.ts';

const BATCH4B1_IDS = [
  'tide-volatile-ashfall',
  'tide-storm-pylon-surge',
  'survival-thermal-shield-capacitor',
] as const;

const STAGED_POOL_WITH_4B1: readonly AnyUpgradeCardDef[] = [
  ...ALL_UPGRADE_CARDS,
  ...BATCH4B1_EXPANSION_CARDS,
];

const emptyTideProvider = (tide: number): TideConfig => ({
  tide,
  name: `B4B1第${tide}潮`,
  isBossTide: false,
  intermissionTicks: 0,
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

const makeAsher = (overrides: Partial<Asher> & { readonly id: number }): Asher => ({
  kind: 'ash-dragger',
  name: '痂灰蠕者',
  archetype: 'crawler',
  x: TURRET_X,
  y: 420,
  vx: 0,
  vy: 0,
  radius: 14,
  hp: 500,
  maxHp: 500,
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
});

function initSim(s: SimState, tide: number): SimState {
  s.tide = tide;
  s.tideState.totalToSpawn = 999;
  s.tideState.pendingSpawns = [
    {
      spawnAtTick: 999_999,
      spec: { ...DEFAULT_ASHER_SPEC, maxHp: 100, speed: 0 },
      laneX: TURRET_X,
    },
  ];
  return s;
}

const makeSim = (
  seed: number,
  spec: Partial<typeof DEFAULT_TURRET_SPEC> = {},
  tide = 3,
  maxHp = 5000,
): SimState =>
  initSim(
    createSimState(seed, {
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        spreadRad: 0,
        heatSpreadRad: 0,
        critChance: 0,
        ...spec,
      },
      maxHp,
      enableUpgrades: false,
      upgradeCards: STAGED_POOL_WITH_4B1,
      tideProvider: emptyTideProvider,
    }),
    tide,
  );

describe('Batch 4B-1 staged expansion cards (#41, #48, #54)', () => {
  it('keeps #41/#48/#54 staged outside live 50-card pool, exposes BATCH4B1_* exports & getCardVisualMeta fallback, passes copy redlines & purity gates', () => {
    expect(EXPANSION_UPGRADE_CARDS.length).toBe(30);
    expect(EXPANSION_IMPLEMENTED_CARDS.length).toBe(30);
    expect(ALL_UPGRADE_CARDS.length).toBe(UPGRADE_CARDS.length + 30);
    expect(ALL_IMPLEMENTED_UPGRADE_CARDS.length).toBe(50);

    expect(BATCH4B1_EXPANSION_CARDS.map((c) => c.id)).toEqual([...BATCH4B1_IDS]);
    for (const id of BATCH4B1_IDS) {
      expect(EXPANSION_CARD_BY_ID[id]).toBeUndefined();
      expect(ALL_CARD_BY_ID[id]).toBeUndefined();
      expect(BATCH4B1_CARD_BY_ID[id]).toBeDefined();
      expect(BATCH4B1_VISUAL_META_BY_ID[id]).toBeDefined();
      expect(getCardVisualMeta(id)).toBe(BATCH4B1_VISUAL_META_BY_ID[id]);
    }

    // 98-key CardModifiers preserved (post-#288 Core Slice H salvageHullHealMaxPerTide/UsedInTide)
    const base = createSimState(481001);
    expect(Object.keys(base.cardMods).length).toBe(98);
    expect(base.expansionMods).toBeUndefined();

    const forbidden =
      /僵尸|丧尸|波次|(?<![a-z])zombies?(?![a-z])|(?<![a-z])plants?(?![a-z])|(?<![a-z])zergs?(?![a-z])|(?<![a-z])waves?(?![a-z])|(?<![a-z])nextWave(?![a-z])|(?<![a-z])boss(?:es)?(?![a-z])|(?<![a-z])DPS(?![a-z])/iu;
    const devCopyRe =
      /\(\s*\d+\s*,\s*\d+\s*\)|x\s*[∈=]|y\s*[∈=]|px|单位|路宽|路距|距内|\d+u\b|max\(|min\(|√/i;
    const allKnown = {
      ...CARD_BY_ID,
      ...EXPANSION_CARD_BY_ID,
      ...BATCH3A_CARD_BY_ID,
      ...BATCH3B_CARD_BY_ID,
      ...BATCH4B1_CARD_BY_ID,
      ...BATCH4B2_CARD_BY_ID,
    };

    for (const id of BATCH4B1_IDS) {
      const card = BATCH4B1_CARD_BY_ID[id]!;
      const meta = getCardVisualMeta(id)!;
      expect(card.oneLiner.length).toBeLessThanOrEqual(28);
      expect(card.ruleHook.ruleChangeSummary.length).toBeLessThanOrEqual(192);
      expect(card.ruleHook.playstyleShift.trim().length).toBeGreaterThanOrEqual(12);
      expect(meta.cardSummary.length).toBeLessThanOrEqual(25);
      expect(meta.detailSummary.length).toBeLessThanOrEqual(165);
      expect(/\d/.test(meta.cardSummary)).toBe(false);
      for (const fs of [14, 13] as const) {
        expect(meta.cardSummary.length % Math.floor(410 / fs) === 1).toBe(false);
      }
      expect(devCopyRe.test(meta.cardSummary) || devCopyRe.test(meta.detailSummary)).toBe(false);
      const allCopy = `${card.name} ${card.oneLiner} ${card.ruleHook.ruleChangeSummary} ${card.ruleHook.playstyleShift} ${card.ruleHook.tradeoffSummary} ${meta.cardSummary} ${meta.detailSummary}`;
      expect(forbidden.test(allCopy)).toBe(false);
      expect(meta.synergyPartnerIds.length).toBeGreaterThanOrEqual(2);
      for (const pid of meta.synergyPartnerIds) {
        const partner = allKnown[pid]!;
        expect(partner).toBeDefined();
        expect(
          card.draftPolicy.exclusiveGroup !== undefined &&
            card.draftPolicy.exclusiveGroup === partner.draftPolicy.exclusiveGroup,
        ).toBe(false);
        expect(card.draftPolicy.conflictsWithCardIds?.includes(pid) ?? false).toBe(false);
        expect(partner.draftPolicy.conflictsWithCardIds?.includes(id) ?? false).toBe(false);
        const exA = card.draftPolicy.excludedTurrets ?? [];
        const exB = partner.draftPolicy.excludedTurrets ?? [];
        expect(TURRETS.some((t) => !exA.includes(t.id) && !exB.includes(t.id))).toBe(true);
      }
    }

    // Metadata parity with docs/CARDS.md
    const c41 = BATCH4B1_CARD_BY_ID['tide-volatile-ashfall']!;
    expect(c41.category).toBe('tide');
    expect(c41.archetype).toBe('blast');
    expect(c41.rarity).toBe('relic');
    expect(c41.draftPolicy.minTide).toBe(3);
    expect(c41.draftPolicy.powerBudget).toBe(7);
    expect(c41.draftPolicy.excludedTurrets).toEqual(['mawbore']);

    const c48 = BATCH4B1_CARD_BY_ID['tide-storm-pylon-surge']!;
    expect(c48.category).toBe('tide');
    expect(c48.archetype).toBe('chain');
    expect(c48.rarity).toBe('rare');
    expect(c48.draftPolicy.minTide).toBe(3);
    expect(c48.draftPolicy.powerBudget).toBe(6);
    expect(c48.draftPolicy.excludedTurrets).toEqual(['mawbore']);

    const c54 = BATCH4B1_CARD_BY_ID['survival-thermal-shield-capacitor']!;
    expect(c54.category).toBe('survival');
    expect(c54.archetype).toBe('shield');
    expect(c54.rarity).toBe('common');
    expect(c54.draftPolicy.minTide).toBe(1);
    expect(c54.draftPolicy.powerBudget).toBe(5);
    expect(c54.draftPolicy.excludedTurrets).toEqual([]);
    expect(c54.draftPolicy.exclusiveGroup).toBe('overheat_stance');

    // 20-card baseline hashSimState zero-drift invariant (identical to audit-p0)
    const baseA = createSimState(8701, { enableUpgrades: false, includeExpansionCards: false });
    const baseB = createSimState(8701, { enableUpgrades: false, includeExpansionCards: false });
    for (let t = 0; t < 180; t += 1) {
      stepSim(baseA, { aimX: TURRET_X, aimY: 420, holdFire: true, throttleTier: 1 });
      stepSim(baseB, { aimX: TURRET_X, aimY: 420, holdFire: true, throttleTier: 1 });
    }
    expect(baseA.expansionMods).toBeUndefined();
    expect(hashSimState(baseA)).toBe('c52b33b6');
    expect(hashSimState(baseA)).toBe(hashSimState(baseB));
    for (const a of baseA.ashers) {
      expect(a.isVolatileAshfall).toBeUndefined();
    }
  });

  // =========================================================================
  // #41 tide-volatile-ashfall (硝灰爆燃潮)
  // =========================================================================
  describe('#41 tide-volatile-ashfall', () => {
    it('excludes mawbore and marks every 7th non-mite non-boss spawn with 1.25x HP and 1.15x speed while skipping mites, offspring, and bosses', () => {
      const mawSim = initSim(
        createSimState(4101, {
          ...turretDefToCreateSimOptions(TURRET_BY_ID.mawbore),
          enableUpgrades: false,
          upgradeCards: STAGED_POOL_WITH_4B1,
          tideProvider: emptyTideProvider,
        }),
        4,
      );
      expect(applyUpgradeCard(mawSim, 'tide-volatile-ashfall')).toBe(false);

      const sim = makeSim(4102, {}, 3);
      expect(applyUpgradeCard(sim, 'tide-volatile-ashfall')).toBe(true);
      expect(sim.expansionMods?.volatileAshfallSpawnCounter).toBe(0);

      const crawlerSpec = { ...DEFAULT_ASHER_SPEC, id: 'ash-dragger', maxHp: 100, speed: 50 };
      const miteSpec = makeAsherSpecFromDef(ASHLING_BY_ID['ash-mite']!, 1);
      const bossSpec = { ...DEFAULT_ASHER_SPEC, id: 'tidebringer-test', maxHp: 500, speed: 30, isBoss: true };
      const events: SimEvent[] = [];

      // Spawns 1..6: not marked
      for (let i = 0; i < 6; i += 1) {
        const a = spawnAsherFromSpec(sim, crawlerSpec, TURRET_X, events, 300);
        expect(a.isVolatileAshfall).toBeUndefined();
        expect(a.maxHp).toBe(100);
        expect(a.speed).toBe(50);
      }
      expect(sim.expansionMods?.volatileAshfallSpawnCounter).toBe(6);

      // Mite, split-offspring, and boss MUST be skipped and not increment counter
      const mite = spawnAsherFromSpec(sim, miteSpec, TURRET_X, events, 300);
      expect(mite.isVolatileAshfall).toBeUndefined();
      const offspring = spawnAsherFromSpec(sim, crawlerSpec, TURRET_X, events, 300, false, false, undefined, true);
      expect(offspring.isVolatileAshfall).toBeUndefined();
      expect(offspring.maxHp).toBe(100);
      const boss = spawnAsherFromSpec(sim, bossSpec, TURRET_X, events, 300);
      expect(boss.isVolatileAshfall).toBeUndefined();
      expect(boss.maxHp).toBe(500);
      expect(sim.expansionMods?.volatileAshfallSpawnCounter).toBe(6);

      // 7th eligible spawn -> marked volatile with 1.25x maxHp, hp=maxHp, 1.15x speed & vy
      const hBefore7 = hashSimState(sim);
      const seventh = spawnAsherFromSpec(sim, crawlerSpec, TURRET_X, events, 300);
      expect(seventh.isVolatileAshfall).toBe(true);
      expect(seventh.maxHp).toBe(125);
      expect(seventh.hp).toBe(125);
      expect(seventh.speed).toBeCloseTo(57.5, 4);
      expect(seventh.vy).toBeCloseTo(57.5, 4);
      expect(sim.expansionMods?.volatileAshfallSpawnCounter).toBe(7);
      expect(hashSimState(sim)).not.toBe(hBefore7);

      // Spawns 8..13 unmarked, 14th marked
      for (let i = 0; i < 6; i += 1) {
        expect(spawnAsherFromSpec(sim, crawlerSpec, TURRET_X, events, 300).isVolatileAshfall).toBeUndefined();
      }
      const fourteenth = spawnAsherFromSpec(sim, crawlerSpec, TURRET_X, events, 300);
      expect(fourteenth.isVolatileAshfall).toBe(true);
      expect(sim.expansionMods?.volatileAshfallSpawnCounter).toBe(14);

      // Conditional hash sensitivity on volatile flag and counter
      const hMarked = hashSimState(sim);
      fourteenth.isVolatileAshfall = false;
      const hFalse = hashSimState(sim);
      fourteenth.isVolatileAshfall = undefined;
      expect(hashSimState(sim)).toBe(hFalse);
      expect(hMarked).not.toBe(hFalse);
    });

    it('far kill (>150u from defense line) detonates 85u (63.75px) AoE for 46*(1+tuning) dmg with 25% shred, shrapnelDepth=2, and safe chain detonation', () => {
      const sim = makeSim(
        4103,
        { damage: 50, fireRate: 10, pierce: 0, projectileSpeed: 40_000, knockback: 0, coolRate: 100 },
        3,
        500,
      );
      expect(applyUpgradeCard(sim, 'tide-volatile-ashfall')).toBe(true);
      // Equip #10 corpse shrapnel to prove shrapnelDepth=2 blocks secondary shrapnel cascades
      expect(applyUpgradeCard(sim, 'ballistics-shrapnel-deathburst')).toBe(true);
      // Apply 5 stacks of barrel rifling (+7% tuningDamageBonus) to confirm scaling
      for (let s = 0; s < 5; s += 1) {
        expect(applyFieldTuning(sim, 'tuning-barrel-rifling')).toBe(true);
      }
      const tuningMult = 1 + sim.cardMods.tuningDamageBonus;
      expect(tuningMult).toBeCloseTo(1.07, 4);

      const farY = 400; // DEFENSE_LINE_Y (820) - 400 = 420px > 112.5px
      const blastRadiusPx = 85 * ROAD_TO_WORLD_SCALE; // 63.75px

      const volatile = makeAsher({
        id: 501, x: TURRET_X, y: farY, hp: 20, maxHp: 125, isVolatileAshfall: true,
      });
      // Armored neighbor inside 63.75px + 14px = 77.75px (dist = 68px, outside #10 corpse shrapnel radius)
      const armoredNeighbor = makeAsher({
        id: 502, x: TURRET_X + 68, y: farY, hp: 500, maxHp: 500, armor: 100, hardness: 0.8,
      });
      // Fragile neighbor inside radius that dies to AoE (shrapnelDepth=2 must NOT cascade to bystander!)
      const fragileNeighbor = makeAsher({
        id: 503, x: TURRET_X - 55, y: farY, hp: 10, maxHp: 200,
      });
      // Bystander right next to fragileNeighbor, outside volatile's 85u radius (dist from volatile = 95 > 77.75, dist from fragile = 40px)
      const outsideBystander = makeAsher({
        id: 504, x: TURRET_X - 95, y: farY, hp: 300, maxHp: 300,
      });
      sim.ashers.push(volatile, armoredNeighbor, fragileNeighbor, outsideBystander);

      const hpBefore = sim.hp;
      const evs = stepSim(sim, { aimX: TURRET_X, aimY: farY, holdFire: true });
      const blastEv = evs.find(
        (e): e is VolatileAshfallBlastEvent => e.type === 'volatile_ashfall_blast' && e.targetId === 501,
      );
      expect(blastEv).toBeDefined();
      expect(blastEv!.hitTurret).toBe(false);
      expect(blastEv!.radiusPx).toBeCloseTo(blastRadiusPx, 2);
      expect(blastEv!.damage).toBeCloseTo(46 * tuningMult, 1);
      expect(blastEv!.hitCount).toBe(2);

      // Turret took ZERO damage from far kill
      expect(sim.hp).toBe(hpBefore);

      // Verify exact 25% armor shred on armoredNeighbor (armor=100, effectiveArmor = 100 * (1 - 0.25) = 75)
      const expectedDmg =
        (46 * tuningMult) * (ARMOR_MITIGATION_SCALE / (ARMOR_MITIGATION_SCALE + 100 * (1 - 0.25)));
      const neighborHit = evs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === 502);
      expect(neighborHit).toBeDefined();
      expect(neighborHit!.isCrit).toBe(false);
      expect(500 - armoredNeighbor.hp).toBeCloseTo(expectedDmg, 1);

      // Fragile neighbor died, bystander outside radius took ZERO damage (proving radius + shrapnelDepth=2!)
      expect(fragileNeighbor.hp).toBeLessThanOrEqual(0);
      expect(outsideBystander.hp).toBe(300);

      // Chain detonation safety: two volatile ashers killing each other at >150u never infinitely recurse
      const chainSim = makeSim(
        4104,
        { damage: 50, fireRate: 10, pierce: 0, projectileSpeed: 40_000, knockback: 0, coolRate: 100 },
        3,
        500,
      );
      expect(applyUpgradeCard(chainSim, 'tide-volatile-ashfall')).toBe(true);
      const vA = makeAsher({ id: 601, x: TURRET_X, y: 400, hp: 20, maxHp: 125, isVolatileAshfall: true });
      const vB = makeAsher({ id: 602, x: TURRET_X + 55, y: 400, hp: 40, maxHp: 125, isVolatileAshfall: true });
      const vC = makeAsher({ id: 603, x: TURRET_X + 105, y: 400, hp: 300, maxHp: 300 });
      chainSim.ashers.push(vA, vB, vC);
      const chainEvs = stepSim(chainSim, { aimX: TURRET_X, aimY: 400, holdFire: true });
      const blasts = chainEvs.filter((e): e is VolatileAshfallBlastEvent => e.type === 'volatile_ashfall_blast');
      expect(blasts.length).toBe(2);
      expect(vA.hp).toBeLessThanOrEqual(0);
      expect(vB.hp).toBeLessThanOrEqual(0);
      // 19c2610b hardening: hop 1 decays 0.75x (46 * 0.75 = 34.5)
      expect(vC.hp).toBeCloseTo(300 - 46 * 0.75, 1);

      // 19c2610b P1 regression: <=4 detonations per trigger, Boss cap 2*46*(1+tuning)=92, secondary hop NEVER self-damages turret
      const capSim = makeSim(
        4110,
        { damage: 50, fireRate: 10, pierce: 0, projectileSpeed: 40_000, knockback: 0, coolRate: 100 },
        3,
        500,
      );
      expect(applyUpgradeCard(capSim, 'tide-volatile-ashfall')).toBe(true);
      const boss = makeAsher({ id: 620, x: TURRET_X, y: 400, hp: 5000, maxHp: 5000, isBoss: true, entranceComplete: true });
      capSim.ashers.push(boss);
      for (let i = 0; i < 6; i += 1) {
        capSim.ashers.push(
          makeAsher({ id: 621 + i, x: TURRET_X + (i - 2) * 18, y: 430, hp: 20, maxHp: 125, isVolatileAshfall: true }),
        );
      }
      const capEvs = stepSim(capSim, { aimX: TURRET_X - 36, aimY: 430, holdFire: true });
      const capBlasts = capEvs.filter((e): e is VolatileAshfallBlastEvent => e.type === 'volatile_ashfall_blast');
      expect(capBlasts.length).toBeLessThanOrEqual(4);
      expect(5000 - boss.hp).toBeLessThanOrEqual(92 + 0.01);

      // Far kill chaining into a near-line volatile asher MUST NOT inflict 26 self-damage on turret
      const safeSim = makeSim(
        4111,
        { damage: 50, fireRate: 10, pierce: 0, projectileSpeed: 40_000, knockback: 0, coolRate: 100 },
        3,
        100,
      );
      expect(applyUpgradeCard(safeSim, 'tide-volatile-ashfall')).toBe(true);
      const farV = makeAsher({ id: 631, x: TURRET_X, y: DEFENSE_LINE_Y - 130, hp: 20, maxHp: 125, isVolatileAshfall: true });
      const nearV = makeAsher({ id: 632, x: TURRET_X + 40, y: DEFENSE_LINE_Y - 80, hp: 20, maxHp: 125, isVolatileAshfall: true });
      safeSim.ashers.push(farV, nearV);
      stepSim(safeSim, { aimX: TURRET_X, aimY: farV.y, holdFire: true });
      expect(farV.hp).toBeLessThanOrEqual(0);
      expect(nearV.hp).toBeLessThanOrEqual(0);
      expect(safeSim.hp).toBe(100);
    });

    it('near kill (<=150u = 112.5px) and breach deal 26 external blast damage routed through barrier, #14 ablation, and #53 emergency bulkhead', () => {
      // 1. Exact boundary y = DEFENSE_LINE_Y - 112.5 (150u) -> near-line blast hits turret for 26 (absorbed by barrier first)
      const simNear = makeSim(
        4105,
        { damage: 50, fireRate: 10, pierce: 0, projectileSpeed: 12_000, knockback: 0, coolRate: 100 },
        3,
        100,
      );
      expect(applyUpgradeCard(simNear, 'tide-volatile-ashfall')).toBe(true);
      simNear.cardMods.ventBarrierMax = 60;
      simNear.cardMods.ventBarrierHp = 15;
      const nearBoundary = makeAsher({
        id: 701,
        x: TURRET_X,
        y: DEFENSE_LINE_Y - 150 * ROAD_TO_WORLD_SCALE, // 707.5px exact
        hp: 20,
        maxHp: 125,
        isVolatileAshfall: true,
      });
      const nearbyAsher = makeAsher({ id: 702, x: TURRET_X + 40, y: DEFENSE_LINE_Y - 112.5, hp: 300, maxHp: 300 });
      simNear.ashers.push(nearBoundary, nearbyAsher);
      const nearEvs = stepSim(simNear, { aimX: TURRET_X, aimY: nearBoundary.y, holdFire: true });
      const nearBlast = nearEvs.find((e): e is VolatileAshfallBlastEvent => e.type === 'volatile_ashfall_blast');
      expect(nearBlast?.hitTurret).toBe(true);
      expect(nearBlast?.damage).toBe(26);
      // 15 absorbed by barrier, remaining 11 hit hull (100 -> 89); neighbor untouched (no far AoE!)
      expect(simNear.cardMods.ventBarrierHp).toBe(0);
      expect(simNear.hp).toBe(89);
      expect(nearbyAsher.hp).toBe(300);

      // 2. #14 ablation plate (aegisReady) blocks near-line volatile kill blast completely
      const simAegis = makeSim(
        4106,
        { damage: 50, fireRate: 10, pierce: 0, projectileSpeed: 12_000, knockback: 0, coolRate: 100 },
        3,
        100,
      );
      expect(applyUpgradeCard(simAegis, 'tide-volatile-ashfall')).toBe(true);
      expect(applyUpgradeCard(simAegis, 'survival-ablative-plates')).toBe(true);
      expect(simAegis.cardMods.aegisReady).toBe(true);
      simAegis.ashers.push(
        makeAsher({ id: 703, x: TURRET_X, y: DEFENSE_LINE_Y - 50, hp: 20, maxHp: 115, isVolatileAshfall: true }),
      );
      const aegisEvs = stepSim(simAegis, { aimX: TURRET_X, aimY: DEFENSE_LINE_Y - 50, holdFire: true });
      expect(simAegis.hp).toBe(simAegis.maxHp);
      expect(simAegis.cardMods.aegisReady).toBe(false);
      expect(aegisEvs.some((e): e is TurretHitEvent => e.type === 'turret_hit' && e.blockedByAegis === true)).toBe(true);

      // 3. #53 emergency bulkhead saves fatal near-line volatile blast at 1 HP (never bypassed!)
      const simBulkhead = makeSim(
        4107,
        { damage: 50, fireRate: 10, pierce: 0, projectileSpeed: 12_000, knockback: 0, coolRate: 100 },
        5,
        100,
      );
      expect(applyUpgradeCard(simBulkhead, 'tide-volatile-ashfall')).toBe(true);
      expect(applyUpgradeCard(simBulkhead, 'survival-emergency-bulkhead')).toBe(true);
      simBulkhead.hp = 10;
      simBulkhead.ashers.push(
        makeAsher({ id: 704, x: TURRET_X, y: DEFENSE_LINE_Y - 40, hp: 20, maxHp: 115, isVolatileAshfall: true }),
      );
      const bhEvs = stepSim(simBulkhead, { aimX: TURRET_X, aimY: DEFENSE_LINE_Y - 40, holdFire: true });
      expect(simBulkhead.hp).toBe(1);
      expect(simBulkhead.phase).toBe('combat');
      expect(bhEvs.some((e): e is EmergencyBulkheadEvent => e.type === 'emergency_bulkhead')).toBe(true);

      // 4. Breach path: volatile asher crossing defenseLineY settles contact breach & volatile external blast separately
      //    (861d38c6 #2 P1: matches <=150u kill path for #13 Aegis & #52 Trench Baffle AND logs scaled incomingMult damage)
      const simBreach = makeSim(4108, {}, 3, 100);
      expect(applyUpgradeCard(simBreach, 'tide-volatile-ashfall')).toBe(true);
      simBreach.cardMods.ventBarrierMax = 60;
      simBreach.cardMods.ventBarrierHp = 10;
      simBreach.ashers.push(
        makeAsher({
          id: 705,
          x: TURRET_X,
          y: DEFENSE_LINE_Y - 1,
          speed: 120,
          vy: 120,
          contactDamage: 5,
          hp: 115,
          maxHp: 115,
          isVolatileAshfall: true,
        }),
      );
      const breachEvs = stepSim(simBreach, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const breachBlast = breachEvs.find((e): e is VolatileAshfallBlastEvent => e.type === 'volatile_ashfall_blast' && e.hitTurret);
      expect(breachBlast).toBeDefined();
      expect(breachBlast!.damage).toBe(26);
      // 5 contact + 26 volatile = 31 total; 10 absorbed by barrier -> 21 hull loss (100 -> 79)
      expect(simBreach.cardMods.ventBarrierHp).toBe(0);
      expect(simBreach.hp).toBe(79);

      // 861d38c6 #2 P1 regression: with #52 trench baffle (0.72x melee), breach contact is reduced (10 -> 7.2)
      // while volatile blast remains full non-melee 26 (identical to <=150u kill), and incomingMult scales event damage!
      const simBaffleBreach = makeSim(4109, {}, 3, 100);
      expect(applyUpgradeCard(simBaffleBreach, 'tide-volatile-ashfall')).toBe(true);
      expect(applyUpgradeCard(simBaffleBreach, 'survival-trench-baffle')).toBe(true);
      simBaffleBreach.cardMods.incomingDamageMultiplier = 1.5;
      simBaffleBreach.ashers.push(
        makeAsher({
          id: 706,
          x: TURRET_X,
          y: DEFENSE_LINE_Y - 1,
          speed: 120,
          vy: 120,
          contactDamage: 10,
          hp: 125,
          maxHp: 125,
          isVolatileAshfall: true,
        }),
      );
      const baffleEvs = stepSim(simBaffleBreach, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const baffleBlast = baffleEvs.find((e): e is VolatileAshfallBlastEvent => e.type === 'volatile_ashfall_blast' && e.hitTurret);
      expect(baffleBlast?.damage).toBeCloseTo(39, 2); // 26 * 1.5 scaled!
      // Breach melee: 10 * 1.5 * 0.72 = 10.8; Volatile non-melee blast: 26 * 1.5 = 39 -> total 49.8 (100 - 49.8 = 50.2)
      expect(simBaffleBreach.hp).toBeCloseTo(100 - 10.8 - 39, 1);
    });
  });

  // =========================================================================
  // #48 tide-storm-pylon-surge (雷暴压境潮)
  // =========================================================================
  describe('#48 tide-storm-pylon-surge', () => {
    it('excludes mawbore, adds +3 spitters ONLY on tide >= 3, and extends spitter range by +40u (+30px) clamped below turret range', () => {
      const mawSim = initSim(
        createSimState(4801, {
          ...turretDefToCreateSimOptions(TURRET_BY_ID.mawbore),
          enableUpgrades: false,
          upgradeCards: STAGED_POOL_WITH_4B1,
          tideProvider: emptyTideProvider,
        }),
        4,
      );
      expect(applyUpgradeCard(mawSim, 'tide-storm-pylon-surge')).toBe(false);

      // Compare Tide 1, Tide 2, Tide 3 spitter counts with & without #48
      for (const tide of [1, 2, 3, 4]) {
        const ctrl = createSimState(4802 + tide, {
          ...turretDefToCreateSimOptions(TURRET_BY_ID.ashrain),
          enableUpgrades: false,
          upgradeCards: STAGED_POOL_WITH_4B1,
          tideProvider: getDefaultTideConfig,
        });
        const card = createSimState(4802 + tide, {
          ...turretDefToCreateSimOptions(TURRET_BY_ID.ashrain),
          enableUpgrades: false,
          upgradeCards: STAGED_POOL_WITH_4B1,
          tideProvider: getDefaultTideConfig,
        });
        card.tide = 3;
        expect(applyUpgradeCard(card, 'tide-storm-pylon-surge')).toBe(true);

        beginTide(ctrl, tide, [], getDefaultTideConfig);
        beginTide(card, tide, [], getDefaultTideConfig);
        const ctrlSpitters = ctrl.tideState.pendingSpawns.filter((p) => p.spec.archetype === 'spitter').length;
        const cardSpitters = card.tideState.pendingSpawns.filter((p) => p.spec.archetype === 'spitter').length;
        expect(cardSpitters - ctrlSpitters).toBe(tide >= 3 ? 3 : 0);
        expect(card.tideState.totalToSpawn - ctrl.tideState.totalToSpawn).toBe(tide >= 3 ? 3 : 0);
      }

      // Range boost +40u (+30px) on long-range turret (ashrain range=860)
      const longSim = initSim(
        createSimState(4810, {
          ...turretDefToCreateSimOptions(TURRET_BY_ID.ashrain),
          enableUpgrades: false,
          upgradeCards: STAGED_POOL_WITH_4B1,
          tideProvider: emptyTideProvider,
        }),
        3,
      );
      expect(applyUpgradeCard(longSim, 'tide-storm-pylon-surge')).toBe(true);
      const spitterSpec = makeAsherSpecFromDef(ASHLING_BY_ID['ember-spitter']!, 1); // base stopRange = 660*0.75 = 495px
      const hexerSpec = makeAsherSpecFromDef(EXPANSION_ASHLING_BY_ID['scorch-hexer']!, 1); // base stopRange = 540*0.75 = 405px
      const spitter = spawnAsherFromSpec(longSim, spitterSpec, TURRET_X, []);
      const hexer = spawnAsherFromSpec(longSim, hexerSpec, TURRET_X + 40, []);
      expect(spitter.stopRange).toBeCloseTo(495 + 30, 4);
      expect(hexer.stopRange).toBeCloseTo(405 + 30, 4);

      // Diagonal corner-clamping: turret range=590 -> halfRoad = 220 - r (206), cornerReach = sqrt(590^2 - 206^2) - 40 - 12
      const tightSim = makeSim(4811, { range: 590 }, 3);
      expect(applyUpgradeCard(tightSim, 'tide-storm-pylon-surge')).toBe(true);
      const clampedSpitter = spawnAsherFromSpec(tightSim, spitterSpec, TURRET_X, []);
      const halfRoad = (tightSim.world.roadRight - tightSim.world.roadLeft) * 0.5 - spitterSpec.radius;
      const expectedCornerCap = Math.sqrt(590 * 590 - halfRoad * halfRoad) - 40 - 12;
      expect(clampedSpitter.stopRange!).toBeCloseTo(expectedCornerCap, 3);
      expect(clampedSpitter.stopRange!).toBeGreaterThan(495);
      expect(clampedSpitter.stopRange!).toBeLessThan(525);
      const stopY = DEFENSE_LINE_Y - clampedSpitter.stopRange!;
      expect(Math.hypot(halfRoad, TURRET_Y - stopY)).toBeLessThan(tightSim.turret.spec.range!);
    });

    it('triggers non-recursive 3-hop 30*(1+tuning) dmg 25% shred highway storm chain + 6 heat vent on spitter and boss-escort kills', () => {
      const sim = makeSim(
        4820,
        { damage: 60, fireRate: 10, pierce: 0, projectileSpeed: 14_000, knockback: 0, coolRate: 0, heatPerShot: 0 },
        3,
      );
      expect(applyUpgradeCard(sim, 'tide-storm-pylon-surge')).toBe(true);
      expect(applyUpgradeCard(sim, 'ballistics-shrapnel-deathburst')).toBe(true);
      for (let s = 0; s < 5; s += 1) {
        expect(applyFieldTuning(sim, 'tuning-barrel-rifling')).toBe(true);
      }
      const tuningMult = 1 + sim.cardMods.tuningDamageBonus;
      expect(tuningMult).toBeCloseTo(1.07, 4);

      // Place target spitter + 4 alive enemies across the highway (including another fragile spitter to verify non-recursion!)
      const spitter = makeAsher({
        id: 801, kind: 'ember-spitter', archetype: 'spitter', x: TURRET_X, y: 650, hp: 30, maxHp: 30,
      });
      const chainTargets: Asher[] = [
        makeAsher({ id: 802, x: TURRET_X, y: 580, hp: 500, maxHp: 500, armor: 100, hardness: 0.8 }), // hop 1 (armored)
        makeAsher({ id: 803, kind: 'ember-spitter', archetype: 'spitter', x: TURRET_X, y: 510, hp: 20, maxHp: 30 }), // hop 2 (dies -> MUST NOT recurse!)
        makeAsher({ id: 804, x: TURRET_X, y: 440, hp: 500, maxHp: 500 }), // hop 3
        makeAsher({ id: 805, x: TURRET_X, y: 370, hp: 500, maxHp: 500 }), // 4th -> untouched!
      ];
      sim.ashers.push(spitter, ...chainTargets);
      sim.turret.heat = 50;

      const evs = stepSim(sim, { aimX: TURRET_X, aimY: 650, holdFire: true });
      const arcs = evs.filter(
        (e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'storm_pylon',
      );
      expect(arcs.length).toBe(3);
      // Heat vented exactly once (-6: 50 -> 44), proving hop 2 killing spitter 803 did NOT recurse!
      expect(sim.turret.heat).toBeCloseTo(44, 4);

      // Verify hop 0 exact 25% armor shred damage & 0.90x per-hop decay across hop 2
      const expectedArmoredDmg =
        (30 * tuningMult) * (ARMOR_MITIGATION_SCALE / (ARMOR_MITIGATION_SCALE + 100 * (1 - 0.25)));
      expect(500 - chainTargets[0]!.hp).toBeCloseTo(expectedArmoredDmg, 1);
      expect(chainTargets[1]!.hp).toBeLessThanOrEqual(0);
      expect(500 - chainTargets[2]!.hp).toBeCloseTo(30 * Math.pow(0.9, 2) * tuningMult, 1);
      // 4th enemy untouched (max 3 hops + no recursion!)
      expect(chainTargets[3]!.hp).toBe(500);
      // 0.45s (27t) internal cooldown armed
      expect(sim.expansionMods?.stormPylonCooldownTicks).toBe(27);

      // 19c2610b P1 regression: ash-mite boss escort MUST NOT trigger storm chain or heat vent
      const miteEscortSim = makeSim(
        4823,
        { damage: 60, fireRate: 10, pierce: 0, projectileSpeed: 14_000, knockback: 0, coolRate: 0, heatPerShot: 0 },
        3,
      );
      expect(applyUpgradeCard(miteEscortSim, 'tide-storm-pylon-surge')).toBe(true);
      miteEscortSim.ashers.push(
        makeAsher({ id: 921, kind: 'ash-mite', archetype: ASHLING_BY_ID['ash-mite']!.archetype, x: TURRET_X, y: 650, hp: 10, maxHp: 10, summonerBossId: 900 }),
        makeAsher({ id: 922, x: TURRET_X, y: 500, hp: 500, maxHp: 500 }),
      );
      miteEscortSim.turret.heat = 40;
      const miteEvs = stepSim(miteEscortSim, { aimX: TURRET_X, aimY: 650, holdFire: true });
      expect(miteEvs.some((e): e is ArcChainEvent => e.type === 'arc_chain')).toBe(false);
      expect(miteEscortSim.turret.heat).toBe(40);

      // 19c2610b P1 regression: killing spitter while overheated MUST NOT vent overheat heat
      const ohSpitterSim = makeSim(
        4824,
        { damage: 60, fireRate: 10, pierce: 0, projectileSpeed: 900, knockback: 0, coolRate: 0, overheatCoolRate: 0, heatPerShot: 0 },
        3,
      );
      expect(applyUpgradeCard(ohSpitterSim, 'tide-storm-pylon-surge')).toBe(true);
      ohSpitterSim.ashers.push(
        makeAsher({ id: 931, kind: 'ember-spitter', archetype: 'spitter', x: TURRET_X, y: 760, hp: 20, maxHp: 30 }),
        makeAsher({ id: 932, x: TURRET_X, y: 500, hp: 500, maxHp: 500 }),
      );
      // Fire 1 live shot in flight, then overheat turret before impact!
      stepSim(ohSpitterSim, { aimX: TURRET_X, aimY: 760, holdFire: true });
      ohSpitterSim.turret.overheated = true;
      ohSpitterSim.turret.heat = 80;
      const ohEvs: SimEvent[] = [];
      for (let t = 0; t < 15; t += 1) {
        ohEvs.push(...stepSim(ohSpitterSim, { aimX: TURRET_X, aimY: 760, holdFire: false }));
      }
      expect(ohEvs.some((e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'storm_pylon')).toBe(true);
      expect(ohSpitterSim.turret.heat).toBe(80);

      // Also test boss escort kill (`summonerBossId > 0`) triggers storm chain + heat vent
      const escortSim = makeSim(
        4821,
        { damage: 60, fireRate: 10, pierce: 0, projectileSpeed: 14_000, knockback: 0, coolRate: 0, heatPerShot: 0 },
        3,
      );
      expect(applyUpgradeCard(escortSim, 'tide-storm-pylon-surge')).toBe(true);
      const escort = makeAsher({
        id: 901, kind: 'ash-dragger', archetype: 'crawler', x: TURRET_X, y: 650, hp: 30, maxHp: 30, summonerBossId: 900,
      });
      const boss = makeAsher({
        id: 900, kind: 'tidebringer-boss', archetype: 'armored', x: TURRET_X, y: 300, hp: 2000, maxHp: 2000, isBoss: true, entranceComplete: true,
      });
      escortSim.ashers.push(escort, boss);
      escortSim.turret.heat = 20;
      const escortEvs = stepSim(escortSim, { aimX: TURRET_X, aimY: 650, holdFire: true });
      const escortArcs = escortEvs.filter(
        (e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'storm_pylon',
      );
      expect(escortArcs.length).toBe(1);
      expect(boss.hp).toBeCloseTo(2000 - 30, 1);
      expect(escortSim.turret.heat).toBeCloseTo(14, 4);

      // Regular non-spitter, non-escort crawler kill does NOT trigger storm chain or heat vent
      const normSim = makeSim(
        4822,
        { damage: 60, fireRate: 10, pierce: 0, projectileSpeed: 14_000, knockback: 0, coolRate: 0, heatPerShot: 0 },
        3,
      );
      expect(applyUpgradeCard(normSim, 'tide-storm-pylon-surge')).toBe(true);
      normSim.ashers.push(
        makeAsher({ id: 911, x: TURRET_X, y: 650, hp: 30, maxHp: 30 }),
        makeAsher({ id: 912, x: TURRET_X, y: 500, hp: 500, maxHp: 500 }),
      );
      normSim.turret.heat = 40;
      const normEvs = stepSim(normSim, { aimX: TURRET_X, aimY: 650, holdFire: true });
      expect(normEvs.some((e): e is ArcChainEvent => e.type === 'arc_chain')).toBe(false);
      expect(normSim.ashers.find((a) => a.id === 912)!.hp).toBe(500);
      expect(normSim.turret.heat).toBe(40);
    });
  });

  // =========================================================================
  // #54 survival-thermal-shield-capacitor (吸热稳盾槽)
  // =========================================================================
  describe('#54 survival-thermal-shield-capacitor', () => {
    it('enforces exclusiveGroup overheat_stance, applies 0.82x passive cooling, grants 30 barrier on pick/tide start and +10/10s up to 60 cap', () => {
      // Mutual exclusion with #04, #16, #24 (overheat_stance) + #49/#50/#59/#26 (conflictsWithCardIds)
      for (const rivalId of [
        'chassis-overheat-blast',
        'survival-emergency-purge-shield',
        'chassis-furnace-overpressure',
        'survival-aegis-discharge',
        'survival-kinetic-bulwark-slam',
        'survival-weld-drone-bay',
        'chassis-cryo-inversion-core',
      ]) {
        const sA = makeSim(5401, { id: 'ridgebreaker' }, 5);
        expect(applyUpgradeCard(sA, 'survival-thermal-shield-capacitor')).toBe(true);
        expect(applyUpgradeCard(sA, rivalId)).toBe(false);

        const sB = makeSim(5402, { id: 'ridgebreaker' }, 5);
        expect(applyUpgradeCard(sB, rivalId)).toBe(true);
        expect(applyUpgradeCard(sB, 'survival-thermal-shield-capacitor')).toBe(false);
      }

      // Passive cool 0.82x + 30 start barrier + +10 / 10s (600 ticks) up to 60 cap & 30/tide regen cap
      const baseCool = 20;
      const sim = makeSim(5403, { coolRate: baseCool, heatPerShot: 0 }, 1);
      expect(applyUpgradeCard(sim, 'survival-thermal-shield-capacitor')).toBe(true);
      expect(sim.turret.spec.coolRate).toBeCloseTo(baseCool * 0.82, 4);
      expect(sim.cardMods.ventBarrierMax).toBeGreaterThanOrEqual(60);
      expect(sim.cardMods.ventBarrierHp).toBe(30);

      // With zero engageable enemies on highway, periodic barrier timer MUST stay paused at 0
      sim.turret.heat = 50;
      stepSim(sim, { aimX: TURRET_X, aimY: 300, holdFire: false });
      expect(sim.turret.heat).toBeCloseTo(50 - baseCool * 0.82 * FIXED_DT, 6);
      expect(sim.expansionMods?.thermalShieldTimerTicks).toBe(0);

      // Push an active asher WITHOUT firing (idle stall): timer MUST stay paused at 0 (861d38c6 #4 P2 anti-stall!)
      sim.ashers.push(makeAsher({ id: 5499, x: TURRET_X, y: 200, hp: 50000, maxHp: 50000 }));
      stepSim(sim, { aimX: TURRET_X, aimY: 300, holdFire: false });
      expect(sim.expansionMods?.thermalShieldTimerTicks).toBe(0);

      // Fire actively so combat barrier recharge ticks (keep firing periodically within 3s window)
      const stepActive = (s: SimState, ticks: number): void => {
        for (let t = 0; t < ticks; t += 1) {
          stepSim(s, { aimX: TURRET_X + 180, aimY: 200, holdFire: t % 60 === 0 });
        }
      };
      stepActive(sim, 1);
      expect(sim.expansionMods?.thermalShieldTimerTicks).toBe(1);

      // Tick 599 total -> still 30 barrier; tick 600 -> +10 = 40 barrier
      stepActive(sim, 598);
      expect(sim.cardMods.ventBarrierHp).toBe(30);
      expect(sim.expansionMods?.thermalShieldTimerTicks).toBe(599);

      const hBeforeTick600 = hashSimState(sim);
      stepActive(sim, 1);
      expect(sim.cardMods.ventBarrierHp).toBe(40);
      expect(sim.expansionMods?.thermalShieldTimerTicks).toBe(0);
      expect(sim.expansionMods?.thermalShieldRegenUsedInTide).toBe(10);
      expect(hashSimState(sim)).not.toBe(hBeforeTick600);

      // Pause while overheated: timer MUST NOT advance
      sim.turret.overheated = true;
      sim.turret.heat = 100;
      for (let t = 0; t < 10; t += 1) {
        stepSim(sim, { aimX: TURRET_X, aimY: 300, holdFire: false });
      }
      expect(sim.expansionMods?.thermalShieldTimerTicks).toBe(0);
      sim.turret.overheated = false;
      sim.turret.heat = 0;

      // +1200 active ticks -> 50 -> 60 (regenUsed=30); even if barrier drops to 40, per-tide 30 regen cap blocks further regen!
      stepActive(sim, 600);
      expect(sim.cardMods.ventBarrierHp).toBe(50);
      stepActive(sim, 600);
      expect(sim.cardMods.ventBarrierHp).toBe(60);
      expect(sim.expansionMods?.thermalShieldRegenUsedInTide).toBe(30);
      sim.cardMods.ventBarrierHp = 40;
      stepActive(sim, 600);
      expect(sim.cardMods.ventBarrierHp).toBe(40);

      // [f284f719 #3 P0] beginTide MUST preserve banked barrier > 30 (e.g. 50 -> 50) up to 60 cap, and floor up barrier < 30 (5 -> 30)
      sim.cardMods.ventBarrierHp = 50;
      beginTide(sim, 2, [], emptyTideProvider);
      expect(sim.cardMods.ventBarrierHp).toBe(50);

      // beginTide resets timer, per-tide caps, and floors up barrier to 30
      sim.expansionMods!.thermalShieldTimerTicks = 250;
      sim.expansionMods!.thermalShieldCancelsUsedInTide = 2;
      sim.cardMods.ventBarrierHp = 5;
      beginTide(sim, 3, [], emptyTideProvider);
      expect(sim.expansionMods?.thermalShieldTimerTicks).toBe(0);
      expect(sim.expansionMods?.thermalShieldRegenUsedInTide).toBe(0);
      expect(sim.expansionMods?.thermalShieldCancelsUsedInTide).toBe(0);
      expect(sim.cardMods.ventBarrierHp).toBe(30);

      // 19c2610b P2 regression: #54 barrier counts toward #03 redline-adrenaline effective vitality
      const adrSim = makeSim(5409, { fireRate: 5, coolRate: 20, heatPerShot: 5 }, 2, 100);
      expect(applyUpgradeCard(adrSim, 'survival-redline-adrenaline')).toBe(true);
      expect(applyUpgradeCard(adrSim, 'survival-thermal-shield-capacitor')).toBe(true);
      adrSim.hp = 50;
      adrSim.cardMods.ventBarrierHp = 50; // 50 hull + 50 barrier = 100 effective HP -> 0% missing -> fireRate = 5.0
      adrSim.turret.fireCooldown = 0;
      stepSim(adrSim, { aimX: TURRET_X, aimY: 300, holdFire: true, throttleTier: 1 });
      const cdWithBarrier = adrSim.turret.fireCooldown;
      adrSim.cardMods.ventBarrierHp = 0; // 50 hull + 0 barrier = 50% missing -> adrenaline active -> faster fireRate!
      adrSim.turret.fireCooldown = 0;
      stepSim(adrSim, { aimX: TURRET_X, aimY: 300, holdFire: true, throttleTier: 1 });
      expect(adrSim.turret.fireCooldown).toBeLessThan(cdWithBarrier);
    });

    it('consumes barrier on overheat: <40 trims lock by 0.035s/pt, >=40 cancels overheat and resets heat to 55%, even alongside #49/#50', () => {
      const measureOverheatTicks = (
        barrierHp: number,
        companionBarrierCard?: 'survival-aegis-discharge' | 'survival-kinetic-bulwark-slam',
      ): {
        readonly enteredOverheat: boolean;
        readonly unlockTicks: number;
        readonly heatAfterTrigger: number;
        readonly barrierAfterTrigger: number;
        readonly capEvent: ThermalShieldCapacitorEvent | undefined;
        readonly overheatEvents: OverheatEvent[];
      } => {
        const sim = makeSim(
          5410,
          {
            maxHeat: 100,
            heatPerShot: 20,
            coolRate: 0, // isolate exact heat & overheat cooling math
            overheatCoolRate: 30, // exact 0.5 heat/tick -> 75 / 0.5 = 150 ticks normal lock
            overheatUnlockRatio: 0.25,
            fireRate: 10,
          },
          3,
        );
        if (companionBarrierCard !== undefined) {
          expect(applyUpgradeCard(sim, companionBarrierCard)).toBe(true);
        }
        expect(applyUpgradeCard(sim, 'survival-thermal-shield-capacitor')).toBe(true);
        sim.cardMods.ventBarrierHp = barrierHp;
        sim.turret.heat = 90;

        const trigEvs = stepSim(sim, { aimX: TURRET_X, aimY: 300, holdFire: true, throttleTier: 1 });
        const enteredOverheat = sim.turret.overheated;
        const heatAfterTrigger = sim.turret.heat;
        const barrierAfterTrigger = sim.cardMods.ventBarrierHp;
        const capEvent = trigEvs.find(
          (e): e is ThermalShieldCapacitorEvent => e.type === 'thermal_shield_capacitor',
        );
        const overheatEvents = trigEvs.filter((e): e is OverheatEvent => e.type === 'overheat');

        let unlockTicks = 0;
        while (sim.turret.overheated && unlockTicks < 600) {
          stepSim(sim, { aimX: TURRET_X, aimY: 300, holdFire: false, throttleTier: 1 });
          unlockTicks += 1;
        }
        return {
          enteredOverheat,
          unlockTicks,
          heatAfterTrigger,
          barrierAfterTrigger,
          capEvent,
          overheatEvents,
        };
      };

      // Baseline 0 barrier -> full 150 ticks overheat lock
      const r0 = measureOverheatTicks(0);
      expect(r0.enteredOverheat).toBe(true);
      expect(r0.unlockTicks).toBe(150);
      expect(r0.barrierAfterTrigger).toBe(0);
      expect(r0.capEvent).toBeUndefined();

      // 20 barrier (<40) -> consumes all 20, trims 20 * 0.035 = 0.70s = 42 ticks (150 - 42 = 108)
      const r20 = measureOverheatTicks(20);
      expect(r20.enteredOverheat).toBe(true);
      expect(r20.barrierAfterTrigger).toBe(0);
      expect(r20.unlockTicks).toBe(150 - Math.round(20 * 0.035 * 60));
      expect(r20.capEvent?.cancelledOverheat).toBe(false);
      expect(r20.capEvent?.barrierConsumed).toBe(20);
      expect(r20.capEvent?.lockCutSec).toBeCloseTo(0.7, 4);

      // 30 barrier (<40) -> consumes all 30, trims 30 * 0.035 = 1.05s = 63 ticks (150 - 63 = 87)
      const r30 = measureOverheatTicks(30);
      expect(r30.enteredOverheat).toBe(true);
      expect(r30.barrierAfterTrigger).toBe(0);
      expect(r30.unlockTicks).toBe(150 - Math.round(30 * 0.035 * 60));

      // 40 barrier (>=40) -> consumes all 40, cancels overheat immediately, resets heat to 55% (55)
      const r40 = measureOverheatTicks(40);
      expect(r40.enteredOverheat).toBe(false);
      expect(r40.unlockTicks).toBe(0);
      expect(r40.barrierAfterTrigger).toBe(0);
      expect(r40.heatAfterTrigger).toBeCloseTo(55, 4);
      expect(r40.overheatEvents.length).toBe(0);
      expect(r40.capEvent?.cancelledOverheat).toBe(true);
      expect(r40.capEvent?.barrierConsumed).toBe(40);

      // 19c2610b P0 regression: sub-40 partial buyout on short lock (1.25s) MUST be capped at <= 65% & never instant-unlock
      const shortSim = makeSim(
        5411,
        {
          maxHeat: 100,
          heatPerShot: 20,
          coolRate: 0,
          overheatCoolRate: 60, // 75 / 60 = 1.25s lock; 39 * 0.035 = 1.365s raw > 1.25s!
          overheatUnlockRatio: 0.25,
          fireRate: 10,
        },
        3,
      );
      expect(applyUpgradeCard(shortSim, 'survival-thermal-shield-capacitor')).toBe(true);
      shortSim.cardMods.ventBarrierHp = 39;
      shortSim.turret.heat = 90;
      const shortEvs = stepSim(shortSim, { aimX: TURRET_X, aimY: 300, holdFire: true, throttleTier: 1 });
      const shortCap = shortEvs.find(
        (e): e is ThermalShieldCapacitorEvent => e.type === 'thermal_shield_capacitor',
      );
      expect(shortSim.turret.overheated).toBe(true);
      expect(shortCap?.cancelledOverheat).toBe(false);
      expect(shortCap?.lockCutSec).toBeLessThanOrEqual(1.25 * 0.65 + 1e-4);
      expect(shortSim.turret.heat).toBeGreaterThanOrEqual(25 + 8 - 1e-4); // unlockThreshold + max(1, maxHeat * 0.08)

      // [19c2610b P0 + 54847481-R7 #2 P1] per-tide cancel cap = 2 (each buyout spends 40 threshold, preserving overflow barrier); 3rd >=40 overheat falls back to partial lock trim!
      const capCancelSim = makeSim(
        5412,
        { maxHeat: 100, heatPerShot: 20, coolRate: 0, overheatCoolRate: 30, overheatUnlockRatio: 0.25, fireRate: 10 },
        3,
      );
      expect(applyUpgradeCard(capCancelSim, 'survival-thermal-shield-capacitor')).toBe(true);
      for (let k = 0; k < 2; k += 1) {
        capCancelSim.cardMods.ventBarrierHp = 45;
        capCancelSim.turret.heat = 90;
        capCancelSim.turret.fireCooldown = 0;
        const evs = stepSim(capCancelSim, { aimX: TURRET_X, aimY: 300, holdFire: true, throttleTier: 1 });
        expect(capCancelSim.turret.overheated).toBe(false);
        expect(capCancelSim.cardMods.ventBarrierHp).toBe(5); // 45 - 40 overflow preserved!
        expect(evs.find((e): e is ThermalShieldCapacitorEvent => e.type === 'thermal_shield_capacitor')?.cancelledOverheat).toBe(true);
      }
      expect(capCancelSim.expansionMods?.thermalShieldCancelsUsedInTide).toBe(2);
      capCancelSim.cardMods.ventBarrierHp = 50;
      capCancelSim.turret.heat = 90;
      capCancelSim.turret.fireCooldown = 0;
      const evs3 = stepSim(capCancelSim, { aimX: TURRET_X, aimY: 300, holdFire: true, throttleTier: 1 });
      expect(capCancelSim.turret.overheated).toBe(true);
      expect(capCancelSim.cardMods.ventBarrierHp).toBe(0);
      expect(evs3.find((e): e is ThermalShieldCapacitorEvent => e.type === 'thermal_shield_capacitor')?.cancelledOverheat).toBe(false);
    });
  });
});
