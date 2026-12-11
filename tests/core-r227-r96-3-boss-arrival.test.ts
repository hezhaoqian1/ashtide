import { describe, expect, it } from 'vitest';
import { TIDEBRINGER_BY_ID } from '../src/data/tidebringers.ts';
import {
  clearPendingBossArrivalIds,
  recordPendingBossArrivalId,
} from '../src/sim/constants.ts';
import {
  computeShieldTetherReduction,
  getActiveTidebringerRuleOverrideFromAshers,
} from '../src/sim/tidebringer.ts';
import {
  DEFENSE_LINE_Y,
  FIXED_DT,
  ROAD_LEFT,
  ROAD_RIGHT,
  applyUpgradeCard,
  createSimState,
  getBossEngageY,
  isBossEntering,
  makeDataAsherSpec,
  makeTidebringerSpec,
  stepSim,
  type Asher,
  type SimState,
} from '../src/sim/index.ts';

function makeBoss(id: number, x: number, y: number, overrides: Partial<Asher> = {}): Asher {
  const def = TIDEBRINGER_BY_ID['tidebringer-ironspine'];
  const spec = makeTidebringerSpec(def, 5);
  return {
    id,
    kind: spec.id,
    name: spec.name,
    archetype: spec.archetype,
    formIndex: 1,
    x,
    y,
    vx: 0,
    vy: spec.speed,
    radius: spec.radius,
    hp: spec.maxHp,
    maxHp: spec.maxHp,
    shield: spec.maxShield,
    maxShield: spec.maxShield,
    armor: spec.armor,
    hardness: spec.hardness ?? 0.7,
    baseHardness: spec.hardness ?? 0.7,
    speed: spec.speed,
    contactDamage: spec.contactDamage,
    reward: spec.reward,
    isBoss: true,
    hitFlashMs: 0,
    tidebringerId: def.id,
    entranceComplete: false,
    escortAuraRadius: 180,
    escortDamageReduction: 0.25,
    shieldDamageReduction: spec.shieldDamageReduction,
    kbResist: spec.kbResist,
    phase1SummonTriggered: false,
    ...overrides,
  };
}

function makeMob(id: number, x: number, y: number, overrides: Partial<Asher> = {}): Asher {
  const spec = makeDataAsherSpec('ash-dragger', 5);
  return {
    id,
    kind: spec.id,
    name: spec.name,
    archetype: spec.archetype,
    formIndex: 0,
    x,
    y,
    vx: 0,
    vy: spec.speed,
    radius: 14,
    hp: 500,
    maxHp: 500,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0.1,
    speed: spec.speed,
    contactDamage: 10,
    reward: 5,
    isBoss: false,
    hitFlashMs: 0,
    ...overrides,
  };
}

function makeCombatSim(seed: number): SimState {
  const s = createSimState(seed, {
    totalTides: 5,
    enableUpgrades: false,
    maxHp: 500,
  });
  s.phase = 'combat';
  s.tide = 5;
  s.tideState.tide = 5;
  s.tideState.pendingSpawns = [];
  s.tideState.bossWarningTicksLeft = 0;
  s.tideState.bossWarningName = '';
  s.ashers = [];
  return s;
}

