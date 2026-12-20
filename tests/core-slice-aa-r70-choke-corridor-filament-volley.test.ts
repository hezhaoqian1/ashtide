import { describe, expect, it } from 'vitest';
import {
  ALL_UPGRADE_CARDS,
  BATCH4A1_EXPANSION_CARDS,
  BATCH4B1_EXPANSION_CARDS,
  BATCH4B2_EXPANSION_CARDS,
} from '../src/data/cardsExpansion.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import {
  BOSS_CORRIDOR_HALF_WIDTH,
  DEFAULT_ASHER_SPEC,
  DEFENSE_LINE_Y,
  ROAD_LEFT,
  ROAD_RIGHT,
  TURRET_X,
  TURRET_Y,
  applyUpgradeCard,
  computeTwinBeamSameSpotDamageMultExpansion,
  createSimState,
  flushTwinBeamPendingVolleyIfReadyExpansion,
  hashSimState,
  onMainHitAsherExpansion,
  spawnAsherFromSpec,
  stepSim,
  turretDefToCreateSimOptions,
  type AnyUpgradeCardDef,
  type Asher,
  type AsherSpec,
  type Projectile,
  type SimEvent,
  type SimState,
  type TideConfig,
  type TideProvider,
} from '../src/sim/index.ts';

const FULL_CARD_POOL: readonly AnyUpgradeCardDef[] = [
  ...ALL_UPGRADE_CARDS,
  ...BATCH4A1_EXPANSION_CARDS,
  ...BATCH4B1_EXPANSION_CARDS,
  ...BATCH4B2_EXPANSION_CARDS,
];

function makeDormantTideProvider(): TideProvider {
  return (tide: number): TideConfig => ({
    tide,
    name: `Slice AA Dormant ${tide}`,
    isBossTide: false,
    intermissionTicks: 0,
    groups: [
      {
        startDelayTicks: 999_999,
        count: 1,
        spawnIntervalTicks: 999_999,
        spec: { ...DEFAULT_ASHER_SPEC, maxHp: 100, speed: 0 },
      },
    ],
  });
}

function makeBossArenaTideProvider(
  regularSpec: AsherSpec,
  count: number,
  options?: {
    readonly laneX?: readonly number[];
    readonly spawnIntervalTicks?: number;
    readonly bossDelayTicks?: number;
  },
): TideProvider {
  const bossDelayTicks = options?.bossDelayTicks ?? 120;
  const bossSpec: AsherSpec = {
    ...DEFAULT_ASHER_SPEC,
    id: 'boss-ironspine-test',
    name: 'Test Ironspine',
    maxHp: 50_000,
    maxShield: 1000,
    speed: 18,
    radius: 34,
    isBoss: true,
    tidebringerId: 'tidebringer-ironspine',
    formIndex: 1,
  };
  return (tide: number): TideConfig => ({
    tide,
    name: `Slice AA Boss Tide ${tide}`,
    isBossTide: true,
    intermissionTicks: 0,
    groups: [
      {
        startDelayTicks: 0,
        count,
        spawnIntervalTicks: options?.spawnIntervalTicks ?? 3,
        ...(options?.laneX !== undefined ? { laneX: options.laneX } : {}),
        spec: regularSpec,
      },
      {
        startDelayTicks: bossDelayTicks,
        count: 1,
        spawnIntervalTicks: 1,
        laneX: [TURRET_X],
        spec: bossSpec,
      },
    ],
  });
}

function injectAsher(state: SimState, overrides: Partial<Asher> = {}): Asher {
  const id = state.nextEntityId;
  state.nextEntityId += 1;
  const maxHp = overrides.maxHp ?? overrides.hp ?? 500;
  const asher: Asher = {
    id,
    kind: overrides.kind ?? 'ash-dragger',
    name: overrides.name ?? 'Test Asher',
    archetype: overrides.archetype ?? 'crawler',
    x: overrides.x ?? TURRET_X,
    y: overrides.y ?? DEFENSE_LINE_Y - 360,
    vx: overrides.vx ?? 0,
    vy: overrides.vy ?? overrides.speed ?? 0,
    radius: overrides.radius ?? 16,
    hp: overrides.hp ?? maxHp,
    maxHp,
    shield: overrides.shield ?? 0,
    maxShield: overrides.maxShield ?? overrides.shield ?? 0,
    armor: overrides.armor ?? 0,
    hardness: overrides.hardness ?? 0,
    speed: overrides.speed ?? 0,
    contactDamage: overrides.contactDamage ?? 10,
    reward: overrides.reward ?? 5,
    hitFlashMs: 0,
    kbResist: overrides.kbResist ?? 1,
    formIndex: overrides.formIndex ?? 0,
    isBoss: overrides.isBoss ?? false,
    ...(overrides.entranceComplete !== undefined
      ? { entranceComplete: overrides.entranceComplete }
      : {}),
    ...(overrides.tidebringerId !== undefined
      ? { tidebringerId: overrides.tidebringerId }
      : {}),
  };
  state.ashers.push(asher);
  return asher;
}

