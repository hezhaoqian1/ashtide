import { describe, expect, it } from 'vitest';
import { UPGRADE_CARDS } from '../src/data/cards.ts';
import {
  ALL_UPGRADE_CARDS,
  BATCH4A1_EXPANSION_CARDS,
  BATCH4B1_EXPANSION_CARDS,
  BATCH4B2_EXPANSION_CARDS,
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
    name: `Slice AD Arena ${tide}`,
    isBossTide: false,
    intermissionTicks: 0,
    groups: [],
  });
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
    maxStacks?: number;
    minTide?: number;
  } = {},
): UpgradeCardDef {
  return {
    id,
    name: `Alternating Polarity Test (${id})`,
    category: 'chassis',
    rarity: 'rare',
    tags: ['two_beat_rhythm', 'polarity_salvo'],
    ruleHook: {
      targetRule: 'fire_cadence',
      trigger: 'on_fire',
      ruleChangeSummary:
        'Synthetic alternating_salvo_polarity card for Core Slice AD verification.',
      playstyleShift: 'Odd volleys carry optional shield-only damage multiplier.',
      tradeoffSummary: 'Even volleys strip all armor shred.',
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
      minTide: overrides.minTide ?? 1,
      maxStacks: overrides.maxStacks ?? 2,
      powerBudget: 1,
    },
  };
}

