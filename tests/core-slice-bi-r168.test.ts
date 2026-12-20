import { describe, expect, it } from 'vitest';
import { CARD_BY_ID } from '../src/data/cards.ts';
import {
  ALL_UPGRADE_CARDS,
  BATCH3B_CARD_BY_ID,
  BATCH4A1_EXPANSION_CARDS,
  BATCH4B1_EXPANSION_CARDS,
  BATCH4B2_EXPANSION_CARDS,
  type AnyUpgradeCardDef,
} from '../src/data/cardsExpansion.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import type { TurretId, UpgradeCardDef } from '../src/data/types.ts';
import {
  onAsherKilledExpansion,
  stepAsherScorchBurnsExpansion,
  type ExpansionDamageCallbacks,
} from '../src/sim/cardsExpansion.ts';
import {
  DEFAULT_ASHER_SPEC,
  FIXED_DT,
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
  type SimInput,
  type SimState,
  type TideConfig,
  type TideProvider,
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

const COLD_07_EFF = getEffect(CARD_BY_ID['chassis-cold-bore-chamber']!, 'cold_bore_burst');
const CONTAGION_45_EFF = getEffect(
  BATCH3B_CARD_BY_ID['ballistics-slag-contagion']!,
  'slag_contagion_spread',
);

const IDLE_INPUT: SimInput = { aimX: TURRET_X, aimY: 240, holdFire: false };

function roadDistToY(distRoadUnits: number): number {
  return TURRET_Y - distRoadUnits * ROAD_TO_WORLD_SCALE;
}

function makeEmptyTideProvider(): TideProvider {
  return (tide: number): TideConfig => ({
    tide,
    name: `Slice BI Arena ${tide}`,
    isBossTide: false,
    intermissionTicks: 0,
    groups: [],
  });
}

function makeColdBorePierceCard(id: string, coldPierceBonus = 1): UpgradeCardDef {
  const baseCard = CARD_BY_ID['chassis-cold-bore-chamber']!;
  return {
    ...baseCard,
    id,
    name: `Synthetic Cold Bore Pierce (${id})`,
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
          coldDamageMultiplier: COLD_07_EFF.coldDamageMultiplier,
          coldShieldDamageMultiplier: COLD_07_EFF.coldShieldDamageMultiplier,
          coldArmorShredBonus: COLD_07_EFF.coldArmorShredBonus,
          hotThreshold: COLD_07_EFF.hotThreshold,
          hotDamageMultiplier: COLD_07_EFF.hotDamageMultiplier,
          passiveCoolMultiplier: COLD_07_EFF.passiveCoolMultiplier,
          coldPierceBonus,
        },
      ],
    },
  };
}

function makePainShackleAllTurretsCard(id: string): AnyUpgradeCardDef {
  const baseCard = FULL_POOL.find((c) => c.id === 'ballistics-pain-shackle');
  if (baseCard === undefined) {
    throw new Error('Missing ballistics-pain-shackle card');
  }
  return {
    ...baseCard,
    id,
    name: `Synthetic Pain Shackle (${id})`,
    draftPolicy: {
      ...baseCard.draftPolicy,
      excludedTurrets: [],
    },
  };
}

function createArenaState(
  seed: number,
  turretId: TurretId = 'cinderlob',
  specOverrides: Partial<TurretSpec> = {},
  extraCards: readonly AnyUpgradeCardDef[] = [],
  tide = 6,
): SimState {
  const adapted = turretDefToCreateSimOptions(TURRET_BY_ID[turretId]!);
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
      coolRate: 0,
      heatPerShot: 0,
      ...specOverrides,
    },
    maxHp: 1_000_000,
    enableUpgrades: false,
    upgradeCards: [...FULL_POOL, ...extraCards],
    tideProvider: makeEmptyTideProvider(),
  });
  state.phase = 'combat';
  state.tide = tide;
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
  state.turret.overheated = false;
  state.turret.fireCooldown = 0;
  return state;
}

