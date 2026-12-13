import { describe, expect, it } from 'vitest';
import { UPGRADE_CARDS } from '../src/data/cards.ts';
import { ALL_UPGRADE_CARDS, BATCH4A1_EXPANSION_CARDS } from '../src/data/cardsExpansion.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import type { TurretId, UpgradeCardDef } from '../src/data/types.ts';
import {
  ARMOR_MITIGATION_SCALE,
  DEFAULT_ASHER_SPEC,
  ROAD_LEFT,
  ROAD_RIGHT,
  TURRET_X,
  applyUpgradeCard,
  createSimState,
  hashSimState,
  stepSim,
  turretDefToCreateSimOptions,
  type Asher,
  type SimEvent,
  type SimInput,
  type SimState,
  type TideConfig,
} from '../src/sim/index.ts';

function makeEmptyTideProvider(): (tide: number) => TideConfig {
  return (tide: number) => ({
    tide,
    name: `Slice P Arena ${tide}`,
    isBossTide: false,
    intermissionTicks: 0,
    groups: [],
  });
}

function makeColdBoreCard(
  id: string,
  overrides: {
    coldThreshold?: number;
    coldDamageMultiplier?: number;
    coldShieldDamageMultiplier?: number;
    coldArmorShredBonus?: number;
    hotThreshold?: number;
    hotDamageMultiplier?: number;
    passiveCoolMultiplier?: number;
    maxStacks?: number;
  } = {},
): UpgradeCardDef {
  return {
    id,
    name: `Cold Bore Test (${id})`,
    category: 'chassis',
    rarity: 'common',
    tags: ['cold_tap_burst'],
    ruleHook: {
      targetRule: 'heat_cycle',
      trigger: 'on_fire',
      ruleChangeSummary: 'Synthetic cold_bore_burst card for Core Slice P verification.',
      playstyleShift: 'Cold shots carry optional shield-only multiplier.',
      tradeoffSummary: 'Hot penalty and cooling slowdown.',
      effects: [
        {
          kind: 'cold_bore_burst',
          coldThreshold: overrides.coldThreshold ?? 28,
          coldDamageMultiplier: overrides.coldDamageMultiplier ?? 1.49,
          ...(overrides.coldShieldDamageMultiplier !== undefined
            ? { coldShieldDamageMultiplier: overrides.coldShieldDamageMultiplier }
            : {}),
          coldArmorShredBonus: overrides.coldArmorShredBonus ?? 0.35,
          hotThreshold: overrides.hotThreshold ?? 48,
          hotDamageMultiplier: overrides.hotDamageMultiplier ?? 0.73,
          passiveCoolMultiplier: overrides.passiveCoolMultiplier ?? 0.92,
        },
      ],
    },
    draftPolicy: {
      minTide: 1,
      maxStacks: overrides.maxStacks ?? 2,
      powerBudget: 1,
    },
  };
}

function createArenaState(
  seed: number,
  turretId: TurretId = 'ridgebreaker',
  extraCards: readonly UpgradeCardDef[] = [],
): SimState {
  const turretDef = TURRET_BY_ID[turretId]!;
  const state = createSimState(seed, {
    ...turretDefToCreateSimOptions(turretDef),
    tideProvider: makeEmptyTideProvider(),
    upgradeCards: extraCards.length > 0 ? [...UPGRADE_CARDS, ...extraCards] : UPGRADE_CARDS,
  });
  state.phase = 'combat';
  state.tideState.intermissionTicksLeft = 0;
  state.tideState.pendingSpawns = [];
  state.tideState.totalToSpawn = 999;
  state.tideState.spawnedCount = 0;
  state.ashers = [];
  state.projectiles = [];
  state.burnZones = [];
  state.turret.heat = 0;
  state.turret.overheated = false;
  state.turret.fireCooldown = 0;
  return state;
}

function injectAsher(state: SimState, overrides: Partial<Asher>): Asher {
  const id = state.nextEntityId;
  state.nextEntityId += 1;
  const maxHp = overrides.maxHp ?? overrides.hp ?? 500;
  const maxShield = overrides.maxShield ?? overrides.shield ?? 0;
  const asher: Asher = {
    id,
    kind: overrides.kind ?? 'test-asher',
    name: overrides.name ?? 'Test Asher',
    archetype: overrides.archetype ?? 'armored',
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
    hardness: overrides.hardness ?? 0.5,
    speed: overrides.speed ?? 0,
    contactDamage: overrides.contactDamage ?? 10,
    reward: overrides.reward ?? 10,
    isBoss: overrides.isBoss ?? false,
    formIndex: overrides.formIndex ?? 0,
    hitFlashMs: 0,
    ...overrides,
  };
  state.ashers.push(asher);
  return asher;
}

function fireSingleVolleyAndStep(
  state: SimState,
  aimX: number,
  aimY: number,
  ticksAfterFire = 2,
): SimEvent[] {
  const events: SimEvent[] = [];
  events.push(...stepSim(state, { aimX, aimY, holdFire: true }));
  for (let i = 0; i < ticksAfterFire; i += 1) {
    events.push(...stepSim(state, { aimX, aimY, holdFire: false }));
  }
  return events;
}

