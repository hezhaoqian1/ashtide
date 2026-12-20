import { describe, expect, it } from 'vitest';
import { CARD_BY_ID } from '../src/data/cards.ts';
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
  DEFENSE_LINE_Y,
  MAX_COLD_BORE_POST_HOLD_ARMOR_SHRED_BONUS,
  MAX_COLD_BORE_POST_HOLD_DAMAGE_MULT,
  MAX_JOINT_CARD_SHIELD_DAMAGE_MULT,
  MAX_TRIPLE_COLD_POST_HOLD_ODD_SHIELD_MULT,
  ROAD_TO_WORLD_SCALE,
  TURRET_X,
  TURRET_Y,
  applyUpgradeCard,
  createDefaultCardModifiers,
  createSimState,
  hashSimState,
  stepSim,
  turretDefToCreateSimOptions,
  type Asher,
  type SimEvent,
  type SimState,
  type TideConfig,
  type TideProvider,
  type TurretSpec,
} from '../src/sim/index.ts';

type VolatileAshfallBlastEvent = Extract<SimEvent, { type: 'volatile_ashfall_blast' }>;
type TurretHitEvent = Extract<SimEvent, { type: 'turret_hit' }>;
type EmergencyBulkheadEvent = Extract<SimEvent, { type: 'emergency_bulkhead' }>;

const FULL_POOL: readonly AnyUpgradeCardDef[] = [
  ...ALL_UPGRADE_CARDS,
  ...BATCH4A1_EXPANSION_CARDS,
  ...BATCH4B1_EXPANSION_CARDS,
  ...BATCH4B2_EXPANSION_CARDS,
];

function findCard(id: string): AnyUpgradeCardDef {
  const card = FULL_POOL.find((c) => c.id === id);
  if (card === undefined) {
    throw new Error(`Missing card ${id}`);
  }
  return card;
}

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

const COLD_07_EFF = getEffect(CARD_BY_ID['chassis-cold-bore-chamber']!, 'cold_bore_burst');
const ALT_09_EFF = getEffect(CARD_BY_ID['chassis-alternating-barrels']!, 'alternating_salvo_polarity');
const BLOOD_06_EFF = getEffect(CARD_BY_ID['tide-blood-surge']!, 'tide_rush_wager');
const GLASS_20_EFF = getEffect(CARD_BY_ID['tide-glass-bounty']!, 'mutual_fragility_pact');
const AEGIS_49_EFF = getEffect(findCard('survival-aegis-discharge'), 'aegis_shield_discharge');
const FURNACE_24_EFF = getEffect(
  findCard('chassis-furnace-overpressure'),
  'furnace_overpressure_chamber',
);
const GEARSHIFT_21_EFF = getEffect(findCard('chassis-gearshift-surge'), 'throttle_gearshift_surge');
const OVERKILL_35_EFF = getEffect(findCard('ballistics-overkill-concussion'), 'overkill_concussion_blast');
const TERMINAL_33_EFF = getEffect(findCard('ballistics-terminal-execution'), 'terminal_pierce_execution');
const VOLATILE_41_EFF = getEffect(findCard('tide-volatile-ashfall'), 'volatile_ashfall_tide');
const BAFFLE_52_EFF = getEffect(findCard('survival-trench-baffle'), 'trench_baffle_thorns');

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function roadDistToY(distRoadUnits: number): number {
  return TURRET_Y - distRoadUnits * ROAD_TO_WORLD_SCALE;
}

function makeEmptyTideProvider(): TideProvider {
  return (tide: number): TideConfig => ({
    tide,
    name: `Slice BC Arena ${tide}`,
    isBossTide: false,
    intermissionTicks: 0,
    groups: [],
  });
}

function makeColdBoreCard(
  id: string,
  overrides: {
    coldDamageMultiplier?: number;
    coldShieldDamageMultiplier?: number;
    coldArmorShredBonus?: number;
    coldPierceBonus?: number;
    hotDamageMultiplier?: number;
  } = {},
): UpgradeCardDef {
  const baseCard = CARD_BY_ID['chassis-cold-bore-chamber']!;
  return {
    ...baseCard,
    id,
    name: `Synthetic Cold Bore (${id})`,
    draftPolicy: {
      ...baseCard.draftPolicy,
      excludedTurrets: [],
    },
    ruleHook: {
      ...baseCard.ruleHook,
      effects: [
        {
          kind: 'cold_bore_burst',
          coldThreshold: COLD_07_EFF.coldThreshold,
          coldDamageMultiplier: overrides.coldDamageMultiplier ?? COLD_07_EFF.coldDamageMultiplier,
          coldShieldDamageMultiplier:
            overrides.coldShieldDamageMultiplier ?? COLD_07_EFF.coldShieldDamageMultiplier,
          coldArmorShredBonus: overrides.coldArmorShredBonus ?? COLD_07_EFF.coldArmorShredBonus,
          hotThreshold: COLD_07_EFF.hotThreshold,
          hotDamageMultiplier: overrides.hotDamageMultiplier ?? COLD_07_EFF.hotDamageMultiplier,
          passiveCoolMultiplier: COLD_07_EFF.passiveCoolMultiplier,
          ...(overrides.coldPierceBonus !== undefined
            ? { coldPierceBonus: overrides.coldPierceBonus }
            : {}),
        },
      ],
    },
  };
}

function makeFieldRepairCard(
  id: string,
  overrides: {
    postHoldEmpowerSec?: number;
    postHoldDamageMultiplier?: number;
    postHoldArmorShredBonus?: number;
    postHoldMaxVolleys?: number;
  } = {},
): UpgradeCardDef {
  const baseCard = CARD_BY_ID['survival-recoil-bulwark']!;
  const baseEff = getEffect(baseCard, 'hold_fire_field_repair');
  return {
    ...baseCard,
    id,
    name: `Synthetic Field Repair (${id})`,
    ruleHook: {
      ...baseCard.ruleHook,
      effects: [
        {
          kind: 'hold_fire_field_repair',
          holdDelaySec: baseEff.holdDelaySec,
          repairPerSec: baseEff.repairPerSec,
          tideRepairMultiplier: baseEff.tideRepairMultiplier,
          maxRepairPerTide: baseEff.maxRepairPerTide,
          ...(overrides.postHoldEmpowerSec !== undefined
            ? { postHoldEmpowerSec: overrides.postHoldEmpowerSec }
            : {}),
          ...(overrides.postHoldDamageMultiplier !== undefined
            ? { postHoldDamageMultiplier: overrides.postHoldDamageMultiplier }
            : {}),
          ...(overrides.postHoldArmorShredBonus !== undefined
            ? { postHoldArmorShredBonus: overrides.postHoldArmorShredBonus }
            : {}),
          ...(overrides.postHoldMaxVolleys !== undefined
            ? { postHoldMaxVolleys: overrides.postHoldMaxVolleys }
            : {}),
        },
      ],
    },
  };
}

function makeAlternatingCard(
  id: string,
  overrides: {
    oddDamageMultiplier?: number;
    oddShieldDamageMultiplier?: number;
    oddArmorShredBonus?: number;
  } = {},
): UpgradeCardDef {
  const baseCard = CARD_BY_ID['chassis-alternating-barrels']!;
  return {
    ...baseCard,
    id,
    name: `Synthetic Alternating (${id})`,
    draftPolicy: {
      ...baseCard.draftPolicy,
      excludedTurrets: [],
    },
    ruleHook: {
      ...baseCard.ruleHook,
      effects: [
        {
          kind: 'alternating_salvo_polarity',
          oddDamageMultiplier: overrides.oddDamageMultiplier ?? ALT_09_EFF.oddDamageMultiplier,
          oddArmorShredBonus: overrides.oddArmorShredBonus ?? ALT_09_EFF.oddArmorShredBonus,
          oddShieldDamageMultiplier:
            overrides.oddShieldDamageMultiplier ?? ALT_09_EFF.oddShieldDamageMultiplier,
          oddKnockbackMultiplier: ALT_09_EFF.oddKnockbackMultiplier,
          evenDamageMultiplier: ALT_09_EFF.evenDamageMultiplier,
          evenKnockbackMultiplier: ALT_09_EFF.evenKnockbackMultiplier,
          evenArmorShredMultiplier: ALT_09_EFF.evenArmorShredMultiplier,
        },
      ],
    },
  };
}

