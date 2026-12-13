import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CARD_BY_ID, UPGRADE_CARDS } from '../src/data/cards.ts';
import {
  ALL_CARD_BY_ID,
  ALL_UPGRADE_CARDS,
  BATCH3A_CARD_BY_ID,
  BATCH3B_CARD_BY_ID,
  BATCH4B2_CARD_BY_ID,
  BATCH4B2_EXPANSION_CARDS,
  BATCH4B2_VISUAL_META_BY_ID,
  EXPANSION_CARD_BY_ID,
  EXPANSION_UPGRADE_CARDS,
  getCardVisualMeta,
  type AnyUpgradeCardDef,
} from '../src/data/cardsExpansion.ts';
import { TURRETS } from '../src/data/turrets.ts';
import {
  ALL_IMPLEMENTED_UPGRADE_CARDS,
  DEFAULT_ASHER_SPEC,
  DEFAULT_TURRET_SPEC,
  DEFENSE_LINE_Y,
  EXPANSION_IMPLEMENTED_CARDS,
  MAX_DEPLOYABLES,
  ROAD_LEFT,
  ROAD_RIGHT,
  ROAD_TO_WORLD_SCALE,
  TURRET_X,
  applyFieldTuning,
  applyUpgradeCard,
  beginTide,
  createSimState,
  hashSimState,
  spawnAsherFromSpec,
  stepSim,
  type Asher,
  type DeployableSpawnEvent,
  type GravityBarricadeBlastEvent,
  type HitEvent,
  type SimEvent,
  type SimState,
  type TideConfig,
  type TurretHitEvent,
} from '../src/sim/index.ts';

const BATCH4B2_IDS = [
  'chassis-thermal-sink-tower',
  'tide-gravity-barricade-rig',
] as const;

const STAGED_POOL_WITH_4B2: readonly AnyUpgradeCardDef[] = [
  ...ALL_UPGRADE_CARDS,
  ...BATCH4B2_EXPANSION_CARDS,
];

const emptyTideProvider = (tide: number): TideConfig => ({
  tide,
  name: `B4B2第${tide}潮`,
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
      upgradeCards: STAGED_POOL_WITH_4B2,
      tideProvider: emptyTideProvider,
    }),
    tide,
  );

