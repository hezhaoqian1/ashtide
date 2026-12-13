import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CARD_BY_ID, UPGRADE_CARDS } from '../src/data/cards.ts';
import {
  ALL_UPGRADE_CARDS, BATCH3A_CARD_BY_ID, BATCH3A_EXPANSION_CARDS, BATCH3A_VISUAL_META_BY_ID,
  EXPANSION_CARD_BY_ID, EXPANSION_UPGRADE_CARDS, getCardVisualMeta, type AnyUpgradeCardDef,
} from '../src/data/cardsExpansion.ts';
import { TURRETS, TURRET_BY_ID } from '../src/data/turrets.ts';
import {
  applyExpansionConditionalDamageSoftCap,
  onMainHitAsherExpansion,
} from '../src/sim/cardsExpansion.ts';
import {
  ALL_IMPLEMENTED_UPGRADE_CARDS, ARMOR_MITIGATION_SCALE, DEFAULT_ASHER_SPEC, DEFAULT_TURRET_SPEC,
  DEFENSE_LINE_Y, EXPANSION_IMPLEMENTED_CARDS, EXPANSION_MAX_BURN_ZONES, MAX_DEPLOYABLES,
  ROAD_LEFT, ROAD_RIGHT, ROAD_TO_WORLD_SCALE, TOP_ENGAGE_Y, TURRET_X,
  applyExpansionCardEffect, applyFieldTuning, applyUpgradeCard, canDraftCard, createDefaultExpansionCardModifiers,
  createSimState, getCrossTideBarrierRetentionCap, hashSimState, onBeginTideExpansion, rollUpgradeChoices, stepSim, turretDefToCreateSimOptions,
  type Asher, type CinderletDetonateEvent, type HitEvent, type SimEvent, type SimState,
  type TideConfig, type TrenchSpikeEvent, type TurretHitEvent,
} from '../src/sim/index.ts';

const BATCH3A_IDS = [
  'chassis-cryo-inversion-core', 'ballistics-terminal-execution', 'ballistics-cluster-cinderlets',
  'survival-trench-baffle', 'survival-weld-drone-bay',
] as const;

const FULL_POOL_WITH_3A: readonly AnyUpgradeCardDef[] = ALL_UPGRADE_CARDS;

const emptyTideProvider = (tide: number): TideConfig => ({
  tide,
  name: `B3A第${tide}潮`,
  isBossTide: false,
  intermissionTicks: 0,
  groups: [{ spec: { ...DEFAULT_ASHER_SPEC, maxHp: 1000, speed: 0 }, count: 0, spawnIntervalTicks: 10, startDelayTicks: 0, laneX: [TURRET_X] }],
});

const makeAsher = (overrides: Partial<Asher> & { readonly id: number }): Asher => ({
  kind: 'ash-dragger', name: '痂灰蠕者', archetype: 'crawler', x: TURRET_X, y: 420, vx: 0, vy: 0,
  radius: 14, hp: 500, maxHp: 500, shield: 0, maxShield: 0, armor: 0, hardness: 0, speed: 0,
  contactDamage: 10, reward: 10, isBoss: false, formIndex: 0, hitFlashMs: 0, ...overrides,
});

function initSim(s: SimState, tide: number): SimState {
  s.tide = tide;
  s.tideState.totalToSpawn = 999;
  s.tideState.pendingSpawns = [{ spawnAtTick: 999_999, spec: { ...DEFAULT_ASHER_SPEC, maxHp: 100, speed: 0 }, laneX: TURRET_X }];
  return s;
}

const makeSim = (seed: number, spec: Partial<typeof DEFAULT_TURRET_SPEC> = {}, tide = 5): SimState =>
  initSim(
    createSimState(seed, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, spreadRad: 0, heatSpreadRad: 0, critChance: 0, ...spec },
      maxHp: 5000, enableUpgrades: false, upgradeCards: FULL_POOL_WITH_3A, tideProvider: emptyTideProvider,
    }),
    tide,
  );

const makeRealTurret = (seed: number, id: keyof typeof TURRET_BY_ID, tide = 5): SimState =>
  initSim(
    createSimState(seed, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID[id]),
      maxHp: 5000, enableUpgrades: false, upgradeCards: FULL_POOL_WITH_3A, tideProvider: emptyTideProvider,
    }),
    tide,
  );

function fireOnce(s: SimState, aimX: number, aimY: number, ticks = 45, throttleTier: 0 | 1 | 2 | 3 = 1): SimEvent[] {
  const evs: SimEvent[] = [];
  s.turret.fireCooldown = 0;
  for (let t = 0; t < ticks; t += 1) evs.push(...stepSim(s, { aimX, aimY, holdFire: t === 0, throttleTier }));
  return evs;
}

