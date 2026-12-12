import { describe, expect, it } from 'vitest';
import { CARD_BY_ID } from '../src/data/cards';
import { EXPANSION_CARD_BY_ID } from '../src/data/cardsExpansion';
import { TIDEBRINGER_BY_ID } from '../src/data/tidebringers';
import { TURRET_BY_ID } from '../src/data/turrets';
import { createSimState, stepSim } from '../src/sim/engine';
import { makeDataAsherSpec, makeTidebringerSpec } from '../src/sim/tide';
import { turretDefToCreateSimOptions } from '../src/sim/turretAdapter';
import type { TideConfig, TurretSpec } from '../src/sim/types';
import { applyUpgradeCard } from '../src/sim/upgrades';

function makeSoloTide(groups: TideConfig['groups'], tide = 20): () => TideConfig {
  return () => ({
    tide,
    name: `Slice J Test Tide ${tide}`,
    isBossTide: false,
    intermissionTicks: 0,
    groups,
  });
}

describe('Core Slice J (R114-1 [P1] & R44-3): #55 shoulder turret lead intercept parity + #07 cold-bore T20 P3 Law 3 qualification', () => {
  it('[R114-1A] #55 shoulder autocannon leads red-zone #10 flare-skitter under Ashencrown P2 Law 2 swarm_tempo_surge without whiffing behind', () => {
    const baseOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker);
    const detSpec: TurretSpec = {
      ...baseOpts.turretSpec,
      critChance: 0,
      spreadRad: 0,
      heatSpreadRad: 0,
    };
    const skitterSpec = {
      ...makeDataAsherSpec('flare-skitter', 1),
      speed: 108, // E3 surge speed
      maxHp: 500,
    };
    const ashencrownSpec = makeTidebringerSpec(TIDEBRINGER_BY_ID['tidebringer-ashencrown']!);
    const shoulderCard = EXPANSION_CARD_BY_ID['chassis-shoulder-autocannon']!;

    const state = createSimState(29601, {
      totalTides: 1,
      enableUpgrades: false,
      includeExpansionCards: true,
      maxHp: 500,
      turretSpec: detSpec,
      tideProvider: makeSoloTide([
        { spec: skitterSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [460] },
        { spec: ashencrownSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [270] },
      ]),
    });
    expect(applyUpgradeCard(state, shoulderCard.id, [shoulderCard])).toBe(true);

    // Spawn entities & deployable
    stepSim(state, { aimX: 270, aimY: 200, holdFire: false });
    stepSim(state, { aimX: 270, aimY: 200, holdFire: false });

    const skitter = state.ashers.find((a) => a.kind === 'flare-skitter')!;
    const boss = state.ashers.find((a) => a.isBoss)!;
    expect(skitter).toBeDefined();
    expect(boss).toBeDefined();

    for (let i = state.ashers.length - 1; i >= 0; i -= 1) {
      const a = state.ashers[i]!;
      if (a.id !== skitter.id && a.id !== boss.id) {
        state.ashers.splice(i, 1);
      }
    }

    // Park Ashencrown in Phase 2 (active Law 2 swarm_tempo_surge 1.15x) well outside shoulder range (400 road u = 300px)
    boss.entranceComplete = true;
    boss.x = 270;
    boss.y = 80;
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

    // Place shoulder autocannon on the left shoulder so shot crosses wide horizontally into red-zone skitter
    const drone = state.deployables?.find((d) => d.kind === 'shoulder_autocannon');
    expect(drone).toBeDefined();
    drone!.x = 120;
    drone!.y = 740;
    drone!.actionCooldownTicks = 0;
    state.expansionMods!.shoulderAmmoCharges = 1;

    skitter.hp = 500;
    skitter.maxHp = 500;
    skitter.x = 400; // dx = 280px, within 300px world range
    skitter.y = 665;
    skitter.vx = 0;
    skitter.vy = skitter.speed;

    // Step 1 tick with holdFire=false so shoulder autocannon fires its 1 ammo charge
    stepSim(state, { aimX: 270, aimY: 200, holdFire: false });
    const shot = state.projectiles.find((p) => p.weaponId === 'shoulder_autocannon');
    expect(shot).toBeDefined();

    // Verify the shot's predicted vy accounts for Law 2 (1.15x) * red-zone pounce (>1.13x) => >1.30x vs unmultiplied 1.0x!
    const dx = skitter.x - drone!.x;
    const dyAtFire = 665 - drone!.y;
    const speed = Math.hypot(shot!.vx, shot!.vy);
    const solveVy = (effVy: number): number => {
      const a = effVy * effVy - speed * speed;
      const b = 2 * dyAtFire * effVy;
      const c = dx * dx + dyAtFire * dyAtFire;
      const t = (-b - Math.sqrt(b * b - 4 * a * c)) / (2 * a);
      const aimDy = dyAtFire + effVy * t;
      return (aimDy / Math.hypot(dx, aimDy)) * speed;
    };
    const oldUnmultVy = solveVy(skitter.speed);
    const expectedMultVy = solveVy(skitter.speed * 1.15 * (1.05 + 0.3 * ((665 - 600) / 220)));
    expect(shot!.vy).toBeGreaterThan(oldUnmultVy + 15);
    expect(Math.abs(shot!.vy - expectedMultVy)).toBeLessThan(6);

    // Also verify real projectile impact (non-breach hp > 0 && hp < maxHp)
    let hitSkitter = false;
    for (let t = 0; t < 80; t += 1) {
      stepSim(state, { aimX: 270, aimY: 200, holdFire: false });
      if (skitter.hp > 0 && skitter.hp < skitter.maxHp) {
        hitSkitter = true;
        break;
      }
      if (state.projectiles.length === 0) break;
    }
    expect(hitSkitter).toBe(true);
  });

  it('[R114-1B] #55 shoulder autocannon zeros lead on stunned non-Boss and never clamps backwards above a displaced standoff unit', () => {
    const baseOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker);
    const shoulderCard = EXPANSION_CARD_BY_ID['chassis-shoulder-autocannon']!;

    // Case 1: Stunned non-Boss moving fast laterally/downward must get zero velocity lead
    const stateStun = createSimState(29602, {
      totalTides: 1,
      enableUpgrades: false,
      includeExpansionCards: true,
      maxHp: 500,
      turretSpec: baseOpts.turretSpec,
      tideProvider: makeSoloTide([
        {
          spec: { ...makeDataAsherSpec('ash-dragger', 1), speed: 160, maxHp: 500 },
          count: 1,
          spawnIntervalTicks: 1,
          startDelayTicks: 0,
          laneX: [380],
        },
      ]),
    });
    expect(applyUpgradeCard(stateStun, shoulderCard.id, [shoulderCard])).toBe(true);
    stepSim(stateStun, { aimX: 270, aimY: 200, holdFire: false });
    stepSim(stateStun, { aimX: 270, aimY: 200, holdFire: false });

    const drone1 = stateStun.deployables!.find((d) => d.kind === 'shoulder_autocannon')!;
    const stunned = stateStun.ashers[0]!;
    drone1.x = 160;
    drone1.y = 700;
    drone1.actionCooldownTicks = 0;
    stateStun.expansionMods!.shoulderAmmoCharges = 1;

    stunned.x = 380;
    stunned.y = 640;
    stunned.vx = 0;
    stunned.vy = 160;
    stunned.stunTicksLeft = 30;

    stepSim(stateStun, { aimX: 270, aimY: 200, holdFire: false });
    const shot1 = stateStun.projectiles.find((p) => p.weaponId === 'shoulder_autocannon')!;
    expect(shot1).toBeDefined();
    // Direct vector from (160, 700) to (380, 640): dx=+220, dy=-60 => cosine must be > 0.999 (zero downward lead!)
    const directLen = Math.hypot(220, -60);
    const shotLen = Math.hypot(shot1.vx, shot1.vy);
    const cos1 = (shot1.vx * 220 + shot1.vy * -60) / (shotLen * directLen);
    expect(cos1).toBeGreaterThan(0.999);

    // Case 2: Ranged/standoff unit (stopRange=400 -> stopY=420) displaced past stopY to y=680 with lateral vx
    // Must aim at y >= 680, NEVER backwards up to stopY=420!
    const stateDisp = createSimState(29603, {
      totalTides: 1,
      enableUpgrades: false,
      includeExpansionCards: true,
      maxHp: 500,
      turretSpec: baseOpts.turretSpec,
      tideProvider: makeSoloTide([
        {
          spec: { ...makeDataAsherSpec('ember-spitter', 1), stopRange: 400, maxHp: 500 },
          count: 1,
          spawnIntervalTicks: 1,
          startDelayTicks: 0,
          laneX: [380],
        },
      ]),
    });
    expect(applyUpgradeCard(stateDisp, shoulderCard.id, [shoulderCard])).toBe(true);
    stepSim(stateDisp, { aimX: 270, aimY: 200, holdFire: false });
    stepSim(stateDisp, { aimX: 270, aimY: 200, holdFire: false });

    const drone2 = stateDisp.deployables!.find((d) => d.kind === 'shoulder_autocannon')!;
    const displaced = stateDisp.ashers[0]!;
    drone2.x = 180;
    drone2.y = 680;
    drone2.actionCooldownTicks = 0;
    stateDisp.expansionMods!.shoulderAmmoCharges = 1;

    displaced.x = 380;
    displaced.y = 680; // Well past stopY = 820 - 400 = 420
    displaced.vx = 40;
    displaced.vy = 0;

    stepSim(stateDisp, { aimX: 270, aimY: 200, holdFire: false });
    const shot2 = stateDisp.projectiles.find((p) => p.weaponId === 'shoulder_autocannon')!;
    expect(shot2).toBeDefined();
    // Before fix, predY was clamped backwards to stopY=420 => aimDy=-260 (strongly negative vy!).
    // With clampY = Math.max(target.y, stopY) = 680, shot2.vy must be ~0 (never firing upwards toward y=420)!
    expect(Math.abs(shot2.vy)).toBeLessThan(20);
  });

  it('[R44-3] #07 cold-bore-chamber qualifies for Ashencrown P3 Law 3 redline_brinkmanship (+50%) in cold window while warm middle stays unbuffed', () => {
    const baseOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker);
    const detSpec: TurretSpec = {
      ...baseOpts.turretSpec,
      damage: 100,
      critChance: 0,
      spreadRad: 0,
      heatSpreadRad: 0,
      pierce: 0,
      knockback: 0,
      maxHeat: 100,
      heatPerShot: 5,
    };
    const ashencrownSpec = makeTidebringerSpec(TIDEBRINGER_BY_ID['tidebringer-ashencrown']!);
    const coldBoreCard = CARD_BY_ID['chassis-cold-bore-chamber']!;

    const measureLaw3ShotDamage = (withColdBore: boolean, startHeat: number): number => {
      const state = createSimState(29604, {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 500,
        turretSpec: detSpec,
        tideProvider: makeSoloTide([
          { spec: ashencrownSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [270] },
        ]),
      });
      if (withColdBore) {
        expect(applyUpgradeCard(state, coldBoreCard.id, [coldBoreCard])).toBe(true);
      }
      stepSim(state, { aimX: 270, aimY: 320, holdFire: false });
      stepSim(state, { aimX: 270, aimY: 320, holdFire: false });

      const boss = state.ashers.find((a) => a.isBoss)!;
      boss.entranceComplete = true;
      boss.x = 270;
      boss.y = 320;
      boss.vx = 0;
      boss.vy = 0;
      boss.speed = 0;
      boss.formIndex = 3; // Phase 3: Law 3 redline_brinkmanship (+50% damage)
      boss.phase1SummonTriggered = true;
      boss.phaseTransitionTicks = 0;
      boss.hp = Math.round(boss.maxHp * 0.25);
      boss.shield = 0;
      boss.pressureCooldownTicks = 9999;
      boss.summonCooldownTicks = 9999;
      boss.summonedInPhaseCount = 99;

      state.turret.heat = startHeat;
      state.turret.overheated = false;
      state.turret.fireCooldown = 0;

      stepSim(state, { aimX: 270, aimY: 320, holdFire: true });
      const proj = state.projectiles[0]!;
      expect(proj).toBeDefined();
      return proj.damage;
    };

    const coldThresh = stateColdThreshold(coldBoreCard);
    const coldMult = stateColdDamageMult(coldBoreCard);

    // 1. Control without #07 at low heat (10%): does NOT qualify for Law 3 (+50%) => base 100
    const noCardLowDmg = measureLaw3ShotDamage(false, 10);
    expect(noCardLowDmg).toBeCloseTo(100, 1);

    // 2. Control without #07 at hot heat (55% >= 50%): DOES qualify for Law 3 (+50%) => 150
    const noCardHotDmg = measureLaw3ShotDamage(false, 55);
    expect(noCardHotDmg).toBeCloseTo(150, 1);

    // 3. With #07 at cold heat (10% <= coldThreshold): qualifies for BOTH cold-bore AND Law 3 (+50%) => 100 * coldMult * 1.5
    const coldBoreColdDmg = measureLaw3ShotDamage(true, Math.min(10, coldThresh));
    expect(coldBoreColdDmg).toBeCloseTo(100 * coldMult * 1.5, 1);

    // 4. With #07 in warm middle zone (e.g. 40%, strictly between coldThreshold and 50%): neither cold-bore nor Law 3 => 100
    const warmHeat = Math.min(44, Math.max(coldThresh + 6, 38));
    const coldBoreWarmDmg = measureLaw3ShotDamage(true, warmHeat);
    expect(coldBoreWarmDmg).toBeCloseTo(100, 1);
  });
});

function stateColdThreshold(card: (typeof CARD_BY_ID)[string]): number {
  const eff = card.ruleHook.effects.find((e) => e.kind === 'cold_bore_burst');
  return eff && eff.kind === 'cold_bore_burst' ? eff.coldThreshold : 28;
}

function stateColdDamageMult(card: (typeof CARD_BY_ID)[string]): number {
  const eff = card.ruleHook.effects.find((e) => e.kind === 'cold_bore_burst');
  return eff && eff.kind === 'cold_bore_burst' ? eff.coldDamageMultiplier : 1.49;
}
