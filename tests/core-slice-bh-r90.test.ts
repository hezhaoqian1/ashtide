import { describe, expect, it } from 'vitest';
import { CARD_BY_ID } from '../src/data/cards.ts';
import {
  ALL_UPGRADE_CARDS,
  BATCH3A_CARD_BY_ID,
  BATCH4A1_CARD_BY_ID,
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
  REDLINE_MIN_RATIO,
  ROAD_TO_WORLD_SCALE,
  TICK_RATE,
  TURRET_X,
  TURRET_Y,
  applyUpgradeCard,
  createDefaultCardModifiers,
  createSimState,
  getThrottleTierSpec,
  hashSimState,
  stepSim,
  turretDefToCreateSimOptions,
  type Asher,
  type SimEvent,
  type SimInput,
  type SimState,
  type TideConfig,
  type TideProvider,
  type TurretSpec,
} from '../src/sim/index.ts';

type QuenchConeEvent = Extract<SimEvent, { type: 'quench_cone' }>;
type HitEvent = Extract<SimEvent, { type: 'hit' }>;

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

const KILL_VENT_02_EFF = getEffect(CARD_BY_ID['chassis-kill-vent']!, 'kill_heat_vent');
const COLD_07_EFF = getEffect(CARD_BY_ID['chassis-cold-bore-chamber']!, 'cold_bore_burst');
const ALT_09_EFF = getEffect(
  CARD_BY_ID['chassis-alternating-barrels']!,
  'alternating_salvo_polarity',
);
const FIELD_REPAIR_14_EFF = getEffect(
  CARD_BY_ID['survival-recoil-bulwark']!,
  'hold_fire_field_repair',
);
const COUNTER_15_EFF = getEffect(
  CARD_BY_ID['survival-reactive-counterbarrage']!,
  'hit_triggered_counter_salvo',
);
const GEARSHIFT_21_EFF = getEffect(
  findCard('chassis-gearshift-surge'),
  'throttle_gearshift_surge',
);
const REDLINE_GOV_22_EFF = getEffect(
  findCard('chassis-redline-governor'),
  'redline_governor_valve',
);
const QUENCH_23_EFF = getEffect(findCard('chassis-quench-discharge'), 'quench_discharge_cone');
const CRYO_26_EFF = getEffect(
  BATCH3A_CARD_BY_ID['chassis-cryo-inversion-core']!,
  'cryo_inversion_redline',
);
const AEGIS_49_EFF = getEffect(findCard('survival-aegis-discharge'), 'aegis_shield_discharge');
const SLAG_PLATE_51_EFF = getEffect(
  BATCH4A1_CARD_BY_ID['survival-slag-plate-converter']!,
  'slag_plate_converter',
);

const IDLE_INPUT: SimInput = { aimX: TURRET_X, aimY: 240, holdFire: false };

function roadDistToY(distRoadUnits: number): number {
  return TURRET_Y - distRoadUnits * ROAD_TO_WORLD_SCALE;
}

function makeEmptyTideProvider(): TideProvider {
  return (tide: number): TideConfig => ({
    tide,
    name: `Slice BH Arena ${tide}`,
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
        },
      ],
    },
  };
}

