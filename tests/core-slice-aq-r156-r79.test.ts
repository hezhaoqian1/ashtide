import { describe, expect, it } from 'vitest';
import { CARD_BY_ID, UPGRADE_CARDS } from '../src/data/cards.ts';
import {
  ALL_UPGRADE_CARDS,
  BATCH4A1_EXPANSION_CARDS,
  BATCH4B1_EXPANSION_CARDS,
  BATCH4B2_EXPANSION_CARDS,
  type AnyUpgradeCardDef,
} from '../src/data/cardsExpansion.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import type { TurretId, UpgradeCardDef } from '../src/data/types.ts';
import {
  DEFAULT_ASHER_SPEC,
  DEFENSE_LINE_Y,
  ROAD_TO_WORLD_SCALE,
  TURRET_X,
  TURRET_Y,
  applyUpgradeCard,
  createSimState,
  hashSimState,
  stepSim,
  turretDefToCreateSimOptions,
  type Asher,
  type EmergencyBulkheadEvent,
  type SimEvent,
  type SimInput,
  type SimState,
  type TideConfig,
  type TurretHitEvent,
  type TurretSpec,
  type VolatileAshfallBlastEvent,
} from '../src/sim/index.ts';

type HitEvent = Extract<SimEvent, { type: 'hit' }>;

const FULL_POOL: readonly AnyUpgradeCardDef[] = [
  ...ALL_UPGRADE_CARDS,
  ...BATCH4A1_EXPANSION_CARDS,
  ...BATCH4B1_EXPANSION_CARDS,
  ...BATCH4B2_EXPANSION_CARDS,
];

function getEffect<K extends string>(
  card: AnyUpgradeCardDef,
  kind: K,
): Extract<AnyUpgradeCardDef['ruleHook']['effects'][number], { readonly kind: K }> {
  const eff = card.ruleHook.effects.find((e) => e.kind === kind);
  if (eff === undefined) {
    throw new Error(`Missing effect ${kind} on card ${card.id}`);
  }
  return eff as Extract<AnyUpgradeCardDef['ruleHook']['effects'][number], { readonly kind: K }>;
}

function findCard(id: string): AnyUpgradeCardDef {
  const card = FULL_POOL.find((c) => c.id === id);
  if (card === undefined) {
    throw new Error(`Missing card ${id} in FULL_POOL`);
  }
  return card;
}

const SNIPER_12_CARD = CARD_BY_ID['ballistics-sniper-horizon']!;
const SNIPER_12_EFF = getEffect(SNIPER_12_CARD, 'long_range_acceleration');
const ABLATIVE_13_EFF = getEffect(findCard('survival-ablative-plates'), 'regenerating_aegis_plate');
const COUNTER_15_EFF = getEffect(
  findCard('survival-reactive-counterbarrage'),
  'hit_triggered_counter_salvo',
);
const GLASS_20_EFF = getEffect(findCard('tide-glass-bounty'), 'mutual_fragility_pact');
const FURNACE_26_EFF = getEffect(
  findCard('chassis-furnace-overpressure'),
  'furnace_overpressure_chamber',
);
const CAPACITOR_30_CARD = findCard('ballistics-capacitor-strike');
const CAPACITOR_30_EFF = getEffect(CAPACITOR_30_CARD, 'capacitor_five_hit_strike');
const TERMINAL_33_EFF = getEffect(
  findCard('ballistics-terminal-execution'),
  'terminal_pierce_execution',
);
const RESONANCE_37_EFF = getEffect(
  findCard('ballistics-resonance-crater'),
  'resonance_crater_anchor',
);
const VOLATILE_41_EFF = getEffect(
  findCard('tide-volatile-ashfall'),
  'volatile_ashfall_tide',
);
const FILAMENT_47_EFF = getEffect(
  findCard('chassis-twin-beam-filament'),
  'twin_beam_filament',
);
const AEGIS_DISCHARGE_49_EFF = getEffect(
  findCard('survival-aegis-discharge'),
  'aegis_shield_discharge',
);
const TRENCH_52_EFF = getEffect(
  findCard('survival-trench-baffle'),
  'trench_baffle_thorns',
);

const IDLE_INPUT: SimInput = { aimX: TURRET_X, aimY: 200, holdFire: false, throttleTier: 1 };

function makeEmptyTideProvider(): (tide: number) => TideConfig {
  return (tide: number) => ({
    tide,
    name: `Slice AQ Arena ${tide}`,
    isBossTide: false,
    intermissionTicks: 0,
    groups: [],
  });
}

