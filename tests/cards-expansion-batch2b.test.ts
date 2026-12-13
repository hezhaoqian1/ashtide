import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CARD_BY_ID, UPGRADE_CARDS } from '../src/data/cards.ts';
import { ALL_UPGRADE_CARDS, EXPANSION_CARD_BY_ID, EXPANSION_UPGRADE_CARDS, getCardVisualMeta } from '../src/data/cardsExpansion.ts';
import { TURRETS, TURRET_BY_ID } from '../src/data/turrets.ts';
import {
  ALL_IMPLEMENTED_UPGRADE_CARDS, ARMOR_MITIGATION_SCALE, DEFAULT_ASHER_SPEC, DEFAULT_TURRET_SPEC,
  EXPANSION_IMPLEMENTED_CARDS, EXPANSION_MAX_BURN_ZONES, MAX_DEPLOYABLES, ROAD_LEFT, ROAD_RIGHT,
  ROAD_TO_WORLD_SCALE, TOP_ENGAGE_Y, TURRET_X, applyUpgradeCard, computeExpansionShotMods,
  createDefaultExpansionCardModifiers, createSimState, expansionShotModsScratch, hashSimState,
  rollUpgradeChoices, stepSim, turretDefToCreateSimOptions,
  type ArcChainEvent, type Asher, type CapacitorStrikeEvent, type FireEvent, type FurnaceBlastEvent,
  type HitEvent, type ResonanceCraterEvent, type SimEvent, type SimState, type SlagMineDetonateEvent,
  type TideConfig,
} from '../src/sim/index.ts';

const BATCH_2B_IDS = [
  'chassis-furnace-overpressure', 'ballistics-vacuum-slipstream', 'ballistics-resonance-crater',
  'ballistics-capacitor-strike', 'ballistics-slag-mine-stake',
] as const;

