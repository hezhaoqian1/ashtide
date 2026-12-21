import { describe, expect, it, vi } from 'vitest';

vi.mock('phaser', () => ({
  default: {
    Scene: class {},
    AUTO: 0,
    CANVAS: 1,
    WEBGL: 2,
    Scale: { FIT: 1, CENTER_BOTH: 1 },
    Input: { Keyboard: { KeyCodes: new Proxy({}, { get: () => 0 }) } },
  },
}));
import { CARD_BY_ID } from '../src/data/cards.ts';
import {
  ALL_UPGRADE_CARDS,
  BATCH3A_CARD_BY_ID,
  BATCH4A1_EXPANSION_CARDS,
  BATCH4B1_EXPANSION_CARDS,
  BATCH4B2_EXPANSION_CARDS,
  type AnyUpgradeCardDef,
} from '../src/data/cardsExpansion.ts';
import { TIDEBRINGER_BY_ID } from '../src/data/tidebringers.ts';
import { FIELD_TUNING_BY_ID } from '../src/data/tunings.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import type { TurretId, UpgradeCardDef } from '../src/data/types.ts';
import {
  DEFAULT_ASHER_SPEC,
  FIXED_DT,
  HEAT_FLARE_VENT_BACKWASH_SNARE_MULT,
  HEAT_FLARE_VENT_BACKWASH_SNARE_TICKS,
  HIGHWAY_LANES,
  MUTUAL_FRAGILITY_HEAT_REFUND_CAP_PER_SEC,
  ROAD_TO_WORLD_SCALE,
  TICK_RATE,
  TURRET_X,
  applyFieldTuning,
  applyUpgradeCard,
  computeHeatFlareVentCoolAmount,
  createDefaultCardModifiers,
  createSimState,
  hashSimState,
  isExpansionCoolingRefundBlocked,
  makeWardenSpec,
  stepSim,
  turretDefToCreateSimOptions,
  type Asher,
  type BossAbilityEvent,
  type SimEvent,
  type SimState,
  type TideConfig,
  type TideProvider,
  type TurretSpec,
} from '../src/sim/index.ts';
import { AshtideScene } from '../src/game/AshtideScene.ts';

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

const FRAG_20_CARD = CARD_BY_ID['tide-glass-bounty']!;
const FRAG_20_EFF = getEffect(FRAG_20_CARD, 'mutual_fragility_pact');
const KILL_VENT_02_EFF = getEffect(CARD_BY_ID['chassis-kill-vent']!, 'kill_heat_vent');
const REDLINE_GOV_22_CARD = ALL_UPGRADE_CARDS.find((c) => c.id === 'chassis-redline-governor')!;
const CRYO_26_CARD = BATCH3A_CARD_BY_ID['chassis-cryo-inversion-core']!;
const CRYO_26_EFF = getEffect(CRYO_26_CARD, 'cryo_inversion_redline');
const FEED_SERVO_TUNING = FIELD_TUNING_BY_ID['tuning-feed-servo']!;
const COOLING_FINS_TUNING = FIELD_TUNING_BY_ID['tuning-cooling-fins']!;

const IRONSPINE_DEF = TIDEBRINGER_BY_ID['tidebringer-ironspine']!;
const BREACHFANG_DEF = TIDEBRINGER_BY_ID['tidebringer-breachfang']!;
const ASHENCROWN_DEF = TIDEBRINGER_BY_ID['tidebringer-ashencrown']!;
const ASHENCROWN_P1_COOL_MULT =
  ASHENCROWN_DEF.phases[0]?.ruleOverride?.kind === 'thermal_suppression'
    ? ASHENCROWN_DEF.phases[0].ruleOverride.coolRateMultiplier
    : 1;

const EXPECTED_FRAG_CAP_PER_SEC = 0.75;

function makeEmptyTideProvider(): TideProvider {
  return (tide: number): TideConfig => ({
    tide,
    name: `Slice BE Arena ${tide}`,
    isBossTide: false,
    intermissionTicks: 0,
    groups: [],
  });
}

function makeBossSoloTideProvider(bossTideNumber: 5 | 15 | 20): TideProvider {
  return (tide: number): TideConfig => ({
    tide: tide === 1 ? bossTideNumber : tide,
    name: `Slice BE Boss T${bossTideNumber}`,
    isBossTide: true,
    intermissionTicks: 0,
    groups: [
      {
        spec: makeWardenSpec(bossTideNumber),
        count: 1,
        spawnIntervalTicks: 1,
        startDelayTicks: 0,
        laneX: [HIGHWAY_LANES[2]!],
      },
    ],
  });
}

