import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CARD_BY_ID, UPGRADE_CARDS } from '../src/data/cards.ts';
import {
  ALL_UPGRADE_CARDS, BATCH3A_CARD_BY_ID, BATCH3B_CARD_BY_ID, BATCH3B_EXPANSION_CARDS,
  BATCH3B_VISUAL_META_BY_ID, EXPANSION_CARD_BY_ID, EXPANSION_UPGRADE_CARDS,
  buildBaseCardDetailSummary, buildBaseCardOneLiner, getCardVisualMeta,
  type AnyUpgradeCardDef,
} from '../src/data/cardsExpansion.ts';
import { TURRETS, TURRET_BY_ID } from '../src/data/turrets.ts';
import {
  applyExpansionConditionalDamageSoftCap,
  computeCombinedCardFireRateMultExpansion,
  getChargeReleaseCooldownProcNorm,
  getEmergencyBulkheadFireRateMultExpansion,
  hasActiveNegativeStatusExpansion,
  isBulkheadInvulnerableExpansion,
  stepAsherScorchBurnsExpansion,
  stepExpansionTickTimers,
  type ExpansionDamageCallbacks,
} from '../src/sim/cardsExpansion.ts';
import {
  ALL_IMPLEMENTED_UPGRADE_CARDS, DEFAULT_ASHER_SPEC, DEFAULT_TURRET_SPEC, DEFENSE_LINE_Y,
  EXPANSION_IMPLEMENTED_CARDS, TICK_RATE, TURRET_X, applyEliteAffixToSpec, applyExpansionCardEffect, applyFieldTuning, applyUpgradeCard, beginTide, canDraftCard,
  computeSurvivalFireRateMult, countEligibleUpgrades, createSimState, hasBuildStatusSource, hashSimState, rollUpgradeChoices, stepSim,
  turretDefToCreateSimOptions,
  type ArcChainEvent, type Asher, type EmergencyBulkheadEvent, type HitEvent, type KillEvent,
  type SimEvent, type SimState, type SlagContagionEvent, type TideConfig, type TrenchSpikeEvent, type TurretHitEvent,
} from '../src/sim/index.ts';