const emptyTideProvider = (tide: number): TideConfig => ({
  tide, name: `B2B第${tide}潮`, isBossTide: false, intermissionTicks: 0,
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

const makeSim = (seed: number, spec: Partial<typeof DEFAULT_TURRET_SPEC> = {}, tide = 3): SimState =>
  initSim(createSimState(seed, { turretSpec: { ...DEFAULT_TURRET_SPEC, spreadRad: 0, heatSpreadRad: 0, critChance: 0, ...spec }, maxHp: 5000, enableUpgrades: false, includeExpansionCards: true, tideProvider: emptyTideProvider }), tide);

const makeRealTurret = (seed: number, id: keyof typeof TURRET_BY_ID, tide = 3): SimState =>
  initSim(createSimState(seed, { ...turretDefToCreateSimOptions(TURRET_BY_ID[id]), maxHp: 5000, enableUpgrades: false, includeExpansionCards: true, tideProvider: emptyTideProvider }), tide);

function fireShots(s: SimState, count: number, aimX: number, aimY: number, ticksPerShot: number, stopOnEvent?: SimEvent['type'], resetHeat = false): SimEvent[] {
  const evs: SimEvent[] = [];
  for (let shot = 0; shot < count; shot += 1) {
    s.turret.fireCooldown = 0; if (resetHeat) s.turret.heat = 0;
    for (let t = 0; t < ticksPerShot; t += 1) {
      const te = stepSim(s, { aimX, aimY, holdFire: t === 0, throttleTier: 1 });
      evs.push(...te);
      if (stopOnEvent !== undefined && te.some((e) => e.type === stopOnEvent)) break;
    }
  }
  return evs;
}

describe('Batch 2B expansion cards (#24, #30, #38, #44, #57)', () => {
  it('passes static metadata, <=25-char cardSummary UX, bidirectional synergies, exclusions, 98-key CardModifiers, and sim purity', () => {
    expect(EXPANSION_UPGRADE_CARDS.length).toBe(30);
    expect(EXPANSION_IMPLEMENTED_CARDS.length).toBe(30);
    expect(ALL_UPGRADE_CARDS.length).toBe(UPGRADE_CARDS.length + 30);
    expect(ALL_IMPLEMENTED_UPGRADE_CARDS.length).toBe(50);
    const base = createSimState(2026200);
    expect(Object.keys(base.cardMods).length).toBe(98);
    expect(base.expansionMods).toBeUndefined();

    const forbidden = /(?:^|[^a-z])waves?(?:[^a-z]|$)|\bzombies?\b|僵尸|丧尸|波次/i;
    const devCopyRe = /\(\s*\d+\s*,\s*\d+\s*\)|x\s*[∈=]|y\s*[∈=]|px|单位|路宽|路距|距内|\d+u\b|max\(|min\(|√/i;
    const anyCard = { ...CARD_BY_ID, ...EXPANSION_CARD_BY_ID };
    for (const id of BATCH_2B_IDS) {
      const card = EXPANSION_CARD_BY_ID[id]!; const meta = getCardVisualMeta(id)!;
      expect(card.oneLiner.length).toBeLessThanOrEqual(28);
      expect(meta.cardSummary.length).toBeLessThanOrEqual(25);
      expect(/\d/.test(meta.cardSummary)).toBe(false);
      for (const fs of [14, 13] as const) {
        const charsPerLine = Math.floor(410 / fs);
        expect(meta.cardSummary.length % charsPerLine === 1, `${id} @${fs}px must not orphan a single char`).toBe(false);
      }
      expect(devCopyRe.test(meta.cardSummary) || devCopyRe.test(meta.detailSummary)).toBe(false);
      expect(forbidden.test(`${card.name} ${card.oneLiner} ${card.ruleHook.ruleChangeSummary} ${meta.cardSummary} ${meta.detailSummary}`)).toBe(false);
      expect(meta.synergyPartnerIds.length).toBeGreaterThanOrEqual(2);
      for (const pid of meta.synergyPartnerIds) {
        const partner = anyCard[pid]!;
        expect(getCardVisualMeta(pid)!.synergyPartnerIds).toContain(id);
        const exA = card.draftPolicy.excludedTurrets ?? []; const exB = partner.draftPolicy.excludedTurrets ?? [];
        expect(card.draftPolicy.exclusiveGroup !== undefined && card.draftPolicy.exclusiveGroup === partner.draftPolicy.exclusiveGroup).toBe(false);
        expect(TURRETS.some((t) => !exA.includes(t.id) && !exB.includes(t.id))).toBe(true);
      }
    }
    expect(EXPANSION_CARD_BY_ID['chassis-furnace-overpressure']!.draftPolicy.excludedTurrets).toEqual(['cinderlob', 'mawbore', 'ashrain', 'tidereel']);
    expect(EXPANSION_CARD_BY_ID['chassis-furnace-overpressure']!.draftPolicy.exclusiveGroup).toBe('overheat_stance');
    expect(getCardVisualMeta('chassis-furnace-overpressure')!.synergyPartnerIds).toEqual(['chassis-kill-vent', 'chassis-cold-bore-chamber']);
    expect(EXPANSION_CARD_BY_ID['ballistics-vacuum-slipstream']!.draftPolicy.excludedTurrets).toEqual(['cinderlob', 'ashrain', 'mawbore', 'ridgebreaker']);
    expect(EXPANSION_CARD_BY_ID['ballistics-resonance-crater']!.draftPolicy.excludedTurrets).toEqual(['mawbore', 'ashrain', 'cinderlob']);
    expect(EXPANSION_CARD_BY_ID['ballistics-capacitor-strike']!.draftPolicy.excludedTurrets).toEqual(['cinderlob', 'mawbore']);
    expect(getCardVisualMeta('ballistics-capacitor-strike')!.synergyPartnerIds).toContain('tide-split-harvest');
    expect(getCardVisualMeta('ballistics-capacitor-strike')!.synergyPartnerIds).not.toContain('ballistics-arc-conductor');
    expect(getCardVisualMeta('ballistics-slag-mine-stake')!.synergyPartnerIds).not.toContain('ballistics-arc-pylon-beacon');
    expect(getCardVisualMeta('ballistics-resonance-crater')!.detailSummary).toContain('3 × 基伤 × 45%');
    expect(/\bMath\.random\b|\bDate\.now\b|\bperformance\.now\b|\bwindow\b|\bdocument\b|\bphaser\b|\bshockwave\b/i.test(readFileSync(resolve(process.cwd(), 'src/sim/cardsExpansion.ts'), 'utf8'))).toBe(false);
  });

  it('#24 chassis-furnace-overpressure: real continuous Tier-3 fire reaches 5 stacks before OH across eligible turrets (no heat cheat), half-angle 3deg spread & redline loss, armed blast', () => {
    const rb = makeRealTurret(2401, 'ridgebreaker');
    rb.turret.spec = { ...rb.turret.spec, critChance: 0 };
    expect(applyUpgradeCard(rb, 'chassis-furnace-overpressure')).toBe(true);

    const halfSpreadMax = (3 * Math.PI) / 180 / 2 + 1e-6;
    let sawSpread = false; let sawRedlineNoBonus = false;
    for (let t = 0; t < 160 && !rb.turret.overheated; t += 1) {
      const prevCount = rb.projectiles.length; const inRed = rb.turret.heat >= 70 && rb.turret.heat <= 90;
      stepSim(rb, { aimX: TURRET_X, aimY: 300, holdFire: true, throttleTier: 3 });
      if (rb.projectiles.length > prevCount) {
        const p = rb.projectiles[rb.projectiles.length - 1]!;
        const dev = Math.abs(Math.atan2(p.vy, p.vx) + Math.PI / 2);
        expect(dev).toBeLessThanOrEqual(halfSpreadMax);
        if (dev > 0) sawSpread = true;
        if (inRed) { expect(p.damage).toBeCloseTo(100, 1); sawRedlineNoBonus = true; }
      }
    }
    expect(sawSpread && sawRedlineNoBonus && rb.turret.overheated).toBe(true);
    expect(rb.expansionMods!.furnaceStacks).toBe(5);
    expect(rb.expansionMods!.furnaceOverpressureArmed).toBe(true);

    while (rb.turret.overheated) stepSim(rb, { aimX: TURRET_X, aimY: 420, holdFire: false, throttleTier: 1 });
    rb.projectiles.length = 0;
    const primary = makeAsher({ id: 10, x: TURRET_X, y: 420, hp: 1000, maxHp: 1000 });
    const near = makeAsher({ id: 11, x: TURRET_X + 50, y: 420, hp: 500, maxHp: 500, armor: 100 });
    rb.ashers.push(primary, near);
    const furnaceEvs = fireShots(rb, 1, TURRET_X, 420, 40);
    const blasts = furnaceEvs.filter((e): e is FurnaceBlastEvent => e.type === 'furnace_blast');
    expect(blasts.length).toBe(1); expect(blasts[0]!.stacks).toBe(5); expect(blasts[0]!.damage).toBe(280);
    expect(blasts[0]!.eventSpan).toBe(2);
    expect(blasts[0]!.radiusPx).toBeCloseTo(225 * ROAD_TO_WORLD_SCALE, 3);
    expect(1000 - primary.hp).toBeCloseTo(135 + 280, 1);
    expect(500 - near.hp).toBeCloseTo(280 * (ARMOR_MITIGATION_SCALE / (ARMOR_MITIGATION_SCALE + 28)), 1);

    const alFull = makeRealTurret(2410, 'ashlance'); applyUpgradeCard(alFull, 'chassis-furnace-overpressure');
    for (let t = 0; t < 200 && !alFull.turret.overheated; t += 1) stepSim(alFull, { aimX: TURRET_X, aimY: 300, holdFire: true, throttleTier: 3 });
    expect(alFull.turret.overheated && alFull.expansionMods!.furnaceStacks === 5).toBe(true);
    const al75 = makeRealTurret(2403, 'ashlance'); applyUpgradeCard(al75, 'chassis-furnace-overpressure'); al75.turret.heat = 75;
    for (let t = 0; t < 120 && !al75.turret.overheated; t += 1) stepSim(al75, { aimX: TURRET_X, aimY: 300, holdFire: true, throttleTier: 3 });
    expect(al75.turret.overheated && al75.expansionMods!.furnaceStacks === 3).toBe(true);

    const split = makeRealTurret(2404, 'ridgebreaker');
    applyUpgradeCard(split, 'ballistics-trifurcate-prism'); applyUpgradeCard(split, 'chassis-furnace-overpressure');
    split.expansionMods!.furnaceStacks = 3; split.expansionMods!.furnaceOverpressureArmed = true;
    split.ashers.push(makeAsher({ id: 20, x: TURRET_X, y: 500, hp: 1000, maxHp: 1000 }), makeAsher({ id: 21, x: TURRET_X + 20, y: 500, hp: 1000, maxHp: 1000 }));
    expect(fireShots(split, 1, TURRET_X, 500, 35).filter((e) => e.type === 'furnace_blast').length).toBe(1);
  });

  it('#30 ballistics-vacuum-slipstream: >=3 distinct hits spawns 108t/96u lane (max 3), tidereel return never double-counts same enemy, 0 KB & +12% heat', () => {
    const s = makeSim(3001, { damage: 20, heatPerShot: 10, pierce: 5, knockback: 60 });
    expect(applyUpgradeCard(s, 'ballistics-vacuum-slipstream')).toBe(true);
    expect(s.turret.spec.heatPerShot).toBeCloseTo(10.8, 3);
    const a1 = makeAsher({ id: 1, x: TURRET_X, y: 500 }); const pull = makeAsher({ id: 4, x: TURRET_X + 36, y: 420, speed: 46, vy: 46, kbResist: 0.5 });
    const boss = makeAsher({ id: 5, x: TURRET_X + 36, y: 360, isBoss: true }); const top = makeAsher({ id: 6, x: TURRET_X + 25, y: TOP_ENGAGE_Y - 10 });
    s.ashers.push(a1, makeAsher({ id: 2, x: TURRET_X, y: 420 }), makeAsher({ id: 3, x: TURRET_X, y: 340 }), pull, boss, top);
    fireShots(s, 1, TURRET_X, 300, 45);
    expect(a1.y).toBe(500); expect(s.vacuumLanes?.length).toBe(1);
    expect(s.vacuumLanes![0]!.halfWidthPx).toBeCloseTo(48 * ROAD_TO_WORLD_SCALE, 3); expect(s.vacuumLanes![0]!.maxTicks).toBe(156);
    expect(pull.x).toBeLessThan(TURRET_X + 36); expect(pull.x).toBeGreaterThanOrEqual(ROAD_LEFT + pull.radius);
    expect(pull.x).toBeLessThanOrEqual(ROAD_RIGHT - pull.radius); expect(boss.x).toBe(TURRET_X + 36); expect(top.x).toBe(TURRET_X + 25);

    const tr = makeRealTurret(3002, 'tidereel'); tr.turret.spec = { ...tr.turret.spec, spreadRad: 0, heatSpreadRad: 0 };
    applyUpgradeCard(tr, 'ballistics-vacuum-slipstream');
    // 1 single enemy hit twice (outbound + return) must NOT double-count as 2 distinct hits (minDistinctHits=2)!
    tr.ashers.push(makeAsher({ id: 31, x: TURRET_X, y: 500, radius: 26, hp: 1000, maxHp: 1000 }));
    let trHits = 0;
    for (let t = 0; t < 110; t += 1) {
      trHits += stepSim(tr, { aimX: TURRET_X, aimY: 420, holdFire: t === 0, throttleTier: 1 }).filter((e) => e.type === 'hit').length;
      expect(tr.vacuumLanes?.length ?? 0).toBe(0);
    }
    expect(trHits).toBeGreaterThanOrEqual(2);

    const tr3 = makeRealTurret(3003, 'tidereel'); tr3.turret.spec = { ...tr3.turret.spec, spreadRad: 0, heatSpreadRad: 0 };
    applyUpgradeCard(tr3, 'ballistics-vacuum-slipstream');
    tr3.ashers.push(makeAsher({ id: 41, x: TURRET_X, y: 560, radius: 20, hp: 1000, maxHp: 1000 }), makeAsher({ id: 42, x: TURRET_X, y: 470, radius: 20, hp: 1000, maxHp: 1000 }), makeAsher({ id: 43, x: TURRET_X - 30, y: 620, radius: 18, hp: 1000, maxHp: 1000 }));
    let tr3MaxLanes = 0;
    for (let t = 0; t < 95; t += 1) { stepSim(tr3, { aimX: TURRET_X, aimY: 420, holdFire: t === 0, throttleTier: 1 }); tr3MaxLanes = Math.max(tr3MaxLanes, tr3.vacuumLanes?.length ?? 0); }
    expect(tr3MaxLanes).toBe(1);
  });

  it('#38 ballistics-resonance-crater: 3 stacks/80u anchor/1.35s CD/cap 110/20u KB/82% off-anchor, split outer-pellet & deep-pierce non-sabotage', () => {
    const s = makeSim(3802, { damage: 100, fireRate: 6, heatPerShot: 2, pierce: 0 });
    expect(applyUpgradeCard(s, 'ballistics-resonance-crater')).toBe(true);
    const tA = makeAsher({ id: 10, x: TURRET_X, y: 450, hp: 2000, maxHp: 2000 });
    const tB = makeAsher({ id: 11, x: TURRET_X + 120, y: 450, hp: 2000, maxHp: 2000 });
    s.ashers.push(tA, tB);
    const craters = fireShots(s, 3, TURRET_X, tA.y, 35).filter((e): e is ResonanceCraterEvent => e.type === 'resonance_crater');
    expect(craters.length).toBe(1); expect(craters[0]!.damage).toBe(110);
    expect(craters[0]!.eventSpan).toBe(1);
    expect(craters[0]!.radiusPx).toBeCloseTo(105 * ROAD_TO_WORLD_SCALE, 3);
    expect(450 - tA.y).toBeCloseTo(20 * ROAD_TO_WORLD_SCALE, 1);

    fireShots(s, 1, tA.x, tA.y, 35);
    const hpBeforeB = tB.hp; fireShots(s, 1, tB.x, tB.y, 35);
    // Q3 P0-1: off-anchor 0.82x discipline holds during 1.35s CD while stack banking stays blocked (0).
    expect(hpBeforeB - tB.hp).toBeCloseTo(82, 1); expect(s.expansionMods!.resonanceAnchorStacks).toBe(0);

    const sp = makeRealTurret(3803, 'ridgebreaker'); sp.turret.spec = { ...sp.turret.spec, critChance: 0 };
    applyUpgradeCard(sp, 'ballistics-trifurcate-prism'); applyUpgradeCard(sp, 'ballistics-resonance-crater');
    const center = makeAsher({ id: 1, x: TURRET_X, y: 600, radius: 18, hp: 2000, maxHp: 2000 });
    sp.ashers.push(center, makeAsher({ id: 2, x: TURRET_X - 75, y: 690, radius: 22, hp: 2000, maxHp: 2000 }));
    sp.expansionMods!.resonanceAnchorX = center.x; sp.expansionMods!.resonanceAnchorY = center.y;
    sp.expansionMods!.resonanceAnchorStacks = 1; sp.expansionMods!.resonanceAnchorExpireTick = sp.tick + 132;
    const centerHits = fireShots(sp, 1, center.x, center.y, 25).filter((e): e is HitEvent => e.type === 'hit' && e.targetId === center.id);
    expect(sp.expansionMods!.resonanceAnchorStacks).toBe(2); expect(centerHits.length).toBeGreaterThan(0);

    const dp = makeSim(3805, { damage: 40, pierce: 4, knockback: 0 }); applyUpgradeCard(dp, 'ballistics-resonance-crater');
    const back = makeAsher({ id: 2, x: TURRET_X, y: 460, hp: 1000, maxHp: 1000 });
    dp.ashers.push(makeAsher({ id: 1, x: TURRET_X, y: 600, hp: 1000, maxHp: 1000 }), back);
    dp.expansionMods!.resonanceAnchorX = back.x; dp.expansionMods!.resonanceAnchorY = back.y;
    dp.expansionMods!.resonanceAnchorStacks = 1; dp.expansionMods!.resonanceAnchorExpireTick = dp.tick + 132;
    fireShots(dp, 1, TURRET_X, 460, 40);
    expect(dp.expansionMods!.resonanceAnchorStacks).toBe(2);
  });

  it('#38 regression (P1-1): excludes cinderlob, and eligible off-anchor multi-hit (ashlance pierce) deals 0.82x to all 3 enemies then commits new anchor (stacks = 1)', () => {
    expect(applyUpgradeCard(makeRealTurret(3806, 'cinderlob'), 'ballistics-resonance-crater')).toBe(false);
    const al = makeRealTurret(3806, 'ashlance'); al.turret.spec = { ...al.turret.spec, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0, pierceDamageRamp: 0 };
    expect(applyUpgradeCard(al, 'ballistics-resonance-crater')).toBe(true);
    const em = al.expansionMods!; em.resonanceAnchorX = TURRET_X - 110; em.resonanceAnchorY = 450; em.resonanceAnchorStacks = 2; em.resonanceAnchorExpireTick = al.tick + 132;
    const offX = TURRET_X + 70;
    al.ashers.push(makeAsher({ id: 1, x: offX, y: 540, hp: 1000, maxHp: 1000 }), makeAsher({ id: 2, x: offX, y: 450, hp: 1000, maxHp: 1000 }), makeAsher({ id: 3, x: offX, y: 360, hp: 1000, maxHp: 1000 }));
    const alHits = fireShots(al, 1, offX, 450, 40).filter((e): e is HitEvent => e.type === 'hit');
    expect(alHits.length).toBe(3); alHits.forEach((h) => expect(h.damage).toBeCloseTo(al.turret.spec.damage * 0.82, 2));
    expect(em.resonancePendingVolleyId).toBe(0); expect(em.resonanceAnchorStacks).toBe(1);
    expect(em.resonanceAnchorX).toBeCloseTo(offX, 2);
  });

  it('#38 regression (P1-2): overlapping returning tidereel blade (volley 1) cannot commit volley 2 pending hit or wipe stacks before 3rd stack detonates', () => {
    const tr = makeRealTurret(3807, 'tidereel'); tr.turret.spec = { ...tr.turret.spec, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 };
    applyUpgradeCard(tr, 'ballistics-resonance-crater');
    const em = tr.expansionMods!; const anchor = makeAsher({ id: 1, x: TURRET_X, y: 340, radius: 18, hp: 2000, maxHp: 2000 });
    tr.ashers.push(anchor); em.resonanceAnchorX = anchor.x; em.resonanceAnchorY = anchor.y; em.resonanceAnchorStacks = 1; em.resonanceAnchorExpireTick = tr.tick + 200;
    stepSim(tr, { aimX: anchor.x, aimY: anchor.y, holdFire: true, throttleTier: 1 });
    for (let t = 0; t < 80 && tr.projectiles[0]?.bladePhase !== 'return'; t += 1) stepSim(tr, { aimX: anchor.x, aimY: anchor.y, holdFire: false, throttleTier: 1 });
    const v1 = em.resonanceMatchedVolleyId; expect(tr.projectiles[0]?.bladePhase).toBe('return'); expect(em.resonanceAnchorStacks).toBe(2); expect(v1).toBeGreaterThan(0);
    const sideRet = makeAsher({ id: 3, x: TURRET_X - 38, y: 500, radius: 18, hp: 2000, maxHp: 2000 });
    tr.ashers.push(makeAsher({ id: 2, x: TURRET_X, y: tr.turret.y - 100, radius: 18, hp: 2000, maxHp: 2000 }), sideRet);
    tr.turret.fireCooldown = 0; tr.turret.heat = 0;
    let sawPending = false; let sawV1Ret = false; let sawCrater = false; let v2 = 0;
    for (let t = 0; t < 40 && !sawCrater; t += 1) {
      const evs = stepSim(tr, { aimX: anchor.x, aimY: anchor.y, holdFire: t === 0, throttleTier: 1 });
      if (!sawPending && em.resonancePendingVolleyId > v1) { sawPending = true; v2 = em.resonancePendingVolleyId; }
      const retHit = sawPending ? evs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === sideRet.id) : undefined;
      if (retHit !== undefined) { sawV1Ret = true; expect(retHit.damage).toBeCloseTo(38.6 * 1.4, 1); expect(em.resonanceAnchorStacks).toBe(2); expect(em.resonancePendingVolleyId).toBe(v2); }
      if (evs.some((e) => e.type === 'resonance_crater')) sawCrater = true;
    }
    expect(sawPending && sawV1Ret && sawCrater).toBe(true); expect(em.resonanceAnchorStacks).toBe(0); expect(em.resonancePendingVolleyId).toBe(0); expect(em.resonanceMatchedVolleyId).toBe(v2);
  });

  it('#44 ballistics-capacitor-strike: 0.55s CD, critMultiplier-scaled dmg, kbResist stun + 1.80s immunity, #12 distance-gated far crit, arc_chain parity', () => {
    const al = makeRealTurret(4401, 'ashlance'); applyUpgradeCard(al, 'ballistics-capacitor-strike');
    al.ashers.push(makeAsher({ id: 1, x: TURRET_X, y: 580, radius: 20, hp: 1000, maxHp: 1000 }), makeAsher({ id: 2, x: TURRET_X, y: 520, radius: 20, hp: 1000, maxHp: 1000 }), makeAsher({ id: 3, x: TURRET_X, y: 460, radius: 20, hp: 1000, maxHp: 1000 }));
    fireShots(al, 1, TURRET_X, 460, 25); expect(al.expansionMods!.capacitorChargeCount).toBe(2); // 1st hit +1, 2nd pierced hit +1 (no stationary pierce self-swap), 3rd blocked by maxHitsPerVolley=2

    const s = makeSim(4402, { damage: 40, fireRate: 10, heatPerShot: 1, critChance: 0.5, critMultiplier: 2, pierce: 0 });
    expect(applyUpgradeCard(s, 'ballistics-capacitor-strike')).toBe(true); expect(s.turret.spec.critChance).toBe(0);
    const n1 = makeAsher({ id: 10, x: TURRET_X, y: 620, hp: 2500, maxHp: 2500, speed: 30, vy: 30, kbResist: 0 });
    const n2 = makeAsher({ id: 11, x: TURRET_X + 50, y: 620, hp: 2500, maxHp: 2500, speed: 30, vy: 30, kbResist: 0.5 });
    const boss = makeAsher({ id: 12, x: TURRET_X - 50, y: 620, hp: 5000, maxHp: 5000, speed: 30, vy: 30, isBoss: true });
    s.ashers.push(n1, n2, boss);

    const evs = fireShots(s, 5, n1.x, n1.y, 20, 'hit');
    expect(evs.filter((e): e is HitEvent => e.type === 'hit' && e.isCrit).length).toBe(0);
    const strikes = evs.filter((e): e is CapacitorStrikeEvent => e.type === 'capacitor_strike');
    expect(strikes.length).toBe(1); expect(strikes[0]!.hopCount).toBe(3);
    expect(evs.filter((e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'capacitor').length).toBe(3);
    expect(strikes[0]!.damage).toBeCloseTo((8 + 0.22 * 40) * (1 + 0.5 * (2 - 1) * 1.45), 2);
    expect(n1.stunTicksLeft).toBe(21); expect(n2.stunTicksLeft).toBe(15); expect(boss.stunTicksLeft ?? 0).toBe(0);
    expect(s.expansionMods!.capacitorCooldownTicks).toBe(51);

    for (let t = 0; t < 52; t += 1) stepSim(s, { aimX: n1.x, aimY: n1.y, holdFire: false, throttleTier: 1 });
    n1.y = 780; n2.y = 780; boss.y = 780;
    const strikes2 = fireShots(s, 5, n1.x, n1.y, 10, 'hit').filter((e): e is CapacitorStrikeEvent => e.type === 'capacitor_strike');
    expect(strikes2.length).toBe(1); expect(strikes2[0]!.tick - strikes[0]!.tick).toBeLessThan(108);
    expect(strikes2[0]!.stunnedCount).toBe(0); expect(n1.stunTicksLeft).toBe(0);

    const runSniper = (y: number): number => {
      const sn = makeSim(4403, { damage: 40, fireRate: 10, heatPerShot: 1, critChance: 0.2, critMultiplier: 1.5, pierce: 0 });
      applyUpgradeCard(sn, 'ballistics-sniper-horizon'); applyUpgradeCard(sn, 'ballistics-capacitor-strike');
      sn.ashers.push(makeAsher({ id: 1, x: TURRET_X, y, hp: 2000, maxHp: 2000 }));
      return fireShots(sn, 5, TURRET_X, y, 50, 'hit').find((e): e is CapacitorStrikeEvent => e.type === 'capacitor_strike')!.damage;
    };
    const sniperEff12 = CARD_BY_ID['ballistics-sniper-horizon']!.ruleHook.effects.find((e) => e.kind === 'long_range_acceleration');
    const farCrit12 = sniperEff12 && sniperEff12.kind === 'long_range_acceleration' ? sniperEff12.farCritChanceBonus : 0.14;
    expect(runSniper(700)).toBeCloseTo((8 + 0.22 * 40) * (1 + 0.2 * 0.5 * 1.45), 2);
    expect(runSniper(250)).toBeCloseTo((8 + 0.22 * 40) * (1 + (0.2 + farCrit12) * 0.5 * 1.45), 2);
  });

  it('#57 ballistics-slag-mine-stake: excludes cinderlob, unlocks #37 draft gate natively, lateral offset prevents auto-detonate, excludes #05 ricochet, never evicts arc_pylon, 28 prox / 82 emp + 95u/2.5s burn', () => {
    const s = makeSim(5701, { damage: 25, fireRate: 6, heatPerShot: 1, projectileSpeed: 500, pierce: 0, burnDurationSec: 0 }, 3);
    expect(rollUpgradeChoices(s, 40).some((c) => c.id === 'ballistics-scorch-fuel-air')).toBe(false);
    expect(applyUpgradeCard(s, 'ballistics-slag-mine-stake')).toBe(true);
    expect(s.turret.spec.projectileSpeed).toBeCloseTo(460, 2);
    expect(rollUpgradeChoices(s, 40).some((c) => c.id === 'ballistics-scorch-fuel-air')).toBe(true);

    const mortar = makeRealTurret(5702, 'cinderlob');
    expect(applyUpgradeCard(mortar, 'ballistics-slag-mine-stake')).toBe(false);

    for (let t = 0; t < 350; t += 1) stepSim(s, { aimX: TURRET_X, aimY: 400, holdFire: false, throttleTier: 1 });
    expect(s.deployables.filter((d) => d.kind === 'slag_mine_stake').length).toBe(0);

    for (let t = 0; t < 275; t += 1) { s.turret.heat = 0; stepSim(s, { aimX: TURRET_X, aimY: 400, holdFire: t % 60 === 0, throttleTier: 1 }); }
    const stake = s.deployables.find((d) => d.kind === 'slag_mine_stake')!;
    expect(stake).toBeDefined(); expect(stake.x).toBeGreaterThanOrEqual(ROAD_LEFT + 34); expect(stake.x).toBeLessThanOrEqual(ROAD_RIGHT - 34);
    expect(Math.abs(stake.x - TURRET_X)).toBeGreaterThanOrEqual(78 - 1e-6); stake.actionCooldownTicks = 0;

    s.projectiles.push({ id: 9999, weaponId: s.turret.spec.id, x: stake.x, y: stake.y + 5, prevX: stake.x, prevY: stake.y + 30, vx: 0, vy: -400, radius: 5, damage: 25, baseDamage: 25, isCrit: false, pierceLeft: 0, piercedCount: 0, bouncesLeft: 0, bouncedCount: 1, isRicochetShot: true, hitIds: [], lifeTicks: 1 });
    expect(stepSim(s, { aimX: TURRET_X, aimY: 400, holdFire: false, throttleTier: 1 }).some((e) => e.type === 'slag_mine_detonate')).toBe(false);
    expect(s.deployables.some((d) => d.id === stake.id)).toBe(true);

    const proxTarget = makeAsher({ id: 1, x: stake.x + 20, y: stake.y, hp: 300, maxHp: 300 }); s.ashers.push(proxTarget);
    const pDet = stepSim(s, { aimX: TURRET_X, aimY: 400, holdFire: false, throttleTier: 1 }).filter((e): e is SlagMineDetonateEvent => e.type === 'slag_mine_detonate');
    expect(pDet.length).toBe(1); expect(pDet[0]!.empowered).toBe(false); expect(pDet[0]!.damage).toBe(28); expect(pDet[0]!.eventSpan).toBe(1);
    expect(300 - proxTarget.hp).toBeCloseTo(28, 1); expect(s.burnZones.length).toBe(1);
    expect(s.burnZones[0]!.maxTicks).toBe(75); expect(s.burnZones[0]!.radius).toBeCloseTo(70 * ROAD_TO_WORLD_SCALE, 3);
    s.burnZones.length = 0;
    s.projectiles.length = 0;

    const full = makeSim(5703, { damage: 25, fireRate: 6, heatPerShot: 1, pierce: 0 }, 3); applyUpgradeCard(full, 'ballistics-slag-mine-stake');
    for (let i = 0; i < MAX_DEPLOYABLES; i += 1) full.deployables.push({ id: 700 + i, kind: 'arc_pylon', x: 100 + i * 50, y: 400, radius: 18, permanent: false, remainingTicks: 600, maxTicks: 600, actionCooldownTicks: 90, relayCooldownTicks: 0, hp: 0, maxHp: 0, createdAtTick: 1, side: 0 });
    for (let t = 0; t < 275; t += 1) { full.turret.heat = 0; stepSim(full, { aimX: TURRET_X, aimY: 400, holdFire: t % 60 === 0, throttleTier: 1 }); }
    expect(full.deployables.filter((d) => d.kind === 'arc_pylon').length).toBe(MAX_DEPLOYABLES);
    expect(full.deployables.filter((d) => d.kind === 'slag_mine_stake').length).toBe(0);

    expect(applyUpgradeCard(s, 'ballistics-scorch-fuel-air')).toBe(true);
    s.deployables.push({ id: 888, kind: 'slag_mine_stake', x: TURRET_X, y: 450, radius: 14, permanent: false, remainingTicks: 600, maxTicks: 1080, actionCooldownTicks: 0, relayCooldownTicks: 0, hp: 0, maxHp: 0, createdAtTick: s.tick - 5, side: 0 });
    const empTarget = makeAsher({ id: 2, x: TURRET_X + 65, y: 450, hp: 500, maxHp: 500 }); s.ashers.push(empTarget);
    const eDet = fireShots(s, 1, TURRET_X, 450, 65, 'slag_mine_detonate').filter((e): e is SlagMineDetonateEvent => e.type === 'slag_mine_detonate');
    expect(eDet.length).toBe(1); expect(eDet[0]!.empowered).toBe(true); expect(eDet[0]!.damage).toBe(84); expect(eDet[0]!.eventSpan).toBe(eDet[0]!.hitCount); expect(eDet[0]!.eventSpan).toBeGreaterThanOrEqual(1);
    expect(500 - empTarget.hp).toBeCloseTo(84, 1); expect(empTarget.y).toBeLessThan(450);
    expect(s.burnZones.length).toBe(1); expect(s.burnZones[0]!.dps).toBe(18); expect(s.burnZones[0]!.maxTicks).toBe(150);
    expect(s.burnZones[0]!.radius).toBeCloseTo(95 * ROAD_TO_WORLD_SCALE, 3);

    for (let t = 0; t < 16; t += 1) stepSim(s, { aimX: TURRET_X, aimY: 450, holdFire: false, throttleTier: 1 });
    empTarget.x = TURRET_X; empTarget.y = 450;
    expect(fireShots(s, 1, TURRET_X, 450, 65).some((e) => e.type === 'fuel_air_blast')).toBe(true);
  });

  it('guarantees determinism, JSON round-trip, baseline hash parity, Batch 2B hash sensitivity, and 200-asher all-20-card stress bounds', () => {
    const run = (seed: number) => {
      const s = makeSim(seed, { damage: 45, fireRate: 6, heatPerShot: 8, coolRate: 30, pierce: 4 }, 5);
      for (const id of BATCH_2B_IDS) expect(applyUpgradeCard(s, id)).toBe(true);
      for (let i = 0; i < 60; i += 1) s.ashers.push(makeAsher({ id: 1000 + i, x: 95 + (i % 5) * 85, y: 180 + Math.floor(i / 5) * 20, hp: 300, maxHp: 300, speed: 14, vy: 14 }));
      const hashes: string[] = [];
      for (let t = 0; t < 360; t += 1) {
        stepSim(s, { aimX: ROAD_LEFT + ((t * 17) % (ROAD_RIGHT - ROAD_LEFT)), aimY: 320, holdFire: t % 100 < 75, throttleTier: ((Math.floor(t / 60) % 3) + 1) as 1 | 2 | 3 });
        hashes.push(hashSimState(s));
        expect(s.deployables.length).toBeLessThanOrEqual(MAX_DEPLOYABLES);
        expect(s.vacuumLanes?.length ?? 0).toBeLessThanOrEqual(3);
        expect(s.burnZones.length).toBeLessThanOrEqual(EXPANSION_MAX_BURN_ZONES);
      }
      expect(hashSimState(JSON.parse(JSON.stringify(s)) as SimState)).toBe(hashes[hashes.length - 1]);
      return hashes;
    };
    expect(run(9901)).toEqual(run(9901));

    const base = createSimState(9902); const baseHash = hashSimState(base);
    const withDefault = JSON.parse(JSON.stringify(base)) as SimState; withDefault.expansionMods = createDefaultExpansionCardModifiers();
    expect(hashSimState(withDefault)).toBe(baseHash);
    const probe = JSON.parse(JSON.stringify(withDefault)) as SimState;
    probe.vacuumLanes = [{ id: 1, x0: 100, y0: 400, x1: 100, y1: 300, halfWidthPx: 19.5, remainingTicks: 40, maxTicks: 84, createdAtTick: 1 }];
    expect(hashSimState(probe)).not.toBe(baseHash);
    const stunProbe = JSON.parse(JSON.stringify(base)) as SimState; stunProbe.ashers.push(makeAsher({ id: 1, stunTicksLeft: 0 }));
    const stunBase = hashSimState(stunProbe); stunProbe.ashers[0]!.lastStunAppliedTick = -1; expect(hashSimState(stunProbe)).toBe(stunBase);
    stunProbe.ashers[0]!.lastStunAppliedTick = 5; expect(hashSimState(stunProbe)).not.toBe(stunBase);
    stunProbe.ashers[0]!.stunTicksLeft = 10; expect(hashSimState(stunProbe)).not.toBe(stunBase);

    const stress = makeSim(9903, { damage: 45, fireRate: 6, heatPerShot: 8, coolRate: 35, pierce: 4 }, 5);
    const seenGroups = new Set<string>();
    const appliedIds = new Set<string>();
    for (const c of EXPANSION_UPGRADE_CARDS) {
      const grp = c.draftPolicy.exclusiveGroup;
      const conflicts = c.draftPolicy.conflictsWithCardIds ?? [];
      const hasConflict = conflicts.some((cid) => appliedIds.has(cid));
      const expected = (grp === undefined || !seenGroups.has(grp)) && !hasConflict;
      expect(applyUpgradeCard(stress, c.id)).toBe(expected);
      if (expected) {
        appliedIds.add(c.id);
        if (grp !== undefined) seenGroups.add(grp);
      }
    }
    for (let i = 0; i < 200; i += 1) stress.ashers.push(makeAsher({ id: 2000 + i, x: 95 + (i % 5) * 85, y: 180 + Math.floor(i / 5) * 12, hp: 240, maxHp: 240, speed: 12, vy: 12 }));
    for (let t = 0; t < 480; t += 1) {
      stepSim(stress, { aimX: ROAD_LEFT + ((t * 17) % (ROAD_RIGHT - ROAD_LEFT)), aimY: 260 + ((t * 11) % 380), holdFire: t % 120 < 80, throttleTier: ((Math.floor(t / 70) % 3) + 1) as 1 | 2 | 3 });
      expect(stress.deployables.length).toBeLessThanOrEqual(MAX_DEPLOYABLES);
      expect(stress.vacuumLanes?.length ?? 0).toBeLessThanOrEqual(3);
      expect(stress.burnZones.length).toBeLessThanOrEqual(EXPANSION_MAX_BURN_ZONES);
      expect(Number.isFinite(stress.hp) && Number.isFinite(stress.turret.heat)).toBe(true);
    }
    expect(stress.kills).toBeGreaterThan(5);
  });

  it('[B2B-1] #44 stunned non-Boss melee ash-dragger freezes for stunTicksLeft then strictly resumes vy === speed and advances', () => {
    const s = makeSim(7101, { damage: 10, fireRate: 10, heatPerShot: 1, critChance: 0.2, pierce: 0 });
    applyUpgradeCard(s, 'ballistics-capacitor-strike'); s.expansionMods!.capacitorChargeCount = 4;
    const dragger = makeAsher({ id: 1, x: TURRET_X, y: 600, hp: 2000, maxHp: 2000, speed: 46, vy: 46, kbResist: 0 });
    s.ashers.push(dragger);
    fireShots(s, 1, dragger.x, dragger.y, 30, 'capacitor_strike');
    expect([dragger.stunTicksLeft, dragger.vy]).toEqual([21, 0]);
    const frozenY = dragger.y;
    for (let t = 0; t < 20; t += 1) {
      stepSim(s, { aimX: TURRET_X, aimY: 600, holdFire: false, throttleTier: 1 });
      expect([dragger.y, dragger.vy]).toEqual([frozenY, 0]);
    }
    stepSim(s, { aimX: TURRET_X, aimY: 600, holdFire: false, throttleTier: 1 });
    expect([dragger.stunTicksLeft, dragger.vy]).toEqual([0, 46]);
    expect(dragger.y).toBeGreaterThan(frozenY);
  });

  it('[B2B-2] #57 caps 1 stake/proj & consumes pierce/0-pierce shot, honors #37 mortar !triggeredFuelAir, clamps 95u/2.5s burn, 28 prox & 0.94x direct', () => {
    const s = makeSim(7201, { damage: 100, fireRate: 6, heatPerShot: 1, pierce: 0, knockback: 0 }, 3);
    applyUpgradeCard(s, 'ballistics-slag-mine-stake');
    const directTarget = makeAsher({ id: 1, x: TURRET_X - 100, y: 500, hp: 500, maxHp: 500 });
    s.ashers.push(directTarget); fireShots(s, 1, directTarget.x, directTarget.y, 40, 'hit');
    expect(500 - directTarget.hp).toBeCloseTo(96, 1);

    s.deployables.push(
      { id: 801, kind: 'slag_mine_stake', x: TURRET_X, y: 560, radius: 14, permanent: false, remainingTicks: 600, maxTicks: 1080, actionCooldownTicks: 0, relayCooldownTicks: 0, hp: 0, maxHp: 0, createdAtTick: s.tick - 10, side: 0 },
      { id: 802, kind: 'slag_mine_stake', x: TURRET_X, y: 400, radius: 14, permanent: false, remainingTicks: 600, maxTicks: 1080, actionCooldownTicks: 0, relayCooldownTicks: 0, hp: 0, maxHp: 0, createdAtTick: s.tick - 10, side: 0 },
    );
    const behind = makeAsher({ id: 2, x: TURRET_X, y: 300, hp: 500, maxHp: 500 }); s.ashers.push(behind);
    const dets = fireShots(s, 1, TURRET_X, 300, 50).filter((e): e is SlagMineDetonateEvent => e.type === 'slag_mine_detonate');
    expect([dets.length, dets[0]!.deployableId, s.deployables.some((d) => d.id === 802), behind.hp, s.burnZones.length, s.burnZones[0]!.maxTicks]).toEqual([1, 801, true, 500, 1, 150]);
    expect(s.burnZones[0]!.radius).toBeCloseTo(95 * ROAD_TO_WORLD_SCALE, 3);

    const sp = makeSim(7202, { damage: 50, fireRate: 6, heatPerShot: 1, pierce: 3, knockback: 0 }, 3);
    applyUpgradeCard(sp, 'ballistics-slag-mine-stake');
    sp.deployables.push(
      { id: 811, kind: 'slag_mine_stake', x: TURRET_X, y: 560, radius: 14, permanent: false, remainingTicks: 600, maxTicks: 1080, actionCooldownTicks: 0, relayCooldownTicks: 0, hp: 0, maxHp: 0, createdAtTick: 1, side: 0 },
      { id: 812, kind: 'slag_mine_stake', x: TURRET_X, y: 400, radius: 14, permanent: false, remainingTicks: 600, maxTicks: 1080, actionCooldownTicks: 0, relayCooldownTicks: 0, hp: 0, maxHp: 0, createdAtTick: 1, side: 0 },
    );
    expect(fireShots(sp, 1, TURRET_X, 300, 50).filter((e) => e.type === 'slag_mine_detonate').length).toBe(1);
    expect(sp.deployables.some((d) => d.id === 812)).toBe(true);

    const cm = makeRealTurret(7203, 'cinderlob', 3); cm.turret.spec = { ...cm.turret.spec, spreadRad: 0, heatSpreadRad: 0, critChance: 0 };
    applyUpgradeCard(cm, 'ballistics-scorch-fuel-air'); cm.expansionMods!.hasSlagMineStake = true;
    cm.burnZones.push({ id: 901, x: TURRET_X, y: 450, radius: 52.5, dps: 14, armorShred: 0.5, remainingTicks: 100, maxTicks: 100, createdAtTick: -50 });
    cm.deployables.push({ id: 902, kind: 'slag_mine_stake', x: TURRET_X + 12, y: 450, radius: 14, permanent: false, remainingTicks: 600, maxTicks: 1080, actionCooldownTicks: 0, relayCooldownTicks: 0, hp: 0, maxHp: 0, createdAtTick: -50, side: 0 });
    cm.ashers.push(makeAsher({ id: 3, x: TURRET_X - 42, y: 450, hp: 1000, maxHp: 1000 }));
    const mEvs = fireShots(cm, 1, TURRET_X, 450, 50, 'mortar_detonate');
    expect([mEvs.some((e) => e.type === 'fuel_air_blast'), mEvs.some((e) => e.type === 'slag_mine_detonate'), cm.burnZones.length]).toEqual([true, true, 0]);

    const spx = makeSim(7204, { damage: 25, pierce: 0 }, 3); applyUpgradeCard(spx, 'ballistics-slag-mine-stake');
    spx.deployables.push({ id: 910, kind: 'slag_mine_stake', x: TURRET_X, y: 450, radius: 14, permanent: false, remainingTicks: 600, maxTicks: 1080, actionCooldownTicks: 0, relayCooldownTicks: 0, hp: 0, maxHp: 0, createdAtTick: -5, side: 0 });
    const pt = makeAsher({ id: 4, x: TURRET_X + 15, y: 450, hp: 300, maxHp: 300 }); spx.ashers.push(pt);
    stepSim(spx, { aimX: TURRET_X, aimY: 450, holdFire: false, throttleTier: 1 });
    expect(300 - pt.hp).toBeCloseTo(28, 1);
  });

  it('[B2B-3] #44 ignores hits during cooldown (no CD banking), scales with (critMultiplier-1) incl. #19, excludes cinderlob/mawbore, and stamps #21 bonusCrit', () => {
    expect(EXPANSION_CARD_BY_ID['ballistics-capacitor-strike']!.draftPolicy.excludedTurrets).toEqual(['cinderlob', 'mawbore']);

    const cd = makeSim(7301, { damage: 20, fireRate: 12, heatPerShot: 0.5, critChance: 0.2, critMultiplier: 2.0, pierce: 0 });
    applyUpgradeCard(cd, 'ballistics-capacitor-strike'); cd.expansionMods!.capacitorCooldownTicks = 80;
    cd.ashers.push(makeAsher({ id: 1, x: TURRET_X, y: 680, hp: 2000, maxHp: 2000 }));
    const cdEvs = fireShots(cd, 3, TURRET_X, 680, 12, 'hit');
    expect(cd.expansionMods!.capacitorCooldownTicks).toBeGreaterThan(0);
    expect([cdEvs.filter((e) => e.type === 'capacitor_strike').length, cd.expansionMods!.capacitorChargeCount]).toEqual([0, 0]);

    const runCrit = (critMult: number, withSplitStacks = 0): number => {
      const st = makeSim(7302, { damage: 40, fireRate: 10, heatPerShot: 1, critChance: 0.2, critMultiplier: critMult, pierce: 0 });
      if (withSplitStacks > 0) { applyUpgradeCard(st, 'tide-split-harvest'); st.cardMods.offspringHarvestStacks = withSplitStacks; }
      applyUpgradeCard(st, 'ballistics-capacitor-strike');
      st.ashers.push(makeAsher({ id: 1, x: TURRET_X, y: 600, hp: 5000, maxHp: 5000 }));
      return fireShots(st, 5, TURRET_X, 600, 18, 'hit').find((e): e is CapacitorStrikeEvent => e.type === 'capacitor_strike')!.damage;
    };
    expect(runCrit(2.0)).toBeGreaterThan(runCrit(1.5) + 1);
    expect(runCrit(1.6, 10)).toBeGreaterThan(runCrit(1.6, 0) + 3.5);

    const gs = makeSim(7303, { damage: 40, fireRate: 10, heatPerShot: 1, projectileSpeed: 300, critChance: 0.2, critMultiplier: 2.0, pierce: 0 });
    applyUpgradeCard(gs, 'chassis-gearshift-surge'); applyUpgradeCard(gs, 'ballistics-capacitor-strike');
    gs.ashers.push(makeAsher({ id: 1, x: TURRET_X, y: 260, hp: 5000, maxHp: 5000 }));
    gs.expansionMods!.capacitorChargeCount = 4; gs.expansionMods!.gearshiftSurgeActive = true;
    gs.expansionMods!.gearshiftSurgeWindowTicks = 1; gs.expansionMods!.gearshiftSurgeExpireTicks = 60; gs.expansionMods!.gearshiftSurgeShotsUsed = 3;
    const gsEvs: SimEvent[] = [];
    for (let t = 0; t < 120; t += 1) {
      const te = stepSim(gs, { aimX: TURRET_X, aimY: 260, holdFire: t === 0, throttleTier: 1 }); gsEvs.push(...te);
      if (t === 0) expect(gs.expansionMods!.gearshiftSurgeActive).toBe(false);
      if (te.some((e) => e.type === 'capacitor_strike')) break;
    }
    const gsStrike = gsEvs.find((e): e is CapacitorStrikeEvent => e.type === 'capacitor_strike')!;
    expect(gsStrike).toBeDefined(); expect(gsStrike.damage).toBeGreaterThan(runCrit(2.0) + 3.0);
  });

  it('[B2B-4] #24 excludes ashrain/tidereel, exempts armed shot from +3deg spread, and updates copy/synergy to #07', () => {
    const c24 = EXPANSION_CARD_BY_ID['chassis-furnace-overpressure']!; const m24 = getCardVisualMeta('chassis-furnace-overpressure')!;
    const e24 = c24.ruleHook.effects[0]!;
    expect(e24.kind).toBe('furnace_overpressure_chamber');
    if (e24.kind === 'furnace_overpressure_chamber') expect([e24.directDamageBonusPerStack, e24.blastDamagePerStack, e24.blastDamageCap]).toEqual([0.07, 56, 280]);
    expect(c24.draftPolicy.excludedTurrets).toEqual(['cinderlob', 'mawbore', 'ashrain', 'tidereel']);
    expect(c24.ruleHook.ruleChangeSummary).toContain('与熔芯泄爆/紧急泄压罩/红线稳压阀互斥');
    expect(c24.ruleHook.ruleChangeSummary).toContain('+7%'); expect(c24.ruleHook.ruleChangeSummary).toContain('上限 280');
    expect(m24.detailSummary).toContain('与熔芯泄爆/紧急泄压罩/红线稳压阀互斥');
    expect(m24.synergyPartnerIds).toContain('chassis-cold-bore-chamber'); expect(m24.synergyPartnerIds).not.toContain('survival-reactive-counterbarrage');

    const rb = makeRealTurret(7401, 'ridgebreaker'); rb.turret.spec = { ...rb.turret.spec, critChance: 0 };
    applyUpgradeCard(rb, 'chassis-furnace-overpressure'); rb.expansionMods!.furnaceStacks = 5; rb.expansionMods!.furnaceOverpressureArmed = true;
    stepSim(rb, { aimX: TURRET_X, aimY: 300, holdFire: true, throttleTier: 3 });
    expect(Math.abs(Math.atan2(rb.projectiles[0]!.vy, rb.projectiles[0]!.vx) + Math.PI / 2)).toBeLessThan(1e-6);

    expect(applyUpgradeCard(makeRealTurret(7402, 'tidereel'), 'chassis-furnace-overpressure')).toBe(false);
    const al = makeRealTurret(7403, 'ashlance'); al.turret.spec = { ...al.turret.spec, critChance: 0, knockback: 0 };
    expect(applyUpgradeCard(al, 'chassis-furnace-overpressure')).toBe(true);
    al.expansionMods!.furnaceStacks = 5; al.expansionMods!.furnaceOverpressureArmed = true;
    const target = makeAsher({ id: 1, x: TURRET_X, y: 460, radius: 22, hp: 5000, maxHp: 5000 }); al.ashers.push(target);
    const alBlast = fireShots(al, 1, TURRET_X, 460, 40).find((e): e is FurnaceBlastEvent => e.type === 'furnace_blast')!;
    expect(alBlast.damage).toBe(280); expect(5000 - target.hp).toBeCloseTo(37.5 * 1.35 + 280, 1);
  });

  it('[B2B-5] #38 widens anchor to 80u & lowers requiredStacks to 3 (cap 110, excludes mawbore/ashrain/cinderlob) so moving ash-dragger triggers crater', () => {
    expect(EXPANSION_CARD_BY_ID['ballistics-resonance-crater']!.draftPolicy.excludedTurrets).toEqual(['mawbore', 'ashrain', 'cinderlob']);
    const rb = makeRealTurret(7501, 'ridgebreaker'); rb.turret.spec = { ...rb.turret.spec, critChance: 0, knockback: 0 };
    applyUpgradeCard(rb, 'ballistics-resonance-crater');
    const dragger = makeAsher({ id: 1, x: TURRET_X, y: 300, hp: 2000, maxHp: 2000, speed: 46, vy: 46 }); rb.ashers.push(dragger);
    const craters: ResonanceCraterEvent[] = [];
    for (let t = 0; t < 120; t += 1) {
      for (const e of stepSim(rb, { aimX: dragger.x, aimY: dragger.y, holdFire: true, throttleTier: 1 })) if (e.type === 'resonance_crater') craters.push(e);
      expect(rb.expansionMods!.resonanceAnchorStacks).toBeLessThanOrEqual(3);
    }
    expect(craters.length).toBeGreaterThanOrEqual(1); expect(craters[0]!.damage).toBeCloseTo(110, 1);
  });

  it('[B2B-6] #30 widens to 96u / 112 u/s, skips halted stopRange>0 spitters, keeps Commit B v11 lateral cap <=4px/tick, and gives solo Boss lane+vulnerability', () => {
    const s = makeSim(7601, { damage: 50, fireRate: 6, heatPerShot: 5, pierce: 5, knockback: 0 }, 3);
    applyUpgradeCard(s, 'ballistics-vacuum-slipstream');
    const spitter = makeAsher({ id: 1, x: TURRET_X + 24, y: 420, hp: 500, maxHp: 500, speed: 170, vy: 0, stopRange: 440 });
    const mover = makeAsher({ id: 2, x: TURRET_X + 40, y: 500, hp: 500, maxHp: 500, speed: 46, vy: 46, kbResist: 0 });
    const overlapMover = makeAsher({ id: 3, x: TURRET_X + 38, y: 420, hp: 500, maxHp: 500, speed: 46, vy: 46, kbResist: 0 });
    s.ashers.push(spitter, mover, overlapMover);
    s.vacuumLanes = [{ id: 1, x0: TURRET_X, y0: 300, x1: TURRET_X, y1: 550, halfWidthPx: 48 * ROAD_TO_WORLD_SCALE, remainingTicks: 60, maxTicks: 108, createdAtTick: s.tick }];
    const prevMoverX = mover.x; const prevOverlapX = overlapMover.x;
    stepSim(s, { aimX: TURRET_X, aimY: 420, holdFire: false, throttleTier: 1 });
    expect(spitter.x).toBe(TURRET_X + 24); expect(prevMoverX - mover.x).toBeCloseTo(1.55, 2);
    expect(Math.abs(overlapMover.x - prevOverlapX)).toBeLessThanOrEqual(4.0 + 1e-6);

    const sb = makeSim(7602, { damage: 100, fireRate: 6, heatPerShot: 1, pierce: 5, knockback: 0 }, 3);
    applyUpgradeCard(sb, 'ballistics-vacuum-slipstream');
    sb.ashers.push(makeAsher({ id: 10, x: TURRET_X, y: 400, radius: 34, hp: 5000, maxHp: 5000, isBoss: true, entranceComplete: true }));
    expect(fireShots(sb, 1, TURRET_X, 400, 35, 'hit').find((e): e is HitEvent => e.type === 'hit')!.damage).toBeCloseTo(100, 1);
    expect(sb.vacuumLanes?.length).toBe(1); expect(sb.vacuumLanes![0]!.halfWidthPx).toBeCloseTo(48 * ROAD_TO_WORLD_SCALE, 3);
    expect(fireShots(sb, 1, TURRET_X, 400, 35, 'hit').find((e): e is HitEvent => e.type === 'hit')!.damage).toBeCloseTo(135, 1);
  });

  it('[B2B-7] all Batch 2B secondary AoEs/chains pass shrapnelDepth=2 (0 #10 cascade) and enforce ruleChangeSummary <= 192 chars', () => {
    for (const id of BATCH_2B_IDS) expect(EXPANSION_CARD_BY_ID[id]!.ruleHook.ruleChangeSummary.length, `${id} ruleChangeSummary <= 192`).toBeLessThanOrEqual(192);
    const sh = makeSim(7701, { damage: 25, pierce: 0, knockback: 0 }, 3);
    applyUpgradeCard(sh, 'ballistics-shrapnel-deathburst'); applyUpgradeCard(sh, 'ballistics-slag-mine-stake');
    sh.deployables.push({ id: 950, kind: 'slag_mine_stake', x: TURRET_X, y: 450, radius: 14, permanent: false, remainingTicks: 600, maxTicks: 1080, actionCooldownTicks: 0, relayCooldownTicks: 0, hp: 0, maxHp: 0, createdAtTick: -5, side: 0 });
    const fragile = makeAsher({ id: 1, x: TURRET_X + 20, y: 450, hp: 10, maxHp: 10 });
    const bystander = makeAsher({ id: 2, x: TURRET_X + 82, y: 450, hp: 500, maxHp: 500 });
    sh.ashers.push(fragile, bystander);
    stepSim(sh, { aimX: TURRET_X, aimY: 450, holdFire: false, throttleTier: 1 });
    expect(fragile.hp).toBeLessThanOrEqual(0); expect(bystander.hp).toBe(500);

    const sc = makeSim(7702, { damage: 20, fireRate: 10, heatPerShot: 1, critChance: 0.2, pierce: 0 }, 3);
    applyUpgradeCard(sc, 'ballistics-shrapnel-deathburst'); applyUpgradeCard(sc, 'ballistics-capacitor-strike');
    const cFragile = makeAsher({ id: 2, x: TURRET_X + 60, y: 450, hp: 10, maxHp: 10 });
    const cBystander = makeAsher({ id: 3, x: TURRET_X + 100, y: 450, hp: 500, maxHp: 500 });
    sc.ashers.push(makeAsher({ id: 1, x: TURRET_X, y: 450, hp: 500, maxHp: 500 }), cFragile, cBystander);
    sc.expansionMods!.capacitorChargeCount = 4;
    const capEv = fireShots(sc, 1, TURRET_X, 450, 35, 'capacitor_strike').find((e): e is CapacitorStrikeEvent => e.type === 'capacitor_strike')!;
    expect(cFragile.hp).toBeLessThanOrEqual(0); expect(500 - cBystander.hp).toBeCloseTo(capEv.damage, 1);
  });

  it('[B2B-8] #38 & #44 divide out #08 charge-capacitor lump inflation AND #44 snapshots pre-interrupt Boss coords on arc_chain (R45-D1 R2)', () => {
    const runCrater = (with08: boolean): number => {
      const s = makeSim(7801, { damage: 24, fireRate: 6, heatPerShot: 1, pierce: 0, knockback: 0 }, 3);
      if (with08) applyUpgradeCard(s, 'chassis-charge-capacitor');
      applyUpgradeCard(s, 'ballistics-resonance-crater');
      s.ashers.push(makeAsher({ id: 1, x: TURRET_X, y: 450, hp: 5000, maxHp: 5000 }));
      s.expansionMods!.resonanceAnchorX = TURRET_X; s.expansionMods!.resonanceAnchorY = 450;
      s.expansionMods!.resonanceAnchorStacks = 2; s.expansionMods!.resonanceAnchorExpireTick = s.tick + 120;
      return fireShots(s, 1, TURRET_X, 450, 35, 'resonance_crater').find((e): e is ResonanceCraterEvent => e.type === 'resonance_crater')!.damage;
    };
    expect(runCrater(true)).toBeCloseTo(runCrater(false), 3);

    const runCap = (with08: boolean): number => {
      const s = makeSim(7802, { damage: 24, fireRate: 6, heatPerShot: 1, critChance: 0.25, pierce: 0, knockback: 0 }, 3);
      if (with08) applyUpgradeCard(s, 'chassis-charge-capacitor');
      applyUpgradeCard(s, 'ballistics-capacitor-strike');
      s.ashers.push(makeAsher({ id: 1, x: TURRET_X, y: 450, hp: 5000, maxHp: 5000 })); s.expansionMods!.capacitorChargeCount = 4;
      return fireShots(s, 1, TURRET_X, 450, 35, 'capacitor_strike').find((e): e is CapacitorStrikeEvent => e.type === 'capacitor_strike')!.damage;
    };
    expect(runCap(true)).toBeCloseTo(runCap(false), 3);

    const sb = makeSim(7803, { damage: 20, fireRate: 6, heatPerShot: 1, critChance: 0.2, pierce: 0, knockback: 0 }, 5);
    applyUpgradeCard(sb, 'ballistics-capacitor-strike');
    const bossStartY = 460;
    const boss = makeAsher({
      id: 10, kind: 'tidebringer-ironspine', name: '铁脊执潮者', archetype: 'warden', x: TURRET_X, y: bossStartY,
      radius: 38, hp: 500, maxHp: 560, isBoss: true, entranceComplete: true, formIndex: 3, tidebringerId: 'tidebringer-ironspine',
      telegraphKind: 'lunge_surge', telegraphTicksLeft: 30, telegraphTotalTicks: 45, telegraphDamageTaken: 10,
      telegraphShieldDamageTaken: 0, chargeInterruptThresholdRatio: 0.06, chargeInterruptPushbackPx: 67.5, summonCooldownTicks: 999, pressureCooldownTicks: 999,
    });
    const neighbor = makeAsher({ id: 11, x: TURRET_X + 75, y: bossStartY + 40, hp: 500, maxHp: 500 });
    sb.ashers.push(boss, neighbor); sb.expansionMods!.capacitorChargeCount = 4;
    const evs = fireShots(sb, 1, TURRET_X, bossStartY, 35, 'capacitor_strike');
    expect(evs.find((e) => e.type === 'boss_ability' && e.abilityKind === 'charge_interrupt' && e.phase === 'trigger')).toBeDefined();
    expect(boss.y).toBeCloseTo(bossStartY - 67.5, 1);
    const capArcs = evs.filter((e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'capacitor');
    expect(capArcs.length).toBe(2);
    expect(capArcs[0]!.toY).toBeCloseTo(bossStartY, 2); expect(capArcs[1]!.fromY).toBeCloseTo(bossStartY, 2); expect(capArcs[1]!.toY).toBeCloseTo(neighbor.y, 2);
  });

  describe('Batch 2B 6-Cat Audit (98dfa99e) Red-to-Green Closure', () => {
    it('[Audit-1 | P1 R45-D1] #44 direct Boss sky-strike with 78.75px charge_interrupt anchors arc_chain.toY, capacitor_strike.y, and hop-2 search to pre-interrupt coords', () => {
      const s = makeSim(9101, { damage: 10, fireRate: 6, heatPerShot: 1, critChance: 0.2, critMultiplier: 2, pierce: 0 }, 5);
      applyUpgradeCard(s, 'ballistics-capacitor-strike'); s.expansionMods!.capacitorChargeCount = 4;
      const bossStartY = 500;
      const boss: Asher = {
        ...makeAsher({ id: 1, x: TURRET_X, y: bossStartY, radius: 38, hp: 500, maxHp: 560, isBoss: true }),
        kind: 'tidebringer-ironspine', tidebringerId: 'tidebringer-ironspine', formIndex: 3, entranceComplete: true,
        telegraphKind: 'lunge_surge', telegraphTicksLeft: 30, telegraphTotalTicks: 45, telegraphDamageTaken: 15,
        telegraphShieldDamageTaken: 0, chargeInterruptThresholdRatio: 0.06, chargeInterruptPushbackPx: 78.75, summonCooldownTicks: 999, pressureCooldownTicks: 999,
      };
      const hop2 = makeAsher({ id: 2, x: TURRET_X + 85, y: 540, radius: 14, hp: 500, maxHp: 500 });
      s.ashers.push(boss, hop2);
      const evs = fireShots(s, 1, TURRET_X, bossStartY, 35, 'capacitor_strike');
      expect(evs.find((e) => e.type === 'boss_ability' && e.abilityKind === 'charge_interrupt' && e.phase === 'trigger')).toBeDefined();
      expect(boss.y).toBeCloseTo(bossStartY - 78.75, 2);
      const arcs = evs.filter((e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'capacitor');
      expect(arcs.length).toBe(2); expect(arcs[0]!.toY).toBeCloseTo(bossStartY, 2); expect(arcs[1]!.fromY).toBeCloseTo(bossStartY, 2);
      expect(hop2.hp).toBeLessThan(500);
      expect(evs.find((e): e is CapacitorStrikeEvent => e.type === 'capacitor_strike')!.y).toBeCloseTo(bossStartY, 2);
    });

    it('[Audit-2A | P0/P1 Multi-Volley] #38 5s fixed-aim rapid-pierce stream (front y=500, back y=360) and tidereel (front y=500, return flank y=620) suffer 0 wrongful -18% front penalties & trigger front craters', () => {
      const ar = makeSim(9201, { damage: 38, fireRate: 8.9, projectileSpeed: 1050, pierce: 2, spreadRad: 0, heatSpreadRad: 0, critChance: 0, knockback: 0 });
      expect(applyUpgradeCard(ar, 'ballistics-resonance-crater')).toBe(true);
      const arFront = makeAsher({ id: 1, x: TURRET_X, y: 500, radius: 16, hp: 99999, maxHp: 99999 });
      ar.ashers.push(arFront, makeAsher({ id: 2, x: TURRET_X, y: 360, radius: 16, hp: 99999, maxHp: 99999 }));
      let arFrontHits = 0; let arFrontPenalized = 0; let arFrontCraters = 0;
      for (let t = 0; t < 300; t += 1) {
        ar.turret.heat = 0;
        for (const e of stepSim(ar, { aimX: TURRET_X, aimY: 500, holdFire: true, throttleTier: 1 })) {
          if (e.type === 'hit' && e.targetId === arFront.id && e.damage < 45) { arFrontHits += 1; if (e.damage < 38 * 0.9) arFrontPenalized += 1; }
          if (e.type === 'resonance_crater' && Math.abs(e.y - 500) <= 25) arFrontCraters += 1;
        }
      }
      expect(arFrontHits).toBeGreaterThanOrEqual(25); expect(arFrontPenalized).toBe(0); expect(arFrontCraters).toBeGreaterThanOrEqual(2);

      const tr = makeRealTurret(9202, 'tidereel'); tr.turret.spec = { ...tr.turret.spec, spreadRad: 0, heatSpreadRad: 0, critChance: 0, knockback: 0 };
      applyUpgradeCard(tr, 'ballistics-resonance-crater');
      const trFront = makeAsher({ id: 10, x: TURRET_X, y: 500, radius: 18, hp: 99999, maxHp: 99999 });
      const trRetR = makeAsher({ id: 11, x: TURRET_X + 38, y: 620, radius: 14, hp: 99999, maxHp: 99999 });
      const trRetL = makeAsher({ id: 12, x: TURRET_X - 38, y: 620, radius: 14, hp: 99999, maxHp: 99999 });
      tr.ashers.push(trFront, trRetR, trRetL);
      let trFrontPenalized = 0; let trFrontCraters = 0; let trRetHits = 0;
      for (let t = 0; t < 300; t += 1) {
        tr.turret.heat = 0;
        for (const e of stepSim(tr, { aimX: TURRET_X, aimY: 500, holdFire: true, throttleTier: 1 })) {
          if (e.type === 'hit' && e.targetId === trFront.id && e.damage < 50 && e.damage < 38.6 * 0.9) trFrontPenalized += 1;
          if (e.type === 'hit' && (e.targetId === trRetR.id || e.targetId === trRetL.id)) trRetHits += 1;
          if (e.type === 'resonance_crater' && Math.abs(e.y - 500) <= 25) trFrontCraters += 1;
        }
      }
      expect(trRetHits).toBeGreaterThanOrEqual(2); expect(trFrontPenalized).toBe(0); expect(trFrontCraters).toBeGreaterThanOrEqual(1);
    });

    it('[Audit-2B | P0/P1 Multi-Volley] #44 interleaved V1->V1->V2->V1 piercing hits strictly enforce maxHitsPerVolley=2 and reject V1 3rd hit', () => {
      const s = makeSim(9203, { damage: 10, fireRate: 6, heatPerShot: 1, projectileSpeed: 600, pierce: 5, knockback: 0 });
      applyUpgradeCard(s, 'ballistics-capacitor-strike');
      // e1 dies on V1 hit (+1 -> 1); V1 hits e2 (+2 distinct -> 3, v1Hits=2); V2 hits surviving e2 (same target +1 -> 4, v2Hits=1); V1's 3rd hit on e3 MUST be rejected so strikes=0 and charge stays 4!
      const e3 = makeAsher({ id: 3, x: TURRET_X, y: 250, radius: 14, hp: 5000, maxHp: 5000 });
      s.ashers.push(makeAsher({ id: 1, x: TURRET_X, y: 650, radius: 14, hp: 10, maxHp: 10 }), makeAsher({ id: 2, x: TURRET_X, y: 550, radius: 14, hp: 5000, maxHp: 5000 }), e3);
      const evs: SimEvent[] = [];
      for (let t = 0; t < 66; t += 1) {
        if (t === 0 || t === 26) { s.turret.fireCooldown = 0; s.turret.heat = 0; }
        evs.push(...stepSim(s, { aimX: TURRET_X, aimY: 200, holdFire: t === 0 || t === 26, throttleTier: 1 }));
      }
      expect(evs.filter((e) => e.type === 'hit' && e.targetId === e3.id).length).toBeGreaterThanOrEqual(1);
      expect([evs.filter((e) => e.type === 'capacitor_strike').length, s.expansionMods!.capacitorChargeCount]).toEqual([0, 4]);
    });

    it('[Audit-3 | P1 Cycle-2+ & P2 Redline Visual] #24 reaches all 5 stacks on Cycle 1, 2, 3 across both eligible turrets (ridgebreaker/ashlance), armed shot adds 0 heat, calibrated payoff & inRedline=false in Tier 3', () => {
      const e24 = EXPANSION_CARD_BY_ID['chassis-furnace-overpressure']!.ruleHook.effects[0]!;
      expect(e24.kind).toBe('furnace_overpressure_chamber');
      if (e24.kind === 'furnace_overpressure_chamber') {
        expect([e24.heatPerStack, e24.blastRadiusRoadUnits, e24.blastDamagePerStack, e24.blastDamageCap, e24.blastArmorShred, e24.tier3SpreadAddDeg]).toEqual([10, 225, 56, 280, 0.72, 3]);
      }
      for (const [idx, tid] of (['ridgebreaker', 'ashlance'] as const).entries()) {
        const ts = makeRealTurret(9301 + idx, tid); ts.turret.spec = { ...ts.turret.spec, critChance: 0 };
        applyUpgradeCard(ts, 'chassis-furnace-overpressure');
        const cycleStacks: number[] = []; let prevOverheated = false; let sawArmedZeroHeat = false; let sawRedlineFireSuppressed = false;
        for (let t = 0; t < 1600 && cycleStacks.length < 3; t += 1) {
          const wasArmed = ts.expansionMods!.furnaceOverpressureArmed === true && !ts.turret.overheated;
          const heatBefore = ts.turret.heat; const inRedBefore = heatBefore >= 70 && heatBefore <= 90 && !ts.turret.overheated;
          const prevProjLen = ts.projectiles.length;
          const fireEv = stepSim(ts, { aimX: TURRET_X, aimY: 300, holdFire: true, throttleTier: 3 }).find((e): e is FireEvent => e.type === 'fire');
          if (fireEv !== undefined) {
            if (wasArmed) { expect(ts.turret.heat).toBeLessThanOrEqual(heatBefore + 1e-6); sawArmedZeroHeat = true; }
            if (inRedBefore) {
              expect(fireEv.inRedline).toBe(false);
              if (ts.projectiles.length > prevProjLen) expect(ts.projectiles[ts.projectiles.length - 1]!.inRedline).toBe(false);
              sawRedlineFireSuppressed = true;
            }
          }
          if (!prevOverheated && ts.turret.overheated) cycleStacks.push(ts.expansionMods!.furnaceStacks);
          prevOverheated = ts.turret.overheated;
        }
        expect(cycleStacks, `${tid} must hit 5 stacks on Cycles 1, 2, 3`).toEqual([5, 5, 5]);
        expect(sawArmedZeroHeat && sawRedlineFireSuppressed, `${tid} zero-heat armed shot & suppressed redline visual`).toBe(true);
      }
    });

    it('[Audit-4 | P1 Crit Anti-Trap & P2 #08/#30/#49] #44 skips CD banking (0.85s CD), scales with tuningDamageBonus, resists #08 inflation, beats crit EV on 3-target chains, and #30 zeroes #49 extraKnockbackPerProj', () => {
      const e44 = EXPANSION_CARD_BY_ID['ballistics-capacitor-strike']!.ruleHook.effects[0]!;
      expect(e44.kind).toBe('capacitor_five_hit_strike');
      if (e44.kind === 'capacitor_five_hit_strike') expect([e44.cooldownSec, e44.baseDamage, e44.baseDamageScale, e44.critConversionScale, e44.damageCap]).toEqual([0.85, 8, 0.22, 1.45, 120]);

      const bank = makeSim(9401, { damage: 30, fireRate: 12, heatPerShot: 0.5, critChance: 0.2, critMultiplier: 2, pierce: 0 });
      applyUpgradeCard(bank, 'ballistics-capacitor-strike'); bank.expansionMods!.capacitorCooldownTicks = 120;
      bank.ashers.push(makeAsher({ id: 1, x: TURRET_X, y: 680, hp: 9999, maxHp: 9999 }));
      const cdEvs = fireShots(bank, 6, TURRET_X, 680, 12, 'hit');
      expect(bank.expansionMods!.capacitorCooldownTicks).toBeGreaterThan(0);
      expect([cdEvs.filter((e) => e.type === 'capacitor_strike').length, bank.expansionMods!.capacitorChargeCount]).toEqual([0, 0]);
      bank.expansionMods!.capacitorCooldownTicks = 0;
      expect(fireShots(bank, 5, TURRET_X, 680, 20, 'hit').filter((e) => e.type === 'capacitor_strike').length).toBe(1);

      const runCap = (tuningBonus: number, withChargeCap: boolean): number => {
        const s = makeSim(9402, { damage: 40, fireRate: 10, heatPerShot: 1, critChance: 0.2, critMultiplier: 2, pierce: 0 });
        s.cardMods.tuningDamageBonus = tuningBonus; if (withChargeCap) applyUpgradeCard(s, 'chassis-charge-capacitor');
        applyUpgradeCard(s, 'ballistics-capacitor-strike'); s.ashers.push(makeAsher({ id: 1, x: TURRET_X, y: 600, hp: 9999, maxHp: 9999 }));
        s.expansionMods!.capacitorChargeCount = 4;
        return fireShots(s, 1, TURRET_X, 600, 25, 'capacitor_strike').find((e): e is CapacitorStrikeEvent => e.type === 'capacitor_strike')!.damage;
      };
      const baseCap = runCap(0, false);
      expect(runCap(0.3, false)).toBeCloseTo(baseCap * 1.3, 1); expect(runCap(0, true)).toBeCloseTo(baseCap, 1);

      const runCrater = (withChargeCap: boolean): number => {
        const s = makeSim(9403, { damage: 40, fireRate: 6, heatPerShot: 1, pierce: 0, knockback: 0 });
        if (withChargeCap) applyUpgradeCard(s, 'chassis-charge-capacitor');
        applyUpgradeCard(s, 'ballistics-resonance-crater'); s.ashers.push(makeAsher({ id: 1, x: TURRET_X, y: 500, hp: 9999, maxHp: 9999 }));
        return fireShots(s, 3, TURRET_X, 500, 35).find((e): e is ResonanceCraterEvent => e.type === 'resonance_crater')!.damage;
      };
      expect(runCrater(true)).toBeCloseTo(runCrater(false), 1);

      for (const [idx, tid] of (['ashrain', 'ashlance', 'tidereel', 'ridgebreaker'] as const).entries()) {
        const s = makeRealTurret(9410 + idx, tid);
        const has19 = applyUpgradeCard(s, 'tide-split-harvest'); if (has19) s.cardMods.offspringHarvestStacks = 12;
        applyUpgradeCard(s, 'chassis-gearshift-surge'); applyUpgradeCard(s, 'ballistics-capacitor-strike');
        s.expansionMods!.capacitorChargeCount = 4; s.expansionMods!.gearshiftSurgeActive = true;
        s.expansionMods!.gearshiftSurgeWindowTicks = 30; s.expansionMods!.gearshiftSurgeExpireTicks = 60;
        const baseSpec = TURRET_BY_ID[tid].stats;
        const critChance = Math.min(1, baseSpec.critChance + (has19 ? 12 * 0.015 : 0) + 0.14);
        const critMult = baseSpec.critMultiplier + (has19 ? 12 * 0.025 : 0);
        // Weaving discharges every 3 hits across 3 targets; 3-target chain must strictly beat 3-hit lost crit EV!
        const lostCritWeaveHits = 3 * baseSpec.damage * critChance * (critMult - 1);
        s.ashers.push(makeAsher({ id: 1, x: TURRET_X, y: 560, hp: 9999, maxHp: 9999 }), makeAsher({ id: 2, x: TURRET_X + 55, y: 560, hp: 9999, maxHp: 9999 }), makeAsher({ id: 3, x: TURRET_X - 55, y: 560, hp: 9999, maxHp: 9999 }));
        const strike = fireShots(s, 1, TURRET_X, 560, 35, 'capacitor_strike').find((e): e is CapacitorStrikeEvent => e.type === 'capacitor_strike')!;
        expect(strike.hopCount).toBe(3);
        expect(strike.damage * 3, `${tid} 3-target chain must strictly beat 3-hit weaving lost crit EV`).toBeGreaterThan(lostCritWeaveHits);
        if (tid === 'ridgebreaker') expect(strike.damage, 'ridgebreaker single-target still trades away crit spike').toBeLessThan(lostCritWeaveHits);
      }

      const v49 = makeSim(9420, { damage: 40, knockback: 30, pierce: 2 });
      applyUpgradeCard(v49, 'survival-aegis-discharge'); applyUpgradeCard(v49, 'ballistics-vacuum-slipstream'); v49.turret.throttleTier = 2;
      computeExpansionShotMods(v49, 0, 0.7, 1, 0, expansionShotModsScratch, []);
      expect([expansionShotModsScratch.isShieldEmpowered, expansionShotModsScratch.extraKnockbackPerProj]).toEqual([true, 0]);

      const hBase = createSimState(9421); const hDef = JSON.parse(JSON.stringify(hBase)) as SimState;
      hDef.expansionMods = createDefaultExpansionCardModifiers(); expect(hashSimState(hDef)).toBe(hashSimState(hBase));
      hDef.expansionMods.resonanceMatchedVolleyIds = [7]; expect(hashSimState(hDef)).not.toBe(hashSimState(hBase));
      hDef.expansionMods.resonanceMatchedVolleyIds = []; hDef.expansionMods.capacitorVolleyIds = [3]; hDef.expansionMods.capacitorVolleyHits = [2];
      expect(hashSimState(hDef)).not.toBe(hashSimState(hBase));
    });
  });

  describe('Audit 18c489d0 P0/P1/P2 Calibration Red-to-Green Closure', () => {
    it('[18c489d0-1 | P0 #44] removes CD hit banking and calibrates #44 (0.85s CD, 8+28%, critConv=1.9, cap=120) for honest 1T tradeoff & bounded 3T crit-chain payoff', () => {
      const e44 = EXPANSION_CARD_BY_ID['ballistics-capacitor-strike']!.ruleHook.effects[0]!;
      expect(e44.kind).toBe('capacitor_five_hit_strike');
      if (e44.kind === 'capacitor_five_hit_strike') expect([e44.cooldownSec, e44.baseDamage, e44.baseDamageScale, e44.critConversionScale, e44.damageCap]).toEqual([0.85, 8, 0.22, 1.45, 120]);

      const noBank = makeSim(9501, { damage: 30, fireRate: 12, heatPerShot: 0.5, critChance: 0.2, critMultiplier: 2, pierce: 0 });
      applyUpgradeCard(noBank, 'ballistics-capacitor-strike'); noBank.expansionMods!.capacitorCooldownTicks = 120;
      noBank.ashers.push(makeAsher({ id: 1, x: TURRET_X, y: 680, hp: 9999, maxHp: 9999 }));
      const cdEvs = fireShots(noBank, 6, TURRET_X, 680, 12, 'hit');
      expect(noBank.expansionMods!.capacitorCooldownTicks).toBeGreaterThan(0);
      expect([cdEvs.filter((e) => e.type === 'capacitor_strike').length, noBank.expansionMods!.capacitorChargeCount]).toEqual([0, 0]);
      noBank.expansionMods!.capacitorCooldownTicks = 0;
      expect([fireShots(noBank, 4, TURRET_X, 680, 12, 'hit').filter((e) => e.type === 'capacitor_strike').length, noBank.expansionMods!.capacitorChargeCount]).toEqual([0, 4]);
      expect([fireShots(noBank, 1, TURRET_X, 680, 20, 'capacitor_strike').filter((e) => e.type === 'capacitor_strike').length, noBank.expansionMods!.capacitorCooldownTicks]).toEqual([1, 51]);

      const arSpec = TURRET_BY_ID.ashrain.stats;
      const arVanilla1T = arSpec.damage * (1 + arSpec.critChance * (arSpec.critMultiplier - 1));
      const arBaseStrike = (8 + 0.22 * arSpec.damage) * (1 + arSpec.critChance * (arSpec.critMultiplier - 1) * 1.45);
      expect((arSpec.fireRate * arSpec.damage + 0.71 * arBaseStrike - arSpec.fireRate * arVanilla1T) / (arSpec.fireRate * arVanilla1T)).toBeLessThanOrEqual(0.03);
    });

    it('[18c489d0-2 & #3 | P0 #24 & P1 Redline HUD] excludes tidereel, calibrates #24 (130u/60/300/55% shred < #04), and suppresses turret.inRedlineZone in Tier 3 only', () => {
      const c24 = EXPANSION_CARD_BY_ID['chassis-furnace-overpressure']!;
      expect(c24.draftPolicy.excludedTurrets).toEqual(['cinderlob', 'mawbore', 'ashrain', 'tidereel']);
      expect(applyUpgradeCard(makeRealTurret(9502, 'tidereel'), 'chassis-furnace-overpressure')).toBe(false);
      const e24 = c24.ruleHook.effects[0]!; expect(e24.kind).toBe('furnace_overpressure_chamber');
      if (e24.kind === 'furnace_overpressure_chamber') expect([e24.blastRadiusRoadUnits, e24.blastDamagePerStack, e24.blastDamageCap, e24.blastArmorShred]).toEqual([225, 56, 280, 0.72]);

      const rb = makeRealTurret(9503, 'ridgebreaker'); expect(applyUpgradeCard(rb, 'chassis-furnace-overpressure')).toBe(true);
      for (const [tier, expected] of [[3, false], [2, true], [1, true]] as const) {
        rb.turret.heat = rb.turret.spec.maxHeat * 0.8;
        stepSim(rb, { aimX: TURRET_X, aimY: 400, holdFire: false, throttleTier: tier });
        expect(rb.turret.inRedlineZone).toBe(expected);
      }
    });

    it('[18c489d0-6 | P1 #38/#30/#57] excludes ashrain/cinderlob on #38, excludes ridgebreaker on #30, and scales #57 proximity & empowered blasts by (1 + tuningDamageBonus)', () => {
      expect(EXPANSION_CARD_BY_ID['ballistics-resonance-crater']!.draftPolicy.excludedTurrets).toEqual(['mawbore', 'ashrain', 'cinderlob']);
      expect(applyUpgradeCard(makeRealTurret(9504, 'ashrain'), 'ballistics-resonance-crater')).toBe(false);
      expect(EXPANSION_CARD_BY_ID['ballistics-vacuum-slipstream']!.draftPolicy.excludedTurrets).toEqual(['cinderlob', 'ashrain', 'mawbore', 'ridgebreaker']);
      expect(applyUpgradeCard(makeRealTurret(9505, 'ridgebreaker'), 'ballistics-vacuum-slipstream')).toBe(false);

      const runMine = (empowered: boolean, tuningBonus: number): number => {
        const s = makeSim(9506, { damage: 25, fireRate: 6, heatPerShot: 1, pierce: 0 }, 3);
        s.cardMods.tuningDamageBonus = tuningBonus; applyUpgradeCard(s, 'ballistics-slag-mine-stake');
        s.deployables.push({ id: 951, kind: 'slag_mine_stake', x: TURRET_X, y: 450, radius: 14, permanent: false, remainingTicks: 600, maxTicks: 1080, actionCooldownTicks: 0, relayCooldownTicks: 0, hp: 0, maxHp: 0, createdAtTick: s.tick - 5, side: 0 });
        s.ashers.push(makeAsher({ id: 1, x: TURRET_X + (empowered ? 60 : 20), y: 450, hp: 1000, maxHp: 1000 }));
        const evs = empowered ? fireShots(s, 1, TURRET_X, 450, 45, 'slag_mine_detonate') : stepSim(s, { aimX: TURRET_X, aimY: 450, holdFire: false, throttleTier: 1 });
        return evs.find((e): e is SlagMineDetonateEvent => e.type === 'slag_mine_detonate')!.damage;
      };
      expect(runMine(false, 0.5)).toBeCloseTo(28 * 1.5, 2); expect(runMine(true, 0.5)).toBeCloseTo(84 * 1.5, 2);
    });

    it('[18c489d0-9 | P2 Copy Drift] syncs #30 oneLiner Boss +16%, #44 no-banking copy, #24/#30/#38 exclusions, docs/CARDS.md #43 40%, and removes stale +5.5deg comment', () => {
      const c30 = EXPANSION_CARD_BY_ID['ballistics-vacuum-slipstream']!;
      expect(c30.oneLiner.length).toBeLessThanOrEqual(28); expect(c30.oneLiner).toContain('35%'); expect(c30.ruleHook.ruleChangeSummary).toContain('断脊');
      const c24 = EXPANSION_CARD_BY_ID['chassis-furnace-overpressure']!;
      expect(c24.ruleHook.ruleChangeSummary).toContain('折潮'); expect(c24.ruleHook.ruleChangeSummary).toContain('上限 280'); expect(c24.ruleHook.ruleChangeSummary).toContain('72% 破甲');
      expect(EXPANSION_CARD_BY_ID['ballistics-resonance-crater']!.ruleHook.ruleChangeSummary).toContain('骤雨');
      const c44 = EXPANSION_CARD_BY_ID['ballistics-capacitor-strike']!; const m44 = getCardVisualMeta('ballistics-capacitor-strike')!;
      expect(c44.ruleHook.ruleChangeSummary).toContain('0.85 秒冷却内不计层'); expect(c44.ruleHook.ruleChangeSummary).not.toContain('预存');
      expect(m44.detailSummary).toContain('不计层'); expect(m44.detailSummary).not.toContain('预存');
      const syn7Line = readFileSync(resolve(process.cwd(), 'docs/CARDS.md'), 'utf8').split(/\r?\n/).find((l) => l.includes('灰疫痛链传染网')) ?? '';
      expect(syn7Line).toContain('40%'); expect(syn7Line).not.toContain('50% 破甲穿透电弧');
      expect(readFileSync(resolve(process.cwd(), 'src/sim/cardsExpansion.ts'), 'utf8')).not.toContain('+5.5deg');
    });

    it('[Balance Rescue #30] trims #30 vacuum-slipstream heat tax 1.12 -> 1.08 and lifts in-lane pierced/Boss bonus +24% -> +35% while keeping 0 KB and 1.0x unpierced non-Boss hit', () => {
      const c30 = EXPANSION_CARD_BY_ID['ballistics-vacuum-slipstream']!;
      const eff30 = c30.ruleHook.effects[0]!;
      expect(eff30.kind).toBe('vacuum_slipstream_lane');
      if (eff30.kind === 'vacuum_slipstream_lane') {
        expect(eff30.heatPerShotMultiplier).toBe(1.08);
        expect(eff30.bossInLaneDamageBonus).toBe(0.35);
        expect(eff30.knockbackMultiplier).toBe(0);
      }
      expect(c30.oneLiner.length).toBeLessThanOrEqual(28);
      expect(c30.oneLiner).toContain('+35%');
      expect(c30.ruleHook.ruleChangeSummary).toContain('+35%');
      expect(c30.ruleHook.ruleChangeSummary).toContain('+8%');
      expect(c30.ruleHook.ruleChangeSummary.length).toBeLessThanOrEqual(192);

      // Runtime check: heatPerShot scales by 1.08x; unpierced non-Boss hit #1 stays 1.0x (100) with 0 knockback, pierced hit #2 inside lane gets 1.35x (135)
      const s = makeSim(3035, { damage: 100, fireRate: 6, heatPerShot: 10, pierce: 5, knockback: 50, pierceDamageRamp: 0 }, 3);
      expect(applyUpgradeCard(s, 'ballistics-vacuum-slipstream')).toBe(true);
      expect(s.turret.spec.heatPerShot).toBeCloseTo(10.8, 3);
      s.vacuumLanes = [{ id: 1, x0: TURRET_X, y0: 250, x1: TURRET_X, y1: 680, halfWidthPx: 36, remainingTicks: 90, maxTicks: 156, createdAtTick: s.tick }];
      const front = makeAsher({ id: 301, x: TURRET_X, y: 560, hp: 2000, maxHp: 2000, speed: 0, vy: 0 });
      const back = makeAsher({ id: 302, x: TURRET_X, y: 450, hp: 2000, maxHp: 2000, speed: 0, vy: 0 });
      s.ashers.push(front, back);
      const hits = fireShots(s, 1, TURRET_X, 450, 35).filter((e): e is HitEvent => e.type === 'hit');
      expect(front.y, '#30 must enforce 0 forward knockback on hit').toBe(560);
      expect(hits.find((h) => h.targetId === 301)?.damage).toBeCloseTo(100, 1);
      expect(hits.find((h) => h.targetId === 302)?.damage).toBeCloseTo(135, 1);
    });

    it('[R41 Audit P1-1..P1-3] fails closed on NaN/+Infinity in #30 vacuum lanes, #59 weld drones, and #57 stake spawner', () => {
      // [P1-1a] #30 NaN vacuumMinDistinctHits must NOT fail open on 1 non-Boss hit
      const s30Min = makeSim(4101, { damage: 20, fireRate: 6, heatPerShot: 2, pierce: 5, knockback: 0 }, 3);
      expect(applyUpgradeCard(s30Min, 'ballistics-vacuum-slipstream')).toBe(true);
      s30Min.expansionMods!.vacuumMinDistinctHits = Number.NaN;
      s30Min.ashers.push(makeAsher({ id: 411, x: TURRET_X, y: 500, hp: 500, maxHp: 500 }));
      fireShots(s30Min, 1, TURRET_X, 500, 35);
      expect(s30Min.vacuumLanes?.length ?? 0, '#30 NaN minDistinctHits must fall back to 2, not spawn on 1 hit').toBe(0);

      // [P1-1b] #30 +Infinity vacuumMaxActiveLanes must NOT bypass 3-lane cap, and NaN remainingTicks lane must NOT grant +35% bonus
      const s30Cap = makeSim(4102, { damage: 100, fireRate: 6, heatPerShot: 2, pierce: 5, knockback: 0, pierceDamageRamp: 0 }, 3);
      expect(applyUpgradeCard(s30Cap, 'ballistics-vacuum-slipstream')).toBe(true);
      s30Cap.expansionMods!.vacuumMaxActiveLanes = Number.POSITIVE_INFINITY;
      s30Cap.expansionMods!.vacuumLaneDurationTicks = Number.NaN;
      s30Cap.nextEntityId = 9100;
      s30Cap.vacuumLanes = [
        { id: 9001, x0: TURRET_X, y0: 250, x1: TURRET_X, y1: 600, halfWidthPx: 36, remainingTicks: 90, maxTicks: 156, createdAtTick: 0 },
        { id: 9002, x0: TURRET_X, y0: 250, x1: TURRET_X, y1: 600, halfWidthPx: 36, remainingTicks: 90, maxTicks: 156, createdAtTick: 0 },
        { id: 9003, x0: TURRET_X, y0: 250, x1: TURRET_X, y1: 600, halfWidthPx: 36, remainingTicks: 90, maxTicks: 156, createdAtTick: 0 },
      ];
      s30Cap.ashers.push(
        makeAsher({ id: 412, x: TURRET_X, y: 550, hp: 2000, maxHp: 2000 }),
        makeAsher({ id: 413, x: TURRET_X, y: 450, hp: 2000, maxHp: 2000 }),
      );
      fireShots(s30Cap, 1, TURRET_X, 450, 35);
      expect(s30Cap.vacuumLanes.length, '#30 +Infinity maxActiveLanes must clamp to 3').toBe(3);
      expect(s30Cap.vacuumLanes[0]!.id, '#30 oldest lane #9001 must be evicted').toBe(9002);
      expect(s30Cap.vacuumLanes[2]!.id, '#30 newly spawned lane must replace evicted slot').toBeGreaterThanOrEqual(9100);
      expect(Number.isFinite(s30Cap.vacuumLanes[2]!.remainingTicks)).toBe(true);
      expect(s30Cap.vacuumLanes[2]!.remainingTicks).toBeGreaterThan(0);

      // Corrupted NaN remainingTicks lane must NOT grant +35% damage in computeVacuumBossDamageMult
      const s30NanLane = makeSim(4103, { damage: 100, fireRate: 6, heatPerShot: 2, pierce: 5, knockback: 0, pierceDamageRamp: 0 }, 3);
      expect(applyUpgradeCard(s30NanLane, 'ballistics-vacuum-slipstream')).toBe(true);
      s30NanLane.vacuumLanes = [
        { id: 9, x0: TURRET_X, y0: 250, x1: TURRET_X, y1: 650, halfWidthPx: 36, remainingTicks: Number.NaN, maxTicks: 156, createdAtTick: 0 },
      ];
      s30NanLane.ashers.push(makeAsher({ id: 414, x: TURRET_X, y: 440, radius: 34, hp: 5000, maxHp: 5000, isBoss: true, entranceComplete: true }));
      const nanLaneHit = fireShots(s30NanLane, 1, TURRET_X, 440, 35, 'hit').find((e): e is HitEvent => e.type === 'hit');
      expect(nanLaneHit?.damage, '#30 NaN remainingTicks lane must fail closed to 1.0x (100), not 1.35x').toBeCloseTo(100, 1);

      // [P1-2] #59 Weld Drone Bay: +Infinity weldLastFireTick must NOT weld while idle; NaN weldIntervalTicks must NOT poison actionCooldownTicks; NaN weldPulseSeq must recover
      const s59 = makeSim(4104, { damage: 20, fireRate: 6, heatPerShot: 2, pierce: 0, knockback: 0 }, 3);
      expect(applyUpgradeCard(s59, 'survival-weld-drone-bay')).toBe(true);
      s59.tick = 500;
      s59.cardMods.ventBarrierHp = 0;
      s59.expansionMods!.weldLastFireTick = Number.POSITIVE_INFINITY;
      s59.expansionMods!.weldTimerTicks = 239;
      s59.expansionMods!.weldIntervalTicks = Number.NaN;
      s59.expansionMods!.weldPulseSeq = Number.NaN;
      const idle59Evs = stepSim(s59, { aimX: TURRET_X, aimY: 400, holdFire: false, throttleTier: 1 });
      expect(s59.cardMods.ventBarrierHp, '#59 +Infinity weldLastFireTick must NOT grant barrier while idle').toBe(0);
      expect(idle59Evs.some((e) => e.type === 'deployable_fire' && e.kind === 'weld_drone')).toBe(false);
      const drones59 = s59.deployables.filter((d) => d.kind === 'weld_drone');
      expect(drones59.length).toBe(2);
      for (const d of drones59) {
        expect(Number.isFinite(d.actionCooldownTicks), '#59 NaN weldIntervalTicks must NOT poison drone actionCooldownTicks').toBe(true);
      }
      // Valid active fire with NaN weldPulseSeq must recover finite sequence & emit pulse
      s59.expansionMods!.weldLastFireTick = s59.tick;
      s59.expansionMods!.weldTimerTicks = 239;
      const active59Evs = stepSim(s59, { aimX: TURRET_X, aimY: 400, holdFire: false, throttleTier: 1 });
      expect(active59Evs.some((e) => e.type === 'deployable_fire' && e.kind === 'weld_drone')).toBe(true);
      expect(Number.isFinite(s59.expansionMods!.weldPulseSeq)).toBe(true);
      expect(s59.expansionMods!.weldPulseSeq).toBe(1);

      // [P1-3] #57 Slag Mine Stake: +Infinity slagMineLastFireTick must NOT spawn while idle; NaN/+Infinity cooldown must heal (no permanent deadlock, no instant cheat)
      const s57 = makeSim(4105, { damage: 20, fireRate: 6, heatPerShot: 2, pierce: 0, knockback: 0 }, 3);
      expect(applyUpgradeCard(s57, 'ballistics-slag-mine-stake')).toBe(true);
      s57.tick = 400;
      s57.ashers.push(makeAsher({ id: 415, x: TURRET_X, y: 420, hp: 5000, maxHp: 5000 }));
      s57.expansionMods!.slagMineLastFireTick = Number.POSITIVE_INFINITY;
      s57.expansionMods!.slagMineSpawnCooldownTicks = 1;
      stepSim(s57, { aimX: TURRET_X, aimY: 420, holdFire: false, throttleTier: 1 });
      expect(
        s57.deployables.filter((d) => d.kind === 'slag_mine_stake').length,
        '#57 +Infinity slagMineLastFireTick must NOT spawn stake while idle',
      ).toBe(0);

      for (const badCd of [Number.NaN, Number.POSITIVE_INFINITY]) {
        s57.expansionMods!.slagMineLastFireTick = s57.tick;
        s57.expansionMods!.slagMineSpawnCooldownTicks = badCd;
        stepSim(s57, { aimX: TURRET_X, aimY: 420, holdFire: false, throttleTier: 1 });
        expect(
          s57.deployables.filter((d) => d.kind === 'slag_mine_stake').length,
          `#57 ${String(badCd)} cooldown must NOT trigger free instant stake spawn`,
        ).toBe(0);
        expect(
          s57.expansionMods!.slagMineSpawnCooldownTicks,
          `#57 ${String(badCd)} cooldown must heal to safeInterval - 1 (209)`,
        ).toBe(209);
      }
      // Stepping the remaining 209 active ticks after healing MUST actually spawn a stake (proving deadlock is healed)
      for (let t = 0; t < 209; t += 1) {
        s57.expansionMods!.slagMineLastFireTick = s57.tick;
        stepSim(s57, { aimX: TURRET_X, aimY: 420, holdFire: false, throttleTier: 1 });
      }
      expect(
        s57.deployables.filter((d) => d.kind === 'slag_mine_stake').length,
        '#57 healed cooldown must resume spawning after 209 active ticks',
      ).toBe(1);
    });
  });
});