function makeFragilityCard(id: string, killHeatRefund: number): UpgradeCardDef {
  return {
    ...FRAG_20_CARD,
    id,
    name: `Synthetic Fragility (${id})`,
    ruleHook: {
      ...FRAG_20_CARD.ruleHook,
      effects: [
        {
          kind: 'mutual_fragility_pact',
          enemyHpMultiplier: FRAG_20_EFF.enemyHpMultiplier,
          incomingDamageMultiplier: FRAG_20_EFF.incomingDamageMultiplier,
          enemySpeedMultiplier: FRAG_20_EFF.enemySpeedMultiplier,
          killHeatRefund,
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
  const maxHp = overrides.maxHp ?? overrides.hp ?? 100;
  const maxShield = overrides.maxShield ?? overrides.shield ?? 0;
  const speed = overrides.speed ?? 0;
  const asher: Asher = {
    id,
    kind: overrides.kind ?? DEFAULT_ASHER_SPEC.id,
    name: overrides.name ?? `SliceBETarget #${id}`,
    archetype: overrides.archetype ?? 'crawler',
    x: overrides.x ?? TURRET_X,
    y: overrides.y ?? 460,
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
    contactDamage: overrides.contactDamage ?? 12,
    reward: overrides.reward ?? 5,
    isBoss: overrides.isBoss ?? false,
    formIndex: overrides.formIndex ?? 0,
    hitFlashMs: 0,
    kbResist: overrides.kbResist ?? 1,
    ...overrides,
  };
  state.ashers.push(asher);
  return asher;
}

function spawnCanonicalBossState(
  seed: number,
  bossTideNumber: 5 | 15 | 20,
  specOverrides: Partial<TurretSpec> = {},
): { readonly state: SimState; readonly boss: Asher } {
  const adapted = turretDefToCreateSimOptions(TURRET_BY_ID['ashlance']!);
  const state = createSimState(seed, {
    ...adapted,
    totalTides: 1,
    enableUpgrades: false,
    maxHp: 1_000_000,
    upgradeCards: FULL_POOL,
    turretSpec: {
      ...adapted.turretSpec,
      spreadRad: 0,
      heatSpreadRad: 0,
      critChance: 0,
      knockback: 0,
      projectileSpeed: 20_000,
      maxHeat: 100,
      heatPerShot: 0,
      coolRate: 0,
      ...specOverrides,
    },
    tideProvider: makeBossSoloTideProvider(bossTideNumber),
  });
  stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
  const boss = state.ashers.find((a) => a.isBoss);
  if (boss === undefined) {
    throw new Error(`Expected canonical Boss for T${bossTideNumber}`);
  }
  boss.entranceComplete = true;
  boss.phase1SummonTriggered = true;
  boss.phaseTransitionTicks = 0;
  boss.x = TURRET_X;
  boss.y = 360;
  boss.vy = 0;
  boss.speed = 0;
  state.ashers = [boss];
  return { state, boss };
}

describe('Core Slice BE — R89-1 [P1]: #20 mutual_fragility_pact leaky-bucket heat refund cap tightened to 0.75/s', () => {
  it('R89-1a: enforces 0.75/s leaky-bucket cap on same-tick burst, sustained 2.0s kills, over-cap clamping, and live #20 card', () => {
    expect(MUTUAL_FRAGILITY_HEAT_REFUND_CAP_PER_SEC).toBe(EXPECTED_FRAG_CAP_PER_SEC);
    // 1. Live #20 card + synthetic over-cap card both clamp mutualFragilityKillHeatRefund to 0.75
    const overCard = makeFragilityCard('be-r89-1a-over', 2.5);
    const pool = [...FULL_POOL, overCard];

    const sLive = createArenaState(89101, 'ashlance', [], {
      damage: 200,
      pierce: 10,
      projectileSpeed: 40_000,
      maxHeat: 100,
      heatPerShot: 0,
      coolRate: 0,
    });
    expect(applyUpgradeCard(sLive, FRAG_20_CARD.id, FULL_POOL)).toBe(true);
    const expectedLiveRefund = Math.min(
      Math.max(0, FRAG_20_EFF.killHeatRefund ?? 0),
      EXPECTED_FRAG_CAP_PER_SEC,
    );
    expect(sLive.cardMods.mutualFragilityKillHeatRefund).toBeCloseTo(expectedLiveRefund, 6);
    expect(sLive.cardMods.mutualFragilityKillHeatRefund).toBeLessThanOrEqual(
      EXPECTED_FRAG_CAP_PER_SEC,
    );

    const sOver = createArenaState(89102, 'ashlance', [overCard], {
      damage: 200,
      pierce: 10,
      projectileSpeed: 40_000,
      maxHeat: 100,
      heatPerShot: 0,
      coolRate: 0,
    });
    expect(applyUpgradeCard(sOver, overCard.id, pool)).toBe(true);
    expect(sOver.cardMods.mutualFragilityKillHeatRefund).toBe(EXPECTED_FRAG_CAP_PER_SEC);

    // 2. Same-tick 5 simultaneous kills at heat=80 -> strictly capped at 0.75 (80 -> 79.25, NOT 79.0!)
    sOver.turret.heat = 80;
    for (let i = 0; i < 5; i += 1) {
      injectAsher(sOver, { x: TURRET_X, y: 600 - i * 35, hp: 10, maxHp: 10 });
    }
    stepSim(sOver, { aimX: TURRET_X, aimY: 200, holdFire: true });
    expect(sOver.kills).toBe(5);
    expect(sOver.turret.heat).toBeCloseTo(80 - EXPECTED_FRAG_CAP_PER_SEC, 5);
    expect(sOver.cardMods.mutualFragilityHeatRefundBudgetUsed).toBeCloseTo(
      EXPECTED_FRAG_CAP_PER_SEC,
      5,
    );

    // 3. Sustained high-rate kills across 120 ticks (2.0s) after saturation -> strictly <= 1.50 (0.75/s)
    let totalAfterSat = 0;
    for (let t = 1; t <= 120; t += 1) {
      sOver.turret.heat = 80;
      if (t % 10 === 0) {
        injectAsher(sOver, { x: TURRET_X, y: 500, hp: 10, maxHp: 10 });
        injectAsher(sOver, { x: TURRET_X, y: 460, hp: 10, maxHp: 10 });
        sOver.turret.fireCooldown = 0;
        stepSim(sOver, { aimX: TURRET_X, aimY: 200, holdFire: true });
        totalAfterSat += 80 - sOver.turret.heat;
      } else {
        stepSim(sOver, { aimX: TURRET_X, aimY: 200, holdFire: false });
      }
    }
    expect(totalAfterSat).toBeGreaterThan(EXPECTED_FRAG_CAP_PER_SEC * 1.8);
    expect(totalAfterSat).toBeLessThanOrEqual(EXPECTED_FRAG_CAP_PER_SEC * 2 + 1e-6);

    // 4. 60 quiet ticks decay bucket cleanly back to undefined at 0.75/60 per tick
    for (let t = 0; t < TICK_RATE + 1; t += 1) {
      stepSim(sOver, { aimX: TURRET_X, aimY: 200, holdFire: false });
    }
    expect(sOver.cardMods.mutualFragilityHeatRefundBudgetUsed).toBeUndefined();
  });

  it('R89-1b: tidereel max-tuning (5x feed-servo + 5x cooling-fins) + solo #20 60Hz continuous fire with 15t 1-HP ashers overheats <= 36.0s (down from 39.15s)', () => {
    const s = createArenaState(89103, 'tidereel');
    expect(applyUpgradeCard(s, FRAG_20_CARD.id, FULL_POOL)).toBe(true);

    const feedMax = FEED_SERVO_TUNING.maxStacks ?? 5;
    const coolMax = COOLING_FINS_TUNING.maxStacks ?? 5;
    for (let i = 0; i < feedMax; i += 1) {
      expect(applyFieldTuning(s, FEED_SERVO_TUNING.id)).toBe(true);
    }
    for (let i = 0; i < coolMax; i += 1) {
      expect(applyFieldTuning(s, COOLING_FINS_TUNING.id)).toBe(true);
    }

    let overheatSec = -1;
    for (let t = 0; t < TICK_RATE * 50; t += 1) {
      if (t % 15 === 0) {
        injectAsher(s, { x: TURRET_X, y: 420, hp: 1, maxHp: 1 });
      }
      stepSim(s, { aimX: TURRET_X, aimY: 360, holdFire: true, throttleTier: 1 });
      if (s.turret.overheated) {
        overheatSec = (t + 1) / TICK_RATE;
        break;
      }
    }
    expect(s.kills, 'must actually kill spawned 1-HP ashers during sustained fire').toBeGreaterThan(
      100,
    );
    expect(overheatSec, 'tidereel max-tuning + #20 must overheat').toBeGreaterThan(0);
    expect(
      overheatSec,
      `tidereel max-tuning (5x feed + 5x cooling) + #20 overheatSec=${overheatSec.toFixed(2)}s must be <= 36.0s (was 39.15s > 38.0s)`,
    ).toBeLessThanOrEqual(36.0);
  });

  it('R89-1c: #20 + #02 skips duplicate #20 refund cleanly, and #22/#26 Redline guards still block #20 refund while hot-zone #26 refunds 0.75', () => {
    expect(KILL_VENT_02_EFF.maxHeatRefundPerSec).toBeGreaterThan(0);

    // 1. #20 + #02 matches solo #02 bit-for-bit on heat & killHeatRefundBudget, with #20 budget untouched
    const sSolo02 = createArenaState(89104, 'ashlance');
    const sBoth = createArenaState(89104, 'ashlance');
    expect(applyUpgradeCard(sSolo02, 'chassis-kill-vent', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(sBoth, 'chassis-kill-vent', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(sBoth, FRAG_20_CARD.id, FULL_POOL)).toBe(true);

    for (let t = 0; t < TICK_RATE * 10; t += 1) {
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
      if (sSolo02.turret.overheated) break;
    }

    // 2. #22 Redline Governor blocks #20 refund inside Redline (80%)
    const s22 = createArenaState(89105, 'ashlance', [], {
      damage: 200,
      pierce: 4,
      projectileSpeed: 40_000,
      maxHeat: 100,
      heatPerShot: 0,
      coolRate: 0,
    });
    expect(applyUpgradeCard(s22, REDLINE_GOV_22_CARD.id, FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(s22, FRAG_20_CARD.id, FULL_POOL)).toBe(true);
    s22.turret.heat = 80;
    const tgt22 = injectAsher(s22, { x: TURRET_X, y: 440, hp: 5, maxHp: 5 });
    stepSim(s22, { aimX: TURRET_X, aimY: 440, holdFire: true });
    expect(tgt22.hp).toBe(0);
    expect(s22.turret.heat).toBeCloseTo(80, 5);
    expect(s22.cardMods.mutualFragilityHeatRefundBudgetUsed).toBeUndefined();

    // 3. #26 Cryo Inversion blocks inside & boundary-crossing, while hot zone refunds capped amount
    const cryoMaxPct = CRYO_26_EFF.lowRedlineMaxRatio * 100;
    const synthFrag = makeFragilityCard('be-r89-1c-cap', 1.5);
    const pool26 = [...FULL_POOL, synthFrag];
    const s26 = createArenaState(89106, 'ashlance', [synthFrag], {
      damage: 200,
      pierce: 4,
      projectileSpeed: 40_000,
      maxHeat: 100,
      heatPerShot: 0,
      coolRate: 0,
    });
    expect(applyUpgradeCard(s26, CRYO_26_CARD.id, pool26)).toBe(true);
    expect(applyUpgradeCard(s26, synthFrag.id, pool26)).toBe(true);

    const lowCryoHeat = Math.max(5, cryoMaxPct - 5);
    const edgeCryoHeat = cryoMaxPct + EXPECTED_FRAG_CAP_PER_SEC * 0.5;
    const hotCryoHeat = Math.min(90, Math.max(60, cryoMaxPct + 25));

    for (const blockedHeat of [lowCryoHeat, edgeCryoHeat]) {
      s26.turret.heat = blockedHeat;
      s26.turret.fireCooldown = 0;
      const tgt = injectAsher(s26, { x: TURRET_X, y: 440, hp: 5, maxHp: 5 });
      stepSim(s26, { aimX: TURRET_X, aimY: 440, holdFire: true });
      expect(tgt.hp).toBe(0);
      expect(s26.turret.heat).toBeCloseTo(blockedHeat, 5);
      expect(s26.cardMods.mutualFragilityHeatRefundBudgetUsed).toBeUndefined();
    }

    s26.turret.heat = hotCryoHeat;
    s26.turret.fireCooldown = 0;
    const hotTgt = injectAsher(s26, { x: TURRET_X, y: 440, hp: 5, maxHp: 5 });
    stepSim(s26, { aimX: TURRET_X, aimY: 440, holdFire: true });
    expect(hotTgt.hp).toBe(0);
    expect(s26.turret.heat).toBeCloseTo(hotCryoHeat - EXPECTED_FRAG_CAP_PER_SEC, 5);
    expect(s26.cardMods.mutualFragilityHeatRefundBudgetUsed).toBeCloseTo(
      EXPECTED_FRAG_CAP_PER_SEC,
      5,
    );
  });
});

describe('Core Slice BE — R89-2 [P1]: Tidebringer counter-cooling (heat_flare -12/-8 & lunge_surge -7) gated by #22 Redline & #26 Cryo-Redline lock', () => {
  interface HeatFlareScenario {
    readonly label: string;
    readonly bossTide: 5 | 15 | 20;
    readonly formIndex: 1 | 2;
    readonly expectedHeatAdd: number;
    readonly expectedVentCool: number;
    readonly isAshencrownP1: boolean;
  }

  const ironspineP2HeatAdd =
    IRONSPINE_DEF.phases[1]!.pressure?.kind === 'heat_flare'
      ? IRONSPINE_DEF.phases[1]!.pressure.turretHeatAdd
      : 0;
  const breachfangP2HeatAdd =
    BREACHFANG_DEF.phases[1]!.pressure?.kind === 'heat_flare'
      ? BREACHFANG_DEF.phases[1]!.pressure.turretHeatAdd
      : 0;
  const ashencrownP1HeatAdd =
    ASHENCROWN_DEF.phases[0]!.pressure?.kind === 'heat_flare'
      ? ASHENCROWN_DEF.phases[0]!.pressure.turretHeatAdd
      : 0;

  const HEAT_FLARE_SCENARIOS: readonly HeatFlareScenario[] = [
    {
      label: 'Ironspine P2',
      bossTide: 5,
      formIndex: 2,
      expectedHeatAdd: ironspineP2HeatAdd,
      expectedVentCool: computeHeatFlareVentCoolAmount(ironspineP2HeatAdd),
      isAshencrownP1: false,
    },
    {
      label: 'Breachfang P2',
      bossTide: 15,
      formIndex: 2,
      expectedHeatAdd: breachfangP2HeatAdd,
      expectedVentCool: computeHeatFlareVentCoolAmount(breachfangP2HeatAdd),
      isAshencrownP1: false,
    },
    {
      label: 'Ashencrown P1',
      bossTide: 20,
      formIndex: 1,
      expectedHeatAdd: ashencrownP1HeatAdd,
      expectedVentCool: computeHeatFlareVentCoolAmount(ashencrownP1HeatAdd),
      isAshencrownP1: true,
    },
  ];

  function runHeatFlareVentTick(
    scenario: HeatFlareScenario,
    cardId: string | null,
    initialHeat: number,
    coolRate: number,
    seed: number,
  ): {
    readonly state: SimState;
    readonly boss: Asher;
    readonly escort: Asher;
    readonly flareEv: BossAbilityEvent | undefined;
    readonly bossHpBefore: number;
    readonly bossShieldBefore: number;
    readonly bossYBefore: number;
  } {
    const { state, boss } = spawnCanonicalBossState(seed, scenario.bossTide, {
      maxHeat: 100,
      coolRate,
      heatPerShot: 0,
    });
    if (cardId !== null) {
      expect(applyUpgradeCard(state, cardId, FULL_POOL)).toBe(true);
    }
    boss.formIndex = scenario.formIndex;
    boss.stopRange = 0;
    boss.shield = Math.max(boss.shield, 200);
    boss.maxShield = Math.max(boss.maxShield, 200);
    boss.telegraphKind = 'heat_flare';
    boss.telegraphTicksLeft = 1;
    boss.telegraphTotalTicks = 54;
    boss.telegraphDamageTaken = 0;
    boss.telegraphShieldDamageTaken = 0;

    // Engageable non-boss escort to verify Coolant-Backwash snare still triggers
    const escort = injectAsher(state, {
      x: TURRET_X + 60,
      y: 420,
      hp: 500,
      maxHp: 500,
      speed: 40,
      kbResist: 0,
    });

    // Ready for hold-fire vent-deflect: shotsFired > 0, recoil = 0, fireCooldown = 0, not overheated
    state.turret.shotsFired = 1;
    state.turret.recoil = 0;
    state.turret.fireCooldown = 0;
    state.turret.overheated = false;
    state.turret.heat = initialHeat;

    const bossHpBefore = boss.hp;
    const bossShieldBefore = boss.shield;
    const bossYBefore = boss.y;

    const events: readonly SimEvent[] = stepSim(state, {
      aimX: TURRET_X,
      aimY: 200,
      holdFire: false,
      throttleTier: 1,
    });
    const flareEv = events.find(
      (e): e is BossAbilityEvent =>
        e.type === 'boss_ability' && e.abilityKind === 'heat_flare' && e.phase === 'trigger',
    );
    return { state, boss, escort, flareEv, bossHpBefore, bossShieldBefore, bossYBefore };
  }

  it('R89-2a: Ironspine P2, Breachfang P2, & Ashencrown P1 heat_flare vent-deflect does NOT cool turret inside #22 Redline or #26 Cryo (inside & boundary-crossing), while preserving deflect immunity, backwash snare, backfire & hot-zone #26 cooling', () => {
    for (const sc of HEAT_FLARE_SCENARIOS) {
      expect(sc.expectedVentCool, `${sc.label} must define positive vent cooling`).toBeGreaterThan(
        0,
      );
    }

    const cryoMaxPct = CRYO_26_EFF.lowRedlineMaxRatio * 100;

    for (let i = 0; i < HEAT_FLARE_SCENARIOS.length; i += 1) {
      const sc = HEAT_FLARE_SCENARIOS[i]!;
      const cryoLowHeat = Math.max(5, cryoMaxPct - 5);
      const cryoEdgeHeat = cryoMaxPct + Math.min(sc.expectedVentCool * 0.5, 7);
      const cryoHotHeat = Math.min(90, Math.max(60, cryoMaxPct + sc.expectedVentCool + 12));

      // 1. #22 Redline Governor at h0 = 80 (with realistic passive cooling coolRate = 22.8 => zero vent drop!)
      const res22 = runHeatFlareVentTick(sc, REDLINE_GOV_22_CARD.id, 80, 22.8, 89200 + i * 10);
      expect(res22.flareEv, `${sc.label} #22 must still emit heat_flare trigger`).toBeDefined();
      expect(res22.flareEv?.value, `${sc.label} #22 must still nullify heat_flare surge`).toBe(0);
      expect(
        res22.flareEv?.counterplayBreak,
        `${sc.label} #22 must still preserve counterplayBreak deflect`,
      ).toBe(true);
      expect(
        res22.escort.snareTicksLeft,
        `${sc.label} #22 must still apply Coolant-Backwash snare`,
      ).toBe(HEAT_FLARE_VENT_BACKWASH_SNARE_TICKS - 1);
      expect(res22.escort.snareSpeedMult).toBeCloseTo(HEAT_FLARE_VENT_BACKWASH_SNARE_MULT, 5);
      const expectedPassive22 =
        80 - (sc.isAshencrownP1 ? 22.8 * ASHENCROWN_P1_COOL_MULT : 22.8) * FIXED_DT;
      expect(
        res22.state.turret.heat,
        `${sc.label} #22 h0=80 MUST NOT apply -${sc.expectedVentCool} counter-cooling`,
      ).toBeCloseTo(expectedPassive22, 4);
      expect(res22.state.turret.inRedlineZone).toBe(true);
      if (sc.isAshencrownP1) {
        expect(
          res22.boss.shield + res22.boss.hp,
          'Ashencrown P1 #22 must still apply furnace backfire damage',
        ).toBeLessThan(res22.bossShieldBefore + res22.bossHpBefore);
        expect(res22.boss.y, 'Ashencrown P1 #22 must still push back').toBeLessThan(
          res22.bossYBefore,
        );
      }

      // 2. #26 Cryo Inversion inside Cryo Redline -> MUST NOT cool!
      const res26Low = runHeatFlareVentTick(sc, CRYO_26_CARD.id, cryoLowHeat, 0, 89201 + i * 10);
      expect(res26Low.flareEv?.value).toBe(0);
      expect(res26Low.flareEv?.counterplayBreak).toBe(true);
      expect(res26Low.escort.snareTicksLeft).toBe(HEAT_FLARE_VENT_BACKWASH_SNARE_TICKS - 1);
      expect(
        res26Low.state.turret.heat,
        `${sc.label} #26 low heat MUST NOT apply -${sc.expectedVentCool} counter-cooling`,
      ).toBeCloseTo(cryoLowHeat, 4);

      // 3. #26 Cryo Inversion boundary-crossing -> MUST NOT yank into Cryo Redline!
      const res26Edge = runHeatFlareVentTick(
        sc,
        CRYO_26_CARD.id,
        cryoEdgeHeat,
        20.4,
        89202 + i * 10,
      );
      expect(res26Edge.flareEv?.value).toBe(0);
      expect(res26Edge.flareEv?.counterplayBreak).toBe(true);
      expect(res26Edge.escort.snareTicksLeft).toBe(HEAT_FLARE_VENT_BACKWASH_SNARE_TICKS - 1);
      const expectedPassive26Edge =
        cryoEdgeHeat -
        (sc.isAshencrownP1 ? 20.4 * ASHENCROWN_P1_COOL_MULT : 20.4) *
          CRYO_26_EFF.passiveCoolMultiplier *
          FIXED_DT;
      expect(
        res26Edge.state.turret.heat,
        `${sc.label} #26 edge heat MUST NOT yank heat into <= ${cryoMaxPct}% Cryo Redline`,
      ).toBeCloseTo(expectedPassive26Edge, 4);
      expect(res26Edge.state.turret.heat).toBeGreaterThan(cryoMaxPct + 1e-6);

      // 4. #26 Cryo Inversion hot-zone control -> STILL cools cleanly!
      const res26Hot = runHeatFlareVentTick(sc, CRYO_26_CARD.id, cryoHotHeat, 0, 89203 + i * 10);
      expect(res26Hot.flareEv?.value).toBe(0);
      expect(res26Hot.flareEv?.counterplayBreak).toBe(true);
      expect(
        res26Hot.state.turret.heat,
        `${sc.label} #26 hot-zone control MUST still vent -${sc.expectedVentCool}`,
      ).toBeCloseTo(cryoHotHeat - sc.expectedVentCool, 4);
    }
  });

  function runBreachfangP3LungeInterrupt(
    cardId: string | null,
    initialHeat: number,
    seed: number,
  ): {
    readonly state: SimState;
    readonly boss: Asher;
    readonly intrEv: BossAbilityEvent | undefined;
    readonly bossYBefore: number;
    readonly bossShieldBefore: number;
    readonly expectedCool: number;
    readonly expectedStaggerTicks: number;
    readonly expectedPushPx: number;
    readonly expectedCooldownTicks: number;
    readonly expectedBackfireShield: number;
  } {
    const p3 = BREACHFANG_DEF.phases[2]!;
    const p3Ci = p3.chargeInterrupt!;
    const expectedCool = p3Ci.counterplayTurretHeatCool ?? 0;
    const expectedStaggerTicks = Math.round(p3Ci.staggerSec * TICK_RATE);
    const expectedPushPx = p3Ci.pushbackRoadUnits * ROAD_TO_WORLD_SCALE;
    const expectedCooldownTicks =
      p3.pressure?.kind === 'lunge_surge' ? Math.round(p3.pressure.intervalSec * TICK_RATE) : 0;

    const { state, boss } = spawnCanonicalBossState(seed, 15, {
      damage: 400, // exceeds Breachfang P3 7% maxHp interrupt threshold in 1 hit
      maxHeat: 100,
      heatPerShot: 0,
      coolRate: 0,
      projectileSpeed: 40_000,
    });
    if (cardId !== null) {
      expect(applyUpgradeCard(state, cardId, FULL_POOL)).toBe(true);
    }

    boss.formIndex = 3;
    boss.stopRange = 0;
    boss.hardness = 0;
    boss.shieldDamageReduction = 0;
    boss.maxShield = 1000;
    boss.shield = 1000; // survives 400-dmg hit with 600 shield so 15% backfireShieldRatio (150) is observable
    boss.hp = Math.max(1, Math.floor(boss.maxHp * p3.hpThresholdRatio));
    boss.y = 450;
    boss.telegraphKind = 'lunge_surge';
    boss.telegraphTicksLeft = 40;
    boss.telegraphTotalTicks = 63;
    boss.telegraphDamageTaken = 0;
    boss.telegraphShieldDamageTaken = 0;
    boss.chargeInterruptThresholdRatio = p3Ci.damageThresholdRatio;
    boss.chargeInterruptPushbackPx = expectedPushPx;

    state.turret.heat = initialHeat;
    state.turret.overheated = false;
    state.turret.fireCooldown = 0;

    const bossYBefore = boss.y;
    const bossShieldBefore = boss.shield;
    const expectedBackfireShield = Math.round(boss.maxShield * (p3Ci.backfireShieldRatio ?? 0));

    const events = stepSim(state, {
      aimX: boss.x,
      aimY: boss.y,
      holdFire: true,
      throttleTier: 1,
    });
    const intrEv = events.find(
      (e): e is BossAbilityEvent =>
        e.type === 'boss_ability' &&
        e.abilityKind === 'charge_interrupt' &&
        e.phase === 'trigger',
    );
    return {
      state,
      boss,
      intrEv,
      bossYBefore,
      bossShieldBefore,
      expectedCool,
      expectedStaggerTicks,
      expectedPushPx,
      expectedCooldownTicks,
      expectedBackfireShield,
    };
  }

  it('R89-2b: Breachfang P3 lunge_surge counter does NOT cool turret inside #22 Redline or #26 Cryo (inside & boundary-crossing), while preserving stagger, pushback, cooldown reset, shield backfire & hot-zone #26 cooling', () => {
    const cryoMaxPct = CRYO_26_EFF.lowRedlineMaxRatio * 100;

    // 1. #22 Redline Governor at h0 = 86.64 -> MUST NOT cool!
    const res22 = runBreachfangP3LungeInterrupt(REDLINE_GOV_22_CARD.id, 86.64, 89250);
    expect(res22.expectedCool).toBeGreaterThan(0);
    expect(res22.intrEv, 'Breachfang P3 #22 must still trigger charge_interrupt').toBeDefined();
    expect(res22.intrEv?.backfireShieldDamage).toBe(res22.expectedBackfireShield);
    expect(res22.boss.chargeInterruptStaggerTicks).toBe(res22.expectedStaggerTicks);
    expect(res22.boss.y).toBeCloseTo(res22.bossYBefore - res22.expectedPushPx, 4);
    expect(res22.boss.pressureCooldownTicks).toBe(res22.expectedCooldownTicks);
    expect(
      res22.state.turret.heat,
      `Breachfang P3 #22 h0=86.64 MUST NOT apply -${res22.expectedCool} counter-cooling`,
    ).toBeCloseTo(86.64, 4);

    const cryoLowHeat = Math.max(5, cryoMaxPct - 5);
    const cryoEdgeHeat = cryoMaxPct + Math.min(res22.expectedCool * 0.5, 4);
    const cryoHotHeat = Math.min(90, Math.max(60, cryoMaxPct + res22.expectedCool + 12));

    // 2. #26 Cryo Inversion inside Cryo Redline -> MUST NOT cool!
    const res26Low = runBreachfangP3LungeInterrupt(CRYO_26_CARD.id, cryoLowHeat, 89251);
    expect(res26Low.intrEv).toBeDefined();
    expect(res26Low.intrEv?.backfireShieldDamage).toBe(res26Low.expectedBackfireShield);
    expect(res26Low.boss.chargeInterruptStaggerTicks).toBe(res26Low.expectedStaggerTicks);
    expect(res26Low.boss.y).toBeCloseTo(res26Low.bossYBefore - res26Low.expectedPushPx, 4);
    expect(res26Low.boss.pressureCooldownTicks).toBe(res26Low.expectedCooldownTicks);
    expect(
      res26Low.state.turret.heat,
      `Breachfang P3 #26 low heat MUST NOT apply -${res26Low.expectedCool} counter-cooling`,
    ).toBeCloseTo(cryoLowHeat, 4);

    // 3. #26 Cryo Inversion boundary-crossing -> MUST NOT yank into Cryo Redline!
    const res26Edge = runBreachfangP3LungeInterrupt(CRYO_26_CARD.id, cryoEdgeHeat, 89252);
    expect(res26Edge.intrEv).toBeDefined();
    expect(res26Edge.intrEv?.backfireShieldDamage).toBe(res26Edge.expectedBackfireShield);
    expect(res26Edge.boss.chargeInterruptStaggerTicks).toBe(res26Edge.expectedStaggerTicks);
    expect(res26Edge.boss.y).toBeCloseTo(res26Edge.bossYBefore - res26Edge.expectedPushPx, 4);
    expect(res26Edge.boss.pressureCooldownTicks).toBe(res26Edge.expectedCooldownTicks);
    expect(
      res26Edge.state.turret.heat,
      `Breachfang P3 #26 edge heat MUST NOT yank heat into <= ${cryoMaxPct}% Cryo Redline`,
    ).toBeCloseTo(cryoEdgeHeat, 4);
    expect(res26Edge.state.turret.heat).toBeGreaterThan(cryoMaxPct + 1e-6);

    // 4. #26 Cryo Inversion hot-zone control -> STILL applies counter-cooling & counterplayBreak: true!
    const res26Hot = runBreachfangP3LungeInterrupt(CRYO_26_CARD.id, cryoHotHeat, 89253);
    expect(res26Hot.intrEv).toBeDefined();
    expect(res26Hot.intrEv?.counterplayBreak).toBe(true);
    expect(res26Hot.state.turret.heat).toBeCloseTo(cryoHotHeat - res26Hot.expectedCool, 4);
  });

  it('R89-2c: baseline control (no #22, no #26) still applies full counter-cooling identically, preserves 98 CardModifiers keys & deterministic JSON round-trip', () => {
    expect(Object.keys(createDefaultCardModifiers()).length).toBe(98);

    // 1. Baseline heat_flare across Ironspine P2, Breachfang P2, Ashencrown P1
    for (let i = 0; i < HEAT_FLARE_SCENARIOS.length; i += 1) {
      const sc = HEAT_FLARE_SCENARIOS[i]!;
      const resA = runHeatFlareVentTick(sc, null, 80, 0, 89300 + i);
      const resB = runHeatFlareVentTick(sc, null, 80, 0, 89300 + i);
      expect(resA.flareEv?.value).toBe(0);
      expect(resA.flareEv?.counterplayBreak).toBe(true);
      expect(
        resA.state.turret.heat,
        `${sc.label} baseline MUST still vent full -${sc.expectedVentCool}`,
      ).toBeCloseTo(80 - sc.expectedVentCool, 4);
      expect(hashSimState(resA.state)).toBe(hashSimState(resB.state));
      expect(hashSimState(JSON.parse(JSON.stringify(resA.state)) as SimState)).toBe(
        hashSimState(resA.state),
      );
    }

    // 2. Baseline Breachfang P3 lunge_surge
    const resLungeA = runBreachfangP3LungeInterrupt(null, 86.64, 89350);
    const resLungeB = runBreachfangP3LungeInterrupt(null, 86.64, 89350);
    expect(resLungeA.intrEv?.counterplayBreak).toBe(true);
    expect(resLungeA.state.turret.heat).toBeCloseTo(86.64 - resLungeA.expectedCool, 4);
    expect(hashSimState(resLungeA.state)).toBe(hashSimState(resLungeB.state));
    expect(hashSimState(JSON.parse(JSON.stringify(resLungeA.state)) as SimState)).toBe(
      hashSimState(resLungeA.state),
    );
  });

  it('BE-R1-2: AshtideScene suppresses heat_flare -N cooling callout under #22/#26 lock while preserving hot-zone #26 & baseline -N callouts', () => {
    type SceneInternal = {
      sim: SimState;
      preStepAsherById: Map<number, { kind: string; formIndex: number }>;
      findAsherById: (id: number) => Asher | undefined;
      resolveHeatFlareVentCoolAmountForEvent: (
        ev: BossAbilityEvent,
        heatBeforeTick?: number,
      ) => number;
    };
    const proto = AshtideScene.prototype as unknown as SceneInternal;
    const scIron = HEAT_FLARE_SCENARIOS[0]!;
    const cryoMaxPct = CRYO_26_EFF.lowRedlineMaxRatio * 100;

    const evalCalloutVentCool = (
      res: ReturnType<typeof runHeatFlareVentTick>,
      heatBeforeTick?: number,
    ): number => {
      const fakeScene: SceneInternal = {
        sim: res.state,
        preStepAsherById: new Map(),
        findAsherById: (id) => res.state.ashers.find((a) => a.id === id),
        resolveHeatFlareVentCoolAmountForEvent: proto.resolveHeatFlareVentCoolAmountForEvent,
      };
      return fakeScene.resolveHeatFlareVentCoolAmountForEvent(res.flareEv!, heatBeforeTick);
    };

    // 1. #22 Redline blocked -> callout ventCool MUST be 0 (falls back to '停火泄压!' / '炉膛反噬!')
    const res22 = runHeatFlareVentTick(scIron, REDLINE_GOV_22_CARD.id, 80, 22.8, 89401);
    expect(evalCalloutVentCool(res22, 80)).toBe(0);
    expect(evalCalloutVentCool(res22)).toBe(0);
    expect(
      isExpansionCoolingRefundBlocked(
        res22.state,
        Math.min(res22.state.turret.heat, scIron.expectedVentCool),
      ),
    ).toBe(true);

    // 2. #26 Cryo boundary-crossing blocked -> callout ventCool MUST be 0
    const cryoEdgeHeat = cryoMaxPct + Math.min(scIron.expectedVentCool * 0.5, 7);
    const res26Edge = runHeatFlareVentTick(scIron, CRYO_26_CARD.id, cryoEdgeHeat, 20.4, 89402);
    expect(evalCalloutVentCool(res26Edge, cryoEdgeHeat)).toBe(0);
    expect(evalCalloutVentCool(res26Edge)).toBe(0);

    // 3. #26 Cryo hot-zone (where post-vent heat would be near Cryo threshold, e.g. 50 -> 38) -> MUST STILL report full -N!
    const nearHotHeat = cryoMaxPct + scIron.expectedVentCool + 3;
    const res26NearHot = runHeatFlareVentTick(scIron, CRYO_26_CARD.id, nearHotHeat, 0, 89403);
    expect(res26NearHot.state.turret.heat).toBeCloseTo(nearHotHeat - scIron.expectedVentCool, 4);
    expect(evalCalloutVentCool(res26NearHot, nearHotHeat)).toBe(scIron.expectedVentCool);

    // 4. Baseline (no #22/#26) -> MUST report full -N!
    const resBase = runHeatFlareVentTick(scIron, null, 80, 0, 89404);
    expect(evalCalloutVentCool(resBase, 80)).toBe(scIron.expectedVentCool);
    expect(evalCalloutVentCool(resBase)).toBe(scIron.expectedVentCool);
  });
});
