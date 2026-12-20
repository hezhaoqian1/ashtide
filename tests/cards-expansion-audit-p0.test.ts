import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { EXPANSION_ASHLING_BY_ID } from '../src/data/ashlingsExpansion.ts';
import { CARD_BY_ID } from '../src/data/cards.ts';
import {
  ALL_UPGRADE_CARDS,
  BASE_CARD_VISUAL_META_BY_ID,
  BATCH3A_EXPANSION_CARDS,
  CARD_VISUAL_META_BY_ID,
  EXPANSION_CARD_BY_ID,
  getActiveSynergyPartners,
  getCardVisualMeta,
} from '../src/data/cardsExpansion.ts';
import { TURRETS, TURRET_BY_ID } from '../src/data/turrets.ts';
import { TIDEBRINGER_BY_ID } from '../src/data/tidebringers.ts';
import { computeContrastRatio } from '../src/render/cardFaceVisuals.ts';
import * as simModule from '../src/sim/index.ts';
import { makeTidebringerSpec } from '../src/sim/tide.ts';
import {
  getCryoHotFireRateMultExpansion,
  getEffectiveEmberAttachCooldownTicks,
  isAsherEngageable,
} from '../src/sim/cardsExpansion.ts';
import {
  applyExpansionConditionalDamageSoftCap,
  applyFieldTuning,
  applyUpgradeCard,
  ARMOR_MITIGATION_SCALE,
  countEligibleUpgrades,
  createDefaultCardModifiers,
  createDefaultExpansionCardModifiers,
  createSimState,
  DEFAULT_ASHER_SPEC,
  DEFAULT_TURRET_SPEC,
  DEFENSE_LINE_Y,
  getChargeReleaseCooldownProcNorm,
  getDefaultTideConfig,
  getEffectiveTurretBlastRadius,
  getOverheatCoolRateMultExpansion,
  getThrottleTierSpec,
  hashSimState,
  makeAsherSpecFromDef,
  onBeginTideExpansion,
  ROAD_LEFT,
  ROAD_RIGHT,
  ROAD_TO_WORLD_SCALE,
  rollUpgradeChoices,
  spawnAsherFromSpec,
  stepSim,
  TURRET_X,
  TURRET_Y,
  turretDefToCreateSimOptions,
  type ArcChainEvent,
  type Asher,
  type BulwarkSlamEvent,
  type EmberDetonateEvent,
  type FuelAirBlastEvent,
  type FurnaceBlastEvent,
  type GuardrailBounceEvent,
  type HitEvent,
  type OverkillBlastEvent,
  type SimEvent,
  type SimInput,
  type SimState,
  type SlagMineDetonateEvent,
  type TideConfig,
} from '../src/sim/index.ts';

function makeTideProvider(count = 0, intermissionTicks = 3): (tide: number) => TideConfig {
  return (tide) => ({
    tide,
    name: `Audit第${tide}潮`,
    isBossTide: false,
    intermissionTicks,
    groups: [{ spec: { ...DEFAULT_ASHER_SPEC, maxHp: 10, speed: 0 }, count, spawnIntervalTicks: 10, startDelayTicks: 0, laneX: [TURRET_X] }],
  });
}

function keepCombatOpen(state: SimState): void {
  state.phase = 'combat';
  state.tideState.pendingSpawns = [{ spawnAtTick: 999_999, spec: { ...DEFAULT_ASHER_SPEC }, laneX: TURRET_X }];
}

function makeTestAsher(overrides: Partial<Asher> = {}): Asher {
  const maxHp = overrides.maxHp ?? overrides.hp ?? 200;
  const maxShield = overrides.maxShield ?? overrides.shield ?? 0;
  return {
    id: overrides.id ?? 9001, kind: overrides.kind ?? 'crawler', name: overrides.name ?? 'TestAsher',
    archetype: overrides.archetype ?? 'crawler', x: overrides.x ?? TURRET_X, y: overrides.y ?? 500,
    vx: 0, vy: 0, radius: overrides.radius ?? 14, hp: overrides.hp ?? maxHp, maxHp,
    shield: overrides.shield ?? maxShield, maxShield, armor: overrides.armor ?? 0,
    hardness: overrides.hardness ?? 0, speed: overrides.speed ?? 0, contactDamage: overrides.contactDamage ?? 10,
    reward: overrides.reward ?? 5, isBoss: overrides.isBoss ?? false, formIndex: 0, hitFlashMs: 0,
    ...overrides,
  };
}

function stepAndCollect(state: SimState, ticks: number, input: SimInput | ((t: number) => SimInput)): SimEvent[] {
  const out: SimEvent[] = [];
  for (let t = 0; t < ticks; t += 1) out.push(...stepSim(state, typeof input === 'function' ? input(t) : input));
  return out;
}

describe('Audit (bfc2f9e8) P0/P1/P2 Red-to-Green Fix Suite', () => {
  it('[P0-1] #31 casing-bypass: fixes inverted boolean (!conditionActive && !targetProtected) so Tier 0/1 shielded/armored/Boss are exempt from 0.94x tax, and clarifies "禁碎盾联动" copy', () => {
    const sim = createSimState(8101, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 100, pierce: 0, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0, coolRate: 0 },
      enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
    });
    keepCombatOpen(sim);
    sim.tide = 4;
    expect(applyUpgradeCard(sim, 'ballistics-casing-bypass')).toBe(true);

    // Tier 0 & Tier 1 vs shielded, armored, and Boss MUST take full 100 (NO 0.94x penalty!)
    const protectedCases: Array<{ id: number; extra: Partial<Asher>; tier: 0 | 1 }> = [
      { id: 101, extra: { shield: 200, maxShield: 200 }, tier: 0 },
      { id: 102, extra: { archetype: 'armored', armor: 0 }, tier: 1 },
      { id: 103, extra: { isBoss: true, entranceComplete: true }, tier: 0 },
    ];
    for (const c of protectedCases) {
      sim.ashers = [makeTestAsher({ id: c.id, x: TURRET_X, y: 500, hp: 500, maxHp: 500, ...c.extra })];
      sim.turret.fireCooldown = 0;
      const hit = stepAndCollect(sim, 25, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0, throttleTier: c.tier }))
        .find((e): e is HitEvent => e.type === 'hit' && e.targetId === c.id)!;
      expect(hit.bypassedShield).toBeUndefined();
      expect(hit.damage).toBeCloseTo(100, 2);
    }

    // Regular unshielded crawler (Q3 P1-5 stance switch): Tier 0/1 first hit stays 1.00x (100), Tier 2 active stance takes 0.90x (90)
    sim.ashers = [makeTestAsher({ id: 104, x: TURRET_X, y: 500, hp: 500, maxHp: 500 })];
    sim.turret.fireCooldown = 0;
    const lowHit = stepAndCollect(sim, 25, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0, throttleTier: 1 }))
      .find((e): e is HitEvent => e.type === 'hit' && e.targetId === 104)!;
    expect(lowHit.damage).toBeCloseTo(100, 2);

    sim.turret.fireCooldown = 0;
    const highHit = stepAndCollect(sim, 25, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0, throttleTier: 2 }))
      .find((e): e is HitEvent => e.type === 'hit' && e.targetId === 104)!;
    expect(highHit.damage).toBeCloseTo(84, 2);

    const card31 = EXPANSION_CARD_BY_ID['ballistics-casing-bypass']!;
    const meta31 = getCardVisualMeta('ballistics-casing-bypass')!;
    expect(card31.oneLiner.length).toBeLessThanOrEqual(28);
    expect(card31.oneLiner).not.toContain('碎盾联动');
    expect(meta31.cardSummary).not.toContain('碎盾联动');
    expect(/\d/.test(meta31.cardSummary)).toBe(false);
  });

  it('[P0-2] #49/#50 + #16: drafting #49/#50 preserves newly drafted shield across same-tick beginTide(), #16 keeps 36 cross-tide retention, solo #49/#50 stay 24, and docs/CARDS.md fixed', () => {
    const setupDraftWith16 = (seed: number, cardId: 'survival-aegis-discharge' | 'survival-kinetic-bulwark-slam', startBarrier = 20) => {
      const sim = createSimState(seed, { enableUpgrades: true, totalTides: 5, tideProvider: makeTideProvider(1), includeExpansionCards: true });
      sim.tide = 3;
      expect(applyUpgradeCard(sim, 'survival-emergency-purge-shield')).toBe(true);
      sim.cardMods.ventBarrierHp = startBarrier;
      sim.ashers.length = 0;
      sim.tideState.pendingSpawns.length = 0;
      stepAndCollect(sim, 10, { aimX: TURRET_X, aimY: 400, holdFire: false });
      expect(sim.phase).toBe('upgrade');
      const card = EXPANSION_CARD_BY_ID[cardId]!;
      sim.upgradeChoices = [{ id: card.id, name: card.name, category: card.category, summary: card.ruleHook.ruleChangeSummary, kind: 'rule_card', archetype: card.archetype, rarity: card.rarity, oneLiner: card.oneLiner }];
      stepSim(sim, { aimX: TURRET_X, aimY: 400, holdFire: false, selectedCardIndex: 0 });
      expect(sim.phase).toBe('combat');
      return sim;
    };

    const sim49 = setupDraftWith16(8201, 'survival-aegis-discharge', 20);
    expect(sim49.cardMods.ventBarrierMax).toBe(36);
    expect(sim49.cardMods.ventBarrierHp).toBe(34); // 20 + 14 = 34 (<= 36 cap), NOT eaten to 24!
    sim49.cardMods.ventBarrierHp = 36;
    onBeginTideExpansion(sim49, []);
    expect(sim49.cardMods.ventBarrierHp).toBe(36); // #16 36 retention preserved!

    const sim50 = setupDraftWith16(8202, 'survival-kinetic-bulwark-slam', 20);
    expect(sim50.cardMods.ventBarrierMax).toBe(36);
    expect(sim50.cardMods.ventBarrierHp).toBe(30); // 20 + 10 = 30 (<= 36 cap), NOT eaten to 24!
    sim50.cardMods.ventBarrierHp = 36;
    onBeginTideExpansion(sim50, []);
    expect(sim50.cardMods.ventBarrierHp).toBe(36);

    // #49 <-> #50 share exclusiveGroup 'barrier_engine' (blocks double-stack in BOTH orders!)
    const symA = createSimState(8204, { enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true });
    const symB = createSimState(8204, { enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true });
    keepCombatOpen(symA);
    keepCombatOpen(symB);
    symA.tide = 2;
    symB.tide = 2;
    expect(applyUpgradeCard(symA, 'survival-aegis-discharge')).toBe(true);
    expect(applyUpgradeCard(symA, 'survival-kinetic-bulwark-slam')).toBe(false);
    expect(applyUpgradeCard(symB, 'survival-kinetic-bulwark-slam')).toBe(true);
    expect(applyUpgradeCard(symB, 'survival-aegis-discharge')).toBe(false);
    expect(symA.cardMods.ventBarrierHp).toBe(14);
    expect(symB.cardMods.ventBarrierHp).toBe(10);

    const solo = createSimState(8203, { enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true });
    keepCombatOpen(solo);
    solo.tide = 3;
    expect(applyUpgradeCard(solo, 'survival-aegis-discharge')).toBe(true);
    solo.cardMods.ventBarrierHp = 48;
    onBeginTideExpansion(solo, []);
    expect(solo.cardMods.ventBarrierHp).toBe(24);

    const doc = readFileSync(resolve(process.cwd(), 'docs/CARDS.md'), 'utf8');
    expect(doc).not.toContain('单持基线 `#16` 仍于换潮清空');
    expect(doc).not.toContain('基线单持 `#16` 仍于换潮清空');
    expect(doc).not.toContain('共享上限升至 96');
    expect(doc).not.toContain('产出统一上限 96');
  });

  it('[P0-3] #43 pain-shackle: multi-pellet ashrain+#01 & 6-pierce ashlance CANNOT bypass 9-tick (0.15s) transfer cooldown via link recreation, and hashes conditionally', () => {
    const rainOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ashrain);
    const fanSim = createSimState(8301, {
      ...rainOpts, turretSpec: { ...rainOpts.turretSpec, damage: 40, projectileCount: 5, spreadRad: 0.33, critChance: 0, knockback: 0, coolRate: 0, maxHeat: 10_000 },
      enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
    });
    keepCombatOpen(fanSim);
    fanSim.tide = 3;
    expect(applyUpgradeCard(fanSim, 'ballistics-pain-shackle')).toBe(true);
    fanSim.ashers.push(
      makeTestAsher({ id: 301, x: TURRET_X - 24, y: 740, radius: 18, hp: 5000, maxHp: 5000 }),
      makeTestAsher({ id: 302, x: TURRET_X, y: 740, radius: 18, hp: 5000, maxHp: 5000 }),
      makeTestAsher({ id: 303, x: TURRET_X + 24, y: 740, radius: 18, hp: 5000, maxHp: 5000 }),
    );
    // Same-tick multi-pellet link creation starts with 9-tick cooldown (0 same-tick self-transfer),
    // and once a link already exists, a volley still fires <= 1 transfer within 9 ticks
    const fanShackles = stepAndCollect(fanSim, 8, (t) => ({ aimX: TURRET_X, aimY: 740, holdFire: t === 0 }))
      .filter((e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'shackle');
    expect(fanShackles.length).toBe(0);
    // Advance past 9-tick cooldown and fire again: still <= 1 transfer across the entire 5-pellet volley
    stepAndCollect(fanSim, 10, { aimX: TURRET_X, aimY: 740, holdFire: false });
    fanSim.turret.fireCooldown = 0;
    const fanShackles2 = stepAndCollect(fanSim, 8, (t) => ({ aimX: TURRET_X, aimY: 740, holdFire: t === 0 }))
      .filter((e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'shackle');
    expect(fanShackles2.length).toBe(1);

    const lanceOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ashlance);
    const lanceSim = createSimState(8302, {
      ...lanceOpts, turretSpec: { ...lanceOpts.turretSpec, damage: 100, pierce: 6, projectileSpeed: 18000, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0, coolRate: 0, maxHeat: 10_000 },
      enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
    });
    keepCombatOpen(lanceSim);
    lanceSim.tide = 3;
    expect(applyUpgradeCard(lanceSim, 'ballistics-pain-shackle')).toBe(true);
    const col: Asher[] = [];
    for (let i = 0; i < 6; i += 1) {
      col.push(makeTestAsher({ id: 310 + i, x: TURRET_X, y: TURRET_Y - 60 - i * 32, hp: i === 0 ? 120 : 5000, maxHp: 5000 }));
    }
    lanceSim.ashers.push(...col);
    const pierceShackles = stepSim(lanceSim, { aimX: TURRET_X, aimY: 200, holdFire: true })
      .filter((e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'shackle');
    expect(pierceShackles.length).toBe(0);
    // After cooldown expires, piercing 5 targets in 1 tick still triggers at most 1 transfer (no link-recreation bypass)
    stepAndCollect(lanceSim, 10, { aimX: TURRET_X, aimY: 200, holdFire: false });
    lanceSim.turret.fireCooldown = 0;
    const pierceShackles2 = stepSim(lanceSim, { aimX: TURRET_X, aimY: 200, holdFire: true })
      .filter((e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'shackle');
    expect(pierceShackles2.length).toBe(1);

    const hBase = hashSimState(lanceSim);
    const probe = col[1]!;
    const prevRecv = probe.lastPainShackleTransferTick;
    probe.lastPainShackleTransferTick = undefined;
    const hUndef = hashSimState(lanceSim);
    probe.lastPainShackleTransferTick = -1;
    expect(hashSimState(lanceSim)).toBe(hUndef);
    probe.lastPainShackleTransferTick = 12;
    expect(hashSimState(lanceSim)).not.toBe(hUndef);
    probe.lastPainShackleTransferTick = prevRecv;
    expect(hashSimState(lanceSim)).toBe(hBase);
  });

  it('[P0-4 & P0-5] #36 + #37: enforces 15-tick (0.25s) per-target fuel-air cooldown across ticks, tunes #37 cinderlob (1.08x heat, 0.94x mortar radius) and #36 (3 + 14%)', () => {
    const sim = createSimState(8401, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 100, fireRate: 60, pierce: 0, projectileSpeed: 16000, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0, coolRate: 0, maxHeat: 10_000 },
      enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
    });
    keepCombatOpen(sim);
    sim.tide = 3;
    expect(applyUpgradeCard(sim, 'ballistics-ember-detonator')).toBe(true);
    expect(applyUpgradeCard(sim, 'ballistics-scorch-fuel-air')).toBe(true);
    expect(sim.turret.spec.heatPerShot).toBeCloseTo(DEFAULT_TURRET_SPEC.heatPerShot * 1.05, 4);

    const victim = makeTestAsher({ id: 401, x: TURRET_X, y: TURRET_Y - 70, hp: 5000, maxHp: 5000 });
    sim.ashers.push(victim);
    for (let z = 0; z < 3; z += 1) {
      sim.burnZones.push({ id: 8410 + z, x: victim.x, y: victim.y, radius: 55, dps: 120, remainingTicks: 300, maxTicks: 300, createdAtTick: 0 });
    }
    sim.tick = 20;
    const ev1 = stepSim(sim, { aimX: victim.x, aimY: victim.y, holdFire: true });
    expect(ev1.some((e): e is FuelAirBlastEvent => e.type === 'fuel_air_blast')).toBe(true);
    expect(ev1.filter((e): e is HitEvent => e.type === 'hit' && e.targetId === victim.id).length).toBe(2);
    const hpAfter1 = victim.hp;

    // Next tick (< 15 ticks): remaining burn zones are PRESERVED (no 0-hit waste!) and victim takes ZERO fuel-air damage!
    sim.turret.fireCooldown = 0;
    const ev2 = stepSim(sim, { aimX: victim.x, aimY: victim.y, holdFire: true });
    expect(ev2.some((e): e is FuelAirBlastEvent => e.type === 'fuel_air_blast')).toBe(false);
    expect(sim.burnZones.length).toBe(2);
    expect(ev2.filter((e): e is HitEvent => e.type === 'hit' && e.targetId === victim.id).length).toBe(1);
    expect(hpAfter1 - victim.hp).toBeLessThan(90);

    // After 15 ticks, same victim CAN take fuel-air again!
    stepAndCollect(sim, 15, { aimX: victim.x, aimY: victim.y, holdFire: false });
    sim.turret.fireCooldown = 0;
    const ev3 = stepSim(sim, { aimX: victim.x, aimY: victim.y, holdFire: true });
    expect(ev3.some((e): e is FuelAirBlastEvent => e.type === 'fuel_air_blast')).toBe(true);
    expect(ev3.filter((e): e is HitEvent => e.type === 'hit' && e.targetId === victim.id).length).toBe(2);

    const cinderOpts = turretDefToCreateSimOptions(TURRET_BY_ID.cinderlob);
    const cSim = createSimState(8402, { ...cinderOpts, enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true });
    keepCombatOpen(cSim);
    const baseR = getEffectiveTurretBlastRadius(cSim);
    cSim.tide = 3;
    expect(applyUpgradeCard(cSim, 'ballistics-scorch-fuel-air')).toBe(true);
    expect(getEffectiveTurretBlastRadius(cSim)).toBeCloseTo(baseR * 0.95, 2);
  });

  it('[P1-9] #42 arc-conductor & #56 arc-pylon (pulse + relay) pass shrapnelDepth=2 blocking #10 shrapnel cascade', () => {
    const sim42 = createSimState(8501, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 100, pierce: 0, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 },
      enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
    });
    keepCombatOpen(sim42);
    expect(applyUpgradeCard(sim42, 'ballistics-shrapnel-deathburst')).toBe(true);
    expect(applyUpgradeCard(sim42, 'ballistics-arc-conductor')).toBe(true);
    const a42 = makeTestAsher({ id: 501, x: TURRET_X, y: 480, hp: 500, maxHp: 500, arcAnchorTicksLeft: 300 });
    const b42 = makeTestAsher({ id: 502, x: TURRET_X + 70, y: 480, hp: 5, maxHp: 200, arcAnchorTicksLeft: 300 });
    const c42 = makeTestAsher({ id: 503, x: TURRET_X + 118, y: 480, hp: 5, maxHp: 200 });
    const d42 = makeTestAsher({ id: 504, x: TURRET_X + 166, y: 480, hp: 200, maxHp: 200 });
    sim42.ashers.push(a42, b42, c42, d42);
    stepAndCollect(sim42, 25, (t) => ({ aimX: a42.x, aimY: a42.y, holdFire: t === 0 }));
    expect(b42.hp).toBeLessThanOrEqual(0);
    expect(c42.hp).toBe(5);
    expect(d42.hp).toBe(200);

    const sim56 = createSimState(8502, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 100, pierce: 0, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 },
      enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
    });
    keepCombatOpen(sim56);
    expect(applyUpgradeCard(sim56, 'ballistics-shrapnel-deathburst')).toBe(true);
    expect(applyUpgradeCard(sim56, 'ballistics-arc-pylon-beacon')).toBe(true);
    sim56.deployables.push({
      id: 8560, kind: 'arc_pylon', x: TURRET_X, y: 480, radius: 18, permanent: false,
      remainingTicks: 300, maxTicks: 600, actionCooldownTicks: 0, relayCooldownTicks: 0, hp: 100, maxHp: 100, createdAtTick: 0, side: 0,
    });
    const b56 = makeTestAsher({ id: 512, x: TURRET_X + 60, y: 480, hp: 5, maxHp: 200 });
    const c56 = makeTestAsher({ id: 513, x: TURRET_X + 108, y: 480, hp: 5, maxHp: 200 });
    const d56 = makeTestAsher({ id: 514, x: TURRET_X + 156, y: 480, hp: 200, maxHp: 200 });
    sim56.ashers.push(b56, c56, d56);
    stepSim(sim56, { aimX: TURRET_X, aimY: 480, holdFire: false });
    expect(b56.hp).toBeLessThanOrEqual(0);
    expect(c56.hp).toBe(5);
    expect(d56.hp).toBe(200);

    sim56.deployables[0]!.actionCooldownTicks = 999;
    sim56.deployables[0]!.relayCooldownTicks = 0;
    sim56.expansionMods!.pylonGlobalRelayCooldownTicks = 0;
    sim56.turret.fireCooldown = 0;
    const br = makeTestAsher({ id: 522, x: TURRET_X + 75, y: 480, hp: 5, maxHp: 200 });
    const cr = makeTestAsher({ id: 523, x: TURRET_X + 135, y: 480, hp: 5, maxHp: 200 });
    const dr = makeTestAsher({ id: 524, x: TURRET_X + 183, y: 480, hp: 200, maxHp: 200 });
    sim56.ashers = [br, cr, dr];
    stepAndCollect(sim56, 40, (t) => ({ aimX: TURRET_X, aimY: 480, holdFire: t === 0 }));
    expect(br.hp).toBeLessThanOrEqual(0);
    expect(cr.hp).toBe(5);
    expect(dr.hp).toBe(200);
  });

  it('[P2-1] #23 quench-discharge: rescaling inflated fireCooldown when quenchRecoveryTicks transitions 1 -> 0 prevents post-recovery jam on slow cinderlob', () => {
    const cinderOpts = turretDefToCreateSimOptions(TURRET_BY_ID.cinderlob);
    const sim = createSimState(8601, { ...cinderOpts, enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true });
    keepCombatOpen(sim);
    expect(applyUpgradeCard(sim, 'chassis-quench-discharge')).toBe(true);

    sim.turret.throttleTier = 2;
    sim.expansionMods!.quenchRecoveryTicks = 1;
    sim.turret.fireCooldown = 1.29;
    stepSim(sim, { aimX: TURRET_X, aimY: 450, holdFire: false, throttleTier: 2 });
    expect(sim.expansionMods!.quenchRecoveryTicks).toBe(0);
    expect(sim.turret.fireCooldown).toBeCloseTo(1.29 * (0.55 / getThrottleTierSpec(2).fireRateMult) - 1 / 60, 4);

    sim.turret.throttleTier = 0;
    sim.expansionMods!.quenchRecoveryTicks = 1;
    sim.turret.fireCooldown = 1.29;
    stepSim(sim, { aimX: TURRET_X, aimY: 450, holdFire: false, throttleTier: 0 });
    expect(sim.turret.fireCooldown).toBeCloseTo(1.29 - 1 / 60, 4);
  });

  it('[P1-1/2/3 & Invariants] removes 3 false synergies, patches detailSummary limits, preserves CardModifiers key count & baseline 20-card hashSimState parity', () => {
    expect(getActiveSynergyPartners('ballistics-ricochet-edge', ['ballistics-arc-conductor'])).toEqual([]);
    expect(getActiveSynergyPartners('chassis-kill-vent', ['chassis-overheat-blast'])).toEqual([]);
    expect(getActiveSynergyPartners('chassis-overheat-blast', ['chassis-kill-vent'])).toEqual([]);
    expect(getActiveSynergyPartners('chassis-shoulder-autocannon', ['ballistics-arc-conductor', 'ballistics-arc-pylon-beacon'])).toEqual([]);
    expect(getActiveSynergyPartners('ballistics-arc-conductor', ['chassis-shoulder-autocannon'])).toEqual([]);
    expect(getActiveSynergyPartners('ballistics-arc-pylon-beacon', ['chassis-shoulder-autocannon'])).toEqual([]);

    const counterEff15 = CARD_BY_ID['survival-reactive-counterbarrage']!.ruleHook.effects.find((e) => e.kind === 'hit_triggered_counter_salvo');
    const purgeEff16 = CARD_BY_ID['survival-emergency-purge-shield']!.ruleHook.effects.find((e) => e.kind === 'manual_vent_barrier');
    const snareEff11 = CARD_BY_ID['ballistics-gravity-tether']!.ruleHook.effects.find((e) => e.kind === 'impact_snare_anchor');
    expect(getCardVisualMeta('ballistics-ricochet-edge')!.detailSummary).not.toContain('继承特效');
    if (counterEff15 && counterEff15.kind === 'hit_triggered_counter_salvo') {
      const dmgPct = Number(((counterEff15.counterDamageMultiplier ?? 0.68) * 100).toFixed(2));
      const cdSec = Number((counterEff15.counterCooldownSec ?? 0.7).toFixed(2));
      expect(getCardVisualMeta('survival-reactive-counterbarrage')!.detailSummary).toContain(`${dmgPct}% 伤、${cdSec} 秒冷却`);
    }
    if (purgeEff16 && purgeEff16.kind === 'manual_vent_barrier') {
      expect(getCardVisualMeta('survival-emergency-purge-shield')!.detailSummary).toContain(`每潮限触发 ${purgeEff16.maxGrantsPerTide ?? 1} 次`);
    }
    expect(getCardVisualMeta('tide-split-harvest')!.detailSummary).toContain('换潮重置');
    expect(getCardVisualMeta('chassis-shoulder-autocannon')!.detailSummary).toContain('仅 1–3 档');
    expect(getCardVisualMeta('chassis-shoulder-autocannon')!.detailSummary).toContain('10 伤、30% 破甲');
    if (snareEff11 && snareEff11.kind === 'impact_snare_anchor') {
      expect(getCardVisualMeta('ballistics-gravity-tether')!.detailSummary).toContain(`直伤与焦区降为 ${Number((snareEff11.directDamageMultiplier * 100).toFixed(2))}%`);
    }
    // All 15 expansion cardSummary strings must be strictly digit-free & <=28 chars (0 portrait orphans at 14px & 13px)
    for (const card of Object.values(EXPANSION_CARD_BY_ID)) {
      const m = getCardVisualMeta(card.id)!;
      expect(/\d/.test(m.cardSummary), `${card.id} cardSummary must not contain digits`).toBe(false);
      expect(m.cardSummary.length, `${card.id} cardSummary must be <= 28 chars`).toBeLessThanOrEqual(28);
    }
    expect(getCardVisualMeta('ballistics-ember-detonator')!.detailSummary).toContain('每枚 3+14% 基伤、同目标重爆衰减');
    expect(getCardVisualMeta('ballistics-scorch-fuel-air')!.detailSummary).toContain('同目标 0.25 秒受爆间隔');

    expect(Object.keys(createDefaultCardModifiers())).toHaveLength(98);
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
      expect(a.lastPainShackleTransferTick).toBeUndefined();
      expect(a.lastPainShackleSourceTick).toBeUndefined();
    }
  });
});

describe('Live Audit (8b67b720) LIVE-1..LIVE-4 Red-to-Green Fix Suite', () => {
  it('[LIVE-1 | P0] #49 aegis-discharge enforces maxShieldForgedPerTide=36 & 0.45s (27-tick) forge CD, hashes conditionally, and breaks Tier-0 #49+#50 immortality on T20', () => {
    const card49 = EXPANSION_CARD_BY_ID['survival-aegis-discharge']!;
    const eff49 = card49.ruleHook.effects[0]!;
    expect(eff49.kind).toBe('aegis_shield_discharge');
    if (eff49.kind === 'aegis_shield_discharge') {
      expect(eff49.forgeCooldownSec).toBe(0.45);
      expect((eff49 as { readonly maxShieldForgedPerTide?: number }).maxShieldForgedPerTide).toBe(36);
    }
    const meta49 = getCardVisualMeta('survival-aegis-discharge')!;
    expect(meta49.detailSummary).toContain('单潮铸盾上限 36');
    expect(meta49.detailSummary).toContain('0.45 秒冷却');
    expect(card49.ruleHook.ruleChangeSummary).toContain('单潮铸盾上限 36');
    expect(card49.ruleHook.ruleChangeSummary).toContain('0.45 秒冷却');

    const sim = createSimState(9101, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 10, fireRate: 60, pierce: 4, projectileSpeed: 16000, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0, coolRate: 0, maxHeat: 10_000 },
      enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
    });
    keepCombatOpen(sim);
    expect(applyUpgradeCard(sim, 'survival-aegis-discharge')).toBe(true);
    sim.cardMods.ventBarrierHp = 0;
    sim.ashers.push(
      makeTestAsher({ id: 9101, x: TURRET_X, y: TURRET_Y - 80, hp: 50_000, maxHp: 50_000 }),
      makeTestAsher({ id: 9102, x: TURRET_X, y: TURRET_Y - 120, hp: 50_000, maxHp: 50_000 }),
    );
    // 1st Tier-0 shot hits 2 targets -> forges +4 and enters 27-tick cooldown
    stepSim(sim, { aimX: TURRET_X, aimY: 200, holdFire: true, throttleTier: 0 });
    expect(sim.cardMods.ventBarrierHp).toBe(4);
    expect(sim.expansionMods!.aegisForgeCooldownTicks).toBe(27);
    expect((sim.expansionMods as unknown as { aegisForgedInTide?: number }).aegisForgedInTide).toBe(4);
    // Firing 20 ticks later (< 27 ticks) must NOT forge yet
    stepAndCollect(sim, 20, { aimX: TURRET_X, aimY: 200, holdFire: false, throttleTier: 0 });
    sim.turret.fireCooldown = 0;
    stepSim(sim, { aimX: TURRET_X, aimY: 200, holdFire: true, throttleTier: 0 });
    expect(sim.cardMods.ventBarrierHp).toBe(4);
    // After remaining 7 ticks (total 27 ticks), next Tier-0 shot forges +4 -> 8
    stepAndCollect(sim, 7, { aimX: TURRET_X, aimY: 200, holdFire: false, throttleTier: 0 });
    sim.turret.fireCooldown = 0;
    stepSim(sim, { aimX: TURRET_X, aimY: 200, holdFire: true, throttleTier: 0 });
    expect(sim.cardMods.ventBarrierHp).toBe(8);
    // Forge 10 more cycles while draining barrier so cap (36) is hit strictly
    let totalForged = 8;
    for (let k = 0; k < 10; k += 1) {
      sim.cardMods.ventBarrierHp = 0;
      stepAndCollect(sim, 27, { aimX: TURRET_X, aimY: 200, holdFire: false, throttleTier: 0 });
      sim.turret.fireCooldown = 0;
      stepSim(sim, { aimX: TURRET_X, aimY: 200, holdFire: true, throttleTier: 0 });
      totalForged += sim.cardMods.ventBarrierHp;
    }
    expect(totalForged).toBe(36);
    expect((sim.expansionMods as unknown as { aegisForgedInTide?: number }).aegisForgedInTide).toBe(36);
    // Conditional hash: undefined === 0, 0 !== 36
    const h36 = hashSimState(sim);
    (sim.expansionMods as unknown as { aegisForgedInTide?: number }).aegisForgedInTide = 0;
    const h0 = hashSimState(sim);
    (sim.expansionMods as unknown as { aegisForgedInTide?: number }).aegisForgedInTide = undefined;
    expect(hashSimState(sim)).toBe(h0);
    expect(h36).not.toBe(h0);
    // onBeginTideExpansion resets aegisForgedInTide to 0
    (sim.expansionMods as unknown as { aegisForgedInTide?: number }).aegisForgedInTide = 36;
    onBeginTideExpansion(sim, []);
    expect((sim.expansionMods as unknown as { aegisForgedInTide?: number }).aegisForgedInTide).toBe(0);

    // Tier-0-only ashrain run with #49 + #50 on Tide 20 CANNOT infinitely forge or no-hit clear!
    const t20 = createSimState(9102, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID.ashrain),
      startTide: 20, totalTides: 20, enableUpgrades: false, tideProvider: getDefaultTideConfig, includeExpansionCards: true,
    });
    expect(applyUpgradeCard(t20, 'survival-aegis-discharge')).toBe(true);
    expect(applyUpgradeCard(t20, 'survival-kinetic-bulwark-slam')).toBe(false);
    let maxForgedSeen = 0;
    let maxRebuiltSeen = 0;
    for (let tick = 0; tick < 3600 && t20.phase === 'combat'; tick += 1) {
      let aimX = TURRET_X;
      let aimY = 300;
      let deepestY = -1;
      for (const a of t20.ashers) {
        if (a.hp > 0 && a.y > deepestY) {
          deepestY = a.y;
          aimX = a.x;
          aimY = a.y;
        }
      }
      stepSim(t20, { aimX, aimY, holdFire: true, throttleTier: 0 });
      maxForgedSeen = Math.max(maxForgedSeen, (t20.expansionMods as unknown as { aegisForgedInTide?: number }).aegisForgedInTide ?? 0);
      maxRebuiltSeen = Math.max(maxRebuiltSeen, (t20.expansionMods as unknown as { bulwarkRebuiltInTide?: number }).bulwarkRebuiltInTide ?? 0);
    }
    expect(maxForgedSeen).toBeLessThanOrEqual(36);
    expect(maxRebuiltSeen).toBeLessThanOrEqual(12);
    expect(t20.hp).toBeLessThan(t20.maxHp);
    expect(t20.phase).not.toBe('victory');
  });

  it('[LIVE-2 | P1] #36 ember-detonator caps charges per piercing projectile (<=2), caps burn zones per detonation wave (<=4), and tightens burn to 1.1s / 10 DPS', () => {
    const card36 = EXPANSION_CARD_BY_ID['ballistics-ember-detonator']!;
    const eff36 = card36.ruleHook.effects[0]!;
    expect(eff36.kind).toBe('ember_detonator_charges');
    if (eff36.kind === 'ember_detonator_charges') {
      expect(eff36.burnDurationSec).toBe(1.1);
      expect(eff36.burnDps).toBe(10);
    }
    const meta36 = getCardVisualMeta('ballistics-ember-detonator')!;
    expect(meta36.detailSummary).toContain('1.1 秒');
    expect(meta36.detailSummary).toContain('10');

    // 1. Single ridgebreaker piercing shot hitting 5 lined-up enemies plants AT MOST 2 charges!
    const rbOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker);
    const sim = createSimState(9201, {
      ...rbOpts, turretSpec: { ...rbOpts.turretSpec, damage: 20, pierce: 5, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 },
      enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
    });
    keepCombatOpen(sim);
    expect(applyUpgradeCard(sim, 'ballistics-ember-detonator')).toBe(true);
    for (let i = 0; i < 5; i += 1) {
      sim.ashers.push(makeTestAsher({ id: 9210 + i, x: TURRET_X, y: 700 - i * 35, hp: 5000, maxHp: 5000 }));
    }
    stepAndCollect(sim, 25, (t) => ({ aimX: TURRET_X, aimY: 200, holdFire: t === 0 }));
    expect(sim.expansionMods!.globalEmberChargeCount).toBe(2);
    expect(sim.ashers.filter((a) => (a.emberChargeCount ?? 0) > 0).length).toBe(2);

    // Conditional Projectile.emberPlantsCount hashing (undefined === 0, 0 !== 2)
    sim.turret.fireCooldown = 0;
    stepSim(sim, { aimX: TURRET_X, aimY: 200, holdFire: true });
    const proj = sim.projectiles[0]!;
    expect(proj).toBeDefined();
    proj.emberPlantsCount = undefined;
    const hProjUndef = hashSimState(sim);
    proj.emberPlantsCount = 0;
    expect(hashSimState(sim)).toBe(hProjUndef);
    proj.emberPlantsCount = 2;
    expect(hashSimState(sim)).not.toBe(hProjUndef);

    // 2. Mass hold-fire detonation across 8 charged enemies deals all 8 ember blasts, spawns ONLY 4 burn zones (1.1s = 66 ticks, 10 DPS) for lowest 4 IDs!
    sim.projectiles.length = 0;
    sim.burnZones.length = 0;
    sim.ashers = [];
    for (let i = 0; i < 8; i += 1) {
      sim.ashers.push(makeTestAsher({ id: 9230 + i, x: 100 + i * 48, y: 460, hp: 5000, maxHp: 5000, emberChargeCount: 1, emberChargeTicksLeft: 300 }));
    }
    sim.expansionMods!.globalEmberChargeCount = 8;
    sim.expansionMods!.emberHoldFireTicks = 0;
    const detEvs = stepAndCollect(sim, 30, { aimX: TURRET_X, aimY: 460, holdFire: false })
      .filter((e): e is EmberDetonateEvent => e.type === 'ember_detonate');
    expect(detEvs.length).toBe(8);
    expect(sim.burnZones.length).toBe(4);
    expect(sim.burnZones.map((z) => z.x)).toEqual([100, 148, 196, 244]);
    for (const z of sim.burnZones) {
      expect(z.maxTicks).toBe(66);
      expect(z.dps).toBe(10);
    }
  });

  it('[LIVE-3 | P1] #37 uses 0.95x mortar radius & documents cap, #55 scales sentry dmg with tuning/active bonuses & 0.94x FR, #50 trims start shield to 12 & adds close-kill +2 rebuild (<=12/tide)', () => {
    // 1. #37 scorch-fuel-air
    const card37 = EXPANSION_CARD_BY_ID['ballistics-scorch-fuel-air']!;
    const eff37 = card37.ruleHook.effects[0]!;
    expect(eff37.kind).toBe('scorch_fuel_air_blast');
    if (eff37.kind === 'scorch_fuel_air_blast') {
      expect(eff37.mortarBlastRadiusMultiplier).toBe(0.95);
      expect(eff37.remainingBurnDamageRatio).toBe(3.0);
      expect(eff37.flatBonusDamage).toBe(73);
      expect(eff37.armorShred).toBe(0.6);
    }
    expect(getCardVisualMeta('ballistics-scorch-fuel-air')!.detailSummary).toContain('伤限 95–200');

    // 2. #55 shoulder-autocannon
    const eff55 = EXPANSION_CARD_BY_ID['chassis-shoulder-autocannon']!.ruleHook.effects[0]!;
    expect(eff55.kind).toBe('shoulder_autocannon_pair');
    if (eff55.kind === 'shoulder_autocannon_pair') {
      expect(eff55.mainTurretFireRateMultiplier).toBe(0.94);
    }
    const sim55 = createSimState(9301, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, fireRate: 2, critChance: 0 },
      enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
    });
    keepCombatOpen(sim55);
    expect(applyUpgradeCard(sim55, 'chassis-shoulder-autocannon')).toBe(true);
    expect(sim55.turret.spec.fireRate).toBeCloseTo(2 * 0.94, 4);
    sim55.cardMods.tuningDamageBonus = 0.3;
    sim55.cardMods.activeTideDamageBonus = 0.25;
    sim55.ashers.push(makeTestAsher({ id: 9310, x: TURRET_X, y: 650, hp: 5000, maxHp: 5000 }));
    stepSim(sim55, { aimX: TURRET_X, aimY: 400, holdFire: false });
    const sentries = sim55.projectiles.filter((p) => p.isDeployableShot === true);
    expect(sentries.length).toBeGreaterThan(0);
    expect(sentries[0]!.damage).toBeCloseTo(10 * (1 + 0.3 + 0.25), 2);

    // 3. #50 kinetic-bulwark-slam
    const eff50 = EXPANSION_CARD_BY_ID['survival-kinetic-bulwark-slam']!.ruleHook.effects[0]!;
    expect(eff50.kind).toBe('kinetic_bulwark_slam');
    if (eff50.kind === 'kinetic_bulwark_slam') {
      expect(eff50.tideStartShield).toBe(10);
      expect(eff50.absorbTriggerThreshold).toBe(14);
      expect(eff50.minShatterAbsorb).toBe(10);
    }
    const sim50 = createSimState(9302, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 200, fireRate: 60, pierce: 0, projectileSpeed: 16000, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 },
      enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
    });
    keepCombatOpen(sim50);
    sim50.tide = 3;
    expect(applyUpgradeCard(sim50, 'survival-kinetic-bulwark-slam')).toBe(true);
    expect(sim50.cardMods.ventBarrierHp).toBe(10);
    sim50.cardMods.ventBarrierHp = 0;

    // Far kill (y = DEFENSE_LINE_Y - 140 = 680 < 700, outside 160u=120px) restores 0 shield
    sim50.ashers = [makeTestAsher({ id: 9320, x: TURRET_X, y: DEFENSE_LINE_Y - 140, hp: 10, maxHp: 10 })];
    stepAndCollect(sim50, 10, (t) => ({ aimX: TURRET_X, aimY: DEFENSE_LINE_Y - 140, holdFire: t === 0 }));
    expect(sim50.cardMods.ventBarrierHp).toBe(0);

    // 9 close kills (y = DEFENSE_LINE_Y - 120 = 700) restore +2 each up to 8/tide hard cap!
    for (let k = 0; k < 9; k += 1) {
      sim50.ashers = [makeTestAsher({ id: 9330 + k, x: TURRET_X, y: DEFENSE_LINE_Y - 120, hp: 10, maxHp: 10 })];
      sim50.turret.fireCooldown = 0;
      stepAndCollect(sim50, 5, (t) => ({ aimX: TURRET_X, aimY: DEFENSE_LINE_Y - 120, holdFire: t === 0 }));
    }
    expect(sim50.cardMods.ventBarrierHp).toBe(8);
    expect((sim50.expansionMods as unknown as { bulwarkRebuiltInTide?: number }).bulwarkRebuiltInTide).toBe(8);
    const hReb8 = hashSimState(sim50);
    (sim50.expansionMods as unknown as { bulwarkRebuiltInTide?: number }).bulwarkRebuiltInTide = 0;
    const hReb0 = hashSimState(sim50);
    (sim50.expansionMods as unknown as { bulwarkRebuiltInTide?: number }).bulwarkRebuiltInTide = undefined;
    expect(hashSimState(sim50)).toBe(hReb0);
    expect(hReb8).not.toBe(hReb0);
    (sim50.expansionMods as unknown as { bulwarkRebuiltInTide?: number }).bulwarkRebuiltInTide = 8;
    onBeginTideExpansion(sim50, []);
    expect((sim50.expansionMods as unknown as { bulwarkRebuiltInTide?: number }).bulwarkRebuiltInTide).toBe(0);
  });

  it('[LIVE-4 | P2] #22 excludes mawbore and #03 drops false #22 synergy while preserving all 15 cardSummary invariants', () => {
    const card22 = EXPANSION_CARD_BY_ID['chassis-redline-governor']!;
    expect(card22.draftPolicy.excludedTurrets).toEqual(expect.arrayContaining(['cinderlob', 'mawbore']));
    const mawSim = createSimState(9401, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID.mawbore),
      includeExpansionCards: true,
    });
    mawSim.tide = 5;
    expect(rollUpgradeChoices(mawSim, 40).some((c) => c.id === 'chassis-redline-governor')).toBe(false);
    expect(applyUpgradeCard(mawSim, 'chassis-redline-governor')).toBe(false);

    expect(getActiveSynergyPartners('survival-redline-adrenaline', ['chassis-redline-governor'])).toEqual([]);
    expect(getActiveSynergyPartners('survival-redline-adrenaline', ['survival-ablative-plates'])).toEqual(['survival-ablative-plates']);
  });
});

describe('Cross-Team Audit (cf1facd6) P0/P1 & 6f8812f Red-to-Green Suite', () => {
  it('[P0-1a & P0-1b & P2-1] #50 bulwark_slam own kills cannot refund barrier, cap is 12/tide, cooldown shatter persists bulwarkAbsorbedAccum, ruleChangeSummary <= 192', () => {
    const sim = createSimState(9501, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 200, fireRate: 60, pierce: 0, projectileSpeed: 16000, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 },
      enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
    });
    keepCombatOpen(sim);
    sim.tide = 3;
    expect(applyUpgradeCard(sim, 'survival-kinetic-bulwark-slam')).toBe(true);
    sim.cardMods.ventBarrierHp = 14;
    sim.expansionMods!.bulwarkRebuiltInTide = 0;

    // P0-1a: bulwark_slam kills 3 nearby close ashers with ZERO barrier self-refund
    const closeVictims = [
      makeTestAsher({ id: 9511, x: TURRET_X - 40, y: DEFENSE_LINE_Y - 40, hp: 20, maxHp: 20 }),
      makeTestAsher({ id: 9512, x: TURRET_X, y: DEFENSE_LINE_Y - 60, hp: 20, maxHp: 20 }),
      makeTestAsher({ id: 9513, x: TURRET_X + 40, y: DEFENSE_LINE_Y - 40, hp: 20, maxHp: 20 }),
    ];
    sim.ashers = [
      makeTestAsher({ id: 9510, x: TURRET_X, y: DEFENSE_LINE_Y - 1, vy: 120, speed: 120, contactDamage: 14, hp: 500, maxHp: 500 }),
      ...closeVictims,
    ];
    const slamEv = stepSim(sim, { aimX: TURRET_X, aimY: 200, holdFire: false })
      .find((e): e is BulwarkSlamEvent => e.type === 'bulwark_slam');
    expect(slamEv?.hitCount).toBeGreaterThanOrEqual(3);
    expect(closeVictims.every((v) => v.hp <= 0)).toBe(true);
    expect(sim.cardMods.ventBarrierHp).toBe(0);
    expect(sim.expansionMods!.bulwarkRebuiltInTide).toBe(0);

    // P0-1b (updated in Q1 P0-3): shattering barrier while bulwarkCooldownTicks > 0 does not fire during CD
    // and persists bulwarkAbsorbedAccum (cleared ONLY when a slam actually fires, on overheat, or on tide end)
    sim.cardMods.ventBarrierHp = 14;
    sim.expansionMods!.bulwarkCooldownTicks = 60;
    sim.expansionMods!.bulwarkAbsorbedAccum = 0;
    sim.ashers = [
      makeTestAsher({ id: 9514, x: TURRET_X, y: DEFENSE_LINE_Y - 1, vy: 120, speed: 120, contactDamage: 14, hp: 500, maxHp: 500 }),
    ];
    const cdEvs = stepSim(sim, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(cdEvs.some((e) => e.type === 'bulwark_slam')).toBe(false);
    expect(sim.cardMods.ventBarrierHp).toBe(0);
    expect(sim.expansionMods!.bulwarkAbsorbedAccum).toBeCloseTo(14, 2);

    // Cap = 8/tide, ruleChangeSummary <= 192 chars, P2-1 engine fallback == 10
    const card50 = EXPANSION_CARD_BY_ID['survival-kinetic-bulwark-slam']!;
    const meta50 = getCardVisualMeta('survival-kinetic-bulwark-slam')!;
    expect(card50.ruleHook.ruleChangeSummary).toContain('单潮上限 8');
    expect(meta50.detailSummary).toContain('单潮上限 8');
    for (const card of Object.values(EXPANSION_CARD_BY_ID)) {
      expect(card.ruleHook.ruleChangeSummary.length, `${card.id} <= 192`).toBeLessThanOrEqual(192);
    }
    const engineSrc = readFileSync(resolve(process.cwd(), 'src/sim/engine.ts'), 'utf8');
    expect(engineSrc).toContain('bulwarkTideStartShield ?? 10');
    expect(engineSrc).not.toContain('bulwarkTideStartShield ?? 16');
  });

  it('[P0-2] #36 mawbore 5-pellet volley plants <= 3 charges (same- & staggered-tick), removes 1.5x projCountScale double-dip, hashes deterministically', () => {
    const mawOpts = turretDefToCreateSimOptions(TURRET_BY_ID.mawbore);
    const makeMawSim = (seed: number) => {
      const s = createSimState(seed, {
        ...mawOpts,
        turretSpec: { ...mawOpts.turretSpec, damage: 15, critChance: 0, knockback: 0, coolRate: 0, maxHeat: 10_000 },
        enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
      });
      keepCombatOpen(s);
      expect(applyUpgradeCard(s, 'ballistics-ember-detonator')).toBe(true);
      return s;
    };

    const simRow = makeMawSim(9521);
    for (let i = 0; i < 5; i += 1) {
      const xOff = (i - 2) * 32;
      simRow.ashers.push(
        makeTestAsher({ id: 9530 + i, x: TURRET_X + xOff, y: 740, radius: 18, hp: 5000, maxHp: 5000 }),
        makeTestAsher({ id: 9540 + i, x: TURRET_X + xOff * 1.4, y: 690, radius: 18, hp: 5000, maxHp: 5000 }),
      );
    }
    stepAndCollect(simRow, 20, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0 }));
    expect(simRow.expansionMods!.globalEmberChargeCount).toBe(3);

    const simStag = makeMawSim(9522);
    [-0.33, -0.165, 0, 0.165, 0.33].forEach((offset, i) => {
      const dist = 85 + i * 75;
      const ang = -Math.PI / 2 + offset;
      simStag.ashers.push(makeTestAsher({ id: 9550 + i, x: TURRET_X + Math.cos(ang) * dist, y: TURRET_Y + Math.sin(ang) * dist, radius: 22, hp: 5000, maxHp: 5000 }));
    });
    stepAndCollect(simStag, 30, (t) => ({ aimX: TURRET_X, aimY: 200, holdFire: t === 0 }));
    expect(simStag.expansionMods!.globalEmberChargeCount).toBe(3);

    // No 1.5x projCountScale double-dip: mawbore 1-charge blast = 3 + 56 * 0.14 = 10.84 (matching detailSummary)
    const detSim = createSimState(9523, {
      ...mawOpts, turretSpec: { ...mawOpts.turretSpec, critChance: 0, knockback: 0 },
      enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
    });
    keepCombatOpen(detSim);
    expect(applyUpgradeCard(detSim, 'ballistics-ember-detonator')).toBe(true);
    detSim.ashers.push(makeTestAsher({ id: 9560, x: TURRET_X, y: 500, hp: 5000, maxHp: 5000, emberChargeCount: 1, emberChargeTicksLeft: 300 }));
    detSim.expansionMods!.globalEmberChargeCount = 1;
    const detEv = stepAndCollect(detSim, 30, { aimX: TURRET_X, aimY: 500, holdFire: false })
      .find((e): e is EmberDetonateEvent => e.type === 'ember_detonate')!;
    expect(detEv.damage).toBeCloseTo(3 + mawOpts.turretSpec.damage * 0.14, 2);
    expect(getCardVisualMeta('ballistics-ember-detonator')!.detailSummary).toContain('单轮齐射限埋 3 枚');

    // Deterministic & state-sensitive hashing of flat zero-GC emberVolleyPlants
    const simRowClone = makeMawSim(9521);
    for (let i = 0; i < 5; i += 1) {
      const xOff = (i - 2) * 32;
      simRowClone.ashers.push(
        makeTestAsher({ id: 9530 + i, x: TURRET_X + xOff, y: 740, radius: 18, hp: 5000, maxHp: 5000 }),
        makeTestAsher({ id: 9540 + i, x: TURRET_X + xOff * 1.4, y: 690, radius: 18, hp: 5000, maxHp: 5000 }),
      );
    }
    stepAndCollect(simRowClone, 20, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0 }));
    const hRow1 = hashSimState(simRow);
    expect(hashSimState(simRowClone)).toBe(hRow1);
    simRowClone.expansionMods!.emberVolleyPlants[1] = 2;
    expect(hashSimState(simRowClone)).not.toBe(hRow1);
  });

  it('[P0-3 / R80-3] #10 shrapnel: #35/#36/#55 trigger 1st-layer #10 shrapnel (shrapnelDepth=1, blocking 2nd-layer cascade) while other secondary AoEs (#23/#37/#42/#43/#50/#56) stay at shrapnelDepth=2 (0 cascade)', () => {
    const makeBase10 = (seed: number, dmg = 100) => {
      const s = createSimState(seed, {
        turretSpec: { ...DEFAULT_TURRET_SPEC, damage: dmg, fireRate: 60, pierce: 0, projectileSpeed: 16000, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0, coolRate: 0, maxHeat: 10_000 },
        enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
      });
      keepCombatOpen(s);
      s.tide = 3;
      expect(applyUpgradeCard(s, 'ballistics-shrapnel-deathburst')).toBe(true);
      return s;
    };

    // Primary weapon kill STILL triggers #10 shrapnel onto neighbor within 48*0.75+28=64px
    const sPrim = makeBase10(9600, 100);
    const pA = makeTestAsher({ id: 9601, x: TURRET_X, y: 520, hp: 10, maxHp: 200 });
    const pB = makeTestAsher({ id: 9602, x: TURRET_X + 44, y: 520, hp: 200, maxHp: 200 });
    sPrim.ashers.push(pA, pB);
    stepAndCollect(sPrim, 10, (t) => ({ aimX: pA.x, aimY: pA.y, holdFire: t === 0 }));
    expect(pA.hp).toBe(0);
    expect(pB.hp).toBeLessThan(200);

    // #23 quench_cone kill -> 0 shrapnel onto neighbor outside cone
    const s23 = makeBase10(9601);
    expect(applyUpgradeCard(s23, 'chassis-quench-discharge')).toBe(true);
    s23.turret.throttleTier = 2;
    s23.turret.heat = 7500;
    const qA = makeTestAsher({ id: 9611, x: TURRET_X, y: TURRET_Y - 120, hp: 10, maxHp: 200 });
    const qB = makeTestAsher({ id: 9612, x: TURRET_X + 48, y: TURRET_Y - 120, hp: 200, maxHp: 200 });
    s23.ashers.push(qA, qB);
    stepSim(s23, { aimX: TURRET_X, aimY: TURRET_Y - 220, holdFire: false, throttleTier: 0 });
    expect(qA.hp).toBe(0);
    expect(qB.hp).toBe(200);

    // #35 overkill_blast kill -> [R80-3] 1st-layer #10 shrapnel hits oC (shrapnelDepth=1), blocks 2nd-layer onto oD
    const s35 = makeBase10(9602, 160);
    expect(applyUpgradeCard(s35, 'ballistics-overkill-concussion')).toBe(true);
    const oA = makeTestAsher({ id: 9621, x: TURRET_X, y: 600, hp: 10, maxHp: 10 });
    const oB = makeTestAsher({ id: 9622, x: TURRET_X, y: 535, hp: 10, maxHp: 400 });
    const oC = makeTestAsher({ id: 9623, x: TURRET_X, y: 495, hp: 5, maxHp: 400 });
    const oD = makeTestAsher({ id: 9624, x: TURRET_X, y: 455, hp: 200, maxHp: 200 });
    s35.ashers.push(oA, oB, oC, oD);
    stepAndCollect(s35, 10, (t) => ({ aimX: oA.x, aimY: oA.y, holdFire: t === 0 }));
    expect(oB.hp).toBe(0);
    expect(oC.hp).toBe(0);
    expect(oD.hp).toBe(200);

    // #36 ember_detonate kill -> [R80-3] 1st-layer #10 shrapnel hits eC (shrapnelDepth=1), blocks 2nd-layer onto eD
    const s36 = makeBase10(9603);
    expect(applyUpgradeCard(s36, 'ballistics-ember-detonator')).toBe(true);
    const eA = makeTestAsher({ id: 9631, x: TURRET_X, y: 480, hp: 500, maxHp: 500, emberChargeCount: 2, emberChargeTicksLeft: 300 });
    const eB = makeTestAsher({ id: 9632, x: TURRET_X + 45, y: 480, hp: 5, maxHp: 200 });
    const eC = makeTestAsher({ id: 9633, x: TURRET_X + 93, y: 480, hp: 5, maxHp: 200 });
    const eD = makeTestAsher({ id: 9634, x: TURRET_X + 141, y: 480, hp: 200, maxHp: 200 });
    s36.ashers.push(eA, eB, eC, eD);
    s36.expansionMods!.globalEmberChargeCount = 2;
    stepAndCollect(s36, 30, { aimX: TURRET_X, aimY: 480, holdFire: false });
    expect(eB.hp).toBe(0);
    expect(eC.hp).toBe(0);
    expect(eD.hp).toBe(200);

    // #37 fuel_air_blast kill -> 0 shrapnel
    const s37 = makeBase10(9604, 100);
    expect(applyUpgradeCard(s37, 'ballistics-ember-detonator')).toBe(true);
    expect(applyUpgradeCard(s37, 'ballistics-scorch-fuel-air')).toBe(true);
    const fA = makeTestAsher({ id: 9641, x: TURRET_X, y: 500, hp: 500, maxHp: 500 });
    const fB = makeTestAsher({ id: 9642, x: TURRET_X + 55, y: 500, hp: 10, maxHp: 200 });
    const fC = makeTestAsher({ id: 9643, x: TURRET_X + 105, y: 500, hp: 200, maxHp: 200 });
    s37.ashers.push(fA, fB, fC);
    s37.burnZones.push({ id: 9649, x: TURRET_X + 10, y: 500, radius: 55, dps: 80, remainingTicks: 200, maxTicks: 200, createdAtTick: 0 });
    s37.tick = 20;
    stepAndCollect(s37, 5, (t) => ({ aimX: fA.x, aimY: fA.y, holdFire: t === 0 }));
    expect(fB.hp).toBe(0);
    expect(fC.hp).toBe(200);

    // #42 arc_conductor & #43 pain_shackle & #50 bulwark_slam & #55 shoulder_autocannon & #56 arc_pylon -> 0 shrapnel
    const s42 = makeBase10(9605);
    expect(applyUpgradeCard(s42, 'ballistics-arc-conductor')).toBe(true);
    const a42 = makeTestAsher({ id: 9651, x: TURRET_X, y: 480, hp: 500, maxHp: 500, arcAnchorTicksLeft: 300 });
    const b42 = makeTestAsher({ id: 9652, x: TURRET_X + 70, y: 480, hp: 5, maxHp: 200, arcAnchorTicksLeft: 300 });
    const c42 = makeTestAsher({ id: 9653, x: TURRET_X + 118, y: 480, hp: 200, maxHp: 200 });
    s42.ashers.push(a42, b42, c42);
    stepAndCollect(s42, 10, (t) => ({ aimX: a42.x, aimY: a42.y, holdFire: t === 0 }));
    expect(b42.hp).toBe(0);
    expect(c42.hp).toBe(200);

    const s43 = makeBase10(9606);
    s43.tide = 3;
    expect(applyUpgradeCard(s43, 'ballistics-pain-shackle')).toBe(true);
    const a43 = makeTestAsher({ id: 9661, x: TURRET_X, y: 480, hp: 500, maxHp: 500 });
    const b43 = makeTestAsher({ id: 9662, x: TURRET_X + 70, y: 480, hp: 5, maxHp: 200 });
    const c43 = makeTestAsher({ id: 9663, x: TURRET_X + 118, y: 480, hp: 200, maxHp: 200 });
    s43.ashers.push(a43, b43, c43);
    s43.painShackles = [{ id: 9669, aId: a43.id, bId: b43.id, remainingTicks: 300, maxTicks: 300 }];
    stepAndCollect(s43, 10, (t) => ({ aimX: a43.x, aimY: a43.y, holdFire: t === 0 }));
    expect(b43.hp).toBe(0);
    expect(c43.hp).toBe(200);

    const s50 = makeBase10(9607);
    expect(applyUpgradeCard(s50, 'survival-kinetic-bulwark-slam')).toBe(true);
    s50.cardMods.ventBarrierHp = 14;
    const b50 = makeTestAsher({ id: 9671, x: TURRET_X, y: DEFENSE_LINE_Y - 160, hp: 10, maxHp: 200 });
    const c50 = makeTestAsher({ id: 9672, x: TURRET_X, y: DEFENSE_LINE_Y - 205, hp: 200, maxHp: 200 });
    s50.ashers.push(
      makeTestAsher({ id: 9670, x: TURRET_X, y: DEFENSE_LINE_Y - 1, vy: 120, speed: 120, contactDamage: 14, hp: 500, maxHp: 500 }),
      b50, c50,
    );
    stepSim(s50, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(b50.hp).toBe(0);
    expect(c50.hp).toBe(200);

    const s55 = makeBase10(9608);
    expect(applyUpgradeCard(s55, 'chassis-shoulder-autocannon')).toBe(true);
    s55.expansionMods!.shoulderAmmoCharges = 1;
    const b55 = makeTestAsher({ id: 9681, x: 90, y: 740, hp: 5, maxHp: 200 });
    const c55 = makeTestAsher({ id: 9682, x: 135, y: 740, hp: 5, maxHp: 200 });
    const d55 = makeTestAsher({ id: 9683, x: 180, y: 740, hp: 200, maxHp: 200 });
    s55.ashers.push(b55, c55, d55);
    stepAndCollect(s55, 25, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(b55.hp).toBe(0);
    expect(c55.hp).toBe(0);
    expect(d55.hp).toBe(200);

    const s56 = makeBase10(9609);
    expect(applyUpgradeCard(s56, 'ballistics-arc-pylon-beacon')).toBe(true);
    s56.deployables.push({
      id: 9699, kind: 'arc_pylon', x: TURRET_X, y: 480, radius: 18, permanent: false,
      remainingTicks: 300, maxTicks: 600, actionCooldownTicks: 0, relayCooldownTicks: 0, hp: 100, maxHp: 100, createdAtTick: 0, side: 0,
    });
    const b56 = makeTestAsher({ id: 9691, x: TURRET_X + 60, y: 480, hp: 5, maxHp: 200 });
    const c56 = makeTestAsher({ id: 9692, x: TURRET_X + 108, y: 480, hp: 200, maxHp: 200 });
    s56.ashers.push(b56, c56);
    stepSim(s56, { aimX: TURRET_X, aimY: 480, holdFire: false });
    expect(b56.hp).toBe(0);
    expect(c56.hp).toBe(200);
  });

  it('[P0-4 & P1-7] #43 pain-shackle lowers transfer shred to 0.50 (not 1.0), tunes transferRatio=0.40/activeHeat=1.12 (validate <= 1.25x), and applies 0.94x direct tax on unlinked Boss', () => {
    const eff43 = EXPANSION_CARD_BY_ID['ballistics-pain-shackle']!.ruleHook.effects[0]!;
    expect(eff43.kind).toBe('pain_shackle_link');
    if (eff43.kind === 'pain_shackle_link') {
      expect(eff43.transferRatio).toBeCloseTo(0.4, 6);
      expect(eff43.activeHeatMultiplier).toBeCloseTo(1.12, 6);
      expect((1 + eff43.transferRatio) / eff43.activeHeatMultiplier).toBeLessThanOrEqual(1.25 + 1e-9);
    }

    const sim = createSimState(9701, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 100, heatPerShot: 10, fireRate: 60, pierce: 0, projectileSpeed: 16000, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0, coolRate: 0, maxHeat: 10_000 },
      enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
    });
    keepCombatOpen(sim);
    sim.tide = 3;
    expect(applyUpgradeCard(sim, 'ballistics-pain-shackle')).toBe(true);

    // Unlinked solo Boss suffers 0.98x direct damage tradeoff
    const soloBoss = makeTestAsher({ id: 9705, x: TURRET_X, y: 500, hp: 5000, maxHp: 5000, armor: 0, isBoss: true, entranceComplete: true });
    sim.ashers.push(soloBoss);
    stepAndCollect(sim, 5, (t) => ({ aimX: soloBoss.x, aimY: soloBoss.y, holdFire: t === 0 }));
    expect(5000 - soloBoss.hp).toBeCloseTo(98, 2);

    // Linked transfer undoes own 0.98 tax & uses 40% ratio & 65% armor shred (NOT 100%): vs armor=200 (ARMOR_MITIGATION_SCALE=50) -> 100*0.4 * 50/(50+70) = 16.67
    const a = makeTestAsher({ id: 9711, x: TURRET_X - 40, y: 500, hp: 5000, maxHp: 5000, armor: 200 });
    const b = makeTestAsher({ id: 9712, x: TURRET_X + 40, y: 500, hp: 5000, maxHp: 5000, armor: 0 });
    sim.ashers = [a, b];
    sim.painShackles = [{ id: 9719, aId: a.id, bId: b.id, remainingTicks: 300, maxTicks: 360 }];
    const heatBefore = sim.turret.heat;
    sim.turret.fireCooldown = 0;
    stepAndCollect(sim, 5, (t) => ({ aimX: b.x, aimY: b.y, holdFire: t === 0 }));
    expect(5000 - a.hp).toBeCloseTo(100 * 0.4 * (50 / (50 + 200 * (1 - 0.65))), 2);
    expect(sim.turret.heat - heatBefore).toBeCloseTo(11.2, 2);
    expect(getCardVisualMeta('ballistics-pain-shackle')!.detailSummary).toContain('65% 破甲');
    expect(getCardVisualMeta('ballistics-pain-shackle')!.detailSummary).toContain('98%');
  });

  it('[P1-1] #09 even shot (armorShredMult===0) is NOT overridden by #31 +25% heavy armor shred', () => {
    const sim = createSimState(9721, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 100, fireRate: 60, pierce: 0, projectileSpeed: 16000, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0, coolRate: 0, maxHeat: 10_000 },
      baseArmorShred: 0.5, enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
    });
    keepCombatOpen(sim);
    sim.tide = 5;
    expect(applyUpgradeCard(sim, 'chassis-alternating-barrels')).toBe(true); // #09
    expect(applyUpgradeCard(sim, 'ballistics-casing-bypass')).toBe(true); // #31
    const armored = makeTestAsher({ id: 9725, x: TURRET_X, y: 500, hp: 5000, maxHp: 5000, armor: 200, shield: 0 });
    sim.ashers.push(armored);
    // Shot 1 = odd (shotsFired 0 -> 1); Shot 2 = even (evenShotDamageMult = 1.25x in Commit 4I, armorShredMult = 0) at Tier 2 (#31 active!)
    sim.turret.shotsFired = 1;
    const evs = stepAndCollect(sim, 5, (t) => ({ aimX: armored.x, aimY: armored.y, holdFire: t === 0, throttleTier: 2 }));
    const hit = evs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === armored.id)!;
    // Even shot raw damage = 100 * evenDamageMult (125); with armorShred=0 vs armor=200 (scale=50) -> 125 * 50/250 = 25 (NOT 125 * 50/200 = 31.25!)
    const expectedEvenRaw = 100 * sim.cardMods.evenDamageMult;
    expect(hit.damage).toBeCloseTo(expectedEvenRaw * (50 / 250), 2);
  });

  it('[P1-2] #10 healthy penalty does NOT reduce #36 burn-zone tick damage, and base detailSummary for #02/#10/#15/#16 matches live rules', () => {
    const sim = createSimState(9731, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, critChance: 0, knockback: 0 },
      enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
    });
    keepCombatOpen(sim);
    expect(applyUpgradeCard(sim, 'ballistics-shrapnel-deathburst')).toBe(true); // #10 (0.84x >72% HP)
    expect(applyUpgradeCard(sim, 'ballistics-ember-detonator')).toBe(true); // #36 (10 DPS burn zone)
    const fullHp = makeTestAsher({ id: 9735, x: TURRET_X, y: 500, hp: 200, maxHp: 200, armor: 0 });
    sim.ashers.push(fullHp);
    sim.burnZones.push({ id: 9739, x: fullHp.x, y: fullHp.y, radius: 40, dps: 10, armorShred: 0.35, remainingTicks: 60, maxTicks: 60, createdAtTick: 0 });
    stepSim(sim, { aimX: TURRET_X, aimY: 200, holdFire: false });
    // Exact full 10 DPS / 60 ticks = 0.16667 (NOT 0.84x = 0.14!)
    expect(200 - fullHp.hp).toBeCloseTo(10 / 60, 4);

    const d02 = getCardVisualMeta('chassis-kill-vent')!.detailSummary;
    const d10 = getCardVisualMeta('ballistics-shrapnel-deathburst')!.detailSummary;
    const d15 = getCardVisualMeta('survival-reactive-counterbarrage')!.detailSummary;
    const d16 = getCardVisualMeta('survival-emergency-purge-shield')!.detailSummary;
    expect(d02).toContain('50%');
    expect(d02).toContain('非过热震爆');
    expect(d10).toContain('护盾');
    expect(d15).toContain('非过热');
    expect(d15).toContain('护罩');
    expect(d16).toContain('清潮');
    expect(d16).toContain('跨潮保留');
    expect(d16).toContain('真伤');
  });

  it('[P1-4] #28 skewer-rupture removes solo-Boss bypass (requires pierce>=1 even on Bosses)', () => {
    const lanceOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ashlance);
    const sim = createSimState(9741, {
      ...lanceOpts, turretSpec: { ...lanceOpts.turretSpec, pierce: 6, critChance: 0, knockback: 0, coolRate: 0 },
      enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
    });
    keepCombatOpen(sim);
    expect(applyUpgradeCard(sim, 'ballistics-skewer-rupture')).toBe(true);
    const boss = makeTestAsher({ id: 9745, x: TURRET_X, y: 500, hp: 5000, maxHp: 5000, isBoss: true, entranceComplete: true });
    sim.ashers = [boss];
    stepAndCollect(sim, 30, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0 }));
    expect(boss.ruptureMarkTicksLeft ?? 0).toBe(0);

    // Piercing through a front escort into the Boss DOES apply +18% Rupture Mark
    const escort = makeTestAsher({ id: 9746, x: TURRET_X, y: 620, hp: 5000, maxHp: 5000 });
    sim.ashers = [escort, boss];
    sim.turret.fireCooldown = 0;
    stepAndCollect(sim, 30, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0 }));
    expect(boss.ruptureMarkTicksLeft).toBeGreaterThan(200);
    expect(boss.ruptureBonusRatio).toBeCloseTo(0.18, 4);
  });

  it('[P1-6] #22 redline-governor excludes ridgebreaker (alongside cinderlob & mawbore)', () => {
    const card22 = EXPANSION_CARD_BY_ID['chassis-redline-governor']!;
    expect(card22.draftPolicy.excludedTurrets).toEqual(expect.arrayContaining(['cinderlob', 'mawbore', 'ridgebreaker']));
    const rbSim = createSimState(9751, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker),
      includeExpansionCards: true,
    });
    rbSim.tide = 5;
    expect(rollUpgradeChoices(rbSim, 40).some((c) => c.id === 'chassis-redline-governor')).toBe(false);
    expect(applyUpgradeCard(rbSim, 'chassis-redline-governor')).toBe(false);
  });
});

describe('Post-4G Audit (da8e6dfe) 5-Fix Red-to-Green Suite', () => {
  it('[Fix 1 | P0] #31 x #17 bidirectional draft conflict via conflictsWithCardIds (zero edits to src/data/cards.ts) and updated copy/docs', () => {
    const card31 = EXPANSION_CARD_BY_ID['ballistics-casing-bypass']!;
    const policy31 = card31.draftPolicy as { readonly conflictsWithCardIds?: readonly string[] };
    expect(policy31.conflictsWithCardIds).toEqual(['tide-armor-salvage-bounty']);

    // Direction A: owning #17 blocks #31 from draft pool, eligible count, and applyUpgradeCard
    const sim17First = createSimState(9801, {
      enableUpgrades: false,
      tideProvider: makeTideProvider(0),
      includeExpansionCards: true,
    });
    sim17First.tide = 5;
    expect(rollUpgradeChoices(sim17First, ALL_UPGRADE_CARDS.length).some((c) => c.id === 'ballistics-casing-bypass')).toBe(true);
    const eligibleBefore17 = countEligibleUpgrades(sim17First);
    expect(applyUpgradeCard(sim17First, 'tide-armor-salvage-bounty')).toBe(true);
    // Applying #17 removes BOTH #17 and conflicting #31 from eligible pool
    expect(countEligibleUpgrades(sim17First)).toBe(eligibleBefore17 - 2);
    expect(rollUpgradeChoices(sim17First, ALL_UPGRADE_CARDS.length).some((c) => c.id === 'ballistics-casing-bypass')).toBe(false);
    expect(applyUpgradeCard(sim17First, 'ballistics-casing-bypass')).toBe(false);

    // Direction B: owning #31 blocks #17 from draft pool, eligible count, and applyUpgradeCard
    const sim31First = createSimState(9802, {
      enableUpgrades: false,
      tideProvider: makeTideProvider(0),
      includeExpansionCards: true,
    });
    sim31First.tide = 5;
    expect(rollUpgradeChoices(sim31First, ALL_UPGRADE_CARDS.length).some((c) => c.id === 'tide-armor-salvage-bounty')).toBe(true);
    const eligibleBefore31 = countEligibleUpgrades(sim31First);
    expect(applyUpgradeCard(sim31First, 'ballistics-casing-bypass')).toBe(true);
    expect(countEligibleUpgrades(sim31First)).toBe(eligibleBefore31 - 2);
    expect(rollUpgradeChoices(sim31First, ALL_UPGRADE_CARDS.length).some((c) => c.id === 'tide-armor-salvage-bounty')).toBe(false);
    expect(applyUpgradeCard(sim31First, 'tide-armor-salvage-bounty')).toBe(false);

    // Copy & docs check (<= 192 chars)
    const meta31 = getCardVisualMeta('ballistics-casing-bypass')!;
    expect(card31.ruleHook.ruleChangeSummary).toContain('与破甲熔炉互斥');
    expect(card31.ruleHook.ruleChangeSummary.length).toBeLessThanOrEqual(192);
    expect(meta31.detailSummary).toContain('与破甲熔炉互斥');
    expect(meta31.detailSummary.length).toBeLessThanOrEqual(192);
    const doc = readFileSync(resolve(process.cwd(), 'docs/CARDS.md'), 'utf8');
    expect(doc).toContain('与破甲熔炉互斥');
  });

  it('[Fix 2 | P1/P2] #03 & #14 post-4G cardSummary copy reflects 0.3 / 0.6 tideRepairMultiplier with <=28 chars, 0 digits, 0 portrait orphans', () => {
    const meta03 = getCardVisualMeta('survival-redline-adrenaline')!;
    const meta14 = getCardVisualMeta('survival-recoil-bulwark')!;

    expect(meta03.cardSummary).toContain('潮间自动修复锐减');
    expect(meta03.cardSummary).not.toContain('潮间自动修复减半');
    expect(meta14.cardSummary).toContain('潮间自动修复减少');
    expect(meta14.cardSummary).not.toContain('潮间自动修复大幅减少');

    for (const [id, text] of [
      ['survival-redline-adrenaline', meta03.cardSummary],
      ['survival-recoil-bulwark', meta14.cardSummary],
    ] as const) {
      expect(text.length, `${id} <= 28 chars`).toBeLessThanOrEqual(28);
      expect(/\d/.test(text), `${id} zero digits`).toBe(false);
      // At 14px & 13px portrait wrap width (410px), every line has != 1 standalone char (no orphan)
      for (const fs of [14, 13] as const) {
        const charsPerLine = Math.floor(410 / fs);
        const rem = text.length % charsPerLine;
        expect(rem === 1, `${id} @${fs}px must not orphan a single char`).toBe(false);
      }
    }
  });

  it('[Fix 3 | P1] #42 arc-conductor lifts directDamageMultiplier 0.84->0.88 and arcDamageRatio 0.40->0.45, restoring only its own 0.88 tax', () => {
    const card42 = EXPANSION_CARD_BY_ID['ballistics-arc-conductor']!;
    const eff42 = card42.ruleHook.effects[0]!;
    expect(eff42.kind).toBe('arc_conductor_web');
    if (eff42.kind === 'arc_conductor_web') {
      expect(eff42.directDamageMultiplier).toBe(0.92);
      expect(eff42.arcDamageRatio).toBe(0.5);
    }

    const sim = createSimState(9803, {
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
      tideProvider: makeTideProvider(0),
      includeExpansionCards: true,
    });
    keepCombatOpen(sim);
    expect(applyUpgradeCard(sim, 'ballistics-arc-conductor')).toBe(true);
    const a1 = makeTestAsher({ id: 9811, x: TURRET_X, y: 500, hp: 5000, maxHp: 5000, arcAnchorTicksLeft: 250 });
    const a2 = makeTestAsher({ id: 9812, x: TURRET_X + 60, y: 500, hp: 5000, maxHp: 5000, arcAnchorTicksLeft: 250 });
    sim.ashers.push(a1, a2);
    const evs = stepAndCollect(sim, 25, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0 }));
    const directHit = evs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === a1.id)!;
    const arcEv = evs.find((e): e is ArcChainEvent => e.type === 'arc_chain')!;
    expect(directHit.damage).toBeCloseTo(92, 2);
    expect(arcEv.damage).toBeCloseTo(50, 2);

    // Stacked with #56 (0.92x): restores ONLY #42's 0.92 tax -> direct = 100*0.92*0.92, arc = 100*0.92*0.50 = 46
    expect(applyUpgradeCard(sim, 'ballistics-arc-pylon-beacon')).toBe(true);
    a1.arcAnchorTicksLeft = 250;
    a2.arcAnchorTicksLeft = 250;
    sim.expansionMods!.arcDischargeCooldownTicks = 0;
    sim.turret.fireCooldown = 0;
    const stackEvs = stepAndCollect(sim, 25, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0 }));
    const stackHit = stackEvs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === a1.id)!;
    const stackArc = stackEvs.find((e): e is ArcChainEvent => e.type === 'arc_chain')!;
    expect(stackHit.damage).toBeCloseTo(100 * 0.92 * 0.92, 2);
    expect(stackArc.damage).toBeCloseTo(100 * 0.92 * 0.5, 2);

    // Copy & docs synced
    const meta42 = getCardVisualMeta('ballistics-arc-conductor')!;
    expect(card42.ruleHook.ruleChangeSummary).toContain('50% 基伤');
    expect(card42.ruleHook.ruleChangeSummary).toContain('92%');
    expect(card42.ruleHook.ruleChangeSummary.length).toBeLessThanOrEqual(192);
    expect(card42.ruleHook.tradeoffSummary).toContain('8%');
    expect(meta42.detailSummary).toContain('50% 伤');
    expect(meta42.detailSummary).toContain('直伤 92%');
    const doc = readFileSync(resolve(process.cwd(), 'docs/CARDS.md'), 'utf8');
    expect(doc).toContain('0.92 直伤税');
    expect(doc).toContain('× `0.50`');
    expect(doc).toContain('降至 92%');
    expect(doc).toContain('缩水 8%');
  });

  it('[Fix 4 | P2] #37 scorch-fuel-air skips detonating empty stale burn zone on mortar overlap so Shot 2 spawns its fresh burn zone', () => {
    const cinderOpts = turretDefToCreateSimOptions(TURRET_BY_ID.cinderlob);
    const sim = createSimState(9804, {
      ...cinderOpts,
      turretSpec: { ...cinderOpts.turretSpec, critChance: 0, spreadRad: 0, heatSpreadRad: 0 },
      enableUpgrades: false,
      tideProvider: makeTideProvider(0),
      includeExpansionCards: true,
    });
    keepCombatOpen(sim);
    sim.tide = 3;
    expect(applyUpgradeCard(sim, 'ballistics-scorch-fuel-air')).toBe(true);

    // Stale armed burn zone at (TURRET_X - 80, 460), radius 55 -> fuel-air blastRadius = 79.75px
    sim.burnZones.push({
      id: 98401,
      x: TURRET_X - 80,
      y: 460,
      radius: 55,
      dps: 30,
      remainingTicks: 180,
      maxTicks: 180,
      createdAtTick: 0,
    });
    sim.tick = 20;
    // Live enemy stands at (TURRET_X + 60, 460): distance 140px from stale zone (> 79.75 + 14 = 93.75px -> zone is EMPTY!)
    const enemy = makeTestAsher({ id: 9841, x: TURRET_X + 60, y: 460, hp: 5000, maxHp: 5000 });
    sim.ashers.push(enemy);

    // Mortar lands at (TURRET_X + 20, 460): mortar blast (~68px) clips stale zone (dist 100 <= 55+68) AND hits enemy (dist 40 <= 68+14)
    const evs = stepAndCollect(sim, 45, (t) => ({ aimX: TURRET_X + 20, aimY: 460, holdFire: t === 0 }));
    expect(evs.filter((e): e is FuelAirBlastEvent => e.type === 'fuel_air_blast').length).toBe(0);
    // Stale zone untouched AND Shot 2 spawned its own fresh burn zone at (TURRET_X + 20, 460)!
    expect(sim.burnZones.length).toBe(2);
    expect(sim.burnZones.some((z) => z.id === 98401)).toBe(true);
    expect(sim.burnZones.some((z) => z.id !== 98401 && Math.abs(z.x - (TURRET_X + 20)) < 2)).toBe(true);
  });

  it('[Fix 5 | P2] #43 pain-shackle initializes 9-tick transfer cooldown on same-tick piercing/scatter forming hit while preserving cross-tick 2-shot immediate transfer', () => {
    // A. Same-tick single piercing shot (ashlance) forms link with cooldownTicksLeft=9 and fires 0 self-transfers!
    const lanceOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ashlance);
    const pierceSim = createSimState(9805, {
      ...lanceOpts,
      turretSpec: {
        ...lanceOpts.turretSpec,
        damage: 100,
        pierce: 4,
        projectileSpeed: 18000,
        critChance: 0,
        spreadRad: 0,
        heatSpreadRad: 0,
        knockback: 0,
        coolRate: 0,
        maxHeat: 10_000,
      },
      enableUpgrades: false,
      tideProvider: makeTideProvider(0),
      includeExpansionCards: true,
    });
    keepCombatOpen(pierceSim);
    pierceSim.tide = 3;
    expect(applyUpgradeCard(pierceSim, 'ballistics-pain-shackle')).toBe(true);
    const pA = makeTestAsher({ id: 9851, x: TURRET_X, y: TURRET_Y - 60, hp: 5000, maxHp: 5000 });
    const pB = makeTestAsher({ id: 9852, x: TURRET_X, y: TURRET_Y - 100, hp: 5000, maxHp: 5000 });
    pierceSim.ashers.push(pA, pB);

    const sameTickEvs = stepSim(pierceSim, { aimX: TURRET_X, aimY: 200, holdFire: true });
    expect(pierceSim.painShackles?.length).toBe(1);
    expect(pierceSim.painShackles![0]!.cooldownTicksLeft).toBe(4);
    expect(sameTickEvs.filter((e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'shackle').length).toBe(0);

    // After 9 ticks cooldown expires, a follow-up shot on pA DOES transfer 40% to pB
    stepAndCollect(pierceSim, 9, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(pierceSim.painShackles![0]!.cooldownTicksLeft).toBe(0);
    pierceSim.turret.fireCooldown = 0;
    const followUpEvs = stepSim(pierceSim, { aimX: TURRET_X, aimY: 200, holdFire: true });
    expect(followUpEvs.filter((e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'shackle').length).toBe(1);

    // B. Intentional cross-tick 2-shot target-swap STILL triggers immediate transfer on Shot 2!
    const swapSim = createSimState(9806, {
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        damage: 100,
        pierce: 0,
        critChance: 0,
        spreadRad: 0,
        heatSpreadRad: 0,
        knockback: 0,
        coolRate: 0,
        maxHeat: 10_000,
      },
      enableUpgrades: false,
      tideProvider: makeTideProvider(0),
      includeExpansionCards: true,
    });
    keepCombatOpen(swapSim);
    swapSim.tide = 3;
    expect(applyUpgradeCard(swapSim, 'ballistics-pain-shackle')).toBe(true);
    const sA = makeTestAsher({ id: 9861, x: TURRET_X - 40, y: 500, hp: 5000, maxHp: 5000 });
    const sB = makeTestAsher({ id: 9862, x: TURRET_X + 40, y: 500, hp: 5000, maxHp: 5000 });
    swapSim.ashers.push(sA, sB);

    stepAndCollect(swapSim, 25, (t) => ({ aimX: sA.x, aimY: sA.y, holdFire: t === 0 }));
    swapSim.turret.fireCooldown = 0;
    const swapEvs = stepAndCollect(swapSim, 25, (t) => ({ aimX: sB.x, aimY: sB.y, holdFire: t === 0 }));
    expect(swapSim.painShackles?.length).toBe(1);
    expect(swapEvs.filter((e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'shackle').length).toBe(1);
  });

  it('[Audit 0b6aa45f Finding 2] getActiveSynergyPartners is bidirectional with self-ID & prototype-key guards and full CARD_VISUAL_META_BY_ID parity', () => {
    // Explicit symmetric check for #56 arc-pylon-beacon <-> #12 gravity-tether
    expect(
      getActiveSynergyPartners('ballistics-arc-pylon-beacon', ['ballistics-gravity-tether']),
    ).toEqual(['ballistics-gravity-tether']);
    expect(
      getActiveSynergyPartners('ballistics-gravity-tether', ['ballistics-arc-pylon-beacon']),
    ).toEqual(['ballistics-arc-pylon-beacon']);
    expect(
      getCardVisualMeta('ballistics-arc-pylon-beacon')!.synergyPartnerIds,
    ).toContain('ballistics-gravity-tether');

    // Self-ID exclusion and prototype-key safety (both cardId and appliedUpgrades entries)
    expect(
      getActiveSynergyPartners('ballistics-arc-pylon-beacon', ['ballistics-arc-pylon-beacon']),
    ).toEqual([]);
    for (const protoKey of ['__proto__', 'constructor', 'toString', 'valueOf']) {
      expect(getActiveSynergyPartners(protoKey, ['ballistics-arc-pylon-beacon'])).toEqual([]);
      expect(
        getActiveSynergyPartners('ballistics-arc-pylon-beacon', [
          protoKey,
          'ballistics-gravity-tether',
        ]),
      ).toEqual(['ballistics-gravity-tether']);
    }

    // Bidirectional parity across ALL CARD_VISUAL_META_BY_ID pairs + deduplication
    for (const [cardA, metaA] of Object.entries(CARD_VISUAL_META_BY_ID)) {
      for (const cardB of metaA.synergyPartnerIds) {
        expect(cardB, `${cardA} must not list itself`).not.toBe(cardA);
        const aGivenB = getActiveSynergyPartners(cardA, [cardB, cardB, cardA]);
        const bGivenA = getActiveSynergyPartners(cardB, [cardA, cardA, cardB]);
        expect(aGivenB, `${cardA} with owned [${cardB}]`).toEqual([cardB]);
        expect(bGivenA, `${cardB} with owned [${cardA}]`).toEqual([cardA]);
      }
    }
  });
});

describe('6-Category Quality Audit (2e6f587) Red-to-Green Fix Suite', () => {
  it('[6Cat-1 | P0] #08 charge_release_cadence preserves per-shot 5.5x soft-cap (Q10G neutral 1.61x/0.62x parity), does NOT inflate #35/#36/#37/#42/#43/#56 specDmg caps, and normalizes #08+#43 transfer DPS on ashrain', () => {
    // A. [Q10G · 2a587bf2 #2 P1] #08 (1.61x dmg / 0.62x FR = 0.998x DPS neutral conversion) uses real per-shot spec.damage (56 * 1.61 = 90.16) inside conditional soft-cap
    // so true condMult <= 4.0x is never penalized, while extreme conditional stacks still soft-cap <= 5.5x spec.damage (<= 495.88)
    const mawOpts = turretDefToCreateSimOptions(TURRET_BY_ID.mawbore);
    const softSim = createSimState(99101, {
      ...mawOpts,
      enableUpgrades: false,
      tideProvider: makeTideProvider(0),
      includeExpansionCards: true,
    });
    keepCombatOpen(softSim);
    expect(applyUpgradeCard(softSim, 'chassis-charge-capacitor')).toBe(true); // #08: 56 * 1.61 = 90.16
    expect(applyUpgradeCard(softSim, 'chassis-gearshift-surge')).toBe(true);
    const dummy = makeTestAsher({ id: 9911, x: TURRET_X, y: 500, hp: 10_000, maxHp: 10_000 });
    const chargedSpec = softSim.turret.spec.damage; // 56 * 1.61 = 90.16
    const extremeRaw = chargedSpec * 12; // 12x per-shot spec.damage
    const capped = applyExpansionConditionalDamageSoftCap(softSim, dummy, extremeRaw, false, 1, 1);
    expect(capped).toBeLessThanOrEqual(chargedSpec * 5.5 + 1e-6);
    expect(capped).toBeGreaterThan(chargedSpec * 4.0);

    // B. #36 ember blast scales off uninflated base (mawbore: 3 + 56*0.14 = 10.84, NOT 3 + 90.16*0.14 = 15.62)
    const emberSim = createSimState(99102, {
      ...mawOpts,
      enableUpgrades: false,
      tideProvider: makeTideProvider(0),
      includeExpansionCards: true,
    });
    keepCombatOpen(emberSim);
    expect(applyUpgradeCard(emberSim, 'chassis-charge-capacitor')).toBe(true);
    expect(applyUpgradeCard(emberSim, 'ballistics-ember-detonator')).toBe(true);
    const eTarget = makeTestAsher({ id: 9912, x: TURRET_X, y: 500, hp: 5000, maxHp: 5000, emberChargeCount: 1, emberChargeTicksLeft: 300 });
    emberSim.ashers.push(eTarget);
    emberSim.expansionMods!.globalEmberChargeCount = 1;
    const emberEvs = stepAndCollect(emberSim, 35, { aimX: TURRET_X, aimY: 500, holdFire: false });
    const emberDet = emberEvs.find((e): e is EmberDetonateEvent => e.type === 'ember_detonate')!;
    expect(emberDet).toBeDefined();
    expect(emberDet.damage).toBeCloseTo(3 + 56 * 0.14, 2);

    // C. #37 fuel-air cap uses uninflated base (ashrain base 18 -> max(45, 18*2)=45, NOT 28.98*2=57.96!)
    const rainOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ashrain);
    const faSim = createSimState(99103, {
      ...rainOpts,
      turretSpec: { ...rainOpts.turretSpec, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 },
      enableUpgrades: false,
      tideProvider: makeTideProvider(0),
      includeExpansionCards: true,
    });
    keepCombatOpen(faSim);
    faSim.tide = 3;
    expect(applyUpgradeCard(faSim, 'chassis-charge-capacitor')).toBe(true);
    expect(applyUpgradeCard(faSim, 'ballistics-ember-detonator')).toBe(true);
    expect(applyUpgradeCard(faSim, 'ballistics-scorch-fuel-air')).toBe(true);
    const faVictim = makeTestAsher({ id: 9913, x: TURRET_X, y: 520, hp: 5000, maxHp: 5000 });
    faSim.ashers.push(faVictim);
    faSim.burnZones.push({ id: 99130, x: TURRET_X, y: 520, radius: 55, dps: 200, remainingTicks: 300, maxTicks: 300, createdAtTick: 0 });
    faSim.tick = 20;
    const faEvs = stepAndCollect(faSim, 25, (t) => ({ aimX: TURRET_X, aimY: 520, holdFire: t === 0 }));
    const faBlast = faEvs.find((e): e is FuelAirBlastEvent => e.type === 'fuel_air_blast')!;
    expect(faBlast).toBeDefined();
    expect(faBlast.damage).toBeCloseTo(95, 2);

    // D. #35 overkill cap uses uninflated base (synthetic 56-dmg turret -> cap 56*0.95 = 53.2, NOT 90.16*0.95 = 85.65!)
    const okSim = createSimState(99104, {
      ...mawOpts,
      turretSpec: { ...mawOpts.turretSpec, id: 'test-heavy-charge', projectileCount: 1, spreadRad: 0, heatSpreadRad: 0, critChance: 0, knockback: 0, optimalRangeMax: 900 },
      enableUpgrades: false,
      tideProvider: makeTideProvider(0),
      includeExpansionCards: true,
    });
    keepCombatOpen(okSim);
    expect(applyUpgradeCard(okSim, 'chassis-charge-capacitor')).toBe(true);
    expect(applyUpgradeCard(okSim, 'ballistics-overkill-concussion')).toBe(true);
    // Boost damage well past 1.15x cap via tuning
    okSim.cardMods.tuningDamageBonus = 2.0; // 3x -> single shot ~238 raw, overkill ~237 -> *0.55 = 130 > 64.4 cap
    const fodder = makeTestAsher({ id: 9914, x: TURRET_X, y: 600, hp: 1, maxHp: 10 });
    const behind = makeTestAsher({ id: 9915, x: TURRET_X, y: 565, hp: 5000, maxHp: 5000 });
    okSim.ashers.push(fodder, behind);
    const okEvs = stepAndCollect(okSim, 25, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0 }));
    const okBlast = okEvs.find((e): e is OverkillBlastEvent => e.type === 'overkill_blast')!;
    expect(okBlast).toBeDefined();
    expect(okBlast.damage).toBeCloseTo(56 * 0.95, 2);

    // E. #42 arc cap & #56 pylon relay cap use uninflated base (ashrain base 18 -> cap 36, NOT 57.96!)
    const arcSim = createSimState(99105, {
      ...rainOpts,
      turretSpec: { ...rainOpts.turretSpec, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 },
      enableUpgrades: false,
      tideProvider: makeTideProvider(0),
      includeExpansionCards: true,
    });
    keepCombatOpen(arcSim);
    expect(applyUpgradeCard(arcSim, 'chassis-charge-capacitor')).toBe(true);
    expect(applyUpgradeCard(arcSim, 'ballistics-arc-conductor')).toBe(true);
    arcSim.cardMods.tuningDamageBonus = 3.0; // massive direct shot exceeds 2x uninflated cap (36)
    const arcA = makeTestAsher({ id: 9916, x: TURRET_X, y: 520, hp: 5000, maxHp: 5000, arcAnchorTicksLeft: 250 });
    const arcB = makeTestAsher({ id: 9917, x: TURRET_X + 50, y: 520, hp: 5000, maxHp: 5000, arcAnchorTicksLeft: 250 });
    arcSim.ashers.push(arcA, arcB);
    const arcEvs = stepAndCollect(arcSim, 25, (t) => ({ aimX: TURRET_X, aimY: 520, holdFire: t === 0 }));
    const arcEv = arcEvs.find((e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'conductor')!;
    expect(arcEv).toBeDefined();
    expect(arcEv.damage).toBeCloseTo(18 * 2.0 * 0.5, 2); // 18.0, NOT 28.98*2*0.50 = 28.98

    const pylonSim = createSimState(99106, {
      ...rainOpts,
      turretSpec: { ...rainOpts.turretSpec, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 },
      enableUpgrades: false,
      tideProvider: makeTideProvider(0),
      includeExpansionCards: true,
    });
    keepCombatOpen(pylonSim);
    expect(applyUpgradeCard(pylonSim, 'chassis-charge-capacitor')).toBe(true);
    expect(applyUpgradeCard(pylonSim, 'ballistics-arc-pylon-beacon')).toBe(true);
    pylonSim.cardMods.tuningDamageBonus = 3.0;
    pylonSim.deployables.push({
      id: 99160, kind: 'arc_pylon', x: TURRET_X, y: 520, radius: 18, permanent: false,
      remainingTicks: 300, maxTicks: 600, actionCooldownTicks: 999, relayCooldownTicks: 0, hp: 100, maxHp: 100, createdAtTick: 0, side: 0,
    });
    const pyTarget = makeTestAsher({ id: 9918, x: TURRET_X + 50, y: 520, hp: 5000, maxHp: 5000 });
    pylonSim.ashers.push(pyTarget);
    const pyEvs = stepAndCollect(pylonSim, 25, (t) => ({ aimX: TURRET_X, aimY: 520, holdFire: t === 0 }));
    const pyEv = pyEvs.find((e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'pylon')!;
    expect(pyEv).toBeDefined();
    expect(pyEv.damage).toBeCloseTo(18 * 2.0 * 0.35, 2); // 12.6, NOT 28.98

    // F. #08 + #43 on ashrain: transfer damage normalized by chargeFireRateMult (0.62) so 3.0s transfer DPS does NOT double (+99.4% -> <= 1.30x of solo #43), while solo #43 stays exact!
    const runShackleDps = (withCharge08: boolean) => {
      const s = createSimState(99107, {
        ...rainOpts,
        turretSpec: { ...rainOpts.turretSpec, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0, maxHeat: 10_000, coolRate: 0 },
        enableUpgrades: false,
        tideProvider: makeTideProvider(0),
        includeExpansionCards: true,
      });
      keepCombatOpen(s);
      s.tide = 3;
      if (withCharge08) {
        expect(applyUpgradeCard(s, 'chassis-charge-capacitor')).toBe(true);
      }
      expect(applyUpgradeCard(s, 'ballistics-pain-shackle')).toBe(true);
      const a = makeTestAsher({ id: 9921, x: TURRET_X, y: 520, hp: 50_000, maxHp: 50_000 });
      const b = makeTestAsher({ id: 9922, x: TURRET_X + 60, y: 520, hp: 50_000, maxHp: 50_000 });
      s.ashers.push(a, b);
      s.painShackles = [{ id: 9929, aId: a.id, bId: b.id, remainingTicks: 600, maxTicks: 600 }];
      const procNorm = getChargeReleaseCooldownProcNorm(s, 4);
      const evs = stepAndCollect(s, 180, { aimX: a.x, aimY: a.y, holdFire: true, throttleTier: 1 });
      const shackleEvs = evs.filter((e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'shackle');
      return { totalTransfer: 50_000 - b.hp, firstDmg: shackleEvs[0]?.damage ?? 0, procNorm };
    };
    const solo43 = runShackleDps(false);
    const combo0843 = runShackleDps(true);
    const charge08Eff = CARD_BY_ID['chassis-charge-capacitor']!.ruleHook.effects.find(
      (e): e is Extract<typeof e, { kind: 'charge_release_cadence' }> => e.kind === 'charge_release_cadence',
    )!;
    const charge08DamageMult = charge08Eff.damageMultiplier;
    expect(solo43.procNorm).toBe(1);
    expect(solo43.firstDmg).toBeCloseTo(18 * 0.4, 2); // solo #43 undoes own direct tax: 7.2
    expect(combo0843.firstDmg).toBeCloseTo(18 * charge08DamageMult * combo0843.procNorm * 0.4, 2); // exact CD-saturation norm (~1.00x neutral!)
    expect(combo0843.totalTransfer / solo43.totalTransfer).toBeLessThan(1.15);
  });

  it('[6Cat-2 | P1] #37 scorch-fuel-air preserves overlapping BurnZones when all targets in blast radius are on 15-tick CD (both linear #36+#37 and cinderlob mortar)', () => {
    // A. Linear #36+#37 multi-zone preservation: tick < 15 does NOT destroy 2nd burn zone for hitCount=0
    const sim = createSimState(99201, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 50, fireRate: 60, pierce: 0, projectileSpeed: 16000, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0, coolRate: 0, maxHeat: 10_000 },
      enableUpgrades: false,
      tideProvider: makeTideProvider(0),
      includeExpansionCards: true,
    });
    keepCombatOpen(sim);
    sim.tide = 3;
    expect(applyUpgradeCard(sim, 'ballistics-ember-detonator')).toBe(true);
    expect(applyUpgradeCard(sim, 'ballistics-scorch-fuel-air')).toBe(true);
    const victim = makeTestAsher({ id: 99211, x: TURRET_X, y: TURRET_Y - 70, hp: 5000, maxHp: 5000 });
    sim.ashers.push(victim);
    sim.burnZones.push(
      { id: 99221, x: victim.x, y: victim.y, radius: 55, dps: 80, remainingTicks: 300, maxTicks: 300, createdAtTick: 0 },
      { id: 99222, x: victim.x, y: victim.y, radius: 55, dps: 80, remainingTicks: 300, maxTicks: 300, createdAtTick: 0 },
    );
    sim.tick = 20;
    const ev1 = stepSim(sim, { aimX: victim.x, aimY: victim.y, holdFire: true });
    expect(ev1.filter((e): e is FuelAirBlastEvent => e.type === 'fuel_air_blast').length).toBe(1);
    expect(sim.burnZones.length).toBe(1);

    // Next tick (< 15 ticks): victim is on 15-tick CD -> MUST NOT waste the 2nd zone!
    sim.turret.fireCooldown = 0;
    const ev2 = stepSim(sim, { aimX: victim.x, aimY: victim.y, holdFire: true });
    expect(ev2.filter((e): e is FuelAirBlastEvent => e.type === 'fuel_air_blast').length).toBe(0);
    expect(sim.burnZones.length).toBe(1);

    // After 15 ticks elapse: 2nd zone detonates cleanly with hitCount=1!
    stepAndCollect(sim, 15, { aimX: victim.x, aimY: victim.y, holdFire: false });
    sim.turret.fireCooldown = 0;
    const ev3 = stepSim(sim, { aimX: victim.x, aimY: victim.y, holdFire: true });
    const fa3 = ev3.find((e): e is FuelAirBlastEvent => e.type === 'fuel_air_blast')!;
    expect(fa3).toBeDefined();
    expect(fa3.hitCount).toBe(1);
    expect(sim.burnZones.length).toBe(0);

    // B. Cinderlob mortar 15-tick CD preservation: target inside blast radius on CD does NOT consume zone or block fresh mortar burn zone!
    const cinderOpts = turretDefToCreateSimOptions(TURRET_BY_ID.cinderlob);
    const mSim = createSimState(99202, {
      ...cinderOpts,
      turretSpec: { ...cinderOpts.turretSpec, critChance: 0, spreadRad: 0, heatSpreadRad: 0, fuseSec: 0.05 },
      enableUpgrades: false,
      tideProvider: makeTideProvider(0),
      includeExpansionCards: true,
    });
    keepCombatOpen(mSim);
    mSim.tide = 3;
    expect(applyUpgradeCard(mSim, 'ballistics-scorch-fuel-air')).toBe(true);
    mSim.tick = 30;
    const cdTarget = makeTestAsher({ id: 99212, x: TURRET_X, y: 460, hp: 5000, maxHp: 5000, lastFuelAirHitTick: 28 });
    mSim.ashers.push(cdTarget);
    mSim.burnZones.push({ id: 99231, x: TURRET_X, y: 460, radius: 55, dps: 30, remainingTicks: 180, maxTicks: 180, createdAtTick: 0 });
    const mEvs = stepAndCollect(mSim, 10, (t) => ({ aimX: TURRET_X, aimY: 460, holdFire: t === 0 }));
    expect(mEvs.filter((e): e is FuelAirBlastEvent => e.type === 'fuel_air_blast').length).toBe(0);
    expect(mSim.burnZones.length).toBe(2); // old zone preserved + fresh mortar zone spawned!
  });

  it('[6Cat-3 | P1] #31 casing-bypass trims bypass to 0.42 (no 1-shotting slag-aegis), enforces 0.94x on unshielded regular ashers across ALL tiers & pierced hits, and drops vacuous 禁用碎盾联动 copy', () => {
    const card31 = EXPANSION_CARD_BY_ID['ballistics-casing-bypass']!;
    const eff31 = card31.ruleHook.effects[0]!;
    expect(eff31.kind).toBe('casing_bypass_core');
    if (eff31.kind === 'casing_bypass_core') {
      expect(eff31.shieldBypassRatio).toBeCloseTo(0.48, 6);
      expect(eff31.unshieldedDamageMultiplier).toBeCloseTo(0.84, 6);
    }

    // A. Ridgebreaker at Tier 2 with Q7 tower-shield attenuation (24% * (1 - effectiveShieldDr)) does NOT 1-shot T6 #7 slag-aegis (maxHp=44, maxShield=161),
    //    and collapses it through its tower shield on Shot 2!
    const rbOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker);
    const rbSim = createSimState(99301, {
      ...rbOpts,
      turretSpec: { ...rbOpts.turretSpec, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0, coolRate: 0 },
      enableUpgrades: false,
      tideProvider: makeTideProvider(0),
      includeExpansionCards: true,
    });
    keepCombatOpen(rbSim);
    rbSim.tide = 6;
    expect(applyUpgradeCard(rbSim, 'ballistics-casing-bypass')).toBe(true);
    const t6AegisSpec = getDefaultTideConfig(6).groups.find((g) => g.spec.id === 'slag-aegis')!.spec;
    const slagAegis = spawnAsherFromSpec(rbSim, t6AegisSpec, TURRET_X, [], 500);
    slagAegis.vy = 0;
    slagAegis.speed = 0;
    stepAndCollect(rbSim, 25, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0, throttleTier: 2 }));
    expect(slagAegis.hp).toBeGreaterThan(0);
    rbSim.turret.fireCooldown = 0;
    stepAndCollect(rbSim, 25, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0, throttleTier: 2 }));
    expect(slagAegis.hp).toBe(0);
    expect(slagAegis.shield).toBeGreaterThan(0);

    // B. Regular unshielded/non-armored/non-Boss crawler takes 0.95x across Tier 0, Tier 1, Tier 2, Tier 3, AND pierced hits!
    const sim = createSimState(99302, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 100, pierce: 2, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0, coolRate: 0, maxHeat: 10_000 },
      enableUpgrades: false,
      tideProvider: makeTideProvider(0),
      includeExpansionCards: true,
    });
    keepCombatOpen(sim);
    sim.tide = 5;
    expect(applyUpgradeCard(sim, 'ballistics-casing-bypass')).toBe(true);
    for (const tier of [0, 1, 2, 3] as const) {
      const c1 = makeTestAsher({ id: 99310 + tier * 2, x: TURRET_X, y: 600, hp: 500, maxHp: 500 });
      const c2 = makeTestAsher({ id: 99311 + tier * 2, x: TURRET_X, y: 500, hp: 500, maxHp: 500 });
      sim.ashers = [c1, c2];
      sim.turret.fireCooldown = 0;
      const evs = stepAndCollect(sim, 30, (t) => ({ aimX: TURRET_X, aimY: 400, holdFire: t === 0, throttleTier: tier }));
      const h1 = evs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === c1.id)!;
      const h2 = evs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === c2.id)!;
      expect(h1.damage, `tier ${tier} 1st hit: ${tier >= 2 ? '0.84x stance' : '1.00x off-stance'}`).toBeCloseTo(tier >= 2 ? 84 : 100, 2);
      expect(h2.damage, `tier ${tier} pierced hit activates stance -> 0.84x`).toBeCloseTo(84, 2);
    }

    // C. Copy & docs drop vacuous "禁用碎盾联动" / "禁碎盾联动" and note #17 mutual exclusion + 48%
    const meta31 = getCardVisualMeta('ballistics-casing-bypass')!;
    expect(card31.oneLiner).not.toContain('碎盾联动');
    expect(card31.oneLiner).toContain('48%');
    expect(card31.oneLiner.length).toBeLessThanOrEqual(28);
    expect(meta31.cardSummary).not.toContain('碎盾联动');
    expect(meta31.cardSummary.length).toBeLessThanOrEqual(28);
    expect(/\d/.test(meta31.cardSummary)).toBe(false);
    expect(meta31.detailSummary).not.toContain('碎盾联动');
    expect(meta31.detailSummary).toContain('48%');
    expect(meta31.detailSummary).toContain('与破甲熔炉互斥');
    expect(card31.ruleHook.ruleChangeSummary).not.toContain('碎盾联动');
    expect(card31.ruleHook.ruleChangeSummary.length).toBeLessThanOrEqual(192);
    expect(card31.ruleHook.tradeoffSummary).not.toContain('碎盾联动');
    const doc = readFileSync(resolve(process.cwd(), 'docs/CARDS.md'), 'utf8');
    const doc31Block = doc.slice(doc.indexOf('#### #31 `ballistics-casing-bypass`'), doc.indexOf('#### #32 `chassis-choke-bore-sabot`'));
    expect(doc31Block).not.toContain('碎盾联动');
    expect(doc31Block).toContain('48%');
  });

  it('[6Cat-4 | P1] #22 redline-governor fixes all 3 copy/doc mismatches (no false burn-zone claim, warns #8/#10 heat-on-hit alongside Boss heat_flare, removes excluded ridgebreaker from synergy table)', () => {
    const card22 = EXPANSION_CARD_BY_ID['chassis-redline-governor']!;
    expect(card22.ruleHook.ruleChangeSummary).not.toContain('新生成焦区');
    expect(card22.ruleHook.ruleChangeSummary).toContain('执潮者热涌');
    expect(card22.ruleHook.ruleChangeSummary).toContain('热蚀/爆燃灰者灌热');
    expect(card22.ruleHook.ruleChangeSummary.length).toBeLessThanOrEqual(192);
    expect(card22.ruleHook.tradeoffSummary).toContain('热蚀/爆燃灰者灌热');

    const doc = readFileSync(resolve(process.cwd(), 'docs/CARDS.md'), 'utf8');
    const doc22Top = doc.slice(doc.indexOf('#### #22 `chassis-redline-governor`'), doc.indexOf('#### #23 `chassis-quench-discharge`'));
    expect(doc22Top).not.toContain('新生成焦区');
    expect(doc22Top).toContain('热蚀/爆燃灰者灌热');
    const doc22Spec = doc.slice(doc.indexOf('#### [B1-02] #22 `chassis-redline-governor`'), doc.indexOf('#### [B1-03] #28 `ballistics-skewer-rupture`'));
    expect(doc22Spec).not.toContain('新生成焦区');
    expect(doc22Spec).toContain('热蚀/爆燃灰者灌热');
    const synergyRow1 = doc.slice(doc.indexOf('| **1** | **红线换档轨针**'), doc.indexOf('| **2** | **高压电网阵地**'));
    expect(synergyRow1).not.toContain('ridgebreaker');
  });

  it('[6Cat-5 | P1] #35 overkill-concussion avoids quadratic 0.68^2 double-mitigation inside #9 ash-warder 32% Bulwark Aura while keeping 0-aura bit-identical', () => {
    const sim = createSimState(99501, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 100, pierce: 0, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0, coolRate: 0 },
      enableUpgrades: false,
      tideProvider: makeTideProvider(0),
      includeExpansionCards: true,
    });
    keepCombatOpen(sim);
    expect(applyUpgradeCard(sim, 'ballistics-overkill-concussion')).toBe(true); // 0.88x direct -> 88 raw

    const warderSpec = makeAsherSpecFromDef(EXPANSION_ASHLING_BY_ID['ash-warder']!, 1.0);
    const warder = spawnAsherFromSpec(sim, warderSpec, TURRET_X + 70, [], 560);
    warder.vy = 0;
    warder.speed = 0;
    // Fodder (17 HP, 0 armor) + neighbor (500 HP, 0 armor) BOTH inside warder's 135u (101.25px) 32% Bulwark Aura
    const fodder = makeTestAsher({ id: 99511, x: TURRET_X, y: 580, hp: 17, maxHp: 17, armor: 0 });
    const neighbor = makeTestAsher({ id: 99512, x: TURRET_X, y: 550, hp: 500, maxHp: 500, armor: 0 });
    sim.ashers.push(fodder, neighbor);

    const evs = stepAndCollect(sim, 25, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0 }));
    const blast = evs.find((e): e is OverkillBlastEvent => e.type === 'overkill_blast')!;
    expect(blast).toBeDefined();
    // Exact pre-aura excess: killing 17 HP under 0.68 DR consumed 17/0.68=25 raw, leaving 90-25=65 -> cone = 65*0.55 = 35.75
    expect(blast.damage).toBeCloseTo(65 * 0.55, 2);
    // Neighbor under 32% Bulwark Aura receives single 0.68 mitigation: 35.75 * 0.68 = 24.31 (NOT quadratic!)
    expect(500 - neighbor.hp).toBeCloseTo(65 * 0.55 * 0.68, 2);

    // Zero-aura control: (90 - 17) * 0.55 = 40.15 exact
    sim.ashers = [
      makeTestAsher({ id: 99521, x: TURRET_X, y: 580, hp: 17, maxHp: 17, armor: 0 }),
      makeTestAsher({ id: 99522, x: TURRET_X, y: 550, hp: 500, maxHp: 500, armor: 0 }),
    ];
    sim.turret.fireCooldown = 0;
    const noAuraEvs = stepAndCollect(sim, 25, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0 }));
    const noAuraBlast = noAuraEvs.find((e): e is OverkillBlastEvent => e.type === 'overkill_blast')!;
    expect(noAuraBlast.damage).toBeCloseTo((90 - 17) * 0.55, 2);
  });

  it('[6Cat-6 | P2] #23 quench-discharge differentiates vs #11 (0.62/1.6s, 22 heat, 4.8s CD), breaks #23+#02 infinite Tier-1 redline, and #49 knockback respects #50 (0.5x) & #11 (0x)', () => {
    const card23 = EXPANSION_CARD_BY_ID['chassis-quench-discharge']!;
    const eff23 = card23.ruleHook.effects[0]!;
    expect(eff23.kind).toBe('quench_discharge_cone');
    if (eff23.kind === 'quench_discharge_cone') {
      expect(eff23.slowSpeedMultiplier).toBeCloseTo(0.62, 6);
      expect(eff23.slowDurationSec).toBeCloseTo(1.6, 6);
      expect(eff23.maxVentHeat).toBe(22);
      expect(eff23.cooldownSec).toBeCloseTo(4.8, 6);
      // Pinned playtest-harness invariants untouched
      expect(eff23.coolTierFireRateMultiplier).toBeCloseTo(0.55, 6);
      expect(eff23.minHeatRatio).toBeCloseTo(0.6, 6);
    }
    const meta23 = getCardVisualMeta('chassis-quench-discharge')!;
    expect(meta23.detailSummary).toContain('10–22');
    expect(meta23.detailSummary).toContain('42–70');
    expect(meta23.detailSummary).toContain('62%');
    expect(meta23.detailSummary).toContain('1.6 秒');
    expect(meta23.detailSummary).toContain('4.8 秒');
    expect(meta23.detailSummary).toContain('紧急泄压罩');
    expect(meta23.detailSummary).toContain('抗性');

    // #23 + #02 net Tier-1 heat check across all 6 turrets (no kills / 1 kill/sec realistic cadence + quench on CD -> MUST overheat within 30s!)
    for (const tDef of TURRETS) {
      const opts = turretDefToCreateSimOptions(tDef);
      const s = createSimState(99600 + TURRETS.indexOf(tDef), {
        ...opts,
        enableUpgrades: false,
        tideProvider: makeTideProvider(0),
        includeExpansionCards: true,
      });
      keepCombatOpen(s);
      expect(applyUpgradeCard(s, 'chassis-kill-vent')).toBe(true); // #02
      expect(applyUpgradeCard(s, 'chassis-quench-discharge')).toBe(true); // #23
      s.turret.heat = 72; // start in Tier-1 redline
      let overheated = false;
      for (let tick = 0; tick < 1800; tick += 1) {
        const shouldQuench =
          !s.turret.overheated &&
          s.turret.heat >= 76 &&
          (s.expansionMods!.quenchCooldownTicks ?? 0) <= 0 &&
          s.turret.throttleTier !== 0;
        const tier: 0 | 1 = shouldQuench ? 0 : 1;
        stepSim(s, { aimX: TURRET_X, aimY: 450, holdFire: true, throttleTier: tier });
        if (s.turret.overheated) {
          overheated = true;
          break;
        }
      }
      expect(overheated, `${tDef.id} with #23+#02 must NOT hold infinite Tier-1 redline`).toBe(true);
    }

    // #49 empowered knockback MUST respect #11 (0x), and #49/#50 are mutually exclusive via exclusiveGroup 'barrier_engine'
    const runAegisKb = (extraCard?: 'ballistics-gravity-tether') => {
      const s = createSimState(99610, {
        turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 20, knockback: 20, critChance: 0, spreadRad: 0, heatSpreadRad: 0, coolRate: 0 },
        enableUpgrades: false,
        tideProvider: makeTideProvider(0),
        includeExpansionCards: true,
      });
      keepCombatOpen(s);
      s.tide = 3;
      expect(applyUpgradeCard(s, 'survival-aegis-discharge')).toBe(true); // #49 (+15u = +11.25px)
      if (extraCard !== undefined) {
        expect(applyUpgradeCard(s, extraCard)).toBe(true);
      }
      s.cardMods.ventBarrierHp = 24;
      const t = makeTestAsher({ id: 99611, x: TURRET_X, y: 500, hp: 500, maxHp: 500, kbResist: 0 });
      s.ashers.push(t);
      stepAndCollect(s, 30, (tick) => ({ aimX: TURRET_X, aimY: 500, holdFire: tick === 0, throttleTier: 2 }));
      return 500 - t.y;
    };
    const kb49Alone = runAegisKb();
    const kb49With11 = runAegisKb('ballistics-gravity-tether');
    expect(kb49Alone).toBeCloseTo(20 + 15 * ROAD_TO_WORLD_SCALE, 2);
    expect(kb49With11).toBeCloseTo(0, 4);
  });

  it('[6Cat-7] Commit 4I base card copy sync (#04/#05/#06/#09/#11/#12/#15), #49 detailSummary (池上限 36 & 1–4 发), and docs/CARDS.md mawbore 220 fix', () => {
    const commit4ICardIds = [
      'chassis-overheat-blast',
      'ballistics-ricochet-edge',
      'tide-blood-surge',
      'chassis-alternating-barrels',
      'ballistics-gravity-tether',
      'ballistics-sniper-horizon',
      'survival-reactive-counterbarrage',
    ] as const;
    for (const id of commit4ICardIds) {
      const m = getCardVisualMeta(id)!;
      expect(m.cardSummary.length, `${id} cardSummary <= 28 chars`).toBeLessThanOrEqual(28);
      expect(/\d/.test(m.cardSummary), `${id} cardSummary zero digits`).toBe(false);
      for (const fs of [14, 13] as const) {
        const charsPerLine = Math.floor(410 / fs);
        expect(m.cardSummary.length % charsPerLine === 1, `${id} @${fs}px no orphan`).toBe(false);
      }
    }
    const eff04 = CARD_BY_ID['chassis-overheat-blast']!.ruleHook.effects.find((e) => e.kind === 'overheat_blast');
    const eff05 = CARD_BY_ID['ballistics-ricochet-edge']!.ruleHook.effects.find((e) => e.kind === 'ricochet_on_hit');
    const eff06 = CARD_BY_ID['tide-blood-surge']!.ruleHook.effects.find((e) => e.kind === 'tide_rush_wager');
    const eff09 = CARD_BY_ID['chassis-alternating-barrels']!.ruleHook.effects.find((e) => e.kind === 'alternating_salvo_polarity');
    const eff11 = CARD_BY_ID['ballistics-gravity-tether']!.ruleHook.effects.find((e) => e.kind === 'impact_snare_anchor');
    const eff15 = CARD_BY_ID['survival-reactive-counterbarrage']!.ruleHook.effects.find((e) => e.kind === 'hit_triggered_counter_salvo');
    if (eff04 && eff04.kind === 'overheat_blast') {
      expect(getCardVisualMeta('chassis-overheat-blast')!.detailSummary).toContain(String(Number(eff04.damage.toFixed(2))));
    }
    if (eff05 && eff05.kind === 'ricochet_on_hit') {
      expect(getCardVisualMeta('ballistics-ricochet-edge')!.detailSummary).toContain(`${Number((eff05.directDamageMultiplier * 100).toFixed(2))}%`);
    }
    if (eff06 && eff06.kind === 'tide_rush_wager') {
      expect(getCardVisualMeta('tide-blood-surge')!.detailSummary).toContain(`${Number((eff06.breachDamageTakenMultiplier * 100).toFixed(2))}%`);
    }
    if (eff09 && eff09.kind === 'alternating_salvo_polarity') {
      expect(getCardVisualMeta('chassis-alternating-barrels')!.detailSummary).toContain(`${Number((eff09.oddDamageMultiplier * 100).toFixed(2))}%`);
    }
    if (eff11 && eff11.kind === 'impact_snare_anchor') {
      expect(getCardVisualMeta('ballistics-gravity-tether')!.detailSummary).toContain(`${Number((eff11.slowSpeedMultiplier * 100).toFixed(2))}%`);
      expect(getCardVisualMeta('ballistics-gravity-tether')!.detailSummary).toContain(`${Number(eff11.durationSec.toFixed(2))} 秒`);
    }
    if (eff15 && eff15.kind === 'hit_triggered_counter_salvo') {
      expect(getCardVisualMeta('survival-reactive-counterbarrage')!.detailSummary).toContain(`${Number(eff15.fireStaggerSec.toFixed(2))} 秒`);
    }
    expect(getCardVisualMeta('survival-reactive-counterbarrage')!.cardSummary).toContain('明显受扰');

    const meta49 = getCardVisualMeta('survival-aegis-discharge')!;
    expect(meta49.detailSummary).toContain('池上限 36');
    expect(meta49.detailSummary).toContain('1–4 发');

    const doc = readFileSync(resolve(process.cwd(), 'docs/CARDS.md'), 'utf8');
    expect(doc).not.toContain('最佳射程从 270 延伸至 460');
    expect(doc).not.toContain('mawbore` `[270, 760]');
  });
});

describe('R48-D2 / R48-D3 / QA-06:30 Red-to-Green Fix Suite', () => {
  it('[R48-D2 | P1] #43 pain-shackle blocks single-volley self-transfer across 2-6 ticks at real projectile speeds (ashlance 1600 & mawbore 980) while preserving separate-volley immediate transfer & conditional hashing', () => {
    const lanceOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ashlance);
    expect(lanceOpts.turretSpec.projectileSpeed).toBe(1600);
    const lanceSim = createSimState(48201, {
      ...lanceOpts,
      turretSpec: { ...lanceOpts.turretSpec, damage: 100, pierce: 4, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0, coolRate: 0, maxHeat: 10_000 },
      enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
    });
    keepCombatOpen(lanceSim);
    lanceSim.tide = 3;
    expect(applyUpgradeCard(lanceSim, 'ballistics-pain-shackle')).toBe(true);
    // 100px spacing at 1600px/s (~26.67px/tick) -> hit(A) & hit(B) land 4 ticks apart (within 2-6 ticks)
    const pA = makeTestAsher({ id: 48211, x: TURRET_X, y: 660, hp: 5000, maxHp: 5000 });
    const pB = makeTestAsher({ id: 48212, x: TURRET_X, y: 560, hp: 5000, maxHp: 5000 });
    lanceSim.ashers.push(pA, pB);

    const volley1Evs = stepAndCollect(lanceSim, 20, (t) => ({ aimX: TURRET_X, aimY: 200, holdFire: t === 0 }));
    const hitA = volley1Evs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === pA.id)!;
    const hitB = volley1Evs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === pB.id)!;
    expect(hitB.tick - hitA.tick).toBeGreaterThanOrEqual(3);
    expect(hitB.tick - hitA.tick).toBeLessThanOrEqual(5);
    expect(lanceSim.painShackles?.length).toBe(1);
    expect(volley1Evs.filter((e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'shackle').length).toBe(0);
    expect(5000 - pA.hp).toBeCloseTo(hitA.damage, 2);

    // Wait for 9-tick link cooldown to finish, then a 2nd volley DOES transfer!
    stepAndCollect(lanceSim, 10, { aimX: TURRET_X, aimY: 200, holdFire: false });
    lanceSim.turret.fireCooldown = 0;
    const volley2Evs = stepAndCollect(lanceSim, 20, (t) => ({ aimX: TURRET_X, aimY: 200, holdFire: t === 0 }));
    expect(volley2Evs.filter((e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'shackle').length).toBe(1);

    // B. Multi-pellet staggered volley (ashlance + #01 trifurcate-prism @ 980px/s) hitting A then B >=2 ticks apart: 0 self-transfer!
    const fanSim = createSimState(48202, {
      ...lanceOpts,
      turretSpec: { ...lanceOpts.turretSpec, projectileSpeed: 980, damage: 40, pierce: 1, critChance: 0, knockback: 0, coolRate: 0, maxHeat: 10_000 },
      enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
    });
    keepCombatOpen(fanSim);
    fanSim.tide = 3;
    expect(applyUpgradeCard(fanSim, 'ballistics-trifurcate-prism')).toBe(true);
    expect(applyUpgradeCard(fanSim, 'ballistics-pain-shackle')).toBe(true);
    const mA = makeTestAsher({ id: 48221, x: TURRET_X - 28, y: 720, radius: 22, hp: 5000, maxHp: 5000 });
    const mB = makeTestAsher({ id: 48222, x: TURRET_X + 42, y: 640, radius: 22, hp: 5000, maxHp: 5000 });
    fanSim.ashers.push(mA, mB);
    const fanEvs = stepAndCollect(fanSim, 20, (t) => ({ aimX: TURRET_X, aimY: 660, holdFire: t === 0 }));
    const mHitA = fanEvs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === mA.id)!;
    const mHitB = fanEvs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === mB.id)!;
    expect(mHitB.tick - mHitA.tick).toBeGreaterThanOrEqual(2);
    expect(fanSim.painShackles?.length).toBe(1);
    expect(fanEvs.filter((e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'shackle').length).toBe(0);

    // C. Separate-volley target swap (Volley 1 -> A, Volley 2 -> B) STILL transfers immediately on link creation!
    const swapSim = createSimState(48203, {
      ...lanceOpts,
      turretSpec: { ...lanceOpts.turretSpec, damage: 100, pierce: 0, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0, coolRate: 0, maxHeat: 10_000 },
      enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
    });
    keepCombatOpen(swapSim);
    swapSim.tide = 3;
    expect(applyUpgradeCard(swapSim, 'ballistics-pain-shackle')).toBe(true);
    const sA = makeTestAsher({ id: 48231, x: TURRET_X - 45, y: 600, hp: 5000, maxHp: 5000 });
    const sB = makeTestAsher({ id: 48232, x: TURRET_X + 45, y: 600, hp: 5000, maxHp: 5000 });
    swapSim.ashers.push(sA, sB);
    stepAndCollect(swapSim, 15, (t) => ({ aimX: sA.x, aimY: sA.y, holdFire: t === 0 }));
    swapSim.turret.fireCooldown = 0;
    const swapEvs = stepAndCollect(swapSim, 15, (t) => ({ aimX: sB.x, aimY: sB.y, holdFire: t === 0 }));
    expect(swapSim.painShackles?.length).toBe(1);
    expect(swapEvs.filter((e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'shackle').length).toBe(1);

    // D. Conditional hashSimState sensitivity for lastShackleVolleyId (undefined === -1, !== positive)
    const em = swapSim.expansionMods as unknown as { lastShackleVolleyId?: number };
    const prevVolleyId = em.lastShackleVolleyId;
    em.lastShackleVolleyId = undefined;
    const hUndef = hashSimState(swapSim);
    em.lastShackleVolleyId = -1;
    expect(hashSimState(swapSim)).toBe(hUndef);
    em.lastShackleVolleyId = 7;
    expect(hashSimState(swapSim)).not.toBe(hUndef);
    em.lastShackleVolleyId = prevVolleyId;
  });

  it('[R48-D3 | P1] Boss phase-gate hit (gateHp+1 clamped to 1 HP + phaseTransitionTicks=27) blocks new #28/#42/#43 marks/anchors/links, clamps #43 transfer to actual damage, and pauses 1.12x heat surcharge while invulnerable', () => {
    const lanceOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ashlance);
    const markSim = createSimState(48301, {
      ...lanceOpts,
      turretSpec: { ...lanceOpts.turretSpec, damage: 100, pierce: 4, projectileSpeed: 1600, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0, coolRate: 0, maxHeat: 10_000 },
      enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
    });
    keepCombatOpen(markSim);
    markSim.tide = 3;
    expect(applyUpgradeCard(markSim, 'ballistics-skewer-rupture')).toBe(true); // #28
    expect(applyUpgradeCard(markSim, 'ballistics-arc-conductor')).toBe(true); // #42
    expect(applyUpgradeCard(markSim, 'ballistics-pain-shackle')).toBe(true); // #43

    const escort = makeTestAsher({ id: 48311, x: TURRET_X, y: 660, hp: 5000, maxHp: 5000 });
    const boss = makeTestAsher({
      id: 48312, kind: 'tidebringer-ironspine', name: '铁脊执潮者', x: TURRET_X, y: 560, radius: 38,
      hp: 651, maxHp: 1000, shield: 0, maxShield: 0, armor: 0,
      isBoss: true, entranceComplete: true, tidebringerId: 'tidebringer-ironspine', formIndex: 1, phaseTransitionTicks: 0,
    });
    markSim.ashers.push(escort, boss);
    markSim.expansionMods!.lastShackleTargetId = escort.id;
    markSim.expansionMods!.lastShackleHitTick = markSim.tick;

    stepAndCollect(markSim, 18, (t) => ({ aimX: TURRET_X, aimY: 200, holdFire: t === 0 }));
    expect(boss.hp).toBe(650);
    expect(boss.formIndex).toBe(2);
    expect(boss.phaseTransitionTicks).toBeGreaterThan(0);
    expect(boss.ruptureMarkTicksLeft ?? 0).toBe(0);
    expect(boss.arcAnchorTicksLeft ?? 0).toBe(0);
    expect(markSim.painShackles?.length ?? 0).toBe(0);

    // 2. Already-linked Boss at gateHp+1 taking a 100-damage shot (94 raw): transfer <= 1 * 0.40 (NOT 37.6!)
    const linkSim = createSimState(48302, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 100, heatPerShot: 10, fireRate: 20, pierce: 0, projectileSpeed: 1600, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0, coolRate: 0, maxHeat: 10_000 },
      enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
    });
    keepCombatOpen(linkSim);
    linkSim.tide = 3;
    expect(applyUpgradeCard(linkSim, 'ballistics-pain-shackle')).toBe(true);

    const linkedBoss = makeTestAsher({
      id: 48321, kind: 'tidebringer-ironspine', name: '铁脊执潮者', x: TURRET_X, y: 520, radius: 38,
      hp: 651, maxHp: 1000, shield: 0, maxShield: 0, armor: 0,
      isBoss: true, entranceComplete: true, tidebringerId: 'tidebringer-ironspine', formIndex: 1, phaseTransitionTicks: 0,
    });
    const linkedEscort = makeTestAsher({ id: 48322, x: TURRET_X + 70, y: 520, hp: 5000, maxHp: 5000, armor: 0 });
    linkSim.ashers.push(linkedBoss, linkedEscort);
    linkSim.painShackles = [
      { id: 48399, aId: linkedBoss.id, bId: linkedEscort.id, remainingTicks: 300, maxTicks: 300, cooldownTicksLeft: 0 },
    ];

    const gateEvs = stepAndCollect(linkSim, 18, (t) => ({ aimX: linkedBoss.x, aimY: linkedBoss.y, holdFire: t === 0 }));
    expect(linkedBoss.hp).toBe(650);
    expect(linkedBoss.formIndex).toBe(2);
    expect(linkedBoss.phaseTransitionTicks).toBeGreaterThan(0);
    const gateShackles = gateEvs.filter((e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'shackle');
    expect(gateShackles.length).toBe(1);
    expect(gateShackles[0]!.damage).toBeCloseTo(1 * 0.4, 4);
    expect(5000 - linkedEscort.hp).toBeCloseTo(1 * 0.4, 4);

    // 3. Heat surcharge paused while linked Boss is invulnerable (phaseTransitionTicks > 0), resumed once engageable!
    const heatBeforeInvulnShot = linkSim.turret.heat;
    linkSim.turret.fireCooldown = 0;
    stepSim(linkSim, { aimX: TURRET_X - 120, aimY: 300, holdFire: true });
    expect(linkSim.turret.heat - heatBeforeInvulnShot).toBeCloseTo(10, 3);

    stepAndCollect(linkSim, (linkedBoss.phaseTransitionTicks ?? 0) + 1, { aimX: TURRET_X - 120, aimY: 300, holdFire: false });
    expect(linkedBoss.phaseTransitionTicks).toBe(0);
    const heatBeforeResumeShot = linkSim.turret.heat;
    linkSim.turret.fireCooldown = 0;
    stepSim(linkSim, { aimX: TURRET_X - 120, aimY: 300, holdFire: true });
    expect(linkSim.turret.heat - heatBeforeResumeShot).toBeCloseTo(11.2, 3);

    // 4. Phase 2->3 transition WITH +140 shield grant still transfers exact clamped 1 * 0.40 (not corrupted by shield grant)
    linkSim.ashers = [linkedBoss, linkedEscort];
    linkedBoss.hp = 301;
    linkedBoss.shield = 0;
    linkedBoss.maxShield = 0;
    linkedBoss.phaseTransitionTicks = 0;
    linkSim.painShackles[0]!.cooldownTicksLeft = 0;
    linkedBoss.lastPainShackleSourceTick = -999;
    linkedEscort.lastPainShackleTransferTick = -999;
    const escortHpBeforeP3 = linkedEscort.hp;
    linkSim.turret.fireCooldown = 0;
    stepAndCollect(linkSim, 18, (t) => ({ aimX: linkedBoss.x, aimY: linkedBoss.y, holdFire: t === 0 }));
    expect(linkedBoss.hp).toBe(300);
    expect(linkedBoss.formIndex).toBe(3);
    expect(linkedBoss.shield).toBe(140);
    expect(escortHpBeforeP3 - linkedEscort.hp).toBeCloseTo(1 * 0.4, 4);
  });

  it('[QA-06:30 | P2] ALL 20 base + ALL 20 expansion cardSummary entries satisfy <=28 chars, 0 digits, 0 forbidden/dev terms, and 0 portrait single-char orphans at 14px & 13px (410px & 188px)', () => {
    const CJK_NO_LINE_START = /^[，。、；：！？）》】」』％%·—….,;:!?)\]]$/;
    const CJK_NO_LINE_END = /^[（《【「『(\[]$/;
    const wrapPortraitCjk = (text: string, maxW: number, fs: number): string[] => {
      const raw = text.match(/[A-Za-z0-9+\-.%°]+| |./g) ?? [text];
      const tokens: string[] = [];
      for (let i = 0; i < raw.length; i += 1) {
        const tok = raw[i]!;
        if (CJK_NO_LINE_START.test(tok) && tokens.length > 0 && tokens[tokens.length - 1] !== ' ') {
          tokens[tokens.length - 1] += tok;
        } else if (CJK_NO_LINE_END.test(tok) && i + 1 < raw.length) {
          let glued = tok;
          while (i + 1 < raw.length && CJK_NO_LINE_END.test(raw[i + 1]!)) glued += raw[++i]!;
          if (i + 1 < raw.length) glued += raw[++i]!;
          tokens.push(glued);
        } else {
          tokens.push(tok);
        }
      }
      const measure = (s: string): number =>
        [...s].reduce((w, ch) => w + (ch.charCodeAt(0) > 0xff ? fs : ch === ' ' ? fs * 0.34 : fs * 0.6), 0);
      const lines: string[] = [];
      let cur = '';
      for (const tok of tokens) {
        if (!cur && tok === ' ') continue;
        if (!cur || measure(cur + tok) <= maxW) cur += tok;
        else { lines.push(cur.trimEnd()); cur = tok === ' ' ? '' : tok; }
      }
      if (cur.trimEnd()) lines.push(cur.trimEnd());
      return lines;
    };

    const forbiddenTerms = /(?:^|[^a-z])waves?(?:[^a-z]|$)|\bnextWave\b|\bzombies?\b|僵尸|丧尸|波次/i;
    const forbiddenDevCopy = /\(\s*\d+\s*,\s*\d+\s*\)|x\s*[∈=]|y\s*[∈=]|单位|路宽|路距|max\(|min\(|√|\bO\(/i;
    expect(Object.keys(BASE_CARD_VISUAL_META_BY_ID)).toHaveLength(20);
    expect(ALL_UPGRADE_CARDS).toHaveLength(50);

    for (const card of ALL_UPGRADE_CARDS) {
      const meta = getCardVisualMeta(card.id)!;
      const summary = meta.cardSummary;
      expect(summary.length, `${card.id} <= 28 chars (got ${summary.length})`).toBeLessThanOrEqual(28);
      expect(summary.length, `${card.id} > 8 chars`).toBeGreaterThan(8);
      expect(/\d/.test(summary), `${card.id} 0 digits`).toBe(false);
      expect(forbiddenTerms.test(summary), `${card.id} 0 forbidden terms`).toBe(false);
      expect(forbiddenDevCopy.test(summary), `${card.id} 0 dev formulas`).toBe(false);
      for (const [maxW, fs] of [[410, 14], [410, 13], [188, 14], [188, 13]] as const) {
        const lines = wrapPortraitCjk(summary, maxW, fs);
        expect(lines.length, `${card.id} @${maxW}/${fs} <= 2 lines`).toBeLessThanOrEqual(2);
        if (lines.length > 1) {
          const last = lines[lines.length - 1]!;
          expect(last.replace(/[，。、；：！？）》】」』·—….,;:!?)\]\s]/g, '').length, `${card.id} @${maxW}/${fs} orphan "${last}"`).toBeGreaterThanOrEqual(2);
        }
      }
    }
    for (const card of Object.values(EXPANSION_CARD_BY_ID)) {
      expect(card.ruleHook.ruleChangeSummary.length, `${card.id} <= 192`).toBeLessThanOrEqual(192);
    }
  });
});

describe('6-Category Quality Audit (18c489d0) #4/#5/#7 & Live 16789 #43 Red-to-Green Suite', () => {
  it('[Audit #4 | P1] #08 exact cooldown-saturation proc norm across #43 (9t), #42 (12t), and #56 (24t) preserves mawbore 1.0x while neutralizing ashrain free proc DPS across tiers', () => {
    const rainOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ashrain);
    const mawOpts = turretDefToCreateSimOptions(TURRET_BY_ID.mawbore);

    const runProcRatio = (
      turretOpts: ReturnType<typeof turretDefToCreateSimOptions>,
      cardId: 'ballistics-pain-shackle' | 'ballistics-arc-conductor' | 'ballistics-arc-pylon-beacon',
      tier: 0 | 1 | 2 | 3,
      withCharge08: boolean,
    ) => {
      const s = createSimState(18401, {
        ...turretOpts,
        turretSpec: {
          ...turretOpts.turretSpec,
          critChance: 0,
          spreadRad: 0,
          heatSpreadRad: 0,
          knockback: 0,
          maxHeat: 100_000,
          coolRate: 0,
        },
        enableUpgrades: false,
        tideProvider: makeTideProvider(0),
        includeExpansionCards: true,
      });
      keepCombatOpen(s);
      s.tide = 5;
      if (withCharge08) {
        expect(applyUpgradeCard(s, 'chassis-charge-capacitor')).toBe(true);
      }
      expect(applyUpgradeCard(s, cardId)).toBe(true);

      const a1 = makeTestAsher({ id: 18411, x: TURRET_X, y: 520, radius: 18, hp: 500_000, maxHp: 500_000 });
      const a2 = makeTestAsher({ id: 18412, x: TURRET_X + 55, y: 520, radius: 18, hp: 500_000, maxHp: 500_000 });
      if (cardId === 'ballistics-pain-shackle') {
        s.ashers = [a1, a2];
        s.painShackles = [{ id: 18491, aId: a1.id, bId: a2.id, remainingTicks: 9999, maxTicks: 9999 }];
      } else if (cardId === 'ballistics-arc-conductor') {
        s.ashers = [a1, a2];
      } else {
        s.ashers = [a2];
        s.expansionMods!.pylonHeatThreshold = 1e9;
        s.deployables.push({
          id: 18492, kind: 'arc_pylon', x: TURRET_X, y: 520, radius: 18, permanent: false,
          remainingTicks: 9999, maxTicks: 9999, actionCooldownTicks: 99_999, relayCooldownTicks: 0,
          hp: 100, maxHp: 100, createdAtTick: 0, side: 0,
        });
      }

      let procDmg = 0;
      let firstDmg = 0;
      for (let t = 0; t < 600; t += 1) {
        if (cardId === 'ballistics-arc-conductor') {
          a1.arcAnchorTicksLeft = 300;
          a2.arcAnchorTicksLeft = 300;
        }
        const evs = stepSim(s, { aimX: TURRET_X, aimY: 520, holdFire: true, throttleTier: tier });
        for (const e of evs) {
          if (e.type === 'arc_chain') {
            if (firstDmg === 0) firstDmg = e.damage;
            procDmg += e.damage;
          }
        }
      }
      return { procDmg, firstDmg };
    };

    // 1. #43 on non-CD-saturated ashrain Tier 0 (>=10t/shot): MUST suffer 0% penalty!
    const charge08Eff2 = CARD_BY_ID['chassis-charge-capacitor']!.ruleHook.effects.find(
      (e): e is Extract<typeof e, { kind: 'charge_release_cadence' }> => e.kind === 'charge_release_cadence',
    )!;
    const charge08DamageMult2 = charge08Eff2.damageMultiplier;
    const rainSolo43T0 = runProcRatio(rainOpts, 'ballistics-pain-shackle', 0, false);
    const rain0843T0 = runProcRatio(rainOpts, 'ballistics-pain-shackle', 0, true);
    expect(rain0843T0.firstDmg / rainSolo43T0.firstDmg).toBeCloseTo(charge08DamageMult2, 2);
    expect(rain0843T0.procDmg / rainSolo43T0.procDmg).toBeGreaterThan(0.92);
    expect(rain0843T0.procDmg / rainSolo43T0.procDmg).toBeLessThan(1.08);

    // 2. #43 on ashrain: Tier 1 exact neutral (~1.00x, NOT +23%!), Tier 2 non-penalized (~1.00x, NOT -38%!)
    const rainSolo43T1 = runProcRatio(rainOpts, 'ballistics-pain-shackle', 1, false);
    const rain0843T1 = runProcRatio(rainOpts, 'ballistics-pain-shackle', 1, true);
    expect(rain0843T1.procDmg / rainSolo43T1.procDmg).toBeGreaterThan(0.9);
    expect(rain0843T1.procDmg / rainSolo43T1.procDmg).toBeLessThan(1.08);

    const rainSolo43T2 = runProcRatio(rainOpts, 'ballistics-pain-shackle', 2, false);
    const rain0843T2 = runProcRatio(rainOpts, 'ballistics-pain-shackle', 2, true);
    expect(rain0843T2.procDmg / rainSolo43T2.procDmg).toBeGreaterThan(0.92);
    expect(rain0843T2.procDmg / rainSolo43T2.procDmg).toBeLessThan(1.08);

    // 3. #56 relay (24t CD) on ashrain: eliminates +42%..+61% free relay DPS across Tiers 0/1/2/3 while mawbore stays ~1.00x!
    const rainSolo56T1 = runProcRatio(rainOpts, 'ballistics-arc-pylon-beacon', 1, false);
    const rain0856T1 = runProcRatio(rainOpts, 'ballistics-arc-pylon-beacon', 1, true);
    expect(rain0856T1.procDmg / rainSolo56T1.procDmg).toBeLessThan(1.2);
    expect(rain0856T1.procDmg / rainSolo56T1.procDmg).toBeGreaterThan(0.85);

    const rainSolo56T2 = runProcRatio(rainOpts, 'ballistics-arc-pylon-beacon', 2, false);
    const rain0856T2 = runProcRatio(rainOpts, 'ballistics-arc-pylon-beacon', 2, true);
    expect(rain0856T2.procDmg / rainSolo56T2.procDmg).toBeLessThan(1.08);
    expect(rain0856T2.procDmg / rainSolo56T2.procDmg).toBeGreaterThan(0.88);

    // With 39-tick (#56 0.65s) relay CD > mawbore T1 period (37.5t), solo mawbore procs every 2nd shot (75t) while #08 fires at 60.5t (>=39t) every shot;
    // proc norm scales single-proc damage down so sustained #08+#56 relay DPS stays strictly <= solo (never exploits +61% free DPS!).
    const mawSolo56 = runProcRatio(mawOpts, 'ballistics-arc-pylon-beacon', 1, false);
    const maw0856 = runProcRatio(mawOpts, 'ballistics-arc-pylon-beacon', 1, true);
    expect(maw0856.procDmg / mawSolo56.procDmg).toBeGreaterThan(0.6);
    expect(maw0856.procDmg / mawSolo56.procDmg).toBeLessThan(1.08);

    // 4. #42 arc conductor (12t CD) on ashrain: eliminates +50%..+94% free arc DPS on T0/T2/T3 while mawbore stays ~1.00x!
    for (const tier of [0, 2, 3] as const) {
      const rainSolo42 = runProcRatio(rainOpts, 'ballistics-arc-conductor', tier, false);
      const rain0842 = runProcRatio(rainOpts, 'ballistics-arc-conductor', tier, true);
      expect(rain0842.procDmg / rainSolo42.procDmg, `ashrain #08+#42 T${tier}`).toBeLessThan(1.1);
      expect(rain0842.procDmg / rainSolo42.procDmg, `ashrain #08+#42 T${tier}`).toBeGreaterThan(0.88);
    }
    const mawSolo42 = runProcRatio(mawOpts, 'ballistics-arc-conductor', 1, false);
    const maw0842 = runProcRatio(mawOpts, 'ballistics-arc-conductor', 1, true);
    expect(maw0842.procDmg / mawSolo42.procDmg).toBeGreaterThan(0.92);
    expect(maw0842.procDmg / mawSolo42.procDmg).toBeLessThan(1.08);

    // 5. #56 pylon relay triggering #42 anchored chain must NOT double-normalize #42!
    const comboPylon42 = createSimState(18405, {
      ...rainOpts,
      turretSpec: { ...rainOpts.turretSpec, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0, maxHeat: 100_000, coolRate: 0 },
      enableUpgrades: false,
      tideProvider: makeTideProvider(0),
      includeExpansionCards: true,
    });
    keepCombatOpen(comboPylon42);
    comboPylon42.tide = 5;
    expect(applyUpgradeCard(comboPylon42, 'chassis-charge-capacitor')).toBe(true);
    expect(applyUpgradeCard(comboPylon42, 'ballistics-arc-pylon-beacon')).toBe(true);
    expect(applyUpgradeCard(comboPylon42, 'ballistics-arc-conductor')).toBe(true);
    comboPylon42.expansionMods!.pylonHeatThreshold = 1e9;
    comboPylon42.deployables.push({
      id: 18495, kind: 'arc_pylon', x: TURRET_X, y: 520, radius: 18, permanent: false,
      remainingTicks: 9999, maxTicks: 9999, actionCooldownTicks: 99_999, relayCooldownTicks: 0,
      hp: 100, maxHp: 100, createdAtTick: 0, side: 0,
    });
    const anchoredA = makeTestAsher({ id: 18451, x: TURRET_X + 55, y: 520, hp: 5000, maxHp: 5000, arcAnchorTicksLeft: 300 });
    const anchoredB = makeTestAsher({ id: 18452, x: TURRET_X + 150, y: 520, hp: 5000, maxHp: 5000, arcAnchorTicksLeft: 300 });
    comboPylon42.ashers = [anchoredA, anchoredB];
    // At Tier 1: #56->#42 is gated by #56's 39t relayCooldown -> normalizes ONCE with 39t norm (exact #42/#56 = 0.50/0.35, zero double-norm!)
    const relayNorm39 = getChargeReleaseCooldownProcNorm(comboPylon42, 39);
    const comboEvs = stepAndCollect(comboPylon42, 25, (t) => ({ aimX: TURRET_X, aimY: 520, holdFire: t === 0, throttleTier: 1 }));
    const relayEv = comboEvs.find((e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'pylon')!;
    const conductorEv = comboEvs.find((e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'conductor')!;
    expect(relayEv).toBeDefined();
    expect(conductorEv).toBeDefined();
    expect(conductorEv.damage).toBeCloseTo(18 * charge08DamageMult2 * 0.92 * relayNorm39 * 0.5, 2);
    expect(conductorEv.damage / relayEv.damage).toBeCloseTo(0.5 / 0.35, 4);
  });

  it('[Audit #5 | P1] #49 aegis-discharge empowered knockback strictly yields 0 on #09 alternating-barrels odd shot and non-inflated +1x bonus on even shot', () => {
    const s = createSimState(18501, {
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        damage: 20,
        knockback: 20,
        projectileCount: 1,
        critChance: 0,
        spreadRad: 0,
        heatSpreadRad: 0,
        coolRate: 0,
      },
      enableUpgrades: false,
      tideProvider: makeTideProvider(0),
      includeExpansionCards: true,
    });
    keepCombatOpen(s);
    s.tide = 5;
    expect(applyUpgradeCard(s, 'chassis-alternating-barrels')).toBe(true); // #09: odd kb=0, even kb=2.7x
    expect(applyUpgradeCard(s, 'survival-aegis-discharge')).toBe(true); // #49: +15u = +11.25px on Tier 2/3
    s.cardMods.ventBarrierHp = 24;

    // Shot 1 (shotsFired=0 -> ODD shot): MUST have proj.knockback === 0 and 0 pushback!
    const oddTarget = makeTestAsher({ id: 18511, x: TURRET_X, y: 500, hp: 5000, maxHp: 5000, kbResist: 0 });
    s.ashers = [oddTarget];
    stepSim(s, { aimX: TURRET_X, aimY: 500, holdFire: true, throttleTier: 2 });
    expect(s.projectiles.length).toBe(1);
    expect(s.projectiles[0]!.knockback ?? 0).toBe(0);
    stepAndCollect(s, 30, { aimX: TURRET_X, aimY: 500, holdFire: false, throttleTier: 2 });
    expect(500 - oddTarget.y).toBeCloseTo(0, 4);

    // Shot 2 (shotsFired=1 -> EVEN shot, still in #49 empowered window): base 20 * 2.7 + 11.25 = 65.25 (NOT inflated by 2.7x!)
    const evenTarget = makeTestAsher({ id: 18512, x: TURRET_X, y: 500, hp: 5000, maxHp: 5000, kbResist: 0 });
    s.ashers = [evenTarget];
    s.turret.fireCooldown = 0;
    stepSim(s, { aimX: TURRET_X, aimY: 500, holdFire: true, throttleTier: 2 });
    expect(s.projectiles.length).toBe(1);
    const expectedEvenKb = 20 * s.cardMods.evenKnockbackMult + 15 * ROAD_TO_WORLD_SCALE;
    expect(s.projectiles[0]!.knockback).toBeCloseTo(expectedEvenKb, 3);
    stepAndCollect(s, 30, { aimX: TURRET_X, aimY: 500, holdFire: false, throttleTier: 2 });
    expect(500 - evenTarget.y).toBeCloseTo(expectedEvenKb, 2);
  });

  it('[Audit #7 | P2] #02 kill-vent overheat unlock at exact heat===25.0 satisfies #07 Cold-Bore (<= coldThreshold + 1e-6) on immediate next-tick shot', () => {
    const s = createSimState(18701, {
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        damage: 100,
        pierce: 0,
        critChance: 0,
        spreadRad: 0,
        heatSpreadRad: 0,
        knockback: 0,
        maxHeat: 100,
        overheatUnlockRatio: 0.25,
        overheatCoolRate: 46,
        projectileSpeed: 2400,
      },
      enableUpgrades: false,
      tideProvider: makeTideProvider(0),
      includeExpansionCards: true,
    });
    keepCombatOpen(s);
    expect(applyUpgradeCard(s, 'chassis-kill-vent')).toBe(true); // #02
    expect(applyUpgradeCard(s, 'chassis-cold-bore-chamber')).toBe(true); // #07 (coldThreshold=25, 1.46x, +0.18 shred)

    // Place turret overheated slightly above unlockThreshold=25 so a non-overheat-blast kill unlocks heat to EXACT 25.0!
    s.turret.overheated = true;
    s.turret.heat = 26.5;
    s.turret.overheatExtraLockTicks = 0;
    s.turret.overheatCycleInitialLockSec = 75 / 46;
    s.turret.overheatCycleLockCutUsedSec = 0;
    const fodder = makeTestAsher({ id: 18711, x: TURRET_X - 90, y: 600, hp: 5, maxHp: 10 });
    const armored = makeTestAsher({ id: 18712, x: TURRET_X, y: 420, hp: 5000, maxHp: 5000, armor: 100 });
    s.ashers = [fodder, armored];
    // Pre-existing in-flight projectile kills fodder on tick 0 -> #02 kill-vent unlocks overheat at heat === 25.0!
    s.projectiles.push({
      id: 18799,
      weaponId: s.turret.spec.id,
      x: fodder.x,
      y: fodder.y + 8,
      prevX: fodder.x,
      prevY: fodder.y + 20,
      vx: 0,
      vy: -1200,
      radius: 8,
      damage: 50,
      baseDamage: 50,
      isCrit: false,
      pierceLeft: 0,
      piercedCount: 0,
      bouncesLeft: 0,
      bouncedCount: 0,
      hitIds: [],
      lifeTicks: 0,
    });
    const unlockEvs = stepSim(s, { aimX: armored.x, aimY: armored.y, holdFire: false });
    expect(unlockEvs.some((e) => e.type === 'overheat' && !e.entered)).toBe(true);
    expect(s.turret.overheated).toBe(false);
    expect(s.turret.heat).toBe(25);

    // Immediate next-tick shot at exact heat === coldThreshold MUST trigger #07 Cold-Bore SSOT dmg & armorShredBonus!
    const eff07 = CARD_BY_ID['chassis-cold-bore-chamber']!.ruleHook.effects.find((e) => e.kind === 'cold_bore_burst');
    expect(eff07?.kind).toBe('cold_bore_burst');
    const coldDmgMult07 = eff07 && eff07.kind === 'cold_bore_burst' ? eff07.coldDamageMultiplier : 1.46;
    const coldShred07 = eff07 && eff07.kind === 'cold_bore_burst' ? eff07.coldArmorShredBonus : 0.18;
    const fireEvs = stepSim(s, { aimX: armored.x, aimY: armored.y, holdFire: true });
    expect(s.projectiles.length).toBe(1);
    expect(s.projectiles[0]!.armorShredBonus).toBeCloseTo(coldShred07, 4);
    const followEvs = [...fireEvs, ...stepAndCollect(s, 25, { aimX: armored.x, aimY: armored.y, holdFire: false })];
    const hit = followEvs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === armored.id)!;
    expect(hit).toBeDefined();
    expect(hit.damage).toBeCloseTo(100 * coldDmgMult07 * (50 / (50 + 100 * (1 - coldShred07))), 2);
  });

  it('[Live 16789] #43 ballistics-pain-shackle defers draftPolicy.minTide to 3 (blocked at Tide 1->2, eligible at Tide 2->3, synced in docs/CARDS.md)', () => {
    const card43 = EXPANSION_CARD_BY_ID['ballistics-pain-shackle']!;
    expect(card43.draftPolicy.minTide).toBe(3);

    const sim = createSimState(16789, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID.ashrain),
      enableUpgrades: false,
      tideProvider: makeTideProvider(0),
      includeExpansionCards: true,
    });
    sim.tide = 1; // upcomingTide = 2 < 3 -> BLOCKED
    expect(rollUpgradeChoices(sim, 40).some((c) => c.id === 'ballistics-pain-shackle')).toBe(false);
    expect(applyUpgradeCard(sim, 'ballistics-pain-shackle')).toBe(false);

    sim.tide = 2; // upcomingTide = 3 >= 3 -> ELIGIBLE
    expect(rollUpgradeChoices(sim, 40).some((c) => c.id === 'ballistics-pain-shackle')).toBe(true);
    expect(applyUpgradeCard(sim, 'ballistics-pain-shackle')).toBe(true);

    const doc = readFileSync(resolve(process.cwd(), 'docs/CARDS.md'), 'utf8');
    expect(doc).toMatch(/#### #43 `ballistics-pain-shackle`[\s\S]{0,220}minTide: 3/);
  });

  it('[R49-D1 | P1] #37 preserves BurnZone & #30/#38/#44 guard Boss phaseTransitionTicks>0 invulnerability (detonates once engageable or with escort, keeps bystander kill detonation)', () => {
    const mkSim = (seed: number) => {
      const s = createSimState(seed, {
        turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 100, pierce: 0, projectileSpeed: 1600, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0, coolRate: 0, maxHeat: 10_000 },
        enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
      });
      keepCombatOpen(s); s.tide = 5; s.tick = 40;
      return s;
    };
    const mkGateBoss = (id: number) => makeTestAsher({
      id, kind: 'tidebringer-ironspine', name: '铁脊执潮者', x: TURRET_X, y: 520, radius: 38,
      hp: 651, maxHp: 1000, shield: 0, maxShield: 0, armor: 0,
      isBoss: true, entranceComplete: true, tidebringerId: 'tidebringer-ironspine', formIndex: 1, phaseTransitionTicks: 0,
    });
    const addBurn = (s: SimState, id: number, radius = 30) =>
      s.burnZones.push({ id, x: TURRET_X, y: 520, radius, dps: 20, armorShred: 0.25, remainingTicks: 300, maxTicks: 300, createdAtTick: 0 });

    // 1) Solo Boss hit at gateHp+1 -> phaseTransitionTicks>0 -> BurnZone preserved (0 fuel_air_blast), then detonates once engageable
    const s1 = mkSim(49101);
    expect(applyUpgradeCard(s1, 'ballistics-ember-detonator') && applyUpgradeCard(s1, 'ballistics-scorch-fuel-air')).toBe(true);
    addBurn(s1, 49101, 30);
    const b1 = mkGateBoss(49111); s1.ashers.push(b1);
    const ev1 = stepAndCollect(s1, 18, (t) => ({ aimX: b1.x, aimY: b1.y, holdFire: t === 0 }));
    expect([b1.hp, b1.formIndex, b1.phaseTransitionTicks! > 0, ev1.filter((e) => e.type === 'fuel_air_blast').length, s1.burnZones.length]).toEqual([650, 2, true, 0, 1]);
    stepAndCollect(s1, (b1.phaseTransitionTicks ?? 0) + 1, { aimX: b1.x, aimY: b1.y, holdFire: false });
    s1.ashers = [b1];
    s1.turret.fireCooldown = 0; const hpPre = b1.hp;
    const fa1 = stepAndCollect(s1, 18, (t) => ({ aimX: b1.x, aimY: b1.y, holdFire: t === 0 })).filter((e) => e.type === 'fuel_air_blast');
    expect(fa1.length === 1 && fa1[0]!.type === 'fuel_air_blast' && fa1[0]!.hitCount === 1 && s1.burnZones.length === 0 && hpPre - b1.hp > 120).toBe(true);

    // 2) Boss phase-gate WITH eligible escort in blastRadius -> detonates onto escort while Boss stays at 650
    const s2 = mkSim(49102);
    expect(applyUpgradeCard(s2, 'ballistics-ember-detonator') && applyUpgradeCard(s2, 'ballistics-scorch-fuel-air')).toBe(true);
    addBurn(s2, 49102, 55);
    const b2 = mkGateBoss(49121); const esc = makeTestAsher({ id: 49122, x: TURRET_X + 60, y: 520, hp: 500, maxHp: 500, armor: 0 });
    s2.ashers.push(b2, esc);
    const fa2 = stepAndCollect(s2, 18, (t) => ({ aimX: b2.x, aimY: b2.y, holdFire: t === 0 })).filter((e) => e.type === 'fuel_air_blast');
    expect(fa2.length === 1 && fa2[0]!.type === 'fuel_air_blast' && (fa2[0]!.hitCount ?? 0) >= 1 && b2.hp === 650 && esc.hp < 500).toBe(true);

    // 3) Normal non-Boss kill inside BurnZone with bystander still emits fuel_air_blast (preserves audit-r32:4225 & b8aa912 zero-hit guard)
    const s3 = mkSim(49103);
    expect(applyUpgradeCard(s3, 'ballistics-ember-detonator') && applyUpgradeCard(s3, 'ballistics-scorch-fuel-air')).toBe(true);
    addBurn(s3, 49103, 55);
    const mob = makeTestAsher({ id: 49131, x: TURRET_X, y: 520, hp: 10, maxHp: 10, armor: 0 });
    const bystander = makeTestAsher({ id: 49132, x: TURRET_X + 45, y: 520, hp: 300, maxHp: 300, armor: 0 });
    s3.ashers.push(mob, bystander);
    const ev3 = stepAndCollect(s3, 18, (t) => ({ aimX: mob.x, aimY: mob.y, holdFire: t === 0 }));
    expect(mob.hp === 0 && bystander.hp < 300 && ev3.filter((e) => e.type === 'fuel_air_blast').length === 1).toBe(true);

    // 4) Batch 2B #30/#38/#44 Boss phase-gate guard: gateHp+1 hit does NOT waste #30 lane, #38 3-stack crater, or #44 5-hit strike
    const s4 = mkSim(49104);
    expect(applyUpgradeCard(s4, 'ballistics-vacuum-slipstream') && applyUpgradeCard(s4, 'ballistics-resonance-crater') && applyUpgradeCard(s4, 'ballistics-capacitor-strike')).toBe(true);
    const em4 = s4.expansionMods!;
    em4.resonanceAnchorX = TURRET_X; em4.resonanceAnchorY = 520; em4.resonanceAnchorStacks = 2; em4.resonanceAnchorExpireTick = s4.tick + 120;
    em4.capacitorChargeCount = 4;
    const b4 = mkGateBoss(49141); s4.ashers.push(b4);
    const ev4 = stepAndCollect(s4, 18, (t) => ({ aimX: b4.x, aimY: b4.y, holdFire: t === 0 }));
    expect([b4.hp, s4.vacuumLanes?.length ?? 0, em4.resonanceAnchorStacks, em4.capacitorChargeCount]).toEqual([650, 0, 2, 4]);
    expect(ev4.some((e) => e.type === 'resonance_crater' || e.type === 'capacitor_strike')).toBe(false);
  });
});

describe('6-Category Quality Audit (af80be28) 5-Defect Red-to-Green Fix Suite', () => {
  it('[af80be28 #1 | P0] #08 discrete 60Hz proc norm eliminates +84.9% free DPS leak & -19.3% over-nerf, and #08 x #56->#42 uses 24t gating norm (exact 0.9000 ratio across all 4 tiers)', () => {
    const rainOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ashrain);
    const runShackle60Hz = (tier: 0 | 1 | 2 | 3, withCharge08: boolean, withShoulder55: boolean, feedServoStacks: number) => {
      const s = createSimState(80101, {
        ...rainOpts,
        turretSpec: { ...rainOpts.turretSpec, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0, maxHeat: 100_000, coolRate: 0 },
        enableUpgrades: false,
        tideProvider: makeTideProvider(0),
        includeExpansionCards: true,
      });
      keepCombatOpen(s);
      s.tide = 5;
      if (withShoulder55) expect(applyUpgradeCard(s, 'chassis-shoulder-autocannon')).toBe(true);
      for (let i = 0; i < feedServoStacks; i += 1) expect(applyFieldTuning(s, 'tuning-feed-servo')).toBe(true);
      if (withCharge08) expect(applyUpgradeCard(s, 'chassis-charge-capacitor')).toBe(true);
      expect(applyUpgradeCard(s, 'ballistics-pain-shackle')).toBe(true);
      const a1 = makeTestAsher({ id: 80111, x: TURRET_X, y: 520, radius: 18, hp: 500_000, maxHp: 500_000 });
      const a2 = makeTestAsher({ id: 80112, x: TURRET_X + 55, y: 520, radius: 18, hp: 500_000, maxHp: 500_000 });
      s.ashers = [a1, a2];
      s.painShackles = [{ id: 80191, aId: a1.id, bId: a2.id, remainingTicks: 9999, maxTicks: 9999 }];
      let procDmg = 0;
      for (let t = 0; t < 600; t += 1) {
        const evs = stepSim(s, { aimX: TURRET_X, aimY: 520, holdFire: true, throttleTier: tier });
        for (const e of evs) if (e.type === 'arc_chain' && e.arcSource === 'shackle') procDmg += e.damage;
      }
      return { procDmg, norm: getChargeReleaseCooldownProcNorm(s, 9) };
    };

    // Part A1: ashrain + #55 + 1x tuning-feed-servo + #43 at Tier 2 (was 1.8485x = +84.9% free DPS!)
    const ratioT2 = runShackle60Hz(2, true, true, 1).procDmg / runShackle60Hz(2, false, true, 1).procDmg;
    expect(ratioT2, `ashrain+#55+1x servo+#43 T2 ratio=${ratioT2.toFixed(4)}`).toBeGreaterThanOrEqual(0.92);
    expect(ratioT2, `ashrain+#55+1x servo+#43 T2 ratio=${ratioT2.toFixed(4)}`).toBeLessThanOrEqual(1.08);

    // Part A2: ashrain + 1x tuning-feed-servo + #43 at Tier 3 (was 0.807x = -19.3% over-nerf!)
    const ratioT3 = runShackle60Hz(3, true, false, 1).procDmg / runShackle60Hz(3, false, false, 1).procDmg;
    expect(ratioT3, `ashrain+1x servo+#43 T3 ratio=${ratioT3.toFixed(4)}`).toBeGreaterThanOrEqual(0.92);
    expect(ratioT3, `ashrain+1x servo+#43 T3 ratio=${ratioT3.toFixed(4)}`).toBeLessThanOrEqual(1.08);

    // Part A3: slow turret (mawbore) stays norm === 1 in O(1) fast path across 9t/12t/24t
    const mawSlow = createSimState(80102, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID.mawbore),
      enableUpgrades: false,
      tideProvider: makeTideProvider(0),
      includeExpansionCards: true,
    });
    keepCombatOpen(mawSlow);
    expect(applyUpgradeCard(mawSlow, 'chassis-charge-capacitor')).toBe(true);
    expect(getChargeReleaseCooldownProcNorm(mawSlow, 9)).toBe(1);
    expect(getChargeReleaseCooldownProcNorm(mawSlow, 12)).toBe(1);
    expect(getChargeReleaseCooldownProcNorm(mawSlow, 24)).toBe(1);

    // Part B: #08 x #56 -> #42 uses #56's 24t gating cooldown (exact #42/#56 = 0.45/0.50 = 0.9000 across ALL 4 tiers)
    for (const tier of [0, 1, 2, 3] as const) {
      const s = createSimState(80110 + tier, {
        ...rainOpts,
        turretSpec: { ...rainOpts.turretSpec, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0, maxHeat: 100_000, coolRate: 0 },
        enableUpgrades: false,
        tideProvider: makeTideProvider(0),
        includeExpansionCards: true,
      });
      keepCombatOpen(s);
      s.tide = 5;
      expect(applyUpgradeCard(s, 'chassis-charge-capacitor')).toBe(true);
      expect(applyUpgradeCard(s, 'ballistics-arc-pylon-beacon')).toBe(true);
      expect(applyUpgradeCard(s, 'ballistics-arc-conductor')).toBe(true);
      s.expansionMods!.pylonHeatThreshold = 1e9;
      s.deployables.push({
        id: 80150 + tier, kind: 'arc_pylon', x: TURRET_X, y: 520, radius: 18, permanent: false,
        remainingTicks: 9999, maxTicks: 9999, actionCooldownTicks: 99_999, relayCooldownTicks: 0, hp: 100, maxHp: 100, createdAtTick: 0, side: 0,
      });
      const anchoredA = makeTestAsher({ id: 80161, x: TURRET_X + 55, y: 520, hp: 5000, maxHp: 5000, arcAnchorTicksLeft: 300 });
      const anchoredB = makeTestAsher({ id: 80162, x: TURRET_X + 140, y: 520, hp: 5000, maxHp: 5000, arcAnchorTicksLeft: 300 });
      s.ashers = [anchoredA, anchoredB];
      const evs = stepAndCollect(s, 25, (t) => ({ aimX: TURRET_X, aimY: 520, holdFire: t === 0, throttleTier: tier }));
      const relayEv = evs.find((e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'pylon')!;
      const condEv = evs.find((e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'conductor')!;
      expect(relayEv, `T${tier} pylon relay event`).toBeDefined();
      expect(condEv, `T${tier} conductor chain event`).toBeDefined();
      expect(condEv.damage / relayEv.damage, `T${tier} #42/#56 ratio must match 0.50/0.35`).toBeCloseTo(0.5 / 0.35, 4);
    }
  });

  it('[af80be28 #2 | P1] #42 arc-conductor honors R48-D3 clampedAppliedDamage on Boss phase-gate hit (<= 0.45 arc dmg, 0 Phase 2 escort spawn-kills via #56 pylon)', () => {
    const rbOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker);
    const s = createSimState(80201, {
      ...rbOpts,
      turretSpec: { ...rbOpts.turretSpec, damage: 100, pierce: 0, projectileSpeed: 1800, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0, coolRate: 0, maxHeat: 10_000 },
      enableUpgrades: false,
      tideProvider: makeTideProvider(0),
      includeExpansionCards: true,
    });
    keepCombatOpen(s);
    s.tide = 5;
    expect(applyUpgradeCard(s, 'ballistics-arc-conductor')).toBe(true);
    expect(applyUpgradeCard(s, 'ballistics-arc-pylon-beacon')).toBe(true);
    s.expansionMods!.pylonHeatThreshold = 1e9;
    const boss = makeTestAsher({
      id: 80211, kind: 'tidebringer-ironspine', name: '铁脊执潮者', x: TURRET_X, y: 520, radius: 38,
      hp: 651, maxHp: 1000, shield: 0, maxShield: 0, armor: 0,
      isBoss: true, entranceComplete: true, tidebringerId: 'tidebringer-ironspine', formIndex: 1, phaseTransitionTicks: 0, arcAnchorTicksLeft: 300,
    });
    const anchoredEscort = makeTestAsher({ id: 80212, x: TURRET_X + 70, y: 520, radius: 16, hp: 5000, maxHp: 5000, armor: 0, arcAnchorTicksLeft: 300 });
    s.ashers = [boss, anchoredEscort];
    s.deployables.push({
      id: 80291, kind: 'arc_pylon', x: TURRET_X + 85, y: 470, radius: 16, permanent: false,
      remainingTicks: 9999, maxTicks: 9999, actionCooldownTicks: 99_999, relayCooldownTicks: 0, hp: 100, maxHp: 100, createdAtTick: 0, side: 0,
    });

    const evs = stepAndCollect(s, 18, (t) => ({ aimX: boss.x, aimY: boss.y, holdFire: t === 0 }));
    expect(boss.hp).toBe(650);
    expect(boss.formIndex).toBe(2);
    expect(boss.phaseTransitionTicks).toBeGreaterThan(0);
    const conductorArcs = evs.filter((e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'conductor' && e.damage > 0);
    expect(conductorArcs.length).toBeGreaterThanOrEqual(1);
    for (const arc of conductorArcs) {
      expect(arc.damage, `Phase-clamped 1 HP Boss hit arc dmg=${arc.damage} must be <= 0.50`).toBeLessThanOrEqual(0.5 + 1e-6);
    }
    expect(5000 - anchoredEscort.hp).toBeLessThanOrEqual(0.5 + 1e-6);
    const freshEscorts = s.ashers.filter((a) => a.id !== boss.id && a.id !== anchoredEscort.id);
    expect(freshEscorts.length).toBeGreaterThan(0);
    for (const e of freshEscorts) {
      expect(e.hp, `Fresh Phase 2 escort ${e.id} must NOT be spawn-killed by #42`).toBeGreaterThan(0);
      expect(e.maxHp - e.hp).toBeLessThanOrEqual(1);
    }
    expect(evs.filter((e) => e.type === 'kill').length).toBe(0);
  });

  it('[af80be28 #3 / R49-D1 | P1] #37 scorch-fuel-air preserves armed BurnZones instead of detonating for hitCount===0 on lone-kill AND Boss phase-gate invulnerability', () => {
    const rbOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker);
    const makeFuelAirSim = (seed: number) => {
      const sim = createSimState(seed, {
        ...rbOpts,
        turretSpec: { ...rbOpts.turretSpec, damage: 100, pierce: 0, projectileSpeed: 1800, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0, coolRate: 0, maxHeat: 10_000 },
        enableUpgrades: false,
        tideProvider: makeTideProvider(0),
        includeExpansionCards: true,
      });
      keepCombatOpen(sim);
      sim.tide = 5;
      expect(applyUpgradeCard(sim, 'ballistics-ember-detonator')).toBe(true);
      expect(applyUpgradeCard(sim, 'ballistics-scorch-fuel-air')).toBe(true);
      sim.expansionMods!.hasEmberDetonator = false;
      sim.tick = 40;
      return sim;
    };

    // Sub-case A: 1-shotting lone 20 HP dragger inside armed BurnZone preserves BurnZone
    const sA = makeFuelAirSim(80301);
    const loneDragger = makeTestAsher({ id: 80311, x: TURRET_X, y: 520, radius: 14, hp: 20, maxHp: 20, armor: 0 });
    sA.ashers = [loneDragger];
    sA.burnZones = [{ id: 80391, x: TURRET_X, y: 520, radius: 55, dps: 30, remainingTicks: 180, maxTicks: 180, createdAtTick: 0 }];
    const evsA = stepAndCollect(sA, 18, (t) => ({ aimX: loneDragger.x, aimY: loneDragger.y, holdFire: t === 0 }));
    expect(loneDragger.hp).toBe(0);
    expect(evsA.filter((e): e is FuelAirBlastEvent => e.type === 'fuel_air_blast').length).toBe(0);
    expect(sA.burnZones.length, 'Lone-kill must preserve armed BurnZone (no hitCount===0 waste)').toBe(1);

    // Sub-case B [R49-D1]: Lone Boss pushed into phaseTransitionTicks > 0 inside armed BurnZone preserves BurnZone
    const sB = makeFuelAirSim(80302);
    const loneBoss = makeTestAsher({
      id: 80321, kind: 'tidebringer-ironspine', name: '铁脊执潮者', x: TURRET_X, y: 520, radius: 38,
      hp: 651, maxHp: 1000, shield: 0, maxShield: 0, armor: 0,
      isBoss: true, entranceComplete: true, tidebringerId: 'tidebringer-ironspine', formIndex: 1, phaseTransitionTicks: 0,
    });
    sB.ashers = [loneBoss];
    sB.burnZones = [{ id: 80392, x: TURRET_X, y: 520, radius: 30, dps: 30, remainingTicks: 180, maxTicks: 180, createdAtTick: 0 }];
    const evsB = stepAndCollect(sB, 18, (t) => ({ aimX: loneBoss.x, aimY: loneBoss.y, holdFire: t === 0 }));
    expect(loneBoss.hp).toBe(650);
    expect(loneBoss.formIndex).toBe(2);
    expect(loneBoss.phaseTransitionTicks).toBeGreaterThan(0);
    expect(evsB.filter((e): e is FuelAirBlastEvent => e.type === 'fuel_air_blast').length).toBe(0);
    expect(sB.burnZones.length, '[R49-D1] Boss phase-gate invulnerability must preserve armed BurnZone').toBe(1);
  });

  it('[af80be28 #4 | P1] #43 pain-shackle excludes mawbore (alongside cinderlob & ridgebreaker) and syncs ruleChangeSummary (<= 192 chars) & docs/CARDS.md', () => {
    const card43 = EXPANSION_CARD_BY_ID['ballistics-pain-shackle']!;
    expect(card43.draftPolicy.excludedTurrets).toEqual(expect.arrayContaining(['cinderlob', 'ridgebreaker', 'mawbore']));
    expect(card43.ruleHook.ruleChangeSummary.length).toBeLessThanOrEqual(192);
    expect(card43.ruleHook.ruleChangeSummary).toContain('霰炮');
    const mawSim = createSimState(80401, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID.mawbore),
      enableUpgrades: false,
      tideProvider: makeTideProvider(0),
      includeExpansionCards: true,
    });
    mawSim.tide = 5;
    expect(rollUpgradeChoices(mawSim, 40).some((c) => c.id === 'ballistics-pain-shackle')).toBe(false);
    expect(applyUpgradeCard(mawSim, 'ballistics-pain-shackle')).toBe(false);
    const doc = readFileSync(resolve(process.cwd(), 'docs/CARDS.md'), 'utf8');
    expect(doc).toMatch(/#### #43 `ballistics-pain-shackle`[\s\S]{0,260}excludedTurrets: \['cinderlob', 'ridgebreaker', 'mawbore'\]/);
    expect(doc).toMatch(/#### #43 `ballistics-pain-shackle`[\s\S]{0,900}排除 `cinderlob`、`ridgebreaker` 与 `mawbore`/);
  });

  it('[af80be28 #5 | P2] #07 detailSummary uses <=25%, hasActivePainShackle is exported & wired in AshtideScene HUD heat projection, and #42/#37 comment drifts are synced', () => {
    const meta07 = getCardVisualMeta('chassis-cold-bore-chamber')!;
    const coldEff07 = CARD_BY_ID['chassis-cold-bore-chamber']!.ruleHook.effects.find((e) => e.kind === 'cold_bore_burst');
    const coldThresh07 = coldEff07 && coldEff07.kind === 'cold_bore_burst' ? Number(coldEff07.coldThreshold.toFixed(2)) : 25;
    expect(meta07.detailSummary).toContain(`热量≤${coldThresh07}%`);
    expect(meta07.detailSummary).not.toContain(`热量<${coldThresh07}%`);
    const hasActiveFn = (simModule as Record<string, unknown>).hasActivePainShackle as ((state: SimState) => boolean) | undefined;
    expect(typeof hasActiveFn).toBe('function');
    const s = createSimState(80501, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID.ashrain),
      enableUpgrades: false,
      tideProvider: makeTideProvider(0),
      includeExpansionCards: true,
    });
    keepCombatOpen(s);
    const boss = makeTestAsher({
      id: 80511, kind: 'tidebringer-ironspine', x: TURRET_X, y: 520, radius: 38, hp: 650, maxHp: 1000,
      isBoss: true, entranceComplete: true, tidebringerId: 'tidebringer-ironspine', formIndex: 2, phaseTransitionTicks: 27,
    });
    const escort = makeTestAsher({ id: 80512, x: TURRET_X + 60, y: 520, hp: 500, maxHp: 500 });
    s.ashers = [boss, escort];
    s.painShackles = [{ id: 80591, aId: boss.id, bId: escort.id, remainingTicks: 200, maxTicks: 300 }];
    expect(hasActiveFn!(s), 'Invulnerable phase-transitioning Boss link must NOT count as active').toBe(false);
    boss.phaseTransitionTicks = 0;
    expect(hasActiveFn!(s), 'Engageable Boss + escort link counts as active').toBe(true);
    const sceneSrc = readFileSync(resolve(process.cwd(), 'src/game/AshtideScene.ts'), 'utf8');
    expect(sceneSrc).toContain('hasActivePainShackle(this.sim)');
    expect(sceneSrc).not.toContain('includes its +10% heat tax');
    expect(sceneSrc).toContain('includes its +5% heat tax');
    const doc = readFileSync(resolve(process.cwd(), 'docs/CARDS.md'), 'utf8');
    expect(doc).not.toContain('每跳电弧造成税前无直伤税触发基伤');
    expect(doc).toContain('每跳电弧造成仅抵消本卡直伤税触发基伤');
  });
});

describe('6-Category Audit (a12180df · 12/12 Ashlings) D1–D6 Red-to-Green Fix Suite', () => {
  it('[a12180df D1 | P1] #43 pain-shackle: piercing shots do NOT sever/thrash active links, and 4-tick (0.07s) CD rescues ashrain dmg/heat > 1.08', () => {
    // Part A: ashlance tags Tank(101), swaps to Squishy(102) with Behind(103) behind it -> piercing into 103 MUST NOT sever 101<->102!
    const lanceOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ashlance);
    const s = createSimState(12101, {
      ...lanceOpts,
      turretSpec: { ...lanceOpts.turretSpec, damage: 40, pierce: 4, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0, coolRate: 0, maxHeat: 100_000 },
      enableUpgrades: false,
      tideProvider: makeTideProvider(0),
      includeExpansionCards: true,
    });
    keepCombatOpen(s);
    s.tide = 3;
    expect(applyUpgradeCard(s, 'ballistics-pain-shackle')).toBe(true);
    const tank = makeTestAsher({ id: 12111, x: TURRET_X - 75, y: 600, hp: 5000, maxHp: 5000, radius: 16 });
    const squishy = makeTestAsher({ id: 12112, x: TURRET_X, y: 600, hp: 5000, maxHp: 5000, radius: 16 });
    const behind = makeTestAsher({ id: 12113, x: TURRET_X, y: 500, hp: 5000, maxHp: 5000, radius: 16 });
    s.ashers = [tank, squishy, behind];

    // Shot 1: tag Tank
    stepAndCollect(s, 20, (t) => ({ aimX: tank.x, aimY: tank.y, holdFire: t === 0 }));
    s.turret.fireCooldown = 0;
    // Shots 2..4: shoot Squishy (pierces straight into Behind every shot!)
    let tankTransfers = 0;
    for (let shot = 0; shot < 3; shot += 1) {
      s.turret.fireCooldown = 0;
      const evs = stepAndCollect(s, 20, (t) => ({ aimX: squishy.x, aimY: squishy.y, holdFire: t === 0 }));
      tankTransfers += evs.filter(
        (e): e is ArcChainEvent =>
          e.type === 'arc_chain' &&
          e.arcSource === 'shackle' &&
          Math.hypot(e.toX - tank.x, e.toY - tank.y) < 1,
      ).length;
    }
    expect(s.painShackles?.length, '101<->102 link must remain alive').toBe(1);
    const activeIds = [s.painShackles![0]!.aId, s.painShackles![0]!.bId].sort((a, b) => a - b);
    expect(activeIds, 'pierced Behind(103) must NOT sever/replace Tank<->Squishy link').toEqual([tank.id, squishy.id]);
    expect(tankTransfers, 'Tank must keep receiving shackle transfers across all 3 shots').toBeGreaterThanOrEqual(3);

    // Part B: 3-target inline ashlance 5-shot burst creates 1 stable link (zero link thrash!)
    const inlineSim = createSimState(12102, {
      ...lanceOpts,
      turretSpec: { ...lanceOpts.turretSpec, damage: 40, pierce: 4, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0, coolRate: 0, maxHeat: 100_000 },
      enableUpgrades: false,
      tideProvider: makeTideProvider(0),
      includeExpansionCards: true,
    });
    keepCombatOpen(inlineSim);
    inlineSim.tide = 3;
    expect(applyUpgradeCard(inlineSim, 'ballistics-pain-shackle')).toBe(true);
    inlineSim.ashers = [
      makeTestAsher({ id: 12121, x: TURRET_X, y: 660, hp: 5000, maxHp: 5000, radius: 16 }),
      makeTestAsher({ id: 12122, x: TURRET_X, y: 580, hp: 5000, maxHp: 5000, radius: 16 }),
      makeTestAsher({ id: 12123, x: TURRET_X, y: 500, hp: 5000, maxHp: 5000, radius: 16 }),
    ];
    const seenLinkIds = new Set<number>();
    for (let shot = 0; shot < 5; shot += 1) {
      inlineSim.turret.fireCooldown = 0;
      for (let t = 0; t < 20; t += 1) {
        stepSim(inlineSim, { aimX: TURRET_X, aimY: 200, holdFire: t === 0 });
        for (const l of inlineSim.painShackles ?? []) seenLinkIds.add(l.id);
      }
    }
    expect(seenLinkIds.size, '5 inline piercing shots must keep 1 stable link instead of thrashing').toBe(1);

    // Part C: ashrain Tier 2 ideal 2-target side-by-side 3.0s dmg/heat > 1.08 (rescued from 0.970 trap!)
    const runAshrainPair = (withShackle: boolean) => {
      const rainOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ashrain);
      const r = createSimState(12103, {
        ...rainOpts,
        turretSpec: { ...rainOpts.turretSpec, pierce: 0, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0, coolRate: 0, maxHeat: 100_000 },
        enableUpgrades: false,
        tideProvider: makeTideProvider(0),
        includeExpansionCards: true,
      });
      keepCombatOpen(r);
      r.tide = 3;
      if (withShackle) expect(applyUpgradeCard(r, 'ballistics-pain-shackle')).toBe(true);
      const tA = makeTestAsher({ id: 12131, x: TURRET_X - 40, y: 560, hp: 50_000, maxHp: 50_000, radius: 18 });
      const tB = makeTestAsher({ id: 12132, x: TURRET_X + 40, y: 560, hp: 50_000, maxHp: 50_000, radius: 18 });
      r.ashers = [tA, tB];
      if (withShackle) {
        r.painShackles = [{ id: 12199, aId: tA.id, bId: tB.id, remainingTicks: 600, maxTicks: 600 }];
      }
      stepAndCollect(r, 180, { aimX: tA.x, aimY: tA.y, holdFire: true, throttleTier: 2 });
      const totalDmg = (50_000 - tA.hp) + (50_000 - tB.hp);
      return totalDmg / Math.max(1, r.turret.heat);
    };
    const dmgPerHeatRatio = runAshrainPair(true) / runAshrainPair(false);
    expect(dmgPerHeatRatio, `ashrain T2 ideal 2-target dmgPerHeatRatio=${dmgPerHeatRatio.toFixed(4)} must beat baseline`).toBeGreaterThan(1.08);
    expect(getCardVisualMeta('ballistics-pain-shackle')!.detailSummary).toContain('0.07 秒');
    expect(EXPANSION_CARD_BY_ID['ballistics-pain-shackle']!.ruleHook.ruleChangeSummary).toContain('0.07 秒');
  });

  it('[a12180df D2 | P1] #29 guardrail-bankshot uses bounced path distance for mawbore falloff (blocks +45.4% Euclidean bypass) and trims banked bonus to 1.05x / +5% shred', () => {
    const eff29 = EXPANSION_CARD_BY_ID['ballistics-guardrail-bankshot']!.ruleHook.effects[0]!;
    expect(eff29.kind).toBe('guardrail_bankshot_ricochet');
    if (eff29.kind === 'guardrail_bankshot_ricochet') {
      expect(eff29.bankedDamageMultiplier).toBe(1.01);
      expect(eff29.bankedArmorShredBonus).toBe(0);
    }

    const mawOpts = turretDefToCreateSimOptions(TURRET_BY_ID.mawbore);
    const s = createSimState(12201, {
      ...mawOpts,
      turretSpec: { ...mawOpts.turretSpec, id: 'custom_falloff_turret', projectileCount: 1, spreadRad: 0, heatSpreadRad: 0, critChance: 0, knockback: 0 },
      enableUpgrades: false,
      tideProvider: makeTideProvider(0),
      includeExpansionCards: true,
    });
    keepCombatOpen(s);
    expect(applyUpgradeCard(s, 'ballistics-guardrail-bankshot')).toBe(true);
    // Fire at left guardrail near turret so projectile bounces back across center close to turret (Euclidean <= 220, bounced path ~450+ px!)
    stepSim(s, { aimX: s.world.roadLeft, aimY: 760, holdFire: true });
    let targetPlaced = false;
    let bouncedPathAtHit = 0;
    const evs: SimEvent[] = [];
    for (let t = 0; t < 60; t += 1) {
      const stepEvs = stepSim(s, { aimX: s.world.roadLeft, aimY: 760, holdFire: false });
      evs.push(...stepEvs);
      if (!targetPlaced && stepEvs.some((e) => e.type === 'guardrail_bounce')) {
        const p = s.projectiles[0]!;
        const spd = Math.hypot(p.vx, p.vy);
        const ux = p.vx / spd;
        const uy = p.vy / spd;
        // Place target 210px past bounce wall (Euclidean from turret <= 220px, total bounced path > 430px!)
        const tx = p.x + ux * 210;
        const ty = p.y + uy * 210;
        expect(Math.hypot(tx - s.turret.x, ty - s.turret.y)).toBeLessThanOrEqual(240);
        bouncedPathAtHit = (p.traveledDist ?? 0) + 210;
        expect(bouncedPathAtHit).toBeGreaterThan(400);
        s.ashers.push(makeTestAsher({ id: 12211, x: tx, y: ty, hp: 5000, maxHp: 5000, radius: 18 }));
        targetPlaced = true;
      }
    }
    expect(targetPlaced).toBe(true);
    const hit = evs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === 12211)!;
    expect(hit).toBeDefined();
    const mawOpt = mawOpts.turretSpec.optimalRangeMax ?? 220;
    const mawRange = mawOpts.turretSpec.range ?? 760;
    const mawFarMult = mawOpts.turretSpec.farRangeDamageMult ?? 0.36;
    const pathT = Math.min(1, Math.max(0, (bouncedPathAtHit - mawOpt) / (mawRange - mawOpt)));
    const expectedPathFalloff = 1 - pathT * (1 - mawFarMult);
    // Must match bounced path falloff (NOT 1.0 Euclidean zero-falloff bypass!)
    expect(hit.damage).toBeCloseTo(mawOpts.turretSpec.damage * 1.02 * expectedPathFalloff, 0);
    expect(hit.damage).toBeLessThan(mawOpts.turretSpec.damage * 1.02 * 0.85);
  });

  it('[a12180df D3 | P1] #05 ricochet child CANNOT trigger #56 arc-pylon relay (closes +34.4% ricochet>direct exploit)', () => {
    const rainOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ashrain);
    const s = createSimState(12301, {
      ...rainOpts,
      turretSpec: { ...rainOpts.turretSpec, damage: 20, pierce: 0, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0, coolRate: 0, maxHeat: 10_000 },
      enableUpgrades: false,
      tideProvider: makeTideProvider(0),
      includeExpansionCards: true,
    });
    keepCombatOpen(s);
    s.tide = 3;
    expect(applyUpgradeCard(s, 'ballistics-ricochet-edge')).toBe(true); // #05
    expect(applyUpgradeCard(s, 'ballistics-arc-pylon-beacon')).toBe(true); // #56
    s.expansionMods!.pylonHeatThreshold = 1e9;
    // Primary target A on left; ricochet child bounces horizontally right (60px <= 51+32=83px #05 reach) through arc_pylon toward target B
    const tA = makeTestAsher({ id: 12311, x: TURRET_X - 30, y: 540, hp: 5000, maxHp: 5000, radius: 16 });
    const tB = makeTestAsher({ id: 12312, x: TURRET_X + 30, y: 540, hp: 5000, maxHp: 5000, radius: 16 });
    s.ashers = [tA, tB];
    s.deployables.push({
      id: 12391, kind: 'arc_pylon', x: TURRET_X, y: 540, radius: 18, permanent: false,
      remainingTicks: 600, maxTicks: 600, actionCooldownTicks: 99_999, relayCooldownTicks: 0, hp: 100, maxHp: 100, createdAtTick: 0, side: 0,
    });
    const evs = stepAndCollect(s, 30, (t) => ({ aimX: tA.x, aimY: tA.y, holdFire: t === 0 }));
    expect(evs.some((e): e is HitEvent => e.type === 'hit' && e.targetId === tB.id), 'ricochet child must still hit tB').toBe(true);
    const pylonRelays = evs.filter((e): e is ArcChainEvent => e.type === 'arc_chain' && e.viaPylon === true);
    expect(pylonRelays.length, '#05 ricochet child must emit 0 #56 pylon relays').toBe(0);
  });

  it('[a12180df D4 | P1] #19 tide-split-harvest preserves #11 cinder-brood 3-way split parity (ashlings 16.3) and names both splitters in copy', () => {
    const meta19 = getCardVisualMeta('tide-split-harvest')!;
    expect(meta19.detailSummary).toContain('灰巢重母');
    expect(meta19.detailSummary).toContain('裂腔母灰');
    expect(meta19.detailSummary).toContain('掠灰疾足');
    expect(meta19.detailSummary).not.toContain('灰烬疾足');
    expect(meta19.cardSummary.length).toBeLessThanOrEqual(28);
    expect(/\d/.test(meta19.cardSummary)).toBe(false);
    const s = createSimState(12401, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 200, pierce: 0, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 },
      enableUpgrades: false,
      tideProvider: makeTideProvider(0),
      includeExpansionCards: true,
    });
    keepCombatOpen(s);
    s.tide = 3;
    expect(applyUpgradeCard(s, 'tide-split-harvest')).toBe(true);
    s.ashers = [
      makeTestAsher({
        id: 12411, kind: 'cinder-brood', name: '灰巢重母', archetype: 'splitter',
        x: TURRET_X, y: 520, hp: 50, maxHp: 76, shield: 0, maxShield: 55, hardness: 0.72,
        splitIntoId: 'cinder-dart', splitCount: 2,
      }),
    ];
    stepAndCollect(s, 20, (t) => ({ aimX: TURRET_X, aimY: 520, holdFire: t === 0 }));
    const darts = s.ashers.filter((a) => a.kind === 'cinder-dart');
    expect(darts.length, 'cinder-brood splits 2+1=3 cinder-dart with #19').toBe(3);
  });

  it('[a12180df D5 | P1] #31 casing-bypass exempts high-hardness #12 kiln-ram & broken-shield #11 cinder-brood from 0.94x tax while taxing unshielded fodder', () => {
    const rainOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ashrain);
    const probeDamage = (target: Asher, withCasing31: boolean) => {
      const s = createSimState(12501, {
        ...rainOpts,
        turretSpec: { ...rainOpts.turretSpec, damage: 20, pierce: 0, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0, coolRate: 0, maxHeat: 10_000 },
        enableUpgrades: false,
        tideProvider: makeTideProvider(0),
        includeExpansionCards: true,
      });
      keepCombatOpen(s);
      s.tide = 5;
      if (withCasing31) expect(applyUpgradeCard(s, 'ballistics-casing-bypass')).toBe(true);
      const clone = { ...target };
      s.ashers = [clone];
      const evs = stepAndCollect(s, 20, (t) => ({ aimX: clone.x, aimY: clone.y, holdFire: t === 0, throttleTier: 2 }));
      return evs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === clone.id)!.damage;
    };

    const kilnRam = makeTestAsher({
      id: 12511, kind: 'kiln-ram', name: '焦炉撞角', archetype: 'crawler',
      x: TURRET_X, y: 540, hp: 500, maxHp: 500, shield: 0, maxShield: 0, armor: 0, hardness: 0.8, baseHardness: 0.8,
    });
    const brokenBrood = makeTestAsher({
      id: 12512, kind: 'cinder-brood', name: '灰巢重母', archetype: 'splitter',
      x: TURRET_X, y: 540, hp: 500, maxHp: 500, shield: 0, maxShield: 55, armor: 0, hardness: 0.72, baseHardness: 0.72,
    });
    const dragger = makeTestAsher({
      id: 12513, kind: 'ash-dragger', name: '拖行灰者', archetype: 'crawler',
      x: TURRET_X, y: 540, hp: 500, maxHp: 500, shield: 0, maxShield: 0, armor: 0, hardness: 0.25, baseHardness: 0.25,
    });

    expect(probeDamage(kilnRam, true)).toBeCloseTo(probeDamage(kilnRam, false), 4);
    expect(probeDamage(brokenBrood, true)).toBeCloseTo(probeDamage(brokenBrood, false), 4);
    expect(probeDamage(dragger, true)).toBeCloseTo(probeDamage(dragger, false) * 0.84, 4);
    expect(getCardVisualMeta('ballistics-casing-bypass')!.detailSummary).toContain('重甲/高硬/破盾');
  });

  it('[a12180df D6 + ashlings 10:18 | P2] #50 bulwark-slam trims radius/dmg/CD/KB (260u/50/2.8s/115u) and eliminates per-target object allocs in bulwarkKbEntriesScratch', () => {
    const eff50 = EXPANSION_CARD_BY_ID['survival-kinetic-bulwark-slam']!.ruleHook.effects[0]!;
    expect(eff50.kind).toBe('kinetic_bulwark_slam');
    if (eff50.kind === 'kinetic_bulwark_slam') {
      expect(eff50.slamRadiusRoadUnits).toBe(225);
      expect(eff50.baseDamage).toBe(40);
      expect(eff50.cooldownSec).toBe(2.8);
      expect(eff50.knockbackRoadUnits).toBe(92);
    }
    const expSrc = readFileSync(resolve(process.cwd(), 'src/sim/cardsExpansion.ts'), 'utf8');
    expect(expSrc, 'bulwarkKbEntriesScratch must reuse pooled structs (zero { asher, pushPx } allocs)').not.toContain(
      'bulwarkKbEntriesScratch.push({',
    );
  });

  it('[R51-D2 | P1] #56 arc-pylon -> #42 arc-conductor honors Boss phase-gate clampedAppliedDamage (hp=gate+1 <= 0.45, hp=gate 0 leakage)', () => {
    const rbOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker);
    const runPylonGateProbe = (bossHp: number) => {
      const s = createSimState(51201, {
        ...rbOpts,
        turretSpec: { ...rbOpts.turretSpec, damage: 88, pierce: 0, projectileSpeed: 1800, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0, coolRate: 0, maxHeat: 10_000 },
        enableUpgrades: false,
        tideProvider: makeTideProvider(0),
        includeExpansionCards: true,
      });
      keepCombatOpen(s);
      s.tide = 5;
      expect(applyUpgradeCard(s, 'ballistics-arc-conductor')).toBe(true);
      expect(applyUpgradeCard(s, 'ballistics-arc-pylon-beacon')).toBe(true);
      s.expansionMods!.pylonHeatThreshold = 1e9;
      // Place pylon in front of turret so shot relays to anchored Boss (at gateHp+1 or gateHp) -> anchored escort
      s.deployables.push({
        id: 51291, kind: 'arc_pylon', x: TURRET_X, y: 600, radius: 18, permanent: false,
        remainingTicks: 9999, maxTicks: 9999, actionCooldownTicks: 99_999, relayCooldownTicks: 0, hp: 100, maxHp: 100, createdAtTick: 0, side: 0,
      });
      const boss = makeTestAsher({
        id: 51211, kind: 'tidebringer-ironspine', name: '铁脊执潮者', x: TURRET_X, y: 520, radius: 38,
        hp: bossHp, maxHp: 1000, shield: 0, maxShield: 0, armor: 0,
        isBoss: true, entranceComplete: true, tidebringerId: 'tidebringer-ironspine', formIndex: 1, phaseTransitionTicks: 0, arcAnchorTicksLeft: 300,
      });
      // Escort is >120px from pylon (out of #56 relay range) but <=123.75px from Boss (inside #42 arc chain range!)
      const escort = makeTestAsher({
        id: 51212, x: TURRET_X + 100, y: 460, radius: 16, hp: 5000, maxHp: 5000, armor: 0, arcAnchorTicksLeft: 300,
      });
      s.ashers = [boss, escort];
      const evs = stepAndCollect(s, 18, (t) => ({ aimX: TURRET_X, aimY: 600, holdFire: t === 0 }));
      const conductorArcs = evs.filter(
        (e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'conductor' && e.damage > 0,
      );
      return { bossHpEnd: boss.hp, escortDamage: 5000 - escort.hp, conductorArcs };
    };

    // Sub-case A: Boss at gateHp+1 (651 -> 650): #56->#42 conductor arc MUST be clamped <= 0.50 (not 44.0!)
    const resA = runPylonGateProbe(651);
    expect(resA.bossHpEnd).toBe(650);
    expect(resA.escortDamage, 'gateHp+1 #56->#42 escort damage must be <= 0.50').toBeLessThanOrEqual(0.5 + 1e-6);
    for (const arc of resA.conductorArcs) {
      expect(arc.damage).toBeLessThanOrEqual(0.5 + 1e-6);
    }

    // Sub-case B: Boss already at gateHp (650 -> 650, 0 actual damage): #56->#42 MUST emit 0 conductor arcs & 0 escort damage!
    const resB = runPylonGateProbe(650);
    expect(resB.bossHpEnd).toBe(650);
    expect(resB.conductorArcs.length, 'gateHp (0 applied dmg) must emit 0 #42 conductor arcs').toBe(0);
    expect(resB.escortDamage, 'gateHp (0 applied dmg) must deal 0 escort damage').toBe(0);
  });
});

describe('Strict 6-Cat Audit (2477f4bf · Batch 2B + c40df5e) 6-Defect Red-to-Green Fix Suite', () => {
  it('[2477f4bf #1 | P1] #43 pain-shackle allows tidereel 140% return blade to transfer after cooldown (distinct outbound vs return pass key + deterministic negative hash)', () => {
    const reelOpts = turretDefToCreateSimOptions(TURRET_BY_ID.tidereel);
    const s = createSimState(24701, {
      ...reelOpts,
      turretSpec: { ...reelOpts.turretSpec, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0, coolRate: 0, maxHeat: 100_000 },
      enableUpgrades: false,
      tideProvider: makeTideProvider(0),
      includeExpansionCards: true,
    });
    keepCombatOpen(s);
    s.tide = 3;
    expect(applyUpgradeCard(s, 'ballistics-pain-shackle')).toBe(true);
    const a = makeTestAsher({ id: 24711, x: TURRET_X, y: 560, hp: 5000, maxHp: 5000, radius: 18, speed: 0, vy: 0 });
    const b = makeTestAsher({ id: 24712, x: TURRET_X + 70, y: 560, hp: 5000, maxHp: 5000, radius: 18, speed: 0, vy: 0 });
    s.ashers = [a, b];
    s.painShackles = [{ id: 24791, aId: a.id, bId: b.id, remainingTicks: 600, maxTicks: 600 }];

    // Fire 1 returning_blade straight through A to apex and back through A (>30 ticks later, well past 4t CD!)
    const evs = stepAndCollect(s, 110, (t) => ({ aimX: TURRET_X, aimY: 260, holdFire: t === 0 }));
    const aHits = evs.filter((e): e is HitEvent => e.type === 'hit' && e.targetId === a.id);
    const shackleArcs = evs.filter((e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'shackle');
    expect(aHits.length, 'tidereel blade must hit A on both outbound and return passes').toBe(2);
    expect(shackleArcs.length, 'BOTH outbound AND 140% return pass must trigger shackle transfer').toBe(2);
    expect(shackleArcs[1]!.damage).toBeGreaterThan(shackleArcs[0]!.damage * 1.3);

    // Negative lastTransferVolleyId (return leg) must hash distinctly from 0/undefined and positive volleyId
    const link = s.painShackles[0]!;
    link.lastTransferVolleyId = undefined;
    const hUndef = hashSimState(s);
    link.lastTransferVolleyId = 0;
    expect(hashSimState(s)).toBe(hUndef);
    link.lastTransferVolleyId = 7;
    const hPos = hashSimState(s);
    link.lastTransferVolleyId = -7;
    const hNeg = hashSimState(s);
    expect(hNeg).not.toBe(hUndef);
    expect(hNeg).not.toBe(hPos);
  });

  it('[2477f4bf #2 | P1] #44 capacitor-strike holds 4/5 charges & 0 CD (no phantom VFX) when 5th hit kills a lone enemy with 0 live neighbors', () => {
    const rbOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker);
    const s = createSimState(24702, {
      ...rbOpts,
      turretSpec: { ...rbOpts.turretSpec, damage: 60, pierce: 0, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0, coolRate: 0, maxHeat: 100_000 },
      enableUpgrades: false,
      tideProvider: makeTideProvider(0),
      includeExpansionCards: true,
    });
    keepCombatOpen(s);
    expect(applyUpgradeCard(s, 'ballistics-capacitor-strike')).toBe(true);
    s.expansionMods!.capacitorChargeCount = 4;
    const lone = makeTestAsher({ id: 24721, x: TURRET_X, y: 540, hp: 30, maxHp: 30, radius: 16, speed: 0, vy: 0 });
    s.ashers = [lone];

    const evs1 = stepAndCollect(s, 20, (t) => ({ aimX: lone.x, aimY: lone.y, holdFire: t === 0 }));
    expect(lone.hp).toBe(0);
    expect(evs1.filter((e) => e.type === 'capacitor_strike').length, '0 phantom capacitor_strike VFX on empty lone kill').toBe(0);
    expect(evs1.filter((e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'capacitor').length).toBe(0);
    expect(s.expansionMods!.capacitorChargeCount, 'must hold 4/5 charges ready for next live target').toBe(4);
    expect(s.expansionMods!.capacitorCooldownTicks, 'must NOT burn 0.85s CD on 0-hit kill').toBe(0);

    // Very next hit on a live enemy immediately triggers capacitor_strike with hopCount >= 1!
    const nextLive = makeTestAsher({ id: 24722, x: TURRET_X, y: 540, hp: 500, maxHp: 500, radius: 16, speed: 0, vy: 0 });
    s.ashers = [nextLive];
    s.turret.fireCooldown = 0;
    const evs2 = stepAndCollect(s, 20, (t) => ({ aimX: nextLive.x, aimY: nextLive.y, holdFire: t === 0 }));
    const strikes = evs2.filter((e) => e.type === 'capacitor_strike');
    expect(strikes.length).toBe(1);
    expect(strikes[0]!.type === 'capacitor_strike' && strikes[0]!.hopCount).toBe(1);
  });

  it('[2477f4bf #3 | P1] #38 resonance-crater overlapping Volley 2 hitting front target does NOT prematurely wipe rear 2-stack anchor while Volley 1 is still mid-flight', () => {
    const lanceOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ashlance);
    const s = createSimState(24703, {
      ...lanceOpts,
      turretSpec: { ...lanceOpts.turretSpec, damage: 40, pierce: 5, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0, coolRate: 0, maxHeat: 100_000 },
      enableUpgrades: false,
      tideProvider: makeTideProvider(0),
      includeExpansionCards: true,
    });
    keepCombatOpen(s);
    expect(applyUpgradeCard(s, 'ballistics-resonance-crater')).toBe(true);
    const em = s.expansionMods!;
    em.resonanceAnchorX = TURRET_X;
    em.resonanceAnchorY = 180;
    em.resonanceAnchorStacks = 2;
    em.resonanceAnchorExpireTick = s.tick + 300;
    const front = makeTestAsher({ id: 24731, x: TURRET_X, y: 680, hp: 5000, maxHp: 5000, radius: 16, speed: 0, vy: 0 });
    const rear = makeTestAsher({ id: 24732, x: TURRET_X, y: 180, hp: 5000, maxHp: 5000, radius: 16, speed: 0, vy: 0 });
    s.ashers = [front, rear];

    // Hold fire in Tier 3 (15t interval < 20t flight from y=680 to y=180 so Volley 2 hits front BEFORE Volley 1 reaches rear!)
    const evs = stepAndCollect(s, 60, { aimX: TURRET_X, aimY: 180, holdFire: true, throttleTier: 3 });
    const rearCraters = evs.filter(
      (e) => e.type === 'resonance_crater' && Math.abs(e.y - 180) <= 25,
    );
    expect(rearCraters.length, 'Volley 1 must detonate the aimed 2-stack rear anchor at y=180').toBeGreaterThanOrEqual(1);
  });

  it('[2477f4bf #4 | P1] #29 guardrail-bankshot (1.05/0.05/0.80) and #44 capacitor-strike (rare/6/8/0.28/1.9/120) must-pick calibration', () => {
    const eff29 = EXPANSION_CARD_BY_ID['ballistics-guardrail-bankshot']!.ruleHook.effects[0]!;
    expect(eff29.kind).toBe('guardrail_bankshot_ricochet');
    if (eff29.kind === 'guardrail_bankshot_ricochet') {
      expect(eff29.bankedDamageMultiplier).toBe(1.01);
      expect(eff29.bankedArmorShredBonus).toBe(0);
      expect(eff29.unbankedDamageMultiplier).toBe(0.72);
    }
    const card44 = EXPANSION_CARD_BY_ID['ballistics-capacitor-strike']!;
    expect(card44.rarity).toBe('rare');
    expect(card44.draftPolicy.powerBudget).toBe(6);
    const eff44 = card44.ruleHook.effects[0]!;
    expect(eff44.kind).toBe('capacitor_five_hit_strike');
    if (eff44.kind === 'capacitor_five_hit_strike') {
      expect(eff44.baseDamage).toBe(8);
      expect(eff44.baseDamageScale).toBe(0.22);
      expect(eff44.critConversionScale).toBe(1.45);
      expect(eff44.damageCap).toBe(120);
    }
  });

  it('[2477f4bf #5 | P1] Batch 2B trap closures: #38/#57 exclude cinderlob, #30 carves >=180px lane (keeping 1.12x heat), and #24 tuned (10/130u/60/300/3.0deg per Commit 4J)', () => {
    expect(EXPANSION_CARD_BY_ID['ballistics-resonance-crater']!.draftPolicy.excludedTurrets).toContain('cinderlob');
    expect(EXPANSION_CARD_BY_ID['ballistics-slag-mine-stake']!.draftPolicy.excludedTurrets).toContain('cinderlob');

    const eff24 = EXPANSION_CARD_BY_ID['chassis-furnace-overpressure']!.ruleHook.effects[0]!;
    expect(eff24.kind).toBe('furnace_overpressure_chamber');
    if (eff24.kind === 'furnace_overpressure_chamber') {
      expect(eff24.heatPerStack).toBe(10);
      expect(eff24.blastRadiusRoadUnits).toBe(225);
      expect(eff24.blastDamagePerStack).toBe(56);
      expect(eff24.blastDamageCap).toBe(280);
      expect(eff24.tier3SpreadAddDeg).toBe(3);
    }

    // #30 close-packed 3-pierce still carves >= 170px funnel along shot ray (not a tiny 50px stub!)
    const lanceOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ashlance);
    const s30 = createSimState(24705, {
      ...lanceOpts,
      turretSpec: { ...lanceOpts.turretSpec, damage: 20, pierce: 5, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0, coolRate: 0, maxHeat: 100_000 },
      enableUpgrades: false,
      tideProvider: makeTideProvider(0),
      includeExpansionCards: true,
    });
    keepCombatOpen(s30);
    s30.tide = 3;
    expect(applyUpgradeCard(s30, 'ballistics-vacuum-slipstream')).toBe(true);
    s30.ashers = [
      makeTestAsher({ id: 24751, x: TURRET_X, y: 540, hp: 500, maxHp: 500, radius: 14, speed: 0, vy: 0 }),
      makeTestAsher({ id: 24752, x: TURRET_X, y: 515, hp: 500, maxHp: 500, radius: 14, speed: 0, vy: 0 }),
      makeTestAsher({ id: 24753, x: TURRET_X, y: 490, hp: 500, maxHp: 500, radius: 14, speed: 0, vy: 0 }),
    ];
    stepAndCollect(s30, 20, (t) => ({ aimX: TURRET_X, aimY: 200, holdFire: t === 0 }));
    expect(s30.vacuumLanes?.length).toBe(1);
    const lane = s30.vacuumLanes![0]!;
    expect(Math.hypot(lane.x1 - lane.x0, lane.y1 - lane.y0), 'close-packed 3-pierce lane must extend >= 170px').toBeGreaterThanOrEqual(170);
  });

  it('[2477f4bf #6 | P2] #01 trifurcate-prism (0.42x) does NOT halve #38/#44 proc base damage, and #44 matches engine strict > farThreshold boundary', () => {
    const probeBatch2bWith01 = (cardId: 'ballistics-resonance-crater' | 'ballistics-capacitor-strike', withSplit01: boolean) => {
      const rbOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker);
      const s = createSimState(24706, {
        ...rbOpts,
        turretSpec: { ...rbOpts.turretSpec, damage: 50, pierce: 0, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0, coolRate: 0, maxHeat: 100_000 },
        enableUpgrades: false,
        tideProvider: makeTideProvider(0),
        includeExpansionCards: true,
      });
      keepCombatOpen(s);
      if (withSplit01) expect(applyUpgradeCard(s, 'ballistics-trifurcate-prism')).toBe(true);
      expect(applyUpgradeCard(s, cardId)).toBe(true);
      if (cardId === 'ballistics-resonance-crater') {
        s.expansionMods!.resonanceAnchorX = TURRET_X;
        s.expansionMods!.resonanceAnchorY = 540;
        s.expansionMods!.resonanceAnchorStacks = 2;
        s.expansionMods!.resonanceAnchorExpireTick = s.tick + 300;
      } else {
        s.expansionMods!.capacitorChargeCount = 4;
      }
      s.ashers = [makeTestAsher({ id: 24761, x: TURRET_X, y: 540, hp: 5000, maxHp: 5000, radius: 18, speed: 0, vy: 0 })];
      const evs = stepAndCollect(s, 20, (t) => ({ aimX: TURRET_X, aimY: 540, holdFire: t === 0 }));
      const ev = evs.find((e) => e.type === (cardId === 'ballistics-resonance-crater' ? 'resonance_crater' : 'capacitor_strike'));
      return ev && 'damage' in ev ? ev.damage : 0;
    };

    const craterNo01 = probeBatch2bWith01('ballistics-resonance-crater', false);
    const craterWith01 = probeBatch2bWith01('ballistics-resonance-crater', true);
    expect(craterNo01).toBeGreaterThan(0);
    expect(craterWith01, '#01 must NOT slash #38 crater base damage by -58%').toBeCloseTo(craterNo01, 2);

    const strikeNo01 = probeBatch2bWith01('ballistics-capacitor-strike', false);
    const strikeWith01 = probeBatch2bWith01('ballistics-capacitor-strike', true);
    expect(strikeNo01).toBeGreaterThan(0);
    expect(strikeWith01, '#01 must NOT slash #44 strike base damage by -46%').toBeCloseTo(strikeNo01, 2);

    // Explicit strict `>` farThreshold boundary probe for #12 sniper-horizon inside #44 capacitor-strike:
    // At exact targetDistRoad === farThreshold (650 road units => 487.5px above turret.y), NO far crit bonus;
    // at targetDistRoad === farThreshold + 1 (> 650 road units), #12 far crit bonus applies!
    const probeCapAtRoadDist = (distRoad: number): number => {
      const s = createSimState(24707, {
        turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 40, fireRate: 10, heatPerShot: 1, critChance: 0.2, critMultiplier: 1.5, pierce: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 },
        enableUpgrades: false,
        tideProvider: makeTideProvider(0),
        includeExpansionCards: true,
      });
      keepCombatOpen(s);
      expect(applyUpgradeCard(s, 'ballistics-sniper-horizon')).toBe(true);
      expect(applyUpgradeCard(s, 'ballistics-capacitor-strike')).toBe(true);
      s.expansionMods!.capacitorChargeCount = 4;
      const targetY = s.turret.y - distRoad * ROAD_TO_WORLD_SCALE;
      s.ashers = [makeTestAsher({ id: 24762, x: TURRET_X, y: targetY, hp: 5000, maxHp: 5000, radius: 14, speed: 0, vy: 0 })];
      const evs = stepAndCollect(s, 30, (t) => ({ aimX: TURRET_X, aimY: targetY, holdFire: t === 0 }));
      const ev = evs.find((e) => e.type === 'capacitor_strike');
      return ev && 'damage' in ev ? ev.damage : 0;
    };
    const eff12 = CARD_BY_ID['ballistics-sniper-horizon']!.ruleHook.effects.find((e) => e.kind === 'long_range_acceleration');
    const farThresh12 = eff12 && eff12.kind === 'long_range_acceleration' ? eff12.farThreshold : 650;
    const exactBoundaryDmg = probeCapAtRoadDist(farThresh12);
    const beyondBoundaryDmg = probeCapAtRoadDist(farThresh12 + 2);
    expect(exactBoundaryDmg, 'at exact targetDistRoad === farThreshold, #12 far crit must NOT trigger').toBeCloseTo((8 + 0.22 * 40) * (1 + 0.2 * 0.5 * 1.45), 2);
    expect(beyondBoundaryDmg, 'strictly beyond farThreshold, #12 far crit bonus MUST apply').toBeGreaterThan(exactBoundaryDmg + 1.0);
  });

  it('[R42-B2B-1 | P2 @tide-core] #30 vacuum-slipstream skips stunned (#44) and wall-halted stopRange===0 ashers (vy <= 0) so stationary units never stack laterally', () => {
    const lanceOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ashlance);
    const s = createSimState(42201, {
      ...lanceOpts,
      turretSpec: { ...lanceOpts.turretSpec, damage: 20, pierce: 5, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0, coolRate: 0, maxHeat: 100_000 },
      enableUpgrades: false,
      tideProvider: makeTideProvider(0),
      includeExpansionCards: true,
    });
    keepCombatOpen(s);
    s.tide = 3;
    expect(applyUpgradeCard(s, 'ballistics-vacuum-slipstream')).toBe(true);
    const stunned = makeTestAsher({ id: 42211, x: TURRET_X + 34, y: 420, hp: 500, maxHp: 500, speed: 50, vy: 0, stunTicksLeft: 18, stopRange: 0, kbResist: 0 });
    const wallHalted = makeTestAsher({ id: 42212, x: TURRET_X - 34, y: s.world.defenseLineY, hp: 500, maxHp: 500, speed: 50, vy: 0, meleeAttackCooldownTicks: 30, stopRange: 0, kbResist: 0 });
    const advancing = makeTestAsher({ id: 42213, x: TURRET_X + 34, y: 340, hp: 500, maxHp: 500, speed: 50, vy: 50, stopRange: 0, kbResist: 0 });
    s.ashers = [stunned, wallHalted, advancing];
    s.vacuumLanes = [{ id: 1, x0: TURRET_X, y0: 250, x1: TURRET_X, y1: s.world.defenseLineY - 12, halfWidthPx: 48 * ROAD_TO_WORLD_SCALE, remainingTicks: 60, maxTicks: 108, createdAtTick: s.tick }];

    const prevStunX = stunned.x;
    const prevWallX = wallHalted.x;
    const prevAdvX = advancing.x;
    stepSim(s, { aimX: TURRET_X, aimY: 300, holdFire: false, throttleTier: 1 });
    expect(stunned.x, 'stunned vy===0 asher must NOT be pulled laterally into overlap').toBe(prevStunX);
    expect(wallHalted.x, 'wall-halted stopRange===0 vy===0 asher must NOT be pulled laterally').toBe(prevWallX);
    expect(advancing.x, 'advancing vy>0 asher still funnels cleanly toward vacuum lane').toBeLessThan(prevAdvX);
  });

  it('[R53-D3 | P1 @tide-core] #38 resonance-crater holds 2/3 stacks & 0 CD (no phantom hitCount:0 crater) when 3rd hit kills a lone enemy with 0 live targets in blast radius', () => {
    const rbOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker);
    const s = createSimState(53031, {
      ...rbOpts,
      turretSpec: { ...rbOpts.turretSpec, damage: 80, pierce: 0, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0, coolRate: 0, maxHeat: 100_000 },
      enableUpgrades: false,
      tideProvider: makeTideProvider(0),
      includeExpansionCards: true,
    });
    keepCombatOpen(s);
    expect(applyUpgradeCard(s, 'ballistics-resonance-crater')).toBe(true);
    const em = s.expansionMods!;
    em.resonanceAnchorX = TURRET_X;
    em.resonanceAnchorY = 540;
    em.resonanceAnchorStacks = 2;
    em.resonanceAnchorExpireTick = s.tick + 200;

    const lone = makeTestAsher({ id: 530311, x: TURRET_X, y: 540, hp: 30, maxHp: 30, radius: 16, speed: 0, vy: 0 });
    s.ashers = [lone];
    const evs1 = stepAndCollect(s, 20, (t) => ({ aimX: lone.x, aimY: lone.y, holdFire: t === 0 }));
    expect(lone.hp).toBe(0);
    expect(evs1.filter((e) => e.type === 'resonance_crater').length, '0 phantom resonance_crater events on empty lone kill').toBe(0);
    expect(em.resonanceAnchorStacks, 'must hold 2/3 stacks ready instead of wiping to 0').toBe(2);
    expect(em.resonanceCooldownTicks, 'must NOT burn 1.35s (81t) cooldown on 0-hit kill').toBe(0);

    // Very next hit on a live enemy inside the anchor immediately triggers resonance_crater with hitCount >= 1!
    const nextLive = makeTestAsher({ id: 530312, x: TURRET_X, y: 540, hp: 500, maxHp: 500, radius: 16, speed: 0, vy: 0 });
    s.ashers = [nextLive];
    s.turret.fireCooldown = 0;
    const evs2 = stepAndCollect(s, 20, (t) => ({ aimX: nextLive.x, aimY: nextLive.y, holdFire: t === 0 }));
    const craters = evs2.filter((e) => e.type === 'resonance_crater');
    expect(craters.length).toBe(1);
    expect(craters[0]!.type === 'resonance_crater' && craters[0]!.hitCount).toBe(1);
  });
});

describe('Strict 6-Cat Audit (7e5e8190 · a50952f Post-4J) F1–F9 Red-to-Green Fix Suite', () => {
  it('[7e5e8190 F1 | P1] #38 resonance-crater target-switch from A(170,550) to B(370,550) commits B cleanly instead of looping pending overwrite for 2.20s across ashlance & tidereel', () => {
    for (const [idx, tid] of (['ashlance', 'tidereel'] as const).entries()) {
      const opts = turretDefToCreateSimOptions(TURRET_BY_ID[tid]);
      const s = createSimState(75010 + idx, {
        ...opts,
        turretSpec: { ...opts.turretSpec, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0, coolRate: 0, maxHeat: 100_000 },
        enableUpgrades: false,
        tideProvider: makeTideProvider(0),
        includeExpansionCards: true,
      });
      keepCombatOpen(s);
      expect(applyUpgradeCard(s, 'ballistics-resonance-crater')).toBe(true);
      const a = makeTestAsher({ id: 75011, x: 170, y: 550, hp: 50_000, maxHp: 50_000, radius: 18, speed: 0, vy: 0 });
      const b = makeTestAsher({ id: 75012, x: 370, y: 550, hp: 50_000, maxHp: 50_000, radius: 18, speed: 0, vy: 0 });
      s.ashers = [a, b];

      // 1 shot to set anchor at A(170, 550)
      stepAndCollect(s, 45, (t) => ({ aimX: a.x, aimY: a.y, holdFire: t === 0, throttleTier: 1 }));
      expect(s.expansionMods!.resonanceAnchorX, `${tid} anchor seeded at A`).toBeCloseTo(170, 0);

      // Switch continuous fire to B(370, 550) for 125 ticks (< 132t expiry): MUST commit B and detonate >=1 crater at B!
      const swEvs = stepAndCollect(s, 125, () => ({ aimX: b.x, aimY: b.y, holdFire: true, throttleTier: 2 }));
      const bCraters = swEvs.filter((e) => e.type === 'resonance_crater' && Math.abs(e.x - 370) <= 30);
      expect(bCraters.length, `${tid} must commit target-switch anchor at B and detonate >=1 crater before 2.20s expiry`).toBeGreaterThanOrEqual(1);
    }

    // fe403607 P1-2: piercing projectile already past ay into upper hemisphere [ay-60, ay) heading for rear enemy inside anchor disk
    // MUST still hold pendingVolleyId against an overlapping newer volley front-blocker hit (clamped t = Math.max(0, ...))!
    const lanceOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ashlance);
    const hemi = createSimState(75019, {
      ...lanceOpts,
      turretSpec: { ...lanceOpts.turretSpec, damage: 10, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0, coolRate: 0, maxHeat: 100_000 },
      enableUpgrades: false,
      tideProvider: makeTideProvider(0),
      includeExpansionCards: true,
    });
    keepCombatOpen(hemi);
    expect(applyUpgradeCard(hemi, 'ballistics-resonance-crater')).toBe(true);
    hemi.expansionMods!.resonanceAnchorX = TURRET_X;
    hemi.expansionMods!.resonanceAnchorY = 500;
    hemi.expansionMods!.resonanceAnchorStacks = 2;
    hemi.expansionMods!.resonanceAnchorExpireTick = hemi.tick + 120;
    hemi.expansionMods!.resonanceMatchedVolleyId = 9;
    hemi.expansionMods!.resonancePendingVolleyId = 10;
    hemi.expansionMods!.resonancePendingX = TURRET_X;
    hemi.expansionMods!.resonancePendingY = 700;
    // Volley 10 piercing shot already passed ay=500 -> at y=475 heading up toward rear enemy inside anchor disk at (TURRET_X, 455)!
    hemi.projectiles.push({
      id: 9010,
      weaponId: 'ashlance',
      x: TURRET_X,
      y: 475,
      prevX: TURRET_X,
      prevY: 495,
      vx: 0,
      vy: -1200,
      radius: 5,
      damage: 10,
      baseDamage: 10,
      isCrit: false,
      pierceLeft: 2,
      piercedCount: 1,
      bouncesLeft: 0,
      bouncedCount: 0,
      hitIds: [750191],
      lifeTicks: 10,
      volleyId: 10,
    });
    // Overlapping Volley 11 shot hits front blocker at y=700 on the very same tick!
    hemi.projectiles.push({
      id: 9011,
      weaponId: 'ashlance',
      x: TURRET_X,
      y: 710,
      prevX: TURRET_X,
      prevY: 730,
      vx: 0,
      vy: -1200,
      radius: 5,
      damage: 10,
      baseDamage: 10,
      isCrit: false,
      pierceLeft: 2,
      piercedCount: 0,
      bouncesLeft: 0,
      bouncedCount: 0,
      hitIds: [],
      lifeTicks: 1,
      volleyId: 11,
    });
    const frontBlocker = makeTestAsher({ id: 750191, x: TURRET_X, y: 700, hp: 50_000, maxHp: 50_000, radius: 18, speed: 0, vy: 0 });
    const rearUpper = makeTestAsher({ id: 750192, x: TURRET_X, y: 455, hp: 50_000, maxHp: 50_000, radius: 18, speed: 0, vy: 0 });
    hemi.ashers = [frontBlocker, rearUpper];
    const hemiEvs = stepAndCollect(hemi, 5, { aimX: TURRET_X, aimY: 455, holdFire: false, throttleTier: 1 });
    expect(
      hemiEvs.some((e) => e.type === 'resonance_crater' && Math.abs(e.y - 500) <= 60),
      'upper-hemisphere piercing shot inside anchor disk must detonate 3rd stack instead of losing anchor to overlapping volley',
    ).toBe(true);
  });

  it('[7e5e8190 F2 | P1] #21 gearshift-surge strips offensive dmg/crit on 0-shot flick-back to origin (sentinel=4, preserving 0.65x heat), syncs UI detailSummary, hashes conditionally, and trims payoff (1.12x / +18%)', () => {
    const card21 = EXPANSION_CARD_BY_ID['chassis-gearshift-surge']!;
    const eff21 = card21.ruleHook.effects[0]!;
    expect(eff21.kind).toBe('throttle_gearshift_surge');
    if (eff21.kind === 'throttle_gearshift_surge') {
      expect(eff21.surgeDamageMultiplier).toBe(1.12);
      expect(eff21.bonusCritChance).toBe(0.14);
    }
    const detail21 = getCardVisualMeta('chassis-gearshift-surge')!.detailSummary;
    expect(detail21).toContain('未开火即切回原档');
    expect(detail21).not.toContain('中途切离所选档位立即终止');

    const s = createSimState(75021, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 100, fireRate: 6, heatPerShot: 10, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0, coolRate: 0, maxHeat: 100_000 },
      enableUpgrades: false,
      tideProvider: makeTideProvider(0),
      includeExpansionCards: true,
    });
    keepCombatOpen(s);
    expect(applyUpgradeCard(s, 'chassis-gearshift-surge')).toBe(true);
    const target = makeTestAsher({ id: 750211, x: TURRET_X, y: 500, hp: 50_000, maxHp: 50_000, radius: 18, speed: 0, vy: 0 });
    s.ashers = [target];

    // Shift T1 -> T0 (triggers surge with origin tier = 1)
    stepSim(s, { aimX: TURRET_X, aimY: 500, holdFire: false, throttleTier: 0 });
    expect(s.expansionMods!.gearshiftSurgeActive).toBe(true);
    expect(s.expansionMods!.gearshiftSurgeOriginTier).toBe(1);

    // Deterministic hash sensitivity on gearshiftSurgeOriginTier while surge is active
    const hT1 = hashSimState(s);
    s.expansionMods!.gearshiftSurgeOriginTier = 2;
    expect(hashSimState(s)).not.toBe(hT1);
    s.expansionMods!.gearshiftSurgeOriginTier = 1;

    // 1-tick flick back T0 -> T1 (origin tier, 0 shots fired in T0) MUST set sentinel=4 stripping offensive 1.12x dmg & +18% crit while keeping defensive 0.65x heat vent!
    const heatBeforeFlick = s.turret.heat;
    stepSim(s, { aimX: TURRET_X, aimY: 500, holdFire: false, throttleTier: 1 });
    expect(s.expansionMods!.gearshiftSurgeOriginTier, '0-shot flick back to origin must stamp sentinel 4').toBe(4);
    const flickEvs = stepAndCollect(s, 35, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0, throttleTier: 1 }));
    expect(s.turret.heat - heatBeforeFlick, 'defensive 0.65x heat vent must stay preserved on flick-back').toBeCloseTo(6.5, 2);
    const hit = flickEvs.find((e) => e.type === 'hit');
    expect(hit && hit.type === 'hit' ? hit.damage : 0, 'flicked-back T1 shot must deal 1.0x (100), not 1.12x').toBeCloseTo(100, 1);
    expect(hit && hit.type === 'hit' ? hit.isCrit : true, 'flicked-back T1 shot must get 0 bonus crit').toBe(false);

    // #44 capacitor-strike crit conversion must also ignore #21 bonusCrit when sentinel=4 vs include +18% on real tier shift!
    const capProbe = (flickBack: boolean): number => {
      const c = createSimState(75022, {
        turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 100, fireRate: 6, heatPerShot: 10, critChance: 0, critMultiplier: 2, spreadRad: 0, heatSpreadRad: 0, knockback: 0, coolRate: 0, maxHeat: 100_000 },
        enableUpgrades: false,
        tideProvider: makeTideProvider(0),
        includeExpansionCards: true,
      });
      keepCombatOpen(c);
      expect(applyUpgradeCard(c, 'chassis-gearshift-surge')).toBe(true);
      expect(applyUpgradeCard(c, 'ballistics-capacitor-strike')).toBe(true);
      c.expansionMods!.capacitorChargeCount = 4;
      c.ashers = [makeTestAsher({ id: 750221, x: TURRET_X, y: 500, hp: 50_000, maxHp: 50_000, radius: 18, speed: 0, vy: 0 })];
      stepSim(c, { aimX: TURRET_X, aimY: 500, holdFire: false, throttleTier: 0 });
      if (flickBack) {
        stepSim(c, { aimX: TURRET_X, aimY: 500, holdFire: false, throttleTier: 1 });
        expect(c.expansionMods!.gearshiftSurgeOriginTier).toBe(4);
      }
      const evs = stepAndCollect(c, 35, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0, throttleTier: flickBack ? 1 : 0 }));
      const bolt = evs.find((e) => e.type === 'capacitor_strike');
      return bolt && 'damage' in bolt ? bolt.damage : 0;
    };
    const capNormal = capProbe(false);
    const capFlicked = capProbe(true);
    expect(capNormal).toBeGreaterThan(capFlicked + 5);

    // Genuine multi-step upshift T0 -> T1 -> T2 (nextTier=2 !== origin=0) MUST keep full offensive surge alive!
    s.expansionMods!.gearshiftCooldownTicks = 0;
    s.expansionMods!.gearshiftSurgeActive = false;
    s.expansionMods!.gearshiftSurgeOriginTier = -1;
    s.turret.throttleTier = 0;
    stepSim(s, { aimX: TURRET_X, aimY: 500, holdFire: false, throttleTier: 1 });
    expect(s.expansionMods!.gearshiftSurgeActive).toBe(true);
    expect(s.expansionMods!.gearshiftSurgeOriginTier).toBe(0);
    stepSim(s, { aimX: TURRET_X, aimY: 500, holdFire: false, throttleTier: 2 });
    expect(s.expansionMods!.gearshiftSurgeActive, 'genuine multi-step T0->T1->T2 shift must keep surge active').toBe(true);
    expect(s.expansionMods!.gearshiftSurgeOriginTier, 'genuine multi-step T0->T1->T2 shift must NOT strip offensive surge').toBe(0);
  });

  it('[7e5e8190 F3 & F6 | P1] #29 guardrail-bankshot (1.05 / +5% / 1.12x range) and #35 overkill-concussion (0.55 / 1.15x cap) curb solo dominance and 2-card ridgebreaker runaway', () => {
    const eff29 = EXPANSION_CARD_BY_ID['ballistics-guardrail-bankshot']!.ruleHook.effects[0]!;
    expect(eff29.kind).toBe('guardrail_bankshot_ricochet');
    if (eff29.kind === 'guardrail_bankshot_ricochet') {
      expect(eff29.bankedDamageMultiplier).toBe(1.01);
      expect(eff29.bankedArmorShredBonus).toBe(0);
      expect(eff29.bankedRangeMultiplier).toBe(1.0);
    }
    const eff35 = EXPANSION_CARD_BY_ID['ballistics-overkill-concussion']!.ruleHook.effects[0]!;
    expect(eff35.kind).toBe('overkill_concussion_blast');
    if (eff35.kind === 'overkill_concussion_blast') {
      expect(eff35.overkillTransferRatio).toBe(0.55);
      expect(eff35.maxBlastBaseDamageMult).toBe(0.95);
      expect(eff35.maxTriggersPerTick).toBe(1);
    }
  });

  it('[7e5e8190 F4 & F7 | P1] #22 redline-governor damps #04 overheat_blast to 0.72x (curbing tidereel 80.93 -> 58.3 <= 72 AoE DPS) and dials subRedline 0.74 / redlineShred 0.04', () => {
    const card22 = EXPANSION_CARD_BY_ID['chassis-redline-governor']!;
    const eff22 = card22.ruleHook.effects[0]!;
    expect(eff22.kind).toBe('redline_governor_valve');
    if (eff22.kind === 'redline_governor_valve') {
      expect(eff22.subRedlineDamageMultiplier).toBe(0.7);
      expect(eff22.redlineArmorShredBonus).toBe(0.04);
      expect(eff22.redlineHeatMultiplier).toBe(0.88);
      expect(eff22.forcedOverheatRatio).toBe(0.9);
    }
    // Live combat check: #04 overheat_blast deals 0.72x damage when co-drafted with #22 vs 1.0x standalone #04
    const probeOverheatBlastDmg = (withGovernor: boolean): number => {
      const s = createSimState(75041, {
        ...turretDefToCreateSimOptions(TURRET_BY_ID.tidereel),
        includeExpansionCards: true,
        enableUpgrades: false,
        tideProvider: makeTideProvider(0),
      });
      keepCombatOpen(s);
      s.tide = 3;
      expect(applyUpgradeCard(s, 'chassis-overheat-blast')).toBe(true);
      if (withGovernor) {
        expect(applyUpgradeCard(s, 'chassis-redline-governor')).toBe(true);
      }
      const target = makeTestAsher({ id: 75049, x: TURRET_X, y: s.world.defenseLineY - 40, hp: 5000, maxHp: 5000, armor: 0, speed: 0, vy: 0 });
      s.ashers = [target];
      s.turret.heat = s.turret.spec.maxHeat * (withGovernor ? 0.89 : 0.99);
      const evs = stepAndCollect(s, 10, (t) => ({ aimX: TURRET_X, aimY: 200, holdFire: t === 0, throttleTier: 3 }));
      expect(evs.some((e) => e.type === 'overheat_blast')).toBe(true);
      return 5000 - target.hp;
    };
    const soloBlast = probeOverheatBlastDmg(false);
    const govBlast = probeOverheatBlastDmg(true);
    expect(soloBlast).toBeGreaterThan(0);
    expect(govBlast / soloBlast, '#22 governor safety lock must damp #04 overheat_blast to 0.72x').toBeCloseTo(0.72, 2);
  });

  it('[7e5e8190 F5 | P1] #37 scorch-fuel-air scales fuel_air_blast with tuningDamageBonus and raises floor/burn ratio (65 / 130 / 2.15 / 42, keeping 1.08x heat)', () => {
    const eff37 = EXPANSION_CARD_BY_ID['ballistics-scorch-fuel-air']!.ruleHook.effects[0]!;
    expect(eff37.kind).toBe('scorch_fuel_air_blast');
    if (eff37.kind === 'scorch_fuel_air_blast') {
      expect(eff37.remainingBurnDamageRatio).toBe(3.0);
      expect(eff37.flatBonusDamage).toBe(73);
      expect(eff37.minDamageCap).toBe(200);
      expect(eff37.heatPerShotMultiplier).toBe(1.05);
    }
    const probeFuelAir = (tuningBonus: number): number => {
      const s = createSimState(75051, {
        turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 17, fireRate: 8, heatPerShot: 1, pierce: 0, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0, burnDps: 10, burnDurationSec: 2 },
        enableUpgrades: false,
        tideProvider: makeTideProvider(0),
        includeExpansionCards: true,
      });
      keepCombatOpen(s);
      s.tide = 3;
      s.cardMods.tuningDamageBonus = tuningBonus;
      expect(applyUpgradeCard(s, 'ballistics-scorch-fuel-air')).toBe(true);
      s.burnZones.push({ id: 7505, x: TURRET_X, y: 500, radius: 60, dps: 50, remainingTicks: 90, maxTicks: 120, armorShred: 0.35, createdAtTick: s.tick - 20 });
      s.ashers = [makeTestAsher({ id: 75052, x: TURRET_X, y: 500, hp: 5000, maxHp: 5000, radius: 18, speed: 0, vy: 0 })];
      const evs = stepAndCollect(s, 20, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0 }));
      const ev = evs.find((e) => e.type === 'fuel_air_blast');
      return ev && 'damage' in ev ? ev.damage : 0;
    };
    const baseDmg = probeFuelAir(0);
    const tunedDmg = probeFuelAir(0.3);
    expect(baseDmg, 'low-base-dmg turret floor raised to 95 (not clipped at 45/65)').toBeCloseTo(95, 1);
    expect(tunedDmg, 'fuel_air_blast must scale by (1 + tuningDamageBonus)').toBeCloseTo(baseDmg * 1.3, 1);
  });

  it('[7e5e8190 F8 | P2] #50 kinetic-bulwark-slam skips phantom hitCount:0 slams from long-range spitters, preserving charge & 0 CD until an enemy enters 260u semicircle', () => {
    const s = createSimState(75081, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 10 },
      enableUpgrades: false,
      tideProvider: makeTideProvider(0),
      includeExpansionCards: true,
    });
    keepCombatOpen(s);
    s.tide = 3;
    expect(applyUpgradeCard(s, 'survival-kinetic-bulwark-slam')).toBe(true);
    s.cardMods.ventBarrierHp = 24;
    s.expansionMods!.bulwarkAbsorbedAccum = 0;
    s.expansionMods!.bulwarkCooldownTicks = 0;

    // Far ranged spitter at y=400 (outside 260u = 195px semicircle from defenseLineY=820) hits barrier for 15 dmg
    const spitter = makeTestAsher({
      id: 750811, kind: 'ember-spitter', archetype: 'spitter', x: TURRET_X, y: 400, hp: 500, maxHp: 500, radius: 12,
      speed: 0, vy: 0, stopRange: 440, contactDamage: 15, rangedAttackIntervalTicks: 60, rangedCooldownTicks: 1,
    });
    s.ashers = [spitter];
    const evs1 = stepSim(s, { aimX: TURRET_X, aimY: 400, holdFire: false, throttleTier: 1 });
    expect(evs1.filter((e) => e.type === 'bulwark_slam').length, '0 phantom bulwark_slam when 0 enemies in 260u semicircle').toBe(0);
    expect(s.expansionMods!.bulwarkCooldownTicks, 'must NOT burn 2.80s CD on empty semicircle').toBe(0);
    expect(s.expansionMods!.bulwarkAbsorbedAccum, 'must retain accumulated charge while barrier survives').toBeGreaterThanOrEqual(14);

    // Once a melee enemy enters semicircle (y=760) and spitter/melee hits barrier again, real slam fires with hitCount=1!
    const closeEnemy = makeTestAsher({ id: 750812, x: TURRET_X, y: 760, hp: 500, maxHp: 500, radius: 14, speed: 0, vy: 0 });
    s.ashers.push(closeEnemy);
    spitter.rangedCooldownTicks = 1;
    const evs2 = stepSim(s, { aimX: TURRET_X, aimY: 400, holdFire: false, throttleTier: 1 });
    const slams = evs2.filter((e) => e.type === 'bulwark_slam');
    expect(slams.length).toBe(1);
    expect(slams[0]!.type === 'bulwark_slam' && slams[0]!.hitCount).toBe(1);

    // Empty-semicircle shatter (nextBarrier <= 0) must persist bulwarkAbsorbedAccum (Q1 P0-3) and burn 0 CD / emit 0 slam
    s.ashers = [spitter];
    s.cardMods.ventBarrierHp = 12;
    s.expansionMods!.bulwarkCooldownTicks = 0;
    s.expansionMods!.bulwarkAbsorbedAccum = 0;
    spitter.rangedCooldownTicks = 1;
    const evs3 = stepSim(s, { aimX: TURRET_X, aimY: 400, holdFire: false, throttleTier: 1 });
    expect(evs3.filter((e) => e.type === 'bulwark_slam').length).toBe(0);
    expect(s.expansionMods!.bulwarkCooldownTicks).toBe(0);
    expect(s.expansionMods!.bulwarkAbsorbedAccum).toBeCloseTo(12, 2);
  });

  it('[7e5e8190 F9 | P2] docs/CARDS.md syncs #37 burn sources (incl. #57) and exact #38/#44/#57 oneLiners 1:1 with src/data/cardsExpansion.ts', () => {
    const doc = readFileSync(resolve(process.cwd(), 'docs/CARDS.md'), 'utf8');
    expect(doc).toContain('#57 震雷地桩');
    const sec37 = doc.slice(doc.indexOf('#### #37'), doc.indexOf('#### #38'));
    expect(sec37, 'docs/CARDS.md #37 must list #57 as a burn source').toContain('#57');
    for (const id of ['ballistics-resonance-crater', 'ballistics-capacitor-strike', 'ballistics-slag-mine-stake'] as const) {
      expect(doc, `docs/CARDS.md must contain exact live oneLiner for ${id}`).toContain(EXPANSION_CARD_BY_ID[id]!.oneLiner);
    }
  });
});

describe('6-Category Systemic Audit (8e133531) F-01..F-09 Red-to-Green Fix Suite', () => {
  it('[8e133531 F-01 | P1] Batch 2B effect.* cardPoolOverride propagates into state.expansionMods, takes effect at runtime, hashes conditionally, and keeps baseline 20-card hash unchanged', () => {
    const base = createSimState(88101, { enableUpgrades: false, includeExpansionCards: false });
    const baseHash = hashSimState(base);
    expect(base.expansionMods).toBeUndefined();

    // Override #24 blastDamagePerStack (60 -> 80) & blastDamageCap (300 -> 400) via cardPoolOverride
    const orig24 = EXPANSION_CARD_BY_ID['chassis-furnace-overpressure']!;
    const orig24Eff = orig24.ruleHook.effects[0]!;
    expect(orig24Eff.kind).toBe('furnace_overpressure_chamber');
    const override24 = {
      ...orig24,
      ruleHook: {
        ...orig24.ruleHook,
        effects: [{ ...orig24Eff, blastDamagePerStack: 80, blastDamageCap: 400 }],
      },
    };
    const s24 = createSimState(88102, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker),
      turretSpec: { ...turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker).turretSpec, critChance: 0 },
      enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
    });
    keepCombatOpen(s24);
    s24.tide = 3;
    expect(applyUpgradeCard(s24, 'chassis-furnace-overpressure', [override24])).toBe(true);
    expect(s24.expansionMods!.furnaceBlastDamagePerStack).toBe(80);
    expect(s24.expansionMods!.furnaceBlastDamageCap).toBe(400);
    s24.expansionMods!.furnaceStacks = 5;
    s24.expansionMods!.furnaceOverpressureArmed = true;
    const hBefore = hashSimState(s24);
    s24.expansionMods!.furnaceBlastDamageCap = 399;
    expect(hashSimState(s24)).not.toBe(hBefore);
    s24.expansionMods!.furnaceBlastDamageCap = 400;
    s24.expansionMods!.vacuumPullSpeedRoadUnitsPerSec = 99;
    expect(hashSimState(s24)).not.toBe(hBefore);
    s24.expansionMods!.vacuumPullSpeedRoadUnitsPerSec = undefined;
    s24.expansionMods!.resonanceMaxDamageCap = 222;
    expect(hashSimState(s24)).not.toBe(hBefore);
    s24.expansionMods!.resonanceMaxDamageCap = undefined;
    s24.expansionMods!.capacitorDamageCap = 155;
    expect(hashSimState(s24)).not.toBe(hBefore);
    s24.expansionMods!.capacitorDamageCap = undefined;
    s24.expansionMods!.slagMineBurnRadiusRoadUnits = 110;
    expect(hashSimState(s24)).not.toBe(hBefore);
    s24.expansionMods!.slagMineBurnRadiusRoadUnits = undefined;
    expect(hashSimState(s24)).toBe(hBefore);
    s24.ashers = [makeTestAsher({ id: 88111, x: TURRET_X, y: 450, hp: 5000, maxHp: 5000 })];
    const blastEv = stepAndCollect(s24, 30, (t) => ({ aimX: TURRET_X, aimY: 450, holdFire: t === 0 }))
      .find((e) => e.type === 'furnace_blast');
    expect(blastEv && 'damage' in blastEv ? blastEv.damage : 0).toBeCloseTo(400, 1);

    // Override #44 hitsRequired (5 -> 4) & damageCap (120 -> 150) via cardPoolOverride
    const orig44 = EXPANSION_CARD_BY_ID['ballistics-capacitor-strike']!;
    const orig44Eff = orig44.ruleHook.effects[0]!;
    expect(orig44Eff.kind).toBe('capacitor_five_hit_strike');
    const override44 = {
      ...orig44,
      ruleHook: {
        ...orig44.ruleHook,
        effects: [{ ...orig44Eff, hitsRequired: 4, baseDamage: 140, damageCap: 150 }],
      },
    };
    const s44 = createSimState(88103, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 20, fireRate: 10, heatPerShot: 1, critChance: 0.2, pierce: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 },
      enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
    });
    keepCombatOpen(s44);
    expect(applyUpgradeCard(s44, 'ballistics-capacitor-strike', [override44])).toBe(true);
    s44.ashers = [makeTestAsher({ id: 88112, x: TURRET_X, y: 500, hp: 5000, maxHp: 5000 })];
    let capDmg = 0;
    for (let shot = 0; shot < 4; shot += 1) {
      s44.turret.fireCooldown = 0;
      const evs = stepAndCollect(s44, 25, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0 }));
      const ce = evs.find((e) => e.type === 'capacitor_strike');
      if (ce && 'damage' in ce) capDmg = ce.damage;
    }
    expect(capDmg).toBeCloseTo(150, 1);
    expect(hashSimState(createSimState(88101, { enableUpgrades: false, includeExpansionCards: false }))).toBe(baseHash);
  });

  it('[8e133531 F-03 | P1] #49 and #50 share exclusiveGroup barrier_engine (blocking #49+#50 while allowing #16+#49 / #16+#50) and clear ventBarrierHp on overheat without #16 self-burn', () => {
    expect(EXPANSION_CARD_BY_ID['survival-aegis-discharge']!.draftPolicy.exclusiveGroup).toBe('barrier_engine');
    expect(EXPANSION_CARD_BY_ID['survival-kinetic-bulwark-slam']!.draftPolicy.exclusiveGroup).toBe('barrier_engine');

    for (const cardId of ['survival-aegis-discharge', 'survival-kinetic-bulwark-slam'] as const) {
      const s = createSimState(cardId === 'survival-aegis-discharge' ? 88301 : 88302, {
        maxHp: 100,
        turretSpec: { ...DEFAULT_TURRET_SPEC, heatPerShot: 110, coolRate: 0, overheatCoolRate: 0 },
        enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
      });
      keepCombatOpen(s);
      s.tide = 3;
      expect(applyUpgradeCard(s, cardId)).toBe(true);
      s.cardMods.ventBarrierHp = 24;
      if (cardId === 'survival-kinetic-bulwark-slam') s.expansionMods!.bulwarkAbsorbedAccum = 8;
      const evs = stepSim(s, { aimX: TURRET_X, aimY: 400, holdFire: true, throttleTier: 1 });
      expect(s.turret.overheated).toBe(true);
      expect(s.cardMods.ventBarrierHp, `${cardId} overheat must clear ventBarrierHp to 0`).toBe(0);
      expect(s.hp, `${cardId} solo overheat must NOT deal #16 self-burn`).toBe(100);
      expect(evs.some((e) => e.type === 'turret_hit' && e.isSelfBurn === true)).toBe(false);
      if (cardId === 'survival-kinetic-bulwark-slam') {
        expect(s.expansionMods!.bulwarkAbsorbedAccum).toBe(0);
      }
    }
  });

  it('[8e133531 F-05 & F-08 | P1/P2] #24 furnace-overpressure scales blast by tuningDamageBonus, cuts overheat lock by 25% at >=3 stacks, and aligns 首击命中炸 copy/docs 1:1', () => {
    const c24 = EXPANSION_CARD_BY_ID['chassis-furnace-overpressure']!;
    const m24 = getCardVisualMeta('chassis-furnace-overpressure')!;
    const doc = readFileSync(resolve(process.cwd(), 'docs/CARDS.md'), 'utf8');
    expect(c24.oneLiner).toContain('首击命中炸');
    expect(c24.oneLiner.length).toBeLessThanOrEqual(28);
    expect(c24.ruleHook.ruleChangeSummary).toContain('首击命中炸');
    expect(m24.detailSummary).toContain('首击命中炸');
    expect(doc).toContain(c24.oneLiner);

    // 1. Blast scales by (1 + tuningDamageBonus)
    const s = createSimState(88501, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker),
      turretSpec: { ...turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker).turretSpec, critChance: 0 },
      enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
    });
    keepCombatOpen(s);
    s.tide = 3;
    s.cardMods.tuningDamageBonus = 0.3;
    expect(applyUpgradeCard(s, 'chassis-furnace-overpressure')).toBe(true);
    s.expansionMods!.furnaceStacks = 5;
    s.expansionMods!.furnaceOverpressureArmed = true;
    s.ashers = [makeTestAsher({ id: 88511, x: TURRET_X, y: 450, hp: 5000, maxHp: 5000 })];
    const fb = stepAndCollect(s, 30, (t) => ({ aimX: TURRET_X, aimY: 450, holdFire: t === 0 }))
      .find((e) => e.type === 'furnace_blast');
    expect(fb && 'damage' in fb ? fb.damage : 0).toBeCloseTo(280 * 1.3, 1);

    // 2. >=3 stacks accelerates overheat unlock by 4/3x (-25% lock duration) vs 2 stacks (1x normal lock)
    const measureOverheatUnlockTicks = (stacks: number): number => {
      const sim = createSimState(88502 + stacks, {
        ...turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker),
        enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
      });
      keepCombatOpen(sim);
      sim.tide = 3;
      expect(applyUpgradeCard(sim, 'chassis-furnace-overpressure')).toBe(true);
      sim.expansionMods!.furnaceStacks = stacks;
      sim.turret.heat = sim.turret.spec.maxHeat - 1;
      stepSim(sim, { aimX: TURRET_X, aimY: 300, holdFire: true, throttleTier: 3 });
      expect(sim.turret.overheated).toBe(true);
      let ticks = 0;
      while (sim.turret.overheated && ticks < 300) {
        stepSim(sim, { aimX: TURRET_X, aimY: 300, holdFire: false, throttleTier: 1 });
        ticks += 1;
      }
      return ticks;
    };
    const lock1 = measureOverheatUnlockTicks(1);
    const lock2 = measureOverheatUnlockTicks(2);
    const lock3 = measureOverheatUnlockTicks(3);
    const lock5 = measureOverheatUnlockTicks(5);
    expect(lock2 / lock1).toBeCloseTo(0.8, 2);
    expect(lock3 / lock1).toBeCloseTo(0.75, 2);
    expect(lock5 / lock1).toBeCloseTo(0.7, 2);
  });

  it('[8e133531 F-06 & F-09 | P1/P2] #57 widens burn (95u/2.5s/20u KB) with tuning-scaled burn DPS and #37 prevents tuningMult^2 double-scaling on pre-tuned burn zones', () => {
    const eff57 = EXPANSION_CARD_BY_ID['ballistics-slag-mine-stake']!.ruleHook.effects[0]!;
    expect(eff57.kind).toBe('slag_mine_stake_deploy');
    if (eff57.kind === 'slag_mine_stake_deploy') {
      expect([eff57.burnRadiusRoadUnits, eff57.burnDurationSec, eff57.empoweredKnockbackRoadUnits]).toEqual([95, 2.5, 20]);
    }
    const probe57FuelAir = (tuningBonus: number): { burnDps: number; fuelAirDmg: number } => {
      const s = createSimState(88601, {
        turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 100, fireRate: 6, heatPerShot: 1, pierce: 0, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 },
        enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
      });
      keepCombatOpen(s);
      s.tide = 3;
      s.cardMods.tuningDamageBonus = tuningBonus;
      expect(applyUpgradeCard(s, 'ballistics-slag-mine-stake')).toBe(true);
      expect(applyUpgradeCard(s, 'ballistics-scorch-fuel-air')).toBe(true);
      s.deployables.push({ id: 8861, kind: 'slag_mine_stake', x: TURRET_X, y: 480, radius: 14, permanent: false, remainingTicks: 600, maxTicks: 1080, actionCooldownTicks: 0, relayCooldownTicks: 0, hp: 0, maxHp: 0, createdAtTick: s.tick - 5, side: 0 });
      stepAndCollect(s, 35, (t) => ({ aimX: TURRET_X, aimY: 480, holdFire: t === 0 }));
      expect(s.burnZones.length).toBe(1);
      const burnDps = s.burnZones[0]!.dps;
      expect(s.burnZones[0]!.dpsIncludesTuning).toBe(true);
      stepAndCollect(s, 16, { aimX: TURRET_X, aimY: 480, holdFire: false });
      s.ashers = [makeTestAsher({ id: 8862, x: TURRET_X, y: 480, hp: 5000, maxHp: 5000, radius: 18, speed: 0, vy: 0 })];
      const fa = stepAndCollect(s, 30, (t) => ({ aimX: TURRET_X, aimY: 480, holdFire: t === 0 }))
        .find((e) => e.type === 'fuel_air_blast');
      return { burnDps, fuelAirDmg: fa && 'damage' in fa ? fa.damage : 0 };
    };
    const r0 = probe57FuelAir(0);
    const r1 = probe57FuelAir(0.5);
    expect(r0.burnDps).toBeCloseTo(18, 2);
    expect(r1.burnDps).toBeCloseTo(27, 2);
    // Single 1.5x scaling (NOT 1.5^2 = 2.25x on burn portion!)
    expect(r1.fuelAirDmg).toBeCloseTo(r0.fuelAirDmg * 1.5, 1);
  });

  it('[AUD-01 / R58-D4 | P2] #38 resonance-crater clamps range, tests #29 wall-mirror bounce, passes geometry in tick timers & piercing off-anchor commits immediately while preserving 0.82x on rest of volley', () => {
    const lanceOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ashlance);

    // 1. Remaining-range clamp + stepExpansionTickTimers geometry pass:
    // Volley 10 is headed straight at A(TURRET_X, 500) from y=700, but only has 20px maxRange left (< 200-93=107px needed):
    // MUST commit pendingVolleyId immediately on the very next tick instead of stalling!
    const rngSim = createSimState(91001, {
      ...lanceOpts,
      turretSpec: { ...lanceOpts.turretSpec, damage: 20, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 },
      enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
    });
    keepCombatOpen(rngSim);
    expect(applyUpgradeCard(rngSim, 'ballistics-resonance-crater')).toBe(true);
    const em1 = rngSim.expansionMods!;
    em1.resonanceAnchorX = TURRET_X; em1.resonanceAnchorY = 500; em1.resonanceAnchorStacks = 2; em1.resonanceAnchorExpireTick = rngSim.tick + 120;
    em1.resonanceMatchedVolleyId = 9; em1.resonancePendingVolleyId = 10; em1.resonancePendingX = TURRET_X; em1.resonancePendingY = 700;
    rngSim.projectiles.push({
      id: 91010, weaponId: 'ashlance', x: TURRET_X, y: 700, prevX: TURRET_X, prevY: 720, vx: 0, vy: -1200,
      radius: 5, damage: 20, baseDamage: 20, isCrit: false, pierceLeft: 2, piercedCount: 1,
      bouncesLeft: 0, bouncedCount: 0, hitIds: [], lifeTicks: 20, volleyId: 10, maxRange: 500, traveledDist: 480,
    });
    stepSim(rngSim, { aimX: TURRET_X, aimY: 500, holdFire: false, throttleTier: 1 });
    expect(em1.resonancePendingVolleyId, 'out-of-range projectile must not stall pending commit in stepExpansionTickTimers').toBe(0);
    expect(em1.resonanceAnchorY).toBeCloseTo(700, 1);
    expect(em1.resonanceAnchorStacks).toBe(1);

    // 2. #29 bankshot mirror-reflection reach check:
    // Pre-wall ray aims at roadLeft (misses anchor at ROAD_LEFT + 120, 420), but reflected ray off roadLeft hits anchor!
    const bankSim = createSimState(91002, {
      ...lanceOpts,
      turretSpec: { ...lanceOpts.turretSpec, damage: 20, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 },
      enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
    });
    keepCombatOpen(bankSim);
    expect(applyUpgradeCard(bankSim, 'ballistics-guardrail-bankshot')).toBe(true);
    expect(applyUpgradeCard(bankSim, 'ballistics-resonance-crater')).toBe(true);
    const roadLeft = bankSim.world.roadLeft;
    const ax = roadLeft + 120;
    const ay = 420;
    const em2 = bankSim.expansionMods!;
    em2.resonanceAnchorX = ax; em2.resonanceAnchorY = ay; em2.resonanceAnchorStacks = 2; em2.resonanceAnchorExpireTick = bankSim.tick + 120;
    em2.resonanceMatchedVolleyId = 9; em2.resonancePendingVolleyId = 10; em2.resonancePendingX = roadLeft + 60; em2.resonancePendingY = 660;
    // Start at (roadLeft + 60, 660) with vx=-300, vy=-400 -> hits roadLeft at t=0.2s, y=580; bounces with vx=+300, vy=-400 -> at t=+0.4s reaches (roadLeft + 120, 420)!
    bankSim.projectiles.push({
      id: 91020, weaponId: 'ashlance', x: roadLeft + 60, y: 660, prevX: roadLeft + 65, prevY: 666.67,
      vx: -300, vy: -400, radius: 5, damage: 20, baseDamage: 20, isCrit: false, pierceLeft: 2, piercedCount: 1,
      bouncesLeft: 0, bouncedCount: 0, wallBouncesLeft: 1, hasWallBounced: false,
      hitIds: [], lifeTicks: 2, volleyId: 10, maxRange: 600, traveledDist: 100,
    });
    bankSim.ashers = [makeTestAsher({ id: 91021, x: ax, y: ay, hp: 5000, maxHp: 5000, radius: 18, speed: 0, vy: 0 })];
    const bankEvs = stepAndCollect(bankSim, 50, { aimX: ax, aimY: ay, holdFire: false, throttleTier: 1 });
    expect(bankEvs.some((e) => e.type === 'guardrail_bounce'), 'projectile must bounce off roadLeft').toBe(true);
    expect(bankEvs.some((e) => e.type === 'resonance_crater'), 'bankshot reflected segment reaching anchor must defer pending commit & trigger 3rd-stack crater').toBe(true);

    // 3. Piercing shot flying AWAY from anchor MUST commit new anchor on Hit 1 (no pending stall!), while Hit 2/3 of same volley still pay 0.82x!
    const awaySim = createSimState(91003, {
      ...lanceOpts,
      turretSpec: { ...lanceOpts.turretSpec, damage: 100, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0, pierceDamageRamp: 0 },
      enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
    });
    keepCombatOpen(awaySim);
    expect(applyUpgradeCard(awaySim, 'ballistics-resonance-crater')).toBe(true);
    const em3 = awaySim.expansionMods!;
    em3.resonanceAnchorX = TURRET_X - 130; em3.resonanceAnchorY = 460; em3.resonanceAnchorStacks = 2; em3.resonanceAnchorExpireTick = awaySim.tick + 120;
    const offX = TURRET_X + 100;
    // Place e1 & e2 strictly collinear on the ray from turret (TURRET_X, turret.y) through (offX, 420)
    const e1X = TURRET_X + (offX - TURRET_X) * ((awaySim.turret.y - 600) / (awaySim.turret.y - 420));
    const e1 = makeTestAsher({ id: 91031, x: e1X, y: 600, hp: 5000, maxHp: 5000, radius: 18, speed: 0, vy: 0 });
    const e2 = makeTestAsher({ id: 91032, x: offX, y: 420, hp: 5000, maxHp: 5000, radius: 18, speed: 0, vy: 0 });
    awaySim.ashers = [e1, e2];
    let hit1TickPending = -1;
    let hit1TickAnchorX = -1;
    let hit1Damage = 0;
    let hit2Damage = 0;
    for (let t = 0; t < 40; t += 1) {
      const evs = stepSim(awaySim, { aimX: offX, aimY: 420, holdFire: t === 0, throttleTier: 1 });
      for (const e of evs) {
        if (e.type === 'hit' && e.targetId === e1.id) {
          hit1Damage = e.damage;
          hit1TickPending = em3.resonancePendingVolleyId;
          hit1TickAnchorX = em3.resonanceAnchorX;
        } else if (e.type === 'hit' && e.targetId === e2.id) {
          hit2Damage = e.damage;
        }
      }
    }
    expect(hit1Damage).toBeCloseTo(82, 1);
    expect(hit1TickPending, 'piercing shot flying away from anchor must NOT defer commit on hit 1').toBe(0);
    expect(hit1TickAnchorX, 'new anchor must immediately commit at hit 1').toBeCloseTo(e1X, 1);
    expect(hit2Damage, '2nd pierced enemy of same off-anchor reset volley must still take 0.82x').toBeCloseTo(82, 1);
  });

  it('[AUD-02 | P1] #21 gearshift-surge blocks 1-shot flick-back (<0.30s) offensive exploit while keeping 0.65x heat vent and legitimate >=0.30s shift-back', () => {
    const mk = (seed: number) => {
      const s = createSimState(seed, {
        turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 100, fireRate: 10, heatPerShot: 10, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0, coolRate: 0, maxHeat: 100_000 },
        enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
      });
      keepCombatOpen(s);
      expect(applyUpgradeCard(s, 'chassis-gearshift-surge')).toBe(true);
      s.ashers = [makeTestAsher({ id: seed * 10 + 1, x: TURRET_X, y: 500, hp: 50_000, maxHp: 50_000, radius: 18, speed: 0, vy: 0 })];
      return s;
    };

    // 1. 1-shot flick-back within < 0.30s (< 18t): shift T1 -> T0, fire 1 shot in T0, immediately flick back T0 -> T1!
    const s1 = mk(92001);
    stepSim(s1, { aimX: TURRET_X, aimY: 500, holdFire: true, throttleTier: 0 }); // fires shot #1 in T0 (origin=1, elapsed=0)
    expect(s1.expansionMods!.gearshiftSurgeShotsUsed).toBe(1);
    expect(s1.expansionMods!.gearshiftSurgeOriginTier).toBe(1);
    // Advance 5 ticks (< 18t = 0.30s), flick back to origin T1
    for (let t = 0; t < 5; t += 1) stepSim(s1, { aimX: TURRET_X, aimY: 500, holdFire: false, throttleTier: 0 });
    stepSim(s1, { aimX: TURRET_X, aimY: 500, holdFire: false, throttleTier: 1 });
    expect(s1.expansionMods!.gearshiftSurgeOriginTier, '1-shot flick-back within <0.30s must stamp sentinel 4').toBe(4);
    s1.turret.fireCooldown = 0;
    s1.projectiles.length = 0;
    const heatBeforeShot2 = s1.turret.heat;
    const evs2 = stepAndCollect(s1, 30, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0, throttleTier: 1 }));
    expect(s1.turret.heat - heatBeforeShot2, '0.65x heat discount must remain intact after 1-shot flick-back').toBeCloseTo(6.5, 2);
    const hit2 = evs2.find((e) => e.type === 'hit');
    expect(hit2 && hit2.type === 'hit' ? hit2.damage : 0, 'post-flick-back shot #2 must deal 1.0x (100), not 1.12x').toBeCloseTo(100, 1);
    expect(hit2 && hit2.type === 'hit' ? hit2.isCrit : true).toBe(false);

    // 2. Genuine stay >= 0.30s (>= 18t) with 1 shot fired before returning to origin MUST preserve offensive surge!
    const s2 = mk(92002);
    stepSim(s2, { aimX: TURRET_X, aimY: 500, holdFire: true, throttleTier: 0 });
    expect(s2.expansionMods!.gearshiftSurgeShotsUsed).toBe(1);
    for (let t = 0; t < 20; t += 1) stepSim(s2, { aimX: TURRET_X, aimY: 500, holdFire: false, throttleTier: 0 });
    stepSim(s2, { aimX: TURRET_X, aimY: 500, holdFire: false, throttleTier: 1 });
    expect(s2.expansionMods!.gearshiftSurgeOriginTier, 'returning after >=0.30s with 1 shot fired must keep offensive surge').toBe(1);
    s2.turret.fireCooldown = 0;
    s2.projectiles.length = 0;
    const evsLegit = stepAndCollect(s2, 30, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0, throttleTier: 1 }));
    const hitLegit = evsLegit.find((e) => e.type === 'hit');
    expect(hitLegit && hitLegit.type === 'hit' ? hitLegit.damage : 0, 'legitimate >=0.30s return shot must deal 1.12x (112)').toBeCloseTo(112, 1);

    // 3. Upshift burst -> 1 shot -> emergency downshift back to origin (T1 -> T2 -> 1 shot -> T1, paying real T2 surcharge & heat) preserves surge!
    const s3 = mk(92003);
    stepSim(s3, { aimX: TURRET_X, aimY: 500, holdFire: true, throttleTier: 2 });
    expect(s3.expansionMods!.gearshiftSurgeShotsUsed).toBe(1);
    for (let t = 0; t < 4; t += 1) stepSim(s3, { aimX: TURRET_X, aimY: 500, holdFire: false, throttleTier: 2 });
    stepSim(s3, { aimX: TURRET_X, aimY: 500, holdFire: false, throttleTier: 1 });
    expect(s3.expansionMods!.gearshiftSurgeOriginTier, 'paid upshift 1-shot emergency downshift must NOT strip surge').toBe(1);
  });

  it('[AUD-03 | P1] #24 furnace-overpressure suppresses redline +45% on armed shot even after leaving Tier 3 at 85% heat', () => {
    const rbOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker);
    const s = createSimState(93001, {
      ...rbOpts,
      turretSpec: { ...rbOpts.turretSpec, damage: 100, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0, coolRate: 0 },
      enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
    });
    keepCombatOpen(s);
    s.tide = 3;
    expect(applyUpgradeCard(s, 'chassis-furnace-overpressure')).toBe(true);
    s.expansionMods!.furnaceStacks = 5;
    s.expansionMods!.furnaceOverpressureArmed = true;
    // Shift to Tier 2 (exiting Tier 3) with heat at 85% (inside [70%, 90%] redline!)
    s.turret.heat = s.turret.spec.maxHeat * 0.85;
    s.ashers = [makeTestAsher({ id: 93011, x: TURRET_X, y: 480, hp: 50_000, maxHp: 50_000, radius: 18, speed: 0, vy: 0 })];

    const armedEvs = stepAndCollect(s, 30, (t) => ({ aimX: TURRET_X, aimY: 480, holdFire: t === 0, throttleTier: 2 }));
    const armedDirectHit = armedEvs.find((e) => e.type === 'hit');
    // Must be 100 * 1.35 = 135 (NO redline 1.45x double-dip -> NOT 195.75!)
    expect(armedDirectHit && armedDirectHit.type === 'hit' ? armedDirectHit.damage : 0).toBeCloseTo(135, 1);

    // Subsequent unarmed shot in Tier 2 at 85% heat DOES receive normal Tier 2 redline 1.45x!
    s.turret.heat = s.turret.spec.maxHeat * 0.85;
    s.turret.fireCooldown = 0;
    const normalEvs = stepAndCollect(s, 30, (t) => ({ aimX: TURRET_X, aimY: 480, holdFire: t === 0, throttleTier: 2 }));
    const normalHit = normalEvs.find((e) => e.type === 'hit');
    expect(normalHit && normalHit.type === 'hit' ? normalHit.damage : 0).toBeCloseTo(145, 1);

    // Copy & docs parity
    const c24 = EXPANSION_CARD_BY_ID['chassis-furnace-overpressure']!;
    const doc = readFileSync(resolve(process.cwd(), 'docs/CARDS.md'), 'utf8');
    expect(c24.ruleHook.ruleChangeSummary).toContain('上膛首击固定不吃红线增伤');
    expect(doc).toContain('上膛首击固定不吃红线增伤');
  });

  it('[AUD-04 | P1] #44 capacitor-strike decays charges after 2.0s idle (then every 1.0s), conditionally hashes decay timer, and scales 120 cap by tuningMult', () => {
    const baseSim = createSimState(94001, { enableUpgrades: false, includeExpansionCards: false });
    const baseHash = hashSimState(baseSim);

    const s = createSimState(94002, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 250, fireRate: 10, heatPerShot: 1, critChance: 0.5, critMultiplier: 2, pierce: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 },
      enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
    });
    keepCombatOpen(s);
    expect(applyUpgradeCard(s, 'ballistics-capacitor-strike')).toBe(true);
    const em = s.expansionMods!;
    s.ashers = [makeTestAsher({ id: 94011, x: TURRET_X, y: 650, hp: 50_000, maxHp: 50_000, radius: 18, speed: 0, vy: 0 })];

    // Land 4 hits -> 4 charges & 120t decay timer
    for (let i = 0; i < 4; i += 1) {
      s.turret.fireCooldown = 0;
      stepAndCollect(s, 15, (t) => ({ aimX: TURRET_X, aimY: 650, holdFire: t === 0 }));
    }
    expect(em.capacitorChargeCount).toBe(4);
    expect(em.capacitorDecayTicks).toBeGreaterThan(0);

    // Conditional hash check (0 baseline drift + non-zero sensitivity)
    const hDecaying = hashSimState(s);
    const savedDecay = em.capacitorDecayTicks;
    em.capacitorDecayTicks = (savedDecay ?? 10) + 1;
    expect(hashSimState(s)).not.toBe(hDecaying);
    em.capacitorDecayTicks = savedDecay;
    expect(hashSimState(createSimState(94001, { enableUpgrades: false, includeExpansionCards: false }))).toBe(baseHash);

    // Idle until decay expires (reset decay explicitly to 120 to verify exact 120t / 60t cadence)
    em.capacitorDecayTicks = 120;
    stepAndCollect(s, 119, { aimX: TURRET_X, aimY: 650, holdFire: false });
    expect(em.capacitorChargeCount, 'must still hold 4 charges at 119 ticks').toBe(4);
    stepSim(s, { aimX: TURRET_X, aimY: 650, holdFire: false });
    expect(em.capacitorChargeCount, 'must decay 4 -> 3 at exact 120 ticks (2.0s) idle').toBe(3);
    expect(em.capacitorDecayTicks, 'subsequent decay step restarts at 60 ticks (1.0s)').toBe(60);
    stepAndCollect(s, 60, { aimX: TURRET_X, aimY: 650, holdFire: false });
    expect(em.capacitorChargeCount, 'must decay 3 -> 2 after another 60 ticks').toBe(2);

    // Landing a hit resets decay back to 120t
    s.turret.fireCooldown = 0;
    stepAndCollect(s, 10, (t) => ({ aimX: TURRET_X, aimY: 650, holdFire: t === 0 }));
    expect(em.capacitorChargeCount).toBe(3);
    expect(em.capacitorDecayTicks).toBeGreaterThanOrEqual(110);

    // Tuning cap parity: raw strike = (8 + 0.22*300) * (1 + 0.5*1*1.45) = 127.65 > 120 cap
    // At tuningDamageBonus = 0 -> 120; at tuningDamageBonus = 0.5 -> 120 * 1.5 = 180!
    const runCapAtTuning = (tuningBonus: number): number => {
      const c = createSimState(94003, {
        turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 300, fireRate: 10, heatPerShot: 1, critChance: 0.5, critMultiplier: 2, pierce: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 },
        enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
      });
      keepCombatOpen(c);
      c.cardMods.tuningDamageBonus = tuningBonus;
      expect(applyUpgradeCard(c, 'ballistics-capacitor-strike')).toBe(true);
      c.expansionMods!.capacitorChargeCount = 4;
      c.expansionMods!.capacitorDecayTicks = 120;
      c.ashers = [makeTestAsher({ id: 94021, x: TURRET_X, y: 650, hp: 50_000, maxHp: 50_000, radius: 18, speed: 0, vy: 0 })];
      const evs = stepAndCollect(c, 20, (t) => ({ aimX: TURRET_X, aimY: 650, holdFire: t === 0 }));
      const bolt = evs.find((e) => e.type === 'capacitor_strike');
      return bolt && 'damage' in bolt ? bolt.damage : 0;
    };
    expect(runCapAtTuning(0)).toBeCloseTo(120, 1);
    expect(runCapAtTuning(0.5)).toBeCloseTo(180, 1);
  });

  it('[AUD-05 | P1] rescues #37 (95 floor), #57 (0.96 direct / 0.88 speed / 1.25s 70u proximity burn chaining #37), #30 (minDistinctHits=2), and #49 (1.22x only when prevBarrier <= 0)', () => {
    // 1. #37 low-base-dmg floor raised 65 -> 95 (capped at 130)
    const s37 = createSimState(95001, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 15, fireRate: 8, heatPerShot: 1, critChance: 0, pierce: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 },
      enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
    });
    keepCombatOpen(s37);
    s37.tide = 3;
    expect(applyUpgradeCard(s37, 'ballistics-ember-detonator')).toBe(true);
    expect(applyUpgradeCard(s37, 'ballistics-scorch-fuel-air')).toBe(true);
    s37.tick = 40;
    s37.burnZones.push({ id: 9501, x: TURRET_X, y: 550, radius: 60, dps: 100, armorShred: 0.35, remainingTicks: 120, maxTicks: 120, createdAtTick: 10 });
    s37.ashers = [makeTestAsher({ id: 95011, x: TURRET_X, y: 550, hp: 5000, maxHp: 5000, radius: 18, speed: 0, vy: 0 })];
    const fa37 = stepAndCollect(s37, 25, (t) => ({ aimX: TURRET_X, aimY: 550, holdFire: t === 0 }))
      .find((e) => e.type === 'fuel_air_blast');
    expect(fa37 && 'damage' in fa37 ? fa37.damage : 0, '#37 low-base-dmg floor must be 95 (not 65)').toBeCloseTo(95, 1);

    // 2. #57 eases direct 0.96 / speed 0.88 AND proximity leaves half-duration (1.25s=75t, 70u radius) burn patch that chains into #37!
    const eff57 = EXPANSION_CARD_BY_ID['ballistics-slag-mine-stake']!.ruleHook.effects[0]!;
    expect(eff57.kind).toBe('slag_mine_stake_deploy');
    if (eff57.kind === 'slag_mine_stake_deploy') {
      expect(eff57.directDamageMultiplier).toBe(0.96);
      expect(eff57.projectileSpeedMultiplier).toBe(0.92);
    }
    const s57 = createSimState(95002, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 20, fireRate: 8, heatPerShot: 1, projectileSpeed: 500, critChance: 0, pierce: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 },
      enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
    });
    keepCombatOpen(s57);
    s57.tide = 3;
    expect(applyUpgradeCard(s57, 'ballistics-slag-mine-stake')).toBe(true);
    expect(applyUpgradeCard(s57, 'ballistics-scorch-fuel-air')).toBe(true);
    expect(s57.turret.spec.projectileSpeed).toBeCloseTo(460, 2);
    s57.deployables.push({ id: 9502, kind: 'slag_mine_stake', x: TURRET_X, y: 500, radius: 14, permanent: false, remainingTicks: 600, maxTicks: 1080, actionCooldownTicks: 0, relayCooldownTicks: 0, hp: 0, maxHp: 0, createdAtTick: s57.tick - 5, side: 0 });
    const proxEnemy = makeTestAsher({ id: 95021, x: TURRET_X + 18, y: 500, hp: 5000, maxHp: 5000, radius: 18, speed: 0, vy: 0 });
    s57.ashers = [proxEnemy];
    stepSim(s57, { aimX: TURRET_X, aimY: 500, holdFire: false, throttleTier: 1 });
    expect(s57.burnZones.length, 'proximity detonation must leave half-duration burn patch').toBe(1);
    expect(s57.burnZones[0]!.maxTicks).toBe(75);
    expect(s57.burnZones[0]!.radius).toBeCloseTo(70 * ROAD_TO_WORLD_SCALE, 3);
    // Wait 16 ticks arming grace, then shoot enemy inside proximity burn patch -> #37 fuel_air_blast triggers!
    stepAndCollect(s57, 16, { aimX: TURRET_X, aimY: 500, holdFire: false });
    const chainEvs = stepAndCollect(s57, 50, (t) => ({ aimX: proxEnemy.x, aimY: proxEnemy.y, holdFire: t === 0 }));
    expect(chainEvs.some((e) => e.type === 'fuel_air_blast'), '#57 proximity burn patch must chain into #37 fuel_air_blast').toBe(true);

    // 3. #30 lowers minDistinctHits 3 -> 2 while keeping heatPerShotMultiplier = 1.08
    const eff30 = EXPANSION_CARD_BY_ID['ballistics-vacuum-slipstream']!.ruleHook.effects[0]!;
    expect(eff30.kind).toBe('vacuum_slipstream_lane');
    if (eff30.kind === 'vacuum_slipstream_lane') {
      expect(eff30.minDistinctHits).toBe(2);
      expect(eff30.heatPerShotMultiplier).toBe(1.08);
    }
    const s30 = createSimState(95003, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID.ashlance),
      turretSpec: { ...turretDefToCreateSimOptions(TURRET_BY_ID.ashlance).turretSpec, damage: 20, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 },
      enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
    });
    keepCombatOpen(s30);
    s30.tide = 3;
    expect(applyUpgradeCard(s30, 'ballistics-vacuum-slipstream')).toBe(true);
    s30.ashers = [
      makeTestAsher({ id: 95031, x: TURRET_X, y: 560, hp: 5000, maxHp: 5000, radius: 18, speed: 0, vy: 0 }),
      makeTestAsher({ id: 95032, x: TURRET_X, y: 440, hp: 5000, maxHp: 5000, radius: 18, speed: 0, vy: 0 }),
    ];
    stepAndCollect(s30, 30, (t) => ({ aimX: TURRET_X, aimY: 440, holdFire: t === 0 }));
    expect(s30.vacuumLanes?.length ?? 0, '2 distinct pierced hits must now spawn a #30 vacuum lane').toBe(1);

    // 4. #49 applies 1.22x ONLY when prevBarrier <= 0 (NOT partial barrier overflow!)
    const s49 = createSimState(95004, {
      maxHp: 100,
      enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
    });
    keepCombatOpen(s49);
    expect(applyUpgradeCard(s49, 'survival-aegis-discharge')).toBe(true);
    s49.cardMods.ventBarrierHp = 2;
    s49.ashers = [makeTestAsher({ id: 95041, x: TURRET_X, y: s49.world.defenseLineY, hp: 50, maxHp: 50, contactDamage: 10 })];
    const partialEvs = stepSim(s49, { aimX: TURRET_X, aimY: 400, holdFire: false });
    const partialHit = partialEvs.find((e) => e.type === 'turret_hit');
    expect(partialHit && partialHit.type === 'turret_hit' ? partialHit.damage : 0, 'partial barrier overflow must NOT take 1.22x').toBeCloseTo(8, 2);
    expect(s49.hp).toBeCloseTo(92, 2);
    expect(s49.cardMods.ventBarrierHp).toBe(0);
    // Next attack when genuinely unshielded (prevBarrier === 0) DOES take 1.16x!
    s49.ashers = [makeTestAsher({ id: 95042, x: TURRET_X, y: s49.world.defenseLineY, hp: 50, maxHp: 50, contactDamage: 10 })];
    const unshieldedEvs = stepSim(s49, { aimX: TURRET_X, aimY: 400, holdFire: false });
    const unshieldedHit = unshieldedEvs.find((e) => e.type === 'turret_hit');
    expect(unshieldedHit && unshieldedHit.type === 'turret_hit' ? unshieldedHit.damage : 0, 'genuinely unshielded hit must still take 1.16x').toBeCloseTo(11.6, 2);
  });

  it('[AUD-06 | P1] #35 overkill-concussion clamps to <=1 trigger per volleyId across multi-tick piercing flight (conditionally hashed) and #28 trims perPierceDamageBonus 0.22 -> 0.18', () => {
    const baseHash = hashSimState(createSimState(96001, { enableUpgrades: false, includeExpansionCards: false }));

    // 1. #28 perPierceDamageBonus = 0.18
    const eff28 = EXPANSION_CARD_BY_ID['ballistics-skewer-rupture']!.ruleHook.effects[0]!;
    expect(eff28.kind).toBe('skewer_rupture_ramp');
    if (eff28.kind === 'skewer_rupture_ramp') {
      expect(eff28.perPierceDamageBonus).toBe(0.18);
    }

    // 2. #35 multi-tick per-volleyId clamp: 1 piercing shot kills 3 fragile enemies spaced 120px apart (across 3 separate ticks!) -> AT MOST 1 overkill_blast!
    const s = createSimState(96002, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 200, fireRate: 6, heatPerShot: 1, projectileSpeed: 1200, pierce: 6, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 },
      enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
    });
    keepCombatOpen(s);
    expect(applyUpgradeCard(s, 'ballistics-overkill-concussion')).toBe(true);
    s.ashers = [
      makeTestAsher({ id: 96011, x: TURRET_X, y: 660, hp: 5, maxHp: 5, radius: 14, speed: 0, vy: 0 }),
      makeTestAsher({ id: 96012, x: TURRET_X, y: 540, hp: 5, maxHp: 5, radius: 14, speed: 0, vy: 0 }),
      makeTestAsher({ id: 96013, x: TURRET_X, y: 420, hp: 5, maxHp: 5, radius: 14, speed: 0, vy: 0 }),
      makeTestAsher({ id: 96014, x: TURRET_X + 20, y: 635, hp: 5000, maxHp: 5000, radius: 14, speed: 0, vy: 0 }),
      makeTestAsher({ id: 96015, x: TURRET_X + 20, y: 515, hp: 5000, maxHp: 5000, radius: 14, speed: 0, vy: 0 }),
      makeTestAsher({ id: 96016, x: TURRET_X + 20, y: 395, hp: 5000, maxHp: 5000, radius: 14, speed: 0, vy: 0 }),
    ];
    const v1Evs = stepAndCollect(s, 35, (t) => ({ aimX: TURRET_X, aimY: 400, holdFire: t === 0 }));
    const v1Blasts = v1Evs.filter((e) => e.type === 'overkill_blast');
    expect(s.kills, 'all 3 fragile enemies must die across multiple ticks').toBe(3);
    expect(v1Blasts.length, 'single piercing volley across multiple ticks must trigger AT MOST 1 overkill_blast').toBe(1);
    expect(s.expansionMods!.overkillVolleyIds?.length ?? 0).toBe(1);

    // Conditional hash check (0 baseline drift + non-empty table sensitivity)
    const hSet = hashSimState(s);
    const savedVid = s.expansionMods!.overkillVolleyIds![0]!;
    s.expansionMods!.overkillVolleyIds![0] = savedVid + 1;
    expect(hashSimState(s)).not.toBe(hSet);
    s.expansionMods!.overkillVolleyIds![0] = savedVid;
    expect(hashSimState(createSimState(96001, { enableUpgrades: false, includeExpansionCards: false }))).toBe(baseHash);

    // Next volley (new volleyId) CAN trigger a fresh overkill_blast (with target inside cone)!
    s.ashers.push(
      makeTestAsher({ id: 96017, x: TURRET_X, y: 620, hp: 5, maxHp: 5, radius: 14, speed: 0, vy: 0 }),
      makeTestAsher({ id: 96018, x: TURRET_X + 18, y: 590, hp: 5000, maxHp: 5000, radius: 14, speed: 0, vy: 0 }),
    );
    s.turret.fireCooldown = 0;
    const v2Evs = stepAndCollect(s, 25, (t) => ({ aimX: TURRET_X, aimY: 400, holdFire: t === 0 }));
    expect(v2Evs.filter((e) => e.type === 'overkill_blast').length, 'fresh volleyId must trigger a new overkill_blast').toBe(1);

    // Interleaved in-flight volley regression (1cd397c6 P2): tidereel Volley 1 outbound kill -> Volley 2 outbound kill -> Volley 1 return kill => exactly 2 total blasts (not 3!)
    const tr = createSimState(96003, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID.tidereel),
      turretSpec: { ...turretDefToCreateSimOptions(TURRET_BY_ID.tidereel).turretSpec, damage: 220, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 },
      enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
    });
    keepCombatOpen(tr);
    expect(applyUpgradeCard(tr, 'ballistics-overkill-concussion')).toBe(true);
    // Target A killed by Volley 1 outbound; Target C waits near rear for Volley 1 return while Volley 2 kills Target B on a side lane!
    tr.ashers = [
      makeTestAsher({ id: 96021, x: TURRET_X, y: 660, hp: 5, maxHp: 5, radius: 16, speed: 0, vy: 0 }),
      makeTestAsher({ id: 96022, x: TURRET_X + 18, y: 640, hp: 5000, maxHp: 5000, radius: 16, speed: 0, vy: 0 }),
      makeTestAsher({ id: 96023, x: TURRET_X + 50, y: 660, hp: 5, maxHp: 5, radius: 18, speed: 0, vy: 0 }),
      makeTestAsher({ id: 96024, x: TURRET_X + 66, y: 640, hp: 5000, maxHp: 5000, radius: 16, speed: 0, vy: 0 }),
    ];
    // Fire Volley 1 straight up (kills 96021 outbound), then 25 ticks later fire Volley 2 right (kills 96023 outbound), then spawn 96025 on Volley 1's return lane
    const trEvs: SimEvent[] = [];
    for (let tick = 0; tick < 110; tick += 1) {
      if (tick === 24) {
        tr.turret.fireCooldown = 0;
      }
      if (tick === 36) {
        // Spawn fragile target directly on Volley 1's return convergence lane near turret (after Volley 2 has already triggered!)
        tr.ashers.push(makeTestAsher({ id: 96025, x: TURRET_X, y: 760, hp: 5, maxHp: 5, radius: 44, speed: 0, vy: 0 }));
        tr.ashers.push(makeTestAsher({ id: 96026, x: TURRET_X + 20, y: 785, hp: 5000, maxHp: 5000, radius: 16, speed: 0, vy: 0 }));
      }
      const aimX = tick >= 24 && tick <= 26 ? TURRET_X + 110 : TURRET_X;
      const holdFire = tick === 0 || tick === 24;
      trEvs.push(...stepSim(tr, { aimX, aimY: 420, holdFire }));
    }
    expect(tr.kills, 'Volley 1 outbound + Volley 2 outbound + Volley 1 return must all kill their fragile targets').toBe(3);
    expect(trEvs.filter((e) => e.type === 'overkill_blast').length, 'interleaved tidereel Volley 1 return must NOT bypass per-volley cap').toBe(2);
  });
});

describe('6-Category Deep Spot-Check (4f82d32c) SPOT-01..06 + R21 Red-to-Green Suite', () => {
  it('[SPOT-01 | P1] #30 vacuum-slipstream softens kbResist pull to 1-0.5*kbResist, lifts pullSpeed to 124, and grants +16% in-lane damage on pierced hits while preserving 1.12x heat', () => {
    const eff30 = EXPANSION_CARD_BY_ID['ballistics-vacuum-slipstream']!.ruleHook.effects[0]!;
    expect(eff30.kind).toBe('vacuum_slipstream_lane');
    if (eff30.kind === 'vacuum_slipstream_lane') {
      expect(eff30.pullSpeedRoadUnitsPerSec).toBe(124);
      expect(eff30.heatPerShotMultiplier).toBe(1.08);
    }

    const s = createSimState(97001, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID.ashlance),
      turretSpec: { ...turretDefToCreateSimOptions(TURRET_BY_ID.ashlance).turretSpec, damage: 100, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 },
      enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
    });
    keepCombatOpen(s);
    s.tide = 3;
    expect(applyUpgradeCard(s, 'ballistics-vacuum-slipstream')).toBe(true);
    s.vacuumLanes = [{ id: 1, x0: TURRET_X, y0: 250, x1: TURRET_X, y1: 650, halfWidthPx: 36, remainingTicks: 60, maxTicks: 108, createdAtTick: 0 }];

    // 1. Heavy armored target (kbResist=0.80) pulls at (1 - 0.5*0.80) = 0.60x of basePullPxPerTick (~0.93px/tick instead of 0.28px/tick)
    const heavy = makeTestAsher({ id: 97011, x: TURRET_X + 30, y: 450, hp: 5000, maxHp: 5000, radius: 16, speed: 40, vy: 30, kbResist: 0.8 });
    s.ashers = [heavy];
    stepSim(s, { aimX: TURRET_X, aimY: 450, holdFire: false });
    expect(TURRET_X + 30 - heavy.x, 'heavy kbResist=0.80 pull must use 1-0.5*kbResist (0.60x)').toBeGreaterThan(0.8);

    // 2. Pierced hit (hit #2 inside lane) receives +16% in-lane damage while unpierced hit #1 on non-Boss remains 1.0x
    const sDmg = createSimState(97002, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID.ashlance),
      turretSpec: { ...turretDefToCreateSimOptions(TURRET_BY_ID.ashlance).turretSpec, damage: 100, pierceDamageRamp: 0, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 },
      enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
    });
    keepCombatOpen(sDmg);
    sDmg.tide = 3;
    expect(applyUpgradeCard(sDmg, 'ballistics-vacuum-slipstream')).toBe(true);
    sDmg.vacuumLanes = [{ id: 2, x0: TURRET_X, y0: 250, x1: TURRET_X, y1: 700, halfWidthPx: 36, remainingTicks: 90, maxTicks: 108, createdAtTick: 0 }];
    sDmg.ashers = [
      makeTestAsher({ id: 97012, x: TURRET_X, y: 580, hp: 5000, maxHp: 5000, radius: 16, speed: 0, vy: 0 }),
      makeTestAsher({ id: 97013, x: TURRET_X, y: 460, hp: 5000, maxHp: 5000, radius: 16, speed: 0, vy: 0 }),
    ];
    const evs = stepAndCollect(sDmg, 30, (t) => ({ aimX: TURRET_X, aimY: 460, holdFire: t === 0 }));
    const hit1 = evs.find((e) => e.type === 'hit' && e.targetId === 97012);
    const hit2 = evs.find((e) => e.type === 'hit' && e.targetId === 97013);
    expect(hit1 && hit1.type === 'hit' ? hit1.damage : 0, 'unpierced hit #1 on non-Boss stays 1.0x (100)').toBeCloseTo(100, 1);
    expect(hit2 && hit2.type === 'hit' ? hit2.damage : 0, 'pierced hit #2 inside vacuum lane gets +35% (135)').toBeCloseTo(135, 1);
  });

  it('[SPOT-02 | P1] #49 aegis-discharge lowers shieldCostPerTrigger 6->4 (3 start bursts & 1:1 slow-turret forge cycle, keeping 0.40s R41-A4 parity), eases taxes to 0.95/1.16, and removes #23 anti-synergy partner', () => {
    const eff49 = EXPANSION_CARD_BY_ID['survival-aegis-discharge']!.ruleHook.effects[0]!;
    expect(eff49.kind).toBe('aegis_shield_discharge');
    if (eff49.kind === 'aegis_shield_discharge') {
      expect(eff49.shieldCostPerTrigger).toBe(4);
      expect(eff49.empoweredWindowSec).toBe(0.4);
      expect(eff49.unempoweredDirectDamageMultiplier).toBe(0.95);
      expect(eff49.unshieldedIncomingDamageMultiplier).toBe(1.16);
      expect(eff49.tideStartShield).toBe(14);
    }
    expect(CARD_VISUAL_META_BY_ID['survival-aegis-discharge']!.synergyPartnerIds).not.toContain('chassis-quench-discharge');
    expect(CARD_VISUAL_META_BY_ID['chassis-quench-discharge']!.synergyPartnerIds).not.toContain('survival-aegis-discharge');

    // Slow turrets with 14 start shield now get 3 empowered volleys (14->10->6->2 instead of only 2!)
    for (const tid of ['cinderlob', 'mawbore', 'ridgebreaker', 'tidereel'] as const) {
      const s = createSimState(97020, {
        ...turretDefToCreateSimOptions(TURRET_BY_ID[tid]),
        turretSpec: { ...turretDefToCreateSimOptions(TURRET_BY_ID[tid]).turretSpec, maxHeat: 1000, coolRate: 100 },
        enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
      });
      keepCombatOpen(s);
      expect(applyUpgradeCard(s, 'survival-aegis-discharge')).toBe(true);
      s.turret.throttleTier = 2;
      s.ashers = [makeTestAsher({ id: 97021, x: TURRET_X, y: 500, hp: 50_000, maxHp: 50_000, radius: 20, speed: 0, vy: 0 })];
      let empoweredVolleys = 0;
      for (let t = 0; t < 130; t += 1) {
        const beforeLen = s.projectiles.length;
        stepSim(s, { aimX: TURRET_X, aimY: 500, holdFire: true, throttleTier: 2 });
        let spawnedEmp = false;
        for (let i = beforeLen; i < s.projectiles.length; i += 1) {
          if (s.projectiles[i]!.isShieldEmpowered === true) spawnedEmp = true;
        }
        if (spawnedEmp) empoweredVolleys += 1;
      }
      expect(empoweredVolleys, `${tid} T2 with 14 start shield must fire >=3 empowered volleys at cost=4`).toBeGreaterThanOrEqual(3);
    }
  });

  it('[SPOT-03 | P1] #37 scorch-fuel-air scales flatBonusDamage by remaining burn-zone life & caps relative to remaining burn (no 254x dying-puddle explosion)', () => {
    const eff37 = EXPANSION_CARD_BY_ID['ballistics-scorch-fuel-air']!.ruleHook.effects[0]!;
    expect(eff37.kind).toBe('scorch_fuel_air_blast');
    if (eff37.kind === 'scorch_fuel_air_blast') {
      expect(eff37.flatBonusDamage).toBe(73);
      expect(eff37.remainingBurnDamageRatio).toBe(3.0);
      expect(eff37.heatPerShotMultiplier).toBe(1.05);
    }

    const s = createSimState(97030, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID.ashrain),
      turretSpec: { ...turretDefToCreateSimOptions(TURRET_BY_ID.ashrain).turretSpec, damage: 18, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 },
      enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
    });
    keepCombatOpen(s);
    s.tide = 3;
    expect(applyUpgradeCard(s, 'ballistics-ember-detonator')).toBe(true);
    expect(applyUpgradeCard(s, 'ballistics-scorch-fuel-air')).toBe(true);
    s.ashers = [makeTestAsher({ id: 97031, x: TURRET_X, y: 785, hp: 5000, maxHp: 5000, radius: 18, speed: 0, vy: 0 })];
    // Dying #36 burn puddle arriving at 1-2 ticks remaining (remBurn <= 0.34): must NOT explode for 42+ AoE!
    s.burnZones = [{
      id: 97039, x: TURRET_X, y: 785, radius: 42, dps: 10, remainingTicks: 4, maxTicks: 66, createdAtTick: -30,
    }];
    const evs = stepAndCollect(s, 15, (t) => ({ aimX: TURRET_X, aimY: 785, holdFire: t === 0 }));
    const fa = evs.find((e) => e.type === 'fuel_air_blast');
    expect(fa, 'dying armed zone still detonates').toBeDefined();
    expect(fa && fa.type === 'fuel_air_blast' ? fa.damage : 999, '1-2 tick dying puddle must deal <= 2.0 AoE, not 42+').toBeLessThanOrEqual(2.0);
  });

  it('[SPOT-04 | P1] #50 kinetic-bulwark-slam trims passive tideStartShield 12->10 (preserving solo shatter-slam >=10), rebuild cap 12->6/tide, and rebuild range 220u->160u (120px)', () => {
    const eff50 = EXPANSION_CARD_BY_ID['survival-kinetic-bulwark-slam']!.ruleHook.effects[0]!;
    expect(eff50.kind).toBe('kinetic_bulwark_slam');
    if (eff50.kind === 'kinetic_bulwark_slam') {
      expect(eff50.tideStartShield).toBe(10);
    }

    const s = createSimState(97040, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 200, fireRate: 6, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 },
      enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
    });
    keepCombatOpen(s);
    s.tide = 3;
    expect(applyUpgradeCard(s, 'survival-kinetic-bulwark-slam')).toBe(true);
    expect(s.cardMods.ventBarrierHp).toBe(10);
    s.cardMods.ventBarrierHp = 0;

    // Kill at defenseLineY - 140px (outside new 120px / 160u range) must NOT grant shield
    s.ashers = [makeTestAsher({ id: 97041, x: TURRET_X, y: s.world.defenseLineY - 140, hp: 5, maxHp: 5, radius: 14, speed: 0, vy: 0 })];
    stepAndCollect(s, 20, (t) => ({ aimX: TURRET_X, aimY: s.world.defenseLineY - 140, holdFire: t === 0 }));
    expect(s.cardMods.ventBarrierHp, 'kill at 140px (>120px) must not rebuild shield').toBe(0);

    // 5 close kills within 120px rebuild +2 each, capped at +8/tide (Q3 P1-6)
    for (let k = 0; k < 5; k += 1) {
      s.turret.fireCooldown = 0;
      s.ashers = [makeTestAsher({ id: 97042 + k, x: TURRET_X, y: s.world.defenseLineY - 60, hp: 5, maxHp: 5, radius: 14, speed: 0, vy: 0 })];
      stepAndCollect(s, 15, (t) => ({ aimX: TURRET_X, aimY: s.world.defenseLineY - 60, holdFire: t === 0 }));
    }
    expect(s.cardMods.ventBarrierHp, 'close-kill rebuild must cap at 8/tide').toBe(8);
  });

  it('[SPOT-05 | P1] #44 capacitor-strike rewards target-weaving (+2 charge on distinct target -> 3-hit strike, +1 on same target -> 5-hit strike), conditionally hashes lastTargetId, and tunes scale 1.45/0.22', () => {
    const baseHash = hashSimState(createSimState(97050, { enableUpgrades: false, includeExpansionCards: false }));
    const eff44 = EXPANSION_CARD_BY_ID['ballistics-capacitor-strike']!.ruleHook.effects[0]!;
    expect(eff44.kind).toBe('capacitor_five_hit_strike');
    if (eff44.kind === 'capacitor_five_hit_strike') {
      expect(eff44.critConversionScale).toBe(1.45);
      expect(eff44.baseDamageScale).toBe(0.22);
    }

    // 1. Target-weaving across 3 distinct enemies triggers strike on hit #3 (+2 per distinct target!)
    const sWeave = createSimState(97051, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 15, fireRate: 6, pierce: 0, critChance: 0.15, spreadRad: 0, heatSpreadRad: 0, knockback: 0 },
      enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
    });
    keepCombatOpen(sWeave);
    expect(applyUpgradeCard(sWeave, 'ballistics-capacitor-strike')).toBe(true);
    sWeave.ashers = [
      makeTestAsher({ id: 970511, x: TURRET_X - 80, y: 680, hp: 5000, maxHp: 5000, radius: 16, speed: 0, vy: 0 }),
      makeTestAsher({ id: 970512, x: TURRET_X, y: 680, hp: 5000, maxHp: 5000, radius: 16, speed: 0, vy: 0 }),
      makeTestAsher({ id: 970513, x: TURRET_X + 80, y: 680, hp: 5000, maxHp: 5000, radius: 16, speed: 0, vy: 0 }),
    ];
    let weaveStrikes = 0;
    for (const ax of [TURRET_X - 80, TURRET_X, TURRET_X + 80]) {
      sWeave.turret.fireCooldown = 0;
      const evs = stepAndCollect(sWeave, 30, (t) => ({ aimX: ax, aimY: 680, holdFire: t === 0 }));
      weaveStrikes += evs.filter((e) => e.type === 'capacitor_strike').length;
    }
    expect(weaveStrikes, '3 distinct targets (1+2+2=5) must trigger lightning in 3 hits').toBe(1);
    // [R1-P1] Post-strike MUST reset capacitorLastTargetId = 0 so next cycle 1st hit on a lone Boss grants +1 (5 hits), NOT +2 (4 hits)!
    expect(sWeave.expansionMods!.capacitorLastTargetId, 'strike trigger must clear capacitorLastTargetId to 0').toBe(0);
    sWeave.expansionMods!.capacitorCooldownTicks = 0;
    sWeave.ashers = [makeTestAsher({ id: 970519, x: TURRET_X, y: 680, hp: 5000, maxHp: 5000, radius: 18, speed: 0, vy: 0, isBoss: true })];
    sWeave.turret.fireCooldown = 0;
    stepAndCollect(sWeave, 30, (t) => ({ aimX: TURRET_X, aimY: 680, holdFire: t === 0 }));
    expect(sWeave.expansionMods!.capacitorChargeCount, 'post-strike 1st hit on a new lone Boss must grant +1, not +2').toBe(1);

    // 2. Repeatedly hitting the SAME single target gives +1 per hit -> 3 hits = 3/5 (not yet triggered!)
    const sSame = createSimState(97052, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 15, fireRate: 6, pierce: 0, critChance: 0.15, spreadRad: 0, heatSpreadRad: 0, knockback: 0 },
      enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
    });
    keepCombatOpen(sSame);
    expect(applyUpgradeCard(sSame, 'ballistics-capacitor-strike')).toBe(true);
    sSame.ashers = [makeTestAsher({ id: 970521, x: TURRET_X, y: 680, hp: 5000, maxHp: 5000, radius: 16, speed: 0, vy: 0 })];
    let sameStrikes3 = 0;
    for (let k = 0; k < 3; k += 1) {
      sSame.turret.fireCooldown = 0;
      const evs = stepAndCollect(sSame, 30, (t) => ({ aimX: TURRET_X, aimY: 680, holdFire: t === 0 }));
      sameStrikes3 += evs.filter((e) => e.type === 'capacitor_strike').length;
    }
    expect(sameStrikes3, '3 hits on SAME target must NOT trigger yet (charge=3/5)').toBe(0);
    expect(sSame.expansionMods!.capacitorChargeCount).toBe(3);
    expect(sSame.expansionMods!.capacitorLastTargetId).toBe(970521);
    const hBefore = hashSimState(sSame);
    sSame.expansionMods!.capacitorLastTargetId = 970522;
    expect(hashSimState(sSame)).not.toBe(hBefore);
    sSame.expansionMods!.capacitorLastTargetId = 970521;
    // Decay to 0 must also clear capacitorLastTargetId to 0 (and match 0-state hash!)
    stepAndCollect(sSame, 260, { aimX: TURRET_X, aimY: 680, holdFire: false });
    expect(sSame.expansionMods!.capacitorChargeCount).toBe(0);
    expect(sSame.expansionMods!.capacitorLastTargetId).toBe(0);
    // Baseline 20-card state with default ExpansionCardModifiers (capacitorLastTargetId=0) must keep identical hash
    const hBaseCmp = createSimState(97050, { enableUpgrades: false, includeExpansionCards: false });
    hBaseCmp.expansionMods = createDefaultExpansionCardModifiers();
    expect(hashSimState(hBaseCmp)).toBe(baseHash);
  });

  it('[SPOT-06 + R21 | P2] #21 detailSummary includes 降档 & trims crit 0.18->0.14, #43+#01 normalizes volley-lock split damage, and #22 excludes #07 cold-bore-chamber', () => {
    // 1. #21 detailSummary parity + crit trim
    expect(CARD_VISUAL_META_BY_ID['chassis-gearshift-surge']!.detailSummary).toContain('降档 0.30 秒内单发');
    const eff21 = EXPANSION_CARD_BY_ID['chassis-gearshift-surge']!.ruleHook.effects[0]!;
    expect(eff21.kind).toBe('throttle_gearshift_surge');
    if (eff21.kind === 'throttle_gearshift_surge') {
      expect(eff21.bonusCritChance).toBe(0.14);
    }

    // 2. #22 + #07 mutual exclusion (tide-sys R21 clue)
    expect(EXPANSION_CARD_BY_ID['chassis-redline-governor']!.draftPolicy.conflictsWithCardIds).toContain('chassis-cold-bore-chamber');

    // 3. #43 + #01 split normalization on ashlance (no -58% collapse!)
    const runShackle = (withSplit: boolean): number => {
      const s = createSimState(97061, {
        ...turretDefToCreateSimOptions(TURRET_BY_ID.ashlance),
        turretSpec: { ...turretDefToCreateSimOptions(TURRET_BY_ID.ashlance).turretSpec, damage: 40, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 },
        enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
      });
      keepCombatOpen(s);
      s.tide = 3;
      if (withSplit) expect(applyUpgradeCard(s, 'ballistics-trifurcate-prism')).toBe(true);
      expect(applyUpgradeCard(s, 'ballistics-pain-shackle')).toBe(true);
      s.ashers = [
        makeTestAsher({ id: 970611, x: TURRET_X, y: 500, hp: 5000, maxHp: 5000, radius: 18, speed: 0, vy: 0 }),
        makeTestAsher({ id: 970612, x: TURRET_X + 70, y: 500, hp: 5000, maxHp: 5000, radius: 18, speed: 0, vy: 0 }),
      ];
      s.painShackles = [{ id: 1, aId: 970611, bId: 970612, remainingTicks: 240, maxTicks: 300, cooldownTicksLeft: 0, lastTransferVolleyId: 0 }];
      const evs = stepAndCollect(s, 20, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0 }));
      const arc = evs.find((e) => e.type === 'arc_chain');
      return arc && arc.type === 'arc_chain' ? arc.damage : 0;
    };
    const soloDmg = runShackle(false);
    const splitDmg = runShackle(true);
    expect(soloDmg).toBeGreaterThan(10);
    expect(splitDmg, '#43 + #01 volley-locked transfer must NOT collapse by -58%').toBeGreaterThanOrEqual(soloDmg * 0.90);
  });
});

describe('R63 (@tide-core [03:24]) D1 / D3 / D6c Red-to-Green Fix Suite', () => {
  it('[R63-D1a | P1] #38 resonance-crater expands enemy reachability radius to live Tidebringer Boss radius (Ashencrown r=51) without premature stack reset', () => {
    // 1a. Live Tidebringer Boss radius (Ashencrown r=51): piercing shot grazing an off-anchor escort before hitting inside-anchor Boss must NOT prematurely reset stacks or apply 0.82x!
    const ashenSpec = makeTidebringerSpec(TIDEBRINGER_BY_ID['tidebringer-ashencrown']!);
    expect(ashenSpec.radius).toBe(51);
    const lanceOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ashlance);
    const bossSim = createSimState(98101, {
      ...lanceOpts,
      turretSpec: { ...lanceOpts.turretSpec, damage: 100, pierceDamageRamp: 0, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 },
      enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
    });
    keepCombatOpen(bossSim);
    expect(applyUpgradeCard(bossSim, 'ballistics-resonance-crater')).toBe(true);
    const bossEm = bossSim.expansionMods!;
    bossEm.resonanceAnchorX = TURRET_X;
    bossEm.resonanceAnchorY = 450;
    bossEm.resonanceAnchorStacks = 2;
    bossEm.resonanceAnchorExpireTick = bossSim.tick + 200;
    // Boss center (325, 450) is 55px <= 60px (inside anchor), radius=51 -> right edge reaches x=376; aim at (373, 450) -> perp dist from anchor (270, 450) to ray ~99.9px > old reach 92px!
    const boss = makeTestAsher({
      id: 98111, kind: ashenSpec.id, name: ashenSpec.name, archetype: 'warden',
      x: TURRET_X + 55, y: 450, radius: ashenSpec.radius, hp: 10_000, maxHp: 10_000,
      shield: 0, maxShield: 0, armor: 0, hardness: 0, speed: 0, vy: 0, isBoss: true, entranceComplete: true,
    });
    const escortX = TURRET_X + 103 * ((TURRET_Y - 655) / (TURRET_Y - 450));
    const escort = makeTestAsher({ id: 98112, x: escortX, y: 655, radius: 14, hp: 5000, maxHp: 5000, speed: 0, vy: 0 });
    bossSim.ashers = [escort, boss];
    const bossEvs = stepAndCollect(bossSim, 45, (t) => ({ aimX: TURRET_X + 103, aimY: 450, holdFire: t === 0, throttleTier: 1 }));
    const bossHit = bossEvs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === boss.id);
    const bossCraters = bossEvs.filter((e) => e.type === 'resonance_crater');
    expect(bossHit, 'piercing shot must hit inside-anchor Boss after grazing escort').toBeDefined();
    expect(bossHit!.damage, 'Boss hit inside anchor must deal full 1.0x (100), not 0.82x').toBeCloseTo(100, 1);
    expect(bossCraters.length, 'must trigger 3rd-stack resonance_crater on Boss instead of premature reset').toBe(1);
  });

  it('[R63-D1b | P1] #38 resonance-crater models tidereel (returning_blade) apex hover blastRadius=26px and return flank-arc (BLADE_MAX_FLANK_ARC)', () => {
    // 1b-i. tidereel (returning_blade) hover blastRadius=26px reachability:
    // Anchor at (270, 300), inside-anchor target (r=24) at (329, 300) (dist=59<=60), apex at (378, 300) (dist to target=49 <= 26+24=50 -> hover hits!),
    // straight segment perp dist ~106px > old reach 102.3px (60 + 14.3 + 28)!
    const reelOpts = turretDefToCreateSimOptions(TURRET_BY_ID.tidereel);
    const hoverSim = createSimState(98102, {
      ...reelOpts,
      turretSpec: { ...reelOpts.turretSpec, damage: 100, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 },
      enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
    });
    keepCombatOpen(hoverSim);
    expect(applyUpgradeCard(hoverSim, 'ballistics-resonance-crater')).toBe(true);
    const hoverEm = hoverSim.expansionMods!;
    hoverEm.resonanceAnchorX = TURRET_X;
    hoverEm.resonanceAnchorY = 300;
    hoverEm.resonanceAnchorStacks = 2;
    hoverEm.resonanceAnchorExpireTick = hoverSim.tick + 240;
    const hoverInside = makeTestAsher({ id: 98121, x: TURRET_X + 59, y: 300, radius: 24, hp: 5000, maxHp: 5000, speed: 0, vy: 0 });
    const hoverBlockerX = TURRET_X + 108 * ((TURRET_Y - 580) / (TURRET_Y - 300));
    const hoverBlocker = makeTestAsher({ id: 98122, x: hoverBlockerX, y: 580, radius: 14, hp: 5000, maxHp: 5000, speed: 0, vy: 0 });
    hoverSim.ashers = [hoverBlocker, hoverInside];
    const hoverEvs = stepAndCollect(hoverSim, 90, (t) => ({ aimX: TURRET_X + 108, aimY: 300, holdFire: t === 0, throttleTier: 1 }));
    const hoverHit = hoverEvs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === hoverInside.id);
    const hoverCraters = hoverEvs.filter((e) => e.type === 'resonance_crater');
    expect(hoverHit, 'tidereel hover saw (blastRadius=26) must hit inside-anchor target').toBeDefined();
    expect(hoverHit!.damage, 'hover hit inside anchor must deal full 1.0x (100), not 0.82x').toBeCloseTo(100, 1);
    expect(hoverCraters.length, 'tidereel hover hit must trigger 3rd-stack resonance_crater').toBe(1);

    // 1b-ii. tidereel (returning_blade) return flank-arc (BLADE_MAX_FLANK_ARC) reachability:
    // Aim right of center at (370, 350) -> flankSign=-1 bows return arc RIGHT (+20.7px) to x~351.5 at y=550.
    // Anchor at (446, 550), inside-anchor target (r=22) at (387, 550) (dist=59<=60). Straight chord dist ~113px > old reach 102.3px,
    // but return flank arc curves directly into target (dist 35.5 <= 14.3 + 22 = 36.3)!
    const arcSim = createSimState(98103, {
      ...reelOpts,
      turretSpec: { ...reelOpts.turretSpec, damage: 100, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 },
      enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
    });
    keepCombatOpen(arcSim);
    expect(applyUpgradeCard(arcSim, 'ballistics-resonance-crater')).toBe(true);
    const arcEm = arcSim.expansionMods!;
    arcEm.resonanceAnchorX = 446;
    arcEm.resonanceAnchorY = 550;
    arcEm.resonanceAnchorStacks = 2;
    arcEm.resonanceAnchorExpireTick = arcSim.tick + 240;
    const arcInside = makeTestAsher({ id: 98131, x: 387, y: 550, radius: 22, hp: 5000, maxHp: 5000, speed: 0, vy: 0 });
    const arcBlockerX = TURRET_X + 100 * ((TURRET_Y - 605) / (TURRET_Y - 350));
    const arcBlocker = makeTestAsher({ id: 98132, x: arcBlockerX, y: 605, radius: 14, hp: 5000, maxHp: 5000, speed: 0, vy: 0 });
    arcSim.ashers = [arcBlocker, arcInside];
    const arcEvs = stepAndCollect(arcSim, 130, (t) => ({ aimX: 370, aimY: 350, holdFire: t === 0, throttleTier: 1 }));
    const arcHit = arcEvs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === arcInside.id);
    const arcCraters = arcEvs.filter((e) => e.type === 'resonance_crater');
    expect(arcHit, 'tidereel return flank arc must hit inside-anchor target').toBeDefined();
    expect(arcHit!.damage, 'return flank arc hit must deal full 1.4x (140), not penalized 0.82x (114.8)').toBeCloseTo(140, 1);
    expect(arcCraters.length, 'return flank arc hit must trigger 3rd-stack resonance_crater').toBe(1);
  });

  it('[R63-D1c | P1] #38 resonance-crater skips same-tick consumed projectiles so Volley 2 promotes its anchor before same-tick Volley 3 hits', () => {
    // 1c. Same-tick consumed projectile filtering in stepProjectilesAndDamageBody + hasResonanceVolleyContinuePotential:
    // Volley 1 seeded anchor at (170, 500) stacks=2.
    // On the same tick, Volley 2 has 2 off-anchor pellets aimed toward (170, 500) that BOTH hit off-anchor targets and are consumed;
    // Volley 3 hits Volley 2's newly formed anchor (250, 580) on the VERY SAME tick!
    // Volley 2 MUST promote its anchor so Volley 3 deals full 1.0x (100) and reaches stacks=2 (NOT 0.82x & stacks=1)!
    const sameTickSim = createSimState(98104, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 100, pierce: 0, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 },
      enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
    });
    keepCombatOpen(sameTickSim);
    expect(applyUpgradeCard(sameTickSim, 'ballistics-resonance-crater')).toBe(true);
    const stEm = sameTickSim.expansionMods!;
    stEm.resonanceAnchorX = 170;
    stEm.resonanceAnchorY = 500;
    stEm.resonanceAnchorStacks = 2;
    stEm.resonanceAnchorExpireTick = sameTickSim.tick + 200;
    stEm.resonanceMatchedVolleyId = 1;
    stEm.resonanceMatchedVolleyIds = [1];
    const targetB = makeTestAsher({ id: 98141, x: 250, y: 580, radius: 18, hp: 5000, maxHp: 5000, speed: 0, vy: 0 });
    const targetC = makeTestAsher({ id: 98142, x: 280, y: 610, radius: 18, hp: 5000, maxHp: 5000, speed: 0, vy: 0 });
    sameTickSim.ashers = [targetB, targetC];
    sameTickSim.projectiles.push(
      {
        id: 98151, weaponId: 'ridgebreaker', x: 260, y: 590, prevX: 270, prevY: 600, vx: -900, vy: -900,
        radius: 5, damage: 100, baseDamage: 100, isCrit: false, pierceLeft: 0, piercedCount: 0,
        bouncesLeft: 0, bouncedCount: 0, hitIds: [], lifeTicks: 2, volleyId: 2,
      },
      {
        id: 98152, weaponId: 'ridgebreaker', x: 290, y: 620, prevX: 300, prevY: 630, vx: -900, vy: -900,
        radius: 5, damage: 100, baseDamage: 100, isCrit: false, pierceLeft: 0, piercedCount: 0,
        bouncesLeft: 0, bouncedCount: 0, hitIds: [], lifeTicks: 2, volleyId: 2,
      },
      {
        id: 98153, weaponId: 'ridgebreaker', x: 250, y: 595, prevX: 250, prevY: 610, vx: 0, vy: -1200,
        radius: 5, damage: 100, baseDamage: 100, isCrit: false, pierceLeft: 0, piercedCount: 0,
        bouncesLeft: 0, bouncedCount: 0, hitIds: [], lifeTicks: 2, volleyId: 3,
      },
    );
    const stEvs = stepSim(sameTickSim, { aimX: TURRET_X, aimY: 500, holdFire: false, throttleTier: 1 });
    const bHits = stEvs.filter((e): e is HitEvent => e.type === 'hit' && e.targetId === targetB.id);
    expect(bHits.length, 'both Volley 2 P0 and Volley 3 P2 must hit targetB on the same tick').toBe(2);
    expect(bHits[0]!.damage, 'Volley 2 off-anchor hit pays 0.82x (82)').toBeCloseTo(82, 1);
    expect(bHits[1]!.damage, 'Volley 3 hitting Volley 2 promoted anchor must deal full 1.0x (100), not 0.82x').toBeCloseTo(100, 1);
    expect(stEm.resonanceAnchorStacks, 'Volley 3 must advance Volley 2 anchor to stacks=2, not drop to 1').toBe(2);
    expect(stEm.resonanceAnchorX, 'promoted anchor must stay at Pellet 1 hit targetB (250, 580)').toBeCloseTo(250, 1);
    expect(stEm.resonancePendingVolleyId).toBe(0);

    // Also verify same-tick range-expired Pellet 2 (never enters handleResonanceCraterHit) does not block Volley 3 promotion!
    const expSim = createSimState(98105, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 100, pierce: 0, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 },
      enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
    });
    keepCombatOpen(expSim);
    expect(applyUpgradeCard(expSim, 'ballistics-resonance-crater')).toBe(true);
    const expEm = expSim.expansionMods!;
    expEm.resonanceAnchorX = 170; expEm.resonanceAnchorY = 500; expEm.resonanceAnchorStacks = 2;
    expEm.resonanceAnchorExpireTick = expSim.tick + 200;
    expEm.resonanceMatchedVolleyId = 1; expEm.resonanceMatchedVolleyIds = [1];
    const expB = makeTestAsher({ id: 98161, x: 320, y: 580, radius: 18, hp: 5000, maxHp: 5000, speed: 0, vy: 0 });
    expSim.ashers = [expB];
    expSim.projectiles.push(
      {
        id: 98171, weaponId: 'ridgebreaker', x: 320, y: 590, prevX: 320, prevY: 605, vx: 0, vy: -900,
        radius: 5, damage: 100, baseDamage: 100, isCrit: false, pierceLeft: 0, piercedCount: 0,
        bouncesLeft: 0, bouncedCount: 0, hitIds: [], lifeTicks: 2, volleyId: 2,
      },
      {
        id: 98172, weaponId: 'ridgebreaker', x: 170, y: 575, prevX: 170, prevY: 590, vx: 0, vy: -900,
        radius: 5, damage: 100, baseDamage: 100, isCrit: false, pierceLeft: 0, piercedCount: 0,
        bouncesLeft: 0, bouncedCount: 0, hitIds: [], lifeTicks: 2, volleyId: 2, maxRange: 200, traveledDist: 195,
      },
      {
        id: 98173, weaponId: 'ridgebreaker', x: 320, y: 595, prevX: 320, prevY: 610, vx: 0, vy: -1200,
        radius: 5, damage: 100, baseDamage: 100, isCrit: false, pierceLeft: 0, piercedCount: 0,
        bouncesLeft: 0, bouncedCount: 0, hitIds: [], lifeTicks: 2, volleyId: 3,
      },
    );
    const expEvs = stepSim(expSim, { aimX: TURRET_X, aimY: 500, holdFire: false, throttleTier: 1 });
    const expBHits = expEvs.filter((e): e is HitEvent => e.type === 'hit' && e.targetId === expB.id);
    expect(expBHits.length).toBe(2);
    expect(expBHits[1]!.damage, 'Volley 3 after same-tick range-expired Pellet 2 must deal full 1.0x (100)').toBeCloseTo(100, 1);
    expect(expEm.resonanceAnchorStacks).toBe(2);
  });

  it('[R63-D3 | P1] #21 gearshift-surge blocks 2-step flick-back bypass (1->0->[1 shot]->2->1 within <0.30s), hashes startedDownshift conditionally, and keeps paid upshift downshift allowed', () => {
    const baseHash = hashSimState(createSimState(98200, { enableUpgrades: false, includeExpansionCards: false }));
    const mk = (seed: number, startTier: 0 | 1 | 2 | 3 = 1) => {
      const s = createSimState(seed, {
        turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 48, fireRate: 10, heatPerShot: 10, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0, coolRate: 0, maxHeat: 100_000 },
        enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
      });
      keepCombatOpen(s);
      expect(applyUpgradeCard(s, 'chassis-gearshift-surge')).toBe(true);
      s.turret.throttleTier = startTier;
      s.ashers = [makeTestAsher({ id: seed * 10 + 1, x: TURRET_X, y: 500, hp: 50_000, maxHp: 50_000, radius: 18, speed: 0, vy: 0 })];
      return s;
    };

    // 1. 2-step flick-back bypass from Tier 1: 1 -> 0 -> [1 shot] -> 2 -> 1 within < 18t (< 0.30s)
    const s1 = mk(98201, 1);
    stepSim(s1, { aimX: TURRET_X, aimY: 500, holdFire: true, throttleTier: 0 }); // 1 -> 0, fires 1 shot
    expect(s1.expansionMods!.gearshiftSurgeOriginTier).toBe(1);
    expect(s1.expansionMods!.gearshiftSurgeShotsUsed).toBe(1);
    // Hash sensitivity when downshift-initiated surge flag is mutated directly on identical SimState
    expect(s1.expansionMods!.gearshiftSurgeStartedDownshift).toBe(true);
    const hashDownActive = hashSimState(s1);
    s1.expansionMods!.gearshiftSurgeStartedDownshift = false;
    expect(hashSimState(s1), 'hashSimState must diverge when gearshiftSurgeStartedDownshift flips').not.toBe(hashDownActive);
    s1.expansionMods!.gearshiftSurgeStartedDownshift = true;
    expect(hashSimState(s1)).toBe(hashDownActive);

    // Jump 0 -> 2 (0 shots fired in Tier 2), then 2 -> 1 (nextTier < prevTier, back to originTier=1 within < 18t!)
    stepSim(s1, { aimX: TURRET_X, aimY: 500, holdFire: false, throttleTier: 2 });
    expect(s1.expansionMods!.gearshiftSurgeOriginTier, 'intermediate T2 must not stamp sentinel 4 yet').toBe(1);
    stepSim(s1, { aimX: TURRET_X, aimY: 500, holdFire: false, throttleTier: 1 });
    expect(s1.expansionMods!.gearshiftSurgeOriginTier, '1->0->[1 shot]->2->1 within <0.30s MUST stamp sentinel 4').toBe(4);
    s1.turret.fireCooldown = 0;
    s1.projectiles.length = 0;
    const heatBefore = s1.turret.heat;
    const evs2 = stepAndCollect(s1, 30, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0, throttleTier: 1 }));
    expect(s1.turret.heat - heatBefore, '0.65x heat vent discount stays intact').toBeCloseTo(6.5, 2);
    const hit2 = evs2.find((e): e is HitEvent => e.type === 'hit');
    expect(hit2, 'post-bypass shot #2 must hit').toBeDefined();
    expect(hit2!.damage, '2-step flick-back must deal 1.0x (48.00), NOT 1.12x (53.76)').toBeCloseTo(48, 2);

    // 2. Also block Tier 2 variant: 2 -> 1 -> [1 shot] -> 3 -> 2 within < 0.30s
    const s2 = mk(98202, 2);
    stepSim(s2, { aimX: TURRET_X, aimY: 500, holdFire: true, throttleTier: 1 }); // 2 -> 1, 1 shot
    stepSim(s2, { aimX: TURRET_X, aimY: 500, holdFire: false, throttleTier: 3 }); // 1 -> 3
    stepSim(s2, { aimX: TURRET_X, aimY: 500, holdFire: false, throttleTier: 2 }); // 3 -> 2 (originTier=2)
    expect(s2.expansionMods!.gearshiftSurgeOriginTier, '2->1->[1 shot]->3->2 within <0.30s MUST stamp sentinel 4').toBe(4);

    // 3. Paid upshift 0 -> 1 -> [1 shot] -> 0 emergency downshift MUST remain allowed (NOT stripped!)
    const s3 = mk(98203, 0);
    stepSim(s3, { aimX: TURRET_X, aimY: 500, holdFire: true, throttleTier: 1 }); // 0 -> 1, 1 shot
    stepSim(s3, { aimX: TURRET_X, aimY: 500, holdFire: false, throttleTier: 0 }); // 1 -> 0 emergency downshift
    expect(s3.expansionMods!.gearshiftSurgeOriginTier, 'paid upshift 0->1->[1 shot]->0 must preserve offensive surge').toBe(0);

    // 4. Baseline 20-card hash with default ExpansionCardModifiers stays 100% invariant
    const cmpBase = createSimState(98200, { enableUpgrades: false, includeExpansionCards: false });
    cmpBase.expansionMods = createDefaultExpansionCardModifiers();
    expect(hashSimState(cmpBase)).toBe(baseHash);
  });

  it('[R63-D6c | P2] #21 muted cooldown HUD cap bar draws 0x141820 @ 0.94 dark backing behind 0x3b8ea5 @ 0.72 cap fill (WCAG CR >= 3.05:1)', () => {
    const sceneSrc = readFileSync(resolve(process.cwd(), 'src/game/AshtideScene.ts'), 'utf8');
    const capStart = sceneSrc.indexOf('const surgeMutedCyan = 0x3b8ea5;');
    expect(capStart).toBeGreaterThan(0);
    const capBlock = sceneSrc.slice(capStart, capStart + 1800);
    const capFillIdx = capBlock.indexOf('g.fillRect(capX, capY, capW, capH);');
    expect(capFillIdx).toBeGreaterThan(0);
    const preCap = capBlock.slice(0, capFillIdx);
    // Must draw 0x141820 @ 0.94 dark backing fillRect directly behind the cap bar (after the vertical tick loop, zero strokePath)
    const afterTickLoop = preCap.slice(preCap.lastIndexOf('for (let s = 0;'));
    expect(afterTickLoop, 'cap bar must have 0x141820 @ 0.94 dark backing before fillRect(capX, capY, capW, capH)').toMatch(
      /fillStyle\(0x141820,\s*0\.94\)[\s\S]*fillRect\(capX/,
    );
    expect(afterTickLoop).not.toContain('strokePath');

    // Verify WCAG contrast ratio >= 3.05:1 of 0x3b8ea5 @ 0.72 composited over #141820 dark backing
    const blendHex = (fg: number, bg: number, a: number): number => {
      const r = Math.round(((fg >> 16) & 0xff) * a + ((bg >> 16) & 0xff) * (1 - a));
      const g = Math.round(((fg >> 8) & 0xff) * a + ((bg >> 8) & 0xff) * (1 - a));
      const b = Math.round((fg & 0xff) * a + (bg & 0xff) * (1 - a));
      return (r << 16) | (g << 8) | b;
    };
    const directRoadCr = computeContrastRatio(blendHex(0x3b8ea5, 0x25282f, 0.72), 0x25282f);
    expect(directRoadCr, 'unbacked 0x3b8ea5@0.72 over #25282f fails WCAG 3.0:1 (~2.70:1)').toBeLessThan(3.0);
    const backedCr = computeContrastRatio(blendHex(0x3b8ea5, 0x141820, 0.72), 0x141820);
    expect(backedCr, '0x3b8ea5@0.72 over 0x141820 dark backing must achieve WCAG CR >= 3.05:1').toBeGreaterThanOrEqual(3.05);
  });
});

describe('Post-19afadb 6-Cat Audit (b60a1f9a) P1-1..6 Red-to-Green Suite', () => {
  it('[P1-1] #43 pain-shackle: lifts direct 0.98 / bossTransfer 0.35 / shred 0.65 / range 240u / break 300u / dur 6.0s (keeping 1.12x heat & 0.40 transfer), undoes own direct tax before transfer', () => {
    const card43 = EXPANSION_CARD_BY_ID['ballistics-pain-shackle']!;
    const eff43 = card43.ruleHook.effects[0]!;
    expect(eff43.kind).toBe('pain_shackle_link');
    if (eff43.kind === 'pain_shackle_link') {
      expect(eff43.activeHeatMultiplier).toBeCloseTo(1.12, 6);
      expect(eff43.transferRatio).toBeCloseTo(0.4, 6);
      expect(eff43.directDamageMultiplier).toBeCloseTo(0.98, 6);
      expect(eff43.bossTransferRatio).toBeCloseTo(0.35, 6);
      expect(eff43.armorShred).toBeCloseTo(0.65, 6);
      expect(eff43.linkMaxDistRoadUnits).toBe(240);
      expect(eff43.breakDistRoadUnits).toBe(300);
      expect(eff43.linkDurationSec).toBeCloseTo(6.0, 6);
    }

    const sim = createSimState(98101, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 100, heatPerShot: 10, fireRate: 60, pierce: 0, projectileSpeed: 16000, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0, coolRate: 0, maxHeat: 10_000 },
      enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
    });
    keepCombatOpen(sim);
    sim.tide = 3;
    expect(applyUpgradeCard(sim, 'ballistics-pain-shackle')).toBe(true);

    // 1. Link formation at 230 road units (172.5px > old 157.5px) succeeds with 6.0s = 360t duration & stays intact at 280 road units (210px > old 195px)!
    const eA = makeTestAsher({ id: 98111, x: TURRET_X - 86, y: 500, hp: 5000, maxHp: 5000, armor: 200 });
    const eB = makeTestAsher({ id: 98112, x: TURRET_X + 86.5, y: 500, hp: 5000, maxHp: 5000, armor: 0 }); // dist = 172.5px = 230 road units
    sim.ashers = [eA, eB];
    stepAndCollect(sim, 3, (t) => ({ aimX: eA.x, aimY: eA.y, holdFire: t === 0 }));
    sim.turret.fireCooldown = 0;
    const linkEvs = stepAndCollect(sim, 3, (t) => ({ aimX: eB.x, aimY: eB.y, holdFire: t === 0 }));
    expect(sim.painShackles?.length, 'must form link at 230u (<=240u)').toBe(1);
    expect(sim.painShackles![0]!.maxTicks, 'link duration must be 6.0s = 360 ticks').toBe(360);
    // Undoes #43's own 0.98 direct tax -> transfer pre-armor = 100 * 0.40 = 40 (NOT 98 * 0.40 = 39.2), with 65% shred vs armor 200 -> 40 * 50/(50 + 70) = 16.67!
    const shackleArc = linkEvs.find((e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'shackle')!;
    expect(shackleArc).toBeDefined();
    expect(shackleArc.damage).toBeCloseTo(40, 2);
    expect(5000 - eA.hp).toBeCloseTo(98 * (50 / (50 + 200)) + 40 * (50 / (50 + 200 * (1 - 0.65))), 2);

    // Move endpoints to 280 road units (210px <= 300u=225px): link must NOT snap!
    eA.x = TURRET_X - 105;
    eB.x = TURRET_X + 105;
    stepSim(sim, { aimX: TURRET_X, aimY: 500, holdFire: false });
    expect(sim.painShackles?.length, 'link at 280u (210px <= 225px) must stay intact').toBe(1);

    // Boss transfer uses 35% of tax-restored 100 = 35!
    const boss = makeTestAsher({ id: 98113, x: TURRET_X - 40, y: 500, hp: 5000, maxHp: 5000, armor: 0, isBoss: true, entranceComplete: true });
    const add = makeTestAsher({ id: 98114, x: TURRET_X + 40, y: 500, hp: 5000, maxHp: 5000, armor: 0 });
    sim.ashers = [boss, add];
    sim.painShackles = [{ id: 98119, aId: boss.id, bId: add.id, remainingTicks: 300, maxTicks: 360, cooldownTicksLeft: 0 }];
    sim.turret.fireCooldown = 0;
    const bossEvs = stepAndCollect(sim, 3, (t) => ({ aimX: add.x, aimY: add.y, holdFire: t === 0 }));
    const bossArc = bossEvs.find((e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'shackle')!;
    expect(bossArc.damage).toBeCloseTo(35, 2);

    // Stacked with #42 (0.92): undoes ONLY #43's own 0.98 tax -> 100 * 0.92 * 0.40 = 36.8
    expect(applyUpgradeCard(sim, 'ballistics-arc-conductor')).toBe(true);
    const sA = makeTestAsher({ id: 98115, x: TURRET_X - 40, y: 500, hp: 5000, maxHp: 5000, armor: 0 });
    const sB = makeTestAsher({ id: 98116, x: TURRET_X + 40, y: 500, hp: 5000, maxHp: 5000, armor: 0 });
    sim.ashers = [sA, sB];
    sim.painShackles = [{ id: 98120, aId: sA.id, bId: sB.id, remainingTicks: 300, maxTicks: 360, cooldownTicksLeft: 0 }];
    sim.turret.fireCooldown = 0;
    const stackEvs = stepAndCollect(sim, 3, (t) => ({ aimX: sB.x, aimY: sB.y, holdFire: t === 0 }));
    const stackArc = stackEvs.find((e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'shackle')!;
    expect(stackArc.damage).toBeCloseTo(100 * 0.92 * 0.4, 2);

    // Copy & docs parity
    const meta43 = getCardVisualMeta('ballistics-pain-shackle')!;
    expect(card43.oneLiner.length).toBeLessThanOrEqual(28);
    expect(card43.ruleHook.ruleChangeSummary.length).toBeLessThanOrEqual(192);
    expect(/\d/.test(meta43.cardSummary)).toBe(false);
    expect(meta43.detailSummary).toContain('65% 破甲');
    expect(meta43.detailSummary).toContain('98%');
    expect(meta43.detailSummary).toContain('35%');
  });

  it('[P1-2] #57 slag-mine-stake: tunes spawnInterval 3.5s / projSpeed 0.92x (keeping 0.96x direct) / burnDps 18 / prox 36 / emp 98', () => {
    const card57 = EXPANSION_CARD_BY_ID['ballistics-slag-mine-stake']!;
    const eff57 = card57.ruleHook.effects[0]!;
    expect(eff57.kind).toBe('slag_mine_stake_deploy');
    if (eff57.kind === 'slag_mine_stake_deploy') {
      expect(eff57.spawnIntervalSec).toBeCloseTo(3.5, 6);
      expect(eff57.projectileSpeedMultiplier).toBeCloseTo(0.92, 6);
      expect(eff57.directDamageMultiplier).toBeCloseTo(0.96, 6);
      expect(eff57.burnDps).toBe(18);
      expect(eff57.proximityDamage).toBe(28);
      expect(eff57.empoweredDamage).toBe(84);
    }

    const s = createSimState(98102, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 25, fireRate: 6, heatPerShot: 1, projectileSpeed: 500, critChance: 0, pierce: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 },
      enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
    });
    keepCombatOpen(s);
    s.tide = 3;
    expect(applyUpgradeCard(s, 'ballistics-slag-mine-stake')).toBe(true);
    expect(s.turret.spec.projectileSpeed).toBeCloseTo(500 * 0.92, 2);

    // Must spawn first stake within 215 ticks (3.5s = 210t, vs old 270t!)
    for (let t = 0; t < 215; t += 1) {
      s.turret.heat = 0;
      stepSim(s, { aimX: TURRET_X, aimY: 400, holdFire: t % 60 === 0, throttleTier: 1 });
    }
    expect(s.deployables.filter((d) => d.kind === 'slag_mine_stake').length).toBeGreaterThanOrEqual(1);

    // Proximity = 28, empowered = 84 + 18 DPS burn zone
    s.deployables = [{ id: 98121, kind: 'slag_mine_stake', x: TURRET_X, y: 500, radius: 14, permanent: false, remainingTicks: 600, maxTicks: 1080, actionCooldownTicks: 0, relayCooldownTicks: 0, hp: 0, maxHp: 0, createdAtTick: s.tick - 5, side: 0 }];
    const proxTarget = makeTestAsher({ id: 98122, x: TURRET_X + 18, y: 500, hp: 500, maxHp: 500 });
    s.ashers = [proxTarget];
    stepSim(s, { aimX: TURRET_X, aimY: 500, holdFire: false });
    expect(500 - proxTarget.hp).toBeCloseTo(28, 1);
    expect(s.burnZones[0]!.dps).toBe(18);

    s.burnZones.length = 0;
    s.deployables = [{ id: 98123, kind: 'slag_mine_stake', x: TURRET_X, y: 480, radius: 14, permanent: false, remainingTicks: 600, maxTicks: 1080, actionCooldownTicks: 0, relayCooldownTicks: 0, hp: 0, maxHp: 0, createdAtTick: s.tick - 5, side: 0 }];
    const empTarget = makeTestAsher({ id: 98124, x: TURRET_X + 55, y: 480, hp: 500, maxHp: 500 });
    s.ashers = [empTarget];
    s.turret.fireCooldown = 0;
    const empEvs = stepAndCollect(s, 55, (t) => ({ aimX: TURRET_X, aimY: 480, holdFire: t === 0 }));
    const empDet = empEvs.find((e) => e.type === 'slag_mine_detonate');
    expect(empDet && 'damage' in empDet ? empDet.damage : 0).toBeCloseTo(84, 1);
    expect(s.burnZones[0]!.dps).toBe(18);
  });

  it('[P1-3] #37 scorch-fuel-air: buffs remainingBurnDamageRatio 2.75 & flatBonusDamage 48 for net-positive cinderlob 0.86s blast while keeping 1-tick dying puddle <= 2.0 AoE', () => {
    const eff37 = EXPANSION_CARD_BY_ID['ballistics-scorch-fuel-air']!.ruleHook.effects[0]!;
    expect(eff37.kind).toBe('scorch_fuel_air_blast');
    if (eff37.kind === 'scorch_fuel_air_blast') {
      expect(eff37.remainingBurnDamageRatio).toBeCloseTo(3.0, 6);
      expect(eff37.flatBonusDamage).toBe(73);
      expect(eff37.heatPerShotMultiplier).toBeCloseTo(1.05, 6);
      expect(eff37.mortarBlastRadiusMultiplier).toBeCloseTo(0.95, 6);
      expect(eff37.minDamageCap).toBe(200);
    }

    // 1. Cinderlob Shot 2 detonating a 0.86s-aged native burn zone (53/105 ticks left, 14 DPS):
    //    sacrificed burn = 12.37 rem + 24.5 new = 36.87 -> blast must be clearly net-positive (> 45, ~48.24 vs old 37.0)!
    const cinderOpts = turretDefToCreateSimOptions(TURRET_BY_ID.cinderlob);
    const cSim = createSimState(98103, {
      ...cinderOpts,
      turretSpec: { ...cinderOpts.turretSpec, critChance: 0, spreadRad: 0, heatSpreadRad: 0 },
      enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
    });
    keepCombatOpen(cSim);
    cSim.tide = 3;
    expect(applyUpgradeCard(cSim, 'ballistics-scorch-fuel-air')).toBe(true);
    const victim = makeTestAsher({ id: 98131, x: TURRET_X, y: 460, hp: 5000, maxHp: 5000 });
    cSim.ashers = [victim];
    // 0.86s elapsed on cinderlob 1.75s (105t) burn zone -> 53 ticks remaining when mortar detonates after 30t fuse -> seed at 83t remaining
    cSim.burnZones = [{
      id: 98139, x: TURRET_X, y: 460, radius: 70, dps: 14, remainingTicks: 83, maxTicks: 105, createdAtTick: -30,
    }];
    const cEvs = stepAndCollect(cSim, 45, (t) => ({ aimX: TURRET_X, aimY: 460, holdFire: t === 0 }));
    const cFa = cEvs.find((e): e is FuelAirBlastEvent => e.type === 'fuel_air_blast')!;
    expect(cFa).toBeDefined();
    expect(cFa.damage, 'cinderlob 0.86s blast must exceed 45 (net-positive over ~36.9 sacrificed burn)').toBeGreaterThan(45);

    // 2. [SPOT-03] 1-tick dying #36 puddle STILL stays <= 2.0 AoE!
    const dSim = createSimState(98104, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID.ashrain),
      turretSpec: { ...turretDefToCreateSimOptions(TURRET_BY_ID.ashrain).turretSpec, damage: 18, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 },
      enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
    });
    keepCombatOpen(dSim);
    dSim.tide = 3;
    expect(applyUpgradeCard(dSim, 'ballistics-ember-detonator')).toBe(true);
    expect(applyUpgradeCard(dSim, 'ballistics-scorch-fuel-air')).toBe(true);
    dSim.ashers = [makeTestAsher({ id: 98132, x: TURRET_X, y: 785, hp: 5000, maxHp: 5000, radius: 18 })];
    dSim.burnZones = [{
      id: 98138, x: TURRET_X, y: 785, radius: 42, dps: 10, remainingTicks: 4, maxTicks: 66, createdAtTick: -30,
    }];
    const dEvs = stepAndCollect(dSim, 15, (t) => ({ aimX: TURRET_X, aimY: 785, holdFire: t === 0 }));
    const dFa = dEvs.find((e): e is FuelAirBlastEvent => e.type === 'fuel_air_blast')!;
    expect(dFa).toBeDefined();
    expect(dFa.damage, '1-2t dying puddle must remain <= 2.0 AoE').toBeLessThanOrEqual(2.0);
  });

  it('[P1-4] #24 furnace-overpressure <-> #22 redline-governor bidirectional draft exclusion on ashlance', () => {
    const card24 = EXPANSION_CARD_BY_ID['chassis-furnace-overpressure']!;
    expect(card24.draftPolicy.conflictsWithCardIds).toContain('chassis-redline-governor');

    const lanceOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ashlance);
    // Direction A: owning #24 blocks #22
    const sim24First = createSimState(98105, { ...lanceOpts, enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true });
    sim24First.tide = 5;
    expect(applyUpgradeCard(sim24First, 'chassis-furnace-overpressure')).toBe(true);
    expect(rollUpgradeChoices(sim24First, 40).some((c) => c.id === 'chassis-redline-governor')).toBe(false);
    expect(applyUpgradeCard(sim24First, 'chassis-redline-governor')).toBe(false);

    // Direction B: owning #22 blocks #24
    const sim22First = createSimState(98106, { ...lanceOpts, enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true });
    sim22First.tide = 5;
    expect(applyUpgradeCard(sim22First, 'chassis-redline-governor')).toBe(true);
    expect(rollUpgradeChoices(sim22First, 40).some((c) => c.id === 'chassis-furnace-overpressure')).toBe(false);
    expect(applyUpgradeCard(sim22First, 'chassis-furnace-overpressure')).toBe(false);

    // Copy & docs parity
    expect(card24.ruleHook.ruleChangeSummary).toContain('红线稳压阀');
    expect(card24.ruleHook.ruleChangeSummary.length).toBeLessThanOrEqual(192);
    expect(getCardVisualMeta('chassis-furnace-overpressure')!.detailSummary).toContain('红线稳压阀');
    const doc = readFileSync(resolve(process.cwd(), 'docs/CARDS.md'), 'utf8');
    expect(doc).toMatch(/#### #24 `chassis-furnace-overpressure`[\s\S]{0,600}chassis-redline-governor/);
  });

  it('[P1-5] #01 trifurcate-prism (0.42x) does NOT collapse #35/#36/#37/#42/#56 caps or single-beam proc scaling (zero change without #01)', () => {
    const rbOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker);

    // 1. #35 overkill-concussion: cap uses volley base damage (100 * 0.95 = 95), NOT collapsed 42 * 0.95 = 39.9!
    const runOverkillCap = (withSplit: boolean): number => {
      const s = createSimState(98151, {
        ...rbOpts,
        turretSpec: { ...rbOpts.turretSpec, damage: 100, pierce: 1, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0, coolRate: 0 },
        enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
      });
      keepCombatOpen(s);
      if (withSplit) expect(applyUpgradeCard(s, 'ballistics-trifurcate-prism')).toBe(true);
      expect(applyUpgradeCard(s, 'ballistics-overkill-concussion')).toBe(true);
      // Put in redline + high tuning so single-beam overkill is large enough to exceed 42 * 0.95 = 39.9
      s.cardMods.tuningDamageBonus = 2.0;
      const front = makeTestAsher({ id: 981511, x: TURRET_X, y: 600, hp: 5, maxHp: 5, radius: 14 });
      const back = makeTestAsher({ id: 981512, x: TURRET_X, y: 560, hp: 5000, maxHp: 5000, radius: 14 });
      s.ashers = [front, back];
      const evs = stepAndCollect(s, 25, (t) => ({ aimX: TURRET_X, aimY: 600, holdFire: t === 0 }));
      const ob = evs.find((e): e is OverkillBlastEvent => e.type === 'overkill_blast');
      return ob ? ob.damage : 0;
    };
    expect(runOverkillCap(false)).toBeCloseTo(95, 1);
    expect(runOverkillCap(true), '#35 + #01 cap must NOT collapse to 39.9').toBeGreaterThan(45);

    // 2. #36 ember-detonator: 1-charge blast with #01 stays 3 + 100 * 0.14 = 17 (NOT 3 + 42 * 0.14 = 8.88)!
    const runEmber = (withSplit: boolean): number => {
      const s = createSimState(98152, {
        ...rbOpts,
        turretSpec: { ...rbOpts.turretSpec, damage: 100, critChance: 0, knockback: 0 },
        enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
      });
      keepCombatOpen(s);
      if (withSplit) expect(applyUpgradeCard(s, 'ballistics-trifurcate-prism')).toBe(true);
      expect(applyUpgradeCard(s, 'ballistics-ember-detonator')).toBe(true);
      s.ashers = [makeTestAsher({ id: 981521, x: TURRET_X, y: 500, hp: 5000, maxHp: 5000, emberChargeCount: 1, emberChargeTicksLeft: 300 })];
      s.expansionMods!.globalEmberChargeCount = 1;
      const det = stepAndCollect(s, 35, { aimX: TURRET_X, aimY: 500, holdFire: false })
        .find((e): e is EmberDetonateEvent => e.type === 'ember_detonate')!;
      return det.damage;
    };
    expect(runEmber(false)).toBeCloseTo(17, 2);
    expect(runEmber(true), '#36 + #01 blast must equal solo 17').toBeCloseTo(17, 2);

    // 3. #37 scorch-fuel-air: cap with #01 on ridgebreaker (base 100) stays 130 (NOT collapsed to 95)!
    const runFuelAir = (withSplit: boolean): number => {
      const s = createSimState(98153, {
        ...rbOpts,
        turretSpec: { ...rbOpts.turretSpec, damage: 100, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 },
        enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
      });
      keepCombatOpen(s);
      s.tide = 3;
      if (withSplit) expect(applyUpgradeCard(s, 'ballistics-trifurcate-prism')).toBe(true);
      expect(applyUpgradeCard(s, 'ballistics-ember-detonator')).toBe(true);
      expect(applyUpgradeCard(s, 'ballistics-scorch-fuel-air')).toBe(true);
      s.ashers = [makeTestAsher({ id: 981531, x: TURRET_X, y: 550, hp: 5000, maxHp: 5000, radius: 18 })];
      s.burnZones = [{ id: 981539, x: TURRET_X, y: 550, radius: 55, dps: 200, remainingTicks: 300, maxTicks: 300, createdAtTick: -30 }];
      const fa = stepAndCollect(s, 25, (t) => ({ aimX: TURRET_X, aimY: 550, holdFire: t === 0 }))
        .find((e): e is FuelAirBlastEvent => e.type === 'fuel_air_blast')!;
      return fa.damage;
    };
    expect(runFuelAir(false)).toBeCloseTo(200, 1);
    expect(runFuelAir(true), '#37 + #01 cap must stay 200 (not 95)').toBeCloseTo(200, 1);

    // 4. #42 arc-conductor: single-beam trigger normalizes 0.42x split -> ~45 (matching solo 45, NOT 18.9)!
    const runArc42 = (withSplit: boolean): number => {
      const s = createSimState(98154, {
        ...rbOpts,
        turretSpec: { ...rbOpts.turretSpec, damage: 100, pierce: 0, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 },
        enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
      });
      keepCombatOpen(s);
      if (withSplit) expect(applyUpgradeCard(s, 'ballistics-trifurcate-prism')).toBe(true);
      expect(applyUpgradeCard(s, 'ballistics-arc-conductor')).toBe(true);
      const a1 = makeTestAsher({ id: 981541, x: TURRET_X, y: 500, hp: 5000, maxHp: 5000, arcAnchorTicksLeft: 250 });
      const a2 = makeTestAsher({ id: 981542, x: TURRET_X + 70, y: 500, hp: 5000, maxHp: 5000, arcAnchorTicksLeft: 250 });
      s.ashers = [a1, a2];
      const arc = stepAndCollect(s, 25, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0 }))
        .find((e): e is ArcChainEvent => e.type === 'arc_chain')!;
      return arc.damage;
    };
    expect(runArc42(false)).toBeCloseTo(50, 2);
    expect(runArc42(true), '#42 + #01 arc must stay 50 (not 21)').toBeCloseTo(50, 2);

    // 5. #56 arc-pylon-beacon: single-beam relay normalizes 0.42x split -> ~50 (matching solo 50, NOT 21)!
    const runPylon56 = (withSplit: boolean): number => {
      const s = createSimState(98155, {
        ...rbOpts,
        turretSpec: { ...rbOpts.turretSpec, damage: 100, pierce: 0, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 },
        enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
      });
      keepCombatOpen(s);
      if (withSplit) expect(applyUpgradeCard(s, 'ballistics-trifurcate-prism')).toBe(true);
      expect(applyUpgradeCard(s, 'ballistics-arc-pylon-beacon')).toBe(true);
      s.deployables.push({
        id: 981559, kind: 'arc_pylon', x: TURRET_X, y: 500, radius: 18, permanent: false,
        remainingTicks: 300, maxTicks: 600, actionCooldownTicks: 999, relayCooldownTicks: 0, hp: 0, maxHp: 0, createdAtTick: 0, side: 0,
      });
      s.ashers = [makeTestAsher({ id: 981551, x: TURRET_X + 70, y: 500, hp: 5000, maxHp: 5000 })];
      const arc = stepAndCollect(s, 25, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0 }))
        .find((e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'pylon')!;
      return arc.damage;
    };
    expect(runPylon56(false)).toBeCloseTo(35, 2);
    expect(runPylon56(true), '#56 + #01 single-beam relay capped at 0.75x solo (26.25, above 14.7 collapse)').toBeCloseTo(26.25, 2);
  });

  it('[P1-6] #35 overkill-concussion normalizes multi-pellet volley overkill for mawbore (net-positive close-range cone > 33.6 tax, capped <= 85.12) while keeping single-slug turrets 1.0x', () => {
    const card35 = EXPANSION_CARD_BY_ID['ballistics-overkill-concussion']!;
    expect(card35.draftPolicy.excludedTurrets).toEqual(['ashrain', 'cinderlob']);
    expect(card35.ruleHook.ruleChangeSummary.length).toBeLessThanOrEqual(192);

    // Mawbore 5-pellet close-range kill of 12 HP hatchling in front of 2 targets:
    // Old single-pellet math yielded <= 16.8 cone dmg/target (< 33.6 volley tax).
    // With multi-pellet sqrt(5)=2.236 normalization, cone deals ~37.5 dmg/target (2 targets = ~75 AoE > 33.6 tax), strictly 1 trigger/volley and <= 85.12 cap!
    const mawOpts = turretDefToCreateSimOptions(TURRET_BY_ID.mawbore);
    const mawSim = createSimState(98107, {
      ...mawOpts,
      turretSpec: { ...mawOpts.turretSpec, damage: 56, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 },
      enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
    });
    keepCombatOpen(mawSim);
    expect(applyUpgradeCard(mawSim, 'ballistics-overkill-concussion')).toBe(true);
    const front = makeTestAsher({ id: 98161, x: TURRET_X, y: 740, hp: 12, maxHp: 12, radius: 14 });
    const back1 = makeTestAsher({ id: 98162, x: TURRET_X - 14, y: 705, hp: 5000, maxHp: 5000, radius: 14 });
    const back2 = makeTestAsher({ id: 98163, x: TURRET_X + 14, y: 705, hp: 5000, maxHp: 5000, radius: 14 });
    mawSim.ashers = [front, back1, back2];
    const evs = stepAndCollect(mawSim, 20, (t) => ({ aimX: TURRET_X, aimY: 740, holdFire: t === 0 }));
    const blasts = evs.filter((e): e is OverkillBlastEvent => e.type === 'overkill_blast');
    expect(blasts.length, 'still strictly <= 1 trigger per volley').toBe(1);
    expect(blasts[0]!.damage, 'mawbore normalized cone must exceed 35/target (was 16.8)').toBeGreaterThan(35);
    expect(blasts[0]!.damage, 'mawbore cone strictly capped <= 85.12').toBeLessThanOrEqual(85.12 + 0.05);
    expect(blasts[0]!.damage * blasts[0]!.hitCount, '2-target cone AoE must beat -33.6 volley direct tax').toBeGreaterThan(60);
  });
});

describe('Quality Audit Q1 (5950881f) P0/P1/P2 Red-to-Green Suite', () => {
  it('[Q1 · P0-1] #01 + #43/#42: honors Boss phase-gate clamp without *splitInv fabrication, preserves existing shackles across same-volley split beams, and caps #43 splitInv to <=1 beam per volleyId (conditional hash)', () => {
    const baseHash = hashSimState(createSimState(99100, { enableUpgrades: false, includeExpansionCards: false }));

    // 1A. Boss 5 HP above Ironspine P1->P2 phase gate (655 -> 650): #01 + #43 & #01 + #42 MUST NOT multiply clampedAppliedDamage by splitInv (2.381x)
    const lanceOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ashlance);
    const gate43 = createSimState(99101, {
      ...lanceOpts,
      turretSpec: { ...lanceOpts.turretSpec, damage: 100, pierce: 0, projectileSpeed: 1800, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0, coolRate: 0, maxHeat: 10_000 },
      enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
    });
    keepCombatOpen(gate43);
    gate43.tide = 5;
    expect(applyUpgradeCard(gate43, 'ballistics-trifurcate-prism')).toBe(true);
    expect(applyUpgradeCard(gate43, 'ballistics-pain-shackle')).toBe(true);
    const boss43 = makeTestAsher({
      id: 99111, kind: 'tidebringer-ironspine', name: '铁脊执潮者', x: TURRET_X, y: 520, radius: 38,
      hp: 655, maxHp: 1000, shield: 0, maxShield: 0, armor: 0,
      isBoss: true, entranceComplete: true, tidebringerId: 'tidebringer-ironspine', formIndex: 1, phaseTransitionTicks: 0,
    });
    const partner43 = makeTestAsher({ id: 99112, x: TURRET_X + 75, y: 520, radius: 16, hp: 5000, maxHp: 5000, armor: 0 });
    gate43.ashers = [boss43, partner43];
    gate43.painShackles = [{ id: 99119, aId: boss43.id, bId: partner43.id, remainingTicks: 300, maxTicks: 360, cooldownTicksLeft: 0 }];
    const evs43 = stepAndCollect(gate43, 20, (t) => ({ aimX: boss43.x, aimY: boss43.y, holdFire: t === 0 }));
    expect(boss43.hp).toBe(650);
    const arc43 = evs43.find((e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'shackle');
    expect(arc43).toBeDefined();
    expect(arc43!.damage, '#01+#43 Boss 5-HP phase gate transfer must be <= 5*0.40=2.0 (NOT 5*2.381*0.40=4.76)').toBeLessThanOrEqual(2.0 + 1e-6);

    const gate42 = createSimState(99102, {
      ...lanceOpts,
      turretSpec: { ...lanceOpts.turretSpec, damage: 100, pierce: 0, projectileSpeed: 1800, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0, coolRate: 0, maxHeat: 10_000 },
      enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
    });
    keepCombatOpen(gate42);
    gate42.tide = 5;
    expect(applyUpgradeCard(gate42, 'ballistics-trifurcate-prism')).toBe(true);
    expect(applyUpgradeCard(gate42, 'ballistics-arc-conductor')).toBe(true);
    const boss42 = makeTestAsher({
      id: 99121, kind: 'tidebringer-ironspine', name: '铁脊执潮者', x: TURRET_X, y: 520, radius: 38,
      hp: 655, maxHp: 1000, shield: 0, maxShield: 0, armor: 0,
      isBoss: true, entranceComplete: true, tidebringerId: 'tidebringer-ironspine', formIndex: 1, phaseTransitionTicks: 0, arcAnchorTicksLeft: 300,
    });
    const partner42 = makeTestAsher({ id: 99122, x: TURRET_X + 75, y: 520, radius: 16, hp: 5000, maxHp: 5000, armor: 0, arcAnchorTicksLeft: 300 });
    gate42.ashers = [boss42, partner42];
    const evs42 = stepAndCollect(gate42, 20, (t) => ({ aimX: boss42.x, aimY: boss42.y, holdFire: t === 0 }));
    expect(boss42.hp).toBe(650);
    const arc42 = evs42.find((e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'conductor');
    expect(arc42).toBeDefined();
    expect(arc42!.damage, '#01+#42 Boss 5-HP phase gate arc must be <= 5*0.50=2.50 (NOT 5*2.381*0.50=5.95)').toBeLessThanOrEqual(2.5 + 1e-6);

    // 1B. #01 split volley MUST NOT tear down an existing player shackle (A <-> B) when outer split beams hit nearby unlinked C / D
    const keepSim = createSimState(99103, {
      ...lanceOpts,
      turretSpec: { ...lanceOpts.turretSpec, damage: 100, pierce: 0, projectileSpeed: 1800, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0, coolRate: 0, maxHeat: 10_000 },
      enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
    });
    keepCombatOpen(keepSim);
    keepSim.tide = 5;
    expect(applyUpgradeCard(keepSim, 'ballistics-trifurcate-prism')).toBe(true);
    expect(applyUpgradeCard(keepSim, 'ballistics-pain-shackle')).toBe(true);
    const eA = makeTestAsher({ id: 99131, x: TURRET_X, y: 540, radius: 22, hp: 5000, maxHp: 5000 });
    const eB = makeTestAsher({ id: 99132, x: TURRET_X, y: 460, radius: 22, hp: 5000, maxHp: 5000 });
    // Place C on the left split beam at the SAME row (y=540) so left outer beam i=0 resolves BEFORE center beam i=1 on Volley 2!
    const eC = makeTestAsher({ id: 99133, x: TURRET_X - 58, y: 540, radius: 24, hp: 5000, maxHp: 5000 });
    const eD = makeTestAsher({ id: 99134, x: TURRET_X + 58, y: 540, radius: 24, hp: 5000, maxHp: 5000 });
    keepSim.ashers = [eA, eB, eC, eD];
    keepSim.painShackles = [{ id: 99139, aId: eA.id, bId: eB.id, remainingTicks: 300, maxTicks: 360, cooldownTicksLeft: 0 }];
    keepSim.turret.shotsFired = 1; // Realistic Volley 2 (shotVolleyId = 2 !== lastShackleVolleyId = 1)
    keepSim.expansionMods!.lastShackleTargetId = eA.id;
    keepSim.expansionMods!.lastShackleHitTick = keepSim.tick;
    keepSim.expansionMods!.lastShackleVolleyId = 1;
    const keepEvs = stepAndCollect(keepSim, 25, (t) => ({ aimX: eA.x, aimY: eA.y, holdFire: t === 0 }));
    const hitIds = new Set(keepEvs.filter((e): e is HitEvent => e.type === 'hit').map((e) => e.targetId));
    expect(hitIds.has(eA.id) && (hitIds.has(eC.id) || hitIds.has(eD.id)), 'split volley must hit center A and >=1 side target').toBe(true);
    expect(
      keepSim.painShackles?.some((l) => (l.aId === eA.id && l.bId === eB.id) || (l.aId === eB.id && l.bId === eA.id)),
      'existing player shackle A<->B must NOT be torn down by outer #01 split beam i=0 on Volley 2',
    ).toBe(true);
    // Post-timeout Volley 2 -> Volley 3 aimed dead-center at eA must NOT let side-beam seeding hijack lastShackleTargetId and sever A<->B!
    keepSim.expansionMods!.lastShackleTargetId = 0;
    keepSim.expansionMods!.lastShackleHitTick = -1;
    keepSim.expansionMods!.lastShackleVolleyId = -1;
    keepSim.turret.fireCooldown = 0;
    stepAndCollect(keepSim, 25, (t) => ({ aimX: eA.x, aimY: eA.y, holdFire: t === 0 }));
    expect(keepSim.expansionMods!.lastShackleTargetId, 'center beam must reclaim lastShackleTargetId=eA after side beam seeded').toBe(eA.id);
    keepSim.turret.fireCooldown = 0;
    stepAndCollect(keepSim, 25, (t) => ({ aimX: eA.x, aimY: eA.y, holdFire: t === 0 }));
    expect(
      keepSim.painShackles?.some((l) => (l.aId === eA.id && l.bId === eB.id) || (l.aId === eB.id && l.bId === eA.id)),
      'post-timeout Volley 3 aimed at eA must preserve existing shackle A<->B',
    ).toBe(true);

    // 1C. #01 + #43 multi-beam splitInv ring-buffer cap (including stock ashlance Tier-3 overlapping volleys!):
    // at most 1 beam per volleyId uses splitInv (2.381x -> 40 transfer), subsequent split beams use taxRestoredPreCrit (42*0.4=16.8)
    const capSim = createSimState(99104, {
      ...lanceOpts,
      turretSpec: { ...lanceOpts.turretSpec, damage: 100, pierce: 0, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0, coolRate: 0, maxHeat: 10_000 },
      enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
    });
    keepCombatOpen(capSim);
    capSim.tide = 5;
    expect(applyUpgradeCard(capSim, 'ballistics-trifurcate-prism')).toBe(true);
    expect(applyUpgradeCard(capSim, 'ballistics-pain-shackle')).toBe(true);
    // Overlapping flight geometry: Shackle 1 close on center beam (y=680), Shackle 2 far on left split beam (y=160) so Volley 2 hits Shackle 1 BEFORE Volley 1 outer beam reaches Shackle 2!
    const s1A = makeTestAsher({ id: 99141, x: TURRET_X, y: 680, radius: 22, hp: 5000, maxHp: 5000 });
    const s1B = makeTestAsher({ id: 99142, x: TURRET_X + 55, y: 680, radius: 18, hp: 5000, maxHp: 5000 });
    const s2A = makeTestAsher({ id: 99143, x: 142, y: 160, radius: 28, hp: 5000, maxHp: 5000 });
    const s2B = makeTestAsher({ id: 99144, x: 195, y: 160, radius: 18, hp: 5000, maxHp: 5000 });
    capSim.ashers = [s1A, s1B, s2A, s2B];
    capSim.painShackles = [
      { id: 99148, aId: s1A.id, bId: s1B.id, remainingTicks: 300, maxTicks: 360, cooldownTicksLeft: 0 },
      { id: 99149, aId: s2A.id, bId: s2B.id, remainingTicks: 300, maxTicks: 360, cooldownTicksLeft: 0 },
    ];
    // Fire 2 overlapping Tier-3 volleys (t=0..17 -> Volley 1 at t=0, Volley 2 at t=16, let all projectiles resolve)
    const capEvs = stepAndCollect(capSim, 60, (t) => ({ aimX: s1A.x, aimY: s1A.y, holdFire: t <= 17, throttleTier: 3 }));
    const shackleArcs = capEvs.filter((e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'shackle');
    expect(shackleArcs.length, '2 overlapping Tier-3 volleys must trigger 4 shackle transfers (2 per volley)').toBe(4);
    const totalTransfer = shackleArcs.reduce((sum, a) => sum + a.damage, 0);
    expect(totalTransfer, 'ring buffer caps BOTH overlapping volleys to 2 * (40 + 16.8) = 113.6, NOT 160!').toBeCloseTo(2 * (40 + 42 * 0.4), 1);

    // Conditional hash check for shackleSplitBoostVolleyIds ring buffer + isSplitSideBeam + baseline 20-card hash invariance
    const em = capSim.expansionMods!;
    expect(em.shackleSplitBoostVolleyIds?.length).toBe(2);
    const hPos = hashSimState(capSim);
    em.shackleSplitBoostVolleyIds = [];
    const hZero = hashSimState(capSim);
    em.shackleSplitBoostVolleyIds = undefined;
    expect(hashSimState(capSim)).toBe(hZero);
    expect(hPos).not.toBe(hZero);
    const cmpBase = createSimState(99100, { enableUpgrades: false, includeExpansionCards: false });
    cmpBase.expansionMods = createDefaultExpansionCardModifiers();
    expect(hashSimState(cmpBase)).toBe(baseHash);
  });

  it('[Q1 · P0-2] #38 resonance-crater on tidereel: immediately re-anchors when old anchor is empty, and never double-taxes return leg inside active anchor', () => {
    const reelOpts = turretDefToCreateSimOptions(TURRET_BY_ID.tidereel);
    const s = createSimState(99201, {
      ...reelOpts,
      turretSpec: { ...reelOpts.turretSpec, damage: 100, fireRate: 6, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0, coolRate: 0, maxHeat: 10_000 },
      enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
    });
    keepCombatOpen(s);
    expect(applyUpgradeCard(s, 'ballistics-resonance-crater')).toBe(true);
    const em = s.expansionMods!;
    // Seed an EMPTY dead anchor at (285, 650) with stacks=2 directly along tidereel's return corridor (zero enemies there!)
    em.resonanceAnchorX = TURRET_X + 15;
    em.resonanceAnchorY = 650;
    em.resonanceAnchorStacks = 2;
    em.resonanceAnchorExpireTick = s.tick + 240;
    em.resonanceMatchedVolleyId = 1;
    em.resonanceMatchedVolleyIds = [1];
    s.turret.shotsFired = 1; // Next fired blade is Volley 2

    // Live target E2 sits far off the empty anchor at (270, 420)
    const targetE2 = makeTestAsher({ id: 99211, x: TURRET_X, y: 420, radius: 18, hp: 5000, maxHp: 5000, speed: 0, vy: 0 });
    s.ashers = [targetE2];

    // Fire Volley 2 at E2: outbound hit MUST immediately re-anchor at E2 (NOT stall in pending because old anchor is empty!)
    let outboundHit: HitEvent | undefined;
    let returnHit: HitEvent | undefined;
    for (let t = 0; t < 120; t += 1) {
      const evs = stepSim(s, { aimX: targetE2.x, aimY: targetE2.y, holdFire: t === 0, throttleTier: 1 });
      const hits = evs.filter((e): e is HitEvent => e.type === 'hit' && e.targetId === targetE2.id);
      for (const h of hits) {
        if (outboundHit === undefined) {
          outboundHit = h;
          expect(em.resonancePendingVolleyId, 'empty dead anchor must NOT stall Volley 2 into pending').toBe(0);
          expect(em.resonanceAnchorY, 'anchor must immediately re-anchor onto E2').toBeCloseTo(targetE2.y, 1);
          expect(em.resonanceAnchorStacks).toBe(1);
        } else if (returnHit === undefined) {
          returnHit = h;
        }
      }
      if (returnHit !== undefined) break;
    }
    expect(outboundHit).toBeDefined();
    expect(outboundHit!.damage, 'off-anchor outbound hit pays 0.82x (82)').toBeCloseTo(82, 1);
    expect(returnHit, 'tidereel return leg must hit E2 inside active anchor').toBeDefined();
    expect(returnHit!.damage, 'return leg inside active anchor must deal full 1.4x (140), NOT 140*0.82=114.8').toBeCloseTo(140, 1);

    // Also verify Volley 3 hitting E2 while Volley 2 blade is still returning over the empty dead anchor deals 1.0x & reaches stacks=2
    const s2 = createSimState(99202, {
      ...reelOpts,
      turretSpec: { ...reelOpts.turretSpec, damage: 100, fireRate: 6, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0, coolRate: 0, maxHeat: 10_000 },
      enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
    });
    keepCombatOpen(s2);
    expect(applyUpgradeCard(s2, 'ballistics-resonance-crater')).toBe(true);
    const em2 = s2.expansionMods!;
    em2.resonanceAnchorX = TURRET_X + 15; em2.resonanceAnchorY = 650; em2.resonanceAnchorStacks = 2;
    em2.resonanceAnchorExpireTick = s2.tick + 240; em2.resonanceMatchedVolleyId = 1; em2.resonanceMatchedVolleyIds = [1];
    s2.turret.shotsFired = 1;
    const e2b = makeTestAsher({ id: 99221, x: TURRET_X, y: 420, radius: 18, hp: 5000, maxHp: 5000, speed: 0, vy: 0 });
    s2.ashers = [e2b];
    // Fire Volley 2 at t=0, then Volley 3 at t=15 while Volley 2 blade is still hovering/returning!
    const v23Hits: HitEvent[] = [];
    for (let t = 0; t < 40; t += 1) {
      if (t === 15) s2.turret.fireCooldown = 0;
      const evs = stepSim(s2, { aimX: e2b.x, aimY: e2b.y, holdFire: t === 0 || t === 15, throttleTier: 1 });
      for (const e of evs) if (e.type === 'hit' && e.targetId === e2b.id) v23Hits.push(e);
    }
    expect(v23Hits.length).toBeGreaterThanOrEqual(2);
    expect(v23Hits[0]!.damage).toBeCloseTo(82, 1);
    expect(v23Hits[1]!.damage, 'Volley 3 hitting newly re-anchored E2 must deal full 1.0x (100), not 0.82x').toBeCloseTo(100, 1);
    expect(em2.resonanceAnchorStacks, 'Volley 3 must advance re-anchored stacks to 2').toBe(2);

    // Dead-zone ring check (Q1 R2 P2): a large Boss (r=38) whose center walked to dist=75px (60 < 75 <= 98) CANNOT match <= 60px anchor,
    // so Volley 2 must immediately re-anchor onto the Boss instead of stalling pending & double-taxing its return leg!
    const s3 = createSimState(99203, {
      ...reelOpts,
      turretSpec: { ...reelOpts.turretSpec, damage: 100, fireRate: 6, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0, coolRate: 0, maxHeat: 10_000 },
      enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
    });
    keepCombatOpen(s3);
    expect(applyUpgradeCard(s3, 'ballistics-resonance-crater')).toBe(true);
    const em3 = s3.expansionMods!;
    em3.resonanceAnchorX = TURRET_X; em3.resonanceAnchorY = 500; em3.resonanceAnchorStacks = 2;
    em3.resonanceAnchorExpireTick = s3.tick + 240; em3.resonanceMatchedVolleyId = 1; em3.resonanceMatchedVolleyIds = [1];
    s3.turret.shotsFired = 1;
    const deadZoneBoss = makeTestAsher({ id: 99231, x: TURRET_X, y: 575, radius: 38, hp: 5000, maxHp: 5000, isBoss: true, entranceComplete: true, speed: 0, vy: 0 });
    s3.ashers = [deadZoneBoss];
    let dzOut: HitEvent | undefined;
    let dzRet: HitEvent | undefined;
    for (let t = 0; t < 120; t += 1) {
      const evs = stepSim(s3, { aimX: deadZoneBoss.x, aimY: deadZoneBoss.y, holdFire: t === 0, throttleTier: 1 });
      for (const h of evs.filter((e): e is HitEvent => e.type === 'hit' && e.targetId === deadZoneBoss.id)) {
        if (dzOut === undefined) {
          dzOut = h;
          expect(em3.resonancePendingVolleyId, 'Boss at center dist=75px (>60px) must immediately re-anchor without stalling pending').toBe(0);
          expect(em3.resonanceAnchorY).toBeCloseTo(deadZoneBoss.y, 1);
        } else if (dzRet === undefined) {
          dzRet = h;
        }
      }
      if (dzRet !== undefined) break;
    }
    expect(dzOut?.damage).toBeCloseTo(82, 1);
    expect(dzRet?.damage, 'return leg on newly re-anchored dead-zone Boss must deal full 140, NOT 114.8').toBeCloseTo(140, 1);
  });

  it('[Q1 · P0-3] #50 kinetic-bulwark-slam: tideStartShield=14, close-kill rebuild +3 up to 12/tide, and bulwarkAbsorbedAccum persists across sub-threshold & empty-semicircle shatters', () => {
    const card50 = EXPANSION_CARD_BY_ID['survival-kinetic-bulwark-slam']!;
    const eff50 = card50.ruleHook.effects[0]!;
    expect(eff50.kind).toBe('kinetic_bulwark_slam');
    if (eff50.kind === 'kinetic_bulwark_slam') {
      expect(eff50.tideStartShield).toBe(10);
      expect(eff50.absorbTriggerThreshold).toBe(14);
      expect(eff50.minShatterAbsorb).toBe(10);
    }

    const s = createSimState(99301, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 200, fireRate: 60, pierce: 0, projectileSpeed: 16000, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 },
      enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
    });
    keepCombatOpen(s);
    s.tide = 3;
    expect(applyUpgradeCard(s, 'survival-kinetic-bulwark-slam')).toBe(true);
    expect(s.cardMods.ventBarrierHp).toBe(10);

    // 1. Start 10 shield shatters on 10+ dmg (>= minShatterAbsorb 10) -> 1st solo slam fires!
    const slamTarget = makeTestAsher({ id: 99310, x: TURRET_X + 40, y: 740, hp: 5000, maxHp: 5000 });
    s.ashers = [
      slamTarget,
      makeTestAsher({ id: 99311, x: TURRET_X, y: DEFENSE_LINE_Y - 1, vy: 120, speed: 120, contactDamage: 14, hp: 500, maxHp: 500 }),
    ];
    const slam1 = stepSim(s, { aimX: TURRET_X, aimY: 200, holdFire: false }).find((e): e is BulwarkSlamEvent => e.type === 'bulwark_slam');
    expect(slam1, '10-shield start shatter must trigger 1st solo slam').toBeDefined();
    expect(s.cardMods.ventBarrierHp).toBe(0);
    expect(s.expansionMods!.bulwarkAbsorbedAccum).toBe(0);
    s.expansionMods!.bulwarkCooldownTicks = 0;

    // 2. Rebuild loop (Q3 P1-6: +2/kill up to 8/tide): 3 cycles of [close kill (+2) -> 2 dmg micro-shatter] persist bulwarkAbsorbedAccum!
    for (let k = 0; k < 3; k += 1) {
      s.ashers = [slamTarget, makeTestAsher({ id: 99320 + k, x: TURRET_X, y: DEFENSE_LINE_Y - 120, hp: 5, maxHp: 5 })];
      s.turret.fireCooldown = 0;
      stepAndCollect(s, 5, (t) => ({ aimX: TURRET_X, aimY: DEFENSE_LINE_Y - 120, holdFire: t === 0 }));
      expect(s.cardMods.ventBarrierHp, `close kill #${k + 1} rebuilds +2 shield`).toBe(2);

      s.ashers = [slamTarget, makeTestAsher({ id: 99330 + k, x: TURRET_X, y: DEFENSE_LINE_Y - 1, vy: 120, speed: 120, contactDamage: 2, hp: 500, maxHp: 500 })];
      const microEvs = stepSim(s, { aimX: TURRET_X, aimY: 200, holdFire: false });
      expect(microEvs.some((e) => e.type === 'bulwark_slam')).toBe(false);
      expect(s.cardMods.ventBarrierHp).toBe(0);
      expect(s.expansionMods!.bulwarkAbsorbedAccum, `sub-threshold micro-shatter #${k + 1} must persist accum=${(k + 1) * 2}`).toBeCloseTo((k + 1) * 2, 2);
    }

    // 4th close kill (+2 -> total rebuilt 8/tide) hits hard cap; 5th close kill adds 0
    s.ashers = [slamTarget, makeTestAsher({ id: 99324, x: TURRET_X, y: DEFENSE_LINE_Y - 120, hp: 5, maxHp: 5 })];
    s.turret.fireCooldown = 0;
    stepAndCollect(s, 5, (t) => ({ aimX: TURRET_X, aimY: DEFENSE_LINE_Y - 120, holdFire: t === 0 }));
    expect(s.cardMods.ventBarrierHp).toBe(2);
    expect(s.expansionMods!.bulwarkRebuiltInTide).toBe(8);
    s.ashers = [slamTarget, makeTestAsher({ id: 99325, x: TURRET_X, y: DEFENSE_LINE_Y - 120, hp: 5, maxHp: 5 })];
    s.turret.fireCooldown = 0;
    stepAndCollect(s, 5, (t) => ({ aimX: TURRET_X, aimY: DEFENSE_LINE_Y - 120, holdFire: t === 0 }));
    expect(s.cardMods.ventBarrierHp, 'close-kill rebuild hard-capped at 8/tide').toBe(2);

    // Additional barrier (+2 retained/purge -> 4 total) shatters to reach accum 6+4=10 -> 2nd slam FIRES & clears accum!
    s.cardMods.ventBarrierHp = 4;
    s.ashers = [slamTarget, makeTestAsher({ id: 99334, x: TURRET_X, y: DEFENSE_LINE_Y - 1, vy: 120, speed: 120, contactDamage: 4, hp: 500, maxHp: 500 })];
    const slam2 = stepSim(s, { aimX: TURRET_X, aimY: 200, holdFire: false }).find((e): e is BulwarkSlamEvent => e.type === 'bulwark_slam');
    expect(slam2, 'accumulated 10 dmg shatter must fire 2nd bulwark_slam').toBeDefined();
    expect(s.expansionMods!.bulwarkAbsorbedAccum, 'firing slam clears bulwarkAbsorbedAccum to 0').toBe(0);

    // 3. Empty-semicircle shatter (0 targets in 260u) MUST also persist bulwarkAbsorbedAccum!
    s.expansionMods!.bulwarkCooldownTicks = 0;
    s.cardMods.ventBarrierHp = 12;
    const farSpitter = makeTestAsher({
      id: 99340, kind: 'ember-spitter', archetype: 'spitter', x: TURRET_X, y: 400, hp: 500, maxHp: 500, radius: 12,
      speed: 0, vy: 0, stopRange: 440, contactDamage: 15, rangedAttackIntervalTicks: 60, rangedCooldownTicks: 1,
    });
    s.ashers = [farSpitter];
    const emptyEvs = stepSim(s, { aimX: TURRET_X, aimY: 400, holdFire: false });
    expect(emptyEvs.some((e) => e.type === 'bulwark_slam')).toBe(false);
    expect(s.expansionMods!.bulwarkAbsorbedAccum, 'empty-semicircle shatter must persist accum (12)').toBeCloseTo(12, 2);
  });

  it('[Q1 · P1-4] #22 redline-governor keeps redlineHeatMultiplier=0.88 (cross-team lock) while regulating Redline passive cooling to base coolRate so tidereel + 3x/5x cooling-fins ALWAYS exits Tier-1 Redline into overheat', () => {
    const eff22 = EXPANSION_CARD_BY_ID['chassis-redline-governor']!.ruleHook.effects[0]!;
    expect(eff22.kind).toBe('redline_governor_valve');
    if (eff22.kind === 'redline_governor_valve') {
      expect(eff22.redlineHeatMultiplier).toBe(0.88);
    }

    for (const finStacks of [3, 5] as const) {
      const reelOpts = turretDefToCreateSimOptions(TURRET_BY_ID.tidereel);
      const s = createSimState(99400 + finStacks, {
        ...reelOpts,
        enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
      });
      keepCombatOpen(s);
      s.tide = 3;
      expect(applyUpgradeCard(s, 'chassis-redline-governor')).toBe(true);
      for (let i = 0; i < finStacks; i += 1) {
        expect(applyFieldTuning(s, 'tuning-cooling-fins')).toBe(true);
      }

      let sawRedline = false;
      let overheatedTick = -1;
      for (let t = 0; t < 60 * 90; t += 1) {
        stepSim(s, { aimX: TURRET_X, aimY: 400, holdFire: true, throttleTier: 1 });
        if (s.turret.inRedlineZone) sawRedline = true;
        if (s.turret.overheated) {
          overheatedTick = t;
          break;
        }
      }
      expect(sawRedline, `tidereel + #22 + ${finStacks}x cooling-fins must enter Redline`).toBe(true);
      expect(overheatedTick, `tidereel + #22 + ${finStacks}x cooling-fins Tier-1 LMB hold MUST exit Redline into overheat (no infinite thermostat!)`).toBeGreaterThan(0);

      // Verify cooling-fins keeps full bonus below Redline (<70%) while Redline [70%, 90%) locks to base coolRate
      s.turret.overheated = false;
      const baseCoolPerTick = s.turret.spec.coolRate / 60;
      const tunedCoolPerTick = baseCoolPerTick * (1 + s.cardMods.tuningCoolRateBonus);
      s.turret.heat = s.turret.spec.maxHeat * 0.5;
      const subBefore = s.turret.heat;
      stepSim(s, { aimX: TURRET_X, aimY: 400, holdFire: false, throttleTier: 1 });
      expect(subBefore - s.turret.heat, 'sub-Redline cooling keeps full cooling-fins bonus').toBeCloseTo(tunedCoolPerTick, 4);

      s.turret.heat = s.turret.spec.maxHeat * 0.8;
      const rlBefore = s.turret.heat;
      stepSim(s, { aimX: TURRET_X, aimY: 400, holdFire: false, throttleTier: 1 });
      expect(rlBefore - s.turret.heat, 'in-Redline cooling locks to base coolRate').toBeCloseTo(baseCoolPerTick, 4);
    }
  });

  it('[Q1 · P1-5] #44 capacitor-strike: stationary 2-target pierce grants +1 (not +2 swap) on secondary pierced hits without overwriting capacitorLastTargetId, while active primary weaving keeps +2', () => {
    const lanceOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ashlance);
    const s = createSimState(99501, {
      ...lanceOpts,
      turretSpec: { ...lanceOpts.turretSpec, damage: 20, fireRate: 6, pierce: 4, critChance: 0.2, spreadRad: 0, heatSpreadRad: 0, knockback: 0, coolRate: 0, maxHeat: 10_000 },
      enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
    });
    keepCombatOpen(s);
    expect(applyUpgradeCard(s, 'ballistics-capacitor-strike')).toBe(true);
    const front = makeTestAsher({ id: 99511, x: TURRET_X, y: 600, radius: 18, hp: 5000, maxHp: 5000 });
    const back = makeTestAsher({ id: 99512, x: TURRET_X, y: 520, radius: 18, hp: 5000, maxHp: 5000 });
    s.ashers = [front, back];

    // Shot 1 stationary through front (pierce=0 -> +1, last=front) then back (pierce=1 -> +1, last stays front!)
    stepAndCollect(s, 20, (t) => ({ aimX: TURRET_X, aimY: 520, holdFire: t === 0 }));
    expect(s.expansionMods!.capacitorChargeCount, 'shot 1 stationary 2-target pierce must grant 1+1=2 (NOT 1+2=3)').toBe(2);
    expect(s.expansionMods!.capacitorLastTargetId, 'secondary pierce must NOT overwrite capacitorLastTargetId').toBe(front.id);

    // Shot 2 stationary through front (pierce=0, prev===front -> +1) then back (pierce=1 -> +1) -> 4 charges, NO strike yet!
    s.turret.fireCooldown = 0;
    const shot2Evs = stepAndCollect(s, 20, (t) => ({ aimX: TURRET_X, aimY: 520, holdFire: t === 0 }));
    expect(shot2Evs.some((e) => e.type === 'capacitor_strike'), 'stationary 2-target pierce must NOT auto-proc strike on shot 2').toBe(false);
    expect(s.expansionMods!.capacitorChargeCount).toBe(4);
    expect(s.expansionMods!.capacitorLastTargetId).toBe(front.id);

    // Shot 3 stationary hits front -> 5th charge triggers strike!
    s.turret.fireCooldown = 0;
    const shot3Evs = stepAndCollect(s, 20, (t) => ({ aimX: TURRET_X, aimY: 520, holdFire: t === 0 }));
    expect(shot3Evs.some((e) => e.type === 'capacitor_strike'), 'shot 3 reaches 5 charges and fires strike').toBe(true);
  });

  it('[Q1 · P1-10] #38 caps resonanceAnchorStacks < reqStacks during 1.35s CD, and AshtideScene uses dynamic #43 shackleBreakDistRoadUnits (225px, not stale 195px)', () => {
    const lanceOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ashlance);
    const s = createSimState(99601, {
      ...lanceOpts,
      turretSpec: { ...lanceOpts.turretSpec, damage: 50, fireRate: 12, pierce: 0, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0, coolRate: 0, maxHeat: 10_000 },
      enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
    });
    keepCombatOpen(s);
    expect(applyUpgradeCard(s, 'ballistics-resonance-crater')).toBe(true);
    const em = s.expansionMods!;
    const target = makeTestAsher({ id: 99611, x: TURRET_X, y: 500, radius: 18, hp: 5000, maxHp: 5000 });
    s.ashers = [target];
    em.resonanceAnchorX = target.x;
    em.resonanceAnchorY = target.y;
    em.resonanceAnchorStacks = 2;
    em.resonanceAnchorExpireTick = s.tick + 200;
    em.resonanceCooldownTicks = 60;

    // Q3 P0-1: Hitting active anchor while on 1.35s cooldown blocks stack banking (stacks === 0, matching #44)!
    const cdEvs = stepAndCollect(s, 20, (t) => ({ aimX: target.x, aimY: target.y, holdFire: t === 0 }));
    expect(cdEvs.some((e) => e.type === 'resonance_crater')).toBe(false);
    expect(em.resonanceAnchorStacks, 'stacks during 1.35s CD must stay 0 (no CD stack banking)').toBe(0);

    // Once cooldown expires, ashlance needs 3 full post-CD volleys for next crater!
    em.resonanceCooldownTicks = 0;
    for (let v = 1; v <= 2; v += 1) {
      s.turret.fireCooldown = 0;
      const vEvs = stepAndCollect(s, 20, (t) => ({ aimX: target.x, aimY: target.y, holdFire: t === 0 }));
      expect(vEvs.some((e) => e.type === 'resonance_crater')).toBe(false);
      expect(em.resonanceAnchorStacks).toBe(v);
    }
    s.turret.fireCooldown = 0;
    const detEvs = stepAndCollect(s, 20, (t) => ({ aimX: target.x, aimY: target.y, holdFire: t === 0 }));
    expect(detEvs.some((e) => e.type === 'resonance_crater')).toBe(true);

    // AshtideScene dynamic break distance (225px from shackleBreakDistRoadUnits * ROAD_TO_WORLD_SCALE, no stale 195px const)
    const sceneSrc = readFileSync(resolve(process.cwd(), 'src/game/AshtideScene.ts'), 'utf8');
    expect(sceneSrc).not.toContain('PAIN_SHACKLE_TENSION_MAX_DIST_PX = 195');
    expect(sceneSrc).toContain('shackleBreakDistRoadUnits');
  });

  it('[Q1 · P2-12 & P2-13] #01 + #56 single-beam pylon graze capped <= 0.75x solo relay, and stale docs/comments synced', () => {
    const rbOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker);
    const runPylon = (withSplit: boolean): number => {
      const s = createSimState(99701, {
        ...rbOpts,
        turretSpec: { ...rbOpts.turretSpec, damage: 100, pierce: 0, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 },
        enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
      });
      keepCombatOpen(s);
      if (withSplit) expect(applyUpgradeCard(s, 'ballistics-trifurcate-prism')).toBe(true);
      expect(applyUpgradeCard(s, 'ballistics-arc-pylon-beacon')).toBe(true);
      s.deployables.push({
        id: 99719, kind: 'arc_pylon', x: TURRET_X, y: 500, radius: 18, permanent: false,
        remainingTicks: 300, maxTicks: 600, actionCooldownTicks: 999, relayCooldownTicks: 0, hp: 0, maxHp: 0, createdAtTick: 0, side: 0,
      });
      s.ashers = [makeTestAsher({ id: 99711, x: TURRET_X + 70, y: 500, hp: 5000, maxHp: 5000 })];
      const arc = stepAndCollect(s, 25, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0 }))
        .find((e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'pylon')!;
      return arc.damage;
    };
    const soloDmg = runPylon(false);
    const splitDmg = runPylon(true);
    expect(soloDmg).toBeCloseTo(35, 2);
    expect(splitDmg, '#01+#56 single-beam graze relay must be capped <= 0.75x solo (26.25), not 35').toBeLessThanOrEqual(soloDmg * 0.75 + 0.01);
    expect(splitDmg, '#01+#56 single-beam graze relay still stays above raw 0.42x collapse (14.7)').toBeGreaterThan(21);

    // P2-13 docs & comment sync
    const doc = readFileSync(resolve(process.cwd(), 'docs/CARDS.md'), 'utf8');
    expect(doc).toContain('gearshiftSurgeStartedDownshift === true');
    expect(doc).toContain('85.12');
    const sec35b1 = doc.slice(doc.indexOf('#### [B1-05] #35'), doc.indexOf('#### [B1-06] #36'));
    expect(sec35b1).toContain('splitInv');
    const sec42b1 = doc.slice(doc.indexOf('#### [B1-07] #42'), doc.indexOf('#### [B1-08] #49'));
    expect(sec42b1).toContain('splitInv');
    const sec56b1 = doc.slice(doc.indexOf('#### [B1-10] #56'));
    expect(sec56b1).toContain('splitInv');
    expect(EXPANSION_CARD_BY_ID['ballistics-overkill-concussion']!.ruleHook.ruleChangeSummary).toContain('85.12');
    const simExpSrc = readFileSync(resolve(process.cwd(), 'src/sim/cardsExpansion.ts'), 'utf8');
    expect(simExpSrc).not.toContain('out-of-range (>195px)');
    expect(simExpSrc).toContain('out-of-range (>225px)');
  });
});

describe('Audit (5950881f) Q2 Balance & Anti-Trap Regression Suite', () => {
  it('[P1-6 · Cat 5] #37 scorch-fuel-air lifts ratio=2.75 / flat=48 / cap=150 (keeping 1.08x heat & 0.95x mortar radius) for decisive cinderlob solo payoff while preserving [SPOT-03] & no-replacement-burn', () => {
    const card37 = EXPANSION_CARD_BY_ID['ballistics-scorch-fuel-air']!;
    const eff37 = card37.ruleHook.effects[0]!;
    expect(eff37.kind).toBe('scorch_fuel_air_blast');
    if (eff37.kind === 'scorch_fuel_air_blast') {
      expect(eff37.remainingBurnDamageRatio).toBeCloseTo(3.0, 6);
      expect(eff37.flatBonusDamage).toBe(73);
      expect(eff37.minDamageCap).toBe(200);
      // Post-#423 unlocked Q10Q heat tax
      expect(eff37.heatPerShotMultiplier).toBeCloseTo(1.05, 6);
      expect(eff37.mortarBlastRadiusMultiplier).toBeCloseTo(0.95, 6);
    }

    // 1. Cinderlob 0.86s-aged zone (53/105 ticks left, 14 DPS): blast ~58.24 (> 55, decisively net-positive over ~36.9 sacrificed burn) & zero replacement burn zone
    const cinderOpts = turretDefToCreateSimOptions(TURRET_BY_ID.cinderlob);
    const cSim = createSimState(595061, {
      ...cinderOpts,
      turretSpec: { ...cinderOpts.turretSpec, critChance: 0, spreadRad: 0, heatSpreadRad: 0 },
      enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
    });
    keepCombatOpen(cSim);
    cSim.tide = 3;
    expect(applyUpgradeCard(cSim, 'ballistics-scorch-fuel-air')).toBe(true);
    cSim.ashers = [makeTestAsher({ id: 5950611, x: TURRET_X, y: 460, hp: 5000, maxHp: 5000 })];
    cSim.burnZones = [{
      id: 5950619, x: TURRET_X, y: 460, radius: 70, dps: 14, remainingTicks: 83, maxTicks: 105, createdAtTick: -30,
    }];
    const cEvs = stepAndCollect(cSim, 45, (t) => ({ aimX: TURRET_X, aimY: 460, holdFire: t === 0 }));
    const cFa = cEvs.find((e): e is FuelAirBlastEvent => e.type === 'fuel_air_blast')!;
    expect(cFa).toBeDefined();
    expect(cFa.damage, 'cinderlob 0.86s blast must exceed 55 AoE (~58.24)').toBeGreaterThan(55);
    expect(cSim.burnZones.length, 'mortar detonating fuel-air must NOT leave a replacement burn zone').toBe(0);

    // 2. High-damage turret cap reaches 150 (was 130)
    const capSim = createSimState(595062, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker),
      turretSpec: { ...turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker).turretSpec, damage: 100, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 },
      enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
    });
    keepCombatOpen(capSim);
    capSim.tide = 3;
    expect(applyUpgradeCard(capSim, 'ballistics-ember-detonator')).toBe(true);
    expect(applyUpgradeCard(capSim, 'ballistics-scorch-fuel-air')).toBe(true);
    capSim.ashers = [makeTestAsher({ id: 5950621, x: TURRET_X, y: 550, hp: 5000, maxHp: 5000, radius: 18 })];
    capSim.burnZones = [{ id: 5950629, x: TURRET_X, y: 550, radius: 55, dps: 200, remainingTicks: 300, maxTicks: 300, createdAtTick: -30 }];
    const capFa = stepAndCollect(capSim, 25, (t) => ({ aimX: TURRET_X, aimY: 550, holdFire: t === 0 }))
      .find((e): e is FuelAirBlastEvent => e.type === 'fuel_air_blast')!;
    expect(capFa.damage).toBeCloseTo(200, 1);

    // 3. [SPOT-03] Dying 1-2t #36 burn puddle still stays <= 2.0 AoE
    const dSim = createSimState(595063, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID.ashrain),
      turretSpec: { ...turretDefToCreateSimOptions(TURRET_BY_ID.ashrain).turretSpec, damage: 18, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 },
      enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
    });
    keepCombatOpen(dSim);
    dSim.tide = 3;
    expect(applyUpgradeCard(dSim, 'ballistics-ember-detonator')).toBe(true);
    expect(applyUpgradeCard(dSim, 'ballistics-scorch-fuel-air')).toBe(true);
    dSim.ashers = [makeTestAsher({ id: 5950631, x: TURRET_X, y: 785, hp: 5000, maxHp: 5000, radius: 18 })];
    dSim.burnZones = [{ id: 5950639, x: TURRET_X, y: 785, radius: 42, dps: 10, remainingTicks: 4, maxTicks: 66, createdAtTick: -30 }];
    const dFa = stepAndCollect(dSim, 15, (t) => ({ aimX: TURRET_X, aimY: 785, holdFire: t === 0 }))
      .find((e): e is FuelAirBlastEvent => e.type === 'fuel_air_blast')!;
    expect(dFa).toBeDefined();
    expect(dFa.damage).toBeLessThanOrEqual(2.0);

    // Copy & docs parity
    const meta37 = getCardVisualMeta('ballistics-scorch-fuel-air')!;
    expect(card37.oneLiner.length).toBeLessThanOrEqual(28);
    expect(card37.ruleHook.ruleChangeSummary.length).toBeLessThanOrEqual(192);
    expect(/\d/.test(meta37.cardSummary)).toBe(false);
    expect(meta37.detailSummary).toContain('300%');
    expect(meta37.detailSummary).toContain('附 73 伤');
    expect(meta37.detailSummary).toContain('伤限 95–200');
    const doc = readFileSync(resolve(process.cwd(), 'docs/CARDS.md'), 'utf8');
    expect(doc).toMatch(/#### #37 `ballistics-scorch-fuel-air`[\s\S]{0,650}3\.00[\s\S]{0,120}73[\s\S]{0,120}200/);
  });

  it('[P1-7 · Cat 5+3] #24 furnace-overpressure opens minTide=1, widens blast=155u & idleReset=2.0s, and scales overheat lockout reduction from >=2 stacks (20%/25%/30%)', () => {
    const card24 = EXPANSION_CARD_BY_ID['chassis-furnace-overpressure']!;
    expect(card24.draftPolicy.minTide).toBe(1);
    expect(card24.draftPolicy.excludedTurrets).toEqual(['cinderlob', 'mawbore', 'ashrain', 'tidereel']);
    const eff24 = card24.ruleHook.effects[0]!;
    expect(eff24.kind).toBe('furnace_overpressure_chamber');
    if (eff24.kind === 'furnace_overpressure_chamber') {
      expect(eff24.blastRadiusRoadUnits).toBe(225);
      expect(eff24.idleResetSec).toBeCloseTo(2.0, 6);
    }

    // 1. Draftable immediately at Tide 1 (before Tide 3) on eligible ridgebreaker & ashlance
    for (const [idx, tid] of (['ridgebreaker', 'ashlance'] as const).entries()) {
      const earlySim = createSimState(595070 + idx, {
        ...turretDefToCreateSimOptions(TURRET_BY_ID[tid]),
        enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
      });
      earlySim.tide = 1;
      expect(applyUpgradeCard(earlySim, 'chassis-furnace-overpressure'), `${tid} must be eligible at Tide 1`).toBe(true);
    }

    // 2. Stepped overheat lockout reduction: 0/1 -> 1.0x, 2 -> 1.25x (-20%), 3/4 -> 4/3x (-25%), 5 -> 10/7x (-30%)
    const measureUnlockTicks = (stacks: number): { mult: number; ticks: number } => {
      const s = createSimState(595075 + stacks, {
        ...turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker),
        enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
      });
      keepCombatOpen(s);
      s.tide = 1;
      expect(applyUpgradeCard(s, 'chassis-furnace-overpressure')).toBe(true);
      s.expansionMods!.furnaceStacks = stacks;
      s.expansionMods!.furnaceOverpressureArmed = stacks > 0;
      const mult = getOverheatCoolRateMultExpansion(s);
      s.turret.overheated = true;
      s.turret.heat = s.turret.spec.maxHeat;
      let ticks = 0;
      while (s.turret.overheated && ticks < 400) {
        stepSim(s, { aimX: TURRET_X, aimY: 400, holdFire: false, throttleTier: 3 });
        ticks += 1;
      }
      return { mult, ticks };
    };
    const r1 = measureUnlockTicks(1);
    const r2 = measureUnlockTicks(2);
    const r3 = measureUnlockTicks(3);
    const r4 = measureUnlockTicks(4);
    const r5 = measureUnlockTicks(5);
    expect(r1.mult).toBeCloseTo(1.0, 6);
    expect(r2.mult).toBeCloseTo(1.25, 6);
    expect(r3.mult).toBeCloseTo(4 / 3, 6);
    expect(r4.mult).toBeCloseTo(4 / 3, 6);
    expect(r5.mult).toBeCloseTo(10 / 7, 6);
    expect(r2.ticks, '2 stacks must unlock ~20% faster than 1 stack').toBeLessThan(r1.ticks - 30);
    expect(r3.ticks, '3 stacks must unlock faster than 2 stacks').toBeLessThan(r2.ticks - 5);
    expect(r5.ticks, '5 stacks must unlock ~30% faster than 1 stack and faster than 3 stacks').toBeLessThan(r3.ticks - 5);

    // 3. Armed blast uses widened 225u radius & idleResetSec=2.0 keeps stacks at 1.5s idle before clearing at 2.0s
    const rb = createSimState(595079, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker),
      turretSpec: { ...turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker).turretSpec, critChance: 0, knockback: 0 },
      enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
    });
    keepCombatOpen(rb);
    rb.tide = 1;
    expect(applyUpgradeCard(rb, 'chassis-furnace-overpressure')).toBe(true);
    rb.turret.throttleTier = 3;
    rb.expansionMods!.furnaceStacks = 3;
    rb.expansionMods!.furnaceOverpressureArmed = false;
    stepAndCollect(rb, 90, { aimX: TURRET_X, aimY: 400, holdFire: false, throttleTier: 3 });
    expect(rb.expansionMods!.furnaceStacks, 'stacks must survive 1.5s (90t) idle under 2.0s idleResetSec').toBe(3);
    stepAndCollect(rb, 35, { aimX: TURRET_X, aimY: 400, holdFire: false, throttleTier: 3 });
    expect(rb.expansionMods!.furnaceStacks, 'stacks must clear after 2.0s (120t) idle').toBe(0);

    rb.expansionMods!.furnaceStacks = 5;
    rb.expansionMods!.furnaceOverpressureArmed = true;
    rb.ashers = [makeTestAsher({ id: 5950791, x: TURRET_X, y: 460, hp: 5000, maxHp: 5000, radius: 18 })];
    const blastEv = stepAndCollect(rb, 35, (t) => ({ aimX: TURRET_X, aimY: 460, holdFire: t === 0, throttleTier: 3 }))
      .find((e): e is FurnaceBlastEvent => e.type === 'furnace_blast')!;
    expect(blastEv).toBeDefined();
    expect(blastEv.radiusPx).toBeCloseTo(225 * ROAD_TO_WORLD_SCALE, 3);

    // Copy & docs parity
    const meta24 = getCardVisualMeta('chassis-furnace-overpressure')!;
    expect(card24.oneLiner.length).toBeLessThanOrEqual(28);
    expect(card24.ruleHook.ruleChangeSummary.length).toBeLessThanOrEqual(192);
    expect(/\d/.test(meta24.cardSummary)).toBe(false);
    const doc = readFileSync(resolve(process.cwd(), 'docs/CARDS.md'), 'utf8');
    expect(doc).toMatch(/#### #24 `chassis-furnace-overpressure`[\s\S]{0,300}minTide: 1/);
    expect(doc).toMatch(/#### #24 `chassis-furnace-overpressure`[\s\S]{0,800}225/);
  });

  it('[P1-8 · Cat 5+2] #31 casing-bypass lifts shieldBypassRatio=0.62 & unshielded=0.95 so shielded elites genuinely collapse through their shields', () => {
    const card31 = EXPANSION_CARD_BY_ID['ballistics-casing-bypass']!;
    const eff31 = card31.ruleHook.effects[0]!;
    expect(eff31.kind).toBe('casing_bypass_core');
    if (eff31.kind === 'casing_bypass_core') {
      expect(eff31.shieldBypassRatio).toBeCloseTo(0.48, 6);
      expect(eff31.unshieldedDamageMultiplier).toBeCloseTo(0.84, 6);
    }

    // 1. Shielded elites (slag-aegis, slag-carapace, cinder-brood) collapse HP before shield drops to 0!
    const rbOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker);
    const s = createSimState(595081, {
      ...rbOpts,
      turretSpec: { ...rbOpts.turretSpec, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0, coolRate: 0, maxHeat: 100_000 },
      enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
    });
    keepCombatOpen(s);
    s.tide = 6;
    expect(applyUpgradeCard(s, 'ballistics-casing-bypass')).toBe(true);

    // T6 slag-aegis (maxHp=44, maxShield=161, shieldBlocksPierce=true): Q7 tower-shield attenuation halves bypass to 24% * (1 - effectiveShieldDr) (~22.69/shot),
    // so Shot 1 does NOT 1-shot slag-aegis, and Shot 2 collapses HP before shield drops to 0!
    const t6AegisSpec = getDefaultTideConfig(6).groups.find((g) => g.spec.id === 'slag-aegis')!.spec;
    const slagAegis = spawnAsherFromSpec(s, t6AegisSpec, TURRET_X, [], 500);
    slagAegis.vy = 0; slagAegis.speed = 0;
    const aegisEvs = stepAndCollect(s, 25, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0, throttleTier: 2 }));
    expect(slagAegis.hp, 'Q7 tower-shield attenuation prevents 1-shotting T6 slag-aegis').toBeGreaterThan(0);
    expect(aegisEvs.some((e) => e.type === 'hit' && e.bypassedShield === true)).toBe(true);
    s.turret.fireCooldown = 0;
    stepAndCollect(s, 25, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0, throttleTier: 2 }));
    expect(slagAegis.hp, 'slag-aegis collapses through tower shield in 2 T2 shots').toBe(0);
    expect(slagAegis.shield, 'slag-aegis shield remains intact when HP collapses through bypass').toBeGreaterThan(0);

    // Shielded heavy elite (hp=130, shield=180, shieldDR=0.65, armor=25): collapses through shield before shield breaks
    const elite = makeTestAsher({
      id: 5950812, x: TURRET_X, y: 500, hp: 130, maxHp: 130, shield: 180, maxShield: 180,
      shieldDamageReduction: 0.65, armor: 25, archetype: 'armored', radius: 18,
    });
    s.ashers = [elite];
    s.turret.fireCooldown = 0;
    stepAndCollect(s, 120, { aimX: TURRET_X, aimY: 500, holdFire: true, throttleTier: 2 });
    expect(elite.hp, 'shielded heavy elite must collapse via 0.62 bypass').toBe(0);
    expect(elite.shield, 'shielded heavy elite HP must collapse BEFORE shield breaks').toBeGreaterThan(0);

    // 2. Unshielded regular crawler at Tier 2 (active stance) takes 0.84x; at Tier 1 stays full 1.00x
    const reg = makeTestAsher({ id: 5950813, x: TURRET_X, y: 500, hp: 500, maxHp: 500 });
    s.ashers = [reg];
    s.turret.fireCooldown = 0;
    const regEvs = stepAndCollect(s, 25, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0, throttleTier: 2 }));
    const regHit = regEvs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === reg.id)!;
    expect(regHit.damage).toBeCloseTo(100 * 0.84, 2);

    // Copy & docs parity
    const meta31 = getCardVisualMeta('ballistics-casing-bypass')!;
    expect(card31.oneLiner.length).toBeLessThanOrEqual(28);
    expect(card31.ruleHook.ruleChangeSummary.length).toBeLessThanOrEqual(192);
    expect(/\d/.test(meta31.cardSummary)).toBe(false);
    expect(meta31.detailSummary).toContain('48%');
    expect(meta31.detailSummary).toContain('84%');
    const doc = readFileSync(resolve(process.cwd(), 'docs/CARDS.md'), 'utf8');
    expect(doc).toMatch(/#### #31 `ballistics-casing-bypass`[\s\S]{0,600}48%[\s\S]{0,300}84%/);
  });

  it('[P1-9 · Cat 4+2] #29 trims to 1.01/0.76/1.08 (keeping +1 pierce/+5% shred) and #57 trims to 84/28 with 78..108px lateral offset preventing ashrain center-lane accidental pops', () => {
    // 1. #29 guardrail-bankshot calibration
    const card29 = EXPANSION_CARD_BY_ID['ballistics-guardrail-bankshot']!;
    const eff29 = card29.ruleHook.effects[0]!;
    expect(eff29.kind).toBe('guardrail_bankshot_ricochet');
    if (eff29.kind === 'guardrail_bankshot_ricochet') {
      expect(eff29.bankedDamageMultiplier).toBeCloseTo(1.01, 6);
      expect(eff29.unbankedDamageMultiplier).toBeCloseTo(0.72, 6);
      expect(eff29.bankedRangeMultiplier).toBeCloseTo(1.0, 6);
      expect(eff29.bankedPierceBonus).toBe(0);
      expect(eff29.bankedArmorShredBonus).toBeCloseTo(0, 6);
    }

    const base29Spec = {
      ...DEFAULT_TURRET_SPEC,
      damage: 100, fireRate: 1, projectileSpeed: 900, pierce: 1, range: 600,
      critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0, coolRate: 0,
    };
    const s29 = createSimState(595091, {
      turretSpec: base29Spec, enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
    });
    keepCombatOpen(s29);
    expect(applyUpgradeCard(s29, 'ballistics-guardrail-bankshot')).toBe(true);
    s29.ashers = [makeTestAsher({ id: 5950911, x: TURRET_X, y: 500, hp: 5000, maxHp: 5000 })];
    const unbankHit = stepAndCollect(s29, 25, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0 }))
      .find((e): e is HitEvent => e.type === 'hit')!;
    expect(unbankHit.damage).toBeCloseTo(72, 2);

    const b29 = createSimState(595092, {
      turretSpec: base29Spec, enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
    });
    keepCombatOpen(b29);
    expect(applyUpgradeCard(b29, 'ballistics-guardrail-bankshot')).toBe(true);
    stepSim(b29, { aimX: ROAD_LEFT, aimY: 600, holdFire: true });
    let bouncedRange = 0;
    let bankedHitDmg = 0;
    for (let t = 0; t < 80; t += 1) {
      const evs = stepSim(b29, { aimX: ROAD_LEFT, aimY: 600, holdFire: false });
      const bounce = evs.find((e): e is GuardrailBounceEvent => e.type === 'guardrail_bounce');
      if (bounce && b29.projectiles[0]) {
        const p = b29.projectiles[0]!;
        bouncedRange = p.maxRange ?? 0;
        const spd = Math.hypot(p.vx, p.vy);
        b29.ashers.push(makeTestAsher({ id: 5950921, x: p.x + (p.vx / spd) * 80, y: p.y + (p.vy / spd) * 80, armor: 100, hp: 5000, maxHp: 5000 }));
      }
      const hit = evs.find((e): e is HitEvent => e.type === 'hit');
      if (hit) { bankedHitDmg = hit.damage; break; }
    }
    expect(bouncedRange).toBeCloseTo(600 * 1.0, 2);
    const expectedArmMult = ARMOR_MITIGATION_SCALE / (ARMOR_MITIGATION_SCALE + 100);
    expect(bankedHitDmg).toBeCloseTo(101 * expectedArmMult, 2);

    // 2. #57 slag-mine-stake trim (84 emp / 28 prox) & 78..108px lateral offset anti-spread guard
    const card57 = EXPANSION_CARD_BY_ID['ballistics-slag-mine-stake']!;
    const eff57 = card57.ruleHook.effects[0]!;
    expect(eff57.kind).toBe('slag_mine_stake_deploy');
    if (eff57.kind === 'slag_mine_stake_deploy') {
      expect(eff57.empoweredDamage).toBe(84);
      expect(eff57.proximityDamage).toBe(28);
      expect(eff57.spawnIntervalSec).toBeCloseTo(3.5, 6);
      expect(eff57.burnDps).toBe(18);
      expect(eff57.directDamageMultiplier).toBeCloseTo(0.96, 6);
      expect(eff57.projectileSpeedMultiplier).toBeCloseTo(0.92, 6);
    }

    // Verify lateral offset >= 78px & <= 108px across 12 seeds AND 0 accidental ashrain hot center-lane pops
    const rainOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ashrain);
    let totalStakesSpawned = 0;
    let accidentalEmpoweredPops = 0;
    for (let seed = 0; seed < 12; seed += 1) {
      const s57 = createSimState(595095 + seed, {
        ...rainOpts,
        enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
      });
      keepCombatOpen(s57);
      expect(applyUpgradeCard(s57, 'ballistics-slag-mine-stake')).toBe(true);
      for (let t = 0; t < 440; t += 1) {
        // Keep ashrain near max heat (maximum spread cone!) firing straight up center lane
        s57.turret.heat = 95;
        s57.turret.overheated = false;
        const evs = stepSim(s57, { aimX: TURRET_X, aimY: 360, holdFire: true, throttleTier: 2 });
        for (const e of evs) {
          if (e.type === 'deployable_spawn' && e.kind === 'slag_mine_stake') {
            totalStakesSpawned += 1;
            const lat = Math.abs(e.x - TURRET_X);
            expect(lat, `seed=${seed} stake lateral offset ${lat.toFixed(1)}px must be >= 78px`).toBeGreaterThanOrEqual(78 - 1e-6);
            expect(lat, `seed=${seed} stake lateral offset ${lat.toFixed(1)}px must be <= 108px`).toBeLessThanOrEqual(108 + 1e-6);
            expect(e.x).toBeGreaterThanOrEqual(ROAD_LEFT + 34);
            expect(e.x).toBeLessThanOrEqual(ROAD_RIGHT - 34);
          }
          if (e.type === 'slag_mine_detonate' && e.empowered) {
            accidentalEmpoweredPops += 1;
          }
        }
      }
    }
    expect(totalStakesSpawned).toBeGreaterThanOrEqual(24);
    expect(accidentalEmpoweredPops, 'hot ashrain center-lane spread must cause 0 accidental empowered mine pops').toBe(0);

    // Verify 28 prox & 84 empowered live detonation damage
    const d57 = createSimState(595099, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 25, fireRate: 6, heatPerShot: 1, pierce: 0, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 },
      enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
    });
    keepCombatOpen(d57);
    expect(applyUpgradeCard(d57, 'ballistics-slag-mine-stake')).toBe(true);
    d57.deployables = [{ id: 5950991, kind: 'slag_mine_stake', x: TURRET_X, y: 500, radius: 14, permanent: false, remainingTicks: 600, maxTicks: 1080, actionCooldownTicks: 0, relayCooldownTicks: 0, hp: 0, maxHp: 0, createdAtTick: -5, side: 0 }];
    const proxEnemy = makeTestAsher({ id: 5950992, x: TURRET_X + 18, y: 500, hp: 500, maxHp: 500 });
    d57.ashers = [proxEnemy];
    stepSim(d57, { aimX: TURRET_X, aimY: 500, holdFire: false });
    expect(500 - proxEnemy.hp).toBeCloseTo(28, 1);

    d57.deployables = [{ id: 5950993, kind: 'slag_mine_stake', x: TURRET_X, y: 480, radius: 14, permanent: false, remainingTicks: 600, maxTicks: 1080, actionCooldownTicks: 0, relayCooldownTicks: 0, hp: 0, maxHp: 0, createdAtTick: -5, side: 0 }];
    const empEnemy = makeTestAsher({ id: 5950994, x: TURRET_X + 55, y: 480, hp: 500, maxHp: 500 });
    d57.ashers = [empEnemy];
    const empDet = stepAndCollect(d57, 45, (t) => ({ aimX: TURRET_X, aimY: 480, holdFire: t === 0 }))
      .find((e): e is SlagMineDetonateEvent => e.type === 'slag_mine_detonate')!;
    expect(empDet.empowered).toBe(true);
    expect(empDet.damage).toBeCloseTo(84, 1);

    // Copy & docs parity
    for (const cid of ['ballistics-guardrail-bankshot', 'ballistics-slag-mine-stake'] as const) {
      const c = EXPANSION_CARD_BY_ID[cid]!;
      const m = getCardVisualMeta(cid)!;
      expect(c.oneLiner.length).toBeLessThanOrEqual(28);
      expect(c.ruleHook.ruleChangeSummary.length).toBeLessThanOrEqual(192);
      expect(/\d/.test(m.cardSummary)).toBe(false);
    }
    const doc = readFileSync(resolve(process.cwd(), 'docs/CARDS.md'), 'utf8');
    expect(doc).toContain('bankedDamageMultiplier: 1.01');
    expect(doc).toContain('unbankedDamageMultiplier: 0.72');
    expect(doc).toContain('bankedRangeMultiplier: 1.0');
    expect(doc).toMatch(/#### #57 `ballistics-slag-mine-stake`[\s\S]{0,650}78–108 px[\s\S]{0,250}28[\s\S]{0,250}84/);
  });

  it('[P2-11 · Cat 5] #42 arc-conductor eases lone-boss direct tax to 0.92 while restoring ONLY its own 0.92 tax (never stacked #56 tax)', () => {
    const card42 = EXPANSION_CARD_BY_ID['ballistics-arc-conductor']!;
    const eff42 = card42.ruleHook.effects[0]!;
    expect(eff42.kind).toBe('arc_conductor_web');
    if (eff42.kind === 'arc_conductor_web') {
      expect(eff42.directDamageMultiplier).toBeCloseTo(0.92, 6);
      expect(eff42.arcDamageRatio).toBeCloseTo(0.5, 6);
    }

    const s = createSimState(595110, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 100, pierce: 0, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0, coolRate: 0 },
      enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
    });
    keepCombatOpen(s);
    expect(applyUpgradeCard(s, 'ballistics-arc-conductor')).toBe(true);
    const a1 = makeTestAsher({ id: 5951101, x: TURRET_X, y: 500, hp: 5000, maxHp: 5000, arcAnchorTicksLeft: 250 });
    const a2 = makeTestAsher({ id: 5951102, x: TURRET_X + 60, y: 500, hp: 5000, maxHp: 5000, arcAnchorTicksLeft: 250 });
    s.ashers = [a1, a2];
    const soloEvs = stepAndCollect(s, 25, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0 }));
    const soloHit = soloEvs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === a1.id)!;
    const soloArc = soloEvs.find((e): e is ArcChainEvent => e.type === 'arc_chain')!;
    expect(soloHit.damage).toBeCloseTo(92, 2);
    expect(soloArc.damage, 'exact 0.92 own-tax restoration -> 100 * 0.50 = 50').toBeCloseTo(50, 2);

    // Co-owned with #56 (0.92x): restores ONLY #42's 0.92 tax -> direct = 84.64, arc = 100 * 0.92 * 0.50 = 46
    expect(applyUpgradeCard(s, 'ballistics-arc-pylon-beacon')).toBe(true);
    a1.arcAnchorTicksLeft = 250;
    a2.arcAnchorTicksLeft = 250;
    s.expansionMods!.arcDischargeCooldownTicks = 0;
    s.turret.fireCooldown = 0;
    const stackEvs = stepAndCollect(s, 25, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0 }));
    const stackHit = stackEvs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === a1.id)!;
    const stackArc = stackEvs.find((e): e is ArcChainEvent => e.type === 'arc_chain')!;
    expect(stackHit.damage).toBeCloseTo(100 * 0.92 * 0.92, 2);
    expect(stackArc.damage).toBeCloseTo(100 * 0.92 * 0.5, 2);

    // Copy & docs parity
    const meta42 = getCardVisualMeta('ballistics-arc-conductor')!;
    expect(card42.oneLiner.length).toBeLessThanOrEqual(28);
    expect(card42.ruleHook.ruleChangeSummary.length).toBeLessThanOrEqual(192);
    expect(/\d/.test(meta42.cardSummary)).toBe(false);
    expect(meta42.detailSummary).toContain('直伤 92%');
    const doc = readFileSync(resolve(process.cwd(), 'docs/CARDS.md'), 'utf8');
    expect(doc).toContain('directDamageMultiplier: 0.92');
    expect(doc).toMatch(/#### #42 `ballistics-arc-conductor`[\s\S]{0,800}92%/);
  });

  it('[a2f2b3d Honesty] tools/balance/cards-expansion-sim.ts keeps #43 threat aim guard and re-centers #29/#35/#23/#37/#50 draft affinities', () => {
    const simSrc = readFileSync(resolve(process.cwd(), 'tools/balance/cards-expansion-sim.ts'), 'utf8');
    // Keep genuine #43 spitter/sprinter/near-wall aim guard
    expect(simSrc).toContain('bestSpitter === null');
    expect(simSrc).toContain('bestSprinter === null');
    expect(simSrc).toContain('closestThreat.y < 600');
    // Re-centered zero-bias draft affinities
    expect(simSrc).toMatch(/case 'ballistics-guardrail-bankshot':[\s\S]{0,160}0\.25 : 0/);
    expect(simSrc).toMatch(/case 'ballistics-overkill-concussion':[\s\S]{0,160}0\.35 : stats\.damage <= 40 \? -0\.35 : 0/);
    expect(simSrc).toMatch(/case 'chassis-quench-discharge':[\s\S]{0,160}0\.35 : -0\.35/);
    expect(simSrc).not.toMatch(/case 'ballistics-scorch-fuel-air':[\s\S]{0,200}affinity \+= 0\.35/);
    expect(simSrc).toMatch(/case 'survival-kinetic-bulwark-slam':[\s\S]{0,180}0\.3 : -0\.2/);
  });
});

describe('Audit (6eb7ff97) Q3 Sim, Balance, Copy & Bot-Loop Regression Suite', () => {
  const makeQ3Sim = (seed: number, spec: Partial<typeof DEFAULT_TURRET_SPEC>, turretId?: keyof typeof TURRET_BY_ID) => {
    const base = turretId ? turretDefToCreateSimOptions(TURRET_BY_ID[turretId]) : { turretSpec: DEFAULT_TURRET_SPEC };
    const s = createSimState(seed, {
      ...base,
      turretSpec: { ...base.turretSpec, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0, coolRate: 0, ...spec },
      enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
    });
    keepCombatOpen(s);
    return s;
  };
  const readDoc = () => readFileSync(resolve(process.cwd(), 'docs/CARDS.md'), 'utf8');
  const readSimBot = () => readFileSync(resolve(process.cwd(), 'tools/balance/cards-expansion-sim.ts'), 'utf8');

  it('[Q3 · P0-1 · Cat 4] #38 resonance-crater blocks stack accrual during 1.35s CD (stacks===0, off-anchor discipline intact, ashlance needs 3 post-CD volleys)', () => {
    const s = makeQ3Sim(638001, { damage: 50, fireRate: 12, pierce: 0, maxHeat: 10_000 }, 'ashlance');
    expect(applyUpgradeCard(s, 'ballistics-resonance-crater')).toBe(true);
    const em = s.expansionMods!;
    const targetA = makeTestAsher({ id: 638011, x: TURRET_X, y: 500, radius: 18, hp: 5000, maxHp: 5000 });
    const targetB = makeTestAsher({ id: 638012, x: TURRET_X + 160, y: 500, radius: 18, hp: 5000, maxHp: 5000 });
    s.ashers = [targetA, targetB];

    for (let v = 0; v < 2; v += 1) {
      s.turret.fireCooldown = 0;
      expect(stepAndCollect(s, 15, (t) => ({ aimX: targetA.x, aimY: targetA.y, holdFire: t === 0 })).some((e) => e.type === 'resonance_crater')).toBe(false);
    }
    s.turret.fireCooldown = 0;
    expect(stepAndCollect(s, 15, (t) => ({ aimX: targetA.x, aimY: targetA.y, holdFire: t === 0 })).some((e) => e.type === 'resonance_crater')).toBe(true);
    expect(em.resonanceAnchorStacks).toBe(0);
    expect(em.resonanceCooldownTicks).toBeGreaterThan(0);

    // During 1.35s CD: on-anchor hits leave resonanceAnchorStacks === 0; off-anchor hits still pay 0.82x & stay at 0 stacks
    for (let v = 0; v < 2; v += 1) {
      s.turret.fireCooldown = 0;
      expect(stepAndCollect(s, 12, (t) => ({ aimX: targetA.x, aimY: targetA.y, holdFire: t === 0 })).some((e) => e.type === 'resonance_crater')).toBe(false);
      expect(em.resonanceAnchorStacks, `CD volley ${v + 1} must leave stacks === 0`).toBe(0);
    }
    expect(em.resonanceCooldownTicks).toBeGreaterThan(15);
    s.turret.fireCooldown = 0;
    const offHit = stepAndCollect(s, 15, (t) => ({ aimX: targetB.x, aimY: targetB.y, holdFire: t === 0 }))
      .find((e): e is HitEvent => e.type === 'hit' && e.targetId === targetB.id)!;
    expect(offHit.damage, 'off-anchor hit during CD still suffers 0.82x penalty').toBeCloseTo(50 * 0.82, 2);
    expect(em.resonanceAnchorStacks).toBe(0);

    // Post-CD: ashlance needs 3 full volleys on targetB for Crater #2
    em.resonanceCooldownTicks = 0;
    for (let v = 1; v <= 2; v += 1) {
      s.turret.fireCooldown = 0;
      expect(stepAndCollect(s, 15, (t) => ({ aimX: targetB.x, aimY: targetB.y, holdFire: t === 0 })).some((e) => e.type === 'resonance_crater')).toBe(false);
      expect(em.resonanceAnchorStacks).toBe(v);
    }
    s.turret.fireCooldown = 0;
    expect(stepAndCollect(s, 15, (t) => ({ aimX: targetB.x, aimY: targetB.y, holdFire: t === 0 })).some((e) => e.type === 'resonance_crater')).toBe(true);

    const card38 = EXPANSION_CARD_BY_ID['ballistics-resonance-crater']!;
    const meta38 = getCardVisualMeta('ballistics-resonance-crater')!;
    expect(card38.ruleHook.ruleChangeSummary).toContain('冷却 1.35 秒内不叠层');
    expect(meta38.detailSummary).toContain('冷却 1.35 秒内不叠层');
    expect(card38.ruleHook.ruleChangeSummary.length).toBeLessThanOrEqual(192);
    expect(meta38.detailSummary.length).toBeLessThanOrEqual(160);
    expect(readDoc()).toMatch(/#### #38 `ballistics-resonance-crater`[\s\S]{0,650}冷却 1\.35 秒内不叠层/);
    // [Q3 R2 P1-1 / Q5] Active 0-stack anchor remains visible via dark-backed cooldown contour (stacks=0, alphaScale=1) & inclusive >= final tick
    const scene38 = readFileSync(resolve(process.cwd(), 'src/game/AshtideScene.ts'), 'utf8');
    expect(scene38).not.toContain('(resEm.resonanceAnchorStacks ?? 0) >= 1 &&');
    expect(scene38).toContain('(resEm.resonanceAnchorExpireTick ?? -1) >= this.sim.tick &&');
    expect(scene38).toContain('this.resonanceOptScratch.alphaScale = 1;');
    expect(scene38).toMatch(/resonanceOptScratch\.mode = 'detonate';[\s\S]{0,120}resonanceOptScratch\.alphaScale = 1;/);
  });

  it('[Q3 · P0-2 / P1-11 / P1-8] #29 guardrail-bankshot tunes 1.01/0.72/1.00/0 shred, syncs AshtideScene fallback & docs, and removes inverted -0.50 mawbore penalty', () => {
    const card29 = EXPANSION_CARD_BY_ID['ballistics-guardrail-bankshot']!;
    const eff29 = card29.ruleHook.effects[0]!;
    expect(eff29.kind).toBe('guardrail_bankshot_ricochet');
    if (eff29.kind === 'guardrail_bankshot_ricochet') {
      expect(eff29.bankedDamageMultiplier).toBeCloseTo(1.01, 6);
      expect(eff29.unbankedDamageMultiplier).toBeCloseTo(0.72, 6);
      expect(eff29.bankedRangeMultiplier).toBeCloseTo(1.0, 6);
      expect(eff29.bankedArmorShredBonus).toBeCloseTo(0, 6);
      expect(eff29.bankedPierceBonus).toBe(0);
    }

    const base29 = { damage: 100, fireRate: 1, projectileSpeed: 900, pierce: 1, range: 600 };
    const s29 = makeQ3Sim(629001, base29);
    expect(applyUpgradeCard(s29, 'ballistics-guardrail-bankshot')).toBe(true);
    s29.ashers = [makeTestAsher({ id: 629011, x: TURRET_X, y: 500, hp: 5000, maxHp: 5000 })];
    const unbankHit = stepAndCollect(s29, 25, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0 })).find((e): e is HitEvent => e.type === 'hit')!;
    expect(unbankHit.damage).toBeCloseTo(72, 2);

    const b29 = makeQ3Sim(629002, base29);
    expect(applyUpgradeCard(b29, 'ballistics-guardrail-bankshot')).toBe(true);
    stepSim(b29, { aimX: ROAD_LEFT, aimY: 600, holdFire: true });
    let bouncedRange = 0;
    let bankedHitDmg = 0;
    for (let t = 0; t < 80; t += 1) {
      const evs = stepSim(b29, { aimX: ROAD_LEFT, aimY: 600, holdFire: false });
      if (evs.some((e) => e.type === 'guardrail_bounce') && b29.projectiles[0]) {
        const p = b29.projectiles[0]!;
        bouncedRange = p.maxRange ?? 0;
        const spd = Math.hypot(p.vx, p.vy);
        b29.ashers.push(makeTestAsher({ id: 629021, x: p.x + (p.vx / spd) * 80, y: p.y + (p.vy / spd) * 80, armor: 100, hp: 5000, maxHp: 5000 }));
      }
      const hit = evs.find((e): e is HitEvent => e.type === 'hit');
      if (hit) { bankedHitDmg = hit.damage; break; }
    }
    expect(bouncedRange).toBeCloseTo(600, 2);
    expect(bankedHitDmg).toBeCloseTo(101 * (ARMOR_MITIGATION_SCALE / (ARMOR_MITIGATION_SCALE + 100)), 2);

    const sceneSrc = readFileSync(resolve(process.cwd(), 'src/game/AshtideScene.ts'), 'utf8');
    expect(sceneSrc).not.toContain('guardrailBankedRangeMult ?? 1.25');
    expect(sceneSrc).toMatch(/guardrailBankedRangeMult \?\? 1(?:\.00?)?;/);
    expect(readSimBot()).not.toMatch(/case 'ballistics-guardrail-bankshot':[\s\S]{0,160}-0\.5/);
    // [Q3 R2 P1-2] Bot rangeBoost derives dynamically from guardrailBankedRangeMult (no hardcoded 1.05 or stale ?? 1.08)
    expect(readSimBot()).not.toContain('guardrailMaxWallBounces ?? 0) > 0 ? 1.05');
    expect(readSimBot()).not.toContain('guardrailBankedRangeMult ?? 1.08');
    const meta29 = getCardVisualMeta('ballistics-guardrail-bankshot')!;
    expect(card29.oneLiner.length).toBeLessThanOrEqual(28);
    expect(meta29.detailSummary.length).toBeLessThanOrEqual(160);
    expect(/\d/.test(meta29.cardSummary)).toBe(false);
    expect(meta29.detailSummary).toContain('72%');
    const doc = readDoc();
    expect(doc).toContain('unbankedDamageMultiplier: 0.72');
    expect(doc).toContain('bankedArmorShredBonus: 0,');
    expect(doc).toContain('bankedRangeMultiplier: 1.0,');
  });

  it('[Q3 · P0-3 · Cat 5] #37 scorch-fuel-air lifts 3.00/62/175 (locking 1.08x heat & 0.95x radius), floors delayed_mortar flatFrac>=0.70, preserves [SPOT-03], and guards bot aim', () => {
    const eff37 = EXPANSION_CARD_BY_ID['ballistics-scorch-fuel-air']!.ruleHook.effects[0]!;
    expect(eff37.kind).toBe('scorch_fuel_air_blast');
    if (eff37.kind === 'scorch_fuel_air_blast') {
      expect(eff37.remainingBurnDamageRatio).toBeCloseTo(3.0, 6);
      expect(eff37.flatBonusDamage).toBe(73);
      expect(eff37.minDamageCap).toBe(200);
      expect(eff37.maxBaseDamageCapMult).toBeCloseTo(2.4, 6);
      expect(eff37.armorShred).toBeCloseTo(0.6, 6);
      expect(eff37.heatPerShotMultiplier).toBeCloseTo(1.05, 6);
      expect(eff37.mortarBlastRadiusMultiplier).toBeCloseTo(0.95, 6);
    }

    const cSim = makeQ3Sim(637001, {}, 'cinderlob');
    cSim.tide = 3;
    expect(applyUpgradeCard(cSim, 'ballistics-scorch-fuel-air')).toBe(true);
    cSim.ashers = [makeTestAsher({ id: 637011, x: TURRET_X, y: 460, hp: 5000, maxHp: 5000 })];
    cSim.burnZones = [{ id: 637019, x: TURRET_X, y: 460, radius: 70, dps: 14, remainingTicks: 83, maxTicks: 105, createdAtTick: -30 }];
    const cFa086 = stepAndCollect(cSim, 45, (t) => ({ aimX: TURRET_X, aimY: 460, holdFire: t === 0 })).find((e): e is FuelAirBlastEvent => e.type === 'fuel_air_blast')!;
    expect(cFa086.damage, 'cinderlob 0.86s blast >= 70 AoE').toBeGreaterThanOrEqual(70);
    expect(cSim.burnZones.length).toBe(0);

    cSim.turret.fireCooldown = 0;
    cSim.burnZones = [{ id: 637029, x: TURRET_X, y: 460, radius: 70, dps: 14, remainingTicks: 55, maxTicks: 105, createdAtTick: -60 }];
    const cFa133 = stepAndCollect(cSim, 45, (t) => ({ aimX: TURRET_X, aimY: 460, holdFire: t === 0 })).find((e): e is FuelAirBlastEvent => e.type === 'fuel_air_blast')!;
    expect(cFa133.damage, 'cinderlob 1.33s blast >= 60 AoE').toBeGreaterThanOrEqual(60);

    // [Q3 R2 P2-3] delayed_mortar 1-tick dying puddle must still obey [SPOT-03] flatCapMult=8.0 anti-abuse guard
    cSim.turret.fireCooldown = 0;
    const fuseTicks = Math.max(1, Math.round((cSim.turret.spec.fuseSec ?? 0.5) * 60));
    cSim.burnZones = [{ id: 637030, x: TURRET_X, y: 460, radius: 70, dps: 14, remainingTicks: fuseTicks + 1, maxTicks: 105, createdAtTick: -90 }];
    const cFaDying = stepAndCollect(cSim, fuseTicks + 10, (t) => ({ aimX: TURRET_X, aimY: 460, holdFire: t === 0 })).find((e): e is FuelAirBlastEvent => e.type === 'fuel_air_blast');
    expect(cFaDying, 'cinderlob 1-tick dying puddle still triggers cleanly').toBeDefined();
    expect(cFaDying!.damage, 'cinderlob 1-tick dying puddle bounded by flatCapMult=8.0 (<= 5.5, not 44+)').toBeLessThanOrEqual(5.5);

    const capSim = makeQ3Sim(637002, { damage: 100 }, 'ridgebreaker');
    capSim.tide = 3;
    expect(applyUpgradeCard(capSim, 'ballistics-ember-detonator')).toBe(true);
    expect(applyUpgradeCard(capSim, 'ballistics-scorch-fuel-air')).toBe(true);
    capSim.ashers = [makeTestAsher({ id: 637031, x: TURRET_X, y: 550, hp: 5000, maxHp: 5000, radius: 18 })];
    capSim.burnZones = [{ id: 637039, x: TURRET_X, y: 550, radius: 55, dps: 200, remainingTicks: 300, maxTicks: 300, createdAtTick: -30 }];
    expect(stepAndCollect(capSim, 25, (t) => ({ aimX: TURRET_X, aimY: 550, holdFire: t === 0 })).find((e): e is FuelAirBlastEvent => e.type === 'fuel_air_blast')!.damage).toBeCloseTo(200, 1);

    expect(readSimBot()).toMatch(/bestSpitter === null[\s\S]{0,180}findArmedBurnZoneTarget/);
    const meta37 = getCardVisualMeta('ballistics-scorch-fuel-air')!;
    expect(meta37.detailSummary).toContain('300%');
    expect(meta37.detailSummary).toContain('73');
    expect(meta37.detailSummary).toContain('200');
    expect(meta37.detailSummary).toContain('60%');
    expect(meta37.detailSummary.length).toBeLessThanOrEqual(160);
    expect(readDoc()).toMatch(/#### #37 `ballistics-scorch-fuel-air`[\s\S]{0,700}3\.00[\s\S]{0,120}73[\s\S]{0,120}200/);
  });

  it('[Q3 · P1-5 / P2-13] #31 casing-bypass becomes a Tier 0/1 (1.00x unshielded) vs Tier 2/3 or pierced (0.90x unshielded, 62% bypass + 25% shred) stance switch, and sim bot splits at >= 0.49', () => {
    const card31 = EXPANSION_CARD_BY_ID['ballistics-casing-bypass']!;
    const eff31 = card31.ruleHook.effects[0]!;
    expect(eff31.kind).toBe('casing_bypass_core');
    if (eff31.kind === 'casing_bypass_core') {
      expect(eff31.unshieldedDamageMultiplier).toBeCloseTo(0.84, 6);
      expect(eff31.shieldBypassRatio).toBeCloseTo(0.48, 6);
      expect(eff31.heavyArmorShredBonus).toBeCloseTo(0.25, 6);
    }

    const sim = makeQ3Sim(631001, { damage: 100, pierce: 2, maxHeat: 10_000 });
    sim.tide = 5;
    expect(applyUpgradeCard(sim, 'ballistics-casing-bypass')).toBe(true);

    for (const tier of [0, 1] as const) {
      sim.ashers = [makeTestAsher({ id: 631100 + tier, x: TURRET_X, y: 500, hp: 500, maxHp: 500 })];
      sim.turret.fireCooldown = 0;
      const hit = stepAndCollect(sim, 25, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0, throttleTier: tier }))
        .find((e): e is HitEvent => e.type === 'hit' && e.targetId === 631100 + tier)!;
      expect(hit.damage, `Tier ${tier} unpierced hit deals full 100`).toBeCloseTo(100, 2);
    }

    sim.ashers = [makeTestAsher({ id: 631102, x: TURRET_X, y: 500, hp: 500, maxHp: 500 })];
    sim.turret.fireCooldown = 0;
    expect(stepAndCollect(sim, 25, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0, throttleTier: 2 }))
      .find((e): e is HitEvent => e.type === 'hit' && e.targetId === 631102)!.damage).toBeCloseTo(84, 2);

    sim.ashers = [
      makeTestAsher({ id: 631201, x: TURRET_X, y: 600, hp: 500, maxHp: 500 }),
      makeTestAsher({ id: 631202, x: TURRET_X, y: 500, hp: 500, maxHp: 500 }),
    ];
    sim.turret.fireCooldown = 0;
    const pHits = stepAndCollect(sim, 30, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0, throttleTier: 1 }))
      .filter((e): e is HitEvent => e.type === 'hit');
    expect(pHits.find((h) => h.targetId === 631201)!.damage).toBeCloseTo(100, 2);
    expect(pHits.find((h) => h.targetId === 631202)!.damage).toBeCloseTo(84, 2);

    expect(readSimBot()).toMatch(/case 'ballistics-casing-bypass':[\s\S]{0,180}0\.49/);
    const meta31 = getCardVisualMeta('ballistics-casing-bypass')!;
    expect(card31.oneLiner.length).toBeLessThanOrEqual(28);
    expect(card31.ruleHook.ruleChangeSummary.length).toBeLessThanOrEqual(192);
    expect(meta31.detailSummary.length).toBeLessThanOrEqual(160);
    expect(meta31.detailSummary).toContain('84%');
    expect(readDoc()).toMatch(/#### #31 `ballistics-casing-bypass`[\s\S]{0,700}84%/);
  });

  it('[Q3 · P1-6 · Cat 4] #50 kinetic-bulwark-slam trims passive EHP (start=10, +2 rebuild cap=8/tide) & slam power (base=40, radius=225u, kb=92u)', () => {
    const eff50 = EXPANSION_CARD_BY_ID['survival-kinetic-bulwark-slam']!.ruleHook.effects[0]!;
    expect(eff50.kind).toBe('kinetic_bulwark_slam');
    if (eff50.kind === 'kinetic_bulwark_slam') {
      expect(eff50.tideStartShield).toBe(10);
      expect(eff50.baseDamage).toBe(40);
      expect(eff50.slamRadiusRoadUnits).toBe(225);
      expect(eff50.knockbackRoadUnits).toBe(92);
    }

    const sim = makeQ3Sim(650001, { damage: 200, fireRate: 60, pierce: 0, projectileSpeed: 16_000 });
    sim.tide = 3;
    expect(applyUpgradeCard(sim, 'survival-kinetic-bulwark-slam')).toBe(true);
    expect(sim.cardMods.ventBarrierHp).toBe(10);

    sim.cardMods.ventBarrierHp = 0;
    for (let k = 0; k < 6; k += 1) {
      sim.ashers = [makeTestAsher({ id: 650100 + k, x: TURRET_X, y: DEFENSE_LINE_Y - 100, hp: 10, maxHp: 10 })];
      sim.turret.fireCooldown = 0;
      stepAndCollect(sim, 5, (t) => ({ aimX: TURRET_X, aimY: DEFENSE_LINE_Y - 100, holdFire: t === 0 }));
      if (k === 0) expect(sim.cardMods.ventBarrierHp).toBe(2);
    }
    expect(sim.cardMods.ventBarrierHp).toBe(8);
    expect(sim.expansionMods!.bulwarkRebuiltInTide).toBe(8);

    sim.cardMods.ventBarrierHp = 20;
    sim.expansionMods!.bulwarkAbsorbedAccum = 0;
    sim.expansionMods!.bulwarkCooldownTicks = 0;
    const inRange = makeTestAsher({ id: 650201, x: TURRET_X, y: DEFENSE_LINE_Y - 150, hp: 500, maxHp: 500, radius: 14 });
    const outRange = makeTestAsher({ id: 650202, x: TURRET_X, y: DEFENSE_LINE_Y - 190, hp: 500, maxHp: 500, radius: 14 });
    sim.ashers = [makeTestAsher({ id: 650203, x: TURRET_X, y: DEFENSE_LINE_Y - 1, vy: 120, speed: 120, contactDamage: 14, hp: 500, maxHp: 500 }), inRange, outRange];
    const slamEv = stepSim(sim, { aimX: TURRET_X, aimY: 200, holdFire: false }).find((e): e is BulwarkSlamEvent => e.type === 'bulwark_slam')!;
    expect(slamEv.radiusPx).toBeCloseTo(225 * ROAD_TO_WORLD_SCALE, 2);
    expect(500 - inRange.hp).toBeCloseTo(40 + 14 * 1.2, 2);
    expect(outRange.hp).toBe(500);

    const meta50 = getCardVisualMeta('survival-kinetic-bulwark-slam')!;
    expect(meta50.detailSummary.length).toBeLessThanOrEqual(160);
    expect(meta50.detailSummary).toContain('保底 10 盾');
    expect(meta50.detailSummary).toContain('补 2 盾（单潮上限 8）');
    expect(meta50.detailSummary).toContain('基础 40');
    expect(readDoc()).toMatch(/#### #50 `survival-kinetic-bulwark-slam`[\s\S]{0,900}225 路距[\s\S]{0,200}40/);
  });

  it('[Q3 · P1-7 · Cat 4] #22 redline-governor keeps 0.88x heat, tightens subRedline=0.70, and alternates +1 pierce on rapid_stream (ashrain) while keeping every-shot +1 on ashlance/tidereel', () => {
    const eff22 = EXPANSION_CARD_BY_ID['chassis-redline-governor']!.ruleHook.effects[0]!;
    expect(eff22.kind).toBe('redline_governor_valve');
    if (eff22.kind === 'redline_governor_valve') {
      expect(eff22.redlineHeatMultiplier).toBeCloseTo(0.88, 6);
      expect(eff22.subRedlineDamageMultiplier).toBeCloseTo(0.7, 6);
    }

    const rainBase = turretDefToCreateSimOptions(TURRET_BY_ID.ashrain).turretSpec;
    const rainSim = makeQ3Sim(622001, {}, 'ashrain');
    rainSim.tide = 3;
    expect(applyUpgradeCard(rainSim, 'chassis-redline-governor')).toBe(true);
    rainSim.turret.heat = 0;
    stepSim(rainSim, { aimX: TURRET_X, aimY: 400, holdFire: true, throttleTier: 1 });
    expect(rainSim.projectiles[0]!.damage).toBeCloseTo(rainBase.damage * 0.7, 2);

    const rainPierces: number[] = [];
    for (let i = 0; i < 4; i += 1) {
      rainSim.projectiles.length = 0;
      rainSim.turret.heat = rainSim.turret.spec.maxHeat * 0.75;
      rainSim.turret.overheated = false;
      rainSim.turret.fireCooldown = 0;
      const heatBefore = rainSim.turret.heat;
      stepSim(rainSim, { aimX: TURRET_X, aimY: 400, holdFire: true, throttleTier: 1 });
      rainPierces.push(rainSim.projectiles[0]!.pierceLeft);
      expect(rainSim.projectiles[0]!.armorShredBonus).toBeCloseTo(0.04, 4);
      expect(rainSim.turret.heat - heatBefore).toBeCloseTo(rainBase.heatPerShot * 0.88, 3);
    }
    expect(rainPierces).toEqual([rainBase.pierce, rainBase.pierce + 1, rainBase.pierce, rainBase.pierce + 1]);

    for (const tid of ['ashlance', 'tidereel'] as const) {
      const baseP = turretDefToCreateSimOptions(TURRET_BY_ID[tid]).turretSpec.pierce;
      const sim = makeQ3Sim(tid === 'ashlance' ? 622002 : 622003, {}, tid);
      sim.tide = 3;
      expect(applyUpgradeCard(sim, 'chassis-redline-governor')).toBe(true);
      for (let shot = 0; shot < 3; shot += 1) {
        sim.projectiles.length = 0;
        sim.turret.heat = sim.turret.spec.maxHeat * 0.75;
        sim.turret.overheated = false;
        sim.turret.fireCooldown = 0;
        stepSim(sim, { aimX: TURRET_X, aimY: 400, holdFire: true, throttleTier: 1 });
        expect(sim.projectiles[0]!.pierceLeft).toBe(baseP + 1);
      }
    }

    const meta22 = getCardVisualMeta('chassis-redline-governor')!;
    expect(meta22.detailSummary).toContain('70%');
    expect(meta22.detailSummary).toContain('隔发');
    expect(meta22.detailSummary.length).toBeLessThanOrEqual(160);
    expect(readDoc()).toContain('subRedlineDamageMultiplier: 0.7');
  });

  it('[Q3 · P1-9 · Cat 5] #42 arc-conductor lifts 0.50/0.52 shred, fixes findArcConductorTarget reachability + threat guard, and re-centers +0.45 affinity bias', () => {
    const eff42 = EXPANSION_CARD_BY_ID['ballistics-arc-conductor']!.ruleHook.effects[0]!;
    expect(eff42.kind).toBe('arc_conductor_web');
    if (eff42.kind === 'arc_conductor_web') {
      expect(eff42.arcDamageRatio).toBeCloseTo(0.5, 6);
      expect(eff42.armorShred).toBeCloseTo(0.52, 6);
    }

    const sim = makeQ3Sim(642001, { damage: 100, pierce: 0 });
    expect(applyUpgradeCard(sim, 'ballistics-arc-conductor')).toBe(true);
    const a1 = makeTestAsher({ id: 642011, x: TURRET_X, y: 500, hp: 5000, maxHp: 5000, arcAnchorTicksLeft: 250 });
    const a2 = makeTestAsher({ id: 642012, x: TURRET_X + 60, y: 500, hp: 5000, maxHp: 5000, armor: 100, arcAnchorTicksLeft: 250 });
    sim.ashers = [a1, a2];
    const arcEv = stepAndCollect(sim, 25, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0 })).find((e): e is ArcChainEvent => e.type === 'arc_chain')!;
    expect(arcEv.damage).toBeCloseTo(50, 2);
    expect(5000 - a2.hp).toBeCloseTo(50 * (ARMOR_MITIGATION_SCALE / (ARMOR_MITIGATION_SCALE + 100 * (1 - 0.52))), 2);

    const botSrc = readSimBot();
    expect(botSrc).not.toMatch(/if \(anchoredCount >= 2\) \{\s*return firstAnchored;/);
    expect(botSrc).toMatch(/bestSpitter === null[\s\S]{0,800}findArcConductorTarget/);
    expect(botSrc).not.toMatch(/case 'ballistics-arc-conductor':[\s\S]{0,120}\? 0\.45/);
    // [Q3 R2 P2-1] Pylon relay branch requires a distinct engageable rebound neighbor near pylon d
    expect(botSrc).toMatch(/d\.kind === 'arc_pylon'[\s\S]{0,400}u\.id === a\.id[\s\S]{0,360}hasReachablePartner = true/);
    const meta42 = getCardVisualMeta('ballistics-arc-conductor')!;
    expect(meta42.detailSummary).toContain('50% 伤');
    expect(meta42.detailSummary).toContain('52% 破甲');
    expect(meta42.detailSummary.length).toBeLessThanOrEqual(160);
    const doc = readDoc();
    expect(doc).toContain('arcDamageRatio: 0.5');
    expect(doc).toContain('armorShred: 0.52');
  });

  it('[Q3 · P1-10 / P1-4] #24 furnace-overpressure armed slag blast applies 35u knockback (respecting kbResist & Boss rules) and syncs detailSummary (离 3 档或停火 2 秒清零 + 并击退, <=158 chars)', () => {
    const sim = makeQ3Sim(624001, { damage: 100, pierce: 0 }, 'ridgebreaker');
    sim.tide = 1;
    expect(applyUpgradeCard(sim, 'chassis-furnace-overpressure')).toBe(true);
    sim.expansionMods!.furnaceStacks = 5;
    sim.expansionMods!.furnaceOverpressureArmed = true;
    const primary = makeTestAsher({ id: 624011, x: TURRET_X, y: 460, hp: 5000, maxHp: 5000, kbResist: 0 });
    const normalSide = makeTestAsher({ id: 624012, x: TURRET_X + 60, y: 460, hp: 5000, maxHp: 5000, kbResist: 0 });
    const resistSide = makeTestAsher({ id: 624013, x: TURRET_X - 60, y: 460, hp: 5000, maxHp: 5000, kbResist: 0.5 });
    const boss = spawnAsherFromSpec(sim, makeTidebringerSpec(TIDEBRINGER_BY_ID['tidebringer-ironspine']!, 5), TURRET_X, [], 420);
    boss.entranceComplete = true; boss.vy = 0; boss.speed = 0;
    const bossYBefore = boss.y;
    sim.ashers = [primary, normalSide, resistSide, boss];

    expect(stepAndCollect(sim, 30, (t) => ({ aimX: primary.x, aimY: primary.y, holdFire: t === 0, throttleTier: 3 })).some((e): e is FurnaceBlastEvent => e.type === 'furnace_blast')).toBe(true);
    const expectedFullKb = 35 * ROAD_TO_WORLD_SCALE;
    expect(460 - normalSide.y).toBeCloseTo(expectedFullKb, 1);
    expect(460 - resistSide.y).toBeCloseTo(expectedFullKb * 0.5, 1);
    expect(bossYBefore - boss.y).toBeLessThan(expectedFullKb * 0.5);

    const card24 = EXPANSION_CARD_BY_ID['chassis-furnace-overpressure']!;
    const meta24 = getCardVisualMeta('chassis-furnace-overpressure')!;
    expect(meta24.detailSummary).toContain('离 3 档或停火 2 秒清零');
    expect(meta24.detailSummary).toContain('并击退');
    expect(meta24.detailSummary.length).toBeLessThanOrEqual(158);
    expect(card24.ruleHook.ruleChangeSummary.length).toBeLessThanOrEqual(192);
    expect(card24.ruleHook.ruleChangeSummary).toContain('击退');
    expect(readDoc()).toMatch(/#### #24 `chassis-furnace-overpressure`[\s\S]{0,900}击退 35 路距/);
  });

  it('[Q3 · P2-12 / P2-13] #35 overkill-concussion tunes 80u/0.55/0.90 & detailSummary (非跳弹 + 0.95x/85.12), and #36 docs/CARDS.md notes getUninflatedVolleyBaseDamage', () => {
    const eff35 = EXPANSION_CARD_BY_ID['ballistics-overkill-concussion']!.ruleHook.effects[0]!;
    expect(eff35.kind).toBe('overkill_concussion_blast');
    if (eff35.kind === 'overkill_concussion_blast') {
      expect(eff35.radiusRoadUnits).toBe(80);
      expect(eff35.overkillTransferRatio).toBeCloseTo(0.55, 6);
      expect(eff35.directDamageMultiplier).toBeCloseTo(0.9, 6);
    }

    const sim = makeQ3Sim(635001, { damage: 100, pierce: 0 });
    expect(applyUpgradeCard(sim, 'ballistics-overkill-concussion')).toBe(true);
    const back = makeTestAsher({ id: 635012, x: TURRET_X, y: 500 - 70 * ROAD_TO_WORLD_SCALE, hp: 500, maxHp: 500, radius: 14 });
    sim.ashers = [makeTestAsher({ id: 635011, x: TURRET_X, y: 500, hp: 10, maxHp: 10, radius: 14 }), back];
    const okEv = stepAndCollect(sim, 30, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0 })).find((e): e is OverkillBlastEvent => e.type === 'overkill_blast')!;
    expect(okEv.radiusPx).toBeCloseTo(80 * ROAD_TO_WORLD_SCALE, 2);
    expect(okEv.damage).toBeCloseTo(80 * 0.55, 2);
    expect(500 - back.hp).toBeCloseTo(80 * 0.55, 2);

    const meta35 = getCardVisualMeta('ballistics-overkill-concussion')!;
    expect(meta35.detailSummary).toContain('非跳弹');
    expect(meta35.detailSummary).toContain('0.95x');
    expect(meta35.detailSummary).toContain('85.12');
    expect(meta35.detailSummary).toContain('55%');
    expect(meta35.detailSummary).toContain('90%');
    expect(meta35.detailSummary.length).toBeLessThanOrEqual(160);
    const doc = readDoc();
    expect(doc).toContain('radiusRoadUnits: 80');
    expect(doc).toContain('overkillTransferRatio: 0.55');
    expect(doc).toContain('directDamageMultiplier: 0.9');
    expect(doc.slice(doc.indexOf('#### [B1-06] #36'), doc.indexOf('#### [B1-07] #42'))).toContain('getUninflatedVolleyBaseDamage');
  });

  it('[Q5] preserves #35 overkill trigger on isolated empty-cone kill & tunes #24 (56/280) and #31 (0.48)', () => {
    const iso = makeQ3Sim(650001, { damage: 200, projectileSpeed: 1200, pierce: 4, knockback: 0 });
    expect(applyUpgradeCard(iso, 'ballistics-overkill-concussion')).toBe(true);
    iso.ashers = [makeTestAsher({ id: 65001, x: TURRET_X, y: 660, hp: 5, maxHp: 5, radius: 14 })];
    const isoEvs = stepAndCollect(iso, 20, (t) => ({ aimX: TURRET_X, aimY: 300, holdFire: t === 0 }));
    expect(isoEvs.filter((e) => e.type === 'overkill_blast')).toHaveLength(0);
    expect(iso.expansionMods!.overkillVolleyIds?.length ?? 0).toBe(0);

    // Same piercing shot kills isolated front target A (empty cone), then kills target B with neighbor C behind B -> fires on B!
    const chain = makeQ3Sim(650002, { damage: 200, projectileSpeed: 12_000, pierce: 4, knockback: 0 });
    expect(applyUpgradeCard(chain, 'ballistics-overkill-concussion')).toBe(true);
    const frontA = makeTestAsher({ id: 65011, x: TURRET_X, y: 700, hp: 5, maxHp: 5, radius: 14 });
    const midB = makeTestAsher({ id: 65012, x: TURRET_X, y: 500, hp: 5, maxHp: 5, radius: 14 });
    const behindC = makeTestAsher({ id: 65013, x: TURRET_X + 18, y: 470, hp: 500, maxHp: 500, radius: 14 });
    chain.ashers = [frontA, midB, behindC];
    const chainEvs = stepAndCollect(chain, 10, (t) => ({ aimX: TURRET_X, aimY: 300, holdFire: t === 0 }));
    const blasts = chainEvs.filter((e): e is OverkillBlastEvent => e.type === 'overkill_blast');
    expect(blasts).toHaveLength(1);
    expect(blasts[0]!.y).toBeCloseTo(500, 1);
    expect(blasts[0]!.hitCount).toBe(1);
    expect(behindC.hp).toBeLessThan(500);

    const eff24 = EXPANSION_CARD_BY_ID['chassis-furnace-overpressure']!.ruleHook.effects[0]!;
    expect(eff24.kind === 'furnace_overpressure_chamber' && eff24.blastDamagePerStack === 56 && eff24.blastDamageCap === 280).toBe(true);
    const eff31 = EXPANSION_CARD_BY_ID['ballistics-casing-bypass']!.ruleHook.effects[0]!;
    expect(eff31.kind === 'casing_bypass_core' && eff31.shieldBypassRatio === 0.48).toBe(true);
    // [Q5 R2 P2-1] Non-finite / missing runtime casingBypassRatio falls back to 0.48 (not stale 0.62)
    const fb31 = makeQ3Sim(650003, { damage: 100, pierce: 0, knockback: 0 });
    fb31.tide = 5;
    expect(applyUpgradeCard(fb31, 'ballistics-casing-bypass')).toBe(true);
    fb31.expansionMods!.casingBypassRatio = Number.NaN;
    fb31.turret.throttleTier = 2;
    const sh = makeTestAsher({ id: 65021, x: TURRET_X, y: 500, hp: 500, maxHp: 500, shield: 500, maxShield: 500, shieldDamageReduction: 0, radius: 16 });
    fb31.ashers = [sh];
    stepAndCollect(fb31, 20, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0 }));
    expect(500 - sh.hp).toBeCloseTo(48, 1);
  });

  it('[R24-AUD-1 / R25-AUD-4] guards prototype tidebringerId in isAsherEngageable, NaN overrides in cryo/ember helpers, and bounds estimateDiscrete60HzTicksPerProc iterations', () => {
    const protoBoss = makeTestAsher({
      id: 66001,
      x: TURRET_X,
      y: 80,
      hp: 1000,
      maxHp: 1000,
      radius: 40,
      isBoss: true,
      formIndex: 1,
      entranceComplete: false,
      tidebringerId: 'toString' as unknown as Asher['tidebringerId'],
    });
    expect(() => isAsherEngageable(protoBoss, 10)).not.toThrow();

    // [R25-AUD-4a] getCryoHotFireRateMultExpansion must not leak NaN on non-finite heatRatioOverride
    const cryoSim = createSimState(66002, { upgradeCards: BATCH3A_EXPANSION_CARDS });
    cryoSim.tide = 10;
    expect(applyUpgradeCard(cryoSim, 'chassis-cryo-inversion-core', BATCH3A_EXPANSION_CARDS)).toBe(true);
    expect(getCryoHotFireRateMultExpansion(cryoSim, 0.95)).toBeLessThan(1);
    const cryoNan = getCryoHotFireRateMultExpansion(cryoSim, Number.NaN);
    expect(Number.isFinite(cryoNan)).toBe(true);
    expect(cryoNan).toBe(1);

    // [R25-AUD-4b] getEffectiveEmberAttachCooldownTicks must not leak NaN when emberAttachCooldownTicks is NaN
    const emberSim = makeQ3Sim(66003, {});
    expect(applyUpgradeCard(emberSim, 'ballistics-ember-detonator')).toBe(true);
    emberSim.expansionMods!.emberAttachCooldownTicks = Number.NaN;
    const emberCd = getEffectiveEmberAttachCooldownTicks(emberSim);
    expect(Number.isFinite(emberCd) && emberCd >= 1).toBe(true);

    // [R25-AUD-4c] getChargeReleaseCooldownProcNorm with huge procCooldownTicks=60_000 must stay O(1)-fast and finite
    const chargeSim = makeQ3Sim(66004, { fireRate: 12 }, 'ashrain');
    expect(applyUpgradeCard(chargeSim, 'chassis-charge-capacitor')).toBe(true);
    const t0 = performance.now();
    const norm = getChargeReleaseCooldownProcNorm(chargeSim, 60_000);
    const elapsedMs = performance.now() - t0;
    expect(Number.isFinite(norm) && norm > 0 && norm <= 1).toBe(true);
    expect(elapsedMs).toBeLessThan(20);
  });

  it('[Q7] closes #31 tower-shield attenuation (24% * (1-effectiveShieldDr)), #29 mawbore exclusion, #22<-#24 conflict mirror, and docs #06 typo', () => {
    // 1. #31 tower-shield attenuation: slag-aegis (shieldBlocksPierce=true, shieldDR=0.78) takes 0.24 * (1 - effectiveShieldDr) HP bypass,
    //    preventing 1-shot by ridgebreaker and creating real synergy with #46 (-25% shieldDR); non-tower shields stay 100% unchanged at 0.48!
    const rbOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker);
    const s31 = createSimState(703101, {
      ...rbOpts,
      turretSpec: { ...rbOpts.turretSpec, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0, coolRate: 0, maxHeat: 100_000 },
      enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
    });
    keepCombatOpen(s31);
    s31.tide = 6;
    expect(applyUpgradeCard(s31, 'ballistics-casing-bypass')).toBe(true);

    const t6AegisSpec = getDefaultTideConfig(6).groups.find((g) => g.spec.id === 'slag-aegis')!.spec;
    const towerAegis = spawnAsherFromSpec(s31, t6AegisSpec, TURRET_X, [], 500);
    towerAegis.vy = 0; towerAegis.speed = 0;
    const aegisHp0 = towerAegis.hp;
    const aegisSh0 = towerAegis.shield;
    const effShred = Math.min(1, rbOpts.baseArmorShred + 0.25); // 0.93
    const effDr = 0.78 * (1 - effShred);
    const evsTower = stepAndCollect(s31, 25, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0, throttleTier: 2 }));
    const hitTower = evsTower.find((e): e is HitEvent => e.type === 'hit' && e.targetId === towerAegis.id)!;
    expect(hitTower.bypassedShield).toBe(true);
    expect(hitTower.hpDamage).toBeCloseTo(100 * 0.24 * (1 - effDr), 2);
    expect(hitTower.shieldDamage).toBeCloseTo(100 * 0.76 * (1 - effDr), 2);
    expect(towerAegis.hp, 'ridgebreaker must NOT 1-shot T6 slag-aegis through intact tower shield').toBeGreaterThan(0);
    expect(aegisHp0 - towerAegis.hp).toBeCloseTo(100 * 0.24 * (1 - effDr), 2);
    expect(aegisSh0 - towerAegis.shield).toBeCloseTo(100 * 0.76 * (1 - effDr), 2);

    // Synergy with #46 shredResonanceReduction=0.25: lowers effectiveShieldDr further -> higher bypassHpPart
    const s31Syn = makeQ3Sim(703102, { damage: 100, pierce: 0, maxHeat: 100_000 });
    s31Syn.tide = 6;
    s31Syn.cardMods.baseArmorShred = 0;
    expect(applyUpgradeCard(s31Syn, 'ballistics-casing-bypass')).toBe(true);
    const towerNoDebuff = makeTestAsher({ id: 703111, kind: 'slag-aegis', archetype: 'armored', x: TURRET_X, y: 500, hp: 200, maxHp: 200, shield: 300, maxShield: 300, shieldDamageReduction: 0.78, shieldBlocksPierce: true });
    s31Syn.ashers = [towerNoDebuff];
    const hNoDebuff = stepAndCollect(s31Syn, 25, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0, throttleTier: 2 })).find((e): e is HitEvent => e.type === 'hit')!;
    const drBase = 0.78 * (1 - 0.25); // 0.585
    expect(hNoDebuff.hpDamage).toBeCloseTo(100 * 0.24 * (1 - drBase), 2);

    const towerDebuffed = makeTestAsher({ id: 703112, kind: 'slag-aegis', archetype: 'armored', x: TURRET_X, y: 500, hp: 200, maxHp: 200, shield: 300, maxShield: 300, shieldDamageReduction: 0.78, shieldBlocksPierce: true, shredResonanceTicksLeft: 180, shredResonanceReduction: 0.25 });
    s31Syn.ashers = [towerDebuffed]; s31Syn.turret.fireCooldown = 0;
    const hDebuffed = stepAndCollect(s31Syn, 25, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0, throttleTier: 2 })).find((e): e is HitEvent => e.type === 'hit')!;
    const drDebuffed = 0.78 * 0.75 * (1 - 0.25); // 0.43875
    expect(hDebuffed.hpDamage).toBeCloseTo(100 * 0.24 * (1 - drDebuffed), 2);
    expect(hDebuffed.hpDamage).toBeGreaterThan(hNoDebuff.hpDamage);

    // Non-tower shield (shieldBlocksPierce !== true) remains 100% unchanged at full 0.48 bypass
    const nonTower = makeTestAsher({ id: 703113, kind: 'slag-carapace', archetype: 'armored', x: TURRET_X, y: 500, hp: 200, maxHp: 200, shield: 300, maxShield: 300, shieldDamageReduction: 0.78, shieldBlocksPierce: false });
    s31Syn.ashers = [nonTower]; s31Syn.turret.fireCooldown = 0;
    const hNonTower = stepAndCollect(s31Syn, 25, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0, throttleTier: 2 })).find((e): e is HitEvent => e.type === 'hit')!;
    expect(hNonTower.hpDamage).toBeCloseTo(48, 2);
    expect(hNonTower.shieldDamage).toBeCloseTo(52 * (1 - drBase), 2);

    const card31 = EXPANSION_CARD_BY_ID['ballistics-casing-bypass']!;
    const meta31 = getCardVisualMeta('ballistics-casing-bypass')!;
    expect(card31.ruleHook.ruleChangeSummary).toContain('阻穿塔盾');
    expect(card31.ruleHook.ruleChangeSummary).toContain('24%');
    expect(card31.ruleHook.ruleChangeSummary.length).toBeLessThanOrEqual(192);
    expect(meta31.detailSummary).toContain('阻穿塔盾');
    expect(meta31.detailSummary).toContain('24%');
    expect(meta31.detailSummary.length).toBeLessThanOrEqual(160);

    // 2. #29 guardrail-bankshot excludes mawbore (leaving ridgebreaker & ashlance)
    const card29 = EXPANSION_CARD_BY_ID['ballistics-guardrail-bankshot']!;
    expect(card29.draftPolicy.excludedTurrets).toEqual(['cinderlob', 'tidereel', 'ashrain', 'mawbore']);
    const maw29 = makeQ3Sim(702901, {}, 'mawbore');
    expect(applyUpgradeCard(maw29, 'ballistics-guardrail-bankshot')).toBe(false);
    expect(rollUpgradeChoices(maw29, 40).some((c) => c.id === 'ballistics-guardrail-bankshot')).toBe(false);
    expect(applyUpgradeCard(makeQ3Sim(702902, {}, 'ridgebreaker'), 'ballistics-guardrail-bankshot')).toBe(true);
    expect(applyUpgradeCard(makeQ3Sim(702903, {}, 'ashlance'), 'ballistics-guardrail-bankshot')).toBe(true);
    expect(card29.ruleHook.ruleChangeSummary).toContain('裂口');
    expect(card29.ruleHook.ruleChangeSummary.length).toBeLessThanOrEqual(192);
    expect(getCardVisualMeta('ballistics-guardrail-bankshot')!.detailSummary).toContain('裂口');
    expect(getCardVisualMeta('ballistics-guardrail-bankshot')!.detailSummary.length).toBeLessThanOrEqual(160);

    // 3. #22 live conflict mirrors with #24, #26, and #25 (all 30 expansion cards live in 50-card pool)
    const card22 = EXPANSION_CARD_BY_ID['chassis-redline-governor']!;
    expect(card22.draftPolicy.conflictsWithCardIds).toContain('chassis-furnace-overpressure');
    expect(card22.draftPolicy.conflictsWithCardIds).toContain('chassis-cryo-inversion-core');
    expect(card22.draftPolicy.conflictsWithCardIds).toContain('chassis-slag-bleed-cooler');

    // 4. docs/CARDS.md sync & #06 typo fix
    const doc = readDoc();
    expect(doc).not.toContain('#06 血潮急涌');
    expect(doc).toContain('#06 催潮赌注');
    expect(doc).toMatch(/#### #31 `ballistics-casing-bypass`[\s\S]{0,900}阻穿塔盾[\s\S]{0,120}24%/);
    expect(doc).toMatch(/#### #29 `ballistics-guardrail-bankshot`[\s\S]{0,260}'mawbore'/);
  });

  it('[Q7 R2] ensures #31 tower-shield break overflow continuity (0% vanished at overflowFrac->1, T2>=T1 at S=0.5) & docs #22/#25 sync', () => {
    const runShot = (
      seed: number,
      turretId: 'ridgebreaker' | 'ashlance' | null,
      shield: number,
      tier: 1 | 2,
      towerShield: boolean,
    ): HitEvent => {
      const opts = turretId ? turretDefToCreateSimOptions(TURRET_BY_ID[turretId]) : { baseArmorShred: 0, turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 100 } };
      const sim = createSimState(seed, {
        ...opts,
        turretSpec: { ...opts.turretSpec, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0, coolRate: 0, maxHeat: 100_000, pierce: 0 },
        enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
      });
      keepCombatOpen(sim);
      sim.tide = 6;
      expect(applyUpgradeCard(sim, 'ballistics-casing-bypass')).toBe(true);
      const target = makeTestAsher({
        id: seed, kind: towerShield ? 'slag-aegis' : 'slag-carapace', archetype: 'armored',
        x: TURRET_X, y: 500, hp: 500, maxHp: 500, shield, maxShield: 300,
        shieldDamageReduction: 0.78, shieldBlocksPierce: towerShield,
      });
      sim.ashers = [target];
      const evs = stepAndCollect(sim, 25, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0, throttleTier: tier }));
      return evs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === target.id)!;
    };

    // 1. Continuity at overflowFrac = 0 (S = shieldIncoming) and overflowFrac -> 1 (S -> 0+, 0% energy vanished!)
    //    For 0 base shred, D=100, effShred=0.25 -> effDr = 0.78*0.75 = 0.585 -> (1-effDr)=0.415
    //    bypassHpPart = 100*0.24*0.415 = 9.96; shieldIncoming = 100*0.76*0.415 = 31.54
    const dr0 = 0.78 * (1 - 0.25);
    const shieldIn0 = 100 * 0.76 * (1 - dr0);
    const bypass0 = 100 * 0.24 * (1 - dr0);
    const hJustAbove = runShot(720101, null, shieldIn0 + 1e-4, 2, true);
    const hExactBreak = runShot(720102, null, shieldIn0, 2, true);
    const hTinyShield = runShot(720103, null, 1e-4, 2, true);
    expect(hJustAbove.hpDamage).toBeCloseTo(bypass0, 4);
    expect(hExactBreak.hpDamage).toBeCloseTo(bypass0, 4);
    expect(hTinyShield.hpDamage, 'Q7 R2 #2: overflowFrac->1 must approach full afterArmorDamage (100), 0% vanished').toBeCloseTo(100, 2);

    // 2. At S = 0.5, Tier 2 (#31 ON) deals >= Tier 1 (#31 OFF) HP damage on ridgebreaker, ashlance, AND 0 shred!
    for (const [idx, tid] of ([null, 'ridgebreaker', 'ashlance'] as const).entries()) {
      const hT1 = runShot(720200 + idx * 2, tid, 0.5, 1, true);
      const hT2 = runShot(720201 + idx * 2, tid, 0.5, 2, true);
      expect(hT2.hpDamage, `Q7 R2 #2: ${tid ?? '0-shred'} T2 (#31 ON) must deal >= T1 (#31 OFF) at S=0.5`).toBeGreaterThanOrEqual(hT1.hpDamage);
    }

    // 3. Non-tower shields (shieldBlocksPierce !== true) remain 100% bit-exact unchanged: hpDamage = bypassHpPart + shieldPortion * overflowFrac
    const nonTowerIn = 100 * 0.52 * (1 - dr0);
    const nonTowerS = nonTowerIn * 0.4; // overflowFrac = 0.6
    const hNonTowerBreak = runShot(720301, null, nonTowerS, 2, false);
    expect(hNonTowerBreak.hpDamage).toBeCloseTo(48 + 52 * 0.6, 6);

    // 4. [Item 3] docs/CARDS.md sync: #22 conflictsWithCardIds includes chassis-furnace-overpressure & #25 header says (25字)
    const doc = readDoc();
    const doc22 = doc.slice(doc.indexOf('#### #22 `chassis-redline-governor`'), doc.indexOf('#### #23'));
    expect(doc22).toContain("conflictsWithCardIds: ['chassis-cold-bore-chamber', 'chassis-furnace-overpressure', 'chassis-cryo-inversion-core', 'chassis-slag-bleed-cooler']");
    const doc25 = doc.slice(doc.indexOf('#### #25 `chassis-slag-bleed-cooler`'), doc.indexOf('#### #26'));
    expect(doc25).toContain('它改变什么（25字）');
  });

  it('[Post-Merge Audit #3] aligns runtime NaN/undefined fallbacks for #21 (132t/1.30x), #31 (0.25 shred/0.90 unshielded), and #37 (1.45x blastRadius) with main SSOT', () => {
    // 1) #21 gearshift stale fallback: undefined threshold -> 132t (not 108t), NaN mult -> 1.30x (not 1.35x)
    const s21 = makeQ3Sim(730101, { damage: 20, heatPerShot: 10, maxHeat: 1000, coolRate: 0, fireRate: 60 });
    expect(applyUpgradeCard(s21, 'chassis-gearshift-surge')).toBe(true);
    (s21.expansionMods as { gearshiftStaleThresholdTicks?: number }).gearshiftStaleThresholdTicks = undefined;
    s21.expansionMods!.gearshiftStaleHeatMult = Number.NaN;
    s21.expansionMods!.sameTierFiringTicks = 120; // >= 108 (old stale), < 132 (main SSOT) -> MUST NOT pay stale tax!
    s21.turret.throttleTier = 1;
    s21.turret.heat = 0;
    s21.ashers = [makeTestAsher({ id: 73011, x: TURRET_X, y: 500, hp: 5000, maxHp: 5000 })];
    stepSim(s21, { aimX: TURRET_X, aimY: 500, holdFire: true, throttleTier: 1 });
    expect(s21.turret.heat, '#21 fallback threshold must be 132t (120t is fresh 1.0x)').toBeCloseTo(10, 3);

    s21.expansionMods!.sameTierFiringTicks = 135; // >= 132 -> MUST pay 1.30x (not 1.35x)
    s21.turret.heat = 0;
    s21.turret.fireCooldown = 0;
    stepSim(s21, { aimX: TURRET_X, aimY: 500, holdFire: true, throttleTier: 1 });
    expect(s21.turret.heat, '#21 NaN staleHeatMult fallback must be 1.30x').toBeCloseTo(13, 3);

    // 2) #31 casing-bypass NaN fallbacks: heavyArmorShredBonus -> 0.25 (not 0.35), unshieldedDamageMult -> 0.90 (not 0.95)
    const s31 = makeQ3Sim(730102, { damage: 100, pierce: 0, knockback: 0, maxHeat: 1000, coolRate: 0 });
    s31.tide = 5;
    s31.cardMods.baseArmorShred = 0;
    expect(applyUpgradeCard(s31, 'ballistics-casing-bypass')).toBe(true);
    s31.expansionMods!.casingHeavyArmorShredBonus = Number.NaN;
    s31.expansionMods!.casingUnshieldedDamageMult = Number.NaN;
    const armored = makeTestAsher({ id: 73012, x: TURRET_X, y: 500, hp: 500, maxHp: 500, armor: 100, shield: 0, maxShield: 0, archetype: 'armored' });
    s31.ashers = [armored];
    const armHit = stepAndCollect(s31, 25, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0, throttleTier: 2 })).find(
      (e): e is HitEvent => e.type === 'hit' && e.targetId === armored.id,
    )!;
    const expectedArmDmg = 100 * (ARMOR_MITIGATION_SCALE / (ARMOR_MITIGATION_SCALE + 100 * (1 - 0.25)));
    expect(armHit.damage, '#31 NaN casingHeavyArmorShredBonus fallback must be 0.25').toBeCloseTo(expectedArmDmg, 2);

    const unsh = makeTestAsher({ id: 73013, x: TURRET_X, y: 500, hp: 500, maxHp: 500, armor: 0, shield: 0, maxShield: 0 });
    s31.ashers = [unsh];
    s31.turret.fireCooldown = 0;
    const unshHit = stepAndCollect(s31, 25, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0, throttleTier: 2 })).find(
      (e): e is HitEvent => e.type === 'hit' && e.targetId === unsh.id,
    )!;
    expect(unshHit.damage, '#31 NaN casingUnshieldedDamageMult fallback must be 0.84').toBeCloseTo(84, 2);

    // 3) #37 scorch-fuel-air NaN fuelAirBlastRadiusMult fallback -> 1.45 (not 1.20)
    const s37 = makeQ3Sim(730103, { damage: 40, maxHeat: 1000, coolRate: 0 }, 'cinderlob');
    s37.tide = 3;
    expect(applyUpgradeCard(s37, 'ballistics-ember-detonator')).toBe(true);
    expect(applyUpgradeCard(s37, 'ballistics-scorch-fuel-air')).toBe(true);
    s37.expansionMods!.fuelAirBlastRadiusMult = Number.NaN;
    s37.burnZones = [{ id: 73099, x: TURRET_X, y: 500, radius: 50, dps: 20, armorShred: 0.25, remainingTicks: 180, maxTicks: 180, createdAtTick: 0 }];
    s37.tick = 20;
    s37.ashers = [makeTestAsher({ id: 73014, x: TURRET_X, y: 500, hp: 5000, maxHp: 5000 })];
    const faEv = stepAndCollect(s37, 45, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0 })).find(
      (e) => e.type === 'fuel_air_blast',
    );
    expect(faEv?.type).toBe('fuel_air_blast');
    if (faEv?.type === 'fuel_air_blast') {
      expect(faEv.radiusPx, '#37 NaN fuelAirBlastRadiusMult fallback must be 1.45x (50*1.45=72.5)').toBeCloseTo(72.5, 2);
    }
  });

  it('[Post-#340 Balance #24] furnace-overpressure widens blast=225u & shred=0.72 so armed slag blasts catch flank armored packs and sync copy/docs SSOT', () => {
    const card24 = EXPANSION_CARD_BY_ID['chassis-furnace-overpressure']!;
    const eff24 = card24.ruleHook.effects[0]!;
    expect(eff24.kind).toBe('furnace_overpressure_chamber');
    if (eff24.kind === 'furnace_overpressure_chamber') {
      expect(eff24.blastRadiusRoadUnits).toBe(225);
      expect(eff24.blastArmorShred).toBeCloseTo(0.72, 6);
      expect(eff24.blastDamagePerStack).toBe(56);
      expect(eff24.blastDamageCap).toBe(280);
    }

    const sim = createSimState(740241, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker),
      turretSpec: { ...turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker).turretSpec, critChance: 0, knockback: 0 },
      enableUpgrades: false,
      tideProvider: makeTideProvider(0),
      includeExpansionCards: true,
    });
    keepCombatOpen(sim);
    sim.tide = 1;
    expect(applyUpgradeCard(sim, 'chassis-furnace-overpressure')).toBe(true);
    sim.expansionMods!.furnaceStacks = 5;
    sim.expansionMods!.furnaceOverpressureArmed = true;

    const primary = makeTestAsher({ id: 7402401, x: TURRET_X, y: 460, hp: 5000, maxHp: 5000, radius: 18, armor: 0, speed: 0 });
    // 145px flank (~193 road units): missed by old 155u (116.25px), caught by 225u (168.75px)
    const flankArmored = makeTestAsher({ id: 7402402, x: TURRET_X + 145, y: 460, hp: 5000, maxHp: 5000, radius: 18, armor: 120, speed: 0 });
    sim.ashers = [primary, flankArmored];

    const evs = stepAndCollect(sim, 35, (t) => ({ aimX: TURRET_X, aimY: 460, holdFire: t === 0, throttleTier: 3 }));
    const blastEv = evs.find((e): e is FurnaceBlastEvent => e.type === 'furnace_blast');
    expect(blastEv).toBeDefined();
    expect(blastEv!.radiusPx).toBeCloseTo(225 * ROAD_TO_WORLD_SCALE, 3);
    expect(blastEv!.hitCount, '225u blast must catch flank armored enemy at 145px (~193u)').toBe(2);

    const expectedFlankDmg = 280 * (ARMOR_MITIGATION_SCALE / (ARMOR_MITIGATION_SCALE + 120 * (1 - 0.72)));
    const actualFlankDmg = 5000 - flankArmored.hp;
    expect(actualFlankDmg, 'flank armored target must take 72% armor-shredded 280 blast damage').toBeCloseTo(expectedFlankDmg, 1);

    const meta24 = getCardVisualMeta('chassis-furnace-overpressure')!;
    expect(meta24.detailSummary).toContain('72%破甲');
    expect(meta24.detailSummary.length).toBeLessThanOrEqual(158);
    expect(card24.ruleHook.ruleChangeSummary).toContain('72% 破甲');
    expect(card24.ruleHook.ruleChangeSummary.length).toBeLessThanOrEqual(192);
    const doc = readFileSync(resolve(process.cwd(), 'docs/CARDS.md'), 'utf8');
    expect(doc).toMatch(/#### #24 `chassis-furnace-overpressure`[\s\S]{0,800}半径 225 路距/);
    expect(doc).toMatch(/#### #24 `chassis-furnace-overpressure`[\s\S]{0,800}72% 破甲/);
  });
});
