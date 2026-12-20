import { describe, expect, it } from 'vitest';
import { UPGRADE_CARDS } from '../src/data/cards.ts';
import {
  ALL_UPGRADE_CARDS,
  BATCH4B1_EXPANSION_CARDS,
} from '../src/data/cardsExpansion.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import type { CardEffect, TurretId, UpgradeCardDef } from '../src/data/types.ts';
import {
  DEFAULT_ASHER_SPEC,
  DEFENSE_LINE_Y,
  TICK_RATE,
  TURRET_X,
  applyUpgradeCard,
  beginTide,
  createSimState,
  hashSimState,
  stepSim,
  turretDefToCreateSimOptions,
  type Asher,
  type SimEvent,
  type SimInput,
  type SimState,
  type TideConfig,
  type TurretHitEvent,
} from '../src/sim/index.ts';

function makeEmptyTideProvider(): (tide: number) => TideConfig {
  return (tide: number) => ({
    tide,
    name: `Slice AF Arena ${tide}`,
    isBossTide: false,
    intermissionTicks: 0,
    groups: [],
  });
}

function makeAegisCard(
  id: string,
  overrides: {
    rechargeSec?: number;
    maxHpMultiplier?: number;
    rechargeCutOnKillSec?: number;
    minRechargeSec?: number;
    heatRefundOnBlock?: number;
    maxStacks?: number;
    minTide?: number;
  } = {},
): UpgradeCardDef {
  const effect: CardEffect = {
    kind: 'regenerating_aegis_plate',
    rechargeSec: overrides.rechargeSec ?? 7.8,
    maxHpMultiplier: overrides.maxHpMultiplier ?? 0.9,
    ...(overrides.rechargeCutOnKillSec !== undefined
      ? { rechargeCutOnKillSec: overrides.rechargeCutOnKillSec }
      : {}),
    ...(overrides.minRechargeSec !== undefined
      ? { minRechargeSec: overrides.minRechargeSec }
      : {}),
    ...(overrides.heatRefundOnBlock !== undefined
      ? { heatRefundOnBlock: overrides.heatRefundOnBlock }
      : {}),
  };
  return {
    id,
    name: `Ablative Plate Active Test (${id})`,
    category: 'survival',
    rarity: 'common',
    tags: ['aegis_plate', 'hit_spacing', 'fragile_hull'],
    ruleHook: {
      targetRule: 'defense_response',
      trigger: 'on_player_hit',
      ruleChangeSummary:
        'Synthetic regenerating_aegis_plate card for Core Slice AF contract verification.',
      playstyleShift: 'Active kills shave recharge while active blocks vent barrel heat.',
      tradeoffSummary: 'Permanent max hull reduction and strict minimum recharge floor.',
      effects: [effect],
    },
    draftPolicy: {
      minTide: overrides.minTide ?? 1,
      maxStacks: overrides.maxStacks ?? 2,
      powerBudget: 5,
    },
  };
}

function createArenaState(
  seed: number,
  turretId: TurretId = 'ashlance',
  extraCards: readonly UpgradeCardDef[] = [],
  opts: {
    maxHp?: number;
    tide?: number;
    coolRate?: number;
    overheatCoolRate?: number;
    heatPerShot?: number;
    damage?: number;
    pierce?: number;
    projectileSpeed?: number;
  } = {},
): SimState {
  const turretDef = TURRET_BY_ID[turretId]!;
  const baseOpts = turretDefToCreateSimOptions(turretDef);
  const pool =
    extraCards.length > 0 ? [...ALL_UPGRADE_CARDS, ...extraCards] : ALL_UPGRADE_CARDS;
  const state = createSimState(seed, {
    ...baseOpts,
    maxHp: opts.maxHp ?? 200,
    enableUpgrades: false,
    tideProvider: makeEmptyTideProvider(),
    upgradeCards: pool,
    turretSpec: {
      ...baseOpts.turretSpec!,
      critChance: 0,
      spreadRad: 0,
      heatSpreadRad: 0,
      knockback: 0,
      ...(opts.coolRate !== undefined ? { coolRate: opts.coolRate } : {}),
      ...(opts.overheatCoolRate !== undefined
        ? { overheatCoolRate: opts.overheatCoolRate }
        : {}),
      ...(opts.heatPerShot !== undefined ? { heatPerShot: opts.heatPerShot } : {}),
      ...(opts.damage !== undefined ? { damage: opts.damage } : {}),
      ...(opts.pierce !== undefined ? { pierce: opts.pierce } : {}),
      ...(opts.projectileSpeed !== undefined
        ? { projectileSpeed: opts.projectileSpeed }
        : {}),
    },
  });
  state.phase = 'combat';
  state.tide = opts.tide ?? 5;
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
  const asher: Asher = {
    id,
    kind: overrides.kind ?? 'test-asher',
    name: overrides.name ?? 'Test Asher',
    archetype: overrides.archetype ?? 'crawler',
    x: overrides.x ?? TURRET_X,
    y: overrides.y ?? 420,
    vx: overrides.vx ?? 0,
    vy: overrides.vy ?? 0,
    radius: overrides.radius ?? DEFAULT_ASHER_SPEC.radius,
    hp: overrides.hp ?? maxHp,
    maxHp,
    shield: overrides.shield ?? maxShield,
    maxShield,
    armor: overrides.armor ?? 0,
    hardness: overrides.hardness ?? 0.2,
    speed: overrides.speed ?? 0,
    contactDamage: overrides.contactDamage ?? 15,
    reward: overrides.reward ?? 10,
    isBoss: overrides.isBoss ?? false,
    formIndex: overrides.formIndex ?? 0,
    hitFlashMs: 0,
    ...overrides,
  };
  state.ashers.push(asher);
  return asher;
}

function triggerBreachBreak(state: SimState, contactDamage = 15): readonly SimEvent[] {
  injectAsher(state, {
    kind: 'ash-dragger',
    x: TURRET_X,
    y: DEFENSE_LINE_Y - 0.5,
    vy: 60,
    speed: 60,
    hp: 200,
    maxHp: 200,
    contactDamage,
  });
  return stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
}

