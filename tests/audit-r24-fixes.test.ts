import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import {
  drawTurretAimPreview,
  type GraphicsLike,
  type TurretAimPreviewInput,
} from '../src/render/index.ts';
import {
  TOP_ENGAGE_Y,
  applyUpgradeCard,
  beginTide,
  createSimState,
  hashSimState,
  makeDataAsherSpec,
  stepSim,
  turretDefToCreateSimOptions,
  type Asher,
} from '../src/sim/index.ts';

function makeStaticSpitter(id: number, x: number, y: number): Asher {
  const spec = makeDataAsherSpec('ember-spitter', 1);
  return {
    id,
    kind: 'ember-spitter',
    name: spec.name,
    archetype: spec.archetype,
    x,
    y,
    vx: 0,
    vy: 0,
    radius: spec.radius,
    hp: 500,
    maxHp: 500,
    shield: 0,
    maxShield: 0,
    armor: spec.armor,
    hardness: spec.hardness ?? 0,
    baseHardness: spec.hardness ?? 0,
    speed: spec.speed,
    contactDamage: spec.contactDamage,
    reward: spec.reward,
    isBoss: false,
    formIndex: 0,
    hitFlashMs: 0,
    stopRange: spec.stopRange,
    rangedAttackIntervalTicks: 9999,
    rangedCooldownTicks: 9999,
  };
}

function makeMovingDart(id: number, x: number, y: number): Asher {
  const spec = makeDataAsherSpec('cinder-dart', 1);
  return {
    id,
    kind: 'cinder-dart',
    name: spec.name,
    archetype: spec.archetype,
    x,
    y,
    vx: 0,
    vy: spec.speed,
    radius: spec.radius,
    hp: 500,
    maxHp: 500,
    shield: 0,
    maxShield: 0,
    armor: spec.armor,
    hardness: spec.hardness ?? 0,
    baseHardness: spec.hardness ?? 0,
    speed: spec.speed,
    contactDamage: spec.contactDamage,
    reward: spec.reward,
    isBoss: false,
    formIndex: 0,
    hitFlashMs: 0,
  };
}

function measureMinPairRatio(ashers: readonly Asher[]): number {
  let worst = Number.POSITIVE_INFINITY;
  for (let i = 0; i < ashers.length; i += 1) {
    const a = ashers[i]!;
    if (a.hp <= 0 || a.y + a.radius <= TOP_ENGAGE_Y) {
      continue;
    }
    for (let j = i + 1; j < ashers.length; j += 1) {
      const b = ashers[j]!;
      if (b.hp <= 0 || b.y + b.radius <= TOP_ENGAGE_Y) {
        continue;
      }
      const sumR = a.radius + b.radius;
      if (sumR <= 0) {
        continue;
      }
      const ratio = Math.hypot(a.x - b.x, a.y - b.y) / sumR;
      if (ratio < worst) {
        worst = ratio;
      }
    }
  }
  return worst;
}

class VertexBoundsRecorder implements GraphicsLike {
  readonly triangles: Array<{
    readonly x0: number;
    readonly y0: number;
    readonly x1: number;
    readonly y1: number;
    readonly x2: number;
    readonly y2: number;
  }> = [];

  fillStyle(): this {
    return this;
  }
  lineStyle(): this {
    return this;
  }
  fillRect(x: number, y: number, w: number, h: number): this {
    this.fillTriangle(x, y, x + w, y, x + w, y + h);
    this.fillTriangle(x, y, x + w, y + h, x, y + h);
    return this;
  }
  fillTriangle(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ): this {
    this.triangles.push({ x0, y0, x1, y1, x2, y2 });
    return this;
  }
  beginPath(): this {
    return this;
  }
  moveTo(): this {
    return this;
  }
  lineTo(): this {
    return this;
  }
  strokePath(): this {
    return this;
  }
}