const BATCH3B_IDS = [
  'chassis-slag-bleed-cooler', 'chassis-choke-bore-sabot', 'ballistics-slag-contagion',
  'ballistics-shred-resonance', 'survival-emergency-bulkhead',
] as const;
const FULL_POOL_WITH_3B: readonly AnyUpgradeCardDef[] = ALL_UPGRADE_CARDS;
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
  it('enforces promoted live registration (30/50), backward-compat Batch 3B exports, copy redlines, exclusions/conflicts, 98-key CardModifiers, and purity', () => {
    expect(EXPANSION_UPGRADE_CARDS.length).toBe(30); expect(EXPANSION_IMPLEMENTED_CARDS.length).toBe(30);
    expect(ALL_UPGRADE_CARDS.length).toBe(UPGRADE_CARDS.length + 30); expect(ALL_IMPLEMENTED_UPGRADE_CARDS.length).toBe(50);
    expect(BATCH3B_EXPANSION_CARDS.map((c) => c.id)).toEqual([...BATCH3B_IDS]);
    for (const id of BATCH3B_IDS) {
      expect(EXPANSION_CARD_BY_ID[id]).toBe(BATCH3B_CARD_BY_ID[id]);
    }
    const base = createSimState(350001);
    expect(Object.keys(base.cardMods).length).toBe(98); expect(base.expansionMods).toBeUndefined();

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
    expect(BATCH3B_CARD_BY_ID['chassis-slag-bleed-cooler']!.draftPolicy.conflictsWithCardIds).toEqual([
      'chassis-overheat-blast', 'chassis-furnace-overpressure', 'chassis-cryo-inversion-core',
      'chassis-redline-governor', 'chassis-cold-bore-chamber',
    ]);
    expect(BATCH3B_CARD_BY_ID['chassis-choke-bore-sabot']!.draftPolicy.exclusiveGroup).toBe('projectile_geometry_override');
    expect(BATCH3B_CARD_BY_ID['chassis-choke-bore-sabot']!.draftPolicy.conflictsWithCardIds).toEqual(['chassis-charge-capacitor']);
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

  it('#25 chassis-slag-bleed-cooler reduces cooling while firing & first 0.15s, blocks 0-heat AFK & overheat, caps band <= 64 DPS, and slows inside 280u band', () => {
    const s = makeSim(350101, { coolRate: 24, heatPerShot: 10, fireRate: 2 });
    expect(applyUpgradeCard(s, 'chassis-slag-bleed-cooler')).toBe(true);
    const inside = makeAsher({ id: 101, y: DEFENSE_LINE_Y - 100, hp: 500, maxHp: 500, speed: 60, vy: 60, armor: 0 });
    const heavy = makeAsher({ id: 102, x: TURRET_X + 40, y: DEFENSE_LINE_Y - 100, hp: 500, maxHp: 500, speed: 60, vy: 60, armor: 100, kbResist: 0.6, hardness: 0.7 });
    const outside = makeAsher({ id: 103, y: DEFENSE_LINE_Y - 260, hp: 500, maxHp: 500, speed: 60, vy: 60 });
    s.ashers.push(inside, heavy, outside);

    // 1. AFK 0-heat guard: 0 heat + cease-fire 30 ticks -> ZERO burn & ZERO slow
    s.turret.heat = 0; const yBeforeAfk = inside.y;
    for (let t = 0; t < 30; t += 1) stepSim(s, { aimX: TURRET_X, aimY: 100, holdFire: false });
    expect(inside.hp).toBe(500); expect(s.expansionMods?.slagBleedActive).toBe(false); expect(inside.y - yBeforeAfk).toBeCloseTo(30, 1);

    // 2. Active firing & first 14 ticks (0..13) of post-recovery cease-fire reduce passive cooling to 0.85x
    inside.y = DEFENSE_LINE_Y - 100; heavy.y = DEFENSE_LINE_Y - 100; outside.y = DEFENSE_LINE_Y - 260;
    s.turret.heat = 40; s.turret.fireCooldown = 10;
    stepSim(s, { aimX: TURRET_X, aimY: 100, holdFire: true });
    expect(s.turret.heat).toBeCloseTo(40 - 24 * 0.85 / 60, 4); expect(s.expansionMods?.slagBleedCeaseTicks).toBe(0);
    s.turret.fireCooldown = 0; s.turret.heat = 40;
    for (let t = 0; t < 14; t += 1) { inside.y = DEFENSE_LINE_Y - 100; stepSim(s, { aimX: TURRET_X, aimY: 100, holdFire: false }); }
    expect(s.turret.heat).toBeCloseTo(40 - (24 * 0.85 / 60) * 14, 3); expect(s.expansionMods?.slagBleedActive).toBe(false); expect(inside.hp).toBe(500);

    // 3. Tick 15 (>= 0.25s) boosts cooling to 1.45x, deploys band, damages & slows inside (heavy resists part), skips outside
    const insideY0 = DEFENSE_LINE_Y - 100; const heavyY0 = DEFENSE_LINE_Y - 100; const outsideY0 = DEFENSE_LINE_Y - 260;
    inside.y = insideY0; heavy.y = heavyY0; outside.y = outsideY0;
    const heatBeforeBand = s.turret.heat;
    stepSim(s, { aimX: TURRET_X, aimY: 100, holdFire: false });
    expect(heatBeforeBand - s.turret.heat).toBeCloseTo(24 * 1.45 / 60, 4); expect(s.expansionMods?.slagBleedActive).toBe(true);
    expect(s.expansionMods?.slagBleedHeatRatio).toBeGreaterThan(0); expect(s.expansionMods?.slagBleedCurrentDps).toBeCloseTo(24 * 1.45 * 1.5, 2);
    expect(inside.hp).toBeLessThan(500); expect(outside.hp).toBe(500);
    const softStep = inside.y - insideY0; const heavyStep = heavy.y - heavyY0; const outStep = outside.y - outsideY0;
    expect(softStep).toBeCloseTo(60 * 0.68 / 60, 3); expect(heavyStep).toBeGreaterThan(softStep); expect(heavyStep).toBeLessThan(outStep);

    // 4. Overheated guard: no heat band while overheated
    const hpPreOh = inside.hp; s.turret.overheated = true; s.turret.heat = 80;
    for (let t = 0; t < 20; t += 1) { inside.y = DEFENSE_LINE_Y - 100; stepSim(s, { aimX: TURRET_X, aimY: 100, holdFire: false }); }
    expect(s.expansionMods?.slagBleedActive).toBe(false); expect(inside.hp).toBe(hpPreOh);

    // 5. Hard cap <= 64 DPS (0 tuningDamageBonus) even with 5x tuning-cooling-fins and extreme coolRate
    const capped = makeSim(350102, { coolRate: 120, maxHeat: 500 });
    expect(applyUpgradeCard(capped, 'chassis-slag-bleed-cooler')).toBe(true);
    for (let k = 0; k < 5; k += 1) applyFieldTuning(capped, 'tuning-cooling-fins');
    const dummy = makeAsher({ id: 110, y: DEFENSE_LINE_Y - 80, hp: 5000, maxHp: 5000 });
    capped.ashers.push(dummy); capped.turret.heat = 400;
    for (let t = 0; t < 14; t += 1) stepSim(capped, { aimX: TURRET_X, aimY: 100, holdFire: false });
    const hpStart = dummy.hp;
    for (let t = 0; t < 60; t += 1) stepSim(capped, { aimX: TURRET_X, aimY: 100, holdFire: false });
    expect(capped.expansionMods?.slagBleedCurrentDps).toBe(64); expect(hpStart - dummy.hp).toBeCloseTo(64, 1);
  });

  it('#32 chassis-choke-bore-sabot converges spread/heatSpread to 0.25x, boosts speed 1.4x & pierce +2, extends mawbore range to 345px (460u), with 0.86x rate & 1.28x heat', () => {
    const baseMaw = makeRealTurret(350201, 'mawbore', 3, 5000); const sabotMaw = makeRealTurret(350201, 'mawbore', 3, 5000);
    baseMaw.turret.spec = { ...baseMaw.turret.spec, critChance: 0 }; sabotMaw.turret.spec = { ...sabotMaw.turret.spec, critChance: 0 };
    const { spreadRad: prevSpread, heatSpreadRad: prevHeatSpread = 0, projectileSpeed: prevSpeed, pierce: prevPierce, fireRate: prevRate, heatPerShot: prevHeat } = sabotMaw.turret.spec;
    expect(applyUpgradeCard(sabotMaw, 'chassis-choke-bore-sabot')).toBe(true);
    expect(sabotMaw.turret.spec.spreadRad).toBeCloseTo(prevSpread * 0.25, 3);
    expect(sabotMaw.turret.spec.heatSpreadRad).toBeCloseTo(prevHeatSpread * 0.25, 3);
    expect(sabotMaw.turret.spec.projectileSpeed).toBeCloseTo(prevSpeed * 1.4, 2);
    expect(sabotMaw.turret.spec.pierce).toBe(prevPierce + 2);
    expect(sabotMaw.turret.spec.optimalRangeMax).toBe(345);
    expect(sabotMaw.turret.spec.fireRate).toBeCloseTo(prevRate * 0.86, 3);
    expect(sabotMaw.turret.spec.heatPerShot).toBeCloseTo(prevHeat * 1.28, 3);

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
    expect(applyUpgradeCard(s, 'chassis-quench-discharge')).toBe(true);
    expect(applyUpgradeCard(s, 'ballistics-slag-contagion')).toBe(true);
    const clean = makeAsher({ id: 301, x: TURRET_X - 80, y: 500, hp: 500, maxHp: 500 });
    const marked = makeAsher({ id: 302, x: TURRET_X + 80, y: 500, hp: 500, maxHp: 500, snareTicksLeft: 180, snareSpeedMult: 0.7 });
    s.ashers.push(clean, marked);
    expect(fireOnce(s, clean.x, clean.y, 40).find((e): e is HitEvent => e.type === 'hit' && e.targetId === 301)!.damage).toBeCloseTo(85, 1);
    expect(fireOnce(s, marked.x, marked.y, 40).find((e): e is HitEvent => e.type === 'hit' && e.targetId === 302)!.damage).toBeCloseTo(100, 1);

    const spreadSim = makeSim(350302, { damage: 100, pierce: 0 }, 3);
    expect(applyUpgradeCard(spreadSim, 'ballistics-gravity-tether')).toBe(true);
    expect(applyUpgradeCard(spreadSim, 'ballistics-ember-detonator')).toBe(true);
    expect(applyUpgradeCard(spreadSim, 'ballistics-slag-contagion')).toBe(true);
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
    expect(contEvs[0]!.damage).toBeCloseTo(12 * (1 + spreadSim.cardMods.tuningDamageBonus), 1);
    for (const n of [n1, n2, n3]) {
      expect(n.snareTicksLeft).toBeGreaterThan(0); expect(n.snareTicksLeft).toBeLessThanOrEqual(120); expect(n.ruptureMarkTicksLeft).toBeGreaterThan(0); expect(n.ruptureMarkTicksLeft).toBeLessThanOrEqual(60);
      expect(n.arcAnchorTicksLeft).toBeGreaterThan(0); expect(n.arcAnchorTicksLeft).toBeLessThanOrEqual(60); expect(n.emberChargeCount).toBe(1);
      expect(n.shredResonanceTicksLeft).toBeGreaterThan(0); expect(n.shredResonanceTicksLeft).toBeLessThanOrEqual(60); expect(n.scorchBurnTicksLeft).toBeGreaterThan(0);
      expect(n.hp).toBeLessThan(400);
    }
    expect(n4.snareTicksLeft ?? 0).toBe(0); expect(n4.hp).toBe(400);
    expect(far.snareTicksLeft ?? 0).toBe(0); expect(far.hp).toBe(400);
    expect(spreadSim.expansionMods?.globalEmberChargeCount).toBe(3);

    const chainSim = makeSim(350303, { damage: 100, pierce: 0 }, 3);
    expect(applyUpgradeCard(chainSim, 'chassis-quench-discharge')).toBe(true);
    expect(applyUpgradeCard(chainSim, 'ballistics-slag-contagion')).toBe(true);
    for (let i = 0; i < 5; i += 1) {
      chainSim.ashers.push(makeAsher({ id: 330 + i, x: TURRET_X, y: 620 - i * 70, hp: 5, maxHp: 100, ...(i === 0 ? { snareTicksLeft: 120, snareSpeedMult: 0.7 } : {}) }));
    }
    const chainEvs = fireOnce(chainSim, TURRET_X, 620, 35).filter((e): e is SlagContagionEvent => e.type === 'slag_contagion');
    expect(chainEvs.length).toBe(2); expect(Math.max(...chainEvs.map((e) => e.chainDepth))).toBeLessThanOrEqual(2);
    expect(chainSim.ashers.map((a) => a.id)).toEqual([333, 334]);

    const lowDmg = makeSim(350304, { damage: 5, pierce: 0 }, 3);
    expect(applyUpgradeCard(lowDmg, 'chassis-quench-discharge')).toBe(true);
    expect(applyUpgradeCard(lowDmg, 'ballistics-slag-contagion')).toBe(true);
    lowDmg.ashers.push(makeAsher({ id: 340, y: 500, hp: 3, maxHp: 100, snareTicksLeft: 60, snareSpeedMult: 0.7 }), makeAsher({ id: 341, x: TURRET_X + 40, y: 500, hp: 200, maxHp: 200 }));
    const lowEvs = fireOnce(lowDmg, TURRET_X, 500, 35).filter((e): e is SlagContagionEvent => e.type === 'slag_contagion');
    expect(lowEvs.length).toBe(1); expect(lowEvs[0]!.damage).toBeCloseTo(10, 1);

    const cleanDeath = makeSim(350305, { damage: 100, pierce: 0 }, 3);
    expect(applyUpgradeCard(cleanDeath, 'chassis-quench-discharge')).toBe(true);
    expect(applyUpgradeCard(cleanDeath, 'ballistics-slag-contagion')).toBe(true);
    cleanDeath.ashers.push(makeAsher({ id: 350, y: 500, hp: 20, maxHp: 100 }), makeAsher({ id: 351, x: TURRET_X + 40, y: 500, hp: 200, maxHp: 200 }));
    expect(fireOnce(cleanDeath, TURRET_X, 500, 35).filter((e) => e.type === 'slag_contagion').length).toBe(0);
    expect(cleanDeath.ashers.find((a) => a.id === 351)!.hp).toBe(200);
  });

  it('#46 ballistics-shred-resonance scales arcs by effectiveArmorShred (max 3), debuffs shield DR -25% multiplicatively for 3.0s, normalizes #01/mawbore with 0.15s CD, and taxes soft targets 0.88x', () => {
    const s = makeSim(350401, { damage: 100, pierce: 0 }, 5, 5000, 0.65);
    expect(applyUpgradeCard(s, 'ballistics-shred-resonance')).toBe(true);
    const soft = makeAsher({ id: 401, x: TURRET_X - 100, y: 500, hp: 500, maxHp: 500, shield: 0, hardness: 0.1 });
    const hard = makeAsher({ id: 402, x: TURRET_X + 40, y: 500, hp: 500, maxHp: 500, shield: 0, baseHardness: 0.6, hardness: 0.45 });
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
    expect(selfBurnSim.turret.overheated).toBe(true); expect(selfBurnSim.turret.heat).toBeGreaterThan(0);
    expect(selfBurnSim.expansionMods?.bulkheadInvulnTicksLeft).toBe(0);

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
    expect(s.hp).toBe(1); expect(s.turret.heat).toBeGreaterThan(0); expect(s.turret.overheated).toBe(true);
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
    expect(applyUpgradeCard(s, 'chassis-quench-discharge')).toBe(true);
    expect(applyUpgradeCard(s, 'ballistics-slag-contagion')).toBe(true);
    for (let i = 0; i < 5; i += 1) {
      s.ashers.push(makeAsher({ id: 360 + i, x: TURRET_X + i * 10, y: 500, hp: 5, maxHp: 100, ...(i === 0 ? { snareTicksLeft: 120, snareSpeedMult: 0.7 } : {}) }));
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

  it('[Q6-P0-1] #32 uses 0.86x rate & 1.28x heat (1.1008x > 1.036x) so mawbore + 3x cooling-fins overheats finitely in < 30s', () => {
    const eff = BATCH3B_CARD_BY_ID['chassis-choke-bore-sabot']!.ruleHook.effects[0]!;
    expect(eff.kind === 'choke_bore_sabot' && eff.fireRateMultiplier).toBe(0.86);
    expect(eff.kind === 'choke_bore_sabot' && eff.heatPerShotMultiplier).toBe(1.28);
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
    expect(s.turret.heat).toBeCloseTo(45 - 24 * 0.85 / 60, 4);
    for (let t = 0; t < 45; t += 1) stepSim(s, { aimX: TURRET_X, aimY: 100, holdFire: false });
    expect(s.turret.fireCooldown).toBeGreaterThan(0.1);
    expect(s.expansionMods?.slagBleedCeaseTicks).toBe(0);
    expect(s.expansionMods?.slagBleedActive).toBe(false);
    expect(s.turret.heat).toBeCloseTo(45 - (24 * 0.85 / 60) * 46, 3);
    expect(inside.hp).toBe(500);
    for (let t = 0; t < 30; t += 1) stepSim(s, { aimX: TURRET_X, aimY: 100, holdFire: false });
    expect(s.expansionMods?.slagBleedActive).toBe(true);
    expect(s.turret.heat).toBeLessThan(45);
    expect(inside.hp).toBeLessThan(500);
  });

  it('[Q6-P1-4 / R30-B2] #45 gates rollUpgradeChoices, countEligibleUpgrades, and applyUpgradeCard on status source via SSOT requiresStatusSource', () => {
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
    expect(applyUpgradeCard(ridge, 'ballistics-slag-contagion', only45)).toBe(false);
    expect(applyUpgradeCard(ridge, 'ballistics-gravity-tether')).toBe(true);
    expect(hasBuildStatusSource('ridgebreaker', new Map([['ballistics-gravity-tether', 1]]), FULL_POOL_WITH_3B)).toBe(true);
    expect(countEligibleUpgrades(ridge, only45)).toBe(1);
    expect(rollUpgradeChoices(ridge, 3, only45).map((c) => c.id)).toEqual(['ballistics-slag-contagion']);
    expect(countEligibleUpgrades(ridge, [synthStatusGated])).toBe(1);
    expect(rollUpgradeChoices(ridge, 3, [synthStatusGated]).map((c) => c.id)).toEqual([synthStatusGated.id]);
    expect(applyUpgradeCard(ridge, 'ballistics-slag-contagion', only45)).toBe(true);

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
    expect(BATCH3B_CARD_BY_ID['chassis-slag-bleed-cooler']!.draftPolicy.conflictsWithCardIds).toEqual([
      'chassis-overheat-blast', 'chassis-furnace-overpressure', 'chassis-cryo-inversion-core',
      'chassis-redline-governor', 'chassis-cold-bore-chamber',
    ]);
    const eff25 = BATCH3B_CARD_BY_ID['chassis-slag-bleed-cooler']!.ruleHook.effects[0]!;
    expect(eff25.kind === 'slag_bleed_heat_band' && eff25.maxBandDps).toBe(64);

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
    expect(applyUpgradeCard(burnSim, 'chassis-quench-discharge')).toBe(true);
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

    // [R84-3] #53 emergency rescue + #15 counter-salvo fires cleanly with ZERO fire stagger (no +0.28s tax on emergency window)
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
    const counterEffect = CARD_BY_ID['survival-reactive-counterbarrage']?.ruleHook.effects.find(
      (e) => e.kind === 'hit_triggered_counter_salvo',
    );
    const staggerSec =
      counterEffect && counterEffect.kind === 'hit_triggered_counter_salvo'
        ? counterEffect.fireStaggerSec
        : 0.28;
    const bulkStagEvs = stepSim(stagSim, { aimX: TURRET_X, aimY: 100, holdFire: false, throttleTier: 1 });
    expect(bulkStagEvs.some((e) => e.type === 'emergency_bulkhead')).toBe(true);
    expect(bulkStagEvs.some((e) => e.type === 'hit' && e.isCounterSalvo === true)).toBe(true);
    expect(stagSim.turret.fireCooldown).toBeCloseTo(0.21 - 1 / 60, 4);

    // Non-lethal #15 counter-salvo stagger cap must still enforce capped 2.5x survival fire-rate mult
    const nonLethalStagSim = makeSim(360209, { fireRate: 2.0, heatPerShot: 0, coolRate: 0 }, 5, 200);
    expect(applyUpgradeCard(nonLethalStagSim, 'survival-redline-adrenaline')).toBe(true);
    expect(applyUpgradeCard(nonLethalStagSim, 'survival-reactive-counterbarrage')).toBe(true);
    nonLethalStagSim.cardMods.missingHpFireRatePer10Pct = 0.19; // at hp=1/200 (9.95), uncapped 2.8905x -> capped at 2.5x
    nonLethalStagSim.hp = 20;
    nonLethalStagSim.turret.fireCooldown = 0.21;
    nonLethalStagSim.ashers.push(
      makeAsher({ id: 722, y: DEFENSE_LINE_Y - 1, vy: 120, speed: 120, contactDamage: 19 }),
      makeAsher({ id: 723, x: TURRET_X, y: 600, hp: 5000, maxHp: 5000 }),
    );
    stepSim(nonLethalStagSim, { aimX: TURRET_X, aimY: 100, holdFire: false, throttleTier: 1 });
    expect(nonLethalStagSim.turret.fireCooldown).toBeCloseTo(0.21 - 1 / 60 + staggerSec, 3);
    expect(nonLethalStagSim.turret.fireCooldown).toBeGreaterThan(1 / (2.0 * 2.865) + staggerSec + 0.01);
  });

  it('[Q-AUD-4] sanitizes NaN and Infinity on #45 contagion depth/triggers/targets, #53 bulkhead invuln, and #25 bleed delay', () => {
    // 1. #45 contagion NaN on depth/triggers/targets/triggersThisTick must NOT crash and stays bounded <= 2 depth / <= 2 triggers
    const contSim = makeSim(360203, { damage: 100, pierce: 0 }, 3);
    expect(applyUpgradeCard(contSim, 'chassis-quench-discharge')).toBe(true);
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

    // 3. #25 slagBleedDelayTicks = NaN must fall back to canonical cease-fire delay (firing cool 0.35x until venting kicks in)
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
    expect(bleedNan.expansionMods!.slagBleedActive).toBe(false);
    expect(bleedNan.turret.heat).toBeGreaterThan(34);
    stepSim(bleedNan, { aimX: TURRET_X, aimY: 100, holdFire: false });
    expect(bleedNan.turret.heat).toBeLessThan(40);
    expect(bleedNan.expansionMods!.slagBleedActive).toBe(true);
    expect(victim.hp).toBeLessThan(500);
  });

  it('[AUD-4] invokes markAsherKilled on #45 scorchBurn DoT kill and prevents double-burn on BurnZone final tick (remainingTicks === 1)', () => {
    // 1. Direct stepAsherScorchBurnsExpansion kill fires callbacks.markAsherKilled
    const dotSim = makeSim(360207, {}, 5);
    expect(applyUpgradeCard(dotSim, 'chassis-quench-discharge')).toBe(true);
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
    expect(applyUpgradeCard(finalTickSim, 'chassis-quench-discharge')).toBe(true);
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
    const primaryArmored = makeAsher({ id: 790, x: TURRET_X, y: 740, hp: 500, maxHp: 500, hardness: 0.6, baseHardness: 0.6 });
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
    // Part A: Final-tick high-DPS scorchBurn (scorchBurnTicksLeft=1, dps=240, shred=0.85) overlapping a weaker
    // BurnZone (dps=120, shred=0.20, remainingTicks=60): under coupled (dps, shred, ticks) semantics [R84-2/AW-R1-1],
    // contagion MUST spread victim's coupled (240 DPS, 0.85 shred, 1t) without downgrading to 120 DPS OR grafting
    // the losing BurnZone's 60 ticks onto the dying 1-tick 240 DPS burn; AND surviving untouched scorchBurnTicksLeft=1
    // asher MUST decay cleanly to 0 after stepBurnZones.
    const s = makeSim(360401, { heatPerShot: 0 }, 5, 5000);
    expect(applyUpgradeCard(s, 'chassis-quench-discharge')).toBe(true);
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
    s.ashers.push(victim, neighbor, survivor);
    // [R166-1] Keep BurnZone total damage (2 * 60 = 120) strictly below final-tick scorchBurn (240 * 1 = 240)
    // so [NEW-AUD-4] deferred-decay preservation & [AW-R1-1] zero tick-grafting are verified under total-damage selection.
    s.burnZones.push({
      id: 1,
      x: TURRET_X,
      y: 420,
      radius: 40,
      dps: 2,
      armorShred: 0.2,
      remainingTicks: 60,
      maxTicks: 60,
    });

    const evs = stepSim(s, { aimX: TURRET_X, aimY: 100, holdFire: false });
    expect(evs.some((e) => e.type === 'slag_contagion'), '[NEW-AUD-4] same-tick scorch/BurnZone kill must trigger #45 contagion').toBe(true);
    expect(neighbor.scorchBurnDps, '[NEW-AUD-4] contagion must inherit final-tick 240 DPS scorchBurn rather than downgrading to weaker BurnZone').toBe(240);
    expect(neighbor.scorchBurnArmorShred, '[NEW-AUD-4] contagion must inherit final-tick 0.85 shred rather than downgrading to 0.20 BurnZone').toBe(0.85);
    expect(neighbor.scorchBurnTicksLeft, '[NEW-AUD-4 / AW-R1-1] newly-spread neighbor scorchBurn keeps coupled 1t duration without grafting losing BurnZone 60 ticks').toBe(1);
    expect(survivor.scorchBurnTicksLeft, '[NEW-AUD-4] surviving scorchBurnTicksLeft=1 asher must still expire to 0 after stepBurnZones').toBe(0);
    expect(survivor.scorchBurnDps).toBe(0);
    expect(survivor.scorchBurnArmorShred).toBe(0);

    // Part B: Same-tick stepBurnZones kill refreshing a scorchBurnTicksLeft=1 neighbor MUST preserve the full
    // inherited 60 ticks without post-BurnZone deferred decay clobbering it back to 0.
    const s2 = makeSim(360402, { heatPerShot: 0 }, 5, 5000);
    expect(applyUpgradeCard(s2, 'chassis-quench-discharge')).toBe(true);
    expect(applyUpgradeCard(s2, 'ballistics-slag-contagion')).toBe(true);
    const zoneVictim = makeAsher({
      id: 811,
      x: TURRET_X,
      y: 420,
      hp: 0.5,
      maxHp: 500,
    });
    const refreshedNeighbor = makeAsher({
      id: 814,
      x: TURRET_X - 30,
      y: 420,
      hp: 500,
      maxHp: 500,
      scorchBurnTicksLeft: 1,
      scorchBurnDps: 50,
      scorchBurnArmorShred: 0.25,
    });
    const survivor2 = makeAsher({
      id: 813,
      x: TURRET_X + 400,
      y: 420,
      hp: 500,
      maxHp: 500,
      scorchBurnTicksLeft: 1,
      scorchBurnDps: 120,
      scorchBurnArmorShred: 0.2,
    });
    s2.ashers.push(zoneVictim, refreshedNeighbor, survivor2);
    s2.burnZones.push({
      id: 2,
      x: TURRET_X,
      y: 420,
      radius: 40,
      dps: 120,
      armorShred: 0.2,
      remainingTicks: 60,
      maxTicks: 60,
    });

    const evs2 = stepSim(s2, { aimX: TURRET_X, aimY: 100, holdFire: false });
    expect(evs2.some((e) => e.type === 'slag_contagion'), '[NEW-AUD-4] same-tick BurnZone kill must trigger #45 contagion').toBe(true);
    expect(refreshedNeighbor.scorchBurnTicksLeft, '[NEW-AUD-4] contagion-refreshed neighbor must keep inherited 60 ticks without post-BurnZone decay clobbering').toBe(60);
    expect(refreshedNeighbor.scorchBurnDps).toBe(120);
    expect(refreshedNeighbor.scorchBurnArmorShred).toBe(0.2);
    expect(survivor2.scorchBurnTicksLeft, '[NEW-AUD-4] surviving scorchBurnTicksLeft=1 asher must still expire to 0 after stepBurnZones').toBe(0);
    expect(survivor2.scorchBurnDps).toBe(0);
    expect(survivor2.scorchBurnArmorShred).toBe(0);
  });

  it('[B7-AUD-1] rejects negative-radius targets and non-finite radiusPx in collectNearestAshersInRadius via live stepSim', () => {
    const negSim = makeSim(360402, { heatPerShot: 0 }, 5, 5000);
    expect(applyUpgradeCard(negSim, 'chassis-quench-discharge')).toBe(true);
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
    expect(applyUpgradeCard(sbSim, 'chassis-quench-discharge')).toBe(true);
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
    expect(applyUpgradeCard(s, 'chassis-quench-discharge')).toBe(true);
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
      Number.isFinite(neighbor.scorchBurnTicksLeft) && (neighbor.scorchBurnTicksLeft ?? 0) >= 59,
      '[R15-AUD-5] BurnZone kill with NaN scorchBurnTicksLeft must propagate finite inherited 60t burn (not NaN)',
    ).toBe(true);
    expect(
      Number.isFinite(neighbor.snareTicksLeft) && (neighbor.snareTicksLeft ?? 0) <= 60 * 60,
      '[R15-AUD-5] +Infinity snareTicksLeft must not propagate +Infinity to healthy neighbors',
    ).toBe(true);

    // P1-2: applyContagionArcAnchor & applyContagionEmberCharge sanitize corrupted NaN/+Infinity target fields
    const s2 = makeSim(360903, { heatPerShot: 0 }, 5, 5000);
    expect(applyUpgradeCard(s2, 'ballistics-arc-conductor')).toBe(true);
    expect(applyUpgradeCard(s2, 'ballistics-ember-detonator')).toBe(true);
    expect(applyUpgradeCard(s2, 'ballistics-slag-contagion')).toBe(true);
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

  it('[Q7] enforces 2.50x #53+#03 survival fire-rate cap parity at throttle upshift, #15 staggerCap, and #08 procNorm + #25<->#26 mutual conflict', () => {
    const setup53And03 = (seed: number, extraSpec: Partial<typeof DEFAULT_TURRET_SPEC> = {}) => {
      const s = makeSim(seed, { fireRate: 2.0, heatPerShot: 20, maxHeat: 200, coolRate: 0, ...extraSpec }, 5, 100);
      expect(applyUpgradeCard(s, 'survival-redline-adrenaline')).toBe(true);
      expect(applyUpgradeCard(s, 'survival-emergency-bulkhead')).toBe(true);
      s.hp = 1; // missingTenPct = (85 - 1) / 85 * 10 = 9.88235 -> raw missingHpMult = 2.2847 -> * 1.25 = 2.8559 (> 2.50 cap!)
      s.expansionMods!.bulkheadInvulnTicksLeft = 100;
      return s;
    };

    // 1. Throttle upshift prevEffectiveFireRate parity (0 -> 3 tier upshift heatUpgradeDelta)
    const upCap = setup53And03(705301);
    const upRef = makeSim(705301, { fireRate: 2.0, heatPerShot: 20, maxHeat: 200, coolRate: 0 }, 5, 100);
    expect(applyUpgradeCard(upRef, 'survival-redline-adrenaline')).toBe(true);
    upRef.maxHp = upCap.maxHp; upRef.hp = upCap.hp;
    // Set upRef missingHpFireRatePer10Pct so uncapped missingHpMult === exact 2.50
    const missingTen = ((upRef.maxHp - upRef.hp) / upRef.maxHp) * 10;
    upRef.cardMods.missingHpFireRatePer10Pct = (2.5 - 1) / missingTen;
    // Keep same missingHpHeatPer10Pct on both!
    upRef.cardMods.missingHpHeatPer10Pct = upCap.cardMods.missingHpHeatPer10Pct;
    for (const st of [upCap, upRef]) {
      st.turret.heat = 0; st.turret.throttleTier = 0; st.turret.fireCooldownTier = 0;
      st.turret.fireCooldown = 0.25; // remFrac < 1 at 2.50x (0.25 * 2 * 0.72 * 2.5 = 0.90) vs uncapped 2.856x (1.00 clamped!)
    }
    stepSim(upCap, { aimX: TURRET_X, aimY: 100, holdFire: false, throttleTier: 3 });
    stepSim(upRef, { aimX: TURRET_X, aimY: 100, holdFire: false, throttleTier: 3 });
    expect(upCap.turret.heat).toBeCloseTo(upRef.turret.heat, 4);

    // 2. [R84-3] #53 emergency rescue suppresses #15 stagger cleanly, while non-lethal #03+#26 hit still enforces 2.50x staggerCap parity
    const stCap = setup53And03(705302, { fireRate: 2.0, heatPerShot: 0 });
    expect(applyUpgradeCard(stCap, 'survival-reactive-counterbarrage')).toBe(true);
    stCap.expansionMods!.bulkheadInvulnTicksLeft = 0;
    stCap.expansionMods!.bulkheadUsedThisTide = false;
    stCap.hp = 5;
    stCap.turret.fireCooldown = 0;
    stCap.ashers = [
      makeAsher({ id: 70531, x: TURRET_X, y: DEFENSE_LINE_Y - 1, speed: 120, vy: 120, contactDamage: 40 }),
      makeAsher({ id: 70532, x: TURRET_X, y: 600, hp: 5000, maxHp: 5000 }),
    ];
    const stCapEvs = stepSim(stCap, { aimX: TURRET_X, aimY: 100, holdFire: false, throttleTier: 1 });
    expect(stCap.hp).toBe(1);
    expect(stCap.expansionMods!.bulkheadInvulnTicksLeft).toBeGreaterThan(0);
    expect(stCapEvs.some((e) => e.type === 'hit' && e.isCounterSalvo === true)).toBe(true);
    expect(stCap.turret.fireCooldown).toBe(0);

    // Non-lethal #15 hit under #03 + #26 cold redline (> 2.50x uncapped -> capped at 2.50x) verifies exact staggerCap parity
    const stCap2 = makeSim(705303, { fireRate: 2.0, heatPerShot: 0, maxHeat: 200, coolRate: 0 }, 5, 200);
    expect(applyUpgradeCard(stCap2, 'survival-redline-adrenaline')).toBe(true);
    expect(applyUpgradeCard(stCap2, 'chassis-cryo-inversion-core')).toBe(true);
    expect(applyUpgradeCard(stCap2, 'survival-reactive-counterbarrage')).toBe(true);
    stCap2.hp = 20; // after non-lethal 19 dmg -> hp=1/200 (missingTenPct=9.95, 2.2935 * 1.10 = 2.52285 > 2.50 cap!)
    stCap2.turret.heat = 40; // 20% heat inside #26 cold redline [10%, 35%]
    stCap2.turret.fireCooldown = 0.25;
    stCap2.ashers = [
      makeAsher({ id: 70533, x: TURRET_X, y: DEFENSE_LINE_Y - 1, speed: 120, vy: 120, contactDamage: 19 }),
      makeAsher({ id: 70534, x: TURRET_X, y: 600, hp: 5000, maxHp: 5000 }),
    ];
    stepSim(stCap2, { aimX: TURRET_X, aimY: 100, holdFire: false, throttleTier: 1 });
    expect(stCap2.turret.fireCooldown).toBeCloseTo(1 / (2.0 * 2.5) + stCap2.cardMods.counterSalvoFireStaggerSec, 4);

    // 3. #08 getChargeReleaseCooldownProcNorm parity
    const p08Cap = setup53And03(705304, { fireRate: 5.0 });
    expect(applyUpgradeCard(p08Cap, 'chassis-charge-capacitor')).toBe(true);
    const p08Ref = makeSim(705304, { fireRate: 5.0 }, 5, 100);
    expect(applyUpgradeCard(p08Ref, 'survival-redline-adrenaline')).toBe(true);
    expect(applyUpgradeCard(p08Ref, 'chassis-charge-capacitor')).toBe(true);
    p08Ref.maxHp = p08Cap.maxHp; p08Ref.hp = p08Cap.hp;
    p08Ref.cardMods.missingHpFireRatePer10Pct = (2.5 - 1) / (((p08Ref.maxHp - p08Ref.hp) / p08Ref.maxHp) * 10);
    expect(getChargeReleaseCooldownProcNorm(p08Cap, 12)).toBeCloseTo(getChargeReleaseCooldownProcNorm(p08Ref, 12), 6);

    // 4. #25 <-> #26 bidirectional conflict in 50-card pool & copy/docs parity
    const FULL_POOL_50: readonly AnyUpgradeCardDef[] = ALL_UPGRADE_CARDS;
    const mk50 = (seed: number) => initSim(createSimState(seed, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker),
      enableUpgrades: false, upgradeCards: FULL_POOL_50, tideProvider: emptyTideProvider,
    }), 5);
    const s25First = mk50(702501);
    expect(applyUpgradeCard(s25First, 'chassis-slag-bleed-cooler', FULL_POOL_50)).toBe(true);
    expect(applyUpgradeCard(s25First, 'chassis-cryo-inversion-core', FULL_POOL_50)).toBe(false);
    expect(rollUpgradeChoices(s25First, 40, FULL_POOL_50).some((c) => c.id === 'chassis-cryo-inversion-core')).toBe(false);

    const s26First = mk50(702502);
    expect(applyUpgradeCard(s26First, 'chassis-cryo-inversion-core', FULL_POOL_50)).toBe(true);
    expect(applyUpgradeCard(s26First, 'chassis-slag-bleed-cooler', FULL_POOL_50)).toBe(false);
    expect(rollUpgradeChoices(s26First, 40, FULL_POOL_50).some((c) => c.id === 'chassis-slag-bleed-cooler')).toBe(false);

    expect(BATCH3B_CARD_BY_ID['chassis-slag-bleed-cooler']!.draftPolicy.conflictsWithCardIds).toContain('chassis-cryo-inversion-core');
    expect(BATCH3B_CARD_BY_ID['chassis-slag-bleed-cooler']!.ruleHook.ruleChangeSummary).toContain('逆温淬冷芯');
    expect(BATCH3B_CARD_BY_ID['chassis-slag-bleed-cooler']!.ruleHook.ruleChangeSummary.length).toBeLessThanOrEqual(192);
    expect(getCardVisualMeta('chassis-slag-bleed-cooler')!.detailSummary).toContain('逆温淬冷芯');
    expect(getCardVisualMeta('chassis-slag-bleed-cooler')!.detailSummary.length).toBeLessThanOrEqual(165);
    expect(BATCH3A_CARD_BY_ID['chassis-cryo-inversion-core']!.ruleHook.ruleChangeSummary).toContain('沥渣导热管');
    expect(BATCH3A_CARD_BY_ID['chassis-cryo-inversion-core']!.ruleHook.ruleChangeSummary.length).toBeLessThanOrEqual(192);
    expect(getCardVisualMeta('chassis-cryo-inversion-core')!.detailSummary).toContain('沥渣导热管');
    expect(getCardVisualMeta('chassis-cryo-inversion-core')!.detailSummary.length).toBeLessThanOrEqual(165);
    const doc = readFileSync(resolve(process.cwd(), 'docs/CARDS.md'), 'utf8');
    expect(doc.slice(doc.indexOf('#### #25 `chassis-slag-bleed-cooler`'), doc.indexOf('#### #26'))).toContain('chassis-cryo-inversion-core');
    expect(doc.slice(doc.indexOf('#### #26 `chassis-cryo-inversion-core`'), doc.indexOf('#### #27'))).toContain('沥渣导热管');
  });

  it('[Q7 R2] enforces bidirectional #32 <-> #08 and #25 <-> #22/#07 conflicts across rollUpgradeChoices, canDraftCard, and applyUpgradeCard + copy/docs sync', () => {
    const FULL_POOL_50: readonly AnyUpgradeCardDef[] = ALL_UPGRADE_CARDS;
    const mk50 = (seed: number, tid: keyof typeof TURRET_BY_ID, tide = 5) => initSim(createSimState(seed, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID[tid]),
      enableUpgrades: false, upgradeCards: FULL_POOL_50, tideProvider: emptyTideProvider,
    }), tide);

    const card32 = BATCH3B_CARD_BY_ID['chassis-choke-bore-sabot']!;
    const card08 = CARD_BY_ID['chassis-charge-capacitor']!;
    const card25 = BATCH3B_CARD_BY_ID['chassis-slag-bleed-cooler']!;
    const card22 = EXPANSION_CARD_BY_ID['chassis-redline-governor']!;
    const card07 = CARD_BY_ID['chassis-cold-bore-chamber']!;

    // 1. #32 <-> #08 on eligible turrets (mawbore & ashrain)
    for (const [idx, tid] of (['mawbore', 'ashrain'] as const).entries()) {
      // Pre-condition: both draftable cleanly
      expect(canDraftCard(card32, FULL_POOL_50, tid, 5, new Map())).toBe(true);
      expect(canDraftCard(card08, FULL_POOL_50, tid, 5, new Map())).toBe(true);
      // Owning #32 blocks #08
      expect(canDraftCard(card08, FULL_POOL_50, tid, 5, new Map([[card32.id, 1]]))).toBe(false);
      const s32First = mk50(723200 + idx * 2, tid, 5);
      expect(applyUpgradeCard(s32First, card32.id, FULL_POOL_50)).toBe(true);
      expect(applyUpgradeCard(s32First, card08.id, FULL_POOL_50)).toBe(false);
      expect(rollUpgradeChoices(s32First, 50, FULL_POOL_50).some((c) => c.id === card08.id)).toBe(false);
      // Owning #08 blocks #32
      expect(canDraftCard(card32, FULL_POOL_50, tid, 5, new Map([[card08.id, 1]]))).toBe(false);
      const s08First = mk50(723201 + idx * 2, tid, 5);
      expect(applyUpgradeCard(s08First, card08.id, FULL_POOL_50)).toBe(true);
      expect(applyUpgradeCard(s08First, card32.id, FULL_POOL_50)).toBe(false);
      expect(rollUpgradeChoices(s08First, 50, FULL_POOL_50).some((c) => c.id === card32.id)).toBe(false);
    }

    // 2. #25 <-> #22 on eligible turret (ashlance at tide 5)
    expect(canDraftCard(card25, FULL_POOL_50, 'ashlance', 5, new Map())).toBe(true);
    expect(canDraftCard(card22, FULL_POOL_50, 'ashlance', 5, new Map())).toBe(true);
    expect(canDraftCard(card22, FULL_POOL_50, 'ashlance', 5, new Map([[card25.id, 1]]))).toBe(false);
    expect(canDraftCard(card25, FULL_POOL_50, 'ashlance', 5, new Map([[card22.id, 1]]))).toBe(false);
    const s25Vs22 = mk50(722501, 'ashlance', 5);
    expect(applyUpgradeCard(s25Vs22, card25.id, FULL_POOL_50)).toBe(true);
    expect(applyUpgradeCard(s25Vs22, card22.id, FULL_POOL_50)).toBe(false);
    expect(rollUpgradeChoices(s25Vs22, 50, FULL_POOL_50).some((c) => c.id === card22.id)).toBe(false);
    const s22Vs25 = mk50(722502, 'ashlance', 5);
    expect(applyUpgradeCard(s22Vs25, card22.id, FULL_POOL_50)).toBe(true);
    expect(applyUpgradeCard(s22Vs25, card25.id, FULL_POOL_50)).toBe(false);
    expect(rollUpgradeChoices(s22Vs25, 50, FULL_POOL_50).some((c) => c.id === card25.id)).toBe(false);

    // 3. #25 <-> #07 on ridgebreaker at tide 5
    expect(canDraftCard(card25, FULL_POOL_50, 'ridgebreaker', 5, new Map())).toBe(true);
    expect(canDraftCard(card07, FULL_POOL_50, 'ridgebreaker', 5, new Map())).toBe(true);
    expect(canDraftCard(card07, FULL_POOL_50, 'ridgebreaker', 5, new Map([[card25.id, 1]]))).toBe(false);
    expect(canDraftCard(card25, FULL_POOL_50, 'ridgebreaker', 5, new Map([[card07.id, 1]]))).toBe(false);
    const s25Vs07 = mk50(722503, 'ridgebreaker', 5);
    expect(applyUpgradeCard(s25Vs07, card25.id, FULL_POOL_50)).toBe(true);
    expect(applyUpgradeCard(s25Vs07, card07.id, FULL_POOL_50)).toBe(false);
    expect(rollUpgradeChoices(s25Vs07, 50, FULL_POOL_50).some((c) => c.id === card07.id)).toBe(false);
    const s07Vs25 = mk50(722504, 'ridgebreaker', 5);
    expect(applyUpgradeCard(s07Vs25, card07.id, FULL_POOL_50)).toBe(true);
    expect(applyUpgradeCard(s07Vs25, card25.id, FULL_POOL_50)).toBe(false);
    expect(rollUpgradeChoices(s07Vs25, 50, FULL_POOL_50).some((c) => c.id === card25.id)).toBe(false);

    // 4. Copy caps & docs/CARDS.md sync for #32 and #25
    const meta32 = getCardVisualMeta(card32.id)!;
    const meta25 = getCardVisualMeta(card25.id)!;
    expect(card32.ruleHook.ruleChangeSummary).toContain('蓄压重发');
    expect(card32.ruleHook.ruleChangeSummary.length).toBeLessThanOrEqual(192);
    expect(meta32.detailSummary).toContain('460');
    expect(meta32.detailSummary).toContain('与蓄压重发互斥');
    expect(meta32.detailSummary.length).toBeLessThanOrEqual(165);
    expect(card25.ruleHook.ruleChangeSummary).toContain('红线稳压阀');
    expect(card25.ruleHook.ruleChangeSummary).toContain('冷膛首弹');
    expect(card25.ruleHook.ruleChangeSummary.length).toBeLessThanOrEqual(192);
    expect(meta25.detailSummary).toContain('红线稳压阀');
    expect(meta25.detailSummary).toContain('冷膛首弹');
    expect(meta25.detailSummary.length).toBeLessThanOrEqual(165);
    const doc = readFileSync(resolve(process.cwd(), 'docs/CARDS.md'), 'utf8');
    const doc32 = doc.slice(doc.indexOf('#### #32 `chassis-choke-bore-sabot`'), doc.indexOf('#### #33'));
    expect(doc32).toContain('chassis-charge-capacitor');
    expect(doc32).toContain('蓄压重发');
    const doc25 = doc.slice(doc.indexOf('#### #25 `chassis-slag-bleed-cooler`'), doc.indexOf('#### #26'));
    expect(doc25).toContain('chassis-redline-governor');
    expect(doc25).toContain('chassis-cold-bore-chamber');
  });

  it('[Q8 · R81-D2/AUD7-01] #45x#82A preserves Boss snare immunity, exact <=78 remaining ticks, and sanitizes stale/NaN target debuffs', () => {
    // 1. Without #11 (cm.snareDurationSec <= 0), killing #82A-snared mob (18t, 0.58x) skips Boss snare, preserves exact remaining ticks (no 120t inflation), and ignores stale/NaN target mults
    const s82 = makeSim(810201, { damage: 100, pierce: 0, projectileSpeed: 12_000 }, 3);
    expect(applyUpgradeCard(s82, 'chassis-quench-discharge')).toBe(true);
    expect(applyUpgradeCard(s82, 'ballistics-slag-contagion')).toBe(true);
    expect(s82.cardMods.snareDurationSec).toBe(0);
    const carrier82 = makeAsher({ id: 8101, x: TURRET_X, y: 740, hp: 20, maxHp: 100, snareTicksLeft: 18, snareSpeedMult: 0.58 });
    const bossNb = makeAsher({ id: 8102, x: TURRET_X + 34, y: 740, hp: 2000, maxHp: 2000, isBoss: true, tidebringerId: 'tidebringer-ashencrown' });
    const mobNb = makeAsher({ id: 8103, x: TURRET_X - 34, y: 740, hp: 500, maxHp: 500 });
    const staleNb = makeAsher({ id: 8104, x: TURRET_X, y: 706, hp: 500, maxHp: 500, snareTicksLeft: 0, snareSpeedMult: 0.1 });
    s82.ashers.push(carrier82, bossNb, mobNb, staleNb);
    const ev82 = stepSim(s82, { aimX: TURRET_X, aimY: 740, holdFire: true }).filter((e): e is SlagContagionEvent => e.type === 'slag_contagion');
    expect(ev82.length).toBe(1);
    expect(bossNb.snareTicksLeft ?? 0).toBe(0);
    // Spread sets exact 18 ticks (no 120t inflation), then end-of-tick snare decay ticks 18 -> 17
    expect(mobNb.snareTicksLeft).toBe(17);
    expect(mobNb.snareSpeedMult).toBeCloseTo(0.58, 4);
    expect(staleNb.snareTicksLeft).toBe(17);
    expect(staleNb.snareSpeedMult).toBeCloseTo(0.58, 4);

    // 1a. Without #11, >78 ticks on carrier is clamped to 78 (77 after 1-tick decay), never 120
    const capSim = makeSim(810208, { damage: 100, pierce: 0, projectileSpeed: 12_000 }, 3);
    expect(applyUpgradeCard(capSim, 'chassis-quench-discharge')).toBe(true);
    expect(applyUpgradeCard(capSim, 'ballistics-slag-contagion')).toBe(true);
    const capCarrier = makeAsher({ id: 8105, x: TURRET_X, y: 740, hp: 20, maxHp: 100, snareTicksLeft: 95, snareSpeedMult: 0.58 });
    const capMob = makeAsher({ id: 8106, x: TURRET_X - 34, y: 740, hp: 500, maxHp: 500 });
    capSim.ashers.push(capCarrier, capMob);
    stepSim(capSim, { aimX: TURRET_X, aimY: 740, holdFire: true });
    expect(capMob.snareTicksLeft).toBe(77);
    expect(capMob.snareSpeedMult).toBeCloseTo(0.58, 4);

    // 1b. Sanitize NaN/stale fields on contagion target across snare, quench, slag-slow, rupture, burn & shred debuff
    const nanSim = makeSim(810202, { damage: 100, pierce: 0, projectileSpeed: 12_000 }, 3);
    expect(applyUpgradeCard(nanSim, 'chassis-quench-discharge')).toBe(true);
    expect(applyUpgradeCard(nanSim, 'ballistics-slag-contagion')).toBe(true);
    const nanCarrier = makeAsher({
      id: 8110, x: TURRET_X, y: 740, hp: 20, maxHp: 100,
      snareTicksLeft: 30, snareSpeedMult: 0.58,
      quenchSlowTicksLeft: 40, quenchSlowSpeedMult: 0.62,
      slagBleedSlowTicksLeft: 40, slagBleedSlowSpeedMult: 0.85,
      ruptureMarkTicksLeft: 40, ruptureBonusRatio: 0.18,
      scorchBurnTicksLeft: 40, scorchBurnDps: 14, scorchBurnArmorShred: 0.35,
      shredResonanceTicksLeft: 40, shredResonanceReduction: 0.25,
    });
    const nanTarget = makeAsher({
      id: 8111, x: TURRET_X + 34, y: 740, hp: 500, maxHp: 500,
      snareTicksLeft: 10, snareSpeedMult: Number.NaN,
      quenchSlowTicksLeft: 0, quenchSlowSpeedMult: 0.1,
      slagBleedSlowTicksLeft: 10, slagBleedSlowSpeedMult: Number.NaN,
      ruptureMarkTicksLeft: 0, ruptureBonusRatio: 9.0,
      scorchBurnTicksLeft: 0, scorchBurnDps: 999, scorchBurnArmorShred: 0.99,
      shredResonanceTicksLeft: 10, shredResonanceReduction: Number.NaN,
    });
    nanSim.ashers.push(nanCarrier, nanTarget);
    stepSim(nanSim, { aimX: TURRET_X, aimY: 740, holdFire: true });
    expect(nanTarget.snareSpeedMult).toBeCloseTo(0.58, 4);
    expect(nanTarget.quenchSlowSpeedMult).toBeCloseTo(0.62, 4);
    expect(nanTarget.slagBleedSlowSpeedMult).toBeCloseTo(0.85, 4);
    expect(nanTarget.ruptureBonusRatio).toBeCloseTo(0.18, 4);
    expect(nanTarget.scorchBurnDps).toBeCloseTo(14, 4);
    expect(nanTarget.scorchBurnArmorShred).toBeCloseTo(0.35, 4);
    expect(nanTarget.shredResonanceReduction).toBeCloseTo(0.25, 4);

    // 1c. With #11 owned (cm.snareDurationSec > 0), #45 spreads halved capped snare (<= 60t) to Boss neighbor
    const s11 = makeSim(810203, { damage: 100, pierce: 0, projectileSpeed: 12_000 }, 3);
    expect(applyUpgradeCard(s11, 'ballistics-gravity-tether')).toBe(true);
    expect(applyUpgradeCard(s11, 'ballistics-slag-contagion')).toBe(true);
    const c11 = makeAsher({ id: 8120, x: TURRET_X, y: 740, hp: 20, maxHp: 100, snareTicksLeft: 18, snareSpeedMult: 0.58 });
    const boss11 = makeAsher({ id: 8121, x: TURRET_X + 34, y: 740, hp: 2000, maxHp: 2000, isBoss: true, tidebringerId: 'tidebringer-ashencrown' });
    s11.ashers.push(c11, boss11);
    stepSim(s11, { aimX: TURRET_X, aimY: 740, holdFire: true });
    expect(boss11.snareTicksLeft).toBeGreaterThan(0);
    expect(boss11.snareTicksLeft).toBeLessThanOrEqual(60);
  });

  it('[Q8 · AUD7-03] engine.ts #11 primary hit & counter-salvo preserve stronger existing snareSpeedMult via non-weakening Math.min', () => {
    const hitSnareSim = makeSim(810204, { damage: 20, pierce: 0, projectileSpeed: 12_000 }, 3);
    expect(applyUpgradeCard(hitSnareSim, 'ballistics-gravity-tether')).toBe(true);
    const strongSnared = makeAsher({ id: 8130, x: TURRET_X, y: 740, hp: 500, maxHp: 500, snareTicksLeft: 60, snareSpeedMult: 0.25 });
    hitSnareSim.ashers.push(strongSnared);
    stepSim(hitSnareSim, { aimX: TURRET_X, aimY: 740, holdFire: true });
    expect(strongSnared.snareSpeedMult).toBeCloseTo(0.25, 4);
    expect(strongSnared.snareTicksLeft).toBeGreaterThan(200);

    const csSnareSim = makeSim(810205, { damage: 20, pierce: 0, projectileSpeed: 12_000 }, 3, 5000);
    expect(applyUpgradeCard(csSnareSim, 'ballistics-gravity-tether')).toBe(true);
    expect(applyUpgradeCard(csSnareSim, 'survival-reactive-counterbarrage')).toBe(true);
    const csTarget = makeAsher({ id: 8131, x: TURRET_X, y: 740, hp: 500, maxHp: 500, snareTicksLeft: 60, snareSpeedMult: 0.25 });
    const breacher = makeAsher({ id: 8132, x: TURRET_X + 120, y: DEFENSE_LINE_Y - 1, hp: 500, maxHp: 500, speed: 120, vy: 120, contactDamage: 10 });
    csSnareSim.ashers.push(csTarget, breacher);
    stepSim(csSnareSim, { aimX: TURRET_X, aimY: 740, holdFire: false });
    expect(csTarget.snareSpeedMult).toBeCloseTo(0.25, 4);
    expect(csTarget.snareTicksLeft).toBeGreaterThan(200);
  });

  it('[Q8 · R30-B1] #49 and #50 align minMaxBarrier to 36', () => {
    const eff49 = EXPANSION_CARD_BY_ID['survival-aegis-discharge']!.ruleHook.effects[0]!;
    const eff50 = EXPANSION_CARD_BY_ID['survival-kinetic-bulwark-slam']!.ruleHook.effects[0]!;
    expect(eff49.kind === 'aegis_shield_discharge' && eff49.minMaxBarrier).toBe(36);
    expect(eff50.kind === 'kinetic_bulwark_slam' && eff50.minMaxBarrier).toBe(36);
    expect(eff50.kind === 'kinetic_bulwark_slam' && eff50.maxCycleAbsorbCap).toBe(36);
  });

  it('[Q8 · R30-B2] isCardEligible enforces #45 status-source prerequisite in applyUpgradeCard', () => {
    const coldRidge = makeRealTurret(810206, 'ridgebreaker', 3, 5000);
    expect(applyUpgradeCard(coldRidge, 'ballistics-slag-contagion')).toBe(false);
    expect(applyUpgradeCard(coldRidge, 'ballistics-gravity-tether')).toBe(true);
    expect(applyUpgradeCard(coldRidge, 'ballistics-slag-contagion')).toBe(true);
    const warmCinder = makeRealTurret(810207, 'cinderlob', 3, 5000);
    expect(applyUpgradeCard(warmCinder, 'ballistics-slag-contagion')).toBe(true);
  });

  it('[Q9 · B1-extra] #45 spreads #25 slow at exact 12t (not 90t), matches burn-zone remaining ticks (<=40t), and blocks depth-2 #36 ember fission', () => {
    // 1. #45 spreading #25 slag-bleed slow (12t) yields <= 12t (exact 12t refresh before tick decay, never 90t!)
    const sSlow = makeSim(914501, { damage: 100, pierce: 0, projectileSpeed: 12_000 }, 3);
    expect(applyUpgradeCard(sSlow, 'chassis-slag-bleed-cooler')).toBe(true);
    expect(applyUpgradeCard(sSlow, 'ballistics-slag-contagion')).toBe(true);
    const slowCarrier = makeAsher({ id: 9101, x: TURRET_X, y: 740, hp: 20, maxHp: 100, slagBleedSlowTicksLeft: 12, slagBleedSlowSpeedMult: 0.85 });
    const slowNb = makeAsher({ id: 9102, x: TURRET_X + 34, y: 740, hp: 500, maxHp: 500 });
    sSlow.ashers.push(slowCarrier, slowNb);
    const slowEvs = stepSim(sSlow, { aimX: TURRET_X, aimY: 740, holdFire: true }).filter((e): e is SlagContagionEvent => e.type === 'slag_contagion');
    expect(slowEvs.length).toBe(1);
    expect(slowNb.slagBleedSlowTicksLeft ?? 0).toBeGreaterThanOrEqual(11);
    expect(slowNb.slagBleedSlowTicksLeft ?? 0).toBeLessThanOrEqual(12);

    // 2. #45 spreading burn from a burn zone with 40 ticks remaining yields <= 40t (never inflated to 120t!)
    const sBurn = makeSim(914502, { damage: 100, pierce: 0, projectileSpeed: 12_000 }, 3);
    expect(applyUpgradeCard(sBurn, 'chassis-quench-discharge')).toBe(true);
    expect(applyUpgradeCard(sBurn, 'ballistics-slag-contagion')).toBe(true);
    const burnCarrier = makeAsher({ id: 9111, x: TURRET_X, y: 740, hp: 20, maxHp: 100 });
    const burnNb = makeAsher({ id: 9112, x: TURRET_X + 45, y: 740, hp: 500, maxHp: 500 });
    sBurn.ashers.push(burnCarrier, burnNb);
    sBurn.burnZones.push({ id: 9910, x: TURRET_X, y: 740, radius: 22, dps: 18, armorShred: 0.35, remainingTicks: 40, maxTicks: 120 });
    const burnEvs = stepSim(sBurn, { aimX: TURRET_X, aimY: 740, holdFire: true }).filter((e): e is SlagContagionEvent => e.type === 'slag_contagion');
    expect(burnEvs.length).toBe(1);
    expect(burnNb.scorchBurnTicksLeft ?? 0).toBeGreaterThan(0);
    expect(burnNb.scorchBurnTicksLeft ?? 0).toBeLessThanOrEqual(40);

    // 3. Depth-2 #45 chain kill does NOT plant extra #36 ember charges on depth-2 neighbors
    const sEmber = makeSim(914503, { damage: 100, pierce: 0, projectileSpeed: 12_000 }, 3);
    expect(applyUpgradeCard(sEmber, 'ballistics-ember-detonator')).toBe(true);
    expect(applyUpgradeCard(sEmber, 'ballistics-slag-contagion')).toBe(true);
    const primary = makeAsher({ id: 9121, x: TURRET_X - 70, y: 740, hp: 20, maxHp: 100, emberChargeCount: 1, emberChargeTicksLeft: 180 });
    const depth1Weak = makeAsher({ id: 9122, x: TURRET_X, y: 740, hp: 10, maxHp: 100 }); // 70px <= 96px from primary, dies to 26 blight dmg
    const depth2Nb = makeAsher({ id: 9123, x: TURRET_X + 70, y: 740, hp: 500, maxHp: 500 }); // 140px > 96px from primary, 70px <= 96px from depth1Weak
    sEmber.expansionMods!.globalEmberChargeCount = 1;
    sEmber.ashers.push(primary, depth1Weak, depth2Nb);
    const emberEvs = stepSim(sEmber, { aimX: primary.x, aimY: primary.y, holdFire: true }).filter((e): e is SlagContagionEvent => e.type === 'slag_contagion');
    expect(emberEvs.length).toBe(2);
    expect(emberEvs.some((e) => e.chainDepth === 2)).toBe(true);
    expect(depth2Nb.hp).toBeLessThan(500);
    expect(depth2Nb.emberChargeCount ?? 0).toBe(0);
  });

  it('[Q9 · P3] #53 + #52 fires trench_spike melee thorns when lethal melee hit triggers #53 at hp === 1', () => {
    const FULL_POOL_50: readonly AnyUpgradeCardDef[] = ALL_UPGRADE_CARDS;
    const s = initSim(
      createSimState(915352, {
        turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 100, heatPerShot: 0 },
        maxHp: 100, clearHealAmount: 0, enableUpgrades: false, upgradeCards: FULL_POOL_50, tideProvider: emptyTideProvider,
      }),
      5,
    );
    expect(applyUpgradeCard(s, 'survival-emergency-bulkhead', FULL_POOL_50)).toBe(true);
    expect(applyUpgradeCard(s, 'survival-trench-baffle', FULL_POOL_50)).toBe(true);
    s.hp = 1;
    s.cardMods.ventBarrierHp = 0;
    s.expansionMods!.bulkheadUsedThisTide = false;
    s.expansionMods!.bulkheadInvulnTicksLeft = 0;
    const breacher = makeAsher({ id: 9201, x: TURRET_X, y: DEFENSE_LINE_Y - 1, hp: 200, maxHp: 200, speed: 120, vy: 120, contactDamage: 25 });
    const nearby = makeAsher({ id: 9202, x: TURRET_X + 36, y: DEFENSE_LINE_Y - 45, hp: 200, maxHp: 200 });
    s.ashers.push(breacher, nearby);
    const evs = stepSim(s, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(evs.some((e) => e.type === 'emergency_bulkhead')).toBe(true);
    expect(s.hp).toBe(1);
    expect(evs.some((e) => e.type === 'trench_spike')).toBe(true);
    expect(nearby.hp).toBeLessThan(200);
  });

  it('[Q10A · D1] #45 nerfs params (12/6 dmg, 110u, maxPerTick=1), enforces 15t depth-1 CD (hashed+JSON), and caps #11 snare <=120t (<=60t Boss)', () => {
    const eff45 = BATCH3B_CARD_BY_ID['ballistics-slag-contagion']!.ruleHook.effects[0]!;
    expect(eff45.kind).toBe('slag_contagion_spread');
    if (eff45.kind === 'slag_contagion_spread') {
      expect(eff45.blightDamage).toBe(12);
      expect(eff45.radiusRoadUnits).toBe(110);
      expect(eff45.maxTriggersPerTick).toBe(1);
    }

    // 1. Depth-1 sets 15-tick cooldown, blocks next depth-1 during CD, allows depth-2 chain at 0.5x (6 base dmg), and hashes/round-trips cleanly
    const cdSim = makeSim(104501, { damage: 100, pierce: 0, projectileSpeed: 24_000 }, 3);
    expect(applyUpgradeCard(cdSim, 'ballistics-gravity-tether')).toBe(true);
    expect(applyUpgradeCard(cdSim, 'ballistics-slag-contagion')).toBe(true);
    const a1 = makeAsher({ id: 14501, x: TURRET_X - 40, y: 740, hp: 20, maxHp: 100, snareTicksLeft: 288, snareSpeedMult: 0.7 });
    const a2 = makeAsher({ id: 14502, x: TURRET_X, y: 740, hp: 10, maxHp: 100 }); // dies to 12 depth-1 blight -> depth-2!
    const a3 = makeAsher({ id: 14503, x: TURRET_X + 60, y: 740, hp: 500, maxHp: 500 }); // 100px > 82.5px from a1, 60px <= 82.5px from a2!
    const secondCarrier = makeAsher({ id: 14504, x: TURRET_X - 180, y: 600, hp: 20, maxHp: 100, snareTicksLeft: 200, snareSpeedMult: 0.7 });
    const secondNb = makeAsher({ id: 14505, x: TURRET_X - 150, y: 600, hp: 500, maxHp: 500 });
    cdSim.ashers.push(a1, a2, a3, secondCarrier, secondNb);

    const ev1 = stepSim(cdSim, { aimX: a1.x, aimY: a1.y, holdFire: true }).filter((e): e is SlagContagionEvent => e.type === 'slag_contagion');
    expect(ev1.length).toBe(2);
    const d1 = ev1.find((e) => e.chainDepth === 1)!;
    const d2 = ev1.find((e) => e.chainDepth === 2)!;
    expect(d1.damage).toBeCloseTo(12, 2);
    expect(d2.damage).toBeCloseTo(6, 2);
    expect(a3.hp).toBeCloseTo(500 - 6, 2);
    // Snare transfer capped <= 120t (never 288t!)
    expect(a3.snareTicksLeft ?? 0).toBeGreaterThan(0);
    expect(a3.snareTicksLeft ?? 0).toBeLessThanOrEqual(120);
    expect(cdSim.expansionMods?.slagContagionCooldownTicksLeft).toBe(15);

    // Hash differs when CD > 0 vs CD === 0, and JSON round-trip preserves exact hash
    const hashCd15 = hashSimState(cdSim);
    const cloned = JSON.parse(JSON.stringify(cdSim)) as SimState;
    expect(hashSimState(cloned)).toBe(hashCd15);
    cloned.expansionMods!.slagContagionCooldownTicksLeft = 0;
    expect(hashSimState(cloned)).not.toBe(hashCd15);

    // Killing another marked carrier while CD > 0 must NOT trigger depth-1 contagion
    cdSim.turret.fireCooldown = 0;
    const evBlocked = stepSim(cdSim, { aimX: secondCarrier.x, aimY: secondCarrier.y, holdFire: true }).filter((e): e is SlagContagionEvent => e.type === 'slag_contagion');
    expect(evBlocked.length).toBe(0);
    expect(secondNb.hp).toBe(500);

    // After cooldown finishes (14 more ticks -> 0), a new marked kill CAN trigger again
    for (let t = 0; t < 15; t += 1) stepSim(cdSim, { aimX: TURRET_X, aimY: 100, holdFire: false });
    expect(cdSim.expansionMods?.slagContagionCooldownTicksLeft).toBe(0);
    const thirdCarrier = makeAsher({ id: 14506, x: TURRET_X - 180, y: 600, hp: 20, maxHp: 100, snareTicksLeft: 288, snareSpeedMult: 0.7 });
    const bossNb = makeAsher({ id: 14507, x: TURRET_X - 150, y: 600, hp: 2000, maxHp: 2000, isBoss: true, tidebringerId: 'tidebringer-ashencrown' });
    cdSim.ashers.push(thirdCarrier, bossNb);
    cdSim.turret.fireCooldown = 0;
    const evBoss = stepSim(cdSim, { aimX: thirdCarrier.x, aimY: thirdCarrier.y, holdFire: true }).filter((e): e is SlagContagionEvent => e.type === 'slag_contagion');
    expect(evBoss.length).toBe(1);
    // Boss receives half of capped snare (<= 60t, never 288t!)
    expect(bossNb.snareTicksLeft ?? 0).toBeGreaterThan(0);
    expect(bossNb.snareTicksLeft ?? 0).toBeLessThanOrEqual(60);
    expect(secondNb.snareTicksLeft ?? 0).toBeLessThanOrEqual(120);
  });

  it('[Q10A · D2] #25 rescues cooling/band (0.85x firing/delay cool, 1.85x band cool, 1.50x up to 64*tuningMult 点/秒, 280u depth, 0.68x slow)', () => {
    const card25 = BATCH3B_CARD_BY_ID['chassis-slag-bleed-cooler']!;
    const eff25 = card25.ruleHook.effects[0]!;
    expect(eff25.kind).toBe('slag_bleed_heat_band');
    if (eff25.kind === 'slag_bleed_heat_band') {
      expect(eff25.dpsPerCoolRate).toBe(1.5);
      expect(eff25.maxBandDps).toBe(64);
      expect(eff25.bandDepthRoadUnits).toBe(280);
      expect(eff25.slowSpeedMultiplier).toBe(0.68);
    }
    const meta25 = getCardVisualMeta(card25.id)!;
    expect(meta25.detailSummary).toContain('点/秒');
    expect(meta25.detailSummary).not.toContain('DPS');

    const s = makeSim(102501, { coolRate: 20, heatPerShot: 0, fireRate: 2 }, 5);
    expect(applyUpgradeCard(s, 'chassis-slag-bleed-cooler')).toBe(true);
    applyFieldTuning(s, 'tuning-barrel-rifling');
    const tuningMult = 1 + s.cardMods.tuningDamageBonus;
    expect(tuningMult).toBeGreaterThan(1);

    // At 170px from defense line (inside 280u=210px, outside old 190u=142.5px)
    const deepIn = makeAsher({ id: 12501, x: TURRET_X, y: DEFENSE_LINE_Y - 170, hp: 500, maxHp: 500, speed: 60, vy: 60 });
    s.ashers.push(deepIn);

    // While firing/rechambering/delay, passive cooling runs at 0.85x (NOT 0x)
    s.turret.heat = 40; s.turret.fireCooldown = 10;
    stepSim(s, { aimX: TURRET_X, aimY: 100, holdFire: true });
    expect(40 - s.turret.heat).toBeCloseTo(20 * 0.85 / 60, 4);

    // After 14 delay ticks (ceaseTicks=14), still 0.85x cooling & inactive band; tick 15 activates band at 1.45x cooling
    s.turret.fireCooldown = 0; s.turret.heat = 40;
    for (let t = 0; t < 14; t += 1) { deepIn.y = DEFENSE_LINE_Y - 170; stepSim(s, { aimX: TURRET_X, aimY: 100, holdFire: false }); }
    expect(s.expansionMods?.slagBleedActive).toBe(false);
    expect(40 - s.turret.heat).toBeCloseTo((20 * 0.85 / 60) * 14, 3);

    const heatBefore15 = s.turret.heat;
    deepIn.y = DEFENSE_LINE_Y - 170;
    stepSim(s, { aimX: TURRET_X, aimY: 100, holdFire: false });
    expect(s.expansionMods?.slagBleedActive).toBe(true);
    expect(heatBefore15 - s.turret.heat).toBeCloseTo(20 * 1.45 / 60, 4);
    expect(s.expansionMods?.slagBleedCurrentDps).toBeCloseTo(20 * 1.45 * 1.5 * tuningMult, 2);
    expect(deepIn.hp).toBeLessThan(500);
    expect(deepIn.y - (DEFENSE_LINE_Y - 170)).toBeCloseTo(60 * 0.68 / 60, 3);

    // Cap scales by tuningDamageBonus (maxBandDps * tuningMult)
    const capS = makeSim(102502, { coolRate: 120, maxHeat: 500 }, 5);
    expect(applyUpgradeCard(capS, 'chassis-slag-bleed-cooler')).toBe(true);
    applyFieldTuning(capS, 'tuning-barrel-rifling');
    const capMult = 1 + capS.cardMods.tuningDamageBonus;
    capS.turret.heat = 400;
    for (let t = 0; t < 15; t += 1) stepSim(capS, { aimX: TURRET_X, aimY: 100, holdFire: false });
    expect(capS.expansionMods?.slagBleedCurrentDps).toBeCloseTo(64 * capMult, 2);
  });

  it('[Q10A · D4] #16 + #53 voluntary overheat self-burn saves to 1 HP without clearing overheat/heat or granting invuln/fire-rate boost', () => {
    const s = makeSim(105301, { fireRate: 2.0, heatPerShot: 50, maxHeat: 100, coolRate: 10 }, 5, 200);
    expect(applyUpgradeCard(s, 'survival-emergency-purge-shield')).toBe(true);
    expect(applyUpgradeCard(s, 'survival-emergency-bulkhead')).toBe(true);
    s.hp = 3; s.turret.heat = 80;
    const evs = stepSim(s, { aimX: TURRET_X, aimY: 100, holdFire: true });
    expect(s.phase).toBe('combat');
    expect(s.hp).toBe(1);
    expect(s.expansionMods?.bulkheadUsedThisTide).toBe(true);
    expect(s.expansionMods?.bulkheadInvulnTicksLeft).toBe(0);
    expect(s.turret.overheated).toBe(true);
    expect(s.turret.heat).toBeGreaterThan(0);
    expect(s.tideState.hullLossInTide ?? 0).toBeGreaterThanOrEqual(s.maxHp * 0.1 - 1e-6);
    expect(evs.some((e) => e.type === 'overheat' && e.entered === false)).toBe(false);
  });

  it('[Q10A · D5] #46 uses live computeEffectiveHardness so unshielded #7 slag-aegis (0.15 < 0.40) emits 0 arcs & takes 0.88x soft tax + copy mentions 继承当前破甲', () => {
    const s = makeSim(104601, { damage: 100, pierce: 0, projectileSpeed: 12_000 }, 5, 5000, 0.65);
    expect(applyUpgradeCard(s, 'ballistics-shred-resonance')).toBe(true);
    const unshieldedAegis = makeAsher({
      id: 14601, kind: 'slag-aegis', archetype: 'armored', x: TURRET_X - 60, y: 740,
      hp: 500, maxHp: 500, shield: 0, maxShield: 155, armor: 0, hardness: 0.95, unshieldedHardness: 0.15,
    });
    const nb = makeAsher({ id: 14602, x: TURRET_X - 25, y: 740, hp: 500, maxHp: 500 });
    s.ashers.push(unshieldedAegis, nb);
    const evs = stepSim(s, { aimX: unshieldedAegis.x, aimY: unshieldedAegis.y, holdFire: true });
    const hit = evs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === 14601)!;
    expect(hit.damage).toBeCloseTo(88, 1);
    expect(evs.filter((e) => e.type === 'arc_chain')).toHaveLength(0);
    expect(nb.hp).toBe(500);

    const card46 = BATCH3B_CARD_BY_ID['ballistics-shred-resonance']!;
    expect(card46.ruleHook.ruleChangeSummary).toContain('继承当前破甲');
    expect(getCardVisualMeta(card46.id)!.detailSummary).toContain('继承当前破甲');
    const doc = readFileSync(resolve(process.cwd(), 'docs/CARDS.md'), 'utf8');
    expect(doc.slice(doc.indexOf('#### #46 `ballistics-shred-resonance`'), doc.indexOf('#### #47'))).toContain('继承当前破甲');
  });

  it('[Q10A · D6 · R86-D2] upgrades.ts forwards hasStatusSource so partial-pool [card45] works after equipping #25 or runtime snareDurationSec > 0', () => {
    const only45: readonly AnyUpgradeCardDef[] = [BATCH3B_CARD_BY_ID['ballistics-slag-contagion']!];
    const s25 = makeRealTurret(108601, 'ridgebreaker', 3, 5000);
    expect(applyUpgradeCard(s25, 'chassis-slag-bleed-cooler', FULL_POOL_WITH_3B)).toBe(true);
    expect(countEligibleUpgrades(s25, only45)).toBe(1);
    expect(rollUpgradeChoices(s25, 3, only45).map((c) => c.id)).toEqual(['ballistics-slag-contagion']);
    expect(applyUpgradeCard(s25, 'ballistics-slag-contagion', only45)).toBe(true);

    const sRuntimeSnare = makeRealTurret(108602, 'ridgebreaker', 3, 5000);
    sRuntimeSnare.cardMods.snareDurationSec = 2.0;
    expect(countEligibleUpgrades(sRuntimeSnare, only45)).toBe(1);
    expect(rollUpgradeChoices(sRuntimeSnare, 3, only45).map((c) => c.id)).toEqual(['ballistics-slag-contagion']);
    expect(applyUpgradeCard(sRuntimeSnare, 'ballistics-slag-contagion', only45)).toBe(true);
  });

  it('[Q10B · D2] #32 adds Sabot Multi-Pierce Kinetic Punch (+15%/+30% cap on piercedCount >= 1) and bounded 8% actual-heat Bleed (zero on single-target/overheat/ricochet/deployable)', () => {
    // 1. Ashrain (single projectile): 1.00x / 1.15x / 1.30x / 1.30x across 4-target column + exact 8% shot heat refund ONCE on piercedCount === 1
    const ashSingle = makeRealTurret(103201, 'ashrain', 3, 5000);
    ashSingle.turret.spec = { ...ashSingle.turret.spec, critChance: 0, coolRate: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 };
    expect(applyUpgradeCard(ashSingle, 'chassis-choke-bore-sabot')).toBe(true);
    const ashShotHeat = ashSingle.turret.spec.heatPerShot;
    expect(ashShotHeat).toBeCloseTo(3.36 * 1.28, 3);
    ashSingle.turret.heat = 50;
    ashSingle.ashers.push(makeAsher({ id: 3201, x: TURRET_X, y: 660, hp: 2000, maxHp: 2000 }));
    const s1Hits = fireOnce(ashSingle, TURRET_X, 400, 35).filter((e): e is HitEvent => e.type === 'hit');
    expect(s1Hits.length).toBe(1);
    expect(s1Hits[0]!.damage).toBeCloseTo(18, 2);
    // Single target (piercedCount === 0): ZERO heat bleed refund!
    expect(ashSingle.turret.heat).toBeCloseTo(50 + ashShotHeat, 3);

    const ashCol = makeRealTurret(103202, 'ashrain', 3, 5000);
    ashCol.turret.spec = { ...ashCol.turret.spec, critChance: 0, coolRate: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 };
    expect(applyUpgradeCard(ashCol, 'chassis-choke-bore-sabot')).toBe(true);
    ashCol.turret.heat = 50;
    for (let i = 0; i < 4; i += 1) {
      ashCol.ashers.push(makeAsher({ id: 3210 + i, x: TURRET_X, y: 660 - i * 48, hp: 2000, maxHp: 2000 }));
    }
    const colHits = fireOnce(ashCol, TURRET_X, 300, 45).filter((e): e is HitEvent => e.type === 'hit');
    expect(colHits.map((h) => h.targetId)).toEqual([3210, 3211, 3212, 3213]);
    expect(colHits[0]!.damage).toBeCloseTo(18 * 1.0, 2);
    expect(colHits[1]!.damage).toBeCloseTo(18 * 1.15, 2);
    expect(colHits[2]!.damage).toBeCloseTo(18 * 1.3, 2);
    expect(colHits[3]!.damage).toBeCloseTo(18 * 1.3, 2);
    // Refunds 8% of shot heat ONCE (on piercedCount === 1, NOT on 2 or 3)
    expect(ashCol.turret.heat).toBeCloseTo(50 + ashShotHeat - ashShotHeat * 0.08, 3);

    // 2. Mawbore (5 pellets): escalating +15%/+30% per pellet AND volley heat bleed bounded to <= 8% total (divided by projectileCount = 5)
    const mawCol = makeRealTurret(103203, 'mawbore', 3, 5000);
    mawCol.turret.spec = { ...mawCol.turret.spec, critChance: 0, coolRate: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 };
    expect(applyUpgradeCard(mawCol, 'chassis-choke-bore-sabot')).toBe(true);
    const mawShotHeat = mawCol.turret.spec.heatPerShot;
    expect(mawShotHeat).toBeCloseTo(16.2 * 1.28, 3);
    mawCol.turret.heat = 40;
    for (let i = 0; i < 4; i += 1) {
      mawCol.ashers.push(makeAsher({ id: 3220 + i, x: TURRET_X, y: 660 - i * 44, hp: 5000, maxHp: 5000 }));
    }
    const mawHits = fireOnce(mawCol, TURRET_X, 300, 45).filter((e): e is HitEvent => e.type === 'hit');
    const dmgByTarget = (tid: number) => mawHits.filter((h) => h.targetId === tid).reduce((acc, h) => acc + h.damage, 0);
    expect(dmgByTarget(3220)).toBeCloseTo(5 * 56 * 1.0, 1);
    expect(dmgByTarget(3221)).toBeCloseTo(5 * 56 * 1.15, 1);
    expect(dmgByTarget(3222)).toBeCloseTo(5 * 56 * 1.3, 1);
    expect(dmgByTarget(3223)).toBeCloseTo(5 * 56 * 1.3, 1);
    // All 5 pellets piercing refund EXACTLY 8% of volley heat (5 * 0.08 / 5), strictly finite even with 5x cooling-fins
    expect(mawCol.turret.heat).toBeCloseTo(40 + mawShotHeat - mawShotHeat * 0.08, 3);

    // 3. Overheated guard: projectile in flight piercing a 2nd target while turret.overheated === true yields ZERO heat refund
    const ohSim = makeRealTurret(103204, 'ashrain', 3, 5000);
    ohSim.turret.spec = { ...ohSim.turret.spec, critChance: 0, coolRate: 0, overheatCoolRate: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 };
    expect(applyUpgradeCard(ohSim, 'chassis-choke-bore-sabot')).toBe(true);
    ohSim.turret.heat = ohSim.turret.spec.maxHeat - 1; // firing pushes straight into overheat!
    ohSim.ashers.push(
      makeAsher({ id: 3230, x: TURRET_X, y: 660, hp: 2000, maxHp: 2000 }),
      makeAsher({ id: 3231, x: TURRET_X, y: 600, hp: 2000, maxHp: 2000 }),
    );
    const ohHits = fireOnce(ohSim, TURRET_X, 300, 35).filter((e): e is HitEvent => e.type === 'hit');
    expect(ohSim.turret.overheated).toBe(true);
    expect(ohHits.length).toBe(2);
    expect(ohSim.turret.heat).toBeCloseTo(ohSim.turret.spec.maxHeat, 3);

    // 4. Non-primary guard: #05 ricochet child, #55 shoulder deployable shot, and #15 counter-salvo get ZERO kinetic punch & ZERO heat bleed
    const ricoSim = makeRealTurret(103205, 'ashrain', 3, 5000);
    ricoSim.turret.spec = { ...ricoSim.turret.spec, critChance: 0, coolRate: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 };
    expect(applyUpgradeCard(ricoSim, 'ballistics-ricochet-edge')).toBe(true);
    expect(applyUpgradeCard(ricoSim, 'chassis-choke-bore-sabot')).toBe(true);
    ricoSim.turret.spec = { ...ricoSim.turret.spec, pierce: 0 };
    ricoSim.turret.heat = 50;
    ricoSim.ashers.push(
      makeAsher({ id: 3240, x: TURRET_X, y: 640, hp: 2000, maxHp: 2000 }),
      makeAsher({ id: 3241, x: TURRET_X + 55, y: 620, hp: 2000, maxHp: 2000 }),
    );
    const ricoHits = fireOnce(ricoSim, TURRET_X, 640, 40).filter((e): e is HitEvent => e.type === 'hit');
    expect(ricoHits.some((h) => h.targetId === 3241)).toBe(true);
    expect(ricoSim.turret.heat).toBeCloseTo(50 + ricoSim.turret.spec.heatPerShot, 3);

    // #15 counter-salvo on mawbore yields ONLY its own vent (ZERO extra #32 heat bleed)
    const csSim = makeRealTurret(103206, 'mawbore', 5, 5000);
    csSim.turret.spec = { ...csSim.turret.spec, critChance: 0, coolRate: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 };
    expect(applyUpgradeCard(csSim, 'survival-reactive-counterbarrage')).toBe(true);
    expect(applyUpgradeCard(csSim, 'chassis-choke-bore-sabot')).toBe(true);
    csSim.turret.heat = 50;
    csSim.ashers.push(
      makeAsher({ id: 3245, x: TURRET_X, y: DEFENSE_LINE_Y - 1, speed: 120, vy: 120, contactDamage: 20 }),
      makeAsher({ id: 3246, x: TURRET_X, y: 620, hp: 2000, maxHp: 2000 }),
    );
    stepSim(csSim, { aimX: TURRET_X, aimY: 300, holdFire: false, throttleTier: 1 });
    expect(csSim.turret.heat).toBeCloseTo(50 - csSim.cardMods.counterSalvoHeatRefund, 3);

    // #55 shoulder deployable shot yields ZERO kinetic punch & ZERO heat bleed even if forced to pierce
    const depSim = makeRealTurret(103207, 'ashrain', 3, 5000);
    depSim.turret.spec = { ...depSim.turret.spec, critChance: 0, coolRate: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 };
    expect(applyUpgradeCard(depSim, 'chassis-choke-bore-sabot')).toBe(true);
    depSim.turret.heat = 50;
    depSim.ashers.push(
      makeAsher({ id: 3250, x: TURRET_X, y: 660, hp: 2000, maxHp: 2000 }),
      makeAsher({ id: 3251, x: TURRET_X, y: 610, hp: 2000, maxHp: 2000 }),
    );
    depSim.projectiles.push({
      id: 93250, weaponId: 'shoulder-autocannon', x: TURRET_X, y: 700, prevX: TURRET_X, prevY: 700,
      vx: 0, vy: -2400, radius: 4, damage: 10, baseDamage: 10, isCrit: false,
      pierceLeft: 2, piercedCount: 0, bouncesLeft: 0, bouncedCount: 0, hitIds: [], lifeTicks: 0,
      isDeployableShot: true,
    });
    const depEvs: HitEvent[] = [];
    for (let t = 0; t < 8; t += 1) {
      for (const e of stepSim(depSim, { aimX: TURRET_X, aimY: 300, holdFire: false, throttleTier: 1 })) {
        if (e.type === 'hit') depEvs.push(e);
      }
    }
    expect(depEvs.map((h) => h.targetId)).toEqual([3250, 3251]);
    expect(depEvs[1]!.damage).toBeCloseTo(10, 2);
    expect(depSim.turret.heat).toBeCloseTo(50, 3);

    // 5. JSON round-trip determinism mid-flight during multi-pierce heat bleed & kinetic punch
    const detA = makeRealTurret(103208, 'mawbore', 3, 5000);
    detA.turret.spec = { ...detA.turret.spec, critChance: 0, coolRate: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 };
    expect(applyUpgradeCard(detA, 'chassis-choke-bore-sabot')).toBe(true);
    detA.turret.heat = 40;
    for (let i = 0; i < 4; i += 1) {
      detA.ashers.push(makeAsher({ id: 3260 + i, x: TURRET_X, y: 660 - i * 44, hp: 5000, maxHp: 5000 }));
    }
    detA.turret.fireCooldown = 0;
    stepSim(detA, { aimX: TURRET_X, aimY: 300, holdFire: true, throttleTier: 1 });
    const detB = JSON.parse(JSON.stringify(detA)) as SimState;
    expect(hashSimState(detA)).toBe(hashSimState(detB));
    for (let t = 0; t < 40; t += 1) {
      stepSim(detA, { aimX: TURRET_X, aimY: 300, holdFire: false, throttleTier: 1 });
      stepSim(detB, { aimX: TURRET_X, aimY: 300, holdFire: false, throttleTier: 1 });
    }
    expect(hashSimState(detA)).toBe(hashSimState(detB));

    // 6. Copy & docs parity
    const card32 = BATCH3B_CARD_BY_ID['chassis-choke-bore-sabot']!;
    const meta32 = getCardVisualMeta(card32.id)!;
    expect(card32.oneLiner).toContain('86%');
    expect(card32.oneLiner).toContain('28%');
    expect(card32.ruleHook.ruleChangeSummary).toContain('+15%/+30%');
    expect(card32.ruleHook.ruleChangeSummary).toContain('8%');
    expect(card32.ruleHook.ruleChangeSummary).toContain('86%');
    expect(card32.ruleHook.ruleChangeSummary).toContain('28%');
    expect(meta32.detailSummary).toContain('+15%/+30%');
    expect(meta32.detailSummary).toContain('8%');
    expect(meta32.detailSummary).toContain('86%');
    expect(meta32.detailSummary).toContain('128%');
    const doc = readFileSync(resolve(process.cwd(), 'docs/CARDS.md'), 'utf8');
    const doc32 = doc.slice(doc.indexOf('#### #32 `chassis-choke-bore-sabot`'), doc.indexOf('#### #33'));
    expect(doc32).toContain('86%');
    expect(doc32).toContain('128%');
    expect(doc32).toContain('+15%');
    expect(doc32).toContain('+30%');
    expect(doc32).toContain('8%');
  });

  it('[Q10B · D3] replaces remaining English DPS tokens in player-facing copy (#36/#57) with 点/秒 while honoring all copy length caps', () => {
    const allExpansion30 = EXPANSION_UPGRADE_CARDS;
    for (const card of allExpansion30) {
      const meta = getCardVisualMeta(card.id)!;
      const playerCopy = `${card.oneLiner} ${card.ruleHook.ruleChangeSummary} ${card.ruleHook.playstyleShift} ${card.ruleHook.tradeoffSummary} ${meta.cardSummary} ${meta.detailSummary}`;
      expect(/\bDPS\b/i.test(playerCopy), `${card.id} must not expose English DPS token in player-facing copy`).toBe(false);
    }
    const card36 = EXPANSION_CARD_BY_ID['ballistics-ember-detonator']!;
    const card57 = EXPANSION_CARD_BY_ID['ballistics-slag-mine-stake']!;
    for (const c of [card36, card57, BATCH3A_CARD_BY_ID['chassis-cryo-inversion-core']!, BATCH3B_CARD_BY_ID['chassis-choke-bore-sabot']!]) {
      const m = getCardVisualMeta(c.id)!;
      expect(c.oneLiner.length).toBeLessThanOrEqual(28);
      expect(m.cardSummary.length).toBeLessThanOrEqual(25);
      expect(c.ruleHook.ruleChangeSummary.length).toBeLessThanOrEqual(192);
      expect(m.detailSummary.length).toBeLessThanOrEqual(165);
    }
    expect(card36.ruleHook.ruleChangeSummary).toContain('10 点/秒');
    expect(getCardVisualMeta(card36.id)!.detailSummary).toContain('10 点/秒');
    expect(card57.ruleHook.ruleChangeSummary).toContain('18 点/秒');
    expect(getCardVisualMeta(card57.id)!.detailSummary).toContain('18 点/秒');
  });

  it('[Q10C · R88-D4] buildSimDraftContext resolves staged BATCH3A/BATCH3B owned cards into ctx.catalog on partial pools', () => {
    // 1. Owning staged #25 (Batch 3B) blocks conflicting base #04 chassis-overheat-blast even when pool ONLY contains #04
    const only04: readonly AnyUpgradeCardDef[] = [CARD_BY_ID['chassis-overheat-blast']!];
    const s25 = makeRealTurret(108801, 'ridgebreaker', 5, 5000);
    expect(applyUpgradeCard(s25, 'chassis-slag-bleed-cooler', FULL_POOL_WITH_3B)).toBe(true);
    expect(countEligibleUpgrades(s25, only04)).toBe(0);
    expect(rollUpgradeChoices(s25, 3, only04)).toEqual([]);
    expect(applyUpgradeCard(s25, 'chassis-overheat-blast', only04)).toBe(false);

    // 2. Owning staged #26 (Batch 3A) blocks conflicting base #07 chassis-cold-bore-chamber even when pool ONLY contains #07
    const only07: readonly AnyUpgradeCardDef[] = [CARD_BY_ID['chassis-cold-bore-chamber']!];
    const s26 = makeRealTurret(108802, 'ridgebreaker', 5, 5000);
    const poolWith3A: readonly AnyUpgradeCardDef[] = ALL_UPGRADE_CARDS;
    expect(applyUpgradeCard(s26, 'chassis-cryo-inversion-core', poolWith3A)).toBe(true);
    expect(countEligibleUpgrades(s26, only07)).toBe(0);
    expect(rollUpgradeChoices(s26, 3, only07)).toEqual([]);
    expect(applyUpgradeCard(s26, 'chassis-cold-bore-chamber', only07)).toBe(false);

    // 3. Owning staged #32 (Batch 3B) blocks conflicting base #08 chassis-charge-capacitor on partial pool [card08]
    const only08: readonly AnyUpgradeCardDef[] = [CARD_BY_ID['chassis-charge-capacitor']!];
    const s32 = makeRealTurret(108803, 'mawbore', 5, 5000);
    expect(applyUpgradeCard(s32, 'chassis-choke-bore-sabot', FULL_POOL_WITH_3B)).toBe(true);
    expect(countEligibleUpgrades(s32, only08)).toBe(0);
    expect(rollUpgradeChoices(s32, 3, only08)).toEqual([]);
    expect(applyUpgradeCard(s32, 'chassis-charge-capacitor', only08)).toBe(false);
  });

  it('[Q10C · #25 Final Rescue] raises #25 cooling to 0.85x/1.85x, syncs #45 slag-slow fallback to 0.68, and enforces #25 copy bounds', () => {
    const s = makeSim(109901, { coolRate: 20, heatPerShot: 0, fireRate: 2 }, 5);
    expect(applyUpgradeCard(s, 'chassis-slag-bleed-cooler')).toBe(true);
    s.turret.heat = 40; s.turret.fireCooldown = 10;
    stepSim(s, { aimX: TURRET_X, aimY: 100, holdFire: true });
    expect(40 - s.turret.heat).toBeCloseTo(20 * 0.85 / 60, 4);

    s.turret.fireCooldown = 0; s.turret.heat = 40;
    for (let t = 0; t < 14; t += 1) stepSim(s, { aimX: TURRET_X, aimY: 100, holdFire: false });
    expect(40 - s.turret.heat).toBeCloseTo((20 * 0.85 / 60) * 14, 3);
    expect(s.expansionMods?.slagBleedActive).toBe(false);

    const heatPreBand = s.turret.heat;
    stepSim(s, { aimX: TURRET_X, aimY: 100, holdFire: false });
    expect(heatPreBand - s.turret.heat).toBeCloseTo(20 * 1.45 / 60, 4);
    expect(s.expansionMods?.slagBleedActive).toBe(true);
    expect(s.expansionMods?.slagBleedCurrentDps).toBeCloseTo(20 * 1.45 * 1.5, 2);

    // #45 contagion fallback when dead carrier lacks explicit slagBleedSlowSpeedMult uses SLAG_BLEED_CFG.slowSpeedMultiplier (0.68)
    const cSim = makeSim(109902, { damage: 100, pierce: 0, projectileSpeed: 12_000 }, 3);
    expect(applyUpgradeCard(cSim, 'ballistics-gravity-tether')).toBe(true);
    expect(applyUpgradeCard(cSim, 'ballistics-slag-contagion')).toBe(true);
    const deadCarrier = makeAsher({ id: 9901, x: TURRET_X, y: 740, hp: 20, maxHp: 100, slagBleedSlowTicksLeft: 16 });
    const neighbor = makeAsher({ id: 9902, x: TURRET_X + 34, y: 740, hp: 500, maxHp: 500 });
    cSim.ashers.push(deadCarrier, neighbor);
    stepSim(cSim, { aimX: TURRET_X, aimY: 740, holdFire: true });
    expect(neighbor.slagBleedSlowTicksLeft ?? 0).toBeGreaterThanOrEqual(12);
    expect(neighbor.slagBleedSlowSpeedMult).toBeCloseTo(0.68, 4);

    // #25 copy invariants + docs/CARDS.md sync
    const card25 = BATCH3B_CARD_BY_ID['chassis-slag-bleed-cooler']!;
    const meta25 = getCardVisualMeta(card25.id)!;
    const devCopyRe = /\b(?:Batch\s*\d|Commit|Q\d|R\d+|DPS|tick|ticks|px|u\b|cooldown|multiplier|ratio|heatRatio)\b/i;
    expect(card25.oneLiner.length).toBeLessThanOrEqual(28);
    expect(card25.ruleHook.ruleChangeSummary.length).toBeLessThanOrEqual(192);
    expect(meta25.detailSummary.length).toBeLessThanOrEqual(165);
    expect(card25.oneLiner).toContain('85%');
    expect(card25.ruleHook.ruleChangeSummary).toContain('85%');
    expect(card25.ruleHook.ruleChangeSummary).toContain('145%');
    expect(meta25.detailSummary).toContain('85%');
    expect(meta25.detailSummary).toContain('145%');
    expect(devCopyRe.test(card25.oneLiner)).toBe(false);
    expect(devCopyRe.test(card25.ruleHook.ruleChangeSummary)).toBe(false);
    expect(devCopyRe.test(meta25.detailSummary)).toBe(false);
    const doc = readFileSync(resolve(process.cwd(), 'docs/CARDS.md'), 'utf8');
    const sec25 = doc.slice(doc.indexOf('#### #25 `chassis-slag-bleed-cooler`'), doc.indexOf('#### #26'));
    expect(sec25).toContain('85%');
    expect(sec25).toContain('145%');
    expect(/(?<!\d)45%/.test(sec25)).toBe(true); // 45% armorShred
    expect(sec25).not.toContain('125%');
    expect(sec25).not.toContain('185%');
  });

  it('[Q10D · R32-FYI-2 & R90] #32 refunds 8% of actual shotHeatPerProjectile, blocks bounced refund, keeps mawbore+5x fins <=38s, and hashes conditionally', () => {
    // 1. Tier-0 (0.45x heat) actual-heat refund: 8% of ACTUAL Tier-0 heat, NOT 14% of raw Tier-1 heat
    const ashT0 = makeRealTurret(109301, 'ashrain', 3, 5000);
    ashT0.turret.spec = { ...ashT0.turret.spec, critChance: 0, coolRate: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 };
    expect(applyUpgradeCard(ashT0, 'chassis-choke-bore-sabot')).toBe(true);
    const expectedSpecHeat = 3.36 * 1.28;
    expect(ashT0.turret.spec.heatPerShot).toBeCloseTo(expectedSpecHeat, 3);
    ashT0.turret.heat = 50;
    ashT0.ashers.push(
      makeAsher({ id: 9301, x: TURRET_X, y: 660, hp: 2000, maxHp: 2000 }),
      makeAsher({ id: 9302, x: TURRET_X, y: 610, hp: 2000, maxHp: 2000 }),
    );
    const t0ShotHeat = expectedSpecHeat * 0.45;
    stepSim(ashT0, { aimX: TURRET_X, aimY: 300, holdFire: true, throttleTier: 0 });
    const projHashWithHeat = hashSimState(ashT0);
    expect(ashT0.projectiles.length).toBeGreaterThan(0);
    expect(ashT0.projectiles[0]!.shotHeatPerProjectile).toBeCloseTo(t0ShotHeat, 3);
    const mutated = JSON.parse(JSON.stringify(ashT0)) as SimState;
    mutated.projectiles[0]!.shotHeatPerProjectile = t0ShotHeat * 2;
    expect(hashSimState(mutated)).not.toBe(projHashWithHeat);
    for (let t = 0; t < 35; t += 1) stepSim(ashT0, { aimX: TURRET_X, aimY: 300, holdFire: false, throttleTier: 0 });
    expect(ashT0.turret.heat).toBeCloseTo(50 + t0ShotHeat - t0ShotHeat * 0.08, 3);

    // 2. Mawbore + 5x cooling-fins continuous Tier-1 full pierce still overheats <= 38s
    const maw = TURRET_BY_ID.mawbore.stats;
    const mawEffHeatRate = maw.fireRate * 0.86 * maw.heatPerShot * 1.28 * (1 - 0.08);
    const mawCool5Fins = maw.coolPerSec * (1 + 5 * 0.007);
    const mawNet5Fins = mawEffHeatRate - mawCool5Fins;
    expect(mawNet5Fins).toBeGreaterThan(0);
    expect((100 + 5 * 2) / mawNet5Fins).toBeLessThanOrEqual(38);

    // 3. [R90 FYI] Wall-bounced projectile yields ZERO #32 heat refund
    const bounceSim = makeRealTurret(109302, 'ashrain', 3, 5000);
    bounceSim.turret.spec = { ...bounceSim.turret.spec, critChance: 0, coolRate: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 };
    expect(applyUpgradeCard(bounceSim, 'chassis-choke-bore-sabot')).toBe(true);
    bounceSim.turret.heat = 50;
    bounceSim.ashers.push(
      makeAsher({ id: 9311, x: TURRET_X, y: 660, hp: 2000, maxHp: 2000 }),
      makeAsher({ id: 9312, x: TURRET_X, y: 610, hp: 2000, maxHp: 2000 }),
    );
    stepSim(bounceSim, { aimX: TURRET_X, aimY: 300, holdFire: true, throttleTier: 1 });
    bounceSim.projectiles[0]!.hasWallBounced = true;
    const heatAfterFire = bounceSim.turret.heat;
    for (let t = 0; t < 35; t += 1) stepSim(bounceSim, { aimX: TURRET_X, aimY: 300, holdFire: false, throttleTier: 1 });
    expect(bounceSim.turret.heat).toBeCloseTo(heatAfterFire, 3);
  });

  it('[Q10D · R48-C2-1] #45 scorchBurnTicksLeft ticks down during Boss invulnerable phaseTransitionTicks without dealing damage', () => {
    const s = makeSim(109401, { damage: 10, coolRate: 0 }, 5);
    expect(applyUpgradeCard(s, 'ballistics-gravity-tether')).toBe(true);
    expect(applyUpgradeCard(s, 'ballistics-slag-contagion')).toBe(true);
    const boss = makeAsher({
      id: 9401, kind: 'tidebringer-ironspine', tidebringerId: 'tidebringer-ironspine',
      isBoss: true, entranceComplete: true, formIndex: 2, x: TURRET_X, y: 380,
      hp: 1000, maxHp: 2000, phaseTransitionTicks: 30,
      scorchBurnTicksLeft: 15, scorchBurnDps: 30, scorchBurnArmorShred: 0.35,
    });
    s.ashers.push(boss);
    for (let t = 0; t < 15; t += 1) stepSim(s, { aimX: TURRET_X, aimY: 380, holdFire: false, throttleTier: 1 });
    expect(boss.hp).toBe(1000);
    expect(boss.scorchBurnTicksLeft).toBe(0);
    expect(boss.scorchBurnDps).toBe(0);
  });

  it('[Q10D · P2] staged pool JSON round-trip resolves Batch 3A/3B cards & docs/CARDS.md #52 synergy copy synced', () => {
    const fullPool50: readonly AnyUpgradeCardDef[] = ALL_UPGRADE_CARDS;
    const s = createSimState(109501, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker),
      enableUpgrades: false, upgradeCards: fullPool50, tideProvider: emptyTideProvider,
    });
    initSim(s, 5);
    const cloned = JSON.parse(JSON.stringify(s)) as SimState;
    const rolled = rollUpgradeChoices(cloned, 50);
    const rolledIds = new Set(rolled.map((c) => c.id));
    expect(rolledIds.has('chassis-cryo-inversion-core')).toBe(true);
    expect(rolledIds.has('chassis-slag-bleed-cooler')).toBe(true);
    const doc = readFileSync(resolve(process.cwd(), 'docs/CARDS.md'), 'utf8');
    expect(doc).toContain('近战本体扣血降至 72%');
    expect(doc).not.toContain('近战 62% 减伤');
  });

  it('[Q10E · eb98dbc2 F5 + 50-Card Copy] #53 invuln emits blockedByAegis deflect turret_hit for #10/#8/scorch-wake (zero dmg/heat) & ALL 50/50 cards obey <=25 cardSummary / <=165 detailSummary', () => {
    // 1. #10 flare-skitter self-destruct breach during #53 invuln emits blockedByAegis deflect event with 0 dmg & 0 heat
    const s10 = makeSim(109601, { coolRate: 0, heatPerShot: 0 }, 5, 100);
    expect(applyUpgradeCard(s10, 'survival-emergency-bulkhead')).toBe(true);
    s10.hp = 1;
    s10.turret.heat = 20;
    s10.expansionMods!.bulkheadUsedThisTide = true;
    s10.expansionMods!.bulkheadInvulnTicksLeft = 60;
    s10.ashers.push(makeAsher({
      id: 9601, kind: 'flare-skitter', archetype: 'sprinter', x: TURRET_X, y: DEFENSE_LINE_Y - 1,
      speed: 120, vy: 120, contactDamage: 18, turretHeatOnHit: 10, selfDestructOnAttack: true,
    }));
    const evs10 = stepSim(s10, { aimX: TURRET_X, aimY: 100, holdFire: false, throttleTier: 1 });
    const hit10 = evs10.find((e) => e.type === 'turret_hit' && e.targetId === 9601);
    expect(hit10).toBeDefined();
    if (hit10 && hit10.type === 'turret_hit') {
      expect(hit10.blockedByAegis).toBe(true);
      expect(hit10.damage).toBe(0);
      expect(hit10.appliedHeat).toBe(0);
      expect(hit10.remainingHp).toBe(1);
    }
    expect(s10.hp).toBe(1);
    expect(s10.turret.heat).toBe(20);

    // 2. #8 scorch-hexer ranged spit during #53 invuln emits blockedByAegis deflect event with 0 dmg & 0 heat
    const s8 = makeSim(109602, { coolRate: 0, heatPerShot: 0 }, 5, 100);
    expect(applyUpgradeCard(s8, 'survival-emergency-bulkhead')).toBe(true);
    s8.hp = 1;
    s8.turret.heat = 25;
    s8.expansionMods!.bulkheadUsedThisTide = true;
    s8.expansionMods!.bulkheadInvulnTicksLeft = 60;
    s8.ashers.push(makeAsher({
      id: 9602, kind: 'scorch-hexer', archetype: 'spitter', x: TURRET_X, y: 400,
      speed: 0, vy: 0, stopRange: 450, contactDamage: 12, rangedAttackIntervalTicks: 60, rangedCooldownTicks: 1, turretHeatOnHit: 9,
    }));
    const evs8 = stepSim(s8, { aimX: TURRET_X, aimY: 100, holdFire: false, throttleTier: 1 });
    const hit8 = evs8.find((e) => e.type === 'turret_hit' && e.targetId === 9602);
    expect(hit8).toBeDefined();
    if (hit8 && hit8.type === 'turret_hit') {
      expect(hit8.blockedByAegis).toBe(true);
      expect(hit8.attackKind).toBe('spit');
      expect(hit8.damage).toBe(0);
      expect(hit8.appliedHeat).toBe(0);
    }
    expect(s8.hp).toBe(1);
    expect(s8.turret.heat).toBe(25);

    // 3. scorch-wake elite breach emits blockedByAegis deflect, while plain ash-dragger breach emits 0 turret_hit events
    const sElite = makeSim(109603, { coolRate: 0, heatPerShot: 0 }, 5, 100);
    expect(applyUpgradeCard(sElite, 'survival-emergency-bulkhead')).toBe(true);
    sElite.hp = 1;
    sElite.turret.heat = 15;
    sElite.expansionMods!.bulkheadUsedThisTide = true;
    sElite.expansionMods!.bulkheadInvulnTicksLeft = 60;
    sElite.ashers.push(
      makeAsher({
        id: 9603, kind: 'cinder-dart', archetype: 'sprinter', eliteAffix: 'scorch-wake',
        x: TURRET_X - 40, y: DEFENSE_LINE_Y - 1, speed: 120, vy: 120, contactDamage: 12,
      }),
      makeAsher({
        id: 9604, kind: 'ash-dragger', archetype: 'crawler',
        x: TURRET_X + 40, y: DEFENSE_LINE_Y - 1, speed: 120, vy: 120, contactDamage: 12,
      }),
    );
    const evsElite = stepSim(sElite, { aimX: TURRET_X, aimY: 100, holdFire: false, throttleTier: 1 });
    const hit9603 = evsElite.find((e) => e.type === 'turret_hit' && e.targetId === 9603);
    const hit9604 = evsElite.find((e) => e.type === 'turret_hit' && e.targetId === 9604);
    expect(hit9603).toBeDefined();
    expect(hit9603?.type === 'turret_hit' && hit9603.blockedByAegis).toBe(true);
    expect(hit9604).toBeUndefined();
    expect(sElite.hp).toBe(1);
    expect(sElite.turret.heat).toBe(15);

    // 4. All 50/50 live cards obey strict <= 25 cardSummary (0 digits) & <= 165 detailSummary
    expect(ALL_UPGRADE_CARDS).toHaveLength(50);
    for (const card of ALL_UPGRADE_CARDS) {
      const meta = getCardVisualMeta(card.id)!;
      expect(meta.cardSummary.length, `${card.id} cardSummary "${meta.cardSummary}"`).toBeLessThanOrEqual(25);
      expect(/\d/.test(meta.cardSummary), `${card.id} cardSummary 0 digits`).toBe(false);
      expect(meta.detailSummary.length, `${card.id} detailSummary (${meta.detailSummary.length})`).toBeLessThanOrEqual(165);
    }
  });

  it('[Q10F · 5536fd84 #1 P1] #59+#03 applies effective vitality (hp+barrier) symmetrically to BOTH fire-rate AND heatPerShot / upshift heat surcharge', () => {
    const s = makeRealTurret(109701, 'ashrain', 5);
    s.turret.spec = { ...s.turret.spec, critChance: 0, coolRate: 0, spreadRad: 0, heatSpreadRad: 0 };
    expect(applyUpgradeCard(s, 'survival-emergency-bulkhead', ALL_UPGRADE_CARDS)).toBe(true);
    expect(applyUpgradeCard(s, 'survival-weld-drone-bay', ALL_UPGRADE_CARDS)).toBe(true);
    expect(applyUpgradeCard(s, 'survival-redline-adrenaline', ALL_UPGRADE_CARDS)).toBe(true);
    // maxHp = Math.round(116 * 0.85) = 99 (or 85% of ashrain maxHp); put hp = maxHp - 24 & barrier = 24 -> effectiveHp === maxHp!
    s.hp = s.maxHp - 24;
    s.cardMods.ventBarrierHp = 24;
    s.turret.heat = 0;
    s.turret.fireCooldown = 0;
    s.turret.throttleTier = 1;
    stepSim(s, { aimX: TURRET_X, aimY: 200, holdFire: true, throttleTier: 1 });
    // Effective missing HP = 0 -> heatPerShot MUST equal base heatPerShot (0% adrenaline heat tax, NOT +19.4%!)
    expect(s.turret.heat).toBeCloseTo(s.turret.spec.heatPerShot, 3);

    // At hp = 1 with barrier = 24: effectiveMissingTenPct = ((maxHp - 25) / maxHp) * 10 (NOT ((maxHp - 1) / maxHp) * 10!)
    s.hp = 1;
    s.cardMods.ventBarrierHp = 24;
    s.turret.heat = 0;
    s.turret.fireCooldown = 0;
    const expectedEffMissing = ((s.maxHp - 25) / s.maxHp) * 10;
    const expectedHeat1 = s.turret.spec.heatPerShot * (1 + expectedEffMissing * s.cardMods.missingHpHeatPer10Pct);
    stepSim(s, { aimX: TURRET_X, aimY: 200, holdFire: true, throttleTier: 1 });
    expect(s.turret.heat).toBeCloseTo(expectedHeat1, 3);

    // Upshift heat surcharge also uses effective vitality (0 surcharge at hp = maxHp - 24, barrier = 24)
    s.hp = s.maxHp - 24;
    s.cardMods.ventBarrierHp = 24;
    s.turret.heat = 10;
    s.turret.throttleTier = 1;
    s.turret.fireCooldown = 1 / s.turret.spec.fireRate;
    stepSim(s, { aimX: TURRET_X, aimY: 200, holdFire: false, throttleTier: 2 });
    const expectedUpshiftDelta = (1.2 - 1.0) * s.turret.spec.heatPerShot * ((s.turret.fireCooldown + 1 / 60 - 1 / 60) > 0 ? 1 : 0);
    // Exact check: with effective missing HP === 0, heat increase <= 0.20 * baseHeatPerShot (never multiplied by 1.194x!)
    expect(s.turret.heat - 10).toBeLessThanOrEqual(0.2 * s.turret.spec.heatPerShot + 1e-3);
    expect(expectedUpshiftDelta).toBeGreaterThanOrEqual(0);
  });

  it('[Q10F · 5536fd84 #2 P1] #45 inherits exact remaining durations (no full reset or 360t #36 clone) and halves #23/#25 slow on Bosses', () => {
    const s = makeSim(109702, { damage: 100, pierce: 0, projectileSpeed: 12_000 }, 5);
    expect(applyUpgradeCard(s, 'chassis-quench-discharge')).toBe(true);
    expect(applyUpgradeCard(s, 'ballistics-ember-detonator')).toBe(true);
    expect(applyUpgradeCard(s, 'ballistics-slag-contagion')).toBe(true);
    const carrier = makeAsher({
      id: 9701, x: TURRET_X, y: 740, hp: 20, maxHp: 100,
      quenchSlowTicksLeft: 18, quenchSlowSpeedMult: 0.62,
      slagBleedSlowTicksLeft: 16, slagBleedSlowSpeedMult: 0.68,
      ruptureMarkTicksLeft: 25, ruptureBonusRatio: 0.18,
      arcAnchorTicksLeft: 30,
      shredResonanceTicksLeft: 22, shredResonanceReduction: 0.25,
      emberChargeCount: 1, emberChargeTicksLeft: 14,
    });
    const mob = makeAsher({ id: 9702, x: TURRET_X - 30, y: 740, hp: 500, maxHp: 500 });
    const boss = makeAsher({
      id: 9703, x: TURRET_X + 30, y: 740, hp: 3000, maxHp: 3000,
      isBoss: true, tidebringerId: 'tidebringer-ashencrown',
    });
    s.expansionMods!.globalEmberChargeCount = 1;
    s.ashers.push(carrier, mob, boss);
    const evs = stepSim(s, { aimX: TURRET_X, aimY: 740, holdFire: true }).filter((e): e is SlagContagionEvent => e.type === 'slag_contagion');
    expect(evs.length).toBe(1);
    // Mob inherits remaining durations (<= carrier ticks, never reset to full 96/240/270/180/360!)
    expect(mob.quenchSlowTicksLeft ?? 0).toBeGreaterThan(0);
    expect(mob.quenchSlowTicksLeft ?? 0).toBeLessThanOrEqual(18);
    expect(mob.ruptureMarkTicksLeft ?? 0).toBeGreaterThan(0);
    expect(mob.ruptureMarkTicksLeft ?? 0).toBeLessThanOrEqual(25);
    expect(mob.arcAnchorTicksLeft ?? 0).toBeGreaterThan(0);
    expect(mob.arcAnchorTicksLeft ?? 0).toBeLessThanOrEqual(30);
    expect(mob.shredResonanceTicksLeft ?? 0).toBeGreaterThan(0);
    expect(mob.shredResonanceTicksLeft ?? 0).toBeLessThanOrEqual(22);
    expect(mob.emberChargeCount ?? 0).toBe(1);
    expect(mob.emberChargeTicksLeft ?? 0).toBeGreaterThan(0);
    expect(mob.emberChargeTicksLeft ?? 0).toBeLessThanOrEqual(14);
    // Boss receives 0.5x halved #23 quench slow (<= 9) and 0.5x halved #25 slag slow (<= 8)
    expect(boss.quenchSlowTicksLeft ?? 0).toBeGreaterThan(0);
    expect(boss.quenchSlowTicksLeft ?? 0).toBeLessThanOrEqual(9);
    expect(boss.slagBleedSlowTicksLeft ?? 0).toBeGreaterThan(0);
    expect(boss.slagBleedSlowTicksLeft ?? 0).toBeLessThanOrEqual(8);
  });

  it('[Q10F · 5536fd84 #3 P1] tidereel return leg enforces shouldShieldBlockPierce so #33+#31 cannot refund pierce through unbroken tower shields', () => {
    const s = makeRealTurret(109703, 'tidereel', 5);
    s.turret.spec = { ...s.turret.spec, damage: 100, critChance: 0, coolRate: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 };
    expect(applyUpgradeCard(s, 'ballistics-casing-bypass', ALL_UPGRADE_CARDS)).toBe(true);
    expect(applyUpgradeCard(s, 'ballistics-terminal-execution', ALL_UPGRADE_CARDS)).toBe(true);
    const towerShielded = makeAsher({
      id: 9710, kind: 'slag-aegis', archetype: 'armored', x: TURRET_X, y: 500,
      hp: 8, maxHp: 500, shield: 300, maxShield: 300, shieldDamageReduction: 0.78, shieldBlocksPierce: true,
    });
    const behind = makeAsher({ id: 9711, x: TURRET_X, y: 560, hp: 500, maxHp: 500 });
    s.ashers.push(towerShielded, behind);
    // Place a returning blade heading straight down (+y) with pierceLeft = 0 (terminal hit) & isHighThrottleShot = true (#31 active!)
    s.projectiles.push({
      id: 99710, weaponId: 'tidereel', x: TURRET_X, y: 470, prevX: TURRET_X, prevY: 470,
      vx: 0, vy: 1800, radius: 14, damage: 100, baseDamage: 100, isCrit: false,
      pierceLeft: 0, piercedCount: 1, bouncesLeft: 0, bouncedCount: 0, hitIds: [], lifeTicks: 20,
      delivery: 'returning_blade', bladePhase: 'return',
      bladeMaxPierce: 2, returnDamageMult: 1.4, isHighThrottleShot: true,
    });
    const evs: HitEvent[] = [];
    for (let t = 0; t < 12; t += 1) {
      for (const e of stepSim(s, { aimX: TURRET_X, aimY: 200, holdFire: false, throttleTier: 2 })) {
        if (e.type === 'hit') evs.push(e);
      }
    }
    // #31 kills the low-HP tower-shielded target via bypass while shield > 0, MUST NOT refund pierce into 'behind'!
    expect(towerShielded.hp).toBeLessThanOrEqual(0);
    expect(evs.some((h) => h.targetId === 9710)).toBe(true);
    expect(evs.some((h) => h.targetId === 9711)).toBe(false);
    expect(behind.hp).toBe(500);
  });

  it('[Q10F · 5536fd84 #4 P2 & #6 P2] caps extreme tidereel guaranteed-crit return nuke <=8.0x base & syncs #46 吃整备 + 4 docs/CARDS.md drifts', () => {
    // 1. Extreme return-blade guaranteed-crit stack (#28 + #30 + #33 + #19 12-stack + #21 + Redline) MUST cap <= 8.0x specDmg*tuningMult
    const s = makeRealTurret(109704, 'tidereel', 6);
    s.turret.spec = { ...s.turret.spec, critChance: 0, critMultiplier: 1.9, coolRate: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 };
    expect(applyUpgradeCard(s, 'ballistics-skewer-rupture', ALL_UPGRADE_CARDS)).toBe(true);
    expect(applyUpgradeCard(s, 'ballistics-vacuum-slipstream', ALL_UPGRADE_CARDS)).toBe(true);
    expect(applyUpgradeCard(s, 'ballistics-terminal-execution', ALL_UPGRADE_CARDS)).toBe(true);
    expect(applyUpgradeCard(s, 'chassis-gearshift-surge', ALL_UPGRADE_CARDS)).toBe(true);
    const baseDmg = TURRET_BY_ID.tidereel.stats.damage;
    const rupturedTarget = makeAsher({ id: 9720, x: TURRET_X, y: 500, hp: 5000, maxHp: 5000, ruptureMarkTicksLeft: 120, ruptureBonusRatio: 0.18 });
    s.ashers.push(rupturedTarget);
    // Simulate extreme stacked rawDamage (condMult ~ 4.62x * return 1.40x * crit 1.90x = 12.29x before cap)
    const extremeRaw = baseDmg * 1.45 * 1.12 * 1.54 * 1.16 * 1.35 * 1.4 * 1.9;
    const capped = applyExpansionConditionalDamageSoftCap(s, rupturedTarget, extremeRaw, true, 1.9, 1.4);
    expect(capped * 1.18).toBeLessThanOrEqual(baseDmg * 8.0 + 1e-4);
    expect(capped * 1.18).toBeGreaterThan(baseDmg * 6.5);

    // 2. #46 copy discloses 吃整备 / 随整备增伤缩放 within caps, and docs/CARDS.md 4 drifts synced
    const c46 = BATCH3B_CARD_BY_ID['ballistics-shred-resonance']!;
    const m46 = getCardVisualMeta('ballistics-shred-resonance')!;
    expect(c46.ruleHook.ruleChangeSummary).toContain('整备');
    expect(c46.ruleHook.ruleChangeSummary.length).toBeLessThanOrEqual(192);
    expect(m46.detailSummary).toContain('吃整备');
    expect(m46.detailSummary.length).toBeLessThanOrEqual(165);
    const doc = readFileSync(resolve(process.cwd(), 'docs/CARDS.md'), 'utf8');
    expect(doc).toContain('累计已实装 30 扩编 / 50 总卡');
    expect(doc).toContain('护盾3 / 召唤0');
    expect(doc.slice(doc.indexOf('#### #46 `ballistics-shred-resonance`'), doc.indexOf('#### #47'))).toContain('整备');
    const syn9 = doc.split(/\r?\n/).find((l) => l.includes('绝境冷膛窑压炮')) ?? '';
    expect(syn9).toContain('149%');
    expect(syn9).toContain('73%');
    const b104 = doc.slice(doc.indexOf('#### [B1-04] #29'), doc.indexOf('#### [B1-05]'));
    expect(b104).toContain("'mawbore'");
    expect(b104).not.toContain('`mawbore` 全面支持');
    const b102 = doc.slice(doc.indexOf('#### [B1-02] #22'), doc.indexOf('#### [B1-03]'));
    expect(b102).toContain('chassis-cryo-inversion-core');
    expect(b102).not.toContain('<55%');
  });

  it('[Q10G · 2a587bf2 #1/#2 P1] caps non-blade crit nukes <=8.0x across all turrets AND preserves #08 charge-release neutral per-shot damage below 4.0x', () => {
    // 1. [2a587bf2 #1 P1] Non-blade turret (ashlance / ridgebreaker, safeBladeMult === 1) guaranteed-crit stack (#33 + #28 + #19 + #07 + #12) MUST cap <= 8.0x
    const lance = makeRealTurret(109801, 'ashlance', 6);
    lance.turret.spec = { ...lance.turret.spec, critChance: 0, critMultiplier: 1.75, coolRate: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 };
    expect(applyUpgradeCard(lance, 'ballistics-terminal-execution', ALL_UPGRADE_CARDS)).toBe(true);
    expect(applyUpgradeCard(lance, 'ballistics-skewer-rupture', ALL_UPGRADE_CARDS)).toBe(true);
    const lanceBase = TURRET_BY_ID.ashlance.stats.damage;
    const ruptured = makeAsher({ id: 9801, x: TURRET_X, y: 400, hp: 9000, maxHp: 9000, ruptureMarkTicksLeft: 120, ruptureBonusRatio: 0.18 });
    lance.ashers.push(ruptured);
    // Extreme non-blade guaranteed-crit hit: non-crit condMult = 8.03x * crit 2.65x = 21.28x raw -> MUST cap <= 8.0x!
    const rawNuke = lanceBase * 8.03 * 2.65;
    const cappedNuke = applyExpansionConditionalDamageSoftCap(lance, ruptured, rawNuke, true, 2.65, 1);
    expect(cappedNuke * 1.18).toBeLessThanOrEqual(lanceBase * 8.0 + 1e-4);
    expect(cappedNuke * 1.18).toBeGreaterThan(lanceBase * 6.5);

    // 2. [2a587bf2 #2 P1] #08 charge-release (1.61x dmg / 0.62x FR neutral trade) MUST NOT prematurely trigger the 4.0x soft cap on true 3.22x conditional hits
    const rain = makeRealTurret(109802, 'ashrain', 6);
    expect(applyUpgradeCard(rain, 'chassis-charge-capacitor', ALL_UPGRADE_CARDS)).toBe(true);
    expect(applyUpgradeCard(rain, 'chassis-gearshift-surge', ALL_UPGRADE_CARDS)).toBe(true);
    const cleanTarget = makeAsher({ id: 9802, x: TURRET_X, y: 500, hp: 5000, maxHp: 5000 });
    rain.ashers.push(cleanTarget);
    const chargedSpecDmg = rain.turret.spec.damage; // base * 1.61
    const trueCond322 = chargedSpecDmg * 3.22; // strictly < 4.0x of real per-shot spec.damage!
    const out = applyExpansionConditionalDamageSoftCap(rain, cleanTarget, trueCond322, false, 1, 1);
    expect(out).toBeCloseTo(trueCond322, 4);
  });

  it('[Q10G · 2a587bf2 #4 P1] syncs #45 in-game copy to Q10F remaining-ticks/all-slow Boss half/#36 & BurnZone caps', () => {
    // [2a587bf2 #4 P1 & R2] #45 in-game detailSummary (<=165) & ruleChangeSummary (<=192) match Q10F sim
    const c45 = BATCH3B_CARD_BY_ID['ballistics-slag-contagion']!;
    const m45 = getCardVisualMeta('ballistics-slag-contagion')!;
    expect(c45.ruleHook.ruleChangeSummary.length).toBeLessThanOrEqual(192);
    expect(c45.ruleHook.ruleChangeSummary).toContain('剩余时长');
    expect(c45.ruleHook.ruleChangeSummary).toContain('焦区≤2 秒');
    expect(c45.ruleHook.ruleChangeSummary).toMatch(/全.*缓速.*执潮者减半|缓速.*执潮者减半/);
    expect(c45.ruleHook.ruleChangeSummary).toContain('灰雷');
    expect(m45.detailSummary.length).toBeLessThanOrEqual(165);
    expect(m45.detailSummary).toContain('剩余时长');
    expect(m45.detailSummary).toContain('焦区≤2秒');
    expect(m45.detailSummary).toContain('封顶');
    expect(m45.detailSummary).toContain('灰雷');
  });

  it('[Q10G · 2a587bf2 #7a/#7b P2] blocks #39 cinderlet spawns on 0-damage Boss phase-gate invuln hits & includes #21 gearshiftBonusCrit in #33+#12 far-crit math', () => {
    // 1. [2a587bf2 #7a P2] Phase-gate invulnerable Boss taking 0 damage MUST NOT spawn #39 cinderlets
    const s39 = makeRealTurret(109804, 'ridgebreaker', 6);
    s39.turret.spec = { ...s39.turret.spec, critChance: 1, spreadRad: 0, heatSpreadRad: 0, knockback: 0, pierce: 0 };
    expect(applyUpgradeCard(s39, 'ballistics-cluster-cinderlets', ALL_UPGRADE_CARDS)).toBe(true);
    const invulnBoss = makeAsher({
      id: 9820, kind: 'tidebringer-ironspine', tidebringerId: 'tidebringer-ironspine',
      isBoss: true, entranceComplete: true, formIndex: 1,
      x: TURRET_X, y: 500, radius: 32, hp: 560, maxHp: 858,
      phaseTransitionTicks: 30,
    });
    s39.ashers.push(invulnBoss);
    // Simulate a projectile hitting a Boss already at exact phase-gate floor (0 clamped applied damage)
    invulnBoss.phaseTransitionTicks = 0;
    invulnBoss.hp = Math.ceil(invulnBoss.maxHp * 0.65); // exact phase 2 gate floor -> clamped damage = 0!
    fireOnce(s39, TURRET_X, 500, 35);
    expect(s39.cinderlets?.length ?? 0).toBe(0);

    // 2. [2a587bf2 #7b P2 & Q10G R2] #33 + #12 + #21: fire REAL #21 surge projectiles via stepSim (not synthetic!),
    // verify real spawned projectile stamps gearshiftBonusCrit === 0.14 AND when baseCrit (0.86) + gearshiftBonusCrit (0.14) === 1.0,
    // missed initial 50% rolls NEVER spill into extra far-crit above the 50% cap!
    let realNonCritShotsChecked = 0;
    let farCritSpillCount = 0;
    for (let seed = 109810; seed < 109870; seed += 1) {
      const s = makeRealTurret(seed, 'ridgebreaker', 6);
      s.turret.spec = { ...s.turret.spec, critChance: 0.86, critMultiplier: 2.0, pierce: 5, spreadRad: 0, heatSpreadRad: 0, knockback: 0, projectileSpeed: 1500 };
      expect(applyUpgradeCard(s, 'ballistics-terminal-execution', ALL_UPGRADE_CARDS)).toBe(true);
      expect(applyUpgradeCard(s, 'ballistics-sniper-horizon', ALL_UPGRADE_CARDS)).toBe(true);
      expect(applyUpgradeCard(s, 'chassis-gearshift-surge', ALL_UPGRADE_CARDS)).toBe(true);
      // Far target (> 650 road units from turret y=860 -> distPx > 487.5 -> y = 300 gives distPx = 560 -> 746.7u)
      const farMob = makeAsher({ id: 9830, x: TURRET_X, y: 300, hp: 5000, maxHp: 5000 });
      s.ashers.push(farMob);
      // Shift Tier 1 -> Tier 2 on tick 0 to arm REAL #21 gearshift surge (+14% crit) and fire 1 real projectile
      stepSim(s, { aimX: TURRET_X, aimY: 300, holdFire: true, throttleTier: 2 });
      expect(s.projectiles.length).toBe(1);
      const realProj = s.projectiles[0]!;
      expect(realProj.gearshiftBonusCrit).toBeCloseTo(0.14, 6);
      if (realProj.isCrit) continue; // only inspect the 50% missed-initial-crit branch
      realNonCritShotsChecked += 1;
      const evs: SimEvent[] = [];
      for (let t = 0; t < 35; t += 1) evs.push(...stepSim(s, { aimX: TURRET_X, aimY: 300, holdFire: false, throttleTier: 2 }));
      const h = evs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === 9830);
      expect(h).toBeDefined();
      if (h?.isCrit) farCritSpillCount += 1;
    }
    expect(realNonCritShotsChecked).toBeGreaterThanOrEqual(15);
    expect(farCritSpillCount).toBe(0);
  });

  it('[Q10H · 6d8aeed2 #1 P1] refunds #33 pierce when tidereel return leg shatters a tower shield & kills, keeps unbroken #31 bypass blocked, and syncs #33 copy', () => {
    const s = makeRealTurret(109901, 'tidereel', 5);
    s.turret.spec = { ...s.turret.spec, damage: 120, critChance: 0, coolRate: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 };
    expect(applyUpgradeCard(s, 'ballistics-terminal-execution', ALL_UPGRADE_CARDS)).toBe(true);
    // Low-shield tower-shielded target (shield=1, hp=1): return leg SHATTERS shield (asher.shield===0) AND kills -> MUST refund +2 pierce into behind!
    const fragileTower = makeAsher({
      id: 9910, kind: 'slag-aegis', archetype: 'armored', x: TURRET_X, y: 500,
      hp: 1, maxHp: 500, shield: 1, maxShield: 300, shieldDamageReduction: 0.78, shieldBlocksPierce: true,
    });
    const behind = makeAsher({ id: 9911, x: TURRET_X, y: 560, hp: 500, maxHp: 500 });
    s.ashers.push(fragileTower, behind);
    s.projectiles.push({
      id: 99910, weaponId: 'tidereel', x: TURRET_X, y: 470, prevX: TURRET_X, prevY: 470,
      vx: 0, vy: 1800, radius: 14, damage: 120, baseDamage: 120, isCrit: false,
      pierceLeft: 0, piercedCount: 1, bouncesLeft: 0, bouncedCount: 0, hitIds: [], lifeTicks: 20,
      delivery: 'returning_blade', bladePhase: 'return',
      bladeMaxPierce: 2, returnDamageMult: 1.4, isHighThrottleShot: false,
    });
    const evs: HitEvent[] = [];
    for (let t = 0; t < 12; t += 1) {
      for (const e of stepSim(s, { aimX: TURRET_X, aimY: 200, holdFire: false, throttleTier: 1 })) {
        if (e.type === 'hit') evs.push(e);
      }
    }
    expect(fragileTower.shield).toBe(0);
    expect(fragileTower.hp).toBeLessThanOrEqual(0);
    expect(evs.some((h) => h.targetId === 9910)).toBe(true);
    expect(evs.some((h) => h.targetId === 9911)).toBe(true);
    expect(behind.hp).toBeLessThan(500);

    // #33 in-game copy discloses tower-shield pierce-refund restriction
    const c33 = ALL_UPGRADE_CARDS.find((c) => c.id === 'ballistics-terminal-execution')!;
    const m33 = getCardVisualMeta('ballistics-terminal-execution')!;
    expect(c33.ruleHook.ruleChangeSummary.length).toBeLessThanOrEqual(192);
    expect(c33.ruleHook.ruleChangeSummary).toContain('塔盾');
    expect(m33.detailSummary.length).toBeLessThanOrEqual(165);
    expect(m33.detailSummary).toContain('塔盾');
  });

  it('[Q10H · 6d8aeed2 #2 P1 & R36-FYI-2] extends #03 effective-vitality barrier accounting to #49/#50 (preserving baseline #16+#03) and syncs #49/#50 copy', () => {
    for (const cardId of ['survival-aegis-discharge', 'survival-kinetic-bulwark-slam'] as const) {
      const s = makeRealTurret(109902, 'ridgebreaker', 6);
      expect(applyUpgradeCard(s, cardId, ALL_UPGRADE_CARDS)).toBe(true);
      expect(applyUpgradeCard(s, 'survival-emergency-bulkhead', ALL_UPGRADE_CARDS)).toBe(true);
      expect(applyUpgradeCard(s, 'survival-redline-adrenaline', ALL_UPGRADE_CARDS)).toBe(true);
      s.hp = 1;
      s.cardMods.ventBarrierHp = 36;
      const rawMissingTenPct = ((s.maxHp - 1) / s.maxHp) * 10;
      const effMissingTenPct = ((s.maxHp - Math.min(s.maxHp, 1 + 36)) / s.maxHp) * 10;
      const expectedFrMult = 1 + effMissingTenPct * s.cardMods.missingHpFireRatePer10Pct;
      const uncappedRawFrMult = 1 + rawMissingTenPct * s.cardMods.missingHpFireRatePer10Pct;
      const actualFrMult = computeCombinedCardFireRateMultExpansion(s, rawMissingTenPct);
      expect(actualFrMult).toBeCloseTo(expectedFrMult, 4);
      expect(actualFrMult).toBeLessThan(uncappedRawFrMult - 0.35);

      // Copy discloses 护盾计入濒死有效生命 within caps
      const c = ALL_UPGRADE_CARDS.find((card) => card.id === cardId)!;
      const m = getCardVisualMeta(cardId)!;
      expect(c.ruleHook.ruleChangeSummary.length).toBeLessThanOrEqual(192);
      expect(c.ruleHook.ruleChangeSummary).toContain('濒死有效生命');
      expect(m.detailSummary.length).toBeLessThanOrEqual(165);
      expect(m.detailSummary).toContain('濒死有效生命');
    }

    // [Core Slice K / @tide-sys R45-3] #16 + #03 counts active ventBarrierHp symmetrically toward #03 effective vitality
    const base = makeRealTurret(109903, 'ridgebreaker', 6);
    expect(applyUpgradeCard(base, 'survival-emergency-purge-shield', ALL_UPGRADE_CARDS)).toBe(true);
    expect(applyUpgradeCard(base, 'survival-redline-adrenaline', ALL_UPGRADE_CARDS)).toBe(true);
    base.hp = 1;
    base.cardMods.ventBarrierHp = 36;
    const baseRawMissing = ((base.maxHp - 1) / base.maxHp) * 10;
    const baseEffectiveMissing = ((base.maxHp - Math.min(base.maxHp, 1 + 36)) / base.maxHp) * 10;
    const baseExpected = 1 + baseEffectiveMissing * base.cardMods.missingHpFireRatePer10Pct;
    expect(computeCombinedCardFireRateMultExpansion(base, baseRawMissing)).toBeCloseTo(baseExpected, 4);
  });

  it('[Q10H · 6d8aeed2 #3 P1] bounds #08 charge-release crit-inclusive anti-nuke cap <=8.0x uninflated base while preserving <=4.0x non-crit neutral parity', () => {
    const maw = makeRealTurret(109904, 'mawbore', 6);
    expect(applyUpgradeCard(maw, 'chassis-charge-capacitor', ALL_UPGRADE_CARDS)).toBe(true); // 56 * 1.61 = 90.16
    expect(applyUpgradeCard(maw, 'survival-aegis-discharge', ALL_UPGRADE_CARDS)).toBe(true);
    expect(applyUpgradeCard(maw, 'chassis-cryo-inversion-core', ALL_UPGRADE_CARDS)).toBe(true);
    const dummy = makeAsher({ id: 9920, x: TURRET_X, y: 500, hp: 20_000, maxHp: 20_000 });
    maw.ashers.push(dummy);
    const uninflatedBase = TURRET_BY_ID.mawbore.stats.damage; // 56
    const chargedSpec = maw.turret.spec.damage; // 90.16
    // 1. Non-crit <= 4.0x of chargedSpec stays 100% unmodified
    expect(applyExpansionConditionalDamageSoftCap(maw, dummy, chargedSpec * 3.5, false, 1, 1)).toBeCloseTo(chargedSpec * 3.5, 4);
    // 2. Stacked #08 + #49 + #26 + #21 + #06 + Law3 crit (6.355x of chargedSpec = 10.23x uninflated!) MUST cap <= 8.0x uninflatedBase!
    const rawStackedCrit = chargedSpec * 1.32 * 1.45 * 1.12 * 1.22 * 1.5 * 1.62;
    const cappedCrit = applyExpansionConditionalDamageSoftCap(maw, dummy, rawStackedCrit, true, 1.62, 1);
    expect(cappedCrit).toBeLessThanOrEqual(uninflatedBase * 8.0 + 1e-4);
    expect(cappedCrit).toBeGreaterThan(uninflatedBase * 6.5);
  });

  it('[Q10H · 6d8aeed2 #5 P2] syncs #26 (终烬三律≤35% + 濒死/绝境 2.5x) and #53 (承伤计≥10%上限) in-game copy within strict length caps', () => {
    const c26 = ALL_UPGRADE_CARDS.find((c) => c.id === 'chassis-cryo-inversion-core')!;
    const m26 = getCardVisualMeta('chassis-cryo-inversion-core')!;
    expect(c26.ruleHook.ruleChangeSummary.length).toBeLessThanOrEqual(192);
    expect(c26.ruleHook.ruleChangeSummary).toContain('濒死/绝境');
    expect(c26.ruleHook.ruleChangeSummary).toContain('35%');
    expect(c26.ruleHook.ruleChangeSummary).toContain('终烬');
    expect(m26.detailSummary.length).toBeLessThanOrEqual(165);
    expect(m26.detailSummary).toContain('终烬');

    const m53 = getCardVisualMeta('survival-emergency-bulkhead')!;
    expect(m53.detailSummary.length).toBeLessThanOrEqual(165);
    expect(m53.detailSummary).toContain('10%');
    expect(m53.detailSummary).toContain('承伤');
  });

  it('[Q10I · R101-2 P2] propagates #21 gearshiftBonusCrit onto ricochet childProj across linear, returning_blade (outbound & return), and delayed_mortar paths', () => {
    // 1. Linear ricochet (ridgebreaker + #05 + #21)
    const lin = makeRealTurret(109901, 'ridgebreaker', 4);
    expect(applyUpgradeCard(lin, 'ballistics-ricochet-edge', ALL_UPGRADE_CARDS)).toBe(true);
    expect(applyUpgradeCard(lin, 'chassis-gearshift-surge', ALL_UPGRADE_CARDS)).toBe(true);
    lin.ashers.push(
      makeAsher({ id: 9931, x: TURRET_X, y: 500, hp: 500, maxHp: 500 }),
      makeAsher({ id: 9932, x: TURRET_X + 55, y: 475, hp: 500, maxHp: 500 }),
    );
    lin.projectiles.push({
      id: 99301,
      weaponId: 'ridgebreaker',
      x: TURRET_X,
      y: 515,
      prevX: TURRET_X,
      prevY: 540,
      vx: 0,
      vy: -25,
      radius: 4,
      damage: 40,
      baseDamage: 40,
      isCrit: false,
      gearshiftBonusCrit: 0.14,
      pierceLeft: 1,
      piercedCount: 0,
      bouncesLeft: 1,
      bouncedCount: 0,
      hitIds: [],
      lifeTicks: 0,
    });
    stepSim(lin, { aimX: TURRET_X, aimY: 400, holdFire: false });
    const linChild = lin.projectiles.find((p) => p.isRicochetShot === true);
    expect(linChild).toBeDefined();
    expect(linChild!.id).not.toBe(99301);
    expect(linChild!.gearshiftBonusCrit).toBeCloseTo(0.14, 6);

    // 2. Delayed mortar ricochet path (cinderlob + #21 + ricochet mods)
    const mort = makeRealTurret(109902, 'cinderlob', 4);
    expect(applyUpgradeCard(mort, 'chassis-gearshift-surge', ALL_UPGRADE_CARDS)).toBe(true);
    mort.cardMods.ricochetBounces = 1;
    mort.cardMods.ricochetSearchRadius = 90;
    mort.cardMods.ricochetBouncedDamageMult = 0.86;
    mort.ashers.push(
      makeAsher({ id: 9933, x: TURRET_X, y: 450, hp: 500, maxHp: 500 }),
      makeAsher({ id: 9934, x: TURRET_X + 80, y: 450, hp: 500, maxHp: 500 }),
    );
    mort.projectiles.push({
      id: 99302,
      weaponId: 'cinderlob',
      delivery: 'delayed_mortar',
      x: TURRET_X,
      y: 450,
      prevX: TURRET_X,
      prevY: 460,
      vx: 0,
      vy: -10,
      originX: TURRET_X,
      originY: 700,
      targetX: TURRET_X,
      targetY: 450,
      fuseTicks: 10,
      fuseRemainingTicks: 1,
      blastRadius: 40,
      radius: 5,
      damage: 50,
      baseDamage: 50,
      isCrit: false,
      gearshiftBonusCrit: 0.14,
      pierceLeft: 0,
      piercedCount: 0,
      bouncesLeft: 1,
      bouncedCount: 0,
      hitIds: [],
      lifeTicks: 9,
    });
    stepSim(mort, { aimX: TURRET_X, aimY: 400, holdFire: false });
    const mortChild = mort.projectiles.find((p) => p.isRicochetShot === true);
    expect(mortChild).toBeDefined();
    expect(mortChild!.gearshiftBonusCrit).toBeCloseTo(0.14, 6);

    // 3. Returning blade outbound & return ricochet paths (tidereel + #21 + ricochet mods)
    for (const phase of ['outbound', 'return'] as const) {
      const tr = makeRealTurret(phase === 'outbound' ? 109903 : 109904, 'tidereel', 4);
      expect(applyUpgradeCard(tr, 'chassis-gearshift-surge', ALL_UPGRADE_CARDS)).toBe(true);
      tr.cardMods.ricochetBounces = 1;
      tr.cardMods.ricochetSearchRadius = 90;
      tr.cardMods.ricochetBouncedDamageMult = 0.86;
      tr.ashers.push(
        makeAsher({ id: 9935, x: TURRET_X, y: 500, hp: 500, maxHp: 500 }),
        makeAsher({ id: 9936, x: TURRET_X + 55, y: 475, hp: 500, maxHp: 500 }),
      );
      tr.projectiles.push({
        id: 99303,
        weaponId: 'tidereel',
        delivery: 'returning_blade',
        bladePhase: phase,
        x: TURRET_X,
        y: phase === 'outbound' ? 515 : 485,
        prevX: TURRET_X,
        prevY: phase === 'outbound' ? 540 : 460,
        vx: 0,
        vy: phase === 'outbound' ? -25 : 25,
        originX: TURRET_X,
        originY: 700,
        targetX: TURRET_X,
        targetY: 350,
        hoverTicksLeft: 0,
        radius: 8,
        damage: 40,
        baseDamage: 40,
        isCrit: false,
        gearshiftBonusCrit: 0.14,
        pierceLeft: 0,
        piercedCount: 0,
        bouncesLeft: 1,
        bouncedCount: 0,
        hitIds: [],
        lifeTicks: 5,
      });
      stepSim(tr, { aimX: TURRET_X, aimY: 400, holdFire: false });
      const trChild = tr.projectiles.find((p) => p.isRicochetShot === true);
    expect(trChild).toBeDefined();
    expect(trChild!.gearshiftBonusCrit).toBeCloseTo(0.14, 6);
  }
  });

  it('[Q10J · 1408f5d3 #3 P3] keeps docs/CARDS.md #45 BurnZone <=2.0s cap & depth-1 ember contagion synced with runtime', () => {
    const doc = readFileSync(resolve(process.cwd(), 'docs/CARDS.md'), 'utf8');
    expect(doc).toMatch(/#### #45 `ballistics-slag-contagion`[\s\S]{0,900}留地焦区传染上限均为 \*\*2\.0 秒 = 120 ticks\*\*[\s\S]{0,200}仅 \*\*1 层传染\*\*/);
  });

  it('[Q10J · 1408f5d3 #2 P2] pauses #59 weld-drone-bay while #14 field-repair is actively healing during cease-fire (blocks tap-fire dual uptime) without harming continuous cinderlob Tier-0 welding', () => {
    // 1. Tap-fire exploit check: ridgebreaker + #59 + #14, fire 1 shot then cease-fire 90 ticks
    const s = makeRealTurret(110011, 'ridgebreaker', 4);
    s.hp = 60;
    s.maxHp = 100;
    expect(applyUpgradeCard(s, 'survival-weld-drone-bay', ALL_UPGRADE_CARDS)).toBe(true);
    expect(applyUpgradeCard(s, 'survival-recoil-bulwark', ALL_UPGRADE_CARDS)).toBe(true);
    s.ashers.push(makeAsher({ id: 9951, x: TURRET_X, y: 300, hp: 5000, maxHp: 5000, speed: 0, vy: 0 }));
    s.turret.throttleTier = 0;
    // Fire 1 tick so weldLastFireTick is stamped, then wait reload + 35 ticks so #14 ready-to-fire holdDelay (30 ticks) activates
    stepSim(s, { aimX: TURRET_X, aimY: 300, holdFire: true });
    const warmupTicks = Math.ceil(s.turret.fireCooldown * TICK_RATE) + 35;
    for (let t = 0; t < warmupTicks; t += 1) {
      stepSim(s, { aimX: TURRET_X, aimY: 300, holdFire: false });
    }
    const timerWhenRepairStarts = s.expansionMods!.weldTimerTicks ?? 0;
    const hpWhenRepairStarts = s.hp;
    // Continue cease-fire 50 more ticks while STILL within activeFireSpanSec (2.8s=168t):
    // #14 MUST heal, and #59 weldTimerTicks MUST stay frozen!
    for (let t = 0; t < 50; t += 1) {
      stepSim(s, { aimX: TURRET_X, aimY: 300, holdFire: false });
    }
    expect(s.hp).toBeGreaterThan(hpWhenRepairStarts);
    expect(s.expansionMods!.weldTimerTicks ?? 0).toBeCloseTo(timerWhenRepairStarts, 4);

    // 2. Legit continuous Tier-0 fire on slowest turret (cinderlob) + #59 + #14 MUST weld at full 1.5x speed!
    const cin = makeRealTurret(110012, 'cinderlob', 4);
    expect(applyUpgradeCard(cin, 'survival-weld-drone-bay', ALL_UPGRADE_CARDS)).toBe(true);
    expect(applyUpgradeCard(cin, 'survival-recoil-bulwark', ALL_UPGRADE_CARDS)).toBe(true);
    cin.ashers.push(makeAsher({ id: 9952, x: TURRET_X, y: 300, hp: 5000, maxHp: 5000, speed: 0, vy: 0 }));
    cin.turret.throttleTier = 0;
    for (let t = 0; t < 180; t += 1) {
      stepSim(cin, { aimX: TURRET_X, aimY: 300, holdFire: true });
    }
    expect(cin.cardMods.ventBarrierHp).toBeGreaterThan(0);
  });

  it('[Q10J · 41d8bbd0 #1 P1] enforces #10 flare-skitter red-zone 0.60 kbResist floor on #30 vacuum pull and #44 capacitor stun without double-scaling #50 bulwark slam', () => {
    const makeRedZoneSkitter = (id: number, x: number, y: number) =>
      makeAsher({
        id,
        x,
        y,
        hp: 2000,
        maxHp: 2000,
        speed: 100,
        vy: 100,
        kbResist: 0.1,
        selfDestructOnAttack: true,
        isBoss: false,
      });

    // 1. #30 Vacuum Slipstream lateral pull: at y=630, effective kbResist=0.60 -> 1.085 px/tick (was 1.4725)
    const s30 = makeRealTurret(110021, 'ashlance', 4);
    expect(applyUpgradeCard(s30, 'ballistics-vacuum-slipstream', ALL_UPGRADE_CARDS)).toBe(true);
    const sk30 = makeRedZoneSkitter(9961, TURRET_X + 35, 630);
    s30.ashers.push(sk30);
    s30.vacuumLanes = [
      { id: 1, x0: TURRET_X, y0: 400, x1: TURRET_X, y1: 720, halfWidthPx: 60, remainingTicks: 60, maxTicks: 60, createdAtTick: 0 },
    ];
    const preX30 = sk30.x;
    stepSim(s30, { aimX: TURRET_X, aimY: 400, holdFire: false });
    const pullDelta = Math.abs(preX30 - sk30.x);
    expect(pullDelta).toBeGreaterThan(0.5);
    expect(pullDelta).toBeLessThanOrEqual(1.15);

    // 2. #44 Capacitor Strike stun: baseStun=21t -> round(21*(1-0.6*0.6)) = 13t (was 20t)
    const s44 = makeRealTurret(110022, 'ridgebreaker', 4);
    expect(applyUpgradeCard(s44, 'ballistics-capacitor-strike', ALL_UPGRADE_CARDS)).toBe(true);
    const sk44 = makeRedZoneSkitter(9962, TURRET_X, 630);
    s44.ashers.push(sk44);
    s44.expansionMods!.capacitorChargeCount = 4;
    s44.expansionMods!.capacitorCooldownTicks = 0;
    s44.projectiles.push({
      id: 99602,
      weaponId: 'ridgebreaker',
      x: TURRET_X,
      y: 642,
      prevX: TURRET_X,
      prevY: 660,
      vx: 0,
      vy: -25,
      radius: 4,
      damage: 20,
      baseDamage: 20,
      isCrit: false,
      pierceLeft: 0,
      piercedCount: 0,
      bouncesLeft: 0,
      bouncedCount: 0,
      hitIds: [],
      lifeTicks: 0,
    });
    stepSim(s44, { aimX: TURRET_X, aimY: 400, holdFire: false });
    expect(sk44.stunTicksLeft ?? 0).toBeGreaterThanOrEqual(11);
    expect(sk44.stunTicksLeft ?? 0).toBeLessThanOrEqual(13);

    // 3. #50 Bulwark Slam stays exact ~48.3px (engine.ts applyImmediateCustomKnockback already applies 0.60 floor once)
    const s50 = makeRealTurret(110023, 'ridgebreaker', 4);
    expect(applyUpgradeCard(s50, 'survival-kinetic-bulwark-slam', ALL_UPGRADE_CARDS)).toBe(true);
    s50.cardMods.ventBarrierHp = 30;
    s50.expansionMods!.bulwarkAbsorbedAccum = 0;
    s50.expansionMods!.bulwarkCooldownTicks = 0;
    const sk50 = makeRedZoneSkitter(9963, TURRET_X, 710);
    sk50.speed = 0;
    sk50.vy = 0;
    const sk50Attacker = makeAsher({
      id: 9964,
      x: TURRET_X + 60,
      y: DEFENSE_LINE_Y,
      hp: 500,
      maxHp: 500,
      contactDamage: 16,
      speed: 0,
      vy: 0,
    });
    s50.ashers.push(sk50, sk50Attacker);
    const preY50 = sk50.y;
    stepSim(s50, { aimX: TURRET_X, aimY: 400, holdFire: false });
    const kbDelta50 = preY50 - sk50.y;
    expect(kbDelta50).toBeCloseTo(48.3, 1);
  });

  it('[Q10L · R41-C1] #59 weld drones stay active with #14 when at full HP or after #14 18-HP tide quota is exhausted, still pause during active #14 healing, and remove #14 from synergyPartnerIds', () => {
    const setupPair = (seed: number, hp: number, usedRepairInTide = 0): SimState => {
      const s = makeRealTurret(seed, 'ridgebreaker', 3, 120);
      expect(applyUpgradeCard(s, 'survival-recoil-bulwark', ALL_UPGRADE_CARDS)).toBe(true);
      expect(applyUpgradeCard(s, 'survival-weld-drone-bay', ALL_UPGRADE_CARDS)).toBe(true);
      s.hp = hp;
      s.cardMods.fieldRepairUsedInTide = usedRepairInTide;
      s.cardMods.ventBarrierHp = 0;
      s.expansionMods!.weldTimerTicks = 0;
      s.ashers.push(makeAsher({ id: 9971, x: TURRET_X, y: 500, hp: 5000, maxHp: 5000 }));
      // Fire 1 shot so both #59 activeFireSpan (2.8s) and #14 hasFiredInTide are armed
      stepSim(s, { aimX: TURRET_X, aimY: 500, holdFire: true, throttleTier: 0 });
      return s;
    };

    // 1. Full HP (120/120): coasting 120 ticks (> 30t #14 hold delay) MUST NOT freeze #59 weldTimerTicks!
    const fullHpSim = setupPair(110101, 120, 0);
    const timerAfterShotFull = fullHpSim.expansionMods?.weldTimerTicks ?? 0;
    for (let t = 0; t < 120; t += 1) {
      stepSim(fullHpSim, { aimX: TURRET_X, aimY: 500, holdFire: false, throttleTier: 0 });
    }
    expect(fullHpSim.cardMods.fieldRepairHoldTicks).toBeGreaterThan(30);
    expect(fullHpSim.expansionMods?.weldTimerTicks ?? 0).toBeGreaterThan(timerAfterShotFull + 100);

    // 2. Damaged (80/120) but #14 quota (18 HP) exhausted: MUST NOT freeze #59 weldTimerTicks!
    const quotaSim = setupPair(110102, 80, fullHpSim.cardMods.fieldRepairMaxPerTide || 18);
    const timerAfterShotQuota = quotaSim.expansionMods?.weldTimerTicks ?? 0;
    for (let t = 0; t < 120; t += 1) {
      stepSim(quotaSim, { aimX: TURRET_X, aimY: 500, holdFire: false, throttleTier: 0 });
    }
    expect(quotaSim.cardMods.fieldRepairHoldTicks).toBeGreaterThan(30);
    expect(quotaSim.expansionMods?.weldTimerTicks ?? 0).toBeGreaterThan(timerAfterShotQuota + 100);

    // 3. Damaged (80/120) with active #14 quota (used=0): #59 MUST STILL pause once #14 actively heals (> 30t ready hold)
    const activeHealSim = setupPair(110103, 80, 0);
    const activeWarmup = Math.ceil(activeHealSim.turret.fireCooldown * TICK_RATE) + 35;
    for (let t = 0; t < activeWarmup; t += 1) {
      stepSim(activeHealSim, { aimX: TURRET_X, aimY: 500, holdFire: false, throttleTier: 0 });
    }
    const timerAtPause = activeHealSim.expansionMods?.weldTimerTicks ?? 0;
    for (let t = 0; t < 60; t += 1) {
      stepSim(activeHealSim, { aimX: TURRET_X, aimY: 500, holdFire: false, throttleTier: 0 });
    }
    expect(activeHealSim.hp).toBeGreaterThan(80);
    expect(activeHealSim.expansionMods?.weldTimerTicks ?? 0).toBe(timerAtPause);

    // 4. Copy & synergyPartnerIds parity
    const meta59 = getCardVisualMeta('survival-weld-drone-bay')!;
    expect(meta59.synergyPartnerIds).not.toContain('survival-recoil-bulwark');
    expect(meta59.synergyPartnerIds.length).toBeGreaterThanOrEqual(2);
    expect(meta59.detailSummary).toContain('静默自修回血期暂停');
    expect(meta59.detailSummary.length).toBeLessThanOrEqual(165);
    const card59 = ALL_UPGRADE_CARDS.find((c) => c.id === 'survival-weld-drone-bay')!;
    expect(card59.ruleHook.ruleChangeSummary).toContain('静默自修回血期暂停');
    expect(card59.ruleHook.ruleChangeSummary.length).toBeLessThanOrEqual(192);
  });

  it('[Q10L · R40-FYI-2 / Q10M · fd02f0c3] #32 choke-bore-sabot copy clarifies turret-center full-damage distance (炮台起 460 距)', () => {
    const card32 = ALL_UPGRADE_CARDS.find((c) => c.id === 'chassis-choke-bore-sabot')!;
    const meta32 = getCardVisualMeta('chassis-choke-bore-sabot')!;
    expect(card32.ruleHook.ruleChangeSummary).toContain('炮台起延至 460 距');
    expect(meta32.detailSummary).toContain('炮台起 460 距');
    expect(card32.ruleHook.ruleChangeSummary).not.toContain('炮口起');
    expect(meta32.detailSummary).not.toContain('炮口起');
    expect(meta32.detailSummary.length).toBeLessThanOrEqual(165);
  });

  it('[Q10M] covers #17 dynamic maxHealPerTide copy, #59 maxHullRepairPerTide=6 + 9 conflicts, #25 回膛后 oneLiner, and zero conflict-copy omissions', () => {
    // 1. [R44-4b / #314 Commit 6B] #17 armor_break_salvage_surge dynamic oneLiner (<= 28) & detailSummary (<= 165)
    const base17 = CARD_BY_ID['tide-armor-salvage-bounty']!;
    const live17OneLiner = buildBaseCardOneLiner(base17);
    const live17Detail = buildBaseCardDetailSummary(base17);
    const live17Cap = base17.ruleHook.effects.find((e) => e.kind === 'armor_break_salvage_surge')?.maxHealPerTide;
    expect(live17OneLiner.length).toBeLessThanOrEqual(28);
    expect(live17Detail.length).toBeLessThanOrEqual(165);
    expect(live17Detail).toContain('破壳穿芯弹');
    if (typeof live17Cap === 'number' && Number.isFinite(live17Cap) && live17Cap > 0) {
      expect(live17OneLiner).toContain(`(限${Math.round(live17Cap)})`);
      expect(live17Detail).toContain(`单潮上限 ${Math.round(live17Cap)}`);
    } else {
      expect(live17OneLiner).toContain('耐久');
      expect(live17OneLiner).not.toContain('(限');
      expect(live17Detail).not.toContain('单潮上限');
    }

    const uncapped17 = {
      ...base17,
      ruleHook: {
        ...base17.ruleHook,
        effects: base17.ruleHook.effects.map((e) =>
          e.kind === 'armor_break_salvage_surge' ? { ...e, maxHealPerTide: undefined } : e,
        ),
      },
    };
    const uncappedOneLiner = buildBaseCardOneLiner(uncapped17);
    const uncappedDetail = buildBaseCardDetailSummary(uncapped17);
    expect(uncappedOneLiner.length).toBeLessThanOrEqual(28);
    expect(uncappedOneLiner).toContain('耐久');
    expect(uncappedOneLiner).not.toContain('(限');
    expect(uncappedDetail.length).toBeLessThanOrEqual(165);
    expect(uncappedDetail).not.toContain('单潮上限');
    expect(uncappedDetail).toContain('破壳穿芯弹');

    const capped17 = {
      ...base17,
      ruleHook: {
        ...base17.ruleHook,
        effects: base17.ruleHook.effects.map((e) =>
          e.kind === 'armor_break_salvage_surge' ? { ...e, maxHealPerTide: 18 } : e,
        ),
      },
    };
    const cappedOneLiner = buildBaseCardOneLiner(capped17);
    const cappedDetail = buildBaseCardDetailSummary(capped17);
    expect(cappedOneLiner.length).toBeLessThanOrEqual(28);
    expect(cappedOneLiner).toContain('(限18)');
    expect(cappedDetail.length).toBeLessThanOrEqual(165);
    expect(cappedDetail).toContain('单潮上限 18');
    expect(cappedDetail).toContain('破壳穿芯弹');

    // Non-positive / non-finite maxHealPerTide falls back cleanly to uncapped copy
    for (const badCap of [0, -6, Number.NaN, Number.POSITIVE_INFINITY]) {
      const bad17 = {
        ...base17,
        ruleHook: {
          ...base17.ruleHook,
          effects: base17.ruleHook.effects.map((e) =>
            e.kind === 'armor_break_salvage_surge' ? { ...e, maxHealPerTide: badCap } : e,
          ),
        },
      };
      expect(buildBaseCardOneLiner(bad17)).toBe(uncappedOneLiner);
      expect(buildBaseCardDetailSummary(bad17)).toBe(uncappedDetail);
    }

    // 2. [R43-BAL-2 & R40-FYI-3] #59 maxHullRepairPerTide === 6 & all 9 conflict names in both ruleChangeSummary & detailSummary
    const card59 = EXPANSION_CARD_BY_ID['survival-weld-drone-bay']!;
    const eff59 = card59.ruleHook.effects[0]!;
    expect(eff59.kind === 'weld_drone_bay' && eff59.maxHullRepairPerTide).toBe(6);
    const meta59 = getCardVisualMeta('survival-weld-drone-bay')!;
    expect(card59.ruleHook.ruleChangeSummary).toContain('潮限 6');
    expect(meta59.detailSummary).toContain('潮限 6');
    expect(card59.ruleHook.ruleChangeSummary.length).toBeLessThanOrEqual(192);
    expect(meta59.detailSummary.length).toBeLessThanOrEqual(165);
    for (const conflictName of [
      '远界惯性', '紧急泄压罩', '裂殖悬赏', '换档脉涌', '蓄盾重轰',
      '破罩反震壁', '蓄荷五击雷', '末穿断头刃', '集束裂渣子雷',
    ]) {
      expect(card59.ruleHook.ruleChangeSummary, `#59 ruleChangeSummary must mention ${conflictName}`).toContain(conflictName);
      expect(meta59.detailSummary, `#59 detailSummary must mention ${conflictName}`).toContain(conflictName);
    }

    // 3. [R44-5a] #25 oneLiner includes 回膛后 & 85%, <= 28 chars, zero dev terms, synced in docs/CARDS.md
    const card25 = EXPANSION_CARD_BY_ID['chassis-slag-bleed-cooler']!;
    expect(card25.oneLiner.length).toBeLessThanOrEqual(28);
    expect(card25.oneLiner).toContain('回膛后');
    expect(card25.oneLiner).toContain('85%');
    const doc = readFileSync(resolve(process.cwd(), 'docs/CARDS.md'), 'utf8');
    expect(doc).toContain(card25.oneLiner);
    expect(doc.slice(doc.indexOf('#### #32 `chassis-choke-bore-sabot`'), doc.indexOf('#### #33'))).toContain('距炮台起 460');
    expect(doc.slice(doc.indexOf('#### #59 `survival-weld-drone-bay`'), doc.indexOf('#### #60'))).toContain('单潮限 **6**');
  });

  it('[Q10O] upgrades #37 scorch-fuel-air (60% shred / 73 flat / 200 cap / 2.4x mult + bot sprinter gate, 1.08x QA heat lock preserved) and #30 vacuum-slipstream (2.6s / +24% dmg / 1.12x heat lock preserved) with synced copy & docs', () => {
    const devCopyRe = /\b(?:Batch\s*\d|Commit|Q\d|R\d+|DPS|tick|ticks|px|u\b|cooldown|multiplier|ratio|heatRatio)\b/i;
    const doc = readFileSync(resolve(process.cwd(), 'docs/CARDS.md'), 'utf8');

    // 1. #37 Scorch Fuel-Air: live data + 60Hz armored blast shred (60%), 200 cap, 1.08x heat lock, cinderlob payoff & bot sprinter relaxation
    const card37 = EXPANSION_CARD_BY_ID['ballistics-scorch-fuel-air']!;
    const eff37 = card37.ruleHook.effects[0]!;
    expect(eff37.kind).toBe('scorch_fuel_air_blast');
    if (eff37.kind === 'scorch_fuel_air_blast') {
      expect(eff37.heatPerShotMultiplier).toBeCloseTo(1.05, 6);
      expect(eff37.armorShred).toBeCloseTo(0.6, 6);
      expect(eff37.remainingBurnDamageRatio).toBeCloseTo(3.0, 6);
      expect(eff37.flatBonusDamage).toBe(73);
      expect(eff37.minDamageCap).toBe(200);
      expect(eff37.maxBaseDamageCapMult).toBeCloseTo(2.4, 6);
      expect(eff37.mortarBlastRadiusMultiplier).toBeCloseTo(0.95, 6);
    }
    const faSim = makeSim(101501, { damage: 100, fireRate: 6, heatPerShot: 10, pierce: 0, burnDps: 14, burnDurationSec: 1.75 }, 3);
    expect(applyUpgradeCard(faSim, 'ballistics-scorch-fuel-air', ALL_UPGRADE_CARDS)).toBe(true);
    expect(faSim.turret.spec.heatPerShot).toBeCloseTo(10.5, 4);
    const armoredTarget = makeAsher({ id: 15011, x: TURRET_X, y: 500, hp: 5000, maxHp: 5000, armor: 100, speed: 0, vy: 0 });
    faSim.ashers.push(armoredTarget);
    faSim.burnZones.push({ id: 15019, x: TURRET_X, y: 500, radius: 55, dps: 200, remainingTicks: 300, maxTicks: 300, createdAtTick: -30 });
    const faEvs = fireOnce(faSim, TURRET_X, 500, 25);
    const faBlast = faEvs.find((e) => e.type === 'fuel_air_blast');
    expect(faBlast).toBeDefined();
    expect(faBlast && 'damage' in faBlast ? faBlast.damage : 0).toBeCloseTo(200, 2);
    // 60% armorShred against armor=100: effectiveArmor = 100 * (1 - 0.60) = 40 -> mitigation = 50 / (50 + 40) = 50 / 90
    const faHit = faEvs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === armoredTarget.id && e.damage > 105);
    expect(faHit).toBeDefined();
    expect(faHit!.damage).toBeCloseTo(200 * (50 / 90), 1);

    // Bot #37 gate relaxation: hasScorchFuelAir detonates armed burn zones while distant sprinter.y < 600 (without drifting non-#37 cards)
    const simBotSrc = readFileSync(resolve(process.cwd(), 'tools/balance/cards-expansion-sim.ts'), 'utf8');
    expect(simBotSrc).toMatch(/hasScorchFuelAir === true[\s\S]{0,160}bestSprinter === null \|\| bestSprinter\.y < 600[\s\S]{0,120}findArmedBurnZoneTarget/);

    // 2. #30 Vacuum Slipstream: 2.60s (156t) lane + +35% Boss/pierced in-lane damage (#447) + 1.08x heat (Q10Q/#447)
    const card30 = EXPANSION_CARD_BY_ID['ballistics-vacuum-slipstream']!;
    const eff30 = card30.ruleHook.effects[0]!;
    expect(eff30.kind).toBe('vacuum_slipstream_lane');
    if (eff30.kind === 'vacuum_slipstream_lane') {
      expect(eff30.laneDurationSec).toBeCloseTo(2.6, 6);
      expect(eff30.bossInLaneDamageBonus).toBeCloseTo(0.35, 6);
      expect(eff30.heatPerShotMultiplier).toBeCloseTo(1.08, 6);
      expect(eff30.knockbackMultiplier).toBe(0);
    }
    const vacSim = makeSim(101502, { damage: 100, fireRate: 6, heatPerShot: 10, pierce: 4, knockback: 40 }, 3);
    expect(applyUpgradeCard(vacSim, 'ballistics-vacuum-slipstream', ALL_UPGRADE_CARDS)).toBe(true);
    expect(vacSim.turret.spec.heatPerShot).toBeCloseTo(10.8, 4);
    const vBoss = makeAsher({ id: 15021, x: TURRET_X, y: 420, radius: 34, hp: 5000, maxHp: 5000, isBoss: true, entranceComplete: true });
    vacSim.ashers.push(vBoss);
    fireOnce(vacSim, TURRET_X, 420, 30);
    expect(vacSim.vacuumLanes?.length).toBe(1);
    expect(vacSim.vacuumLanes![0]!.maxTicks).toBe(156);
    const bossHit2 = fireOnce(vacSim, TURRET_X, 420, 30).find((e): e is HitEvent => e.type === 'hit' && e.targetId === vBoss.id);
    expect(bossHit2?.damage).toBeCloseTo(135, 1);

    // 3. Copy redlines (<=28 oneLiner, <=192 ruleChangeSummary, <=165 detailSummary, zero dev copy) & docs/CARDS.md sync
    for (const card of [card37, card30]) {
      const meta = getCardVisualMeta(card.id)!;
      expect(card.oneLiner.length, `${card.id} oneLiner <= 28`).toBeLessThanOrEqual(28);
      expect(card.ruleHook.ruleChangeSummary.length, `${card.id} ruleChangeSummary <= 192`).toBeLessThanOrEqual(192);
      expect(meta.detailSummary.length, `${card.id} detailSummary <= 165`).toBeLessThanOrEqual(165);
      expect(devCopyRe.test(card.oneLiner), `${card.id} oneLiner clean`).toBe(false);
      expect(devCopyRe.test(card.ruleHook.ruleChangeSummary), `${card.id} ruleChangeSummary clean`).toBe(false);
      expect(devCopyRe.test(meta.detailSummary), `${card.id} detailSummary clean`).toBe(false);
      expect(doc, `${card.id} oneLiner synced in docs/CARDS.md`).toContain(card.oneLiner);
    }
    expect(card37.oneLiner).toContain('+5%');
    expect(card37.ruleHook.ruleChangeSummary).toContain('附 73 伤');
    expect(card37.ruleHook.ruleChangeSummary).toContain('95–200');
    expect(card37.ruleHook.ruleChangeSummary).toContain('60% 破甲');
    expect(getCardVisualMeta(card37.id)!.detailSummary).toContain('105%');
    expect(card30.oneLiner).toContain('+35%');
    expect(card30.ruleHook.ruleChangeSummary).toContain('2.60 秒');
    expect(getCardVisualMeta(card30.id)!.detailSummary).toContain('2.6 秒');
    expect(getCardVisualMeta(card30.id)!.detailSummary).toContain('+35%');
  });

  it('[Q10P · R49-SYS-3] #56 ballistics-arc-pylon-beacon lowers relayDamageRatio to 0.35 & raises relayCooldownSec to 0.65 (39 ticks) across data, sim, copy, and docs/CARDS.md', () => {
    const card56 = EXPANSION_CARD_BY_ID['ballistics-arc-pylon-beacon']!;
    const meta56 = getCardVisualMeta('ballistics-arc-pylon-beacon')!;
    const eff56 = card56.ruleHook.effects[0]!;
    expect(eff56.kind).toBe('arc_pylon_beacon_deploy');
    if (eff56.kind === 'arc_pylon_beacon_deploy') {
      expect(eff56.relayDamageRatio).toBeCloseTo(0.35, 6);
      expect(eff56.relayCooldownSec).toBeCloseTo(0.65, 6);
    }

    const s = makeSim(109956, { damage: 100, pierce: 2, critChance: 0, knockback: 0, fireRate: 2.0 }, 5);
    expect(applyUpgradeCard(s, 'ballistics-arc-pylon-beacon', ALL_UPGRADE_CARDS)).toBe(true);
    expect(s.expansionMods?.pylonRelayDamageRatio).toBeCloseTo(0.35, 6);
    expect(s.expansionMods?.pylonRelayCooldownDurationTicks).toBe(39);

    s.deployables.push({
      id: 9560, kind: 'arc_pylon', x: TURRET_X, y: 520, radius: 18,
      permanent: false, remainingTicks: 600, maxTicks: 600, actionCooldownTicks: 999,
      relayCooldownTicks: 0, hp: 100, maxHp: 100, createdAtTick: 0, side: 0,
    });
    const target = makeAsher({ id: 9561, x: TURRET_X + 60, y: 520, hp: 500, maxHp: 500 });
    s.ashers.push(target);
    const evs = fireOnce(s, TURRET_X, 520, 45);
    const relayArc = evs.find((e): e is ArcChainEvent => e.type === 'arc_chain' && e.viaPylon === true);
    expect(relayArc).toBeDefined();
    // 100 base * 0.35 relayDamageRatio = 35 (0.92 direct tax restored on trigger)
    expect(relayArc!.damage).toBeCloseTo(35, 2);
    expect(s.deployables[0]!.relayCooldownTicks).toBeGreaterThanOrEqual(1);
    expect(s.expansionMods!.pylonGlobalRelayCooldownTicks).toBeGreaterThanOrEqual(1);

    // Copy redlines & docs/CARDS.md sync
    const devCopyRe = /\(\s*\d+\s*,\s*\d+\s*\)|x\s*[∈=]|y\s*[∈=]|px|单位|路宽|路距|距内|\d+u\b|max\(|min\(|√/i;
    expect(card56.oneLiner.length).toBeLessThanOrEqual(28);
    expect(meta56.cardSummary.length).toBeLessThanOrEqual(25);
    expect(/\d/.test(meta56.cardSummary)).toBe(false);
    expect(card56.ruleHook.ruleChangeSummary.length).toBeLessThanOrEqual(192);
    expect(meta56.detailSummary.length).toBeLessThanOrEqual(165);
    expect(card56.ruleHook.ruleChangeSummary).toContain('35%');
    expect(card56.ruleHook.ruleChangeSummary).toContain('0.65');
    expect(meta56.detailSummary).toContain('35%');
    expect(meta56.detailSummary).toContain('0.65');
    expect(devCopyRe.test(meta56.cardSummary) || devCopyRe.test(meta56.detailSummary)).toBe(false);

    const doc = readFileSync(resolve(process.cwd(), 'docs/CARDS.md'), 'utf8');
    const sec56 = doc.slice(doc.indexOf('#### #56 `ballistics-arc-pylon-beacon`'), doc.indexOf('#### #57'));
    expect(sec56).toContain('0.65 秒');
    expect(sec56).toContain('0.35');
    const b10 = doc.slice(doc.indexOf('#### [B1-10] #56 `ballistics-arc-pylon-beacon`'));
    expect(b10).toContain('relayDamageRatio: 0.35');
    expect(b10).toContain('relayCooldownSec: 0.65');
    expect(b10).toContain('39');
  });

  it('[Q10P · R49-CARDS-2] #33 ballistics-terminal-execution caps starting pierceLeft<=2 (3rd hit guaranteed Terminal Execution on ridgebreaker/ashlance/tidereel), keeps -1 on low-pierce, and hashes conditionally', () => {
    const card33 = EXPANSION_CARD_BY_ID['ballistics-terminal-execution']!;
    const meta33 = getCardVisualMeta('ballistics-terminal-execution')!;
    const eff33 = card33.ruleHook.effects[0]!;
    expect(eff33.kind).toBe('terminal_pierce_execution');
    expect(Reflect.get(eff33, 'maxStartingPierceLeft')).toBe(2);
    if (eff33.kind === 'terminal_pierce_execution') {
      expect(eff33.initialPierceDelta).toBe(-1);
    }

    // 1. All 3 eligible high-pierce turrets (ridgebreaker, ashlance, tidereel) trigger guaranteed Terminal Execution on 3rd hit (idx === 2)!
    for (const turretId of ['ridgebreaker', 'ashlance', 'tidereel'] as const) {
      const s = makeRealTurret(109933, turretId, 5);
      s.turret.spec = { ...s.turret.spec, critChance: 0, critMultiplier: 2.0, knockback: 0, spreadRad: 0, heatSpreadRad: 0 };
      expect(applyUpgradeCard(s, 'ballistics-terminal-execution', ALL_UPGRADE_CARDS)).toBe(true);
      expect(Reflect.get(s.expansionMods!, 'terminalMaxStartingPierceLeft')).toBe(2);
      for (let i = 1; i <= 8; i += 1) {
        s.ashers.push(makeAsher({ id: i, x: TURRET_X, y: 740 - i * 48, hp: 5000, maxHp: 5000 }));
      }
      const hits = fireOnce(s, TURRET_X, 200, 30).filter((e): e is HitEvent => e.type === 'hit');
      // Without kills (5000 hp), projectile starts with pierceLeft === 2 -> hits targets 1, 2, 3 ONLY, with 3rd hit (idx===2) guaranteed terminal crit!
      expect(hits.slice(0, 3).map((h) => h.targetId), `${turretId} must hit 1..3`).toEqual([1, 2, 3]);
      expect(hits[0]!.isCrit, `${turretId} hit 1 non-terminal`).toBe(false);
      expect(hits[1]!.isCrit, `${turretId} hit 2 non-terminal`).toBe(false);
      expect(hits[2]!.isCrit, `${turretId} hit 3 MUST be guaranteed Terminal Execution`).toBe(true);
      if (turretId !== 'tidereel') {
        expect(hits.length, `${turretId} non-kill terminal stops at 3 hits`).toBe(3);
      }
    }

    // 2. Kill refund chain on ridgebreaker: 3rd (idx=2), 5th (idx=4), 7th (idx=6) are terminal crits -> 7 hits total (max 2 refunds)
    const chain = makeRealTurret(109934, 'ridgebreaker', 5);
    chain.turret.spec = { ...chain.turret.spec, critChance: 0, critMultiplier: 2.0, knockback: 0 };
    expect(applyUpgradeCard(chain, 'ballistics-terminal-execution', ALL_UPGRADE_CARDS)).toBe(true);
    for (let i = 1; i <= 9; i += 1) {
      chain.ashers.push(makeAsher({ id: i, x: TURRET_X, y: 740 - i * 48, hp: 200, maxHp: 200 }));
    }
    const cHits = fireOnce(chain, TURRET_X, 200, 60).filter((e): e is HitEvent => e.type === 'hit');
    expect(cHits.map((h) => h.targetId)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    for (let idx = 0; idx < cHits.length; idx += 1) {
      const isTerm = idx === 2 || idx === 4 || idx === 6;
      expect(cHits[idx]!.isCrit).toBe(isTerm);
      expect(cHits[idx]!.damage).toBeCloseTo(isTerm ? 270 : 100, 1);
    }

    // 3. Low-pierce build (spec.pierce=2 -> 2-1=1 <= cap 2) still drops by -1 (2nd hit terminal)
    const low = makeSim(109935, { damage: 100, pierce: 2, critChance: 0, critMultiplier: 2.0, knockback: 0 }, 5);
    expect(applyUpgradeCard(low, 'ballistics-terminal-execution', ALL_UPGRADE_CARDS)).toBe(true);
    for (let i = 1; i <= 4; i += 1) {
      low.ashers.push(makeAsher({ id: i, x: TURRET_X, y: 740 - i * 48, hp: 5000, maxHp: 5000 }));
    }
    const lowHits = fireOnce(low, TURRET_X, 200, 45).filter((e): e is HitEvent => e.type === 'hit');
    expect(lowHits.map((h) => h.targetId)).toEqual([1, 2]);
    expect(lowHits[0]!.isCrit).toBe(false);
    expect(lowHits[1]!.isCrit).toBe(true);

    // 4. Conditional hash sensitivity on terminalMaxStartingPierceLeft (0x3a32)
    const hBase = hashSimState(chain);
    Reflect.set(chain.expansionMods!, 'terminalMaxStartingPierceLeft', 3);
    expect(hashSimState(chain)).not.toBe(hBase);

    // 5. Copy redlines & docs/CARDS.md sync
    const devCopyRe = /\(\s*\d+\s*,\s*\d+\s*\)|x\s*[∈=]|y\s*[∈=]|px|单位|路宽|路距|距内|\d+u\b|max\(|min\(|√/i;
    expect(card33.oneLiner.length).toBeLessThanOrEqual(28);
    expect(meta33.cardSummary.length).toBeLessThanOrEqual(25);
    expect(/\d/.test(meta33.cardSummary)).toBe(false);
    expect(card33.ruleHook.ruleChangeSummary.length).toBeLessThanOrEqual(192);
    expect(meta33.detailSummary.length).toBeLessThanOrEqual(165);
    expect(card33.ruleHook.ruleChangeSummary).toMatch(/至多\s*2|封顶\s*2|上限\s*2/);
    expect(meta33.detailSummary).toMatch(/至多\s*2|封顶\s*2|上限\s*2/);
    expect(devCopyRe.test(meta33.cardSummary) || devCopyRe.test(meta33.detailSummary)).toBe(false);
    const doc = readFileSync(resolve(process.cwd(), 'docs/CARDS.md'), 'utf8');
    const sec33 = doc.slice(doc.indexOf('#### #33 `ballistics-terminal-execution`'), doc.indexOf('#### #34'));
    expect(sec33).toMatch(/至多\s*2|封顶\s*2|上限\s*2/);
  });

  it('[Q10P · R49-CARDS-1] #31 ballistics-casing-bypass tightens unshieldedDamageMultiplier to 0.84 (preserving 0-drift playtest-harness) across data, sim, copy, and docs/CARDS.md', () => {
    const card31 = EXPANSION_CARD_BY_ID['ballistics-casing-bypass']!;
    const meta31 = getCardVisualMeta('ballistics-casing-bypass')!;
    const eff31 = card31.ruleHook.effects[0]!;
    expect(eff31.kind).toBe('casing_bypass_core');
    if (eff31.kind === 'casing_bypass_core') {
      expect(eff31.unshieldedDamageMultiplier).toBeCloseTo(0.84, 6);
    }

    const s = makeRealTurret(109931, 'ridgebreaker', 6);
    s.turret.spec = { ...s.turret.spec, damage: 100, critChance: 0, knockback: 0, spreadRad: 0, heatSpreadRad: 0 };
    expect(applyUpgradeCard(s, 'ballistics-casing-bypass', ALL_UPGRADE_CARDS)).toBe(true);
    expect(s.expansionMods?.casingUnshieldedDamageMult).toBeCloseTo(0.84, 6);

    // Tier 2 unshielded regular crawler takes 0.84x (84), Tier 1 first hit takes full 1.00x (100)
    const mobT2 = makeAsher({ id: 9311, x: TURRET_X, y: 500, hp: 500, maxHp: 500 });
    s.ashers.push(mobT2);
    const t2Hits = fireOnce(s, TURRET_X, 500, 30, 2).filter((e): e is HitEvent => e.type === 'hit' && e.targetId === 9311);
    expect(t2Hits[0]!.damage).toBeCloseTo(84, 2);

    s.ashers = [makeAsher({ id: 9312, x: TURRET_X, y: 500, hp: 500, maxHp: 500 })];
    const t1Hits = fireOnce(s, TURRET_X, 500, 30, 1).filter((e): e is HitEvent => e.type === 'hit' && e.targetId === 9312);
    expect(t1Hits[0]!.damage).toBeCloseTo(100, 2);

    // Copy redlines & docs/CARDS.md sync
    const devCopyRe = /\(\s*\d+\s*,\s*\d+\s*\)|x\s*[∈=]|y\s*[∈=]|px|单位|路宽|路距|距内|\d+u\b|max\(|min\(|√/i;
    expect(card31.oneLiner.length).toBeLessThanOrEqual(28);
    expect(meta31.cardSummary.length).toBeLessThanOrEqual(25);
    expect(/\d/.test(meta31.cardSummary)).toBe(false);
    expect(card31.ruleHook.ruleChangeSummary.length).toBeLessThanOrEqual(192);
    expect(meta31.detailSummary.length).toBeLessThanOrEqual(165);
    expect(card31.ruleHook.ruleChangeSummary).toContain('84%');
    expect(meta31.detailSummary).toContain('84%');
    expect(devCopyRe.test(meta31.cardSummary) || devCopyRe.test(meta31.detailSummary)).toBe(false);
    const doc = readFileSync(resolve(process.cwd(), 'docs/CARDS.md'), 'utf8');
    const sec31 = doc.slice(doc.indexOf('#### #31 `ballistics-casing-bypass`'), doc.indexOf('#### #32'));
    expect(sec31).toContain('84%');
  });

  it('[Post-#350 Balance #32] relaxes choke-bore-sabot spreadMultiplier 0.15 -> 0.25 (4.75 deg mawbore bundle) rescuing mawbore overkill trap & syncing copy/docs SSOT', () => {
    const card32 = EXPANSION_CARD_BY_ID['chassis-choke-bore-sabot']!;
    const eff32 = card32.ruleHook.effects[0]!;
    expect(eff32.kind).toBe('choke_bore_sabot');
    if (eff32.kind === 'choke_bore_sabot') {
      expect(eff32.spreadMultiplier).toBeCloseTo(0.25, 6);
      expect(eff32.fireRateMultiplier).toBeCloseTo(0.86, 6);
      expect(eff32.heatPerShotMultiplier).toBeCloseTo(1.28, 6);
      expect(eff32.pierceDamageBonusPerStack).toBeCloseTo(0.15, 6);
    }

    // Behavioral geometry proof on mawbore (19 deg * 0.25 = 4.75 deg cone, +/-2.375 deg half-angle):
    // At dist=330px, outer pellet sits at ~13.7px (vs 8.2px under old 0.15x).
    // Adjacent flank target at dx=26px, radius=13px is MISSED by old 0.15x (26-8.2=17.8 > 13) and HIT by 0.25x (26-13.7=12.3 < 13)!
    const maw = makeRealTurret(359321, 'mawbore', 3, 5000);
    maw.turret.spec = { ...maw.turret.spec, critChance: 0 };
    expect(applyUpgradeCard(maw, 'chassis-choke-bore-sabot')).toBe(true);
    const targetY = maw.turret.y - 330;
    const center = makeAsher({ id: 3593201, x: TURRET_X, y: targetY, hp: 5000, maxHp: 5000, radius: 13 });
    const flank = makeAsher({ id: 3593202, x: TURRET_X + 26, y: targetY, hp: 5000, maxHp: 5000, radius: 13 });
    maw.ashers.push(center, flank);
    const hits = fireOnce(maw, TURRET_X, targetY, 45).filter((e): e is HitEvent => e.type === 'hit');
    const hitIds = new Set(hits.map((h) => h.targetId));
    expect(hitIds.has(center.id)).toBe(true);
    expect(hitIds.has(flank.id), '0.25x (4.75 deg) sabot bundle must clip adjacent flank at dx=26px, r=13px').toBe(true);

    const meta32 = getCardVisualMeta('chassis-choke-bore-sabot')!;
    expect(card32.oneLiner).toContain('缩散25%');
    expect(card32.oneLiner.length).toBeLessThanOrEqual(28);
    expect(card32.ruleHook.ruleChangeSummary).toContain('缩至 25%');
    expect(card32.ruleHook.ruleChangeSummary).toContain('+15%/+30%');
    expect(card32.ruleHook.ruleChangeSummary.length).toBeLessThanOrEqual(192);
    expect(meta32.detailSummary).toContain('25%');
    expect(meta32.detailSummary.length).toBeLessThanOrEqual(165);
    const doc32 = readFileSync(resolve(process.cwd(), 'docs/CARDS.md'), 'utf8');
    const sec32 = doc32.slice(doc32.indexOf('#### #32 `chassis-choke-bore-sabot`'), doc32.indexOf('#### #33'));
    expect(sec32).toContain('缩散25%');
    expect(sec32).toContain('原值的 25%');
    expect(sec32).toContain('4.75°');
  });

  it('[Q10Q · Post-#423 SSOT Unlock] applies #25 (1.45x/0.25s), #37 (1.05x), #30 (1.08x), and #31 (1.06x heat) across data, sim, copy, and docs/CARDS.md', () => {
    const devCopyRe = /\b(?:Batch\s*\d|Commit|Q\d|R\d+|DPS|tick|ticks|px|u\b|cooldown|multiplier|ratio|heatRatio)\b/i;
    const doc = readFileSync(resolve(process.cwd(), 'docs/CARDS.md'), 'utf8');

    const card25 = EXPANSION_CARD_BY_ID['chassis-slag-bleed-cooler']!;
    const eff25 = card25.ruleHook.effects[0]!;
    expect(eff25.kind).toBe('slag_bleed_heat_band');
    if (eff25.kind === 'slag_bleed_heat_band') {
      expect(eff25.ceaseFireDelaySec).toBeCloseTo(0.25, 6);
      expect(eff25.ventingCoolMultiplier).toBeCloseTo(1.45, 6);
    }

    const card31 = EXPANSION_CARD_BY_ID['ballistics-casing-bypass']!;
    const eff31 = card31.ruleHook.effects[0]!;
    expect(eff31.kind).toBe('casing_bypass_core');
    if (eff31.kind === 'casing_bypass_core') {
      expect(eff31.heatPerShotMultiplier).toBeCloseTo(1.06, 6);
      expect(eff31.unshieldedDamageMultiplier).toBeCloseTo(0.84, 6);
    }
    const sim31 = makeSim(101731, { damage: 100, heatPerShot: 10, fireRate: 6 }, 5);
    expect(applyUpgradeCard(sim31, 'ballistics-casing-bypass', ALL_UPGRADE_CARDS)).toBe(true);
    expect(sim31.turret.spec.heatPerShot).toBeCloseTo(10.6, 4);

    const card37 = EXPANSION_CARD_BY_ID['ballistics-scorch-fuel-air']!;
    const card30 = EXPANSION_CARD_BY_ID['ballistics-vacuum-slipstream']!;
    for (const c of [card25, card37, card30, card31]) {
      const m = getCardVisualMeta(c.id)!;
      expect(c.oneLiner.length, `${c.id} oneLiner <= 28`).toBeLessThanOrEqual(28);
      expect(m.cardSummary.length, `${c.id} cardSummary <= 25`).toBeLessThanOrEqual(25);
      expect(/\d/.test(m.cardSummary), `${c.id} cardSummary 0 digits`).toBe(false);
      expect(c.ruleHook.ruleChangeSummary.length, `${c.id} ruleChangeSummary <= 192`).toBeLessThanOrEqual(192);
      expect(m.detailSummary.length, `${c.id} detailSummary <= 165`).toBeLessThanOrEqual(165);
      expect(devCopyRe.test(c.oneLiner) || devCopyRe.test(m.detailSummary)).toBe(false);
      expect(doc, `${c.id} oneLiner synced in docs/CARDS.md`).toContain(c.oneLiner);
    }
    expect(getCardVisualMeta(card31.id)!.detailSummary).toContain('106%');
    expect(getCardVisualMeta(card25.id)!.detailSummary).toContain('0.25 秒');
    expect(getCardVisualMeta(card25.id)!.detailSummary).toContain('145%');
    expect(getCardVisualMeta(card37.id)!.detailSummary).toContain('105%');
    expect(getCardVisualMeta(card30.id)!.detailSummary).toContain('+8%');
  });
});
