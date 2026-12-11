import { describe, expect, it } from 'vitest';
import { TIDEBRINGER_BY_ID } from '../src/data/tidebringers';
import { TURRET_BY_ID } from '../src/data/turrets';
import { createSimState, stepSim } from '../src/sim/engine';
import { makeDataAsherSpec, makeTidebringerSpec } from '../src/sim/tide';
import { turretDefToCreateSimOptions } from '../src/sim/turretAdapter';
import type { TideConfig, TurretSpec } from '../src/sim/types';

function makeSoloTide(groups: TideConfig['groups'], tide = 20): () => TideConfig {
  return () => ({
    tide,
    name: `Slice I Test Tide ${tide}`,
    isBossTide: false,
    intermissionTicks: 0,
    groups,
  });
}

describe('Core Slice I (R113-2 [P1]): computeRicochetDirection accounts for red-zone pounce & Boss Law 2 speed mults', () => {
  it('[R113-2A] #05 ricochet leads red-zone #10 flare-skitter under Ashencrown P2 Law 2 swarm_tempo_surge without whiffing behind', () => {
    const baseOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker);
    const detSpec: TurretSpec = {
      ...baseOpts.turretSpec,
      projectileSpeed: 380,
      projectileRadius: 4,
      critChance: 0,
      spreadRad: 0,
      heatSpreadRad: 0,
      pierce: 0,
      knockback: 0,
    };

    const draggerSpec = makeDataAsherSpec('ash-dragger', 1);
    const skitterSpec = {
      ...makeDataAsherSpec('flare-skitter', 1),
      maxHp: 500,
    };
    const ashencrownSpec = makeTidebringerSpec(TIDEBRINGER_BY_ID['tidebringer-ashencrown']!);

    const state = createSimState(28401, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 500,
      turretSpec: detSpec,
      tideProvider: makeSoloTide([
        { spec: draggerSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [80] },
        { spec: skitterSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [460] },
        { spec: ashencrownSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [270] },
      ]),
    });
    state.cardMods.ricochetBounces = 1;
    state.cardMods.ricochetSearchRadius = 460;
    state.cardMods.ricochetBouncedDamageMult = 0.8;

    stepSim(state, { aimX: 80, aimY: 200, holdFire: false });
    stepSim(state, { aimX: 80, aimY: 200, holdFire: false });

    const source = state.ashers.find((a) => a.kind === 'ash-dragger')!;
    const skitter = state.ashers.find((a) => a.kind === 'flare-skitter')!;
    const boss = state.ashers.find((a) => a.isBoss)!;
    expect(source).toBeDefined();
    expect(skitter).toBeDefined();
    expect(boss).toBeDefined();

    // Strip any Boss entrance escorts so ricochet exclusively targets the skitter
    for (let i = state.ashers.length - 1; i >= 0; i -= 1) {
      const a = state.ashers[i]!;
      if (a.id !== source.id && a.id !== skitter.id && a.id !== boss.id) {
        state.ashers.splice(i, 1);
      }
    }

    // Park Ashencrown cleanly in Phase 2 (active Law 2: swarm_tempo_surge 1.15x non-Boss speed), outside search radius
    boss.entranceComplete = true;
    boss.x = 270;
    boss.y = 140;
    boss.vx = 0;
    boss.vy = 0;
    boss.speed = 0;
    boss.formIndex = 2;
    boss.phase1SummonTriggered = true;
    boss.phaseTransitionTicks = 0;
    boss.hp = Math.round(boss.maxHp * 0.55);
    boss.pressureCooldownTicks = 9999;
    boss.summonCooldownTicks = 9999;
    boss.summonedInPhaseCount = 99;

    source.hp = 500;
    source.maxHp = 500;
    source.x = 80;
    source.y = 685;
    source.vx = 0;
    source.vy = 0;
    source.speed = 0;

    // Place skitter so at bounce impact on source it is at y ~ 685 (active red-zone pounce ~1.17x * Law 2 1.15x = ~1.34x -> ~1.47x),
    // reaching y ~ 808 (< 820 defenseLineY) after ~1.0s ricochet flight without self-destructing.
    const distTurretToSource = Math.hypot(
      source.x - state.turret.x,
      source.y - state.turret.y,
    );
    const estTravelSec = Math.max(
      0,
      (distTurretToSource - source.radius - detSpec.projectileRadius - 18) /
        detSpec.projectileSpeed,
    );

    skitter.hp = 500;
    skitter.maxHp = 500;
    skitter.x = 460;
    skitter.y = 685 - skitter.speed * 1.15 * estTravelSec;
    skitter.vx = 0;
    skitter.vy = skitter.speed;

    stepSim(state, { aimX: source.x, aimY: source.y, holdFire: true });

    let sawBounce = false;
    let bounceHitSkitter = false;
    for (let t = 0; t < 180; t += 1) {
      stepSim(state, { aimX: source.x, aimY: source.y, holdFire: false });
      for (const p of state.projectiles) {
        if (p.bouncedCount > 0 && !sawBounce) {
          sawBounce = true;
          expect(skitter.y).toBeGreaterThanOrEqual(665);
          expect(skitter.y).toBeLessThan(720);
        }
      }
      // Strictly require real projectile damage (hp > 0 && hp < maxHp, never breach self-destruct hp === 0!)
      if (skitter.hp > 0 && skitter.hp < skitter.maxHp) {
        bounceHitSkitter = true;
        break;
      }
      if (sawBounce && state.projectiles.length === 0) {
        break;
      }
    }

    expect(sawBounce).toBe(true);
    expect(bounceHitSkitter).toBe(true);
  });

  it('[R113-2B] pure red-zone #10 flare-skitter pounce (no Boss) leads accelerated sprint and lands direct hit', () => {
    const baseOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker);
    const detSpec: TurretSpec = {
      ...baseOpts.turretSpec,
      projectileSpeed: 360,
      projectileRadius: 3,
      critChance: 0,
      spreadRad: 0,
      heatSpreadRad: 0,
      pierce: 0,
      knockback: 0,
    };

    const draggerSpec = makeDataAsherSpec('ash-dragger', 1);
    const skitterSpec = {
      ...makeDataAsherSpec('flare-skitter', 1),
      speed: 108, // E3 surge tier speed (88.5 * 1.22)
      maxHp: 500,
    };

    const state = createSimState(28403, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 500,
      turretSpec: detSpec,
      tideProvider: makeSoloTide(
        [
          { spec: draggerSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [75] },
          { spec: skitterSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [465] },
        ],
        14,
      ),
    });
    state.cardMods.ricochetBounces = 1;
    state.cardMods.ricochetSearchRadius = 460;
    state.cardMods.ricochetBouncedDamageMult = 0.8;

    stepSim(state, { aimX: 75, aimY: 200, holdFire: false });
    stepSim(state, { aimX: 75, aimY: 200, holdFire: false });

    const source = state.ashers.find((a) => a.kind === 'ash-dragger')!;
    const skitter = state.ashers.find((a) => a.kind === 'flare-skitter')!;
    source.hp = 500;
    source.maxHp = 500;
    source.x = 75;
    source.y = 640;
    source.vx = 0;
    source.vy = 0;
    source.speed = 0;

    const distTurretToSource = Math.hypot(
      source.x - state.turret.x,
      source.y - state.turret.y,
    );
    const estTravelSec = Math.max(
      0,
      (distTurretToSource - source.radius - detSpec.projectileRadius - 18) /
        detSpec.projectileSpeed,
    );
    skitter.hp = 500;
    skitter.maxHp = 500;
    skitter.x = 465;
    skitter.y = 650 - skitter.speed * estTravelSec;
    skitter.vx = 0;
    skitter.vy = skitter.speed;

    stepSim(state, { aimX: source.x, aimY: source.y, holdFire: true });

    let sawBounce = false;
    let bounceHitSkitter = false;
    for (let t = 0; t < 200; t += 1) {
      stepSim(state, { aimX: source.x, aimY: source.y, holdFire: false });
      for (const p of state.projectiles) {
        if (p.bouncedCount > 0 && !sawBounce) {
          sawBounce = true;
        }
      }
      if (skitter.hp > 0 && skitter.hp < skitter.maxHp) {
        bounceHitSkitter = true;
        break;
      }
      if (sawBounce && state.projectiles.length === 0) {
        break;
      }
    }

    expect(sawBounce).toBe(true);
    expect(bounceHitSkitter).toBe(true);
  });

  it('[R113-2C] boss target ignores lawNonBossSpeedMult and pounceSpeedMult (preserves exact 1.0x Boss lead)', () => {
    const baseOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker);
    const detSpec: TurretSpec = {
      ...baseOpts.turretSpec,
      projectileSpeed: 420,
      projectileRadius: 4,
      critChance: 0,
      spreadRad: 0,
      heatSpreadRad: 0,
      pierce: 0,
      knockback: 0,
    };

    const draggerSpec = makeDataAsherSpec('ash-dragger', 1);
    const ashencrownSpec = makeTidebringerSpec(TIDEBRINGER_BY_ID['tidebringer-ashencrown']!);

    const state = createSimState(28402, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 500,
      turretSpec: detSpec,
      tideProvider: makeSoloTide([
        { spec: draggerSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [110] },
        { spec: ashencrownSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [360] },
      ]),
    });
    state.cardMods.ricochetBounces = 1;
    state.cardMods.ricochetSearchRadius = 400;
    state.cardMods.ricochetBouncedDamageMult = 0.8;

    stepSim(state, { aimX: 110, aimY: 200, holdFire: false });
    stepSim(state, { aimX: 110, aimY: 200, holdFire: false });

    const source = state.ashers.find((a) => a.kind === 'ash-dragger')!;
    const boss = state.ashers.find((a) => a.isBoss)!;

    // Strip any Boss entrance escorts so ricochet exclusively targets the Boss
    for (let i = state.ashers.length - 1; i >= 0; i -= 1) {
      const a = state.ashers[i]!;
      if (a.id !== source.id && a.id !== boss.id) {
        state.ashers.splice(i, 1);
      }
    }

    source.hp = 500;
    source.maxHp = 500;
    source.x = 110;
    source.y = 320;
    source.vx = 0;
    source.vy = 0;
    source.speed = 0;

    boss.entranceComplete = true;
    boss.formIndex = 2;
    boss.phase1SummonTriggered = true;
    boss.phaseTransitionTicks = 0;
    boss.hp = Math.round(boss.maxHp * 0.55);
    boss.shield = 0;
    boss.x = 360;
    boss.y = 300;
    boss.vx = 0;
    boss.vy = boss.speed;
    boss.pressureCooldownTicks = 9999;
    boss.summonCooldownTicks = 9999;
    boss.summonedInPhaseCount = 99;
    const bossHpBefore = boss.hp;

    stepSim(state, { aimX: source.x, aimY: source.y, holdFire: true });
    let bounceVy: number | null = null;
    let bounceOriginX = 0;
    let bounceOriginY = 0;
    let bossYAtBounce = 0;
    let hitBoss = false;
    for (let t = 0; t < 200; t += 1) {
      stepSim(state, { aimX: source.x, aimY: source.y, holdFire: false });
      if (bounceVy === null) {
        const bp = state.projectiles.find((p) => p.bouncedCount > 0);
        if (bp) {
          bounceVy = bp.vy;
          bounceOriginX = bp.x;
          bounceOriginY = bp.y;
          bossYAtBounce = boss.y;
        }
      }
      if (boss.hp < bossHpBefore) {
        hitBoss = true;
        break;
      }
    }
    expect(hitBoss).toBe(true);
    expect(bounceVy).not.toBeNull();
    // Exact 1.0x Boss lead (not multiplied by Law 2 1.15x):
    const rx = boss.x - bounceOriginX;
    const ry = bossYAtBounce - bounceOriginY;
    const speed = detSpec.projectileSpeed;
    const a1 = boss.speed * boss.speed - speed * speed;
    const b1 = 2 * ry * boss.speed;
    const c1 = rx * rx + ry * ry;
    const t1 = (-b1 - Math.sqrt(b1 * b1 - 4 * a1 * c1)) / (2 * a1);
    const predDy1 = ry + boss.speed * t1;
    const expectedVy1 = (predDy1 / Math.hypot(rx, predDy1)) * speed;
    expect(Math.abs(bounceVy! - expectedVy1)).toBeLessThan(4);
  });

  it('[R113-2D] pure Boss Law 2 swarm_tempo_surge (1.15x, y < 600 straight non-pounce target) leads 1.15x velocity instead of 1.0x', () => {
    const baseOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker);
    const detSpec: TurretSpec = {
      ...baseOpts.turretSpec,
      projectileSpeed: 360,
      projectileRadius: 3,
      critChance: 0,
      spreadRad: 0,
      heatSpreadRad: 0,
      pierce: 0,
      knockback: 0,
    };

    const sourceSpec = makeDataAsherSpec('ash-dragger', 1);
    const runnerSpec = {
      ...makeDataAsherSpec('ash-dragger', 1),
      speed: 140,
      radius: 11,
      maxHp: 500,
    };
    const ashencrownSpec = makeTidebringerSpec(TIDEBRINGER_BY_ID['tidebringer-ashencrown']!);

    const state = createSimState(28404, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 500,
      turretSpec: detSpec,
      tideProvider: makeSoloTide([
        { spec: sourceSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [75] },
        { spec: runnerSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [465] },
        { spec: ashencrownSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [270] },
      ]),
    });
    state.cardMods.ricochetBounces = 1;
    state.cardMods.ricochetSearchRadius = 460;
    state.cardMods.ricochetBouncedDamageMult = 0.8;

    stepSim(state, { aimX: 75, aimY: 200, holdFire: false });
    stepSim(state, { aimX: 75, aimY: 200, holdFire: false });

    const nonBosses = state.ashers.filter((a) => !a.isBoss);
    const source = nonBosses.find((a) => a.x < 200)!;
    const runner = nonBosses.find((a) => a.x > 300)!;
    const boss = state.ashers.find((a) => a.isBoss)!;

    for (let i = state.ashers.length - 1; i >= 0; i -= 1) {
      const a = state.ashers[i]!;
      if (a.id !== source.id && a.id !== runner.id && a.id !== boss.id) {
        state.ashers.splice(i, 1);
      }
    }

    boss.entranceComplete = true;
    boss.x = 270;
    boss.y = 40;
    boss.vx = 0;
    boss.vy = 0;
    boss.speed = 0;
    boss.formIndex = 2;
    boss.phase1SummonTriggered = true;
    boss.phaseTransitionTicks = 0;
    boss.hp = Math.round(boss.maxHp * 0.55);
    boss.pressureCooldownTicks = 9999;
    boss.summonCooldownTicks = 9999;
    boss.summonedInPhaseCount = 99;

    source.hp = 500;
    source.maxHp = 500;
    source.x = 80;
    source.y = 480;
    source.vx = 0;
    source.vy = 0;
    source.speed = 0;

    const distTurretToSource = Math.hypot(
      source.x - state.turret.x,
      source.y - state.turret.y,
    );
    const estTravelSec = Math.max(
      0,
      (distTurretToSource - source.radius - detSpec.projectileRadius - 18) /
        detSpec.projectileSpeed,
    );
    runner.hp = 500;
    runner.maxHp = 500;
    runner.x = 460;
    runner.y = 400 - runner.speed * 1.15 * estTravelSec;
    runner.vx = 0;
    runner.vy = runner.speed;

    stepSim(state, { aimX: source.x, aimY: source.y, holdFire: true });

    let sawBounce = false;
    let bounceHitRunner = false;
    for (let t = 0; t < 240; t += 1) {
      stepSim(state, { aimX: source.x, aimY: source.y, holdFire: false });
      if (!sawBounce && state.projectiles.some((p) => p.bouncedCount > 0)) {
        sawBounce = true;
        expect(runner.y).toBeLessThan(580);
      }
      if (runner.hp > 0 && runner.hp < runner.maxHp) {
        bounceHitRunner = true;
        break;
      }
      if (sawBounce && state.projectiles.length === 0) {
        break;
      }
    }
    expect(sawBounce).toBe(true);
    expect(bounceHitRunner).toBe(true);
  });
});
