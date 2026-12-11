import { describe, expect, it } from 'vitest';
import { CARD_BY_ID } from '../src/data/cards.ts';
import { TIDEBRINGER_BY_ID } from '../src/data/tidebringers.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import type { UpgradeCardDef } from '../src/data/types.ts';
import {
  ALL_IMPLEMENTED_UPGRADE_CARDS,
  DEFAULT_ASHER_SPEC,
  TURRET_X,
  applyUpgradeCard,
  createSimState,
  hashSimState,
  makeTidebringerSpec,
  stepSim,
  turretDefToCreateSimOptions,
  type Asher,
  type HitEvent,
  type Projectile,
  type SimEvent,
  type SimState,
  type TideConfig,
} from '../src/sim/index.ts';

const BLADE_MAX_FLANK_ARC = 24;

const emptyTideProvider = (tide: number): TideConfig => ({
  tide,
  name: `R20B4第${tide}潮`,
  isBossTide: false,
  intermissionTicks: 0,
  groups: [
    {
      spec: { ...DEFAULT_ASHER_SPEC, maxHp: 1000, speed: 0 },
      count: 0,
      spawnIntervalTicks: 10,
      startDelayTicks: 0,
      laneX: [TURRET_X],
    },
  ],
});

function makeStaticAsher(overrides: Partial<Asher> & { readonly id: number }): Asher {
  return {
    kind: 'ash-dragger',
    name: '痂灰蠕者',
    archetype: 'crawler',
    x: TURRET_X,
    y: 520,
    vx: 0,
    vy: 0,
    radius: 14,
    hp: 2000,
    maxHp: 2000,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0,
    speed: 0,
    contactDamage: 10,
    reward: 10,
    isBoss: false,
    formIndex: 0,
    hitFlashMs: 0,
    kbResist: 0,
    ...overrides,
  };
}

function makeUnrestrictedCard(cardId: keyof typeof CARD_BY_ID): UpgradeCardDef {
  const base = CARD_BY_ID[cardId]!;
  return {
    ...base,
    draftPolicy: {
      ...base.draftPolicy,
      excludedTurrets: undefined,
    },
  };
}

function createTidereelSim(
  seed: number,
  options: {
    readonly applyRicochet?: boolean;
    readonly applySplit?: boolean;
    readonly applyVacuumSlipstream?: boolean;
  } = {},
): SimState {
  const tidereelOpts = turretDefToCreateSimOptions(TURRET_BY_ID.tidereel);
  const state = createSimState(seed, {
    ...tidereelOpts,
    turretSpec: {
      ...tidereelOpts.turretSpec,
      spreadRad: 0,
      heatSpreadRad: 0,
      critChance: 0,
    },
    maxHp: 5000,
    enableUpgrades: false,
    includeExpansionCards: true,
    tideProvider: emptyTideProvider,
  });
  state.tide = 3;
  state.tideState.totalToSpawn = 999;
  state.tideState.pendingSpawns = [
    {
      spawnAtTick: 999_999,
      spec: { ...DEFAULT_ASHER_SPEC, maxHp: 100, speed: 0 },
      laneX: TURRET_X,
    },
  ];

  const customPool = [
    ...ALL_IMPLEMENTED_UPGRADE_CARDS.filter(
      (c) => c.id !== 'ballistics-ricochet-edge' && c.id !== 'ballistics-trifurcate-prism',
    ),
    makeUnrestrictedCard('ballistics-ricochet-edge'),
    makeUnrestrictedCard('ballistics-trifurcate-prism'),
  ];

  if (options.applyRicochet !== false) {
    expect(applyUpgradeCard(state, 'ballistics-ricochet-edge', customPool)).toBe(true);
  }
  if (options.applySplit === true) {
    expect(applyUpgradeCard(state, 'ballistics-trifurcate-prism', customPool)).toBe(true);
  }
  if (options.applyVacuumSlipstream === true) {
    expect(applyUpgradeCard(state, 'ballistics-vacuum-slipstream', customPool)).toBe(true);
  }
  return state;
}

