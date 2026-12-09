import { describe, expect, it } from 'vitest';
import {
  createBotPolicyRuntime,
  type BotControllerState,
  type TelemetryAsherSnapshot,
} from '../tools/playtest/bot-policy.ts';

function makeAsher(overrides: Partial<TelemetryAsherSnapshot> & { id: number }): TelemetryAsherSnapshot {
  return {
    kind: 'ash-dragger',
    archetype: 'crawler',
    simX: 270,
    simY: 360,
    radius: 17,
    hp: 50,
    maxHp: 50,
    shield: 0,
    maxShield: 0,
    isBoss: false,
    ...overrides,
  };
}

describe('Audit R2-P1-6: bot-policy NaN telemetry hardening', () => {
  it('never emits NaN aimX/aimY for tidereel when telemetry contains non-finite simX/simY', () => {
    const bot = createBotPolicyRuntime();
    const corruptOnly = [makeAsher({ id: 1, simX: Number.NaN, simY: 300 })];
    const aim1 = bot.decideAim('tactical', 'tidereel', corruptOnly, []);
    expect(Number.isFinite(aim1.aimX)).toBe(true);
    expect(Number.isFinite(aim1.aimY)).toBe(true);
    expect(aim1.hasEngageable).toBe(false);

    const mixed = [
      makeAsher({ id: 1, simX: Number.NaN, simY: 300 }),
      makeAsher({ id: 2, simX: 320, simY: 420 }),
    ];
    const aim2 = bot.decideAim('tactical', 'tidereel', mixed, []);
    expect(Number.isFinite(aim2.aimX)).toBe(true);
    expect(Number.isFinite(aim2.aimY)).toBe(true);
    expect(aim2.hasEngageable).toBe(true);
  });

  it('keeps lastHeatRatio finite and fails safe to conservative cooling when turret.heat is NaN', () => {
    const bot = createBotPolicyRuntime();
    const controller: BotControllerState = bot.createControllerState();
    const decision = bot.decideThrottleAction(
      'tactical',
      'ridgebreaker',
      {
        tick: 120,
        tide: 5,
        turret: {
          heat: Number.NaN,
          maxHeat: 100,
          overheated: false,
          throttleTier: 3,
          overheatTicksLeft: 0,
        },
        ashers: [makeAsher({ id: 10, simX: 270, simY: 420 })],
      },
      controller,
      [],
    );
    expect(Number.isFinite(controller.lastHeatRatio)).toBe(true);
    // Conservative fail-safe (treats NaN heat as max heat -> must NOT stay blind/no-op at tier 3)
    expect(decision.action !== 'none' || decision.holdFire).toBe(true);
  });
});
