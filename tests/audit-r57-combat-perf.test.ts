import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ROAD_LEFT,
  ROAD_RIGHT,
  TURRET_X,
  createSimState,
  hashSimState,
  makeDataAsherSpec,
  makeWardenSpec,
  spawnAsherFromSpec,
  stepSim,
  type AsherSpec,
  type SimEvent,
  type SimState,
} from '../src/sim/index.ts';

const SIM_ENGINE_SRC_PATH = resolve(process.cwd(), 'src/sim/engine.ts');

function foldHashFnv1a(acc: number, hexHash: string): number {
  let h = acc >>> 0;
  for (let i = 0; i < hexHash.length; i += 1) {
    h ^= hexHash.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

function makeDenseCombatState(
  seed: number,
  tide: number,
  count: number,
  specFactory: (index: number) => AsherSpec,
  cols = 12,
  rowStep = 32,
): SimState {
  const state = createSimState(seed, { totalTides: 20 });
  state.tide = tide;
  state.phase = 'combat';
  state.ashers.length = 0;
  state.tideState.pendingSpawns.length = 0;
  state.tideState.totalToSpawn = count + 10;
  state.tideState.spawnedCount = count;
  const events: SimEvent[] = [];
  const xSpan = ROAD_RIGHT - 28 - (ROAD_LEFT + 28);
  for (let i = 0; i < count; i += 1) {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const x = ROAD_LEFT + 28 + (col / (cols - 1)) * xSpan;
    const y = 170 + row * rowStep;
    spawnAsherFromSpec(state, specFactory(i), x, events, y);
  }
  return state;
}

function pushInstantMortar(
  state: SimState,
  tx: number,
  ty: number,
  blastRadius: number,
  damage: number,
): void {
  const id = state.nextEntityId;
  state.nextEntityId += 1;
  state.projectiles.push({
    id,
    weaponId: 'mortar',
    delivery: 'delayed_mortar',
    x: tx,
    y: ty,
    prevX: tx,
    prevY: ty,
    originX: TURRET_X,
    originY: state.turret.y,
    targetX: tx,
    targetY: ty,
    vx: 0,
    vy: 0,
    radius: 6,
    damage,
    baseDamage: damage,
    isCrit: false,
    pierceLeft: 0,
    piercedCount: 0,
    bouncesLeft: 0,
    bouncedCount: 0,
    hitIds: [],
    lifeTicks: 10,
    fuseTicks: 10,
    fuseRemainingTicks: 1,
    blastRadius,
    knockback: 0,
  });
}

describe('R57 Combat-Loop Performance & Bit-Identical Determinism Audits', () => {
  it('preserves 100% deterministic bit-parity across T20 Ashencrown, Corpse Shrapnel, Armor-Break Salvage, and 60-Splitter chain-deaths', () => {
    const runT20Ashencrown = (): { hash: string; kills: number } => {
      const dragger15 = makeDataAsherSpec('ash-dragger', 1.5);
      const aegis15 = makeDataAsherSpec('slag-aegis', 1.5);
      const s = makeDenseCombatState(101, 20, 190, (i) => (i % 10 === 0 ? aegis15 : dragger15));
      const boss = spawnAsherFromSpec(s, makeWardenSpec(20), TURRET_X, [], 220);
      boss.entranceComplete = true;
      boss.formIndex = 2;
      s.turret.heat = 40;
      for (let t = 0; t < 120; t += 1) {
        stepSim(s, {
          aimX: TURRET_X + Math.sin(t * 0.2) * 140,
          aimY: 320,
          holdFire: t % 3 !== 0,
          throttleTier: ((t % 3) + 1) as 1 | 2 | 3,
        });
      }
      return { hash: hashSimState(s), kills: s.kills };
    };

    const runShrapnel200 = (): { hash: string; kills: number } => {
      const dragger04 = makeDataAsherSpec('ash-dragger', 0.4);
      const s = makeDenseCombatState(202, 12, 200, () => dragger04);
      s.cardMods.corpseShrapnelMaxHpRatio = 1.6;
      s.cardMods.corpseShrapnelRadius = 55;
      s.cardMods.corpseShrapnelArmorShred = 0.25;
      pushInstantMortar(s, TURRET_X, 320, 140, 2000);
      stepSim(s, { aimX: TURRET_X, aimY: 320, holdFire: false });
      return { hash: hashSimState(s), kills: s.kills };
    };

    const runShrapnelChain180 = (): { hash: string; kills: number } => {
      const dragger02 = makeDataAsherSpec('ash-dragger', 0.2);
      const s = makeDenseCombatState(212, 12, 200, () => dragger02, 14, 28);
      s.cardMods.corpseShrapnelMaxHpRatio = 2.0;
      s.cardMods.corpseShrapnelRadius = 110;
      s.cardMods.corpseShrapnelArmorShred = 0.2;
      pushInstantMortar(s, TURRET_X, 340, 80, 2000);
      stepSim(s, { aimX: TURRET_X, aimY: 340, holdFire: false });
      return { hash: hashSimState(s), kills: s.kills };
    };

    const runSalvage200 = (): { hash: string; totalShield: number } => {
      const aegis035 = makeDataAsherSpec('slag-aegis', 0.35);
      const s = makeDenseCombatState(303, 12, 200, () => aegis035);
      s.cardMods.salvagePulseRadius = 60;
      s.cardMods.salvageNearbyShieldStripRatio = 0.45;
      s.cardMods.salvageHullHealOnBreak = 1;
      s.hp = Math.max(1, s.maxHp - 30);
      pushInstantMortar(s, TURRET_X, 340, 180, 140);
      stepSim(s, { aimX: TURRET_X, aimY: 340, holdFire: false });
      const totalShield = s.ashers.reduce((acc, a) => acc + a.shield, 0);
      return { hash: hashSimState(s), totalShield };
    };

    const runSplitter60 = (): { hash: string; kills: number; ashers: number } => {
      const dragger05 = makeDataAsherSpec('ash-dragger', 0.5);
      const husk035 = makeDataAsherSpec('fissure-husk', 0.35);
      const s = makeDenseCombatState(404, 14, 180, (i) => (i % 3 === 0 ? husk035 : dragger05));
      s.cardMods.corpseShrapnelMaxHpRatio = 1.0;
      s.cardMods.corpseShrapnelRadius = 40;
      pushInstantMortar(s, TURRET_X, 340, 220, 3000);
      stepSim(s, { aimX: TURRET_X, aimY: 340, holdFire: false });
      return { hash: hashSimState(s), kills: s.kills, ashers: s.ashers.length };
    };

    const runBurnSplitter60 = (): { hash: string; kills: number; ashers: number } => {
      const dragger05 = makeDataAsherSpec('ash-dragger', 0.5);
      const husk01 = makeDataAsherSpec('fissure-husk', 0.1);
      const s = makeDenseCombatState(
        414,
        14,
        180,
        (i) => (i % 3 === 0 ? husk01 : dragger05),
        14,
        28,
      );
      s.burnZones.push({
        id: 1,
        x: TURRET_X,
        y: 340,
        radius: 240,
        dps: 10_000,
        remainingTicks: 5,
        maxTicks: 5,
      });
      stepSim(s, { aimX: TURRET_X, aimY: 340, holdFire: false });
      return { hash: hashSimState(s), kills: s.kills, ashers: s.ashers.length };
    };

    const a1 = runT20Ashencrown();
    const a2 = runT20Ashencrown();
    expect(a1.hash).toBe(a2.hash);
    expect(a1.kills).toBeGreaterThan(0);

    const b1 = runShrapnel200();
    const b2 = runShrapnel200();
    expect(b1.hash).toBe(b2.hash);
    expect(b1.kills).toBe(115);

    const b21 = runShrapnelChain180();
    const b22 = runShrapnelChain180();
    expect(b21.hash).toBe(b22.hash);
    expect(b21.kills).toBe(164);

    const c1 = runSalvage200();
    const c2 = runSalvage200();
    expect(c1.hash).toBe(c2.hash);

    const d1 = runSplitter60();
    const d2 = runSplitter60();
    expect(d1.hash).toBe(d2.hash);
    expect(d1.kills).toBe(158);
    expect(d1.ashers).toBe(175);

    const d21 = runBurnSplitter60();
    const d22 = runBurnSplitter60();
    expect(d21.hash).toBe(d22.hash);
    expect(d21.kills).toBe(178);
    expect(d21.ashers).toBe(179);
  });

  it('isolates alternating dual SimStates and cleans up all step/grid/split caches across exception paths', () => {
    const buildStateA = (): SimState => {
      const dragger = makeDataAsherSpec('ash-dragger', 0.6);
      const husk = makeDataAsherSpec('fissure-husk', 0.4);
      const s = makeDenseCombatState(701, 20, 120, (i) => (i % 4 === 0 ? husk : dragger));
      const boss = spawnAsherFromSpec(s, makeWardenSpec(20), TURRET_X, [], 220);
      boss.entranceComplete = true;
      boss.formIndex = 2;
      s.cardMods.corpseShrapnelMaxHpRatio = 1.1;
      s.cardMods.corpseShrapnelRadius = 45;
      s.turret.heat = 50;
      return s;
    };

    const buildStateB = (): SimState => {
      const aegis = makeDataAsherSpec('slag-aegis', 0.5);
      const s = makeDenseCombatState(702, 12, 120, () => aegis);
      s.cardMods.salvagePulseRadius = 55;
      s.cardMods.salvageNearbyShieldStripRatio = 0.4;
      s.turret.heat = 50;
      return s;
    };

    // Solo reference runs
    const soloA = buildStateA();
    const soloB = buildStateB();
    let soloAccA = 0x811c9dc5;
    let soloAccB = 0x811c9dc5;
    for (let t = 0; t < 40; t += 1) {
      if (t === 5) {
        pushInstantMortar(soloA, TURRET_X, 300, 150, 2200);
      }
      stepSim(soloA, {
        aimX: TURRET_X + Math.cos(t * 0.3) * 90,
        aimY: 280,
        holdFire: true,
        throttleTier: ((t % 3) + 1) as 1 | 2 | 3,
      });
      soloAccA = foldHashFnv1a(soloAccA, hashSimState(soloA));
    }
    for (let t = 0; t < 40; t += 1) {
      if (t === 5) {
        pushInstantMortar(soloB, TURRET_X, 300, 160, 140);
      }
      stepSim(soloB, {
        aimX: TURRET_X - Math.cos(t * 0.3) * 90,
        aimY: 280,
        holdFire: true,
        throttleTier: (((t + 1) % 3) + 1) as 1 | 2 | 3,
      });
      soloAccB = foldHashFnv1a(soloAccB, hashSimState(soloB));
    }

    // Interleaved alternating runs (A, B, A, B, ...)
    const altA = buildStateA();
    const altB = buildStateB();
    let altAccA = 0x811c9dc5;
    let altAccB = 0x811c9dc5;
    for (let t = 0; t < 40; t += 1) {
      if (t === 5) {
        pushInstantMortar(altA, TURRET_X, 300, 150, 2200);
        pushInstantMortar(altB, TURRET_X, 300, 160, 140);
      }
      stepSim(altA, {
        aimX: TURRET_X + Math.cos(t * 0.3) * 90,
        aimY: 280,
        holdFire: true,
        throttleTier: ((t % 3) + 1) as 1 | 2 | 3,
      });
      altAccA = foldHashFnv1a(altAccA, hashSimState(altA));

      stepSim(altB, {
        aimX: TURRET_X - Math.cos(t * 0.3) * 90,
        aimY: 280,
        holdFire: true,
        throttleTier: (((t + 1) % 3) + 1) as 1 | 2 | 3,
      });
      altAccB = foldHashFnv1a(altAccB, hashSimState(altB));
    }

    expect(altAccA).toBe(soloAccA);
    expect(hashSimState(altA)).toBe(hashSimState(soloA));
    expect(altAccB).toBe(soloAccB);
    expect(hashSimState(altB)).toBe(hashSimState(soloB));

    // Exception safety: force an exception mid-stepSim via throwing tideProviderOverride on a boss state
    // transitioning out of intermission, then run stateB and confirm zero cache leakage.
    const crashState = createSimState(703, { totalTides: 20 });
    crashState.tide = 1;
    crashState.phase = 'intermission';
    crashState.ashers.length = 0;
    crashState.tideState.pendingSpawns.length = 0;
    crashState.tideState.intermissionTicksLeft = 1;
    const throwingBoss = spawnAsherFromSpec(crashState, makeWardenSpec(20), TURRET_X, [], 220);
    throwingBoss.entranceComplete = true;
    throwingBoss.formIndex = 2;
    const throwingProvider = (): never => {
      throw new Error('injected-r57-provider-failure');
    };
    expect(() =>
      stepSim(crashState, { aimX: TURRET_X, aimY: 300, holdFire: false }, throwingProvider),
    ).toThrow('injected-r57-provider-failure');

    const postCrashB = buildStateB();
    let postCrashAccB = 0x811c9dc5;
    for (let t = 0; t < 40; t += 1) {
      if (t === 5) {
        pushInstantMortar(postCrashB, TURRET_X, 300, 160, 140);
      }
      stepSim(postCrashB, {
        aimX: TURRET_X - Math.cos(t * 0.3) * 90,
        aimY: 280,
        holdFire: true,
        throttleTier: (((t + 1) % 3) + 1) as 1 | 2 | 3,
      });
      postCrashAccB = foldHashFnv1a(postCrashAccB, hashSimState(postCrashB));
    }
    expect(postCrashAccB).toBe(soloAccB);
    expect(hashSimState(postCrashB)).toBe(hashSimState(soloB));
  });

  it('invalidates cached Tidebringer rule overrides immediately on mid-tick Boss phase transition and mid-tick Boss death', () => {
    // 1. Mid-tick Phase 1 (thermal_suppression) -> Phase 2 (swarm_tempo_surge):
    //    Mortar triggers P1->P2 in stepProjectilesAndDamage; non-boss movement in stepAshersAndBreaches
    //    of the VERY SAME TICK must observe Phase 2's enemySpeedMultiplier > 1.
    const dragger = makeDataAsherSpec('ash-dragger', 2.0);
    const phaseState = makeDenseCombatState(801, 20, 1, () => dragger);
    const runner = phaseState.ashers[0]!;
    runner.x = ROAD_LEFT + 40;
    runner.y = 420;
    const boss = spawnAsherFromSpec(phaseState, makeWardenSpec(20), TURRET_X, [], 220);
    boss.entranceComplete = true;
    boss.formIndex = 1;
    boss.shield = 0;
    boss.hp = Math.floor(boss.maxHp * 0.72);
    const runnerStartY = runner.y;
    const baseStepY = runner.speed / 60;

    pushInstantMortar(phaseState, boss.x, boss.y, 40, boss.maxHp * 0.5);
    const phaseEvents = stepSim(phaseState, { aimX: TURRET_X, aimY: 220, holdFire: false });
    expect(phaseEvents.some((e) => e.type === 'boss_phase_change' && e.toForm === 2)).toBe(true);
    expect(boss.formIndex).toBe(2);
    expect(runner.y - runnerStartY).toBeCloseTo(baseStepY * 1.15, 6);
    expect(runner.y - runnerStartY).toBeGreaterThan(baseStepY * 1.1);

    // 2. Mid-tick Boss death in stepBurnZones (before stepTurret cooling & stepAshersAndBreaches):
    const deathState = createSimState(802, { totalTides: 20 });
    deathState.tide = 20;
    deathState.phase = 'combat';
    deathState.ashers.length = 0;
    deathState.tideState.pendingSpawns.length = 0;
    deathState.tideState.totalToSpawn = 5;
    deathState.tideState.spawnedCount = 2;
    const dyingBoss = spawnAsherFromSpec(deathState, makeWardenSpec(20), TURRET_X, [], 240);
    dyingBoss.entranceComplete = true;
    dyingBoss.formIndex = 3;
    dyingBoss.shield = 0;
    dyingBoss.hp = 1;

    const noBossRef = createSimState(802, { totalTides: 20 });
    noBossRef.tide = 20;
    noBossRef.phase = 'combat';
    noBossRef.ashers.length = 0;
    noBossRef.tideState.pendingSpawns.length = 0;
    noBossRef.tideState.totalToSpawn = 5;
    noBossRef.tideState.spawnedCount = 2;
    const refRunner = spawnAsherFromSpec(noBossRef, dragger, ROAD_LEFT + 40, [], 420);
    const deathRunner = spawnAsherFromSpec(deathState, dragger, ROAD_LEFT + 40, [], 420);
    deathState.burnZones.push({
      id: 99,
      x: dyingBoss.x,
      y: dyingBoss.y,
      radius: 80,
      dps: 100_000,
      remainingTicks: 3,
      maxTicks: 3,
    });
    deathState.turret.heat = 50;
    noBossRef.turret.heat = 50;
    const deathEvents = stepSim(deathState, { aimX: TURRET_X, aimY: 300, holdFire: false });
    stepSim(noBossRef, { aimX: TURRET_X, aimY: 300, holdFire: false });
    expect(deathEvents.some((e) => e.type === 'kill' && e.isBoss)).toBe(true);
    expect(deathRunner.hp).toBe(0);
    expect(refRunner.hp).toBeGreaterThan(0);

    // 3. Mid-tick P1->P2 in stepBurnZones (BEFORE stepTurret cooling AND BEFORE stepAshersAndBreaches):
    //    Turret cooling in stepTurret must NOT apply P1 thermal_suppression, AND runner must move at P2 speed.
    const burnPhaseState = createSimState(803, { totalTides: 20 });
    burnPhaseState.tide = 20;
    burnPhaseState.phase = 'combat';
    burnPhaseState.ashers.length = 0;
    burnPhaseState.tideState.pendingSpawns.length = 0;
    burnPhaseState.tideState.totalToSpawn = 10;
    burnPhaseState.tideState.spawnedCount = 3;
    const boss1 = spawnAsherFromSpec(burnPhaseState, makeWardenSpec(20), ROAD_LEFT + 70, [], 220);
    boss1.entranceComplete = true;
    boss1.formIndex = 1;
    boss1.shield = 0;
    boss1.hp = 1;
    const r2 = spawnAsherFromSpec(burnPhaseState, dragger, ROAD_RIGHT - 50, [], 420);
    const r2StartY = r2.y;
    burnPhaseState.burnZones.push({
      id: 100,
      x: boss1.x,
      y: boss1.y,
      radius: 60,
      dps: 100_000,
      remainingTicks: 2,
      maxTicks: 2,
    });
    burnPhaseState.turret.heat = 50;
    stepSim(burnPhaseState, { aimX: TURRET_X, aimY: 300, holdFire: false });
    expect(boss1.formIndex).toBe(2);
    expect(burnPhaseState.turret.heat).toBeCloseTo(noBossRef.turret.heat, 8);
    expect(r2.y - r2StartY).toBeCloseTo(baseStepY * 1.15, 6);
    expect(r2.y - r2StartY).toBeGreaterThan(baseStepY * 1.1);
  });

  it('handles Armor-Break Salvage with shielded Boss charge-interrupt mid-pulse displacement and splitter max-radius Boss death rescan deterministically', () => {
    const buildSalvageBossScenario = (): SimState => {
      const aegis = makeDataAsherSpec('slag-aegis', 0.4);
      const husk = makeDataAsherSpec('fissure-husk', 0.25);
      const s = makeDenseCombatState(901, 20, 60, (i) => (i % 5 === 0 ? husk : aegis), 10, 30);
      const boss = spawnAsherFromSpec(s, makeWardenSpec(10), TURRET_X, [], 280);
      boss.entranceComplete = true;
      boss.shield = 60;
      boss.maxShield = 120;
      boss.telegraphKind = 'lunge_surge';
      boss.telegraphTicksLeft = 40;
      boss.telegraphTotalTicks = 60;
      boss.telegraphDamageTaken = 0;
      boss.telegraphShieldDamageTaken = 0;
      boss.chargeInterruptThresholdRatio = 0.05;
      boss.chargeInterruptPushbackPx = 64;
      for (let k = 0; k < 20; k += 1) {
        spawnAsherFromSpec(
          s,
          aegis,
          ROAD_LEFT + 40 + (k % 10) * 36,
          [],
          250 + Math.floor(k / 10) * 32,
        );
      }
      s.cardMods.salvagePulseRadius = 95;
      s.cardMods.salvageNearbyShieldStripRatio = 0.6;
      s.cardMods.corpseShrapnelMaxHpRatio = 0.8;
      s.cardMods.corpseShrapnelRadius = 50;
      pushInstantMortar(s, TURRET_X - 45, 285, 130, 180);
      pushInstantMortar(s, TURRET_X + 45, 340, 130, 800);
      return s;
    };

    const run1 = buildSalvageBossScenario();
    const run2 = buildSalvageBossScenario();
    let sawChargeInterrupt = false;
    for (let t = 0; t < 15; t += 1) {
      const ev1 = stepSim(run1, { aimX: TURRET_X, aimY: 280, holdFire: true });
      stepSim(run2, { aimX: TURRET_X, aimY: 280, holdFire: true });
      if (
        ev1.some(
          (e) =>
            e.type === 'boss_ability' &&
            e.abilityKind === 'charge_interrupt' &&
            e.phase === 'trigger',
        )
      ) {
        sawChargeInterrupt = true;
      }
    }
    expect(sawChargeInterrupt).toBe(true);
    expect(hashSimState(run1)).toBe(hashSimState(run2));
    expect(run1.kills).toBeGreaterThan(0);
  });

  it('keeps 60-splitter multi-kill ticks fast (avg < 3.0ms) and eliminates raw per-tick getActiveTidebringerRuleOverride scans in engine.ts', () => {
    const dragger = makeDataAsherSpec('ash-dragger', 0.5);
    const husk = makeDataAsherSpec('fissure-husk', 0.35);

    const runSplitterTick = (): { ms: number; hash: string } => {
      const s = makeDenseCombatState(404, 14, 180, (i) => (i % 3 === 0 ? husk : dragger));
      s.cardMods.corpseShrapnelMaxHpRatio = 1.0;
      s.cardMods.corpseShrapnelRadius = 40;
      pushInstantMortar(s, TURRET_X, 340, 220, 3000);
      const t0 = performance.now();
      stepSim(s, { aimX: TURRET_X, aimY: 340, holdFire: false });
      const ms = performance.now() - t0;
      return { ms, hash: hashSimState(s) };
    };

    const expectedHash = runSplitterTick().hash;
    for (let w = 0; w < 6; w += 1) {
      expect(runSplitterTick().hash).toBe(expectedHash);
    }

    let sumMs = 0;
    const iters = 15;
    for (let i = 0; i < iters; i += 1) {
      const res = runSplitterTick();
      expect(res.hash).toBe(expectedHash);
      sumMs += res.ms;
    }
    const avgMs = sumMs / iters;
    expect(avgMs).toBeLessThan(3.0);

    const engineSrc = readFileSync(SIM_ENGINE_SRC_PATH, 'utf8');
    const rawCalls = engineSrc.match(/getActiveTidebringerRuleOverride\(/g) ?? [];
    expect(rawCalls.length).toBe(1);
    expect(engineSrc).toContain('resolveActiveTidebringerRuleOverride(state)');
    // P2 invariant: placementGridActive is strictly owned by beginPlacementGridBatch/endPlacementGridBatch
    const placementGridTrueWrites = engineSrc.match(/placementGridActive\s*=\s*true/g) ?? [];
    expect(placementGridTrueWrites.length).toBe(1);
  });

  const buildDisplacedSalvageState = (triggerMode: 'mortar' | 'burn'): SimState => {
    const state = createSimState(957, { totalTides: 20 });
    state.tide = 10;
    state.phase = 'combat';
    state.ashers.length = 0;
    state.tideState.pendingSpawns.length = 0;
    state.tideState.totalToSpawn = 20;
    state.tideState.spawnedCount = 6;

    const aegisSpec = makeDataAsherSpec('slag-aegis', 1.0);
    const bossSpec = makeWardenSpec(10);

    // ashers[0]: surviving sourceAsher directly 80px above the Boss
    const sourceAsher = spawnAsherFromSpec(state, aegisSpec, 270, [], 260);
    sourceAsher.hp = 500;
    sourceAsher.maxHp = 500;
    sourceAsher.shield = 10;
    sourceAsher.maxShield = 100;

    // ashers[1]: shielded Tide 10 Boss that pushes back 80px onto (270, 260) on charge_interrupt
    const boss = spawnAsherFromSpec(state, bossSpec, 270, [], 340);
    boss.entranceComplete = true;
    boss.shield = Math.max(400, boss.maxHp);
    boss.maxShield = boss.shield;
    boss.telegraphKind = 'lunge_surge';
    boss.telegraphTicksLeft = 40;
    boss.telegraphTotalTicks = 60;
    boss.telegraphDamageTaken = 0;
    boss.telegraphShieldDamageTaken = 0;
    boss.chargeInterruptThresholdRatio = 0.05;
    boss.chargeInterruptPushbackPx = 80;

    // Shielded bystanders:
    // ashers[2] at (340, 260) near old pos (270, 260): within old pulse reach (70 <= 95), outside displaced reach (~130 > 95)
    // ashers[3] & ashers[4] block right flank so sourceAsher displaces leftward to ~x=208
    // ashers[5] at (120, 260) near displaced pos: outside old reach (150 > 95), inside displaced reach (~88 <= 95)
    const bystanderCoords: ReadonlyArray<readonly [number, number]> = [
      [340, 260],
      [380, 260],
      [420, 260],
      [120, 260],
    ];
    for (const [bx, by] of bystanderCoords) {
      const b = spawnAsherFromSpec(state, aegisSpec, bx, [], by);
      b.hp = 500;
      b.maxHp = 500;
      b.shield = 100;
      b.maxShield = 100;
    }

    state.cardMods.salvagePulseRadius = 100;
    state.cardMods.salvageNearbyShieldStripRatio = 0.5;

    if (triggerMode === 'mortar') {
      pushInstantMortar(state, 270, 260, 1, 200);
    } else {
      state.burnZones.push({
        id: 501,
        x: 270,
        y: 260,
        radius: 1,
        dps: 12_000,
        remainingTicks: 2,
        maxTicks: 2,
      });
    }
    return state;
  };

  it('uses live sourceAsher.x/y in triggerArmorBreakSalvage after mid-pulse Boss charge_interrupt displacement on projectile-grid fast path (mortar)', () => {
    const s1 = buildDisplacedSalvageState('mortar');
    const s2 = buildDisplacedSalvageState('mortar');
    const ev1 = stepSim(s1, { aimX: TURRET_X, aimY: 260, holdFire: false });
    stepSim(s2, { aimX: TURRET_X, aimY: 260, holdFire: false });

    expect(
      ev1.some(
        (e) =>
          e.type === 'boss_ability' &&
          e.abilityKind === 'charge_interrupt' &&
          e.phase === 'trigger',
      ),
    ).toBe(true);
    expect(s1.ashers[0]!.hp).toBeGreaterThan(0);
    expect(s1.ashers[0]!.shield).toBe(0);
    expect(s1.ashers[0]!.x).toBeLessThan(215);

    // Bystander near old sourceAsher pos stays unstripped (100); bystander near displaced pos gets stripped (50)
    expect(s1.ashers[2]!.shield).toBe(100);
    expect(s1.ashers[5]!.shield).toBe(50);

    // 100% twin-run determinism
    expect(hashSimState(s1)).toBe(hashSimState(s2));
  });

  it('uses live sourceAsher.x/y in triggerArmorBreakSalvage after mid-pulse Boss charge_interrupt displacement on linear fallback path (burn zone)', () => {
    const s1 = buildDisplacedSalvageState('burn');
    const s2 = buildDisplacedSalvageState('burn');
    const ev1 = stepSim(s1, { aimX: TURRET_X, aimY: 260, holdFire: false });
    stepSim(s2, { aimX: TURRET_X, aimY: 260, holdFire: false });

    expect(
      ev1.some(
        (e) =>
          e.type === 'boss_ability' &&
          e.abilityKind === 'charge_interrupt' &&
          e.phase === 'trigger',
      ),
    ).toBe(true);
    expect(s1.ashers[0]!.hp).toBeGreaterThan(0);
    expect(s1.ashers[0]!.shield).toBe(0);
    expect(s1.ashers[0]!.x).toBeLessThan(215);

    // Bystander near old sourceAsher pos stays unstripped (100); bystander near displaced pos gets stripped (50)
    expect(s1.ashers[2]!.shield).toBe(100);
    expect(s1.ashers[5]!.shield).toBe(50);

    // 100% twin-run determinism
    expect(hashSimState(s1)).toBe(hashSimState(s2));
  });
});
