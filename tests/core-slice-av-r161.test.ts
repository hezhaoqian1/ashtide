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
  DEFAULT_ASHER_SPEC,
  ROAD_TO_WORLD_SCALE,
  TICK_RATE,
  TURRET_X,
  TURRET_Y,
  applyUpgradeCard,
  createSimState,
  hashSimState,
  stepSim,
  turretDefToCreateSimOptions,
  type Asher,
  type CinderletMine,
  type DeployableEntity,
  type Projectile,
  type SimEvent,
  type SimState,
  type TideConfig,
  type TurretSpec,
} from '../src/sim/index.ts';
import {
  applyCircularExpansionBlast,
  getThermalSinkBonusCoolRateExpansion,
} from '../src/sim/cardsExpansion.ts';

type HitEvent = Extract<SimEvent, { type: 'hit' }>;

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

const RESONANCE_34_EFF = getEffect(
  findCard('ballistics-resonance-crater'),
  'resonance_crater_anchor',
);
const THERMAL_SINK_58_EFF = getEffect(
  findCard('chassis-thermal-sink-tower'),
  'thermal_sink_tower_deploy',
);
const GRAVITY_BARRICADE_60_EFF = getEffect(
  findCard('tide-gravity-barricade-rig'),
  'gravity_barricade_rig',
);
const CINDERLET_39_EFF = getEffect(
  findCard('ballistics-cluster-cinderlets'),
  'cluster_cinderlets_on_crit',
);
const TIDEREEL_DEF = TURRET_BY_ID['tidereel']!;

const RESONANCE_ANCHOR_RADIUS_PX = RESONANCE_34_EFF.anchorRadiusRoadUnits * ROAD_TO_WORLD_SCALE;
const RESONANCE_ANCHOR_DURATION_TICKS = Math.max(
  1,
  Math.round(RESONANCE_34_EFF.anchorDurationSec * TICK_RATE),
);

function makeEmptyTideProvider(): (tide: number) => TideConfig {
  return (tide: number) => ({
    tide,
    name: `Slice AV Arena ${tide}`,
    isBossTide: false,
    intermissionTicks: 0,
    groups: [],
  });
}

function createArenaState(
  seed: number,
  turretId: TurretId,
  specOverrides: Partial<TurretSpec> = {},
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
    enableUpgrades: false,
    upgradeCards: FULL_POOL,
    tideProvider: makeEmptyTideProvider(),
  });
  state.phase = 'combat';
  state.tide = 5;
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
  const maxHp = overrides.maxHp ?? overrides.hp ?? 50_000;
  const maxShield = overrides.maxShield ?? overrides.shield ?? 0;
  const asher: Asher = {
    id,
    kind: overrides.kind ?? DEFAULT_ASHER_SPEC.id,
    name: overrides.name ?? 'SliceAVTarget',
    archetype: overrides.archetype ?? 'crawler',
    x: overrides.x ?? TURRET_X,
    y: overrides.y ?? 480,
    vx: overrides.vx ?? 0,
    vy: overrides.vy ?? 0,
    radius: overrides.radius ?? 14,
    hp: overrides.hp ?? maxHp,
    maxHp,
    shield: overrides.shield ?? maxShield,
    maxShield,
    armor: overrides.armor ?? 0,
    hardness: overrides.hardness ?? 0,
    speed: overrides.speed ?? 0,
    contactDamage: overrides.contactDamage ?? 16,
    reward: overrides.reward ?? 10,
    isBoss: overrides.isBoss ?? false,
    ...(overrides.entranceComplete !== undefined
      ? { entranceComplete: overrides.entranceComplete }
      : {}),
    formIndex: overrides.formIndex ?? 0,
    hitFlashMs: 0,
    kbResist: overrides.kbResist ?? 1,
    ...(overrides.shieldBlocksPierce !== undefined
      ? { shieldBlocksPierce: overrides.shieldBlocksPierce }
      : {}),
  };
  state.ashers.push(asher);
  return asher;
}

function getHits(events: readonly SimEvent[]): HitEvent[] {
  return events.filter((e): e is HitEvent => e.type === 'hit');
}

function fireSingleShotAndFindHitTick(
  state: SimState,
  aimX: number,
  aimY: number,
  targetId: number,
  maxTicks = 120,
): { hitTick: number; hitEvents: HitEvent[] } {
  state.turret.fireCooldown = 0;
  state.turret.heat = 0;
  state.turret.overheated = false;
  let evs = stepSim(state, { aimX, aimY, holdFire: true, throttleTier: 1 });
  let hits = getHits(evs).filter((h) => h.targetId === targetId);
  if (hits.length > 0) {
    return { hitTick: state.tick, hitEvents: hits };
  }
  for (let t = 0; t < maxTicks; t += 1) {
    evs = stepSim(state, { aimX, aimY, holdFire: false, throttleTier: 1 });
    hits = getHits(evs).filter((h) => h.targetId === targetId);
    if (hits.length > 0) {
      return { hitTick: state.tick, hitEvents: hits };
    }
  }
  throw new Error(`Target ${targetId} was never hit within ${maxTicks} ticks`);
}

