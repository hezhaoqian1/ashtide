import { describe, expect, it } from 'vitest';
import {
  ALL_UPGRADE_CARDS,
  BATCH4A1_EXPANSION_CARDS,
  BATCH4B1_EXPANSION_CARDS,
  BATCH4B2_EXPANSION_CARDS,
  type AnyUpgradeCardDef,
} from '../src/data/cardsExpansion.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import type { TurretId } from '../src/data/types.ts';
import {
  BOSS_MIN_COLOSSAL_RADIUS,
  DEFAULT_ASHER_SPEC,
  REDLINE_MIN_RATIO,
  ROAD_TO_WORLD_SCALE,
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
import { applyCircularExpansionBlast } from '../src/sim/cardsExpansion.ts';

type HitEvent = Extract<SimEvent, { type: 'hit' }>;
type KillEvent = Extract<SimEvent, { type: 'kill' }>;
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

const CHOKE_BORE_32_EFF = getEffect(findCard('chassis-choke-bore-sabot'), 'choke_bore_sabot');
const STORM_PYLON_48_EFF = getEffect(
  findCard('tide-storm-pylon-surge'),
  'storm_pylon_surge_tide',
);
const VOLATILE_41_EFF = getEffect(findCard('tide-volatile-ashfall'), 'volatile_ashfall_tide');
const OVERHEAT_BLAST_08_EFF = getEffect(findCard('chassis-overheat-blast'), 'overheat_blast');
const SHRAPNEL_04_EFF = getEffect(
  findCard('ballistics-shrapnel-deathburst'),
  'corpse_shrapnel_burst',
);
const KILL_VENT_02_EFF = getEffect(findCard('chassis-kill-vent'), 'kill_heat_vent');
const REDLINE_GOV_22_EFF = getEffect(
  findCard('chassis-redline-governor'),
  'redline_governor_valve',
);

const CEASE_FIRE_INPUT: SimInput = {
  aimX: TURRET_X,
  aimY: 220,
  holdFire: false,
};

function makeEmptyTideProvider(): TideProvider {
  return (tide: number): TideConfig => ({
    tide,
    name: `Slice AY Arena ${tide}`,
    isBossTide: false,
    intermissionTicks: 0,
    groups: [],
  });
}

function createArenaState(
  seed: number,
  turretId: TurretId = 'ashrain',
  specOverrides: Partial<TurretSpec> = {},
  tide = 5,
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
  state.tideState.pendingSpawns = [];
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
    name: overrides.name ?? `SliceAYTarget #${id}`,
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
    ...(overrides.entranceComplete !== undefined
      ? { entranceComplete: overrides.entranceComplete }
      : {}),
    ...(overrides.isVolatileAshfall !== undefined
      ? { isVolatileAshfall: overrides.isVolatileAshfall }
      : {}),
    ...(overrides.meleeAttackIntervalTicks !== undefined
      ? { meleeAttackIntervalTicks: overrides.meleeAttackIntervalTicks }
      : {}),
    ...(overrides.meleeAttackCooldownTicks !== undefined
      ? { meleeAttackCooldownTicks: overrides.meleeAttackCooldownTicks }
      : {}),
    ...(overrides.summonerBossId !== undefined
      ? { summonerBossId: overrides.summonerBossId }
      : {}),
  };
  state.ashers.push(asher);
  return asher;
}

function injectBoss(state: SimState, overrides: Partial<Asher> = {}): Asher {
  const speed = overrides.speed ?? 28;
  return injectAsher(state, {
    kind: overrides.kind ?? 'warden',
    archetype: 'warden',
    radius: overrides.radius ?? BOSS_MIN_COLOSSAL_RADIUS,
    speed,
    vy: overrides.vy ?? speed,
    isBoss: true,
    formIndex: overrides.formIndex ?? 1,
    entranceComplete: overrides.entranceComplete ?? true,
    meleeAttackIntervalTicks: overrides.meleeAttackIntervalTicks ?? 120,
    meleeAttackCooldownTicks: overrides.meleeAttackCooldownTicks ?? 120,
    ...overrides,
  });
}

interface BossSeparationStats {
  minRatio: number;
  worstTick: number;
  worstDetail: string;
  oobCount: number;
  nanCount: number;
}

