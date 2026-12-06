import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ASHER_SPEC,
  DEFAULT_TURRET_SPEC,
  TURRET_X,
  TURRET_Y,
  applyUpgradeCard,
  beginTide,
  createSimState,
  makeDataAsherSpec,
  makeWardenSpec,
  spawnAsherFromSpec,
  stepSim,
} from '../src/sim/index.ts';
import type {
  AsherSpec,
  RunEndEvent,
  SimInput,
  TideClearEvent,
  TideConfig,
  TideProvider,
} from '../src/sim/types.ts';

function makeDelayedHoldProvider(intermissionTicks = 12): TideProvider {
  const sentinel: AsherSpec = {
    ...DEFAULT_ASHER_SPEC,
    id: 't20_settlement_sentinel',
    maxHp: 999_999,
    speed: 0,
  };
  return (tide: number): TideConfig => ({
    tide,
    name: `测试第 ${tide} 潮`,
    isBossTide: tide === 20,
    intermissionTicks,
    groups: [
      {
        spec: sentinel,
        count: 1,
        spawnIntervalTicks: 1,
        startDelayTicks: 999_999,
        laneX: [TURRET_X],
      },
    ],
  });
}

function makeClearedAfterDirectSpawnProvider(intermissionTicks = 12): TideProvider {
  return (tide: number): TideConfig => ({
    tide,
    name: `清潮第 ${tide} 潮`,
    isBossTide: false,
    intermissionTicks,
    groups: [],
  });
}