function createArenaState(
  seed: number,
  turretId: TurretId = 'ashlance',
  extraCards: readonly UpgradeCardDef[] = [],
  tide = 5,
): SimState {
  const turretDef = TURRET_BY_ID[turretId]!;
  const state = createSimState(seed, {
    ...turretDefToCreateSimOptions(turretDef),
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

describe('Core Slice AD: #09 alternating_salvo_polarity optional oddShieldDamageMultiplier', () => {
  it('boosts odd volley shield damage by 1.35x across all 4 legal turrets (cinderlob, mawbore, tidereel, ashlance) on slag-carapace (0.62 DR) and slag-aegis (0.78 DR), turning 2-shot shielded DPS > 1.05x while keeping even volley (0% shred) and unshielded targets untouched', () => {
    const baseCard = makeAlternatingCard('test-alt-base');
    const boostCard = makeAlternatingCard('test-alt-135', {
      oddShieldDamageMultiplier: 1.35,
    });

    const legalTurrets: readonly TurretId[] = ['cinderlob', 'mawbore', 'tidereel', 'ashlance'];
    const shieldedProfiles = [
      { kind: 'slag-carapace', shieldDr: 0.62, blocksPierce: false },
      { kind: 'slag-aegis', shieldDr: 0.78, blocksPierce: true },
    ] as const;

    for (let ti = 0; ti < legalTurrets.length; ti += 1) {
      const turretId = legalTurrets[ti]!;
      for (let pi = 0; pi < shieldedProfiles.length; pi += 1) {
        const profile = shieldedProfiles[pi]!;
        const seed = 9500 + ti * 20 + pi;
        const sUncarded = createArenaState(seed, turretId);
        const sAltBase = createArenaState(seed, turretId, [baseCard]);
        const sAltBoost = createArenaState(seed, turretId, [boostCard]);

        for (const s of [sUncarded, sAltBase, sAltBoost]) {
          s.turret.spec = {
            ...s.turret.spec,
            critChance: 0,
            spreadRad: 0,
            heatSpreadRad: 0,
            knockback: 0,
            burnDps: 0,
            burnDurationSec: 0,
            ...(turretId === 'cinderlob' ? { fuseSec: 0.1 } : {}),
            ...(turretId === 'tidereel' ? { fuseSec: 0.08 } : {}),
          };
        }

        expect(applyUpgradeCard(sAltBase, baseCard.id, [...UPGRADE_CARDS, baseCard])).toBe(true);
        expect(applyUpgradeCard(sAltBoost, boostCard.id, [...UPGRADE_CARDS, boostCard])).toBe(true);
        expect(sAltBase.cardMods.oddShieldDamageMult).toBeUndefined();
        expect(sAltBoost.cardMods.oddShieldDamageMult).toBeCloseTo(1.35, 6);

        const targetY = turretId === 'mawbore' ? 540 : 440;
        const aimY = turretId === 'tidereel' ? 380 : targetY;
        const maxSettleTicks = 180;
        const settleAll = (s: SimState): void => {
          for (let k = 0; k < maxSettleTicks && s.projectiles.length > 0; k += 1) {
            stepSim(s, { aimX: TURRET_X, aimY, holdFire: false });
          }
          expect(s.projectiles.length).toBe(0);
        };

        const targetOpts: Partial<Asher> = {
          kind: profile.kind,
          x: TURRET_X,
          y: targetY,
          radius: turretId === 'mawbore' ? 38 : 22,
          hp: 5000,
          maxHp: 5000,
          shield: 5000,
          maxShield: 5000,
          armor: 0,
          shieldDamageReduction: profile.shieldDr,
          shieldBlocksPierce: profile.blocksPierce,
        };
        const tUncarded = injectAsher(sUncarded, targetOpts);
        const tAltBase = injectAsher(sAltBase, targetOpts);
        const tAltBoost = injectAsher(sAltBoost, targetOpts);

        // Keep an off-line sentinel alive so tidereel/cinderlob projectiles always complete cleanly
        for (const s of [sUncarded, sAltBase, sAltBoost]) {
          injectAsher(s, { x: ROAD_LEFT + 12, y: 120, hp: 9000, maxHp: 9000 });
        }

        // Shot 1 (shotsFired === 0 -> ODD volley)
        stepSim(sUncarded, { aimX: TURRET_X, aimY, holdFire: true });
        stepSim(sAltBase, { aimX: TURRET_X, aimY, holdFire: true });
        stepSim(sAltBoost, { aimX: TURRET_X, aimY, holdFire: true });
        settleAll(sUncarded);
        settleAll(sAltBase);
        settleAll(sAltBoost);

        const uncardedShot1 = 5000 - tUncarded.shield;
        const altBaseShot1 = 5000 - tAltBase.shield;
        const altBoostShot1 = 5000 - tAltBoost.shield;

        expect(uncardedShot1).toBeGreaterThan(0);
        expect(altBaseShot1).toBeGreaterThan(0);
        // Odd volley shield damage scales by exact 1.35x!
        expect(altBoostShot1).toBeCloseTo(altBaseShot1 * 1.35, 5);
        expect(tAltBoost.hp).toBe(5000);

        // Reset heat between volleys so redline/heat spread never confounds the 2-shot comparison
        for (const s of [sUncarded, sAltBase, sAltBoost]) {
          s.turret.heat = 0;
          s.turret.fireCooldown = 0;
        }
        const preEvenUncarded = tUncarded.shield;
        const preEvenAltBase = tAltBase.shield;
        const preEvenAltBoost = tAltBoost.shield;

        // Shot 2 (shotsFired === 1 -> EVEN volley: 0% armor shred, NO oddShieldDamageMultiplier!)
        stepSim(sUncarded, { aimX: TURRET_X, aimY, holdFire: true });
        stepSim(sAltBase, { aimX: TURRET_X, aimY, holdFire: true });
        stepSim(sAltBoost, { aimX: TURRET_X, aimY, holdFire: true });
        for (const p of sAltBoost.projectiles) {
          expect(p.oddShieldDamageMult).toBeUndefined();
          expect(p.armorShredMult).toBe(0);
        }
        settleAll(sUncarded);
        settleAll(sAltBase);
        settleAll(sAltBoost);

        const uncardedShot2 = preEvenUncarded - tUncarded.shield;
        const altBaseShot2 = preEvenAltBase - tAltBase.shield;
        const altBoostShot2 = preEvenAltBoost - tAltBoost.shield;

        expect(altBaseShot2).toBeGreaterThan(0);
        // Even volley is bit-identical between base #09 and 1.35x #09 (zero shield boost & 0% armor shred preserved)
        expect(altBoostShot2).toBeCloseTo(altBaseShot2, 6);

        // Verify 2-shot shielded DPS flips strictly positive (> 1.05x vs uncarded baseline!)
        const uncardedTwoShot = uncardedShot1 + uncardedShot2;
        const altBoostTwoShot = altBoostShot1 + altBoostShot2;
        expect(altBoostTwoShot / uncardedTwoShot).toBeGreaterThan(1.05);
      }
    }

    // Unshielded targets (armor = 0 and armor = 60): exact 1.0x on BOTH odd and even volleys!
    for (const armor of [0, 60]) {
      const sBase = createArenaState(9590 + armor, 'ashlance', [baseCard]);
      const sBoost = createArenaState(9590 + armor, 'ashlance', [boostCard]);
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

      const tBase = injectAsher(sBase, {
        x: TURRET_X,
        y: 440,
        hp: 2000,
        maxHp: 2000,
        shield: 0,
        maxShield: 0,
        armor,
      });
      const tBoost = injectAsher(sBoost, {
        x: TURRET_X,
        y: 440,
        hp: 2000,
        maxHp: 2000,
        shield: 0,
        maxShield: 0,
        armor,
      });

      // Odd shot
      fireSingleVolleyAndStep(sBase, TURRET_X, 440, 2);
      fireSingleVolleyAndStep(sBoost, TURRET_X, 440, 2);
      expect(tBase.hp).toBeLessThan(2000);
      expect(tBoost.hp).toBe(tBase.hp);

      // Even shot
      sBase.turret.heat = 0;
      sBoost.turret.heat = 0;
      const postOddBase = tBase.hp;
      fireSingleVolleyAndStep(sBase, TURRET_X, 440, 2);
      fireSingleVolleyAndStep(sBoost, TURRET_X, 440, 2);
      expect(tBase.hp).toBeLessThan(postOddBase);
      expect(tBoost.hp).toBe(tBase.hp);
    }
  });

  it('produces zero boosted HP bleed-through on shield break and respects Boss phase-gate & <=8.0x anti-nuke cap', () => {
    // 1. Exact arithmetic on shield break: base=100, oddDamageMult=1.0, oddShieldMult=1.5, DR=0, armor=0, shield=60 -> HP dmg=60
    const exactCard = makeAlternatingCard('test-alt-exact-150', {
      oddDamageMultiplier: 1.0,
      oddShieldDamageMultiplier: 1.5,
      oddArmorShredBonus: 0,
    });
    const sExact = createArenaState(9601, 'ashlance', [exactCard]);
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
      y: 440,
      hp: 300,
      maxHp: 300,
      shield: 60,
      maxShield: 60,
      armor: 0,
      shieldDamageReduction: 0,
    });
    const evExact = fireSingleVolleyAndStep(sExact, TURRET_X, 440, 2);
    const hitExact = evExact.find((e) => e.type === 'hit');
    expect(hitExact?.type).toBe('hit');
    if (hitExact?.type === 'hit') {
      expect(hitExact.shieldBroken).toBe(true);
      expect(hitExact.shieldDamage).toBeCloseTo(60, 6);
      // shieldIncoming = 100 * 1.5 = 150; overflowFrac = 1 - 60/150 = 0.6; hpDamage = 100 * 0.6 = 60 (NOT 150 - 60 = 90!)
      expect(hitExact.hpDamage).toBeCloseTo(60, 6);
    }
    expect(exactTarget.shield).toBe(0);
    expect(exactTarget.hp).toBeCloseTo(240, 6);

    // 2. Slag-aegis (78% DR + armor 25) shield break overflow formula check with oddShieldDamageMultiplier=1.35
    const card135 = makeAlternatingCard('test-alt-break-135', {
      oddDamageMultiplier: 0.88,
      oddShieldDamageMultiplier: 1.35,
      oddArmorShredBonus: 0.75,
    });
    const sBreak = createArenaState(9602, 'ashlance', [card135]);
    sBreak.cardMods.baseArmorShred = 0.1;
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
    expect(applyUpgradeCard(sBreak, card135.id, [...UPGRADE_CARDS, card135])).toBe(true);
    const aegisBreak = injectAsher(sBreak, {
      kind: 'slag-aegis',
      x: TURRET_X,
      y: 440,
      hp: 400,
      maxHp: 400,
      shield: 40,
      maxShield: 500,
      armor: 25,
      shieldDamageReduction: 0.78,
      shieldBlocksPierce: true,
    });
    const rawDamage = 100 * 0.88;
    const totalShred = Math.min(1, 0.1 + 0.75);
    const effArmor = 25 * (1 - totalShred);
    const afterArmor = rawDamage * (ARMOR_MITIGATION_SCALE / (ARMOR_MITIGATION_SCALE + effArmor));
    const effShieldDr = 0.78 * (1 - totalShred);
    const shieldIncoming = afterArmor * (1 - effShieldDr) * 1.35;
    const expectedHpDamage = afterArmor * (1 - 40 / shieldIncoming);

    const evBreak = fireSingleVolleyAndStep(sBreak, TURRET_X, 440, 2);
    const hitBreak = evBreak.find((e) => e.type === 'hit');
    expect(hitBreak?.type).toBe('hit');
    if (hitBreak?.type === 'hit') {
      expect(hitBreak.shieldBroken).toBe(true);
      expect(hitBreak.shieldDamage).toBeCloseTo(40, 6);
      expect(hitBreak.hpDamage).toBeCloseTo(expectedHpDamage, 6);
      expect(hitBreak.hpDamage).toBeLessThan(afterArmor);
    }
    expect(aegisBreak.shield).toBe(0);
    expect(aegisBreak.hp).toBeCloseTo(400 - expectedHpDamage, 6);

    // 3. Boss phase-gate clamp remains honored when oddShieldDamageMultiplier breaks boss shield
    const sBoss = createArenaState(9603, 'ashlance', [card135]);
    sBoss.turret.spec = {
      ...sBoss.turret.spec,
      damage: 4000,
      critChance: 0,
      spreadRad: 0,
      heatSpreadRad: 0,
      pierce: 0,
      projectileSpeed: 20_000,
      knockback: 0,
    };
    expect(applyUpgradeCard(sBoss, card135.id, [...UPGRADE_CARDS, card135])).toBe(true);
    const boss = injectAsher(sBoss, {
      kind: 'boss-ironspine',
      isBoss: true,
      tidebringerId: 'tidebringer-ironspine',
      formIndex: 1,
      x: TURRET_X,
      y: 380,
      hp: 1000,
      maxHp: 1000,
      shield: 200,
      maxShield: 200,
      armor: 0,
      shieldDamageReduction: 0.5,
    });
    fireSingleVolleyAndStep(sBoss, TURRET_X, 380, 2);
    expect(boss.hp).toBeGreaterThanOrEqual(650 - 1e-6);
    expect(boss.formIndex).toBe(2);

    // 4. <=8.0x anti-nuke cap with #09 (oddShieldDamageMultiplier=1.35) + #12 + #27
    const full60With135 = [
      ...ALL_UPGRADE_CARDS.map((c) =>
        c.id === 'chassis-alternating-barrels' ? card135 : c,
      ),
      ...BATCH4A1_EXPANSION_CARDS,
      ...BATCH4B1_EXPANSION_CARDS,
      ...BATCH4B2_EXPANSION_CARDS,
    ];
    const sCap = createSimState(9604, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID.ashlance!),
      tideProvider: makeEmptyTideProvider(),
      upgradeCards: full60With135,
    });
    sCap.phase = 'combat';
    sCap.tide = 5;
    sCap.tideState.intermissionTicksLeft = 0;
    sCap.tideState.pendingSpawns = [];
    sCap.tideState.totalToSpawn = 999;
    sCap.ashers = [];
    sCap.projectiles = [];
    expect(applyUpgradeCard(sCap, card135.id, full60With135)).toBe(true);
    expect(applyUpgradeCard(sCap, 'ballistics-sniper-horizon', full60With135)).toBe(true);
    expect(applyUpgradeCard(sCap, 'tide-kiln-draft-bellows', full60With135)).toBe(true);
    sCap.turret.spec = { ...sCap.turret.spec, critChance: 1.0, spreadRad: 0, heatSpreadRad: 0 };
    sCap.expansionMods!.kilnDraftActiveTicks = 180;
    sCap.turret.heat = sCap.turret.spec.maxHeat * 0.89;
    sCap.turret.shotsFired = 0; // odd volley
    const baseSpecDmg = sCap.turret.spec.damage;
    // Place 5 unshielded dummies at far range so 5th pierced target hits high conditional mult
    for (let i = 0; i < 5; i += 1) {
      injectAsher(sCap, {
        x: TURRET_X,
        y: 580 - i * 110,
        hp: 50_000,
        maxHp: 50_000,
        shield: 0,
        maxShield: 0,
        armor: 0,
      });
    }
    const capEvents = fireSingleVolleyAndStep(sCap, TURRET_X, 100, 15);
    const maxHitDmg = Math.max(
      ...capEvents.filter((e) => e.type === 'hit').map((e) => (e.type === 'hit' ? e.damage : 0)),
    );
    expect(maxHitDmg).toBeGreaterThan(0);
    expect(maxHitDmg).toBeLessThanOrEqual(baseSpecDmg * 8.0 + 1e-6);
  });

  it('sanitizes and clamps oddShieldDamageMultiplier to [1.0, 1.60] across invalid inputs, stacking, and runtime state/projectile corruption', () => {
    // 1. Invalid / <= 1.0 values leave cardMods.oddShieldDamageMult undefined (1.0x behavior)
    for (const rawVal of [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      -2,
      0,
      0.5,
      1.0,
    ]) {
      const card = makeAlternatingCard(`test-alt-invalid-${String(rawVal)}`, {
        oddShieldDamageMultiplier: rawVal,
      });
      const s = createArenaState(9610, 'ashlance', [card]);
      expect(applyUpgradeCard(s, card.id, [...UPGRADE_CARDS, card])).toBe(true);
      expect(s.cardMods.oddShieldDamageMult).toBeUndefined();
    }

    // 2. > 1.60 clamps strictly to 1.60
    const overCard = makeAlternatingCard('test-alt-over-250', {
      oddDamageMultiplier: 1.0,
      oddShieldDamageMultiplier: 2.5,
      oddArmorShredBonus: 0,
    });
    const sOver = createArenaState(9611, 'ashlance', [overCard]);
    sOver.cardMods.baseArmorShred = 0;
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
    expect(sOver.cardMods.oddShieldDamageMult).toBeCloseTo(1.6, 6);
    const tOver = injectAsher(sOver, {
      x: TURRET_X,
      y: 440,
      hp: 500,
      maxHp: 500,
      shield: 500,
      maxShield: 500,
    });
    fireSingleVolleyAndStep(sOver, TURRET_X, 440, 2);
    expect(500 - tOver.shield).toBeCloseTo(160, 6);

    // 3. Stacking accumulates multiplicatively and clamps to 1.60
    const stackCard120 = makeAlternatingCard('test-alt-stack-120', {
      oddShieldDamageMultiplier: 1.2,
      maxStacks: 2,
    });
    const sStack = createArenaState(9612, 'ashlance', [stackCard120]);
    expect(applyUpgradeCard(sStack, stackCard120.id, [...UPGRADE_CARDS, stackCard120])).toBe(true);
    expect(sStack.cardMods.oddShieldDamageMult).toBeCloseTo(1.2, 6);
    expect(applyUpgradeCard(sStack, stackCard120.id, [...UPGRADE_CARDS, stackCard120])).toBe(true);
    expect(sStack.cardMods.oddShieldDamageMult).toBeCloseTo(1.44, 6);

    const stackCard135 = makeAlternatingCard('test-alt-stack-135', {
      oddShieldDamageMultiplier: 1.35,
      maxStacks: 2,
    });
    const sCapStack = createArenaState(9613, 'ashlance', [stackCard135]);
    expect(applyUpgradeCard(sCapStack, stackCard135.id, [...UPGRADE_CARDS, stackCard135])).toBe(
      true,
    );
    expect(applyUpgradeCard(sCapStack, stackCard135.id, [...UPGRADE_CARDS, stackCard135])).toBe(
      true,
    );
    expect(sCapStack.cardMods.oddShieldDamageMult).toBeCloseTo(1.6, 6);

    // 4. Runtime corruption of state.cardMods.oddShieldDamageMult fails closed to [1.0, 1.60]
    const corruptCases: ReadonlyArray<{ raw: number; expectedShieldDmg: number }> = [
      { raw: Number.NaN, expectedShieldDmg: 100 },
      { raw: Number.POSITIVE_INFINITY, expectedShieldDmg: 100 },
      { raw: Number.NEGATIVE_INFINITY, expectedShieldDmg: 100 },
      { raw: -5, expectedShieldDmg: 100 },
      { raw: 0.4, expectedShieldDmg: 100 },
      { raw: 99, expectedShieldDmg: 160 },
    ];
    for (let i = 0; i < corruptCases.length; i += 1) {
      const c = corruptCases[i]!;
      const sCorrupt = createArenaState(9620 + i, 'ashlance');
      sCorrupt.cardMods.baseArmorShred = 0;
      sCorrupt.cardMods.hasAlternatingPolarity = true;
      sCorrupt.cardMods.oddDamageMult = 1;
      sCorrupt.cardMods.oddArmorShredBonus = 0;
      sCorrupt.cardMods.oddKnockbackMult = 0;
      sCorrupt.cardMods.oddShieldDamageMult = c.raw;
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
      const tCorrupt = injectAsher(sCorrupt, {
        x: TURRET_X,
        y: 440,
        hp: 500,
        maxHp: 500,
        shield: 500,
        maxShield: 500,
      });
      fireSingleVolleyAndStep(sCorrupt, TURRET_X, 440, 2);
      expect(Number.isFinite(tCorrupt.shield)).toBe(true);
      expect(Number.isFinite(tCorrupt.hp)).toBe(true);
      expect(500 - tCorrupt.shield).toBeCloseTo(c.expectedShieldDmg, 6);
    }

    // 5. Runtime corruption of mid-flight proj.oddShieldDamageMult fails closed to [1.0, 1.60]
    for (const [idx, c] of corruptCases.entries()) {
      const sProj = createArenaState(9640 + idx, 'ashlance');
      sProj.cardMods.baseArmorShred = 0;
      sProj.turret.spec = {
        ...sProj.turret.spec,
        damage: 100,
        critChance: 0,
        spreadRad: 0,
        heatSpreadRad: 0,
        pierce: 0,
        projectileSpeed: 600,
        knockback: 0,
      };
      const tProj = injectAsher(sProj, {
        x: TURRET_X,
        y: 540,
        hp: 500,
        maxHp: 500,
        shield: 500,
        maxShield: 500,
      });
      stepSim(sProj, { aimX: TURRET_X, aimY: 540, holdFire: true });
      expect(sProj.projectiles.length).toBe(1);
      sProj.projectiles[0]!.oddShieldDamageMult = c.raw;
      for (let t = 0; t < 60; t += 1) {
        stepSim(sProj, { aimX: TURRET_X, aimY: 540, holdFire: false });
      }
      expect(Number.isFinite(tProj.shield)).toBe(true);
      expect(500 - tProj.shield).toBeCloseTo(c.expectedShieldDmg, 6);
    }
  });

  it('maintains conditional hashing (zero drift for undefined/1.0, distinct for >1.0) and mid-volley JSON round-trip determinism', () => {
    // 1. Default canonical #09 (undefined) vs synthetic #09 with oddShieldDamageMultiplier: 1.0 -> bit-identical hash!
    const cardDefault = makeAlternatingCard('chassis-alternating-barrels', { maxStacks: 1 });
    const cardOne = makeAlternatingCard('chassis-alternating-barrels', {
      oddShieldDamageMultiplier: 1.0,
      maxStacks: 1,
    });
    const sDef = createArenaState(9650, 'ashlance', [cardDefault]);
    const sOne = createArenaState(9650, 'ashlance', [cardOne]);
    expect(applyUpgradeCard(sDef, cardDefault.id, [cardDefault])).toBe(true);
    expect(applyUpgradeCard(sOne, cardOne.id, [cardOne])).toBe(true);
    expect(hashSimState(sOne)).toBe(hashSimState(sDef));

    // Also run 20 combat ticks with synthetic omitted default vs explicit 1.0 and confirm bit-identical hashes every tick
    // (decoupled from live UPGRADE_CARDS so @tide-sys can freely enable oddShieldDamageMultiplier in src/data/cards.ts)
    for (const s of [sDef, sOne]) {
      injectAsher(s, {
        kind: 'slag-aegis',
        x: TURRET_X,
        y: 340,
        hp: 800,
        maxHp: 800,
        shield: 1200,
        maxShield: 1200,
        shieldDamageReduction: 0.78,
      });
    }
    for (let tick = 0; tick < 20; tick += 1) {
      const inp: SimInput = { aimX: TURRET_X, aimY: 340, holdFire: tick % 5 === 0 };
      stepSim(sDef, inp);
      stepSim(sOne, inp);
      expect(hashSimState(sOne)).toBe(hashSimState(sDef));
    }

    // 2. Hash sensitivity on cardMods.oddShieldDamageMult and airborne odd proj.oddShieldDamageMult
    const card135 = makeAlternatingCard('test-hash-alt-135', { oddShieldDamageMultiplier: 1.35 });
    const card150 = makeAlternatingCard('test-hash-alt-150', { oddShieldDamageMultiplier: 1.5 });
    const sBase = createArenaState(9651, 'ashlance', [cardDefault]);
    const s135 = createArenaState(9651, 'ashlance', [card135]);
    const s150 = createArenaState(9651, 'ashlance', [card150]);
    expect(applyUpgradeCard(sBase, cardDefault.id, [cardDefault])).toBe(true);
    expect(applyUpgradeCard(s135, card135.id, [card135])).toBe(true);
    expect(applyUpgradeCard(s150, card150.id, [card150])).toBe(true);

    s135.appliedUpgrades = [...sBase.appliedUpgrades];
    s150.appliedUpgrades = [...sBase.appliedUpgrades];
    sBase.expansionMods = undefined;
    s135.expansionMods = undefined;
    s150.expansionMods = undefined;
    expect(hashSimState(s135)).not.toBe(hashSimState(sBase));
    expect(hashSimState(s135)).not.toBe(hashSimState(s150));

    // Fire 1 odd shot with slow speed so it stays mid-flight
    s135.turret.spec = { ...s135.turret.spec, projectileSpeed: 500, spreadRad: 0, heatSpreadRad: 0 };
    stepSim(s135, { aimX: TURRET_X, aimY: 220, holdFire: true });
    expect(s135.projectiles.length).toBe(1);
    expect(s135.projectiles[0]!.oddShieldDamageMult).toBeCloseTo(1.35, 6);

    const hashOddFlight = hashSimState(s135);
    const cloneProjMut = JSON.parse(JSON.stringify(s135)) as SimState;
    expect(hashSimState(cloneProjMut)).toBe(hashOddFlight);
    cloneProjMut.projectiles[0]!.oddShieldDamageMult = 1.5;
    expect(hashSimState(cloneProjMut)).not.toBe(hashOddFlight);
    delete cloneProjMut.projectiles[0]!.oddShieldDamageMult;
    expect(hashSimState(cloneProjMut)).not.toBe(hashOddFlight);

    // 3. Mid-volley JSON round-trip & twin-replay determinism across 180 ticks
    const twinA = createArenaState(9652, 'ashlance', [card135]);
    const twinB = createArenaState(9652, 'ashlance', [card135]);
    for (const s of [twinA, twinB]) {
      s.turret.spec = { ...s.turret.spec, projectileSpeed: 550 };
      expect(applyUpgradeCard(s, card135.id, [...UPGRADE_CARDS, card135])).toBe(true);
      injectAsher(s, {
        kind: 'slag-aegis',
        x: TURRET_X - 22,
        y: 260,
        hp: 1200,
        maxHp: 1200,
        shield: 1800,
        maxShield: 1800,
        armor: 20,
        shieldDamageReduction: 0.78,
      });
      injectAsher(s, {
        kind: 'slag-carapace',
        x: TURRET_X + 22,
        y: 240,
        hp: 1200,
        maxHp: 1200,
        shield: 1800,
        maxShield: 1800,
        armor: 20,
        shieldDamageReduction: 0.62,
      });
    }

    let snapped: SimState | null = null;
    let sawOddAirborneAtSnap = false;
    let snappedSteps = 0;

    for (let tick = 0; tick < 180; tick += 1) {
      const roadMid = (ROAD_LEFT + ROAD_RIGHT) / 2;
      const input: SimInput = {
        aimX: roadMid + Math.sin(tick * 0.09) * 28,
        aimY: 250,
        holdFire: tick % 30 < 4,
      };
      stepSim(twinA, input);
      stepSim(twinB, input);
      const hA = hashSimState(twinA);
      const hB = hashSimState(twinB);
      expect(hB).toBe(hA);

      if (tick === 1) {
        sawOddAirborneAtSnap = twinA.projectiles.some((p) => (p.oddShieldDamageMult ?? 1) > 1);
        snapped = JSON.parse(JSON.stringify(twinA)) as SimState;
        expect(hashSimState(snapped)).toBe(hA);
      } else if (snapped !== null) {
        stepSim(snapped, input);
        expect(hashSimState(snapped)).toBe(hA);
        snappedSteps += 1;
      }
    }
    expect(sawOddAirborneAtSnap).toBe(true);
    expect(snappedSteps).toBe(178);
  });

  it('composes cleanly with #07 cold_bore_burst, #08 ricochet (child + in-place), #48 shatter-breach, #31 casing-bypass, tidereel hover+return, and never leaks into burn DoT, #15 counter-salvo, or deployables', () => {
    const baseCard = makeAlternatingCard('test-comp-alt-base');
    const boostCard = makeAlternatingCard('test-comp-alt-135', {
      oddShieldDamageMultiplier: 1.35,
    });

    // 1. Simultaneous #07 cold_bore_burst (1.45x) + #09 alternating_salvo_polarity (1.35x)
    //    - Odd cold shot: min(MAX_JOINT_CARD_SHIELD_DAMAGE_MULT=1.70, 1.45 * 1.35) = 1.70x shield damage (Core Slice AG / R75-1 cap)
    //    - Even cold shot: 1.45x only (oddShieldDamageMult absent!)
    //    - Odd hot shot: 1.35x only (coldBoreShieldDamageMult absent!)
    {
      const sBase = createArenaState(9661, 'ashlance', [baseCard]);
      const sBoost = createArenaState(9661, 'ashlance', [boostCard]);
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
      expect(applyUpgradeCard(sBase, 'chassis-cold-bore-chamber', [...UPGRADE_CARDS, baseCard])).toBe(true);
      expect(applyUpgradeCard(sBoost, 'chassis-cold-bore-chamber', [...UPGRADE_CARDS, boostCard])).toBe(true);
      expect(applyUpgradeCard(sBase, baseCard.id, [...UPGRADE_CARDS, baseCard])).toBe(true);
      expect(applyUpgradeCard(sBoost, boostCard.id, [...UPGRADE_CARDS, boostCard])).toBe(true);

      const tBase = injectAsher(sBase, { x: TURRET_X, y: 440, hp: 5000, maxHp: 5000, shield: 5000, maxShield: 5000, shieldDamageReduction: 0.5 });
      const tBoost = injectAsher(sBoost, { x: TURRET_X, y: 440, hp: 5000, maxHp: 5000, shield: 5000, maxShield: 5000, shieldDamageReduction: 0.5 });

      // Shot 1: Odd + Cold -> capped at MAX_JOINT_CARD_SHIELD_DAMAGE_MULT (1.70x) instead of uncapped 1.45 * 1.35 = 1.9575x!
      fireSingleVolleyAndStep(sBase, TURRET_X, 440, 2);
      fireSingleVolleyAndStep(sBoost, TURRET_X, 440, 2);
      const oddColdBase = 5000 - tBase.shield;
      const oddColdBoost = 5000 - tBoost.shield;
      expect(oddColdBase).toBeGreaterThan(0);
      expect(oddColdBoost).toBeCloseTo(oddColdBase * (MAX_JOINT_CARD_SHIELD_DAMAGE_MULT / 1.45), 5);
      const expectedOddColdRaw = 100 * 1.49 * 0.88; // #07 1.49x * #09 0.88x, total shred 0.35 + 0.75 -> 1.0 -> 0 DR
      expect(oddColdBoost).toBeCloseTo(expectedOddColdRaw * MAX_JOINT_CARD_SHIELD_DAMAGE_MULT, 4);

      // Shot 2: Even + Cold -> exact 1.0x delta (only #07 1.45x applies)
      sBase.turret.heat = 0;
      sBoost.turret.heat = 0;
      const preEvenBase = tBase.shield;
      const preEvenBoost = tBoost.shield;
      fireSingleVolleyAndStep(sBase, TURRET_X, 440, 2);
      fireSingleVolleyAndStep(sBoost, TURRET_X, 440, 2);
      expect(preEvenBoost - tBoost.shield).toBeCloseTo(preEvenBase - tBase.shield, 6);

      // Shot 3: Odd + Hot (heat 65% > 48% hotThreshold) -> only #09 1.35x applies
      sBase.turret.heat = sBase.turret.spec.maxHeat * 0.65;
      sBoost.turret.heat = sBoost.turret.spec.maxHeat * 0.65;
      const preOddHotBase = tBase.shield;
      const preOddHotBoost = tBoost.shield;
      fireSingleVolleyAndStep(sBase, TURRET_X, 440, 2);
      fireSingleVolleyAndStep(sBoost, TURRET_X, 440, 2);
      expect(preOddHotBoost - tBoost.shield).toBeCloseTo((preOddHotBase - tBase.shield) * 1.35, 5);
    }

    // 2. #08 Ricochet child (pierce > 0) AND in-place ricochet (pierce = 0) propagate oddShieldDamageMult
    for (const pierce of [1, 0]) {
      const sBase = createArenaState(9662 + pierce, 'mawbore', [baseCard]);
      const sBoost = createArenaState(9662 + pierce, 'mawbore', [boostCard]);
      for (const s of [sBase, sBoost]) {
        s.cardMods.baseArmorShred = 0;
        s.turret.spec = {
          ...s.turret.spec,
          damage: 80,
          projectileCount: 1,
          critChance: 0,
          spreadRad: 0,
          heatSpreadRad: 0,
          pierce,
          projectileSpeed: 2400,
          knockback: 0,
        };
      }
      expect(applyUpgradeCard(sBase, baseCard.id, [...UPGRADE_CARDS, baseCard])).toBe(true);
      expect(applyUpgradeCard(sBoost, boostCard.id, [...UPGRADE_CARDS, boostCard])).toBe(true);
      expect(applyUpgradeCard(sBase, 'ballistics-ricochet-edge', [...UPGRADE_CARDS, baseCard])).toBe(true);
      expect(applyUpgradeCard(sBoost, 'ballistics-ricochet-edge', [...UPGRADE_CARDS, boostCard])).toBe(true);

      const firstBase = injectAsher(sBase, { x: TURRET_X, y: 420, hp: 800, maxHp: 800, shield: 800, maxShield: 800 });
      const secondBase = injectAsher(sBase, { x: TURRET_X + 55, y: 420, hp: 800, maxHp: 800, shield: 800, maxShield: 800 });
      const firstBoost = injectAsher(sBoost, { x: TURRET_X, y: 420, hp: 800, maxHp: 800, shield: 800, maxShield: 800 });
      const secondBoost = injectAsher(sBoost, { x: TURRET_X + 55, y: 420, hp: 800, maxHp: 800, shield: 800, maxShield: 800 });

      fireSingleVolleyAndStep(sBase, TURRET_X, 420, 20);
      fireSingleVolleyAndStep(sBoost, TURRET_X, 420, 20);
      expect(800 - firstBase.shield).toBeGreaterThan(0);
      expect(800 - secondBase.shield).toBeGreaterThan(0);
      expect(800 - firstBoost.shield).toBeCloseTo((800 - firstBase.shield) * 1.35, 5);
      expect(800 - secondBoost.shield).toBeCloseTo((800 - secondBase.shield) * 1.35, 5);
    }

    // 3. Composition with #48 ballistics-shatter-breach-charge and #31 ballistics-casing-bypass
    {
      const poolBase = [...ALL_UPGRADE_CARDS, ...BATCH4A1_EXPANSION_CARDS, baseCard];
      const poolBoost = [...ALL_UPGRADE_CARDS, ...BATCH4A1_EXPANSION_CARDS, boostCard];
      for (const expCardId of ['ballistics-shatter-breach-charge', 'ballistics-casing-bypass'] as const) {
        const sBase = createSimState(9670, {
          ...turretDefToCreateSimOptions(TURRET_BY_ID.ashlance!),
          tideProvider: makeEmptyTideProvider(),
          upgradeCards: poolBase,
        });
        const sBoost = createSimState(9670, {
          ...turretDefToCreateSimOptions(TURRET_BY_ID.ashlance!),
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
        expect(applyUpgradeCard(sBase, expCardId, poolBase)).toBe(true);
        expect(applyUpgradeCard(sBoost, expCardId, poolBoost)).toBe(true);

        const tBase = injectAsher(sBase, { x: TURRET_X, y: 440, hp: 600, maxHp: 600, shield: 800, maxShield: 800, shieldDamageReduction: 0.4 });
        const tBoost = injectAsher(sBoost, { x: TURRET_X, y: 440, hp: 600, maxHp: 600, shield: 800, maxShield: 800, shieldDamageReduction: 0.4 });

        fireSingleVolleyAndStep(sBase, TURRET_X, 440, 2);
        fireSingleVolleyAndStep(sBoost, TURRET_X, 440, 2);
        expect(800 - tBase.shield).toBeGreaterThan(0);
        expect(800 - tBoost.shield).toBeCloseTo((800 - tBase.shield) * 1.35, 5);
        // Bypass HP (for #31) or intact HP (for #48) stays identical!
        expect(tBoost.hp).toBeCloseTo(tBase.hp, 6);
      }
    }

    // 4. Tidereel hover + return legs preserve oddShieldDamageMult on odd blade (and omit on even blade)
    {
      const sBase = createArenaState(9675, 'tidereel', [baseCard]);
      const sBoost = createArenaState(9675, 'tidereel', [boostCard]);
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

      injectAsher(sBase, { x: ROAD_LEFT + 12, y: 120, hp: 5000, maxHp: 5000 });
      injectAsher(sBoost, { x: ROAD_LEFT + 12, y: 120, hp: 5000, maxHp: 5000 });

      stepSim(sBase, { aimX: TURRET_X, aimY: 340, holdFire: true });
      stepSim(sBoost, { aimX: TURRET_X, aimY: 340, holdFire: true });
      for (let guard = 0; guard < 120 && sBase.projectiles[0]?.bladePhase === 'outbound'; guard += 1) {
        stepSim(sBase, { aimX: TURRET_X, aimY: 340, holdFire: false });
        stepSim(sBoost, { aimX: TURRET_X, aimY: 340, holdFire: false });
      }
      expect(sBoost.projectiles[0]?.bladePhase).toBe('hover');
      expect(sBoost.projectiles[0]?.oddShieldDamageMult).toBeCloseTo(1.35, 6);

      const hoverBase = injectAsher(sBase, { x: TURRET_X + 20, y: 340, hp: 600, maxHp: 600, shield: 1000, maxShield: 1000, shieldDamageReduction: 0.4 });
      const hoverBoost = injectAsher(sBoost, { x: TURRET_X + 20, y: 340, hp: 600, maxHp: 600, shield: 1000, maxShield: 1000, shieldDamageReduction: 0.4 });

      for (let guard = 0; guard < 120 && sBase.projectiles[0]?.bladePhase === 'hover'; guard += 1) {
        stepSim(sBase, { aimX: TURRET_X, aimY: 340, holdFire: false });
        stepSim(sBoost, { aimX: TURRET_X, aimY: 340, holdFire: false });
      }
      expect(1000 - hoverBase.shield).toBeGreaterThan(0);
      expect(1000 - hoverBoost.shield).toBeCloseTo((1000 - hoverBase.shield) * 1.35, 5);
      expect(sBoost.projectiles[0]?.bladePhase).toBe('return');
      expect(sBoost.projectiles[0]?.oddShieldDamageMult).toBeCloseTo(1.35, 6);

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
      expect(1000 - retBoost.shield).toBeCloseTo((1000 - retBase.shield) * 1.35, 5);
    }

    // 5. Non-leak: cinderlob burn-zone DoT after an odd boosted blast AND #15 counter-salvo stay exact 1.0x!
    {
      const sBase = createArenaState(9676, 'cinderlob', [baseCard]);
      const sBoost = createArenaState(9676, 'cinderlob', [boostCard]);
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

      const detEventsBase: SimEvent[] = [];
      const detEventsBoost: SimEvent[] = [];
      detEventsBase.push(...stepSim(sBase, { aimX: TURRET_X, aimY: 400, holdFire: true }));
      detEventsBoost.push(...stepSim(sBoost, { aimX: TURRET_X, aimY: 400, holdFire: true }));
      for (let t = 0; t < 10; t += 1) {
        detEventsBase.push(...stepSim(sBase, { aimX: TURRET_X, aimY: 400, holdFire: false }));
        detEventsBoost.push(...stepSim(sBoost, { aimX: TURRET_X, aimY: 400, holdFire: false }));
      }
      expect(sBase.burnZones.length).toBe(1);
      expect(sBoost.burnZones.length).toBe(1);
      // Direct mortar blast hit event (the first hit event on detonation) scales exact 1.35x
      const blastHitBase = detEventsBase.find((e) => e.type === 'hit');
      const blastHitBoost = detEventsBoost.find((e) => e.type === 'hit');
      expect(blastHitBase?.type).toBe('hit');
      expect(blastHitBoost?.type).toBe('hit');
      if (blastHitBase?.type === 'hit' && blastHitBoost?.type === 'hit') {
        expect(blastHitBoost.shieldDamage).toBeCloseTo(blastHitBase.shieldDamage * 1.35, 5);
      }
      const postDetBase = tBase.shield;
      const postDetBoost = tBoost.shield;
      expect(1000 - postDetBoost).toBeGreaterThan(1000 - postDetBase);

      for (let t = 0; t < 20; t += 1) {
        stepSim(sBase, { aimX: TURRET_X, aimY: 400, holdFire: false });
        stepSim(sBoost, { aimX: TURRET_X, aimY: 400, holdFire: false });
      }
      expect(postDetBase - tBase.shield).toBeGreaterThan(0);
      expect(postDetBoost - tBoost.shield).toBeCloseTo(postDetBase - tBase.shield, 6);
    }

    // 6. #15 Counter-salvo after an odd boosted shot does NOT inherit oddShieldDamageMult
    {
      const sBase = createArenaState(9677, 'ashlance', [baseCard]);
      const sBoost = createArenaState(9677, 'ashlance', [boostCard]);
      for (const s of [sBase, sBoost]) {
        s.cardMods.baseArmorShred = 0;
        s.turret.spec = {
          ...s.turret.spec,
          damage: 80,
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
      expect(applyUpgradeCard(sBase, 'survival-reactive-counterbarrage', [...UPGRADE_CARDS, baseCard])).toBe(true);
      expect(applyUpgradeCard(sBoost, 'survival-reactive-counterbarrage', [...UPGRADE_CARDS, boostCard])).toBe(true);

      // Fire 1 odd boosted shot first to populate scratch, then trigger counter-salvo on a breach attacker
      const dummyBase = injectAsher(sBase, { x: TURRET_X, y: 440, hp: 900, maxHp: 900, shield: 900, maxShield: 900 });
      const dummyBoost = injectAsher(sBoost, { x: TURRET_X, y: 440, hp: 900, maxHp: 900, shield: 900, maxShield: 900 });
      fireSingleVolleyAndStep(sBase, TURRET_X, 440, 2);
      fireSingleVolleyAndStep(sBoost, TURRET_X, 440, 2);
      expect(900 - dummyBoost.shield).toBeCloseTo((900 - dummyBase.shield) * 1.35, 5);

      // Inject shielded boss melee attacker at defense line to trigger #15 counter-salvo directly
      const attackerBase = injectAsher(sBase, {
        x: TURRET_X + 40,
        y: sBase.world.defenseLineY,
        hp: 900,
        maxHp: 900,
        shield: 900,
        maxShield: 900,
        contactDamage: 5,
        isBoss: true,
        entranceComplete: true,
        meleeAttackIntervalTicks: 60,
        meleeAttackCooldownTicks: 0,
      });
      const attackerBoost = injectAsher(sBoost, {
        x: TURRET_X + 40,
        y: sBoost.world.defenseLineY,
        hp: 900,
        maxHp: 900,
        shield: 900,
        maxShield: 900,
        contactDamage: 5,
        isBoss: true,
        entranceComplete: true,
        meleeAttackIntervalTicks: 60,
        meleeAttackCooldownTicks: 0,
      });
      for (let t = 0; t < 15; t += 1) {
        stepSim(sBase, { aimX: TURRET_X, aimY: 440, holdFire: false });
        stepSim(sBoost, { aimX: TURRET_X, aimY: 440, holdFire: false });
      }
      expect(900 - attackerBase.shield).toBeGreaterThan(0);
      expect(900 - attackerBoost.shield).toBeCloseTo(900 - attackerBase.shield, 6);
    }

    // 7. Deployable projectile (isDeployableShot: true) NEVER applies oddShieldDamageMult even if mutated on projectile
    {
      const sDepBase = createArenaState(9678, 'ashlance', [baseCard]);
      const sDepMut = createArenaState(9678, 'ashlance', [boostCard]);
      const tDepBase = injectAsher(sDepBase, { x: TURRET_X, y: 540, hp: 600, maxHp: 600, shield: 600, maxShield: 600 });
      const tDepMut = injectAsher(sDepMut, { x: TURRET_X, y: 540, hp: 600, maxHp: 600, shield: 600, maxShield: 600 });
      const makeDeployProj = (withOddMult: boolean) => ({
        id: 90001,
        weaponId: 'deployable-autocannon',
        x: TURRET_X,
        y: 620,
        prevX: TURRET_X,
        prevY: 620,
        vx: 0,
        vy: -1200,
        radius: 6,
        damage: 50,
        baseDamage: 50,
        isCrit: false,
        pierceLeft: 0,
        piercedCount: 0,
        bouncesLeft: 0,
        bouncedCount: 0,
        isDeployableShot: true,
        ...(withOddMult ? { oddShieldDamageMult: 1.5 } : {}),
        hitIds: [],
        lifeTicks: 0,
      });
      sDepBase.projectiles.push(makeDeployProj(false));
      sDepMut.projectiles.push(makeDeployProj(true));
      for (let t = 0; t < 15; t += 1) {
        stepSim(sDepBase, { aimX: TURRET_X, aimY: 540, holdFire: false });
        stepSim(sDepMut, { aimX: TURRET_X, aimY: 540, holdFire: false });
      }
      expect(600 - tDepBase.shield).toBeCloseTo(50, 6);
      expect(600 - tDepMut.shield).toBeCloseTo(50, 6);
    }

    // 8. #10 Corpse shrapnel triggered by an odd boosted kill does NOT inherit oddShieldDamageMult
    {
      const sBase = createArenaState(9679, 'ashlance', [baseCard]);
      const sBoost = createArenaState(9679, 'ashlance', [boostCard]);
      for (const s of [sBase, sBoost]) {
        s.cardMods.baseArmorShred = 0;
        s.turret.spec = {
          ...s.turret.spec,
          damage: 200,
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
      expect(applyUpgradeCard(sBase, 'ballistics-shrapnel-deathburst', [...UPGRADE_CARDS, baseCard])).toBe(true);
      expect(applyUpgradeCard(sBoost, 'ballistics-shrapnel-deathburst', [...UPGRADE_CARDS, boostCard])).toBe(true);

      // Fragile front target killed by odd volley, shielded bystander within shrapnel radius
      injectAsher(sBase, { x: TURRET_X, y: 440, hp: 10, maxHp: 400, shield: 0, maxShield: 0 });
      injectAsher(sBoost, { x: TURRET_X, y: 440, hp: 10, maxHp: 400, shield: 0, maxShield: 0 });
      const bystanderBase = injectAsher(sBase, { x: TURRET_X + 35, y: 440, hp: 800, maxHp: 800, shield: 800, maxShield: 800 });
      const bystanderBoost = injectAsher(sBoost, { x: TURRET_X + 35, y: 440, hp: 800, maxHp: 800, shield: 800, maxShield: 800 });

      fireSingleVolleyAndStep(sBase, TURRET_X, 440, 2);
      fireSingleVolleyAndStep(sBoost, TURRET_X, 440, 2);
      expect(800 - bystanderBase.shield).toBeGreaterThan(0);
      expect(800 - bystanderBoost.shield).toBeCloseTo(800 - bystanderBase.shield, 6);
    }
  });
});