function createBossStats(): BossSeparationStats {
  return {
    minRatio: Number.POSITIVE_INFINITY,
    worstTick: -1,
    worstDetail: '',
    oobCount: 0,
    nanCount: 0,
  };
}

function sampleBossSeparation(state: SimState, stats: BossSeparationStats): void {
  const { roadLeft, roadRight, defenseLineY } = state.world;
  const bosses: Asher[] = [];
  for (let i = 0; i < state.ashers.length; i += 1) {
    const a = state.ashers[i]!;
    if (a.hp <= 0 || !a.isBoss) continue;
    if (!Number.isFinite(a.x) || !Number.isFinite(a.y)) {
      stats.nanCount += 1;
      continue;
    }
    if (
      a.x < roadLeft + a.radius - 1e-6 ||
      a.x > roadRight - a.radius + 1e-6 ||
      a.y > defenseLineY + 1e-6
    ) {
      stats.oobCount += 1;
    }
    bosses.push(a);
  }
  for (let i = 0; i < bosses.length; i += 1) {
    const a = bosses[i]!;
    for (let j = i + 1; j < bosses.length; j += 1) {
      const b = bosses[j]!;
      const sumR = a.radius + b.radius;
      if (sumR <= 0) continue;
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      const ratio = dist / sumR;
      if (ratio < stats.minRatio) {
        stats.minRatio = ratio;
        stats.worstTick = state.tick;
        stats.worstDetail =
          `tick=${state.tick} #${a.id}(${a.x.toFixed(2)},${a.y.toFixed(2)},v=${a.speed}) ` +
          `vs #${b.id}(${b.x.toFixed(2)},${b.y.toFixed(2)},v=${b.speed}) ` +
          `dist=${dist.toFixed(3)} sumR=${sumR.toFixed(1)} ratio=${ratio.toFixed(4)}`;
      }
    }
  }
}

