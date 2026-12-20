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
import type { CardEffect, TurretId, UpgradeCardDef } from '../src/data/types.ts';
import {
  ARMOR_MITIGATION_SCALE,
  DEFAULT_ASHER_SPEC,
  MAX_JOINT_CARD_SHIELD_DAMAGE_MULT,
  MUTUAL_FRAGILITY_HEAT_REFUND_CAP_PER_SEC,
  ROAD_TO_WORLD_SCALE,
  TICK_RATE,
  TURRET_X,
  TURRET_Y,
  applyUpgradeCard,
  beginTide,
  createDefaultCardModifiers,
  createSimState,
  hashSimState,
  stepSim,
  turretDefToCreateSimOptions,
  type Asher,
  type DeployableEntity,
  type HitEvent,
  type SimInput,
  type SimState,
  type SlagMineDetonateEvent,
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
const REDLINE_GOV_LIVE_EFF = getEffect(
  ALL_UPGRADE_CARDS.find((c) => c.id === 'chassis-redline-governor')!,
  'redline_governor_valve',
);

function makeEmptyTideProvider(): (tide: number) => TideConfig {
  return (tide: number) => ({
    tide,
    name: `Slice AU Arena ${tide}`,
    isBossTide: false,
    intermissionTicks: 0,
    groups: [],
  });
}

function roadDistToY(distRoad: number): number {
  return TURRET_Y - distRoad * ROAD_TO_WORLD_SCALE;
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
      ruleChangeSummary: 'Synthetic hold_fire_field_repair card for Core Slice AU.',
      playstyleShift: 'Unified ready-to-fire hold repair and post-hold empower.',
      tradeoffSummary: 'Reduced tide-clear repair.',
      effects: [effect],
    },
    draftPolicy: {
      minTide: 1,
      maxStacks: overrides.maxStacks ?? 2,
      powerBudget: 5,
    },
  };
}

