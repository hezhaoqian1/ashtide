import { describe, expect, it } from 'vitest';
import { CARD_BY_ID } from '../src/data/cards.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import {
  DEFENSE_LINE_Y,
  TICK_RATE,
  TOP_ENGAGE_Y,
  TURRET_X,
  TURRET_Y,
  applyUpgradeCard,
  beginTide,
  createSimState,
  hashSimState,
  makeDataAsherSpec,
  stepSim,
  turretDefToCreateSimOptions,
  type Asher,
  type AsherSpec,
  type FireEvent,
  type HitEvent,
  type OverheatEvent,
  type SimState,
  type TideConfig,
} from '../src/sim/index.ts';

function makeEmptyTideProvider(): (tide: number) => TideConfig {
  return (tide: number) => ({
    tide,
    name: `协同审计第 ${tide} 潮`,
    isBossTide: false,
    intermissionTicks: 30,
    groups: [],
  });
}

function makeAsherFromDataId(
  dataId: string,
  id: number,
  x: number,
  y: number,
  overrides: Partial<Asher> = {},
): Asher {
  const spec: AsherSpec = makeDataAsherSpec(dataId, 1);
  return {
    id,
    kind: spec.id,
    name: spec.name,
    archetype: spec.archetype,
    x,
    y,
    vx: 0,
    vy: 0,
    radius: spec.radius,
    hp: spec.maxHp,
    maxHp: spec.maxHp,
    shield: spec.maxShield,
    maxShield: spec.maxShield,
    armor: spec.armor,
    hardness: spec.hardness ?? 0,
    baseHardness: spec.hardness ?? 0,
    speed: 0,
    contactDamage: spec.contactDamage,
    reward: spec.reward,
    isBoss: false,
    formIndex: 0,
    hitFlashMs: 0,
    ...(spec.kbResist !== undefined ? { kbResist: spec.kbResist } : {}),
    ...(spec.stopRange !== undefined && spec.stopRange > 0 ? { stopRange: spec.stopRange } : {}),
    ...overrides,
  };
}

