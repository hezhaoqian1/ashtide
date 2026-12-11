import { describe, expect, it } from 'vitest';
import { TURRET_BY_ID } from '../src/data/turrets';
import {
  FLARE_SKITTER_POUNCE_KB_RESIST_FLOOR,
  resolveEffectiveKnockbackResist,
} from '../src/sim/constants';
import { createSimState, stepSim } from '../src/sim/engine';
import { makeDataAsherSpec } from '../src/sim/tide';
import { turretDefToCreateSimOptions } from '../src/sim/turretAdapter';
import type { Asher, TideConfig, TurretSpec } from '../src/sim/types';

function makeSoloTide(groups: TideConfig['groups'], tide = 11): () => TideConfig {
  return () => ({
    tide,
    name: `Slice G Test Tide ${tide}`,
    isBossTide: false,
    intermissionTicks: 0,
    groups,
  });
}

describe('Core Slice G (R109-1 & R112-1 [P1]): red-zone snare kbResist floor + immobilized ricochet zero-lead', () => {
  it('[R109-1] computeEffectiveSnareMult applies #10 flare-skitter red-zone 0.60 kbResist floor to snare/quench/slag slows while leaving mid-road unchanged', () => {
    const baseOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker);
    const detSpec: TurretSpec = {
      ...baseOpts.turretSpec,
      damage: 0,
      fireRate: 1,
      heatPerShot: 0,
      critChance: 0,
      spreadRad: 0,
      heatSpreadRad: 0,
    };
    const flareSpec = makeDataAsherSpec('flare-skitter', 1);

    const measureSingleStep = (
      yStart: number,
      mutate?: (u: Asher) => void,
    ): { dy: number; effKbResist: number } => {
      const state = createSimState(27401, {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 500,
        turretSpec: detSpec,
        tideProvider: makeSoloTide([
          { spec: flareSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [270] },
        ]),
      });
      stepSim(state, { aimX: 270, aimY: 200, holdFire: false });
      const u = state.ashers[0]!;
      u.x = 270;
      u.y = yStart;
      u.vx = 0;
      u.vy = u.speed;
      if (mutate) mutate(u);
      const effKbResist = resolveEffectiveKnockbackResist(u);
      const yBefore = u.y;
      stepSim(state, { aimX: 270, aimY: 200, holdFire: false });
      return { dy: u.y - yBefore, effKbResist };
    };

    // Red-zone y = 710 (>= 600): resolveEffectiveKnockbackResist === 0.60 floor
    const redBase = measureSingleStep(710);
    expect(redBase.effKbResist).toBeCloseTo(FLARE_SKITTER_POUNCE_KB_RESIST_FLOOR, 6);
    expect(redBase.dy).toBeGreaterThan(0);

    // 1. Snare slow (0.58) attenuated by 0.60 floor => 1 - (1 - 0.58) * (1 - 0.5 * 0.60) = 0.706
    const redSnared = measureSingleStep(710, (u) => {
      u.snareTicksLeft = 20;
      u.snareSpeedMult = 0.58;
    });
    const expectedSnare = 1 - (1 - 0.58) * (1 - 0.5 * FLARE_SKITTER_POUNCE_KB_RESIST_FLOOR);
    expect(redSnared.dy / redBase.dy).toBeCloseTo(expectedSnare, 4);

    // 2. Quench slow (0.60) attenuated by 0.60 floor => 1 - 0.40 * 0.70 = 0.72
    const redQuenched = measureSingleStep(710, (u) => {
      u.quenchSlowTicksLeft = 20;
      u.quenchSlowSpeedMult = 0.6;
    });
    expect(redQuenched.dy / redBase.dy).toBeCloseTo(0.72, 4);

    // 3. Slag-bleed slow (0.65) attenuated by 0.60 floor => 1 - 0.35 * 0.70 = 0.755
    const redSlag = measureSingleStep(710, (u) => {
      u.slagBleedSlowTicksLeft = 20;
      u.slagBleedSlowSpeedMult = 0.65;
    });
    expect(redSlag.dy / redBase.dy).toBeCloseTo(0.755, 4);

    // 4. Control outside red-zone (y = 300 < 600): base kbResist applies unchanged
    const midBase = measureSingleStep(300);
    const midSnared = measureSingleStep(300, (u) => {
      u.snareTicksLeft = 20;
      u.snareSpeedMult = 0.58;
    });
    const expectedMidSnare = 1 - (1 - 0.58) * (1 - 0.5 * midBase.effKbResist);
    expect(midSnared.dy / midBase.dy).toBeCloseTo(expectedMidSnare, 4);
  });

  it('[R112-1] computeRicochetDirection zeros stale velocity lead for stunned non-Boss and phase-transitioning/staggered targets', () => {
    const baseOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker);
    const detSpec: TurretSpec = {
      ...baseOpts.turretSpec,
      projectileSpeed: 360,
      projectileRadius: 4,
      critChance: 0,
      spreadRad: 0,
      heatSpreadRad: 0,
      pierce: 0,
      knockback: 0,
    };

    const draggerSpec = makeDataAsherSpec('ash-dragger', 1);

    const runImmobilizedRicochet = (
      mode: 'stun' | 'phaseTransition' | 'chargeStagger',
    ): { hit: boolean; aimCosine: number } => {
      const state = createSimState(27402, {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 500,
        turretSpec: detSpec,
        tideProvider: makeSoloTide(
          [
            {
              spec: draggerSpec,
              count: 2,
              spawnIntervalTicks: 1,
              startDelayTicks: 0,
              laneX: [110],
            },
          ],
          1,
        ),
      });
      state.cardMods.ricochetBounces = 1;
      state.cardMods.ricochetSearchRadius = 380;
      state.cardMods.ricochetBouncedDamageMult = 0.8;

      stepSim(state, { aimX: 110, aimY: 200, holdFire: false });
      stepSim(state, { aimX: 110, aimY: 200, holdFire: false });

      const [source, target] = state.ashers;
      expect(source).toBeDefined();
      expect(target).toBeDefined();

      source!.hp = 500;
      source!.maxHp = 500;
      source!.x = 110;
      source!.y = 320;
      source!.vx = 0;
      source!.vy = 0;
      source!.speed = 0;

      // Place target horizontally across at the same Y, and trigger immobilization right before
      // the shot hits source — WITH stale high vy (simulating same-tick stun/stagger applied
      // earlier in projectile resolution before stepAshers zeroes vx/vy).
      target!.hp = 500;
      target!.maxHp = 500;
      target!.x = 380;
      target!.y = 320;
      target!.speed = 140;
      target!.vx = 0;
      target!.vy = 0;

      // Fire 1 shot at source
      stepSim(state, { aimX: source!.x, aimY: source!.y, holdFire: true });

      let aimCosine = -1;
      let sawBounce = false;
      for (let t = 0; t < 240; t += 1) {
        // Right before impact tick (projectile approaching source), apply same-tick immobilization
        // with stale pre-stepAshers downward velocity!
        const incoming = state.projectiles.find((p) => p.bouncedCount === 0);
        if (incoming && Math.hypot(incoming.x - source!.x, incoming.y - source!.y) <= 30) {
          target!.vy = 140;
          if (mode === 'stun') {
            target!.stunTicksLeft = 90;
          } else if (mode === 'phaseTransition') {
            target!.chargeInterruptStaggerTicks = 0;
            target!.phaseTransitionTicks = 90;
          } else {
            target!.chargeInterruptStaggerTicks = 90;
          }
        }
        stepSim(state, { aimX: source!.x, aimY: source!.y, holdFire: false });
        for (const p of state.projectiles) {
          if (p.bouncedCount > 0 && !sawBounce) {
            sawBounce = true;
            const pSpeed = Math.hypot(p.vx, p.vy);
            const toX = target!.x - p.x;
            const toY = target!.y - p.y;
            const toDist = Math.hypot(toX, toY);
            aimCosine =
              pSpeed > 1e-6 && toDist > 1e-6
                ? (p.vx * toX + p.vy * toY) / (pSpeed * toDist)
                : -1;
          }
        }
        if (target!.hp < target!.maxHp) {
          break;
        }
      }
      expect(sawBounce).toBe(true);
      return { hit: target!.hp < target!.maxHp, aimCosine };
    };

    const stunRes = runImmobilizedRicochet('stun');
    expect(stunRes.hit).toBe(true);
    // Zero lead error: ricochet points straight at immobilized target (cos > 0.999)
    expect(stunRes.aimCosine).toBeGreaterThan(0.999);

    const staggerRes = runImmobilizedRicochet('chargeStagger');
    expect(staggerRes.hit).toBe(true);
    expect(staggerRes.aimCosine).toBeGreaterThan(0.999);
  });
});