describe('Core Slice AY — R163-1 [P1]: Moving-Boss behind Moving-Boss braking with statBossCount === 0', () => {
  it('1A) statBossCount === 0: 3 moving Bosses (speed 20/140 + flank) maintain minRatio >= 0.90', () => {
    const state = createArenaState(163_101);
    const midX = (state.world.roadLeft + state.world.roadRight) * 0.5;
    const bossR = BOSS_MIN_COLOSSAL_RADIUS;

    // Slow front Boss, slow flank Boss beside front, and fast rear Boss charging into the front Boss
    injectBoss(state, { x: midX, y: 360, speed: 20, vy: 20, radius: bossR });
    injectBoss(state, {
      x: midX + bossR * 2.02,
      y: 356,
      speed: 20,
      vy: 20,
      radius: bossR,
    });
    injectBoss(state, {
      x: midX + 6,
      y: 360 - bossR * 2.15,
      speed: 140,
      vy: 140,
      radius: bossR,
    });

    const stats = createBossStats();
    for (let t = 0; t < 180; t += 1) {
      stepSim(state, CEASE_FIRE_INPUT);
      sampleBossSeparation(state, stats);
    }

    expect(stats.nanCount).toBe(0);
    expect(stats.oobCount).toBe(0);
    expect(
      stats.minRatio,
      `R163-1A moving-Boss 3-unit crush: ${stats.worstDetail}`,
    ).toBeGreaterThanOrEqual(0.9);
  });

  it('1B) statBossCount === 0: 2 moving Bosses at road wall + stationary spitter maintain minRatio >= 0.90', () => {
    const state = createArenaState(163_102);
    const bossR = BOSS_MIN_COLOSSAL_RADIUS;
    const minRoadX = state.world.roadLeft + bossR;

    // 2 moving Bosses pinned near left road rail; stationary non-boss spitter blocks the open right flank
    // (stationaryLen > 0 yet statBossCount === 0!)
    injectBoss(state, { x: minRoadX + 2, y: 380, speed: 18, vy: 18, radius: bossR });
    injectBoss(state, {
      x: minRoadX + 2,
      y: 380 - bossR * 2.1,
      speed: 130,
      vy: 130,
      radius: bossR,
    });
    injectAsher(state, {
      kind: 'ember-spitter',
      archetype: 'spitter',
      x: minRoadX + bossR * 2 + 16,
      y: 360,
      radius: 16,
      speed: 0,
      vy: 0,
      isBoss: false,
    });

    const stats = createBossStats();
    for (let t = 0; t < 180; t += 1) {
      stepSim(state, CEASE_FIRE_INPUT);
      sampleBossSeparation(state, stats);
    }

    expect(stats.nanCount).toBe(0);
    expect(stats.oobCount).toBe(0);
    expect(
      stats.minRatio,
      `R163-1B wall+spitter moving-Boss crush: ${stats.worstDetail}`,
    ).toBeGreaterThanOrEqual(0.9);
  });

  it('1C) statBossCount === 0: 5 front moving Bosses wall + 1 fast rear Boss maintain minRatio >= 0.90', () => {
    const state = createArenaState(163_103);
    const bossR = BOSS_MIN_COLOSSAL_RADIUS;
    const roadSpan = state.world.roadRight - state.world.roadLeft - 2 * bossR;
    const stepX = roadSpan / 4;

    for (let i = 0; i < 5; i += 1) {
      injectBoss(state, {
        x: state.world.roadLeft + bossR + i * stepX,
        y: 380,
        speed: 16,
        vy: 16,
        radius: bossR,
      });
    }
    const midX = (state.world.roadLeft + state.world.roadRight) * 0.5;
    injectBoss(state, {
      x: midX,
      y: 380 - bossR * 2.15,
      speed: 120,
      vy: 120,
      radius: bossR,
    });

    const stats = createBossStats();
    for (let t = 0; t < 180; t += 1) {
      stepSim(state, CEASE_FIRE_INPUT);
      sampleBossSeparation(state, stats);
    }

    expect(stats.nanCount).toBe(0);
    expect(stats.oobCount).toBe(0);
    expect(
      stats.minRatio,
      `R163-1C 5-front + 1-rear moving-Boss crush: ${stats.worstDetail}`,
    ).toBeGreaterThanOrEqual(0.9);
  });

  it('1D) statBossCount === 0: 2 open-lane moving Bosses (speed 14/110) maintain minRatio >= 0.90 without backward teleport', () => {
    const state = createArenaState(163_104);
    const midX = (state.world.roadLeft + state.world.roadRight) * 0.5;
    const bossR = BOSS_MIN_COLOSSAL_RADIUS;

    injectBoss(state, { x: midX, y: 360, speed: 14, vy: 14, radius: bossR });
    const rear = injectBoss(state, {
      x: midX,
      y: 360 - bossR * 2.15,
      speed: 110,
      vy: 110,
      radius: bossR,
    });

    const stats = createBossStats();
    let prevRearY = rear.y;
    let backwardTicks = 0;
    for (let t = 0; t < 200; t += 1) {
      stepSim(state, CEASE_FIRE_INPUT);
      sampleBossSeparation(state, stats);
      if (rear.y < prevRearY - 1e-6) {
        backwardTicks += 1;
      }
      prevRearY = rear.y;
    }

    expect(stats.nanCount).toBe(0);
    expect(stats.oobCount).toBe(0);
    expect(backwardTicks).toBe(0);
    expect(
      stats.minRatio,
      `R163-1D 2 open-lane moving-Boss crush: ${stats.worstDetail}`,
    ).toBeGreaterThanOrEqual(0.9);
  });
});

