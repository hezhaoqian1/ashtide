import { describe, expect, it } from 'vitest';
import { EXPANSION_ASHLING_BY_ID } from '../src/data/ashlingsExpansion.ts';
import {
  ALL_UPGRADE_CARDS,
  BATCH3B_CARD_BY_ID,
  BATCH4A1_CARD_BY_ID,
  BATCH4A1_EXPANSION_CARDS,
  BATCH4B1_EXPANSION_CARDS,
  BATCH4B2_EXPANSION_CARDS,
  type AnyUpgradeCardDef,
} from '../src/data/cardsExpansion.ts';
import { ASHLING_BY_ID } from '../src/data/enemies.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import type { TurretId } from '../src/data/types.ts';
import {
  ARMOR_MITIGATION_SCALE,
  DEFAULT_ASHER_SPEC,
  FIXED_DT,
  TICK_RATE,
  TURRET_X,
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
  type SlagContagionEvent,
  type TideConfig,
  type TideProvider,
  type TurretSpec,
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

const KILN_27_EFF = getEffect(
  BATCH4A1_CARD_BY_ID['tide-kiln-draft-bellows']!,
  'kiln_draft_bellows_tide',
);
const CONTAGION_45_EFF = getEffect(
  BATCH3B_CARD_BY_ID['ballistics-slag-contagion']!,
  'slag_contagion_spread',
);
const SHRED_RES_46_EFF = getEffect(
  BATCH3B_CARD_BY_ID['ballistics-shred-resonance']!,
  'shred_resonance_arc',
);

const CINDER_STATS = TURRET_BY_ID.cinderlob.stats;
const SLAG_AEGIS = EXPANSION_ASHLING_BY_ID['slag-aegis']!;
const SLAG_CARAPACE = ASHLING_BY_ID['slag-carapace']!;
const KILN_RAM = EXPANSION_ASHLING_BY_ID['kiln-ram']!;
const MAX_ZONE_CONTAGION_TICKS = 120;

const IDLE_INPUT: SimInput = { aimX: TURRET_X, aimY: 240, holdFire: false };

function makeEmptyTideProvider(): TideProvider {
  return (tide: number): TideConfig => ({
    tide,
    name: `Slice BD Arena ${tide}`,
    isBossTide: false,
    intermissionTicks: 0,
    groups: [],
  });
}

function createArenaState(
  seed: number,
  turretId: TurretId = 'cinderlob',
  specOverrides: Partial<TurretSpec> = {},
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
    upgradeCards: FULL_POOL,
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
  const id = state.nextEntityId;
  state.nextEntityId += 1;
  const maxHp = overrides.maxHp ?? overrides.hp ?? 20_000;
  const maxShield = overrides.maxShield ?? overrides.shield ?? 0;
  const speed = overrides.speed ?? 0;
  const asher: Asher = {
    id,
    kind: overrides.kind ?? DEFAULT_ASHER_SPEC.id,
    name: overrides.name ?? `SliceBDTarget #${id}`,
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

function expectedDotEffDps(
  dps: number,
  shred: number,
  armor: number,
  shield = 0,
  shieldDr = 0,
  shredResReduction = 0,
): number {
  const effArmor = armor * (1 - shred);
  const afterArmor = dps * (ARMOR_MITIGATION_SCALE / (ARMOR_MITIGATION_SCALE + effArmor));
  if (shield > 0) {
    const debuffedDr = shieldDr * (1 - shredResReduction);
    const effShieldDr = debuffedDr * (1 - shred);
    return afterArmor * (1 - effShieldDr);
  }
  return afterArmor;
}

describe('Core Slice BD — R166-1 [P1]: #45 Slag Contagion Total-Damage Upstream Burn Selection', () => {
  const baseZoneDps = CINDER_STATS.burnDps;
  const baseZoneShred = CINDER_STATS.armorShred;
  const kilnDps = KILN_27_EFF.burnDps;
  const kilnShred = KILN_27_EFF.burnArmorShred;
  const kilnTicks = Math.round(KILN_27_EFF.burnDurationSec * TICK_RATE);

  it('1) Case 1: carrier with long #27 scorchBurn overlapping expiring 1t higher-DPS BurnZone transfers long scorchBurn instead of 1t zone (and preserves existing-target max_total + exact-tie DPS preference)', () => {
    const expiringZoneDps = Number((kilnDps * 1.12).toFixed(2));
    const carrierLongTicks = MAX_ZONE_CONTAGION_TICKS;
    expect(expiringZoneDps).toBeGreaterThan(kilnDps);
    expect(kilnDps * carrierLongTicks * FIXED_DT).toBeGreaterThan(
      expiringZoneDps * 1 * FIXED_DT * 50,
    );

    // 1A: Unburned neighbor receives 120t long scorchBurn (NOT 1t expiring higher-DPS BurnZone)
    const state = createArenaState(166_101);
    expect(applyUpgradeCard(state, 'tide-kiln-draft-bellows', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(state, 'ballistics-slag-contagion', FULL_POOL)).toBe(true);

    const carrier = injectAsher(state, {
      x: TURRET_X,
      y: 420,
      hp: 0.2,
      maxHp: 100,
      scorchBurnTicksLeft: carrierLongTicks,
      scorchBurnDps: kilnDps,
      scorchBurnArmorShred: kilnShred,
    });
    const neighbor = injectAsher(state, {
      x: TURRET_X + 45,
      y: 420,
      hp: 4000,
      maxHp: 4000,
    });
    // Expiring 1-tick BurnZone covering only carrier (reach 20+14=34 < 45)
    state.burnZones.push({
      id: state.nextEntityId++,
      x: carrier.x,
      y: carrier.y,
      radius: 20,
      dps: expiringZoneDps,
      armorShred: kilnShred,
      remainingTicks: 1,
      maxTicks: 1,
      createdAtTick: state.tick,
    });

    const evs = stepSim(state, IDLE_INPUT);
    expect(carrier.hp).toBeLessThanOrEqual(0);
    expect(evs.some((e) => e.type === 'slag_contagion')).toBe(true);
    expect(neighbor.scorchBurnDps).toBeCloseTo(kilnDps, 4);
    expect(neighbor.scorchBurnArmorShred).toBeCloseTo(kilnShred, 4);
    expect(neighbor.scorchBurnTicksLeft).toBe(carrierLongTicks);

    // 1B: Neighbor already holding a medium burn (weaker than deadScorch, stronger than 1t cZone)
    // MUST still upgrade to deadScorch (`max_total(existing, deadScorch, cZone)`)!
    const stateMid = createArenaState(166_102);
    expect(applyUpgradeCard(stateMid, 'tide-kiln-draft-bellows', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(stateMid, 'ballistics-slag-contagion', FULL_POOL)).toBe(true);
    const mediumDps = Number((kilnDps * 0.5).toFixed(2));
    const carrierMid = injectAsher(stateMid, {
      x: TURRET_X,
      y: 420,
      hp: 0.2,
      maxHp: 100,
      scorchBurnTicksLeft: kilnTicks,
      scorchBurnDps: kilnDps,
      scorchBurnArmorShred: kilnShred,
    });
    const neighborMid = injectAsher(stateMid, {
      x: TURRET_X + 45,
      y: 420,
      hp: 4000,
      maxHp: 4000,
      scorchBurnTicksLeft: 60,
      scorchBurnDps: mediumDps,
      scorchBurnArmorShred: kilnShred,
    });
    stateMid.burnZones.push({
      id: stateMid.nextEntityId++,
      x: carrierMid.x,
      y: carrierMid.y,
      radius: 20,
      dps: expiringZoneDps,
      armorShred: kilnShred,
      remainingTicks: 1,
      maxTicks: 1,
      createdAtTick: stateMid.tick,
    });
    stepSim(stateMid, IDLE_INPUT);
    expect(carrierMid.hp).toBeLessThanOrEqual(0);
    expect(neighborMid.scorchBurnDps).toBeCloseTo(kilnDps, 4);
    expect(neighborMid.scorchBurnArmorShred).toBeCloseTo(kilnShred, 4);
    expect(neighborMid.scorchBurnTicksLeft).toBe(kilnTicks);

    // 1C: Exact total-damage tie between carrier scorchBurn and carrier BurnZone breaks in favor of higher DPS symmetrically
    const tieFastDps = Number((baseZoneDps * 2).toFixed(2));
    const tieSlowDps = Number(baseZoneDps.toFixed(2));
    const runExactTie = (zoneIsFast: boolean) => {
      const s = createArenaState(zoneIsFast ? 166_103 : 166_104);
      expect(applyUpgradeCard(s, 'ballistics-slag-contagion', FULL_POOL)).toBe(true);
      const c = injectAsher(s, {
        x: TURRET_X,
        y: 420,
        hp: 0.2,
        maxHp: 100,
        scorchBurnTicksLeft: zoneIsFast ? 120 : 60,
        scorchBurnDps: zoneIsFast ? tieSlowDps : tieFastDps,
        scorchBurnArmorShred: baseZoneShred,
      });
      const n = injectAsher(s, {
        x: TURRET_X + 45,
        y: 420,
        hp: 4000,
        maxHp: 4000,
      });
      s.burnZones.push({
        id: s.nextEntityId++,
        x: c.x,
        y: c.y,
        radius: 20,
        dps: zoneIsFast ? tieFastDps : tieSlowDps,
        armorShred: baseZoneShred,
        remainingTicks: zoneIsFast ? 60 : 120,
        maxTicks: zoneIsFast ? 60 : 120,
        createdAtTick: s.tick,
      });
      stepSim(s, IDLE_INPUT);
      expect(c.hp).toBeLessThanOrEqual(0);
      return n;
    };
    const tieZoneFast = runExactTie(true);
    const tieScorchFast = runExactTie(false);
    expect(tieZoneFast.scorchBurnDps).toBeCloseTo(tieFastDps, 4);
    expect(tieZoneFast.scorchBurnTicksLeft).toBe(60);
    expect(tieScorchFast.scorchBurnDps).toBeCloseTo(tieFastDps, 4);
    expect(tieScorchFast.scorchBurnTicksLeft).toBe(60);
  });

  it('2) Case 2: carrier with NO scorchBurn overlapping expiring 2t high-DPS BurnZone + fresh 180t lower-DPS BurnZone transfers 120t-capped fresh zone regardless of array order, and caps ticks BEFORE comparing total damage', () => {
    const expiringHighDps = Number((baseZoneDps * 1.25).toFixed(2));
    const freshLongDps = Number(baseZoneDps.toFixed(2));
    const freshLongRawTicks = 180;
    expect(expiringHighDps).toBeGreaterThan(freshLongDps);
    expect(freshLongDps * MAX_ZONE_CONTAGION_TICKS).toBeGreaterThan(expiringHighDps * 2 * 20);

    // 2A: Both burnZones array orders ([expiring, fresh] and [fresh, expiring]) produce identical 120t-capped fresh zone
    const runOverlapOrder = (expiringFirst: boolean) => {
      const s = createArenaState(expiringFirst ? 166_201 : 166_202);
      expect(applyUpgradeCard(s, 'ballistics-slag-contagion', FULL_POOL)).toBe(true);
      const carrier = injectAsher(s, {
        x: TURRET_X,
        y: 420,
        hp: 0.2,
        maxHp: 100,
      });
      const neighbor = injectAsher(s, {
        x: TURRET_X + 45,
        y: 420,
        hp: 4000,
        maxHp: 4000,
      });
      const expiringZone = {
        id: s.nextEntityId++,
        x: carrier.x,
        y: carrier.y,
        radius: 20,
        dps: expiringHighDps,
        armorShred: baseZoneShred,
        remainingTicks: 2,
        maxTicks: 2,
        createdAtTick: s.tick,
      };
      const freshZone = {
        id: s.nextEntityId++,
        x: carrier.x,
        y: carrier.y,
        radius: 20,
        dps: freshLongDps,
        armorShred: baseZoneShred,
        remainingTicks: freshLongRawTicks,
        maxTicks: freshLongRawTicks,
        createdAtTick: s.tick,
      };
      if (expiringFirst) {
        s.burnZones.push(expiringZone, freshZone);
      } else {
        s.burnZones.push(freshZone, expiringZone);
      }
      const evs = stepSim(s, IDLE_INPUT);
      expect(carrier.hp).toBeLessThanOrEqual(0);
      expect(evs.some((e) => e.type === 'slag_contagion')).toBe(true);
      return neighbor;
    };

    const nExpiringFirst = runOverlapOrder(true);
    const nFreshFirst = runOverlapOrder(false);
    for (const nb of [nExpiringFirst, nFreshFirst]) {
      expect(nb.scorchBurnDps).toBeCloseTo(freshLongDps, 4);
      expect(nb.scorchBurnArmorShred).toBeCloseTo(baseZoneShred, 4);
      expect(nb.scorchBurnTicksLeft).toBe(MAX_ZONE_CONTAGION_TICKS);
    }

    // 2B: Cap-before-compare guard — 300t zone @ 0.85x DPS (uncapped=255, capped-120t=102) MUST lose to
    // 120t zone @ 1.00x DPS (capped-120t=120) in BOTH array orders!
    const lowVeryLongDps = Number((baseZoneDps * 0.85).toFixed(2));
    const runCapBeforeCompare = (veryLongFirst: boolean) => {
      const s = createArenaState(veryLongFirst ? 166_203 : 166_204);
      expect(applyUpgradeCard(s, 'ballistics-slag-contagion', FULL_POOL)).toBe(true);
      const carrier = injectAsher(s, { x: TURRET_X, y: 420, hp: 0.2, maxHp: 100 });
      const neighbor = injectAsher(s, { x: TURRET_X + 45, y: 420, hp: 4000, maxHp: 4000 });
      const veryLongZone = {
        id: s.nextEntityId++,
        x: carrier.x,
        y: carrier.y,
        radius: 20,
        dps: lowVeryLongDps,
        armorShred: baseZoneShred,
        remainingTicks: 300,
        maxTicks: 300,
        createdAtTick: s.tick,
      };
      const exactCapZone = {
        id: s.nextEntityId++,
        x: carrier.x,
        y: carrier.y,
        radius: 20,
        dps: freshLongDps,
        armorShred: baseZoneShred,
        remainingTicks: MAX_ZONE_CONTAGION_TICKS,
        maxTicks: MAX_ZONE_CONTAGION_TICKS,
        createdAtTick: s.tick,
      };
      if (veryLongFirst) {
        s.burnZones.push(veryLongZone, exactCapZone);
      } else {
        s.burnZones.push(exactCapZone, veryLongZone);
      }
      stepSim(s, IDLE_INPUT);
      expect(carrier.hp).toBeLessThanOrEqual(0);
      return neighbor;
    };

    for (const nb of [runCapBeforeCompare(true), runCapBeforeCompare(false)]) {
      expect(nb.scorchBurnDps).toBeCloseTo(freshLongDps, 4);
      expect(nb.scorchBurnArmorShred).toBeCloseTo(baseZoneShred, 4);
      expect(nb.scorchBurnTicksLeft).toBe(MAX_ZONE_CONTAGION_TICKS);
    }
  });

  it('3) Converse sanity: shorter high-burst zone with strictly higher total effective damage beats weak long burn (both deadScorch vs BurnZone and overlapping BurnZones) with zero tick grafting', () => {
    const burstDps = Number((baseZoneDps * 2.5).toFixed(2));
    const burstTicks = 60;
    const weakLongDps = Number((baseZoneDps * 0.5).toFixed(2));
    const weakLongTicks = 100;
    expect(burstDps * burstTicks).toBeGreaterThan(weakLongDps * weakLongTicks * 2);

    // 3A: Carrier holds weak 100t scorchBurn + fresh 60t high-burst BurnZone -> burst zone wins with coupled 60t (NEVER 100t!)
    const stateA = createArenaState(166_301);
    expect(applyUpgradeCard(stateA, 'ballistics-slag-contagion', FULL_POOL)).toBe(true);
    const carrierA = injectAsher(stateA, {
      x: TURRET_X,
      y: 420,
      hp: 0.2,
      maxHp: 100,
      scorchBurnTicksLeft: weakLongTicks,
      scorchBurnDps: weakLongDps,
      scorchBurnArmorShred: baseZoneShred,
    });
    const neighborA = injectAsher(stateA, { x: TURRET_X + 45, y: 420, hp: 4000, maxHp: 4000 });
    stateA.burnZones.push({
      id: stateA.nextEntityId++,
      x: carrierA.x,
      y: carrierA.y,
      radius: 20,
      dps: burstDps,
      armorShred: baseZoneShred,
      remainingTicks: burstTicks,
      maxTicks: burstTicks,
      createdAtTick: stateA.tick,
    });
    stepSim(stateA, IDLE_INPUT);
    expect(carrierA.hp).toBeLessThanOrEqual(0);
    expect(neighborA.scorchBurnDps).toBeCloseTo(burstDps, 4);
    expect(neighborA.scorchBurnArmorShred).toBeCloseTo(baseZoneShred, 4);
    expect(neighborA.scorchBurnTicksLeft).toBe(burstTicks);

    // 3B: Two overlapping BurnZones (weak 120t vs burst 60t) -> burst zone wins with coupled 60t (NEVER 120t!)
    const stateB = createArenaState(166_302);
    expect(applyUpgradeCard(stateB, 'ballistics-slag-contagion', FULL_POOL)).toBe(true);
    const carrierB = injectAsher(stateB, { x: TURRET_X, y: 420, hp: 0.2, maxHp: 100 });
    const neighborB = injectAsher(stateB, { x: TURRET_X + 45, y: 420, hp: 4000, maxHp: 4000 });
    stateB.burnZones.push(
      {
        id: stateB.nextEntityId++,
        x: carrierB.x,
        y: carrierB.y,
        radius: 20,
        dps: weakLongDps,
        armorShred: baseZoneShred,
        remainingTicks: MAX_ZONE_CONTAGION_TICKS,
        maxTicks: MAX_ZONE_CONTAGION_TICKS,
        createdAtTick: stateB.tick,
      },
      {
        id: stateB.nextEntityId++,
        x: carrierB.x,
        y: carrierB.y,
        radius: 20,
        dps: burstDps,
        armorShred: baseZoneShred,
        remainingTicks: burstTicks,
        maxTicks: burstTicks,
        createdAtTick: stateB.tick,
      },
    );
    stepSim(stateB, IDLE_INPUT);
    expect(carrierB.hp).toBeLessThanOrEqual(0);
    expect(neighborB.scorchBurnDps).toBeCloseTo(burstDps, 4);
    expect(neighborB.scorchBurnArmorShred).toBeCloseTo(baseZoneShred, 4);
    expect(neighborB.scorchBurnTicksLeft).toBe(burstTicks);
  });

  it('4) High-armor & shielded neighbor shred interaction: evaluates effDps(neighbor) * cappedTicks per neighbor (not carrier), handling armor + shield DR + #46 shredResonance accurately', () => {
    const heavyArmor = ARMOR_MITIGATION_SCALE * 3;
    const highShredDps = Number((baseZoneDps * 1.15).toFixed(2));
    const highShred = 0.95;
    const rawDps = Number((baseZoneDps * 1.65).toFixed(2));
    const lowShred = 0.05;
    const commonTicks = 100;

    // Verify mathematical crossover:
    // On heavyArmor: highShred (0.95) total > rawDps (0.05) total
    // On unarmored (armor=0): rawDps (0.05) total > highShred (0.95) total
    const effHighShredArmored = expectedDotEffDps(highShredDps, highShred, heavyArmor);
    const effRawArmored = expectedDotEffDps(rawDps, lowShred, heavyArmor);
    expect(effHighShredArmored * commonTicks).toBeGreaterThan(effRawArmored * commonTicks + 50);
    expect(rawDps * commonTicks).toBeGreaterThan(highShredDps * commonTicks + 50);

    // 4A: Unarmored carrier overlapping TWO zones (highShred 100t + rawDps 100t) plus an expiring 2t super-high-DPS zone:
    // Heavy-armor neighbor gets highShred 100t; 0-armor neighbor gets rawDps 100t; NEITHER gets expiring 2t zone!
    const stateArmor = createArenaState(166_401);
    expect(applyUpgradeCard(stateArmor, 'ballistics-slag-contagion', FULL_POOL)).toBe(true);
    const unarmoredCarrier = injectAsher(stateArmor, {
      x: TURRET_X,
      y: 420,
      hp: 0.2,
      maxHp: 100,
      armor: 0,
    });
    const heavyArmorNeighbor = injectAsher(stateArmor, {
      kind: KILN_RAM.id,
      x: TURRET_X - 45,
      y: 420,
      hp: 8000,
      maxHp: 8000,
      armor: heavyArmor,
    });
    const bareNeighbor = injectAsher(stateArmor, {
      x: TURRET_X + 45,
      y: 420,
      hp: 8000,
      maxHp: 8000,
      armor: 0,
    });
    stateArmor.burnZones.push(
      {
        id: stateArmor.nextEntityId++,
        x: unarmoredCarrier.x,
        y: unarmoredCarrier.y,
        radius: 20,
        dps: rawDps * 2.5,
        armorShred: highShred,
        remainingTicks: 2,
        maxTicks: 2,
        createdAtTick: stateArmor.tick,
      },
      {
        id: stateArmor.nextEntityId++,
        x: unarmoredCarrier.x,
        y: unarmoredCarrier.y,
        radius: 20,
        dps: highShredDps,
        armorShred: highShred,
        remainingTicks: commonTicks,
        maxTicks: commonTicks,
        createdAtTick: stateArmor.tick,
      },
      {
        id: stateArmor.nextEntityId++,
        x: unarmoredCarrier.x,
        y: unarmoredCarrier.y,
        radius: 20,
        dps: rawDps,
        armorShred: lowShred,
        remainingTicks: commonTicks,
        maxTicks: commonTicks,
        createdAtTick: stateArmor.tick,
      },
    );

    stepSim(stateArmor, IDLE_INPUT);
    expect(unarmoredCarrier.hp).toBeLessThanOrEqual(0);
    expect(heavyArmorNeighbor.scorchBurnDps).toBeCloseTo(highShredDps, 4);
    expect(heavyArmorNeighbor.scorchBurnArmorShred).toBeCloseTo(highShred, 4);
    expect(heavyArmorNeighbor.scorchBurnTicksLeft).toBe(commonTicks);
    expect(bareNeighbor.scorchBurnDps).toBeCloseTo(rawDps, 4);
    expect(bareNeighbor.scorchBurnArmorShred).toBeCloseTo(lowShred, 4);
    expect(bareNeighbor.scorchBurnTicksLeft).toBe(commonTicks);

    // 4B: High-armor carrier with long low-shred scorchBurn overlapping moderate-duration high-shred BurnZone:
    // Shielded slag-aegis (with & without #46 shredResonance) and unarmored neighbor each pick their true max_total tuple!
    const aegisDr = SLAG_AEGIS.shieldDamageReduction ?? 0;
    const shredResRed = SHRED_RES_46_EFF.shieldMitigationReduction;
    const zoneShieldShredDps = Number((kilnDps * 0.8845).toFixed(2));
    const zoneShieldTicks = 90;
    const carrierScorchTicks = 110;
    const effZoneAegis = expectedDotEffDps(
      zoneShieldShredDps,
      highShred,
      0,
      SLAG_AEGIS.shield,
      aegisDr,
    );
    const effKilnAegis = expectedDotEffDps(kilnDps, kilnShred, 0, SLAG_AEGIS.shield, aegisDr);
    expect(effZoneAegis * zoneShieldTicks).toBeGreaterThan(effKilnAegis * carrierScorchTicks + 100);
    expect(kilnDps * carrierScorchTicks).toBeGreaterThan(zoneShieldShredDps * zoneShieldTicks + 100);

    const stateShield = createArenaState(166_402);
    expect(applyUpgradeCard(stateShield, 'tide-kiln-draft-bellows', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(stateShield, 'ballistics-slag-contagion', FULL_POOL)).toBe(true);
    const armoredCarrier = injectAsher(stateShield, {
      x: TURRET_X,
      y: 420,
      hp: 0.2,
      maxHp: 100,
      armor: heavyArmor,
      scorchBurnTicksLeft: carrierScorchTicks,
      scorchBurnDps: kilnDps,
      scorchBurnArmorShred: kilnShred,
    });
    const aegisNeighbor = injectAsher(stateShield, {
      kind: SLAG_AEGIS.id,
      x: TURRET_X - 45,
      y: 420,
      hp: 4000,
      maxHp: 4000,
      shield: SLAG_AEGIS.shield,
      maxShield: SLAG_AEGIS.shield,
      shieldDamageReduction: aegisDr,
      armor: 0,
    });
    const debuffedCarapaceNeighbor = injectAsher(stateShield, {
      kind: SLAG_CARAPACE.id,
      x: TURRET_X + 45,
      y: 420,
      hp: 4000,
      maxHp: 4000,
      shield: SLAG_CARAPACE.shield,
      maxShield: SLAG_CARAPACE.shield,
      shieldDamageReduction: SLAG_CARAPACE.shieldDamageReduction ?? 0,
      shredResonanceTicksLeft: 120,
      shredResonanceReduction: shredResRed,
      armor: 0,
    });
    const zeroArmorNeighbor = injectAsher(stateShield, {
      x: TURRET_X,
      y: 420 + 45,
      hp: 4000,
      maxHp: 4000,
      armor: 0,
      shield: 0,
    });
    stateShield.burnZones.push({
      id: stateShield.nextEntityId++,
      x: armoredCarrier.x,
      y: armoredCarrier.y,
      radius: 20,
      dps: zoneShieldShredDps,
      armorShred: highShred,
      remainingTicks: zoneShieldTicks,
      maxTicks: zoneShieldTicks,
      createdAtTick: stateShield.tick,
    });

    stepSim(stateShield, IDLE_INPUT);
    expect(armoredCarrier.hp).toBeLessThanOrEqual(0);
    // Shielded slag-aegis picks higher total effective damage (high-shred 90t zone)
    expect(aegisNeighbor.scorchBurnDps).toBeCloseTo(zoneShieldShredDps, 4);
    expect(aegisNeighbor.scorchBurnArmorShred).toBeCloseTo(highShred, 4);
    expect(aegisNeighbor.scorchBurnTicksLeft).toBe(zoneShieldTicks);
    // Unarmored/unshielded neighbor picks higher total effective damage (#27 110t scorchBurn)
    expect(zeroArmorNeighbor.scorchBurnDps).toBeCloseTo(kilnDps, 4);
    expect(zeroArmorNeighbor.scorchBurnArmorShred).toBeCloseTo(kilnShred, 4);
    expect(zeroArmorNeighbor.scorchBurnTicksLeft).toBe(carrierScorchTicks);
    // Debuffed slag-carapace matches exact formula with shredResonanceReduction
    const effZoneCarapace = expectedDotEffDps(
      zoneShieldShredDps,
      highShred,
      0,
      SLAG_CARAPACE.shield,
      SLAG_CARAPACE.shieldDamageReduction ?? 0,
      shredResRed,
    );
    const effKilnCarapace = expectedDotEffDps(
      kilnDps,
      kilnShred,
      0,
      SLAG_CARAPACE.shield,
      SLAG_CARAPACE.shieldDamageReduction ?? 0,
      shredResRed,
    );
    const expectZoneOnCarapace =
      effZoneCarapace * zoneShieldTicks > effKilnCarapace * carrierScorchTicks;
    expect(debuffedCarapaceNeighbor.scorchBurnDps).toBeCloseTo(
      expectZoneOnCarapace ? zoneShieldShredDps : kilnDps,
      4,
    );
    expect(debuffedCarapaceNeighbor.scorchBurnTicksLeft).toBe(
      expectZoneOnCarapace ? zoneShieldTicks : carrierScorchTicks,
    );
  });

  it('5) Contagion event & counter parity: carrier carrying both scorchBurn and multiple overlapping BurnZones triggers slag_contagion ONCE and deals blight ONCE per neighbor (no double-counting)', () => {
    const state = createArenaState(166_501);
    expect(applyUpgradeCard(state, 'tide-kiln-draft-bellows', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(state, 'ballistics-slag-contagion', FULL_POOL)).toBe(true);

    const maxTargets = CONTAGION_45_EFF.maxTargets;
    expect(maxTargets).toBeGreaterThanOrEqual(2);
    const carrier = injectAsher(state, {
      x: TURRET_X,
      y: 420,
      hp: 0.2,
      maxHp: 100,
      scorchBurnTicksLeft: kilnTicks,
      scorchBurnDps: kilnDps,
      scorchBurnArmorShred: kilnShred,
    });
    const neighbors: Asher[] = [];
    for (let i = 0; i < maxTargets; i += 1) {
      const angle = (i / maxTargets) * Math.PI * 2;
      neighbors.push(
        injectAsher(state, {
          x: carrier.x + Math.cos(angle) * 45,
          y: carrier.y + Math.sin(angle) * 45,
          hp: 4000,
          maxHp: 4000,
        }),
      );
    }
    state.burnZones.push(
      {
        id: state.nextEntityId++,
        x: carrier.x,
        y: carrier.y,
        radius: 20,
        dps: Number((kilnDps * 1.25).toFixed(2)),
        armorShred: kilnShred,
        remainingTicks: 1,
        maxTicks: 1,
        createdAtTick: state.tick,
      },
      {
        id: state.nextEntityId++,
        x: carrier.x,
        y: carrier.y,
        radius: 20,
        dps: baseZoneDps,
        armorShred: baseZoneShred,
        remainingTicks: 180,
        maxTicks: 180,
        createdAtTick: state.tick,
      },
    );

    const evs = stepSim(state, IDLE_INPUT);
    expect(carrier.hp).toBeLessThanOrEqual(0);

    const contEvents = evs.filter(
      (e): e is SlagContagionEvent => e.type === 'slag_contagion',
    );
    expect(contEvents.length).toBe(1);
    expect(contEvents[0]!.targetCount).toBe(maxTargets);
    expect(state.expansionMods?.slagContagionTriggersThisTick).toBe(1);

    const neighborIdSet = new Set(neighbors.map((nb) => nb.id));
    const blightHits = evs.filter(
      (e): e is HitEvent => e.type === 'hit' && neighborIdSet.has(e.targetId),
    );
    expect(blightHits.length).toBe(maxTargets);
    for (const nb of neighbors) {
      expect(nb.scorchBurnDps).toBeCloseTo(kilnDps, 4);
      expect(nb.scorchBurnArmorShred).toBeCloseTo(kilnShred, 4);
      expect(nb.scorchBurnTicksLeft).toBe(kilnTicks);
      // Blight damage was applied exactly once (not twice!)
      expect(4000 - nb.hp).toBeCloseTo(contEvents[0]!.damage, 4);
    }
  });

  it('6) Per-tick standing dedup preserved: standing asher inside expiring higher-DPS BurnZone + fresh lower-DPS BurnZone + long lower-DPS scorchBurn still ticks at highest instantaneous DPS each frame', () => {
    const expiringHighDps = Number((kilnDps * 1.5).toFixed(2));
    const freshMidDps = Number((kilnDps * 1.15).toFixed(2));
    expect(expiringHighDps).toBeGreaterThan(freshMidDps);
    expect(freshMidDps).toBeGreaterThan(kilnDps);

    // 6A: Standing asher with long #27 scorchBurn inside expiring 1t high-DPS zone + fresh 180t mid-DPS zone
    const state = createArenaState(166_601);
    expect(applyUpgradeCard(state, 'tide-kiln-draft-bellows', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(state, 'ballistics-slag-contagion', FULL_POOL)).toBe(true);

    const standingMob = injectAsher(state, {
      x: TURRET_X,
      y: 420,
      hp: 4000,
      maxHp: 4000,
      scorchBurnTicksLeft: kilnTicks,
      scorchBurnDps: kilnDps,
      scorchBurnArmorShred: kilnShred,
    });
    state.burnZones.push(
      {
        id: state.nextEntityId++,
        x: standingMob.x,
        y: standingMob.y,
        radius: 30,
        dps: expiringHighDps,
        armorShred: kilnShred,
        remainingTicks: 1,
        maxTicks: 1,
        createdAtTick: state.tick,
      },
      {
        id: state.nextEntityId++,
        x: standingMob.x,
        y: standingMob.y,
        radius: 30,
        dps: freshMidDps,
        armorShred: kilnShred,
        remainingTicks: 180,
        maxTicks: 180,
        createdAtTick: state.tick,
      },
    );

    // Tick 1: expiring 1t zone has highest instantaneous DPS -> MUST deal expiringHighDps * FIXED_DT (NOT freshMidDps or kilnDps!)
    const hpBeforeT1 = standingMob.hp;
    stepSim(state, IDLE_INPUT);
    expect(hpBeforeT1 - standingMob.hp).toBeCloseTo(expiringHighDps * FIXED_DT, 4);
    expect(state.burnZones.length).toBe(1); // expiring zone expired cleanly

    // Tick 2: freshMidDps > kilnDps -> MUST deal freshMidDps * FIXED_DT (deduped against scorchBurn!)
    const hpBeforeT2 = standingMob.hp;
    stepSim(state, IDLE_INPUT);
    expect(hpBeforeT2 - standingMob.hp).toBeCloseTo(freshMidDps * FIXED_DT, 4);

    // 6B: Reverse — standing asher has higher-DPS scorchBurn than fresh zone, plus expiring 1t super-zone
    const stateB = createArenaState(166_602);
    expect(applyUpgradeCard(stateB, 'tide-kiln-draft-bellows', FULL_POOL)).toBe(true);
    const mobB = injectAsher(stateB, {
      x: TURRET_X,
      y: 420,
      hp: 4000,
      maxHp: 4000,
      scorchBurnTicksLeft: kilnTicks,
      scorchBurnDps: kilnDps,
      scorchBurnArmorShred: kilnShred,
    });
    stateB.burnZones.push(
      {
        id: stateB.nextEntityId++,
        x: mobB.x,
        y: mobB.y,
        radius: 30,
        dps: expiringHighDps,
        armorShred: kilnShred,
        remainingTicks: 1,
        maxTicks: 1,
        createdAtTick: stateB.tick,
      },
      {
        id: stateB.nextEntityId++,
        x: mobB.x,
        y: mobB.y,
        radius: 30,
        dps: Number((kilnDps * 0.6).toFixed(2)),
        armorShred: kilnShred,
        remainingTicks: 180,
        maxTicks: 180,
        createdAtTick: stateB.tick,
      },
    );
    const bHp0 = mobB.hp;
    stepSim(stateB, IDLE_INPUT);
    expect(bHp0 - mobB.hp).toBeCloseTo(expiringHighDps * FIXED_DT, 4);
    const bHp1 = mobB.hp;
    stepSim(stateB, IDLE_INPUT);
    expect(bHp1 - mobB.hp).toBeCloseTo(kilnDps * FIXED_DT, 4);
  });

  it('7) Determinism, CardModifiers key stability & NaN/non-finite safety (zero golden-hash drift)', () => {
    expect(Object.keys(createDefaultCardModifiers()).length).toBe(98);

    // 7A: Corrupted NaN/negative burnZone fields are skipped cleanly while valid long zone transfers deterministically
    const nanState = createArenaState(166_701);
    expect(applyUpgradeCard(nanState, 'ballistics-slag-contagion', FULL_POOL)).toBe(true);
    const nanCarrier = injectAsher(nanState, { x: TURRET_X, y: 420, hp: 0.2, maxHp: 100 });
    const nanNeighbor = injectAsher(nanState, { x: TURRET_X + 45, y: 420, hp: 4000, maxHp: 4000 });
    nanState.burnZones.push(
      {
        id: nanState.nextEntityId++,
        x: nanCarrier.x,
        y: nanCarrier.y,
        radius: 20,
        dps: Number.NaN,
        armorShred: 0.9,
        remainingTicks: 120,
        maxTicks: 120,
        createdAtTick: nanState.tick,
      },
      {
        id: nanState.nextEntityId++,
        x: nanCarrier.x,
        y: nanCarrier.y,
        radius: 20,
        dps: Number((baseZoneDps * 1.5).toFixed(2)),
        armorShred: baseZoneShred,
        remainingTicks: 1,
        maxTicks: 1,
        createdAtTick: nanState.tick,
      },
      {
        id: nanState.nextEntityId++,
        x: nanCarrier.x,
        y: nanCarrier.y,
        radius: 20,
        dps: baseZoneDps,
        armorShred: baseZoneShred,
        remainingTicks: 180,
        maxTicks: 180,
        createdAtTick: nanState.tick,
      },
    );
    stepSim(nanState, IDLE_INPUT);
    expect(nanCarrier.hp).toBeLessThanOrEqual(0);
    expect(Number.isFinite(nanNeighbor.scorchBurnDps)).toBe(true);
    expect(nanNeighbor.scorchBurnDps).toBeCloseTo(baseZoneDps, 4);
    expect(nanNeighbor.scorchBurnTicksLeft).toBe(MAX_ZONE_CONTAGION_TICKS);

    // 7B: Bit-identical determinism across twin runs & mid-run JSON round-trip with overlapping zones + contagion
    const runScenario = (doRoundTrip: boolean): string => {
      const s = createArenaState(166_702);
      expect(applyUpgradeCard(s, 'tide-kiln-draft-bellows', FULL_POOL)).toBe(true);
      expect(applyUpgradeCard(s, 'ballistics-slag-contagion', FULL_POOL)).toBe(true);
      const c1 = injectAsher(s, {
        x: TURRET_X - 60,
        y: 420,
        hp: 0.2,
        maxHp: 100,
        scorchBurnTicksLeft: kilnTicks,
        scorchBurnDps: kilnDps,
        scorchBurnArmorShred: kilnShred,
      });
      injectAsher(s, {
        kind: SLAG_AEGIS.id,
        x: c1.x - 40,
        y: 420,
        hp: 4000,
        maxHp: 4000,
        shield: SLAG_AEGIS.shield,
        maxShield: SLAG_AEGIS.shield,
        shieldDamageReduction: SLAG_AEGIS.shieldDamageReduction,
      });
      const c2 = injectAsher(s, {
        x: TURRET_X + 80,
        y: 420,
        hp: 1.5,
        maxHp: 100,
      });
      injectAsher(s, {
        kind: KILN_RAM.id,
        x: c2.x + 40,
        y: 420,
        hp: 4000,
        maxHp: 4000,
        armor: ARMOR_MITIGATION_SCALE * 3,
      });
      s.burnZones.push(
        {
          id: s.nextEntityId++,
          x: c1.x,
          y: c1.y,
          radius: 20,
          dps: Number((kilnDps * 1.2).toFixed(2)),
          armorShred: kilnShred,
          remainingTicks: 1,
          maxTicks: 1,
          createdAtTick: s.tick,
        },
        {
          id: s.nextEntityId++,
          x: c2.x,
          y: c2.y,
          radius: 20,
          dps: Number((baseZoneDps * 1.4).toFixed(2)),
          armorShred: baseZoneShred,
          remainingTicks: 2,
          maxTicks: 2,
          createdAtTick: s.tick,
        },
        {
          id: s.nextEntityId++,
          x: c2.x,
          y: c2.y,
          radius: 20,
          dps: baseZoneDps,
          armorShred: 0.85,
          remainingTicks: 180,
          maxTicks: 180,
          createdAtTick: s.tick,
        },
      );

      let cur = s;
      for (let t = 0; t < 30; t += 1) {
        if (doRoundTrip && t === 5) {
          cur = JSON.parse(JSON.stringify(cur)) as SimState;
        }
        stepSim(cur, IDLE_INPUT);
      }
      return hashSimState(cur);
    };

    const hDirectA = runScenario(false);
    const hDirectB = runScenario(false);
    const hRoundTrip = runScenario(true);
    expect(hDirectA).toBe(hDirectB);
    expect(hRoundTrip).toBe(hDirectA);
  });
});
