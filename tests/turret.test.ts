import { describe, expect, it } from 'vitest';
import {
  BASE_HIT_FLASH_MS,
  DEFAULT_ASHER_SPEC,
  DEFAULT_TURRET_SPEC,
  DEFENSE_LINE_Y,
  MAX_AIM_ANGLE,
  MIN_AIM_ANGLE,
  TOP_ENGAGE_Y,
  TURRET_X,
  TURRET_Y,
  createSimState,
  stepSim,
  type AsherSpec,
  type HitEvent,
  type KillEvent,
  type OverheatEvent,
  type RunEndEvent,
  type SimEvent,
  type TideConfig,
  type TurretHitEvent,
} from '../src/sim/index.ts';

function singleTargetTideProvider(
  spec: AsherSpec,
  options: {
    readonly count?: number;
    readonly laneX?: readonly number[];
    readonly startDelayTicks?: number;
    readonly spawnIntervalTicks?: number;
    readonly intermissionTicks?: number;
    readonly isBossTide?: boolean;
  } = {},
): (tide: number) => TideConfig {
  return (tide: number) => ({
    tide,
    name: `测试第 ${tide} 潮`,
    isBossTide: options.isBossTide ?? false,
    intermissionTicks: options.intermissionTicks ?? 60,
    groups: [
      {
        spec,
        count: options.count ?? 1,
        spawnIntervalTicks: options.spawnIntervalTicks ?? 1,
        startDelayTicks: options.startDelayTicks ?? 0,
        laneX: options.laneX ?? [TURRET_X],
      },
    ],
  });
}

