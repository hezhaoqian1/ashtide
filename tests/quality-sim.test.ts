import { describe, expect, it } from 'vitest';
import { CARD_BY_ID, UPGRADE_CARDS } from '../src/data/cards.ts';
import { TIDEBRINGER_BY_ID } from '../src/data/tidebringers.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import type { CardEffect, UpgradeCardDef } from '../src/data/types.ts';
import {
  ARMORED_ASHER_SPEC,
  BOSS_CORRIDOR_HALF_WIDTH,
  DEFAULT_ASHER_SPEC,
  DEFAULT_TURRET_SPEC,
  DEFENSE_LINE_Y,
  FIXED_DT,
  HIGHWAY_LANES,
  MIN_MOVING_ASHER_SPEED,
  ROAD_LEFT,
  ROAD_RIGHT,
  ROAD_TO_WORLD_SCALE,
  SPRINTER_ASHER_SPEC,
  TOP_ENGAGE_Y,
  TURRET_X,
  applyUpgradeCard,
  createSimState,
  getDefaultTideConfig,
  hashSimState,
  makeDataAsherSpec,
  makeWardenSpec,
  spawnAsherFromSpec,
  stepSim,
  stepTideSpawner,
  turretDefToCreateSimOptions,
  type AsherSpec,
  type BossAbilityEvent,
  type HitEvent,
  type OverheatBlastEvent,
  type SimInput,
  type TideConfig,
} from '../src/sim/index.ts';

function makeStaticFormationTide(
  groups: TideConfig['groups'],
  intermissionTicks = 0,
): (tide: number) => TideConfig {
  return (tide: number) => ({
    tide,
    name: `质量测试第 ${tide} 潮`,
    isBossTide: false,
    intermissionTicks,
    groups,
  });
}