function makeDeployable(state: SimState, overrides: Partial<DeployableEntity>): DeployableEntity {
  const id = state.nextEntityId;
  state.nextEntityId += 1;
  return {
    id,
    kind: overrides.kind ?? 'thermal_sink_tower',
    x: overrides.x ?? TURRET_X,
    y: overrides.y ?? 480,
    radius: overrides.radius ?? 16,
    permanent: overrides.permanent ?? false,
    remainingTicks: overrides.remainingTicks ?? 120,
    maxTicks: overrides.maxTicks ?? 120,
    actionCooldownTicks: overrides.actionCooldownTicks ?? 0,
    relayCooldownTicks: overrides.relayCooldownTicks ?? 0,
    hp: overrides.hp ?? 0,
    maxHp: overrides.maxHp ?? 0,
    createdAtTick: overrides.createdAtTick ?? state.tick,
    side: overrides.side ?? 0,
  };
}

function makeCinderlet(state: SimState, overrides: Partial<CinderletMine> = {}): CinderletMine {
  const id = state.nextEntityId;
  state.nextEntityId += 1;
  const fuse = overrides.fuseTicksLeft ?? Math.max(1, Math.round(CINDERLET_39_EFF.fuseSec * TICK_RATE));
  return {
    id,
    x: overrides.x ?? TURRET_X,
    y: overrides.y ?? 420,
    fuseTicksLeft: fuse,
    maxFuseTicks: overrides.maxFuseTicks ?? (Number.isFinite(fuse) ? fuse : 60),
    blastRadiusPx: overrides.blastRadiusPx ?? CINDERLET_39_EFF.blastRadiusRoadUnits * ROAD_TO_WORLD_SCALE,
    damage: overrides.damage ?? 80,
    armorShred: overrides.armorShred ?? CINDERLET_39_EFF.armorShred,
    createdAtTick: overrides.createdAtTick ?? Math.max(0, state.tick - 10),
  };
}

