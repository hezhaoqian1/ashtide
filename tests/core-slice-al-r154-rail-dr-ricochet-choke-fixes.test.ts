import { describe, expect, it } from 'vitest';
import {
  ALL_UPGRADE_CARDS,
  BATCH4A1_EXPANSION_CARDS,
  BATCH4B1_EXPANSION_CARDS,
  BATCH4B2_EXPANSION_CARDS,
  type AnyUpgradeCardDef,
} from '../src/data/cardsExpansion.ts';
import { TIDEBRINGER_BY_ID } from '../src/data/tidebringers.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import {
  DEFAULT_ASHER_SPEC,
  DEFENSE_LINE_Y,
  IRONSPINE_P1_SHIELD_SHATTER_PUSHBACK_ROAD_UNITS,
  ROAD_LEFT,
  ROAD_RIGHT,
  ROAD_TO_WORLD_SCALE,
  TURRET_X,
  TURRET_Y,
  applyUpgradeCard,
  createSimState,
  getBossEngageY,
  hashSimState,
  stepDeployablesExpansion,
  stepSim,
  turretDefToCreateSimOptions,
  type Asher,
  type DeployableEntity,
  type HitEvent,
  type Projectile,
  type SimEvent,
  type SimState,
  type TideConfig,
} from '../src/sim/index.ts';

const FULL_POOL: readonly AnyUpgradeCardDef[] = [
  ...ALL_UPGRADE_CARDS,
  ...BATCH4A1_EXPANSION_CARDS,
  ...BATCH4B1_EXPANSION_CARDS,
  ...BATCH4B2_EXPANSION_CARDS,
];

const emptyTideProvider = (tide: number): TideConfig => ({
  tide,
  name: `SliceAL-${tide}`,
  isBossTide: tide === 5 || tide === 20,
  intermissionTicks: 0,
  groups: [
    {
      spec: { ...DEFAULT_ASHER_SPEC, maxHp: 1000, speed: 0 },
      count: 0,
      spawnIntervalTicks: 10,
      startDelayTicks: 0,
      laneX: [TURRET_X],
    },
  ],
});

function makeSim(
  seed: number,
  turretId: 'ridgebreaker' | 'ashlance' | 'cinderlob' | 'tidereel' | 'mawbore' | 'ashrain',
  cards: readonly string[] = [],
  tide = 5,
): SimState {
  const opts = turretDefToCreateSimOptions(TURRET_BY_ID[turretId]);
  const s = createSimState(seed, {
    ...opts,
    turretSpec: {
      ...opts.turretSpec,
      critChance: 0,
      coolRate: 0,
      overheatCoolRate: 0,
      spreadRad: 0,
      heatSpreadRad: 0,
      knockback: 0,
    },
    maxHp: 5000,
    enableUpgrades: false,
    upgradeCards: FULL_POOL,
    tideProvider: emptyTideProvider,
  });
  s.tide = tide;
  s.tideState.totalToSpawn = 999;
  s.tideState.pendingSpawns = [
    {
      spawnAtTick: 999_999,
      spec: { ...DEFAULT_ASHER_SPEC, maxHp: 100, speed: 0 },
      laneX: TURRET_X,
    },
  ];
  for (const cardId of cards) {
    expect(applyUpgradeCard(s, cardId, FULL_POOL), `draft ${cardId}`).toBe(true);
  }
  return s;
}

function makeAsher(overrides: Partial<Asher> & { readonly id: number }): Asher {
  const maxHp = overrides.maxHp ?? overrides.hp ?? 1000;
  const maxShield = overrides.maxShield ?? overrides.shield ?? 0;
  return {
    kind: 'ash-dragger',
    name: 'TestAsher',
    archetype: 'crawler',
    x: TURRET_X,
    y: 420,
    vx: 0,
    vy: 0,
    radius: 12,
    hp: overrides.hp ?? maxHp,
    maxHp,
    shield: overrides.shield ?? maxShield,
    maxShield,
    armor: 0,
    hardness: 0,
    speed: 0,
    kbResist: 1,
    contactDamage: 10,
    reward: 10,
    isBoss: false,
    formIndex: 0,
    hitFlashMs: 0,
    ...overrides,
  };
}

function makeIronspineP3Boss(overrides: Partial<Asher> & { readonly id: number }): Asher {
  return makeAsher({
    kind: 'tidebringer-ironspine',
    name: 'IronspineBoss',
    archetype: 'warden',
    x: 175,
    y: 452.5,
    radius: 38,
    hp: 500,
    maxHp: 560,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0,
    baseHardness: 0,
    kbResist: 0.85,
    isBoss: true,
    entranceComplete: true,
    formIndex: 3,
    tidebringerId: 'tidebringer-ironspine',
    summonCooldownTicks: 999,
    pressureCooldownTicks: 999,
    telegraphKind: 'lunge_surge',
    telegraphTicksLeft: 30,
    telegraphTotalTicks: 60,
    telegraphDamageTaken: 0,
    chargeInterruptThresholdRatio: 0.04,
    chargeInterruptPushbackPx: 52.5,
    ...overrides,
  });
}

function makeAshencrownP2LawBoss(overrides: Partial<Asher> & { readonly id: number }): Asher {
  return makeAsher({
    kind: 'tidebringer-ashencrown',
    name: 'AshencrownLaw2',
    archetype: 'warden',
    x: 90,
    y: 190,
    radius: 38,
    hp: 4000,
    maxHp: 7200,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0,
    baseHardness: 0,
    kbResist: 1,
    isBoss: true,
    entranceComplete: true,
    formIndex: 2,
    tidebringerId: 'tidebringer-ashencrown',
    summonCooldownTicks: 999,
    pressureCooldownTicks: 999,
    ...overrides,
  });
}

function makeProj(overrides: Partial<Projectile> & { readonly id: number }): Projectile {
  const x = overrides.x ?? TURRET_X;
  const y = overrides.y ?? 500;
  return {
    weaponId: 'ridgebreaker',
    x,
    y,
    prevX: x,
    prevY: y,
    vx: 0,
    vy: -1200,
    radius: 4,
    damage: 100,
    baseDamage: 100,
    isCrit: false,
    pierceLeft: 0,
    piercedCount: 0,
    bouncesLeft: 0,
    bouncedCount: 0,
    hitIds: [],
    lifeTicks: 0,
    knockback: 0,
    ...overrides,
  };
}

/**
 * Adds non-engageable same-tick offspring blockers across `rowY` (excluding a gap around `excludeX`)
 * so `resolveChargeInterruptPushbackClearance` / `clearOverlappedAshersAfterBossRecoil` cannot place
 * the overlapped asher laterally on `rowY` and must relocate it vertically to `boss.y ± clearY`.
 * Because `isOffspring && offspringSpawnTick === targetTick`, these blockers never participate in
 * `#34` Rail Corridor Mutual-DR calculations.
 */
function addRowBlockers(
  state: SimState,
  rowY: number,
  targetTick: number,
  startId: number,
  skipMinX: number,
  skipMaxX: number,
): void {
  let id = startId;
  for (let x = ROAD_LEFT + 14; x <= ROAD_RIGHT - 14; x += 18) {
    if (x >= skipMinX && x <= skipMaxX) {
      continue;
    }
    state.ashers.push(
      makeAsher({
        id,
        x,
        y: rowY,
        radius: 14,
        hp: 5000,
        maxHp: 5000,
        isOffspring: true,
        offspringSpawnTick: targetTick,
      }),
    );
    id += 1;
  }
}

/**
 * Analytical lead-intercept direction oracle matching the quadratic intercept math in
 * `computeRicochetDirection` and `computeShoulderLeadIntercept`.
 */
function expectedLeadDirection(
  originX: number,
  originY: number,
  targetX: number,
  targetY: number,
  targetVy: number,
  projSpeed: number,
  effectiveMult: number,
): { readonly nx: number; readonly ny: number } {
  const rx = targetX - originX;
  const ry = targetY - originY;
  const tvy = targetVy * effectiveMult;
  const a = tvy * tvy - projSpeed * projSpeed;
  const b = 2 * ry * tvy;
  const c = rx * rx + ry * ry;
  const disc = Math.max(0, b * b - 4 * a * c);
  const sqrtDisc = Math.sqrt(disc);
  const t1 = (-b - sqrtDisc) / (2 * a);
  const t2 = (-b + sqrtDisc) / (2 * a);
  const t =
    t1 > 0 && t2 > 0 ? Math.min(t1, t2) : t1 > 0 ? t1 : t2 > 0 ? t2 : 0;
  const aimDx = rx;
  const aimDy = ry + tvy * t;
  const len = Math.hypot(aimDx, aimDy);
  return { nx: aimDx / len, ny: aimDy / len };
}