describe('sim core quality fixes (defects #4, #5, #7, #9) and determinism', () => {
  it('defect #4: separates moving ashers in default tides 3..6 and late high-density tides without overlapping or leaving road bounds, while leaving stationary targets untouched', () => {
    for (const targetTide of [3, 4, 5, 6, 8, 10, 20] as const) {
      const state = createSimState(4000 + targetTide, {
        totalTides: 1,
        maxHp: 100_000,
        enableUpgrades: false,
        tideProvider: () => ({
          ...getDefaultTideConfig(targetTide),
          tide: 1,
          intermissionTicks: 0,
        }),
      });
      if (targetTide === 20) {
        expect(applyUpgradeCard(state, 'tide-blood-surge')).toBe(true);
      }

      const wasEngageable = new Set<number>();
      let sawMultipleEngageable = false;
      let minObservedRatio = Number.POSITIVE_INFINITY;

      for (let t = 0; t < 2400 && state.phase === 'combat'; t += 1) {
        stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });

        const engageable = state.ashers.filter(
          (a) => a.hp > 0 && a.vy > 0 && a.y + a.radius > TOP_ENGAGE_Y,
        );

        // Once an asher enters the engageable zone, separation must never push it back above TOP_ENGAGE_Y
        for (const a of state.ashers) {
          if (wasEngageable.has(a.id) && !(a.y + a.radius > TOP_ENGAGE_Y)) {
            expect(
              a.y + a.radius,
              `tide ${targetTide} tick ${state.tick}: asher ${a.id} pushed back above TOP_ENGAGE_Y`,
            ).toBeGreaterThan(TOP_ENGAGE_Y);
          }
          if (a.x < ROAD_LEFT + a.radius - 1e-6) {
            expect(
              a.x,
              `tide ${targetTide} tick ${state.tick}: asher ${a.id} exceeded left road bound`,
            ).toBeGreaterThanOrEqual(ROAD_LEFT + a.radius - 1e-6);
          }
          if (a.x > ROAD_RIGHT - a.radius + 1e-6) {
            expect(
              a.x,
              `tide ${targetTide} tick ${state.tick}: asher ${a.id} exceeded right road bound`,
            ).toBeLessThanOrEqual(ROAD_RIGHT - a.radius + 1e-6);
          }
        }
        for (const a of engageable) {
          wasEngageable.add(a.id);
        }

        if (engageable.length >= 2) {
          sawMultipleEngageable = true;
          for (let i = 0; i < engageable.length; i += 1) {
            const a = engageable[i]!;
            for (let j = i + 1; j < engageable.length; j += 1) {
              const b = engageable[j]!;
              const dist = Math.hypot(a.x - b.x, a.y - b.y);
              const minRadius = Math.min(a.radius, b.radius);
              const ratio = dist / minRadius;
              if (ratio < minObservedRatio) {
                minObservedRatio = ratio;
              }
              if (dist < minRadius * 0.85) {
                expect(
                  dist,
                  `tide ${targetTide} tick ${state.tick}: ashers ${a.id}(${a.archetype}) & ${b.id}(${b.archetype}) overlapped at dist=${dist.toFixed(2)}`,
                ).toBeGreaterThanOrEqual(minRadius * 0.85);
              }
            }
          }
        }
      }

      expect(sawMultipleEngageable).toBe(true);
      expect(minObservedRatio).toBeGreaterThanOrEqual(0.85);
    }

    // Compatibility guard: stationary test dummies (speed === 0) must NEVER be displaced
    const dummyState = createSimState(4099, {
      totalTides: 1,
      enableUpgrades: false,
      tideProvider: makeStaticFormationTide([
        {
          spec: { ...DEFAULT_ASHER_SPEC, speed: 0, radius: 17, maxHp: 500 },
          count: 2,
          spawnIntervalTicks: 1,
          startDelayTicks: 0,
          laneX: [HIGHWAY_LANES[2]!],
        },
      ]),
    });
    stepSim(dummyState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    stepSim(dummyState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(dummyState.ashers.length).toBe(2);
    dummyState.ashers[0]!.x = 270;
    dummyState.ashers[0]!.y = 400;
    dummyState.ashers[1]!.x = 270;
    dummyState.ashers[1]!.y = 400;

    for (let t = 0; t < 10; t += 1) {
      stepSim(dummyState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    }
    expect(dummyState.ashers[0]!.x).toBe(270);
    expect(dummyState.ashers[0]!.y).toBe(400);
    expect(dummyState.ashers[1]!.x).toBe(270);
    expect(dummyState.ashers[1]!.y).toBe(400);

    // Edge case: large-radius moving asher (r > TOP_ENGAGE_Y) yielding vertically near y > 0 must never be pushed to y <= 0,
    // and lone moving asher with non-zero vx must remain clamped within [ROAD_LEFT + r, ROAD_RIGHT - r]
    const largeState = createSimState(4100, {
      totalTides: 1,
      enableUpgrades: false,
      tideProvider: makeStaticFormationTide([
        {
          spec: { ...DEFAULT_ASHER_SPEC, id: 'giant_a', speed: 4, radius: 80, maxHp: 500 },
          count: 2,
          spawnIntervalTicks: 1,
          startDelayTicks: 0,
          laneX: [HIGHWAY_LANES[2]!],
        },
      ]),
    });
    stepSim(largeState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    stepSim(largeState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(largeState.ashers.length).toBe(2);
    largeState.ashers[0]!.x = 270;
    largeState.ashers[0]!.y = 0.4;
    largeState.ashers[1]!.x = 270;
    largeState.ashers[1]!.y = 4;
    stepSim(largeState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(largeState.ashers[0]!.y).toBeGreaterThan(0);
    expect(largeState.ashers[0]!.y + largeState.ashers[0]!.radius).toBeGreaterThan(TOP_ENGAGE_Y);

    const lateralState = createSimState(4101, {
      totalTides: 1,
      enableUpgrades: false,
      tideProvider: makeStaticFormationTide([
        {
          spec: { ...SPRINTER_ASHER_SPEC, id: 'drifter', speed: 60, radius: 14, maxHp: 500 },
          count: 1,
          spawnIntervalTicks: 1,
          startDelayTicks: 0,
          laneX: [ROAD_LEFT + 14],
        },
      ]),
    });
    stepSim(lateralState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    lateralState.ashers[0]!.vx = -300;
    for (let t = 0; t < 10; t += 1) {
      stepSim(lateralState, { aimX: TURRET_X, aimY: 200, holdFire: false });
      expect(lateralState.ashers[0]!.x).toBeGreaterThanOrEqual(ROAD_LEFT + 14);
      expect(lateralState.ashers[0]!.x).toBeLessThanOrEqual(ROAD_RIGHT - 14);
    }
  }, 15_000);

  it('defect #5: prevents overheat_blast knockback from stacking front onto rear ashers or collapsing multiple ashers onto TOP_ENGAGE_Y', () => {
    const blastDef = CARD_BY_ID['chassis-overheat-blast']!;
    const blastEff = blastDef.ruleHook.effects.find(
      (e): e is Extract<CardEffect, { readonly kind: 'overheat_blast' }> =>
        e.kind === 'overheat_blast',
    )!;
    const worldRadius = blastEff.radius * ROAD_TO_WORLD_SCALE;
    const worldKnockback = blastEff.knockback * ROAD_TO_WORLD_SCALE;

    // Scenario 1: Two high-HP armored ashers in the same lane where front is inside blast reach
    // and its ideal knockback target equals rear.y (exact collision without anti-stacking)
    const frontStartY = Math.round(DEFENSE_LINE_Y - worldRadius + 20);
    const rearStartY = Math.round(frontStartY - worldKnockback);
    const stackState = createSimState(5001, {
      totalTides: 1,
      enableUpgrades: false,
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        spreadRad: 0,
        damage: 1,
        critChance: 0,
        heatPerShot: 100,
        maxHeat: 100,
      },
      tideProvider: makeStaticFormationTide([
        {
          spec: { ...ARMORED_ASHER_SPEC, maxHp: 1200, maxShield: 0, speed: 0, radius: 20 },
          count: 2,
          spawnIntervalTicks: 1,
          startDelayTicks: 0,
          laneX: [HIGHWAY_LANES[1]!],
        },
      ]),
    });
    expect(applyUpgradeCard(stackState, 'chassis-overheat-blast')).toBe(true);

    stepSim(stackState, { aimX: TURRET_X, aimY: 120, holdFire: false });
    stepSim(stackState, { aimX: TURRET_X, aimY: 120, holdFire: false });
    expect(stackState.ashers.length).toBe(2);

    const front = stackState.ashers[0]!;
    const rear = stackState.ashers[1]!;
    front.x = HIGHWAY_LANES[1]!;
    front.y = frontStartY;
    rear.x = HIGHWAY_LANES[1]!;
    rear.y = rearStartY;

    // Aim center (270) so shot misses lane 1 (188) and immediately triggers overheat blast
    const evs1 = stepSim(stackState, { aimX: TURRET_X, aimY: 120, holdFire: true });
    const blast1 = evs1.find((e): e is OverheatBlastEvent => e.type === 'overheat_blast');
    expect(blast1).toBeDefined();
    expect(blast1?.hitCount).toBe(1);
    expect(stackState.ashers.length).toBe(2);

    const pairDist1 = Math.hypot(front.x - rear.x, front.y - rear.y);
    expect(pairDist1).toBeGreaterThanOrEqual(Math.min(front.radius, rear.radius) * 0.95);
    expect(front.x).toBeGreaterThanOrEqual(ROAD_LEFT + front.radius);
    expect(front.x).toBeLessThanOrEqual(ROAD_RIGHT - front.radius);
    expect(front.y).toBeGreaterThanOrEqual(TOP_ENGAGE_Y + front.radius);
    expect(front.y).toBeLessThanOrEqual(frontStartY);
    // Untouched rear asher stayed in place
    expect(rear.x).toBe(HIGHWAY_LANES[1]!);
    expect(rear.y).toBe(rearStartY);

    // Scenario 2: Three high-HP ashers in the same lane hit with huge knockback: 600 (worldKnockback = 450)
    const heavyKnockbackCard: UpgradeCardDef = {
      ...UPGRADE_CARDS[3]!,
      id: 'custom-heavy-knockback-blast',
      ruleHook: {
        ...UPGRADE_CARDS[3]!.ruleHook,
        effects: [
          {
            kind: 'overheat_blast',
            damage: 50,
            radius: 420,
            knockback: 600,
            armorShred: 0.5,
            extraLockSec: 0.5,
          },
        ],
      },
    };
    const topClampState = createSimState(5002, {
      totalTides: 1,
      enableUpgrades: false,
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        spreadRad: 0,
        damage: 1,
        critChance: 0,
        heatPerShot: 100,
        maxHeat: 100,
      },
      upgradeCards: [heavyKnockbackCard],
      tideProvider: makeStaticFormationTide([
        {
          spec: { ...ARMORED_ASHER_SPEC, maxHp: 1200, maxShield: 0, speed: 0, radius: 20 },
          count: 3,
          spawnIntervalTicks: 1,
          startDelayTicks: 0,
          laneX: [HIGHWAY_LANES[1]!],
        },
      ]),
    });
    expect(applyUpgradeCard(topClampState, 'custom-heavy-knockback-blast')).toBe(true);

    for (let i = 0; i < 3; i += 1) {
      stepSim(topClampState, { aimX: TURRET_X, aimY: 120, holdFire: false });
    }
    expect(topClampState.ashers.length).toBe(3);

    // All three inside blast radius (820 - 420*0.75 - 20 = 485) and all three ideal targets hit TOP_ENGAGE_Y + 20 = 94
    const initialYs = [510, 525, 540] as const;
    for (let i = 0; i < 3; i += 1) {
      topClampState.ashers[i]!.x = HIGHWAY_LANES[1]!;
      topClampState.ashers[i]!.y = initialYs[i]!;
    }

    const evs2 = stepSim(topClampState, { aimX: TURRET_X, aimY: 120, holdFire: true });
    const blast2 = evs2.find((e): e is OverheatBlastEvent => e.type === 'overheat_blast');
    expect(blast2).toBeDefined();
    expect(blast2?.hitCount).toBe(3);
    expect(topClampState.ashers.length).toBe(3);

    for (let i = 0; i < 3; i += 1) {
      const a = topClampState.ashers[i]!;
      expect(a.y + a.radius).toBeGreaterThan(TOP_ENGAGE_Y);
      expect(a.y).toBeGreaterThanOrEqual(TOP_ENGAGE_Y + a.radius);
      expect(a.y).toBeLessThanOrEqual(DEFENSE_LINE_Y - a.radius);
      expect(a.y).toBeLessThanOrEqual(initialYs[i]!);
      expect(a.x).toBeGreaterThanOrEqual(ROAD_LEFT + a.radius);
      expect(a.x).toBeLessThanOrEqual(ROAD_RIGHT - a.radius);
      for (let j = i + 1; j < 3; j += 1) {
        const b = topClampState.ashers[j]!;
        const dist = Math.hypot(a.x - b.x, a.y - b.y);
        expect(dist).toBeGreaterThanOrEqual(Math.min(a.radius, b.radius) * 0.9);
      }
    }

    // Scenario 3: Saturated horizontal row fallback -> retreats toward +y without exceeding originalY or defenseLineY - r
    const crowdedState = createSimState(5003, {
      totalTides: 1,
      enableUpgrades: false,
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        spreadRad: 0,
        damage: 1,
        critChance: 0,
        heatPerShot: 100,
        maxHeat: 100,
      },
      upgradeCards: [heavyKnockbackCard],
      tideProvider: makeStaticFormationTide([
        {
          spec: { ...ARMORED_ASHER_SPEC, maxHp: 1200, maxShield: 0, speed: 0, radius: 22 },
          count: 12,
          spawnIntervalTicks: 1,
          startDelayTicks: 0,
          laneX: [HIGHWAY_LANES[2]!],
        },
      ]),
    });
    expect(applyUpgradeCard(crowdedState, 'custom-heavy-knockback-blast')).toBe(true);
    for (let i = 0; i < 12; i += 1) {
      stepSim(crowdedState, { aimX: TURRET_X, aimY: 120, holdFire: false });
    }
    expect(crowdedState.ashers.length).toBe(12);
    for (let i = 0; i < 12; i += 1) {
      crowdedState.ashers[i]!.x = 80 + i * 34;
      crowdedState.ashers[i]!.y = 520;
    }

    const evs3 = stepSim(crowdedState, { aimX: ROAD_LEFT, aimY: 120, holdFire: true });
    expect(evs3.some((e) => e.type === 'overheat_blast')).toBe(true);
    for (let i = 0; i < crowdedState.ashers.length; i += 1) {
      const a = crowdedState.ashers[i]!;
      expect(a.x).toBeGreaterThanOrEqual(ROAD_LEFT + a.radius);
      expect(a.x).toBeLessThanOrEqual(ROAD_RIGHT - a.radius);
      expect(a.y).toBeGreaterThanOrEqual(TOP_ENGAGE_Y + a.radius);
      expect(a.y).toBeLessThanOrEqual(520);
      for (let j = i + 1; j < crowdedState.ashers.length; j += 1) {
        const b = crowdedState.ashers[j]!;
        const dist = Math.hypot(a.x - b.x, a.y - b.y);
        expect(dist).toBeGreaterThanOrEqual(Math.min(a.radius, b.radius) * 0.9);
      }
    }

    // Scenario 4: Mixed-depth saturated blast (10 front ashers at y=520 + 5 rear ashers at y=100 + 1 barely-engageable at y=60)
    // Front ashers must not steal the top row and crush rear ashers whose maxY = originalY cannot retreat past 100/60
    const wideHeavyBlastCard: UpgradeCardDef = {
      ...UPGRADE_CARDS[3]!,
      id: 'custom-wide-heavy-blast',
      ruleHook: {
        ...UPGRADE_CARDS[3]!.ruleHook,
        effects: [
          {
            kind: 'overheat_blast',
            damage: 20,
            radius: 1100,
            knockback: 600,
            armorShred: 0,
            extraLockSec: 0.5,
          },
        ],
      },
    };
    const mixedDepthState = createSimState(5004, {
      totalTides: 1,
      enableUpgrades: false,
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        spreadRad: 0,
        damage: 1,
        critChance: 0,
        heatPerShot: 100,
        maxHeat: 100,
      },
      upgradeCards: [wideHeavyBlastCard],
      tideProvider: makeStaticFormationTide([
        {
          spec: { ...ARMORED_ASHER_SPEC, maxHp: 1200, maxShield: 0, speed: 0, radius: 22 },
          count: 16,
          spawnIntervalTicks: 1,
          startDelayTicks: 0,
          laneX: [HIGHWAY_LANES[2]!],
        },
      ]),
    });
    expect(applyUpgradeCard(mixedDepthState, 'custom-wide-heavy-blast')).toBe(true);
    for (let i = 0; i < 16; i += 1) {
      stepSim(mixedDepthState, { aimX: TURRET_X, aimY: 120, holdFire: false });
    }
    expect(mixedDepthState.ashers.length).toBe(16);
    const origYById = new Map<number, number>();
    for (let i = 0; i < 10; i += 1) {
      const a = mixedDepthState.ashers[i]!;
      a.x = 76 + i * 43;
      a.y = 520;
      origYById.set(a.id, 520);
    }
    for (let i = 0; i < 5; i += 1) {
      const a = mixedDepthState.ashers[10 + i]!;
      a.x = 105 + i * 82;
      a.y = 100;
      origYById.set(a.id, 100);
    }
    // Barely engageable (60 + 22 = 82 > TOP_ENGAGE_Y = 74, yet y < TOP_ENGAGE_Y + 22 = 96)
    const barely = mixedDepthState.ashers[15]!;
    barely.x = 270;
    barely.y = 60;
    origYById.set(barely.id, 60);

    const evs4 = stepSim(mixedDepthState, { aimX: ROAD_LEFT, aimY: 120, holdFire: true });
    expect(evs4.some((e) => e.type === 'overheat_blast')).toBe(true);
    for (let i = 0; i < mixedDepthState.ashers.length; i += 1) {
      const a = mixedDepthState.ashers[i]!;
      const origY = origYById.get(a.id)!;
      expect(a.x).toBeGreaterThanOrEqual(ROAD_LEFT + a.radius);
      expect(a.x).toBeLessThanOrEqual(ROAD_RIGHT - a.radius);
      expect(a.y + a.radius).toBeGreaterThan(TOP_ENGAGE_Y);
      expect(a.y).toBeLessThanOrEqual(origY);
      expect(a.y).toBeLessThanOrEqual(DEFENSE_LINE_Y - a.radius);
      for (let j = i + 1; j < mixedDepthState.ashers.length; j += 1) {
        const b = mixedDepthState.ashers[j]!;
        const dist = Math.hypot(a.x - b.x, a.y - b.y);
        expect(dist).toBeGreaterThanOrEqual((a.radius + b.radius) * 0.96 - 0.1);
      }
    }

    // Scenario 5: Pre-breach asher (originalY = 815 > defenseLineY - r = 800) with small knockback overlapping another asher
    const smallKnockbackCard: UpgradeCardDef = {
      ...UPGRADE_CARDS[3]!,
      id: 'custom-small-kb-blast',
      ruleHook: {
        ...UPGRADE_CARDS[3]!.ruleHook,
        effects: [
          {
            kind: 'overheat_blast',
            damage: 20,
            radius: 300,
            knockback: 10,
            armorShred: 0,
            extraLockSec: 0.5,
          },
        ],
      },
    };
    const preBreachState = createSimState(5005, {
      totalTides: 1,
      enableUpgrades: false,
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        spreadRad: 0,
        damage: 1,
        critChance: 0,
        heatPerShot: 100,
        maxHeat: 100,
      },
      upgradeCards: [smallKnockbackCard],
      tideProvider: makeStaticFormationTide([
        {
          spec: { ...ARMORED_ASHER_SPEC, maxHp: 1200, maxShield: 0, speed: 0, radius: 20 },
          count: 2,
          spawnIntervalTicks: 1,
          startDelayTicks: 0,
          laneX: [HIGHWAY_LANES[1]!],
        },
      ]),
    });
    expect(applyUpgradeCard(preBreachState, 'custom-small-kb-blast')).toBe(true);
    stepSim(preBreachState, { aimX: TURRET_X, aimY: 120, holdFire: false });
    stepSim(preBreachState, { aimX: TURRET_X, aimY: 120, holdFire: false });
    preBreachState.ashers[0]!.x = HIGHWAY_LANES[1]!;
    preBreachState.ashers[0]!.y = 815;
    preBreachState.ashers[1]!.x = HIGHWAY_LANES[1]!;
    preBreachState.ashers[1]!.y = 807;
    stepSim(preBreachState, { aimX: TURRET_X, aimY: 120, holdFire: true });
    for (const a of preBreachState.ashers) {
      expect(a.y).toBeLessThanOrEqual(DEFENSE_LINE_Y - a.radius);
      expect(a.x).toBeGreaterThanOrEqual(ROAD_LEFT + a.radius);
      expect(a.x).toBeLessThanOrEqual(ROAD_RIGHT - a.radius);
    }
    expect(
      Math.hypot(
        preBreachState.ashers[0]!.x - preBreachState.ashers[1]!.x,
        preBreachState.ashers[0]!.y - preBreachState.ashers[1]!.y,
      ),
    ).toBeGreaterThanOrEqual(40 * 0.96 - 0.1);
  });

  it('defect #7: applies first-order velocity intercept lead on ricochet_on_hit for fast moving sprinters and slower mortar shells', () => {
    // Helper: fire 1 shot straight up at target A at (270, 400), positioning moving target B so B reaches (targetBx, targetBy)
    // right as the primary shot impacts A at (270, 400 + rA + rProj)
    function runRicochetLeadCase(params: {
      readonly seed: number;
      readonly projectileSpeed: number;
      readonly targetBx: number;
      readonly targetByAtImpact: number;
      readonly targetBSpeed: number;
      readonly damage: number;
    }): {
      readonly hitsOnA: HitEvent[];
      readonly hitsOnB: HitEvent[];
      readonly ticksAfterImpactToHitB: number;
      readonly bouncedVy: number | null;
    } {
      const targetASpec: AsherSpec = {
        ...DEFAULT_ASHER_SPEC,
        id: 'ricochet_anchor',
        maxHp: 500,
        armor: 0,
        speed: 0,
        radius: 17,
      };
      const targetBSpec: AsherSpec = {
        ...SPRINTER_ASHER_SPEC,
        id: 'ricochet_runner',
        maxHp: 500,
        armor: 0,
        speed: params.targetBSpeed,
        radius: 14,
      };
      const state = createSimState(params.seed, {
        totalTides: 1,
        enableUpgrades: false,
        turretSpec: {
          ...DEFAULT_TURRET_SPEC,
          spreadRad: 0,
          damage: params.damage,
          critChance: 0,
          pierce: 0,
          projectileSpeed: params.projectileSpeed,
          projectileRadius: 5,
        },
        tideProvider: makeStaticFormationTide([
          { spec: targetASpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [270] },
          { spec: targetBSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [params.targetBx] },
        ]),
      });
      expect(applyUpgradeCard(state, 'ballistics-ricochet-edge')).toBe(true);

      // Spawn both without firing
      stepSim(state, { aimX: 270, aimY: 400, holdFire: false });
      expect(state.ashers.length).toBe(2);
      const targetA = state.ashers.find((a) => a.kind === 'ricochet_anchor')!;
      const targetB = state.ashers.find((a) => a.kind === 'ricochet_runner')!;

      targetA.x = 270;
      targetA.y = 400;

      // Measure exact flight ticks to impact A by pre-computing muzzle-to-impact distance:
      // Muzzle starts at y = 860 - 34 = 826; impact occurs when bullet reaches y = 400 + 17 + 5 = 422
      const flightTicks = Math.ceil((826 - 422) / (params.projectileSpeed / 60));
      targetB.x = params.targetBx;
      // Put B so that on the exact tick A is hit (before B advances at end of impact tick), B sits at targetByAtImpact
      targetB.y = params.targetByAtImpact - (flightTicks - 1) * (params.targetBSpeed / 60);

      const hitsOnA: HitEvent[] = [];
      const hitsOnB: HitEvent[] = [];
      let impactTick = -1;
      let hitBTick = -1;
      let bouncedVy: number | null = null;

      for (let t = 0; t < flightTicks + 25; t += 1) {
        const evs = stepSim(state, { aimX: 270, aimY: 400, holdFire: t === 0 });
        for (const ev of evs) {
          if (ev.type === 'hit') {
            if (ev.targetId === targetA.id) {
              hitsOnA.push(ev);
              impactTick = state.tick;
            } else if (ev.targetId === targetB.id) {
              hitsOnB.push(ev);
              hitBTick = state.tick;
            }
          }
        }
        if (bouncedVy === null) {
          const bounced = state.projectiles.find((p) => p.bouncedCount > 0);
          if (bounced) {
            bouncedVy = bounced.vy;
          }
        }
      }

      return {
        hitsOnA,
        hitsOnB,
        ticksAfterImpactToHitB: impactTick >= 0 && hitBTick >= 0 ? hitBTick - impactTick : -1,
        bouncedVy,
      };
    }

    const ricochetEff = CARD_BY_ID['ballistics-ricochet-edge']!.ruleHook.effects.find(
      (e): e is Extract<CardEffect, { readonly kind: 'ricochet_on_hit' }> =>
        e.kind === 'ricochet_on_hit',
    )!;

    // Case 1: Default autocannon (940 px/s), A at (270, 400), fast sprinter B within ricochet searchRadius * 1.15, speed=143.14
    // Without velocity lead, bullet passes behind B's tail!
    const ricochetWorldR = ricochetEff.searchRadius * 1.15;
    const hopDx = Math.min(126, Math.floor(ricochetWorldR - 8));
    const fastCase = runRicochetLeadCase({
      seed: 7001,
      projectileSpeed: 940,
      targetBx: 270 + hopDx,
      targetByAtImpact: 422,
      targetBSpeed: 143.14,
      damage: 25,
    });
    expect(fastCase.hitsOnA.length).toBe(1);
    expect(fastCase.hitsOnA[0]!.damage).toBeCloseTo(25 * ricochetEff.directDamageMultiplier, 3);
    expect(fastCase.hitsOnB.length).toBe(1);
    expect(fastCase.ticksAfterImpactToHitB).toBeGreaterThan(0);
    expect(fastCase.ticksAfterImpactToHitB).toBeLessThanOrEqual(20);
    expect(fastCase.hitsOnB[0]!.damage).toBeCloseTo(25 * ricochetEff.bouncedDamageMultiplier, 3);
    expect(fastCase.bouncedVy).not.toBeNull();
    expect(fastCase.bouncedVy!).toBeGreaterThan(0);

    // Case 2a: Mortar velocity (640 px/s), B inside ricochet searchRadius * 1.15 moving at 110 px/s -> must lead downward & hit cleanly
    const mortarAdjacent = runRicochetLeadCase({
      seed: 7002,
      projectileSpeed: 640,
      targetBx: 270 + hopDx,
      targetByAtImpact: 422,
      targetBSpeed: 110,
      damage: 60,
    });
    expect(mortarAdjacent.hitsOnA.length).toBe(1);
    expect(mortarAdjacent.hitsOnB.length).toBe(1);
    expect(mortarAdjacent.ticksAfterImpactToHitB).toBeGreaterThan(0);
    expect(mortarAdjacent.ticksAfterImpactToHitB).toBeLessThanOrEqual(20);
    expect(mortarAdjacent.hitsOnB[0]!.damage).toBeCloseTo(60 * ricochetEff.bouncedDamageMultiplier, 3);
    expect(mortarAdjacent.bouncedVy!).toBeGreaterThan(0);

    // Case 2b: Mortar velocity (640 px/s), fast sprinter inside ricochet range moving at 143.14 -> strictly misses without lead!
    const mortarFast = runRicochetLeadCase({
      seed: 7003,
      projectileSpeed: 640,
      targetBx: 270 + Math.floor(hopDx * 0.8),
      targetByAtImpact: 440,
      targetBSpeed: 143.14,
      damage: 60,
    });
    expect(mortarFast.hitsOnA.length).toBe(1);
    expect(mortarFast.hitsOnB.length).toBe(1);
    expect(mortarFast.ticksAfterImpactToHitB).toBeGreaterThan(0);
    expect(mortarFast.ticksAfterImpactToHitB).toBeLessThanOrEqual(20);
    expect(mortarFast.hitsOnB[0]!.damage).toBeCloseTo(60 * ricochetEff.bouncedDamageMultiplier, 3);

    // Edge case: target faster than projectile moving away (no positive intercept root) must fall back cleanly without NaN
    const uncatchable = runRicochetLeadCase({
      seed: 7004,
      projectileSpeed: 100,
      targetBx: 353,
      targetByAtImpact: 422,
      targetBSpeed: 300,
      damage: 25,
    });
    expect(uncatchable.hitsOnA.length).toBe(1);
    expect(Number.isFinite(uncatchable.bouncedVy ?? 0)).toBe(true);

    // Edge case: target near defenseLineY clamps predicted intercept Y at defenseLineY (never overshoots past wall)
    const nearWallState = createSimState(7005, {
      totalTides: 1,
      enableUpgrades: false,
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        spreadRad: 0,
        damage: 25,
        critChance: 0,
        pierce: 0,
        projectileSpeed: 640,
        projectileRadius: 5,
      },
      tideProvider: makeStaticFormationTide([
        {
          spec: { ...DEFAULT_ASHER_SPEC, id: 'wall_anchor', maxHp: 500, speed: 0, radius: 17 },
          count: 1,
          spawnIntervalTicks: 1,
          startDelayTicks: 0,
          laneX: [270],
        },
        {
          spec: { ...SPRINTER_ASHER_SPEC, id: 'wall_runner', maxHp: 500, speed: 140, radius: 14 },
          count: 1,
          spawnIntervalTicks: 1,
          startDelayTicks: 0,
          laneX: [270 + hopDx],
        },
      ]),
    });
    expect(applyUpgradeCard(nearWallState, 'ballistics-ricochet-edge')).toBe(true);
    stepSim(nearWallState, { aimX: 270, aimY: 790, holdFire: false });
    const wallA = nearWallState.ashers.find((a) => a.kind === 'wall_anchor')!;
    const wallB = nearWallState.ashers.find((a) => a.kind === 'wall_runner')!;
    wallA.x = 270;
    wallA.y = 795; // hit on first tick at y = 817
    wallB.x = 270 + hopDx;
    wallB.y = 812; // predicted y without clamp would be > 830 > DEFENSE_LINE_Y (820)
    stepSim(nearWallState, { aimX: 270, aimY: 795, holdFire: true });
    const nearWallBounced = nearWallState.projectiles.find((p) => p.bouncedCount === 1);
    expect(nearWallBounced).toBeDefined();
    // With predY clamped to 820 and hitY near 817, dy <= 3 -> vy stays small and strictly finite
    expect(Number.isFinite(nearWallBounced!.vy)).toBe(true);
    expect(nearWallBounced!.vy).toBeLessThan(120);

    // Exact task coordinates inside ricochet range @ 940 px/s & (353, 400) @ 640 px/s
    const exactFast = runRicochetLeadCase({
      seed: 7006,
      projectileSpeed: 940,
      targetBx: 270 + hopDx,
      targetByAtImpact: 400,
      targetBSpeed: 143.14,
      damage: 25,
    });
    expect(exactFast.hitsOnA.length).toBe(1);
    expect(exactFast.hitsOnB.length).toBe(1);
    expect(exactFast.ticksAfterImpactToHitB).toBeGreaterThan(0);
    expect(exactFast.ticksAfterImpactToHitB).toBeLessThanOrEqual(20);
    expect(exactFast.hitsOnB[0]!.damage).toBeCloseTo(25 * ricochetEff.bouncedDamageMultiplier, 3);

    const exactMortar = runRicochetLeadCase({
      seed: 7007,
      projectileSpeed: 640,
      targetBx: 270 + hopDx,
      targetByAtImpact: 400,
      targetBSpeed: 110,
      damage: 60,
    });
    expect(exactMortar.hitsOnA.length).toBe(1);
    expect(exactMortar.hitsOnB.length).toBe(1);
    expect(exactMortar.ticksAfterImpactToHitB).toBeGreaterThan(0);
    expect(exactMortar.ticksAfterImpactToHitB).toBeLessThanOrEqual(20);
    expect(exactMortar.hitsOnB[0]!.damage).toBeCloseTo(60 * ricochetEff.bouncedDamageMultiplier, 3);

    // Edge cases: equal speed linear intercept (a === 0), faster target approaching (a > 0), and multi-bounce chain (bounces = 3)
    const equalSpeedApproaching = runRicochetLeadCase({
      seed: 7008,
      projectileSpeed: 300,
      targetBx: 270 + Math.floor(hopDx * 0.65),
      targetByAtImpact: 352,
      targetBSpeed: 300,
      damage: 25,
    });
    expect(equalSpeedApproaching.hitsOnA.length).toBe(1);
    expect(equalSpeedApproaching.hitsOnB.length).toBe(1);

    const fasterApproaching = runRicochetLeadCase({
      seed: 7009,
      projectileSpeed: 200,
      targetBx: 300,
      targetByAtImpact: 330,
      targetBSpeed: 250,
      damage: 25,
    });
    expect(fasterApproaching.hitsOnA.length).toBe(1);
    expect(fasterApproaching.hitsOnB.length).toBe(1);

    // Multi-bounce (bounces = 3) across moving sprinters at mortar speed (640 px/s)
    const multiBounceCard: UpgradeCardDef = {
      ...UPGRADE_CARDS[4]!,
      id: 'custom-multi-bounce',
      ruleHook: {
        ...UPGRADE_CARDS[4]!.ruleHook,
        effects: [
          {
            kind: 'ricochet_on_hit',
            bounces: 3,
            searchRadius: 114,
            bouncedDamageMultiplier: 1.14,
            directDamageMultiplier: 0.64,
          },
        ],
      },
    };
    const chainState = createSimState(7010, {
      totalTides: 1,
      enableUpgrades: false,
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        spreadRad: 0,
        damage: 30,
        critChance: 0,
        pierce: 0,
        projectileSpeed: 640,
        projectileRadius: 5,
      },
      upgradeCards: [multiBounceCard],
      tideProvider: makeStaticFormationTide([
        { spec: { ...DEFAULT_ASHER_SPEC, id: 'ch_a', maxHp: 500, speed: 0, radius: 17 }, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [270] },
        { spec: { ...SPRINTER_ASHER_SPEC, id: 'ch_b', maxHp: 500, speed: 143.14, radius: 14 }, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [353] },
        { spec: { ...SPRINTER_ASHER_SPEC, id: 'ch_c', maxHp: 500, speed: 143.14, radius: 14 }, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [435] },
        { spec: { ...SPRINTER_ASHER_SPEC, id: 'ch_d', maxHp: 500, speed: 143.14, radius: 14 }, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [353] },
      ]),
    });
    expect(applyUpgradeCard(chainState, 'custom-multi-bounce')).toBe(true);
    stepSim(chainState, { aimX: 270, aimY: 400, holdFire: false });
    const chainFlight = Math.ceil((826 - 422) / (640 / 60));
    chainState.ashers[0]!.x = 270;
    chainState.ashers[0]!.y = 400;
    chainState.ashers[1]!.x = 353;
    chainState.ashers[1]!.y = 422 - (chainFlight - 1) * (143.14 / 60);
    chainState.ashers[2]!.x = 435;
    chainState.ashers[2]!.y = 422 - (chainFlight - 1) * (143.14 / 60);
    chainState.ashers[3]!.x = 353;
    chainState.ashers[3]!.y = 500 - (chainFlight - 1) * (143.14 / 60);

    const chainHitIds = new Set<number>();
    for (let t = 0; t < chainFlight + 50; t += 1) {
      const evs = stepSim(chainState, { aimX: 270, aimY: 400, holdFire: t === 0 });
      for (const ev of evs) {
        if (ev.type === 'hit') {
          chainHitIds.add(ev.targetId);
        }
      }
    }
    expect(chainHitIds.size).toBe(4);

    // Diagonal target near defenseLineY: predX uses tEffective capped at wall contact time (not unclamped tIntercept)
    const diagState = createSimState(7011, {
      totalTides: 1,
      enableUpgrades: false,
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        spreadRad: 0,
        damage: 25,
        critChance: 0,
        pierce: 0,
        projectileSpeed: 600,
        projectileRadius: 5,
      },
      tideProvider: makeStaticFormationTide([
        { spec: { ...DEFAULT_ASHER_SPEC, id: 'diag_a', maxHp: 500, speed: 0, radius: 17 }, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [270] },
        { spec: { ...SPRINTER_ASHER_SPEC, id: 'diag_b', maxHp: 500, speed: 120, radius: 14 }, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [270 + hopDx] },
      ]),
    });
    expect(applyUpgradeCard(diagState, 'ballistics-ricochet-edge')).toBe(true);
    stepSim(diagState, { aimX: 270, aimY: 795, holdFire: false });
    const diagA = diagState.ashers.find((a) => a.kind === 'diag_a')!;
    const diagB = diagState.ashers.find((a) => a.kind === 'diag_b')!;
    diagA.x = 270;
    diagA.y = 795; // hit on tick 1 at (270, 817) since 600/60 = 10px >= 826 - 817 = 9px
    diagB.x = 270 + hopDx;
    diagB.y = 814; // reaches defenseLineY=820 in tWall = 0.05s
    diagB.vx = 450; // unclamped tIntercept ~ 0.60s would send predX to ~622 (vy ~ 5.1); capped tEffective=0.05s gives predX=375.5 (vy ~ 17.1)
    stepSim(diagState, { aimX: 270, aimY: 795, holdFire: true });
    const diagBounced = diagState.projectiles.find((p) => p.bouncedCount === 1);
    expect(diagBounced).toBeDefined();
    expect(diagBounced!.vx).toBeGreaterThan(590);
    expect(diagBounced!.vy).toBeGreaterThan(12);
    expect(diagBounced!.vy).toBeLessThan(25);
  });

  it('defect #9: falls back negative/non-finite asher speeds to default moving speed, enforces moving speed floor, and preserves explicit speed=0 dummies', () => {
    const state = createSimState(9001, {
      totalTides: 1,
      enableUpgrades: false,
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        spreadRad: 0,
        damage: 80,
        critChance: 0,
        projectileSpeed: 1200,
      },
      tideProvider: makeStaticFormationTide([
        {
          spec: { ...DEFAULT_ASHER_SPEC, id: 'neg_speed', speed: -10, maxHp: 40 },
          count: 1,
          spawnIntervalTicks: 1,
          startDelayTicks: 0,
          laneX: [TURRET_X],
        },
        {
          spec: { ...DEFAULT_ASHER_SPEC, id: 'nan_speed', speed: Number.NaN, maxHp: 40 },
          count: 1,
          spawnIntervalTicks: 1,
          startDelayTicks: 10,
          laneX: [TURRET_X],
        },
        {
          spec: { ...DEFAULT_ASHER_SPEC, id: 'inf_speed', speed: Number.NEGATIVE_INFINITY, maxHp: 40 },
          count: 1,
          spawnIntervalTicks: 1,
          startDelayTicks: 20,
          laneX: [TURRET_X],
        },
        {
          spec: { ...DEFAULT_ASHER_SPEC, id: 'pos_inf_speed', speed: Number.POSITIVE_INFINITY, maxHp: 40 },
          count: 1,
          spawnIntervalTicks: 1,
          startDelayTicks: 30,
          laneX: [TURRET_X],
        },
      ]),
    });

    // Step 1 tick to spawn neg_speed without firing -> must get default moving speed (> 0)
    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(state.ashers.length).toBe(1);
    expect(state.ashers[0]!.speed).toBe(DEFAULT_ASHER_SPEC.speed);
    expect(state.ashers[0]!.vy).toBe(DEFAULT_ASHER_SPEC.speed);

    // Continue stepping with active tracking fire -> all 4 must enter engageable zone, get killed, and clear the tide
    let sawAllEngageable = 0;
    const seenEngageableIds = new Set<number>();
    for (let t = 0; t < 400 && state.phase === 'combat'; t += 1) {
      const engageable = state.ashers
        .filter((a) => a.y + a.radius > TOP_ENGAGE_Y)
        .sort((a, b) => b.y - a.y || a.id - b.id);
      const aimX = engageable.length > 0 ? engageable[0]!.x : TURRET_X;
      const aimY = engageable.length > 0 ? engageable[0]!.y : 200;
      stepSim(state, { aimX, aimY, holdFire: engageable.length > 0 });
      for (const a of state.ashers) {
        if (a.y + a.radius > TOP_ENGAGE_Y && !seenEngageableIds.has(a.id)) {
          seenEngageableIds.add(a.id);
          sawAllEngageable += 1;
        }
      }
    }

    expect(sawAllEngageable).toBe(4);
    expect(state.kills).toBe(4);
    expect(state.phase).toBe('victory');

    // Tiny positive speed with default speedMult === 1 also respects MIN_MOVING_ASHER_SPEED
    const tinyNoMultState = createSimState(9004, {
      totalTides: 1,
      enableUpgrades: false,
      tideProvider: makeStaticFormationTide([
        {
          spec: { ...DEFAULT_ASHER_SPEC, id: 'sub_floor', speed: 0.5, maxHp: 40 },
          count: 1,
          spawnIntervalTicks: 1,
          startDelayTicks: 0,
          laneX: [TURRET_X],
        },
      ]),
    });
    stepSim(tinyNoMultState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(tinyNoMultState.ashers[0]!.speed).toBe(MIN_MOVING_ASHER_SPEED);
    expect(tinyNoMultState.ashers[0]!.vy).toBe(MIN_MOVING_ASHER_SPEED);

    // Moving speed floor: even tiny positive speed * severe slow multiplier stays >= MIN_MOVING_ASHER_SPEED (4 px/s)
    expect(MIN_MOVING_ASHER_SPEED).toBe(4);
    const slowCard: UpgradeCardDef = {
      ...UPGRADE_CARDS[5]!,
      id: 'custom-severe-slow',
      ruleHook: {
        ...UPGRADE_CARDS[5]!.ruleHook,
        effects: [
          {
            kind: 'tide_rush_wager',
            spawnRateMultiplier: 1,
            enemySpeedMultiplier: 0.02,
            breachDamageTakenMultiplier: 1,
            cleanClearNextTideArmorShredBonus: 0,
            cleanClearNextTideDamageBonus: 0,
            cleanClearExtraDraftChoices: 0,
          },
        ],
      },
    };
    const slowedState = createSimState(9002, {
      totalTides: 1,
      enableUpgrades: false,
      upgradeCards: [slowCard],
      tideProvider: makeStaticFormationTide([
        {
          spec: { ...DEFAULT_ASHER_SPEC, id: 'tiny_speed', speed: 2, maxHp: 40 },
          count: 1,
          spawnIntervalTicks: 1,
          startDelayTicks: 0,
          laneX: [TURRET_X],
        },
      ]),
    });
    expect(applyUpgradeCard(slowedState, 'custom-severe-slow')).toBe(true);
    stepSim(slowedState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(slowedState.ashers[0]!.speed).toBe(MIN_MOVING_ASHER_SPEED);
    expect(slowedState.ashers[0]!.vy).toBe(MIN_MOVING_ASHER_SPEED);

    // Explicit speed: 0 (and -0) remains stationary dummy
    const zeroState = createSimState(9003, {
      totalTides: 1,
      enableUpgrades: false,
      tideProvider: makeStaticFormationTide([
        {
          spec: { ...DEFAULT_ASHER_SPEC, id: 'dummy_pos_zero', speed: 0, maxHp: 40 },
          count: 1,
          spawnIntervalTicks: 1,
          startDelayTicks: 0,
          laneX: [HIGHWAY_LANES[0]!],
        },
        {
          spec: { ...DEFAULT_ASHER_SPEC, id: 'dummy_neg_zero', speed: -0, maxHp: 40 },
          count: 1,
          spawnIntervalTicks: 1,
          startDelayTicks: 0,
          laneX: [HIGHWAY_LANES[4]!],
        },
      ]),
    });
    stepSim(zeroState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(zeroState.ashers.length).toBe(2);
    for (const dummy of zeroState.ashers) {
      expect(Object.is(dummy.speed, 0)).toBe(true);
      expect(Object.is(dummy.vy, 0)).toBe(true);
      const initialY = dummy.y;
      stepSim(zeroState, { aimX: TURRET_X, aimY: 200, holdFire: false });
      expect(dummy.y).toBe(initialY);
    }
  });

  it('maintains 100% tick-by-tick hashSimState determinism with soft separation + ricochet lead + overheat blast anti-stacking', () => {
    function runCombined(seed: number): {
      readonly hashes: string[];
      readonly sawBlast: boolean;
      readonly sawBounce: boolean;
      readonly sawLaneShift: boolean;
      readonly kills: number;
    } {
      const state = createSimState(seed, {
        totalTides: 1,
        maxHp: 500,
        enableUpgrades: false,
        turretSpec: {
          ...DEFAULT_TURRET_SPEC,
          heatPerShot: 14,
          maxHeat: 100,
          damage: 26,
          spreadRad: 0.01,
        },
        tideProvider: () => ({
          ...getDefaultTideConfig(3),
          tide: 1,
          intermissionTicks: 0,
        }),
      });
      expect(applyUpgradeCard(state, 'ballistics-ricochet-edge')).toBe(true);
      expect(applyUpgradeCard(state, 'chassis-overheat-blast')).toBe(true);

      const hashes: string[] = [hashSimState(state)];
      let sawBlast = false;
      let sawBounce = false;
      let sawLaneShift = false;

      for (let t = 0; t < 1200 && state.phase === 'combat'; t += 1) {
        const engageable = state.ashers
          .filter((a) => a.y + a.radius > TOP_ENGAGE_Y)
          .sort((a, b) => b.y - a.y || a.id - b.id);
        const input: SimInput =
          engageable.length > 0
            ? { aimX: engageable[0]!.x, aimY: engageable[0]!.y, holdFire: true }
            : { aimX: TURRET_X, aimY: 200, holdFire: false };
        const evs = stepSim(state, input);
        hashes.push(hashSimState(state));

        if (evs.some((e) => e.type === 'overheat_blast')) {
          sawBlast = true;
        }
        if (state.projectiles.some((p) => p.bouncedCount > 0)) {
          sawBounce = true;
        }
        if (
          state.ashers.some(
            (a) => !HIGHWAY_LANES.some((lane) => Math.abs(a.x - lane) < 0.5),
          )
        ) {
          sawLaneShift = true;
        }
      }

      return { hashes, sawBlast, sawBounce, sawLaneShift, kills: state.kills };
    }

    const runA = runCombined(20261129);
    const runB = runCombined(20261129);

    expect(runA.hashes).toEqual(runB.hashes);
    expect(runA.kills).toBeGreaterThan(0);
    expect(runA.sawBlast).toBe(true);
    expect(runA.sawBounce).toBe(true);
    expect(runA.sawLaneShift).toBe(true);

    // Mid-run structuredClone parity check
    const tide3Provider = () => ({
      ...getDefaultTideConfig(3),
      tide: 1,
      intermissionTicks: 0,
    });
    const live = createSimState(20261130, {
      totalTides: 1,
      maxHp: 500,
      enableUpgrades: false,
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        heatPerShot: 14,
        maxHeat: 100,
        damage: 26,
        spreadRad: 0.01,
      },
      tideProvider: tide3Provider,
    });
    expect(applyUpgradeCard(live, 'ballistics-ricochet-edge')).toBe(true);
    expect(applyUpgradeCard(live, 'chassis-overheat-blast')).toBe(true);

    let cloned: ReturnType<typeof createSimState> | null = null;
    for (let t = 0; t < 500 && live.phase === 'combat'; t += 1) {
      if (t === 220) {
        cloned = structuredClone(live);
        expect(hashSimState(cloned)).toBe(hashSimState(live));
      }
      const engageable = live.ashers
        .filter((a) => a.y + a.radius > TOP_ENGAGE_Y)
        .sort((a, b) => b.y - a.y || a.id - b.id);
      const input: SimInput =
        engageable.length > 0
          ? { aimX: engageable[0]!.x, aimY: engageable[0]!.y, holdFire: true }
          : { aimX: TURRET_X, aimY: 200, holdFire: false };
      stepSim(live, input);
      if (cloned !== null) {
        stepSim(cloned, input, tide3Provider);
        expect(hashSimState(cloned)).toBe(hashSimState(live));
      }
    }
    expect(cloned).not.toBeNull();
  });

  it('P1-B.1: moving ashers steer cleanly around multi-stationary ember-spitter gaps (center, wall-adjacent, and full-road) without dy === 0 deadlock', () => {
    const spitterSpec = makeDataAsherSpec('ember-spitter', 1);
    const draggerSpec = makeDataAsherSpec('ash-dragger', 1);
    const armoredSpec = makeDataAsherSpec('slag-carapace', 1);
    const expectedStopY = DEFENSE_LINE_Y - (spitterSpec.stopRange ?? 0);

    // Scenario A: Two halted ember-spitters at y = 325 with narrow gap (44px < 2*(12+14)*0.98 = 50.96px)
    // and moving units approaching dead-center from above AND starting directly trapped inside the pocket
    for (const [label, moverSpec, startOffsetY] of [
      ['ash-dragger (approach)', draggerSpec, -55],
      ['ash-dragger (cold-start inside pocket)', draggerSpec, -11],
      ['slag-carapace (approach)', armoredSpec, -55],
    ] as const) {
      const state = createSimState(9101, {
        totalTides: 1,
        maxHp: 100_000,
        enableUpgrades: false,
        tideProvider: makeStaticFormationTide([
          {
            spec: { ...spitterSpec, maxHp: 5000 },
            count: 2,
            spawnIntervalTicks: 1,
            startDelayTicks: 0,
            laneX: [248, 292],
          },
          {
            spec: { ...moverSpec, maxHp: 5000 },
            count: 1,
            spawnIntervalTicks: 1,
            startDelayTicks: 0,
            laneX: [270],
          },
        ]),
      });

      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const spitters = state.ashers.filter((a) => a.archetype === 'spitter');
      const mover = state.ashers.find((a) => a.archetype !== 'spitter')!;
      expect(spitters.length).toBe(2);

      // Halt both spitters side-by-side at stopY (325) with non-overlapping 44px separation
      spitters[0]!.x = 248;
      spitters[0]!.y = expectedStopY;
      spitters[0]!.vy = 0;
      spitters[1]!.x = 292;
      spitters[1]!.y = expectedStopY;
      spitters[1]!.vy = 0;

      // Place moving unit centered directly above or inside the narrow gap
      mover.x = 270;
      mover.y = expectedStopY + startOffsetY;

      let stalledTicks = 0;
      for (let t = 0; t < 420; t += 1) {
        const prevY = mover.y;
        stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
        if (state.ashers.includes(mover)) {
          expect(mover.y, `${label} tick ${t} moved backward`).toBeGreaterThanOrEqual(prevY - 1e-9);
          expect(mover.x).toBeGreaterThanOrEqual(ROAD_LEFT + mover.radius - 1e-6);
          expect(mover.x).toBeLessThanOrEqual(ROAD_RIGHT - mover.radius + 1e-6);
          if (Math.abs(mover.y - prevY) < 1e-6) {
            stalledTicks += 1;
          } else {
            stalledTicks = 0;
          }
          expect(stalledTicks, `${label} deadlocked between two spitters at y=${mover.y.toFixed(2)}`).toBeLessThan(60);
        }
        // Stationary spitters remain anchored at stopY
        for (const s of spitters) {
          expect(s.y).toBe(expectedStopY);
          expect(s.x).toBeGreaterThanOrEqual(ROAD_LEFT + s.radius - 1e-6);
          expect(s.x).toBeLessThanOrEqual(ROAD_RIGHT - s.radius + 1e-6);
        }
      }
      // Mover must cleanly clear well past the spitter pair (or even breach defense line)
      if (state.ashers.includes(mover)) {
        expect(mover.y, `${label} failed to clear past spitter pair`).toBeGreaterThan(expectedStopY + 70);
      }
    }

    // Scenario B: Wall-adjacent 2-spitter pinch (left side sealed by roadLeft, gap too tight for armored)
    const wallPinchState = createSimState(9102, {
      totalTides: 1,
      maxHp: 100_000,
      enableUpgrades: false,
      tideProvider: makeStaticFormationTide([
        {
          spec: { ...spitterSpec, maxHp: 5000 },
          count: 2,
          spawnIntervalTicks: 1,
          startDelayTicks: 0,
          laneX: [76, 118],
        },
        {
          spec: { ...armoredSpec, maxHp: 5000 },
          count: 1,
          spawnIntervalTicks: 1,
          startDelayTicks: 0,
          laneX: [97],
        },
      ]),
    });
    stepSim(wallPinchState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    stepSim(wallPinchState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const wallSpitters = wallPinchState.ashers.filter((a) => a.archetype === 'spitter');
    const wallMover = wallPinchState.ashers.find((a) => a.archetype !== 'spitter')!;
    wallSpitters[0]!.x = 76;
    wallSpitters[0]!.y = expectedStopY;
    wallSpitters[0]!.vy = 0;
    wallSpitters[1]!.x = 118;
    wallSpitters[1]!.y = expectedStopY;
    wallSpitters[1]!.vy = 0;
    wallMover.x = 97;
    wallMover.y = expectedStopY - 55;

    for (let t = 0; t < 480; t += 1) {
      const prevY = wallMover.y;
      stepSim(wallPinchState, { aimX: TURRET_X, aimY: 200, holdFire: false });
      if (wallPinchState.ashers.includes(wallMover)) {
        expect(wallMover.y).toBeGreaterThanOrEqual(prevY - 1e-9);
        expect(wallMover.x).toBeGreaterThanOrEqual(ROAD_LEFT + wallMover.radius - 1e-6);
        expect(wallMover.x).toBeLessThanOrEqual(ROAD_RIGHT - wallMover.radius + 1e-6);
      }
    }
    if (wallPinchState.ashers.includes(wallMover)) {
      expect(wallMover.y).toBeGreaterThan(expectedStopY + 70);
    }

    // Scenario C: 7-spitter late-tide full-road line at y = 325 must not permanently freeze an armored unit
    const fullLineXs = [80, 143, 206, 269, 332, 395, 458] as const;
    const fullLineState = createSimState(9103, {
      totalTides: 1,
      maxHp: 100_000,
      enableUpgrades: false,
      tideProvider: makeStaticFormationTide([
        {
          spec: { ...spitterSpec, maxHp: 5000 },
          count: 7,
          spawnIntervalTicks: 1,
          startDelayTicks: 0,
          laneX: [...fullLineXs],
        },
        {
          spec: { ...armoredSpec, maxHp: 5000 },
          count: 1,
          spawnIntervalTicks: 1,
          startDelayTicks: 0,
          laneX: [270],
        },
      ]),
    });
    for (let i = 0; i < 8; i += 1) {
      stepSim(fullLineState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    }
    const lineSpitters = fullLineState.ashers.filter((a) => a.archetype === 'spitter');
    const lineMover = fullLineState.ashers.find((a) => a.archetype !== 'spitter')!;
    expect(lineSpitters.length).toBe(7);
    for (let i = 0; i < 7; i += 1) {
      lineSpitters[i]!.x = fullLineXs[i]!;
      lineSpitters[i]!.y = expectedStopY;
      lineSpitters[i]!.vy = 0;
    }
    lineMover.x = 270;
    lineMover.y = expectedStopY - 55;

    for (let t = 0; t < 480; t += 1) {
      const prevY = lineMover.y;
      stepSim(fullLineState, { aimX: TURRET_X, aimY: 200, holdFire: false });
      if (fullLineState.ashers.includes(lineMover)) {
        expect(lineMover.y).toBeGreaterThanOrEqual(prevY - 1e-9);
      }
    }
    if (fullLineState.ashers.includes(lineMover)) {
      expect(lineMover.y).toBeGreaterThan(expectedStopY + 70);
    }
  });

  it('P1-B.2: resolves simultaneous and arriving stopRange halt overlaps laterally along stopY while keeping Bosses strictly immovable', () => {
    const spitterSpec = makeDataAsherSpec('ember-spitter', 1);
    const expectedStopY = DEFENSE_LINE_Y - (spitterSpec.stopRange ?? 0);

    // Scenario A: Two ember-spitters advance overlapped and hit stopY on the exact same tick (with zero moving ashers remaining!)
    const runSimultaneousHalt = (seed: number): { hash: string; dist: number; y0: number; y1: number; x0: number; x1: number; rSum: number } => {
      const state = createSimState(seed, {
        totalTides: 1,
        maxHp: 100_000,
        enableUpgrades: false,
        tideProvider: makeStaticFormationTide([
          {
            spec: { ...spitterSpec, maxHp: 5000 },
            count: 2,
            spawnIntervalTicks: 1,
            startDelayTicks: 0,
            laneX: [270, 270],
          },
        ]),
      });
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      expect(state.ashers.length).toBe(2);
      const s0 = state.ashers[0]!;
      const s1 = state.ashers[1]!;
      // Both just 0.3px above stopY and overlapping horizontally -> both halt to vy=0 on the next tick
      s0.x = 267;
      s0.y = expectedStopY - 0.3;
      s0.vy = s0.speed;
      s1.x = 273;
      s1.y = expectedStopY - 0.3;
      s1.vy = s1.speed;

      for (let t = 0; t < 30; t += 1) {
        stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
        for (const s of state.ashers) {
          expect(s.x).toBeGreaterThanOrEqual(ROAD_LEFT + s.radius - 1e-6);
          expect(s.x).toBeLessThanOrEqual(ROAD_RIGHT - s.radius + 1e-6);
        }
      }

      return {
        hash: hashSimState(state),
        dist: Math.hypot(s0.x - s1.x, s0.y - s1.y),
        y0: s0.y,
        y1: s1.y,
        x0: s0.x,
        x1: s1.x,
        rSum: s0.radius + s1.radius,
      };
    };

    const simA = runSimultaneousHalt(9201);
    const simB = runSimultaneousHalt(9201);
    expect(simA.hash).toBe(simB.hash);
    expect(simA.y0).toBe(expectedStopY);
    expect(simA.y1).toBe(expectedStopY);
    expect(simA.dist).toBeGreaterThanOrEqual(simA.rSum - 1e-3);

    // Scenario B: Arriving spitter halting onto an already-halted spitter pinned against the left road wall
    const wallHaltState = createSimState(9202, {
      totalTides: 1,
      maxHp: 100_000,
      enableUpgrades: false,
      tideProvider: makeStaticFormationTide([
        {
          spec: { ...spitterSpec, maxHp: 5000 },
          count: 2,
          spawnIntervalTicks: 1,
          startDelayTicks: 0,
          laneX: [ROAD_LEFT + 14, ROAD_LEFT + 14],
        },
      ]),
    });
    stepSim(wallHaltState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    stepSim(wallHaltState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const w0 = wallHaltState.ashers[0]!;
    const w1 = wallHaltState.ashers[1]!;
    w0.x = ROAD_LEFT + w0.radius;
    w0.y = expectedStopY;
    w0.vy = 0;
    w1.x = ROAD_LEFT + w1.radius + 2;
    w1.y = expectedStopY - 0.3;
    w1.vy = w1.speed;

    for (let t = 0; t < 30; t += 1) {
      stepSim(wallHaltState, { aimX: TURRET_X, aimY: 200, holdFire: false });
      for (const s of wallHaltState.ashers) {
        expect(s.x).toBeGreaterThanOrEqual(ROAD_LEFT + s.radius - 1e-6);
        expect(s.x).toBeLessThanOrEqual(ROAD_RIGHT - s.radius + 1e-6);
      }
    }
    expect(w0.y).toBe(expectedStopY);
    expect(w1.y).toBe(expectedStopY);
    expect(Math.hypot(w0.x - w1.x, w0.y - w1.y)).toBeGreaterThanOrEqual(w0.radius + w1.radius - 1e-3);

    // Scenario C: Halted ember-spitter overlapping a stationary Boss -> spitter slides off, Boss stays 100% immovable
    const bossSpec = makeWardenSpec(5);
    const bossOverlapState = createSimState(9203, {
      totalTides: 1,
      maxHp: 100_000,
      enableUpgrades: false,
      tideProvider: (tide) => ({
        tide,
        name: '执潮者与远吐重叠回归',
        isBossTide: true,
        intermissionTicks: 0,
        groups: [
          {
            spec: { ...bossSpec, maxHp: 50_000, stopRange: spitterSpec.stopRange },
            count: 1,
            spawnIntervalTicks: 1,
            startDelayTicks: 0,
            laneX: [270],
          },
          {
            spec: { ...spitterSpec, maxHp: 5000 },
            count: 1,
            spawnIntervalTicks: 1,
            startDelayTicks: 0,
            laneX: [274],
          },
        ],
      }),
    });
    stepSim(bossOverlapState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    stepSim(bossOverlapState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const boss = bossOverlapState.ashers.find((a) => a.isBoss)!;
    const spitter = bossOverlapState.ashers.find((a) => !a.isBoss)!;
    boss.entranceComplete = true;
    boss.x = 270;
    boss.y = expectedStopY;
    boss.vy = 0;
    boss.stopRange = spitterSpec.stopRange;
    boss.pressureCooldownTicks = 9999;
    boss.summonCooldownTicks = 9999;
    spitter.x = 274;
    spitter.y = expectedStopY - 0.3;
    spitter.vy = spitter.speed;

    for (let t = 0; t < 40; t += 1) {
      stepSim(bossOverlapState, { aimX: TURRET_X, aimY: 200, holdFire: false });
      expect(boss.x).toBe(270);
      expect(boss.y).toBe(expectedStopY);
    }
    expect(spitter.y).toBe(expectedStopY);
    expect(Math.hypot(boss.x - spitter.x, boss.y - spitter.y)).toBeGreaterThanOrEqual(
      boss.radius + spitter.radius - 1e-3,
    );
  });

  it('P1-1 (Audit 2afaf20): prevents rear grunts from crowd-pushing post-entrance Boss above 1.02x base speed', () => {
    const bossSpec = makeWardenSpec(5);
    const dartSpec = makeDataAsherSpec('cinder-dart', 1);
    const draggerSpec = makeDataAsherSpec('ash-dragger', 1);
    const state = createSimState(9301, {
      totalTides: 1,
      maxHp: 100_000,
      enableUpgrades: false,
      tideProvider: (tide) => ({
        tide,
        name: '执潮者后推回归测试',
        isBossTide: true,
        intermissionTicks: 0,
        groups: [
          {
            spec: { ...bossSpec, maxHp: 50_000 },
            count: 1,
            spawnIntervalTicks: 1,
            startDelayTicks: 0,
            laneX: [TURRET_X],
          },
          {
            spec: { ...dartSpec, maxHp: 5000 },
            count: 14,
            spawnIntervalTicks: 2,
            startDelayTicks: 1,
            laneX: [TURRET_X - 18, TURRET_X, TURRET_X + 18],
          },
          {
            spec: { ...draggerSpec, maxHp: 5000 },
            count: 10,
            spawnIntervalTicks: 3,
            startDelayTicks: 2,
            laneX: [TURRET_X - 24, TURRET_X, TURRET_X + 24],
          },
        ],
      }),
    });

    // Spawn Boss and place it post-entrance at y = 220 with rear grunts packed directly behind it
    for (let t = 0; t < 45; t += 1) {
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    }
    const boss = state.ashers.find((a) => a.isBoss)!;
    expect(boss).toBeDefined();
    boss.entranceComplete = true;
    boss.x = TURRET_X;
    boss.y = 220;
    boss.vy = boss.speed;
    boss.pressureCooldownTicks = 9999;
    boss.summonCooldownTicks = 9999;

    const grunts = state.ashers.filter((a) => !a.isBoss);
    expect(grunts.length).toBeGreaterThanOrEqual(20);
    for (let i = 0; i < grunts.length; i += 1) {
      const g = grunts[i]!;
      const col = (i % 5) - 2;
      const row = Math.floor(i / 5);
      g.x = TURRET_X + col * 14;
      g.y = boss.y - boss.radius - g.radius - 2 - row * 16;
    }

    const startY = boss.y;
    const baseStep = boss.speed * FIXED_DT;
    let maxSingleTickMult = 0;

    for (let t = 0; t < 180; t += 1) {
      const prevY = boss.y;
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const tickMult = (boss.y - prevY) / baseStep;
      if (tickMult > maxSingleTickMult) {
        maxSingleTickMult = tickMult;
      }
    }

    const expectedDeltaY = boss.speed * 3; // 180 ticks = 3.0s
    const avgSpeedMult = (boss.y - startY) / expectedDeltaY;
    expect(
      avgSpeedMult,
      `Boss avg speed mult over 3s=${avgSpeedMult.toFixed(4)}x (max single-tick=${maxSingleTickMult.toFixed(4)}x)`,
    ).toBeLessThanOrEqual(1.02);
    expect(maxSingleTickMult).toBeLessThanOrEqual(1.02);
  });

  it('P1-1 (Audit 2afaf20): bounds single-tick forward displacement (< 2.5x) and moving-vs-halted-spitter penetration in natural Tide 12 & Tide 20 dense waves', () => {
    for (const [targetTide, seed] of [
      [12, 4012],
      [12, 9322],
      [20, 4020],
      [20, 9330],
    ] as const) {
      const state = createSimState(seed, {
        totalTides: 1,
        maxHp: 100_000,
        enableUpgrades: false,
        tideProvider: () => ({
          ...getDefaultTideConfig(targetTide),
          tide: 1,
          intermissionTicks: 0,
        }),
      });

      const prevYById = new Map<number, number>();
      let maxFwdMult = 0;
      let maxFwdInfo = '';
      let maxSpitterPenetration = 0;
      let maxSpitterPenInfo = '';
      let sawHaltedSpitter = false;

      for (let t = 0; t < 2400 && state.phase === 'combat'; t += 1) {
        prevYById.clear();
        for (const a of state.ashers) {
          if (a.hp > 0 && a.vy > 0 && a.y > 0) {
            prevYById.set(a.id, a.y);
          }
        }

        stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });

        for (const a of state.ashers) {
          if (a.hp <= 0 || !(a.vy > 0)) {
            continue;
          }
          const prevY = prevYById.get(a.id);
          if (prevY !== undefined) {
            const baseStep = Math.max(a.vy, a.speed) * FIXED_DT;
            if (baseStep > 1e-6) {
              const mult = (a.y - prevY) / baseStep;
              if (mult > maxFwdMult) {
                maxFwdMult = mult;
                maxFwdInfo = `tide=${targetTide} tick=${state.tick} id=${a.id}(${a.kind}) dy=${(a.y - prevY).toFixed(2)} base=${baseStep.toFixed(2)}`;
              }
            }
          }
        }

        const haltedSpitters = state.ashers.filter(
          (s) => s.hp > 0 && s.archetype === 'spitter' && s.vy === 0 && s.y + s.radius > TOP_ENGAGE_Y,
        );
        if (haltedSpitters.length > 0) {
          sawHaltedSpitter = true;
          for (const a of state.ashers) {
            if (a.hp <= 0 || !(a.vy > 0) || !(a.y + a.radius > TOP_ENGAGE_Y)) {
              continue;
            }
            for (const s of haltedSpitters) {
              const sumR = a.radius + s.radius;
              const dist = Math.hypot(a.x - s.x, a.y - s.y);
              if (dist < sumR) {
                const pen = 1 - dist / sumR;
                if (pen > maxSpitterPenetration) {
                  maxSpitterPenetration = pen;
                  maxSpitterPenInfo = `tide=${targetTide} tick=${state.tick} mover=${a.id}(${a.kind}) spitter=${s.id} dist=${dist.toFixed(2)} sumR=${sumR}`;
                }
              }
            }
          }
        }
      }

      expect(sawHaltedSpitter).toBe(true);
      expect(
        maxFwdMult,
        `Tide ${targetTide} crowd-surfing forward spike: ${maxFwdMult.toFixed(2)}x (${maxFwdInfo})`,
      ).toBeLessThan(2.5);
      const maxAllowedPen = targetTide === 12 ? 0.35 : 0.55;
      expect(
        maxSpitterPenetration,
        `Tide ${targetTide} moving-vs-spitter penetration: ${(maxSpitterPenetration * 100).toFixed(1)}% (${maxSpitterPenInfo})`,
      ).toBeLessThan(maxAllowedPen);
    }
  });

  it('[Audit P1-3] prevents severe moving-vs-moving crushing (< 0.55 sumR) in natural Tide 19 spitter bottlenecks & Tide 20 Boss flanks', () => {
    for (const targetTide of [19, 20] as const) {
      const state = createSimState(42, {
        totalTides: 20,
        maxHp: 1_000_000,
        enableUpgrades: false,
        tideProvider: (t) => getDefaultTideConfig(t === 1 ? targetTide : t),
      });
      state.tide = targetTide;

      let minMoverRatio = 1;
      let worstInfo = '';
      const simTicks = targetTide === 19 ? 900 : 420;
      for (let tick = 0; tick < simTicks; tick += 1) {
        stepSim(state, { aimX: TURRET_X, aimY: 100, holdFire: false });
        const movers = state.ashers.filter(
          (a) => a.hp > 0 && a.vy > 0 && a.y + a.radius > TOP_ENGAGE_Y,
        );
        for (let i = 0; i < movers.length; i += 1) {
          const a = movers[i]!;
          for (let j = i + 1; j < movers.length; j += 1) {
            const b = movers[j]!;
            const sumR = a.radius + b.radius;
            const dist = Math.hypot(a.x - b.x, a.y - b.y);
            const ratio = dist / sumR;
            if (ratio < minMoverRatio) {
              minMoverRatio = ratio;
              worstInfo = `T${targetTide} tick=${state.tick} a=${a.id}(${a.kind}@${a.x.toFixed(1)},${a.y.toFixed(1)}) b=${b.id}(${b.kind}@${b.x.toFixed(1)},${b.y.toFixed(1)}) ratio=${ratio.toFixed(3)}`;
            }
          }
        }
      }

      expect(
        minMoverRatio,
        `Severe moving-vs-moving crush in Tide ${targetTide}: ${worstInfo}`,
      ).toBeGreaterThanOrEqual(0.55);
    }
  });

  it('[Audit Defect 1+6a] eliminates late-tide crushing (<0.55 sumR), >4.5px lateral teleports, and 2.35x crowd-ramming across T14/T15/T19/T20 and 7-spitter blockades', () => {
    const scenarios = [
      { tide: 14, seed: 9014, activeFire: false, ticks: 1200 },
      { tide: 15, seed: 9015, activeFire: true, ticks: 1200 },
      { tide: 19, seed: 9019, activeFire: true, ticks: 1200 },
      { tide: 20, seed: 9020, activeFire: true, ticks: 1200 },
    ] as const;

    for (const sc of scenarios) {
      const state = createSimState(sc.seed, {
        totalTides: 20,
        maxHp: 1_000_000,
        enableUpgrades: false,
        tideProvider: (t) => ({
          ...getDefaultTideConfig(t === 1 ? sc.tide : t),
          tide: t,
          intermissionTicks: 0,
        }),
      });

      const prevPos = new Map<number, { x: number; y: number }>();
      let minPairRatio = 1;
      let worstPair = '';
      let maxLatDx = 0;
      let worstLat = '';
      let maxFwdMult = 0;
      let worstFwd = '';

      for (let t = 0; t < sc.ticks && state.phase === 'combat'; t += 1) {
        prevPos.clear();
        for (const a of state.ashers) {
          if (a.hp > 0) {
            prevPos.set(a.id, { x: a.x, y: a.y });
          }
        }

        let aimX = TURRET_X;
        let aimY = 200;
        let holdFire = false;
        if (sc.activeFire) {
          let bestY = Number.NEGATIVE_INFINITY;
          for (const a of state.ashers) {
            if (a.hp > 0 && a.y + a.radius > TOP_ENGAGE_Y && a.y > bestY) {
              bestY = a.y;
              aimX = a.x;
              aimY = a.y;
              holdFire = true;
            }
          }
        }

        stepSim(state, { aimX, aimY, holdFire });

        for (const a of state.ashers) {
          if (a.hp <= 0) {
            continue;
          }
          const prev = prevPos.get(a.id);
          if (prev !== undefined) {
            if (a.y < prev.y - 1e-9) {
              expect(
                a.y,
                `T${sc.tide}(${sc.seed}) tick ${state.tick} asher ${a.id} moved backward`,
              ).toBeGreaterThanOrEqual(prev.y - 1e-9);
            }
            if (!a.isBoss) {
              const latDx = Math.abs(a.x - prev.x);
              if (latDx > maxLatDx) {
                maxLatDx = latDx;
                worstLat = `T${sc.tide} tick=${state.tick} id=${a.id}(${a.kind}) dx=${(a.x - prev.x).toFixed(2)} y=${a.y.toFixed(1)}`;
              }
            }
            if (a.vy > 0 && prev.y > 0) {
              const baseStep = Math.max(a.vy, a.speed) * FIXED_DT;
              if (baseStep > 1e-6) {
                const fwdMult = (a.y - prev.y) / baseStep;
                if (fwdMult > maxFwdMult) {
                  maxFwdMult = fwdMult;
                  worstFwd = `T${sc.tide} tick=${state.tick} id=${a.id}(${a.kind}) mult=${fwdMult.toFixed(2)}x`;
                }
              }
            }
          }
          if (a.x < ROAD_LEFT + a.radius - 1e-6) {
            expect(a.x).toBeGreaterThanOrEqual(ROAD_LEFT + a.radius - 1e-6);
          }
          if (a.x > ROAD_RIGHT - a.radius + 1e-6) {
            expect(a.x).toBeLessThanOrEqual(ROAD_RIGHT - a.radius + 1e-6);
          }
        }

        const engageable = state.ashers.filter(
          (a) => a.hp > 0 && a.y + a.radius > TOP_ENGAGE_Y,
        );
        for (let i = 0; i < engageable.length; i += 1) {
          const a = engageable[i]!;
          for (let j = i + 1; j < engageable.length; j += 1) {
            const b = engageable[j]!;
            const ratio = Math.hypot(a.x - b.x, a.y - b.y) / (a.radius + b.radius);
            if (ratio < minPairRatio) {
              minPairRatio = ratio;
              worstPair = `T${sc.tide}(${sc.seed}) tick=${state.tick} a=${a.id}(${a.kind}@${a.x.toFixed(1)},${a.y.toFixed(1)}) b=${b.id}(${b.kind}@${b.x.toFixed(1)},${b.y.toFixed(1)}) ratio=${ratio.toFixed(3)}`;
            }
          }
        }
      }

      expect(minPairRatio, `Crush in T${sc.tide}: ${worstPair}`).toBeGreaterThanOrEqual(0.55);
      expect(maxLatDx, `Lateral teleport in T${sc.tide}: ${worstLat}`).toBeLessThanOrEqual(4.5);
      expect(maxFwdMult, `Crowd-ramming spike in T${sc.tide}: ${worstFwd}`).toBeLessThanOrEqual(1.75);
    }

    // 7 stopped ember-spitter blockade at y=325 + 120 moving ashers: zero severe crushing, bounded lateral step, and fast tick time
    const spitterSpec = makeDataAsherSpec('ember-spitter', 14);
    const draggerSpec = makeDataAsherSpec('ash-dragger', 14);
    const armoredSpec = makeDataAsherSpec('slag-carapace', 14);
    const stopY = DEFENSE_LINE_Y - (spitterSpec.stopRange ?? 0);
    const fullLineXs = [80, 143, 206, 269, 332, 395, 458] as const;

    const blockState = createSimState(9501, {
      totalTides: 1,
      maxHp: 1_000_000,
      enableUpgrades: false,
      tideProvider: makeStaticFormationTide([
        {
          spec: { ...spitterSpec, maxHp: 50_000 },
          count: 1,
          spawnIntervalTicks: 999_999,
          startDelayTicks: 999_999,
          laneX: [TURRET_X],
        },
      ]),
    });

    for (let i = 0; i < fullLineXs.length; i += 1) {
      blockState.ashers.push({
        id: blockState.nextEntityId++,
        kind: spitterSpec.id,
        name: spitterSpec.name,
        archetype: spitterSpec.archetype,
        x: fullLineXs[i]!,
        y: stopY,
        vx: 0,
        vy: 0,
        radius: spitterSpec.radius,
        hp: 50_000,
        maxHp: 50_000,
        shield: 0,
        maxShield: 0,
        armor: 0,
        hardness: 0,
        speed: spitterSpec.speed,
        contactDamage: 10,
        reward: 10,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
        stopRange: spitterSpec.stopRange,
      });
    }

    const cols = 12;
    for (let i = 0; i < 120; i += 1) {
      const spec = i % 5 === 0 ? armoredSpec : draggerSpec;
      const col = i % cols;
      const row = Math.floor(i / cols);
      const x = ROAD_LEFT + 22 + col * ((ROAD_RIGHT - ROAD_LEFT - 44) / (cols - 1));
      const y = stopY - 40 - row * 32;
      blockState.ashers.push({
        id: blockState.nextEntityId++,
        kind: spec.id,
        name: spec.name,
        archetype: spec.archetype,
        x,
        y,
        vx: 0,
        vy: spec.speed,
        radius: spec.radius,
        hp: 50_000,
        maxHp: 50_000,
        shield: 0,
        maxShield: 0,
        armor: 0,
        hardness: 0,
        speed: spec.speed,
        contactDamage: 10,
        reward: 10,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
      });
    }

    let blockMinRatio = 1;
    let blockWorst = '';
    let blockMaxLatDx = 0;
    const blockPrev = new Map<number, { x: number; y: number }>();
    for (let t = 0; t < 300; t += 1) {
      blockPrev.clear();
      for (const a of blockState.ashers) {
        blockPrev.set(a.id, { x: a.x, y: a.y });
      }
      stepSim(blockState, { aimX: TURRET_X, aimY: 200, holdFire: false });
      for (const a of blockState.ashers) {
        const prev = blockPrev.get(a.id);
        if (prev !== undefined) {
          if (a.y < prev.y - 1e-9) {
            expect(a.y).toBeGreaterThanOrEqual(prev.y - 1e-9);
          }
          const dx = Math.abs(a.x - prev.x);
          if (dx > blockMaxLatDx) {
            blockMaxLatDx = dx;
          }
        }
      }
      const eng = blockState.ashers.filter((a) => a.hp > 0 && a.y + a.radius > TOP_ENGAGE_Y);
      for (let i = 0; i < eng.length; i += 1) {
        const a = eng[i]!;
        for (let j = i + 1; j < eng.length; j += 1) {
          const b = eng[j]!;
          const ratio = Math.hypot(a.x - b.x, a.y - b.y) / (a.radius + b.radius);
          if (ratio < blockMinRatio) {
            blockMinRatio = ratio;
            blockWorst = `tick=${t} a=${a.id}(${a.kind}@${a.x.toFixed(1)},${a.y.toFixed(1)}) b=${b.id}(${b.kind}@${b.x.toFixed(1)},${b.y.toFixed(1)}) ratio=${ratio.toFixed(3)}`;
          }
        }
      }
    }

    expect(blockMinRatio, `7-spitter blockade crush: ${blockWorst}`).toBeGreaterThanOrEqual(0.55);
    expect(blockMaxLatDx, `7-spitter blockade lateral teleport`).toBeLessThanOrEqual(4.5);
  });

  it('[Audit Defect 1 — CodeReviewer P2] preserves single-obstacle wall-squeeze brake exemption even when another pair triggers sepPass > 0', () => {
    const spitterSpec = makeDataAsherSpec('ember-spitter', 1);
    const draggerSpec = makeDataAsherSpec('ash-dragger', 1);
    const state = createSimState(4202, {
      totalTides: 1,
      maxHp: 100_000,
      enableUpgrades: false,
      tideProvider: makeStaticFormationTide([
        {
          spec: draggerSpec,
          count: 1,
          spawnIntervalTicks: 999_999,
          startDelayTicks: 999_999,
          laneX: [TURRET_X],
        },
      ]),
    });

    // Wall-adjacent halted spitter on right edge leaving a 0.80 * sumR squeeze corridor (canPassRight = false, squeezePassRight = true)
    const sumR = spitterSpec.radius + draggerSpec.radius;
    const maxRoadX = ROAD_RIGHT - draggerSpec.radius;
    const spitterX = maxRoadX - sumR * 0.82;
    const spitterY = 460;
    state.ashers.push(
      {
        id: state.nextEntityId++,
        kind: spitterSpec.id,
        name: spitterSpec.name,
        archetype: spitterSpec.archetype,
        x: spitterX,
        y: spitterY,
        vx: 0,
        vy: 0,
        radius: spitterSpec.radius,
        hp: 50_000,
        maxHp: 50_000,
        shield: 0,
        maxShield: 0,
        armor: 0,
        hardness: 0,
        speed: spitterSpec.speed,
        contactDamage: 10,
        reward: 10,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
        stopRange: spitterSpec.stopRange,
      },
      // Squeezing mover to the right of the spitter, slightly above spitter.y -> hits squeezePassRight on sepPass === 0
      {
        id: state.nextEntityId++,
        kind: draggerSpec.id,
        name: draggerSpec.name,
        archetype: draggerSpec.archetype,
        x: maxRoadX,
        y: spitterY - sumR * 0.25,
        vx: 0,
        vy: draggerSpec.speed,
        radius: draggerSpec.radius,
        hp: 50_000,
        maxHp: 50_000,
        shield: 0,
        maxShield: 0,
        armor: 0,
        hardness: 0,
        speed: draggerSpec.speed,
        contactDamage: 10,
        reward: 10,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
      },
      // Two deeply overlapping movers far away on left edge -> forces sepPass > 0!
      {
        id: state.nextEntityId++,
        kind: draggerSpec.id,
        name: draggerSpec.name,
        archetype: draggerSpec.archetype,
        x: ROAD_LEFT + 60,
        y: 300,
        vx: 0,
        vy: draggerSpec.speed,
        radius: draggerSpec.radius,
        hp: 50_000,
        maxHp: 50_000,
        shield: 0,
        maxShield: 0,
        armor: 0,
        hardness: 0,
        speed: draggerSpec.speed,
        contactDamage: 10,
        reward: 10,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
      },
      {
        id: state.nextEntityId++,
        kind: draggerSpec.id,
        name: draggerSpec.name,
        archetype: draggerSpec.archetype,
        x: ROAD_LEFT + 62,
        y: 300,
        vx: 0,
        vy: draggerSpec.speed,
        radius: draggerSpec.radius,
        hp: 50_000,
        maxHp: 50_000,
        shield: 0,
        maxShield: 0,
        armor: 0,
        hardness: 0,
        speed: draggerSpec.speed,
        contactDamage: 10,
        reward: 10,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
      },
    );

    const squeezer = state.ashers[1]!;
    const startY = squeezer.y;
    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    // Without preserving statBrakeExemptScratch across sepPass > 0, anti-crush braking would clamp squeezer.y back to startY!
    expect(squeezer.y).toBeGreaterThan(startY + draggerSpec.speed * FIXED_DT * 0.5);
  });

  it('[Audit Finding 5.1 P1] prevents offscreen radius-dependent braking gate & y=0 LIFO starvation across T15 & T20 multi-seeds', () => {
    for (const [targetTide, seed] of [
      [15, 42],
      [20, 62],
      [20, 365],
      [20, 466],
    ] as const) {
      const state = createSimState(seed, {
        totalTides: 1,
        maxHp: 1_000_000,
        enableUpgrades: false,
        tideProvider: () => ({
          ...getDefaultTideConfig(targetTide),
          tide: 1,
          intermissionTicks: 0,
        }),
      });

      const prevPos = new Map<number, { x: number; y: number }>();
      const entryStallTicks = new Map<number, number>();
      const spawnTickById = new Map<number, number>();
      let maxEntryStall = 0;
      let worstStallInfo = '';
      let maxVanguardEntryTicks = 0;
      let worstEntryInfo = '';
      let minOnScreenRatio = 1;
      let maxLatDx = 0;

      for (let t = 0; t < 1200 && state.phase === 'combat'; t += 1) {
        prevPos.clear();
        for (const a of state.ashers) {
          prevPos.set(a.id, { x: a.x, y: a.y });
          if (!spawnTickById.has(a.id)) {
            spawnTickById.set(a.id, t);
          }
        }
        // Active player gunfire targeting the lowest engageable enemy (matches real gameplay)
        const engageable = state.ashers.filter(
          (a) => a.hp > 0 && a.y + a.radius > TOP_ENGAGE_Y && !(a.isBoss && a.y < 148),
        );
        const target =
          engageable.length > 0
            ? engageable.reduce((best, cur) => (cur.y > best.y ? cur : best), engageable[0]!)
            : null;
        stepSim(state, {
          aimX: target ? target.x : TURRET_X,
          aimY: target ? target.y : 200,
          holdFire: target !== null,
        });

        for (const a of state.ashers) {
          const prev = prevPos.get(a.id);
          if (prev !== undefined) {
            const dy = a.y - prev.y;
            expect(dy).toBeGreaterThanOrEqual(-1e-6);
            const dx = Math.abs(a.x - prev.x);
            if (dx > maxLatDx) {
              maxLatDx = dx;
            }
            // Check BOTH offscreen (< 0) AND the y === 0.00 entry boundary (<= 0.5) so stalls cannot hide at y = 0!
            if (!a.isBoss && a.speed > 0 && a.y <= 0.5 && Math.abs(dy) < 1e-4) {
              const streak = (entryStallTicks.get(a.id) ?? 0) + 1;
              entryStallTicks.set(a.id, streak);
              if (streak > maxEntryStall) {
                maxEntryStall = streak;
                worstStallInfo = `T${targetTide}(s=${seed}) tick=${t} id=${a.id}(${a.kind} r=${a.radius}) y=${a.y.toFixed(2)} streak=${streak}`;
              }
            } else {
              entryStallTicks.set(a.id, 0);
            }
          }
          if (
            (a.kind === 'slag-carapace' || a.kind === 'fissure-husk') &&
            a.y + a.radius <= TOP_ENGAGE_Y
          ) {
            const spawnedAt = spawnTickById.get(a.id) ?? t;
            const age = t - spawnedAt;
            if (age > maxVanguardEntryTicks) {
              maxVanguardEntryTicks = age;
              worstEntryInfo = `T${targetTide}(s=${seed}) id=${a.id}(${a.kind}) age=${age} ticks y=${a.y.toFixed(1)}`;
            }
          }
        }

        if (t % 4 === 0) {
          const onScreen = state.ashers.filter((a) => a.hp > 0 && a.y + a.radius > TOP_ENGAGE_Y);
          for (let i = 0; i < onScreen.length; i += 1) {
            const a = onScreen[i]!;
            for (let j = i + 1; j < onScreen.length; j += 1) {
              const b = onScreen[j]!;
              const ratio = Math.hypot(a.x - b.x, a.y - b.y) / (a.radius + b.radius);
              if (ratio < minOnScreenRatio) {
                minOnScreenRatio = ratio;
              }
            }
          }
        }
      }

      expect(
        maxEntryStall,
        `Offscreen/entry LIFO stall (${worstStallInfo})`,
      ).toBeLessThanOrEqual(150);
      expect(
        maxVanguardEntryTicks,
        `Delayed vanguard entry (${worstEntryInfo})`,
      ).toBeLessThanOrEqual(240);
      expect(minOnScreenRatio).toBeGreaterThanOrEqual(0.55);
      expect(maxLatDx).toBeLessThanOrEqual(4.5);
    }
  }, 15_000);

  it('[Audit Finding 2.2 P2] clamps mawbore scatter shotAngle inside [MIN_AIM_ANGLE, MAX_AIM_ANGLE] so zero pellets fire downward (vy >= 0)', () => {
    const mawboreOpts = turretDefToCreateSimOptions(TURRET_BY_ID.mawbore);
    for (const aimPoint of [
      { label: 'right-edge', aimX: 540, aimY: 844 },
      { label: 'left-edge', aimX: 0, aimY: 844 },
    ] as const) {
      const state = createSimState(2202, {
        ...mawboreOpts,
        totalTides: 1,
        maxHp: 1_000_000,
        enableUpgrades: false,
        tideProvider: makeStaticFormationTide([
          {
            spec: { ...DEFAULT_ASHER_SPEC, maxHp: 1_000_000, speed: 0, radius: 17 },
            count: 1,
            spawnIntervalTicks: 1,
            startDelayTicks: 0,
            laneX: [TURRET_X],
          },
        ]),
      });

      const seenProjIds = new Set<number>();
      let downwardCount = 0;
      let worstVy = Number.NEGATIVE_INFINITY;

      for (let t = 0; t < 300; t += 1) {
        stepSim(state, { aimX: aimPoint.aimX, aimY: aimPoint.aimY, holdFire: true });
        for (const p of state.projectiles) {
          if (!seenProjIds.has(p.id)) {
            seenProjIds.add(p.id);
            if (p.vy > worstVy) {
              worstVy = p.vy;
            }
            if (p.vy >= 0) {
              downwardCount += 1;
            }
          }
        }
      }

      expect(seenProjIds.size, `${aimPoint.label} should fire projectiles`).toBeGreaterThan(20);
      expect(
        downwardCount,
        `${aimPoint.label}: ${downwardCount}/${seenProjIds.size} mawbore pellets fired downward (worst vy=${worstVy.toFixed(2)})`,
      ).toBe(0);
    }
  });

  it('[Audit Finding 5.1 P1] eliminates permanent mid-highway arching deadlocks above halted spitters in T20(42), T20(8), and T18(6)', () => {
    for (const [targetTide, seed] of [
      [20, 42],
      [20, 8],
      [18, 6],
    ] as const) {
      const state = createSimState(seed, {
        totalTides: 1,
        maxHp: 1_000_000,
        enableUpgrades: false,
        tideProvider: () => ({
          ...getDefaultTideConfig(targetTide),
          tide: 1,
          intermissionTicks: 0,
        }),
      });

      const prevPos = new Map<number, { x: number; y: number }>();
      const stallStreak = new Map<number, number>();
      let maxStall = 0;
      let worstStallInfo = '';
      let worstDy = 0;
      let maxLatDx = 0;
      let minOnScreenRatio = 1;
      let worstCrushInfo = '';
      let postSpitterHaltTicks = 0;
      let allSpittersHalted = false;

      for (let t = 0; t < 3600 && postSpitterHaltTicks < 1800 && state.phase === 'combat'; t += 1) {
        prevPos.clear();
        for (const a of state.ashers) {
          if (a.hp > 0) {
            prevPos.set(a.id, { x: a.x, y: a.y });
          }
        }

        stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });

        if (!allSpittersHalted) {
          const pendingSpitters = state.tideState.pendingSpawns.some(
            (p) => p.spec.archetype === 'spitter',
          );
          const liveSpitters = state.ashers.filter(
            (a) => a.hp > 0 && a.archetype === 'spitter',
          );
          if (
            !pendingSpitters &&
            liveSpitters.length > 0 &&
            liveSpitters.every((s) => s.vy === 0)
          ) {
            allSpittersHalted = true;
          }
        }
        if (allSpittersHalted) {
          postSpitterHaltTicks += 1;
        }

        for (const a of state.ashers) {
          if (a.hp <= 0) {
            continue;
          }
          const prev = prevPos.get(a.id);
          if (prev !== undefined) {
            const dy = a.y - prev.y;
            if (dy < worstDy) {
              worstDy = dy;
            }
            if (!a.isBoss) {
              const dx = Math.abs(a.x - prev.x);
              if (dx > maxLatDx) {
                maxLatDx = dx;
              }
            }
            if (!a.isBoss && a.vy > 0 && a.y > 40 && Math.abs(dy) < 1e-4) {
              const streak = (stallStreak.get(a.id) ?? 0) + 1;
              stallStreak.set(a.id, streak);
              if (streak > maxStall) {
                maxStall = streak;
                worstStallInfo = `T${targetTide}(s=${seed}) tick=${t} id=${a.id}(${a.kind}@${a.x.toFixed(1)},${a.y.toFixed(1)}) streak=${streak}`;
              }
            } else {
              stallStreak.set(a.id, 0);
            }
          }
        }

        if (t % 4 === 0) {
          const onScreen = state.ashers.filter((a) => a.hp > 0 && a.y + a.radius > TOP_ENGAGE_Y);
          for (let i = 0; i < onScreen.length; i += 1) {
            const a = onScreen[i]!;
            for (let j = i + 1; j < onScreen.length; j += 1) {
              const b = onScreen[j]!;
              const ratio = Math.hypot(a.x - b.x, a.y - b.y) / (a.radius + b.radius);
              if (ratio < minOnScreenRatio) {
                minOnScreenRatio = ratio;
                worstCrushInfo = `T${targetTide}(s=${seed}) tick=${t} a=${a.id}(${a.kind}@${a.x.toFixed(1)},${a.y.toFixed(1)}) b=${b.id}(${b.kind}@${b.x.toFixed(1)},${b.y.toFixed(1)}) ratio=${ratio.toFixed(3)}`;
              }
            }
          }
        }
      }

      expect(allSpittersHalted, `T${targetTide}(s=${seed}) spitters should halt`).toBe(true);
      expect(
        maxStall,
        `Mid-highway arching stall in T${targetTide}(s=${seed}): ${worstStallInfo}`,
      ).toBeLessThanOrEqual(240);
      expect(worstDy, `Backward motion in T${targetTide}(s=${seed})`).toBeGreaterThanOrEqual(-1e-9);
      expect(maxLatDx, `Lateral step spike in T${targetTide}(s=${seed})`).toBeLessThanOrEqual(4.5);
      expect(
        minOnScreenRatio,
        `Crush in T${targetTide}(s=${seed}): ${worstCrushInfo}`,
      ).toBeGreaterThanOrEqual(0.55);
    }
  }, 15_000);

  it('[R36 Gravity-Tether Stacking] prevents T15/T20 guardrail entry-line collapse (minPairRatio=0.000) and snared crowd-ramming catapult', () => {
    for (const [targetTide, seed] of [
      [15, 7],
      [15, 42],
      [20, 7],
      [20, 42],
    ] as const) {
      const state = createSimState(seed, {
        startTide: targetTide,
        maxHp: 1_000_000,
        enableUpgrades: false,
      });
      expect(applyUpgradeCard(state, 'ballistics-gravity-tether')).toBe(true);

      const prevPos = new Map<number, { x: number; y: number }>();
      let minAllRatio = Number.POSITIVE_INFINITY;
      let framesBelow055 = 0;
      let maxPairsBelow055 = 0;
      let worstPair = '';
      let worstDy = 0;
      let maxLatDx = 0;

      for (let t = 0; t < 1147 && state.phase === 'combat'; t += 1) {
        prevPos.clear();
        for (const a of state.ashers) {
          if (a.hp > 0) {
            prevPos.set(a.id, { x: a.x, y: a.y });
          }
        }
        const engageable = state.ashers.filter(
          (a) => a.hp > 0 && !a.isBoss && a.y + a.radius > TOP_ENGAGE_Y,
        );
        const target =
          engageable.length > 0
            ? engageable.reduce((best, cur) => (cur.y > best.y ? cur : best), engageable[0]!)
            : null;
        stepSim(state, {
          aimX: target ? target.x : TURRET_X,
          aimY: target ? target.y : 200,
          holdFire: target !== null,
        });

        for (const a of state.ashers) {
          if (a.hp <= 0) continue;
          expect(a.x).toBeGreaterThanOrEqual(ROAD_LEFT + a.radius - 1e-6);
          expect(a.x).toBeLessThanOrEqual(ROAD_RIGHT - a.radius + 1e-6);
          const prev = prevPos.get(a.id);
          if (prev !== undefined) {
            const dy = a.y - prev.y;
            if (dy < worstDy) worstDy = dy;
            if (!a.isBoss) {
              const dx = Math.abs(a.x - prev.x);
              if (dx > maxLatDx) maxLatDx = dx;
            }
          }
        }

        let frameMin = Number.POSITIVE_INFINITY;
        let framePairs = 0;
        for (let i = 0; i < state.ashers.length; i += 1) {
          const a = state.ashers[i]!;
          if (a.hp <= 0) continue;
          for (let j = i + 1; j < state.ashers.length; j += 1) {
            const b = state.ashers[j]!;
            if (b.hp <= 0) continue;
            const ratio = Math.hypot(a.x - b.x, a.y - b.y) / (a.radius + b.radius);
            if (ratio < frameMin) frameMin = ratio;
            if (ratio < 0.55) framePairs += 1;
            if (ratio < minAllRatio) {
              minAllRatio = ratio;
              worstPair = `T${targetTide}(s=${seed}) t=${t} a=${a.id}(${a.kind}@${a.x.toFixed(1)},${a.y.toFixed(1)}) b=${b.id}(${b.kind}@${b.x.toFixed(1)},${b.y.toFixed(1)}) ratio=${ratio.toFixed(3)}`;
            }
          }
        }
        if (frameMin < 0.55) framesBelow055 += 1;
        if (framePairs > maxPairsBelow055) maxPairsBelow055 = framePairs;
      }

      expect(
        minAllRatio,
        `T${targetTide}(s=${seed}) guardrail/entry stacking (${framesBelow055}/1147 frames < 0.55, peak ${maxPairsBelow055} pairs): ${worstPair}`,
      ).toBeGreaterThanOrEqual(0.55);
      expect(worstDy, `T${targetTide}(s=${seed}) backward motion`).toBeGreaterThanOrEqual(-1e-6);
      expect(maxLatDx, `T${targetTide}(s=${seed}) lateral teleport`).toBeLessThanOrEqual(4.5);
    }

    // Snared guardrail crowd must also obey MAX_SEPARATION_FWD_MULT relative to effective snared speed
    const snareState = createSimState(9361, {
      startTide: 20,
      maxHp: 1_000_000,
      enableUpgrades: false,
    });
    expect(applyUpgradeCard(snareState, 'ballistics-gravity-tether')).toBe(true);
    snareState.tideState.pendingSpawns = [];
    snareState.ashers = [];
    const drSpec = makeDataAsherSpec('ash-dragger', 20);
    const cdSpec = makeDataAsherSpec('cinder-dart', 20);
    for (let row = 0; row < 6; row += 1) {
      for (let col = 0; col < 3; col += 1) {
        const spec = row < 2 ? drSpec : cdSpec;
        const snared = row < 2;
        snareState.ashers.push({
          id: snareState.nextEntityId++,
          kind: spec.id,
          name: spec.name,
          archetype: spec.archetype,
          x: ROAD_LEFT + spec.radius + col * 26,
          y: 740 - row * 28,
          vx: 0,
          vy: spec.speed,
          radius: spec.radius,
          hp: 50_000,
          maxHp: 50_000,
          shield: 0,
          maxShield: 0,
          armor: 0,
          hardness: 0,
          speed: spec.speed,
          contactDamage: 1,
          reward: 1,
          isBoss: false,
          formIndex: 0,
          hitFlashMs: 0,
          snareTicksLeft: snared ? 288 : 0,
          snareSpeedMult: snared ? 0.35 : 1,
        });
      }
    }
    let minSnareRatio = Number.POSITIVE_INFINITY;
    let maxSnareFwdMult = 0;
    const preSnareY = new Map<number, number>();
    for (let t = 0; t < 180 && snareState.phase === 'combat'; t += 1) {
      preSnareY.clear();
      for (const a of snareState.ashers) preSnareY.set(a.id, a.y);
      stepSim(snareState, { aimX: ROAD_LEFT + 20, aimY: 760, holdFire: true });
      for (const a of snareState.ashers) {
        const py = preSnareY.get(a.id);
        if (py !== undefined && (a.snareTicksLeft ?? 0) > 0 && a.vy > 0) {
          const effStep = a.vy * (a.snareSpeedMult ?? 1) * FIXED_DT;
          if (effStep > 1e-6) {
            const mult = (a.y - py) / effStep;
            if (mult > maxSnareFwdMult) maxSnareFwdMult = mult;
          }
        }
      }
      for (let i = 0; i < snareState.ashers.length; i += 1) {
        const a = snareState.ashers[i]!;
        for (let j = i + 1; j < snareState.ashers.length; j += 1) {
          const b = snareState.ashers[j]!;
          const ratio = Math.hypot(a.x - b.x, a.y - b.y) / (a.radius + b.radius);
          if (ratio < minSnareRatio) minSnareRatio = ratio;
        }
      }
    }
    expect(minSnareRatio, 'snared guardrail crowd minPairRatio').toBeGreaterThanOrEqual(0.55);
    expect(maxSnareFwdMult, 'snared guardrail crowd forward catapult mult').toBeLessThanOrEqual(1.75);
  }, 20_000);

  it.each([
    {
      label: 'T19 base (seed=30, no-fire)',
      tide: 19,
      seed: 30,
      turretKey: null as null | 'ashlance' | 'mawbore' | 'ridgebreaker',
      cards: [] as readonly string[],
      fire: false,
    },
    {
      label: 'T19 + gravity-tether (ashlance, seed=7, fire)',
      tide: 19,
      seed: 7,
      turretKey: 'ashlance' as const,
      cards: ['ballistics-gravity-tether'] as readonly string[],
      fire: true,
    },
    {
      label: 'T19 + gravity-tether + narrow-choke (default, seed=42, fire)',
      tide: 19,
      seed: 42,
      turretKey: null,
      cards: ['ballistics-gravity-tether', 'tide-narrow-choke'] as readonly string[],
      fire: true,
    },
    {
      label: 'T18 + gravity-tether (mawbore, seed=7, fire)',
      tide: 18,
      seed: 7,
      turretKey: 'mawbore' as const,
      cards: ['ballistics-gravity-tether'] as readonly string[],
      fire: true,
    },
    {
      label: 'T18 + gravity-tether + narrow-choke (ridgebreaker, seed=7, fire)',
      tide: 18,
      seed: 7,
      turretKey: 'ridgebreaker' as const,
      cards: ['ballistics-gravity-tether', 'tide-narrow-choke'] as readonly string[],
      fire: true,
    },
    {
      label: 'T13 + gravity-tether + narrow-choke (ashlance, seed=42, fire)',
      tide: 13,
      seed: 42,
      turretKey: 'ashlance' as const,
      cards: ['ballistics-gravity-tether', 'tide-narrow-choke'] as readonly string[],
      fire: true,
    },
  ])(
    '[R50-D1 Non-Boss Entry-Line Stacking] prevents entry-line collapse & starvation in $label',
    (sc) => {
      const runScenario = (): {
        readonly minAllRatio: number;
        readonly minVisibleRatio: number;
        readonly framesBelow055: number;
        readonly visibleCrushPairTicks: number;
        readonly maxPairsBelow055: number;
        readonly worstPair: string;
        readonly worstDy: number;
        readonly maxLatDx: number;
        readonly remainingPending: number;
        readonly spawnedCount: number;
        readonly totalToSpawn: number;
        readonly hash: string;
      } => {
        const turretOpts = sc.turretKey
          ? turretDefToCreateSimOptions(TURRET_BY_ID[sc.turretKey])
          : {};
        const state = createSimState(sc.seed, {
          ...turretOpts,
          startTide: sc.tide,
          totalTides: sc.tide,
          maxHp: 1_000_000,
          enableUpgrades: false,
        });
        for (const cardId of sc.cards) {
          expect(applyUpgradeCard(state, cardId), `${sc.label} apply ${cardId}`).toBe(true);
        }

        const prevPos = new Map<number, { x: number; y: number }>();
        let minAllRatio = Number.POSITIVE_INFINITY;
        let minVisibleRatio = Number.POSITIVE_INFINITY;
        let framesBelow055 = 0;
        let visibleCrushPairTicks = 0;
        let maxPairsBelow055 = 0;
        let worstPair = '';
        let worstDy = 0;
        let maxLatDx = 0;

        const maxTicks = 1800;
        for (let t = 0; t < maxTicks && state.phase === 'combat'; t += 1) {
          prevPos.clear();
          for (const a of state.ashers) {
            if (a.hp > 0) {
              prevPos.set(a.id, { x: a.x, y: a.y });
            }
          }

          let input: SimInput;
          if (sc.fire) {
            const engageable = state.ashers.filter(
              (a) => a.hp > 0 && !a.isBoss && a.y + a.radius > TOP_ENGAGE_Y,
            );
            const target =
              engageable.length > 0
                ? engageable.reduce((best, cur) => (cur.y > best.y ? cur : best), engageable[0]!)
                : null;
            input = {
              aimX: target ? target.x : TURRET_X,
              aimY: target ? target.y : 200,
              holdFire: target !== null,
            };
          } else {
            input = { aimX: TURRET_X, aimY: 200, holdFire: false };
          }

          stepSim(state, input);

          for (const a of state.ashers) {
            if (a.hp <= 0) continue;
            expect(a.x).toBeGreaterThanOrEqual(ROAD_LEFT + a.radius - 1e-6);
            expect(a.x).toBeLessThanOrEqual(ROAD_RIGHT - a.radius + 1e-6);
            expect(Number.isFinite(a.x)).toBe(true);
            expect(Number.isFinite(a.y)).toBe(true);
            const prev = prevPos.get(a.id);
            if (prev !== undefined) {
              const dy = a.y - prev.y;
              if (dy < worstDy) worstDy = dy;
              if (!a.isBoss) {
                const dx = Math.abs(a.x - prev.x);
                if (dx > maxLatDx) maxLatDx = dx;
              }
            }
          }

          let frameMin = Number.POSITIVE_INFINITY;
          let framePairs = 0;
          for (let i = 0; i < state.ashers.length; i += 1) {
            const a = state.ashers[i]!;
            if (a.hp <= 0) continue;
            for (let j = i + 1; j < state.ashers.length; j += 1) {
              const b = state.ashers[j]!;
              if (b.hp <= 0) continue;
              const ratio = Math.hypot(a.x - b.x, a.y - b.y) / (a.radius + b.radius);
              if (ratio < frameMin) frameMin = ratio;
              if (ratio < 0.55) {
                framePairs += 1;
                if (a.y >= 0 && b.y >= 0) {
                  visibleCrushPairTicks += 1;
                }
              }
              if (a.y >= 0 && b.y >= 0 && ratio < minVisibleRatio) {
                minVisibleRatio = ratio;
              }
              if (ratio < minAllRatio) {
                minAllRatio = ratio;
                worstPair = `${sc.label} t=${t} a=${a.id}(${a.kind}@${a.x.toFixed(1)},${a.y.toFixed(1)}) b=${b.id}(${b.kind}@${b.x.toFixed(1)},${b.y.toFixed(1)}) ratio=${ratio.toFixed(4)}`;
              }
            }
          }
          if (frameMin < 0.55) framesBelow055 += 1;
          if (framePairs > maxPairsBelow055) maxPairsBelow055 = framePairs;
        }

        return {
          minAllRatio,
          minVisibleRatio,
          framesBelow055,
          visibleCrushPairTicks,
          maxPairsBelow055,
          worstPair,
          worstDy,
          maxLatDx,
          remainingPending: state.tideState.pendingSpawns.length,
          spawnedCount: state.tideState.spawnedCount,
          totalToSpawn: state.tideState.totalToSpawn,
          hash: hashSimState(state),
        };
      };

      const runA = runScenario();
      const runB = runScenario();

      expect(runA.hash, `${sc.label} twin-run determinism`).toBe(runB.hash);
      expect(
        runA.remainingPending,
        `${sc.label} spawn starvation: ${runA.remainingPending} pending remaining (${runA.spawnedCount}/${runA.totalToSpawn})`,
      ).toBe(0);
      expect(runA.spawnedCount, `${sc.label} all scheduled spawns completed`).toBe(
        runA.totalToSpawn,
      );
      expect(
        runA.minAllRatio,
        `${sc.label} entry-line stacking (${runA.framesBelow055} frames < 0.55, peak ${runA.maxPairsBelow055} pairs, minVisible=${runA.minVisibleRatio.toFixed(4)}, visCrushPairs=${runA.visibleCrushPairTicks}): ${runA.worstPair}`,
      ).toBeGreaterThanOrEqual(0.55);
      expect(runA.framesBelow055, `${sc.label} zero <0.55 crush frames`).toBe(0);
      expect(runA.worstDy, `${sc.label} backward motion`).toBeGreaterThanOrEqual(-1e-6);
      expect(runA.maxLatDx, `${sc.label} lateral teleport`).toBeLessThanOrEqual(4.5);
    },
    30_000,
  );

  it('[R50-D1 Edge Guards] handles NaN/Infinity coordinates & radii, extreme narrow choke (0.05x) anti-starvation, and speed=0 dummy bypass cleanly', () => {
    // 1. Corrupted non-finite neighbor coordinates/radii must not block entry-line clearance or produce NaN spawns
    const nanState = createSimState(5011, {
      totalTides: 1,
      maxHp: 100_000,
      enableUpgrades: false,
      tideProvider: makeStaticFormationTide([
        {
          spec: { ...DEFAULT_ASHER_SPEC, id: 'clean_mover', speed: 45, radius: 16, maxHp: 500 },
          count: 4,
          spawnIntervalTicks: 1,
          startDelayTicks: 0,
        },
      ]),
    });
    nanState.ashers.push(
      {
        id: nanState.nextEntityId++,
        kind: 'corrupt_nan',
        name: 'corrupt_nan',
        archetype: DEFAULT_ASHER_SPEC.archetype,
        x: Number.NaN,
        y: Number.NaN,
        vx: 0,
        vy: 0,
        radius: Number.NaN,
        hp: 500,
        maxHp: 500,
        shield: 0,
        maxShield: 0,
        armor: 0,
        hardness: 0,
        speed: 45,
        contactDamage: 1,
        reward: 1,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
      },
      {
        id: nanState.nextEntityId++,
        kind: 'corrupt_inf',
        name: 'corrupt_inf',
        archetype: DEFAULT_ASHER_SPEC.archetype,
        x: TURRET_X,
        y: 0,
        vx: 0,
        vy: 0,
        radius: Number.POSITIVE_INFINITY,
        hp: 500,
        maxHp: 500,
        shield: 0,
        maxShield: 0,
        armor: 0,
        hardness: 0,
        speed: 45,
        contactDamage: 1,
        reward: 1,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
      },
    );
    for (let t = 0; t < 10; t += 1) {
      stepSim(nanState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    }
    const spawnedClean = nanState.ashers.filter((a) => a.kind === 'clean_mover');
    expect(spawnedClean.length).toBe(4);
    expect(nanState.tideState.pendingSpawns.length).toBe(0);
    for (const a of spawnedClean) {
      expect(Number.isFinite(a.x)).toBe(true);
      expect(Number.isFinite(a.y)).toBe(true);
      expect(a.x).toBeGreaterThanOrEqual(ROAD_LEFT + a.radius - 1e-6);
      expect(a.x).toBeLessThanOrEqual(ROAD_RIGHT - a.radius + 1e-6);
    }

    // 2. Extreme narrow choke (spawnWidthMultiplier = 0.05) never deadlocks or starves permanently
    const chokeState = createSimState(5012, {
      totalTides: 1,
      maxHp: 1_000_000,
      enableUpgrades: false,
      tideProvider: makeStaticFormationTide([
        {
          spec: { ...DEFAULT_ASHER_SPEC, id: 'choke_unit', speed: 40, radius: 16, maxHp: 500 },
          count: 16,
          spawnIntervalTicks: 1,
          startDelayTicks: 0,
        },
      ]),
    });
    chokeState.cardMods.spawnWidthMultiplier = 0.05;
    for (let t = 0; t < 900 && chokeState.phase === 'combat'; t += 1) {
      stepSim(chokeState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    }
    expect(chokeState.tideState.pendingSpawns.length).toBe(0);
    expect(chokeState.tideState.spawnedCount).toBe(16);
    for (const a of chokeState.ashers) {
      expect(Number.isFinite(a.x)).toBe(true);
      expect(Number.isFinite(a.y)).toBe(true);
      expect(a.x).toBeGreaterThanOrEqual(ROAD_LEFT + a.radius - 1e-6);
      expect(a.x).toBeLessThanOrEqual(ROAD_RIGHT - a.radius + 1e-6);
    }

    // 3. Stationary speed=0 free-lane dummies bypass the entry gate without deferral
    const dummyState = createSimState(5013, {
      totalTides: 1,
      maxHp: 1_000_000,
      enableUpgrades: false,
      tideProvider: makeStaticFormationTide([
        {
          spec: { ...DEFAULT_ASHER_SPEC, id: 'stat_dummy', speed: 0, radius: 20, maxHp: 500 },
          count: 20,
          spawnIntervalTicks: 1,
          startDelayTicks: 0,
        },
      ]),
    });
    for (let t = 0; t < 20; t += 1) {
      stepSim(dummyState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    }
    expect(dummyState.tideState.pendingSpawns.length).toBe(0);
    expect(dummyState.tideState.spawnedCount).toBe(20);
  });

  it('[R52-D3 600-Tick Force-Spawn Stampede] throttles and spreads timeout-forced spawns across narrow choke, full-road wall jam, and Boss corridor without collapse or starvation', () => {
    const computeMinPairRatio = (
      ashers: ReadonlyArray<{
        readonly id: number;
        readonly kind: string;
        readonly x: number;
        readonly y: number;
        readonly radius: number;
        readonly hp: number;
      }>,
    ): { readonly minRatio: number; readonly worstPair: string } => {
      let minRatio = Number.POSITIVE_INFINITY;
      let worstPair = '';
      for (let i = 0; i < ashers.length; i += 1) {
        const a = ashers[i]!;
        if (a.hp <= 0) continue;
        for (let j = i + 1; j < ashers.length; j += 1) {
          const b = ashers[j]!;
          if (b.hp <= 0) continue;
          const ratio = Math.hypot(a.x - b.x, a.y - b.y) / (a.radius + b.radius);
          if (ratio < minRatio) {
            minRatio = ratio;
            worstPair = `${a.id}(${a.kind}@${a.x.toFixed(2)},${a.y.toFixed(2)},r=${a.radius}) vs ${b.id}(${b.kind}@${b.x.toFixed(2)},${b.y.toFixed(2)},r=${b.radius}) ratio=${ratio.toFixed(4)}`;
          }
        }
      }
      return { minRatio, worstPair };
    };

    // Case A: Exact R52-D3 scenario — narrow choke (0.05x) + slow slag-aegis blocker at (270, -14) + 5 aged ash-dragger (spawnAtTick=0) at tideTick=600
    const runChokeStampede = (): {
      readonly firstTickSpawned: number;
      readonly firstTickRemaining: number;
      readonly firstTickMinRatio: number;
      readonly firstTickWorst: string;
      readonly overallMinRatio: number;
      readonly overallWorst: string;
      readonly finalRemaining: number;
      readonly finalSpawned: number;
      readonly worstDy: number;
      readonly maxLatDx: number;
      readonly hash: string;
    } => {
      const draggerSpec = makeDataAsherSpec('ash-dragger', 1);
      const aegisSpec = makeDataAsherSpec('slag-aegis', 1);
      const state = createSimState(5203, {
        totalTides: 1,
        maxHp: 1_000_000,
        enableUpgrades: false,
        tideProvider: makeStaticFormationTide([
          {
            spec: draggerSpec,
            count: 5,
            spawnIntervalTicks: 1,
            startDelayTicks: 0,
          },
        ]),
      });
      state.tideState.pendingSpawns = state.tideState.pendingSpawns.map((entry) => ({
        ...entry,
        spawnAtTick: 0,
      }));
      state.cardMods.spawnWidthMultiplier = 0.05;
      spawnAsherFromSpec(state, aegisSpec, TURRET_X, [], -14);
      state.tideState.tideTick = 600;

      stepTideSpawner(state, []);
      const firstTickSpawned = state.tideState.spawnedCount;
      const firstTickRemaining = state.tideState.pendingSpawns.length;
      const firstCheck = computeMinPairRatio(state.ashers);

      let overallMinRatio = firstCheck.minRatio;
      let overallWorst = firstCheck.worstPair;
      let worstDy = 0;
      let maxLatDx = 0;
      const prevPos = new Map<number, { x: number; y: number }>();

      for (let t = 0; t < 180 && state.phase === 'combat'; t += 1) {
        prevPos.clear();
        for (const a of state.ashers) {
          if (a.hp > 0) prevPos.set(a.id, { x: a.x, y: a.y });
        }
        stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
        for (const a of state.ashers) {
          if (a.hp <= 0) continue;
          expect(Number.isFinite(a.x)).toBe(true);
          expect(Number.isFinite(a.y)).toBe(true);
          expect(a.x).toBeGreaterThanOrEqual(ROAD_LEFT + a.radius - 1e-6);
          expect(a.x).toBeLessThanOrEqual(ROAD_RIGHT - a.radius + 1e-6);
          const prev = prevPos.get(a.id);
          if (prev !== undefined) {
            const dy = a.y - prev.y;
            if (dy < worstDy) worstDy = dy;
            const dx = Math.abs(a.x - prev.x);
            if (dx > maxLatDx) maxLatDx = dx;
          }
        }
        const check = computeMinPairRatio(state.ashers);
        if (check.minRatio < overallMinRatio) {
          overallMinRatio = check.minRatio;
          overallWorst = `t+${t}: ${check.worstPair}`;
        }
      }

      return {
        firstTickSpawned,
        firstTickRemaining,
        firstTickMinRatio: firstCheck.minRatio,
        firstTickWorst: firstCheck.worstPair,
        overallMinRatio,
        overallWorst,
        finalRemaining: state.tideState.pendingSpawns.length,
        finalSpawned: state.tideState.spawnedCount,
        worstDy,
        maxLatDx,
        hash: hashSimState(state),
      };
    };

    const chokeA = runChokeStampede();
    const chokeB = runChokeStampede();
    expect(chokeA.hash, 'R52-D3 Case A twin-run determinism').toBe(chokeB.hash);
    expect(chokeA.firstTickSpawned, 'R52-D3 Case A max 1 forced-timeout spawn per tick').toBe(1);
    expect(chokeA.firstTickRemaining, 'R52-D3 Case A remaining 4 stay FIFO').toBe(4);
    expect(
      chokeA.firstTickMinRatio,
      `R52-D3 Case A tick 600 minPairRatio: ${chokeA.firstTickWorst}`,
    ).toBeGreaterThanOrEqual(0.65);
    expect(
      chokeA.overallMinRatio,
      `R52-D3 Case A 180-tick minPairRatio: ${chokeA.overallWorst}`,
    ).toBeGreaterThanOrEqual(0.65);
    expect(chokeA.finalRemaining, 'R52-D3 Case A zero starvation').toBe(0);
    expect(chokeA.finalSpawned, 'R52-D3 Case A all 5 spawned').toBe(5);
    expect(chokeA.worstDy, 'R52-D3 Case A zero backward motion').toBeGreaterThanOrEqual(-1e-6);
    expect(chokeA.maxLatDx, 'R52-D3 Case A bounded lateral motion').toBeLessThanOrEqual(4.5);

    // Case B: Full-road-width saturated slow walls (slag-aegis / kiln-ram) + fast aged units (cinder-dart / ember-spitter)
    // marched through full stepSim(...) entry without offscreen or on-screen collision collapse
    const runWallMarchIn = (
      seed: number,
      wallKind: 'slag-aegis' | 'kiln-ram',
      agedKind: 'cinder-dart' | 'ember-spitter',
      agedCount: number,
      maxTicks: number,
    ): {
      readonly firstTickSpawned: number;
      readonly firstTickRemaining: number;
      readonly overallMinRatio: number;
      readonly overallWorst: string;
      readonly onscreenMinRatio: number;
      readonly onscreenWorst: string;
      readonly worstDy: number;
      readonly maxLatDx: number;
      readonly pending: number;
      readonly stillOffscreen: number;
      readonly spawned: number;
      readonly hash: string;
    } => {
      const agedSpec = makeDataAsherSpec(agedKind, 1);
      const wallSpec = makeDataAsherSpec(wallKind, 1);
      const state = createSimState(seed, {
        totalTides: 1,
        maxHp: 1_000_000,
        enableUpgrades: false,
        tideProvider: makeStaticFormationTide([
          {
            spec: agedSpec,
            count: agedCount,
            spawnIntervalTicks: 1,
            startDelayTicks: 0,
          },
        ]),
      });
      state.tideState.pendingSpawns = state.tideState.pendingSpawns.map((entry) => ({
        ...entry,
        spawnAtTick: 0,
      }));
      for (let k = 0; k <= 10; k += 1) {
        spawnAsherFromSpec(state, wallSpec, 70 + 40 * k, [], -12);
      }
      state.tideState.tideTick = 600;

      const prevPos = new Map<number, { x: number; y: number }>();
      let firstTickSpawned = 0;
      let firstTickRemaining = 0;
      let overallMinRatio = Number.POSITIVE_INFINITY;
      let overallWorst = '';
      let onscreenMinRatio = Number.POSITIVE_INFINITY;
      let onscreenWorst = '';
      let worstDy = 0;
      let maxLatDx = 0;
      let postEntryTicks = 0;

      for (let t = 0; t < maxTicks && state.phase === 'combat'; t += 1) {
        prevPos.clear();
        for (const a of state.ashers) {
          if (a.hp > 0) prevPos.set(a.id, { x: a.x, y: a.y });
        }
        stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
        if (t === 0) {
          firstTickSpawned = state.tideState.spawnedCount;
          firstTickRemaining = state.tideState.pendingSpawns.length;
        }
        let stillOffscreenNow = 0;
        for (const a of state.ashers) {
          if (a.hp <= 0) continue;
          expect(Number.isFinite(a.x)).toBe(true);
          expect(Number.isFinite(a.y)).toBe(true);
          expect(a.x).toBeGreaterThanOrEqual(ROAD_LEFT + a.radius - 1e-6);
          expect(a.x).toBeLessThanOrEqual(ROAD_RIGHT - a.radius + 1e-6);
          if (a.y < 0) stillOffscreenNow += 1;
          const prev = prevPos.get(a.id);
          if (prev !== undefined) {
            const dy = a.y - prev.y;
            if (dy < worstDy) worstDy = dy;
            const dx = Math.abs(a.x - prev.x);
            if (dx > maxLatDx) maxLatDx = dx;
          }
        }
        const check = computeMinPairRatio(state.ashers);
        if (check.minRatio < overallMinRatio) {
          overallMinRatio = check.minRatio;
          overallWorst = `t+${t}: ${check.worstPair}`;
        }
        const onscreenAshers = state.ashers.filter((a) => a.hp > 0 && a.y >= 0);
        if (onscreenAshers.length >= 2) {
          const onscreenCheck = computeMinPairRatio(onscreenAshers);
          if (onscreenCheck.minRatio < onscreenMinRatio) {
            onscreenMinRatio = onscreenCheck.minRatio;
            onscreenWorst = `t+${t}: ${onscreenCheck.worstPair}`;
          }
        }
        if (state.tideState.pendingSpawns.length === 0 && stillOffscreenNow === 0) {
          postEntryTicks += 1;
          if (postEntryTicks >= 90) {
            break;
          }
        }
      }

      const stillOffscreen = state.ashers.filter((a) => a.hp > 0 && a.y < 0).length;
      return {
        firstTickSpawned,
        firstTickRemaining,
        overallMinRatio,
        overallWorst,
        onscreenMinRatio,
        onscreenWorst,
        worstDy,
        maxLatDx,
        pending: state.tideState.pendingSpawns.length,
        stillOffscreen,
        spawned: state.tideState.spawnedCount,
        hash: hashSimState(state),
      };
    };

    const wallScenarios = [
      {
        label: 'slag-aegis wall + 24 cinder-dart (multi-row offscreen queue)',
        seed: 5204,
        wallKind: 'slag-aegis' as const,
        agedKind: 'cinder-dart' as const,
        agedCount: 24,
        maxTicks: 540,
      },
      {
        label: 'kiln-ram wall + 12 ember-spitter',
        seed: 5206,
        wallKind: 'kiln-ram' as const,
        agedKind: 'ember-spitter' as const,
        agedCount: 12,
        maxTicks: 600,
      },
      {
        label: 'kiln-ram wall + 25 cinder-dart (R3 P1-1)',
        seed: 5212,
        wallKind: 'kiln-ram' as const,
        agedKind: 'cinder-dart' as const,
        agedCount: 25,
        maxTicks: 600,
      },
    ];
    for (const sc of wallScenarios) {
      const runA = runWallMarchIn(sc.seed, sc.wallKind, sc.agedKind, sc.agedCount, sc.maxTicks);
      const runB = runWallMarchIn(sc.seed, sc.wallKind, sc.agedKind, sc.agedCount, sc.maxTicks);
      expect(runA.hash, `R52-D3 Case B (${sc.label}) twin-run determinism`).toBe(runB.hash);
      expect(
        runA.firstTickSpawned,
        `R52-D3 Case B (${sc.label}) max 1 forced-timeout spawn on tick 600`,
      ).toBe(1);
      expect(
        runA.firstTickRemaining,
        `R52-D3 Case B (${sc.label}) remaining ${sc.agedCount - 1} stay FIFO`,
      ).toBe(sc.agedCount - 1);
      expect(runA.pending, `R52-D3 Case B (${sc.label}) zero pending starvation`).toBe(0);
      expect(runA.spawned, `R52-D3 Case B (${sc.label}) all spawned`).toBe(sc.agedCount);
      expect(
        runA.stillOffscreen,
        `R52-D3 Case B (${sc.label}) all units marched onscreen (y >= 0)`,
      ).toBe(0);
      expect(
        runA.overallMinRatio,
        `R52-D3 Case B (${sc.label}) overall minPairRatio: ${runA.overallWorst}`,
      ).toBeGreaterThanOrEqual(0.65);
      expect(
        runA.onscreenMinRatio,
        `R52-D3 Case B (${sc.label}) onscreen(y>=0) minPairRatio: ${runA.onscreenWorst}`,
      ).toBeGreaterThanOrEqual(0.65);
      expect(
        runA.worstDy,
        `R52-D3 Case B (${sc.label}) zero backward motion`,
      ).toBeGreaterThanOrEqual(-1e-6);
      expect(
        runA.maxLatDx,
        `R52-D3 Case B (${sc.label}) bounded lateral motion`,
      ).toBeLessThanOrEqual(4.5);
    }

    // Case C: Boss corridor active with both flanks blocked + fast aged units (6 ember-spitter / 12 cinder-dart)
    // marched through full stepSim(...), PLUS same-tick Boss & explicit-lane non-starvation after forcedByTimeout sets queueBlocked=true
    const runBossCorridorMarchIn = (
      seed: number,
      agedKind: 'ember-spitter' | 'cinder-dart',
      agedCount: number,
      bossSpawnAtTick: number,
      maxTicks: number,
      flankKind: 'slag-aegis' | 'kiln-ram' = 'slag-aegis',
    ): {
      readonly firstTickNonBossSpawned: number;
      readonly firstTickBossSpawned: boolean;
      readonly firstTickRemaining: number;
      readonly overallMinRatio: number;
      readonly overallWorst: string;
      readonly onscreenMinRatio: number;
      readonly onscreenWorst: string;
      readonly worstDy: number;
      readonly maxLatDx: number;
      readonly pending: number;
      readonly stillOffscreen: number;
      readonly hash: string;
    } => {
      const agedSpec = makeDataAsherSpec(agedKind, 1);
      const flankSpec = makeDataAsherSpec(flankKind, 1);
      const bossSpec = makeWardenSpec(5);
      const state = createSimState(seed, {
        totalTides: 1,
        maxHp: 1_000_000,
        enableUpgrades: false,
        tideProvider: makeStaticFormationTide([
          {
            spec: agedSpec,
            count: agedCount,
            spawnIntervalTicks: 1,
            startDelayTicks: 0,
          },
        ]),
      });
      state.tideState.pendingSpawns = [
        ...state.tideState.pendingSpawns.map((entry) => ({ ...entry, spawnAtTick: 0 })),
        { spawnAtTick: bossSpawnAtTick, spec: bossSpec, laneX: TURRET_X },
      ];
      state.tideState.totalToSpawn = state.tideState.pendingSpawns.length;
      state.tideState.bossWarningTicksLeft = Math.max(1, bossSpawnAtTick - 600);
      state.tideState.bossWarningName = bossSpec.name;
      for (const bx of [70, 110, 150, 390, 430, 470]) {
        spawnAsherFromSpec(state, flankSpec, bx, [], -12);
      }
      state.tideState.tideTick = 600;

      const prevPos = new Map<number, { x: number; y: number }>();
      let firstTickNonBossSpawned = 0;
      let firstTickBossSpawned = false;
      let firstTickRemaining = 0;
      let overallMinRatio = Number.POSITIVE_INFINITY;
      let overallWorst = '';
      let onscreenMinRatio = Number.POSITIVE_INFINITY;
      let onscreenWorst = '';
      let worstDy = 0;
      let maxLatDx = 0;
      let postEntryTicks = 0;

      for (let t = 0; t < maxTicks && state.phase === 'combat'; t += 1) {
        prevPos.clear();
        for (const a of state.ashers) {
          if (a.hp > 0) prevPos.set(a.id, { x: a.x, y: a.y });
        }
        stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
        if (t === 0) {
          firstTickBossSpawned = state.ashers.some((a) => a.isBoss);
          firstTickNonBossSpawned = state.ashers.filter((a) => a.kind === agedKind).length;
          firstTickRemaining = state.tideState.pendingSpawns.length;
        }
        let stillOffscreenNow = 0;
        for (const a of state.ashers) {
          if (a.hp <= 0) continue;
          expect(Number.isFinite(a.x)).toBe(true);
          expect(Number.isFinite(a.y)).toBe(true);
          expect(a.x).toBeGreaterThanOrEqual(ROAD_LEFT + a.radius - 1e-6);
          expect(a.x).toBeLessThanOrEqual(ROAD_RIGHT - a.radius + 1e-6);
          if (a.y < 0) stillOffscreenNow += 1;
          const prev = prevPos.get(a.id);
          if (prev !== undefined) {
            const dy = a.y - prev.y;
            if (dy < worstDy) worstDy = dy;
            const dx = Math.abs(a.x - prev.x);
            if (dx > maxLatDx) maxLatDx = dx;
          } else if (a.kind === agedKind && t < agedCount) {
            expect(
              Math.abs(a.x - TURRET_X),
              `R52-D3 Case C (${agedKind}) unit ${a.id} violated Boss corridor on spawn tick t+${t} at x=${a.x.toFixed(2)}`,
            ).toBeGreaterThanOrEqual(BOSS_CORRIDOR_HALF_WIDTH + a.radius - 4.0 - 1e-6);
          }
        }
        const check = computeMinPairRatio(state.ashers);
        if (check.minRatio < overallMinRatio) {
          overallMinRatio = check.minRatio;
          overallWorst = `t+${t}: ${check.worstPair}`;
        }
        const onscreenAshers = state.ashers.filter((a) => a.hp > 0 && a.y >= 0);
        if (onscreenAshers.length >= 2) {
          const onscreenCheck = computeMinPairRatio(onscreenAshers);
          if (onscreenCheck.minRatio < onscreenMinRatio) {
            onscreenMinRatio = onscreenCheck.minRatio;
            onscreenWorst = `t+${t}: ${onscreenCheck.worstPair}`;
          }
        }
        if (state.tideState.pendingSpawns.length === 0 && stillOffscreenNow === 0) {
          postEntryTicks += 1;
          if (postEntryTicks >= 90) {
            break;
          }
        }
      }

      const stillOffscreen = state.ashers.filter((a) => a.hp > 0 && a.y < 0).length;
      return {
        firstTickNonBossSpawned,
        firstTickBossSpawned,
        firstTickRemaining,
        overallMinRatio,
        overallWorst,
        onscreenMinRatio,
        onscreenWorst,
        worstDy,
        maxLatDx,
        pending: state.tideState.pendingSpawns.length,
        stillOffscreen,
        hash: hashSimState(state),
      };
    };

    const corridorSpitterA = runBossCorridorMarchIn(5205, 'ember-spitter', 6, 600, 540);
    const corridorSpitterB = runBossCorridorMarchIn(5205, 'ember-spitter', 6, 600, 540);
    expect(corridorSpitterA.hash, 'R52-D3 Case C (6 ember-spitter) twin-run determinism').toBe(
      corridorSpitterB.hash,
    );
    expect(
      corridorSpitterA.firstTickNonBossSpawned,
      'R52-D3 Case C (6 ember-spitter) max 1 forced-timeout spawn on tick 600',
    ).toBe(1);
    expect(
      corridorSpitterA.firstTickBossSpawned,
      'R52-D3 Case C same-tick Boss (spawnAtTick=600) MUST NOT be delayed by forcedByTimeout queueBlocked=true',
    ).toBe(true);
    expect(
      corridorSpitterA.firstTickRemaining,
      'R52-D3 Case C remaining 5 aged ember-spitter stay queued while Boss spawned on tick 600',
    ).toBe(5);
    expect(corridorSpitterA.pending, 'R52-D3 Case C (6 ember-spitter) pending === 0').toBe(0);
    expect(
      corridorSpitterA.stillOffscreen,
      'R52-D3 Case C (6 ember-spitter) stillOffscreen === 0',
    ).toBe(0);
    expect(
      corridorSpitterA.overallMinRatio,
      `R52-D3 Case C (6 ember-spitter) overall minPairRatio: ${corridorSpitterA.overallWorst}`,
    ).toBeGreaterThanOrEqual(0.65);
    expect(
      corridorSpitterA.onscreenMinRatio,
      `R52-D3 Case C (6 ember-spitter) onscreen(y>=0) minPairRatio: ${corridorSpitterA.onscreenWorst}`,
    ).toBeGreaterThanOrEqual(0.65);
    expect(
      corridorSpitterA.worstDy,
      'R52-D3 Case C (6 ember-spitter) zero backward motion',
    ).toBeGreaterThanOrEqual(-1e-6);
    expect(
      corridorSpitterA.maxLatDx,
      'R52-D3 Case C (6 ember-spitter) bounded lateral motion',
    ).toBeLessThanOrEqual(4.5);

    const corridorDartA = runBossCorridorMarchIn(5207, 'cinder-dart', 12, 650, 600);
    const corridorDartB = runBossCorridorMarchIn(5207, 'cinder-dart', 12, 650, 600);
    expect(corridorDartA.hash, 'R52-D3 Case C (12 cinder-dart) twin-run determinism').toBe(
      corridorDartB.hash,
    );
    expect(
      corridorDartA.firstTickNonBossSpawned,
      'R52-D3 Case C (12 cinder-dart) max 1 forced-timeout spawn on tick 600',
    ).toBe(1);
    expect(corridorDartA.pending, 'R52-D3 Case C (12 cinder-dart) pending === 0').toBe(0);
    expect(
      corridorDartA.stillOffscreen,
      'R52-D3 Case C (12 cinder-dart) stillOffscreen === 0',
    ).toBe(0);
    expect(
      corridorDartA.overallMinRatio,
      `R52-D3 Case C (12 cinder-dart) overall minPairRatio: ${corridorDartA.overallWorst}`,
    ).toBeGreaterThanOrEqual(0.65);
    expect(
      corridorDartA.onscreenMinRatio,
      `R52-D3 Case C (12 cinder-dart) onscreen(y>=0) minPairRatio: ${corridorDartA.onscreenWorst}`,
    ).toBeGreaterThanOrEqual(0.65);
    expect(
      corridorDartA.worstDy,
      'R52-D3 Case C (12 cinder-dart) zero backward motion',
    ).toBeGreaterThanOrEqual(-1e-6);
    expect(
      corridorDartA.maxLatDx,
      'R52-D3 Case C (12 cinder-dart) bounded lateral motion',
    ).toBeLessThanOrEqual(4.5);

    const corridorR3Scenarios = [
      {
        label: 'Boss650 + 15 ember-spitter (R3 P1-1)',
        seed: 5304,
        agedKind: 'ember-spitter' as const,
        agedCount: 15,
        bossSpawnAtTick: 650,
        maxTicks: 660,
        flankKind: 'slag-aegis' as const,
      },
      {
        label: 'kiln-ram flanks + 12 ember-spitter (R3 P1-1)',
        seed: 5702,
        agedKind: 'ember-spitter' as const,
        agedCount: 12,
        bossSpawnAtTick: 650,
        maxTicks: 660,
        flankKind: 'kiln-ram' as const,
      },
    ];
    for (const sc of corridorR3Scenarios) {
      const runA = runBossCorridorMarchIn(
        sc.seed,
        sc.agedKind,
        sc.agedCount,
        sc.bossSpawnAtTick,
        sc.maxTicks,
        sc.flankKind,
      );
      const runB = runBossCorridorMarchIn(
        sc.seed,
        sc.agedKind,
        sc.agedCount,
        sc.bossSpawnAtTick,
        sc.maxTicks,
        sc.flankKind,
      );
      expect(runA.hash, `R52-D3 Case C (${sc.label}) twin-run determinism`).toBe(runB.hash);
      expect(
        runA.firstTickNonBossSpawned,
        `R52-D3 Case C (${sc.label}) max 1 forced-timeout spawn on tick 600`,
      ).toBe(1);
      expect(runA.pending, `R52-D3 Case C (${sc.label}) pending === 0`).toBe(0);
      expect(runA.stillOffscreen, `R52-D3 Case C (${sc.label}) stillOffscreen === 0`).toBe(0);
      expect(
        runA.overallMinRatio,
        `R52-D3 Case C (${sc.label}) overall minPairRatio: ${runA.overallWorst}`,
      ).toBeGreaterThanOrEqual(0.65);
      expect(
        runA.onscreenMinRatio,
        `R52-D3 Case C (${sc.label}) onscreen(y>=0) minPairRatio: ${runA.onscreenWorst}`,
      ).toBeGreaterThanOrEqual(0.65);
      expect(
        runA.worstDy,
        `R52-D3 Case C (${sc.label}) zero backward motion`,
      ).toBeGreaterThanOrEqual(-1e-6);
      expect(
        runA.maxLatDx,
        `R52-D3 Case C (${sc.label}) bounded lateral motion`,
      ).toBeLessThanOrEqual(4.5);
    }

    // Explicit same-tick Boss + explicit-lane (laneX !== null) non-starvation check when forcedByTimeout sets queueBlocked=true on tick 600
    const sameTickState = createSimState(5208, {
      totalTides: 1,
      maxHp: 1_000_000,
      enableUpgrades: false,
      tideProvider: makeStaticFormationTide([
        {
          spec: makeDataAsherSpec('ash-dragger', 1),
          count: 2,
          spawnIntervalTicks: 1,
          startDelayTicks: 0,
        },
      ]),
    });
    const explicitLaneSpec = makeDataAsherSpec('cinder-dart', 1);
    const sameTickBossSpec = makeWardenSpec(5);
    sameTickState.tideState.pendingSpawns = [
      ...sameTickState.tideState.pendingSpawns.map((entry) => ({ ...entry, spawnAtTick: 0 })),
      { spawnAtTick: 600, spec: explicitLaneSpec, laneX: HIGHWAY_LANES[0]! },
      { spawnAtTick: 600, spec: sameTickBossSpec, laneX: TURRET_X },
    ];
    sameTickState.tideState.totalToSpawn = sameTickState.tideState.pendingSpawns.length;
    sameTickState.cardMods.spawnWidthMultiplier = 0.05;
    spawnAsherFromSpec(sameTickState, makeDataAsherSpec('slag-aegis', 1), TURRET_X, [], -14);
    sameTickState.tideState.tideTick = 600;
    stepTideSpawner(sameTickState, []);
    expect(
      sameTickState.tideState.spawnedCount,
      'R52-D3 Case C tick 600: 1 forcedByTimeout + 1 explicit-lane + 1 Boss all spawn on tick 600',
    ).toBe(3);
    expect(
      sameTickState.tideState.pendingSpawns.length,
      'R52-D3 Case C tick 600: only 2nd aged free-lane entry stays deferred by queueBlocked',
    ).toBe(1);
    expect(sameTickState.tideState.pendingSpawns[0]!.laneX).toBeNull();
    expect(sameTickState.tideState.pendingSpawns[0]!.spec.isBoss).toBeFalsy();
    const expectedExplicitX = TURRET_X + (HIGHWAY_LANES[0]! - TURRET_X) * 0.05;
    expect(
      sameTickState.ashers.some(
        (a) => a.kind === 'cinder-dart' && Math.abs(a.x - expectedExplicitX) < 1e-6,
      ),
      'R52-D3 Case C explicit-lane (laneX !== null) entry spawned on tick 600 without delay',
    ).toBe(true);
    expect(
      sameTickState.ashers.some((a) => a.isBoss),
      'R52-D3 Case C Boss entry spawned on tick 600 without delay',
    ).toBe(true);
  });

  it('[R52-D3 P1-2 Offscreen Staged Lifecycle] clears offscreenStaged once on-screen (y > 0) and causes 0.000 px divergence on subsequent normal tides', () => {
    // 1. Controlled tide: parked unit at y=500 with offscreenStaged=true clears on tick 1
    // and causes 0 divergence on subsequent dense normal spawns vs offscreenStaged=undefined.
    const runControlledTide = (
      startFlagged: boolean,
    ): {
      readonly clearedAfterTick1: boolean;
      readonly hash: string;
      readonly positions: ReadonlyArray<{ readonly id: number; readonly x: number; readonly y: number }>;
    } => {
      const dartSpec = makeDataAsherSpec('cinder-dart', 1);
      const state = createSimState(5290, {
        totalTides: 1,
        maxHp: 1_000_000,
        enableUpgrades: false,
        tideProvider: makeStaticFormationTide([
          {
            spec: dartSpec,
            count: 18,
            spawnIntervalTicks: 2,
            startDelayTicks: 0,
          },
        ]),
      });
      const parked = spawnAsherFromSpec(
        state,
        makeDataAsherSpec('ash-dragger', 1),
        TURRET_X,
        [],
        500,
      );
      if (startFlagged) {
        parked.offscreenStaged = true;
      }

      let clearedAfterTick1 = false;
      for (let t = 0; t < 120 && state.phase === 'combat'; t += 1) {
        stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
        if (t === 0) {
          clearedAfterTick1 = parked.offscreenStaged === undefined;
        }
      }
      return {
        clearedAfterTick1,
        hash: hashSimState(state),
        positions: state.ashers.map((a) => ({ id: a.id, x: a.x, y: a.y })),
      };
    };

    const ctrlNormal = runControlledTide(false);
    const ctrlFlagged = runControlledTide(true);
    expect(
      ctrlFlagged.clearedAfterTick1,
      'P1-2 controlled tide: offscreenStaged clears immediately on tick 1 when y=500 > 0',
    ).toBe(true);
    expect(
      ctrlFlagged.positions.length,
      'P1-2 controlled tide: identical unit counts',
    ).toBe(ctrlNormal.positions.length);
    let ctrlMaxDiff = 0;
    for (let i = 0; i < ctrlNormal.positions.length; i += 1) {
      const a = ctrlNormal.positions[i]!;
      const b = ctrlFlagged.positions[i]!;
      expect(b.id).toBe(a.id);
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (d > ctrlMaxDiff) ctrlMaxDiff = d;
    }
    expect(ctrlMaxDiff, 'P1-2 controlled tide: 0.000 px divergence').toBe(0);
    expect(ctrlFlagged.hash, 'P1-2 controlled tide: bit-identical final hash').toBe(ctrlNormal.hash);

    // 2. Sole unit at y=500 (asherLen === 1 early-return path) & staged unit crossing y=0 -> y>0
    const soleState = createSimState(5291, {
      totalTides: 1,
      maxHp: 1_000_000,
      enableUpgrades: false,
      tideProvider: makeStaticFormationTide([]),
    });
    const sole = spawnAsherFromSpec(
      soleState,
      makeDataAsherSpec('ash-dragger', 1),
      TURRET_X,
      [],
      500,
    );
    sole.offscreenStaged = true;
    stepSim(soleState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(
      sole.offscreenStaged,
      'P1-2 sole unit at y=500 clears offscreenStaged on next tick',
    ).toBeUndefined();

    const crossingState = createSimState(5292, {
      totalTides: 1,
      maxHp: 1_000_000,
      enableUpgrades: false,
      tideProvider: makeStaticFormationTide([]),
    });
    const crosser = spawnAsherFromSpec(
      crossingState,
      makeDataAsherSpec('cinder-dart', 1),
      TURRET_X,
      [],
      -20,
      true,
    );
    expect(crosser.offscreenStaged).toBe(true);
    let sawStillOffscreenFlagged = false;
    let sawClearedOnscreen = false;
    for (let t = 0; t < 60 && crossingState.phase === 'combat'; t += 1) {
      stepSim(crossingState, { aimX: TURRET_X, aimY: 200, holdFire: false });
      if (crosser.y <= 0) {
        expect(crosser.offscreenStaged).toBe(true);
        sawStillOffscreenFlagged = true;
      } else {
        expect(crosser.offscreenStaged).toBeUndefined();
        sawClearedOnscreen = true;
        break;
      }
    }
    expect(sawStillOffscreenFlagged).toBe(true);
    expect(sawClearedOnscreen).toBe(true);

    // 3. T12 seed=7 with 1 downscreen unit at y=500 starting with offscreenStaged=true vs undefined -> bit-identical after 120 ticks
    const runT12Downscreen = (
      startFlagged: boolean,
    ): {
      readonly clearedAfterTick1: boolean;
      readonly hash: string;
      readonly positions: ReadonlyArray<{ readonly id: number; readonly x: number; readonly y: number }>;
    } => {
      const state = createSimState(7, {
        startTide: 12,
        totalTides: 12,
        maxHp: 1_000_000,
        enableUpgrades: false,
      });
      const parked = spawnAsherFromSpec(
        state,
        makeDataAsherSpec('ash-dragger', 1),
        TURRET_X,
        [],
        500,
      );
      if (startFlagged) {
        parked.offscreenStaged = true;
      }
      let clearedAfterTick1 = false;
      for (let t = 0; t < 120 && state.phase === 'combat'; t += 1) {
        stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
        if (t === 0) {
          clearedAfterTick1 = parked.offscreenStaged === undefined;
        }
      }
      return {
        clearedAfterTick1,
        hash: hashSimState(state),
        positions: state.ashers.map((a) => ({ id: a.id, x: a.x, y: a.y })),
      };
    };

    const t12Normal = runT12Downscreen(false);
    const t12Flagged = runT12Downscreen(true);
    expect(
      t12Flagged.clearedAfterTick1,
      'P1-2 T12 seed=7: parked unit at y=500 clears offscreenStaged immediately on tick 1',
    ).toBe(true);
    expect(t12Flagged.positions.length).toBe(t12Normal.positions.length);
    let t12MaxDiff = 0;
    for (let i = 0; i < t12Normal.positions.length; i += 1) {
      const a = t12Normal.positions[i]!;
      const b = t12Flagged.positions[i]!;
      expect(b.id).toBe(a.id);
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (d > t12MaxDiff) t12MaxDiff = d;
    }
    expect(t12MaxDiff, 'P1-2 T12 seed=7: 0.000 px divergence over 120 ticks').toBe(0);
    expect(t12Flagged.hash, 'P1-2 T12 seed=7: bit-identical hash after 120 ticks').toBe(
      t12Normal.hash,
    );
  });

  it('[R52-D4 On-Time Heterogeneous Radius Entry Fallback] prevents slag-aegis (r=20) from spawning at 0.6335 overlap beside 11 ash-mite (r=10) when right flank is open', () => {
    const runD4 = (): {
      readonly aegisX: number;
      readonly aegisY: number;
      readonly minPairRatio: number;
      readonly hash: string;
    } => {
      const aegisSpec = makeDataAsherSpec('slag-aegis', 1);
      const miteSpec = makeDataAsherSpec('ash-mite', 1);
      const state = createSimState(411, {
        totalTides: 1,
        maxHp: 1_000_000,
        enableUpgrades: false,
        tideProvider: makeStaticFormationTide([
          {
            spec: aegisSpec,
            count: 1,
            spawnIntervalTicks: 1,
            startDelayTicks: 0,
          },
        ]),
      });
      for (let k = 0; k <= 10; k += 1) {
        spawnAsherFromSpec(state, miteSpec, 70 + 34 * k, [], -20);
      }
      stepTideSpawner(state, []);
      const aegis = state.ashers.find((a) => a.kind === 'slag-aegis');
      expect(aegis).toBeDefined();
      let minPairRatio = Number.POSITIVE_INFINITY;
      for (const other of state.ashers) {
        if (other === aegis) continue;
        const ratio =
          Math.hypot(aegis!.x - other.x, aegis!.y - other.y) / (aegis!.radius + other.radius);
        if (ratio < minPairRatio) {
          minPairRatio = ratio;
        }
      }
      return {
        aegisX: aegis!.x,
        aegisY: aegis!.y,
        minPairRatio,
        hash: hashSimState(state),
      };
    };

    const runA = runD4();
    const runB = runD4();
    expect(runA.hash, 'R52-D4 twin-run determinism').toBe(runB.hash);
    expect(runA.aegisX).toBeGreaterThanOrEqual(ROAD_LEFT + 20 - 1e-6);
    expect(runA.aegisX).toBeLessThanOrEqual(ROAD_RIGHT - 20 + 1e-6);
    expect(
      runA.minPairRatio,
      `R52-D4 slag-aegis spawned at x=${runA.aegisX.toFixed(2)}, y=${runA.aegisY.toFixed(2)} with ratio=${runA.minPairRatio.toFixed(4)}`,
    ).toBeGreaterThanOrEqual(0.85);
  });

  const runDeadlockProbe = (
    seed: number,
    setup: (state: ReturnType<typeof createSimState>) => void,
  ): {
    readonly stillOffscreen: number;
    readonly stillStagedFlagged: number;
    readonly minRamY: number;
    readonly minPairRatio: number;
    readonly worstPair: string;
    readonly worstDy: number;
    readonly hash: string;
  } => {
    const state = createSimState(seed, {
      totalTides: 1,
      maxHp: 1_000_000,
      enableUpgrades: false,
      tideProvider: makeStaticFormationTide([]),
    });
    setup(state);

    let minPairRatio = Number.POSITIVE_INFINITY;
    let worstPair = '';
    let worstDy = 0;

    for (let t = 0; t < 240 && state.phase === 'combat'; t += 1) {
      const prevYById = new Map<number, number>();
      for (const a of state.ashers) {
        if (a.hp > 0) prevYById.set(a.id, a.y);
      }
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      for (const a of state.ashers) {
        if (a.hp <= 0) continue;
        const prevY = prevYById.get(a.id);
        if (prevY !== undefined) {
          const dy = a.y - prevY;
          if (dy < worstDy) worstDy = dy;
        }
      }
      for (let i = 0; i < state.ashers.length; i += 1) {
        const a = state.ashers[i]!;
        if (a.hp <= 0) continue;
        for (let j = i + 1; j < state.ashers.length; j += 1) {
          const b = state.ashers[j]!;
          if (b.hp <= 0) continue;
          const ratio = Math.hypot(a.x - b.x, a.y - b.y) / (a.radius + b.radius);
          if (ratio < minPairRatio) {
            minPairRatio = ratio;
            worstPair = `t+${t}: ${a.id}(${a.kind}@${a.x.toFixed(2)},${a.y.toFixed(2)}) vs ${b.id}(${b.kind}@${b.x.toFixed(2)},${b.y.toFixed(2)}) ratio=${ratio.toFixed(4)}`;
          }
        }
      }
    }

    const living = state.ashers.filter((a) => a.hp > 0);
    const rams = living.filter((a) => a.kind === 'kiln-ram');
    const minRamY = rams.reduce((min, a) => (a.y < min ? a.y : min), Number.POSITIVE_INFINITY);
    return {
      stillOffscreen: living.filter((a) => a.y <= 0).length,
      stillStagedFlagged: living.filter((a) => a.offscreenStaged === true).length,
      minRamY,
      minPairRatio,
      worstPair,
      worstDy,
      hash: hashSimState(state),
    };
  };

  it('[R52-D3 R4 P1-1 Repro #1] resolves staged cinder-dart (y=-0.50, id=1..8) behind kiln-ram (y=0.05, id=9..17) without circular-yield deadlock', () => {
    const dartSpec = makeDataAsherSpec('cinder-dart', 1);
    const ramSpec = makeDataAsherSpec('kiln-ram', 1);
    const setupRepro1 = (state: ReturnType<typeof createSimState>): void => {
      for (let k = 0; k < 8; k += 1) {
        const d = spawnAsherFromSpec(state, dartSpec, 93 + 50 * k, [], -0.5);
        d.offscreenStaged = true;
        expect(d.id).toBe(k + 1);
      }
      for (let k = 0; k < 9; k += 1) {
        const r = spawnAsherFromSpec(state, ramSpec, 68 + 50 * k, [], 0.05);
        expect(r.id).toBe(9 + k);
      }
    };
    const r1A = runDeadlockProbe(5401, setupRepro1);
    const r1B = runDeadlockProbe(5401, setupRepro1);
    expect(r1A.hash, 'R4 P1-1 Repro #1 twin-run determinism').toBe(r1B.hash);
    expect(r1A.stillOffscreen, 'R4 P1-1 Repro #1: all staged units enter onscreen (stillOffscreen === 0)').toBe(0);
    expect(r1A.stillStagedFlagged, 'R4 P1-1 Repro #1: offscreenStaged cleared once onscreen').toBe(0);
    expect(r1A.minRamY, 'R4 P1-1 Repro #1: all kiln-ram advance past y > 20 within 240 ticks').toBeGreaterThan(20);
    expect(r1A.minPairRatio, `R4 P1-1 Repro #1 minPairRatio: ${r1A.worstPair}`).toBeGreaterThanOrEqual(0.65);
    expect(r1A.worstDy, 'R4 P1-1 Repro #1: zero backward motion').toBeGreaterThanOrEqual(-1e-6);
  });

  it('[R52-D3 R4 P1-1 Repro #2] resolves both-rows-offscreen staged cinder-dart (y=-0.80, id=1..8) and kiln-ram (y=-0.10, id=9..17) without deadlock', () => {
    const dartSpec = makeDataAsherSpec('cinder-dart', 1);
    const ramSpec = makeDataAsherSpec('kiln-ram', 1);
    const setupRepro2 = (state: ReturnType<typeof createSimState>): void => {
      for (let k = 0; k < 8; k += 1) {
        const d = spawnAsherFromSpec(state, dartSpec, 93 + 50 * k, [], -0.8);
        d.offscreenStaged = true;
        expect(d.id).toBe(k + 1);
      }
      for (let k = 0; k < 9; k += 1) {
        const r = spawnAsherFromSpec(state, ramSpec, 68 + 50 * k, [], -0.1);
        r.offscreenStaged = true;
        expect(r.id).toBe(9 + k);
      }
    };
    const r2A = runDeadlockProbe(5402, setupRepro2);
    const r2B = runDeadlockProbe(5402, setupRepro2);
    expect(r2A.hash, 'R4 P1-1 Repro #2 twin-run determinism').toBe(r2B.hash);
    expect(r2A.stillOffscreen, 'R4 P1-1 Repro #2: all staged units enter onscreen (stillOffscreen === 0)').toBe(0);
    expect(r2A.stillStagedFlagged, 'R4 P1-1 Repro #2: offscreenStaged cleared once onscreen').toBe(0);
    expect(r2A.minRamY, 'R4 P1-1 Repro #2: all kiln-ram advance past y > 20 within 240 ticks').toBeGreaterThan(20);
    expect(r2A.minPairRatio, `R4 P1-1 Repro #2 minPairRatio: ${r2A.worstPair}`).toBeGreaterThanOrEqual(0.65);
    expect(r2A.worstDy, 'R4 P1-1 Repro #2: zero backward motion').toBeGreaterThanOrEqual(-1e-6);
  });

  it('[R52-D3 R4 P1-1 Repro #3] resolves bId > aId fast leapfrog (kiln-ram id=1..11 at y=0.05 + staged cinder-dart id=12..23 at y=-0.50, speed=260) without mutual-braking deadlock', () => {
    const fastDartSpec = { ...makeDataAsherSpec('cinder-dart', 1), speed: 260 };
    const ramSpec = makeDataAsherSpec('kiln-ram', 1);
    const setupRepro3 = (state: ReturnType<typeof createSimState>): void => {
      for (let k = 0; k < 11; k += 1) {
        const r = spawnAsherFromSpec(state, ramSpec, 80 + 38 * k, [], 0.05);
        expect(r.id).toBe(k + 1);
      }
      for (let k = 0; k < 12; k += 1) {
        const d = spawnAsherFromSpec(state, fastDartSpec, 61 + 38 * k, [], -0.5);
        d.offscreenStaged = true;
        expect(d.id).toBe(12 + k);
      }
    };
    const r3A = runDeadlockProbe(5403, setupRepro3);
    const r3B = runDeadlockProbe(5403, setupRepro3);
    expect(r3A.hash, 'R4 P1-1 Repro #3 twin-run determinism').toBe(r3B.hash);
    expect(r3A.stillOffscreen, 'R4 P1-1 Repro #3: all staged units enter onscreen (stillOffscreen === 0)').toBe(0);
    expect(r3A.stillStagedFlagged, 'R4 P1-1 Repro #3: offscreenStaged cleared once onscreen').toBe(0);
    expect(r3A.minRamY, 'R4 P1-1 Repro #3: all kiln-ram advance past y > 20 within 240 ticks').toBeGreaterThan(20);
    expect(r3A.minPairRatio, `R4 P1-1 Repro #3 minPairRatio: ${r3A.worstPair}`).toBeGreaterThanOrEqual(0.65);
    expect(r3A.worstDy, 'R4 P1-1 Repro #3: zero backward motion').toBeGreaterThanOrEqual(-1e-6);
  });

  it('[R58-D3 Heterogeneous Fallback Pair-Ratio Ranking] prevents raw pixel clearance against small ash-mite (r=10) from beating a safe pairRatio slot beside a large unit (r=46)', () => {
    const miteSpec = makeDataAsherSpec('ash-mite', 1);
    const ramSpec = makeDataAsherSpec('kiln-ram', 1);
    const largeSpec: AsherSpec = { ...makeDataAsherSpec('slag-carapace', 1), radius: 46 };
    const miteXs = [68, 105.2, 142.4, 179.6, 216.8, 254.0, 291.2, 328.4, 365.6, 392] as const;

    const runTrial = (
      seed: number,
    ): {
      readonly ramX: number;
      readonly ramY: number;
      readonly minPairRatio: number;
      readonly hash: string;
    } => {
      const state = createSimState(seed, {
        totalTides: 1,
        maxHp: 1_000_000,
        enableUpgrades: false,
        tideProvider: makeStaticFormationTide([]),
      });
      expect(state.world.roadLeft).toBe(50);
      expect(state.world.roadRight).toBe(490);
      const entryY = -ramSpec.radius;
      for (let i = 0; i < miteXs.length; i += 1) {
        spawnAsherFromSpec(state, miteSpec, miteXs[i]!, [], entryY);
      }
      const large = spawnAsherFromSpec(state, largeSpec, 472, [], entryY);
      large.x = 472;

      const ram = spawnAsherFromSpec(state, ramSpec, null, []);
      let minPairRatio = Number.POSITIVE_INFINITY;
      for (const other of state.ashers) {
        if (other === ram) continue;
        const ratio =
          Math.hypot(ram.x - other.x, ram.y - other.y) / (ram.radius + other.radius);
        if (ratio < minPairRatio) {
          minPairRatio = ratio;
        }
      }
      return {
        ramX: ram.x,
        ramY: ram.y,
        minPairRatio,
        hash: hashSimState(state),
      };
    };

    let belowSafeCount = 0;
    let worstRatio = Number.POSITIVE_INFINITY;
    let worstInfo = '';
    for (let seed = 1; seed <= 30; seed += 1) {
      const runA = runTrial(seed);
      const runB = runTrial(seed);
      expect(runA.hash, `R58-D3 seed=${seed} twin-run determinism`).toBe(runB.hash);
      expect(runA.ramX).toBeGreaterThanOrEqual(ROAD_LEFT + ramSpec.radius - 1e-6);
      expect(runA.ramX).toBeLessThanOrEqual(ROAD_RIGHT - ramSpec.radius + 1e-6);
      if (runA.minPairRatio < 0.70) {
        belowSafeCount += 1;
      }
      if (runA.minPairRatio < worstRatio) {
        worstRatio = runA.minPairRatio;
        worstInfo = `seed=${seed} x=${runA.ramX.toFixed(2)} y=${runA.ramY.toFixed(2)} minPairRatio=${runA.minPairRatio.toFixed(4)}`;
      }
    }

    expect(
      belowSafeCount,
      `R58-D3: ${belowSafeCount}/30 seeds rejected safe slot and spawned < 0.70 (worst: ${worstInfo})`,
    ).toBe(0);
    expect(worstRatio, `R58-D3 worst minPairRatio: ${worstInfo}`).toBeGreaterThanOrEqual(0.70);

    // Also verify strictly road-clamped large unit (x = ROAD_RIGHT - 46 = 444) never regresses from a safe >=0.70 slot into <0.70
    const clampedMiteXs = [68, 105.2, 142.4, 179.6, 216.8, 254.0, 291.2, 328.4, 365.0] as const;
    for (let seed = 101; seed <= 120; seed += 1) {
      const state = createSimState(seed, {
        totalTides: 1,
        maxHp: 1_000_000,
        enableUpgrades: false,
        tideProvider: makeStaticFormationTide([]),
      });
      const entryY = -ramSpec.radius;
      for (let i = 0; i < clampedMiteXs.length; i += 1) {
        spawnAsherFromSpec(state, miteSpec, clampedMiteXs[i]!, [], entryY);
      }
      spawnAsherFromSpec(state, largeSpec, ROAD_RIGHT - largeSpec.radius, [], entryY - 10);
      const ram = spawnAsherFromSpec(state, ramSpec, null, []);
      let minPairRatio = Number.POSITIVE_INFINITY;
      for (const other of state.ashers) {
        if (other === ram) continue;
        const ratio =
          Math.hypot(ram.x - other.x, ram.y - other.y) / (ram.radius + other.radius);
        if (ratio < minPairRatio) {
          minPairRatio = ratio;
        }
      }
      expect(
        minPairRatio,
        `R58-D3 road-clamped seed=${seed}: kiln-ram at x=${ram.x.toFixed(2)} got minPairRatio=${minPairRatio.toFixed(4)}`,
      ).toBeGreaterThanOrEqual(0.70);
    }
  });

  it('[R32-1 · P1] resolveChargeInterruptPushbackClearance enforces belowMaxY near defenseLineY, never pushes non-heat ember-spitter past max(other.y, stopY), preserves scorch-hexer invariants, and stays bit-identical across twin runs', () => {
    const breachfangInterrupt =
      TIDEBRINGER_BY_ID['tidebringer-breachfang']!.phases[0]!.chargeInterrupt!;
    const interruptPushWorld = breachfangInterrupt.pushbackRoadUnits * ROAD_TO_WORLD_SCALE;
    const bossSpecBase = { ...makeWardenSpec(15), speed: 0 };

    const setupInterruptScenario = (
      seed: number,
      postBossY: number,
      pushbackPx = interruptPushWorld,
    ) => {
      const state = createSimState(seed, {
        totalTides: 1,
        maxHp: 1000,
        enableUpgrades: false,
        turretSpec: {
          ...DEFAULT_TURRET_SPEC,
          damage: 250,
          critChance: 0,
          fireRate: 20,
          projectileSpeed: 2400,
          spreadRad: 0,
          knockback: 0,
          maxHeat: 1000,
          heatPerShot: 0,
        },
        tideProvider: makeStaticFormationTide([]),
      });
      const boss = spawnAsherFromSpec(
        state,
        bossSpecBase,
        TURRET_X,
        [],
        postBossY + pushbackPx,
      );
      boss.entranceComplete = true;
      boss.phase1SummonTriggered = true;
      boss.vy = 0;
      boss.shield = 0;
      boss.telegraphKind = 'lunge_surge';
      boss.telegraphTicksLeft = 40;
      boss.telegraphTotalTicks = 60;
      boss.chargeInterruptPushbackPx = pushbackPx;
      boss.telegraphDamageTaken = Math.max(
        0,
        Math.ceil(boss.maxHp * breachfangInterrupt.damageThresholdRatio) - 50,
      );
      return { state, boss };
    };

    const packRowFlankers = (state: ReturnType<typeof createSimState>, rowY: number) => {
      const flankXs = [72, 100, 128, 156, 184, 212, 328, 356, 384, 412, 440, 468];
      for (const fx of flankXs) {
        const blocker = spawnAsherFromSpec(
          state,
          { ...makeDataAsherSpec('slag-carapace', 1), speed: 0 },
          fx,
          [],
          rowY,
        );
        blocker.vy = 0;
      }
    };

    const triggerInterrupt = (
      state: ReturnType<typeof createSimState>,
      boss: ReturnType<typeof spawnAsherFromSpec>,
    ): boolean => {
      for (let t = 0; t < 25; t += 1) {
        const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: true });
        if (
          evs.some(
            (e): e is BossAbilityEvent =>
              e.type === 'boss_ability' &&
              e.abilityKind === 'charge_interrupt' &&
              e.phase === 'trigger' &&
              e.targetId === boss.id,
          )
        ) {
          return true;
        }
      }
      return false;
    };

    // 1. Near-wall melee mob: postBossY=752, melee dragger (r=12) at y=756 (>= boss.y).
    //    rawBelowY = 752 + 48 + 12 + 4 = 816 > belowMaxY = 820 - max(12+24, 56) = 764.
    //    Before fix, clamp(816, minY, 808) pushed the melee dragger right onto defenseLineY - r (808)!
    const runMeleeTrial = (seed: number) => {
      const { state, boss } = setupInterruptScenario(seed, 752, 50);
      const melee = spawnAsherFromSpec(
        state,
        { ...makeDataAsherSpec('ash-dragger', 1), speed: 0 },
        TURRET_X,
        [],
        756,
      );
      melee.vy = 0;
      packRowFlankers(state, 756);
      const interrupted = triggerInterrupt(state, boss);
      return {
        interrupted,
        bossX: boss.x,
        bossY: boss.y,
        bossR: boss.radius,
        meleeX: melee.x,
        meleeY: melee.y,
        meleeR: melee.radius,
        hash: hashSimState(state),
      };
    };

    const meleeA = runMeleeTrial(3201);
    const meleeB = runMeleeTrial(3201);
    expect(meleeA.interrupted).toBe(true);
    expect(meleeA.hash).toBe(meleeB.hash);
    const meleeBelowMaxY = DEFENSE_LINE_Y - Math.max(meleeA.meleeR + 24, 56); // 764
    expect(
      meleeA.meleeY,
      `near-wall charge_interrupt must respect belowMaxY=${meleeBelowMaxY} (got y=${meleeA.meleeY.toFixed(2)}, defenseLineY-r=${DEFENSE_LINE_Y - meleeA.meleeR})`,
    ).toBeLessThanOrEqual(meleeBelowMaxY);
    expect(DEFENSE_LINE_Y - meleeA.meleeY).toBeGreaterThanOrEqual(
      Math.max(meleeA.meleeR + 24, 56),
    );
    expect(
      Math.hypot(meleeA.meleeX - meleeA.bossX, meleeA.meleeY - meleeA.bossY),
    ).toBeGreaterThanOrEqual((meleeA.bossR + meleeA.meleeR) * 0.95 - 1e-6);

    // 2. Non-heat ranged ember-spitter at stopY (and past stopY): must NEVER exceed max(other.y, stopY)
    const spitterSpec = { ...makeDataAsherSpec('ember-spitter', 1), speed: 0 };
    const spitterStopY = DEFENSE_LINE_Y - spitterSpec.stopRange!;
    const runSpitterTrial = (seed: number, origY: number, postBossY: number) => {
      const { state, boss } = setupInterruptScenario(seed, postBossY);
      const spitter = spawnAsherFromSpec(state, spitterSpec, TURRET_X, [], origY);
      spitter.vy = 0;
      spitter.rangedCooldownTicks = 9999;
      packRowFlankers(state, origY);
      const interrupted = triggerInterrupt(state, boss);
      return {
        interrupted,
        bossX: boss.x,
        bossY: boss.y,
        bossR: boss.radius,
        spitterX: spitter.x,
        spitterY: spitter.y,
        spitterR: spitter.radius,
        hash: hashSimState(state),
      };
    };

    // 2a. ember-spitter sitting AT stopY with postBossY = stopY + 6 (above boss -> old (!isHeatRanged && hasStopRange) pushed it downward past stopY!)
    const spitterAtStopA = runSpitterTrial(3202, spitterStopY, spitterStopY + 6);
    const spitterAtStopB = runSpitterTrial(3202, spitterStopY, spitterStopY + 6);
    expect(spitterAtStopA.interrupted).toBe(true);
    expect(spitterAtStopA.hash).toBe(spitterAtStopB.hash);
    expect(
      spitterAtStopA.spitterY,
      `ember-spitter at stopY=${spitterStopY} must never be pushed past max(other.y, stopY)=${spitterStopY} (got ${spitterAtStopA.spitterY.toFixed(2)})`,
    ).toBeLessThanOrEqual(spitterStopY + 1e-6);
    expect(spitterAtStopA.spitterY).toBeLessThan(spitterStopY - 1);

    // 2b. ember-spitter already past stopY (origY = stopY + 40) with postBossY = origY: must never exceed max(origY, stopY)
    const pastOrigY = spitterStopY + 40;
    const spitterPastA = runSpitterTrial(3203, pastOrigY, pastOrigY);
    const spitterPastB = runSpitterTrial(3203, pastOrigY, pastOrigY);
    expect(spitterPastA.interrupted).toBe(true);
    expect(spitterPastA.hash).toBe(spitterPastB.hash);
    expect(
      spitterPastA.spitterY,
      `ember-spitter past stopY must never exceed max(origY, stopY)=${pastOrigY} (got ${spitterPastA.spitterY.toFixed(2)})`,
    ).toBeLessThanOrEqual(pastOrigY + 1e-6);

    // 3. Heat-ranged scorch-hexer invariants (<= stopY & rangedCooldownTicks >= 39) remain intact + deterministic
    const hexerSpec = { ...makeDataAsherSpec('scorch-hexer', 1), speed: 0 };
    const hexerStopY = DEFENSE_LINE_Y - hexerSpec.stopRange!;
    const runHexerTrial = (seed: number) => {
      const { state, boss } = setupInterruptScenario(seed, hexerStopY);
      const hexer = spawnAsherFromSpec(state, hexerSpec, TURRET_X, [], hexerStopY);
      hexer.vy = 0;
      hexer.rangedCooldownTicks = 5;
      packRowFlankers(state, hexerStopY);
      const interrupted = triggerInterrupt(state, boss);
      return {
        interrupted,
        hexerY: hexer.y,
        cooldown: hexer.rangedCooldownTicks ?? 0,
        hash: hashSimState(state),
      };
    };

    const hexerA = runHexerTrial(3204);
    const hexerB = runHexerTrial(3204);
    expect(hexerA.interrupted).toBe(true);
    expect(hexerA.hash).toBe(hexerB.hash);
    expect(hexerA.hexerY).toBeLessThanOrEqual(hexerStopY + 1e-6);
    expect(hexerA.hexerY).toBeLessThan(hexerStopY - 1);
    expect(hexerA.cooldown).toBeGreaterThanOrEqual(39);
  });

  it('[R60-D3 Primary Candidate Pair-Ratio Ranking] prevents primary 7-offset & split-flank loops from overwriting a higher pairRatio candidate beside a r=32 brute with a crushed r=10 candidate', () => {
    const draggerSpec = makeDataAsherSpec('ash-dragger', 1); // r=12
    const miteSpec = makeDataAsherSpec('ash-mite', 1); // r=10
    const bruteSpec: AsherSpec = { ...makeDataAsherSpec('slag-carapace', 1), radius: 32 };
    expect(draggerSpec.radius).toBe(12);
    expect(miteSpec.radius).toBe(10);

    const minX = ROAD_LEFT + draggerSpec.radius; // 62
    const maxX = ROAD_RIGHT - draggerSpec.radius; // 478
    const span = maxX - minX; // 416
    const entryY = -draggerSpec.radius; // -12
    const freeOffsets = [0, 1 / 7, -1 / 7, 2 / 7, -2 / 7, 3 / 7, -3 / 7] as const;
    const fallbackSlots = Array.from({ length: 16 }, (_, s) => minX + (span * s) / 15);

    const probeBaseX = (seed: number): number => {
      const probe = createSimState(seed, {
        totalTides: 1,
        maxHp: 1_000_000,
        enableUpgrades: false,
        tideProvider: makeStaticFormationTide([]),
      });
      return spawnAsherFromSpec(probe, draggerSpec, null, []).x;
    };

    const computePrimaryCands = (baseX: number): number[] =>
      freeOffsets.map((offset) => {
        let cx = baseX + offset * span;
        if (cx < minX) cx += span;
        else if (cx > maxX) cx -= span;
        return Math.min(maxX, Math.max(minX, cx));
      });

    const runPrimaryCrushTrial = (
      seed: number,
      bruteDist = 30.4, // 30.4 / (12 + 32) = 0.6909, clearance = -13.6px
      avoidCorridor = false,
    ): {
      readonly baseX: number;
      readonly spawnedX: number;
      readonly spawnedY: number;
      readonly minPairRatio: number;
      readonly hash: string;
    } => {
      const baseX = probeBaseX(seed);
      const state = createSimState(seed, {
        totalTides: 1,
        maxHp: 1_000_000,
        enableUpgrades: false,
        tideProvider: makeStaticFormationTide([]),
      });
      expect(state.world.roadLeft).toBe(50);
      expect(state.world.roadRight).toBe(490);

      if (avoidCorridor) {
        const centerX = (ROAD_LEFT + ROAD_RIGHT) * 0.5;
        const leftFlankMax = Math.max(minX, centerX - BOSS_CORRIDOR_HALF_WIDTH - draggerSpec.radius);
        const rightFlankMin = Math.min(maxX, centerX + BOSS_CORRIDOR_HALF_WIDTH + draggerSpec.radius);
        const preferLeft = baseX < centerX;
        const pMin = preferLeft ? minX : rightFlankMin;
        const pMax = preferLeft ? leftFlankMax : maxX;
        const sMin = preferLeft ? rightFlankMin : minX;
        const sMax = preferLeft ? maxX : leftFlankMax;
        const pSpan = Math.max(0, pMax - pMin);
        const sSpan = Math.max(0, sMax - sMin);
        const baseFrac = span > 1e-6 ? Math.min(1, Math.max(0, (baseX - minX) / span)) : 0.5;
        const flankOffsets = [0, 0.25, 0.5, 0.75] as const;
        const cands: number[] = [];
        for (const o of flankOffsets) cands.push(pMin + ((baseFrac + o) % 1) * pSpan);
        for (const o of flankOffsets) cands.push(sMin + ((baseFrac + o) % 1) * sSpan);

        const cand0 = cands[0]!;
        const bruteX = Math.min(ROAD_RIGHT - bruteSpec.radius, Math.max(ROAD_LEFT + bruteSpec.radius, cand0));
        const bruteDx = cand0 - bruteX;
        const bruteDy = Math.sqrt(Math.max(1, bruteDist * bruteDist - bruteDx * bruteDx));
        spawnAsherFromSpec(state, bruteSpec, bruteX, [], entryY + bruteDy);
        for (let ci = 1; ci < cands.length; ci += 1) {
          spawnAsherFromSpec(state, miteSpec, cands[ci]!, [], entryY + 10.5);
        }
        // Pack ALL 10 split-flank fallback slots with mites at dy=10 (ratio=0.4545 at every fallback slot,
        // while staying >= 0.72 from cand0 when cand0 sits midway between adjacent flank fallback slots)
        for (let slot = 0; slot < 10; slot += 1) {
          const isPrimary = slot < 5;
          const fMin = isPrimary ? pMin : sMin;
          const fMax = isPrimary ? pMax : sMax;
          const sx = fMin + ((fMax - fMin) * (slot % 5)) / 4;
          spawnAsherFromSpec(state, miteSpec, sx, [], entryY + 10);
        }
      } else {
        const cands = computePrimaryCands(baseX);
        // Place r=32 brute directly below Candidate 0 so Candidate 0 has minPairRatio = bruteDist / 44
        spawnAsherFromSpec(state, bruteSpec, cands[0]!, [], entryY + bruteDist);
        // Place r=10 mites at offsets 1..6 with dist=10.5 (minPairRatio=0.4773 < 0.55, clearance=-11.5 > -13.6)
        for (let ci = 1; ci < cands.length; ci += 1) {
          spawnAsherFromSpec(state, miteSpec, cands[ci]!, [], entryY + 10.5);
        }
        // Pack all 16 fallback slots with r=10 mites at dy=8 (ratio=0.3636 at every fallback slot,
        // while still >= 0.72 from Candidate 0 when baseX sits midway between adjacent fallback slots)
        for (let s = 0; s < fallbackSlots.length; s += 1) {
          spawnAsherFromSpec(state, miteSpec, fallbackSlots[s]!, [], entryY + 8);
        }
      }

      const spawned = spawnAsherFromSpec(
        state,
        draggerSpec,
        null,
        [],
        undefined,
        false,
        false,
        avoidCorridor,
      );
      let minPairRatio = Number.POSITIVE_INFINITY;
      for (const other of state.ashers) {
        if (other === spawned) continue;
        const ratio =
          Math.hypot(spawned.x - other.x, spawned.y - other.y) / (spawned.radius + other.radius);
        if (ratio < minPairRatio) {
          minPairRatio = ratio;
        }
      }
      return {
        baseX,
        spawnedX: spawned.x,
        spawnedY: spawned.y,
        minPairRatio,
        hash: hashSimState(state),
      };
    };

    // 1. Exact seed=1839 heterogeneous primary-loop crush repro (Candidate 0 ~0.6909 vs Candidate 1 ~0.4773)
    const exactA = runPrimaryCrushTrial(1839, 30.4, false);
    const exactB = runPrimaryCrushTrial(1839, 30.4, false);
    expect(exactA.hash, 'R60-D3 seed=1839 twin-run determinism').toBe(exactB.hash);
    expect(exactA.spawnedX).toBeGreaterThanOrEqual(minX - 1e-6);
    expect(exactA.spawnedX).toBeLessThanOrEqual(maxX + 1e-6);
    expect(
      exactA.minPairRatio,
      `R60-D3 seed=1839: primary Candidate 0 (0.6909) must not be overwritten by crushed Candidate 1 (0.4773); landed x=${exactA.spawnedX.toFixed(2)} baseX=${exactA.baseX.toFixed(2)} ratio=${exactA.minPairRatio.toFixed(4)}`,
    ).toBeGreaterThanOrEqual(0.69);
    expect(exactA.spawnedX).toBeCloseTo(exactA.baseX, 5);

    // 2. Multi-seed loop: 20 deterministic seeds (starting at 1839) where baseX sits mid-gap between fallback slots
    const multiSeeds: number[] = [];
    for (let seed = 1839; multiSeeds.length < 20 && seed < 4000; seed += 1) {
      const bx = probeBaseX(seed);
      if (bx < ROAD_LEFT + bruteSpec.radius || bx > ROAD_RIGHT - bruteSpec.radius) continue;
      let nearestSlotDist = Number.POSITIVE_INFINITY;
      for (let s = 0; s < fallbackSlots.length; s += 1) {
        const d = Math.abs(bx - fallbackSlots[s]!);
        if (d < nearestSlotDist) nearestSlotDist = d;
      }
      if (nearestSlotDist < 13.0) continue;
      const cand1 = computePrimaryCands(bx)[1]!;
      let cand1NearestSlot = Number.POSITIVE_INFINITY;
      for (let s = 0; s < fallbackSlots.length; s += 1) {
        const d = Math.abs(cand1 - fallbackSlots[s]!);
        if (d < cand1NearestSlot) cand1NearestSlot = d;
      }
      if (Math.hypot(cand1NearestSlot, 8) < 10.6) continue;
      multiSeeds.push(seed);
    }
    expect(multiSeeds.length).toBe(20);
    expect(multiSeeds[0]).toBe(1839);

    for (const seed of multiSeeds) {
      const runA = runPrimaryCrushTrial(seed, 30.4, false);
      const runB = runPrimaryCrushTrial(seed, 30.4, false);
      expect(runA.hash, `R60-D3 multi-seed=${seed} twin-run determinism`).toBe(runB.hash);
      expect(runA.spawnedX).toBeGreaterThanOrEqual(minX - 1e-6);
      expect(runA.spawnedX).toBeLessThanOrEqual(maxX + 1e-6);
      expect(
        runA.minPairRatio,
        `R60-D3 multi-seed=${seed}: x=${runA.spawnedX.toFixed(2)} baseX=${runA.baseX.toFixed(2)} minPairRatio=${runA.minPairRatio.toFixed(4)}`,
      ).toBeGreaterThanOrEqual(0.69);
    }

    // 3. Safe >= 0.70 Candidate 0 (dist=31.68 -> ratio=0.72, clearance=-12.32px) must NEVER downgrade to crushed Candidate 1 (ratio=0.4773, clearance=-11.5px), in both free-lane and boss-corridor split-flank modes
    const safeFreeA = runPrimaryCrushTrial(1839, 31.68, false);
    const safeFreeB = runPrimaryCrushTrial(1839, 31.68, false);
    expect(safeFreeA.hash).toBe(safeFreeB.hash);
    expect(safeFreeA.minPairRatio).toBeGreaterThanOrEqual(0.719);

    const safeFlankSeed = (() => {
      const centerX = (ROAD_LEFT + ROAD_RIGHT) * 0.5;
      const leftFlankMax = Math.max(minX, centerX - BOSS_CORRIDOR_HALF_WIDTH - draggerSpec.radius);
      const rightFlankMin = Math.min(maxX, centerX + BOSS_CORRIDOR_HALF_WIDTH + draggerSpec.radius);
      for (let seed = 1839; seed < 4000; seed += 1) {
        const bx = probeBaseX(seed);
        const preferLeft = bx < centerX;
        const pMin = preferLeft ? minX : rightFlankMin;
        const pMax = preferLeft ? leftFlankMax : maxX;
        const baseFrac = (bx - minX) / span;
        const cand0 = pMin + baseFrac * (pMax - pMin);
        let nearest = Number.POSITIVE_INFINITY;
        for (let s = 0; s < 5; s += 1) {
          const sx = pMin + ((pMax - pMin) * s) / 4;
          nearest = Math.min(nearest, Math.abs(cand0 - sx));
        }
        if (nearest >= 12.2) return seed;
      }
      return -1;
    })();
    expect(safeFlankSeed).toBeGreaterThan(0);

    const safeFlankA = runPrimaryCrushTrial(safeFlankSeed, 31.68, true);
    const safeFlankB = runPrimaryCrushTrial(safeFlankSeed, 31.68, true);
    expect(safeFlankA.hash).toBe(safeFlankB.hash);
    expect(safeFlankA.spawnedX).toBeGreaterThanOrEqual(minX - 1e-6);
    expect(safeFlankA.spawnedX).toBeLessThanOrEqual(maxX + 1e-6);
    expect(safeFlankA.minPairRatio).toBeGreaterThanOrEqual(0.719);
  });
});
