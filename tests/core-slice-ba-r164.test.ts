import { describe, expect, it } from 'vitest';
import { EXPANSION_ASHLING_BY_ID } from '../src/data/ashlingsExpansion.ts';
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
import { ASHLING_BY_ID } from '../src/data/enemies.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import type { TurretId, UpgradeCardDef } from '../src/data/types.ts';
import {
  ARMOR_MITIGATION_SCALE,
  DEFAULT_ASHER_SPEC,
  DEFENSE_LINE_Y,
  REDLINE_MIN_RATIO,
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
  type TideConfig,
  type TideProvider,
  type TurretSpec,
} from '../src/sim/index.ts';

type HitEvent = Extract<SimEvent, { type: 'hit' }>;
type ArcChainEvent = Extract<SimEvent, { type: 'arc_chain' }>;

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

const KILN_27_EFF = getEffect(
  BATCH4A1_CARD_BY_ID['tide-kiln-draft-bellows']!,
  'kiln_draft_bellows_tide',
);
const REDLINE_GOV_22_EFF = getEffect(
  findCard('chassis-redline-governor'),
  'redline_governor_valve',
);
const CRYO_26_EFF = getEffect(
  BATCH3A_CARD_BY_ID['chassis-cryo-inversion-core']!,
  'cryo_inversion_redline',
);
const COUNTER_15_EFF = getEffect(
  CARD_BY_ID['survival-reactive-counterbarrage']!,
  'hit_triggered_counter_salvo',
);
const AEGIS_13_BASE_EFF = getEffect(
  CARD_BY_ID['survival-ablative-plates']!,
  'regenerating_aegis_plate',
);
const CHOKE_32_EFF = getEffect(findCard('chassis-choke-bore-sabot'), 'choke_bore_sabot');
const STORM_48_EFF = getEffect(findCard('tide-storm-pylon-surge'), 'storm_pylon_surge_tide');

const IDLE_INPUT: SimInput = { aimX: TURRET_X, aimY: 240, holdFire: false };

function makeEmptyTideProvider(): TideProvider {
  return (tide: number): TideConfig => ({
    tide,
    name: `Slice BA Arena ${tide}`,
    isBossTide: false,
    intermissionTicks: 0,
    groups: [],
  });
}

function makeAegisRefundCard(id: string, heatRefundOnBlock: number): UpgradeCardDef {
  const baseCard = CARD_BY_ID['survival-ablative-plates']!;
  return {
    ...baseCard,
    id,
    name: `Synthetic Aegis Refund (${id})`,
    ruleHook: {
      ...baseCard.ruleHook,
      effects: [
        {
          kind: 'regenerating_aegis_plate',
          rechargeSec: AEGIS_13_BASE_EFF.rechargeSec,
          maxHpMultiplier: AEGIS_13_BASE_EFF.maxHpMultiplier,
          heatRefundOnBlock,
        },
      ],
    },
  };
}

function createArenaState(
  seed: number,
  turretId: TurretId,
  extraCards: readonly UpgradeCardDef[] = [],
  specOverrides: Partial<TurretSpec> = {},
  tide = 5,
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
    maxHp: 1_000_000,
    enableUpgrades: false,
    upgradeCards: pool,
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
    name: overrides.name ?? `SliceBATarget #${id}`,
    archetype: overrides.archetype ?? 'crawler',
    x: overrides.x ?? TURRET_X,
    y: overrides.y ?? 480,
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
  shield: number,
  shieldDr: number,
): number {
  const effArmor = armor * (1 - shred);
  const afterArmor = dps * (ARMOR_MITIGATION_SCALE / (ARMOR_MITIGATION_SCALE + effArmor));
  if (shield > 0) {
    const effShieldDr = shieldDr * (1 - shred);
    return afterArmor * (1 - effShieldDr);
  }
  return afterArmor;
}