function makeAegisCard(
  id: string,
  overrides: {
    empoweredDamageMultiplier?: number;
    empoweredArmorShredBonus?: number;
  } = {},
): AnyUpgradeCardDef {
  const baseCard = findCard('survival-aegis-discharge');
  return {
    ...baseCard,
    id,
    name: `Synthetic Aegis (${id})`,
    ruleHook: {
      ...baseCard.ruleHook,
      effects: [
        {
          ...AEGIS_49_EFF,
          empoweredDamageMultiplier:
            overrides.empoweredDamageMultiplier ?? AEGIS_49_EFF.empoweredDamageMultiplier,
          empoweredArmorShredBonus:
            overrides.empoweredArmorShredBonus ?? AEGIS_49_EFF.empoweredArmorShredBonus,
        },
      ],
    },
  } as AnyUpgradeCardDef;
}

function createArenaState(
  seed: number,
  turretId: TurretId,
  extraCards: readonly AnyUpgradeCardDef[] = [],
  specOverrides: Partial<TurretSpec> = {},
  opts: {
    maxHp?: number;
    hp?: number;
    baseArmorShred?: number;
    tide?: number;
  } = {},
): SimState {
  const baseOpts = turretDefToCreateSimOptions(TURRET_BY_ID[turretId]!);
  const state = createSimState(seed, {
    ...baseOpts,
    turretSpec: {
      ...baseOpts.turretSpec,
      critChance: 0,
      spreadRad: 0,
      heatSpreadRad: 0,
      knockback: 0,
      ...specOverrides,
    },
    ...(opts.maxHp !== undefined ? { maxHp: opts.maxHp } : {}),
    ...(opts.baseArmorShred !== undefined ? { baseArmorShred: opts.baseArmorShred } : {}),
    tideProvider: makeEmptyTideProvider(),
    upgradeCards: [...FULL_POOL, ...extraCards],
  });
  state.phase = 'combat';
  state.tide = opts.tide ?? 5;
  state.turret.heat = 0;
  state.turret.fireCooldown = 0;
  state.turret.overheated = false;
  if (opts.hp !== undefined) {
    state.hp = opts.hp;
  }
  return state;
}

function injectAsher(state: SimState, overrides: Partial<Asher> = {}): Asher {
  const id = state.nextEntityId;
  state.nextEntityId += 1;
  const maxHp = overrides.maxHp ?? overrides.hp ?? 5_000;
  const asher: Asher = {
    id,
    kind: overrides.kind ?? DEFAULT_ASHER_SPEC.id,
    name: overrides.name ?? 'SliceBCTarget',
    archetype: overrides.archetype ?? 'crawler',
    x: overrides.x ?? TURRET_X,
    y: overrides.y ?? roadDistToY(240),
    vx: overrides.vx ?? 0,
    vy: overrides.vy ?? 0,
    radius: overrides.radius ?? DEFAULT_ASHER_SPEC.radius,
    hp: overrides.hp ?? maxHp,
    maxHp,
    speed: overrides.speed ?? 0,
    armor: overrides.armor ?? 0,
    hardness: overrides.hardness ?? 0,
    shield: overrides.shield ?? 0,
    maxShield: overrides.maxShield ?? overrides.shield ?? 0,
    shieldDamageReduction: overrides.shieldDamageReduction ?? 0,
    kbResist: overrides.kbResist ?? 1,
    contactDamage: overrides.contactDamage ?? 10,
    reward: overrides.reward ?? 10,
    isBoss: overrides.isBoss ?? false,
    formIndex: overrides.formIndex ?? 0,
    hitFlashMs: 0,
    ...(overrides.isVolatileAshfall !== undefined
      ? { isVolatileAshfall: overrides.isVolatileAshfall }
      : {}),
  };
  state.ashers.push(asher);
  return asher;
}

function fireSingleVolleyAndDrain(
  state: SimState,
  aimX = TURRET_X,
  aimY = roadDistToY(240),
  throttleTier?: 0 | 1 | 2 | 3,
): SimEvent[] {
  const events: SimEvent[] = [];
  events.push(
    ...stepSim(state, {
      aimX,
      aimY,
      holdFire: true,
      ...(throttleTier !== undefined ? { throttleTier } : {}),
    }),
  );
  for (let t = 0; t < 40 && state.projectiles.length > 0; t += 1) {
    events.push(
      ...stepSim(state, {
        aimX,
        aimY,
        holdFire: false,
        ...(throttleTier !== undefined ? { throttleTier } : {}),
      }),
    );
  }
  return events;
}