function activateKilnDraftWind(state: SimState, enemySpeedMult: number): void {
  expect(applyUpgradeCard(state, 'tide-kiln-draft-bellows', FULL_POOL)).toBe(true);
  const em = state.expansionMods!;
  em.kilnDraftActiveTicks = 300;
  em.kilnDraftCooldownTicks = 0;
  em.kilnDraftEnemySpeedMult = enemySpeedMult;
  em.kilnDraftForcedHeatPerSec = 0;
  em.kilnDraftBurnDps = 0;
}

function getAshencrownLaw2SpeedMult(): number {
  const override = TIDEBRINGER_BY_ID['tidebringer-ashencrown'].phases[1].ruleOverride;
  return override?.kind === 'swarm_tempo_surge' ? override.enemySpeedMultiplier : 1;
}

function applyLiveChokeBoreModsForBladeTest(state: SimState): number {
  const probe = makeSim(154400, 'ashrain', ['chassis-choke-bore-sabot'], 5);
  const probeEm = probe.expansionMods!;
  const em = state.expansionMods!;
  em.hasChokeBoreSabot = true;
  em.chokeBoreFirstPierceHeatRefundRatio = probeEm.chokeBoreFirstPierceHeatRefundRatio;
  em.chokeBorePierceDamageBonusPerStack = probeEm.chokeBorePierceDamageBonusPerStack;
  em.chokeBorePierceDamageMaxStacks = probeEm.chokeBorePierceDamageMaxStacks;
  return em.chokeBoreFirstPierceHeatRefundRatio!;
}