function computeReturnMidpoint(state: SimState, blade: Projectile): { readonly x: number; readonly y: number } {
  const sx = blade.returnStartX ?? blade.targetX ?? blade.x;
  const sy = blade.returnStartY ?? blade.targetY ?? blade.y;
  const ex = state.turret.x;
  const ey = state.turret.y;
  const chordX = ex - sx;
  const chordY = ey - sy;
  const chordLen = Math.hypot(chordX, chordY);
  const perpX = chordLen > 1e-6 ? -chordY / chordLen : 1;
  const perpY = chordLen > 1e-6 ? chordX / chordLen : 0;
  const flankSign = blade.returnFlankSign === -1 ? -1 : 1;
  const blastR = blade.blastRadius ?? 0;
  const peakArc = flankSign * Math.min(blastR * 0.85, BLADE_MAX_FLANK_ARC);
  // progress = 0.5 => arcScale = 4 * 0.5 * 0.5 = 1
  return {
    x: sx + chordX * 0.5 + perpX * peakArc,
    y: sy + chordY * 0.5 + perpY * peakArc,
  };
}

interface RicochetRunResult {
  readonly parentKnockback: number | undefined;
  readonly childKnockback: number | undefined;
  readonly childSpawned: boolean;
  readonly targetBHit: boolean;
  readonly targetBInitialY: number;
  readonly targetBFinalY: number;
  readonly targetBDisplacement: number;
  readonly targetBFinalHp: number;
  readonly finalHash: string;
  readonly eventTypes: readonly SimEvent['type'][];
}

function runOutboundRicochetScenario(seed: number): RicochetRunResult {
  const state = createTidereelSim(seed, { applyRicochet: true });
  const targetA = makeStaticAsher({ id: 9001, x: TURRET_X, y: 560 });
  const targetB = makeStaticAsher({ id: 9002, x: TURRET_X + 55, y: 560 });
  state.ashers.push(targetA, targetB);
  const targetBInitialY = targetB.y;

  let parentKnockback: number | undefined;
  let childKnockback: number | undefined;
  let childSpawned = false;
  let targetBHit = false;
  const eventTypes: SimEvent['type'][] = [];

  for (let t = 0; t < 60; t += 1) {
    const events = stepSim(state, {
      aimX: TURRET_X,
      aimY: 300,
      holdFire: t === 0,
      throttleTier: 1,
    });
    for (const ev of events) {
      eventTypes.push(ev.type);
      if (ev.type === 'hit') {
        const hit = ev as HitEvent;
        if (hit.targetId === targetB.id) {
          targetBHit = true;
        }
      }
    }
    if (parentKnockback === undefined) {
      const parentBlade = state.projectiles.find((p) => p.delivery === 'returning_blade');
      if (parentBlade !== undefined) {
        parentKnockback = parentBlade.knockback;
      }
    }
    if (!childSpawned) {
      const child = state.projectiles.find((p) => p.isRicochetShot === true && p.bouncedCount === 1);
      if (child !== undefined) {
        childSpawned = true;
        childKnockback = child.knockback;
      }
    }
    if (targetBHit) {
      break;
    }
  }

  return {
    parentKnockback,
    childKnockback,
    childSpawned,
    targetBHit,
    targetBInitialY,
    targetBFinalY: targetB.y,
    targetBDisplacement: targetBInitialY - targetB.y,
    targetBFinalHp: targetB.hp,
    finalHash: hashSimState(state),
    eventTypes,
  };
}