describe('Core Slice BC — Item 1: Center-pellet-only #07 coldPierceBonus on multi-pellet shots', () => {
  const coldPierceCard = makeColdBoreCard('bc-cold-pierce-1', { coldPierceBonus: 1 });
  const pool = [...FULL_POOL, coldPierceCard];

  it('BC-1a: mawbore multi-pellet volley grants +1 coldPierceBonus ONLY to center pellet while ALL pellets retain #07 cold damage, armor shred, and shield damage bonus', () => {
    const mawboreSpec = turretDefToCreateSimOptions(TURRET_BY_ID.mawbore).turretSpec;
    const basePierce = mawboreSpec.pierce;
    const baseCount = mawboreSpec.projectileCount;
    expect(baseCount).toBeGreaterThan(1);
    const sCold = createArenaState(88101, 'mawbore', [coldPierceCard], {
      heatPerShot: 0,
      coolRate: 0,
      damage: 100,
    });
    expect(applyUpgradeCard(sCold, coldPierceCard.id, pool)).toBe(true);

    stepSim(sCold, { aimX: TURRET_X, aimY: roadDistToY(240), holdFire: true });
    expect(sCold.projectiles.length).toBe(baseCount);

    const centerIdx = Math.floor((baseCount - 1) / 2);

    const expectedColdDmg = 100 * COLD_07_EFF.coldDamageMultiplier;
    for (let i = 0; i < sCold.projectiles.length; i += 1) {
      const p = sCold.projectiles[i]!;
      const expectedPierce = i === centerIdx ? basePierce + 1 : basePierce;
      expect(
        p.pierceLeft,
        `mawbore pellet[${i}] cold pierceLeft must be ${expectedPierce}`,
      ).toBe(expectedPierce);
      expect(p.damage, `mawbore pellet[${i}] keeps full #07 cold damage`).toBeCloseTo(
        expectedColdDmg,
        4,
      );
      expect(p.armorShredBonus, `mawbore pellet[${i}] keeps full #07 cold shred`).toBeCloseTo(
        COLD_07_EFF.coldArmorShredBonus,
        6,
      );
      expect(
        p.coldBoreShieldDamageMult,
        `mawbore pellet[${i}] keeps full #07 cold shield mult`,
      ).toBeCloseTo(COLD_07_EFF.coldShieldDamageMultiplier ?? 1, 6);
    }

    // Mid-heat and hot-zone mawbore shots give 0 coldPierceBonus on ALL pellets
    for (const heat of [
      (COLD_07_EFF.coldThreshold + COLD_07_EFF.hotThreshold) * 0.5,
      COLD_07_EFF.hotThreshold + 10,
    ]) {
      const sWarm = createArenaState(88102, 'mawbore', [coldPierceCard], {
        heatPerShot: 0,
        coolRate: 0,
      });
      expect(applyUpgradeCard(sWarm, coldPierceCard.id, pool)).toBe(true);
      sWarm.turret.heat = heat;
      stepSim(sWarm, { aimX: TURRET_X, aimY: roadDistToY(240), holdFire: true });
      expect(sWarm.projectiles.length).toBe(baseCount);
      for (let i = 0; i < sWarm.projectiles.length; i += 1) {
        expect(sWarm.projectiles[i]!.pierceLeft).toBe(basePierce);
      }
    }
  });

  it('BC-1b: exact center-index formula Math.floor((count - 1) / 2) across counts 1, 2, 3, 5 (including returning_blade multi-pellet & single-projectile parity)', () => {
    // 1. Single-projectile turrets (count === 1 -> idx 0) remain 100% identical
    for (const tid of ['ridgebreaker', 'ashrain', 'ashlance', 'tidereel'] as const) {
      const basePierce = turretDefToCreateSimOptions(TURRET_BY_ID[tid]!).turretSpec.pierce;
      const s = createArenaState(88110, tid, [coldPierceCard], { heatPerShot: 0, coolRate: 0 });
      expect(applyUpgradeCard(s, coldPierceCard.id, pool)).toBe(true);
      stepSim(s, { aimX: TURRET_X, aimY: roadDistToY(240), holdFire: true });
      expect(s.projectiles.length).toBe(1);
      expect(s.projectiles[0]!.pierceLeft, `${tid} single-projectile keeps +1`).toBe(basePierce + 1);
      if (tid === 'tidereel') {
        expect(s.projectiles[0]!.bladeMaxPierce).toBe(basePierce);
      }
    }

    // 2. count === 2 (even multi-pellet -> index 0 ONLY)
    const s2 = createArenaState(88111, 'ashrain', [coldPierceCard], {
      projectileCount: 2,
      pierce: 2,
      heatPerShot: 0,
      coolRate: 0,
    });
    expect(applyUpgradeCard(s2, coldPierceCard.id, pool)).toBe(true);
    stepSim(s2, { aimX: TURRET_X, aimY: roadDistToY(240), holdFire: true });
    expect(s2.projectiles.map((p) => p.pierceLeft)).toEqual([3, 2]);

    // 3. count === 3 (odd multi-pellet via #01 trifurcate on ridgebreaker & tidereel -> index 1 ONLY)
    const s3Linear = createArenaState(88112, 'ridgebreaker', [coldPierceCard], {
      pierce: 4,
      heatPerShot: 0,
      coolRate: 0,
    });
    expect(applyUpgradeCard(s3Linear, 'ballistics-trifurcate-prism', pool)).toBe(true);
    expect(applyUpgradeCard(s3Linear, coldPierceCard.id, pool)).toBe(true);
    const trifurcateBasePierce = s3Linear.turret.spec.pierce;
    stepSim(s3Linear, { aimX: TURRET_X, aimY: roadDistToY(240), holdFire: true });
    expect(s3Linear.projectiles.map((p) => p.pierceLeft)).toEqual([
      trifurcateBasePierce,
      trifurcateBasePierce + 1,
      trifurcateBasePierce,
    ]);

    const s3Blade = createArenaState(88113, 'tidereel', [coldPierceCard], {
      projectileCount: 3,
      pierce: 3,
      heatPerShot: 0,
      coolRate: 0,
    });
    expect(applyUpgradeCard(s3Blade, coldPierceCard.id, pool)).toBe(true);
    stepSim(s3Blade, { aimX: TURRET_X, aimY: roadDistToY(240), holdFire: true });
    expect(s3Blade.projectiles.map((p) => p.pierceLeft)).toEqual([3, 4, 3]);
    expect(s3Blade.projectiles.map((p) => p.bladeMaxPierce)).toEqual([3, 3, 3]);
  });

  it('BC-1c: #07 + #33 terminalMaxStartingPierceLeft interaction on multi-pellet shots clamps center pellet cleanly while non-center pellets stay capped at min(basePierce + termDelta, maxStart)', () => {
    const termMaxStart = TERMINAL_33_EFF.maxStartingPierceLeft!;
    const termDelta = TERMINAL_33_EFF.initialPierceDelta;
    expect(termMaxStart).toBeGreaterThanOrEqual(0);

    const specPierces = [
      1,
      Math.max(1, termMaxStart),
      Math.max(1, termMaxStart - termDelta),
      Math.max(1, termMaxStart - termDelta + 2),
    ];
    for (let idx = 0; idx < specPierces.length; idx += 1) {
      const specPierce = specPierces[idx]!;
      const expectedCenter = Math.min(Math.max(0, specPierce + termDelta + 1), termMaxStart);
      const expectedOuter = Math.min(Math.max(0, specPierce + termDelta), termMaxStart);
      const s = createArenaState(88120 + idx, 'ashlance', [coldPierceCard], {
        projectileCount: 5,
        pierce: specPierce,
        heatPerShot: 0,
        coolRate: 0,
      });
      expect(applyUpgradeCard(s, 'ballistics-terminal-execution', pool)).toBe(true);
      expect(applyUpgradeCard(s, coldPierceCard.id, pool)).toBe(true);
      stepSim(s, { aimX: TURRET_X, aimY: roadDistToY(240), holdFire: true });
      expect(s.projectiles.length).toBe(5);
      expect(
        s.projectiles.map((p) => p.pierceLeft),
        `5-pellet specPierce=${specPierce} with #07+#33`,
      ).toEqual([expectedOuter, expectedOuter, expectedCenter, expectedOuter, expectedOuter]);
    }
  });
});