describe('Core Slice E (R96-3 · P1): Boss arrival-tick isBossEntering consistency & pre-nudge bossFloorY clamp', () => {
  it('[R96-3A · P1] keeps isBossEntering true through the arrival-tick mid-step so escort DR aura does not leak before entranceComplete=true', () => {
    const s = makeCombatSim(96301);
    // Apply #15 survival-reactive-counterbarrage so a melee hit fires a counter-shot during stepAshers
    // AFTER Boss arrival moves y=bossEngageY (:19528) and BEFORE entranceComplete=true (:19904).
    expect(applyUpgradeCard(s, 'survival-reactive-counterbarrage')).toBe(true);

    const probeBoss = makeBoss(100, 270, 0);
    const bossEngageY = getBossEngageY(probeBoss);

    // Place Boss within 1 combatStep of bossEngageY so this exact tick triggers the arrival branch (:19527)
    const boss = makeBoss(100, 270, bossEngageY - 0.1, {
      entranceComplete: false,
      escortAuraRadius: 750,
      escortDamageReduction: 0.4,
    });
    // Place an unarmored escort inside Boss's escortAuraRadius, plus a melee breacher at DEFENSE_LINE_Y
    // that hits the turret and triggers #15 counterbarrage onto `escort` on this EXACT arrival tick.
    const escort = makeMob(101, 270, bossEngageY + 60, {
      hp: 500,
      maxHp: 500,
      speed: 0,
      vy: 0,
      stopRange: DEFENSE_LINE_Y - (bossEngageY + 60),
    });
    const breacher = makeMob(102, 270, DEFENSE_LINE_Y, {
      hp: 500,
      maxHp: 500,
      speed: 30,
      vy: 30,
      contactDamage: 10,
      meleeAttackCooldownTicks: 0,
    });

    s.ashers.push(boss, escort, breacher);
    s.tideState.totalToSpawn = 3;
    s.tideState.spawnedCount = 3;

    // Compare damage dealt to `escort` by #15 counterbarrage on Boss arrival tick vs identical sim with NO Boss
    const sNoBoss = makeCombatSim(96301);
    expect(applyUpgradeCard(sNoBoss, 'survival-reactive-counterbarrage')).toBe(true);
    const escortRef = makeMob(101, 270, bossEngageY + 60, {
      hp: 500,
      maxHp: 500,
      speed: 0,
      vy: 0,
      stopRange: DEFENSE_LINE_Y - (bossEngageY + 60),
    });
    const breacherRef = makeMob(102, 270, DEFENSE_LINE_Y, {
      hp: 500,
      maxHp: 500,
      speed: 30,
      vy: 30,
      contactDamage: 10,
      meleeAttackCooldownTicks: 0,
    });
    sNoBoss.ashers.push(escortRef, breacherRef);
    sNoBoss.tideState.totalToSpawn = 2;
    sNoBoss.tideState.spawnedCount = 2;

    stepSim(s, { aimX: 270, aimY: 400, holdFire: false });
    stepSim(sNoBoss, { aimX: 270, aimY: 400, holdFire: false });

    const dmgWithArrivingBoss = 500 - escort.hp;
    const dmgBaseline = 500 - escortRef.hp;

    // Counterbarrage MUST have fired onto `escort` on both sims
    expect(dmgBaseline).toBeGreaterThan(0);
    // Arriving Boss must NOT leak its 40% escort DR aura mid-tick before entranceComplete flips at :19904
    expect(dmgWithArrivingBoss).toBeCloseTo(dmgBaseline, 6);
    // After the arrival tick completes, Boss entranceComplete MUST be true and isBossEntering false
    expect(boss.entranceComplete).toBe(true);
    expect(isBossEntering(boss)).toBe(false);
  });

  it('[R96-3B · P1] clamps clampedTbY to bossFloorY BEFORE lateral-nudge neighbor clearance so a Boss never nudges into a neighbor at bossFloorY', () => {
    const s = makeCombatSim(96302);
    const probeBoss = makeBoss(200, 270, 0);
    const bossFloorY = getBossEngageY(probeBoss);

    // Boss has already completed entrance (entranceComplete=true), starts slightly above bossFloorY
    // (e.g. from knockback/offset) with speed high enough that this tick steps across bossFloorY:
    // preTbY = bossFloorY - 4, post-step tb.y = bossFloorY + 0.5 (>= bossFloorY).
    const startX = ROAD_LEFT + probeBoss.radius + 2;
    const stepPerTick = 4.5;
    const boss = makeBoss(200, startX, bossFloorY - 4.0, {
      entranceComplete: true,
      speed: stepPerTick / FIXED_DT,
      vy: stepPerTick / FIXED_DT,
      phase1SummonTriggered: true,
    });

    // Wall-pinned stunned unit directly ahead-left of Boss -> forces vertical braking safeY < preTbY < bossFloorY
    // and requests rightward nudgeDir = +1 (fitL=false, fitR=true).
    const stunMob = makeMob(201, ROAD_LEFT + 14, bossFloorY + 12, {
      radius: 14,
      speed: 0,
      vy: 0,
      stopRange: DEFENSE_LINE_Y - (bossFloorY + 12),
      stunTicksLeft: 30,
    });

    // Blocking stationary neighbor `blocker` to the RIGHT of Boss, positioned so that:
    // - At true final Y = bossFloorY, dy = blocker.y - bossFloorY < reqDist (blocks rightward nudge completely: room <= 0)
    // - At un-clamped illegal clampedTbY = bossFloorY - 4, dy = blocker.y - (bossFloorY - 4) >= reqDist (MISSED!)
    const blockerR = 14;
    const reqDist = (boss.radius + blockerR) * 0.72;
    const blockerY = bossFloorY + reqDist - 1.0; // at bossFloorY: dy = reqDist - 1 -> reqDx = sqrt(2*reqDist - 1) > 0; at bossFloorY-4: dy = reqDist + 3 > reqDist!
    const reqDxAtFloor = Math.sqrt(Math.max(0, reqDist * reqDist - (reqDist - 1.0) * (reqDist - 1.0)));
    const blockerX = startX + reqDxAtFloor + 0.05; // only 0.05px of legal rightward room at bossFloorY!
    expect(blockerX + blockerR).toBeLessThan(ROAD_RIGHT);

    const blocker = makeMob(202, blockerX, blockerY, {
      radius: blockerR,
      speed: 0,
      vy: 0,
      stopRange: DEFENSE_LINE_Y - blockerY,
      stunTicksLeft: 0,
    });

    s.ashers.push(boss, stunMob, blocker);
    s.tideState.totalToSpawn = 3;
    s.tideState.spawnedCount = 3;

    stepSim(s, { aimX: 270, aimY: 700, holdFire: false });

    // Boss must stay at or below bossFloorY (never rolled back behind engage floor)
    expect(boss.y).toBeGreaterThanOrEqual(bossFloorY - 1e-6);
    // Boss must NOT have nudged rightward past legal clearance into `blocker` at bossFloorY!
    const finalDist = Math.hypot(blocker.x - boss.x, blocker.y - boss.y);
    expect(finalDist).toBeGreaterThanOrEqual(reqDist - 0.15);
  });

  it('[R96-3A-ext · P1] suppresses Tidebringer rule override and shield tether DR while pending Phase-1 arrival sync is active', () => {
    const s = makeCombatSim(96303);
    const crownDef = TIDEBRINGER_BY_ID['tidebringer-ashencrown'];
    const crownSpec = makeTidebringerSpec(crownDef, 20);
    const probeBoss = makeBoss(300, 270, 0, {
      tidebringerId: crownDef.id,
      kind: crownSpec.id,
      name: crownSpec.name,
      radius: crownSpec.radius,
    });
    const bossFloorY = getBossEngageY(probeBoss);
    const boss = makeBoss(300, 270, bossFloorY, {
      tidebringerId: crownDef.id,
      kind: crownSpec.id,
      name: crownSpec.name,
      radius: crownSpec.radius,
      entranceComplete: false,
      shieldTetherReduction: 0.4,
      shieldTetherMaxLinks: 2,
      activeTetherCount: 1,
    });
    const escort = makeMob(301, 270, bossFloorY + 60, {
      summonerBossId: boss.id,
    });
    s.ashers.push(boss, escort);

    try {
      recordPendingBossArrivalId(boss.id);
      expect(getActiveTidebringerRuleOverrideFromAshers(s.ashers)).toBeNull();
      expect(computeShieldTetherReduction(s, boss)).toBe(0);
    } finally {
      clearPendingBossArrivalIds();
    }

    // Once pending arrival sync clears and entrance completes, rule override & tether DR become active
    boss.entranceComplete = true;
    expect(getActiveTidebringerRuleOverrideFromAshers(s.ashers)).not.toBeNull();
    expect(computeShieldTetherReduction(s, boss)).toBeGreaterThan(0);
  });
});