describe('Core Slice AL: R154-1 Rail-DR cache invalidation, R154-2 Ricochet/Shoulder Kiln lead intercept, R154-4 Choke Bore Sabot blade refund cap', () => {
  // =========================================================================
  // R154-1 [P1]: Rail Corridor Mutual-DR Cache Invalidation
  // =========================================================================
  describe('R154-1 [P1]: #34 Rail Corridor Mutual-DR cache invalidation', () => {
    it('(a) invalidates rail-DR cache when Boss charge-interrupt pushback relocates paired left-rail L OUT of railCorridorYBandPx (ashers.length unchanged) -> immediate same-tick hit on R takes 1.00x', () => {
      const state = makeSim(154101, 'ridgebreaker', ['tide-rail-corridor-protocol'], 5);
      const nextTick = state.tick + 1;
      const railDr = state.expansionMods!.railCorridorMutualDr!;
      const railBandY = state.expansionMods!.railCorridorYBandPx!;
      const expectedDrDmg = 100 * (1 - railDr);
      const bossRadius = Math.max(38, Math.ceil(railBandY));

      const leftAsher = makeAsher({ id: 1001, x: 175, y: 400, radius: 12, hp: 1000 });
      const rightAsher = makeAsher({ id: 1002, x: 365, y: 400, radius: 12, hp: 1000 });
      const boss = makeIronspineP3Boss({ id: 1003, x: 175, y: 452.5, radius: bossRadius });
      state.ashers.push(leftAsher, rightAsher, boss);
      // Block rowY = 400 everywhere except L and R so Boss pushback to y=400 forces L vertically out of railBandY
      addRowBlockers(state, 400, nextTick, 1100, 150, 200);
      // Also keep R's immediate slot unobstructed (skip around x=365)
      state.ashers = state.ashers.filter((a) => a.id < 1100 || Math.abs(a.x - 365) > 26);

      const asherCountBefore = state.ashers.length;

      // 3 projectiles processed in order in the SAME tick:
      // 1) Warmup hit on R (damage 100) -> warms rail-DR cache with {L, R} paired -> deals 100 * (1 - railDr)
      // 2) Hit on Boss (damage 100) -> triggers charge-interrupt pushback (y: 452.5 -> 400), relocating L out of railBandY
      // 3) Immediate follow-up hit on R (damage 100) in the SAME tick -> MUST deal 100 (1.00x), NOT stale DR!
      state.projectiles.push(
        makeProj({ id: 9001, x: 365, y: 420, vx: 0, vy: -1800, damage: 100, baseDamage: 100 }),
        makeProj({ id: 9002, x: 175, y: 452.5 + bossRadius + 4, vx: 0, vy: -1800, damage: 100, baseDamage: 100 }),
        makeProj({ id: 9003, x: 365, y: 420, vx: 0, vy: -1800, damage: 100, baseDamage: 100 }),
      );

      const events = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false, throttleTier: 1 });
      const hitsOnR = events.filter((e): e is HitEvent => e.type === 'hit' && e.targetId === rightAsher.id);
      const interruptEv = events.find(
        (e) => e.type === 'boss_ability' && e.abilityKind === 'charge_interrupt',
      );

      expect(interruptEv).toBeDefined();
      expect(state.ashers.length).toBe(asherCountBefore);
      expect(Math.abs(leftAsher.y - rightAsher.y)).toBeGreaterThan(railBandY);
      expect(hitsOnR.length).toBe(2);
      // Warmup hit saw live L-R pairing (mutual DR)
      expect(hitsOnR[0]!.damage).toBeCloseTo(expectedDrDmg, 3);
      // Immediate post-relocation hit in the same tick MUST see 0% DR (100), not stale DR
      expect(hitsOnR[1]!.damage).toBeCloseTo(100, 3);
    });

    it('(a2) invalidates rail-DR cache when #11 armor-break salvage triggers Boss charge-interrupt pushback relocating L out of railCorridorYBandPx', () => {
      const state = makeSim(
        154102,
        'ridgebreaker',
        ['tide-rail-corridor-protocol', 'tide-armor-salvage-bounty'],
        5,
      );
      const nextTick = state.tick + 1;
      const railDr = state.expansionMods!.railCorridorMutualDr!;
      const railBandY = state.expansionMods!.railCorridorYBandPx!;
      const expectedDrDmg = 100 * (1 - railDr);
      const bossRadius = Math.max(38, Math.ceil(railBandY));
      const p1ShatterPushbackPx = IRONSPINE_P1_SHIELD_SHATTER_PUSHBACK_ROAD_UNITS * ROAD_TO_WORLD_SCALE;

      const leftAsher = makeAsher({ id: 1011, x: 175, y: 400, radius: 12, hp: 1000 });
      const rightAsher = makeAsher({ id: 1012, x: 365, y: 400, radius: 12, hp: 1000 });
      // Shielded sacrificial carrier positioned next to Ironspine P1 Boss (carapace shield shatter triggers pushback!)
      const shieldCarrier = makeAsher({
        id: 1014,
        x: 225,
        y: 440,
        radius: 12,
        hp: 1000,
        shield: 10,
        maxShield: 10,
      });
      // Ironspine P1 carapace shield shatter: shield goes >0 -> 0 with accumulatedShieldDmg >= max(10, 0.2*maxShield)
      const boss = makeIronspineP3Boss({
        id: 1013,
        x: 175,
        y: 400 + p1ShatterPushbackPx,
        radius: bossRadius,
        formIndex: 1,
        shield: 40,
        maxShield: 100,
        telegraphKind: null,
        telegraphTicksLeft: 0,
        telegraphShieldDamageTaken: 35,
      });
      // Make armor-break salvage pulse strip 100% of boss's remaining shield cleanly
      state.cardMods.salvagePulseRadius = 150;
      state.cardMods.salvageNearbyShieldStripRatio = 1.0;

      state.ashers.push(leftAsher, rightAsher, boss, shieldCarrier);
      addRowBlockers(state, 400, nextTick, 1200, 150, 200);
      state.ashers = state.ashers.filter((a) => a.id < 1200 || Math.abs(a.x - 365) > 26);
      const asherCountBefore = state.ashers.length;

      // 1) Warmup hit on R -> warms cache with {L, R} (100 * (1 - railDr))
      // 2) Hit breaks shieldCarrier's shield -> triggerArmorBreakSalvage shatters Boss P1 shield -> pushes Boss up to y=400 -> relocates L out of Y-band
      // 3) Follow-up hit on R in SAME tick -> MUST take 100 (1.00x), NOT stale DR!
      state.projectiles.push(
        makeProj({ id: 9011, x: 365, y: 420, vx: 0, vy: -1800, damage: 100, baseDamage: 100 }),
        makeProj({ id: 9012, x: 225, y: 460, vx: 0, vy: -1800, damage: 50, baseDamage: 50 }),
        makeProj({ id: 9013, x: 365, y: 420, vx: 0, vy: -1800, damage: 100, baseDamage: 100 }),
      );

      const events = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false, throttleTier: 1 });
      const hitsOnR = events.filter((e): e is HitEvent => e.type === 'hit' && e.targetId === rightAsher.id);
      const interruptEv = events.find(
        (e) => e.type === 'boss_ability' && e.abilityKind === 'charge_interrupt',
      );

      expect(interruptEv).toBeDefined();
      expect(state.ashers.length).toBe(asherCountBefore);
      expect(Math.abs(leftAsher.y - rightAsher.y)).toBeGreaterThan(railBandY);
      expect(hitsOnR.length).toBe(2);
      expect(hitsOnR[0]!.damage).toBeCloseTo(expectedDrDmg, 3);
      expect(hitsOnR[1]!.damage).toBeCloseTo(100, 3);
    });

    it('(b) invalidates rail-DR cache when Boss charge-interrupt recoil pushes unpaired L INTO railCorridorYBandPx (ashers.length unchanged) -> immediate same-tick hit on R takes mutual DR', () => {
      const state = makeSim(154103, 'ridgebreaker', ['tide-rail-corridor-protocol'], 5);
      const nextTick = state.tick + 1;
      const railDr = state.expansionMods!.railCorridorMutualDr!;
      const railBandY = state.expansionMods!.railCorridorYBandPx!;
      const expectedDrDmg = 100 * (1 - railDr);
      const bossRadius = Math.max(38, Math.ceil(railBandY));
      const clearY = bossRadius + 12 + 4;
      const rightY = 400 - clearY;

      // Initially UNPAIRED: |398 - rightY| = clearY - 2 > railBandY; leftAsher.y (398) < recoiled boss.y (400) so preferBelow=false pushes L UP to rightY!
      const leftAsher = makeAsher({ id: 1021, x: 175, y: 398, radius: 12, hp: 1000 });
      const rightAsher = makeAsher({ id: 1022, x: 365, y: rightY, radius: 12, hp: 1000 });
      const boss = makeIronspineP3Boss({ id: 1023, x: 175, y: 452.5, radius: bossRadius });
      state.ashers.push(leftAsher, rightAsher, boss);
      addRowBlockers(state, 398, nextTick, 1300, 150, 200);
      const asherCountBefore = state.ashers.length;

      // 1) Warmup hit on R (damage 100) -> warms cache with {} (0% DR -> 100 dmg)
      // 2) Hit on Boss -> charge-interrupt pushback moves Boss to y=400, pushing L UP to rightY (|rightY - rightY| = 0 <= railBandY -> NOW PAIRED!)
      // 3) Immediate follow-up hit on R in SAME tick -> MUST take 100 * (1 - railDr), NOT stale 100!
      state.projectiles.push(
        makeProj({ id: 9021, x: 365, y: rightY + 20, vx: 0, vy: -1800, damage: 100, baseDamage: 100 }),
        makeProj({ id: 9022, x: 175, y: 452.5 + bossRadius + 4, vx: 0, vy: -1800, damage: 100, baseDamage: 100 }),
        makeProj({ id: 9023, x: 365, y: rightY + 20, vx: 0, vy: -1800, damage: 100, baseDamage: 100 }),
      );

      const events = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false, throttleTier: 1 });
      const hitsOnR = events.filter((e): e is HitEvent => e.type === 'hit' && e.targetId === rightAsher.id);

      expect(state.ashers.length).toBe(asherCountBefore);
      expect(Math.abs(leftAsher.y - rightAsher.y)).toBeLessThanOrEqual(railBandY);
      expect(hitsOnR.length).toBe(2);
      // Warmup hit before Boss pushback saw unpaired R (0% DR)
      expect(hitsOnR[0]!.damage).toBeCloseTo(100, 3);
      // Immediate post-pushback hit in same tick MUST see newly formed L-R pair (mutual DR)
      expect(hitsOnR[1]!.damage).toBeCloseTo(expectedDrDmg, 3);
    });

    it('(b2) invalidates rail-DR cache when Boss phase-transition recoil (clearOverlappedAshersAfterBossRecoil) pushes unpaired L INTO railCorridorYBandPx -> immediate same-tick hit on R takes mutual DR', () => {
      const state = makeSim(154104, 'ridgebreaker', ['tide-rail-corridor-protocol'], 5);
      const nextTick = state.tick + 1;
      const railDr = state.expansionMods!.railCorridorMutualDr!;
      const railBandY = state.expansionMods!.railCorridorYBandPx!;
      const expectedDrDmg = 100 * (1 - railDr);

      const ironspineDef = TIDEBRINGER_BY_ID['tidebringer-ironspine'];
      const ironspineP2 = ironspineDef.phases[1];
      const ironspineP3 = ironspineDef.phases[2];
      const bossRadius = Math.max(ironspineDef.bodyRadius, Math.ceil(railBandY));
      const stopRangePx = Number((ironspineP2.stopRange * ROAD_TO_WORLD_SCALE).toFixed(4));
      const safeStandoffY = Math.max(
        getBossEngageY({
          isBoss: true,
          radius: bossRadius,
          formIndex: 2,
          tidebringerId: 'tidebringer-ironspine',
        }),
        DEFENSE_LINE_Y - Math.max(bossRadius + 28, stopRangePx * 0.5),
      );
      const targetBandY = safeStandoffY - (bossRadius + 12 + 4);

      const bossMaxHp = ironspineDef.baseHp;
      const p2ThresholdHp = Math.ceil(bossMaxHp * ironspineP2.hpThresholdRatio);
      const p3ThresholdHp = Math.ceil(bossMaxHp * ironspineP3.hpThresholdRatio);
      const phaseHitDamage = Math.max(10, Math.min(50, Math.floor((p2ThresholdHp - p3ThresholdHp) * 0.5)));
      const bossStartHp = p2ThresholdHp + Math.max(1, Math.min(6, Math.floor(phaseHitDamage * 0.5)));
      const bossStartY = DEFENSE_LINE_Y - Math.min(40, bossRadius + 2);

      // Ironspine P1 -> P2 triggers when hp crosses phases[1].hpThresholdRatio * maxHp.
      // Place Boss near wall (bossStartY > wallClearY) so transitionTidebringerPhase recoils Boss to safeStandoffY,
      // overlapping L at (175, safeStandoffY - 2) and pushing L UP to targetBandY (INTO R's railBandY!).
      const leftAsher = makeAsher({ id: 1031, x: 175, y: safeStandoffY - 2, radius: 12, hp: 1000 });
      const rightAsher = makeAsher({ id: 1032, x: 365, y: targetBandY, radius: 12, hp: 1000 });
      const boss = makeIronspineP3Boss({
        id: 1033,
        x: 175,
        y: bossStartY,
        radius: bossRadius,
        formIndex: 1,
        hp: bossStartHp,
        maxHp: bossMaxHp,
        telegraphKind: null,
        telegraphTicksLeft: 0,
      });
      state.ashers.push(leftAsher, rightAsher, boss);
      addRowBlockers(state, safeStandoffY - 2, nextTick, 1400, 165, 185);

      state.projectiles.push(
        makeProj({ id: 9031, x: 365, y: targetBandY + 20, vx: 0, vy: -1800, damage: 100, baseDamage: 100 }),
        makeProj({
          id: 9032,
          x: 175,
          y: Math.min(DEFENSE_LINE_Y - 5, bossStartY + bossRadius - 3),
          vx: 0,
          vy: -1800,
          damage: phaseHitDamage,
          baseDamage: phaseHitDamage,
        }),
        makeProj({ id: 9033, x: 365, y: targetBandY + 20, vx: 0, vy: -1800, damage: 100, baseDamage: 100 }),
      );

      const events = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false, throttleTier: 1 });
      const phaseEv = events.find((e) => e.type === 'boss_phase_change');
      const hitsOnR = events.filter((e): e is HitEvent => e.type === 'hit' && e.targetId === rightAsher.id);

      expect(phaseEv).toBeDefined();
      expect(Math.abs(leftAsher.y - rightAsher.y)).toBeLessThanOrEqual(railBandY);
      expect(hitsOnR.length).toBe(2);
      expect(hitsOnR[0]!.damage).toBeCloseTo(100, 3);
      expect(hitsOnR[1]!.damage).toBeCloseTo(expectedDrDmg, 3);
    });

    it('(c) single hit breaking L shield AND killing L triggers #40 onAsherShieldBrokenExpansion damage to R at 1.00x (dead L never grants stale mutual DR)', () => {
      // Sub-case 1: Direct 2-entity #34 + #40 shield-break-on-kill (zero bosses, ashers.length stays 2 during callback)
      const state = makeSim(
        154105,
        'ridgebreaker',
        ['tide-rail-corridor-protocol', 'ballistics-shatter-breach-charge'],
        5,
      );
      const railBandY = state.expansionMods!.railCorridorYBandPx!;
      const shatterRatio = state.expansionMods!.shatterBreachShieldDamageRatio!;
      const shatterCap = state.expansionMods!.shatterBreachMaxDamageCap ?? Number.POSITIVE_INFINITY;
      const leftShield = 100;
      const expectedConeDmg = Number(Math.min(shatterCap, leftShield * shatterRatio).toFixed(2));
      // Widen cone half-angle within valid [5, 90] bounds so L's directional shatter cone hits R directly across rails
      state.expansionMods!.shatterBreachConeHalfAngleDeg = 85;

      // L (left rail) and R (right rail) start paired: |332 - 266| = 66 >= 60, |rightY - leftY| <= railBandY
      const rightOffsetY = Math.min(30, Math.max(1, Math.floor(railBandY * 0.8)));
      const leftAsher = makeAsher({
        id: 1041,
        x: 266,
        y: 500,
        radius: 12,
        hp: 10,
        maxHp: 10,
        shield: leftShield,
        maxShield: leftShield,
      });
      const rightAsher = makeAsher({
        id: 1042,
        x: 332,
        y: 500 - rightOffsetY,
        radius: 12,
        hp: 1000,
        maxHp: 1000,
        shield: 0,
        maxShield: 0,
      });
      state.ashers.push(leftAsher, rightAsher);

      // Single 400-dmg hit warms rail-DR cache on L (living L+R pair), breaks L's shield AND kills L (hp -> 0),
      // immediately firing onAsherShieldBrokenExpansion (coneDmg = min(cap, shield * shatterRatio)) at R in the SAME applyDamageToAsher call!
      state.projectiles.push(
        makeProj({ id: 9041, x: 266, y: 520, vx: 0, vy: -1800, damage: 400, baseDamage: 400 }),
      );

      const events = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false, throttleTier: 1 });
      const coneEv = events.find((e) => e.type === 'shatter_breach_cone');
      const hitsOnR = events.filter((e): e is HitEvent => e.type === 'hit' && e.targetId === rightAsher.id);

      expect(coneEv).toBeDefined();
      expect(leftAsher.hp).toBeLessThanOrEqual(0);
      expect(hitsOnR.length).toBe(1);
      // Expected exact 1.00x cone damage (expectedConeDmg), NOT stale (1 - railDr) * expectedConeDmg!
      expect(hitsOnR[0]!.damage).toBeCloseTo(expectedConeDmg, 3);

      // Sub-case 2: 100% unmodified default card values (#34 + #40 + #11 salvage -> Boss shield break -> default cone into R)
      const stateDef = makeSim(
        154106,
        'ridgebreaker',
        [
          'tide-rail-corridor-protocol',
          'ballistics-shatter-breach-charge',
          'tide-armor-salvage-bounty',
        ],
        5,
      );
      const shatterRatioDef = stateDef.expansionMods!.shatterBreachShieldDamageRatio!;
      const shatterCapDef = stateDef.expansionMods!.shatterBreachMaxDamageCap ?? Number.POSITIVE_INFINITY;
      const bossMaxShield = 100;
      const expectedConeDmgDef = Number(Math.min(shatterCapDef, bossMaxShield * shatterRatioDef).toFixed(2));
      const ashencrownP3Threshold =
        TIDEBRINGER_BY_ID['tidebringer-ashencrown'].phases[2].chargeInterrupt?.damageThresholdRatio ?? 0.045;
      const lDef = makeAsher({
        id: 1051,
        x: 230,
        y: 500,
        radius: 12,
        hp: 10,
        maxHp: 10,
        shield: 100,
        maxShield: 100,
      });
      const rDef = makeAsher({
        id: 1052,
        x: 300,
        y: 500,
        radius: 12,
        hp: 1000,
        maxHp: 1000,
      });
      // Boss positioned straight below R so Boss's default away-from-turret cone hits R directly;
      // salvage pulse from L's shield break strips 20% of Boss shield (50->40), triggering Ashencrown P3 lunge
      // charge-interrupt whose 60% shield backfire zeroes Boss's remaining shield (40->0) and fires Boss's #40 cone at R!
      const bossDef = makeAshencrownP2LawBoss({
        id: 1053,
        x: 295,
        y: 555,
        radius: 26,
        formIndex: 3,
        hp: 1500,
        maxHp: 2000,
        shield: 50,
        maxShield: bossMaxShield,
        telegraphKind: 'lunge_surge',
        telegraphTicksLeft: 30,
        telegraphTotalTicks: 60,
        telegraphDamageTaken: Math.max(0, 2000 * ashencrownP3Threshold - 5),
        chargeInterruptThresholdRatio: ashencrownP3Threshold,
        chargeInterruptPushbackPx: 0,
      });
      stateDef.cardMods.salvagePulseRadius = 150;
      stateDef.cardMods.salvageNearbyShieldStripRatio = 0.2;
      stateDef.ashers.push(lDef, rDef, bossDef);

      stateDef.projectiles.push(
        makeProj({ id: 9051, x: 230, y: 520, vx: 0, vy: -1800, damage: 400, baseDamage: 400 }),
      );

      const evDef = stepSim(stateDef, { aimX: TURRET_X, aimY: 200, holdFire: false, throttleTier: 1 });
      const hitsOnRDef = evDef.filter((e): e is HitEvent => e.type === 'hit' && e.targetId === rDef.id);
      expect(lDef.hp).toBeLessThanOrEqual(0);
      expect(hitsOnRDef.length).toBe(1);
      // Boss shatter-breach cone hits R AFTER L died on the same tick -> MUST deal 1.00x expectedConeDmgDef, NOT stale mutual DR!
      expect(hitsOnRDef[0]!.damage).toBeCloseTo(expectedConeDmgDef, 3);
    });
  });

  // =========================================================================
  // R154-2 [P1]: #05 Ricochet & #55 Shoulder Lead-Intercept with #27 Kiln Draft
  // =========================================================================
  describe('R154-2 [P1]: #05 Ricochet & #55 Shoulder lead-intercept with #27 Kiln Draft and [0.5, 7.5] clamp', () => {
    it('enforces widened [0.5, 7.5] clamp bounds and non-finite fallback=1 in computeShoulderLeadIntercept via stepDeployablesExpansion', () => {
      const cases: ReadonlyArray<{ readonly passed: number; readonly effective: number }> = [
        { passed: 0.1, effective: 0.5 },
        { passed: 0.5, effective: 0.5 },
        { passed: 0.6, effective: 0.6 },
        { passed: 1.5, effective: 1.5 },
        { passed: 3.125, effective: 3.125 }, // Law-2 1.25 * Kiln 2.5
        { passed: 7.5, effective: 7.5 },
        { passed: 12.0, effective: 7.5 },
        { passed: Number.NaN, effective: 1.0 },
        { passed: Number.POSITIVE_INFINITY, effective: 1.0 },
        { passed: Number.NEGATIVE_INFINITY, effective: 1.0 },
      ];

      for (const tc of cases) {
        const state = makeSim(154200, 'ridgebreaker', ['chassis-shoulder-autocannon'], 5);
        const em = state.expansionMods!;
        em.shoulderAmmoCharges = 5;
        em.shoulderTurretRangePx = 600;
        const deployable: DeployableEntity = {
          id: 5501,
          kind: 'shoulder_autocannon',
          x: 160,
          y: 500,
          radius: 14,
          permanent: true,
          remainingTicks: 9999,
          maxTicks: 9999,
          actionCooldownTicks: 0,
          relayCooldownTicks: 0,
          hp: 0,
          maxHp: 0,
          createdAtTick: 0,
          side: -1,
        };
        state.deployables = [deployable];
        const target = makeAsher({
          id: 2001,
          x: 340,
          y: 420,
          radius: 10,
          speed: 80,
          vy: 80,
          hp: 1000,
        });
        state.ashers.push(target);

        const events: SimEvent[] = [];
        stepDeployablesExpansion(
          state,
          { aimX: TURRET_X, aimY: 200, holdFire: false, throttleTier: 0 },
          events,
          { applyDamage: () => {} },
          tc.passed,
        );

        expect(state.projectiles.length, `passed=${String(tc.passed)}`).toBe(1);
        const p = state.projectiles[0]!;
        const speed = Math.hypot(p.vx, p.vy);
        const gotNx = p.vx / speed;
        const gotNy = p.vy / speed;
        const exp = expectedLeadDirection(
          deployable.x,
          deployable.y,
          target.x,
          target.y,
          target.vy,
          speed,
          tc.effective,
        );
        expect(gotNx, `nx for passed=${String(tc.passed)}`).toBeCloseTo(exp.nx, 5);
        expect(gotNy, `ny for passed=${String(tc.passed)}`).toBeCloseTo(exp.ny, 5);
      }
    });

    it('computes exact #05 linear ricochet lead intercept and lands cleanly on moving target under #27 Kiln Draft (1.5x, 0.6x, and combined Ashencrown Law-2 * Kiln > 2.5x)', () => {
      const law2SpeedMult = getAshencrownLaw2SpeedMult();
      const scenarios: ReadonlyArray<{
        readonly label: string;
        readonly kilnMult: number;
        readonly withLaw2Boss: boolean;
        readonly targetVy: number;
        readonly projSpeed: number;
        readonly expectedEffectiveMult: number;
      }> = [
        {
          label: 'Kiln 1.5x fast wind',
          kilnMult: 1.5,
          withLaw2Boss: false,
          targetVy: 120,
          projSpeed: 360,
          expectedEffectiveMult: 1.5,
        },
        {
          label: 'Kiln 0.6x slow wind (< 1.0 lower clamp)',
          kilnMult: 0.6,
          withLaw2Boss: false,
          targetVy: 180,
          projSpeed: 360,
          expectedEffectiveMult: 0.6,
        },
        {
          label: `Ashencrown Law-2 (${law2SpeedMult}x) * Kiln 2.5x (> 2.5 upper clamp)`,
          kilnMult: 2.5,
          withLaw2Boss: true,
          targetVy: 110,
          projSpeed: 480,
          expectedEffectiveMult: law2SpeedMult * 2.5,
        },
        {
          label: `Ashencrown Law-2 (${law2SpeedMult}x) * Kiln 3.0x (> 2.5 upper clamp)`,
          kilnMult: 3.0,
          withLaw2Boss: true,
          targetVy: 100,
          projSpeed: 480,
          expectedEffectiveMult: law2SpeedMult * 3.0,
        },
      ];

      for (let idx = 0; idx < scenarios.length; idx += 1) {
        const sc = scenarios[idx]!;
        const state = makeSim(154210 + idx, 'ridgebreaker', ['ballistics-ricochet-edge'], 20);
        activateKilnDraftWind(state, sc.kilnMult);

        const primary = makeAsher({ id: 2101, x: TURRET_X, y: 420, radius: 14, hp: 5000, speed: 0, vy: 0 });
        const movingTarget = makeAsher({
          id: 2102,
          x: TURRET_X + 66,
          y: 420,
          radius: 6,
          hp: 5000,
          speed: sc.targetVy,
          vy: sc.targetVy,
        });
        state.ashers.push(primary, movingTarget);
        if (sc.withLaw2Boss) {
          state.ashers.push(makeAshencrownP2LawBoss({ id: 2103 }));
        }

        // Launch primary projectile just below primary so it hits primary on tick 1 and ricochets toward movingTarget
        state.projectiles.push(
          makeProj({
            id: 9201,
            x: TURRET_X,
            y: 420 + 16,
            vx: 0,
            vy: -sc.projSpeed,
            radius: 3,
            bouncesLeft: 1,
            damage: 50,
            baseDamage: 50,
          }),
        );

        const t1Events = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false, throttleTier: 1 });
        expect(
          t1Events.some((e) => e.type === 'hit' && e.targetId === primary.id),
          `${sc.label}: primary hit`,
        ).toBe(true);

        const ricochet = state.projectiles.find((p) => p.bouncedCount > 0 && p.ricochetTargetId === movingTarget.id);
        expect(ricochet, `${sc.label}: ricochet spawned`).toBeDefined();

        // Check exact lead direction against analytical oracle (using target's pre-step y=420 at ricochet time)
        const spd = Math.hypot(ricochet!.vx, ricochet!.vy);
        const exp = expectedLeadDirection(
          ricochet!.x,
          ricochet!.y,
          movingTarget.x,
          420,
          sc.targetVy,
          spd,
          sc.expectedEffectiveMult,
        );
        expect(ricochet!.vx / spd, `${sc.label}: ricochet nx`).toBeCloseTo(exp.nx, 4);
        expect(ricochet!.vy / spd, `${sc.label}: ricochet ny`).toBeCloseTo(exp.ny, 4);

        // Step flight to verify ricochet actually lands on the small moving target!
        let landedOnTarget = false;
        for (let t = 0; t < 25; t += 1) {
          const evs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false, throttleTier: 1 });
          if (evs.some((e) => e.type === 'hit' && e.targetId === movingTarget.id)) {
            landedOnTarget = true;
            break;
          }
        }
        expect(landedOnTarget, `${sc.label}: ricochet must hit moving target`).toBe(true);
      }
    });

    it('applies #27 Kiln Draft speed mult across mortar, returning_blade, and both post-knockback re-aim callsites (engine.ts:6903 & 12016)', () => {
      const kilnMult = 1.5;
      const targetVy = 120;
      const projSpeed = 360;

      // 1. Mortar blast ricochet (engine.ts:10605)
      {
        const state = makeSim(154221, 'cinderlob', [], 5);
        state.turret.spec = { ...state.turret.spec, projectileSpeed: projSpeed };
        state.cardMods.ricochetBounces = 1;
        state.cardMods.ricochetSearchRadius = 100;
        state.cardMods.ricochetBouncedDamageMult = 0.86;
        activateKilnDraftWind(state, kilnMult);

        const primary = makeAsher({ id: 2201, x: TURRET_X, y: 420, radius: 14, hp: 5000 });
        const movingTarget = makeAsher({
          id: 2202,
          x: TURRET_X + 66,
          y: 420,
          radius: 6,
          hp: 5000,
          speed: targetVy,
          vy: targetVy,
        });
        state.ashers.push(primary, movingTarget);
        state.projectiles.push(
          makeProj({
            id: 9211,
            weaponId: 'cinderlob',
            delivery: 'delayed_mortar',
            fuseTicks: 1,
            fuseRemainingTicks: 1,
            originX: TURRET_X,
            originY: TURRET_Y,
            x: TURRET_X,
            y: 422,
            vx: 0,
            vy: -projSpeed,
            targetX: TURRET_X,
            targetY: 420,
            blastRadius: 20,
            radius: 3,
            bouncesLeft: 1,
            damage: 50,
            baseDamage: 50,
          }),
        );

        stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false, throttleTier: 1 });
        const child = state.projectiles.find((p) => p.bouncedCount > 0 && p.ricochetTargetId === movingTarget.id);
        expect(child, 'mortar ricochet spawned').toBeDefined();
        const spd = Math.hypot(child!.vx, child!.vy);
        const exp = expectedLeadDirection(child!.x, child!.y, movingTarget.x, 420, targetVy, spd, kilnMult);
        expect(child!.vx / spd).toBeCloseTo(exp.nx, 4);
        expect(child!.vy / spd).toBeCloseTo(exp.ny, 4);

        let hit = false;
        for (let t = 0; t < 25; t += 1) {
          if (stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false, throttleTier: 1 }).some((e) => e.type === 'hit' && e.targetId === movingTarget.id)) {
            hit = true;
            break;
          }
        }
        expect(hit, 'mortar ricochet hits moving target under kiln wind').toBe(true);
      }

      // 2. returning_blade ricochet (engine.ts:9113 via blade outbound branch)
      {
        const state = makeSim(154222, 'tidereel', [], 5);
        state.cardMods.ricochetBounces = 1;
        state.cardMods.ricochetSearchRadius = 100;
        state.cardMods.ricochetBouncedDamageMult = 0.86;
        activateKilnDraftWind(state, kilnMult);

        const primary = makeAsher({ id: 2211, x: TURRET_X, y: 420, radius: 14, hp: 5000 });
        const movingTarget = makeAsher({
          id: 2212,
          x: TURRET_X + 66,
          y: 420,
          radius: 6,
          hp: 5000,
          speed: targetVy,
          vy: targetVy,
        });
        state.ashers.push(primary, movingTarget);
        state.projectiles.push(
          makeProj({
            id: 9212,
            weaponId: 'tidereel',
            delivery: 'returning_blade',
            bladePhase: 'outbound',
            targetX: TURRET_X,
            targetY: 300,
            hoverTicksLeft: 10,
            returnDamageMult: 1.4,
            x: TURRET_X,
            y: 436,
            vx: 0,
            vy: -projSpeed,
            radius: 3,
            pierceLeft: 2,
            bouncesLeft: 1,
            damage: 50,
            baseDamage: 50,
          }),
        );

        stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false, throttleTier: 1 });
        const child = state.projectiles.find((p) => p.bouncedCount > 0 && p.ricochetTargetId === movingTarget.id);
        expect(child, 'returning_blade ricochet spawned').toBeDefined();
        const spd = Math.hypot(child!.vx, child!.vy);
        const exp = expectedLeadDirection(child!.x, child!.y, movingTarget.x, 420, targetVy, spd, kilnMult);
        expect(child!.vx / spd).toBeCloseTo(exp.nx, 4);
        expect(child!.vy / spd).toBeCloseTo(exp.ny, 4);

        let hit = false;
        for (let t = 0; t < 25; t += 1) {
          if (stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false, throttleTier: 1 }).some((e) => e.type === 'hit' && e.targetId === movingTarget.id)) {
            hit = true;
            break;
          }
        }
        expect(hit, 'returning_blade ricochet hits moving target under kiln wind').toBe(true);
      }

      // 3. In-flight ricochet post-knockback re-aim (engine.ts:6903 inside reaimRicochetsAfterKnockback; pendingRicochetCount === 0)
      {
        const state = makeSim(154223, 'ridgebreaker', ['ballistics-ricochet-edge'], 5);
        activateKilnDraftWind(state, kilnMult);

        const movingTarget = makeAsher({
          id: 2222,
          x: TURRET_X + 66,
          y: 440,
          radius: 6,
          hp: 5000,
          speed: targetVy,
          vy: targetVy,
          kbResist: 0,
        });
        state.ashers.push(movingTarget);

        // Pre-existing in-flight ricochet flying toward movingTarget (lifeTicks > 0, pendingRicochetCount === 0)
        const inFlightRico = makeProj({
          id: 9221,
          x: TURRET_X,
          y: 440,
          vx: projSpeed,
          vy: 0,
          radius: 3,
          bouncedCount: 1,
          bouncesLeft: 0,
          isRicochetShot: true,
          ricochetTargetId: movingTarget.id,
          lifeTicks: 1,
          damage: 50,
          baseDamage: 50,
        });
        // Separate normal projectile hits movingTarget with knockback=30 -> triggers applySafeKnockbackBatch -> reaimRicochetsAfterKnockback (6903)
        const kbHit = makeProj({
          id: 9222,
          x: movingTarget.x,
          y: movingTarget.y + 10,
          vx: 0,
          vy: -1200,
          radius: 4,
          knockback: 30,
          damage: 10,
          baseDamage: 10,
        });
        state.projectiles.push(inFlightRico, kbHit);

        stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false, throttleTier: 1 });
        // Target was knocked back by 30px to y=410 BEFORE stepAshersAndBreaches moved it by 1 tick (targetVy*kilnMult/60 = 3px -> y=413)
        const reaimedTargetY = movingTarget.y - (targetVy * kilnMult) / 60;
        expect(reaimedTargetY).toBeCloseTo(410, 1);

        const spd = Math.hypot(inFlightRico.vx, inFlightRico.vy);
        const exp = expectedLeadDirection(
          inFlightRico.x,
          inFlightRico.y,
          movingTarget.x,
          reaimedTargetY,
          targetVy,
          spd,
          kilnMult,
        );
        expect(inFlightRico.vx / spd, 'reaimRicochetsAfterKnockback nx').toBeCloseTo(exp.nx, 4);
        expect(inFlightRico.vy / spd, 'reaimRicochetsAfterKnockback ny').toBeCloseTo(exp.ny, 4);

        let hit = false;
        for (let t = 0; t < 25; t += 1) {
          if (stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false, throttleTier: 1 }).some((e) => e.type === 'hit' && e.targetId === movingTarget.id)) {
            hit = true;
            break;
          }
        }
        expect(hit, 'reaimRicochetsAfterKnockback lands on knocked-back moving target under kiln wind').toBe(true);
      }

      // 4. Same-tick pending ricochet post-knockback re-aim (engine.ts:12016)
      {
        const state = makeSim(154224, 'ridgebreaker', ['ballistics-ricochet-edge'], 5);
        activateKilnDraftWind(state, kilnMult);

        const primary = makeAsher({ id: 2231, x: TURRET_X, y: 440, radius: 14, hp: 5000 });
        const movingTarget = makeAsher({
          id: 2232,
          x: TURRET_X + 66,
          y: 440,
          radius: 6,
          hp: 5000,
          speed: targetVy,
          vy: targetVy,
          kbResist: 0,
        });
        state.ashers.push(primary, movingTarget);

        // Proj 1 spawns pending ricochet targeting movingTarget; Proj 2 knocks back movingTarget in the SAME tick -> engine.ts:12016 re-aims pending ricochet!
        state.projectiles.push(
          makeProj({
            id: 9231,
            x: TURRET_X,
            y: 456,
            vx: 0,
            vy: -projSpeed,
            radius: 3,
            bouncesLeft: 1,
            damage: 50,
            baseDamage: 50,
          }),
          makeProj({
            id: 9232,
            x: movingTarget.x,
            y: movingTarget.y + 10,
            vx: 0,
            vy: -1200,
            radius: 4,
            knockback: 30,
            damage: 10,
            baseDamage: 10,
          }),
        );

        stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false, throttleTier: 1 });
        const pendingRico = state.projectiles.find((p) => p.bouncedCount > 0 && p.ricochetTargetId === movingTarget.id);
        expect(pendingRico, 'pending ricochet spawned').toBeDefined();

        const reaimedTargetY = movingTarget.y - (targetVy * kilnMult) / 60;
        expect(reaimedTargetY).toBeCloseTo(410, 1);

        const spd = Math.hypot(pendingRico!.vx, pendingRico!.vy);
        const exp = expectedLeadDirection(
          pendingRico!.x,
          pendingRico!.y,
          movingTarget.x,
          reaimedTargetY,
          targetVy,
          spd,
          kilnMult,
        );
        expect(pendingRico!.vx / spd, 'pending post-kb ricochet nx').toBeCloseTo(exp.nx, 4);
        expect(pendingRico!.vy / spd, 'pending post-kb ricochet ny').toBeCloseTo(exp.ny, 4);

        let hit = false;
        for (let t = 0; t < 25; t += 1) {
          if (stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false, throttleTier: 1 }).some((e) => e.type === 'hit' && e.targetId === movingTarget.id)) {
            hit = true;
            break;
          }
        }
        expect(hit, 'pending post-kb ricochet lands on moving target under kiln wind').toBe(true);
      }
    });

    it('preserves exact non-#27 parity when Kiln Draft is absent or wind is inactive', () => {
      const runNonKiln = (draftInactiveKiln: boolean): { readonly vx: number; readonly vy: number; readonly hit: boolean } => {
        const state = makeSim(154230, 'ridgebreaker', ['ballistics-ricochet-edge'], 5);
        if (draftInactiveKiln) {
          expect(applyUpgradeCard(state, 'tide-kiln-draft-bellows', FULL_POOL)).toBe(true);
          state.expansionMods!.kilnDraftActiveTicks = 0;
          state.expansionMods!.kilnDraftCooldownTicks = 600;
        }
        const primary = makeAsher({ id: 2301, x: TURRET_X, y: 420, radius: 14, hp: 5000 });
        const movingTarget = makeAsher({ id: 2302, x: TURRET_X + 66, y: 420, radius: 6, hp: 5000, speed: 120, vy: 120 });
        state.ashers.push(primary, movingTarget);
        state.projectiles.push(
          makeProj({
            id: 9241,
            x: TURRET_X,
            y: 436,
            vx: 0,
            vy: -360,
            radius: 3,
            bouncesLeft: 1,
            damage: 50,
            baseDamage: 50,
          }),
        );
        stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false, throttleTier: 1 });
        const rico = state.projectiles.find((p) => p.bouncedCount > 0)!;
        const vx = rico.vx;
        const vy = rico.vy;
        let hit = false;
        for (let t = 0; t < 25; t += 1) {
          if (stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false, throttleTier: 1 }).some((e) => e.type === 'hit' && e.targetId === movingTarget.id)) {
            hit = true;
            break;
          }
        }
        return { vx, vy, hit };
      };

      const without27 = runNonKiln(false);
      const withInactive27 = runNonKiln(true);
      expect(without27.hit).toBe(true);
      expect(withInactive27.hit).toBe(true);
      expect(withInactive27.vx).toBe(without27.vx);
      expect(withInactive27.vy).toBe(without27.vy);
    });

    it('routes #55 shoulder autocannon through resolveEffectiveNonBossSpeedMult in stepSim and hits moving target at 0.5x and Law-2 * Kiln (>2.5 old clamp)', () => {
      const law2SpeedMult = getAshencrownLaw2SpeedMult();
      for (const sc of [
        { label: 'Shoulder Kiln 0.5x', kilnMult: 0.5, withLaw2: false, targetVy: 220, expectedMult: 0.5 },
        {
          label: `Shoulder Law-2 (${law2SpeedMult}x) * Kiln 3.0x`,
          kilnMult: 3.0,
          withLaw2: true,
          targetVy: 110,
          expectedMult: law2SpeedMult * 3.0,
        },
      ]) {
        const state = makeSim(154240, 'ridgebreaker', ['chassis-shoulder-autocannon'], 20);
        activateKilnDraftWind(state, sc.kilnMult);
        const em = state.expansionMods!;
        em.shoulderAmmoCharges = 1;
        em.shoulderTurretRangePx = 600;
        const deployable: DeployableEntity = {
          id: 5511,
          kind: 'shoulder_autocannon',
          x: 160,
          y: 440,
          radius: 14,
          permanent: true,
          remainingTicks: 9999,
          maxTicks: 9999,
          actionCooldownTicks: 0,
          relayCooldownTicks: 0,
          hp: 0,
          maxHp: 0,
          createdAtTick: 0,
          side: -1,
        };
        state.deployables = [deployable];
        const target = makeAsher({
          id: 2401,
          x: 340,
          y: 400,
          radius: 6,
          hp: 5000,
          speed: sc.targetVy,
          vy: sc.targetVy,
        });
        state.ashers.push(target);
        if (sc.withLaw2) {
          state.ashers.push(makeAshencrownP2LawBoss({ id: 2402 }));
        }

        stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false, throttleTier: 0 });
        expect(state.projectiles.length, `${sc.label}: shoulder fired`).toBe(1);
        const p = state.projectiles[0]!;
        const spd = Math.hypot(p.vx, p.vy);
        const exp = expectedLeadDirection(deployable.x, deployable.y, target.x, 400, sc.targetVy, spd, sc.expectedMult);
        expect(p.vx / spd, `${sc.label}: nx`).toBeCloseTo(exp.nx, 4);
        expect(p.vy / spd, `${sc.label}: ny`).toBeCloseTo(exp.ny, 4);

        let hit = false;
        for (let t = 0; t < 25; t += 1) {
          if (stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false, throttleTier: 0 }).some((e) => e.type === 'hit' && e.targetId === target.id)) {
            hit = true;
            break;
          }
        }
        expect(hit, `${sc.label}: shoulder projectile hits moving target`).toBe(true);
      }
    });
  });

  // =========================================================================
  // R154-4 [P2]: #32 Choke Bore Sabot consumes shotHeatPerProjectile
  // =========================================================================
  describe('R154-4 [P2]: #32 Choke Bore Sabot single-consume shotHeatPerProjectile on returning_blade', () => {
    it('refunds strictly 1x chokeBoreFirstPierceHeatRefundRatio (NOT 2x) across outbound + hover-reset + return passes, clears shotHeatPerProjectile immediately, and preserves mid-flight JSON round-trip determinism', () => {
      const state = makeSim(154401, 'tidereel', [], 5);
      const shotHeat = 10;
      state.turret.spec = {
        ...state.turret.spec,
        heatPerShot: shotHeat,
        maxHeat: 100,
        pierce: 4,
        coolRate: 0,
        overheatCoolRate: 0,
        critChance: 0,
        knockback: 0,
        spreadRad: 0,
        heatSpreadRad: 0,
        blastRadius: 0, // Straight return along x=TURRET_X so both targets are cleanly pierced outbound AND return
        fuseSec: 0.1,
      };
      // Enable live #32 Choke Bore Sabot modifiers derived from state.expansionMods! on tidereel (returning_blade)
      const refundRatio = applyLiveChokeBoreModsForBladeTest(state);
      const expectedRefund = Number((shotHeat * refundRatio).toFixed(4));

      const startHeat = 40;
      state.turret.heat = startHeat;
      state.turret.fireCooldown = 0;

      // Two high-HP enemies in column along outbound and return trajectory
      const e1 = makeAsher({ id: 4001, x: TURRET_X, y: 660, radius: 22, hp: 5000 });
      const e2 = makeAsher({ id: 4002, x: TURRET_X, y: 520, radius: 22, hp: 5000 });
      state.ashers.push(e1, e2);

      // Fire 1 returning_blade shot straight up toward y=380
      stepSim(state, { aimX: TURRET_X, aimY: 380, holdFire: true, throttleTier: 1 });
      expect(state.projectiles.length).toBe(1);
      expect(state.projectiles[0]!.delivery).toBe('returning_blade');
      expect(state.projectiles[0]!.shotHeatPerProjectile).toBeCloseTo(shotHeat, 6);
      expect(state.turret.heat).toBeCloseTo(startHeat + shotHeat, 4);

      // Step until blade enters 'hover' after piercing BOTH e1 and e2 outbound
      let outboundHits = 0;
      for (let t = 0; t < 40; t += 1) {
        const evs = stepSim(state, { aimX: TURRET_X, aimY: 380, holdFire: false, throttleTier: 1 });
        outboundHits += evs.filter((e) => e.type === 'hit').length;
        if (state.projectiles[0]?.bladePhase === 'hover') {
          break;
        }
      }
      expect(outboundHits).toBe(2);
      expect(state.projectiles[0]?.bladePhase).toBe('hover');
      // Immediately after outbound 1st-pierce refund: exactly 1x refundRatio * shotHeat refunded
      expect(state.turret.heat).toBeCloseTo(startHeat + shotHeat - expectedRefund, 4);
      const shotHeatAfterOutboundFirstPierce = state.projectiles[0]!.shotHeatPerProjectile;

      // Mid-flight JSON round-trip clone during hover (before hover -> return reset sets piercedCount = 0!)
      const cloned = JSON.parse(JSON.stringify(state)) as SimState;
      expect(hashSimState(cloned)).toBe(hashSimState(state));

      // Continue both live and round-tripped states through hover -> return pass (hitting e2 and e1 again!)
      let returnHitsLive = 0;
      let returnHitsClone = 0;
      for (let t = 0; t < 80; t += 1) {
        const evLive = stepSim(state, { aimX: TURRET_X, aimY: 380, holdFire: false, throttleTier: 1 });
        const evClone = stepSim(cloned, { aimX: TURRET_X, aimY: 380, holdFire: false, throttleTier: 1 });
        returnHitsLive += evLive.filter((e) => e.type === 'hit').length;
        returnHitsClone += evClone.filter((e) => e.type === 'hit').length;
        if (state.projectiles.length === 0 && cloned.projectiles.length === 0) {
          break;
        }
      }

      // Return pass hit BOTH enemies again (piercedCount went 0 -> 1 -> 2 on return)
      expect(returnHitsLive).toBe(2);
      expect(returnHitsClone).toBe(2);
      // Total heat refunded MUST stay strictly 1x expectedRefund, NOT 2x!
      expect(state.turret.heat).toBeCloseTo(startHeat + shotHeat - expectedRefund, 4);
      expect(cloned.turret.heat).toBeCloseTo(startHeat + shotHeat - expectedRefund, 4);
      expect(shotHeatAfterOutboundFirstPierce).toBeUndefined();
      expect(hashSimState(cloned)).toBe(hashSimState(state));
    });

    it('still allows a returning_blade that hit only 1 enemy outbound to refund 1x chokeBoreFirstPierceHeatRefundRatio ONCE on return pass when it pierces 2 enemies returning', () => {
      const state = makeSim(154402, 'tidereel', [], 5);
      const shotHeat = 10;
      state.turret.spec = {
        ...state.turret.spec,
        heatPerShot: shotHeat,
        maxHeat: 100,
        pierce: 4,
        coolRate: 0,
        overheatCoolRate: 0,
        critChance: 0,
        knockback: 0,
        spreadRad: 0,
        heatSpreadRad: 0,
        fuseSec: 0.1,
      };
      const refundRatio = applyLiveChokeBoreModsForBladeTest(state);
      const expectedRefund = Number((shotHeat * refundRatio).toFixed(4));

      const startHeat = 40;
      state.turret.heat = startHeat;
      state.turret.fireCooldown = 0;

      // Single enemy on outbound center line; two enemies placed on curved return flank arc (left side for shot 1)
      const outboundOnly = makeAsher({ id: 4011, x: TURRET_X, y: 660, radius: 10, hp: 5000 });
      state.ashers.push(outboundOnly);

      stepSim(state, { aimX: TURRET_X, aimY: 380, holdFire: true, throttleTier: 1 });
      expect(state.projectiles[0]!.shotHeatPerProjectile).toBeCloseTo(shotHeat, 6);

      // Step until hover (outbound hit only 1 target -> piercedBeforeHit === 0 -> NO refund yet, shotHeatPerProjectile preserved)
      let outboundHits = 0;
      for (let t = 0; t < 40; t += 1) {
        outboundHits += stepSim(state, { aimX: TURRET_X, aimY: 380, holdFire: false, throttleTier: 1 }).filter(
          (e) => e.type === 'hit',
        ).length;
        if (state.projectiles[0]?.bladePhase === 'hover') {
          break;
        }
      }
      expect(outboundHits).toBe(1);
      expect(state.turret.heat).toBeCloseTo(startHeat + shotHeat, 4);
      expect(state.projectiles[0]!.shotHeatPerProjectile).toBeCloseTo(shotHeat, 6);

      // Add a 2nd target directly on return line so return pass hits 2 targets (piercedBeforeHit = 0, then 1)
      state.ashers.push(makeAsher({ id: 4012, x: TURRET_X - 18, y: 540, radius: 22, hp: 5000 }));
      outboundOnly.radius = 28; // Ensure return arc also sweeps outboundOnly

      let returnHits = 0;
      for (let t = 0; t < 80; t += 1) {
        returnHits += stepSim(state, { aimX: TURRET_X, aimY: 380, holdFire: false, throttleTier: 1 }).filter(
          (e) => e.type === 'hit',
        ).length;
        if (state.projectiles.length === 0) {
          break;
        }
      }
      expect(returnHits).toBe(2);
      // Refunded 1x expectedRefund ONCE on return pass
      expect(state.turret.heat).toBeCloseTo(startHeat + shotHeat - expectedRefund, 4);
    });

    it('[AL-R1-1] unconditionally clears shotHeatPerProjectile on outbound piercedBeforeHit === 1 at curHeat === 0 and grants 0 refund on return even after new heat is added', () => {
      const state = makeSim(154403, 'tidereel', [], 5);
      const shotHeat = 10;
      state.turret.spec = {
        ...state.turret.spec,
        heatPerShot: shotHeat,
        maxHeat: 100,
        pierce: 4,
        coolRate: 0,
        overheatCoolRate: 0,
        critChance: 0,
        knockback: 0,
        spreadRad: 0,
        heatSpreadRad: 0,
        blastRadius: 0,
        fuseSec: 0.1,
      };
      const refundRatio = applyLiveChokeBoreModsForBladeTest(state);
      expect(refundRatio).toBeGreaterThan(0);

      state.turret.heat = 0;
      state.turret.fireCooldown = 0;

      const e1 = makeAsher({ id: 4021, x: TURRET_X, y: 660, radius: 22, hp: 5000 });
      const e2 = makeAsher({ id: 4022, x: TURRET_X, y: 520, radius: 22, hp: 5000 });
      state.ashers.push(e1, e2);

      // Fire 1 returning_blade shot (heat becomes shotHeat, shotHeatPerProjectile === shotHeat)
      stepSim(state, { aimX: TURRET_X, aimY: 380, holdFire: true, throttleTier: 1 });
      expect(state.projectiles.length).toBe(1);
      expect(state.projectiles[0]!.piercedCount).toBe(0);
      expect(state.projectiles[0]!.shotHeatPerProjectile).toBeCloseTo(shotHeat, 6);

      // Flush turret heat to 0 before the outbound piercedBeforeHit === 1 hit lands
      state.turret.heat = 0;

      let outboundHits = 0;
      for (let t = 0; t < 40; t += 1) {
        const evs = stepSim(state, { aimX: TURRET_X, aimY: 380, holdFire: false, throttleTier: 1 });
        outboundHits += evs.filter((e) => e.type === 'hit').length;
        if (state.projectiles[0]?.bladePhase === 'hover') {
          break;
        }
      }
      expect(outboundHits).toBe(2);
      expect(state.projectiles[0]?.bladePhase).toBe('hover');
      expect(state.turret.heat).toBe(0);
      // Entitlement MUST be consumed unconditionally on outbound piercedBeforeHit === 1 even at curHeat === 0
      expect(state.projectiles[0]!.shotHeatPerProjectile).toBeUndefined();

      // Add fresh heat before return pass & verify mid-flight JSON round-trip parity
      const addedHeat = 50;
      state.turret.heat = addedHeat;
      const cloned = JSON.parse(JSON.stringify(state)) as SimState;
      expect(hashSimState(cloned)).toBe(hashSimState(state));

      let returnHitsLive = 0;
      let returnHitsClone = 0;
      for (let t = 0; t < 80; t += 1) {
        const evLive = stepSim(state, { aimX: TURRET_X, aimY: 380, holdFire: false, throttleTier: 1 });
        const evClone = stepSim(cloned, { aimX: TURRET_X, aimY: 380, holdFire: false, throttleTier: 1 });
        returnHitsLive += evLive.filter((e) => e.type === 'hit').length;
        returnHitsClone += evClone.filter((e) => e.type === 'hit').length;
        if (state.projectiles.length === 0 && cloned.projectiles.length === 0) {
          break;
        }
      }

      expect(returnHitsLive).toBe(2);
      expect(returnHitsClone).toBe(2);
      // Return pass MUST grant 0 refund (stays at addedHeat, NOT addedHeat - shotHeat * refundRatio)
      expect(state.turret.heat).toBeCloseTo(addedHeat, 4);
      expect(cloned.turret.heat).toBeCloseTo(addedHeat, 4);
      expect(hashSimState(cloned)).toBe(hashSimState(state));
    });

    it('[AL-R1-1] unconditionally clears shotHeatPerProjectile on outbound piercedBeforeHit === 1 while overheated === true and grants 0 refund on return after overheat clears with heat present', () => {
      const state = makeSim(154404, 'tidereel', [], 5);
      const shotHeat = 10;
      state.turret.spec = {
        ...state.turret.spec,
        heatPerShot: shotHeat,
        maxHeat: 100,
        pierce: 4,
        coolRate: 0,
        overheatCoolRate: 0,
        critChance: 0,
        knockback: 0,
        spreadRad: 0,
        heatSpreadRad: 0,
        blastRadius: 0,
        fuseSec: 0.1,
      };
      const refundRatio = applyLiveChokeBoreModsForBladeTest(state);
      expect(refundRatio).toBeGreaterThan(0);

      // Start at 90 heat so firing this 10-heat shot pushes turret to 100 and naturally enters overheated === true
      state.turret.heat = 90;
      state.turret.fireCooldown = 0;

      const e1 = makeAsher({ id: 4031, x: TURRET_X, y: 660, radius: 22, hp: 5000 });
      const e2 = makeAsher({ id: 4032, x: TURRET_X, y: 520, radius: 22, hp: 5000 });
      state.ashers.push(e1, e2);

      stepSim(state, { aimX: TURRET_X, aimY: 380, holdFire: true, throttleTier: 1 });
      expect(state.projectiles.length).toBe(1);
      expect(state.turret.overheated).toBe(true);
      expect(state.turret.heat).toBeCloseTo(100, 4);
      expect(state.projectiles[0]!.shotHeatPerProjectile).toBeCloseTo(shotHeat, 6);

      // Step outbound while turret remains overheated === true (pierces both e1 and e2)
      let outboundHits = 0;
      for (let t = 0; t < 40; t += 1) {
        const evs = stepSim(state, { aimX: TURRET_X, aimY: 380, holdFire: false, throttleTier: 1 });
        outboundHits += evs.filter((e) => e.type === 'hit').length;
        if (state.projectiles[0]?.bladePhase === 'hover') {
          break;
        }
      }
      expect(outboundHits).toBe(2);
      expect(state.projectiles[0]?.bladePhase).toBe('hover');
      expect(state.turret.overheated).toBe(true);
      // No refund while overheated, AND entitlement MUST still be unconditionally consumed!
      expect(state.turret.heat).toBeCloseTo(100, 4);
      expect(state.projectiles[0]!.shotHeatPerProjectile).toBeUndefined();

      // Clear overheat and set non-zero heat before return pass, verifying mid-flight JSON round-trip parity
      const postRecoverHeat = 50;
      state.turret.overheated = false;
      state.turret.heat = postRecoverHeat;
      const cloned = JSON.parse(JSON.stringify(state)) as SimState;
      expect(hashSimState(cloned)).toBe(hashSimState(state));

      let returnHitsLive = 0;
      let returnHitsClone = 0;
      for (let t = 0; t < 80; t += 1) {
        const evLive = stepSim(state, { aimX: TURRET_X, aimY: 380, holdFire: false, throttleTier: 1 });
        const evClone = stepSim(cloned, { aimX: TURRET_X, aimY: 380, holdFire: false, throttleTier: 1 });
        returnHitsLive += evLive.filter((e) => e.type === 'hit').length;
        returnHitsClone += evClone.filter((e) => e.type === 'hit').length;
        if (state.projectiles.length === 0 && cloned.projectiles.length === 0) {
          break;
        }
      }

      expect(returnHitsLive).toBe(2);
      expect(returnHitsClone).toBe(2);
      // Return pass MUST grant 0 refund (stays at postRecoverHeat)
      expect(state.turret.heat).toBeCloseTo(postRecoverHeat, 4);
      expect(cloned.turret.heat).toBeCloseTo(postRecoverHeat, 4);
      expect(hashSimState(cloned)).toBe(hashSimState(state));
    });
  });
});