describe('Core Slice AV — R161-1: shieldBlockedPierce runs before onMainHitAsherExpansion', () => {
  it('1A) linear piercing shot blocked by tower shield commits #34 Resonance Crater immediately on T_hit with exact expireTick', () => {
    const state = createArenaState(161_001, 'ridgebreaker', { pierce: 3 });
    expect(applyUpgradeCard(state, 'ballistics-resonance-crater')).toBe(true);

    const anchorY = 240;
    const anchorTarget = injectAsher(state, { x: TURRET_X, y: anchorY, radius: 14 });
    const first = fireSingleShotAndFindHitTick(state, TURRET_X, 80, anchorTarget.id);
    expect(first.hitEvents.length).toBeGreaterThanOrEqual(1);
    while (state.projectiles.length > 0) {
      stepSim(state, { aimX: TURRET_X, aimY: 80, holdFire: false, throttleTier: 1 });
    }
    expect(state.expansionMods?.resonanceAnchorY).toBeCloseTo(anchorY, 3);

    // Advance several ticks so T_hit is clearly later than first anchor establishment
    for (let i = 0; i < 8; i += 1) {
      stepSim(state, { aimX: TURRET_X, aimY: 80, holdFire: false, throttleTier: 1 });
    }

    // Place Slag Aegis strictly outside the active #34 anchor circle directly between turret and anchorTarget
    const aegisY = anchorY + RESONANCE_ANCHOR_RADIUS_PX + 95;
    const slagAegis = injectAsher(state, {
      x: TURRET_X,
      y: aegisY,
      radius: 16,
      shield: 5_000,
      maxShield: 5_000,
      shieldBlocksPierce: true,
    });
    const anchorHpBefore = anchorTarget.hp;

    const { hitTick } = fireSingleShotAndFindHitTick(state, TURRET_X, 80, slagAegis.id);
    const em = state.expansionMods!;

    expect(state.projectiles.length).toBe(0);
    expect(anchorTarget.hp).toBe(anchorHpBefore);
    expect(em.resonancePendingVolleyId).toBe(0);
    expect(em.resonanceAnchorY).toBeCloseTo(aegisY, 3);
    expect(em.resonanceAnchorExpireTick).toBe(hitTick + RESONANCE_ANCHOR_DURATION_TICKS);

    // T_hit + 1 must NOT shift resonanceAnchorExpireTick late by +1 tick
    stepSim(state, { aimX: TURRET_X, aimY: 80, holdFire: false, throttleTier: 1 });
    expect(em.resonanceAnchorExpireTick).toBe(hitTick + RESONANCE_ANCHOR_DURATION_TICKS);
  });

  it('1B) returning_blade outbound hitting tower shield commits #34 immediately when return arc misses old anchor', () => {
    const state = createArenaState(161_002, 'tidereel');
    expect(applyUpgradeCard(state, 'ballistics-resonance-crater')).toBe(true);

    // Establish geometry where outbound segment crosses old anchor, while flanked return arc (flankSign = +1 -> left) misses it
    const apexY = 180;
    const midY = Math.round((apexY + TURRET_Y) * 0.5);
    const enemyRadius = 14;
    const lookaheadMaxEnemyR = Math.max(28, enemyRadius);
    const bladeRadius = TURRET_BY_ID['tidereel']!.stats.blastRadius > 0 ? 14.3 : 10;
    const outboundReach = RESONANCE_ANCHOR_RADIUS_PX + bladeRadius + lookaheadMaxEnemyR;
    const anchorX = TURRET_X + outboundReach - 6;

    const anchorTarget = injectAsher(state, { x: anchorX, y: midY, radius: enemyRadius });
    const em = state.expansionMods!;
    em.resonanceAnchorX = anchorX;
    em.resonanceAnchorY = midY;
    em.resonanceAnchorStacks = 1;
    em.resonanceAnchorExpireTick = state.tick + RESONANCE_ANCHOR_DURATION_TICKS;
    em.resonanceMatchedVolleyId = 1;

    // Place Slag Aegis along outbound line BEFORE midY and strictly outside old anchor circle
    const aegisY = midY + 130;
    const slagAegis = injectAsher(state, {
      x: TURRET_X,
      y: aegisY,
      radius: enemyRadius,
      shield: 5_000,
      maxShield: 5_000,
      shieldBlocksPierce: true,
    });

    // Inject outbound returning_blade projectile with returnFlankSign = +1 (curves to -x side, away from anchorX > TURRET_X)
    const speed = TIDEREEL_DEF.stats.projectileSpeed;
    const volleyId = 2;
    const blade: Projectile = {
      id: state.nextEntityId++,
      weaponId: 'tidereel',
      delivery: 'returning_blade',
      x: TURRET_X,
      y: aegisY + 20,
      prevX: TURRET_X,
      prevY: aegisY + 20,
      vx: 0,
      vy: -speed,
      radius: bladeRadius,
      damage: TIDEREEL_DEF.stats.damage,
      baseDamage: TIDEREEL_DEF.stats.damage,
      isCrit: false,
      pierceLeft: TIDEREEL_DEF.stats.pierce,
      piercedCount: 0,
      bouncesLeft: 0,
      bouncedCount: 0,
      armorShredBonus: 0,
      hitIds: [],
      lifeTicks: 1,
      originX: TURRET_X,
      originY: TURRET_Y,
      targetX: TURRET_X,
      targetY: apexY,
      blastRadius: TIDEREEL_DEF.stats.blastRadius,
      knockback: 0,
      bladePhase: 'outbound',
      hoverTicksLeft: Math.max(1, Math.round(TIDEREEL_DEF.stats.fuseSec * TICK_RATE)),
      returnDamageMult: TIDEREEL_DEF.stats.returnDamageMult,
      returnFlankSign: 1,
      returnProgress: 0,
      returnTotalTicks: 0,
      bladeMaxPierce: TIDEREEL_DEF.stats.pierce,
      volleyId,
    };
    state.projectiles.push(blade);

    let hitTick = -1;
    for (let t = 0; t < 20; t += 1) {
      const evs = stepSim(state, { aimX: TURRET_X, aimY: apexY, holdFire: false, throttleTier: 1 });
      if (getHits(evs).some((h) => h.targetId === slagAegis.id)) {
        hitTick = state.tick;
        break;
      }
    }
    expect(hitTick).toBeGreaterThan(0);
    expect(blade.pierceLeft).toBe(-1);
    expect(em.resonancePendingVolleyId).toBe(0);
    expect(em.resonanceAnchorX).toBeCloseTo(TURRET_X, 3);
    expect(em.resonanceAnchorY).toBeCloseTo(aegisY, 3);
    expect(em.resonanceAnchorExpireTick).toBe(hitTick + RESONANCE_ANCHOR_DURATION_TICKS);
    expect(anchorTarget.hp).toBe(anchorTarget.maxHp);
  });

  it('1C) returning_blade hover hitting tower shield commits #34 immediately when hover reaches old anchor but return arc misses', () => {
    const state = createArenaState(161_003, 'tidereel');
    expect(applyUpgradeCard(state, 'ballistics-resonance-crater')).toBe(true);

    const enemyRadius = 14;
    const lookaheadMaxEnemyR = Math.max(28, enemyRadius);
    const bladeRadius = 14.3;
    const blastRadius = TIDEREEL_DEF.stats.blastRadius;
    const arcReach = RESONANCE_ANCHOR_RADIUS_PX + bladeRadius + lookaheadMaxEnemyR + 0.5;
    const hoverReach = RESONANCE_ANCHOR_RADIUS_PX + Math.max(bladeRadius, blastRadius) + lookaheadMaxEnemyR;
    expect(hoverReach).toBeGreaterThan(arcReach + 2);

    // Place old anchor straight above apexY by d in (arcReach, hoverReach)
    // All points on return arc have y >= apexY, so min dist(anchor, returnArc) === d > arcReach,
    // while dist(anchor, apex) === d < hoverReach!
    const apexY = 340;
    const d = (arcReach + hoverReach) * 0.5;
    const anchorY = apexY - d;

    const anchorTarget = injectAsher(state, { x: TURRET_X, y: anchorY, radius: enemyRadius });
    const em = state.expansionMods!;
    em.resonanceAnchorX = TURRET_X;
    em.resonanceAnchorY = anchorY;
    em.resonanceAnchorStacks = 1;
    em.resonanceAnchorExpireTick = state.tick + RESONANCE_ANCHOR_DURATION_TICKS;
    em.resonanceMatchedVolleyId = 1;

    // Slag Aegis sits inside hover circle and strictly outside old anchor circle (d + 12 > RESONANCE_ANCHOR_RADIUS_PX)
    const aegisY = apexY + 12;
    const slagAegis = injectAsher(state, {
      x: TURRET_X,
      y: aegisY,
      radius: enemyRadius,
      shield: 5_000,
      maxShield: 5_000,
      shieldBlocksPierce: true,
    });

    const blade: Projectile = {
      id: state.nextEntityId++,
      weaponId: 'tidereel',
      delivery: 'returning_blade',
      x: TURRET_X,
      y: apexY,
      prevX: TURRET_X,
      prevY: apexY,
      vx: 0,
      vy: 0,
      radius: bladeRadius,
      damage: TIDEREEL_DEF.stats.damage,
      baseDamage: TIDEREEL_DEF.stats.damage,
      isCrit: false,
      pierceLeft: TIDEREEL_DEF.stats.pierce,
      piercedCount: 0,
      bouncesLeft: 0,
      bouncedCount: 0,
      armorShredBonus: 0,
      hitIds: [],
      lifeTicks: 5,
      originX: TURRET_X,
      originY: TURRET_Y,
      targetX: TURRET_X,
      targetY: apexY,
      blastRadius,
      knockback: 0,
      bladePhase: 'hover',
      hoverTicksLeft: 10,
      returnDamageMult: TIDEREEL_DEF.stats.returnDamageMult,
      returnFlankSign: 1,
      returnProgress: 0,
      returnTotalTicks: 0,
      bladeMaxPierce: TIDEREEL_DEF.stats.pierce,
      volleyId: 2,
    };
    state.projectiles.push(blade);

    const evs = stepSim(state, { aimX: TURRET_X, aimY: apexY, holdFire: false, throttleTier: 1 });
    const hitTick = state.tick;
    expect(getHits(evs).some((h) => h.targetId === slagAegis.id)).toBe(true);
    expect(blade.pierceLeft).toBe(-1);
    expect(em.resonancePendingVolleyId).toBe(0);
    expect(em.resonanceAnchorY).toBeCloseTo(aegisY, 3);
    expect(em.resonanceAnchorExpireTick).toBe(hitTick + RESONANCE_ANCHOR_DURATION_TICKS);
    expect(anchorTarget.hp).toBe(anchorTarget.maxHp);
  });

  it('1D) linear multi-pellet off-axis piercing pellet blocked by tower shield commits #47 Twin Beam Filament immediately', () => {
    const state = createArenaState(161_004, 'mawbore', { pierce: 3 });
    expect(applyUpgradeCard(state, 'chassis-twin-beam-filament')).toBe(true);
    const em = state.expansionMods!;

    // Seed prior committed volley V6 at (TURRET_X - 70, 440) so V7 commits a twin_beam_filament immediately on hit
    em.filamentLastVolleyId = 6;
    em.filamentLastHitTick = state.tick;
    em.filamentLastHitX = TURRET_X - 70;
    em.filamentLastHitY = 440;

    // Off-axis Slag Aegis so V7 anchorRank has currentBaseRank > 2 relative to straight-up volleyAimAngle (-Math.PI/2)
    const aegisX = TURRET_X + 70;
    const aegisY = 440;
    const slagAegis = injectAsher(state, {
      x: aegisX,
      y: aegisY,
      radius: 16,
      shield: 5_000,
      maxShield: 5_000,
      shieldBlocksPierce: true,
    });
    const followUpTarget = injectAsher(state, {
      x: aegisX,
      y: 360,
      radius: 16,
      hp: 50_000,
      maxHp: 50_000,
    });

    const speed = TURRET_BY_ID['mawbore']!.stats.projectileSpeed;
    // Volley 7: sole piercing pellet hitting Slag Aegis; shield blocks pierce so V7 must commit immediately BEFORE V8 resolves
    const pelletV7: Projectile = {
      id: state.nextEntityId++,
      weaponId: 'mawbore',
      delivery: 'breach_scatter',
      x: aegisX,
      y: aegisY + 12,
      prevX: aegisX,
      prevY: aegisY + 12,
      vx: 0,
      vy: -speed,
      radius: 6,
      damage: TURRET_BY_ID['mawbore']!.stats.damage,
      baseDamage: TURRET_BY_ID['mawbore']!.stats.damage,
      isCrit: false,
      pierceLeft: 3,
      piercedCount: 0,
      bouncesLeft: 0,
      bouncedCount: 0,
      armorShredBonus: 0,
      hitIds: [],
      lifeTicks: 1,
      originX: TURRET_X,
      originY: TURRET_Y,
      traveledDist: 0,
      volleyId: 7,
      volleyAimAngle: -Math.PI / 2,
    };
    // Volley 8: hits in the SAME tick after V7; must observe V6->V7 filament already emitted before V8's hit!
    const pelletV8: Projectile = {
      id: state.nextEntityId++,
      weaponId: 'mawbore',
      delivery: 'breach_scatter',
      x: aegisX,
      y: followUpTarget.y + 12,
      prevX: aegisX,
      prevY: followUpTarget.y + 12,
      vx: 0,
      vy: -speed,
      radius: 6,
      damage: TURRET_BY_ID['mawbore']!.stats.damage,
      baseDamage: TURRET_BY_ID['mawbore']!.stats.damage,
      isCrit: false,
      pierceLeft: 0,
      piercedCount: 0,
      bouncesLeft: 0,
      bouncedCount: 0,
      armorShredBonus: 0,
      hitIds: [],
      lifeTicks: 1,
      originX: TURRET_X,
      originY: TURRET_Y,
      traveledDist: 0,
      volleyId: 8,
      volleyAimAngle: -Math.PI / 2,
    };
    state.projectiles.push(pelletV7, pelletV8);

    const evs = stepSim(state, { aimX: TURRET_X, aimY: 80, holdFire: false, throttleTier: 1 });
    const v7HitIdx = evs.findIndex((e) => e.type === 'hit' && e.targetId === slagAegis.id);
    const v8HitIdx = evs.findIndex((e) => e.type === 'hit' && e.targetId === followUpTarget.id);
    const filamentV6ToV7Idx = evs.findIndex(
      (e) =>
        e.type === 'filament_spawn' &&
        Math.abs(e.x1 - (TURRET_X - 70)) < 1 &&
        Math.abs(e.x2 - aegisX) < 1,
    );
    expect(v7HitIdx).toBeGreaterThanOrEqual(0);
    expect(v8HitIdx).toBeGreaterThan(v7HitIdx);
    expect(filamentV6ToV7Idx).toBeGreaterThan(v7HitIdx);
    // Critical proof: V6->V7 filament committed immediately on V7's hit, NOT deferred until after V8!
    expect(filamentV6ToV7Idx).toBeLessThan(v8HitIdx);
    expect(state.projectiles.length).toBe(0);
    expect(em.filamentLastVolleyId).toBe(8);
    expect(em.filamentPendingVolleys?.length ?? 0).toBe(0);
  });

  it('1E) returning_blade return leg still preserves behind-shield flanking pierce through Slag Aegis', () => {
    const state = createArenaState(161_005, 'tidereel');
    const bladeRadius = 14.3;
    const startY = 300;
    const aegis = injectAsher(state, {
      x: TURRET_X,
      y: 350,
      radius: 16,
      shield: 5_000,
      maxShield: 5_000,
      shieldBlocksPierce: true,
    });
    const behind = injectAsher(state, {
      x: TURRET_X,
      y: 420,
      radius: 16,
    });

    const blade: Projectile = {
      id: state.nextEntityId++,
      weaponId: 'tidereel',
      delivery: 'returning_blade',
      x: TURRET_X,
      y: startY,
      prevX: TURRET_X,
      prevY: startY,
      vx: 0,
      vy: 0,
      radius: bladeRadius,
      damage: TIDEREEL_DEF.stats.damage * TIDEREEL_DEF.stats.returnDamageMult,
      baseDamage: TIDEREEL_DEF.stats.damage * TIDEREEL_DEF.stats.returnDamageMult,
      isCrit: false,
      pierceLeft: TIDEREEL_DEF.stats.pierce,
      piercedCount: 0,
      bouncesLeft: 0,
      bouncedCount: 0,
      armorShredBonus: 0,
      hitIds: [],
      lifeTicks: 10,
      originX: TURRET_X,
      originY: TURRET_Y,
      targetX: TURRET_X,
      targetY: startY,
      blastRadius: 0,
      knockback: 0,
      bladePhase: 'return',
      hoverTicksLeft: 0,
      returnDamageMult: TIDEREEL_DEF.stats.returnDamageMult,
      returnFlankSign: 1,
      returnStartX: TURRET_X,
      returnStartY: startY,
      returnProgress: 0,
      returnTotalTicks: 12,
      bladeMaxPierce: TIDEREEL_DEF.stats.pierce,
      volleyId: 3,
    };
    state.projectiles.push(blade);

    const allHits: HitEvent[] = [];
    for (let t = 0; t < 16; t += 1) {
      allHits.push(
        ...getHits(stepSim(state, { aimX: TURRET_X, aimY: 80, holdFire: false, throttleTier: 1 })),
      );
    }
    expect(allHits.some((h) => h.targetId === aegis.id)).toBe(true);
    expect(allHits.some((h) => h.targetId === behind.id)).toBe(true);
  });
});