describe('Core Slice AA: R70-1 (#18 choke corridor flank compression) & R70-4 (#47 multi-pellet filament volley)', () => {
  it('[R70-1] compresses both free-lane and explicit-lane flanks inward toward Boss corridor edges under #18 without any corridor intrusion', () => {
    const radius = 14;
    const centerX = (ROAD_LEFT + ROAD_RIGHT) * 0.5; // 270
    const rawMinX = ROAD_LEFT + radius; // 64
    const rawMaxX = ROAD_RIGHT - radius; // 476
    const leftFlankMax = centerX - BOSS_CORRIDOR_HALF_WIDTH - radius; // 161
    const rightFlankMin = centerX + BOSS_CORRIDOR_HALF_WIDTH + radius; // 379

    const regularSpec: AsherSpec = {
      ...DEFAULT_ASHER_SPEC,
      id: 'slice-aa-grunt',
      maxHp: 200,
      maxShield: 100,
      speed: 45,
      radius,
    };

    const runBossTide = (withChoke: boolean): {
      readonly spawnXs: number[];
      readonly widthMult: number;
      readonly hash: string;
    } => {
      const state = createSimState(70101, {
        ...turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker),
        startTide: 5,
        totalTides: 5,
        maxHp: 1_000_000,
        enableUpgrades: false,
        tideProvider: makeBossArenaTideProvider(regularSpec, 60, {
          spawnIntervalTicks: 3,
          bossDelayTicks: 90,
        }),
      });
      if (withChoke) {
        expect(applyUpgradeCard(state, 'tide-narrow-choke', FULL_CARD_POOL)).toBe(true);
      }
      const seenIds = new Set<number>();
      const spawnXs: number[] = [];
      let sawWarningSpawns = 0;
      let sawEntranceSpawns = 0;
      for (let t = 0; t < 240; t += 1) {
        const warningActive = state.tideState.bossWarningTicksLeft > 0;
        const entranceActive = state.ashers.some(
          (a) => a.hp > 0 && a.isBoss && a.entranceComplete !== true,
        );
        const corridorActiveBeforeStep = warningActive || entranceActive;
        stepSim(state, { aimX: TURRET_X, aimY: 220, holdFire: false });
        for (const a of state.ashers) {
          if (a.isBoss || seenIds.has(a.id)) continue;
          seenIds.add(a.id);
          if (corridorActiveBeforeStep) {
            spawnXs.push(a.x);
            if (warningActive) sawWarningSpawns += 1;
            if (entranceActive) sawEntranceSpawns += 1;
          }
        }
      }
      expect(sawWarningSpawns).toBeGreaterThan(10);
      expect(sawEntranceSpawns).toBeGreaterThan(5);
      return {
        spawnXs,
        widthMult: state.cardMods.spawnWidthMultiplier,
        hash: hashSimState(state),
      };
    };

    const base = runBossTide(false);
    const chokedA = runBossTide(true);
    const chokedB = runBossTide(true);

    expect(chokedA.hash, 'R70-1 twin-run determinism with #18').toBe(chokedB.hash);
    expect(chokedA.widthMult).toBeLessThan(1);
    expect(chokedA.spawnXs.length).toBeGreaterThanOrEqual(30);

    const expectedLeftMin = leftFlankMax - (leftFlankMax - rawMinX) * chokedA.widthMult;
    const expectedRightMax = rightFlankMin + (rawMaxX - rightFlankMin) * chokedA.widthMult;

    // Baseline (spawnWidthMult === 1) must span into outer flanks outside the compressed band
    const baseOuterCount = base.spawnXs.filter(
      (x) => x < expectedLeftMin - 1e-4 || x > expectedRightMax + 1e-4,
    ).length;
    expect(
      baseOuterCount,
      'baseline Boss tide without #18 must use outer flank edges for contrast',
    ).toBeGreaterThan(5);

    // Choked (#18) must keep 100% Boss corridor clearance AND stay strictly inside compressed flank bands
    let leftCount = 0;
    let rightCount = 0;
    for (const x of chokedA.spawnXs) {
      const inLeftCompressed =
        x >= expectedLeftMin - 1e-6 && x <= leftFlankMax + 1e-6;
      const inRightCompressed =
        x >= rightFlankMin - 1e-6 && x <= expectedRightMax + 1e-6;
      expect(
        Math.abs(x - centerX),
        `regular unit at x=${x.toFixed(2)} must never intrude Boss corridor`,
      ).toBeGreaterThanOrEqual(BOSS_CORRIDOR_HALF_WIDTH + radius - 1e-6);
      expect(
        inLeftCompressed || inRightCompressed,
        `#18 unit at x=${x.toFixed(2)} must sit inside compressed left [${expectedLeftMin.toFixed(2)}, ${leftFlankMax.toFixed(2)}] or right [${rightFlankMin.toFixed(2)}, ${expectedRightMax.toFixed(2)}]`,
      ).toBe(true);
      if (inLeftCompressed) leftCount += 1;
      if (inRightCompressed) rightCount += 1;
    }
    expect(leftCount).toBeGreaterThan(5);
    expect(rightCount).toBeGreaterThan(5);

    // Explicit laneX during avoidCorridor=true + #18 must also compress inward without intruding Boss corridor
    const laneState = createSimState(70102, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID.ashlance),
      enableUpgrades: false,
      tideProvider: makeDormantTideProvider(),
    });
    expect(applyUpgradeCard(laneState, 'tide-narrow-choke', FULL_CARD_POOL)).toBe(true);
    const mult = laneState.cardMods.spawnWidthMultiplier;
    const leftExplicit = spawnAsherFromSpec(laneState, regularSpec, 105, [], undefined, false, false, true);
    const rightExplicit = spawnAsherFromSpec(laneState, regularSpec, 435, [], undefined, false, false, true);
    const innerLeftExplicit = spawnAsherFromSpec(laneState, regularSpec, 188, [], undefined, false, false, true);
    const innerRightExplicit = spawnAsherFromSpec(laneState, regularSpec, 352, [], undefined, false, false, true);

    expect(leftExplicit.x).toBeCloseTo(leftFlankMax + (105 - leftFlankMax) * mult, 4);
    expect(rightExplicit.x).toBeCloseTo(rightFlankMin + (435 - rightFlankMin) * mult, 4);
    expect(innerLeftExplicit.x).toBeCloseTo(leftFlankMax, 4);
    expect(innerRightExplicit.x).toBeCloseTo(rightFlankMin, 4);
    for (const unit of [leftExplicit, rightExplicit, innerLeftExplicit, innerRightExplicit]) {
      expect(Math.abs(unit.x - centerX)).toBeGreaterThanOrEqual(
        BOSS_CORRIDOR_HALF_WIDTH + radius - 1e-6,
      );
    }

    // Extreme narrow choke (0.05x) + Boss corridor never deadlocks and never violates Boss corridor
    const extremeState = createSimState(70103, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker),
      startTide: 5,
      totalTides: 5,
      maxHp: 1_000_000,
      enableUpgrades: false,
      tideProvider: makeBossArenaTideProvider(regularSpec, 14, {
        spawnIntervalTicks: 1,
        bossDelayTicks: 60,
      }),
    });
    extremeState.cardMods.spawnWidthMultiplier = 0.05;
    for (let t = 0; t < 780 && extremeState.phase === 'combat'; t += 1) {
      stepSim(extremeState, { aimX: TURRET_X, aimY: 220, holdFire: false });
    }
    expect(extremeState.tideState.pendingSpawns.length).toBe(0);
    for (const a of extremeState.ashers) {
      if (a.isBoss) continue;
      expect(Number.isFinite(a.x) && Number.isFinite(a.y)).toBe(true);
      expect(a.x).toBeGreaterThanOrEqual(ROAD_LEFT + a.radius - 1e-6);
      expect(a.x).toBeLessThanOrEqual(ROAD_RIGHT - a.radius + 1e-6);
    }

    // JSON round-trip parity mid-Boss-tide with #18 active
    const runRoundTrip = (splitTick: number): string => {
      let cur = createSimState(70104, {
        ...turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker),
        startTide: 5,
        totalTides: 5,
        maxHp: 1_000_000,
        enableUpgrades: false,
        tideProvider: makeBossArenaTideProvider(regularSpec, 30, {
          spawnIntervalTicks: 4,
          bossDelayTicks: 80,
        }),
      });
      expect(applyUpgradeCard(cur, 'tide-narrow-choke', FULL_CARD_POOL)).toBe(true);
      for (let t = 0; t < 150; t += 1) {
        if (t === splitTick) {
          cur = JSON.parse(JSON.stringify(cur)) as SimState;
        }
        stepSim(cur, { aimX: TURRET_X, aimY: 220, holdFire: false });
      }
      return hashSimState(cur);
    };
    expect(runRoundTrip(70)).toBe(runRoundTrip(-1));
  });

  it('[R70-4] #47 multi-pellet volleys (mawbore 5-pellet & ashlance+#01 3-beam) cleanly alternate 60px aim with 0 self-penalized volleys and consistent filaments', () => {
    const runAlternatingMultiPellet = (
      turretId: 'mawbore' | 'ashlance',
      withTrifurcate: boolean,
      targetY: number,
      targetVolleys: number,
      seed: number,
    ): {
      readonly volleysObserved: number;
      readonly penalizedVolleys: number;
      readonly filamentsSpawned: number;
      readonly aimedCenterHits: number;
      readonly penalizedCenterHits: number;
      readonly hash: string;
    } => {
      const state = createSimState(seed, {
        ...turretDefToCreateSimOptions(TURRET_BY_ID[turretId]),
        enableUpgrades: false,
        tideProvider: makeDormantTideProvider(),
      });
      state.tide = 5;
      if (withTrifurcate) {
        expect(applyUpgradeCard(state, 'ballistics-trifurcate-prism', FULL_CARD_POOL)).toBe(true);
      }
      expect(applyUpgradeCard(state, 'chassis-twin-beam-filament', FULL_CARD_POOL)).toBe(true);
      state.turret.spec = {
        ...state.turret.spec,
        damage: 100,
        critChance: 0,
        knockback: 0,
        heatPerShot: 0,
        optimalRangeMax: 2000,
        farRangeDamageMult: 1,
      };
      const expectedFullDmg = 100;

      // Two targets 60px apart (80u >= 40u minDist): outer pellets of Volley N overlap Volley N-1's target!
      const leftMob = injectAsher(state, {
        x: 240,
        y: targetY,
        hp: 100_000,
        maxHp: 100_000,
        armor: 0,
        speed: 0,
        vy: 0,
        radius: 22,
      });
      const rightMob = injectAsher(state, {
        x: 300,
        y: targetY,
        hp: 100_000,
        maxHp: 100_000,
        armor: 0,
        speed: 0,
        vy: 0,
        radius: 22,
      });

      let volleyIndex = 0;
      let lastCommittedVolley = 0;
      let penalizedVolleys = 0;
      let filamentsSpawned = 0;
      let aimedCenterHits = 0;
      let penalizedCenterHits = 0;
      const volleyTargetId = new Map<number, number>();

      for (let t = 0; t < 2400 && lastCommittedVolley < targetVolleys; t += 1) {
        const shouldFire =
          volleyIndex < targetVolleys && state.turret.fireCooldown <= 0;
        const aimRight = volleyIndex % 2 === 1;
        const aimMob = aimRight ? rightMob : leftMob;
        const shotsBefore = state.turret.shotsFired;
        const evs = stepSim(state, {
          holdFire: shouldFire,
          aimX: aimMob.x,
          aimY: aimMob.y,
          throttleTier: 1,
        });
        if (state.turret.shotsFired > shotsBefore) {
          volleyTargetId.set(state.turret.shotsFired, aimMob.id);
          volleyIndex += 1;
        }
        for (const e of evs) {
          if (e.type === 'filament_spawn') {
            filamentsSpawned += 1;
          }
          if (e.type === 'hit' && e.damage > 20) {
            const currentAimedId = volleyTargetId.get(state.turret.shotsFired);
            if (e.targetId === currentAimedId) {
              aimedCenterHits += 1;
              if (e.damage < expectedFullDmg * 0.9) {
                penalizedCenterHits += 1;
              }
            }
          }
        }
        const curVolley = state.expansionMods?.filamentLastVolleyId ?? 0;
        if (curVolley > lastCommittedVolley) {
          lastCommittedVolley = curVolley;
          if (state.expansionMods?.filamentLastVolleyPenalized === true) {
            penalizedVolleys += 1;
          }
        }
      }

      return {
        volleysObserved: lastCommittedVolley,
        penalizedVolleys,
        filamentsSpawned,
        aimedCenterHits,
        penalizedCenterHits,
        hash: hashSimState(state),
      };
    };

    // 1. mawbore (5 spread pellets) alternating 60px across 24 volleys
    const mawA = runAlternatingMultiPellet('mawbore', false, 500, 24, 70401);
    const mawB = runAlternatingMultiPellet('mawbore', false, 500, 24, 70401);
    expect(mawA.hash, 'R70-4 mawbore twin-run determinism').toBe(mawB.hash);
    expect(mawA.volleysObserved).toBe(24);
    expect(mawA.penalizedVolleys, 'mawbore alternating 60px must have 0 self-penalized volleys').toBe(0);
    expect(mawA.filamentsSpawned, 'mawbore alternating 60px must weave filaments consistently').toBeGreaterThanOrEqual(22);
    expect(mawA.aimedCenterHits).toBeGreaterThanOrEqual(24);
    expect(mawA.penalizedCenterHits, 'mawbore aimed center target must never be self-penalized').toBe(0);

    // 2. ashlance + #01 (3-beam split) alternating 60px across 39 volleys
    const lanceA = runAlternatingMultiPellet('ashlance', true, 560, 39, 70402);
    const lanceB = runAlternatingMultiPellet('ashlance', true, 560, 39, 70402);
    expect(lanceA.hash, 'R70-4 ashlance+#01 twin-run determinism').toBe(lanceB.hash);
    expect(lanceA.volleysObserved).toBe(39);
    expect(lanceA.penalizedVolleys, 'ashlance+#01 alternating 60px must have 0 self-penalized volleys').toBe(0);
    expect(lanceA.filamentsSpawned, 'ashlance+#01 alternating 60px must weave filaments (not 0/39!)').toBeGreaterThanOrEqual(37);
    expect(lanceA.aimedCenterHits).toBeGreaterThanOrEqual(39);
    expect(lanceA.penalizedCenterHits, 'ashlance+#01 aimed center target must never be self-penalized').toBe(0);
  });

  it('[R70-4] promotes cross-tick center pellet over earlier closer outer pellet, enforces exact 0.80x same-spot penalty (incl. packed row, pierce column & isolated Boss), and preserves JSON round-trip & tidereel parity', () => {
    // 1. Cross-tick promotion: outer-left target is CLOSER (y=580 -> hit first), center aimed target is FURTHER (y=460 -> hit ticks later!)
    const runCrossTick = (splitTick: number): {
      readonly filaments: number;
      readonly penalized: boolean;
      readonly lastX: number;
      readonly lastY: number;
      readonly hash: string;
    } => {
      let state = createSimState(70403, {
        ...turretDefToCreateSimOptions(TURRET_BY_ID.ashlance),
        enableUpgrades: false,
        tideProvider: makeDormantTideProvider(),
      });
      state.tide = 5;
      expect(applyUpgradeCard(state, 'ballistics-trifurcate-prism', FULL_CARD_POOL)).toBe(true);
      expect(applyUpgradeCard(state, 'chassis-twin-beam-filament', FULL_CARD_POOL)).toBe(true);
      state.turret.spec = {
        ...state.turret.spec,
        damage: 100,
        critChance: 0,
        knockback: 0,
        heatPerShot: 0,
        projectileSpeed: 900,
      };
      // Closer left mob at (240, 580), further right mob at (300, 460) -> dist = hypot(60, -120) = 134.16px in [30, 165]
      // When aiming at (300, 460), outer-left -11.5° beam passes near (235, 580) and hits closeMob ticks BEFORE center beam hits farMob!
      const closeLeftMob = injectAsher(state, {
        x: 238,
        y: 580,
        hp: 50_000,
        maxHp: 50_000,
        armor: 0,
        speed: 0,
        vy: 0,
        radius: 22,
      });
      const farRightMob = injectAsher(state, {
        x: 300,
        y: 460,
        hp: 50_000,
        maxHp: 50_000,
        armor: 0,
        speed: 0,
        vy: 0,
        radius: 22,
      });

      let filaments = 0;
      let firedV2 = false;
      for (let t = 0; t < 120; t += 1) {
        if (t === splitTick) {
          state = JSON.parse(JSON.stringify(state)) as SimState;
        }
        const fireV1 = t === 0;
        const fireV2 =
          !firedV2 &&
          (state.expansionMods?.filamentLastVolleyId ?? 0) === 1 &&
          state.turret.fireCooldown <= 0;
        if (fireV2) firedV2 = true;
        const evs = stepSim(state, {
          holdFire: fireV1 || fireV2,
          aimX: fireV2 ? farRightMob.x : closeLeftMob.x,
          aimY: fireV2 ? farRightMob.y : closeLeftMob.y,
          throttleTier: 1,
        });
        filaments += evs.filter((e) => e.type === 'filament_spawn').length;
      }
      return {
        filaments,
        penalized: state.expansionMods?.filamentLastVolleyPenalized === true,
        lastX: state.expansionMods?.filamentLastHitX ?? 0,
        lastY: state.expansionMods?.filamentLastHitY ?? 0,
        hash: hashSimState(state),
      };
    };

    const crossDirect = runCrossTick(-1);
    const crossRoundTrip = runCrossTick(44); // mid-flight between outer-left hit and center hit
    expect(crossRoundTrip.hash, 'R70-4 cross-tick JSON round-trip parity').toBe(crossDirect.hash);
    expect(crossDirect.filaments, 'cross-tick center promotion must spawn exactly 1 filament').toBe(1);
    expect(crossDirect.penalized).toBe(false);
    expect(crossDirect.lastX).toBeCloseTo(300, 1);
    expect(crossDirect.lastY).toBeCloseTo(460, 1);

    // 2. Same-spot firing on packed horizontal row with mawbore MUST still apply exact 0.80x penalty & spawn 0 filaments
    const sameSpotState = createSimState(70404, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID.mawbore),
      enableUpgrades: false,
      tideProvider: makeDormantTideProvider(),
    });
    sameSpotState.tide = 5;
    expect(applyUpgradeCard(sameSpotState, 'chassis-twin-beam-filament', FULL_CARD_POOL)).toBe(true);
    sameSpotState.turret.spec = {
      ...sameSpotState.turret.spec,
      damage: 100,
      critChance: 0,
      knockback: 0,
      heatPerShot: 0,
      optimalRangeMax: 2000,
      farRangeDamageMult: 1,
    };
    const centerMob = injectAsher(sameSpotState, { x: 270, y: 500, hp: 50_000, maxHp: 50_000, armor: 0, speed: 0, vy: 0, radius: 18 });
    injectAsher(sameSpotState, { x: 210, y: 500, hp: 50_000, maxHp: 50_000, armor: 0, speed: 0, vy: 0, radius: 18 });
    injectAsher(sameSpotState, { x: 330, y: 500, hp: 50_000, maxHp: 50_000, armor: 0, speed: 0, vy: 0, radius: 18 });
    injectAsher(sameSpotState, { x: 270, y: 400, hp: 50_000, maxHp: 50_000, armor: 0, speed: 0, vy: 0, radius: 18 }); // pierce behind

    const centerHits: number[] = [];
    let sameSpotFilaments = 0;
    let firedSecondSame = false;
    for (let t = 0; t < 120; t += 1) {
      const fire2 =
        !firedSecondSame &&
        (sameSpotState.expansionMods?.filamentLastVolleyId ?? 0) === 1 &&
        sameSpotState.turret.fireCooldown <= 0;
      if (fire2) firedSecondSame = true;
      const evs = stepSim(sameSpotState, {
        holdFire: t === 0 || fire2,
        aimX: centerMob.x,
        aimY: centerMob.y,
        throttleTier: 1,
      });
      sameSpotFilaments += evs.filter((e) => e.type === 'filament_spawn').length;
      for (const e of evs) {
        if (e.type === 'hit' && e.targetId === centerMob.id) centerHits.push(e.damage);
      }
    }
    expect(firedSecondSame).toBe(true);
    expect(sameSpotFilaments, 'stationary same-spot multi-pellet fire must spawn 0 filaments even with side/pierce mobs').toBe(0);
    expect(sameSpotState.expansionMods?.filamentLastVolleyPenalized).toBe(true);
    expect(centerHits.length).toBeGreaterThanOrEqual(2);
    expect(centerHits[0]).toBeCloseTo(100, 1);
    expect(centerHits[centerHits.length - 1]).toBeCloseTo(80, 1);

    // 3. Isolated Boss aim-wiggle anti-exploit: wiggling aim ±35px across a lone Boss must NEVER spawn air filaments or bypass 0.80x
    const bossState = createSimState(70405, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID.mawbore),
      enableUpgrades: false,
      tideProvider: makeDormantTideProvider(),
    });
    bossState.tide = 5;
    expect(applyUpgradeCard(bossState, 'chassis-twin-beam-filament', FULL_CARD_POOL)).toBe(true);
    bossState.turret.spec = {
      ...bossState.turret.spec,
      damage: 100,
      critChance: 0,
      knockback: 0,
      heatPerShot: 0,
      optimalRangeMax: 2000,
      farRangeDamageMult: 1,
    };
    const loneBoss = injectAsher(bossState, {
      x: TURRET_X,
      y: 500,
      hp: 50_000,
      maxHp: 50_000,
      armor: 0,
      speed: 0,
      vy: 0,
      radius: 34,
      isBoss: true,
      entranceComplete: true,
    });
    let bossFilaments = 0;
    let firedSecondBoss = false;
    const bossV2Hits: number[] = [];
    for (let t = 0; t < 120; t += 1) {
      const fire2 =
        !firedSecondBoss &&
        (bossState.expansionMods?.filamentLastVolleyId ?? 0) === 1 &&
        bossState.turret.fireCooldown <= 0;
      if (fire2) firedSecondBoss = true;
      const evs = stepSim(bossState, {
        holdFire: t === 0 || fire2,
        aimX: fire2 ? TURRET_X + 35 : TURRET_X - 35,
        aimY: 500,
        throttleTier: 1,
      });
      bossFilaments += evs.filter((e) => e.type === 'filament_spawn').length;
      if (firedSecondBoss) {
        for (const e of evs) {
          if (e.type === 'hit' && e.targetId === loneBoss.id) bossV2Hits.push(e.damage);
        }
      }
    }
    expect(firedSecondBoss).toBe(true);
    expect(bossFilaments, 'wiggling aim on lone Boss must spawn 0 filaments').toBe(0);
    expect(bossState.expansionMods?.filamentLastVolleyPenalized).toBe(true);
    expect(bossV2Hits.length).toBeGreaterThan(0);
    for (const dmg of bossV2Hits) {
      expect(dmg).toBeCloseTo(80, 1);
    }

    // 4. Single-pellet tidereel outbound/return & out-of-order V1/V2 parity remains intact
    const reelState = createSimState(70406, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID.tidereel),
      enableUpgrades: false,
      tideProvider: makeDormantTideProvider(),
    });
    reelState.tide = 5;
    expect(applyUpgradeCard(reelState, 'chassis-twin-beam-filament', FULL_CARD_POOL)).toBe(true);
    reelState.turret.spec = {
      ...reelState.turret.spec,
      damage: 100,
      critChance: 0,
      spreadRad: 0,
      heatSpreadRad: 0,
      knockback: 0,
      fireRate: 3.0,
    };
    const rMobA = injectAsher(reelState, { x: TURRET_X - 50, y: 260, hp: 5000, maxHp: 5000, speed: 0, vy: 0, radius: 22 });
    const rMobB = injectAsher(reelState, { x: TURRET_X + 50, y: 260, hp: 5000, maxHp: 5000, speed: 0, vy: 0, radius: 22 });
    let reelFilaments = 0;
    let reelV2Fired = false;
    for (let t = 0; t < 240; t += 1) {
      const fireV2 =
        !reelV2Fired &&
        (reelState.expansionMods?.filamentLastVolleyId ?? 0) === 1 &&
        reelState.turret.fireCooldown <= 0;
      if (fireV2) reelV2Fired = true;
      const evs = stepSim(reelState, {
        holdFire: t === 0 || fireV2,
        aimX: fireV2 ? rMobB.x : rMobA.x,
        aimY: 260,
        throttleTier: 1,
      });
      reelFilaments += evs.filter((e) => e.type === 'filament_spawn').length;
    }
    expect(reelV2Fired).toBe(true);
    expect(reelFilaments).toBe(1);
    expect(reelState.expansionMods?.filamentLastVolleyId).toBe(2);
  });

  it('[R70-4][P1] blocks stationary Boss + closer escort cross-tick anchor ping-pong on both mawbore and ashlance+#01 (0 filaments, exact 0.80x on V2..V10)', () => {
    const runStationaryBossEscort = (config: {
      readonly turretId: 'mawbore' | 'ashlance';
      readonly withTrifurcate: boolean;
      readonly bossY: number;
      readonly escortX: number;
      readonly escortY: number;
      readonly seed: number;
    }): {
      readonly filaments: number;
      readonly bossHits: ReadonlyArray<{ readonly volley: number; readonly damage: number }>;
      readonly escortHits: number;
      readonly lastVolleyId: number;
      readonly lastPenalized: boolean;
      readonly lastHitX: number;
      readonly lastHitY: number;
      readonly hash: string;
    } => {
      const state = createSimState(config.seed, {
        ...turretDefToCreateSimOptions(TURRET_BY_ID[config.turretId]),
        enableUpgrades: false,
        tideProvider: makeDormantTideProvider(),
      });
      state.tide = 5;
      if (config.withTrifurcate) {
        expect(applyUpgradeCard(state, 'ballistics-trifurcate-prism', FULL_CARD_POOL)).toBe(true);
      }
      expect(applyUpgradeCard(state, 'chassis-twin-beam-filament', FULL_CARD_POOL)).toBe(true);
      state.turret.spec = {
        ...state.turret.spec,
        damage: 100,
        critChance: 0,
        knockback: 0,
        heatPerShot: 0,
        optimalRangeMax: 2000,
        farRangeDamageMult: 1,
      };
      const boss = injectAsher(state, {
        x: TURRET_X,
        y: config.bossY,
        hp: 500_000,
        maxHp: 500_000,
        armor: 0,
        speed: 0,
        vy: 0,
        radius: 34,
        isBoss: true,
        entranceComplete: true,
      });
      const escort = injectAsher(state, {
        x: config.escortX,
        y: config.escortY,
        hp: 500_000,
        maxHp: 500_000,
        armor: 0,
        speed: 0,
        vy: 0,
        radius: 22,
      });

      const targetVolleys = 10;
      let firedVolleys = 0;
      let filaments = 0;
      const bossHits: Array<{ readonly volley: number; readonly damage: number }> = [];
      let escortHits = 0;
      for (let t = 0; t < 1800; t += 1) {
        const shouldFire = firedVolleys < targetVolleys && state.turret.fireCooldown <= 0;
        const shotsBefore = state.turret.shotsFired;
        const evs = stepSim(state, {
          holdFire: shouldFire,
          aimX: boss.x,
          aimY: boss.y,
          throttleTier: 1,
        });
        if (state.turret.shotsFired > shotsBefore) {
          firedVolleys += 1;
        }
        for (const e of evs) {
          if (e.type === 'filament_spawn') {
            filaments += 1;
          }
          if (e.type === 'hit') {
            if (e.targetId === boss.id) {
              bossHits.push({ volley: state.turret.shotsFired, damage: e.damage });
            } else if (e.targetId === escort.id) {
              escortHits += 1;
            }
          }
        }
        if (
          firedVolleys >= targetVolleys &&
          state.projectiles.length === 0 &&
          (state.expansionMods?.filamentLastVolleyId ?? 0) >= targetVolleys
        ) {
          break;
        }
      }
      return {
        filaments,
        bossHits,
        escortHits,
        lastVolleyId: state.expansionMods?.filamentLastVolleyId ?? 0,
        lastPenalized: state.expansionMods?.filamentLastVolleyPenalized === true,
        lastHitX: state.expansionMods?.filamentLastHitX ?? 0,
        lastHitY: state.expansionMods?.filamentLastHitY ?? 0,
        hash: hashSimState(state),
      };
    };

    const maw = runStationaryBossEscort({
      turretId: 'mawbore',
      withTrifurcate: false,
      bossY: 500,
      escortX: 230,
      escortY: 620,
      seed: 70411,
    });
    const mawTwin = runStationaryBossEscort({
      turretId: 'mawbore',
      withTrifurcate: false,
      bossY: 500,
      escortX: 230,
      escortY: 620,
      seed: 70411,
    });
    expect(maw.hash, 'mawbore stationary Boss+escort determinism').toBe(mawTwin.hash);
    expect(maw.escortHits, 'closer escort must actually be struck by outer pellets').toBeGreaterThanOrEqual(10);
    expect(maw.lastVolleyId).toBe(10);
    expect(maw.filaments, 'mawbore fixed cursor on Boss+closer escort must spawn 0 filaments').toBe(0);
    expect(maw.lastPenalized).toBe(true);
    expect(maw.lastHitX).toBeCloseTo(TURRET_X, 1);
    expect(maw.lastHitY).toBeCloseTo(500, 1);
    expect(maw.bossHits.length).toBeGreaterThanOrEqual(10);
    const mawV1Hits = maw.bossHits.filter((h) => h.volley === 1);
    const mawLaterHits = maw.bossHits.filter((h) => h.volley >= 2);
    expect(mawV1Hits.length).toBeGreaterThanOrEqual(1);
    expect(mawLaterHits.length).toBeGreaterThanOrEqual(9);
    for (const h of mawV1Hits) {
      expect(h.damage).toBeCloseTo(100, 1);
    }
    for (const h of mawLaterHits) {
      expect(h.damage, `mawbore Boss volley #${h.volley} hit must be 80 (0.80x), never 100`).toBeCloseTo(80, 1);
    }

    const lance = runStationaryBossEscort({
      turretId: 'ashlance',
      withTrifurcate: true,
      bossY: 460,
      escortX: 220,
      escortY: 600,
      seed: 70412,
    });
    const lanceTwin = runStationaryBossEscort({
      turretId: 'ashlance',
      withTrifurcate: true,
      bossY: 460,
      escortX: 220,
      escortY: 600,
      seed: 70412,
    });
    expect(lance.hash, 'ashlance+#01 stationary Boss+escort determinism').toBe(lanceTwin.hash);
    expect(lance.escortHits, 'closer escort must actually be struck by side beam').toBeGreaterThanOrEqual(10);
    expect(lance.lastVolleyId).toBe(10);
    expect(lance.filaments, 'ashlance+#01 fixed cursor on Boss+closer escort must spawn 0 filaments').toBe(0);
    expect(lance.lastPenalized).toBe(true);
    expect(lance.lastHitX).toBeCloseTo(TURRET_X, 1);
    expect(lance.lastHitY).toBeCloseTo(460, 1);
    expect(lance.bossHits.length).toBeGreaterThanOrEqual(10);
    const lanceV1Hits = lance.bossHits.filter((h) => h.volley === 1);
    const lanceLaterHits = lance.bossHits.filter((h) => h.volley >= 2);
    expect(lanceV1Hits.length).toBeGreaterThanOrEqual(1);
    expect(lanceLaterHits.length).toBeGreaterThanOrEqual(9);
    for (const h of lanceV1Hits) {
      expect(h.damage).toBeCloseTo(100, 1);
    }
    for (const h of lanceLaterHits) {
      expect(h.damage, `ashlance+#01 Boss volley #${h.volley} hit must be 80 (0.80x), never 100`).toBeCloseTo(80, 1);
    }
  });

  it('[R70-4][P1] eliminates Boss-vs-flank anchor ping-pong on unmodified real Tide 5 (seed 12345, AFK cursor (270, 450))', () => {
    const runRealTide5Afk = (
      turretId: 'mawbore' | 'ashlance',
      withTrifurcate: boolean,
    ): {
      readonly bossCenterVolleys: number;
      readonly bossFlankPingPongFilaments: number;
      readonly bossStolenAnchorVolleys: number;
      readonly hash: string;
    } => {
      const state = createSimState(12345, {
        ...turretDefToCreateSimOptions(TURRET_BY_ID[turretId]),
        startTide: 5,
        totalTides: 5,
        maxHp: 1_000_000,
        enableUpgrades: false,
      });
      if (withTrifurcate) {
        expect(applyUpgradeCard(state, 'ballistics-trifurcate-prism', FULL_CARD_POOL)).toBe(true);
      }
      expect(applyUpgradeCard(state, 'chassis-twin-beam-filament', FULL_CARD_POOL)).toBe(true);

      let bossCenterVolleys = 0;
      let bossFlankPingPongFilaments = 0;
      let bossStolenAnchorVolleys = 0;
      let prevCommittedVolley = 0;
      let bossHitSinceLastCommit = false;
      let bossCommittedOnce = false;

      for (let t = 0; t < 2400 && state.phase === 'combat'; t += 1) {
        const bossBefore = state.ashers.find(
          (a) => a.hp > 0 && a.isBoss && a.entranceComplete === true && (a.phaseTransitionTicks ?? 0) <= 0,
        );
        const evs = stepSim(state, {
          holdFire: true,
          aimX: TURRET_X,
          aimY: 450,
          throttleTier: 1,
        });
        const bossNow =
          state.ashers.find(
            (a) => a.hp > 0 && a.isBoss && a.entranceComplete === true && (a.phaseTransitionTicks ?? 0) <= 0,
          ) ?? bossBefore;

        for (const e of evs) {
          if (e.type === 'hit' && bossNow !== undefined && e.targetId === bossNow.id) {
            bossHitSinceLastCommit = true;
          }
          if (e.type === 'filament_spawn' && bossNow !== undefined && bossCommittedOnce) {
            const p1NearBossAxis = Math.abs(e.x1 - TURRET_X) <= bossNow.radius + 8;
            const p2NearBossAxis = Math.abs(e.x2 - TURRET_X) <= bossNow.radius + 8;
            const p1Flank = Math.abs(e.x1 - TURRET_X) >= bossNow.radius + 16;
            const p2Flank = Math.abs(e.x2 - TURRET_X) >= bossNow.radius + 16;
            if ((p1NearBossAxis && p2Flank) || (p2NearBossAxis && p1Flank)) {
              bossFlankPingPongFilaments += 1;
            }
          }
        }

        const curVolley = state.expansionMods?.filamentLastVolleyId ?? 0;
        if (curVolley > prevCommittedVolley) {
          prevCommittedVolley = curVolley;
          if (bossNow !== undefined && bossHitSinceLastCommit) {
            bossCenterVolleys += 1;
            bossCommittedOnce = true;
            const commitX = state.expansionMods?.filamentLastHitX ?? 0;
            if (Math.abs(commitX - TURRET_X) >= bossNow.radius + 16) {
              bossStolenAnchorVolleys += 1;
            }
          }
          bossHitSinceLastCommit = false;
        }
      }
      return {
        bossCenterVolleys,
        bossFlankPingPongFilaments,
        bossStolenAnchorVolleys,
        hash: hashSimState(state),
      };
    };

    const mawT5 = runRealTide5Afk('mawbore', false);
    const mawT5B = runRealTide5Afk('mawbore', false);
    expect(mawT5.hash, 'real Tide 5 mawbore determinism').toBe(mawT5B.hash);
    expect(mawT5.bossCenterVolleys, 'real Tide 5 mawbore must engage Boss').toBeGreaterThanOrEqual(5);
    expect(mawT5.bossFlankPingPongFilaments, 'real Tide 5 mawbore must have 0 Boss<->flank ping-pong filaments').toBe(0);
    expect(mawT5.bossStolenAnchorVolleys, 'real Tide 5 mawbore Boss volley anchors must never be stolen by flanks').toBe(0);

    const lanceT5 = runRealTide5Afk('ashlance', true);
    const lanceT5B = runRealTide5Afk('ashlance', true);
    expect(lanceT5.hash, 'real Tide 5 ashlance+#01 determinism').toBe(lanceT5B.hash);
    expect(lanceT5.bossCenterVolleys, 'real Tide 5 ashlance+#01 must engage Boss').toBeGreaterThanOrEqual(5);
    expect(lanceT5.bossFlankPingPongFilaments, 'real Tide 5 ashlance+#01 must have 0 Boss<->flank ping-pong filaments').toBe(0);
    expect(lanceT5.bossStolenAnchorVolleys, 'real Tide 5 ashlance+#01 Boss volley anchors must never be stolen by flanks').toBe(0);
  });

  it('[R70-4][P1] falls back cleanly when center pellet misses into air and preserves mid-flight JSON round-trip hash parity', () => {
    const runCenterMissFallback = (splitWhilePending: boolean): {
      readonly sawPendingMidFlight: boolean;
      readonly filaments: number;
      readonly lastVolleyId: number;
      readonly pendingCleared: boolean;
      readonly lastHitX: number;
      readonly lastHitY: number;
      readonly hash: string;
    } => {
      let state = createSimState(70413, {
        ...turretDefToCreateSimOptions(TURRET_BY_ID.ashlance),
        enableUpgrades: false,
        tideProvider: makeDormantTideProvider(),
      });
      state.tide = 5;
      expect(applyUpgradeCard(state, 'ballistics-trifurcate-prism', FULL_CARD_POOL)).toBe(true);
      expect(applyUpgradeCard(state, 'chassis-twin-beam-filament', FULL_CARD_POOL)).toBe(true);
      state.turret.spec = {
        ...state.turret.spec,
        damage: 100,
        critChance: 0,
        knockback: 0,
        heatPerShot: 0,
        projectileSpeed: 900,
        range: 980,
      };
      // V1 aims at Mob A (235, 440) -> center beam hits Mob A.
      // V2 aims straight up (270, 400) -> center beam AND -11.5° left beam miss into empty air
      // (Mob A sits cleanly between left beam x=191 and center x=270), while +11.5° right beam hits Mob B (325, 560)!
      // Distance(Mob A, Mob B) = hypot(90, 120) = 150px in [30, 165].
      const mobA = injectAsher(state, { x: 235, y: 440, hp: 50_000, maxHp: 50_000, speed: 0, vy: 0, radius: 16 });
      injectAsher(state, { x: 325, y: 560, hp: 50_000, maxHp: 50_000, speed: 0, vy: 0, radius: 24 });

      let firedV2 = false;
      let sawPendingMidFlight = false;
      let didRoundTrip = false;
      let filaments = 0;

      for (let t = 0; t < 240; t += 1) {
        const fireV1 = t === 0;
        const fireV2 =
          !firedV2 &&
          (state.expansionMods?.filamentLastVolleyId ?? 0) === 1 &&
          state.turret.fireCooldown <= 0;
        if (fireV2) firedV2 = true;
        const evs = stepSim(state, {
          holdFire: fireV1 || fireV2,
          aimX: fireV2 ? TURRET_X : mobA.x,
          aimY: fireV2 ? 400 : mobA.y,
          throttleTier: 1,
        });
        filaments += evs.filter((e) => e.type === 'filament_spawn').length;

        const pendingId = state.expansionMods?.filamentPendingVolleys?.[0] ?? 0;
        if (pendingId === 2) {
          sawPendingMidFlight = true;
          expect(state.expansionMods?.filamentLastVolleyId).toBe(1);
          if (splitWhilePending && !didRoundTrip) {
            state = JSON.parse(JSON.stringify(state)) as SimState;
            didRoundTrip = true;
          }
        }
      }

      return {
        sawPendingMidFlight,
        filaments,
        lastVolleyId: state.expansionMods?.filamentLastVolleyId ?? 0,
        pendingCleared: (state.expansionMods?.filamentPendingVolleys?.length ?? 0) === 0,
        lastHitX: state.expansionMods?.filamentLastHitX ?? 0,
        lastHitY: state.expansionMods?.filamentLastHitY ?? 0,
        hash: hashSimState(state),
      };
    };

    const direct = runCenterMissFallback(false);
    const roundTrip = runCenterMissFallback(true);
    expect(direct.sawPendingMidFlight, 'outer hit must defer to pending while center pellet is still flying').toBe(true);
    expect(roundTrip.sawPendingMidFlight).toBe(true);
    expect(roundTrip.hash, 'mid-flight pending JSON round-trip must produce identical hash').toBe(direct.hash);
    expect(direct.filaments, 'deferred outer hit must still spawn 1 filament after missed center despawns').toBe(1);
    expect(direct.lastVolleyId).toBe(2);
    expect(direct.pendingCleared).toBe(true);
    expect(direct.lastHitX).toBeCloseTo(325, 1);
    expect(direct.lastHitY).toBeCloseTo(560, 1);
  });

  it('[R70-4][P2] does not prematurely split Volley 2 when an older stray Volley 1 projectile is interleaved [V2_outer, V1_stray, V2_center]', () => {
    const state = createSimState(70414, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID.ashlance),
      enableUpgrades: false,
      tideProvider: makeDormantTideProvider(),
    });
    state.tide = 5;
    expect(applyUpgradeCard(state, 'ballistics-trifurcate-prism', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(state, 'chassis-twin-beam-filament', FULL_CARD_POOL)).toBe(true);

    // V1 already committed at Mob A (240, 500).
    // Mob D at (190, 500) is 50px left of Mob A (>= 30px) -> hit by V2_outer!
    // Mob B at (300, 500) is 60px right of Mob A (>= 30px) -> aimed target hit by V2_center!
    // Mob C at (140, 400) -> hit by interleaved older V1_stray!
    injectAsher(state, { x: 240, y: 500, hp: 50_000, maxHp: 50_000, speed: 0, vy: 0, radius: 18 });
    injectAsher(state, { x: 190, y: 500, hp: 50_000, maxHp: 50_000, speed: 0, vy: 0, radius: 18 });
    injectAsher(state, { x: 300, y: 500, hp: 50_000, maxHp: 50_000, speed: 0, vy: 0, radius: 18 });
    injectAsher(state, { x: 140, y: 400, hp: 50_000, maxHp: 50_000, speed: 0, vy: 0, radius: 18 });

    const em = state.expansionMods!;
    em.filamentLastVolleyId = 1;
    em.filamentLastHitX = 240;
    em.filamentLastHitY = 500;
    em.filamentLastHitTick = state.tick;
    em.filamentLastVolleyPenalized = false;

    const aimAtB = Math.round(Math.atan2(500 - TURRET_Y, 300 - TURRET_X) * 10_000) / 10_000;
    const aimAtA = Math.round(Math.atan2(500 - TURRET_Y, 240 - TURRET_X) * 10_000) / 10_000;
    const outerAngle = Math.atan2(500 - TURRET_Y, 190 - TURRET_X);
    const strayAngle = Math.atan2(400 - TURRET_Y, 140 - TURRET_X);
    const speed = 1200;

    const makeProj = (
      id: number,
      targetX: number,
      targetY: number,
      angle: number,
      volleyId: number,
      volleyAimAngle: number,
    ): Projectile => {
      const vx = Math.cos(angle) * speed;
      const vy = Math.sin(angle) * speed;
      return {
        id,
        weaponId: 'ashlance',
        x: targetX - vx * (1 / 120),
        y: targetY - vy * (1 / 120),
        prevX: targetX - vx * (1 / 120),
        prevY: targetY - vy * (1 / 120),
        vx,
        vy,
        radius: 6,
        damage: 100,
        baseDamage: 100,
        isCrit: false,
        inRedline: false,
        inLaw3Hot: false,
        pierceLeft: 0,
        piercedCount: 0,
        bouncesLeft: 0,
        bouncedCount: 0,
        armorShredBonus: 0,
        hitIds: [],
        lifeTicks: 1,
        volleyId,
        volleyAimAngle,
        originX: TURRET_X,
        originY: TURRET_Y,
      };
    };

    // Exact interleaved order [V2_outer, V1_stray, V2_center]
    state.projectiles.push(
      makeProj(9001, 190, 500, outerAngle, 2, aimAtB),
      makeProj(9002, 140, 400, strayAngle, 1, aimAtA),
      makeProj(9003, 300, 500, aimAtB, 2, aimAtB),
    );

    const evs = stepSim(state, { holdFire: false, aimX: 300, aimY: 500, throttleTier: 1 });
    const spawned = evs.filter((e) => e.type === 'filament_spawn');
    expect(spawned.length, 'must spawn exactly 1 filament from V1 -> V2_center').toBe(1);
    const f = spawned[0]!;
    if (f.type === 'filament_spawn') {
      expect(f.x1).toBeCloseTo(240, 1);
      expect(f.y1).toBeCloseTo(500, 1);
      expect(f.x2, 'interleaved V1_stray must NOT prematurely commit V2_outer (x=190)').toBeCloseTo(300, 1);
      expect(f.y2).toBeCloseTo(500, 1);
    }
    expect(state.expansionMods?.filamentLastVolleyId).toBe(2);
    expect(state.expansionMods?.filamentLastHitX).toBeCloseTo(300, 1);
    expect(state.expansionMods?.filamentLastHitY).toBeCloseTo(500, 1);
    expect(state.expansionMods?.filamentPendingVolleys?.length ?? 0).toBe(0);
  });

  it('[R70-4][R3 P1-1] blocks multi-volley-in-flight force-flush bypass on stationary far Boss (270,120) + closer flank escort(s) (230,690)/(310,690) at Tier 2/3', () => {
    const runMultiVolleyBossEscort = (config: {
      readonly turretId: 'mawbore' | 'ashlance';
      readonly withTrifurcate: boolean;
      readonly throttleTier: 2 | 3;
      readonly dualFlanks: boolean;
      readonly seed: number;
      readonly splitAtVolleyFired?: number;
    }): {
      readonly filaments: number;
      readonly bossHits: ReadonlyArray<{ readonly volley: number; readonly damage: number }>;
      readonly escortHits: number;
      readonly maxConcurrentInFlightVolleys: number;
      readonly lastVolleyId: number;
      readonly lastPenalized: boolean;
      readonly lastHitX: number;
      readonly lastHitY: number;
      readonly hash: string;
    } => {
      let state = createSimState(config.seed, {
        ...turretDefToCreateSimOptions(TURRET_BY_ID[config.turretId]),
        enableUpgrades: false,
        tideProvider: makeDormantTideProvider(),
      });
      state.tide = 5;
      if (config.withTrifurcate) {
        expect(applyUpgradeCard(state, 'ballistics-trifurcate-prism', FULL_CARD_POOL)).toBe(true);
      }
      expect(applyUpgradeCard(state, 'chassis-twin-beam-filament', FULL_CARD_POOL)).toBe(true);
      state.turret.spec = {
        ...state.turret.spec,
        damage: 100,
        critChance: 0,
        knockback: 0,
        heatPerShot: 0,
        optimalRangeMax: 2000,
        farRangeDamageMult: 1,
      };
      const boss = injectAsher(state, {
        x: TURRET_X,
        y: 120,
        hp: 500_000,
        maxHp: 500_000,
        armor: 0,
        speed: 0,
        vy: 0,
        radius: 34,
        isBoss: true,
        entranceComplete: true,
      });
      const leftEscort = injectAsher(state, {
        x: 230,
        y: 690,
        hp: 500_000,
        maxHp: 500_000,
        armor: 0,
        speed: 0,
        vy: 0,
        radius: 22,
      });
      const rightEscort = config.dualFlanks
        ? injectAsher(state, {
            x: 310,
            y: 690,
            hp: 500_000,
            maxHp: 500_000,
            armor: 0,
            speed: 0,
            vy: 0,
            radius: 22,
          })
        : undefined;

      const targetVolleys = 10;
      let firedVolleys = 0;
      let filaments = 0;
      let escortHits = 0;
      let maxConcurrentInFlightVolleys = 0;
      let didSplit = false;
      const bossHits: Array<{ readonly volley: number; readonly damage: number }> = [];
      let bossHitSeq = 0;

      for (let t = 0; t < 2400; t += 1) {
        const shouldFire = firedVolleys < targetVolleys && state.turret.fireCooldown <= 0;
        const shotsBefore = state.turret.shotsFired;
        const evs = stepSim(state, {
          holdFire: shouldFire,
          aimX: boss.x,
          aimY: boss.y,
          throttleTier: config.throttleTier,
        });
        if (state.turret.shotsFired > shotsBefore) {
          firedVolleys += 1;
        }
        const distinctVolleys = new Set<number>();
        for (const p of state.projectiles) {
          if ((p.volleyId ?? 0) > 0) distinctVolleys.add(p.volleyId!);
        }
        if (distinctVolleys.size > maxConcurrentInFlightVolleys) {
          maxConcurrentInFlightVolleys = distinctVolleys.size;
        }
        for (const e of evs) {
          if (e.type === 'filament_spawn') {
            filaments += 1;
          }
          if (e.type === 'hit') {
            if (e.targetId === boss.id) {
              bossHitSeq += 1;
              bossHits.push({ volley: bossHitSeq, damage: e.damage });
            } else if (
              e.targetId === leftEscort.id ||
              (rightEscort !== undefined && e.targetId === rightEscort.id)
            ) {
              escortHits += 1;
            }
          }
        }
        if (
          config.splitAtVolleyFired !== undefined &&
          !didSplit &&
          firedVolleys >= config.splitAtVolleyFired &&
          distinctVolleys.size >= 2
        ) {
          state = JSON.parse(JSON.stringify(state)) as SimState;
          didSplit = true;
        }
        if (
          firedVolleys >= targetVolleys &&
          state.projectiles.length === 0 &&
          (state.expansionMods?.filamentLastVolleyId ?? 0) >= targetVolleys
        ) {
          break;
        }
      }

      return {
        filaments,
        bossHits,
        escortHits,
        maxConcurrentInFlightVolleys,
        lastVolleyId: state.expansionMods?.filamentLastVolleyId ?? 0,
        lastPenalized: state.expansionMods?.filamentLastVolleyPenalized === true,
        lastHitX: state.expansionMods?.filamentLastHitX ?? 0,
        lastHitY: state.expansionMods?.filamentLastHitY ?? 0,
        hash: hashSimState(state),
      };
    };

    // 1. mawbore + #47 Tier 2 (single closer flank escort)
    const mawT2 = runMultiVolleyBossEscort({
      turretId: 'mawbore',
      withTrifurcate: false,
      throttleTier: 2,
      dualFlanks: false,
      seed: 70421,
    });
    expect(mawT2.maxConcurrentInFlightVolleys, 'mawbore T2 must overlap >= 2 volleys in flight').toBeGreaterThanOrEqual(2);
    expect(mawT2.escortHits).toBeGreaterThanOrEqual(10);
    expect(mawT2.lastVolleyId).toBe(10);
    expect(mawT2.filaments, 'mawbore T2 stationary Boss + closer escort must spawn 0 filaments').toBe(0);
    expect(mawT2.lastPenalized).toBe(true);
    expect(mawT2.lastHitX).toBeCloseTo(TURRET_X, 1);
    expect(mawT2.lastHitY).toBeCloseTo(120, 1);
    expect(mawT2.bossHits.length).toBe(10);
    expect(mawT2.bossHits[0]!.damage).toBeCloseTo(100, 1);
    for (let i = 1; i < mawT2.bossHits.length; i += 1) {
      expect(mawT2.bossHits[i]!.damage, `mawbore T2 Boss hit #${i + 1} must be exact 80 (0.80x)`).toBeCloseTo(80, 1);
    }

    // 2. mawbore + #47 Tier 3 with 2 flanks + mid-flight JSON round-trip parity
    const mawT3 = runMultiVolleyBossEscort({
      turretId: 'mawbore',
      withTrifurcate: false,
      throttleTier: 3,
      dualFlanks: true,
      seed: 70422,
    });
    const mawT3RoundTrip = runMultiVolleyBossEscort({
      turretId: 'mawbore',
      withTrifurcate: false,
      throttleTier: 3,
      dualFlanks: true,
      seed: 70422,
      splitAtVolleyFired: 3,
    });
    expect(mawT3RoundTrip.hash, 'mawbore T3 multi-pending JSON round-trip parity').toBe(mawT3.hash);
    expect(mawT3.maxConcurrentInFlightVolleys, 'mawbore T3 must overlap >= 2 volleys in flight').toBeGreaterThanOrEqual(2);
    expect(mawT3.escortHits).toBeGreaterThanOrEqual(20);
    expect(mawT3.lastVolleyId).toBe(10);
    expect(mawT3.filaments, 'mawbore T3 stationary Boss + dual flanks must spawn 0 filaments').toBe(0);
    expect(mawT3.lastPenalized).toBe(true);
    expect(mawT3.bossHits.length).toBe(10);
    expect(mawT3.bossHits[0]!.damage).toBeCloseTo(100, 1);
    for (let i = 1; i < mawT3.bossHits.length; i += 1) {
      expect(mawT3.bossHits[i]!.damage, `mawbore T3 Boss hit #${i + 1} must be exact 80 (0.80x)`).toBeCloseTo(80, 1);
    }

    // 3. ashlance + #01 + #47 Tier 3 with dual flanks
    const lanceT3 = runMultiVolleyBossEscort({
      turretId: 'ashlance',
      withTrifurcate: true,
      throttleTier: 3,
      dualFlanks: true,
      seed: 70423,
    });
    expect(lanceT3.maxConcurrentInFlightVolleys, 'ashlance+#01 T3 must overlap >= 2 volleys in flight').toBeGreaterThanOrEqual(2);
    expect(lanceT3.escortHits).toBeGreaterThanOrEqual(20);
    expect(lanceT3.lastVolleyId).toBe(10);
    expect(lanceT3.filaments, 'ashlance+#01 T3 stationary Boss + dual flanks must spawn 0 filaments').toBe(0);
    expect(lanceT3.lastPenalized).toBe(true);
    expect(lanceT3.bossHits.length).toBe(10);
    expect(lanceT3.bossHits[0]!.damage).toBeCloseTo(100, 1);
    for (let i = 1; i < lanceT3.bossHits.length; i += 1) {
      expect(lanceT3.bossHits[i]!.damage, `ashlance+#01 T3 Boss hit #${i + 1} must be exact 80 (0.80x)`).toBeCloseTo(80, 1);
    }
  });

  it('[R70-4][R3 P1-2] eliminates symmetric outer-pellet spread-jitter ping-pong across 10 volleys with 0px cursor movement (mawbore & ashlance+#01 Tier 1)', () => {
    const runSymmetricFlanks = (config: {
      readonly turretId: 'mawbore' | 'ashlance';
      readonly withTrifurcate: boolean;
      readonly seed: number;
    }): {
      readonly filaments: number;
      readonly leftHits: ReadonlyArray<number>;
      readonly rightHits: ReadonlyArray<number>;
      readonly lastVolleyId: number;
      readonly lastPenalized: boolean;
      readonly lastHitX: number;
      readonly lastHitY: number;
      readonly hash: string;
    } => {
      const state = createSimState(config.seed, {
        ...turretDefToCreateSimOptions(TURRET_BY_ID[config.turretId]),
        enableUpgrades: false,
        tideProvider: makeDormantTideProvider(),
      });
      state.tide = 5;
      if (config.withTrifurcate) {
        expect(applyUpgradeCard(state, 'ballistics-trifurcate-prism', FULL_CARD_POOL)).toBe(true);
      }
      expect(applyUpgradeCard(state, 'chassis-twin-beam-filament', FULL_CARD_POOL)).toBe(true);
      state.turret.spec = {
        ...state.turret.spec,
        damage: 100,
        critChance: 0,
        knockback: 0,
        heatPerShot: 0,
        optimalRangeMax: 2000,
        farRangeDamageMult: 1,
      };
      // Two symmetric stationary flanks at (230, 660) & (310, 660); center aim (270, 400) misses into air
      const leftFlank = injectAsher(state, {
        x: 230,
        y: 660,
        hp: 500_000,
        maxHp: 500_000,
        armor: 0,
        speed: 0,
        vy: 0,
        radius: 16,
      });
      const rightFlank = injectAsher(state, {
        x: 310,
        y: 660,
        hp: 500_000,
        maxHp: 500_000,
        armor: 0,
        speed: 0,
        vy: 0,
        radius: 16,
      });

      const targetVolleys = 10;
      let firedVolleys = 0;
      let filaments = 0;
      const leftHits: number[] = [];
      const rightHits: number[] = [];

      for (let t = 0; t < 2400; t += 1) {
        const shouldFire = firedVolleys < targetVolleys && state.turret.fireCooldown <= 0;
        const shotsBefore = state.turret.shotsFired;
        const evs = stepSim(state, {
          holdFire: shouldFire,
          aimX: TURRET_X,
          aimY: 400,
          throttleTier: 1,
        });
        if (state.turret.shotsFired > shotsBefore) {
          firedVolleys += 1;
        }
        for (const e of evs) {
          if (e.type === 'filament_spawn') {
            filaments += 1;
          }
          if (e.type === 'hit') {
            if (e.targetId === leftFlank.id) leftHits.push(e.damage);
            else if (e.targetId === rightFlank.id) rightHits.push(e.damage);
          }
        }
        if (
          firedVolleys >= targetVolleys &&
          state.projectiles.length === 0 &&
          (state.expansionMods?.filamentLastVolleyId ?? 0) >= targetVolleys
        ) {
          break;
        }
      }

      return {
        filaments,
        leftHits,
        rightHits,
        lastVolleyId: state.expansionMods?.filamentLastVolleyId ?? 0,
        lastPenalized: state.expansionMods?.filamentLastVolleyPenalized === true,
        lastHitX: state.expansionMods?.filamentLastHitX ?? 0,
        lastHitY: state.expansionMods?.filamentLastHitY ?? 0,
        hash: hashSimState(state),
      };
    };

    const mawSym = runSymmetricFlanks({ turretId: 'mawbore', withTrifurcate: false, seed: 70431 });
    const mawSymTwin = runSymmetricFlanks({ turretId: 'mawbore', withTrifurcate: false, seed: 70431 });
    expect(mawSym.hash, 'mawbore symmetric flanks determinism').toBe(mawSymTwin.hash);
    expect(mawSym.leftHits.length).toBeGreaterThanOrEqual(10);
    expect(mawSym.rightHits.length).toBeGreaterThanOrEqual(10);
    expect(mawSym.lastVolleyId).toBe(10);
    expect(mawSym.filaments, 'mawbore symmetric flanks with 0px cursor movement must spawn 0 filaments').toBe(0);
    expect(mawSym.lastPenalized).toBe(true);
    expect(mawSym.lastHitX).toBeCloseTo(230, 1);
    expect(mawSym.lastHitY).toBeCloseTo(660, 1);
    expect(mawSym.leftHits[0]).toBeCloseTo(100, 1);
    for (let i = 1; i < mawSym.leftHits.length; i += 1) {
      expect(mawSym.leftHits[i], `mawbore left flank hit #${i + 1} must be exact 80 (0.80x)`).toBeCloseTo(80, 1);
    }

    const lanceSym = runSymmetricFlanks({ turretId: 'ashlance', withTrifurcate: true, seed: 70432 });
    const lanceSymTwin = runSymmetricFlanks({ turretId: 'ashlance', withTrifurcate: true, seed: 70432 });
    expect(lanceSym.hash, 'ashlance+#01 symmetric flanks determinism').toBe(lanceSymTwin.hash);
    expect(lanceSym.leftHits.length).toBeGreaterThanOrEqual(10);
    expect(lanceSym.rightHits.length).toBeGreaterThanOrEqual(10);
    expect(lanceSym.lastVolleyId).toBe(10);
    expect(lanceSym.filaments, 'ashlance+#01 symmetric flanks with 0px cursor movement must spawn 0 filaments').toBe(0);
    expect(lanceSym.lastPenalized).toBe(true);
    expect(lanceSym.lastHitX).toBeCloseTo(230, 1);
    expect(lanceSym.lastHitY).toBeCloseTo(660, 1);
    expect(lanceSym.leftHits[0]).toBeCloseTo(100, 1);
    for (let i = 1; i < lanceSym.leftHits.length; i += 1) {
      expect(lanceSym.leftHits[i], `ashlance+#01 left flank hit #${i + 1} must be exact 80 (0.80x)`).toBeCloseTo(80, 1);
    }
  });

  it('[R70-4][R3] enforces passKey===0 same-tick parity, non-combat phase clear, and zero non-#47 projectile/hash stamping', () => {
    // 1. passKey === 0 same-tick hit evaluates against filamentPrevHit (not filamentLastHit)
    const state = createSimState(70441, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker),
      enableUpgrades: false,
      tideProvider: makeDormantTideProvider(),
    });
    state.tide = 5;
    expect(applyUpgradeCard(state, 'chassis-twin-beam-filament', FULL_CARD_POOL)).toBe(true);
    const em = state.expansionMods!;
    state.tick = 100;
    em.filamentLastHitX = 270;
    em.filamentLastHitY = 500;
    em.filamentLastHitTick = 100;
    em.filamentLastVolleyId = 0;
    em.filamentPrevHitX = 0;
    em.filamentPrevHitY = 0;
    em.filamentPrevHitTick = -999;
    expect(
      computeTwinBeamSameSpotDamageMultExpansion(state, 270, 500, 0, false),
      'passKey===0 same-tick second hit must not self-penalize against first hit of same tick',
    ).toBe(1);
    state.tick = 110;
    expect(
      computeTwinBeamSameSpotDamageMultExpansion(state, 270, 500, 0, false),
      'passKey===0 next-tick same-spot hit must apply 0.80x',
    ).toBeCloseTo(0.8, 4);

    // 2. Non-combat phase flush clears pending queue with 0 filament_spawn events
    em.filamentLastHitX = 200;
    em.filamentLastHitY = 500;
    em.filamentLastHitTick = 110;
    em.filamentLastVolleyId = 1;
    em.filamentPendingVolleys = [2, 300, 500, 112, 4];
    state.phase = 'upgrade';
    const nonCombatEvents: SimEvent[] = [];
    flushTwinBeamPendingVolleyIfReadyExpansion(state, nonCombatEvents);
    expect(nonCombatEvents.length).toBe(0);
    expect(em.filamentPendingVolleys.length).toBe(0);
    expect(em.filamentLastVolleyId).toBe(1);

    // 3. Non-#47 multi-pellet turret never stamps volleyAimAngle
    const plainMaw = createSimState(70442, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID.mawbore),
      enableUpgrades: false,
      tideProvider: makeDormantTideProvider(),
    });
    stepSim(plainMaw, { holdFire: true, aimX: TURRET_X, aimY: 400, throttleTier: 1 });
    expect(plainMaw.projectiles.length).toBe(5);
    for (const p of plainMaw.projectiles) {
      expect(p.volleyAimAngle).toBeUndefined();
    }
  });

  const runSymmetricFlanksMode = (config: {
    readonly turretId: 'mawbore' | 'ashlance' | 'ridgebreaker';
    readonly withTrifurcate: boolean;
    readonly dx: number;
    readonly radius: number;
    readonly targetVolleys: number;
    readonly seed: number;
  }): {
    readonly filaments: number;
    readonly leftHits: ReadonlyArray<{ readonly volley: number; readonly damage: number }>;
    readonly rightHits: ReadonlyArray<{ readonly volley: number; readonly damage: number }>;
    readonly lastVolleyId: number;
    readonly lastPenalized: boolean;
    readonly lastHitX: number;
    readonly lastHitY: number;
    readonly hash: string;
  } => {
    const state = createSimState(config.seed, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID[config.turretId]),
      enableUpgrades: false,
      tideProvider: makeDormantTideProvider(),
    });
    state.tide = 5;
    if (config.withTrifurcate) {
      expect(applyUpgradeCard(state, 'ballistics-trifurcate-prism', FULL_CARD_POOL)).toBe(true);
    }
    expect(applyUpgradeCard(state, 'chassis-twin-beam-filament', FULL_CARD_POOL)).toBe(true);
    state.turret.spec = {
      ...state.turret.spec,
      damage: 100,
      critChance: 0,
      knockback: 0,
      heatPerShot: 0,
      optimalRangeMax: 2000,
      farRangeDamageMult: 1,
    };

    const leftFlank = injectAsher(state, {
      x: TURRET_X - config.dx,
      y: 660,
      hp: 500_000,
      maxHp: 500_000,
      armor: 0,
      speed: 0,
      vy: 0,
      radius: config.radius,
    });
    const rightFlank = injectAsher(state, {
      x: TURRET_X + config.dx,
      y: 660,
      hp: 500_000,
      maxHp: 500_000,
      armor: 0,
      speed: 0,
      vy: 0,
      radius: config.radius,
    });

    let firedVolleys = 0;
    let filaments = 0;
    const leftHits: Array<{ readonly volley: number; readonly damage: number }> = [];
    const rightHits: Array<{ readonly volley: number; readonly damage: number }> = [];

    for (let t = 0; t < 3600; t += 1) {
      const shouldFire = firedVolleys < config.targetVolleys && state.turret.fireCooldown <= 0;
      const shotsBefore = state.turret.shotsFired;
      const evs = stepSim(state, {
        holdFire: shouldFire,
        aimX: TURRET_X,
        aimY: 400,
        throttleTier: 1,
      });
      if (state.turret.shotsFired > shotsBefore) {
        firedVolleys += 1;
      }
      for (const e of evs) {
        if (e.type === 'filament_spawn') {
          filaments += 1;
        }
        if (e.type === 'hit') {
          if (e.targetId === leftFlank.id) {
            leftHits.push({ volley: state.turret.shotsFired, damage: e.damage });
          } else if (e.targetId === rightFlank.id) {
            rightHits.push({ volley: state.turret.shotsFired, damage: e.damage });
          }
        }
      }
      if (
        firedVolleys >= config.targetVolleys &&
        state.projectiles.length === 0 &&
        (state.expansionMods?.filamentLastVolleyId ?? 0) >= config.targetVolleys
      ) {
        break;
      }
    }

    return {
      filaments,
      leftHits,
      rightHits,
      lastVolleyId: state.expansionMods?.filamentLastVolleyId ?? 0,
      lastPenalized: state.expansionMods?.filamentLastVolleyPenalized === true,
      lastHitX: state.expansionMods?.filamentLastHitX ?? 0,
      lastHitY: state.expansionMods?.filamentLastHitY ?? 0,
      hash: hashSimState(state),
    };
  };

  it('[R70-4][R4 P1-1 Mode 1] eliminates mawbore+#47 inner-pellet graze ping-pong at (230,660)/(310,660) with r=20 and r=22 across 20 seeds each', () => {
    for (const radius of [20, 22] as const) {
      for (let s = 0; s < 20; s += 1) {
        const seed = 70500 + radius * 100 + s;
        const res = runSymmetricFlanksMode({
          turretId: 'mawbore',
          withTrifurcate: false,
          dx: 40,
          radius,
          targetVolleys: 10,
          seed,
        });
        expect(res.lastVolleyId, `Mode 1 r=${radius} seed=${seed} must commit all 10 volleys`).toBe(10);
        expect(res.leftHits.length, `Mode 1 r=${radius} seed=${seed} must hit left flank`).toBeGreaterThanOrEqual(10);
        expect(res.rightHits.length, `Mode 1 r=${radius} seed=${seed} must hit right flank`).toBeGreaterThanOrEqual(10);
        expect(res.filaments, `Mode 1 r=${radius} seed=${seed} must spawn 0 free filaments`).toBe(0);
        expect(res.lastPenalized, `Mode 1 r=${radius} seed=${seed} must remain same-spot penalized`).toBe(true);
        expect(res.lastHitX).toBeCloseTo(230, 1);
        expect(res.lastHitY).toBeCloseTo(660, 1);
        const v1Left = res.leftHits.filter((h) => h.volley === 1);
        const laterLeft = res.leftHits.filter((h) => h.volley >= 2);
        expect(v1Left.length).toBeGreaterThanOrEqual(1);
        expect(laterLeft.length).toBeGreaterThanOrEqual(9);
        for (const h of v1Left) expect(h.damage).toBeCloseTo(100, 1);
        for (const h of laterLeft) {
          expect(h.damage, `Mode 1 r=${radius} seed=${seed} volley #${h.volley} left hit must be 80 (0.80x)`).toBeCloseTo(80, 1);
        }
      }
    }
  });

  it('[R70-4][R4 P1-1 Mode 2] eliminates center-pellet ±12% jitter ping-pong at (270 ± 24, 660) r=20 across 20 volleys on ashlance+#01, ridgebreaker+#01 & mawbore', () => {
    const mode2Configs = [
      { label: 'ashlance+#01+#47', turretId: 'ashlance' as const, withTrifurcate: true, seed: 70601 },
      { label: 'ridgebreaker+#01+#47', turretId: 'ridgebreaker' as const, withTrifurcate: true, seed: 70602 },
      { label: 'mawbore+#47', turretId: 'mawbore' as const, withTrifurcate: false, seed: 70603 },
    ];
    for (const cfg of mode2Configs) {
      const resA = runSymmetricFlanksMode({
        turretId: cfg.turretId,
        withTrifurcate: cfg.withTrifurcate,
        dx: 24,
        radius: 20,
        targetVolleys: 20,
        seed: cfg.seed,
      });
      const resB = runSymmetricFlanksMode({
        turretId: cfg.turretId,
        withTrifurcate: cfg.withTrifurcate,
        dx: 24,
        radius: 20,
        targetVolleys: 20,
        seed: cfg.seed,
      });
      expect(resA.hash, `Mode 2 ${cfg.label} determinism`).toBe(resB.hash);
      expect(resA.lastVolleyId, `Mode 2 ${cfg.label} must commit all 20 volleys`).toBe(20);
      expect(resA.leftHits.length, `Mode 2 ${cfg.label} must hit left flank`).toBeGreaterThanOrEqual(20);
      expect(resA.rightHits.length, `Mode 2 ${cfg.label} must hit right flank`).toBeGreaterThanOrEqual(20);
      expect(resA.filaments, `Mode 2 ${cfg.label} must spawn 0 free filaments`).toBe(0);
      expect(resA.lastPenalized, `Mode 2 ${cfg.label} must stay same-spot penalized`).toBe(true);
      expect(resA.lastHitX).toBeCloseTo(TURRET_X - 24, 1);
      expect(resA.lastHitY).toBeCloseTo(660, 1);
      const v1Left = resA.leftHits.filter((h) => h.volley === 1);
      const laterLeft = resA.leftHits.filter((h) => h.volley >= 2);
      expect(v1Left.length).toBeGreaterThanOrEqual(1);
      expect(laterLeft.length).toBeGreaterThanOrEqual(19);
      for (const h of v1Left) expect(h.damage).toBeCloseTo(100, 1);
      for (const h of laterLeft) {
        expect(h.damage, `Mode 2 ${cfg.label} volley #${h.volley} left hit must be 80 (0.80x)`).toBeCloseTo(80, 1);
      }
    }
  });

  const makeCorruptedQueueState = (seed: number): SimState => {
    const s = createSimState(seed, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID.ashlance),
      enableUpgrades: false,
      tideProvider: makeDormantTideProvider(),
    });
    s.tide = 5;
    expect(applyUpgradeCard(s, 'chassis-twin-beam-filament', FULL_CARD_POOL)).toBe(true);
    return s;
  };

  const makeCorruptedBlockerProj = (id: number, volleyId: number): Projectile => ({
    id,
    weaponId: 'ashlance',
    x: TURRET_X,
    y: 700,
    prevX: TURRET_X,
    prevY: 700,
    vx: 0,
    vy: -1200,
    radius: 5,
    damage: 100,
    baseDamage: 100,
    isCrit: false,
    inRedline: false,
    inLaw3Hot: false,
    pierceLeft: 0,
    piercedCount: 0,
    bouncesLeft: 0,
    bouncedCount: 0,
    armorShredBonus: 0,
    hitIds: [],
    lifeTicks: 1,
    volleyId,
    volleyAimAngle: -Math.PI / 2,
    originX: TURRET_X,
    originY: TURRET_Y,
  });

  it('[R70-4][R4 P2-1.1] fails closed to 1.0x on NaN refTick and non-finite refX/refY', () => {
    const state = makeCorruptedQueueState(70701);
    const em = state.expansionMods!;
    state.tick = 100;
    em.filamentLastHitX = 270;
    em.filamentLastHitY = 500;
    em.filamentLastHitTick = Number.NaN;
    em.filamentLastVolleyId = 1;
    em.filamentPendingVolleys = [];
    expect(
      computeTwinBeamSameSpotDamageMultExpansion(state, 270, 500, 2, false),
      'NaN filamentLastHitTick must fail closed to 1.0x',
    ).toBe(1);

    em.filamentLastHitTick = 100;
    em.filamentPrevHitX = 270;
    em.filamentPrevHitY = 500;
    em.filamentPrevHitTick = Number.NaN;
    expect(
      computeTwinBeamSameSpotDamageMultExpansion(state, 270, 500, 1, false),
      'NaN filamentPrevHitTick must fail closed to 1.0x',
    ).toBe(1);

    em.filamentLastHitX = Number.NaN;
    em.filamentLastHitTick = 100;
    expect(
      computeTwinBeamSameSpotDamageMultExpansion(state, 270, 500, 2, false),
      'NaN filamentLastHitX must fail closed to 1.0x',
    ).toBe(1);

    em.filamentLastHitX = 270;
    em.filamentLastHitTick = -999;
    em.filamentPendingVolleys = [2, 270, 500, Number.NaN, 0];
    expect(
      computeTwinBeamSameSpotDamageMultExpansion(state, 270, 500, 3, false),
      'NaN pending entry tick must fail closed to 1.0x',
    ).toBe(1);
  });

  it('[R70-4][R4 P2-1.2] ignores negative/invalid entryId when passKey===0', () => {
    const state = makeCorruptedQueueState(70702);
    const em = state.expansionMods!;
    state.tick = 100;
    em.filamentLastVolleyId = 0;
    em.filamentLastHitTick = -999;
    em.filamentPrevHitTick = -999;
    em.filamentPendingVolleys = [-5, 270, 500, 100, 0];
    expect(
      computeTwinBeamSameSpotDamageMultExpansion(state, 270, 500, 0, false),
      'passKey===0 with negative entryId=-5 must fail closed to 1.0x',
    ).toBe(1);

    em.filamentPendingVolleys = [0, 270, 500, 100, 0];
    expect(
      computeTwinBeamSameSpotDamageMultExpansion(state, 270, 500, 0, false),
      'passKey===0 with entryId=0 must fail closed to 1.0x',
    ).toBe(1);
  });

  it('[R70-4][R4 P2-1.3] truncates non-multiple-of-5 trailing garbage across drainReady and overflow forceFlushOldest', () => {
    // 3a: drainReady while head is still blocked by an in-flight volley pellet
    const state = makeCorruptedQueueState(70703);
    const em = state.expansionMods!;
    state.tick = 100;
    state.projectiles.push(makeCorruptedBlockerProj(9201, 2));
    em.filamentPendingVolleys = [2, 310, 660, 100, 4000, 999, 888];
    flushTwinBeamPendingVolleyIfReadyExpansion(state, []);
    expect(
      em.filamentPendingVolleys.length,
      'drainReady must truncate trailing garbage from length===7 down to 5 even when head stays blocked',
    ).toBe(5);
    expect(em.filamentPendingVolleys).toEqual([2, 310, 660, 100, 4000]);

    // 3b: forceFlushOldest when length===82 (16 blocked volleys + 2 trailing garbage) and volley 17 arrives
    const stateOverflow = makeCorruptedQueueState(70704);
    const emOv = stateOverflow.expansionMods!;
    stateOverflow.tick = 200;
    const pendingOv: number[] = [];
    for (let v = 1; v <= 16; v += 1) {
      pendingOv.push(v, 310, 660, 180 + v, 4000);
      stateOverflow.projectiles.push(makeCorruptedBlockerProj(9300 + v, v));
    }
    pendingOv.push(999, 888); // trailing garbage -> length === 82
    emOv.filamentPendingVolleys = pendingOv;
    const target17 = injectAsher(stateOverflow, { x: 310, y: 660, hp: 50_000, maxHp: 50_000, radius: 18 });
    stateOverflow.projectiles.push(makeCorruptedBlockerProj(9399, 17));
    const hitProj17 = makeCorruptedBlockerProj(9398, 17);
    const ovEvents: SimEvent[] = [];
    onMainHitAsherExpansion(
      stateOverflow,
      target17,
      false,
      100,
      0,
      true,
      ovEvents,
      {
        applyDamage: () => {},
      },
      0,
      false,
      false,
      false,
      false,
      hitProj17,
      target17.x,
      target17.y,
      100,
    );
    expect(emOv.filamentPendingVolleys.length % 5, 'queue length after overflow forceFlushOldest must be multiple of 5').toBe(0);
    expect(emOv.filamentPendingVolleys.length).toBeLessThanOrEqual(80);
    expect(emOv.filamentLastVolleyId, 'oldest volley 1 must have force-flushed').toBe(1);
    expect(emOv.filamentPendingVolleys.includes(999)).toBe(false);
    expect(emOv.filamentPendingVolleys.includes(888)).toBe(false);
  });

  it('[R70-4][R4 P2-1.4] repairs unsorted pending [5,...,1,...] for highest-entryId lookup and duplicate-free upsert', () => {
    // 4a: unsorted reference lookup in computeTwinBeamSameSpotDamageMultExpansion
    const stateLookup = makeCorruptedQueueState(70705);
    const emL = stateLookup.expansionMods!;
    stateLookup.tick = 106;
    emL.filamentLastVolleyId = 0;
    emL.filamentLastHitTick = -999;
    emL.filamentPendingVolleys = [
      5, 270, 500, 105, 4000,
      1, 100, 100, 101, 4000,
    ];
    expect(
      computeTwinBeamSameSpotDamageMultExpansion(stateLookup, 270, 500, 6, false),
      'unsorted pending lookup for passKey=6 must compare against highest entryId<6 (volley 5 at 270,500), yielding 0.80x',
    ).toBeCloseTo(0.8, 4);

    // 4b: unsorted upsert via onMainHitAsherExpansion must normalize & deduplicate, never insert duplicate volleyId=1
    const stateUpsert = makeCorruptedQueueState(70706);
    const emU = stateUpsert.expansionMods!;
    stateUpsert.tick = 106;
    emU.filamentLastVolleyId = 0;
    emU.filamentLastHitTick = -999;
    emU.filamentPendingVolleys = [
      5, 350, 500, 105, 4000,
      1, 150, 500, 101, 5000,
    ];
    const mobLeft = injectAsher(stateUpsert, { x: 230, y: 660, hp: 50_000, maxHp: 50_000, radius: 18 });
    stateUpsert.projectiles.push(makeCorruptedBlockerProj(9401, 1));
    stateUpsert.projectiles.push(makeCorruptedBlockerProj(9402, 5));
    const hitProj1 = makeCorruptedBlockerProj(9403, 1);
    onMainHitAsherExpansion(
      stateUpsert,
      mobLeft,
      false,
      100,
      0,
      true,
      [],
      {
        applyDamage: () => {},
      },
      0,
      false,
      false,
      false,
      false,
      hitProj1,
      mobLeft.x,
      mobLeft.y,
      100,
    );
    expect(emU.filamentPendingVolleys.length, 'upsert on unsorted [5,...,1,...] must not insert duplicate volleyId=1').toBe(10);
    expect(emU.filamentPendingVolleys[0], 'repaired pending queue must be sorted with volley 1 first').toBe(1);
    expect(emU.filamentPendingVolleys[5], 'repaired pending queue must have volley 5 second').toBe(5);
    expect(emU.filamentPendingVolleys[1], 'better-ranked hit on volley 1 must replace older entry').toBeCloseTo(230, 1);
  });

  const runLinearPierceSymmetricPair = (config: {
    readonly turretId: 'ridgebreaker' | 'ashlance' | 'mawbore';
    readonly withTrifurcate: boolean;
    readonly aimAngle: number;
    readonly dist: number;
    readonly dx: number;
    readonly radius: number;
    readonly targetVolleys: number;
    readonly seed: number;
  }): {
    readonly filaments: number;
    readonly leftHits: ReadonlyArray<{ readonly volley: number; readonly damage: number }>;
    readonly rightHits: ReadonlyArray<{ readonly volley: number; readonly damage: number }>;
    readonly lastVolleyId: number;
    readonly lastPenalized: boolean;
    readonly lastHitX: number;
    readonly lastHitY: number;
    readonly expectedLeftX: number;
    readonly expectedLeftY: number;
    readonly hash: string;
  } => {
    const state = createSimState(config.seed, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID[config.turretId]),
      enableUpgrades: false,
      tideProvider: makeDormantTideProvider(),
    });
    state.tide = 5;
    if (config.withTrifurcate) {
      expect(applyUpgradeCard(state, 'ballistics-trifurcate-prism', FULL_CARD_POOL)).toBe(true);
    }
    expect(applyUpgradeCard(state, 'chassis-twin-beam-filament', FULL_CARD_POOL)).toBe(true);
    state.turret.spec = {
      ...state.turret.spec,
      damage: 100,
      critChance: 0,
      knockback: 0,
      heatPerShot: 0,
      optimalRangeMax: 2000,
      farRangeDamageMult: 1,
    };

    const fx = Math.cos(config.aimAngle);
    const fy = Math.sin(config.aimAngle);
    // Unit vector to the right of aim ray: aimCos * ry - aimSin * rx = fx*fx + fy*fy = +1 > 0
    const rx = -fy;
    const ry = fx;
    const cx = TURRET_X + fx * config.dist;
    const cy = TURRET_Y + fy * config.dist;
    const leftX = cx - rx * config.dx;
    const leftY = cy - ry * config.dx;
    const rightX = cx + rx * config.dx;
    const rightY = cy + ry * config.dx;
    const aimX = TURRET_X + fx * (config.dist + 200);
    const aimY = TURRET_Y + fy * (config.dist + 200);

    const leftMob = injectAsher(state, {
      x: leftX,
      y: leftY,
      hp: 500_000,
      maxHp: 500_000,
      armor: 0,
      speed: 0,
      vy: 0,
      radius: config.radius,
    });
    const rightMob = injectAsher(state, {
      x: rightX,
      y: rightY,
      hp: 500_000,
      maxHp: 500_000,
      armor: 0,
      speed: 0,
      vy: 0,
      radius: config.radius,
    });

    let firedVolleys = 0;
    let filaments = 0;
    const leftHits: Array<{ readonly volley: number; readonly damage: number }> = [];
    const rightHits: Array<{ readonly volley: number; readonly damage: number }> = [];

    for (let t = 0; t < 3600; t += 1) {
      const shouldFire = firedVolleys < config.targetVolleys && state.turret.fireCooldown <= 0;
      const shotsBefore = state.turret.shotsFired;
      const evs = stepSim(state, {
        holdFire: shouldFire,
        aimX,
        aimY,
        throttleTier: 1,
      });
      if (state.turret.shotsFired > shotsBefore) {
        firedVolleys += 1;
      }
      for (const e of evs) {
        if (e.type === 'filament_spawn') {
          filaments += 1;
        }
        if (e.type === 'hit') {
          if (e.targetId === leftMob.id) {
            leftHits.push({ volley: state.turret.shotsFired, damage: e.damage });
          } else if (e.targetId === rightMob.id) {
            rightHits.push({ volley: state.turret.shotsFired, damage: e.damage });
          }
        }
      }
      if (
        firedVolleys >= config.targetVolleys &&
        state.projectiles.length === 0 &&
        (state.expansionMods?.filamentLastVolleyId ?? 0) >= config.targetVolleys
      ) {
        break;
      }
    }

    return {
      filaments,
      leftHits,
      rightHits,
      lastVolleyId: state.expansionMods?.filamentLastVolleyId ?? 0,
      lastPenalized: state.expansionMods?.filamentLastVolleyPenalized === true,
      lastHitX: state.expansionMods?.filamentLastHitX ?? 0,
      lastHitY: state.expansionMods?.filamentLastHitY ?? 0,
      expectedLeftX: leftX,
      expectedLeftY: leftY,
      hash: hashSimState(state),
    };
  };

  it('[R70-4][R5 P1-1a] linear forward pierce preserves target-angle rank on ridgebreaker+#01 (y=600 dx=16..20)', () => {
    const verticalAim = -Math.PI / 2;
    for (const dx of [16, 17, 18, 19, 20] as const) {
      const res = runLinearPierceSymmetricPair({
        turretId: 'ridgebreaker',
        withTrifurcate: true,
        aimAngle: verticalAim,
        dist: TURRET_Y - 600,
        dx,
        radius: 20,
        targetVolleys: 16,
        seed: 70800 + dx,
      });
      expect(res.lastVolleyId, `ridgebreaker+#01 y=600 dx=${dx} must commit all 16 volleys`).toBe(16);
      expect(res.leftHits.length, `ridgebreaker+#01 y=600 dx=${dx} must hit L`).toBeGreaterThanOrEqual(16);
      expect(res.rightHits.length, `ridgebreaker+#01 y=600 dx=${dx} must hit R`).toBeGreaterThanOrEqual(16);
      expect(res.filaments, `ridgebreaker+#01 y=600 dx=${dx} must spawn 0 free filaments on R->L pierce`).toBe(0);
      expect(res.lastPenalized, `ridgebreaker+#01 y=600 dx=${dx} must stay same-spot penalized`).toBe(true);
      expect(res.lastHitX).toBeCloseTo(res.expectedLeftX, 1);
      expect(res.lastHitY).toBeCloseTo(res.expectedLeftY, 1);
    }
  });

  it('[R70-4][R5 P1-1b] linear forward pierce preserves target-angle rank on ashlance+#01 (y=660/600/540 dx=16..20)', () => {
    const verticalAim = -Math.PI / 2;
    for (const y of [660, 600, 540] as const) {
      for (const dx of [16, 17, 18, 19, 20] as const) {
        const res = runLinearPierceSymmetricPair({
          turretId: 'ashlance',
          withTrifurcate: true,
          aimAngle: verticalAim,
          dist: TURRET_Y - y,
          dx,
          radius: 24,
          targetVolleys: 16,
          seed: 70900 + y + dx,
        });
        expect(res.lastVolleyId, `ashlance+#01 y=${y} dx=${dx} must commit all 16 volleys`).toBe(16);
        expect(res.leftHits.length, `ashlance+#01 y=${y} dx=${dx} must hit L`).toBeGreaterThanOrEqual(16);
        expect(res.rightHits.length, `ashlance+#01 y=${y} dx=${dx} must hit R`).toBeGreaterThanOrEqual(16);
        expect(res.filaments, `ashlance+#01 y=${y} dx=${dx} must spawn 0 free filaments on R->L pierce`).toBe(0);
        expect(res.lastPenalized, `ashlance+#01 y=${y} dx=${dx} must stay same-spot penalized`).toBe(true);
        expect(res.lastHitX).toBeCloseTo(res.expectedLeftX, 1);
        expect(res.lastHitY).toBeCloseTo(res.expectedLeftY, 1);
      }
    }
  });

  it('[R70-4][R5 P1-1c] linear forward pierce preserves target-angle rank on mawbore (y=320 dx=16)', () => {
    const verticalAim = -Math.PI / 2;
    for (let s = 0; s < 5; s += 1) {
      const mawRes = runLinearPierceSymmetricPair({
        turretId: 'mawbore',
        withTrifurcate: false,
        aimAngle: verticalAim,
        dist: TURRET_Y - 320,
        dx: 16,
        radius: 24,
        targetVolleys: 16,
        seed: 71016 + s,
      });
      expect(mawRes.lastVolleyId, `mawbore y=320 dx=16 seed=${71016 + s} must commit all 16 volleys`).toBe(16);
      expect(mawRes.leftHits.length, `mawbore y=320 dx=16 seed=${71016 + s} must hit L`).toBeGreaterThanOrEqual(16);
      expect(mawRes.rightHits.length, `mawbore y=320 dx=16 seed=${71016 + s} must hit R`).toBeGreaterThanOrEqual(16);
      expect(mawRes.filaments, `mawbore y=320 dx=16 seed=${71016 + s} must spawn 0 free filaments on R->L pierce`).toBe(0);
      expect(mawRes.lastPenalized, `mawbore y=320 dx=16 seed=${71016 + s} must stay same-spot penalized`).toBe(true);
      expect(mawRes.lastHitX).toBeCloseTo(mawRes.expectedLeftX, 1);
      expect(mawRes.lastHitY).toBeCloseTo(mawRes.expectedLeftY, 1);
    }
  });

  it('[R70-4][R5 P1-1d] linear forward pierce preserves target-angle rank under diagonal aim (dist=260)', () => {
    const verticalAim = -Math.PI / 2;
    for (const cfg of [
      { label: 'ridgebreaker+#01 diag +0.35', turretId: 'ridgebreaker' as const, aimAngle: verticalAim + 0.35, seed: 71101 },
      { label: 'ridgebreaker+#01 diag -0.35', turretId: 'ridgebreaker' as const, aimAngle: verticalAim - 0.35, seed: 71102 },
      { label: 'ashlance+#01 diag +0.35', turretId: 'ashlance' as const, aimAngle: verticalAim + 0.35, seed: 71103 },
      { label: 'ashlance+#01 diag -0.35', turretId: 'ashlance' as const, aimAngle: verticalAim - 0.35, seed: 71104 },
    ]) {
      const diagA = runLinearPierceSymmetricPair({
        turretId: cfg.turretId,
        withTrifurcate: true,
        aimAngle: cfg.aimAngle,
        dist: 260,
        dx: 18,
        radius: 20,
        targetVolleys: 16,
        seed: cfg.seed,
      });
      const diagB = runLinearPierceSymmetricPair({
        turretId: cfg.turretId,
        withTrifurcate: true,
        aimAngle: cfg.aimAngle,
        dist: 260,
        dx: 18,
        radius: 20,
        targetVolleys: 16,
        seed: cfg.seed,
      });
      expect(diagA.hash, `${cfg.label} determinism`).toBe(diagB.hash);
      expect(diagA.lastVolleyId, `${cfg.label} must commit all 16 volleys`).toBe(16);
      expect(diagA.leftHits.length, `${cfg.label} must hit L`).toBeGreaterThanOrEqual(16);
      expect(diagA.rightHits.length, `${cfg.label} must hit R`).toBeGreaterThanOrEqual(16);
      expect(diagA.filaments, `${cfg.label} must spawn 0 free filaments on diagonal R->L pierce`).toBe(0);
      expect(diagA.lastPenalized, `${cfg.label} must stay same-spot penalized`).toBe(true);
      expect(diagA.lastHitX).toBeCloseTo(diagA.expectedLeftX, 1);
      expect(diagA.lastHitY).toBeCloseTo(diagA.expectedLeftY, 1);
    }
  });

  it('[R70-4][R5 P1-1] sole surviving piercing pellet defers R->L sweep to promote L and flushes R cleanly on despawn when no L exists ahead', () => {
    // Part A: Sole surviving center pellet of volley 2 (outer pellets already gone) hits R first then pierces into L in the same tick.
    const state = makeCorruptedQueueState(71201);
    const em = state.expansionMods!;
    em.filamentLastVolleyId = 1;
    em.filamentLastHitX = TURRET_X - 18;
    em.filamentLastHitY = 600;
    em.filamentLastHitTick = state.tick;
    em.filamentLastVolleyPenalized = false;

    const leftMob = injectAsher(state, {
      x: TURRET_X - 18,
      y: 590,
      hp: 50_000,
      maxHp: 50_000,
      armor: 0,
      speed: 0,
      vy: 0,
      radius: 20,
    });
    const rightMob = injectAsher(state, {
      x: TURRET_X + 18,
      y: 600,
      hp: 50_000,
      maxHp: 50_000,
      armor: 0,
      speed: 0,
      vy: 0,
      radius: 20,
    });
    // Sole pellet in flight for volley 2, tilted slightly left from (275, 622) -> passes through R (288, 600) first, then pierces into L (252, 590)
    const soleProj: Projectile = {
      id: 9501,
      weaponId: 'ashlance',
      x: TURRET_X + 5,
      y: 622,
      prevX: TURRET_X + 5,
      prevY: 622,
      vx: -360,
      vy: -1440,
      radius: 6,
      damage: 100,
      baseDamage: 100,
      isCrit: false,
      inRedline: false,
      inLaw3Hot: false,
      pierceLeft: 3,
      piercedCount: 0,
      bouncesLeft: 0,
      bouncedCount: 0,
      armorShredBonus: 0,
      hitIds: [],
      lifeTicks: 1,
      volleyId: 2,
      volleyAimAngle: -Math.PI / 2,
      originX: TURRET_X,
      originY: TURRET_Y,
      maxRange: 980,
      traveledDist: 240,
    };
    state.projectiles.push(soleProj);

    let filaments = 0;
    let hitR = false;
    let hitL = false;
    for (let t = 0; t < 120; t += 1) {
      const evs = stepSim(state, { holdFire: false, aimX: TURRET_X, aimY: 400, throttleTier: 1 });
      for (const e of evs) {
        if (e.type === 'filament_spawn') filaments += 1;
        if (e.type === 'hit' && e.targetId === rightMob.id) hitR = true;
        if (e.type === 'hit' && e.targetId === leftMob.id) hitL = true;
      }
      if (state.projectiles.length === 0 && (em.filamentPendingVolleys?.length ?? 0) === 0) {
        break;
      }
    }
    expect(hitR, 'sole piercing pellet must hit R first').toBe(true);
    expect(hitL, 'sole piercing pellet must pierce into L').toBe(true);
    expect(filaments, 'sole piercing pellet R->L sweep must promote L and spawn 0 filaments').toBe(0);
    expect(em.filamentLastVolleyId).toBe(2);
    expect(em.filamentLastHitX).toBeCloseTo(leftMob.x, 1);
    expect(em.filamentLastHitY).toBeCloseTo(leftMob.y, 1);
    expect(em.filamentPendingVolleys?.length ?? 0).toBe(0);

    // Part B: Sole surviving piercing pellet hits R with NO L ahead -> must flush R cleanly upon despawn (zero starvation/deadlock)
    const stateSoloR = makeCorruptedQueueState(71202);
    const emSolo = stateSoloR.expansionMods!;
    emSolo.filamentLastVolleyId = 1;
    emSolo.filamentLastHitX = TURRET_X - 40;
    emSolo.filamentLastHitY = 600;
    emSolo.filamentLastHitTick = stateSoloR.tick;
    emSolo.filamentLastVolleyPenalized = false;

    const onlyR = injectAsher(stateSoloR, {
      x: TURRET_X + 20,
      y: 600,
      hp: 50_000,
      maxHp: 50_000,
      armor: 0,
      speed: 0,
      vy: 0,
      radius: 20,
    });
    stateSoloR.projectiles.push({
      id: 9502,
      weaponId: 'ashlance',
      x: TURRET_X + 20,
      y: 630,
      prevX: TURRET_X + 20,
      prevY: 630,
      vx: 0,
      vy: -1440,
      radius: 6,
      damage: 100,
      baseDamage: 100,
      isCrit: false,
      inRedline: false,
      inLaw3Hot: false,
      pierceLeft: 3,
      piercedCount: 0,
      bouncesLeft: 0,
      bouncedCount: 0,
      armorShredBonus: 0,
      hitIds: [],
      lifeTicks: 1,
      volleyId: 2,
      volleyAimAngle: -Math.PI / 2,
      originX: TURRET_X,
      originY: TURRET_Y,
      maxRange: 980,
      traveledDist: 240,
    });

    let soloFilaments = 0;
    let sawPendingMidFlight = false;
    for (let t = 0; t < 120; t += 1) {
      const evs = stepSim(stateSoloR, { holdFire: false, aimX: TURRET_X, aimY: 400, throttleTier: 1 });
      soloFilaments += evs.filter((e) => e.type === 'filament_spawn').length;
      if ((emSolo.filamentPendingVolleys?.length ?? 0) > 0 && stateSoloR.projectiles.length > 0) {
        sawPendingMidFlight = true;
      }
      if (stateSoloR.projectiles.length === 0 && (emSolo.filamentPendingVolleys?.length ?? 0) === 0) {
        break;
      }
    }
    expect(sawPendingMidFlight, 'piercing pellet hitting off-center R must defer while still able to sweep forward').toBe(true);
    expect(soloFilaments, 'sole piercing pellet with no L ahead must flush R on despawn and spawn 1 filament').toBe(1);
    expect(emSolo.filamentLastVolleyId).toBe(2);
    expect(emSolo.filamentLastHitX).toBeCloseTo(onlyR.x, 1);
    expect(emSolo.filamentLastHitY).toBeCloseTo(onlyR.y, 1);
    expect(emSolo.filamentPendingVolleys?.length ?? 0).toBe(0);
  });

  it('[R70-4][R5 P2-1a] anchors bestEntryId at lastVolleyId against stale pending entries', () => {
    // 1. Stale pending entry (entryId <= lastVolleyId) must NEVER shadow committed filamentLastHit or filamentPrevHit
    const stateAnchor = makeCorruptedQueueState(71301);
    const emA = stateAnchor.expansionMods!;
    stateAnchor.tick = 105;
    emA.filamentLastVolleyId = 5;
    emA.filamentLastHitX = 270;
    emA.filamentLastHitY = 500;
    emA.filamentLastHitTick = 100;
    emA.filamentPrevHitX = 270;
    emA.filamentPrevHitY = 500;
    emA.filamentPrevHitTick = 95;
    emA.filamentLastVolleyPenalized = true;
    // Hostile stale orphan volley 2 far away at (100, 100)
    emA.filamentPendingVolleys = [2, 100, 100, 90, 4000];

    expect(
      computeTwinBeamSameSpotDamageMultExpansion(stateAnchor, 270, 500, 6, false),
      'passKey=6 must ignore stale pending entryId=2 <= lastVolleyId=5 and apply 0.80x against committed V5',
    ).toBeCloseTo(0.8, 4);
    expect(
      computeTwinBeamSameSpotDamageMultExpansion(stateAnchor, 270, 500, 5, false),
      'passKey=5===lastVolleyId must ignore stale pending entryId=2 and reuse committed filamentLastVolleyPenalized verdict (0.80x)',
    ).toBeCloseTo(0.8, 4);
    expect(
      computeTwinBeamSameSpotDamageMultExpansion(stateAnchor, 270, 500, 0, false),
      'passKey=0 must ignore stale pending entryId=2 <= lastVolleyId=5 and apply 0.80x against committed V5',
    ).toBeCloseTo(0.8, 4);

    // Valid newer pending entryId=6 > lastVolleyId=5 MUST still supersede committed V5 for passKey=7
    emA.filamentPendingVolleys = [2, 100, 100, 90, 4000, 6, 150, 500, 104, 4000];
    expect(
      computeTwinBeamSameSpotDamageMultExpansion(stateAnchor, 150, 500, 7, false),
      'valid pending entryId=6 > lastVolleyId=5 must be selected as reference for passKey=7 (0.80x)',
    ).toBeCloseTo(0.8, 4);
    expect(
      computeTwinBeamSameSpotDamageMultExpansion(stateAnchor, 270, 500, 7, false),
      'passKey=7 at (270,500) is 120px away from valid pending entryId=6 at (150,500) -> 1.0x',
    ).toBe(1);
  });

  it('[R70-4][R5 P2-1b] truncates hostile oversized pending queues unconditionally', () => {
    // 1. Hostile oversized pending queue (20 blocked volleys = length 100 + 2 trailing garbage = 102)
    // when passKey=20 is ALREADY queued (alreadyQueued===true): must unconditionally truncate to <= 80 (multiple of 5)
    const stateOversized = makeCorruptedQueueState(71302);
    const emO = stateOversized.expansionMods!;
    stateOversized.tick = 220;
    const oversizedPending: number[] = [];
    for (let v = 1; v <= 20; v += 1) {
      oversizedPending.push(v, 310, 660, 190 + v, 4000);
      stateOversized.projectiles.push(makeCorruptedBlockerProj(9600 + v, v));
    }
    oversizedPending.push(777, 888); // length === 102
    emO.filamentPendingVolleys = oversizedPending;
    const target20 = injectAsher(stateOversized, { x: 250, y: 660, hp: 50_000, maxHp: 50_000, radius: 18 });
    const hitProj20 = makeCorruptedBlockerProj(9699, 20);
    onMainHitAsherExpansion(
      stateOversized,
      target20,
      false,
      100,
      0,
      true,
      [],
      { applyDamage: () => {} },
      0,
      false,
      false,
      false,
      false,
      hitProj20,
      target20.x,
      target20.y,
      100,
    );
    expect(
      emO.filamentPendingVolleys.length,
      'oversized hostile pending queue must truncate to <= 80 even when passKey is alreadyQueued',
    ).toBeLessThanOrEqual(80);
    expect(emO.filamentPendingVolleys.length % 5, 'truncated queue must stay stride-5 aligned').toBe(0);
    expect(emO.filamentLastVolleyId, 'oldest 4 volleys (1..4) must have force-flushed').toBe(4);
    expect(emO.filamentPendingVolleys[0], 'oldest remaining queued volley must be 5').toBe(5);
    expect(emO.filamentPendingVolleys[emO.filamentPendingVolleys.length - 5], 'newest queued volley must remain 20').toBe(20);
    expect(emO.filamentPendingVolleys[emO.filamentPendingVolleys.length - 4], 'better-ranked hit on volley 20 must update its anchor').toBeCloseTo(250, 1);

    // 3. Hostile oversized queue where alreadyQueued passKey=2 itself gets force-flushed during cap enforcement: must NOT re-insert volley 2
    const stateEvictSelf = makeCorruptedQueueState(71303);
    const emE = stateEvictSelf.expansionMods!;
    stateEvictSelf.tick = 220;
    const evictPending: number[] = [];
    for (let v = 1; v <= 20; v += 1) {
      evictPending.push(v, 310, 660, 190 + v, 4000);
      stateEvictSelf.projectiles.push(makeCorruptedBlockerProj(9700 + v, v));
    }
    emE.filamentPendingVolleys = evictPending;
    const target2 = injectAsher(stateEvictSelf, { x: 250, y: 660, hp: 50_000, maxHp: 50_000, radius: 18 });
    const hitProj2 = makeCorruptedBlockerProj(9799, 2);
    onMainHitAsherExpansion(
      stateEvictSelf,
      target2,
      false,
      100,
      0,
      true,
      [],
      { applyDamage: () => {} },
      0,
      false,
      false,
      false,
      false,
      hitProj2,
      target2.x,
      target2.y,
      100,
    );
    expect(emE.filamentPendingVolleys.length).toBeLessThanOrEqual(80);
    expect(emE.filamentPendingVolleys.length % 5).toBe(0);
    expect(emE.filamentLastVolleyId).toBe(4);
    expect(emE.filamentPendingVolleys[0], 'evicted passKey=2 must NOT be re-inserted ahead of volley 5').toBe(5);

    // 4. flushTwinBeamPendingVolleyIfReadyExpansion on hostile oversized blocked queue must also cap <= 80
    const stateFlushCap = makeCorruptedQueueState(71304);
    const emF = stateFlushCap.expansionMods!;
    stateFlushCap.tick = 220;
    const flushPending: number[] = [];
    for (let v = 1; v <= 20; v += 1) {
      flushPending.push(v, 310, 660, 190 + v, 4000);
      stateFlushCap.projectiles.push(makeCorruptedBlockerProj(9800 + v, v));
    }
    flushPending.push(999);
    emF.filamentPendingVolleys = flushPending;
    flushTwinBeamPendingVolleyIfReadyExpansion(stateFlushCap, []);
    expect(emF.filamentPendingVolleys.length).toBeLessThanOrEqual(80);
    expect(emF.filamentPendingVolleys.length % 5).toBe(0);
    expect(emF.filamentLastVolleyId).toBe(4);
    expect(emF.filamentPendingVolleys[0]).toBe(5);
  });
});
