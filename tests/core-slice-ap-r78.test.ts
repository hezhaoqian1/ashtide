import { describe, expect, it } from 'vitest';
import { CARD_BY_ID, UPGRADE_CARDS } from '../src/data/cards.ts';
import {
  ALL_UPGRADE_CARDS,
  BATCH3A_CARD_BY_ID,
  BATCH3B_CARD_BY_ID,
  BATCH4A1_CARD_BY_ID,
  BATCH4A1_EXPANSION_CARDS,
  BATCH4B1_EXPANSION_CARDS,
  BATCH4B2_CARD_BY_ID,
  BATCH4B2_EXPANSION_CARDS,
  type AnyUpgradeCardDef,
} from '../src/data/cardsExpansion.ts';
import { FIELD_TUNING_BY_ID } from '../src/data/tunings.ts';
import { TURRET_BY_ID, TURRETS } from '../src/data/turrets.ts';
import type { TurretId } from '../src/data/types.ts';
import {
  DEFAULT_ASHER_SPEC,
  ROAD_TO_WORLD_SCALE,
  TICK_RATE,
  TURRET_X,
  TURRET_Y,
  applyFieldTuning,
  applyUpgradeCard,
  createSimState,
  hashSimState,
  stepSim,
  turretDefToCreateSimOptions,
  type Asher,
  type SimEvent,
  type SimState,
  type TideConfig,
  type TurretSpec,
} from '../src/sim/index.ts';

type HitEvent = Extract<SimEvent, { type: 'hit' }>;
type ShatterConeEvent = Extract<SimEvent, { type: 'shatter_breach_cone' }>;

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

const SHATTER_EFF = getEffect(
  BATCH4A1_CARD_BY_ID['ballistics-shatter-breach-charge']!,
  'shatter_breach_charge',
);
const SHRED_RES_EFF = getEffect(
  BATCH3B_CARD_BY_ID['ballistics-shred-resonance']!,
  'shred_resonance_arc',
);
const OVERKILL_EFF = getEffect(
  ALL_UPGRADE_CARDS.find((c) => c.id === 'ballistics-overkill-concussion')!,
  'overkill_concussion_blast',
);
const SHOULDER_EFF = getEffect(
  ALL_UPGRADE_CARDS.find((c) => c.id === 'chassis-shoulder-autocannon')!,
  'shoulder_autocannon_pair',
);
const THERMAL_SINK_EFF = getEffect(
  BATCH4B2_CARD_BY_ID['chassis-thermal-sink-tower']!,
  'thermal_sink_tower_deploy',
);
const TERMINAL_EFF = getEffect(
  BATCH3A_CARD_BY_ID['ballistics-terminal-execution']!,
  'terminal_pierce_execution',
);
const SLAG_PLATE_EFF = getEffect(
  BATCH4A1_CARD_BY_ID['survival-slag-plate-converter']!,
  'slag_plate_converter',
);
const ABLATIVE_EFF = getEffect(
  CARD_BY_ID['survival-ablative-plates']!,
  'regenerating_aegis_plate',
);
const BULKHEAD_EFF = getEffect(
  BATCH3B_CARD_BY_ID['survival-emergency-bulkhead']!,
  'emergency_bulkhead_last_stand',
);
const SALVAGE_EFF = getEffect(
  CARD_BY_ID['tide-armor-salvage-bounty']!,
  'armor_break_salvage_surge',
);
const BULKHEAD_BRACE_TUNING = FIELD_TUNING_BY_ID['tuning-bulkhead-brace']!;

function makeEmptyTideProvider(): (tide: number) => TideConfig {
  return (tide: number) => ({
    tide,
    name: `Slice AP Arena ${tide}`,
    isBossTide: false,
    intermissionTicks: 0,
    groups: [],
  });
}