describe('Batch 4B-2 staged expansion cards (#58, #60)', () => {
  it('keeps #58/#60 staged outside live 50-card pool, exposes BATCH4B2_* exports & getCardVisualMeta fallback, passes copy redlines & purity gates', () => {
    // Live pool strictly untouched at 30 expansion / 50 total
    expect(EXPANSION_UPGRADE_CARDS.length).toBe(30);
    expect(EXPANSION_IMPLEMENTED_CARDS.length).toBe(30);
    expect(ALL_UPGRADE_CARDS.length).toBe(UPGRADE_CARDS.length + 30);
    expect(ALL_IMPLEMENTED_UPGRADE_CARDS.length).toBe(50);

    expect(BATCH4B2_EXPANSION_CARDS.map((c) => c.id)).toEqual([...BATCH4B2_IDS]);
    for (const id of BATCH4B2_IDS) {
      expect(EXPANSION_CARD_BY_ID[id]).toBeUndefined();
      expect(ALL_CARD_BY_ID[id]).toBeUndefined();
      expect(BATCH4B2_CARD_BY_ID[id]).toBeDefined();
      expect(BATCH4B2_VISUAL_META_BY_ID[id]).toBeDefined();
      expect(getCardVisualMeta(id)).toBe(BATCH4B2_VISUAL_META_BY_ID[id]);
    }

    // 98-key CardModifiers preserved (post-#288 Core Slice H salvageHullHealMaxPerTide/UsedInTide)
    const base = createSimState(482001);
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
      ...BATCH4B2_CARD_BY_ID,
    };

    for (const id of BATCH4B2_IDS) {
      const card = BATCH4B2_CARD_BY_ID[id]!;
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

    // Card attributes match docs/CARDS.md
    const c58 = BATCH4B2_CARD_BY_ID['chassis-thermal-sink-tower']!;
    expect(c58.category).toBe('chassis');
    expect(c58.archetype).toBe('summon');
    expect(c58.rarity).toBe('common');
    expect(c58.draftPolicy.minTide).toBe(3);
    expect(c58.draftPolicy.powerBudget).toBe(5);
    expect(c58.draftPolicy.excludedTurrets).toEqual([]);

    const c60 = BATCH4B2_CARD_BY_ID['tide-gravity-barricade-rig']!;
    expect(c60.category).toBe('tide');
    expect(c60.archetype).toBe('summon');
    expect(c60.rarity).toBe('relic');
    expect(c60.draftPolicy.minTide).toBe(3);
    expect(c60.draftPolicy.powerBudget).toBe(7);
    expect(c60.draftPolicy.excludedTurrets).toEqual(['mawbore']);

    // Zero `as any` in modified files
    for (const rel of [
      'src/data/cardsExpansion.ts',
      'src/sim/cardsExpansion.ts',
      'src/sim/types.ts',
      'src/sim/hash.ts',
      'src/sim/upgrades.ts',
      'src/sim/engine.ts',
      'src/sim/tide.ts',
    ]) {
      expect(/\bas\s+any\b/.test(readFileSync(resolve(process.cwd(), rel), 'utf8'))).toBe(false);
    }
  });

  it('#58 chassis-thermal-sink-tower cuts maxHeat to 0.85x, spawns at >=72% heat with 9s CD & 2-tower cap, adds +1.2/+0.6/s law-scaled cooling, burns 95u for 12/s (25% shred, tuning-scaled), conflicts with #26, and cleans up on tide transition', () => {
    const s = makeSim(
      482101,
      {
        maxHeat: 100,
        coolRate: 18,
        heatPerShot: 10,
        fireRate: 5,
        damage: 10,
      },
      5,
    );
    s.turret.heat = 95;
    expect(applyUpgradeCard(s, 'chassis-thermal-sink-tower')).toBe(true);

    // 1. maxHeat permanently reduced by 15% (100 -> 85) & current heat clamped <= 85
    expect(s.turret.spec.maxHeat).toBeCloseTo(85, 4);
    expect(s.turret.heat).toBe(85);

    // Below 72% threshold (55/85 = 64.7%) MUST NOT spawn
    s.turret.heat = 55;
    stepSim(s, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(s.deployables.length).toBe(0);

    // 2. Crossing >= 72% (61.2) during combat fire spawns 1 thermal_sink_tower at 320u (240px) along aim
    s.turret.heat = 63; // +10 -> 73 (85.9% >= 72%, < 100% not overheated)
    s.turret.fireCooldown = 0;
    const evs1 = stepSim(s, { aimX: TURRET_X, aimY: 100, holdFire: true, throttleTier: 1 });
    const spawn1 = evs1.find(
      (e): e is DeployableSpawnEvent =>
        e.type === 'deployable_spawn' && e.kind === 'thermal_sink_tower',
    );
    expect(spawn1).toBeDefined();
    expect(spawn1!.x).toBeCloseTo(TURRET_X, 1);
    expect(spawn1!.y).toBeCloseTo(s.turret.y - 320 * ROAD_TO_WORLD_SCALE, 1); // 860 - 240 = 620
    expect(s.deployables.filter((d) => d.kind === 'thermal_sink_tower').length).toBe(1);
    expect(s.expansionMods?.thermalSinkCooldownTicks).toBe(540);

    // Verify clamping when aiming far right / low
    const clampSim = makeSim(482102, { maxHeat: 100, heatPerShot: 10, fireRate: 5 });
    expect(applyUpgradeCard(clampSim, 'chassis-thermal-sink-tower')).toBe(true);
    clampSim.turret.heat = 68;
    clampSim.turret.fireCooldown = 0;
    stepSim(clampSim, { aimX: 540, aimY: 850, holdFire: true, throttleTier: 1 });
    const clampedTower = clampSim.deployables.find((d) => d.kind === 'thermal_sink_tower')!;
    expect(clampedTower).toBeDefined();
    expect(clampedTower.x).toBeGreaterThanOrEqual(ROAD_LEFT + 34);
    expect(clampedTower.x).toBeLessThanOrEqual(ROAD_RIGHT - 34);
    expect(clampedTower.y).toBeGreaterThanOrEqual(180);
    expect(clampedTower.y).toBeLessThanOrEqual(740);

    // 3. Verify +1.2/s cooling for 1 tower & diminishing +1.8/s for 2 towers, scaled by lawCoolMult!
    s.turret.heat = 50;
    stepSim(s, { aimX: TURRET_X, aimY: 100, holdFire: false });
    expect(50 - s.turret.heat).toBeCloseTo((18 + 1.2) / 60, 4);

    // Expansion cooling penalty (#53 bulkheadCoolPenaltyActive = 0.65x) scales thermalSinkFlatCool too (19c2610b P1 fix)
    expect(applyUpgradeCard(s, 'survival-emergency-bulkhead')).toBe(true);
    s.expansionMods!.bulkheadCoolPenaltyActive = true;
    s.turret.heat = 50;
    stepSim(s, { aimX: TURRET_X, aimY: 100, holdFire: false });
    expect(50 - s.turret.heat).toBeCloseTo((18 + 1.2) * 0.65 / 60, 4);
    s.expansionMods!.bulkheadCoolPenaltyActive = false;

    // 4. Cooldown blocks spawn for full 540 ticks (9.0s); on tick 540 (after CD reaches 0), 2nd tower spawns
    for (let t = 0; t < 537; t += 1) {
      s.turret.heat = 75; // stay >= 72% during CD
      stepSim(s, { aimX: TURRET_X - 80, aimY: 200, holdFire: false });
    }
    expect(s.deployables.filter((d) => d.kind === 'thermal_sink_tower').length).toBe(1);
    expect(s.expansionMods?.thermalSinkCooldownTicks).toBe(1);

    // Next tick CD 1 -> 0 -> spawns 2nd tower!
    s.turret.heat = 75;
    stepSim(s, { aimX: TURRET_X - 80, aimY: 200, holdFire: false });
    const towers2 = s.deployables.filter((d) => d.kind === 'thermal_sink_tower');
    expect(towers2.length).toBe(2);
    expect(s.expansionMods?.thermalSinkCooldownTicks).toBe(540);

    // 2 towers => diminishing +1.2 + +0.6 = +1.8/s passive cooling
    s.turret.heat = 50;
    stepSim(s, { aimX: TURRET_X, aimY: 100, holdFire: false });
    expect(50 - s.turret.heat).toBeCloseTo((18 + 1.8) / 60, 4);

    // Overheated => zero bonus tower cooling (uses overheatCoolRate only)
    s.turret.overheated = true;
    s.turret.heat = 60;
    stepSim(s, { aimX: TURRET_X, aimY: 100, holdFire: false });
    expect(60 - s.turret.heat).toBeCloseTo(s.turret.spec.overheatCoolRate / 60, 4);
    s.turret.overheated = false;

    // 5. Max active towers = 2 (evicts oldest thermal_sink_tower, never evicts permanent deployables)
    const capSim = makeSim(482103, { maxHeat: 100, heatPerShot: 10, fireRate: 5 });
    expect(applyUpgradeCard(capSim, 'chassis-shoulder-autocannon')).toBe(true); // 2 permanent deployables
    expect(applyUpgradeCard(capSim, 'chassis-thermal-sink-tower')).toBe(true);
    const towerIds: number[] = [];
    for (let k = 0; k < 3; k += 1) {
      capSim.expansionMods!.thermalSinkCooldownTicks = 0;
      capSim.turret.heat = 75;
      stepSim(capSim, { aimX: TURRET_X + (k - 1) * 50, aimY: 200, holdFire: false });
      const latest = capSim.deployables
        .filter((d) => d.kind === 'thermal_sink_tower')
        .sort((a, b) => a.id - b.id);
      towerIds.push(latest[latest.length - 1]!.id);
    }
    const remainingTowers = capSim.deployables.filter((d) => d.kind === 'thermal_sink_tower');
    expect(remainingTowers.length).toBe(2);
    expect(remainingTowers.map((d) => d.id)).toEqual([towerIds[1], towerIds[2]]);
    expect(capSim.deployables.filter((d) => d.kind === 'shoulder_autocannon').length).toBe(2);
    expect(capSim.deployables.length).toBeLessThanOrEqual(MAX_DEPLOYABLES);

    // 6. Burn aura: 95u (71.25px) radius, 12 点/秒 (3 dmg every 15 ticks), 25% shred, tuning-scaled, non-crit, 12.0s (720t) lifetime
    const auraSim = makeSim(482104, { maxHeat: 100, coolRate: 18, damage: 10 });
    expect(applyUpgradeCard(auraSim, 'chassis-thermal-sink-tower')).toBe(true);
    auraSim.turret.heat = 75;
    stepSim(auraSim, { aimX: TURRET_X, aimY: 100, holdFire: false });
    const tower = auraSim.deployables.find((d) => d.kind === 'thermal_sink_tower')!;
    expect(tower.remainingTicks).toBe(720);

    // Place unarmored inside (dist 40 <= 71.25 + 14), armored inside (armor 50 -> effective armor 37.5 with 25% shred), and far outside (dist 120 > 71.25 + 14)
    const unarmoredIn = makeAsher({ id: 581, x: tower.x + 40, y: tower.y, hp: 500, maxHp: 500, armor: 0 });
    const armoredIn = makeAsher({ id: 582, x: tower.x - 40, y: tower.y, hp: 500, maxHp: 500, armor: 50 });
    const outside = makeAsher({ id: 583, x: tower.x + 120, y: tower.y, hp: 500, maxHp: 500, armor: 0 });
    auraSim.ashers.push(unarmoredIn, armoredIn, outside);

    const auraEvs: SimEvent[] = [];
    for (let t = 0; t < 60; t += 1) {
      auraEvs.push(...stepSim(auraSim, { aimX: TURRET_X, aimY: 100, holdFire: false }));
    }
    const unarmoredHits = auraEvs.filter((e): e is HitEvent => e.type === 'hit' && e.targetId === 581);
    expect(unarmoredHits.length).toBe(4); // 4 pulses in 60 ticks (0.25s each)
    expect(unarmoredHits.every((h) => h.isCrit === false)).toBe(true);
    expect(500 - unarmoredIn.hp).toBeCloseTo(12, 2); // exact 12 点/秒
    // Armor 50 with 25% shred => effArmor = 37.5 => mult = 50 / (50 + 37.5) = 50 / 87.5 = 4/7 => 12 * 4/7 = 6.857
    expect(500 - armoredIn.hp).toBeCloseTo(12 * (50 / 87.5), 1);
    expect(outside.hp).toBe(500);

    // Tuning damage bonus scales aura damage cleanly
    applyFieldTuning(auraSim, 'tuning-barrel-rifling'); // +12% tuningDamageBonus
    const hpBeforeTuning = unarmoredIn.hp;
    for (let t = 0; t < 60; t += 1) {
      stepSim(auraSim, { aimX: TURRET_X, aimY: 100, holdFire: false });
    }
    expect(hpBeforeTuning - unarmoredIn.hp).toBeCloseTo(
      12 * (1 + auraSim.cardMods.tuningDamageBonus),
      1,
    );

    // Tower expires after remaining 600 ticks (total 720 ticks = 12.0s)
    for (let t = 0; t < 599; t += 1) {
      stepSim(auraSim, { aimX: TURRET_X, aimY: 100, holdFire: false });
    }
    expect(auraSim.deployables.filter((d) => d.kind === 'thermal_sink_tower').length).toBe(1);
    stepSim(auraSim, { aimX: TURRET_X, aimY: 100, holdFire: false });
    expect(auraSim.deployables.filter((d) => d.kind === 'thermal_sink_tower').length).toBe(0);

    // 7. Mutual exclusion with #26 cryo inversion & cinderlob 22.5 heat/shot window (>=72% -> 24.64 wide > 22.5!)
    const cryoSimA = makeSim(482105, { maxHeat: 100, heatPerShot: 5, fireRate: 5 }, 5);
    expect(applyUpgradeCard(cryoSimA, 'chassis-cryo-inversion-core')).toBe(true);
    expect(applyUpgradeCard(cryoSimA, 'chassis-thermal-sink-tower')).toBe(false);
    const cryoSimB = makeSim(482108, { maxHeat: 100, heatPerShot: 5, fireRate: 5 }, 5);
    expect(applyUpgradeCard(cryoSimB, 'chassis-thermal-sink-tower')).toBe(true);
    expect(applyUpgradeCard(cryoSimB, 'chassis-cryo-inversion-core')).toBe(false);

    const mortarSim = makeSim(482109, { maxHeat: 100, heatPerShot: 22.5, fireRate: 2, coolRate: 0 }, 3);
    expect(applyUpgradeCard(mortarSim, 'chassis-thermal-sink-tower')).toBe(true);
    mortarSim.turret.heat = 60; // +22.5 -> 82.5 in [63.36, 88) -> reliably triggers without overheating!
    mortarSim.turret.fireCooldown = 0;
    stepSim(mortarSim, { aimX: TURRET_X, aimY: 200, holdFire: true, throttleTier: 1 });
    expect(mortarSim.turret.overheated).toBe(false);
    expect(mortarSim.deployables.filter((d) => d.kind === 'thermal_sink_tower').length).toBe(1);

    // 7b. shrapnelDepth = 2: thermal_sink_tower kill does NOT trigger #10 corpse_shrapnel_burst chain
    const shrapSim = makeSim(482107, { maxHeat: 100, coolRate: 18, damage: 10 }, 5);
    expect(applyUpgradeCard(shrapSim, 'ballistics-shrapnel-deathburst')).toBe(true);
    expect(applyUpgradeCard(shrapSim, 'chassis-thermal-sink-tower')).toBe(true);
    shrapSim.turret.heat = 75;
    stepSim(shrapSim, { aimX: TURRET_X, aimY: 100, holdFire: false });
    const shrapTower = shrapSim.deployables.find((d) => d.kind === 'thermal_sink_tower')!;
    const dyingTarget = makeAsher({ id: 590, x: shrapTower.x + 50, y: shrapTower.y, hp: 2, maxHp: 500 });
    const shrapWitness = makeAsher({ id: 591, x: shrapTower.x + 115, y: shrapTower.y, hp: 500, maxHp: 500 }); // outside 71.25+14 aura, inside shrapnel range of dyingTarget
    shrapSim.ashers.push(dyingTarget, shrapWitness);
    for (let t = 0; t < 16; t += 1) {
      stepSim(shrapSim, { aimX: TURRET_X, aimY: 100, holdFire: false });
    }
    expect(shrapSim.ashers.find((a) => a.id === 590)).toBeUndefined();
    expect(shrapWitness.hp).toBe(500);

    // 8. Shot causing overheat does NOT spawn tower; tide transition cleans up towers & resets CD
    const ohSim = makeSim(482106, { maxHeat: 100, heatPerShot: 30, fireRate: 5 });
    expect(applyUpgradeCard(ohSim, 'chassis-thermal-sink-tower')).toBe(true);
    ohSim.turret.heat = 65; // +30 -> clamped 88 -> immediate overheat!
    ohSim.turret.fireCooldown = 0;
    stepSim(ohSim, { aimX: TURRET_X, aimY: 100, holdFire: true, throttleTier: 1 });
    expect(ohSim.turret.overheated).toBe(true);
    expect(ohSim.deployables.filter((d) => d.kind === 'thermal_sink_tower').length).toBe(0);

    // Tide transition cleanup
    ohSim.turret.overheated = false;
    ohSim.turret.heat = 75;
    stepSim(ohSim, { aimX: TURRET_X, aimY: 100, holdFire: false });
    expect(ohSim.deployables.filter((d) => d.kind === 'thermal_sink_tower').length).toBe(1);
    expect(ohSim.expansionMods?.thermalSinkCooldownTicks).toBeGreaterThan(0);
    beginTide(ohSim, 4, [], emptyTideProvider);
    expect(ohSim.deployables.filter((d) => d.kind === 'thermal_sink_tower').length).toBe(0);
    expect(ohSim.expansionMods?.thermalSinkCooldownTicks).toBe(0);
  });

  it('#60 tide-gravity-barricade-rig scales spawned enemy HP & shield by 1.04x, spawns 2 barricades at (160,480)/(380,480), covers full road width with kbResist-scaled slow & funnel, isolates deployable slots, chews down into 125-dmg 110u 40%-shred blast -> 10.0s rebuild, and lets spitter projectiles pass unblocked', () => {
    // 1. Spawn vitality scaling 1.04x for both non-boss & boss (0 effect when unowned)
    const baseSpawnSim = makeSim(482200);
    const rigSim = makeSim(482201);
    expect(applyUpgradeCard(rigSim, 'tide-gravity-barricade-rig')).toBe(true);

    // Immediate acquire in combat spawns 2 barricades at (160, 480) and (380, 480)
    const bars = rigSim.deployables.filter((d) => d.kind === 'gravity_barricade');
    expect(bars.length).toBe(2);
    const leftBar = bars.find((d) => d.side === -1)!;
    const rightBar = bars.find((d) => d.side === 1)!;
    expect(leftBar).toBeDefined();
    expect(rightBar).toBeDefined();
    expect(leftBar.x).toBe(160);
    expect(leftBar.y).toBe(480);
    expect(leftBar.hp).toBe(85);
    expect(leftBar.maxHp).toBe(85);
    expect(leftBar.radius).toBe(18);
    expect(rightBar.x).toBe(380);
    expect(rightBar.y).toBe(480);
    expect(rightBar.hp).toBe(85);
    expect(rightBar.maxHp).toBe(85);

    const gruntSpec = { ...DEFAULT_ASHER_SPEC, maxHp: 200, maxShield: 100 };
    const bossSpec = { ...DEFAULT_ASHER_SPEC, maxHp: 2000, maxShield: 500, isBoss: true };
    const baseGrunt = spawnAsherFromSpec(baseSpawnSim, gruntSpec, 270, [], 250);
    const rigGrunt = spawnAsherFromSpec(rigSim, gruntSpec, 270, [], 250);
    const rigBoss = spawnAsherFromSpec(rigSim, bossSpec, 270, [], 250);
    expect(baseGrunt.maxHp).toBe(200);
    expect(baseGrunt.maxShield).toBe(100);
    expect(rigGrunt.maxHp).toBe(208);
    expect(rigGrunt.hp).toBe(208);
    expect(rigGrunt.maxShield).toBe(104);
    expect(rigGrunt.shield).toBe(104);
    expect(rigBoss.maxHp).toBe(2080);
    expect(rigBoss.maxShield).toBe(520);

    // 2. Funnel field: 150u (112.5px > 110px half-span) covers 100% of road width with ZERO center/wall gap;
    //    inner-chute & past-barricade enemies pull toward centerX=270, while outer-wing enemies above y=480 funnel INTO wing barricades so chew-down naturally happens!
    const fieldSim = makeSim(482202);
    expect(applyUpgradeCard(fieldSim, 'tide-gravity-barricade-rig')).toBe(true);
    const inLeftChute = makeAsher({ id: 601, x: 205, y: 440, speed: 60, vy: 60, hp: 500, maxHp: 500 });
    const inRightChute = makeAsher({ id: 602, x: 335, y: 440, speed: 60, vy: 60, hp: 500, maxHp: 500 });
    const atWallEdge = makeAsher({ id: 606, x: 64, y: 480, speed: 60, vy: 60, hp: 500, maxHp: 500 });
    const atCenterline = makeAsher({ id: 607, x: 270, y: 480, speed: 60, vy: 60, hp: 500, maxHp: 500 });
    const kbResistAsher = makeAsher({ id: 608, x: 205, y: 535, speed: 60, vy: 60, hp: 500, maxHp: 500, kbResist: 0.6 });
    const strongSnared = makeAsher({
      id: 603,
      x: 160,
      y: 535,
      speed: 60,
      vy: 60,
      snareTicksLeft: 30,
      snareSpeedMult: 0.4,
    });
    const bossInField = makeAsher({
      id: 604,
      x: 380,
      y: 535,
      speed: 60,
      vy: 60,
      isBoss: true,
      entranceComplete: true,
    });
    const farAsher = makeAsher({ id: 605, x: 270, y: 300, speed: 60, vy: 60 });
    fieldSim.ashers.push(inLeftChute, inRightChute, atWallEdge, atCenterline, kbResistAsher, strongSnared, bossInField, farAsher);

    stepSim(fieldSim, { aimX: TURRET_X, aimY: 100, holdFire: false });
    // Non-boss slowed to 0.48x => 60 * 0.48 / 60 = 0.48 px/tick
    expect(inLeftChute.y - 440).toBeCloseTo(0.48, 3);
    expect(inRightChute.y - 440).toBeCloseTo(0.48, 3);
    // Wall edge (x=64) AND centerline (x=270) BOTH covered with ZERO gap (112.5px > 110px)!
    expect(atWallEdge.y - 480).toBeCloseTo(0.48, 3);
    expect(atCenterline.y - 480).toBeCloseTo(0.48, 3);
    // Outer-wing enemy at wall edge pulls inward toward left barricade (160)
    expect(atWallEdge.x - 64).toBeCloseTo(65 / 60, 3);
    // kbResist=0.6 scales BOTH slow (1 - 0.52*(1-0.3)=0.636) AND pull (65*(1-0.3)/60)
    expect(kbResistAsher.y - 535).toBeCloseTo(0.636, 3);
    expect(kbResistAsher.x - 205).toBeCloseTo((65 * 0.7) / 60, 3);
    // Inner-chute enemies pull toward center x = 270 by 65 / 60 px/tick
    expect(inLeftChute.x - 205).toBeCloseTo(65 / 60, 3);
    expect(335 - inRightChute.x).toBeCloseTo(65 / 60, 3);
    // Stronger snare (0.40x) is NOT weakened by 0.48x barricade slow
    expect(strongSnared.y - 535).toBeCloseTo(0.4, 3);
    // Boss takes half slow penalty (0.74x) AND is immune to lateral pull
    expect(bossInField.y - 535).toBeCloseTo(0.74, 3);
    expect(bossInField.x).toBe(380);
    // Far asher unaffected
    expect(farAsher.y - 300).toBeCloseTo(1.0, 3);
    expect(farAsher.x).toBe(270);

    // 2b. 19c2610b & 861d38c6 #3 P1 regression: permanent #55+#59 NEVER starve #58 or evict #60/#58 even when 6 highway deployables are already deployed!
    const slotSim = makeSim(482209, { maxHeat: 100, heatPerShot: 10, fireRate: 5 }, 4);
    expect(applyUpgradeCard(slotSim, 'tide-gravity-barricade-rig')).toBe(true); // 2 highway barricades
    expect(applyUpgradeCard(slotSim, 'chassis-thermal-sink-tower')).toBe(true);
    slotSim.turret.heat = 75;
    stepSim(slotSim, { aimX: TURRET_X, aimY: 200, holdFire: false }); // 1 thermal_sink_tower
    // Fill remaining 3 highway slots up to MAX_DEPLOYABLES=6 with non-permanent stakes before drafting #55
    for (let k = 0; k < 3; k += 1) {
      slotSim.deployables.push({
        id: 8800 + k, kind: 'slag_mine_stake', x: 220 + k * 40, y: 360, radius: 12,
        permanent: false, remainingTicks: 300, maxTicks: 300, actionCooldownTicks: 0,
        relayCooldownTicks: 0, hp: 0, maxHp: 0, createdAtTick: 1, side: 0,
      });
    }
    expect(slotSim.deployables.length).toBe(6);
    expect(applyUpgradeCard(slotSim, 'chassis-shoulder-autocannon')).toBe(true); // permanent wall mounts MUST NOT evict any of the 6 highway deployables!
    expect(applyUpgradeCard(slotSim, 'survival-weld-drone-bay')).toBe(true);
    expect(slotSim.deployables.filter((d) => d.kind === 'gravity_barricade').length).toBe(2);
    expect(slotSim.deployables.filter((d) => d.kind === 'thermal_sink_tower').length).toBe(1);
    expect(slotSim.deployables.filter((d) => d.kind === 'slag_mine_stake').length).toBe(3);
    expect(slotSim.deployables.filter((d) => d.kind === 'shoulder_autocannon').length).toBe(2);
    expect(slotSim.deployables.filter((d) => d.kind === 'weld_drone').length).toBe(2);

    // 2c. 861d38c6 #1 P0 regression: UNPINNED moving enemies approaching from y=390 on left wing naturally funnel into & chew down left barricade (0 pinning!)
    const liveChewSim = makeSim(482210);
    expect(applyUpgradeCard(liveChewSim, 'tide-gravity-barricade-rig')).toBe(true);
    liveChewSim.ashers.push(
      makeAsher({ id: 641, x: 115, y: 390, speed: 36, vy: 36, hp: 600, maxHp: 600, contactDamage: 36 }),
      makeAsher({ id: 642, x: 155, y: 390, speed: 36, vy: 36, hp: 600, maxHp: 600, contactDamage: 36 }),
    );
    let sawNaturalBlast = false;
    for (let t = 0; t < 360; t += 1) {
      const evs = stepSim(liveChewSim, { aimX: TURRET_X, aimY: 100, holdFire: false });
      if (evs.some((e) => e.type === 'gravity_barricade_blast')) {
        sawNaturalBlast = true;
        break;
      }
    }
    expect(sawNaturalBlast).toBe(true);

    // 3. Chew-down -> Shatter Blast (125 dmg * (1+tuning), 110u = 82.5px, 40% shred) -> 10.0s (600 ticks) rebuild
    const chewSim = makeSim(482203);
    expect(applyUpgradeCard(chewSim, 'tide-gravity-barricade-rig')).toBe(true);
    applyFieldTuning(chewSim, 'tuning-barrel-rifling'); // +12% tuningDamageBonus
    const expectedBlastDmg = Math.round(125 * (1 + chewSim.cardMods.tuningDamageBonus) * 100) / 100;

    // Place a heavy chewer directly on left barricade (160, 480) with contactDamage 40 -> 20 dmg per 30t bite (5 bites = 100 >= 85)
    const chewer = makeAsher({
      id: 610,
      x: 160,
      y: 480,
      hp: 1000,
      maxHp: 1000,
      contactDamage: 40,
      speed: 0,
      vy: 0,
      armor: 0,
    });
    const blastVictimArmored = makeAsher({
      id: 611,
      x: 160,
      y: 480 - 70, // dist 70 <= 82.5 + 14 (inside 110u blast, outside 36px chew)
      hp: 500,
      maxHp: 500,
      armor: 50,
      speed: 0,
      vy: 0,
    });
    const blastOutside = makeAsher({
      id: 612,
      x: 160,
      y: 480 - 120, // dist 120 > 82.5 + 14
      hp: 500,
      maxHp: 500,
      speed: 0,
      vy: 0,
    });
    chewSim.ashers.push(chewer, blastVictimArmored, blastOutside);

    let blastEvent: GravityBarricadeBlastEvent | undefined;
    let shatterTick = -1;
    for (let t = 0; t < 240; t += 1) {
      chewer.x = 160;
      chewer.y = 480;
      blastVictimArmored.x = 160;
      const evs = stepSim(chewSim, { aimX: TURRET_X, aimY: 100, holdFire: false });
      const b = evs.find(
        (e): e is GravityBarricadeBlastEvent => e.type === 'gravity_barricade_blast',
      );
      if (b !== undefined) {
        blastEvent = b;
        shatterTick = chewSim.tick;
        break;
      }
    }
    expect(blastEvent).toBeDefined();
    expect(blastEvent!.side).toBe(-1);
    expect(blastEvent!.x).toBe(160);
    expect(blastEvent!.y).toBe(480);
    expect(blastEvent!.radiusPx).toBeCloseTo(110 * ROAD_TO_WORLD_SCALE, 3);
    expect(blastEvent!.damage).toBeCloseTo(expectedBlastDmg, 2);
    expect(blastEvent!.hitCount).toBe(2); // chewer + blastVictimArmored
    // Armored victim (armor 50, 40% shred => effArmor = 30 => mult = 50/80 = 0.625)
    expect(500 - blastVictimArmored.hp).toBeCloseTo(expectedBlastDmg * (50 / 80), 1);
    expect(blastOutside.hp).toBe(500);

    // Left barricade removed, right barricade still intact, rebuild timer = 600 ticks (10.0s)
    expect(chewSim.deployables.filter((d) => d.kind === 'gravity_barricade').length).toBe(1);
    expect(chewSim.deployables.find((d) => d.side === 1)).toBeDefined();
    expect(chewSim.expansionMods?.gravityBarricadeLeftRebuildTicks).toBe(600);

    // Remove chewer so rebuilt barricade stays intact, step 599 ticks -> still rebuilding
    chewSim.ashers.length = 0;
    for (let t = 0; t < 599; t += 1) {
      stepSim(chewSim, { aimX: TURRET_X, aimY: 100, holdFire: false });
    }
    expect(chewSim.deployables.filter((d) => d.kind === 'gravity_barricade').length).toBe(1);
    expect(chewSim.expansionMods?.gravityBarricadeLeftRebuildTicks).toBe(1);

    // Tick 600 -> left barricade deterministically rebuilds at (160, 480) with 85 HP!
    const rebuildEvs = stepSim(chewSim, { aimX: TURRET_X, aimY: 100, holdFire: false });
    expect(chewSim.tick - shatterTick).toBe(600);
    const rebuildSpawn = rebuildEvs.find(
      (e): e is DeployableSpawnEvent =>
        e.type === 'deployable_spawn' && e.kind === 'gravity_barricade',
    );
    expect(rebuildSpawn).toBeDefined();
    expect(rebuildSpawn!.x).toBe(160);
    expect(rebuildSpawn!.y).toBe(480);
    const rebuiltLeft = chewSim.deployables.find(
      (d) => d.kind === 'gravity_barricade' && d.side === -1,
    )!;
    expect(rebuiltLeft).toBeDefined();
    expect(rebuiltLeft.hp).toBe(85);
    expect(chewSim.expansionMods?.gravityBarricadeLeftRebuildTicks).toBe(0);

    // 4. Ranged spitter projectiles pass through barricades unblocked (full damage to turret, 0 damage to barricade)
    const spitSim = makeSim(482204, {}, 3, 1000);
    expect(applyUpgradeCard(spitSim, 'tide-gravity-barricade-rig')).toBe(true);
    const stopRange = 360; // stopY = 820 - 360 = 460 (directly behind left barricade at y=480)
    const spitter = makeAsher({
      id: 620,
      kind: 'cinder-spitter',
      name: '烬喉远吐',
      archetype: 'spitter',
      x: 160,
      y: DEFENSE_LINE_Y - stopRange,
      stopRange,
      contactDamage: 14,
      rangedAttackIntervalTicks: 10,
      rangedCooldownTicks: 1,
      hp: 300,
      maxHp: 300,
    });
    spitSim.ashers.push(spitter);
    const spitEvs = stepSim(spitSim, { aimX: TURRET_X, aimY: 100, holdFire: false });
    const turretHit = spitEvs.find(
      (e): e is TurretHitEvent => e.type === 'turret_hit' && e.attackKind === 'spit',
    );
    expect(turretHit).toBeDefined();
    expect(turretHit!.damage).toBe(14);
    expect(spitSim.hp).toBe(986);
    expect(
      spitSim.deployables.find((d) => d.kind === 'gravity_barricade' && d.side === -1)!.hp,
    ).toBe(85);

    // 5. Acquiring outside combat waits until tide start; tide start spawns fresh 95 HP barricades and resets rebuild timers
    const interSim = makeSim(482205);
    interSim.phase = 'upgrade';
    expect(applyUpgradeCard(interSim, 'tide-gravity-barricade-rig')).toBe(true);
    expect(interSim.deployables.filter((d) => d.kind === 'gravity_barricade').length).toBe(0);
    const interEvs: SimEvent[] = [];
    beginTide(interSim, 4, interEvs, emptyTideProvider);
    expect(
      interEvs.filter(
        (e): e is DeployableSpawnEvent =>
          e.type === 'deployable_spawn' && e.kind === 'gravity_barricade',
      ).length,
    ).toBe(2);
    expect(interSim.deployables.filter((d) => d.kind === 'gravity_barricade').length).toBe(2);

    spitSim.deployables.length = 0;
    spitSim.expansionMods!.gravityBarricadeLeftRebuildTicks = 400;
    const tideStartEvs: SimEvent[] = [];
    beginTide(spitSim, 4, tideStartEvs, emptyTideProvider);
    expect(
      tideStartEvs.filter(
        (e): e is DeployableSpawnEvent =>
          e.type === 'deployable_spawn' && e.kind === 'gravity_barricade',
      ).length,
    ).toBe(2);
    expect(spitSim.deployables.filter((d) => d.kind === 'gravity_barricade').length).toBe(2);
    expect(spitSim.expansionMods?.gravityBarricadeLeftRebuildTicks).toBe(0);
    expect(spitSim.expansionMods?.gravityBarricadeRightRebuildTicks).toBe(0);
  });

  it('guarantees multi-tide determinism, JSON round-trip hash parity with #58+#60, and baseline 20-card bit-identical hash invariance', () => {
    const multiTideProvider = (tide: number): TideConfig => ({
      tide,
      name: `B4B2联测第${tide}潮`,
      isBossTide: false,
      intermissionTicks: 12,
      groups: [
        {
          spec: { ...DEFAULT_ASHER_SPEC, maxHp: 90, maxShield: 30, speed: 55, contactDamage: 24 },
          count: 8,
          spawnIntervalTicks: 18,
          startDelayTicks: 4,
          laneX: [160, 380, 165, 375],
        },
      ],
    });

    const createPairRun = (seed: number): SimState => {
      const s = createSimState(seed, {
        turretSpec: { ...DEFAULT_TURRET_SPEC, heatPerShot: 14, fireRate: 6, damage: 36 },
        totalTides: 5,
        startTide: 3,
        maxHp: 2000,
        enableUpgrades: false,
        upgradeCards: STAGED_POOL_WITH_4B2,
        tideProvider: multiTideProvider,
      });
      expect(applyUpgradeCard(s, 'chassis-thermal-sink-tower')).toBe(true);
      expect(applyUpgradeCard(s, 'tide-gravity-barricade-rig')).toBe(true);
      return s;
    };

    const runA = createPairRun(482901);
    const runB = createPairRun(482901);
    const inputAt = (t: number) => ({
      aimX: 185 + ((t * 7) % 170),
      aimY: 420,
      holdFire: t % 90 < 65,
      throttleTier: (t % 120 < 80 ? 2 : 1) as 1 | 2,
    });

    let sawTower = false;
    let sawBarricadeBlast = false;
    for (let t = 0; t < 480; t += 1) {
      const inp = inputAt(t);
      const evsA = stepSim(runA, inp);
      stepSim(runB, inp);
      if (runA.deployables.some((d) => d.kind === 'thermal_sink_tower')) sawTower = true;
      if (evsA.some((e) => e.type === 'gravity_barricade_blast')) sawBarricadeBlast = true;
    }
    expect(sawTower).toBe(true);
    expect(hashSimState(runA)).toBe(hashSimState(runB));

    // JSON round-trip mid-run preserves bit-identical hash immediately AND across 600 more ticks + tide transitions
    const cloned = JSON.parse(JSON.stringify(runA)) as SimState;
    expect(hashSimState(cloned)).toBe(hashSimState(runA));

    for (let t = 480; t < 1080; t += 1) {
      const inp = inputAt(t);
      const evsA = stepSim(runA, inp, multiTideProvider);
      stepSim(cloned, inp, multiTideProvider);
      if (evsA.some((e) => e.type === 'gravity_barricade_blast')) sawBarricadeBlast = true;
      if (t % 120 === 0) {
        expect(hashSimState(cloned)).toBe(hashSimState(runA));
      }
    }
    expect(hashSimState(cloned)).toBe(hashSimState(runA));
    expect(sawBarricadeBlast || runA.tide >= 4).toBe(true);

    // Baseline 20-card run bit-identical hash invariance (zero expansionMods allocated, untouched hash)
    const base1 = createSimState(482999, { enableUpgrades: false });
    const base2 = createSimState(482999, { enableUpgrades: false });
    expect(applyUpgradeCard(base1, 'ballistics-gravity-tether')).toBe(true);
    expect(applyUpgradeCard(base2, 'ballistics-gravity-tether')).toBe(true);
    expect(base1.expansionMods).toBeUndefined();
    for (let t = 0; t < 300; t += 1) {
      const inp = { aimX: TURRET_X, aimY: 360, holdFire: t % 40 < 25, throttleTier: 1 as const };
      stepSim(base1, inp);
      stepSim(base2, inp);
    }
    expect(base1.expansionMods).toBeUndefined();
    expect(hashSimState(base1)).toBe(hashSimState(base2));
  });
});