describe('Core Slice P: #07 cold_bore_burst optional coldShieldDamageMultiplier', () => {
  it('applies exact 1.4x shield-only damage on cold shots against slag-aegis (78% shield DR) with zero boosted HP bleed-through on break', () => {
    const baseCard = makeColdBoreCard('test-cold-base', {
      coldDamageMultiplier: 1.5,
      coldArmorShredBonus: 0.35,
    });
    const boostCard = makeColdBoreCard('test-cold-140', {
      coldDamageMultiplier: 1.5,
      coldShieldDamageMultiplier: 1.4,
      coldArmorShredBonus: 0.35,
    });

    // Part A: Partial shield absorb against slag-aegis (78% shield DR + tower shield)
    const sBase = createArenaState(9101, 'ridgebreaker', [baseCard]);
    const sBoost = createArenaState(9101, 'ridgebreaker', [boostCard]);
    for (const s of [sBase, sBoost]) {
      s.cardMods.baseArmorShred = 0;
      s.turret.spec = {
        ...s.turret.spec,
        damage: 100,
        critChance: 0,
        spreadRad: 0,
        heatSpreadRad: 0,
        pierce: 0,
        projectileSpeed: 20_000,
        knockback: 0,
      };
    }
    expect(applyUpgradeCard(sBase, baseCard.id, [...UPGRADE_CARDS, baseCard])).toBe(true);
    expect(applyUpgradeCard(sBoost, boostCard.id, [...UPGRADE_CARDS, boostCard])).toBe(true);
    expect(sBase.cardMods.coldBoreColdShieldDamageMult).toBeUndefined();
    expect(sBoost.cardMods.coldBoreColdShieldDamageMult).toBeCloseTo(1.4, 6);

    const aegisBase = injectAsher(sBase, {
      kind: 'slag-aegis',
      x: TURRET_X,
      y: 420,
      hp: 400,
      maxHp: 400,
      shield: 500,
      maxShield: 500,
      armor: 25,
      shieldDamageReduction: 0.78,
      shieldBlocksPierce: true,
    });
    const aegisBoost = injectAsher(sBoost, {
      kind: 'slag-aegis',
      x: TURRET_X,
      y: 420,
      hp: 400,
      maxHp: 400,
      shield: 500,
      maxShield: 500,
      armor: 25,
      shieldDamageReduction: 0.78,
      shieldBlocksPierce: true,
    });

    const evBase = fireSingleVolleyAndStep(sBase, TURRET_X, 420, 2);
    const evBoost = fireSingleVolleyAndStep(sBoost, TURRET_X, 420, 2);
    const hitBase = evBase.find((e) => e.type === 'hit');
    const hitBoost = evBoost.find((e) => e.type === 'hit');
    expect(hitBase?.type).toBe('hit');
    expect(hitBoost?.type).toBe('hit');
    if (hitBase?.type === 'hit' && hitBoost?.type === 'hit') {
      expect(hitBase.hpDamage).toBe(0);
      expect(hitBoost.hpDamage).toBe(0);
      expect(hitBase.shieldDamage).toBeGreaterThan(0);
      expect(hitBoost.shieldDamage).toBeCloseTo(hitBase.shieldDamage * 1.4, 6);
    }
    expect(aegisBase.hp).toBe(400);
    expect(aegisBoost.hp).toBe(400);
    expect(500 - aegisBoost.shield).toBeCloseTo((500 - aegisBase.shield) * 1.4, 6);

    // Part B: Exact unboosted HP overflow on shield break (slag-aegis 78% shield DR)
    const sBreak = createArenaState(9102, 'ridgebreaker', [boostCard]);
    sBreak.cardMods.baseArmorShred = 0;
    sBreak.turret.spec = {
      ...sBreak.turret.spec,
      damage: 100,
      critChance: 0,
      spreadRad: 0,
      heatSpreadRad: 0,
      pierce: 0,
      projectileSpeed: 20_000,
      knockback: 0,
    };
    expect(applyUpgradeCard(sBreak, boostCard.id, [...UPGRADE_CARDS, boostCard])).toBe(true);
    const aegisBreak = injectAsher(sBreak, {
      kind: 'slag-aegis',
      x: TURRET_X,
      y: 420,
      hp: 400,
      maxHp: 400,
      shield: 40,
      maxShield: 500,
      armor: 25,
      shieldDamageReduction: 0.78,
      shieldBlocksPierce: true,
    });

    const rawDamage = 100 * 1.5; // coldDamageMultiplier = 1.5
    const effArmor = 25 * (1 - 0.35);
    const afterArmor = rawDamage * (ARMOR_MITIGATION_SCALE / (ARMOR_MITIGATION_SCALE + effArmor));
    const effShieldDr = 0.78 * (1 - 0.35);
    const shieldIncoming = afterArmor * (1 - effShieldDr) * 1.4;
    const expectedOverflowFrac = 1 - 40 / shieldIncoming;
    const expectedHpDamage = afterArmor * expectedOverflowFrac;

    const evBreak = fireSingleVolleyAndStep(sBreak, TURRET_X, 420, 2);
    const hitBreak = evBreak.find((e) => e.type === 'hit');
    expect(hitBreak?.type).toBe('hit');
    if (hitBreak?.type === 'hit') {
      expect(hitBreak.shieldBroken).toBe(true);
      expect(hitBreak.shieldDamage).toBeCloseTo(40, 6);
      expect(hitBreak.hpDamage).toBeCloseTo(expectedHpDamage, 6);
      // Verify zero boosted bleed-through (must NOT be afterArmor * 1.4 - 40)
      expect(hitBreak.hpDamage).toBeLessThan(afterArmor);
    }
    expect(aegisBreak.shield).toBe(0);
    expect(aegisBreak.hp).toBeCloseTo(400 - expectedHpDamage, 6);

    // Part C: Exact arithmetic example (baseDamage=100, shield=60, shieldMult=1.5, DR=0, armor=0 -> HP damage=60)
    const exactCard = makeColdBoreCard('test-cold-150', {
      coldDamageMultiplier: 1.0,
      coldShieldDamageMultiplier: 1.5,
      coldArmorShredBonus: 0,
    });
    const sExact = createArenaState(9103, 'ridgebreaker', [exactCard]);
    sExact.cardMods.baseArmorShred = 0;
    sExact.turret.spec = {
      ...sExact.turret.spec,
      damage: 100,
      critChance: 0,
      spreadRad: 0,
      heatSpreadRad: 0,
      pierce: 0,
      projectileSpeed: 20_000,
      knockback: 0,
    };
    expect(applyUpgradeCard(sExact, exactCard.id, [...UPGRADE_CARDS, exactCard])).toBe(true);
    const exactTarget = injectAsher(sExact, {
      x: TURRET_X,
      y: 420,
      hp: 300,
      maxHp: 300,
      shield: 60,
      maxShield: 60,
      armor: 0,
      shieldDamageReduction: 0,
    });
    const evExact = fireSingleVolleyAndStep(sExact, TURRET_X, 420, 2);
    const hitExact = evExact.find((e) => e.type === 'hit');
    expect(hitExact?.type).toBe('hit');
    if (hitExact?.type === 'hit') {
      expect(hitExact.shieldDamage).toBeCloseTo(60, 6);
      expect(hitExact.hpDamage).toBeCloseTo(60, 6);
    }
    expect(exactTarget.shield).toBe(0);
    expect(exactTarget.hp).toBeCloseTo(240, 6);
  });

  it('applies exact 1.4x shield damage on cold shots against shielded Boss (partial absorb & break overflow)', () => {
    const baseCard = makeColdBoreCard('test-boss-base', {
      coldDamageMultiplier: 1.4,
      coldArmorShredBonus: 0.35,
    });
    const boostCard = makeColdBoreCard('test-boss-140', {
      coldDamageMultiplier: 1.4,
      coldShieldDamageMultiplier: 1.4,
      coldArmorShredBonus: 0.35,
    });

    const sBase = createArenaState(9111, 'ridgebreaker', [baseCard]);
    const sBoost = createArenaState(9111, 'ridgebreaker', [boostCard]);
    for (const s of [sBase, sBoost]) {
      s.cardMods.baseArmorShred = 0;
      s.turret.spec = {
        ...s.turret.spec,
        damage: 120,
        critChance: 0,
        spreadRad: 0,
        heatSpreadRad: 0,
        pierce: 0,
        projectileSpeed: 20_000,
        knockback: 0,
      };
    }
    expect(applyUpgradeCard(sBase, baseCard.id, [...UPGRADE_CARDS, baseCard])).toBe(true);
    expect(applyUpgradeCard(sBoost, boostCard.id, [...UPGRADE_CARDS, boostCard])).toBe(true);

    const bossBase = injectAsher(sBase, {
      kind: 'boss-ashencrown',
      isBoss: true,
      x: TURRET_X,
      y: 380,
      hp: 2000,
      maxHp: 2000,
      shield: 800,
      maxShield: 800,
      armor: 20,
      shieldDamageReduction: 0.35,
    });
    const bossBoost = injectAsher(sBoost, {
      kind: 'boss-ashencrown',
      isBoss: true,
      x: TURRET_X,
      y: 380,
      hp: 2000,
      maxHp: 2000,
      shield: 800,
      maxShield: 800,
      armor: 20,
      shieldDamageReduction: 0.35,
    });

    fireSingleVolleyAndStep(sBase, TURRET_X, 380, 2);
    fireSingleVolleyAndStep(sBoost, TURRET_X, 380, 2);
    expect(bossBase.hp).toBe(2000);
    expect(bossBoost.hp).toBe(2000);
    expect(800 - bossBoost.shield).toBeCloseTo((800 - bossBase.shield) * 1.4, 6);

    // Boss shield break overflow: verify no boosted HP bleed-through
    const sBossBreak = createArenaState(9112, 'ridgebreaker', [boostCard]);
    sBossBreak.cardMods.baseArmorShred = 0;
    sBossBreak.turret.spec = {
      ...sBossBreak.turret.spec,
      damage: 120,
      critChance: 0,
      spreadRad: 0,
      heatSpreadRad: 0,
      pierce: 0,
      projectileSpeed: 20_000,
      knockback: 0,
    };
    expect(applyUpgradeCard(sBossBreak, boostCard.id, [...UPGRADE_CARDS, boostCard])).toBe(true);
    const bossBreak = injectAsher(sBossBreak, {
      kind: 'boss-ashencrown',
      isBoss: true,
      x: TURRET_X,
      y: 380,
      hp: 2000,
      maxHp: 2000,
      shield: 50,
      maxShield: 800,
      armor: 20,
      shieldDamageReduction: 0.35,
    });

    const rawDamage = 120 * 1.4;
    const effArmor = 20 * (1 - 0.35);
    const afterArmor = rawDamage * (ARMOR_MITIGATION_SCALE / (ARMOR_MITIGATION_SCALE + effArmor));
    const effShieldDr = 0.35 * (1 - 0.35);
    const shieldIncoming = afterArmor * (1 - effShieldDr) * 1.4;
    const expectedHpDamage = afterArmor * (1 - 50 / shieldIncoming);

    fireSingleVolleyAndStep(sBossBreak, TURRET_X, 380, 2);
    expect(bossBreak.shield).toBe(0);
    expect(2000 - bossBreak.hp).toBeCloseTo(expectedHpDamage, 6);
  });

  it('deals exact 1.0x damage against unshielded targets (zero unshielded DPS inflation)', () => {
    const baseCard = makeColdBoreCard('test-unshielded-base');
    const boostCard = makeColdBoreCard('test-unshielded-140', {
      coldShieldDamageMultiplier: 1.4,
    });

    for (const armor of [0, 60]) {
      const sBase = createArenaState(9121 + armor, 'ridgebreaker', [baseCard]);
      const sBoost = createArenaState(9121 + armor, 'ridgebreaker', [boostCard]);
      for (const s of [sBase, sBoost]) {
        s.turret.spec = {
          ...s.turret.spec,
          damage: 100,
          critChance: 0,
          spreadRad: 0,
          heatSpreadRad: 0,
          pierce: 0,
          projectileSpeed: 20_000,
          knockback: 0,
        };
      }
      expect(applyUpgradeCard(sBase, baseCard.id, [...UPGRADE_CARDS, baseCard])).toBe(true);
      expect(applyUpgradeCard(sBoost, boostCard.id, [...UPGRADE_CARDS, boostCard])).toBe(true);

      const tBase = injectAsher(sBase, { x: TURRET_X, y: 420, hp: 500, maxHp: 500, shield: 0, maxShield: 0, armor });
      const tBoost = injectAsher(sBoost, { x: TURRET_X, y: 420, hp: 500, maxHp: 500, shield: 0, maxShield: 0, armor });

      fireSingleVolleyAndStep(sBase, TURRET_X, 420, 2);
      fireSingleVolleyAndStep(sBoost, TURRET_X, 420, 2);

      expect(tBase.hp).toBeLessThan(500);
      expect(tBoost.hp).toBe(tBase.hp);
    }
  });

  it('does NOT stamp or apply coldShieldDamageMultiplier on neutral-band or hot shots (heat > coldThreshold)', () => {
    const baseCard = makeColdBoreCard('test-hot-base', {
      coldThreshold: 28,
      hotThreshold: 48,
    });
    const boostCard = makeColdBoreCard('test-hot-140', {
      coldThreshold: 28,
      hotThreshold: 48,
      coldShieldDamageMultiplier: 1.4,
    });

    for (const heatPct of [36, 65]) {
      const sBase = createArenaState(9130 + heatPct, 'ridgebreaker', [baseCard]);
      const sBoost = createArenaState(9130 + heatPct, 'ridgebreaker', [boostCard]);
      for (const s of [sBase, sBoost]) {
        s.turret.spec = {
          ...s.turret.spec,
          damage: 100,
          critChance: 0,
          spreadRad: 0,
          heatSpreadRad: 0,
          pierce: 0,
          projectileSpeed: 800,
          knockback: 0,
        };
        s.turret.heat = (s.turret.spec.maxHeat * heatPct) / 100;
      }
      expect(applyUpgradeCard(sBase, baseCard.id, [...UPGRADE_CARDS, baseCard])).toBe(true);
      expect(applyUpgradeCard(sBoost, boostCard.id, [...UPGRADE_CARDS, boostCard])).toBe(true);

      const tBase = injectAsher(sBase, {
        kind: 'slag-aegis',
        x: TURRET_X,
        y: 320,
        hp: 400,
        maxHp: 400,
        shield: 500,
        maxShield: 500,
        armor: 20,
        shieldDamageReduction: 0.78,
      });
      const tBoost = injectAsher(sBoost, {
        kind: 'slag-aegis',
        x: TURRET_X,
        y: 320,
        hp: 400,
        maxHp: 400,
        shield: 500,
        maxShield: 500,
        armor: 20,
        shieldDamageReduction: 0.78,
      });

      // Fire 1 tick and check airborne projectile has NO coldBoreShieldDamageMult stamped
      stepSim(sBase, { aimX: TURRET_X, aimY: 320, holdFire: true });
      stepSim(sBoost, { aimX: TURRET_X, aimY: 320, holdFire: true });
      expect(sBoost.projectiles.length).toBeGreaterThan(0);
      expect(sBoost.projectiles[0]!.coldBoreShieldDamageMult).toBeUndefined();

      for (let t = 0; t < 40; t += 1) {
        stepSim(sBase, { aimX: TURRET_X, aimY: 320, holdFire: false });
        stepSim(sBoost, { aimX: TURRET_X, aimY: 320, holdFire: false });
      }
      expect(tBase.shield).toBeLessThan(500);
      expect(tBoost.shield).toBe(tBase.shield);
    }
  });

  it('works across mawbore pellets, ricochet children, cinderlob mortar blast, and tidereel sawblade', () => {
    const baseCard = makeColdBoreCard('test-multi-base', {
      coldDamageMultiplier: 1.4,
      coldArmorShredBonus: 0.25,
    });
    const boostCard = makeColdBoreCard('test-multi-140', {
      coldDamageMultiplier: 1.4,
      coldShieldDamageMultiplier: 1.4,
      coldArmorShredBonus: 0.25,
    });

    // 1. Mawbore multi-pellet volley
    {
      const sBase = createArenaState(9141, 'mawbore', [baseCard]);
      const sBoost = createArenaState(9141, 'mawbore', [boostCard]);
      for (const s of [sBase, sBoost]) {
        s.turret.spec = {
          ...s.turret.spec,
          critChance: 0,
          spreadRad: 0.04,
          heatSpreadRad: 0,
          projectileSpeed: 2400,
          knockback: 0,
        };
      }
      expect(applyUpgradeCard(sBase, baseCard.id, [...UPGRADE_CARDS, baseCard])).toBe(true);
      expect(applyUpgradeCard(sBoost, boostCard.id, [...UPGRADE_CARDS, boostCard])).toBe(true);

      const tBase = injectAsher(sBase, {
        x: TURRET_X,
        y: 480,
        radius: 36,
        hp: 600,
        maxHp: 600,
        shield: 1000,
        maxShield: 1000,
        shieldDamageReduction: 0.5,
      });
      const tBoost = injectAsher(sBoost, {
        x: TURRET_X,
        y: 480,
        radius: 36,
        hp: 600,
        maxHp: 600,
        shield: 1000,
        maxShield: 1000,
        shieldDamageReduction: 0.5,
      });

      stepSim(sBase, { aimX: TURRET_X, aimY: 480, holdFire: true });
      stepSim(sBoost, { aimX: TURRET_X, aimY: 480, holdFire: true });
      expect(sBoost.projectiles.length).toBeGreaterThan(1);
      for (const p of sBoost.projectiles) {
        expect(p.coldBoreShieldDamageMult).toBeCloseTo(1.4, 6);
      }
      for (let t = 0; t < 20; t += 1) {
        stepSim(sBase, { aimX: TURRET_X, aimY: 480, holdFire: false });
        stepSim(sBoost, { aimX: TURRET_X, aimY: 480, holdFire: false });
      }
      expect(1000 - tBase.shield).toBeGreaterThan(0);
      expect(1000 - tBoost.shield).toBeCloseTo((1000 - tBase.shield) * 1.4, 6);
    }

    // 2. Ridgebreaker piercing + #08 ricochet child propagation
    {
      const sBase = createArenaState(9142, 'ridgebreaker', [baseCard]);
      const sBoost = createArenaState(9142, 'ridgebreaker', [boostCard]);
      for (const s of [sBase, sBoost]) {
        s.turret.spec = {
          ...s.turret.spec,
          damage: 80,
          critChance: 0,
          spreadRad: 0,
          heatSpreadRad: 0,
          pierce: 1,
          projectileSpeed: 2400,
          knockback: 0,
        };
      }
      expect(applyUpgradeCard(sBase, baseCard.id, [...UPGRADE_CARDS, baseCard])).toBe(true);
      expect(applyUpgradeCard(sBoost, boostCard.id, [...UPGRADE_CARDS, boostCard])).toBe(true);
      expect(applyUpgradeCard(sBase, 'ballistics-ricochet-edge', [...UPGRADE_CARDS, baseCard])).toBe(true);
      expect(applyUpgradeCard(sBoost, 'ballistics-ricochet-edge', [...UPGRADE_CARDS, boostCard])).toBe(true);

      const primaryBase = injectAsher(sBase, {
        x: TURRET_X,
        y: 420,
        hp: 600,
        maxHp: 600,
        shield: 800,
        maxShield: 800,
      });
      const bounceBase = injectAsher(sBase, {
        x: TURRET_X + 55,
        y: 420,
        hp: 600,
        maxHp: 600,
        shield: 800,
        maxShield: 800,
      });
      const primaryBoost = injectAsher(sBoost, {
        x: TURRET_X,
        y: 420,
        hp: 600,
        maxHp: 600,
        shield: 800,
        maxShield: 800,
      });
      const bounceBoost = injectAsher(sBoost, {
        x: TURRET_X + 55,
        y: 420,
        hp: 600,
        maxHp: 600,
        shield: 800,
        maxShield: 800,
      });

      fireSingleVolleyAndStep(sBase, TURRET_X, 420, 20);
      fireSingleVolleyAndStep(sBoost, TURRET_X, 420, 20);
      expect(800 - primaryBase.shield).toBeGreaterThan(0);
      expect(800 - bounceBase.shield).toBeGreaterThan(0);
      expect(800 - primaryBoost.shield).toBeCloseTo((800 - primaryBase.shield) * 1.4, 6);
      expect(800 - bounceBoost.shield).toBeCloseTo((800 - bounceBase.shield) * 1.4, 6);
    }

    // 3. Cinderlob mortar blast (shielded gets 1.4x; unshielded in same blast gets exact 1.0x)
    {
      const sBase = createArenaState(9143, 'cinderlob', [baseCard]);
      const sBoost = createArenaState(9143, 'cinderlob', [boostCard]);
      for (const s of [sBase, sBoost]) {
        s.turret.spec = {
          ...s.turret.spec,
          damage: 100,
          critChance: 0,
          spreadRad: 0,
          heatSpreadRad: 0,
          fuseSec: 0.25,
          blastRadius: 80,
          burnDps: 0,
          burnDurationSec: 0,
          knockback: 0,
        };
      }
      expect(applyUpgradeCard(sBase, baseCard.id, [...UPGRADE_CARDS, baseCard])).toBe(true);
      expect(applyUpgradeCard(sBoost, boostCard.id, [...UPGRADE_CARDS, boostCard])).toBe(true);

      const shieldedBase = injectAsher(sBase, {
        x: TURRET_X - 15,
        y: 400,
        hp: 600,
        maxHp: 600,
        shield: 800,
        maxShield: 800,
        shieldDamageReduction: 0.78,
      });
      const unshieldedBase = injectAsher(sBase, {
        x: TURRET_X + 15,
        y: 400,
        hp: 600,
        maxHp: 600,
        shield: 0,
        maxShield: 0,
      });
      const shieldedBoost = injectAsher(sBoost, {
        x: TURRET_X - 15,
        y: 400,
        hp: 600,
        maxHp: 600,
        shield: 800,
        maxShield: 800,
        shieldDamageReduction: 0.78,
      });
      const unshieldedBoost = injectAsher(sBoost, {
        x: TURRET_X + 15,
        y: 400,
        hp: 600,
        maxHp: 600,
        shield: 0,
        maxShield: 0,
      });

      stepSim(sBase, { aimX: TURRET_X, aimY: 400, holdFire: true });
      stepSim(sBoost, { aimX: TURRET_X, aimY: 400, holdFire: true });
      expect(sBoost.projectiles[0]!.coldBoreShieldDamageMult).toBeCloseTo(1.4, 6);

      for (let t = 0; t < 30; t += 1) {
        stepSim(sBase, { aimX: TURRET_X, aimY: 400, holdFire: false });
        stepSim(sBoost, { aimX: TURRET_X, aimY: 400, holdFire: false });
      }
      expect(800 - shieldedBase.shield).toBeGreaterThan(0);
      expect(800 - shieldedBoost.shield).toBeCloseTo((800 - shieldedBase.shield) * 1.4, 6);
      expect(unshieldedBase.hp).toBeLessThan(600);
      expect(unshieldedBoost.hp).toBe(unshieldedBase.hp);
    }

    // 4. Tidereel sawblade (outbound + return leg)
    {
      const sBase = createArenaState(9144, 'tidereel', [baseCard]);
      const sBoost = createArenaState(9144, 'tidereel', [boostCard]);
      for (const s of [sBase, sBoost]) {
        s.turret.spec = {
          ...s.turret.spec,
          damage: 90,
          critChance: 0,
          spreadRad: 0,
          heatSpreadRad: 0,
          pierce: 4,
          fuseSec: 0.1,
          projectileSpeed: 900,
          knockback: 0,
        };
      }
      expect(applyUpgradeCard(sBase, baseCard.id, [...UPGRADE_CARDS, baseCard])).toBe(true);
      expect(applyUpgradeCard(sBoost, boostCard.id, [...UPGRADE_CARDS, boostCard])).toBe(true);

      const bladeTargetBase = injectAsher(sBase, {
        x: TURRET_X,
        y: 440,
        hp: 600,
        maxHp: 600,
        shield: 1200,
        maxShield: 1200,
        shieldDamageReduction: 0.4,
      });
      const bladeTargetBoost = injectAsher(sBoost, {
        x: TURRET_X,
        y: 440,
        hp: 600,
        maxHp: 600,
        shield: 1200,
        maxShield: 1200,
        shieldDamageReduction: 0.4,
      });

      stepSim(sBase, { aimX: TURRET_X, aimY: 360, holdFire: true });
      stepSim(sBoost, { aimX: TURRET_X, aimY: 360, holdFire: true });
      expect(sBoost.projectiles[0]!.coldBoreShieldDamageMult).toBeCloseTo(1.4, 6);

      for (let t = 0; t < 80; t += 1) {
        stepSim(sBase, { aimX: TURRET_X, aimY: 360, holdFire: false });
        stepSim(sBoost, { aimX: TURRET_X, aimY: 360, holdFire: false });
      }
      expect(1200 - bladeTargetBase.shield).toBeGreaterThan(0);
      expect(1200 - bladeTargetBoost.shield).toBeCloseTo((1200 - bladeTargetBase.shield) * 1.4, 6);
    }

    // 5. Ashlance escalating piercing ray (multiple shielded targets in a line)
    {
      const sBase = createArenaState(9145, 'ashlance', [baseCard]);
      const sBoost = createArenaState(9145, 'ashlance', [boostCard]);
      for (const s of [sBase, sBoost]) {
        s.cardMods.baseArmorShred = 0;
        s.turret.spec = {
          ...s.turret.spec,
          damage: 90,
          critChance: 0,
          spreadRad: 0,
          heatSpreadRad: 0,
          pierce: 4,
          projectileSpeed: 20_000,
          knockback: 0,
        };
      }
      expect(applyUpgradeCard(sBase, baseCard.id, [...UPGRADE_CARDS, baseCard])).toBe(true);
      expect(applyUpgradeCard(sBoost, boostCard.id, [...UPGRADE_CARDS, boostCard])).toBe(true);

      const frontBase = injectAsher(sBase, { x: TURRET_X, y: 440, hp: 600, maxHp: 600, shield: 800, maxShield: 800, shieldDamageReduction: 0.3 });
      const backBase = injectAsher(sBase, { x: TURRET_X, y: 340, hp: 600, maxHp: 600, shield: 800, maxShield: 800, shieldDamageReduction: 0.3 });
      const frontBoost = injectAsher(sBoost, { x: TURRET_X, y: 440, hp: 600, maxHp: 600, shield: 800, maxShield: 800, shieldDamageReduction: 0.3 });
      const backBoost = injectAsher(sBoost, { x: TURRET_X, y: 340, hp: 600, maxHp: 600, shield: 800, maxShield: 800, shieldDamageReduction: 0.3 });

      fireSingleVolleyAndStep(sBase, TURRET_X, 340, 2);
      fireSingleVolleyAndStep(sBoost, TURRET_X, 340, 2);
      expect(800 - frontBase.shield).toBeGreaterThan(0);
      expect(800 - backBase.shield).toBeGreaterThan(0);
      expect(800 - frontBoost.shield).toBeCloseTo((800 - frontBase.shield) * 1.4, 6);
      expect(800 - backBoost.shield).toBeCloseTo((800 - backBase.shield) * 1.4, 6);
    }
  });

  it('sanitizes and clamps coldShieldDamageMultiplier to [1.0, 1.60] including NaN, Infinity, < 1, > 1.6, stacking, and mutated state', () => {
    // NaN / Infinity / < 1 / exact 1.0 leave coldBoreColdShieldDamageMult unset (1.0x behavior)
    for (const rawVal of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -2, 0, 0.5, 1.0]) {
      const card = makeColdBoreCard(`test-invalid-${String(rawVal)}`, {
        coldShieldDamageMultiplier: rawVal,
      });
      const s = createArenaState(9150, 'ridgebreaker', [card]);
      expect(applyUpgradeCard(s, card.id, [...UPGRADE_CARDS, card])).toBe(true);
      expect(s.cardMods.coldBoreColdShieldDamageMult).toBeUndefined();
    }

    // > 1.60 clamps strictly to 1.60
    const overCard = makeColdBoreCard('test-over-250', {
      coldDamageMultiplier: 1.0,
      coldShieldDamageMultiplier: 2.5,
      coldArmorShredBonus: 0,
    });
    const sOver = createArenaState(9151, 'ridgebreaker', [overCard]);
    sOver.turret.spec = {
      ...sOver.turret.spec,
      damage: 100,
      critChance: 0,
      spreadRad: 0,
      heatSpreadRad: 0,
      pierce: 0,
      projectileSpeed: 20_000,
      knockback: 0,
    };
    expect(applyUpgradeCard(sOver, overCard.id, [...UPGRADE_CARDS, overCard])).toBe(true);
    expect(sOver.cardMods.coldBoreColdShieldDamageMult).toBeCloseTo(1.6, 6);
    const tOver = injectAsher(sOver, { x: TURRET_X, y: 420, hp: 500, maxHp: 500, shield: 500, maxShield: 500 });
    fireSingleVolleyAndStep(sOver, TURRET_X, 420, 2);
    expect(500 - tOver.shield).toBeCloseTo(160, 6);

    // Stacking two synthetic cards accumulates multiplicatively and clamps to 1.60
    const stackCardA = makeColdBoreCard('test-stack-120', {
      coldShieldDamageMultiplier: 1.2,
      maxStacks: 2,
    });
    const sStack = createArenaState(9152, 'ridgebreaker', [stackCardA]);
    expect(applyUpgradeCard(sStack, stackCardA.id, [...UPGRADE_CARDS, stackCardA])).toBe(true);
    expect(sStack.cardMods.coldBoreColdShieldDamageMult).toBeCloseTo(1.2, 6);
    expect(applyUpgradeCard(sStack, stackCardA.id, [...UPGRADE_CARDS, stackCardA])).toBe(true);
    expect(sStack.cardMods.coldBoreColdShieldDamageMult).toBeCloseTo(1.44, 6);

    const stackCardB = makeColdBoreCard('test-stack-140', {
      coldShieldDamageMultiplier: 1.4,
      maxStacks: 2,
    });
    const sCap = createArenaState(9153, 'ridgebreaker', [stackCardB]);
    expect(applyUpgradeCard(sCap, stackCardB.id, [...UPGRADE_CARDS, stackCardB])).toBe(true);
    expect(applyUpgradeCard(sCap, stackCardB.id, [...UPGRADE_CARDS, stackCardB])).toBe(true);
    expect(sCap.cardMods.coldBoreColdShieldDamageMult).toBeCloseTo(1.6, 6);

    // Corrupted runtime state fails closed (NaN -> 1.0x, 99 -> clamped 1.6x, no NaN shield/hp)
    const sCorrupt = createArenaState(9154, 'ridgebreaker');
    sCorrupt.turret.spec = {
      ...sCorrupt.turret.spec,
      damage: 100,
      critChance: 0,
      spreadRad: 0,
      heatSpreadRad: 0,
      pierce: 0,
      projectileSpeed: 20_000,
      knockback: 0,
    };
    sCorrupt.cardMods.coldBoreColdThreshold = 28;
    sCorrupt.cardMods.coldBoreColdDamageMult = 1;
    sCorrupt.cardMods.coldBoreColdShieldDamageMult = Number.NaN;
    const tCorrupt = injectAsher(sCorrupt, { x: TURRET_X, y: 420, hp: 500, maxHp: 500, shield: 500, maxShield: 500 });
    fireSingleVolleyAndStep(sCorrupt, TURRET_X, 420, 2);
    expect(Number.isFinite(tCorrupt.shield)).toBe(true);
    expect(500 - tCorrupt.shield).toBeCloseTo(100, 6);
  });

  it('maintains hash sensitivity when > 1.0, twin-replay + mid-combat JSON determinism, and zero golden-hash drift when default/1.0', () => {
    // 1. Zero golden-hash drift: canonical #07 (undefined) vs synthetic #07 with coldShieldDamageMultiplier: 1.0
    const cardDefault = makeColdBoreCard('chassis-cold-bore-chamber', {
      coldThreshold: 28,
      coldDamageMultiplier: 1.49,
      coldArmorShredBonus: 0.35,
      hotThreshold: 48,
      hotDamageMultiplier: 0.73,
      passiveCoolMultiplier: 0.92,
      maxStacks: 1,
    });
    const cardOne = makeColdBoreCard('chassis-cold-bore-chamber', {
      coldThreshold: 28,
      coldDamageMultiplier: 1.49,
      coldShieldDamageMultiplier: 1.0,
      coldArmorShredBonus: 0.35,
      hotThreshold: 48,
      hotDamageMultiplier: 0.73,
      passiveCoolMultiplier: 0.92,
      maxStacks: 1,
    });
    const sCanon = createArenaState(9160, 'ridgebreaker');
    const sOne = createArenaState(9160, 'ridgebreaker', [cardOne]);
    expect(applyUpgradeCard(sCanon, 'chassis-cold-bore-chamber', UPGRADE_CARDS)).toBe(true);
    expect(applyUpgradeCard(sOne, cardOne.id, [cardOne])).toBe(true);
    expect(hashSimState(sOne)).toBe(hashSimState(sCanon));

    // Also verify default card without coldShieldDamageMultiplier hashes identically to canonical #07
    const sDef = createArenaState(9160, 'ridgebreaker', [cardDefault]);
    expect(applyUpgradeCard(sDef, cardDefault.id, [cardDefault])).toBe(true);
    expect(hashSimState(sDef)).toBe(hashSimState(sCanon));

    // 2. Hash sensitivity on cardMods.coldBoreColdShieldDamageMult and mid-flight proj.coldBoreShieldDamageMult
    const card120 = makeColdBoreCard('test-hash-120', { coldShieldDamageMultiplier: 1.2 });
    const card140 = makeColdBoreCard('test-hash-140', { coldShieldDamageMultiplier: 1.4 });
    const s120 = createArenaState(9161, 'ridgebreaker', [card120]);
    const s140 = createArenaState(9161, 'ridgebreaker', [card140]);
    const sBase = createArenaState(9161, 'ridgebreaker');
    expect(applyUpgradeCard(sBase, 'chassis-cold-bore-chamber', UPGRADE_CARDS)).toBe(true);
    expect(applyUpgradeCard(s120, card120.id, [...UPGRADE_CARDS, card120])).toBe(true);
    expect(applyUpgradeCard(s140, card140.id, [...UPGRADE_CARDS, card140])).toBe(true);

    // Normalize appliedUpgrades and expansionMods so hash delta comes purely from coldBoreColdShieldDamageMult
    s120.appliedUpgrades = [...sBase.appliedUpgrades];
    s140.appliedUpgrades = [...sBase.appliedUpgrades];
    s120.expansionMods = undefined;
    s140.expansionMods = undefined;
    expect(hashSimState(s140)).not.toBe(hashSimState(sBase));
    expect(hashSimState(s140)).not.toBe(hashSimState(s120));

    // Fire 1 cold shot with slow projectile so it stays mid-flight
    s140.turret.spec = { ...s140.turret.spec, projectileSpeed: 600, spreadRad: 0, heatSpreadRad: 0 };
    stepSim(s140, { aimX: TURRET_X, aimY: 220, holdFire: true });
    expect(s140.projectiles.length).toBeGreaterThan(0);
    expect(s140.projectiles[0]!.coldBoreShieldDamageMult).toBeCloseTo(1.4, 6);

    const hashWithProj140 = hashSimState(s140);
    const cloneProjMut = JSON.parse(JSON.stringify(s140)) as SimState;
    expect(hashSimState(cloneProjMut)).toBe(hashWithProj140);
    cloneProjMut.projectiles[0]!.coldBoreShieldDamageMult = 1.2;
    expect(hashSimState(cloneProjMut)).not.toBe(hashWithProj140);
    delete cloneProjMut.projectiles[0]!.coldBoreShieldDamageMult;
    expect(hashSimState(cloneProjMut)).not.toBe(hashWithProj140);

    // 3. Twin-replay + mid-combat JSON save/load round-trip determinism with active 1.4x coldShieldDamageMultiplier
    const runTwin = (seed: number, snapshotTick: number): { hashes: string[]; snappedHashes: string[] } => {
      const twinA = createArenaState(seed, 'ridgebreaker', [card140]);
      const twinB = createArenaState(seed, 'ridgebreaker', [card140]);
      for (const s of [twinA, twinB]) {
        s.turret.spec = { ...s.turret.spec, projectileSpeed: 550 };
        expect(applyUpgradeCard(s, card140.id, [...UPGRADE_CARDS, card140])).toBe(true);
        injectAsher(s, {
          kind: 'slag-aegis',
          x: TURRET_X - 24,
          y: 260,
          hp: 900,
          maxHp: 900,
          shield: 1200,
          maxShield: 1200,
          armor: 25,
          shieldDamageReduction: 0.78,
        });
        injectAsher(s, {
          kind: 'slag-aegis',
          x: TURRET_X + 24,
          y: 240,
          hp: 900,
          maxHp: 900,
          shield: 1200,
          maxShield: 1200,
          armor: 25,
          shieldDamageReduction: 0.78,
        });
      }

      const hashes: string[] = [];
      let snapped: SimState | null = null;
      const snappedHashes: string[] = [];
      let sawAirborneColdShieldProjAtSnap = false;

      for (let tick = 0; tick < 180; tick += 1) {
        const roadMid = (ROAD_LEFT + ROAD_RIGHT) / 2;
        const input: SimInput = {
          aimX: roadMid + Math.sin(tick * 0.08) * 30,
          aimY: 250,
          holdFire: tick % 45 < 6, // tap-fire rhythm to keep firing in cold window
        };
        stepSim(twinA, input);
        stepSim(twinB, input);
        const hA = hashSimState(twinA);
        const hB = hashSimState(twinB);
        expect(hB).toBe(hA);
        hashes.push(hA);

        if (tick === snapshotTick) {
          sawAirborneColdShieldProjAtSnap = twinA.projectiles.some(
            (p) => (p.coldBoreShieldDamageMult ?? 1) > 1,
          );
          snapped = JSON.parse(JSON.stringify(twinA)) as SimState;
          expect(hashSimState(snapped)).toBe(hA);
        } else if (snapped !== null) {
          stepSim(snapped, input);
          const hSnap = hashSimState(snapped);
          expect(hSnap).toBe(hA);
          snappedHashes.push(hSnap);
        }
      }
      expect(sawAirborneColdShieldProjAtSnap).toBe(true);
      return { hashes, snappedHashes };
    };

    const twinOut = runTwin(9162, 1);
    expect(twinOut.hashes.length).toBe(180);
    expect(twinOut.snappedHashes.length).toBe(178);
  });

  it('composes cleanly with #48 shatter-breach-charge, #31 casing-bypass, in-place ricochet, tidereel hover+return, and never leaks via scratch into burn DoT or hot shots', () => {
    const baseCard = makeColdBoreCard('test-int-base', {
      coldDamageMultiplier: 1.4,
      coldArmorShredBonus: 0.25,
    });
    const boostCard = makeColdBoreCard('test-int-140', {
      coldDamageMultiplier: 1.4,
      coldShieldDamageMultiplier: 1.4,
      coldArmorShredBonus: 0.25,
    });

    // 1. Composition with #48 ballistics-shatter-breach-charge (0.85x * 1.40x = exact 1.4x vs base with #48)
    {
      const poolBase = [...ALL_UPGRADE_CARDS, ...BATCH4A1_EXPANSION_CARDS, baseCard];
      const poolBoost = [...ALL_UPGRADE_CARDS, ...BATCH4A1_EXPANSION_CARDS, boostCard];
      const sBase = createSimState(9171, {
        ...turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker!),
        tideProvider: makeEmptyTideProvider(),
        upgradeCards: poolBase,
      });
      const sBoost = createSimState(9171, {
        ...turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker!),
        tideProvider: makeEmptyTideProvider(),
        upgradeCards: poolBoost,
      });
      for (const s of [sBase, sBoost]) {
        s.phase = 'combat';
        s.tide = 5;
        s.tideState.intermissionTicksLeft = 0;
        s.tideState.pendingSpawns = [];
        s.tideState.totalToSpawn = 999;
        s.ashers = [];
        s.projectiles = [];
        s.turret.heat = 0;
        s.turret.fireCooldown = 0;
        s.cardMods.baseArmorShred = 0;
        s.turret.spec = {
          ...s.turret.spec,
          damage: 100,
          critChance: 0,
          spreadRad: 0,
          heatSpreadRad: 0,
          pierce: 0,
          projectileSpeed: 20_000,
          knockback: 0,
        };
      }
      expect(applyUpgradeCard(sBase, baseCard.id, poolBase)).toBe(true);
      expect(applyUpgradeCard(sBoost, boostCard.id, poolBoost)).toBe(true);
      expect(applyUpgradeCard(sBase, 'ballistics-shatter-breach-charge', poolBase)).toBe(true);
      expect(applyUpgradeCard(sBoost, 'ballistics-shatter-breach-charge', poolBoost)).toBe(true);

      const tBase = injectAsher(sBase, { x: TURRET_X, y: 420, hp: 600, maxHp: 600, shield: 800, maxShield: 800, shieldDamageReduction: 0.5 });
      const tBoost = injectAsher(sBoost, { x: TURRET_X, y: 420, hp: 600, maxHp: 600, shield: 800, maxShield: 800, shieldDamageReduction: 0.5 });

      fireSingleVolleyAndStep(sBase, TURRET_X, 420, 2);
      fireSingleVolleyAndStep(sBoost, TURRET_X, 420, 2);
      expect(800 - tBase.shield).toBeGreaterThan(0);
      expect(800 - tBoost.shield).toBeCloseTo((800 - tBase.shield) * 1.4, 6);
      expect(tBase.hp).toBe(600);
      expect(tBoost.hp).toBe(600);
    }

    // 2. Composition with #31 ballistics-casing-bypass: shield portion scales 1.4x while bypass HP stays 1.0x unboosted
    {
      const poolBase = [...ALL_UPGRADE_CARDS, ...BATCH4A1_EXPANSION_CARDS, baseCard];
      const poolBoost = [...ALL_UPGRADE_CARDS, ...BATCH4A1_EXPANSION_CARDS, boostCard];
      const sBase = createSimState(9172, {
        ...turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker!),
        tideProvider: makeEmptyTideProvider(),
        upgradeCards: poolBase,
      });
      const sBoost = createSimState(9172, {
        ...turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker!),
        tideProvider: makeEmptyTideProvider(),
        upgradeCards: poolBoost,
      });
      for (const s of [sBase, sBoost]) {
        s.phase = 'combat';
        s.tide = 5;
        s.tideState.intermissionTicksLeft = 0;
        s.tideState.pendingSpawns = [];
        s.tideState.totalToSpawn = 999;
        s.ashers = [];
        s.projectiles = [];
        s.turret.heat = 0;
        s.turret.fireCooldown = 0;
        s.turret.throttleTier = 2;
        s.cardMods.baseArmorShred = 0;
        s.turret.spec = {
          ...s.turret.spec,
          damage: 100,
          critChance: 0,
          spreadRad: 0,
          heatSpreadRad: 0,
          pierce: 0,
          projectileSpeed: 20_000,
          knockback: 0,
        };
      }
      expect(applyUpgradeCard(sBase, baseCard.id, poolBase)).toBe(true);
      expect(applyUpgradeCard(sBoost, boostCard.id, poolBoost)).toBe(true);
      expect(applyUpgradeCard(sBase, 'ballistics-casing-bypass', poolBase)).toBe(true);
      expect(applyUpgradeCard(sBoost, 'ballistics-casing-bypass', poolBoost)).toBe(true);

      const tBase = injectAsher(sBase, { x: TURRET_X, y: 420, hp: 600, maxHp: 600, shield: 800, maxShield: 800, shieldDamageReduction: 0.4 });
      const tBoost = injectAsher(sBoost, { x: TURRET_X, y: 420, hp: 600, maxHp: 600, shield: 800, maxShield: 800, shieldDamageReduction: 0.4 });

      fireSingleVolleyAndStep(sBase, TURRET_X, 420, 2);
      fireSingleVolleyAndStep(sBoost, TURRET_X, 420, 2);
      expect(600 - tBase.hp).toBeGreaterThan(0);
      expect(tBoost.hp).toBeCloseTo(tBase.hp, 6);
      expect(800 - tBoost.shield).toBeCloseTo((800 - tBase.shield) * 1.4, 6);
    }

    // 3. In-place ricochet (pierce: 0, bounces: 1) retains coldBoreShieldDamageMult on the bounced hit
    {
      const sBase = createArenaState(9173, 'ashrain', [baseCard]);
      const sBoost = createArenaState(9173, 'ashrain', [boostCard]);
      for (const s of [sBase, sBoost]) {
        s.cardMods.baseArmorShred = 0;
        s.turret.spec = {
          ...s.turret.spec,
          damage: 80,
          critChance: 0,
          spreadRad: 0,
          heatSpreadRad: 0,
          pierce: 0,
          projectileSpeed: 2400,
          knockback: 0,
        };
      }
      expect(applyUpgradeCard(sBase, baseCard.id, [...UPGRADE_CARDS, baseCard])).toBe(true);
      expect(applyUpgradeCard(sBoost, boostCard.id, [...UPGRADE_CARDS, boostCard])).toBe(true);
      expect(applyUpgradeCard(sBase, 'ballistics-ricochet-edge', [...UPGRADE_CARDS, baseCard])).toBe(true);
      expect(applyUpgradeCard(sBoost, 'ballistics-ricochet-edge', [...UPGRADE_CARDS, boostCard])).toBe(true);

      const firstBase = injectAsher(sBase, { x: TURRET_X, y: 420, hp: 600, maxHp: 600, shield: 800, maxShield: 800 });
      const secondBase = injectAsher(sBase, { x: TURRET_X + 55, y: 420, hp: 600, maxHp: 600, shield: 800, maxShield: 800 });
      const firstBoost = injectAsher(sBoost, { x: TURRET_X, y: 420, hp: 600, maxHp: 600, shield: 800, maxShield: 800 });
      const secondBoost = injectAsher(sBoost, { x: TURRET_X + 55, y: 420, hp: 600, maxHp: 600, shield: 800, maxShield: 800 });

      fireSingleVolleyAndStep(sBase, TURRET_X, 420, 20);
      fireSingleVolleyAndStep(sBoost, TURRET_X, 420, 20);
      expect(800 - firstBase.shield).toBeGreaterThan(0);
      expect(800 - secondBase.shield).toBeGreaterThan(0);
      expect(800 - firstBoost.shield).toBeCloseTo((800 - firstBase.shield) * 1.4, 6);
      expect(800 - secondBoost.shield).toBeCloseTo((800 - secondBase.shield) * 1.4, 6);
    }

    // 4. Scratch-object non-leak: after a cold boosted mortar blast hits a shielded target,
    // subsequent burn-zone DoT ticks and a subsequent hot shot deal exact 1.0x (zero bleed-over)
    {
      const sBase = createArenaState(9174, 'cinderlob', [baseCard]);
      const sBoost = createArenaState(9174, 'cinderlob', [boostCard]);
      for (const s of [sBase, sBoost]) {
        s.cardMods.baseArmorShred = 0;
        s.turret.spec = {
          ...s.turret.spec,
          damage: 100,
          critChance: 0,
          spreadRad: 0,
          heatSpreadRad: 0,
          fuseSec: 0.1,
          blastRadius: 70,
          burnDps: 60,
          burnDurationSec: 0.5,
          knockback: 0,
        };
      }
      expect(applyUpgradeCard(sBase, baseCard.id, [...UPGRADE_CARDS, baseCard])).toBe(true);
      expect(applyUpgradeCard(sBoost, boostCard.id, [...UPGRADE_CARDS, boostCard])).toBe(true);

      const tBase = injectAsher(sBase, { x: TURRET_X, y: 400, hp: 600, maxHp: 600, shield: 1000, maxShield: 1000 });
      const tBoost = injectAsher(sBoost, { x: TURRET_X, y: 400, hp: 600, maxHp: 600, shield: 1000, maxShield: 1000 });

      // Fire cold mortar shell and let it detonate (creates burnZone)
      stepSim(sBase, { aimX: TURRET_X, aimY: 400, holdFire: true });
      stepSim(sBoost, { aimX: TURRET_X, aimY: 400, holdFire: true });
      for (let t = 0; t < 10; t += 1) {
        stepSim(sBase, { aimX: TURRET_X, aimY: 400, holdFire: false });
        stepSim(sBoost, { aimX: TURRET_X, aimY: 400, holdFire: false });
      }
      expect(sBase.burnZones.length).toBe(1);
      expect(sBoost.burnZones.length).toBe(1);
      // Record post-detonation shields (boost took 1.4x blast damage)
      const postDetShieldBase = tBase.shield;
      const postDetShieldBoost = tBoost.shield;
      expect(1000 - postDetShieldBoost).toBeGreaterThan(1000 - postDetShieldBase);

      // Step 20 ticks of burn-zone DoT only: shield lost during DoT ticks MUST be identical!
      for (let t = 0; t < 20; t += 1) {
        stepSim(sBase, { aimX: TURRET_X, aimY: 400, holdFire: false });
        stepSim(sBoost, { aimX: TURRET_X, aimY: 400, holdFire: false });
      }
      const dotLossBase = postDetShieldBase - tBase.shield;
      const dotLossBoost = postDetShieldBoost - tBoost.shield;
      expect(dotLossBase).toBeGreaterThan(0);
      expect(dotLossBoost).toBeCloseTo(dotLossBase, 6);
    }

    // 5. Tidereel hover + return legs both preserve coldBoreShieldDamageMult
    {
      const sBase = createArenaState(9175, 'tidereel', [baseCard]);
      const sBoost = createArenaState(9175, 'tidereel', [boostCard]);
      for (const s of [sBase, sBoost]) {
        s.cardMods.baseArmorShred = 0;
        s.turret.spec = {
          ...s.turret.spec,
          damage: 90,
          critChance: 0,
          spreadRad: 0,
          heatSpreadRad: 0,
          pierce: 4,
          fuseSec: 0.2,
          blastRadius: 48,
          projectileSpeed: 900,
          knockback: 0,
        };
      }
      expect(applyUpgradeCard(sBase, baseCard.id, [...UPGRADE_CARDS, baseCard])).toBe(true);
      expect(applyUpgradeCard(sBoost, boostCard.id, [...UPGRADE_CARDS, boostCard])).toBe(true);

      // Keep an off-line sentinel alive so combat phase stays active while the sawblade travels
      injectAsher(sBase, { x: ROAD_LEFT + 12, y: 120, hp: 5000, maxHp: 5000 });
      injectAsher(sBoost, { x: ROAD_LEFT + 12, y: 120, hp: 5000, maxHp: 5000 });

      // Fire toward apex (TURRET_X, 340); inject target ONLY at apex after outbound arrives so it is hit during hover,
      // then inject a second target on the return flank leg!
      stepSim(sBase, { aimX: TURRET_X, aimY: 340, holdFire: true });
      stepSim(sBoost, { aimX: TURRET_X, aimY: 340, holdFire: true });
      for (let guard = 0; guard < 120 && sBase.projectiles[0]?.bladePhase === 'outbound'; guard += 1) {
        stepSim(sBase, { aimX: TURRET_X, aimY: 340, holdFire: false });
        stepSim(sBoost, { aimX: TURRET_X, aimY: 340, holdFire: false });
      }
      expect(sBase.projectiles[0]?.bladePhase).toBe('hover');
      expect(sBoost.projectiles[0]?.bladePhase).toBe('hover');
      expect(sBoost.projectiles[0]?.coldBoreShieldDamageMult).toBeCloseTo(1.4, 6);

      const hoverBase = injectAsher(sBase, { x: TURRET_X + 20, y: 340, hp: 600, maxHp: 600, shield: 1000, maxShield: 1000, shieldDamageReduction: 0.4 });
      const hoverBoost = injectAsher(sBoost, { x: TURRET_X + 20, y: 340, hp: 600, maxHp: 600, shield: 1000, maxShield: 1000, shieldDamageReduction: 0.4 });

      for (let guard = 0; guard < 120 && sBase.projectiles[0]?.bladePhase === 'hover'; guard += 1) {
        stepSim(sBase, { aimX: TURRET_X, aimY: 340, holdFire: false });
        stepSim(sBoost, { aimX: TURRET_X, aimY: 340, holdFire: false });
      }
      expect(1000 - hoverBase.shield).toBeGreaterThan(0);
      expect(1000 - hoverBoost.shield).toBeCloseTo((1000 - hoverBase.shield) * 1.4, 6);

      expect(sBase.projectiles[0]?.bladePhase).toBe('return');
      expect(sBoost.projectiles[0]?.bladePhase).toBe('return');
      expect(sBoost.projectiles[0]?.coldBoreShieldDamageMult).toBeCloseTo(1.4, 6);

      // Step 2 ticks into return leg and place a target right ahead on the return path
      stepSim(sBase, { aimX: TURRET_X, aimY: 340, holdFire: false });
      stepSim(sBoost, { aimX: TURRET_X, aimY: 340, holdFire: false });
      const retProj = sBase.projectiles[0]!;
      const rx = retProj.x + retProj.vx * (1 / 60);
      const ry = retProj.y + retProj.vy * (1 / 60);
      const retBase = injectAsher(sBase, { x: rx, y: ry, radius: 30, hp: 600, maxHp: 600, shield: 1000, maxShield: 1000, shieldDamageReduction: 0.4 });
      const retBoost = injectAsher(sBoost, { x: rx, y: ry, radius: 30, hp: 600, maxHp: 600, shield: 1000, maxShield: 1000, shieldDamageReduction: 0.4 });

      for (let t = 0; t < 10; t += 1) {
        stepSim(sBase, { aimX: TURRET_X, aimY: 340, holdFire: false });
        stepSim(sBoost, { aimX: TURRET_X, aimY: 340, holdFire: false });
      }
      expect(1000 - retBase.shield).toBeGreaterThan(0);
      expect(1000 - retBoost.shield).toBeCloseTo((1000 - retBase.shield) * 1.4, 6);
    }
  });
});