function makeGearshiftCard(
  id: string,
  overrides: { surgeDamageMultiplier?: number; bonusCritChance?: number } = {},
): AnyUpgradeCardDef {
  const baseCard = findCard('chassis-gearshift-surge');
  return {
    ...baseCard,
    id,
    name: `Synthetic Gearshift (${id})`,
    ruleHook: {
      ...baseCard.ruleHook,
      effects: [
        {
          ...GEARSHIFT_21_EFF,
          surgeDamageMultiplier:
            overrides.surgeDamageMultiplier ?? GEARSHIFT_21_EFF.surgeDamageMultiplier,
          bonusCritChance: overrides.bonusCritChance ?? GEARSHIFT_21_EFF.bonusCritChance,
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
  const adapted = turretDefToCreateSimOptions(TURRET_BY_ID[turretId]!);
  const pool = extraCards.length > 0 ? [...FULL_POOL, ...extraCards] : FULL_POOL;
  const state = createSimState(seed, {
    ...adapted,
    turretSpec: {
      ...adapted.turretSpec,
      spreadRad: 0,
      heatSpreadRad: 0,
      critChance: 0,
      knockback: 0,
      optimalRangeMax: 2_000,
      farRangeDamageMult: 1,
      ...specOverrides,
    },
    ...(opts.maxHp !== undefined ? { maxHp: opts.maxHp } : { maxHp: 1_000 }),
    ...(opts.baseArmorShred !== undefined ? { baseArmorShred: opts.baseArmorShred } : {}),
    enableUpgrades: false,
    upgradeCards: pool,
    tideProvider: makeEmptyTideProvider(),
  });
  state.phase = 'combat';
  state.tide = opts.tide ?? 5;
  state.tideState.intermissionTicksLeft = 0;
  state.tideState.pendingSpawns = [
    {
      spawnAtTick: 1_000_000,
      spec: DEFAULT_ASHER_SPEC,
      laneX: TURRET_X,
    },
  ];
  state.tideState.totalToSpawn = 999;
  state.tideState.spawnedCount = 0;
  state.ashers = [];
  state.projectiles = [];
  state.burnZones = [];
  state.deployables = [];
  state.cinderlets = [];
  state.filaments = [];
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
  const maxShield = overrides.maxShield ?? overrides.shield ?? 0;
  const speed = overrides.speed ?? 0;
  const asher: Asher = {
    id,
    kind: overrides.kind ?? DEFAULT_ASHER_SPEC.id,
    name: overrides.name ?? `SliceBHTarget #${id}`,
    archetype: overrides.archetype ?? 'crawler',
    x: overrides.x ?? TURRET_X,
    y: overrides.y ?? roadDistToY(240),
    vx: overrides.vx ?? 0,
    vy: overrides.vy ?? speed,
    radius: overrides.radius ?? DEFAULT_ASHER_SPEC.radius,
    hp: overrides.hp ?? maxHp,
    maxHp,
    shield: overrides.shield ?? maxShield,
    maxShield,
    shieldDamageReduction: overrides.shieldDamageReduction ?? 0,
    armor: overrides.armor ?? 0,
    hardness: overrides.hardness ?? 0,
    speed,
    contactDamage: overrides.contactDamage ?? 16,
    reward: overrides.reward ?? 10,
    isBoss: overrides.isBoss ?? false,
    formIndex: overrides.formIndex ?? 0,
    hitFlashMs: 0,
    kbResist: overrides.kbResist ?? 1,
    ...overrides,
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

function armGearshiftSurge(state: SimState, originTier: 0 | 1 | 2 | 3 | 4 = 0): void {
  const em = state.expansionMods!;
  em.gearshiftSurgeActive = true;
  em.gearshiftSurgeOriginTier = originTier;
  em.gearshiftSurgeWindowTicks = 48;
  em.gearshiftSurgeExpireTicks = 48;
  em.gearshiftSurgeShotsUsed = 0;
  em.gearshiftBonusCritChance = 0;
}

describe('Core Slice BH — R90-1 [P1]: Include #21 Gearshift Surge inside #07 Cold-Bore joint caps', () => {
  const coldDmg = COLD_07_EFF.coldDamageMultiplier;
  const coldShield = COLD_07_EFF.coldShieldDamageMultiplier ?? 1;
  const coldShred = COLD_07_EFF.coldArmorShredBonus;
  const soloColdTotalShieldMult = coldDmg * coldShield;
  const gearDmg = GEARSHIFT_21_EFF.surgeDamageMultiplier;
  const aegisDmg = AEGIS_49_EFF.empoweredDamageMultiplier;
  const aegisShred = AEGIS_49_EFF.empoweredArmorShredBonus;
  const oddDmg = ALT_09_EFF.oddDamageMultiplier;
  const oddShield = ALT_09_EFF.oddShieldDamageMultiplier ?? 1;
  const evenDmg = ALT_09_EFF.evenDamageMultiplier;

  function setupShot(
    seed: number,
    turretId: TurretId,
    cards: readonly string[],
    pool: readonly AnyUpgradeCardDef[] = FULL_POOL,
    opts: {
      heat?: number;
      throttleTier?: 0 | 1 | 2 | 3;
      armGearshift?: boolean;
      gearshiftOriginTier?: 0 | 1 | 2 | 3 | 4;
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
      expect(applyUpgradeCard(s, cid, pool), `apply ${cid}`).toBe(true);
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
      s.cardMods.fieldRepairPostHoldVolleysLeft = 4;
    }
    if (opts.oddShot === false) {
      s.turret.shotsFired = 1;
    }
    if (opts.armGearshift === true) {
      armGearshiftSurge(s, opts.gearshiftOriginTier ?? 0);
    }
    return s;
  }

  it('R90-1a: #07 + #21 caps direct damage at <= 1.65x AND shielded damage at <= max(1.70, soloColdTotalShieldMult) across linear turrets and returning_blade', () => {
    const expectedDirectMult = Math.min(
      Math.max(MAX_COLD_BORE_POST_HOLD_DAMAGE_MULT, coldDmg, gearDmg),
      coldDmg * gearDmg,
    );
    const expectedPairShieldCap = Math.max(
      MAX_JOINT_CARD_SHIELD_DAMAGE_MULT,
      soloColdTotalShieldMult,
    );

    // Linear turrets (ashlance, ridgebreaker, ashrain, mawbore)
    for (const tid of ['ashlance', 'ridgebreaker', 'ashrain', 'mawbore'] as const) {
      // Unshielded direct damage
      const sHp = setupShot(
        90101,
        tid,
        ['chassis-cold-bore-chamber', 'chassis-gearshift-surge'],
        FULL_POOL,
        { throttleTier: 2, armGearshift: true },
      );
      const tHp = injectAsher(sHp, { hp: 5_000, maxHp: 5_000, armor: 0 });
      fireSingleVolleyAndDrain(sHp, TURRET_X, roadDistToY(240), 2);
      expect(
        5_000 - tHp.hp,
        `${tid} #07+#21 direct damage must cap <= ${expectedDirectMult}x (NOT ${(coldDmg * gearDmg).toFixed(4)}x)`,
      ).toBeCloseTo(100 * expectedDirectMult, 3);

      // Shielded damage (0 armor, 0 shieldDR)
      const sSh = setupShot(
        90102,
        tid,
        ['chassis-cold-bore-chamber', 'chassis-gearshift-surge'],
        FULL_POOL,
        { throttleTier: 2, armGearshift: true },
      );
      const tSh = injectAsher(sSh, {
        hp: 5_000,
        maxHp: 5_000,
        shield: 5_000,
        maxShield: 5_000,
      });
      fireSingleVolleyAndDrain(sSh, TURRET_X, roadDistToY(240), 2);
      const shieldDealt = 5_000 - tSh.shield;
      expect(
        shieldDealt,
        `${tid} #07+#21 shield damage must not nerf solo #07`,
      ).toBeGreaterThanOrEqual(100 * soloColdTotalShieldMult - 1e-4);
      expect(
        shieldDealt,
        `${tid} #07+#21 shield damage must cap <= max(1.70, soloColdTotalShieldMult)`,
      ).toBeLessThanOrEqual(100 * expectedPairShieldCap + 1e-4);
    }

    // Returning blade (tidereel): outbound projectile carries capped damage & capped coldBoreShieldDamageMult
    const sBlade = setupShot(
      90103,
      'tidereel',
      ['chassis-cold-bore-chamber', 'chassis-gearshift-surge'],
      FULL_POOL,
      { throttleTier: 2, armGearshift: true },
    );
    stepSim(sBlade, { aimX: TURRET_X, aimY: roadDistToY(240), holdFire: true, throttleTier: 2 });
    expect(sBlade.projectiles.length).toBe(1);
    const blade = sBlade.projectiles[0]!;
    expect(blade.damage).toBeCloseTo(100 * expectedDirectMult, 3);
    expect(blade.damage * (blade.coldBoreShieldDamageMult ?? 1)).toBeLessThanOrEqual(
      100 * expectedPairShieldCap + 1e-4,
    );
  });

  it('R90-1b: triple #07 + #21 + #09 ODD shot caps total shield mult at <= max(2.25, soloColdTotalShieldMult) (closing 2.496x bypass) & quad combos stay capped', () => {
    const tripleCap = Math.max(
      MAX_TRIPLE_COLD_POST_HOLD_ODD_SHIELD_MULT,
      soloColdTotalShieldMult,
    );

    // 1. Live #07 + #21 + #09 odd shot on ashlance -> MUST be <= 2.25x (NOT 2.496x!)
    const sTriple = setupShot(
      90110,
      'ashlance',
      ['chassis-cold-bore-chamber', 'chassis-gearshift-surge', 'chassis-alternating-barrels'],
      FULL_POOL,
      { throttleTier: 2, armGearshift: true, oddShot: true },
    );
    const tTriple = injectAsher(sTriple, {
      hp: 5_000,
      maxHp: 5_000,
      shield: 5_000,
      maxShield: 5_000,
    });
    fireSingleVolleyAndDrain(sTriple, TURRET_X, roadDistToY(240), 2);
    const tripleShieldMult = (5_000 - tTriple.shield) / 100;
    expect(
      tripleShieldMult,
      'triple #07+#21+#09 odd shot MUST cap <= 2.25x (closing 2.496x bypass)',
    ).toBeLessThanOrEqual(tripleCap + 1e-6);
    expect(tripleShieldMult).toBeCloseTo(tripleCap, 3);

    // 2. Live #07 + #21 + #49 + #14 (all 4 active) armored shot -> direct <= 1.65x & shred <= +0.40!
    const armor = 60;
    const sQuad = setupShot(
      90111,
      'ashlance',
      [
        'chassis-cold-bore-chamber',
        'chassis-gearshift-surge',
        'survival-aegis-discharge',
        'survival-recoil-bulwark',
      ],
      FULL_POOL,
      { throttleTier: 2, armGearshift: true, barrierHp: 20, postHoldEmpower: true },
    );
    const tQuad = injectAsher(sQuad, { hp: 5_000, maxHp: 5_000, armor });
    fireSingleVolleyAndDrain(sQuad, TURRET_X, roadDistToY(240), 2);
    const expQuadDmg = Math.max(
      MAX_COLD_BORE_POST_HOLD_DAMAGE_MULT,
      coldDmg,
      gearDmg,
      aegisDmg,
      FIELD_REPAIR_14_EFF.postHoldDamageMultiplier ?? 1,
    );
    const expQuadShred = Math.max(
      MAX_COLD_BORE_POST_HOLD_ARMOR_SHRED_BONUS,
      coldShred,
      aegisShred,
      FIELD_REPAIR_14_EFF.postHoldArmorShredBonus ?? 0,
    );
    const expQuadFinal =
      (100 * expQuadDmg * ARMOR_MITIGATION_SCALE) /
      (ARMOR_MITIGATION_SCALE + armor * (1 - expQuadShred));
    expect(5_000 - tQuad.hp).toBeCloseTo(expQuadFinal, 3);

    // 3. Quad #07 + #21 + #49 + #09 odd shot on shielded target -> still <= 2.25x!
    const sQuadSh = setupShot(
      90112,
      'ashlance',
      [
        'chassis-cold-bore-chamber',
        'chassis-gearshift-surge',
        'survival-aegis-discharge',
        'chassis-alternating-barrels',
      ],
      FULL_POOL,
      { throttleTier: 2, armGearshift: true, barrierHp: 20, oddShot: true },
    );
    const tQuadSh = injectAsher(sQuadSh, {
      hp: 5_000,
      maxHp: 5_000,
      shield: 5_000,
      maxShield: 5_000,
    });
    fireSingleVolleyAndDrain(sQuadSh, TURRET_X, roadDistToY(240), 2);
    expect((5_000 - tQuadSh.shield) / 100).toBeLessThanOrEqual(tripleCap + 1e-6);

    // 4. Synthetic shield-only #07 (1.0 / 1.45) + synthetic #21 (1.25) -> caps at exact 1.70x!
    const coldShieldOnly = makeColdBoreCard('bh-cold-shield-only', {
      coldDamageMultiplier: 1.0,
      coldShieldDamageMultiplier: 1.45,
      coldArmorShredBonus: 0,
    });
    const strongGear = makeGearshiftCard('bh-gear-125', {
      surgeDamageMultiplier: 1.25,
      bonusCritChance: 0,
    });
    const synthPool = [...FULL_POOL, coldShieldOnly, strongGear];
    const sIso = setupShot(90113, 'ashlance', [coldShieldOnly.id, strongGear.id], synthPool, {
      throttleTier: 2,
      armGearshift: true,
    });
    const tIso = injectAsher(sIso, { hp: 5_000, maxHp: 5_000, shield: 5_000, maxShield: 5_000 });
    fireSingleVolleyAndDrain(sIso, TURRET_X, roadDistToY(240), 2);
    expect(5_000 - tIso.shield).toBeCloseTo(100 * MAX_JOINT_CARD_SHIELD_DAMAGE_MULT, 3);
  });

  it('R90-1c: solo #07, solo #21, hot-zone #07+#21, origin-stripped #21, and pair #07+#09 stay 100% untouched (plus #21 heat discount stays intact)', () => {
    // 1. Solo #07
    const sSolo07 = setupShot(90120, 'ashlance', ['chassis-cold-bore-chamber']);
    const tSolo07 = injectAsher(sSolo07, { hp: 5_000, maxHp: 5_000, shield: 5_000, maxShield: 5_000 });
    fireSingleVolleyAndDrain(sSolo07);
    expect(5_000 - tSolo07.shield).toBeCloseTo(100 * soloColdTotalShieldMult, 3);

    // 2. Solo #21
    const sSolo21 = setupShot(90121, 'ashlance', ['chassis-gearshift-surge'], FULL_POOL, {
      throttleTier: 2,
      armGearshift: true,
    });
    const tSolo21 = injectAsher(sSolo21, { hp: 5_000, maxHp: 5_000 });
    fireSingleVolleyAndDrain(sSolo21, TURRET_X, roadDistToY(240), 2);
    expect(5_000 - tSolo21.hp).toBeCloseTo(100 * gearDmg, 3);

    // 3. Hot-zone #07 + #21 -> hotDamageMultiplier * gearDmg untouched
    const sHot = setupShot(
      90122,
      'ashlance',
      ['chassis-cold-bore-chamber', 'chassis-gearshift-surge'],
      FULL_POOL,
      { heat: COLD_07_EFF.hotThreshold + 10, throttleTier: 2, armGearshift: true },
    );
    const tHot = injectAsher(sHot, { hp: 5_000, maxHp: 5_000 });
    fireSingleVolleyAndDrain(sHot, TURRET_X, roadDistToY(240), 2);
    expect(5_000 - tHot.hp).toBeCloseTo(100 * COLD_07_EFF.hotDamageMultiplier * gearDmg, 3);

    // 4. Origin-flick-stripped #21 (originTier === 4) + cold #07 + #09 odd shot -> pair #07+#09 stays untouched!
    const sStrip = setupShot(
      90123,
      'ashlance',
      ['chassis-cold-bore-chamber', 'chassis-gearshift-surge', 'chassis-alternating-barrels'],
      FULL_POOL,
      { throttleTier: 2, armGearshift: true, gearshiftOriginTier: 4, oddShot: true },
    );
    const tStrip = injectAsher(sStrip, {
      hp: 5_000,
      maxHp: 5_000,
      shield: 5_000,
      maxShield: 5_000,
    });
    fireSingleVolleyAndDrain(sStrip, TURRET_X, roadDistToY(240), 2);
    expect(5_000 - tStrip.shield).toBeCloseTo(
      100 * coldDmg * oddDmg * Math.min(MAX_JOINT_CARD_SHIELD_DAMAGE_MULT, coldShield * oddShield),
      3,
    );

    // 5. #07 + #21 + #09 EVEN shot uses evenDmg * cappedPairShieldMult
    const jointDmg0721 = Math.min(
      Math.max(MAX_COLD_BORE_POST_HOLD_DAMAGE_MULT, coldDmg, gearDmg),
      coldDmg * gearDmg,
    );
    const expectedPairShield = Math.min(
      jointDmg0721 * coldShield,
      Math.max(MAX_JOINT_CARD_SHIELD_DAMAGE_MULT, soloColdTotalShieldMult),
    );
    const sEven = setupShot(
      90124,
      'ashlance',
      ['chassis-cold-bore-chamber', 'chassis-gearshift-surge', 'chassis-alternating-barrels'],
      FULL_POOL,
      { throttleTier: 2, armGearshift: true, oddShot: false },
    );
    const tEven = injectAsher(sEven, {
      hp: 5_000,
      maxHp: 5_000,
      shield: 5_000,
      maxShield: 5_000,
    });
    fireSingleVolleyAndDrain(sEven, TURRET_X, roadDistToY(240), 2);
    expect(5_000 - tEven.shield).toBeCloseTo(100 * evenDmg * expectedPairShield, 3);

    // 6. [R93-2] #21 surge heat discount inside #07 cold-bore window obeys >= 0.85x heat floor (still < 1.0x)
    const sHeat = setupShot(
      90125,
      'ashlance',
      ['chassis-cold-bore-chamber', 'chassis-gearshift-surge'],
      FULL_POOL,
      { throttleTier: 2, armGearshift: true, specOverrides: { heatPerShot: 10, coolRate: 0 } },
    );
    const tHeat = injectAsher(sHeat, { hp: 5_000, maxHp: 5_000 });
    stepSim(sHeat, { aimX: TURRET_X, aimY: tHeat.y, holdFire: true, throttleTier: 2 });
    const tier2Heat = 10 * getThrottleTierSpec(2).heatPerShotMult;
    expect(sHeat.turret.heat).toBeCloseTo(
      tier2Heat * Math.max(GEARSHIFT_21_EFF.surgeHeatMultiplier, 0.85),
      4,
    );
    expect(sHeat.turret.heat).toBeLessThan(tier2Heat);

    // 7. Multi-pellet (mawbore, projectileCount=3) sub-pellet cap + consecutive non-surged shot non-leak
    const sMulti = setupShot(
      90126,
      'mawbore',
      ['chassis-cold-bore-chamber', 'chassis-gearshift-surge'],
      FULL_POOL,
      {
        throttleTier: 2,
        armGearshift: true,
        specOverrides: { damage: 100, projectileCount: 3, spreadRad: 0, heatPerShot: 0, coolRate: 0 },
      },
    );
    const tMulti = injectAsher(sMulti, {
      y: roadDistToY(220),
      hp: 50_000,
      maxHp: 50_000,
      radius: 40,
    });
    fireSingleVolleyAndDrain(sMulti, TURRET_X, tMulti.y, 2);
    const expectedMultiVolley =
      3 *
      100 *
      Math.max(
        MAX_COLD_BORE_POST_HOLD_DAMAGE_MULT,
        coldDmg,
        GEARSHIFT_21_EFF.surgeDamageMultiplier,
      );
    expect(50_000 - tMulti.hp).toBeCloseTo(expectedMultiVolley, 3);

    // Expire #21 surge window and fire a consecutive cold-bore shot: gearshiftSurgeDamageMult scratch must NOT leak
    const surgeTicks = Math.ceil(GEARSHIFT_21_EFF.windowSec * TICK_RATE) + 5;
    for (let k = 0; k < surgeTicks; k += 1) {
      stepSim(sMulti, IDLE_INPUT);
    }
    const hpBeforeNext = tMulti.hp;
    fireSingleVolleyAndDrain(sMulti, TURRET_X, tMulti.y, 2);
    expect(hpBeforeNext - tMulti.hp).toBeCloseTo(3 * 100 * coldDmg, 3);
  });
});

describe('Core Slice BH — R90-2 [P1]: Close 3 remaining isExpansionCoolingRefundBlocked bypasses (#02, deferred refunds, #23)', () => {
  const vent02 = KILL_VENT_02_EFF.heatRefund;
  const maxPerSec02 = KILL_VENT_02_EFF.maxHeatRefundPerSec!;
  const redlineMin = REDLINE_MIN_RATIO;
  const forcedRatio = REDLINE_GOV_22_EFF.forcedOverheatRatio;
  const inRedlineRatio = (redlineMin + forcedRatio) * 0.5;
  const belowRedlineRatio = Math.max(0.15, redlineMin - 0.25);
  const cryoMinRatio = CRYO_26_EFF.lowRedlineMinRatio;
  const cryoMaxRatio = CRYO_26_EFF.lowRedlineMaxRatio;
  const cryoMidRatio = (cryoMinRatio + cryoMaxRatio) * 0.5;

  it('R90-2a: #02 applyKillHeatVent is blocked under #22 Redline & #26 Cryo (inside + boundary-crossing) without wasting killHeatRefundBudget, while below-Redline / hot-zone / non-#22/#26 remain intact', () => {
    const runKill = (
      expansionCardId: 'chassis-redline-governor' | 'chassis-cryo-inversion-core' | null,
      startHeat: number,
      startBudget = maxPerSec02,
    ) => {
      const s = createArenaState(90201, 'ashlance', [], {
        damage: 300,
        pierce: 0,
        projectileSpeed: 20_000,
        coolRate: 0,
        heatPerShot: 0,
      });
      expect(applyUpgradeCard(s, 'chassis-kill-vent', FULL_POOL)).toBe(true);
      if (expansionCardId !== null) {
        expect(applyUpgradeCard(s, expansionCardId, FULL_POOL)).toBe(true);
      }
      s.turret.heat = startHeat;
      s.cardMods.killHeatRefundBudget = startBudget;
      const victim = injectAsher(s, { x: TURRET_X, y: 620, hp: 20, maxHp: 20 });
      stepSim(s, { aimX: victim.x, aimY: victim.y, holdFire: true, throttleTier: 1 });
      expect(victim.hp).toBeLessThanOrEqual(0);
      return s;
    };

    const maxHeat = turretDefToCreateSimOptions(TURRET_BY_ID.ashlance).turretSpec.maxHeat;
    const cryoFloor = maxHeat * cryoMaxRatio;

    // 1. #22 + #02 inside Redline (at exact min & mid): ZERO heat vented & ZERO budget consumed!
    for (const h of [maxHeat * redlineMin, maxHeat * inRedlineRatio]) {
      const s = runKill('chassis-redline-governor', h, maxPerSec02);
      expect(s.turret.heat, `#22+#02 must not vent at heat=${h}`).toBeCloseTo(h, 4);
      expect(
        s.cardMods.killHeatRefundBudget,
        `#22+#02 must NOT consume killHeatRefundBudget when blocked at heat=${h}`,
      ).toBeCloseTo(maxPerSec02, 4);
    }

    // 2. #22 + #02 below Redline: vents exact vent02 & deducts budget!
    const belowHeat = maxHeat * belowRedlineRatio;
    const s22Below = runKill('chassis-redline-governor', belowHeat, maxPerSec02);
    expect(belowHeat - s22Below.turret.heat).toBeCloseTo(vent02, 4);
    expect(s22Below.cardMods.killHeatRefundBudget).toBeCloseTo(maxPerSec02 - vent02, 4);

    // 3. #26 + #02 inside/below Cryo Redline: ZERO heat vented & ZERO budget consumed;
    //    above Cryo Redline within (35%, 40.8%]: [R93-4] smoothly clamps to > cryoFloor & deducts only actual vented!
    for (const h of [maxHeat * (cryoMinRatio * 0.5), maxHeat * cryoMidRatio, cryoFloor]) {
      const s = runKill('chassis-cryo-inversion-core', h, maxPerSec02);
      expect(s.turret.heat, `#26+#02 must not vent at heat=${h}`).toBeCloseTo(h, 4);
      expect(
        s.cardMods.killHeatRefundBudget,
        `#26+#02 must NOT consume killHeatRefundBudget when blocked at heat=${h}`,
      ).toBeCloseTo(maxPerSec02, 4);
    }
    for (const h of [cryoFloor + vent02 * 0.5, cryoFloor + vent02]) {
      const s = runKill('chassis-cryo-inversion-core', h, maxPerSec02);
      expect(s.turret.heat, `#26+#02 smooth clamp stays strictly above cryoFloor at heat=${h}`).toBeGreaterThan(
        cryoFloor,
      );
      expect(s.turret.heat).toBeLessThan(cryoFloor + 0.01);
      const actualVented = h - s.turret.heat;
      expect(s.cardMods.killHeatRefundBudget).toBeCloseTo(maxPerSec02 - actualVented, 3);
    }

    // 4. #26 + #02 safely in hot zone (post-vent > cryoFloor): vents exact vent02 & deducts budget!
    const hotHeat = cryoFloor + vent02 + 12;
    const s26Hot = runKill('chassis-cryo-inversion-core', hotHeat, maxPerSec02);
    expect(hotHeat - s26Hot.turret.heat).toBeCloseTo(vent02, 4);
    expect(s26Hot.cardMods.killHeatRefundBudget).toBeCloseTo(maxPerSec02 - vent02, 4);

    // 5. Baseline #02 without #22/#26 at Redline heat: vents exact vent02!
    const baseHeat = maxHeat * inRedlineRatio;
    const sBase = runKill(null, baseHeat, maxPerSec02);
    expect(baseHeat - sBase.turret.heat).toBeCloseTo(vent02, 4);
    expect(sBase.cardMods.killHeatRefundBudget).toBeCloseTo(maxPerSec02 - vent02, 4);

    // 6. #02 overheat lock shaving while overheated === true stays intact even alongside #22!
    const sOh = createArenaState(90202, 'ashlance', [], {
      damage: 300,
      pierce: 0,
      projectileSpeed: 20_000,
      coolRate: 0,
      overheatCoolRate: 20,
      heatPerShot: 0,
    });
    expect(applyUpgradeCard(sOh, 'chassis-kill-vent', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(sOh, 'chassis-redline-governor', FULL_POOL)).toBe(true);
    sOh.turret.overheated = true;
    sOh.turret.heat = maxHeat * 0.9;
    const ohHeatBefore = sOh.turret.heat;
    const ohTarget = injectAsher(sOh, { x: TURRET_X, y: 500, hp: 10, maxHp: 10 });
    sOh.burnZones.push({
      id: sOh.nextEntityId++,
      x: ohTarget.x,
      y: ohTarget.y,
      radius: 40,
      dps: 1_000,
      armorShred: 0,
      remainingTicks: 10,
      maxTicks: 10,
      createdAtTick: sOh.tick,
    });
    stepSim(sOh, IDLE_INPUT);
    expect(ohTarget.hp).toBeLessThanOrEqual(0);
    // Overheat passive cool (20/60) + #02 lock cut (overheatCoolRate * killOverheatCutSec) strictly lowers heat!
    expect(ohHeatBefore - sOh.turret.heat).toBeGreaterThan(20 / TICK_RATE + 1);
  });

  it('R90-2b: consumeDeferredHeatRefundsInAsherStep blocks same-tick deferred #02/#15 heat absorption when crossing into #22 Redline or under #26 Cryo without wasting budget/CD', () => {
    const maxHeat = turretDefToCreateSimOptions(TURRET_BY_ID.ashlance).turretSpec.maxHeat;
    const redlineHeat = maxHeat * redlineMin;

    // 1. #22 + #15: breacher 1 triggers #15 at heat = 0 (below Redline -> unspent = heatRefundOnHit),
    //    and in the SAME tick breacher 2 injects a massive heat flare pushing into Redline (>= 70%)!
    //    Deferred refund MUST be blocked so turret absorbs the full flare into Redline!
    const runDeferred15 = (withGov: boolean, flareAmt: number) => {
      const s = createArenaState(90210, 'ashlance', [], {
        damage: 100,
        pierce: 0,
        projectileSpeed: 20_000,
        coolRate: 0,
        heatPerShot: 0,
      });
      if (withGov) {
        expect(applyUpgradeCard(s, 'chassis-redline-governor', FULL_POOL)).toBe(true);
      }
      expect(applyUpgradeCard(s, 'survival-reactive-counterbarrage', FULL_POOL)).toBe(true);
      s.turret.heat = 0;

      // Breacher 1 hits defense line first -> fires #15 counter-shot at heat=0 -> stashes unspentHeatRefund
      injectAsher(s, {
        x: TURRET_X - 40,
        y: DEFENSE_LINE_Y - 0.5,
        hp: 200,
        maxHp: 200,
        speed: 60,
        vy: 60,
        contactDamage: 15,
      });
      // Breacher 2 hits defense line in the same tick with turretHeatOnHit = flareAmt
      injectAsher(s, {
        x: TURRET_X + 40,
        y: DEFENSE_LINE_Y - 0.5,
        hp: 200,
        maxHp: 200,
        speed: 60,
        vy: 60,
        contactDamage: 15,
        turretHeatOnHit: flareAmt,
      });
      // Soak target in range so #15 fires its counter-shot
      injectAsher(s, { x: TURRET_X, y: 460, hp: 20_000, maxHp: 20_000 });

      stepSim(s, IDLE_INPUT);
      return s;
    };

    // Control without #22: deferred #15 refund absorbs COUNTER_15_EFF.heatRefundOnHit from same-tick flare
    const hugeFlare = redlineHeat + 5;
    const sNoGovHuge = runDeferred15(false, hugeFlare);
    expect(sNoGovHuge.turret.heat).toBeCloseTo(hugeFlare - COUNTER_15_EFF.heatRefundOnHit, 4);

    // With #22 when same-tick flare pushes into Redline (>= 70%): deferred refund MUST BE BLOCKED!
    const sGovHuge = runDeferred15(true, hugeFlare);
    expect(
      sGovHuge.turret.heat,
      '#22 must block deferred #15 remainder when same-tick flare crosses into Redline',
    ).toBeCloseTo(hugeFlare, 4);

    // With #22 when same-tick flare stays strictly BELOW Redline (e.g. 20 < 70): deferred refund works normally!
    const smallFlare = 20;
    const sGovSmall = runDeferred15(true, smallFlare);
    expect(sGovSmall.turret.heat).toBeCloseTo(smallFlare - COUNTER_15_EFF.heatRefundOnHit, 4);

    // 2. #22 + #02 deferred kill-vent remainder: #15 counter-shot kills fragile mob at heat=0 during stepAshers
    //    -> stashes pendingKillVentRemainderScratch, then same-tick flare pushes into Redline (>= 70%) -> MUST block AND preserve killHeatRefundBudget!
    const runDeferred02 = (withGov: boolean, flareAmt: number) => {
      const s = createArenaState(90211, 'ashlance', [], {
        damage: 300,
        pierce: 0,
        projectileSpeed: 20_000,
        coolRate: 0,
        heatPerShot: 0,
      });
      expect(applyUpgradeCard(s, 'chassis-kill-vent', FULL_POOL)).toBe(true);
      expect(applyUpgradeCard(s, 'survival-reactive-counterbarrage', FULL_POOL)).toBe(true);
      if (withGov) {
        expect(applyUpgradeCard(s, 'chassis-redline-governor', FULL_POOL)).toBe(true);
      }
      s.turret.heat = 0;
      s.cardMods.killHeatRefundBudget = maxPerSec02;
      // Breacher 1 triggers #15 counter-shot which kills fragile target -> queues deferred #02 kill vent!
      injectAsher(s, {
        x: TURRET_X - 40,
        y: DEFENSE_LINE_Y - 0.5,
        hp: 200,
        maxHp: 200,
        speed: 60,
        vy: 60,
        contactDamage: 15,
      });
      // Fragile target closest to turret so #15 counter-shot kills it deterministically (NOT breacher 2)
      injectAsher(s, { x: TURRET_X, y: DEFENSE_LINE_Y - 12, hp: 10, maxHp: 10 });
      // Durable breacher 2 farther laterally delivers same-tick heat flare
      injectAsher(s, {
        x: TURRET_X + 120,
        y: DEFENSE_LINE_Y - 0.5,
        hp: 20_000,
        maxHp: 20_000,
        speed: 60,
        vy: 60,
        contactDamage: 15,
        turretHeatOnHit: flareAmt,
      });
      stepSim(s, IDLE_INPUT);
      return s;
    };

    const s02NoGov = runDeferred02(false, hugeFlare);
    expect(s02NoGov.turret.heat).toBeCloseTo(
      hugeFlare - COUNTER_15_EFF.heatRefundOnHit - vent02,
      4,
    );
    expect(s02NoGov.cardMods.killHeatRefundBudget).toBeCloseTo(maxPerSec02 - vent02, 4);

    const s02Gov = runDeferred02(true, hugeFlare);
    expect(
      s02Gov.turret.heat,
      '#22 must block deferred #02 + #15 remainders when same-tick flare enters Redline',
    ).toBeCloseTo(hugeFlare, 4);
    expect(
      s02Gov.cardMods.killHeatRefundBudget,
      '#22 must NOT consume killHeatRefundBudget when deferred #02 is blocked',
    ).toBeCloseTo(maxPerSec02, 4);

    // 2b. #22 + #15 pendingUntriggeredHeatRefundScratch: breacher 1 hits at heat=0 with NO target in range
    //     (stashes pendingUntriggeredHeatRefundScratch), then breacher 2 flares into Redline -> blocked AND counterSalvoCooldownTicks stays 0!
    const runUntriggered15 = (withGov: boolean, flareAmt: number) => {
      const s = createArenaState(90213, 'ashlance', [], {
        damage: 100,
        range: 10, // short range so no target qualifies for counter-shot -> queues pendingUntriggeredHeatRefundScratch!
        pierce: 0,
        projectileSpeed: 20_000,
        coolRate: 0,
        heatPerShot: 0,
      });
      expect(applyUpgradeCard(s, 'survival-reactive-counterbarrage', FULL_POOL)).toBe(true);
      if (withGov) {
        expect(applyUpgradeCard(s, 'chassis-redline-governor', FULL_POOL)).toBe(true);
      }
      s.turret.heat = 0;
      injectAsher(s, {
        x: TURRET_X - 40,
        y: DEFENSE_LINE_Y - 0.5,
        hp: 200,
        maxHp: 200,
        speed: 60,
        vy: 60,
        contactDamage: 15,
      });
      injectAsher(s, {
        x: TURRET_X + 40,
        y: DEFENSE_LINE_Y - 0.5,
        hp: 200,
        maxHp: 200,
        speed: 60,
        vy: 60,
        contactDamage: 15,
        turretHeatOnHit: flareAmt,
      });
      stepSim(s, IDLE_INPUT);
      return s;
    };

    const sUntrigNoGov = runUntriggered15(false, hugeFlare);
    expect(sUntrigNoGov.turret.heat).toBeCloseTo(hugeFlare - COUNTER_15_EFF.heatRefundOnHit, 4);
    expect(sUntrigNoGov.cardMods.counterSalvoCooldownTicks).toBeGreaterThan(0);

    const sUntrigGov = runUntriggered15(true, hugeFlare);
    expect(
      sUntrigGov.turret.heat,
      '#22 must block deferred untriggered #15 refund when same-tick flare enters Redline',
    ).toBeCloseTo(hugeFlare, 4);
    expect(
      sUntrigGov.cardMods.counterSalvoCooldownTicks,
      '#22 must NOT arm counterSalvoCooldownTicks when deferred untriggered refund is blocked',
    ).toBe(0);

    // 3. #26 + #02 + #15 at heat = 0 (inside Cryo Redline) + same-tick flare: ZERO absorption & ZERO budget spent!
    const s26Def = createArenaState(90212, 'ashlance', [], {
      damage: 300,
      pierce: 0,
      projectileSpeed: 20_000,
      coolRate: 0,
      heatPerShot: 0,
    });
    expect(applyUpgradeCard(s26Def, 'chassis-kill-vent', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(s26Def, 'survival-reactive-counterbarrage', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(s26Def, 'chassis-cryo-inversion-core', FULL_POOL)).toBe(true);
    s26Def.turret.heat = 0;
    s26Def.cardMods.killHeatRefundBudget = maxPerSec02;
    injectAsher(s26Def, {
      x: TURRET_X - 40,
      y: DEFENSE_LINE_Y - 0.5,
      hp: 200,
      maxHp: 200,
      speed: 60,
      vy: 60,
      contactDamage: 15,
    });
    injectAsher(s26Def, { x: TURRET_X, y: DEFENSE_LINE_Y - 12, hp: 10, maxHp: 10 });
    injectAsher(s26Def, {
      x: TURRET_X + 120,
      y: DEFENSE_LINE_Y - 0.5,
      hp: 20_000,
      maxHp: 20_000,
      speed: 60,
      vy: 60,
      contactDamage: 15,
      turretHeatOnHit: 25,
    });
    stepSim(s26Def, IDLE_INPUT);
    expect(s26Def.turret.heat).toBeCloseTo(25, 4);
    expect(s26Def.cardMods.killHeatRefundBudget).toBeCloseTo(maxPerSec02, 4);
  });

  it('R90-2c: #23 quench_discharge_cone blocks heat vent under #22 Redline & #26 Cryo (ventedHeat=0, baseDamage cone, CD/recovery/slow intact) while below-Redline & solo #23 keep full vent', () => {
    const runQuench = (
      mode: 'solo' | 'redline' | 'cryo-forced',
      startHeat: number,
      overrideMinHeatRatio?: number,
    ) => {
      const s = createArenaState(90220, 'ashlance', [], {
        maxHeat: 100,
        coolRate: 0,
        heatPerShot: 0,
        damage: 40,
      });
      expect(applyUpgradeCard(s, 'chassis-quench-discharge', FULL_POOL)).toBe(true);
      if (mode === 'redline') {
        expect(applyUpgradeCard(s, 'chassis-redline-governor', FULL_POOL)).toBe(true);
      } else if (mode === 'cryo-forced') {
        // #26 conflicts with #23 in draft, so simulate forced expansion flags to prove guard handles #26 too
        s.expansionMods!.hasCryoInversion = true;
        s.turret.redlineMinRatio = cryoMinRatio;
        s.turret.redlineMaxRatio = cryoMaxRatio;
      }
      if (overrideMinHeatRatio !== undefined) {
        s.expansionMods!.quenchMinHeatRatio = overrideMinHeatRatio;
      }
      s.turret.throttleTier = 2;
      s.turret.heat = startHeat;
      s.cardMods.ventBarrierArmed = true;

      const target = injectAsher(s, {
        x: TURRET_X,
        y: 700,
        hp: 500,
        maxHp: 500,
        armor: 0,
        speed: 100,
        vy: 100,
        kbResist: 0,
      });
      const events = stepSim(s, { aimX: TURRET_X, aimY: 600, holdFire: false, throttleTier: 0 });
      const cone = events.find((e): e is QuenchConeEvent => e.type === 'quench_cone');
      return { s, target, cone };
    };

    // 1. [R93-1] #22 + #23 inside Redline (75% & 85%): skip #23 completely (0 cone, 0 CD, 0 recovery, #16 ventBarrierArmed intact)!
    for (const h of [75, 85]) {
      const r = runQuench('redline', h);
      expect(r.cone, `#22+#23 must skip triggering inside Redline (heat=${h})`).toBeUndefined();
      expect(r.s.turret.heat, `#22+#23 must NOT reduce heat inside Redline (heat=${h})`).toBeCloseTo(
        h,
        4,
      );
      expect(r.target.hp).toBe(500);
      expect(r.s.expansionMods!.quenchCooldownTicks).toBe(0);
      expect(r.s.expansionMods!.quenchRecoveryTicks).toBe(0);
      expect(r.s.cardMods.ventBarrierArmed).toBe(true);
    }

    // 2. #22 + #23 below Redline (65% >= 60% minHeatRatio, < 70% redlineMinRatio): vents full rawVentedHeat!
    const rBelow = runQuench('redline', 65);
    const expectedVent65 = Math.min(
      QUENCH_23_EFF.maxVentHeat,
      Math.max(QUENCH_23_EFF.minVentHeat, (65 - 45) * 0.72),
    );
    expect(rBelow.cone).toBeDefined();
    expect(rBelow.cone!.ventedHeat).toBeCloseTo(expectedVent65, 4);
    expect(rBelow.s.turret.heat).toBeCloseTo(65 - expectedVent65, 4);
    expect(500 - rBelow.target.hp).toBeCloseTo(
      QUENCH_23_EFF.baseDamage + expectedVent65 * QUENCH_23_EFF.damagePerVentedHeat,
      3,
    );

    // 3. [R93-1 & R93-4] #26 (forced) + #23: inside Cryo skips completely, while 42% smoothly clamps above 35%!
    const rCryoInside = runQuench('cryo-forced', 30, 0.2);
    expect(rCryoInside.cone).toBeUndefined();
    expect(rCryoInside.s.turret.heat).toBeCloseTo(30, 4);
    expect(rCryoInside.s.expansionMods!.quenchCooldownTicks).toBe(0);
    expect(rCryoInside.s.cardMods.ventBarrierArmed).toBe(true);

    const rCryoCross = runQuench('cryo-forced', 42, 0.4);
    expect(rCryoCross.cone).toBeDefined();
    expect(rCryoCross.s.turret.heat).toBeGreaterThan(cryoMaxRatio * 100);
    expect(rCryoCross.s.turret.heat).toBeLessThan(cryoMaxRatio * 100 + 0.01);
    expect(rCryoCross.cone!.ventedHeat).toBeCloseTo(42 - rCryoCross.s.turret.heat, 3);

    // 4. #26 (forced) + #23 hot zone (heat=65 -> 65 - 14.4 = 50.6 > 35): allowed!
    const rCryoHot = runQuench('cryo-forced', 65);
    expect(rCryoHot.cone!.ventedHeat).toBeCloseTo(expectedVent65, 4);
    expect(rCryoHot.s.turret.heat).toBeCloseTo(65 - expectedVent65, 4);

    // 5. Solo #23 at 75%: full vent & full scaled damage untouched!
    const rSolo = runQuench('solo', 75);
    const expectedVent75 = Math.min(
      QUENCH_23_EFF.maxVentHeat,
      Math.max(QUENCH_23_EFF.minVentHeat, (75 - 45) * 0.72),
    );
    expect(rSolo.cone!.ventedHeat).toBeCloseTo(expectedVent75, 4);
    expect(rSolo.s.turret.heat).toBeCloseTo(75 - expectedVent75, 4);
    expect(500 - rSolo.target.hp).toBeCloseTo(
      QUENCH_23_EFF.baseDamage + expectedVent75 * QUENCH_23_EFF.damagePerVentedHeat,
      3,
    );
  });
});

describe('Core Slice BH — R90-3 [P1]: #14 + #51 barrier conversion must NOT trigger #14 post-hold empower', () => {
  const empDmgMult = FIELD_REPAIR_14_EFF.postHoldDamageMultiplier ?? 1;
  const empShred = FIELD_REPAIR_14_EFF.postHoldArmorShredBonus ?? 0;
  const empMaxVolleys = FIELD_REPAIR_14_EFF.postHoldMaxVolleys ?? 4;

  function holdFireTicks(state: SimState, ticks: number): void {
    for (let t = 0; t < ticks; t += 1) {
      stepSim(state, { aimX: TURRET_X, aimY: roadDistToY(240), holdFire: false });
    }
  }

  it('R90-3a: #14 + #51 at hp = maxHp - 0.5 (and maxHp - 30) forges barrier cleanly yet accumulates 0 post-hold empower and grants 0 empowered volleys across repeated cycles', () => {
    expect(empDmgMult).toBeGreaterThan(1);
    expect(SLAG_PLATE_51_EFF.conversionMultiplier).toBeGreaterThan(1);

    for (const missingHp of [0.5, 30]) {
      const s = createArenaState(
        90301,
        'ashrain',
        [],
        {
          damage: 100,
          projectileCount: 1,
          projectileSpeed: 40_000,
          pierce: 0,
          heatPerShot: 0,
          coolRate: 0,
        },
        { maxHp: 100, hp: 100 - missingHp, baseArmorShred: 0 },
      );
      expect(applyUpgradeCard(s, 'survival-recoil-bulwark', FULL_POOL)).toBe(true);
      expect(applyUpgradeCard(s, 'survival-slag-plate-converter', FULL_POOL)).toBe(true);
      s.tideState.hasFiredInTide = true;
      s.cardMods.ventBarrierHp = 0;

      const target = injectAsher(s, {
        x: TURRET_X,
        y: roadDistToY(240),
        hp: 20_000,
        maxHp: 20_000,
        armor: 50,
      });

      // Run 3 consecutive hold-fire (60 ticks = 1.0s > 0.50s delay) -> resume-fire cycles
      for (let cycle = 0; cycle < 3; cycle += 1) {
        const barBefore = s.cardMods.ventBarrierHp;
        holdFireTicks(s, 60);

        // #51 MUST still forge barrier cleanly from #14's field repair!
        expect(
          s.cardMods.ventBarrierHp,
          `cycle ${cycle} (missingHp=${missingHp}): #51 barrier forging must stay intact`,
        ).toBeGreaterThan(barBefore);
        expect(s.hp).toBeCloseTo(100 - missingHp, 4);

        // #14 post-hold empower progress MUST remain 0 / undefined!
        expect(s.cardMods.fieldRepairCurrentHoldRepairedHp).toBeUndefined();
        expect(s.cardMods.fieldRepairRepairedDuringCurrentHold).toBeUndefined();

        // Resuming fire MUST NOT grant post-hold empower or boosted damage!
        const hpBeforeShot = target.hp;
        fireSingleVolleyAndDrain(s);
        expect(s.cardMods.fieldRepairPostHoldEmpowerTicksLeft).toBeUndefined();
        expect(s.cardMods.fieldRepairPostHoldVolleysLeft).toBeUndefined();
        const expectedUnempDmg =
          (100 * ARMOR_MITIGATION_SCALE) / (ARMOR_MITIGATION_SCALE + 50);
        expect(hpBeforeShot - target.hp).toBeCloseTo(expectedUnempDmg, 3);
      }
    }
  });

  it('R90-3b: solo #14 (without #51) at hp = maxHp - 5 restores actual hull HP and arms/triggers full post-hold empower cleanly', () => {
    const s = createArenaState(
      90302,
      'ashrain',
      [],
      {
        damage: 100,
        projectileCount: 1,
        projectileSpeed: 40_000,
        pierce: 0,
        heatPerShot: 0,
        coolRate: 0,
      },
      { maxHp: 100, hp: 95, baseArmorShred: 0 },
    );
    expect(applyUpgradeCard(s, 'survival-recoil-bulwark', FULL_POOL)).toBe(true);
    s.tideState.hasFiredInTide = true;

    const target = injectAsher(s, {
      x: TURRET_X,
      y: roadDistToY(240),
      hp: 20_000,
      maxHp: 20_000,
      armor: 50,
    });

    holdFireTicks(s, 60);
    expect(s.hp).toBeGreaterThan(96.5);
    expect(s.cardMods.fieldRepairCurrentHoldRepairedHp!).toBeGreaterThanOrEqual(1.5);
    expect(s.cardMods.fieldRepairRepairedDuringCurrentHold).toBe(true);

    const hpBeforeShot = target.hp;
    const evs = fireSingleVolleyAndDrain(s);
    expect(evs.some((e): e is HitEvent => e.type === 'hit')).toBe(true);
    expect(s.cardMods.fieldRepairPostHoldEmpowerTicksLeft).toBeGreaterThan(0);
    expect(s.cardMods.fieldRepairPostHoldVolleysLeft).toBe(empMaxVolleys - 1);
    const expectedEmpDmg =
      (100 * empDmgMult * ARMOR_MITIGATION_SCALE) /
      (ARMOR_MITIGATION_SCALE + 50 * (1 - empShred));
    expect(hpBeforeShot - target.hp).toBeCloseTo(expectedEmpDmg, 3);
  });
});

describe('Core Slice BH — Contract invariants & JSON round-trip determinism', () => {
  it('preserves exact 98 CardModifiers keys and bit-identical JSON round-trip determinism across R90-1, R90-2, and R90-3', () => {
    expect(Object.keys(createDefaultCardModifiers()).length).toBe(98);

    const runScenario = (doRoundTrip: boolean): string => {
      const s = createArenaState(
        90901,
        'ashlance',
        [],
        {
          damage: 100,
          projectileCount: 1,
          projectileSpeed: 20_000,
          pierce: 1,
          heatPerShot: 0,
          coolRate: 0,
        },
        { maxHp: 100, hp: 90, baseArmorShred: 0 },
      );
      expect(applyUpgradeCard(s, 'chassis-cold-bore-chamber', FULL_POOL)).toBe(true);
      expect(applyUpgradeCard(s, 'chassis-gearshift-surge', FULL_POOL)).toBe(true);
      expect(applyUpgradeCard(s, 'chassis-alternating-barrels', FULL_POOL)).toBe(true);
      expect(applyUpgradeCard(s, 'survival-recoil-bulwark', FULL_POOL)).toBe(true);
      expect(applyUpgradeCard(s, 'survival-slag-plate-converter', FULL_POOL)).toBe(true);
      expect(applyUpgradeCard(s, 'chassis-kill-vent', FULL_POOL)).toBe(true);

      s.tideState.hasFiredInTide = true;
      injectAsher(s, {
        x: TURRET_X,
        y: roadDistToY(240),
        hp: 4_000,
        maxHp: 4_000,
        shield: 1_500,
        maxShield: 1_500,
      });

      let cur = s;
      for (let t = 0; t < 75; t += 1) {
        if (doRoundTrip && t === 35) {
          cur = JSON.parse(JSON.stringify(cur)) as SimState;
        }
        const fireNow = t === 65;
        stepSim(cur, {
          aimX: TURRET_X,
          aimY: roadDistToY(240),
          holdFire: fireNow,
          throttleTier: fireNow ? 2 : 0,
        });
      }
      return hashSimState(cur);
    };

    expect(runScenario(true)).toBe(runScenario(false));
  });
});
