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
  DEFAULT_ASHER_SPEC,
  DEFENSE_LINE_Y,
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
  type BossAbilityEvent,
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

const SHRAPNEL_EFF = getEffect(
  CARD_BY_ID['ballistics-shrapnel-deathburst']!,
  'corpse_shrapnel_burst',
);
const SHOULDER_EFF = getEffect(
  ALL_UPGRADE_CARDS.find((c) => c.id === 'chassis-shoulder-autocannon')!,
  'shoulder_autocannon_pair',
);
const OVERKILL_EFF = getEffect(
  ALL_UPGRADE_CARDS.find((c) => c.id === 'ballistics-overkill-concussion')!,
  'overkill_concussion_blast',
);
const EMBER_EFF = getEffect(
  ALL_UPGRADE_CARDS.find((c) => c.id === 'ballistics-ember-detonator')!,
  'ember_detonator_charges',
);

function makeEmptyTideProvider(): (tide: number) => TideConfig {
  return (tide: number) => ({
    tide,
    name: `Slice AR Arena ${tide}`,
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
    holdDelaySec: overrides.holdDelaySec ?? 0.5,
    repairPerSec: overrides.repairPerSec ?? 6.8,
    tideRepairMultiplier: overrides.tideRepairMultiplier ?? 0.7,
    maxRepairPerTide: overrides.maxRepairPerTide ?? 18,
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
      ruleChangeSummary: 'Synthetic hold_fire_field_repair card for Core Slice AR.',
      playstyleShift: 'Voluntary ready-to-fire hold repair arms a short post-hold empower window.',
      tradeoffSummary: 'Reduced tide-clear repair and strict ready-cooldown + min-heal gate.',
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
    enemyHpMultiplier: overrides.enemyHpMultiplier ?? 0.85,
    incomingDamageMultiplier: overrides.incomingDamageMultiplier ?? 1.35,
    enemySpeedMultiplier: overrides.enemySpeedMultiplier ?? 1.08,
    ...(overrides.killHeatRefund !== undefined
      ? { killHeatRefund: overrides.killHeatRefund }
      : {}),
  };
  return {
    id,
    name: `Synthetic Fragility Pact (${id})`,
    category: 'tide',
    rarity: 'rare',
    tags: ['glass_cannon', 'kill_vent'],
    ruleHook: {
      targetRule: 'tide_economy',
      trigger: 'on_kill',
      ruleChangeSummary: 'Synthetic mutual_fragility_pact card for Core Slice AR.',
      playstyleShift: 'Faster fragile enemies with optional non-overheat kill heat refund.',
      tradeoffSummary: 'Higher incoming damage and faster enemies; refund never unlocks overheat.',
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
  const maxHp = opts.maxHp ?? 100;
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
    name: overrides.name ?? 'SliceARTarget',
    archetype: overrides.archetype ?? 'crawler',
    x: overrides.x ?? TURRET_X,
    y: overrides.y ?? roadDistToY(360),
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
    ...(overrides.entranceComplete !== undefined
      ? { entranceComplete: overrides.entranceComplete }
      : {}),
    formIndex: overrides.formIndex ?? 0,
    hitFlashMs: 0,
    kbResist: overrides.kbResist ?? 1,
    ...overrides,
  };
  state.ashers.push(asher);
  return asher;
}

function makePylon(id: number, x: number, y: number, createdAtTick = -5): DeployableEntity {
  return {
    id,
    kind: 'arc_pylon',
    x,
    y,
    radius: 18,
    permanent: false,
    remainingTicks: 600,
    maxTicks: 600,
    actionCooldownTicks: 999,
    relayCooldownTicks: 0,
    hp: 0,
    maxHp: 0,
    createdAtTick,
    side: 0,
  };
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

function holdFireForTicks(
  state: SimState,
  ticks: number,
  aimX = TURRET_X,
  aimY = 300,
  throttleTier: 0 | 1 | 2 | 3 = 1,
): void {
  for (let t = 0; t < ticks; t += 1) {
    stepSim(state, { aimX, aimY, holdFire: false, throttleTier });
  }
}

describe('Core Slice AR — Suite 1: R80-1 + R80-2 + R157-3 (#14 hold_fire_field_repair post-hold empower hardening)', () => {
  const empowerCard = makeFieldRepairCard('ar-fr-empower', {
    holdDelaySec: 0.5,
    repairPerSec: 6.8,
    tideRepairMultiplier: 0.7,
    maxRepairPerTide: 18,
    postHoldEmpowerSec: 1.5,
    postHoldDamageMultiplier: 1.28,
    postHoldArmorShredBonus: 0.15,
  });
  const baseCard = makeFieldRepairCard('ar-fr-base', {
    holdDelaySec: 0.5,
    repairPerSec: 6.8,
    tideRepairMultiplier: 0.7,
    maxRepairPerTide: 18,
  });
  const pool = [...FULL_POOL, empowerCard, baseCard];

  it('R80-1a: reload-cooldown feathering on cinderlob T0/T1, ashlance T0, and mawbore+#08 yields 0 readyTicks and 0% empower with 0 drift on base #14 healing', () => {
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
        80101,
        sc.turretId,
        [empowerCard],
        { heatPerShot: 0, coolRate: 0 },
        { maxHp: 100, hp: 60 },
      );
      const sBase = createArenaState(
        80101,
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

      let empoweredTicksObserved = 0;
      let readyTicksPeak = 0;

      // Feather fire for 4 complete shots: release fire during entire fireCooldown, fire the instant ready!
      for (let t = 0; t < 260; t += 1) {
        const willBeReady = sEmp.turret.fireCooldown <= 1 / TICK_RATE + 1e-9;
        const inp: SimInput = {
          aimX: TURRET_X,
          aimY,
          holdFire: willBeReady,
          throttleTier: sc.tier,
        };
        stepSim(sEmp, inp);
        stepSim(sBase, inp);

        if ((sEmp.cardMods.fieldRepairPostHoldEmpowerTicksLeft ?? 0) > 0) {
          empoweredTicksObserved += 1;
        }
        readyTicksPeak = Math.max(readyTicksPeak, sEmp.cardMods.fieldRepairPostHoldReadyTicks ?? 0);
      }

      expect(sEmp.turret.shotsFired, `${sc.label} fired multiple shots`).toBeGreaterThanOrEqual(4);
      expect(readyTicksPeak, `${sc.label} reload feathering must accumulate 0 readyTicks`).toBe(0);
      expect(
        sEmp.cardMods.fieldRepairCurrentHoldRepairedHp,
        `${sc.label} reload feathering must accumulate 0 post-hold repaired HP`,
      ).toBeUndefined();
      expect(
        sEmp.cardMods.fieldRepairRepairedDuringCurrentHold,
        `${sc.label} reload feathering must NEVER arm empower`,
      ).toBeUndefined();
      expect(
        empoweredTicksObserved,
        `${sc.label} reload feathering must grant strictly 0% empower uptime`,
      ).toBe(0);
      // [R85-3] Empowered #14 enforces weaponReadyToFire (0 reload healing), while base CORE20 #14 preserves canonical holdDelaySec = 0.50s weld timing with zero empower state!
      expect(sEmp.hp, `${sc.label} empowered #14 reload feathering -> 0 reload healing`).toBe(60);
      expect(sBase.hp, `${sc.label} base #14 retains canonical >= 60 HP behavior`).toBeGreaterThanOrEqual(60);
      expect(sBase.cardMods.fieldRepairPostHoldReadyTicks).toBeUndefined();
      expect(sBase.cardMods.fieldRepairCurrentHoldRepairedHp).toBeUndefined();
      expect(sBase.cardMods.fieldRepairPostHoldMaxVolleys).toBeUndefined();
      expect(sBase.cardMods.fieldRepairPostHoldVolleysLeft).toBeUndefined();
    }
  });

  it('R80-1b: requires holdDelaySec of ready-to-fire hold PLUS >= 1.5 HP genuine hull repair; 1-tick micro-tap, <1.5 HP budget & #51 barrier conversion [R90-3] NEVER arm', () => {
    const s = createArenaState(
      80102,
      'ashrain',
      [empowerCard],
      { damage: 100, projectileCount: 1, projectileSpeed: 40_000, heatPerShot: 0, coolRate: 0 },
      { maxHp: 100, hp: 70, baseArmorShred: 0 },
    );
    expect(applyUpgradeCard(s, empowerCard.id, pool)).toBe(true);
    injectAsher(s, { x: TURRET_X, y: roadDistToY(240), hp: 5_000, maxHp: 5_000 });

    // Hold 31 ticks (1 tick past 0.50s delay -> ~0.11 HP healed < 1.5 HP) -> MUST NOT arm!
    holdFireForTicks(s, 31);
    expect(s.hp).toBeGreaterThan(70);
    expect(s.cardMods.fieldRepairPostHoldReadyTicks).toBe(31);
    expect(s.cardMods.fieldRepairCurrentHoldRepairedHp).toBeGreaterThan(0);
    expect(s.cardMods.fieldRepairCurrentHoldRepairedHp!).toBeLessThan(1.5);
    expect(s.cardMods.fieldRepairRepairedDuringCurrentHold).toBeUndefined();

    // Hold to tick 43 (13 repair ticks at 6.8 HP/s -> 1.47 HP < 1.5 HP) -> STILL NOT armed!
    holdFireForTicks(s, 12);
    expect(s.cardMods.fieldRepairPostHoldReadyTicks).toBe(43);
    expect(s.cardMods.fieldRepairCurrentHoldRepairedHp!).toBeLessThan(1.5);
    expect(s.cardMods.fieldRepairRepairedDuringCurrentHold).toBeUndefined();

    // Tick 44 (14 repair ticks -> 1.59 HP >= 1.5 HP) -> ARMS cleanly!
    holdFireForTicks(s, 1);
    expect(s.cardMods.fieldRepairPostHoldReadyTicks).toBe(44);
    expect(s.cardMods.fieldRepairCurrentHoldRepairedHp!).toBeGreaterThanOrEqual(1.5);
    expect(s.cardMods.fieldRepairRepairedDuringCurrentHold).toBe(true);

    // Subcase: remaining tide repair budget < 1.5 HP (only 1.0 HP left of 18) -> NEVER arms!
    const sLowCap = createArenaState(
      80103,
      'ashrain',
      [empowerCard],
      { heatPerShot: 0, coolRate: 0 },
      { maxHp: 100, hp: 70 },
    );
    expect(applyUpgradeCard(sLowCap, empowerCard.id, pool)).toBe(true);
    sLowCap.cardMods.fieldRepairUsedInTide = 17.0; // only 1.0 HP left < 1.5 HP
    injectAsher(sLowCap, { x: TURRET_X, y: roadDistToY(240), hp: 5_000, maxHp: 5_000 });
    holdFireForTicks(sLowCap, 90);
    expect(sLowCap.cardMods.fieldRepairUsedInTide).toBeCloseTo(18, 2);
    expect(sLowCap.cardMods.fieldRepairCurrentHoldRepairedHp).toBeCloseTo(1.0, 2);
    expect(sLowCap.cardMods.fieldRepairRepairedDuringCurrentHold).toBeUndefined();

    // Subcase [R90-3]: #51 slag_plate_converter converts field repair into barrier (actual hull HP restored === 0)
    // -> barrier forging stays intact while post-hold empower NEVER arms!
    const sSlag = createArenaState(
      80104,
      'ashrain',
      [empowerCard],
      { heatPerShot: 0, coolRate: 0 },
      { maxHp: 100, hp: 70 },
    );
    expect(applyUpgradeCard(sSlag, empowerCard.id, pool)).toBe(true);
    expect(applyUpgradeCard(sSlag, 'survival-slag-plate-converter', pool)).toBe(true);
    injectAsher(sSlag, { x: TURRET_X, y: roadDistToY(240), hp: 5_000, maxHp: 5_000 });
    holdFireForTicks(sSlag, 44);
    expect(sSlag.hp).toBe(70);
    expect(sSlag.cardMods.ventBarrierHp).toBeGreaterThan(0);
    expect(sSlag.cardMods.fieldRepairCurrentHoldRepairedHp).toBeUndefined();
    expect(sSlag.cardMods.fieldRepairRepairedDuringCurrentHold).toBeUndefined();
  });

  it('R80-1c: conditionally hashes fieldRepairPostHoldReadyTicks & fieldRepairCurrentHoldRepairedHp with 0 default drift and mid-hold JSON round-trip determinism', () => {
    const probe = createArenaState(80105, 'ashrain', [empowerCard], {}, { maxHp: 100, hp: 70 });
    const hBase = hashSimState(probe);
    probe.cardMods.fieldRepairPostHoldReadyTicks = 0;
    probe.cardMods.fieldRepairCurrentHoldRepairedHp = 0;
    expect(hashSimState(probe)).toBe(hBase);

    probe.cardMods.fieldRepairPostHoldReadyTicks = 15;
    const hReady = hashSimState(probe);
    expect(hReady).not.toBe(hBase);

    probe.cardMods.fieldRepairCurrentHoldRepairedHp = 0.88;
    const hRep = hashSimState(probe);
    expect(hRep).not.toBe(hReady);

    // Mid-hold JSON round-trip determinism across arming boundary (tick 36 -> 50)
    const sLive = createArenaState(
      80106,
      'ashrain',
      [empowerCard],
      { heatPerShot: 0, coolRate: 0 },
      { maxHp: 100, hp: 70 },
    );
    expect(applyUpgradeCard(sLive, empowerCard.id, pool)).toBe(true);
    injectAsher(sLive, { x: TURRET_X, y: roadDistToY(240), hp: 5_000, maxHp: 5_000 });
    holdFireForTicks(sLive, 36);
    expect(sLive.cardMods.fieldRepairPostHoldReadyTicks).toBe(36);
    expect(sLive.cardMods.fieldRepairCurrentHoldRepairedHp).toBeGreaterThan(0);

    const sClone = JSON.parse(JSON.stringify(sLive)) as SimState;
    expect(hashSimState(sClone)).toBe(hashSimState(sLive));

    for (let t = 0; t < 20; t += 1) {
      const inp: SimInput = { aimX: TURRET_X, aimY: roadDistToY(240), holdFire: t >= 12 };
      stepSim(sLive, inp);
      stepSim(sClone, inp);
      expect(hashSimState(sClone)).toBe(hashSimState(sLive));
    }
    expect(sLive.cardMods.fieldRepairPostHoldEmpowerTicksLeft).toBeGreaterThan(0);
  });

  it('R80-2: entering overheat immediately clears active fieldRepairPostHoldEmpowerTicksLeft so short-lock overheat builds never carry empower out of overheat', () => {
    const s = createArenaState(
      80201,
      'ashrain',
      [empowerCard],
      {
        damage: 100,
        projectileCount: 1,
        projectileSpeed: 40_000,
        maxHeat: 100,
        heatPerShot: 60,
        coolRate: 0,
        overheatCoolRate: 600, // very short lock (unlocks in ~8 ticks, well under 90 ticks!)
        overheatUnlockRatio: 0.25,
      },
      { maxHp: 100, hp: 70, baseArmorShred: 0 },
    );
    expect(applyUpgradeCard(s, empowerCard.id, pool)).toBe(true);
    const target = injectAsher(s, {
      x: TURRET_X,
      y: roadDistToY(240),
      hp: 10_000,
      maxHp: 10_000,
      armor: 50,
      hardness: 0.5,
    });

    // Hold 45 ticks to genuinely arm empower
    holdFireForTicks(s, 45);
    expect(s.cardMods.fieldRepairRepairedDuringCurrentHold).toBe(true);

    // Shot 1: starts 90-tick empower window (heat 0 -> 60, not overheated)
    s.turret.fireCooldown = 0;
    stepSim(s, { aimX: TURRET_X, aimY: roadDistToY(240), holdFire: true });
    expect(s.turret.overheated).toBe(false);
    expect(s.cardMods.fieldRepairPostHoldEmpowerTicksLeft).toBe(90);

    // Shot 2: triggers overheat (heat 60 -> 100 >= maxHeat) -> MUST immediately wipe active empower timer!
    s.turret.fireCooldown = 0;
    stepSim(s, { aimX: TURRET_X, aimY: roadDistToY(240), holdFire: true });
    expect(s.turret.overheated).toBe(true);
    expect(s.cardMods.fieldRepairPostHoldEmpowerTicksLeft).toBeUndefined();
    expect(s.cardMods.fieldRepairRepairedDuringCurrentHold).toBeUndefined();
    expect(s.cardMods.fieldRepairPostHoldReadyTicks).toBeUndefined();
    expect(s.cardMods.fieldRepairCurrentHoldRepairedHp).toBeUndefined();

    // Wait for short overheat unlock (set full HP so hold cannot re-arm)
    s.hp = s.maxHp;
    for (let t = 0; t < 20 && s.turret.overheated; t += 1) {
      stepSim(s, { aimX: TURRET_X, aimY: roadDistToY(240), holdFire: false });
    }
    expect(s.turret.overheated).toBe(false);
    expect(s.cardMods.fieldRepairPostHoldEmpowerTicksLeft).toBeUndefined();

    // Post-overheat shot MUST be unempowered (50 dmg against armor 50)
    const hpBefore = target.hp;
    s.turret.fireCooldown = 0;
    stepSim(s, { aimX: TURRET_X, aimY: roadDistToY(240), holdFire: true });
    expect(hpBefore - target.hp).toBeCloseTo(50, 2);
  });

  it('R157-3: #15 counter-salvo and non-combat / !hasEngageableAsher hold breaks clear armed & ready/repaired state, while wantsFire during fireCooldown still lets resumed volley fire empowered', () => {
    // 1. #15 counter-salvo clears fieldRepairRepairedDuringCurrentHold + readyTicks + repairedHp
    const sCounter = createArenaState(
      80301,
      'ridgebreaker',
      [empowerCard],
      { damage: 100, range: 980, heatPerShot: 0, coolRate: 0 },
      { maxHp: 100, hp: 70, baseArmorShred: 0 },
    );
    expect(applyUpgradeCard(sCounter, 'survival-reactive-counterbarrage', pool)).toBe(true);
    expect(applyUpgradeCard(sCounter, empowerCard.id, pool)).toBe(true);
    const spitter = injectAsher(sCounter, {
      x: TURRET_X,
      y: roadDistToY(380),
      hp: 5_000,
      maxHp: 5_000,
      contactDamage: 10,
      stopRange: 500,
      rangedCooldownTicks: 46, // bites right after 45 ticks of genuine ready hold!
      rangedAttackIntervalTicks: 120,
    });
    holdFireForTicks(sCounter, 45);
    expect(sCounter.cardMods.fieldRepairRepairedDuringCurrentHold).toBe(true);
    expect(sCounter.cardMods.fieldRepairPostHoldReadyTicks).toBe(45);
    expect(sCounter.cardMods.fieldRepairCurrentHoldRepairedHp!).toBeGreaterThanOrEqual(1.5);

    stepSim(sCounter, { aimX: TURRET_X, aimY: roadDistToY(380), holdFire: false });
    expect(spitter.hp).toBeLessThan(5_000);
    expect(sCounter.cardMods.fieldRepairHoldTicks).toBe(0);
    expect(sCounter.cardMods.fieldRepairRepairedDuringCurrentHold).toBeUndefined();
    expect(sCounter.cardMods.fieldRepairPostHoldReadyTicks).toBeUndefined();
    expect(sCounter.cardMods.fieldRepairCurrentHoldRepairedHp).toBeUndefined();
    expect(sCounter.cardMods.fieldRepairPostHoldEmpowerTicksLeft).toBeUndefined();

    // 2. !hasEngageableAsher breaks hold -> clears armed + readyTicks + repairedHp
    const sNoTarget = createArenaState(
      80302,
      'ashrain',
      [empowerCard],
      { heatPerShot: 0, coolRate: 0 },
      { maxHp: 100, hp: 70 },
    );
    expect(applyUpgradeCard(sNoTarget, empowerCard.id, pool)).toBe(true);
    const tgt = injectAsher(sNoTarget, { x: TURRET_X, y: roadDistToY(240), hp: 5_000, maxHp: 5_000 });
    holdFireForTicks(sNoTarget, 45);
    expect(sNoTarget.cardMods.fieldRepairRepairedDuringCurrentHold).toBe(true);
    // Remove engageable targets -> next hold tick has !hasEngageableAsher -> must wipe armed state!
    tgt.hp = 0;
    sNoTarget.ashers.length = 0;
    stepSim(sNoTarget, { aimX: TURRET_X, aimY: roadDistToY(240), holdFire: false });
    expect(sNoTarget.cardMods.fieldRepairHoldTicks).toBe(0);
    expect(sNoTarget.cardMods.fieldRepairRepairedDuringCurrentHold).toBeUndefined();
    expect(sNoTarget.cardMods.fieldRepairPostHoldReadyTicks).toBeUndefined();
    expect(sNoTarget.cardMods.fieldRepairCurrentHoldRepairedHp).toBeUndefined();

    // 3. Pressing wantsFire=true while fireCooldown > 0 AFTER genuinely arming STILL delivers empower on the resumed shot!
    const sResume = createArenaState(
      80303,
      'ashrain',
      [empowerCard],
      { damage: 100, projectileCount: 1, projectileSpeed: 40_000, heatPerShot: 0, coolRate: 0 },
      { maxHp: 100, hp: 70, baseArmorShred: 0 },
    );
    expect(applyUpgradeCard(sResume, empowerCard.id, pool)).toBe(true);
    injectAsher(sResume, { x: TURRET_X, y: roadDistToY(240), hp: 5_000, maxHp: 5_000 });
    holdFireForTicks(sResume, 45);
    expect(sResume.cardMods.fieldRepairRepairedDuringCurrentHold).toBe(true);
    sResume.turret.fireCooldown = 4 / TICK_RATE;
    stepSim(sResume, { aimX: TURRET_X, aimY: roadDistToY(240), holdFire: true });
    expect(sResume.turret.shotsFired).toBe(0);
    expect(sResume.cardMods.fieldRepairRepairedDuringCurrentHold).toBe(true);
    for (let t = 0; t < 5; t += 1) {
      stepSim(sResume, { aimX: TURRET_X, aimY: roadDistToY(240), holdFire: true });
    }
    expect(sResume.turret.shotsFired).toBeGreaterThanOrEqual(1);
    expect(sResume.cardMods.fieldRepairRepairedDuringCurrentHold).toBeUndefined();
    expect(sResume.cardMods.fieldRepairPostHoldEmpowerTicksLeft).toBeGreaterThan(0);
  });
});

describe('Core Slice AR — Suite 2: R80-3 (#10 corpse_shrapnel_burst triggers on #35/#36/#55 kills with anti-storm cap & compaction)', () => {
  const shrapRadiusPx = SHRAPNEL_EFF.radius * ROAD_TO_WORLD_SCALE;
  const overkillRadiusPx = OVERKILL_EFF.radiusRoadUnits * ROAD_TO_WORLD_SCALE;
  const emberRadiusPx = EMBER_EFF.blastRadiusRoadUnits * ROAD_TO_WORLD_SCALE;

  it('R80-3a: #35 overkill_blast kill triggers 1st-layer #10 shrapnel onto neighbor, blocks 2nd-layer cascade, and compacts all corpses', () => {
    const s = createArenaState(
      80401,
      'ridgebreaker',
      [],
      { damage: 160, pierce: 0, projectileSpeed: 20_000, heatPerShot: 0, coolRate: 0 },
    );
    expect(applyUpgradeCard(s, 'ballistics-shrapnel-deathburst', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(s, 'ballistics-overkill-concussion', FULL_POOL)).toBe(true);

    // A killed by direct shot -> #35 cone kills B (outside A's #10 reach, inside A's #35 cone)
    // -> B's 1st-layer #10 shrapnel kills C (outside A's #35 cone, inside B's #10 reach)
    // -> C is at depth 2 -> D (inside C's #10 reach, outside B's) MUST stay untouched!
    const shrapReach = shrapRadiusPx + 28;
    const step = Math.floor(shrapReach * 0.78);
    const aToB = Math.min(Math.floor(overkillRadiusPx + 10), Math.ceil(shrapReach + 12));
    expect(aToB).toBeGreaterThan(shrapReach);
    expect(aToB).toBeLessThanOrEqual(overkillRadiusPx + 14);
    expect(aToB + step).toBeGreaterThan(overkillRadiusPx + 14);

    const a = injectAsher(s, { x: TURRET_X, y: 600, hp: 10, maxHp: 10, radius: 14 });
    const b = injectAsher(s, { x: TURRET_X, y: a.y - aToB, hp: 10, maxHp: 400, radius: 14 });
    const expectedShrapDmg = b.maxHp * SHRAPNEL_EFF.maxHpDamageRatio;
    const lethalC = Math.max(1, Math.floor(expectedShrapDmg - 2));
    const c = injectAsher(s, { x: TURRET_X, y: b.y - step, hp: lethalC, maxHp: 400, radius: 14 });
    const d = injectAsher(s, { x: TURRET_X, y: c.y - step, hp: 500, maxHp: 500, radius: 14 });

    for (let t = 0; t < 10; t += 1) {
      stepSim(s, { aimX: a.x, aimY: a.y, holdFire: t === 0 });
    }

    expect(a.hp).toBe(0);
    expect(b.hp, '#35 overkill cone killed B').toBe(0);
    expect(c.hp, 'B kill via #35 MUST trigger 1st-layer #10 shrapnel killing C').toBe(0);
    expect(d.hp, '2nd-layer cascade from C MUST remain blocked').toBe(500);
    expect(s.ashers.every((x) => x.hp > 0), 'zero dead corpses left in state.ashers').toBe(true);
  });

  it('R80-3b: #36 ember_detonate kill (hold-fire detonation & 4-stack overload) triggers 1st-layer #10 shrapnel, blocks 2nd-layer cascade, and compacts corpses', () => {
    const shrapReach = shrapRadiusPx + 28;
    const hop = Math.floor(shrapReach * 0.85);
    const emberDist = Math.min(Math.floor(emberRadiusPx + 6), Math.floor(shrapReach * 0.85));

    // Subcase 1: intentional hold-fire ember detonation in stepTurretPostFireExpansion
    const sHold = createArenaState(80402, 'ridgebreaker', [], { damage: 80, heatPerShot: 0, coolRate: 0 });
    expect(applyUpgradeCard(sHold, 'ballistics-shrapnel-deathburst', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(sHold, 'ballistics-ember-detonator', FULL_POOL)).toBe(true);

    const carrier = injectAsher(sHold, {
      x: TURRET_X,
      y: 480,
      hp: 500,
      maxHp: 500,
      radius: 14,
      emberChargeCount: 2,
      emberChargeTicksLeft: 300,
    });
    const victimB = injectAsher(sHold, {
      x: carrier.x + emberDist,
      y: 480,
      hp: 5,
      maxHp: 200,
      radius: 14,
    });
    const shrapDmgB = victimB.maxHp * SHRAPNEL_EFF.maxHpDamageRatio;
    const lethalC = Math.max(1, Math.floor(shrapDmgB - 2));
    const chainC = injectAsher(sHold, {
      x: victimB.x + hop,
      y: 480,
      hp: lethalC,
      maxHp: 200,
      radius: 14,
    });
    const bystanderD = injectAsher(sHold, {
      x: chainC.x + hop,
      y: 480,
      hp: 200,
      maxHp: 200,
      radius: 14,
    });
    expect(chainC.x - carrier.x).toBeGreaterThan(emberRadiusPx + chainC.radius);
    sHold.expansionMods!.globalEmberChargeCount = 2;

    for (let t = 0; t < 40; t += 1) {
      stepSim(sHold, { aimX: TURRET_X, aimY: 480, holdFire: false });
      if (victimB.hp <= 0) break;
    }
    expect(carrier.hp, 'carrier survived ember detonation').toBeGreaterThan(0);
    expect(victimB.hp, '#36 hold-fire detonation killed victimB').toBe(0);
    expect(chainC.hp, '#36 kill MUST trigger 1st-layer #10 shrapnel killing chainC').toBe(0);
    expect(bystanderD.hp, '2nd-layer cascade onto bystanderD MUST remain blocked').toBe(200);
    expect(
      sHold.ashers.some((x) => x.id === chainC.id),
      'shrapnel-killed chainC MUST be compacted immediately during stepTurretPostFireExpansion',
    ).toBe(false);
    expect(sHold.ashers.every((x) => x.hp > 0)).toBe(true);

    // Subcase 2: 4-stack auto-overload in onMainHitAsherExpansion (carrier survives)
    const sOver = createArenaState(80403, 'ridgebreaker', [], {
      damage: 40,
      pierce: 0,
      projectileSpeed: 20_000,
      heatPerShot: 0,
      coolRate: 0,
    });
    expect(applyUpgradeCard(sOver, 'ballistics-shrapnel-deathburst', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(sOver, 'ballistics-ember-detonator', FULL_POOL)).toBe(true);
    const maxCharges = EMBER_EFF.maxChargesPerTarget;
    const oCarrier = injectAsher(sOver, {
      x: TURRET_X,
      y: 480,
      hp: 1_000,
      maxHp: 1_000,
      radius: 14,
      emberChargeCount: maxCharges - 1,
      emberChargeTicksLeft: 300,
      emberLastAttachTick: -999,
    });
    const oVictim = injectAsher(sOver, {
      x: oCarrier.x + emberDist,
      y: 480,
      hp: 5,
      maxHp: 200,
      radius: 14,
    });
    const oChain = injectAsher(sOver, {
      x: oVictim.x + hop,
      y: 480,
      hp: lethalC,
      maxHp: 200,
      radius: 14,
    });
    const oD = injectAsher(sOver, {
      x: oChain.x + hop,
      y: 480,
      hp: 200,
      maxHp: 200,
      radius: 14,
    });
    sOver.expansionMods!.globalEmberChargeCount = maxCharges - 1;
    for (let t = 0; t < 10; t += 1) {
      stepSim(sOver, { aimX: oCarrier.x, aimY: oCarrier.y, holdFire: t === 0 });
    }
    expect(oCarrier.hp).toBeGreaterThan(0);
    expect(oVictim.hp).toBe(0);
    expect(oChain.hp, '#36 overload kill triggers 1st-layer #10 shrapnel').toBe(0);
    expect(oD.hp, '2nd-layer cascade blocked on #36 overload').toBe(200);
    expect(sOver.ashers.every((x) => x.hp > 0)).toBe(true);
  });

  it('R80-3c: #55 shoulder_autocannon (deployable_shot) kill triggers 1st-layer #10 shrapnel, blocks 2nd-layer cascade, and compacts corpses', () => {
    const shrapReach = shrapRadiusPx + 28;
    const hop = Math.floor(shrapReach * 0.85);
    const s = createArenaState(80404, 'ridgebreaker', [], { heatPerShot: 0, coolRate: 0 });
    expect(applyUpgradeCard(s, 'ballistics-shrapnel-deathburst', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(s, 'chassis-shoulder-autocannon', FULL_POOL)).toBe(true);
    s.expansionMods!.shoulderAmmoCharges = 1;
    for (const d of s.deployables) {
      d.actionCooldownTicks = 0;
    }

    const victimB = injectAsher(s, {
      x: 110,
      y: 720,
      hp: Math.max(1, Math.floor(SHOULDER_EFF.turretDamage * 0.4)),
      maxHp: 200,
      radius: 14,
    });
    const shrapDmgB = victimB.maxHp * SHRAPNEL_EFF.maxHpDamageRatio;
    const lethalC = Math.max(1, Math.floor(shrapDmgB - 2));
    const chainC = injectAsher(s, {
      x: victimB.x + hop,
      y: 720,
      hp: lethalC,
      maxHp: 200,
      radius: 14,
    });
    const bystanderD = injectAsher(s, {
      x: chainC.x + hop,
      y: 720,
      hp: 200,
      maxHp: 200,
      radius: 14,
    });

    for (let t = 0; t < 40; t += 1) {
      stepSim(s, { aimX: TURRET_X, aimY: 200, holdFire: false, throttleTier: 0 });
      if (victimB.hp <= 0) break;
    }

    expect(victimB.hp, '#55 shoulder cannon killed victimB').toBe(0);
    expect(chainC.hp, '#55 kill MUST trigger 1st-layer #10 shrapnel killing chainC').toBe(0);
    expect(bystanderD.hp, '2nd-layer cascade onto bystanderD MUST remain blocked').toBe(200);
    expect(s.ashers.every((x) => x.hp > 0), 'zero dead corpses left in state.ashers').toBe(true);
  });
});

describe('Core Slice AR — Suite 3: R157-4 (returning_blade hover phase #56/#57 radial distSq spatial arbitration)', () => {
  const BOTH_CARDS = ['ballistics-arc-pylon-beacon', 'ballistics-slag-mine-stake'] as const;

  function setupHoverBlade(
    seed: number,
    pierce: number,
    cards: readonly string[] = BOTH_CARDS,
  ): { state: SimState; bx: number; by: number; hoverRadius: number } {
    const s = createArenaState(
      seed,
      'tidereel',
      [],
      { pierce, damage: 100, heatPerShot: 0, coolRate: 0 },
    );
    for (const id of cards) {
      expect(applyUpgradeCard(s, id, FULL_POOL)).toBe(true);
    }
    s.turret.fireCooldown = 0;
    for (let t = 0; t < 120; t += 1) {
      stepSim(s, { aimX: TURRET_X, aimY: 280, holdFire: t === 0, throttleTier: 1 });
      const p = s.projectiles[0];
      if (p?.bladePhase === 'hover') {
        const hoverRadius = Math.max(p.radius, p.blastRadius ?? 0);
        return { state: s, bx: p.x, by: p.y, hoverRadius };
      }
    }
    throw new Error('tidereel blade did not reach hover phase within 120 ticks');
  }

  it('R157-4a: hover pierce=0 fires 2px-close armed #57 slag_mine_stake BEFORE 32px-far hover enemy so far enemy cannot starve the mine', () => {
    const { state, bx, by, hoverRadius } = setupHoverBlade(80501, 0);
    const farDist = Math.min(hoverRadius + 10, 32);
    // Far enemy inside hover reach (hoverRadius + 14) but outside mine dist (2px)
    const farEnemy = injectAsher(state, {
      x: bx + farDist,
      y: by,
      hp: 1_000,
      maxHp: 1_000,
      radius: 14,
    });
    const closeMine = makeSlagMine(9501, bx + 2, by, 1, state.tick - 5);
    state.deployables.push(closeMine);

    const evs = stepSim(state, { aimX: TURRET_X, aimY: 280, holdFire: false });
    const mineDets = evs.filter(
      (e): e is SlagMineDetonateEvent => e.type === 'slag_mine_detonate',
    );
    const detIdx = evs.findIndex((e) => e.type === 'slag_mine_detonate');
    const directBladeHits = evs
      .slice(detIdx + 1)
      .filter((e): e is HitEvent => e.type === 'hit' && e.targetId === farEnemy.id);

    expect(mineDets.length, '2px-close armed #57 mine MUST detonate before far enemy').toBe(1);
    expect(mineDets[0]!.empowered).toBe(true);
    expect(directBladeHits.length, '0-pierce blade consumed by #57 must NOT directly hit far enemy').toBe(0);
    expect(state.projectiles[0]!.pierceLeft).toBe(-1);
  });

  it('R157-4b: hover pierce=0 fires 2px-close ready #56 arc_pylon BEFORE 32px-far hover enemy', () => {
    const { state, bx, by, hoverRadius } = setupHoverBlade(80502, 0, ['ballistics-arc-pylon-beacon']);
    const farDist = Math.min(hoverRadius + 10, 32);
    const farEnemy = injectAsher(state, {
      x: bx + farDist,
      y: by,
      hp: 1_000,
      maxHp: 1_000,
      radius: 14,
    });
    const closePylon = makePylon(9502, bx + 2, by, state.tick - 5);
    state.deployables.push(closePylon);

    const evs = stepSim(state, { aimX: TURRET_X, aimY: 280, holdFire: false });
    const arcIdx = evs.findIndex((e) => e.type === 'arc_chain' && e.viaPylon === true);
    const bladeHitIdx = evs.findIndex(
      (e, idx) => idx > arcIdx && e.type === 'hit' && e.targetId === farEnemy.id,
    );

    expect(arcIdx, '2px-close #56 pylon MUST fire before far hover enemy').toBeGreaterThanOrEqual(0);
    expect(bladeHitIdx, 'pass-through pylon still lets blade hit surviving far enemy afterward').toBeGreaterThan(arcIdx);
  });

  it('R157-4c: hover pierce=1 enforces radial distSq order (#57 2px -> #56 18px -> surviving enemy 32px) AND preserves empty-pylon protection when closer #57 kills lone fragile hover enemy', () => {
    // Subcase 1: surviving enemy -> exact event order slag_mine_detonate < arc_chain < direct blade hit
    const surv = setupHoverBlade(80503, 1);
    const farDist = Math.min(surv.hoverRadius + 10, 32);
    const tank = injectAsher(surv.state, {
      x: surv.bx + farDist,
      y: surv.by,
      hp: 1_000,
      maxHp: 1_000,
      radius: 14,
    });
    surv.state.deployables.push(
      makePylon(9503, surv.bx - 18, surv.by, surv.state.tick - 5),
      makeSlagMine(9504, surv.bx + 2, surv.by, 1, surv.state.tick - 5),
    );
    const evSurv = stepSim(surv.state, { aimX: TURRET_X, aimY: 280, holdFire: false });
    const detIdx = evSurv.findIndex((e) => e.type === 'slag_mine_detonate');
    const arcIdx = evSurv.findIndex((e) => e.type === 'arc_chain' && e.viaPylon === true);
    const directHitIdx = evSurv.findIndex(
      (e, idx) => idx > arcIdx && e.type === 'hit' && e.targetId === tank.id,
    );
    expect(detIdx).toBeGreaterThanOrEqual(0);
    expect(arcIdx).toBeGreaterThan(detIdx);
    expect(directHitIdx).toBeGreaterThan(arcIdx);

    // Subcase 2: lone 10 HP fragile enemy -> closer #57 kills it before #56 -> empty-pylon keeps cooldown === 0!
    const kill = setupHoverBlade(80504, 1);
    const fragile = injectAsher(kill.state, {
      x: kill.bx + farDist,
      y: kill.by,
      hp: 10,
      maxHp: 10,
      radius: 14,
    });
    const pylon = makePylon(9505, kill.bx - 18, kill.by, kill.state.tick - 5);
    kill.state.deployables.push(
      pylon,
      makeSlagMine(9506, kill.bx + 2, kill.by, 1, kill.state.tick - 5),
    );
    const evKill = stepSim(kill.state, { aimX: TURRET_X, aimY: 280, holdFire: false });
    expect(evKill.filter((e) => e.type === 'slag_mine_detonate').length).toBe(1);
    expect(fragile.hp).toBe(0);
    expect(evKill.filter((e) => e.type === 'arc_chain' && e.viaPylon === true).length).toBe(0);
    expect(pylon.relayCooldownTicks).toBe(0);
    expect(kill.state.expansionMods!.pylonGlobalRelayCooldownTicks).toBe(0);
  });

  it('R157-4d: reverse radial order (closer enemy 6px beats farther #57 26px on pierce=0), exact distSq tie favors #56, and mid-hover JSON round-trip stays bit-identical', () => {
    // 1. Closer enemy (6px) beats farther #57 (26px) on pierce=0
    const rev = setupHoverBlade(80505, 0);
    const closeEnemy = injectAsher(rev.state, {
      x: rev.bx + 6,
      y: rev.by,
      hp: 1_000,
      maxHp: 1_000,
      radius: 14,
    });
    const farMine = makeSlagMine(9507, rev.bx - 26, rev.by, 1, rev.state.tick - 5);
    rev.state.deployables.push(farMine);
    const evRev = stepSim(rev.state, { aimX: TURRET_X, aimY: 280, holdFire: false });
    expect(closeEnemy.hp).toBeLessThan(1_000);
    expect(
      evRev.filter((e) => e.type === 'slag_mine_detonate').length,
      'farther #57 at 26px must NOT trigger after closer 6px enemy consumed 0-pierce blade',
    ).toBe(0);
    expect(rev.state.deployables.some((d) => d.id === 9507)).toBe(true);

    // 2. Exact distSq tie between #56 and #57 tie-breaks #56 first, AND JSON round-trip bit-identical
    const tieA = setupHoverBlade(80506, 1);
    const farDist = Math.min(tieA.hoverRadius + 10, 32);
    injectAsher(tieA.state, { x: tieA.bx + farDist, y: tieA.by, hp: 1_000, maxHp: 1_000, radius: 14 });
    tieA.state.deployables.push(
      makeSlagMine(9508, tieA.bx - 12, tieA.by, 1, tieA.state.tick - 5),
      makePylon(9509, tieA.bx + 12, tieA.by, tieA.state.tick - 5),
    );
    const tieB = JSON.parse(JSON.stringify(tieA.state)) as SimState;
    expect(hashSimState(tieB)).toBe(hashSimState(tieA.state));

    const evA = stepSim(tieA.state, { aimX: TURRET_X, aimY: 280, holdFire: false });
    const evB = stepSim(tieB, { aimX: TURRET_X, aimY: 280, holdFire: false });
    const arcIdx = evA.findIndex((e) => e.type === 'arc_chain' && e.viaPylon === true);
    const detIdx = evA.findIndex((e) => e.type === 'slag_mine_detonate');
    expect(arcIdx).toBeGreaterThanOrEqual(0);
    expect(detIdx).toBeGreaterThan(arcIdx);
    expect(hashSimState(tieB)).toBe(hashSimState(tieA.state));
    expect(evB).toEqual(evA);
  });

  it('R157-4e: closer #56 relay causing Boss charge_interrupt pushback out of hover range prevents phantom direct blade hit', () => {
    const { state, bx, by, hoverRadius } = setupHoverBlade(80507, 1, ['ballistics-arc-pylon-beacon']);
    const bossRadius = 38;
    // Place charging Boss just inside hover reach (hoverRadius + bossRadius - 4), so 40px upward pushback moves it strictly outside hover reach!
    const bossStartY = by - (hoverRadius + bossRadius - 4);
    const boss = injectAsher(state, {
      kind: 'tidebringer-ironspine',
      name: '铁脊执潮者',
      archetype: 'warden',
      x: bx,
      y: bossStartY,
      radius: bossRadius,
      hp: 500,
      maxHp: 560,
      shield: 0,
      maxShield: 157,
      armor: 0,
      hardness: 0.45,
      baseHardness: 0.45,
      kbResist: 0.85,
      isBoss: true,
      entranceComplete: true,
      formIndex: 3,
      tidebringerId: 'tidebringer-ironspine',
      summonCooldownTicks: 999,
      pressureCooldownTicks: 999,
      telegraphKind: 'lunge_surge',
      telegraphTicksLeft: 30,
      telegraphTotalTicks: 45,
      telegraphDamageTaken: 33,
      telegraphShieldDamageTaken: 0,
      chargeInterruptThresholdRatio: 0.06,
      chargeInterruptPushbackPx: 40,
    });
    // Closer pylon at dist=2px (< boss dist ~60px) relays and interrupts the Boss!
    state.deployables.push(makePylon(9510, bx + 2, by, state.tick - 5));

    const evs = stepSim(state, { aimX: TURRET_X, aimY: 280, holdFire: false });
    const arcIdx = evs.findIndex((e) => e.type === 'arc_chain' && e.viaPylon === true);
    const interrupts = evs.filter(
      (e): e is BossAbilityEvent =>
        e.type === 'boss_ability' && e.abilityKind === 'charge_interrupt' && e.phase === 'trigger',
    );
    const allBossHits = evs.filter(
      (e): e is HitEvent => e.type === 'hit' && e.targetId === boss.id,
    );

    expect(arcIdx).toBeGreaterThanOrEqual(0);
    expect(interrupts.length).toBe(1);
    expect(boss.y).toBeLessThan(bossStartY - 10);
    expect(
      allBossHits.length,
      'Boss pushed outside hoverRadius by closer #56 relay must take ONLY the 1 pylon relay hit (0 direct blade hit before or after)',
    ).toBe(1);
  });

  it('R157-4f [AR-R1-1]: post-hit displacement inside hover (#40 shatter cone OR #10 -> Boss charge_interrupt) re-sorts remaining hoverTargets by live distSq so closer E3 beats farther #57 mine', () => {
    // Subcase 1: #40 shatter_breach_cone pushes E2 (12px -> ~35px) farther than E3 (20px) and #57 mine (28px)
    const { state: s1, bx: bx1, by: by1 } = setupHoverBlade(80508, 1, [
      'ballistics-shatter-breach-charge',
      'ballistics-slag-mine-stake',
    ]);
    const e1 = injectAsher(s1, {
      x: bx1,
      y: by1 - 5,
      hp: 1_000,
      maxHp: 1_000,
      shield: 10,
      maxShield: 10,
      shieldBlocksPierce: false,
      radius: 14,
      kbResist: 1,
    });
    const e2 = injectAsher(s1, {
      x: bx1,
      y: by1 - 12,
      hp: 1_000,
      maxHp: 1_000,
      radius: 14,
      kbResist: 0.5,
    });
    const e3 = injectAsher(s1, {
      x: bx1 + 20,
      y: by1,
      hp: 1_000,
      maxHp: 1_000,
      radius: 14,
      kbResist: 1,
    });
    s1.deployables.push(makeSlagMine(9511, bx1 - 28, by1, 1, s1.tick - 5));

    const ev1 = stepSim(s1, { aimX: TURRET_X, aimY: 280, holdFire: false });
    const e2DistAfter1 = Math.hypot(e2.x - bx1, e2.y - by1);
    expect(e2DistAfter1, '#40 shatter cone must knock E2 farther than E3 (20px) and mine (28px)').toBeGreaterThan(28);
    expect(
      ev1.some((e) => e.type === 'hit' && e.targetId === e1.id),
      'E1 (5px) must be hit first',
    ).toBe(true);
    expect(
      ev1.some((e) => e.type === 'hit' && e.targetId === e3.id),
      'closer E3 (20px) MUST be hit before farther #57 mine (28px) after E2 was displaced',
    ).toBe(true);
    expect(
      ev1.filter((e) => e.type === 'slag_mine_detonate').length,
      'blade with pierce=1 expended on E1 (5px) and E3 (20px) must NOT detonate farther #57 mine (28px)',
    ).toBe(0);
    expect(s1.deployables.some((d) => d.id === 9511)).toBe(true);

    // Subcase 2: Base #10 shrapnel -> Boss charge_interrupt pushes charging Boss (12px -> >40px) farther than E3 (20px) & #57 mine (28px)
    const { state: s2, bx: bx2, by: by2 } = setupHoverBlade(80509, 1, [
      'ballistics-shrapnel-deathburst',
      'ballistics-slag-mine-stake',
    ]);
    const b1 = injectAsher(s2, {
      x: bx2,
      y: by2 - 5,
      hp: 10,
      maxHp: 400,
      radius: 14,
      kbResist: 1,
    });
    const boss = injectAsher(s2, {
      kind: 'tidebringer-ironspine',
      name: '铁脊执潮者',
      archetype: 'warden',
      x: bx2,
      y: by2 - 12,
      radius: 38,
      hp: 500,
      maxHp: 560,
      shield: 0,
      maxShield: 157,
      armor: 0,
      hardness: 0.45,
      baseHardness: 0.45,
      kbResist: 0.85,
      isBoss: true,
      entranceComplete: true,
      formIndex: 3,
      tidebringerId: 'tidebringer-ironspine',
      summonCooldownTicks: 999,
      pressureCooldownTicks: 999,
      telegraphKind: 'lunge_surge',
      telegraphTicksLeft: 30,
      telegraphTotalTicks: 45,
      telegraphDamageTaken: 33,
      telegraphShieldDamageTaken: 0,
      chargeInterruptThresholdRatio: 0.06,
      chargeInterruptPushbackPx: 40,
    });
    const b3 = injectAsher(s2, {
      x: bx2 + 20,
      y: by2,
      hp: 1_000,
      maxHp: 1_000,
      radius: 14,
      kbResist: 1,
    });
    s2.deployables.push(makeSlagMine(9512, bx2 - 28, by2, 1, s2.tick - 5));

    const ev2 = stepSim(s2, { aimX: TURRET_X, aimY: 280, holdFire: false });
    expect(b1.hp).toBe(0);
    expect(
      ev2.some(
        (e) =>
          e.type === 'boss_ability' &&
          e.abilityKind === 'charge_interrupt' &&
          e.phase === 'trigger',
      ),
      '#10 shrapnel from b1 kill must trigger Boss charge_interrupt',
    ).toBe(true);
    expect(Math.hypot(boss.x - bx2, boss.y - by2)).toBeGreaterThan(28);
    expect(
      ev2.some((e) => e.type === 'hit' && e.targetId === b3.id),
      'closer b3 (20px) MUST be hit before farther #57 mine (28px) after Boss was displaced',
    ).toBe(true);
    expect(
      ev2.filter((e) => e.type === 'slag_mine_detonate').length,
      'blade with pierce=1 expended on b1 (5px) and b3 (20px) must NOT detonate farther #57 mine (28px)',
    ).toBe(0);
  });
});

describe('Core Slice AR — Suite 4: @tide-sys #20 mutual_fragility_pact optional killHeatRefund contract', () => {
  it('Fragility-a: refunds non-overheated heat on kill, syncs inRedlineZone, clamps >= 0, and wastes 0 budget at 0 heat', () => {
    const card = makeFragilityCard('ar-frag-basic', { killHeatRefund: 1.0 });
    const s = createArenaState(
      80601,
      'ashrain',
      [card],
      {
        damage: 200,
        projectileCount: 1,
        projectileSpeed: 40_000,
        maxHeat: 100,
        heatPerShot: 0,
        coolRate: 0,
      },
    );
    expect(applyUpgradeCard(s, card.id, [...FULL_POOL, card])).toBe(true);
    expect(s.cardMods.mutualFragilityKillHeatRefund).toBe(
      MUTUAL_FRAGILITY_HEAT_REFUND_CAP_PER_SEC,
    );

    // 1. Kill at 70.5 heat (inside redline >= 70) refunds cap -> exits redline!
    s.turret.heat = 70.5;
    s.turret.inRedlineZone = true;
    const t1 = injectAsher(s, { x: TURRET_X, y: roadDistToY(240), hp: 10, maxHp: 10 });
    stepSim(s, { aimX: t1.x, aimY: t1.y, holdFire: true });
    expect(t1.hp).toBe(0);
    expect(s.turret.heat).toBeCloseTo(70.5 - MUTUAL_FRAGILITY_HEAT_REFUND_CAP_PER_SEC, 4);
    expect(s.turret.inRedlineZone).toBe(false);
    expect(s.cardMods.mutualFragilityHeatRefundBudgetUsed).toBeCloseTo(
      MUTUAL_FRAGILITY_HEAT_REFUND_CAP_PER_SEC,
      4,
    );

    // 2. Kill at 0.6 heat clamps heat at 0 and only consumes 0.6 of budget
    s.cardMods.mutualFragilityHeatRefundBudgetUsed = undefined;
    s.turret.heat = 0.6;
    s.turret.fireCooldown = 0;
    const t2 = injectAsher(s, { x: TURRET_X, y: roadDistToY(240), hp: 10, maxHp: 10 });
    stepSim(s, { aimX: t2.x, aimY: t2.y, holdFire: true });
    expect(t2.hp).toBe(0);
    expect(s.turret.heat).toBe(0);
    expect(s.cardMods.mutualFragilityHeatRefundBudgetUsed).toBeCloseTo(0.6, 4);

    // 3. Kill at 0 heat wastes 0 budget
    s.cardMods.mutualFragilityHeatRefundBudgetUsed = undefined;
    s.turret.heat = 0;
    s.turret.fireCooldown = 0;
    const t3 = injectAsher(s, { x: TURRET_X, y: roadDistToY(240), hp: 10, maxHp: 10 });
    stepSim(s, { aimX: t3.x, aimY: t3.y, holdFire: true });
    expect(t3.hp).toBe(0);
    expect(s.turret.heat).toBe(0);
    expect(s.cardMods.mutualFragilityHeatRefundBudgetUsed).toBeUndefined();
  });

  it('Fragility-b: strictly NEVER refunds heat, unlocks overheat, or shaves overheatExtraLockTicks when overheated', () => {
    const card = makeFragilityCard('ar-frag-overheat', { killHeatRefund: 1.0 });
    const s = createArenaState(
      80602,
      'ashrain',
      [card],
      { maxHeat: 100, heatPerShot: 0, coolRate: 0, overheatCoolRate: 0 },
    );
    expect(applyUpgradeCard(s, card.id, [...FULL_POOL, card])).toBe(true);
    s.turret.heat = 100;
    s.turret.overheated = true;
    s.turret.overheatExtraLockTicks = 30;
    // Kill an asher via an active burn zone while turret is overheated!
    const tgt = injectAsher(s, { x: TURRET_X, y: roadDistToY(240), hp: 5, maxHp: 5 });
    s.burnZones.push({
      id: 9601,
      x: tgt.x,
      y: tgt.y,
      radius: 40,
      dps: 600,
      armorShred: 0,
      remainingTicks: 10,
      maxTicks: 10,
      createdAtTick: 0,
    });
    stepSim(s, { aimX: tgt.x, aimY: tgt.y, holdFire: false });
    expect(tgt.hp).toBe(0);
    expect(s.turret.overheated).toBe(true);
    expect(s.turret.heat).toBe(100);
    expect(s.turret.overheatExtraLockTicks).toBe(29); // only natural 1-tick decrement
    expect(s.cardMods.mutualFragilityHeatRefundBudgetUsed).toBeUndefined();
  });

  it('Fragility-c: sliding token bucket enforces <= 1.0 heat/sec cap (no same-tick burst > 1.0, no tick-59/60 double-dipping), decays cleanly to undefined, and resets on beginTide', () => {
    const card = makeFragilityCard('ar-frag-cap', { killHeatRefund: 1.0 });
    const s = createArenaState(
      80603,
      'ridgebreaker',
      [card],
      {
        damage: 200,
        pierce: 10,
        projectileSpeed: 40_000,
        maxHeat: 100,
        heatPerShot: 0,
        coolRate: 0,
      },
    );
    expect(applyUpgradeCard(s, card.id, [...FULL_POOL, card])).toBe(true);

    // 1. 5 simultaneous same-tick kills at 80 heat -> capped strictly at 1.0 total refund (80 -> 79.0)!
    s.turret.heat = 80;
    for (let i = 0; i < 5; i += 1) {
      injectAsher(s, { x: TURRET_X, y: 600 - i * 35, hp: 10, maxHp: 10 });
    }
    stepSim(s, { aimX: TURRET_X, aimY: 200, holdFire: true });
    expect(s.kills).toBe(5);
    expect(s.turret.heat).toBeCloseTo(80 - MUTUAL_FRAGILITY_HEAT_REFUND_CAP_PER_SEC, 4);
    expect(s.cardMods.mutualFragilityHeatRefundBudgetUsed).toBeCloseTo(
      MUTUAL_FRAGILITY_HEAT_REFUND_CAP_PER_SEC,
      4,
    );

    // 2. Sustained kills every 10 ticks across 120 ticks (2.0s) after saturation:
    //    total refunded over those 120 ticks MUST be <= 2 * cap (no boundary double-dipping!)
    let totalRefundedAfterSat = 0;
    for (let t = 1; t <= 120; t += 1) {
      s.turret.heat = 80;
      if (t % 10 === 0) {
        injectAsher(s, { x: TURRET_X, y: 500, hp: 10, maxHp: 10 });
        injectAsher(s, { x: TURRET_X, y: 460, hp: 10, maxHp: 10 });
        s.turret.fireCooldown = 0;
        stepSim(s, { aimX: TURRET_X, aimY: 200, holdFire: true });
        totalRefundedAfterSat += 80 - s.turret.heat;
      } else {
        stepSim(s, { aimX: TURRET_X, aimY: 200, holdFire: false });
      }
    }
    expect(totalRefundedAfterSat).toBeGreaterThan(MUTUAL_FRAGILITY_HEAT_REFUND_CAP_PER_SEC * 1.8);
    expect(totalRefundedAfterSat).toBeLessThanOrEqual(
      MUTUAL_FRAGILITY_HEAT_REFUND_CAP_PER_SEC * 2 + 1e-6,
    );

    // 3. 60 quiet ticks decay bucket cleanly back to undefined
    for (let t = 0; t < 61; t += 1) {
      stepSim(s, { aimX: TURRET_X, aimY: 200, holdFire: false });
    }
    expect(s.cardMods.mutualFragilityHeatRefundBudgetUsed).toBeUndefined();

    // 4. beginTide resets active budgetUsed to undefined
    s.cardMods.mutualFragilityHeatRefundBudgetUsed = 0.8;
    beginTide(s, 6, [], makeEmptyTideProvider());
    expect(s.cardMods.mutualFragilityHeatRefundBudgetUsed).toBeUndefined();
  });

  it('Fragility-d: sanitizes/clamps [0, 1.0], stacks additively clamped to 1.0 (pick-order commutative), fails closed on NaN/Inf/negative, and skips duplicate refund when #02 kill_vent is active', () => {
    // 1. Over-cap clamped to MUTUAL_FRAGILITY_HEAT_REFUND_CAP_PER_SEC
    const over = makeFragilityCard('ar-frag-over', { killHeatRefund: 25 });
    const sOver = createArenaState(80604, 'ashrain', [over]);
    expect(applyUpgradeCard(sOver, over.id, [...FULL_POOL, over])).toBe(true);
    expect(sOver.cardMods.mutualFragilityKillHeatRefund).toBe(
      MUTUAL_FRAGILITY_HEAT_REFUND_CAP_PER_SEC,
    );

    // 2. NaN / +-Inf / negative / 0 leave field undefined
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -3, 0]) {
      const c = makeFragilityCard(`ar-frag-bad-${String(bad)}`, { killHeatRefund: bad });
      const s = createArenaState(80605, 'ashrain', [c]);
      expect(applyUpgradeCard(s, c.id, [...FULL_POOL, c])).toBe(true);
      expect(s.cardMods.mutualFragilityKillHeatRefund).toBeUndefined();
    }

    // 3. Additive stacking clamped to 1.0 & pick-order commutative
    const cA = makeFragilityCard('ar-frag-stack-a', { killHeatRefund: 0.6 });
    const cB = makeFragilityCard('ar-frag-stack-b', { killHeatRefund: 0.7 });
    const sp = [...FULL_POOL, cA, cB];
    const sAB = createArenaState(80606, 'ashrain', [cA, cB]);
    const sBA = createArenaState(80606, 'ashrain', [cA, cB]);
    expect(applyUpgradeCard(sAB, cA.id, sp)).toBe(true);
    expect(applyUpgradeCard(sAB, cB.id, sp)).toBe(true);
    expect(applyUpgradeCard(sBA, cB.id, sp)).toBe(true);
    expect(applyUpgradeCard(sBA, cA.id, sp)).toBe(true);
    expect(sAB.cardMods.mutualFragilityKillHeatRefund).toBe(
      MUTUAL_FRAGILITY_HEAT_REFUND_CAP_PER_SEC,
    );
    expect(sBA.cardMods.mutualFragilityKillHeatRefund).toBe(
      MUTUAL_FRAGILITY_HEAT_REFUND_CAP_PER_SEC,
    );

    // 4. Runtime corruption fails closed with 0 NaN heat
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -10]) {
      const sCorrupt = createArenaState(
        80607,
        'ashrain',
        [],
        { damage: 200, projectileCount: 1, projectileSpeed: 40_000, maxHeat: 100, heatPerShot: 0, coolRate: 0 },
      );
      sCorrupt.turret.heat = 50;
      sCorrupt.cardMods.mutualFragilityKillHeatRefund = bad;
      sCorrupt.cardMods.mutualFragilityHeatRefundBudgetUsed = bad;
      const tgt = injectAsher(sCorrupt, { x: TURRET_X, y: roadDistToY(240), hp: 10, maxHp: 10 });
      stepSim(sCorrupt, { aimX: tgt.x, aimY: tgt.y, holdFire: true });
      expect(tgt.hp).toBe(0);
      expect(sCorrupt.turret.heat).toBe(50);
    }

    // 5. [R85-4] Coexistence with #02 chassis-kill-vent: skips duplicate #20 refund so heat cooling matches solo #02
    const cCo = makeFragilityCard('ar-frag-coexist', { killHeatRefund: 1.0 });
    const sCo = createArenaState(
      80608,
      'ashrain',
      [cCo],
      { damage: 200, projectileCount: 1, projectileSpeed: 40_000, maxHeat: 100, heatPerShot: 0, coolRate: 0 },
    );
    expect(applyUpgradeCard(sCo, 'chassis-kill-vent', [...FULL_POOL, cCo])).toBe(true);
    expect(applyUpgradeCard(sCo, cCo.id, [...FULL_POOL, cCo])).toBe(true);
    const kvRefund = sCo.killHeatRefund;
    const kvCap = sCo.cardMods.killHeatRefundMaxPerSec;
    expect(kvRefund).toBeGreaterThan(0);
    expect(kvCap).toBeGreaterThan(kvRefund);
    sCo.turret.heat = 60;
    const tgtCo = injectAsher(sCo, { x: TURRET_X, y: roadDistToY(240), hp: 10, maxHp: 10 });
    stepSim(sCo, { aimX: tgtCo.x, aimY: tgtCo.y, holdFire: true });
    expect(tgtCo.hp).toBe(0);
    expect(sCo.turret.heat).toBeCloseTo(60 - kvRefund, 4);
    expect(sCo.cardMods.mutualFragilityHeatRefundBudgetUsed).toBeUndefined();
    expect(sCo.cardMods.killHeatRefundBudget).toBeCloseTo(kvCap - kvRefund, 4);
  });

  it('Fragility-e: preserves 98 base CardModifiers keys, omitted vs killHeatRefund=0 bit-identical hash parity, conditional hash sensitivity, and JSON round-trip determinism', () => {
    expect(Object.keys(createDefaultCardModifiers()).length).toBe(98);

    const cOmit = makeFragilityCard('ar-frag-parity');
    const cZero = makeFragilityCard('ar-frag-parity', { killHeatRefund: 0 });
    const sOmit = createArenaState(80609, 'ashrain', [cOmit], { damage: 200, projectileSpeed: 40_000 });
    const sZero = createArenaState(80609, 'ashrain', [cZero], { damage: 200, projectileSpeed: 40_000 });
    expect(applyUpgradeCard(sOmit, cOmit.id, [...UPGRADE_CARDS, cOmit])).toBe(true);
    expect(applyUpgradeCard(sZero, cZero.id, [...UPGRADE_CARDS, cZero])).toBe(true);
    expect(hashSimState(sZero)).toBe(hashSimState(sOmit));

    // Conditional hash sensitivity
    const probe = createArenaState(80610, 'ashrain');
    const h0 = hashSimState(probe);
    probe.cardMods.mutualFragilityKillHeatRefund = 0;
    probe.cardMods.mutualFragilityHeatRefundBudgetUsed = 0;
    expect(hashSimState(probe)).toBe(h0);
    probe.cardMods.mutualFragilityKillHeatRefund = 1.0;
    const h1 = hashSimState(probe);
    expect(h1).not.toBe(h0);
    probe.cardMods.mutualFragilityHeatRefundBudgetUsed = 1.0;
    const h2 = hashSimState(probe);
    expect(h2).not.toBe(h1);

    // Mid-budget JSON round-trip determinism
    const card = makeFragilityCard('ar-frag-rt', { killHeatRefund: 1.0 });
    const sLive = createArenaState(
      80611,
      'ashrain',
      [card],
      { damage: 200, projectileCount: 1, projectileSpeed: 40_000, maxHeat: 100, heatPerShot: 0, coolRate: 0 },
    );
    expect(applyUpgradeCard(sLive, card.id, [...FULL_POOL, card])).toBe(true);
    sLive.turret.heat = 60;
    injectAsher(sLive, { x: TURRET_X, y: roadDistToY(240), hp: 10, maxHp: 10 });
    stepSim(sLive, { aimX: TURRET_X, aimY: roadDistToY(240), holdFire: true });
    expect(sLive.cardMods.mutualFragilityHeatRefundBudgetUsed).toBeCloseTo(
      MUTUAL_FRAGILITY_HEAT_REFUND_CAP_PER_SEC,
      4,
    );

    const sClone = JSON.parse(JSON.stringify(sLive)) as SimState;
    expect(hashSimState(sClone)).toBe(hashSimState(sLive));
    for (let t = 0; t < 40; t += 1) {
      stepSim(sLive, { aimX: TURRET_X, aimY: roadDistToY(240), holdFire: false });
      stepSim(sClone, { aimX: TURRET_X, aimY: roadDistToY(240), holdFire: false });
      expect(hashSimState(sClone)).toBe(hashSimState(sLive));
    }
  });
});

describe('Core Slice AR — Suite 5: R158-1 [P1] (#40 shatter_breach_cone / #35 overkill_blast knockback inside stepAshersAndBreaches preserves knockback & prevents overlap)', () => {
  const SHATTER_EFF = getEffect(
    BATCH4A1_EXPANSION_CARDS.find((c) => c.id === 'ballistics-shatter-breach-charge')!,
    'shatter_breach_charge',
  );
  const TRENCH_EFF = getEffect(
    ALL_UPGRADE_CARDS.find((c) => c.id === 'survival-trench-baffle')!,
    'trench_baffle_thorns',
  );

  it('R158-1a (melee/breach branch): #52 trench_spike -> #40 shatter_breach_cone knocking back earlier-indexed mover stays knocked back without snap-forward or body overlap', () => {
    const s = createArenaState(80701, 'ridgebreaker', [], { heatPerShot: 0, coolRate: 0 }, { maxHp: 500, hp: 500 });
    expect(applyUpgradeCard(s, 'survival-trench-baffle', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(s, 'ballistics-shatter-breach-charge', FULL_POOL)).toBe(true);

    const kbPx = SHATTER_EFF.knockbackRoadUnits * ROAD_TO_WORLD_SCALE;
    const coneLenPx = SHATTER_EFF.coneLengthRoadUnits * ROAD_TO_WORLD_SCALE;
    const spikeRadiusPx = TRENCH_EFF.spikeRadiusRoadUnits * ROAD_TO_WORLD_SCALE;
    expect(kbPx).toBeGreaterThan(20);

    // Earlier-indexed mover (index 0): moving downward at speed=60 (1px/tick), sits behind shielded target along turret->target ray.
    // A stationary rear blocker sits just above its post-knockback landing point so stale preMoveYScratch would let separateMovingAshers snap index 0 forward!
    const shieldedY = DEFENSE_LINE_Y - Math.min(48, spikeRadiusPx * 0.5);
    const moverStartY = shieldedY - Math.min(44, coneLenPx * 0.4);
    const mover = injectAsher(s, {
      x: TURRET_X,
      y: moverStartY,
      vy: 60,
      speed: 60,
      radius: 14,
      hp: 500,
      maxHp: 500,
      kbResist: 0,
    });
    const rearBlocker = injectAsher(s, {
      x: TURRET_X,
      y: moverStartY - kbPx - 20,
      vy: 60,
      speed: 60,
      radius: 14,
      hp: 500,
      maxHp: 500,
      kbResist: 1,
    });
    const shielded = injectAsher(s, {
      x: TURRET_X,
      y: shieldedY,
      vy: 0,
      speed: 0,
      radius: 14,
      hp: 500,
      maxHp: 500,
      shield: Math.max(1, TRENCH_EFF.spikeDamage * 0.4),
      maxShield: 100,
      kbResist: 1,
    });
    // Breacher (later index!) reaches defenseLineY this tick -> triggers #52 trench_spike -> breaks shielded -> #40 knocks mover back!
    injectAsher(s, {
      x: TURRET_X,
      y: DEFENSE_LINE_Y - 0.5,
      vy: 120,
      speed: 120,
      radius: 14,
      hp: 500,
      maxHp: 500,
      contactDamage: 15,
    });

    const evs = stepSim(s, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(evs.some((e) => e.type === 'shatter_breach_cone'), 'precondition: #40 cone fired on #52 spike shield break').toBe(true);
    expect(shielded.shield).toBe(0);
    // With preMoveYScratch refreshed after shatter_breach_cone, mover MUST remain knocked back (>= kbPx * 0.7 upward)
    // and maintain clean separation from BOTH rearBlocker and shielded (zero severe body overlap!).
    expect(moverStartY - mover.y, 'mover must retain #40 knockback without snap-forward').toBeGreaterThan(kbPx * 0.7);
    expect(Math.hypot(mover.x - rearBlocker.x, mover.y - rearBlocker.y), 'no severe overlap with rearBlocker').toBeGreaterThanOrEqual(26);
    expect(Math.hypot(mover.x - shielded.x, mover.y - shielded.y), 'no severe overlap with shielded').toBeGreaterThanOrEqual(26);
  });

  it('R158-1b (ranged attack branch): #15 counter-salvo -> #40 shatter_breach_cone knocking back earlier-indexed mover stays knocked back without snap-forward or overlap', () => {
    const s = createArenaState(
      80702,
      'ridgebreaker',
      [],
      { damage: 80, range: 980, heatPerShot: 0, coolRate: 0 },
      { maxHp: 500, hp: 500 },
    );
    expect(applyUpgradeCard(s, 'survival-reactive-counterbarrage', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(s, 'ballistics-shatter-breach-charge', FULL_POOL)).toBe(true);

    const kbPx = SHATTER_EFF.knockbackRoadUnits * ROAD_TO_WORLD_SCALE;
    const coneLenPx = SHATTER_EFF.coneLengthRoadUnits * ROAD_TO_WORLD_SCALE;
    const spitterY = 560;
    const moverStartY = spitterY - Math.min(44, coneLenPx * 0.4);

    // Index 0: mover directly behind shielded spitter along turret->spitter ray
    const mover = injectAsher(s, {
      x: TURRET_X,
      y: moverStartY,
      vy: 60,
      speed: 60,
      radius: 14,
      hp: 500,
      maxHp: 500,
      kbResist: 0,
    });
    const rearBlocker = injectAsher(s, {
      x: TURRET_X,
      y: moverStartY - kbPx - 20,
      vy: 60,
      speed: 60,
      radius: 14,
      hp: 500,
      maxHp: 500,
      kbResist: 1,
    });
    // Later-indexed shielded spitter attacks turret -> #15 counter-salvo breaks spitter's shield -> #40 knocks mover back!
    const spitter = injectAsher(s, {
      x: TURRET_X,
      y: spitterY,
      vy: 0,
      speed: 0,
      radius: 14,
      hp: 500,
      maxHp: 500,
      shield: 10,
      maxShield: 100,
      contactDamage: 12,
      stopRange: 500,
      rangedCooldownTicks: 1,
      rangedAttackIntervalTicks: 120,
      kbResist: 1,
    });

    const evs = stepSim(s, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(evs.some((e) => e.type === 'shatter_breach_cone'), 'precondition: #40 cone fired on #15 counter-salvo shield break').toBe(true);
    expect(spitter.shield).toBe(0);
    expect(moverStartY - mover.y, 'mover must retain #40 knockback in ranged branch without snap-forward').toBeGreaterThan(kbPx * 0.7);
    expect(Math.hypot(mover.x - rearBlocker.x, mover.y - rearBlocker.y), 'no severe overlap with rearBlocker').toBeGreaterThanOrEqual(26);
    expect(Math.hypot(mover.x - spitter.x, mover.y - spitter.y), 'no severe overlap with spitter').toBeGreaterThanOrEqual(26);
  });
});
