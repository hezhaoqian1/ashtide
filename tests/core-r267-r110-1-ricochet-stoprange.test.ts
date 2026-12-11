import { describe, expect, it } from 'vitest';
import { TURRET_BY_ID } from '../src/data/turrets';
import { createSimState, stepSim } from '../src/sim/engine';
import { makeDataAsherSpec } from '../src/sim/tide';
import { turretDefToCreateSimOptions } from '../src/sim/turretAdapter';
import type { TideConfig, TurretSpec } from '../src/sim/types';

function makeSoloTide(groups: TideConfig['groups'], tide = 1): () => TideConfig {
  return () => ({
    tide,
    name: `Slice F Test Tide ${tide}`,
    isBossTide: false,
    intermissionTicks: 0,
    groups,
  });
}

describe('Core Slice F (R110-1 [P1]): computeRicochetDirection stopRange & road-edge clamping', () => {
  it('[R110-1A] direct #05 ricochet clamps lead prediction to stopY for approaching ranged scorch-hexer instead of overshooting below stopY', () => {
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
    const hexerSpec = makeDataAsherSpec('scorch-hexer', 1);

    const state = createSimState(26701, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 500,
      turretSpec: detSpec,
      tideProvider: makeSoloTide([
        { spec: draggerSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [110] },
        { spec: hexerSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [380] },
      ]),
    });
    state.cardMods.ricochetBounces = 1;
    state.cardMods.ricochetSearchRadius = 380;
    state.cardMods.ricochetBouncedDamageMult = 0.8;

    stepSim(state, { aimX: 110, aimY: 200, holdFire: false });
    stepSim(state, { aimX: 110, aimY: 200, holdFire: false });

    const source = state.ashers.find((a) => a.kind === 'ash-dragger')!;
    const hexer = state.ashers.find((a) => a.kind === 'scorch-hexer')!;
    expect(source).toBeDefined();
    expect(hexer).toBeDefined();
    expect(hexer.stopRange ?? 0).toBeGreaterThan(0);

    const stopY = state.world.defenseLineY - hexer.stopRange!;
    source.hp = 500;
    source.maxHp = 500;
    source.x = 110;
    source.y = stopY;
    source.vx = 0;
    source.vy = 0;
    source.speed = 0;

    // Position hexer so it is STILL approaching ~4px above stopY at the exact moment
    // the turret shot reaches source (pure stepSim motion, zero teleporting).
    const distTurretToSource = Math.hypot(
      source.x - state.turret.x,
      source.y - state.turret.y,
    );
    const estTravelSec = Math.max(
      0,
      (distTurretToSource - source.radius - detSpec.projectileRadius - 18) /
        detSpec.projectileSpeed,
    );
    hexer.hp = 500;
    hexer.maxHp = 500;
    hexer.x = 380;
    hexer.y = stopY - hexer.speed * estTravelSec - 5;
    hexer.vx = 0;
    hexer.vy = hexer.speed;

    stepSim(state, { aimX: source.x, aimY: source.y, holdFire: true });

    let sawRicochetWhileHexerApproaching = false;
    let bounceVyAtSpawn = 0;
    for (let t = 0; t < 240; t += 1) {
      stepSim(state, { aimX: source.x, aimY: source.y, holdFire: false });
      for (const p of state.projectiles) {
        if (p.bouncedCount > 0 && !sawRicochetWhileHexerApproaching) {
          expect(hexer.y).toBeLessThan(stopY);
          expect(hexer.vy).toBeGreaterThan(0);
          sawRicochetWhileHexerApproaching = true;
          bounceVyAtSpawn = p.vy;
        }
      }
      if (hexer.hp < hexer.maxHp) {
        break;
      }
    }

    expect(sawRicochetWhileHexerApproaching).toBe(true);
    // Clamped to stopY, the ricochet aims cleanly at (380, stopY) and hits the stopped scorch-hexer
    expect(hexer.hp).toBeLessThan(hexer.maxHp);
    expect(Math.abs(bounceVyAtSpawn)).toBeLessThan(30);
  });

  it('[R110-1B] cinderlob AoE blast ricochet child clamps lead prediction to stopY for approaching standoff unit (stopRange > 0)', () => {
    const baseOpts = turretDefToCreateSimOptions(TURRET_BY_ID.cinderlob);
    const detSpec: TurretSpec = {
      ...baseOpts.turretSpec,
      projectileSpeed: 360,
      projectileRadius: 4,
      critChance: 0,
      spreadRad: 0,
      heatSpreadRad: 0,
      knockback: 0,
    };

    const draggerSpec = makeDataAsherSpec('ash-dragger', 1);
    const standoffSpec = {
      ...makeDataAsherSpec('ember-spitter', 1),
      speed: 120,
      stopRange: 300,
      radius: 13,
      maxHp: 500,
    };

    const state = createSimState(26702, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 500,
      turretSpec: detSpec,
      tideProvider: makeSoloTide([
        { spec: draggerSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [110] },
        { spec: standoffSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [400] },
      ]),
    });
    state.cardMods.ricochetBounces = 1;
    state.cardMods.ricochetSearchRadius = 420;
    state.cardMods.ricochetBouncedDamageMult = 0.8;

    stepSim(state, { aimX: 110, aimY: 200, holdFire: false });
    stepSim(state, { aimX: 110, aimY: 200, holdFire: false });

    const source = state.ashers.find((a) => a.kind === 'ash-dragger')!;
    const standoff = state.ashers.find((a) => a.kind === 'ember-spitter')!;
    const stopY = state.world.defenseLineY - standoff.stopRange!;

    source.hp = 500;
    source.maxHp = 500;
    source.x = 110;
    source.y = stopY;
    source.vx = 0;
    source.vy = 0;
    source.speed = 0;

    // Cinderlob fires a delayed mortar shell with fixed ballistic flight duration:
    // position standoff so it is ~5px above stopY on the exact blast tick.
    const mortarFlightSec = 0.55;
    standoff.hp = 500;
    standoff.maxHp = 500;
    standoff.x = 400;
    standoff.y = stopY - standoff.speed * mortarFlightSec - 5;
    standoff.vx = 0;
    standoff.vy = standoff.speed;

    stepSim(state, { aimX: source.x, aimY: source.y, holdFire: true });

    let sawBounceWhileApproaching = false;
    for (let t = 0; t < 260; t += 1) {
      stepSim(state, { aimX: source.x, aimY: source.y, holdFire: false });
      for (const p of state.projectiles) {
        if (p.bouncedCount > 0 && !sawBounceWhileApproaching) {
          expect(standoff.y).toBeLessThan(stopY);
          expect(standoff.y).toBeGreaterThan(stopY - 25);
          expect(standoff.vy).toBeGreaterThan(0);
          sawBounceWhileApproaching = true;
        }
      }
      if (standoff.hp < standoff.maxHp) {
        break;
      }
    }

    expect(sawBounceWhileApproaching).toBe(true);
    expect(standoff.hp).toBeLessThan(standoff.maxHp);
  });

  it('[R110-1C] boundary controls: displaced ranged unit past stopY with active lateral velocity never aims backwards above target.y, and melee stopRange=0 still leads normally', () => {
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
    const hexerSpec = makeDataAsherSpec('scorch-hexer', 1);

    // 1. Displaced ranged unit already 60px below stopY (target.y > stopY) with active
    //    lateral vx so computeRicochetDirection enters the lead branch:
    //    must clamp to target.y (never backwards to stopY!) and hit cleanly.
    const displacedState = createSimState(26703, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 500,
      turretSpec: detSpec,
      tideProvider: makeSoloTide([
        { spec: draggerSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [140] },
        { spec: hexerSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [340] },
      ]),
    });
    displacedState.cardMods.ricochetBounces = 1;
    displacedState.cardMods.ricochetSearchRadius = 320;
    displacedState.cardMods.ricochetBouncedDamageMult = 0.8;

    stepSim(displacedState, { aimX: 140, aimY: 200, holdFire: false });
    stepSim(displacedState, { aimX: 140, aimY: 200, holdFire: false });

    const dSource = displacedState.ashers.find((a) => a.kind === 'ash-dragger')!;
    const dHexer = displacedState.ashers.find((a) => a.kind === 'scorch-hexer')!;
    const stopY = displacedState.world.defenseLineY - dHexer.stopRange!;
    const displacedY = Math.min(displacedState.world.defenseLineY - 40, stopY + 60);

    dSource.hp = 500;
    dSource.maxHp = 500;
    dSource.x = 140;
    dSource.y = displacedY;
    dSource.vx = 0;
    dSource.vy = 0;
    dSource.speed = 0;

    dHexer.hp = 500;
    dHexer.maxHp = 500;
    dHexer.x = 340;
    dHexer.y = displacedY;
    // Nonzero vx forces computeRicochetDirection into the intercept-lead branch while y > stopY
    dHexer.vx = 18;
    dHexer.vy = 0;

    stepSim(displacedState, { aimX: dSource.x, aimY: dSource.y, holdFire: true });
    for (let t = 0; t < 200; t += 1) {
      stepSim(displacedState, { aimX: dSource.x, aimY: dSource.y, holdFire: false });
      if (dHexer.hp < dHexer.maxHp) {
        break;
      }
    }
    expect(dHexer.hp).toBeLessThan(dHexer.maxHp);

    // 2. Melee unit (stopRange === 0) moving fast downward still receives normal intercept lead and gets hit
    const meleeState = createSimState(26704, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 500,
      turretSpec: detSpec,
      tideProvider: makeSoloTide([
        { spec: draggerSpec, count: 2, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [140] },
      ]),
    });
    meleeState.cardMods.ricochetBounces = 1;
    meleeState.cardMods.ricochetSearchRadius = 320;
    meleeState.cardMods.ricochetBouncedDamageMult = 0.8;

    stepSim(meleeState, { aimX: 140, aimY: 200, holdFire: false });
    stepSim(meleeState, { aimX: 140, aimY: 200, holdFire: false });

    const [mSource, mRunner] = meleeState.ashers;
    expect(mSource).toBeDefined();
    expect(mRunner).toBeDefined();

    mSource!.hp = 500;
    mSource!.maxHp = 500;
    mSource!.x = 140;
    mSource!.y = 260;
    mSource!.vx = 0;
    mSource!.vy = 0;
    mSource!.speed = 0;

    mRunner!.hp = 500;
    mRunner!.maxHp = 500;
    mRunner!.x = 340;
    mRunner!.y = 260;
    mRunner!.vx = 0;
    mRunner!.speed = 110;
    mRunner!.vy = 110;
    mRunner!.stopRange = 0;

    stepSim(meleeState, { aimX: mSource!.x, aimY: mSource!.y, holdFire: true });
    for (let t = 0; t < 200; t += 1) {
      stepSim(meleeState, { aimX: mSource!.x, aimY: mSource!.y, holdFire: false });
      if (mRunner!.hp < mRunner!.maxHp) {
        break;
      }
    }
    expect(mRunner!.hp).toBeLessThan(mRunner!.maxHp);
  });
});
