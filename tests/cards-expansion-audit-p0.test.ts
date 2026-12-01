import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  EXPANSION_CARD_BY_ID,
  getActiveSynergyPartners,
  getCardVisualMeta,
} from '../src/data/cardsExpansion.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import {
  applyUpgradeCard,
  createDefaultCardModifiers,
  createSimState,
  DEFAULT_ASHER_SPEC,
  DEFAULT_TURRET_SPEC,
  DEFENSE_LINE_Y,
  getDefaultTideConfig,
  getEffectiveTurretBlastRadius,
  getThrottleTierSpec,
  hashSimState,
  onBeginTideExpansion,
  rollUpgradeChoices,
  stepSim,
  TURRET_X,
  TURRET_Y,
  turretDefToCreateSimOptions,
  type ArcChainEvent,
  type Asher,
  type EmberDetonateEvent,
  type FuelAirBlastEvent,
  type HitEvent,
  type SimEvent,
  type SimInput,
  type SimState,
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

    // Regular unshielded crawler: Tier 1 first hit takes 0.94x (94); Tier 2 (conditionActive) takes full 100!
    sim.ashers = [makeTestAsher({ id: 104, x: TURRET_X, y: 500, hp: 500, maxHp: 500 })];
    sim.turret.fireCooldown = 0;
    const lowHit = stepAndCollect(sim, 25, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0, throttleTier: 1 }))
      .find((e): e is HitEvent => e.type === 'hit' && e.targetId === 104)!;
    expect(lowHit.damage).toBeCloseTo(94, 2);

    sim.turret.fireCooldown = 0;
    const highHit = stepAndCollect(sim, 25, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0, throttleTier: 2 }))
      .find((e): e is HitEvent => e.type === 'hit' && e.targetId === 104)!;
    expect(highHit.damage).toBeCloseTo(100, 2);

    const card31 = EXPANSION_CARD_BY_ID['ballistics-casing-bypass']!;
    const meta31 = getCardVisualMeta('ballistics-casing-bypass')!;
    expect(card31.oneLiner.length).toBeLessThanOrEqual(28);
    expect(card31.oneLiner).toContain('禁碎盾联动');
    expect(meta31.cardSummary).toContain('禁碎盾联动');
    expect(/\d/.test(meta31.cardSummary)).toBe(false);
  });

  it('[P0-2] #49/#50 + #16: drafting #49/#50 preserves newly drafted shield across same-tick beginTide(), #16 keeps 36 cross-tide retention, solo #49/#50 stay 24, and docs/CARDS.md fixed', () => {
    const setupDraftWith16 = (seed: number, cardId: 'survival-aegis-discharge' | 'survival-kinetic-bulwark-slam') => {
      const sim = createSimState(seed, { enableUpgrades: true, totalTides: 5, tideProvider: makeTideProvider(1), includeExpansionCards: true });
      sim.tide = 3;
      expect(applyUpgradeCard(sim, 'survival-emergency-purge-shield')).toBe(true);
      sim.cardMods.ventBarrierHp = 36;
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

    const sim49 = setupDraftWith16(8201, 'survival-aegis-discharge');
    expect(sim49.cardMods.ventBarrierMax).toBe(48);
    expect(sim49.cardMods.ventBarrierHp).toBe(48); // 36 + 14 clamped to 48, NOT eaten to 24!
    onBeginTideExpansion(sim49, []);
    expect(sim49.cardMods.ventBarrierHp).toBe(36); // #16 36 retention preserved!

    const sim50 = setupDraftWith16(8202, 'survival-kinetic-bulwark-slam');
    expect(sim50.cardMods.ventBarrierMax).toBe(48);
    expect(sim50.cardMods.ventBarrierHp).toBe(48); // 36 + 16 clamped to 48, symmetric with #49!
    onBeginTideExpansion(sim50, []);
    expect(sim50.cardMods.ventBarrierHp).toBe(36);

    // #49 <-> #50 pick-order symmetry (both orders yield exact 26 shield: 14 + 12!)
    const symA = createSimState(8204, { enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true });
    const symB = createSimState(8204, { enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true });
    keepCombatOpen(symA);
    keepCombatOpen(symB);
    symA.tide = 2;
    symB.tide = 2;
    expect(applyUpgradeCard(symA, 'survival-aegis-discharge')).toBe(true);
    expect(applyUpgradeCard(symA, 'survival-kinetic-bulwark-slam')).toBe(true);
    expect(applyUpgradeCard(symB, 'survival-kinetic-bulwark-slam')).toBe(true);
    expect(applyUpgradeCard(symB, 'survival-aegis-discharge')).toBe(true);
    expect(symA.cardMods.ventBarrierHp).toBe(26);
    expect(symB.cardMods.ventBarrierHp).toBe(26);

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

  it('[P0-3] #43 pain-shackle: multi-pellet mawbore & 6-pierce ashlance CANNOT bypass 9-tick (0.15s) transfer cooldown via link recreation, and hashes conditionally', () => {
    const mawOpts = turretDefToCreateSimOptions(TURRET_BY_ID.mawbore);
    const mawSim = createSimState(8301, {
      ...mawOpts, turretSpec: { ...mawOpts.turretSpec, damage: 40, critChance: 0, knockback: 0, coolRate: 0, maxHeat: 10_000 },
      enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
    });
    keepCombatOpen(mawSim);
    expect(applyUpgradeCard(mawSim, 'ballistics-pain-shackle')).toBe(true);
    mawSim.ashers.push(
      makeTestAsher({ id: 301, x: TURRET_X - 24, y: 740, radius: 18, hp: 5000, maxHp: 5000 }),
      makeTestAsher({ id: 302, x: TURRET_X, y: 740, radius: 18, hp: 5000, maxHp: 5000 }),
      makeTestAsher({ id: 303, x: TURRET_X + 24, y: 740, radius: 18, hp: 5000, maxHp: 5000 }),
    );
    const mawShackles = stepAndCollect(mawSim, 8, (t) => ({ aimX: TURRET_X, aimY: 740, holdFire: t === 0 }))
      .filter((e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'shackle');
    expect(mawShackles.length).toBe(1);

    const lanceOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ashlance);
    const lanceSim = createSimState(8302, {
      ...lanceOpts, turretSpec: { ...lanceOpts.turretSpec, damage: 100, pierce: 6, projectileSpeed: 18000, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0, coolRate: 0, maxHeat: 10_000 },
      enableUpgrades: false, tideProvider: makeTideProvider(0), includeExpansionCards: true,
    });
    keepCombatOpen(lanceSim);
    expect(applyUpgradeCard(lanceSim, 'ballistics-pain-shackle')).toBe(true);
    const col: Asher[] = [];
    for (let i = 0; i < 6; i += 1) {
      col.push(makeTestAsher({ id: 310 + i, x: TURRET_X, y: TURRET_Y - 60 - i * 32, hp: i === 0 ? 120 : 5000, maxHp: 5000 }));
    }
    lanceSim.ashers.push(...col);
    const pierceShackles = stepSim(lanceSim, { aimX: TURRET_X, aimY: 200, holdFire: true })
      .filter((e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'shackle');
    expect(pierceShackles.length).toBe(1);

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
    expect(sim.turret.spec.heatPerShot).toBeCloseTo(DEFAULT_TURRET_SPEC.heatPerShot * 1.08, 4);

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

    // Next tick (< 15 ticks): zone detonates, but victim takes ZERO fuel-air damage!
    sim.turret.fireCooldown = 0;
    const ev2 = stepSim(sim, { aimX: victim.x, aimY: victim.y, holdFire: true });
    expect(ev2.some((e): e is FuelAirBlastEvent => e.type === 'fuel_air_blast')).toBe(true);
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

  it('[P1-9] #42 arc-conductor & #56 arc-pylon (pulse + relay) pass shrapnelDepth=1 blocking 2-layer #10 shrapnel cascade', () => {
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
    expect(c42.hp).toBeLessThanOrEqual(0);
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
    expect(c56.hp).toBeLessThanOrEqual(0);
    expect(d56.hp).toBe(200);

    sim56.deployables[0]!.actionCooldownTicks = 999;
    sim56.deployables[0]!.relayCooldownTicks = 0;
    sim56.expansionMods!.pylonGlobalRelayCooldownTicks = 0;
    sim56.turret.fireCooldown = 0;
    const br = makeTestAsher({ id: 522, x: TURRET_X + 75, y: 480, hp: 5, maxHp: 200 });
    const cr = makeTestAsher({ id: 523, x: TURRET_X + 123, y: 480, hp: 5, maxHp: 200 });
    const dr = makeTestAsher({ id: 524, x: TURRET_X + 171, y: 480, hp: 200, maxHp: 200 });
    sim56.ashers = [br, cr, dr];
    stepAndCollect(sim56, 40, (t) => ({ aimX: TURRET_X, aimY: 480, holdFire: t === 0 }));
    expect(br.hp).toBeLessThanOrEqual(0);
    expect(cr.hp).toBeLessThanOrEqual(0);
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

    expect(getCardVisualMeta('ballistics-ricochet-edge')!.detailSummary).not.toContain('继承特效');
    expect(getCardVisualMeta('survival-reactive-counterbarrage')!.detailSummary).toContain('68% 伤、0.7 秒冷却');
    expect(getCardVisualMeta('survival-emergency-purge-shield')!.detailSummary).toContain('每潮限触发 1 次');
    expect(getCardVisualMeta('tide-split-harvest')!.detailSummary).toContain('换潮重置');
    expect(getCardVisualMeta('chassis-shoulder-autocannon')!.detailSummary).toContain('仅 1–3 档');
    expect(getCardVisualMeta('chassis-shoulder-autocannon')!.detailSummary).toContain('10 伤、30% 破甲');
    expect(getCardVisualMeta('ballistics-gravity-tether')!.detailSummary).toContain('直伤与焦区降为 96%');
    // All 15 expansion cardSummary strings must be strictly digit-free & <=28 chars (0 portrait orphans at 14px & 13px)
    for (const card of Object.values(EXPANSION_CARD_BY_ID)) {
      const m = getCardVisualMeta(card.id)!;
      expect(/\d/.test(m.cardSummary), `${card.id} cardSummary must not contain digits`).toBe(false);
      expect(m.cardSummary.length, `${card.id} cardSummary must be <= 28 chars`).toBeLessThanOrEqual(28);
    }
    expect(getCardVisualMeta('ballistics-ember-detonator')!.detailSummary).toContain('每枚 3+14% 基伤、同目标重爆衰减');
    expect(getCardVisualMeta('ballistics-scorch-fuel-air')!.detailSummary).toContain('同目标 0.25 秒受爆间隔');

    expect(Object.keys(createDefaultCardModifiers())).toHaveLength(96);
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
    expect(applyUpgradeCard(t20, 'survival-kinetic-bulwark-slam')).toBe(true);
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
    expect(maxRebuiltSeen).toBeLessThanOrEqual(16);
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

  it('[LIVE-3 | P1] #37 removes mortar radius nerf & documents cap, #55 scales sentry dmg with tuning/active bonuses & 0.94x FR, #50 trims start shield to 12 & adds close-kill +2 rebuild (<=16/tide)', () => {
    // 1. #37 scorch-fuel-air
    const card37 = EXPANSION_CARD_BY_ID['ballistics-scorch-fuel-air']!;
    const eff37 = card37.ruleHook.effects[0]!;
    expect(eff37.kind).toBe('scorch_fuel_air_blast');
    if (eff37.kind === 'scorch_fuel_air_blast') {
      expect(eff37.mortarBlastRadiusMultiplier).toBe(0.95);
      expect(eff37.remainingBurnDamageRatio).toBe(1.65);
      expect(eff37.flatBonusDamage).toBe(34);
    }
    expect(getCardVisualMeta('ballistics-scorch-fuel-air')!.detailSummary).toContain('伤上限 45–110');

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
      expect(eff50.tideStartShield).toBe(12);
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
    expect(sim50.cardMods.ventBarrierHp).toBe(12);
    sim50.cardMods.ventBarrierHp = 0;

    // Far kill (y = DEFENSE_LINE_Y - 180 = 640 < 655) restores 0 shield
    sim50.ashers = [makeTestAsher({ id: 9320, x: TURRET_X, y: DEFENSE_LINE_Y - 180, hp: 10, maxHp: 10 })];
    stepAndCollect(sim50, 10, (t) => ({ aimX: TURRET_X, aimY: DEFENSE_LINE_Y - 180, holdFire: t === 0 }));
    expect(sim50.cardMods.ventBarrierHp).toBe(0);

    // 9 close kills (y = DEFENSE_LINE_Y - 165 = 655) restore +2 each up to 16/tide hard cap!
    for (let k = 0; k < 9; k += 1) {
      sim50.ashers = [makeTestAsher({ id: 9330 + k, x: TURRET_X, y: DEFENSE_LINE_Y - 165, hp: 10, maxHp: 10 })];
      sim50.turret.fireCooldown = 0;
      stepAndCollect(sim50, 5, (t) => ({ aimX: TURRET_X, aimY: DEFENSE_LINE_Y - 165, holdFire: t === 0 }));
    }
    expect(sim50.cardMods.ventBarrierHp).toBe(16);
    expect((sim50.expansionMods as unknown as { bulwarkRebuiltInTide?: number }).bulwarkRebuiltInTide).toBe(16);
    const hReb16 = hashSimState(sim50);
    (sim50.expansionMods as unknown as { bulwarkRebuiltInTide?: number }).bulwarkRebuiltInTide = 0;
    const hReb0 = hashSimState(sim50);
    (sim50.expansionMods as unknown as { bulwarkRebuiltInTide?: number }).bulwarkRebuiltInTide = undefined;
    expect(hashSimState(sim50)).toBe(hReb0);
    expect(hReb16).not.toBe(hReb0);
    (sim50.expansionMods as unknown as { bulwarkRebuiltInTide?: number }).bulwarkRebuiltInTide = 16;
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