describe('Core Slice BC — Item 2 (R88-1 [P1]): #07 + #49 (and triple #07 + #49 + #09) cold-bore joint caps', () => {
  const emp14 = makeFieldRepairCard('bc-emp-14', {
    postHoldEmpowerSec: 1.5,
    postHoldDamageMultiplier: 1.28,
    postHoldArmorShredBonus: 0.15,
  });
  const pool = [...FULL_POOL, emp14];

  const coldDmg = COLD_07_EFF.coldDamageMultiplier;
  const coldShield = COLD_07_EFF.coldShieldDamageMultiplier ?? 1;
  const coldShred = COLD_07_EFF.coldArmorShredBonus;
  const soloColdTotalShieldMult = coldDmg * coldShield;
  const aegisDmg = AEGIS_49_EFF.empoweredDamageMultiplier;
  const aegisUnempDmg = AEGIS_49_EFF.unempoweredDirectDamageMultiplier;
  const aegisShred = AEGIS_49_EFF.empoweredArmorShredBonus;
  const oddDmg = ALT_09_EFF.oddDamageMultiplier;
  const oddShield = ALT_09_EFF.oddShieldDamageMultiplier ?? 1;
  const evenDmg = ALT_09_EFF.evenDamageMultiplier;

  function setupShotState(
    seed: number,
    turretId: TurretId,
    cards: readonly string[],
    customPool: readonly AnyUpgradeCardDef[],
    opts: {
      heat?: number;
      throttleTier?: 0 | 1 | 2 | 3;
      barrierHp?: number;
      postHoldEmpower?: boolean;
      oddShot?: boolean;
      specOverrides?: Partial<TurretSpec>;
    } = {},
  ): SimState {
    const s = createArenaState(
      seed,
      turretId,
      [],
      {
        damage: 100,
        projectileCount: 1,
        projectileSpeed: 40_000,
        pierce: 0,
        heatPerShot: 0,
        coolRate: 0,
        ...opts.specOverrides,
      },
      { maxHp: 100, hp: 70, baseArmorShred: 0 },
    );
    for (const cid of cards) {
      expect(applyUpgradeCard(s, cid, customPool), `apply ${cid}`).toBe(true);
    }
    if (opts.heat !== undefined) {
      s.turret.heat = opts.heat;
    }
    if (opts.throttleTier !== undefined) {
      s.turret.throttleTier = opts.throttleTier;
    }
    if (opts.barrierHp !== undefined) {
      s.cardMods.ventBarrierHp = opts.barrierHp;
    }
    if (opts.postHoldEmpower === true) {
      s.cardMods.fieldRepairPostHoldEmpowerTicksLeft = 90;
      s.cardMods.fieldRepairPostHoldVolleysLeft = 6;
    }
    if (opts.oddShot === false) {
      s.turret.shotsFired = 1;
    }
    return s;
  }

  it('BC-2a: armored unshielded #07 + #49 caps at <= 1.65x dmg & <= +0.40 shred while solo #07, solo #49, non-empowered #49, and hot-zone #07+#49 stay 100% untouched', () => {
    const armor = 50;

    // 1. Solo #07 (untouched)
    const sSolo07 = setupShotState(88201, 'ashlance', ['chassis-cold-bore-chamber'], pool);
    const tSolo07 = injectAsher(sSolo07, { hp: 5_000, maxHp: 5_000, armor, hardness: 0.5 });
    fireSingleVolleyAndDrain(sSolo07);
    const expSolo07 =
      (100 * coldDmg * ARMOR_MITIGATION_SCALE) /
      (ARMOR_MITIGATION_SCALE + armor * (1 - coldShred));
    expect(5_000 - tSolo07.hp, 'solo #07 stays 100% untouched').toBeCloseTo(expSolo07, 3);

    // 2. Solo #49 Tier-2 shield-empowered (untouched)
    const sSolo49 = setupShotState(88202, 'ashlance', ['survival-aegis-discharge'], pool, {
      throttleTier: 2,
      barrierHp: 20,
    });
    const tSolo49 = injectAsher(sSolo49, { hp: 5_000, maxHp: 5_000, armor, hardness: 0.5 });
    fireSingleVolleyAndDrain(sSolo49, TURRET_X, roadDistToY(240), 2);
    const expSolo49 =
      (100 * aegisDmg * ARMOR_MITIGATION_SCALE) /
      (ARMOR_MITIGATION_SCALE + armor * (1 - aegisShred));
    expect(5_000 - tSolo49.hp, 'solo #49 empowered stays 100% untouched').toBeCloseTo(expSolo49, 3);

    // 3. Joint #07 + #49 in cold zone (Tier-2 shield-empowered) -> capped at 1.65x dmg & +0.40 shred!
    const sJoint = setupShotState(
      88203,
      'ashlance',
      ['chassis-cold-bore-chamber', 'survival-aegis-discharge'],
      pool,
      { throttleTier: 2, barrierHp: 20 },
    );
    const tJoint = injectAsher(sJoint, { hp: 5_000, maxHp: 5_000, armor, hardness: 0.5 });
    fireSingleVolleyAndDrain(sJoint, TURRET_X, roadDistToY(240), 2);
    const expJointDmgMult = Math.min(
      Math.max(MAX_COLD_BORE_POST_HOLD_DAMAGE_MULT, coldDmg, aegisDmg),
      coldDmg * aegisDmg,
    );
    const expJointShred = Math.min(
      Math.max(MAX_COLD_BORE_POST_HOLD_ARMOR_SHRED_BONUS, coldShred, aegisShred),
      coldShred + aegisShred,
    );
    const expJoint =
      (100 * expJointDmgMult * ARMOR_MITIGATION_SCALE) /
      (ARMOR_MITIGATION_SCALE + armor * (1 - expJointShred));
    expect(
      5_000 - tJoint.hp,
      'joint #07 + #49 MUST bind <= 1.65x dmg & <= +0.40 shred (NOT 1.9668x / +0.53)',
    ).toBeCloseTo(expJoint, 3);

    // 4. Non-empowered #49 shots (Tier 0 forge, Tier 1, Tier 2 w/ 0 barrier) + Cold #07 -> 100% untouched!
    for (const [tier, barrierHp] of [
      [0, 20],
      [1, 20],
      [2, 0],
    ] as const) {
      const sUnemp = setupShotState(
        88204 + tier,
        'ashlance',
        ['chassis-cold-bore-chamber', 'survival-aegis-discharge'],
        pool,
        { throttleTier: tier, barrierHp },
      );
      const tUnemp = injectAsher(sUnemp, { hp: 5_000, maxHp: 5_000, armor, hardness: 0.5 });
      fireSingleVolleyAndDrain(sUnemp, TURRET_X, roadDistToY(240), tier);
      const expUnemp =
        (100 * coldDmg * aegisUnempDmg * ARMOR_MITIGATION_SCALE) /
        (ARMOR_MITIGATION_SCALE + armor * (1 - coldShred));
      expect(
        5_000 - tUnemp.hp,
        `non-empowered #49 (tier=${tier}, barrier=${barrierHp}) + cold #07 stays untouched`,
      ).toBeCloseTo(expUnemp, 3);
    }

    // 5. Hot-zone #07 + #49 (empowered at heat > hotThreshold) -> 100% untouched!
    const sHot = setupShotState(
      88208,
      'ashlance',
      ['chassis-cold-bore-chamber', 'survival-aegis-discharge'],
      pool,
      { heat: COLD_07_EFF.hotThreshold + 10, throttleTier: 2, barrierHp: 20 },
    );
    const tHot = injectAsher(sHot, { hp: 5_000, maxHp: 5_000, armor, hardness: 0.5 });
    fireSingleVolleyAndDrain(sHot, TURRET_X, roadDistToY(240), 2);
    const expHot =
      (100 * COLD_07_EFF.hotDamageMultiplier * aegisDmg * ARMOR_MITIGATION_SCALE) /
      (ARMOR_MITIGATION_SCALE + armor * (1 - aegisShred));
    expect(5_000 - tHot.hp, 'hot-zone #07 + #49 stays 100% untouched').toBeCloseTo(expHot, 3);

    // 6. Quad #07 + #14 + #49 all active together -> STILL capped at 1.65x dmg & +0.40 shred!
    const sQuad = setupShotState(
      88209,
      'ashlance',
      ['chassis-cold-bore-chamber', emp14.id, 'survival-aegis-discharge'],
      pool,
      { throttleTier: 2, barrierHp: 20, postHoldEmpower: true },
    );
    const tQuad = injectAsher(sQuad, { hp: 5_000, maxHp: 5_000, armor, hardness: 0.5 });
    fireSingleVolleyAndDrain(sQuad, TURRET_X, roadDistToY(240), 2);
    expect(
      5_000 - tQuad.hp,
      '#07 + #14 + #49 firing together MUST still bind <= 1.65x dmg & <= +0.40 shred',
    ).toBeCloseTo(expJoint, 3);
  });

  it('BC-2b: shielded #07 + #49 caps at <= max(1.70, soloColdTotalShieldMult) AND triple #07 + #49 + #09 odd shot caps at <= max(2.25, soloColdTotalShieldMult)', () => {
    // 1. Pair #07 + #49 on shielded target (0 armor, 0 shieldDR)
    const sShSolo07 = setupShotState(88210, 'ashlance', ['chassis-cold-bore-chamber'], pool);
    const shSolo07 = injectAsher(sShSolo07, {
      hp: 5_000,
      maxHp: 5_000,
      shield: 5_000,
      maxShield: 5_000,
    });
    fireSingleVolleyAndDrain(sShSolo07);
    const soloShieldDmg = 5_000 - shSolo07.shield;
    expect(soloShieldDmg).toBeCloseTo(100 * soloColdTotalShieldMult, 3);

    const sShPair = setupShotState(
      88211,
      'ashlance',
      ['chassis-cold-bore-chamber', 'survival-aegis-discharge'],
      pool,
      { throttleTier: 2, barrierHp: 20 },
    );
    const shPair = injectAsher(sShPair, {
      hp: 5_000,
      maxHp: 5_000,
      shield: 5_000,
      maxShield: 5_000,
    });
    fireSingleVolleyAndDrain(sShPair, TURRET_X, roadDistToY(240), 2);
    const pairShieldDmg = 5_000 - shPair.shield;
    const expectedPairShieldCap = Math.max(
      MAX_JOINT_CARD_SHIELD_DAMAGE_MULT,
      soloColdTotalShieldMult,
    );
    expect(pairShieldDmg, '#07 + #49 must NOT nerf solo #07 shield damage').toBeGreaterThanOrEqual(
      soloShieldDmg - 1e-6,
    );
    expect(
      pairShieldDmg,
      '#07 + #49 shield damage must stay <= max(1.70, soloColdTotalShieldMult) (NOT 2.8519x)',
    ).toBeLessThanOrEqual(100 * expectedPairShieldCap + 1e-6);

    // 2. Isolated shield-only #07 (coldDmg=1.0, coldShield=1.45, shred=0) + #49 (1.32) -> caps at exact 1.70x!
    const coldShieldOnly = makeColdBoreCard('bc-cold-shield-only', {
      coldDamageMultiplier: 1.0,
      coldShieldDamageMultiplier: 1.45,
      coldArmorShredBonus: 0,
    });
    const isoPool = [...pool, coldShieldOnly];
    const sIso = setupShotState(
      88212,
      'ashlance',
      [coldShieldOnly.id, 'survival-aegis-discharge'],
      isoPool,
      { throttleTier: 2, barrierHp: 20 },
    );
    const shIso = injectAsher(sIso, { hp: 5_000, maxHp: 5_000, shield: 5_000, maxShield: 5_000 });
    fireSingleVolleyAndDrain(sIso, TURRET_X, roadDistToY(240), 2);
    expect(5_000 - shIso.shield).toBeCloseTo(100 * MAX_JOINT_CARD_SHIELD_DAMAGE_MULT, 3);

    // 3. Triple #07 + #49 + #09 ODD shot -> caps at <= Math.max(2.25, soloColdTotalShieldMult)!
    const sTripleOdd = setupShotState(
      88213,
      'ashlance',
      ['chassis-cold-bore-chamber', 'survival-aegis-discharge', 'chassis-alternating-barrels'],
      pool,
      { throttleTier: 2, barrierHp: 20, oddShot: true },
    );
    const shTripleOdd = injectAsher(sTripleOdd, {
      hp: 5_000,
      maxHp: 5_000,
      shield: 5_000,
      maxShield: 5_000,
    });
    fireSingleVolleyAndDrain(sTripleOdd, TURRET_X, roadDistToY(240), 2);
    expect((5_000 - shTripleOdd.shield) / 100).toBeLessThanOrEqual(
      Math.max(MAX_TRIPLE_COLD_POST_HOLD_ODD_SHIELD_MULT, soloColdTotalShieldMult) + 1e-6,
    );

    // Synthetic 1.49 / 1.45 #07 + synthetic #49 (1.32) + synthetic #09 (1.08 / 1.35) binds exact 2.25x triple shield cap!
    const cold149 = makeColdBoreCard('bc-cold-149', {
      coldDamageMultiplier: 1.49,
      coldShieldDamageMultiplier: 1.45,
    });
    const hiCold = makeColdBoreCard('bc-cold-hi', {
      coldDamageMultiplier: 1.6,
      coldShieldDamageMultiplier: 1.5,
    });
    const synthAegis = makeAegisCard('bc-aegis-132', {
      empoweredDamageMultiplier: 1.32,
      empoweredArmorShredBonus: 0.32,
    });
    const synthAlt = makeAlternatingCard('bc-alt-108', {
      oddDamageMultiplier: 1.08,
      oddShieldDamageMultiplier: 1.35,
    });
    const hiOdd = makeAlternatingCard('bc-odd-hi', {
      oddDamageMultiplier: 1.2,
      oddShieldDamageMultiplier: 1.35,
    });
    const synthPool = [...pool, cold149, hiCold, synthAegis, synthAlt, hiOdd];

    const sSynthTriple = setupShotState(
      88214,
      'ashlance',
      [cold149.id, synthAegis.id, synthAlt.id],
      synthPool,
      { throttleTier: 2, barrierHp: 20, oddShot: true },
    );
    const shSynthTriple = injectAsher(sSynthTriple, {
      hp: 5_000,
      maxHp: 5_000,
      shield: 5_000,
      maxShield: 5_000,
    });
    fireSingleVolleyAndDrain(sSynthTriple, TURRET_X, roadDistToY(240), 2);
    expect(5_000 - shSynthTriple.shield).toBeCloseTo(100 * 2.25, 3);

    // High soloColdTotalShieldMult (1.6 * 1.5 = 2.40 > 2.25) -> cap becomes 2.40 (never nerfs solo #07)
    const sHiTriple = setupShotState(
      88215,
      'ashlance',
      [hiCold.id, synthAegis.id, synthAlt.id],
      synthPool,
      { throttleTier: 2, barrierHp: 20, oddShot: true },
    );
    const shHiTriple = injectAsher(sHiTriple, {
      hp: 5_000,
      maxHp: 5_000,
      shield: 5_000,
      maxShield: 5_000,
    });
    fireSingleVolleyAndDrain(sHiTriple, TURRET_X, roadDistToY(240), 2);
    expect(5_000 - shHiTriple.shield).toBeCloseTo(100 * 2.4, 3);

    // High oddDamageMult (1.20) where targetCardShieldMult < oddShield (1.35) -> still caps at exact 2.25x
    const sHiOdd = setupShotState(
      88216,
      'ashlance',
      [cold149.id, synthAegis.id, hiOdd.id],
      synthPool,
      { throttleTier: 2, barrierHp: 20, oddShot: true },
    );
    const shHiOdd = injectAsher(sHiOdd, {
      hp: 5_000,
      maxHp: 5_000,
      shield: 5_000,
      maxShield: 5_000,
    });
    fireSingleVolleyAndDrain(sHiOdd, TURRET_X, roadDistToY(240), 2);
    expect(5_000 - shHiOdd.shield).toBeCloseTo(100 * 2.25, 3);

    // Quad #07 + #14 + #49 + #09 odd shot -> still exact 2.25x!
    const sQuadOdd = setupShotState(
      88217,
      'ashlance',
      [cold149.id, emp14.id, synthAegis.id, synthAlt.id],
      synthPool,
      { throttleTier: 2, barrierHp: 20, postHoldEmpower: true, oddShot: true },
    );
    const shQuadOdd = injectAsher(sQuadOdd, {
      hp: 5_000,
      maxHp: 5_000,
      shield: 5_000,
      maxShield: 5_000,
    });
    fireSingleVolleyAndDrain(sQuadOdd, TURRET_X, roadDistToY(240), 2);
    expect(5_000 - shQuadOdd.shield).toBeCloseTo(100 * 2.25, 3);

    // Triple #07 + #49 + #09 unshielded HP damage on odd shot stays untouched (min(1.65, coldDmg * aegisDmg) * oddDmg)
    const jointDmg0749 = Math.min(
      Math.max(MAX_COLD_BORE_POST_HOLD_DAMAGE_MULT, coldDmg, aegisDmg),
      coldDmg * aegisDmg,
    );
    const sTripleHp = setupShotState(
      88219,
      'ashlance',
      ['chassis-cold-bore-chamber', 'survival-aegis-discharge', 'chassis-alternating-barrels'],
      pool,
      { throttleTier: 2, barrierHp: 20, oddShot: true },
    );
    const tTripleHp = injectAsher(sTripleHp, { hp: 5_000, maxHp: 5_000, armor: 0 });
    fireSingleVolleyAndDrain(sTripleHp, TURRET_X, roadDistToY(240), 2);
    expect(5_000 - tTripleHp.hp).toBeCloseTo(100 * jointDmg0749 * oddDmg, 3);

    // Pair #07 + #09 odd shot (without #49/#14) stays 100% untouched
    const sPair0709 = setupShotState(
      88224,
      'ashlance',
      ['chassis-cold-bore-chamber', 'chassis-alternating-barrels'],
      pool,
      { oddShot: true },
    );
    const shPair0709 = injectAsher(sPair0709, {
      hp: 5_000,
      maxHp: 5_000,
      shield: 5_000,
      maxShield: 5_000,
    });
    fireSingleVolleyAndDrain(sPair0709);
    expect(5_000 - shPair0709.shield).toBeCloseTo(
      100 * coldDmg * oddDmg * Math.min(MAX_JOINT_CARD_SHIELD_DAMAGE_MULT, coldShield * oddShield),
      3,
    );

    // Triple #07 + #49 + #09 EVEN shot -> uses evenDmg * pairShieldMult (no oddShieldDamageMult)
    const expectedPair0749ShieldMult = Math.min(
      jointDmg0749 * coldShield,
      Math.max(MAX_JOINT_CARD_SHIELD_DAMAGE_MULT, soloColdTotalShieldMult),
    );
    const sTripleEven = setupShotState(
      88218,
      'ashlance',
      ['chassis-cold-bore-chamber', 'survival-aegis-discharge', 'chassis-alternating-barrels'],
      pool,
      { throttleTier: 2, barrierHp: 20, oddShot: false },
    );
    const shTripleEven = injectAsher(sTripleEven, {
      hp: 5_000,
      maxHp: 5_000,
      shield: 5_000,
      maxShield: 5_000,
    });
    fireSingleVolleyAndDrain(sTripleEven, TURRET_X, roadDistToY(240), 2);
    expect(5_000 - shTripleEven.shield).toBeCloseTo(100 * evenDmg * expectedPair0749ShieldMult, 3);
  });

  it('BC-2c: non-capped expansion shot multipliers (#24 furnace, #35 overkill) are NOT squashed by #07+#49 cap, #21 gearshift IS jointly capped per R90-1, mortar burnDps is unaffected by #49, and mid-flight JSON round-trip is deterministic', () => {
    const cappedColdAegis = Math.min(
      Math.max(MAX_COLD_BORE_POST_HOLD_DAMAGE_MULT, coldDmg, aegisDmg),
      coldDmg * aegisDmg,
    );

    // 1a. #07 + #49 (empowered) + #24 Furnace Overpressure (armed 5 stacks -> 1 + 5*perStack) stays intact!
    const s24 = setupShotState(
      88220,
      'ashlance',
      ['chassis-cold-bore-chamber', 'survival-aegis-discharge', 'chassis-furnace-overpressure'],
      pool,
      { throttleTier: 2, barrierHp: 20 },
    );
    s24.expansionMods!.furnaceOverpressureArmed = true;
    s24.expansionMods!.furnaceStacks = FURNACE_24_EFF.maxStacks;
    stepSim(s24, { aimX: TURRET_X, aimY: roadDistToY(240), holdFire: true, throttleTier: 2 });
    expect(s24.projectiles.length).toBe(1);
    const furnaceMult = 1 + FURNACE_24_EFF.maxStacks * FURNACE_24_EFF.directDamageBonusPerStack;
    expect(
      s24.projectiles[0]!.damage,
      '#24 armed furnace multiplier must stay intact alongside capped #07+#49',
    ).toBeCloseTo(100 * cappedColdAegis * furnaceMult, 3);

    // 1b. [R90-1] #07 + #49 (empowered) + #21 Gearshift Surge -> jointly capped at 1.65 (NOT 1.65 * 1.12)
    const s21 = setupShotState(
      88225,
      'ashlance',
      ['chassis-cold-bore-chamber', 'survival-aegis-discharge', 'chassis-gearshift-surge'],
      pool,
      { throttleTier: 2, barrierHp: 20 },
    );
    s21.expansionMods!.gearshiftSurgeActive = true;
    s21.expansionMods!.gearshiftSurgeOriginTier = 1;
    s21.expansionMods!.gearshiftSurgeWindowTicks = 48;
    s21.expansionMods!.gearshiftSurgeExpireTicks = 48;
    s21.expansionMods!.gearshiftSurgeShotsUsed = 0;
    s21.expansionMods!.gearshiftBonusCritChance = 0;
    const t21 = injectAsher(s21, { hp: 5_000, maxHp: 5_000, armor: 0 });
    fireSingleVolleyAndDrain(s21, TURRET_X, roadDistToY(240), 2);
    expect(GEARSHIFT_21_EFF.surgeDamageMultiplier).toBeGreaterThan(1);
    expect(
      5_000 - t21.hp,
      '[R90-1] #07 + #49 + #21 gearshift surge MUST be jointly capped at <= 1.65x',
    ).toBeCloseTo(100 * cappedColdAegis, 3);

    // 2. #07 + #49 (empowered) + #35 Overkill Concussion (0.90x direct tradeoff) -> 1.65 * 0.90
    const s35 = setupShotState(
      88221,
      'ashlance',
      ['chassis-cold-bore-chamber', 'survival-aegis-discharge', 'ballistics-overkill-concussion'],
      pool,
      { throttleTier: 2, barrierHp: 20 },
    );
    const t35 = injectAsher(s35, { hp: 5_000, maxHp: 5_000, armor: 0 });
    fireSingleVolleyAndDrain(s35, TURRET_X, roadDistToY(240), 2);
    expect(
      5_000 - t35.hp,
      '#35 overkill direct tradeoff must stay intact alongside capped #07+#49',
    ).toBeCloseTo(100 * cappedColdAegis * OVERKILL_35_EFF.directDamageMultiplier, 3);

    // 3. Synthetic mortar #07 + #49: burnDps MUST NOT receive #49 empower (stays 20 * coldDmg)
    const coldMortar = makeColdBoreCard('bc-cold-mortar');
    const mPool = [...pool, coldMortar];
    const sMortar = setupShotState(
      88222,
      'cinderlob',
      [coldMortar.id, 'survival-aegis-discharge'],
      mPool,
      {
        throttleTier: 2,
        barrierHp: 20,
        specOverrides: { damage: 100, burnDps: 20, burnDurationSec: 2, fuseSec: 0.5 },
      },
    );
    stepSim(sMortar, { aimX: TURRET_X, aimY: roadDistToY(240), holdFire: true, throttleTier: 2 });
    expect(sMortar.projectiles.length).toBe(1);
    expect(sMortar.projectiles[0]!.burnDps).toBeCloseTo(20 * coldDmg, 4);
    expect(sMortar.projectiles[0]!.damage).toBeCloseTo(100 * cappedColdAegis, 4);

    // 4. Mid-flight JSON round-trip determinism on #07 + #49 + #09 projectile
    const sLive = setupShotState(
      88223,
      'ashlance',
      ['chassis-cold-bore-chamber', 'survival-aegis-discharge', 'chassis-alternating-barrels'],
      pool,
      {
        throttleTier: 2,
        barrierHp: 20,
        oddShot: true,
        specOverrides: { projectileSpeed: 600 },
      },
    );
    const tgt = injectAsher(sLive, {
      y: roadDistToY(320),
      hp: 5_000,
      maxHp: 5_000,
      shield: 5_000,
      maxShield: 5_000,
    });
    stepSim(sLive, { aimX: TURRET_X, aimY: roadDistToY(320), holdFire: true, throttleTier: 2 });
    expect(sLive.projectiles.length).toBe(1);
    const sClone = JSON.parse(JSON.stringify(sLive)) as SimState;
    expect(hashSimState(sClone)).toBe(hashSimState(sLive));
    for (let t = 0; t < 40; t += 1) {
      stepSim(sLive, { aimX: TURRET_X, aimY: roadDistToY(320), holdFire: false, throttleTier: 2 });
      stepSim(sClone, { aimX: TURRET_X, aimY: roadDistToY(320), holdFire: false, throttleTier: 2 });
      expect(hashSimState(sClone)).toBe(hashSimState(sLive));
    }
    const expectedLiveTripleShieldMult = Math.min(
      cappedColdAegis * oddDmg * Math.min(MAX_JOINT_CARD_SHIELD_DAMAGE_MULT, coldShield * oddShield),
      Math.max(MAX_TRIPLE_COLD_POST_HOLD_ODD_SHIELD_MULT, soloColdTotalShieldMult),
    );
    expect(5_000 - tgt.shield).toBeCloseTo(100 * expectedLiveTripleShieldMult, 3);
  });
});