describe('T20 victory settlement after quench discharge boss kill (R3.2-B)', () => {
  it('skips post-victory turret firing and projectile spawn when quench_discharge_cone kills the Tide 20 Climax Boss', () => {
    const provider = makeDelayedHoldProvider();
    const state = createSimState(93201, {
      totalTides: 20,
      maxHp: 100,
      enableUpgrades: false,
      includeExpansionCards: true,
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        maxHeat: 100,
        heatPerShot: 12,
        coolRate: 0,
      },
      tideProvider: provider,
    });

    beginTide(state, 20, [], provider);
    expect(state.tide).toBe(20);
    expect(state.totalTides).toBe(20);
    expect(state.phase).toBe('combat');
    expect(state.tideState.pendingSpawns.length).toBeGreaterThan(0);

    expect(applyUpgradeCard(state, 'chassis-quench-discharge')).toBe(true);

    const bossY = TURRET_Y - 180;
    const boss = spawnAsherFromSpec(state, makeWardenSpec(20), TURRET_X, [], bossY);
    boss.entranceComplete = true;
    boss.phase1SummonTriggered = true;
    boss.formIndex = 3;
    boss.hp = 1;
    boss.shield = 0;
    boss.speed = 0;

    // Non-boss escort outside cone: climax boss collapse banishes it and clears pendingSpawns.
    const escort = spawnAsherFromSpec(
      state,
      makeDataAsherSpec('cinder-dart', 20),
      TURRET_X + 180,
      [],
      300,
    );
    escort.speed = 0;

    state.turret.throttleTier = 1;
    state.turret.heat = 80;
    state.turret.fireCooldown = 0;
    const shotsFiredBefore = state.turret.shotsFired;

    const events = stepSim(
      state,
      {
        aimX: boss.x,
        aimY: boss.y,
        holdFire: true,
        throttleDelta: -1,
      },
      provider,
    );

    const fireEvents = events.filter((e) => e.type === 'fire');
    const tideClears = events.filter((e): e is TideClearEvent => e.type === 'tide_clear');
    const runEnds = events.filter((e): e is RunEndEvent => e.type === 'run_end');

    expect(events.some((e) => e.type === 'throttle_change' && e.prevTier === 1 && e.tier === 0)).toBe(true);
    expect(events.some((e) => e.type === 'kill' && e.isBoss === true)).toBe(true);
    expect(events.some((e) => e.type === 'quench_cone')).toBe(true);

    expect(fireEvents).toHaveLength(0);
    expect(state.projectiles).toHaveLength(0);
    expect(state.turret.shotsFired).toBe(shotsFiredBefore);

    expect(tideClears).toHaveLength(1);
    expect(tideClears[0]!.tide).toBe(20);
    expect(runEnds).toHaveLength(1);
    expect(runEnds[0]!.outcome).toBe('victory');
    expect(runEnds[0]!.finalTide).toBe(20);

    expect(state.phase).toBe('victory');
    expect(state.summary?.outcome).toBe('victory');
    expect(state.summary?.finalTide).toBe(20);
    expect(state.ashers).toHaveLength(0);
    expect(state.tideState.pendingSpawns).toHaveLength(0);
  });

  it('preserves T20 victory at 1 HP when quench_discharge_cone kills the boss and one more shot would overheat self-burn into defeat', () => {
    const provider = makeDelayedHoldProvider();
    const state = createSimState(93202, {
      totalTides: 20,
      maxHp: 100,
      enableUpgrades: false,
      includeExpansionCards: true,
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        maxHeat: 100,
        // At Tier 0 (0.45x heatPerShotMult), 70 * 0.45 = 31.5 heat;
        // after quench vents 28 heat from 98 -> 70, one phantom shot hits 100 and triggers lethal #16 self-burn.
        heatPerShot: 70,
        coolRate: 0,
      },
      tideProvider: provider,
    });

    beginTide(state, 20, [], provider);
    expect(applyUpgradeCard(state, 'chassis-quench-discharge')).toBe(true);
    expect(applyUpgradeCard(state, 'survival-emergency-purge-shield')).toBe(true);
    expect(state.cardMods.hasManualVentBarrier).toBe(true);
    expect(state.cardMods.ventBarrierOverheatSelfDamage).toBeGreaterThan(0);

    state.hp = 1;
    state.turret.throttleTier = 1;
    state.turret.heat = 98;
    state.turret.fireCooldown = 0;

    const bossY = TURRET_Y - 180;
    const boss = spawnAsherFromSpec(state, makeWardenSpec(20), TURRET_X, [], bossY);
    boss.entranceComplete = true;
    boss.phase1SummonTriggered = true;
    boss.formIndex = 3;
    boss.hp = 1;
    boss.shield = 0;
    boss.speed = 0;

    const events = stepSim(
      state,
      {
        aimX: boss.x,
        aimY: boss.y,
        holdFire: true,
        throttleDelta: -1,
      },
      provider,
    );

    const runEnds = events.filter((e): e is RunEndEvent => e.type === 'run_end');

    expect(state.phase).toBe('victory');
    expect(state.hp).toBe(1);
    expect(state.turret.overheated).toBe(false);
    expect(state.projectiles).toHaveLength(0);
    expect(state.summary?.outcome).toBe('victory');
    expect(state.summary?.finalTide).toBe(20);

    expect(events.filter((e) => e.type === 'fire')).toHaveLength(0);
    expect(events.filter((e) => e.type === 'overheat')).toHaveLength(0);
    expect(events.filter((e) => e.type === 'turret_hit')).toHaveLength(0);
    expect(events.filter((e) => e.type === 'tide_clear')).toHaveLength(1);
    expect(runEnds).toHaveLength(1);
    expect(runEnds[0]!.outcome).toBe('victory');
    expect(runEnds[0]!.finalTide).toBe(20);

    // Post-victory tick remains a frozen no-op.
    const postVictoryEvents = stepSim(
      state,
      { aimX: TURRET_X, aimY: bossY, holdFire: true },
      provider,
    );
    expect(postVictoryEvents).toEqual([]);
    expect(state.phase).toBe('victory');
    expect(state.summary?.outcome).toBe('victory');
  });

  it('keeps non-final T1..T19 quench_discharge_cone tide clears transitioning normally to upgrade and next tide', () => {
    const idleInput: SimInput = { aimX: TURRET_X, aimY: 200, holdFire: false };

    // Case A: Tide 10 of 20 with upgrades enabled -> intermission -> upgrade choices
    const upgradeProvider = makeClearedAfterDirectSpawnProvider(10);
    const upgradeState = createSimState(93203, {
      totalTides: 20,
      maxHp: 100,
      enableUpgrades: true,
      includeExpansionCards: true,
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        maxHeat: 100,
        heatPerShot: 10,
        coolRate: 0,
      },
      tideProvider: upgradeProvider,
    });

    beginTide(upgradeState, 10, [], upgradeProvider);
    expect(applyUpgradeCard(upgradeState, 'chassis-quench-discharge')).toBe(true);

    const target10 = spawnAsherFromSpec(
      upgradeState,
      makeDataAsherSpec('cinder-dart', 10),
      TURRET_X,
      [],
      TURRET_Y - 180,
    );
    target10.hp = 1;
    target10.shield = 0;
    target10.speed = 0;

    upgradeState.turret.throttleTier = 1;
    upgradeState.turret.heat = 80;
    upgradeState.turret.fireCooldown = 0;

    const clearEvents10 = stepSim(
      upgradeState,
      { aimX: target10.x, aimY: target10.y, holdFire: true, throttleDelta: -1 },
      upgradeProvider,
    );
    expect(clearEvents10.some((e) => e.type === 'quench_cone')).toBe(true);
    expect(clearEvents10.some((e) => e.type === 'tide_clear' && e.tide === 10)).toBe(true);
    expect(clearEvents10.some((e) => e.type === 'run_end')).toBe(false);
    expect(upgradeState.phase).toBe('intermission');
    expect(upgradeState.tideState.pendingUpgradeAfterClear).toBe(true);

    for (let t = 0; t < 20 && upgradeState.phase === 'intermission'; t += 1) {
      stepSim(upgradeState, idleInput, upgradeProvider);
    }
    expect(upgradeState.phase).toBe('upgrade');
    expect(upgradeState.upgradeChoices.length).toBeGreaterThan(0);

    // Case B: Tide 19 of 20 without upgrades -> intermission -> Tide 20 combat
    const nextTideProvider = makeClearedAfterDirectSpawnProvider(8);
    const tide19State = createSimState(93204, {
      totalTides: 20,
      maxHp: 100,
      enableUpgrades: false,
      includeExpansionCards: true,
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        maxHeat: 100,
        heatPerShot: 10,
        coolRate: 0,
      },
      tideProvider: nextTideProvider,
    });

    beginTide(tide19State, 19, [], nextTideProvider);
    expect(applyUpgradeCard(tide19State, 'chassis-quench-discharge')).toBe(true);

    const target19 = spawnAsherFromSpec(
      tide19State,
      makeDataAsherSpec('cinder-dart', 19),
      TURRET_X,
      [],
      TURRET_Y - 180,
    );
    target19.hp = 1;
    target19.shield = 0;
    target19.speed = 0;

    tide19State.turret.throttleTier = 1;
    tide19State.turret.heat = 80;
    tide19State.turret.fireCooldown = 0;

    const clearEvents19 = stepSim(
      tide19State,
      { aimX: target19.x, aimY: target19.y, holdFire: true, throttleDelta: -1 },
      nextTideProvider,
    );
    expect(clearEvents19.some((e) => e.type === 'quench_cone')).toBe(true);
    expect(clearEvents19.some((e) => e.type === 'tide_clear' && e.tide === 19)).toBe(true);
    expect(clearEvents19.some((e) => e.type === 'run_end')).toBe(false);
    expect(tide19State.phase).toBe('intermission');

    for (let t = 0; t < 20 && tide19State.phase === 'intermission'; t += 1) {
      stepSim(tide19State, idleInput, nextTideProvider);
    }
    expect(tide19State.phase).toBe('combat');
    expect(tide19State.tide).toBe(20);
  });
});