describe('Core Slice AV — R161-2: deployable lifetime & negative-radius fail-closed guards', () => {
  it('2A) arc_pylon with createdAtTick === state.tick and remainingTicks <= 0 is evicted immediately', () => {
    const state = createArenaState(161_006, 'ridgebreaker');
    expect(applyUpgradeCard(state, 'ballistics-arc-pylon-beacon')).toBe(true);
    // Keep combat phase active during stepSim
    injectAsher(state, { x: TURRET_X, y: 120, radius: 14 });

    const nextTick = state.tick + 1;
    state.deployables.push(
      makeDeployable(state, {
        kind: 'arc_pylon',
        permanent: false,
        remainingTicks: 0,
        createdAtTick: nextTick,
      }),
      makeDeployable(state, {
        kind: 'arc_pylon',
        permanent: false,
        remainingTicks: -10,
        createdAtTick: nextTick,
      }),
    );

    stepSim(state, { aimX: TURRET_X, aimY: 80, holdFire: false, throttleTier: 1 });
    expect(state.phase).toBe('combat');
    expect(state.deployables.filter((d) => d.kind === 'arc_pylon').length).toBe(0);
  });

  it('2B) thermal_sink_tower with NaN/Infinity remainingTicks is evicted cleanly & grants 0 phantom cooling/aura', () => {
    const state = createArenaState(161_007, 'ridgebreaker');
    expect(applyUpgradeCard(state, 'chassis-thermal-sink-tower')).toBe(true);

    const nextTick = state.tick + 1;
    const victim = injectAsher(state, { x: TURRET_X, y: 480, radius: 14, hp: 10_000, maxHp: 10_000 });
    state.deployables.push(
      makeDeployable(state, {
        kind: 'thermal_sink_tower',
        x: TURRET_X,
        y: 480,
        remainingTicks: Number.NaN,
        actionCooldownTicks: 0,
        createdAtTick: state.tick,
      }),
      makeDeployable(state, {
        kind: 'thermal_sink_tower',
        x: TURRET_X,
        y: 480,
        remainingTicks: Number.POSITIVE_INFINITY,
        actionCooldownTicks: 0,
        createdAtTick: state.tick,
      }),
      makeDeployable(state, {
        kind: 'thermal_sink_tower',
        x: TURRET_X,
        y: 480,
        remainingTicks: Number.POSITIVE_INFINITY,
        actionCooldownTicks: 0,
        createdAtTick: nextTick,
      }),
      makeDeployable(state, {
        kind: 'thermal_sink_tower',
        x: TURRET_X,
        y: 480,
        remainingTicks: 0,
        actionCooldownTicks: 0,
        createdAtTick: nextTick,
      }),
    );

    // Before stepping, corrupt towers must NOT grant phantom cooling bonus!
    expect(getThermalSinkBonusCoolRateExpansion(state)).toBe(0);

    stepSim(state, { aimX: TURRET_X, aimY: 80, holdFire: false, throttleTier: 1 });
    expect(state.deployables.filter((d) => d.kind === 'thermal_sink_tower').length).toBe(0);
    expect(victim.hp).toBe(10_000);

    // Also verify negative radius or non-finite coords on an active tower grants 0 cooling and skips aura pulse
    state.deployables.push(
      makeDeployable(state, {
        kind: 'thermal_sink_tower',
        x: TURRET_X,
        y: 480,
        radius: -20,
        remainingTicks: Math.max(10, Math.round(THERMAL_SINK_58_EFF.lifetimeSec * TICK_RATE)),
        actionCooldownTicks: 0,
        createdAtTick: state.tick - 1,
      }),
    );
    expect(getThermalSinkBonusCoolRateExpansion(state)).toBe(0);
    stepSim(state, { aimX: TURRET_X, aimY: 80, holdFire: false, throttleTier: 1 });
    expect(victim.hp).toBe(10_000);

    // Valid tower with corrupt actionCooldownTicks = +Infinity / NaN recovers cleanly and pulses aura
    state.deployables = [
      makeDeployable(state, {
        kind: 'thermal_sink_tower',
        x: TURRET_X,
        y: 480,
        radius: 16,
        remainingTicks: Math.max(10, Math.round(THERMAL_SINK_58_EFF.lifetimeSec * TICK_RATE)),
        actionCooldownTicks: Number.POSITIVE_INFINITY,
        createdAtTick: state.tick - 1,
      }),
    ];
    stepSim(state, { aimX: TURRET_X, aimY: 80, holdFire: false, throttleTier: 1 });
    expect(victim.hp).toBeLessThan(10_000);
    const recoveredTower = state.deployables.find((d) => d.kind === 'thermal_sink_tower')!;
    expect(Number.isFinite(recoveredTower.actionCooldownTicks)).toBe(true);
    expect(recoveredTower.actionCooldownTicks).toBeGreaterThan(0);
  });

  it('2C) gravity_barricade with negative radius or non-finite coords fails closed on chew, pull, slow, and blast', () => {
    const state = createArenaState(161_008, 'ridgebreaker');
    expect(applyUpgradeCard(state, 'tide-gravity-barricade-rig')).toBe(true);
    state.deployables = [];

    const barricadeHp = GRAVITY_BARRICADE_60_EFF.barricadeHp;
    const corruptBarricade = makeDeployable(state, {
      kind: 'gravity_barricade',
      x: TURRET_X - 100,
      y: 500,
      radius: -300,
      hp: barricadeHp,
      maxHp: barricadeHp,
      actionCooldownTicks: 0,
      createdAtTick: state.tick - 5,
      side: -1,
    });
    state.deployables.push(corruptBarricade);

    // Enemy 220px away: (-300 + 14 + 12)^2 = 75,076 > 220^2 = 48,400 would cause phantom chew without fail-closed guard!
    const farAsher = injectAsher(state, {
      x: corruptBarricade.x + 220,
      y: corruptBarricade.y,
      radius: 14,
      vy: 30,
      speed: 30,
      contactDamage: 40,
    });
    const farAsherXBefore = farAsher.x;

    stepSim(state, { aimX: TURRET_X, aimY: 80, holdFire: false, throttleTier: 1 });
    expect(corruptBarricade.hp).toBe(barricadeHp);
    expect(farAsher.barricadeSlowTicksLeft ?? 0).toBe(0);
    // Corrupt barricade must not pull or alter enemy lateral x
    expect(farAsher.x).toBe(farAsherXBefore);

    // Corrupt negative-radius barricade must NOT falsely trigger inChewContact inside stepGravityBarricadePullExpansion
    // to suppress a valid sibling barricade's pull!
    const validBarricade = makeDeployable(state, {
      kind: 'gravity_barricade',
      x: farAsher.x + 60,
      y: farAsher.y,
      radius: GRAVITY_BARRICADE_60_EFF.barricadeRadiusPx,
      hp: barricadeHp,
      maxHp: barricadeHp,
      actionCooldownTicks: 10,
      createdAtTick: state.tick - 5,
      side: 1,
    });
    state.deployables.push(validBarricade);
    const xBeforePull = farAsher.x;
    stepSim(state, { aimX: TURRET_X, aimY: 80, holdFire: false, throttleTier: 1 });
    expect(farAsher.x).not.toBe(xBeforePull);

    // Negative radius on a destroyed gravity_barricade must also skip corrupt blast
    state.deployables = [
      makeDeployable(state, {
        kind: 'gravity_barricade',
        x: TURRET_X,
        y: 500,
        radius: -300,
        hp: 0,
        maxHp: barricadeHp,
        createdAtTick: state.tick - 5,
        side: -1,
      }),
      makeDeployable(state, {
        kind: 'gravity_barricade',
        x: Number.NaN,
        y: 500,
        radius: GRAVITY_BARRICADE_60_EFF.barricadeRadiusPx,
        hp: 0,
        maxHp: barricadeHp,
        createdAtTick: state.tick - 5,
        side: 1,
      }),
    ];
    const blastEvs = stepSim(state, { aimX: TURRET_X, aimY: 80, holdFire: false, throttleTier: 1 });
    expect(blastEvs.filter((e) => e.type === 'gravity_barricade_blast').length).toBe(0);
    expect(state.deployables.filter((d) => d.kind === 'gravity_barricade').length).toBe(0);
  });
});