describe('Core Slice BC — Item 3 (R88-4 [P2]): #41 Volatile Ashfall applies #06 breachDamageMultiplier', () => {
  const baseNearDmg = VOLATILE_41_EFF.nearBlastTurretDamage;
  const bloodBreachMult = BLOOD_06_EFF.breachDamageTakenMultiplier;
  const glassIncomingMult = GLASS_20_EFF.incomingDamageMultiplier;
  const baffleMeleeMult = BAFFLE_52_EFF.meleeDamageTakenMultiplier;

  it('BC-3a: near-line #41 death blast scales by #06 breachDamageMultiplier (and #06 x #20), respects barrier/Aegis/Bulkhead, and keeps #06-absent runs bit-identical', () => {
    const nearY = DEFENSE_LINE_Y - VOLATILE_41_EFF.safeDistanceRoadUnits * ROAD_TO_WORLD_SCALE;

    // 1. Solo #41 (#06 absent -> breachDamageMultiplier === 1) -> exact baseNearDmg (26)
    const sSolo = createArenaState(
      88301,
      'ashrain',
      [],
      { damage: 50, pierce: 0, projectileSpeed: 12_000, heatPerShot: 0, coolRate: 0 },
      { maxHp: 100, hp: 100, tide: 3 },
    );
    expect(applyUpgradeCard(sSolo, 'tide-volatile-ashfall', FULL_POOL)).toBe(true);
    injectAsher(sSolo, { x: TURRET_X, y: nearY, hp: 20, maxHp: 125, isVolatileAshfall: true });
    injectAsher(sSolo, { x: TURRET_X + 120, y: 180, hp: 500, maxHp: 500 });
    const soloEvs = stepSim(sSolo, { aimX: TURRET_X, aimY: nearY, holdFire: true });
    const soloBlast = soloEvs.find(
      (e): e is VolatileAshfallBlastEvent => e.type === 'volatile_ashfall_blast' && e.hitTurret,
    );
    expect(soloBlast?.damage).toBe(baseNearDmg);
    expect(sSolo.hp).toBeCloseTo(100 - baseNearDmg, 4);

    // 2. #41 + #06 (tide-blood-surge 1.46x) -> round2(26 * 1.46) = 37.96!
    const expected06Dmg = round2(baseNearDmg * bloodBreachMult);
    const s06 = createArenaState(
      88302,
      'ashrain',
      [],
      { damage: 50, pierce: 0, projectileSpeed: 12_000, heatPerShot: 0, coolRate: 0 },
      { maxHp: 100, hp: 100, tide: 3 },
    );
    expect(applyUpgradeCard(s06, 'tide-volatile-ashfall', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(s06, 'tide-blood-surge', FULL_POOL)).toBe(true);
    injectAsher(s06, { x: TURRET_X, y: nearY, hp: 20, maxHp: 125, isVolatileAshfall: true });
    injectAsher(s06, { x: TURRET_X + 120, y: 180, hp: 500, maxHp: 500 });
    const evs06 = stepSim(s06, { aimX: TURRET_X, aimY: nearY, holdFire: true });
    const blast06 = evs06.find(
      (e): e is VolatileAshfallBlastEvent => e.type === 'volatile_ashfall_blast' && e.hitTurret,
    );
    expect(blast06?.damage, '#41 + #06 near-line blast event damage must scale by #06').toBeCloseTo(
      expected06Dmg,
      2,
    );
    expect(s06.hp, '#41 + #06 hull HP loss must match 37.96').toBeCloseTo(100 - expected06Dmg, 2);
    expect(
      s06.tideState.hullLossInTide,
      '#06 hullLossInTide must record amplified volatile damage',
    ).toBeCloseTo(expected06Dmg, 2);

    // 3. #41 + #06 + #20 (1.46 * 1.25 = 1.825x) -> round2(26 * 1.825) = 47.45!
    const expected0620Dmg = round2(baseNearDmg * bloodBreachMult * glassIncomingMult);
    const s0620 = createArenaState(
      88303,
      'ashrain',
      [],
      { damage: 50, pierce: 0, projectileSpeed: 12_000, heatPerShot: 0, coolRate: 0 },
      { maxHp: 100, hp: 100, tide: 3 },
    );
    expect(applyUpgradeCard(s0620, 'tide-volatile-ashfall', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(s0620, 'tide-blood-surge', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(s0620, 'tide-glass-bounty', FULL_POOL)).toBe(true);
    injectAsher(s0620, { x: TURRET_X, y: nearY, hp: 20, maxHp: 125, isVolatileAshfall: true });
    injectAsher(s0620, { x: TURRET_X + 120, y: 180, hp: 500, maxHp: 500 });
    const evs0620 = stepSim(s0620, { aimX: TURRET_X, aimY: nearY, holdFire: true });
    const blast0620 = evs0620.find(
      (e): e is VolatileAshfallBlastEvent => e.type === 'volatile_ashfall_blast' && e.hitTurret,
    );
    expect(blast0620?.damage).toBeCloseTo(expected0620Dmg, 2);
    expect(s0620.hp).toBeCloseTo(100 - expected0620Dmg, 2);

    // 4. Barrier, #13 Aegis, and #53 Bulkhead still work cleanly with #41 + #06
    const sBar = createArenaState(
      88304,
      'ashrain',
      [],
      { damage: 50, pierce: 0, projectileSpeed: 12_000, heatPerShot: 0, coolRate: 0 },
      { maxHp: 100, hp: 100, tide: 3 },
    );
    expect(applyUpgradeCard(sBar, 'tide-volatile-ashfall', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(sBar, 'tide-blood-surge', FULL_POOL)).toBe(true);
    sBar.cardMods.ventBarrierMax = 60;
    sBar.cardMods.ventBarrierHp = 15;
    injectAsher(sBar, { x: TURRET_X, y: nearY, hp: 20, maxHp: 125, isVolatileAshfall: true });
    injectAsher(sBar, { x: TURRET_X + 120, y: 180, hp: 500, maxHp: 500 });
    stepSim(sBar, { aimX: TURRET_X, aimY: nearY, holdFire: true });
    expect(sBar.cardMods.ventBarrierHp).toBe(0);
    expect(sBar.hp).toBeCloseTo(100 - (expected06Dmg - 15), 2);

    const sAegis = createArenaState(
      88305,
      'ashrain',
      [],
      { damage: 50, pierce: 0, projectileSpeed: 12_000, heatPerShot: 0, coolRate: 0 },
      { maxHp: 100, hp: 100, tide: 3 },
    );
    expect(applyUpgradeCard(sAegis, 'tide-volatile-ashfall', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(sAegis, 'tide-blood-surge', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(sAegis, 'survival-ablative-plates', FULL_POOL)).toBe(true);
    injectAsher(sAegis, { x: TURRET_X, y: nearY, hp: 20, maxHp: 125, isVolatileAshfall: true });
    injectAsher(sAegis, { x: TURRET_X + 120, y: 180, hp: 500, maxHp: 500 });
    const aegisEvs = stepSim(sAegis, { aimX: TURRET_X, aimY: nearY, holdFire: true });
    expect(sAegis.hp).toBe(sAegis.maxHp);
    expect(
      aegisEvs.some((e): e is TurretHitEvent => e.type === 'turret_hit' && e.blockedByAegis === true),
    ).toBe(true);

    const sBh = createArenaState(
      88306,
      'ashrain',
      [],
      { damage: 50, pierce: 0, projectileSpeed: 12_000, heatPerShot: 0, coolRate: 0 },
      { maxHp: 100, hp: 10, tide: 5 },
    );
    expect(applyUpgradeCard(sBh, 'tide-volatile-ashfall', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(sBh, 'tide-blood-surge', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(sBh, 'survival-emergency-bulkhead', FULL_POOL)).toBe(true);
    injectAsher(sBh, { x: TURRET_X, y: nearY, hp: 20, maxHp: 125, isVolatileAshfall: true });
    injectAsher(sBh, { x: TURRET_X + 120, y: 180, hp: 500, maxHp: 500 });
    const bhEvs = stepSim(sBh, { aimX: TURRET_X, aimY: nearY, holdFire: true });
    expect(sBh.hp).toBe(1);
    expect(bhEvs.some((e): e is EmergencyBulkheadEvent => e.type === 'emergency_bulkhead')).toBe(
      true,
    );
  });

  it('BC-3b: defense-line breach #41 blast scales by #06 breachDamageMultiplier (and #06 x #20, preserving #52 non-melee parity) and sanitizes corrupted values', () => {
    const contactBase = 10;
    const expectedVol06 = round2(baseNearDmg * bloodBreachMult);
    const expectedContact06 = round2(contactBase * bloodBreachMult);

    // 1. Breach #41 + #06
    const sBreach06 = createArenaState(88310, 'ashrain', [], {}, { maxHp: 100, hp: 100, tide: 3 });
    expect(applyUpgradeCard(sBreach06, 'tide-volatile-ashfall', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(sBreach06, 'tide-blood-surge', FULL_POOL)).toBe(true);
    injectAsher(sBreach06, {
      x: TURRET_X,
      y: DEFENSE_LINE_Y - 1,
      speed: 120,
      vy: 120,
      contactDamage: contactBase,
      hp: 125,
      maxHp: 125,
      isVolatileAshfall: true,
    });
    injectAsher(sBreach06, { x: TURRET_X + 120, y: 180, hp: 500, maxHp: 500 });
    const evs06 = stepSim(sBreach06, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const blast06 = evs06.find(
      (e): e is VolatileAshfallBlastEvent => e.type === 'volatile_ashfall_blast' && e.hitTurret,
    );
    expect(blast06?.damage, '#41 + #06 breach blast must scale by #06').toBeCloseTo(
      expectedVol06,
      2,
    );
    expect(sBreach06.hp).toBeCloseTo(100 - expectedContact06 - expectedVol06, 2);

    // 2. Breach #41 + #06 + #20
    const expectedVol0620 = round2(baseNearDmg * bloodBreachMult * glassIncomingMult);
    const expectedContact0620 = round2(contactBase * bloodBreachMult * glassIncomingMult);
    const sBreach0620 = createArenaState(
      88311,
      'ashrain',
      [],
      {},
      { maxHp: 100, hp: 100, tide: 3 },
    );
    expect(applyUpgradeCard(sBreach0620, 'tide-volatile-ashfall', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(sBreach0620, 'tide-blood-surge', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(sBreach0620, 'tide-glass-bounty', FULL_POOL)).toBe(true);
    injectAsher(sBreach0620, {
      x: TURRET_X,
      y: DEFENSE_LINE_Y - 1,
      speed: 120,
      vy: 120,
      contactDamage: contactBase,
      hp: 125,
      maxHp: 125,
      isVolatileAshfall: true,
    });
    injectAsher(sBreach0620, { x: TURRET_X + 120, y: 180, hp: 500, maxHp: 500 });
    const evs0620 = stepSim(sBreach0620, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const blast0620 = evs0620.find(
      (e): e is VolatileAshfallBlastEvent => e.type === 'volatile_ashfall_blast' && e.hitTurret,
    );
    expect(blast0620?.damage).toBeCloseTo(expectedVol0620, 2);
    expect(sBreach0620.hp).toBeCloseTo(100 - expectedContact0620 - expectedVol0620, 2);

    // 3. Breach #41 + #06 + #52 Trench Baffle -> melee contact reduced by 0.72x, volatile blast keeps full 37.96!
    const sBaffle = createArenaState(88312, 'ashrain', [], {}, { maxHp: 100, hp: 100, tide: 3 });
    expect(applyUpgradeCard(sBaffle, 'tide-volatile-ashfall', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(sBaffle, 'tide-blood-surge', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(sBaffle, 'survival-trench-baffle', FULL_POOL)).toBe(true);
    injectAsher(sBaffle, {
      x: TURRET_X,
      y: DEFENSE_LINE_Y - 1,
      speed: 120,
      vy: 120,
      contactDamage: contactBase,
      hp: 125,
      maxHp: 125,
      isVolatileAshfall: true,
    });
    injectAsher(sBaffle, { x: TURRET_X + 120, y: 180, hp: 500, maxHp: 500 });
    const evsBaffle = stepSim(sBaffle, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const blastBaffle = evsBaffle.find(
      (e): e is VolatileAshfallBlastEvent => e.type === 'volatile_ashfall_blast' && e.hitTurret,
    );
    expect(blastBaffle?.damage).toBeCloseTo(expectedVol06, 2);
    const expectedBaffleMelee = round2(expectedContact06 * baffleMeleeMult);
    expect(sBaffle.hp).toBeCloseTo(100 - expectedBaffleMelee - expectedVol06, 1);

    // 4. Sanitization: NaN / Infinity fall back to 1 (26 dmg), negative clamps to 0 (0 dmg) on both near-kill & breach
    const nearY = DEFENSE_LINE_Y - 60;
    for (const [corruptVal, expectedVolDmg] of [
      [Number.NaN, baseNearDmg],
      [Number.POSITIVE_INFINITY, baseNearDmg],
      [Number.NEGATIVE_INFINITY, baseNearDmg],
      [-5, 0],
    ] as const) {
      const sNearCor = createArenaState(
        88313,
        'ashrain',
        [],
        { damage: 50, pierce: 0, projectileSpeed: 12_000, heatPerShot: 0, coolRate: 0 },
        { maxHp: 100, hp: 100, tide: 3 },
      );
      expect(applyUpgradeCard(sNearCor, 'tide-volatile-ashfall', FULL_POOL)).toBe(true);
      sNearCor.cardMods.breachDamageMultiplier = corruptVal;
      injectAsher(sNearCor, { x: TURRET_X, y: nearY, hp: 20, maxHp: 125, isVolatileAshfall: true });
      injectAsher(sNearCor, { x: TURRET_X + 120, y: 180, hp: 500, maxHp: 500 });
      stepSim(sNearCor, { aimX: TURRET_X, aimY: nearY, holdFire: true });
      expect(sNearCor.hp).toBeCloseTo(100 - expectedVolDmg, 2);

      const sBrCor = createArenaState(88314, 'ashrain', [], {}, { maxHp: 100, hp: 100, tide: 3 });
      expect(applyUpgradeCard(sBrCor, 'tide-volatile-ashfall', FULL_POOL)).toBe(true);
      sBrCor.cardMods.breachDamageMultiplier = corruptVal;
      injectAsher(sBrCor, {
        x: TURRET_X,
        y: DEFENSE_LINE_Y - 1,
        speed: 120,
        vy: 120,
        contactDamage: 0,
        hp: 125,
        maxHp: 125,
        isVolatileAshfall: true,
      });
      injectAsher(sBrCor, { x: TURRET_X + 120, y: 180, hp: 500, maxHp: 500 });
      stepSim(sBrCor, { aimX: TURRET_X, aimY: 200, holdFire: false });
      expect(sBrCor.hp).toBeCloseTo(100 - expectedVolDmg, 2);
    }

    // 5. Strict 98 CardModifiers keys invariant
    expect(Object.keys(createDefaultCardModifiers()).length).toBe(98);
  });
});