describe('R24 Read-Only 5-Class Audit Fixes (RED -> GREEN)', () => {
  it('[R24-1] guards tookLocalGap to sepPass===0 with throat occupancy check so movers never crush <0.55 sumR', () => {
    // 1. Minimal zero-card deterministic repro (3 spitters + 2 cinder-darts)
    const state = createSimState(42, { maxHp: 5000 });
    state.tideState.pendingSpawns = [];
    state.tideState.totalToSpawn = 5;
    state.tideState.spawnedCount = 5;
    state.ashers = [
      makeStaticSpitter(1, 355, 325),
      makeStaticSpitter(2, 402, 325),
      makeStaticSpitter(3, 430, 325),
      makeMovingDart(4, 383, 314.9),
      makeMovingDart(5, 372.4, 317.1),
    ];

    let worstMinimalRatio = Number.POSITIVE_INFINITY;
    for (let t = 0; t < 60; t += 1) {
      stepSim(state, { aimX: 270, aimY: 300, holdFire: false });
      const ratio = measureMinPairRatio(state.ashers);
      if (ratio < worstMinimalRatio) {
        worstMinimalRatio = ratio;
      }
    }
    expect(worstMinimalRatio).toBeGreaterThanOrEqual(0.55);

    // 2. Full-sim RED->GREEN repros from R24 240-run sweep with active fire
    // (a) T15 seed=99 ashrain (0.3343 -> 0.7960) & T20 seed=2 tidereel fixed-aim
    for (const tc of [
      { startTide: 15, seed: 99, turretId: 'ashrain' as const },
      { startTide: 20, seed: 2, turretId: 'tidereel' as const },
    ]) {
      const sim = createSimState(tc.seed, {
        ...turretDefToCreateSimOptions(TURRET_BY_ID[tc.turretId]),
        startTide: tc.startTide,
        maxHp: 50000,
      });
      let worstRatio = Number.POSITIVE_INFINITY;
      for (let t = 0; t < 1500 && sim.phase === 'combat'; t += 1) {
        stepSim(sim, { aimX: 270, aimY: 300, holdFire: true });
        const ratio = measureMinPairRatio(sim.ashers);
        if (ratio < worstRatio) {
          worstRatio = ratio;
        }
      }
      expect(
        worstRatio,
        `T${tc.startTide} seed=${tc.seed} ${tc.turretId} holdFire=true worstRatio`,
      ).toBeGreaterThanOrEqual(0.55);
    }
    // (b) T15 seed=99 cinderlob lowest-threat aim (0.3596 -> 0.8339)
    {
      const sim = createSimState(99, {
        ...turretDefToCreateSimOptions(TURRET_BY_ID.cinderlob),
        startTide: 15,
        maxHp: 50000,
      });
      let worstRatio = Number.POSITIVE_INFINITY;
      for (let t = 0; t < 1500 && sim.phase === 'combat'; t += 1) {
        let aimX = 270;
        let aimY = 300;
        let bestY = -Infinity;
        for (let k = 0; k < sim.ashers.length; k += 1) {
          const e = sim.ashers[k]!;
          if (e.hp > 0 && e.y + e.radius > TOP_ENGAGE_Y && e.y > bestY) {
            bestY = e.y;
            aimX = e.x;
            aimY = e.y;
          }
        }
        stepSim(sim, { aimX, aimY, holdFire: true });
        const ratio = measureMinPairRatio(sim.ashers);
        if (ratio < worstRatio) {
          worstRatio = ratio;
        }
      }
      expect(worstRatio, 'T15 seed=99 cinderlob lowest-threat worstRatio').toBeGreaterThanOrEqual(
        0.55,
      );
    }
  });

  it('[R24-2] breaks 3-body guardrail + stationary spitter cluster deadlock cleanly without crushing', () => {
    // 1. Minimal zero-card guardrail deadlock repro (3 spitters + 2 cinder-darts)
    const state = createSimState(42, { maxHp: 5000 });
    state.tideState.pendingSpawns = [];
    state.tideState.totalToSpawn = 5;
    state.tideState.spawnedCount = 5;
    const d4 = makeMovingDart(4, 61.0, 303.0);
    const d5 = makeMovingDart(5, 75.0, 307.5);
    state.ashers = [
      makeStaticSpitter(1, 85.9, 325),
      makeStaticSpitter(2, 113.9, 325),
      makeStaticSpitter(3, 141.9, 325),
      d4,
      d5,
    ];

    let worstRatio = Number.POSITIVE_INFINITY;
    for (let t = 0; t < 120; t += 1) {
      stepSim(state, { aimX: 270, aimY: 300, holdFire: false });
      const ratio = measureMinPairRatio(state.ashers);
      if (ratio < worstRatio) {
        worstRatio = ratio;
      }
    }

    expect(worstRatio).toBeGreaterThanOrEqual(0.55);
    expect(d4.y).toBeGreaterThan(340);
    expect(d5.y).toBeGreaterThan(340);

    // 2. Full-sim guards: startTide=15 seed=2 ashrain (previously froze 296t) & seed=99 ashlance (no wall-merge regression)
    const guardCases = [
      { seed: 2, turretId: 'ashrain' as const, maxAllowedStuck: 180 },
      { seed: 99, turretId: 'ashlance' as const, maxAllowedStuck: 100 },
    ];
    for (const gc of guardCases) {
      const sim = createSimState(gc.seed, {
        ...turretDefToCreateSimOptions(TURRET_BY_ID[gc.turretId]),
        startTide: 15,
        maxHp: 50000,
      });
      const stuckTicks = new Map<number, number>();
      const prevY = new Map<number, number>();
      let maxMoverStuck = 0;
      let worstSimRatio = Number.POSITIVE_INFINITY;
      for (let t = 0; t < 1500 && sim.phase === 'combat'; t += 1) {
        stepSim(sim, { aimX: 270, aimY: 300, holdFire: false });
        const ratio = measureMinPairRatio(sim.ashers);
        if (ratio < worstSimRatio) {
          worstSimRatio = ratio;
        }
        for (let i = 0; i < sim.ashers.length; i += 1) {
          const a = sim.ashers[i]!;
          if (a.hp <= 0 || a.isBoss || a.archetype === 'spitter' || a.y + a.radius <= TOP_ENGAGE_Y) {
            continue;
          }
          const py = prevY.get(a.id);
          if (py !== undefined && a.y - py < 0.05) {
            const next = (stuckTicks.get(a.id) ?? 0) + 1;
            stuckTicks.set(a.id, next);
            if (next > maxMoverStuck) {
              maxMoverStuck = next;
            }
          } else {
            stuckTicks.set(a.id, 0);
          }
          prevY.set(a.id, a.y);
        }
      }
      expect(worstSimRatio, `T15 seed=${gc.seed} ${gc.turretId} worstRatio`).toBeGreaterThanOrEqual(0.55);
      expect(maxMoverStuck, `T15 seed=${gc.seed} ${gc.turretId} maxStuck`).toBeLessThan(gc.maxAllowedStuck);
    }
  });

  it('[R24-6] clips all 6 turret aim-preview deliveries strictly inside road guardrails [roadLeft, roadRight]', () => {
    const roadLeft = 50;
    const roadRight = 490;
    const deliveries = [
      'rapid_stream',
      'pierce_slug',
      'breach_scatter',
      'escalating_lance',
      'delayed_mortar',
      'returning_blade',
    ] as const;

    for (const delivery of deliveries) {
      for (const overheated of [false, true]) {
        for (const aimX of [50, 490]) {
          for (const aimY of [74, 400, 760]) {
            const rec = new VertexBoundsRecorder();
            const dx = aimX - 270;
            const dy = aimY - 820;
            const input: TurretAimPreviewInput = {
              delivery,
              turretX: 270,
              turretY: 820,
              aimX,
              aimY,
              aimAngle: Math.atan2(dy, dx),
              roadLeft,
              roadRight,
              topEngageY: 74,
              defenseLineY: 820,
              range: 860,
              optimalRangeMax: 300,
              blastRadius: 72,
              heatRatio: overheated ? 1 : 0.78,
              spreadRad: 0.14,
              heatSpreadRad: 0.1,
              shotsFired: 4,
              inRedline: !overheated,
              overheated,
              flashVisible: true,
              flashIntensity: 1,
              timeMs: 400,
            };
            drawTurretAimPreview(rec, input);
            expect(rec.triangles.length, `${delivery} emits triangles`).toBeGreaterThan(0);
            for (const tri of rec.triangles) {
              for (const x of [tri.x0, tri.x1, tri.x2]) {
                expect(
                  x,
                  `${delivery} oh=${overheated} aim=(${aimX},${aimY}) x=${x}`,
                ).toBeGreaterThanOrEqual(roadLeft - 1e-6);
                expect(
                  x,
                  `${delivery} oh=${overheated} aim=(${aimX},${aimY}) x=${x}`,
                ).toBeLessThanOrEqual(roadRight + 1e-6);
              }
            }
          }
        }
      }
    }
  });

  it('[R24-7a] reuses preallocated recursion-safe shrapnelTargetsScratch without per-kill blastTargets heap allocation', () => {
    const engineSrc = readFileSync('src/sim/engine.ts', 'utf8');
    expect(engineSrc.includes('const blastTargets: Asher[] = [];')).toBe(false);

    // Behavioral chain-shrapnel determinism check (depth 0 -> depth 1 chain kill)
    const runChain = () => {
      const sim = createSimState(77, { maxHp: 500 });
      expect(applyUpgradeCard(sim, 'ballistics-shrapnel-deathburst')).toBe(true);
      beginTide(sim, 1, []);
      sim.tideState.pendingSpawns = [];
      sim.tideState.totalToSpawn = 3;
      sim.tideState.spawnedCount = 3;
      const a = makeMovingDart(10, 270, 560);
      a.hp = 1;
      a.maxHp = 200;
      const b = makeMovingDart(11, 285, 560);
      b.hp = 10;
      b.maxHp = 200;
      const c = makeMovingDart(12, 300, 560);
      c.hp = 10;
      c.maxHp = 200;
      sim.ashers = [a, b, c];
      for (let t = 0; t < 45; t += 1) {
        stepSim(sim, { aimX: 270, aimY: 560, holdFire: true });
      }
      return { kills: sim.kills, hash: hashSimState(sim) };
    };
    const r1 = runChain();
    const r2 = runChain();
    expect(r1.kills).toBe(3);
    expect(r1.hash).toBe(r2.hash);
  });

  it('[Batch-2 P2] refreshes counterSalvoKbScratch.originalY after separateMovingAshers so knockback never pulls movers forward', () => {
    const buildScenario = (withSalvo: boolean) => {
      const sim = createSimState(123, {
        ...turretDefToCreateSimOptions(TURRET_BY_ID.mawbore),
        maxHp: 500,
      });
      if (withSalvo) {
        expect(applyUpgradeCard(sim, 'survival-reactive-counterbarrage')).toBe(true);
        expect(applyUpgradeCard(sim, 'ballistics-ricochet-edge')).toBe(true);
      }
      beginTide(sim, 1, []);
      sim.tideState.pendingSpawns = [];
      sim.tideState.totalToSpawn = 2;
      sim.tideState.spawnedCount = 2;

      // Order [rearMover, frontSpitter] so rearMover advances (582->588) before frontSpitter spits
      // and triggers counter-salvo (ricocheting onto rearMover with stale originalY=588), then
      // separateMovingAshers brakes rearMover back to ~582.
      const rearMover = makeMovingDart(1, 270, 582);
      rearMover.speed = 360;
      rearMover.vy = 360;
      rearMover.kbResist = 0.8;
      const frontSpitter = makeStaticSpitter(2, 270, 602);
      frontSpitter.rangedAttackIntervalTicks = 9999;
      frontSpitter.rangedCooldownTicks = 1;
      frontSpitter.kbResist = 0;
      sim.ashers = [rearMover, frontSpitter];
      stepSim(sim, { aimX: 270, aimY: 300, holdFire: false });
      return rearMover.y;
    };

    const yNoSalvo = buildScenario(false);
    const yWithSalvo = buildScenario(true);
    // Counter-salvo knockback must never pull the mover FURTHER forward than without counter-salvo
    expect(yWithSalvo).toBeLessThanOrEqual(yNoSalvo + 1e-6);
  });

  it('[R24/R25-2] prevents heavy-crowd no-fire overlap spikes (<0.55 sumR) in T15 seed=777, seed=9999, and seed=101', () => {
    const cases: ReadonlyArray<{
      readonly label: string;
      readonly seed: number;
      readonly turretId?: 'ashrain' | 'tidereel';
      readonly maxHp: number;
      readonly enableUpgrades?: boolean;
    }> = [
      { label: 'T15 seed=777 tidereel', seed: 777, turretId: 'tidereel', maxHp: 50000 },
      { label: 'T15 seed=777 ashrain', seed: 777, turretId: 'ashrain', maxHp: 50000 },
      { label: 'T15 seed=9999 ashrain', seed: 9999, turretId: 'ashrain', maxHp: 50000 },
      { label: 'T15 seed=101 default', seed: 101, maxHp: 5000, enableUpgrades: false },
    ];

    for (const tc of cases) {
      const sim = createSimState(tc.seed, {
        ...(tc.turretId ? turretDefToCreateSimOptions(TURRET_BY_ID[tc.turretId]) : {}),
        startTide: 15,
        maxHp: tc.maxHp,
        ...(tc.enableUpgrades !== undefined ? { enableUpgrades: tc.enableUpgrades } : {}),
      });
      const stuckTicks = new Map<number, number>();
      const prevY = new Map<number, number>();
      let maxMoverStuck = 0;
      let worstSimRatio = Number.POSITIVE_INFINITY;

      for (let t = 0; t < 1500 && sim.phase === 'combat'; t += 1) {
        stepSim(sim, { aimX: 270, aimY: 300, holdFire: false });
        const ratio = measureMinPairRatio(sim.ashers);
        if (ratio < worstSimRatio) {
          worstSimRatio = ratio;
        }
        for (let i = 0; i < sim.ashers.length; i += 1) {
          const a = sim.ashers[i]!;
          if (a.hp <= 0 || a.isBoss || a.archetype === 'spitter' || a.y + a.radius <= TOP_ENGAGE_Y) {
            continue;
          }
          const py = prevY.get(a.id);
          if (py !== undefined && a.y - py < 0.05) {
            const next = (stuckTicks.get(a.id) ?? 0) + 1;
            stuckTicks.set(a.id, next);
            if (next > maxMoverStuck) {
              maxMoverStuck = next;
            }
          } else {
            stuckTicks.set(a.id, 0);
          }
          prevY.set(a.id, a.y);
        }
      }

      expect(worstSimRatio, `${tc.label} worstRatio`).toBeGreaterThanOrEqual(0.55);
      expect(maxMoverStuck, `${tc.label} maxStuck`).toBeLessThan(180);
    }
  }, 20_000);

  it('[R25-1] breaks 3-dragger doorway + upper-arc oscillation deadlocks (6-enemy repro & T15 seed=16784) without crushing', () => {
    const makeMovingDragger = (id: number, x: number, y: number): Asher => {
      const spec = makeDataAsherSpec('ash-dragger', 15);
      return {
        id,
        kind: 'ash-dragger',
        name: spec.name,
        archetype: spec.archetype,
        x,
        y,
        vx: 0,
        vy: spec.speed,
        radius: spec.radius,
        hp: 5000,
        maxHp: 5000,
        shield: 0,
        maxShield: 0,
        armor: spec.armor,
        hardness: spec.hardness ?? 0,
        baseHardness: spec.hardness ?? 0,
        speed: spec.speed,
        contactDamage: spec.contactDamage,
        reward: spec.reward,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
      };
    };

    // 1. Minimal 6-enemy deadlock repro (exact R25-1 split-cluster 52.1px gap + merged-cluster 48px gap)
    for (const [label, sp1x, sp2x] of [
      ['exact-52.1px-gap', 358.37, 410.49] as const,
      ['same-cluster-48px-gap', 360.0, 408.0] as const,
    ]) {
      const sim = createSimState(16784, {
        ...turretDefToCreateSimOptions(TURRET_BY_ID.ashrain),
        maxHp: 50000,
        enableUpgrades: false,
      });
      sim.tideState.pendingSpawns = [];
      sim.tideState.totalToSpawn = 6;
      sim.tideState.spawnedCount = 6;
      const d126 = makeMovingDragger(126, 465.76, 307.25);
      const d135 = makeMovingDragger(135, 374.44, 309.90);
      const d149 = makeMovingDragger(149, 396.50, 306.83);
      sim.ashers = [
        makeStaticSpitter(184, sp1x, 325.0),
        makeStaticSpitter(69, sp2x, 325.0),
        makeStaticSpitter(150, 460.42, 325.0),
        d126,
        d135,
        d149,
      ];

      let worstRatio = Number.POSITIVE_INFINITY;
      for (let t = 0; t < 300; t += 1) {
        stepSim(sim, { aimX: 270, aimY: 300, holdFire: false });
        const ratio = measureMinPairRatio(sim.ashers);
        if (ratio < worstRatio) {
          worstRatio = ratio;
        }
      }
      expect(worstRatio, `${label} worstRatio`).toBeGreaterThanOrEqual(0.55);
      expect(d126.y - 307.25, `${label} d126 deltaY`).toBeGreaterThan(40);
      expect(d135.y - 309.90, `${label} d135 deltaY`).toBeGreaterThan(40);
      expect(d149.y - 306.83, `${label} d149 deltaY`).toBeGreaterThan(40);
    }

    // 2. Full-sim T15 seed=16784 no-fire guard (zero permanent deadlock & >= 0.55 sumR)
    const full = createSimState(16784, {
      startTide: 15,
      maxHp: 50000,
      enableUpgrades: false,
    });
    const stuckTicks = new Map<number, number>();
    const prevY = new Map<number, number>();
    let maxMoverStuck = 0;
    let worstRatio = Number.POSITIVE_INFINITY;
    for (let t = 0; t < 1500 && full.phase === 'combat'; t += 1) {
      stepSim(full, { aimX: 270, aimY: 300, holdFire: false });
      const ratio = measureMinPairRatio(full.ashers);
      if (ratio < worstRatio) {
        worstRatio = ratio;
      }
      for (let i = 0; i < full.ashers.length; i += 1) {
        const a = full.ashers[i]!;
        if (a.hp <= 0 || a.isBoss || a.archetype === 'spitter' || a.y + a.radius <= TOP_ENGAGE_Y) {
          continue;
        }
        const py = prevY.get(a.id);
        if (py !== undefined && a.y - py < 0.05) {
          const next = (stuckTicks.get(a.id) ?? 0) + 1;
          stuckTicks.set(a.id, next);
          if (next > maxMoverStuck) {
            maxMoverStuck = next;
          }
        } else {
          stuckTicks.set(a.id, 0);
        }
        prevY.set(a.id, a.y);
      }
    }
    expect(worstRatio, 'T15 seed=16784 worstRatio').toBeGreaterThanOrEqual(0.55);
    expect(maxMoverStuck, 'T15 seed=16784 maxStuck').toBeLessThan(180);
  });
});
