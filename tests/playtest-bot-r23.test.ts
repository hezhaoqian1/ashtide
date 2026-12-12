import { describe, expect, it } from 'vitest';
import { createBotPolicyRuntime } from '../tools/playtest/bot-policy.ts';
import { evaluateHealthAlerts } from '../tools/balance/cards-expansion-sim.ts';

describe('[R23-AUD-4] Prototype-safe lookups in bot-policy.ts and cards-expansion-sim.ts', () => {
  it('guards BASE_FIRE_RATE and BASE_HEAT_PER_SHOT against Object.prototype keys in createBotPolicyRuntime', () => {
    const rt = createBotPolicyRuntime();
    for (const badId of ['bogus', 'toString', 'constructor', 'valueOf'] as const) {
      const fr = rt.computeEffectiveFireRate(badId, [], 100, 100, 0.5);
      expect(Number.isFinite(fr), `fireRate for ${badId} must be finite fallback 2.0`).toBe(true);
      expect(fr).toBe(2.0);

      const hps = rt.computeEffectiveHeatPerShot(badId, [], 100, 100, 0, 0.5);
      expect(Number.isFinite(hps), `heatPerShot for ${badId} must be finite fallback 12.0`).toBe(true);
      expect(hps).toBe(12.0);
    }
  });

  it('guards ALL_CARD_BY_ID against Object.prototype keys in evaluateHealthAlerts', () => {
    const alerts = evaluateHealthAlerts(null, {
      runsPerTurret: 1,
      maxTides: 20,
      baseSeed: 1,
      cards: [
        {
          cardId: 'toString',
          name: undefined as unknown as string,
          archetype: 'thermal',
          rarity: 'common',
          eligibleTurrets: ['ashrain'],
          runs: 2,
          baselineAvgTide: 10,
          cardAvgTide: 5,
          soloTideLift: -5,
          baselineWinRate: 0.5,
          cardWinRate: 0,
          soloWinLift: -0.5,
          triggerEventsPerRun: 0,
          totalTriggerEvents: 0,
        },
      ],
      fingerprintHash: '00000000',
    });
    expect(alerts).toHaveLength(1);
    expect(alerts[0]?.cardName).toBe('toString');
  });
});
