import { describe, expect, it } from 'vitest';
import { CARD_BY_ID } from '../src/data/cards';
import { TURRET_BY_ID } from '../src/data/turrets';
import type { UpgradeCardDef } from '../src/data/types';
import { createSimState, stepSim } from '../src/sim/engine';
import { hashSimState } from '../src/sim/hash';
import { beginTide, makeDataAsherSpec } from '../src/sim/tide';
import { turretDefToCreateSimOptions } from '../src/sim/turretAdapter';
import type { TideConfig, TurretSpec } from '../src/sim/types';
import { applyUpgradeCard } from '../src/sim/upgrades';

function makeSoloTide(groups: TideConfig['groups'], tide = 5): () => TideConfig {
  return () => ({
    tide,
    name: `Slice H Test Tide ${tide}`,
    isBossTide: false,
    intermissionTicks: 0,
    groups,
  });
}

function makeCappedSalvageCard(maxHealPerTide?: number): UpgradeCardDef {
  const base = CARD_BY_ID['tide-armor-salvage-bounty']!;
  return {
    ...base,
    ruleHook: {
      ...base.ruleHook,
      effects: base.ruleHook.effects.map((eff) => {
        if (eff.kind !== 'armor_break_salvage_surge') {
          return eff;
        }
        const { maxHealPerTide: _omit, ...rest } = eff;
        return maxHealPerTide !== undefined
          ? { ...rest, hullHealOnBreak: 3, maxHealPerTide }
          : { ...rest, hullHealOnBreak: 3 };
      }),
    },
  };
}

function makeDetTurret(): TurretSpec {
  const opts = turretDefToCreateSimOptions(TURRET_BY_ID.ashlance);
  return {
    ...opts.turretSpec,
    damage: 120,
    pierce: 0,
    critChance: 0,
    spreadRad: 0,
    heatSpreadRad: 0,
    knockback: 0,
    heatPerShot: 0,
    fireRate: 12,
  };
}