function makeFragilityCard(
  id: string,
  overrides: {
    enemyHpMultiplier?: number;
    incomingDamageMultiplier?: number;
    enemySpeedMultiplier?: number;
    killHeatRefund?: number;
    maxStacks?: number;
  } = {},
): UpgradeCardDef {
  const effect: CardEffect = {
    kind: 'mutual_fragility_pact',
    enemyHpMultiplier: overrides.enemyHpMultiplier ?? GLASS_BOUNTY_LIVE_EFF.enemyHpMultiplier,
    incomingDamageMultiplier:
      overrides.incomingDamageMultiplier ?? GLASS_BOUNTY_LIVE_EFF.incomingDamageMultiplier,
    enemySpeedMultiplier:
      overrides.enemySpeedMultiplier ?? GLASS_BOUNTY_LIVE_EFF.enemySpeedMultiplier,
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
      ruleChangeSummary: 'Synthetic mutual_fragility_pact card for Core Slice AU.',
      playstyleShift: 'Fragile high-tempo combat with bounded kill heat refund.',
      tradeoffSummary: 'Higher incoming damage and faster enemies.',
      effects: [effect],
    },
    draftPolicy: {
      minTide: 1,
      maxStacks: overrides.maxStacks ?? 2,
      powerBudget: 6,
    },
  };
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
    maxStacks?: number;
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
      ruleChangeSummary: 'Synthetic cold_bore_burst card for Core Slice AU.',
      playstyleShift: 'Cold-bore shots gain burst damage, shield damage, shred, and optional pierce.',
      tradeoffSummary: 'Hot-barrel penalty and slower passive cooling.',
      effects: [effect],
    },
    draftPolicy: {
      minTide: 1,
      maxStacks: overrides.maxStacks ?? 2,
      powerBudget: 6,
    },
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
  const maxHp = overrides.maxHp ?? overrides.hp ?? 2_000;
  const maxShield = overrides.maxShield ?? overrides.shield ?? 0;
  const asher: Asher = {
    id,
    kind: overrides.kind ?? DEFAULT_ASHER_SPEC.id,
    name: overrides.name ?? 'SliceAUTarget',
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

function makeSlagMine(
  id: number,
  x: number,
  y: number,
  armingCountdownTicks: number,
  createdAtTick = -5,
): DeployableEntity {
  return {
    id,
    kind: 'slag_mine_stake',
    x,
    y,
    radius: 14,
    permanent: false,
    remainingTicks: 1080,
    maxTicks: 1080,
    actionCooldownTicks: armingCountdownTicks,
    relayCooldownTicks: 0,
    hp: 0,
    maxHp: 0,
    createdAtTick,
    side: 0,
  };
}

function setupHoverBlade(
  seed: number,
  pierce: number,
  cards: readonly string[],
  hoverAimY = 300,
): { state: SimState; bx: number; by: number; hoverRadius: number } {
  const s = createArenaState(
    seed,
    'tidereel',
    [],
    { pierce, damage: 100, heatPerShot: 0, coolRate: 0, blastRadius: 48 },
  );
  for (const id of cards) {
    expect(applyUpgradeCard(s, id, FULL_POOL)).toBe(true);
  }
  s.turret.fireCooldown = 0;
  for (let t = 0; t < 120; t += 1) {
    stepSim(s, { aimX: TURRET_X, aimY: hoverAimY, holdFire: t === 0, throttleTier: 1 });
    const p = s.projectiles[0];
    if (p?.bladePhase === 'hover') {
      const hoverRadius = Math.max(p.radius, p.blastRadius ?? 0);
      return { state: s, bx: p.x, by: p.y, hoverRadius };
    }
  }
  throw new Error('tidereel blade did not reach hover phase within 120 ticks');
}

describe('Core Slice AU — Suite 1: R160-1 [P1] returning_blade hover unified radial distSq ordering with shielded tower-shield & in-range deployable', () => {
  it('R160-1a (pierce=0): closer unshielded Enemy B (dist=10) beats farther #57 mine (dist=50) and farther shielded slag-aegis Enemy A (dist=65, larger y)', () => {
    const { state, bx, by, hoverRadius } = setupHoverBlade(
      16001,
      0,
      ['ballistics-slag-mine-stake'],
      300,
    );
    expect(hoverRadius).toBeGreaterThanOrEqual(48);

    // Enemy A: shielded slag-aegis at (bx, by+65) -> larger y (Front in Front-to-Back!) but dist=65 (farther than mine=50 and B=10)
    const enemyA = injectAsher(state, {
      kind: 'slag-aegis',
      archetype: 'armored',
      x: bx,
      y: by + 65,
      radius: 24,
      hp: 1_000,
      maxHp: 1_000,
      shield: 300,
      maxShield: 300,
      shieldBlocksPierce: true,
    });
    // Enemy B: unshielded at (bx+10, by) -> smaller y than A, but dist=10 (strictly closest!)
    const enemyB = injectAsher(state, {
      x: bx + 10,
      y: by,
      radius: 14,
      hp: 1_000,
      maxHp: 1_000,
    });
    // Armed #57 slag_mine_stake at (bx-50, by) -> dist=50 (strictly between B=10 and A=65; hoverRadius+14 = 62 >= 50)
    const mine = makeSlagMine(9601, bx - 50, by, 1, state.tick - 5);
    state.deployables.push(mine);

    const evs = stepSim(state, { aimX: TURRET_X, aimY: 300, holdFire: false });
    const hitsB = evs.filter((e): e is HitEvent => e.type === 'hit' && e.targetId === enemyB.id);
    const hitsA = evs.filter((e): e is HitEvent => e.type === 'hit' && e.targetId === enemyA.id);
    const mineDets = evs.filter(
      (e): e is SlagMineDetonateEvent => e.type === 'slag_mine_detonate',
    );

    expect(hitsB.length, 'closest Enemy B (dist=10) MUST be hit first').toBe(1);
    expect(enemyB.hp).toBeLessThan(1_000);
    expect(
      mineDets.length,
      'farther #57 mine (dist=50) MUST NOT detonate after closer Enemy B consumed pierce=0',
    ).toBe(0);
    expect(state.deployables.some((d) => d.id === 9601)).toBe(true);
    expect(hitsA.length, 'farther Enemy A (dist=65) must NOT be hit').toBe(0);
    expect(enemyA.shield).toBe(300);
    expect(state.projectiles[0]!.pierceLeft).toBe(-1);
  });

  it('R160-1b (pierce=1): exact radial order hits Enemy B (dist=10) first, detonates #57 mine (dist=50) second, and skips farther shielded Enemy A (dist=65)', () => {
    const { state, bx, by } = setupHoverBlade(16002, 1, ['ballistics-slag-mine-stake'], 300);
    const enemyA = injectAsher(state, {
      kind: 'slag-aegis',
      archetype: 'armored',
      x: bx,
      y: by + 65,
      radius: 24,
      hp: 1_000,
      maxHp: 1_000,
      shield: 300,
      maxShield: 300,
      shieldBlocksPierce: true,
    });
    const enemyB = injectAsher(state, {
      x: bx + 10,
      y: by,
      radius: 14,
      hp: 1_000,
      maxHp: 1_000,
    });
    state.deployables.push(makeSlagMine(9602, bx - 50, by, 1, state.tick - 5));

    const evs = stepSim(state, { aimX: TURRET_X, aimY: 300, holdFire: false });
    const hitBIdx = evs.findIndex((e) => e.type === 'hit' && e.targetId === enemyB.id);
    const detIdx = evs.findIndex((e) => e.type === 'slag_mine_detonate');
    const postDetDirectHitA = evs
      .slice(detIdx + 1)
      .filter((e): e is HitEvent => e.type === 'hit' && e.targetId === enemyA.id);

    expect(hitBIdx, 'Enemy B (dist=10) hit first').toBeGreaterThanOrEqual(0);
    expect(detIdx, '#57 mine (dist=50) detonates AFTER Enemy B').toBeGreaterThan(hitBIdx);
    expect(postDetDirectHitA.length, 'Enemy A (dist=65) not directly hit after mine consumed pierce').toBe(0);
    expect(state.projectiles[0]!.pierceLeft).toBe(-1);
  });

  it('R160-1c (post-hit displacement re-sort with co-present shielded slag-aegis): #40 shatter cone pushing E2 farther than E3 & #57 STILL re-sorts remaining targets by live distSq', () => {
    const { state, bx, by } = setupHoverBlade(
      16003,
      1,
      ['ballistics-shatter-breach-charge', 'ballistics-slag-mine-stake'],
      300,
    );
    const e1 = injectAsher(state, {
      x: bx,
      y: by - 5,
      hp: 1_000,
      maxHp: 1_000,
      shield: 10,
      maxShield: 10,
      shieldBlocksPierce: false,
      radius: 14,
      kbResist: 1,
    });
    const e2 = injectAsher(state, {
      x: bx,
      y: by - 12,
      hp: 1_000,
      maxHp: 1_000,
      radius: 14,
      kbResist: 0.5,
    });
    const e3 = injectAsher(state, {
      x: bx + 20,
      y: by,
      hp: 1_000,
      maxHp: 1_000,
      radius: 14,
      kbResist: 1,
    });
    // Co-present distant shielded slag-aegis sets hasShieldPierceBlocker = true!
    injectAsher(state, {
      kind: 'slag-aegis',
      archetype: 'armored',
      x: bx,
      y: by + 58,
      radius: 24,
      hp: 1_000,
      maxHp: 1_000,
      shield: 300,
      maxShield: 300,
      shieldBlocksPierce: true,
      kbResist: 1,
    });
    state.deployables.push(makeSlagMine(9603, bx - 28, by, 1, state.tick - 5));

    const evs = stepSim(state, { aimX: TURRET_X, aimY: 300, holdFire: false });
    expect(Math.hypot(e2.x - bx, e2.y - by)).toBeGreaterThan(28);
    expect(evs.some((e) => e.type === 'hit' && e.targetId === e1.id)).toBe(true);
    expect(
      evs.some((e) => e.type === 'hit' && e.targetId === e3.id),
      'closer E3 (20px) MUST be hit before farther #57 mine (28px) even when a shielded slag-aegis is in hover range',
    ).toBe(true);
    expect(
      evs.filter((e) => e.type === 'slag_mine_detonate').length,
      'pierce=1 spent on E1 (5px) and E3 (20px) must NOT detonate farther #57 mine (28px)',
    ).toBe(0);
  });

  it('R160-1d (tower shield closest + no-deployable parity): closer shielded slag-aegis blocks pierce before farther Enemy B & mine, while no-deployable hover keeps Front-to-Back', () => {
    // 1. Closest shielded slag-aegis (dist=8) blocks pierce before Enemy B (dist=22) & #57 mine (dist=50)
    const { state, bx, by } = setupHoverBlade(16004, 2, ['ballistics-slag-mine-stake'], 300);
    const closeAegis = injectAsher(state, {
      kind: 'slag-aegis',
      archetype: 'armored',
      x: bx,
      y: by - 8,
      radius: 22,
      hp: 1_000,
      maxHp: 1_000,
      shield: 300,
      maxShield: 300,
      shieldBlocksPierce: true,
    });
    const farB = injectAsher(state, {
      x: bx + 22,
      y: by,
      radius: 14,
      hp: 1_000,
      maxHp: 1_000,
    });
    state.deployables.push(makeSlagMine(9604, bx - 50, by, 1, state.tick - 5));
    const evs = stepSim(state, { aimX: TURRET_X, aimY: 300, holdFire: false });
    expect(closeAegis.shield).toBeLessThan(300);
    expect(farB.hp).toBe(1_000);
    expect(evs.filter((e) => e.type === 'slag_mine_detonate').length).toBe(0);

    // 2. When NO deployable is in range, Front-to-Back (larger y) still visits front slag-aegis before closer-radial rear dragger
    const { state: sNoDep, bx: bx2, by: by2 } = setupHoverBlade(16005, 2, [], 300);
    const frontAegis = injectAsher(sNoDep, {
      kind: 'slag-aegis',
      archetype: 'armored',
      x: bx2,
      y: by2 + 30,
      radius: 22,
      hp: 1_000,
      maxHp: 1_000,
      shield: 300,
      maxShield: 300,
      shieldBlocksPierce: true,
    });
    const rearDragger = injectAsher(sNoDep, {
      x: bx2 + 6,
      y: by2,
      radius: 14,
      hp: 1_000,
      maxHp: 1_000,
    });
    stepSim(sNoDep, { aimX: TURRET_X, aimY: 300, holdFire: false });
    expect(frontAegis.shield).toBeLessThan(300);
    expect(rearDragger.hp, 'without in-range deployables, Front-to-Back order stays 100% intact').toBe(1_000);
  });
});

describe('Core Slice AU — Suite 2: @tide-sys R83-1 [P1] #14 hold_fire_field_repair unified weaponReadyToFire gate', () => {
  const empowerCard = makeFieldRepairCard('au-fr-empower', {
    postHoldEmpowerSec: 1.5,
    postHoldDamageMultiplier: 1.28,
    postHoldArmorShredBonus: 0.15,
  });
  const baseCard = makeFieldRepairCard('au-fr-base');
  const pool = [...FULL_POOL, empowerCard, baseCard];

  it('R83-1a: cinderlob T0 missing 10 HP stops firing for 3.0s — consumes 0 HP during reload cooldown and cleanly arms empower after ~1.50 HP of ready hold', () => {
    const cinderMaxHp = TURRET_BY_ID.cinderlob.hull.maxHp;
    const startHp = cinderMaxHp - 10;
    const s = createArenaState(
      83101,
      'cinderlob',
      [empowerCard],
      { heatPerShot: 0, coolRate: 0 },
      { maxHp: cinderMaxHp, hp: startHp },
    );
    expect(applyUpgradeCard(s, empowerCard.id, pool)).toBe(true);
    const aimY = roadDistToY(240);
    injectAsher(s, { x: TURRET_X, y: aimY, hp: 50_000, maxHp: 50_000 });

    // Fire 1 shot at Tier 0 -> enters long reload cooldown (~1.33s / ~80 ticks)
    stepSim(s, { aimX: TURRET_X, aimY, holdFire: true, throttleTier: 0 });
    expect(s.turret.shotsFired).toBe(1);
    expect(s.turret.fireCooldown).toBeGreaterThan(1.0);

    let reloadTicks = 0;
    let armedTick = -1;
    let usedAtArm = -1;
    let hpAtArm = -1;

    // Stop firing for 3.0s (180 ticks) in Tier 0
    for (let t = 1; t <= 180; t += 1) {
      const willStillBeReloading = s.turret.fireCooldown > 1 / TICK_RATE + 1e-9;
      stepSim(s, { aimX: TURRET_X, aimY, holdFire: false, throttleTier: 0 });
      if (willStillBeReloading) {
        reloadTicks += 1;
        expect(s.cardMods.fieldRepairHoldTicks, `reload tick ${t}: holdTicks must stay 0`).toBe(0);
        expect(s.hp, `reload tick ${t}: must NOT heal during reload cooldown`).toBe(startHp);
        expect(s.cardMods.fieldRepairUsedInTide, `reload tick ${t}: must consume 0 tide repair budget`).toBe(0);
      }
      if (armedTick < 0 && s.cardMods.fieldRepairRepairedDuringCurrentHold === true) {
        armedTick = t;
        usedAtArm = s.cardMods.fieldRepairUsedInTide;
        hpAtArm = s.hp;
      }
    }

    expect(reloadTicks).toBeGreaterThan(60);
    expect(armedTick, 'cinderlob T0 missing 10 HP MUST cleanly arm within 3.0s hold').toBeGreaterThan(0);
    expect(usedAtArm, 'must arm right at >= 1.50 HP, NOT after burning ~10.54 HP').toBeGreaterThanOrEqual(1.5);
    expect(usedAtArm, 'must NOT waste extra repair budget before arming').toBeLessThan(2.0);
    expect(hpAtArm - startHp).toBeCloseTo(usedAtArm, 2);
    expect(s.cardMods.fieldRepairRepairedDuringCurrentHold).toBe(true);
    expect(s.cardMods.fieldRepairPostHoldReadyTicks).toBe(s.cardMods.fieldRepairHoldTicks);

    // Even if holding until full HP (10 HP healed to maxHp), armed remains true!
    for (let t = 0; t < 120 && s.hp < s.maxHp; t += 1) {
      stepSim(s, { aimX: TURRET_X, aimY, holdFire: false, throttleTier: 0 });
    }
    expect(s.hp).toBe(cinderMaxHp);
    expect(s.cardMods.fieldRepairRepairedDuringCurrentHold).toBe(true);
  });

  it('R83-1b: reload-cooldown feathering yields 0 holdTicks, 0 healing, and 0 empower on empowered #14, while base CORE20 #14 preserves exact canonical holdDelaySec = 0.50s weld timing (and empowered #14 caps ashrain <= 6 volleys)', () => {
    const scenarios: ReadonlyArray<{
      readonly label: string;
      readonly turretId: TurretId;
      readonly tier: 0 | 1;
      readonly withChargeCap: boolean;
    }> = [
      { label: 'cinderlob T0', turretId: 'cinderlob', tier: 0, withChargeCap: false },
      { label: 'cinderlob T1', turretId: 'cinderlob', tier: 1, withChargeCap: false },
      { label: 'ashlance T0', turretId: 'ashlance', tier: 0, withChargeCap: false },
      { label: 'mawbore+#08 T1', turretId: 'mawbore', tier: 1, withChargeCap: true },
    ];

    for (const sc of scenarios) {
      const sEmp = createArenaState(
        83102,
        sc.turretId,
        [empowerCard],
        { heatPerShot: 0, coolRate: 0 },
        { maxHp: 100, hp: 60 },
      );
      const sBase = createArenaState(
        83102,
        sc.turretId,
        [baseCard],
        { heatPerShot: 0, coolRate: 0 },
        { maxHp: 100, hp: 60 },
      );
      if (sc.withChargeCap) {
        expect(applyUpgradeCard(sEmp, 'chassis-charge-capacitor', pool)).toBe(true);
        expect(applyUpgradeCard(sBase, 'chassis-charge-capacitor', pool)).toBe(true);
      }
      expect(applyUpgradeCard(sEmp, empowerCard.id, pool)).toBe(true);
      expect(applyUpgradeCard(sBase, baseCard.id, pool)).toBe(true);

      const aimY = roadDistToY(180);
      injectAsher(sEmp, { x: TURRET_X, y: aimY, hp: 50_000, maxHp: 50_000 });
      injectAsher(sBase, { x: TURRET_X, y: aimY, hp: 50_000, maxHp: 50_000 });

      let holdTicksPeakEmp = 0;
      let holdTicksPeakBase = 0;
      for (let t = 0; t < 260; t += 1) {
        const willBeReady = sEmp.turret.fireCooldown <= 1 / TICK_RATE + 1e-9;
        const inp: SimInput = { aimX: TURRET_X, aimY, holdFire: willBeReady, throttleTier: sc.tier };
        stepSim(sEmp, inp);
        stepSim(sBase, inp);
        holdTicksPeakEmp = Math.max(holdTicksPeakEmp, sEmp.cardMods.fieldRepairHoldTicks);
        holdTicksPeakBase = Math.max(holdTicksPeakBase, sBase.cardMods.fieldRepairHoldTicks);
      }

      expect(sEmp.turret.shotsFired).toBeGreaterThanOrEqual(4);
      expect(holdTicksPeakEmp, `${sc.label} empowered feathering -> 0 holdTicks`).toBe(0);
      expect(sEmp.hp, `${sc.label} empowered feathering -> 0 reload healing`).toBe(60);
      expect(sEmp.cardMods.fieldRepairRepairedDuringCurrentHold).toBeUndefined();
      expect(sEmp.cardMods.fieldRepairPostHoldEmpowerTicksLeft).toBeUndefined();
      expect(sEmp.cardMods.fieldRepairPostHoldVolleysLeft).toBeUndefined();
      // Base CORE20 #14 preserves exact canonical holdDelaySec = 0.50s weld timing (zero CORE20 regression!)
      expect(holdTicksPeakBase, `${sc.label} base #14 counts canonical holdTicks`).toBeGreaterThan(0);
      if (sc.label === 'cinderlob T0') {
        expect(sBase.hp, 'cinderlob T0 base #14 heals during >0.50s pause').toBeGreaterThan(60);
      }
      expect(sBase.cardMods.fieldRepairPostHoldMaxVolleys).toBeUndefined();
      expect(sBase.cardMods.fieldRepairPostHoldEmpowerTicksLeft).toBeUndefined();
    }

    // [R85-3] Empowered #14 caps high-ROF ashrain strictly to <= 6 empowered volleys per activation!
    const sRain = createArenaState(
      83104,
      'ashrain',
      [empowerCard],
      { damage: 100, projectileCount: 1, projectileSpeed: 40_000, pierce: 0, heatPerShot: 0, coolRate: 0 },
      { maxHp: 100, hp: 70, baseArmorShred: 0 },
    );
    expect(applyUpgradeCard(sRain, empowerCard.id, pool)).toBe(true);
    const rainTarget = injectAsher(sRain, { x: TURRET_X, y: roadDistToY(240), hp: 50_000, maxHp: 50_000 });
    for (let t = 0; t < 45; t += 1) {
      stepSim(sRain, { aimX: TURRET_X, aimY: roadDistToY(240), holdFire: false });
    }
    let empoweredShots = 0;
    let totalShots = 0;
    for (let t = 0; t < 90; t += 1) {
      const prevShots = sRain.turret.shotsFired;
      const hpBefore = rainTarget.hp;
      stepSim(sRain, { aimX: TURRET_X, aimY: roadDistToY(240), holdFire: true, throttleTier: 1 });
      if (sRain.turret.shotsFired > prevShots) {
        totalShots += 1;
        if (hpBefore - rainTarget.hp > 110) empoweredShots += 1;
      }
    }
    expect(totalShots).toBeGreaterThanOrEqual(10);
    expect(empoweredShots, 'ashrain empowered #14 MUST cap at strictly 6 volleys').toBe(6);
  });

  it('R83-1c: mid-reload and mid-ready-hold JSON round-trip preserves exact bit-identical hashes across arming and resumed fire', () => {
    const sLive = createArenaState(
      83103,
      'cinderlob',
      [empowerCard],
      { heatPerShot: 0, coolRate: 0 },
      { maxHp: 124, hp: 114 },
    );
    expect(applyUpgradeCard(sLive, empowerCard.id, pool)).toBe(true);
    const aimY = roadDistToY(240);
    injectAsher(sLive, { x: TURRET_X, y: aimY, hp: 50_000, maxHp: 50_000 });

    stepSim(sLive, { aimX: TURRET_X, aimY, holdFire: true, throttleTier: 0 });
    for (let t = 0; t < 40; t += 1) {
      stepSim(sLive, { aimX: TURRET_X, aimY, holdFire: false, throttleTier: 0 });
    }
    expect(sLive.cardMods.fieldRepairHoldTicks).toBe(0);
    const sClone = JSON.parse(JSON.stringify(sLive)) as SimState;
    expect(hashSimState(sClone)).toBe(hashSimState(sLive));

    for (let t = 0; t < 160; t += 1) {
      const inp: SimInput = { aimX: TURRET_X, aimY, holdFire: t === 155, throttleTier: 0 };
      stepSim(sLive, inp);
      stepSim(sClone, inp);
      expect(hashSimState(sClone)).toBe(hashSimState(sLive));
    }
    expect(sLive.cardMods.fieldRepairPostHoldEmpowerTicksLeft).toBeGreaterThan(0);
  });
});

describe('Core Slice AU — Suite 3: @tide-sys R83-2/R85-4 [P1] #20 mutual_fragility_pact <= 1.0/s cap, #02 non-regression skip, and #22/#26 redline lock guards', () => {
  it('R83-2a: clamps killHeatRefund to [0, 1.0], caps sliding bucket strictly at <= 1.0/s, and makes coldest legal turret tidereel overheat <= 38s at 4 kills/sec', () => {
    const overCard = makeFragilityCard('au-frag-over', { killHeatRefund: 6 });
    const sOver = createArenaState(83201, 'tidereel', [overCard]);
    expect(applyUpgradeCard(sOver, overCard.id, [...FULL_POOL, overCard])).toBe(true);
    expect(sOver.cardMods.mutualFragilityKillHeatRefund).toBe(
      MUTUAL_FRAGILITY_HEAT_REFUND_CAP_PER_SEC,
    );

    // Commutative additive stacking clamped to MUTUAL_FRAGILITY_HEAT_REFUND_CAP_PER_SEC
    const cA = makeFragilityCard('au-frag-a', { killHeatRefund: 0.6 });
    const cB = makeFragilityCard('au-frag-b', { killHeatRefund: 0.7 });
    const sAB = createArenaState(83202, 'ashrain', [cA, cB]);
    const sBA = createArenaState(83202, 'ashrain', [cA, cB]);
    expect(applyUpgradeCard(sAB, cA.id, [...FULL_POOL, cA, cB])).toBe(true);
    expect(applyUpgradeCard(sAB, cB.id, [...FULL_POOL, cA, cB])).toBe(true);
    expect(applyUpgradeCard(sBA, cB.id, [...FULL_POOL, cA, cB])).toBe(true);
    expect(applyUpgradeCard(sBA, cA.id, [...FULL_POOL, cA, cB])).toBe(true);
    expect(sAB.cardMods.mutualFragilityKillHeatRefund).toBe(
      MUTUAL_FRAGILITY_HEAT_REFUND_CAP_PER_SEC,
    );
    expect(sBA.cardMods.mutualFragilityKillHeatRefund).toBe(
      MUTUAL_FRAGILITY_HEAT_REFUND_CAP_PER_SEC,
    );

    // Same-tick 5 kills at 80 heat -> capped strictly at MUTUAL_FRAGILITY_HEAT_REFUND_CAP_PER_SEC!
    const capCard = makeFragilityCard('au-frag-cap', { killHeatRefund: 1.0 });
    const sCap = createArenaState(
      83203,
      'ashlance',
      [capCard],
      { damage: 200, pierce: 10, projectileSpeed: 40_000, maxHeat: 100, heatPerShot: 0, coolRate: 0 },
    );
    expect(applyUpgradeCard(sCap, capCard.id, [...FULL_POOL, capCard])).toBe(true);
    sCap.turret.heat = 80;
    for (let i = 0; i < 5; i += 1) {
      injectAsher(sCap, { x: TURRET_X, y: 600 - i * 35, hp: 10, maxHp: 10 });
    }
    stepSim(sCap, { aimX: TURRET_X, aimY: 200, holdFire: true });
    expect(sCap.kills).toBe(5);
    expect(sCap.turret.heat).toBeCloseTo(80 - MUTUAL_FRAGILITY_HEAT_REFUND_CAP_PER_SEC, 4);
    expect(sCap.cardMods.mutualFragilityHeatRefundBudgetUsed).toBeCloseTo(
      MUTUAL_FRAGILITY_HEAT_REFUND_CAP_PER_SEC,
      4,
    );

    // Sustained kills across 120 ticks (2.0s) after saturation -> strictly <= 2 * cap!
    let totalAfterSat = 0;
    for (let t = 1; t <= 120; t += 1) {
      sCap.turret.heat = 80;
      if (t % 15 === 0) {
        injectAsher(sCap, { x: TURRET_X, y: 500, hp: 10, maxHp: 10 });
        injectAsher(sCap, { x: TURRET_X, y: 460, hp: 10, maxHp: 10 });
        sCap.turret.fireCooldown = 0;
        stepSim(sCap, { aimX: TURRET_X, aimY: 200, holdFire: true });
        totalAfterSat += 80 - sCap.turret.heat;
      } else {
        stepSim(sCap, { aimX: TURRET_X, aimY: 200, holdFire: false });
      }
    }
    expect(totalAfterSat).toBeGreaterThan(MUTUAL_FRAGILITY_HEAT_REFUND_CAP_PER_SEC * 1.8);
    expect(totalAfterSat).toBeLessThanOrEqual(
      MUTUAL_FRAGILITY_HEAT_REFUND_CAP_PER_SEC * 2 + 1e-6,
    );

    // Coldest legal turret (tidereel) in Tier 1 with #20 (killHeatRefund=1.0) at 4 kills/sec MUST overheat <= 38s!
    const sReel = createArenaState(83204, 'tidereel', [capCard]);
    expect(applyUpgradeCard(sReel, capCard.id, [...FULL_POOL, capCard])).toBe(true);
    let overheatSec = -1;
    for (let t = 0; t < TICK_RATE * 50; t += 1) {
      // Inject 1 fragile fodder every 15 ticks (4 kills/sec) directly on the blade path
      if (t % 15 === 0) {
        injectAsher(sReel, { x: TURRET_X, y: 420, hp: 1, maxHp: 1 });
      }
      stepSim(sReel, { aimX: TURRET_X, aimY: 360, holdFire: true, throttleTier: 1 });
      if (sReel.turret.overheated) {
        overheatSec = (t + 1) / TICK_RATE;
        break;
      }
    }
    expect(overheatSec, 'tidereel Tier-1 + #20 at 4 kills/sec MUST overheat').toBeGreaterThan(0);
    expect(overheatSec, 'tidereel Tier-1 + #20 at 4 kills/sec MUST overheat <= 38s').toBeLessThanOrEqual(38);
  });

  it('R83-2b: when #02 kill_heat_vent is active, #20 skips duplicate refund so #02 + #20 matches solo #02 cooling and NEVER exceeds #02 cap per second', () => {
    const kvCap = KILL_VENT_LIVE_EFF.maxHeatRefundPerSec!;
    expect(kvCap).toBeGreaterThan(1.0);
    const combinedExpectedCap = kvCap;

    const fragCard = makeFragilityCard('au-frag-shared', { killHeatRefund: 1.0 });
    const s = createArenaState(
      83205,
      'ashlance',
      [fragCard],
      { damage: 200, pierce: 10, projectileSpeed: 40_000, maxHeat: 100, heatPerShot: 0, coolRate: 0 },
    );
    expect(applyUpgradeCard(s, 'chassis-kill-vent', [...FULL_POOL, fragCard])).toBe(true);
    expect(applyUpgradeCard(s, fragCard.id, [...FULL_POOL, fragCard])).toBe(true);

    // 1. Same-tick 5 kills at 80 heat -> combined #02 + #20 refund strictly === kvCap and #20 budget untouched!
    s.turret.heat = 80;
    for (let i = 0; i < 5; i += 1) {
      injectAsher(s, { x: TURRET_X, y: 600 - i * 35, hp: 10, maxHp: 10 });
    }
    stepSim(s, { aimX: TURRET_X, aimY: 200, holdFire: true });
    expect(s.kills).toBe(5);
    const sameTickRefund = 80 - s.turret.heat;
    expect(sameTickRefund).toBeCloseTo(combinedExpectedCap, 4);
    expect(sameTickRefund).toBeLessThanOrEqual(combinedExpectedCap + 1e-6);
    expect(s.cardMods.mutualFragilityHeatRefundBudgetUsed).toBeUndefined();

    // 2. Sustained 4 kills/sec across 120 ticks (2.0s) after saturation -> strictly <= 2 * kvCap!
    let totalSustained = 0;
    for (let t = 1; t <= 120; t += 1) {
      s.turret.heat = 80;
      if (t % 15 === 0) {
        injectAsher(s, { x: TURRET_X, y: 500, hp: 10, maxHp: 10 });
        injectAsher(s, { x: TURRET_X, y: 460, hp: 10, maxHp: 10 });
        s.turret.fireCooldown = 0;
        stepSim(s, { aimX: TURRET_X, aimY: 200, holdFire: true });
        totalSustained += 80 - s.turret.heat;
      } else {
        stepSim(s, { aimX: TURRET_X, aimY: 200, holdFire: false });
      }
    }
    expect(totalSustained).toBeGreaterThan(combinedExpectedCap * 1.8);
    expect(totalSustained).toBeLessThanOrEqual(combinedExpectedCap * 2 + 1e-6);
    expect(s.cardMods.mutualFragilityHeatRefundBudgetUsed).toBeUndefined();
  });

  it('R83-2c: #22 chassis-redline-governor blocks #20 killHeatRefund inside Redline (>= redlineMinRatio) so #20 + #22 at 3 kills/sec CANNOT sustain infinite redline', () => {
    const fragCard = makeFragilityCard('au-frag-redline', { killHeatRefund: 1.0 });
    const s = createArenaState(
      83206,
      'ashlance',
      [fragCard],
      { damage: 200, pierce: 6, projectileSpeed: 40_000, maxHeat: 100, heatPerShot: 0, coolRate: 0 },
    );
    expect(applyUpgradeCard(s, 'chassis-redline-governor', [...FULL_POOL, fragCard])).toBe(true);
    expect(applyUpgradeCard(s, fragCard.id, [...FULL_POOL, fragCard])).toBe(true);

    // 1. Inside Redline (heat = 75 >= 70): kill MUST refund 0 heat and consume 0 budget!
    s.turret.heat = 75;
    const tIn = injectAsher(s, { x: TURRET_X, y: 450, hp: 10, maxHp: 10 });
    stepSim(s, { aimX: TURRET_X, aimY: 450, holdFire: true });
    expect(tIn.hp).toBe(0);
    expect(s.turret.heat, '#22 redline lock MUST block #20 killHeatRefund at heat=75').toBe(75);
    expect(s.cardMods.mutualFragilityHeatRefundBudgetUsed).toBeUndefined();

    // 1b. Triple #02 + #20 + #22 inside Redline (heat = 72 >= 70): #02 vents first (<70), yet #20 STILL sees pre-kill Redline and refunds 0!
    const sTri = createArenaState(
      83209,
      'ashlance',
      [fragCard],
      { damage: 200, pierce: 6, projectileSpeed: 40_000, maxHeat: 100, heatPerShot: 0, coolRate: 0 },
    );
    expect(applyUpgradeCard(sTri, 'chassis-redline-governor', [...FULL_POOL, fragCard])).toBe(true);
    expect(applyUpgradeCard(sTri, 'chassis-kill-vent', [...FULL_POOL, fragCard])).toBe(true);
    expect(applyUpgradeCard(sTri, fragCard.id, [...FULL_POOL, fragCard])).toBe(true);
    sTri.turret.heat = 72;
    const tTri = injectAsher(sTri, { x: TURRET_X, y: 450, hp: 10, maxHp: 10 });
    stepSim(sTri, { aimX: TURRET_X, aimY: 450, holdFire: true });
    expect(tTri.hp).toBe(0);
    expect(sTri.turret.heat).toBeCloseTo(72 - sTri.killHeatRefund, 4);
    expect(sTri.cardMods.mutualFragilityHeatRefundBudgetUsed).toBeUndefined();

    // 2. Below Redline (heat = 50 < 70): kill STILL refunds normally!
    s.turret.heat = 50;
    s.turret.fireCooldown = 0;
    const tOut = injectAsher(s, { x: TURRET_X, y: 450, hp: 10, maxHp: 10 });
    stepSim(s, { aimX: TURRET_X, aimY: 450, holdFire: true });
    expect(tOut.hp).toBe(0);
    expect(s.turret.heat, 'below Redline #20 killHeatRefund works normally').toBeCloseTo(
      50 - MUTUAL_FRAGILITY_HEAT_REFUND_CAP_PER_SEC,
      4,
    );

    // 3. Real tidereel + #22 + #20 starting inside Redline (heat=72) firing Tier-1 at 3 kills/sec MUST overheat at forcedOverheatRatio!
    const sGov = createArenaState(83207, 'tidereel', [fragCard]);
    expect(applyUpgradeCard(sGov, 'chassis-redline-governor', [...FULL_POOL, fragCard])).toBe(true);
    expect(applyUpgradeCard(sGov, fragCard.id, [...FULL_POOL, fragCard])).toBe(true);
    sGov.turret.heat = 72;
    let overheated = false;
    for (let t = 0; t < TICK_RATE * 35; t += 1) {
      if (t % 20 === 0) {
        injectAsher(sGov, { x: TURRET_X, y: 420, hp: 1, maxHp: 1 });
      }
      stepSim(sGov, { aimX: TURRET_X, aimY: 360, holdFire: true, throttleTier: 1 });
      if (sGov.turret.overheated) {
        overheated = true;
        break;
      }
    }
    expect(
      overheated,
      `tidereel + #20 + #22 (forcedOH=${REDLINE_GOV_LIVE_EFF.forcedOverheatRatio}) at 3 kills/sec MUST overheat`,
    ).toBe(true);

    // 4. Mid-budget JSON round-trip bit-identity & beginTide reset
    const sRt = createArenaState(
      83208,
      'ashlance',
      [fragCard],
      { damage: 200, projectileSpeed: 40_000, maxHeat: 100, heatPerShot: 0, coolRate: 0 },
    );
    expect(applyUpgradeCard(sRt, 'chassis-kill-vent', [...FULL_POOL, fragCard])).toBe(true);
    expect(applyUpgradeCard(sRt, fragCard.id, [...FULL_POOL, fragCard])).toBe(true);
    sRt.turret.heat = 60;
    injectAsher(sRt, { x: TURRET_X, y: 450, hp: 10, maxHp: 10 });
    stepSim(sRt, { aimX: TURRET_X, aimY: 450, holdFire: true });
    const sRtClone = JSON.parse(JSON.stringify(sRt)) as SimState;
    expect(hashSimState(sRtClone)).toBe(hashSimState(sRt));
    for (let t = 0; t < 30; t += 1) {
      stepSim(sRt, { aimX: TURRET_X, aimY: 450, holdFire: false });
      stepSim(sRtClone, { aimX: TURRET_X, aimY: 450, holdFire: false });
      expect(hashSimState(sRtClone)).toBe(hashSimState(sRt));
    }
    beginTide(sRt, 6, [], makeEmptyTideProvider());
    expect(sRt.cardMods.mutualFragilityHeatRefundBudgetUsed).toBeUndefined();
  });

  it('R83-2d [AU-R1-1]: #02 + #20 overheat-unlock kill MUST NOT double-dip #20 refund or drain #02 decoupled budget', () => {
    const kvCap = KILL_VENT_LIVE_EFF.maxHeatRefundPerSec!;
    const fragCard = makeFragilityCard('au-frag-oh-unlock', { killHeatRefund: 2.5 });
    const s = createArenaState(
      83210,
      'ashlance',
      [fragCard],
      {
        damage: 200,
        pierce: 2,
        projectileSpeed: 2000,
        maxHeat: 100,
        overheatUnlockRatio: 0.25,
        overheatCoolRate: 10,
        coolRate: 0,
        heatPerShot: 0,
      },
    );
    expect(applyUpgradeCard(s, 'chassis-kill-vent', [...FULL_POOL, fragCard])).toBe(true);
    expect(applyUpgradeCard(s, fragCard.id, [...FULL_POOL, fragCard])).toBe(true);

    // Fire an in-flight projectile before overheat so the kill occurs while turret is overheated
    stepSim(s, { aimX: TURRET_X, aimY: 200, holdFire: true });
    expect(s.projectiles.length).toBe(1);

    const unlockHeat = s.turret.spec.maxHeat * s.turret.spec.overheatUnlockRatio;
    s.turret.overheated = true;
    s.turret.overheatExtraLockTicks = 0;
    s.turret.heat = unlockHeat + 0.5;
    s.cardMods.killHeatRefundBudget = kvCap;

    // Place a lethal target directly ahead of the in-flight projectile on the next tick
    const proj = s.projectiles[0]!;
    const target = injectAsher(s, { x: proj.x, y: proj.y - 12, hp: 10, maxHp: 10 });
    const events = stepSim(s, { aimX: TURRET_X, aimY: 200, holdFire: false });

    expect(target.hp).toBe(0);
    expect(s.turret.overheated, '#02 kill-vent should unlock overheat on this kill').toBe(false);
    expect(events.some((e) => e.type === 'overheat' && e.entered === false)).toBe(true);
    expect(
      s.turret.heat,
      '#20 MUST NOT double-dip -2.5 heat after #02 unlocks overheat on an overheated kill',
    ).toBeCloseTo(unlockHeat, 4);
    expect(
      s.cardMods.mutualFragilityHeatRefundBudgetUsed,
      '#20 MUST NOT consume its refund budget on an overheated unlock kill',
    ).toBeUndefined();
    expect(
      s.cardMods.killHeatRefundBudget,
      '#20 MUST NOT drain #02 decoupled non-overheat killHeatRefundBudget on an overheated unlock kill',
    ).toBeCloseTo(kvCap, 4);
  });
});

describe('Core Slice AU — Suite 4: @tide-sys R83-3 [P1] #07 x #14 joint burst cap + optional #07 coldPierceBonus contract', () => {
  const emp14 = makeFieldRepairCard('au-r83-3-emp14', {
    postHoldEmpowerSec: 1.5,
    postHoldDamageMultiplier: 1.28,
    postHoldArmorShredBonus: 0.15,
  });

  function fireOneShot(state: SimState, aimY = roadDistToY(240)): void {
    state.turret.fireCooldown = 0;
    stepSim(state, { aimX: TURRET_X, aimY, holdFire: true });
    for (let t = 0; t < 180 && state.projectiles.length > 0; t += 1) {
      stepSim(state, { aimX: TURRET_X, aimY, holdFire: false });
    }
  }

  it('R83-3a: caps joint #07 x #14 shot to <= 1.65x damage, <= 0.40 bonus armor shred, and bounds shield damage (no 2.77x or 2.39x nuke, never nerfs solo #07) while leaving solo #07 & solo #14 100% untouched', () => {
    const pool = [...FULL_POOL, emp14];

    // 1. Unshielded armored target (armor = 50, baseArmorShred = 0):
    //    solo #07: 100 * coldDmg * 50/(50 + 50*(1-coldShred))
    //    solo #14: 100 * 1.28 * 50/(50 + 50*(1-0.15))
    //    joint #07 + #14: capped at 1.65x damage & +0.40 armor shred!
    const makePair = (seed: number, cards: readonly string[]) => {
      const s = createArenaState(
        seed,
        'ashlance',
        [emp14],
        { damage: 100, projectileCount: 1, projectileSpeed: 40_000, pierce: 0, heatPerShot: 0, coolRate: 0 },
        { maxHp: 100, hp: 70, baseArmorShred: 0 },
      );
      for (const cid of cards) {
        expect(applyUpgradeCard(s, cid, pool)).toBe(true);
      }
      return s;
    };

    const sSolo07 = makePair(83301, ['chassis-cold-bore-chamber']);
    const sSolo14 = makePair(83301, [emp14.id]);
    const sJoint = makePair(83301, ['chassis-cold-bore-chamber', emp14.id]);
    sSolo14.cardMods.fieldRepairPostHoldEmpowerTicksLeft = 90;
    sJoint.cardMods.fieldRepairPostHoldEmpowerTicksLeft = 90;

    const t07 = injectAsher(sSolo07, { x: TURRET_X, y: roadDistToY(240), hp: 5_000, maxHp: 5_000, armor: 50, hardness: 0.5 });
    const t14 = injectAsher(sSolo14, { x: TURRET_X, y: roadDistToY(240), hp: 5_000, maxHp: 5_000, armor: 50, hardness: 0.5 });
    const tJoint = injectAsher(sJoint, { x: TURRET_X, y: roadDistToY(240), hp: 5_000, maxHp: 5_000, armor: 50, hardness: 0.5 });

    fireOneShot(sSolo07);
    fireOneShot(sSolo14);
    fireOneShot(sJoint);

    const exp07 =
      (100 * COLD_BORE_LIVE_EFF.coldDamageMultiplier * ARMOR_MITIGATION_SCALE) /
      (ARMOR_MITIGATION_SCALE + 50 * (1 - COLD_BORE_LIVE_EFF.coldArmorShredBonus));
    const exp14 =
      (100 * 1.28 * ARMOR_MITIGATION_SCALE) /
      (ARMOR_MITIGATION_SCALE + 50 * (1 - 0.15));
    const expJointDmg = Math.min(1.65, COLD_BORE_LIVE_EFF.coldDamageMultiplier * 1.28);
    const expJointShred = Math.min(0.4, COLD_BORE_LIVE_EFF.coldArmorShredBonus + 0.15);
    const expJoint =
      (100 * expJointDmg * ARMOR_MITIGATION_SCALE) /
      (ARMOR_MITIGATION_SCALE + 50 * (1 - expJointShred));

    expect(5_000 - t07.hp, 'solo #07 stays 100% untouched').toBeCloseTo(exp07, 3);
    expect(5_000 - t14.hp, 'solo #14 stays 100% untouched').toBeCloseTo(exp14, 3);
    expect(5_000 - tJoint.hp, 'joint #07 + #14 respects <=1.65x dmg & <=+0.40 shred cap').toBeCloseTo(expJoint, 3);

    // 1b. Synthetic high-cold #07 (1.49x dmg, +0.28 shred) guarantees exact 1.65x & +0.40 cap binding regardless of live #07 tuning
    const coldHighCap = makeColdBoreCard('au-cold-high-cap', {
      coldDamageMultiplier: 1.49,
      coldShieldDamageMultiplier: 1.45,
      coldArmorShredBonus: 0.28,
    });
    const sJointCap = createArenaState(
      83305,
      'ashlance',
      [coldHighCap, emp14],
      { damage: 100, projectileCount: 1, projectileSpeed: 40_000, pierce: 0, heatPerShot: 0, coolRate: 0 },
      { maxHp: 100, hp: 70, baseArmorShred: 0 },
    );
    const capPool = [...FULL_POOL, coldHighCap, emp14];
    expect(applyUpgradeCard(sJointCap, coldHighCap.id, capPool)).toBe(true);
    expect(applyUpgradeCard(sJointCap, emp14.id, capPool)).toBe(true);
    sJointCap.cardMods.fieldRepairPostHoldEmpowerTicksLeft = 90;
    const tJointCap = injectAsher(sJointCap, { x: TURRET_X, y: roadDistToY(240), hp: 5_000, maxHp: 5_000, armor: 50, hardness: 0.5 });
    fireOneShot(sJointCap);
    const expSynthCap = (100 * 1.65 * ARMOR_MITIGATION_SCALE) / (ARMOR_MITIGATION_SCALE + 50 * (1 - 0.4));
    expect(5_000 - tJointCap.hp, 'synthetic high #07 + #14 binds exact 1.65x dmg & +0.40 shred cap').toBeCloseTo(expSynthCap, 3);

    // 2. Shielded target (0 armor, 0 shieldDR -> raw shield damage reveals exact total shield multiplier):
    //    solo #07 = coldDmg * coldShield; joint #07 + #14 MUST stay <= max(1.70, soloColdTotalShieldMult) AND never nerf solo #07!
    const sSh07 = makePair(83302, ['chassis-cold-bore-chamber']);
    const sShJoint = makePair(83302, ['chassis-cold-bore-chamber', emp14.id]);
    sShJoint.cardMods.fieldRepairPostHoldEmpowerTicksLeft = 90;

    const sh07 = injectAsher(sSh07, { x: TURRET_X, y: roadDistToY(240), hp: 5_000, maxHp: 5_000, shield: 5_000, maxShield: 5_000, armor: 0, shieldDamageReduction: 0 });
    const shJoint = injectAsher(sShJoint, { x: TURRET_X, y: roadDistToY(240), hp: 5_000, maxHp: 5_000, shield: 5_000, maxShield: 5_000, armor: 0, shieldDamageReduction: 0 });
    fireOneShot(sSh07);
    fireOneShot(sShJoint);

    const soloShieldDmg = 5_000 - sh07.shield;
    const jointShieldDmg = 5_000 - shJoint.shield;
    const expectedSoloShieldMult =
      COLD_BORE_LIVE_EFF.coldDamageMultiplier * (COLD_BORE_LIVE_EFF.coldShieldDamageMultiplier ?? 1);
    const expectedJointShieldCap = Math.max(MAX_JOINT_CARD_SHIELD_DAMAGE_MULT, expectedSoloShieldMult);
    expect(soloShieldDmg).toBeCloseTo(100 * expectedSoloShieldMult, 3);
    expect(
      jointShieldDmg,
      'joint #07 + #14 must NOT nerf solo #07 shield damage',
    ).toBeGreaterThanOrEqual(soloShieldDmg - 1e-6);
    expect(
      jointShieldDmg,
      'joint #07 + #14 must stay within <= max(1.70, soloShieldMult) cap',
    ).toBeLessThanOrEqual(100 * expectedJointShieldCap + 1e-6);

    const sShCap = createArenaState(
      83306,
      'ashlance',
      [coldHighCap, emp14],
      { damage: 100, projectileCount: 1, projectileSpeed: 40_000, pierce: 0, heatPerShot: 0, coolRate: 0 },
      { maxHp: 100, hp: 70, baseArmorShred: 0 },
    );
    expect(applyUpgradeCard(sShCap, coldHighCap.id, capPool)).toBe(true);
    expect(applyUpgradeCard(sShCap, emp14.id, capPool)).toBe(true);
    sShCap.cardMods.fieldRepairPostHoldEmpowerTicksLeft = 90;
    const shCap = injectAsher(sShCap, { x: TURRET_X, y: roadDistToY(240), hp: 5_000, maxHp: 5_000, shield: 5_000, maxShield: 5_000, armor: 0, shieldDamageReduction: 0 });
    fireOneShot(sShCap);
    expect(
      5_000 - shCap.shield,
      'synthetic high #07 + #14 must NOT produce un-capped 1.65 * 1.45 = 2.3925x shield nuke',
    ).toBeLessThan(100 * 1.65 * 1.45 - 10);

    // 3. Isolated shield-only #07 (coldDmg=1.0, coldShield=1.45) + #14 (1.28) caps at exact MAX_JOINT_CARD_SHIELD_DAMAGE_MULT (1.70x)!
    const coldShieldOnly = makeColdBoreCard('au-cold-shield-only', {
      coldDamageMultiplier: 1.0,
      coldShieldDamageMultiplier: 1.45,
      coldArmorShredBonus: 0,
    });
    const sIso = createArenaState(
      83303,
      'ashlance',
      [coldShieldOnly, emp14],
      { damage: 100, projectileCount: 1, projectileSpeed: 40_000, pierce: 0, heatPerShot: 0, coolRate: 0 },
      { maxHp: 100, hp: 70, baseArmorShred: 0 },
    );
    expect(applyUpgradeCard(sIso, coldShieldOnly.id, [...FULL_POOL, coldShieldOnly, emp14])).toBe(true);
    expect(applyUpgradeCard(sIso, emp14.id, [...FULL_POOL, coldShieldOnly, emp14])).toBe(true);
    sIso.cardMods.fieldRepairPostHoldEmpowerTicksLeft = 90;
    const shIso = injectAsher(sIso, { x: TURRET_X, y: roadDistToY(240), hp: 5_000, maxHp: 5_000, shield: 5_000, maxShield: 5_000, armor: 0, shieldDamageReduction: 0 });
    fireOneShot(sIso);
    expect(5_000 - shIso.shield).toBeCloseTo(100 * MAX_JOINT_CARD_SHIELD_DAMAGE_MULT, 3);

    // 4. Hot-zone #07 + #14 does NOT trigger cold+postHold cap (gets full hotMult * 1.28 & +0.15 shred!)
    const sHot = makePair(83304, ['chassis-cold-bore-chamber', emp14.id]);
    sHot.turret.heat = COLD_BORE_LIVE_EFF.hotThreshold + 10;
    sHot.cardMods.fieldRepairPostHoldEmpowerTicksLeft = 90;
    const tHot = injectAsher(sHot, { x: TURRET_X, y: roadDistToY(240), hp: 5_000, maxHp: 5_000, armor: 50, hardness: 0.5 });
    fireOneShot(sHot);
    const expHot =
      (100 * COLD_BORE_LIVE_EFF.hotDamageMultiplier * 1.28 * ARMOR_MITIGATION_SCALE) /
      (ARMOR_MITIGATION_SCALE + 50 * (1 - 0.15));
    expect(5_000 - tHot.hp).toBeCloseTo(expHot, 3);

    // 5. Delayed mortar burnDps also obeys the <= 1.65 joint cap when synthetic #07 + #14 stack
    const synthColdMortar = makeColdBoreCard('au-cold-mortar-burn');
    const sMortar = createArenaState(
      83305,
      'cinderlob',
      [synthColdMortar, emp14],
      { damage: 100, burnDps: 20, burnDurationSec: 2, fuseSec: 0.5, heatPerShot: 0, coolRate: 0 },
      { maxHp: 100, hp: 70, baseArmorShred: 0 },
    );
    expect(applyUpgradeCard(sMortar, synthColdMortar.id, [...FULL_POOL, synthColdMortar, emp14])).toBe(true);
    expect(applyUpgradeCard(sMortar, emp14.id, [...FULL_POOL, synthColdMortar, emp14])).toBe(true);
    sMortar.cardMods.fieldRepairPostHoldEmpowerTicksLeft = 90;
    stepSim(sMortar, { aimX: TURRET_X, aimY: roadDistToY(240), holdFire: true });
    expect(sMortar.projectiles.length).toBe(1);
    expect(sMortar.projectiles[0]!.burnDps).toBeCloseTo(20 * 1.65, 4);
  });

  it('R83-3b: optional #07 coldPierceBonus grants +1 pierce ONLY inside cold-bore window across legal non-mortar turrets, 0 on delayed_mortar, preserves 98 CardModifiers keys, sanitizes [0, 1], and hashes conditionally', () => {
    expect(Object.keys(createDefaultCardModifiers()).length).toBe(98);

    // 1. Omitted vs coldPierceBonus: 0 -> bit-identical hash parity (0 golden drift!)
    const cOmit = makeColdBoreCard('au-cp-parity');
    const cZero = makeColdBoreCard('au-cp-parity', { coldPierceBonus: 0 });
    const sOmit = createArenaState(83310, 'ashrain', [cOmit]);
    const sZero = createArenaState(83310, 'ashrain', [cZero]);
    expect(applyUpgradeCard(sOmit, cOmit.id, [...UPGRADE_CARDS, cOmit])).toBe(true);
    expect(applyUpgradeCard(sZero, cZero.id, [...UPGRADE_CARDS, cZero])).toBe(true);
    expect(sOmit.cardMods.coldBorePierceBonus).toBeUndefined();
    expect(sZero.cardMods.coldBorePierceBonus).toBeUndefined();
    expect(hashSimState(sZero)).toBe(hashSimState(sOmit));

    // 2. Sanitization / clamping [0, 1], fail-closed on NaN/Inf/neg/<1, commutative stacking clamped to 1
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -2, 0, 0.9]) {
      const cBad = makeColdBoreCard(`au-cp-bad-${String(bad)}`, { coldPierceBonus: bad });
      const sBad = createArenaState(83311, 'ashrain', [cBad]);
      expect(applyUpgradeCard(sBad, cBad.id, [...FULL_POOL, cBad])).toBe(true);
      expect(sBad.cardMods.coldBorePierceBonus).toBeUndefined();
    }
    const cHigh = makeColdBoreCard('au-cp-high', { coldPierceBonus: 5 });
    const sHigh = createArenaState(83312, 'ashrain', [cHigh]);
    expect(applyUpgradeCard(sHigh, cHigh.id, [...FULL_POOL, cHigh])).toBe(true);
    expect(sHigh.cardMods.coldBorePierceBonus).toBe(1);

    const cOneA = makeColdBoreCard('au-cp-1a', { coldPierceBonus: 1 });
    const cOneB = makeColdBoreCard('au-cp-1b', { coldPierceBonus: 1 });
    const sAB = createArenaState(83313, 'ashrain', [cOneA, cOneB]);
    const sBA = createArenaState(83313, 'ashrain', [cOneA, cOneB]);
    expect(applyUpgradeCard(sAB, cOneA.id, [...FULL_POOL, cOneA, cOneB])).toBe(true);
    expect(applyUpgradeCard(sAB, cOneB.id, [...FULL_POOL, cOneA, cOneB])).toBe(true);
    expect(applyUpgradeCard(sBA, cOneB.id, [...FULL_POOL, cOneA, cOneB])).toBe(true);
    expect(applyUpgradeCard(sBA, cOneA.id, [...FULL_POOL, cOneA, cOneB])).toBe(true);
    expect(sAB.cardMods.coldBorePierceBonus).toBe(1);
    expect(sBA.cardMods.coldBorePierceBonus).toBe(1);

    // 3. Conditional hash sensitivity & JSON round-trip
    const probe = createArenaState(83314, 'ashrain');
    const h0 = hashSimState(probe);
    probe.cardMods.coldBorePierceBonus = 0;
    expect(hashSimState(probe)).toBe(h0);
    probe.cardMods.coldBorePierceBonus = 1;
    const h1 = hashSimState(probe);
    expect(h1).not.toBe(h0);
    expect(hashSimState(JSON.parse(JSON.stringify(probe)) as SimState)).toBe(h1);

    // 4. Gameplay: +1 pierce in cold zone (<= coldThreshold), +0 in mid/hot zones across non-mortar turrets; 0 on delayed_mortar
    const cPierce = makeColdBoreCard('au-cp-live', { coldPierceBonus: 1 });
    const nonMortarTurrets: readonly TurretId[] = [
      'ashrain',
      'ridgebreaker',
      'mawbore',
      'ashlance',
      'tidereel',
    ];
    for (const tid of nonMortarTurrets) {
      const basePierce = turretDefToCreateSimOptions(TURRET_BY_ID[tid]!).turretSpec.pierce;

      // Cold shot (heat = 0 <= 28) -> center pellet gets basePierce + 1; multi-pellet outer pellets keep basePierce
      const sCold = createArenaState(83320, tid, [cPierce], { heatPerShot: 0, coolRate: 0 });
      expect(applyUpgradeCard(sCold, cPierce.id, [...FULL_POOL, cPierce])).toBe(true);
      stepSim(sCold, { aimX: TURRET_X, aimY: 240, holdFire: true });
      expect(sCold.projectiles.length).toBeGreaterThanOrEqual(1);
      const coldCenterIdx = Math.floor((sCold.projectiles.length - 1) / 2);
      for (let pi = 0; pi < sCold.projectiles.length; pi += 1) {
        const p = sCold.projectiles[pi]!;
        const expectedColdPierce = pi === coldCenterIdx ? basePierce + 1 : basePierce;
        expect(
          p.pierceLeft,
          `${tid} cold shot pellet[${pi}] must have pierceLeft=${expectedColdPierce}`,
        ).toBe(expectedColdPierce);
        if (tid === 'tidereel') {
          expect(
            p.bladeMaxPierce,
            'tidereel cold bladeMaxPierce must stay at basePierce (outbound-only +1, no return-leg double-dip)',
          ).toBe(basePierce);
        }
      }

      // Mid-zone shot (coldThreshold < heat < hotThreshold) -> basePierce (+0)
      const sMid = createArenaState(83320, tid, [cPierce], { heatPerShot: 0, coolRate: 0 });
      expect(applyUpgradeCard(sMid, cPierce.id, [...FULL_POOL, cPierce])).toBe(true);
      sMid.turret.heat = (COLD_BORE_LIVE_EFF.coldThreshold + COLD_BORE_LIVE_EFF.hotThreshold) * 0.5;
      stepSim(sMid, { aimX: TURRET_X, aimY: 240, holdFire: true });
      for (const p of sMid.projectiles) {
        expect(p.pierceLeft, `${tid} mid-heat shot must gain +0 pierce`).toBe(basePierce);
      }

      // Hot-zone shot (heat > hotThreshold) -> basePierce (+0)
      const sHot = createArenaState(83320, tid, [cPierce], { heatPerShot: 0, coolRate: 0 });
      expect(applyUpgradeCard(sHot, cPierce.id, [...FULL_POOL, cPierce])).toBe(true);
      sHot.turret.heat = COLD_BORE_LIVE_EFF.hotThreshold + 10;
      stepSim(sHot, { aimX: TURRET_X, aimY: 240, holdFire: true });
      for (const p of sHot.projectiles) {
        expect(p.pierceLeft, `${tid} hot shot must gain +0 pierce`).toBe(basePierce);
      }
    }

    // delayed_mortar (cinderlob): MUST NOT gain phantom pierce even when cold!
    const sMortar = createArenaState(83325, 'cinderlob', [cPierce], { heatPerShot: 0, coolRate: 0 });
    expect(applyUpgradeCard(sMortar, cPierce.id, [...FULL_POOL, cPierce])).toBe(true);
    stepSim(sMortar, { aimX: TURRET_X, aimY: 240, holdFire: true });
    expect(sMortar.projectiles.length).toBe(1);
    expect(sMortar.projectiles[0]!.pierceLeft, 'delayed_mortar must keep pierceLeft === 0').toBe(0);

    // Runtime corruption of cm.coldBorePierceBonus fails closed (0 on NaN/Inf/neg/<1, clamped to 1 on >1)
    const ashrainBasePierce = turretDefToCreateSimOptions(TURRET_BY_ID.ashrain).turretSpec.pierce;
    for (const [corruptVal, expectedDelta] of [
      [Number.NaN, 0],
      [Number.POSITIVE_INFINITY, 0],
      [Number.NEGATIVE_INFINITY, 0],
      [-5, 0],
      [0.7, 0],
      [5, 1],
    ] as const) {
      const sCor = createArenaState(83327, 'ashrain', [cPierce], { heatPerShot: 0, coolRate: 0 });
      expect(applyUpgradeCard(sCor, cPierce.id, [...FULL_POOL, cPierce])).toBe(true);
      sCor.cardMods.coldBorePierceBonus = corruptVal;
      stepSim(sCor, { aimX: TURRET_X, aimY: 240, holdFire: true });
      expect(sCor.projectiles[0]!.pierceLeft).toBe(ashrainBasePierce + expectedDelta);
    }

    // Real multi-target pierce verification on ashrain (base hits = stats.pierce -> cold +1 hits stats.pierce + 1 lined enemies!)
    const ashrainBaseHits = TURRET_BY_ID.ashrain.stats.pierce;
    const sLine = createArenaState(
      83326,
      'ashrain',
      [cPierce],
      { damage: 50, projectileSpeed: 40_000, heatPerShot: 0, coolRate: 0 },
    );
    expect(applyUpgradeCard(sLine, cPierce.id, [...FULL_POOL, cPierce])).toBe(true);
    const lined: Asher[] = [];
    for (let i = 0; i < ashrainBaseHits + 2; i += 1) {
      lined.push(injectAsher(sLine, { x: TURRET_X, y: 600 - i * 40, hp: 500, maxHp: 500 }));
    }
    fireOneShot(sLine, 200);
    const hitCount = lined.filter((e) => e.hp < 500).length;
    expect(hitCount, 'cold +1 pierce must let ashrain hit exact stats.pierce + 1 lined enemies').toBe(
      ashrainBaseHits + 1,
    );
  });
});