describe('Core Slice AV — R161-3: stepCinderletsExpansion & applyCircularExpansionBlast fail-closed guards', () => {
  it('3A) cinderlet with NaN or +Infinity fuseTicksLeft is evicted cleanly without immortality or phantom blast', () => {
    const state = createArenaState(161_009, 'ridgebreaker');
    const victim = injectAsher(state, { x: TURRET_X, y: 420, radius: 14, hp: 5_000, maxHp: 5_000 });

    state.cinderlets = [
      makeCinderlet(state, { fuseTicksLeft: Number.NaN, x: TURRET_X, y: 420 }),
      makeCinderlet(state, { fuseTicksLeft: Number.POSITIVE_INFINITY, x: TURRET_X, y: 420 }),
    ];

    const evs = stepSim(state, { aimX: TURRET_X, aimY: 80, holdFire: false, throttleTier: 1 });
    expect(state.cinderlets?.length ?? 0).toBe(0);
    expect(evs.filter((e) => e.type === 'cinderlet_detonate').length).toBe(0);
    expect(victim.hp).toBe(5_000);
  });

  it('3B) cinderlet with negative blastRadiusPx (-300) fails closed on both proximity check and expiry blast across 200px', () => {
    const state = createArenaState(161_010, 'ridgebreaker');
    const farTarget = injectAsher(state, {
      x: TURRET_X + 200,
      y: 420,
      radius: 14,
      hp: 5_000,
      maxHp: 5_000,
    });

    // 1. Armed mine with fuseTicksLeft = 10 and blastRadiusPx = -300 must NOT proximity-detonate across 200px
    //    ((-300 + 14)^2 = 81,796 > 200^2 = 40,000!)
    state.cinderlets = [
      makeCinderlet(state, {
        x: TURRET_X,
        y: 420,
        fuseTicksLeft: 10,
        maxFuseTicks: 60,
        blastRadiusPx: -300,
        damage: 250,
      }),
    ];
    const proxEvs = stepSim(state, { aimX: TURRET_X, aimY: 80, holdFire: false, throttleTier: 1 });
    expect(proxEvs.filter((e) => e.type === 'cinderlet_detonate').length).toBe(0);
    expect(farTarget.hp).toBe(5_000);

    // 2. Expiring mine with fuseTicksLeft = 1 and blastRadiusPx = -300 must evict without hitting farTarget via applyCircularExpansionBlast
    state.cinderlets = [
      makeCinderlet(state, {
        x: TURRET_X,
        y: 420,
        fuseTicksLeft: 1,
        maxFuseTicks: 60,
        blastRadiusPx: -300,
        damage: 250,
      }),
    ];
    const expEvs = stepSim(state, { aimX: TURRET_X, aimY: 80, holdFire: false, throttleTier: 1 });
    expect(state.cinderlets.length).toBe(0);
    expect(expEvs.filter((e) => e.type === 'cinderlet_detonate').length).toBe(0);
    expect(farTarget.hp).toBe(5_000);
  });

  it('3C) applyCircularExpansionBlast fails closed directly on negative radiusPx, non-finite coords/radius, or negative/NaN rawDamage', () => {
    const state = createArenaState(161_011, 'ridgebreaker');
    const target = injectAsher(state, {
      x: TURRET_X + 200,
      y: 420,
      radius: 14,
      hp: 5_000,
      maxHp: 5_000,
    });
    const nearTarget = injectAsher(state, {
      x: TURRET_X,
      y: 420,
      radius: 14,
      hp: 5_000,
      maxHp: 5_000,
    });

    let callbackInvocations = 0;
    const mockCallbacks = {
      applyDamage: () => {
        callbackInvocations += 1;
      },
    };
    const evs: SimEvent[] = [];

    expect(
      applyCircularExpansionBlast(
        state,
        TURRET_X,
        420,
        -300,
        150,
        0.2,
        0,
        'cinderlet_blast',
        evs,
        mockCallbacks,
      ),
    ).toEqual({ hitCount: 0, anyKilled: false });

    expect(
      applyCircularExpansionBlast(
        state,
        Number.NaN,
        420,
        80,
        150,
        0.2,
        0,
        'cinderlet_blast',
        evs,
        mockCallbacks,
      ),
    ).toEqual({ hitCount: 0, anyKilled: false });

    expect(
      applyCircularExpansionBlast(
        state,
        TURRET_X,
        420,
        Number.POSITIVE_INFINITY,
        150,
        0.2,
        0,
        'cinderlet_blast',
        evs,
        mockCallbacks,
      ),
    ).toEqual({ hitCount: 0, anyKilled: false });

    expect(
      applyCircularExpansionBlast(
        state,
        TURRET_X,
        420,
        80,
        -50,
        0.2,
        0,
        'cinderlet_blast',
        evs,
        mockCallbacks,
      ),
    ).toEqual({ hitCount: 0, anyKilled: false });

    expect(
      applyCircularExpansionBlast(
        state,
        TURRET_X,
        420,
        80,
        Number.NaN,
        0.2,
        0,
        'cinderlet_blast',
        evs,
        mockCallbacks,
      ),
    ).toEqual({ hitCount: 0, anyKilled: false });

    expect(callbackInvocations).toBe(0);
    expect(target.hp).toBe(5_000);
    expect(nearTarget.hp).toBe(5_000);
  });
});

