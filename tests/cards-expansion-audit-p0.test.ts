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
  type BulwarkSlamEvent,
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

    // 9 close kills (y = DEFENSE_LINE_Y - 165 = 655) restore +2 each up to 12/tide hard cap!
    for (let k = 0; k < 9; k += 1) {
      sim50.ashers = [makeTestAsher({ id: 9330 + k, x: TURRET_X, y: DEFENSE_LINE_Y - 165, hp: 10, maxHp: 10 })];
      sim50.turret.fireCooldown = 0;
      stepAndCollect(sim50, 5, (t) => ({ aimX: TURRET_X, aimY: DEFENSE_LINE_Y - 165, holdFire: t === 0 }));
    }
    expect(sim50.cardMods.ventBarrierHp).toBe(12);
    expect((sim50.expansionMods as unknown as { bulwarkRebuiltInTide?: number }).bulwarkRebuiltInTide).toBe(12);
    const hReb12 = hashSimState(sim50);
    (sim50.expansionMods as unknown as { bulwarkRebuiltInTide?: number }).bulwarkRebuiltInTide = 0;
    const hReb0 = hashSimState(sim50);
    (sim50.expansionMods as unknown as { bulwarkRebuiltInTide?: number }).bulwarkRebuiltInTide = undefined;
    expect(hashSimState(sim50)).toBe(hReb0);
    expect(hReb12).not.toBe(hReb0);
    (sim50.expansionMods as unknown as { bulwarkRebuiltInTide?: number }).bulwarkRebuiltInTide = 12;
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
  it('[P0-1a & P0-1b & P2-1] #50 bulwark_slam own kills cannot refund barrier, cap is 12/tide, cooldown shatter clears bulwarkAbsorbedAccum, ruleChangeSummary <= 192', () => {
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

    // P0-1b: shattering barrier while bulwarkCooldownTicks > 0 MUST clear bulwarkAbsorbedAccum = 0
    sim.cardMods.ventBarrierHp = 14;
    sim.expansionMods!.bulwarkCooldownTicks = 60;
    sim.expansionMods!.bulwarkAbsorbedAccum = 0;
    sim.ashers = [
      makeTestAsher({ id: 9514, x: TURRET_X, y: DEFENSE_LINE_Y - 1, vy: 120, speed: 120, contactDamage: 14, hp: 500, maxHp: 500 }),
    ];
    const cdEvs = stepSim(sim, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(cdEvs.some((e) => e.type === 'bulwark_slam')).toBe(false);
    expect(sim.cardMods.ventBarrierHp).toBe(0);
    expect(sim.expansionMods!.bulwarkAbsorbedAccum).toBe(0);
    // After cooldown expires, rebuilding +2 barrier and absorbing 2 dmg MUST NOT trigger a slam off stale damage
    sim.expansionMods!.bulwarkCooldownTicks = 0;
    sim.cardMods.ventBarrierHp = 2;
    sim.ashers = [
      makeTestAsher({ id: 9515, x: TURRET_X, y: DEFENSE_LINE_Y - 1, vy: 120, speed: 120, contactDamage: 2, hp: 500, maxHp: 500 }),
    ];
    expect(stepSim(sim, { aimX: TURRET_X, aimY: 200, holdFire: false }).some((e) => e.type === 'bulwark_slam')).toBe(false);

    // Cap = 12/tide, ruleChangeSummary <= 192 chars, P2-1 engine fallback == 12
    const card50 = EXPANSION_CARD_BY_ID['survival-kinetic-bulwark-slam']!;
    const meta50 = getCardVisualMeta('survival-kinetic-bulwark-slam')!;
    expect(card50.ruleHook.ruleChangeSummary).toContain('单潮上限 12');
    expect(meta50.detailSummary).toContain('单潮上限 12');
    for (const card of Object.values(EXPANSION_CARD_BY_ID)) {
      expect(card.ruleHook.ruleChangeSummary.length, `${card.id} <= 192`).toBeLessThanOrEqual(192);
    }
    const engineSrc = readFileSync(resolve(process.cwd(), 'src/sim/engine.ts'), 'utf8');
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

  it('[P0-3] #10 shrapnel: secondary expansion AoE/proc kills (#23/#35/#36/#37/#42/#43/#50/#55/#56) pass shrapnelDepth=2 (0 cascade) while primary kill still triggers #10', () => {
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

    // #35 overkill_blast kill -> 0 shrapnel
    const s35 = makeBase10(9602, 160);
    expect(applyUpgradeCard(s35, 'ballistics-overkill-concussion')).toBe(true);
    const oA = makeTestAsher({ id: 9621, x: TURRET_X, y: 600, hp: 10, maxHp: 10 });
    const oB = makeTestAsher({ id: 9622, x: TURRET_X, y: 544, hp: 10, maxHp: 400 });
    const oC = makeTestAsher({ id: 9623, x: TURRET_X + 44, y: 544, hp: 200, maxHp: 200 });
    s35.ashers.push(oA, oB, oC);
    stepAndCollect(s35, 10, (t) => ({ aimX: oA.x, aimY: oA.y, holdFire: t === 0 }));
    expect(oB.hp).toBe(0);
    expect(oC.hp).toBe(200);

    // #36 ember_detonate kill -> 0 shrapnel
    const s36 = makeBase10(9603);
    expect(applyUpgradeCard(s36, 'ballistics-ember-detonator')).toBe(true);
    const eA = makeTestAsher({ id: 9631, x: TURRET_X, y: 480, hp: 500, maxHp: 500, emberChargeCount: 2, emberChargeTicksLeft: 300 });
    const eB = makeTestAsher({ id: 9632, x: TURRET_X + 45, y: 480, hp: 5, maxHp: 200 });
    const eC = makeTestAsher({ id: 9633, x: TURRET_X + 93, y: 480, hp: 200, maxHp: 200 });
    s36.ashers.push(eA, eB, eC);
    s36.expansionMods!.globalEmberChargeCount = 2;
    stepAndCollect(s36, 30, { aimX: TURRET_X, aimY: 480, holdFire: false });
    expect(eB.hp).toBe(0);
    expect(eC.hp).toBe(200);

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
    const b50 = makeTestAsher({ id: 9671, x: TURRET_X, y: DEFENSE_LINE_Y - 230, hp: 10, maxHp: 200 });
    const c50 = makeTestAsher({ id: 9672, x: TURRET_X, y: DEFENSE_LINE_Y - 275, hp: 200, maxHp: 200 });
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
    const c55 = makeTestAsher({ id: 9682, x: 135, y: 740, hp: 200, maxHp: 200 });
    s55.ashers.push(b55, c55);
    stepAndCollect(s55, 25, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(b55.hp).toBe(0);
    expect(c55.hp).toBe(200);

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
    expect(applyUpgradeCard(sim, 'ballistics-pain-shackle')).toBe(true);

    // Unlinked solo Boss suffers 0.94x direct damage tradeoff
    const soloBoss = makeTestAsher({ id: 9705, x: TURRET_X, y: 500, hp: 5000, maxHp: 5000, armor: 0, isBoss: true, entranceComplete: true });
    sim.ashers.push(soloBoss);
    stepAndCollect(sim, 5, (t) => ({ aimX: soloBoss.x, aimY: soloBoss.y, holdFire: t === 0 }));
    expect(5000 - soloBoss.hp).toBeCloseTo(94, 2);

    // Linked transfer uses 40% ratio & 50% armor shred (NOT 100%): vs armor=200 (ARMOR_MITIGATION_SCALE=50) -> 94*0.4 * 50/(50+100) = 12.53
    const a = makeTestAsher({ id: 9711, x: TURRET_X - 40, y: 500, hp: 5000, maxHp: 5000, armor: 200 });
    const b = makeTestAsher({ id: 9712, x: TURRET_X + 40, y: 500, hp: 5000, maxHp: 5000, armor: 0 });
    sim.ashers = [a, b];
    sim.painShackles = [{ id: 9719, aId: a.id, bId: b.id, remainingTicks: 300, maxTicks: 300 }];
    const heatBefore = sim.turret.heat;
    sim.turret.fireCooldown = 0;
    stepAndCollect(sim, 5, (t) => ({ aimX: b.x, aimY: b.y, holdFire: t === 0 }));
    expect(5000 - a.hp).toBeCloseTo(94 * 0.4 * (50 / (50 + 200 * (1 - 0.5))), 2);
    expect(sim.turret.heat - heatBefore).toBeCloseTo(11.2, 2);
    expect(getCardVisualMeta('ballistics-pain-shackle')!.detailSummary).toContain('50% 破甲');
    expect(getCardVisualMeta('ballistics-pain-shackle')!.detailSummary).toContain('94%');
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
    // Shot 1 = odd (shotsFired 0 -> 1); Shot 2 = even (1.15x dmg, armorShredMult = 0) at Tier 2 (#31 active!)
    sim.turret.shotsFired = 1;
    const evs = stepAndCollect(sim, 5, (t) => ({ aimX: armored.x, aimY: armored.y, holdFire: t === 0, throttleTier: 2 }));
    const hit = evs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === armored.id)!;
    // Even shot raw damage = 100 * 1.15 = 115; with armorShred=0 vs armor=200 (scale=50) -> 115 * 50/250 = 23 (NOT 115 * 50/200 = 28.75!)
    expect(hit.damage).toBeCloseTo(115 * (50 / 250), 2);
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
