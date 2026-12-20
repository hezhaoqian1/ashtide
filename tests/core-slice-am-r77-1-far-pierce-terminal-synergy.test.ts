import { describe, expect, it } from 'vitest';
import { UPGRADE_CARDS } from '../src/data/cards.ts';
import {
  ALL_UPGRADE_CARDS,
  BATCH4A1_EXPANSION_CARDS,
  BATCH4B1_EXPANSION_CARDS,
  BATCH4B2_EXPANSION_CARDS,
  type AnyUpgradeCardDef,
} from '../src/data/cardsExpansion.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import type { TurretId, UpgradeCardDef } from '../src/data/types.ts';
import {
  DEFAULT_ASHER_SPEC,
  ROAD_TO_WORLD_SCALE,
  TURRET_X,
  TURRET_Y,
  applyUpgradeCard,
  createSimState,
  hashSimState,
  stepSim,
  turretDefToCreateSimOptions,
  type Asher,
  type SimEvent,
  type SimInput,
  type SimState,
  type TideConfig,
  type TurretSpec,
} from '../src/sim/index.ts';
import { applyExpansionConditionalDamageSoftCap } from '../src/sim/cardsExpansion.ts';

type HitEvent = Extract<SimEvent, { type: 'hit' }>;

function makeEmptyTideProvider(): (tide: number) => TideConfig {
  return (tide: number) => ({
    tide,
    name: `Slice AM Arena ${tide}`,
    isBossTide: false,
    intermissionTicks: 0,
    groups: [],
  });
}

function roadDistToY(distRoad: number): number {
  return TURRET_Y - distRoad * ROAD_TO_WORLD_SCALE;
}

function makeLongRangeCard(
  id: string,
  overrides: {
    farThreshold?: number;
    farDamageMultiplier?: number;
    farCritChanceBonus?: number;
    nearThreshold?: number;
    nearDamageMultiplier?: number;
    farPierceBonus?: number;
    maxStacks?: number;
  } = {},
): UpgradeCardDef {
  return {
    id,
    name: `Long Range Terminal Synergy Test (${id})`,
    category: 'ballistics',
    rarity: 'common',
    tags: ['long_range_intercept', 'crit_scaling', 'close_penalty'],
    ruleHook: {
      targetRule: 'damage_scaling_condition',
      trigger: 'on_hit',
      ruleChangeSummary: 'Synthetic long_range_acceleration card for Core Slice AM R77-1 verification.',
      playstyleShift: 'Far hits beyond farThreshold grant once-per-projectile bonus pierce.',
      tradeoffSummary: 'Close-range hits take reduced damage.',
      effects: [
        {
          kind: 'long_range_acceleration',
          farThreshold: overrides.farThreshold ?? 650,
          farDamageMultiplier: overrides.farDamageMultiplier ?? 1.16,
          farCritChanceBonus: overrides.farCritChanceBonus ?? 0,
          nearThreshold: overrides.nearThreshold ?? 300,
          nearDamageMultiplier: overrides.nearDamageMultiplier ?? 0.76,
          ...(overrides.farPierceBonus !== undefined
            ? { farPierceBonus: overrides.farPierceBonus }
            : {}),
        },
      ],
    },
    draftPolicy: {
      minTide: 1,
      maxStacks: overrides.maxStacks ?? 3,
      powerBudget: 1,
    },
  };
}

function getFullCardPool(extra: readonly UpgradeCardDef[] = []): AnyUpgradeCardDef[] {
  return [
    ...ALL_UPGRADE_CARDS,
    ...BATCH4A1_EXPANSION_CARDS,
    ...BATCH4B1_EXPANSION_CARDS,
    ...BATCH4B2_EXPANSION_CARDS,
    ...extra,
  ];
}

function createArenaState(
  seed: number,
  turretId: TurretId,
  extraCards: readonly UpgradeCardDef[] = [],
  specOverrides: Partial<TurretSpec> = {},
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
    upgradeCards: extraCards.length > 0 ? [...UPGRADE_CARDS, ...extraCards] : UPGRADE_CARDS,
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
  state.turret.heat = 0;
  state.turret.overheated = false;
  state.turret.fireCooldown = 0;
  return state;
}

