import { describe, expect, it } from 'vitest';
import {
  createBotPolicyRuntime,
  type BotControllerState,
} from '../tools/playtest/bot-policy.ts';
import type { TelemetryAsherSnapshot } from '../tools/playtest/types.ts';

function makeAsher(overrides: Partial<TelemetryAsherSnapshot> & { id: number }): TelemetryAsherSnapshot {
  return {
    kind: 'ash-dragger',
    name: '痂灰蠕者',
    isBoss: false,
    formIndex: 0,
    x: 270,
    y: 360,
    simX: 270,
    simY: 360,
    radius: 17,
    hp: 50,
    maxHp: 50,
    shield: 0,
    telegraphKind: null,
    flashing: false,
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
        hitstopMs: 0,
        hp: 100,
        maxHp: 114,
        hasEngageable: true,
        turret: {
          heat: Number.NaN,
          maxHeat: 100,
          overheated: false,
          throttleTier: 3,
          inRedlineZone: false,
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

  it('[Audit R3 P1-3] multi-frame NaN turret.heat never forges detectedBarrelShot or corrupts stateful card counters', () => {
    const bot = createBotPolicyRuntime();
    const controller: BotControllerState = bot.createControllerState();
    const cards = [
      'survival-emergency-purge-shield',
      'chassis-gearshift-surge',
      'survival-aegis-discharge',
    ];
    const ashers = [makeAsher({ id: 10, simX: 270, simY: 360 })];

    // Activate gearshift surge window (0.65x heat -> cinderlob T1 nextShot = 0.14625)
    // Tick 100: normal cinderlob T1 cruise at 82% heat (holdFire=false, prevHeatRatio=0.82)
    // Tick 101: NaN -> safeHeat=100 -> heatDelta=+0.18 falls squarely inside T1 surge barrel delta [0.093, 0.191],
    // which previously forged detectedBarrelShot=true, lastShotTick=101, ventBarrierArmed=true & gearshiftSurgeShotsUsed=1!
    controller.gearshiftTide = 5;
    controller.gearshiftSurgeEndTick = 140;
    const t100Dec = bot.decideThrottleAction(
      'tactical',
      'cinderlob',
      {
        tick: 100,
        tide: 5,
        hitstopMs: 0,
        hp: 100,
        maxHp: 114,
        hasEngageable: true,
        turret: {
          heat: 82,
          maxHeat: 100,
          overheated: false,
          throttleTier: 1,
          inRedlineZone: true,
        },
        ashers,
      },
      controller,
      cards,
    );
    expect(t100Dec.holdFire).toBe(false);
    expect(controller.lastShotTick).toBe(-1000);
    expect(controller.ventBarrierArmed).toBe(false);
    expect(controller.gearshiftSurgeShotsUsed).toBe(0);
    expect(controller.aegisForgedShots).toBe(0);

    // Tick 101: NaN heat glitch
    const nanDecision = bot.decideThrottleAction(
      'tactical',
      'cinderlob',
      {
        tick: 101,
        tide: 5,
        hitstopMs: 0,
        hp: 100,
        maxHp: 114,
        hasEngageable: true,
        turret: {
          heat: Number.NaN,
          maxHeat: 100,
          overheated: false,
          throttleTier: 1,
          inRedlineZone: true,
        },
        ashers,
      },
      controller,
      cards,
    );
    expect(nanDecision.action !== 'none' || nanDecision.holdFire).toBe(true);
    expect(controller.lastShotTick).toBe(-1000);
    expect(controller.ventBarrierArmed).toBe(false);
    expect(controller.gearshiftSurgeShotsUsed).toBe(0);
    expect(controller.aegisForgedShots).toBe(0);
    expect(controller.lastHeatRatio).toBe(-1);

    // Tick 102: recovery frame with valid heat must NOT forge a shot from poisoned baseline
    bot.decideThrottleAction(
      'tactical',
      'cinderlob',
      {
        tick: 102,
        tide: 5,
        hitstopMs: 0,
        hp: 100,
        maxHp: 114,
        hasEngageable: true,
        turret: {
          heat: 70,
          maxHeat: 100,
          overheated: false,
          throttleTier: 1,
          inRedlineZone: true,
        },
        ashers,
      },
      controller,
      cards,
    );
    expect(controller.lastShotTick).toBe(-1000);
    expect(controller.ventBarrierArmed).toBe(false);
  });

  it('[Audit R3 P1-3] +Infinity simY never aborts #16 ventBarrierCycleActive or falsely triggers Ashencrown/scorch-hexer threat', () => {
    const bot = createBotPolicyRuntime();
    const cards = ['survival-emergency-purge-shield'];

    // Case A: +Infinity simY must NOT abort an active manual vent barrier cycle
    const ventCtrl = bot.createControllerState();
    ventCtrl.lastVentTide = 5;
    ventCtrl.ventBarrierArmed = true;
    ventCtrl.ventBarrierCycleActive = true;
    const ventDec = bot.decideThrottleAction(
      'tactical',
      'ridgebreaker',
      {
        tick: 200,
        tide: 5,
        hitstopMs: 0,
        hp: 90,
        maxHp: 114,
        hasEngageable: true,
        turret: {
          heat: 65,
          maxHeat: 100,
          overheated: false,
          throttleTier: 1,
          inRedlineZone: false,
        },
        ashers: [
          makeAsher({ id: 1, simX: 270, simY: 260 }),
          makeAsher({ id: 2, simX: 270, simY: Number.POSITIVE_INFINITY }),
        ],
      },
      ventCtrl,
      cards,
    );
    expect(ventCtrl.ventBarrierCycleActive).toBe(true);
    expect(ventDec.holdFire).toBe(true);

    // Case B: Ashencrown form 1 with +Infinity simY must NOT falsely activate Ashencrown Law tax
    const baseCtrl = bot.createControllerState();
    const baseDec = bot.decideThrottleAction(
      'tactical',
      'ridgebreaker',
      {
        tick: 210,
        tide: 15,
        hitstopMs: 0,
        hp: 100,
        maxHp: 114,
        hasEngageable: false,
        turret: {
          heat: 50,
          maxHeat: 100,
          overheated: false,
          throttleTier: 2,
          inRedlineZone: false,
        },
        ashers: [],
      },
      baseCtrl,
      [],
    );
    const corruptBossCtrl = bot.createControllerState();
    const corruptBossDec = bot.decideThrottleAction(
      'tactical',
      'ridgebreaker',
      {
        tick: 210,
        tide: 15,
        hitstopMs: 0,
        hp: 100,
        maxHp: 114,
        hasEngageable: false,
        turret: {
          heat: 50,
          maxHeat: 100,
          overheated: false,
          throttleTier: 2,
          inRedlineZone: false,
        },
        ashers: [
          makeAsher({
            id: 99,
            kind: 'tidebringer-ashencrown',
            name: '终烬潮主',
            isBoss: true,
            formIndex: 0,
            simY: Number.POSITIVE_INFINITY,
            hp: 1000,
            maxHp: 1000,
          }),
          makeAsher({
            id: 100,
            kind: 'scorch-hexer',
            simY: Number.POSITIVE_INFINITY,
            hp: 100,
            maxHp: 100,
          }),
        ],
      },
      corruptBossCtrl,
      [],
    );
    expect(corruptBossDec.safeCeiling).toBeCloseTo(baseDec.safeCeiling, 6);
  });

  it('[Audit R3 P2-3] decidePiercingRayAim and isEngageableAsher safely reject non-finite hp/simX/simY/radius', () => {
    const bot = createBotPolicyRuntime();
    const corrupt = [
      makeAsher({ id: 1, simX: Number.NaN, simY: 360 }),
      makeAsher({ id: 2, simX: 270, simY: Number.POSITIVE_INFINITY }),
      makeAsher({ id: 3, simX: 270, simY: 360, hp: Number.POSITIVE_INFINITY }),
      makeAsher({ id: 4, simX: 270, simY: 360, hp: Number.NaN }),
    ];
    for (const a of corrupt) {
      expect(bot.isEngageableAsher(a)).toBe(false);
    }

    const mixedWithBadRadius = [
      ...corrupt,
      makeAsher({ id: 5, simX: 300, simY: 400, radius: Number.NaN }),
      makeAsher({ id: 6, simX: 240, simY: 440, radius: Number.POSITIVE_INFINITY }),
    ];
    for (const turretId of ['ridgebreaker', 'ashlance'] as const) {
      const aim = bot.decideAim('tactical', turretId, mixedWithBadRadius, []);
      expect(Number.isFinite(aim.aimX)).toBe(true);
      expect(Number.isFinite(aim.aimY)).toBe(true);
      expect(aim.hasEngageable).toBe(true);
    }

    // [Audit R3 Scope-1 P2-2] Negative finite radius must clamp to 0 (not yield hitCorridor = -38 < 0)
    // so an imminent threat with corrupted negative radius still wins ray scoring over a distant target.
    const negRadiusThreat = [
      makeAsher({ id: 21, simX: 270, simY: 660, radius: -50 }),
      makeAsher({ id: 22, simX: 400, simY: 200, radius: 14 }),
    ];
    for (const turretId of ['ridgebreaker', 'ashlance'] as const) {
      const aim = bot.decideAim('tactical', turretId, negRadiusThreat, []);
      expect(aim.aimX).toBeCloseTo(270, 1);
      expect(aim.aimY).toBeCloseTo(660, 1);
    }

    // [Audit R3 Scope-1 P2-2] Invalid maxHeat (NaN / 0 / +Infinity) must invalidate controller.lastHeatRatio (-1)
    // so a subsequent valid frame cannot forge a delta against a stale pre-glitch ratio.
    for (const badMaxHeat of [Number.NaN, 0, -100, Number.POSITIVE_INFINITY]) {
      const ctrl = bot.createControllerState();
      ctrl.lastHeatRatio = 0.82;
      const dec = bot.decideThrottleAction(
        'tactical',
        'ridgebreaker',
        {
          tick: 300,
          tide: 5,
          hitstopMs: 0,
          hp: 100,
          maxHp: 114,
          hasEngageable: true,
          turret: {
            heat: 50,
            maxHeat: badMaxHeat,
            overheated: false,
            throttleTier: 1,
            inRedlineZone: false,
          },
          ashers: [makeAsher({ id: 30, simX: 270, simY: 360 })],
        },
        ctrl,
        [],
      );
      expect(dec.action).toBe('none');
      expect(ctrl.lastHeatRatio).toBe(-1);
    }
  });
});