function runReturnLegRicochetScenario(
  seed: number,
  options: {
    readonly applySplit?: boolean;
    readonly applyVacuumSlipstream?: boolean;
    readonly makeTargetB?: (midX: number, midY: number) => Asher;
  } = {},
): RicochetRunResult {
  const state = createTidereelSim(seed, {
    applyRicochet: true,
    applySplit: options.applySplit,
    applyVacuumSlipstream: options.applyVacuumSlipstream,
  });

  let parentKnockback: number | undefined;
  let returnBlade: Projectile | undefined;
  const eventTypes: SimEvent['type'][] = [];

  // Phase 1: fire into empty lane so outbound + hover never spend bouncesLeft, wait until return phase
  for (let t = 0; t < 120; t += 1) {
    const events = stepSim(state, {
      aimX: TURRET_X,
      aimY: 300,
      holdFire: t === 0,
      throttleTier: 1,
    });
    for (const ev of events) {
      eventTypes.push(ev.type);
    }
    if (parentKnockback === undefined) {
      const firstBlade = state.projectiles.find((p) => p.delivery === 'returning_blade');
      if (firstBlade !== undefined) {
        parentKnockback = firstBlade.knockback;
      }
    }
    const returning = state.projectiles.find(
      (p) => p.delivery === 'returning_blade' && p.bladePhase === 'return',
    );
    if (returning !== undefined) {
      returnBlade = returning;
      break;
    }
  }

  expect(returnBlade, 'returning_blade must reach return phase with bounce intact').toBeDefined();
  expect(returnBlade!.bouncesLeft).toBe(1);

  // If split_projectile spawned multiple blades, isolate the tracked return blade to keep targetB hit clean
  if (state.projectiles.length > 1) {
    state.projectiles = [returnBlade!];
  }

  const mid = computeReturnMidpoint(state, returnBlade!);
  const targetA = makeStaticAsher({ id: 9101, x: mid.x, y: mid.y });
  const targetB =
    options.makeTargetB !== undefined
      ? options.makeTargetB(mid.x, mid.y)
      : makeStaticAsher({ id: 9102, x: mid.x + 55, y: mid.y });
  const targetBInitialY = targetB.y;
  state.ashers.push(targetA, targetB);

  let childKnockback: number | undefined;
  let childSpawned = false;
  let targetBHit = false;

  // Phase 2: step through return leg until return-leg ricochet spawns and hits targetB
  for (let t = 0; t < 90; t += 1) {
    const events = stepSim(state, {
      aimX: TURRET_X,
      aimY: 300,
      holdFire: false,
      throttleTier: 1,
    });
    for (const ev of events) {
      eventTypes.push(ev.type);
      if (ev.type === 'hit') {
        const hit = ev as HitEvent;
        if (hit.targetId === targetB.id) {
          targetBHit = true;
        }
      }
    }
    if (!childSpawned) {
      const child = state.projectiles.find((p) => p.isRicochetShot === true && p.bouncedCount === 1);
      if (child !== undefined) {
        childSpawned = true;
        childKnockback = child.knockback;
      }
    }
    if (targetBHit) {
      break;
    }
  }

  return {
    parentKnockback,
    childKnockback,
    childSpawned,
    targetBHit,
    targetBInitialY,
    targetBFinalY: targetB.y,
    targetBDisplacement: targetBInitialY - targetB.y,
    targetBFinalHp: targetB.hp,
    finalHash: hashSimState(state),
    eventTypes,
  };
}