function injectAsher(state: SimState, overrides: Partial<Asher>): Asher {
  const id = state.nextEntityId;
  state.nextEntityId += 1;
  const maxHp = overrides.maxHp ?? overrides.hp ?? 10_000;
  const maxShield = overrides.maxShield ?? overrides.shield ?? 0;
  const asher: Asher = {
    id,
    kind: overrides.kind ?? DEFAULT_ASHER_SPEC.id,
    name: overrides.name ?? 'R77SynergyTarget',
    archetype: overrides.archetype ?? 'crawler',
    x: overrides.x ?? TURRET_X,
    y: overrides.y ?? roadDistToY(700),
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
    kbResist: overrides.kbResist ?? 1,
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

function fireSingleVolleyAndDrain(
  state: SimState,
  aimX = TURRET_X,
  aimY = 80,
  maxTicks = 120,
  throttleTier?: 0 | 1 | 2 | 3,
): SimEvent[] {
  const events: SimEvent[] = [];
  state.turret.fireCooldown = 0;
  const fireInput: SimInput = {
    aimX,
    aimY,
    holdFire: true,
    ...(throttleTier !== undefined ? { throttleTier } : {}),
  };
  const coastInput: SimInput = {
    aimX,
    aimY,
    holdFire: false,
    ...(throttleTier !== undefined ? { throttleTier } : {}),
  };
  events.push(...stepSim(state, fireInput));
  for (let t = 0; t < maxTicks; t += 1) {
    if (state.projectiles.length === 0) {
      break;
    }
    events.push(...stepSim(state, coastInput));
  }
  return events;
}

function getHitEvents(events: readonly SimEvent[]): HitEvent[] {
  return events.filter((e): e is HitEvent => e.type === 'hit');
}

describe('Core Slice AM (R77-1 [P1]) — #12 farPierceBonus x #33 Terminal Execution positive synergy', () => {
  it('Case 1 (Backline snipe 380u/460u/700u): hit 3 at 700u triggers #33 terminal guaranteed crit, sets farPierceGranted, and pierces into target 4 behind it', () => {
    const lrBonus1 = makeLongRangeCard('test-am-backline-1', { farPierceBonus: 1 });
    const lrBonus0 = makeLongRangeCard('test-am-backline-0', { farPierceBonus: 0 });
    const pool = getFullCardPool([lrBonus1, lrBonus0]);

    for (const turretId of ['ridgebreaker', 'ashlance'] as const) {
      const sWithBonus = createArenaState(77101, turretId, [lrBonus1], {
        damage: 100,
        pierce: 6, // #33 caps starting pierceLeft at 2 (hits 1, 2 non-terminal; hit 3 terminal)
        critChance: 0,
        critMultiplier: 2.0,
        pierceDamageRamp: 0,
      });
      const sControl = createArenaState(77101, turretId, [lrBonus0], {
        damage: 100,
        pierce: 6,
        critChance: 0,
        critMultiplier: 2.0,
        pierceDamageRamp: 0,
      });
      sWithBonus.cardMods.baseArmorShred = 0;
      sControl.cardMods.baseArmorShred = 0;

      expect(applyUpgradeCard(sWithBonus, 'ballistics-terminal-execution', pool)).toBe(true);
      expect(applyUpgradeCard(sWithBonus, lrBonus1.id, pool)).toBe(true);
      expect(applyUpgradeCard(sControl, 'ballistics-terminal-execution', pool)).toBe(true);
      expect(applyUpgradeCard(sControl, lrBonus0.id, pool)).toBe(true);

      // 2 close blockers at 380u/460u + backline Boss at 700u + escort behind at 770u + untouched at 840u
      const b1 = injectAsher(sWithBonus, { y: roadDistToY(380), hp: 20_000 });
      const b2 = injectAsher(sWithBonus, { y: roadDistToY(460), hp: 20_000 });
      const boss = injectAsher(sWithBonus, {
        y: roadDistToY(700),
        hp: 50_000,
        isBoss: true,
        entranceComplete: true,
      });
      const escort = injectAsher(sWithBonus, { y: roadDistToY(770), hp: 20_000 });
      const untouched = injectAsher(sWithBonus, { y: roadDistToY(840), hp: 20_000 });

      const c1 = injectAsher(sControl, { y: roadDistToY(380), hp: 20_000 });
      const c2 = injectAsher(sControl, { y: roadDistToY(460), hp: 20_000 });
      const cBoss = injectAsher(sControl, {
        y: roadDistToY(700),
        hp: 50_000,
        isBoss: true,
        entranceComplete: true,
      });
      const cEscort = injectAsher(sControl, { y: roadDistToY(770), hp: 20_000 });

      // Slow enough to inspect mid-flight farPierceGranted right after Boss hit
      const sProbe = createArenaState(77101, turretId, [lrBonus1], {
        damage: 100,
        pierce: 6,
        critChance: 0,
        critMultiplier: 2.0,
        pierceDamageRamp: 0,
        projectileSpeed: 900,
      });
      sProbe.cardMods.baseArmorShred = 0;
      expect(applyUpgradeCard(sProbe, 'ballistics-terminal-execution', pool)).toBe(true);
      expect(applyUpgradeCard(sProbe, lrBonus1.id, pool)).toBe(true);
      const p1 = injectAsher(sProbe, { y: roadDistToY(380), hp: 20_000 });
      const p2 = injectAsher(sProbe, { y: roadDistToY(460), hp: 20_000 });
      const pBoss = injectAsher(sProbe, {
        y: roadDistToY(700),
        hp: 50_000,
        isBoss: true,
        entranceComplete: true,
      });
      const pEscort = injectAsher(sProbe, { y: roadDistToY(770), hp: 20_000 });

      sProbe.turret.fireCooldown = 0;
      stepSim(sProbe, { aimX: TURRET_X, aimY: 80, holdFire: true });
      let sawGrantedAfterBoss = false;
      for (let t = 0; t < 100; t += 1) {
        stepSim(sProbe, { aimX: TURRET_X, aimY: 80, holdFire: false });
        if (p1.hp < 20_000 && p2.hp === 20_000) {
          expect(sProbe.projectiles[0]!.farPierceGranted).toBeUndefined();
          expect(sProbe.projectiles[0]!.pierceLeft).toBe(1);
        }
        if (pBoss.hp < 50_000 && pEscort.hp === 20_000) {
          expect(sProbe.projectiles.length).toBe(1);
          expect(sProbe.projectiles[0]!.farPierceGranted).toBe(true);
          // 0 -> granted +1 (=1) -> decremented by 1 => 0 remaining (ready for follow-through hit!)
          expect(sProbe.projectiles[0]!.pierceLeft).toBe(0);
          sawGrantedAfterBoss = true;
          break;
        }
      }
      expect(sawGrantedAfterBoss, `${turretId} probe granted on Boss terminal hit`).toBe(true);

      const hitsBonus = getHitEvents(fireSingleVolleyAndDrain(sWithBonus));
      const hitsControl = getHitEvents(fireSingleVolleyAndDrain(sControl));

      expect(hitsBonus.length, `${turretId} hits 4 targets`).toBe(4);
      expect(hitsControl.length, `${turretId} control hits 3 targets`).toBe(3);

      const hB1 = hitsBonus.find((h) => h.targetId === b1.id)!;
      const hB2 = hitsBonus.find((h) => h.targetId === b2.id)!;
      const hBoss = hitsBonus.find((h) => h.targetId === boss.id)!;
      const hEscort = hitsBonus.find((h) => h.targetId === escort.id)!;
      const hCtrlBoss = hitsControl.find((h) => h.targetId === cBoss.id)!;

      expect(hB1.isCrit).toBe(false);
      expect(hB2.isCrit).toBe(false);
      // Boss at 700u MUST receive #33 terminal guaranteed crit — ZERO backline regression vs control!
      expect(hBoss.isCrit, `${turretId} Boss hit 3 is terminal crit`).toBe(true);
      expect(hBoss.damage, `${turretId} Boss damage matches #33 terminal crit`).toBeCloseTo(
        hCtrlBoss.damage,
        4,
      );
      // Escort behind Boss is pierced with normal far-range follow-through damage (R79-1: single non-kill #33 terminal crit!)
      expect(hEscort.isCrit, `${turretId} behind escort hit 4 is normal non-terminal follow-through`).toBe(false);
      expect(hEscort.damage).toBeCloseTo(116, 4);
      expect(escort.hp).toBeLessThan(20_000);
      expect(cEscort.hp).toBe(20_000);
      expect(untouched.hp).toBe(20_000);
      // Verify close blockers took identical damage to control
      expect(b1.hp).toBeCloseTo(c1.hp, 4);
      expect(b2.hp).toBeCloseTo(c2.hp, 4);
    }
  });

  it('Case 2 (3-target far column 680u/740u/800u): does NOT inflate pierceLeft 2->3 on hits 1-2, triggers #33 terminal crit strictly on hit 3, then pierces hit 4 (plus farPierceBonus=2 and kill-refund composition)', () => {
    const lrBonus1 = makeLongRangeCard('test-am-col-1', { farPierceBonus: 1 });
    const lrBonus0 = makeLongRangeCard('test-am-col-0', { farPierceBonus: 0 });
    const lrBonus2 = makeLongRangeCard('test-am-col-2', { farPierceBonus: 2 });
    const pool = getFullCardPool([lrBonus1, lrBonus0, lrBonus2]);

    for (const turretId of ['ridgebreaker', 'ashlance'] as const) {
      // 2a. 3-target column (680/740/800) + 4th at 860 + untouched 5th at 920
      const sCol = createArenaState(77201, turretId, [lrBonus1], {
        damage: 100,
        pierce: 6,
        critChance: 0,
        critMultiplier: 2.0,
        pierceDamageRamp: 0,
        projectileSpeed: 900,
      });
      const sCtrl3 = createArenaState(77201, turretId, [lrBonus0], {
        damage: 100,
        pierce: 6,
        critChance: 0,
        critMultiplier: 2.0,
        pierceDamageRamp: 0,
        projectileSpeed: 900,
      });
      sCol.cardMods.baseArmorShred = 0;
      sCtrl3.cardMods.baseArmorShred = 0;
      expect(applyUpgradeCard(sCol, 'ballistics-terminal-execution', pool)).toBe(true);
      expect(applyUpgradeCard(sCol, lrBonus1.id, pool)).toBe(true);
      expect(applyUpgradeCard(sCtrl3, 'ballistics-terminal-execution', pool)).toBe(true);
      expect(applyUpgradeCard(sCtrl3, lrBonus0.id, pool)).toBe(true);

      const t1 = injectAsher(sCol, { y: roadDistToY(680), hp: 20_000 });
      const t2 = injectAsher(sCol, { y: roadDistToY(740), hp: 20_000 });
      const t3 = injectAsher(sCol, { y: roadDistToY(800), hp: 20_000 });
      const t4 = injectAsher(sCol, { y: roadDistToY(860), hp: 20_000 });
      const t5 = injectAsher(sCol, { y: roadDistToY(920), hp: 20_000 });

      const c1 = injectAsher(sCtrl3, { y: roadDistToY(680), hp: 20_000 });
      const c2 = injectAsher(sCtrl3, { y: roadDistToY(740), hp: 20_000 });
      const c3 = injectAsher(sCtrl3, { y: roadDistToY(800), hp: 20_000 });

      // Step tick by tick to prove pierceLeft is NOT inflated 2->3 on hit 1 or hit 2!
      const colEvents: SimEvent[] = [];
      sCol.turret.fireCooldown = 0;
      colEvents.push(...stepSim(sCol, { aimX: TURRET_X, aimY: 80, holdFire: true }));
      expect(sCol.projectiles[0]!.pierceLeft).toBe(2);
      let checkedAfterHit1 = false;
      let checkedAfterHit2 = false;
      let checkedAfterHit3 = false;
      for (let tick = 0; tick < 120 && sCol.projectiles.length > 0; tick += 1) {
        colEvents.push(...stepSim(sCol, { aimX: TURRET_X, aimY: 80, holdFire: false }));
        const p = sCol.projectiles[0];
        if (!checkedAfterHit1 && t1.hp < 20_000 && t2.hp === 20_000 && p) {
          expect(p.farPierceGranted).toBeUndefined();
          expect(p.pierceLeft).toBe(1); // 2 -> 1 (NOT 3 -> 2!)
          checkedAfterHit1 = true;
        }
        if (!checkedAfterHit2 && t2.hp < 20_000 && t3.hp === 20_000 && p) {
          expect(p.farPierceGranted).toBeUndefined();
          expect(p.pierceLeft).toBe(0); // 1 -> 0 (NOT 2 -> 1!)
          checkedAfterHit2 = true;
        }
        if (!checkedAfterHit3 && t3.hp < 20_000 && t4.hp === 20_000 && p) {
          expect(p.farPierceGranted).toBe(true);
          expect(p.pierceLeft).toBe(0); // 0 -> +1 -> -1 => 0
          checkedAfterHit3 = true;
        }
      }
      expect(checkedAfterHit1).toBe(true);
      expect(checkedAfterHit2).toBe(true);
      expect(checkedAfterHit3).toBe(true);

      const ctrlEvents = fireSingleVolleyAndDrain(sCtrl3);
      const colHits = getHitEvents(colEvents);
      const ctrlHits = getHitEvents(ctrlEvents);

      expect(colHits.length).toBe(4);
      expect(ctrlHits.length).toBe(3);

      const h1 = colHits.find((h) => h.targetId === t1.id)!;
      const h2 = colHits.find((h) => h.targetId === t2.id)!;
      const h3 = colHits.find((h) => h.targetId === t3.id)!;
      const h4 = colHits.find((h) => h.targetId === t4.id)!;
      const hc3 = ctrlHits.find((h) => h.targetId === c3.id)!;

      expect(h1.isCrit).toBe(false);
      expect(h2.isCrit).toBe(false);
      // Hit 3 MUST be terminal guaranteed crit (respecting #33 "at latest hit 3")!
      expect(h3.isCrit, `${turretId} hit 3 in far column is terminal crit`).toBe(true);
      expect(h3.damage).toBeCloseTo(hc3.damage, 4);
      // Hit 4 gets normal far-range follow-through pierce (R79-1: no 2nd free non-kill #33 terminal crit); hit 5 untouched!
      expect(h4.isCrit, `${turretId} hit 4 follow-through is normal non-terminal`).toBe(false);
      expect(h4.damage).toBeCloseTo(116, 4);
      expect(t5.hp).toBe(20_000);
      // First 3 targets take IDENTICAL total damage to control (0% regression on 3-target column!)
      expect(t1.hp + t2.hp + t3.hp).toBeCloseTo(c1.hp + c2.hp + c3.hp, 4);
    }

    // 2b. Stacked farPierceBonus = 2 with #33: hit 3 is terminal (+2 pierce -> 2 -> 1), hits 4 & 5 normal follow-through (R79-1), hit 6 untouched
    const sBonus2 = createArenaState(77202, 'ridgebreaker', [lrBonus2], {
      damage: 100,
      pierce: 6,
      critChance: 0,
      critMultiplier: 2.0,
      pierceDamageRamp: 0,
    });
    sBonus2.cardMods.baseArmorShred = 0;
    expect(applyUpgradeCard(sBonus2, 'ballistics-terminal-execution', pool)).toBe(true);
    expect(applyUpgradeCard(sBonus2, lrBonus2.id, pool)).toBe(true);
    const b2Targets = [680, 725, 770, 815, 860, 905].map((d) =>
      injectAsher(sBonus2, { y: roadDistToY(d), hp: 20_000 }),
    );
    const b2Hits = getHitEvents(fireSingleVolleyAndDrain(sBonus2));
    expect(b2Hits.length).toBe(5);
    expect(b2Hits.map((h) => h.isCrit)).toEqual([false, false, true, false, false]);
    expect(b2Targets[5]!.hp).toBe(20_000);

    // 2c. #33 terminal kill-refund (killPierceRefund=2, maxRefundsPerProjectile=2) + #12 farPierceBonus
    //     compose cleanly without disrupting #33's refunded terminal cadence or losing either bonus pierce!
    // Scenario A: Kill happens ON the far terminal hit (>650u): #33 refunds +2 (0->2->1) while #12 holds its
    //             farPierceGranted charge so hit 3 STILL triggers #33 terminal crit (zero 3-target regression!),
    //             then #12 grants +1 on hit 3 (0->1->0) to pierce into hit 4 (normal follow-through, R79-1), stopping before hit 5!
    const sKillFar = createArenaState(77203, 'ridgebreaker', [lrBonus1], {
      damage: 100,
      pierce: 1, // #33 initialPierceDelta=-1 => starting pierceLeft = 0
      critChance: 0,
      critMultiplier: 2.0,
      pierceDamageRamp: 0,
    });
    sKillFar.cardMods.baseArmorShred = 0;
    expect(applyUpgradeCard(sKillFar, 'ballistics-terminal-execution', pool)).toBe(true);
    expect(applyUpgradeCard(sKillFar, lrBonus1.id, pool)).toBe(true);
    const kf1 = injectAsher(sKillFar, { y: roadDistToY(680), hp: 50 }); // dies on hit 1 terminal crit -> #33 refunds +2
    const kf2 = injectAsher(sKillFar, { y: roadDistToY(740), hp: 20_000 });
    const kf3 = injectAsher(sKillFar, { y: roadDistToY(800), hp: 20_000 }); // hit 3 terminal crit -> #12 grants +1
    const kf4 = injectAsher(sKillFar, { y: roadDistToY(860), hp: 20_000 }); // hit 4 normal far follow-through (R79-1)
    const kf5 = injectAsher(sKillFar, { y: roadDistToY(920), hp: 20_000 });
    const kfHits = getHitEvents(fireSingleVolleyAndDrain(sKillFar));
    expect(kf1.hp).toBe(0);
    expect(kfHits.length).toBe(4); // 1 base + 2 (#33 refund) + 1 (#12 far pierce) = 4 hits
    expect(kfHits.map((h) => h.isCrit)).toEqual([true, false, true, false]);
    expect(kf2.hp).toBeLessThan(20_000);
    expect(kf3.hp).toBeLessThan(20_000);
    expect(kf4.hp).toBeLessThan(20_000);
    expect(kf5.hp).toBe(20_000);

    // Scenario B: Kill happens inside <=650u (triggers #33 kill-refund +2 ONLY), then refunded chain crosses >650u
    //             and triggers #12 farPierceBonus ONCE on hit 3 terminal!
    const sKillMidThenFar = createArenaState(77204, 'ridgebreaker', [lrBonus1], {
      damage: 100,
      pierce: 1, // starting pierceLeft = 0
      critChance: 0,
      critMultiplier: 2.0,
      pierceDamageRamp: 0,
    });
    sKillMidThenFar.cardMods.baseArmorShred = 0;
    expect(applyUpgradeCard(sKillMidThenFar, 'ballistics-terminal-execution', pool)).toBe(true);
    expect(applyUpgradeCard(sKillMidThenFar, lrBonus1.id, pool)).toBe(true);
    const km1 = injectAsher(sKillMidThenFar, { y: roadDistToY(450), hp: 50 }); // <=650u terminal kill -> #33 refund (+2)
    const km2 = injectAsher(sKillMidThenFar, { y: roadDistToY(700), hp: 20_000 }); // non-terminal (pierceLeft 1->0)
    const km3 = injectAsher(sKillMidThenFar, { y: roadDistToY(760), hp: 20_000 }); // >650u terminal hit -> #12 grant (+1)
    const km4 = injectAsher(sKillMidThenFar, { y: roadDistToY(820), hp: 20_000 }); // normal far follow-through -> stops
    const km5 = injectAsher(sKillMidThenFar, { y: roadDistToY(880), hp: 20_000 });
    const kmHits = getHitEvents(fireSingleVolleyAndDrain(sKillMidThenFar));
    expect(km1.hp).toBe(0);
    expect(kmHits.length).toBe(4);
    expect(kmHits.map((h) => h.isCrit)).toEqual([true, false, true, false]);
    expect(km2.hp).toBeLessThan(20_000);
    expect(km3.hp).toBeLessThan(20_000);
    expect(km4.hp).toBeLessThan(20_000);
    expect(km5.hp).toBe(20_000);

    // Scenario C: Exhausting #33's maxRefundsPerProjectile=2 on far kills still triggers #12's held farPierceBonus on hit 5!
    const sMaxRefundChain = createArenaState(77205, 'ridgebreaker', [lrBonus1], {
      damage: 100,
      pierce: 1, // starting pierceLeft = 0
      critChance: 0,
      critMultiplier: 2.0,
      pierceDamageRamp: 0,
      range: 1_200,
    });
    sMaxRefundChain.cardMods.baseArmorShred = 0;
    expect(applyUpgradeCard(sMaxRefundChain, 'ballistics-terminal-execution', pool)).toBe(true);
    expect(applyUpgradeCard(sMaxRefundChain, lrBonus1.id, pool)).toBe(true);
    const mc1 = injectAsher(sMaxRefundChain, { y: roadDistToY(660), hp: 50 }); // terminal kill -> #33 refund #1 (+2)
    const mc2 = injectAsher(sMaxRefundChain, { y: roadDistToY(700), hp: 20_000 }); // non-terminal
    const mc3 = injectAsher(sMaxRefundChain, { y: roadDistToY(740), hp: 50 }); // terminal kill -> #33 refund #2 (+2)
    const mc4 = injectAsher(sMaxRefundChain, { y: roadDistToY(780), hp: 20_000 }); // non-terminal
    const mc5 = injectAsher(sMaxRefundChain, { y: roadDistToY(820), hp: 50 }); // terminal kill (refunds exhausted) -> #12 grant (+1)
    const mc6 = injectAsher(sMaxRefundChain, { y: roadDistToY(860), hp: 20_000 }); // normal far follow-through -> stops
    const mc7 = injectAsher(sMaxRefundChain, { y: roadDistToY(900), hp: 20_000 });
    const mcHits = getHitEvents(fireSingleVolleyAndDrain(sMaxRefundChain));
    expect(mc1.hp).toBe(0);
    expect(mc3.hp).toBe(0);
    expect(mc5.hp).toBe(0);
    expect(mcHits.length).toBe(6); // 1 base + 4 (#33 x2 refunds) + 1 (#12 far pierce) = 6 hits!
    expect(mcHits.map((h) => h.isCrit)).toEqual([true, false, true, false, true, false]);
    expect(mc2.hp).toBeLessThan(20_000);
    expect(mc4.hp).toBeLessThan(20_000);
    expect(mc6.hp).toBeLessThan(20_000);
    expect(mc7.hp).toBe(20_000);

    // 2d. Exact boundary (distRoad === 650) with #33: strict > 650 required -> Hit 1 is terminal crit and stops (no farPierceBonus);
    //     at distRoad === 651 -> Hit 1 is terminal crit AND grants +1 to pierce into Hit 2 (normal follow-through, R79-1)!
    const sExact650 = createArenaState(77206, 'ridgebreaker', [lrBonus1], {
      damage: 100,
      pierce: 1, // starting pierceLeft = 0
      critChance: 0,
      critMultiplier: 2.0,
      pierceDamageRamp: 0,
    });
    sExact650.cardMods.baseArmorShred = 0;
    expect(applyUpgradeCard(sExact650, 'ballistics-terminal-execution', pool)).toBe(true);
    expect(applyUpgradeCard(sExact650, lrBonus1.id, pool)).toBe(true);
    const b650 = injectAsher(sExact650, { y: roadDistToY(650), hp: 20_000 });
    const b650Behind = injectAsher(sExact650, { y: roadDistToY(720), hp: 20_000 });
    const hits650 = getHitEvents(fireSingleVolleyAndDrain(sExact650));
    expect(hits650.length).toBe(1);
    expect(hits650[0]!.targetId).toBe(b650.id);
    expect(hits650[0]!.isCrit).toBe(true);
    expect(b650Behind.hp).toBe(20_000);

    const sOver651 = createArenaState(77207, 'ridgebreaker', [lrBonus1], {
      damage: 100,
      pierce: 1,
      critChance: 0,
      critMultiplier: 2.0,
      pierceDamageRamp: 0,
    });
    sOver651.cardMods.baseArmorShred = 0;
    expect(applyUpgradeCard(sOver651, 'ballistics-terminal-execution', pool)).toBe(true);
    expect(applyUpgradeCard(sOver651, lrBonus1.id, pool)).toBe(true);
    const b651 = injectAsher(sOver651, { y: roadDistToY(651), hp: 20_000 });
    const b651Behind = injectAsher(sOver651, { y: roadDistToY(720), hp: 20_000 });
    const b651Third = injectAsher(sOver651, { y: roadDistToY(790), hp: 20_000 });
    const hits651 = getHitEvents(fireSingleVolleyAndDrain(sOver651));
    expect(hits651.length).toBe(2);
    expect(hits651.map((h) => h.isCrit)).toEqual([true, false]);
    expect(b651.hp).toBeLessThan(20_000);
    expect(b651Behind.hp).toBeLessThan(20_000);
    expect(b651Third.hp).toBe(20_000);

    // 2e. Single-tick swept multi-hit (projectileSpeed: 50_000) with #33 + #12: identical [false, false, true, false] across 4 hits, 5th untouched!
    const sSweep = createArenaState(77208, 'ridgebreaker', [lrBonus1], {
      damage: 100,
      pierce: 6,
      critChance: 0,
      critMultiplier: 2.0,
      pierceDamageRamp: 0,
      projectileSpeed: 50_000,
    });
    sSweep.cardMods.baseArmorShred = 0;
    expect(applyUpgradeCard(sSweep, 'ballistics-terminal-execution', pool)).toBe(true);
    expect(applyUpgradeCard(sSweep, lrBonus1.id, pool)).toBe(true);
    const sweepTargets = [680, 710, 740, 770, 800].map((d) =>
      injectAsher(sSweep, { y: roadDistToY(d), hp: 20_000 }),
    );
    const sweepHits = getHitEvents(fireSingleVolleyAndDrain(sSweep));
    expect(sweepHits.length).toBe(4);
    expect(sweepHits.map((h) => h.isCrit)).toEqual([false, false, true, false]);
    expect(sweepTargets[4]!.hp).toBe(20_000);
  });

  it('Case 3 ([Q5] exact mirror with #12 patched to farPierceBonus: 1): bossT at y=180 strictly receives terminal crit + soft cap parity and pierces behind bossT', () => {
    const liveSniperCard = UPGRADE_CARDS.find((c) => c.id === 'ballistics-sniper-horizon')!;
    expect(liveSniperCard).toBeDefined();
    const origEff = liveSniperCard.ruleHook.effects[0]!;
    if (origEff.kind !== 'long_range_acceleration') {
      throw new Error(`Expected long_range_acceleration, got ${origEff.kind}`);
    }
    const patchedSniperCard: UpgradeCardDef = {
      ...liveSniperCard,
      ruleHook: {
        ...liveSniperCard.ruleHook,
        effects: [
          {
            ...origEff,
            farPierceBonus: 1,
          },
        ],
      },
    };
    const patchedPool: AnyUpgradeCardDef[] = getFullCardPool().map((c) =>
      c.id === 'ballistics-sniper-horizon' ? patchedSniperCard : c,
    );

    // Exact [Q5] mirror setup (seed 53301, ashlance, tide 5, #33 + #42 cold-bore + #09 alternating-barrels + #12[farPierceBonus=1])
    const turretDef = TURRET_BY_ID.ashlance!;
    const adapted = turretDefToCreateSimOptions(turretDef);
    const sc = createSimState(53301, {
      ...adapted,
      tideProvider: makeEmptyTideProvider(),
      upgradeCards: UPGRADE_CARDS.map((c) =>
        c.id === 'ballistics-sniper-horizon' ? patchedSniperCard : c,
      ),
    });
    sc.phase = 'combat';
    sc.tide = 5;
    sc.tideState.intermissionTicksLeft = 0;
    sc.tideState.pendingSpawns = [];
    sc.tideState.totalToSpawn = 999;
    sc.tideState.spawnedCount = 0;
    sc.ashers = [];
    sc.projectiles = [];
    sc.turret.heat = 0;
    sc.turret.overheated = false;
    sc.turret.fireCooldown = 0;

    const scBaseDmg = sc.turret.spec.damage;
    expect(applyUpgradeCard(sc, 'ballistics-terminal-execution', patchedPool)).toBe(true);
    const bossT = injectAsher(sc, {
      x: TURRET_X,
      y: 180,
      hp: 99_999,
      maxHp: 99_999,
      isBoss: true,
      entranceComplete: true,
    });
    // Pop bossT temporarily so insertion order matches [Q5] (2 blockers then bossT)
    sc.ashers.pop();
    const capped7x = applyExpansionConditionalDamageSoftCap(sc, bossT, scBaseDmg * 7.0, false, 1);
    expect(capped7x).toBeGreaterThan(scBaseDmg * 4.0);
    expect(capped7x).toBeLessThan(scBaseDmg * 5.5);

    expect(applyUpgradeCard(sc, 'chassis-cold-bore-chamber', patchedPool)).toBe(true);
    expect(applyUpgradeCard(sc, 'chassis-alternating-barrels', patchedPool)).toBe(true);
    expect(applyUpgradeCard(sc, 'ballistics-sniper-horizon', patchedPool)).toBe(true);
    expect(sc.cardMods.longRangeFarPierceBonus).toBe(1);

    sc.turret.heat = 0;
    sc.turret.shotsFired = 0;
    sc.turret.spec = {
      ...sc.turret.spec,
      spreadRad: 0,
      heatSpreadRad: 0,
      critChance: 0,
      critMultiplier: 2.0,
      knockback: 0,
      pierce: 7,
    };

    for (let i = 0; i < 2; i += 1) {
      injectAsher(sc, { x: TURRET_X, y: 740 - i * 24, hp: 5_000, maxHp: 5_000 });
    }
    sc.ashers.push(bossT);
    const behindBoss = injectAsher(sc, { x: TURRET_X, y: 140, hp: 5_000, maxHp: 5_000 });

    const allHits = getHitEvents(fireSingleVolleyAndDrain(sc, TURRET_X, 120, 60));
    const bossHits = allHits.filter((h) => h.targetId === bossT.id);
    const behindHits = allHits.filter((h) => h.targetId === behindBoss.id);

    expect(bossHits.length).toBe(1);
    expect(bossHits[0]!.isCrit).toBe(true);
    expect(bossHits[0]!.damage).toBeLessThanOrEqual(scBaseDmg * 2.0 * 5.5 + 0.05);
    expect(behindHits.length).toBe(1);
    expect(behindBoss.hp).toBeLessThan(5_000);
  });

  it('Case 4 (Tower-shield block at terminal hit >650u): #33 terminal crit still applies to tower-shielded target while farPierceBonus stays blocked', () => {
    const lrBonus2 = makeLongRangeCard('test-am-shield-2', { farPierceBonus: 2 });
    const pool = getFullCardPool([lrBonus2]);

    // 4a. Holding tower shield on terminal hit >650u: terminal crit applies to shield, farPierceBonus blocked, rear untouched
    const sHold = createArenaState(77401, 'ridgebreaker', [lrBonus2], {
      damage: 100,
      pierce: 1, // #33 -> starting pierceLeft = 0
      critChance: 0,
      critMultiplier: 2.0,
      pierceDamageRamp: 0,
    });
    sHold.cardMods.baseArmorShred = 0;
    expect(applyUpgradeCard(sHold, 'ballistics-terminal-execution', pool)).toBe(true);
    expect(applyUpgradeCard(sHold, lrBonus2.id, pool)).toBe(true);

    const wallHold = injectAsher(sHold, {
      kind: 'slag-aegis',
      archetype: 'armored',
      y: roadDistToY(700),
      hp: 5_000,
      shield: 1_000,
      maxShield: 1_000,
      shieldBlocksPierce: true,
    });
    const rearHold = injectAsher(sHold, { y: roadDistToY(770), hp: 5_000 });
    const holdHits = getHitEvents(fireSingleVolleyAndDrain(sHold));
    expect(holdHits.length).toBe(1);
    expect(holdHits[0]!.targetId).toBe(wallHold.id);
    expect(holdHits[0]!.isCrit).toBe(true); // #33 terminal guaranteed crit STILL fired!
    expect(wallHold.shield).toBeLessThan(1_000);
    expect(rearHold.hp).toBe(5_000); // farPierceBonus blocked!

    // 4b. Breaking tower shield on terminal hit >650u: terminal crit applies, farPierceBonus STILL blocked
    const sBreak = createArenaState(77402, 'ridgebreaker', [lrBonus2], {
      damage: 100,
      pierce: 1,
      critChance: 0,
      critMultiplier: 2.0,
      pierceDamageRamp: 0,
    });
    sBreak.cardMods.baseArmorShred = 0;
    expect(applyUpgradeCard(sBreak, 'ballistics-terminal-execution', pool)).toBe(true);
    expect(applyUpgradeCard(sBreak, lrBonus2.id, pool)).toBe(true);

    const wallBreak = injectAsher(sBreak, {
      kind: 'slag-aegis',
      archetype: 'armored',
      y: roadDistToY(700),
      hp: 5_000,
      shield: 50,
      maxShield: 50,
      shieldBlocksPierce: true,
    });
    const rearBreak = injectAsher(sBreak, { y: roadDistToY(770), hp: 5_000 });
    const breakHits = getHitEvents(fireSingleVolleyAndDrain(sBreak));
    expect(breakHits.length).toBe(1);
    expect(breakHits[0]!.isCrit).toBe(true);
    expect(wallBreak.shield).toBe(0);
    expect(rearBreak.hp).toBe(5_000);

    // 4c. #33 + #12 + #31 casing-bypass kills intact tower-shielded target at >650u:
    // neither #12 farPierceBonus nor #33 terminal kill-refund leaks through the tower shield!
    const sBypassKill = createArenaState(77403, 'ridgebreaker', [lrBonus2], {
      damage: 100,
      pierce: 1,
      critChance: 0,
      critMultiplier: 2.0,
      pierceDamageRamp: 0,
    });
    expect(applyUpgradeCard(sBypassKill, 'ballistics-terminal-execution', pool)).toBe(true);
    expect(applyUpgradeCard(sBypassKill, 'ballistics-casing-bypass', pool)).toBe(true);
    expect(applyUpgradeCard(sBypassKill, lrBonus2.id, pool)).toBe(true);

    const wallKill = injectAsher(sBypassKill, {
      kind: 'slag-aegis',
      archetype: 'armored',
      y: roadDistToY(700),
      hp: 20,
      maxHp: 100,
      shield: 500,
      maxShield: 500,
      shieldDamageReduction: 0.78,
      shieldBlocksPierce: true,
    });
    const rearGuard = injectAsher(sBypassKill, { y: roadDistToY(770), hp: 5_000 });
    const bypassHits = getHitEvents(fireSingleVolleyAndDrain(sBypassKill, TURRET_X, 80, 80, 2));
    expect(bypassHits.length).toBe(1);
    expect(bypassHits[0]!.isCrit).toBe(true);
    expect(wallKill.hp).toBe(0);
    expect(rearGuard.hp).toBe(5_000);
  });

  it('Case 5 (#05 ricochet + collectReservedPierceIds): terminal hit >650u grants follow-through pierce BEFORE reserving eB so ricochet child hops cleanly to flank eC', () => {
    const lrBonus1 = makeLongRangeCard('test-am-rico-1', { farPierceBonus: 1 });
    const pool = getFullCardPool([lrBonus1]);

    const sRico = createArenaState(77501, 'ridgebreaker', [lrBonus1], {
      damage: 100,
      pierce: 1, // #33 initialPierceDelta=-1 => starting pierceLeft = 0
      critChance: 0,
      critMultiplier: 2.0,
      pierceDamageRamp: 0,
    });
    sRico.cardMods.baseArmorShred = 0;
    expect(applyUpgradeCard(sRico, 'ballistics-terminal-execution', pool)).toBe(true);
    expect(applyUpgradeCard(sRico, 'ballistics-ricochet-edge', pool)).toBe(true);
    expect(applyUpgradeCard(sRico, lrBonus1.id, pool)).toBe(true);

    // eA at 680u (terminal hit, grants +1 far pierce), eB directly behind at 720u (must be reserved for parent pierce),
    // eC on flank at (x+55, 680u) (ricochet child target), eD behind eC at (x+100, 680u) (must stay untouched!)
    const eA = injectAsher(sRico, { x: TURRET_X, y: roadDistToY(680), hp: 20_000 });
    const eB = injectAsher(sRico, { x: TURRET_X, y: roadDistToY(720), hp: 20_000 });
    const eC = injectAsher(sRico, { x: TURRET_X + 55, y: roadDistToY(680), hp: 20_000 });
    const eD = injectAsher(sRico, { x: TURRET_X + 100, y: roadDistToY(680), hp: 20_000 });

    const hits = getHitEvents(fireSingleVolleyAndDrain(sRico));
    const hA = hits.find((h) => h.targetId === eA.id)!;
    const hB = hits.find((h) => h.targetId === eB.id)!;
    const hC = hits.find((h) => h.targetId === eC.id)!;

    expect(hA, 'eA hit').toBeDefined();
    expect(hB, 'eB pierced by parent').toBeDefined();
    expect(hC, 'eC hit by ricochet child').toBeDefined();
    expect(hA.isCrit, 'eA gets #33 terminal crit').toBe(true);
    expect(hB.isCrit, 'eB gets normal far follow-through pierce (R79-1: no 2nd free non-kill terminal crit)').toBe(false);
    expect(hB.damage).toBeCloseTo(116 * sRico.cardMods.ricochetDirectDamageMult, 4);
    expect(hC.isCrit, 'ricochet child does not get #33 terminal crit').toBe(false);
    expect(eD.hp, 'ricochet child does not gain farPierceBonus into eD').toBe(20_000);
  });

  it('Case 6 (No #33 zero-drift + mid-flight JSON round-trip & twin-run determinism with #33)', () => {
    const lrBonus1 = makeLongRangeCard('test-am-det-1', { farPierceBonus: 1 });
    const pool = getFullCardPool([lrBonus1]);

    // 6a. Without #33: #12 still grants immediately on hit 1 > 650u even when pierceLeft > 0
    const sNo33 = createArenaState(77601, 'ashrain', [lrBonus1], {
      pierce: 1, // base 2 hits -> boosted 3 hits
      projectileSpeed: 900,
    });
    expect(applyUpgradeCard(sNo33, lrBonus1.id, pool)).toBe(true);
    const n1 = injectAsher(sNo33, { y: roadDistToY(680), hp: 20_000 });
    const n2 = injectAsher(sNo33, { y: roadDistToY(760), hp: 20_000 });
    const n3 = injectAsher(sNo33, { y: roadDistToY(840), hp: 20_000 });
    const n4 = injectAsher(sNo33, { y: roadDistToY(920), hp: 20_000 });

    sNo33.turret.fireCooldown = 0;
    stepSim(sNo33, { aimX: TURRET_X, aimY: 80, holdFire: true });
    let sawImmediateNo33Grant = false;
    for (let t = 0; t < 100 && sNo33.projectiles.length > 0; t += 1) {
      stepSim(sNo33, { aimX: TURRET_X, aimY: 80, holdFire: false });
      if (!sawImmediateNo33Grant && n1.hp < 20_000 && n2.hp === 20_000) {
        expect(sNo33.projectiles[0]!.farPierceGranted).toBe(true);
        expect(sNo33.projectiles[0]!.pierceLeft).toBe(1); // 1 -> +1 (=2) -> -1 => 1
        sawImmediateNo33Grant = true;
      }
    }
    expect(sawImmediateNo33Grant).toBe(true);
    expect(n1.hp).toBeLessThan(20_000);
    expect(n2.hp).toBeLessThan(20_000);
    expect(n3.hp).toBeLessThan(20_000);
    expect(n4.hp).toBe(20_000);

    // 6b. With #33 + #12: twin-run + two-point mid-flight JSON round-trip determinism
    //     (Snapshot 1 right after Hit 1 >650u where farPierceGranted is still undefined;
    //      Snapshot 2 right after Hit 3 >650u where farPierceGranted just became true)
    const buildWith33 = (): { s: SimState; targets: Asher[] } => {
      const s = createArenaState(77602, 'ridgebreaker', [lrBonus1], {
        damage: 100,
        pierce: 6,
        critChance: 0,
        critMultiplier: 2.0,
        pierceDamageRamp: 0,
        projectileSpeed: 800,
      });
      s.cardMods.baseArmorShred = 0;
      expect(applyUpgradeCard(s, 'ballistics-terminal-execution', pool)).toBe(true);
      expect(applyUpgradeCard(s, lrBonus1.id, pool)).toBe(true);
      const targets = [680, 745, 810, 875, 940].map((d) =>
        injectAsher(s, { y: roadDistToY(d), hp: 20_000 }),
      );
      return { s, targets };
    };

    const runA = buildWith33();
    const runB = buildWith33();
    let restoredAfterHit1: SimState | null = null;
    let restoredAfterHit3: SimState | null = null;

    for (let t = 0; t < 120; t += 1) {
      const inp: SimInput = { aimX: TURRET_X, aimY: 80, holdFire: t === 0 };
      stepSim(runA.s, inp);
      stepSim(runB.s, inp);
      if (restoredAfterHit1 !== null) stepSim(restoredAfterHit1, inp);
      if (restoredAfterHit3 !== null) stepSim(restoredAfterHit3, inp);

      const hA = hashSimState(runA.s);
      expect(hashSimState(runB.s)).toBe(hA);
      if (restoredAfterHit1 !== null) expect(hashSimState(restoredAfterHit1)).toBe(hA);
      if (restoredAfterHit3 !== null) expect(hashSimState(restoredAfterHit3)).toBe(hA);

      if (
        restoredAfterHit1 === null &&
        runA.targets[0]!.hp < 20_000 &&
        runA.targets[1]!.hp === 20_000
      ) {
        expect(runA.s.projectiles[0]!.farPierceGranted).toBeUndefined();
        restoredAfterHit1 = JSON.parse(JSON.stringify(runA.s)) as SimState;
        expect(hashSimState(restoredAfterHit1)).toBe(hA);
      }
      if (
        restoredAfterHit3 === null &&
        runA.targets[2]!.hp < 20_000 &&
        runA.targets[3]!.hp === 20_000
      ) {
        expect(runA.s.projectiles[0]!.farPierceGranted).toBe(true);
        restoredAfterHit3 = JSON.parse(JSON.stringify(runA.s)) as SimState;
        expect(hashSimState(restoredAfterHit3)).toBe(hA);
      }
    }

    expect(restoredAfterHit1).not.toBeNull();
    expect(restoredAfterHit3).not.toBeNull();
    expect(runA.targets[3]!.hp).toBeLessThan(20_000);
    expect(runA.targets[4]!.hp).toBe(20_000);
  });

  it('Case 7A ([AM-R1-1 | P1] Resonance Crater): terminal hit 3 on off-anchor blocker >650u does NOT wipe Boss anchor or mark -volleyId, so follow-through hit 4 detonates 3-stack crater without off-anchor penalty', () => {
    const lrBonus1 = makeLongRangeCard('test-am-res-1', { farPierceBonus: 1 });
    const pool = getFullCardPool([lrBonus1]);

    for (const turretId of ['ridgebreaker', 'ashlance'] as const) {
      // Main scenario: 2 front blockers + off-anchor blocker at 700u (Hit 3, pierceLeft=0) + 2-stack anchored Boss behind
      const s = createArenaState(77701, turretId, [lrBonus1], {
        damage: 100,
        pierce: 6, // #33 caps starting pierceLeft to 2 (Hits 1 & 2 non-terminal; Hit 3 terminal at pierceLeft=0)
        critChance: 0,
        critMultiplier: 2.0,
        pierceDamageRamp: 0,
        projectileSpeed: 900,
      });
      // Control scenario: identical 2-stack Boss anchor + only 2 front blockers so Hit 3 lands directly on Boss (no off-anchor reset)
      const sCtrl = createArenaState(77701, turretId, [lrBonus1], {
        damage: 100,
        pierce: 6,
        critChance: 0,
        critMultiplier: 2.0,
        pierceDamageRamp: 0,
        projectileSpeed: 900,
      });
      s.cardMods.baseArmorShred = 0;
      sCtrl.cardMods.baseArmorShred = 0;

      expect(applyUpgradeCard(s, 'ballistics-terminal-execution', pool)).toBe(true);
      expect(applyUpgradeCard(s, lrBonus1.id, pool)).toBe(true);
      expect(applyUpgradeCard(s, 'ballistics-resonance-crater', pool)).toBe(true);

      expect(applyUpgradeCard(sCtrl, 'ballistics-terminal-execution', pool)).toBe(true);
      expect(applyUpgradeCard(sCtrl, lrBonus1.id, pool)).toBe(true);
      expect(applyUpgradeCard(sCtrl, 'ballistics-resonance-crater', pool)).toBe(true);

      const em = s.expansionMods!;
      const anchorRadiusRoad = em.resonanceAnchorRadiusRoadUnits!;
      const reqStacks = em.resonanceRequiredStacks!;
      const offAnchorMult = em.resonanceOffAnchorDamageMult!;
      expect(anchorRadiusRoad).toBeGreaterThan(0);
      expect(reqStacks).toBeGreaterThanOrEqual(2);
      expect(offAnchorMult).toBeGreaterThan(0);
      expect(offAnchorMult).toBeLessThan(1);

      const blocker3Dist = 700;
      const bossDist = Math.max(820, blocker3Dist + Math.ceil(anchorRadiusRoad) + 40);

      const boss = injectAsher(s, {
        x: TURRET_X,
        y: roadDistToY(bossDist),
        hp: 50_000,
        isBoss: true,
        entranceComplete: true,
      });
      const cBoss = injectAsher(sCtrl, {
        x: TURRET_X,
        y: roadDistToY(bossDist),
        hp: 50_000,
        isBoss: true,
        entranceComplete: true,
      });

      // Establish (reqStacks - 1) stacks of Resonance Anchor cleanly on the backline Boss
      for (let shot = 0; shot < reqStacks - 1; shot += 1) {
        s.turret.heat = 0;
        s.turret.overheated = false;
        sCtrl.turret.heat = 0;
        sCtrl.turret.overheated = false;
        fireSingleVolleyAndDrain(s);
        fireSingleVolleyAndDrain(sCtrl);
      }
      expect(em.resonanceAnchorStacks, `${turretId} pre-built Boss anchor stacks`).toBe(
        reqStacks - 1,
      );
      expect(em.resonanceAnchorX).toBe(boss.x);
      expect(em.resonanceAnchorY).toBe(boss.y);

      // Inject 2 close blockers + off-anchor blocker at 700u ahead of anchored Boss
      const b1 = injectAsher(s, { x: TURRET_X, y: roadDistToY(380), hp: 20_000 });
      const b2 = injectAsher(s, { x: TURRET_X, y: roadDistToY(460), hp: 20_000 });
      const b3 = injectAsher(s, { x: TURRET_X, y: roadDistToY(blocker3Dist), hp: 20_000 });
      injectAsher(sCtrl, { x: TURRET_X, y: roadDistToY(380), hp: 20_000 });
      injectAsher(sCtrl, { x: TURRET_X, y: roadDistToY(460), hp: 20_000 });

      s.turret.heat = 0;
      s.turret.overheated = false;
      s.turret.fireCooldown = 0;
      const volleyEvents: SimEvent[] = [];
      volleyEvents.push(...stepSim(s, { aimX: TURRET_X, aimY: 80, holdFire: true }));
      const volleyId = s.projectiles[0]!.volleyId ?? 0;
      expect(volleyId).toBeGreaterThan(0);

      let checkedAfterHit3 = false;
      for (let t = 0; t < 120 && s.projectiles.length > 0; t += 1) {
        volleyEvents.push(...stepSim(s, { aimX: TURRET_X, aimY: 80, holdFire: false }));
        if (!checkedAfterHit3 && b3.hp < 20_000) {
          const bossHitYet = volleyEvents.some(
            (e) => e.type === 'hit' && e.targetId === boss.id,
          );
          if (!bossHitYet) {
            // Mid-flight after Hit 3 on off-anchor blocker: Boss anchor MUST NOT be wiped or marked -volleyId!
            expect(
              em.resonanceAnchorStacks,
              `${turretId} Boss anchor stacks preserved after Hit 3`,
            ).toBe(reqStacks - 1);
            expect(
              em.resonanceAnchorY,
              `${turretId} Boss anchor Y preserved after Hit 3`,
            ).toBe(boss.y);
            expect(
              em.resonanceMatchedVolleyIds ?? [],
              `${turretId} volleyId NOT marked reset (-volleyId) after Hit 3`,
            ).not.toContain(-volleyId);
            checkedAfterHit3 = true;
          }
        }
      }
      expect(checkedAfterHit3, `${turretId} observed mid-flight state after Hit 3`).toBe(true);

      sCtrl.turret.heat = 0;
      sCtrl.turret.overheated = false;
      const ctrlEvents = fireSingleVolleyAndDrain(sCtrl);

      const hits = getHitEvents(volleyEvents);
      const ctrlHits = getHitEvents(ctrlEvents);
      const b1Hit = hits.find((h) => h.targetId === b1.id);
      const b2Hit = hits.find((h) => h.targetId === b2.id);
      const b3Hit = hits.find((h) => h.targetId === b3.id);
      const bossDirectHit = hits.find(
        (h) => h.targetId === boss.id && h.piercedCount === 3,
      );
      const ctrlBossDirectHit = ctrlHits.find(
        (h) => h.targetId === cBoss.id && h.piercedCount === 2,
      );
      const craterEvents = volleyEvents.filter((e) => e.type === 'resonance_crater');

      expect(b1Hit).toBeDefined();
      expect(b2Hit).toBeDefined();
      expect(b3Hit?.isCrit).toBe(true);
      expect(bossDirectHit, `${turretId} follow-through Hit 4 reaches Boss`).toBeDefined();
      expect(bossDirectHit!.isCrit, `${turretId} follow-through Hit 4 is normal non-terminal (R79-1)`).toBe(false);
      // Boss Hit 4 MUST NOT suffer off-anchor penalty — matches full anchored normal far damage (100 * 1.16 = 116, NOT 116 * offAnchorMult)!
      const termMult = em.terminalDamageMult!;
      expect(
        bossDirectHit!.damage,
        `${turretId} Boss Hit 4 has full anchored damage (not ${offAnchorMult}x off-anchor)`,
      ).toBeCloseTo(ctrlBossDirectHit!.damage / (termMult * 2.0), 4);
      // Follow-through Hit 4 triggers the 3-stack resonance_crater detonation on Boss!
      expect(craterEvents.length, `${turretId} triggers resonance_crater detonation`).toBe(1);
      expect(craterEvents[0]!.x).toBe(boss.x);
      expect(craterEvents[0]!.y).toBe(boss.y);
      expect(craterEvents[0]!.hitCount).toBeGreaterThanOrEqual(1);
    }

    // Direct non-pending branch (pierce: 1 -> starting pierceLeft=0, Hit 1 off-anchor at 700u -> Hit 2 on Boss)
    const sDirect = createArenaState(77702, 'ridgebreaker', [lrBonus1], {
      damage: 100,
      pierce: 1, // #33 initialPierceDelta=-1 => starting pierceLeft = 0
      critChance: 0,
      critMultiplier: 2.0,
      pierceDamageRamp: 0,
      projectileSpeed: 900,
    });
    sDirect.cardMods.baseArmorShred = 0;
    expect(applyUpgradeCard(sDirect, 'ballistics-terminal-execution', pool)).toBe(true);
    expect(applyUpgradeCard(sDirect, lrBonus1.id, pool)).toBe(true);
    expect(applyUpgradeCard(sDirect, 'ballistics-resonance-crater', pool)).toBe(true);

    const emDirect = sDirect.expansionMods!;
    const reqDirect = emDirect.resonanceRequiredStacks!;
    const bossDistDirect = Math.max(820, 700 + Math.ceil(emDirect.resonanceAnchorRadiusRoadUnits!) + 40);
    const directBoss = injectAsher(sDirect, {
      x: TURRET_X,
      y: roadDistToY(bossDistDirect),
      hp: 50_000,
      isBoss: true,
      entranceComplete: true,
    });
    for (let shot = 0; shot < reqDirect - 1; shot += 1) {
      sDirect.turret.heat = 0;
      sDirect.turret.overheated = false;
      fireSingleVolleyAndDrain(sDirect);
    }
    expect(emDirect.resonanceAnchorStacks).toBe(reqDirect - 1);
    injectAsher(sDirect, { x: TURRET_X, y: roadDistToY(700), hp: 20_000 });
    sDirect.turret.heat = 0;
    sDirect.turret.overheated = false;
    const directEvents = fireSingleVolleyAndDrain(sDirect);
    expect(directEvents.filter((e) => e.type === 'resonance_crater').length).toBe(1);
    expect(directBoss.hp).toBeLessThan(50_000);
  });

  it('Case 7B ([AM-R1-2 | P2] #47 Twin Beam Filament multi-pellet): last pellet hitting off-axis blocker >650u at pierceLeft=0 defers to pending so follow-through dead-center target wins filament anchor', () => {
    const lrBonus1 = makeLongRangeCard('test-am-twin-1', { farPierceBonus: 1 });
    const pool = getFullCardPool([lrBonus1]);

    const runTwinBeamScenario = (mode: 'organic_pending' | 'empty_pending'): void => {
      const s = createArenaState(mode === 'organic_pending' ? 77711 : 77712, 'ridgebreaker', [lrBonus1], {
        damage: 100,
        pierce: 1, // #01 min pierce 1 + #33 initialPierceDelta -1 => starting pierceLeft = 0 per pellet
        critChance: 0,
        critMultiplier: 2.0,
        pierceDamageRamp: 0,
        projectileSpeed: 900,
      });
      s.cardMods.baseArmorShred = 0;

      expect(applyUpgradeCard(s, 'ballistics-trifurcate-prism', pool)).toBe(true);
      expect(applyUpgradeCard(s, 'ballistics-terminal-execution', pool)).toBe(true);
      expect(applyUpgradeCard(s, lrBonus1.id, pool)).toBe(true);
      expect(applyUpgradeCard(s, 'chassis-twin-beam-filament', pool)).toBe(true);

      const em = s.expansionMods!;
      const minDistRoad = em.filamentMinDistRoadUnits!;
      const maxDistRoad = em.filamentMaxDistRoadUnits!;
      expect(minDistRoad).toBeGreaterThan(0);
      expect(maxDistRoad).toBeGreaterThan(minDistRoad);

      // Place dead-center target BEFORE tick 0 so combat phase stays active (never transitions to intermission)
      const yBlocker = roadDistToY(700);
      const yDeadCenter = roadDistToY(820);
      const deadCenterTarget = injectAsher(s, {
        x: TURRET_X,
        y: yDeadCenter,
        radius: 32,
        hp: 20_000,
      });

      // Fire tick 0 to inspect exact multi-pellet launch rays
      s.turret.fireCooldown = 0;
      stepSim(s, { aimX: TURRET_X, aimY: 80, holdFire: true });
      expect(s.phase).toBe('combat');
      expect(s.projectiles.length).toBe(3);
      expect(s.projectiles.every((p) => p.pierceLeft === 0)).toBe(true);
      expect(s.projectiles.every((p) => p.volleyAimAngle !== undefined)).toBe(true);

      const sortedByVx = [...s.projectiles].sort((a, b) => a.vx - b.vx);
      const leftPellet = sortedByVx[0]!;
      const centerPellet = sortedByVx[1]!;
      const rightPellet = sortedByVx[2]!;

      if (mode === 'organic_pending') {
        // Consume left & right pellets early (~240u, well below 650u) on flank dummies so only center pellet reaches >650u
        for (const sidePellet of [leftPellet, rightPellet]) {
          const spd = Math.hypot(sidePellet.vx, sidePellet.vy);
          const flankDistPx = 180;
          injectAsher(s, {
            x: sidePellet.x + (sidePellet.vx / spd) * flankDistPx,
            y: sidePellet.y + (sidePellet.vy / spd) * flankDistPx,
            radius: 18,
            hp: 20_000,
          });
        }
      } else {
        // Empty-pending (!hasPending) branch: side pellets already despawned without hitting
        s.projectiles = [centerPellet];
      }

      // Compute exact intersection of center pellet ray with y=700u and y=820u
      const tBlocker = (yBlocker - centerPellet.y) / centerPellet.vy;
      const tDeadCenter = (yDeadCenter - centerPellet.y) / centerPellet.vy;
      const xRayAtBlocker = centerPellet.x + centerPellet.vx * tBlocker;
      const xRayAtDeadCenter = centerPellet.x + centerPellet.vx * tDeadCenter;
      deadCenterTarget.radius = Math.max(
        deadCenterTarget.radius,
        Math.ceil(Math.abs(xRayAtDeadCenter - TURRET_X)) + 10,
      );

      // Off-axis blocker at >650u (clipped by center pellet, target center offset so currentBaseRank > 2)
      const offSign = xRayAtBlocker >= TURRET_X ? 1 : -1;
      const blockerX = xRayAtBlocker + offSign * 18;
      expect(Math.abs(blockerX - TURRET_X)).toBeGreaterThanOrEqual(18);
      const offAxisBlocker = injectAsher(s, {
        x: blockerX,
        y: yBlocker,
        radius: 24,
        hp: 20_000,
      });

      let observedDeferralAfterBlocker = false;
      for (let t = 0; t < 120 && s.projectiles.length > 0; t += 1) {
        stepSim(s, { aimX: TURRET_X, aimY: 80, holdFire: false });
        if (
          !observedDeferralAfterBlocker &&
          offAxisBlocker.hp < 20_000 &&
          deadCenterTarget.hp === 20_000
        ) {
          // Only center pellet remains in flight, and off-axis hit MUST be deferred in pending (NOT committed!)
          expect(s.projectiles.length, `${mode}: center pellet survived via farPierceBonus`).toBe(1);
          expect(
            em.filamentLastVolleyId ?? 0,
            `${mode}: off-axis blocker NOT prematurely committed`,
          ).toBe(0);
          expect(
            (em.filamentPendingVolleys?.length ?? 0),
            `${mode}: volley deferred in filamentPendingVolleys`,
          ).toBeGreaterThan(0);
          observedDeferralAfterBlocker = true;
        }
      }

      expect(observedDeferralAfterBlocker, `${mode}: observed pending deferral mid-flight`).toBe(true);
      expect(offAxisBlocker.hp).toBeLessThan(20_000);
      expect(deadCenterTarget.hp).toBeLessThan(20_000);
      // Dead-center target (currentBaseRank === 0) MUST win the filament anchor!
      expect(em.filamentLastHitX, `${mode}: filament anchor X = dead-center target`).toBeCloseTo(
        deadCenterTarget.x,
        2,
      );
      expect(em.filamentLastHitY, `${mode}: filament anchor Y = dead-center target`).toBeCloseTo(
        deadCenterTarget.y,
        2,
      );

      // Verify second spaced volley stretches filament from the dead-center anchor
      if (mode === 'organic_pending') {
        s.ashers = [];
        const spacedOffsetRoad = (minDistRoad + maxDistRoad) * 0.5;
        const spacedTarget = injectAsher(s, {
          x: TURRET_X + spacedOffsetRoad * ROAD_TO_WORLD_SCALE,
          y: yDeadCenter,
          radius: 26,
          hp: 20_000,
        });
        s.turret.heat = 0;
        s.turret.overheated = false;
        const volley2Events = fireSingleVolleyAndDrain(s, spacedTarget.x, spacedTarget.y);
        const spawns = volley2Events.filter((e) => e.type === 'filament_spawn');
        expect(spawns.length).toBe(1);
        expect(spawns[0]!.x1).toBeCloseTo(deadCenterTarget.x, 2);
        expect(spawns[0]!.y1).toBeCloseTo(deadCenterTarget.y, 2);
      }
    };

    runTwinBeamScenario('organic_pending');
    runTwinBeamScenario('empty_pending');
  });
});
