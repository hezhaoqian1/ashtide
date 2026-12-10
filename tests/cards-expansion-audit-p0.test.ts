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
  checkMortarFuelAirDetonationExpansion,
  countEligibleUpgrades,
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
  type MortarDetonateEvent,
  type Projectile,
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
    // Same-tick multi-pellet link creation starts with 9-tick cooldown (0 same-tick self-transfer),
    // and once a link already exists, a volley still fires <= 1 transfer within 9 ticks
    const mawShackles = stepAndCollect(mawSim, 8, (t) => ({ aimX: TURRET_X, aimY: 740, holdFire: t === 0 }))
      .filter((e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'shackle');
    expect(mawShackles.length).toBe(0);
    // Advance past 9-tick cooldown and fire again: still <= 1 transfer across the entire 5-pellet volley
    stepAndCollect(mawSim, 10, { aimX: TURRET_X, aimY: 740, holdFire: false });
    mawSim.turret.fireCooldown = 0;
    const mawShackles2 = stepAndCollect(mawSim, 8, (t) => ({ aimX: TURRET_X, aimY: 740, holdFire: t === 0 }))
      .filter((e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'shackle');
    expect(mawShackles2.length).toBe(1);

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

    // Next tick (< 15 ticks): sole victim is in ICD -> Zone 2 is preserved (NO blank 0-hit detonation!) and victim takes only direct hit
    sim.turret.fireCooldown = 0;
    const ev2 = stepSim(sim, { aimX: victim.x, aimY: victim.y, holdFire: true });
    expect(ev2.some((e): e is FuelAirBlastEvent => e.type === 'fuel_air_blast')).toBe(false);
    expect(sim.burnZones.length).toBe(2);
    expect(ev2.filter((e): e is HitEvent => e.type === 'hit' && e.targetId === victim.id).length).toBe(1);
    expect(hpAfter1 - victim.hp).toBeLessThan(90);

    // Still < 15 ticks, WITH an off-ICD bystander inside blast radius -> Zone 2 DOES detonate (hitting bystander),
    // yet victim STILL takes ZERO fuel-air damage under its 15-tick per-target ICD!
    const hpAfter2 = victim.hp;
    const offIcdBystander = makeTestAsher({ id: 402, x: victim.x + 40, y: victim.y, hp: 5000, maxHp: 5000 });
    sim.ashers.push(offIcdBystander);
    sim.turret.fireCooldown = 0;
    const ev2b = stepSim(sim, { aimX: victim.x, aimY: victim.y, holdFire: true });
    const fa2b = ev2b.find((e): e is FuelAirBlastEvent => e.type === 'fuel_air_blast');
    expect(fa2b).toBeDefined();
    expect(fa2b!.hitCount).toBe(1);
    expect(offIcdBystander.hp).toBeLessThan(5000);
    expect(ev2b.filter((e): e is HitEvent => e.type === 'hit' && e.targetId === victim.id).length).toBe(1);
    expect(hpAfter2 - victim.hp).toBeLessThan(90);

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
    expect(rollUpgradeChoices(sim17First, 40).some((c) => c.id === 'ballistics-casing-bypass')).toBe(true);
    const eligibleBefore17 = countEligibleUpgrades(sim17First);
    expect(applyUpgradeCard(sim17First, 'tide-armor-salvage-bounty')).toBe(true);
    // Applying #17 removes BOTH #17 and conflicting #31 from eligible pool
    expect(countEligibleUpgrades(sim17First)).toBe(eligibleBefore17 - 2);
    expect(rollUpgradeChoices(sim17First, 40).some((c) => c.id === 'ballistics-casing-bypass')).toBe(false);
    expect(applyUpgradeCard(sim17First, 'ballistics-casing-bypass')).toBe(false);

    // Direction B: owning #31 blocks #17 from draft pool, eligible count, and applyUpgradeCard
    const sim31First = createSimState(9802, {
      enableUpgrades: false,
      tideProvider: makeTideProvider(0),
      includeExpansionCards: true,
    });
    sim31First.tide = 5;
    expect(rollUpgradeChoices(sim31First, 40).some((c) => c.id === 'tide-armor-salvage-bounty')).toBe(true);
    const eligibleBefore31 = countEligibleUpgrades(sim31First);
    expect(applyUpgradeCard(sim31First, 'ballistics-casing-bypass')).toBe(true);
    expect(countEligibleUpgrades(sim31First)).toBe(eligibleBefore31 - 2);
    expect(rollUpgradeChoices(sim31First, 40).some((c) => c.id === 'tide-armor-salvage-bounty')).toBe(false);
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
      expect(eff42.directDamageMultiplier).toBe(0.88);
      expect(eff42.arcDamageRatio).toBe(0.45);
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
    expect(directHit.damage).toBeCloseTo(88, 2);
    expect(arcEv.damage).toBeCloseTo(45, 2);

    // Stacked with #56 (0.92x): restores ONLY #42's 0.88 tax -> direct = 100*0.88*0.92, arc = 100*0.92*0.45 = 41.4
    expect(applyUpgradeCard(sim, 'ballistics-arc-pylon-beacon')).toBe(true);
    a1.arcAnchorTicksLeft = 250;
    a2.arcAnchorTicksLeft = 250;
    sim.expansionMods!.arcDischargeCooldownTicks = 0;
    sim.turret.fireCooldown = 0;
    const stackEvs = stepAndCollect(sim, 25, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0 }));
    const stackHit = stackEvs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === a1.id)!;
    const stackArc = stackEvs.find((e): e is ArcChainEvent => e.type === 'arc_chain')!;
    expect(stackHit.damage).toBeCloseTo(100 * 0.88 * 0.92, 2);
    expect(stackArc.damage).toBeCloseTo(100 * 0.92 * 0.45, 2);

    // Copy & docs synced
    const meta42 = getCardVisualMeta('ballistics-arc-conductor')!;
    expect(card42.ruleHook.ruleChangeSummary).toContain('45% 基伤');
    expect(card42.ruleHook.ruleChangeSummary).toContain('88%');
    expect(card42.ruleHook.ruleChangeSummary.length).toBeLessThanOrEqual(192);
    expect(card42.ruleHook.tradeoffSummary).toContain('12%');
    expect(meta42.detailSummary).toContain('45% 伤');
    expect(meta42.detailSummary).toContain('直伤 88%');
    const doc = readFileSync(resolve(process.cwd(), 'docs/CARDS.md'), 'utf8');
    expect(doc).toContain('0.88 直伤税');
    expect(doc).toContain('× `0.45`');
    expect(doc).toContain('降至 88%');
    expect(doc).toContain('缩水 12%');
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
    expect(applyUpgradeCard(pierceSim, 'ballistics-pain-shackle')).toBe(true);
    const pA = makeTestAsher({ id: 9851, x: TURRET_X, y: TURRET_Y - 60, hp: 5000, maxHp: 5000 });
    const pB = makeTestAsher({ id: 9852, x: TURRET_X, y: TURRET_Y - 100, hp: 5000, maxHp: 5000 });
    pierceSim.ashers.push(pA, pB);

    const sameTickEvs = stepSim(pierceSim, { aimX: TURRET_X, aimY: 200, holdFire: true });
    expect(pierceSim.painShackles?.length).toBe(1);
    expect(pierceSim.painShackles![0]!.cooldownTicksLeft).toBe(9);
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

  it('[Batch #5A · P2] #37 mortar empty-zone guard respects 15-tick lastFuelAirHitTick ICD (preserves Zone B & spawns new zone when all targets are in ICD; detonates once ICD expires or an off-ICD target exists)', () => {
    const cinderOpts = turretDefToCreateSimOptions(TURRET_BY_ID.cinderlob);
    const makeMortarShell = (id: number, tx: number, ty: number): Projectile => ({
      id,
      weaponId: 'cinderlob',
      delivery: 'delayed_mortar',
      x: tx,
      y: ty,
      prevX: tx,
      prevY: ty,
      vx: 0,
      vy: 0,
      radius: 10,
      damage: 40,
      baseDamage: 40,
      isCrit: false,
      pierceLeft: 0,
      piercedCount: 0,
      bouncesLeft: 0,
      bouncedCount: 0,
      armorShredBonus: 0,
      hitIds: [],
      lifeTicks: 10,
      targetX: tx,
      targetY: ty,
      fuseRemainingTicks: 1,
      fuseTicks: 10,
      blastRadius: 68,
      burnDurationTicks: 180,
      burnDps: 30,
    });

    // Scenario A: Overlapping armed BurnZones A (id 99101) & B (id 99102); enemy e1 stands inside both.
    const sim = createSimState(9851, {
      ...cinderOpts,
      turretSpec: { ...cinderOpts.turretSpec, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 },
      enableUpgrades: false,
      tideProvider: makeTideProvider(0),
      includeExpansionCards: true,
    });
    keepCombatOpen(sim);
    sim.tide = 3;
    expect(applyUpgradeCard(sim, 'ballistics-scorch-fuel-air')).toBe(true);

    sim.burnZones.push(
      {
        id: 99101,
        x: TURRET_X - 20,
        y: 460,
        radius: 55,
        dps: 30,
        remainingTicks: 300,
        maxTicks: 300,
        createdAtTick: 0,
      },
      {
        id: 99102,
        x: TURRET_X + 20,
        y: 460,
        radius: 55,
        dps: 30,
        remainingTicks: 300,
        maxTicks: 300,
        createdAtTick: 0,
      },
    );
    const e1 = makeTestAsher({ id: 9911, x: TURRET_X, y: 460, hp: 5000, maxHp: 5000 });
    sim.ashers.push(e1);
    sim.tick = 19; // next stepSim runs at tick T = 20

    // Tick T = 20: Mortar 1 detonates Zone A (99101), stamping e1.lastFuelAirHitTick = 20
    sim.projectiles.push(makeMortarShell(99151, TURRET_X - 20, 460));
    const evs1 = stepSim(sim, { aimX: TURRET_X, aimY: 460, holdFire: false });
    const fa1 = evs1.filter((e): e is FuelAirBlastEvent => e.type === 'fuel_air_blast');
    expect(fa1.length).toBe(1);
    expect(fa1[0]!.hitCount).toBe(1);
    expect(e1.lastFuelAirHitTick).toBe(20);
    expect(sim.burnZones.map((z) => z.id)).toEqual([99102]);

    // Advance to tick T + 13 = 33 -> next stepSim runs at tick T + 14 = 34 (still inside 15-tick ICD!)
    stepAndCollect(sim, 13, { aimX: TURRET_X, aimY: 460, holdFire: false });
    expect(sim.tick).toBe(33);

    // Direct API guard check at tick 33 (33 - 20 = 13 < 15): MUST return false and preserve Zone B
    const directEvs: SimEvent[] = [];
    const directDetonated = checkMortarFuelAirDetonationExpansion(
      sim,
      TURRET_X + 20,
      460,
      68,
      directEvs,
      { applyDamage: () => {} },
    );
    expect(directDetonated).toBe(false);
    expect(directEvs.length).toBe(0);
    expect(sim.burnZones.some((z) => z.id === 99102)).toBe(true);

    // Tick T + 14 = 34 (exact last tick of 15-tick ICD): Mortar 2 lands over Zone B ->
    // MUST NOT waste Zone B on a 0-damage blank blast AND MUST allow Mortar 2 to spawn its new burn zone!
    sim.projectiles.push(makeMortarShell(99152, TURRET_X + 20, 460));
    const evs2 = stepSim(sim, { aimX: TURRET_X, aimY: 460, holdFire: false });
    expect(sim.tick).toBe(34);
    expect(evs2.filter((e): e is FuelAirBlastEvent => e.type === 'fuel_air_blast').length).toBe(0);
    const mortarEv2 = evs2.find((e): e is MortarDetonateEvent => e.type === 'mortar_detonate')!;
    expect(mortarEv2.burnDurationTicks).toBe(180);
    expect(sim.burnZones.some((z) => z.id === 99102)).toBe(true);
    expect(sim.burnZones.length).toBe(2);

    // Tick T + 15 = 35 (exact ICD expiry: 35 - 20 = 15 >= 15): Mortar 3 lands over Zone B ->
    // Zone B MUST now detonate with real damage!
    const hpBeforeExpiry = e1.hp;
    sim.projectiles.push(makeMortarShell(99153, TURRET_X + 20, 460));
    const evs3 = stepSim(sim, { aimX: TURRET_X, aimY: 460, holdFire: false });
    expect(sim.tick).toBe(35);
    const fa3 = evs3.filter((e): e is FuelAirBlastEvent => e.type === 'fuel_air_blast');
    expect(fa3.length).toBe(1);
    expect(fa3[0]!.hitCount).toBe(1);
    expect(sim.burnZones.some((z) => z.id === 99102)).toBe(false);
    expect(e1.lastFuelAirHitTick).toBe(35);
    expect(evs3.filter((e): e is HitEvent => e.type === 'hit' && e.targetId === e1.id).length).toBe(2);
    expect(hpBeforeExpiry - e1.hp).toBeGreaterThan(40);

    // Scenario B: Mixed ICD — eInIcd is in ICD while eReady is NOT in ICD -> Zone B MUST detonate and damage eReady!
    const simMixed = createSimState(9852, {
      ...cinderOpts,
      turretSpec: { ...cinderOpts.turretSpec, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 },
      enableUpgrades: false,
      tideProvider: makeTideProvider(0),
      includeExpansionCards: true,
    });
    keepCombatOpen(simMixed);
    simMixed.tide = 3;
    expect(applyUpgradeCard(simMixed, 'ballistics-scorch-fuel-air')).toBe(true);
    simMixed.burnZones.push({
      id: 99202,
      x: TURRET_X,
      y: 460,
      radius: 55,
      dps: 30,
      remainingTicks: 300,
      maxTicks: 300,
      createdAtTick: 0,
    });
    const eInIcd = makeTestAsher({
      id: 9921,
      x: TURRET_X - 12,
      y: 460,
      hp: 5000,
      maxHp: 5000,
      lastFuelAirHitTick: 35,
    });
    const eReady = makeTestAsher({
      id: 9922,
      x: TURRET_X + 12,
      y: 460,
      hp: 5000,
      maxHp: 5000,
    });
    simMixed.ashers.push(eInIcd, eReady);
    simMixed.tick = 40; // stepSim runs at tick 41: eInIcd age 6 < 15 (ICD), eReady off-ICD
    simMixed.projectiles.push(makeMortarShell(99251, TURRET_X, 460));
    const evsMixed = stepSim(simMixed, { aimX: TURRET_X, aimY: 460, holdFire: false });
    const faMixed = evsMixed.filter((e): e is FuelAirBlastEvent => e.type === 'fuel_air_blast');
    expect(faMixed.length).toBe(1);
    expect(faMixed[0]!.hitCount).toBe(1);
    expect(simMixed.burnZones.some((z) => z.id === 99202)).toBe(false);
    expect(eInIcd.lastFuelAirHitTick).toBe(35);
    expect(eReady.lastFuelAirHitTick).toBe(41);
    expect(evsMixed.filter((e): e is HitEvent => e.type === 'hit' && e.targetId === eInIcd.id).length).toBe(1);
    expect(evsMixed.filter((e): e is HitEvent => e.type === 'hit' && e.targetId === eReady.id).length).toBe(2);
    expect(5000 - eReady.hp).toBeGreaterThan(5000 - eInIcd.hp);
  });

  it('[Batch #5A R2 · P1-2] #37 main direct/multi-pellet/lethal/pushback hits enforce 15-tick ICD and empty-zone guard (0 hitCount===0 blank blasts; Zone B preserved until ICD expires)', () => {
    // Scenario A: ashrain rapid shots over overlapping BurnZones A & B around e1.
    // Shot 1 (tick 20) detonates Zone A (hitCount=1, stamps e1.lastFuelAirHitTick=20).
    // Shot 2 (7 ticks later at tick 27) and Shot 3 (last ICD tick 34) MUST NOT blank-detonate Zone B!
    // Shot 4 (tick 35, exact ICD expiry: 35 - 20 = 15) legitimately detonates Zone B (hitCount=1)!
    {
      const rainOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ashrain);
      const sim = createSimState(9861, {
        ...rainOpts,
        turretSpec: {
          ...rainOpts.turretSpec,
          damage: 25,
          fireRate: 60,
          projectileSpeed: 16000,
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
      keepCombatOpen(sim);
      sim.tide = 3;
      expect(applyUpgradeCard(sim, 'ballistics-ember-detonator')).toBe(true);
      expect(applyUpgradeCard(sim, 'ballistics-scorch-fuel-air')).toBe(true);
      sim.expansionMods!.hasEmberDetonator = false; // isolate #37 fuel-air behavior

      const e1 = makeTestAsher({ id: 9931, x: TURRET_X, y: TURRET_Y - 70, hp: 5000, maxHp: 5000 });
      sim.ashers.push(e1);
      sim.burnZones.push(
        { id: 99301, x: TURRET_X - 18, y: e1.y, radius: 55, dps: 40, remainingTicks: 300, maxTicks: 300, createdAtTick: 0 },
        { id: 99302, x: TURRET_X + 18, y: e1.y, radius: 55, dps: 40, remainingTicks: 300, maxTicks: 300, createdAtTick: 0 },
      );
      sim.tick = 19; // next stepSim executes at tick 20

      // Tick 20: Shot 1 detonates Zone A
      const evs1 = stepSim(sim, { aimX: e1.x, aimY: e1.y, holdFire: true });
      const fa1 = evs1.filter((e): e is FuelAirBlastEvent => e.type === 'fuel_air_blast');
      expect(fa1.length).toBe(1);
      expect(fa1[0]!.hitCount).toBe(1);
      expect(e1.lastFuelAirHitTick).toBe(20);
      expect(sim.burnZones.map((z) => z.id)).toEqual([99302]);

      // Tick 27 (7 ticks later, ashrain rapid cadence inside 15-tick ICD): Shot 2 MUST NOT blank-detonate Zone B
      stepAndCollect(sim, 6, { aimX: e1.x, aimY: e1.y, holdFire: false });
      sim.turret.fireCooldown = 0;
      const evs2 = stepSim(sim, { aimX: e1.x, aimY: e1.y, holdFire: true });
      expect(sim.tick).toBe(27);
      const fa2 = evs2.filter((e): e is FuelAirBlastEvent => e.type === 'fuel_air_blast');
      expect(fa2.length).toBe(0);
      expect(fa2.filter((e) => (e.hitCount ?? 0) === 0).length).toBe(0);
      expect(sim.burnZones.map((z) => z.id)).toEqual([99302]);

      // Tick 34 (exact last ICD tick: 34 - 20 = 14 < 15): Shot 3 MUST STILL preserve Zone B
      stepAndCollect(sim, 6, { aimX: e1.x, aimY: e1.y, holdFire: false });
      sim.turret.fireCooldown = 0;
      const evs3 = stepSim(sim, { aimX: e1.x, aimY: e1.y, holdFire: true });
      expect(sim.tick).toBe(34);
      expect(evs3.filter((e): e is FuelAirBlastEvent => e.type === 'fuel_air_blast').length).toBe(0);
      expect(sim.burnZones.map((z) => z.id)).toEqual([99302]);

      // Tick 35 (exact ICD expiry: 35 - 20 = 15 >= 15): Shot 4 legitimately detonates Zone B!
      const hpBeforeExp = e1.hp;
      sim.turret.fireCooldown = 0;
      const evs4 = stepSim(sim, { aimX: e1.x, aimY: e1.y, holdFire: true });
      expect(sim.tick).toBe(35);
      const fa4 = evs4.filter((e): e is FuelAirBlastEvent => e.type === 'fuel_air_blast');
      expect(fa4.length).toBe(1);
      expect(fa4[0]!.hitCount).toBe(1);
      expect(e1.lastFuelAirHitTick).toBe(35);
      expect(sim.burnZones.length).toBe(0);
      expect(hpBeforeExp - e1.hp).toBeGreaterThan(45);
    }

    // Scenario B: mawbore same-tick multi-pellet volley hitting e1 inside overlapping BurnZones A & B ->
    // pellet 1 detonates Zone A (hitCount=1); subsequent same-tick pellets MUST NOT blank-detonate Zone B!
    {
      const mawOpts = turretDefToCreateSimOptions(TURRET_BY_ID.mawbore);
      const sim = createSimState(9862, {
        ...mawOpts,
        turretSpec: {
          ...mawOpts.turretSpec,
          damage: 20,
          projectileSpeed: 16000,
          critChance: 0,
          knockback: 0,
          coolRate: 0,
          maxHeat: 10_000,
        },
        enableUpgrades: false,
        tideProvider: makeTideProvider(0),
        includeExpansionCards: true,
      });
      keepCombatOpen(sim);
      sim.tide = 3;
      expect(applyUpgradeCard(sim, 'ballistics-ember-detonator')).toBe(true);
      expect(applyUpgradeCard(sim, 'ballistics-scorch-fuel-air')).toBe(true);
      sim.expansionMods!.hasEmberDetonator = false;

      const e1 = makeTestAsher({ id: 9932, x: TURRET_X, y: TURRET_Y - 50, radius: 28, hp: 5000, maxHp: 5000 });
      sim.ashers.push(e1);
      sim.burnZones.push(
        { id: 99311, x: TURRET_X - 10, y: e1.y, radius: 55, dps: 40, remainingTicks: 300, maxTicks: 300, createdAtTick: 0 },
        { id: 99312, x: TURRET_X + 10, y: e1.y, radius: 55, dps: 40, remainingTicks: 300, maxTicks: 300, createdAtTick: 0 },
      );
      sim.tick = 19;

      const evs = stepSim(sim, { aimX: e1.x, aimY: e1.y, holdFire: true });
      const directHits = evs.filter((e): e is HitEvent => e.type === 'hit' && e.targetId === e1.id);
      expect(directHits.length, 'precondition: multiple mawbore pellets struck e1 on the same tick').toBeGreaterThanOrEqual(3);
      const faEvs = evs.filter((e): e is FuelAirBlastEvent => e.type === 'fuel_air_blast');
      expect(faEvs.length, 'only Zone A may detonate; subsequent same-tick pellets must not blank-detonate Zone B').toBe(1);
      expect(faEvs[0]!.hitCount).toBe(1);
      expect(sim.burnZones.map((z) => z.id)).toEqual([99312]);
    }

    // Scenario C: Lethal direct shot killing the sole enemy inside an armed BurnZone MUST NOT waste the zone!
    {
      const sim = createSimState(9863, {
        turretSpec: {
          ...DEFAULT_TURRET_SPEC,
          damage: 100,
          projectileSpeed: 16000,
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
      sim.tide = 3;
      expect(applyUpgradeCard(sim, 'ballistics-ember-detonator')).toBe(true);
      expect(applyUpgradeCard(sim, 'ballistics-scorch-fuel-air')).toBe(true);
      sim.expansionMods!.hasEmberDetonator = false;

      const sole = makeTestAsher({ id: 9933, x: TURRET_X, y: TURRET_Y - 70, hp: 5, maxHp: 20 });
      sim.ashers.push(sole);
      sim.burnZones.push({
        id: 99321,
        x: sole.x,
        y: sole.y,
        radius: 55,
        dps: 40,
        remainingTicks: 300,
        maxTicks: 300,
        createdAtTick: 0,
      });
      sim.tick = 19;

      const evs = stepSim(sim, { aimX: sole.x, aimY: sole.y, holdFire: true });
      expect(sole.hp).toBe(0);
      expect(evs.filter((e): e is FuelAirBlastEvent => e.type === 'fuel_air_blast').length).toBe(0);
      expect(sim.burnZones.map((z) => z.id)).toEqual([99321]);
    }

    // Scenario D: Charging Boss pushed outside a small BurnZone's blast radius by charge_interrupt ->
    // MUST NOT waste the small BurnZone with a hitCount===0 blank blast!
    {
      const sim = createSimState(9864, {
        turretSpec: {
          ...DEFAULT_TURRET_SPEC,
          damage: 60,
          projectileSpeed: 16000,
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
      sim.tide = 5;
      expect(applyUpgradeCard(sim, 'ballistics-ember-detonator')).toBe(true);
      expect(applyUpgradeCard(sim, 'ballistics-scorch-fuel-air')).toBe(true);
      sim.expansionMods!.hasEmberDetonator = false;

      const boss = makeTestAsher({
        id: 9934,
        kind: 'tidebringer-ironspine',
        archetype: 'warden',
        x: TURRET_X,
        y: 500,
        radius: 38,
        hp: 500,
        maxHp: 560,
        isBoss: true,
        entranceComplete: true,
        formIndex: 3,
        tidebringerId: 'tidebringer-ironspine',
        telegraphKind: 'lunge_surge',
        telegraphTicksLeft: 30,
        telegraphTotalTicks: 45,
        telegraphDamageTaken: 52,
        telegraphShieldDamageTaken: 0,
        chargeInterruptThresholdRatio: 0.1,
        chargeInterruptPushbackPx: 67.5,
        summonCooldownTicks: 999,
        pressureCooldownTicks: 999,
      });
      sim.ashers.push(boss);
      // Small armed burn zone at (TURRET_X, 530), r=12 -> overlap reach with pre-hit Boss = 12+38 = 50 >= 30;
      // blastRadius = 12 * 1.45 = 17.4 -> blast reach = 17.4 + 38 = 55.4;
      // after pushback Boss is at y=432.5 -> dist = 97.5 > 55.4 (0 targets in blast!)
      sim.burnZones.push({
        id: 99331,
        x: TURRET_X,
        y: 530,
        radius: 12,
        dps: 40,
        remainingTicks: 300,
        maxTicks: 300,
        createdAtTick: 0,
      });
      sim.tick = 19;

      const evs = stepAndCollect(sim, 3, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0 }));
      expect(
        evs.some((e) => e.type === 'boss_ability' && e.abilityKind === 'charge_interrupt' && e.phase === 'trigger'),
        'precondition: Boss charge_interrupt fired',
      ).toBe(true);
      expect(boss.y).toBeCloseTo(432.5, 4);
      expect(evs.filter((e): e is FuelAirBlastEvent => e.type === 'fuel_air_blast').length).toBe(0);
      expect(sim.burnZones.map((z) => z.id)).toEqual([99331]);
    }
  });
});