describe('Core Slice AF: #13 regenerating_aegis_plate active mechanism contract', () => {
  it('shaves recharge cooldown on real enemy kills across direct, DoT, shrapnel, deployable, and Boss channels while ignoring non-kills, breaches, and already-ready state', () => {
    const activeCard = makeAegisCard('test-aegis-kill-cut-050', {
      rechargeSec: 7.8, // 468 ticks
      maxHpMultiplier: 0.9,
      rechargeCutOnKillSec: 0.5, // 30 ticks per kill
      minRechargeSec: 2.0, // 120 ticks floor -> 348 ticks max cut
      heatRefundOnBlock: 0,
    });
    const pool = [...ALL_UPGRADE_CARDS, activeCard];

    // 1. Direct projectile kill, non-kill damage, and ready-state no-op
    const s = createArenaState(9701, 'ashlance', [activeCard], {
      coolRate: 0,
      heatPerShot: 0,
      damage: 50,
      pierce: 0,
      projectileSpeed: 40_000,
    });
    expect(applyUpgradeCard(s, activeCard.id, pool)).toBe(true);
    expect(s.cardMods.aegisReady).toBe(true);
    expect(s.cardMods.aegisRechargeCutOnKillSec).toBeCloseTo(0.5, 6);
    expect(s.cardMods.aegisMinRechargeSec).toBeCloseTo(2.0, 6);
    expect(s.cardMods.aegisKillCutUsedTicks).toBeUndefined();

    // Kill while plate is ALREADY READY -> must NOT touch cooldown or aegisKillCutUsedTicks
    injectAsher(s, { x: TURRET_X, y: 420, hp: 20, maxHp: 20 });
    stepSim(s, { aimX: TURRET_X, aimY: 420, holdFire: true });
    expect(s.kills).toBe(1);
    expect(s.cardMods.aegisReady).toBe(true);
    expect(s.cardMods.aegisCooldownTicks).toBe(0);
    expect(s.cardMods.aegisKillCutUsedTicks).toBeUndefined();

    // Break plate with melee breach -> cooldown starts at 468 ticks
    triggerBreachBreak(s);
    expect(s.cardMods.aegisReady).toBe(false);
    expect(s.cardMods.aegisCooldownTicks).toBe(468);
    expect(s.cardMods.aegisKillCutUsedTicks).toBeUndefined();

    // Non-kill hit (target survives with 150 HP) -> only 1 passive tick elapses, 0 kill-cut
    s.turret.fireCooldown = 0;
    const survivor = injectAsher(s, { x: TURRET_X, y: 420, hp: 200, maxHp: 200 });
    stepSim(s, { aimX: TURRET_X, aimY: 420, holdFire: true });
    expect(survivor.hp).toBeGreaterThan(0);
    expect(s.cardMods.aegisCooldownTicks).toBe(467);
    expect(s.cardMods.aegisKillCutUsedTicks).toBeUndefined();

    // Direct projectile kill -> 1 passive tick + 30 kill-cut ticks = 436 remaining
    survivor.hp = 20;
    s.turret.fireCooldown = 0;
    stepSim(s, { aimX: TURRET_X, aimY: 420, holdFire: true });
    expect(s.kills).toBe(2);
    expect(s.cardMods.aegisReady).toBe(false);
    expect(s.cardMods.aegisCooldownTicks).toBe(436);
    expect(s.cardMods.aegisKillCutUsedTicks).toBe(30);

    // 2. Burn-zone DoT kill during recharge -> shaves another 30 ticks
    s.burnZones.push({
      id: 9801,
      x: TURRET_X,
      y: 360,
      radius: 40,
      dps: 600,
      remainingTicks: 10,
      maxTicks: 10,
      armorShred: 0,
    });
    injectAsher(s, { x: TURRET_X, y: 360, hp: 5, maxHp: 20 });
    stepSim(s, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(s.kills).toBe(3);
    expect(s.cardMods.aegisCooldownTicks).toBe(405); // 436 - 1 - 30
    expect(s.cardMods.aegisKillCutUsedTicks).toBe(60);

    // 3. #10 corpse_shrapnel_burst secondary kill -> BOTH primary and shrapnel kills shave 30 ticks each!
    const sShrap = createArenaState(9702, 'ashlance', [activeCard], {
      coolRate: 0,
      heatPerShot: 0,
      damage: 100,
      pierce: 0,
      projectileSpeed: 40_000,
    });
    expect(applyUpgradeCard(sShrap, activeCard.id, pool)).toBe(true);
    expect(applyUpgradeCard(sShrap, 'ballistics-shrapnel-deathburst', pool)).toBe(true);
    triggerBreachBreak(sShrap);
    expect(sShrap.cardMods.aegisCooldownTicks).toBe(468);
    // Primary target dies + shrapnel kills adjacent low-HP target
    injectAsher(sShrap, { x: TURRET_X, y: 420, hp: 20, maxHp: 300 });
    injectAsher(sShrap, { x: TURRET_X + 25, y: 420, hp: 5, maxHp: 50 });
    sShrap.turret.fireCooldown = 0;
    stepSim(sShrap, { aimX: TURRET_X, aimY: 420, holdFire: true });
    expect(sShrap.kills).toBe(2);
    expect(sShrap.cardMods.aegisCooldownTicks).toBe(468 - 1 - 60);
    expect(sShrap.cardMods.aegisKillCutUsedTicks).toBe(60);

    // 4. Deployable kill (#55 chassis-shoulder-autocannon) + Boss kill during recharge
    const sDep = createArenaState(9703, 'ashlance', [activeCard], {
      coolRate: 0,
      heatPerShot: 0,
      damage: 200,
      pierce: 0,
      projectileSpeed: 40_000,
    });
    expect(applyUpgradeCard(sDep, activeCard.id, pool)).toBe(true);
    // Use #56 ballistics-slag-mine-stake for deployable kill (note #13 + #55 are mutually exclusive in UPGRADE_CONFLICT_PAIRS!)
    expect(applyUpgradeCard(sDep, 'ballistics-slag-mine-stake', pool)).toBe(true);
    triggerBreachBreak(sDep);
    expect(sDep.cardMods.aegisCooldownTicks).toBe(468);
    // Place an armed slag mine stake and trigger it with an enemy overlapping it
    sDep.deployables = [
      {
        id: 9901,
        kind: 'slag_mine_stake',
        x: TURRET_X,
        y: 420,
        radius: 60,
        permanent: false,
        remainingTicks: 300,
        maxTicks: 300,
        actionCooldownTicks: 0,
        relayCooldownTicks: 0,
        hp: 0,
        maxHp: 0,
        createdAtTick: sDep.tick,
        side: 0,
      },
    ];
    injectAsher(sDep, { x: TURRET_X, y: 420, hp: 10, maxHp: 40 });
    stepSim(sDep, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(sDep.kills).toBe(1);
    expect(sDep.cardMods.aegisCooldownTicks).toBe(468 - 1 - 30);
    expect(sDep.cardMods.aegisKillCutUsedTicks).toBe(30);

    // Boss kill during recharge also shaves 30 ticks
    injectAsher(sDep, {
      kind: 'ash-warden',
      archetype: 'warden',
      x: TURRET_X,
      y: 420,
      hp: 50,
      maxHp: 500,
      isBoss: true,
      entranceComplete: true,
    });
    sDep.turret.fireCooldown = 0;
    stepSim(sDep, { aimX: TURRET_X, aimY: 420, holdFire: true });
    expect(sDep.kills).toBe(2);
    expect(sDep.cardMods.aegisCooldownTicks).toBe(468 - 2 - 60);
    expect(sDep.cardMods.aegisKillCutUsedTicks).toBe(60);

    // 5. Self-destruct breach (flare-skitter) while recharging is NOT a kill -> resets timer & clears used ticks
    injectAsher(sDep, {
      kind: 'flare-skitter',
      x: TURRET_X,
      y: DEFENSE_LINE_Y - 0.5,
      vy: 60,
      speed: 60,
      hp: 50,
      maxHp: 50,
      contactDamage: 10,
      selfDestructOnAttack: true,
    });
    stepSim(sDep, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(sDep.kills).toBe(2); // did NOT increment kills
    expect(sDep.cardMods.aegisReady).toBe(false);
    expect(sDep.cardMods.aegisCooldownTicks).toBe(468);
    expect(sDep.cardMods.aegisKillCutUsedTicks).toBeUndefined();

    // 6. Kill-cut finishing cooldown (after >= minRechargeSec elapsed) flips aegisReady=true & clears used ticks
    const sFinish = createArenaState(9704, 'ashlance', [activeCard], {
      coolRate: 0,
      heatPerShot: 0,
      damage: 100,
      pierce: 0,
      projectileSpeed: 40_000,
    });
    expect(applyUpgradeCard(sFinish, activeCard.id, pool)).toBe(true);
    triggerBreachBreak(sFinish); // cd = 468
    // Advance 450 passive ticks (> 120 tick floor, remaining cd = 18)
    for (let t = 0; t < 450; t += 1) {
      stepSim(sFinish, { aimX: TURRET_X, aimY: 200, holdFire: false });
    }
    expect(sFinish.cardMods.aegisReady).toBe(false);
    expect(sFinish.cardMods.aegisCooldownTicks).toBe(18);
    // Single 30-tick kill-cut finishes the remaining 17 ticks immediately
    injectAsher(sFinish, { x: TURRET_X, y: 420, hp: 10, maxHp: 20 });
    sFinish.turret.fireCooldown = 0;
    stepSim(sFinish, { aimX: TURRET_X, aimY: 420, holdFire: true });
    expect(sFinish.cardMods.aegisReady).toBe(true);
    expect(sFinish.cardMods.aegisCooldownTicks).toBe(0);
    expect(sFinish.cardMods.aegisKillCutUsedTicks).toBeUndefined();
  });

  it('enforces the minRechargeSec anti-immortality real-time floor (>= 2.0s default, [1.5, rechargeSec] custom) under a 50-kill single-tick burst and isolates reset cycles', () => {
    // Helper: break plate on Tick 1, then kill 50 enemies in 1 tick on Tick 2 via burn zone, and measure exact real ticks until aegisReady===true
    const runBurstFloorCase = (
      seed: number,
      rechargeSec: number,
      rechargeCutOnKillSec: number,
      minRechargeSec: number | undefined,
    ) => {
      const card = makeAegisCard(`test-aegis-floor-${seed}`, {
        rechargeSec,
        maxHpMultiplier: 0.9,
        rechargeCutOnKillSec,
        ...(minRechargeSec !== undefined ? { minRechargeSec } : {}),
      });
      const pool = [...ALL_UPGRADE_CARDS, card];
      const s = createArenaState(seed, 'ashlance', [card], {
        coolRate: 0,
        heatPerShot: 0,
      });
      expect(applyUpgradeCard(s, card.id, pool)).toBe(true);

      // Tick 1: break plate
      triggerBreachBreak(s);
      const breakTick = s.tick;
      const fullTicks = Math.max(1, Math.round(rechargeSec * TICK_RATE));
      expect(s.cardMods.aegisReady).toBe(false);
      expect(s.cardMods.aegisCooldownTicks).toBe(fullTicks);

      // Tick 2: spawn 50 1-HP fodder enemies inside a lethal burn zone -> all 50 die on Tick 2
      s.burnZones.push({
        id: 9810,
        x: TURRET_X,
        y: 400,
        radius: 120,
        dps: 600,
        remainingTicks: 2,
        maxTicks: 2,
        armorShred: 0,
      });
      for (let i = 0; i < 50; i += 1) {
        injectAsher(s, {
          x: TURRET_X + ((i % 10) - 4.5) * 4,
          y: 380 + Math.floor(i / 10) * 4,
          hp: 1,
          maxHp: 10,
        });
      }
      stepSim(s, { aimX: TURRET_X, aimY: 200, holdFire: false });
      expect(s.kills).toBe(50);

      const usedAfterBurst = s.cardMods.aegisKillCutUsedTicks;
      const readyAfterBurst = s.cardMods.aegisReady;
      const cdAfterBurst = s.cardMods.aegisCooldownTicks;

      // Step tick-by-tick until plate re-forges
      let reforgeTick = s.cardMods.aegisReady ? s.tick : -1;
      for (let step = 0; step < fullTicks + 10 && reforgeTick < 0; step += 1) {
        stepSim(s, { aimX: TURRET_X, aimY: 200, holdFire: false });
        if (s.cardMods.aegisReady) {
          reforgeTick = s.tick;
        }
      }
      return {
        s,
        elapsedTicks: reforgeTick - breakTick,
        usedAfterBurst,
        readyAfterBurst,
        cdAfterBurst,
      };
    };

    // A. Default omitted minRechargeSec on 7.8s rechargeSec -> 2.0s (120 ticks) real-time floor!
    const resDefault = runBurstFloorCase(9710, 7.8, 0.5, undefined);
    expect(resDefault.readyAfterBurst).toBe(false);
    expect(resDefault.usedAfterBurst).toBe(468 - 120); // 348 ticks max cut
    expect(resDefault.cdAfterBurst).toBe(119); // 468 - 1 passive - 348 cut
    expect(resDefault.elapsedTicks).toBe(120); // EXACTLY 2.000s real combat time!
    expect(resDefault.s.cardMods.aegisKillCutUsedTicks).toBeUndefined();

    // B. Explicit minRechargeSec = 1.5s -> 90 ticks real-time floor
    const res15 = runBurstFloorCase(9711, 7.8, 0.5, 1.5);
    expect(res15.readyAfterBurst).toBe(false);
    expect(res15.usedAfterBurst).toBe(468 - 90); // 378 ticks
    expect(res15.elapsedTicks).toBe(90); // EXACTLY 1.500s

    // C. Explicit minRechargeSec = 3.5s -> 210 ticks real-time floor
    const res35 = runBurstFloorCase(9712, 7.8, 0.5, 3.5);
    expect(res35.readyAfterBurst).toBe(false);
    expect(res35.usedAfterBurst).toBe(468 - 210); // 258 ticks
    expect(res35.elapsedTicks).toBe(210); // EXACTLY 3.500s

    // D. Default 2.0s clamped to <= rechargeSec when rechargeSec = 1.8s (omitted minRechargeSec -> 1.8s floor, 0 cut)
    const resShortDefault = runBurstFloorCase(9713, 1.8, 0.5, undefined);
    expect(resShortDefault.s.cardMods.aegisMinRechargeSec).toBeCloseTo(1.8, 6);
    expect(resShortDefault.usedAfterBurst).toBeUndefined();
    expect(resShortDefault.elapsedTicks).toBe(108); // full 1.8s

    // E. rechargeSec = 1.8s with explicit minRechargeSec = 1.5s -> 18 ticks cuttable, exact 90-tick (1.5s) floor
    const resShort15 = runBurstFloorCase(9714, 1.8, 0.5, 1.5);
    expect(resShort15.s.cardMods.aegisMinRechargeSec).toBeCloseTo(1.5, 6);
    expect(resShort15.usedAfterBurst).toBe(108 - 90); // 18 ticks
    expect(resShort15.elapsedTicks).toBe(90); // EXACTLY 1.500s

    // F. Mid-recharge hull hit AND #16 overheat self-burn reset cooldown AND grant a fresh cut budget still bounded by 120 real ticks
    const cardReset = makeAegisCard('test-aegis-reset-cycle', {
      rechargeSec: 7.8,
      maxHpMultiplier: 0.9,
      rechargeCutOnKillSec: 0.5,
      minRechargeSec: 2.0,
    });
    const poolReset = [...ALL_UPGRADE_CARDS, cardReset];
    const sReset = createArenaState(9715, 'ashlance', [cardReset], {
      coolRate: 0,
      heatPerShot: 0,
    });
    expect(applyUpgradeCard(sReset, cardReset.id, poolReset)).toBe(true);
    expect(applyUpgradeCard(sReset, 'survival-emergency-purge-shield', poolReset)).toBe(true);

    // Cycle 1: break plate + 50 kills -> spends all 348 ticks
    triggerBreachBreak(sReset);
    sReset.burnZones.push({
      id: 9820,
      x: TURRET_X,
      y: 400,
      radius: 120,
      dps: 600,
      remainingTicks: 2,
      maxTicks: 2,
      armorShred: 0,
    });
    for (let i = 0; i < 50; i += 1) {
      injectAsher(sReset, { x: TURRET_X, y: 400, hp: 1, maxHp: 10 });
    }
    stepSim(sReset, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(sReset.cardMods.aegisKillCutUsedTicks).toBe(348);
    expect(sReset.cardMods.aegisCooldownTicks).toBe(119);

    // Take another breach hit while recharging -> timer resets to 468 AND used cut resets to undefined!
    triggerBreachBreak(sReset, 10);
    const resetTick = sReset.tick;
    expect(sReset.cardMods.aegisReady).toBe(false);
    expect(sReset.cardMods.aegisCooldownTicks).toBe(468);
    expect(sReset.cardMods.aegisKillCutUsedTicks).toBeUndefined();

    // Fresh 50-kill burst gets full 348 cut budget again and still enforces 120 real ticks from resetTick!
    sReset.burnZones.push({
      id: 9821,
      x: TURRET_X,
      y: 400,
      radius: 120,
      dps: 600,
      remainingTicks: 2,
      maxTicks: 2,
      armorShred: 0,
    });
    for (let i = 0; i < 50; i += 1) {
      injectAsher(sReset, { x: TURRET_X, y: 400, hp: 1, maxHp: 10 });
    }
    stepSim(sReset, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(sReset.cardMods.aegisKillCutUsedTicks).toBe(348);
    expect(sReset.cardMods.aegisCooldownTicks).toBe(119);

    // Trigger #16 overheat self-burn while recharging -> resets cooldown to 468 AND clears aegisKillCutUsedTicks!
    sReset.turret.spec = { ...sReset.turret.spec, heatPerShot: 100 };
    sReset.turret.heat = 95;
    sReset.turret.fireCooldown = 0;
    stepSim(sReset, { aimX: TURRET_X, aimY: 200, holdFire: true });
    expect(sReset.turret.overheated).toBe(true);
    expect(sReset.cardMods.aegisReady).toBe(false);
    expect(sReset.cardMods.aegisCooldownTicks).toBe(468);
    expect(sReset.cardMods.aegisKillCutUsedTicks).toBeUndefined();
    expect(sReset.tick).toBeGreaterThan(resetTick);

    // beginTide cleanly resets aegisReady=true, aegisCooldownTicks=0, aegisKillCutUsedTicks=undefined
    sReset.cardMods.aegisKillCutUsedTicks = 90;
    const tideEvs: SimEvent[] = [];
    beginTide(sReset, 6, tideEvs, makeEmptyTideProvider());
    expect(sReset.cardMods.aegisReady).toBe(true);
    expect(sReset.cardMods.aegisCooldownTicks).toBe(0);
    expect(sReset.cardMods.aegisKillCutUsedTicks).toBeUndefined();
  });

  it('[C2] preserves 100% 0-kill passive recharge timer parity between default omitted #13 and active #13', () => {
    const cardDefault = makeAegisCard('test-aegis-c2-default', {
      rechargeSec: 7.8,
      maxHpMultiplier: 0.9,
    });
    const cardActive = makeAegisCard('test-aegis-c2-active', {
      rechargeSec: 7.8,
      maxHpMultiplier: 0.9,
      rechargeCutOnKillSec: 0.5,
      minRechargeSec: 2.0,
      heatRefundOnBlock: 22,
    });
    const pool = [...ALL_UPGRADE_CARDS, cardDefault, cardActive];
    const sDef = createArenaState(9720, 'ashlance', [cardDefault], { coolRate: 0 });
    const sAct = createArenaState(9720, 'ashlance', [cardActive], { coolRate: 0 });
    expect(applyUpgradeCard(sDef, cardDefault.id, pool)).toBe(true);
    expect(applyUpgradeCard(sAct, cardActive.id, pool)).toBe(true);

    // Break both plates with 0 turret heat (no-op heat refund) and 0 kills
    triggerBreachBreak(sDef);
    triggerBreachBreak(sAct);
    expect(sDef.cardMods.aegisCooldownTicks).toBe(468);
    expect(sAct.cardMods.aegisCooldownTicks).toBe(468);

    for (let t = 1; t <= 468; t += 1) {
      stepSim(sDef, { aimX: TURRET_X, aimY: 200, holdFire: false });
      stepSim(sAct, { aimX: TURRET_X, aimY: 200, holdFire: false });
      expect(sAct.cardMods.aegisReady).toBe(sDef.cardMods.aegisReady);
      expect(sAct.cardMods.aegisCooldownTicks).toBe(sDef.cardMods.aegisCooldownTicks);
      expect(sAct.cardMods.aegisKillCutUsedTicks).toBeUndefined();
      if (t < 468) {
        expect(sAct.cardMods.aegisReady).toBe(false);
      } else {
        expect(sAct.cardMods.aegisReady).toBe(true);
        expect(sAct.cardMods.aegisCooldownTicks).toBe(0);
      }
    }
  });

  it('refunds heatRefundOnBlock across melee breach, ranged spit, Boss melee, Boss multi-bolt barrage, and #41 near-line blocks; stays no-op at heat===0, respects overheat lock, and never fires on non-aegis blocks', () => {
    const heatCard = makeAegisCard('test-aegis-heat-22', {
      rechargeSec: 7.8,
      maxHpMultiplier: 0.9,
      rechargeCutOnKillSec: 0.5,
      minRechargeSec: 2.0,
      heatRefundOnBlock: 22,
    });
    const pool = [...ALL_UPGRADE_CARDS, ...BATCH4B1_EXPANSION_CARDS, heatCard];

    // 1. Melee breach block refunds exact 22 heat and re-syncs inRedlineZone (80 -> 58 exits redline)
    const sMelee = createArenaState(9730, 'ashlance', [heatCard], {
      coolRate: 0,
      overheatCoolRate: 0,
      heatPerShot: 0,
    });
    expect(applyUpgradeCard(sMelee, heatCard.id, pool)).toBe(true);
    sMelee.turret.heat = 80;
    sMelee.turret.inRedlineZone = true;
    triggerBreachBreak(sMelee);
    expect(sMelee.hp).toBe(sMelee.maxHp);
    expect(sMelee.cardMods.aegisReady).toBe(false);
    expect(sMelee.turret.heat).toBeCloseTo(58, 6);
    expect(sMelee.turret.inRedlineZone).toBe(false);

    // 2. Ranged spit block (#8 scorch-hexer with turretHeatOnHit) refunds 22 heat AND still blocks scorch heat-on-hit
    const sSpit = createArenaState(9731, 'ashlance', [heatCard], {
      coolRate: 0,
      overheatCoolRate: 0,
      heatPerShot: 0,
    });
    expect(applyUpgradeCard(sSpit, heatCard.id, pool)).toBe(true);
    sSpit.turret.heat = 50;
    injectAsher(sSpit, {
      kind: 'scorch-hexer',
      archetype: 'spitter',
      x: TURRET_X,
      y: DEFENSE_LINE_Y - 120,
      stopRange: 120,
      rangedAttackIntervalTicks: 60,
      rangedCooldownTicks: 1,
      contactDamage: 12,
      turretHeatOnHit: 14,
      hp: 200,
      maxHp: 200,
    });
    const spitEvs = stepSim(sSpit, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(sSpit.hp).toBe(sSpit.maxHp);
    expect(sSpit.cardMods.aegisReady).toBe(false);
    expect(
      spitEvs.some((e): e is TurretHitEvent => e.type === 'turret_hit' && e.blockedByAegis === true),
    ).toBe(true);
    expect(sSpit.turret.heat).toBeCloseTo(28, 6); // 50 - 22, zero +14 scorch heat!

    // 3. Boss melee strike block refunds exact 22 heat
    const sBossMelee = createArenaState(9732, 'ashlance', [heatCard], {
      coolRate: 0,
      overheatCoolRate: 0,
      heatPerShot: 0,
    });
    expect(applyUpgradeCard(sBossMelee, heatCard.id, pool)).toBe(true);
    sBossMelee.turret.heat = 45;
    injectAsher(sBossMelee, {
      kind: 'ash-warden',
      archetype: 'warden',
      x: TURRET_X,
      y: DEFENSE_LINE_Y,
      hp: 2000,
      maxHp: 2000,
      contactDamage: 25,
      isBoss: true,
      entranceComplete: true,
      meleeAttackIntervalTicks: 90,
      meleeAttackCooldownTicks: 0,
    });
    stepSim(sBossMelee, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(sBossMelee.hp).toBe(sBossMelee.maxHp);
    expect(sBossMelee.cardMods.aegisReady).toBe(false);
    expect(sBossMelee.turret.heat).toBeCloseTo(23, 6);

    // 4. Boss multi-bolt ranged_barrage (Veilcaster): Aegis blocks 1 bolt and refunds 22 heat ONCE (never double!)
    const sBarrage = createArenaState(9733, 'ashlance', [heatCard], {
      coolRate: 0,
      overheatCoolRate: 0,
      heatPerShot: 0,
    });
    expect(applyUpgradeCard(sBarrage, heatCard.id, pool)).toBe(true);
    sBarrage.turret.heat = 60;
    const hpBeforeBarrage = sBarrage.hp;
    injectAsher(sBarrage, {
      kind: 'tidebringer-veilcaster',
      name: '织幕督战者',
      tidebringerId: 'tidebringer-veilcaster',
      archetype: 'warden',
      x: TURRET_X,
      y: 535,
      radius: 40,
      hp: 420,
      maxHp: 420,
      speed: 28,
      stopRange: 0,
      contactDamage: 26,
      isBoss: true,
      entranceComplete: true,
      formIndex: 3,
      telegraphKind: 'ranged_barrage',
      telegraphTicksLeft: 1,
      telegraphTotalTicks: 51,
      pressureCooldownTicks: 0,
    });
    stepSim(sBarrage, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(sBarrage.cardMods.aegisReady).toBe(false);
    expect(sBarrage.hp).toBeLessThan(hpBeforeBarrage); // multi-bolt salvo: 1 bolt blocked, remaining bolts hit hull
    expect(sBarrage.turret.heat).toBeCloseTo(38, 6); // exact 60 - 22 ONCE!

    // 5. #41 volatile_ashfall near-line kill blast blocked by Aegis -> refunds 22 heat AND does NOT self-cut cooldown
    const sVolatile = createArenaState(9734, 'ashlance', [heatCard], {
      coolRate: 0,
      overheatCoolRate: 0,
      heatPerShot: 0,
      damage: 80,
      pierce: 0,
      projectileSpeed: 40_000,
    });
    expect(applyUpgradeCard(sVolatile, 'tide-volatile-ashfall', pool)).toBe(true);
    expect(applyUpgradeCard(sVolatile, heatCard.id, pool)).toBe(true);
    sVolatile.turret.heat = 55;
    injectAsher(sVolatile, {
      x: TURRET_X,
      y: DEFENSE_LINE_Y - 50,
      hp: 20,
      maxHp: 115,
      isVolatileAshfall: true,
    });
    const volEvs = stepSim(sVolatile, {
      aimX: TURRET_X,
      aimY: DEFENSE_LINE_Y - 50,
      holdFire: true,
    });
    expect(sVolatile.hp).toBe(sVolatile.maxHp);
    expect(sVolatile.cardMods.aegisReady).toBe(false);
    expect(
      volEvs.some((e): e is TurretHitEvent => e.type === 'turret_hit' && e.blockedByAegis === true),
    ).toBe(true);
    expect(sVolatile.turret.heat).toBeCloseTo(33, 6); // 55 - 22
    expect(sVolatile.cardMods.aegisCooldownTicks).toBe(468);
    expect(sVolatile.cardMods.aegisKillCutUsedTicks).toBeUndefined();

    // 6. Partial heat clamps to 0 (10 -> 0) and heat === 0 is a strict zero-side-effect no-op (no deferred heat bank!)
    const sPartial = createArenaState(9735, 'ashlance', [heatCard], {
      coolRate: 0,
      overheatCoolRate: 0,
      heatPerShot: 0,
    });
    expect(applyUpgradeCard(sPartial, heatCard.id, pool)).toBe(true);
    sPartial.turret.heat = 10;
    triggerBreachBreak(sPartial);
    expect(sPartial.turret.heat).toBe(0);

    const sZeroHeat = createArenaState(9736, 'ashlance', [heatCard], {
      coolRate: 0,
      overheatCoolRate: 0,
      heatPerShot: 0,
    });
    expect(applyUpgradeCard(sZeroHeat, heatCard.id, pool)).toBe(true);
    sZeroHeat.turret.heat = 0;
    // Breacher 1 blocked by Aegis at heat=0 (strict no-op), Breacher 2 (flare-skitter with +10 heat) hits hull on same tick -> full +10 heat lands!
    injectAsher(sZeroHeat, {
      kind: 'ash-dragger',
      x: TURRET_X - 20,
      y: DEFENSE_LINE_Y - 0.5,
      vy: 60,
      speed: 60,
      hp: 100,
      maxHp: 100,
      contactDamage: 15,
    });
    injectAsher(sZeroHeat, {
      kind: 'flare-skitter',
      x: TURRET_X + 20,
      y: DEFENSE_LINE_Y - 0.5,
      vy: 60,
      speed: 60,
      hp: 100,
      maxHp: 100,
      contactDamage: 12,
      turretHeatOnHit: 10,
      selfDestructOnAttack: true,
    });
    stepSim(sZeroHeat, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(sZeroHeat.cardMods.aegisReady).toBe(false);
    expect(sZeroHeat.turret.heat).toBeCloseTo(10, 6);

    // 7. Overheated semantics (matches #02 kill_heat_vent & #15 counter_salvo):
    //    when turret.overheated === true, Aegis STILL blocks damage, but heatRefundOnBlock NEVER reduces heat or cancels overheat!
    const sOverheat = createArenaState(9737, 'ashlance', [heatCard], {
      coolRate: 0,
      overheatCoolRate: 0,
      heatPerShot: 0,
    });
    expect(applyUpgradeCard(sOverheat, heatCard.id, pool)).toBe(true);
    sOverheat.turret.overheated = true;
    sOverheat.turret.heat = 100;
    sOverheat.turret.overheatExtraLockTicks = 30;
    triggerBreachBreak(sOverheat);
    expect(sOverheat.hp).toBe(sOverheat.maxHp);
    expect(sOverheat.cardMods.aegisReady).toBe(false);
    expect(sOverheat.turret.overheated).toBe(true);
    expect(sOverheat.turret.heat).toBe(100);
    expect(sOverheat.turret.overheatExtraLockTicks).toBe(29); // only 1 normal tick elapsed, never shaved!

    // 8. Non-aegis blocks & non-ready hits NEVER fire heatRefundOnBlock
    //    (a) Plate down (!aegisReady) -> no heat refund on breach
    const sDown = createArenaState(9738, 'ashlance', [heatCard], {
      coolRate: 0,
      overheatCoolRate: 0,
      heatPerShot: 0,
    });
    expect(applyUpgradeCard(sDown, heatCard.id, pool)).toBe(true);
    sDown.cardMods.aegisReady = false;
    sDown.cardMods.aegisCooldownTicks = 200;
    sDown.turret.heat = 60;
    triggerBreachBreak(sDown, 10);
    expect(sDown.turret.heat).toBe(60);

    //    (b) #51 Emergency Bulkhead invulnerability active -> Bulkhead absorbs hit, Aegis stays ready, NO heat refund
    const sBulkhead = createArenaState(9739, 'ashlance', [heatCard], {
      coolRate: 0,
      overheatCoolRate: 0,
      heatPerShot: 0,
    });
    expect(applyUpgradeCard(sBulkhead, heatCard.id, pool)).toBe(true);
    expect(applyUpgradeCard(sBulkhead, 'survival-emergency-bulkhead', pool)).toBe(true);
    sBulkhead.expansionMods!.bulkheadInvulnTicksLeft = 60;
    sBulkhead.turret.heat = 60;
    triggerBreachBreak(sBulkhead, 15);
    expect(sBulkhead.cardMods.aegisReady).toBe(true);
    expect(sBulkhead.turret.heat).toBe(60);

    //    (c) #16 manual_vent_barrier / #49 / #50 barrier preserved while Aegis blocks AND heatRefundOnBlock fires
    const sBarrier = createArenaState(9740, 'ashlance', [heatCard], {
      coolRate: 0,
      overheatCoolRate: 0,
      heatPerShot: 0,
    });
    expect(applyUpgradeCard(sBarrier, heatCard.id, pool)).toBe(true);
    expect(applyUpgradeCard(sBarrier, 'survival-emergency-purge-shield', pool)).toBe(true);
    sBarrier.cardMods.ventBarrierHp = 35;
    sBarrier.turret.heat = 70;
    triggerBreachBreak(sBarrier, 20);
    expect(sBarrier.cardMods.aegisReady).toBe(false);
    expect(sBarrier.cardMods.ventBarrierHp).toBe(35); // barrier completely preserved!
    expect(sBarrier.turret.heat).toBeCloseTo(48, 6); // 70 - 22
  });

  it('sanitizes and clamps rechargeCutOnKillSec [0, 1.5], minRechargeSec [1.5, rechargeSec], and heatRefundOnBlock [0, 40] fail-closed across invalid card fields, stacking, and runtime corruption', () => {
    // 1. Invalid / <=0 rechargeCutOnKillSec and heatRefundOnBlock stay undefined (disabled)
    for (const rawVal of [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      -5,
      0,
    ]) {
      const card = makeAegisCard(`test-aegis-invalid-${String(rawVal)}`, {
        rechargeSec: 7.8,
        rechargeCutOnKillSec: rawVal,
        minRechargeSec: 2.0,
        heatRefundOnBlock: rawVal,
      });
      const s = createArenaState(9750, 'ashlance', [card]);
      expect(applyUpgradeCard(s, card.id, [...ALL_UPGRADE_CARDS, card])).toBe(true);
      expect(s.cardMods.aegisRechargeCutOnKillSec).toBeUndefined();
      expect(s.cardMods.aegisMinRechargeSec).toBeUndefined();
      expect(s.cardMods.aegisHeatRefundOnBlock).toBeUndefined();
      expect(s.cardMods.aegisKillCutUsedTicks).toBeUndefined();
    }

    // 2. Out-of-range high values strictly clamp to [0, 1.5] and [0, 40]
    const overCard = makeAegisCard('test-aegis-over-clamps', {
      rechargeSec: 7.8,
      rechargeCutOnKillSec: 5.0,
      minRechargeSec: 0.1,
      heatRefundOnBlock: 99,
    });
    const sOver = createArenaState(9751, 'ashlance', [overCard], {
      coolRate: 0,
      heatPerShot: 0,
      damage: 100,
      projectileSpeed: 40_000,
    });
    expect(applyUpgradeCard(sOver, overCard.id, [...ALL_UPGRADE_CARDS, overCard])).toBe(true);
    expect(sOver.cardMods.aegisRechargeCutOnKillSec).toBeCloseTo(1.5, 6);
    expect(sOver.cardMods.aegisMinRechargeSec).toBeCloseTo(1.5, 6);
    expect(sOver.cardMods.aegisHeatRefundOnBlock).toBeCloseTo(40, 6);

    sOver.turret.heat = 80;
    triggerBreachBreak(sOver);
    expect(sOver.turret.heat).toBeCloseTo(40, 6); // 80 - 40 (clamped!)
    injectAsher(sOver, { x: TURRET_X, y: 420, hp: 10, maxHp: 20 });
    sOver.turret.fireCooldown = 0;
    stepSim(sOver, { aimX: TURRET_X, aimY: 420, holdFire: true });
    expect(sOver.cardMods.aegisCooldownTicks).toBe(468 - 1 - 90); // exact 1.5s (90 ticks) cut!

    // 3. Invalid minRechargeSec (NaN, +-Infinity) fail-closed to default 2.0; negative/low -> 1.5; huge -> rechargeSec
    for (const badMin of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const c = makeAegisCard(`test-aegis-badmin-${String(badMin)}`, {
        rechargeSec: 7.8,
        rechargeCutOnKillSec: 0.5,
        minRechargeSec: badMin,
      });
      const s = createArenaState(9752, 'ashlance', [c]);
      expect(applyUpgradeCard(s, c.id, [...ALL_UPGRADE_CARDS, c])).toBe(true);
      expect(s.cardMods.aegisMinRechargeSec).toBeCloseTo(2.0, 6);
    }
    for (const lowMin of [-10, 0, 0.5, 1.49]) {
      const c = makeAegisCard(`test-aegis-lowmin-${lowMin}`, {
        rechargeSec: 7.8,
        rechargeCutOnKillSec: 0.5,
        minRechargeSec: lowMin,
      });
      const s = createArenaState(9753, 'ashlance', [c]);
      expect(applyUpgradeCard(s, c.id, [...ALL_UPGRADE_CARDS, c])).toBe(true);
      expect(s.cardMods.aegisMinRechargeSec).toBeCloseTo(1.5, 6);
    }
    const hugeMinCard = makeAegisCard('test-aegis-hugemin', {
      rechargeSec: 7.8,
      rechargeCutOnKillSec: 0.5,
      minRechargeSec: 99,
    });
    const sHugeMin = createArenaState(9754, 'ashlance', [hugeMinCard]);
    expect(applyUpgradeCard(sHugeMin, hugeMinCard.id, [...ALL_UPGRADE_CARDS, hugeMinCard])).toBe(
      true,
    );
    expect(sHugeMin.cardMods.aegisMinRechargeSec).toBeCloseTo(7.8, 6);

    // 4. Stacking accumulates additively within caps and is pick-order commutative for minRechargeSec
    const cStackA = makeAegisCard('test-aegis-stack-a', {
      rechargeSec: 7.8,
      rechargeCutOnKillSec: 0.9,
      minRechargeSec: 3.0,
      heatRefundOnBlock: 25,
      maxStacks: 2,
    });
    const cStackB = makeAegisCard('test-aegis-stack-b', {
      rechargeSec: 7.8,
      rechargeCutOnKillSec: 0.9,
      minRechargeSec: 1.8,
      heatRefundOnBlock: 25,
      maxStacks: 2,
    });
    const sAB = createArenaState(9755, 'ashlance', [cStackA, cStackB]);
    const sBA = createArenaState(9755, 'ashlance', [cStackA, cStackB]);
    const stackPool = [...ALL_UPGRADE_CARDS, cStackA, cStackB];
    expect(applyUpgradeCard(sAB, cStackA.id, stackPool)).toBe(true);
    expect(applyUpgradeCard(sAB, cStackB.id, stackPool)).toBe(true);
    expect(applyUpgradeCard(sBA, cStackB.id, stackPool)).toBe(true);
    expect(applyUpgradeCard(sBA, cStackA.id, stackPool)).toBe(true);
    expect(sAB.cardMods.aegisRechargeCutOnKillSec).toBeCloseTo(1.5, 6);
    expect(sAB.cardMods.aegisHeatRefundOnBlock).toBeCloseTo(40, 6);
    expect(sAB.cardMods.aegisMinRechargeSec).toBeCloseTo(1.8, 6);
    expect(sBA.cardMods.aegisRechargeCutOnKillSec).toBeCloseTo(1.5, 6);
    expect(sBA.cardMods.aegisHeatRefundOnBlock).toBeCloseTo(40, 6);
    expect(sBA.cardMods.aegisMinRechargeSec).toBeCloseTo(1.8, 6);
    expect(sAB.maxHp).toBe(sBA.maxHp);

    // 5. Runtime state corruption fails closed with zero NaN propagation
    const corruptVals = [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      -20,
      999,
    ];
    for (let i = 0; i < corruptVals.length; i += 1) {
      const val = corruptVals[i]!;
      const sCorrupt = createArenaState(9760 + i, 'ashlance', [], {
        coolRate: 0,
        heatPerShot: 0,
        damage: 100,
        projectileSpeed: 40_000,
      });
      sCorrupt.cardMods.aegisRechargeSec = 7.8;
      sCorrupt.cardMods.aegisReady = true;
      sCorrupt.cardMods.aegisCooldownTicks = 0;
      sCorrupt.cardMods.aegisHeatRefundOnBlock = val;
      sCorrupt.turret.heat = 70;
      triggerBreachBreak(sCorrupt);
      expect(Number.isFinite(sCorrupt.turret.heat)).toBe(true);
      const expectedHeat = val === 999 ? 30 : 70; // 999 clamps to 40 -> 70-40=30; NaN/Inf/-20 -> 0 -> 70
      expect(sCorrupt.turret.heat).toBeCloseTo(expectedHeat, 6);

      // Corrupt kill-cut fields during recharge
      sCorrupt.cardMods.aegisRechargeCutOnKillSec = val;
      sCorrupt.cardMods.aegisMinRechargeSec = val;
      sCorrupt.cardMods.aegisKillCutUsedTicks = val;
      injectAsher(sCorrupt, { x: TURRET_X, y: 420, hp: 10, maxHp: 20 });
      sCorrupt.turret.fireCooldown = 0;
      stepSim(sCorrupt, { aimX: TURRET_X, aimY: 420, holdFire: true });
      expect(Number.isFinite(sCorrupt.cardMods.aegisCooldownTicks)).toBe(true);
      // Corrupted aegisKillCutUsedTicks (NaN/Inf/-20/999 >= maxKillCutTicks) fails closed -> 0 kill-cut!
      expect(sCorrupt.cardMods.aegisCooldownTicks).toBe(467);
    }
  });

  it('maintains Object.keys(cardMods)===98, synthetic omitted vs explicit 0 hash parity (decoupled from live UPGRADE_CARDS), conditional hash sensitivity, mid-battle JSON round-trip, and clean interaction with #02/#03/#22/#49/#50/#59', () => {
    // 1. Default base CardModifiers key count invariant remains 98
    const baseState = createSimState(9770);
    expect(Object.keys(baseState.cardMods).length).toBe(98);

    // 2. Synthetic omitted default vs explicit 0 -> 100% bit-identical hash at apply AND across 30 combat ticks
    //    (decoupled from live UPGRADE_CARDS #13 so @tide-sys can freely enable 0.50 / 2.0 / 22 in src/data/cards.ts)
    const sharedIdDef = makeAegisCard('synthetic-aegis-parity', {
      rechargeSec: 7.8,
      maxHpMultiplier: 0.9,
      maxStacks: 1,
    });
    const sharedIdZero = makeAegisCard('synthetic-aegis-parity', {
      rechargeSec: 7.8,
      maxHpMultiplier: 0.9,
      rechargeCutOnKillSec: 0,
      minRechargeSec: 2.0,
      heatRefundOnBlock: 0,
      maxStacks: 1,
    });
    const sDef = createArenaState(9771, 'ashlance', [sharedIdDef]);
    const sZero = createArenaState(9771, 'ashlance', [sharedIdZero]);
    expect(applyUpgradeCard(sDef, sharedIdDef.id, [...UPGRADE_CARDS, sharedIdDef])).toBe(true);
    expect(applyUpgradeCard(sZero, sharedIdZero.id, [...UPGRADE_CARDS, sharedIdZero])).toBe(true);
    expect(hashSimState(sZero)).toBe(hashSimState(sDef));

    // Break plate + kill enemies across 30 ticks -> bit-identical hash every tick
    for (const s of [sDef, sZero]) {
      s.turret.heat = 50;
      injectAsher(s, {
        kind: 'ash-dragger',
        x: TURRET_X,
        y: DEFENSE_LINE_Y - 0.5,
        vy: 60,
        speed: 60,
        hp: 100,
        maxHp: 100,
        contactDamage: 15,
      });
      injectAsher(s, { x: TURRET_X, y: 420, hp: 10, maxHp: 20 });
    }
    for (let t = 0; t < 30; t += 1) {
      const inp: SimInput = { aimX: TURRET_X, aimY: 420, holdFire: t === 1 };
      stepSim(sDef, inp);
      stepSim(sZero, inp);
      expect(hashSimState(sZero)).toBe(hashSimState(sDef));
    }

    // 3. Hash sensitivity for all 4 active fields (and 0 === undefined invariance)
    const baseHash = hashSimState(sDef);
    sDef.cardMods.aegisRechargeCutOnKillSec = 0;
    sDef.cardMods.aegisMinRechargeSec = 0;
    sDef.cardMods.aegisHeatRefundOnBlock = 0;
    sDef.cardMods.aegisKillCutUsedTicks = 0;
    expect(hashSimState(sDef)).toBe(baseHash);

    const probe = createArenaState(9772, 'ashlance');
    const h0 = hashSimState(probe);
    probe.cardMods.aegisRechargeCutOnKillSec = 0.5;
    const hCut = hashSimState(probe);
    expect(hCut).not.toBe(h0);
    probe.cardMods.aegisMinRechargeSec = 2.0;
    const hMin = hashSimState(probe);
    expect(hMin).not.toBe(hCut);
    probe.cardMods.aegisHeatRefundOnBlock = 22;
    const hHeat = hashSimState(probe);
    expect(hHeat).not.toBe(hMin);
    probe.cardMods.aegisKillCutUsedTicks = 30;
    const hUsed = hashSimState(probe);
    expect(hUsed).not.toBe(hHeat);

    // 4. Mid-battle JSON round-trip while active kill-cut recharge is in progress
    const activeCard = makeAegisCard('test-aegis-roundtrip', {
      rechargeSec: 7.8,
      maxHpMultiplier: 0.9,
      rechargeCutOnKillSec: 0.5,
      minRechargeSec: 2.0,
      heatRefundOnBlock: 22,
    });
    const poolRt = [...ALL_UPGRADE_CARDS, ...BATCH4B1_EXPANSION_CARDS, activeCard];
    const sLive = createArenaState(9773, 'ashlance', [activeCard], {
      coolRate: 0,
      heatPerShot: 0,
      damage: 100,
      pierce: 10,
      projectileSpeed: 40_000,
    });
    expect(applyUpgradeCard(sLive, activeCard.id, poolRt)).toBe(true);
    sLive.turret.heat = 75;
    triggerBreachBreak(sLive); // heat 75 -> 53, cd = 468
    expect(sLive.turret.heat).toBeCloseTo(53, 6);
    // Kill 3 enemies during recharge -> aegisKillCutUsedTicks = 90
    for (let k = 0; k < 3; k += 1) {
      injectAsher(sLive, { x: TURRET_X, y: 380 + k * 20, hp: 10, maxHp: 20 });
    }
    sLive.turret.fireCooldown = 0;
    stepSim(sLive, { aimX: TURRET_X, aimY: 380, holdFire: true });
    expect(sLive.cardMods.aegisKillCutUsedTicks).toBe(90);
    expect(sLive.cardMods.aegisCooldownTicks).toBe(468 - 1 - 90);

    // Serialize & restore mid-cycle
    const sRestored = JSON.parse(JSON.stringify(sLive)) as SimState;
    expect(hashSimState(sRestored)).toBe(hashSimState(sLive));

    // Continue both through 15 more kills (hitting 348-tick cap), floor expiry, and second block
    for (const s of [sLive, sRestored]) {
      s.burnZones.push({
        id: 9830,
        x: TURRET_X,
        y: 400,
        radius: 100,
        dps: 600,
        remainingTicks: 2,
        maxTicks: 2,
        armorShred: 0,
      });
      for (let i = 0; i < 15; i += 1) {
        injectAsher(s, { x: TURRET_X, y: 400, hp: 1, maxHp: 10 });
      }
    }
    for (let t = 0; t < 130; t += 1) {
      stepSim(sLive, { aimX: TURRET_X, aimY: 200, holdFire: false });
      stepSim(sRestored, { aimX: TURRET_X, aimY: 200, holdFire: false });
      expect(hashSimState(sRestored)).toBe(hashSimState(sLive));
    }
    expect(sLive.cardMods.aegisReady).toBe(true);
    expect(sLive.cardMods.aegisKillCutUsedTicks).toBeUndefined();
    expect(sRestored.cardMods.aegisReady).toBe(true);

    // 5. Interaction sanity with #02 kill_heat_vent, #03 missing_hp_overdrive, #22 redline governor, #49/#50/#59
    const sCombo = createArenaState(9774, 'ashlance', [activeCard], {
      coolRate: 0,
      heatPerShot: 0,
      damage: 100,
      projectileSpeed: 40_000,
    });
    expect(applyUpgradeCard(sCombo, activeCard.id, poolRt)).toBe(true);
    expect(applyUpgradeCard(sCombo, 'chassis-kill-vent', poolRt)).toBe(true);
    expect(applyUpgradeCard(sCombo, 'survival-redline-adrenaline', poolRt)).toBe(true);
    expect(applyUpgradeCard(sCombo, 'chassis-redline-governor', poolRt)).toBe(true);
    expect(applyUpgradeCard(sCombo, 'survival-aegis-discharge', poolRt)).toBe(true);
    sCombo.turret.heat = 82; // inside #22 redline
    sCombo.turret.inRedlineZone = true;
    const prevBarrier = sCombo.cardMods.ventBarrierHp;
    triggerBreachBreak(sCombo);
    expect(sCombo.cardMods.aegisReady).toBe(false);
    expect(sCombo.cardMods.ventBarrierHp).toBe(prevBarrier);
    // [R164-2] #22 Redline Governor locks cooling inside Redline: shield block succeeds, heat refund is suppressed.
    expect(sCombo.turret.heat).toBeCloseTo(82, 6);
    expect(sCombo.turret.inRedlineZone).toBe(true);
    // Kill enemy inside #22 Redline -> #13 kill-cut still works without loop/NaN, while [R90-2] #02 kill_heat_vent is blocked by #22 Redline lock!
    injectAsher(sCombo, { x: TURRET_X, y: 420, hp: 10, maxHp: 20 });
    sCombo.turret.fireCooldown = 0;
    stepSim(sCombo, { aimX: TURRET_X, aimY: 420, holdFire: true });
    expect(sCombo.cardMods.aegisKillCutUsedTicks).toBe(30);
    expect(sCombo.turret.heat).toBeCloseTo(82, 6); // [R90-2] #02 cooling blocked inside #22 Redline
    expect(Number.isFinite(sCombo.turret.heat)).toBe(true);
    // Below #22 Redline, #13 aegisHeatRefundOnBlock AND #02 kill_heat_vent still refund cleanly!
    sCombo.cardMods.aegisReady = true;
    sCombo.cardMods.aegisCooldownTicks = 0;
    sCombo.turret.heat = 55;
    sCombo.turret.inRedlineZone = false;
    triggerBreachBreak(sCombo);
    expect(sCombo.cardMods.aegisReady).toBe(false);
    expect(sCombo.turret.heat).toBeCloseTo(33, 6); // 55 - 22 below #22 redline
    injectAsher(sCombo, { x: TURRET_X, y: 420, hp: 10, maxHp: 20 });
    sCombo.turret.fireCooldown = 0;
    stepSim(sCombo, { aimX: TURRET_X, aimY: 420, holdFire: true });
    expect(sCombo.turret.heat).toBeLessThan(33); // #02 vents cleanly below #22 redline!

    // Separate combo for #59 thermal-shield-capacitor (conflicts with #49) & #50 kinetic-bulwark-slam
    const sCombo59 = createArenaState(9775, 'ashlance', [activeCard], {
      coolRate: 0,
      heatPerShot: 0,
    });
    expect(applyUpgradeCard(sCombo59, activeCard.id, poolRt)).toBe(true);
    expect(applyUpgradeCard(sCombo59, 'survival-thermal-shield-capacitor', poolRt)).toBe(true);
    const bar59 = sCombo59.cardMods.ventBarrierHp;
    sCombo59.turret.heat = 70;
    triggerBreachBreak(sCombo59);
    expect(sCombo59.cardMods.aegisReady).toBe(false);
    expect(sCombo59.cardMods.ventBarrierHp).toBe(bar59);
    expect(sCombo59.turret.heat).toBeCloseTo(48, 6);

    const sCombo50 = createArenaState(9776, 'ashlance', [activeCard], {
      coolRate: 0,
      heatPerShot: 0,
    });
    expect(applyUpgradeCard(sCombo50, activeCard.id, poolRt)).toBe(true);
    expect(applyUpgradeCard(sCombo50, 'survival-kinetic-bulwark-slam', poolRt)).toBe(true);
    const bar50 = sCombo50.cardMods.ventBarrierHp;
    sCombo50.turret.heat = 65;
    triggerBreachBreak(sCombo50);
    expect(sCombo50.cardMods.aegisReady).toBe(false);
    expect(sCombo50.cardMods.ventBarrierHp).toBe(bar50);
    expect(sCombo50.turret.heat).toBeCloseTo(43, 6);
  });
});