describe('Synergy Audit Sim Fixes (RED -> GREEN)', () => {
  it('[Synergy-1 P1] ballistics-ricochet-edge re-aims post-knockback so mawbore and ridgebreaker+trifurcate achieve 0 whiffs', () => {
    // 1A: base mawbore + ballistics-ricochet-edge (critChance=0), side-by-side ash-dragger A(270,760), B(315,760)
    // Verify BOTH canonical ash-dragger (kbResist=0.2, misses 1/5) and kbResist=0 (misses 2/5 = 40% whiff)
    for (const kbResist of [0.2, 0] as const) {
      const opts = turretDefToCreateSimOptions(TURRET_BY_ID.mawbore);
      const state = createSimState(10101, {
        ...opts,
        turretSpec: {
          ...opts.turretSpec,
          critChance: 0,
        },
        enableUpgrades: false,
        tideProvider: makeEmptyTideProvider(),
      });
      expect(applyUpgradeCard(state, 'ballistics-ricochet-edge')).toBe(true);

      const draggerA = makeAsherFromDataId('ash-dragger', 101, 270, 760, {
        hp: 2000,
        maxHp: 2000,
        kbResist,
        speed: 0,
        vy: 0,
      });
      const draggerB = makeAsherFromDataId('ash-dragger', 102, 315, 760, {
        hp: 2000,
        maxHp: 2000,
        kbResist,
        speed: 0,
        vy: 0,
      });
      state.ashers.push(draggerA, draggerB);
      state.tideState.totalToSpawn = 2;
      state.tideState.spawnedCount = 2;

      const directThreshold = TURRET_BY_ID.mawbore.stats.damage * 0.85;
      const bounceProjIds = new Set<number>();
      let directHits = 0;
      let bounceHits = 0;

      for (let t = 0; t < 40; t += 1) {
        const evs = stepSim(state, { aimX: 270, aimY: 760, holdFire: t === 0 });
        for (const p of state.projectiles) {
          if (p.bouncedCount > 0) {
            bounceProjIds.add(p.id);
          }
        }
        for (const ev of evs) {
          if (ev.type === 'hit') {
            if (ev.damage > directThreshold) {
              bounceHits += 1;
            } else {
              directHits += 1;
            }
          }
        }
      }

      const bounceSpawned = bounceProjIds.size;
      expect(directHits, `mawbore kbResist=${kbResist} directHits`).toBe(5);
      expect(bounceSpawned, `mawbore kbResist=${kbResist} bounceSpawned`).toBe(5);
      expect(bounceHits, `mawbore kbResist=${kbResist} bounceHits`).toBe(bounceSpawned);
    }

    // 1B: ridgebreaker + ballistics-trifurcate-prism + ballistics-ricochet-edge (critChance=0), A(270,700), B(310,700)
    // Placed at close-mid y=700 matching trifurcate-prism's canonical 23.5deg fan so >=2 beams directly strike & knockback A/B on the same tick
    for (const tc of [
      { label: 'kbResist=0.2 aimMid', kbResist: 0.2, aimX: 290 },
      { label: 'kbResist=0 aimA', kbResist: 0, aimX: 270 },
    ]) {
      const opts = turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker);
      const state = createSimState(10102, {
        ...opts,
        turretSpec: {
          ...opts.turretSpec,
          critChance: 0,
        },
        enableUpgrades: false,
        tideProvider: makeEmptyTideProvider(),
      });
      expect(applyUpgradeCard(state, 'ballistics-trifurcate-prism')).toBe(true);
      expect(applyUpgradeCard(state, 'ballistics-ricochet-edge')).toBe(true);

      const draggerA = makeAsherFromDataId('ash-dragger', 201, 270, 700, {
        hp: 2000,
        maxHp: 2000,
        kbResist: tc.kbResist,
        speed: 0,
        vy: 0,
      });
      const draggerB = makeAsherFromDataId('ash-dragger', 202, 310, 700, {
        hp: 2000,
        maxHp: 2000,
        kbResist: tc.kbResist,
        speed: 0,
        vy: 0,
      });
      state.ashers.push(draggerA, draggerB);
      state.tideState.totalToSpawn = 2;
      state.tideState.spawnedCount = 2;

      const splitBaseDmg = state.turret.spec.damage; // 98 * 0.41 = 40.18
      const directThreshold = splitBaseDmg * 0.85;
      const bounceProjIds = new Set<number>();
      let directHits = 0;
      let bounceHits = 0;

      for (let t = 0; t < 45; t += 1) {
        const evs = stepSim(state, { aimX: tc.aimX, aimY: 700, holdFire: t === 0 });
        for (const p of state.projectiles) {
          if (p.bouncedCount > 0) {
            bounceProjIds.add(p.id);
          }
        }
        for (const ev of evs) {
          if (ev.type === 'hit') {
            if (ev.damage > directThreshold) {
              bounceHits += 1;
            } else {
              directHits += 1;
            }
          }
        }
      }

      const bounceSpawned = bounceProjIds.size;
      expect(directHits, `ridge+tri ${tc.label} directHits`).toBeGreaterThanOrEqual(2);
      expect(bounceSpawned, `ridge+tri ${tc.label} bounceSpawned`).toBe(directHits);
      expect(bounceHits, `ridge+tri ${tc.label} bounceHits`).toBe(bounceSpawned);
    }

    // 1C: in-place non-pierce ricochet (pierce=0, knockback=40) with simultaneous same-tick knockback on target neighbor
    {
      const state = createSimState(10103, {
        turretSpec: {
          ...turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker).turretSpec,
          critChance: 0,
          pierce: 0,
          projectileCount: 2,
          spreadRad: 0.066,
          knockback: 45,
        },
        enableUpgrades: false,
        tideProvider: makeEmptyTideProvider(),
      });
      expect(applyUpgradeCard(state, 'ballistics-ricochet-edge')).toBe(true);
      const a = makeAsherFromDataId('ash-dragger', 251, 250, 560, {
        hp: 2000,
        maxHp: 2000,
        kbResist: 0,
        speed: 0,
        vy: 0,
      });
      const b = makeAsherFromDataId('ash-dragger', 252, 290, 560, {
        hp: 2000,
        maxHp: 2000,
        kbResist: 0,
        speed: 0,
        vy: 0,
      });
      state.ashers.push(a, b);
      state.tideState.totalToSpawn = 2;
      state.tideState.spawnedCount = 2;

      const directThreshold = state.turret.spec.damage * 0.85;
      const bounceProjIds = new Set<number>();
      let directHits = 0;
      let bounceHits = 0;
      for (let t = 0; t < 40; t += 1) {
        const evs = stepSim(state, { aimX: 270, aimY: 560, holdFire: t === 0 });
        for (const p of state.projectiles) {
          if (p.bouncedCount > 0) {
            bounceProjIds.add(p.id);
          }
        }
        for (const ev of evs) {
          if (ev.type === 'hit') {
            if (ev.damage > directThreshold) {
              bounceHits += 1;
            } else {
              directHits += 1;
            }
          }
        }
      }
      expect(directHits).toBe(2);
      expect(bounceProjIds.size).toBe(2);
      expect(bounceHits).toBe(2);
    }
  });

  it('[Synergy-2 P1] tidereel preserves hitIds & pierceLeft on outbound->hover (2 hits = 234%, untouched apex flank still sliced, max 4 outbound+hover pierce)', () => {
    const opts = turretDefToCreateSimOptions(TURRET_BY_ID.tidereel);
    const baseDmg = TURRET_BY_ID.tidereel.stats.damage; // 33.5
    const retMult = TURRET_BY_ID.tidereel.stats.returnDamageMult; // 1.34

    // 2A: Cursor directly on stationary target (aimY = enemy.y = 450) + untouched lateral apex flank enemy (+35px)
    {
      const state = createSimState(10201, {
        ...opts,
        turretSpec: {
          ...opts.turretSpec,
          critChance: 0,
          spreadRad: 0,
          heatSpreadRad: 0,
        },
        enableUpgrades: false,
        tideProvider: makeEmptyTideProvider(),
      });

      const centerTarget = makeAsherFromDataId('ash-dragger', 301, TURRET_X, 450, {
        hp: 500,
        maxHp: 500,
        radius: 16,
        kbResist: 1,
        speed: 0,
        vy: 0,
      });
      const apexFlankTarget = makeAsherFromDataId('ash-dragger', 302, TURRET_X + 35, 450, {
        hp: 500,
        maxHp: 500,
        radius: 16,
        kbResist: 1,
        speed: 0,
        vy: 0,
      });
      state.ashers.push(centerTarget, apexFlankTarget);
      state.tideState.totalToSpawn = 2;
      state.tideState.spawnedCount = 2;

      const centerHits: HitEvent[] = [];
      const flankHits: HitEvent[] = [];

      for (let t = 0; t < 160; t += 1) {
        const evs = stepSim(state, { aimX: TURRET_X, aimY: 450, holdFire: t === 0 });
        for (const ev of evs) {
          if (ev.type === 'hit') {
            if (ev.targetId === centerTarget.id) {
              centerHits.push(ev);
            } else if (ev.targetId === apexFlankTarget.id) {
              flankHits.push(ev);
            }
          }
        }
      }

      expect(state.projectiles.length).toBe(0);
      // Exactly 2 hits on apex-centered target: outbound (100%) + return (134%) = 234%, NOT 3 hits (334%)!
      expect(centerHits.length).toBe(2);
      expect(centerHits[0]!.damage).toBeCloseTo(baseDmg, 4);
      expect(centerHits[1]!.damage).toBeCloseTo(baseDmg * retMult, 4);

      // Untouched lateral apex flank enemy (+35px) still gets sliced during hover (100%)
      expect(flankHits.length).toBeGreaterThanOrEqual(1);
      expect(flankHits[0]!.damage).toBeCloseTo(baseDmg, 4);
    }

    // 2B: Outbound+hover share the single 4-target pierce budget (not 4+4+4 = 12)
    {
      const state = createSimState(10202, {
        ...opts,
        turretSpec: {
          ...opts.turretSpec,
          critChance: 0,
          spreadRad: 0,
          heatSpreadRad: 0,
        },
        enableUpgrades: false,
        tideProvider: makeEmptyTideProvider(),
      });

      const ys = [720, 650, 580, 510];
      for (let i = 0; i < ys.length; i += 1) {
        state.ashers.push(
          makeAsherFromDataId('ash-dragger', 401 + i, TURRET_X, ys[i]!, {
            hp: 500,
            maxHp: 500,
            radius: 15,
            kbResist: 1,
            speed: 0,
            vy: 0,
          }),
        );
      }
      // 5th enemy sitting right at apex flank (TURRET_X + 35, 420)
      const fifthFlank = makeAsherFromDataId('ash-dragger', 405, TURRET_X + 35, 420, {
        hp: 500,
        maxHp: 500,
        radius: 15,
        kbResist: 1,
        speed: 0,
        vy: 0,
      });
      state.ashers.push(fifthFlank);
      state.tideState.totalToSpawn = 5;
      state.tideState.spawnedCount = 5;

      let hitsBeforeReturn = 0;
      let totalHits = 0;
      let enteredReturn = false;

      for (let t = 0; t < 160; t += 1) {
        const evs = stepSim(state, { aimX: TURRET_X, aimY: 420, holdFire: t === 0 });
        for (const ev of evs) {
          if (ev.type === 'hit') {
            totalHits += 1;
            if (!enteredReturn) {
              hitsBeforeReturn += 1;
            }
          }
        }
        if (state.projectiles[0]?.bladePhase === 'return') {
          enteredReturn = true;
        }
      }

      // Outbound exhausted all 4 pierces -> hover MUST NOT slice 5th enemy (hitsBeforeReturn === 4, total <= 8)
      expect(hitsBeforeReturn).toBe(4);
      expect(totalHits).toBeLessThanOrEqual(8);
    }

    // 2C: hover -> return allocates a fresh empty hitIds array so pre-step aliased hitIdsRef retains final-hover-tick hits
    {
      const state = createSimState(10203, {
        ...opts,
        turretSpec: {
          ...opts.turretSpec,
          critChance: 0,
          spreadRad: 0,
          heatSpreadRad: 0,
        },
        enableUpgrades: false,
        tideProvider: makeEmptyTideProvider(),
      });
      const anchor = makeAsherFromDataId('ash-dragger', 451, 105, 450, {
        hp: 1000,
        maxHp: 1000,
        speed: 0,
        vy: 0,
      });
      state.ashers.push(anchor);
      state.tideState.totalToSpawn = 2;
      state.tideState.spawnedCount = 2;

      let reachedFinalHoverTick = false;
      for (let t = 0; t < 120; t += 1) {
        stepSim(state, { aimX: TURRET_X, aimY: 450, holdFire: t === 0 });
        const blade = state.projectiles[0];
        if (blade?.bladePhase === 'hover' && blade.hoverTicksLeft === 1) {
          reachedFinalHoverTick = true;
          break;
        }
      }
      expect(reachedFinalHoverTick).toBe(true);

      const blade = state.projectiles[0]!;
      const lateHoverTarget = makeAsherFromDataId('ash-dragger', 452, TURRET_X + 30, 450, {
        hp: 500,
        maxHp: 500,
        radius: 16,
        kbResist: 1,
        speed: 0,
        vy: 0,
      });
      state.ashers.push(lateHoverTarget);

      const preHoverHitIdsRef = blade.hitIds;
      const preHoverHitIdsLen = preHoverHitIdsRef.length;

      const finalHoverEvs = stepSim(state, { aimX: TURRET_X, aimY: 450, holdFire: false });
      expect(blade.bladePhase).toBe('return');
      expect(finalHoverEvs.some((e) => e.type === 'hit' && e.targetId === lateHoverTarget.id)).toBe(
        true,
      );
      expect(preHoverHitIdsRef.slice(preHoverHitIdsLen)).toContain(lateHoverTarget.id);
      expect(blade.hitIds).not.toBe(preHoverHitIdsRef);
      expect(blade.hitIds).toEqual([]);
    }
  });

  it('[Synergy-3 P1] survival-recoil-bulwark enforces spec.range and opener optimalRangeMax / hasFiredInTide guard', () => {
    const opts = turretDefToCreateSimOptions(TURRET_BY_ID.mawbore);
    const bulwarkEff = CARD_BY_ID['survival-recoil-bulwark']!.ruleHook.effects.find(
      (e) => e.kind === 'hold_fire_field_repair',
    );
    expect(bulwarkEff?.kind).toBe('hold_fire_field_repair');
    const holdDelayTicks = Math.round(
      (bulwarkEff?.kind === 'hold_fire_field_repair' ? bulwarkEff.holdDelaySec : 0.7) * TICK_RATE,
    );
    const repairPerSec =
      bulwarkEff?.kind === 'hold_fire_field_repair' ? bulwarkEff.repairPerSec : 6;

    const state = createSimState(10301, {
      ...opts,
      turretSpec: {
        ...opts.turretSpec,
        critChance: 0,
      },
      enableUpgrades: false,
      tideProvider: makeEmptyTideProvider(),
    });
    expect(applyUpgradeCard(state, 'survival-recoil-bulwark')).toBe(true);

    // Enemy is engageable (> TOP_ENGAGE_Y=74 since y+r = 75+12 = 87), yet dist = 785 > mawbore range (760) + r (12) = 772
    const dragger = makeAsherFromDataId('ash-dragger', 501, TURRET_X, TURRET_Y - 785, {
      hp: 500,
      maxHp: 500,
      speed: 0,
      vy: 0,
    });
    expect(dragger.y + dragger.radius).toBeGreaterThan(TOP_ENGAGE_Y);
    state.ashers.push(dragger);
    state.tideState.totalToSpawn = 1;
    state.tideState.spawnedCount = 1;
    state.hp = 60;

    // 3A: dist = 785 > 760 + r, shotsFired = 0 -> MUST heal 0 HP
    for (let t = 0; t < holdDelayTicks + TICK_RATE; t += 1) {
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    }
    expect(state.turret.shotsFired).toBe(0);
    expect(state.cardMods.fieldRepairHoldTicks).toBe(0);
    expect(state.hp).toBe(60);

    // 3B: dist = 500 (inside range 760, outside optimalRangeMax 270 + r), shotsFired = 0 -> MUST heal 0 HP
    dragger.y = TURRET_Y - 500;
    for (let t = 0; t < holdDelayTicks + TICK_RATE; t += 1) {
      stepSim(state, { aimX: TURRET_X, aimY: 360, holdFire: false });
    }
    expect(state.turret.shotsFired).toBe(0);
    expect(state.cardMods.fieldRepairHoldTicks).toBe(0);
    expect(state.hp).toBe(60);

    // 3C: dist = 200 (inside mawbore optimalRangeMax=220), STILL shotsFired = 0 & breachedInTide = 0 -> opener idle guard blocks AFK healing!
    dragger.y = TURRET_Y - 200;
    for (let t = 0; t < holdDelayTicks + TICK_RATE; t += 1) {
      stepSim(state, { aimX: TURRET_X, aimY: 660, holdFire: false });
    }
    expect(state.turret.shotsFired).toBe(0);
    expect(state.cardMods.fieldRepairHoldTicks).toBe(0);
    expect(state.hp).toBe(60);

    // 3D: Move back to dist = 500 (still shotsFired = 0) -> stays 0; fire 1 shot (aiming aside so dragger lives) -> now hasFiredInTide=true -> heals!
    state.hp = 60;
    state.cardMods.fieldRepairHoldTicks = 0;
    dragger.y = TURRET_Y - 500;
    for (let t = 0; t < holdDelayTicks + 30; t += 1) {
      stepSim(state, { aimX: TURRET_X, aimY: 360, holdFire: false });
    }
    expect(state.hp).toBe(60);

    const hashBeforeFire = hashSimState(state);
    stepSim(state, { aimX: 60, aimY: 700, holdFire: true });
    expect(state.turret.shotsFired).toBe(1);
    expect(state.tideState.hasFiredInTide).toBe(true);
    expect(hashSimState(state)).not.toBe(hashBeforeFire);
    state.turret.fireCooldown = 0;

    for (let t = 0; t < holdDelayTicks + TICK_RATE; t += 1) {
      stepSim(state, { aimX: TURRET_X, aimY: 360, holdFire: false });
    }
    expect(state.hp).toBeCloseTo(60 + repairPerSec, 4);

    // 3E: Even with hasFiredInTide=true, moving enemy back out of max range (dist = 785 > 760 + r) MUST stop healing!
    state.hp = 60;
    state.cardMods.fieldRepairHoldTicks = 0;
    dragger.y = TURRET_Y - 785;
    for (let t = 0; t < holdDelayTicks + TICK_RATE; t += 1) {
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    }
    expect(state.cardMods.fieldRepairHoldTicks).toBe(0);
    expect(state.hp).toBe(60);

    // 3F: beginTide resets hasFiredInTide, and legacy snapshot without hasFiredInTide hashes identically to false
    beginTide(state, 2, [], makeEmptyTideProvider());
    expect(state.tideState.hasFiredInTide === true).toBe(false);
    const legacySnap = structuredClone(state) as SimState;
    delete legacySnap.tideState.hasFiredInTide;
    const explicitFalseSnap = structuredClone(state) as SimState;
    explicitFalseSnap.tideState.hasFiredInTide = false;
    expect(hashSimState(legacySnap)).toBe(hashSimState(explicitFalseSnap));
  });

  it('[Synergy-5 P1] overheat unlock clears fireCooldown to 0 and skips throttle rescale during lock so turret fires within 1 tick of unlock', () => {
    // 4A: cinderlob overheating at Tier 3 then shifting to Tier 0 during lock
    {
      const opts = turretDefToCreateSimOptions(TURRET_BY_ID.cinderlob);
      const state = createSimState(10401, {
        ...opts,
        turretSpec: {
          ...opts.turretSpec,
          critChance: 0,
          spreadRad: 0,
          heatSpreadRad: 0,
        },
        enableUpgrades: false,
        tideProvider: makeEmptyTideProvider(),
      });
      const anchor = makeAsherFromDataId('ash-dragger', 601, 105, 400, {
        hp: 10000,
        maxHp: 10000,
        speed: 0,
        vy: 0,
      });
      state.ashers.push(anchor);
      state.tideState.totalToSpawn = 1;
      state.tideState.spawnedCount = 1;

      let enteredOhTick = -1;
      let unlockTick = -1;
      let cooldownAtUnlock = -1;
      let firstFireAfterUnlockTick = -1;

      // Allow enough ticks for cinderlob's canonical 9.4s overheat lock (~564 ticks) + entry ticks
      for (let t = 0; t < 840; t += 1) {
        const tier = enteredOhTick === -1 ? 3 : 0;
        const evs = stepSim(state, {
          aimX: TURRET_X,
          aimY: 400,
          holdFire: true,
          throttleTier: tier,
        });

        for (const ev of evs) {
          if (ev.type === 'overheat') {
            if ((ev as OverheatEvent).entered && enteredOhTick === -1) {
              enteredOhTick = state.tick;
            } else if (!(ev as OverheatEvent).entered && enteredOhTick !== -1 && unlockTick === -1) {
              unlockTick = state.tick;
              cooldownAtUnlock = state.turret.fireCooldown;
            }
          } else if (ev.type === 'fire' && unlockTick !== -1 && firstFireAfterUnlockTick === -1) {
            firstFireAfterUnlockTick = (ev as FireEvent).tick;
          }
        }
        if (firstFireAfterUnlockTick !== -1) {
          break;
        }
      }

      expect(enteredOhTick).toBeGreaterThan(0);
      expect(unlockTick).toBeGreaterThan(enteredOhTick);
      expect(cooldownAtUnlock).toBe(0);
      expect(firstFireAfterUnlockTick).toBeGreaterThanOrEqual(unlockTick);
      expect(firstFireAfterUnlockTick - unlockTick).toBeLessThanOrEqual(1);
    }

    // 4B: mawbore + chassis-charge-capacitor + chassis-kill-vent at Tier 0 (passive unlock AND kill-vent unlock)
    for (const mode of ['passive', 'kill_vent'] as const) {
      const opts = turretDefToCreateSimOptions(TURRET_BY_ID.mawbore);
      const state = createSimState(10402, {
        ...opts,
        turretSpec: {
          ...opts.turretSpec,
          critChance: 0,
          spreadRad: 0,
          heatSpreadRad: 0,
        },
        enableUpgrades: false,
        tideProvider: makeEmptyTideProvider(),
      });
      expect(applyUpgradeCard(state, 'chassis-charge-capacitor')).toBe(true);
      expect(applyUpgradeCard(state, 'chassis-kill-vent')).toBe(true);

      const anchor = makeAsherFromDataId('ash-dragger', 701, 105, 400, {
        hp: 10000,
        maxHp: 10000,
        speed: 0,
        vy: 0,
      });
      state.ashers.push(anchor);
      if (mode === 'kill_vent') {
        // Place a fragile enemy straight ahead at dist=150 so the overheating shot's pellets kill it ~6 ticks later while overheated
        const victim = makeAsherFromDataId('ash-dragger', 702, TURRET_X, TURRET_Y - 150, {
          hp: 1,
          maxHp: 30,
          speed: 0,
          vy: 0,
        });
        state.ashers.push(victim);
      }
      state.tideState.totalToSpawn = state.ashers.length;
      state.tideState.spawnedCount = state.ashers.length;

      // Pre-heat turret so a single Tier 0 shot pushes it over 100 heat and enters overheat with a ~1.47s Tier-0 fireCooldown
      state.turret.throttleTier = 0;
      state.turret.heat = 95;

      let enteredOhTick = -1;
      let killTick = -1;
      let unlockTick = -1;
      let cooldownAtUnlock = -1;
      let firstFireAfterUnlockTick = -1;

      for (let t = 0; t < 840; t += 1) {
        const evs = stepSim(state, {
          aimX: TURRET_X,
          aimY: 400,
          holdFire: true,
          throttleTier: 0,
        });
        // In kill_vent mode, lower heat right after entry so turret stays overheated passively until the kill itself unlocks it
        if (mode === 'kill_vent' && enteredOhTick !== -1 && state.tick === enteredOhTick + 1) {
          const unlockThreshold = state.turret.spec.maxHeat * state.turret.spec.overheatUnlockRatio;
          state.turret.heat = unlockThreshold + state.turret.spec.overheatCoolRate * 0.18;
        }
        for (const ev of evs) {
          if (ev.type === 'kill' && killTick === -1) {
            killTick = ev.tick;
          } else if (ev.type === 'overheat') {
            if ((ev as OverheatEvent).entered && enteredOhTick === -1) {
              enteredOhTick = state.tick;
            } else if (!(ev as OverheatEvent).entered && enteredOhTick !== -1 && unlockTick === -1) {
              unlockTick = state.tick;
              cooldownAtUnlock = state.turret.fireCooldown;
            }
          } else if (ev.type === 'fire' && unlockTick !== -1 && firstFireAfterUnlockTick === -1) {
            firstFireAfterUnlockTick = (ev as FireEvent).tick;
          }
        }
        if (firstFireAfterUnlockTick !== -1) {
          break;
        }
      }

      expect(enteredOhTick, `${mode}: enteredOhTick`).toBeGreaterThan(0);
      expect(unlockTick, `${mode}: unlockTick`).toBeGreaterThan(enteredOhTick);
      if (mode === 'kill_vent') {
        expect(killTick, `${mode}: kill must occur`).toBeGreaterThan(enteredOhTick);
        expect(unlockTick, `${mode}: unlock must be triggered by kill-vent`).toBe(killTick);
      }
      expect(cooldownAtUnlock, `${mode}: cooldownAtUnlock`).toBe(0);
      expect(firstFireAfterUnlockTick, `${mode}: firstFireAfterUnlockTick`).toBeGreaterThanOrEqual(
        unlockTick,
      );
      expect(
        firstFireAfterUnlockTick - unlockTick,
        `${mode}: unlock-to-fire ticks`,
      ).toBeLessThanOrEqual(1);
    }
  });

  it('[Synergy-8a P2] survival-reactive-counterbarrage scales knockback by trifurcate-prism damageMult (23.5px) and tags HitEvent with isCounterSalvo: true', () => {
    const opts = turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker);
    const trifurcateEff = CARD_BY_ID['ballistics-trifurcate-prism']!.ruleHook.effects.find(
      (e) => e.kind === 'split_projectile',
    );
    const splitDamageMult =
      trifurcateEff?.kind === 'split_projectile' ? trifurcateEff.damageMultiplier : 1; // 0.47
    const baseKb = TURRET_BY_ID.ridgebreaker.stats.knockback; // 50
    const expectedScaledKb = baseKb * splitDamageMult; // 23.5

    // 5A: ember-spitter with kbResist=0 -> exact 23.5px push & HitEvent.isCounterSalvo === true
    {
      const state = createSimState(10501, {
        ...opts,
        turretSpec: {
          ...opts.turretSpec,
          critChance: 0,
        },
        enableUpgrades: false,
        tideProvider: makeEmptyTideProvider(),
      });
      expect(applyUpgradeCard(state, 'ballistics-trifurcate-prism')).toBe(true);
      expect(applyUpgradeCard(state, 'survival-reactive-counterbarrage')).toBe(true);

      const startY = 400;
      const spitter = makeAsherFromDataId('ember-spitter', 801, TURRET_X, startY, {
        hp: 500,
        maxHp: 500,
        kbResist: 0,
        stopRange: DEFENSE_LINE_Y - startY,
        rangedAttackIntervalTicks: 100,
        rangedCooldownTicks: 1,
        contactDamage: 8,
      });
      state.ashers.push(spitter);
      state.tideState.totalToSpawn = 1;
      state.tideState.spawnedCount = 1;

      const evs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const hits = evs.filter((e): e is HitEvent => e.type === 'hit');
      expect(hits.length).toBe(1);
      expect(hits[0]!.targetId).toBe(spitter.id);
      expect(hits[0]!.isCounterSalvo).toBe(true);
      expect(startY - spitter.y).toBeCloseTo(expectedScaledKb, 4);
      expect(state.tideState.hasFiredInTide).toBe(true);
    }

    // 5B: canonical ember-spitter (kbResist=0.15) -> exact 23.5 * 0.85 = 19.975px push; normal shot omits isCounterSalvo
    {
      const state = createSimState(10502, {
        ...opts,
        turretSpec: {
          ...opts.turretSpec,
          critChance: 0,
        },
        enableUpgrades: false,
        tideProvider: makeEmptyTideProvider(),
      });
      expect(applyUpgradeCard(state, 'ballistics-trifurcate-prism')).toBe(true);
      expect(applyUpgradeCard(state, 'survival-reactive-counterbarrage')).toBe(true);

      const startY = 400;
      const spitter = makeAsherFromDataId('ember-spitter', 802, TURRET_X, startY, {
        hp: 500,
        maxHp: 500,
        stopRange: DEFENSE_LINE_Y - startY,
        rangedAttackIntervalTicks: 100,
        rangedCooldownTicks: 1,
        contactDamage: 8,
      });
      const kbResist = spitter.kbResist ?? 0;
      expect(kbResist).toBeCloseTo(0.15, 6);
      state.ashers.push(spitter);
      state.tideState.totalToSpawn = 1;
      state.tideState.spawnedCount = 1;

      const counterEvs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const counterHit = counterEvs.find((e): e is HitEvent => e.type === 'hit');
      expect(counterHit?.isCounterSalvo).toBe(true);
      expect(startY - spitter.y).toBeCloseTo(expectedScaledKb * (1 - kbResist), 4);

      // Fire a normal shot and verify normal HitEvent does NOT set isCounterSalvo
      state.turret.fireCooldown = 0;
      spitter.rangedCooldownTicks = 999;
      let normalHit: HitEvent | undefined;
      for (let t = 0; t < 40 && normalHit === undefined; t += 1) {
        const evs = stepSim(state, { aimX: TURRET_X, aimY: spitter.y, holdFire: t === 0 });
        normalHit = evs.find((e): e is HitEvent => e.type === 'hit');
      }
      expect(normalHit).toBeDefined();
      expect(normalHit!.isCounterSalvo).toBeUndefined();
    }
  });
});