describe('Core Slice AY — R163-2 [P1]: damageAppScratch[0] re-entrancy isolation (#08 + #41 -> #15 -> #04 -> #02)', () => {
  function runOverheatVolatileShrapnelCase(isVolatileAshfall: boolean) {
    const state = createArenaState(
      163_201,
      'ridgebreaker',
      {
        coolRate: 0,
        overheatCoolRate: 10,
        critChance: 0,
        knockback: 0,
        damage: 1,
        pierce: 0,
      },
      5,
    );
    expect(applyUpgradeCard(state, 'chassis-kill-vent')).toBe(true);
    expect(applyUpgradeCard(state, 'ballistics-shrapnel-deathburst')).toBe(true);
    expect(applyUpgradeCard(state, 'chassis-overheat-blast')).toBe(true);
    expect(applyUpgradeCard(state, 'survival-reactive-counterbarrage')).toBe(true);
    expect(applyUpgradeCard(state, 'tide-volatile-ashfall')).toBe(true);

    const safeDistPx = VOLATILE_41_EFF.safeDistanceRoadUnits * ROAD_TO_WORLD_SCALE;
    const overheatRadiusPx = OVERHEAT_BLAST_08_EFF.radius * ROAD_TO_WORLD_SCALE;
    const shrapnelRadiusPx = SHRAPNEL_04_EFF.radius * ROAD_TO_WORLD_SCALE;
    const blastDamage = OVERHEAT_BLAST_08_EFF.damage;
    const shrapnelRatio = SHRAPNEL_04_EFF.maxHpDamageRatio;

    // Place volatileTarget strictly inside both #08 overheat blast radius AND #41 near-turret safe distance.
    const nearOffset = Math.min(safeDistPx * 0.5, overheatRadiusPx * 0.4);
    const volatileY = state.world.defenseLineY - nearOffset;
    const volatileMaxHp = Math.ceil((blastDamage * 3) / Math.max(0.05, shrapnelRatio));
    const volatileTarget = injectAsher(state, {
      x: TURRET_X - 80,
      y: volatileY,
      radius: 14,
      hp: Math.max(1, Math.floor(blastDamage * 0.4)),
      maxHp: volatileMaxHp,
      isVolatileAshfall,
    });

    // Place shrapnelVictim within #04 shrapnel radius of volatileTarget with id > volatileTarget.id so
    // volatileTarget dies first inside triggerOverheatBlast, triggering #41 -> #15 -> #04 shrapnel kill.
    const expectedShrapnelDmg = volatileMaxHp * shrapnelRatio;
    const shrapnelVictim = injectAsher(state, {
      x: volatileTarget.x + Math.min(28, shrapnelRadiusPx * 0.4),
      y: volatileY,
      radius: 14,
      hp: Math.max(1, Math.floor(expectedShrapnelDmg * 0.5)),
      maxHp: Math.max(100, Math.floor(expectedShrapnelDmg)),
      isVolatileAshfall: false,
    });

    // Place a sturdy target in turret range so #15 counter-salvo definitely executes applyCounterSalvoImpact
    // (hitting without killing it so counter-salvo itself never legitimately vents via #02).
    const counterSalvoTarget = injectAsher(state, {
      x: TURRET_X + 120,
      y: state.world.defenseLineY - overheatRadiusPx - 80,
      radius: 16,
      hp: 50_000,
      maxHp: 50_000,
      isVolatileAshfall: false,
    });

    // Push turret heat right below maxHeat so firing 1 live shot triggers overheat -> #08 triggerOverheatBlast.
    const maxHeat = state.turret.spec.maxHeat;
    state.turret.heat = Math.max(0, maxHeat - 0.1);
    state.turret.fireCooldown = 0;

    // Aim away from enemies (straight up toward empty far lane) so only overheat_blast kills volatileTarget.
    const events = stepSim(state, {
      aimX: TURRET_X + 120,
      aimY: 120,
      holdFire: true,
      throttleTier: 1,
    });

    return {
      state,
      events,
      volatileTarget,
      shrapnelVictim,
      counterSalvoTarget,
    };
  }

  it('2A) live 5-card cascade (#02+#04+#08+#15+#41): volatile re-entrancy matches non-volatile control with 0 illegal lock cut', () => {
    const control = runOverheatVolatileShrapnelCase(false);
    const volatile = runOverheatVolatileShrapnelCase(true);

    // Preconditions: both entered overheat, overheat_blast killed volatileTarget, and #04 shrapnel killed shrapnelVictim
    expect(control.state.turret.overheated).toBe(true);
    expect(volatile.state.turret.overheated).toBe(true);
    expect(control.volatileTarget.hp).toBeLessThanOrEqual(0);
    expect(volatile.volatileTarget.hp).toBeLessThanOrEqual(0);
    expect(control.shrapnelVictim.hp).toBeLessThanOrEqual(0);
    expect(volatile.shrapnelVictim.hp).toBeLessThanOrEqual(0);
    expect(volatile.counterSalvoTarget.hp).toBeGreaterThan(0);

    // Confirm #41 volatile turret hit AND #15 counter-salvo impact ACTUALLY fired in the volatile case
    const volatileCounterHits = volatile.events.filter(
      (e): e is HitEvent => e.type === 'hit' && e.isCounterSalvo === true,
    );
    expect(volatileCounterHits.length).toBeGreaterThan(0);
    expect(
      volatile.events.some((e) => e.type === 'volatile_ashfall_blast'),
    ).toBe(true);
    expect(
      volatile.events.some(
        (e): e is KillEvent => e.type === 'kill' && e.targetId === volatile.shrapnelVictim.id,
      ),
    ).toBe(true);
    // Sanity check: KILL_VENT_02_EFF actually grants overheatLockCutSec > 0 (proving the ban is what stops it)
    expect(KILL_VENT_02_EFF.overheatLockCutSec).toBeGreaterThan(0);

    // Core R163-2 assertion: zero illegal overheat lock reduction from #04 shrapnel spawned out of #08 overheat_blast
    expect(control.state.turret.overheatCycleLockCutUsedSec ?? 0).toBe(0);
    expect(volatile.state.turret.overheatCycleLockCutUsedSec ?? 0).toBe(0);
    expect(volatile.state.turret.overheatExtraLockTicks).toBe(
      control.state.turret.overheatExtraLockTicks,
    );
  });

  it('2B) preserves outer shrapnelDepth === 1 across #41 -> #15 counter-salvo re-entrancy (no illegal depth-3 chain)', () => {
    const state = createArenaState(
      163_202,
      'ridgebreaker',
      {
        coolRate: 0,
        critChance: 0,
        knockback: 0,
        damage: 1,
        pierce: 0,
      },
      5,
    );
    expect(applyUpgradeCard(state, 'ballistics-shrapnel-deathburst')).toBe(true);
    expect(applyUpgradeCard(state, 'survival-reactive-counterbarrage')).toBe(true);
    expect(applyUpgradeCard(state, 'tide-volatile-ashfall')).toBe(true);

    const safeDistPx = VOLATILE_41_EFF.safeDistanceRoadUnits * ROAD_TO_WORLD_SCALE;
    const shrapnelRadiusPx = SHRAPNEL_04_EFF.radius * ROAD_TO_WORLD_SCALE;
    const shrapnelRatio = SHRAPNEL_04_EFF.maxHpDamageRatio;
    const nearY = state.world.defenseLineY - safeDistPx * 0.45;
    const targetRadius = 14;
    const shrapnelReach = shrapnelRadiusPx + targetRadius * 2;
    const gapAB = shrapnelReach - 8;
    const chainMaxHp = Math.ceil(500 / Math.max(0.05, shrapnelRatio));

    // targetA dies to deployable_shot (shrapnelDepth=1) -> triggers #41 -> #15 counter-salvo on closest soak target.
    // targetB is within targetA's shrapnelReach (gapAB < shrapnelReach), while targetC is OUTSIDE targetA's reach
    // (2*gapAB > shrapnelReach) yet INSIDE targetB's reach.
    // If params.shrapnelDepth were clobbered to undefined, A would spawn depth-1 shrapnel -> B would illegally
    // spawn depth-2 shrapnel and kill C! With R163-2 fixed, A spawns depth-2 shrapnel -> B dies at depth 2 -> C survives.
    const targetA = injectAsher(state, {
      x: TURRET_X - 110,
      y: nearY,
      radius: targetRadius,
      hp: 10,
      maxHp: chainMaxHp,
      isVolatileAshfall: true,
    });
    const targetB = injectAsher(state, {
      x: targetA.x + gapAB,
      y: nearY,
      radius: targetRadius,
      hp: 10,
      maxHp: chainMaxHp,
      isVolatileAshfall: false,
    });
    const targetC = injectAsher(state, {
      x: targetB.x + gapAB,
      y: nearY,
      radius: targetRadius,
      hp: 10,
      maxHp: chainMaxHp,
      isVolatileAshfall: false,
    });
    // Closest enemy to turret so #15 counter-salvo deterministically targets it without touching B or C
    const soakTarget = injectAsher(state, {
      x: TURRET_X,
      y: state.world.defenseLineY - 8,
      radius: 16,
      hp: 50_000,
      maxHp: 50_000,
    });

    // Inject a deployable shot (`isDeployableShot: true` -> damageSource='deployable_shot' -> shrapnelDepth=1 on targetA!)
    state.projectiles.push({
      id: state.nextEntityId++,
      weaponId: 'shoulder-autocannon',
      x: targetA.x,
      y: nearY + 30,
      prevX: targetA.x,
      prevY: nearY + 30,
      vx: 0,
      vy: -2400,
      radius: 6,
      damage: 50,
      baseDamage: 50,
      isCrit: false,
      pierceLeft: 0,
      piercedCount: 0,
      bouncesLeft: 0,
      bouncedCount: 0,
      hitIds: [],
      lifeTicks: 0,
      isDeployableShot: true,
    });

    const events = stepSim(state, CEASE_FIRE_INPUT);

    expect(targetA.hp).toBeLessThanOrEqual(0);
    expect(
      events.some(
        (e): e is HitEvent =>
          e.type === 'hit' && e.isCounterSalvo === true && e.targetId === soakTarget.id,
      ),
    ).toBe(true);
    // A died to deployable_shot (shrapnelDepth=1) -> spawns depth-2 shrapnel killing B
    expect(targetB.hp).toBeLessThanOrEqual(0);
    // B died at depth 2 -> MUST NOT spawn depth-3 shrapnel onto C!
    expect(targetC.hp).toBe(10);
  });
});

