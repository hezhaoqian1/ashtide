import { describe, expect, it } from 'vitest';
import { CARD_BY_ID, UPGRADE_CARDS } from '../src/data/cards.ts';
import type { CardEffect, UpgradeCardDef } from '../src/data/types.ts';
import {
  ARMORED_ASHER_SPEC,
  ARMOR_MITIGATION_SCALE,
  DEFAULT_ASHER_SPEC,
  DEFAULT_TIDE_CLEAR_REPAIR,
  DEFAULT_TURRET_SPEC,
  DEFENSE_LINE_Y,
  FIELD_TUNINGS,
  FIELD_TUNING_CATEGORY,
  HIGHWAY_LANES,
  IMPLEMENTED_UPGRADE_CARDS,
  POST_CLEAR_PAUSE_TICKS,
  ROAD_TO_WORLD_SCALE,
  RULE_CARD_DRAFT_TIDES,
  SPRINTER_ASHER_SPEC,
  TICK_RATE,
  TOP_ENGAGE_Y,
  TURRET_X,
  UPGRADE_POOL,
  applyFieldTuning,
  applyUpgradeCard,
  buildTideState,
  countEligibleFieldTunings,
  countEligibleUpgrades,
  createSimState,
  getDefaultTideConfig,
  getTideDraftKind,
  getUpgradeStackCount,
  hashSimState,
  makeWardenSpec,
  resolveDraftOfferKind,
  rollFieldTuningChoices,
  rollUpgradeChoices,
  stepSim,
  stepTideSpawner,
  type AsherSpec,
  type CardModifiers,
  type HitEvent,
  type OverheatBlastEvent,
  type OverheatEvent,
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
    expect(UPGRADE_POOL.length).toBeGreaterThanOrEqual(6);
    expect(IMPLEMENTED_UPGRADE_CARDS.length).toBe(6);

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

    expect(state.turret.spec.projectileCount).toBe(3);
    expect(state.turret.spec.damage).toBeCloseTo(24 * 0.52, 2);
    expect(state.turret.spec.spreadRad).toBeCloseTo((12 * Math.PI) / 180 / 2, 4);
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
    expect(hits[0]!.damage).toBeCloseTo(12.48, 2);

    // Verify pierceDelta -1 reduces existing pierce >= 1 by 1 (minimum 0 = 1 target)
    const piercingState = createSimState(2002, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, pierce: 2 },
    });
    expect(applyUpgradeCard(piercingState, 'ballistics-trifurcate-prism')).toBe(true);
    expect(piercingState.turret.spec.pierce).toBe(1);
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
    const doubleKillState = createSimState(2103, {
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        spreadRad: 0,
        damage: 80,
        critChance: 0,
        pierce: 1,
        projectileSpeed: 6000,
        overheatCoolRate: 0,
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
    doubleKillState.turret.heat = 25 + ventEff.heatRefund;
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

    // 4. Synergy with chassis-overheat-blast: kill shaves cutTicks off overheatExtraLockTicks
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
    expect(comboState.turret.heat).toBeCloseTo(100 - ventEff.heatRefund, 2);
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

    // Single first shot heat check
    stepSim(fullHpState, { aimX: TURRET_X, aimY: 120, holdFire: true });
    stepSim(halfHpState, { aimX: TURRET_X, aimY: 120, holdFire: true });
    expect(fullHpState.turret.heat).toBeCloseTo(DEFAULT_TURRET_SPEC.heatPerShot, 4);
    expect(halfHpState.turret.heat).toBeCloseTo(
      DEFAULT_TURRET_SPEC.heatPerShot * (1 + 5 * redlineEff.heatPerShotPer10PctMissing),
      4,
    );

    // Run 60 more ticks of continuous fire -> half HP fires roughly 2x as many shots
    for (let t = 0; t < 60; t += 1) {
      stepSim(fullHpState, { aimX: TURRET_X, aimY: 120, holdFire: true });
      stepSim(halfHpState, { aimX: TURRET_X, aimY: 120, holdFire: true });
    }
    expect(halfHpState.turret.shotsFired).toBeGreaterThan(fullHpState.turret.shotsFired + 6);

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
    expect(expectedArmoredDamage).toBeGreaterThan(unshreddedDamage + 50);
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

    // Spawn 2 ashers in adjacent lanes (270 and 352 -> distance 82 px <= searchRadius * 1.15)
    stepSim(state, { aimX: TURRET_X, aimY: 120, holdFire: false });
    stepSim(state, { aimX: TURRET_X, aimY: 120, holdFire: false });
    expect(state.ashers.length).toBe(2);
    const primary = state.ashers[0]!;
    const neighbor = state.ashers[1]!;
    primary.x = HIGHWAY_LANES[2]!;
    primary.y = 460;
    neighbor.x = HIGHWAY_LANES[3]!;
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

    // Pick a non-damage-altering card (chassis-kill-vent or survival-redline-adrenaline or chassis-overheat-blast)
    const neutralIdx = state.upgradeChoices.findIndex(
      (c) =>
        c.id === 'chassis-kill-vent' ||
        c.id === 'survival-redline-adrenaline' ||
        c.id === 'chassis-overheat-blast',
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
    expect(breachEvent!.damage).toBe(Math.round(20 * wagerEff.breachDamageTakenMultiplier));
    expect(state.hp).toBe(hpBeforeBreach - Math.round(20 * wagerEff.breachDamageTakenMultiplier));

    // Finish remaining Tide 2 asher cleanly by shooting it down -> Tide 2 clear enters field_tuning draft with 3 choices
    advanceUntilPhase(state, 'upgrade', 600, { aimX: TURRET_X, aimY: 120, holdFire: true });
    expect(state.phase).toBe('upgrade');
    expect(state.activeDraftKind).toBe('field_tuning');
    expect(state.cardMods.activeTideArmorShredBonus).toBe(0);
    expect(state.cardMods.activeTideDamageBonus).toBe(0);
    expect(state.cardMods.pendingDraftChoicesCount).toBe(3);
    expect(state.upgradeChoices.length).toBe(3);
  });

  it('transitions smoothly through intermission after all 6 cards are exhausted (with empty fieldTunings) and enforces custom upgradeCards draftPolicy', () => {
    const fastProvider = makeCustomTideProvider(
      { ...DEFAULT_ASHER_SPEC, maxHp: 20, speed: 120, reward: 10 },
      { count: 1, startDelayTicks: 0, laneX: [TURRET_X], intermissionTicks: 12 },
    );

    const state = createSimState(2601, {
      totalTides: 8,
      turretSpec: { ...DEFAULT_TURRET_SPEC, spreadRad: 0, damage: 45, critChance: 0 },
      tideProvider: fastProvider,
      fieldTunings: [],
    });

    // Clear Tides 1..6 and pick all 6 implemented rule cards (with empty fieldTunings, every tide falls back to rule_card)
    for (let expectedTide = 1; expectedTide <= 6; expectedTide += 1) {
      advanceUntilPhase(state, 'upgrade', 400);
      expect(state.phase).toBe('upgrade');
      expect(state.tide).toBe(expectedTide);
      expect(state.upgradeChoices.length).toBeGreaterThanOrEqual(1);
      stepSim(state, { aimX: TURRET_X, aimY: 120, selectedCardIndex: 0 });
      expect(state.phase).toBe('combat');
      expect(state.tide).toBe(expectedTide + 1);
    }

    expect(state.appliedUpgrades.length).toBe(6);
    expect(countEligibleUpgrades(state)).toBe(0);
    expect(rollUpgradeChoices(state, 3)).toEqual([]);

    // Clear Tide 7 with 0 cards left -> must NOT enter upgrade, must pass through normal intermission into Tide 8 -> victory
    let sawNormalIntermission = false;
    let sawExtraUpgrade = false;
    for (let t = 0; t < 800 && state.phase !== 'victory'; t += 1) {
      const evs = stepSim(state, { aimX: TURRET_X, aimY: 120, holdFire: true });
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
    expect(state.tide).toBe(8);

    // Custom upgradeCards pool: respects minTide, excludedTurrets, and exclusiveGroup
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
    expect(countEligibleUpgrades(customState)).toBe(2); // only group-a & group-b at tide 1
    expect(applyUpgradeCard(customState, 'custom-excluded')).toBe(false);
    expect(applyUpgradeCard(customState, 'custom-late-tide')).toBe(false);
    expect(applyUpgradeCard(customState, 'custom-group-a')).toBe(true);
    expect(applyUpgradeCard(customState, 'custom-group-b')).toBe(false); // excluded by exclusiveGroup

    customState.tide = 3;
    expect(countEligibleUpgrades(customState)).toBe(1); // custom-late-tide unlocked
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
        laneX: [HIGHWAY_LANES[2]!, HIGHWAY_LANES[3]!, HIGHWAY_LANES[1]!],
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

    // Every single one of the 26 CardModifiers fields must affect hashSimState
    const cardModKeys: ReadonlyArray<keyof CardModifiers> = [
      'killOverheatCutSec',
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
    ];
    for (const key of cardModKeys) {
      mutateAndCompare((s) => {
        s.cardMods[key] = s.cardMods[key] + 1;
      });
    }
  });

  it('orchestrates 5-lane highway formations across tides 1..5+, boss wardens, and non-finite sanitization across all 6 cards', () => {
    expect(HIGHWAY_LANES).toEqual([105, 188, 270, 352, 435]);

    const t1 = getDefaultTideConfig(1);
    expect(t1.isBossTide).toBe(false);
    expect(t1.groups.length).toBe(1);
    expect(t1.groups[0]!.count).toBe(8);
    expect(t1.groups[0]!.spawnIntervalTicks).toBe(44);
    expect(t1.groups[0]!.spec.archetype).toBe('crawler');
    const t1State = buildTideState(t1);
    const t1LaneSet = new Set(t1State.pendingSpawns.map((p) => p.laneX));
    for (const lane of HIGHWAY_LANES) {
      expect(t1LaneSet.has(lane)).toBe(true);
    }

    const t2 = getDefaultTideConfig(2);
    expect(t2.groups.some((g) => g.spec.archetype === 'sprinter')).toBe(true);
    expect(SPRINTER_ASHER_SPEC.maxHp).toBe(36);
    expect(SPRINTER_ASHER_SPEC.speed).toBe(96);
    expect(SPRINTER_ASHER_SPEC.radius).toBe(14);
    expect(SPRINTER_ASHER_SPEC.reward).toBe(12);

    const t3 = getDefaultTideConfig(3);
    expect(t3.groups.some((g) => g.spec.archetype === 'armored')).toBe(true);
    expect(ARMORED_ASHER_SPEC.maxHp).toBe(105);
    expect(ARMORED_ASHER_SPEC.maxShield).toBe(45);
    expect(ARMORED_ASHER_SPEC.armor).toBe(24);
    expect(ARMORED_ASHER_SPEC.speed).toBe(44);
    expect(ARMORED_ASHER_SPEC.radius).toBe(20);
    expect(ARMORED_ASHER_SPEC.reward).toBe(20);

    const t5 = getDefaultTideConfig(5);
    expect(t5.isBossTide).toBe(true);
    const bossGroup = t5.groups.find((g) => g.spec.isBoss);
    expect(bossGroup).toBeDefined();
    expect(bossGroup?.spec.id).toBe('tidebringer-ironspine');
    expect(bossGroup?.spec.name).toBe('铁脊执潮者');
    expect(bossGroup?.spec.archetype).toBe('warden');
    expect(bossGroup?.spec.formIndex).toBe(1);
    expect(bossGroup?.spec.maxHp).toBe(858);
    expect(bossGroup?.spec.maxShield).toBe(240);
    expect(bossGroup?.spec.radius).toBe(28.5);
    expect(bossGroup?.spec.hardness).toBe(0.9);
    expect(bossGroup?.spec.shieldDamageReduction).toBe(0.48);
    expect(bossGroup?.spec.kbResist).toBe(0.85);

    expect(makeWardenSpec(10).formIndex).toBe(2);
    expect(makeWardenSpec(15).formIndex).toBe(3);
    expect(makeWardenSpec(20).formIndex).toBe(4);
    expect(makeWardenSpec(25).formIndex).toBe(4);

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

    // Non-finite turretSpec values stay finite across all 6 system cards & combat
    const brokenTurretState = createSimState(7002, {
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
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
    for (const card of IMPLEMENTED_UPGRADE_CARDS) {
      expect(applyUpgradeCard(brokenTurretState, card.id)).toBe(true);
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
    const primary = createSimState(7200, { totalTides: 5 });
    let cloned: SimState | null = null;
    let sawBossSpawn = false;

    for (let t = 0; t < 18000 && primary.phase !== 'victory' && primary.phase !== 'defeat'; t += 1) {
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
          .filter((a) => a.y + a.radius > TOP_ENGAGE_Y)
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

  it('handles overheat_blast + kill_heat_vent same-tick multi-kill unlock and multi-bounce + pierce custom card synergy', () => {
    // 1. Overheat blast kills 5 near-wall crawlers on trigger tick -> shaves 42 lock ticks + heat and unlocks ONCE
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
          count: 6,
          startDelayTicks: 0,
          spawnIntervalTicks: 1,
          laneX: [105, 188, 352, 435, 105, 435],
        },
      ),
    });
    expect(applyUpgradeCard(blastUnlockState, 'chassis-overheat-blast')).toBe(true);
    expect(applyUpgradeCard(blastUnlockState, 'chassis-kill-vent')).toBe(true);

    for (let t = 0; t < 6; t += 1) {
      stepSim(blastUnlockState, { aimX: TURRET_X, aimY: 120, holdFire: false });
    }
    expect(blastUnlockState.ashers.length).toBe(6);
    for (let i = 0; i < 5; i += 1) {
      blastUnlockState.ashers[i]!.y = 700;
    }
    blastUnlockState.ashers[5]!.y = 200; // far target keeps tide in combat

    // Aim center (misses side lanes) and trigger overheat on tick 1
    const triggerEvs = stepSim(blastUnlockState, { aimX: TURRET_X, aimY: 120, holdFire: true });
    const enteredCount = triggerEvs.filter((e) => e.type === 'overheat' && e.entered).length;
    const exitedCount = triggerEvs.filter((e) => e.type === 'overheat' && !e.entered).length;
    const blastEv = triggerEvs.find(
      (e): e is OverheatBlastEvent => e.type === 'overheat_blast',
    );

    expect(enteredCount).toBe(1);
    expect(exitedCount).toBe(1);
    expect(blastEv?.hitCount).toBe(5);
    expect(blastUnlockState.kills).toBe(5);
    expect(blastUnlockState.turret.overheated).toBe(false);
    expect(blastUnlockState.turret.overheatExtraLockTicks).toBe(0);
    expect(blastUnlockState.turret.heat).toBeLessThanOrEqual(25);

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

  it('enforces the 8+11 two-tier draft cadence across a full 20-tide run with zero drought and deterministic hashes', () => {
    expect(RULE_CARD_DRAFT_TIDES).toEqual([1, 3, 5, 8, 10, 13, 15, 18]);

    const fastProvider = makeCustomTideProvider(
      { ...DEFAULT_ASHER_SPEC, maxHp: 20, speed: 120, reward: 10 },
      { count: 1, startDelayTicks: 0, laneX: [TURRET_X], intermissionTicks: 0 },
    );

    const runFull20Tide = (seed: number): {
      readonly draftKindsByClearedTide: Map<number, TideDraftKind>;
      readonly choiceCountsByClearedTide: Map<number, number>;
      readonly finalHash: string;
      readonly appliedCount: number;
    } => {
      const state = createSimState(seed, {
        totalTides: 20,
        turretSpec: { ...DEFAULT_TURRET_SPEC, spreadRad: 0, damage: 60, critChance: 0 },
        tideProvider: fastProvider,
      });
      const draftKindsByClearedTide = new Map<number, TideDraftKind>();
      const choiceCountsByClearedTide = new Map<number, number>();

      for (let t = 0; t < 4000 && state.phase !== 'victory' && state.phase !== 'defeat'; t += 1) {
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
          stepSim(state, { aimX: TURRET_X, aimY: 120, holdFire: true });
        }
      }

      expect(state.phase).toBe('victory');
      expect(state.tide).toBe(20);
      return {
        draftKindsByClearedTide,
        choiceCountsByClearedTide,
        finalHash: hashSimState(state),
        appliedCount: state.appliedUpgrades.length,
      };
    };

    const runA = runFull20Tide(8801);
    const runB = runFull20Tide(8801);

    // Every single cleared tide 1..19 offers a non-empty draft (zero drought!)
    expect(runA.draftKindsByClearedTide.size).toBe(19);
    expect(runA.appliedCount).toBe(19);
    expect(runA.finalHash).toBe(runB.finalHash);

    // Every field_tuning draft delivers >= 3 choices; rule_card drafts deliver min(3, remaining) >= 1
    let remainingRuleCards = IMPLEMENTED_UPGRADE_CARDS.length;
    for (let clearedTide = 1; clearedTide <= 19; clearedTide += 1) {
      const actualKind = runA.draftKindsByClearedTide.get(clearedTide);
      const count = runA.choiceCountsByClearedTide.get(clearedTide) ?? 0;
      if (getTideDraftKind(clearedTide) === 'field_tuning') {
        expect(actualKind).toBe('field_tuning');
        expect(count).toBeGreaterThanOrEqual(3);
      } else if (remainingRuleCards > 0) {
        expect(actualKind).toBe('rule_card');
        expect(count).toBeGreaterThanOrEqual(Math.min(3, remainingRuleCards));
        remainingRuleCards -= 1;
      } else {
        // Once the 6 implemented rule cards are exhausted, fallback keeps drafting 3-choice field_tuning
        expect(actualKind).toBe('field_tuning');
        expect(count).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it('applies all 6 FIELD_TUNINGS faithfully, filters hull_repair & armor_penetration by state, and supports 4-choice wager on field_tuning tides', () => {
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

    // 2. Verify all 6 tuning effects in combat & state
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

    // barrel_damage (+3% additive)
    expect(applyFieldTuning(effectState, 'tuning-barrel-rifling')).toBe(true);
    expect(effectState.cardMods.tuningDamageBonus).toBeCloseTo(0.03, 4);

    // fire_cadence (+3.5% fireRate, heatPerShot * 0.985)
    expect(applyFieldTuning(effectState, 'tuning-feed-servo')).toBe(true);
    expect(effectState.cardMods.tuningFireRateBonus).toBeCloseTo(0.035, 4);
    expect(effectState.turret.spec.heatPerShot).toBeCloseTo(10 * 0.985, 4);

    // cooling_capacity (+3.5% coolRate, +3 maxHeat)
    expect(applyFieldTuning(effectState, 'tuning-cooling-fins')).toBe(true);
    expect(effectState.cardMods.tuningCoolRateBonus).toBeCloseTo(0.035, 4);
    expect(effectState.turret.spec.maxHeat).toBe(103);

    // hull_repair (+18 HP, UNAFFECTED by missing_hp_overdrive tideRepairMultiplier = 0.55)
    expect(applyUpgradeCard(effectState, 'survival-redline-adrenaline')).toBe(true);
    effectState.hp = 50;
    expect(applyFieldTuning(effectState, 'tuning-hull-patch')).toBe(true);
    expect(effectState.hp).toBe(68);

    // hull_plating (+10 maxHp, +10 hp)
    expect(applyFieldTuning(effectState, 'tuning-bulkhead-brace')).toBe(true);
    expect(effectState.maxHp).toBe(110);
    expect(effectState.hp).toBe(78);

    // armor_penetration (+8% baseArmorShred, affects hit damage vs 100-armor enemy)
    expect(applyFieldTuning(effectState, 'tuning-slag-coating')).toBe(true);
    expect(effectState.cardMods.baseArmorShred).toBeCloseTo(0.08, 4);

    // Spawn armored dummy and hit once -> damage uses BOTH tuningDamageBonus (+3%) AND baseArmorShred (+8%)
    stepSim(effectState, { aimX: TURRET_X, aimY: 400, holdFire: false });
    effectState.ashers[0]!.y = 400;
    let combatHit: HitEvent | undefined;
    for (let t = 0; t < 20 && combatHit === undefined; t += 1) {
      const evs = stepSim(effectState, { aimX: TURRET_X, aimY: 400, holdFire: t === 0 });
      combatHit = evs.find((e): e is HitEvent => e.type === 'hit');
    }
    expect(combatHit).toBeDefined();
    const expectedRaw = 100 * 1.03;
    const expectedEffArmor = 100 * (1 - 0.08);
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
    boss.x = 270;
    boss.y = 350;
    escort.x = 270;
    escort.y = 240;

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