describe('[R20-B4] returning_blade return-leg ricochet knockback parity', () => {
  it('forwards parent knockback on return-leg ricochet childProj and displaces hit target identically to outbound ricochet', () => {
    const expectedKb = TURRET_BY_ID.tidereel.stats.knockback;
    expect(expectedKb).toBe(11);

    const outbound = runOutboundRicochetScenario(20260401);
    expect(outbound.parentKnockback).toBeCloseTo(expectedKb, 6);
    expect(outbound.childSpawned).toBe(true);
    expect(outbound.childKnockback).toBeCloseTo(expectedKb, 6);
    expect(outbound.targetBHit).toBe(true);
    expect(outbound.targetBDisplacement).toBeCloseTo(expectedKb, 5);

    const ret = runReturnLegRicochetScenario(20260402);
    expect(ret.parentKnockback).toBeCloseTo(expectedKb, 6);
    expect(ret.childSpawned).toBe(true);
    expect(ret.childKnockback).toBeCloseTo(outbound.childKnockback!, 6);
    expect(ret.targetBHit).toBe(true);
    expect(ret.targetBDisplacement).toBeCloseTo(outbound.targetBDisplacement, 5);
  });

  it('preserves split_projectile knockback scaling on return-leg ricochet childProj', () => {
    const splitMult = 0.42;
    const expectedSplitKb = TURRET_BY_ID.tidereel.stats.knockback * splitMult;

    const ret = runReturnLegRicochetScenario(20260403, { applySplit: true });
    expect(ret.parentKnockback).toBeCloseTo(expectedSplitKb, 6);
    expect(ret.childSpawned).toBe(true);
    expect(ret.childKnockback).toBeCloseTo(expectedSplitKb, 6);
    expect(ret.targetBHit).toBe(true);
    expect(ret.targetBDisplacement).toBeCloseTo(expectedSplitKb, 5);
  });

  it('respects #30 Vacuum Slipstream knockbackMultiplier === 0 on return-leg ricochet childProj', () => {
    const ret = runReturnLegRicochetScenario(20260404, { applyVacuumSlipstream: true });
    expect(ret.parentKnockback).toBe(0);
    expect(ret.childSpawned).toBe(true);
    expect(ret.childKnockback).toBeUndefined();
    expect(ret.targetBHit).toBe(true);
    expect(ret.targetBDisplacement).toBe(0);
    expect(ret.targetBFinalY).toBe(ret.targetBInitialY);
  });

  it('respects Boss knockback immunity (kbResist === 1) and natural Boss kbResist attenuation on return-leg ricochet', () => {
    const ironspineDef = TIDEBRINGER_BY_ID['tidebringer-ironspine']!;
    const bossSpec = makeTidebringerSpec(ironspineDef, 1);
    const expectedKb = TURRET_BY_ID.tidereel.stats.knockback;

    // 1. Full Boss knockback immunity (kbResist === 1)
    const immuneRun = runReturnLegRicochetScenario(20260405, {
      makeTargetB: (midX, midY) =>
        makeStaticAsher({
          id: 9201,
          kind: bossSpec.id,
          name: bossSpec.name,
          archetype: bossSpec.archetype,
          x: midX + 55,
          y: midY,
          radius: 20,
          hp: 5000,
          maxHp: 5000,
          isBoss: true,
          entranceComplete: true,
          kbResist: 1,
        }),
    });
    expect(immuneRun.childSpawned).toBe(true);
    expect(immuneRun.childKnockback).toBeCloseTo(expectedKb, 6);
    expect(immuneRun.targetBHit).toBe(true);
    expect(immuneRun.targetBFinalHp).toBeLessThan(5000);
    expect(immuneRun.targetBDisplacement).toBe(0);
    expect(immuneRun.targetBFinalY).toBe(immuneRun.targetBInitialY);

    // 2. Natural Boss kbResist attenuation (phase 1 ironspine knockbackResist = 0.85)
    const naturalResist = bossSpec.kbResist ?? 0.85;
    expect(naturalResist).toBeCloseTo(0.85, 6);
    const resistedRun = runReturnLegRicochetScenario(20260406, {
      makeTargetB: (midX, midY) =>
        makeStaticAsher({
          id: 9202,
          kind: bossSpec.id,
          name: bossSpec.name,
          archetype: bossSpec.archetype,
          x: midX + 55,
          y: midY,
          radius: 20,
          hp: 5000,
          maxHp: 5000,
          isBoss: true,
          tidebringerId: ironspineDef.id,
          entranceComplete: true,
          kbResist: naturalResist,
        }),
    });
    expect(resistedRun.childSpawned).toBe(true);
    expect(resistedRun.childKnockback).toBeCloseTo(expectedKb, 6);
    expect(resistedRun.targetBHit).toBe(true);
    expect(resistedRun.targetBDisplacement).toBeCloseTo(expectedKb * (1 - naturalResist), 5);
  });

  it('maintains bit-identical twin-run hashSimState determinism for return-leg ricochet knockback', () => {
    const runA = runReturnLegRicochetScenario(20260407);
    const runB = runReturnLegRicochetScenario(20260407);

    expect(runA.childSpawned).toBe(true);
    expect(runA.targetBHit).toBe(true);
    expect(runA.childKnockback).toBeCloseTo(TURRET_BY_ID.tidereel.stats.knockback, 6);
    expect(runA.finalHash).toBe(runB.finalHash);
    expect(runA.childKnockback).toBe(runB.childKnockback);
    expect(runA.targetBDisplacement).toBe(runB.targetBDisplacement);
    expect(runA.targetBFinalHp).toBe(runB.targetBFinalHp);
    expect(runA.eventTypes).toEqual(runB.eventTypes);
  });
});
