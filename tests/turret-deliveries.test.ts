import { describe, expect, it } from 'vitest';
import { CARD_BY_ID } from '../src/data/cards.ts';
import { TURRETS, TURRET_BY_ID } from '../src/data/turrets.ts';
import {
  RECOIL_TIERS,
  TURRET_DELIVERIES,
  type RecoilTier,
  type TurretDef,
  type TurretDelivery,
  type TurretId,
  type UpgradeCardDef,
} from '../src/data/types.ts';
import {
  DEFAULT_ASHER_SPEC,
  DEFAULT_TURRET_SPEC,
  DEFENSE_LINE_Y,
  FIXED_DT,
  MAX_BURN_ZONES,
  MIN_OVERHEAT_COOL_RATE,
  ROAD_LEFT,
  ROAD_RIGHT,
  TICK_RATE,
  TOP_ENGAGE_Y,
  TURRET_X,
  TURRET_Y,
  applyUpgradeCard,
  createSimState,
  hashSimState,
  stepSim,
  turretDefToCreateSimOptions,
  turretDefToSimSpec,
  type AsherSpec,
  type HitEvent,
  type MortarDetonateEvent,
  type SimInput,
  type SimState,
  type TideConfig,
} from '../src/sim/index.ts';

function makeStaticTideProvider(
  spec: AsherSpec,
  options: {
    readonly count?: number;
    readonly laneX?: readonly number[];
    readonly startDelayTicks?: number;
    readonly spawnIntervalTicks?: number;
    readonly intermissionTicks?: number;
  } = {},
): (tide: number) => TideConfig {
  return (tide: number) => ({
    tide,
    name: `弹道测试第 ${tide} 潮`,
    isBossTide: false,
    intermissionTicks: options.intermissionTicks ?? 30,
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

function scriptedInputForTick(tick: number): SimInput {
  const roadMid = (ROAD_LEFT + ROAD_RIGHT) / 2;
  const sweepSpan = (ROAD_RIGHT - ROAD_LEFT) * 0.4;
  const aimX = roadMid + Math.sin(tick * 0.055) * sweepSpan;
  const aimY = 300 + Math.cos(tick * 0.03) * 180;
  const holdFire = tick % 180 < 145;
  return { aimX, aimY, holdFire };
}

describe('canonical 6-turret adapter parity & delivery mechanics', () => {
  it('populates all delivery, knockback, heatSpreadRad, range, ramp, mortar, blade, burn, and feel fields in turretDefToSimSpec', () => {
    const expectedKnockback: Record<TurretId, number> = {
      ridgebreaker: 50,
      cinderlob: 24,
      tidereel: 11,
      ashrain: 6,
      mawbore: 6,
      ashlance: 4,
    };

    for (const def of TURRETS) {
      const spec = turretDefToSimSpec(def);
      expect(spec.delivery).toBe(def.delivery);
      expect(spec.knockback).toBe(expectedKnockback[def.id]);
      expect(spec.heatSpreadRad).toBeCloseTo((def.stats.heatSpreadDeg * Math.PI) / 180 / 2, 10);
      expect(spec.range).toBe(def.stats.range);
      expect(spec.optimalRangeMax).toBe(def.stats.optimalRangeMax);
      expect(spec.farRangeDamageMult).toBe(def.stats.farRangeDamageMult);
      expect(spec.pierceDamageRamp).toBe(def.stats.pierceDamageRamp);
      expect(spec.pierceArmorShredRamp).toBe(def.stats.pierceArmorShredRamp);
      expect(spec.fuseSec).toBe(def.stats.fuseSec);
      expect(spec.blastRadius).toBe(def.stats.blastRadius);
      expect(spec.returnDamageMult).toBe(def.stats.returnDamageMult);
      expect(spec.burnDps).toBe(def.stats.burnDps);
      expect(spec.burnDurationSec).toBe(def.stats.burnDurationSec);
      expect(spec.feel).toEqual({
        hitstopMs: def.feel.hitstopMs,
        recoilTier: def.feel.recoilTier,
      });
    }

    // Legacy DEFAULT_TURRET_SPEC keeps optional fields omitted and backward-compatible
    const legacy = createSimState(1001);
    expect(legacy.turret.spec).toEqual(DEFAULT_TURRET_SPEC);
    expect(legacy.turret.spec.delivery).toBeUndefined();
    expect(legacy.turret.spec.knockback).toBeUndefined();
    expect(legacy.burnZones).toEqual([]);
  });

  it('ridgebreaker: 0 spread even near overheat, 6-target linear pierce, 50u knockback honoring kbResist & anti-stacking, and trifurcate knockback scaling', () => {
    const opts = turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker);
    const state = createSimState(2001, {
      ...opts,
      turretSpec: {
        ...opts.turretSpec,
        critChance: 0,
      },
      enableUpgrades: false,
      tideProvider: makeStaticTideProvider(
        { ...DEFAULT_ASHER_SPEC, maxHp: 500, speed: 0, radius: 14, kbResist: 0 },
        { count: 7, laneX: [TURRET_X] },
      ),
    });

    for (let i = 0; i < 7; i += 1) {
      stepSim(state, { aimX: TURRET_X, aimY: 150, holdFire: false });
    }
    expect(state.ashers.length).toBe(7);

    // Line up 7 enemies vertically with 80px spacing so 50u knockback never collides with rear neighbor
    const startYs = [700, 620, 540, 460, 380, 300, 220];
    for (let i = 0; i < 7; i += 1) {
      state.ashers[i]!.x = TURRET_X;
      state.ashers[i]!.y = startYs[i]!;
    }
    // Set heat to 90% (below overheat) to verify 0 heat spread
    state.turret.heat = 80;

    const hits: HitEvent[] = [];
    for (let t = 0; t < 45; t += 1) {
      const evs = stepSim(state, { aimX: TURRET_X, aimY: 150, holdFire: t === 0 });
      if (t === 0) {
        expect(state.projectiles.length).toBe(1);
        // Zero spread: velocity must be dead straight vertical (vx === 0)
        expect(Math.abs(state.projectiles[0]!.vx)).toBeLessThan(1e-9);
      }
      for (const ev of evs) {
        if (ev.type === 'hit') {
          hits.push(ev);
        }
      }
    }

    // 6-pierce hits the first 6 targets and leaves the 7th untouched
    expect(hits.length).toBe(6);
    for (let i = 0; i < 6; i += 1) {
      expect(hits[i]!.targetId).toBe(state.ashers[i]!.id);
      expect(hits[i]!.piercedCount).toBe(i);
      expect(state.ashers[i]!.y).toBeCloseTo(startYs[i]! - 50, 4);
    }
    expect(state.ashers[6]!.hp).toBe(500);
    expect(state.ashers[6]!.y).toBe(startYs[6]!);

    // Verify kbResist scaling (0.8 resist -> 10u push) & safe anti-stacking near TOP_ENGAGE_Y
    const resistState = createSimState(2002, {
      ...opts,
      turretSpec: { ...opts.turretSpec, critChance: 0 },
      enableUpgrades: false,
      tideProvider: makeStaticTideProvider(
        { ...DEFAULT_ASHER_SPEC, maxHp: 600, speed: 0, radius: 18, kbResist: 0.8 },
        { count: 2, laneX: [TURRET_X] },
      ),
    });
    stepSim(resistState, { aimX: TURRET_X, aimY: 120, holdFire: false });
    stepSim(resistState, { aimX: TURRET_X, aimY: 120, holdFire: false });
    resistState.ashers[0]!.y = 500; // 0.8 resist -> 50 * 0.2 = 10u push -> 490
    resistState.ashers[1]!.kbResist = 0;
    resistState.ashers[1]!.y = TOP_ENGAGE_Y + 25; // 99; 50u push clamped >= TOP_ENGAGE_Y + 18 (92)

    for (let t = 0; t < 45; t += 1) {
      stepSim(resistState, { aimX: TURRET_X, aimY: 100, holdFire: t === 0 });
    }
    expect(resistState.ashers[0]!.y).toBeCloseTo(490, 4);
    expect(resistState.ashers[1]!.y).toBeGreaterThanOrEqual(TOP_ENGAGE_Y + resistState.ashers[1]!.radius);

    // Verify split_projectile (ballistics-trifurcate-prism) scales per-beam knockback proportionally by split damageMultiplier
    const trifurcateEff = CARD_BY_ID['ballistics-trifurcate-prism']!.ruleHook.effects.find(
      (e) => e.kind === 'split_projectile',
    );
    expect(trifurcateEff?.kind).toBe('split_projectile');
    const splitDamageMult =
      trifurcateEff?.kind === 'split_projectile' ? trifurcateEff.damageMultiplier : 1;
    const splitState = createSimState(2003, {
      ...opts,
      turretSpec: { ...opts.turretSpec, critChance: 0 },
      enableUpgrades: false,
      tideProvider: makeStaticTideProvider(
        { ...DEFAULT_ASHER_SPEC, maxHp: 600, speed: 0, radius: 16, kbResist: 0 },
        { count: 1, laneX: [TURRET_X] },
      ),
    });
    expect(applyUpgradeCard(splitState, 'ballistics-trifurcate-prism')).toBe(true);
    stepSim(splitState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    // Put target far enough away (y = 320, dist = 540) that only the center beam of the fan hits it
    splitState.ashers[0]!.x = TURRET_X;
    splitState.ashers[0]!.y = 320;
    for (let t = 0; t < 40; t += 1) {
      stepSim(splitState, { aimX: TURRET_X, aimY: 200, holdFire: t === 0 });
    }
    expect(splitState.ashers[0]!.y).toBeCloseTo(
      320 - TURRET_BY_ID.ridgebreaker.stats.knockback * splitDamageMult,
      3,
    );
  });

  it('ashrain: heat bloom widens projectile spread linearly with heat ratio', () => {
    const opts = turretDefToCreateSimOptions(TURRET_BY_ID.ashrain);
    const sampleMaxAngleDev = (initialHeat: number): number => {
      let maxDev = 0;
      const samples = 60;
      for (let s = 0; s < samples; s += 1) {
        const st = createSimState(3000 + s, {
          ...opts,
          enableUpgrades: false,
          tideProvider: makeStaticTideProvider(
            { ...DEFAULT_ASHER_SPEC, maxHp: 10000, speed: 0 },
            { laneX: [ROAD_LEFT + 20] },
          ),
        });
        st.turret.heat = initialHeat;
        stepSim(st, { aimX: TURRET_X, aimY: 200, holdFire: true });
        expect(st.projectiles.length).toBe(1);
        const p = st.projectiles[0]!;
        const angle = Math.atan2(p.vy, p.vx);
        const dev = Math.abs(angle - -Math.PI / 2);
        if (dev > maxDev) {
          maxDev = dev;
        }
      }
      return maxDev;
    };

    const coolMaxRad = sampleMaxAngleDev(0);
    const midMaxRad = sampleMaxAngleDev(50);
    const hotMaxRad = sampleMaxAngleDev(95);

    const baseHalfRad = (TURRET_BY_ID.ashrain.stats.spreadDeg * Math.PI) / 180 / 2;
    const heatHalfRad = (TURRET_BY_ID.ashrain.stats.heatSpreadDeg * Math.PI) / 180 / 2;

    expect(coolMaxRad).toBeLessThanOrEqual(baseHalfRad + 1e-6);
    expect(coolMaxRad).toBeGreaterThan(baseHalfRad * 0.5);
    expect(midMaxRad).toBeGreaterThan(baseHalfRad * 2);
    expect(midMaxRad).toBeLessThanOrEqual(baseHalfRad + heatHalfRad * 0.5 + 1e-6);
    expect(hotMaxRad).toBeGreaterThan(midMaxRad * 1.3);
    expect(hotMaxRad).toBeLessThanOrEqual(baseHalfRad + heatHalfRad * 0.95 + 1e-6);
  });

  it('mawbore: fires 5 pellets, deals 100% damage inside <= 270, linear falloff to 0.44x near 760, and expires past 760', () => {
    const opts = turretDefToCreateSimOptions(TURRET_BY_ID.mawbore);
    expect(opts.turretSpec.projectileCount).toBe(5);

    // 1. Verify 5 pellets fired and point-blank full damage + stacking knockback inside <= 270
    const closeState = createSimState(4001, {
      ...opts,
      turretSpec: { ...opts.turretSpec, critChance: 0 },
      enableUpgrades: false,
      tideProvider: makeStaticTideProvider(
        { ...DEFAULT_ASHER_SPEC, maxHp: 500, speed: 0, radius: 22, kbResist: 0 },
        { count: 1, laneX: [TURRET_X] },
      ),
    });
    stepSim(closeState, { aimX: TURRET_X, aimY: 400, holdFire: false });
    // Place enemy at dist = 100 from turret (y = 760 <= 270) so all 5 pellets connect
    closeState.ashers[0]!.y = TURRET_Y - 100;

    const closeHits: HitEvent[] = [];
    for (let t = 0; t < 15; t += 1) {
      const evs = stepSim(closeState, { aimX: TURRET_X, aimY: 400, holdFire: t === 0 });
      if (t === 0) {
        expect(closeState.projectiles.length + evs.filter((e) => e.type === 'hit').length).toBeGreaterThanOrEqual(5);
      }
      for (const ev of evs) {
        if (ev.type === 'hit') {
          closeHits.push(ev);
        }
      }
    }
    expect(closeHits.length).toBe(5);
    for (const h of closeHits) {
      expect(h.damage).toBeCloseTo(56, 4);
    }
    // Stacked knockback: 5 pellets * 6u = 30u push
    expect(closeState.ashers[0]!.y).toBeCloseTo(TURRET_Y - 100 - 30, 3);

    // 2. Measure exact linear distance falloff with a single-center-pellet probe at dist 270, 515, and 760
    const measureDamageAtDist = (distFromTurret: number): number => {
      const st = createSimState(4002, {
        ...opts,
        turretSpec: {
          ...opts.turretSpec,
          critChance: 0,
          projectileCount: 1,
          spreadRad: 0,
          heatSpreadRad: 0,
        },
        enableUpgrades: false,
        tideProvider: makeStaticTideProvider(
          { ...DEFAULT_ASHER_SPEC, maxHp: 500, speed: 0, radius: 14, kbResist: 1 },
          { count: 1, laneX: [TURRET_X] },
        ),
      });
      stepSim(st, { aimX: TURRET_X, aimY: 100, holdFire: false });
      st.ashers[0]!.y = TURRET_Y - distFromTurret;
      for (let t = 0; t < 70; t += 1) {
        const evs = stepSim(st, { aimX: TURRET_X, aimY: 100, holdFire: t === 0 });
        const hit = evs.find((e): e is HitEvent => e.type === 'hit');
        if (hit) {
          return hit.damage;
        }
      }
      return 0;
    };

    const mawStats = TURRET_BY_ID.mawbore.stats;
    const mawMidDist = (mawStats.optimalRangeMax + mawStats.range) / 2;
    const mawMidMult = (1 + mawStats.farRangeDamageMult) / 2;
    const dmgAt270 = measureDamageAtDist(mawStats.optimalRangeMax);
    const dmgAt515 = measureDamageAtDist(mawMidDist);
    const dmgAt760 = measureDamageAtDist(mawStats.range);
    const dmgPastRange = measureDamageAtDist(mawStats.range + 25); // engageable but past max range

    expect(dmgAt270).toBeCloseTo(mawStats.damage, 4);
    expect(dmgAt515).toBeCloseTo(mawStats.damage * mawMidMult, 4);
    expect(dmgAt760).toBeCloseTo(mawStats.damage * mawStats.farRangeDamageMult, 4);
    expect(dmgPastRange).toBe(0);

    // 3. Verify projectiles fired into empty road expire cleanly at range 760 without ever reaching y < 95
    const rangeState = createSimState(4003, {
      ...opts,
      turretSpec: { ...opts.turretSpec, critChance: 0, spreadRad: 0, heatSpreadRad: 0 },
      enableUpgrades: false,
      tideProvider: makeStaticTideProvider(
        { ...DEFAULT_ASHER_SPEC, maxHp: 500, speed: 0 },
        { count: 1, laneX: [ROAD_LEFT + 20] },
      ),
    });
    let minObservedY = Number.POSITIVE_INFINITY;
    for (let t = 0; t < 80; t += 1) {
      stepSim(rangeState, { aimX: TURRET_X, aimY: 80, holdFire: t === 0 });
      for (const p of rangeState.projectiles) {
        if (p.y < minObservedY) {
          minObservedY = p.y;
        }
      }
    }
    expect(rangeState.projectiles.length).toBe(0);
    expect(minObservedY).toBeGreaterThanOrEqual(TURRET_Y - 760 - 1e-6);
  });

  it('ashlance: escalates damage (+21%/pierce) and armor shred (+15%/pierce clamped <= 1) across 6 lined-up targets', () => {
    const opts = turretDefToCreateSimOptions(TURRET_BY_ID.ashlance);
    // Use shielded enemies with shieldDamageReduction = 0.8 and high shield so armor shred ramp is directly measurable!
    const state = createSimState(5001, {
      ...opts,
      turretSpec: { ...opts.turretSpec, critChance: 0 },
      enableUpgrades: false,
      tideProvider: makeStaticTideProvider(
        {
          ...DEFAULT_ASHER_SPEC,
          maxHp: 500,
          maxShield: 500,
          shieldDamageReduction: 0.8,
          armor: 0,
          speed: 0,
          radius: 14,
          kbResist: 1,
        },
        { count: 6, laneX: [TURRET_X] },
      ),
    });

    for (let i = 0; i < 6; i += 1) {
      stepSim(state, { aimX: TURRET_X, aimY: 120, holdFire: false });
    }
    const ys = [720, 620, 520, 420, 320, 220];
    for (let i = 0; i < 6; i += 1) {
      state.ashers[i]!.x = TURRET_X;
      state.ashers[i]!.y = ys[i]!;
    }

    const hits: HitEvent[] = [];
    for (let t = 0; t < 45; t += 1) {
      const evs = stepSim(state, { aimX: TURRET_X, aimY: 120, holdFire: t === 0 });
      for (const ev of evs) {
        if (ev.type === 'hit') {
          hits.push(ev);
        }
      }
    }

    expect(hits.length).toBe(6);
    const baseDmg = TURRET_BY_ID.ashlance.stats.damage; // 38
    const baseShred = TURRET_BY_ID.ashlance.stats.armorShred; // 0.39
    const dmgRamp = TURRET_BY_ID.ashlance.stats.pierceDamageRamp; // 0.21
    const shredRamp = TURRET_BY_ID.ashlance.stats.pierceArmorShredRamp; // 0.15

    for (let i = 0; i < 6; i += 1) {
      const hit = hits[i]!;
      expect(hit.piercedCount).toBe(i);
      const expectedRaw = baseDmg * (1 + i * dmgRamp);
      const expectedShred = Math.min(1, baseShred + i * shredRamp);
      const expectedEffectiveDr = 0.8 * (1 - expectedShred);
      const expectedShieldDmg = expectedRaw * (1 - expectedEffectiveDr);
      expect(hit.shieldDamage).toBeCloseTo(expectedShieldDmg, 4);
      expect(hit.damage).toBeCloseTo(expectedShieldDmg, 4);
    }

    // Target #6 reaches 100% armor shred (0 shield DR) and 205% damage (38 * 2.05 = 77.9)
    expect(hits[5]!.damage).toBeCloseTo(baseDmg * 2.05, 4);
    expect(hits[5]!.armorMitigated).toBeCloseTo(0, 6);
  });

  it('cinderlob: flies over intermediate ashers for 0.5s fuse, emits mortar_detonate with blastRadius+r reach, creates non-stacking max-DPS BurnZones, supports split fan, and clears zones on tide end', () => {
    const opts = turretDefToCreateSimOptions(TURRET_BY_ID.cinderlob);
    const state = createSimState(6001, {
      ...opts,
      turretSpec: {
        ...opts.turretSpec,
        critChance: 0,
        spreadRad: 0,
        heatSpreadRad: 0,
      },
      enableUpgrades: false,
      totalTides: 2,
      tideProvider: makeStaticTideProvider(
        { ...DEFAULT_ASHER_SPEC, maxHp: 500, speed: 0, radius: 15, kbResist: 1 },
        { count: 4, laneX: [TURRET_X], intermissionTicks: 20 },
      ),
    });

    for (let i = 0; i < 4; i += 1) {
      stepSim(state, { aimX: TURRET_X, aimY: 360, holdFire: false });
    }
    const targetX = TURRET_X;
    const targetY = 360;
    // [0] Intermediate blocker right in flight path (y = 640): MUST NOT be hit mid-flight!
    state.ashers[0]!.x = targetX;
    state.ashers[0]!.y = 640;
    const lobStats = TURRET_BY_ID.cinderlob.stats;
    const edgeReach = lobStats.blastRadius + 15;
    // [1] Center target at detonation point
    state.ashers[1]!.x = targetX;
    state.ashers[1]!.y = targetY;
    // [2] Surface-reach boundary target at dist = blastRadius + 15 (MUST be hit!)
    state.ashers[2]!.x = targetX + edgeReach;
    state.ashers[2]!.y = targetY;
    // [3] Just outside surface-reach at dist = blastRadius + 17 (MUST NOT be hit!)
    state.ashers[3]!.x = targetX + edgeReach + 2;
    state.ashers[3]!.y = targetY;

    const expectedFuseTicks = Math.round(lobStats.fuseSec * TICK_RATE); // 30
    let detonateEvent: MortarDetonateEvent | undefined;
    let detonateStep = -1;
    let midFlightHits = 0;

    for (let t = 0; t < expectedFuseTicks; t += 1) {
      const evs = stepSim(state, { aimX: targetX, aimY: targetY, holdFire: t === 0 });
      const det = evs.find((e): e is MortarDetonateEvent => e.type === 'mortar_detonate');
      if (t < expectedFuseTicks - 1) {
        expect(det).toBeUndefined();
        midFlightHits += evs.filter((e) => e.type === 'hit').length;
        expect(state.projectiles.length).toBe(1);
        expect(state.projectiles[0]!.delivery).toBe('delayed_mortar');
        expect(state.projectiles[0]!.mortarProgress).toBeGreaterThan(0);
        expect(state.projectiles[0]!.mortarProgress).toBeLessThan(1);
      } else {
        detonateEvent = det;
        detonateStep = t;
      }
    }

    const expectedBurnTicks = Math.round(lobStats.burnDurationSec * TICK_RATE);
    expect(midFlightHits).toBe(0);
    expect(detonateStep).toBe(expectedFuseTicks - 1);
    expect(detonateEvent).toBeDefined();
    expect(detonateEvent!.x).toBeCloseTo(targetX, 6);
    expect(detonateEvent!.y).toBeCloseTo(targetY, 6);
    expect(detonateEvent!.radius).toBe(lobStats.blastRadius);
    expect(detonateEvent!.damage).toBeCloseTo(lobStats.damage, 4);
    expect(detonateEvent!.burnDurationTicks).toBe(expectedBurnTicks);
    expect(detonateEvent!.hitCount).toBe(2);

    // Blocker and out-of-range enemies took 0 damage; center and blastRadius+r edge enemies took lobStats.damage
    expect(state.ashers[0]!.hp).toBe(500);
    expect(state.ashers[1]!.hp).toBeCloseTo(500 - lobStats.damage, 4);
    expect(state.ashers[2]!.hp).toBeCloseTo(500 - lobStats.damage, 4);
    expect(state.ashers[3]!.hp).toBe(500);

    // BurnZone spawned with full duration
    expect(state.burnZones.length).toBe(1);
    const zone1 = state.burnZones[0]!;
    expect(zone1.dps).toBeCloseTo(lobStats.burnDps, 4);
    expect(zone1.remainingTicks).toBe(expectedBurnTicks);
    expect(zone1.maxTicks).toBe(expectedBurnTicks);

    // Push a second stronger overlapping BurnZone (dps = 22) -> enemy must ONLY take max(burnDps, 22) = 22 DPS (non-stacking!)
    state.burnZones.push({
      id: 9999,
      x: targetX,
      y: targetY,
      radius: lobStats.blastRadius,
      dps: 22,
      armorShred: 0.35,
      remainingTicks: 30,
      maxTicks: 30,
    });

    const hpBeforeBurn = state.ashers[1]!.hp;
    stepSim(state, { aimX: targetX, aimY: targetY, holdFire: false });
    const burnDelta1 = hpBeforeBurn - state.ashers[1]!.hp;
    expect(burnDelta1).toBeCloseTo(22 * FIXED_DT, 5);
    // Out-of-range enemy at dist blastRadius+17 takes 0 burn
    expect(state.ashers[3]!.hp).toBe(500);

    // After stronger zone expires (29 more ticks), enemy falls back to lobStats.burnDps from original zone
    for (let t = 0; t < 29; t += 1) {
      stepSim(state, { aimX: targetX, aimY: targetY, holdFire: false });
    }
    expect(state.burnZones.length).toBe(1);
    const hpAfterStrongExpired = state.ashers[1]!.hp;
    stepSim(state, { aimX: targetX, aimY: targetY, holdFire: false });
    expect(hpAfterStrongExpired - state.ashers[1]!.hp).toBeCloseTo(lobStats.burnDps * FIXED_DT, 5);

    // Verify FIFO cap at MAX_BURN_ZONES (16) and clear on tide end
    for (let z = 0; z < 20; z += 1) {
      state.projectiles.push({
        id: 10000 + z,
        weaponId: 'cinderlob',
        x: targetX,
        y: targetY,
        prevX: targetX,
        prevY: targetY,
        vx: 0,
        vy: 0,
        radius: 7,
        damage: 1,
        baseDamage: 1,
        isCrit: false,
        pierceLeft: 0,
        piercedCount: 0,
        bouncesLeft: 0,
        bouncedCount: 0,
        hitIds: [],
        lifeTicks: 29,
        delivery: 'delayed_mortar',
        originX: targetX,
        originY: targetY,
        targetX,
        targetY,
        fuseTicks: 30,
        fuseRemainingTicks: 1,
        mortarProgress: 0.96,
        blastRadius: 70,
        burnDps: 14,
        burnDurationTicks: 100,
      });
    }
    stepSim(state, { aimX: targetX, aimY: targetY, holdFire: false });
    expect(state.burnZones.length).toBe(MAX_BURN_ZONES);

    // Clear all enemies -> tide ends -> burnZones MUST clear cleanly!
    state.ashers = [];
    stepSim(state, { aimX: targetX, aimY: targetY, holdFire: false });
    expect(state.phase).toBe('intermission');
    expect(state.burnZones.length).toBe(0);

    // Verify split_projectile (trifurcate) fans 3 mortar targets cleanly with scaled damage & blastRadius
    const customSplitCard: UpgradeCardDef = {
      id: 'test-mortar-split',
      name: '迫炮三裂',
      category: 'ballistics',
      rarity: 'rare',
      tags: ['projectile_split'],
      ruleHook: {
        targetRule: 'projectile_trajectory',
        trigger: 'on_fire',
        ruleChangeSummary: '三裂迫炮',
        playstyleShift: '扇面覆盖',
        tradeoffSummary: '单发降伤',
        effects: [
          {
            kind: 'split_projectile',
            countMultiplier: 3,
            spreadAddDeg: 24,
            damageMultiplier: 0.5,
            pierceDelta: 0,
            blastRadiusMultiplier: 0.7,
          },
        ],
      },
      draftPolicy: { minTide: 1, maxStacks: 1, powerBudget: 5 },
    };
    const splitMortarState = createSimState(6002, {
      ...opts,
      turretSpec: { ...opts.turretSpec, critChance: 0, spreadRad: 0, heatSpreadRad: 0 },
      upgradeCards: [customSplitCard],
      enableUpgrades: false,
      tideProvider: makeStaticTideProvider(
        { ...DEFAULT_ASHER_SPEC, maxHp: 500, speed: 0 },
        { count: 1, laneX: [ROAD_LEFT + 20] },
      ),
    });
    expect(applyUpgradeCard(splitMortarState, 'test-mortar-split')).toBe(true);
    stepSim(splitMortarState, { aimX: TURRET_X, aimY: 420, holdFire: true });
    expect(splitMortarState.projectiles.length).toBe(3);
    const targetXs = splitMortarState.projectiles.map((p) => p.targetX!).sort((a, b) => a - b);
    expect(targetXs[0]!).toBeLessThan(targetXs[1]! - 20);
    expect(targetXs[2]!).toBeGreaterThan(targetXs[1]! + 20);
    for (const shell of splitMortarState.projectiles) {
      expect(shell.damage).toBeCloseTo(lobStats.damage * 0.5, 4);
      expect(shell.blastRadius).toBeCloseTo(lobStats.blastRadius * 0.7, 4);
      expect(shell.burnDps).toBeCloseTo(lobStats.burnDps * 0.5, 4);
      expect(shell.targetX!).toBeGreaterThanOrEqual(ROAD_LEFT);
      expect(shell.targetX!).toBeLessThanOrEqual(ROAD_RIGHT);
      expect(shell.targetY!).toBeGreaterThanOrEqual(TOP_ENGAGE_Y);
      expect(shell.targetY!).toBeLessThanOrEqual(DEFENSE_LINE_Y - 12);
    }
  });

  it('tidereel: outbound slice -> 0.45s apex hover slice -> 1.34x curved return slice -> despawn at turret', () => {
    const opts = turretDefToCreateSimOptions(TURRET_BY_ID.tidereel);
    const state = createSimState(7001, {
      ...opts,
      turretSpec: {
        ...opts.turretSpec,
        critChance: 0,
        spreadRad: 0,
        heatSpreadRad: 0,
      },
      enableUpgrades: false,
      tideProvider: makeStaticTideProvider(
        { ...DEFAULT_ASHER_SPEC, maxHp: 500, speed: 0, radius: 16, kbResist: 1 },
        { count: 2, laneX: [TURRET_X] },
      ),
    });

    stepSim(state, { aimX: TURRET_X, aimY: 320, holdFire: false });
    stepSim(state, { aimX: TURRET_X, aimY: 320, holdFire: false });

    // [0] Mid-lane enemy at y = 560: hit on outbound (1.0x) and again on return (1.34x)!
    const midEnemy = state.ashers[0]!;
    midEnemy.x = TURRET_X;
    midEnemy.y = 560;

    // [1] Apex-flank enemy at (TURRET_X + 35, 320): outside outbound narrow sweep (35 > 14.3 + 16 = 30.3),
    //     but INSIDE apex hover blastRadius (35 <= 26 + 16 = 42)!
    const apexFlankEnemy = state.ashers[1]!;
    apexFlankEnemy.x = TURRET_X + 35;
    apexFlankEnemy.y = 320;

    const observedPhases: string[] = [];
    let hoverTicksObserved = 0;
    const midHits: HitEvent[] = [];
    const apexFlankHits: HitEvent[] = [];
    let maxReturnLateralDev = 0;

    for (let t = 0; t < 160; t += 1) {
      const evs = stepSim(state, { aimX: TURRET_X, aimY: 320, holdFire: t === 0 });
      for (const ev of evs) {
        if (ev.type === 'hit') {
          if (ev.targetId === midEnemy.id) {
            midHits.push(ev);
          } else if (ev.targetId === apexFlankEnemy.id) {
            apexFlankHits.push(ev);
          }
        }
      }
      const blade = state.projectiles[0];
      if (blade !== undefined) {
        expect(blade.delivery).toBe('returning_blade');
        expect(blade.radius).toBeCloseTo(Math.max(7.5, Math.min(18, 26 * 0.55)), 4);
        const phase = blade.bladePhase!;
        if (observedPhases[observedPhases.length - 1] !== phase) {
          observedPhases.push(phase);
        }
        if (phase === 'hover') {
          hoverTicksObserved += 1;
        }
        if (phase === 'return') {
          const lateralDev = Math.abs(blade.x - TURRET_X);
          if (lateralDev > maxReturnLateralDev) {
            maxReturnLateralDev = lateralDev;
          }
        }
      }
    }

    // Despawned cleanly on reaching turret
    expect(state.projectiles.length).toBe(0);
    // Exact phase lifecycle
    expect(observedPhases).toEqual(['outbound', 'hover', 'return']);
    // 0.45s apex hover = 27 ticks (first tick enters hover after outbound completes, then 27 hover ticks -> transitions on 27th)
    expect(hoverTicksObserved).toBeGreaterThanOrEqual(26);
    expect(hoverTicksObserved).toBeLessThanOrEqual(28);
    // Curved flank arc on return
    expect(maxReturnLateralDev).toBeGreaterThan(10);

    // Mid-lane enemy took outbound 1.0x (33.5) AND return 1.34x (44.89)
    const baseDmg = TURRET_BY_ID.tidereel.stats.damage; // 33.5
    const retMult = TURRET_BY_ID.tidereel.stats.returnDamageMult; // 1.34
    expect(midHits.length).toBe(2);
    expect(midHits[0]!.damage).toBeCloseTo(baseDmg, 4);
    expect(midHits[1]!.damage).toBeCloseTo(baseDmg * retMult, 4);

    // Apex flank enemy was sliced once during hover at 1.0x
    expect(apexFlankHits.length).toBeGreaterThanOrEqual(1);
    expect(apexFlankHits[0]!.damage).toBeCloseTo(baseDmg, 4);
  });

  it('cinderlob: clamps out-of-bounds mortar targets, honors Boss invulnerability & mortar knockback anti-stacking, and triggers kill_heat_vent/shrapnel/splitter on burn kills', () => {
    const opts = turretDefToCreateSimOptions(TURRET_BY_ID.cinderlob);

    // 1. Out-of-bounds & out-of-range aim clamping
    const clampState = createSimState(6101, {
      ...opts,
      turretSpec: { ...opts.turretSpec, spreadRad: 0, heatSpreadRad: 0, range: 600 },
      enableUpgrades: false,
      tideProvider: makeStaticTideProvider(
        { ...DEFAULT_ASHER_SPEC, maxHp: 500, speed: 0 },
        { count: 1, laneX: [TURRET_X] },
      ),
    });
    stepSim(clampState, { aimX: -300, aimY: -400, holdFire: true });
    expect(clampState.projectiles.length).toBe(1);
    const clampedShell = clampState.projectiles[0]!;
    expect(clampedShell.targetX!).toBeGreaterThanOrEqual(ROAD_LEFT);
    expect(clampedShell.targetX!).toBeLessThanOrEqual(ROAD_RIGHT);
    expect(clampedShell.targetY!).toBeGreaterThanOrEqual(TOP_ENGAGE_Y);
    expect(clampedShell.targetY!).toBeLessThanOrEqual(DEFENSE_LINE_Y - 12);
    expect(Math.hypot(clampedShell.targetX! - TURRET_X, clampedShell.targetY! - TURRET_Y)).toBeLessThanOrEqual(
      600 + 1e-6,
    );

    // 2. Entering & phase-transitioning Boss invulnerability against mortar detonation & BurnZone
    const bossState = createSimState(6102, {
      ...opts,
      turretSpec: { ...opts.turretSpec, critChance: 0, spreadRad: 0, heatSpreadRad: 0 },
      enableUpgrades: false,
      tideProvider: makeStaticTideProvider(
        {
          ...DEFAULT_ASHER_SPEC,
          id: 'test_boss',
          archetype: 'warden',
          isBoss: true,
          maxHp: 1000,
          speed: 0,
          radius: 44,
          kbResist: 0,
        },
        { count: 2, laneX: [TURRET_X] },
      ),
    });
    stepSim(bossState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    stepSim(bossState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const enteringBoss = bossState.ashers[0]!;
    enteringBoss.x = TURRET_X;
    enteringBoss.y = 120; // < BOSS_ENGAGE_Y (148) and entranceComplete === false -> invulnerable
    enteringBoss.entranceComplete = false;
    const transitioningBoss = bossState.ashers[1]!;
    transitioningBoss.x = TURRET_X;
    transitioningBoss.y = 320;
    transitioningBoss.entranceComplete = true;
    transitioningBoss.phaseTransitionTicks = 60; // invulnerable during phase transition

    for (let t = 0; t < 35; t += 1) {
      stepSim(bossState, { aimX: TURRET_X, aimY: 320, holdFire: t === 0 });
    }
    expect(transitioningBoss.hp).toBe(1000);
    expect(transitioningBoss.y).toBe(320);

    // Put BurnZone on enteringBoss too -> 0 damage
    bossState.burnZones.push({
      id: 8888,
      x: TURRET_X,
      y: 120,
      radius: 70,
      dps: 100,
      armorShred: 1,
      remainingTicks: 30,
      maxTicks: 30,
    });
    for (let t = 0; t < 10; t += 1) {
      stepSim(bossState, { aimX: TURRET_X, aimY: 120, holdFire: false });
    }
    expect(enteringBoss.hp).toBe(1000);

    // 3. BurnZone kills cleanly trigger kill_heat_vent (even while overheated), corpse_shrapnel, and splitter offspring
    const shrapnelCard = CARD_BY_ID['ballistics-shrapnel-deathburst']!;
    if (shrapnelCard.draftPolicy.excludedTurrets?.includes('cinderlob')) {
      const exclCheck = createSimState(6102, { ...opts, enableUpgrades: false });
      expect(applyUpgradeCard(exclCheck, 'ballistics-shrapnel-deathburst')).toBe(false);
    }
    const testShrapnelCard: UpgradeCardDef = {
      ...shrapnelCard,
      draftPolicy: { ...shrapnelCard.draftPolicy, excludedTurrets: undefined },
    };
    const burnKillState = createSimState(6103, {
      ...opts,
      turretSpec: { ...opts.turretSpec, critChance: 0, spreadRad: 0, heatSpreadRad: 0 },
      upgradeCards: [CARD_BY_ID['chassis-kill-vent']!, testShrapnelCard],
      enableUpgrades: false,
      tideProvider: makeStaticTideProvider(
        {
          ...DEFAULT_ASHER_SPEC,
          id: 'fissure-husk',
          archetype: 'splitter',
          maxHp: 60,
          speed: 0,
          radius: 15,
          splitIntoId: 'ash-mite',
          splitCount: 3,
        },
        { count: 2, laneX: [TURRET_X] },
      ),
    });
    expect(applyUpgradeCard(burnKillState, 'chassis-kill-vent')).toBe(true);
    expect(applyUpgradeCard(burnKillState, 'ballistics-shrapnel-deathburst')).toBe(true);
    stepSim(burnKillState, { aimX: TURRET_X, aimY: 400, holdFire: false });
    stepSim(burnKillState, { aimX: TURRET_X, aimY: 400, holdFire: false });
    const dyingSplitter = burnKillState.ashers[0]!;
    const nearbyBystander = burnKillState.ashers[1]!;
    dyingSplitter.x = TURRET_X;
    dyingSplitter.y = 400;
    dyingSplitter.hp = 0.2; // dies on first burn tick (14 / 60 = 0.2333)
    nearbyBystander.x = TURRET_X + 20;
    nearbyBystander.y = 400;
    nearbyBystander.hp = 60;

    // Put turret into overheat so burn kill must shave overheat lock via kill_heat_vent
    burnKillState.turret.overheated = true;
    burnKillState.turret.heat = 100;
    burnKillState.turret.overheatCycleInitialLockSec = 1.3;
    burnKillState.turret.overheatCycleLockCutUsedSec = 0;

    burnKillState.burnZones.push({
      id: 7777,
      x: TURRET_X - 75, // covers dyingSplitter (dist 75 <= 70+15=85), does NOT cover nearbyBystander (dist 95 > 85)
      y: 400,
      radius: 70,
      dps: 14,
      armorShred: 0.35,
      remainingTicks: 30,
      maxTicks: 30,
    });

    const killEvs = stepSim(burnKillState, { aimX: TURRET_X, aimY: 400, holdFire: false });
    expect(killEvs.some((e) => e.type === 'kill' && e.targetId === dyingSplitter.id)).toBe(true);
    // Splitter spawned 3 ash-mite offspring
    expect(burnKillState.ashers.filter((a) => a.kind === 'ash-mite').length).toBe(3);
    // Corpse shrapnel damaged nearbyBystander even though bystander was outside the BurnZone
    expect(nearbyBystander.hp).toBeLessThan(60);
    // kill_heat_vent shaved overheat cycle lock
    expect(burnKillState.turret.overheatCycleLockCutUsedSec).toBeGreaterThan(0);

    // 4. Mortar knockback pushes tight clusters safely with zero < 0.96*sumR stacking or off-road violations
    const kbState = createSimState(6104, {
      ...opts,
      turretSpec: { ...opts.turretSpec, critChance: 0, spreadRad: 0, heatSpreadRad: 0 },
      enableUpgrades: false,
      tideProvider: makeStaticTideProvider(
        { ...DEFAULT_ASHER_SPEC, maxHp: 500, speed: 0, radius: 18, kbResist: 0 },
        { count: 6, laneX: [TURRET_X] },
      ),
    });
    for (let i = 0; i < 6; i += 1) {
      stepSim(kbState, { aimX: TURRET_X, aimY: 400, holdFire: false });
    }
    for (let i = 0; i < 6; i += 1) {
      kbState.ashers[i]!.x = TURRET_X - 40 + (i % 3) * 40;
      kbState.ashers[i]!.y = 380 + Math.floor(i / 3) * 40;
    }
    for (let t = 0; t < 32; t += 1) {
      stepSim(kbState, { aimX: TURRET_X, aimY: 400, holdFire: t === 0 });
    }
    for (let i = 0; i < kbState.ashers.length; i += 1) {
      const a = kbState.ashers[i]!;
      expect(a.x).toBeGreaterThanOrEqual(ROAD_LEFT + a.radius);
      expect(a.x).toBeLessThanOrEqual(ROAD_RIGHT - a.radius);
      expect(a.y).toBeGreaterThanOrEqual(TOP_ENGAGE_Y + a.radius);
      for (let j = i + 1; j < kbState.ashers.length; j += 1) {
        const b = kbState.ashers[j]!;
        expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThanOrEqual((a.radius + b.radius) * 0.96 - 0.1);
      }
    }
  });

  it('tidereel: honors 4-target outbound pierce limit while still reaching apex hover and slicing on 1.34x return even during overheat lock', () => {
    const opts = turretDefToCreateSimOptions(TURRET_BY_ID.tidereel);
    const state = createSimState(7101, {
      ...opts,
      turretSpec: { ...opts.turretSpec, critChance: 0, spreadRad: 0, heatSpreadRad: 0 },
      enableUpgrades: false,
      tideProvider: makeStaticTideProvider(
        { ...DEFAULT_ASHER_SPEC, maxHp: 500, speed: 0, radius: 15, kbResist: 1 },
        { count: 5, laneX: [TURRET_X] },
      ),
    });
    expect(applyUpgradeCard(state, 'chassis-kill-vent')).toBe(true);
    for (let i = 0; i < 5; i += 1) {
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    }
    // 5 targets lined up before apex (y = 200): outbound must hit ONLY the first 4 (pierce = 4)
    const ys = [720, 620, 520, 420, 320];
    for (let i = 0; i < 5; i += 1) {
      state.ashers[i]!.x = TURRET_X;
      state.ashers[i]!.y = ys[i]!;
    }
    // Make the 5th target low-HP so the return sweep kills it while turret is overheated
    state.ashers[4]!.hp = 40;

    let outboundHits = 0;
    let sawReturnKill = false;
    let enteredHover = false;
    let maxLockCutUsedSec = 0;

    for (let t = 0; t < 160; t += 1) {
      const evs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: t === 0 });
      const blade = state.projectiles[0];
      if (!enteredHover) {
        outboundHits += evs.filter((e) => e.type === 'hit').length;
      }
      if (blade?.bladePhase === 'hover' && !enteredHover) {
        enteredHover = true;
        // Outbound hit strictly 4 of the 5 lined-up targets, leaving #5 at full 40 HP
        expect(outboundHits).toBe(4);
        expect(state.ashers[4]!.hp).toBe(40);
        // Force overheat lock now: returning blade must still complete return & shave lock on kill!
        state.turret.overheated = true;
        state.turret.heat = 100;
        state.turret.overheatCycleInitialLockSec = 1.4;
        state.turret.overheatCycleLockCutUsedSec = 0;
      }
      if (evs.some((e) => e.type === 'kill')) {
        sawReturnKill = true;
      }
      if ((state.turret.overheatCycleLockCutUsedSec ?? 0) > maxLockCutUsedSec) {
        maxLockCutUsedSec = state.turret.overheatCycleLockCutUsedSec!;
      }
    }

    expect(enteredHover).toBe(true);
    expect(sawReturnKill).toBe(true);
    expect(maxLockCutUsedSec).toBeGreaterThan(0);
    expect(state.projectiles.length).toBe(0);
  });

  it('keeps DEFAULT_TURRET_SPEC legacy callers 100% backward compatible (no delivery, no knockback, no range expiry, no burnZones)', () => {
    const state = createSimState(8001, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, spreadRad: 0, critChance: 0 },
      enableUpgrades: false,
      tideProvider: makeStaticTideProvider(
        { ...DEFAULT_ASHER_SPEC, maxHp: 500, speed: 0, radius: 17, kbResist: 0 },
        { count: 1, laneX: [TURRET_X] },
      ),
    });
    stepSim(state, { aimX: TURRET_X, aimY: 80, holdFire: false });
    state.ashers[0]!.y = 80; // dist = 780 (> mawbore range 760, still hit by legacy DEFAULT_TURRET_SPEC)
    const hits: HitEvent[] = [];
    for (let t = 0; t < 70; t += 1) {
      const evs = stepSim(state, { aimX: TURRET_X, aimY: 80, holdFire: t === 0 });
      for (const ev of evs) {
        if (ev.type === 'hit') {
          hits.push(ev);
        }
      }
    }
    expect(hits.length).toBe(1);
    expect(hits[0]!.damage).toBe(DEFAULT_TURRET_SPEC.damage);
    // Zero knockback on legacy DEFAULT_TURRET_SPEC
    expect(state.ashers[0]!.y).toBe(80);
    expect(state.burnZones.length).toBe(0);
  });

  it('maintains bit-identical hashSimState determinism, JSON round-trip hash parity, and zero NaN/crushing/out-of-bounds invariants across all 6 turrets', () => {
    const TICKS = 420;

    for (const def of TURRETS) {
      const opts = turretDefToCreateSimOptions(def);
      const runA = createSimState(9100 + def.id.length, {
        ...opts,
        enableUpgrades: false,
      });
      const runB = createSimState(9100 + def.id.length, {
        ...opts,
        enableUpgrades: false,
      });

      const hashesA: string[] = [hashSimState(runA)];
      const hashesB: string[] = [hashSimState(runB)];

      let sawActivity = false;
      for (let t = 0; t < TICKS; t += 1) {
        const input = scriptedInputForTick(t);
        const evsA = stepSim(runA, input);
        const evsB = stepSim(runB, input);
        expect(evsA.length).toBe(evsB.length);

        const hA = hashSimState(runA);
        const hB = hashSimState(runB);
        expect(hA).toBe(hB);
        hashesA.push(hA);
        hashesB.push(hB);

        if (evsA.some((e) => e.type === 'hit' || e.type === 'mortar_detonate')) {
          sawActivity = true;
        }

        // Verify JSON serialization round-trip preserves exact hashSimState mid-combat
        if (t === 60 || t === 180 || t === 300) {
          const roundTripped = JSON.parse(JSON.stringify(runA)) as SimState;
          expect(hashSimState(roundTripped)).toBe(hA);
        }

        // Check zero NaN, road bounds, and anti-crushing (>= 0.55 sumR) invariants
        expect(Number.isFinite(runA.hp)).toBe(true);
        expect(Number.isFinite(runA.turret.heat)).toBe(true);
        for (const p of runA.projectiles) {
          expect(Number.isFinite(p.x)).toBe(true);
          expect(Number.isFinite(p.y)).toBe(true);
          expect(Number.isFinite(p.vx)).toBe(true);
          expect(Number.isFinite(p.vy)).toBe(true);
        }
        for (const z of runA.burnZones) {
          expect(Number.isFinite(z.x)).toBe(true);
          expect(Number.isFinite(z.y)).toBe(true);
          expect(z.remainingTicks).toBeGreaterThan(0);
          expect(z.remainingTicks).toBeLessThanOrEqual(z.maxTicks);
        }
        for (let i = 0; i < runA.ashers.length; i += 1) {
          const a = runA.ashers[i]!;
          expect(Number.isFinite(a.x)).toBe(true);
          expect(Number.isFinite(a.y)).toBe(true);
          expect(a.x).toBeGreaterThanOrEqual(ROAD_LEFT + a.radius - 1e-6);
          expect(a.x).toBeLessThanOrEqual(ROAD_RIGHT - a.radius + 1e-6);
          if (a.y >= 0) {
            for (let j = i + 1; j < runA.ashers.length; j += 1) {
              const b = runA.ashers[j]!;
              if (b.y < 0) {
                continue;
              }
              const dist = Math.hypot(a.x - b.x, a.y - b.y);
              expect(dist).toBeGreaterThanOrEqual((a.radius + b.radius) * 0.55 - 0.5);
            }
          }
        }
      }

      expect(sawActivity).toBe(true);
      expect(hashesA).toEqual(hashesB);
    }

    // Verify hashSimState detects mutations in burnZones and projectile delivery state
    const hashProbe = createSimState(9999, turretDefToCreateSimOptions(TURRET_BY_ID.cinderlob));
    stepSim(hashProbe, { aimX: TURRET_X, aimY: 360, holdFire: true });
    expect(hashProbe.projectiles.length).toBe(1);
    const baseProjHash = hashSimState(hashProbe);

    const diffTarget = structuredClone(hashProbe);
    diffTarget.projectiles[0]!.targetX = (diffTarget.projectiles[0]!.targetX ?? 270) + 12;
    expect(hashSimState(diffTarget)).not.toBe(baseProjHash);

    const diffFuse = structuredClone(hashProbe);
    diffFuse.projectiles[0]!.fuseRemainingTicks = (diffFuse.projectiles[0]!.fuseRemainingTicks ?? 10) - 1;
    expect(hashSimState(diffFuse)).not.toBe(baseProjHash);

    const diffDelivery = structuredClone(hashProbe);
    diffDelivery.projectiles[0]!.delivery = 'returning_blade';
    diffDelivery.projectiles[0]!.bladePhase = 'hover';
    expect(hashSimState(diffDelivery)).not.toBe(baseProjHash);

    const withZone = structuredClone(hashProbe);
    withZone.burnZones.push({
      id: 77,
      x: 270,
      y: 360,
      radius: 70,
      dps: 14,
      armorShred: 0.35,
      remainingTicks: 100,
      maxTicks: 156,
    });
    expect(hashSimState(withZone)).not.toBe(baseProjHash);
  });

  it('Wave-12 P2-1: clamps extreme overheatLockSec (>= 15001 or 1e308) to a positive MIN_OVERHEAT_COOL_RATE instead of rounding down to 0 permanent overheat', () => {
    const baseDef = TURRET_BY_ID.ridgebreaker;
    const normalSpec = turretDefToSimSpec({
      ...baseDef,
      stats: { ...baseDef.stats, overheatLockSec: 1.6 },
    });
    expect(normalSpec.overheatCoolRate).toBe(46.88);

    for (const extremeLockSec of [15_001, 1e12, 1e308]) {
      const extremeSpec = turretDefToSimSpec({
        ...baseDef,
        stats: { ...baseDef.stats, overheatLockSec: extremeLockSec },
      });
      expect(Number.isFinite(extremeSpec.overheatCoolRate)).toBe(true);
      expect(extremeSpec.overheatCoolRate).toBeGreaterThanOrEqual(0.01);

      // Verify in real sim that an overheated turret cools down rather than soft-locking at maxHeat
      const sim = createSimState(12201, {
        turretSpec: extremeSpec,
        enableUpgrades: false,
        tideProvider: makeStaticTideProvider(
          { ...DEFAULT_ASHER_SPEC, maxHp: 500, speed: 0 },
          { count: 1, laneX: [TURRET_X] },
        ),
      });
      sim.turret.overheated = true;
      sim.turret.heat = extremeSpec.maxHeat;
      for (let t = 0; t < 60; t += 1) {
        stepSim(sim, { aimX: TURRET_X, aimY: 200, holdFire: false });
      }
      expect(sim.turret.heat).toBeLessThan(extremeSpec.maxHeat);
    }
  });

  it('[Wave-17 P1-1 + P2-2] enforces MIN_OVERHEAT_COOL_RATE finite unlock in sim, positive 0.01 floor in turretAdapter scaleAndRound2, and safe enum fallbacks for delivery & recoilTier', () => {
    expect(MIN_OVERHEAT_COOL_RATE).toBe(0.01);

    // 1. P1-1: Passing tiny positive (1e-6, 1e-12) or negative (-5) overheatCoolRate directly into createSimState
    //    clamps to MIN_OVERHEAT_COOL_RATE (0.01) and unlocks in finite time (never soft-locking), including post-creation spec mutation
    for (const rawCoolRate of [1e-6, 1e-12, -5] as const) {
      const sim = createSimState(17101, {
        turretSpec: {
          ...DEFAULT_TURRET_SPEC,
          maxHeat: 1,
          heatPerShot: 2,
          coolRate: 0,
          overheatCoolRate: rawCoolRate,
          overheatUnlockRatio: 0.99,
        },
        enableUpgrades: false,
        tideProvider: makeStaticTideProvider(
          { ...DEFAULT_ASHER_SPEC, maxHp: 500, speed: 0 },
          { count: 1, laneX: [ROAD_LEFT + 20] },
        ),
      });

      expect(sim.turret.spec.overheatCoolRate).toBe(MIN_OVERHEAT_COOL_RATE);

      // Trigger overheat via live shot on tick 0
      const enterEvs = stepSim(sim, { aimX: TURRET_X, aimY: 200, holdFire: true });
      expect(sim.turret.overheated).toBe(true);
      expect(enterEvs.some((e) => e.type === 'overheat' && e.entered === true)).toBe(true);
      expect(Number.isFinite(sim.turret.overheatCycleInitialLockSec)).toBe(true);
      expect(sim.turret.overheatCycleInitialLockSec!).toBeGreaterThan(0);
      expect(sim.turret.overheatCycleInitialLockSec!).toBeLessThanOrEqual(1.01);

      // Even if spec.overheatCoolRate is mutated down to 1e-6 mid-run, runtime stepTurret still enforces MIN_OVERHEAT_COOL_RATE
      if (rawCoolRate === 1e-6) {
        sim.turret.spec = { ...sim.turret.spec, overheatCoolRate: 1e-6 };
      }

      // With MIN_OVERHEAT_COOL_RATE = 0.01 heat/s and delta = 0.01 heat, unlocks cleanly within <= 120 ticks (2s)
      let unlocked = false;
      for (let t = 0; t < 120; t += 1) {
        const evs = stepSim(sim, { aimX: TURRET_X, aimY: 200, holdFire: false });
        if (evs.some((e) => e.type === 'overheat' && e.entered === false)) {
          unlocked = true;
          break;
        }
      }
      expect(unlocked).toBe(true);
      expect(sim.turret.overheated).toBe(false);
    }

    // 2. P2-2a: turretDefToSimSpec preserves tiny positive damage / coolPerSec / burnDps at 0.01 floor (never silently rounded to 0), while explicit 0 stays 0
    const cinder = TURRET_BY_ID.cinderlob;
    const tinyPosDef: TurretDef = {
      ...cinder,
      stats: {
        ...cinder.stats,
        damage: 0.001,
        coolPerSec: 0.001,
        burnDps: 0.001,
      },
    };
    const tinyPosSpec = turretDefToSimSpec(tinyPosDef);
    expect(tinyPosSpec.damage).toBe(0.01);
    expect(tinyPosSpec.coolRate).toBe(0.01);
    expect(tinyPosSpec.burnDps).toBe(0.01);

    const zeroBurnDef: TurretDef = {
      ...cinder,
      stats: {
        ...cinder.stats,
        damage: 0,
        coolPerSec: 0,
        burnDps: 0,
      },
    };
    const zeroBurnSpec = turretDefToSimSpec(zeroBurnDef);
    expect(zeroBurnSpec.damage).toBe(0);
    expect(zeroBurnSpec.coolRate).toBe(0);
    expect(zeroBurnSpec.burnDps).toBe(0);

    // 3. P2-2b: Runtime-corrupted delivery and feel.recoilTier safely fall back to canonical enums without leaking invalid strings
    const corruptDef: TurretDef = {
      ...cinder,
      delivery: 'corrupt_orbital_laser' as unknown as TurretDelivery,
      feel: {
        hitstopMs: 36,
        recoilTier: 'mega_recoil' as unknown as RecoilTier,
      },
    };
    const corruptSpec = turretDefToSimSpec(corruptDef);
    expect(TURRET_DELIVERIES).toContain(corruptSpec.delivery);
    expect(corruptSpec.delivery).toBe('rapid_stream');
    expect(corruptSpec.projectileRadius).toBe(DEFAULT_TURRET_SPEC.projectileRadius);
    expect(RECOIL_TIERS).toContain(corruptSpec.feel?.recoilTier);
    expect(corruptSpec.feel?.recoilTier).toBe('medium');

    const simA = createSimState(17202, {
      turretSpec: corruptSpec,
      enableUpgrades: false,
      tideProvider: makeStaticTideProvider(
        { ...DEFAULT_ASHER_SPEC, maxHp: 500, speed: 0 },
        { count: 1, laneX: [TURRET_X] },
      ),
    });
    const simB = createSimState(17202, {
      turretSpec: corruptSpec,
      enableUpgrades: false,
      tideProvider: makeStaticTideProvider(
        { ...DEFAULT_ASHER_SPEC, maxHp: 500, speed: 0 },
        { count: 1, laneX: [TURRET_X] },
      ),
    });
    for (let t = 0; t < 20; t += 1) {
      stepSim(simA, { aimX: TURRET_X, aimY: 200, holdFire: true });
      stepSim(simB, { aimX: TURRET_X, aimY: 200, holdFire: true });
    }
    expect(hashSimState(simA)).toBe(hashSimState(simB));
  });

  it('[R17-AUD-4] guards turretAdapter arithmetic against +Infinity overflow from huge bonuses and tiny overheatLockSec while keeping normal outputs exact', () => {
    const extremeSpec = turretDefToSimSpec(TURRET_BY_ID.cinderlob, {
      damageBonusRatio: 1e308,
      coolRateBonusRatio: 1e308,
    });
    expect(Number.isFinite(extremeSpec.damage), '[R17-AUD-4] damage must stay finite').toBe(true);
    expect(extremeSpec.damage).toBeLessThanOrEqual(1_000_000);
    expect(Number.isFinite(extremeSpec.coolRate), '[R17-AUD-4] coolRate must stay finite').toBe(true);
    expect(extremeSpec.coolRate).toBeLessThanOrEqual(1_000_000);
    expect(Number.isFinite(extremeSpec.burnDps), '[R17-AUD-4] burnDps must stay finite').toBe(true);
    expect(extremeSpec.burnDps).toBeLessThanOrEqual(1_000_000);

    const tinyLockDef = {
      ...TURRET_BY_ID.ashrain,
      stats: {
        ...TURRET_BY_ID.ashrain.stats,
        overheatLockSec: 1e-310,
      },
    };
    const tinyLockSpec = turretDefToSimSpec(tinyLockDef);
    expect(
      Number.isFinite(tinyLockSpec.overheatCoolRate),
      '[R17-AUD-4] overheatCoolRate must stay finite for tiny overheatLockSec=1e-310',
    ).toBe(true);
    expect(tinyLockSpec.overheatCoolRate).toBeGreaterThan(0);
    expect(tinyLockSpec.overheatCoolRate).toBeLessThanOrEqual(1_000_000);

    const extremeOpts = turretDefToCreateSimOptions(TURRET_BY_ID.cinderlob, {
      damageBonusRatio: 1e308,
      coolRateBonusRatio: 1e308,
      maxHpBonus: 1e308,
    });
    expect(Number.isFinite(extremeOpts.maxHp)).toBe(true);
    expect(extremeOpts.maxHp).toBeLessThanOrEqual(1_000_000);

    // Normal-play parity stays exact
    const normalSpec = turretDefToSimSpec(TURRET_BY_ID.cinderlob, {
      damageBonusRatio: 0.15,
      coolRateBonusRatio: 0.2,
    });
    expect(normalSpec.damage).toBe(Number((TURRET_BY_ID.cinderlob.stats.damage * 1.15).toFixed(2)));
    expect(normalSpec.coolRate).toBe(Number((TURRET_BY_ID.cinderlob.stats.coolPerSec * 1.2).toFixed(2)));
    expect(normalSpec.burnDps).toBe(Number((TURRET_BY_ID.cinderlob.stats.burnDps * 1.15).toFixed(2)));
  });
});