function roadDistToY(distRoad: number): number {
  return TURRET_Y - distRoad * ROAD_TO_WORLD_SCALE;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function cloneSniperCard(
  id: string,
  overrides: {
    farCritChanceBonus?: number;
    farPierceBonus?: number;
  } = {},
): UpgradeCardDef {
  return {
    ...SNIPER_12_CARD,
    id,
    ruleHook: {
      ...SNIPER_12_CARD.ruleHook,
      effects: [
        {
          ...SNIPER_12_EFF,
          ...(overrides.farCritChanceBonus !== undefined
            ? { farCritChanceBonus: overrides.farCritChanceBonus }
            : {}),
          ...(overrides.farPierceBonus !== undefined
            ? { farPierceBonus: overrides.farPierceBonus }
            : {}),
        },
      ],
    },
  };
}

function createArenaState(
  seed: number,
  turretId: TurretId,
  specOverrides: Partial<TurretSpec> = {},
  extraCards: readonly UpgradeCardDef[] = [],
  tide = 5,
): SimState {
  const turretDef = TURRET_BY_ID[turretId]!;
  const adapted = turretDefToCreateSimOptions(turretDef);
  const state = createSimState(seed, {
    ...adapted,
    turretSpec: {
      ...adapted.turretSpec,
      spreadRad: 0,
      heatSpreadRad: 0,
      critChance: 0,
      knockback: 0,
      ...specOverrides,
    },
    tideProvider: makeEmptyTideProvider(),
    upgradeCards: extraCards.length > 0 ? [...UPGRADE_CARDS, ...extraCards] : UPGRADE_CARDS,
  });
  state.phase = 'combat';
  state.tide = tide;
  state.tideState.intermissionTicksLeft = 0;
  state.tideState.pendingSpawns = [];
  state.tideState.totalToSpawn = 999;
  state.tideState.spawnedCount = 0;
  state.ashers = [];
  state.projectiles = [];
  state.burnZones = [];
  state.deployables = [];
  state.turret.heat = 0;
  state.turret.overheated = false;
  state.turret.fireCooldown = 0;
  return state;
}

function injectAsher(state: SimState, overrides: Partial<Asher>): Asher {
  const id = state.nextEntityId;
  state.nextEntityId += 1;
  const maxHp = overrides.maxHp ?? overrides.hp ?? 10_000;
  const maxShield = overrides.maxShield ?? overrides.shield ?? 0;
  const asher: Asher = {
    id,
    kind: overrides.kind ?? DEFAULT_ASHER_SPEC.id,
    name: overrides.name ?? 'SliceAQTarget',
    archetype: overrides.archetype ?? 'crawler',
    x: overrides.x ?? TURRET_X,
    y: overrides.y ?? 420,
    vx: overrides.vx ?? 0,
    vy: overrides.vy ?? 0,
    radius: overrides.radius ?? DEFAULT_ASHER_SPEC.radius,
    hp: overrides.hp ?? maxHp,
    maxHp,
    shield: overrides.shield ?? maxShield,
    maxShield,
    armor: overrides.armor ?? 0,
    hardness: overrides.hardness ?? 0,
    speed: overrides.speed ?? 0,
    contactDamage: overrides.contactDamage ?? 10,
    reward: overrides.reward ?? 10,
    isBoss: overrides.isBoss ?? false,
    ...(overrides.entranceComplete !== undefined
      ? { entranceComplete: overrides.entranceComplete }
      : {}),
    formIndex: overrides.formIndex ?? 0,
    hitFlashMs: 0,
    kbResist: overrides.kbResist ?? 1,
    ...(overrides.shieldBlocksPierce !== undefined
      ? { shieldBlocksPierce: overrides.shieldBlocksPierce }
      : {}),
    ...(overrides.shieldDamageReduction !== undefined
      ? { shieldDamageReduction: overrides.shieldDamageReduction }
      : {}),
    ...(overrides.isVolatileAshfall !== undefined
      ? { isVolatileAshfall: overrides.isVolatileAshfall }
      : {}),
    ...(overrides.turretHeatOnHit !== undefined
      ? { turretHeatOnHit: overrides.turretHeatOnHit }
      : {}),
  };
  state.ashers.push(asher);
  return asher;
}

function fireAndDrain(
  state: SimState,
  aimX = TURRET_X,
  aimY = 80,
  maxTicks = 120,
  throttleTier: 0 | 1 | 2 | 3 = 1,
): SimEvent[] {
  const events: SimEvent[] = [];
  state.turret.fireCooldown = 0;
  events.push(...stepSim(state, { aimX, aimY, holdFire: true, throttleTier }));
  for (let t = 0; t < maxTicks; t += 1) {
    if (state.projectiles.length === 0) break;
    events.push(...stepSim(state, { aimX, aimY, holdFire: false, throttleTier }));
  }
  return events;
}

function getHits(events: readonly SimEvent[]): HitEvent[] {
  return events.filter((e): e is HitEvent => e.type === 'hit');
}

function stepBladeToReturnPhase(state: SimState, aimX: number, aimY: number): void {
  for (let t = 0; t < 180; t += 1) {
    stepSim(state, { aimX, aimY, holdFire: false, throttleTier: 1 });
    if (state.projectiles[0]?.bladePhase === 'return') {
      stepSim(state, { aimX, aimY, holdFire: false, throttleTier: 1 });
      return;
    }
  }
  throw new Error('tidereel blade did not enter return phase within 180 ticks');
}

// ===========================================================================
// 1. R156-1 [P1] — #33 Terminal Execution kill-pierce refund in #37 & #47 lookahead
// ===========================================================================
describe('Core Slice AQ (R156-1 [P1]) — #33 kill-pierce refund preserved in #37 Resonance Crater & #47 Twin Beam lookahead', () => {
  const maxStartPierce = TERMINAL_33_EFF.maxStartingPierceLeft ?? 2;
  const reqStacks = RESONANCE_37_EFF.requiredStacks;
  const anchorRadiusRoad = RESONANCE_37_EFF.anchorRadiusRoadUnits;
  const offAnchorMult = RESONANCE_37_EFF.offAnchorDamageMultiplier;

  it('R156-1a: linear #33 terminal kill on off-anchor blocker (NO #12) preserves #37 Boss anchor, avoids -volleyId reset, and detonates 3-stack crater (standard + fast single-tick sweep)', () => {
    for (const turretId of ['ridgebreaker', 'ashlance'] as const) {
      for (const projSpeed of [900, 40_000] as const) {
        const s = createArenaState(15601 + projSpeed, turretId, {
          damage: 100,
          pierce: maxStartPierce + 3,
          critChance: 0,
          critMultiplier: 2.0,
          pierceDamageRamp: 0,
          projectileSpeed: projSpeed,
        });
        s.cardMods.baseArmorShred = 0;
        expect(applyUpgradeCard(s, 'ballistics-terminal-execution', FULL_POOL)).toBe(true);
        expect(applyUpgradeCard(s, 'ballistics-resonance-crater', FULL_POOL)).toBe(true);

        const em = s.expansionMods!;
        const blocker3Dist = 420; // strictly inside #12 threshold, and #12 is NOT drafted!
        const bossDist = Math.max(580, blocker3Dist + Math.ceil(anchorRadiusRoad) + 50);

        const boss = injectAsher(s, {
          x: TURRET_X,
          y: roadDistToY(bossDist),
          hp: 50_000,
          isBoss: true,
          entranceComplete: true,
        });

        for (let shot = 0; shot < reqStacks - 1; shot += 1) {
          s.turret.heat = 0;
          s.turret.overheated = false;
          fireAndDrain(s, TURRET_X, 80, 120);
        }
        expect(em.resonanceAnchorStacks).toBe(reqStacks - 1);
        expect(em.resonanceAnchorX).toBe(boss.x);
        expect(em.resonanceAnchorY).toBe(boss.y);

        // Two tanky blockers + fragile 3rd blocker that DIES on #33 terminal hit (pierceLeft=0 -> +killPierceRefund)
        injectAsher(s, { x: TURRET_X, y: roadDistToY(240), hp: 20_000 });
        injectAsher(s, { x: TURRET_X, y: roadDistToY(330), hp: 20_000 });
        const fragileBlocker = injectAsher(s, {
          x: TURRET_X,
          y: roadDistToY(blocker3Dist),
          hp: 50,
          maxHp: 50,
        });

        s.turret.heat = 0;
        s.turret.overheated = false;
        s.turret.fireCooldown = 0;
        const volleyEvents: SimEvent[] = [];
        volleyEvents.push(...stepSim(s, { aimX: TURRET_X, aimY: 80, holdFire: true, throttleTier: 1 }));
        const volleyId = s.projectiles[0]?.volleyId ?? 0;

        let checkedMidFlight = false;
        for (let t = 0; t < 120 && s.projectiles.length > 0; t += 1) {
          volleyEvents.push(...stepSim(s, { aimX: TURRET_X, aimY: 80, holdFire: false, throttleTier: 1 }));
          if (projSpeed === 900 && !checkedMidFlight && fragileBlocker.hp <= 0) {
            const hitBossYet = volleyEvents.some((e) => e.type === 'hit' && e.targetId === boss.id);
            if (!hitBossYet) {
              expect(
                em.resonanceAnchorStacks,
                `${turretId} mid-flight after #33 kill must preserve Boss anchor stacks`,
              ).toBe(reqStacks - 1);
              expect(em.resonanceAnchorY).toBe(boss.y);
              expect(
                em.resonanceMatchedVolleyIds ?? [],
                `${turretId} volleyId must NOT be marked reset (-volleyId)`,
              ).not.toContain(-volleyId);
              checkedMidFlight = true;
            }
          }
        }
        if (projSpeed === 900) {
          expect(checkedMidFlight).toBe(true);
        }

        const hits = getHits(volleyEvents);
        const bossDirectHit = hits.find(
          (h) => h.targetId === boss.id && h.piercedCount === maxStartPierce + 1,
        );
        const craters = volleyEvents.filter((e) => e.type === 'resonance_crater');

        expect(fragileBlocker.hp).toBe(0);
        expect(bossDirectHit, `${turretId} (speed=${projSpeed}) refunded shot reaches Boss`).toBeDefined();
        // Full anchored damage (100), strictly greater than off-anchor penalized damage (100 * offAnchorMult)
        expect(bossDirectHit!.damage).toBeCloseTo(100, 2);
        expect(bossDirectHit!.damage).toBeGreaterThan(100 * offAnchorMult + 1);
        expect(craters.length, `${turretId} (speed=${projSpeed}) triggers 3-stack resonance_crater`).toBe(1);
        expect(craters[0]!.x).toBe(boss.x);
        expect(craters[0]!.y).toBe(boss.y);
      }
    }
  });

  it('R156-1b: controls — exhausted #33 refund cap and intact tower-shield block do NOT falsely preserve #37 Boss anchor', () => {
    // 1. Exhausted maxRefundsPerProjectile: after maxRefunds kills, final terminal kill stops projectile -> anchor resets!
    const sCap = createArenaState(15602, 'ridgebreaker', {
      damage: 100,
      pierce: 1, // #33 initialPierceDelta=-1 => starting pierceLeft=0
      critChance: 0,
      critMultiplier: 2.0,
      pierceDamageRamp: 0,
      projectileSpeed: 900,
      range: 1_200,
    });
    sCap.cardMods.baseArmorShred = 0;
    expect(applyUpgradeCard(sCap, 'ballistics-terminal-execution', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(sCap, 'ballistics-resonance-crater', FULL_POOL)).toBe(true);

    const emCap = sCap.expansionMods!;
    const maxRefunds = TERMINAL_33_EFF.maxRefundsPerProjectile;
    const refundStep = TERMINAL_33_EFF.killPierceRefund;
    const bossCap = injectAsher(sCap, {
      x: TURRET_X,
      y: roadDistToY(820),
      hp: 50_000,
      isBoss: true,
      entranceComplete: true,
    });
    for (let shot = 0; shot < reqStacks - 1; shot += 1) {
      sCap.turret.heat = 0;
      sCap.turret.overheated = false;
      fireAndDrain(sCap);
    }
    expect(emCap.resonanceAnchorStacks).toBe(reqStacks - 1);

    // Build exact chain to exhaust all maxRefunds BEFORE reaching bossCap
    const totalKillsNeeded = 1 + maxRefunds * refundStep;
    const baseDist = 200;
    for (let i = 0; i < totalKillsNeeded; i += 1) {
      const isTermSlot = i % refundStep === 0;
      injectAsher(sCap, {
        x: TURRET_X,
        y: roadDistToY(baseDist + i * 50),
        hp: isTermSlot ? 50 : 20_000,
        maxHp: isTermSlot ? 50 : 20_000,
      });
    }
    sCap.turret.heat = 0;
    sCap.turret.overheated = false;
    const bossCapHpBefore = bossCap.hp;
    const capEvents = fireAndDrain(sCap);
    expect(capEvents.filter((e) => e.type === 'resonance_crater').length).toBe(0);
    expect(bossCap.hp).toBe(bossCapHpBefore);
    // Final terminal kill could NOT refund -> anchor reset to the final blocker (stacks=1, NOT bossCap.y)
    expect(emCap.resonanceAnchorY).not.toBe(bossCap.y);

    // 2. Intact tower-shielded kill via #31 casing-bypass: shieldBlockedPierce stops pierce -> anchor resets!
    const sShield = createArenaState(15603, 'ridgebreaker', {
      damage: 100,
      pierce: 1,
      critChance: 0,
      critMultiplier: 2.0,
      pierceDamageRamp: 0,
      projectileSpeed: 900,
    });
    expect(applyUpgradeCard(sShield, 'ballistics-terminal-execution', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(sShield, 'ballistics-casing-bypass', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(sShield, 'ballistics-resonance-crater', FULL_POOL)).toBe(true);
    const emShield = sShield.expansionMods!;
    const bossShield = injectAsher(sShield, {
      x: TURRET_X,
      y: roadDistToY(700),
      hp: 50_000,
      isBoss: true,
      entranceComplete: true,
    });
    for (let shot = 0; shot < reqStacks - 1; shot += 1) {
      sShield.turret.heat = 0;
      sShield.turret.overheated = false;
      fireAndDrain(sShield, TURRET_X, 80, 120, 2);
    }
    expect(emShield.resonanceAnchorStacks).toBe(reqStacks - 1);
    const wall = injectAsher(sShield, {
      kind: 'slag-aegis',
      archetype: 'armored',
      x: TURRET_X,
      y: roadDistToY(420),
      hp: 20,
      maxHp: 100,
      shield: 500,
      maxShield: 500,
      shieldDamageReduction: 0.78,
      shieldBlocksPierce: true,
    });
    sShield.turret.heat = 0;
    sShield.turret.overheated = false;
    const bossShieldHpBefore = bossShield.hp;
    const shieldEvents = fireAndDrain(sShield, TURRET_X, 80, 120, 2);
    expect(wall.hp).toBe(0);
    expect(bossShield.hp).toBe(bossShieldHpBefore);
    expect(shieldEvents.filter((e) => e.type === 'resonance_crater').length).toBe(0);
    expect(emShield.resonanceAnchorY).toBe(wall.y);
  });

  it('R156-1c: linear #33 terminal kill + #47 Twin Beam Filament (NO #12) defers off-axis kill to pending so refunded dead-center follow-through wins filament anchor', () => {
    for (const mode of ['organic_pending', 'empty_pending'] as const) {
      const s = createArenaState(mode === 'organic_pending' ? 15604 : 15605, 'ridgebreaker', {
        damage: 100,
        pierce: 1, // #01 min pierce 1 + #33 initialPierceDelta -1 => pierceLeft=0 per pellet
        critChance: 0,
        critMultiplier: 2.0,
        pierceDamageRamp: 0,
        projectileSpeed: 900,
      });
      s.cardMods.baseArmorShred = 0;
      expect(applyUpgradeCard(s, 'ballistics-trifurcate-prism', FULL_POOL)).toBe(true);
      expect(applyUpgradeCard(s, 'ballistics-terminal-execution', FULL_POOL)).toBe(true);
      expect(applyUpgradeCard(s, 'chassis-twin-beam-filament', FULL_POOL)).toBe(true);

      const em = s.expansionMods!;
      const yBlocker = roadDistToY(420); // well inside #12 threshold, no #12 drafted
      const yDeadCenter = roadDistToY(560);
      const deadCenterTarget = injectAsher(s, {
        x: TURRET_X,
        y: yDeadCenter,
        radius: 32,
        hp: 20_000,
      });

      s.turret.fireCooldown = 0;
      stepSim(s, { aimX: TURRET_X, aimY: 80, holdFire: true, throttleTier: 1 });
      expect(s.projectiles.length).toBe(3);
      expect(s.projectiles.every((p) => p.pierceLeft === 0)).toBe(true);

      const sortedByVx = [...s.projectiles].sort((a, b) => a.vx - b.vx);
      const leftPellet = sortedByVx[0]!;
      const centerPellet = sortedByVx[1]!;
      const rightPellet = sortedByVx[2]!;

      if (mode === 'organic_pending') {
        for (const sidePellet of [leftPellet, rightPellet]) {
          const spd = Math.hypot(sidePellet.vx, sidePellet.vy);
          injectAsher(s, {
            x: sidePellet.x + (sidePellet.vx / spd) * 160,
            y: sidePellet.y + (sidePellet.vy / spd) * 160,
            radius: 18,
            hp: 20_000,
          });
        }
      } else {
        s.projectiles = [centerPellet];
      }

      const tBlocker = (yBlocker - centerPellet.y) / centerPellet.vy;
      const tDeadCenter = (yDeadCenter - centerPellet.y) / centerPellet.vy;
      const xRayAtBlocker = centerPellet.x + centerPellet.vx * tBlocker;
      const xRayAtDeadCenter = centerPellet.x + centerPellet.vx * tDeadCenter;
      deadCenterTarget.radius = Math.max(
        deadCenterTarget.radius,
        Math.ceil(Math.abs(xRayAtDeadCenter - TURRET_X)) + 10,
      );

      const offSign = xRayAtBlocker >= TURRET_X ? 1 : -1;
      const offAxisBlocker = injectAsher(s, {
        x: xRayAtBlocker + offSign * 18,
        y: yBlocker,
        radius: 24,
        hp: 50, // dies on #33 terminal hit -> refunds +killPierceRefund!
        maxHp: 50,
      });

      let observedDeferral = false;
      for (let t = 0; t < 120 && s.projectiles.length > 0; t += 1) {
        stepSim(s, { aimX: TURRET_X, aimY: 80, holdFire: false, throttleTier: 1 });
        if (!observedDeferral && offAxisBlocker.hp <= 0 && deadCenterTarget.hp === 20_000) {
          expect(s.projectiles.length, `${mode}: center pellet survived via #33 kill refund`).toBe(1);
          expect(
            em.filamentLastVolleyId ?? 0,
            `${mode}: off-axis kill must NOT prematurely commit filament anchor`,
          ).toBe(0);
          expect(em.filamentPendingVolleys?.length ?? 0).toBeGreaterThan(0);
          observedDeferral = true;
        }
      }

      expect(observedDeferral, `${mode}: observed pending deferral mid-flight`).toBe(true);
      expect(offAxisBlocker.hp).toBe(0);
      expect(deadCenterTarget.hp).toBeLessThan(20_000);
      expect(em.filamentLastHitX).toBeCloseTo(deadCenterTarget.x, 2);
      expect(em.filamentLastHitY).toBeCloseTo(deadCenterTarget.y, 2);
      expect(FILAMENT_47_EFF.minDistanceRoadUnits).toBeGreaterThan(0);
    }
  });

  it('R156-1d: tidereel returning_blade return-leg #33 terminal kill preserves #37 Boss anchor, detonates crater, and respects unbroken tower-shield control', () => {
    const tidereelDef = TURRET_BY_ID.tidereel!;
    const returnMult = tidereelDef.stats.returnDamageMult!;
    const baseDmg = 100;

    // 1. Main positive case: return-leg terminal kill refunds pierce -> Boss anchor preserved -> full anchored hit + crater!
    const s = createArenaState(15606, 'tidereel', {
      damage: baseDmg,
      pierce: 1, // #33 initialPierceDelta=-1 => bladeMaxPierce = 0 on return leg (1st return hit is terminal!)
      critChance: 0,
      critMultiplier: tidereelDef.stats.critMultiplier,
      knockback: 0,
    });
    s.cardMods.baseArmorShred = 0;
    expect(applyUpgradeCard(s, 'ballistics-terminal-execution', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(s, 'ballistics-resonance-crater', FULL_POOL)).toBe(true);

    const em = s.expansionMods!;
    // Keep combat active while launching blade to apex y=240
    const keepAlive = injectAsher(s, { x: 80, y: 120, hp: 50_000, maxHp: 50_000 });

    // Launch probe blade to discover exact return arc coordinates for blocker (progress~0.15) & Boss (farther along return arc)
    s.turret.fireCooldown = 0;
    stepSim(s, { aimX: TURRET_X, aimY: 240, holdFire: true, throttleTier: 1 });
    stepBladeToReturnPhase(s, TURRET_X, 240);
    const probeBlade = s.projectiles[0]!;
    expect(probeBlade.bladePhase).toBe('return');
    expect(probeBlade.pierceLeft).toBe(0);

    // Trace future return positions on a clone so blocker & Boss sit squarely on the live return arc
    const traceSim = JSON.parse(JSON.stringify(s)) as SimState;
    const arcPoints: Array<{ x: number; y: number }> = [];
    for (let t = 0; t < 60 && traceSim.projectiles.length > 0; t += 1) {
      stepSim(traceSim, { aimX: TURRET_X, aimY: 240, holdFire: false, throttleTier: 1 });
      const p = traceSim.projectiles[0];
      if (p) arcPoints.push({ x: p.x, y: p.y });
    }
    expect(arcPoints.length).toBeGreaterThanOrEqual(16);
    const blockerPos = arcPoints[2]!;
    const minSepPx = anchorRadiusRoad * ROAD_TO_WORLD_SCALE + 35;
    const bossPos = arcPoints.find(
      (pt) => Math.hypot(pt.x - blockerPos.x, pt.y - blockerPos.y) >= minSepPx,
    )!;
    expect(bossPos, 'found Boss point on return arc outside anchorRadius of blocker').toBeDefined();

    // Place anchored Boss and pre-seed reqStacks - 1 active anchor stacks directly on Boss (matching natural prior volleys)
    const boss = injectAsher(s, {
      x: bossPos.x,
      y: bossPos.y,
      hp: 50_000,
      maxHp: 50_000,
      isBoss: true,
      entranceComplete: true,
    });
    em.resonanceAnchorX = boss.x;
    em.resonanceAnchorY = boss.y;
    em.resonanceAnchorStacks = reqStacks - 1;
    em.resonanceAnchorExpireTick = s.tick + 600;
    em.resonanceMatchedVolleyId = Math.max(0, (probeBlade.volleyId ?? 1) - 1);

    const retBlocker = injectAsher(s, {
      x: blockerPos.x,
      y: blockerPos.y,
      hp: 50, // dies on return terminal hit -> #33 refunds +killPierceRefund!
      maxHp: 50,
    });
    const retVolleyId = probeBlade.volleyId ?? 0;

    const retEvents: SimEvent[] = [];
    let observedReturnMidFlight = false;
    for (let t = 0; t < 80 && s.projectiles.length > 0; t += 1) {
      retEvents.push(...stepSim(s, { aimX: TURRET_X, aimY: 240, holdFire: false, throttleTier: 1 }));
      if (!observedReturnMidFlight && retBlocker.hp <= 0) {
        const hitBossYet = retEvents.some((e) => e.type === 'hit' && e.targetId === boss.id);
        if (!hitBossYet) {
          expect(
            em.resonanceAnchorStacks,
            'return-leg #33 kill must preserve Boss anchor stacks',
          ).toBe(reqStacks - 1);
          expect(em.resonanceAnchorY).toBe(boss.y);
          expect(em.resonanceMatchedVolleyIds ?? []).not.toContain(-retVolleyId);
          observedReturnMidFlight = true;
        }
      }
    }

    expect(observedReturnMidFlight).toBe(true);
    expect(retBlocker.hp).toBe(0);
    expect(keepAlive.hp).toBe(50_000);
    const bossRetHit = getHits(retEvents).find((h) => h.targetId === boss.id);
    const craters = retEvents.filter((e) => e.type === 'resonance_crater');
    expect(bossRetHit, 'refunded return blade reaches Boss').toBeDefined();
    expect(bossRetHit!.damage).toBeCloseTo(baseDmg * returnMult, 1);
    expect(craters.length, 'refunded return blade detonates 3-stack resonance_crater').toBe(1);
    expect(craters[0]!.x).toBe(boss.x);
    expect(craters[0]!.y).toBe(boss.y);

    // 2. Control: unbroken tower-shielded blocker killed via #31 casing-bypass on return leg -> NO #33 refund -> anchor resets!
    const sBlock = createArenaState(15607, 'tidereel', {
      damage: baseDmg,
      pierce: 1,
      critChance: 0,
      critMultiplier: tidereelDef.stats.critMultiplier,
      knockback: 0,
    });
    expect(applyUpgradeCard(sBlock, 'ballistics-terminal-execution', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(sBlock, 'ballistics-casing-bypass', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(sBlock, 'ballistics-resonance-crater', FULL_POOL)).toBe(true);
    const emBlock = sBlock.expansionMods!;
    injectAsher(sBlock, { x: 80, y: 120, hp: 50_000, maxHp: 50_000 });

    sBlock.turret.fireCooldown = 0;
    stepSim(sBlock, { aimX: TURRET_X, aimY: 240, holdFire: true, throttleTier: 2 });
    stepBladeToReturnPhase(sBlock, TURRET_X, 240);
    const blockBoss = injectAsher(sBlock, {
      x: bossPos.x,
      y: bossPos.y,
      hp: 50_000,
      maxHp: 50_000,
      isBoss: true,
      entranceComplete: true,
    });
    emBlock.resonanceAnchorX = blockBoss.x;
    emBlock.resonanceAnchorY = blockBoss.y;
    emBlock.resonanceAnchorStacks = reqStacks - 1;
    emBlock.resonanceAnchorExpireTick = sBlock.tick + 600;
    emBlock.resonanceMatchedVolleyId = Math.max(0, (sBlock.projectiles[0]!.volleyId ?? 1) - 1);

    const wallRet = injectAsher(sBlock, {
      kind: 'slag-aegis',
      archetype: 'armored',
      x: blockerPos.x,
      y: blockerPos.y,
      hp: 20,
      maxHp: 100,
      shield: 500,
      maxShield: 500,
      shieldDamageReduction: 0.78,
      shieldBlocksPierce: true,
    });
    const blockEvs: SimEvent[] = [];
    for (let t = 0; t < 80 && sBlock.projectiles.length > 0; t += 1) {
      blockEvs.push(...stepSim(sBlock, { aimX: TURRET_X, aimY: 240, holdFire: false, throttleTier: 2 }));
    }
    expect(wallRet.hp).toBe(0);
    expect(wallRet.shield).toBeGreaterThan(0);
    expect(blockBoss.hp).toBe(50_000);
    expect(blockEvs.filter((e) => e.type === 'resonance_crater').length).toBe(0);
    expect(emBlock.resonanceAnchorY).toBe(wallRet.y);
  });

  it('R156-1e: tidereel returning_blade return-leg #33 terminal kill + #47 Twin Beam Filament defers off-axis kill so refunded dead-center target wins filament anchor', () => {
    const tidereelDef = TURRET_BY_ID.tidereel!;
    const s = createArenaState(15608, 'tidereel', {
      damage: 100,
      pierce: 1, // #33 initialPierceDelta -1 => return pierceLeft = 0 per blade!
      projectileCount: 3,
      spreadRad: 0.2,
      critChance: 0,
      critMultiplier: tidereelDef.stats.critMultiplier,
      knockback: 0,
    });
    s.cardMods.baseArmorShred = 0;
    expect(applyUpgradeCard(s, 'ballistics-terminal-execution', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(s, 'chassis-twin-beam-filament', FULL_POOL)).toBe(true);

    const em = s.expansionMods!;
    injectAsher(s, { x: 80, y: 120, hp: 50_000, maxHp: 50_000 });

    // Launch 3-blade multi-pellet volley and advance to return phase
    s.turret.fireCooldown = 0;
    stepSim(s, { aimX: TURRET_X, aimY: 240, holdFire: true, throttleTier: 1 });
    expect(s.projectiles.length).toBe(3);
    stepBladeToReturnPhase(s, TURRET_X, 240);
    // Keep only the center blade on return leg (simulating side blades already consumed)
    const sorted = [...s.projectiles].sort((a, b) => Math.abs(a.x - TURRET_X) - Math.abs(b.x - TURRET_X));
    const centerBlade = sorted[0]!;
    expect(centerBlade.bladePhase).toBe('return');
    expect(centerBlade.pierceLeft).toBe(0);
    expect(centerBlade.volleyAimAngle).toBeDefined();
    s.projectiles = [centerBlade];

    // Trace exact return arc positions of centerBlade
    const traceSim = JSON.parse(JSON.stringify(s)) as SimState;
    const pts: Array<{ x: number; y: number }> = [];
    for (let t = 0; t < 60 && traceSim.projectiles.length > 0; t += 1) {
      stepSim(traceSim, { aimX: TURRET_X, aimY: 240, holdFire: false, throttleTier: 1 });
      const p = traceSim.projectiles[0];
      if (p) pts.push({ x: p.x, y: p.y });
    }
    expect(pts.length).toBeGreaterThanOrEqual(14);
    const pBlocker = pts[2]!;
    const pCenter = pts[9]!;

    // Place off-axis fragile blocker (center offset from aim ray TURRET_X so currentBaseRank > 2)
    // and dead-center target (x = TURRET_X so currentBaseRank === 0, wide enough for return arc to clip!)
    const offAxisBlocker = injectAsher(s, {
      x: pBlocker.x + (pBlocker.x >= TURRET_X ? 22 : -22),
      y: pBlocker.y,
      radius: 28,
      hp: 50,
      maxHp: 50,
    });
    const deadCenterTarget = injectAsher(s, {
      x: TURRET_X,
      y: pCenter.y,
      radius: Math.max(24, Math.ceil(Math.abs(pCenter.x - TURRET_X)) + 14),
      hp: 20_000,
      maxHp: 20_000,
    });

    let observedReturnDeferral = false;
    for (let t = 0; t < 80 && s.projectiles.length > 0; t += 1) {
      stepSim(s, { aimX: TURRET_X, aimY: 240, holdFire: false, throttleTier: 1 });
      if (!observedReturnDeferral && offAxisBlocker.hp <= 0 && deadCenterTarget.hp === 20_000) {
        expect(s.projectiles.length, 'return blade survived via #33 kill refund').toBe(1);
        expect(
          em.filamentLastVolleyId ?? 0,
          'return-leg off-axis kill must NOT prematurely commit #47 filament anchor',
        ).toBe(0);
        expect(em.filamentPendingVolleys?.length ?? 0).toBeGreaterThan(0);
        observedReturnDeferral = true;
      }
    }

    expect(observedReturnDeferral, 'observed mid-flight #47 pending deferral on return leg').toBe(true);
    expect(offAxisBlocker.hp).toBe(0);
    expect(deadCenterTarget.hp).toBeLessThan(20_000);
    expect(em.filamentLastHitX).toBeCloseTo(deadCenterTarget.x, 2);
    expect(em.filamentLastHitY).toBeCloseTo(deadCenterTarget.y, 2);
  });

  it('AQ-R1-1a: vanilla tidereel (NO #33) grazing off-anchor blocker B=(230,510) with anchor A=(368,480) and target E=(311,480) preserves anchor and detonates 3-stack crater at full damage', () => {
    const tidereelDef = TURRET_BY_ID.tidereel!;
    const tidereelBaseDmg = tidereelDef.stats.damage;
    const s = createArenaState(15609, 'tidereel', {
      critChance: 0,
      knockback: 0,
    });
    s.cardMods.baseArmorShred = 0;
    expect(applyUpgradeCard(s, 'ballistics-resonance-crater', FULL_POOL)).toBe(true);

    const em = s.expansionMods!;
    // Pre-seed reqStacks - 1 stacks on anchor A=(368, 480) with target E=(311, 480) inside anchorRadius
    // (shotsFired=0 => straight-up aim has flankSign=+1, return arc curves left away from A,
    // so ONLY the outbound trajectory segment can reach A).
    const targetE = injectAsher(s, {
      x: 311,
      y: 480,
      radius: 28,
      hp: 50_000,
      maxHp: 50_000,
      isBoss: true,
      entranceComplete: true,
    });
    const blockerB = injectAsher(s, {
      x: 230,
      y: 510,
      radius: 28,
      hp: 50_000,
      maxHp: 50_000,
    });

    const anchorX = 368;
    const anchorY = 480;
    const anchorRPx = anchorRadiusRoad * ROAD_TO_WORLD_SCALE;
    expect(Math.hypot(targetE.x - anchorX, targetE.y - anchorY)).toBeLessThanOrEqual(anchorRPx);
    expect(Math.hypot(blockerB.x - anchorX, blockerB.y - anchorY)).toBeGreaterThan(anchorRPx);

    em.resonanceAnchorX = anchorX;
    em.resonanceAnchorY = anchorY;
    em.resonanceAnchorStacks = reqStacks - 1;
    em.resonanceAnchorExpireTick = s.tick + 600;
    em.resonanceMatchedVolleyId = 0;

    s.turret.heat = 0;
    s.turret.overheated = false;
    s.turret.fireCooldown = 0;
    const evs: SimEvent[] = [];
    evs.push(...stepSim(s, { aimX: TURRET_X, aimY: 200, holdFire: true, throttleTier: 1 }));
    const volleyId = s.projectiles[0]?.volleyId ?? 0;

    let observedPostBlockerPreservation = false;
    for (let t = 0; t < 160 && s.projectiles.length > 0; t += 1) {
      evs.push(...stepSim(s, { aimX: TURRET_X, aimY: 200, holdFire: false, throttleTier: 1 }));
      const hitB = evs.some((e) => e.type === 'hit' && e.targetId === blockerB.id);
      const hitE = evs.some((e) => e.type === 'hit' && e.targetId === targetE.id);
      if (!observedPostBlockerPreservation && hitB && !hitE) {
        expect(
          em.resonanceAnchorStacks,
          'grazing B=(230,510) must NOT wipe anchor A=(368,480)',
        ).toBe(reqStacks - 1);
        expect(em.resonanceAnchorX).toBe(anchorX);
        expect(em.resonanceAnchorY).toBe(anchorY);
        expect(em.resonanceMatchedVolleyIds ?? []).not.toContain(-volleyId);
        observedPostBlockerPreservation = true;
      }
    }

    const hits = getHits(evs);
    const hitB = hits.find((h) => h.targetId === blockerB.id);
    const hitE = hits.find((h) => h.targetId === targetE.id);
    const craters = evs.filter((e) => e.type === 'resonance_crater');

    expect(hitB, 'blade grazes off-anchor blocker B').toBeDefined();
    expect(hitE, 'blade continues to anchored target E').toBeDefined();
    expect(hitE!.damage, 'target E takes full unpenalized tidereel damage').toBeCloseTo(
      tidereelBaseDmg,
      2,
    );
    expect(hitE!.damage).toBeGreaterThan(tidereelBaseDmg * offAnchorMult + 1);
    expect(craters.length, 'detonates 3-stack resonance_crater on A').toBe(1);
    expect(craters[0]!.x).toBe(anchorX);
    expect(craters[0]!.y).toBe(anchorY);
  });

  it('AQ-R1-1b-out: returning_blade outbound projects curHit onto sweep segment — rejects false positive A=(408,510), B=(310,510)', () => {
    // Outbound false-positive rejection: A=(408,510) unreachable from x=270 trajectory even when grazing B=(310,510)
    const sOut = createArenaState(15610, 'tidereel', {
      critChance: 0,
      knockback: 0,
    });
    expect(applyUpgradeCard(sOut, 'ballistics-resonance-crater', FULL_POOL)).toBe(true);
    const emOut = sOut.expansionMods!;

    injectAsher(sOut, { x: 408, y: 510, radius: 28, hp: 50_000, maxHp: 50_000 });
    const blockerOut = injectAsher(sOut, { x: 310, y: 510, radius: 28, hp: 50_000, maxHp: 50_000 });

    emOut.resonanceAnchorX = 408;
    emOut.resonanceAnchorY = 510;
    emOut.resonanceAnchorStacks = reqStacks - 1;
    emOut.resonanceAnchorExpireTick = sOut.tick + 600;
    emOut.resonanceMatchedVolleyId = 0;

    sOut.turret.fireCooldown = 0;
    const outEvs: SimEvent[] = [];
    outEvs.push(...stepSim(sOut, { aimX: TURRET_X, aimY: 200, holdFire: true, throttleTier: 1 }));
    let hitOutBlocker = false;
    for (let t = 0; t < 60 && sOut.projectiles.length > 0; t += 1) {
      outEvs.push(...stepSim(sOut, { aimX: TURRET_X, aimY: 200, holdFire: false, throttleTier: 1 }));
      if (outEvs.some((e) => e.type === 'hit' && e.targetId === blockerOut.id)) {
        hitOutBlocker = true;
        expect(
          emOut.resonancePendingVolleyId ?? 0,
          'outbound: unreachable A=(408,510) must NOT set pendingVolleyId',
        ).toBe(0);
        expect(emOut.resonanceAnchorX, 'outbound: anchor resets immediately to B=(310,510)').toBe(
          blockerOut.x,
        );
        expect(emOut.resonanceAnchorY).toBe(blockerOut.y);
        expect(emOut.resonanceAnchorStacks).toBe(1);
        break;
      }
    }
    expect(hitOutBlocker, 'outbound blade grazed B=(310,510)').toBe(true);
  });

  it('AQ-R1-1b-ret: returning_blade return projects curHit onto sweep segment — rejects false positive A=(pn.x-135,pn.y), B=(pn.x-40,pn.y)', () => {
    // Return false-positive rejection: A=(pn.x-135, pn.y) unreachable from return arc even when grazing B=(pn.x-40, pn.y)
    const sRet = createArenaState(15611, 'tidereel', {
      critChance: 0,
      knockback: 0,
    });
    expect(applyUpgradeCard(sRet, 'ballistics-resonance-crater', FULL_POOL)).toBe(true);
    const emRet = sRet.expansionMods!;
    // Keep combat open and force shotsFired=1 so straight-up aim uses flankSign=-1 (return arc curves RIGHT, away from pn.x-135)
    injectAsher(sRet, { x: 80, y: 120, hp: 50_000, maxHp: 50_000 });
    sRet.turret.shotsFired = 1;
    sRet.turret.fireCooldown = 0;
    stepSim(sRet, { aimX: TURRET_X, aimY: 240, holdFire: true, throttleTier: 1 });
    stepBladeToReturnPhase(sRet, TURRET_X, 240);
    const retBlade = sRet.projectiles[0]!;
    expect(retBlade.bladePhase).toBe('return');
    expect(retBlade.pierceLeft).toBeGreaterThan(0);

    // Trace future return arc point pn
    const traceRet = JSON.parse(JSON.stringify(sRet)) as SimState;
    const retPts: Array<{ x: number; y: number }> = [];
    for (let t = 0; t < 60 && traceRet.projectiles.length > 0; t += 1) {
      stepSim(traceRet, { aimX: TURRET_X, aimY: 240, holdFire: false, throttleTier: 1 });
      const p = traceRet.projectiles[0];
      if (p) retPts.push({ x: p.x, y: p.y });
    }
    expect(retPts.length).toBeGreaterThanOrEqual(8);
    const pn = retPts[4]!;

    const anchorRetX = pn.x - 135;
    const anchorRetY = pn.y;
    injectAsher(sRet, { x: anchorRetX, y: anchorRetY, radius: 28, hp: 50_000, maxHp: 50_000 });
    const blockerRet = injectAsher(sRet, {
      x: pn.x - 40,
      y: pn.y,
      radius: 28,
      hp: 50_000,
      maxHp: 50_000,
    });

    emRet.resonanceAnchorX = anchorRetX;
    emRet.resonanceAnchorY = anchorRetY;
    emRet.resonanceAnchorStacks = reqStacks - 1;
    emRet.resonanceAnchorExpireTick = sRet.tick + 600;
    emRet.resonanceMatchedVolleyId = Math.max(0, (retBlade.volleyId ?? 1) - 1);

    const retEvs: SimEvent[] = [];
    let hitRetBlocker = false;
    for (let t = 0; t < 60 && sRet.projectiles.length > 0; t += 1) {
      retEvs.push(...stepSim(sRet, { aimX: TURRET_X, aimY: 240, holdFire: false, throttleTier: 1 }));
      if (retEvs.some((e) => e.type === 'hit' && e.targetId === blockerRet.id)) {
        hitRetBlocker = true;
        expect(
          emRet.resonancePendingVolleyId ?? 0,
          'return: unreachable A=(pn.x-135, pn.y) must NOT set pendingVolleyId',
        ).toBe(0);
        expect(emRet.resonanceAnchorX, 'return: anchor resets immediately to B=(pn.x-40, pn.y)').toBeCloseTo(
          blockerRet.x,
          4,
        );
        expect(emRet.resonanceAnchorY).toBeCloseTo(blockerRet.y, 4);
        expect(emRet.resonanceAnchorStacks).toBe(1);
        break;
      }
    }
    expect(hitRetBlocker, 'return blade grazed B=(pn.x-40, pn.y)').toBe(true);
  });

  it('AQ-R1-2a: #33 + #34 + #26 Furnace Overpressure proc kill on off-anchor blocker preserves Boss anchor and detonates 3-stack crater at full damage', () => {
    const baseDmg = 100;
    const critMult = 2.0;
    const termMult = TERMINAL_33_EFF.terminalDamageMultiplier;
    const furnaceBlastRadiusRoad = FURNACE_26_EFF.blastRadiusRoadUnits;

    const s = createArenaState(15612, 'ridgebreaker', {
      damage: baseDmg,
      pierce: 1, // #33 initialPierceDelta=-1 => starting pierceLeft=0 (1st hit is terminal!)
      critChance: 0,
      critMultiplier: critMult,
      pierceDamageRamp: 0,
      projectileSpeed: 900,
      range: 1_200,
    });
    s.cardMods.baseArmorShred = 0;
    expect(applyUpgradeCard(s, 'ballistics-terminal-execution', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(s, 'ballistics-resonance-crater', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(s, 'chassis-furnace-overpressure', FULL_POOL)).toBe(true);

    const em = s.expansionMods!;
    const blockerDist = 360;
    const bossDist = Math.max(
      700,
      blockerDist + Math.ceil(Math.max(anchorRadiusRoad, furnaceBlastRadiusRoad)) + 80,
    );
    const boss = injectAsher(s, {
      x: TURRET_X,
      y: roadDistToY(bossDist),
      hp: 50_000,
      maxHp: 50_000,
      isBoss: true,
      entranceComplete: true,
    });

    for (let shot = 0; shot < reqStacks - 1; shot += 1) {
      s.turret.heat = 0;
      s.turret.overheated = false;
      fireAndDrain(s, TURRET_X, 80, 120);
    }
    expect(em.resonanceAnchorStacks).toBe(reqStacks - 1);

    // Arm #26 Furnace Overpressure with 3 stacks
    const furnaceStacks = Math.min(3, FURNACE_26_EFF.maxStacks);
    em.furnaceStacks = furnaceStacks;
    em.furnaceOverpressureArmed = true;

    const directBonusMult = 1 + furnaceStacks * FURNACE_26_EFF.directDamageBonusPerStack;
    const expectedBlockerDirect = baseDmg * directBonusMult * offAnchorMult * termMult * critMult;
    const expectedFurnaceBlast = Math.min(
      FURNACE_26_EFF.blastDamageCap,
      furnaceStacks * FURNACE_26_EFF.blastDamagePerStack,
    );
    // Blocker SURVIVES direct hit, then DIES to #26 Furnace Overpressure blast inside onMainHitAsherExpansion!
    const blockerHp = Math.ceil(expectedBlockerDirect) + Math.max(10, Math.floor(expectedFurnaceBlast * 0.25));
    expect(blockerHp).toBeGreaterThan(expectedBlockerDirect);
    expect(blockerHp).toBeLessThan(expectedBlockerDirect + expectedFurnaceBlast - 1);

    const blocker = injectAsher(s, {
      x: TURRET_X,
      y: roadDistToY(blockerDist),
      hp: blockerHp,
      maxHp: blockerHp,
    });

    s.turret.heat = 0;
    s.turret.overheated = false;
    s.turret.fireCooldown = 0;
    const evs: SimEvent[] = [];
    evs.push(...stepSim(s, { aimX: TURRET_X, aimY: 80, holdFire: true, throttleTier: 1 }));
    const volleyId = s.projectiles[0]?.volleyId ?? 0;
    let checkedMidFlight = false;
    for (let t = 0; t < 120 && s.projectiles.length > 0; t += 1) {
      evs.push(...stepSim(s, { aimX: TURRET_X, aimY: 80, holdFire: false, throttleTier: 1 }));
      if (!checkedMidFlight && blocker.hp <= 0) {
        const hitBossYet = evs.some((e) => e.type === 'hit' && e.targetId === boss.id);
        if (!hitBossYet) {
          expect(
            em.resonanceAnchorStacks,
            '#26 proc kill must preserve Boss anchor stacks mid-flight',
          ).toBe(reqStacks - 1);
          expect(em.resonanceMatchedVolleyIds ?? []).not.toContain(-volleyId);
          checkedMidFlight = true;
        }
      }
    }

    const hits = getHits(evs);
    const blockerDirectHit = hits.find((h) => h.targetId === blocker.id);
    const bossDirectHit = hits.find((h) => h.targetId === boss.id);
    const furnaceBlasts = evs.filter((e) => e.type === 'furnace_blast');
    const craters = evs.filter((e) => e.type === 'resonance_crater');

    expect(checkedMidFlight, '#26 killed blocker before reaching Boss').toBe(true);
    expect(blocker.hp).toBe(0);
    expect(blockerDirectHit).toBeDefined();
    expect(blockerDirectHit!.damage, 'direct hit alone did NOT kill blocker').toBeLessThan(blockerHp);
    expect(furnaceBlasts.length, '#26 furnace_blast fired').toBe(1);
    expect(bossDirectHit, '#33 refunded shot reaches Boss').toBeDefined();
    expect(bossDirectHit!.damage, 'Boss takes full anchored furnace-boosted damage (no off-anchor penalty)').toBeCloseTo(
      baseDmg * directBonusMult,
      2,
    );
    expect(bossDirectHit!.damage).toBeGreaterThan(baseDmg * directBonusMult * offAnchorMult + 1);
    expect(craters.length, 'detonates 3-stack resonance_crater on Boss').toBe(1);
    expect(craters[0]!.x).toBe(boss.x);
    expect(craters[0]!.y).toBe(boss.y);
  });

  it('AQ-R1-2b: #33 + #34 + #30 Capacitor Strike proc kill on off-anchor blocker preserves Boss anchor and detonates 3-stack crater at full damage', () => {
    const baseDmg = 100;
    const critMult = 2.0;
    const termMult = TERMINAL_33_EFF.terminalDamageMultiplier;
    const capChainRadiusRoad = CAPACITOR_30_EFF.chainRadiusRoadUnits;

    const capNoConflict: AnyUpgradeCardDef = {
      ...CAPACITOR_30_CARD,
      id: 'test-aq-capacitor-no-conflict',
      draftPolicy: {
        ...CAPACITOR_30_CARD.draftPolicy,
        conflictsWithCardIds: [],
      },
    };
    const pool = [...FULL_POOL, capNoConflict];
    const s = createArenaState(15613, 'ridgebreaker', {
      damage: baseDmg,
      pierce: 1, // #33 initialPierceDelta=-1 => starting pierceLeft=0 (1st hit is terminal!)
      critChance: 0,
      critMultiplier: critMult,
      pierceDamageRamp: 0,
      projectileSpeed: 900,
      range: 1_200,
    });
    s.cardMods.baseArmorShred = 0;
    expect(applyUpgradeCard(s, 'ballistics-terminal-execution', pool)).toBe(true);
    expect(applyUpgradeCard(s, 'ballistics-resonance-crater', pool)).toBe(true);
    expect(applyUpgradeCard(s, capNoConflict.id, pool)).toBe(true);

    const em = s.expansionMods!;
    const blockerDist = 360;
    const bossDist = Math.max(
      680,
      blockerDist + Math.ceil(Math.max(anchorRadiusRoad, capChainRadiusRoad)) + 80,
    );
    const boss = injectAsher(s, {
      x: TURRET_X,
      y: roadDistToY(bossDist),
      hp: 50_000,
      maxHp: 50_000,
      isBoss: true,
      entranceComplete: true,
    });

    for (let shot = 0; shot < reqStacks - 1; shot += 1) {
      s.turret.heat = 0;
      s.turret.overheated = false;
      fireAndDrain(s, TURRET_X, 80, 120);
    }
    expect(em.resonanceAnchorStacks).toBe(reqStacks - 1);

    // Arm #30 Capacitor Strike at hitsRequired - 1 so hitting blocker triggers the sky strike on blocker
    em.capacitorChargeCount = Math.max(0, CAPACITOR_30_EFF.hitsRequired - 1);
    em.capacitorCooldownTicks = 0;

    // With #30 active, normal & terminal guaranteed crits are zeroed => direct terminal hit = baseDmg * offAnchorMult * termMult
    const expectedBlockerDirect = baseDmg * offAnchorMult * termMult;
    const expectedCapStrike = Math.min(
      CAPACITOR_30_EFF.damageCap,
      CAPACITOR_30_EFF.baseDamage + CAPACITOR_30_EFF.baseDamageScale * baseDmg,
    );
    const blockerHp = Math.ceil(expectedBlockerDirect) + Math.max(5, Math.floor(expectedCapStrike * 0.35));
    expect(blockerHp).toBeGreaterThan(expectedBlockerDirect);
    expect(blockerHp).toBeLessThan(expectedBlockerDirect + expectedCapStrike - 1);

    const blocker = injectAsher(s, {
      x: TURRET_X,
      y: roadDistToY(blockerDist),
      hp: blockerHp,
      maxHp: blockerHp,
    });

    s.turret.heat = 0;
    s.turret.overheated = false;
    s.turret.fireCooldown = 0;
    const evs: SimEvent[] = [];
    evs.push(...stepSim(s, { aimX: TURRET_X, aimY: 80, holdFire: true, throttleTier: 1 }));
    const volleyId = s.projectiles[0]?.volleyId ?? 0;
    let checkedMidFlight = false;
    for (let t = 0; t < 120 && s.projectiles.length > 0; t += 1) {
      evs.push(...stepSim(s, { aimX: TURRET_X, aimY: 80, holdFire: false, throttleTier: 1 }));
      if (!checkedMidFlight && blocker.hp <= 0) {
        const hitBossYet = evs.some((e) => e.type === 'hit' && e.targetId === boss.id);
        if (!hitBossYet) {
          expect(
            em.resonanceAnchorStacks,
            '#30 proc kill must preserve Boss anchor stacks mid-flight',
          ).toBe(reqStacks - 1);
          expect(em.resonanceMatchedVolleyIds ?? []).not.toContain(-volleyId);
          checkedMidFlight = true;
        }
      }
    }

    const hits = getHits(evs);
    const blockerDirectHit = hits.find((h) => h.targetId === blocker.id);
    const bossDirectHit = hits.find((h) => h.targetId === boss.id);
    const capStrikes = evs.filter((e) => e.type === 'capacitor_strike');
    const craters = evs.filter((e) => e.type === 'resonance_crater');

    expect(checkedMidFlight, '#30 killed blocker before reaching Boss').toBe(true);
    expect(blocker.hp).toBe(0);
    expect(blockerDirectHit).toBeDefined();
    expect(blockerDirectHit!.damage, 'direct hit alone did NOT kill blocker').toBeLessThan(blockerHp);
    expect(capStrikes.length, '#30 capacitor_strike fired').toBe(1);
    expect(bossDirectHit, '#33 refunded shot reaches Boss').toBeDefined();
    expect(bossDirectHit!.damage, 'Boss takes full anchored damage (no off-anchor penalty)').toBeCloseTo(
      baseDmg,
      2,
    );
    expect(bossDirectHit!.damage).toBeGreaterThan(baseDmg * offAnchorMult + 1);
    expect(craters.length, 'detonates 3-stack resonance_crater on Boss').toBe(1);
    expect(craters[0]!.x).toBe(boss.x);
    expect(craters[0]!.y).toBe(boss.y);
  });
});

// ===========================================================================
// 2. @tide-sys R79-1 [P1] — Live #12 farPierceBonus + #33 single non-kill terminal crit budget
// ===========================================================================
describe('Core Slice AQ (R79-1 [P1]) — #12 farPierceBonus + #33 Terminal Execution never double-dips non-kill terminal crits', () => {
  const maxStartPierce = TERMINAL_33_EFF.maxStartingPierceLeft ?? 2;
  const termMult = TERMINAL_33_EFF.terminalDamageMultiplier;
  const farThreshold = SNIPER_12_EFF.farThreshold;
  const farDmgMult = SNIPER_12_EFF.farDamageMultiplier;
  const liveFarPierceBonus = SNIPER_12_EFF.farPierceBonus ?? 0;

  it('R79-1a: live #12 (farPierceBonus >= 1) + #33 on 4+ far targets (0 kills) fires #33 135% terminal crit ONLY once on Hit 3, NOT a 2nd free terminal crit on Hit 4', () => {
    expect(liveFarPierceBonus, 'precondition: live #12 has farPierceBonus >= 1').toBeGreaterThanOrEqual(1);

    const detSniper = cloneSniperCard('test-aq-sniper-det', {
      farCritChanceBonus: 0,
      farPierceBonus: liveFarPierceBonus,
    });
    const pool = [...FULL_POOL, detSniper];

    for (const turretId of ['ridgebreaker', 'ashlance'] as const) {
      const baseDmg = 100;
      const critMult = 2.0;
      const s = createArenaState(
        79101,
        turretId,
        {
          damage: baseDmg,
          pierce: maxStartPierce + 4,
          critChance: 0,
          critMultiplier: critMult,
          pierceDamageRamp: 0,
          projectileSpeed: 900,
        },
        [detSniper],
      );
      s.cardMods.baseArmorShred = 0;
      expect(applyUpgradeCard(s, 'ballistics-terminal-execution', pool)).toBe(true);
      expect(applyUpgradeCard(s, detSniper.id, pool)).toBe(true);

      const expectedHits = maxStartPierce + 1 + liveFarPierceBonus;
      const targets: Asher[] = [];
      for (let i = 0; i < expectedHits + 1; i += 1) {
        targets.push(
          injectAsher(s, {
            x: TURRET_X,
            y: roadDistToY(farThreshold + 30 + i * 55),
            hp: 5_000,
            maxHp: 5_000,
          }),
        );
      }

      const hits = getHits(fireAndDrain(s, TURRET_X, 80, 120));
      expect(hits.length, `${turretId} hits base+1+farPierceBonus targets`).toBe(expectedHits);

      const expectedNormalDmg = baseDmg * farDmgMult;
      const expectedTermDmg = baseDmg * farDmgMult * termMult * critMult;

      // Hits 1..maxStartPierce: normal far damage
      for (let i = 0; i < maxStartPierce; i += 1) {
        expect(hits[i]!.isCrit).toBe(false);
        expect(hits[i]!.damage).toBeCloseTo(expectedNormalDmg, 2);
      }
      // Hit maxStartPierce + 1 (Hit 3): the SINGLE non-kill #33 terminal guaranteed crit!
      expect(hits[maxStartPierce]!.isCrit, `${turretId} Hit 3 is #33 terminal crit`).toBe(true);
      expect(hits[maxStartPierce]!.damage).toBeCloseTo(expectedTermDmg, 2);

      // Follow-through hit(s) granted by #12 farPierceBonus: normal far damage, NEVER a 2nd free #33 terminal crit!
      for (let i = maxStartPierce + 1; i < expectedHits; i += 1) {
        expect(
          hits[i]!.isCrit,
          `${turretId} follow-through Hit ${i + 1} MUST NOT trigger a 2nd free non-kill #33 terminal crit`,
        ).toBe(false);
        expect(hits[i]!.damage).toBeCloseTo(expectedNormalDmg, 2);
      }
      expect(targets[expectedHits]!.hp, 'target beyond farPierceBonus remains untouched').toBe(5_000);
    }

    // Also verify LIVE UPGRADE_CARDS #12 directly (with live farCritChanceBonus > 0):
    // Across 40 shots, Hit 3 ALWAYS hits at terminalDamageMultiplier * critMult, while Hit 4 NEVER gets terminalDamageMultiplier!
    const liveSim = createArenaState(79102, 'ridgebreaker', {
      damage: 100,
      pierce: maxStartPierce + 4,
      critChance: 0,
      critMultiplier: 2.0,
      pierceDamageRamp: 0,
      coolRate: 0,
      maxHeat: 100_000,
      projectileSpeed: 20_000,
    });
    liveSim.cardMods.baseArmorShred = 0;
    expect(applyUpgradeCard(liveSim, 'ballistics-terminal-execution', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(liveSim, SNIPER_12_CARD.id, FULL_POOL)).toBe(true);

    const expectedTermDmg = 100 * farDmgMult * termMult * 2.0;
    const expectedNormalCritDmg = 100 * farDmgMult * 2.0;
    const expectedNormalDmg = 100 * farDmgMult;
    let hit4Crits = 0;
    for (let shot = 0; shot < 40; shot += 1) {
      liveSim.ashers.length = 0;
      liveSim.projectiles.length = 0;
      liveSim.turret.heat = 0;
      for (let i = 0; i < maxStartPierce + 2; i += 1) {
        injectAsher(liveSim, {
          x: TURRET_X,
          y: roadDistToY(farThreshold + 30 + i * 50),
          hp: 5_000,
          maxHp: 5_000,
        });
      }
      const hits = getHits(fireAndDrain(liveSim, TURRET_X, 80, 30));
      expect(hits.length).toBe(maxStartPierce + 1 + liveFarPierceBonus);
      expect(hits[maxStartPierce]!.isCrit).toBe(true);
      expect(hits[maxStartPierce]!.damage).toBeCloseTo(expectedTermDmg, 2);
      const hit4 = hits[maxStartPierce + 1]!;
      if (hit4.isCrit) {
        hit4Crits += 1;
        // Even on a legitimate 50%-halved farCritChanceBonus roll, Hit 4 NEVER receives #33's terminalDamageMultiplier!
        expect(hit4.damage).toBeCloseTo(expectedNormalCritDmg, 2);
      } else {
        expect(hit4.damage).toBeCloseTo(expectedNormalDmg, 2);
      }
    }
    expect(hit4Crits, 'Hit 4 must not be guaranteed crit across 40 shots').toBeLessThan(20);
  });

  it('R79-1b: follow-through kill on Hit 4 does NOT grant phantom #33 refund; legitimate Hit 3 kill DOES earn refunded Hit 5 terminal crit; farPierceBonus=2 grants 0 extra terminal crits', () => {
    const detSniper1 = cloneSniperCard('test-aq-sniper-1', { farCritChanceBonus: 0, farPierceBonus: 1 });
    const detSniper2 = cloneSniperCard('test-aq-sniper-2', { farCritChanceBonus: 0, farPierceBonus: 2 });
    const pool = [...FULL_POOL, detSniper1, detSniper2];

    // 1. Hit 3 survives -> #12 grants +1 -> Hit 4 KILLS fragile enemy -> NO phantom #33 kill-refund into Hit 5!
    const sNoPhantom = createArenaState(
      79103,
      'ridgebreaker',
      { damage: 100, pierce: maxStartPierce + 4, critChance: 0, critMultiplier: 2.0, pierceDamageRamp: 0 },
      [detSniper1],
    );
    sNoPhantom.cardMods.baseArmorShred = 0;
    expect(applyUpgradeCard(sNoPhantom, 'ballistics-terminal-execution', pool)).toBe(true);
    expect(applyUpgradeCard(sNoPhantom, detSniper1.id, pool)).toBe(true);
    const npTargets = [
      injectAsher(sNoPhantom, { y: roadDistToY(farThreshold + 30), hp: 5_000 }),
      injectAsher(sNoPhantom, { y: roadDistToY(farThreshold + 80), hp: 5_000 }),
      injectAsher(sNoPhantom, { y: roadDistToY(farThreshold + 130), hp: 5_000 }), // Hit 3 survives (terminal #1)
      injectAsher(sNoPhantom, { y: roadDistToY(farThreshold + 180), hp: 20 }), // Hit 4 dies (non-terminal -> NO refund!)
      injectAsher(sNoPhantom, { y: roadDistToY(farThreshold + 230), hp: 5_000 }), // Hit 5 MUST stay untouched!
    ];
    const npHits = getHits(fireAndDrain(sNoPhantom));
    expect(npHits.length).toBe(4);
    expect(npHits.map((h) => h.isCrit)).toEqual([false, false, true, false]);
    expect(npTargets[3]!.hp).toBe(0);
    expect(npTargets[4]!.hp, 'non-terminal Hit 4 kill must NOT refund #33 pierce into Hit 5').toBe(5_000);

    // 2. Hit 3 KILLS -> earns #33 kill-refund (+2) -> Hit 4 normal -> Hit 5 earns legitimate terminal crit -> #12 grants +1 -> Hit 6 normal (NOT a 3rd terminal crit)!
    const sEarned = createArenaState(
      79104,
      'ridgebreaker',
      { damage: 100, pierce: maxStartPierce + 4, critChance: 0, critMultiplier: 2.0, pierceDamageRamp: 0, range: 1_200 },
      [detSniper1],
    );
    sEarned.cardMods.baseArmorShred = 0;
    expect(applyUpgradeCard(sEarned, 'ballistics-terminal-execution', pool)).toBe(true);
    expect(applyUpgradeCard(sEarned, detSniper1.id, pool)).toBe(true);
    const earnedTargets = [
      injectAsher(sEarned, { y: roadDistToY(farThreshold + 20), hp: 5_000 }),
      injectAsher(sEarned, { y: roadDistToY(farThreshold + 60), hp: 5_000 }),
      injectAsher(sEarned, { y: roadDistToY(farThreshold + 100), hp: 50 }), // Hit 3 KILLS -> #33 refund #1 (+2)
      injectAsher(sEarned, { y: roadDistToY(farThreshold + 140), hp: 5_000 }), // Hit 4 normal
      injectAsher(sEarned, { y: roadDistToY(farThreshold + 180), hp: 5_000 }), // Hit 5 earns terminal #2 -> #12 grants +1
      injectAsher(sEarned, { y: roadDistToY(farThreshold + 220), hp: 5_000 }), // Hit 6 normal follow-through
      injectAsher(sEarned, { y: roadDistToY(farThreshold + 260), hp: 5_000 }), // Hit 7 untouched
    ];
    const earnedHits = getHits(fireAndDrain(sEarned));
    expect(earnedHits.length).toBe(6);
    expect(earnedHits.map((h) => h.isCrit)).toEqual([false, false, true, false, true, false]);
    expect(earnedTargets[6]!.hp).toBe(5_000);

    // 3. farPierceBonus = 2 with 0 kills: Hit 3 terminal crit, Hits 4 & 5 normal follow-through, Hit 6 untouched!
    const sBonus2 = createArenaState(
      79105,
      'ridgebreaker',
      { damage: 100, pierce: maxStartPierce + 4, critChance: 0, critMultiplier: 2.0, pierceDamageRamp: 0 },
      [detSniper2],
    );
    sBonus2.cardMods.baseArmorShred = 0;
    expect(applyUpgradeCard(sBonus2, 'ballistics-terminal-execution', pool)).toBe(true);
    expect(applyUpgradeCard(sBonus2, detSniper2.id, pool)).toBe(true);
    const b2Targets = [30, 75, 120, 165, 210, 255].map((off) =>
      injectAsher(sBonus2, { y: roadDistToY(farThreshold + off), hp: 5_000 }),
    );
    const b2Hits = getHits(fireAndDrain(sBonus2));
    expect(b2Hits.length).toBe(5);
    expect(b2Hits.map((h) => h.isCrit)).toEqual([false, false, true, false, false]);
    expect(b2Targets[5]!.hp).toBe(5_000);
  });

  it('R79-1c: mid-flight JSON round-trip after Hit 3 preserves linear terminalExecutionsUsed bit-identically with 0x54455831 hash coverage', () => {
    const detSniper1 = cloneSniperCard('test-aq-sniper-rt', { farCritChanceBonus: 0, farPierceBonus: 1 });
    const pool = [...FULL_POOL, detSniper1];

    const build = (): { s: SimState; targets: Asher[] } => {
      const s = createArenaState(
        79106,
        'ridgebreaker',
        {
          damage: 100,
          pierce: maxStartPierce + 4,
          critChance: 0,
          critMultiplier: 2.0,
          pierceDamageRamp: 0,
          projectileSpeed: 800,
        },
        [detSniper1],
      );
      s.cardMods.baseArmorShred = 0;
      expect(applyUpgradeCard(s, 'ballistics-terminal-execution', pool)).toBe(true);
      expect(applyUpgradeCard(s, detSniper1.id, pool)).toBe(true);
      const targets = [30, 90, 150, 210].map((off) =>
        injectAsher(s, { y: roadDistToY(farThreshold + off), hp: 5_000 }),
      );
      return { s, targets };
    };

    const runA = build();
    let cloned: SimState | null = null;
    const hit4CritsA: boolean[] = [];
    const hit4CritsClone: boolean[] = [];

    for (let t = 0; t < 120; t += 1) {
      const inp: SimInput = { aimX: TURRET_X, aimY: 80, holdFire: t === 0, throttleTier: 1 };
      const evA = stepSim(runA.s, inp);
      for (const h of getHits(evA)) {
        if (h.targetId === runA.targets[3]!.id) hit4CritsA.push(h.isCrit);
      }
      if (cloned !== null) {
        const evC = stepSim(cloned, inp);
        for (const h of getHits(evC)) {
          if (h.targetId === runA.targets[3]!.id) hit4CritsClone.push(h.isCrit);
        }
        expect(hashSimState(cloned)).toBe(hashSimState(runA.s));
      } else if (runA.targets[2]!.hp < 5_000 && runA.targets[3]!.hp === 5_000) {
        const proj = runA.s.projectiles[0]!;
        expect(proj.terminalExecutionsUsed).toBe(1);
        expect(proj.farPierceGranted).toBe(true);
        const h1 = hashSimState(runA.s);
        proj.terminalExecutionsUsed = 0;
        expect(hashSimState(runA.s), '0x54455831 hashes linear terminalExecutionsUsed').not.toBe(h1);
        proj.terminalExecutionsUsed = 1;
        cloned = JSON.parse(JSON.stringify(runA.s)) as SimState;
        expect(hashSimState(cloned)).toBe(h1);
      }
      if (runA.s.projectiles.length === 0 && t > 5) break;
    }

    expect(cloned).not.toBeNull();
    expect(hit4CritsA).toEqual([false]);
    expect(hit4CritsClone).toEqual([false]);
  });
});

// ===========================================================================
// 3. @tide-sys R79-4 [P1] — #41 Volatile Ashfall breach vs #13 Ablative Plates
// ===========================================================================
describe('Core Slice AQ (R79-4 [P1]) — #41 volatile breach never allows 1 #13 plate to swallow both contact breach and external detonation', () => {
  const volatileDmg = VOLATILE_41_EFF.nearBlastTurretDamage;
  const safeDistPx = VOLATILE_41_EFF.safeDistanceRoadUnits * ROAD_TO_WORLD_SCALE;
  const glassMult = GLASS_20_EFF.incomingDamageMultiplier;
  const unshieldedMult = AEGIS_DISCHARGE_49_EFF.unshieldedIncomingDamageMultiplier;
  const trenchMeleeMult = TRENCH_52_EFF.meleeDamageTakenMultiplier;
  const counterHeatRefund = COUNTER_15_EFF.heatRefundOnHit ?? 0;

  it('R79-4a: ready #13 Aegis blocks ONLY contact breach (+ breach heat), while separate #41 external detonation STILL lands (never 44 -> 0 double-swallow)', () => {
    const state = createArenaState(79401, 'ridgebreaker');
    expect(applyUpgradeCard(state, 'survival-ablative-plates', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(state, 'tide-volatile-ashfall', FULL_POOL)).toBe(true);
    state.cardMods.aegisReady = true;
    state.hp = 100;
    state.turret.heat = 0;
    state.tideState.breachedInTide = 0;

    const contactDmg = 18;
    const breacher = injectAsher(state, {
      x: TURRET_X,
      y: DEFENSE_LINE_Y - 1,
      speed: 200,
      vy: 200,
      contactDamage: contactDmg,
      turretHeatOnHit: 12,
      isVolatileAshfall: true,
    });
    // Distant anchor so tide stays in combat
    injectAsher(state, { x: TURRET_X - 90, y: 220, hp: 5_000, maxHp: 5_000, speed: 0 });

    const events = stepSim(state, IDLE_INPUT);
    const hits = events.filter((e): e is TurretHitEvent => e.type === 'turret_hit');
    const blasts = events.filter(
      (e): e is VolatileAshfallBlastEvent => e.type === 'volatile_ashfall_blast' && e.hitTurret === true,
    );

    expect(state.cardMods.aegisReady, '#13 plate consumed by blocked contact hit').toBe(false);
    expect(state.turret.heat, 'breach heat belonged to blocked contact hit -> stays 0').toBe(0);
    // Exact contract: contact (18) blocked by #13, separate volatile blast (26) lands -> 100 - 26 = 74 (NOT 100 and NOT 56!)
    expect(state.hp).toBeCloseTo(100 - volatileDmg, 2);
    expect(state.tideState.breachedInTide).toBe(1);
    expect(hits.length).toBe(2);
    const blockedBreach = hits.find((h) => h.attackKind === 'breach');
    const volHit = hits.find((h) => h.attackKind === undefined);
    expect(blockedBreach?.targetId).toBe(breacher.id);
    expect(blockedBreach?.blockedByAegis).toBe(true);
    expect(blockedBreach?.damage).toBe(0);
    expect(blockedBreach?.appliedHeat).toBe(0);
    expect(volHit?.blockedByAegis).not.toBe(true);
    expect(volHit?.damage).toBeCloseTo(volatileDmg, 2);
    expect(blasts.length).toBe(1);
    expect(blasts[0]!.damage).toBeCloseTo(volatileDmg, 2);

    // With #20 incomingDamageMultiplier: #13 still blocks contact only, volatile blast scales by glassMult!
    const sGlass = createArenaState(79402, 'ashrain');
    expect(applyUpgradeCard(sGlass, 'survival-ablative-plates', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(sGlass, 'tide-volatile-ashfall', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(sGlass, 'tide-glass-bounty', FULL_POOL)).toBe(true);
    sGlass.cardMods.aegisReady = true;
    sGlass.hp = 100;
    injectAsher(sGlass, {
      x: TURRET_X,
      y: DEFENSE_LINE_Y - 1,
      speed: 200,
      vy: 200,
      contactDamage: contactDmg,
      isVolatileAshfall: true,
    });
    injectAsher(sGlass, { x: TURRET_X - 90, y: 220, hp: 5_000, maxHp: 5_000, speed: 0 });
    const glassEvs = stepSim(sGlass, IDLE_INPUT);
    const expectedScaledVol = round2(volatileDmg * glassMult);
    expect(sGlass.hp).toBeCloseTo(100 - expectedScaledVol, 2);
    const glassBlasts = glassEvs.filter(
      (e): e is VolatileAshfallBlastEvent => e.type === 'volatile_ashfall_blast' && e.hitTurret === true,
    );
    expect(glassBlasts.length).toBe(1);
    expect(glassBlasts[0]!.damage).toBeCloseTo(expectedScaledVol, 2);
    expect(ABLATIVE_13_EFF.rechargeSec).toBeGreaterThan(0);
  });

  it('R79-4b: tactical monotonicity & full defense-card parity (near-line kill vs breach, contactDamage=0, #52 baffle, #49 unshielded, #51 bulkhead, #15 counter-salvo)', () => {
    // 1. Near-line kill (<= safeDistance, single hit) with #13 ready -> 0 damage (strictly better than letting it breach!)
    const sNear = createArenaState(79403, 'ridgebreaker', {
      damage: 80,
      pierce: 0,
      projectileSpeed: 20_000,
    });
    expect(applyUpgradeCard(sNear, 'survival-ablative-plates', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(sNear, 'tide-volatile-ashfall', FULL_POOL)).toBe(true);
    sNear.cardMods.aegisReady = true;
    sNear.hp = 100;
    injectAsher(sNear, {
      x: TURRET_X,
      y: DEFENSE_LINE_Y - Math.min(50, safeDistPx * 0.5),
      hp: 20,
      maxHp: 125,
      isVolatileAshfall: true,
    });
    injectAsher(sNear, { x: TURRET_X - 90, y: 220, hp: 5_000, maxHp: 5_000 });
    const nearEvs = stepSim(sNear, {
      aimX: TURRET_X,
      aimY: DEFENSE_LINE_Y - 50,
      holdFire: true,
      throttleTier: 1,
    });
    expect(sNear.hp, 'near-line kill is a single hit -> #13 blocks it completely for 0 dmg').toBe(100);
    expect(sNear.cardMods.aegisReady).toBe(false);
    expect(nearEvs.filter((e) => e.type === 'volatile_ashfall_blast' && e.hitTurret)).toHaveLength(0);

    // 2. contactDamage === 0 breach with #13 ready: Hit 1 deals 0 (keeps #13 ready) -> #13 blocks Hit 2 (0 dmg, 0 blast)
    const sZeroContact = createArenaState(79404, 'ridgebreaker');
    expect(applyUpgradeCard(sZeroContact, 'survival-ablative-plates', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(sZeroContact, 'tide-volatile-ashfall', FULL_POOL)).toBe(true);
    sZeroContact.cardMods.aegisReady = true;
    sZeroContact.hp = 100;
    injectAsher(sZeroContact, {
      x: TURRET_X,
      y: DEFENSE_LINE_Y - 1,
      speed: 200,
      vy: 200,
      contactDamage: 0,
      isVolatileAshfall: true,
    });
    injectAsher(sZeroContact, { x: TURRET_X - 90, y: 220, hp: 5_000, maxHp: 5_000 });
    const zeroEvs = stepSim(sZeroContact, IDLE_INPUT);
    expect(sZeroContact.hp).toBe(100);
    expect(sZeroContact.cardMods.aegisReady).toBe(false);
    expect(zeroEvs.filter((e) => e.type === 'volatile_ashfall_blast' && e.hitTurret)).toHaveLength(0);

    // 3. Without #13 (+ #52 Trench Baffle control): breach deals contact*meleeMult + volatileDmg, 1 breach count
    const sBaffle = createArenaState(79405, 'ridgebreaker');
    expect(applyUpgradeCard(sBaffle, 'tide-volatile-ashfall', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(sBaffle, 'survival-trench-baffle', FULL_POOL)).toBe(true);
    sBaffle.hp = 100;
    sBaffle.tideState.breachedInTide = 0;
    injectAsher(sBaffle, {
      x: TURRET_X,
      y: DEFENSE_LINE_Y - 1,
      speed: 200,
      vy: 200,
      contactDamage: 10,
      isVolatileAshfall: true,
    });
    injectAsher(sBaffle, { x: TURRET_X - 90, y: 220, hp: 5_000, maxHp: 5_000 });
    stepSim(sBaffle, IDLE_INPUT);
    expect(sBaffle.hp).toBeCloseTo(100 - round2(10 * trenchMeleeMult) - volatileDmg, 2);
    expect(sBaffle.tideState.breachedInTide).toBe(1);

    // 4. #13 + #49 unshielded: #13 blocks contact, Hit 2 volatile blast takes unshieldedMult
    const s49 = createArenaState(79406, 'ridgebreaker');
    expect(applyUpgradeCard(s49, 'survival-ablative-plates', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(s49, 'tide-volatile-ashfall', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(s49, 'survival-aegis-discharge', FULL_POOL)).toBe(true);
    s49.cardMods.aegisReady = true;
    s49.cardMods.ventBarrierHp = 0;
    s49.hp = 100;
    injectAsher(s49, {
      x: TURRET_X,
      y: DEFENSE_LINE_Y - 1,
      speed: 200,
      vy: 200,
      contactDamage: 10,
      isVolatileAshfall: true,
    });
    injectAsher(s49, { x: TURRET_X - 90, y: 220, hp: 5_000, maxHp: 5_000 });
    stepSim(s49, IDLE_INPUT);
    expect(s49.hp).toBeCloseTo(100 - round2(volatileDmg * unshieldedMult), 2);

    // 5. #13 + #51 Emergency Bulkhead (hp <= volatileDmg): #13 blocks contact, lethal Hit 2 pops Bulkhead at 1 HP!
    const sBh = createArenaState(79407, 'ridgebreaker');
    expect(applyUpgradeCard(sBh, 'survival-ablative-plates', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(sBh, 'tide-volatile-ashfall', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(sBh, 'survival-emergency-bulkhead', FULL_POOL)).toBe(true);
    sBh.cardMods.aegisReady = true;
    sBh.hp = Math.max(2, volatileDmg - 6);
    injectAsher(sBh, {
      x: TURRET_X,
      y: DEFENSE_LINE_Y - 1,
      speed: 200,
      vy: 200,
      contactDamage: 18,
      isVolatileAshfall: true,
    });
    injectAsher(sBh, { x: TURRET_X - 90, y: 220, hp: 5_000, maxHp: 5_000 });
    const bhEvs = stepSim(sBh, IDLE_INPUT);
    expect(sBh.hp).toBe(1);
    expect(sBh.phase).toBe('combat');
    expect(bhEvs.filter((e): e is EmergencyBulkheadEvent => e.type === 'emergency_bulkhead')).toHaveLength(1);
    expect(bhEvs.filter((e) => e.type === 'volatile_ashfall_blast' && e.hitTurret)).toHaveLength(1);

    // 6. #13 + #15 counter-salvo: #13 blocks contact (0 breach heat), Hit 2 lands -> triggers #15 counter-salvo + heat refund!
    const s15 = createArenaState(79408, 'ridgebreaker');
    expect(applyUpgradeCard(s15, 'survival-ablative-plates', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(s15, 'tide-volatile-ashfall', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(s15, 'survival-reactive-counterbarrage', FULL_POOL)).toBe(true);
    s15.cardMods.aegisReady = true;
    s15.hp = 100;
    s15.turret.heat = 20;
    injectAsher(s15, {
      x: TURRET_X,
      y: DEFENSE_LINE_Y - 1,
      speed: 200,
      vy: 200,
      contactDamage: 10,
      turretHeatOnHit: 12,
      isVolatileAshfall: true,
    });
    const salvoTarget = injectAsher(s15, { x: TURRET_X, y: 420, hp: 500, maxHp: 500 });
    stepSim(s15, IDLE_INPUT);
    expect(s15.hp).toBeCloseTo(100 - volatileDmg, 2);
    expect(salvoTarget.hp, '#15 counter-salvo fired on unblocked Hit 2 volatile blast').toBeLessThan(500);
    if (counterHeatRefund > 0) {
      expect(s15.turret.heat).toBeLessThan(20);
    }
  });
});
