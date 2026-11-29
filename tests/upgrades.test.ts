import { describe, expect, it } from 'vitest';
import {
  ARMORED_ASHER_SPEC,
  DEFAULT_ASHER_SPEC,
  DEFAULT_TURRET_SPEC,
  HIGHWAY_LANES,
  SPRINTER_ASHER_SPEC,
  TOP_ENGAGE_Y,
  TURRET_X,
  UPGRADE_POOL,
  applyUpgradeCard,
  buildTideState,
  createSimState,
  getDefaultTideConfig,
  getUpgradeStackCount,
  hashSimState,
  makeWardenSpec,
  rollUpgradeChoices,
  stepSim,
  type AsherSpec,
  type HitEvent,
  type KillEvent,
  type OverheatEvent,
  type SimEvent,
  type SimInput,
  type SimState,
  type TideConfig,
  type UpgradeOfferedEvent,
  type UpgradePickedEvent,
} from '../src/sim/index.ts';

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

describe('upgrade card loop, concrete card effects, pacing, and determinism', () => {
  it('enters upgrade phase after clearing tide 1, offers 3 unique cards, pauses on invalid selections, and advances to tide 2 on valid pick', () => {
    const provider = makeCustomTideProvider(
      { ...DEFAULT_ASHER_SPEC, maxHp: 30, speed: 90, reward: 10 },
      { count: 1, startDelayTicks: 1, laneX: [TURRET_X] },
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
    expect(UPGRADE_POOL.length).toBe(9);

    const events = advanceUntilPhase(state, 'upgrade', 200);
    expect(state.phase).toBe('upgrade');
    expect(state.tide).toBe(1);
    expect(state.upgradeChoices.length).toBe(3);

    const choiceIds = state.upgradeChoices.map((c) => c.id);
    expect(new Set(choiceIds).size).toBe(3);
    for (const choice of state.upgradeChoices) {
      expect(UPGRADE_POOL.some((card) => card.id === choice.id)).toBe(true);
      expect(choice.name.length).toBeGreaterThan(0);
      expect(choice.category.length).toBeGreaterThan(0);
      expect(choice.summary.length).toBeGreaterThan(0);
    }

    const offered = events.find(
      (e): e is UpgradeOfferedEvent => e.type === 'upgrade_offered',
    );
    expect(offered).toBeDefined();
    expect(offered?.tide).toBe(1);
    expect(offered?.choices.map((c) => c.id)).toEqual(choiceIds);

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

    // Seed residual projectiles, heat, overheat, and fire cooldown to verify clean reset on pick
    state.turret.heat = 88;
    state.turret.overheated = true;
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
      isCrit: false,
      pierceLeft: 0,
      piercedCount: 0,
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
    expect(state.turret.fireCooldown).toBe(0);
    expect(state.turret.aimAngle).toBe(pausedAim);

    const pickedEvent = pickEvents.find(
      (e): e is UpgradePickedEvent => e.type === 'upgrade_picked',
    );
    expect(pickedEvent).toEqual({
      type: 'upgrade_picked',
      tick: state.tick,
      tide: 1,
      cardId: chosen.id,
      cardName: chosen.name,
      choiceIndex: 1,
    });
    expect(
      pickEvents.some((e) => e.type === 'overheat' && !e.entered),
    ).toBe(true);
    expect(
      pickEvents.some((e) => e.type === 'tide_start' && e.tide === 2),
    ).toBe(true);
  });

  it('applies twin_barrel, pierce_core, kill_vent, and bulwark_patch with real gameplay effects', () => {
    // 1. twin_barrel: +1 projectile per volley, tight spread >= 0.055 (no midfield dead-zone), damage * 0.78, strictly monotonic total volley damage across 3 stacks
    const twinState = createSimState(2001, {
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        critChance: 0,
      },
      tideProvider: makeCustomTideProvider(
        { ...DEFAULT_ASHER_SPEC, maxHp: 5000, speed: 0 },
        { startDelayTicks: 0, laneX: [TURRET_X] },
      ),
    });
    const baseVolleyDamage =
      twinState.turret.spec.projectileCount * twinState.turret.spec.damage;
    expect(applyUpgradeCard(twinState, 'twin_barrel')).toBe(true);
    expect(twinState.turret.spec.projectileCount).toBe(2);
    expect(twinState.turret.spec.spreadRad).toBeCloseTo(0.055, 4);
    expect(twinState.turret.spec.damage).toBeCloseTo(DEFAULT_TURRET_SPEC.damage * 0.78, 2);
    const stack1VolleyDamage =
      twinState.turret.spec.projectileCount * twinState.turret.spec.damage;
    expect(stack1VolleyDamage).toBeGreaterThan(baseVolleyDamage);

    // Midfield straight-ahead target (y = 450) must be struck cleanly by 1-stack twin_barrel (no dead-zone gap)
    stepSim(twinState, { aimX: TURRET_X, aimY: 450, holdFire: false });
    twinState.ashers[0]!.y = 450;
    stepSim(twinState, { aimX: TURRET_X, aimY: 450, holdFire: true });
    expect(twinState.projectiles.length).toBe(2);
    expect(twinState.projectiles[0]!.vx).toBeLessThan(0);
    expect(twinState.projectiles[1]!.vx).toBeGreaterThan(0);

    let midfieldHits = 0;
    for (let t = 0; t < 40; t += 1) {
      const evs = stepSim(twinState, { aimX: TURRET_X, aimY: 450, holdFire: false });
      midfieldHits += evs.filter((e) => e.type === 'hit').length;
    }
    expect(midfieldHits).toBeGreaterThanOrEqual(1);

    expect(applyUpgradeCard(twinState, 'twin_barrel')).toBe(true);
    const stack2VolleyDamage =
      twinState.turret.spec.projectileCount * twinState.turret.spec.damage;
    expect(stack2VolleyDamage).toBeGreaterThan(stack1VolleyDamage);

    expect(applyUpgradeCard(twinState, 'twin_barrel')).toBe(true);
    const stack3VolleyDamage =
      twinState.turret.spec.projectileCount * twinState.turret.spec.damage;
    expect(stack3VolleyDamage).toBeGreaterThan(stack2VolleyDamage);

    expect(twinState.turret.spec.projectileCount).toBe(4);
    expect(applyUpgradeCard(twinState, 'twin_barrel')).toBe(false);
    expect(getUpgradeStackCount(twinState, 'twin_barrel')).toBe(3);

    // 2. pierce_core: +1 pierce, +18% projectile speed, pierces 2 aligned ashers in 1 shot
    const pierceState = createSimState(2002, {
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        spreadRad: 0,
        damage: 20,
        critChance: 0,
        pierce: 0,
      },
      tideProvider: makeCustomTideProvider(
        { ...DEFAULT_ASHER_SPEC, maxHp: 100, speed: 0, radius: 16 },
        { count: 2, startDelayTicks: 0, spawnIntervalTicks: 1, laneX: [TURRET_X] },
      ),
    });
    expect(applyUpgradeCard(pierceState, 'pierce_core')).toBe(true);
    expect(pierceState.turret.spec.pierce).toBe(1);
    expect(pierceState.turret.spec.projectileSpeed).toBe(
      Math.round(DEFAULT_TURRET_SPEC.projectileSpeed * 1.18),
    );

    stepSim(pierceState, { aimX: TURRET_X, aimY: 100, holdFire: false });
    stepSim(pierceState, { aimX: TURRET_X, aimY: 100, holdFire: false });
    expect(pierceState.ashers.length).toBe(2);
    pierceState.ashers[0]!.y = 380;
    pierceState.ashers[1]!.y = 450;

    const hits: HitEvent[] = [];
    for (let t = 0; t < 40; t += 1) {
      const evs = stepSim(pierceState, {
        aimX: TURRET_X,
        aimY: 100,
        holdFire: t === 0,
      });
      for (const ev of evs) {
        if (ev.type === 'hit') {
          hits.push(ev);
        }
      }
    }
    expect(hits.length).toBe(2);
    expect(hits[0]!.piercedCount).toBe(0);
    expect(hits[1]!.piercedCount).toBe(1);
    expect(pierceState.ashers[0]!.hp).toBe(80);
    expect(pierceState.ashers[1]!.hp).toBe(80);

    // 3. kill_vent: refunds 14 heat on kill and can unlock overheat early with overheat event
    const ventState = createSimState(2003, {
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        spreadRad: 0,
        damage: 80,
        critChance: 0,
        projectileSpeed: 2400,
        overheatCoolRate: 1, // tiny passive cooling so only kill refund unlocks overheat
        overheatUnlockRatio: 0.25,
        maxHeat: 100,
      },
      tideProvider: makeCustomTideProvider(
        { ...DEFAULT_ASHER_SPEC, maxHp: 40, speed: 0 },
        { count: 2, startDelayTicks: 0, spawnIntervalTicks: 1, laneX: [TURRET_X] },
      ),
    });
    expect(applyUpgradeCard(ventState, 'kill_vent')).toBe(true);
    expect(ventState.killHeatRefund).toBe(14);

    // Spawn 2 ashers (second keeps tide alive so we stay in combat)
    stepSim(ventState, { aimX: TURRET_X, aimY: 100, holdFire: false });
    stepSim(ventState, { aimX: TURRET_X, aimY: 100, holdFire: false });
    ventState.ashers[0]!.y = 500;
    ventState.ashers[1]!.x = 105;
    ventState.ashers[1]!.y = 500;

    // Fire 1 shot toward asher[0], then immediately enter overheat right above unlock threshold
    stepSim(ventState, { aimX: TURRET_X, aimY: 100, holdFire: true });
    expect(ventState.projectiles.length).toBe(1);
    ventState.turret.heat = 34;
    ventState.turret.overheated = true;

    let unlockedByKill = false;
    let sawKill = false;
    for (let t = 0; t < 20; t += 1) {
      const evs = stepSim(ventState, { aimX: TURRET_X, aimY: 100, holdFire: true });
      if (evs.some((e) => e.type === 'kill')) {
        sawKill = true;
      }
      if (evs.some((e): e is OverheatEvent => e.type === 'overheat' && !e.entered)) {
        unlockedByKill = true;
        break;
      }
    }
    expect(sawKill).toBe(true);
    expect(unlockedByKill).toBe(true);
    expect(ventState.turret.overheated).toBe(false);
    expect(ventState.turret.heat).toBeLessThanOrEqual(25);

    // 4. bulwark_patch: +20 maxHp, immediate +35 heal clamped to maxHp, unlimited stacks
    const patchState = createSimState(2004, { maxHp: 100 });
    patchState.hp = 50;
    expect(applyUpgradeCard(patchState, 'bulwark_patch')).toBe(true);
    expect(patchState.maxHp).toBe(120);
    expect(patchState.hp).toBe(85);

    patchState.hp = 115;
    expect(applyUpgradeCard(patchState, 'bulwark_patch')).toBe(true);
    expect(patchState.maxHp).toBe(140);
    expect(patchState.hp).toBe(140);

    for (let i = 0; i < 4; i += 1) {
      expect(applyUpgradeCard(patchState, 'bulwark_patch')).toBe(true);
    }
    expect(getUpgradeStackCount(patchState, 'bulwark_patch')).toBe(6);
    expect(patchState.maxHp).toBe(220);
  });

  it('applies remaining 5 cards accurately and enforces stack limits & tide-clear healing rules', () => {
    // crit_overclock (capped at 0.80 critChance)
    const critState = createSimState(3001, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, critChance: 0.72, critMultiplier: 2.0 },
    });
    expect(applyUpgradeCard(critState, 'crit_overclock')).toBe(true);
    expect(critState.turret.spec.critChance).toBe(0.8);
    expect(critState.turret.spec.critMultiplier).toBe(2.45);

    // heavy_caliber
    const heavyState = createSimState(3002);
    expect(applyUpgradeCard(heavyState, 'heavy_caliber')).toBe(true);
    expect(heavyState.turret.spec.damage).toBeCloseTo(DEFAULT_TURRET_SPEC.damage * 1.42, 2);
    expect(heavyState.turret.spec.projectileRadius).toBe(
      DEFAULT_TURRET_SPEC.projectileRadius + 1.5,
    );
    expect(heavyState.turret.spec.heatPerShot).toBeCloseTo(
      DEFAULT_TURRET_SPEC.heatPerShot + 0.8,
      2,
    );
    expect(heavyState.turret.spec.fireRate).toBeCloseTo(
      DEFAULT_TURRET_SPEC.fireRate * 0.86,
      2,
    );

    // rapid_cycling
    const rapidState = createSimState(3003);
    expect(applyUpgradeCard(rapidState, 'rapid_cycling')).toBe(true);
    expect(rapidState.turret.spec.fireRate).toBeCloseTo(
      DEFAULT_TURRET_SPEC.fireRate * 1.3,
      2,
    );
    expect(rapidState.turret.spec.coolRate).toBeCloseTo(
      DEFAULT_TURRET_SPEC.coolRate * 1.24,
      2,
    );

    // cryo_sink (max 2 stacks, overheatUnlockRatio capped at 0.60)
    const cryoState = createSimState(3004, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, overheatUnlockRatio: 0.52 },
    });
    expect(applyUpgradeCard(cryoState, 'cryo_sink')).toBe(true);
    expect(cryoState.turret.spec.overheatUnlockRatio).toBe(0.6);
    expect(cryoState.turret.spec.coolRate).toBeCloseTo(
      DEFAULT_TURRET_SPEC.coolRate * 1.42,
      2,
    );
    expect(cryoState.turret.spec.overheatCoolRate).toBeCloseTo(
      DEFAULT_TURRET_SPEC.overheatCoolRate * 1.42,
      2,
    );
    expect(applyUpgradeCard(cryoState, 'cryo_sink')).toBe(true);
    expect(applyUpgradeCard(cryoState, 'cryo_sink')).toBe(false);

    // bounty_salvage: +55% kill reward and +12 hp heal on non-final tide clear (not final tide)
    const bountyProvider = makeCustomTideProvider(
      { ...DEFAULT_ASHER_SPEC, maxHp: 25, speed: 90, reward: 10 },
      { count: 1, startDelayTicks: 1, laneX: [TURRET_X] },
    );
    const bountyState = createSimState(3005, {
      totalTides: 2,
      maxHp: 100,
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        spreadRad: 0,
        damage: 40,
        critChance: 0,
      },
      tideProvider: bountyProvider,
    });
    expect(applyUpgradeCard(bountyState, 'bounty_salvage')).toBe(true);
    expect(bountyState.rewardMultiplier).toBe(1.55);
    expect(bountyState.clearHealAmount).toBe(12);
    bountyState.hp = 60;

    const tide1Events = advanceUntilPhase(bountyState, 'upgrade', 200);
    const tide1Kill = tide1Events.find((e): e is KillEvent => e.type === 'kill');
    expect(tide1Kill?.reward).toBe(16);
    expect(bountyState.scrap).toBe(16);
    expect(bountyState.score).toBe(160);
    expect(bountyState.hp).toBe(72); // healed +12 on non-final tide clear

    // Pick card 0 unconditionally (even if twin_barrel) and clear final tide 2 -> victory directly (no upgrade, no clearHeal)
    stepSim(bountyState, {
      aimX: TURRET_X,
      aimY: 120,
      selectedCardIndex: 0,
    });
    expect(bountyState.phase).toBe('combat');
    expect(bountyState.tide).toBe(2);
    bountyState.hp = 50;

    const tide2Events = advanceUntilPhase(bountyState, 'victory', 600);
    expect(bountyState.phase).toBe('victory');
    expect(bountyState.hp).toBe(50);
    expect(tide2Events.some((e) => e.type === 'upgrade_offered')).toBe(false);

    // Stack exhaustion: when all capped cards reach maxStacks, only unlimited card remains
    const exhaustState = createSimState(3006);
    for (const card of UPGRADE_POOL) {
      if (card.maxStacks !== null) {
        for (let s = 0; s < card.maxStacks; s += 1) {
          expect(applyUpgradeCard(exhaustState, card.id)).toBe(true);
        }
        expect(applyUpgradeCard(exhaustState, card.id)).toBe(false);
      }
    }
    expect(applyUpgradeCard(exhaustState, 'unknown_card')).toBe(false);

    const remainingChoices = rollUpgradeChoices(exhaustState, 3);
    expect(remainingChoices.map((c) => c.id)).toEqual(['bulwark_patch']);
  });

  it('maintains 100% deterministic tick-by-tick hashes across multi-tide upgrade picks, structuredClone, and state hashing fields', () => {
    const provider = makeCustomTideProvider(
      { ...DEFAULT_ASHER_SPEC, maxHp: 30, speed: 95, reward: 10 },
      { count: 2, startDelayTicks: 1, spawnIntervalTicks: 10, laneX: [TURRET_X] },
    );

    function runMultiTideUpgradeRun(seed: number): {
      readonly state: SimState;
      readonly hashes: string[];
      readonly offeredCount: number;
      readonly pickedCount: number;
    } {
      const state = createSimState(seed, {
        totalTides: 4,
        turretSpec: {
          ...DEFAULT_TURRET_SPEC,
          spreadRad: 0.02,
          damage: 35,
        },
        tideProvider: provider,
      });
      const hashes: string[] = [hashSimState(state)];
      let offeredCount = 0;
      let pickedCount = 0;

      for (let t = 0; t < 3000 && state.phase !== 'victory'; t += 1) {
        const input: SimInput =
          state.phase === 'upgrade'
            ? {
                aimX: TURRET_X,
                aimY: 120,
                holdFire: true,
                selectedCardIndex: (t + state.tide) % state.upgradeChoices.length,
              }
            : { aimX: TURRET_X, aimY: 120, holdFire: true };
        const evs = stepSim(state, input);
        hashes.push(hashSimState(state));
        for (const ev of evs) {
          if (ev.type === 'upgrade_offered') {
            offeredCount += 1;
          } else if (ev.type === 'upgrade_picked') {
            pickedCount += 1;
          }
        }
      }
      return { state, hashes, offeredCount, pickedCount };
    }

    const runA = runMultiTideUpgradeRun(4040);
    const runB = runMultiTideUpgradeRun(4040);

    expect(runA.state.phase).toBe('victory');
    expect(runA.offeredCount).toBe(3);
    expect(runA.pickedCount).toBe(3);
    expect(runA.state.appliedUpgrades.length).toBe(3);
    expect(runA.hashes).toEqual(runB.hashes);

    // Clone right inside upgrade phase, pick card, and continue through victory identically
    const orig = createSimState(5050, {
      totalTides: 3,
      turretSpec: { ...DEFAULT_TURRET_SPEC, spreadRad: 0.02, damage: 35 },
      tideProvider: provider,
    });
    advanceUntilPhase(orig, 'upgrade', 400);
    expect(orig.phase).toBe('upgrade');

    const cloned = structuredClone(orig);
    expect(hashSimState(cloned)).toBe(hashSimState(orig));

    for (let t = 0; t < 2000 && orig.phase !== 'victory'; t += 1) {
      const input: SimInput =
        orig.phase === 'upgrade'
          ? {
              aimX: TURRET_X,
              aimY: 120,
              holdFire: true,
              selectedCardIndex: t % orig.upgradeChoices.length,
            }
          : { aimX: TURRET_X, aimY: 120, holdFire: true };
      stepSim(orig, input);
      stepSim(cloned, input, provider);
      expect(hashSimState(cloned)).toBe(hashSimState(orig));
    }
    expect(orig.phase).toBe('victory');
    expect(cloned.phase).toBe('victory');
    expect(cloned.appliedUpgrades).toEqual(orig.appliedUpgrades);

    // Hash sensitivity checks for all new SimState fields & upgradeChoice metadata
    const base = createSimState(6060);
    base.upgradeChoices = [
      { id: 'twin_barrel', name: '双联炮管', category: '炮体改造', summary: '原始描述' },
    ];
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
      s.appliedUpgrades.push('twin_barrel');
    });
    mutateAndCompare((s) => {
      s.killHeatRefund = 14;
    });
    mutateAndCompare((s) => {
      s.clearHealAmount = 12;
    });
    mutateAndCompare((s) => {
      s.rewardMultiplier = 1.55;
    });
    mutateAndCompare((s) => {
      s.upgradeChoices = [
        { id: 'twin_barrel', name: '改名炮管', category: '炮体改造', summary: '原始描述' },
      ];
    });
    mutateAndCompare((s) => {
      s.upgradeChoices = [
        { id: 'twin_barrel', name: '双联炮管', category: '生存', summary: '原始描述' },
      ];
    });
    mutateAndCompare((s) => {
      s.upgradeChoices = [
        { id: 'twin_barrel', name: '双联炮管', category: '炮体改造', summary: '修改描述' },
      ];
    });
  });

  it('orchestrates 5-lane highway formations across tides 1..5+, boss wardens, and non-finite laneX sanitization', () => {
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
    expect(bossGroup?.spec.archetype).toBe('warden');
    expect(bossGroup?.spec.formIndex).toBe(1);
    expect(bossGroup?.spec.radius).toBe(28);
    expect(bossGroup?.spec.maxShield).toBeGreaterThan(0);
    expect(bossGroup?.spec.armor).toBeGreaterThan(0);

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
  });

  it('preserves extreme custom turret specs without unintended nerfs/buffs and sanitizes non-finite turret inputs', () => {
    const customState = createSimState(7001, {
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        spreadRad: 0.65,
        critChance: 0.95,
        overheatUnlockRatio: 0.75,
        fireRate: 0.4,
      },
    });

    expect(applyUpgradeCard(customState, 'twin_barrel')).toBe(true);
    expect(customState.turret.spec.spreadRad).toBe(0.65);

    expect(applyUpgradeCard(customState, 'crit_overclock')).toBe(true);
    expect(customState.turret.spec.critChance).toBe(0.95);

    expect(applyUpgradeCard(customState, 'cryo_sink')).toBe(true);
    expect(customState.turret.spec.overheatUnlockRatio).toBe(0.75);

    expect(applyUpgradeCard(customState, 'heavy_caliber')).toBe(true);
    expect(customState.turret.spec.fireRate).toBe(0.34);

    // Non-finite turretSpec values are sanitized at creation and stay finite across all upgrades and combat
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

    for (const card of UPGRADE_POOL) {
      expect(applyUpgradeCard(brokenTurretState, card.id)).toBe(true);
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

    // Even if heat/unlock are corrupted externally while overheated, stepSim recovers cleanly
    brokenTurretState.turret.overheated = true;
    brokenTurretState.turret.heat = 0;
    const evs = stepSim(brokenTurretState, { aimX: TURRET_X, aimY: 120, holdFire: true });
    expect(brokenTurretState.turret.overheated).toBe(false);
    expect(evs.some((e) => e.type === 'overheat' && !e.entered)).toBe(true);
    expect(Number.isFinite(brokenTurretState.turret.heat)).toBe(true);
  });

  it('handles kill_vent multi-kill overheat unlock without duplicate events, -0 selection normalization, and defeat precedence over clearHeal', () => {
    // 1. Single piercing shot kills 2 ashers in the same tick while overheated -> unlocks ONCE, vents 2x refund
    const doubleKillState = createSimState(7101, {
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
    expect(applyUpgradeCard(doubleKillState, 'kill_vent')).toBe(true);

    stepSim(doubleKillState, { aimX: TURRET_X, aimY: 100, holdFire: false });
    stepSim(doubleKillState, { aimX: TURRET_X, aimY: 100, holdFire: false });
    stepSim(doubleKillState, { aimX: TURRET_X, aimY: 100, holdFire: false });
    doubleKillState.ashers[0]!.y = 430;
    doubleKillState.ashers[1]!.y = 470;
    doubleKillState.ashers[2]!.x = 105; // keeps tide active
    doubleKillState.ashers[2]!.y = 470;

    // Fire one shot, then force overheated state right above unlock threshold
    stepSim(doubleKillState, { aimX: TURRET_X, aimY: 100, holdFire: true });
    doubleKillState.turret.heat = 35;
    doubleKillState.turret.overheated = true;

    let unlockEvents = 0;
    let kills = 0;
    for (let t = 0; t < 15; t += 1) {
      const evs = stepSim(doubleKillState, { aimX: TURRET_X, aimY: 100, holdFire: false });
      kills += evs.filter((e) => e.type === 'kill').length;
      unlockEvents += evs.filter((e) => e.type === 'overheat' && !e.entered).length;
    }
    expect(kills).toBe(2);
    expect(unlockEvents).toBe(1);
    expect(doubleKillState.turret.overheated).toBe(false);
    expect(doubleKillState.turret.heat).toBeLessThanOrEqual(7); // 35 - 2 * 14 = 7 (minus normal cool after unlock)

    // 2. selectedCardIndex ignored during combat, and -0 normalized to +0 in upgrade phase
    const negZeroState = createSimState(7102, {
      totalTides: 2,
      turretSpec: { ...DEFAULT_TURRET_SPEC, spreadRad: 0, damage: 40, critChance: 0 },
      tideProvider: makeCustomTideProvider(
        { ...DEFAULT_ASHER_SPEC, maxHp: 30, speed: 90, reward: 10 },
        { count: 1, startDelayTicks: 1, laneX: [TURRET_X] },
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

    // 3. Lethal final breach on non-final tide with clearHealAmount > 0 must end in defeat (never heal or offer upgrades)
    const lethalBreachState = createSimState(7103, {
      totalTides: 3,
      maxHp: 20,
      tideProvider: makeCustomTideProvider(
        { ...DEFAULT_ASHER_SPEC, speed: 900, contactDamage: 25 },
        { count: 1, startDelayTicks: 0, laneX: [TURRET_X] },
      ),
    });
    expect(applyUpgradeCard(lethalBreachState, 'bounty_salvage')).toBe(true);
    const breachEvs = advanceUntilPhase(lethalBreachState, 'defeat', 120, {
      aimX: TURRET_X,
      aimY: 120,
      holdFire: false,
    });
    expect(lethalBreachState.phase).toBe('defeat');
    expect(lethalBreachState.hp).toBe(0);
    expect(breachEvs.some((e) => e.type === 'upgrade_offered')).toBe(false);
    expect(breachEvs.some((e) => e.type === 'tide_clear')).toBe(false);
  });

  it('completes a full 5-tide default-formation run with boss spawn and deterministic structuredClone continuation without tideProviderOverride', () => {
    const primary = createSimState(7200, { totalTides: 5 });
    let cloned: SimState | null = null;
    let sawBossSpawn = false;

    for (let t = 0; t < 15000 && primary.phase !== 'victory' && primary.phase !== 'defeat'; t += 1) {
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
});