function createArenaState(
  seed: number,
  turretId: TurretId,
  specOverrides: Partial<TurretSpec> = {},
  tide = 5,
): SimState {
  const turretDef = TURRET_BY_ID[turretId]!;
  const adapted = turretDefToCreateSimOptions(turretDef);
  const state = createSimState(seed, {
    ...adapted,
    turretSpec: {
      ...adapted.turretSpec,
      spreadRad: 0,
      heatSpreadRad: 0,
      critChance: 0,
      knockback: 0,
      ...specOverrides,
    },
    tideProvider: makeEmptyTideProvider(),
    upgradeCards: UPGRADE_CARDS,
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
  state.turret.heat = 0;
  state.turret.overheated = false;
  state.turret.fireCooldown = 0;
  return state;
}

function injectAsher(state: SimState, overrides: Partial<Asher>): Asher {
  const id = state.nextEntityId;
  state.nextEntityId += 1;
  const maxHp = overrides.maxHp ?? overrides.hp ?? 1000;
  const maxShield = overrides.maxShield ?? overrides.shield ?? 0;
  const asher: Asher = {
    id,
    kind: overrides.kind ?? DEFAULT_ASHER_SPEC.id,
    name: overrides.name ?? 'R78Target',
    archetype: overrides.archetype ?? 'crawler',
    x: overrides.x ?? TURRET_X,
    y: overrides.y ?? 420,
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
    contactDamage: overrides.contactDamage ?? 10,
    reward: overrides.reward ?? 10,
    isBoss: overrides.isBoss ?? false,
    ...(overrides.entranceComplete !== undefined ? { entranceComplete: overrides.entranceComplete } : {}),
    formIndex: overrides.formIndex ?? 0,
    hitFlashMs: 0,
    kbResist: overrides.kbResist ?? 0,
    ...(overrides.shieldBlocksPierce !== undefined
      ? { shieldBlocksPierce: overrides.shieldBlocksPierce }
      : {}),
    ...(overrides.shieldDamageReduction !== undefined
      ? { shieldDamageReduction: overrides.shieldDamageReduction }
      : {}),
  };
  state.ashers.push(asher);
  return asher;
}

function pointBehindAlongTurretRay(
  originX: number,
  originY: number,
  distPx: number,
): { readonly x: number; readonly y: number } {
  const dx = originX - TURRET_X;
  const dy = originY - TURRET_Y;
  const len = Math.hypot(dx, dy);
  const ux = len > 1e-6 ? dx / len : 0;
  const uy = len > 1e-6 ? dy / len : -1;
  return { x: originX + ux * distPx, y: originY + uy * distPx };
}

function fireAndDrain(
  state: SimState,
  aimX: number,
  aimY: number,
  maxTicks = 120,
  throttleTier: 0 | 1 | 2 | 3 = 1,
): SimEvent[] {
  const events: SimEvent[] = [];
  state.turret.fireCooldown = 0;
  events.push(...stepSim(state, { aimX, aimY, holdFire: true, throttleTier }));
  for (let t = 0; t < maxTicks; t += 1) {
    if (state.projectiles.length === 0) break;
    events.push(...stepSim(state, { aimX, aimY, holdFire: false, throttleTier }));
  }
  return events;
}

function getCones(events: readonly SimEvent[]): ShatterConeEvent[] {
  return events.filter((e): e is ShatterConeEvent => e.type === 'shatter_breach_cone');
}

function getHits(events: readonly SimEvent[]): HitEvent[] {
  return events.filter((e): e is HitEvent => e.type === 'hit');
}

describe('Core Slice AP (R78-1 [P1]) — #40 shatter_breach_charge fires on expansion FX & #55 shoulder cannon without recursion', () => {
  it('R78-1a: #46 shred_resonance_arc breaking a nearby enemy shield triggers #40 shatter_breach_cone (alongside #17 salvage)', () => {
    const state = createArenaState(78101, 'ridgebreaker', {
      damage: 120,
      pierce: 0,
      projectileSpeed: 20_000,
    });
    expect(applyUpgradeCard(state, 'ballistics-shatter-breach-charge', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(state, 'ballistics-shred-resonance', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(state, 'tide-armor-salvage-bounty', FULL_POOL)).toBe(true);
    state.cardMods.baseArmorShred = SHRED_RES_EFF.shredPerArc;
    state.hp = Math.max(1, state.maxHp - 20);
    const hpBefore = state.hp;

    const arcReachPx = SHRED_RES_EFF.arcRadiusRoadUnits * ROAD_TO_WORLD_SCALE;
    const coneLenPx = SHATTER_EFF.coneLengthRoadUnits * ROAD_TO_WORLD_SCALE;

    // Anchor absorbs main shot without breaking its own shield; #46 arc breaks arcTarget's thin shield!
    const anchor = injectAsher(state, {
      x: TURRET_X - 40,
      y: 460,
      hp: 2000,
      maxHp: 2000,
      shield: 500,
      maxShield: 500,
    });
    const arcTarget = injectAsher(state, {
      x: anchor.x + Math.min(80, arcReachPx * 0.5),
      y: anchor.y,
      hp: 2000,
      maxHp: 2000,
      shield: 4,
      maxShield: 100,
    });
    const behindPos = pointBehindAlongTurretRay(arcTarget.x, arcTarget.y, coneLenPx * 0.45);
    const behindArc = injectAsher(state, {
      x: behindPos.x,
      y: behindPos.y,
      hp: 1000,
      maxHp: 1000,
      kbResist: 0,
    });
    const behindYBefore = behindArc.y;

    const events = fireAndDrain(state, anchor.x, anchor.y, 20);
    const cones = getCones(events);
    const expectedConeDmg = Math.min(
      SHATTER_EFF.maxDamageCap,
      arcTarget.maxShield * SHATTER_EFF.shieldDamageRatio,
    );

    expect(anchor.shield, 'anchor shield stayed intact so ONLY #46 arc caused the break').toBeGreaterThan(0);
    expect(arcTarget.shield, '#46 arc broke arcTarget shield').toBe(0);
    expect(state.hp - hpBefore, '#17 salvage healed on #46 break').toBeCloseTo(SALVAGE_EFF.hullHealOnBreak, 2);
    expect(cones.length, '#40 shatter_breach_cone must fire on #46 shield break').toBe(1);
    expect(cones[0]!.targetId).toBe(arcTarget.id);
    expect(cones[0]!.damage).toBeCloseTo(expectedConeDmg, 2);
    expect(cones[0]!.hitCount).toBe(1);
    expect(behindArc.hp).toBeCloseTo(1000 - expectedConeDmg, 2);
    expect(behindArc.y, '#40 knockback displaced target behind arcTarget').toBeLessThan(behindYBefore);
  });

  it('R78-1b: #35 overkill_concussion_blast breaking a shield triggers #40 shatter_breach_cone', () => {
    const state = createArenaState(78102, 'ridgebreaker', {
      damage: 140,
      pierce: 0,
      projectileSpeed: 20_000,
    });
    expect(applyUpgradeCard(state, 'ballistics-shatter-breach-charge', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(state, 'ballistics-overkill-concussion', FULL_POOL)).toBe(true);

    const overkillRadiusPx = OVERKILL_EFF.radiusRoadUnits * ROAD_TO_WORLD_SCALE;
    const coneLenPx = SHATTER_EFF.coneLengthRoadUnits * ROAD_TO_WORLD_SCALE;

    const front = injectAsher(state, {
      x: TURRET_X,
      y: 480,
      hp: 10,
      maxHp: 10,
      shield: 0,
      maxShield: 0,
    });
    const mid = injectAsher(state, {
      x: TURRET_X,
      y: front.y - Math.min(35, overkillRadiusPx * 0.5),
      hp: 2000,
      maxHp: 2000,
      shield: 5,
      maxShield: 100,
    });
    const behindMid = injectAsher(state, {
      x: TURRET_X,
      y: mid.y - coneLenPx * 0.5,
      hp: 1000,
      maxHp: 1000,
    });

    const events = fireAndDrain(state, front.x, front.y, 20);
    const cones = getCones(events);
    const expectedConeDmg = Math.min(
      SHATTER_EFF.maxDamageCap,
      mid.maxShield * SHATTER_EFF.shieldDamageRatio,
    );

    expect(events.some((e) => e.type === 'overkill_blast'), 'precondition: #35 fired').toBe(true);
    expect(mid.shield, '#35 overkill blast broke mid shield').toBe(0);
    expect(cones.length, '#40 shatter_breach_cone must fire on #35 shield break').toBe(1);
    expect(cones[0]!.targetId).toBe(mid.id);
    expect(behindMid.hp).toBeCloseTo(1000 - expectedConeDmg, 2);
  });

  it('R78-1c: #55 shoulder_autocannon breaking a shield triggers #40 shatter_breach_cone and compacts cone kills', () => {
    const state = createArenaState(78103, 'ridgebreaker', {
      damage: 100,
      pierce: 0,
    });
    expect(applyUpgradeCard(state, 'ballistics-shatter-breach-charge', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(state, 'chassis-shoulder-autocannon', FULL_POOL)).toBe(true);
    expect(SHOULDER_EFF.tideStartAmmoCharges).toBeGreaterThan(0);

    const coneLenPx = SHATTER_EFF.coneLengthRoadUnits * ROAD_TO_WORLD_SCALE;
    // Place within shoulder autocannon cover range (<= turretRangeRoadUnits from defense line)
    const front = injectAsher(state, {
      x: TURRET_X,
      y: 560,
      hp: 2000,
      maxHp: 2000,
      shield: Math.max(1, SHOULDER_EFF.turretDamage * 0.4),
      maxShield: 100,
    });
    const fragileBehind = injectAsher(state, {
      x: TURRET_X,
      y: front.y - coneLenPx * 0.5,
      hp: 20,
      maxHp: 20,
    });

    // Main turret holds cease-fire on tier 0 so ONLY #55 shoulder autocannons shoot!
    const allEvents: SimEvent[] = [];
    for (let t = 0; t < 60; t += 1) {
      allEvents.push(...stepSim(state, { aimX: TURRET_X, aimY: 400, holdFire: false, throttleTier: 0 }));
      if (front.shield <= 0) break;
    }

    const cones = getCones(allEvents);
    expect(front.shield, '#55 shoulder autocannon broke front shield').toBe(0);
    expect(front.hp, 'front survived #55 shot').toBeGreaterThan(0);
    expect(cones.length, '#40 shatter_breach_cone must fire on #55 shield break').toBe(1);
    expect(cones[0]!.targetId).toBe(front.id);
    expect(fragileBehind.hp).toBe(0);
    expect(
      state.ashers.some((a) => a.id === fragileBehind.id),
      'cone kill during #55 sweep must be compacted immediately',
    ).toBe(false);
    expect(state.ashers.every((a) => a.hp > 0)).toBe(true);
  });

  it('R78-1d: #58 thermal_sink_tower aura breaking a shield triggers #40 shatter_breach_cone and compacts cone kills when primary target survives', () => {
    const state = createArenaState(78104, 'ridgebreaker', {
      damage: 100,
      pierce: 0,
    });
    expect(applyUpgradeCard(state, 'ballistics-shatter-breach-charge', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(state, 'chassis-thermal-sink-tower', FULL_POOL)).toBe(true);

    const deployDistPx = THERMAL_SINK_EFF.deployDistanceRoadUnits * ROAD_TO_WORLD_SCALE;
    const coneLenPx = SHATTER_EFF.coneLengthRoadUnits * ROAD_TO_WORLD_SCALE;
    const towerY = TURRET_Y - deployDistPx;

    // Keep combat active with a far side dummy while deploying #58 tower
    const sideAnchor = injectAsher(state, { x: 80, y: 120, hp: 5000, maxHp: 5000, kbResist: 1 });
    // Trigger #58 tower deployment by raising heat above heatThresholdRatio while aiming straight up
    state.turret.heat = state.turret.spec.maxHeat * (THERMAL_SINK_EFF.heatThresholdRatio + 0.05);
    stepSim(state, { aimX: TURRET_X, aimY: towerY, holdFire: false, throttleTier: 1 });
    const tower = state.deployables?.find((d) => d.kind === 'thermal_sink_tower');
    expect(tower, 'precondition: #58 thermal sink tower deployed').toBeDefined();
    expect(sideAnchor.hp).toBe(5000);

    // Place a shielded target inside tower aura (survives aura pulse, thin shield breaks)
    // and a fragile target behind it along turret->target ray (killed by #40 cone!).
    const auraTarget = injectAsher(state, {
      x: tower!.x,
      y: tower!.y,
      hp: 2000,
      maxHp: 2000,
      shield: 1,
      maxShield: 100,
    });
    const behindPos = pointBehindAlongTurretRay(auraTarget.x, auraTarget.y, coneLenPx * 0.45);
    const fragileBehind = injectAsher(state, {
      x: behindPos.x,
      y: behindPos.y,
      hp: 20,
      maxHp: 20,
    });

    const allEvents: SimEvent[] = [];
    for (let t = 0; t < 40; t += 1) {
      allEvents.push(...stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false, throttleTier: 1 }));
      if (auraTarget.shield <= 0) break;
    }

    const cones = getCones(allEvents);
    expect(auraTarget.shield, '#58 aura broke auraTarget shield').toBe(0);
    expect(auraTarget.hp, 'auraTarget survived aura tick').toBeGreaterThan(0);
    expect(cones.length, '#40 shatter_breach_cone must fire on #58 aura shield break').toBe(1);
    expect(cones[0]!.targetId).toBe(auraTarget.id);
    expect(fragileBehind.hp).toBe(0);
    expect(
      state.ashers.some((a) => a.id === fragileBehind.id),
      'cone kill triggered during deployable tick must be compacted immediately out of state.ashers',
    ).toBe(false);
    expect(state.ashers.every((a) => a.hp > 0)).toBe(true);
  });

  it('R78-1e: anti-infinite-recursion guard blocks #40 cone from chaining a 2nd #40 cone even when triggered by expansion FX', () => {
    const state = createArenaState(78105, 'ridgebreaker', {
      damage: 100,
      pierce: 0,
    });
    expect(applyUpgradeCard(state, 'ballistics-shatter-breach-charge', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(state, 'chassis-shoulder-autocannon', FULL_POOL)).toBe(true);

    const coneLenPx = SHATTER_EFF.coneLengthRoadUnits * ROAD_TO_WORLD_SCALE;
    const stepPx = coneLenPx * 0.45;

    // Chain A -> B -> C along the same ray; #55 breaks A's shield -> #40 cone breaks B's shield -> C MUST stay untouched!
    const targetA = injectAsher(state, {
      x: TURRET_X,
      y: 560,
      hp: 2000,
      maxHp: 2000,
      shield: Math.max(1, SHOULDER_EFF.turretDamage * 0.4),
      maxShield: 100,
    });
    const targetB = injectAsher(state, {
      x: TURRET_X,
      y: targetA.y - stepPx,
      hp: 2000,
      maxHp: 2000,
      shield: 5,
      maxShield: 100,
    });
    const targetC = injectAsher(state, {
      x: TURRET_X,
      y: targetB.y - coneLenPx * 0.75,
      hp: 2000,
      maxHp: 2000,
      shield: 100,
      maxShield: 100,
    });

    const allEvents: SimEvent[] = [];
    for (let t = 0; t < 60; t += 1) {
      allEvents.push(...stepSim(state, { aimX: TURRET_X, aimY: 400, holdFire: false, throttleTier: 0 }));
      if (targetA.shield <= 0) break;
    }

    const cones = getCones(allEvents);
    expect(targetA.shield).toBe(0);
    expect(targetB.shield, '#40 cone from A broke B shield').toBe(0);
    expect(cones.length, 'exactly ONE #40 cone fires (zero recursion from B)').toBe(1);
    expect(cones[0]!.targetId).toBe(targetA.id);
    expect(targetC.shield, 'targetC behind B was never hit by a recursive cone').toBe(100);
    expect(targetC.hp).toBe(2000);
  });
});

describe('Core Slice AP (R78-3 [P1]) — #33 terminal_execution on tidereel prevents free 2nd non-refund crit on return leg', () => {
  const tidereelDef = TURRET_BY_ID.tidereel!;
  const returnMult = tidereelDef.stats.returnDamageMult!;
  const termMult = TERMINAL_EFF.terminalDamageMultiplier;
  const maxStartPierce = TERMINAL_EFF.maxStartingPierceLeft ?? 2;

  function stepBladeToReturnPhase(state: SimState, aimX: number, aimY: number): void {
    for (let t = 0; t < 180; t += 1) {
      stepSim(state, { aimX, aimY, holdFire: false, throttleTier: 1 });
      if (state.projectiles[0]?.bladePhase === 'return') {
        // Step 1 tick on return so retProj.vx / retProj.vy reflect the live return heading
        stepSim(state, { aimX, aimY, holdFire: false, throttleTier: 1 });
        return;
      }
    }
    throw new Error('tidereel blade did not enter return phase within 180 ticks');
  }

  function placeTargetsAlongReturnHeading(
    state: SimState,
    count: number,
    hpPerTarget: number | readonly number[],
    startOffset = 22,
    spacing = 24,
  ): Asher[] {
    const proj = state.projectiles[0]!;
    const vLen = Math.hypot(proj.vx, proj.vy);
    const ux = proj.vx / vLen;
    const uy = proj.vy / vLen;
    const created: Asher[] = [];
    for (let i = 0; i < count; i += 1) {
      const hp = Array.isArray(hpPerTarget) ? hpPerTarget[i]! : (hpPerTarget as number);
      const dist = startOffset + i * spacing;
      created.push(
        injectAsher(state, {
          x: proj.x + ux * dist,
          y: proj.y + uy * dist,
          hp,
          maxHp: hp,
          radius: 16,
          kbResist: 1,
        }),
      );
    }
    return created;
  }

  it('R78-3a: outbound non-refund #33 terminal execution blocks free 2nd terminal crit on return leg while keeping normal return hits & piercing', () => {
    const baseDmg = 100;
    const critMult = tidereelDef.stats.critMultiplier;
    const state = createArenaState(78301, 'tidereel', {
      damage: baseDmg,
      critChance: 0,
      critMultiplier: critMult,
      pierce: maxStartPierce + 2,
      knockback: 0,
      spreadRad: 0,
      heatSpreadRad: 0,
    });
    expect(applyUpgradeCard(state, 'ballistics-terminal-execution', FULL_POOL)).toBe(true);

    const hitsPerLeg = maxStartPierce + 1;
    const outTargets: Asher[] = [];
    for (let i = 0; i < hitsPerLeg; i += 1) {
      outTargets.push(
        injectAsher(state, {
          x: TURRET_X,
          y: 660 - i * 44,
          hp: 10_000,
          maxHp: 10_000,
          kbResist: 1,
        }),
      );
    }

    const outEvents: SimEvent[] = [];
    state.turret.fireCooldown = 0;
    outEvents.push(...stepSim(state, { aimX: TURRET_X, aimY: 360, holdFire: true, throttleTier: 1 }));
    while (state.projectiles[0] && state.projectiles[0].bladePhase !== 'return') {
      outEvents.push(...stepSim(state, { aimX: TURRET_X, aimY: 360, holdFire: false, throttleTier: 1 }));
    }
    // Advance 1 tick into return so vx/vy are populated
    outEvents.push(...stepSim(state, { aimX: TURRET_X, aimY: 360, holdFire: false, throttleTier: 1 }));

    const outHits = getHits(outEvents);
    expect(outHits.length).toBe(hitsPerLeg);
    for (let i = 0; i < hitsPerLeg - 1; i += 1) {
      expect(outHits[i]!.isCrit).toBe(false);
      expect(outHits[i]!.damage).toBeCloseTo(baseDmg, 1);
    }
    expect(outHits[hitsPerLeg - 1]!.isCrit, 'outbound terminal hit MUST crit').toBe(true);
    expect(outHits[hitsPerLeg - 1]!.damage).toBeCloseTo(baseDmg * termMult * critMult, 1);

    // Clear outbound targets and place hitsPerLeg + 1 targets along the return trajectory
    // (3rd return target has low HP so if it wrongly triggered terminal execution it would also refund!)
    state.ashers.length = 0;
    const retTargets = placeTargetsAlongReturnHeading(state, hitsPerLeg + 1, [10_000, 10_000, 50, 10_000]);

    const retEvents: SimEvent[] = [];
    for (let t = 0; t < 80 && state.projectiles.length > 0; t += 1) {
      retEvents.push(...stepSim(state, { aimX: TURRET_X, aimY: 360, holdFire: false, throttleTier: 1 }));
    }

    const retHits = getHits(retEvents);
    expect(retHits.length, 'return leg still pierces all normal blade hits without #33 refund').toBe(hitsPerLeg);
    for (let i = 0; i < hitsPerLeg; i += 1) {
      expect(retHits[i]!.isCrit, `return hit ${i + 1} MUST NOT trigger a 2nd free non-refund #33 terminal crit`).toBe(false);
      expect(retHits[i]!.damage, `return hit ${i + 1} deals normal returnDamageMult`).toBeCloseTo(
        baseDmg * returnMult,
        1,
      );
    }
    expect(retTargets[hitsPerLeg]!.hp, 'no phantom #33 kill-refund on return target 3 kill').toBe(10_000);
  });

  it('R78-3b: outbound misses all targets (0 outbound terminals) -> return leg STILL fires the 1 non-refund #33 terminal crit and chains kill-refund', () => {
    const baseDmg = 100;
    const critMult = tidereelDef.stats.critMultiplier;
    const state = createArenaState(78302, 'tidereel', {
      damage: baseDmg,
      critChance: 0,
      critMultiplier: critMult,
      pierce: maxStartPierce + 2,
      knockback: 0,
      spreadRad: 0,
      heatSpreadRad: 0,
    });
    expect(applyUpgradeCard(state, 'ballistics-terminal-execution', FULL_POOL)).toBe(true);

    // Keep combat active with a far off-path anchor so outbound & hover consume 0 terminal executions
    injectAsher(state, { x: 80, y: 120, hp: 10_000, maxHp: 10_000, kbResist: 1 });
    state.turret.fireCooldown = 0;
    stepSim(state, { aimX: TURRET_X, aimY: 360, holdFire: true, throttleTier: 1 });
    stepBladeToReturnPhase(state, TURRET_X, 360);

    // Place 5 targets on return: hits 1-2 normal, hit 3 kills & refunds +killPierceRefund, hit 4 normal, hit 5 terminal!
    const retTargets = placeTargetsAlongReturnHeading(
      state,
      maxStartPierce + 1 + TERMINAL_EFF.killPierceRefund,
      [10_000, 10_000, 50, 10_000, 10_000],
      14,
      16,
    );
    const retEvents: SimEvent[] = [];
    for (let t = 0; t < 80 && state.projectiles.length > 0; t += 1) {
      retEvents.push(...stepSim(state, { aimX: TURRET_X, aimY: 360, holdFire: false, throttleTier: 1 }));
    }

    const retHits = getHits(retEvents);
    expect(retHits.length).toBe(retTargets.length);
    expect(retHits[0]!.isCrit).toBe(false);
    expect(retHits[1]!.isCrit).toBe(false);
    expect(retHits[2]!.isCrit, 'return leg gets the blade initial #33 terminal crit').toBe(true);
    expect(retHits[2]!.damage).toBeCloseTo(baseDmg * returnMult * termMult * critMult, 1);
    expect(retHits[3]!.isCrit).toBe(false);
    expect(retHits[4]!.isCrit, 'earned kill-refund enables refunded terminal crit on return').toBe(true);
  });

  it('R78-3c: outbound terminal kill earns refund — spent refund blocks return terminal, while unspent earned refund carries cleanly to return', () => {
    const baseDmg = 100;
    const critMult = tidereelDef.stats.critMultiplier;

    // Subcase 1: Outbound Terminal #1 KILLS (refund #1) -> Outbound Terminal #2 SURVIVES (refund #1 SPENT!) -> Return gets 0 terminal crits!
    const sSpent = createArenaState(78303, 'tidereel', {
      damage: baseDmg,
      critChance: 0,
      critMultiplier: critMult,
      pierce: maxStartPierce + 2,
      knockback: 0,
      spreadRad: 0,
      heatSpreadRad: 0,
    });
    expect(applyUpgradeCard(sSpent, 'ballistics-terminal-execution', FULL_POOL)).toBe(true);
    // 5 outbound targets: #3 dies (earns refund #1), #5 survives (spends refund #1)
    const outHps = [10_000, 10_000, 50, 10_000, 10_000];
    for (let i = 0; i < outHps.length; i += 1) {
      injectAsher(sSpent, { x: TURRET_X, y: 690 - i * 38, hp: outHps[i]!, maxHp: outHps[i]!, kbResist: 1 });
    }
    const spentOutEvs: SimEvent[] = [];
    sSpent.turret.fireCooldown = 0;
    spentOutEvs.push(...stepSim(sSpent, { aimX: TURRET_X, aimY: 360, holdFire: true, throttleTier: 1 }));
    while (sSpent.projectiles[0] && sSpent.projectiles[0].bladePhase !== 'return') {
      spentOutEvs.push(...stepSim(sSpent, { aimX: TURRET_X, aimY: 360, holdFire: false, throttleTier: 1 }));
    }
    spentOutEvs.push(...stepSim(sSpent, { aimX: TURRET_X, aimY: 360, holdFire: false, throttleTier: 1 }));
    const spentOutHits = getHits(spentOutEvs);
    expect(spentOutHits.map((h) => h.isCrit)).toEqual([false, false, true, false, true]);

    sSpent.ashers.length = 0;
    placeTargetsAlongReturnHeading(sSpent, maxStartPierce + 1, 10_000, 20, 22);
    const spentRetEvs: SimEvent[] = [];
    for (let t = 0; t < 80 && sSpent.projectiles.length > 0; t += 1) {
      spentRetEvs.push(...stepSim(sSpent, { aimX: TURRET_X, aimY: 360, holdFire: false, throttleTier: 1 }));
    }
    const spentRetHits = getHits(spentRetEvs);
    expect(spentRetHits.length).toBe(maxStartPierce + 1);
    expect(spentRetHits.every((h) => h.isCrit === false), 'spent outbound refund must NOT grant free return terminal crit').toBe(true);

    // Subcase 2: Outbound Terminal #1 KILLS (refund #1) and NO further targets on outbound -> earned refund #1 fires on return!
    const sCarried = createArenaState(78304, 'tidereel', {
      damage: baseDmg,
      critChance: 0,
      critMultiplier: critMult,
      pierce: maxStartPierce + 2,
      knockback: 0,
      spreadRad: 0,
      heatSpreadRad: 0,
    });
    expect(applyUpgradeCard(sCarried, 'ballistics-terminal-execution', FULL_POOL)).toBe(true);
    const carryOutHps = [10_000, 10_000, 50];
    for (let i = 0; i < carryOutHps.length; i += 1) {
      injectAsher(sCarried, { x: TURRET_X, y: 690 - i * 38, hp: carryOutHps[i]!, maxHp: carryOutHps[i]!, kbResist: 1 });
    }
    sCarried.turret.fireCooldown = 0;
    stepSim(sCarried, { aimX: TURRET_X, aimY: 360, holdFire: true, throttleTier: 1 });
    stepBladeToReturnPhase(sCarried, TURRET_X, 360);

    sCarried.ashers.length = 0;
    placeTargetsAlongReturnHeading(sCarried, maxStartPierce + 1, 10_000, 20, 22);
    const carriedRetEvs: SimEvent[] = [];
    for (let t = 0; t < 80 && sCarried.projectiles.length > 0; t += 1) {
      carriedRetEvs.push(...stepSim(sCarried, { aimX: TURRET_X, aimY: 360, holdFire: false, throttleTier: 1 }));
    }
    const carriedRetHits = getHits(carriedRetEvs);
    expect(carriedRetHits.length).toBe(maxStartPierce + 1);
    expect(carriedRetHits.map((h) => h.isCrit)).toEqual([false, false, true]);
  });

  it('R78-3d: hover-phase non-refund terminal execution also prevents free return terminal crit, and mid-flight JSON round-trip stays bit-identical', () => {
    const baseDmg = 100;
    const critMult = tidereelDef.stats.critMultiplier;

    const runScenario = (roundTripTick: number): { readonly hash: string; readonly retCrits: readonly boolean[] } => {
      const state = createArenaState(78305, 'tidereel', {
        damage: baseDmg,
        critChance: 0,
        critMultiplier: critMult,
        pierce: maxStartPierce + 2,
        knockback: 0,
        spreadRad: 0,
        heatSpreadRad: 0,
      });
      expect(applyUpgradeCard(state, 'ballistics-terminal-execution', FULL_POOL)).toBe(true);
      // 2 outbound targets + 1 target sitting at apex (y=420) hit during hover!
      injectAsher(state, { x: TURRET_X, y: 640, hp: 10_000, maxHp: 10_000, kbResist: 1 });
      injectAsher(state, { x: TURRET_X, y: 560, hp: 10_000, maxHp: 10_000, kbResist: 1 });
      injectAsher(state, { x: TURRET_X + 18, y: 420, hp: 10_000, maxHp: 10_000, kbResist: 1 });

      let cur = state;
      let spawnedReturnTargets = false;
      const retCrits: boolean[] = [];
      cur.turret.fireCooldown = 0;
      for (let t = 0; t < 160; t += 1) {
        if (t === roundTripTick) {
          cur = JSON.parse(JSON.stringify(cur)) as SimState;
        }
        const evs = stepSim(cur, { aimX: TURRET_X, aimY: 420, holdFire: t === 0, throttleTier: 1 });
        if (spawnedReturnTargets) {
          for (const h of getHits(evs)) retCrits.push(h.isCrit);
        }
        if (!spawnedReturnTargets && cur.projectiles[0]?.bladePhase === 'return') {
          // Clear apex/outbound targets BEFORE advancing the first return tick so return pierceLeft starts fresh!
          cur.ashers.length = 0;
          injectAsher(cur, { x: 80, y: 120, hp: 10_000, maxHp: 10_000, kbResist: 1 });
          stepSim(cur, { aimX: TURRET_X, aimY: 420, holdFire: false, throttleTier: 1 });
          placeTargetsAlongReturnHeading(cur, maxStartPierce + 1, 10_000, 14, 16);
          spawnedReturnTargets = true;
        }
        if (spawnedReturnTargets && cur.projectiles.length === 0) break;
      }
      return { hash: hashSimState(cur), retCrits };
    };

    const direct = runScenario(-1);
    const roundTripped = runScenario(25);
    expect(direct.retCrits.length).toBe(maxStartPierce + 1);
    expect(direct.retCrits.every((c) => c === false), 'hover non-refund terminal blocks free return terminal crit').toBe(true);
    expect(roundTripped.retCrits).toEqual(direct.retCrits);
    expect(roundTripped.hash).toBe(direct.hash);
  });

  it('R78-3e: non-tidereel linear turrets (ridgebreaker) keep exact #33 terminal cadence & kill-refund contract', () => {
    const baseDmg = 100;
    const critMult = TURRET_BY_ID.ridgebreaker!.stats.critMultiplier;
    const state = createArenaState(78306, 'ridgebreaker', {
      damage: baseDmg,
      critChance: 0,
      critMultiplier: critMult,
      pierce: maxStartPierce + 3,
      knockback: 0,
    });
    expect(applyUpgradeCard(state, 'ballistics-terminal-execution', FULL_POOL)).toBe(true);

    const expectedTotalHits =
      maxStartPierce + 1 + TERMINAL_EFF.maxRefundsPerProjectile * TERMINAL_EFF.killPierceRefund;
    for (let i = 0; i < expectedTotalHits + 2; i += 1) {
      injectAsher(state, { x: TURRET_X, y: 700 - i * 44, hp: 50, maxHp: 50, kbResist: 1 });
    }
    const hits = getHits(fireAndDrain(state, TURRET_X, 120, 80));
    expect(hits.length).toBe(expectedTotalHits);
    expect(hits.filter((h) => h.isCrit).length).toBe(1 + TERMINAL_EFF.maxRefundsPerProjectile);
  });
});

describe('Core Slice AP (R78-4 [P2]) — #51 survival-slag-plate-converter pick-order commutativity & live ventBarrierMax sync', () => {
  const capRatio = SLAG_PLATE_EFF.barrierCapMaxHpRatio;

  it('R78-4a: #51 -> #13 vs #13 -> #51 produce identical maxHp and cardMods.ventBarrierMax across all 6 turrets', () => {
    for (const turretDef of TURRETS) {
      const sA = createArenaState(78401, turretDef.id);
      const sB = createArenaState(78401, turretDef.id);

      expect(applyUpgradeCard(sA, 'survival-slag-plate-converter', FULL_POOL)).toBe(true);
      expect(applyUpgradeCard(sA, 'survival-ablative-plates', FULL_POOL)).toBe(true);

      expect(applyUpgradeCard(sB, 'survival-ablative-plates', FULL_POOL)).toBe(true);
      expect(applyUpgradeCard(sB, 'survival-slag-plate-converter', FULL_POOL)).toBe(true);

      const expectedMaxHp = Math.max(1, Math.round(turretDef.hull.maxHp * ABLATIVE_EFF.maxHpMultiplier));
      const expectedCap = Math.max(1, Math.round(expectedMaxHp * capRatio));

      expect(sA.maxHp, `${turretDef.id} maxHp parity`).toBe(expectedMaxHp);
      expect(sB.maxHp, `${turretDef.id} maxHp parity`).toBe(expectedMaxHp);
      expect(sA.cardMods.ventBarrierMax, `${turretDef.id} #51->#13 ventBarrierMax matches live slagCap`).toBe(expectedCap);
      expect(sB.cardMods.ventBarrierMax, `${turretDef.id} #13->#51 ventBarrierMax matches live slagCap`).toBe(expectedCap);
    }
  });

  it('R78-4b: #51 -> #50 -> #13 vs #50 -> #13 -> #51 (and #51 -> #13 -> #50 vs #13 -> #50 -> #51) have zero phantom HUD barrier cap', () => {
    for (const turretId of ['mawbore', 'ridgebreaker', 'tidereel'] as const) {
      const s51First = createArenaState(78402, turretId);
      const s51Last = createArenaState(78402, turretId);

      expect(applyUpgradeCard(s51First, 'survival-slag-plate-converter', FULL_POOL)).toBe(true);
      expect(applyUpgradeCard(s51First, 'survival-emergency-bulkhead', FULL_POOL)).toBe(true);
      expect(applyUpgradeCard(s51First, 'survival-ablative-plates', FULL_POOL)).toBe(true);

      expect(applyUpgradeCard(s51Last, 'survival-emergency-bulkhead', FULL_POOL)).toBe(true);
      expect(applyUpgradeCard(s51Last, 'survival-ablative-plates', FULL_POOL)).toBe(true);
      expect(applyUpgradeCard(s51Last, 'survival-slag-plate-converter', FULL_POOL)).toBe(true);

      const expectedCap = Math.max(1, Math.round(s51Last.maxHp * capRatio));
      expect(s51First.maxHp).toBe(s51Last.maxHp);
      expect(s51First.cardMods.ventBarrierMax).toBe(expectedCap);
      expect(s51Last.cardMods.ventBarrierMax).toBe(expectedCap);

      // Reverse #13/#50 pair order too: #51 -> #13 -> #50 vs #13 -> #50 -> #51
      const sAltFirst = createArenaState(78403, turretId);
      const sAltLast = createArenaState(78403, turretId);
      expect(applyUpgradeCard(sAltFirst, 'survival-slag-plate-converter', FULL_POOL)).toBe(true);
      expect(applyUpgradeCard(sAltFirst, 'survival-ablative-plates', FULL_POOL)).toBe(true);
      expect(applyUpgradeCard(sAltFirst, 'survival-emergency-bulkhead', FULL_POOL)).toBe(true);

      expect(applyUpgradeCard(sAltLast, 'survival-ablative-plates', FULL_POOL)).toBe(true);
      expect(applyUpgradeCard(sAltLast, 'survival-emergency-bulkhead', FULL_POOL)).toBe(true);
      expect(applyUpgradeCard(sAltLast, 'survival-slag-plate-converter', FULL_POOL)).toBe(true);

      const expectedAltCap = Math.max(1, Math.round(sAltLast.maxHp * capRatio));
      expect(sAltFirst.maxHp).toBe(sAltLast.maxHp);
      expect(sAltFirst.cardMods.ventBarrierMax).toBe(expectedAltCap);
      expect(sAltLast.cardMods.ventBarrierMax).toBe(expectedAltCap);
    }
  });

  it('R78-4c: pre-existing ventBarrierHp above reduced cap is immediately clamped on #13/#50 draft, and live conversion fills right up to HUD ventBarrierMax', () => {
    const state = createArenaState(78404, 'mawbore');
    expect(applyUpgradeCard(state, 'survival-slag-plate-converter', FULL_POOL)).toBe(true);
    const initialCap = Math.max(1, Math.round(state.maxHp * capRatio));
    expect(state.cardMods.ventBarrierMax).toBe(initialCap);

    // Fill barrier to pre-reduction cap
    state.cardMods.ventBarrierHp = initialCap;

    // Draft #13 -> both ventBarrierMax AND ventBarrierHp must shrink immediately!
    expect(applyUpgradeCard(state, 'survival-ablative-plates', FULL_POOL)).toBe(true);
    const capAfter13 = Math.max(1, Math.round(state.maxHp * capRatio));
    expect(capAfter13).toBeLessThan(initialCap);
    expect(state.cardMods.ventBarrierMax).toBe(capAfter13);
    expect(state.cardMods.ventBarrierHp).toBe(capAfter13);

    // Draft #50 -> both ventBarrierMax AND ventBarrierHp shrink again!
    expect(applyUpgradeCard(state, 'survival-emergency-bulkhead', FULL_POOL)).toBe(true);
    const capAfter50 = Math.max(1, Math.round(state.maxHp * capRatio));
    expect(capAfter50).toBeLessThan(capAfter13);
    expect(state.cardMods.ventBarrierMax).toBe(capAfter50);
    expect(state.cardMods.ventBarrierHp).toBe(capAfter50);

    // Verify conversion fills smoothly up to exact HUD ventBarrierMax (zero phantom gap)
    expect(applyUpgradeCard(state, 'tide-armor-salvage-bounty', FULL_POOL)).toBe(true);
    state.cardMods.ventBarrierHp = capAfter50 - 2;
    state.turret.spec = { ...state.turret.spec, damage: 120, critChance: 0, spreadRad: 0, projectileSpeed: 20_000 };
    const mob = injectAsher(state, { x: TURRET_X, y: 420, hp: 500, maxHp: 500, shield: 10, maxShield: 10 });
    fireAndDrain(state, mob.x, mob.y, 25);
    expect(mob.shield).toBe(0);
    expect(state.cardMods.ventBarrierHp).toBe(state.cardMods.ventBarrierMax);
    expect(state.cardMods.ventBarrierMax).toBe(capAfter50);
  });

  it('R78-4d: hull_plating field tuning + #51 commutes upward immediately (ventBarrierMax syncs without waiting for heal/tide)', () => {
    const sA = createArenaState(78405, 'ridgebreaker');
    const sB = createArenaState(78405, 'ridgebreaker');

    expect(applyUpgradeCard(sA, 'survival-slag-plate-converter', FULL_POOL)).toBe(true);
    expect(applyFieldTuning(sA, BULKHEAD_BRACE_TUNING.id)).toBe(true);

    expect(applyFieldTuning(sB, BULKHEAD_BRACE_TUNING.id)).toBe(true);
    expect(applyUpgradeCard(sB, 'survival-slag-plate-converter', FULL_POOL)).toBe(true);

    const expectedCap = Math.max(1, Math.round(sB.maxHp * capRatio));
    expect(sA.maxHp).toBe(sB.maxHp);
    expect(sA.cardMods.ventBarrierMax).toBe(expectedCap);
    expect(sB.cardMods.ventBarrierMax).toBe(expectedCap);
  });

  it('R78-4e: non-#51 barrier cards are completely unaffected when #13 or #50 reduces maxHp', () => {
    const barrierCardIds = [
      'survival-emergency-purge-shield',
      'survival-aegis-discharge',
      'survival-kinetic-bulwark-slam',
      'survival-weld-drone-bay',
      'survival-thermal-shield-capacitor',
    ] as const;

    for (const cid of barrierCardIds) {
      const s = createArenaState(78406, 'ridgebreaker');
      expect(applyUpgradeCard(s, cid, FULL_POOL)).toBe(true);
      const capBefore = s.cardMods.ventBarrierMax;
      expect(capBefore).toBeGreaterThan(0);

      expect(applyUpgradeCard(s, 'survival-ablative-plates', FULL_POOL)).toBe(true);
      expect(s.cardMods.ventBarrierMax, `${cid} ventBarrierMax preserved after #13`).toBe(capBefore);

      expect(applyUpgradeCard(s, 'survival-emergency-bulkhead', FULL_POOL)).toBe(true);
      expect(s.cardMods.ventBarrierMax, `${cid} ventBarrierMax preserved after #50`).toBe(capBefore);
    }

    // Also verify BULKHEAD_EFF is referenced cleanly
    expect(BULKHEAD_EFF.maxHpMultiplier).toBeLessThan(1);
    expect(TICK_RATE).toBeGreaterThan(0);
  });
});