describe('Batch 3A expansion cards (#26, #33, #39, #52, #59)', () => {
  it('enforces promoted live registration (30/50), backward-compat Batch 3A exports, copy redlines, conflicts/exclusions, 98-key CardModifiers, and sim purity', () => {
    expect(EXPANSION_UPGRADE_CARDS.length).toBe(30); expect(EXPANSION_IMPLEMENTED_CARDS.length).toBe(30);
    expect(ALL_UPGRADE_CARDS.length).toBe(UPGRADE_CARDS.length + 30); expect(ALL_IMPLEMENTED_UPGRADE_CARDS.length).toBe(50);
    expect(BATCH3A_EXPANSION_CARDS.map((c) => c.id)).toEqual([...BATCH3A_IDS]);
    for (const id of BATCH3A_IDS) {
      expect(EXPANSION_CARD_BY_ID[id]).toBe(BATCH3A_CARD_BY_ID[id]);
    }

    const base = createSimState(300001);
    expect(Object.keys(base.cardMods).length).toBe(98); expect(base.expansionMods).toBeUndefined();

    const forbidden = /僵尸|丧尸|波次|(?<![a-z])zombies?(?![a-z])|(?<![a-z])plants?(?![a-z])|(?<![a-z])zergs?(?![a-z])|(?<![a-z])waves?(?![a-z])|(?<![a-z])boss(?:es)?(?![a-z])/iu;
    const staleNamesRe = /冷膛点射|蓄荷雷链|裂潮收割/;
    const devCopyRe = /\(\s*\d+\s*,\s*\d+\s*\)|x\s*[∈=]|y\s*[∈=]|px|单位|路宽|路距|距内|\d+u\b|max\(|min\(|√/i;
    const allKnown = { ...CARD_BY_ID, ...EXPANSION_CARD_BY_ID, ...BATCH3A_CARD_BY_ID };

    for (const id of BATCH3A_IDS) {
      const card = BATCH3A_CARD_BY_ID[id]!; const meta = getCardVisualMeta(id)!;
      expect(meta).toBe(BATCH3A_VISUAL_META_BY_ID[id]);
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
    expect(BATCH3A_CARD_BY_ID['chassis-cryo-inversion-core']!.draftPolicy.conflictsWithCardIds).toContain('chassis-redline-governor');
    expect(BATCH3A_CARD_BY_ID['chassis-cryo-inversion-core']!.draftPolicy.exclusiveGroup).toBe('redline_window_override');
    expect(BATCH3A_CARD_BY_ID['survival-weld-drone-bay']!.draftPolicy.exclusiveGroup).toBe('barrier_engine');
    for (const t of TURRETS) expect(Math.abs(Math.round(t.hull.tideClearRepair * 0.6) / t.hull.tideClearRepair - 0.6)).toBeLessThanOrEqual(0.025 + 1e-9);

    for (const tid of ['cinderlob', 'ashrain', 'mawbore'] as const) expect(applyUpgradeCard(makeRealTurret(301, tid, 5), 'ballistics-terminal-execution')).toBe(false);
    for (const tid of ['ridgebreaker', 'ashlance', 'tidereel'] as const) expect(applyUpgradeCard(makeRealTurret(304, tid, 5), 'ballistics-terminal-execution')).toBe(true);
    for (const cid of ['chassis-redline-governor', 'chassis-cold-bore-chamber', 'chassis-overheat-blast', 'chassis-furnace-overpressure', 'survival-emergency-purge-shield', 'chassis-quench-discharge']) {
      const s = makeRealTurret(310, 'ridgebreaker', 5);
      expect(applyUpgradeCard(s, 'chassis-cryo-inversion-core')).toBe(true); expect(applyUpgradeCard(s, cid)).toBe(false);
    }
    for (const cid of ['survival-emergency-purge-shield', 'survival-aegis-discharge', 'survival-kinetic-bulwark-slam', 'ballistics-capacitor-strike', 'ballistics-cluster-cinderlets', 'ballistics-terminal-execution', 'tide-split-harvest', 'ballistics-sniper-horizon', 'chassis-gearshift-surge']) {
      const s = makeRealTurret(320, 'ridgebreaker', 5);
      expect(applyUpgradeCard(s, 'survival-weld-drone-bay')).toBe(true); expect(applyUpgradeCard(s, cid)).toBe(false);
    }

    const simSrc = readFileSync(resolve(process.cwd(), 'src/sim/cardsExpansion.ts'), 'utf8');
    expect(/\bMath\.random\b|\bDate\.now\b|\bperformance\.now\b|\bwindow\b|\bdocument\b|\bphaser\b|\bshockwave\b|\bas\s+any\b/i.test(simSrc)).toBe(false);
  });

  it('#26 chassis-cryo-inversion-core: shifts Redline to [10%,35%], scales >45% fireRate down to 0.67x at 100% (-6%/10%), cuts OH lock 25%, cools at 0.90x, excludes cinderlob', () => {
    const s = makeSim(2601, { damage: 100, fireRate: 5, heatPerShot: 5, coolRate: 20, overheatCoolRate: 25, overheatUnlockRatio: 0.25 }, 5);
    expect(applyUpgradeCard(s, 'chassis-cryo-inversion-core')).toBe(true);
    expect(s.turret.redlineMinRatio).toBe(0.1);
    expect(s.turret.redlineMaxRatio).toBe(0.35);
    expect(s.turret.spec.coolRate).toBeCloseTo(18, 2);

    const probe = (heat: number): { dmg: number; cd: number; inRedline: boolean } => {
      const t = makeSim(2602, { damage: 100, fireRate: 5, heatPerShot: 2, coolRate: 0, pierce: 0 }, 5);
      applyUpgradeCard(t, 'chassis-cryo-inversion-core');
      t.turret.heat = heat;
      const target = makeAsher({ id: 1, x: TURRET_X, y: 500, hp: 1000, maxHp: 1000 });
      t.ashers.push(target);
      const ev0 = stepSim(t, { aimX: TURRET_X, aimY: 500, holdFire: true, throttleTier: 1 });
      const cd = t.turret.fireCooldown;
      const fireEv = ev0.find((e) => e.type === 'fire');
      for (let i = 0; i < 35; i += 1) stepSim(t, { aimX: TURRET_X, aimY: 500, holdFire: false, throttleTier: 1 });
      return { dmg: 1000 - target.hp, cd, inRedline: fireEv?.type === 'fire' && fireEv.inRedline === true };
    };

    const [at0, at20, at33, at44, at65, at80, at95, at100] = [0, 20, 33, 44, 65, 80, 95, 100].map(probe) as ReturnType<typeof probe>[];
    expect(at0!.inRedline).toBe(false); expect(at0!.dmg).toBeCloseTo(100, 1); expect(at0!.cd).toBeCloseTo(1 / 5, 4);
    expect(at20!.inRedline).toBe(true); expect(at20!.dmg).toBeCloseTo(145, 1); expect(at20!.cd).toBeCloseTo(1 / (5 * 1.1), 4);
    expect(at33!.inRedline).toBe(true); expect(at33!.dmg).toBeCloseTo(145, 1); expect(at33!.cd).toBeCloseTo(1 / (5 * 1.1), 4);
    expect(at44!.inRedline).toBe(false); expect(at44!.dmg).toBeCloseTo(100, 1); expect(at44!.cd).toBeCloseTo(1 / 5, 4);
    expect(at65!.cd).toBeCloseTo(1 / (5 * 0.88), 4);
    expect(at80!.inRedline).toBe(false); expect(at80!.dmg).toBeCloseTo(100, 1); expect(at80!.cd).toBeCloseTo(1 / (5 * 0.79), 4);
    expect(at95!.cd).toBeCloseTo(1 / (5 * 0.7), 4);
    expect(at100!.cd).toBeCloseTo(1 / (5 * 0.67), 4);

    // Overheat lock 25% shorter (0.75x) & passive cooling 0.90x in real stepSim
    const measureOh = (withCard: boolean): { ticks: number; lockSec: number } => {
      const m = makeSim(2603, { fireRate: 10, heatPerShot: 60, coolRate: 20, overheatCoolRate: 25, overheatUnlockRatio: 0.25 }, 5);
      if (withCard) applyUpgradeCard(m, 'chassis-cryo-inversion-core');
      m.turret.heat = 95;
      stepSim(m, { aimX: TURRET_X, aimY: 400, holdFire: true, throttleTier: 1 });
      const lockSec = m.turret.overheatCycleInitialLockSec ?? 0;
      let ticks = 0;
      while (m.turret.overheated && ticks < 400) { stepSim(m, { aimX: TURRET_X, aimY: 400, holdFire: false, throttleTier: 1 }); ticks += 1; }
      return { ticks, lockSec };
    };
    const baseOh = measureOh(false);
    const cryoOh = measureOh(true);
    expect(cryoOh.lockSec).toBeCloseTo(baseOh.lockSec * 0.75, 4);
    expect(Math.abs(cryoOh.ticks - baseOh.ticks * 0.75)).toBeLessThanOrEqual(1);

    const cBase = makeSim(2604, { coolRate: 20 }, 5);
    const cCryo = makeSim(2604, { coolRate: 20 }, 5);
    applyUpgradeCard(cCryo, 'chassis-cryo-inversion-core');
    cBase.turret.heat = 50; cCryo.turret.heat = 50;
    for (let i = 0; i < 60; i += 1) {
      stepSim(cBase, { aimX: TURRET_X, aimY: 400, holdFire: false, throttleTier: 1 });
      stepSim(cCryo, { aimX: TURRET_X, aimY: 400, holdFire: false, throttleTier: 1 });
    }
    expect(50 - cCryo.turret.heat).toBeCloseTo((50 - cBase.turret.heat) * 0.9, 2);
  });

  it('#33 ballistics-terminal-execution: -1 pierce (min 1), 50% non-terminal crit, 1.35x guaranteed crit terminal, +2 refund (cap 2), tidereel & non-ricochet', () => {
    const s = makeRealTurret(3301, 'ridgebreaker', 3);
    s.turret.spec = { ...s.turret.spec, critChance: 0, critMultiplier: 2.0, knockback: 0 };
    expect(applyUpgradeCard(s, 'ballistics-terminal-execution')).toBe(true);
    for (let i = 1; i <= 10; i += 1) s.ashers.push(makeAsher({ id: i, x: TURRET_X, y: 740 - i * 48, hp: 200, maxHp: 200 }));
    const hits = fireOnce(s, TURRET_X, 200, 60).filter((e): e is HitEvent => e.type === 'hit');
    expect(hits.map((h) => h.targetId)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    for (let idx = 0; idx < hits.length; idx += 1) {
      const isTerm = idx === 2 || idx === 4 || idx === 6;
      expect(hits[idx]!.isCrit).toBe(isTerm);
      expect(hits[idx]!.damage).toBeCloseTo(isTerm ? 270 : 100, 1);
    }
    expect(s.ashers.find((a) => a.id === 8)?.hp).toBe(200);

    // Non-kill terminal does NOT refund; spec.pierce=0 clamps to 1 hit & refunds on kill
    const noKill = makeRealTurret(3302, 'ridgebreaker', 3);
    noKill.turret.spec = { ...noKill.turret.spec, critChance: 0, critMultiplier: 2.0, knockback: 0 };
    applyUpgradeCard(noKill, 'ballistics-terminal-execution');
    for (let i = 1; i <= 7; i += 1) noKill.ashers.push(makeAsher({ id: i, x: TURRET_X, y: 740 - i * 48, hp: 1000, maxHp: 1000 }));
    const nkHits = fireOnce(noKill, TURRET_X, 200, 60).filter((e): e is HitEvent => e.type === 'hit');
    expect(nkHits.length).toBe(3);
    expect(nkHits[0]!.isCrit).toBe(false);
    expect(nkHits[0]!.damage).toBeCloseTo(100, 1);
    expect(nkHits[2]!.isCrit).toBe(true);
    expect(nkHits[2]!.damage).toBeCloseTo(270, 1);

    const oneHit = makeSim(3303, { damage: 50, pierce: 0, critChance: 0, critMultiplier: 2.0 }, 3);
    applyUpgradeCard(oneHit, 'ballistics-terminal-execution');
    oneHit.ashers.push(makeAsher({ id: 1, x: TURRET_X, y: 600, hp: 100, maxHp: 100 }), makeAsher({ id: 2, x: TURRET_X, y: 500, hp: 500, maxHp: 500 }));
    const ohHits = fireOnce(oneHit, TURRET_X, 400, 50).filter((e): e is HitEvent => e.type === 'hit');
    expect(ohHits.length).toBe(2);
    expect(ohHits[0]!.isCrit).toBe(true); expect(ohHits[0]!.damage).toBeCloseTo(135, 1);
    expect(ohHits[1]!.isCrit).toBe(false); expect(ohHits[1]!.damage).toBeCloseTo(50, 1);

    // tidereel returning_blade outbound terminal kill refunds +2 pierce; #05 ricochet child is never terminal
    const reel = makeRealTurret(3304, 'tidereel', 3);
    reel.turret.spec = { ...reel.turret.spec, critChance: 0, critMultiplier: 2.0, knockback: 0 };
    applyUpgradeCard(reel, 'ballistics-terminal-execution');
    for (let i = 1; i <= 5; i += 1) reel.ashers.push(makeAsher({ id: i, x: TURRET_X, y: 740 - i * 48, hp: 50, maxHp: 50 }));
    const rHits = fireOnce(reel, TURRET_X, 300, 60).filter((e): e is HitEvent => e.type === 'hit');
    expect(rHits.length).toBeGreaterThanOrEqual(5);
    expect(rHits[0]!.isCrit).toBe(false); expect(rHits[1]!.isCrit).toBe(false); expect(rHits[2]!.isCrit).toBe(true);
    expect(rHits[3]!.isCrit).toBe(false); expect(rHits[4]!.isCrit).toBe(true);

    const rico = makeSim(3305, { damage: 100, pierce: 0, critChance: 0, critMultiplier: 2.0 }, 3);
    applyUpgradeCard(rico, 'ballistics-ricochet-edge');
    applyUpgradeCard(rico, 'ballistics-terminal-execution');
    rico.ashers.push(makeAsher({ id: 1, x: TURRET_X, y: 620, hp: 5000, maxHp: 5000 }), makeAsher({ id: 2, x: TURRET_X + 60, y: 600, hp: 5000, maxHp: 5000 }));
    const rcHits = fireOnce(rico, TURRET_X, 620, 45).filter((e): e is HitEvent => e.type === 'hit');
    const rcHit1 = rcHits.find((h) => h.targetId === 1)!;
    const rcHit2 = rcHits.find((h) => h.targetId === 2)!;
    expect(rcHit1.isCrit).toBe(true);
    expect(rcHit2.isCrit).toBe(false);
    expect(rcHit2.damage).toBeCloseTo(86, 1);

    // [R1 P2-1] tidereel return pass + #05 ricochet: terminal kill must refund pierce BEFORE bounce reservation
    const rr = makeSim(3306, { ...turretDefToCreateSimOptions(TURRET_BY_ID.tidereel).turretSpec, id: 'custom-blade', damage: 100, pierce: 1, critChance: 0, critMultiplier: 2.0, knockback: 0, spreadRad: 0, heatSpreadRad: 0 }, 3);
    expect(applyUpgradeCard(rr, 'ballistics-ricochet-edge')).toBe(true); expect(applyUpgradeCard(rr, 'ballistics-terminal-execution')).toBe(true);
    rr.turret.fireCooldown = 0;
    for (let t = 0; t < 120; t += 1) {
      stepSim(rr, { aimX: TURRET_X, aimY: 460, holdFire: t === 0, throttleTier: 1 });
      if (rr.projectiles[0]?.bladePhase === 'return') { stepSim(rr, { aimX: TURRET_X, aimY: 460, holdFire: false, throttleTier: 1 }); break; }
    }
    const retProj = rr.projectiles[0]!;
    expect(retProj.bladePhase).toBe('return'); expect(retProj.bouncesLeft).toBeGreaterThan(0); expect(retProj.pierceLeft).toBe(0);
    const rLen = Math.hypot(retProj.vx, retProj.vy); const dx = retProj.vx / rLen; const dy = retProj.vy / rLen;
    const ax = retProj.x + dx * 24; const ay = retProj.y + dy * 24;
    rr.ashers.push(makeAsher({ id: 1, x: ax, y: ay, hp: 50, maxHp: 50 }), makeAsher({ id: 2, x: ax + dx * 34, y: ay + dy * 34, hp: 500, maxHp: 500 }), makeAsher({ id: 3, x: ax - dy * 50, y: ay + dx * 50, hp: 500, maxHp: 500 }));
    const retHits: HitEvent[] = [];
    for (let t = 0; t < 45; t += 1) for (const e of stepSim(rr, { aimX: TURRET_X, aimY: 460, holdFire: false, throttleTier: 1 })) if (e.type === 'hit') retHits.push(e);
    expect(retHits.find((h) => h.targetId === 1)?.isCrit).toBe(true); expect(retHits.some((h) => h.targetId === 2)).toBe(true); expect(retHits.find((h) => h.targetId === 3)?.isCrit).toBe(false);
  });

  it('#39 ballistics-cluster-cinderlets: caps critMult<=1.28, spawns 3 bounded mines (0.40s CD, cap 18), 0.25s-armed proximity / 1.45s max-fuse non-recursive blast, #33 combo, tide clear', () => {
    const s = makeRealTurret(3901, 'ridgebreaker', 3);
    s.turret.spec = { ...s.turret.spec, critChance: 1.0, critMultiplier: 1.85, knockback: 0 };
    expect(applyUpgradeCard(s, 'ballistics-cluster-cinderlets')).toBe(true);
    applyFieldTuning(s, 'tuning-heavy-barrels');
    const tuningMult = 1 + s.cardMods.tuningDamageBonus;

    const target = makeAsher({ id: 1, x: ROAD_LEFT + 10, y: 450, hp: 5000, maxHp: 5000, armor: 50 });
    s.ashers.push(target);
    const shotEvs = fireOnce(s, target.x, target.y, 25);
    const mainHit = shotEvs.find((e): e is HitEvent => e.type === 'hit')!;
    expect(mainHit.isCrit).toBe(true);
    expect(mainHit.damage).toBeCloseTo(100 * 1.28 * tuningMult * (ARMOR_MITIGATION_SCALE / (ARMOR_MITIGATION_SCALE + 50 * (1 - 0.68))), 1);
    expect(s.cinderlets?.length).toBe(3);
    for (const m of s.cinderlets!) {
      expect(m.x).toBeGreaterThanOrEqual(ROAD_LEFT + 18); expect(m.x).toBeLessThanOrEqual(ROAD_RIGHT - 18);
      expect(m.y).toBeGreaterThanOrEqual(TOP_ENGAGE_Y + 12); expect(m.y).toBeLessThanOrEqual(DEFENSE_LINE_Y - 12);
      expect(m.blastRadiusPx).toBeCloseTo(40 * ROAD_TO_WORLD_SCALE, 3);
      expect(m.damage).toBeCloseTo(28 * tuningMult, 2);
      expect(m.maxFuseTicks).toBe(87);
    }

    const detEvs: CinderletDetonateEvent[] = [];
    for (let t = 0; t < 90; t += 1) {
      for (const e of stepSim(s, { aimX: target.x, aimY: target.y, holdFire: false, throttleTier: 1 })) {
        if (e.type === 'cinderlet_detonate') detEvs.push(e);
      }
    }
    expect(detEvs.length).toBe(3);
    expect(s.cinderlets?.length ?? 0).toBe(0);
    expect(detEvs[0]!.damage).toBeCloseTo(28 * tuningMult, 2);

    // Explicit 24-tick (0.40s) trigger cooldown enforcement
    const cdSim = makeSim(3906, { damage: 40, pierce: 0, critChance: 1.0, critMultiplier: 1.5, fireRate: 60, heatPerShot: 0 }, 3);
    applyUpgradeCard(cdSim, 'ballistics-cluster-cinderlets'); cdSim.ashers.push(makeAsher({ id: 1, x: TURRET_X, y: 760, hp: 99999, maxHp: 99999 }));
    fireOnce(cdSim, TURRET_X, 760, 4); expect(cdSim.cinderlets?.length).toBe(3); expect(cdSim.expansionMods!.cinderletCooldownTicks).toBeGreaterThan(0);
    fireOnce(cdSim, TURRET_X, 760, 4); expect(cdSim.cinderlets?.length).toBe(3);
    for (let t = 0; t < 24; t += 1) stepSim(cdSim, { aimX: TURRET_X, aimY: 760, holdFire: false, throttleTier: 1 });
    expect(cdSim.expansionMods!.cinderletCooldownTicks).toBe(0);
    const liveBeforeSecond = cdSim.cinderlets?.length ?? 0;
    fireOnce(cdSim, TURRET_X, 760, 4); expect(cdSim.cinderlets?.length).toBe(liveBeforeSecond + 3); expect(cdSim.expansionMods!.cinderletCooldownTicks).toBeGreaterThan(18);

    // Low-damage turret uncapped formula (ashrain: 6 + 18 * 0.22 = 9.96), #05 ricochet non-spawn, and tide transition clear
    const low = makeRealTurret(3904, 'ashrain', 3);
    low.turret.spec = { ...low.turret.spec, critChance: 1.0, spreadRad: 0, heatSpreadRad: 0 };
    applyUpgradeCard(low, 'ballistics-cluster-cinderlets');
    low.ashers.push(makeAsher({ id: 1, x: TURRET_X, y: 650, hp: 5000, maxHp: 5000 }));
    fireOnce(low, TURRET_X, 650, 20);
    expect(low.cinderlets?.length).toBe(3);
    expect(low.cinderlets![0]!.damage).toBeCloseTo(6 + low.turret.spec.damage * 0.22, 2);
    onBeginTideExpansion(low, []);
    expect(low.cinderlets?.length ?? 0).toBe(0);
    // Ricochet child crit never triggers cinderlets (even when cooldown = 0)
    const rc = makeSim(3905, { damage: 50, pierce: 0, critChance: 1.0, critMultiplier: 1.8 }, 3);
    applyUpgradeCard(rc, 'ballistics-ricochet-edge'); applyUpgradeCard(rc, 'ballistics-cluster-cinderlets');
    rc.ashers.push(makeAsher({ id: 1, x: TURRET_X, y: 620, hp: 5000, maxHp: 5000 }), makeAsher({ id: 2, x: TURRET_X + 60, y: 600, hp: 5000, maxHp: 5000 }));
    rc.turret.fireCooldown = 0;
    let clearedAfterMain = false;
    for (let t = 0; t < 40; t += 1) {
      stepSim(rc, { aimX: TURRET_X, aimY: 620, holdFire: t === 0, throttleTier: 1 });
      if (!clearedAfterMain && (rc.cinderlets?.length ?? 0) === 3) { rc.cinderlets!.length = 0; rc.expansionMods!.cinderletCooldownTicks = 0; clearedAfterMain = true; }
    }
    expect(clearedAfterMain).toBe(true);
    expect(rc.ashers[1]!.hp).toBeLessThan(5000);
    expect(rc.cinderlets?.length ?? 0).toBe(0);

    // Global cap 18 eviction + #33 x #39 combo
    const capSim = makeSim(3902, { damage: 20, critChance: 1.0, critMultiplier: 2.0, fireRate: 60, heatPerShot: 0, pierce: 0 }, 3);
    applyUpgradeCard(capSim, 'ballistics-cluster-cinderlets');
    capSim.ashers.push(makeAsher({ id: 1, x: TURRET_X, y: 760, hp: 99999, maxHp: 99999 }));
    for (let b = 0; b < 8; b += 1) {
      capSim.expansionMods!.cinderletCooldownTicks = 0; capSim.turret.fireCooldown = 0;
      for (const m of capSim.cinderlets ?? []) m.fuseTicksLeft = m.maxFuseTicks;
      stepSim(capSim, { aimX: TURRET_X, aimY: 760, holdFire: true, throttleTier: 1 });
      stepSim(capSim, { aimX: TURRET_X, aimY: 760, holdFire: false, throttleTier: 1 });
      expect(capSim.cinderlets?.length ?? 0).toBeLessThanOrEqual(18);
    }
    expect(capSim.cinderlets!.length).toBe(18);

    const combo = makeRealTurret(3903, 'ridgebreaker', 3);
    combo.turret.spec = { ...combo.turret.spec, critChance: 0, critMultiplier: 1.85, knockback: 0 };
    expect(applyUpgradeCard(combo, 'ballistics-terminal-execution')).toBe(true);
    expect(applyUpgradeCard(combo, 'ballistics-cluster-cinderlets')).toBe(true);
    for (let i = 1; i <= 5; i += 1) combo.ashers.push(makeAsher({ id: i, x: TURRET_X, y: 740 - i * 48, hp: 500, maxHp: 500 }));
    const cEvs = fireOnce(combo, TURRET_X, 200, 40);
    const cHits = cEvs.filter((e): e is HitEvent => e.type === 'hit');
    const cDets = cEvs.filter((e): e is CinderletDetonateEvent => e.type === 'cinderlet_detonate');
    expect(cHits[2]!.isCrit).toBe(true);
    expect(cHits[2]!.damage).toBeCloseTo(100 * 1.35 * 1.28, 1);
    expect((combo.cinderlets?.length ?? 0) + cDets.length).toBe(3);
  });

  it('#52 survival-trench-baffle: 0.72x hull-only melee/breach/boss-melee, 1.45x spit/boss-barrage, upward semicircle spikes (120px, 26 dmg, 42% shred, 84t CD)', () => {
    const s = makeSim(5201, { damage: 10 }, 3);
    expect(applyUpgradeCard(s, 'survival-trench-baffle')).toBe(true);
    applyFieldTuning(s, 'tuning-heavy-barrels');
    const tuningMult = 1 + s.cardMods.tuningDamageBonus;

    const breacher = makeAsher({ id: 1, x: TURRET_X, y: DEFENSE_LINE_Y - 1, speed: 120, vy: 120, contactDamage: 100 });
    const inRange = makeAsher({ id: 2, x: TURRET_X + 40, y: DEFENSE_LINE_Y - 50, hp: 300, maxHp: 300, armor: 100 });
    const outRange = makeAsher({ id: 3, x: TURRET_X + 160, y: DEFENSE_LINE_Y - 50, hp: 300, maxHp: 300 });
    const belowLine = makeAsher({ id: 4, x: TURRET_X, y: DEFENSE_LINE_Y + 5, hp: 300, maxHp: 300, isBoss: true, entranceComplete: true, stopRange: 999 });
    s.ashers.push(breacher, inRange, outRange, belowLine);
    const hp0 = s.hp;
    const ev1 = stepSim(s, { aimX: TURRET_X, aimY: 300, holdFire: false, throttleTier: 1 });
    expect(hp0 - s.hp).toBeCloseTo(72, 2);
    const spikes = ev1.filter((e): e is TrenchSpikeEvent => e.type === 'trench_spike');
    expect(spikes.length).toBe(1);
    expect(spikes[0]!.radiusPx).toBeCloseTo(160 * ROAD_TO_WORLD_SCALE, 3);
    expect(spikes[0]!.damage).toBeCloseTo(26 * tuningMult, 2);
    expect(spikes[0]!.hitCount).toBe(1);
    expect(300 - inRange.hp).toBeCloseTo(26 * tuningMult * (ARMOR_MITIGATION_SCALE / (ARMOR_MITIGATION_SCALE + 100 * (1 - 0.42))), 1);
    expect(outRange.hp).toBe(300); expect(belowLine.hp).toBe(300);
    expect(s.expansionMods!.trenchSpikeCooldownTicks).toBe(84);

    // Cooldown suppresses spikes while preserving 0.72x; after 84t, spit & boss barrage take 1.45x with NO spikes
    const hp2 = s.hp;
    s.ashers.push(makeAsher({ id: 5, x: TURRET_X, y: DEFENSE_LINE_Y - 1, speed: 120, vy: 120, contactDamage: 50 }));
    const ev2 = stepSim(s, { aimX: TURRET_X, aimY: 300, holdFire: false, throttleTier: 1 });
    expect(hp2 - s.hp).toBeCloseTo(36, 2);
    expect(ev2.filter((e) => e.type === 'trench_spike').length).toBe(0);

    for (let t = 0; t < 84; t += 1) stepSim(s, { aimX: TURRET_X, aimY: 300, holdFire: false, throttleTier: 1 });
    expect(s.expansionMods!.trenchSpikeCooldownTicks).toBe(0);
    s.ashers.push(makeAsher({ id: 6, archetype: 'spitter', x: TURRET_X, y: DEFENSE_LINE_Y - 300, stopRange: 300, contactDamage: 20, rangedAttackIntervalTicks: 60, rangedCooldownTicks: 1 }));
    const hp3 = s.hp;
    const ev3 = stepSim(s, { aimX: TURRET_X, aimY: 300, holdFire: false, throttleTier: 1 });
    expect(ev3.find((e): e is TurretHitEvent => e.type === 'turret_hit' && e.attackKind === 'spit')?.damage).toBeCloseTo(29, 2);
    expect(hp3 - s.hp).toBeCloseTo(29, 2);
    expect(ev3.filter((e) => e.type === 'trench_spike').length).toBe(0);

    // Boss melee (0.72x hull DR + spike) vs Boss ranged barrage (1.45x, no spike)
    const bMelee = makeSim(5202, { damage: 10 }, 5);
    applyUpgradeCard(bMelee, 'survival-trench-baffle');
    bMelee.ashers.push(makeAsher({ id: 10, x: TURRET_X, y: DEFENSE_LINE_Y, isBoss: true, entranceComplete: true, contactDamage: 100, meleeAttackIntervalTicks: 60, meleeAttackCooldownTicks: 1 }));
    const bmHp = bMelee.hp;
    const bmEv = stepSim(bMelee, { aimX: TURRET_X, aimY: 300, holdFire: false, throttleTier: 1 });
    expect(bmHp - bMelee.hp).toBeCloseTo(72, 2);
    expect(bmEv.filter((e) => e.type === 'trench_spike').length).toBe(1);

    const bBar = makeSim(5203, { damage: 10 }, 10);
    applyUpgradeCard(bBar, 'survival-trench-baffle');
    bBar.ashers.push(makeAsher({
      id: 11, kind: 'tidebringer-veilcaster', tidebringerId: 'tidebringer-veilcaster', formIndex: 2,
      isBoss: true, entranceComplete: true, x: TURRET_X, y: 500, stopRange: 380, hp: 1000, maxHp: 2000,
      telegraphKind: 'ranged_barrage', telegraphTicksLeft: 1, telegraphTotalTicks: 57,
    }));
    const bbHp = bBar.hp;
    const bbEv = stepSim(bBar, { aimX: TURRET_X, aimY: 300, holdFire: false, throttleTier: 1 });
    expect(bbEv.find((e): e is TurretHitEvent => e.type === 'turret_hit' && e.attackKind === 'barrage')?.damage).toBeCloseTo(8.7, 2);
    expect(bbHp - bBar.hp).toBeCloseTo(8.7, 2);
    expect(bbEv.filter((e) => e.type === 'trench_spike').length).toBe(0);

    // Barrier-absorbed melee contact (0 hull loss) absorbs 1.0x raw damage (no barrier EHP amplification) and triggers trench spikes
    const bar = makeSim(5204, { damage: 10 }, 3); applyUpgradeCard(bar, 'survival-trench-baffle');
    bar.cardMods.ventBarrierMax = 100; bar.cardMods.ventBarrierHp = 100;
    const barTarget = makeAsher({ id: 21, x: TURRET_X + 35, y: DEFENSE_LINE_Y - 40, hp: 200, maxHp: 200 });
    bar.ashers.push(makeAsher({ id: 20, x: TURRET_X, y: DEFENSE_LINE_Y - 1, speed: 120, vy: 120, contactDamage: 100 }), barTarget);
    const barHp0 = bar.hp; const barEv = stepSim(bar, { aimX: TURRET_X, aimY: 300, holdFire: false, throttleTier: 1 });
    expect(bar.hp).toBe(barHp0); expect(bar.cardMods.ventBarrierHp).toBeCloseTo(0, 2);
    expect(barEv.filter((e) => e.type === 'trench_spike').length).toBe(1); expect(barTarget.hp).toBeCloseTo(174, 1);
  });

  it('#59 survival-weld-drone-bay: 0% crit, 0.60x tide repair, separate wall drones, active-fire/OH gates, 1.5x Tier 0, 24/tide barrier & 10/tide hull cap', () => {
    const s = makeSim(5901, { damage: 20, fireRate: 6, heatPerShot: 1, coolRate: 30, critChance: 1.0, critMultiplier: 2.0 }, 1);
    expect(applyUpgradeCard(s, 'survival-weld-drone-bay')).toBe(true);
    expect(s.turret.spec.critChance).toBe(0);
    expect(s.cardMods.tideRepairMultiplier).toBeCloseTo(0.6, 4);
    expect(s.deployables.filter((d) => d.kind === 'weld_drone').length).toBe(2);

    // Separate wall-mount budget: 2 weld_drones MUST NOT starve 6 highway deployables
    applyUpgradeCard(s, 'ballistics-slag-mine-stake');
    for (let i = 0; i < MAX_DEPLOYABLES - 1; i += 1) {
      s.deployables.push({ id: 700 + i, kind: 'arc_pylon', x: 100 + i * 50, y: 400, radius: 18, permanent: false, remainingTicks: 900, maxTicks: 900, actionCooldownTicks: 90, relayCooldownTicks: 0, hp: 0, maxHp: 0, createdAtTick: 1, side: 0 });
    }
    for (let t = 0; t < 230; t += 1) { s.turret.heat = 0; stepSim(s, { aimX: TURRET_X, aimY: 400, holdFire: t % 60 === 0, throttleTier: 1 }); }
    expect(s.deployables.filter((d) => d.kind === 'slag_mine_stake').length).toBe(1);
    expect(s.deployables.filter((d) => d.kind === 'weld_drone').length).toBe(2);

    // Zero crit even with #21 gearshift surge (+14%) & #12 sniper (+14% far crit)
    const cSim = makeSim(5902, { damage: 20, critChance: 0.9, heatPerShot: 0 }, 1);
    applyUpgradeCard(cSim, 'chassis-gearshift-surge'); applyUpgradeCard(cSim, 'ballistics-sniper-horizon');
    applyExpansionCardEffect(cSim, BATCH3A_CARD_BY_ID['survival-weld-drone-bay']!.ruleHook.effects[0]!);
    cSim.ashers.push(makeAsher({ id: 1, x: TURRET_X, y: 150, hp: 5000, maxHp: 5000 }));
    stepSim(cSim, { aimX: TURRET_X, aimY: 150, holdFire: false, throttleTier: 2 });
    const cHits = fireOnce(cSim, TURRET_X, 150, 55, 2).filter((e): e is HitEvent => e.type === 'hit');
    expect(cHits.length).toBeGreaterThan(0);
    expect(cHits.every((h) => !h.isCrit)).toBe(true);

    // Pure idle, stale-fire (>168t), and overheat all pause weld timer
    const idle = makeSim(5903, { heatPerShot: 0 }, 1);
    applyUpgradeCard(idle, 'survival-weld-drone-bay');
    for (let t = 0; t < 300; t += 1) stepSim(idle, { aimX: TURRET_X, aimY: 400, holdFire: false, throttleTier: 0 });
    expect(idle.cardMods.ventBarrierHp).toBe(0); expect(idle.expansionMods!.weldTimerTicks).toBe(0);

    stepSim(idle, { aimX: TURRET_X, aimY: 400, holdFire: true, throttleTier: 1 }); // fires once
    for (let t = 0; t < 200; t += 1) stepSim(idle, { aimX: TURRET_X, aimY: 400, holdFire: false, throttleTier: 1 });
    expect(idle.expansionMods!.weldTimerTicks).toBe(169); // 1 fire tick + 168 active span ticks, then frozen!
    idle.turret.overheated = true; idle.turret.heat = 100; idle.expansionMods!.weldLastFireTick = idle.tick;
    stepSim(idle, { aimX: TURRET_X, aimY: 400, holdFire: false, throttleTier: 1 });
    expect(idle.expansionMods!.weldTimerTicks).toBe(169);

    // Tier 0 1.5x speed: 160 active ticks -> +4 barrier, capped at 24/tide; barrier=24 -> +2 hull up to 6/tide; tide start resets counters
    const t0 = makeSim(5904, { fireRate: 2, heatPerShot: 0 }, 1);
    applyUpgradeCard(t0, 'survival-weld-drone-bay');
    for (let t = 0; t < 160; t += 1) stepSim(t0, { aimX: TURRET_X, aimY: 400, holdFire: t % 120 === 0, throttleTier: 0 });
    expect(t0.cardMods.ventBarrierHp).toBe(4);
    for (let t = 0; t < 160 * 6; t += 1) stepSim(t0, { aimX: TURRET_X, aimY: 400, holdFire: t % 120 === 0, throttleTier: 0 });
    expect(t0.cardMods.ventBarrierHp).toBe(24); expect(t0.expansionMods!.weldBarrierGrantedInTide).toBe(24);

    const heal = makeSim(5905, { fireRate: 2, heatPerShot: 0 }, 1);
    applyUpgradeCard(heal, 'survival-weld-drone-bay');
    heal.cardMods.ventBarrierHp = 24; heal.hp = 4900;
    for (let t = 0; t < 160 * 7; t += 1) stepSim(heal, { aimX: TURRET_X, aimY: 400, holdFire: t % 120 === 0, throttleTier: 0 });
    expect(heal.hp).toBeCloseTo(4906, 2); expect(heal.expansionMods!.weldHullRepairedInTide).toBe(6);
    onBeginTideExpansion(heal, []);
    expect(heal.expansionMods!.weldBarrierGrantedInTide).toBe(0); expect(heal.expansionMods!.weldHullRepairedInTide).toBe(0);
    // [R1 P1 / Q9 B6] Real multi-tide stepSim: solo #59 retains barrier across tide clears (cap 24) so hull welding is reachable solo, and applies exact 0.60x tide repair (10 -> 6)
    const mt = createSimState(5906, { turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 100, fireRate: 2, heatPerShot: 0, spreadRad: 0, heatSpreadRad: 0, critChance: 0 }, maxHp: 200, clearHealAmount: 0, enableUpgrades: false, upgradeCards: FULL_POOL_WITH_3A, tideProvider: emptyTideProvider });
    applyUpgradeCard(mt, 'survival-weld-drone-bay'); expect(getCrossTideBarrierRetentionCap(mt)).toBe(24);
    mt.hp = 100; mt.tideState.pendingSpawns = []; mt.tideState.totalToSpawn = 1; mt.tideState.spawnedCount = 1;
    mt.ashers.push(makeAsher({ id: 1, x: ROAD_LEFT + 20, y: 260, hp: 50, maxHp: 50 }));
    for (let t = 0; t < 160 * 6; t += 1) stepSim(mt, { aimX: ROAD_RIGHT - 20, aimY: 260, holdFire: t % 120 === 0, throttleTier: 0 });
    expect(mt.cardMods.ventBarrierHp).toBe(24);
    for (let t = 0; t < 120 && mt.tide === 1; t += 1) stepSim(mt, { aimX: ROAD_LEFT + 20, aimY: 260, holdFire: t === 0, throttleTier: 0 });
    expect(mt.tide).toBe(2); expect(mt.hp).toBeCloseTo(106, 2); expect(mt.cardMods.ventBarrierHp).toBe(24); expect(mt.expansionMods!.weldBarrierGrantedInTide).toBe(0);
    mt.tideState.pendingSpawns = []; mt.tideState.totalToSpawn = 1; mt.tideState.spawnedCount = 1;
    mt.ashers.push(makeAsher({ id: 2, x: ROAD_LEFT + 20, y: 260, hp: 50, maxHp: 50 }));
    for (let t = 0; t < 160 * 4 + 20; t += 1) stepSim(mt, { aimX: ROAD_RIGHT - 20, aimY: 260, holdFire: t % 60 === 0 || t === 15, throttleTier: 0 });
    expect(mt.cardMods.ventBarrierHp).toBe(24); expect(mt.hp).toBeCloseTo(112, 2); expect(mt.expansionMods!.weldHullRepairedInTide).toBe(6);
    for (let t = 0; t < 120 && mt.tide === 2; t += 1) stepSim(mt, { aimX: ROAD_LEFT + 20, aimY: 260, holdFire: t === 0, throttleTier: 0 });
    expect(mt.tide).toBe(3); expect(mt.cardMods.ventBarrierHp).toBe(24); expect(mt.hp).toBeCloseTo(118, 2);
    const pairedCap = makeSim(5907, {}, 1); applyUpgradeCard(pairedCap, 'survival-emergency-purge-shield');
    applyExpansionCardEffect(pairedCap, BATCH3A_CARD_BY_ID['survival-weld-drone-bay']!.ruleHook.effects[0]!);
    expect(getCrossTideBarrierRetentionCap(pairedCap)).toBeLessThanOrEqual(36);
  });

  it('guarantees determinism, JSON round-trip, baseline 20-card hash parity, Batch 3A hash sensitivity, and 200-asher all-5-card stress bounds', () => {
    const run = (seed: number): string[] => {
      const s = makeSim(seed, { damage: 55, fireRate: 6, heatPerShot: 6, coolRate: 24, pierce: 4, critChance: 0.35, critMultiplier: 1.8 }, 5);
      for (const c of BATCH3A_EXPANSION_CARDS) if (c.id !== 'survival-weld-drone-bay') expect(applyUpgradeCard(s, c.id)).toBe(true);
      for (let i = 0; i < 60; i += 1) s.ashers.push(makeAsher({ id: 1000 + i, x: 95 + (i % 5) * 85, y: 180 + Math.floor(i / 5) * 20, hp: 260, maxHp: 260, speed: 18, vy: 18 }));
      const hashes: string[] = [];
      for (let t = 0; t < 360; t += 1) {
        stepSim(s, { aimX: ROAD_LEFT + ((t * 17) % (ROAD_RIGHT - ROAD_LEFT)), aimY: 320, holdFire: t % 90 < 65, throttleTier: (Math.floor(t / 60) % 4) as 0 | 1 | 2 | 3 });
        hashes.push(hashSimState(s));
        expect(s.cinderlets?.length ?? 0).toBeLessThanOrEqual(18);
      }
      expect(hashSimState(JSON.parse(JSON.stringify(s)) as SimState)).toBe(hashes[hashes.length - 1]);
      return hashes;
    };
    expect(run(30991)).toEqual(run(30991));

    const base = createSimState(30992);
    const baseHash = hashSimState(base);
    const withDefault = JSON.parse(JSON.stringify(base)) as SimState;
    withDefault.expansionMods = createDefaultExpansionCardModifiers();
    expect(hashSimState(withDefault)).toBe(baseHash);

    const probeMine = JSON.parse(JSON.stringify(withDefault)) as SimState;
    probeMine.cinderlets = [{ id: 1, x: 200, y: 300, fuseTicksLeft: 33, maxFuseTicks: 33, blastRadiusPx: 30, damage: 15, armorShred: 0.25, createdAtTick: 1 }];
    expect(hashSimState(probeMine)).not.toBe(baseHash);

    const probeRefund = JSON.parse(JSON.stringify(withDefault)) as SimState;
    probeRefund.projectiles.push({ id: 1, weaponId: 'w', x: 200, y: 300, prevX: 200, prevY: 310, vx: 0, vy: -100, radius: 5, damage: 10, baseDamage: 10, isCrit: false, pierceLeft: 2, piercedCount: 0, bouncesLeft: 0, bouncedCount: 0, hitIds: [], lifeTicks: 1 });
    const noRefundHash = hashSimState(probeRefund);
    probeRefund.projectiles[0]!.terminalRefundsUsed = 1;
    expect(hashSimState(probeRefund)).not.toBe(noRefundHash);

    const stress = makeSim(30993, { damage: 45, fireRate: 6, heatPerShot: 6, coolRate: 26, pierce: 4, critChance: 0.35, critMultiplier: 1.8 }, 5);
    for (const c of BATCH3A_EXPANSION_CARDS) applyExpansionCardEffect(stress, c.ruleHook.effects[0]!);
    for (let i = 0; i < 200; i += 1) stress.ashers.push(makeAsher({ id: 2000 + i, x: 95 + (i % 5) * 85, y: 180 + Math.floor(i / 5) * 12, hp: 220, maxHp: 220, speed: 16, vy: 16 }));
    for (let t = 0; t < 480; t += 1) {
      stepSim(stress, { aimX: ROAD_LEFT + ((t * 17) % (ROAD_RIGHT - ROAD_LEFT)), aimY: 260 + ((t * 11) % 380), holdFire: t % 100 < 75, throttleTier: (Math.floor(t / 60) % 4) as 0 | 1 | 2 | 3 });
      expect(stress.cinderlets?.length ?? 0).toBeLessThanOrEqual(18);
      expect(stress.deployables.filter((d) => d.kind === 'weld_drone').length).toBeLessThanOrEqual(2);
      expect(stress.deployables.filter((d) => d.kind !== 'weld_drone').length).toBeLessThanOrEqual(MAX_DEPLOYABLES);
      expect(stress.burnZones.length).toBeLessThanOrEqual(EXPANSION_MAX_BURN_ZONES);
      expect(Number.isFinite(stress.hp) && Number.isFinite(stress.turret.heat) && Number.isFinite(stress.cardMods.ventBarrierHp)).toBe(true);
    }
    expect(stress.kills).toBeGreaterThan(5);
  });

  it('[Q5] enforces #33 soft-cap/#15 no-crit/shield-block guard, #52 empty-pop no-CD & flank anchor, #39 overlap decay & mawbore falloff, #59 conflicts, and docs sync', () => {
    // 1. #33 soft-cap guardrail (hasTerminalExecution enables 4.0x..5.5x anti-nuke soft-cap, solo & live)
    const sc = makeRealTurret(53301, 'ashlance', 5);
    const scBaseDmg = sc.turret.spec.damage;
    expect(applyUpgradeCard(sc, 'ballistics-terminal-execution')).toBe(true);
    const bossT = makeAsher({ id: 16, x: TURRET_X, y: 180, hp: 99999, maxHp: 99999, isBoss: true, entranceComplete: true });
    const capped7x = applyExpansionConditionalDamageSoftCap(sc, bossT, scBaseDmg * 7.0, false, 1);
    expect(capped7x).toBeGreaterThan(scBaseDmg * 4.0);
    expect(capped7x).toBeLessThan(scBaseDmg * 5.5);
    expect(applyUpgradeCard(sc, 'chassis-cold-bore-chamber')).toBe(true);
    expect(applyUpgradeCard(sc, 'chassis-alternating-barrels')).toBe(true);
    expect(applyUpgradeCard(sc, 'ballistics-sniper-horizon')).toBe(true);
    sc.turret.heat = 0; sc.turret.shotsFired = 0;
    sc.turret.spec = { ...sc.turret.spec, critMultiplier: 2.0, knockback: 0, pierce: 7 };
    for (let i = 0; i < 2; i += 1) sc.ashers.push(makeAsher({ id: 10 + i, x: TURRET_X, y: 740 - i * 24, hp: 5000, maxHp: 5000 }));
    sc.ashers.push(bossT);
    const scHits = fireOnce(sc, TURRET_X, 140, 45).filter((e): e is HitEvent => e.type === 'hit' && e.targetId === bossT.id);
    expect(scHits.length).toBe(1);
    expect(scHits[0]!.isCrit).toBe(true);
    expect(scHits[0]!.damage).toBeLessThanOrEqual(scBaseDmg * 2.0 * 5.5 + 0.05);

    // 2. #33 + #15 counter-salvo halves crit chance (Q7: retains 50% instead of 0%; 0% when base crit=0)
    const cs = makeRealTurret(53302, 'ridgebreaker', 5);
    cs.turret.spec = { ...cs.turret.spec, critChance: 0, critMultiplier: 2.0 };
    expect(applyUpgradeCard(cs, 'ballistics-terminal-execution')).toBe(true);
    expect(applyUpgradeCard(cs, 'survival-reactive-counterbarrage')).toBe(true);
    const attacker = makeAsher({ id: 20, x: TURRET_X, y: DEFENSE_LINE_Y - 1, speed: 120, vy: 120, contactDamage: 30 });
    const standby = makeAsher({ id: 21, x: TURRET_X, y: 620, hp: 5000, maxHp: 5000 });
    cs.ashers.push(attacker, standby);
    const csEvs = stepSim(cs, { aimX: TURRET_X, aimY: 300, holdFire: false, throttleTier: 1 });
    const csHits = csEvs.filter((e): e is HitEvent => e.type === 'hit' && e.targetId === standby.id);
    expect(csHits.length).toBeGreaterThan(0);
    expect(csHits.every((h) => !h.isCrit)).toBe(true);

    // 3. #33 + #31 linear kill on intact slag-aegis (shieldBlocksPierce=true) does NOT refund pierce
    const sb = makeRealTurret(53303, 'ridgebreaker', 5);
    sb.turret.spec = { ...sb.turret.spec, damage: 100, pierce: 1, critChance: 0, knockback: 0 };
    expect(applyUpgradeCard(sb, 'ballistics-terminal-execution')).toBe(true);
    expect(applyUpgradeCard(sb, 'ballistics-casing-bypass')).toBe(true);
    const shielder = makeAsher({ id: 30, kind: 'slag-aegis', archetype: 'armored', x: TURRET_X, y: 560, hp: 20, maxHp: 100, shield: 300, maxShield: 300, shieldDamageReduction: 0.78, shieldBlocksPierce: true });
    const rearGuard = makeAsher({ id: 31, x: TURRET_X, y: 480, hp: 500, maxHp: 500 });
    sb.ashers.push(shielder, rearGuard);
    fireOnce(sb, TURRET_X, 300, 35, 2);
    expect(shielder.hp).toBe(0);
    expect(rearGuard.hp).toBe(500);

    // 4. #52 empty-pop consumes 0 CD & emits 0 events; left/right flank breaches anchor semicircle at clamped attacker.x (160u = 120px)
    const tEmpty = makeSim(55201, { damage: 10 }, 3);
    expect(applyUpgradeCard(tEmpty, 'survival-trench-baffle')).toBe(true);
    tEmpty.ashers.push(makeAsher({ id: 40, x: TURRET_X, y: DEFENSE_LINE_Y - 1, speed: 120, vy: 120, contactDamage: 40 }));
    const teEvs = stepSim(tEmpty, { aimX: TURRET_X, aimY: 300, holdFire: false, throttleTier: 1 });
    expect(teEvs.filter((e) => e.type === 'trench_spike')).toHaveLength(0);
    expect(tEmpty.expansionMods!.trenchSpikeCooldownTicks).toBe(0);

    const tFlank = makeSim(55202, { damage: 10 }, 3);
    expect(applyUpgradeCard(tFlank, 'survival-trench-baffle')).toBe(true);
    const flankBuddy = makeAsher({ id: 42, x: ROAD_LEFT + 12, y: DEFENSE_LINE_Y - 80, hp: 200, maxHp: 200 });
    tFlank.ashers.push(makeAsher({ id: 41, x: ROAD_LEFT + 10, y: DEFENSE_LINE_Y - 1, speed: 120, vy: 120, contactDamage: 40 }), flankBuddy);
    const tfEvs = stepSim(tFlank, { aimX: TURRET_X, aimY: 300, holdFire: false, throttleTier: 1 });
    const tfSpikes = tfEvs.filter((e): e is TrenchSpikeEvent => e.type === 'trench_spike');
    expect(tfSpikes).toHaveLength(1);
    expect(tfSpikes[0]!.x).toBeCloseTo(ROAD_LEFT + 30, 2);
    expect(tfSpikes[0]!.radiusPx).toBeCloseTo(160 * ROAD_TO_WORLD_SCALE, 3);
    expect(flankBuddy.hp).toBeCloseTo(174, 1);

    // 3b. Right flank breach at x = ROAD_RIGHT - 10 anchors at ROAD_RIGHT - 30
    const tFlankR = makeSim(55203, { damage: 10 }, 3);
    expect(applyUpgradeCard(tFlankR, 'survival-trench-baffle')).toBe(true);
    const flankBuddyR = makeAsher({ id: 44, x: ROAD_RIGHT - 12, y: DEFENSE_LINE_Y - 80, hp: 200, maxHp: 200 });
    tFlankR.ashers.push(makeAsher({ id: 43, x: ROAD_RIGHT - 10, y: DEFENSE_LINE_Y - 1, speed: 120, vy: 120, contactDamage: 40 }), flankBuddyR);
    const tfREvs = stepSim(tFlankR, { aimX: TURRET_X, aimY: 300, holdFire: false, throttleTier: 1 });
    const tfRSpikes = tfREvs.filter((e): e is TrenchSpikeEvent => e.type === 'trench_spike');
    expect(tfRSpikes).toHaveLength(1);
    expect(tfRSpikes[0]!.x).toBeCloseTo(ROAD_RIGHT - 30, 2);
    expect(flankBuddyR.hp).toBeCloseTo(174, 1);

    // 5. #39 same-tick overlap decay (1.0 / 0.5 / 0.25 / 0x) & mawbore distance falloff & valid synergyPartnerIds
    const ov = makeSim(53901, { damage: 20 }, 3);
    expect(applyUpgradeCard(ov, 'ballistics-cluster-cinderlets')).toBe(true);
    const ovBoss = makeAsher({ id: 50, x: TURRET_X, y: 420, hp: 500, maxHp: 500, isBoss: true, entranceComplete: true });
    ov.ashers.push(ovBoss);
    ov.cinderlets = [1, 2, 3, 4].map((id) => ({ id, x: TURRET_X, y: 420, fuseTicksLeft: 1, maxFuseTicks: 33, blastRadiusPx: 30, damage: 20, armorShred: 0, createdAtTick: ov.tick - 1 }));
    stepSim(ov, { aimX: TURRET_X, aimY: 420, holdFire: false, throttleTier: 1 });
    expect(500 - ovBoss.hp).toBeCloseTo(35, 2);

    const mawNear = makeRealTurret(53902, 'mawbore', 3);
    const mawFar = makeRealTurret(53902, 'mawbore', 3);
    for (const ms of [mawNear, mawFar]) {
      ms.turret.spec = { ...ms.turret.spec, critChance: 1.0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 };
      expect(applyUpgradeCard(ms, 'ballistics-cluster-cinderlets')).toBe(true);
    }
    mawNear.ashers.push(makeAsher({ id: 51, x: TURRET_X, y: 700, hp: 5000, maxHp: 5000 }));
    mawFar.ashers.push(makeAsher({ id: 52, x: TURRET_X, y: 180, hp: 5000, maxHp: 5000 }));
    const nearDets = fireOnce(mawNear, TURRET_X, 700, 120).filter((e): e is CinderletDetonateEvent => e.type === 'cinderlet_detonate');
    const farDets = fireOnce(mawFar, TURRET_X, 180, 140).filter((e): e is CinderletDetonateEvent => e.type === 'cinderlet_detonate');
    expect(nearDets.length).toBe(3);
    expect(farDets.length).toBe(3);
    expect(farDets[0]!.damage).toBeLessThan(nearDets[0]!.damage * 0.55);
    expect(BATCH3A_VISUAL_META_BY_ID['ballistics-cluster-cinderlets']!.synergyPartnerIds).not.toContain('tide-split-harvest');
    expect(BATCH3A_CARD_BY_ID['ballistics-cluster-cinderlets']!.ruleHook.ruleChangeSummary).toContain('100%/50%/25%');

    // 6. #59 conflicts with #12 & #21 and clarifies 轮流交替
    const c59 = BATCH3A_CARD_BY_ID['survival-weld-drone-bay']!;
    expect(c59.draftPolicy.conflictsWithCardIds).toContain('ballistics-sniper-horizon');
    expect(c59.draftPolicy.conflictsWithCardIds).toContain('chassis-gearshift-surge');
    expect(c59.ruleHook.ruleChangeSummary).toContain('轮流交替');
    expect(getCardVisualMeta('survival-weld-drone-bay')!.detailSummary).toContain('轮流交替');

    // 7. docs/CARDS.md sync spot-checks (#26/#33/#38/#39/#52/#59 + synergy rows #5/#8/#9/#10)
    const doc = readFileSync(resolve(process.cwd(), 'docs/CARDS.md'), 'utf8');
    expect(doc.slice(doc.indexOf('#### #33 `ballistics-terminal-execution`'), doc.indexOf('#### #34'))).toContain('135%');
    expect(doc.slice(doc.indexOf('#### #33 `ballistics-terminal-execution`'), doc.indexOf('#### #34'))).toContain('50%');
    expect(doc.slice(doc.indexOf('#### #33 `ballistics-terminal-execution`'), doc.indexOf('#### #34'))).not.toContain('210%');
    expect(doc.slice(doc.indexOf('#### #39 `ballistics-cluster-cinderlets`'), doc.indexOf('#### #40'))).toContain('1.28x');
    expect(doc.slice(doc.indexOf('#### #52 `survival-trench-baffle`'), doc.indexOf('#### #53'))).toContain('160');
    expect(doc.slice(doc.indexOf('#### #59 `survival-weld-drone-bay`'), doc.indexOf('#### #60'))).toContain('轮流交替');
    const syn8 = doc.split(/\r?\n/).find((l) => l.includes('零暴铸盾工程阵')) ?? '';
    expect(syn8).not.toContain('#50'); expect(syn8).not.toContain('#49');
    const syn9 = doc.split(/\r?\n/).find((l) => l.includes('绝境冷膛窑压炮')) ?? '';
    expect(syn9).toContain('+35% 破甲');
  });

  it('[AUD-3 + Q-AUD-4] allows #39 cinderlets on >0-damage Boss phase-gate crit, blocks 0-applied-damage phase-clamped hits, and sanitizes NaN/Infinity #52 spike cooldown', () => {
    // 1. Real stepSim crit crossing a Boss phase gate with clampedAppliedDamage > 0 spawns cinderlets normally
    const phaseBossSim = makeRealTurret(39011, 'ridgebreaker', 10);
    phaseBossSim.turret.spec = { ...phaseBossSim.turret.spec, critChance: 1.0, critMultiplier: 1.85, knockback: 0 };
    expect(applyUpgradeCard(phaseBossSim, 'ballistics-cluster-cinderlets')).toBe(true);
    const boss = makeAsher({
      id: 901, kind: 'tidebringer-veilcaster', name: '灰幕铸潮者', archetype: 'warden',
      isBoss: true, tidebringerId: 'tidebringer-veilcaster', formIndex: 1, entranceComplete: true,
      x: TURRET_X, y: 460, radius: 36, hp: 1310, maxHp: 2000,
    });
    phaseBossSim.ashers.push(boss);
    const phaseEvs = fireOnce(phaseBossSim, TURRET_X, 460, 25);
    expect(phaseEvs.some((e) => e.type === 'boss_phase_change')).toBe(true);
    expect(boss.phaseTransitionTicks ?? 0).toBeGreaterThan(0);
    expect(phaseBossSim.cinderlets?.length ?? 0).toBe(3);
    expect(phaseBossSim.expansionMods!.cinderletCooldownTicks).toBeGreaterThan(0);

    // 2. [AUD-3] Direct 0-applied-damage phase-clamped crit (clampedAppliedDamage === 0, even while boss remains engageable) must NOT spawn cinderlets or spend cooldown
    const zeroAppliedSim = makeSim(39012, { damage: 100, critChance: 1.0, critMultiplier: 1.8 }, 10);
    expect(applyUpgradeCard(zeroAppliedSim, 'ballistics-cluster-cinderlets')).toBe(true);
    const clampedBoss = makeAsher({
      id: 902, kind: 'tidebringer-veilcaster', name: '灰幕铸潮者', archetype: 'warden',
      isBoss: true, tidebringerId: 'tidebringer-veilcaster', formIndex: 1, entranceComplete: true,
      x: TURRET_X, y: 460, radius: 36, hp: 1300, maxHp: 2000,
    });
    zeroAppliedSim.ashers.push(clampedBoss);
    onMainHitAsherExpansion(
      zeroAppliedSim, clampedBoss, false, 128, 0, false, [],
      { applyDamage() {} }, 0, false, true, false, true, undefined, TURRET_X, 460, 0,
    );
    expect(zeroAppliedSim.cinderlets?.length ?? 0).toBe(0);
    expect(zeroAppliedSim.expansionMods!.cinderletCooldownTicks).toBe(0);

    // 3. [Q-AUD-4] #52 trenchSpikeCooldownResetTicks = NaN must fall back to canonical 84t CD (never 0-CD infinite spikes)
    const nanSpikeSim = makeSim(52011, { damage: 10 }, 3);
    expect(applyUpgradeCard(nanSpikeSim, 'survival-trench-baffle')).toBe(true);
    nanSpikeSim.expansionMods!.trenchSpikeCooldownResetTicks = Number.NaN;
    const nearby1 = makeAsher({ id: 911, x: TURRET_X + 35, y: DEFENSE_LINE_Y - 40, hp: 500, maxHp: 500 });
    nanSpikeSim.ashers.push(
      makeAsher({ id: 910, x: TURRET_X, y: DEFENSE_LINE_Y - 1, speed: 120, vy: 120, contactDamage: 40 }),
      nearby1,
    );
    const nanEv1 = stepSim(nanSpikeSim, { aimX: TURRET_X, aimY: 300, holdFire: false, throttleTier: 1 });
    expect(nanEv1.filter((e) => e.type === 'trench_spike')).toHaveLength(1);
    expect(nanSpikeSim.expansionMods!.trenchSpikeCooldownTicks).toBe(84);
    nanSpikeSim.ashers.push(makeAsher({ id: 912, x: TURRET_X, y: DEFENSE_LINE_Y - 1, speed: 120, vy: 120, contactDamage: 40 }));
    const nanEv2 = stepSim(nanSpikeSim, { aimX: TURRET_X, aimY: 300, holdFire: false, throttleTier: 1 });
    expect(nanEv2.filter((e) => e.type === 'trench_spike')).toHaveLength(0);

    // 4. [Q-AUD-4] #52 trenchSpikeCooldownResetTicks = Infinity must clamp to finite upper bound (never permanent lockout)
    const infSpikeSim = makeSim(52012, { damage: 10 }, 3);
    expect(applyUpgradeCard(infSpikeSim, 'survival-trench-baffle')).toBe(true);
    infSpikeSim.expansionMods!.trenchSpikeCooldownResetTicks = Number.POSITIVE_INFINITY;
    infSpikeSim.ashers.push(
      makeAsher({ id: 913, x: TURRET_X, y: DEFENSE_LINE_Y - 1, speed: 120, vy: 120, contactDamage: 40 }),
      makeAsher({ id: 914, x: TURRET_X + 35, y: DEFENSE_LINE_Y - 40, hp: 500, maxHp: 500 }),
    );
    stepSim(infSpikeSim, { aimX: TURRET_X, aimY: 300, holdFire: false, throttleTier: 1 });
    expect(Number.isFinite(infSpikeSim.expansionMods!.trenchSpikeCooldownTicks)).toBe(true);
    expect(infSpikeSim.expansionMods!.trenchSpikeCooldownTicks).toBeGreaterThanOrEqual(1);
    expect(infSpikeSim.expansionMods!.trenchSpikeCooldownTicks).toBeLessThanOrEqual(3600);
  });

  it('[NEW-AUD-3] sanitizes #39 cinderlet params (NaN/Infinity cooldown, count, fuse, maxGlobal) and stepExpansionTickTimers active counters', () => {
    // 1. #39 cinderletCooldownResetTicks = NaN (plus NaN fuse/maxGlobal) must fall back to canonical finite defaults
    const nanCindSim = makeSim(39021, { damage: 40, critChance: 1.0, critMultiplier: 1.8, knockback: 0 }, 5);
    expect(applyUpgradeCard(nanCindSim, 'ballistics-cluster-cinderlets')).toBe(true);
    nanCindSim.expansionMods!.cinderletCooldownResetTicks = Number.NaN;
    nanCindSim.expansionMods!.cinderletFuseTicks = Number.NaN;
    nanCindSim.expansionMods!.cinderletMaxGlobal = Number.NaN;
    nanCindSim.ashers.push(makeAsher({ id: 921, x: TURRET_X, y: 760, hp: 5000, maxHp: 5000 }));
    fireOnce(nanCindSim, TURRET_X, 760, 4);
    expect(nanCindSim.cinderlets?.length).toBe(3);
    expect(Number.isFinite(nanCindSim.expansionMods!.cinderletCooldownTicks)).toBe(true);
    expect(nanCindSim.expansionMods!.cinderletCooldownTicks).toBeGreaterThanOrEqual(1);
    expect(nanCindSim.expansionMods!.cinderletCooldownTicks).toBeLessThanOrEqual(24);
    for (const c of nanCindSim.cinderlets!) {
      expect(Number.isFinite(c.fuseTicksLeft)).toBe(true);
      expect(c.fuseTicksLeft).toBeGreaterThanOrEqual(1);
      expect(c.fuseTicksLeft).toBeLessThanOrEqual(87);
    }

    // 2. #39 cinderletCount = Infinity + Infinity cooldown/fuse/maxGlobal must NEVER hang/OOM or permanently lock out
    const infCindSim = makeSim(39022, { damage: 40, critChance: 1.0, critMultiplier: 1.8, knockback: 0 }, 5);
    expect(applyUpgradeCard(infCindSim, 'ballistics-cluster-cinderlets')).toBe(true);
    infCindSim.expansionMods!.cinderletCount = Number.POSITIVE_INFINITY;
    infCindSim.expansionMods!.cinderletCooldownResetTicks = Number.POSITIVE_INFINITY;
    infCindSim.expansionMods!.cinderletFuseTicks = Number.POSITIVE_INFINITY;
    infCindSim.expansionMods!.cinderletMaxGlobal = Number.POSITIVE_INFINITY;
    infCindSim.ashers.push(makeAsher({ id: 922, x: TURRET_X, y: 760, hp: 5000, maxHp: 5000 }));
    fireOnce(infCindSim, TURRET_X, 760, 4);
    expect(infCindSim.cinderlets?.length).toBe(3);
    expect(Number.isFinite(infCindSim.expansionMods!.cinderletCooldownTicks)).toBe(true);
    expect(infCindSim.expansionMods!.cinderletCooldownTicks).toBeGreaterThanOrEqual(1);
    expect(infCindSim.expansionMods!.cinderletCooldownTicks).toBeLessThanOrEqual(3600);
    for (const c of infCindSim.cinderlets!) {
      expect(Number.isFinite(c.fuseTicksLeft)).toBe(true);
      expect(c.fuseTicksLeft).toBeGreaterThanOrEqual(1);
      expect(c.fuseTicksLeft).toBeLessThanOrEqual(3600);
    }

    // 3. stepExpansionTickTimers sanitizes NaN -> 0 and clamps Infinity -> finite countdown on active #39/#52 cooldown counters
    const timerSim = makeSim(39023, { damage: 10 }, 5);
    expect(applyUpgradeCard(timerSim, 'ballistics-cluster-cinderlets')).toBe(true);
    expect(applyUpgradeCard(timerSim, 'survival-trench-baffle')).toBe(true);
    timerSim.expansionMods!.cinderletCooldownTicks = Number.NaN;
    timerSim.expansionMods!.trenchSpikeCooldownTicks = Number.POSITIVE_INFINITY;
    stepSim(timerSim, { aimX: TURRET_X, aimY: 300, holdFire: false, throttleTier: 1 });
    expect(timerSim.expansionMods!.cinderletCooldownTicks).toBe(0);
    const spikeAfter1 = timerSim.expansionMods!.trenchSpikeCooldownTicks!;
    expect(Number.isFinite(spikeAfter1)).toBe(true);
    expect(spikeAfter1).toBeGreaterThanOrEqual(1);
    expect(spikeAfter1).toBeLessThan(3600);
    stepSim(timerSim, { aimX: TURRET_X, aimY: 300, holdFire: false, throttleTier: 1 });
    expect(timerSim.expansionMods!.trenchSpikeCooldownTicks).toBe(spikeAfter1 - 1);
  });

  it('[Q7] #33 ballistics-terminal-execution retains 50% non-terminal crit across fireTurretVolley (+#21), #12 far crit, and #15 counter-salvo while keeping 100% terminal crit', () => {
    // 1. Primary volley: critChance=1.0 -> ~50% non-terminal crit (NOT 0%), terminal is 100% crit & never double-crits
    let nonTermCrits = 0; let nonTermTotal = 0; let termCrits = 0; let termTotal = 0;
    const s = makeRealTurret(703301, 'ridgebreaker', 3);
    s.turret.spec = { ...s.turret.spec, damage: 100, critChance: 1.0, critMultiplier: 2.0, knockback: 0, coolRate: 0, maxHeat: 100_000, pierce: 2 };
    expect(applyUpgradeCard(s, 'ballistics-terminal-execution')).toBe(true);
    for (let shot = 0; shot < 120; shot += 1) {
      s.ashers = [
        makeAsher({ id: shot * 2 + 1, x: TURRET_X, y: 660, hp: 5000, maxHp: 5000 }),
        makeAsher({ id: shot * 2 + 2, x: TURRET_X, y: 600, hp: 5000, maxHp: 5000 }),
      ];
      s.projectiles.length = 0; s.turret.heat = 0;
      const hits = fireOnce(s, TURRET_X, 300, 25).filter((e): e is HitEvent => e.type === 'hit');
      expect(hits.length).toBe(2);
      nonTermTotal += 1; if (hits[0]!.isCrit) nonTermCrits += 1;
      termTotal += 1; if (hits[1]!.isCrit) termCrits += 1;
      expect(hits[1]!.damage, 'terminal hit must never double-crit when projectile already crit').toBeCloseTo(270, 1);
    }
    expect(nonTermCrits / nonTermTotal).toBeGreaterThan(0.35);
    expect(nonTermCrits / nonTermTotal).toBeLessThan(0.65);
    expect(termCrits).toBe(termTotal);

    // 2. #21 gearshift surge (+14% crit) retains 50% (7%) on non-terminal hits with base critChance=0
    let surgeCrits = 0;
    const s21 = makeRealTurret(703302, 'ridgebreaker', 3);
    s21.turret.spec = { ...s21.turret.spec, damage: 100, critChance: 0, critMultiplier: 2.0, knockback: 0, coolRate: 0, maxHeat: 100_000, pierce: 2 };
    expect(applyUpgradeCard(s21, 'ballistics-terminal-execution')).toBe(true);
    expect(applyUpgradeCard(s21, 'chassis-gearshift-surge')).toBe(true);
    for (let shot = 0; shot < 300; shot += 1) {
      s21.ashers = [makeAsher({ id: 1000 + shot, x: TURRET_X, y: 640, hp: 5000, maxHp: 5000 })];
      s21.projectiles.length = 0; s21.turret.heat = 0; s21.turret.fireCooldown = 0;
      s21.expansionMods!.gearshiftCooldownTicks = 0; s21.expansionMods!.gearshiftSurgeWindowTicks = 0; s21.expansionMods!.gearshiftSurgeActive = false;
      s21.turret.throttleTier = 1;
      stepSim(s21, { aimX: TURRET_X, aimY: 300, holdFire: false, throttleTier: 2 });
      const hits = fireOnce(s21, TURRET_X, 300, 25, 2).filter((e): e is HitEvent => e.type === 'hit');
      if (hits[0]?.isCrit) surgeCrits += 1;
    }
    expect(surgeCrits).toBeGreaterThan(8);
    expect(surgeCrits).toBeLessThan(45);

    // 3. #12 long-range far crit bonus retains 50% on non-terminal far hits
    let farCrits = 0;
    const s12 = makeRealTurret(703303, 'ridgebreaker', 3);
    s12.turret.spec = { ...s12.turret.spec, damage: 100, critChance: 0, critMultiplier: 2.0, knockback: 0, coolRate: 0, maxHeat: 100_000, pierce: 2 };
    expect(applyUpgradeCard(s12, 'ballistics-terminal-execution')).toBe(true);
    expect(applyUpgradeCard(s12, 'ballistics-sniper-horizon')).toBe(true);
    for (let shot = 0; shot < 300; shot += 1) {
      s12.ashers = [makeAsher({ id: 2000 + shot, x: TURRET_X, y: 200, hp: 5000, maxHp: 5000 })];
      s12.projectiles.length = 0; s12.turret.heat = 0;
      const hits = fireOnce(s12, TURRET_X, 200, 45).filter((e): e is HitEvent => e.type === 'hit');
      if (hits[0]?.isCrit) farCrits += 1;
    }
    expect(farCrits).toBeGreaterThan(10);
    expect(farCrits).toBeLessThan(65);

    // 4. #15 counter-salvo retains 50% crit chance (NOT 0%)
    let csCrits = 0; let csTotal = 0;
    const s15 = makeRealTurret(703304, 'ridgebreaker', 5);
    s15.turret.spec = { ...s15.turret.spec, critChance: 1.0, critMultiplier: 2.0 };
    expect(applyUpgradeCard(s15, 'ballistics-terminal-execution')).toBe(true);
    expect(applyUpgradeCard(s15, 'survival-reactive-counterbarrage')).toBe(true);
    for (let trial = 0; trial < 120; trial += 1) {
      s15.hp = s15.maxHp; s15.cardMods.counterSalvoCooldownTicks = 0;
      const atk = makeAsher({ id: 3000 + trial * 2, x: TURRET_X, y: DEFENSE_LINE_Y - 1, speed: 120, vy: 120, contactDamage: 10 });
      const tgt = makeAsher({ id: 3001 + trial * 2, x: TURRET_X, y: 620, hp: 5000, maxHp: 5000 });
      s15.ashers = [atk, tgt];
      const hits = stepSim(s15, { aimX: TURRET_X, aimY: 300, holdFire: false, throttleTier: 1 }).filter((e): e is HitEvent => e.type === 'hit' && e.targetId === tgt.id);
      for (const h of hits) { csTotal += 1; if (h.isCrit) csCrits += 1; }
    }
    expect(csTotal).toBeGreaterThanOrEqual(120);
    expect(csCrits / csTotal).toBeGreaterThan(0.35);
    expect(csCrits / csTotal).toBeLessThan(0.65);

    // 5. Copy & docs parity
    const c33 = BATCH3A_CARD_BY_ID['ballistics-terminal-execution']!;
    const m33 = BATCH3A_VISUAL_META_BY_ID['ballistics-terminal-execution']!;
    expect(c33.oneLiner.length).toBeLessThanOrEqual(28);
    expect(c33.oneLiner).toContain('减半');
    expect(m33.cardSummary.length).toBeLessThanOrEqual(25);
    expect(/\d/.test(m33.cardSummary)).toBe(false);
    expect(m33.cardSummary).toContain('减半');
    expect(c33.ruleHook.ruleChangeSummary).toContain('50%');
    expect(c33.ruleHook.ruleChangeSummary.length).toBeLessThanOrEqual(192);
    expect(m33.detailSummary).toContain('50%');
    expect(m33.detailSummary.length).toBeLessThanOrEqual(160);
    const doc = readFileSync(resolve(process.cwd(), 'docs/CARDS.md'), 'utf8');
    expect(doc.slice(doc.indexOf('#### #33 `ballistics-terminal-execution`'), doc.indexOf('#### #34'))).toContain('50%');
  });

  it('[Q9 · B6] #59 barrierCap 24 enables same-tide +2 HP hull welding after 6 weld cycles on a damaged tide', () => {
    const eff59 = BATCH3A_CARD_BY_ID['survival-weld-drone-bay']!.ruleHook.effects[0]!;
    expect(eff59.kind === 'weld_drone_bay' && eff59.barrierCap).toBe(24);
    const s = initSim(
      createSimState(905901, {
        turretSpec: { ...DEFAULT_TURRET_SPEC, fireRate: 2, heatPerShot: 0, spreadRad: 0, heatSpreadRad: 0, critChance: 0 },
        maxHp: 114, clearHealAmount: 0, enableUpgrades: false, upgradeCards: FULL_POOL_WITH_3A, tideProvider: emptyTideProvider,
      }),
      1,
    );
    expect(applyUpgradeCard(s, 'survival-weld-drone-bay')).toBe(true);
    expect(getCrossTideBarrierRetentionCap(s)).toBe(24);
    s.cardMods.ventBarrierHp = 0;
    s.hp = 80;
    // 6 weld cycles in Tier 0 (160 ticks each) fill barrier 0 -> 24 (exact barrierCap = 24)
    for (let t = 0; t < 160 * 6; t += 1) {
      stepSim(s, { aimX: TURRET_X, aimY: 400, holdFire: t % 120 === 0, throttleTier: 0 });
    }
    expect(s.cardMods.ventBarrierHp).toBe(24);
    expect(s.expansionMods!.weldBarrierGrantedInTide).toBe(24);
    expect(s.hp).toBeCloseTo(80, 2);
    // 7th weld cycle in the SAME damaged tide immediately welds +2 HP (80 -> 82)!
    for (let t = 0; t < 160; t += 1) {
      stepSim(s, { aimX: TURRET_X, aimY: 400, holdFire: t % 120 === 0, throttleTier: 0 });
    }
    expect(s.cardMods.ventBarrierHp).toBe(24);
    expect(s.hp).toBeCloseTo(82, 2);
    expect(s.expansionMods!.weldHullRepairedInTide).toBe(2);

    const c59 = BATCH3A_CARD_BY_ID['survival-weld-drone-bay']!;
    const m59 = BATCH3A_VISUAL_META_BY_ID['survival-weld-drone-bay']!;
    expect(c59.ruleHook.ruleChangeSummary).toContain('上限 24');
    expect(c59.ruleHook.ruleChangeSummary).not.toContain('上限 32');
    expect(c59.ruleHook.ruleChangeSummary.length).toBeLessThanOrEqual(192);
    expect(m59.detailSummary).toContain('限 24/潮限 24');
    expect(m59.detailSummary.length).toBeLessThanOrEqual(165);
    const doc = readFileSync(resolve(process.cwd(), 'docs/CARDS.md'), 'utf8');
    const doc59 = doc.slice(doc.indexOf('#### #59 `survival-weld-drone-bay`'), doc.indexOf('#### #60'));
    expect(doc59).toContain('上限 **24**');
    expect(doc59).not.toContain('上限 **32**');
  });

  it('[Q9 · B7] #26 enforces bidirectional conflicts with #16 survival-emergency-purge-shield and #23 chassis-quench-discharge + copy/docs parity', () => {
    const card26 = BATCH3A_CARD_BY_ID['chassis-cryo-inversion-core']!;
    const card16 = CARD_BY_ID['survival-emergency-purge-shield']!;
    const card23 = EXPANSION_CARD_BY_ID['chassis-quench-discharge']!;
    expect(card26.draftPolicy.conflictsWithCardIds).toContain('survival-emergency-purge-shield');
    expect(card26.draftPolicy.conflictsWithCardIds).toContain('chassis-quench-discharge');

    for (const [idx, partner] of ([card16, card23] as const).entries()) {
      expect(canDraftCard(card26, FULL_POOL_WITH_3A, 'ridgebreaker', 5, new Map())).toBe(true);
      expect(canDraftCard(partner, FULL_POOL_WITH_3A, 'ridgebreaker', 5, new Map())).toBe(true);
      expect(canDraftCard(partner, FULL_POOL_WITH_3A, 'ridgebreaker', 5, new Map([[card26.id, 1]]))).toBe(false);
      expect(canDraftCard(card26, FULL_POOL_WITH_3A, 'ridgebreaker', 5, new Map([[partner.id, 1]]))).toBe(false);

      const s26First = makeRealTurret(902600 + idx * 2, 'ridgebreaker', 5);
      expect(applyUpgradeCard(s26First, card26.id, FULL_POOL_WITH_3A)).toBe(true);
      expect(applyUpgradeCard(s26First, partner.id, FULL_POOL_WITH_3A)).toBe(false);
      expect(rollUpgradeChoices(s26First, 50, FULL_POOL_WITH_3A).some((c) => c.id === partner.id)).toBe(false);

      const sPartnerFirst = makeRealTurret(902601 + idx * 2, 'ridgebreaker', 5);
      expect(applyUpgradeCard(sPartnerFirst, partner.id, FULL_POOL_WITH_3A)).toBe(true);
      expect(applyUpgradeCard(sPartnerFirst, card26.id, FULL_POOL_WITH_3A)).toBe(false);
      expect(rollUpgradeChoices(sPartnerFirst, 50, FULL_POOL_WITH_3A).some((c) => c.id === card26.id)).toBe(false);
    }

    const m26 = BATCH3A_VISUAL_META_BY_ID['chassis-cryo-inversion-core']!;
    expect(card26.ruleHook.ruleChangeSummary).toContain('紧急泄压罩');
    expect(card26.ruleHook.ruleChangeSummary).toContain('骤冷卸压弹');
    expect(card26.ruleHook.ruleChangeSummary.length).toBeLessThanOrEqual(192);
    expect(m26.detailSummary).toContain('紧急泄压罩');
    expect(m26.detailSummary).toContain('骤冷卸压弹');
    expect(m26.detailSummary.length).toBeLessThanOrEqual(165);
    const doc = readFileSync(resolve(process.cwd(), 'docs/CARDS.md'), 'utf8');
    const doc26 = doc.slice(doc.indexOf('#### #26 `chassis-cryo-inversion-core`'), doc.indexOf('#### #27'));
    expect(doc26).toContain('survival-emergency-purge-shield');
    expect(doc26).toContain('chassis-quench-discharge');
    expect(doc26).toContain('紧急泄压罩');
    expect(doc26).toContain('骤冷卸压弹');
  });

  it('[Q10A · D3] #52 nerfs budget/thorns (powerBudget=6, 0.72x hull-only melee DR, 26 dmg, 42% shred, 1.40s=84t CD) without amplifying barrier EHP', () => {
    const card52 = BATCH3A_CARD_BY_ID['survival-trench-baffle']!;
    expect(card52.draftPolicy.powerBudget).toBe(6);
    const eff52 = card52.ruleHook.effects[0]!;
    expect(eff52.kind).toBe('trench_baffle_thorns');
    if (eff52.kind === 'trench_baffle_thorns') {
      expect(eff52.meleeDamageTakenMultiplier).toBe(0.72);
      expect(eff52.spikeDamage).toBe(26);
      expect(eff52.spikeArmorShred).toBe(0.42);
      expect(eff52.spikeCooldownSec).toBe(1.4);
    }

    // Full barrier absorption takes 1.0x raw melee damage (zero 1.61x barrier EHP inflation) and still triggers 26-dmg spikes on 84t CD
    const fullBar = makeSim(105201, { damage: 10 }, 3);
    expect(applyUpgradeCard(fullBar, 'survival-trench-baffle')).toBe(true);
    fullBar.cardMods.ventBarrierMax = 100; fullBar.cardMods.ventBarrierHp = 100;
    const target = makeAsher({ id: 5201, x: TURRET_X + 35, y: DEFENSE_LINE_Y - 40, hp: 200, maxHp: 200 });
    fullBar.ashers.push(makeAsher({ id: 5200, x: TURRET_X, y: DEFENSE_LINE_Y - 1, speed: 120, vy: 120, contactDamage: 100 }), target);
    const hp0 = fullBar.hp;
    const evs = stepSim(fullBar, { aimX: TURRET_X, aimY: 300, holdFire: false, throttleTier: 1 });
    expect(fullBar.cardMods.ventBarrierHp).toBeCloseTo(0, 2);
    expect(fullBar.hp).toBe(hp0);
    expect(evs.filter((e) => e.type === 'trench_spike')).toHaveLength(1);
    expect(target.hp).toBeCloseTo(200 - 26, 1);
    expect(fullBar.expansionMods!.trenchSpikeCooldownTicks).toBe(84);

    // Partial barrier overflow applies 0.72x ONLY to hull overflow after 1.0x barrier absorption
    const partBar = makeSim(105202, { damage: 10 }, 3);
    expect(applyUpgradeCard(partBar, 'survival-trench-baffle')).toBe(true);
    partBar.cardMods.ventBarrierMax = 100; partBar.cardMods.ventBarrierHp = 40;
    partBar.ashers.push(makeAsher({ id: 5202, x: TURRET_X, y: DEFENSE_LINE_Y - 1, speed: 120, vy: 120, contactDamage: 100 }));
    const pHp0 = partBar.hp;
    stepSim(partBar, { aimX: TURRET_X, aimY: 300, holdFire: false, throttleTier: 1 });
    expect(partBar.cardMods.ventBarrierHp).toBeCloseTo(0, 2);
    expect(pHp0 - partBar.hp).toBeCloseTo(60 * 0.72, 2);

    // Unshielded melee hit applies 0.72x hull DR
    const bare = makeSim(105203, { damage: 10 }, 3);
    expect(applyUpgradeCard(bare, 'survival-trench-baffle')).toBe(true);
    bare.ashers.push(makeAsher({ id: 5203, x: TURRET_X, y: DEFENSE_LINE_Y - 1, speed: 120, vy: 120, contactDamage: 100 }));
    const bHp0 = bare.hp;
    stepSim(bare, { aimX: TURRET_X, aimY: 300, holdFire: false, throttleTier: 1 });
    expect(bHp0 - bare.hp).toBeCloseTo(72, 2);
  });

  it('[Q10B · D1] #26 rescues cryo parameters ([10%,35%], >45% -6%/10% -> 67% floor, -25% lock, 0.90x cool, excludes cinderlob) + copy/docs sync', () => {
    const card26 = BATCH3A_CARD_BY_ID['chassis-cryo-inversion-core']!;
    const eff26 = card26.ruleHook.effects[0]!;
    expect(eff26.kind).toBe('cryo_inversion_redline');
    if (eff26.kind === 'cryo_inversion_redline') {
      expect(eff26.lowRedlineMinRatio).toBe(0.1);
      expect(eff26.lowRedlineMaxRatio).toBe(0.35);
      expect(eff26.hotFireRatePenaltyStartRatio).toBe(0.45);
      expect(eff26.hotFireRatePenaltyPer10Pct).toBe(0.06);
      expect(eff26.overheatLockReductionRatio).toBe(0.25);
      expect(eff26.passiveCoolMultiplier).toBe(0.9);
    }
    expect(card26.draftPolicy.excludedTurrets).toEqual(['cinderlob']);
    expect(applyUpgradeCard(makeRealTurret(102601, 'cinderlob', 5), card26.id)).toBe(false);
    for (const tid of ['ridgebreaker', 'ashrain', 'mawbore', 'ashlance', 'tidereel'] as const) {
      expect(applyUpgradeCard(makeRealTurret(102602, tid, 5), card26.id)).toBe(true);
    }
    // Cryo-Zone superconducting +12% armor shred applies ONLY inside [10%, 35%] while non-overheated
    const shredProbe = (heat: number): number => {
      const t = makeSim(102603, { damage: 100, fireRate: 5, heatPerShot: 2, coolRate: 0, pierce: 0 }, 5);
      applyUpgradeCard(t, card26.id);
      t.turret.heat = heat;
      const armored = makeAsher({ id: 2610, x: TURRET_X, y: 500, hp: 1000, maxHp: 1000, armor: 100 });
      t.ashers.push(armored);
      fireOnce(t, TURRET_X, 500, 35);
      return 1000 - armored.hp;
    };
    expect(shredProbe(0)).toBeCloseTo(100 * (ARMOR_MITIGATION_SCALE / (ARMOR_MITIGATION_SCALE + 100)), 1);
    expect(shredProbe(20)).toBeCloseTo(145 * (ARMOR_MITIGATION_SCALE / (ARMOR_MITIGATION_SCALE + 100 * (1 - 0.12))), 1);
    expect(shredProbe(44)).toBeCloseTo(100 * (ARMOR_MITIGATION_SCALE / (ARMOR_MITIGATION_SCALE + 100)), 1);

    const meta26 = getCardVisualMeta(card26.id)!;
    expect(card26.oneLiner).toContain('35%');
    expect(card26.oneLiner).toContain('45%');
    expect(card26.oneLiner).toContain('25%');
    expect(card26.ruleHook.ruleChangeSummary).toContain('10%–35%');
    expect(card26.ruleHook.ruleChangeSummary).toContain('+10% 射速');
    expect(card26.ruleHook.ruleChangeSummary).toContain('+12% 破甲');
    expect(card26.ruleHook.ruleChangeSummary).toContain('45%');
    expect(card26.ruleHook.ruleChangeSummary).toContain('67%');
    expect(card26.ruleHook.ruleChangeSummary).toContain('25%');
    expect(card26.ruleHook.ruleChangeSummary).toContain('余烬');
    expect(meta26.detailSummary).toContain('10%–35%');
    expect(meta26.detailSummary).toContain('+10% 射速');
    expect(meta26.detailSummary).toContain('+12% 破甲');
    expect(meta26.detailSummary).toContain('67%');
    expect(meta26.detailSummary).toContain('25%');
    expect(meta26.detailSummary).not.toContain('46%');
    const doc = readFileSync(resolve(process.cwd(), 'docs/CARDS.md'), 'utf8');
    const doc26 = doc.slice(doc.indexOf('#### #26 `chassis-cryo-inversion-core`'), doc.indexOf('#### #27'));
    expect(doc26).toContain("excludedTurrets: ['cinderlob']");
    expect(doc26).toContain('10%–35%');
    expect(doc26).toContain('+10%');
    expect(doc26).toContain('+12%');
    expect(doc26).toContain('67%');
    expect(doc26).toContain('25%');
  });

  it('[Q10D · R32-FYI-1 & R48-C5-1] #26 caps combined survival+cryo FR <=2.5x, tightens cryo FR to 1.10x, enters damage soft-cap, and triggers T20 Law 3 in cryo band', () => {
    const fullPool50: readonly AnyUpgradeCardDef[] = ALL_UPGRADE_CARDS;
    // 1. Combined #26 + #03 + #53 at 1 HP + invuln + cryo redline MUST NOT exceed SURVIVAL_FIRE_RATE_MULT_CAP (2.5x)
    const combo = createSimState(109101, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID.ashlance),
      enableUpgrades: false, upgradeCards: fullPool50, tideProvider: emptyTideProvider,
    });
    initSim(combo, 6);
    expect(applyUpgradeCard(combo, 'chassis-cryo-inversion-core', fullPool50)).toBe(true);
    expect(applyUpgradeCard(combo, 'survival-redline-adrenaline', fullPool50)).toBe(true);
    expect(applyUpgradeCard(combo, 'survival-emergency-bulkhead', fullPool50)).toBe(true);
    combo.hp = 1;
    combo.expansionMods!.bulkheadInvulnTicksLeft = 120;
    combo.turret.heat = 20;
    stepSim(combo, { aimX: TURRET_X, aimY: 200, holdFire: true, throttleTier: 1 });
    // After firing tick, fireCooldown = 1 / effFR; with effFR <= 2.5 * baseFR, fireCooldown >= 1/(2.5*baseFR) - 1e-4
    const maxAllowedFr = TURRET_BY_ID.ashlance.stats.fireRate * 2.5;
    expect(combo.turret.fireCooldown).toBeGreaterThanOrEqual(1 / maxAllowedFr - 1e-4);

    // 2. Solo #26 in [10%,35%] uses 1.10x cryo FR (not 1.35x)
    const solo = createSimState(109102, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID.ashlance),
      enableUpgrades: false, upgradeCards: fullPool50, tideProvider: emptyTideProvider,
    });
    initSim(solo, 5);
    expect(applyUpgradeCard(solo, 'chassis-cryo-inversion-core', fullPool50)).toBe(true);
    solo.turret.heat = 20;
    stepSim(solo, { aimX: TURRET_X, aimY: 200, holdFire: true, throttleTier: 1 });
    expect(solo.turret.fireCooldown).toBeCloseTo(1 / (TURRET_BY_ID.ashlance.stats.fireRate * 1.1), 4);

    // 3. #26 enters applyExpansionConditionalDamageSoftCap
    const capSim = makeSim(109103, { damage: 100 }, 5);
    expect(applyUpgradeCard(capSim, 'chassis-cryo-inversion-core', fullPool50)).toBe(true);
    const dummyTarget = makeAsher({ id: 9103, x: TURRET_X, y: 400, hp: 5000, maxHp: 5000 });
    expect(applyExpansionConditionalDamageSoftCap(capSim, dummyTarget, 600, false, 1, 1)).toBeLessThan(550);

    // 4. [R48-C5-1] T20 Ashencrown Phase 3 redline_brinkmanship triggers in cryo band (<=35%) and NOT at 60%
    const lawSim = makeSim(109104, { damage: 100, fireRate: 2, heatPerShot: 2, coolRate: 0, pierce: 0 }, 20);
    expect(applyUpgradeCard(lawSim, 'chassis-cryo-inversion-core', fullPool50)).toBe(true);
    const boss = makeAsher({
      id: 9104, kind: 'tidebringer-ashencrown', tidebringerId: 'tidebringer-ashencrown',
      isBoss: true, entranceComplete: true, formIndex: 3, x: TURRET_X, y: 380, hp: 5000, maxHp: 5000,
    });
    lawSim.ashers.push(boss);
    lawSim.turret.heat = 25;
    const evLow = stepSim(lawSim, { aimX: TURRET_X, aimY: 380, holdFire: true, throttleTier: 1 });
    const fireLow = evLow.find((e) => e.type === 'fire');
    expect(fireLow && fireLow.type === 'fire' && fireLow.inLaw3Hot).toBe(true);

    lawSim.turret.fireCooldown = 0;
    lawSim.turret.heat = 60;
    const evHigh = stepSim(lawSim, { aimX: TURRET_X, aimY: 380, holdFire: true, throttleTier: 1 });
    const fireHigh = evHigh.find((e) => e.type === 'fire');
    expect(fireHigh && fireHigh.type === 'fire' && fireHigh.inLaw3Hot).toBe(false);
  });

  it('[Q10D · #53+#03+#59] counts #59 barrier toward #03 effective vitality and halves weld progress during #53 low-cool penalty', () => {
    const fullPool50: readonly AnyUpgradeCardDef[] = ALL_UPGRADE_CARDS;
    const s = createSimState(109201, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker),
      maxHp: 100, enableUpgrades: false, upgradeCards: fullPool50, tideProvider: emptyTideProvider,
    });
    initSim(s, 5);
    expect(applyUpgradeCard(s, 'survival-redline-adrenaline', fullPool50)).toBe(true);
    expect(applyUpgradeCard(s, 'survival-weld-drone-bay', fullPool50)).toBe(true);
    expect(applyUpgradeCard(s, 'survival-emergency-bulkhead', fullPool50)).toBe(true);
    // maxHp is 85 after #53 (0.85x). At hp=1 + barrier=24 -> effectiveHp=25 -> missing=(60/85)*10=7.0588 -> FR mult = 1 + 7.0588*0.13 = 1.9176x (NOT 2.2847x!)
    s.hp = 1;
    s.cardMods.ventBarrierHp = 24;
    s.turret.heat = 0;
    stepSim(s, { aimX: TURRET_X, aimY: 200, holdFire: true, throttleTier: 1 });
    const effHpRatio = (s.maxHp - Math.min(s.maxHp, 1 + 24)) / s.maxHp;
    const expectedFr = TURRET_BY_ID.ridgebreaker.stats.fireRate * (1 + effHpRatio * 10 * 0.13);
    expect(s.turret.fireCooldown).toBeCloseTo(1 / expectedFr, 4);

    // During bulkheadCoolPenaltyActive === true, #59 weld progress runs at 0.5x (0.5/t on T1, 0.75/t on T0)
    s.expansionMods!.bulkheadCoolPenaltyActive = true;
    s.expansionMods!.weldTimerTicks = 0;
    s.expansionMods!.weldLastFireTick = s.tick;
    stepSim(s, { aimX: TURRET_X, aimY: 200, holdFire: false, throttleTier: 1 });
    expect(s.expansionMods!.weldTimerTicks).toBeCloseTo(0.5, 4);
    stepSim(s, { aimX: TURRET_X, aimY: 200, holdFire: false, throttleTier: 0 });
    expect(s.expansionMods!.weldTimerTicks).toBeCloseTo(1.25, 4);
  });

  it('[Commit Perf-34Rail-and-Feel39 · #39] proximity-armed cluster minefield: 0.25s (15t) arming guard, instant prox detonation on entry, 1.45s (87t) empty-road expiry, JSON round-trip & baseline hash invariance', () => {
    // 1. Arming window (< 15t): enemy standing directly on top of mine must NOT detonate it early; at tick 15 it detonates immediately!
    const armSim = makeSim(39901, { damage: 40 }, 3);
    expect(applyUpgradeCard(armSim, 'ballistics-cluster-cinderlets')).toBe(true);
    expect(armSim.expansionMods!.cinderletArmingTicks).toBe(15);
    expect(armSim.expansionMods!.cinderletFuseTicks).toBe(87);
    const standing = makeAsher({ id: 3901, x: TURRET_X, y: 420, hp: 500, maxHp: 500, radius: 18 });
    armSim.ashers.push(standing);
    armSim.cinderlets = [{
      id: 7001, x: TURRET_X, y: 420, fuseTicksLeft: 87, maxFuseTicks: 87,
      blastRadiusPx: 30, damage: 25, armorShred: 0.25, createdAtTick: armSim.tick,
    }];
    // Ticks 1..14 after spawn: elapsed = 1..14 < 15 -> 0 detonations even though enemy is at distance 0
    for (let t = 1; t <= 14; t += 1) {
      const evs = stepSim(armSim, { aimX: TURRET_X, aimY: 300, holdFire: false, throttleTier: 1 });
      expect(evs.some((e) => e.type === 'cinderlet_detonate'), `tick ${t} must not pre-detonate`).toBe(false);
    }
    expect(armSim.cinderlets!.length).toBe(1);
    expect(armSim.cinderlets![0]!.fuseTicksLeft).toBe(73);
    // Tick 15 after spawn: elapsed = 15 >= 15 -> IMMEDIATELY triggers proximity detonation well before 87t!
    const armTickEvs = stepSim(armSim, { aimX: TURRET_X, aimY: 300, holdFire: false, throttleTier: 1 });
    const armDet = armTickEvs.find((e): e is CinderletDetonateEvent => e.type === 'cinderlet_detonate');
    expect(armDet).toBeDefined();
    expect(armDet!.hitCount).toBe(1);
    expect(armSim.cinderlets!.length).toBe(0);
    expect(standing.hp).toBeLessThan(500);

    // 2. Armed mine waits while enemy is just outside blastRadiusPx + a.radius, then detonates immediately upon entry
    const entrySim = makeSim(39902, { damage: 40 }, 3);
    expect(applyUpgradeCard(entrySim, 'ballistics-cluster-cinderlets')).toBe(true);
    const entrant = makeAsher({ id: 3902, x: TURRET_X + 49, y: 420, hp: 500, maxHp: 500, radius: 18 }); // reach = 30 + 18 = 48 < 49
    entrySim.ashers.push(entrant);
    entrySim.cinderlets = [{
      id: 7002, x: TURRET_X, y: 420, fuseTicksLeft: 87, maxFuseTicks: 87,
      blastRadiusPx: 30, damage: 25, armorShred: 0.25, createdAtTick: entrySim.tick,
    }];
    for (let t = 1; t <= 20; t += 1) {
      const evs = stepSim(entrySim, { aimX: TURRET_X, aimY: 300, holdFire: false, throttleTier: 1 });
      expect(evs.some((e) => e.type === 'cinderlet_detonate')).toBe(false);
    }
    expect(entrySim.cinderlets!.length).toBe(1);
    // Move entrant just inside blastRadiusPx + a.radius (48px) -> instant prox detonation!
    entrant.x = TURRET_X + 48;
    const entryEvs = stepSim(entrySim, { aimX: TURRET_X, aimY: 300, holdFire: false, throttleTier: 1 });
    expect(entryEvs.filter((e) => e.type === 'cinderlet_detonate')).toHaveLength(1);
    expect(entrySim.cinderlets!.length).toBe(0);

    // 3. Untouched mine on empty road lasts full 1.45s (87t) and detonates on exact expiry tick 87, with JSON round-trip determinism
    const emptySimA = makeSim(39903, { damage: 40 }, 3);
    expect(applyUpgradeCard(emptySimA, 'ballistics-cluster-cinderlets')).toBe(true);
    // Keep combat alive with a distant uninvolved enemy well outside blast radius
    emptySimA.ashers.push(makeAsher({ id: 3903, x: ROAD_RIGHT - 10, y: 200, hp: 5000, maxHp: 5000, radius: 14 }));
    emptySimA.cinderlets = [{
      id: 7003, x: ROAD_LEFT + 30, y: 650, fuseTicksLeft: 87, maxFuseTicks: 87,
      blastRadiusPx: 30, damage: 25, armorShred: 0.25, createdAtTick: emptySimA.tick,
    }];
    // Step 40 ticks, clone via JSON round-trip, verify identical hashes and exact expiry at tick 87
    for (let t = 1; t <= 40; t += 1) {
      const evs = stepSim(emptySimA, { aimX: TURRET_X, aimY: 300, holdFire: false, throttleTier: 1 });
      expect(evs.some((e) => e.type === 'cinderlet_detonate')).toBe(false);
    }
    const emptySimB = JSON.parse(JSON.stringify(emptySimA)) as SimState;
    expect(hashSimState(emptySimB)).toBe(hashSimState(emptySimA));
    for (let t = 41; t <= 86; t += 1) {
      const evsA = stepSim(emptySimA, { aimX: TURRET_X, aimY: 300, holdFire: false, throttleTier: 1 });
      const evsB = stepSim(emptySimB, { aimX: TURRET_X, aimY: 300, holdFire: false, throttleTier: 1 });
      expect(evsA.some((e) => e.type === 'cinderlet_detonate'), `empty road tick ${t}`).toBe(false);
      expect(evsB.some((e) => e.type === 'cinderlet_detonate')).toBe(false);
    }
    expect(emptySimA.cinderlets!.length).toBe(1);
    expect(emptySimA.cinderlets![0]!.fuseTicksLeft).toBe(1);
    const expEvsA = stepSim(emptySimA, { aimX: TURRET_X, aimY: 300, holdFire: false, throttleTier: 1 });
    const expEvsB = stepSim(emptySimB, { aimX: TURRET_X, aimY: 300, holdFire: false, throttleTier: 1 });
    expect(expEvsA.filter((e) => e.type === 'cinderlet_detonate')).toHaveLength(1);
    expect(expEvsB.filter((e) => e.type === 'cinderlet_detonate')).toHaveLength(1);
    expect(hashSimState(emptySimB)).toBe(hashSimState(emptySimA));

    // 4. NaN / Infinity cinderletArmingTicks sanitization falls back safely
    const sanSim = makeSim(39904, { damage: 40 }, 3);
    expect(applyUpgradeCard(sanSim, 'ballistics-cluster-cinderlets')).toBe(true);
    sanSim.expansionMods!.cinderletArmingTicks = Number.NaN;
    sanSim.ashers.push(makeAsher({ id: 3904, x: TURRET_X, y: 420, hp: 500, maxHp: 500, radius: 18 }));
    sanSim.cinderlets = [{
      id: 7004, x: TURRET_X, y: 420, fuseTicksLeft: 87, maxFuseTicks: 87,
      blastRadiusPx: 30, damage: 25, armorShred: 0.25, createdAtTick: sanSim.tick,
    }];
    for (let t = 1; t <= 14; t += 1) {
      expect(stepSim(sanSim, { aimX: TURRET_X, aimY: 300, holdFire: false, throttleTier: 1 }).some((e) => e.type === 'cinderlet_detonate')).toBe(false);
    }
    expect(stepSim(sanSim, { aimX: TURRET_X, aimY: 300, holdFire: false, throttleTier: 1 }).some((e) => e.type === 'cinderlet_detonate')).toBe(true);

    // 5. Baseline 20-card hash invariance (unowned #39 keeps cinderletArmingTicks undefined -> zero hash impact)
    const baseA = createSimState(39905, { enableUpgrades: false, tideProvider: emptyTideProvider });
    const baseB = createSimState(39905, { enableUpgrades: false, tideProvider: emptyTideProvider });
    initSim(baseA, 3);
    initSim(baseB, 3);
    expect(baseA.expansionMods).toBeUndefined();
    expect(hashSimState(baseA)).toBe(hashSimState(baseB));
    for (let t = 0; t < 30; t += 1) {
      stepSim(baseA, { aimX: TURRET_X, aimY: 300, holdFire: t % 5 === 0, throttleTier: 1 });
      stepSim(baseB, { aimX: TURRET_X, aimY: 300, holdFire: t % 5 === 0, throttleTier: 1 });
    }
    expect(hashSimState(baseA)).toBe(hashSimState(baseB));
    // Also verify expansion pool sim without #39 keeps cinderletArmingTicks undefined & matches identical hash
    const expNo39 = makeSim(39906, { damage: 40 }, 3);
    expect(expNo39.expansionMods?.cinderletArmingTicks).toBeUndefined();
    const expNo39Clone = JSON.parse(JSON.stringify(expNo39)) as SimState;
    expect(hashSimState(expNo39)).toBe(hashSimState(expNo39Clone));

    // 6. Copy & docs/CARDS.md sync check for #39 proximity arming + 1.45s max fuse
    const c39 = BATCH3A_CARD_BY_ID['ballistics-cluster-cinderlets']!;
    const m39 = getCardVisualMeta('ballistics-cluster-cinderlets')!;
    expect(c39.oneLiner.length).toBeLessThanOrEqual(28);
    expect(m39.cardSummary.length).toBeLessThanOrEqual(25);
    expect(/\d/.test(m39.cardSummary)).toBe(false);
    expect(c39.ruleHook.ruleChangeSummary.length).toBeLessThanOrEqual(192);
    expect(m39.detailSummary.length).toBeLessThanOrEqual(165);
    expect(c39.ruleHook.ruleChangeSummary).toContain('0.25 秒预热后遇敌即引爆（最长留存 1.45 秒自动引爆）');
    expect(m39.detailSummary).toContain('0.25 秒预热后遇敌即引爆（最长留存 1.45 秒自动引爆）');
    expect(/DPS/i.test(`${c39.oneLiner} ${m39.cardSummary} ${c39.ruleHook.ruleChangeSummary} ${m39.detailSummary}`)).toBe(false);
    const doc = readFileSync(resolve(process.cwd(), 'docs/CARDS.md'), 'utf8');
    const sec39 = doc.slice(doc.indexOf('#### #39 `ballistics-cluster-cinderlets`'), doc.indexOf('#### #40'));
    expect(sec39).toContain('0.25 秒');
    expect(sec39).toContain('1.45 秒');
    expect(sec39).toContain('1.28x');
  });
});
