import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CARD_BY_ID, UPGRADE_CARDS } from '../src/data/cards.ts';
import {
  ALL_UPGRADE_CARDS, BATCH3A_CARD_BY_ID, BATCH3B_CARD_BY_ID, BATCH3B_EXPANSION_CARDS,
  BATCH3B_VISUAL_META_BY_ID, EXPANSION_CARD_BY_ID, EXPANSION_UPGRADE_CARDS, getCardVisualMeta,
  type AnyUpgradeCardDef,
} from '../src/data/cardsExpansion.ts';
import { TURRETS, TURRET_BY_ID } from '../src/data/turrets.ts';
import {
  getEmergencyBulkheadFireRateMultExpansion,
  hasActiveNegativeStatusExpansion,
  isBulkheadInvulnerableExpansion,
  stepAsherScorchBurnsExpansion,
  stepExpansionTickTimers,
  type ExpansionDamageCallbacks,
} from '../src/sim/cardsExpansion.ts';
import {
  ALL_IMPLEMENTED_UPGRADE_CARDS, DEFAULT_ASHER_SPEC, DEFAULT_TURRET_SPEC, DEFENSE_LINE_Y,
  EXPANSION_IMPLEMENTED_CARDS, TURRET_X, applyEliteAffixToSpec, applyExpansionCardEffect, applyFieldTuning, applyUpgradeCard, beginTide,
  computeSurvivalFireRateMult, countEligibleUpgrades, createSimState, hasBuildStatusSource, hashSimState, rollUpgradeChoices, stepSim,
  turretDefToCreateSimOptions,
  type ArcChainEvent, type Asher, type EmergencyBulkheadEvent, type HitEvent, type KillEvent,
  type SimEvent, type SimState, type SlagContagionEvent, type TideConfig, type TrenchSpikeEvent, type TurretHitEvent,
} from '../src/sim/index.ts';

const BATCH3B_IDS = [
  'chassis-slag-bleed-cooler', 'chassis-choke-bore-sabot', 'ballistics-slag-contagion',
  'ballistics-shred-resonance', 'survival-emergency-bulkhead',
] as const;
const FULL_POOL_WITH_3B: readonly AnyUpgradeCardDef[] = [...ALL_UPGRADE_CARDS, ...BATCH3B_EXPANSION_CARDS];
const emptyTideProvider = (tide: number): TideConfig => ({
  tide, name: `B3B第${tide}潮`, isBossTide: false, intermissionTicks: 0,
  groups: [{ spec: { ...DEFAULT_ASHER_SPEC, maxHp: 1000, speed: 0 }, count: 0, spawnIntervalTicks: 10, startDelayTicks: 0, laneX: [TURRET_X] }],
});
const makeAsher = (overrides: Partial<Asher> & { readonly id: number }): Asher => ({
  kind: 'ash-dragger', name: '痂灰蠕者', archetype: 'crawler', x: TURRET_X, y: 420, vx: 0, vy: 0,
  radius: 14, hp: 500, maxHp: 500, shield: 0, maxShield: 0, armor: 0, hardness: 0, speed: 0,
  contactDamage: 10, reward: 10, isBoss: false, formIndex: 0, hitFlashMs: 0, ...overrides,
});
function initSim(s: SimState, tide: number): SimState {
  s.tide = tide; s.tideState.totalToSpawn = 999;
  s.tideState.pendingSpawns = [{ spawnAtTick: 999_999, spec: { ...DEFAULT_ASHER_SPEC, maxHp: 100, speed: 0 }, laneX: TURRET_X }];
  return s;
}
const makeSim = (seed: number, spec: Partial<typeof DEFAULT_TURRET_SPEC> = {}, tide = 5, maxHp = 5000, baseArmorShred = 0): SimState =>
  initSim(createSimState(seed, {
    turretSpec: { ...DEFAULT_TURRET_SPEC, spreadRad: 0, heatSpreadRad: 0, critChance: 0, ...spec },
    maxHp, baseArmorShred, enableUpgrades: false, upgradeCards: FULL_POOL_WITH_3B, tideProvider: emptyTideProvider,
  }), tide);
const makeRealTurret = (seed: number, id: keyof typeof TURRET_BY_ID, tide = 5, maxHpOverride?: number): SimState => {
  const opts = turretDefToCreateSimOptions(TURRET_BY_ID[id]);
  return initSim(createSimState(seed, {
    ...opts, ...(maxHpOverride !== undefined ? { maxHp: maxHpOverride } : {}),
    enableUpgrades: false, upgradeCards: FULL_POOL_WITH_3B, tideProvider: emptyTideProvider,
  }), tide);
};
function fireOnce(s: SimState, aimX: number, aimY: number, ticks = 45, throttleTier: 0 | 1 | 2 | 3 = 1): SimEvent[] {
  const evs: SimEvent[] = []; s.turret.fireCooldown = 0;
  for (let t = 0; t < ticks; t += 1) evs.push(...stepSim(s, { aimX, aimY, holdFire: t === 0, throttleTier }));
  return evs;
}

