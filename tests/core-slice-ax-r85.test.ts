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
import type { CardEffect, TurretId, UpgradeCardDef } from '../src/data/types.ts';
import {
  ARMOR_MITIGATION_SCALE,
  DEFAULT_ASHER_SPEC,
  MAX_COLD_BORE_POST_HOLD_DAMAGE_MULT,
  MAX_JOINT_CARD_SHIELD_DAMAGE_MULT,
  MUTUAL_FRAGILITY_HEAT_REFUND_CAP_PER_SEC,
  ROAD_TO_WORLD_SCALE,
  TICK_RATE,
  TURRET_X,
  TURRET_Y,
  applyFieldTuning,
  applyUpgradeCard,
  beginTide,
  createDefaultCardModifiers,
  createSimState,
  hashSimState,
  stepSim,
  turretDefToCreateSimOptions,
  type Asher,
  type HitEvent,
  type SimEvent,
  type SimInput,
  type SimState,
  type TideConfig,
  type TurretSpec,
} from '../src/sim/index.ts';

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

const COLD_BORE_LIVE_EFF = getEffect(
  CARD_BY_ID['chassis-cold-bore-chamber']!,
  'cold_bore_burst',
);
const ALT_POLARITY_LIVE_EFF = getEffect(
  CARD_BY_ID['chassis-alternating-barrels']!,
  'alternating_salvo_polarity',
);
const KILL_VENT_LIVE_EFF = getEffect(
  CARD_BY_ID['chassis-kill-vent']!,
  'kill_heat_vent',
);
const FIELD_REPAIR_LIVE_EFF = getEffect(
  CARD_BY_ID['survival-recoil-bulwark']!,
  'hold_fire_field_repair',
);
const GLASS_BOUNTY_LIVE_EFF = getEffect(
  CARD_BY_ID['tide-glass-bounty']!,
  'mutual_fragility_pact',
);
const CRYO_LIVE_EFF = getEffect(
  ALL_UPGRADE_CARDS.find((c) => c.id === 'chassis-cryo-inversion-core')!,
  'cryo_inversion_redline',
);
const TERMINAL_LIVE_EFF = getEffect(
  ALL_UPGRADE_CARDS.find((c) => c.id === 'ballistics-terminal-execution')!,
  'terminal_pierce_execution',
);
const LONG_RANGE_LIVE_EFF = getEffect(
  CARD_BY_ID['ballistics-sniper-horizon']!,
  'long_range_acceleration',
);

function makeEmptyTideProvider(): (tide: number) => TideConfig {
  return (tide: number) => ({
    tide,
    name: `Slice AX Arena ${tide}`,
    isBossTide: false,
    intermissionTicks: 0,
    groups: [],
  });
}

function roadDistToY(distRoad: number): number {
  return TURRET_Y - distRoad * ROAD_TO_WORLD_SCALE;
}

function makeColdBoreCard(
  id: string,
  overrides: {
    coldThreshold?: number;
    coldDamageMultiplier?: number;
    coldShieldDamageMultiplier?: number;
    coldArmorShredBonus?: number;
    coldPierceBonus?: number;
    hotThreshold?: number;
    hotDamageMultiplier?: number;
    passiveCoolMultiplier?: number;
  } = {},
): UpgradeCardDef {
  const effect = {
    kind: 'cold_bore_burst' as const,
    coldThreshold: overrides.coldThreshold ?? COLD_BORE_LIVE_EFF.coldThreshold,
    coldDamageMultiplier: overrides.coldDamageMultiplier ?? COLD_BORE_LIVE_EFF.coldDamageMultiplier,
    ...(overrides.coldShieldDamageMultiplier !== undefined
      ? { coldShieldDamageMultiplier: overrides.coldShieldDamageMultiplier }
      : COLD_BORE_LIVE_EFF.coldShieldDamageMultiplier !== undefined
        ? { coldShieldDamageMultiplier: COLD_BORE_LIVE_EFF.coldShieldDamageMultiplier }
        : {}),
    coldArmorShredBonus: overrides.coldArmorShredBonus ?? COLD_BORE_LIVE_EFF.coldArmorShredBonus,
    ...(overrides.coldPierceBonus !== undefined
      ? { coldPierceBonus: overrides.coldPierceBonus }
      : {}),
    hotThreshold: overrides.hotThreshold ?? COLD_BORE_LIVE_EFF.hotThreshold,
    hotDamageMultiplier: overrides.hotDamageMultiplier ?? COLD_BORE_LIVE_EFF.hotDamageMultiplier,
    passiveCoolMultiplier:
      overrides.passiveCoolMultiplier ?? COLD_BORE_LIVE_EFF.passiveCoolMultiplier,
  } as CardEffect;
  return {
    id,
    name: `Synthetic Cold Bore (${id})`,
    category: 'chassis',
    rarity: 'common',
    tags: ['cold_tap_burst'],
    ruleHook: {
      targetRule: 'heat_cycle',
      trigger: 'on_fire',
      ruleChangeSummary: 'Synthetic cold_bore_burst card for Core Slice AX.',
      playstyleShift: 'Cold-bore burst with optional pierce bonus.',
      tradeoffSummary: 'Hot-barrel penalty and slower passive cooling.',
      effects: [effect],
    },
    draftPolicy: { minTide: 1, maxStacks: 2, powerBudget: 6 },
  };
}

function makeLongRangeCard(
  id: string,
  overrides: { farPierceBonus?: number } = {},
): UpgradeCardDef {
  return {
    id,
    name: `Synthetic Long Range (${id})`,
    category: 'ballistics',
    rarity: 'common',
    tags: ['long_range_intercept'],
    ruleHook: {
      targetRule: 'damage_scaling_condition',
      trigger: 'on_hit',
      ruleChangeSummary: 'Synthetic long_range_acceleration card for Core Slice AX.',
      playstyleShift: 'Far hits gain optional bonus pierce.',
      tradeoffSummary: 'Close hits deal reduced damage.',
      effects: [
        {
          kind: 'long_range_acceleration',
          farThreshold: LONG_RANGE_LIVE_EFF.farThreshold,
          farDamageMultiplier: LONG_RANGE_LIVE_EFF.farDamageMultiplier,
          farCritChanceBonus: 0,
          nearThreshold: LONG_RANGE_LIVE_EFF.nearThreshold,
          nearDamageMultiplier: LONG_RANGE_LIVE_EFF.nearDamageMultiplier,
          ...(overrides.farPierceBonus !== undefined
            ? { farPierceBonus: overrides.farPierceBonus }
            : {}),
        },
      ],
    },
    draftPolicy: { minTide: 1, maxStacks: 2, powerBudget: 5 },
  };
}

function makeFieldRepairCard(
  id: string,
  overrides: {
    holdDelaySec?: number;
    repairPerSec?: number;
    tideRepairMultiplier?: number;
    maxRepairPerTide?: number;
    postHoldEmpowerSec?: number;
    postHoldDamageMultiplier?: number;
    postHoldArmorShredBonus?: number;
    postHoldMaxVolleys?: number;
    maxStacks?: number;
  } = {},
): UpgradeCardDef {
  const effect: CardEffect = {
    kind: 'hold_fire_field_repair',
    holdDelaySec: overrides.holdDelaySec ?? FIELD_REPAIR_LIVE_EFF.holdDelaySec,
    repairPerSec: overrides.repairPerSec ?? FIELD_REPAIR_LIVE_EFF.repairPerSec,
    tideRepairMultiplier:
      overrides.tideRepairMultiplier ?? FIELD_REPAIR_LIVE_EFF.tideRepairMultiplier,
    maxRepairPerTide: overrides.maxRepairPerTide ?? FIELD_REPAIR_LIVE_EFF.maxRepairPerTide,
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
  };
  return {
    id,
    name: `Synthetic Field Repair (${id})`,
    category: 'survival',
    rarity: 'common',
    tags: ['hold_fire_repair', 'combat_pacing'],
    ruleHook: {
      targetRule: 'defense_response',
      trigger: 'passive_threshold',
      ruleChangeSummary: 'Synthetic hold_fire_field_repair card for Core Slice AX.',
      playstyleShift: 'Hold-fire repair with optional bounded post-hold empower.',
      tradeoffSummary: 'Reduced tide-clear repair.',
      effects: [effect],
    },
    draftPolicy: { minTide: 1, maxStacks: overrides.maxStacks ?? 2, powerBudget: 5 },
  };
}