describe('Core Slice AV — JSON round-trip determinism across R161 fixes', () => {
  it('produces bit-identical hashSimState before and after JSON serialization round-trip', () => {
    const runScenario = (roundTripAtMidpoint: boolean): string => {
      const state = createArenaState(161_099, 'ridgebreaker', { pierce: 3 });
      expect(applyUpgradeCard(state, 'ballistics-resonance-crater')).toBe(true);
      expect(applyUpgradeCard(state, 'chassis-thermal-sink-tower')).toBe(true);
      expect(applyUpgradeCard(state, 'tide-gravity-barricade-rig')).toBe(true);

      const anchorY = 250;
      const anchorTarget = injectAsher(state, { x: TURRET_X, y: anchorY, radius: 14 });
      fireSingleShotAndFindHitTick(state, TURRET_X, 80, anchorTarget.id);
      while (state.projectiles.length > 0) {
        stepSim(state, { aimX: TURRET_X, aimY: 80, holdFire: false, throttleTier: 1 });
      }

      injectAsher(state, {
        x: TURRET_X,
        y: anchorY + RESONANCE_ANCHOR_RADIUS_PX + 95,
        radius: 16,
        shield: 5_000,
        maxShield: 5_000,
        shieldBlocksPierce: true,
      });

      const active: SimState = roundTripAtMidpoint
        ? (JSON.parse(JSON.stringify(state)) as SimState)
        : state;

      active.turret.fireCooldown = 0;
      active.turret.heat = 0;
      active.turret.overheated = false;
      stepSim(active, { aimX: TURRET_X, aimY: 80, holdFire: true, throttleTier: 1 });
      for (let t = 0; t < 40; t += 1) {
        stepSim(active, { aimX: TURRET_X, aimY: 80, holdFire: false, throttleTier: 1 });
      }
      return hashSimState(active);
    };

    const directHash = runScenario(false);
    const roundTrippedHash = runScenario(true);
    expect(roundTrippedHash).toBe(directHash);
  });
});