describe('Core Slice AY — R163-4 [P2]: #22 Redline Governor cooling lock on #32 Choke-Bore Sabot & #48 Storm Pylon Surge', () => {
  function runChokeBoreShot(opts: {
    withGovernor: boolean;
    startHeatRatio: number;
    targetCount: 1 | 2;
  }) {
    const state = createArenaState(
      163_401,
      'ashrain',
      {
        coolRate: 0,
        critChance: 0,
        spreadRad: 0,
        heatSpreadRad: 0,
        knockback: 0,
      },
      3,
    );
    if (opts.withGovernor) {
      expect(applyUpgradeCard(state, 'chassis-redline-governor')).toBe(true);
    }
    expect(applyUpgradeCard(state, 'chassis-choke-bore-sabot')).toBe(true);

    const maxHeat = state.turret.spec.maxHeat;
    const startHeat = maxHeat * opts.startHeatRatio;
    state.turret.heat = startHeat;
    state.turret.fireCooldown = 0;

    for (let i = 0; i < opts.targetCount; i += 1) {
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
  }

  it('3A) #22 + #32: blocks #32 first-pierce heat refund inside Redline while preserving +15% pierce damage and below-Redline refund', () => {
    const redlineMin = REDLINE_MIN_RATIO;
    const forcedRatio = REDLINE_GOV_22_EFF.forcedOverheatRatio;
    const inRedlineRatio = (redlineMin + forcedRatio) * 0.5 - 0.04; // safely inside [redlineMin, forcedRatio)
    const belowRedlineRatio = Math.max(0.1, redlineMin - 0.25);

    // Inside #22 Redline: 1 enemy vs 2 enemies in line MUST have identical final turret.heat (zero #32 heat refund!)
    const inRed1 = runChokeBoreShot({
      withGovernor: true,
      startHeatRatio: inRedlineRatio,
      targetCount: 1,
    });
    const inRed2 = runChokeBoreShot({
      withGovernor: true,
      startHeatRatio: inRedlineRatio,
      targetCount: 2,
    });
    expect(inRed1.hits.length).toBe(1);
    expect(inRed2.hits.length).toBe(2);
    expect(inRed2.state.turret.overheated).toBe(false);
    // Pierce kinetic punch (+15% on 2nd target) MUST remain active inside Redline
    expect(inRed2.hits[1]!.damage).toBeCloseTo(
      inRed2.hits[0]!.damage * (1 + CHOKE_BORE_32_EFF.pierceDamageBonusPerStack),
      2,
    );
    // Core R163-4 assertion: ZERO heat refund inside #22 Redline!
    expect(inRed2.state.turret.heat).toBeCloseTo(inRed1.state.turret.heat, 4);

    // Below #22 Redline: #32 first-pierce heat refund MUST still work normally
    const below1 = runChokeBoreShot({
      withGovernor: true,
      startHeatRatio: belowRedlineRatio,
      targetCount: 1,
    });
    const below2 = runChokeBoreShot({
      withGovernor: true,
      startHeatRatio: belowRedlineRatio,
      targetCount: 2,
    });
    expect(below1.hits.length).toBe(1);
    expect(below2.hits.length).toBe(2);
    const paidHeatBelow = below1.state.turret.heat - below1.startHeat;
    expect(paidHeatBelow).toBeGreaterThan(0);
    expect(below1.state.turret.heat - below2.state.turret.heat).toBeCloseTo(
      paidHeatBelow * CHOKE_BORE_32_EFF.firstPierceHeatRefundRatio,
      3,
    );

    // Control without #22: #32 alone at Redline-level heat still refunds normally
    const noGov1 = runChokeBoreShot({
      withGovernor: false,
      startHeatRatio: inRedlineRatio,
      targetCount: 1,
    });
    const noGov2 = runChokeBoreShot({
      withGovernor: false,
      startHeatRatio: inRedlineRatio,
      targetCount: 2,
    });
    const paidHeatNoGov = noGov1.state.turret.heat - noGov1.startHeat;
    expect(noGov1.state.turret.heat - noGov2.state.turret.heat).toBeCloseTo(
      paidHeatNoGov * CHOKE_BORE_32_EFF.firstPierceHeatRefundRatio,
      3,
    );
  });

  it('3B) #22 + #48: blocks #48 spitter kill-vent inside Redline while keeping storm chain active and below-Redline / no-#22 vent intact', () => {
    const redlineMin = REDLINE_MIN_RATIO;
    const inRedlineRatio = redlineMin + 0.05;
    const belowRedlineRatio = Math.max(0.1, redlineMin - 0.25);

    const runSpitterKill = (withGovernor: boolean, startHeatRatio: number, withKillVent = false) => {
      const state = createArenaState(
        163_402,
        'ashrain',
        {
          damage: 80,
          fireRate: 10,
          pierce: 0,
          projectileSpeed: 14_000,
          knockback: 0,
          coolRate: 0,
          heatPerShot: 0,
          critChance: 0,
        },
        3,
      );
      if (withGovernor) {
        expect(applyUpgradeCard(state, 'chassis-redline-governor')).toBe(true);
      }
      if (withKillVent) {
        expect(applyUpgradeCard(state, 'chassis-kill-vent')).toBe(true);
      }
      expect(applyUpgradeCard(state, 'tide-storm-pylon-surge')).toBe(true);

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

      const startHeat = state.turret.spec.maxHeat * startHeatRatio;
      state.turret.heat = startHeat;
      state.turret.fireCooldown = 0;

      const events = stepSim(state, {
        aimX: TURRET_X,
        aimY: 650,
        holdFire: true,
        throttleTier: 1,
      });
      const arcs = events.filter(
        (e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'storm_pylon',
      );
      return { state, spitter, neighbor, startHeat, arcs };
    };

    // 1. Inside #22 Redline: storm chain fires & damages neighbor, yet ZERO heat subtracted!
    const inRed = runSpitterKill(true, inRedlineRatio);
    expect(inRed.spitter.hp).toBeLessThanOrEqual(0);
    expect(inRed.arcs.length).toBe(1);
    expect(inRed.neighbor.hp).toBeLessThan(500);
    expect(inRed.state.turret.heat).toBeCloseTo(inRed.startHeat, 4);

    // 2. Below #22 Redline: storm chain AND full #48 heatVentOnKill work normally
    const belowRed = runSpitterKill(true, belowRedlineRatio);
    expect(belowRed.spitter.hp).toBeLessThanOrEqual(0);
    expect(belowRed.arcs.length).toBe(1);
    expect(belowRed.startHeat - belowRed.state.turret.heat).toBeCloseTo(
      STORM_PYLON_48_EFF.heatVentOnKill,
      4,
    );

    // 3. Control without #22 at Redline-level heat: full #48 heatVentOnKill works normally
    const noGov = runSpitterKill(false, inRedlineRatio);
    expect(noGov.spitter.hp).toBeLessThanOrEqual(0);
    expect(noGov.arcs.length).toBe(1);
    expect(noGov.startHeat - noGov.state.turret.heat).toBeCloseTo(
      STORM_PYLON_48_EFF.heatVentOnKill,
      4,
    );

    // 4. Combined #02 + #22 + #48 right above Redline: #02 runs first and drops heat below Redline,
    //    yet #48 MUST inspect preKillHeat (>= redlineMinRatio) and NOT piggyback-vent on the same kill!
    const edgeStartRatio = redlineMin + 0.01;
    const comboWith48 = runSpitterKill(true, edgeStartRatio, true);
    expect(comboWith48.spitter.hp).toBeLessThanOrEqual(0);
    expect(comboWith48.arcs.length).toBe(1);
    // Heat drop MUST equal ONLY #02's killHeatRefund (not #02 + #48!)
    expect(comboWith48.startHeat - comboWith48.state.turret.heat).toBeCloseTo(
      KILL_VENT_02_EFF.heatRefund,
      4,
    );
  });
});

describe('Core Slice AY — Zero-GC polish, CardModifiers key count & JSON round-trip determinism', () => {
  it('preserves exact 98 base CardModifiers keys and applyCircularExpansionBlast multi-call integrity', () => {
    expect(Object.keys(createDefaultCardModifiers()).length).toBe(98);

    const state = createArenaState(163_901, 'ashrain');
    const targetA = injectAsher(state, { x: TURRET_X, y: 420, radius: 14, hp: 50, maxHp: 50 });
    const targetB = injectAsher(state, { x: TURRET_X + 200, y: 420, radius: 14, hp: 500, maxHp: 500 });
    const evs: SimEvent[] = [];
    const mockCallbacks = {
      applyDamage: (_s: SimState, t: Asher, p: { readonly rawDamage: number }) => {
        t.hp = Math.max(0, t.hp - p.rawDamage);
      },
    };

    // Call 1: hits and kills targetA
    const r1 = applyCircularExpansionBlast(
      state,
      TURRET_X,
      420,
      40,
      100,
      0,
      0,
      'furnace_blast',
      evs,
      mockCallbacks,
    );
    const r1Hits = r1.hitCount;
    const r1Killed = r1.anyKilled;
    expect(r1Hits).toBe(1);
    expect(r1Killed).toBe(true);
    expect(targetA.hp).toBe(0);

    // Call 2: hits targetB without killing it
    const r2 = applyCircularExpansionBlast(
      state,
      TURRET_X + 200,
      420,
      40,
      80,
      0,
      0,
      'furnace_blast',
      evs,
      mockCallbacks,
    );
    expect(r2.hitCount).toBe(1);
    expect(r2.anyKilled).toBe(false);
    expect(targetB.hp).toBe(420);

    // Call 3: misses everything -> hitCount=0, anyKilled=false
    const r3 = applyCircularExpansionBlast(
      state,
      TURRET_X - 200,
      200,
      20,
      80,
      0,
      0,
      'furnace_blast',
      evs,
      mockCallbacks,
    );
    expect(r3.hitCount).toBe(0);
    expect(r3.anyKilled).toBe(false);
  });

  it('produces bit-identical hashSimState across JSON round-trip for R163-1 moving Bosses and R163-4 #22+#32+#48', () => {
    const runDet = (roundTrip: boolean): string => {
      const state = createArenaState(163_902, 'ashrain', { coolRate: 0 }, 5);
      expect(applyUpgradeCard(state, 'chassis-redline-governor')).toBe(true);
      expect(applyUpgradeCard(state, 'chassis-choke-bore-sabot')).toBe(true);
      expect(applyUpgradeCard(state, 'tide-storm-pylon-surge')).toBe(true);

      const midX = (state.world.roadLeft + state.world.roadRight) * 0.5;
      const bossR = BOSS_MIN_COLOSSAL_RADIUS;
      injectBoss(state, { x: midX, y: 360, speed: 18, vy: 18, radius: bossR });
      injectBoss(state, {
        x: midX,
        y: 360 - bossR * 2.1,
        speed: 115,
        vy: 115,
        radius: bossR,
      });
      injectAsher(state, {
        kind: 'ember-spitter',
        archetype: 'spitter',
        x: midX,
        y: 620,
        hp: 40,
        maxHp: 40,
      });
      state.turret.heat = state.turret.spec.maxHeat * (REDLINE_MIN_RATIO + 0.03);

      let cur = state;
      for (let t = 0; t < 100; t += 1) {
        if (roundTrip && t === 50) {
          cur = JSON.parse(JSON.stringify(cur)) as SimState;
        }
        stepSim(cur, { aimX: midX, aimY: 400, holdFire: t % 20 === 0, throttleTier: 1 });
      }
      return hashSimState(cur);
    };

    expect(runDet(true)).toBe(runDet(false));
  });
});