function makeFragilityCard(
  id: string,
  overrides: { killHeatRefund?: number } = {},
): UpgradeCardDef {
  const effect: CardEffect = {
    kind: 'mutual_fragility_pact',
    enemyHpMultiplier: GLASS_BOUNTY_LIVE_EFF.enemyHpMultiplier,
    incomingDamageMultiplier: GLASS_BOUNTY_LIVE_EFF.incomingDamageMultiplier,
    enemySpeedMultiplier: GLASS_BOUNTY_LIVE_EFF.enemySpeedMultiplier,
    ...(overrides.killHeatRefund !== undefined
      ? { killHeatRefund: overrides.killHeatRefund }
      : {}),
  };
  return {
    id,
    name: `Synthetic Fragility Pact (${id})`,
    category: 'tide',
    rarity: 'relic',
    tags: ['glass_cannon', 'mutual_fragility'],
    ruleHook: {
      targetRule: 'tide_economy',
      trigger: 'on_kill',
      ruleChangeSummary: 'Synthetic mutual_fragility_pact card for Core Slice AX.',
      playstyleShift: 'High-tempo glass cannon with bounded kill heat refund.',
      tradeoffSummary: 'Higher incoming damage and faster enemies.',
      effects: [effect],
    },
    draftPolicy: { minTide: 1, maxStacks: 2, powerBudget: 6 },
  };
}

function makeAlternatingCard(
  id: string,
  overrides: {
    oddDamageMultiplier?: number;
    oddShieldDamageMultiplier?: number;
  } = {},
): UpgradeCardDef {
  return {
    id,
    name: `Synthetic Alternating Polarity (${id})`,
    category: 'ballistics',
    rarity: 'common',
    tags: ['alternating_polarity'],
    ruleHook: {
      targetRule: 'damage_scaling_condition',
      trigger: 'on_fire',
      ruleChangeSummary: 'Synthetic alternating_salvo_polarity card for Core Slice AX.',
      playstyleShift: 'Alternating odd/even volley polarity.',
      tradeoffSummary: 'Odd shot direct damage trade-off.',
      effects: [
        {
          kind: 'alternating_salvo_polarity',
          oddDamageMultiplier:
            overrides.oddDamageMultiplier ?? ALT_POLARITY_LIVE_EFF.oddDamageMultiplier,
          oddArmorShredBonus: ALT_POLARITY_LIVE_EFF.oddArmorShredBonus,
          oddShieldDamageMultiplier:
            overrides.oddShieldDamageMultiplier ?? ALT_POLARITY_LIVE_EFF.oddShieldDamageMultiplier,
          oddKnockbackMultiplier: ALT_POLARITY_LIVE_EFF.oddKnockbackMultiplier,
          evenDamageMultiplier: ALT_POLARITY_LIVE_EFF.evenDamageMultiplier,
          evenKnockbackMultiplier: ALT_POLARITY_LIVE_EFF.evenKnockbackMultiplier,
          evenArmorShredMultiplier: ALT_POLARITY_LIVE_EFF.evenArmorShredMultiplier,
        },
      ],
    },
    draftPolicy: { minTide: 1, maxStacks: 1, powerBudget: 5 },
  };
}

function createArenaState(
  seed: number,
  turretId: TurretId = 'ashrain',
  extraCards: readonly UpgradeCardDef[] = [],
  specOverrides: Partial<TurretSpec> = {},
  opts: { maxHp?: number; hp?: number; tide?: number; baseArmorShred?: number } = {},
): SimState {
  const turretDef = TURRET_BY_ID[turretId]!;
  const adapted = turretDefToCreateSimOptions(turretDef);
  const pool = extraCards.length > 0 ? [...FULL_POOL, ...extraCards] : FULL_POOL;
  const maxHp = opts.maxHp ?? turretDef.hull.maxHp;
  const state = createSimState(seed, {
    ...adapted,
    ...(opts.baseArmorShred !== undefined ? { baseArmorShred: opts.baseArmorShred } : {}),
    maxHp,
    enableUpgrades: false,
    tideProvider: makeEmptyTideProvider(),
    upgradeCards: pool,
    turretSpec: {
      ...adapted.turretSpec,
      spreadRad: 0,
      heatSpreadRad: 0,
      critChance: 0,
      knockback: 0,
      ...specOverrides,
    },
  });
  state.phase = 'combat';
  state.tide = opts.tide ?? 5;
  state.hp = opts.hp ?? maxHp;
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
  state.tideState.hasFiredInTide = true;
  state.ashers = [];
  state.projectiles = [];
  state.burnZones = [];
  state.deployables = [];
  state.turret.heat = 0;
  state.turret.overheated = false;
  state.turret.fireCooldown = 0;
  return state;
}