describe('Batch 3B expansion cards (#25, #32, #45, #46, #53)', () => {
  it('enforces staged export separation, copy redlines, exclusions/conflicts, 96-key CardModifiers, and purity', () => {
    expect(EXPANSION_UPGRADE_CARDS.length).toBe(20); expect(EXPANSION_IMPLEMENTED_CARDS.length).toBe(20);
    expect(ALL_UPGRADE_CARDS.length).toBe(UPGRADE_CARDS.length + 20); expect(ALL_IMPLEMENTED_UPGRADE_CARDS.length).toBe(40);
    expect(BATCH3B_EXPANSION_CARDS.map((c) => c.id)).toEqual([...BATCH3B_IDS]);
    const base = createSimState(350001);
    expect(Object.keys(base.cardMods).length).toBe(96); expect(base.expansionMods).toBeUndefined();

    const forbidden = /僵尸|丧尸|波次|(?<![a-z])zombies?(?![a-z])|(?<![a-z])plants?(?![a-z])|(?<![a-z])zergs?(?![a-z])|(?<![a-z])waves?(?![a-z])|(?<![a-z])boss(?:es)?(?![a-z])/iu;
    const staleNamesRe = /冷膛点射|蓄荷雷链|裂潮收割/;
    const devCopyRe = /\(\s*\d+\s*,\s*\d+\s*\)|x\s*[∈=]|y\s*[∈=]|px|单位|路宽|路距|距内|\d+u\b|max\(|min\(|√/i;
    const allKnown = { ...CARD_BY_ID, ...EXPANSION_CARD_BY_ID, ...BATCH3A_CARD_BY_ID, ...BATCH3B_CARD_BY_ID };

    for (const id of BATCH3B_IDS) {
      const card = BATCH3B_CARD_BY_ID[id]!; const meta = getCardVisualMeta(id)!;
      expect(meta).toBe(BATCH3B_VISUAL_META_BY_ID[id]);
      expect(card.oneLiner.length).toBeLessThanOrEqual(28); expect(card.ruleHook.ruleChangeSummary.length).toBeLessThanOrEqual(192);
      expect(card.ruleHook.playstyleShift.trim().length).toBeGreaterThanOrEqual(12);
      expect(meta.cardSummary.length).toBeLessThanOrEqual(25); expect(meta.detailSummary.length).toBeLessThanOrEqual(165);
      expect(/\d/.test(meta.cardSummary)).toBe(false);
      for (const fs of [14, 13] as const) expect(meta.cardSummary.length % Math.floor(410 / fs) === 1).toBe(false);
      expect(devCopyRe.test(meta.cardSummary) || devCopyRe.test(meta.detailSummary)).toBe(false);
      const allCopy = `${card.name} ${card.oneLiner} ${card.ruleHook.ruleChangeSummary} ${card.ruleHook.playstyleShift} ${card.ruleHook.tradeoffSummary} ${meta.cardSummary} ${meta.detailSummary}`;
      expect(forbidden.test(allCopy)).toBe(false); expect(staleNamesRe.test(allCopy)).toBe(false);
      expect(meta.synergyPartnerIds.length).toBeGreaterThanOrEqual(2);
      for (const pid of meta.synergyPartnerIds) {
        const partner = allKnown[pid]!; expect(partner).toBeDefined();
        expect(card.draftPolicy.exclusiveGroup !== undefined && card.draftPolicy.exclusiveGroup === partner.draftPolicy.exclusiveGroup).toBe(false);
        expect(card.draftPolicy.conflictsWithCardIds?.includes(pid) ?? false).toBe(false);
        expect(partner.draftPolicy.conflictsWithCardIds?.includes(id) ?? false).toBe(false);
        const exA = card.draftPolicy.excludedTurrets ?? []; const exB = partner.draftPolicy.excludedTurrets ?? [];
        expect(TURRETS.some((t) => !exA.includes(t.id) && !exB.includes(t.id))).toBe(true);
      }
    }

    expect(BATCH3B_CARD_BY_ID['chassis-slag-bleed-cooler']!.draftPolicy.exclusiveGroup).toBe('cooling_rule_override');
    expect(BATCH3B_CARD_BY_ID['chassis-slag-bleed-cooler']!.draftPolicy.conflictsWithCardIds).toEqual(['chassis-overheat-blast', 'chassis-furnace-overpressure']);
    expect(BATCH3B_CARD_BY_ID['chassis-choke-bore-sabot']!.draftPolicy.exclusiveGroup).toBe('projectile_geometry_override');
    expect(BATCH3B_CARD_BY_ID['chassis-choke-bore-sabot']!.draftPolicy.conflictsWithCardIds ?? []).not.toContain('ballistics-trifurcate-prism');
    for (const tid of ['ridgebreaker', 'ashlance', 'cinderlob', 'tidereel'] as const) expect(applyUpgradeCard(makeRealTurret(351, tid, 5), 'chassis-choke-bore-sabot')).toBe(false);
    for (const tid of ['mawbore', 'ashrain'] as const) expect(applyUpgradeCard(makeRealTurret(352, tid, 5), 'chassis-choke-bore-sabot')).toBe(true);
    const conflictA = makeRealTurret(353, 'ridgebreaker', 5);
    expect(applyUpgradeCard(conflictA, 'chassis-slag-bleed-cooler')).toBe(true); expect(applyUpgradeCard(conflictA, 'chassis-overheat-blast')).toBe(false); expect(applyUpgradeCard(conflictA, 'chassis-furnace-overpressure')).toBe(false);
    const conflictB = makeRealTurret(354, 'ridgebreaker', 5);
    expect(applyUpgradeCard(conflictB, 'chassis-overheat-blast')).toBe(true); expect(applyUpgradeCard(conflictB, 'chassis-slag-bleed-cooler')).toBe(false);
    for (const rel of ['src/sim/cardsExpansion.ts', 'src/sim/hash.ts', 'src/sim/types.ts', 'src/data/cardsExpansion.ts']) {
      expect(/\bas\s+any\b/.test(readFileSync(resolve(process.cwd(), rel), 'utf8'))).toBe(false);
    }
  });

  it('#25 chassis-slag-bleed-cooler pauses cooling while firing & first 0.25s, blocks 0-heat AFK & overheat, caps band <= 36 DPS, and slows inside 190u band', () => {
    const s = makeSim(350101, { coolRate: 24, heatPerShot: 10, fireRate: 2 });
    expect(applyUpgradeCard(s, 'chassis-slag-bleed-cooler')).toBe(true);
    const inside = makeAsher({ id: 101, y: DEFENSE_LINE_Y - 100, hp: 500, maxHp: 500, speed: 60, vy: 60, armor: 0 });
    const heavy = makeAsher({ id: 102, x: TURRET_X + 40, y: DEFENSE_LINE_Y - 100, hp: 500, maxHp: 500, speed: 60, vy: 60, armor: 100, kbResist: 0.6, hardness: 0.7 });
    const outside = makeAsher({ id: 103, y: DEFENSE_LINE_Y - 220, hp: 500, maxHp: 500, speed: 60, vy: 60 });
    s.ashers.push(inside, heavy, outside);

    // 1. AFK 0-heat guard: 0 heat + cease-fire 30 ticks -> ZERO burn & ZERO slow
    s.turret.heat = 0; const yBeforeAfk = inside.y;
    for (let t = 0; t < 30; t += 1) stepSim(s, { aimX: TURRET_X, aimY: 100, holdFire: false });
    expect(inside.hp).toBe(500); expect(s.expansionMods?.slagBleedActive).toBe(false); expect(inside.y - yBeforeAfk).toBeCloseTo(30, 1);

    // 2. Active firing & first 14 ticks (0..13) of post-recovery cease-fire pause passive cooling (0x)
    inside.y = DEFENSE_LINE_Y - 100; heavy.y = DEFENSE_LINE_Y - 100; outside.y = DEFENSE_LINE_Y - 220;
    s.turret.heat = 40; s.turret.fireCooldown = 10;
    stepSim(s, { aimX: TURRET_X, aimY: 100, holdFire: true });
    expect(s.turret.heat).toBe(40); expect(s.expansionMods?.slagBleedCeaseTicks).toBe(0);
    s.turret.fireCooldown = 0;
    for (let t = 0; t < 14; t += 1) { inside.y = DEFENSE_LINE_Y - 100; stepSim(s, { aimX: TURRET_X, aimY: 100, holdFire: false }); }
    expect(s.turret.heat).toBe(40); expect(s.expansionMods?.slagBleedActive).toBe(false); expect(inside.hp).toBe(500);

    // 3. Tick 15 (>= 0.25s) resumes cooling, deploys band, damages & slows inside (heavy resists part), skips outside
    const insideY0 = DEFENSE_LINE_Y - 100; const heavyY0 = DEFENSE_LINE_Y - 100; const outsideY0 = DEFENSE_LINE_Y - 220;
    inside.y = insideY0; heavy.y = heavyY0; outside.y = outsideY0;
    stepSim(s, { aimX: TURRET_X, aimY: 100, holdFire: false });
    expect(s.turret.heat).toBeLessThan(40); expect(s.expansionMods?.slagBleedActive).toBe(true);
    expect(s.expansionMods?.slagBleedHeatRatio).toBeGreaterThan(0); expect(s.expansionMods?.slagBleedCurrentDps).toBeCloseTo(24 * 0.85, 2);
    expect(inside.hp).toBeLessThan(500); expect(outside.hp).toBe(500);
    const softStep = inside.y - insideY0; const heavyStep = heavy.y - heavyY0; const outStep = outside.y - outsideY0;
    expect(softStep).toBeCloseTo(60 * 0.85 / 60, 3); expect(heavyStep).toBeGreaterThan(softStep); expect(heavyStep).toBeLessThan(outStep);

    // 4. Overheated guard: no heat band while overheated
    const hpPreOh = inside.hp; s.turret.overheated = true; s.turret.heat = 80;
    for (let t = 0; t < 20; t += 1) { inside.y = DEFENSE_LINE_Y - 100; stepSim(s, { aimX: TURRET_X, aimY: 100, holdFire: false }); }
    expect(s.expansionMods?.slagBleedActive).toBe(false); expect(inside.hp).toBe(hpPreOh);

    // 5. Hard cap <= 36 DPS even with 5x tuning-cooling-fins and extreme coolRate
    const capped = makeSim(350102, { coolRate: 120, maxHeat: 500 });
    expect(applyUpgradeCard(capped, 'chassis-slag-bleed-cooler')).toBe(true);
    for (let k = 0; k < 5; k += 1) applyFieldTuning(capped, 'tuning-cooling-fins');
    const dummy = makeAsher({ id: 110, y: DEFENSE_LINE_Y - 80, hp: 5000, maxHp: 5000 });
    capped.ashers.push(dummy); capped.turret.heat = 400;
    for (let t = 0; t < 14; t += 1) stepSim(capped, { aimX: TURRET_X, aimY: 100, holdFire: false });
    const hpStart = dummy.hp;
    for (let t = 0; t < 60; t += 1) stepSim(capped, { aimX: TURRET_X, aimY: 100, holdFire: false });
    expect(capped.expansionMods?.slagBleedCurrentDps).toBe(36); expect(hpStart - dummy.hp).toBeCloseTo(36, 1);
  });

  it('#32 chassis-choke-bore-sabot converges spread/heatSpread to 0.15x, boosts speed 1.4x & pierce +2, extends mawbore range to 345px (460u), with 0.74x rate & 1.40x heat', () => {
    const baseMaw = makeRealTurret(350201, 'mawbore', 3, 5000); const sabotMaw = makeRealTurret(350201, 'mawbore', 3, 5000);
    baseMaw.turret.spec = { ...baseMaw.turret.spec, critChance: 0 }; sabotMaw.turret.spec = { ...sabotMaw.turret.spec, critChance: 0 };
    const { spreadRad: prevSpread, heatSpreadRad: prevHeatSpread = 0, projectileSpeed: prevSpeed, pierce: prevPierce, fireRate: prevRate, heatPerShot: prevHeat } = sabotMaw.turret.spec;
    expect(applyUpgradeCard(sabotMaw, 'chassis-choke-bore-sabot')).toBe(true);
    expect(sabotMaw.turret.spec.spreadRad).toBeCloseTo(prevSpread * 0.15, 3);
    expect(sabotMaw.turret.spec.heatSpreadRad).toBeCloseTo(prevHeatSpread * 0.15, 3);
    expect(sabotMaw.turret.spec.projectileSpeed).toBeCloseTo(prevSpeed * 1.4, 2);
    expect(sabotMaw.turret.spec.pierce).toBe(prevPierce + 2);
    expect(sabotMaw.turret.spec.optimalRangeMax).toBe(345);
    expect(sabotMaw.turret.spec.fireRate).toBeCloseTo(prevRate * 0.74, 3);
    expect(sabotMaw.turret.spec.heatPerShot).toBeCloseTo(prevHeat * 1.4, 3);

    const targetY = baseMaw.turret.y - 330;
    baseMaw.ashers.push(makeAsher({ id: 201, y: targetY, hp: 5000, maxHp: 5000, radius: 18 }));
    sabotMaw.ashers.push(makeAsher({ id: 201, y: targetY, hp: 5000, maxHp: 5000, radius: 18 }));
    const baseHits = fireOnce(baseMaw, TURRET_X, targetY, 45).filter((e): e is HitEvent => e.type === 'hit');
    const sabotHits = fireOnce(sabotMaw, TURRET_X, targetY, 45).filter((e): e is HitEvent => e.type === 'hit');
    expect(baseHits.length).toBeGreaterThan(0); expect(sabotHits.length).toBeGreaterThan(baseHits.length);
    expect(sabotHits[0]!.damage).toBeCloseTo(56, 1); expect(baseHits[0]!.damage).toBeLessThan(50);

    const lineSim = makeRealTurret(350202, 'mawbore', 3, 5000);
    lineSim.turret.spec = { ...lineSim.turret.spec, critChance: 0 };
    expect(applyUpgradeCard(lineSim, 'chassis-choke-bore-sabot')).toBe(true);
    for (let i = 0; i < 4; i += 1) lineSim.ashers.push(makeAsher({ id: 210 + i, y: 660 - i * 48, hp: 2000, maxHp: 2000 }));
    expect(new Set(fireOnce(lineSim, TURRET_X, 450, 45).filter((e): e is HitEvent => e.type === 'hit').map((h) => h.targetId)).size).toBe(4);

    const ash = makeRealTurret(350203, 'ashrain', 3, 5000);
    expect(applyUpgradeCard(ash, 'chassis-choke-bore-sabot')).toBe(true);
    expect(ash.turret.spec.optimalRangeMax).toBe(860); expect(ash.turret.spec.pierce).toBe(3);
  });

  it('#45 ballistics-slag-contagion applies 0.85x clean-target tax, spreads all active negative statuses to <=3 neighbors with blight dmg, and caps chain depth & per-tick triggers <= 2', () => {
    const s = makeSim(350301, { damage: 100, pierce: 0 }, 3);
    expect(applyUpgradeCard(s, 'ballistics-slag-contagion')).toBe(true);
    const clean = makeAsher({ id: 301, x: TURRET_X - 80, y: 500, hp: 500, maxHp: 500 });
    const marked = makeAsher({ id: 302, x: TURRET_X + 80, y: 500, hp: 500, maxHp: 500, snareTicksLeft: 180, snareSpeedMult: 0.7 });
    s.ashers.push(clean, marked);
    expect(fireOnce(s, clean.x, clean.y, 40).find((e): e is HitEvent => e.type === 'hit' && e.targetId === 301)!.damage).toBeCloseTo(85, 1);
    expect(fireOnce(s, marked.x, marked.y, 40).find((e): e is HitEvent => e.type === 'hit' && e.targetId === 302)!.damage).toBeCloseTo(100, 1);

    const spreadSim = makeSim(350302, { damage: 100, pierce: 0 }, 3);
    expect(applyUpgradeCard(spreadSim, 'ballistics-slag-contagion')).toBe(true);
    expect(applyUpgradeCard(spreadSim, 'ballistics-ember-detonator')).toBe(true);
    applyFieldTuning(spreadSim, 'tuning-barrel-rifling');
    const carrier = makeAsher({
      id: 310, x: TURRET_X, y: 500, hp: 40, maxHp: 100, snareTicksLeft: 60, snareSpeedMult: 0.65,
      ruptureMarkTicksLeft: 60, ruptureBonusRatio: 0.18, arcAnchorTicksLeft: 60, emberChargeCount: 1,
      emberChargeTicksLeft: 80, shredResonanceTicksLeft: 60, shredResonanceReduction: 0.25,
    });
    spreadSim.expansionMods!.globalEmberChargeCount = 1;
    spreadSim.burnZones.push({ id: 9001, x: TURRET_X, y: 500, radius: 40, dps: 16, armorShred: 0.4, remainingTicks: 60, maxTicks: 60 });
    const n1 = makeAsher({ id: 311, x: TURRET_X - 40, y: 500, hp: 400, maxHp: 400 });
    const n2 = makeAsher({ id: 312, x: TURRET_X + 50, y: 500, hp: 400, maxHp: 400 });
    const n3 = makeAsher({ id: 313, x: TURRET_X, y: 440, hp: 400, maxHp: 400 });
    const n4 = makeAsher({ id: 314, x: TURRET_X, y: 410, hp: 400, maxHp: 400 });
    const far = makeAsher({ id: 315, x: TURRET_X + 180, y: 500, hp: 400, maxHp: 400 });
    spreadSim.ashers.push(carrier, n1, n2, n3, n4, far);
    const contEvs = fireOnce(spreadSim, TURRET_X, 500, 26).filter((e): e is SlagContagionEvent => e.type === 'slag_contagion');
    expect(contEvs.length).toBe(1); expect(contEvs[0]!.targetCount).toBe(3); expect(contEvs[0]!.chainDepth).toBe(1);
    expect(contEvs[0]!.damage).toBeCloseTo(26 * (1 + spreadSim.cardMods.tuningDamageBonus), 1);
    for (const n of [n1, n2, n3]) {
      expect(n.snareTicksLeft).toBeGreaterThan(60); expect(n.ruptureMarkTicksLeft).toBeGreaterThan(60);
      expect(n.arcAnchorTicksLeft).toBeGreaterThan(60); expect(n.emberChargeCount).toBe(1);
      expect(n.shredResonanceTicksLeft).toBeGreaterThan(60); expect(n.scorchBurnTicksLeft).toBeGreaterThan(0);
      expect(n.hp).toBeLessThan(400);
    }
    expect(n4.snareTicksLeft ?? 0).toBe(0); expect(n4.hp).toBe(400);
    expect(far.snareTicksLeft ?? 0).toBe(0); expect(far.hp).toBe(400);
    expect(spreadSim.expansionMods?.globalEmberChargeCount).toBe(3);

    const chainSim = makeSim(350303, { damage: 100, pierce: 0 }, 3);
    expect(applyUpgradeCard(chainSim, 'ballistics-slag-contagion')).toBe(true);
    for (let i = 0; i < 5; i += 1) {
      chainSim.ashers.push(makeAsher({ id: 330 + i, x: TURRET_X, y: 620 - i * 70, hp: 15, maxHp: 100, ...(i === 0 ? { snareTicksLeft: 120, snareSpeedMult: 0.7 } : {}) }));
    }
    const chainEvs = fireOnce(chainSim, TURRET_X, 620, 35).filter((e): e is SlagContagionEvent => e.type === 'slag_contagion');
    expect(chainEvs.length).toBe(2); expect(Math.max(...chainEvs.map((e) => e.chainDepth))).toBeLessThanOrEqual(2);
    expect(chainSim.ashers.map((a) => a.id)).toEqual([333, 334]);

    const lowDmg = makeSim(350304, { damage: 10, pierce: 0 }, 3);
    expect(applyUpgradeCard(lowDmg, 'ballistics-slag-contagion')).toBe(true);
    lowDmg.ashers.push(makeAsher({ id: 340, y: 500, hp: 5, maxHp: 100, snareTicksLeft: 60, snareSpeedMult: 0.7 }), makeAsher({ id: 341, x: TURRET_X + 40, y: 500, hp: 200, maxHp: 200 }));
    const lowEvs = fireOnce(lowDmg, TURRET_X, 500, 35).filter((e): e is SlagContagionEvent => e.type === 'slag_contagion');
    expect(lowEvs.length).toBe(1); expect(lowEvs[0]!.damage).toBeCloseTo(20, 1);

    const cleanDeath = makeSim(350305, { damage: 100, pierce: 0 }, 3);
    expect(applyUpgradeCard(cleanDeath, 'ballistics-slag-contagion')).toBe(true);
    cleanDeath.ashers.push(makeAsher({ id: 350, y: 500, hp: 20, maxHp: 100 }), makeAsher({ id: 351, x: TURRET_X + 40, y: 500, hp: 200, maxHp: 200 }));
    expect(fireOnce(cleanDeath, TURRET_X, 500, 35).filter((e) => e.type === 'slag_contagion').length).toBe(0);
    expect(cleanDeath.ashers.find((a) => a.id === 351)!.hp).toBe(200);
  });

  it('#46 ballistics-shred-resonance scales arcs by effectiveArmorShred (max 3), debuffs shield DR -25% multiplicatively for 3.0s, normalizes #01/mawbore with 0.15s CD, and taxes soft targets 0.88x', () => {
    const s = makeSim(350401, { damage: 100, pierce: 0 }, 5, 5000, 0.65);
    expect(applyUpgradeCard(s, 'ballistics-shred-resonance')).toBe(true);
    const soft = makeAsher({ id: 401, x: TURRET_X - 100, y: 500, hp: 500, maxHp: 500, shield: 0, hardness: 0.1 });
    const hard = makeAsher({ id: 402, x: TURRET_X + 40, y: 500, hp: 500, maxHp: 500, shield: 0, hardness: 0.45 });
    const neighbors = [0, 1, 2, 3].map((i) => makeAsher({ id: 410 + i, x: TURRET_X + 40 + (i - 1.5) * 28, y: 470, hp: 400, maxHp: 400, shield: 200, maxShield: 200, shieldDamageReduction: 0.5 }));
    const farNeighbor = makeAsher({ id: 420, x: TURRET_X + 180, y: 500, hp: 400, maxHp: 400 });
    s.ashers.push(soft, hard, ...neighbors, farNeighbor);

    const softEvs = fireOnce(s, soft.x, soft.y, 40);
    expect(softEvs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === 401)!.damage).toBeCloseTo(88, 1);
    expect(softEvs.filter((e) => e.type === 'arc_chain').length).toBe(0);

    const hardEvs = fireOnce(s, hard.x, hard.y, 40);
    expect(hardEvs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === 402)!.damage).toBeCloseTo(100, 1);
    const arcs = hardEvs.filter((e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'shred_resonance');
    expect(arcs.length).toBe(3); expect(arcs[0]!.damage).toBeCloseTo(32, 1); expect(farNeighbor.hp).toBe(400);

    const debuffed = neighbors.find((n) => (n.shredResonanceTicksLeft ?? 0) > 0)!;
    expect(debuffed.shredResonanceReduction).toBeCloseTo(0.25, 3);
    const drTest = makeSim(350402, { damage: 100, pierce: 0 }, 5, 5000, 0);
    const tDeb = makeAsher({ id: 430, x: TURRET_X - 50, y: 500, hp: 500, maxHp: 500, shield: 300, maxShield: 300, shieldDamageReduction: 0.5, shredResonanceTicksLeft: 180, shredResonanceReduction: 0.25 });
    const tCln = makeAsher({ id: 431, x: TURRET_X + 50, y: 500, hp: 500, maxHp: 500, shield: 300, maxShield: 300, shieldDamageReduction: 0.5 });
    drTest.ashers.push(tDeb, tCln);
    expect(fireOnce(drTest, tDeb.x, tDeb.y, 35).find((e): e is HitEvent => e.type === 'hit' && e.targetId === 430)!.shieldDamage).toBeCloseTo(62.5, 1);
    expect(fireOnce(drTest, tCln.x, tCln.y, 35).find((e): e is HitEvent => e.type === 'hit' && e.targetId === 431)!.shieldDamage).toBeCloseTo(50, 1);
    for (let t = 0; t < 185; t += 1) stepSim(drTest, { aimX: TURRET_X, aimY: 100, holdFire: false });
    expect(tDeb.shredResonanceTicksLeft).toBe(0); expect(tDeb.shredResonanceReduction).toBe(0);

    const maw = makeRealTurret(350403, 'mawbore', 5, 5000);
    maw.turret.spec = { ...maw.turret.spec, critChance: 0, spreadRad: 0, heatSpreadRad: 0 };
    expect(applyUpgradeCard(maw, 'ballistics-shred-resonance')).toBe(true);
    maw.ashers.push(makeAsher({ id: 440, x: TURRET_X, y: 700, hp: 1000, maxHp: 1000, shield: 500, maxShield: 500 }), makeAsher({ id: 441, x: TURRET_X - 40, y: 690 }), makeAsher({ id: 442, x: TURRET_X + 40, y: 690 }));
    expect(fireOnce(maw, TURRET_X, 700, 35).filter((e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'shred_resonance').length).toBe(2);

    const splitSim = makeRealTurret(350404, 'ridgebreaker', 5, 5000);
    splitSim.turret.spec = { ...splitSim.turret.spec, critChance: 0 };
    expect(applyUpgradeCard(splitSim, 'ballistics-trifurcate-prism')).toBe(true);
    expect(applyUpgradeCard(splitSim, 'ballistics-shred-resonance')).toBe(true);
    splitSim.ashers.push(makeAsher({ id: 450, x: TURRET_X, y: 600, hp: 1000, maxHp: 1000, shield: 500, maxShield: 500 }), makeAsher({ id: 451, x: TURRET_X + 40, y: 600 }));
    const splitArcs = fireOnce(splitSim, TURRET_X, 600, 35).filter((e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'shred_resonance');
    expect(splitArcs.length).toBe(1); expect(splitArcs[0]!.damage).toBeCloseTo(32, 1);

    const rico = makeSim(350405, { damage: 100, pierce: 0 }, 5, 5000, 0.6);
    expect(applyUpgradeCard(rico, 'ballistics-ricochet-edge')).toBe(true);
    expect(applyUpgradeCard(rico, 'ballistics-shred-resonance')).toBe(true);
    rico.ashers.push(makeAsher({ id: 460, x: TURRET_X, y: 550 }), makeAsher({ id: 461, x: TURRET_X + 55, y: 550, shield: 200, maxShield: 200 }), makeAsher({ id: 462, x: TURRET_X + 105, y: 550 }));
    const ricoEvs = fireOnce(rico, TURRET_X, 550, 45);
    expect(ricoEvs.filter((e): e is HitEvent => e.type === 'hit' && e.targetId === 461).length).toBe(1);
    expect(ricoEvs.filter((e) => e.type === 'arc_chain').length).toBe(0);
  });

  it('#53 survival-emergency-bulkhead reduces maxHp to 0.85x, intercepts all lethal hull sources to 1 HP, clears heat/overheat, grants 2.2s invuln & 1.25x fire rate, applies 0.65x cool rest of tide, and resets cross-tide', () => {
    const s = makeSim(350501, { fireRate: 2.0, coolRate: 20, heatPerShot: 0 }, 5, 200);
    expect(applyUpgradeCard(s, 'survival-emergency-bulkhead')).toBe(true);
    expect(s.maxHp).toBe(170); expect(s.hp).toBe(170);

    s.hp = 10; s.turret.heat = 100; s.turret.overheated = true; s.turret.overheatExtraLockTicks = 45;
    s.ashers.push(makeAsher({ id: 501, y: DEFENSE_LINE_Y - 1, vy: 120, speed: 120, contactDamage: 50 }), makeAsher({ id: 502, x: TURRET_X + 30, y: DEFENSE_LINE_Y - 1, vy: 120, speed: 120, contactDamage: 50 }));
    const evs1 = stepSim(s, { aimX: TURRET_X, aimY: 100, holdFire: false });
    expect(s.phase).toBe('combat'); expect(s.hp).toBe(1); expect(s.turret.heat).toBe(0);
    expect(s.turret.overheated).toBe(false); expect(s.turret.overheatExtraLockTicks).toBe(0);
    expect(s.expansionMods?.bulkheadUsedThisTide).toBe(true); expect(s.expansionMods?.bulkheadInvulnTicksLeft).toBe(132);
    expect(s.expansionMods?.bulkheadCoolPenaltyActive).toBe(true);
    expect(evs1.some((e) => e.type === 'overheat' && e.entered === false)).toBe(true);
    expect(evs1.some((e): e is EmergencyBulkheadEvent => e.type === 'emergency_bulkhead' && e.invulnTicks === 132)).toBe(true);

    s.turret.fireCooldown = 0; stepSim(s, { aimX: TURRET_X, aimY: 100, holdFire: true });
    expect(s.turret.fireCooldown).toBeCloseTo(1 / (2.0 * 1.25), 3);
    s.ashers.push(makeAsher({ id: 503, archetype: 'spitter', y: 400, stopRange: 500, contactDamage: 99, rangedCooldownTicks: 1, rangedAttackIntervalTicks: 60 }));
    stepSim(s, { aimX: TURRET_X, aimY: 100, holdFire: false });
    expect(s.hp).toBe(1); expect(s.phase).toBe('combat');

    s.ashers.length = 0;
    for (let t = 0; t < 130; t += 1) stepSim(s, { aimX: TURRET_X, aimY: 100, holdFire: false });
    expect(s.expansionMods?.bulkheadInvulnTicksLeft).toBe(0);
    s.turret.fireCooldown = 0; stepSim(s, { aimX: TURRET_X, aimY: 100, holdFire: true });
    expect(s.turret.fireCooldown).toBeCloseTo(1 / 2.0, 3);
    s.turret.heat = 50; stepSim(s, { aimX: TURRET_X, aimY: 100, holdFire: false });
    expect(50 - s.turret.heat).toBeCloseTo(20 * 0.65 / 60, 4);

    beginTide(s, 6, [], emptyTideProvider);
    expect(s.expansionMods?.bulkheadUsedThisTide).toBe(false); expect(s.expansionMods?.bulkheadCoolPenaltyActive).toBe(false);
    expect(s.expansionMods?.bulkheadInvulnTicksLeft).toBe(0);
    s.turret.heat = 50; stepSim(s, { aimX: TURRET_X, aimY: 100, holdFire: false });
    expect(50 - s.turret.heat).toBeCloseTo(20 / 60, 4);

    s.hp = 5; s.ashers.push(makeAsher({ id: 510, archetype: 'spitter', y: 400, stopRange: 500, contactDamage: 40, rangedCooldownTicks: 1, rangedAttackIntervalTicks: 60 }));
    stepSim(s, { aimX: TURRET_X, aimY: 100, holdFire: false });
    expect(s.hp).toBe(1); expect(s.phase).toBe('combat');
    s.expansionMods!.bulkheadInvulnTicksLeft = 0; s.ashers[0]!.rangedCooldownTicks = 1;
    stepSim(s, { aimX: TURRET_X, aimY: 100, holdFire: false });
    expect(s.phase).toBe('defeat'); expect(s.hp).toBe(0);

    const selfBurnSim = makeSim(350502, { heatPerShot: 50, maxHeat: 100 }, 5, 200);
    expect(applyUpgradeCard(selfBurnSim, 'survival-emergency-purge-shield')).toBe(true);
    expect(applyUpgradeCard(selfBurnSim, 'survival-emergency-bulkhead')).toBe(true);
    selfBurnSim.hp = 5; selfBurnSim.turret.heat = 80;
    stepSim(selfBurnSim, { aimX: TURRET_X, aimY: 100, holdFire: true });
    expect(selfBurnSim.phase).toBe('combat'); expect(selfBurnSim.hp).toBe(1);
    expect(selfBurnSim.turret.overheated).toBe(false); expect(selfBurnSim.turret.heat).toBe(0);

    const bossSim = makeSim(350503, { heatPerShot: 0 }, 10, 200);
    expect(applyUpgradeCard(bossSim, 'survival-emergency-bulkhead')).toBe(true);
    bossSim.hp = 5;
    bossSim.ashers.push(makeAsher({
      id: 520, kind: 'tidebringer-veilcaster', name: '灰幕铸潮者', archetype: 'warden', isBoss: true, formIndex: 2,
      tidebringerId: 'tidebringer-veilcaster', entranceComplete: true, y: 450, radius: 42, hp: 2000, maxHp: 2000,
      contactDamage: 35, telegraphKind: 'ranged_barrage', telegraphTicksLeft: 1, telegraphTotalTicks: 57,
    }));
    stepSim(bossSim, { aimX: TURRET_X, aimY: 100, holdFire: false });
    expect(bossSim.phase).toBe('combat'); expect(bossSim.hp).toBe(1);
    expect(bossSim.expansionMods?.bulkheadUsedThisTide).toBe(true); expect(bossSim.expansionMods?.bulkheadInvulnTicksLeft).toBe(132);
  });

  it('guarantees JSON round-trip determinism across all 5 Batch 3B cards and bit-identical baseline 20-card hash parity', () => {
    const baseA = createSimState(350901, { totalTides: 3 }); const baseB = createSimState(350901, { totalTides: 3 });
    for (let t = 0; t < 180; t += 1) {
      const inp = { aimX: TURRET_X + Math.sin(t * 0.07) * 90, aimY: 360, holdFire: t % 30 < 20 };
      stepSim(baseA, inp); stepSim(baseB, inp);
    }
    expect(hashSimState(baseA)).toBe(hashSimState(baseB)); expect(baseA.expansionMods).toBeUndefined();

    const runA = makeRealTurret(350902, 'mawbore', 5, 160);
    for (const c of BATCH3B_EXPANSION_CARDS) expect(applyUpgradeCard(runA, c.id)).toBe(true);
    for (let i = 0; i < 6; i += 1) {
      runA.ashers.push(makeAsher({
        id: 900 + i, x: TURRET_X + (i - 2.5) * 35, y: 680 - (i % 3) * 45, hp: 140, maxHp: 140,
        shield: i % 2 === 0 ? 60 : 0, maxShield: i % 2 === 0 ? 60 : 0, hardness: i % 2 === 0 ? 0.5 : 0.1,
        shieldDamageReduction: 0.4, speed: 30, vy: 30, contactDamage: 25, snareTicksLeft: i === 0 ? 90 : 0, snareSpeedMult: 0.7,
      }));
    }
    for (let t = 0; t < 40; t += 1) stepSim(runA, { aimX: TURRET_X, aimY: 640, holdFire: t < 15 });
    const runB = JSON.parse(JSON.stringify(runA)) as SimState;
    expect(hashSimState(runA)).toBe(hashSimState(runB));
    for (let t = 0; t < 180; t += 1) {
      const inp = { aimX: TURRET_X + ((t % 40) - 20) * 3, aimY: 620, holdFire: t % 45 < 18 };
      stepSim(runA, inp); stepSim(runB, inp);
    }
    expect(hashSimState(runA)).toBe(hashSimState(runB));
  });

  it('[P2-1] #53 intercepts lethal #16 overheat self-burn during intermission, keeps post-leave state intact, and resets next tide', () => {
    const s = makeSim(350504, { fireRate: 2.0, heatPerShot: 50, maxHeat: 100, coolRate: 0 }, 5, 200);
    expect(applyUpgradeCard(s, 'survival-emergency-purge-shield')).toBe(true);
    expect(applyUpgradeCard(s, 'survival-emergency-bulkhead')).toBe(true);
    s.phase = 'intermission'; s.tideState.intermissionTicksLeft = 30; s.tideState.intermissionDurationTicks = 30;
    s.tideState.pendingSpawns = []; s.hp = 4; s.turret.heat = 95;
    s.turret.throttleTier = 0; s.turret.fireCooldownTier = 0; s.turret.fireCooldown = 0.5;
    const evs = stepSim(s, { aimX: TURRET_X, aimY: 100, holdFire: false, throttleTier: 3 });
    expect(s.phase).toBe('intermission');
    expect(s.hp).toBe(1); expect(s.turret.heat).toBe(0); expect(s.turret.overheated).toBe(false);
    expect(s.expansionMods?.bulkheadUsedThisTide).toBe(true);
    expect(s.expansionMods?.bulkheadCoolPenaltyActive).toBe(true);
    expect(s.expansionMods?.bulkheadInvulnTicksLeft).toBe(0);
    expect(evs.some((e): e is EmergencyBulkheadEvent => e.type === 'emergency_bulkhead' && e.remainingHp === 1)).toBe(true);
    beginTide(s, 6, [], emptyTideProvider);
    expect(s.expansionMods?.bulkheadUsedThisTide).toBe(false);
    expect(s.expansionMods?.bulkheadCoolPenaltyActive).toBe(false);
  });

  it('[P2-2] #45 emits exact targetCount and t0..t2 coords when depth-2 contagion kills preempt depth-1 siblings', () => {
    const s = makeSim(350306, { damage: 100, pierce: 0 }, 3);
    expect(applyUpgradeCard(s, 'ballistics-slag-contagion')).toBe(true);
    for (let i = 0; i < 5; i += 1) {
      s.ashers.push(makeAsher({ id: 360 + i, x: TURRET_X + i * 10, y: 500, hp: 15, maxHp: 100, ...(i === 0 ? { snareTicksLeft: 120, snareSpeedMult: 0.7 } : {}) }));
    }
    const evs = fireOnce(s, TURRET_X, 500, 35).filter((e): e is SlagContagionEvent => e.type === 'slag_contagion');
    expect(evs.length).toBe(2);
    const d1 = evs.find((e) => e.chainDepth === 1)!; const d2 = evs.find((e) => e.chainDepth === 2)!;
    expect(d2.targetCount).toBe(3);
    expect(d1.targetCount).toBe(1);
    expect(d1.t0x).toBe(TURRET_X + 10); expect(d1.t0y).toBe(500);
    expect(d1.t1x).toBeUndefined(); expect(d1.t2x).toBeUndefined();
    expect(d1.targetCount + d2.targetCount).toBe(4);
    expect(s.ashers.length).toBe(0);
  });

  it('[Q6-P0-1] #32 raises heatPerShotMultiplier to 1.40 so mawbore + 3x cooling-fins overheats finitely in < 30s', () => {
    const eff = BATCH3B_CARD_BY_ID['chassis-choke-bore-sabot']!.ruleHook.effects[0]!;
    expect(eff.kind === 'choke_bore_sabot' && eff.heatPerShotMultiplier).toBe(1.4);
    const s = makeRealTurret(360101, 'mawbore', 5, 5000);
    expect(applyUpgradeCard(s, 'chassis-choke-bore-sabot')).toBe(true);
    for (let k = 0; k < 3; k += 1) applyFieldTuning(s, 'tuning-cooling-fins');
    const netHeatPerSec = s.turret.spec.fireRate * s.turret.spec.heatPerShot - s.turret.spec.coolRate * (1 + s.cardMods.tuningCoolRateBonus);
    expect(netHeatPerSec).toBeGreaterThan(0);
    let overheatedTick = -1;
    for (let t = 0; t < 30 * 60; t += 1) {
      stepSim(s, { aimX: TURRET_X, aimY: 300, holdFire: true, throttleTier: 1 });
      if (s.turret.overheated) { overheatedTick = t; break; }
    }
    expect(overheatedTick).toBeGreaterThan(0);
    expect(overheatedTick).toBeLessThan(30 * 60);
  });

  it('[Q6-P0-2] #25 cools turret heat normally across intermission without deploying heat band', () => {
    const s = makeSim(360102, { coolRate: 24, heatPerShot: 10, maxHeat: 100 }, 5);
    expect(applyUpgradeCard(s, 'chassis-slag-bleed-cooler')).toBe(true);
    s.phase = 'intermission';
    s.tideState.intermissionTicksLeft = 150;
    s.tideState.intermissionDurationTicks = 150;
    s.tideState.pendingSpawns = [];
    s.turret.heat = 85;
    for (let t = 0; t < 149; t += 1) stepSim(s, { aimX: TURRET_X, aimY: 100, holdFire: false });
    expect(s.phase).toBe('intermission');
    expect(s.turret.heat).toBeLessThan(10);
    expect(s.expansionMods?.slagBleedActive).toBe(false);
  });

  it('[Q6-P0-3] #53 + #06 blocks clean-clear loophole on BOTH lethal breach and lethal #16 overheat self-burn', () => {
    const runBreach = (startHp: number, contactDamage: number) => {
      const s = makeSim(360103, { heatPerShot: 0 }, 5, 200);
      expect(applyUpgradeCard(s, 'tide-blood-surge')).toBe(true);
      expect(applyUpgradeCard(s, 'survival-emergency-bulkhead')).toBe(true);
      s.hp = startHp;
      s.ashers.push(makeAsher({ id: 601, y: DEFENSE_LINE_Y - 1, vy: 120, speed: 120, contactDamage }));
      stepSim(s, { aimX: TURRET_X, aimY: 100, holdFire: false });
      expect(s.hp).toBe(1);
      expect(s.tideState.hullLossInTide ?? 0).toBeGreaterThanOrEqual(s.maxHp * 0.1 - 1e-6);
      s.tideState.pendingSpawns = [];
      stepSim(s, { aimX: TURRET_X, aimY: 100, holdFire: false });
      expect(s.cardMods.activeTideDamageBonus).toBe(0);
      expect(s.cardMods.pendingDraftChoicesCount).toBe(3);
    };
    runBreach(5, 50);
    runBreach(2, 4);

    const sb = makeSim(360104, { heatPerShot: 50, maxHeat: 100 }, 5, 200);
    expect(applyUpgradeCard(sb, 'tide-blood-surge')).toBe(true);
    expect(applyUpgradeCard(sb, 'survival-emergency-purge-shield')).toBe(true);
    expect(applyUpgradeCard(sb, 'survival-emergency-bulkhead')).toBe(true);
    sb.hp = 2; sb.turret.heat = 80;
    stepSim(sb, { aimX: TURRET_X, aimY: 100, holdFire: true });
    expect(sb.hp).toBe(1);
    expect(sb.tideState.hullLossInTide ?? 0).toBeGreaterThanOrEqual(sb.maxHp * 0.1 - 1e-6);
    sb.tideState.pendingSpawns = [];
    stepSim(sb, { aimX: TURRET_X, aimY: 100, holdFire: false });
    expect(sb.cardMods.activeTideDamageBonus).toBe(0);
    expect(sb.cardMods.pendingDraftChoicesCount).toBe(3);
  });

  it('[Q6-P1-1] #53 lowers fireRateBoostMultiplier to 1.25 and caps #53 + #03 combined overdrive <= 2.50x Tier-1', () => {
    const eff = BATCH3B_CARD_BY_ID['survival-emergency-bulkhead']!.ruleHook.effects[0]!;
    expect(eff.kind === 'emergency_bulkhead_last_stand' && eff.fireRateBoostMultiplier).toBe(1.25);
    const s = makeSim(360105, { fireRate: 2.0, heatPerShot: 0 }, 5, 200);
    expect(applyUpgradeCard(s, 'survival-redline-adrenaline')).toBe(true);
    expect(applyUpgradeCard(s, 'survival-emergency-bulkhead')).toBe(true);
    s.hp = 5;
    s.ashers.push(makeAsher({ id: 605, y: DEFENSE_LINE_Y - 1, vy: 120, speed: 120, contactDamage: 40 }));
    stepSim(s, { aimX: TURRET_X, aimY: 100, holdFire: false });
    expect(s.hp).toBe(1);
    s.turret.fireCooldown = 0;
    stepSim(s, { aimX: TURRET_X, aimY: 100, holdFire: true, throttleTier: 1 });
    expect(s.turret.fireCooldown).toBeCloseTo(1 / (2.0 * 2.5), 3);
  });

  it('[Q6-P1-2] #32 converts optimalRangeMinRoadUnits (460) via ROAD_TO_WORLD_SCALE to 345px world on mawbore', () => {
    const s = makeRealTurret(360106, 'mawbore', 5, 5000);
    s.turret.spec = { ...s.turret.spec, critChance: 0 };
    expect(applyUpgradeCard(s, 'chassis-choke-bore-sabot')).toBe(true);
    expect(s.turret.spec.optimalRangeMax).toBe(345);
    const farY = s.turret.y - 420;
    s.ashers.push(makeAsher({ id: 606, y: farY, hp: 5000, maxHp: 5000, radius: 18 }));
    const farHit = fireOnce(s, TURRET_X, farY, 45).find((e): e is HitEvent => e.type === 'hit');
    expect(farHit).toBeDefined();
    expect(farHit!.damage).toBeLessThan(55);
  });

  it('[Q6-P1-3] #25 blocks slow-turret feather-tap cooling and heat band while fireCooldown > 0', () => {
    const s = makeSim(360107, { fireRate: 1.0, coolRate: 24, heatPerShot: 15, maxHeat: 100 }, 5);
    expect(applyUpgradeCard(s, 'chassis-slag-bleed-cooler')).toBe(true);
    const inside = makeAsher({ id: 607, x: TURRET_X + 120, y: DEFENSE_LINE_Y - 100, hp: 500, maxHp: 500 });
    s.ashers.push(inside);
    s.turret.heat = 30; s.turret.fireCooldown = 0;
    stepSim(s, { aimX: TURRET_X, aimY: 100, holdFire: true });
    expect(s.turret.heat).toBe(45);
    for (let t = 0; t < 45; t += 1) stepSim(s, { aimX: TURRET_X, aimY: 100, holdFire: false });
    expect(s.turret.fireCooldown).toBeGreaterThan(0.1);
    expect(s.expansionMods?.slagBleedCeaseTicks).toBe(0);
    expect(s.expansionMods?.slagBleedActive).toBe(false);
    expect(s.turret.heat).toBe(45);
    expect(inside.hp).toBe(500);
    for (let t = 0; t < 30; t += 1) stepSim(s, { aimX: TURRET_X, aimY: 100, holdFire: false });
    expect(s.expansionMods?.slagBleedActive).toBe(true);
    expect(s.turret.heat).toBeLessThan(45);
    expect(inside.hp).toBeLessThan(500);
  });

  it('[Q6-P1-4] #45 gates rollUpgradeChoices & countEligibleUpgrades on status source via SSOT requiresStatusSource while keeping applyUpgradeCard permissive', () => {
    const card45 = BATCH3B_CARD_BY_ID['ballistics-slag-contagion']!;
    expect(card45.draftPolicy.requiresStatusSource).toBe(true);
    const only45: readonly AnyUpgradeCardDef[] = [card45];
    const synthStatusGated: AnyUpgradeCardDef = {
      ...card45,
      id: 'ballistics-synthetic-status-gated',
      name: '合成异常前置卡',
      draftPolicy: { ...card45.draftPolicy, requiresStatusSource: true },
    };
    const ridge = makeRealTurret(360108, 'ridgebreaker', 3, 5000);
    expect(hasBuildStatusSource('ridgebreaker', new Map(), FULL_POOL_WITH_3B)).toBe(false);
    expect(countEligibleUpgrades(ridge, only45)).toBe(0);
    expect(rollUpgradeChoices(ridge, 3, only45)).toEqual([]);
    expect(countEligibleUpgrades(ridge, [synthStatusGated])).toBe(0);
    expect(rollUpgradeChoices(ridge, 3, [synthStatusGated])).toEqual([]);

    // Direct applyUpgradeCard remains permissive on #45 without pre-installing a status source
    const directApplySim = makeRealTurret(3601081, 'ridgebreaker', 3, 5000);
    expect(applyUpgradeCard(directApplySim, 'ballistics-slag-contagion')).toBe(true);

    expect(applyUpgradeCard(ridge, 'ballistics-gravity-tether')).toBe(true);
    expect(hasBuildStatusSource('ridgebreaker', new Map([['ballistics-gravity-tether', 1]]), FULL_POOL_WITH_3B)).toBe(true);
    expect(countEligibleUpgrades(ridge, only45)).toBe(1);
    expect(rollUpgradeChoices(ridge, 3, only45).map((c) => c.id)).toEqual(['ballistics-slag-contagion']);
    expect(countEligibleUpgrades(ridge, [synthStatusGated])).toBe(1);
    expect(rollUpgradeChoices(ridge, 3, [synthStatusGated]).map((c) => c.id)).toEqual([synthStatusGated.id]);

    const cinder = makeRealTurret(360109, 'cinderlob', 3, 5000);
    expect(hasBuildStatusSource('cinderlob', new Map(), FULL_POOL_WITH_3B)).toBe(true);
    expect(countEligibleUpgrades(cinder, only45)).toBe(1);
    expect(rollUpgradeChoices(cinder, 3, only45).map((c) => c.id)).toEqual(['ballistics-slag-contagion']);
  });

  it('[Q6-P1-5/6 + P2-4/5] #46 sets minTide=5, multiplicative -25% shield DR, Boss soft-target exemption, and 0.65x cap', () => {
    const card46 = BATCH3B_CARD_BY_ID['ballistics-shred-resonance']!;
    expect(card46.draftPolicy.minTide).toBe(5);
    const eff46 = card46.ruleHook.effects[0]!;
    expect(eff46.kind === 'shred_resonance_arc' && eff46.maxBaseDamageCapMult).toBe(0.65);
    expect(applyUpgradeCard(makeSim(360110, {}, 3), 'ballistics-shred-resonance')).toBe(false);
    expect(applyUpgradeCard(makeSim(360110, {}, 4), 'ballistics-shred-resonance')).toBe(true);

    const drSim = makeSim(360111, { damage: 100, pierce: 0 }, 5, 5000, 0);
    const ashenP1 = makeAsher({
      id: 611, y: 500, hp: 5000, maxHp: 5000, isBoss: true, shield: 500, maxShield: 500,
      shieldDamageReduction: 0.24, shredResonanceTicksLeft: 180, shredResonanceReduction: 0.25,
    });
    drSim.ashers.push(ashenP1);
    const shHit = fireOnce(drSim, TURRET_X, 500, 35).find((e): e is HitEvent => e.type === 'hit' && e.targetId === 611)!;
    expect(shHit.shieldDamage).toBeCloseTo(82, 1);

    const bossCoreSim = makeSim(360112, { damage: 100, pierce: 0 }, 5, 5000, 0.6);
    expect(applyUpgradeCard(bossCoreSim, 'ballistics-shred-resonance')).toBe(true);
    bossCoreSim.ashers.push(makeAsher({ id: 612, y: 500, hp: 5000, maxHp: 5000, isBoss: true, shield: 0, hardness: 0.1 }));
    expect(fireOnce(bossCoreSim, TURRET_X, 500, 35).find((e): e is HitEvent => e.type === 'hit' && e.targetId === 612)!.damage).toBeCloseTo(100, 1);

    const capSim = makeSim(360113, { damage: 100, pierce: 0 }, 5, 5000, 0.65);
    expect(applyUpgradeCard(capSim, 'ballistics-shred-resonance')).toBe(true);
    capSim.cardMods.activeTideDamageBonus = 2.0;
    capSim.ashers.push(
      makeAsher({ id: 613, y: 500, hp: 5000, maxHp: 5000, shield: 1000, maxShield: 1000 }),
      makeAsher({ id: 614, x: TURRET_X + 35, y: 500, hp: 1000, maxHp: 1000 }),
    );
    const cappedArc = fireOnce(capSim, TURRET_X, 500, 35).find((e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'shred_resonance')!;
    expect(cappedArc.damage).toBeCloseTo(65, 1);
  });

  it('[Q6-P2 + R76-D4/D5] fixes #32/#25 conflicts & cap, #25+#45 linger/contagion, #45 non-stacking burn, #53 intermission invuln & scorch-wake heat/refund', () => {
    expect(BATCH3B_CARD_BY_ID['chassis-choke-bore-sabot']!.draftPolicy.conflictsWithCardIds ?? []).not.toContain('ballistics-trifurcate-prism');
    expect(BATCH3B_CARD_BY_ID['chassis-slag-bleed-cooler']!.draftPolicy.conflictsWithCardIds).toEqual(['chassis-overheat-blast', 'chassis-furnace-overpressure']);
    const eff25 = BATCH3B_CARD_BY_ID['chassis-slag-bleed-cooler']!.ruleHook.effects[0]!;
    expect(eff25.kind === 'slag_bleed_heat_band' && eff25.maxBandDps).toBe(36);

    // [R76-D5] #25 slow lingers (12 ticks) across next tick into projectile clean-target bonus & burn-kill contagion
    const lingerSim = makeSim(360114, { damage: 100, coolRate: 24, heatPerShot: 0, projectileSpeed: 3000 }, 5);
    expect(applyUpgradeCard(lingerSim, 'chassis-slag-bleed-cooler')).toBe(true);
    expect(applyUpgradeCard(lingerSim, 'ballistics-slag-contagion')).toBe(true);
    const victim = makeAsher({ id: 620, x: TURRET_X - 130, y: DEFENSE_LINE_Y - 40, hp: 500, maxHp: 500 });
    const burnVictim = makeAsher({ id: 621, x: TURRET_X + 60, y: DEFENSE_LINE_Y - 40, hp: 1, maxHp: 100 });
    const neighbor = makeAsher({ id: 622, x: TURRET_X + 95, y: DEFENSE_LINE_Y - 40, hp: 500, maxHp: 500 });
    lingerSim.ashers.push(victim, burnVictim, neighbor);
    lingerSim.turret.heat = 50;
    for (let t = 0; t < 15; t += 1) stepSim(lingerSim, { aimX: TURRET_X, aimY: 100, holdFire: false });
    expect(victim.slagBleedSlowTicksLeft).toBeGreaterThanOrEqual(12);
    burnVictim.hp = 0.2;
    lingerSim.burnZones.push({ id: 9100, x: burnVictim.x, y: burnVictim.y, radius: 20, dps: 30, armorShred: 0.35, remainingTicks: 30, maxTicks: 30 });
    lingerSim.turret.fireCooldown = 0;
    const hitEvs: SimEvent[] = [...stepSim(lingerSim, { aimX: victim.x, aimY: victim.y, holdFire: true })];
    for (let t = 0; t < 4; t += 1) hitEvs.push(...stepSim(lingerSim, { aimX: victim.x, aimY: victim.y, holdFire: true }));
    expect(hitEvs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === 620)!.damage).toBeCloseTo(100, 1);
    expect(neighbor.slagBleedSlowTicksLeft ?? 0).toBeGreaterThan(0);

    // [P2-3] #45 scorchBurn + burnZones non-stacking (effective DPS <= max(zone, scorch))
    const burnSim = makeSim(360115, {}, 5);
    expect(applyUpgradeCard(burnSim, 'ballistics-slag-contagion')).toBe(true);
    const roasted = makeAsher({ id: 625, x: TURRET_X, y: 500, hp: 500, maxHp: 500, scorchBurnTicksLeft: 30, scorchBurnDps: 18, scorchBurnArmorShred: 0.35 });
    burnSim.ashers.push(roasted);
    burnSim.burnZones.push({ id: 9101, x: TURRET_X, y: 500, radius: 50, dps: 18, armorShred: 0.35, remainingTicks: 30, maxTicks: 30 });
    stepSim(burnSim, { aimX: TURRET_X, aimY: 100, holdFire: false });
    expect(500 - roasted.hp).toBeCloseTo(18 / 60, 4);
    expect(roasted.scorchBurnTicksLeft).toBe(29);

    // [P2-6] #53 intermission emits invulnTicks: 0
    const imSim = makeSim(360116, { fireRate: 2.0, heatPerShot: 50, maxHeat: 100, coolRate: 0 }, 5, 200);
    expect(applyUpgradeCard(imSim, 'survival-emergency-purge-shield')).toBe(true);
    expect(applyUpgradeCard(imSim, 'survival-emergency-bulkhead')).toBe(true);
    imSim.phase = 'intermission'; imSim.tideState.intermissionTicksLeft = 30; imSim.tideState.intermissionDurationTicks = 30;
    imSim.tideState.pendingSpawns = []; imSim.hp = 4; imSim.turret.heat = 95;
    imSim.turret.throttleTier = 0; imSim.turret.fireCooldownTier = 0; imSim.turret.fireCooldown = 0.5;
    const imEvs = stepSim(imSim, { aimX: TURRET_X, aimY: 100, holdFire: false, throttleTier: 3 });
    const imBh = imEvs.find((e): e is EmergencyBulkheadEvent => e.type === 'emergency_bulkhead')!;
    expect(imBh.invulnTicks).toBe(0);

    // [P2-7 + R76-D4] #53 invuln skips scorch-wake nearDeathHeat & breach appliedHeat / kill-vent refund drain
    const ndSim = makeSim(360117, { damage: 200, heatPerShot: 0 }, 10, 200);
    expect(applyUpgradeCard(ndSim, 'survival-emergency-bulkhead')).toBe(true);
    ndSim.expansionMods!.bulkheadInvulnTicksLeft = 60;
    ndSim.ashers.push(makeAsher({ id: 630, y: 700, hp: 50, maxHp: 50, eliteAffix: 'scorch-wake' }));
    const ndEvs = fireOnce(ndSim, TURRET_X, 700, 25);
    const ndKill = ndEvs.find((e): e is KillEvent => e.type === 'kill' && e.targetId === 630)!;
    expect(ndKill.nearDeathHeat).toBeUndefined();
    expect(ndSim.turret.heat).toBe(0);

    const swSim = makeSim(360118, { damage: 100, heatPerShot: 0 }, 10, 200);
    expect(applyUpgradeCard(swSim, 'chassis-kill-vent')).toBe(true);
    expect(applyUpgradeCard(swSim, 'survival-reactive-counterbarrage')).toBe(true);
    expect(applyUpgradeCard(swSim, 'survival-emergency-bulkhead')).toBe(true);
    swSim.hp = 5; swSim.turret.heat = 40;
    const budgetBefore = swSim.cardMods.killHeatRefundBudget;
    swSim.ashers.push(
      makeAsher({ id: 631, y: DEFENSE_LINE_Y - 1, vy: 120, speed: 120, contactDamage: 40, eliteAffix: 'scorch-wake' }),
      makeAsher({ id: 632, x: TURRET_X, y: 720, hp: 1, maxHp: 10 }),
    );
    const swEvs = stepSim(swSim, { aimX: TURRET_X, aimY: 100, holdFire: false });
    const swHit = swEvs.find((e): e is TurretHitEvent => e.type === 'turret_hit' && e.targetId === 631)!;
    expect(swSim.hp).toBe(1);
    expect(swSim.turret.heat).toBe(0);
    expect(swHit.appliedHeat ?? 0).toBe(0);
    expect(swSim.cardMods.killHeatRefundBudget).toBeGreaterThanOrEqual(budgetBefore);
  });

  it('#53 reads SSOT minHullLossRatioOnTrigger (default 0.10) and honors custom values on both breach and overheat self-burn', () => {
    const eff53 = BATCH3B_CARD_BY_ID['survival-emergency-bulkhead']!.ruleHook.effects[0]!;
    expect(eff53.kind === 'emergency_bulkhead_last_stand' && eff53.minHullLossRatioOnTrigger).toBe(0.1);

    // Custom 0.15 floor on lethal breach (hp=2, contactDamage=4 -> floor 0.15 * 170 = 25.5)
    const customBreach = makeSim(360120, { heatPerShot: 0 }, 5, 200);
    applyExpansionCardEffect(customBreach, {
      kind: 'emergency_bulkhead_last_stand', maxHpMultiplier: 0.85, invulnDurationSec: 2.2,
      fireRateBoostMultiplier: 1.25, postTriggerCoolMultiplier: 0.65, minHullLossRatioOnTrigger: 0.15,
    });
    expect(customBreach.expansionMods?.bulkheadMinHullLossRatio).toBeCloseTo(0.15, 4);
    customBreach.hp = 2;
    customBreach.ashers.push(makeAsher({ id: 701, y: DEFENSE_LINE_Y - 1, vy: 120, speed: 120, contactDamage: 4 }));
    stepSim(customBreach, { aimX: TURRET_X, aimY: 100, holdFire: false });
    expect(customBreach.hp).toBe(1);
    expect(customBreach.tideState.hullLossInTide).toBeCloseTo(customBreach.maxHp * 0.15, 2);

    // Custom 0.20 floor on lethal #16 overheat self-burn
    const customBurn = makeSim(360121, { heatPerShot: 50, maxHeat: 100 }, 5, 200);
    expect(applyUpgradeCard(customBurn, 'survival-emergency-purge-shield')).toBe(true);
    applyExpansionCardEffect(customBurn, {
      kind: 'emergency_bulkhead_last_stand', maxHpMultiplier: 0.85, invulnDurationSec: 2.2,
      fireRateBoostMultiplier: 1.25, postTriggerCoolMultiplier: 0.65, minHullLossRatioOnTrigger: 0.2,
    });
    customBurn.hp = 2; customBurn.turret.heat = 80;
    stepSim(customBurn, { aimX: TURRET_X, aimY: 100, holdFire: true });
    expect(customBurn.hp).toBe(1);
    expect(customBurn.tideState.hullLossInTide).toBeCloseTo(customBurn.maxHp * 0.2, 2);

    // Custom 0 floor records exact pre-clamp incoming damage without enforcing 10%
    const zeroFloor = makeSim(360122, { heatPerShot: 0 }, 5, 200);
    applyExpansionCardEffect(zeroFloor, {
      kind: 'emergency_bulkhead_last_stand', maxHpMultiplier: 0.85, invulnDurationSec: 2.2,
      fireRateBoostMultiplier: 1.25, postTriggerCoolMultiplier: 0.65, minHullLossRatioOnTrigger: 0,
    });
    expect(zeroFloor.expansionMods?.bulkheadMinHullLossRatio).toBe(0);
    zeroFloor.hp = 2;
    zeroFloor.ashers.push(makeAsher({ id: 702, y: DEFENSE_LINE_Y - 1, vy: 120, speed: 120, contactDamage: 4 }));
    stepSim(zeroFloor, { aimX: TURRET_X, aimY: 100, holdFire: false });
    expect(zeroFloor.hp).toBe(1);
    expect(zeroFloor.tideState.hullLossInTide).toBeCloseTo(4, 2);

    // Omitted minHullLossRatioOnTrigger falls back to 0.1
    const fallbackSim = makeSim(360123, { heatPerShot: 0 }, 5, 200);
    applyExpansionCardEffect(fallbackSim, {
      kind: 'emergency_bulkhead_last_stand', maxHpMultiplier: 0.85, invulnDurationSec: 2.2,
      fireRateBoostMultiplier: 1.25, postTriggerCoolMultiplier: 0.65,
    });
    expect(fallbackSim.expansionMods?.bulkheadMinHullLossRatio).toBeCloseTo(0.1, 4);
  });

  it('[Q-AUD-1] caps #03+#53 survival fireRate mult at 2.5x in updateTurretThrottle (exact parity with fireTurretVolley, no inflated remFrac/overheat) and #15 stagger', () => {
    const s = makeSim(360201, { fireRate: 2.0, heatPerShot: 20, maxHeat: 100, coolRate: 0 }, 5, 200);
    expect(applyUpgradeCard(s, 'survival-redline-adrenaline')).toBe(true);
    expect(applyUpgradeCard(s, 'survival-emergency-bulkhead')).toBe(true);
    s.hp = 1;
    s.expansionMods!.bulkheadInvulnTicksLeft = 100;
    s.turret.heat = 0;
    s.turret.fireCooldown = 0;

    // Fire at Tier 1 -> fireCooldown = 1 / (2.0 * 2.5) = 0.2s (12 ticks)
    stepSim(s, { aimX: TURRET_X, aimY: 100, holdFire: true, throttleTier: 1 });
    expect(s.turret.fireCooldown).toBeCloseTo(0.2, 4);

    // Wait 6 ticks -> cdBeforeRescale = 0.1s (exact remFrac = 0.50 at capped 2.5x vs 0.573 uncapped)
    for (let t = 0; t < 6; t += 1) {
      stepSim(s, { aimX: TURRET_X, aimY: 100, holdFire: false, throttleTier: 1 });
    }
    expect(s.turret.fireCooldown).toBeCloseTo(0.1, 4);

    const missingTenPct = ((s.maxHp - s.hp) / s.maxHp) * 10;
    const missingHpHeatMult = 1 + missingTenPct * s.cardMods.missingHpHeatPer10Pct;
    const expectedUpshiftDelta = (1.9 - 1.0) * 20 * missingHpHeatMult * 0.5;
    s.turret.heat = 83;
    // Upshift 1 -> 3 mid-cooldown: capped 2.5x adds ~16.16 heat (99.16 < 100, no overheat);
    // uncapped bug inflates remFrac by +14.6% (+18.52 heat -> false overheat at 100!)
    stepSim(s, { aimX: TURRET_X, aimY: 100, holdFire: false, throttleTier: 3 });
    expect(s.turret.overheated).toBe(false);
    expect(s.turret.heat).toBeCloseTo(83 + expectedUpshiftDelta, 3);
    expect(s.turret.fireCooldown).toBeCloseTo(0.1 / 1.55 - 1 / 60, 4);

    // #15 counter-salvo stagger cap must also use capped 2.5x survival mult
    const stagSim = makeSim(360202, { fireRate: 2.0, heatPerShot: 0, coolRate: 0 }, 5, 200);
    expect(applyUpgradeCard(stagSim, 'survival-redline-adrenaline')).toBe(true);
    expect(applyUpgradeCard(stagSim, 'survival-emergency-bulkhead')).toBe(true);
    expect(applyUpgradeCard(stagSim, 'survival-reactive-counterbarrage')).toBe(true);
    stagSim.hp = 1;
    stagSim.turret.fireCooldown = 0.21;
    stagSim.ashers.push(
      makeAsher({ id: 720, y: DEFENSE_LINE_Y - 1, vy: 120, speed: 120, contactDamage: 40 }),
      makeAsher({ id: 721, x: TURRET_X, y: 600, hp: 5000, maxHp: 5000 }),
    );
    // Step 1: fireCooldown ticks down to ~0.1933, then lethal hit triggers #53 (bulkhead invuln active) + #15 stagger
    // Capped 2.5x: currentShotInterval = 0.20, staggerCap = 0.20 + 0.48 = 0.68 -> cd = min(max(0.1933, 0.68), 0.1933 + 0.48) = 0.6733
    // Uncapped 2.865x: currentShotInterval = 0.1745, staggerCap = 0.6545 -> cd truncated to 0.6545!
    stepSim(stagSim, { aimX: TURRET_X, aimY: 100, holdFire: false, throttleTier: 1 });
    expect(stagSim.turret.fireCooldown).toBeCloseTo(0.21 - 1 / 60 + 0.48, 3);
  });

  it('[Q-AUD-4] sanitizes NaN and Infinity on #45 contagion depth/triggers/targets, #53 bulkhead invuln, and #25 bleed delay', () => {
    // 1. #45 contagion NaN on depth/triggers/targets/triggersThisTick must NOT crash and stays bounded <= 2 depth / <= 2 triggers
    const contSim = makeSim(360203, { damage: 100, pierce: 0 }, 3);
    expect(applyUpgradeCard(contSim, 'ballistics-slag-contagion')).toBe(true);
    contSim.expansionMods!.slagContagionMaxChainDepth = Number.NaN;
    contSim.expansionMods!.slagContagionMaxTriggersPerTick = Number.NaN;
    contSim.expansionMods!.slagContagionMaxTargets = Number.NaN;
    contSim.expansionMods!.slagContagionTriggersThisTick = Number.NaN;
    for (let i = 0; i < 6; i += 1) {
      contSim.ashers.push(makeAsher({
        id: 730 + i, x: TURRET_X, y: 620 - i * 65, hp: 15, maxHp: 100,
        ...(i === 0 ? { snareTicksLeft: 120, snareSpeedMult: 0.7 } : {}),
      }));
    }
    const contEvs = fireOnce(contSim, TURRET_X, 620, 35).filter((e): e is SlagContagionEvent => e.type === 'slag_contagion');
    expect(contEvs.length).toBeGreaterThanOrEqual(1);
    expect(contEvs.length).toBeLessThanOrEqual(2);
    expect(Math.max(...contEvs.map((e) => e.chainDepth))).toBeLessThanOrEqual(2);
    expect(Math.max(...contEvs.map((e) => e.targetCount))).toBeLessThanOrEqual(3);

    // 2. #53 bulkheadInvulnDurationTicks = NaN -> canonical 132 ticks; Infinity -> bounded finite (never infinite god-mode)
    const bhNan = makeSim(360204, { heatPerShot: 0 }, 5, 200);
    expect(applyUpgradeCard(bhNan, 'survival-emergency-bulkhead')).toBe(true);
    bhNan.expansionMods!.bulkheadInvulnDurationTicks = Number.NaN;
    bhNan.hp = 5;
    bhNan.ashers.push(makeAsher({ id: 740, y: DEFENSE_LINE_Y - 1, vy: 120, speed: 120, contactDamage: 40 }));
    const bhNanEvs = stepSim(bhNan, { aimX: TURRET_X, aimY: 100, holdFire: false });
    expect(bhNan.expansionMods!.bulkheadInvulnTicksLeft).toBe(132);
    expect(bhNanEvs.find((e): e is EmergencyBulkheadEvent => e.type === 'emergency_bulkhead')?.invulnTicks).toBe(132);

    const bhInf = makeSim(360205, { heatPerShot: 0 }, 5, 200);
    expect(applyUpgradeCard(bhInf, 'survival-emergency-bulkhead')).toBe(true);
    bhInf.expansionMods!.bulkheadInvulnDurationTicks = Number.POSITIVE_INFINITY;
    bhInf.hp = 5;
    bhInf.ashers.push(makeAsher({ id: 741, y: DEFENSE_LINE_Y - 1, vy: 120, speed: 120, contactDamage: 40 }));
    const bhInfEvs = stepSim(bhInf, { aimX: TURRET_X, aimY: 100, holdFire: false });
    expect(Number.isFinite(bhInf.expansionMods!.bulkheadInvulnTicksLeft)).toBe(true);
    expect(bhInf.expansionMods!.bulkheadInvulnTicksLeft).toBeGreaterThanOrEqual(1);
    expect(bhInf.expansionMods!.bulkheadInvulnTicksLeft).toBeLessThanOrEqual(3600);
    expect(bhInfEvs.find((e): e is EmergencyBulkheadEvent => e.type === 'emergency_bulkhead')?.invulnTicks).toBe(bhInf.expansionMods!.bulkheadInvulnTicksLeft);

    // 3. #25 slagBleedDelayTicks = NaN must STILL enforce the 15-tick (0.25s) cooling pause and deploy band on tick 15
    const bleedNan = makeSim(360206, { coolRate: 24, heatPerShot: 10, fireRate: 2 }, 5);
    expect(applyUpgradeCard(bleedNan, 'chassis-slag-bleed-cooler')).toBe(true);
    bleedNan.expansionMods!.slagBleedDelayTicks = Number.NaN;
    const victim = makeAsher({ id: 742, y: DEFENSE_LINE_Y - 80, hp: 500, maxHp: 500 });
    bleedNan.ashers.push(victim);
    bleedNan.turret.heat = 40;
    bleedNan.turret.fireCooldown = 0;
    for (let t = 0; t < 14; t += 1) {
      stepSim(bleedNan, { aimX: TURRET_X, aimY: 100, holdFire: false });
    }
    expect(bleedNan.turret.heat).toBe(40);
    expect(bleedNan.expansionMods!.slagBleedActive).toBe(false);
    stepSim(bleedNan, { aimX: TURRET_X, aimY: 100, holdFire: false });
    expect(bleedNan.turret.heat).toBeLessThan(40);
    expect(bleedNan.expansionMods!.slagBleedActive).toBe(true);
    expect(victim.hp).toBeLessThan(500);
  });

  it('[AUD-4] invokes markAsherKilled on #45 scorchBurn DoT kill and prevents double-burn on BurnZone final tick (remainingTicks === 1)', () => {
    // 1. Direct stepAsherScorchBurnsExpansion kill fires callbacks.markAsherKilled
    const dotSim = makeSim(360207, {}, 5);
    expect(applyUpgradeCard(dotSim, 'ballistics-slag-contagion')).toBe(true);
    dotSim.ashers.push(makeAsher({
      id: 750, x: TURRET_X, y: 500, hp: 0.2, maxHp: 100,
      scorchBurnTicksLeft: 10, scorchBurnDps: 60, scorchBurnArmorShred: 0.35,
    }));
    let markedKilledCalls = 0;
    const cb: ExpansionDamageCallbacks = {
      applyDamage(_st, asher, params) {
        asher.hp = Math.max(0, asher.hp - params.rawDamage);
      },
      markAsherKilled() {
        markedKilledCalls += 1;
      },
    };
    stepAsherScorchBurnsExpansion(dotSim, [], cb);
    expect(markedKilledCalls).toBe(1);
    expect(dotSim.ashers.length).toBe(0);

    // 2. Final-tick BurnZone (remainingTicks === 1) + #45 scorchBurn must NOT double-burn (1.0 dmg, NOT 2.0)
    const finalTickSim = makeSim(360208, {}, 5);
    expect(applyUpgradeCard(finalTickSim, 'ballistics-slag-contagion')).toBe(true);
    const scorched = makeAsher({
      id: 751, x: TURRET_X, y: 500, hp: 500, maxHp: 500,
      scorchBurnTicksLeft: 10, scorchBurnDps: 60, scorchBurnArmorShred: 0.35,
    });
    finalTickSim.ashers.push(scorched);
    finalTickSim.burnZones.push({
      id: 9201, x: TURRET_X, y: 500, radius: 50, dps: 60, armorShred: 0.35, remainingTicks: 1, maxTicks: 30,
    });
    stepSim(finalTickSim, { aimX: TURRET_X, aimY: 100, holdFire: false });
    expect(500 - scorched.hp).toBeCloseTo(1.0, 4);
    expect(scorched.scorchBurnTicksLeft).toBe(9);
    expect(finalTickSim.burnZones.length).toBe(0);
  });

  it('[AUD-5] emits turret_hit and triggers #52 trench spikes & #15 counter-salvo when #53 intercepts a lethal hit at hp === 1', () => {
    // 1. Melee breach at hp === 1 with #53 + #52 + #15
    const s = makeSim(360209, { damage: 100, heatPerShot: 0 }, 5, 200);
    expect(applyUpgradeCard(s, 'survival-emergency-bulkhead')).toBe(true);
    expect(applyUpgradeCard(s, 'survival-reactive-counterbarrage')).toBe(true);
    applyExpansionCardEffect(s, BATCH3A_CARD_BY_ID['survival-trench-baffle']!.ruleHook.effects[0]!);
    s.hp = 1;
    const spikeTarget = makeAsher({ id: 761, x: TURRET_X + 35, y: DEFENSE_LINE_Y - 40, hp: 500, maxHp: 500 });
    const salvoTarget = makeAsher({ id: 762, x: TURRET_X, y: 520, hp: 500, maxHp: 500 });
    s.ashers.push(
      makeAsher({ id: 760, x: TURRET_X, y: DEFENSE_LINE_Y - 1, vy: 120, speed: 120, contactDamage: 40 }),
      spikeTarget,
      salvoTarget,
    );
    const evs = stepSim(s, { aimX: TURRET_X, aimY: 100, holdFire: false });
    expect(s.phase).toBe('combat');
    expect(s.hp).toBe(1);
    expect(s.expansionMods!.bulkheadUsedThisTide).toBe(true);
    expect(evs.some((e): e is EmergencyBulkheadEvent => e.type === 'emergency_bulkhead')).toBe(true);
    const hitEv = evs.find((e): e is TurretHitEvent => e.type === 'turret_hit' && e.targetId === 760);
    expect(hitEv).toBeDefined();
    expect(hitEv!.damage).toBe(0);
    expect(hitEv!.remainingHp).toBe(1);
    const spikes = evs.filter((e): e is TrenchSpikeEvent => e.type === 'trench_spike');
    expect(spikes).toHaveLength(1);
    expect(spikeTarget.hp).toBeLessThan(500);
    expect(evs.some((e): e is HitEvent => e.type === 'hit' && (e.targetId === 761 || e.targetId === 762))).toBe(true);
    expect(s.cardMods.counterSalvoCooldownTicks).toBeGreaterThan(0);

    // 2. Boss ranged barrage at hp === 1 with #53 + #15 also emits turret_hit and fires #15 counter-salvo
    const bSim = makeSim(360210, { damage: 100, heatPerShot: 0 }, 10, 200);
    expect(applyUpgradeCard(bSim, 'survival-emergency-bulkhead')).toBe(true);
    expect(applyUpgradeCard(bSim, 'survival-reactive-counterbarrage')).toBe(true);
    bSim.hp = 1;
    bSim.ashers.push(makeAsher({
      id: 765, kind: 'tidebringer-veilcaster', name: '灰幕铸潮者', archetype: 'warden', isBoss: true, formIndex: 2,
      tidebringerId: 'tidebringer-veilcaster', entranceComplete: true, y: 450, radius: 42, hp: 2000, maxHp: 2000,
      contactDamage: 35, telegraphKind: 'ranged_barrage', telegraphTicksLeft: 1, telegraphTotalTicks: 57,
    }));
    const bEvs = stepSim(bSim, { aimX: TURRET_X, aimY: 100, holdFire: false });
    expect(bSim.hp).toBe(1);
    const bHit = bEvs.find((e): e is TurretHitEvent => e.type === 'turret_hit' && e.attackKind === 'barrage');
    expect(bHit).toBeDefined();
    expect(bHit!.damage).toBe(0);
    expect(bHit!.remainingHp).toBe(1);
    expect(bSim.cardMods.counterSalvoCooldownTicks).toBeGreaterThan(0);
  });

  it('[AUD-Q3] #53 Emergency Bulkhead disarms #16 ventBarrierArmed when clearing heat=0 so subsequent holdFire:false cannot grant free shield', () => {
    const s = makeSim(360211, { fireRate: 2.0, heatPerShot: 10, maxHeat: 100, coolRate: 20 }, 5, 200);
    expect(applyUpgradeCard(s, 'survival-emergency-purge-shield')).toBe(true);
    expect(applyUpgradeCard(s, 'survival-emergency-bulkhead')).toBe(true);
    s.hp = 5;
    s.turret.heat = 82;
    s.cardMods.ventBarrierArmed = true;
    s.cardMods.ventBarrierHp = 0;
    s.ashers.push(makeAsher({ id: 770, y: DEFENSE_LINE_Y - 1, vy: 120, speed: 120, contactDamage: 40 }));

    const triggerEvs = stepSim(s, { aimX: TURRET_X, aimY: 100, holdFire: false });
    expect(triggerEvs.some((e): e is EmergencyBulkheadEvent => e.type === 'emergency_bulkhead')).toBe(true);
    expect(s.hp).toBe(1);
    expect(s.turret.heat).toBe(0);
    expect(s.cardMods.ventBarrierArmed, '#53 heat reset must disarm #16 ventBarrierArmed immediately').toBe(false);
    expect(s.cardMods.ventBarrierHp).toBe(0);

    // Subsequent passive cooling tick (holdFire:false) must NOT award free #16 shield
    stepSim(s, { aimX: TURRET_X, aimY: 100, holdFire: false });
    expect(s.cardMods.ventBarrierHp, 'no free #16 shield after #53 heat clear').toBe(0);
  });

  it('[AUD-Q7 + P2-1] #55 stops leading stunned non-boss ashers, #56 resets pylonHeatAccumulator on beginTide, and collectNearestAshersInRadius rejects NaN coords', () => {
    // 1) #55 Shoulder Autocannon lead intercept: stunned non-boss enemy must be aimed directly at (x, y), not led ahead;
    // stun-immune Boss with stunTicksLeft > 0 must still be led normally
    const sStun = makeSim(360212, { damage: 25, heatPerShot: 1 }, 5);
    expect(applyUpgradeCard(sStun, 'chassis-shoulder-autocannon')).toBe(true);
    sStun.expansionMods!.shoulderAmmoCharges = 3;
    for (const d of sStun.deployables) {
      if (d.kind === 'shoulder_autocannon') d.actionCooldownTicks = 0;
    }
    const stunned = makeAsher({
      id: 780, x: TURRET_X, y: 660, vx: 80, vy: 220, speed: 220, hp: 500, maxHp: 500, stunTicksLeft: 30,
    });
    sStun.ashers.push(stunned);
    const stunEvs = stepSim(sStun, { aimX: TURRET_X, aimY: 660, holdFire: false, throttleTier: 0 });
    const stunFire = stunEvs.find((e) => e.type === 'deployable_fire' && e.kind === 'shoulder_autocannon');
    expect(stunFire).toBeDefined();
    if (stunFire?.type === 'deployable_fire') {
      expect(stunFire.targetX).toBeCloseTo(stunned.x, 4);
      expect(stunFire.targetY).toBeCloseTo(stunned.y, 4);
    }

    const sBoss = makeSim(360213, { damage: 25, heatPerShot: 1 }, 5);
    expect(applyUpgradeCard(sBoss, 'chassis-shoulder-autocannon')).toBe(true);
    sBoss.expansionMods!.shoulderAmmoCharges = 3;
    for (const d of sBoss.deployables) {
      if (d.kind === 'shoulder_autocannon') d.actionCooldownTicks = 0;
    }
    const boss = makeAsher({
      id: 781, x: TURRET_X, y: 660, vx: 0, vy: 220, speed: 220, hp: 5000, maxHp: 5000,
      isBoss: true, entranceComplete: true, stunTicksLeft: 30,
    });
    sBoss.ashers.push(boss);
    const bossEvs = stepSim(sBoss, { aimX: TURRET_X, aimY: 660, holdFire: false, throttleTier: 0 });
    const bossFire = bossEvs.find((e) => e.type === 'deployable_fire' && e.kind === 'shoulder_autocannon');
    expect(bossFire).toBeDefined();
    if (bossFire?.type === 'deployable_fire') {
      expect(bossFire.targetY).toBeGreaterThan(boss.y + 5);
    }

    // 2) #56 pylonHeatAccumulator resets to 0 on beginTide (matching #55 & #50)
    const sPylon = makeSim(360214, { heatPerShot: 50, coolRate: 0, maxHeat: 500 }, 5);
    expect(applyUpgradeCard(sPylon, 'ballistics-arc-pylon-beacon')).toBe(true);
    sPylon.expansionMods!.pylonHeatAccumulator = 110;
    beginTide(sPylon, 6, [], emptyTideProvider);
    expect(sPylon.expansionMods!.pylonHeatAccumulator).toBe(0);

    // 3) [P2-1] collectNearestAshersInRadius NaN guard: NaN pylon origin or NaN asher coords must never produce arcs/hits
    const sNanOrigin = makeSim(360215, { heatPerShot: 0 }, 5);
    expect(applyUpgradeCard(sNanOrigin, 'ballistics-arc-pylon-beacon')).toBe(true);
    const validTarget = makeAsher({ id: 782, x: TURRET_X, y: 450, hp: 500, maxHp: 500 });
    sNanOrigin.ashers.push(validTarget);
    sNanOrigin.deployables.push({
      id: 783, kind: 'arc_pylon', x: Number.NaN, y: 450, radius: 18, permanent: false,
      remainingTicks: 300, maxTicks: 600, actionCooldownTicks: 1, relayCooldownTicks: 0,
      hp: 0, maxHp: 0, createdAtTick: -5, side: 0,
    });
    const nanOriginEvs = stepSim(sNanOrigin, { aimX: TURRET_X, aimY: 450, holdFire: false });
    expect(nanOriginEvs.filter((e) => e.type === 'arc_chain')).toHaveLength(0);
    expect(validTarget.hp).toBe(500);

    const sNanTarget = makeSim(360216, { heatPerShot: 0 }, 5);
    expect(applyUpgradeCard(sNanTarget, 'ballistics-arc-pylon-beacon')).toBe(true);
    const nanAsher = makeAsher({ id: 784, x: Number.NaN, y: 450, hp: 500, maxHp: 500 });
    const finiteAsher = makeAsher({ id: 785, x: TURRET_X + 30, y: 450, hp: 500, maxHp: 500 });
    sNanTarget.ashers.push(nanAsher, finiteAsher);
    sNanTarget.deployables.push({
      id: 786, kind: 'arc_pylon', x: TURRET_X, y: 450, radius: 18, permanent: false,
      remainingTicks: 300, maxTicks: 600, actionCooldownTicks: 1, relayCooldownTicks: 0,
      hp: 0, maxHp: 0, createdAtTick: -5, side: 0,
    });
    const nanTargetEvs = stepSim(sNanTarget, { aimX: TURRET_X, aimY: 450, holdFire: false });
    const arcs = nanTargetEvs.filter((e): e is ArcChainEvent => e.type === 'arc_chain');
    expect(arcs).toHaveLength(1);
    expect(Number.isFinite(arcs[0]!.toX)).toBe(true);
    expect(arcs[0]!.toX).toBe(finiteAsher.x);
    expect(nanAsher.hp).toBe(500);
    expect(finiteAsher.hp).toBeLessThan(500);
  });

  it('[NEW-AUD-2 + NEW-AUD-3] recovers #25 slagBleedCeaseTicks from NaN, sanitizes #46 shred resonance params, and bounds #53/#46 active tick timers', () => {
    // 1. [NEW-AUD-2] #25 slagBleedCeaseTicks = NaN must recover finitely and resume passive cooling (never permanent cooling lockout)
    const bleedSim = makeSim(360301, { coolRate: 24, heatPerShot: 10, fireRate: 2 }, 5);
    expect(applyUpgradeCard(bleedSim, 'chassis-slag-bleed-cooler')).toBe(true);
    bleedSim.expansionMods!.slagBleedCeaseTicks = Number.NaN;
    bleedSim.turret.heat = 40;
    bleedSim.turret.fireCooldown = 0;
    for (let t = 0; t < 20; t += 1) {
      stepSim(bleedSim, { aimX: TURRET_X, aimY: 100, holdFire: false });
    }
    expect(Number.isFinite(bleedSim.expansionMods!.slagBleedCeaseTicks)).toBe(true);
    expect(bleedSim.expansionMods!.slagBleedCeaseTicks).toBe(20);
    expect(bleedSim.turret.heat, '#25 turret must recover from NaN slagBleedCeaseTicks and cool below 40').toBeLessThan(40);

    // 2. [NEW-AUD-3] #46 shredResonanceCooldownResetTicks = NaN (plus NaN maxArcs/debuffTicks) must fall back to canonical finite values
    const shredNan = makeSim(360302, { damage: 40, heatPerShot: 0, fireRate: 5 }, 5, 5000, 0.6);
    expect(applyUpgradeCard(shredNan, 'ballistics-shred-resonance')).toBe(true);
    shredNan.expansionMods!.shredResonanceCooldownResetTicks = Number.NaN;
    shredNan.expansionMods!.shredResonanceMaxArcs = Number.NaN;
    shredNan.expansionMods!.shredResonanceDebuffTicks = Number.NaN;
    const primaryArmored = makeAsher({ id: 790, x: TURRET_X, y: 740, hp: 500, maxHp: 500, hardness: 0.6 });
    const neighbor1 = makeAsher({ id: 791, x: TURRET_X + 35, y: 740, hp: 500, maxHp: 500, shield: 100, maxShield: 100 });
    const neighbor2 = makeAsher({ id: 792, x: TURRET_X - 35, y: 740, hp: 500, maxHp: 500, shield: 100, maxShield: 100 });
    shredNan.ashers.push(primaryArmored, neighbor1, neighbor2);
    shredNan.turret.fireCooldown = 0;
    const shredArcs: ArcChainEvent[] = [];
    for (let t = 0; t < 20; t += 1) {
      const evs = stepSim(shredNan, { aimX: TURRET_X, aimY: 740, holdFire: t === 0, throttleTier: 1 });
      for (const e of evs) {
        if (e.type === 'arc_chain' && e.arcSource === 'shred_resonance') shredArcs.push(e);
      }
      if (shredArcs.length > 0) break;
    }
    expect(shredArcs.length).toBe(2);
    expect(Number.isFinite(shredArcs[0]!.damage)).toBe(true);
    expect(shredArcs[0]!.damage).toBeGreaterThan(0);
    expect(shredNan.expansionMods!.shredResonanceCooldownTicks).toBe(9);
    expect(neighbor1.shredResonanceTicksLeft).toBe(180);

    // 3. [NEW-AUD-3] #53 bulkheadInvulnTicksLeft = Infinity & #46 shredResonanceCooldownTicks = NaN/Infinity in stepExpansionTickTimers
    const bhTimerSim = makeSim(360303, { heatPerShot: 0 }, 5, 200);
    expect(applyUpgradeCard(bhTimerSim, 'survival-emergency-bulkhead')).toBe(true);
    expect(applyUpgradeCard(bhTimerSim, 'ballistics-shred-resonance')).toBe(true);
    bhTimerSim.expansionMods!.bulkheadInvulnTicksLeft = Number.POSITIVE_INFINITY;
    bhTimerSim.expansionMods!.shredResonanceCooldownTicks = Number.NaN;
    stepSim(bhTimerSim, { aimX: TURRET_X, aimY: 100, holdFire: false });
    expect(
      bhTimerSim.expansionMods!.bulkheadInvulnTicksLeft,
      '#53 Infinity bulkheadInvulnTicksLeft must fail closed to 0 (never god-mode)',
    ).toBe(0);
    expect(bhTimerSim.expansionMods!.shredResonanceCooldownTicks).toBe(0);

    // Also verify NaN bulkheadInvulnTicksLeft -> 0 and Infinity shredResonanceCooldownTicks -> finite countdown
    bhTimerSim.expansionMods!.bulkheadInvulnTicksLeft = Number.NaN;
    bhTimerSim.expansionMods!.shredResonanceCooldownTicks = Number.POSITIVE_INFINITY;
    stepSim(bhTimerSim, { aimX: TURRET_X, aimY: 100, holdFire: false });
    expect(bhTimerSim.expansionMods!.bulkheadInvulnTicksLeft).toBe(0);
    const shredAfter1 = bhTimerSim.expansionMods!.shredResonanceCooldownTicks!;
    expect(Number.isFinite(shredAfter1)).toBe(true);
    expect(shredAfter1).toBeGreaterThanOrEqual(1);
    expect(shredAfter1).toBeLessThan(3600);
    stepSim(bhTimerSim, { aimX: TURRET_X, aimY: 100, holdFire: false });
    expect(bhTimerSim.expansionMods!.shredResonanceCooldownTicks).toBe(shredAfter1 - 1);
  });

  it('[NEW-AUD-4] preserves final-tick #45 scorchBurn strength across same-tick BurnZone kill without clobbering refreshed targets or skipping survivor expiry', () => {
    // Final-tick high-DPS scorchBurn (scorchBurnTicksLeft=1, dps=240, shred=0.85) overlapping a weaker
    // BurnZone (dps=120, shred=0.20): scorchBurn tick leaves victim alive (2.5 - (240-120)/60 = 0.5 HP),
    // then same-tick stepBurnZones kills victim (0.5 - 120/60 <= 0) -> #45 contagion MUST spread 240 DPS / 0.85 shred,
    // while newly-infected neighbor keeps full 120 ticks, refreshed neighbor keeps full 120 ticks & 240 DPS,
    // AND surviving untouched scorchBurnTicksLeft=1 asher decays cleanly to 0.
    const s = makeSim(360401, { heatPerShot: 0 }, 5, 5000);
    expect(applyUpgradeCard(s, 'ballistics-slag-contagion')).toBe(true);
    const victim = makeAsher({
      id: 801,
      x: TURRET_X,
      y: 420,
      hp: 2.5,
      maxHp: 500,
      scorchBurnTicksLeft: 1,
      scorchBurnDps: 240,
      scorchBurnArmorShred: 0.85,
    });
    const neighbor = makeAsher({
      id: 802,
      x: TURRET_X + 30,
      y: 420,
      hp: 500,
      maxHp: 500,
    });
    const refreshedNeighbor = makeAsher({
      id: 804,
      x: TURRET_X - 30,
      y: 420,
      hp: 500,
      maxHp: 500,
      scorchBurnTicksLeft: 1,
      scorchBurnDps: 50,
      scorchBurnArmorShred: 0.25,
    });
    const survivor = makeAsher({
      id: 803,
      x: TURRET_X + 400,
      y: 420,
      hp: 500,
      maxHp: 500,
      scorchBurnTicksLeft: 1,
      scorchBurnDps: 240,
      scorchBurnArmorShred: 0.85,
    });
    s.ashers.push(victim, neighbor, refreshedNeighbor, survivor);
    s.burnZones.push({
      id: 1,
      x: TURRET_X,
      y: 420,
      radius: 40,
      dps: 120,
      armorShred: 0.2,
      remainingTicks: 60,
      maxTicks: 60,
    });

    const evs = stepSim(s, { aimX: TURRET_X, aimY: 100, holdFire: false });
    expect(evs.some((e) => e.type === 'slag_contagion'), '[NEW-AUD-4] same-tick BurnZone kill must trigger #45 contagion').toBe(true);
    expect(neighbor.scorchBurnDps, '[NEW-AUD-4] contagion must inherit final-tick 240 DPS scorchBurn rather than downgrading to 120 DPS BurnZone').toBe(240);
    expect(neighbor.scorchBurnArmorShred, '[NEW-AUD-4] contagion must inherit final-tick 0.85 shred rather than downgrading to 0.20 BurnZone').toBe(0.85);
    expect(neighbor.scorchBurnTicksLeft, '[NEW-AUD-4] newly-spread neighbor scorchBurn must retain full 120 ticks').toBe(120);
    expect(refreshedNeighbor.scorchBurnTicksLeft, '[NEW-AUD-4] contagion-refreshed neighbor must keep full 120 ticks without post-BurnZone decay clobbering').toBe(120);
    expect(refreshedNeighbor.scorchBurnDps).toBe(240);
    expect(refreshedNeighbor.scorchBurnArmorShred).toBe(0.85);
    expect(survivor.scorchBurnTicksLeft, '[NEW-AUD-4] surviving scorchBurnTicksLeft=1 asher must still expire to 0 after stepBurnZones').toBe(0);
    expect(survivor.scorchBurnDps).toBe(0);
    expect(survivor.scorchBurnArmorShred).toBe(0);
  });

  it('[B7-AUD-1] rejects negative-radius targets and non-finite radiusPx in collectNearestAshersInRadius via live stepSim', () => {
    const negSim = makeSim(360402, { heatPerShot: 0 }, 5, 5000);
    expect(applyUpgradeCard(negSim, 'ballistics-slag-contagion')).toBe(true);
    // Default contagion radius is ~120px; place corrupted negative-radius asher 250px away with radius=-400
    // so radiusPx + (-400) = -280 -> (-280)^2 = 78400 > 250^2 = 62500 if unguarded!
    // Place both ashers at y=600 so farNegRadius (y + radius = 600 - 400 = 200 > TOP_ENGAGE_Y) passes isAsherEngageable!
    const dying = makeAsher({
      id: 811,
      x: TURRET_X,
      y: 600,
      hp: 1,
      maxHp: 500,
      scorchBurnTicksLeft: 10,
      scorchBurnDps: 180,
      scorchBurnArmorShred: 0.5,
    });
    const farNegRadius = makeAsher({
      id: 812,
      x: TURRET_X + 250,
      y: 600,
      radius: -400,
      hp: 500,
      maxHp: 500,
    });
    negSim.ashers.push(dying, farNegRadius);
    const negEvs = stepSim(negSim, { aimX: TURRET_X, aimY: 100, holdFire: false });
    expect(negEvs.some((e) => e.type === 'slag_contagion'), '[B7-AUD-1] negative-radius far target must never be selected by collectNearestAshersInRadius').toBe(false);
    expect(farNegRadius.scorchBurnTicksLeft ?? 0).toBe(0);
  });

  it('[R6-P2] tolerates missing cardMods in computeSurvivalFireRateMult stubs', () => {
    const stubState = {
      expansionMods: undefined,
    } as unknown as SimState;
    expect(() => computeSurvivalFireRateMult(stubState, 5)).not.toThrow();
    expect(computeSurvivalFireRateMult(stubState, 5)).toBe(1);
  });

  it('[R9-AUD-1] fails closed (1x fire rate) on NaN bulkheadInvulnTicksLeft directly and sanitizes NaN in intermission', () => {
    const s = makeSim(360501, { heatPerShot: 0 }, 5, 5000);
    expect(applyUpgradeCard(s, 'survival-emergency-bulkhead')).toBe(true);
    s.expansionMods!.bulkheadInvulnTicksLeft = Number.NaN;

    // Directly before stepping: must fail closed (1x) in parity with isBulkheadInvulnerableExpansion === false
    expect(isBulkheadInvulnerableExpansion(s)).toBe(false);
    expect(
      getEmergencyBulkheadFireRateMultExpansion(s),
      '[R9-AUD-1] NaN bulkheadInvulnTicksLeft must fail closed to 1x fire rate, never 1.25x',
    ).toBe(1);
    expect(computeSurvivalFireRateMult(s, 0)).toBe(1);

    // Directly test stepExpansionTickTimers during intermission (not masked by onLeaveCombatExpansion in stepSim):
    // non-finite values sanitize to 0 while finite positive values remain untouched (combat-only countdown semantics)
    s.phase = 'intermission';
    s.tideState.intermissionTicksLeft = 60;
    s.expansionMods!.bulkheadInvulnTicksLeft = Number.NaN;
    stepExpansionTickTimers(s);
    expect(s.expansionMods!.bulkheadInvulnTicksLeft).toBe(0);

    s.expansionMods!.bulkheadInvulnTicksLeft = Number.POSITIVE_INFINITY;
    stepExpansionTickTimers(s);
    expect(s.expansionMods!.bulkheadInvulnTicksLeft).toBe(0);

    s.expansionMods!.bulkheadInvulnTicksLeft = 30;
    stepExpansionTickTimers(s);
    expect(s.expansionMods!.bulkheadInvulnTicksLeft).toBe(30);

    // End-to-end intermission stepSim check
    s.expansionMods!.bulkheadInvulnTicksLeft = Number.NaN;
    stepSim(s, { aimX: TURRET_X, aimY: 100, holdFire: false });
    expect(s.expansionMods!.bulkheadInvulnTicksLeft).toBe(0);
    expect(getEmergencyBulkheadFireRateMultExpansion(s)).toBe(1);
    expect(computeSurvivalFireRateMult(s, 0)).toBe(1);
  });

  it('[R10-AUD-5] scales #45 contagious scorchBurn DoT by #11 snareDirectDamageMult for exact BurnZone DPS parity', () => {
    const s = makeSim(360505, { heatPerShot: 0 }, 5, 5000);
    expect(applyUpgradeCard(s, 'ballistics-gravity-tether')).toBe(true);
    expect(applyUpgradeCard(s, 'ballistics-slag-contagion')).toBe(true);
    const snareMult = s.cardMods.snareDirectDamageMult;
    expect(snareMult).toBeGreaterThan(0);
    expect(snareMult).toBeLessThan(1);

    // Asher A stands inside a 60 DPS BurnZone; Asher B stands outside with 60 DPS contagious scorchBurn
    const inZoneAsher = makeAsher({ id: 831, x: TURRET_X - 80, y: 420, hp: 500, maxHp: 500 });
    const scorchAsher = makeAsher({
      id: 832,
      x: TURRET_X + 120,
      y: 420,
      hp: 500,
      maxHp: 500,
      scorchBurnTicksLeft: 10,
      scorchBurnDps: 60,
      scorchBurnArmorShred: 0.35,
    });
    s.ashers.push(inZoneAsher, scorchAsher);
    s.burnZones.push({
      id: 9301,
      x: TURRET_X - 80,
      y: 420,
      radius: 40,
      dps: 60,
      armorShred: 0.35,
      remainingTicks: 30,
      maxTicks: 30,
    });

    stepSim(s, { aimX: TURRET_X, aimY: 100, holdFire: false });
    const zoneLoss = 500 - inZoneAsher.hp;
    const scorchLoss = 500 - scorchAsher.hp;
    expect(zoneLoss).toBeCloseTo(snareMult, 5);
    expect(
      scorchLoss,
      '[R10-AUD-5] #45 scorchBurn outside BurnZone must scale by #11 snareDirectDamageMult to match BurnZone DPS',
    ).toBeCloseTo(zoneLoss, 5);
  });

  it('[R11-AUD-1..3 + ashlings] fails closed on +Infinity #53 invuln, guards fireTurretVolley/stepTurret NaN/Infinity, fixes #49 double global KB mult, and guards applyEliteAffixToSpec overflow', () => {
    // 1. [R11-AUD-1] +Infinity bulkheadInvulnTicksLeft must fail closed (false / 1x fire rate) BEFORE stepping
    //    and sanitize to 0 in combat stepExpansionTickTimers (never 60s/3599-tick invuln!)
    const infBh = makeSim(360601, { heatPerShot: 0 }, 5, 5000);
    expect(applyUpgradeCard(infBh, 'survival-emergency-bulkhead')).toBe(true);
    infBh.phase = 'combat';
    infBh.expansionMods!.bulkheadInvulnTicksLeft = Number.POSITIVE_INFINITY;
    expect(
      isBulkheadInvulnerableExpansion(infBh),
      '[R11-AUD-1] +Infinity bulkheadInvulnTicksLeft must fail closed to false',
    ).toBe(false);
    expect(
      getEmergencyBulkheadFireRateMultExpansion(infBh),
      '[R11-AUD-1] +Infinity bulkheadInvulnTicksLeft must fail closed to 1x fire rate',
    ).toBe(1);
    expect(computeSurvivalFireRateMult(infBh, 0)).toBe(1);
    stepExpansionTickTimers(infBh);
    expect(
      infBh.expansionMods!.bulkheadInvulnTicksLeft,
      '[R11-AUD-1] combat stepExpansionTickTimers must sanitize +Infinity bulkheadInvulnTicksLeft to 0 (never 3599)',
    ).toBe(0);

    // 2. [R11-AUD-2] fireTurretVolley & stepTurret NaN/±Infinity guards
    // (a) spec.projectileCount = NaN must still fire 1 finite projectile (not silent 0-projectile volley),
    //     and spec.damage / spec.projectileSpeed / spec.pierce = NaN must sanitize cleanly
    const nanShotSim = makeSim(360602, {
      projectileCount: Number.NaN,
      damage: Number.NaN,
      projectileSpeed: Number.NaN,
      projectileRadius: Number.NaN,
      pierce: Number.NaN,
      heatPerShot: 0,
    }, 5, 5000);
    nanShotSim.turret.fireCooldown = 0;
    stepSim(nanShotSim, { aimX: TURRET_X, aimY: 300, holdFire: true, throttleTier: 1 });
    expect(nanShotSim.projectiles.length, '[R11-AUD-2] NaN projectileCount must fall back to 1 projectile').toBe(1);
    const pNan = nanShotSim.projectiles[0]!;
    expect(Number.isFinite(pNan.damage) && pNan.damage > 0, '[R11-AUD-2] NaN spec.damage must sanitize').toBe(true);
    expect(Number.isFinite(pNan.vx) && Number.isFinite(pNan.vy), '[R11-AUD-2] NaN spec.projectileSpeed must sanitize').toBe(true);
    expect(Number.isFinite(pNan.radius) && pNan.radius > 0, '[R11-AUD-2] NaN spec.projectileRadius must sanitize on standard shot').toBe(true);
    expect(Number.isFinite(pNan.pierceLeft) && pNan.pierceLeft >= 0, '[R11-AUD-2] NaN spec.pierce must sanitize').toBe(true);

    // Also verify NaN projectileRadius sanitizes on delayed_mortar and returning_blade (blastRadius=0)
    const nanMortar = makeSim(360612, { delivery: 'delayed_mortar', projectileRadius: Number.NaN, heatPerShot: 0 }, 5, 5000);
    nanMortar.turret.fireCooldown = 0;
    stepSim(nanMortar, { aimX: TURRET_X, aimY: 300, holdFire: true, throttleTier: 1 });
    expect(nanMortar.projectiles.length).toBe(1);
    expect(Number.isFinite(nanMortar.projectiles[0]!.radius) && nanMortar.projectiles[0]!.radius > 0).toBe(true);

    const nanBlade = makeSim(360613, { delivery: 'returning_blade', blastRadius: 0, projectileRadius: Number.NaN, pierce: Number.NaN, heatPerShot: 0 }, 5, 5000);
    nanBlade.turret.fireCooldown = 0;
    stepSim(nanBlade, { aimX: TURRET_X, aimY: 300, holdFire: true, throttleTier: 1 });
    expect(nanBlade.projectiles.length).toBe(1);
    expect(Number.isFinite(nanBlade.projectiles[0]!.radius) && nanBlade.projectiles[0]!.radius > 0).toBe(true);
    expect(nanBlade.projectiles[0]!.pierceLeft).toBe(0);

    // (b) spec.projectileCount = +Infinity must cap cleanly (never infinite loop / OOM)
    const infCountSim = makeSim(360603, { projectileCount: Number.POSITIVE_INFINITY, heatPerShot: 0 }, 5, 5000);
    infCountSim.turret.fireCooldown = 0;
    stepSim(infCountSim, { aimX: TURRET_X, aimY: 300, holdFire: true, throttleTier: 1 });
    expect(infCountSim.projectiles.length).toBeGreaterThanOrEqual(1);
    expect(infCountSim.projectiles.length).toBeLessThanOrEqual(64);

    // (c) stepTurret fireCooldown = NaN / +Infinity must recover and fire (never permanently brick);
    //     -Infinity must fire 1 shot (not MAX_SHOTS_PER_TICK machine-gun spam)
    for (const badCd of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const cdSim = makeSim(360604, { fireRate: 2, heatPerShot: 0 }, 5, 5000);
      cdSim.turret.fireCooldown = badCd;
      stepSim(cdSim, { aimX: TURRET_X, aimY: 300, holdFire: true, throttleTier: 1 });
      expect(cdSim.turret.shotsFired, `[R11-AUD-2] fireCooldown=${String(badCd)} must recover and fire exactly 1 shot`).toBe(1);
      expect(Number.isFinite(cdSim.turret.fireCooldown)).toBe(true);
    }

    // (d) +Infinity fireCooldown + upshift (1 -> 3) with holdFire=false must sanitize BEFORE updateTurretThrottle
    //     so zero phantom heatUpgradeDelta / overheat is injected
    const upshiftInfSim = makeSim(360614, { fireRate: 2, heatPerShot: 25, maxHeat: 100, coolRate: 0 }, 5, 5000);
    upshiftInfSim.turret.throttleTier = 1;
    upshiftInfSim.turret.heat = 90;
    upshiftInfSim.turret.fireCooldown = Number.POSITIVE_INFINITY;
    stepSim(upshiftInfSim, { aimX: TURRET_X, aimY: 300, holdFire: false, throttleTier: 3 });
    expect(upshiftInfSim.turret.heat, '[R11-AUD-2] +Infinity fireCooldown upshift must inject 0 phantom heat').toBe(90);
    expect(upshiftInfSim.turret.overheated).toBe(false);

    // 3. [R11-AUD-3] #49 Aegis Discharge + #30 Vacuum Slipstream must apply global knockback mult ONCE (0.5x, not 0.25x)
    const kbSim = makeSim(360605, { knockback: 0, projectileCount: 1, heatPerShot: 0 }, 5, 5000);
    expect(applyUpgradeCard(kbSim, 'survival-aegis-discharge')).toBe(true);
    expect(applyUpgradeCard(kbSim, 'ballistics-vacuum-slipstream')).toBe(true);
    kbSim.expansionMods!.vacuumKnockbackMult = 0.5;
    kbSim.expansionMods!.aegisEmpoweredRemainingTicks = 30;
    kbSim.expansionMods!.aegisEmpoweredShotsLeft = 2;
    kbSim.turret.fireCooldown = 0;
    stepSim(kbSim, { aimX: TURRET_X, aimY: 300, holdFire: true, throttleTier: 2 });
    expect(kbSim.projectiles.length).toBe(1);
    const expectedSingleMultKb = (kbSim.expansionMods!.aegisEmpoweredKnockbackRoadUnits ?? 15) * 0.75 * 0.5;
    expect(
      kbSim.projectiles[0]!.knockback,
      '[R11-AUD-3] #49 empowered knockback must apply vacuumKnockbackMult once (0.5x), not squared (0.25x)',
    ).toBeCloseTo(expectedSingleMultKb, 5);

    // 4. [ashlings polish] applyEliteAffixToSpec rejects non-finite stopRange on scorch-wake and caps 1e308 maxHp overflow
    const infRangeSpec = { ...DEFAULT_ASHER_SPEC, stopRange: Number.POSITIVE_INFINITY, maxHp: 100 };
    const scorchInfRes = applyEliteAffixToSpec(infRangeSpec, 'scorch-wake', 11);
    expect(scorchInfRes.eliteAffix, 'Infinity stopRange must not bypass scorch-wake ranged guard').toBeUndefined();

    const hugeSpec = { ...DEFAULT_ASHER_SPEC, maxHp: 1e308, maxShield: 1e308, speed: 1e308 };
    const hugeHpRes = applyEliteAffixToSpec(hugeSpec, 'bastion', 11);
    expect(Number.isFinite(hugeHpRes.maxHp), 'applyEliteAffixToSpec must keep maxHp finite under 1e308 overflow').toBe(true);
    expect(Number.isFinite(hugeHpRes.maxShield), 'applyEliteAffixToSpec must keep maxShield finite under 1e308 overflow').toBe(true);
    const hugeSpdRes = applyEliteAffixToSpec(hugeSpec, 'surge', 11);
    expect(Number.isFinite(hugeSpdRes.speed), 'applyEliteAffixToSpec must keep speed finite under 1e308 overflow').toBe(true);
  });

  it('[R13-AUD-3] guards BurnZone NaN/+Infinity ticks & radius, sanitizes +Infinity status/lane/shackle timers, and sanitizes returning_blade return pierce fallback', () => {
    // 1) BurnZone with remainingTicks=NaN deals 0 damage and is evicted; remainingTicks=+Infinity is evicted; radius=+Infinity never hits distant asher
    const bzSim = makeSim(360701, { heatPerShot: 0 }, 5, 5000);
    const nearAsher = makeAsher({ id: 7701, x: TURRET_X, y: 500, hp: 500, maxHp: 500, speed: 0, vy: 0 });
    const farAsher = makeAsher({ id: 7702, x: 80, y: 120, hp: 500, maxHp: 500, speed: 0, vy: 0 });
    bzSim.ashers = [nearAsher, farAsher];
    bzSim.burnZones = [
      { id: 1, x: TURRET_X, y: 500, radius: 50, dps: 120, remainingTicks: Number.NaN, maxTicks: 60 },
      { id: 2, x: TURRET_X, y: 500, radius: 50, dps: 120, remainingTicks: Number.POSITIVE_INFINITY, maxTicks: 60 },
      { id: 3, x: 460, y: 780, radius: Number.POSITIVE_INFINITY, dps: 120, remainingTicks: 30, maxTicks: 60 },
    ];
    expect(
      hasActiveNegativeStatusExpansion(bzSim, farAsher),
      '[R13-AUD-3] BurnZone with radius=+Infinity must not mark distant asher as burning',
    ).toBe(false);
    stepSim(bzSim, { aimX: TURRET_X, aimY: 100, holdFire: false });
    expect(nearAsher.hp, '[R13-AUD-3] BurnZone with NaN/+Infinity remainingTicks must deal 0 burn damage').toBe(500);
    expect(farAsher.hp, '[R13-AUD-3] BurnZone with radius=+Infinity must deal 0 burn damage').toBe(500);
    expect(
      bzSim.burnZones.every((z) => Number.isFinite(z.remainingTicks) && Number.isFinite(z.radius)),
      '[R13-AUD-3] NaN/+Infinity BurnZones must be pruned (zero immortal zones)',
    ).toBe(true);

    // 2) [R13-AUD-3 / R15-AUD-3] stepExpansionTickTimers fails CLOSED to 0 on +Infinity/NaN timers, clears #44/#38 non-finite state, and prunes corrupted lanes/shackles
    const tSim = makeSim(360702, { heatPerShot: 0 }, 5, 5000);
    expect(applyUpgradeCard(tSim, 'ballistics-capacitor-strike')).toBe(true);
    expect(applyUpgradeCard(tSim, 'ballistics-pain-shackle')).toBe(true);
    expect(applyUpgradeCard(tSim, 'ballistics-resonance-crater')).toBe(true);
    tSim.expansionMods!.capacitorChargeCount = Number.POSITIVE_INFINITY;
    tSim.expansionMods!.capacitorDecayTicks = Number.POSITIVE_INFINITY;
    tSim.expansionMods!.resonanceAnchorStacks = 2;
    tSim.expansionMods!.resonanceAnchorExpireTick = Number.NaN;
    const statusTargetA = makeAsher({
      id: 7711,
      x: TURRET_X,
      y: 450,
      hp: 500,
      maxHp: 500,
      speed: 0,
      vy: 0,
      stunTicksLeft: Number.POSITIVE_INFINITY,
      arcAnchorTicksLeft: Number.POSITIVE_INFINITY,
      ruptureMarkTicksLeft: Number.NaN,
      ruptureBonusRatio: 0.25,
      quenchSlowTicksLeft: Number.POSITIVE_INFINITY,
      quenchSlowSpeedMult: 0.62,
      slagBleedSlowTicksLeft: Number.POSITIVE_INFINITY,
      slagBleedSlowSpeedMult: 0.85,
      shredResonanceTicksLeft: Number.POSITIVE_INFINITY,
      shredResonanceReduction: 0.25,
      emberChargeCount: 1,
      emberChargeTicksLeft: Number.POSITIVE_INFINITY,
    });
    const statusTargetB = makeAsher({
      id: 7712,
      x: TURRET_X + 30,
      y: 450,
      hp: 500,
      maxHp: 500,
      speed: 0,
      vy: 0,
      stunTicksLeft: Number.NaN,
    });
    tSim.ashers = [statusTargetA, statusTargetB];
    tSim.vacuumLanes = [
      { id: 1, x0: TURRET_X, y0: 300, x1: TURRET_X, y1: 600, halfWidthPx: 40, remainingTicks: Number.POSITIVE_INFINITY, maxTicks: 60, createdAtTick: 0 },
    ];
    tSim.painShackles = [
      { id: 1, aId: 7711, bId: 7712, remainingTicks: Number.POSITIVE_INFINITY, maxTicks: 60, cooldownTicksLeft: Number.POSITIVE_INFINITY },
      { id: 2, aId: 7711, bId: 7712, remainingTicks: 10, maxTicks: 60, cooldownTicksLeft: Number.NaN },
    ];
    stepExpansionTickTimers(tSim);
    expect(tSim.expansionMods!.capacitorChargeCount, '[R15-AUD-3] +Infinity capacitorChargeCount must fail closed to 0').toBe(0);
    expect(tSim.expansionMods!.capacitorDecayTicks, '[R15-AUD-3] +Infinity capacitorDecayTicks must clear to 0').toBe(0);
    expect(tSim.expansionMods!.resonanceAnchorStacks, '[R15-AUD-3] NaN resonanceAnchorExpireTick must expire anchor stacks to 0').toBe(0);
    expect(tSim.expansionMods!.resonanceAnchorExpireTick, '[R15-AUD-3] NaN resonanceAnchorExpireTick must reset to -1').toBe(-1);
    expect(statusTargetA.stunTicksLeft, '[R15-AUD-3] +Infinity stunTicksLeft must fail closed to 0 (not 3599)').toBe(0);
    expect(statusTargetB.stunTicksLeft, '[R15-AUD-3] NaN stunTicksLeft must clear to 0').toBe(0);
    expect(statusTargetA.arcAnchorTicksLeft, '[R15-AUD-3] +Infinity arcAnchorTicksLeft must fail closed to 0').toBe(0);
    expect(statusTargetA.ruptureMarkTicksLeft, '[R15-AUD-3] NaN ruptureMarkTicksLeft must clear to 0').toBe(0);
    expect(statusTargetA.ruptureBonusRatio, '[R15-AUD-3] cleared NaN rupture must reset ruptureBonusRatio to 0').toBe(0);
    expect(statusTargetA.quenchSlowTicksLeft, '[R15-AUD-3] +Infinity quenchSlowTicksLeft must fail closed to 0').toBe(0);
    expect(statusTargetA.quenchSlowSpeedMult, '[R15-AUD-3] cleared +Infinity quenchSlow must reset speedMult to 1').toBe(1);
    expect(statusTargetA.slagBleedSlowTicksLeft, '[R15-AUD-3] +Infinity slagBleedSlowTicksLeft must fail closed to 0').toBe(0);
    expect(statusTargetA.slagBleedSlowSpeedMult).toBe(1);
    expect(statusTargetA.shredResonanceTicksLeft, '[R15-AUD-3] +Infinity shredResonanceTicksLeft must fail closed to 0').toBe(0);
    expect(statusTargetA.shredResonanceReduction).toBe(0);
    expect(statusTargetA.emberChargeTicksLeft, '[R15-AUD-3] +Infinity emberChargeTicksLeft must fail closed to 0').toBe(0);
    expect(statusTargetA.emberChargeCount).toBe(0);
    expect(tSim.vacuumLanes.length, '[R15-AUD-3] +Infinity vacuumLane must be pruned (fail closed)').toBe(0);
    expect(tSim.painShackles.length, '[R15-AUD-3] +Infinity painShackle must be pruned; valid shackle #2 survives').toBe(1);
    expect(tSim.painShackles[0]!.id).toBe(2);
    expect(tSim.painShackles[0]!.cooldownTicksLeft, '[R15-AUD-3] NaN painShackle cooldownTicksLeft must clear to 0').toBe(0);

    // P2-1: finite capacitorChargeCount=2 with +Infinity capacitorDecayTicks, and 0-charge with NaN decayTicks
    tSim.expansionMods!.capacitorChargeCount = 2;
    tSim.expansionMods!.capacitorDecayTicks = Number.POSITIVE_INFINITY;
    stepExpansionTickTimers(tSim);
    expect(tSim.expansionMods!.capacitorChargeCount).toBe(2);
    expect(tSim.expansionMods!.capacitorDecayTicks, '[R15-AUD-3/P2-1] finite charge + +Infinity decay must reset decayTicks to 0').toBe(0);
    tSim.expansionMods!.capacitorChargeCount = 0;
    tSim.expansionMods!.capacitorDecayTicks = Number.NaN;
    stepExpansionTickTimers(tSim);
    expect(tSim.expansionMods!.capacitorDecayTicks, '[R15-AUD-3/P2-1] 0 charge + NaN decay must reset decayTicks to 0').toBe(0);

    // P1-1: stepAsherScorchBurnsExpansion clears NaN / offscreen +Infinity scorchBurnTicksLeft and resets dps/shred to 0
    const sbSim = makeSim(360704, { heatPerShot: 0 }, 5, 5000);
    expect(applyUpgradeCard(sbSim, 'ballistics-slag-contagion')).toBe(true);
    const nanBurnAsher = makeAsher({
      id: 7721,
      x: TURRET_X,
      y: 450,
      hp: 500,
      maxHp: 500,
      speed: 0,
      vy: 0,
      scorchBurnTicksLeft: Number.NaN,
      scorchBurnDps: 24,
      scorchBurnArmorShred: 0.35,
    });
    const offscreenInfBurnAsher = makeAsher({
      id: 7722,
      x: TURRET_X,
      y: 20,
      radius: 14,
      hp: 500,
      maxHp: 500,
      speed: 0,
      vy: 0,
      scorchBurnTicksLeft: Number.POSITIVE_INFINITY,
      scorchBurnDps: 24,
      scorchBurnArmorShred: 0.35,
    });
    sbSim.ashers = [nanBurnAsher, offscreenInfBurnAsher];
    stepSim(sbSim, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(nanBurnAsher.scorchBurnTicksLeft, '[R15-AUD-3/P1-1] NaN scorchBurnTicksLeft must clear to 0').toBe(0);
    expect(nanBurnAsher.scorchBurnDps).toBe(0);
    expect(nanBurnAsher.scorchBurnArmorShred).toBe(0);
    expect(offscreenInfBurnAsher.scorchBurnTicksLeft, '[R15-AUD-3/P1-1] offscreen +Infinity scorchBurnTicksLeft must clear to 0').toBe(0);
    expect(offscreenInfBurnAsher.scorchBurnDps).toBe(0);
    expect(offscreenInfBurnAsher.scorchBurnArmorShred).toBe(0);

    // 3) returning_blade hover -> return transition with bladeMaxPierce=undefined & spec.pierce=NaN must sanitize pierceLeft to finite 0
    const bladeSim = makeSim(360703, { delivery: 'returning_blade', pierce: Number.NaN, heatPerShot: 0 }, 5, 5000);
    bladeSim.projectiles.push({
      id: 9991,
      weaponId: 'tidereel',
      x: TURRET_X,
      y: 350,
      prevX: TURRET_X,
      prevY: 350,
      vx: 0,
      vy: 0,
      radius: 16,
      damage: 40,
      baseDamage: 40,
      isCrit: false,
      pierceLeft: 0,
      piercedCount: 0,
      bouncesLeft: 0,
      bouncedCount: 0,
      armorShredBonus: 0,
      knockback: 0,
      hitIds: [],
      lifeTicks: 10,
      delivery: 'returning_blade',
      bladePhase: 'hover',
      hoverTicksLeft: 1,
      returnDamageMult: 1.4,
      bladeMaxPierce: undefined,
    });
    stepSim(bladeSim, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(bladeSim.projectiles.length).toBe(1);
    expect(bladeSim.projectiles[0]!.bladePhase).toBe('return');
    expect(bladeSim.projectiles[0]!.pierceLeft, '[R13-AUD-3] returning_blade return fallback must sanitize NaN spec.pierce to 0').toBe(0);
  });

  it('[R14-AUD-3] prevents offscreen radius=NaN or dead hp=NaN bulwark aura emitters from projecting DR onto live targets', () => {
    const runShotWithEmitter = (emitterOverrides: Partial<Asher>): number => {
      const s = makeSim(
        360801,
        { damage: 100, projectileSpeed: 2000, spreadRad: 0, heatSpreadRad: 0, critChance: 0, knockback: 0, heatPerShot: 0 },
        5,
        5000,
      );
      const victim = makeAsher({ id: 8801, x: TURRET_X, y: 650, hp: 500, maxHp: 500, speed: 0, vy: 0, armor: 0, hardness: 0 });
      const emitter = makeAsher({
        id: 8802,
        kind: 'ash-warder',
        x: TURRET_X + 60,
        y: 50,
        radius: 20,
        hp: 200,
        maxHp: 200,
        speed: 0,
        vy: 0,
        bulwarkAura: { radius: 800, damageReduction: 0.32 },
        ...emitterOverrides,
      });
      s.ashers = [victim, emitter];
      s.turret.fireCooldown = 0;
      for (let t = 0; t < 20; t += 1) {
        stepSim(s, { aimX: victim.x, aimY: victim.y, holdFire: t === 0, throttleTier: 1 });
        if (victim.hp < 500) break;
      }
      return 500 - victim.hp;
    };

    // Positive control: onscreen live emitter (y=380, r=20, hp=200) MUST project 32% bulwark DR -> 68 dmg
    expect(
      runShotWithEmitter({ y: 380, radius: 20, hp: 200 }),
      '[R14-AUD-3] positive control: valid onscreen emitter must project 32% bulwark DR',
    ).toBeCloseTo(68, 4);
    // Baseline offscreen control (y=50, r=20 -> 70 <= TOP_ENGAGE_Y=74): zero DR -> full 100 dmg
    expect(runShotWithEmitter({ y: 50, radius: 20 })).toBeCloseTo(100, 4);
    // Offscreen emitter with radius=NaN MUST NOT bypass TOP_ENGAGE_Y check to project 32% DR (would deal 68)
    expect(
      runShotWithEmitter({ y: 50, radius: Number.NaN }),
      '[R14-AUD-3] offscreen emitter with radius=NaN must not project bulwark DR',
    ).toBeCloseTo(100, 4);
    // Onscreen dead emitter with hp=NaN MUST NOT project 32% DR
    expect(
      runShotWithEmitter({ y: 380, radius: 20, hp: Number.NaN }),
      '[R14-AUD-3] dead emitter with hp=NaN must not project bulwark DR',
    ).toBeCloseTo(100, 4);
  });

  it('[R15-AUD-2] returning_blade hover->return sanitizes NaN / +Infinity / negative proj.bladeMaxPierce instead of breaking return hits or granting infinite pierce', () => {
    const runBlade = (bladeMaxPierce: number): { pierceLeft: number; targetHp: number } => {
      const s = makeSim(
        360901,
        { delivery: 'returning_blade', pierce: 3, damage: 40, heatPerShot: 0, critChance: 0, projectileSpeed: 880 },
        5,
        5000,
      );
      const target = makeAsher({ id: 8901, x: TURRET_X, y: 550, hp: 100, maxHp: 100, speed: 0, vy: 0, armor: 0, hardness: 0 });
      s.ashers = [target];
      s.projectiles.push({
        id: 8902,
        weaponId: 'tidereel',
        x: TURRET_X,
        y: 400,
        prevX: TURRET_X,
        prevY: 400,
        vx: 0,
        vy: 0,
        radius: 16,
        damage: 40,
        baseDamage: 40,
        isCrit: false,
        pierceLeft: 0,
        piercedCount: 0,
        bouncesLeft: 0,
        bouncedCount: 0,
        armorShredBonus: 0,
        knockback: 0,
        hitIds: [],
        lifeTicks: 10,
        delivery: 'returning_blade',
        bladePhase: 'hover',
        hoverTicksLeft: 1,
        returnDamageMult: 1.4,
        bladeMaxPierce,
      });
      stepSim(s, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const pierceLeft = s.projectiles[0]!.pierceLeft;
      for (let t = 0; t < 40; t += 1) {
        stepSim(s, { aimX: TURRET_X, aimY: 200, holdFire: false });
      }
      return { pierceLeft, targetHp: target.hp };
    };

    const nanRes = runBlade(Number.NaN);
    expect(nanRes.pierceLeft, '[R15-AUD-2] bladeMaxPierce=NaN must fall back to spec.pierce (3)').toBe(3);
    expect(nanRes.targetHp, '[R15-AUD-2] bladeMaxPierce=NaN must still hit targets on return sweep').toBeLessThan(100);

    const infRes = runBlade(Number.POSITIVE_INFINITY);
    expect(
      Number.isFinite(infRes.pierceLeft) && infRes.pierceLeft <= 100,
      '[R15-AUD-2] bladeMaxPierce=+Infinity must fall back to finite spec.pierce (<= 100)',
    ).toBe(true);

    const negRes = runBlade(-5);
    expect(negRes.pierceLeft, '[R15-AUD-2] negative bladeMaxPierce must clamp to 0').toBe(0);
    expect(negRes.targetHp, '[R15-AUD-2] clamped pierceLeft=0 must still land its 1 return hit').toBeLessThan(100);
  });

  it('[R15-AUD-5] #45 handleSlagContagionOnKill sanitizes NaN/+Infinity source & target status durations on BurnZone kills', () => {
    const s = makeSim(360902, { heatPerShot: 0 }, 5, 5000);
    expect(applyUpgradeCard(s, 'ballistics-slag-contagion')).toBe(true);
    const deadCand = makeAsher({
      id: 8911,
      x: TURRET_X,
      y: 400,
      hp: 0.2,
      maxHp: 100,
      speed: 0,
      vy: 0,
      scorchBurnTicksLeft: Number.NaN,
      snareTicksLeft: Number.POSITIVE_INFINITY,
      snareSpeedMult: 0.7,
    });
    const neighbor = makeAsher({
      id: 8912,
      x: TURRET_X + 30,
      y: 400,
      hp: 500,
      maxHp: 500,
      speed: 0,
      vy: 0,
      scorchBurnTicksLeft: Number.NaN,
    });
    s.ashers = [deadCand, neighbor];
    s.burnZones = [
      { id: 1, x: TURRET_X, y: 400, radius: 60, dps: 24, remainingTicks: 60, maxTicks: 60, armorShred: 0.35 },
    ];
    stepSim(s, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(neighbor.hp, '[R15-AUD-5] contagion blight damage must still trigger on neighbor').toBeLessThan(500);
    expect(
      Number.isFinite(neighbor.scorchBurnTicksLeft) && (neighbor.scorchBurnTicksLeft ?? 0) >= 119,
      '[R15-AUD-5] BurnZone kill with NaN scorchBurnTicksLeft must propagate finite 120t burn (not NaN)',
    ).toBe(true);
    expect(
      Number.isFinite(neighbor.snareTicksLeft) && (neighbor.snareTicksLeft ?? 0) <= 60 * 60,
      '[R15-AUD-5] +Infinity snareTicksLeft must not propagate +Infinity to healthy neighbors',
    ).toBe(true);

    // P1-2: applyContagionArcAnchor & applyContagionEmberCharge sanitize corrupted NaN/+Infinity target fields
    const s2 = makeSim(360903, { heatPerShot: 0 }, 5, 5000);
    expect(applyUpgradeCard(s2, 'ballistics-slag-contagion')).toBe(true);
    expect(applyUpgradeCard(s2, 'ballistics-arc-conductor')).toBe(true);
    expect(applyUpgradeCard(s2, 'ballistics-ember-detonator')).toBe(true);
    s2.expansionMods!.globalEmberChargeCount = Number.NaN;
    const deadArcEmber = makeAsher({
      id: 8921,
      x: TURRET_X,
      y: 400,
      hp: 0.2,
      maxHp: 100,
      speed: 0,
      vy: 0,
      arcAnchorTicksLeft: 180,
      emberChargeCount: 1,
      emberChargeTicksLeft: 180,
    });
    const corruptedNeighbor = makeAsher({
      id: 8922,
      x: TURRET_X + 30,
      y: 400,
      hp: 500,
      maxHp: 500,
      speed: 0,
      vy: 0,
      arcAnchorTicksLeft: Number.NaN,
      emberChargeCount: Number.NaN,
      emberChargeTicksLeft: Number.NaN,
    });
    s2.ashers = [deadArcEmber, corruptedNeighbor];
    s2.burnZones = [
      { id: 1, x: TURRET_X, y: 400, radius: 60, dps: 24, remainingTicks: 60, maxTicks: 60, armorShred: 0.35 },
    ];
    stepSim(s2, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(
      Number.isFinite(corruptedNeighbor.arcAnchorTicksLeft) && (corruptedNeighbor.arcAnchorTicksLeft ?? 0) > 0,
      '[R15-AUD-5/P1-2] contagion arc anchor must sanitize target NaN arcAnchorTicksLeft',
    ).toBe(true);
    expect(
      corruptedNeighbor.emberChargeCount,
      '[R15-AUD-5/P1-2] contagion ember charge must sanitize target NaN emberChargeCount to 1',
    ).toBe(1);
    expect(
      Number.isFinite(corruptedNeighbor.emberChargeTicksLeft) && (corruptedNeighbor.emberChargeTicksLeft ?? 0) > 0,
      '[R15-AUD-5/P1-2] contagion ember charge must sanitize target NaN emberChargeTicksLeft',
    ).toBe(true);
    expect(
      Number.isFinite(s2.expansionMods!.globalEmberChargeCount),
      '[R15-AUD-5/P1-2] globalEmberChargeCount must recover from NaN',
    ).toBe(true);
  });
});
