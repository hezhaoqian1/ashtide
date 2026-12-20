import { describe, expect, it } from 'vitest';
import { UPGRADE_CARDS } from '../src/data/cards.ts';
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
  ARMOR_MITIGATION_SCALE,
  DEFAULT_ASHER_SPEC,
  MAX_JOINT_CARD_SHIELD_DAMAGE_MULT,
  ROAD_LEFT,
  ROAD_RIGHT,
  TURRET_X,
  TURRET_Y,
  applyUpgradeCard,
  computeProjectileRangeFalloffMult,
  computeProjectileRangeFalloffMultAtDist,
  createSimState,
  hashSimState,
  stepSim,
  turretDefToCreateSimOptions,
  type ArcChainEvent,
  type Asher,
  type Projectile,
  type SimEvent,
  type SimInput,
  type SimState,
  type TideConfig,
} from '../src/sim/index.ts';

const EXPECTED_JOINT_SHIELD_CAP = 1.7;

const FULL_POOL: readonly AnyUpgradeCardDef[] = [
  ...ALL_UPGRADE_CARDS,
  ...BATCH4A1_EXPANSION_CARDS,
  ...BATCH4B1_EXPANSION_CARDS,
  ...BATCH4B2_EXPANSION_CARDS,
];

function makeEmptyTideProvider(): (tide: number) => TideConfig {
  return (tide: number) => ({
    tide,
    name: `Slice AG Arena ${tide}`,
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
  } = {},
): UpgradeCardDef {
  return {
    id,
    name: `Cold Bore AG (${id})`,
    category: 'chassis',
    rarity: 'common',
    tags: ['cold_tap_burst'],
    ruleHook: {
      targetRule: 'heat_cycle',
      trigger: 'on_fire',
      ruleChangeSummary: 'Synthetic cold_bore_burst card for Core Slice AG verification.',
      playstyleShift: 'Cold shots carry shield-only multiplier.',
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
      maxStacks: 1,
      powerBudget: 6,
    },
  };
}

function makeAlternatingCard(
  id: string,
  overrides: {
    oddDamageMultiplier?: number;
    oddShieldDamageMultiplier?: number;
    oddArmorShredBonus?: number;
    oddKnockbackMultiplier?: number;
    evenDamageMultiplier?: number;
    evenKnockbackMultiplier?: number;
    evenArmorShredMultiplier?: number;
  } = {},
): UpgradeCardDef {
  return {
    id,
    name: `Alternating Polarity AG (${id})`,
    category: 'chassis',
    rarity: 'rare',
    tags: ['two_beat_rhythm', 'polarity_salvo'],
    ruleHook: {
      targetRule: 'fire_cadence',
      trigger: 'on_fire',
      ruleChangeSummary: 'Synthetic alternating_salvo_polarity card for Core Slice AG verification.',
      playstyleShift: 'Odd volleys carry shield-only multiplier.',
      tradeoffSummary: 'Even volleys strip armor shred.',
      effects: [
        {
          kind: 'alternating_salvo_polarity',
          oddDamageMultiplier: overrides.oddDamageMultiplier ?? 0.88,
          ...(overrides.oddShieldDamageMultiplier !== undefined
            ? { oddShieldDamageMultiplier: overrides.oddShieldDamageMultiplier }
            : {}),
          oddArmorShredBonus: overrides.oddArmorShredBonus ?? 0.75,
          oddKnockbackMultiplier: overrides.oddKnockbackMultiplier ?? 0,
          evenDamageMultiplier: overrides.evenDamageMultiplier ?? 1.12,
          evenKnockbackMultiplier: overrides.evenKnockbackMultiplier ?? 2.7,
          evenArmorShredMultiplier: overrides.evenArmorShredMultiplier ?? 0,
        },
      ],
    },
    draftPolicy: {
      minTide: 1,
      maxStacks: 1,
      powerBudget: 6,
    },
  };
}

function createArenaState(
  seed: number,
  turretId: TurretId = 'ashlance',
  extraCards: readonly AnyUpgradeCardDef[] = [],
  includeExpansionCards = false,
): SimState {
  const turretDef = TURRET_BY_ID[turretId]!;
  const pool = includeExpansionCards
    ? [...FULL_POOL, ...extraCards]
    : [...UPGRADE_CARDS, ...extraCards];
  const state = createSimState(seed, {
    ...turretDefToCreateSimOptions(turretDef),
    tideProvider: makeEmptyTideProvider(),
    upgradeCards: pool,
    includeExpansionCards,
  });
  state.phase = 'combat';
  state.tide = 5;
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
  const maxHp = overrides.maxHp ?? overrides.hp ?? 5000;
  const maxShield = overrides.maxShield ?? overrides.shield ?? 0;
  const asher: Asher = {
    id,
    kind: overrides.kind ?? 'test-asher',
    name: overrides.name ?? 'Test Asher',
    archetype: overrides.archetype ?? 'armored',
    x: overrides.x ?? TURRET_X,
    y: overrides.y ?? 440,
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
  state.turret.fireCooldown = 0;
  const events: SimEvent[] = [];
  events.push(...stepSim(state, { aimX, aimY, holdFire: true }));
  for (let i = 0; i < ticksAfterFire; i += 1) {
    events.push(...stepSim(state, { aimX, aimY, holdFire: false }));
  }
  return events;
}

function makeTestProjectile(overrides: Partial<Projectile> = {}): Projectile {
  return {
    id: 1,
    weaponId: 'mawbore',
    x: TURRET_X,
    y: TURRET_Y - 100,
    prevX: TURRET_X,
    prevY: TURRET_Y,
    vx: 0,
    vy: -900,
    radius: 5,
    damage: 56,
    baseDamage: 56,
    isCrit: false,
    pierceLeft: 0,
    piercedCount: 0,
    bouncesLeft: 0,
    bouncedCount: 0,
    hitIds: [],
    lifeTicks: 1,
    originX: TURRET_X,
    originY: TURRET_Y,
    maxRange: 760,
    optimalRangeMax: 220,
    farRangeDamageMult: 0.36,
    ...overrides,
  };
}

describe('Core Slice AG — R75-1 [P1] Joint #07 x #09 Shield Damage Multiplier Cap (1.70x)', () => {
  it('caps #07 (1.45x) + #09 (1.35x) and #07 (1.60x) + #09 (1.60x) at MAX_JOINT_CARD_SHIELD_DAMAGE_MULT = 1.70x on slag-carapace (DR=0.62) and slag-aegis (DR=0.78)', () => {
    const pairs = [
      { label: 'live #07 1.45x + #09 1.35x (uncapped 1.9575x)', coldMult: 1.45, oddMult: 1.35, expectedJoint: 1.7 },
      { label: 'max #07 1.60x + #09 1.60x (uncapped 2.56x)', coldMult: 1.6, oddMult: 1.6, expectedJoint: 1.7 },
      { label: 'sub-cap #07 1.20x + #09 1.20x (1.44x <= 1.70x)', coldMult: 1.2, oddMult: 1.2, expectedJoint: 1.44 },
    ] as const;

    const profiles = [
      { kind: 'slag-carapace', shieldDr: 0.62, blocksPierce: false, armor: 18 },
      { kind: 'slag-aegis', shieldDr: 0.78, blocksPierce: true, armor: 25 },
    ] as const;

    const sharedTurrets: readonly TurretId[] = ['ashlance', 'mawbore', 'tidereel'];

    for (let pi = 0; pi < pairs.length; pi += 1) {
      const pair = pairs[pi]!;
      const coldBase = makeColdBoreCard(`ag-cold-base-${pi}`);
      const coldBoost = makeColdBoreCard(`ag-cold-boost-${pi}`, {
        coldShieldDamageMultiplier: pair.coldMult,
      });
      const oddBase = makeAlternatingCard(`ag-odd-base-${pi}`);
      const oddBoost = makeAlternatingCard(`ag-odd-boost-${pi}`, {
        oddShieldDamageMultiplier: pair.oddMult,
      });

      for (let ti = 0; ti < sharedTurrets.length; ti += 1) {
        const turretId = sharedTurrets[ti]!;
        for (let ei = 0; ei < profiles.length; ei += 1) {
          const profile = profiles[ei]!;
          const seed = 97500 + pi * 100 + ti * 10 + ei;
          const sUnboosted = createArenaState(seed, turretId, [coldBase, oddBase]);
          const sJoint = createArenaState(seed, turretId, [coldBoost, oddBoost]);

          for (const s of [sUnboosted, sJoint]) {
            s.cardMods.baseArmorShred = 0;
            s.turret.spec = {
              ...s.turret.spec,
              critChance: 0,
              spreadRad: 0,
              heatSpreadRad: 0,
              knockback: 0,
              burnDps: 0,
              burnDurationSec: 0,
              ...(turretId === 'tidereel' ? { fuseSec: 0.08 } : {}),
            };
          }

          expect(
            applyUpgradeCard(sUnboosted, coldBase.id, [...UPGRADE_CARDS, coldBase, oddBase]),
          ).toBe(true);
          expect(
            applyUpgradeCard(sUnboosted, oddBase.id, [...UPGRADE_CARDS, coldBase, oddBase]),
          ).toBe(true);
          expect(
            applyUpgradeCard(sJoint, coldBoost.id, [...UPGRADE_CARDS, coldBoost, oddBoost]),
          ).toBe(true);
          expect(
            applyUpgradeCard(sJoint, oddBoost.id, [...UPGRADE_CARDS, coldBoost, oddBoost]),
          ).toBe(true);

          const targetY = turretId === 'mawbore' ? 540 : 440;
          const aimY = turretId === 'tidereel' ? 380 : targetY;
          const targetOpts: Partial<Asher> = {
            kind: profile.kind,
            x: TURRET_X,
            y: targetY,
            radius: turretId === 'mawbore' ? 38 : 22,
            hp: 5000,
            maxHp: 5000,
            shield: 5000,
            maxShield: 5000,
            armor: profile.armor,
            shieldDamageReduction: profile.shieldDr,
            shieldBlocksPierce: profile.blocksPierce,
          };
          const tUnboosted = injectAsher(sUnboosted, targetOpts);
          const tJoint = injectAsher(sJoint, targetOpts);

          for (const s of [sUnboosted, sJoint]) {
            injectAsher(s, { x: ROAD_LEFT + 12, y: 120, hp: 9000, maxHp: 9000 });
          }

          // Shot 1: Odd + Cold
          stepSim(sUnboosted, { aimX: TURRET_X, aimY, holdFire: true });
          stepSim(sJoint, { aimX: TURRET_X, aimY, holdFire: true });
          for (let k = 0; k < 180 && (sUnboosted.projectiles.length > 0 || sJoint.projectiles.length > 0); k += 1) {
            stepSim(sUnboosted, { aimX: TURRET_X, aimY, holdFire: false });
            stepSim(sJoint, { aimX: TURRET_X, aimY, holdFire: false });
          }
          expect(sUnboosted.projectiles.length).toBe(0);
          expect(sJoint.projectiles.length).toBe(0);

          const baseShieldLoss = 5000 - tUnboosted.shield;
          const jointShieldLoss = 5000 - tJoint.shield;
          expect(baseShieldLoss, `${pair.label} ${turretId} ${profile.kind}`).toBeGreaterThan(0);
          expect(jointShieldLoss / baseShieldLoss, `${pair.label} ${turretId} ${profile.kind}`).toBeCloseTo(
            pair.expectedJoint,
            5,
          );
          expect(tJoint.hp).toBe(5000);
        }
      }
    }

    expect(MAX_JOINT_CARD_SHIELD_DAMAGE_MULT).toBe(EXPECTED_JOINT_SHIELD_CAP);
  });

  it('keeps single #07 (1.45x / 1.60x) and single #09 (1.35x / 1.60x) 100% unchanged, preserves Even+Cold / Odd+Hot separation, and composes cleanly with #48 and #31', () => {
    const cold145 = makeColdBoreCard('ag-s-cold-145', {
      coldShieldDamageMultiplier: 1.45,
      coldDamageMultiplier: 1.0,
      hotDamageMultiplier: 1.0,
      coldArmorShredBonus: 0,
    });
    const cold160 = makeColdBoreCard('ag-s-cold-160', {
      coldShieldDamageMultiplier: 1.6,
      coldDamageMultiplier: 1.0,
      hotDamageMultiplier: 1.0,
      coldArmorShredBonus: 0,
    });
    const odd135 = makeAlternatingCard('ag-s-odd-135', {
      oddShieldDamageMultiplier: 1.35,
      oddDamageMultiplier: 1.0,
      evenDamageMultiplier: 1.0,
      oddArmorShredBonus: 0,
    });
    const odd160 = makeAlternatingCard('ag-s-odd-160', {
      oddShieldDamageMultiplier: 1.6,
      oddDamageMultiplier: 1.0,
      evenDamageMultiplier: 1.0,
      oddArmorShredBonus: 0,
    });

    const measureSingle = (card: UpgradeCardDef): number => {
      const s = createArenaState(97601, 'ashlance', [card]);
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
      expect(applyUpgradeCard(s, card.id, [...UPGRADE_CARDS, card])).toBe(true);
      const t = injectAsher(s, { x: TURRET_X, y: 440, hp: 5000, maxHp: 5000, shield: 5000, maxShield: 5000, shieldDamageReduction: 0.62 });
      fireSingleVolleyAndStep(s, TURRET_X, 440, 2);
      return 5000 - t.shield;
    };

    const unboosted = 100 * (1 - 0.62); // 38
    expect(measureSingle(cold145)).toBeCloseTo(unboosted * 1.45, 6);
    expect(measureSingle(cold160)).toBeCloseTo(unboosted * 1.6, 6);
    expect(measureSingle(odd135)).toBeCloseTo(unboosted * 1.35, 6);
    expect(measureSingle(odd160)).toBeCloseTo(unboosted * 1.6, 6);

    // Paired #07 (1.45x) + #09 (1.35x) + #48 shatter-breach-charge (0.94x) -> 0.94 * 1.70 on Odd+Cold,
    // 0.94 * 1.45 on Even+Cold, 0.94 * 1.35 on Odd+Hot; and #48 alone stays exact 0.94x!
    {
      const sSolo48 = createArenaState(97610, 'ashlance', [], true);
      const sJoint48 = createArenaState(97610, 'ashlance', [cold145, odd135], true);
      for (const s of [sSolo48, sJoint48]) {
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
      expect(applyUpgradeCard(sSolo48, 'ballistics-shatter-breach-charge', FULL_POOL)).toBe(true);
      expect(applyUpgradeCard(sJoint48, 'ballistics-shatter-breach-charge', [...FULL_POOL, cold145, odd135])).toBe(true);
      expect(applyUpgradeCard(sJoint48, cold145.id, [...FULL_POOL, cold145, odd135])).toBe(true);
      expect(applyUpgradeCard(sJoint48, odd135.id, [...FULL_POOL, cold145, odd135])).toBe(true);

      const tSolo48 = injectAsher(sSolo48, { kind: 'slag-aegis', x: TURRET_X, y: 440, hp: 5000, maxHp: 5000, shield: 5000, maxShield: 5000, shieldDamageReduction: 0.78 });
      const tJoint48 = injectAsher(sJoint48, { kind: 'slag-aegis', x: TURRET_X, y: 440, hp: 5000, maxHp: 5000, shield: 5000, maxShield: 5000, shieldDamageReduction: 0.78 });

      const rawBase = 100 * (1 - 0.78); // 22
      const expected48Eff = sSolo48.expansionMods?.shatterBreachShieldEfficiencyMult ?? 0.94;
      // Shot 1: Odd + Cold
      fireSingleVolleyAndStep(sSolo48, TURRET_X, 440, 2);
      fireSingleVolleyAndStep(sJoint48, TURRET_X, 440, 2);
      const solo48Loss = 5000 - tSolo48.shield;
      const joint48OddCold = 5000 - tJoint48.shield;
      expect(solo48Loss).toBeCloseTo(rawBase * expected48Eff, 6);
      expect(joint48OddCold).toBeCloseTo(solo48Loss * 1.7, 6);

      // Shot 2: Even + Cold -> only #07 (1.45x) * #48
      sJoint48.turret.heat = 0;
      const preEven = tJoint48.shield;
      fireSingleVolleyAndStep(sJoint48, TURRET_X, 440, 2);
      expect(preEven - tJoint48.shield).toBeCloseTo(solo48Loss * 1.45, 6);

      // Shot 3: Odd + Hot (heat 65% > 48%) -> only #09 (1.35x) * #48
      sJoint48.turret.heat = sJoint48.turret.spec.maxHeat * 0.65;
      const preOddHot = tJoint48.shield;
      fireSingleVolleyAndStep(sJoint48, TURRET_X, 440, 2);
      expect(preOddHot - tJoint48.shield).toBeCloseTo(solo48Loss * 1.35, 6);
    }

    // Paired #07 (1.45x) + #09 (1.35x) + #31 ballistics-casing-bypass: shield portion caps at 1.70x while HP bypass stays 1.0x!
    {
      const sSolo31 = createArenaState(97615, 'ashlance', [], true);
      const sJoint31 = createArenaState(97615, 'ashlance', [cold145, odd135], true);
      for (const s of [sSolo31, sJoint31]) {
        s.cardMods.baseArmorShred = 0;
        s.turret.throttleTier = 2;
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
      expect(applyUpgradeCard(sSolo31, 'ballistics-casing-bypass', FULL_POOL)).toBe(true);
      expect(applyUpgradeCard(sJoint31, 'ballistics-casing-bypass', [...FULL_POOL, cold145, odd135])).toBe(true);
      expect(applyUpgradeCard(sJoint31, cold145.id, [...FULL_POOL, cold145, odd135])).toBe(true);
      expect(applyUpgradeCard(sJoint31, odd135.id, [...FULL_POOL, cold145, odd135])).toBe(true);

      const tSolo31 = injectAsher(sSolo31, { kind: 'slag-carapace', x: TURRET_X, y: 440, hp: 5000, maxHp: 5000, shield: 5000, maxShield: 5000, shieldDamageReduction: 0.62 });
      const tJoint31 = injectAsher(sJoint31, { kind: 'slag-carapace', x: TURRET_X, y: 440, hp: 5000, maxHp: 5000, shield: 5000, maxShield: 5000, shieldDamageReduction: 0.62 });

      fireSingleVolleyAndStep(sSolo31, TURRET_X, 440, 2);
      fireSingleVolleyAndStep(sJoint31, TURRET_X, 440, 2);
      expect(5000 - tSolo31.hp).toBeGreaterThan(0);
      expect(tJoint31.hp).toBeCloseTo(tSolo31.hp, 6);
      expect(5000 - tJoint31.shield).toBeCloseTo((5000 - tSolo31.shield) * 1.7, 6);
    }

    // Paired #07 (1.45x) + #09 (1.35x) shield break overflow uses capped 1.70x with zero boosted HP bleed-through,
    // and mid-flight projectile corruption (99x + 99x) clamps strictly to 1.70x
    {
      const sBreak = createArenaState(97620, 'ashlance', [cold145, odd135]);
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
      expect(applyUpgradeCard(sBreak, cold145.id, [...UPGRADE_CARDS, cold145, odd135])).toBe(true);
      expect(applyUpgradeCard(sBreak, odd135.id, [...UPGRADE_CARDS, cold145, odd135])).toBe(true);
      const tBreak = injectAsher(sBreak, {
        kind: 'slag-carapace',
        x: TURRET_X,
        y: 440,
        hp: 500,
        maxHp: 500,
        shield: 30,
        maxShield: 300,
        armor: 20,
        shieldDamageReduction: 0.62,
      });
      const afterArmor = 100 * (ARMOR_MITIGATION_SCALE / (ARMOR_MITIGATION_SCALE + 20));
      const shieldIncoming = afterArmor * (1 - 0.62) * 1.7;
      const expectedHpDmg = afterArmor * (1 - 30 / shieldIncoming);
      const evs = fireSingleVolleyAndStep(sBreak, TURRET_X, 440, 2);
      const hit = evs.find((e) => e.type === 'hit');
      expect(hit?.type).toBe('hit');
      if (hit?.type === 'hit') {
        expect(hit.shieldBroken).toBe(true);
        expect(hit.shieldDamage).toBeCloseTo(30, 6);
        expect(hit.hpDamage).toBeCloseTo(expectedHpDmg, 6);
        expect(hit.hpDamage).toBeLessThan(afterArmor);
      }
      expect(tBreak.hp).toBeCloseTo(500 - expectedHpDmg, 6);

      // Corrupted airborne projectile (cold=99, odd=99) caps strictly at 1.70x
      const sMut = createArenaState(97621, 'ashlance');
      sMut.cardMods.baseArmorShred = 0;
      sMut.turret.spec = {
        ...sMut.turret.spec,
        damage: 100,
        critChance: 0,
        spreadRad: 0,
        heatSpreadRad: 0,
        pierce: 0,
        projectileSpeed: 600,
        knockback: 0,
      };
      const tMut = injectAsher(sMut, { x: TURRET_X, y: 540, hp: 5000, maxHp: 5000, shield: 5000, maxShield: 5000, shieldDamageReduction: 0.62 });
      stepSim(sMut, { aimX: TURRET_X, aimY: 540, holdFire: true });
      expect(sMut.projectiles.length).toBe(1);
      sMut.projectiles[0]!.coldBoreShieldDamageMult = 99;
      sMut.projectiles[0]!.oddShieldDamageMult = 99;
      for (let t = 0; t < 60; t += 1) {
        stepSim(sMut, { aimX: TURRET_X, aimY: 540, holdFire: false });
      }
      expect(5000 - tMut.shield).toBeCloseTo(100 * (1 - 0.62) * 1.7, 6);
    }

    // Twin-replay + mid-flight JSON round-trip determinism with paired #07 (1.45x) + #09 (1.35x)
    {
      const twinA = createArenaState(97630, 'ashlance', [cold145, odd135]);
      const twinB = createArenaState(97630, 'ashlance', [cold145, odd135]);
      for (const s of [twinA, twinB]) {
        s.turret.spec = { ...s.turret.spec, projectileSpeed: 550 };
        expect(applyUpgradeCard(s, cold145.id, [...UPGRADE_CARDS, cold145, odd135])).toBe(true);
        expect(applyUpgradeCard(s, odd135.id, [...UPGRADE_CARDS, cold145, odd135])).toBe(true);
        injectAsher(s, { kind: 'slag-carapace', x: TURRET_X, y: 260, hp: 2000, maxHp: 2000, shield: 2000, maxShield: 2000, shieldDamageReduction: 0.62 });
      }
      let snapped: SimState | null = null;
      for (let tick = 0; tick < 120; tick += 1) {
        const roadMid = (ROAD_LEFT + ROAD_RIGHT) / 2;
        const inp: SimInput = { aimX: roadMid, aimY: 260, holdFire: tick % 30 === 0 };
        stepSim(twinA, inp);
        stepSim(twinB, inp);
        const hA = hashSimState(twinA);
        expect(hashSimState(twinB)).toBe(hA);
        if (tick === 1) {
          snapped = JSON.parse(JSON.stringify(twinA)) as SimState;
          expect(hashSimState(snapped)).toBe(hA);
        } else if (snapped !== null) {
          stepSim(snapped, inp);
          expect(hashSimState(snapped)).toBe(hA);
        }
      }
    }
  });
});

describe('Core Slice AG — AC R3 [P2] computeProjectileRangeFalloffMult defense-in-depth', () => {
  it('sanitizes malformed farRangeDamageMult (-1, -Infinity, NaN, +Infinity) and negative optimalRangeMax (-50) while remaining 100% bit-identical on valid projectiles', () => {
    // 1. farRangeDamageMult = -1 clamps far floor to 0 -> strictly finite and in [0, 1] across all distances
    const negFarProj = makeTestProjectile({ farRangeDamageMult: -1, optimalRangeMax: 220, maxRange: 760 });
    expect(computeProjectileRangeFalloffMult(negFarProj, TURRET_X, TURRET_Y, TURRET_X, TURRET_Y - 150)).toBe(1);
    const negMid = computeProjectileRangeFalloffMult(negFarProj, TURRET_X, TURRET_Y, TURRET_X, TURRET_Y - 490);
    expect(Number.isFinite(negMid)).toBe(true);
    expect(negMid).toBeCloseTo(0.5, 12);
    const negFar660 = computeProjectileRangeFalloffMult(negFarProj, TURRET_X, TURRET_Y, TURRET_X, TURRET_Y - 660);
    expect(Number.isFinite(negFar660)).toBe(true);
    expect(negFar660).toBeGreaterThanOrEqual(0);
    expect(negFar660).toBeCloseTo(1 - 440 / 540, 12);
    const negFar760 = computeProjectileRangeFalloffMult(negFarProj, TURRET_X, TURRET_Y, TURRET_X, TURRET_Y - 760);
    expect(Number.isFinite(negFar760)).toBe(true);
    expect(negFar760).toBe(0);

    // 2. Non-finite farRangeDamageMult (-Infinity, NaN, +Infinity) fails safe to 1 (no falloff corruption)
    for (const badFar of [Number.NEGATIVE_INFINITY, Number.NaN, Number.POSITIVE_INFINITY]) {
      const p = makeTestProjectile({ farRangeDamageMult: badFar, optimalRangeMax: 220, maxRange: 760 });
      const m = computeProjectileRangeFalloffMult(p, TURRET_X, TURRET_Y, TURRET_X, TURRET_Y - 660);
      expect(Number.isFinite(m), `farRangeDamageMult=${badFar}`).toBe(true);
      expect(m, `farRangeDamageMult=${badFar}`).toBe(1);
    }

    // 3. Negative optimalRangeMax (-50) fails closed to 1 (both with positive and negative maxRange)
    for (const maxRange of [760, -10]) {
      const negOptProj = makeTestProjectile({ optimalRangeMax: -50, maxRange, farRangeDamageMult: 0.36 });
      const mClose = computeProjectileRangeFalloffMult(negOptProj, TURRET_X, TURRET_Y, TURRET_X, TURRET_Y - 150);
      const mFar = computeProjectileRangeFalloffMult(negOptProj, TURRET_X, TURRET_Y, TURRET_X, TURRET_Y - 660);
      expect(mClose, `optimalRangeMax=-50 maxRange=${maxRange} D=150`).toBe(1);
      expect(mFar, `optimalRangeMax=-50 maxRange=${maxRange} D=660`).toBe(1);
    }

    // 4. Direct computeProjectileRangeFalloffMultAtDist check (including non-finite effectiveDist)
    expect(computeProjectileRangeFalloffMultAtDist(negFarProj, 660)).toBeCloseTo(1 - 440 / 540, 12);
    expect(computeProjectileRangeFalloffMultAtDist(negFarProj, 900)).toBe(0);
    expect(computeProjectileRangeFalloffMultAtDist(negFarProj, Number.NaN)).toBe(0);
    expect(
      computeProjectileRangeFalloffMultAtDist(
        makeTestProjectile({ farRangeDamageMult: Number.NEGATIVE_INFINITY }),
        660,
      ),
    ).toBe(1);
    expect(
      computeProjectileRangeFalloffMultAtDist(
        makeTestProjectile({ farRangeDamageMult: Number.NEGATIVE_INFINITY }),
        Number.NaN,
      ),
    ).toBe(1);
    expect(
      computeProjectileRangeFalloffMultAtDist(makeTestProjectile({ optimalRangeMax: -50 }), 150),
    ).toBe(1);

    // 5. 100% bit-identical output on valid projectiles (including optimalRangeMax === 0 and farRangeDamageMult === 0 / 0.36 / 1)
    const validMaw = makeTestProjectile({ optimalRangeMax: 220, maxRange: 760, farRangeDamageMult: 0.36 });
    for (const d of [0, 150, 220, 350, 490, 660, 760, 900]) {
      const expected =
        d <= 220 ? 1 : 1 - Math.min(1, Math.max(0, (d - 220) / (760 - 220))) * (1 - 0.36);
      expect(
        computeProjectileRangeFalloffMult(validMaw, TURRET_X, TURRET_Y, TURRET_X, TURRET_Y - d),
        `valid mawbore D=${d}`,
      ).toBe(expected);
    }
    const zeroOptProj = makeTestProjectile({ optimalRangeMax: 0, maxRange: 760, farRangeDamageMult: 0.4 });
    expect(computeProjectileRangeFalloffMult(zeroOptProj, TURRET_X, TURRET_Y, TURRET_X, TURRET_Y - 380)).toBe(0.7);
    expect(computeProjectileRangeFalloffMult(zeroOptProj, TURRET_X, TURRET_Y, TURRET_X, TURRET_Y - 760)).toBe(0.4);
  });

  it('prevents negative / -Infinity arc_chain damage in #46 shred-resonance and #56 arc-pylon when proj.farRangeDamageMult or optimalRangeMax is mutated in-flight', () => {
    const mutations: ReadonlyArray<{
      readonly label: string;
      readonly mutate: (p: Projectile) => void;
      readonly expectZeroPylonArc?: boolean;
    }> = [
      { label: 'farRangeDamageMult=-1', mutate: (p) => { p.farRangeDamageMult = -1; } },
      {
        label: 'farRangeDamageMult=-1 at t=1 (falloffMaxRange=500)',
        mutate: (p) => { p.farRangeDamageMult = -1; p.falloffMaxRange = 500; },
        expectZeroPylonArc: true,
      },
      { label: 'farRangeDamageMult=-Infinity', mutate: (p) => { p.farRangeDamageMult = Number.NEGATIVE_INFINITY; } },
      { label: 'farRangeDamageMult=NaN', mutate: (p) => { p.farRangeDamageMult = Number.NaN; } },
      { label: 'farRangeDamageMult=+Infinity', mutate: (p) => { p.farRangeDamageMult = Number.POSITIVE_INFINITY; } },
      { label: 'optimalRangeMax=-50', mutate: (p) => { p.optimalRangeMax = -50; } },
    ];

    // 1. #46 shred-resonance at D=660 (beyond mawbore optimalRangeMax=220)
    for (let i = 0; i < mutations.length; i += 1) {
      const m = mutations[i]!;
      const s = createArenaState(97700 + i, 'mawbore', [], true);
      s.turret.spec = {
        ...s.turret.spec,
        critChance: 0,
        spreadRad: 0,
        heatSpreadRad: 0,
        knockback: 0,
        coolRate: 0,
        maxHeat: 100_000,
      };
      expect(applyUpgradeCard(s, 'ballistics-shred-resonance', FULL_POOL)).toBe(true);
      const targetY = TURRET_Y - 660;
      const primary = injectAsher(s, {
        kind: 'slag-carapace',
        x: TURRET_X,
        y: targetY,
        hp: 5000,
        maxHp: 5000,
        shield: 1000,
        maxShield: 1000,
      });
      const neighbor = injectAsher(s, {
        x: TURRET_X + 40,
        y: targetY,
        hp: 5000,
        maxHp: 5000,
      });

      stepSim(s, { aimX: TURRET_X, aimY: targetY, holdFire: true });
      expect(s.projectiles.length).toBeGreaterThan(0);
      for (const p of s.projectiles) {
        m.mutate(p);
      }

      const evs: SimEvent[] = [];
      for (let t = 0; t < 50; t += 1) {
        evs.push(...stepSim(s, { aimX: TURRET_X, aimY: targetY, holdFire: false }));
      }

      const arcs = evs.filter(
        (e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'shred_resonance',
      );
      expect(arcs.length, `#46 ${m.label} must emit arc_chain`).toBeGreaterThan(0);
      for (const a of arcs) {
        expect(Number.isFinite(a.damage), `#46 ${m.label} arc damage must be finite (got ${a.damage})`).toBe(true);
        expect(a.damage, `#46 ${m.label} arc damage must be >= 0 (got ${a.damage})`).toBeGreaterThanOrEqual(0);
      }
      expect(Number.isFinite(primary.hp) && primary.hp <= 5000).toBe(true);
      expect(Number.isFinite(primary.shield) && primary.shield <= 1000).toBe(true);
      expect(Number.isFinite(neighbor.hp) && neighbor.hp <= 5000).toBe(true);
    }

    // 2. #56 arc-pylon-beacon at D=660 (exercises computeProjectileRangeFalloffMultAtDist directly)
    for (let i = 0; i < mutations.length; i += 1) {
      const m = mutations[i]!;
      const s = createArenaState(97750 + i, 'mawbore', [], true);
      s.turret.spec = {
        ...s.turret.spec,
        critChance: 0,
        spreadRad: 0,
        heatSpreadRad: 0,
        knockback: 0,
        coolRate: 0,
        maxHeat: 100_000,
      };
      expect(applyUpgradeCard(s, 'ballistics-arc-pylon-beacon', FULL_POOL)).toBe(true);
      s.expansionMods!.pylonHeatThreshold = 1e9;
      const farY = TURRET_Y - 660;
      s.deployables.push({
        id: 8800 + i,
        kind: 'arc_pylon',
        x: TURRET_X,
        y: farY,
        radius: 18,
        permanent: false,
        remainingTicks: 300,
        maxTicks: 600,
        actionCooldownTicks: 999,
        relayCooldownTicks: 0,
        hp: 100,
        maxHp: 100,
        createdAtTick: 0,
        side: 0,
      });
      const target = injectAsher(s, {
        x: TURRET_X + 55,
        y: farY,
        hp: 5000,
        maxHp: 5000,
      });

      stepSim(s, { aimX: TURRET_X, aimY: farY, holdFire: true });
      expect(s.projectiles.length).toBeGreaterThan(0);
      for (const p of s.projectiles) {
        m.mutate(p);
      }

      const evs: SimEvent[] = [];
      for (let t = 0; t < 50; t += 1) {
        evs.push(...stepSim(s, { aimX: TURRET_X, aimY: farY, holdFire: false }));
      }
      const pylonArcs = evs.filter(
        (e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'pylon',
      );
      if (m.expectZeroPylonArc === true) {
        expect(pylonArcs.length, `#56 ${m.label} skips 0-dmg pylon arc`).toBe(0);
      } else {
        expect(pylonArcs.length, `#56 ${m.label} must emit pylon arc`).toBeGreaterThan(0);
      }
      for (const a of pylonArcs) {
        expect(Number.isFinite(a.damage), `#56 ${m.label} arc damage finite`).toBe(true);
        expect(a.damage, `#56 ${m.label} arc damage >= 0`).toBeGreaterThanOrEqual(0);
      }
      expect(Number.isFinite(target.hp) && target.hp <= 5000).toBe(true);
    }
  });
});