function injectAsher(state: SimState, overrides: Partial<Asher> = {}): Asher {
  const id = state.nextEntityId;
  state.nextEntityId += 1;
  const maxHp = overrides.maxHp ?? overrides.hp ?? 20_000;
  const maxShield = overrides.maxShield ?? overrides.shield ?? 0;
  const asher: Asher = {
    id,
    kind: overrides.kind ?? DEFAULT_ASHER_SPEC.id,
    name: overrides.name ?? 'SliceAXTarget',
    archetype: overrides.archetype ?? 'crawler',
    x: overrides.x ?? TURRET_X,
    y: overrides.y ?? roadDistToY(320),
    vx: overrides.vx ?? 0,
    vy: overrides.vy ?? 0,
    radius: overrides.radius ?? 14,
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
  aimY = 80,
  maxTicks = 180,
  throttleTier: 0 | 1 | 2 | 3 = 1,
): SimEvent[] {
  const events: SimEvent[] = [];
  state.turret.fireCooldown = 0;
  events.push(...stepSim(state, { aimX, aimY, holdFire: true, throttleTier }));
  for (let t = 0; t < maxTicks && state.projectiles.length > 0; t += 1) {
    events.push(...stepSim(state, { aimX, aimY, holdFire: false, throttleTier }));
  }
  return events;
}

describe('Core Slice AX — R85-1 [P1]: #07 coldBorePierceBonus clamped inside #33 terminalMaxStart cap', () => {
  const coldPierce = makeColdBoreCard('ax-r85-1-cold-pierce', { coldPierceBonus: 1 });
  const farPierce = makeLongRangeCard('ax-r85-1-far-pierce', { farPierceBonus: 1 });
  const pool = [...FULL_POOL, coldPierce, farPierce];
  const terminalMaxStart = TERMINAL_LIVE_EFF.maxStartingPierceLeft!;

  it('R85-1a: ridgebreaker, ashlance, and tidereel with #07 (coldPierceBonus=1) + #33 in cold zone start at pierceLeft === terminalMaxStart (2) -> 3 hits with guaranteed terminal crit on hit 3 and NO 4th-hit nuke', () => {
    for (const tid of ['ridgebreaker', 'ashlance', 'tidereel'] as const) {
      const s = createArenaState(85101, tid, [coldPierce], {
        damage: 100,
        critChance: 0,
        critMultiplier: 2.0,
        pierceDamageRamp: 0,
        heatPerShot: 0,
        coolRate: 0,
      });
      expect(applyUpgradeCard(s, 'ballistics-terminal-execution', pool)).toBe(true);
      expect(applyUpgradeCard(s, coldPierce.id, pool)).toBe(true);

      // Verify initial launched pierceLeft === terminalMaxStart (2) in cold zone (heat = 0)
      stepSim(s, { aimX: TURRET_X, aimY: 120, holdFire: true });
      expect(s.projectiles.length).toBe(1);
      expect(
        s.projectiles[0]!.pierceLeft,
        `${tid} #07 + #33 cold shot MUST clamp pierceLeft inside terminalMaxStart (${terminalMaxStart})`,
      ).toBe(terminalMaxStart);

      // Real 4-target line test on linear turrets: hits 1, 2 non-crit, hit 3 guaranteed terminal crit, target 4 untouched!
      if (tid !== 'tidereel') {
        const sLine = createArenaState(85102, tid, [coldPierce], {
          damage: 100,
          critChance: 0,
          critMultiplier: 2.0,
          pierceDamageRamp: 0,
          projectileSpeed: 20_000,
          heatPerShot: 0,
          coolRate: 0,
        });
        expect(applyUpgradeCard(sLine, 'ballistics-terminal-execution', pool)).toBe(true);
        expect(applyUpgradeCard(sLine, coldPierce.id, pool)).toBe(true);
        const t1 = injectAsher(sLine, { y: roadDistToY(240), hp: 50_000 });
        const t2 = injectAsher(sLine, { y: roadDistToY(320), hp: 50_000 });
        const t3 = injectAsher(sLine, { y: roadDistToY(400), hp: 50_000 });
        const t4 = injectAsher(sLine, { y: roadDistToY(480), hp: 50_000 });

        const hits = fireSingleVolleyAndDrain(sLine, TURRET_X, 80).filter(
          (e): e is HitEvent => e.type === 'hit',
        );
        expect(hits.length, `${tid} #07 + #33 must hit strictly 3 targets`).toBe(3);
        expect(hits.find((h) => h.targetId === t1.id)!.isCrit).toBe(false);
        expect(hits.find((h) => h.targetId === t2.id)!.isCrit).toBe(false);
        expect(
          hits.find((h) => h.targetId === t3.id)!.isCrit,
          `${tid} hit 3 MUST trigger #33 guaranteed terminal crit`,
        ).toBe(true);
        expect(t4.hp, `${tid} target 4 MUST NOT be hit by cold pierce overflow`).toBe(50_000);
      }
    }
  });

  it('R85-1b: preserves #07 +1 cold pierce WITHOUT #33 AND preserves #12 farPierceBonus terminal-deferral (Slice AM) WITH #07 + #33', () => {
    // 1. Without #33, #07 coldPierceBonus=1 STILL grants basePierce + 1 on ridgebreaker/ashlance/tidereel
    for (const tid of ['ridgebreaker', 'ashlance', 'tidereel'] as const) {
      const basePierce = turretDefToCreateSimOptions(TURRET_BY_ID[tid]!).turretSpec.pierce;
      const sSolo = createArenaState(85103, tid, [coldPierce], { heatPerShot: 0, coolRate: 0 });
      expect(applyUpgradeCard(sSolo, coldPierce.id, pool)).toBe(true);
      stepSim(sSolo, { aimX: TURRET_X, aimY: 120, holdFire: true });
      expect(sSolo.projectiles[0]!.pierceLeft).toBe(basePierce + 1);
    }

    // 2. #07 + #33 + #12 (farPierceBonus=1): hit 3 beyond farThreshold gets #33 terminal crit AND pierces into hit 4!
    const sTriple = createArenaState(85104, 'ridgebreaker', [coldPierce, farPierce], {
      damage: 100,
      critChance: 0,
      critMultiplier: 2.0,
      pierceDamageRamp: 0,
      heatPerShot: 0,
      coolRate: 0,
    });
    expect(applyUpgradeCard(sTriple, 'ballistics-terminal-execution', pool)).toBe(true);
    expect(applyUpgradeCard(sTriple, coldPierce.id, pool)).toBe(true);
    expect(applyUpgradeCard(sTriple, farPierce.id, pool)).toBe(true);
    const farDist = LONG_RANGE_LIVE_EFF.farThreshold + 40;
    const f1 = injectAsher(sTriple, { y: roadDistToY(360), hp: 50_000 });
    const f2 = injectAsher(sTriple, { y: roadDistToY(440), hp: 50_000 });
    const f3 = injectAsher(sTriple, { y: roadDistToY(farDist), hp: 50_000 });
    const f4 = injectAsher(sTriple, { y: roadDistToY(farDist + 70), hp: 50_000 });
    const f5 = injectAsher(sTriple, { y: roadDistToY(farDist + 140), hp: 50_000 });

    const hits = fireSingleVolleyAndDrain(sTriple, TURRET_X, 60).filter(
      (e): e is HitEvent => e.type === 'hit',
    );
    expect(hits.length).toBe(4);
    expect(hits.find((h) => h.targetId === f1.id)!.isCrit).toBe(false);
    expect(hits.find((h) => h.targetId === f2.id)!.isCrit).toBe(false);
    expect(hits.find((h) => h.targetId === f3.id)!.isCrit).toBe(true);
    expect(f4.hp).toBeLessThan(50_000);
    expect(f5.hp).toBe(50_000);
  });
});

describe('Core Slice AX — R85-2 [P1]: tidereel coldBorePierceBonus outbound-ONLY (no return-leg +2 double-dip)', () => {
  const coldPierce = makeColdBoreCard('ax-r85-2-cold-pierce', { coldPierceBonus: 1 });
  const pool = [...FULL_POOL, coldPierce];
  const basePierce = turretDefToCreateSimOptions(TURRET_BY_ID.tidereel).turretSpec.pierce;

  it('R85-2a: cold tidereel gets +1 pierce ONLY on initial outbound pierceLeft while bladeMaxPierce stays at basePierce -> strictly +1 total hit (9 hits, NOT 10)', () => {
    const s = createArenaState(85201, 'tidereel', [coldPierce], {
      damage: 40,
      heatPerShot: 0,
      coolRate: 0,
      fuseSec: 0.1,
    });
    expect(applyUpgradeCard(s, coldPierce.id, pool)).toBe(true);

    // Place 6 high-HP targets along outbound line (aim straight up to y=160)
    const outboundTargets: Asher[] = [];
    for (let i = 0; i < basePierce + 3; i += 1) {
      outboundTargets.push(
        injectAsher(s, { x: TURRET_X, y: TURRET_Y - 120 - i * 48, hp: 50_000, maxHp: 50_000 }),
      );
    }

    stepSim(s, { aimX: TURRET_X, aimY: 160, holdFire: true });
    expect(s.projectiles.length).toBe(1);
    const blade = s.projectiles[0]!;
    expect(blade.pierceLeft, 'outbound pierceLeft gets +1 from coldBorePierceBonus').toBe(
      basePierce + 1,
    );
    expect(
      blade.bladeMaxPierce,
      'bladeMaxPierce MUST stay at basePierce so return leg does NOT double-dip +1',
    ).toBe(basePierce);

    // Step until blade enters return phase and inspect reloaded pierceLeft!
    let sawReturnReload = false;
    let returnReloadPierce = -1;
    for (let t = 0; t < 160 && s.projectiles.length > 0; t += 1) {
      const pBefore = s.projectiles[0]!;
      const wasHover = pBefore.bladePhase === 'hover';
      stepSim(s, { aimX: TURRET_X, aimY: 160, holdFire: false });
      const pAfter = s.projectiles[0];
      if (wasHover && pAfter?.bladePhase === 'return') {
        sawReturnReload = true;
        returnReloadPierce = pAfter.pierceLeft;
        break;
      }
    }
    expect(sawReturnReload, 'blade reached return phase').toBe(true);
    expect(
      returnReloadPierce,
      'return-leg reloaded pierceLeft MUST equal basePierce (no +1 double-dip)',
    ).toBe(basePierce);

    const outboundHitCount = outboundTargets.filter((a) => a.hp < 50_000).length;
    expect(
      outboundHitCount,
      `outbound leg hits basePierce+2 (${basePierce + 2}) targets`,
    ).toBe(basePierce + 2);

    // Now place 6 fresh targets along the return arc path (and remove outbound ones so we measure return hits cleanly)
    const pRet = s.projectiles[0]!;
    // Track return hits by sampling the blade's exact return trajectory in a clone first, then injecting 6 targets on it
    const probe = JSON.parse(JSON.stringify(s)) as SimState;
    probe.ashers = [];
    const samplePoints: Array<{ x: number; y: number }> = [];
    for (let t = 0; t < 160 && probe.projectiles.length > 0; t += 1) {
      stepSim(probe, { aimX: TURRET_X, aimY: 160, holdFire: false });
      const pp = probe.projectiles[0];
      if (pp) {
        samplePoints.push({ x: pp.x, y: pp.y });
      }
    }
    expect(samplePoints.length).toBeGreaterThanOrEqual(12);
    s.ashers = [];
    const returnTargets: Asher[] = [];
    const totalReturnTargets = basePierce + 3;
    for (let k = 0; k < totalReturnTargets; k += 1) {
      const idx = Math.min(
        samplePoints.length - 1,
        Math.floor(((k + 1) * samplePoints.length) / (totalReturnTargets + 1)),
      );
      const pt = samplePoints[idx]!;
      returnTargets.push(
        injectAsher(s, { x: pt.x, y: pt.y, radius: 16, hp: 50_000, maxHp: 50_000 }),
      );
    }
    expect(pRet.bladePhase).toBe('return');
    for (let t = 0; t < 160 && s.projectiles.length > 0; t += 1) {
      stepSim(s, { aimX: TURRET_X, aimY: 160, holdFire: false });
    }
    const returnHitCount = returnTargets.filter((a) => a.hp < 50_000).length;
    expect(
      returnHitCount,
      `return leg hits strictly basePierce+1 (${basePierce + 1}) targets`,
    ).toBe(basePierce + 1);
    expect(
      outboundHitCount + returnHitCount,
      'total tidereel hits with #07 coldPierceBonus=1 MUST be strictly baseTotal+1 (9, NOT 10)',
    ).toBe((basePierce + 1) * 2 + 1);
  });

  it('R85-2b: tidereel + #07 + #33 caps both outbound pierceLeft and return bladeMaxPierce at terminalMaxStart (2)', () => {
    const s = createArenaState(85202, 'tidereel', [coldPierce], { heatPerShot: 0, coolRate: 0 });
    expect(applyUpgradeCard(s, 'ballistics-terminal-execution', pool)).toBe(true);
    expect(applyUpgradeCard(s, coldPierce.id, pool)).toBe(true);
    stepSim(s, { aimX: TURRET_X, aimY: 160, holdFire: true });
    expect(s.projectiles.length).toBe(1);
    expect(s.projectiles[0]!.pierceLeft).toBe(TERMINAL_LIVE_EFF.maxStartingPierceLeft);
    expect(s.projectiles[0]!.bladeMaxPierce).toBe(TERMINAL_LIVE_EFF.maxStartingPierceLeft);
  });
});

describe('Core Slice AX — R85-3 [P1]: #14 weaponReadyToFire gated strictly on postHoldEmpower + <= 6 empowered volleys cap', () => {
  const emp14 = makeFieldRepairCard('ax-r85-3-emp14', {
    postHoldEmpowerSec: 1.5,
    postHoldDamageMultiplier: 1.28,
    postHoldArmorShredBonus: 0.15,
  });
  const emp14Three = makeFieldRepairCard('ax-r85-3-emp14-3', {
    postHoldEmpowerSec: 1.5,
    postHoldDamageMultiplier: 1.28,
    postHoldArmorShredBonus: 0.15,
    postHoldMaxVolleys: 3,
  });
  const emp14One = makeFieldRepairCard('ax-r85-3-emp14-1', {
    postHoldEmpowerSec: 1.5,
    postHoldDamageMultiplier: 1.28,
    postHoldArmorShredBonus: 0.15,
    postHoldMaxVolleys: 1,
  });
  const base14 = makeFieldRepairCard('ax-r85-3-base14', {});
  const pool = [...FULL_POOL, base14, emp14, emp14Three, emp14One];

  it('R85-3a: un-empowered base #14 (without postHoldEmpower) on cinderlob T0 begins healing right at holdDelaySec (0.50s) with ZERO reload delay and ZERO #59 pause-gate delay', () => {
    const cinderMaxHp = TURRET_BY_ID.cinderlob.hull.maxHp;
    const startHp = cinderMaxHp - 20;
    const s = createArenaState(
      85301,
      'cinderlob',
      [base14],
      { heatPerShot: 0, coolRate: 0 },
      { maxHp: cinderMaxHp, hp: startHp },
    );
    expect(applyUpgradeCard(s, base14.id, pool)).toBe(true);
    expect(s.cardMods.fieldRepairPostHoldMaxVolleys).toBeUndefined();
    expect(s.cardMods.fieldRepairPostHoldVolleysLeft).toBeUndefined();

    const aimY = roadDistToY(240);
    injectAsher(s, { x: TURRET_X, y: aimY, hp: 50_000 });

    // Fire 1 shot at Tier 0 -> enters long ~1.33s reload cooldown
    stepSim(s, { aimX: TURRET_X, aimY, holdFire: true, throttleTier: 0 });
    expect(s.turret.shotsFired).toBe(1);
    expect(s.turret.fireCooldown).toBeGreaterThan(1.0);

    const expectedDelayTicks = Math.round(FIELD_REPAIR_LIVE_EFF.holdDelaySec * TICK_RATE);
    let firstHealTick = -1;
    // Hold fire for 2.0s (120 ticks)
    for (let t = 1; t <= TICK_RATE * 2; t += 1) {
      stepSim(s, { aimX: TURRET_X, aimY, holdFire: false, throttleTier: 0 });
      if (firstHealTick < 0 && s.hp > startHp) {
        firstHealTick = t;
      }
    }

    expect(
      firstHealTick,
      `base CORE20 #14 on cinderlob T0 MUST start healing at tick ${expectedDelayTicks + 1} (~0.50s), NOT delayed by reload cooldown`,
    ).toBe(expectedDelayTicks + 1);
    const expected2sHeal =
      Math.round((2.0 - FIELD_REPAIR_LIVE_EFF.holdDelaySec) * FIELD_REPAIR_LIVE_EFF.repairPerSec * 100) /
      100;
    expect(s.hp - startHp).toBeCloseTo(expected2sHeal, 2);

    // Verify #59 weld-drone pause gate engages right at 0.50s (tick 31) on cinderlob T0 with un-empowered base #14!
    const s59 = createArenaState(
      85302,
      'cinderlob',
      [base14],
      { heatPerShot: 0, coolRate: 0 },
      { maxHp: cinderMaxHp, hp: startHp },
    );
    expect(applyUpgradeCard(s59, base14.id, pool)).toBe(true);
    expect(applyUpgradeCard(s59, 'survival-weld-drone-bay', pool)).toBe(true);
    injectAsher(s59, { x: TURRET_X, y: aimY, hp: 50_000 });
    stepSim(s59, { aimX: TURRET_X, aimY, holdFire: true, throttleTier: 0 });
    for (let t = 1; t <= expectedDelayTicks; t += 1) {
      stepSim(s59, { aimX: TURRET_X, aimY, holdFire: false, throttleTier: 0 });
    }
    const timerAtDelay = s59.expansionMods!.weldTimerTicks ?? 0;
    expect(timerAtDelay).toBeGreaterThan(0);
    // Next 10 ticks are > holdDelaySec while still in T0 reload cooldown: base #14 is actively welding, so #59 timer MUST pause!
    for (let t = 0; t < 10; t += 1) {
      stepSim(s59, { aimX: TURRET_X, aimY, holdFire: false, throttleTier: 0 });
    }
    expect(
      s59.expansionMods!.weldTimerTicks ?? 0,
      '#59 weld drone timer MUST pause right after 0.50s base #14 weld activation on cinderlob T0',
    ).toBeCloseTo(timerAtDelay, 6);
  });

  it('R85-3b: empowered #14 keeps weaponReadyToFire anti-feathering AND caps each activation to <= 6 empowered volleys on high-ROF ashrain (Tier 1 & Tier 3)', () => {
    for (const tier of [1, 3] as const) {
      const s = createArenaState(
        85303,
        'ashrain',
        [emp14],
        {
          damage: 100,
          projectileCount: 1,
          projectileSpeed: 40_000,
          pierce: 0,
          heatPerShot: 0,
          coolRate: 0,
        },
        { maxHp: 100, hp: 70, baseArmorShred: 0 },
      );
      expect(applyUpgradeCard(s, emp14.id, pool)).toBe(true);
      expect(s.cardMods.fieldRepairPostHoldMaxVolleys).toBe(6);

      const target = injectAsher(s, {
        x: TURRET_X,
        y: roadDistToY(240),
        hp: 100_000,
        maxHp: 100_000,
        armor: 50,
        hardness: 0.5,
      });

      // Genuine ready hold (45 ticks -> >= 1.5 HP healed)
      for (let t = 0; t < 45; t += 1) {
        stepSim(s, { aimX: TURRET_X, aimY: roadDistToY(240), holdFire: false, throttleTier: tier });
      }
      expect(s.cardMods.fieldRepairRepairedDuringCurrentHold).toBe(true);

      const expectedEmpDmg =
        (100 * 1.28 * ARMOR_MITIGATION_SCALE) / (ARMOR_MITIGATION_SCALE + 50 * (1 - 0.15));
      const expectedBaseDmg = (100 * ARMOR_MITIGATION_SCALE) / (ARMOR_MITIGATION_SCALE + 50);

      // Fire continuously for 1.5s (90 ticks) — ashrain fires 14..21 volleys in 1.5s!
      const shotDamages: number[] = [];
      for (let t = 0; t < 90; t += 1) {
        const prevShots = s.turret.shotsFired;
        const hpBefore = target.hp;
        stepSim(s, { aimX: TURRET_X, aimY: roadDistToY(240), holdFire: true, throttleTier: tier });
        if (s.turret.shotsFired > prevShots) {
          const shotsThisTick = s.turret.shotsFired - prevShots;
          expect(shotsThisTick).toBe(1);
          shotDamages.push(hpBefore - target.hp);
        }
      }

      expect(shotDamages.length, `ashrain T${tier} fires > 10 volleys in 1.5s`).toBeGreaterThanOrEqual(
        10,
      );
      const empoweredCount = shotDamages.filter((d) => Math.abs(d - expectedEmpDmg) < 0.05).length;
      const baseCount = shotDamages.filter((d) => Math.abs(d - expectedBaseDmg) < 0.05).length;
      expect(
        empoweredCount,
        `ashrain T${tier} MUST receive strictly 6 empowered volleys per activation`,
      ).toBe(6);
      expect(baseCount).toBe(shotDamages.length - 6);
      // Verify first 6 shots are empowered and shot 7+ are unempowered
      for (let i = 0; i < 6; i += 1) {
        expect(shotDamages[i]).toBeCloseTo(expectedEmpDmg, 2);
      }
      for (let i = 6; i < shotDamages.length; i += 1) {
        expect(shotDamages[i]).toBeCloseTo(expectedBaseDmg, 2);
      }
      expect(s.cardMods.fieldRepairPostHoldEmpowerTicksLeft).toBeUndefined();
      expect(s.cardMods.fieldRepairPostHoldVolleysLeft).toBeUndefined();
    }
  });

  it('R85-3c: supports explicit postHoldMaxVolleys [1, 6], sanitizes bounds/NaN, clears on expiry/overheat/beginTide, preserves 98 keys, hashes conditionally, and maintains JSON round-trip determinism', () => {
    expect(Object.keys(createDefaultCardModifiers()).length).toBe(98);

    // 1. Explicit postHoldMaxVolleys = 3 -> exact 3 empowered volleys then immediate clear
    const s3 = createArenaState(
      85304,
      'ashrain',
      [emp14Three],
      { damage: 100, projectileCount: 1, projectileSpeed: 40_000, pierce: 0, heatPerShot: 0, coolRate: 0 },
      { maxHp: 100, hp: 70, baseArmorShred: 0 },
    );
    expect(applyUpgradeCard(s3, emp14Three.id, pool)).toBe(true);
    expect(s3.cardMods.fieldRepairPostHoldMaxVolleys).toBe(3);
    const tgt3 = injectAsher(s3, { x: TURRET_X, y: roadDistToY(240), hp: 50_000 });
    for (let t = 0; t < 45; t += 1) {
      stepSim(s3, { aimX: TURRET_X, aimY: roadDistToY(240), holdFire: false });
    }
    const dmgs3: number[] = [];
    for (let v = 0; v < 5; v += 1) {
      const hpBefore = tgt3.hp;
      s3.turret.fireCooldown = 0;
      stepSim(s3, { aimX: TURRET_X, aimY: roadDistToY(240), holdFire: true });
      dmgs3.push(hpBefore - tgt3.hp);
      if (v === 0) expect(s3.cardMods.fieldRepairPostHoldVolleysLeft).toBe(2);
      if (v === 1) expect(s3.cardMods.fieldRepairPostHoldVolleysLeft).toBe(1);
      if (v === 2) {
        expect(s3.cardMods.fieldRepairPostHoldVolleysLeft).toBeUndefined();
        expect(s3.cardMods.fieldRepairPostHoldEmpowerTicksLeft).toBeUndefined();
      }
    }
    expect(dmgs3[0]).toBeCloseTo(128, 2);
    expect(dmgs3[1]).toBeCloseTo(128, 2);
    expect(dmgs3[2]).toBeCloseTo(128, 2);
    expect(dmgs3[3]).toBeCloseTo(100, 2);
    expect(dmgs3[4]).toBeCloseTo(100, 2);

    // 2. Explicit postHoldMaxVolleys = 1 -> empowers shot 1 and clears immediately
    const s1 = createArenaState(
      85305,
      'ashrain',
      [emp14One],
      { damage: 100, projectileCount: 1, projectileSpeed: 40_000, pierce: 0, heatPerShot: 0, coolRate: 0 },
      { maxHp: 100, hp: 70, baseArmorShred: 0 },
    );
    expect(applyUpgradeCard(s1, emp14One.id, pool)).toBe(true);
    expect(s1.cardMods.fieldRepairPostHoldMaxVolleys).toBe(1);
    const tgt1 = injectAsher(s1, { x: TURRET_X, y: roadDistToY(240), hp: 50_000 });
    for (let t = 0; t < 45; t += 1) {
      stepSim(s1, { aimX: TURRET_X, aimY: roadDistToY(240), holdFire: false });
    }
    s1.turret.fireCooldown = 0;
    stepSim(s1, { aimX: TURRET_X, aimY: roadDistToY(240), holdFire: true });
    expect(50_000 - tgt1.hp).toBeCloseTo(128, 2);
    expect(s1.cardMods.fieldRepairPostHoldEmpowerTicksLeft).toBeUndefined();
    expect(s1.cardMods.fieldRepairPostHoldVolleysLeft).toBeUndefined();

    // 3. Sanitization: >6 clamps to 6, <=0 clamps to 1, NaN/Inf defaults to 6, omitted on disabled card stays undefined
    const cHigh = makeFieldRepairCard('ax-mv-high', {
      postHoldEmpowerSec: 1.5,
      postHoldDamageMultiplier: 1.28,
      postHoldMaxVolleys: 99,
    });
    const cLow = makeFieldRepairCard('ax-mv-low', {
      postHoldEmpowerSec: 1.5,
      postHoldDamageMultiplier: 1.28,
      postHoldMaxVolleys: 0,
    });
    const cNan = makeFieldRepairCard('ax-mv-nan', {
      postHoldEmpowerSec: 1.5,
      postHoldDamageMultiplier: 1.28,
      postHoldMaxVolleys: Number.NaN,
    });
    const cDisabled = makeFieldRepairCard('ax-mv-off', {
      postHoldEmpowerSec: 0,
      postHoldMaxVolleys: 4,
    });
    const pSan = [...pool, cHigh, cLow, cNan, cDisabled];
    const sHigh = createArenaState(85306, 'ashrain', [cHigh]);
    const sLow = createArenaState(85306, 'ashrain', [cLow]);
    const sNan = createArenaState(85306, 'ashrain', [cNan]);
    const sOff = createArenaState(85306, 'ashrain', [cDisabled]);
    expect(applyUpgradeCard(sHigh, cHigh.id, pSan)).toBe(true);
    expect(applyUpgradeCard(sLow, cLow.id, pSan)).toBe(true);
    expect(applyUpgradeCard(sNan, cNan.id, pSan)).toBe(true);
    expect(applyUpgradeCard(sOff, cDisabled.id, pSan)).toBe(true);
    expect(sHigh.cardMods.fieldRepairPostHoldMaxVolleys).toBe(6);
    expect(sLow.cardMods.fieldRepairPostHoldMaxVolleys).toBe(1);
    expect(sNan.cardMods.fieldRepairPostHoldMaxVolleys).toBe(6);
    expect(sOff.cardMods.fieldRepairPostHoldMaxVolleys).toBeUndefined();

    // 4. Conditional hash sensitivity (0 / undefined -> 0 bytes; >0 -> distinct hash)
    const probe = createArenaState(85307, 'ashrain');
    const h0 = hashSimState(probe);
    probe.cardMods.fieldRepairPostHoldMaxVolleys = 0;
    probe.cardMods.fieldRepairPostHoldVolleysLeft = 0;
    expect(hashSimState(probe)).toBe(h0);
    probe.cardMods.fieldRepairPostHoldMaxVolleys = 6;
    const hMax = hashSimState(probe);
    expect(hMax).not.toBe(h0);
    probe.cardMods.fieldRepairPostHoldVolleysLeft = 4;
    const hLeft = hashSimState(probe);
    expect(hLeft).not.toBe(hMax);

    // 5. beginTide clears fieldRepairPostHoldVolleysLeft
    beginTide(probe, 6, [], makeEmptyTideProvider());
    expect(probe.cardMods.fieldRepairPostHoldVolleysLeft).toBeUndefined();

    // 6. Mid-activation JSON round-trip bit-identical determinism across volley 6 cutoff
    const sLive = createArenaState(
      85308,
      'ashrain',
      [emp14],
      { damage: 100, projectileCount: 1, projectileSpeed: 40_000, pierce: 0, heatPerShot: 0, coolRate: 0 },
      { maxHp: 100, hp: 70, baseArmorShred: 0 },
    );
    expect(applyUpgradeCard(sLive, emp14.id, pool)).toBe(true);
    injectAsher(sLive, { x: TURRET_X, y: roadDistToY(240), hp: 100_000 });
    for (let t = 0; t < 45; t += 1) {
      stepSim(sLive, { aimX: TURRET_X, aimY: roadDistToY(240), holdFire: false });
    }
    // Fire 3 volleys -> volleysLeft === 3
    for (let v = 0; v < 3; v += 1) {
      sLive.turret.fireCooldown = 0;
      stepSim(sLive, { aimX: TURRET_X, aimY: roadDistToY(240), holdFire: true });
    }
    expect(sLive.cardMods.fieldRepairPostHoldVolleysLeft).toBe(3);

    const sClone = JSON.parse(JSON.stringify(sLive)) as SimState;
    expect(hashSimState(sClone)).toBe(hashSimState(sLive));
    for (let t = 0; t < 60; t += 1) {
      const inp: SimInput = { aimX: TURRET_X, aimY: roadDistToY(240), holdFire: true };
      stepSim(sLive, inp);
      stepSim(sClone, inp);
      expect(hashSimState(sClone)).toBe(hashSimState(sLive));
    }
    expect(sLive.cardMods.fieldRepairPostHoldVolleysLeft).toBeUndefined();
    expect(sLive.cardMods.fieldRepairPostHoldEmpowerTicksLeft).toBeUndefined();
  });
});

describe('Core Slice AX — R85-4 [P1]: #20 killHeatRefund <= 1.0/s, #26 Cryo Redline guard, & skip when #02 active', () => {
  const fragCard = makeFragilityCard('ax-r85-4-frag', { killHeatRefund: 2.5 });
  const pool = [...FULL_POOL, fragCard];

  it('R85-4a: tightens killHeatRefund cap to <= 1.0/s so tidereel (0-tuning <= 38s AND 5x cooling fins) and mawbore (<= 38s) overheat cleanly at 4 kills/sec', () => {
    // 1. Clamping to 1.0 in upgrades & same-tick cap
    const sClamp = createArenaState(
      85401,
      'ashlance',
      [fragCard],
      { damage: 200, pierce: 10, projectileSpeed: 40_000, maxHeat: 100, heatPerShot: 0, coolRate: 0 },
    );
    expect(applyUpgradeCard(sClamp, fragCard.id, pool)).toBe(true);
    expect(sClamp.cardMods.mutualFragilityKillHeatRefund).toBe(
      MUTUAL_FRAGILITY_HEAT_REFUND_CAP_PER_SEC,
    );

    sClamp.turret.heat = 80;
    for (let i = 0; i < 5; i += 1) {
      injectAsher(sClamp, { x: TURRET_X, y: 600 - i * 35, hp: 10, maxHp: 10 });
    }
    stepSim(sClamp, { aimX: TURRET_X, aimY: 200, holdFire: true });
    expect(sClamp.kills).toBe(5);
    expect(sClamp.turret.heat).toBeCloseTo(80 - MUTUAL_FRAGILITY_HEAT_REFUND_CAP_PER_SEC, 4);
    expect(sClamp.cardMods.mutualFragilityHeatRefundBudgetUsed).toBeCloseTo(
      MUTUAL_FRAGILITY_HEAT_REFUND_CAP_PER_SEC,
      4,
    );

    // 2. tidereel 0-tuning Tier-1 at 4 kills/sec overheats <= 38s
    const runOverheatSec = (turretId: TurretId, coolingFinsCount: number, maxSec: number): number => {
      const s = createArenaState(85402, turretId, [fragCard]);
      expect(applyUpgradeCard(s, fragCard.id, pool)).toBe(true);
      for (let f = 0; f < coolingFinsCount; f += 1) {
        expect(applyFieldTuning(s, 'tuning-cooling-fins')).toBe(true);
      }
      for (let t = 0; t < TICK_RATE * maxSec; t += 1) {
        if (t % 15 === 0) {
          injectAsher(s, { x: TURRET_X, y: 420, hp: 1, maxHp: 1 });
        }
        stepSim(s, { aimX: TURRET_X, aimY: 360, holdFire: true, throttleTier: 1 });
        if (s.turret.overheated) {
          return (t + 1) / TICK_RATE;
        }
      }
      return -1;
    };

    const tidereel0Sec = runOverheatSec('tidereel', 0, 60);
    expect(tidereel0Sec, 'tidereel 0-tuning Tier-1 + #20 must overheat').toBeGreaterThan(0);
    expect(tidereel0Sec, 'tidereel 0-tuning Tier-1 + #20 must overheat <= 38s').toBeLessThanOrEqual(
      38,
    );

    const tidereel5FinsSec = runOverheatSec('tidereel', 5, 180);
    expect(
      tidereel5FinsSec,
      'tidereel 5x cooling fins Tier-1 + #20 must overheat cleanly (NOT infinite >180s)',
    ).toBeGreaterThan(0);
    expect(tidereel5FinsSec).toBeLessThan(180);

    const mawbore0Sec = runOverheatSec('mawbore', 0, 60);
    expect(mawbore0Sec, 'mawbore 0-tuning Tier-1 + #20 must overheat').toBeGreaterThan(0);
    expect(mawbore0Sec, 'mawbore 0-tuning Tier-1 + #20 must overheat <= 38s').toBeLessThanOrEqual(
      38,
    );
  });

  it('R85-4b: #26 Cryo Inversion Redline blocks #20 killHeatRefund inside/below Cryo Redline (<= redlineMaxRatio) and never pulls heat back into Cryo Redline, while still refunding in hot zone', () => {
    const cryoMinPct = CRYO_LIVE_EFF.lowRedlineMinRatio * 100;
    const cryoMaxPct = CRYO_LIVE_EFF.lowRedlineMaxRatio * 100;

    for (const tid of ['ashrain', 'mawbore', 'ashlance', 'tidereel'] as const) {
      const s = createArenaState(85403, tid, [fragCard], {
        damage: 200,
        pierce: 6,
        projectileSpeed: 40_000,
        maxHeat: 100,
        heatPerShot: 0,
        coolRate: 0,
      });
      expect(applyUpgradeCard(s, 'chassis-cryo-inversion-core', pool)).toBe(true);
      expect(applyUpgradeCard(s, fragCard.id, pool)).toBe(true);

      // Inside Cryo Redline (min, mid, max) & below min -> 0 refund!
      for (const testHeat of [cryoMinPct * 0.5, cryoMinPct, (cryoMinPct + cryoMaxPct) * 0.5, cryoMaxPct]) {
        s.turret.heat = testHeat;
        s.turret.fireCooldown = 0;
        const target = injectAsher(s, { x: TURRET_X, y: 450, hp: 5, maxHp: 5 });
        stepSim(s, { aimX: TURRET_X, aimY: 450, holdFire: true });
        expect(target.hp).toBe(0);
        expect(
          s.turret.heat,
          `${tid} #20 + #26 MUST NOT refund heat at ${testHeat}% (<= ${cryoMaxPct}%)`,
        ).toBeCloseTo(testHeat, 4);
        expect(s.cardMods.mutualFragilityHeatRefundBudgetUsed).toBeUndefined();
      }

      // Just above cryoMaxPct (35.4% -> -1.0 would pull back to 34.4% inside Cryo Redline) -> MUST NOT pull back into Cryo Redline!
      s.turret.heat = cryoMaxPct + 0.4;
      s.turret.fireCooldown = 0;
      const edgeTarget = injectAsher(s, { x: TURRET_X, y: 450, hp: 5, maxHp: 5 });
      stepSim(s, { aimX: TURRET_X, aimY: 450, holdFire: true });
      expect(edgeTarget.hp).toBe(0);
      expect(
        s.turret.heat,
        `${tid} #20 + #26 MUST NOT pull heat from ${cryoMaxPct + 0.4}% back into <= ${cryoMaxPct}% Cryo Redline`,
      ).toBeGreaterThan(cryoMaxPct + 1e-6);

      // Safely in hot zone (60% > 35%) -> refunds full cap cleanly!
      s.cardMods.mutualFragilityHeatRefundBudgetUsed = undefined;
      s.turret.heat = 60;
      s.turret.fireCooldown = 0;
      const hotTarget = injectAsher(s, { x: TURRET_X, y: 450, hp: 5, maxHp: 5 });
      stepSim(s, { aimX: TURRET_X, aimY: 450, holdFire: true });
      expect(hotTarget.hp).toBe(0);
      expect(
        s.turret.heat,
        `${tid} #20 + #26 still refunds ${MUTUAL_FRAGILITY_HEAT_REFUND_CAP_PER_SEC} in hot zone`,
      ).toBeCloseTo(60 - MUTUAL_FRAGILITY_HEAT_REFUND_CAP_PER_SEC, 4);
    }
  });

  it('R85-4c: when #02 kill_heat_vent is active, #20 skips duplicate refund so #02 + #20 matches solo #02 heat cooling bit-for-bit with ZERO cold-start overheat regression', () => {
    expect(KILL_VENT_LIVE_EFF.maxHeatRefundPerSec).toBeGreaterThan(0);

    // Cold-start (startHeat = 0) on ashlance T1 with periodic kills: #02 + #20 MUST match solo #02 overheat tick & shotsFired!
    const sSolo02 = createArenaState(85404, 'ashlance', [fragCard]);
    const sBoth = createArenaState(85404, 'ashlance', [fragCard]);
    expect(applyUpgradeCard(sSolo02, 'chassis-kill-vent', pool)).toBe(true);
    expect(applyUpgradeCard(sBoth, 'chassis-kill-vent', pool)).toBe(true);
    expect(applyUpgradeCard(sBoth, fragCard.id, pool)).toBe(true);

    let soloOhTick = -1;
    let bothOhTick = -1;
    let soloShotsAtOh = -1;
    let bothShotsAtOh = -1;

    for (let t = 0; t < TICK_RATE * 30; t += 1) {
      if (t % 20 === 0) {
        injectAsher(sSolo02, { x: TURRET_X, y: 420, hp: 1, maxHp: 1 });
        injectAsher(sBoth, { x: TURRET_X, y: 420, hp: 1, maxHp: 1 });
      }
      stepSim(sSolo02, { aimX: TURRET_X, aimY: 360, holdFire: true, throttleTier: 1 });
      stepSim(sBoth, { aimX: TURRET_X, aimY: 360, holdFire: true, throttleTier: 1 });

      expect(sBoth.turret.heat).toBeCloseTo(sSolo02.turret.heat, 8);
      expect(sBoth.cardMods.killHeatRefundBudget).toBeCloseTo(
        sSolo02.cardMods.killHeatRefundBudget,
        8,
      );
      expect(sBoth.cardMods.mutualFragilityHeatRefundBudgetUsed).toBeUndefined();

      if (soloOhTick < 0 && sSolo02.turret.overheated) {
        soloOhTick = t;
        soloShotsAtOh = sSolo02.turret.shotsFired;
      }
      if (bothOhTick < 0 && sBoth.turret.overheated) {
        bothOhTick = t;
        bothShotsAtOh = sBoth.turret.shotsFired;
      }
      if (soloOhTick >= 0 && bothOhTick >= 0) {
        break;
      }
    }

    expect(soloOhTick).toBeGreaterThan(0);
    expect(bothOhTick, '#02 + #20 MUST overheat at exact same tick as solo #02 (zero cold-start regression)').toBe(
      soloOhTick,
    );
    expect(bothShotsAtOh).toBe(soloShotsAtOh);
  });
});

describe('Core Slice AX — R85-5 [P2]: triple #07 + #14 + #09 odd-shot total shield multiplier cap <= Math.max(2.25, soloColdTotalShieldMult)', () => {
  const emp14 = makeFieldRepairCard('ax-r85-5-emp14', {
    postHoldEmpowerSec: 1.5,
    postHoldDamageMultiplier: 1.28,
    postHoldArmorShredBonus: 0.15,
  });
  const pool = [...FULL_POOL, emp14];

  const coldDmg = COLD_BORE_LIVE_EFF.coldDamageMultiplier;
  const coldShield = COLD_BORE_LIVE_EFF.coldShieldDamageMultiplier ?? 1;
  const soloColdTotalShieldMult = coldDmg * coldShield;
  const oddDmg = ALT_POLARITY_LIVE_EFF.oddDamageMultiplier;
  const oddShield = ALT_POLARITY_LIVE_EFF.oddShieldDamageMultiplier ?? 1;

  function measureShieldDamage(
    seed: number,
    turretId: TurretId,
    cards: readonly string[],
    customPool: readonly AnyUpgradeCardDef[],
    opts: { empower?: boolean; oddShot?: boolean; heat?: number; unshielded?: boolean } = {},
  ): number {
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
      },
      { maxHp: 100, hp: 70, baseArmorShred: 0 },
    );
    for (const cid of cards) {
      expect(applyUpgradeCard(s, cid, customPool)).toBe(true);
    }
    if (opts.empower) {
      s.cardMods.fieldRepairPostHoldEmpowerTicksLeft = 90;
      s.cardMods.fieldRepairPostHoldVolleysLeft = 6;
    }
    if (opts.heat !== undefined) {
      s.turret.heat = opts.heat;
    }
    if (opts.oddShot === false) {
      s.turret.shotsFired = 1; // even shot
    }
    const target = injectAsher(s, {
      x: TURRET_X,
      y: roadDistToY(240),
      hp: 5_000,
      maxHp: 5_000,
      shield: opts.unshielded ? 0 : 5_000,
      maxShield: opts.unshielded ? 0 : 5_000,
      armor: 0,
      shieldDamageReduction: 0,
    });
    fireSingleVolleyAndDrain(s, TURRET_X, roadDistToY(240));
    return opts.unshielded ? 5_000 - target.hp : 5_000 - target.shield;
  }

  it('R85-5a: ashlance triple #07 + #14 + #09 odd shot caps total shield mult at <= Math.max(2.25, soloColdTotalShieldMult) while solo #07, solo #09, solo #14, pair #07+#09, pair #07+#14, and unshielded HP damage stay 100% unchanged', () => {
    const expectedCap = Math.max(2.25, soloColdTotalShieldMult);

    // Solo #07
    const dmgSolo07 = measureShieldDamage(85501, 'ashlance', ['chassis-cold-bore-chamber'], pool);
    expect(dmgSolo07).toBeCloseTo(100 * soloColdTotalShieldMult, 3);

    // Solo #09 odd
    const dmgSolo09 = measureShieldDamage(
      85502,
      'ashlance',
      ['chassis-alternating-barrels'],
      pool,
    );
    expect(dmgSolo09).toBeCloseTo(100 * oddDmg * oddShield, 3);

    // Solo #14 empowered
    const dmgSolo14 = measureShieldDamage(85503, 'ashlance', [emp14.id], pool, { empower: true });
    expect(dmgSolo14).toBeCloseTo(100 * 1.28, 3);

    // Pair #07 + #09 odd (100% unchanged: 1.49 * 0.88 * min(1.70, 1.45*1.35))
    const dmgPair0709 = measureShieldDamage(
      85504,
      'ashlance',
      ['chassis-cold-bore-chamber', 'chassis-alternating-barrels'],
      pool,
    );
    const expectedPair0709 =
      100 * coldDmg * oddDmg * Math.min(MAX_JOINT_CARD_SHIELD_DAMAGE_MULT, coldShield * oddShield);
    expect(dmgPair0709).toBeCloseTo(expectedPair0709, 3);

    // Pair #07 + #14 (100% unchanged: capped at min(jointDmg * coldShield, max(1.70, soloColdTotalShieldMult)))
    const jointDmg0714 = Math.min(MAX_COLD_BORE_POST_HOLD_DAMAGE_MULT, coldDmg * 1.28);
    const expectedPair0714Mult = Math.min(
      jointDmg0714 * coldShield,
      Math.max(MAX_JOINT_CARD_SHIELD_DAMAGE_MULT, soloColdTotalShieldMult),
    );
    const dmgPair0714 = measureShieldDamage(
      85505,
      'ashlance',
      ['chassis-cold-bore-chamber', emp14.id],
      pool,
      { empower: true },
    );
    expect(dmgPair0714).toBeCloseTo(100 * expectedPair0714Mult, 3);

    // Triple #07 + #14 + #09 ODD shot -> MUST be strictly <= Math.max(2.25, soloColdTotalShieldMult) (NOT 2.4684x!)
    const dmgTripleOdd = measureShieldDamage(
      85506,
      'ashlance',
      ['chassis-cold-bore-chamber', emp14.id, 'chassis-alternating-barrels'],
      pool,
      { empower: true, oddShot: true },
    );
    expect(dmgTripleOdd / 100).toBeLessThanOrEqual(expectedCap + 1e-6);

    // Synthetic high-cold #07 (1.49x dmg, 1.45x shield) guarantees exact 2.25x triple shield cap binding even if live #07 is re-tuned
    const cold149 = makeColdBoreCard('ax-cold-149', {
      coldDamageMultiplier: 1.49,
      coldShieldDamageMultiplier: 1.45,
    });
    const capPool = [...pool, cold149];
    const dmgSynthTripleOdd = measureShieldDamage(
      85516,
      'ashlance',
      [cold149.id, emp14.id, 'chassis-alternating-barrels'],
      capPool,
      { empower: true, oddShot: true },
    );
    expect(dmgSynthTripleOdd).toBeCloseTo(100 * 2.25, 3);

    // Triple #07 + #14 + #09 unshielded HP damage on odd shot stays untouched (min(1.65, coldDmg*1.28) * oddDmg)
    const dmgTripleHp = measureShieldDamage(
      85507,
      'ashlance',
      ['chassis-cold-bore-chamber', emp14.id, 'chassis-alternating-barrels'],
      pool,
      { empower: true, oddShot: true, unshielded: true },
    );
    expect(dmgTripleHp).toBeCloseTo(100 * jointDmg0714 * oddDmg, 3);

    // Triple #07 + #14 + #09 EVEN shot stays untouched (no oddShieldDamageMult)
    const dmgTripleEven = measureShieldDamage(
      85508,
      'ashlance',
      ['chassis-cold-bore-chamber', emp14.id, 'chassis-alternating-barrels'],
      pool,
      { empower: true, oddShot: false },
    );
    const expectedEven = 100 * ALT_POLARITY_LIVE_EFF.evenDamageMultiplier * expectedPair0714Mult;
    expect(dmgTripleEven).toBeCloseTo(expectedEven, 3);
  });

  it('R85-5b: handles synthetic high soloColdTotalShieldMult (>2.25) without nerfing solo #07, handles high oddDamageMult, and maintains mid-flight JSON round-trip determinism', () => {
    // 1. High soloColdTotalShieldMult = 1.6 * 1.5 = 2.40 > 2.25 -> cap becomes 2.40
    const hiCold = makeColdBoreCard('ax-hi-cold', {
      coldDamageMultiplier: 1.6,
      coldShieldDamageMultiplier: 1.5,
    });
    const hiPool = [...pool, hiCold];
    const dmgHiTriple = measureShieldDamage(
      85510,
      'ashlance',
      [hiCold.id, emp14.id, 'chassis-alternating-barrels'],
      hiPool,
      { empower: true, oddShot: true },
    );
    expect(dmgHiTriple).toBeCloseTo(100 * 2.4, 3);

    // 2. High oddDamageMult = 1.20 where desiredCardShieldMult < oddShield (1.35) -> still caps cleanly at 2.25!
    const hiOdd = makeAlternatingCard('ax-hi-odd', {
      oddDamageMultiplier: 1.2,
      oddShieldDamageMultiplier: 1.35,
    });
    const cold149Odd = makeColdBoreCard('ax-cold-149-odd', {
      coldDamageMultiplier: 1.49,
      coldShieldDamageMultiplier: 1.45,
    });
    const oddPool = [...pool, hiOdd, cold149Odd];
    const dmgHiOddTriple = measureShieldDamage(
      85511,
      'ashlance',
      ['chassis-cold-bore-chamber', emp14.id, hiOdd.id],
      oddPool,
      { empower: true, oddShot: true },
    );
    expect(dmgHiOddTriple / 100).toBeLessThanOrEqual(Math.max(2.25, soloColdTotalShieldMult) + 1e-6);
    const dmgHiOddSynth = measureShieldDamage(
      85517,
      'ashlance',
      [cold149Odd.id, emp14.id, hiOdd.id],
      oddPool,
      { empower: true, oddShot: true },
    );
    expect(dmgHiOddSynth).toBeCloseTo(100 * 2.25, 3);

    // 3. Mid-flight JSON round-trip determinism on triple #07 + #14 + #09 projectile
    const sLive = createArenaState(
      85512,
      'ashlance',
      [emp14],
      { damage: 100, projectileCount: 1, projectileSpeed: 600, pierce: 0, heatPerShot: 0, coolRate: 0 },
      { maxHp: 100, hp: 70, baseArmorShred: 0 },
    );
    expect(applyUpgradeCard(sLive, 'chassis-cold-bore-chamber', pool)).toBe(true);
    expect(applyUpgradeCard(sLive, emp14.id, pool)).toBe(true);
    expect(applyUpgradeCard(sLive, 'chassis-alternating-barrels', pool)).toBe(true);
    sLive.cardMods.fieldRepairPostHoldEmpowerTicksLeft = 90;
    sLive.cardMods.fieldRepairPostHoldVolleysLeft = 6;
    const tgt = injectAsher(sLive, {
      x: TURRET_X,
      y: roadDistToY(320),
      hp: 5_000,
      maxHp: 5_000,
      shield: 5_000,
      maxShield: 5_000,
      armor: 0,
      shieldDamageReduction: 0,
    });
    stepSim(sLive, { aimX: TURRET_X, aimY: roadDistToY(320), holdFire: true });
    expect(sLive.projectiles.length).toBe(1);
    const sClone = JSON.parse(JSON.stringify(sLive)) as SimState;
    expect(hashSimState(sClone)).toBe(hashSimState(sLive));
    for (let t = 0; t < 40; t += 1) {
      stepSim(sLive, { aimX: TURRET_X, aimY: roadDistToY(320), holdFire: false });
      stepSim(sClone, { aimX: TURRET_X, aimY: roadDistToY(320), holdFire: false });
      expect(hashSimState(sClone)).toBe(hashSimState(sLive));
    }
    expect(5_000 - tgt.shield).toBeCloseTo(100 * Math.max(2.25, soloColdTotalShieldMult), 3);
  });

  it('R85-R1 [AX-R1-1 & AX-R1-2]: #02 skip checks state.killHeatRefund (not optional maxHeatRefundPerSec) AND fieldRepairPostHoldMaxVolleys=0 preserves hash/runtime parity with undefined', () => {
    // 1. [AX-R1-1] Synthetic #02 with heatRefund=5.8 & omitted maxHeatRefundPerSec -> #20 MUST skip!
    const baseKv = CARD_BY_ID['chassis-kill-vent']!;
    const kvUncapped: UpgradeCardDef = {
      ...baseKv,
      id: 'ax-r1-kv-uncapped',
      ruleHook: {
        ...baseKv.ruleHook,
        effects: [
          {
            kind: 'kill_heat_vent',
            heatRefund: 5.8,
            overheatLockCutSec: 0,
            passiveCoolMultiplier: 1,
          },
        ],
      },
    };
    const kvZeroRefund: UpgradeCardDef = {
      ...baseKv,
      id: 'ax-r1-kv-zero',
      ruleHook: {
        ...baseKv.ruleHook,
        effects: [
          {
            kind: 'kill_heat_vent',
            heatRefund: 0,
            maxHeatRefundPerSec: 9.2,
            overheatLockCutSec: 0,
            passiveCoolMultiplier: 1,
          },
        ],
      },
    };
    const frag1 = makeFragilityCard('ax-r1-frag', { killHeatRefund: 1.0 });
    const r1Pool = [...FULL_POOL, kvUncapped, kvZeroRefund, frag1];

    const sUncapped = createArenaState(85601, 'ashlance', [kvUncapped, frag1], {
      damage: 200,
      pierce: 2,
      projectileSpeed: 40_000,
      maxHeat: 100,
      heatPerShot: 0,
      coolRate: 0,
    });
    expect(applyUpgradeCard(sUncapped, kvUncapped.id, r1Pool)).toBe(true);
    expect(applyUpgradeCard(sUncapped, frag1.id, r1Pool)).toBe(true);
    sUncapped.turret.heat = 60;
    injectAsher(sUncapped, { x: TURRET_X, y: 450, hp: 5, maxHp: 5 });
    stepSim(sUncapped, { aimX: TURRET_X, aimY: 450, holdFire: true });
    expect(sUncapped.turret.heat).toBeCloseTo(54.2, 4);
    expect(sUncapped.cardMods.mutualFragilityHeatRefundBudgetUsed).toBeUndefined();

    // 2. [AX-R1-1] Synthetic #02 with heatRefund=0 & maxHeatRefundPerSec=9.2 -> #20 MUST NOT skip!
    const sZeroKv = createArenaState(85602, 'ashlance', [kvZeroRefund, frag1], {
      damage: 200,
      pierce: 2,
      projectileSpeed: 40_000,
      maxHeat: 100,
      heatPerShot: 0,
      coolRate: 0,
    });
    expect(applyUpgradeCard(sZeroKv, kvZeroRefund.id, r1Pool)).toBe(true);
    expect(applyUpgradeCard(sZeroKv, frag1.id, r1Pool)).toBe(true);
    sZeroKv.turret.heat = 60;
    injectAsher(sZeroKv, { x: TURRET_X, y: 450, hp: 5, maxHp: 5 });
    stepSim(sZeroKv, { aimX: TURRET_X, aimY: 450, holdFire: true });
    expect(sZeroKv.turret.heat).toBeCloseTo(60 - MUTUAL_FRAGILITY_HEAT_REFUND_CAP_PER_SEC, 4);
    expect(sZeroKv.cardMods.mutualFragilityHeatRefundBudgetUsed).toBeCloseTo(
      MUTUAL_FRAGILITY_HEAT_REFUND_CAP_PER_SEC,
      4,
    );

    // 3. [AX-R1-2] fieldRepairPostHoldMaxVolleys = 0 vs undefined MUST have identical hash AND identical runtime!
    const sUndef = createArenaState(85603, 'ashrain', [emp14], {
      damage: 100,
      heatPerShot: 0,
      coolRate: 0,
    });
    const sZero = createArenaState(85603, 'ashrain', [emp14], {
      damage: 100,
      heatPerShot: 0,
      coolRate: 0,
    });
    expect(applyUpgradeCard(sUndef, emp14.id, pool)).toBe(true);
    expect(applyUpgradeCard(sZero, emp14.id, pool)).toBe(true);
    sUndef.cardMods.fieldRepairPostHoldMaxVolleys = undefined;
    sZero.cardMods.fieldRepairPostHoldMaxVolleys = 0;
    sUndef.cardMods.fieldRepairPostHoldEmpowerTicksLeft = 90;
    sZero.cardMods.fieldRepairPostHoldEmpowerTicksLeft = 90;
    sUndef.cardMods.fieldRepairPostHoldVolleysLeft = undefined;
    sZero.cardMods.fieldRepairPostHoldVolleysLeft = undefined;
    expect(hashSimState(sZero)).toBe(hashSimState(sUndef));
    stepSim(sUndef, { aimX: TURRET_X, aimY: 200, holdFire: true });
    stepSim(sZero, { aimX: TURRET_X, aimY: 200, holdFire: true });
    expect(sZero.cardMods.fieldRepairPostHoldVolleysLeft).toBe(
      sUndef.cardMods.fieldRepairPostHoldVolleysLeft,
    );
    expect(sZero.cardMods.fieldRepairPostHoldEmpowerTicksLeft).toBe(
      sUndef.cardMods.fieldRepairPostHoldEmpowerTicksLeft,
    );
    expect(hashSimState(sZero)).toBe(hashSimState(sUndef));
  });
});
