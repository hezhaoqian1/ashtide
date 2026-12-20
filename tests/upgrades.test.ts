import { describe, expect, it } from 'vitest';
import { CARD_BY_ID, UPGRADE_CARDS } from '../src/data/cards.ts';
import { getActiveSynergyPartners } from '../src/data/cardsExpansion.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import type { CardEffect, FieldTuningEffect, UpgradeCardDef } from '../src/data/types.ts';
import { turretDefToCreateSimOptions } from '../src/sim/turretAdapter.ts';
import {
  checkMortarFuelAirDetonationExpansion,
  checkMortarPylonRelayExpansion,
  checkProjectilePylonRelayExpansion,
  commitGuardrailBounce,
  computePierceAndBankshotMult,
  onBarrierAbsorbedExpansion,
  onMainHitAsherExpansion,
  prepareGuardrailWallContact,
  releaseAsherEmberCharges,
  stepTurretPostFireExpansion,
} from '../src/sim/cardsExpansion.ts';
import {
  META_GATED_CARD_IDS,
  STARTER_CARD_IDS,
  resolveUnlockedUpgradeCards,
} from '../src/meta/index.ts';
import {
  ALL_CARD_BY_ID,
  ALL_IMPLEMENTED_UPGRADE_CARDS,
  ARMORED_ASHER_SPEC,
  ARMOR_MITIGATION_SCALE,
  DEFAULT_ASHER_SPEC,
  DEFAULT_TIDE_CLEAR_REPAIR,
  DEFAULT_TURRET_SPEC,
  DEFENSE_LINE_Y,
  FIELD_TUNINGS,
  FIELD_TUNING_BY_ID,
  FIELD_TUNING_CATEGORY,
  HIGHWAY_LANES,
  IMPLEMENTED_UPGRADE_CARDS,
  IMPLEMENTED_UPGRADE_CARD_IDS,
  MAX_DEPLOYABLES,
  ONBOARDING_T1_TEACHING_BUCKETS,
  ONBOARDING_T1_TRAP_CARD_IDS,
  POST_CLEAR_PAUSE_TICKS,
  ROAD_TO_WORLD_SCALE,
  RULE_CARD_DRAFT_TIDES,
  SPRINTER_ASHER_SPEC,
  TICK_RATE,
  TOP_ENGAGE_Y,
  TURRET_X,
  TURRET_Y,
  UPGRADE_POOL,
  applyFieldTuning,
  applyUpgradeCard,
  buildTideState,
  computeExpansionShotMods,
  countEligibleFieldTunings,
  countEligibleUpgrades,
  createSimState,
  getCardVisualMeta,
  getDefaultTideConfig,
  getEffectiveEmberAttachCooldownTicks,
  getOrCreateExpansionMods,
  getOwnedTuningCount,
  getTideDraftKind,
  getUpgradeStackCount,
  hashSimState,
  makeWardenSpec,
  onAsherKilledExpansion,
  onBeginTideExpansion,
  onMainTurretPostFireExpansion,
  onThrottleChangeExpansion,
  recordOfferedRuleCards,
  resolveDraftOfferKind,
  rollFieldTuningChoices,
  rollUpgradeChoices,
  stepDeployablesExpansion,
  stepExpansionTickTimers,
  stepSim,
  stepTideSpawner,
  type ArcChainEvent,
  type Asher,
  type AsherSpec,
  type CardModifiers,
  type DeployableSpawnEvent,
  type EmberDetonateEvent,
  type ExpansionDamageCallbacks,
  type ExpansionShotMods,
  type FuelAirBlastEvent,
  type HitEvent,
  type KillEvent,
  type OverheatBlastEvent,
  type OverheatEvent,
  type OverkillBlastEvent,
  type Projectile,
  type QuenchConeEvent,
  type SimEvent,
  type SimInput,
  type SimState,
  type TideConfig,
  type TideDraftKind,
  type TurretHitEvent,
  type UpgradeOfferedEvent,
  type UpgradePickedEvent,
} from '../src/sim/index.ts';

function getCardEffect<K extends CardEffect['kind']>(
  cardId: string,
  kind: K,
): Extract<CardEffect, { readonly kind: K }> {
  const card = CARD_BY_ID[cardId];
  if (!card) {
    throw new Error(`Missing card ${cardId}`);
  }
  const found = card.ruleHook.effects.find(
    (e): e is Extract<CardEffect, { readonly kind: K }> => e.kind === kind,
  );
  if (!found) {
    throw new Error(`Missing effect ${kind} on card ${cardId}`);
  }
  return found;
}

function getTuningEffect<K extends FieldTuningEffect['kind']>(
  tuningId: string,
  kind: K,
): Extract<FieldTuningEffect, { readonly kind: K }> {
  const tuning = FIELD_TUNING_BY_ID[tuningId];
  if (!tuning || tuning.effect.kind !== kind) {
    throw new Error(`Missing tuning ${tuningId} (${kind})`);
  }
  return tuning.effect as Extract<FieldTuningEffect, { readonly kind: K }>;
}

function makeCustomTideProvider(
  spec: AsherSpec,
  options: {
    readonly count?: number;
    readonly laneX?: readonly number[];
    readonly startDelayTicks?: number;
    readonly spawnIntervalTicks?: number;
    readonly intermissionTicks?: number;
  } = {},
): (tide: number) => TideConfig {
  return (tide: number) => ({
    tide,
    name: `测试第 ${tide} 潮`,
    isBossTide: tide % 5 === 0,
    intermissionTicks: options.intermissionTicks ?? 60,
    groups: [
      {
        spec: {
          ...spec,
          maxHp: Math.round(spec.maxHp * (1 + (tide - 1) * 0.1)),
        },
        count: options.count ?? 1,
        spawnIntervalTicks: options.spawnIntervalTicks ?? 12,
        startDelayTicks: options.startDelayTicks ?? 1,
        laneX: options.laneX ?? [TURRET_X],
      },
    ],
  });
}

function advanceUntilPhase(
  state: SimState,
  targetPhase: SimState['phase'],
  maxTicks: number,
  input: SimInput = { aimX: TURRET_X, aimY: 120, holdFire: true },
  tideProviderOverride?: (tide: number) => TideConfig,
): SimEvent[] {
  const collected: SimEvent[] = [];
  for (let i = 0; i < maxTicks; i += 1) {
    if (state.phase === targetPhase) {
      break;
    }
    const events = stepSim(state, input, tideProviderOverride);
    collected.push(...events);
  }
  return collected;
}

describe('system rule-rewriting cards, post-clear pause flow, and determinism', () => {
  it('pauses for POST_CLEAR_PAUSE_TICKS after tide clear, offers 3 unique system UPGRADE_CARDS, freezes on invalid picks, and resets cleanly into next tide', () => {
    const provider = makeCustomTideProvider(
      { ...DEFAULT_ASHER_SPEC, maxHp: 30, speed: 90, reward: 10 },
      { count: 1, startDelayTicks: 1, laneX: [TURRET_X], intermissionTicks: 150 },
    );

    const state = createSimState(1001, {
      totalTides: 3,
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        spreadRad: 0,
        damage: 40,
        critChance: 0,
      },
      tideProvider: provider,
    });

    expect(state.enableUpgrades).toBe(true);
    expect(UPGRADE_POOL).toBe(UPGRADE_CARDS);
    expect(UPGRADE_POOL.length).toBe(20);
    expect(IMPLEMENTED_UPGRADE_CARDS.length).toBe(20);
    expect(IMPLEMENTED_UPGRADE_CARD_IDS.length).toBe(20);
    expect(IMPLEMENTED_UPGRADE_CARD_IDS).toEqual(IMPLEMENTED_UPGRADE_CARDS.map((c) => c.id));

    // Step until tide_clear fires -> must enter short intermission pause first, NOT upgrade immediately
    let clearedTick = -1;
    for (let t = 0; t < 200; t += 1) {
      const evs = stepSim(state, { aimX: TURRET_X, aimY: 120, holdFire: true });
      if (evs.some((e) => e.type === 'tide_clear' && e.tide === 1)) {
        clearedTick = state.tick;
        break;
      }
    }
    expect(clearedTick).toBeGreaterThan(0);
    expect(state.phase).toBe('intermission');
    expect(state.tideState.pendingUpgradeAfterClear).toBe(true);
    expect(state.tideState.intermissionTicksLeft).toBe(POST_CLEAR_PAUSE_TICKS);
    expect(state.upgradeChoices).toEqual([]);

    // First 35 pause ticks remain in intermission
    for (let t = 0; t < POST_CLEAR_PAUSE_TICKS - 1; t += 1) {
      const evs = stepSim(state, { aimX: TURRET_X, aimY: 120, holdFire: true });
      expect(state.phase).toBe('intermission');
      expect(evs.some((e) => e.type === 'upgrade_offered')).toBe(false);
    }

    // Tick 36 opens upgrade draft with 3 unique real system cards
    const offerEvents = stepSim(state, { aimX: TURRET_X, aimY: 120, holdFire: true });
    expect(state.phase).toBe('upgrade');
    expect(state.tide).toBe(1);
    expect(state.tideState.pendingUpgradeAfterClear).toBe(false);
    expect(state.upgradeChoices.length).toBe(3);

    const choiceIds = state.upgradeChoices.map((c) => c.id);
    expect(new Set(choiceIds).size).toBe(3);
    for (const choice of state.upgradeChoices) {
      const def = UPGRADE_CARDS.find((card) => card.id === choice.id);
      expect(def).toBeDefined();
      expect(choice.name).toBe(def?.name);
      expect(choice.summary).toBe(def?.ruleHook.ruleChangeSummary);
      expect(['炮体改造', '弹道附加', '生存', '潮汐']).toContain(choice.category);
    }

    const offered = offerEvents.find(
      (e): e is UpgradeOfferedEvent => e.type === 'upgrade_offered',
    );
    expect(offered).toBeDefined();
    expect(offered?.tide).toBe(1);
    expect(offered?.choices.map((c) => c.id)).toEqual(choiceIds);

    // Zero-intermission config skips pause and enters upgrade immediately on clear tick
    const instantState = createSimState(1002, {
      totalTides: 2,
      turretSpec: { ...DEFAULT_TURRET_SPEC, spreadRad: 0, damage: 40, critChance: 0 },
      tideProvider: makeCustomTideProvider(
        { ...DEFAULT_ASHER_SPEC, maxHp: 30, speed: 90, reward: 10 },
        { count: 1, startDelayTicks: 1, laneX: [TURRET_X], intermissionTicks: 0 },
      ),
    });
    let instantClearEvents: readonly SimEvent[] = [];
    for (let t = 0; t < 200; t += 1) {
      const evs = stepSim(instantState, { aimX: TURRET_X, aimY: 120, holdFire: true });
      if (evs.some((e) => e.type === 'tide_clear')) {
        instantClearEvents = evs;
        break;
      }
    }
    expect(instantState.phase).toBe('upgrade');
    expect(instantClearEvents.some((e) => e.type === 'upgrade_offered')).toBe(true);

    // Invalid or absent selections keep simulation paused without advancing tick
    const pausedTick = state.tick;
    const pausedElapsed = state.elapsedMs;
    const pausedAim = state.turret.aimAngle;
    const invalidIndices: ReadonlyArray<number | null | undefined> = [
      undefined,
      null,
      -1,
      3,
      99,
      1.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
    ];
    for (const badIdx of invalidIndices) {
      const evs = stepSim(state, {
        aimX: 80,
        aimY: 200,
        holdFire: true,
        selectedCardIndex: badIdx,
      });
      expect(evs).toEqual([]);
      expect(state.phase).toBe('upgrade');
      expect(state.tick).toBe(pausedTick);
      expect(state.elapsedMs).toBe(pausedElapsed);
      expect(state.upgradeChoices.length).toBe(3);
    }

    // Seed residual projectiles, heat, overheat, extra lock, and cooldown to verify clean reset on pick
    state.turret.heat = 88;
    state.turret.overheated = true;
    state.turret.overheatExtraLockTicks = 25;
    state.turret.fireCooldown = 0.25;
    state.projectiles.push({
      id: 9999,
      weaponId: state.turret.spec.id,
      x: TURRET_X,
      y: 400,
      prevX: TURRET_X,
      prevY: 410,
      vx: 0,
      vy: -500,
      radius: 5,
      damage: 20,
      baseDamage: 20,
      isCrit: false,
      pierceLeft: 0,
      piercedCount: 0,
      bouncesLeft: 0,
      bouncedCount: 0,
      hitIds: [],
      lifeTicks: 3,
    });

    const chosen = state.upgradeChoices[1]!;
    const pickEvents = stepSim(state, {
      aimX: 80,
      aimY: 200,
      holdFire: true,
      selectedCardIndex: 1,
    });

    expect(state.tick).toBe(pausedTick + 1);
    expect(state.elapsedMs).toBe(Math.round(((pausedTick + 1) * 1000) / 60));
    expect(state.phase).toBe('combat');
    expect(state.tide).toBe(2);
    expect(state.appliedUpgrades).toEqual([chosen.id]);
    expect(state.upgradeChoices).toEqual([]);
    expect(state.projectiles).toEqual([]);
    expect(state.turret.heat).toBe(0);
    expect(state.turret.overheated).toBe(false);
    expect(state.turret.overheatExtraLockTicks).toBe(0);
    expect(state.turret.fireCooldown).toBe(0);
    expect(state.turret.aimAngle).toBe(pausedAim);

    const pickedEvent = pickEvents.find(
      (e): e is UpgradePickedEvent => e.type === 'upgrade_picked',
    );
    expect(pickedEvent).toEqual({
      type: 'upgrade_picked',
      tick: state.tick,
      tide: 1,
      draftKind: 'rule_card',
      cardId: chosen.id,
      cardName: chosen.name,
      choiceIndex: 1,
    });
    expect(pickEvents.some((e) => e.type === 'overheat' && !e.entered)).toBe(true);
    expect(pickEvents.some((e) => e.type === 'tide_start' && e.tide === 2)).toBe(true);
  });

  it('executes ballistics-trifurcate-prism (三棱折裂): 3-beam 12-deg fan, center hit, 52% per-beam damage, pierce -1 min 0', () => {
    const state = createSimState(2001, {
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        spreadRad: 0,
        damage: 24,
        critChance: 0,
        pierce: 0,
      },
      tideProvider: makeCustomTideProvider(
        { ...DEFAULT_ASHER_SPEC, maxHp: 5000, speed: 0 },
        { startDelayTicks: 0, laneX: [TURRET_X] },
      ),
    });

    expect(applyUpgradeCard(state, 'ballistics-trifurcate-prism')).toBe(true);
    expect(applyUpgradeCard(state, 'ballistics-trifurcate-prism')).toBe(false); // maxStacks = 1
    expect(getUpgradeStackCount(state, 'ballistics-trifurcate-prism')).toBe(1);

    const splitEff = getCardEffect('ballistics-trifurcate-prism', 'split_projectile');
    expect(state.turret.spec.projectileCount).toBe(splitEff.countMultiplier);
    expect(state.turret.spec.damage).toBeCloseTo(24 * splitEff.damageMultiplier, 2);
    expect(state.turret.spec.spreadRad).toBeCloseTo((splitEff.spreadAddDeg * Math.PI) / 180 / 2, 4);
    expect(state.turret.spec.pierce).toBe(0);

    // Spawn stationary target dead-center at midfield y = 450
    stepSim(state, { aimX: TURRET_X, aimY: 450, holdFire: false });
    state.ashers[0]!.y = 450;

    // Fire 1 volley -> 3 projectiles fanned left, center, right
    stepSim(state, { aimX: TURRET_X, aimY: 450, holdFire: true });
    expect(state.projectiles.length).toBe(3);
    expect(state.projectiles[0]!.vx).toBeLessThan(-50);
    expect(Math.abs(state.projectiles[1]!.vx)).toBeLessThan(30);
    expect(state.projectiles[2]!.vx).toBeGreaterThan(50);

    const hits: HitEvent[] = [];
    for (let t = 0; t < 40; t += 1) {
      const evs = stepSim(state, { aimX: TURRET_X, aimY: 450, holdFire: false });
      for (const ev of evs) {
        if (ev.type === 'hit') {
          hits.push(ev);
        }
      }
    }
    expect(hits.length).toBe(1);
    expect(hits[0]!.damage).toBeCloseTo(24 * splitEff.damageMultiplier, 2);

    // Verify pierceDelta reduces existing pierce (minimum 0 = 1 target)
    const piercingState = createSimState(2002, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, pierce: 2 },
    });
    expect(applyUpgradeCard(piercingState, 'ballistics-trifurcate-prism')).toBe(true);
    expect(piercingState.turret.spec.pierce).toBe(Math.max(0, 2 + splitEff.pierceDelta));
  });

  it('executes chassis-kill-vent (杀烬急冷): passive cool reduction, kill heat refund + overheat lock cut on kill without duplicate unlocks', () => {
    const ventEff = getCardEffect('chassis-kill-vent', 'kill_heat_vent');
    // 1. Passive cooling rate reduced by passiveCoolMultiplier
    const baseline = createSimState(2101);
    const vented = createSimState(2101);
    expect(applyUpgradeCard(vented, 'chassis-kill-vent')).toBe(true);
    expect(vented.turret.spec.coolRate).toBeCloseTo(
      DEFAULT_TURRET_SPEC.coolRate * ventEff.passiveCoolMultiplier,
      2,
    );
    expect(vented.killHeatRefund).toBe(ventEff.heatRefund);
    expect(vented.cardMods.killOverheatCutSec).toBe(ventEff.overheatLockCutSec);

    baseline.turret.heat = 60;
    vented.turret.heat = 60;
    for (let t = 0; t < 30; t += 1) {
      stepSim(baseline, { aimX: TURRET_X, aimY: 200, holdFire: false });
      stepSim(vented, { aimX: TURRET_X, aimY: 200, holdFire: false });
    }
    const baseCooled = 60 - baseline.turret.heat;
    const ventCooled = 60 - vented.turret.heat;
    expect(ventCooled / baseCooled).toBeCloseTo(ventEff.passiveCoolMultiplier, 2);

    // 2. Kill while overheated vents heatRefund + overheatCoolRate * overheatLockCutSec and unlocks immediately
    const overheatedState = createSimState(2102, {
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        spreadRad: 0,
        damage: 80,
        critChance: 0,
        projectileSpeed: 2400,
        overheatCoolRate: 40,
        overheatUnlockRatio: 0.25,
        maxHeat: 100,
      },
      tideProvider: makeCustomTideProvider(
        { ...DEFAULT_ASHER_SPEC, maxHp: 40, speed: 0 },
        { count: 2, startDelayTicks: 0, spawnIntervalTicks: 1, laneX: [TURRET_X] },
      ),
    });
    expect(applyUpgradeCard(overheatedState, 'chassis-kill-vent')).toBe(true);

    stepSim(overheatedState, { aimX: TURRET_X, aimY: 100, holdFire: false });
    stepSim(overheatedState, { aimX: TURRET_X, aimY: 100, holdFire: false });
    overheatedState.ashers[0]!.y = 500;
    overheatedState.ashers[1]!.x = 105; // keeps tide active
    overheatedState.ashers[1]!.y = 500;

    // Fire 1 shot toward asher[0], then set overheated at heat just below unlock + total kill vent
    stepSim(overheatedState, { aimX: TURRET_X, aimY: 100, holdFire: true });
    overheatedState.turret.heat = 25 + ventEff.heatRefund + 40 * ventEff.overheatLockCutSec - 2;
    overheatedState.turret.overheated = true;

    let sawKill = false;
    let unlockCount = 0;
    for (let t = 0; t < 20; t += 1) {
      const evs = stepSim(overheatedState, { aimX: TURRET_X, aimY: 100, holdFire: true });
      if (evs.some((e) => e.type === 'kill')) {
        sawKill = true;
      }
      unlockCount += evs.filter(
        (e): e is OverheatEvent => e.type === 'overheat' && !e.entered,
      ).length;
      if (unlockCount > 0) {
        break;
      }
    }
    expect(sawKill).toBe(true);
    expect(unlockCount).toBe(1);
    expect(overheatedState.turret.overheated).toBe(false);
    expect(overheatedState.turret.heat).toBeLessThanOrEqual(25);

    // 3. Same-tick double kill while overheated emits overheat(entered: false) only ONCE
    //    (Kill #1 unlocks via overheatLockCutSec without double-deducting heatRefund; Kill #2 after unlock vents heatRefund)
    const doubleKillState = createSimState(2103, {
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        spreadRad: 0,
        damage: 80,
        critChance: 0,
        pierce: 1,
        projectileSpeed: 6000,
        overheatCoolRate: 40,
        overheatUnlockRatio: 0.25,
        maxHeat: 100,
      },
      tideProvider: makeCustomTideProvider(
        { ...DEFAULT_ASHER_SPEC, maxHp: 40, speed: 0, radius: 16 },
        { count: 3, startDelayTicks: 0, spawnIntervalTicks: 1, laneX: [TURRET_X] },
      ),
    });
    expect(applyUpgradeCard(doubleKillState, 'chassis-kill-vent')).toBe(true);

    stepSim(doubleKillState, { aimX: TURRET_X, aimY: 100, holdFire: false });
    stepSim(doubleKillState, { aimX: TURRET_X, aimY: 100, holdFire: false });
    stepSim(doubleKillState, { aimX: TURRET_X, aimY: 100, holdFire: false });
    doubleKillState.ashers[0]!.y = 430;
    doubleKillState.ashers[1]!.y = 470;
    doubleKillState.ashers[2]!.x = 105;
    doubleKillState.ashers[2]!.y = 470;

    stepSim(doubleKillState, { aimX: TURRET_X, aimY: 100, holdFire: true });
    doubleKillState.turret.heat = 25 + 40 * ventEff.overheatLockCutSec;
    doubleKillState.turret.overheated = true;

    let doubleUnlockEvents = 0;
    let doubleKills = 0;
    for (let t = 0; t < 15; t += 1) {
      const evs = stepSim(doubleKillState, { aimX: TURRET_X, aimY: 100, holdFire: false });
      doubleKills += evs.filter((e) => e.type === 'kill').length;
      doubleUnlockEvents += evs.filter(
        (e) => e.type === 'overheat' && !e.entered,
      ).length;
    }
    expect(doubleKills).toBe(2);
    expect(doubleUnlockEvents).toBe(1);
    expect(doubleKillState.turret.overheated).toBe(false);
    expect(doubleKillState.turret.heat).toBeLessThanOrEqual(25 - ventEff.heatRefund);

    // 4. Synergy with chassis-overheat-blast: kill shaves cutTicks off overheatExtraLockTicks (without double-deducting heatRefund)
    const comboState = createSimState(2104, {
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        spreadRad: 0,
        damage: 80,
        critChance: 0,
        projectileSpeed: 6000,
        overheatCoolRate: 40,
      },
      tideProvider: makeCustomTideProvider(
        { ...DEFAULT_ASHER_SPEC, maxHp: 40, speed: 0 },
        { count: 2, startDelayTicks: 0, spawnIntervalTicks: 1, laneX: [TURRET_X] },
      ),
    });
    expect(applyUpgradeCard(comboState, 'chassis-kill-vent')).toBe(true);
    expect(applyUpgradeCard(comboState, 'chassis-overheat-blast')).toBe(true);

    stepSim(comboState, { aimX: TURRET_X, aimY: 100, holdFire: false });
    stepSim(comboState, { aimX: TURRET_X, aimY: 100, holdFire: false });
    comboState.ashers[0]!.y = 500;
    comboState.ashers[1]!.x = 105;
    comboState.ashers[1]!.y = 500;

    const initialExtraLockTicks = 50;
    stepSim(comboState, { aimX: TURRET_X, aimY: 100, holdFire: true });
    comboState.turret.heat = 100;
    comboState.turret.overheated = true;
    comboState.turret.overheatExtraLockTicks = initialExtraLockTicks;

    for (let t = 0; t < 10; t += 1) {
      const evs = stepSim(comboState, { aimX: TURRET_X, aimY: 100, holdFire: false });
      if (evs.some((e) => e.type === 'kill')) {
        break;
      }
    }
    const cutTicks = Math.round(ventEff.overheatLockCutSec * TICK_RATE);
    expect(comboState.turret.overheatExtraLockTicks).toBeLessThanOrEqual(
      initialExtraLockTicks - cutTicks,
    );
    expect(comboState.turret.heat).toBe(100);
  });

  it('executes survival-redline-adrenaline (濒死狂振): boosts fire rate & heat per shot at low HP and cuts tide repair', () => {
    const redlineEff = getCardEffect('survival-redline-adrenaline', 'missing_hp_overdrive');
    const fullHpState = createSimState(2201, {
      maxHp: 100,
      turretSpec: { ...DEFAULT_TURRET_SPEC, maxHeat: 1000, spreadRad: 0, critChance: 0 },
      tideProvider: makeCustomTideProvider(
        { ...DEFAULT_ASHER_SPEC, maxHp: 99999, speed: 0 },
        { startDelayTicks: 0, laneX: [105] },
      ),
    });
    const halfHpState = createSimState(2201, {
      maxHp: 100,
      turretSpec: { ...DEFAULT_TURRET_SPEC, maxHeat: 1000, spreadRad: 0, critChance: 0 },
      tideProvider: makeCustomTideProvider(
        { ...DEFAULT_ASHER_SPEC, maxHp: 99999, speed: 0 },
        { startDelayTicks: 0, laneX: [105] },
      ),
    });
    expect(applyUpgradeCard(fullHpState, 'survival-redline-adrenaline')).toBe(true);
    expect(applyUpgradeCard(halfHpState, 'survival-redline-adrenaline')).toBe(true);
    halfHpState.hp = 50; // 50% missing -> 5 × 10%

    // Single first shot heat check (Net-Heat model: shot heat minus 1 tick of continuous passive cooling)
    const oneTickCool = DEFAULT_TURRET_SPEC.coolRate * (1 / TICK_RATE);
    stepSim(fullHpState, { aimX: TURRET_X, aimY: 120, holdFire: true });
    stepSim(halfHpState, { aimX: TURRET_X, aimY: 120, holdFire: true });
    expect(fullHpState.turret.heat).toBeCloseTo(DEFAULT_TURRET_SPEC.heatPerShot - oneTickCool, 4);
    expect(halfHpState.turret.heat).toBeCloseTo(
      DEFAULT_TURRET_SPEC.heatPerShot * (1 + 5 * redlineEff.heatPerShotPer10PctMissing) -
        oneTickCool,
      4,
    );

    // Run 60 more ticks of continuous fire -> half HP fires ~1.85x as many shots (7.5 -> ~13.9/s)
    for (let t = 0; t < 60; t += 1) {
      stepSim(fullHpState, { aimX: TURRET_X, aimY: 120, holdFire: true });
      stepSim(halfHpState, { aimX: TURRET_X, aimY: 120, holdFire: true });
    }
    expect(halfHpState.turret.shotsFired).toBeGreaterThanOrEqual(fullHpState.turret.shotsFired + 5);

    // Tide clear repair: baseline heals DEFAULT_TIDE_CLEAR_REPAIR, redline scales by tideRepairMultiplier
    const repairProvider = makeCustomTideProvider(
      { ...DEFAULT_ASHER_SPEC, maxHp: 25, speed: 90, reward: 10 },
      { count: 1, startDelayTicks: 1, laneX: [TURRET_X], intermissionTicks: 0 },
    );
    const normalRepairState = createSimState(2202, {
      totalTides: 2,
      maxHp: 100,
      turretSpec: { ...DEFAULT_TURRET_SPEC, spreadRad: 0, damage: 40, critChance: 0 },
      tideProvider: repairProvider,
    });
    const redlineRepairState = createSimState(2202, {
      totalTides: 2,
      maxHp: 100,
      turretSpec: { ...DEFAULT_TURRET_SPEC, spreadRad: 0, damage: 40, critChance: 0 },
      tideProvider: repairProvider,
    });
    expect(applyUpgradeCard(redlineRepairState, 'survival-redline-adrenaline')).toBe(true);
    normalRepairState.hp = 50;
    redlineRepairState.hp = 50;

    advanceUntilPhase(normalRepairState, 'upgrade', 200);
    advanceUntilPhase(redlineRepairState, 'upgrade', 200);
    expect(normalRepairState.hp).toBe(50 + DEFAULT_TIDE_CLEAR_REPAIR);
    expect(redlineRepairState.hp).toBe(
      50 + Math.round(DEFAULT_TIDE_CLEAR_REPAIR * redlineEff.tideRepairMultiplier),
    );

    // Final tide clear (victory) does NOT trigger clear repair
    stepSim(redlineRepairState, { aimX: TURRET_X, aimY: 120, selectedCardIndex: 0 });
    expect(redlineRepairState.tide).toBe(2);
    redlineRepairState.hp = 40;
    advanceUntilPhase(redlineRepairState, 'victory', 400);
    expect(redlineRepairState.phase).toBe('victory');
    expect(redlineRepairState.hp).toBe(40);
  });

  it('executes chassis-overheat-blast (熔芯泄爆): blasts near-wall ashers with armor shred, knockback, optional heat tax, overheat_blast event, and extended lock', () => {
    const blastEff = getCardEffect('chassis-overheat-blast', 'overheat_blast');
    const expectedWorldRadius = blastEff.radius * ROAD_TO_WORLD_SCALE;
    const expectedWorldKnockback = blastEff.knockback * ROAD_TO_WORLD_SCALE;
    const expectedExtraLockTicks = Math.round(blastEff.extraLockSec * TICK_RATE);

    const state = createSimState(2301, {
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        spreadRad: 0,
        damage: 1,
        critChance: 0,
        heatPerShot: 50,
        maxHeat: 100,
        overheatCoolRate: 46,
        fireRate: 20,
      },
      tideProvider: (tide) => ({
        tide,
        name: `泄爆测试第 ${tide} 潮`,
        isBossTide: false,
        intermissionTicks: 60,
        groups: [
          {
            // Near armored tank that survives blast -> verifies armor shred + knockback
            spec: {
              ...ARMORED_ASHER_SPEC,
              id: 'near_armored',
              maxHp: 500,
              maxShield: 0,
              armor: 100,
              speed: 0,
              radius: 20,
            },
            count: 1,
            spawnIntervalTicks: 1,
            startDelayTicks: 0,
            laneX: [105],
          },
          {
            // Near squishy crawler -> killed by blast
            spec: {
              ...DEFAULT_ASHER_SPEC,
              id: 'near_fragile',
              maxHp: 100,
              armor: 0,
              speed: 0,
              radius: 17,
              reward: 15,
            },
            count: 1,
            spawnIntervalTicks: 1,
            startDelayTicks: 0,
            laneX: [435],
          },
          {
            // Far crawler outside blast radius -> untouched
            spec: {
              ...DEFAULT_ASHER_SPEC,
              id: 'far_safe',
              maxHp: 100,
              armor: 0,
              speed: 0,
              radius: 17,
            },
            count: 1,
            spawnIntervalTicks: 1,
            startDelayTicks: 0,
            laneX: [435],
          },
        ],
      }),
    });
    expect(applyUpgradeCard(state, 'chassis-overheat-blast')).toBe(true);
    expect(state.turret.spec.heatPerShot).toBeCloseTo(
      50 * (blastEff.heatPerShotMultiplier ?? 1),
      4,
    );

    // Spawn all 3 ashers without firing, then place them accurately
    stepSim(state, { aimX: TURRET_X, aimY: 120, holdFire: false });
    expect(state.ashers.length).toBe(3);
    const nearArmored = state.ashers.find((a) => a.kind === 'near_armored')!;
    const nearFragile = state.ashers.find((a) => a.kind === 'near_fragile')!;
    const farSafe = state.ashers.find((a) => a.kind === 'far_safe')!;

    nearArmored.y = 700; // distance 120 <= worldRadius + 20
    nearFragile.y = 750; // distance 70 <= worldRadius + 17
    farSafe.y = 300; // distance 520 > worldRadius + 17

    // Fire 2 shots aiming up center lane (misses side lanes 105 & 435) to hit overheat on shot 2
    let blastEvent: OverheatBlastEvent | undefined;
    let overheatEvents: readonly SimEvent[] = [];
    for (let t = 0; t < 20; t += 1) {
      const evs = stepSim(state, { aimX: TURRET_X, aimY: 120, holdFire: true });
      const found = evs.find(
        (e): e is OverheatBlastEvent => e.type === 'overheat_blast',
      );
      if (found) {
        blastEvent = found;
        overheatEvents = evs;
        break;
      }
    }

    expect(blastEvent).toBeDefined();
    expect(blastEvent).toEqual({
      type: 'overheat_blast',
      tick: state.tick,
      x: TURRET_X,
      y: DEFENSE_LINE_Y,
      radius: expectedWorldRadius,
      hitCount: 2,
    });
    expect(overheatEvents.some((e) => e.type === 'overheat' && e.entered)).toBe(true);

    // Fragile near-wall asher killed and removed
    expect(state.ashers.some((a) => a.kind === 'near_fragile')).toBe(false);
    expect(state.kills).toBe(1);
    expect(state.scrap).toBe(15);

    // Far asher completely untouched
    expect(farSafe.hp).toBe(100);
    expect(farSafe.y).toBe(300);

    // Armored near-wall asher took armor-shredded damage AND knockback
    const effectiveArmor = 100 * (1 - blastEff.armorShred);
    const expectedArmoredDamage =
      blastEff.damage * (ARMOR_MITIGATION_SCALE / (ARMOR_MITIGATION_SCALE + effectiveArmor));
    const unshreddedDamage =
      blastEff.damage * (ARMOR_MITIGATION_SCALE / (ARMOR_MITIGATION_SCALE + 100));
    expect(expectedArmoredDamage).toBeGreaterThan(unshreddedDamage * 1.5);
    expect(nearArmored.hp).toBeCloseTo(500 - expectedArmoredDamage, 3);
    expect(nearArmored.y).toBeCloseTo(700 - expectedWorldKnockback, 3);

    // Extra lock holds heat pinned at 100 for expectedExtraLockTicks without cooling, then starts cooling next tick
    expect(state.turret.overheatExtraLockTicks).toBe(expectedExtraLockTicks);
    for (let t = 0; t < expectedExtraLockTicks; t += 1) {
      stepSim(state, { aimX: TURRET_X, aimY: 120, holdFire: true });
      expect(state.turret.overheated).toBe(true);
      expect(state.turret.heat).toBe(100);
    }
    expect(state.turret.overheatExtraLockTicks).toBe(0);

    stepSim(state, { aimX: TURRET_X, aimY: 120, holdFire: true });
    expect(state.turret.heat).toBeLessThan(100);
  });

  it('executes ballistics-ricochet-edge (路障跳弹): scales direct & bounced damage cleanly and consumes when isolated', () => {
    const ricoEff = getCardEffect('ballistics-ricochet-edge', 'ricochet_on_hit');
    const state = createSimState(2401, {
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        spreadRad: 0,
        damage: 25,
        critChance: 0,
        pierce: 0,
        projectileSpeed: 960,
      },
      tideProvider: makeCustomTideProvider(
        { ...DEFAULT_ASHER_SPEC, maxHp: 200, armor: 0, speed: 0, radius: 17 },
        { count: 2, startDelayTicks: 0, spawnIntervalTicks: 1, laneX: [TURRET_X, HIGHWAY_LANES[3]!] },
      ),
    });
    expect(applyUpgradeCard(state, 'ballistics-ricochet-edge')).toBe(true);

    // Spawn 2 ashers within ricochet searchRadius * 1.15 (68 * 1.15 = 78.2px -> 66px lateral spacing)
    stepSim(state, { aimX: TURRET_X, aimY: 120, holdFire: false });
    stepSim(state, { aimX: TURRET_X, aimY: 120, holdFire: false });
    expect(state.ashers.length).toBe(2);
    const primary = state.ashers[0]!;
    const neighbor = state.ashers[1]!;
    primary.x = HIGHWAY_LANES[2]!;
    primary.y = 460;
    neighbor.x = HIGHWAY_LANES[2]! + 64;
    neighbor.y = 450;

    // Fire 1 shot straight at primary
    const hits: HitEvent[] = [];
    let sawBouncedProjectile = false;
    for (let t = 0; t < 50; t += 1) {
      const evs = stepSim(state, {
        aimX: primary.x,
        aimY: primary.y,
        holdFire: t === 0,
      });
      if (state.projectiles.some((p) => p.bouncedCount === 1 && p.bouncesLeft === 0)) {
        sawBouncedProjectile = true;
      }
      for (const ev of evs) {
        if (ev.type === 'hit') {
          hits.push(ev);
        }
      }
    }

    expect(sawBouncedProjectile).toBe(true);
    expect(hits.length).toBe(2);
    expect(hits[0]!.targetId).toBe(primary.id);
    expect(hits[0]!.damage).toBeCloseTo(25 * ricoEff.directDamageMultiplier, 3);
    expect(hits[1]!.targetId).toBe(neighbor.id);
    expect(hits[1]!.damage).toBeCloseTo(25 * ricoEff.bouncedDamageMultiplier, 3);
    expect(primary.hp).toBeCloseTo(200 - 25 * ricoEff.directDamageMultiplier, 3);
    expect(neighbor.hp).toBeCloseTo(200 - 25 * ricoEff.bouncedDamageMultiplier, 3);

    // Isolated target (neighbor far outside search radius): projectile consumed after direct hit
    const isolatedState = createSimState(2402, {
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        spreadRad: 0,
        damage: 25,
        critChance: 0,
        pierce: 0,
        projectileSpeed: 960,
      },
      tideProvider: makeCustomTideProvider(
        { ...DEFAULT_ASHER_SPEC, maxHp: 200, armor: 0, speed: 0, radius: 17 },
        { count: 2, startDelayTicks: 0, spawnIntervalTicks: 1, laneX: [HIGHWAY_LANES[0]!, HIGHWAY_LANES[4]!] },
      ),
    });
    expect(applyUpgradeCard(isolatedState, 'ballistics-ricochet-edge')).toBe(true);

    stepSim(isolatedState, { aimX: HIGHWAY_LANES[0]!, aimY: 460, holdFire: false });
    stepSim(isolatedState, { aimX: HIGHWAY_LANES[0]!, aimY: 460, holdFire: false });
    isolatedState.ashers[0]!.y = 460;
    isolatedState.ashers[1]!.y = 460; // 330 px away

    const isolatedHits: HitEvent[] = [];
    for (let t = 0; t < 50; t += 1) {
      const evs = stepSim(isolatedState, {
        aimX: isolatedState.ashers[0]!.x,
        aimY: isolatedState.ashers[0]!.y,
        holdFire: t === 0,
      });
      for (const ev of evs) {
        if (ev.type === 'hit') {
          isolatedHits.push(ev);
        }
      }
    }
    expect(isolatedHits.length).toBe(1);
    expect(isolatedHits[0]!.damage).toBeCloseTo(25 * ricoEff.directDamageMultiplier, 3);
    expect(isolatedState.ashers[1]!.hp).toBe(200);
    expect(isolatedState.projectiles.length).toBe(0);
  });

  it('executes tide-blood-surge (催潮赌注): accelerates spawns, speeds ashers, amplifies breach, grants clean-clear overdrive & 4 draft choices, and revokes on breach', () => {
    const wagerEff = getCardEffect('tide-blood-surge', 'tide_rush_wager');
    // 1. Spawn compression, enemy speed, and clean clear -> 4 choices + overdrive
    const wagerProvider = (tide: number): TideConfig => ({
      tide,
      name: `赌注测试第 ${tide} 潮`,
      isBossTide: false,
      intermissionTicks: 0,
      groups: [
        {
          spec: {
            ...DEFAULT_ASHER_SPEC,
            maxHp: tide === 2 ? 400 : 25,
            armor: tide === 2 ? 50 : 0,
            speed: 100,
            contactDamage: 20,
          },
          count: tide === 2 ? 2 : 1,
          startDelayTicks: 112,
          spawnIntervalTicks: 112,
          laneX: [TURRET_X],
        },
      ],
    });

    const state = createSimState(2501, {
      totalTides: 4,
      maxHp: 100,
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        spreadRad: 0,
        damage: 40,
        critChance: 0,
        projectileSpeed: 2400,
      },
      tideProvider: wagerProvider,
    });
    expect(applyUpgradeCard(state, 'tide-blood-surge')).toBe(true);

    // Clear Tide 1 cleanly -> triggers clean-clear reward immediately (intermissionTicks = 0)
    advanceUntilPhase(state, 'upgrade', 400);
    expect(state.phase).toBe('upgrade');
    expect(state.tide).toBe(1);
    expect(state.cardMods.activeTideArmorShredBonus).toBeCloseTo(
      wagerEff.cleanClearNextTideArmorShredBonus,
      4,
    );
    expect(state.cardMods.activeTideDamageBonus).toBeCloseTo(
      wagerEff.cleanClearNextTideDamageBonus,
      4,
    );
    expect(state.cardMods.pendingDraftChoicesCount).toBe(
      3 + wagerEff.cleanClearExtraDraftChoices,
    );
    expect(state.upgradeChoices.length).toBe(3 + wagerEff.cleanClearExtraDraftChoices);

    // Pick a non-damage-altering card (chassis-kill-vent, survival-redline-adrenaline, chassis-overheat-blast, or survival-recoil-bulwark)
    const neutralIdx = state.upgradeChoices.findIndex(
      (c) =>
        c.id === 'chassis-kill-vent' ||
        c.id === 'survival-redline-adrenaline' ||
        c.id === 'chassis-overheat-blast' ||
        c.id === 'survival-recoil-bulwark',
    );
    expect(neutralIdx).toBeGreaterThanOrEqual(0);
    stepSim(state, {
      aimX: TURRET_X,
      aimY: 120,
      selectedCardIndex: neutralIdx,
    });
    expect(state.phase).toBe('combat');
    expect(state.tide).toBe(2);

    // Verify spawn schedule compression on Tide 2
    expect(state.tideState.pendingSpawns.map((p) => p.spawnAtTick)).toEqual([
      Math.round(112 / wagerEff.spawnRateMultiplier),
      Math.round(224 / wagerEff.spawnRateMultiplier),
    ]);

    // Advance until first Tide 2 asher spawns without firing -> verify enemySpeedMultiplier
    for (let t = 0; t < 120 && state.ashers.length === 0; t += 1) {
      stepSim(state, { aimX: TURRET_X, aimY: 120, holdFire: false });
    }
    expect(state.ashers.length).toBe(1);
    const tide2Asher = state.ashers[0]!;
    expect(tide2Asher.speed).toBeCloseTo(100 * wagerEff.enemySpeedMultiplier, 3);
    expect(tide2Asher.vy).toBeCloseTo(100 * wagerEff.enemySpeedMultiplier, 3);

    // Hit the armored Tide 2 asher once -> verify damage & armor shred overdrive!
    tide2Asher.y = 450;
    let tide2Hit: HitEvent | undefined;
    for (let t = 0; t < 20 && tide2Hit === undefined; t += 1) {
      const evs = stepSim(state, { aimX: TURRET_X, aimY: 450, holdFire: t === 0 });
      tide2Hit = evs.find((e): e is HitEvent => e.type === 'hit');
    }
    expect(tide2Hit).toBeDefined();
    const expectedRaw = 40 * (1 + wagerEff.cleanClearNextTideDamageBonus);
    const expectedEffectiveArmor = 50 * (1 - wagerEff.cleanClearNextTideArmorShredBonus);
    const expectedMitigated =
      expectedRaw * (ARMOR_MITIGATION_SCALE / (ARMOR_MITIGATION_SCALE + expectedEffectiveArmor));
    expect(tide2Hit!.damage).toBeCloseTo(expectedMitigated, 3);

    // 2. Let first Tide 2 asher breach -> verify breachDamageTakenMultiplier, then kill second -> overdrive revoked & 3 choices!
    const hpBeforeBreach = state.hp;
    let breachEvent: TurretHitEvent | undefined;
    for (let t = 0; t < 350 && breachEvent === undefined; t += 1) {
      const evs = stepSim(state, { aimX: TURRET_X, aimY: 120, holdFire: false });
      breachEvent = evs.find((e): e is TurretHitEvent => e.type === 'turret_hit');
    }
    expect(breachEvent).toBeDefined();
    const expectedBreachDamage = Number((20 * wagerEff.breachDamageTakenMultiplier).toFixed(2));
    expect(breachEvent!.damage).toBe(expectedBreachDamage);
    expect(state.hp).toBe(Number((hpBeforeBreach - expectedBreachDamage).toFixed(2)));

    // Finish remaining Tide 2 asher cleanly by shooting it down -> Tide 2 clear enters field_tuning draft with 3 choices
    advanceUntilPhase(state, 'upgrade', 600, { aimX: TURRET_X, aimY: 120, holdFire: true });
    expect(state.phase).toBe('upgrade');
    expect(state.activeDraftKind).toBe('field_tuning');
    expect(state.cardMods.activeTideArmorShredBonus).toBe(0);
    expect(state.cardMods.activeTideDamageBonus).toBe(0);
    expect(state.cardMods.pendingDraftChoicesCount).toBe(3);
    expect(state.upgradeChoices.length).toBe(3);
  });

  it('transitions smoothly through intermission after all 20 cards are exhausted (with empty fieldTunings) and enforces custom upgradeCards draftPolicy', () => {
    const fastProvider = makeCustomTideProvider(
      { ...DEFAULT_ASHER_SPEC, maxHp: 20, speed: 120, reward: 10 },
      { count: 1, startDelayTicks: 0, laneX: [TURRET_X], intermissionTicks: 12 },
    );

    // Compute exact maximum mutually-compatible picks from IMPLEMENTED_UPGRADE_CARDS (honoring excludedTurrets & exclusiveGroup)
    const seenGroups = new Set<string>();
    let expectedMaxDrafts = 0;
    for (const card of IMPLEMENTED_UPGRADE_CARDS) {
      if (card.draftPolicy.excludedTurrets?.some((tid) => tid === DEFAULT_TURRET_SPEC.id)) {
        continue;
      }
      const group = card.draftPolicy.exclusiveGroup;
      if (group !== undefined) {
        if (!seenGroups.has(group)) {
          seenGroups.add(group);
          expectedMaxDrafts += 1;
        }
      } else {
        expectedMaxDrafts += card.draftPolicy.maxStacks;
      }
    }
    const totalTides = expectedMaxDrafts + 2;

    const state = createSimState(2601, {
      totalTides,
      maxHp: 600,
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        spreadRad: 0,
        damage: 240,
        pierce: 3,
        heatPerShot: 1,
        critChance: 0,
      },
      tideProvider: fastProvider,
      fieldTunings: [],
    });

    const stepAiming = (): readonly SimEvent[] => {
      const engageable = state.ashers
        .filter((a) => a.hp > 0 && a.y + a.radius > TOP_ENGAGE_Y)
        .sort((a, b) => b.y - a.y || a.id - b.id);
      const target = engageable[0];
      return stepSim(state, {
        aimX: target ? target.x : TURRET_X,
        aimY: target ? target.y : 120,
        holdFire: target !== undefined && state.turret.heat < 80,
      });
    };

    // Clear Tides 1..expectedMaxDrafts and pick all mutually-compatible implemented rule cards (with empty fieldTunings, every tide falls back to rule_card)
    for (let expectedTide = 1; expectedTide <= expectedMaxDrafts; expectedTide += 1) {
      for (let t = 0; t < 2400 && state.phase !== 'upgrade'; t += 1) {
        stepAiming();
      }
      expect(state.phase).toBe('upgrade');
      expect(state.tide).toBe(expectedTide);
      expect(state.upgradeChoices.length).toBeGreaterThanOrEqual(1);
      stepSim(state, { aimX: TURRET_X, aimY: 120, selectedCardIndex: 0 });
      expect(state.phase).toBe('combat');
      expect(state.tide).toBe(expectedTide + 1);
    }

    expect(state.appliedUpgrades.length).toBe(expectedMaxDrafts);
    expect(countEligibleUpgrades(state)).toBe(0);
    expect(rollUpgradeChoices(state, 3)).toEqual([]);

    // Clear next tide with 0 cards left -> must NOT enter upgrade, must pass through normal intermission into final tide -> victory
    let sawNormalIntermission = false;
    let sawExtraUpgrade = false;
    for (let t = 0; t < 4000 && state.phase !== 'victory'; t += 1) {
      const evs = stepAiming();
      if (state.phase === 'intermission' && !state.tideState.pendingUpgradeAfterClear) {
        sawNormalIntermission = true;
      }
      if (state.phase === 'upgrade' || evs.some((e) => e.type === 'upgrade_offered')) {
        sawExtraUpgrade = true;
      }
    }
    expect(sawNormalIntermission).toBe(true);
    expect(sawExtraUpgrade).toBe(false);
    expect(state.phase).toBe('victory');
    expect(state.tide).toBe(totalTides);

    // Custom upgradeCards pool: respects minTide (aligned to upcomingTide = state.tide + 1), excludedTurrets, and exclusiveGroup
    const customCards: readonly UpgradeCardDef[] = [
      {
        ...UPGRADE_CARDS[0]!,
        id: 'custom-excluded',
        draftPolicy: { minTide: 1, maxStacks: 1, powerBudget: 5, excludedTurrets: ['ridgebreaker'] },
      },
      {
        ...UPGRADE_CARDS[1]!,
        id: 'custom-late-tide',
        draftPolicy: { minTide: 3, maxStacks: 1, powerBudget: 5 },
      },
      {
        ...UPGRADE_CARDS[2]!,
        id: 'custom-group-a',
        draftPolicy: { minTide: 1, maxStacks: 1, powerBudget: 5, exclusiveGroup: 'grp1' },
      },
      {
        ...UPGRADE_CARDS[3]!,
        id: 'custom-group-b',
        draftPolicy: { minTide: 1, maxStacks: 1, powerBudget: 5, exclusiveGroup: 'grp1' },
      },
    ];

    const customState = createSimState(2602, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, id: 'ridgebreaker' },
      upgradeCards: customCards,
    });
    expect(countEligibleUpgrades(customState)).toBe(2); // only group-a & group-b at tide 1 (upcomingTide = 2 < 3)
    expect(applyUpgradeCard(customState, 'custom-excluded')).toBe(false);
    expect(applyUpgradeCard(customState, 'custom-late-tide')).toBe(false);
    expect(applyUpgradeCard(customState, 'custom-group-a')).toBe(true);
    expect(applyUpgradeCard(customState, 'custom-group-b')).toBe(false); // excluded by exclusiveGroup

    // Clearing Tide 2 -> upcomingTide = 3 === minTide -> unlocks custom-late-tide!
    customState.tide = 2;
    expect(countEligibleUpgrades(customState)).toBe(1);
    expect(applyUpgradeCard(customState, 'custom-late-tide')).toBe(true);
    expect(applyUpgradeCard(customState, 'unknown_card')).toBe(false);
  });

  it('maintains 100% deterministic tick-by-tick hashes across multi-tide pause/pick/ricochet/blast runs, structuredClone, and all CardModifiers fields', () => {
    const provider = makeCustomTideProvider(
      { ...DEFAULT_ASHER_SPEC, maxHp: 72, speed: 85, reward: 10 },
      {
        count: 3,
        startDelayTicks: 1,
        spawnIntervalTicks: 2,
        laneX: [HIGHWAY_LANES[2]!, HIGHWAY_LANES[2]! + 58, HIGHWAY_LANES[2]! - 58],
        intermissionTicks: 60,
      },
    );

    function runMultiTideScenario(seed: number): {
      readonly state: SimState;
      readonly hashes: string[];
      readonly offeredCount: number;
      readonly pickedCount: number;
      readonly sawPause: boolean;
      readonly sawBlast: boolean;
      readonly sawBounce: boolean;
    } {
      const state = createSimState(seed, {
        totalTides: 4,
        turretSpec: {
          ...DEFAULT_TURRET_SPEC,
          spreadRad: 0.02,
          damage: 30,
          heatPerShot: 14,
          maxHeat: 100,
        },
        tideProvider: provider,
      });
      // Pre-equip ricochet & overheat blast so both mechanics fire during the deterministic run
      expect(applyUpgradeCard(state, 'ballistics-ricochet-edge')).toBe(true);
      expect(applyUpgradeCard(state, 'chassis-overheat-blast')).toBe(true);

      const hashes: string[] = [hashSimState(state)];
      let offeredCount = 0;
      let pickedCount = 0;
      let sawPause = false;
      let sawBlast = false;
      let sawBounce = false;

      for (let t = 0; t < 4000 && state.phase !== 'victory' && state.phase !== 'defeat'; t += 1) {
        let input: SimInput;
        if (state.phase === 'upgrade') {
          input = {
            aimX: TURRET_X,
            aimY: 120,
            holdFire: true,
            selectedCardIndex: (t + state.tide) % state.upgradeChoices.length,
          };
        } else {
          const engageable = state.ashers
            .filter((a) => a.y + a.radius > TOP_ENGAGE_Y)
            .sort((a, b) => b.y - a.y);
          input =
            engageable.length > 0
              ? { aimX: engageable[0]!.x, aimY: engageable[0]!.y, holdFire: true }
              : { aimX: TURRET_X, aimY: 120, holdFire: true };
        }
        const evs = stepSim(state, input);
        hashes.push(hashSimState(state));
        if (state.phase === 'intermission' && state.tideState.pendingUpgradeAfterClear) {
          sawPause = true;
        }
        if (state.projectiles.some((p) => p.bouncedCount > 0)) {
          sawBounce = true;
        }
        for (const ev of evs) {
          if (ev.type === 'upgrade_offered') {
            offeredCount += 1;
          } else if (ev.type === 'upgrade_picked') {
            pickedCount += 1;
          } else if (ev.type === 'overheat_blast') {
            sawBlast = true;
          }
        }
      }
      return { state, hashes, offeredCount, pickedCount, sawPause, sawBlast, sawBounce };
    }

    const runA = runMultiTideScenario(4040);
    const runB = runMultiTideScenario(4040);

    expect(runA.state.phase).toBe('victory');
    expect(runA.offeredCount).toBe(3);
    expect(runA.pickedCount).toBe(3);
    expect(runA.sawPause).toBe(true);
    expect(runA.sawBlast).toBe(true);
    expect(runA.sawBounce).toBe(true);
    expect(runA.hashes).toEqual(runB.hashes);

    // structuredClone right inside post-clear pause -> through upgrade -> victory identically
    const orig = createSimState(5050, {
      totalTides: 3,
      turretSpec: { ...DEFAULT_TURRET_SPEC, spreadRad: 0.02, damage: 35 },
      tideProvider: provider,
    });
    advanceUntilPhase(orig, 'intermission', 600);
    expect(orig.phase).toBe('intermission');
    expect(orig.tideState.pendingUpgradeAfterClear).toBe(true);

    const cloned = structuredClone(orig);
    expect(hashSimState(cloned)).toBe(hashSimState(orig));

    for (let t = 0; t < 3000 && orig.phase !== 'victory'; t += 1) {
      let input: SimInput;
      if (orig.phase === 'upgrade') {
        input = {
          aimX: TURRET_X,
          aimY: 120,
          holdFire: true,
          selectedCardIndex: t % orig.upgradeChoices.length,
        };
      } else {
        const engageable = orig.ashers
          .filter((a) => a.y + a.radius > TOP_ENGAGE_Y)
          .sort((a, b) => b.y - a.y);
        input =
          engageable.length > 0
            ? { aimX: engageable[0]!.x, aimY: engageable[0]!.y, holdFire: true }
            : { aimX: TURRET_X, aimY: 120, holdFire: false };
      }
      stepSim(orig, input);
      stepSim(cloned, input, provider);
      expect(hashSimState(cloned)).toBe(hashSimState(orig));
    }
    expect(orig.phase).toBe('victory');
    expect(cloned.phase).toBe('victory');
    expect(cloned.appliedUpgrades).toEqual(orig.appliedUpgrades);

    // Exhaustive hash sensitivity check for every new field & every CardModifiers field
    const base = createSimState(6060);
    base.upgradeChoices = [
      { id: UPGRADE_CARDS[0]!.id, name: UPGRADE_CARDS[0]!.name, category: '弹道附加', summary: '原始描述' },
    ];
    base.projectiles.push({
      id: 777,
      weaponId: base.turret.spec.id,
      x: 270,
      y: 500,
      prevX: 270,
      prevY: 510,
      vx: 0,
      vy: -900,
      radius: 5,
      damage: 24,
      baseDamage: 24,
      isCrit: false,
      pierceLeft: 0,
      piercedCount: 0,
      bouncesLeft: 1,
      bouncedCount: 0,
      hitIds: [],
      lifeTicks: 1,
    });
    const baseHash = hashSimState(base);

    const mutateAndCompare = (mutator: (s: SimState) => void): void => {
      const copy = structuredClone(base);
      mutator(copy);
      expect(hashSimState(copy)).not.toBe(baseHash);
    };

    mutateAndCompare((s) => {
      s.enableUpgrades = false;
    });
    mutateAndCompare((s) => {
      s.appliedUpgrades.push(UPGRADE_CARDS[0]!.id);
    });
    mutateAndCompare((s) => {
      s.killHeatRefund = 11;
    });
    mutateAndCompare((s) => {
      s.clearHealAmount = 12;
    });
    mutateAndCompare((s) => {
      s.rewardMultiplier = 1.55;
    });
    mutateAndCompare((s) => {
      s.turret.overheatExtraLockTicks = 12;
    });
    mutateAndCompare((s) => {
      s.tideState.pendingUpgradeAfterClear = true;
    });
    mutateAndCompare((s) => {
      s.projectiles[0]!.baseDamage = 30;
    });
    mutateAndCompare((s) => {
      s.projectiles[0]!.bouncesLeft = 2;
    });
    mutateAndCompare((s) => {
      s.projectiles[0]!.bouncedCount = 1;
    });
    mutateAndCompare((s) => {
      s.upgradeChoices = [
        { id: UPGRADE_CARDS[0]!.id, name: '改名折裂', category: '弹道附加', summary: '原始描述' },
      ];
    });
    mutateAndCompare((s) => {
      s.upgradeChoices = [
        { id: UPGRADE_CARDS[0]!.id, name: UPGRADE_CARDS[0]!.name, category: '生存', summary: '原始描述' },
      ];
    });
    mutateAndCompare((s) => {
      s.upgradeChoices = [
        { id: UPGRADE_CARDS[0]!.id, name: UPGRADE_CARDS[0]!.name, category: '弹道附加', summary: '修改描述' },
      ];
    });

    mutateAndCompare((s) => {
      s.upgradeChoices = [
        { id: UPGRADE_CARDS[0]!.id, name: UPGRADE_CARDS[0]!.name, category: '弹道附加', summary: '原始描述', kind: 'field_tuning' },
      ];
    });
    mutateAndCompare((s) => {
      s.activeDraftKind = 'field_tuning';
    });
    mutateAndCompare((s) => {
      s.ownedTuningCounts['tuning-barrel-rifling'] = 1;
    });
    mutateAndCompare((s) => {
      s.projectiles[0]!.armorShredBonus = 0.18;
    });

    // ownedTuningCounts hashing is invariant to object key insertion order and survives JSON / structuredClone round-trip
    const orderA = structuredClone(base);
    orderA.ownedTuningCounts = { 'tuning-barrel-rifling': 2, 'tuning-feed-servo': 1 };
    const orderB = structuredClone(base);
    orderB.ownedTuningCounts = { 'tuning-feed-servo': 1, 'tuning-barrel-rifling': 2 };
    expect(hashSimState(orderA)).toBe(hashSimState(orderB));
    expect(hashSimState(JSON.parse(JSON.stringify(orderA)) as SimState)).toBe(
      hashSimState(orderA),
    );

    // Every single one of the CardModifiers fields must affect hashSimState
    const cardModKeys: ReadonlyArray<keyof CardModifiers> = [
      'killOverheatCutSec',
      'killOverheatMaxLockCutRatio',
      'killHeatRefundMaxPerSec',
      'killHeatRefundBudget',
      'missingHpFireRatePer10Pct',
      'missingHpHeatPer10Pct',
      'tideRepairMultiplier',
      'overheatBlastDamage',
      'overheatBlastRadius',
      'overheatBlastKnockback',
      'overheatBlastArmorShred',
      'overheatExtraLockSec',
      'ricochetBounces',
      'ricochetSearchRadius',
      'ricochetBouncedDamageMult',
      'ricochetDirectDamageMult',
      'spawnRateMultiplier',
      'enemySpeedMultiplier',
      'breachDamageMultiplier',
      'cleanClearMaxHullLossRatio',
      'cleanClearArmorShredBonus',
      'cleanClearDamageBonus',
      'cleanClearExtraDraftChoices',
      'activeTideArmorShredBonus',
      'activeTideDamageBonus',
      'pendingDraftChoicesCount',
      'tuningDamageBonus',
      'tuningFireRateBonus',
      'tuningCoolRateBonus',
      'baseArmorShred',
      'coldBoreColdThreshold',
      'coldBoreColdDamageMult',
      'coldBoreColdArmorShredBonus',
      'coldBoreHotThreshold',
      'coldBoreHotDamageMult',
      'corpseShrapnelRadius',
      'corpseShrapnelMaxHpRatio',
      'corpseShrapnelArmorShred',
      'corpseHealthyThreshold',
      'corpseHealthyDamageMult',
      'fieldRepairHoldDelaySec',
      'fieldRepairPerSec',
      'fieldRepairHoldTicks',
      'fieldRepairMaxPerTide',
      'fieldRepairUsedInTide',
      'enemyHpMultiplier',
      'incomingDamageMultiplier',
      'hasAlternatingPolarity',
      'oddDamageMult',
      'oddArmorShredBonus',
      'oddKnockbackMult',
      'evenDamageMult',
      'evenKnockbackMult',
      'evenArmorShredMult',
      'snareSlowSpeedMult',
      'snareDurationSec',
      'snareKnockbackMult',
      'snareDirectDamageMult',
      'longRangeFarThreshold',
      'longRangeFarDamageMult',
      'longRangeFarCritBonus',
      'longRangeNearThreshold',
      'longRangeNearDamageMult',
      'spawnWidthMultiplier',
      'aegisRechargeSec',
      'aegisReady',
      'aegisCooldownTicks',
      'maxHpMultiplier',
      'counterSalvoShots',
      'counterSalvoHeatRefund',
      'counterSalvoFireStaggerSec',
      'counterSalvoDamageMult',
      'counterSalvoCooldownSec',
      'counterSalvoCooldownTicks',
      'hasManualVentBarrier',
      'ventBarrierMinPeakHeat',
      'ventBarrierCoolTargetHeat',
      'ventBarrierGrant',
      'ventBarrierMax',
      'ventBarrierOverheatSelfDamage',
      'ventBarrierHp',
      'ventBarrierArmed',
      'ventBarrierMaxGrantsPerTide',
      'ventBarrierGrantsInTide',
      'salvageExtraArmoredPerTide',
      'salvageMinExtraTide',
      'salvagePulseRadius',
      'salvageNearbyShieldStripRatio',
      'salvageHullHealOnBreak',
      'salvageHullHealMaxPerTide',
      'salvageHullHealUsedInTide',
      'splitterExtraOffspring',
      'splitterExtraPerTide',
      'splitterMinExtraTide',
      'offspringCritChancePerKill',
      'offspringCritMultPerKill',
      'offspringMaxStacksPerTide',
      'offspringHarvestStacks',
    ];
    expect(cardModKeys.length).toBe(Object.keys(base.cardMods).length);
    expect(cardModKeys.length).toBe(98);
    for (const key of cardModKeys) {
      mutateAndCompare((s) => {
        const current = s.cardMods[key];
        (s.cardMods as unknown as Record<string, number | boolean>)[key] =
          typeof current === 'boolean' ? !current : (current ?? 0) + 1;
      });
    }
    mutateAndCompare((s) => {
      s.cardMods.coldBoreColdShieldDamageMult = 1.4;
    });
    mutateAndCompare((s) => {
      s.cardMods.oddShieldDamageMult = 1.35;
    });
    mutateAndCompare((s) => {
      s.cardMods.aegisRechargeCutOnKillSec = 0.5;
    });
    mutateAndCompare((s) => {
      s.cardMods.aegisMinRechargeSec = 2;
    });
    mutateAndCompare((s) => {
      s.cardMods.aegisHeatRefundOnBlock = 22;
    });
    mutateAndCompare((s) => {
      s.cardMods.aegisKillCutUsedTicks = 30;
    });
    mutateAndCompare((s) => {
      s.cardMods.longRangeFarPierceBonus = 1;
    });
    mutateAndCompare((s) => {
      s.cardMods.fieldRepairPostHoldEmpowerSec = 1.5;
    });
    mutateAndCompare((s) => {
      s.cardMods.fieldRepairPostHoldDamageMult = 1.28;
    });
    mutateAndCompare((s) => {
      s.cardMods.fieldRepairPostHoldArmorShredBonus = 0.15;
    });
    mutateAndCompare((s) => {
      s.cardMods.fieldRepairRepairedDuringCurrentHold = true;
    });
    mutateAndCompare((s) => {
      s.cardMods.fieldRepairPostHoldEmpowerTicksLeft = 90;
    });
  });

  it('orchestrates 5-lane highway formations across tides 1..5+, boss wardens, and non-finite sanitization across all 10 cards', () => {
    expect(HIGHWAY_LANES).toEqual([105, 188, 270, 352, 435]);

    const t1 = getDefaultTideConfig(1);
    expect(t1.isBossTide).toBe(false);
    expect(t1.groups.length).toBe(2);
    expect(t1.groups[0]!.count).toBe(16);
    expect(t1.groups[0]!.spec.id).toBe('ash-dragger');
    expect(t1.groups[0]!.spec.archetype).toBe('crawler');
    expect(t1.groups[1]!.count).toBe(3);
    expect(t1.groups[1]!.spec.id).toBe('cinder-dart');
    const t1State = buildTideState(t1);
    expect(t1State.totalToSpawn).toBe(19);

    const t2 = getDefaultTideConfig(2);
    expect(t2.groups.some((g) => g.spec.archetype === 'sprinter')).toBe(true);
    expect(SPRINTER_ASHER_SPEC.maxHp).toBe(36);
    expect(SPRINTER_ASHER_SPEC.speed).toBe(96);
    expect(SPRINTER_ASHER_SPEC.radius).toBe(14);
    expect(SPRINTER_ASHER_SPEC.reward).toBe(12);

    const t3 = getDefaultTideConfig(3);
    expect(t3.groups.some((g) => g.spec.archetype === 'splitter')).toBe(true);
    expect(ARMORED_ASHER_SPEC.maxHp).toBe(105);
    expect(ARMORED_ASHER_SPEC.maxShield).toBe(45);
    expect(ARMORED_ASHER_SPEC.armor).toBe(24);
    expect(ARMORED_ASHER_SPEC.speed).toBe(44);
    expect(ARMORED_ASHER_SPEC.radius).toBe(20);
    expect(ARMORED_ASHER_SPEC.reward).toBe(20);

    const t5 = getDefaultTideConfig(5);
    expect(t5.isBossTide).toBe(true);
    expect(t5.groups.some((g) => g.spec.archetype === 'armored')).toBe(true);
    const bossGroup = t5.groups.find((g) => g.spec.isBoss);
    expect(bossGroup).toBeDefined();
    expect(bossGroup?.spec.id).toBe('tidebringer-ironspine');
    expect(bossGroup?.spec.name).toBe('铁脊执潮者');
    expect(bossGroup?.spec.archetype).toBe('warden');
    expect(bossGroup?.spec.formIndex).toBe(1);
    expect(bossGroup?.spec.maxHp).toBe(560);
    expect(bossGroup?.spec.maxShield).toBe(157);
    expect(bossGroup?.spec.radius).toBe(44);
    expect(bossGroup?.spec.hardness).toBe(0.9);
    expect(bossGroup?.spec.shieldDamageReduction).toBe(0.48);
    expect(bossGroup?.spec.kbResist).toBe(0.85);

    const t10Boss = makeWardenSpec(10);
    expect(t10Boss.id).toBe('tidebringer-veilcaster');
    expect(t10Boss.name).toBe('灰幕铸潮者');
    expect(t10Boss.formIndex).toBe(1);
    expect(t10Boss.maxHp).toBe(1140);
    expect(t10Boss.radius).toBe(46);
    expect(t10Boss.shieldTetherReduction).toBe(0.45);
    expect(t10Boss.shieldTetherMaxLinks).toBe(2);
    const t15Boss = makeWardenSpec(15);
    expect(t15Boss.id).toBe('tidebringer-breachfang');
    expect(t15Boss.name).toBe('蚀壁冲潮者');
    expect(t15Boss.formIndex).toBe(1);
    expect(t15Boss.maxHp).toBe(2100);
    expect(t15Boss.radius).toBe(49);
    expect(t15Boss.chargeInterruptThresholdRatio).toBe(0.06);
    const t20Boss = makeWardenSpec(20);
    expect(t20Boss.id).toBe('tidebringer-ashencrown');
    expect(t20Boss.name).toBe('终烬执潮者');
    expect(t20Boss.formIndex).toBe(1);
    expect(t20Boss.maxHp).toBe(7200);
    expect(t20Boss.radius).toBe(51);
    expect(makeWardenSpec(24).formIndex).toBe(4);
    const t25Boss = makeWardenSpec(25);
    expect(t25Boss.id).toBe('tidebringer-ironspine');
    expect(t25Boss.formIndex).toBe(1);
    expect(t25Boss.maxHp).toBe(8160);
    expect(t25Boss.reward).toBe(255);
    expect(t25Boss.contactDamage).toBe(26);

    // Non-finite laneX entries are normalized to null inside buildTideState
    const sanitized = buildTideState({
      tide: 1,
      name: '边界测试潮',
      isBossTide: false,
      intermissionTicks: 0,
      groups: [
        {
          spec: DEFAULT_ASHER_SPEC,
          count: 3,
          spawnIntervalTicks: 10,
          laneX: [Number.NaN, Number.POSITIVE_INFINITY, 270],
        },
      ],
    });
    expect(sanitized.pendingSpawns.map((p) => p.laneX)).toEqual([null, null, 270]);

    // Non-finite turretSpec values stay finite across all implemented system cards & combat
    const brokenTurretState = createSimState(7002, {
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        id: 'test-unrestricted-turret',
        fireRate: Number.NaN,
        damage: Number.NaN,
        critChance: Number.POSITIVE_INFINITY,
        critMultiplier: Number.NaN,
        projectileSpeed: Number.NaN,
        projectileRadius: Number.NEGATIVE_INFINITY,
        spreadRad: Number.NaN,
        projectileCount: Number.NaN,
        pierce: Number.NaN,
        maxHeat: Number.NaN,
        heatPerShot: Number.NaN,
        coolRate: Number.NaN,
        overheatCoolRate: Number.NaN,
        overheatUnlockRatio: Number.NaN,
      },
    });
    brokenTurretState.tide = 4;
    const appliedExclusiveGroups = new Set<string>();
    for (const card of IMPLEMENTED_UPGRADE_CARDS) {
      const group = card.draftPolicy.exclusiveGroup;
      const shouldApply = group === undefined || !appliedExclusiveGroups.has(group);
      expect(applyUpgradeCard(brokenTurretState, card.id)).toBe(shouldApply);
      if (shouldApply && group !== undefined) {
        appliedExclusiveGroups.add(group);
      }
    }
    for (const tuning of FIELD_TUNINGS) {
      expect(applyFieldTuning(brokenTurretState, tuning.id)).toBe(true);
    }
    const spec = brokenTurretState.turret.spec;
    for (const value of [
      spec.fireRate,
      spec.damage,
      spec.critChance,
      spec.critMultiplier,
      spec.projectileSpeed,
      spec.projectileRadius,
      spec.spreadRad,
      spec.projectileCount,
      spec.pierce,
      spec.maxHeat,
      spec.heatPerShot,
      spec.coolRate,
      spec.overheatCoolRate,
      spec.overheatUnlockRatio,
    ]) {
      expect(Number.isFinite(value)).toBe(true);
    }

    // Corrupted overheated state recovers cleanly on stepSim
    brokenTurretState.turret.overheated = true;
    brokenTurretState.turret.overheatExtraLockTicks = 0;
    brokenTurretState.turret.heat = 0;
    const evs = stepSim(brokenTurretState, { aimX: TURRET_X, aimY: 120, holdFire: true });
    expect(brokenTurretState.turret.overheated).toBe(false);
    expect(evs.some((e) => e.type === 'overheat' && !e.entered)).toBe(true);
  });

  it('normalizes -0 card selection, ignores selectedCardIndex during combat, prioritizes defeat over clear repair, and completes a full 5-tide default-formation run', () => {
    // 1. selectedCardIndex ignored during combat, -0 normalized to +0 in upgrade phase
    const negZeroState = createSimState(7102, {
      totalTides: 2,
      turretSpec: { ...DEFAULT_TURRET_SPEC, spreadRad: 0, damage: 40, critChance: 0 },
      tideProvider: makeCustomTideProvider(
        { ...DEFAULT_ASHER_SPEC, maxHp: 30, speed: 90, reward: 10 },
        { count: 1, startDelayTicks: 1, laneX: [TURRET_X], intermissionTicks: 0 },
      ),
    });
    const combatEvs = stepSim(negZeroState, {
      aimX: TURRET_X,
      aimY: 120,
      holdFire: true,
      selectedCardIndex: 0,
    });
    expect(combatEvs.some((e) => e.type === 'upgrade_picked')).toBe(false);
    expect(negZeroState.appliedUpgrades).toEqual([]);

    advanceUntilPhase(negZeroState, 'upgrade', 200);
    expect(negZeroState.phase).toBe('upgrade');
    const negZeroPickEvs = stepSim(negZeroState, {
      aimX: TURRET_X,
      aimY: 120,
      holdFire: true,
      selectedCardIndex: -0,
    });
    const picked = negZeroPickEvs.find(
      (e): e is UpgradePickedEvent => e.type === 'upgrade_picked',
    );
    expect(picked).toBeDefined();
    expect(Object.is(picked?.choiceIndex, 0)).toBe(true);

    // 2. Lethal final breach on non-final tide ends in defeat (never heals or offers upgrades)
    const lethalBreachState = createSimState(7103, {
      totalTides: 3,
      maxHp: 20,
      tideProvider: makeCustomTideProvider(
        { ...DEFAULT_ASHER_SPEC, speed: 900, contactDamage: 25 },
        { count: 1, startDelayTicks: 0, laneX: [TURRET_X] },
      ),
    });
    const breachEvs = advanceUntilPhase(lethalBreachState, 'defeat', 120, {
      aimX: TURRET_X,
      aimY: 120,
      holdFire: false,
    });
    expect(lethalBreachState.phase).toBe('defeat');
    expect(lethalBreachState.hp).toBe(0);
    expect(breachEvs.some((e) => e.type === 'upgrade_offered')).toBe(false);
    expect(breachEvs.some((e) => e.type === 'tide_clear')).toBe(false);

    // 3. Full 5-tide default-formation run with boss spawn and deterministic structuredClone without tideProviderOverride
    const primary = createSimState(7200, { totalTides: 5, maxHp: 500 });
    let cloned: SimState | null = null;
    let sawBossSpawn = false;

    for (let t = 0; t < 24000 && primary.phase !== 'victory' && primary.phase !== 'defeat'; t += 1) {
      let input: SimInput;
      if (primary.phase === 'upgrade') {
        if (cloned === null) {
          cloned = structuredClone(primary);
          expect(hashSimState(cloned)).toBe(hashSimState(primary));
        }
        input = {
          aimX: TURRET_X,
          aimY: 200,
          holdFire: true,
          selectedCardIndex: primary.tide % primary.upgradeChoices.length,
        };
      } else {
        const engageable = primary.ashers
          .filter((a) => a.hp > 0 && a.y + a.radius > TOP_ENGAGE_Y && (a.phaseTransitionTicks ?? 0) <= 0 && !(a.isBoss && a.entranceComplete !== true && a.y < 148))
          .sort((a, b) => b.y - a.y);
        input =
          engageable.length > 0
            ? { aimX: engageable[0]!.x, aimY: engageable[0]!.y, holdFire: true }
            : { aimX: TURRET_X, aimY: 200, holdFire: false };
      }

      const evs = stepSim(primary, input);
      if (evs.some((e) => e.type === 'boss_spawn')) {
        sawBossSpawn = true;
      }
      if (cloned !== null) {
        stepSim(cloned, input);
        expect(hashSimState(cloned)).toBe(hashSimState(primary));
      }
    }

    expect(primary.phase).toBe('victory');
    expect(primary.tide).toBe(5);
    expect(primary.appliedUpgrades.length).toBe(4);
    expect(sawBossSpawn).toBe(true);
    expect(cloned).not.toBeNull();
    expect(cloned?.phase).toBe('victory');
    expect(cloned?.appliedUpgrades).toEqual(primary.appliedUpgrades);
  });

  it('preserves 4-choice wager draft across POST_CLEAR_PAUSE_TICKS and allows selecting the 4th card slot (index 3)', () => {
    const provider = makeCustomTideProvider(
      { ...DEFAULT_ASHER_SPEC, maxHp: 25, speed: 90, reward: 10 },
      { count: 1, startDelayTicks: 1, laneX: [TURRET_X], intermissionTicks: 150 },
    );

    const state = createSimState(7301, {
      totalTides: 3,
      turretSpec: { ...DEFAULT_TURRET_SPEC, spreadRad: 0, damage: 40, critChance: 0 },
      tideProvider: provider,
    });
    expect(applyUpgradeCard(state, 'tide-blood-surge')).toBe(true);

    // Clear Tide 1 cleanly -> must enter 36-tick post-clear pause with pendingDraftChoicesCount = 4
    advanceUntilPhase(state, 'intermission', 250);
    expect(state.phase).toBe('intermission');
    expect(state.tideState.pendingUpgradeAfterClear).toBe(true);
    expect(state.tideState.intermissionTicksLeft).toBe(POST_CLEAR_PAUSE_TICKS);
    expect(state.cardMods.pendingDraftChoicesCount).toBe(4);

    // After exact 36 ticks, upgrade opens with 4 unique cards
    for (let t = 0; t < POST_CLEAR_PAUSE_TICKS - 1; t += 1) {
      stepSim(state, { aimX: TURRET_X, aimY: 120, holdFire: false });
      expect(state.phase).toBe('intermission');
    }
    const offerEvs = stepSim(state, { aimX: TURRET_X, aimY: 120, holdFire: false });
    expect(state.phase).toBe('upgrade');
    expect(state.upgradeChoices.length).toBe(4);
    expect(new Set(state.upgradeChoices.map((c) => c.id)).size).toBe(4);
    expect(
      offerEvs.some((e) => e.type === 'upgrade_offered' && e.choices.length === 4),
    ).toBe(true);

    // Select the 4th card slot (index 3)
    const fourthCard = state.upgradeChoices[3]!;
    const pickEvs = stepSim(state, {
      aimX: TURRET_X,
      aimY: 120,
      holdFire: false,
      selectedCardIndex: 3,
    });
    const wagerEff = getCardEffect('tide-blood-surge', 'tide_rush_wager');
    expect(state.phase).toBe('combat');
    expect(state.tide).toBe(2);
    expect(state.appliedUpgrades).toContain(fourthCard.id);
    expect(state.cardMods.pendingDraftChoicesCount).toBe(3);
    expect(state.cardMods.activeTideArmorShredBonus).toBeCloseTo(
      wagerEff.cleanClearNextTideArmorShredBonus,
      4,
    );
    expect(state.cardMods.activeTideDamageBonus).toBeCloseTo(
      wagerEff.cleanClearNextTideDamageBonus,
      4,
    );
    expect(
      pickEvs.some(
        (e) =>
          e.type === 'upgrade_picked' &&
          e.choiceIndex === 3 &&
          e.cardId === fourthCard.id,
      ),
    ).toBe(true);
  });

  it('blocks overheat_blast kills from instant kill_heat_vent unlock, caps per-overheat lock cut at maxLockCutRatio (50%), and supports multi-bounce + pierce synergy', () => {
    // 1. Overheat blast kills near-wall crawlers on trigger tick -> MUST NOT shave overheat lock or unlock instantaneously (dev-sys 3b1e164)
    const killsNeeded = 4;
    const blastUnlockState = createSimState(7302, {
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        spreadRad: 0,
        damage: 1,
        critChance: 0,
        heatPerShot: 100,
        maxHeat: 100,
        overheatCoolRate: 46,
        overheatUnlockRatio: 0.25,
        fireRate: 5,
      },
      tideProvider: makeCustomTideProvider(
        { ...DEFAULT_ASHER_SPEC, maxHp: 60, armor: 0, speed: 0, radius: 17, reward: 10 },
        {
          count: killsNeeded + 1,
          startDelayTicks: 0,
          spawnIntervalTicks: 1,
          laneX: [105, 188, 352, 435],
        },
      ),
    });
    expect(applyUpgradeCard(blastUnlockState, 'chassis-overheat-blast')).toBe(true);
    expect(applyUpgradeCard(blastUnlockState, 'chassis-kill-vent')).toBe(true);
    blastUnlockState.cardMods.overheatExtraLockSec = 0.5; // 30 ticks

    for (let t = 0; t < killsNeeded + 1; t += 1) {
      stepSim(blastUnlockState, { aimX: TURRET_X, aimY: 120, holdFire: false });
    }
    expect(blastUnlockState.ashers.length).toBe(killsNeeded + 1);
    for (let i = 0; i < killsNeeded; i += 1) {
      blastUnlockState.ashers[i]!.y = 700;
    }
    blastUnlockState.ashers[killsNeeded]!.y = 200; // far target keeps tide in combat

    // Aim center (misses side lanes) and trigger overheat on tick 1
    const triggerEvs = stepSim(blastUnlockState, { aimX: TURRET_X, aimY: 120, holdFire: true });
    const enteredCount = triggerEvs.filter((e) => e.type === 'overheat' && e.entered).length;
    const exitedCount = triggerEvs.filter((e) => e.type === 'overheat' && !e.entered).length;
    const blastEv = triggerEvs.find(
      (e): e is OverheatBlastEvent => e.type === 'overheat_blast',
    );

    expect(enteredCount).toBe(1);
    expect(exitedCount).toBe(0);
    expect(blastEv?.hitCount).toBe(killsNeeded);
    expect(blastUnlockState.kills).toBe(killsNeeded);
    expect(blastUnlockState.turret.overheated).toBe(true);
    expect(blastUnlockState.turret.overheatExtraLockTicks).toBe(30);
    expect(blastUnlockState.turret.heat).toBe(100);
    expect(blastUnlockState.turret.overheatCycleLockCutUsedSec).toBe(0);

    // 1b. Non-blast projectile kills during overheat CAN shave lock, but total shaved across the overheat cycle
    //     is strictly capped at maxLockCutRatio (50%) of initial lock duration even with unlimited budget & 30 kills!
    const capCycleState = createSimState(7303, {
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        spreadRad: 0,
        damage: 100,
        critChance: 0,
        heatPerShot: 100,
        maxHeat: 100,
        overheatCoolRate: 50,
        overheatUnlockRatio: 0.25, // baseCoolSec = 75 / 50 = 1.50s -> 50% cap = 0.75s (= 37.5 heat)
        fireRate: 5,
      },
      tideProvider: makeCustomTideProvider(
        { ...DEFAULT_ASHER_SPEC, maxHp: 10, armor: 0, speed: 0, radius: 10, reward: 5 },
        { count: 1, startDelayTicks: 999_999, spawnIntervalTicks: 999_999, laneX: [TURRET_X] },
      ),
    });
    expect(applyUpgradeCard(capCycleState, 'chassis-kill-vent')).toBe(true);
    expect(capCycleState.cardMods.killOverheatMaxLockCutRatio).toBeCloseTo(0.5, 4);
    // Remove per-sec leaky cap to isolate the 50% per-overheat cycle lock-cut ceiling cleanly
    capCycleState.cardMods.killHeatRefundMaxPerSec = 0;
    // Trigger overheat via shot 1 (aiming off-lane) -> initialLockSec = 1.50s
    stepSim(capCycleState, { aimX: 105, aimY: 200, holdFire: true });
    expect(capCycleState.turret.overheated).toBe(true);
    expect(capCycleState.turret.overheatCycleInitialLockSec).toBeCloseTo(1.5, 4);
    // Spawn 25 fragile targets + 1 sweeping projectile already in flight -> kills all 25 on next tick!
    for (let k = 0; k < 25; k += 1) {
      capCycleState.ashers.push({
        id: capCycleState.nextEntityId++,
        kind: 'ash-mite',
        name: '灰螨',
        archetype: 'sprinter',
        x: TURRET_X,
        y: 650 - k * 3,
        vx: 0,
        vy: 0,
        radius: 10,
        hp: 10,
        maxHp: 10,
        shield: 0,
        maxShield: 0,
        armor: 0,
        hardness: 0,
        speed: 0,
        contactDamage: 5,
        reward: 5,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
      });
    }
    capCycleState.ashers.push({
      id: capCycleState.nextEntityId++,
      kind: 'ash-dragger',
      name: '锚点灰者',
      archetype: 'crawler',
      x: 105,
      y: 250,
      vx: 0,
      vy: 0,
      radius: 12,
      hp: 500,
      maxHp: 500,
      shield: 0,
      maxShield: 0,
      armor: 0,
      hardness: 0,
      speed: 0,
      contactDamage: 5,
      reward: 5,
      isBoss: false,
      formIndex: 0,
      hitFlashMs: 0,
    });
    capCycleState.projectiles = [
      {
        id: capCycleState.nextEntityId++,
        weaponId: capCycleState.turret.spec.id,
        x: TURRET_X,
        y: 680,
        prevX: TURRET_X,
        prevY: 680,
        vx: 0,
        vy: -9000,
        radius: 5,
        damage: 100,
        baseDamage: 100,
        isCrit: false,
        pierceLeft: 30,
        piercedCount: 0,
        bouncesLeft: 0,
        bouncedCount: 0,
        hitIds: [],
        lifeTicks: 0,
      },
    ];
    stepSim(capCycleState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(capCycleState.kills).toBe(25);
    expect(capCycleState.turret.overheated).toBe(true);
    expect(capCycleState.turret.overheatCycleLockCutUsedSec).toBeCloseTo(0.75, 4);
    // 100 - (50/60 passive overheat cool on tick 2) - 37.5 (50% lock cut cap) = 61.667 > 25 unlock!
    expect(capCycleState.turret.heat).toBeCloseTo(100 - 50 / 60 - 37.5, 3);

    // 2. Custom card synergy: pierce = 1 + bounces = 2 -> pierces 1st, hits 2nd, bounces to 3rd, bounces to 4th
    const multiBounceCard: UpgradeCardDef = {
      ...UPGRADE_CARDS[4]!,
      id: 'custom-double-ricochet',
      ruleHook: {
        ...UPGRADE_CARDS[4]!.ruleHook,
        effects: [
          {
            kind: 'ricochet_on_hit',
            bounces: 2,
            searchRadius: 114,
            bouncedDamageMultiplier: 1.14,
            directDamageMultiplier: 0.64,
          },
        ],
      },
    };
    const chainState = createSimState(7303, {
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        spreadRad: 0,
        damage: 25,
        critChance: 0,
        pierce: 1,
        projectileSpeed: 960,
      },
      tideProvider: makeCustomTideProvider(
        { ...DEFAULT_ASHER_SPEC, maxHp: 200, armor: 0, speed: 0, radius: 17 },
        { count: 4, startDelayTicks: 0, spawnIntervalTicks: 1, laneX: [TURRET_X] },
      ),
      upgradeCards: [multiBounceCard],
    });
    expect(applyUpgradeCard(chainState, 'custom-double-ricochet')).toBe(true);

    for (let t = 0; t < 4; t += 1) {
      stepSim(chainState, { aimX: TURRET_X, aimY: 120, holdFire: false });
    }
    expect(chainState.ashers.length).toBe(4);
    // Line up target 0 & 1 along center lane for pierce, then 2 & 3 offset by 80px hops for 2 bounces
    const t0 = chainState.ashers[0]!;
    const t1 = chainState.ashers[1]!;
    const t2 = chainState.ashers[2]!;
    const t3 = chainState.ashers[3]!;
    t0.x = 270;
    t0.y = 560;
    t1.x = 270;
    t1.y = 480;
    t2.x = 350;
    t2.y = 480;
    t3.x = 430;
    t3.y = 480;

    const chainHits: HitEvent[] = [];
    let maxBouncedCount = 0;
    for (let t = 0; t < 80; t += 1) {
      const evs = stepSim(chainState, { aimX: 270, aimY: 120, holdFire: t === 0 });
      for (const p of chainState.projectiles) {
        if (p.bouncedCount > maxBouncedCount) {
          maxBouncedCount = p.bouncedCount;
        }
      }
      for (const ev of evs) {
        if (ev.type === 'hit') {
          chainHits.push(ev);
        }
      }
    }
    expect(maxBouncedCount).toBe(2);
    expect(chainHits.map((h) => h.targetId)).toEqual([t0.id, t1.id, t2.id, t3.id]);
    expect(chainHits[0]!.damage).toBeCloseTo(25 * 0.64, 3);
    expect(chainHits[1]!.damage).toBeCloseTo(25 * 0.64, 3);
    expect(chainHits[2]!.damage).toBeCloseTo(25 * 1.14, 3);
    expect(chainHits[3]!.damage).toBeCloseTo(25 * 1.14, 3);
    expect(chainState.projectiles.length).toBe(0);
  });

  it('supports structuredClone continuation with custom upgradeCards via cardPoolOverride and guards dead-hull repair & spawn dilation', () => {
    const customPool: readonly UpgradeCardDef[] = [
      {
        ...UPGRADE_CARDS[0]!,
        id: 'custom-clone-a',
      },
      {
        ...UPGRADE_CARDS[1]!,
        id: 'custom-clone-b',
      },
      {
        ...UPGRADE_CARDS[5]!,
        id: 'custom-slow-tide',
        ruleHook: {
          ...UPGRADE_CARDS[5]!.ruleHook,
          effects: [
            {
              kind: 'tide_rush_wager',
              spawnRateMultiplier: 0.5,
              enemySpeedMultiplier: 1,
              breachDamageTakenMultiplier: 1,
              cleanClearNextTideArmorShredBonus: 0,
              cleanClearNextTideDamageBonus: 0,
              cleanClearExtraDraftChoices: 0,
            },
          ],
        },
      },
    ];
    const provider = makeCustomTideProvider(
      { ...DEFAULT_ASHER_SPEC, maxHp: 25, speed: 90, reward: 10 },
      { count: 2, startDelayTicks: 10, spawnIntervalTicks: 20, laneX: [TURRET_X], intermissionTicks: 10 },
    );

    const orig = createSimState(7304, {
      totalTides: 3,
      turretSpec: { ...DEFAULT_TURRET_SPEC, spreadRad: 0, damage: 45, critChance: 0 },
      tideProvider: provider,
      upgradeCards: customPool,
    });

    // Advance into upgrade phase, clone, and continue stepping both with cardPoolOverride
    advanceUntilPhase(orig, 'upgrade', 400);
    expect(orig.phase).toBe('upgrade');
    expect(orig.upgradeChoices.every((c) => c.id.startsWith('custom-'))).toBe(true);

    const cloned = structuredClone(orig);
    expect(hashSimState(cloned)).toBe(hashSimState(orig));

    // Pick custom-slow-tide explicitly on both and confirm Tide 2 spawn schedule dilates (10 -> 20, 30 -> 60)
    const slowIdx = orig.upgradeChoices.findIndex((c) => c.id === 'custom-slow-tide');
    expect(slowIdx).toBeGreaterThanOrEqual(0);
    stepSim(orig, { aimX: TURRET_X, aimY: 120, selectedCardIndex: slowIdx });
    stepSim(cloned, { aimX: TURRET_X, aimY: 120, selectedCardIndex: slowIdx }, provider, customPool);
    expect(orig.phase).toBe('combat');
    expect(cloned.phase).toBe('combat');
    expect(orig.tide).toBe(2);
    expect(cloned.tide).toBe(2);
    expect(orig.tideState.pendingSpawns.map((p) => p.spawnAtTick)).toEqual([20, 60]);
    expect(hashSimState(cloned)).toBe(hashSimState(orig));

    // Continue through Tide 2 -> Tide 3 upgrade offer identically
    for (let t = 0; t < 400 && orig.phase !== 'upgrade'; t += 1) {
      const input: SimInput = { aimX: TURRET_X, aimY: 120, holdFire: true };
      stepSim(orig, input);
      stepSim(cloned, input, provider, customPool);
      expect(hashSimState(cloned)).toBe(hashSimState(orig));
    }
    expect(orig.phase).toBe('upgrade');
    expect(cloned.phase).toBe('upgrade');
    expect(cloned.upgradeChoices).toEqual(orig.upgradeChoices);

    // Direct stepTideSpawner call on hp === 0 must never resurrect dead defense hull
    const deadHullState = createSimState(7305, { totalTides: 2, enableUpgrades: false });
    deadHullState.hp = 0;
    deadHullState.ashers = [];
    deadHullState.tideState.pendingSpawns = [];
    stepTideSpawner(deadHullState, []);
    expect(deadHullState.hp).toBe(0);
  });

  it('filters out empty-effect and unimplemented future cards without partial mutation or RNG drift', () => {
    const baseTemplate = UPGRADE_CARDS[0]!;
    const futureEffect = {
      kind: 'future_unimplemented_hook',
      multiplier: 2,
    } as unknown as CardEffect;

    const emptyCard: UpgradeCardDef = {
      ...baseTemplate,
      id: 'future-empty-card',
      name: '空壳卡',
      ruleHook: {
        ...baseTemplate.ruleHook,
        effects: [],
      },
    };
    const unknownCard: UpgradeCardDef = {
      ...baseTemplate,
      id: 'future-unknown-card',
      name: '未实现新卡',
      ruleHook: {
        ...baseTemplate.ruleHook,
        effects: [futureEffect],
      },
    };
    const mixedCard: UpgradeCardDef = {
      ...baseTemplate,
      id: 'future-mixed-card',
      name: '混合未实现卡',
      ruleHook: {
        ...baseTemplate.ruleHook,
        effects: [
          {
            kind: 'kill_heat_vent',
            heatRefund: 25,
            overheatLockCutSec: 1,
            passiveCoolMultiplier: 0.5,
          },
          futureEffect,
        ],
      },
    };

    const extendedPool: readonly UpgradeCardDef[] = [
      emptyCard,
      ...UPGRADE_CARDS,
      unknownCard,
      mixedCard,
    ];

    const baselineState = createSimState(9041);
    const extendedState = createSimState(9041);

    expect(countEligibleUpgrades(extendedState, extendedPool)).toBe(
      countEligibleUpgrades(baselineState, UPGRADE_CARDS),
    );

    const beforeHash = hashSimState(extendedState);
    expect(applyUpgradeCard(extendedState, emptyCard.id, extendedPool)).toBe(false);
    expect(applyUpgradeCard(extendedState, unknownCard.id, extendedPool)).toBe(false);
    expect(applyUpgradeCard(extendedState, mixedCard.id, extendedPool)).toBe(false);
    expect(extendedState.appliedUpgrades).toEqual([]);
    expect(extendedState.killHeatRefund).toBe(0);
    expect(hashSimState(extendedState)).toBe(beforeHash);

    const baselineChoices = rollUpgradeChoices(baselineState, 3, UPGRADE_CARDS);
    const extendedChoices = rollUpgradeChoices(extendedState, 3, extendedPool);
    expect(extendedChoices).toEqual(baselineChoices);
    expect(extendedState.rngState).toBe(baselineState.rngState);
    expect(hashSimState(extendedState)).toBe(hashSimState(baselineState));
  });

  it('enforces the 10+9 two-tier draft cadence across a full 20-tide run with ZERO fallback drought and deterministic hashes', () => {
    expect(RULE_CARD_DRAFT_TIDES).toEqual([1, 3, 5, 7, 9, 10, 12, 14, 15, 18]);

    const fastProvider = makeCustomTideProvider(
      { ...DEFAULT_ASHER_SPEC, maxHp: 20, speed: 120, reward: 10 },
      { count: 1, startDelayTicks: 0, laneX: [TURRET_X], intermissionTicks: 0 },
    );

    const runFull20Tide = (seed: number): {
      readonly draftKindsByClearedTide: Map<number, TideDraftKind>;
      readonly choiceCountsByClearedTide: Map<number, number>;
      readonly finalHash: string;
      readonly appliedCount: number;
      readonly ownedTuningTotal: number;
      readonly state: SimState;
    } => {
      const state = createSimState(seed, {
        totalTides: 20,
        maxHp: 500,
        turretSpec: {
          ...DEFAULT_TURRET_SPEC,
          spreadRad: 0,
          damage: 240,
          pierce: 3,
          heatPerShot: 1,
          critChance: 0,
        },
        tideProvider: fastProvider,
      });
      const draftKindsByClearedTide = new Map<number, TideDraftKind>();
      const choiceCountsByClearedTide = new Map<number, number>();

      for (let t = 0; t < 20_000 && state.phase !== 'victory' && state.phase !== 'defeat'; t += 1) {
        if (state.phase === 'upgrade') {
          expect(state.activeDraftKind).not.toBeNull();
          draftKindsByClearedTide.set(state.tide, state.activeDraftKind!);
          choiceCountsByClearedTide.set(state.tide, state.upgradeChoices.length);
          const pickEvs = stepSim(state, {
            aimX: TURRET_X,
            aimY: 120,
            holdFire: true,
            selectedCardIndex: 0,
          });
          const picked = pickEvs.find(
            (e): e is UpgradePickedEvent => e.type === 'upgrade_picked',
          );
          expect(picked?.draftKind).toBe(draftKindsByClearedTide.get(state.tide - 1));
          expect(state.activeDraftKind).toBeNull();
        } else {
          const engageable = state.ashers
            .filter((a) => a.hp > 0 && a.y + a.radius > TOP_ENGAGE_Y)
            .sort((a, b) => b.y - a.y || a.id - b.id);
          const target = engageable[0];
          stepSim(state, {
            aimX: target ? target.x : TURRET_X,
            aimY: target ? target.y : 120,
            holdFire: target !== undefined && state.turret.heat < 80,
          });
        }
      }

      expect(state.phase).toBe('victory');
      expect(state.tide).toBe(20);
      const ownedTuningTotal = Object.values(state.ownedTuningCounts).reduce(
        (acc, n) => acc + n,
        0,
      );
      return {
        draftKindsByClearedTide,
        choiceCountsByClearedTide,
        finalHash: hashSimState(state),
        appliedCount: state.appliedUpgrades.length,
        ownedTuningTotal,
        state,
      };
    };

    const runA = runFull20Tide(8801);
    const runB = runFull20Tide(8801);

    // Every single cleared tide 1..19 offers a non-empty draft (zero drought!)
    expect(runA.draftKindsByClearedTide.size).toBe(19);
    expect(runA.appliedCount).toBe(19);
    expect(runA.ownedTuningTotal).toBe(9);
    expect(runA.finalHash).toBe(runB.finalHash);

    // ALL 10 RULE_CARD_DRAFT_TIDES deliver genuine rule_card drafts with zero fallback drought;
    // ALL 9 remaining tides deliver field_tuning drafts with >= 3 choices and maxStacks respected.
    let ruleCardDraftsObserved = 0;
    let fieldTuningDraftsObserved = 0;
    let remainingRuleCards = IMPLEMENTED_UPGRADE_CARDS.length;
    for (let clearedTide = 1; clearedTide <= 19; clearedTide += 1) {
      const expectedKind = getTideDraftKind(clearedTide);
      const actualKind = runA.draftKindsByClearedTide.get(clearedTide);
      const count = runA.choiceCountsByClearedTide.get(clearedTide) ?? 0;
      expect(actualKind).toBe(expectedKind);
      if (expectedKind === 'field_tuning') {
        fieldTuningDraftsObserved += 1;
        expect(count).toBeGreaterThanOrEqual(3);
      } else {
        ruleCardDraftsObserved += 1;
        expect(count).toBeGreaterThanOrEqual(Math.min(3, remainingRuleCards));
        remainingRuleCards -= 1;
      }
    }
    expect(ruleCardDraftsObserved).toBe(10);
    expect(fieldTuningDraftsObserved).toBe(9);
    expect(remainingRuleCards).toBe(IMPLEMENTED_UPGRADE_CARDS.length - 10);
    for (const tuning of FIELD_TUNINGS) {
      if (tuning.maxStacks !== undefined) {
        expect(getOwnedTuningCount(runA.state, tuning.id)).toBeLessThanOrEqual(tuning.maxStacks);
      }
    }
  });

  it('applies all 6 FIELD_TUNINGS faithfully, enforces ownedTuningCounts/maxStacks & state filtering, and supports 4-choice wager on field_tuning tides', () => {
    const barrelEff = getTuningEffect('tuning-barrel-rifling', 'barrel_damage');
    const servoEff = getTuningEffect('tuning-feed-servo', 'fire_cadence');
    const finsEff = getTuningEffect('tuning-cooling-fins', 'cooling_capacity');
    const patchEff = getTuningEffect('tuning-hull-patch', 'hull_repair');
    const braceEff = getTuningEffect('tuning-bulkhead-brace', 'hull_plating');
    const slagEff = getTuningEffect('tuning-slag-coating', 'armor_penetration');

    // 1. State-aware filtering: Tide 2 full HP excludes hull_repair & armor_penetration (minTide: 5)
    const filterState = createSimState(8901, { maxHp: 100 });
    filterState.tide = 2; // upcoming tide = 3 (< 5), hp = 100 === maxHp
    expect(countEligibleFieldTunings(filterState)).toBe(4);
    const tide2FullOffers = rollFieldTuningChoices(filterState, 6);
    expect(tide2FullOffers.length).toBe(4);
    expect(tide2FullOffers.every((c) => c.kind === 'field_tuning')).toBe(true);
    expect(tide2FullOffers.every((c) => c.category === FIELD_TUNING_CATEGORY)).toBe(true);
    expect(tide2FullOffers.some((c) => c.id === 'tuning-hull-patch')).toBe(false);
    expect(tide2FullOffers.some((c) => c.id === 'tuning-slag-coating')).toBe(false);

    // Damaged HP unlocks tuning-hull-patch; Tide 4 clear (upcoming = 5) unlocks tuning-slag-coating
    filterState.hp = 60;
    filterState.tide = 4;
    expect(countEligibleFieldTunings(filterState)).toBe(6);
    const tide4DamagedOffers = rollFieldTuningChoices(filterState, 6);
    expect(tide4DamagedOffers.length).toBe(6);
    expect(tide4DamagedOffers.some((c) => c.id === 'tuning-hull-patch')).toBe(true);
    expect(tide4DamagedOffers.some((c) => c.id === 'tuning-slag-coating')).toBe(true);

    // Full armor shred (>= 1.0) filters out tuning-slag-coating
    filterState.cardMods.baseArmorShred = 1;
    expect(countEligibleFieldTunings(filterState)).toBe(5);
    const cappedShredOffers = rollFieldTuningChoices(filterState, 6);
    expect(cappedShredOffers.some((c) => c.id === 'tuning-slag-coating')).toBe(false);

    // 2. Verify all 6 tuning effects in combat & state (aligned to Q2 FIELD_TUNINGS)
    const effectState = createSimState(8902, {
      maxHp: 100,
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        spreadRad: 0,
        damage: 100,
        critChance: 0,
        fireRate: 10,
        heatPerShot: 10,
        maxHeat: 100,
        coolRate: 40,
        projectileSpeed: 2400,
      },
      tideProvider: makeCustomTideProvider(
        { ...ARMORED_ASHER_SPEC, maxHp: 5000, maxShield: 0, armor: 100, speed: 0 },
        { count: 1, startDelayTicks: 0, laneX: [TURRET_X] },
      ),
    });

    // barrel_damage (+0.9% additive, maxStacks 5)
    expect(applyFieldTuning(effectState, 'tuning-barrel-rifling')).toBe(true);
    expect(effectState.cardMods.tuningDamageBonus).toBeCloseTo(barrelEff.damageBonusRatio, 4);
    expect(getOwnedTuningCount(effectState, 'tuning-barrel-rifling')).toBe(1);

    // fire_cadence (+0.9% fireRate, heatPerShot * 0.996, maxStacks 5)
    expect(applyFieldTuning(effectState, 'tuning-feed-servo')).toBe(true);
    expect(effectState.cardMods.tuningFireRateBonus).toBeCloseTo(servoEff.fireRateBonusRatio, 4);
    expect(effectState.turret.spec.heatPerShot).toBeCloseTo(
      10 * (servoEff.heatPerShotMultiplier ?? 1),
      4,
    );
    expect(getOwnedTuningCount(effectState, 'tuning-feed-servo')).toBe(1);

    // cooling_capacity (+1.0% coolRate, +1 maxHeat, maxStacks 5)
    expect(applyFieldTuning(effectState, 'tuning-cooling-fins')).toBe(true);
    expect(effectState.cardMods.tuningCoolRateBonus).toBeCloseTo(finsEff.coolRateBonusRatio, 4);
    expect(effectState.turret.spec.maxHeat).toBe(100 + finsEff.heatCapacityBonus);
    expect(getOwnedTuningCount(effectState, 'tuning-cooling-fins')).toBe(1);

    // hull_repair (+15 HP, UNAFFECTED by missing_hp_overdrive tideRepairMultiplier = 0.55)
    expect(applyUpgradeCard(effectState, 'survival-redline-adrenaline')).toBe(true);
    effectState.hp = 50;
    expect(applyFieldTuning(effectState, 'tuning-hull-patch')).toBe(true);
    expect(effectState.hp).toBe(50 + patchEff.instantRepair);
    expect(getOwnedTuningCount(effectState, 'tuning-hull-patch')).toBe(1);

    // hull_plating (+6 maxHp, +6 hp)
    const hpBeforeBrace = effectState.hp;
    expect(applyFieldTuning(effectState, 'tuning-bulkhead-brace')).toBe(true);
    expect(effectState.maxHp).toBe(100 + braceEff.maxHpBonus);
    expect(effectState.hp).toBe(hpBeforeBrace + braceEff.instantRepair);
    expect(getOwnedTuningCount(effectState, 'tuning-bulkhead-brace')).toBe(1);

    // armor_penetration (+5% baseArmorShred, maxStacks 4, affects hit damage vs 100-armor enemy)
    expect(applyFieldTuning(effectState, 'tuning-slag-coating')).toBe(true);
    expect(effectState.cardMods.baseArmorShred).toBeCloseTo(slagEff.armorShredBonus, 4);
    expect(getOwnedTuningCount(effectState, 'tuning-slag-coating')).toBe(1);

    // Spawn armored dummy and hit once -> damage uses BOTH tuningDamageBonus AND baseArmorShred
    stepSim(effectState, { aimX: TURRET_X, aimY: 400, holdFire: false });
    effectState.ashers[0]!.y = 400;
    let combatHit: HitEvent | undefined;
    for (let t = 0; t < 20 && combatHit === undefined; t += 1) {
      const evs = stepSim(effectState, { aimX: TURRET_X, aimY: 400, holdFire: t === 0 });
      combatHit = evs.find((e): e is HitEvent => e.type === 'hit');
    }
    expect(combatHit).toBeDefined();
    const expectedRaw = 100 * (1 + barrelEff.damageBonusRatio);
    const expectedEffArmor = 100 * (1 - slagEff.armorShredBonus);
    const expectedDmg =
      expectedRaw * (ARMOR_MITIGATION_SCALE / (ARMOR_MITIGATION_SCALE + expectedEffArmor));
    expect(combatHit!.damage).toBeCloseTo(expectedDmg, 3);

    // Unknown tuning returns false; dead hull never resurrects on hull_repair / hull_plating
    expect(applyFieldTuning(effectState, 'tuning-does-not-exist')).toBe(false);
    effectState.hp = 0;
    expect(applyFieldTuning(effectState, 'tuning-hull-patch')).toBe(true);
    expect(effectState.hp).toBe(0);
    expect(applyFieldTuning(effectState, 'tuning-bulkhead-brace')).toBe(true);
    expect(effectState.hp).toBe(0);

    // 3. Clean-clear wager (+1 draft choice = 4 choices) applies to field_tuning tides (Tide 2) too!
    const wagerTuningState = createSimState(8903, {
      totalTides: 4,
      turretSpec: { ...DEFAULT_TURRET_SPEC, spreadRad: 0, damage: 60, critChance: 0 },
      tideProvider: makeCustomTideProvider(
        { ...DEFAULT_ASHER_SPEC, maxHp: 20, speed: 90, reward: 10 },
        { count: 1, startDelayTicks: 0, laneX: [TURRET_X], intermissionTicks: 0 },
      ),
    });
    expect(applyUpgradeCard(wagerTuningState, 'tide-blood-surge')).toBe(true);
    // Clear Tide 1 (rule_card) -> pick 0
    advanceUntilPhase(wagerTuningState, 'upgrade', 300);
    expect(resolveDraftOfferKind(wagerTuningState)).toBe('rule_card');
    expect(wagerTuningState.upgradeChoices.length).toBe(4);
    stepSim(wagerTuningState, { aimX: TURRET_X, aimY: 120, selectedCardIndex: 0 });
    expect(wagerTuningState.tide).toBe(2);

    // Clear Tide 2 cleanly -> field_tuning offer MUST expand to 4 choices!
    advanceUntilPhase(wagerTuningState, 'upgrade', 300);
    expect(wagerTuningState.activeDraftKind).toBe('field_tuning');
    expect(wagerTuningState.upgradeChoices.length).toBe(4);
    expect(new Set(wagerTuningState.upgradeChoices.map((c) => c.id)).size).toBe(4);
    stepSim(wagerTuningState, { aimX: TURRET_X, aimY: 120, selectedCardIndex: 3 });
    expect(wagerTuningState.phase).toBe('combat');
    expect(wagerTuningState.tide).toBe(3);
  });
});

describe('Audit Defects #1 & #6: pierce+ricochet synergy and center-to-center ricochet reach', () => {
  it('Audit Defect #1 [P0]: piercing projectile with ballistics-ricochet-edge ricochets to flanking target on first hit while continuing forward and staying deterministic', () => {
    const ricoEff = getCardEffect('ballistics-ricochet-edge', 'ricochet_on_hit');

    function runPierceRicochet(seed: number): {
      readonly target1Hp: number;
      readonly target2Hp: number;
      readonly target3Hp: number;
      readonly target4Hp: number;
      readonly sawChildBounce: boolean;
      readonly hashes: string[];
    } {
      const state = createSimState(seed, {
        totalTides: 1,
        enableUpgrades: false,
        turretSpec: {
          ...DEFAULT_TURRET_SPEC,
          pierce: 2,
          damage: 100,
          spreadRad: 0,
          critChance: 0,
          projectileSpeed: 960,
          projectileRadius: 5,
        },
        tideProvider: () => ({
          tide: 1,
          name: '贯穿跳弹测试第 1 潮',
          isBossTide: false,
          intermissionTicks: 0,
          groups: [
            {
              spec: { ...DEFAULT_ASHER_SPEC, id: 'primary', maxHp: 500, armor: 0, speed: 0, radius: 17 },
              count: 1,
              spawnIntervalTicks: 1,
              startDelayTicks: 0,
              laneX: [270],
            },
            {
              spec: { ...DEFAULT_ASHER_SPEC, id: 'flanker', maxHp: 500, armor: 0, speed: 0, radius: 17 },
              count: 1,
              spawnIntervalTicks: 1,
              startDelayTicks: 0,
              laneX: [330],
            },
            {
              spec: { ...DEFAULT_ASHER_SPEC, id: 'collinear_rear', maxHp: 500, armor: 0, speed: 0, radius: 17 },
              count: 1,
              spawnIntervalTicks: 1,
              startDelayTicks: 0,
              laneX: [270],
            },
            {
              spec: { ...DEFAULT_ASHER_SPEC, id: 'rear_flanker', maxHp: 500, armor: 0, speed: 0, radius: 17 },
              count: 1,
              spawnIntervalTicks: 1,
              startDelayTicks: 0,
              laneX: [330],
            },
          ],
        }),
      });
      expect(applyUpgradeCard(state, 'ballistics-ricochet-edge')).toBe(true);

      // Spawn all 4 stationary targets without firing and pin exact coordinates
      stepSim(state, { aimX: 270, aimY: 200, holdFire: false });
      expect(state.ashers.length).toBe(4);
      const t1 = state.ashers.find((a) => a.kind === 'primary')!;
      const t2 = state.ashers.find((a) => a.kind === 'flanker')!;
      const t3 = state.ashers.find((a) => a.kind === 'collinear_rear')!;
      const t4 = state.ashers.find((a) => a.kind === 'rear_flanker')!;
      t1.x = 270;
      t1.y = 400;
      t2.x = 330;
      t2.y = 400;
      t3.x = 270;
      t3.y = 260;
      t4.x = 330;
      t4.y = 260;

      const hashes: string[] = [hashSimState(state)];
      let sawChildBounce = false;

      // Fire 1 straight-up shot at (270, 200) and let both pierced bolt and ricochet finish flight
      for (let t = 0; t < 60; t += 1) {
        stepSim(state, { aimX: 270, aimY: 200, holdFire: t === 0 });
        hashes.push(hashSimState(state));
        if (
          state.projectiles.some(
            (p) => p.bouncedCount === 1 && p.bouncesLeft === 0 && p.pierceLeft === 0,
          )
        ) {
          sawChildBounce = true;
        }
      }

      return {
        target1Hp: t1.hp,
        target2Hp: t2.hp,
        target3Hp: t3.hp,
        target4Hp: t4.hp,
        sawChildBounce,
        hashes,
      };
    }

    const runA = runPierceRicochet(9101);
    const runB = runPierceRicochet(9101);

    // Primary struck directly with directDamageMultiplier (0.65 -> 65 dmg)
    expect(runA.target1Hp).toBeCloseTo(500 - 100 * ricoEff.directDamageMultiplier, 3);
    // Flanking Target #2 at (330, 400) struck by ricochet child with bouncedDamageMultiplier (1.12 -> 112 dmg)
    expect(runA.target2Hp).toBeCloseTo(500 - 100 * ricoEff.bouncedDamageMultiplier, 3);
    expect(runA.sawChildBounce).toBe(true);
    // Collinear Target #3 at (270, 260) struck by continuing pierced bolt (0.65 -> 65 dmg)
    expect(runA.target3Hp).toBeCloseTo(500 - 100 * ricoEff.directDamageMultiplier, 3);
    // Target #4 near Target #3 takes 0 damage because continuing bolt's bouncesLeft was consumed on hit #1
    expect(runA.target4Hp).toBe(500);
    // Byte-identical tick-by-tick state hash determinism
    expect(runA.hashes).toEqual(runB.hashes);
  });

  it('Audit Defect #6 [P2]: measures ricochet search eligibility from struck target center (asher.x, asher.y) rather than front impact rim', () => {
    const ricoEff = getCardEffect('ballistics-ricochet-edge', 'ricochet_on_hit');

    // Boss (r=28) at (270, 350) + rear escort (r=17) at (270, 240):
    // Center-to-center distance = 110px <= 118 * 1.15 (135.7px), whereas front impact rim is at y=383 (143px > 135.7px).
    const state = createSimState(9601, {
      totalTides: 1,
      enableUpgrades: false,
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        pierce: 0,
        damage: 100,
        spreadRad: 0,
        critChance: 0,
        projectileSpeed: 960,
        projectileRadius: 5,
      },
      tideProvider: () => ({
        tide: 1,
        name: '首领跳弹测距第 1 潮',
        isBossTide: true,
        intermissionTicks: 0,
        groups: [
          {
            spec: {
              ...makeWardenSpec(5),
              id: 'boss_center',
              maxHp: 1000,
              maxShield: 0,
              armor: 0,
              speed: 0,
              radius: 28,
              isBoss: true,
            },
            count: 1,
            spawnIntervalTicks: 1,
            startDelayTicks: 0,
            laneX: [270],
          },
          {
            spec: { ...DEFAULT_ASHER_SPEC, id: 'rear_escort', maxHp: 500, armor: 0, speed: 0, radius: 17 },
            count: 1,
            spawnIntervalTicks: 1,
            startDelayTicks: 0,
            laneX: [270],
          },
        ],
      }),
    });
    expect(applyUpgradeCard(state, 'ballistics-ricochet-edge')).toBe(true);

    stepSim(state, { aimX: 270, aimY: 200, holdFire: false });
    expect(state.ashers.length).toBe(2);
    const boss = state.ashers.find((a) => a.kind === 'boss_center')!;
    const escort = state.ashers.find((a) => a.kind === 'rear_escort')!;
    const ricoWorldRadius = ricoEff.searchRadius * 1.15;
    const inRangeDist = Math.floor(ricoWorldRadius - 12);
    boss.escortAuraRadius = 0;
    boss.escortDamageReduction = 0;
    boss.x = 270;
    boss.y = 350;
    escort.x = 270;
    escort.y = 350 - inRangeDist;

    for (let t = 0; t < 60; t += 1) {
      stepSim(state, { aimX: 270, aimY: 200, holdFire: t === 0 });
    }

    expect(boss.hp).toBeCloseTo(1000 - 100 * ricoEff.directDamageMultiplier, 3);
    expect(escort.hp).toBeCloseTo(500 - 100 * ricoEff.bouncedDamageMultiplier, 3);

    // Escort placed strictly outside center-to-center radius (140px > 135.7px) must NOT be hit
    const outOfRangeState = createSimState(9602, {
      totalTides: 1,
      enableUpgrades: false,
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        pierce: 0,
        damage: 100,
        spreadRad: 0,
        critChance: 0,
        projectileSpeed: 960,
        projectileRadius: 5,
      },
      tideProvider: () => ({
        tide: 1,
        name: '首领跳弹越界第 1 潮',
        isBossTide: true,
        intermissionTicks: 0,
        groups: [
          {
            spec: {
              ...makeWardenSpec(5),
              id: 'boss_center',
              maxHp: 1000,
              maxShield: 0,
              armor: 0,
              speed: 0,
              radius: 28,
              isBoss: true,
            },
            count: 1,
            spawnIntervalTicks: 1,
            startDelayTicks: 0,
            laneX: [270],
          },
          {
            spec: { ...DEFAULT_ASHER_SPEC, id: 'far_escort', maxHp: 500, armor: 0, speed: 0, radius: 17 },
            count: 1,
            spawnIntervalTicks: 1,
            startDelayTicks: 0,
            laneX: [270],
          },
        ],
      }),
    });
    expect(applyUpgradeCard(outOfRangeState, 'ballistics-ricochet-edge')).toBe(true);
    stepSim(outOfRangeState, { aimX: 270, aimY: 200, holdFire: false });
    const farBoss = outOfRangeState.ashers.find((a) => a.kind === 'boss_center')!;
    const farEscort = outOfRangeState.ashers.find((a) => a.kind === 'far_escort')!;
    farBoss.x = 270;
    farBoss.y = 350;
    farEscort.x = 270;
    farEscort.y = 210; // 140px > 135.7px

    for (let t = 0; t < 60; t += 1) {
      stepSim(outOfRangeState, { aimX: 270, aimY: 200, holdFire: t === 0 });
    }
    expect(farBoss.hp).toBeCloseTo(1000 - 100 * ricoEff.directDamageMultiplier, 3);
    expect(farEscort.hp).toBe(500);
  });

  it('orders collectReservedPierceIds by swept-circle entry time so pierce + ricochet never double-hits a larger target', () => {
    const state = createSimState(9603, {
      totalTides: 1,
      enableUpgrades: false,
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        pierce: 1,
        damage: 100,
        spreadRad: 0,
        critChance: 0,
        projectileSpeed: 1000,
        projectileRadius: 5,
      },
      tideProvider: () => ({
        tide: 1,
        name: '穿透入口时间排序第 1 潮',
        isBossTide: false,
        intermissionTicks: 0,
        groups: [
          {
            spec: { ...DEFAULT_ASHER_SPEC, id: 'front_crawler', maxHp: 500, armor: 0, speed: 58, radius: 17 },
            count: 1,
            spawnIntervalTicks: 1,
            startDelayTicks: 0,
            laneX: [270],
          },
          {
            spec: { ...DEFAULT_ASHER_SPEC, id: 'grazing_sprinter', maxHp: 500, armor: 0, speed: 96, radius: 14 },
            count: 1,
            spawnIntervalTicks: 1,
            startDelayTicks: 0,
            laneX: [251.5],
          },
          {
            spec: { ...DEFAULT_ASHER_SPEC, id: 'wide_warden', maxHp: 500, armor: 0, speed: 32, radius: 28 },
            count: 1,
            spawnIntervalTicks: 1,
            startDelayTicks: 0,
            laneX: [295],
          },
        ],
      }),
    });
    expect(applyUpgradeCard(state, 'ballistics-ricochet-edge')).toBe(true);

    stepSim(state, { aimX: 270, aimY: 200, holdFire: false });
    const front = state.ashers.find((a) => a.kind === 'front_crawler')!;
    const sprinter = state.ashers.find((a) => a.kind === 'grazing_sprinter')!;
    const warden = state.ashers.find((a) => a.kind === 'wide_warden')!;

    front.x = 270;
    front.y = 500;
    sprinter.x = 251.5;
    sprinter.y = 455;
    warden.x = 295;
    warden.y = 450;

    // Spawn a single upward bolt directly below front_crawler so entry-time ordering is tested cleanly
    state.projectiles.push({
      id: state.nextEntityId++,
      weaponId: state.turret.spec.id,
      x: 270,
      y: 530,
      prevX: 270,
      prevY: 530,
      vx: 0,
      vy: -1000,
      radius: 5,
      damage: 65,
      baseDamage: 100,
      isCrit: false,
      pierceLeft: 1,
      piercedCount: 0,
      bouncesLeft: 1,
      bouncedCount: 0,
      hitIds: [],
      lifeTicks: 1,
    });

    const hitCounts = new Map<number, number>();
    for (let t = 0; t < 20; t += 1) {
      const evs = stepSim(state, { aimX: 270, aimY: 200, holdFire: false });
      for (const ev of evs) {
        if (ev.type === 'hit') {
          hitCounts.set(ev.targetId, (hitCounts.get(ev.targetId) ?? 0) + 1);
        }
      }
    }

    // Swept entry-time reserves wide_warden (tEntry=0.0505 < grazing_sprinter tEntry=0.0627),
    // so piercing parent hits wide_warden ONCE and ricochet child hits grazing_sprinter ONCE!
    expect(hitCounts.get(front.id)).toBe(1);
    expect(hitCounts.get(warden.id)).toBe(1);
    expect(hitCounts.get(sprinter.id)).toBe(1);
  });
});

describe('10+9 cadence, ownedTuningCounts/maxStacks, minTide alignment, and 4 newly wired rule cards', () => {
  it('enforces ownedTuningCounts/maxStacks filtering & guarantees >= 3 field tuning choices, and aligns card minTide to upcomingTide = state.tide + 1', () => {
    const riflingDef = FIELD_TUNING_BY_ID['tuning-barrel-rifling']!;
    const slagDef = FIELD_TUNING_BY_ID['tuning-slag-coating']!;
    expect(riflingDef.maxStacks).toBe(5);
    expect(slagDef.maxStacks).toBe(4);

    // 1. Capping barrel-rifling at maxStacks = 5 stops offering it & rejects 6th apply,
    // while keeping >= 3 eligible options even at full HP and early tide (tide = 2 -> upcoming 3 < 5)
    const state = createSimState(9701, { maxHp: 100 });
    state.tide = 2; // full HP -> 4 base eligible tunings (rifling, servo, fins, bulkhead)
    expect(countEligibleFieldTunings(state)).toBe(4);

    for (let i = 1; i <= 5; i += 1) {
      expect(applyFieldTuning(state, 'tuning-barrel-rifling')).toBe(true);
      expect(getOwnedTuningCount(state, 'tuning-barrel-rifling')).toBe(i);
      expect(state.ownedTuningCounts['tuning-barrel-rifling']).toBe(i);
    }
    expect(applyFieldTuning(state, 'tuning-barrel-rifling')).toBe(false);
    expect(getOwnedTuningCount(state, 'tuning-barrel-rifling')).toBe(5);
    expect(countEligibleFieldTunings(state)).toBe(3);

    const afterRiflingCap = rollFieldTuningChoices(state, 3);
    expect(afterRiflingCap.length).toBe(3);
    expect(afterRiflingCap.some((c) => c.id === 'tuning-barrel-rifling')).toBe(false);

    // 2. Capping slag-coating at maxStacks = 4 stops offering it & rejects 5th apply
    state.tide = 4; // upcoming = 5 -> unlocks slag-coating
    state.hp = 60; // damaged -> unlocks hull-patch
    expect(countEligibleFieldTunings(state)).toBe(5); // 6 total - 1 capped rifling
    for (let i = 1; i <= 4; i += 1) {
      expect(applyFieldTuning(state, 'tuning-slag-coating')).toBe(true);
      expect(getOwnedTuningCount(state, 'tuning-slag-coating')).toBe(i);
    }
    expect(applyFieldTuning(state, 'tuning-slag-coating')).toBe(false);
    expect(countEligibleFieldTunings(state)).toBe(4);
    const afterSlagCap = rollFieldTuningChoices(state, 6);
    expect(afterSlagCap.length).toBe(4);
    expect(afterSlagCap.some((c) => c.id === 'tuning-slag-coating')).toBe(false);

    // Respect bulkhead-brace maxStacks dynamically (capped when maxStacks is set, unlimited otherwise)
    const braceMaxStacks = FIELD_TUNING_BY_ID['tuning-bulkhead-brace']?.maxStacks;
    if (braceMaxStacks !== undefined) {
      for (let i = 1; i <= braceMaxStacks; i += 1) {
        expect(applyFieldTuning(state, 'tuning-bulkhead-brace')).toBe(true);
        expect(getOwnedTuningCount(state, 'tuning-bulkhead-brace')).toBe(i);
      }
      expect(applyFieldTuning(state, 'tuning-bulkhead-brace')).toBe(false);
      expect(getOwnedTuningCount(state, 'tuning-bulkhead-brace')).toBe(braceMaxStacks);
    } else {
      for (let i = 1; i <= 6; i += 1) {
        expect(applyFieldTuning(state, 'tuning-bulkhead-brace')).toBe(true);
        expect(getOwnedTuningCount(state, 'tuning-bulkhead-brace')).toBe(i);
      }
    }

    // Unlimited tuning (hull-patch) keeps stacking cleanly past 5 while damaged
    for (let i = 1; i <= 6; i += 1) {
      state.hp = Math.min(state.hp, state.maxHp - 1);
      expect(applyFieldTuning(state, 'tuning-hull-patch')).toBe(true);
      expect(getOwnedTuningCount(state, 'tuning-hull-patch')).toBe(i);
    }

    // 3. Rule card minTide strictly aligned to upcomingTide = state.tide + 1 (matching src/data/draft.ts)
    const minTidePool: readonly UpgradeCardDef[] = [
      {
        ...CARD_BY_ID['chassis-cold-bore-chamber']!,
        id: 'test-min-tide-3',
        draftPolicy: { minTide: 3, maxStacks: 1, powerBudget: 6 },
      },
      {
        ...CARD_BY_ID['tide-glass-bounty']!,
        id: 'test-min-tide-5',
        draftPolicy: { minTide: 5, maxStacks: 1, powerBudget: 6 },
      },
    ];
    const minTideState = createSimState(9702, { upgradeCards: minTidePool });

    minTideState.tide = 1; // upcoming = 2
    expect(countEligibleUpgrades(minTideState)).toBe(0);
    expect(rollUpgradeChoices(minTideState, 3)).toEqual([]);

    minTideState.tide = 2; // upcoming = 3 -> unlocks minTide: 3
    expect(countEligibleUpgrades(minTideState)).toBe(1);
    expect(rollUpgradeChoices(minTideState, 3).map((c) => c.id)).toEqual(['test-min-tide-3']);

    minTideState.tide = 3; // upcoming = 4 -> still blocks minTide: 5
    expect(countEligibleUpgrades(minTideState)).toBe(1);

    minTideState.tide = 4; // upcoming = 5 -> unlocks minTide: 5
    expect(countEligibleUpgrades(minTideState)).toBe(2);
    expect(new Set(rollUpgradeChoices(minTideState, 3).map((c) => c.id))).toEqual(
      new Set(['test-min-tide-3', 'test-min-tide-5']),
    );

    // Fail-closed on non-finite tide for both rule cards and field tunings
    minTideState.tide = Number.NaN;
    expect(countEligibleUpgrades(minTideState)).toBe(0);
    expect(countEligibleFieldTunings(minTideState)).toBe(0);
    expect(rollUpgradeChoices(minTideState, 3)).toEqual([]);
    expect(rollFieldTuningChoices(minTideState, 3)).toEqual([]);
  });

  it('executes chassis-cold-bore-chamber (冷膛首弹): cold <24% bonus dmg + armor shred (inherited on ricochet), neutral 24..50%, hot >50% penalty, 90% cool rate, and determinism', () => {
    const eff = getCardEffect('chassis-cold-bore-chamber', 'cold_bore_burst');

    // 1. Passive cooling reduced to 90%
    const baseCool = createSimState(9801);
    const coldCool = createSimState(9801);
    expect(applyUpgradeCard(coldCool, 'chassis-cold-bore-chamber')).toBe(true);
    expect(coldCool.turret.spec.coolRate).toBeCloseTo(
      DEFAULT_TURRET_SPEC.coolRate * eff.passiveCoolMultiplier,
      2,
    );
    baseCool.turret.heat = 60;
    coldCool.turret.heat = 60;
    for (let t = 0; t < 30; t += 1) {
      stepSim(baseCool, { aimX: TURRET_X, aimY: 200, holdFire: false });
      stepSim(coldCool, { aimX: TURRET_X, aimY: 200, holdFire: false });
    }
    expect((60 - coldCool.turret.heat) / (60 - baseCool.turret.heat)).toBeCloseTo(
      eff.passiveCoolMultiplier,
      2,
    );

    // 2. Test cold (<24%), neutral (24% and 50%), and hot (>50%) shots against 100-armor target
    const fireSingleHitAtHeat = (
      initialHeat: number,
      maxHeat = 100,
    ): { readonly hit: HitEvent; readonly armorShredBonus: number } => {
      const state = createSimState(9802, {
        turretSpec: {
          ...DEFAULT_TURRET_SPEC,
          spreadRad: 0,
          damage: 100,
          critChance: 0,
          projectileSpeed: 2400,
          maxHeat,
          heatPerShot: 5,
        },
        tideProvider: makeCustomTideProvider(
          { ...ARMORED_ASHER_SPEC, maxHp: 5000, maxShield: 0, armor: 100, speed: 0 },
          { count: 1, startDelayTicks: 0, laneX: [TURRET_X] },
        ),
      });
      expect(applyUpgradeCard(state, 'chassis-cold-bore-chamber')).toBe(true);
      stepSim(state, { aimX: TURRET_X, aimY: 400, holdFire: false });
      state.ashers[0]!.y = 400;
      state.turret.heat = initialHeat;

      let armorShredBonus = 0;
      let hit: HitEvent | undefined;
      for (let t = 0; t < 20 && hit === undefined; t += 1) {
        const evs = stepSim(state, { aimX: TURRET_X, aimY: 400, holdFire: t === 0 });
        if (t === 0 && state.projectiles.length > 0) {
          armorShredBonus = state.projectiles[0]!.armorShredBonus ?? 0;
        }
        hit = evs.find((e): e is HitEvent => e.type === 'hit');
      }
      if (!hit) {
        throw new Error('Expected hit');
      }
      return { hit, armorShredBonus };
    };

    const armorMult = (shred: number): number =>
      ARMOR_MITIGATION_SCALE / (ARMOR_MITIGATION_SCALE + 100 * (1 - shred));

    // Cold bore (heat = 0 and heat just below coldThreshold)
    const coldPct = eff.coldThreshold;
    const hotPct = eff.hotThreshold;
    const coldZero = fireSingleHitAtHeat(0);
    expect(coldZero.armorShredBonus).toBeCloseTo(eff.coldArmorShredBonus, 4);
    expect(coldZero.hit.damage).toBeCloseTo(
      100 * eff.coldDamageMultiplier * armorMult(eff.coldArmorShredBonus),
      3,
    );

    const coldEdge = fireSingleHitAtHeat(coldPct - 0.5);
    expect(coldEdge.hit.damage).toBeCloseTo(
      100 * eff.coldDamageMultiplier * armorMult(eff.coldArmorShredBonus),
      3,
    );

    // Scales threshold by maxHeat percentage (heat = coldPct on maxHeat = 105 -> < threshold% -> still cold!)
    const expandedMaxHeat = fireSingleHitAtHeat(coldPct, 105);
    expect(expandedMaxHeat.armorShredBonus).toBeCloseTo(eff.coldArmorShredBonus, 4);
    expect(expandedMaxHeat.hit.damage).toBeCloseTo(
      100 * eff.coldDamageMultiplier * armorMult(eff.coldArmorShredBonus),
      3,
    );

    // Cold bore boundary inclusive (heat === coldPct, e.g. #02 kill-vent unlock at exact 25.0)
    const coldBoundary = fireSingleHitAtHeat(coldPct);
    expect(coldBoundary.armorShredBonus).toBeCloseTo(eff.coldArmorShredBonus, 4);
    expect(coldBoundary.hit.damage).toBeCloseTo(
      100 * eff.coldDamageMultiplier * armorMult(eff.coldArmorShredBonus),
      3,
    );

    // Neutral band (heat = coldPct + 0.5 and heat = Math.min(69, hotPct) to avoid overlapping 70..90% redline bonus)
    const neutralLow = fireSingleHitAtHeat(coldPct + 0.5);
    expect(neutralLow.armorShredBonus).toBe(0);
    expect(neutralLow.hit.damage).toBeCloseTo(100 * armorMult(0), 3);

    const neutralHighSample = Math.min(69, hotPct);
    const neutralHigh = fireSingleHitAtHeat(neutralHighSample);
    expect(neutralHigh.armorShredBonus).toBe(0);
    expect(neutralHigh.hit.damage).toBeCloseTo(100 * armorMult(0), 3);

    // Hot barrel penalty (heat = 92, strictly > hotPct and outside 70..90% redline zone)
    const hotHeatSample = Math.max(92, hotPct + 2);
    const hotShot = fireSingleHitAtHeat(hotHeatSample);
    expect(hotShot.armorShredBonus).toBe(0);
    expect(hotShot.hit.damage).toBeCloseTo(100 * eff.hotDamageMultiplier * armorMult(0), 3);

    // 3. Cold-bore armorShredBonus is inherited on pierce + ricochet child projectile!
    const comboState = createSimState(9803, {
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        spreadRad: 0,
        damage: 100,
        critChance: 0,
        pierce: 1,
        projectileSpeed: 960,
      },
      tideProvider: makeCustomTideProvider(
        { ...ARMORED_ASHER_SPEC, maxHp: 5000, maxShield: 0, armor: 100, speed: 0 },
        { count: 2, startDelayTicks: 0, spawnIntervalTicks: 1, laneX: [270, 330] },
      ),
    });
    expect(applyUpgradeCard(comboState, 'chassis-cold-bore-chamber')).toBe(true);
    expect(applyUpgradeCard(comboState, 'ballistics-ricochet-edge')).toBe(true);
    stepSim(comboState, { aimX: 270, aimY: 200, holdFire: false });
    stepSim(comboState, { aimX: 270, aimY: 200, holdFire: false });
    const first = comboState.ashers[0]!;
    const flank = comboState.ashers[1]!;
    first.x = 270;
    first.y = 440;
    flank.x = 330;
    flank.y = 440;

    const ricoEff = getCardEffect('ballistics-ricochet-edge', 'ricochet_on_hit');
    const comboHits: HitEvent[] = [];
    for (let t = 0; t < 60; t += 1) {
      const evs = stepSim(comboState, { aimX: 270, aimY: 200, holdFire: t === 0 });
      for (const ev of evs) {
        if (ev.type === 'hit') {
          comboHits.push(ev);
        }
      }
    }
    expect(comboHits.length).toBe(2);
    expect(comboHits[1]!.targetId).toBe(flank.id);
    expect(comboHits[1]!.damage).toBeCloseTo(
      100 * eff.coldDamageMultiplier * ricoEff.bouncedDamageMultiplier * armorMult(eff.coldArmorShredBonus),
      3,
    );
  });

  it('[Sys-5B-P2] cold_bore_burst (#07) does not falsely trigger hot penalty at IEEE-754 exact boundary (55/100)*100 and triggers strictly above', () => {
    // Sanity-check the IEEE-754 overshoot we are guarding against
    expect((55 / 100) * 100).toBeGreaterThan(55);
    expect((28 / 100) * 100).toBeGreaterThan(28);

    const eff = getCardEffect('chassis-cold-bore-chamber', 'cold_bore_burst');
    const fireAtBoundary = (heat: number, maxHeat: number, coldThreshold: number, hotThreshold: number) => {
      const state = createSimState(5502, {
        turretSpec: {
          ...DEFAULT_TURRET_SPEC,
          spreadRad: 0,
          damage: 100,
          critChance: 0,
          projectileSpeed: 1200,
          maxHeat,
          heatPerShot: 0,
          coolRate: 0,
        },
        tideProvider: makeCustomTideProvider(
          { ...ARMORED_ASHER_SPEC, maxHp: 5000, maxShield: 0, armor: 0, speed: 0 },
          { count: 1, startDelayTicks: 0, spawnIntervalTicks: 1, laneX: [270] },
        ),
      });
      expect(applyUpgradeCard(state, 'chassis-cold-bore-chamber')).toBe(true);
      state.cardMods.coldBoreColdThreshold = coldThreshold;
      state.cardMods.coldBoreHotThreshold = hotThreshold;
      stepSim(state, { aimX: 270, aimY: 200, holdFire: false });
      state.ashers[0]!.x = 270;
      state.ashers[0]!.y = 440;
      state.turret.heat = heat;
      state.turret.fireCooldown = 0;
      state.turret.overheated = false;
      let hit: HitEvent | undefined;
      for (let t = 0; t < 40 && !hit; t += 1) {
        const evs = stepSim(state, { aimX: 270, aimY: 200, holdFire: t === 0 });
        hit = evs.find((e): e is HitEvent => e.type === 'hit');
      }
      expect(hit).toBeDefined();
      return hit!.damage;
    };

    // Exact hotThreshold boundary at IEEE-754 non-exact ratio (55 / 100) * 100 = 55.00000000000001:
    // MUST stay neutral (1.0x = 100), NOT falsely trigger hotDamageMultiplier!
    expect(fireAtBoundary(55, 100, 28, 55)).toBeCloseTo(100, 3);
    // Strictly above hotThreshold (55.01 > 55 + 1e-6): MUST trigger hot penalty!
    expect(fireAtBoundary(55.01, 100, 28, 55)).toBeCloseTo(100 * eff.hotDamageMultiplier, 3);

    // Symmetric coldThreshold boundary at IEEE-754 non-exact ratio (28 / 100) * 100 = 28.000000000000004:
    // MUST grant cold bonus (<= 28 + 1e-6), while 28.01 drops to neutral (1.0x)!
    expect(fireAtBoundary(28, 100, 28, 55)).toBeCloseTo(100 * eff.coldDamageMultiplier, 3);
    expect(fireAtBoundary(28.01, 100, 28, 55)).toBeCloseTo(100, 3);
  });

  it('executes ballistics-shrapnel-deathburst (碎壳殉爆): healthy >60% direct penalty (bypassed by ricochet), 30% maxHp AoE with 45% shred, strict 2-layer chain cap, and kill-vent synergy', () => {
    const eff = getCardEffect('ballistics-shrapnel-deathburst', 'corpse_shrapnel_burst');
    const worldRadius = eff.radius * ROAD_TO_WORLD_SCALE; // 73.5 px

    // 1. Direct hit vs healthy (>60% HP) deals 0.80x; wounded (<=60% HP) deals 1.0x; ricochet bypasses penalty
    const openingState = createSimState(9811, {
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        spreadRad: 0,
        damage: 100,
        critChance: 0,
        projectileSpeed: 2400,
      },
      tideProvider: makeCustomTideProvider(
        { ...DEFAULT_ASHER_SPEC, maxHp: 500, armor: 0, speed: 0 },
        { count: 1, startDelayTicks: 0, laneX: [TURRET_X] },
      ),
    });
    expect(applyUpgradeCard(openingState, 'ballistics-shrapnel-deathburst')).toBe(true);
    stepSim(openingState, { aimX: TURRET_X, aimY: 400, holdFire: false });
    const target = openingState.ashers[0]!;
    target.y = 400;

    // Healthy (500 / 500 = 100% > 60%) -> 80 dmg
    let healthyHit: HitEvent | undefined;
    for (let t = 0; t < 20 && !healthyHit; t += 1) {
      const evs = stepSim(openingState, { aimX: TURRET_X, aimY: 400, holdFire: t === 0 });
      healthyHit = evs.find((e): e is HitEvent => e.type === 'hit');
    }
    expect(healthyHit?.damage).toBeCloseTo(100 * eff.healthyTargetDamageMultiplier, 3);

    // Wounded at exact 60% boundary (300 / 500 = 0.60, NOT > 0.60) -> full 100 dmg
    target.hp = 300;
    openingState.turret.fireCooldown = 0;
    let boundaryHit: HitEvent | undefined;
    for (let t = 0; t < 20 && !boundaryHit; t += 1) {
      const evs = stepSim(openingState, { aimX: TURRET_X, aimY: 400, holdFire: t === 0 });
      boundaryHit = evs.find((e): e is HitEvent => e.type === 'hit');
    }
    expect(boundaryHit?.damage).toBeCloseTo(100, 3);

    // Ricochet bounced hit against 100% HP neighbor MUST bypass healthy-target penalty
    const ricoShrapnelState = createSimState(9812, {
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        spreadRad: 0,
        damage: 100,
        critChance: 0,
        projectileSpeed: 960,
      },
      tideProvider: makeCustomTideProvider(
        { ...DEFAULT_ASHER_SPEC, maxHp: 500, armor: 0, speed: 0 },
        { count: 2, startDelayTicks: 0, spawnIntervalTicks: 1, laneX: [270, 330] },
      ),
    });
    expect(applyUpgradeCard(ricoShrapnelState, 'ballistics-shrapnel-deathburst')).toBe(true);
    expect(applyUpgradeCard(ricoShrapnelState, 'ballistics-ricochet-edge')).toBe(true);
    stepSim(ricoShrapnelState, { aimX: 270, aimY: 400, holdFire: false });
    stepSim(ricoShrapnelState, { aimX: 270, aimY: 400, holdFire: false });
    ricoShrapnelState.ashers[0]!.x = 270;
    ricoShrapnelState.ashers[0]!.y = 440;
    ricoShrapnelState.ashers[1]!.x = 330;
    ricoShrapnelState.ashers[1]!.y = 440;

    const ricoEff = getCardEffect('ballistics-ricochet-edge', 'ricochet_on_hit');
    const rsHits: HitEvent[] = [];
    for (let t = 0; t < 60; t += 1) {
      const evs = stepSim(ricoShrapnelState, { aimX: 270, aimY: 440, holdFire: t === 0 });
      for (const ev of evs) {
        if (ev.type === 'hit') {
          rsHits.push(ev);
        }
      }
    }
    expect(rsHits.length).toBe(2);
    // Direct hit pays BOTH ricochet direct mult AND healthy penalty
    expect(rsHits[0]!.damage).toBeCloseTo(
      100 * ricoEff.directDamageMultiplier * eff.healthyTargetDamageMultiplier,
      3,
    );
    // Bounced hit pays ZERO healthy penalty (full 1.12x)
    expect(rsHits[1]!.damage).toBeCloseTo(100 * ricoEff.bouncedDamageMultiplier, 3);

    // 2. Chain detonation cap = 2 layers, armored shred 45%, out-of-range untouched, + kill-vent synergy
    const chainState = createSimState(9813, {
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        spreadRad: 0,
        damage: 100,
        critChance: 0,
        projectileSpeed: 2400,
        heatPerShot: 10,
      },
      tideProvider: () => ({
        tide: 1,
        name: '殉爆链测试第 1 潮',
        isBossTide: false,
        intermissionTicks: 60,
        groups: [
          {
            spec: { ...DEFAULT_ASHER_SPEC, id: 'chain_a', maxHp: 200, armor: 0, speed: 0 },
            count: 1,
            spawnIntervalTicks: 1,
            startDelayTicks: 0,
            laneX: [270],
          },
          {
            spec: { ...DEFAULT_ASHER_SPEC, id: 'chain_b', maxHp: 200, armor: 0, speed: 0 },
            count: 1,
            spawnIntervalTicks: 1,
            startDelayTicks: 0,
            laneX: [270],
          },
          {
            spec: { ...DEFAULT_ASHER_SPEC, id: 'chain_c', maxHp: 200, armor: 0, speed: 0 },
            count: 1,
            spawnIntervalTicks: 1,
            startDelayTicks: 0,
            laneX: [270],
          },
          {
            spec: { ...DEFAULT_ASHER_SPEC, id: 'chain_d_stopped', maxHp: 200, armor: 0, speed: 0 },
            count: 1,
            spawnIntervalTicks: 1,
            startDelayTicks: 0,
            laneX: [270],
          },
          {
            spec: { ...ARMORED_ASHER_SPEC, id: 'near_armored', maxHp: 500, maxShield: 0, armor: 100, speed: 0 },
            count: 1,
            spawnIntervalTicks: 1,
            startDelayTicks: 0,
            laneX: [270],
          },
          {
            spec: { ...DEFAULT_ASHER_SPEC, id: 'far_safe', maxHp: 200, armor: 0, speed: 0 },
            count: 1,
            spawnIntervalTicks: 1,
            startDelayTicks: 0,
            laneX: [435],
          },
        ],
      }),
    });
    expect(applyUpgradeCard(chainState, 'ballistics-shrapnel-deathburst')).toBe(true);
    expect(applyUpgradeCard(chainState, 'chassis-kill-vent')).toBe(true);

    stepSim(chainState, { aimX: 270, aimY: 440, holdFire: false });
    const a = chainState.ashers.find((e) => e.kind === 'chain_a')!;
    const b = chainState.ashers.find((e) => e.kind === 'chain_b')!;
    const c = chainState.ashers.find((e) => e.kind === 'chain_c')!;
    const d = chainState.ashers.find((e) => e.kind === 'chain_d_stopped')!;
    const nearArmored = chainState.ashers.find((e) => e.kind === 'near_armored')!;
    const farSafe = chainState.ashers.find((e) => e.kind === 'far_safe')!;

    // Place A -> B -> C -> D horizontally at 0.72 * surface-to-surface reach (<= reach per hop, > reach for 2 hops)
    const chainReach = worldRadius + a.radius + b.radius;
    const hop = Math.max(8, Math.floor(chainReach * 0.72));
    const armoredReach = worldRadius + a.radius + nearArmored.radius;
    const shrapnelDmg = 200 * eff.maxHpDamageRatio;
    const lethalHp = Math.max(1, Math.floor(shrapnelDmg - 2));
    a.x = 120;
    a.y = 440;
    a.hp = 50; // killed by direct shot
    b.x = 120 + hop;
    b.y = 440;
    b.hp = lethalHp; // killed by A's layer-1 blast
    c.x = 120 + hop * 2;
    c.y = 440;
    c.hp = lethalHp; // killed by B's layer-2 blast
    d.x = 120 + hop * 3;
    d.y = 440;
    d.hp = lethalHp; // MUST SURVIVE: C is depth 2, cannot trigger layer 3!
    nearArmored.x = 120;
    nearArmored.y = 440 - Math.max(8, Math.floor(armoredReach * 0.85)); // within surface-to-surface reach of A ONLY
    farSafe.x = 435;
    farSafe.y = 440; // way beyond reach
    expect(Math.hypot(nearArmored.x - a.x, nearArmored.y - a.y)).toBeLessThanOrEqual(armoredReach);
    expect(Math.hypot(nearArmored.x - b.x, nearArmored.y - b.y)).toBeGreaterThan(armoredReach);

    chainState.turret.heat = 50;
    const kills: KillEvent[] = [];
    for (let t = 0; t < 40; t += 1) {
      const evs = stepSim(chainState, { aimX: a.x, aimY: a.y, holdFire: t === 0 });
      for (const ev of evs) {
        if (ev.type === 'kill') {
          kills.push(ev);
        }
      }
    }

    expect(kills.map((k) => k.kind)).toEqual(['chain_a', 'chain_b', 'chain_c']);
    expect(d.hp).toBe(lethalHp); // Depth cap enforced!
    expect(farSafe.hp).toBe(200);
    // Armored neighbor took raw shrapnel damage with eff.armorShred
    const expectedArmoredDmg =
      200 *
      eff.maxHpDamageRatio *
      (ARMOR_MITIGATION_SCALE / (ARMOR_MITIGATION_SCALE + 100 * (1 - eff.armorShred)));
    expect(nearArmored.hp).toBeCloseTo(500 - expectedArmoredDmg, 3);
    // All 3 kills triggered kill-vent (1 shot added +10 heat, passive cooled ~5.12 over 40 ticks, 3 kills vented 3*killHeatRefund = 7.5 -> <= 48.5; 2 kills alone would leave ~49.88)
    expect(chainState.turret.heat).toBeLessThan(48.5);
  });

  it('executes survival-recoil-bulwark (静默自修): exact 1.0s hold-fire delay boundary, 4 HP/s repair, reset guards, and zero tide-clear repair', () => {
    const eff = getCardEffect('survival-recoil-bulwark', 'hold_fire_field_repair');
    const delayTicks = Math.round(eff.holdDelaySec * TICK_RATE); // 60 ticks

    const state = createSimState(9821, {
      totalTides: 2,
      maxHp: 100,
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        spreadRad: 0,
        damage: 100,
        critChance: 0,
        maxHeat: 100,
        overheatCoolRate: 46,
        overheatUnlockRatio: 0.25,
      },
      tideProvider: makeCustomTideProvider(
        { ...DEFAULT_ASHER_SPEC, maxHp: 50, speed: 0, radius: 17 },
        { count: 1, startDelayTicks: 0, laneX: [TURRET_X], intermissionTicks: 0 },
      ),
    });
    expect(applyUpgradeCard(state, 'survival-recoil-bulwark')).toBe(true);
    expect(state.cardMods.tideRepairMultiplier).toBeCloseTo(eff.tideRepairMultiplier, 4);

    // Spawn enemy above TOP_ENGAGE_Y first -> MUST NOT accumulate hold ticks before enemy is engageable!
    state.hp = 60;
    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(state.ashers.length).toBe(1);
    const enemy = state.ashers[0]!;
    enemy.y = TOP_ENGAGE_Y - enemy.radius - 5; // above engage line
    for (let t = 0; t < 80; t += 1) {
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    }
    expect(state.cardMods.fieldRepairHoldTicks).toBe(0);
    expect(state.hp).toBe(60);

    // Move enemy into engageable corridor: BEFORE firing or taking hull damage, opener idle guard blocks AFK healing!
    enemy.y = 400;
    for (let t = 0; t < delayTicks; t += 1) {
      stepSim(state, { aimX: TURRET_X, aimY: 400, holdFire: false });
    }
    expect(state.cardMods.fieldRepairHoldTicks).toBe(0);
    expect(state.hp).toBe(60);

    // Fire 1 off-lane shot to engage in Tide 1, finish reload cooldown, then hold fire for exact delayTicks: ZERO early heal on tick delayTicks!
    stepSim(state, { aimX: 105, aimY: 400, holdFire: true });
    expect(state.tideState.hasFiredInTide).toBe(true);
    state.turret.fireCooldown = 0;
    for (let t = 0; t < delayTicks; t += 1) {
      stepSim(state, { aimX: TURRET_X, aimY: 400, holdFire: false });
    }
    expect(state.cardMods.fieldRepairHoldTicks).toBe(delayTicks);
    expect(state.hp).toBe(60);

    // Next 60 ticks (1.0s of active welding) repairs exact 4.0 HP!
    for (let t = 0; t < TICK_RATE; t += 1) {
      stepSim(state, { aimX: TURRET_X, aimY: 400, holdFire: false });
    }
    expect(state.cardMods.fieldRepairHoldTicks).toBe(delayTicks + TICK_RATE);
    expect(state.hp).toBeCloseTo(60 + eff.repairPerSec, 4);

    // Overheat resets hold timer (even on exact unlock tick!)
    state.turret.overheated = true;
    state.turret.heat = 25; // unlocks during this tick
    stepSim(state, { aimX: TURRET_X, aimY: 400, holdFire: false });
    expect(state.turret.overheated).toBe(false);
    expect(state.cardMods.fieldRepairHoldTicks).toBe(0);

    // Firing resets hold timer immediately
    for (let t = 0; t < 30; t += 1) {
      stepSim(state, { aimX: TURRET_X, aimY: 400, holdFire: false });
    }
    expect(state.cardMods.fieldRepairHoldTicks).toBe(30);
    stepSim(state, { aimX: 105, aimY: 400, holdFire: true }); // misses center enemy, resets hold timer
    expect(state.cardMods.fieldRepairHoldTicks).toBe(0);

    // Clamps at maxHp and never overflows
    state.hp = 99;
    for (let t = 0; t < delayTicks + TICK_RATE; t += 1) {
      stepSim(state, { aimX: TURRET_X, aimY: 400, holdFire: false });
    }
    expect(state.hp).toBe(100);

    // Tradeoff: clearing Tide 1 applies reduced tideRepairMultiplier (0.25x -> +4 HP instead of +15 HP)
    state.hp = 50;
    const expectedClearRepair = Math.round(DEFAULT_TIDE_CLEAR_REPAIR * eff.tideRepairMultiplier);
    advanceUntilPhase(state, 'upgrade', 200, { aimX: TURRET_X, aimY: 400, holdFire: true });
    expect(state.phase).toBe('upgrade');
    expect(state.hp).toBe(50 + expectedClearRepair);

    // Emergency tuning-hull-patch STILL works at full instantRepair (unaffected by tideRepairMultiplier!)
    const patchEff = getTuningEffect('tuning-hull-patch', 'hull_repair');
    expect(applyFieldTuning(state, 'tuning-hull-patch')).toBe(true);
    expect(state.hp).toBe(50 + expectedClearRepair + patchEff.instantRepair);
  });

  it('executes tide-glass-bounty (薄壳死斗): scales enemy HP/shield 0.82x, enemy speed 1.18x, and breach damage 1.85x (stacking with tide-blood-surge)', () => {
    const glassEff = getCardEffect('tide-glass-bounty', 'mutual_fragility_pact');
    const wagerEff = getCardEffect('tide-blood-surge', 'tide_rush_wager');

    const state = createSimState(9831, {
      totalTides: 3,
      maxHp: 200,
      tideProvider: () => ({
        tide: 2,
        name: '薄壳测试潮',
        isBossTide: false,
        intermissionTicks: 0,
        groups: [
          {
            spec: {
              ...ARMORED_ASHER_SPEC,
              id: 'glass_armored',
              maxHp: 200,
              maxShield: 100,
              speed: 100,
              contactDamage: 20,
            },
            count: 1,
            spawnIntervalTicks: 1,
            startDelayTicks: 0,
            laneX: [TURRET_X],
          },
          {
            spec: { ...makeWardenSpec(5), id: 'glass_boss' },
            count: 1,
            spawnIntervalTicks: 1,
            startDelayTicks: 0,
            laneX: [188],
          },
          {
            spec: { ...DEFAULT_ASHER_SPEC, id: 'glass_anchor', maxHp: 200, speed: 0 },
            count: 1,
            spawnIntervalTicks: 1,
            startDelayTicks: 0,
            laneX: [435],
          },
        ],
      }),
    });

    // Apply before advancing into Tide 2 so spawn scaling applies to Tide 2 spawns
    expect(applyUpgradeCard(state, 'tide-glass-bounty')).toBe(true);
    state.ashers = [];
    state.tideState.pendingSpawns = [];
    advanceUntilPhase(state, 'upgrade', 10, { aimX: TURRET_X, aimY: 200, holdFire: false });
    // Pick a non-enemy-scaling card to start Tide 2
    const safeIdx = state.upgradeChoices.findIndex(
      (c) => c.id !== 'tide-blood-surge' && c.id !== 'tide-glass-bounty',
    );
    expect(safeIdx).toBeGreaterThanOrEqual(0);
    stepSim(state, { aimX: TURRET_X, aimY: 200, selectedCardIndex: safeIdx });

    // Spawn Tide 2 armored + boss without firing
    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const armored = state.ashers.find((a) => a.kind === 'glass_armored')!;
    const boss = state.ashers.find((a) => a.kind === 'glass_boss')!;
    expect(armored).toBeDefined();
    expect(boss).toBeDefined();

    // Payoff: 0.82x HP & shield on both regular armored and Tidebringer boss
    expect(armored.maxHp).toBe(Math.round(200 * glassEff.enemyHpMultiplier));
    expect(armored.maxShield).toBe(Math.round(100 * glassEff.enemyHpMultiplier));
    const baseBoss = makeWardenSpec(5);
    expect(boss.maxHp).toBe(Math.round(baseBoss.maxHp * glassEff.enemyHpMultiplier));
    expect(boss.maxShield).toBe(Math.round(baseBoss.maxShield * glassEff.enemyHpMultiplier));

    // Tradeoff #1: 1.18x movement speed
    expect(armored.speed).toBeCloseTo(100 * glassEff.enemySpeedMultiplier, 3);
    expect(armored.vy).toBeCloseTo(100 * glassEff.enemySpeedMultiplier, 3);

    // Tradeoff #2: 1.85x breach damage
    armored.y = DEFENSE_LINE_Y - 0.1;
    const hpBefore = state.hp;
    const breachEvs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const breach = breachEvs.find((e): e is TurretHitEvent => e.type === 'turret_hit');
    expect(breach).toBeDefined();
    const expectedGlassBreach = Number((20 * glassEff.incomingDamageMultiplier).toFixed(2));
    expect(breach!.damage).toBe(expectedGlassBreach);
    expect(state.hp).toBe(Number((hpBefore - expectedGlassBreach).toFixed(2)));

    // Stacking with tide-blood-surge multiplies breach damage with 2dp precision and speed
    expect(applyUpgradeCard(state, 'tide-blood-surge')).toBe(true);
    boss.y = DEFENSE_LINE_Y - 0.1;
    const hpBeforeBossBreach = state.hp;
    const stackedEvs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const bossBreach = stackedEvs.find((e): e is TurretHitEvent => e.type === 'turret_hit');
    expect(bossBreach).toBeDefined();
    const expectedStacked = Number(
      (
        boss.contactDamage *
        wagerEff.breachDamageTakenMultiplier *
        glassEff.incomingDamageMultiplier
      ).toFixed(2),
    );
    const expectedHpAfterBossBreach = Math.max(
      0,
      Number((hpBeforeBossBreach - expectedStacked).toFixed(2)),
    );
    expect(bossBreach!.damage).toBe(expectedStacked);
    expect(bossBreach!.remainingHp).toBe(expectedHpAfterBossBreach);
    expect(state.hp).toBe(expectedHpAfterBossBreach);
  });

  it('maintains 100% deterministic tick-by-tick hashes and JSON/structuredClone parity with all 4 newly wired rule cards + capped field tunings active', () => {
    const provider = makeCustomTideProvider(
      { ...ARMORED_ASHER_SPEC, maxHp: 90, maxShield: 30, armor: 20, speed: 68, contactDamage: 12 },
      {
        count: 4,
        startDelayTicks: 1,
        spawnIntervalTicks: 6,
        laneX: [HIGHWAY_LANES[2]!, HIGHWAY_LANES[2]!, HIGHWAY_LANES[3]!, HIGHWAY_LANES[1]!],
        intermissionTicks: 12,
      },
    );

    const runScenario = (seed: number): { readonly hashes: string[]; readonly finalState: SimState } => {
      const state = createSimState(seed, {
        totalTides: 3,
        maxHp: 200,
        turretSpec: {
          ...DEFAULT_TURRET_SPEC,
          spreadRad: 0.02,
          damage: 32,
          heatPerShot: 12,
          maxHeat: 100,
        },
        tideProvider: provider,
      });
      expect(applyUpgradeCard(state, 'chassis-cold-bore-chamber')).toBe(true);
      expect(applyUpgradeCard(state, 'ballistics-shrapnel-deathburst')).toBe(true);
      expect(applyUpgradeCard(state, 'survival-recoil-bulwark')).toBe(true);
      expect(applyUpgradeCard(state, 'tide-glass-bounty')).toBe(true);
      expect(applyFieldTuning(state, 'tuning-barrel-rifling')).toBe(true);
      expect(applyFieldTuning(state, 'tuning-cooling-fins')).toBe(true);

      const hashes: string[] = [hashSimState(state)];
      for (let t = 0; t < 2400 && state.phase !== 'victory' && state.phase !== 'defeat'; t += 1) {
        let input: SimInput;
        if (state.phase === 'upgrade') {
          input = {
            aimX: TURRET_X,
            aimY: 200,
            holdFire: false,
            selectedCardIndex: t % state.upgradeChoices.length,
          };
        } else {
          // Deliberate hold-fire rhythm (pause 80 ticks every 140 ticks) to exercise cold-bore + field-repair!
          const holdFire = t % 140 < 60;
          const engageable = state.ashers
            .filter((a) => a.y + a.radius > TOP_ENGAGE_Y)
            .sort((a, b) => b.y - a.y);
          input =
            engageable.length > 0
              ? { aimX: engageable[0]!.x, aimY: engageable[0]!.y, holdFire }
              : { aimX: TURRET_X, aimY: 200, holdFire: false };
        }
        stepSim(state, input);
        hashes.push(hashSimState(state));
      }
      return { hashes, finalState: state };
    };

    const runA = runScenario(9841);
    const runB = runScenario(9841);
    expect(runA.hashes).toEqual(runB.hashes);
    expect(runA.finalState.kills).toBeGreaterThan(0);

    // structuredClone & JSON round-trip mid-run produce identical hashes
    const cloneHash = hashSimState(structuredClone(runA.finalState));
    const jsonHash = hashSimState(JSON.parse(JSON.stringify(runA.finalState)) as SimState);
    expect(cloneHash).toBe(hashSimState(runA.finalState));
    expect(jsonHash).toBe(hashSimState(runA.finalState));
  });

  it('[review P1] triggerOverheatBlast prunes shrapnel-killed corpses and shrapnel-transitioned bosses from knockbackCandidates', () => {
    const blastEff = getCardEffect('chassis-overheat-blast', 'overheat_blast');
    const shrapnelEff = getCardEffect('ballistics-shrapnel-deathburst', 'corpse_shrapnel_burst');
    const provider = makeCustomTideProvider(DEFAULT_ASHER_SPEC, {
      count: 1,
      startDelayTicks: 9999,
      spawnIntervalTicks: 9999,
      laneX: [HIGHWAY_LANES[2]!],
    });

    // Case 1: Target A (id 101) survives blast, Target B (id 102) dies to blast and B's shrapnel kills A.
    // Living Target C (id 103) behind A must be knocked straight back without deflecting off dead corpse A.
    const stateA = createSimState(7101, {
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        damage: 1,
        spreadRad: 0,
        heatPerShot: 100,
        maxHeat: 100,
      },
      tideProvider: provider,
    });
    expect(applyUpgradeCard(stateA, 'chassis-overheat-blast')).toBe(true);
    expect(applyUpgradeCard(stateA, 'ballistics-shrapnel-deathburst')).toBe(true);

    const blastWorldKb = blastEff.knockback * ROAD_TO_WORLD_SCALE;
    // Place A at y = 700, C at y = 700 + 28 (so C's targetY = 728 - blastWorldKb would collide with A's targetY = 700 - blastWorldKb if A weren't pruned)
    // Wait: make C start slightly lower so C's targetY lands right on A's knocked-back Y!
    const yA = 700;
    const yC = 708;
    const expectedShrapnel = (blastEff.damage - 5) * shrapnelEff.maxHpDamageRatio;
    expect(expectedShrapnel).toBeGreaterThan(10);

    stateA.ashers.push(
      {
        id: 101,
        kind: 'standard',
        name: '爬行灰者',
        archetype: 'crawler',
        hardness: 0,
        x: HIGHWAY_LANES[2]!,
        y: yA,
        vx: 0,
        vy: 0,
        radius: 14,
        hp: blastEff.damage + Math.floor(expectedShrapnel * 0.5),
        maxHp: blastEff.damage + Math.floor(expectedShrapnel * 0.5),
        shield: 0,
        maxShield: 0,
        armor: 0,
        speed: 0,
        contactDamage: 10,
        reward: 10,
        isBoss: false,
        formIndex: 1,
        kbResist: 0,
        hitFlashMs: 0,
      },
      {
        id: 102,
        kind: 'standard',
        name: '爬行灰者',
        archetype: 'crawler',
        hardness: 0,
        x: HIGHWAY_LANES[2]! + 20,
        y: yA,
        vx: 0,
        vy: 0,
        radius: 14,
        hp: blastEff.damage - 5,
        maxHp: blastEff.damage - 5,
        shield: 0,
        maxShield: 0,
        armor: 0,
        speed: 0,
        contactDamage: 10,
        reward: 10,
        isBoss: false,
        formIndex: 1,
        kbResist: 0,
        hitFlashMs: 0,
      },
      {
        id: 103,
        kind: 'armored',
        name: '重甲灰者',
        archetype: ARMORED_ASHER_SPEC.archetype,
        hardness: 0,
        x: HIGHWAY_LANES[2]!,
        y: yC,
        vx: 0,
        vy: 0,
        radius: 14,
        hp: blastEff.damage + 500,
        maxHp: blastEff.damage + 500,
        shield: 0,
        maxShield: 0,
        armor: 0,
        speed: 0,
        contactDamage: 10,
        reward: 10,
        isBoss: false,
        formIndex: 1,
        kbResist: 0,
        hitFlashMs: 0,
      },
    );
    // Aim away to left edge so projectile misses all three while shot triggers overheat blast
    stepSim(stateA, { aimX: 40, aimY: 120, holdFire: true });
    // Target A (101) and Target B (102) must both be dead; Target C (103) must stay on HIGHWAY_LANES[2] (NOT laterally deflected by dead corpse A)
    expect(stateA.ashers.map((a) => a.id)).toEqual([103]);
    const survivorC = stateA.ashers[0]!;
    expect(survivorC.x).toBeCloseTo(HIGHWAY_LANES[2]!, 5);
    expect(survivorC.y).toBeCloseTo(Math.max(TOP_ENGAGE_Y + survivorC.radius, yC - blastWorldKb), 5);

    // Case 2: Tidebringer Boss A (id 201) survives blast just above Phase-2 threshold (0.65 * maxHp),
    // Target B (id 202) dies to blast and B's shrapnel drops Boss A into phaseTransitionTicks > 0.
    // Boss A must NOT be knocked back during phase-transition stagger!
    const stateB = createSimState(7102, {
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        damage: 1,
        spreadRad: 0,
        heatPerShot: 100,
        maxHeat: 100,
      },
      tideProvider: provider,
    });
    expect(applyUpgradeCard(stateB, 'chassis-overheat-blast')).toBe(true);
    expect(applyUpgradeCard(stateB, 'ballistics-shrapnel-deathburst')).toBe(true);

    const bossSpec = makeWardenSpec(5);
    const bossMaxHp = bossSpec.maxHp;
    const phase2ThresholdHp = bossMaxHp * 0.65;
    const bossInitialY = 720;
    const bossInitialX = HIGHWAY_LANES[2]!;
    // After taking blastEff.damage (0 armor on test boss so exact), boss sits just 5 HP above phase-2 threshold;
    // then B's shrapnel deals expectedShrapnel (> 10) dropping boss below phase-2 threshold!
    const bossStartHp = Math.ceil(phase2ThresholdHp) + blastEff.damage + 5;
    stateB.ashers.push(
      {
        id: 201,
        kind: 'warden',
        name: bossSpec.name,
        archetype: bossSpec.archetype,
        hardness: bossSpec.hardness ?? 0,
        tidebringerId: bossSpec.tidebringerId,
        x: bossInitialX,
        y: bossInitialY,
        vx: 0,
        vy: 0,
        radius: bossSpec.radius,
        hp: bossStartHp,
        maxHp: bossMaxHp,
        shield: 0,
        maxShield: 0,
        armor: 0,
        speed: bossSpec.speed,
        contactDamage: bossSpec.contactDamage,
        reward: bossSpec.reward,
        isBoss: true,
        formIndex: 1,
        kbResist: 0, // intentionally 0 so knockback WOULD move boss if not pruned!
        phaseTransitionTicks: 0,
        hitFlashMs: 0,
      },
      {
        id: 202,
        kind: 'standard',
        name: '爬行灰者',
        archetype: 'crawler',
        hardness: 0,
        x: bossInitialX + Math.min(25, Math.floor(stateB.cardMods.corpseShrapnelRadius * ROAD_TO_WORLD_SCALE - 2)),
        y: bossInitialY,
        vx: 0,
        vy: 0,
        radius: 14,
        hp: blastEff.damage - 5,
        maxHp: blastEff.damage - 5,
        shield: 0,
        maxShield: 0,
        armor: 0,
        speed: 0,
        contactDamage: 10,
        reward: 10,
        isBoss: false,
        formIndex: 1,
        kbResist: 0,
        hitFlashMs: 0,
      },
    );

    stepSim(stateB, { aimX: 40, aimY: 120, holdFire: true });
    const bossAfter = stateB.ashers.find((a) => a.id === 201)!;
    expect(bossAfter).toBeDefined();
    expect(bossAfter.formIndex).toBe(2);
    expect(bossAfter.phaseTransitionTicks).toBeGreaterThan(0);
    expect(bossAfter.y).toBe(bossInitialY);
    expect(bossAfter.x).toBe(bossInitialX);
  });

  it('[review P2] field_repair_hold ignores phase-transitioning bosses and resets on heat_flare forced overheat even on same-tick unlock', () => {
    const provider = makeCustomTideProvider(DEFAULT_ASHER_SPEC, {
      count: 1,
      startDelayTicks: 9999,
      spawnIntervalTicks: 9999,
      laneX: [HIGHWAY_LANES[2]!],
    });
    const bossSpec = makeWardenSpec(5);

    // P2-A: sole asher on screen is a phase-transitioning boss -> fieldRepairHoldTicks must remain 0 & HP must not heal
    const stateA = createSimState(7201, {
      maxHp: 100,
      tideProvider: provider,
    });
    expect(applyUpgradeCard(stateA, 'survival-recoil-bulwark')).toBe(true);
    stateA.hp = 60;
    stateA.cardMods.fieldRepairHoldTicks = 45;
    stateA.ashers.push({
      id: 301,
      kind: 'warden',
      name: bossSpec.name,
      archetype: bossSpec.archetype,
      hardness: bossSpec.hardness ?? 0,
      tidebringerId: bossSpec.tidebringerId,
      x: HIGHWAY_LANES[2]!,
      y: 400,
      vx: 0,
      vy: 0,
      radius: bossSpec.radius,
      hp: 500,
      maxHp: bossSpec.maxHp,
      shield: 0,
      maxShield: 0,
      armor: 0,
      speed: bossSpec.speed,
      contactDamage: bossSpec.contactDamage,
      reward: bossSpec.reward,
      isBoss: true,
      formIndex: 3,
      phaseTransitionTicks: 30,
      hitFlashMs: 0,
    });
    stepSim(stateA, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(stateA.cardMods.fieldRepairHoldTicks).toBe(0);
    expect(stateA.hp).toBe(60);

    // P2-B: Boss heat_flare forces overheat, triggerOverheatBlast + chassis-kill-vent kills fodder and unlocks overheat on the SAME tick -> fieldRepairHoldTicks must be reset to 0!
    const stateB = createSimState(7202, {
      maxHp: 100,
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        maxHeat: 100,
        overheatUnlockRatio: 0.91,
      },
      tideProvider: provider,
    });
    expect(applyUpgradeCard(stateB, 'survival-recoil-bulwark')).toBe(true);
    expect(applyUpgradeCard(stateB, 'chassis-overheat-blast')).toBe(true);
    expect(applyUpgradeCard(stateB, 'chassis-kill-vent')).toBe(true);
    // Keep extra lock within the 14/s leaky-bucket budget so same-tick enter+exit unlock still fires legally
    stateB.cardMods.overheatExtraLockSec = 0.08;
    stateB.hp = 60;
    stateB.turret.heat = 95;
    stateB.cardMods.fieldRepairHoldTicks = 50;

    // Form 2 Ironspine Warden with heat_flare telegraph completing on this tick!
    stateB.ashers.push({
      id: 401,
      kind: 'warden',
      name: bossSpec.name,
      archetype: bossSpec.archetype,
      hardness: bossSpec.hardness ?? 0,
      tidebringerId: bossSpec.tidebringerId,
      x: HIGHWAY_LANES[2]!,
      y: 350,
      vx: 0,
      vy: 0,
      radius: bossSpec.radius,
      hp: 400,
      maxHp: bossSpec.maxHp,
      shield: 0,
      maxShield: 0,
      armor: 0,
      speed: bossSpec.speed,
      contactDamage: bossSpec.contactDamage,
      reward: bossSpec.reward,
      isBoss: true,
      formIndex: 2,
      phaseTransitionTicks: 0,
      telegraphKind: 'heat_flare',
      telegraphTicksLeft: 1,
      telegraphTotalTicks: 30,
      summonCooldownTicks: 999,
      hitFlashMs: 0,
    });
    // Fragile ashers inside overheat blast radius so blast kills them -> kill-vent drops heat & clears extra lock same tick!
    const blastEffP2 = getCardEffect('chassis-overheat-blast', 'overheat_blast');
    const ventEffP2 = getCardEffect('chassis-kill-vent', 'kill_heat_vent');
    const p2KillsNeeded = Math.max(
      4,
      Math.ceil(blastEffP2.extraLockSec / Math.max(0.01, ventEffP2.overheatLockCutSec)) + 2,
    );
    for (let k = 0; k < p2KillsNeeded; k += 1) {
      stateB.ashers.push({
        id: 410 + k,
        kind: 'standard',
        name: '爬行灰者',
        archetype: 'crawler',
        hardness: 0,
        x: HIGHWAY_LANES[k % HIGHWAY_LANES.length]!,
        y: 740,
        vx: 0,
        vy: 0,
        radius: 14,
        hp: 20,
        maxHp: 20,
        shield: 0,
        maxShield: 0,
        armor: 0,
        speed: 0,
        contactDamage: 10,
        reward: 10,
        isBoss: false,
        formIndex: 1,
        hitFlashMs: 0,
      });
    }

    const evs = stepSim(stateB, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const enteredOverheat = evs.some((e) => e.type === 'overheat' && e.entered);
    const exitedOverheat = evs.some((e) => e.type === 'overheat' && !e.entered);
    expect(enteredOverheat).toBe(true);
    // dev-sys 3b1e164: overheat_blast kills must NOT unlock overheat instantaneously, and fieldRepairHoldTicks resets to 0
    expect(exitedOverheat).toBe(false);
    expect(stateB.turret.overheated).toBe(true);
    expect(stateB.cardMods.fieldRepairHoldTicks).toBe(0);

    // [dev-sys 3b1e164] tide_rush_wager cleanClearMaxHullLossRatio (8% disciplined clear):
    // <= 8% maxHp hull loss STILL earns overdrive & 4 draft choices; > 8% revokes them!
    const wagerEff3b = getCardEffect('tide-blood-surge', 'tide_rush_wager');
    expect(wagerEff3b.cleanClearMaxHullLossRatio).toBeCloseTo(0.08, 4);
    const disciplinedState = createSimState(7310, {
      totalTides: 3,
      maxHp: 100,
      turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 100, spreadRad: 0, critChance: 0, projectileSpeed: 6000 },
      tideProvider: (tide) => ({
        tide,
        name: `纪律守潮测试第 ${tide} 潮`,
        isBossTide: false,
        intermissionTicks: 0,
        groups: [
          {
            spec: { ...DEFAULT_ASHER_SPEC, maxHp: 40, speed: 0, contactDamage: 5 },
            count: 1,
            startDelayTicks: 0,
            spawnIntervalTicks: 1,
            laneX: [TURRET_X],
          },
        ],
      }),
    });
    expect(applyUpgradeCard(disciplinedState, 'tide-blood-surge')).toBe(true);
    stepSim(disciplinedState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    // Simulate 1 light 8 HP hit (= 8% <= 8% cap) during Tide 1
    disciplinedState.hp = 92;
    disciplinedState.tideState.breachedInTide = 1;
    disciplinedState.tideState.hullLossInTide = 8;
    disciplinedState.ashers[0]!.y = 400;
    advanceUntilPhase(disciplinedState, 'upgrade', 40, { aimX: TURRET_X, aimY: 400, holdFire: true });
    expect(disciplinedState.phase).toBe('upgrade');
    expect(disciplinedState.cardMods.activeTideDamageBonus).toBeCloseTo(
      wagerEff3b.cleanClearNextTideDamageBonus,
      4,
    );
    expect(disciplinedState.upgradeChoices.length).toBe(4);

    // Select choice 0 to enter Tide 2, then take 9 HP hull loss (9% > 8% cap) -> revokes bonus!
    stepSim(disciplinedState, { aimX: TURRET_X, aimY: 200, holdFire: false, selectedCardIndex: 0 });
    stepSim(disciplinedState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    disciplinedState.hp = 83;
    disciplinedState.tideState.breachedInTide = 1;
    disciplinedState.tideState.hullLossInTide = 9;
    disciplinedState.ashers[0]!.y = 400;
    advanceUntilPhase(disciplinedState, 'upgrade', 40, { aimX: TURRET_X, aimY: 400, holdFire: true });
    expect(disciplinedState.phase).toBe('upgrade');
    expect(disciplinedState.cardMods.activeTideDamageBonus).toBe(0);
    expect(disciplinedState.cardMods.activeTideArmorShredBonus).toBe(0);
    expect(disciplinedState.upgradeChoices.length).toBe(3);

    // [CodeReviewer P2] Fail-closed edge guards:
    // (a) custom kill_heat_vent omitting maxLockCutRatio defaults to 0.5;
    // (b) breached tide with undefined/NaN hullLossInTide fails CLOSED (no false cleanClear);
    // (c) Infinity overheatCycleLockCutUsedSec fails CLOSED (no unbounded lock cut).
    const customVentCard: UpgradeCardDef = {
      ...UPGRADE_CARDS.find((c) => c.id === 'chassis-kill-vent')!,
      id: 'custom-vent-default-ratio',
      ruleHook: {
        ...UPGRADE_CARDS.find((c) => c.id === 'chassis-kill-vent')!.ruleHook,
        effects: [
          {
            kind: 'kill_heat_vent',
            heatRefund: 3,
            overheatLockCutSec: 0.2,
            passiveCoolMultiplier: 0.6,
          },
        ],
      },
    };
    const edgeState = createSimState(7311, {
      totalTides: 2,
      maxHp: 100,
      upgradeCards: [customVentCard, UPGRADE_CARDS.find((c) => c.id === 'tide-blood-surge')!],
      turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 100, spreadRad: 0, critChance: 0, projectileSpeed: 6000 },
      tideProvider: (tide) => ({
        tide,
        name: `边界失稳测试第 ${tide} 潮`,
        isBossTide: false,
        intermissionTicks: 0,
        groups: [
          {
            spec: { ...DEFAULT_ASHER_SPEC, maxHp: 40, speed: 0, contactDamage: 5 },
            count: 1,
            startDelayTicks: 0,
            spawnIntervalTicks: 1,
            laneX: [TURRET_X],
          },
        ],
      }),
    });
    expect(applyUpgradeCard(edgeState, 'custom-vent-default-ratio')).toBe(true);
    expect(edgeState.cardMods.killOverheatMaxLockCutRatio).toBeCloseTo(0.5, 4);
    expect(applyUpgradeCard(edgeState, 'tide-blood-surge')).toBe(true);
    stepSim(edgeState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    // Simulate legacy serialized breached tide with undefined hullLossInTide -> must FAIL CLOSED
    edgeState.tideState.breachedInTide = 1;
    delete edgeState.tideState.hullLossInTide;
    edgeState.ashers[0]!.y = 400;
    advanceUntilPhase(edgeState, 'upgrade', 40, { aimX: TURRET_X, aimY: 400, holdFire: true });
    expect(edgeState.phase).toBe('upgrade');
    expect(edgeState.cardMods.activeTideDamageBonus).toBe(0);
    expect(edgeState.cardMods.activeTideArmorShredBonus).toBe(0);
    expect(edgeState.upgradeChoices.length).toBeLessThanOrEqual(3);

    // (b) breached tide with NaN hullLossInTide must ALSO fail CLOSED (no cleanClear damage/armorShred bonus)
    const nanHullState = createSimState(7312, {
      totalTides: 2,
      maxHp: 100,
      upgradeCards: [customVentCard, UPGRADE_CARDS.find((c) => c.id === 'tide-blood-surge')!],
      turretSpec: { ...DEFAULT_TURRET_SPEC, damage: 100, spreadRad: 0, critChance: 0, projectileSpeed: 6000 },
      tideProvider: (tide) => ({
        tide,
        name: `NaN 破防测试第 ${tide} 潮`,
        isBossTide: false,
        intermissionTicks: 0,
        groups: [
          {
            spec: { ...DEFAULT_ASHER_SPEC, maxHp: 40, speed: 0, contactDamage: 5 },
            count: 1,
            startDelayTicks: 0,
            spawnIntervalTicks: 1,
            laneX: [TURRET_X],
          },
        ],
      }),
    });
    expect(applyUpgradeCard(nanHullState, 'tide-blood-surge')).toBe(true);
    stepSim(nanHullState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    nanHullState.tideState.breachedInTide = 1;
    nanHullState.tideState.hullLossInTide = Number.NaN;
    nanHullState.ashers[0]!.y = 400;
    advanceUntilPhase(nanHullState, 'upgrade', 40, { aimX: TURRET_X, aimY: 400, holdFire: true });
    expect(nanHullState.phase).toBe('upgrade');
    expect(nanHullState.cardMods.activeTideDamageBonus).toBe(0);
    expect(nanHullState.cardMods.activeTideArmorShredBonus).toBe(0);
    expect(nanHullState.upgradeChoices.length).toBeLessThanOrEqual(3);

    // (c) Infinity overheatCycleLockCutUsedSec must fail CLOSED: kills shave 0 extra lock (only passive 60 -> 59, heat unchanged)
    const infCutState = createSimState(7313, {
      totalTides: 2,
      maxHp: 100,
      upgradeCards: [customVentCard],
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        maxHeat: 100,
        overheatCoolRate: 46,
        overheatUnlockRatio: 0.25,
      },
      tideProvider: (tide) => ({
        tide,
        name: `无穷锁定削减守卫第 ${tide} 潮`,
        isBossTide: false,
        intermissionTicks: 0,
        groups: [
          {
            spec: { ...DEFAULT_ASHER_SPEC, maxHp: 500, speed: 0, contactDamage: 5 },
            count: 1,
            startDelayTicks: 0,
            spawnIntervalTicks: 1,
            laneX: [120],
          },
        ],
      }),
    });
    expect(applyUpgradeCard(infCutState, 'custom-vent-default-ratio')).toBe(true);
    stepSim(infCutState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    infCutState.ashers.push({
      id: 9101,
      kind: 'ash-mite',
      name: '脆皮灰螨',
      archetype: 'sprinter',
      x: TURRET_X,
      y: 740,
      vx: 0,
      vy: 0,
      radius: 12,
      hp: 10,
      maxHp: 10,
      shield: 0,
      maxShield: 0,
      armor: 0,
      hardness: 0,
      speed: 0,
      contactDamage: 5,
      reward: 5,
      isBoss: false,
      formIndex: 0,
      hitFlashMs: 0,
    });
    infCutState.projectiles.push({
      id: infCutState.nextEntityId++,
      weaponId: infCutState.turret.spec.id,
      x: TURRET_X,
      y: 760,
      prevX: TURRET_X,
      prevY: 760,
      vx: 0,
      vy: -6000,
      radius: 6,
      damage: 100,
      baseDamage: 100,
      isCrit: false,
      pierceLeft: 2,
      piercedCount: 0,
      bouncesLeft: 0,
      bouncedCount: 0,
      hitIds: [],
      lifeTicks: 0,
    });
    infCutState.turret.overheated = true;
    infCutState.turret.heat = 80;
    infCutState.turret.overheatExtraLockTicks = 60;
    infCutState.turret.overheatCycleInitialLockSec = 75 / 46 + 60 / TICK_RATE;
    infCutState.turret.overheatCycleLockCutUsedSec = Number.POSITIVE_INFINITY;
    stepSim(infCutState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(infCutState.kills).toBe(1);
    expect(infCutState.turret.overheated).toBe(true);
    expect(infCutState.turret.overheatExtraLockTicks).toBe(59);
    expect(infCutState.turret.heat).toBe(80);

    // Verify ee286f3 kill_heat_vent maxHeatRefundPerSec leaky-bucket cap under dense burst kills
    const capState = createSimState(7203, {
      maxHp: 100,
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        damage: 200,
        spreadRad: 0,
        pierce: 20,
        critChance: 0,
        projectileSpeed: 6000,
        coolRate: 0,
        maxHeat: 100,
        heatPerShot: 0,
      },
      tideProvider: provider,
    });
    expect(applyUpgradeCard(capState, 'chassis-kill-vent')).toBe(true);
    const refundCap = ventEffP2.maxHeatRefundPerSec ?? 14;
    capState.turret.heat = 80;
    for (let k = 0; k < 15; k += 1) {
      capState.ashers.push({
        id: 500 + k,
        kind: 'standard',
        name: '爬行灰者',
        archetype: 'crawler',
        hardness: 0,
        x: TURRET_X,
        y: 400 + k * 4,
        vx: 0,
        vy: 0,
        radius: 14,
        hp: 10,
        maxHp: 10,
        shield: 0,
        maxShield: 0,
        armor: 0,
        speed: 0,
        contactDamage: 10,
        reward: 10,
        isBoss: false,
        formIndex: 1,
        hitFlashMs: 0,
      });
    }
    for (let t = 0; t < 6; t += 1) {
      stepSim(capState, { aimX: TURRET_X, aimY: 200, holdFire: t === 0 });
    }
    expect(capState.kills).toBe(15);
    // 15 * 2.5 = 37.5 uncapped, but leaky bucket caps burst refund strictly to <= maxHeatRefundPerSec (14) + 6 ticks refill!
    const actualVented = 80 - capState.turret.heat;
    expect(actualVented).toBeGreaterThanOrEqual(refundCap - 0.1);
    expect(actualVented).toBeLessThanOrEqual(refundCap + (refundCap * 6) / TICK_RATE + 0.1);

    // Kills at heat === 0 must NOT burn killHeatRefundBudget (1:1 parity with tools/balance/sim.ts)
    capState.turret.heat = 0;
    capState.turret.fireCooldown = 0;
    capState.cardMods.killHeatRefundBudget = refundCap;
    capState.ashers.push({
      id: 600,
      kind: 'standard',
      name: '爬行灰者',
      archetype: 'crawler',
      hardness: 0,
      x: TURRET_X,
      y: 420,
      vx: 0,
      vy: 0,
      radius: 14,
      hp: 10,
      maxHp: 10,
      shield: 0,
      maxShield: 0,
      armor: 0,
      speed: 0,
      contactDamage: 10,
      reward: 10,
      isBoss: false,
      formIndex: 1,
      hitFlashMs: 0,
    });
    for (let t = 0; t < 6; t += 1) {
      stepSim(capState, { aimX: TURRET_X, aimY: 200, holdFire: t === 0 });
    }
    expect(capState.kills).toBe(16);
    expect(capState.cardMods.killHeatRefundBudget).toBeCloseTo(refundCap, 4);
  });

  it('[Audit Defect 2] checks ballistics-shrapnel-deathburst surface-to-surface reach so hull-touching neighbors around large slag-carapace receive 11% maxHp shrapnel damage', () => {
    const shrapnelEff = getCardEffect('ballistics-shrapnel-deathburst', 'corpse_shrapnel_burst');
    const worldRadius = shrapnelEff.radius * ROAD_TO_WORLD_SCALE; // 22.5 px
    const provider = makeCustomTideProvider(DEFAULT_ASHER_SPEC, {
      count: 1,
      startDelayTicks: 999_999,
      spawnIntervalTicks: 999_999,
      laneX: [TURRET_X],
    });

    const state = createSimState(9850, {
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        spreadRad: 0,
        damage: 200,
        critChance: 0,
        pierce: 0,
        projectileSpeed: 2400,
      },
      tideProvider: provider,
    });
    expect(applyUpgradeCard(state, 'ballistics-shrapnel-deathburst')).toBe(true);

    // Center slag-carapace (r=20, maxHp=400, hp=40 so single shot kills it)
    const centerX = TURRET_X;
    const centerY = 460;
    const carapaceMaxHp = 400;
    const expectedShrapnelDmg = carapaceMaxHp * shrapnelEff.maxHpDamageRatio;

    state.ashers.push(
      {
        id: 801,
        kind: 'slag-carapace',
        name: '熔甲重灰',
        archetype: 'armored',
        x: centerX,
        y: centerY,
        vx: 0,
        vy: 0,
        radius: 20,
        hp: 40,
        maxHp: carapaceMaxHp,
        shield: 0,
        maxShield: 0,
        armor: 0,
        hardness: 0,
        speed: 0,
        contactDamage: 10,
        reward: 10,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
      },
      // Hull-touching ash-dragger (r=12) at 0.1px hull gap -> center dist = 32.1px (> 22.5 center-to-center, <= 22.5+20+12 = 54.5 surface-to-surface!)
      {
        id: 802,
        kind: 'ash-dragger',
        name: '灰曳者',
        archetype: 'crawler',
        x: centerX - (20 + 12 + 0.1),
        y: centerY,
        vx: 0,
        vy: 0,
        radius: 12,
        hp: 300,
        maxHp: 300,
        shield: 0,
        maxShield: 0,
        armor: 0,
        hardness: 0,
        speed: 0,
        contactDamage: 10,
        reward: 10,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
      },
      // Hull-touching ash-mite (r=10) at 0.1px hull gap -> center dist = 30.1px
      {
        id: 803,
        kind: 'ash-mite',
        name: '灰螨',
        archetype: 'sprinter',
        x: centerX + (20 + 10 + 0.1),
        y: centerY,
        vx: 0,
        vy: 0,
        radius: 10,
        hp: 300,
        maxHp: 300,
        shield: 0,
        maxShield: 0,
        armor: 0,
        hardness: 0,
        speed: 0,
        contactDamage: 10,
        reward: 10,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
      },
      // Out-of-range ash-dragger strictly beyond worldRadius + 20 + 12 (= 54.5px) at center dist = 70px
      {
        id: 804,
        kind: 'ash-dragger',
        name: '灰曳者',
        archetype: 'crawler',
        x: centerX + worldRadius + 20 + 12 + 15,
        y: centerY,
        vx: 0,
        vy: 0,
        radius: 12,
        hp: 300,
        maxHp: 300,
        shield: 0,
        maxShield: 0,
        armor: 0,
        hardness: 0,
        speed: 0,
        contactDamage: 10,
        reward: 10,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
      },
    );

    const dragger = state.ashers.find((a) => a.id === 802)!;
    const mite = state.ashers.find((a) => a.id === 803)!;
    const farEnemy = state.ashers.find((a) => a.id === 804)!;

    for (let t = 0; t < 30; t += 1) {
      stepSim(state, { aimX: centerX, aimY: centerY, holdFire: t === 0 });
    }

    expect(state.ashers.some((a) => a.id === 801)).toBe(false);
    expect(dragger.hp).toBeCloseTo(300 - expectedShrapnelDmg, 4);
    expect(mite.hp).toBeCloseTo(300 - expectedShrapnelDmg, 4);
    expect(farEnemy.hp).toBe(300);

    // [CodeReviewer P1] NaN or negative radius on dying asher / neighbor must sanitize to 0
    // (never breaking valid range check via NaN or creating huge false hitReach via (-500)^2!)
    const sanitizeState = createSimState(9851, {
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        damage: 1000,
        pierce: 0,
        spreadRad: 0,
        critChance: 0,
        projectileSpeed: 960,
        projectileRadius: 5,
      },
      tideProvider: makeCustomTideProvider(DEFAULT_ASHER_SPEC, {
        count: 1,
        startDelayTicks: 999_999,
        spawnIntervalTicks: 999_999,
        laneX: [centerX],
      }),
    });
    expect(applyUpgradeCard(sanitizeState, 'ballistics-shrapnel-deathburst')).toBe(true);
    sanitizeState.ashers.push(
      {
        id: 811,
        kind: 'slag-carapace',
        name: '焦壳重甲',
        archetype: 'armored',
        x: centerX,
        y: centerY,
        vx: 0,
        vy: 0,
        radius: 16,
        hp: 100,
        maxHp: 400,
        shield: 0,
        maxShield: 0,
        armor: 0,
        hardness: 0,
        speed: 0,
        contactDamage: 10,
        reward: 10,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
      },
      // Far neighbor with corrupted negative radius -500 at 200px away: must NOT be hit by sign-flipped hitReach^2
      {
        id: 812,
        kind: 'ash-dragger',
        name: '负半径测试怪',
        archetype: 'crawler',
        x: centerX + 200,
        y: centerY,
        vx: 0,
        vy: 0,
        radius: -500,
        hp: 300,
        maxHp: 300,
        shield: 0,
        maxShield: 0,
        armor: 0,
        hardness: 0,
        speed: 0,
        contactDamage: 10,
        reward: 10,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
      },
      // Near neighbor with NaN radius within base shrapnelRadius (15px away): sanitized to 0 -> still hit cleanly
      {
        id: 813,
        kind: 'ash-dragger',
        name: 'NaN半径近邻怪',
        archetype: 'crawler',
        x: centerX - 15,
        y: centerY,
        vx: 0,
        vy: 0,
        radius: Number.NaN,
        hp: 300,
        maxHp: 300,
        shield: 0,
        maxShield: 0,
        armor: 0,
        hardness: 0,
        speed: 0,
        contactDamage: 10,
        reward: 10,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
      },
    );
    const negFar = sanitizeState.ashers.find((a) => a.id === 812)!;
    const nanNear = sanitizeState.ashers.find((a) => a.id === 813)!;
    for (let t = 0; t < 30; t += 1) {
      stepSim(sanitizeState, { aimX: centerX, aimY: centerY, holdFire: t === 0 });
    }
    expect(sanitizeState.ashers.some((a) => a.id === 811)).toBe(false);
    expect(negFar.hp).toBe(300);
    expect(nanNear.hp).toBeCloseTo(300 - expectedShrapnelDmg, 4);
  });

  it('[Audit Defect 4 / C4-2] caps kill_heat_vent overheated lock-cut strictly at maxLockCutRatio (50%) decoupled from killHeatRefundBudget (preserving budget & sub-threshold heat)', () => {
    const ventEff = getCardEffect('chassis-kill-vent', 'kill_heat_vent');
    const maxCap = ventEff.maxHeatRefundPerSec ?? 10;
    const maxCutRatio = ventEff.maxLockCutRatio ?? 0.5;
    const provider = makeCustomTideProvider(DEFAULT_ASHER_SPEC, {
      count: 1,
      startDelayTicks: 999_999,
      spawnIntervalTicks: 999_999,
      laneX: [TURRET_X],
    });

    const spawnTwelveLine = (st: SimState, baseId: number): void => {
      for (let k = 0; k < 12; k += 1) {
        st.ashers.push({
          id: baseId + k,
          kind: 'ash-mite',
          name: '灰螨',
          archetype: 'sprinter',
          x: TURRET_X,
          y: 740 - k * 4,
          vx: 0,
          vy: 0,
          radius: 10,
          hp: 10,
          maxHp: 10,
          shield: 0,
          maxShield: 0,
          armor: 0,
          hardness: 0,
          speed: 0,
          contactDamage: 5,
          reward: 5,
          isBoss: false,
          formIndex: 0,
          hitFlashMs: 0,
        });
      }
      // Keep tide alive with a far dummy
      st.ashers.push({
        id: baseId + 99,
        kind: 'ash-dragger',
        name: '灰曳者',
        archetype: 'crawler',
        x: 105,
        y: 300,
        vx: 0,
        vy: 0,
        radius: 12,
        hp: 9999,
        maxHp: 9999,
        shield: 0,
        maxShield: 0,
        armor: 0,
        hardness: 0,
        speed: 0,
        contactDamage: 5,
        reward: 5,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
      });
    };

    const spawnSweepingBolt = (st: SimState): void => {
      st.projectiles.push({
        id: st.nextEntityId++,
        weaponId: st.turret.spec.id,
        x: TURRET_X,
        y: 760,
        prevX: TURRET_X,
        prevY: 760,
        vx: 0,
        vy: -6000, // sweeps 100px in 1 tick -> kills all 12 enemies in 1 single tick!
        radius: 5,
        damage: 100,
        baseDamage: 100,
        isCrit: false,
        pierceLeft: 20,
        piercedCount: 0,
        bouncesLeft: 0,
        bouncedCount: 0,
        hitIds: [],
        lifeTicks: 0,
      });
    };

    // Case A: budget = 0, overheated = true, heat = 100, overheatExtraLockTicks = 0
    // [C4-2]: Overheat lock-cut is decoupled from killHeatRefundBudget and strictly capped at maxLockCutRatio (50% = 37.5 heat),
    // never unlocking in 1 tick and never draining the normal killHeatRefundBudget refill!
    const zeroBudgetState = createSimState(9860, {
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        maxHeat: 100,
        overheatCoolRate: 46,
        overheatUnlockRatio: 0.25,
      },
      tideProvider: provider,
    });
    expect(applyUpgradeCard(zeroBudgetState, 'chassis-kill-vent')).toBe(true);
    spawnTwelveLine(zeroBudgetState, 900);
    spawnSweepingBolt(zeroBudgetState);
    zeroBudgetState.turret.overheated = true;
    zeroBudgetState.turret.heat = 100;
    zeroBudgetState.turret.overheatExtraLockTicks = 0;
    zeroBudgetState.cardMods.killHeatRefundBudget = 0;

    stepSim(zeroBudgetState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(zeroBudgetState.kills).toBe(12);
    const oneTickPassiveOverheatCool = 46 / TICK_RATE;
    const oneTickBucketRefill = maxCap / TICK_RATE;
    const expectedBaseHalfCutHeat = 75 * maxCutRatio; // 37.5
    expect(zeroBudgetState.turret.overheated).toBe(true);
    expect(zeroBudgetState.turret.heat).toBeCloseTo(
      100 - oneTickPassiveOverheatCool - expectedBaseHalfCutHeat,
      3,
    );
    expect(zeroBudgetState.turret.overheatCycleLockCutUsedSec).toBeCloseTo(
      (75 / 46) * maxCutRatio,
      4,
    );
    expect(zeroBudgetState.cardMods.killHeatRefundBudget).toBeCloseTo(oneTickBucketRefill, 4);

    // Case B: full budget = maxCap, overheated = true, heat = 100, overheatExtraLockTicks = 0
    // 12 kills in 1 tick STILL cap strictly at 50% (37.5 heat) and preserve full killHeatRefundBudget for post-unlock venting!
    const fullBudgetState = createSimState(9861, {
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        maxHeat: 100,
        overheatCoolRate: 46,
        overheatUnlockRatio: 0.25,
      },
      tideProvider: provider,
    });
    expect(applyUpgradeCard(fullBudgetState, 'chassis-kill-vent')).toBe(true);
    spawnTwelveLine(fullBudgetState, 950);
    spawnSweepingBolt(fullBudgetState);
    fullBudgetState.turret.overheated = true;
    fullBudgetState.turret.heat = 100;
    fullBudgetState.turret.overheatExtraLockTicks = 0;
    fullBudgetState.cardMods.killHeatRefundBudget = maxCap;

    stepSim(fullBudgetState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(fullBudgetState.kills).toBe(12);
    expect(fullBudgetState.turret.overheated).toBe(true);
    expect(fullBudgetState.turret.heat).toBeCloseTo(
      100 - oneTickPassiveOverheatCool - expectedBaseHalfCutHeat,
      3,
    );
    expect(fullBudgetState.cardMods.killHeatRefundBudget).toBeCloseTo(maxCap, 4);

    // Case C: budget = 0, overheated = true, heat = 100, overheatExtraLockTicks = 39
    // 12 kills in 1 tick shave extraLockTicks + heat up to strict 50% of (75/46 + 39/60) without instant unlock!
    const extraLockState = createSimState(9862, {
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        maxHeat: 100,
        overheatCoolRate: 46,
        overheatUnlockRatio: 0.25,
      },
      tideProvider: provider,
    });
    expect(applyUpgradeCard(extraLockState, 'chassis-kill-vent')).toBe(true);
    spawnTwelveLine(extraLockState, 1000);
    spawnSweepingBolt(extraLockState);
    extraLockState.turret.overheated = true;
    extraLockState.turret.heat = 100;
    extraLockState.turret.overheatExtraLockTicks = 39;
    extraLockState.cardMods.killHeatRefundBudget = 0;

    stepSim(extraLockState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(extraLockState.kills).toBe(12);
    expect(extraLockState.turret.overheated).toBe(true);
    const expectedExtraCapSec = (75 / 46 + 38 / TICK_RATE) * maxCutRatio; // 1 tick passive decrement before kills latch
    expect(extraLockState.turret.overheatCycleLockCutUsedSec).toBeCloseTo(expectedExtraCapSec, 3);
    expect(extraLockState.turret.heat).toBeGreaterThan(25);

    // [Audit Finding 2.1 P2] While overheated with extraLockTicks > 0 and heat already at unlockThreshold (25),
    // kill_heat_vent must NOT waste overheat-cycle lock-cut budget venting sub-threshold heat!
    const subThresholdState = createSimState(9863, {
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        maxHeat: 100,
        overheatCoolRate: 46,
        overheatUnlockRatio: 0.25, // unlockThreshold = 25
      },
      tideProvider: provider,
    });
    expect(applyUpgradeCard(subThresholdState, 'chassis-kill-vent')).toBe(true);
    expect(applyUpgradeCard(subThresholdState, 'chassis-overheat-blast')).toBe(true);
    // Spawn 6 fragile targets in line + sweeping bolt
    for (let k = 0; k < 6; k += 1) {
      subThresholdState.ashers.push({
        id: 1100 + k,
        kind: 'ash-mite',
        name: '灰螨',
        archetype: 'sprinter',
        x: TURRET_X,
        y: 740 - k * 4,
        vx: 0,
        vy: 0,
        radius: 10,
        hp: 10,
        maxHp: 10,
        shield: 0,
        maxShield: 0,
        armor: 0,
        hardness: 0,
        speed: 0,
        contactDamage: 5,
        reward: 5,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
      });
    }
    subThresholdState.ashers.push({
      id: 1199,
      kind: 'ash-dragger',
      name: '锚点灰者',
      archetype: 'crawler',
      x: 105,
      y: 300,
      vx: 0,
      vy: 0,
      radius: 12,
      hp: 500,
      maxHp: 500,
      shield: 0,
      maxShield: 0,
      armor: 0,
      hardness: 0,
      speed: 0,
      contactDamage: 5,
      reward: 5,
      isBoss: false,
      formIndex: 0,
      hitFlashMs: 0,
    });
    spawnSweepingBolt(subThresholdState);
    subThresholdState.turret.overheated = true;
    subThresholdState.turret.heat = 25; // already at unlockThreshold!
    subThresholdState.turret.overheatExtraLockTicks = 60;
    subThresholdState.turret.overheatCycleInitialLockSec = 75 / 46 + 60 / TICK_RATE;
    subThresholdState.turret.overheatCycleLockCutUsedSec = 0;
    subThresholdState.cardMods.killHeatRefundBudget = maxCap;

    stepSim(subThresholdState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(subThresholdState.kills).toBe(6);
    expect(subThresholdState.turret.overheated).toBe(true);
    // Heat must NOT have been vented below unlockThreshold = 25
    expect(subThresholdState.turret.heat).toBe(25);
    // 1 tick passive decrement (60 -> 59) + 6 kills * round(0.14*60)=8 ticks = 48 shaved (59 -> 11)
    const shavedByKills = 59 - subThresholdState.turret.overheatExtraLockTicks;
    expect(shavedByKills).toBeGreaterThanOrEqual(48);
    expect(subThresholdState.turret.overheatCycleLockCutUsedSec).toBeCloseTo(
      shavedByKills / TICK_RATE,
      4,
    );

    // [CodeReviewer P2-3] Non-dyadic overheatUnlockRatio (0.28) IEEE-754 1-ULP subtraction snap via overheatLockCutSec
    const ulpState = createSimState(20261139, {
      totalTides: 1,
      enableUpgrades: false,
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        maxHeat: 100,
        overheatCoolRate: 10,
        overheatUnlockRatio: 0.28,
      },
      tideProvider: provider,
    });
    expect(applyUpgradeCard(ulpState, 'chassis-kill-vent')).toBe(true);
    ulpState.cardMods.killOverheatCutSec = 5; // 5s * 10 heat/s = 50 heat cut
    ulpState.cardMods.killHeatRefundMaxPerSec = 0;
    ulpState.cardMods.killOverheatMaxLockCutRatio = 0;
    ulpState.ashers.push({
      id: 1201,
      kind: 'ash-dragger',
      name: '一击脆皮',
      archetype: 'crawler',
      x: TURRET_X,
      y: 740,
      vx: 0,
      vy: 0,
      radius: 12,
      hp: 1,
      maxHp: 1,
      shield: 0,
      maxShield: 0,
      armor: 0,
      hardness: 0,
      speed: 0,
      contactDamage: 5,
      reward: 5,
      isBoss: false,
      formIndex: 0,
      hitFlashMs: 0,
    });
    spawnSweepingBolt(ulpState);
    ulpState.turret.overheated = true;
    ulpState.turret.heat = 60.569999999999816;
    ulpState.turret.overheatExtraLockTicks = 0;
    stepSim(ulpState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(ulpState.turret.overheated).toBe(false);
    expect(ulpState.turret.heat).toBeLessThanOrEqual(ulpState.turret.spec.maxHeat * 0.28 + 1e-12);
  });
});

describe('Wave-14 P0-1 & P1-2: cardsExpansion O(1) bounds and NaN/Infinity hardening', () => {
  function makeTestAsher(id: number, x: number, y: number, hp = 200): Asher {
    return {
      id,
      kind: 'ash-dragger',
      name: '测试灰者',
      archetype: 'crawler',
      x,
      y,
      vx: 0,
      vy: 0,
      radius: 12,
      hp,
      maxHp: hp,
      shield: 0,
      maxShield: 0,
      armor: 0,
      hardness: 0,
      speed: 0,
      contactDamage: 5,
      reward: 5,
      isBoss: false,
      formIndex: 0,
      hitFlashMs: 0,
    };
  }

  function makeDirectDamageCallbacks(): ExpansionDamageCallbacks {
    return {
      applyDamage: (_state, asher, params) => {
        asher.hp = Math.max(0, asher.hp - params.rawDamage);
      },
    };
  }

  it('P0-1 #55/#56: onMainTurretPostFireExpansion uses O(1) math, caps #56 spawns at maxActive, and resists NaN/Infinity heat and NaN coordinates', () => {
    const state = createSimState(14001);
    const em = getOrCreateExpansionMods(state);
    em.hasShoulderAutocannon = true;
    em.shoulderMaxAmmoCharges = 12;
    em.shoulderAmmoCharges = 0;
    em.shoulderHeatPerCharge = 10;
    em.shoulderMinBaseHeatFloorRatio = 0.85;
    em.shoulderChargeHeatAccumulator = 0;
    em.hasArcPylon = true;
    em.pylonHeatThreshold = 125;
    em.pylonMinBaseHeatFloorRatio = 0.85;
    em.pylonMaxActive = 2;
    em.pylonLifetimeTicks = 600;
    em.pylonPulseIntervalTicks = 90;
    em.pylonHeatAccumulator = 0;
    state.turret.throttleTier = 1;

    // 1. Normal #55 multi-charge parity: 25 heat / 10 per charge -> +2 charges, acc = 5
    const normalEvents: SimEvent[] = [];
    onMainTurretPostFireExpansion(
      state,
      { aimX: TURRET_X, aimY: 400, holdFire: true },
      25,
      10,
      normalEvents,
    );
    expect(em.shoulderAmmoCharges).toBe(2);
    expect(em.shoulderChargeHeatAccumulator).toBe(5);
    expect(em.pylonHeatAccumulator).toBe(25);

    // 2. NaN heat & NaN shoulder charges must NOT poison accumulators or ammo count
    em.shoulderAmmoCharges = Number.NaN;
    em.shoulderMaxAmmoCharges = Number.NaN;
    em.shoulderChargeHeatAccumulator = Number.NaN;
    em.pylonHeatAccumulator = Number.NaN;
    onMainTurretPostFireExpansion(
      state,
      { aimX: TURRET_X, aimY: 400, holdFire: true },
      Number.NaN,
      Number.NaN,
      [],
    );
    expect(Number.isFinite(em.shoulderAmmoCharges)).toBe(true);
    expect(em.shoulderAmmoCharges).toBe(0);
    expect(Number.isFinite(em.shoulderChargeHeatAccumulator)).toBe(true);
    expect(em.shoulderChargeHeatAccumulator).toBe(0);
    expect(Number.isFinite(em.pylonHeatAccumulator)).toBe(true);
    expect(em.pylonHeatAccumulator).toBe(0);

    // 3. #56 huge finite heat (50,000) with threshold = 1 and maxActive = 2 must NOT emit 50,000 events
    em.pylonHeatThreshold = 1;
    em.pylonMaxActive = 2;
    em.pylonHeatAccumulator = 0;
    state.deployables = [];
    const burstEvents: SimEvent[] = [];
    onMainTurretPostFireExpansion(
      state,
      { aimX: TURRET_X, aimY: 400, holdFire: true },
      50_000,
      50_000,
      burstEvents,
    );
    const burstSpawns = burstEvents.filter(
      (e): e is DeployableSpawnEvent => e.type === 'deployable_spawn',
    );
    expect(burstSpawns.length).toBe(2);
    expect(state.deployables.filter((d) => d.kind === 'arc_pylon').length).toBe(2);
    expect(em.pylonHeatAccumulator).toBe(0);

    // 4. #56 NaN turret.x / turret.y / turret.aimAngle / input.aimX / input.aimY must spawn at finite clamped coordinates
    state.deployables = [];
    state.turret.x = Number.NaN;
    state.turret.y = Number.NaN;
    state.turret.aimAngle = Number.NaN;
    em.pylonHeatThreshold = 10;
    em.pylonHeatAccumulator = 0;
    const nanCoordEvents: SimEvent[] = [];
    onMainTurretPostFireExpansion(
      state,
      { aimX: Number.NaN, aimY: Number.NaN, holdFire: true },
      15,
      10,
      nanCoordEvents,
    );
    const spawnedPylon = state.deployables.find((d) => d.kind === 'arc_pylon');
    expect(spawnedPylon).toBeDefined();
    expect(Number.isFinite(spawnedPylon!.x)).toBe(true);
    expect(Number.isFinite(spawnedPylon!.y)).toBe(true);
    expect(spawnedPylon!.x).toBeGreaterThanOrEqual(78);
    expect(spawnedPylon!.x).toBeLessThanOrEqual(462);
    expect(spawnedPylon!.y).toBeGreaterThanOrEqual(180);
    expect(spawnedPylon!.y).toBeLessThanOrEqual(740);
    const nanSpawnEv = nanCoordEvents.find(
      (e): e is DeployableSpawnEvent => e.type === 'deployable_spawn',
    );
    expect(nanSpawnEv).toBeDefined();
    expect(Number.isFinite(nanSpawnEv!.x)).toBe(true);
    expect(Number.isFinite(nanSpawnEv!.y)).toBe(true);

    // 5. #55/#56 Infinity heat sanitizes to 0 and terminates in O(1) with zero spawns
    state.deployables = [];
    em.shoulderMaxAmmoCharges = Number.POSITIVE_INFINITY;
    em.shoulderAmmoCharges = 0;
    em.shoulderHeatPerCharge = 1;
    em.shoulderChargeHeatAccumulator = 0;
    em.pylonMaxActive = Number.POSITIVE_INFINITY;
    em.pylonLifetimeTicks = Number.POSITIVE_INFINITY;
    em.pylonPulseIntervalTicks = Number.NaN;
    em.pylonHeatThreshold = 1;
    em.pylonHeatAccumulator = 0;
    const infEvents: SimEvent[] = [];
    onMainTurretPostFireExpansion(
      state,
      { aimX: TURRET_X, aimY: 400, holdFire: true },
      Number.POSITIVE_INFINITY,
      Number.POSITIVE_INFINITY,
      infEvents,
    );
    expect(em.shoulderAmmoCharges).toBe(0);
    expect(em.shoulderChargeHeatAccumulator).toBe(0);
    expect(em.pylonHeatAccumulator).toBe(0);
    expect(infEvents.length).toBe(0);
    expect(state.deployables.length).toBe(0);

    // 6. #55/#56 Large finite heat under Infinity maxCharges/maxActive/lifetime & NaN pulseInterval exercises fallbacks
    const finiteUnderInfCapEvents: SimEvent[] = [];
    onMainTurretPostFireExpansion(
      state,
      { aimX: TURRET_X, aimY: 400, holdFire: true },
      50_000,
      50_000,
      finiteUnderInfCapEvents,
    );
    expect(em.shoulderAmmoCharges).toBe(12);
    expect(em.shoulderChargeHeatAccumulator).toBe(0);
    expect(em.pylonHeatAccumulator).toBe(0);
    const finiteSpawnEvents = finiteUnderInfCapEvents.filter(
      (e): e is DeployableSpawnEvent => e.type === 'deployable_spawn',
    );
    expect(finiteSpawnEvents.length).toBe(2);
    expect(finiteSpawnEvents.length).toBeLessThanOrEqual(MAX_DEPLOYABLES);
    expect(state.deployables.length).toBe(2);
    for (const d of state.deployables) {
      expect(d.remainingTicks).toBe(600);
      expect(d.actionCooldownTicks).toBe(90);
    }
  });

  it('P1-2 (1): computeExpansionShotMods sanitizes NaN/Infinity for #21 bonusCritChance, #22 redlineGovPierceBonus, and #29 guardrailMaxWallBounces', () => {
    const state = createSimState(14002);
    const em = getOrCreateExpansionMods(state);
    em.hasGearshiftSurge = true;
    em.gearshiftSurgeActive = true;
    em.gearshiftSurgeWindowTicks = 30;
    em.gearshiftSurgeExpireTicks = 60;
    em.gearshiftMinShots = 1;
    em.gearshiftMaxShots = 4;
    em.gearshiftSurgeShotsUsed = 0;
    em.gearshiftBonusCritChance = Number.NaN;

    em.hasRedlineGovernor = true;
    em.redlineGovForcedOverheatRatio = 0.9;
    em.redlineGovPierceBonus = Number.NaN;

    em.guardrailMaxWallBounces = Number.POSITIVE_INFINITY;

    const out: ExpansionShotMods = {
      directDamageMult: 1,
      burnDpsMult: 1,
      bonusCritChance: 0,
      heatMult: 1,
      extraArmorShred: 0,
      extraPierce: 0,
      mortarBlastMult: 1,
      extraKnockbackPerProj: 0,
      isShieldEmpowered: false,
      isAegisForgeShot: false,
      wallBouncesLeft: 0,
      suppressRedlineDamageBonus: false,
      extraSpreadRad: 0,
      furnaceBlastStacks: 0,
      furnaceBlastShotSeq: 0,
      furnaceOutboundMult: 1,
    };

    computeExpansionShotMods(state, 0.8, 0.7, 1, 1, out, []);
    expect(Number.isFinite(out.bonusCritChance)).toBe(true);
    expect(out.bonusCritChance).toBeGreaterThanOrEqual(0);
    expect(out.bonusCritChance).toBeLessThanOrEqual(1);
    expect(Number.isFinite(out.extraPierce)).toBe(true);
    expect(out.extraPierce).toBeGreaterThanOrEqual(0);
    expect(out.extraPierce).toBeLessThanOrEqual(50);
    expect(Number.isFinite(out.wallBouncesLeft)).toBe(true);
    expect(out.wallBouncesLeft).toBeGreaterThanOrEqual(0);
    expect(out.wallBouncesLeft).toBeLessThanOrEqual(100);

    // Also test Infinity pierce bonus, NaN wall bounces, and oversized finite wall bounces
    em.redlineGovPierceBonus = Number.POSITIVE_INFINITY;
    em.guardrailMaxWallBounces = Number.NaN;
    computeExpansionShotMods(state, 0.8, 0.7, 1, 1, out, []);
    expect(Number.isFinite(out.extraPierce)).toBe(true);
    expect(out.extraPierce).toBeLessThanOrEqual(50);
    expect(out.wallBouncesLeft).toBe(0);

    em.guardrailMaxWallBounces = 9999;
    computeExpansionShotMods(state, 0.8, 0.7, 1, 1, out, []);
    expect(out.wallBouncesLeft).toBe(100);
  });

  it('P1-2 (2): getEffectiveEmberAttachCooldownTicks falls back to finite [1, 36000] on NaN/Infinity', () => {
    const state = createSimState(14003);
    const em = getOrCreateExpansionMods(state);

    em.emberAttachCooldownTicks = Number.NaN;
    const fromNaN = getEffectiveEmberAttachCooldownTicks(state);
    expect(Number.isFinite(fromNaN)).toBe(true);
    expect(fromNaN).toBeGreaterThanOrEqual(1);
    expect(fromNaN).toBeLessThanOrEqual(36_000);

    em.emberAttachCooldownTicks = Number.POSITIVE_INFINITY;
    const fromInf = getEffectiveEmberAttachCooldownTicks(state);
    expect(Number.isFinite(fromInf)).toBe(true);
    expect(fromInf).toBeGreaterThanOrEqual(1);
    expect(fromInf).toBeLessThanOrEqual(36_000);

    em.emberAttachCooldownTicks = 999_999;
    const fromHuge = getEffectiveEmberAttachCooldownTicks(state);
    expect(fromHuge).toBeLessThanOrEqual(36_000);
  });

  it('P1-2 (3): #23 Quench cone and #35 Overkill concussion normalize NaN/±Infinity angles to -PI/2 and never 360-degree hit behind targets', () => {
    // Part A: #23 Quench cone with NaN / +Infinity / -Infinity turret.aimAngle
    for (const badAngle of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const state = createSimState(14004);
      const em = getOrCreateExpansionMods(state);
      em.hasQuenchDischarge = true;
      em.quenchMinHeatRatio = 0.6;
      em.quenchCooldownTicks = 0;
      em.quenchCooldownResetTicks = 240;
      em.quenchRecoveryDurationTicks = 42;
      em.quenchMinVentHeat = 10;
      em.quenchMaxVentHeat = 28;
      em.quenchRangeRoadUnits = 340;
      em.quenchConeHalfAngleDeg = 12;
      em.quenchBaseDamage = 20;
      em.quenchDamagePerVentedHeat = 2;
      em.quenchArmorShred = 0.35;
      em.quenchSlowSpeedMult = 0.45;
      em.quenchSlowDurationTicks = 132;
      state.turret.heat = state.turret.spec.maxHeat * 0.8;
      state.turret.x = TURRET_X;
      state.turret.y = TURRET_Y;
      state.turret.aimAngle = badAngle;

      // Front target directly along default -PI/2 (upward, smaller y), behind target opposite (+y)
      const frontAsher = makeTestAsher(101, TURRET_X, TURRET_Y - 120, 200);
      const behindAsher = makeTestAsher(102, TURRET_X, TURRET_Y + 60, 200);
      state.ashers.push(frontAsher, behindAsher);

      const events: SimEvent[] = [];
      onThrottleChangeExpansion(state, 1, 0, events, makeDirectDamageCallbacks());

      const quenchEv = events.find((e): e is QuenchConeEvent => e.type === 'quench_cone');
      expect(quenchEv).toBeDefined();
      expect(quenchEv!.angle).toBe(-Math.PI / 2);
      expect(quenchEv!.hitCount).toBe(1);
      expect(frontAsher.hp).toBeLessThan(200);
      expect(behindAsher.hp).toBe(200);
    }

    // Part B: #35 Overkill concussion with NaN / +Infinity / -Infinity hitAngle
    for (const badAngle of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const state = createSimState(14005);
      const em = getOrCreateExpansionMods(state);
      em.hasOverkillConcussion = true;
      em.overkillTransferRatio = 0.65;
      em.overkillRadiusRoadUnits = 65; // 48.75 px
      em.overkillConeHalfAngleDeg = 45;
      em.overkillArmorShred = 0.4;
      em.overkillKnockbackRoadUnits = 0;
      em.overkillMaxBaseDamageMult = 1.5;
      em.overkillMaxTriggersPerTick = 2;
      em.overkillTriggersThisTick = 0;

      const deadAsher = makeTestAsher(200, TURRET_X, 400, 0);
      const frontAsher = makeTestAsher(201, TURRET_X, 370, 200); // along -PI/2 (upward)
      const behindAsher = makeTestAsher(202, TURRET_X, 430, 200); // opposite (+PI/2)
      state.ashers.push(frontAsher, behindAsher);

      const events: SimEvent[] = [];
      onAsherKilledExpansion(
        state,
        deadAsher,
        50,
        'direct_projectile',
        badAngle,
        events,
        makeDirectDamageCallbacks(),
      );

      const blastEv = events.find((e): e is OverkillBlastEvent => e.type === 'overkill_blast');
      expect(blastEv).toBeDefined();
      expect(blastEv!.angle).toBe(-Math.PI / 2);
      expect(blastEv!.hitCount).toBe(1);
      expect(frontAsher.hp).toBeLessThan(200);
      expect(behindAsher.hp).toBe(200);
    }
  });

  it('P1-2 (4): #55 onBeginTideExpansion sanitizes NaN/Infinity shoulderMaxAmmoCharges and shoulderTideStartAmmoCharges', () => {
    const state = createSimState(14006);
    const em = getOrCreateExpansionMods(state);
    em.hasShoulderAutocannon = true;

    em.shoulderMaxAmmoCharges = Number.NaN;
    em.shoulderTideStartAmmoCharges = Number.NaN;
    onBeginTideExpansion(state, []);
    expect(Number.isFinite(em.shoulderAmmoCharges)).toBe(true);
    expect(Number.isInteger(em.shoulderAmmoCharges)).toBe(true);
    expect(em.shoulderAmmoCharges).toBeGreaterThanOrEqual(0);
    expect(em.shoulderAmmoCharges).toBeLessThanOrEqual(12);

    em.shoulderMaxAmmoCharges = Number.POSITIVE_INFINITY;
    em.shoulderTideStartAmmoCharges = Number.POSITIVE_INFINITY;
    onBeginTideExpansion(state, []);
    expect(Number.isFinite(em.shoulderAmmoCharges)).toBe(true);
    expect(Number.isInteger(em.shoulderAmmoCharges)).toBe(true);
    expect(em.shoulderAmmoCharges).toBeGreaterThanOrEqual(0);
    expect(em.shoulderAmmoCharges).toBeLessThanOrEqual(12);
  });

  it('P1-2 (5): stepExpansionTickTimers and stepDeployablesExpansion clear NaN/Infinity timers/debuffs, prune corrupted temporary entities, and preserve permanent remainingTicks === -1', () => {
    const state = createSimState(14007);
    state.tick = 10;
    const em = getOrCreateExpansionMods(state);
    em.hasGearshiftSurge = true;
    em.hasQuenchDischarge = true;
    em.hasBulwarkSlam = true;
    em.hasShoulderAutocannon = true;
    em.hasArcPylon = true;
    em.hasPainShackle = true;
    em.shackleBreakDistRoadUnits = 260;

    em.gearshiftCooldownTicks = Number.NaN;
    em.quenchCooldownTicks = Number.POSITIVE_INFINITY;
    em.bulwarkCooldownTicks = Number.NaN;

    const a1 = makeTestAsher(301, TURRET_X, 400, 200);
    a1.ruptureMarkTicksLeft = Number.NaN;
    a1.ruptureBonusRatio = 0.25;
    a1.quenchSlowTicksLeft = Number.POSITIVE_INFINITY;
    a1.quenchSlowSpeedMult = 0.45;
    a1.arcAnchorTicksLeft = Number.NaN;

    const a2 = makeTestAsher(302, TURRET_X + 30, 400, 200);
    a2.ruptureMarkTicksLeft = Number.POSITIVE_INFINITY;
    a2.ruptureBonusRatio = 0.18;
    a2.quenchSlowTicksLeft = Number.NaN;
    a2.quenchSlowSpeedMult = 0.5;
    a2.arcAnchorTicksLeft = Number.POSITIVE_INFINITY;
    state.ashers.push(a1, a2);

    state.painShackles = [
      { id: 1, aId: 301, bId: 302, remainingTicks: Number.NaN, maxTicks: 180, cooldownTicksLeft: 0 },
      { id: 2, aId: 301, bId: 302, remainingTicks: Number.POSITIVE_INFINITY, maxTicks: 180, cooldownTicksLeft: 0 },
      { id: 3, aId: 301, bId: 302, remainingTicks: 20, maxTicks: 180, cooldownTicksLeft: Number.NaN },
      { id: 4, aId: 301, bId: 302, remainingTicks: 20, maxTicks: 180, cooldownTicksLeft: Number.POSITIVE_INFINITY },
    ];

    stepExpansionTickTimers(state);

    expect(em.gearshiftCooldownTicks).toBe(0);
    // +Infinity cooldown fails closed via decrementExpansionCooldownCounter (clamped to 60s = 3600 ticks, then decremented to 3599)
    expect(em.quenchCooldownTicks).toBe(3599);
    expect(em.bulwarkCooldownTicks).toBe(0);

    expect(a1.ruptureMarkTicksLeft).toBe(0);
    expect(a1.ruptureBonusRatio).toBe(0);
    expect(a1.quenchSlowTicksLeft).toBe(0);
    expect(a1.quenchSlowSpeedMult).toBe(1);
    expect(a1.arcAnchorTicksLeft).toBe(0);

    expect(a2.ruptureMarkTicksLeft).toBe(0);
    expect(a2.ruptureBonusRatio).toBe(0);
    expect(a2.quenchSlowTicksLeft).toBe(0);
    expect(a2.quenchSlowSpeedMult).toBe(1);
    expect(a2.arcAnchorTicksLeft).toBe(0);

    // Corrupted NaN / Infinity remainingTicks links must be pruned; valid links keep ticking with sanitized cooldowns
    expect(state.painShackles.map((l) => l.id)).toEqual([3, 4]);
    expect(state.painShackles[0]!.remainingTicks).toBe(19);
    expect(state.painShackles[0]!.cooldownTicksLeft).toBe(0);
    expect(state.painShackles[1]!.remainingTicks).toBe(19);
    expect(state.painShackles[1]!.cooldownTicksLeft).toBe(3599);

    // stepDeployablesExpansion: permanent shoulder_autocannon stays with remainingTicks === -1;
    // non-permanent NaN/Infinity remainingTicks pylons are pruned; corrupted cooldowns cleared to 0.
    state.deployables = [
      {
        id: 401,
        kind: 'shoulder_autocannon',
        x: TURRET_X - 40,
        y: TURRET_Y,
        radius: 12,
        permanent: true,
        remainingTicks: -1,
        maxTicks: -1,
        actionCooldownTicks: Number.NaN,
        relayCooldownTicks: Number.POSITIVE_INFINITY,
        hp: 0,
        maxHp: 0,
        createdAtTick: 0,
        side: -1,
      },
      {
        id: 402,
        kind: 'arc_pylon',
        x: 100,
        y: 220,
        radius: 18,
        permanent: false,
        remainingTicks: Number.NaN,
        maxTicks: 600,
        actionCooldownTicks: 30,
        relayCooldownTicks: 0,
        hp: 0,
        maxHp: 0,
        createdAtTick: 1,
        side: 0,
      },
      {
        id: 403,
        kind: 'arc_pylon',
        x: 120,
        y: 220,
        radius: 18,
        permanent: false,
        remainingTicks: Number.POSITIVE_INFINITY,
        maxTicks: 600,
        actionCooldownTicks: 30,
        relayCooldownTicks: 0,
        hp: 0,
        maxHp: 0,
        createdAtTick: 1,
        side: 0,
      },
      {
        id: 404,
        kind: 'arc_pylon',
        x: 450,
        y: 700,
        radius: 18,
        permanent: false,
        remainingTicks: 100,
        maxTicks: 600,
        actionCooldownTicks: Number.POSITIVE_INFINITY,
        relayCooldownTicks: Number.NaN,
        hp: 0,
        maxHp: 0,
        createdAtTick: 1,
        side: 0,
      },
      {
        id: 405,
        kind: 'arc_pylon',
        x: 200,
        y: 400,
        radius: 18,
        permanent: false,
        remainingTicks: 50,
        maxTicks: 600,
        actionCooldownTicks: Number.NaN,
        relayCooldownTicks: Number.POSITIVE_INFINITY,
        hp: 0,
        maxHp: 0,
        createdAtTick: 10,
        side: 0,
      },
      {
        id: 406,
        kind: 'arc_pylon',
        x: 240,
        y: 420,
        radius: 18,
        permanent: false,
        remainingTicks: Number.NaN,
        maxTicks: 600,
        actionCooldownTicks: 10,
        relayCooldownTicks: 0,
        hp: 0,
        maxHp: 0,
        createdAtTick: 10,
        side: 0,
      },
    ];
    em.shoulderAmmoCharges = 0;

    stepDeployablesExpansion(
      state,
      { aimX: TURRET_X, aimY: 400, holdFire: true },
      [],
      makeDirectDamageCallbacks(),
    );

    expect(state.deployables.map((d) => d.id)).toEqual([401, 404, 405]);
    const permShoulder = state.deployables[0]!;
    expect(permShoulder.permanent).toBe(true);
    expect(permShoulder.remainingTicks).toBe(-1);
    expect(permShoulder.actionCooldownTicks).toBe(0);
    expect(permShoulder.relayCooldownTicks).toBe(0);

    const healthyPylon = state.deployables[1]!;
    expect(healthyPylon.remainingTicks).toBe(99);
    expect(healthyPylon.actionCooldownTicks).toBe(0);
    expect(healthyPylon.relayCooldownTicks).toBe(0);

    const sameTickPylon = state.deployables[2]!;
    expect(sameTickPylon.remainingTicks).toBe(50);
    expect(sameTickPylon.actionCooldownTicks).toBe(0);
    expect(sameTickPylon.relayCooldownTicks).toBe(0);
  });

  it('P1-2 (6): pylon relay fails closed on NaN/Infinity cooldowns & lifetimes and clamps NaN maxTargets/cooldownDuration', () => {
    const state = createSimState(14007);
    const em = getOrCreateExpansionMods(state);
    em.hasArcPylon = true;
    em.pylonRelayRadiusRoadUnits = 160;
    em.pylonRelayDamageRatio = 0.5;
    em.pylonRelayArmorShred = 0.45;
    em.pylonRelayMaxTargets = 3;
    em.pylonRelayCooldownDurationTicks = 24;
    state.tick = 20;
    state.ashers = [];
    for (let i = 0; i < 6; i += 1) {
      state.ashers.push(makeTestAsher(600 + i, 260 + i * 8, 420, 500));
    }

    const healthyPylon = {
      id: 701,
      kind: 'arc_pylon' as const,
      x: 270,
      y: 420,
      radius: 18,
      permanent: false,
      remainingTicks: 120,
      maxTicks: 600,
      actionCooldownTicks: 10,
      relayCooldownTicks: 0,
      hp: 0,
      maxHp: 0,
      createdAtTick: 1,
      side: 0 as const,
    };
    const badPylons = [
      { ...healthyPylon, id: 702, remainingTicks: Number.NaN },
      { ...healthyPylon, id: 703, remainingTicks: Number.POSITIVE_INFINITY },
      { ...healthyPylon, id: 704, relayCooldownTicks: Number.NaN },
    ];

    const proj = {
      id: 9001,
      weaponId: 'ridgebreaker',
      x: 270,
      y: 420,
      prevX: 270,
      prevY: 460,
      vx: 0,
      vy: -600,
      radius: 8,
      damage: 40,
      baseDamage: 40,
      isCrit: false,
      pierceLeft: 2,
      piercedCount: 0,
      bouncesLeft: 0,
      bouncedCount: 0,
      hitIds: [] as number[],
      lifeTicks: 120,
      delivery: 'pierce_slug' as const,
      originX: TURRET_X,
      originY: TURRET_Y,
    };

    // 1. Corrupted pylons (NaN/Infinity remainingTicks or NaN relayCooldownTicks) must never relay
    state.deployables = badPylons;
    em.pylonGlobalRelayCooldownTicks = 0;
    const badPylonEvents: SimEvent[] = [];
    expect(
      checkProjectilePylonRelayExpansion(state, proj, badPylonEvents, makeDirectDamageCallbacks()),
    ).toBe('none');
    checkMortarPylonRelayExpansion(
      state,
      270,
      420,
      40,
      50,
      badPylonEvents,
      makeDirectDamageCallbacks(),
    );
    expect(badPylonEvents.length).toBe(0);

    // 2. NaN global relay cooldown must fail closed for both projectile and mortar relays
    state.deployables = [{ ...healthyPylon }];
    em.pylonGlobalRelayCooldownTicks = Number.NaN;
    const nanGlobalEvents: SimEvent[] = [];
    expect(
      checkProjectilePylonRelayExpansion(state, proj, nanGlobalEvents, makeDirectDamageCallbacks()),
    ).toBe('none');
    checkMortarPylonRelayExpansion(
      state,
      270,
      420,
      40,
      50,
      nanGlobalEvents,
      makeDirectDamageCallbacks(),
    );
    expect(nanGlobalEvents.length).toBe(0);

    // 3. NaN relayMaxTargets falls back to 3 (not uncapped 6) & NaN/Infinity cooldownDuration falls back to finite 39 (Q10P 0.65s)
    for (const badCd of [Number.NaN, Number.POSITIVE_INFINITY]) {
      const pylon = { ...healthyPylon };
      state.deployables = [pylon];
      em.pylonGlobalRelayCooldownTicks = 0;
      em.pylonRelayMaxTargets = Number.NaN;
      em.pylonRelayCooldownDurationTicks = badCd;
      const relayEvents: SimEvent[] = [];
      const res = checkProjectilePylonRelayExpansion(
        state,
        proj,
        relayEvents,
        makeDirectDamageCallbacks(),
      );
      expect(res).toBe('relayed');
      const arcHits = relayEvents.filter((e) => e.type === 'arc_chain');
      expect(arcHits.length).toBe(3);
      expect(pylon.relayCooldownTicks).toBe(39);
      expect(em.pylonGlobalRelayCooldownTicks).toBe(39);
    }
  });

  it('P1-2 (7): #36 stepTurretPostFireExpansion sanitizes Infinity/NaN globalEmberChargeCount and carrier emberChargeCount', () => {
    // 1. globalEmberChargeCount = Infinity + finite carrier charges -> detonates cleanly and clears global count to finite 0
    const s1 = createSimState(14008);
    const em1 = getOrCreateExpansionMods(s1);
    em1.hasEmberDetonator = true;
    em1.emberFlatBlastDamage = 35;
    em1.emberBaseDamageScale = 0.14;
    em1.emberBlastRadiusRoadUnits = 95;
    em1.emberHoldFireTicks = 29;
    em1.emberHoldFireDetonateTicks = 30;
    em1.globalEmberChargeCount = Number.POSITIVE_INFINITY;
    const carrier1 = makeTestAsher(801, 270, 400, 1000);
    carrier1.emberChargeCount = 2;
    carrier1.emberChargeTicksLeft = 60;
    s1.ashers = [carrier1];
    const events1: SimEvent[] = [];
    stepTurretPostFireExpansion(
      s1,
      { aimX: TURRET_X, aimY: 400, holdFire: false },
      false,
      false,
      false,
      events1,
      makeDirectDamageCallbacks(),
    );
    expect(Number.isFinite(em1.globalEmberChargeCount)).toBe(true);
    expect(em1.globalEmberChargeCount).toBe(0);
    expect(Number.isFinite(carrier1.hp)).toBe(true);
    expect(carrier1.emberChargeCount).toBe(0);
    expect(carrier1.hp).toBeLessThan(1000);
    expect(events1.some((e) => e.type === 'ember_detonate')).toBe(true);

    // 1b. Oversized finite globalEmberChargeCount clamps to 10_000 and deducts detonated finite carrier charges cleanly
    carrier1.emberChargeCount = 2;
    carrier1.emberChargeTicksLeft = 60;
    carrier1.hp = 1000;
    events1.length = 0;
    em1.globalEmberChargeCount = 20_000;
    em1.emberHoldFireTicks = 29;
    stepTurretPostFireExpansion(
      s1,
      { aimX: TURRET_X, aimY: 400, holdFire: false },
      false,
      false,
      false,
      events1,
      makeDirectDamageCallbacks(),
    );
    expect(em1.globalEmberChargeCount).toBe(9_998);
    expect(carrier1.emberChargeCount).toBe(0);
    expect(carrier1.hp).toBeLessThan(1000);

    // 2. Finite globalEmberChargeCount + carrier.emberChargeCount = Infinity -> clears corrupted carrier without Infinity damage or NaN global count
    const s2 = createSimState(14009);
    const em2 = getOrCreateExpansionMods(s2);
    em2.hasEmberDetonator = true;
    em2.emberFlatBlastDamage = 35;
    em2.emberBaseDamageScale = 0.14;
    em2.emberBlastRadiusRoadUnits = 95;
    em2.emberHoldFireTicks = 29;
    em2.emberHoldFireDetonateTicks = 30;
    em2.globalEmberChargeCount = 5;
    const carrier2 = makeTestAsher(802, 270, 400, 1000);
    carrier2.emberChargeCount = Number.POSITIVE_INFINITY;
    carrier2.emberChargeTicksLeft = 60;
    s2.ashers = [carrier2];
    const events2: SimEvent[] = [];
    stepTurretPostFireExpansion(
      s2,
      { aimX: TURRET_X, aimY: 400, holdFire: false },
      false,
      false,
      false,
      events2,
      makeDirectDamageCallbacks(),
    );
    expect(Number.isFinite(em2.globalEmberChargeCount)).toBe(true);
    expect(em2.globalEmberChargeCount).toBe(5);
    expect(carrier2.emberChargeCount).toBe(0);
    expect(carrier2.hp).toBe(1000);
  });
});

describe('Wave-21 Commit49 Retro Audit Fixes (P1-1, P1-2, P1-3, P2-1)', () => {
  function makeTestAsher(id: number, x: number, y: number, hp = 1000): Asher {
    return {
      id,
      kind: 'ash-dragger',
      name: '测试灰者',
      archetype: 'crawler',
      x,
      y,
      vx: 0,
      vy: 0,
      radius: 12,
      hp,
      maxHp: hp,
      shield: 0,
      maxShield: 0,
      armor: 0,
      hardness: 0,
      speed: 0,
      contactDamage: 5,
      reward: 5,
      isBoss: false,
      formIndex: 0,
      hitFlashMs: 0,
    };
  }

  function makeDirectDamageCallbacks(): ExpansionDamageCallbacks {
    return {
      applyDamage: (_state, asher, params) => {
        asher.hp = Math.max(0, asher.hp - params.rawDamage);
      },
    };
  }

  function makeTestProjectile(overrides: Partial<Projectile> = {}): Projectile {
    return {
      id: 9001,
      weaponId: 'ashlance',
      x: 270,
      y: 420,
      prevX: 270,
      prevY: 460,
      vx: -300,
      vy: -600,
      radius: 4,
      damage: 40,
      baseDamage: 40,
      isCrit: false,
      pierceLeft: 1,
      piercedCount: 0,
      bouncesLeft: 0,
      bouncedCount: 0,
      hitIds: [],
      lifeTicks: 120,
      ...overrides,
    };
  }

  it('P1-1: #36 stepTurretPostFireExpansion rebuilds globalEmberChargeCount on NaN/Infinity/negative and detonates living carriers', () => {
    for (const corruptedGlobal of [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      -7,
    ]) {
      const state = createSimState(21001);
      const em = getOrCreateExpansionMods(state);
      em.hasEmberDetonator = true;
      em.emberFlatBlastDamage = 30;
      em.emberBaseDamageScale = 0.14;
      em.emberBlastRadiusRoadUnits = 60;
      em.emberBurnDurationTicks = Number.POSITIVE_INFINITY;
      em.emberBurnDps = 10;
      em.emberHoldFireDetonateTicks = 30;
      em.emberHoldFireTicks = 10;
      em.globalEmberChargeCount = corruptedGlobal;

      const carrierA = makeTestAsher(101, 180, 360, 1000);
      carrierA.emberChargeCount = 2;
      carrierA.emberChargeTicksLeft = 60;
      const carrierB = makeTestAsher(102, 360, 360, 1000);
      carrierB.emberChargeCount = 3;
      carrierB.emberChargeTicksLeft = 60;
      const deadCarrier = makeTestAsher(103, 270, 360, 0);
      deadCarrier.emberChargeCount = 5;
      const badCarrier = makeTestAsher(104, 270, 200, 1000);
      badCarrier.emberChargeCount = Number.POSITIVE_INFINITY;
      badCarrier.emberChargeTicksLeft = 60;
      state.ashers = [carrierA, carrierB, deadCarrier, badCarrier];

      // Non-detonating tick immediately resyncs globalEmberChargeCount to living finite sum (2 + 3 = 5)
      const earlyEvents: SimEvent[] = [];
      stepTurretPostFireExpansion(
        state,
        { aimX: TURRET_X, aimY: 400, holdFire: false },
        false,
        false,
        false,
        earlyEvents,
        makeDirectDamageCallbacks(),
      );
      expect(em.globalEmberChargeCount).toBe(5);
      expect(earlyEvents.length).toBe(0);

      // Re-corrupt global count right before the detonation tick (29 -> 30): rebuilds and detonates cleanly
      em.globalEmberChargeCount = corruptedGlobal;
      em.emberHoldFireTicks = 29;
      const detEvents: SimEvent[] = [];
      stepTurretPostFireExpansion(
        state,
        { aimX: TURRET_X, aimY: 400, holdFire: false },
        false,
        false,
        false,
        detEvents,
        makeDirectDamageCallbacks(),
      );

      const emberEvs = detEvents.filter(
        (e): e is EmberDetonateEvent => e.type === 'ember_detonate',
      );
      expect(emberEvs.length).toBe(2);
      expect(emberEvs.every((e) => Number.isFinite(e.damage) && e.damage > 0)).toBe(true);
      expect(carrierA.emberChargeCount).toBe(0);
      expect(carrierB.emberChargeCount).toBe(0);
      expect(badCarrier.emberChargeCount).toBe(0);
      expect(carrierA.hp).toBeLessThan(1000);
      expect(carrierB.hp).toBeLessThan(1000);
      expect(badCarrier.hp).toBe(1000);
      expect(em.globalEmberChargeCount).toBe(0);
      // emberBurnDurationTicks = Infinity fell back to finite 66 ticks (not Infinity)
      expect(state.burnZones.length).toBe(2);
      for (const z of state.burnZones) {
        expect(Number.isFinite(z.remainingTicks)).toBe(true);
        expect(z.remainingTicks).toBe(66);
      }
    }
  });

  it('P1-2: #36 auto-overload attach/detonate path and releaseAsherEmberCharges sanitize NaN/Infinity fields', () => {
    // Part A: attachEmberChargeToTarget + detonateEmberTarget + detonateEmberAtPosition via onMainHitAsherExpansion
    const state = createSimState(21002);
    state.tick = 100;
    const em = getOrCreateExpansionMods(state);
    em.hasEmberDetonator = true;
    em.emberAttachCooldownTicks = 10;
    em.emberMaxGlobalCharges = Number.NaN;
    em.emberMaxChargesPerTarget = Number.NaN;
    em.emberChargeDurationTicks = Number.POSITIVE_INFINITY;
    em.emberFlatBlastDamage = 25;
    em.emberBaseDamageScale = 0.14;
    em.emberAutoOverloadDamageMult = 0.5;
    em.emberBlastRadiusRoadUnits = 60;
    em.emberBurnDurationTicks = Number.NaN;
    em.emberBurnDps = 10;
    em.globalEmberChargeCount = Number.POSITIVE_INFINITY;

    const target = makeTestAsher(201, 270, 400, 1000);
    target.emberChargeCount = Number.POSITIVE_INFINITY;
    target.emberLastAttachTick = Number.POSITIVE_INFINITY;
    state.ashers = [target];

    const attachEvents: SimEvent[] = [];
    onMainHitAsherExpansion(
      state,
      target,
      false,
      20,
      0,
      true,
      attachEvents,
      makeDirectDamageCallbacks(),
    );
    expect(target.emberChargeCount).toBe(1);
    expect(target.emberChargeTicksLeft).toBe(360);
    expect(target.emberLastAttachTick).toBe(100);
    expect(em.globalEmberChargeCount).toBe(1);
    expect(attachEvents.length).toBe(0);

    // Advance past attach cooldown and trigger 4-stack auto-overload with corrupted global count
    state.tick = 130;
    target.emberChargeCount = 3;
    em.globalEmberChargeCount = Number.NaN;
    const overloadEvents: SimEvent[] = [];
    onMainHitAsherExpansion(
      state,
      target,
      false,
      20,
      0,
      true,
      overloadEvents,
      makeDirectDamageCallbacks(),
    );
    const overloadEv = overloadEvents.find(
      (e): e is EmberDetonateEvent => e.type === 'ember_detonate',
    );
    expect(overloadEv).toBeDefined();
    expect(overloadEv!.charges).toBe(4);
    expect(Number.isFinite(overloadEv!.damage)).toBe(true);
    expect(overloadEv!.damage).toBeGreaterThan(0);
    expect(target.emberChargeCount).toBe(0);
    expect(target.emberChargeTicksLeft).toBe(0);
    expect(target.hp).toBeLessThan(1000);
    expect(Number.isFinite(em.globalEmberChargeCount)).toBe(true);
    expect(em.globalEmberChargeCount).toBe(0);

    // Part B: releaseAsherEmberCharges cleans NaN/Infinity/negative emberChargeCount, global count, and arcAnchorTicksLeft
    const relState = createSimState(21003);
    const relEm = getOrCreateExpansionMods(relState);
    relEm.hasEmberDetonator = true;

    const nanAsher = makeTestAsher(211, 270, 400, 100);
    nanAsher.emberChargeCount = Number.NaN;
    nanAsher.emberChargeTicksLeft = 90;
    nanAsher.arcAnchorTicksLeft = Number.NaN;
    relEm.globalEmberChargeCount = Number.POSITIVE_INFINITY;
    releaseAsherEmberCharges(relState, nanAsher);
    expect(nanAsher.emberChargeCount).toBe(0);
    expect(nanAsher.emberChargeTicksLeft).toBe(0);
    expect(nanAsher.arcAnchorTicksLeft).toBe(0);
    expect(relEm.globalEmberChargeCount).toBe(0);

    const infAsher = makeTestAsher(212, 270, 400, 100);
    infAsher.emberChargeCount = Number.POSITIVE_INFINITY;
    infAsher.emberChargeTicksLeft = 90;
    infAsher.arcAnchorTicksLeft = -5;
    relEm.globalEmberChargeCount = 5;
    releaseAsherEmberCharges(relState, infAsher);
    expect(infAsher.emberChargeCount).toBe(0);
    expect(infAsher.emberChargeTicksLeft).toBe(0);
    expect(infAsher.arcAnchorTicksLeft).toBe(0);
    expect(relEm.globalEmberChargeCount).toBe(5);

    const negAsher = makeTestAsher(213, 270, 400, 100);
    negAsher.emberChargeCount = -3;
    negAsher.emberChargeTicksLeft = 40;
    negAsher.arcAnchorTicksLeft = Number.POSITIVE_INFINITY;
    relEm.globalEmberChargeCount = 4;
    releaseAsherEmberCharges(relState, negAsher);
    expect(negAsher.emberChargeCount).toBe(0);
    expect(negAsher.emberChargeTicksLeft).toBe(0);
    expect(negAsher.arcAnchorTicksLeft).toBe(0);
    expect(relEm.globalEmberChargeCount).toBe(4);

    const finiteAsher = makeTestAsher(214, 270, 400, 100);
    finiteAsher.emberChargeCount = 2;
    finiteAsher.emberChargeTicksLeft = 40;
    relEm.globalEmberChargeCount = Number.NaN;
    releaseAsherEmberCharges(relState, finiteAsher);
    expect(finiteAsher.emberChargeCount).toBe(0);
    expect(finiteAsher.emberChargeTicksLeft).toBe(0);
    expect(relEm.globalEmberChargeCount).toBe(0);
  });

  it('P1-3: #28/#29 computePierceAndBankshotMult and commitGuardrailBounce sanitize NaN/Infinity stacks, bounces, and pierce', () => {
    const state = createSimState(21004);
    const em = getOrCreateExpansionMods(state);
    em.hasSkewerRupture = true;
    em.skewerFirstHitDamageMult = 0.94;
    em.skewerPerPierceBonus = 0.22;
    em.skewerTotalPierceRampHardCap = 100;

    // 1. skewerMaxRampStacks = NaN falls back to 4 (not NaN mult)
    em.skewerMaxRampStacks = Number.NaN;
    const projNan = makeTestProjectile({ piercedCount: 2, hitIds: [1, 2] });
    const multNan = computePierceAndBankshotMult(state, projNan, 2, true);
    expect(Number.isFinite(multNan)).toBe(true);
    expect(multNan).toBeCloseTo(1 + 2 * 0.22, 6);

    // 2. skewerMaxRampStacks = Infinity falls back to 4 (capped at 4 stacks, not 20)
    em.skewerMaxRampStacks = Number.POSITIVE_INFINITY;
    const projInf = makeTestProjectile({ piercedCount: 20, hitIds: [1] });
    const multInf = computePierceAndBankshotMult(state, projInf, 20, true);
    expect(Number.isFinite(multInf)).toBe(true);
    expect(multInf).toBeCloseTo(1 + 4 * 0.22, 6);

    // 3. commitGuardrailBounce sanitizes Infinity/NaN wallBouncesLeft, pierceLeft, guardrailBankedPierceBonus
    em.guardrailBankedPierceBonus = Number.POSITIVE_INFINITY;
    const bounceInfProj = makeTestProjectile({
      wallBouncesLeft: Number.POSITIVE_INFINITY,
      pierceLeft: Number.NaN,
    });
    const bounceEvents1: SimEvent[] = [];
    commitGuardrailBounce(state, bounceInfProj, 'left', bounceEvents1);
    expect(bounceInfProj.wallBouncesLeft).toBe(0);
    expect(bounceInfProj.pierceLeft).toBe(1);
    expect(bounceInfProj.hasWallBounced).toBe(true);
    expect(bounceEvents1.some((e) => e.type === 'guardrail_bounce')).toBe(true);

    em.guardrailBankedPierceBonus = Number.NaN;
    const bounceNanProj = makeTestProjectile({
      wallBouncesLeft: Number.NaN,
      pierceLeft: Number.POSITIVE_INFINITY,
    });
    commitGuardrailBounce(state, bounceNanProj, 'right', []);
    expect(bounceNanProj.wallBouncesLeft).toBe(0);
    expect(bounceNanProj.pierceLeft).toBe(1);

    // 4. Oversized finite wallBouncesLeft / pierceLeft / guardrailBankedPierceBonus clamp to bounds
    em.guardrailBankedPierceBonus = 200;
    const bounceHugeProj = makeTestProjectile({
      wallBouncesLeft: 500,
      pierceLeft: 5_000,
      piercedCount: 5_000,
    });
    commitGuardrailBounce(state, bounceHugeProj, 'left', []);
    expect(bounceHugeProj.wallBouncesLeft).toBe(99);
    expect(bounceHugeProj.pierceLeft).toBe(1_050);
    expect(bounceHugeProj.piercedCount).toBe(0);
    expect(bounceHugeProj.totalPiercedCount).toBe(1_000);

    // 4b. Core Slice AJ (R76-4): commitGuardrailBounce sanitizes NaN/Infinity totalPiercedCount & hashSimState hashes divergent totalPiercedCount conditionally
    const bounceDirtyTotal = makeTestProjectile({
      piercedCount: Number.NaN,
      totalPiercedCount: Number.POSITIVE_INFINITY,
    });
    commitGuardrailBounce(state, bounceDirtyTotal, 'right', []);
    expect(bounceDirtyTotal.piercedCount).toBe(0);
    expect(bounceDirtyTotal.totalPiercedCount).toBeUndefined();

    const hashProbeState = createSimState(210040);
    const hashProj = makeTestProjectile({ piercedCount: 0, hasWallBounced: true });
    hashProbeState.projectiles.push(hashProj);
    const hBase = hashSimState(hashProbeState);
    hashProj.totalPiercedCount = 0;
    expect(hashSimState(hashProbeState)).toBe(hBase);
    hashProj.totalPiercedCount = 1;
    expect(hashSimState(hashProbeState)).not.toBe(hBase);

    // 5. Wave-21 R1 P2: prepareGuardrailWallContact fails closed on NaN/Infinity wallBouncesLeft and NaN bouncedCount
    for (const badOverrides of [
      { wallBouncesLeft: Number.NaN, bouncedCount: 0 },
      { wallBouncesLeft: Number.POSITIVE_INFINITY, bouncedCount: 0 },
      { wallBouncesLeft: 1, bouncedCount: Number.NaN },
    ]) {
      const outsideX = state.world.roadLeft - 5;
      const wallProj = makeTestProjectile({
        x: outsideX,
        prevX: state.world.roadLeft + 10,
        y: 420,
        prevY: 440,
        ...badOverrides,
      });
      expect(prepareGuardrailWallContact(state, wallProj, 20)).toBeNull();
      expect(wallProj.x).toBe(outsideX);
    }
  });

  it('P2-1 (1): #50 onBarrierAbsorbedExpansion fails closed on NaN cooldown and sanitizes NaN/Infinity reset ticks', () => {
    const state = createSimState(21005);
    const em = getOrCreateExpansionMods(state);
    em.hasBulwarkSlam = true;
    em.bulwarkAbsorbThreshold = 14;
    em.bulwarkMinShatterAbsorb = 10;
    em.bulwarkMaxCycleAbsorbCap = 36;
    em.bulwarkAbsorbedAccum = 0;
    em.bulwarkBaseDamage = 65;
    em.bulwarkDamagePerAbsorbed = 1.2;
    em.bulwarkSlamRadiusRoadUnits = 320;
    em.bulwarkKnockbackRoadUnits = 0;

    const target = makeTestAsher(301, TURRET_X, DEFENSE_LINE_Y - 80, 500);
    state.ashers = [target];

    // 1. NaN cooldown must fail closed (no slam)
    em.bulwarkCooldownTicks = Number.NaN;
    const nanCdEvents: SimEvent[] = [];
    const triggeredOnNan = onBarrierAbsorbedExpansion(
      state,
      20,
      30,
      10,
      nanCdEvents,
      makeDirectDamageCallbacks(),
    );
    expect(triggeredOnNan).toBe(false);
    expect(nanCdEvents.length).toBe(0);
    expect(target.hp).toBe(500);

    // 2. NaN and Infinity bulwarkCooldownResetTicks fall back to finite 168 (main's rebalanced default)
    for (const badReset of [Number.NaN, Number.POSITIVE_INFINITY]) {
      em.bulwarkCooldownTicks = 0;
      em.bulwarkAbsorbedAccum = 0;
      em.bulwarkCooldownResetTicks = badReset;
      const events: SimEvent[] = [];
      const triggered = onBarrierAbsorbedExpansion(
        state,
        20,
        30,
        10,
        events,
        makeDirectDamageCallbacks(),
      );
      expect(triggered).toBe(true);
      expect(em.bulwarkCooldownTicks).toBe(168);
      expect(events.some((e) => e.type === 'bulwark_slam')).toBe(true);
    }
  });

  it('P2-1 (2): #43 handlePainShackleMainHit fails closed on NaN link timers and sanitizes NaN/Infinity duration & link cap', () => {
    // 1. NaN remainingTicks or NaN cooldownTicksLeft must NOT propagate damage
    const state = createSimState(21006);
    state.tick = 100;
    const em = getOrCreateExpansionMods(state);
    em.hasPainShackle = true;
    em.shackleLinkTimeoutTicks = 150;
    em.shackleLinkMaxDistRoadUnits = 210;
    em.shackleDurationTicks = 300;
    em.shackleMaxActiveLinks = 3;
    em.shackleTransferRatio = 0.5;
    em.shackleMaxBaseDamageCapMult = 2.0;

    const a = makeTestAsher(401, 240, 400, 1000);
    const b = makeTestAsher(402, 290, 400, 1000);
    state.ashers = [a, b];

    state.painShackles = [
      { id: 1, aId: a.id, bId: b.id, remainingTicks: Number.NaN, maxTicks: 300, cooldownTicksLeft: 0 },
    ];
    const nanRemEvents: SimEvent[] = [];
    onMainHitAsherExpansion(state, a, false, 40, 0, true, nanRemEvents, makeDirectDamageCallbacks());
    expect(b.hp).toBe(1000);
    expect(nanRemEvents.some((e) => e.type === 'arc_chain')).toBe(false);

    state.painShackles = [
      { id: 2, aId: a.id, bId: b.id, remainingTicks: 200, maxTicks: 300, cooldownTicksLeft: Number.NaN },
    ];
    const nanCdEvents: SimEvent[] = [];
    onMainHitAsherExpansion(state, a, false, 40, 0, true, nanCdEvents, makeDirectDamageCallbacks());
    expect(b.hp).toBe(1000);
    expect(nanCdEvents.some((e) => e.type === 'arc_chain')).toBe(false);

    // 2. NaN/Infinity shackleDurationTicks & shackleMaxActiveLinks fall back to finite 360 (main's default) and cap 3
    const capState = createSimState(21007);
    capState.tick = 200;
    const capEm = getOrCreateExpansionMods(capState);
    capEm.hasPainShackle = true;
    capEm.shackleLinkTimeoutTicks = Number.NaN;
    capEm.shackleLinkMaxDistRoadUnits = 210;
    capEm.shackleDurationTicks = Number.POSITIVE_INFINITY;
    capEm.shackleMaxActiveLinks = Number.NaN;
    capEm.shackleTransferRatio = 0.5;
    capEm.shackleMaxBaseDamageCapMult = 2.0;

    const ashers = Array.from({ length: 8 }, (_, idx) =>
      makeTestAsher(500 + idx, 200 + (idx % 4) * 30, 380 + Math.floor(idx / 4) * 30, 1000),
    );
    capState.ashers = ashers;
    const cb = makeDirectDamageCallbacks();
    for (let pair = 0; pair < 4; pair += 1) {
      capState.tick += 200;
      onMainHitAsherExpansion(capState, ashers[pair * 2]!, false, 20, 0, true, [], cb);
      capState.tick += 1;
      onMainHitAsherExpansion(capState, ashers[pair * 2 + 1]!, false, 20, 0, true, [], cb);
    }
    expect(capState.painShackles).toBeDefined();
    const activeShackles = capState.painShackles ?? [];
    expect(activeShackles.length).toBe(3);
    for (const link of activeShackles) {
      expect(link.remainingTicks).toBe(360);
      expect(link.maxTicks).toBe(360);
      expect(Number.isFinite(link.cooldownTicksLeft ?? 0)).toBe(true);
    }
  });

  it('P2-1 (3): #37 fuel-air detonation fails closed on NaN counters/grace/zone fields and sanitizes NaN/Infinity maxPerTick', () => {
    const state = createSimState(21008);
    state.tick = 100;
    const em = getOrCreateExpansionMods(state);
    em.hasScorchFuelAir = true;
    em.fuelAirMaxDetonationsPerTick = 2;
    em.fuelAirArmingGraceTicks = 15;
    em.fuelAirBlastRadiusMult = 1.45;
    em.fuelAirMaxBlastRadiusPx = 165;
    em.fuelAirRemainingBurnRatio = 1.65;
    em.fuelAirFlatBonusDamage = 34;
    em.fuelAirMinDamageCap = 110;
    em.fuelAirMaxBaseDamageCapMult = 2.0;
    em.fuelAirArmorShred = 0.5;

    const target = makeTestAsher(601, 270, 400, 1000);
    state.ashers = [target];
    const healthyZone = {
      id: 1,
      x: 270,
      y: 400,
      radius: 40,
      dps: 12,
      remainingTicks: 120,
      maxTicks: 120,
      createdAtTick: 50,
    };

    // 1. NaN fuelAirDetonationsThisTick must fail closed
    state.burnZones = [{ ...healthyZone }];
    em.fuelAirDetonationsThisTick = Number.NaN;
    const nanUsedEvents: SimEvent[] = [];
    expect(
      checkMortarFuelAirDetonationExpansion(
        state,
        270,
        400,
        40,
        nanUsedEvents,
        makeDirectDamageCallbacks(),
      ),
    ).toBe(false);
    expect(nanUsedEvents.length).toBe(0);
    expect(state.burnZones.length).toBe(1);

    // 2. NaN fuelAirMaxDetonationsPerTick falls back to 2 -> blocked when already used 2
    state.burnZones = [{ ...healthyZone }];
    em.fuelAirMaxDetonationsPerTick = Number.NaN;
    em.fuelAirDetonationsThisTick = 2;
    expect(
      checkMortarFuelAirDetonationExpansion(state, 270, 400, 40, [], makeDirectDamageCallbacks()),
    ).toBe(false);
    expect(state.burnZones.length).toBe(1);

    // 3. NaN fuelAirArmingGraceTicks falls back to 15 -> blocks newly created burnZone (age 0)
    state.burnZones = [{ ...healthyZone, createdAtTick: 100 }];
    em.fuelAirMaxDetonationsPerTick = 2;
    em.fuelAirDetonationsThisTick = 0;
    em.fuelAirArmingGraceTicks = Number.NaN;
    expect(
      checkMortarFuelAirDetonationExpansion(state, 270, 400, 40, [], makeDirectDamageCallbacks()),
    ).toBe(false);
    expect(state.burnZones.length).toBe(1);

    // 4. Corrupted zone fields (NaN remainingTicks/dps/radius) must never emit NaN damage/radius
    em.fuelAirArmingGraceTicks = 15;
    for (const badZone of [
      { ...healthyZone, remainingTicks: Number.NaN },
      { ...healthyZone, dps: Number.NaN },
      { ...healthyZone, radius: Number.NaN },
    ]) {
      state.burnZones = [badZone];
      em.fuelAirDetonationsThisTick = 0;
      const badZoneEvents: SimEvent[] = [];
      const res = checkMortarFuelAirDetonationExpansion(
        state,
        270,
        400,
        40,
        badZoneEvents,
        makeDirectDamageCallbacks(),
      );
      expect(res).toBe(false);
      const blasts = badZoneEvents.filter(
        (e): e is FuelAirBlastEvent => e.type === 'fuel_air_blast',
      );
      expect(blasts.length).toBe(0);
      expect(Number.isFinite(target.hp)).toBe(true);
    }
  });

  it('P2-1 (4): #42 arc conductor fails closed on NaN cooldown and sanitizes NaN/Infinity hops, cooldown reset, and anchor caps', () => {
    // 1. Pylon relay hitting two anchored targets with NaN arcDischargeCooldownDurationTicks:
    //    first conductor chain must write finite cooldown 12 (not NaN) so the second anchored target cannot fail-open on the same tick
    const state = createSimState(21009);
    state.tick = 100;
    const em = getOrCreateExpansionMods(state);
    em.hasArcPylon = true;
    em.pylonRelayRadiusRoadUnits = 200;
    em.pylonRelayMaxTargets = 2;
    em.pylonRelayDamageRatio = 0.5;
    em.pylonRelayCooldownDurationTicks = 24;
    em.pylonGlobalRelayCooldownTicks = 0;
    em.hasArcConductor = true;
    em.arcChainRadiusRoadUnits = 100; // 75px: each anchored target reaches only its own nearby extra target
    em.arcDamageRatio = 0.45;
    em.arcMaxHops = 4;
    em.arcDischargeCooldownTicks = 0;
    em.arcDischargeCooldownDurationTicks = Number.NaN;

    state.deployables = [
      {
        id: 1,
        kind: 'arc_pylon',
        x: 270,
        y: 420,
        radius: 18,
        permanent: false,
        remainingTicks: 300,
        maxTicks: 600,
        actionCooldownTicks: 60,
        relayCooldownTicks: 0,
        hp: 100,
        maxHp: 100,
        createdAtTick: 1,
        side: 0,
      },
    ];
    const anchored1 = makeTestAsher(701, 180, 400, 1000);
    anchored1.arcAnchorTicksLeft = 200;
    const anchored2 = makeTestAsher(702, 360, 400, 1000);
    anchored2.arcAnchorTicksLeft = 200;
    const extra1 = makeTestAsher(703, 150, 360, 1000);
    extra1.arcAnchorTicksLeft = 200;
    const extra2 = makeTestAsher(704, 390, 360, 1000);
    extra2.arcAnchorTicksLeft = 200;
    state.ashers = [anchored1, anchored2, extra1, extra2];

    const proj = makeTestProjectile({ x: 270, y: 420, prevX: 270, prevY: 460 });
    const relayEvents: SimEvent[] = [];
    expect(
      checkProjectilePylonRelayExpansion(state, proj, relayEvents, makeDirectDamageCallbacks()),
    ).toBe('relayed');
    const conductorEvents = relayEvents.filter(
      (e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'conductor',
    );
    expect(conductorEvents.length).toBe(1);
    // Cooldown reset fell back to finite 12 (never NaN), preventing second conductor trigger on same tick
    expect(em.arcDischargeCooldownTicks).toBe(12);
    // Anchored2 & extra2 were NOT consumed by a second fail-open conductor chain
    expect(anchored2.arcAnchorTicksLeft).toBe(200);
    expect(extra2.arcAnchorTicksLeft).toBe(200);

    // 2. Direct hit on anchored target with arcMaxHops = NaN & arcDischargeCooldownDurationTicks = Infinity
    const chainState = createSimState(21010);
    chainState.tick = 150;
    const chainEm = getOrCreateExpansionMods(chainState);
    chainEm.hasArcConductor = true;
    chainEm.arcChainRadiusRoadUnits = 250;
    chainEm.arcDamageRatio = 0.45;
    chainEm.arcMaxHops = Number.NaN;
    chainEm.arcDischargeCooldownTicks = 0;
    chainEm.arcDischargeCooldownDurationTicks = Number.POSITIVE_INFINITY;

    const startAsher = makeTestAsher(710, 270, 400, 1000);
    startAsher.arcAnchorTicksLeft = 200;
    const chainTargets = Array.from({ length: 6 }, (_, idx) => {
      const a = makeTestAsher(711 + idx, 270, 380 - idx * 20, 1000);
      a.arcAnchorTicksLeft = 200;
      return a;
    });
    chainState.ashers = [startAsher, ...chainTargets];
    const chainEvents: SimEvent[] = [];
    onMainHitAsherExpansion(
      chainState,
      startAsher,
      true,
      50,
      0,
      true,
      chainEvents,
      makeDirectDamageCallbacks(),
    );
    const arcs = chainEvents.filter(
      (e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'conductor',
    );
    expect(arcs.length).toBe(4);
    expect(chainEm.arcDischargeCooldownTicks).toBe(12);

    // 2b. NaN arcDischargeCooldownTicks must fail closed (0 conductor hops)
    chainEm.arcDischargeCooldownTicks = Number.NaN;
    const blockedStart = makeTestAsher(720, 270, 400, 1000);
    blockedStart.arcAnchorTicksLeft = 200;
    const blockedNext = makeTestAsher(721, 270, 380, 1000);
    blockedNext.arcAnchorTicksLeft = 200;
    chainState.ashers = [blockedStart, blockedNext];
    const nanCdEvents: SimEvent[] = [];
    onMainHitAsherExpansion(
      chainState,
      blockedStart,
      true,
      50,
      0,
      true,
      nanCdEvents,
      makeDirectDamageCallbacks(),
    );
    expect(nanCdEvents.some((e) => e.type === 'arc_chain')).toBe(false);
    expect(blockedNext.hp).toBe(1000);

    // 2c. Wave-21 R1 P1: neighbor with arcAnchorTicksLeft = NaN must NOT be arc-chained
    chainEm.arcDischargeCooldownTicks = 0;
    const startClean = makeTestAsher(722, 270, 400, 1000);
    startClean.arcAnchorTicksLeft = 200;
    const nanAnchorNeighbor = makeTestAsher(723, 270, 380, 1000);
    nanAnchorNeighbor.arcAnchorTicksLeft = Number.NaN;
    chainState.ashers = [startClean, nanAnchorNeighbor];
    const nanNeighborEvents: SimEvent[] = [];
    onMainHitAsherExpansion(
      chainState,
      startClean,
      true,
      50,
      0,
      true,
      nanNeighborEvents,
      makeDirectDamageCallbacks(),
    );
    expect(nanNeighborEvents.some((e) => e.type === 'arc_chain')).toBe(false);
    expect(nanAnchorNeighbor.hp).toBe(1000);
    expect(chainEm.arcDischargeCooldownTicks).toBe(0);

    // 3. plantArcAnchorOnAsher with NaN/Infinity arcAnchorDurationTicks & arcMaxGlobalAnchors caps at 8 and duration 270
    const anchorState = createSimState(21011);
    anchorState.tick = 200;
    const anchorEm = getOrCreateExpansionMods(anchorState);
    anchorEm.hasArcConductor = true;
    anchorEm.arcAnchorDurationTicks = Number.POSITIVE_INFINITY;
    anchorEm.arcMaxGlobalAnchors = Number.NaN;
    const anchorAshers = Array.from({ length: 10 }, (_, idx) =>
      makeTestAsher(750 + idx, 180 + idx * 20, 400, 1000),
    );
    anchorState.ashers = anchorAshers;
    const cb = makeDirectDamageCallbacks();
    for (let i = 0; i < anchorAshers.length; i += 1) {
      anchorState.tick += 1;
      onMainHitAsherExpansion(anchorState, anchorAshers[i]!, false, 20, 0, true, [], cb);
    }
    const activeAnchors = anchorAshers.filter((a) => (a.arcAnchorTicksLeft ?? 0) > 0);
    expect(activeAnchors.length).toBe(8);
    for (const a of activeAnchors) {
      expect(a.arcAnchorTicksLeft).toBe(270);
    }

    // 3b. Wave-21 R1 P2: corrupted NaN arcAnchorTicksLeft enemy with earliest tick MUST NOT trick plantArcAnchorOnAsher eviction into exceeding maxAnchors
    anchorEm.arcMaxGlobalAnchors = 2;
    anchorState.tick = 300;
    const corruptedAnchor = makeTestAsher(780, 200, 400, 1000);
    corruptedAnchor.arcAnchorTicksLeft = Number.NaN;
    corruptedAnchor.arcAnchorAttachedTick = 1;
    const validAnchor1 = makeTestAsher(781, 220, 400, 1000);
    validAnchor1.arcAnchorTicksLeft = 200;
    validAnchor1.arcAnchorAttachedTick = 10;
    const validAnchor2 = makeTestAsher(782, 240, 400, 1000);
    validAnchor2.arcAnchorTicksLeft = 200;
    validAnchor2.arcAnchorAttachedTick = 20;
    const newAnchorTarget = makeTestAsher(783, 260, 400, 1000);
    anchorState.ashers = [corruptedAnchor, validAnchor1, validAnchor2, newAnchorTarget];
    onMainHitAsherExpansion(anchorState, newAnchorTarget, false, 20, 0, true, [], cb);
    const validAfterEvict = anchorState.ashers.filter((a) => (a.arcAnchorTicksLeft ?? 0) > 0);
    expect(validAfterEvict.length).toBe(2);
    expect(validAfterEvict.map((a) => a.id)).toEqual([782, 783]);
  });

  it('P2-1 (5): #49/#28 onMainHitAsherExpansion sanitizes NaN/Infinity aegis counters/reset and skewer rupture fields', () => {
    const state = createSimState(21012);
    const em = getOrCreateExpansionMods(state);
    em.hasAegisDischarge = true;
    em.aegisMaxShieldForgedPerTide = 36;
    em.aegisForgedInTide = 0;
    em.aegisShieldRefillAmount = 4;
    em.aegisMinMaxBarrier = 48;
    em.aegisHitsPerRefill = Number.NaN;
    em.aegisForgeCooldownResetTicks = Number.NaN;
    em.aegisHitCounter = Number.NaN;
    em.aegisForgeCooldownTicks = 0;

    em.hasSkewerRupture = true;
    em.skewerRuptureDurationTicks = Number.POSITIVE_INFINITY;
    em.skewerRuptureIncomingBonus = 0.18;

    const target = makeTestAsher(801, 270, 400, 1000);
    target.ruptureBonusRatio = Number.NaN;
    state.ashers = [target];

    // Hit 1: heals aegisHitCounter (NaN -> 1), sanitizes skewer rupture duration (Infinity -> 240) and bonusRatio (NaN -> 0.18)
    onMainHitAsherExpansion(
      state,
      target,
      false,
      25,
      1,
      true,
      [],
      makeDirectDamageCallbacks(),
      0,
      true,
    );
    expect(em.aegisHitCounter).toBe(1);
    expect(state.cardMods.ventBarrierHp).toBe(0);
    expect(target.ruptureMarkTicksLeft).toBe(240);
    expect(target.ruptureBonusRatio).toBeCloseTo(0.18, 6);

    // Hit 2: reaches fallback hitsPerRefill (2), forges +4 barrier, writes finite cooldown reset 27
    target.ruptureBonusRatio = Number.POSITIVE_INFINITY;
    em.skewerRuptureDurationTicks = Number.NaN;
    onMainHitAsherExpansion(
      state,
      target,
      false,
      25,
      1,
      true,
      [],
      makeDirectDamageCallbacks(),
      0,
      true,
    );
    expect(em.aegisHitCounter).toBe(0);
    expect(em.aegisForgeCooldownTicks).toBe(27);
    expect(state.cardMods.ventBarrierHp).toBe(4);
    expect(target.ruptureMarkTicksLeft).toBe(240);
    expect(target.ruptureBonusRatio).toBeCloseTo(0.18, 6);

    // NaN forge cooldown fails closed (does not increment counter or forge)
    em.aegisForgeCooldownTicks = Number.NaN;
    onMainHitAsherExpansion(
      state,
      target,
      false,
      25,
      1,
      true,
      [],
      makeDirectDamageCallbacks(),
      0,
      true,
    );
    expect(em.aegisHitCounter).toBe(0);
    expect(state.cardMods.ventBarrierHp).toBe(4);

    // Infinity aegisForgeCooldownResetTicks falls back to finite 27
    em.aegisForgeCooldownTicks = 0;
    em.aegisHitCounter = 1;
    em.aegisHitsPerRefill = 2;
    em.aegisForgeCooldownResetTicks = Number.POSITIVE_INFINITY;
    onMainHitAsherExpansion(
      state,
      target,
      false,
      25,
      1,
      true,
      [],
      makeDirectDamageCallbacks(),
      0,
      true,
    );
    expect(em.aegisForgeCooldownTicks).toBe(27);
    expect(state.cardMods.ventBarrierHp).toBe(8);
  });
});

describe('R2-A: Onboarding Tide-1 teaching draft curve (enableOnboardingT1Draft)', () => {
  const starterPool = resolveUnlockedUpgradeCards(
    STARTER_CARD_IDS,
    ALL_IMPLEMENTED_UPGRADE_CARDS,
  );
  const trapSet = new Set<string>(ONBOARDING_T1_TRAP_CARD_IDS);

  it('exports frozen teaching buckets & trap card IDs covering starter-unlocked, minTide 1, ashrain-eligible cards', () => {
    expect(Object.isFrozen(ONBOARDING_T1_TEACHING_BUCKETS)).toBe(true);
    expect(Object.isFrozen(ONBOARDING_T1_TRAP_CARD_IDS)).toBe(true);
    expect(ONBOARDING_T1_TEACHING_BUCKETS).toEqual([
      ['chassis-kill-vent', 'chassis-quench-discharge'],
      ['ballistics-ricochet-edge', 'ballistics-arc-conductor'],
      ['survival-ablative-plates', 'chassis-shoulder-autocannon'],
    ]);
    for (const bucket of ONBOARDING_T1_TEACHING_BUCKETS) {
      expect(Object.isFrozen(bucket)).toBe(true);
      for (const id of bucket) {
        const card = ALL_CARD_BY_ID[id];
        expect(card, `teaching card ${id} must exist`).toBeDefined();
        expect(META_GATED_CARD_IDS.has(id)).toBe(false);
        expect(card!.draftPolicy.minTide).toBe(1);
        expect(card!.draftPolicy.excludedTurrets ?? []).not.toContain('ashrain');
        expect(trapSet.has(id)).toBe(false);
      }
    }
    expect(ONBOARDING_T1_TRAP_CARD_IDS).toEqual([
      'tide-blood-surge',
      'survival-redline-adrenaline',
      'chassis-overheat-blast',
      'survival-emergency-purge-shield',
      'survival-aegis-discharge',
      'ballistics-sniper-horizon',
      'chassis-gearshift-surge',
      'tide-glass-bounty',
      'survival-trench-baffle',
      'chassis-choke-bore-sabot',
    ]);
    for (const id of ONBOARDING_T1_TRAP_CARD_IDS) {
      expect(ALL_CARD_BY_ID[id], `trap card ${id} must exist`).toBeDefined();
    }
  });

  it('100-seed sweep guarantees 1 card per archetype bucket, 0 traps, varied slot order, and full determinism + JSON round-trip hash equality', () => {
    const seenCardIds = new Set<string>();
    const seenSlotOrders = new Set<string>();

    for (let seed = 1; seed <= 100; seed += 1) {
      const simA = createSimState(seed, {
        upgradeCards: starterPool,
        enableOnboardingT1Draft: true,
      });
      const simB = createSimState(seed, {
        upgradeCards: starterPool,
        enableOnboardingT1Draft: true,
      });

      expect(simA.enableOnboardingT1Draft).toBe(true);
      expect(hashSimState(simA)).toBe(hashSimState(simB));

      // JSON round-trip before roll preserves flag and hash identically
      const roundTrippedBefore = JSON.parse(JSON.stringify(simA)) as SimState;
      expect(roundTrippedBefore.enableOnboardingT1Draft).toBe(true);
      expect(hashSimState(roundTrippedBefore)).toBe(hashSimState(simA));

      const choicesA = rollUpgradeChoices(simA, 3);
      const choicesB = rollUpgradeChoices(simB, 3);

      expect(choicesA).toEqual(choicesB);
      expect(hashSimState(simA)).toBe(hashSimState(simB));
      expect(hashSimState(JSON.parse(JSON.stringify(simA)) as SimState)).toBe(hashSimState(simA));

      expect(choicesA.length).toBe(3);
      expect(new Set(choicesA.map((c) => c.id)).size).toBe(3);

      const bucketIndices: number[] = [];
      for (const choice of choicesA) {
        expect(trapSet.has(choice.id)).toBe(false);
        seenCardIds.add(choice.id);
        const bucketIdx = ONBOARDING_T1_TEACHING_BUCKETS.findIndex((b) => b.includes(choice.id));
        expect(bucketIdx).toBeGreaterThanOrEqual(0);
        bucketIndices.push(bucketIdx);
      }
      // Exactly 1 card from each of the 3 teaching buckets
      expect([...bucketIndices].sort((a, b) => a - b)).toEqual([0, 1, 2]);
      seenSlotOrders.add(bucketIndices.join(','));
    }

    // All 6 teaching cards should appear and slot permutation must vary across 100 seeds
    for (const bucket of ONBOARDING_T1_TEACHING_BUCKETS) {
      for (const id of bucket) {
        expect(seenCardIds.has(id)).toBe(true);
      }
    }
    expect(seenSlotOrders.size).toBeGreaterThanOrEqual(4);
  });

  it('produces bit-identical hashes & choices when enableOnboardingT1Draft is omitted or false, while differentiating true via sentinel', () => {
    let sawTrapOrNonTeachingInBaseline = false;
    const allTeachingIds = new Set<string>(ONBOARDING_T1_TEACHING_BUCKETS.flat());

    for (let seed = 1; seed <= 40; seed += 1) {
      const baseOmitted = createSimState(seed, { upgradeCards: starterPool });
      const baseFalse = createSimState(seed, {
        upgradeCards: starterPool,
        enableOnboardingT1Draft: false,
      });
      const onboardingTrue = createSimState(seed, {
        upgradeCards: starterPool,
        enableOnboardingT1Draft: true,
      });

      expect('enableOnboardingT1Draft' in baseOmitted).toBe(false);
      expect('enableOnboardingT1Draft' in baseFalse).toBe(false);
      expect(baseOmitted.enableOnboardingT1Draft).toBeUndefined();
      expect(baseFalse.enableOnboardingT1Draft).toBeUndefined();
      expect(hashSimState(baseOmitted)).toBe(hashSimState(baseFalse));
      expect(hashSimState(onboardingTrue)).not.toBe(hashSimState(baseOmitted));

      const choicesOmitted = rollUpgradeChoices(baseOmitted, 3);
      const choicesFalse = rollUpgradeChoices(baseFalse, 3);
      expect(choicesOmitted).toEqual(choicesFalse);
      expect(hashSimState(baseOmitted)).toBe(hashSimState(baseFalse));

      if (choicesOmitted.some((c) => !allTeachingIds.has(c.id))) {
        sawTrapOrNonTeachingInBaseline = true;
      }
    }
    expect(sawTrapOrNonTeachingInBaseline).toBe(true);
  });

  it('reverts to normal pool at Tide 3 or once any upgrade is applied, and keeps rollUpgradeChoices(sim, 99) and countEligibleUpgrades untouched', () => {
    const allTeachingIds = new Set<string>(ONBOARDING_T1_TEACHING_BUCKETS.flat());

    // 1. rollUpgradeChoices(sim, 99) and countEligibleUpgrades remain full-pool on Tide 1
    const inspectOnboarding = createSimState(7001, {
      upgradeCards: starterPool,
      enableOnboardingT1Draft: true,
    });
    const inspectBaseline = createSimState(7001, {
      upgradeCards: starterPool,
    });
    const expectedEligibleCount = countEligibleUpgrades(inspectBaseline);
    expect(countEligibleUpgrades(inspectOnboarding)).toBe(expectedEligibleCount);
    expect(expectedEligibleCount).toBeGreaterThan(6);
    const fullRoll = rollUpgradeChoices(inspectOnboarding, 99);
    expect(fullRoll.length).toBe(expectedEligibleCount);

    // 2. Tide 3 reverts to normal pool even if appliedUpgrades is empty
    let sawNonTeachingAtTide3 = false;
    for (let seed = 1; seed <= 30; seed += 1) {
      const sim = createSimState(seed, {
        upgradeCards: starterPool,
        enableOnboardingT1Draft: true,
      });
      sim.tide = 3;
      const choices = rollUpgradeChoices(sim, 3);
      expect(choices.length).toBe(3);
      if (choices.some((c) => !allTeachingIds.has(c.id))) {
        sawNonTeachingAtTide3 = true;
      }
    }
    expect(sawNonTeachingAtTide3).toBe(true);

    // 3. Tide 1 with appliedUpgrades.length > 0 reverts to normal pool
    let sawNonTeachingAfterPick = false;
    for (let seed = 1; seed <= 30; seed += 1) {
      const sim = createSimState(seed, {
        upgradeCards: starterPool,
        enableOnboardingT1Draft: true,
      });
      expect(applyUpgradeCard(sim, 'chassis-kill-vent')).toBe(true);
      const choices = rollUpgradeChoices(sim, 3);
      expect(choices.length).toBe(3);
      if (choices.some((c) => !allTeachingIds.has(c.id))) {
        sawNonTeachingAfterPick = true;
      }
    }
    expect(sawNonTeachingAfterPick).toBe(true);
  });

  it('falls back gracefully on custom pools by prioritizing non-trap cards before trap cards', () => {
    // Pool with 1 teaching card + 2 safe non-teaching cards + 4 trap cards -> 0 traps ever picked
    const customSafePool = [
      ALL_CARD_BY_ID['chassis-kill-vent']!,
      ALL_CARD_BY_ID['ballistics-gravity-tether']!,
      ALL_CARD_BY_ID['chassis-charge-capacitor']!,
      ALL_CARD_BY_ID['tide-blood-surge']!,
      ALL_CARD_BY_ID['survival-redline-adrenaline']!,
      ALL_CARD_BY_ID['chassis-overheat-blast']!,
      ALL_CARD_BY_ID['survival-emergency-purge-shield']!,
    ];

    for (let seed = 1; seed <= 50; seed += 1) {
      const sim = createSimState(seed, {
        upgradeCards: customSafePool,
        enableOnboardingT1Draft: true,
      });
      const choices = rollUpgradeChoices(sim, 3);
      expect(choices.length).toBe(3);
      const ids = choices.map((c) => c.id);
      expect(ids).toContain('chassis-kill-vent');
      expect(ids).toContain('ballistics-gravity-tether');
      expect(ids).toContain('chassis-charge-capacitor');
      for (const id of ids) {
        expect(trapSet.has(id)).toBe(false);
      }
    }

    // Pool with only 1 teaching + 1 safe + 2 traps -> fills 3rd slot from trap cards instead of under-filling
    const forcedTrapPool = [
      ALL_CARD_BY_ID['chassis-kill-vent']!,
      ALL_CARD_BY_ID['ballistics-gravity-tether']!,
      ALL_CARD_BY_ID['tide-blood-surge']!,
      ALL_CARD_BY_ID['survival-redline-adrenaline']!,
    ];
    const forcedSim = createSimState(99, {
      upgradeCards: forcedTrapPool,
      enableOnboardingT1Draft: true,
    });
    const forcedChoices = rollUpgradeChoices(forcedSim, 3);
    expect(forcedChoices.length).toBe(3);
    const forcedIds = forcedChoices.map((c) => c.id);
    expect(forcedIds).toContain('chassis-kill-vent');
    expect(forcedIds).toContain('ballistics-gravity-tether');
    expect(forcedIds.filter((id) => trapSet.has(id)).length).toBe(1);
  });

  it('runs end-to-end Tide 1 clear -> intermission -> teaching rule_card draft -> Tide 2 -> Tide 3 R2-B synergy draft -> Tide 4 -> Tide 5 normal-pool fallback with identical dual-run hashes', () => {
    const seed = 20261210;
    const allTeachingIds = new Set<string>(ONBOARDING_T1_TEACHING_BUCKETS.flat());

    const simA = createSimState(seed, {
      upgradeCards: starterPool,
      enableOnboardingT1Draft: true,
    });
    const simB = createSimState(seed, {
      upgradeCards: starterPool,
      enableOnboardingT1Draft: true,
    });
    expect(hashSimState(simA)).toBe(hashSimState(simB));

    const buildCombatInput = (state: SimState): SimInput => {
      const engageable = state.ashers
        .filter((a) => a.hp > 0 && a.y + a.radius > TOP_ENGAGE_Y)
        .sort((a, b) => b.y + b.radius - (a.y + a.radius) || a.id - b.id);
      const target = engageable[0];
      return {
        aimX: target ? target.x : TURRET_X,
        aimY: target ? target.y : 120,
        holdFire:
          target !== undefined &&
          !state.turret.overheated &&
          state.turret.heat < state.turret.spec.maxHeat * 0.88,
      };
    };

    const stepBoth = (input: SimInput): readonly SimEvent[] => {
      const evsA = stepSim(simA, input);
      const evsB = stepSim(simB, input);
      expect(evsA).toEqual(evsB);
      expect(hashSimState(simA)).toBe(hashSimState(simB));
      return evsA;
    };

    // 1. Fight through real Tide 1 -> intermission pause -> Tide 1 rule_card upgrade offer
    let sawTide1Intermission = false;
    let t1Offered: UpgradeOfferedEvent | undefined;
    for (let t = 0; t < 6000 && simA.phase !== 'upgrade'; t += 1) {
      expect(simA.phase).not.toBe('defeat');
      const evs = stepBoth(buildCombatInput(simA));
      if (
        simA.phase === 'intermission' &&
        simA.tide === 1 &&
        simA.tideState.pendingUpgradeAfterClear
      ) {
        sawTide1Intermission = true;
      }
      const offered = evs.find((e): e is UpgradeOfferedEvent => e.type === 'upgrade_offered');
      if (offered !== undefined) {
        t1Offered = offered;
      }
    }

    expect(sawTide1Intermission).toBe(true);
    expect(simA.phase).toBe('upgrade');
    expect(simA.tide).toBe(1);
    expect(simA.activeDraftKind).toBe('rule_card');
    expect(t1Offered).toBeDefined();
    expect(t1Offered!.tide).toBe(1);
    expect(t1Offered!.draftKind).toBe('rule_card');
    expect(simA.upgradeChoices.length).toBe(3);
    expect(t1Offered!.choices).toEqual(simA.upgradeChoices);

    const assertTeachingBuckets = (choices: SimState['upgradeChoices']): void => {
      expect(choices.length).toBe(3);
      expect(new Set(choices.map((c) => c.id)).size).toBe(3);
      const bucketIndices: number[] = [];
      for (const choice of choices) {
        expect(trapSet.has(choice.id)).toBe(false);
        const bucketIdx = ONBOARDING_T1_TEACHING_BUCKETS.findIndex((b) => b.includes(choice.id));
        expect(bucketIdx).toBeGreaterThanOrEqual(0);
        bucketIndices.push(bucketIdx);
      }
      expect([...bucketIndices].sort((a, b) => a - b)).toEqual([0, 1, 2]);
    };
    assertTeachingBuckets(simA.upgradeChoices);
    assertTeachingBuckets(t1Offered!.choices);

    // 2. Pick slot 0 via stepSim(selectedCardIndex: 0) and advance into Tide 2
    const pickedT1CardId = simA.upgradeChoices[0]!.id;
    const t1PickEvents = stepBoth({ aimX: TURRET_X, aimY: 120, selectedCardIndex: 0 });
    const t1Picked = t1PickEvents.find(
      (e): e is UpgradePickedEvent => e.type === 'upgrade_picked',
    );
    expect(t1Picked).toBeDefined();
    expect(t1Picked!.tide).toBe(1);
    expect(t1Picked!.draftKind).toBe('rule_card');
    expect(t1Picked!.cardId).toBe(pickedT1CardId);
    expect(t1Picked!.choiceIndex).toBe(0);
    expect(simA.phase).toBe('combat');
    expect(simA.tide).toBe(2);
    expect(simA.appliedUpgrades).toEqual([pickedT1CardId]);

    // 3. Clear Tide 2 -> field_tuning upgrade -> pick slot 0 -> advance into Tide 3
    for (let t = 0; t < 8000 && simA.phase !== 'upgrade'; t += 1) {
      expect(simA.phase).not.toBe('defeat');
      stepBoth(buildCombatInput(simA));
    }
    expect(simA.phase).toBe('upgrade');
    expect(simA.tide).toBe(2);
    expect(simA.activeDraftKind).toBe('field_tuning');
    stepBoth({ aimX: TURRET_X, aimY: 120, selectedCardIndex: 0 });
    expect(simA.phase).toBe('combat');
    expect(simA.tide).toBe(3);

    // 4. Clear Tide 3 -> verify Tide 3 R2-B build-synergy teaching draft (even with T2 field_tuning in appliedUpgrades)
    let t3Offered: UpgradeOfferedEvent | undefined;
    for (let t = 0; t < 10000 && simA.phase !== 'upgrade'; t += 1) {
      expect(simA.phase).not.toBe('defeat');
      const evs = stepBoth(buildCombatInput(simA));
      const offered = evs.find((e): e is UpgradeOfferedEvent => e.type === 'upgrade_offered');
      if (offered !== undefined) {
        t3Offered = offered;
      }
    }

    expect(simA.phase).toBe('upgrade');
    expect(simA.tide).toBe(3);
    expect(simA.activeDraftKind).toBe('rule_card');
    expect(t3Offered).toBeDefined();
    expect(t3Offered!.tide).toBe(3);
    expect(t3Offered!.draftKind).toBe('rule_card');
    expect(simA.upgradeChoices.length).toBe(3);
    expect(t3Offered!.choices).toEqual(simA.upgradeChoices);
    expect(simA.appliedUpgrades.length).toBe(2); // 1 rule card + 1 Tide-2 field tuning
    expect(simA.upgradeChoices.some((c) => c.id === pickedT1CardId)).toBe(false);
    expect(simA.upgradeChoices.some((c) => !allTeachingIds.has(c.id))).toBe(true);
    for (const c of simA.upgradeChoices) {
      expect(trapSet.has(c.id)).toBe(false);
    }
    const t1Meta = getCardVisualMeta(pickedT1CardId);
    expect(t1Meta).toBeDefined();
    expect(
      simA.upgradeChoices.some((c) => {
        const meta = getCardVisualMeta(c.id);
        return (
          meta?.archetype === t1Meta!.archetype ||
          meta?.synergyPartnerIds.includes(pickedT1CardId) === true ||
          t1Meta!.synergyPartnerIds.includes(c.id)
        );
      }),
    ).toBe(true);
    expect(
      new Set(simA.upgradeChoices.map((c) => getCardVisualMeta(c.id)?.archetype)).size,
    ).toBe(3);

    // 5. Pick slot 0 at Tide 3 -> clear Tide 4 (field_tuning) -> clear Tide 5 -> reach final intermission tick before Tide 5 rule_card draft
    const pickedT3CardId = simA.upgradeChoices[0]!.id;
    stepBoth({ aimX: TURRET_X, aimY: 120, selectedCardIndex: 0 });
    expect(simA.phase).toBe('combat');
    expect(simA.tide).toBe(4);

    for (let t = 0; t < 10000 && simA.phase !== 'upgrade'; t += 1) {
      expect(simA.phase).not.toBe('defeat');
      stepBoth(buildCombatInput(simA));
    }
    expect(simA.phase).toBe('upgrade');
    expect(simA.tide).toBe(4);
    expect(simA.activeDraftKind).toBe('field_tuning');
    stepBoth({ aimX: TURRET_X, aimY: 120, selectedCardIndex: 0 });
    expect(simA.phase).toBe('combat');
    expect(simA.tide).toBe(5);

    for (
      let t = 0;
      t < 15000 &&
      !(
        simA.phase === 'intermission' &&
        simA.tide === 5 &&
        simA.tideState.pendingUpgradeAfterClear &&
        simA.tideState.intermissionTicksLeft === 1
      );
      t += 1
    ) {
      expect(simA.phase).not.toBe('defeat');
      stepBoth(buildCombatInput(simA));
    }
    expect(simA.phase).toBe('intermission');
    expect(simA.tide).toBe(5);
    expect(simA.tideState.pendingUpgradeAfterClear).toBe(true);
    expect(simA.tideState.intermissionTicksLeft).toBe(1);

    // Clone right before Tide 5 offer with enableOnboardingT1Draft removed -> must match normal pool bit-identically
    const normalBaseline = structuredClone(simA);
    delete (normalBaseline as { enableOnboardingT1Draft?: boolean }).enableOnboardingT1Draft;
    const t5OfferInput = buildCombatInput(simA);
    const t5OfferEvents = stepBoth(t5OfferInput);
    const baselineT5Events = stepSim(normalBaseline, t5OfferInput, undefined, starterPool);

    expect(simA.phase).toBe('upgrade');
    expect(simA.tide).toBe(5);
    expect(simA.activeDraftKind).toBe('rule_card');
    expect(normalBaseline.phase).toBe('upgrade');
    expect(normalBaseline.tide).toBe(5);
    expect(normalBaseline.activeDraftKind).toBe('rule_card');

    const t5Offered = t5OfferEvents.find(
      (e): e is UpgradeOfferedEvent => e.type === 'upgrade_offered',
    );
    const baselineT5Offered = baselineT5Events.find(
      (e): e is UpgradeOfferedEvent => e.type === 'upgrade_offered',
    );
    expect(t5Offered).toBeDefined();
    expect(baselineT5Offered).toBeDefined();
    expect(simA.upgradeChoices).toEqual(normalBaseline.upgradeChoices);
    expect(t5Offered!.choices).toEqual(baselineT5Offered!.choices);
    expect(simA.upgradeChoices.length).toBe(3);
    expect(simA.upgradeChoices.some((c) => c.id === pickedT1CardId)).toBe(false);
    expect(simA.upgradeChoices.some((c) => c.id === pickedT3CardId)).toBe(false);
  });

  it('isCardEligible ignores prototype keys (toString / constructor) in appliedUpgrades without throwing', () => {
    const cleanSim = createSimState(20261211, {
      upgradeCards: starterPool,
    });
    const dirtySim = createSimState(20261211, {
      upgradeCards: starterPool,
      enableOnboardingT1Draft: true,
    });
    dirtySim.appliedUpgrades.push('toString', 'constructor');

    const expectedEligible = countEligibleUpgrades(cleanSim);
    expect(expectedEligible).toBeGreaterThanOrEqual(3);
    expect(() => countEligibleUpgrades(dirtySim)).not.toThrow();
    expect(countEligibleUpgrades(dirtySim)).toBe(expectedEligible);

    let dirtyChoices: ReturnType<typeof rollUpgradeChoices> = [];
    expect(() => {
      dirtyChoices = rollUpgradeChoices(dirtySim, 3);
    }).not.toThrow();
    const expectedChoices = rollUpgradeChoices(cleanSim, 3);
    expect(dirtyChoices.length).toBe(3);
    expect(new Set(dirtyChoices.map((c) => c.id)).size).toBe(3);
    for (const choice of dirtyChoices) {
      expect(Object.prototype.hasOwnProperty.call(ALL_CARD_BY_ID, choice.id)).toBe(true);
      expect(choice.kind).toBe('rule_card');
    }
    expect(dirtyChoices).toEqual(expectedChoices);
  });

  it('resolveRegisteredCardPool ignores prototype keys (toString / constructor / valueOf) in deserialized expansionMods.poolCardIds without throwing', () => {
    const sim = createSimState(20261212, {
      upgradeCards: starterPool,
      enableOnboardingT1Draft: true,
    });
    const deserialized = JSON.parse(JSON.stringify(sim)) as SimState;
    expect(deserialized.expansionMods?.poolCardIds).toBeDefined();
    const pollutedIds = ['toString', 'constructor', 'valueOf', ...deserialized.expansionMods!.poolCardIds!];
    deserialized.expansionMods!.poolCardIds = pollutedIds;

    expect(() => countEligibleUpgrades(deserialized)).not.toThrow();
    expect(countEligibleUpgrades(deserialized)).toBe(countEligibleUpgrades(sim));

    let choices: ReturnType<typeof rollUpgradeChoices> = [];
    expect(() => {
      choices = rollUpgradeChoices(deserialized, 3);
    }).not.toThrow();
    expect(choices.length).toBe(3);
    for (const c of choices) {
      expect(Object.prototype.hasOwnProperty.call(ALL_CARD_BY_ID, c.id)).toBe(true);
    }
  });
});

describe('R2-B: Onboarding Tide-3 build-synergy teaching draft (enableOnboardingT1Draft)', () => {
  const starterPool = resolveUnlockedUpgradeCards(
    STARTER_CARD_IDS,
    ALL_IMPLEMENTED_UPGRADE_CARDS,
  );
  const trapSet = new Set<string>(ONBOARDING_T1_TRAP_CARD_IDS);

  const hasBiSynergy = (cardAId: string, cardBId: string): boolean => {
    if (cardAId === cardBId) {
      return false;
    }
    const metaA = getCardVisualMeta(cardAId);
    const metaB = getCardVisualMeta(cardBId);
    return (
      (metaA !== undefined && metaA.synergyPartnerIds.includes(cardBId)) ||
      (metaB !== undefined && metaB.synergyPartnerIds.includes(cardAId))
    );
  };

  it('guarantees 0% traps, 100% non-trap synergy/same-archetype build anchor, >=2 (3) distinct archetypes, varied slot position, and determinism across all 6 T1 teaching cards on Tide 3', () => {
    expect(starterPool.length).toBe(46);

    const synergyBackedT1Ids = new Set<string>([
      'chassis-kill-vent',
      'ballistics-arc-conductor',
      'ballistics-ricochet-edge',
      'chassis-shoulder-autocannon',
      'survival-ablative-plates',
    ]);
    const sameArchBackedT1Ids = new Set<string>([
      'chassis-quench-discharge',
    ]);
    const allSixT1Ids = ONBOARDING_T1_TEACHING_BUCKETS.flat();
    expect(allSixT1Ids.length).toBe(6);

    for (const firstCardId of allSixT1Ids) {
      const firstMeta = getCardVisualMeta(firstCardId);
      expect(firstMeta, `${firstCardId} must have visual meta`).toBeDefined();
      const anchorSlotIndices = new Set<number>();

      for (let seed = 1; seed <= 40; seed += 1) {
        const simA = createSimState(seed, {
          upgradeCards: starterPool,
          enableOnboardingT1Draft: true,
        });
        const simB = createSimState(seed, {
          upgradeCards: starterPool,
          enableOnboardingT1Draft: true,
        });
        expect(applyUpgradeCard(simA, firstCardId)).toBe(true);
        expect(applyUpgradeCard(simB, firstCardId)).toBe(true);
        simA.tide = 3;
        simB.tide = 3;

        const choicesA = rollUpgradeChoices(simA, 3);
        const choicesB = rollUpgradeChoices(simB, 3);

        // Determinism & JSON round-trip hash equality
        expect(choicesA).toEqual(choicesB);
        expect(hashSimState(simA)).toBe(hashSimState(simB));
        expect(hashSimState(JSON.parse(JSON.stringify(simA)) as SimState)).toBe(
          hashSimState(simA),
        );

        expect(choicesA.length).toBe(3);
        expect(new Set(choicesA.map((c) => c.id)).size).toBe(3);
        expect(choicesA.some((c) => c.id === firstCardId)).toBe(false);

        // 0% trap cards offered on Tide 3
        for (const choice of choicesA) {
          expect(
            trapSet.has(choice.id),
            `first=${firstCardId} seed=${seed} offered trap ${choice.id}`,
          ).toBe(false);
        }

        // 100% build-deepening anchor (non-trap bidirectional synergy or non-trap same-archetype)
        if (synergyBackedT1Ids.has(firstCardId)) {
          const synIdx = choicesA.findIndex(
            (c) => !trapSet.has(c.id) && hasBiSynergy(c.id, firstCardId),
          );
          expect(
            synIdx,
            `first=${firstCardId} seed=${seed} must include non-trap bidirectional synergy partner, got ${choicesA.map((c) => c.id).join(',')}`,
          ).toBeGreaterThanOrEqual(0);
          anchorSlotIndices.add(synIdx);
        } else {
          expect(sameArchBackedT1Ids.has(firstCardId)).toBe(true);
          const sameArchIdx = choicesA.findIndex(
            (c) =>
              !trapSet.has(c.id) &&
              getCardVisualMeta(c.id)?.archetype === firstMeta!.archetype,
          );
          expect(
            sameArchIdx,
            `first=${firstCardId} seed=${seed} must include non-trap same-archetype partner, got ${choicesA.map((c) => c.id).join(',')}`,
          ).toBeGreaterThanOrEqual(0);
          anchorSlotIndices.add(sameArchIdx);
        }

        // >= 2 distinct archetypes (in fact 3 on the 31-card pool: 1 build anchor + 2 distinct safe pivots)
        const archetypes = new Set(
          choicesA.map((c) => getCardVisualMeta(c.id)?.archetype).filter((a) => a !== undefined),
        );
        expect(
          archetypes.size,
          `first=${firstCardId} seed=${seed} expected 3 distinct archetypes, got ${[...archetypes].join(',')}`,
        ).toBe(3);
      }

      // Final shuffle must distribute anchor across multiple slot positions (not always slot 0)
      expect(
        anchorSlotIndices.size,
        `first=${firstCardId} anchor slot position must vary across seeds`,
      ).toBeGreaterThanOrEqual(2);
    }
  });

  it('remains 100% bit-identical when enableOnboardingT1Draft is false/undefined and has zero effect on tide===5, appliedUpgrades.length!==1, or targetCount!==3', () => {
    for (let seed = 1; seed <= 25; seed += 1) {
      // 1. false vs omitted on Tide 3 with appliedUpgrades.length === 1 -> bit-identical
      const omitted = createSimState(seed, { upgradeCards: starterPool });
      const explicitFalse = createSimState(seed, {
        upgradeCards: starterPool,
        enableOnboardingT1Draft: false,
      });
      expect(applyUpgradeCard(omitted, 'ballistics-ricochet-edge')).toBe(true);
      expect(applyUpgradeCard(explicitFalse, 'ballistics-ricochet-edge')).toBe(true);
      omitted.tide = 3;
      explicitFalse.tide = 3;
      expect(rollUpgradeChoices(omitted, 3)).toEqual(rollUpgradeChoices(explicitFalse, 3));
      expect(hashSimState(omitted)).toBe(hashSimState(explicitFalse));

      // 2. tide === 5 with appliedUpgrades.length === 1 and === 2 -> zero effect vs disabled
      for (const owned of [
        ['ballistics-ricochet-edge'],
        ['ballistics-ricochet-edge', 'tide-narrow-choke'],
      ] as const) {
        const onT5 = createSimState(seed, {
          upgradeCards: starterPool,
          enableOnboardingT1Draft: true,
        });
        const offT5 = createSimState(seed, { upgradeCards: starterPool });
        for (const id of owned) {
          expect(applyUpgradeCard(onT5, id)).toBe(true);
          expect(applyUpgradeCard(offT5, id)).toBe(true);
        }
        onT5.tide = 5;
        offT5.tide = 5;
        expect(rollUpgradeChoices(onT5, 3)).toEqual(rollUpgradeChoices(offT5, 3));
      }

      // 3. tide === 3 with appliedUpgrades.length === 0 or === 2 -> zero effect vs disabled
      for (const owned of [[], ['chassis-kill-vent', 'ballistics-arc-conductor']] as const) {
        const onLen = createSimState(seed, {
          upgradeCards: starterPool,
          enableOnboardingT1Draft: true,
        });
        const offLen = createSimState(seed, { upgradeCards: starterPool });
        for (const id of owned) {
          expect(applyUpgradeCard(onLen, id)).toBe(true);
          expect(applyUpgradeCard(offLen, id)).toBe(true);
        }
        onLen.tide = 3;
        offLen.tide = 3;
        expect(rollUpgradeChoices(onLen, 3)).toEqual(rollUpgradeChoices(offLen, 3));
      }

      // 4. tide === 3 with appliedUpgrades.length === 1 and targetCount !== 3 -> zero effect
      for (const count of [2, 4, 99] as const) {
        const onCnt = createSimState(seed, {
          upgradeCards: starterPool,
          enableOnboardingT1Draft: true,
        });
        const offCnt = createSimState(seed, { upgradeCards: starterPool });
        expect(applyUpgradeCard(onCnt, 'chassis-shoulder-autocannon')).toBe(true);
        expect(applyUpgradeCard(offCnt, 'chassis-shoulder-autocannon')).toBe(true);
        onCnt.tide = 3;
        offCnt.tide = 3;
        expect(countEligibleUpgrades(onCnt)).toBe(countEligibleUpgrades(offCnt));
        expect(rollUpgradeChoices(onCnt, count)).toEqual(rollUpgradeChoices(offCnt, count));
      }
    }
  });

  it('avoids back-to-back repeats against unpicked Tide-1 cards recorded by recordOfferedRuleCards while preserving synergy & archetype guarantees', () => {
    for (let seed = 1; seed <= 50; seed += 1) {
      const sim = createSimState(seed, {
        upgradeCards: starterPool,
        enableOnboardingT1Draft: true,
      });
      const t1Choices = rollUpgradeChoices(sim, 3);
      recordOfferedRuleCards(sim, t1Choices);
      const t1Ids = new Set(t1Choices.map((c) => c.id));
      expect(applyUpgradeCard(sim, t1Choices[0]!.id)).toBe(true);

      sim.tide = 3;
      const t3Choices = rollUpgradeChoices(sim, 3);
      expect(t3Choices.length).toBe(3);
      for (const c of t3Choices) {
        expect(t1Ids.has(c.id), `seed=${seed} repeated T1 card ${c.id} on T3`).toBe(false);
        expect(trapSet.has(c.id)).toBe(false);
      }
      const archetypes = new Set(t3Choices.map((c) => getCardVisualMeta(c.id)?.archetype));
      expect(archetypes.size).toBe(3);
    }
  });

  it('handles small/custom pool fallbacks (Tier C trap synergy, <3 non-traps, limited archetypes) and prototype keys safely without throwing', () => {
    // 1. Tier C fallback: only trap synergy partner exists (no safe synergy, no safe same-archetype)
    const tierCPool = [
      ALL_CARD_BY_ID['chassis-kill-vent']!,
      ALL_CARD_BY_ID['chassis-gearshift-surge']!, // trap, bidirectional synergy with chassis-kill-vent
      ALL_CARD_BY_ID['ballistics-gravity-tether']!, // safe, chain
      ALL_CARD_BY_ID['ballistics-trifurcate-prism']!, // safe, pierce
      ALL_CARD_BY_ID['ballistics-shrapnel-deathburst']!, // safe, blast
    ];
    for (let seed = 1; seed <= 20; seed += 1) {
      const sim = createSimState(seed, {
        upgradeCards: tierCPool,
        enableOnboardingT1Draft: true,
      });
      expect(applyUpgradeCard(sim, 'chassis-kill-vent')).toBe(true);
      sim.tide = 3;
      const choices = rollUpgradeChoices(sim, 3);
      expect(choices.length).toBe(3);
      const ids = choices.map((c) => c.id);
      expect(new Set(ids).size).toBe(3);
      expect(ids).toContain('chassis-gearshift-surge');
      expect(ids.filter((id) => trapSet.has(id)).length).toBe(1);
    }

    // 2. < 3 non-trap cards in pool -> fills 3rd slot gracefully from trapRemainder
    const underSafePool = [
      ALL_CARD_BY_ID['survival-ablative-plates']!,
      ALL_CARD_BY_ID['survival-reactive-counterbarrage']!, // safe, shield (same-arch)
      ALL_CARD_BY_ID['ballistics-gravity-tether']!, // safe, chain
      ALL_CARD_BY_ID['tide-blood-surge']!, // trap
      ALL_CARD_BY_ID['chassis-overheat-blast']!, // trap
    ];
    for (let seed = 1; seed <= 20; seed += 1) {
      const sim = createSimState(seed, {
        upgradeCards: underSafePool,
        enableOnboardingT1Draft: true,
      });
      expect(applyUpgradeCard(sim, 'survival-ablative-plates')).toBe(true);
      sim.tide = 3;
      const choices = rollUpgradeChoices(sim, 3);
      expect(choices.length).toBe(3);
      const ids = choices.map((c) => c.id);
      expect(new Set(ids).size).toBe(3);
      expect(ids).toContain('survival-reactive-counterbarrage');
      expect(ids).toContain('ballistics-gravity-tether');
      expect(ids.filter((id) => trapSet.has(id)).length).toBe(1);
    }

    // 3. Limited diff-archetype non-traps -> fills from remaining safe cards rather than traps
    const limitedArchPool = [
      ALL_CARD_BY_ID['chassis-kill-vent']!,
      ALL_CARD_BY_ID['chassis-redline-governor']!, // safe thermal
      ALL_CARD_BY_ID['chassis-quench-discharge']!, // safe thermal
      ALL_CARD_BY_ID['ballistics-gravity-tether']!, // safe chain
      ALL_CARD_BY_ID['tide-blood-surge']!, // trap shield
      ALL_CARD_BY_ID['tide-glass-bounty']!, // trap pierce
    ];
    for (let seed = 1; seed <= 20; seed += 1) {
      const sim = createSimState(seed, {
        upgradeCards: limitedArchPool,
        enableOnboardingT1Draft: true,
      });
      expect(applyUpgradeCard(sim, 'chassis-kill-vent')).toBe(true);
      sim.tide = 3;
      const choices = rollUpgradeChoices(sim, 3);
      expect(choices.length).toBe(3);
      const ids = choices.map((c) => c.id);
      expect(ids).toContain('chassis-redline-governor');
      expect(ids).toContain('chassis-quench-discharge');
      expect(ids).toContain('ballistics-gravity-tether');
      expect(ids.filter((id) => trapSet.has(id)).length).toBe(0);
    }

    // 4. Prototype keys ('__proto__', 'constructor', 'toString', 'valueOf') & unknown IDs never throw and fall back to normal draft
    for (const badKey of ['__proto__', 'constructor', 'toString', 'valueOf', 'deprecated-unknown-card'] as const) {
      expect(getCardVisualMeta(badKey)).toBeUndefined();
      expect(getActiveSynergyPartners(badKey, ['chassis-kill-vent'])).toEqual([]);
      const simOn = createSimState(777, {
        upgradeCards: starterPool,
        enableOnboardingT1Draft: true,
      });
      const simOff = createSimState(777, {
        upgradeCards: starterPool,
      });
      simOn.tide = 3;
      simOff.tide = 3;
      simOn.appliedUpgrades.push(badKey);
      simOff.appliedUpgrades.push(badKey);
      let choicesOn: ReturnType<typeof rollUpgradeChoices> = [];
      expect(() => {
        choicesOn = rollUpgradeChoices(simOn, 3);
      }).not.toThrow();
      const choicesOff = rollUpgradeChoices(simOff, 3);
      expect(choicesOn).toEqual(choicesOff);
      expect(choicesOn.length).toBe(3);
      expect(new Set(choicesOn.map((c) => c.id)).size).toBe(3);
    }
  });

  it('activates cleanly on Tide 3 when Tide-2 field_tuning IDs also occupy appliedUpgrades (real-run layout), and skips when 0 or 2+ rule cards are present', () => {
    for (let seed = 1; seed <= 25; seed += 1) {
      // Real-run state: 1 T1 rule card + 1 T2 field tuning in appliedUpgrades (in either order)
      const simNormalOrder = createSimState(seed, {
        upgradeCards: starterPool,
        enableOnboardingT1Draft: true,
      });
      expect(applyUpgradeCard(simNormalOrder, 'ballistics-ricochet-edge')).toBe(true);
      expect(applyFieldTuning(simNormalOrder, 'tuning-bulkhead-brace')).toBe(true);
      expect(simNormalOrder.appliedUpgrades).toEqual([
        'ballistics-ricochet-edge',
        'tuning-bulkhead-brace',
      ]);
      simNormalOrder.tide = 3;
      const choicesNormal = rollUpgradeChoices(simNormalOrder, 3);
      expect(choicesNormal.length).toBe(3);
      for (const c of choicesNormal) {
        expect(trapSet.has(c.id)).toBe(false);
      }
      expect(choicesNormal.some((c) => hasBiSynergy(c.id, 'ballistics-ricochet-edge'))).toBe(true);
      expect(new Set(choicesNormal.map((c) => getCardVisualMeta(c.id)?.archetype)).size).toBe(3);

      // Tuning-before-card order produces identical R2-B anchor choices
      const simReversedOrder = createSimState(seed, {
        upgradeCards: starterPool,
        enableOnboardingT1Draft: true,
      });
      expect(applyFieldTuning(simReversedOrder, 'tuning-bulkhead-brace')).toBe(true);
      expect(applyUpgradeCard(simReversedOrder, 'ballistics-ricochet-edge')).toBe(true);
      simReversedOrder.tide = 3;
      expect(rollUpgradeChoices(simReversedOrder, 3)).toEqual(choicesNormal);

      // 0 rule cards (only a field tuning) -> must NOT activate R2-B (matches disabled baseline)
      const tuningOnlyOn = createSimState(seed, {
        upgradeCards: starterPool,
        enableOnboardingT1Draft: true,
      });
      const tuningOnlyOff = createSimState(seed, { upgradeCards: starterPool });
      expect(applyFieldTuning(tuningOnlyOn, 'tuning-bulkhead-brace')).toBe(true);
      expect(applyFieldTuning(tuningOnlyOff, 'tuning-bulkhead-brace')).toBe(true);
      tuningOnlyOn.tide = 3;
      tuningOnlyOff.tide = 3;
      expect(rollUpgradeChoices(tuningOnlyOn, 3)).toEqual(rollUpgradeChoices(tuningOnlyOff, 3));

      // 2 rule cards + 1 field tuning -> must NOT activate R2-B (matches disabled baseline)
      const twoCardsOn = createSimState(seed, {
        upgradeCards: starterPool,
        enableOnboardingT1Draft: true,
      });
      const twoCardsOff = createSimState(seed, { upgradeCards: starterPool });
      for (const s of [twoCardsOn, twoCardsOff]) {
        expect(applyUpgradeCard(s, 'chassis-kill-vent')).toBe(true);
        expect(applyFieldTuning(s, 'tuning-bulkhead-brace')).toBe(true);
        expect(applyUpgradeCard(s, 'ballistics-arc-conductor')).toBe(true);
        s.tide = 3;
      }
      expect(rollUpgradeChoices(twoCardsOn, 3)).toEqual(rollUpgradeChoices(twoCardsOff, 3));
    }
  });

  it('[Audit 8d677c9c P1-1/P1-2/P2-3/P2-4 & 76a75e1d P2s] verifies real starter turret ashrain (50% Tier-A 协同 + 50% Tier-B same-arch), standalone enableOnboardingT3Draft, base-pool anti-repeat, distinct-arch priority, zero-count tuning key & custom archetype fallback', () => {
    const ashrainOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ashrain);
    const ashrainSynergyT1Ids = new Set<string>([
      'chassis-kill-vent', // <-> chassis-redline-governor
      'ballistics-ricochet-edge', // <-> ballistics-gravity-tether
      'ballistics-arc-conductor', // <-> ballistics-arc-pylon-beacon / ballistics-pain-shackle
    ]);
    const ashrainSameArchT1Ids = new Set<string>([
      'chassis-quench-discharge',
      'survival-ablative-plates',
      'chassis-shoulder-autocannon',
    ]);

    // 1. Real starter turret `ashrain` across all 6 T1 teaching cards x 40 seeds (with Tide-2 field_tuning present)
    for (const firstCardId of ONBOARDING_T1_TEACHING_BUCKETS.flat()) {
      const firstMeta = getCardVisualMeta(firstCardId)!;
      const anchorSlotIndices = new Set<number>();
      for (let seed = 1; seed <= 40; seed += 1) {
        const sim = createSimState(seed, {
          ...ashrainOpts,
          upgradeCards: starterPool,
          enableOnboardingT1Draft: true,
        });
        expect(applyUpgradeCard(sim, firstCardId)).toBe(true);
        expect(applyFieldTuning(sim, 'tuning-bulkhead-brace')).toBe(true);
        sim.tide = 3;
        const choices = rollUpgradeChoices(sim, 3);
        expect(choices.length).toBe(3);
        for (const c of choices) {
          expect(trapSet.has(c.id), `ashrain first=${firstCardId} seed=${seed} trap=${c.id}`).toBe(false);
          const def = ALL_CARD_BY_ID[c.id];
          expect(def?.draftPolicy.excludedTurrets ?? []).not.toContain('ashrain');
        }
        if (ashrainSynergyT1Ids.has(firstCardId)) {
          const idx = choices.findIndex((c) => !trapSet.has(c.id) && hasBiSynergy(c.id, firstCardId));
          expect(
            idx,
            `ashrain first=${firstCardId} seed=${seed} must offer Tier-A bidirectional 协同 partner, got ${choices.map((c) => c.id).join(',')}`,
          ).toBeGreaterThanOrEqual(0);
          anchorSlotIndices.add(idx);
        } else {
          expect(ashrainSameArchT1Ids.has(firstCardId)).toBe(true);
          const idx = choices.findIndex(
            (c) => !trapSet.has(c.id) && getCardVisualMeta(c.id)?.archetype === firstMeta.archetype,
          );
          expect(idx).toBeGreaterThanOrEqual(0);
          anchorSlotIndices.add(idx);
        }
        const archCount = new Set(choices.map((c) => getCardVisualMeta(c.id)?.archetype)).size;
        expect(archCount).toBe(3);
      }
      expect(anchorSlotIndices.size).toBeGreaterThanOrEqual(2);
    }

    // 2. Standalone enableOnboardingT3Draft: leaves T1 untouched, activates T3 R2-B, hashes cleanly, and supports explicit false override
    const t3Only = createSimState(42, {
      ...ashrainOpts,
      upgradeCards: starterPool,
      enableOnboardingT3Draft: true,
    });
    const baselineOff = createSimState(42, {
      ...ashrainOpts,
      upgradeCards: starterPool,
    });
    const explicitT3Off = createSimState(42, {
      ...ashrainOpts,
      upgradeCards: starterPool,
      enableOnboardingT3Draft: false,
    });
    expect(hashSimState(baselineOff)).toBe(hashSimState(explicitT3Off));
    expect(hashSimState(t3Only)).not.toBe(hashSimState(baselineOff));
    // T1 is NOT altered by enableOnboardingT3Draft alone
    expect(rollUpgradeChoices(t3Only, 3)).toEqual(rollUpgradeChoices(baselineOff, 3));
    // T3 IS governed by R2-B under enableOnboardingT3Draft: true
    expect(applyUpgradeCard(t3Only, 'ballistics-ricochet-edge')).toBe(true);
    t3Only.tide = 3;
    const t3Choices = rollUpgradeChoices(t3Only, 3);
    expect(t3Choices.some((c) => c.id === 'ballistics-gravity-tether')).toBe(true);
    for (const c of t3Choices) {
      expect(trapSet.has(c.id)).toBe(false);
    }
    // Explicit enableOnboardingT3Draft: false overrides enableOnboardingT1Draft: true on Tide 3 AND produces distinct 'ONB0' hash
    const t1OnlySim = createSimState(42, {
      ...ashrainOpts,
      upgradeCards: starterPool,
      enableOnboardingT1Draft: true,
      enableOnboardingT3Draft: false,
    });
    const t1DefaultT3Sim = createSimState(42, {
      ...ashrainOpts,
      upgradeCards: starterPool,
      enableOnboardingT1Draft: true,
    });
    const t3DisabledCtrl = createSimState(42, {
      ...ashrainOpts,
      upgradeCards: starterPool,
    });
    expect(hashSimState(t1OnlySim)).not.toBe(hashSimState(t1DefaultT3Sim));
    expect(applyUpgradeCard(t1OnlySim, 'ballistics-ricochet-edge')).toBe(true);
    expect(applyUpgradeCard(t3DisabledCtrl, 'ballistics-ricochet-edge')).toBe(true);
    t1OnlySim.tide = 3;
    t3DisabledCtrl.tide = 3;
    expect(rollUpgradeChoices(t1OnlySim, 3)).toEqual(rollUpgradeChoices(t3DisabledCtrl, 3));

    // 3. [8d677c9c P2-4 & 6476df2f P2-2] Base-only UPGRADE_CARDS pool records lastOfferedRuleCardIds ONLY when T3 draft is active (tide < 3)
    const baseOnlySim = createSimState(108, {
      ...ashrainOpts,
      upgradeCards: UPGRADE_CARDS,
      enableOnboardingT1Draft: true,
    });
    const baseT1 = rollUpgradeChoices(baseOnlySim, 3);
    recordOfferedRuleCards(baseOnlySim, baseT1, UPGRADE_CARDS);
    expect(baseOnlySim.expansionMods?.lastOfferedRuleCardIds).toEqual(baseT1.map((c) => c.id));
    expect(baseOnlySim.expansionMods?.consecutiveNoExpansionDrafts).toBe(0);

    const baseT1OnlyNoT3 = createSimState(108, {
      ...ashrainOpts,
      upgradeCards: UPGRADE_CARDS,
      enableOnboardingT1Draft: true,
      enableOnboardingT3Draft: false,
    });
    recordOfferedRuleCards(baseT1OnlyNoT3, rollUpgradeChoices(baseT1OnlyNoT3, 3), UPGRADE_CARDS);
    expect(baseT1OnlyNoT3.expansionMods).toBeUndefined();

    // 4. [8d677c9c P2-3b] Constrained pool prefers a recent distinct-archetype safe card over duplicating an already-picked fresh archetype
    const archPriorityPool = [
      ALL_CARD_BY_ID['chassis-kill-vent']!, // owned thermal
      ALL_CARD_BY_ID['chassis-redline-governor']!, // anchor thermal (safeSynergy)
      ALL_CARD_BY_ID['ballistics-arc-conductor']!, // fresh chain
      ALL_CARD_BY_ID['ballistics-gravity-tether']!, // fresh chain (duplicate arch!)
      ALL_CARD_BY_ID['survival-ablative-plates']!, // recent shield (3rd distinct arch!)
    ];
    for (let seed = 1; seed <= 20; seed += 1) {
      const sim = createSimState(seed, {
        ...ashrainOpts,
        upgradeCards: archPriorityPool,
        enableOnboardingT3Draft: true,
      });
      expect(applyUpgradeCard(sim, 'chassis-kill-vent')).toBe(true);
      recordOfferedRuleCards(
        sim,
        [{ id: 'survival-ablative-plates', name: '剥蚀护板', category: '生存', summary: '' }],
        archPriorityPool,
      );
      sim.tide = 3;
      const choices = rollUpgradeChoices(sim, 3);
      const archetypes = new Set(choices.map((c) => getCardVisualMeta(c.id)?.archetype));
      expect(archetypes.size, `seed=${seed} must preserve 3 distinct archetypes`).toBe(3);
      expect(choices.some((c) => c.id === 'survival-ablative-plates')).toBe(true);
    }

    // 5. [76a75e1d P2-2 & P2-4] Zero-count ownedTuningCounts key does not mask an applied rule card, and unregistered custom card archetype fallback works
    const customShieldCard = {
      ...ALL_CARD_BY_ID['survival-ablative-plates']!,
      id: 'custom-unregistered-shield-card',
      archetype: 'shield' as const,
      rarity: 'common' as const,
      oneLiner: '自定义护盾卡',
      name: '自定义护盾卡',
    };
    const customPool = [
      ALL_CARD_BY_ID['chassis-kill-vent']!,
      ALL_CARD_BY_ID['chassis-redline-governor']!,
      ALL_CARD_BY_ID['ballistics-arc-conductor']!,
      ALL_CARD_BY_ID['ballistics-gravity-tether']!,
      customShieldCard,
    ];
    for (let seed = 1; seed <= 20; seed += 1) {
      const customSim = createSimState(seed, {
        ...ashrainOpts,
        upgradeCards: customPool,
        enableOnboardingT3Draft: true,
      });
      expect(applyUpgradeCard(customSim, 'chassis-kill-vent')).toBe(true);
      customSim.ownedTuningCounts['chassis-kill-vent'] = 0; // stale zero-count key must NOT be treated as tuning!
      customSim.tide = 3;
      const customChoices = rollUpgradeChoices(customSim, 3, customPool);
      expect(customChoices.some((c) => c.id === 'chassis-redline-governor')).toBe(true);
      expect(customChoices.some((c) => c.id === 'custom-unregistered-shield-card')).toBe(true);
    }
  });

  it('[Audit 8d3aefa7 P2-4] hashes semantically equivalent onboarding T1/T3 flag combinations identically while distinguishing all 4 runtime modes', () => {
    const ashrainOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ashrain);
    const makeState = (flags: {
      enableOnboardingT1Draft?: boolean;
      enableOnboardingT3Draft?: boolean;
    }): SimState =>
      createSimState(77, {
        ...ashrainOpts,
        upgradeCards: starterPool,
        ...flags,
      });

    // Mode 0: T1 off, T3 off (baseline zero-delta equivalence across undefined/false)
    const offUndefUndef = makeState({});
    const offFalseUndef = makeState({ enableOnboardingT1Draft: false });
    const offUndefFalse = makeState({ enableOnboardingT3Draft: false });
    const offFalseFalse = makeState({
      enableOnboardingT1Draft: false,
      enableOnboardingT3Draft: false,
    });
    const hOff = hashSimState(offUndefUndef);
    expect(hashSimState(offFalseUndef)).toBe(hOff);
    expect(hashSimState(offUndefFalse)).toBe(hOff);
    expect(hashSimState(offFalseFalse)).toBe(hOff);

    // Mode 1: T1 on + T3 on — { T1: true } (T3 undefined) and { T1: true, T3: true } have identical runtime semantics and hash
    const t1ImplicitT3 = makeState({ enableOnboardingT1Draft: true });
    const t1ExplicitT3 = makeState({
      enableOnboardingT1Draft: true,
      enableOnboardingT3Draft: true,
    });
    const hBothOn = hashSimState(t1ImplicitT3);
    expect(hashSimState(t1ExplicitT3)).toBe(hBothOn);
    // Verify identical runtime behavior at Tide 1 and Tide 3
    const t1ChoicesA = rollUpgradeChoices(t1ImplicitT3, 3);
    const t1ChoicesB = rollUpgradeChoices(t1ExplicitT3, 3);
    expect(t1ChoicesA).toEqual(t1ChoicesB);
    expect(applyUpgradeCard(t1ImplicitT3, t1ChoicesA[0]!.id)).toBe(true);
    expect(applyUpgradeCard(t1ExplicitT3, t1ChoicesB[0]!.id)).toBe(true);
    t1ImplicitT3.tide = 3;
    t1ExplicitT3.tide = 3;
    expect(rollUpgradeChoices(t1ImplicitT3, 3)).toEqual(rollUpgradeChoices(t1ExplicitT3, 3));

    // Mode 2: Standalone T3-only (T1 off/undefined, T3 true)
    const t3OnlyUndef = makeState({ enableOnboardingT3Draft: true });
    const t3OnlyFalse = makeState({
      enableOnboardingT1Draft: false,
      enableOnboardingT3Draft: true,
    });
    const hT3Only = hashSimState(t3OnlyUndef);
    expect(hashSimState(t3OnlyFalse)).toBe(hT3Only);

    // Mode 3: T1-only with explicit T3-off override
    const t1OnlyT3Off = makeState({
      enableOnboardingT1Draft: true,
      enableOnboardingT3Draft: false,
    });
    const hT1Only = hashSimState(t1OnlyT3Off);

    // All 4 semantic runtime modes produce pairwise-distinct state digests
    expect(new Set([hOff, hBothOn, hT3Only, hT1Only]).size).toBe(4);
  });

  it('[Audit 8d3aefa7 P2-5] recordOfferedRuleCards on base-only IMPLEMENTED_UPGRADE_CARDS records Tide-1 IDs and clears them to [] at Tide 3 without allocating expansionMods when off', () => {
    const ashrainOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ashrain);

    // Onboarding T1+T3 active on base-only pool: Tide 1 records, Tide 3 clears stale Tide-1 IDs
    const simOn = createSimState(108, {
      ...ashrainOpts,
      upgradeCards: IMPLEMENTED_UPGRADE_CARDS,
      enableOnboardingT1Draft: true,
    });
    const t1Choices = rollUpgradeChoices(simOn, 3, IMPLEMENTED_UPGRADE_CARDS);
    expect(t1Choices.length).toBe(3);
    recordOfferedRuleCards(simOn, t1Choices, IMPLEMENTED_UPGRADE_CARDS);
    expect(simOn.expansionMods?.lastOfferedRuleCardIds).toEqual(t1Choices.map((c) => c.id));
    expect(simOn.expansionMods?.consecutiveNoExpansionDrafts).toBe(0);

    expect(applyUpgradeCard(simOn, t1Choices[0]!.id)).toBe(true);
    simOn.tide = 3;
    const t3Choices = rollUpgradeChoices(simOn, 3, IMPLEMENTED_UPGRADE_CARDS);
    expect(t3Choices.length).toBe(3);
    recordOfferedRuleCards(simOn, t3Choices, IMPLEMENTED_UPGRADE_CARDS);
    expect(simOn.expansionMods?.lastOfferedRuleCardIds).toEqual([]);

    // Tide 5 remains clean ([])
    simOn.tide = 5;
    const t5Choices = rollUpgradeChoices(simOn, 3, IMPLEMENTED_UPGRADE_CARDS);
    recordOfferedRuleCards(simOn, t5Choices, IMPLEMENTED_UPGRADE_CARDS);
    expect(simOn.expansionMods?.lastOfferedRuleCardIds).toEqual([]);

    // Standalone T3 active on base-only pool also clears Tide-1 IDs at Tide 3
    const simT3Only = createSimState(108, {
      ...ashrainOpts,
      upgradeCards: IMPLEMENTED_UPGRADE_CARDS,
      enableOnboardingT3Draft: true,
    });
    const t1Standalone = rollUpgradeChoices(simT3Only, 3, IMPLEMENTED_UPGRADE_CARDS);
    recordOfferedRuleCards(simT3Only, t1Standalone, IMPLEMENTED_UPGRADE_CARDS);
    expect(simT3Only.expansionMods?.lastOfferedRuleCardIds).toEqual(t1Standalone.map((c) => c.id));
    simT3Only.tide = 3;
    const t3Standalone = rollUpgradeChoices(simT3Only, 3, IMPLEMENTED_UPGRADE_CARDS);
    recordOfferedRuleCards(simT3Only, t3Standalone, IMPLEMENTED_UPGRADE_CARDS);
    expect(simT3Only.expansionMods?.lastOfferedRuleCardIds).toEqual([]);

    // Baseline OFF (and explicit T3-off override): NEVER allocates expansionMods at Tide 1 or Tide 3,
    // while recording base-pool recentOfferedCardIds deterministically for main's sim-draft-v2 anti-repeat
    for (const offOpts of [
      {},
      { enableOnboardingT1Draft: true, enableOnboardingT3Draft: false },
    ] as const) {
      const simOff = createSimState(108, {
        ...ashrainOpts,
        upgradeCards: IMPLEMENTED_UPGRADE_CARDS,
        ...offOpts,
      });
      const offT1Choices = rollUpgradeChoices(simOff, 3, IMPLEMENTED_UPGRADE_CARDS);
      recordOfferedRuleCards(simOff, offT1Choices, IMPLEMENTED_UPGRADE_CARDS);
      expect(simOff.expansionMods).toBeUndefined();
      expect(simOff.recentOfferedCardIds).toEqual(offT1Choices.map((c) => c.id));
      expect(hashSimState(simOff)).toBe(hashSimState(JSON.parse(JSON.stringify(simOff)) as SimState));

      simOff.tide = 3;
      const offT3Choices = rollUpgradeChoices(simOff, 3, IMPLEMENTED_UPGRADE_CARDS);
      recordOfferedRuleCards(simOff, offT3Choices, IMPLEMENTED_UPGRADE_CARDS);
      expect(simOff.expansionMods).toBeUndefined();
      expect(simOff.recentOfferedCardIds).toEqual(offT3Choices.map((c) => c.id));
      expect(hashSimState(simOff)).toBe(hashSimState(JSON.parse(JSON.stringify(simOff)) as SimState));
    }
  });

  it('[Commit M5] excludes Batch 3A/3B novice trap cards (survival-trench-baffle, chassis-choke-bore-sabot) from onboarding T1/T3 drafts while preserving veteran/T5+ draft eligibility', () => {
    const ashrainOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ashrain);
    const batch3Traps = ['survival-trench-baffle', 'chassis-choke-bore-sabot'] as const;
    const t1Cards = ONBOARDING_T1_TEACHING_BUCKETS.flat();

    // 1. Onboarding T1 & T3 teaching drafts NEVER offer survival-trench-baffle or chassis-choke-bore-sabot
    for (const t1Id of t1Cards) {
      for (let seed = 1; seed <= 80; seed += 1) {
        const sim = createSimState(seed, {
          ...ashrainOpts,
          upgradeCards: starterPool,
          enableOnboardingT1Draft: true,
          enableOnboardingT3Draft: true,
        });
        const t1Offer = rollUpgradeChoices(sim, 3);
        for (const trapId of batch3Traps) {
          expect(t1Offer.some((c) => c.id === trapId), `T1 seed=${seed} must exclude ${trapId}`).toBe(false);
        }
        expect(applyUpgradeCard(sim, t1Id)).toBe(true);
        sim.tide = 3;
        const t3Offer = rollUpgradeChoices(sim, 3);
        for (const trapId of batch3Traps) {
          expect(
            t3Offer.some((c) => c.id === trapId),
            `T3 after ${t1Id} seed=${seed} must exclude ${trapId}`,
          ).toBe(false);
        }
      }
    }

    // 2. Normal/veteran runs (flags off) AND Tide-5+ runs (flags on) STILL draft both cards normally
    const seenVeteranT3 = new Set<string>();
    const seenOnboardingT5 = new Set<string>();
    for (let seed = 1; seed <= 120; seed += 1) {
      const vetSim = createSimState(seed, {
        ...ashrainOpts,
        upgradeCards: starterPool,
      });
      vetSim.tide = 3;
      for (const c of rollUpgradeChoices(vetSim, 3)) {
        seenVeteranT3.add(c.id);
      }

      const t5Sim = createSimState(seed, {
        ...ashrainOpts,
        upgradeCards: starterPool,
        enableOnboardingT1Draft: true,
        enableOnboardingT3Draft: true,
      });
      expect(applyUpgradeCard(t5Sim, 'chassis-kill-vent')).toBe(true);
      t5Sim.tide = 5;
      for (const c of rollUpgradeChoices(t5Sim, 3)) {
        seenOnboardingT5.add(c.id);
      }
    }
    for (const trapId of batch3Traps) {
      expect(seenVeteranT3.has(trapId), `veteran T3 must still offer ${trapId}`).toBe(true);
      expect(seenOnboardingT5.has(trapId), `T5+ must still offer ${trapId}`).toBe(true);
    }
  });
});