describe('Core Slice BA — R164-1 [P1]: Coupled scorchBurn total-damage order-invariance & no-grafting', () => {
  const slagAegis = EXPANSION_ASHLING_BY_ID['slag-aegis']!;
  const aegisDr = slagAegis.shieldDamageReduction ?? 0;
  const slagCarapace = ASHLING_BY_ID['slag-carapace']!;
  const carapaceDr = slagCarapace.shieldDamageReduction ?? 0;
  const kilnTicks = Math.round(KILN_27_EFF.burnDurationSec * TICK_RATE);
  const highShredZoneDps = Number((KILN_27_EFF.burnDps * 0.8845).toFixed(2));
  const highShred = 0.96;

  it('1A) mirror order A/B invariance: fresh #27 burn (180t) beats expiring 3t high-shred burn regardless of application order (both #45 contagion and #27 on-hit)', () => {
    const effKiln = expectedDotEffDps(
      KILN_27_EFF.burnDps,
      KILN_27_EFF.burnArmorShred,
      0,
      slagAegis.shield,
      aegisDr,
    );
    const effZone = expectedDotEffDps(
      highShredZoneDps,
      highShred,
      0,
      slagAegis.shield,
      aegisDr,
    );
    expect(effZone).toBeGreaterThan(effKiln);
    expect(effKiln * kilnTicks).toBeGreaterThan(effZone * 3 * 10);

    // Order A: Target already carries fresh 180t #27 -> carrier dies in expiring 3t high-shred BurnZone
    const stateA = createArenaState(164_101, 'cinderlob', [], { coolRate: 0, heatPerShot: 0 }, 6);
    expect(applyUpgradeCard(stateA, 'tide-kiln-draft-bellows', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(stateA, 'ballistics-slag-contagion', FULL_POOL)).toBe(true);
    const carrierA = injectAsher(stateA, { x: TURRET_X, y: 420, hp: 0.2, maxHp: 100 });
    const targetA = injectAsher(stateA, {
      kind: slagAegis.id,
      x: TURRET_X + 45,
      y: 420,
      hp: 4000,
      maxHp: 4000,
      shield: slagAegis.shield,
      maxShield: slagAegis.shield,
      shieldDamageReduction: aegisDr,
      armor: 0,
      scorchBurnTicksLeft: kilnTicks,
      scorchBurnDps: KILN_27_EFF.burnDps,
      scorchBurnArmorShred: KILN_27_EFF.burnArmorShred,
    });
    stateA.burnZones.push({
      id: stateA.nextEntityId++,
      x: carrierA.x,
      y: carrierA.y,
      radius: 20,
      dps: highShredZoneDps,
      armorShred: highShred,
      remainingTicks: 3,
      maxTicks: 3,
      createdAtTick: stateA.tick,
    });
    stepSim(stateA, IDLE_INPUT);
    expect(carrierA.hp).toBeLessThanOrEqual(0);
    expect(targetA.scorchBurnDps).toBeCloseTo(KILN_27_EFF.burnDps, 4);
    expect(targetA.scorchBurnArmorShred).toBeCloseTo(KILN_27_EFF.burnArmorShred, 4);
    expect(targetA.scorchBurnTicksLeft).toBe(kilnTicks - 1);

    // Order B1 (#45 contagion): Target already carries expiring 3t high-shred burn -> carrier with fresh 180t #27 dies next to it
    const stateB1 = createArenaState(164_102, 'cinderlob', [], { coolRate: 0, heatPerShot: 0 }, 6);
    expect(applyUpgradeCard(stateB1, 'tide-kiln-draft-bellows', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(stateB1, 'ballistics-slag-contagion', FULL_POOL)).toBe(true);
    const carrierB1 = injectAsher(stateB1, {
      x: TURRET_X,
      y: 420,
      hp: 0.2,
      maxHp: 100,
      scorchBurnTicksLeft: kilnTicks,
      scorchBurnDps: KILN_27_EFF.burnDps,
      scorchBurnArmorShred: KILN_27_EFF.burnArmorShred,
    });
    const targetB1 = injectAsher(stateB1, {
      kind: slagAegis.id,
      x: TURRET_X + 45,
      y: 420,
      hp: 4000,
      maxHp: 4000,
      shield: slagAegis.shield,
      maxShield: slagAegis.shield,
      shieldDamageReduction: aegisDr,
      armor: 0,
      scorchBurnTicksLeft: 3,
      scorchBurnDps: highShredZoneDps,
      scorchBurnArmorShred: highShred,
    });
    const evsB1 = stepSim(stateB1, IDLE_INPUT);
    expect(carrierB1.hp).toBeLessThanOrEqual(0);
    expect(evsB1.some((e) => e.type === 'slag_contagion')).toBe(true);
    expect(targetB1.scorchBurnDps).toBeCloseTo(KILN_27_EFF.burnDps, 4);
    expect(targetB1.scorchBurnArmorShred).toBeCloseTo(KILN_27_EFF.burnArmorShred, 4);
    expect(targetB1.scorchBurnTicksLeft).toBe(kilnTicks);

    // Order B2 (direct #27 on-hit): Target already carries expiring 3t high-shred burn -> direct #27 hit during kiln wind MUST overwrite with coupled 180t #27!
    const stateB2 = createArenaState(
      164_103,
      'ridgebreaker',
      [],
      {
        damage: 10,
        projectileSpeed: 60_000,
        pierce: 0,
        heatPerShot: 0,
        coolRate: 0,
      },
      6,
    );
    expect(applyUpgradeCard(stateB2, 'tide-kiln-draft-bellows', FULL_POOL)).toBe(true);
    stateB2.expansionMods!.kilnDraftCooldownTicks = 0;
    stateB2.expansionMods!.kilnDraftActiveTicks = 300;
    const targetB2 = injectAsher(stateB2, {
      kind: slagAegis.id,
      x: TURRET_X,
      y: 440,
      hp: 4000,
      maxHp: 4000,
      shield: slagAegis.shield,
      maxShield: slagAegis.shield,
      shieldDamageReduction: aegisDr,
      armor: 0,
      scorchBurnTicksLeft: 3,
      scorchBurnDps: highShredZoneDps,
      scorchBurnArmorShred: highShred,
    });
    stepSim(stateB2, { aimX: TURRET_X, aimY: 440, holdFire: true, throttleTier: 1 });
    expect(targetB2.scorchBurnDps).toBeCloseTo(KILN_27_EFF.burnDps, 4);
    expect(targetB2.scorchBurnArmorShred).toBeCloseTo(KILN_27_EFF.burnArmorShred, 4);
    expect(targetB2.scorchBurnTicksLeft).toBe(kilnTicks);

    // Verify mirror order convergence on winning coupled (dps, shred)
    expect(targetB1.scorchBurnDps).toBeCloseTo(targetA.scorchBurnDps!, 6);
    expect(targetB1.scorchBurnArmorShred).toBeCloseTo(targetA.scorchBurnArmorShred!, 6);
    expect(targetB2.scorchBurnDps).toBeCloseTo(targetA.scorchBurnDps!, 6);
    expect(targetB2.scorchBurnArmorShred).toBeCloseTo(targetA.scorchBurnArmorShred!, 6);
  });

  it('1B) cinderlob BurnZone contagion (105t) replaces expiring 2t higher-DPS burn on slag-carapace with strict coupling (zero tick grafting)', () => {
    const cinderStats = TURRET_BY_ID.cinderlob.stats;
    const cinderDps = cinderStats.burnDps;
    const cinderShred = cinderStats.armorShred;
    const cinderTicks = Math.round(cinderStats.burnDurationSec * TICK_RATE);
    expect(cinderDps).toBeGreaterThan(0);
    expect(cinderTicks).toBeGreaterThan(60);

    const state = createArenaState(164_104, 'cinderlob', [], { coolRate: 0, heatPerShot: 0 }, 6);
    expect(applyUpgradeCard(state, 'ballistics-slag-contagion', FULL_POOL)).toBe(true);
    const carrier = injectAsher(state, { x: TURRET_X, y: 420, hp: 0.1, maxHp: 100 });
    const expiringHighDps = cinderDps * 1.4;
    const expiringHighShred = 0.95;
    const carapaceTarget = injectAsher(state, {
      kind: slagCarapace.id,
      x: TURRET_X + 40,
      y: 420,
      hp: 4000,
      maxHp: 4000,
      shield: slagCarapace.shield,
      maxShield: slagCarapace.shield,
      shieldDamageReduction: carapaceDr,
      armor: 0,
      scorchBurnTicksLeft: 2,
      scorchBurnDps: expiringHighDps,
      scorchBurnArmorShred: expiringHighShred,
    });
    state.burnZones.push({
      id: state.nextEntityId++,
      x: carrier.x,
      y: carrier.y,
      radius: 20,
      dps: cinderDps,
      armorShred: cinderShred,
      remainingTicks: cinderTicks,
      maxTicks: cinderTicks,
      createdAtTick: state.tick,
    });

    const evs = stepSim(state, IDLE_INPUT);
    expect(carrier.hp).toBeLessThanOrEqual(0);
    expect(evs.some((e) => e.type === 'slag_contagion')).toBe(true);
    expect(carapaceTarget.scorchBurnDps).toBeCloseTo(cinderDps, 4);
    expect(carapaceTarget.scorchBurnArmorShred).toBeCloseTo(cinderShred, 4);
    expect(carapaceTarget.scorchBurnTicksLeft).toBe(cinderTicks);
  });

  it('1C) preserves equal-(dps, shred) duration refresh, breaks exact total-damage ties in favor of higher DPS in both orders, and never grafts ticks onto winner', () => {
    // Part 1: Equal (dps, shred) refreshes duration to max(curTicks, incomingTicks)
    const eqState = createArenaState(
      164_105,
      'ridgebreaker',
      [],
      { damage: 10, projectileSpeed: 60_000, pierce: 0, heatPerShot: 0, coolRate: 0 },
      6,
    );
    expect(applyUpgradeCard(eqState, 'tide-kiln-draft-bellows', FULL_POOL)).toBe(true);
    eqState.expansionMods!.kilnDraftCooldownTicks = 0;
    eqState.expansionMods!.kilnDraftActiveTicks = 300;
    const eqTarget = injectAsher(eqState, {
      x: TURRET_X,
      y: 440,
      hp: 4000,
      maxHp: 4000,
      scorchBurnTicksLeft: 12,
      scorchBurnDps: KILN_27_EFF.burnDps,
      scorchBurnArmorShred: KILN_27_EFF.burnArmorShred,
    });
    stepSim(eqState, { aimX: TURRET_X, aimY: 440, holdFire: true, throttleTier: 1 });
    expect(eqTarget.scorchBurnDps).toBeCloseTo(KILN_27_EFF.burnDps, 4);
    expect(eqTarget.scorchBurnArmorShred).toBeCloseTo(KILN_27_EFF.burnArmorShred, 4);
    expect(eqTarget.scorchBurnTicksLeft).toBe(kilnTicks);

    // Part 2: Exact total-damage tie on unarmored/unshielded target:
    // Source Fast = (80 DPS, 0.40 shred, 60t) -> total = 4800
    // Source Slow = (40 DPS, 0.20 shred, 120t) -> total = 4800
    // In BOTH orders, Fast MUST win AND keep its coupled 60t (NEVER 120t grafted!).
    const runTieOrder = (existingFast: boolean) => {
      const s = createArenaState(164_106, 'cinderlob', [], { coolRate: 0, heatPerShot: 0 }, 6);
      expect(applyUpgradeCard(s, 'ballistics-slag-contagion', FULL_POOL)).toBe(true);
      const carrier = injectAsher(s, {
        x: TURRET_X,
        y: 420,
        hp: 0.2,
        maxHp: 100,
        scorchBurnTicksLeft: existingFast ? 120 : 60,
        scorchBurnDps: existingFast ? 40 : 80,
        scorchBurnArmorShred: existingFast ? 0.2 : 0.4,
      });
      const target = injectAsher(s, {
        x: TURRET_X + 45,
        y: 420,
        hp: 4000,
        maxHp: 4000,
        scorchBurnTicksLeft: existingFast ? 60 : 120,
        scorchBurnDps: existingFast ? 80 : 40,
        scorchBurnArmorShred: existingFast ? 0.4 : 0.2,
      });
      stepSim(s, IDLE_INPUT);
      expect(carrier.hp).toBeLessThanOrEqual(0);
      return target;
    };

    const tieExistingFast = runTieOrder(true);
    const tieIncomingFast = runTieOrder(false);
    expect(tieExistingFast.scorchBurnDps).toBeCloseTo(80, 4);
    expect(tieExistingFast.scorchBurnArmorShred).toBeCloseTo(0.4, 4);
    expect(tieExistingFast.scorchBurnTicksLeft).toBe(59); // kept 60t then 1t deferred decay -> NEVER 120t!
    expect(tieIncomingFast.scorchBurnDps).toBeCloseTo(80, 4);
    expect(tieIncomingFast.scorchBurnArmorShred).toBeCloseTo(0.4, 4);
    expect(tieIncomingFast.scorchBurnTicksLeft).toBeLessThanOrEqual(60); // coupled 60t (59 after decay), NEVER 120t!
    expect(tieIncomingFast.scorchBurnTicksLeft).toBeGreaterThanOrEqual(59);
  });
});

describe('Core Slice BA — R164-2 [P1]: #22 Redline Governor cooling lock on #15 Counter-Salvo & #13 Aegis Block Refund', () => {
  const redlineMin = REDLINE_MIN_RATIO;
  const forcedRatio = REDLINE_GOV_22_EFF.forcedOverheatRatio;
  const inRedlineRatio = (redlineMin + forcedRatio) * 0.5;
  const belowRedlineRatio = Math.max(0.15, redlineMin - 0.25);

  function runCounterSalvoHit(opts: {
    withGovernor: boolean;
    startHeatRatio: number;
    withFollowUpFlare?: number;
  }) {
    const state = createArenaState(
      164_201,
      'ashlance',
      [],
      {
        coolRate: 0,
        heatPerShot: 0,
        critChance: 0,
        knockback: 0,
      },
      5,
    );
    if (opts.withGovernor) {
      expect(applyUpgradeCard(state, 'chassis-redline-governor', FULL_POOL)).toBe(true);
    }
    expect(applyUpgradeCard(state, 'survival-reactive-counterbarrage', FULL_POOL)).toBe(true);

    const maxHeat = state.turret.spec.maxHeat;
    const startHeat = maxHeat * opts.startHeatRatio;
    state.turret.heat = startHeat;
    state.turret.fireCooldown = 0;

    // Breacher right at defense line triggers hull damage on tick 1
    injectAsher(state, {
      x: TURRET_X - 40,
      y: DEFENSE_LINE_Y - 0.5,
      hp: 200,
      maxHp: 200,
      speed: 60,
      vy: 60,
      contactDamage: 20,
      ...(opts.withFollowUpFlare !== undefined ? { turretHeatOnHit: opts.withFollowUpFlare } : {}),
    });
    // Durable target in range to receive the #15 counter-salvo shot
    const soak = injectAsher(state, {
      x: TURRET_X,
      y: 420,
      hp: 20_000,
      maxHp: 20_000,
      speed: 0,
      vy: 0,
    });

    const events = stepSim(state, IDLE_INPUT);
    return { state, events, soak, startHeat };
  }

  it('2A) #22 + #15 on ashlance: blocks heat refund inside #22 Redline (including zero unspentHeatRefund remainder drain) while preserving counter-shot, stagger, below-Redline refund & non-#22 refund', () => {
    expect(COUNTER_15_EFF.heatRefundOnHit).toBeGreaterThan(0);

    // 1. Inside #22 Redline (80%): counter-shot fires & fireStagger applies, yet ZERO heat subtracted!
    const inRed = runCounterSalvoHit({ withGovernor: true, startHeatRatio: inRedlineRatio });
    expect(
      inRed.events.some((e): e is HitEvent => e.type === 'hit' && e.isCounterSalvo === true),
      '#15 counter-shot MUST still fire inside #22 Redline',
    ).toBe(true);
    expect(inRed.soak.hp).toBeLessThan(20_000);
    expect(inRed.state.turret.fireCooldown).toBeCloseTo(COUNTER_15_EFF.fireStaggerSec, 4);
    expect(inRed.state.turret.heat).toBeCloseTo(inRed.startHeat, 4);

    // 2. Inside #22 Redline + same-tick heat flare (+4): unspentHeatRefund MUST be 0 so flare adds full +4!
    const flareAmt = 4;
    const inRedFlare = runCounterSalvoHit({
      withGovernor: true,
      startHeatRatio: redlineMin + 0.05,
      withFollowUpFlare: flareAmt,
    });
    expect(
      inRedFlare.events.some((e): e is HitEvent => e.type === 'hit' && e.isCounterSalvo === true),
    ).toBe(true);
    expect(inRedFlare.state.turret.heat).toBeCloseTo(inRedFlare.startHeat + flareAmt, 4);

    // 3. Below #22 Redline (45%): #15 refunds full heatRefundOnHit cleanly
    const belowRed = runCounterSalvoHit({ withGovernor: true, startHeatRatio: belowRedlineRatio });
    expect(
      belowRed.events.some((e): e is HitEvent => e.type === 'hit' && e.isCounterSalvo === true),
    ).toBe(true);
    expect(belowRed.startHeat - belowRed.state.turret.heat).toBeCloseTo(
      COUNTER_15_EFF.heatRefundOnHit,
      4,
    );

    // 4. Control without #22 at 80% heat: #15 refunds full heatRefundOnHit cleanly
    const noGov = runCounterSalvoHit({ withGovernor: false, startHeatRatio: inRedlineRatio });
    expect(noGov.startHeat - noGov.state.turret.heat).toBeCloseTo(
      COUNTER_15_EFF.heatRefundOnHit,
      4,
    );
  });

  it('2B) #22 + #13 (aegisHeatRefundOnBlock): blocks heat refund inside #22 Redline while preserving shield block, below-Redline refund & non-#22 refund', () => {
    const aegisRefundAmt = 8;
    const aegisCard = makeAegisRefundCard('ba-r164-2-aegis-refund', aegisRefundAmt);
    const pool = [...FULL_POOL, aegisCard];

    const runAegisBlock = (withGovernor: boolean, startHeatRatio: number) => {
      const state = createArenaState(
        164_202,
        'ashlance',
        [aegisCard],
        { coolRate: 0, heatPerShot: 0 },
        5,
      );
      if (withGovernor) {
        expect(applyUpgradeCard(state, 'chassis-redline-governor', pool)).toBe(true);
      }
      expect(applyUpgradeCard(state, aegisCard.id, pool)).toBe(true);
      expect(state.cardMods.aegisReady).toBe(true);
      expect(state.cardMods.aegisHeatRefundOnBlock).toBeCloseTo(aegisRefundAmt, 4);

      const startHp = state.hp;
      const startHeat = state.turret.spec.maxHeat * startHeatRatio;
      state.turret.heat = startHeat;

      injectAsher(state, {
        x: TURRET_X,
        y: DEFENSE_LINE_Y - 0.5,
        hp: 200,
        maxHp: 200,
        speed: 60,
        vy: 60,
        contactDamage: 30,
      });
      stepSim(state, IDLE_INPUT);
      return { state, startHp, startHeat };
    };

    // 1. Inside #22 Redline: Aegis still blocks full hull damage, yet ZERO heat refunded!
    const inRed = runAegisBlock(true, inRedlineRatio);
    expect(inRed.state.hp).toBe(inRed.startHp);
    expect(inRed.state.cardMods.aegisReady).toBe(false);
    expect(inRed.state.cardMods.aegisCooldownTicks).toBeGreaterThan(0);
    expect(inRed.state.turret.heat).toBeCloseTo(inRed.startHeat, 4);

    // 2. Below #22 Redline: Aegis blocks AND refunds exact aegisRefundAmt
    const belowRed = runAegisBlock(true, belowRedlineRatio);
    expect(belowRed.state.hp).toBe(belowRed.startHp);
    expect(belowRed.state.cardMods.aegisReady).toBe(false);
    expect(belowRed.startHeat - belowRed.state.turret.heat).toBeCloseTo(aegisRefundAmt, 4);

    // 3. Control without #22 at 80% heat: Aegis blocks AND refunds exact aegisRefundAmt
    const noGov = runAegisBlock(false, inRedlineRatio);
    expect(noGov.state.hp).toBe(noGov.startHp);
    expect(noGov.startHeat - noGov.state.turret.heat).toBeCloseTo(aegisRefundAmt, 4);
  });
});

describe('Core Slice BA — R164-3 [P1]: #26 Cryo Redline [10%, 35%] cooling lock/floor on #48, #32, #15 & #13', () => {
  const cryoMinRatio = CRYO_26_EFF.lowRedlineMinRatio;
  const cryoMaxRatio = CRYO_26_EFF.lowRedlineMaxRatio;
  const cryoMidRatio = (cryoMinRatio + cryoMaxRatio) * 0.5;
  const hotSafeRatio = Math.min(0.8, cryoMaxRatio + 0.25);

  it('3A) #26 + #48 Storm Pylon Surge: blocks heat vent inside/below Cryo Redline and when crossing into <= cryoMaxRatio, while keeping storm chain & hot-zone vent intact', () => {
    const ventAmt = STORM_48_EFF.heatVentOnKill;
    expect(ventAmt).toBeGreaterThan(0);

    const runSpitterKill = (startHeat: number) => {
      const state = createArenaState(
        164_301,
        'ashlance',
        [],
        {
          damage: 200,
          pierce: 0,
          projectileSpeed: 20_000,
          knockback: 0,
          coolRate: 0,
          heatPerShot: 0,
          critChance: 0,
        },
        5,
      );
      expect(applyUpgradeCard(state, 'chassis-cryo-inversion-core', FULL_POOL)).toBe(true);
      expect(applyUpgradeCard(state, 'tide-storm-pylon-surge', FULL_POOL)).toBe(true);

      const spitter = injectAsher(state, {
        kind: 'ember-spitter',
        archetype: 'spitter',
        x: TURRET_X,
        y: 650,
        hp: 20,
        maxHp: 20,
      });
      const neighbor = injectAsher(state, {
        x: TURRET_X,
        y: 520,
        hp: 500,
        maxHp: 500,
      });

      state.turret.heat = startHeat;
      state.turret.fireCooldown = 0;
      const events = stepSim(state, { aimX: TURRET_X, aimY: 650, holdFire: true, throttleTier: 1 });
      const arcs = events.filter(
        (e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'storm_pylon',
      );
      return { state, spitter, neighbor, arcs };
    };

    const probeMaxHeat = turretDefToCreateSimOptions(TURRET_BY_ID.ashlance).turretSpec.maxHeat;
    const cryoFloor = probeMaxHeat * cryoMaxRatio;

    // 1. Below Cryo Redline, inside Cryo Redline, and at exact upper boundary -> ZERO vent, storm chain still fires!
    for (const h of [
      probeMaxHeat * (cryoMinRatio * 0.5),
      probeMaxHeat * cryoMinRatio,
      probeMaxHeat * cryoMidRatio,
      cryoFloor,
    ]) {
      const r = runSpitterKill(h);
      expect(r.spitter.hp).toBeLessThanOrEqual(0);
      expect(r.arcs.length).toBe(1);
      expect(r.neighbor.hp).toBeLessThan(500);
      expect(r.state.turret.heat, `#26+#48 must not vent at heat=${h}`).toBeCloseTo(h, 4);
    }

    // 2. [R93-4] Just above cryoFloor (within (cryoFloor, cryoFloor+ventAmt]): smoothly clamps just above cryoFloor (never enters Cryo Redline), storm chain still fires!
    for (const h of [cryoFloor + ventAmt * 0.35, cryoFloor + ventAmt]) {
      const r = runSpitterKill(h);
      expect(r.spitter.hp).toBeLessThanOrEqual(0);
      expect(r.arcs.length).toBe(1);
      expect(r.neighbor.hp).toBeLessThan(500);
      expect(r.state.turret.heat, `#26+#48 must not pull heat=${h} into Cryo Redline`).toBeGreaterThan(
        cryoFloor,
      );
      expect(r.state.turret.heat).toBeLessThan(cryoFloor + 0.01);
    }

    // 3. Well above Cryo Redline (hotSafeRatio -> post-vent strictly > cryoFloor) -> vents exact heatVentOnKill!
    const hotHeat = Math.max(probeMaxHeat * hotSafeRatio, cryoFloor + ventAmt + 10);
    const rHot = runSpitterKill(hotHeat);
    expect(rHot.spitter.hp).toBeLessThanOrEqual(0);
    expect(rHot.arcs.length).toBe(1);
    expect(hotHeat - rHot.state.turret.heat).toBeCloseTo(ventAmt, 4);
  });

  it('3B) #26 + #32 Choke-Bore Sabot: blocks first-pierce heat bleed inside Cryo Redline & crossing into Cryo Redline, while keeping +15% pierce damage & hot-zone bleed intact', () => {
    const runChokeShot = (startHeat: number, targetCount: 1 | 2) => {
      const state = createArenaState(
        164_302,
        'ashrain',
        [],
        {
          coolRate: 0,
          critChance: 0,
          spreadRad: 0,
          heatSpreadRad: 0,
          knockback: 0,
        },
        5,
      );
      expect(applyUpgradeCard(state, 'chassis-cryo-inversion-core', FULL_POOL)).toBe(true);
      expect(applyUpgradeCard(state, 'chassis-choke-bore-sabot', FULL_POOL)).toBe(true);

      state.turret.heat = startHeat;
      state.turret.fireCooldown = 0;

      for (let i = 0; i < targetCount; i += 1) {
        injectAsher(state, {
          x: TURRET_X,
          y: 660 - i * 48,
          hp: 20_000,
          maxHp: 20_000,
        });
      }

      const hits: HitEvent[] = [];
      for (let t = 0; t < 40; t += 1) {
        const evs = stepSim(state, {
          aimX: TURRET_X,
          aimY: 300,
          holdFire: t === 0,
          throttleTier: 1,
        });
        for (const e of evs) {
          if (e.type === 'hit') hits.push(e);
        }
      }
      return { state, hits, startHeat };
    };

    const maxHeat = turretDefToCreateSimOptions(TURRET_BY_ID.ashrain).turretSpec.maxHeat;
    const cryoFloor = maxHeat * cryoMaxRatio;

    // 1. Inside Cryo Redline (mid): 1-target vs 2-target MUST end at identical heat (0 bleed!), +15% pierce dmg intact!
    const inCryo1 = runChokeShot(maxHeat * cryoMidRatio, 1);
    const inCryo2 = runChokeShot(maxHeat * cryoMidRatio, 2);
    expect(inCryo1.hits.length).toBe(1);
    expect(inCryo2.hits.length).toBe(2);
    expect(inCryo2.hits[1]!.damage).toBeCloseTo(
      inCryo2.hits[0]!.damage * (1 + CHOKE_32_EFF.pierceDamageBonusPerStack),
      2,
    );
    expect(inCryo2.state.turret.heat).toBeCloseTo(inCryo1.state.turret.heat, 4);

    // 2. [R93-4] Crossing into Cryo Redline: smoothly clamps just above cryoFloor (never enters Cryo Redline)
    const paidHeat = inCryo1.state.turret.heat - inCryo1.startHeat;
    expect(paidHeat).toBeGreaterThan(0);
    const expectedBleed = paidHeat * CHOKE_32_EFF.firstPierceHeatRefundRatio;
    const crossStartHeat = Math.max(0, cryoFloor + expectedBleed * 0.4 - paidHeat);
    const cross1 = runChokeShot(crossStartHeat, 1);
    const cross2 = runChokeShot(crossStartHeat, 2);
    expect(cross1.state.turret.heat).toBeGreaterThan(cryoFloor);
    expect(cross1.state.turret.heat - expectedBleed).toBeLessThanOrEqual(cryoFloor);
    expect(cross2.hits.length).toBe(2);
    expect(cross2.state.turret.heat).toBeGreaterThan(cryoFloor);
    expect(cross2.state.turret.heat).toBeLessThan(cryoFloor + 0.01);
    expect(cross2.state.turret.heat).toBeLessThan(cross1.state.turret.heat);

    // 3. Well above Cryo Redline (hotSafeRatio): #32 first-pierce heat bleed works cleanly!
    const hotHeat = maxHeat * hotSafeRatio;
    const hot1 = runChokeShot(hotHeat, 1);
    const hot2 = runChokeShot(hotHeat, 2);
    const hotPaid = hot1.state.turret.heat - hot1.startHeat;
    expect(hot1.state.turret.heat - hot2.state.turret.heat).toBeCloseTo(
      hotPaid * CHOKE_32_EFF.firstPierceHeatRefundRatio,
      3,
    );
  });

  it('3C) #26 + #15 Counter-Salvo on ashlance: blocks heat refund inside/crossing Cryo Redline (zero remainder drain), while keeping counter-shot, stagger & hot-zone refund intact', () => {
    const refundAmt = COUNTER_15_EFF.heatRefundOnHit;
    const maxHeat = turretDefToCreateSimOptions(TURRET_BY_ID.ashlance).turretSpec.maxHeat;
    const cryoFloor = maxHeat * cryoMaxRatio;

    const runHit = (startHeat: number, followUpFlare?: number) => {
      const state = createArenaState(
        164_303,
        'ashlance',
        [],
        { coolRate: 0, heatPerShot: 0, critChance: 0, knockback: 0 },
        5,
      );
      expect(applyUpgradeCard(state, 'chassis-cryo-inversion-core', FULL_POOL)).toBe(true);
      expect(applyUpgradeCard(state, 'survival-reactive-counterbarrage', FULL_POOL)).toBe(true);

      state.turret.heat = startHeat;
      state.turret.fireCooldown = 0;

      injectAsher(state, {
        x: TURRET_X - 40,
        y: DEFENSE_LINE_Y - 0.5,
        hp: 200,
        maxHp: 200,
        speed: 60,
        vy: 60,
        contactDamage: 20,
        ...(followUpFlare !== undefined ? { turretHeatOnHit: followUpFlare } : {}),
      });
      const soak = injectAsher(state, {
        x: TURRET_X,
        y: 420,
        hp: 20_000,
        maxHp: 20_000,
        speed: 0,
        vy: 0,
      });
      const events = stepSim(state, IDLE_INPUT);
      return { state, events, soak };
    };

    // 1. Inside Cryo Redline (mid & upper boundary): ZERO refund;
    //    [R93-4] crossing from above (cryoFloor + 1.0): smoothly clamps just above cryoFloor!
    for (const h of [maxHeat * cryoMidRatio, cryoFloor]) {
      const r = runHit(h);
      expect(
        r.events.some((e): e is HitEvent => e.type === 'hit' && e.isCounterSalvo === true),
      ).toBe(true);
      expect(r.soak.hp).toBeLessThan(20_000);
      expect(r.state.turret.fireCooldown).toBeCloseTo(COUNTER_15_EFF.fireStaggerSec, 4);
      expect(r.state.turret.heat, `#26+#15 must not refund at heat=${h}`).toBeCloseTo(h, 4);
    }
    {
      const hCross = cryoFloor + Math.min(1, refundAmt * 0.4);
      const rCross = runHit(hCross);
      expect(
        rCross.events.some((e): e is HitEvent => e.type === 'hit' && e.isCounterSalvo === true),
      ).toBe(true);
      expect(rCross.soak.hp).toBeLessThan(20_000);
      expect(rCross.state.turret.heat).toBeGreaterThan(cryoFloor);
      expect(rCross.state.turret.heat).toBeLessThan(cryoFloor + 0.01);
    }

    // 2. Same-tick heat flare inside Cryo Redline: unspentHeatRefund MUST be 0 (no silent flare absorption)
    const flare = 5;
    const rFlare = runHit(maxHeat * cryoMidRatio, flare);
    expect(rFlare.state.turret.heat).toBeCloseTo(maxHeat * cryoMidRatio + flare, 4);

    // 3. Well above Cryo Redline: full heatRefundOnHit refunds cleanly!
    const hotHeat = Math.max(maxHeat * hotSafeRatio, cryoFloor + refundAmt + 10);
    const rHot = runHit(hotHeat);
    expect(hotHeat - rHot.state.turret.heat).toBeCloseTo(refundAmt, 4);
  });

  it('3D) #26 + #13 (aegisHeatRefundOnBlock): blocks refund inside/crossing Cryo Redline while preserving shield block & hot-zone refund', () => {
    const aegisRefundAmt = 5;
    const aegisCard = makeAegisRefundCard('ba-r164-3-aegis-refund', aegisRefundAmt);
    const pool = [...FULL_POOL, aegisCard];
    const maxHeat = turretDefToCreateSimOptions(TURRET_BY_ID.ashlance).turretSpec.maxHeat;
    const cryoFloor = maxHeat * cryoMaxRatio;

    const runBlock = (startHeat: number) => {
      const state = createArenaState(
        164_304,
        'ashlance',
        [aegisCard],
        { coolRate: 0, heatPerShot: 0 },
        5,
      );
      expect(applyUpgradeCard(state, 'chassis-cryo-inversion-core', pool)).toBe(true);
      expect(applyUpgradeCard(state, aegisCard.id, pool)).toBe(true);
      const startHp = state.hp;
      state.turret.heat = startHeat;

      injectAsher(state, {
        x: TURRET_X,
        y: DEFENSE_LINE_Y - 0.5,
        hp: 200,
        maxHp: 200,
        speed: 60,
        vy: 60,
        contactDamage: 25,
      });
      stepSim(state, IDLE_INPUT);
      return { state, startHp };
    };

    // 1. Inside Cryo Redline -> block works, ZERO heat refunded;
    //    [R93-4] crossing from above -> block works & smoothly clamps just above cryoFloor!
    for (const h of [maxHeat * cryoMidRatio, cryoFloor]) {
      const r = runBlock(h);
      expect(r.state.hp).toBe(r.startHp);
      expect(r.state.cardMods.aegisReady).toBe(false);
      expect(r.state.turret.heat, `#26+#13 must not refund at heat=${h}`).toBeCloseTo(h, 4);
    }
    {
      const hCross = cryoFloor + aegisRefundAmt * 0.4;
      const rCross = runBlock(hCross);
      expect(rCross.state.hp).toBe(rCross.startHp);
      expect(rCross.state.cardMods.aegisReady).toBe(false);
      expect(rCross.state.turret.heat).toBeGreaterThan(cryoFloor);
      expect(rCross.state.turret.heat).toBeLessThan(cryoFloor + 0.01);
    }

    // 2. Well above Cryo Redline -> block works AND full aegisRefundAmt refunds cleanly!
    const hotHeat = Math.max(maxHeat * hotSafeRatio, cryoFloor + aegisRefundAmt + 10);
    const rHot = runBlock(hotHeat);
    expect(rHot.state.hp).toBe(rHot.startHp);
    expect(hotHeat - rHot.state.turret.heat).toBeCloseTo(aegisRefundAmt, 4);
  });
});

describe('Core Slice BA — Contract invariants, NaN safety & JSON round-trip determinism', () => {
  it('preserves exact 98 CardModifiers keys, NaN/non-finite safety, and bit-identical JSON round-trip determinism across R164-1/2/3', () => {
    expect(Object.keys(createDefaultCardModifiers()).length).toBe(98);

    // NaN / corrupted redlineMaxRatio safety under #26 + #15
    const nanState = createArenaState(164_901, 'ashlance', [], { coolRate: 0, heatPerShot: 0 }, 5);
    expect(applyUpgradeCard(nanState, 'chassis-cryo-inversion-core', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(nanState, 'survival-reactive-counterbarrage', FULL_POOL)).toBe(true);
    nanState.turret.redlineMaxRatio = Number.NaN;
    nanState.turret.heat = nanState.turret.spec.maxHeat * CRYO_26_EFF.lowRedlineMaxRatio * 0.8;
    const preHeat = nanState.turret.heat;
    injectAsher(nanState, {
      x: TURRET_X - 40,
      y: DEFENSE_LINE_Y - 0.5,
      hp: 200,
      maxHp: 200,
      speed: 60,
      vy: 60,
      contactDamage: 20,
    });
    injectAsher(nanState, { x: TURRET_X, y: 420, hp: 5000, maxHp: 5000 });
    stepSim(nanState, IDLE_INPUT);
    expect(Number.isFinite(nanState.turret.heat)).toBe(true);
    expect(nanState.turret.heat).toBeCloseTo(preHeat, 4);

    // Bit-identical JSON round-trip determinism combining R164-1 burn merge + R164-3 #26+#48+#15
    const runDeterminism = (doRoundTrip: boolean): string => {
      const state = createArenaState(
        164_902,
        'ashlance',
        [],
        { coolRate: 0, heatPerShot: 0, damage: 120, projectileSpeed: 20_000, pierce: 2 },
        6,
      );
      expect(applyUpgradeCard(state, 'chassis-cryo-inversion-core', FULL_POOL)).toBe(true);
      expect(applyUpgradeCard(state, 'tide-storm-pylon-surge', FULL_POOL)).toBe(true);
      expect(applyUpgradeCard(state, 'survival-reactive-counterbarrage', FULL_POOL)).toBe(true);
      expect(applyUpgradeCard(state, 'tide-kiln-draft-bellows', FULL_POOL)).toBe(true);
      expect(applyUpgradeCard(state, 'ballistics-slag-contagion', FULL_POOL)).toBe(true);
      state.expansionMods!.kilnDraftCooldownTicks = 0;
      state.expansionMods!.kilnDraftActiveTicks = 300;

      const slagAegis = EXPANSION_ASHLING_BY_ID['slag-aegis']!;
      injectAsher(state, {
        kind: slagAegis.id,
        x: TURRET_X,
        y: 440,
        hp: 4000,
        maxHp: 4000,
        shield: slagAegis.shield,
        maxShield: slagAegis.shield,
        shieldDamageReduction: slagAegis.shieldDamageReduction,
        scorchBurnTicksLeft: 3,
        scorchBurnDps: Number((KILN_27_EFF.burnDps * 0.8845).toFixed(2)),
        scorchBurnArmorShred: 0.96,
      });
      injectAsher(state, {
        kind: 'ember-spitter',
        archetype: 'spitter',
        x: TURRET_X,
        y: 580,
        hp: 30,
        maxHp: 30,
      });
      injectAsher(state, {
        x: TURRET_X - 40,
        y: DEFENSE_LINE_Y - 8,
        hp: 200,
        maxHp: 200,
        speed: 30,
        vy: 30,
        contactDamage: 20,
      });
      state.turret.heat = state.turret.spec.maxHeat * (CRYO_26_EFF.lowRedlineMaxRatio - 0.05);

      let cur = state;
      for (let t = 0; t < 40; t += 1) {
        if (doRoundTrip && t === 10) {
          cur = JSON.parse(JSON.stringify(cur)) as SimState;
        }
        stepSim(cur, { aimX: TURRET_X, aimY: 440, holdFire: t === 0, throttleTier: 1 });
      }
      return hashSimState(cur);
    };

    expect(runDeterminism(true)).toBe(runDeterminism(false));
  });
});