function injectAsher(state: SimState, overrides: Partial<Asher> = {}): Asher {
  const id = overrides.id ?? state.nextEntityId;
  state.nextEntityId = Math.max(state.nextEntityId + 1, id + 1);
  const maxHp = overrides.maxHp ?? overrides.hp ?? 20_000;
  const maxShield = overrides.maxShield ?? overrides.shield ?? 0;
  const speed = overrides.speed ?? 0;
  const asher: Asher = {
    id,
    kind: overrides.kind ?? DEFAULT_ASHER_SPEC.id,
    name: overrides.name ?? `SliceBITarget #${id}`,
    archetype: overrides.archetype ?? 'crawler',
    x: overrides.x ?? TURRET_X,
    y: overrides.y ?? 420,
    vx: overrides.vx ?? 0,
    vy: overrides.vy ?? speed,
    radius: overrides.radius ?? 14,
    hp: overrides.hp ?? maxHp,
    maxHp,
    shield: overrides.shield ?? maxShield,
    maxShield,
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

describe('Core Slice BI — R168-1 [P1]: #45 Slag Contagion Same-Tick Stronger-DPS / Shorter-Duration Burn Preservation', () => {
  const spreadReachPx = Math.min(45, CONTAGION_45_EFF.radiusRoadUnits * ROAD_TO_WORLD_SCALE * 0.5);

  it('BI-1a: carrier (200 DPS x 1t) dying next to target (10 DPS x 10t) during stepAsherScorchBurnsExpansion preserves exact 200 DPS x 1t in both ID orders (deferred & non-deferred) and deals full damage on next tick', () => {
    const runDeferredOrder = (carrierFirst: boolean) => {
      const s = createArenaState(168_101 + (carrierFirst ? 0 : 1));
      expect(applyUpgradeCard(s, 'ballistics-slag-contagion', FULL_POOL)).toBe(true);
      // Zero contagion blight damage so HP delta isolates scorchBurn ticks cleanly
      s.expansionMods!.slagContagionBlightDamage = 0;

      const carrierOpts: Partial<Asher> = {
        id: carrierFirst ? 101 : 102,
        x: TURRET_X,
        y: 420,
        hp: 0.5,
        maxHp: 100,
        scorchBurnDps: 200,
        scorchBurnArmorShred: 0.35,
        scorchBurnTicksLeft: 1,
      };
      const targetOpts: Partial<Asher> = {
        id: carrierFirst ? 102 : 101,
        x: TURRET_X + spreadReachPx,
        y: 420,
        hp: 4000,
        maxHp: 4000,
        scorchBurnDps: 10,
        scorchBurnArmorShred: 0.35,
        scorchBurnTicksLeft: 10,
      };
      const carrier = carrierFirst ? injectAsher(s, carrierOpts) : undefined;
      const target = injectAsher(s, targetOpts);
      const carrierFinal = carrier ?? injectAsher(s, carrierOpts);

      const evs1 = stepSim(s, IDLE_INPUT);
      expect(carrierFinal.hp).toBeLessThanOrEqual(0);
      expect(evs1.some((e) => e.type === 'slag_contagion')).toBe(true);
      expect(target.scorchBurnDps, `carrierFirst=${carrierFirst} must keep 200 DPS`).toBe(200);
      expect(target.scorchBurnArmorShred).toBeCloseTo(0.35, 6);
      expect(
        target.scorchBurnTicksLeft,
        `carrierFirst=${carrierFirst} must retain 1t instead of wiping to 0`,
      ).toBe(1);
      const hpAfterSpreadTick = target.hp;
      // On the spread tick itself, target took its tick-start 10 DPS burn (not double-ticking the new 200 DPS burn)
      expect(4000 - hpAfterSpreadTick).toBeCloseTo(10 * FIXED_DT, 4);

      // Next tick: newly-spread 200 DPS x 1t deals its full tick of damage and then cleanly expires to 0
      stepSim(s, IDLE_INPUT);
      expect(hpAfterSpreadTick - target.hp).toBeCloseTo(200 * FIXED_DT, 4);
      expect(target.scorchBurnTicksLeft).toBe(0);
      expect(target.scorchBurnDps).toBe(0);
      expect(target.scorchBurnArmorShred).toBe(0);
      return target.hp;
    };

    const hpCarrierFirst = runDeferredOrder(true);
    const hpTargetFirst = runDeferredOrder(false);
    expect(hpCarrierFirst).toBeCloseTo(hpTargetFirst, 6);

    // Non-deferred direct call (deferDecay = false) with carrier.id < target.id:
    // carrier dies at i=0 and overwrites target (i=1) with 200 DPS x 1t -> i=1 MUST NOT wipe it to 0!
    const directState = createArenaState(168_103);
    expect(applyUpgradeCard(directState, 'ballistics-slag-contagion', FULL_POOL)).toBe(true);
    directState.expansionMods!.slagContagionBlightDamage = 0;
    const directCarrier = injectAsher(directState, {
      id: 201,
      x: TURRET_X,
      y: 420,
      hp: 0.5,
      maxHp: 100,
      scorchBurnDps: 200,
      scorchBurnArmorShred: 0.35,
      scorchBurnTicksLeft: 1,
    });
    const directTarget = injectAsher(directState, {
      id: 202,
      x: TURRET_X + spreadReachPx,
      y: 420,
      hp: 4000,
      maxHp: 4000,
      scorchBurnDps: 10,
      scorchBurnArmorShred: 0.35,
      scorchBurnTicksLeft: 10,
    });
    const directEvs: SimEvent[] = [];
    const directCb: ExpansionDamageCallbacks = {
      applyDamage(st, asher, params, evs) {
        asher.hp = Math.max(0, asher.hp - params.rawDamage);
        if (asher.hp <= 0) {
          onAsherKilledExpansion(st, asher, 0, params.damageSource, params.angle, evs, directCb);
        }
      },
      markAsherKilled() {
        // tracked via asher.hp <= 0
      },
    };
    stepAsherScorchBurnsExpansion(directState, directEvs, directCb, false);
    expect(directCarrier.hp).toBeLessThanOrEqual(0);
    expect(directEvs.some((e) => e.type === 'slag_contagion')).toBe(true);
    expect(directTarget.scorchBurnDps).toBe(200);
    expect(directTarget.scorchBurnArmorShred).toBeCloseTo(0.35, 6);
    expect(directTarget.scorchBurnTicksLeft).toBe(1);
    expect(4000 - directTarget.hp).toBeCloseTo(10 * FIXED_DT, 4);
  });

  it('BI-1b: carrier killed by BurnZone (1000 DPS x 1t) next to target (10 DPS x 60t) retains exact 1000 DPS x 1t and deals full damage on next tick before expiring', () => {
    const s = createArenaState(168_110);
    expect(applyUpgradeCard(s, 'ballistics-slag-contagion', FULL_POOL)).toBe(true);
    s.expansionMods!.slagContagionBlightDamage = 0;

    const carrier = injectAsher(s, {
      x: TURRET_X,
      y: 420,
      hp: 0.5,
      maxHp: 100,
    });
    const target = injectAsher(s, {
      x: TURRET_X + spreadReachPx,
      y: 420,
      hp: 4000,
      maxHp: 4000,
      scorchBurnDps: 10,
      scorchBurnArmorShred: 0.35,
      scorchBurnTicksLeft: 60,
    });
    // BurnZone reaches carrier only (radius 18 + 14 = 32 < 45)
    s.burnZones.push({
      id: s.nextEntityId++,
      x: carrier.x,
      y: carrier.y,
      radius: 18,
      dps: 1000,
      armorShred: 0.5,
      remainingTicks: 1,
      maxTicks: 1,
      createdAtTick: s.tick,
    });

    const evs1 = stepSim(s, IDLE_INPUT);
    expect(carrier.hp).toBeLessThanOrEqual(0);
    expect(evs1.some((e) => e.type === 'slag_contagion')).toBe(true);
    expect(target.scorchBurnDps).toBe(1000);
    expect(target.scorchBurnArmorShred).toBeCloseTo(0.5, 6);
    expect(target.scorchBurnTicksLeft).toBe(1);
    const hpAfterTick1 = target.hp;
    expect(4000 - hpAfterTick1).toBeCloseTo(10 * FIXED_DT, 4);

    // Next tick: 1000 DPS x 1t deals its full tick of damage (1000 * FIXED_DT) then clears to 0
    stepSim(s, IDLE_INPUT);
    expect(hpAfterTick1 - target.hp).toBeCloseTo(1000 * FIXED_DT, 4);
    expect(target.scorchBurnTicksLeft).toBe(0);
    expect(target.scorchBurnDps).toBe(0);
    expect(target.scorchBurnArmorShred).toBe(0);
  });

  it('BI-1c: carrier killed by BurnZone (100 DPS x 30t) next to target (10 DPS x 60t) retains exact 100 DPS x 30t (not 29t), and identical-tuple refresh (10 DPS x 10t -> 10 DPS x 10t) retains 10t', () => {
    // Part 1: 100 DPS x 30t (total 3000) beats 10 DPS x 60t (total 600) -> retains exact 30t
    const s = createArenaState(168_120);
    expect(applyUpgradeCard(s, 'ballistics-slag-contagion', FULL_POOL)).toBe(true);
    s.expansionMods!.slagContagionBlightDamage = 0;

    const carrier = injectAsher(s, {
      x: TURRET_X,
      y: 420,
      hp: 0.5,
      maxHp: 100,
    });
    const target = injectAsher(s, {
      x: TURRET_X + spreadReachPx,
      y: 420,
      hp: 4000,
      maxHp: 4000,
      scorchBurnDps: 10,
      scorchBurnArmorShred: 0.35,
      scorchBurnTicksLeft: 60,
    });
    s.burnZones.push({
      id: s.nextEntityId++,
      x: carrier.x,
      y: carrier.y,
      radius: 18,
      dps: 100,
      armorShred: 0.4,
      remainingTicks: 30,
      maxTicks: 30,
      createdAtTick: s.tick,
    });

    const evs = stepSim(s, IDLE_INPUT);
    expect(carrier.hp).toBeLessThanOrEqual(0);
    expect(evs.some((e) => e.type === 'slag_contagion')).toBe(true);
    expect(target.scorchBurnDps).toBe(100);
    expect(target.scorchBurnArmorShred).toBeCloseTo(0.4, 6);
    expect(target.scorchBurnTicksLeft).toBe(30);

    // Part 2: Identical (10 DPS, 0.35 shred, 10t) contagion refreshing (10 DPS, 0.35 shred, 10t) retains 10t
    const sIdent = createArenaState(168_121);
    expect(applyUpgradeCard(sIdent, 'ballistics-slag-contagion', FULL_POOL)).toBe(true);
    sIdent.expansionMods!.slagContagionBlightDamage = 0;

    const identCarrier = injectAsher(sIdent, {
      x: TURRET_X,
      y: 420,
      hp: 0.1,
      maxHp: 100,
    });
    const identTarget = injectAsher(sIdent, {
      x: TURRET_X + spreadReachPx,
      y: 420,
      hp: 4000,
      maxHp: 4000,
      scorchBurnDps: 10,
      scorchBurnArmorShred: 0.35,
      scorchBurnTicksLeft: 10,
    });
    sIdent.burnZones.push({
      id: sIdent.nextEntityId++,
      x: identCarrier.x,
      y: identCarrier.y,
      radius: 18,
      dps: 10,
      armorShred: 0.35,
      remainingTicks: 10,
      maxTicks: 10,
      createdAtTick: sIdent.tick,
    });

    const evsIdent = stepSim(sIdent, IDLE_INPUT);
    expect(identCarrier.hp).toBeLessThanOrEqual(0);
    expect(evsIdent.some((e) => e.type === 'slag_contagion')).toBe(true);
    expect(identTarget.scorchBurnDps).toBe(10);
    expect(identTarget.scorchBurnArmorShred).toBeCloseTo(0.35, 6);
    expect(identTarget.scorchBurnTicksLeft).toBe(10);
  });

  it('BI-1d: unreplaced neighbors (no contagion, rejected weaker different-DPS contagion, and rejected shorter same-DPS contagion) still decay normally (60 -> 59, 1 -> 0 cleared)', () => {
    // 1. Untouched burning targets decay 60 -> 59 and 1 -> 0 cleared
    const sUntouched = createArenaState(168_130);
    expect(applyUpgradeCard(sUntouched, 'ballistics-slag-contagion', FULL_POOL)).toBe(true);
    const longUntouched = injectAsher(sUntouched, {
      x: TURRET_X - 80,
      y: 420,
      hp: 4000,
      maxHp: 4000,
      scorchBurnDps: 10,
      scorchBurnArmorShred: 0.35,
      scorchBurnTicksLeft: 60,
    });
    const expiringUntouched = injectAsher(sUntouched, {
      x: TURRET_X + 80,
      y: 420,
      hp: 4000,
      maxHp: 4000,
      scorchBurnDps: 10,
      scorchBurnArmorShred: 0.35,
      scorchBurnTicksLeft: 1,
    });
    stepSim(sUntouched, IDLE_INPUT);
    expect(longUntouched.scorchBurnTicksLeft).toBe(59);
    expect(longUntouched.scorchBurnDps).toBe(10);
    expect(expiringUntouched.scorchBurnTicksLeft).toBe(0);
    expect(expiringUntouched.scorchBurnDps).toBe(0);
    expect(expiringUntouched.scorchBurnArmorShred).toBe(0);

    // 2. Rejected weaker different-DPS contagion (5 DPS x 30t = 150 < 10 DPS x 60t = 600) still decays 60 -> 59
    const sWeakerDiff = createArenaState(168_131);
    expect(applyUpgradeCard(sWeakerDiff, 'ballistics-slag-contagion', FULL_POOL)).toBe(true);
    const weakCarrier = injectAsher(sWeakerDiff, { x: TURRET_X, y: 420, hp: 0.05, maxHp: 100 });
    const strongNeighbor = injectAsher(sWeakerDiff, {
      x: TURRET_X + spreadReachPx,
      y: 420,
      hp: 4000,
      maxHp: 4000,
      scorchBurnDps: 10,
      scorchBurnArmorShred: 0.35,
      scorchBurnTicksLeft: 60,
    });
    sWeakerDiff.burnZones.push({
      id: sWeakerDiff.nextEntityId++,
      x: weakCarrier.x,
      y: weakCarrier.y,
      radius: 18,
      dps: 5,
      armorShred: 0.35,
      remainingTicks: 30,
      maxTicks: 30,
      createdAtTick: sWeakerDiff.tick,
    });
    const evsWeakDiff = stepSim(sWeakerDiff, IDLE_INPUT);
    expect(weakCarrier.hp).toBeLessThanOrEqual(0);
    expect(evsWeakDiff.some((e) => e.type === 'slag_contagion')).toBe(true);
    expect(strongNeighbor.scorchBurnDps).toBe(10);
    expect(strongNeighbor.scorchBurnTicksLeft).toBe(59);

    // 3. Rejected shorter same-DPS contagion (10 DPS x 5t < 10 DPS x 60t) still decays 60 -> 59
    const sShorterSame = createArenaState(168_132);
    expect(applyUpgradeCard(sShorterSame, 'ballistics-slag-contagion', FULL_POOL)).toBe(true);
    const shortCarrier = injectAsher(sShorterSame, { x: TURRET_X, y: 420, hp: 0.1, maxHp: 100 });
    const longSameNeighbor = injectAsher(sShorterSame, {
      x: TURRET_X + spreadReachPx,
      y: 420,
      hp: 4000,
      maxHp: 4000,
      scorchBurnDps: 10,
      scorchBurnArmorShred: 0.35,
      scorchBurnTicksLeft: 60,
    });
    sShorterSame.burnZones.push({
      id: sShorterSame.nextEntityId++,
      x: shortCarrier.x,
      y: shortCarrier.y,
      radius: 18,
      dps: 10,
      armorShred: 0.35,
      remainingTicks: 5,
      maxTicks: 5,
      createdAtTick: sShorterSame.tick,
    });
    const evsShortSame = stepSim(sShorterSame, IDLE_INPUT);
    expect(shortCarrier.hp).toBeLessThanOrEqual(0);
    expect(evsShortSame.some((e) => e.type === 'slag_contagion')).toBe(true);
    expect(longSameNeighbor.scorchBurnDps).toBe(10);
    expect(longSameNeighbor.scorchBurnTicksLeft).toBe(59);
  });
});

describe('Core Slice BI — R168-4 [P2]: Unified Center-Pellet Index for #07 Cold Pierce & #43 Pain Shackle', () => {
  const coldPierceCard = makeColdBorePierceCard('bi-cold-pierce-1', 1);
  const painAllCard = makePainShackleAllTurretsCard('bi-pain-shackle-all');
  const customPool: readonly AnyUpgradeCardDef[] = [...FULL_POOL, coldPierceCard, painAllCard];

  it('BI-2: even counts (2, 4) and odd counts (1, 3, 5) designate the exact same volleyCenterIdx = Math.floor((count - 1) / 2) for both #07 +1 coldPierceBonus and #43 isSplitSideBeam === false across linear, returning_blade, and delayed_mortar deliveries', () => {
    const cases: readonly {
      label: string;
      turretId: TurretId;
      count: number;
      basePierce: number;
      checkPierce: boolean;
    }[] = [
      { label: 'linear count=1', turretId: 'ashrain', count: 1, basePierce: 2, checkPierce: true },
      { label: 'linear count=2', turretId: 'ashrain', count: 2, basePierce: 2, checkPierce: true },
      { label: 'linear count=3', turretId: 'ashlance', count: 3, basePierce: 2, checkPierce: true },
      { label: 'linear count=4', turretId: 'ashrain', count: 4, basePierce: 2, checkPierce: true },
      { label: 'linear count=5', turretId: 'ashlance', count: 5, basePierce: 2, checkPierce: true },
      { label: 'returning_blade count=2', turretId: 'tidereel', count: 2, basePierce: 3, checkPierce: true },
      { label: 'returning_blade count=4', turretId: 'tidereel', count: 4, basePierce: 3, checkPierce: true },
      { label: 'delayed_mortar count=2', turretId: 'cinderlob', count: 2, basePierce: 0, checkPierce: false },
      { label: 'delayed_mortar count=4', turretId: 'cinderlob', count: 4, basePierce: 0, checkPierce: false },
    ];

    for (let c = 0; c < cases.length; c += 1) {
      const tc = cases[c]!;
      const expectedCenterIdx = Math.floor((tc.count - 1) / 2);
      const s = createArenaState(
        168_200 + c,
        tc.turretId,
        {
          projectileCount: tc.count,
          pierce: tc.basePierce,
          heatPerShot: 0,
          coolRate: 0,
        },
        [coldPierceCard, painAllCard],
      );
      expect(applyUpgradeCard(s, coldPierceCard.id, customPool), tc.label).toBe(true);
      expect(applyUpgradeCard(s, painAllCard.id, customPool), tc.label).toBe(true);

      stepSim(s, { aimX: TURRET_X, aimY: roadDistToY(240), holdFire: true });
      expect(s.projectiles.length, `${tc.label} projectile count`).toBe(tc.count);

      for (let i = 0; i < tc.count; i += 1) {
        const p = s.projectiles[i]!;
        const isCenter = i === expectedCenterIdx;
        const expectedSideBeam = tc.count > 1 && !isCenter;
        expect(
          p.isSplitSideBeam === true,
          `${tc.label} pellet[${i}] isSplitSideBeam must be ${expectedSideBeam}`,
        ).toBe(expectedSideBeam);
        if (tc.checkPierce) {
          const expectedPierce = isCenter ? tc.basePierce + 1 : tc.basePierce;
          expect(
            p.pierceLeft,
            `${tc.label} pellet[${i}] pierceLeft must be ${expectedPierce}`,
          ).toBe(expectedPierce);
        }
      }
    }

    // Live card synergy check: stock #01 Trifurcate (count=3) + #43 Pain Shackle + #07 coldPierceBonus on ashlance
    const sTrifurcate = createArenaState(
      168_250,
      'ashlance',
      { pierce: 2, heatPerShot: 0, coolRate: 0 },
      [coldPierceCard],
    );
    expect(applyUpgradeCard(sTrifurcate, 'ballistics-trifurcate-prism', customPool)).toBe(true);
    expect(applyUpgradeCard(sTrifurcate, 'ballistics-pain-shackle', customPool)).toBe(true);
    expect(applyUpgradeCard(sTrifurcate, coldPierceCard.id, customPool)).toBe(true);
    const trifurcateBasePierce = sTrifurcate.turret.spec.pierce;

    stepSim(sTrifurcate, { aimX: TURRET_X, aimY: roadDistToY(240), holdFire: true });
    expect(sTrifurcate.projectiles.length).toBe(3);
    expect(sTrifurcate.projectiles.map((p) => p.isSplitSideBeam === true)).toEqual([true, false, true]);
    expect(sTrifurcate.projectiles.map((p) => p.pierceLeft)).toEqual([
      trifurcateBasePierce,
      trifurcateBasePierce + 1,
      trifurcateBasePierce,
    ]);

    // Live stock #43 Pain Shackle + #07 coldPierceBonus on even count=2 ashlance:
    // pellet[0] is the unified center beam (coldPierce +1 AND !isSplitSideBeam); pellet[1] is the side beam.
    const sEven2 = createArenaState(
      168_251,
      'ashlance',
      { projectileCount: 2, pierce: 2, heatPerShot: 0, coolRate: 0 },
      [coldPierceCard],
    );
    expect(applyUpgradeCard(sEven2, 'ballistics-pain-shackle', customPool)).toBe(true);
    expect(applyUpgradeCard(sEven2, coldPierceCard.id, customPool)).toBe(true);
    stepSim(sEven2, { aimX: TURRET_X, aimY: roadDistToY(240), holdFire: true });
    expect(sEven2.projectiles.length).toBe(2);
    expect(sEven2.projectiles.map((p) => p.isSplitSideBeam === true)).toEqual([false, true]);
    expect(sEven2.projectiles.map((p) => p.pierceLeft)).toEqual([3, 2]);
  });
});

describe('Core Slice BI — Determinism & CardModifiers Contract', () => {
  it('BI-3: deterministic replay + JSON round-trip across R168-1 & R168-4 paths, and CardModifiers retains exact 98 keys', () => {
    expect(Object.keys(createDefaultCardModifiers()).length).toBe(98);

    const coldPierceCard = makeColdBorePierceCard('bi-det-cold-pierce', 1);
    const customPool: readonly AnyUpgradeCardDef[] = [...FULL_POOL, coldPierceCard];

    const runScenario = (doRoundTrip: boolean): string => {
      const s = createArenaState(
        168_301,
        'ashlance',
        { projectileCount: 2, pierce: 2, heatPerShot: 0, coolRate: 0 },
        [coldPierceCard],
      );
      expect(applyUpgradeCard(s, 'chassis-quench-discharge', customPool)).toBe(true);
      expect(applyUpgradeCard(s, 'ballistics-pain-shackle', customPool)).toBe(true);
      expect(applyUpgradeCard(s, 'ballistics-slag-contagion', customPool)).toBe(true);
      expect(applyUpgradeCard(s, coldPierceCard.id, customPool)).toBe(true);

      const carrier = injectAsher(s, {
        x: TURRET_X - 60,
        y: 420,
        hp: 0.5,
        maxHp: 100,
        scorchBurnDps: 200,
        scorchBurnArmorShred: 0.35,
        scorchBurnTicksLeft: 1,
      });
      injectAsher(s, {
        x: carrier.x + 40,
        y: 420,
        hp: 4000,
        maxHp: 4000,
        scorchBurnDps: 10,
        scorchBurnArmorShred: 0.35,
        scorchBurnTicksLeft: 60,
      });
      injectAsher(s, {
        x: TURRET_X,
        y: roadDistToY(240),
        hp: 5000,
        maxHp: 5000,
      });

      let cur = s;
      for (let t = 0; t < 20; t += 1) {
        if (doRoundTrip && t === 3) {
          cur = JSON.parse(JSON.stringify(cur)) as SimState;
        }
        stepSim(cur, { aimX: TURRET_X, aimY: roadDistToY(240), holdFire: t === 0 });
      }
      return hashSimState(cur);
    };

    const hA = runScenario(false);
    const hB = runScenario(false);
    const hRoundTrip = runScenario(true);
    expect(hA).toBe(hB);
    expect(hRoundTrip).toBe(hA);
  });
});