describe('Core Slice H (R42-BAL-1): #17 armor_break_salvage_surge maxHealPerTide per-tide heal budget', () => {
  it('[R42-BAL-1A] caps realized shield-break healing per tide at exact maxHealPerTide (3 + 3 + 1 partial + 0 further)', () => {
    const cappedCard = makeCappedSalvageCard(7);
    const carapaceSpec = {
      ...makeDataAsherSpec('slag-carapace', 1),
      maxHp: 500,
      maxShield: 20,
      speed: 0,
      stopRange: 0,
    };

    const state = createSimState(28001, {
      totalTides: 2,
      enableUpgrades: false,
      maxHp: 100,
      turretSpec: makeDetTurret(),
      tideProvider: makeSoloTide([
        {
          spec: carapaceSpec,
          count: 4,
          spawnIntervalTicks: 1,
          startDelayTicks: 0,
          laneX: [160, 230, 310, 380],
        },
      ]),
    });
    expect(applyUpgradeCard(state, cappedCard.id, [cappedCard])).toBe(true);
    expect(state.cardMods.salvageHullHealMaxPerTide).toBe(7);

    // Spawn all 4 shielded targets spaced > pulse radius so each shield break fires cleanly
    for (let i = 0; i < 6; i += 1) {
      stepSim(state, { aimX: 270, aimY: 200, holdFire: false });
    }
    expect(state.ashers).toHaveLength(4);
    const xs = [120, 220, 320, 420];
    state.ashers.forEach((a, idx) => {
      a.x = xs[idx]!;
      a.y = 320;
      a.vx = 0;
      a.vy = 0;
      a.speed = 0;
      a.shield = 20;
      a.maxShield = 20;
      a.hp = 500;
      a.maxHp = 500;
    });

    // Drop HP to 50 so full budget (7) is observable
    state.hp = 50;

    // Break each shield one by one via real turret fire and assert exact per-break progression [53, 56, 57, 57]
    const hpAfterBreak: number[] = [];
    for (let idx = 0; idx < 4; idx += 1) {
      const target = state.ashers[idx]!;
      for (let t = 0; t < 40 && target.shield > 0; t += 1) {
        stepSim(state, { aimX: target.x, aimY: target.y, holdFire: t === 0 });
      }
      expect(target.shield).toBe(0);
      hpAfterBreak.push(state.hp);
    }

    // 4 shield breaks x 3 raw heal = 12, strictly capped at +7 => [53, 56, 57, 57] (NOT 62!)
    expect(hpAfterBreak).toEqual([53, 56, 57, 57]);
    expect(state.hp).toBe(57);
    expect(state.cardMods.salvageHullHealUsedInTide).toBe(7);
  });

  it('[R42-BAL-1B] full-HP breaks consume 0 budget, near-maxHp consumes only realized HP, and beginTide resets used budget', () => {
    const cappedCard = makeCappedSalvageCard(6);
    const carapaceSpec = {
      ...makeDataAsherSpec('slag-carapace', 1),
      maxHp: 500,
      maxShield: 20,
      speed: 0,
      stopRange: 0,
    };

    const state = createSimState(28002, {
      totalTides: 3,
      enableUpgrades: false,
      maxHp: 100,
      turretSpec: makeDetTurret(),
      tideProvider: makeSoloTide([
        {
          spec: carapaceSpec,
          count: 3,
          spawnIntervalTicks: 1,
          startDelayTicks: 0,
          laneX: [140, 270, 400],
        },
      ]),
    });
    expect(applyUpgradeCard(state, cappedCard.id, [cappedCard])).toBe(true);

    for (let i = 0; i < 6; i += 1) {
      stepSim(state, { aimX: 270, aimY: 200, holdFire: false });
    }
    const xs = [130, 270, 410];
    state.ashers.forEach((a, idx) => {
      a.x = xs[idx]!;
      a.y = 320;
      a.vx = 0;
      a.vy = 0;
      a.speed = 0;
      a.shield = 20;
      a.maxShield = 20;
      a.hp = 500;
      a.maxHp = 500;
    });

    // Break #1 at full HP (100/100): must consume 0 budget
    state.hp = 100;
    for (let t = 0; t < 40 && state.ashers[0]!.shield > 0; t += 1) {
      stepSim(state, { aimX: state.ashers[0]!.x, aimY: 320, holdFire: t === 0 });
    }
    expect(state.ashers[0]!.shield).toBe(0);
    expect(state.cardMods.salvageHullHealUsedInTide ?? 0).toBe(0);

    // Break #2 at 99/100 HP: only +1 realized HP consumed (leaving 5 in budget)
    state.hp = 99;
    for (let t = 0; t < 40 && state.ashers[1]!.shield > 0; t += 1) {
      stepSim(state, { aimX: state.ashers[1]!.x, aimY: 320, holdFire: t === 0 });
    }
    expect(state.ashers[1]!.shield).toBe(0);
    expect(state.hp).toBe(100);
    expect(state.cardMods.salvageHullHealUsedInTide).toBe(1);

    // Hash distinguishes used budget, and JSON save/load preserves remaining budget on continued breaks
    const hBeforeReset = hashSimState(state);
    const roundTrip = JSON.parse(JSON.stringify(state)) as typeof state;
    expect(hashSimState(roundTrip)).toBe(hBeforeReset);
    expect(roundTrip.cardMods.salvageHullHealUsedInTide).toBe(1);
    roundTrip.hp = 80;
    for (let t = 0; t < 40 && roundTrip.ashers[2]!.shield > 0; t += 1) {
      stepSim(roundTrip, { aimX: roundTrip.ashers[2]!.x, aimY: 320, holdFire: t === 0 });
    }
    expect(roundTrip.ashers[2]!.shield).toBe(0);
    expect(roundTrip.hp).toBe(83);
    expect(roundTrip.cardMods.salvageHullHealUsedInTide).toBe(4);

    // Starting next tide resets salvageHullHealUsedInTide to 0 while keeping max cap intact
    beginTide(state, 2, []);
    expect(state.cardMods.salvageHullHealUsedInTide ?? 0).toBe(0);
    expect(state.cardMods.salvageHullHealMaxPerTide).toBe(6);
    expect(hashSimState(state)).not.toBe(hBeforeReset);
  });

  it('[R42-BAL-1C] uncapped #17 card (maxHealPerTide omitted) preserves legacy unlimited heal behavior', () => {
    const uncappedCard = makeCappedSalvageCard(undefined);
    const carapaceSpec = {
      ...makeDataAsherSpec('slag-carapace', 1),
      maxHp: 500,
      maxShield: 20,
      speed: 0,
      stopRange: 0,
    };

    const state = createSimState(28003, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 100,
      turretSpec: makeDetTurret(),
      tideProvider: makeSoloTide([
        {
          spec: carapaceSpec,
          count: 3,
          spawnIntervalTicks: 1,
          startDelayTicks: 0,
          laneX: [140, 270, 400],
        },
      ]),
    });
    expect(applyUpgradeCard(state, uncappedCard.id, [uncappedCard])).toBe(true);
    expect(state.cardMods.salvageHullHealMaxPerTide ?? 0).toBe(0);

    for (let i = 0; i < 6; i += 1) {
      stepSim(state, { aimX: 270, aimY: 200, holdFire: false });
    }
    const xs = [130, 270, 410];
    state.ashers.forEach((a, idx) => {
      a.x = xs[idx]!;
      a.y = 320;
      a.vx = 0;
      a.vy = 0;
      a.speed = 0;
      a.shield = 20;
      a.maxShield = 20;
      a.hp = 500;
      a.maxHp = 500;
    });

    state.hp = 50;
    for (let idx = 0; idx < 3; idx += 1) {
      const target = state.ashers[idx]!;
      for (let t = 0; t < 40 && target.shield > 0; t += 1) {
        stepSim(state, { aimX: target.x, aimY: 320, holdFire: t === 0 });
      }
      expect(target.shield).toBe(0);
    }
    expect(state.hp).toBe(59);
  });
});