describe('turret aiming, heat cycle, collision, damage, and tide lifecycle', () => {
  it('clamps aim angles to the upper firing arc and never 180-flips when aiming below the turret', () => {
    const state = createSimState(101);

    // Straight ahead
    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(state.turret.aimAngle).toBeCloseTo(-Math.PI / 2, 6);

    // Far bottom-left below turret -> clamps smoothly to left bound (MIN_AIM_ANGLE)
    stepSim(state, { aimX: 0, aimY: TURRET_Y + 120, holdFire: false });
    expect(state.turret.aimAngle).toBeCloseTo(MIN_AIM_ANGLE, 6);

    // Directly below turret -> stays straight upward (-PI/2) because aimY is clamped to turret.y - 16
    stepSim(state, { aimX: TURRET_X, aimY: TURRET_Y + 120, holdFire: false });
    expect(state.turret.aimAngle).toBeCloseTo(-Math.PI / 2, 6);

    // Far bottom-right below turret -> clamps smoothly to right bound (MAX_AIM_ANGLE)
    stepSim(state, { aimX: 540, aimY: TURRET_Y + 120, holdFire: false });
    expect(state.turret.aimAngle).toBeCloseTo(MAX_AIM_ANGLE, 6);

    // Non-finite inputs preserve previous valid angle
    const beforeNan = state.turret.aimAngle;
    stepSim(state, { aimX: Number.NaN, aimY: Number.POSITIVE_INFINITY, holdFire: false });
    expect(state.turret.aimAngle).toBe(beforeNan);
  });

  it('completes the full auto-fire -> overheat lockout -> cool unlock -> resume firing cycle', () => {
    const state = createSimState(202, {
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        fireRate: 10,
        heatPerShot: 20,
        maxHeat: 100,
        coolRate: 10,
        overheatCoolRate: 50,
        overheatUnlockRatio: 0.25,
      },
      tideProvider: singleTargetTideProvider(
        { ...DEFAULT_ASHER_SPEC, maxHp: 50000, speed: 0 },
        { laneX: [100] },
      ),
    });

    const overheatEvents: OverheatEvent[] = [];
    let shotsWhileOverheated = 0;
    let enteredOverheat = false;
    let exitedOverheat = false;
    let shotsAfterUnlock = 0;

    for (let t = 0; t < 400; t += 1) {
      const wasOverheated = state.turret.overheated;
      const events = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: true });

      for (const ev of events) {
        if (ev.type === 'overheat') {
          overheatEvents.push(ev);
          if (ev.entered) {
            enteredOverheat = true;
          } else {
            exitedOverheat = true;
          }
        }
        if (ev.type === 'fire') {
          if (wasOverheated) {
            shotsWhileOverheated += 1;
          }
          if (exitedOverheat) {
            shotsAfterUnlock += 1;
          }
        }
      }

      if (exitedOverheat && shotsAfterUnlock >= 2) {
        break;
      }
    }

    expect(enteredOverheat).toBe(true);
    expect(exitedOverheat).toBe(true);
    expect(shotsWhileOverheated).toBe(0);
    expect(shotsAfterUnlock).toBeGreaterThanOrEqual(2);
    expect(overheatEvents.some((e) => e.entered)).toBe(true);
    expect(overheatEvents.some((e) => !e.entered)).toBe(true);

    // Verify manual pause cools down without firing
    const heatBeforePause = state.turret.heat;
    let shotsDuringPause = 0;
    for (let t = 0; t < 30; t += 1) {
      const evs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      shotsDuringPause += evs.filter((e) => e.type === 'fire').length;
    }
    expect(shotsDuringPause).toBe(0);
    expect(state.turret.heat).toBeLessThan(heatBeforePause);
  });

  it('prevents tunneling for extreme-velocity projectiles and hits point-blank ashers near the defense line', () => {
    const state = createSimState(303, {
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        spreadRad: 0,
        projectileSpeed: 6000, // 100 px per tick (> 2.9x asher diameter)
        projectileRadius: 4,
        damage: 25,
        critChance: 0,
      },
      tideProvider: singleTargetTideProvider(
        { ...DEFAULT_ASHER_SPEC, maxHp: 200, speed: 0, radius: 17 },
        { startDelayTicks: 0, laneX: [TURRET_X] },
      ),
    });

    // Spawn the asher on tick 1 without firing yet
    stepSim(state, { aimX: TURRET_X, aimY: 100, holdFire: false });
    expect(state.ashers.length).toBe(1);

    // Move asher to middle of road so high-speed swept segment crosses it in a single tick
    state.ashers[0]!.y = 450;

    let hitCount = 0;
    for (let t = 0; t < 15; t += 1) {
      const evs = stepSim(state, { aimX: TURRET_X, aimY: 100, holdFire: t === 0 });
      hitCount += evs.filter((e) => e.type === 'hit').length;
    }
    expect(hitCount).toBe(1);

    // Point-blank test: asher pressed right against the defense line (between muzzle & turret)
    state.ashers[0]!.y = DEFENSE_LINE_Y - 1;
    state.turret.fireCooldown = 0;
    const pbEvents = stepSim(state, { aimX: TURRET_X, aimY: 100, holdFire: true });
    const pbHits = pbEvents.filter((e): e is HitEvent => e.type === 'hit');
    expect(pbHits.length).toBe(1);
    expect(pbHits[0]!.targetId).toBe(state.ashers[0]!.id);
  });

  it('orders multi-target swept hits closest-first and respects pierce counts without double-hitting', () => {
    const state = createSimState(404, {
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        spreadRad: 0,
        projectileSpeed: 4800, // 80 px/tick
        damage: 20,
        critChance: 0,
        pierce: 1,
      },
      tideProvider: singleTargetTideProvider(
        { ...DEFAULT_ASHER_SPEC, maxHp: 100, speed: 0, radius: 15 },
        { count: 2, startDelayTicks: 0, spawnIntervalTicks: 1, laneX: [TURRET_X] },
      ),
    });

    // Spawn both ashers while holding fire off
    stepSim(state, { aimX: TURRET_X, aimY: 100, holdFire: false });
    stepSim(state, { aimX: TURRET_X, aimY: 100, holdFire: false });
    expect(state.ashers.length).toBe(2);

    // Put asher[0] farther (y = 420) and asher[1] closer to turret (y = 470)
    const farAsher = state.ashers[0]!;
    const nearAsher = state.ashers[1]!;
    farAsher.y = 420;
    nearAsher.y = 470;

    const hitOrder: HitEvent[] = [];
    for (let t = 0; t < 20; t += 1) {
      const evs = stepSim(state, { aimX: TURRET_X, aimY: 100, holdFire: t === 0 });
      for (const ev of evs) {
        if (ev.type === 'hit') {
          hitOrder.push(ev);
        }
      }
    }

    expect(hitOrder.length).toBe(2);
    expect(hitOrder[0]!.targetId).toBe(nearAsher.id);
    expect(hitOrder[0]!.piercedCount).toBe(0);
    expect(hitOrder[1]!.targetId).toBe(farAsher.id);
    expect(hitOrder[1]!.piercedCount).toBe(1);
    expect(nearAsher.hp).toBe(80);
    expect(farAsher.hp).toBe(80);
  });

  it('applies crits, armor mitigation, shield absorption, and shorter flashMs for harder targets', () => {
    function runSingleHit(
      spec: AsherSpec,
      critChance: number,
    ): { readonly hit: HitEvent; readonly asherAfter: { hp: number; shield: number; hardness: number } } {
      const state = createSimState(505, {
        turretSpec: {
          ...DEFAULT_TURRET_SPEC,
          spreadRad: 0,
          damage: 24,
          critChance,
          critMultiplier: 2.0,
          projectileSpeed: 2400,
        },
        tideProvider: singleTargetTideProvider(spec, { startDelayTicks: 0, laneX: [TURRET_X] }),
      });

      stepSim(state, { aimX: TURRET_X, aimY: 100, holdFire: false });
      state.ashers[0]!.y = 600;

      for (let t = 0; t < 20; t += 1) {
        const evs = stepSim(state, { aimX: TURRET_X, aimY: 100, holdFire: t === 0 });
        const hit = evs.find((e): e is HitEvent => e.type === 'hit');
        if (hit) {
          const remaining = state.ashers[0]!;
          return {
            hit,
            asherAfter: {
              hp: remaining.hp,
              shield: remaining.shield,
              hardness: remaining.hardness,
            },
          };
        }
      }
      throw new Error('Expected projectile to hit asher');
    }

    const softNormal = runSingleHit({ ...DEFAULT_ASHER_SPEC, maxHp: 200, armor: 0, maxShield: 0 }, 0);
    const softCrit = runSingleHit({ ...DEFAULT_ASHER_SPEC, maxHp: 200, armor: 0, maxShield: 0 }, 1);
    const armoredNormal = runSingleHit({ ...DEFAULT_ASHER_SPEC, maxHp: 200, armor: 50, maxShield: 0 }, 0);
    const shieldedNormal = runSingleHit(
      { ...DEFAULT_ASHER_SPEC, maxHp: 200, armor: 0, maxShield: 100 },
      0,
    );

    // Unarmored baseline: exact 80ms flash and full damage
    expect(softNormal.hit.isCrit).toBe(false);
    expect(softNormal.hit.damage).toBe(24);
    expect(softNormal.hit.armorMitigated).toBe(0);
    expect(softNormal.hit.hardness).toBe(0);
    expect(softNormal.hit.flashMs).toBe(BASE_HIT_FLASH_MS);

    // Crit doubles damage
    expect(softCrit.hit.isCrit).toBe(true);
    expect(softCrit.hit.damage).toBe(48);

    // Armor mitigates damage and strictly shortens hit flash
    expect(armoredNormal.hit.damage).toBeLessThan(softNormal.hit.damage);
    expect(armoredNormal.hit.armorMitigated).toBeGreaterThan(0);
    expect(armoredNormal.hit.hardness).toBeGreaterThan(0);
    expect(armoredNormal.hit.flashMs).toBeLessThan(softNormal.hit.flashMs);
    expect(armoredNormal.hit.flashMs).toBeGreaterThanOrEqual(35);
    expect(armoredNormal.hit.flashMs).toBeLessThanOrEqual(55);

    // Shield absorbs damage before HP and shortens hit flash
    expect(shieldedNormal.hit.shieldDamage).toBe(24);
    expect(shieldedNormal.hit.hpDamage).toBe(0);
    expect(shieldedNormal.asherAfter.shield).toBe(76);
    expect(shieldedNormal.asherAfter.hp).toBe(200);
    expect(shieldedNormal.hit.flashMs).toBeLessThan(softNormal.hit.flashMs);
    expect(shieldedNormal.hit.flashMs).toBeGreaterThanOrEqual(35);
    expect(shieldedNormal.hit.flashMs).toBeLessThanOrEqual(55);

    // Breaking shield lowers hardness so subsequent body hits flash full 80ms
    const shieldBreakState = createSimState(506, {
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        spreadRad: 0,
        damage: 24,
        critChance: 0,
        projectileSpeed: 2400,
      },
      tideProvider: singleTargetTideProvider(
        { ...DEFAULT_ASHER_SPEC, maxHp: 200, armor: 0, maxShield: 10, speed: 0 },
        { startDelayTicks: 0, laneX: [TURRET_X] },
      ),
    });
    stepSim(shieldBreakState, { aimX: TURRET_X, aimY: 100, holdFire: false });
    shieldBreakState.ashers[0]!.y = 600;
    const breakHits: HitEvent[] = [];
    for (let t = 0; t < 40 && breakHits.length < 2; t += 1) {
      const evs = stepSim(shieldBreakState, { aimX: TURRET_X, aimY: 100, holdFire: true });
      for (const ev of evs) {
        if (ev.type === 'hit') {
          breakHits.push(ev);
        }
      }
    }
    expect(breakHits.length).toBe(2);
    expect(breakHits[0]!.shieldDamage).toBe(10);
    expect(breakHits[0]!.hpDamage).toBe(14);
    expect(breakHits[0]!.flashMs).toBeLessThan(BASE_HIT_FLASH_MS);
    expect(breakHits[1]!.shieldDamage).toBe(0);
    expect(breakHits[1]!.hpDamage).toBe(24);
    expect(breakHits[1]!.flashMs).toBe(BASE_HIT_FLASH_MS);
  });

  it('awards scrap/score on kills, transitions through intermission to next tide, and supports victory & boss_spawn', () => {
    const bossSpec: AsherSpec = {
      ...DEFAULT_ASHER_SPEC,
      id: 'ash_warden_1',
      name: '裂灰执潮者',
      archetype: 'warden',
      maxHp: 40,
      speed: 40,
      reward: 35,
      isBoss: true,
      formIndex: 1,
    };

    const state = createSimState(606, {
      totalTides: 2,
      enableUpgrades: false,
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        spreadRad: 0,
        damage: 50,
        critChance: 0,
      },
      tideProvider: (tide) =>
        tide === 1
          ? singleTargetTideProvider(
              { ...DEFAULT_ASHER_SPEC, maxHp: 40, speed: 60, reward: 15 },
              { startDelayTicks: 1, intermissionTicks: 10, laneX: [TURRET_X] },
            )(tide)
          : singleTargetTideProvider(bossSpec, {
              startDelayTicks: 1,
              intermissionTicks: 10,
              laneX: [TURRET_X],
              isBossTide: true,
            })(tide),
    });

    const allEvents: SimEvent[] = [...state.lastEvents];
    let sawIntermission = false;

    for (let t = 0; t < 240; t += 1) {
      const evs = stepSim(state, { aimX: TURRET_X, aimY: 100, holdFire: true });
      allEvents.push(...evs);
      if (state.phase === 'intermission') {
        sawIntermission = true;
      }
      if (state.phase === 'victory') {
        break;
      }
    }

    const kills = allEvents.filter((e): e is KillEvent => e.type === 'kill');
    const runEnd = allEvents.find((e): e is RunEndEvent => e.type === 'run_end');

    expect(sawIntermission).toBe(true);
    expect(kills.length).toBe(2);
    expect(allEvents.some((e) => e.type === 'tide_clear' && e.tide === 1)).toBe(true);
    expect(allEvents.some((e) => e.type === 'tide_start' && e.tide === 2 && e.isBossTide)).toBe(
      true,
    );
    expect(allEvents.some((e) => e.type === 'boss_spawn' && e.name === '裂灰执潮者')).toBe(true);
    expect(state.phase).toBe('victory');
    expect(state.kills).toBe(2);
    expect(state.scrap).toBe(50);
    expect(state.score).toBe(500);
    expect(runEnd?.outcome).toBe('victory');
    expect(state.summary?.outcome).toBe('victory');
    expect(state.summary?.finalTide).toBe(2);
  });

  it('reduces defense HP when ashers breach DEFENSE_LINE_Y and ends in defeat (never victory) on lethal final breach', () => {
    const state = createSimState(707, {
      totalTides: 1,
      maxHp: 20,
      tideProvider: singleTargetTideProvider(
        { ...DEFAULT_ASHER_SPEC, speed: 600, contactDamage: 12 },
        { count: 2, startDelayTicks: 1, spawnIntervalTicks: 5, laneX: [TURRET_X] },
      ),
    });

    const turretHits: TurretHitEvent[] = [];
    let runEnd: RunEndEvent | undefined;

    for (let t = 0; t < 200; t += 1) {
      const evs = stepSim(state, { aimX: TURRET_X, aimY: 100, holdFire: false });
      for (const ev of evs) {
        if (ev.type === 'turret_hit') {
          turretHits.push(ev);
        } else if (ev.type === 'run_end') {
          runEnd = ev;
        }
      }
      if (state.phase === 'defeat') {
        break;
      }
    }

    expect(turretHits.length).toBe(2);
    expect(turretHits[0]!.remainingHp).toBe(8);
    expect(turretHits[1]!.remainingHp).toBe(0);
    expect(state.hp).toBe(0);
    expect(state.phase).toBe('defeat');
    expect(runEnd?.outcome).toBe('defeat');
    expect(state.summary?.outcome).toBe('defeat');

    // Subsequent stepSim calls after defeat are frozen no-ops
    const tickAtDefeat = state.tick;
    const postEvents = stepSim(state, { aimX: TURRET_X, aimY: 100, holdFire: true });
    expect(postEvents).toEqual([]);
    expect(state.tick).toBe(tickAtDefeat);
  });

  it('applies continuous passive cooling (Net-Heat model) while firing: net > 0 overheats predictably while net <= 0 sustains infinite fire', () => {
    // Default autocannon at Standard tier (1): gross 7.5 * 2.8 = 21/s, cool 16/s -> net +5/s -> overheats in ~20s
    const autoState = createSimState(808, {
      tideProvider: singleTargetTideProvider(
        { ...DEFAULT_ASHER_SPEC, maxHp: 50000, speed: 0 },
        { laneX: [100] },
      ),
    });

    let overheatTick = -1;
    for (let t = 0; t < 1500; t += 1) {
      const evs = stepSim(autoState, { aimX: TURRET_X, aimY: 200, holdFire: true });
      if (evs.some((e) => e.type === 'overheat' && e.entered)) {
        overheatTick = autoState.tick;
        break;
      }
    }
    expect(overheatTick).toBeGreaterThan(1000);
    expect(overheatTick).toBeLessThan(1300);
    expect(autoState.turret.overheated).toBe(true);

    // Tier 0 (省热) on default autocannon: net <= 0 -> fires continuously for 60s with 0 overheats
    const coolState = createSimState(808, {
      tideProvider: singleTargetTideProvider(
        { ...DEFAULT_ASHER_SPEC, maxHp: 50000, speed: 0 },
        { laneX: [100] },
      ),
    });
    for (let t = 0; t < 3600; t += 1) {
      stepSim(coolState, { aimX: TURRET_X, aimY: 200, holdFire: true, throttleTier: 0 });
    }
    expect(coolState.turret.overheated).toBe(false);
    expect(coolState.turret.shotsFired).toBeGreaterThan(250);
    expect(coolState.turret.heat).toBeLessThan(10);

    // Slow heavy cannon where gross (2 * 14 = 28/s) > coolRate (18/s) -> net +10/s -> overheats cleanly;
    // whereas if gross (2 * 12 = 24/s) <= coolRate (28/s) -> net -4/s -> never overheats under Net-Heat!
    const heavyOverheatState = createSimState(809, {
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        id: 'heavy_cannon',
        name: '单发重炮',
        fireRate: 2,
        heatPerShot: 14,
        coolRate: 18,
        maxHeat: 100,
      },
      tideProvider: singleTargetTideProvider(
        { ...DEFAULT_ASHER_SPEC, maxHp: 50000, speed: 0 },
        { laneX: [100] },
      ),
    });

    let heavyOverheated = false;
    for (let t = 0; t < 700; t += 1) {
      const evs = stepSim(heavyOverheatState, { aimX: TURRET_X, aimY: 200, holdFire: true });
      if (evs.some((e) => e.type === 'overheat' && e.entered)) {
        heavyOverheated = true;
        break;
      }
    }
    expect(heavyOverheated).toBe(true);

    const heavySustainedState = createSimState(810, {
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        id: 'heavy_cannon',
        name: '单发重炮',
        fireRate: 2,
        heatPerShot: 12,
        coolRate: 28,
        maxHeat: 100,
      },
      tideProvider: singleTargetTideProvider(
        { ...DEFAULT_ASHER_SPEC, maxHp: 50000, speed: 0 },
        { laneX: [100] },
      ),
    });
    for (let t = 0; t < 600; t += 1) {
      stepSim(heavySustainedState, { aimX: TURRET_X, aimY: 200, holdFire: true });
    }
    expect(heavySustainedState.turret.overheated).toBe(false);
    expect(heavySustainedState.turret.shotsFired).toBeGreaterThanOrEqual(18);
  });

  it('respects exact startDelayTicks and spawnIntervalTicks without tick-1 double spawning', () => {
    const immediateState = createSimState(810, {
      tideProvider: singleTargetTideProvider(
        { ...DEFAULT_ASHER_SPEC, speed: 0 },
        { count: 3, startDelayTicks: 0, spawnIntervalTicks: 1, laneX: [TURRET_X] },
      ),
    });

    const spawnedPerTick: number[] = [];
    for (let t = 0; t < 4; t += 1) {
      const before = immediateState.ashers.length;
      stepSim(immediateState, { aimX: TURRET_X, aimY: 100, holdFire: false });
      spawnedPerTick.push(immediateState.ashers.length - before);
    }
    expect(spawnedPerTick).toEqual([1, 1, 1, 0]);

    const delayedState = createSimState(811, {
      tideProvider: singleTargetTideProvider(
        { ...DEFAULT_ASHER_SPEC, speed: 0 },
        { count: 3, startDelayTicks: 2, spawnIntervalTicks: 5, laneX: [TURRET_X] },
      ),
    });

    const spawnTicks: number[] = [];
    for (let t = 0; t < 15; t += 1) {
      const before = delayedState.ashers.length;
      stepSim(delayedState, { aimX: TURRET_X, aimY: 100, holdFire: false });
      if (delayedState.ashers.length > before) {
        spawnTicks.push(delayedState.tick);
      }
    }
    expect(spawnTicks).toEqual([3, 8, 13]);
  });

  it('supports multi-pellet shotgun spread, zero-heat weapons, zero-intermission tide transitions, and pause phases', () => {
    // 1. Multi-pellet spread + zero-heat weapon
    const shotgunState = createSimState(812, {
      totalTides: 2,
      enableUpgrades: false,
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        id: 'scatter_gun',
        name: '散射霰炮',
        projectileCount: 5,
        spreadRad: 0.4,
        maxHeat: 0,
        heatPerShot: 0,
        damage: 100,
        critChance: 0,
      },
      tideProvider: singleTargetTideProvider(
        { ...DEFAULT_ASHER_SPEC, maxHp: 40, speed: 60 },
        { count: 1, startDelayTicks: 0, intermissionTicks: 0, laneX: [TURRET_X] },
      ),
    });

    const firstTickEvents = stepSim(shotgunState, { aimX: TURRET_X, aimY: 100, holdFire: true });
    expect(firstTickEvents.filter((e) => e.type === 'fire').length).toBe(1);
    expect(shotgunState.projectiles.length).toBe(5);
    expect(shotgunState.turret.heat).toBe(0);
    expect(shotgunState.turret.overheated).toBe(false);

    // Check fan spread spans both left and right of aim (-PI/2)
    const vxValues = shotgunState.projectiles.map((p) => p.vx);
    expect(Math.min(...vxValues)).toBeLessThan(-100);
    expect(Math.max(...vxValues)).toBeGreaterThan(100);

    // 2. Zero-intermission transition straight to tide 2 without entering intermission
    let enteredIntermission = false;
    let reachedTide2 = false;
    for (let t = 0; t < 180; t += 1) {
      const evs = stepSim(shotgunState, { aimX: TURRET_X, aimY: 100, holdFire: true });
      if (shotgunState.phase === 'intermission') {
        enteredIntermission = true;
      }
      if (evs.some((e) => e.type === 'tide_start' && e.tide === 2)) {
        reachedTide2 = true;
        break;
      }
    }
    expect(enteredIntermission).toBe(false);
    expect(reachedTide2).toBe(true);
    expect(shotgunState.turret.overheated).toBe(false);

    // 3. Upgrade and boss_intro phases pause simulation cleanly
    for (const pausePhase of ['upgrade', 'boss_intro'] as const) {
      shotgunState.phase = pausePhase;
      const tickBefore = shotgunState.tick;
      const evs = stepSim(shotgunState, { aimX: TURRET_X, aimY: 100, holdFire: true });
      expect(evs).toEqual([]);
      expect(shotgunState.tick).toBe(tickBefore);
    }
  });

  it('sanitizes non-finite and invalid spec/tide values without producing NaN or infinite loops', () => {
    const brokenSpec: AsherSpec = {
      id: 'broken_asher',
      name: '畸变灰者',
      archetype: 'armored',
      maxHp: Number.NaN,
      maxShield: Number.POSITIVE_INFINITY,
      armor: Number.POSITIVE_INFINITY,
      speed: Number.NaN,
      radius: 0,
      contactDamage: Number.NaN,
      reward: -50,
      formIndex: Number.NaN,
    };

    const state = createSimState(Number.NaN, {
      maxHp: Number.NaN,
      totalTides: Number.POSITIVE_INFINITY,
      tideProvider: (tide) => ({
        tide,
        name: `消毒第 ${tide} 潮`,
        isBossTide: false,
        intermissionTicks: Number.NaN,
        groups: [
          {
            spec: brokenSpec,
            count: 2,
            spawnIntervalTicks: Number.NaN,
            startDelayTicks: Number.NaN,
            laneX: [Number.NaN],
          },
        ],
      }),
    });

    expect(Number.isFinite(state.hp)).toBe(true);
    expect(state.hp).toBeGreaterThan(0);
    expect(state.totalTides).toBeGreaterThanOrEqual(1);

    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(state.ashers.length).toBe(1);
    const spawned = state.ashers[0]!;
    expect(Number.isFinite(spawned.hp)).toBe(true);
    expect(spawned.hp).toBeGreaterThanOrEqual(1);
    expect(Number.isFinite(spawned.hardness)).toBe(true);
    expect(spawned.hardness).toBeGreaterThanOrEqual(0);
    expect(spawned.hardness).toBeLessThanOrEqual(1);
    expect(Number.isFinite(spawned.radius)).toBe(true);
    expect(spawned.radius).toBeGreaterThanOrEqual(1);
    expect(spawned.reward).toBe(0);

    // Move onscreen and hit to verify finite hit flash and damage
    spawned.y = 300;
    spawned.x = TURRET_X;
    let sawHit = false;
    for (let t = 0; t < 40; t += 1) {
      const evs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: true });
      const hit = evs.find((e): e is HitEvent => e.type === 'hit');
      if (hit) {
        expect(Number.isFinite(hit.damage)).toBe(true);
        expect(Number.isFinite(hit.flashMs)).toBe(true);
        expect(hit.flashMs).toBeGreaterThanOrEqual(30);
        sawHit = true;
        break;
      }
    }
    expect(sawHit).toBe(true);

    // Offscreen or top-HUD-occluded ashers (y + radius <= TOP_ENGAGE_Y) must not be spawn-camped
    const offscreenState = createSimState(815, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, spreadRad: 0, projectileSpeed: 12000, critChance: 0 },
      tideProvider: singleTargetTideProvider(
        { ...DEFAULT_ASHER_SPEC, maxHp: 200, speed: 0, radius: 17 },
        { startDelayTicks: 0, laneX: [TURRET_X] },
      ),
    });
    stepSim(offscreenState, { aimX: TURRET_X, aimY: 0, holdFire: false });
    expect(offscreenState.ashers[0]!.y).toBe(-17);
    let campHits = 0;
    for (let t = 0; t < 10; t += 1) {
      const evs = stepSim(offscreenState, { aimX: TURRET_X, aimY: 0, holdFire: t === 0 });
      campHits += evs.filter((e) => e.type === 'hit').length;
    }
    expect(campHits).toBe(0);
    expect(offscreenState.projectiles.length).toBe(0);

    // Exactly at TOP_ENGAGE_Y boundary (y + radius === TOP_ENGAGE_Y) must still not be hit across full flight
    const boundaryY = TOP_ENGAGE_Y - 17;
    offscreenState.ashers[0]!.y = boundaryY;
    offscreenState.turret.fireCooldown = 0;
    let boundaryHits = 0;
    for (let t = 0; t < 10; t += 1) {
      const evs = stepSim(offscreenState, { aimX: TURRET_X, aimY: boundaryY, holdFire: t === 0 });
      boundaryHits += evs.filter((e) => e.type === 'hit').length;
    }
    expect(boundaryHits).toBe(0);
    expect(offscreenState.projectiles.length).toBe(0);

    // Pushing just past TOP_ENGAGE_Y (y + radius > TOP_ENGAGE_Y) immediately enables hits
    offscreenState.ashers[0]!.y = boundaryY + 2;
    offscreenState.turret.fireCooldown = 0;
    let engagedHitCount = 0;
    for (let t = 0; t < 10; t += 1) {
      const evs = stepSim(offscreenState, {
        aimX: TURRET_X,
        aimY: boundaryY + 2,
        holdFire: t === 0,
      });
      engagedHitCount += evs.filter((e) => e.type === 'hit').length;
    }
    expect(engagedHitCount).toBe(1);
  });
});
