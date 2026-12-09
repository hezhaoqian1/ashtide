import { describe, expect, it } from 'vitest';
import { CARD_BY_ID } from '../../src/data/cards.ts';
import { TIDEBRINGER_BY_ID } from '../../src/data/tidebringers.ts';
import { TURRETS, TURRET_BY_ID } from '../../src/data/turrets.ts';
import {
  META_SAVE_BACKUP_KEY,
  META_SAVE_KEY,
  META_SAVE_SCHEMA_VERSION,
  META_TURRET_UNLOCKS,
  MetaProgressionStore,
  calculateRunAshSettlement,
  computeMetaChecksum,
  createDefaultMetaSaveData,
  loadMetaSave,
  saveMetaSave,
  type StorageLike,
} from '../../src/meta/index.ts';
import {
  BOSS_ENGAGE_Y,
  DEFAULT_ASHER_SPEC,
  DEFENSE_LINE_Y,
  FIXED_DT,
  MAX_AIM_ANGLE,
  MIN_AIM_ANGLE,
  REDLINE_DAMAGE_BONUS,
  ROAD_TO_WORLD_SCALE,
  THROTTLE_TIERS,
  TICK_RATE,
  TOP_ENGAGE_Y,
  applyUpgradeCard,
  beginTide,
  computeShieldTetherReduction,
  countLiveShieldTethers,
  createSimState,
  getBossEngageY,
  hashSimState,
  isBossCorridorActive,
  isBossEntering,
  makeDataAsherSpec,
  spawnAsherFromSpec,
  stepSim,
  turretDefToCreateSimOptions,
  type Asher,
  type AsherSpec,
  type SimEvent,
  type SimState,
  type ThrottleTier,
  type TideConfig,
  type TideProvider,
} from '../../src/sim/index.ts';

function createQuietTideProvider(): TideProvider {
  return (tide: number): TideConfig => ({
    tide,
    name: `回归校验第 ${tide} 潮`,
    isBossTide: false,
    intermissionTicks: 60,
    groups: [
      {
        spec: DEFAULT_ASHER_SPEC,
        count: 1,
        spawnIntervalTicks: 1,
        startDelayTicks: 100_000,
      },
    ],
  });
}

function createMemoryStorage(): StorageLike & { readonly raw: Map<string, string> } {
  const raw = new Map<string, string>();
  return {
    raw,
    getItem(key: string): string | null {
      return raw.get(key) ?? null;
    },
    setItem(key: string, value: string): void {
      raw.set(key, value);
    },
    removeItem(key: string): void {
      raw.delete(key);
    },
  };
}

function makeTargetSpec(overrides: Partial<AsherSpec> = {}): AsherSpec {
  return {
    ...DEFAULT_ASHER_SPEC,
    id: 'regression_target',
    name: '标靶灰者',
    maxHp: 500,
    maxShield: 0,
    armor: 0,
    speed: 0,
    radius: 12,
    contactDamage: 0,
    reward: 5,
    kbResist: 0,
    ...overrides,
  };
}

describe('Guardian 1: Net-Heat 4-tier throttle exploit & cooldown scaling (3c5f14c, 4a55005)', () => {
  it('sustains infinite Tier-0 firing across all 6 canonical turrets for 1200 ticks with bounded steady-state heat and without overheating', () => {
    expect(TURRETS).toHaveLength(6);

    for (const def of TURRETS) {
      const sim = createSimState(20261130, {
        ...turretDefToCreateSimOptions(def),
        enableUpgrades: false,
        tideProvider: createQuietTideProvider(),
      });

      const tier0HeatPerShot = sim.turret.spec.heatPerShot * THROTTLE_TIERS[0].heatPerShotMult;
      let maxObservedHeat = 0;
      let overheatEvents = 0;
      let observedHeatDrops = 0;

      for (let t = 0; t < 1200; t += 1) {
        const prevHeat = sim.turret.heat;
        const events = stepSim(sim, {
          aimX: 270,
          aimY: 220,
          holdFire: true,
          throttleTier: 0,
        });
        for (const ev of events) {
          if (ev.type === 'overheat' && ev.entered) {
            overheatEvents += 1;
          }
        }
        expect(sim.turret.overheated, `${def.id} overheated at tick ${sim.tick}`).toBe(false);
        expect(sim.turret.heat, `${def.id} reached maxHeat at tick ${sim.tick}`).toBeLessThan(
          sim.turret.spec.maxHeat,
        );
        if (sim.turret.heat < prevHeat) {
          observedHeatDrops += 1;
        }
        if (sim.turret.heat > maxObservedHeat) {
          maxObservedHeat = sim.turret.heat;
        }
      }

      expect(overheatEvents, `${def.id} emitted overheat event at Tier 0`).toBe(0);
      expect(sim.turret.shotsFired, `${def.id} should fire shots at Tier 0`).toBeGreaterThanOrEqual(
        10,
      );
      // Non-vacuity: gross heat across 1200 ticks must exceed maxHeat so removing passive cooling while firing fails.
      expect(
        sim.turret.shotsFired * tier0HeatPerShot,
        `${def.id} gross Tier-0 heat over 1200 ticks must exceed maxHeat`,
      ).toBeGreaterThan(sim.turret.spec.maxHeat);
      expect(
        observedHeatDrops,
        `${def.id} must actively cool between Tier-0 shots while holdFire is true`,
      ).toBeGreaterThanOrEqual(sim.turret.shotsFired);
      expect(
        maxObservedHeat,
        `${def.id} must generate real non-zero heat on Tier-0 shots`,
      ).toBeGreaterThan(0);
      expect(
        maxObservedHeat,
        `${def.id} steady-state peak heat must stay bounded by a single Tier-0 shot`,
      ).toBeLessThanOrEqual(tier0HeatPerShot + 1e-6);
      expect(
        maxObservedHeat,
        `${def.id} steady-state peak heat must stay well below 25% maxHeat`,
      ).toBeLessThan(sim.turret.spec.maxHeat * 0.25);
    }
  });

  it('scales remaining cooldown proportionally on heavy turrets (cinderlob/ridgebreaker), enforces fireCooldownTier high-water mark without double-charging, and blocks Tier-0-shot / Tier-3-cooldown exploit', () => {
    const cinderlobOpts = {
      ...turretDefToCreateSimOptions(TURRET_BY_ID.cinderlob),
      enableUpgrades: false,
      tideProvider: createQuietTideProvider(),
    };

    // Part A: Tier 0 shot followed by immediate Tier 3 upshift rescales cooldown cleanly AND pays heat delta.
    const upshiftSim = createSimState(101, cinderlobOpts);
    const tier0BaselineSim = createSimState(101, cinderlobOpts);

    stepSim(upshiftSim, { aimX: 270, aimY: 360, holdFire: true, throttleTier: 0 });
    stepSim(tier0BaselineSim, { aimX: 270, aimY: 360, holdFire: true, throttleTier: 0 });

    expect(upshiftSim.turret.shotsFired).toBe(1);
    const tier0CdAfterShot = upshiftSim.turret.fireCooldown;
    expect(tier0CdAfterShot).toBeCloseTo(
      1 / (TURRET_BY_ID.cinderlob.stats.fireRate * THROTTLE_TIERS[0].fireRateMult),
      4,
    );
    expect(tier0CdAfterShot).toBeGreaterThan(1.25);

    stepSim(upshiftSim, { aimX: 270, aimY: 360, holdFire: true, throttleTier: 3 });
    stepSim(tier0BaselineSim, { aimX: 270, aimY: 360, holdFire: true, throttleTier: 0 });

    const expectedRescaledCd =
      tier0CdAfterShot * (THROTTLE_TIERS[0].fireRateMult / THROTTLE_TIERS[3].fireRateMult) -
      FIXED_DT;
    expect(upshiftSim.turret.fireCooldown).toBeCloseTo(expectedRescaledCd, 5);
    expect(upshiftSim.turret.fireCooldownTier).toBe(3);
    // Upshifting while on Tier-0 cooldown must charge the Tier 0 -> Tier 3 heat surcharge immediately.
    expect(upshiftSim.turret.heat).toBeGreaterThan(tier0BaselineSim.turret.heat + 25);

    let upshiftSecondShotTick = -1;
    let tier0SecondShotTick = -1;
    for (let t = 0; t < 120; t += 1) {
      stepSim(upshiftSim, { aimX: 270, aimY: 360, holdFire: true, throttleTier: 3 });
      stepSim(tier0BaselineSim, { aimX: 270, aimY: 360, holdFire: true, throttleTier: 0 });
      if (upshiftSecondShotTick < 0 && upshiftSim.turret.shotsFired >= 2) {
        upshiftSecondShotTick = upshiftSim.tick;
      }
      if (tier0SecondShotTick < 0 && tier0BaselineSim.turret.shotsFired >= 2) {
        tier0SecondShotTick = tier0BaselineSim.tick;
      }
    }

    expect(upshiftSecondShotTick).toBeGreaterThan(0);
    expect(tier0SecondShotTick).toBeGreaterThan(0);
    expect(upshiftSecondShotTick).toBeLessThan(tier0SecondShotTick - 40);

    // Part B: fireCooldownTier high-water mark charges Tier 0 -> 3 ONCE per shot and NEVER double-charges
    // on 0 -> 3 -> 0 -> 3 cycling inside the same cooldown window; surcharge-induced overheat preserves entry tick.
    const highWaterSim = createSimState(103, {
      ...cinderlobOpts,
      turretSpec: {
        ...cinderlobOpts.turretSpec,
        coolRate: 0,
      },
    });
    const baseHeatPerShot = highWaterSim.turret.spec.heatPerShot;
    stepSim(highWaterSim, { aimX: 270, aimY: 360, holdFire: true, throttleTier: 0 });
    expect(highWaterSim.turret.shotsFired).toBe(1);
    expect(highWaterSim.turret.fireCooldownTier).toBe(0);
    expect(highWaterSim.turret.heat).toBeCloseTo(baseHeatPerShot * THROTTLE_TIERS[0].heatPerShotMult, 5);

    // First upshift 0 -> 3 charges the remaining-fraction Tier 0 -> Tier 3 heat delta once.
    stepSim(highWaterSim, { aimX: 270, aimY: 360, holdFire: false, throttleTier: 3 });
    expect(highWaterSim.turret.fireCooldownTier).toBe(3);
    const heatAfterFirstUpshift = highWaterSim.turret.heat;
    expect(heatAfterFirstUpshift).toBeGreaterThan(baseHeatPerShot * 1.8);
    expect(heatAfterFirstUpshift).toBeLessThanOrEqual(
      baseHeatPerShot * THROTTLE_TIERS[3].heatPerShotMult + 1e-4,
    );

    // Downshift 3 -> 0 is free and MUST preserve fireCooldownTier === 3 high-water mark.
    stepSim(highWaterSim, { aimX: 270, aimY: 360, holdFire: false, throttleTier: 0 });
    expect(highWaterSim.turret.fireCooldownTier).toBe(3);
    expect(highWaterSim.turret.heat).toBeCloseTo(heatAfterFirstUpshift, 5);

    // Re-upshifting 0 -> 3 in the same cooldown cycle MUST NOT double-charge heat.
    stepSim(highWaterSim, { aimX: 270, aimY: 360, holdFire: false, throttleTier: 3 });
    expect(highWaterSim.turret.fireCooldownTier).toBe(3);
    expect(highWaterSim.turret.heat).toBeCloseTo(heatAfterFirstUpshift, 5);

    // Surcharge-induced overheat entry tick keeps full maxHeat and full extraLockTicks without premature cooling.
    // (Use ridgebreaker since 97a57cc excludes cinderlob/mawbore from chassis-overheat-blast.)
    const ridgeOpts = {
      ...turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker),
      enableUpgrades: false,
      tideProvider: createQuietTideProvider(),
    };
    const surchargeOhSim = createSimState(104, {
      ...ridgeOpts,
      turretSpec: {
        ...ridgeOpts.turretSpec,
        coolRate: 0,
      },
    });
    expect(applyUpgradeCard(surchargeOhSim, 'chassis-overheat-blast')).toBe(true);
    stepSim(surchargeOhSim, { aimX: 270, aimY: 360, holdFire: true, throttleTier: 0 });
    surchargeOhSim.turret.heat = surchargeOhSim.turret.spec.maxHeat - 5;
    const surchargeOhEvents = stepSim(surchargeOhSim, {
      aimX: 270,
      aimY: 360,
      holdFire: false,
      throttleTier: 3,
    });
    expect(surchargeOhEvents.some((e) => e.type === 'overheat' && e.entered)).toBe(true);
    expect(surchargeOhSim.turret.overheated).toBe(true);
    expect(surchargeOhSim.turret.heat).toBe(surchargeOhSim.turret.spec.maxHeat);
    expect(surchargeOhSim.turret.overheatExtraLockTicks).toBe(
      Math.round(surchargeOhSim.cardMods.overheatExtraLockSec * TICK_RATE),
    );

    // Part C: Exploit script alternating Tier 0 on EVERY shot tick (accounting for 3->0 cooldown expansion)
    // and Tier 3 on cooldown ticks over 600 ticks on both heavy slow turrets (cinderlob & ridgebreaker)
    // must still pay the Tier-3 heat tax (triggering overheat) and cannot beat legitimate Tier-3 fire volume.
    for (const heavyId of ['cinderlob', 'ridgebreaker'] as const) {
      const heavyOpts = {
        ...turretDefToCreateSimOptions(TURRET_BY_ID[heavyId]),
        enableUpgrades: false,
        tideProvider: createQuietTideProvider(),
      };
      const legitTier3Sim = createSimState(202, heavyOpts);
      const exploitSim = createSimState(202, heavyOpts);

      let legitOverheats = 0;
      let exploitOverheats = 0;
      let exploitTier0Shots = 0;
      let exploitUpshiftsToTier3 = 0;

      for (let t = 0; t < 1800; t += 1) {
        const legitEvents = stepSim(legitTier3Sim, {
          aimX: 270,
          aimY: 360,
          holdFire: true,
          throttleTier: 3,
        });
        for (const ev of legitEvents) {
          if (ev.type === 'overheat' && ev.entered) {
            legitOverheats += 1;
          }
        }

        // Drop to Tier 0 whenever Tier 3 would fire on this tick (and hold Tier 0 for 1-2 ticks if 3->0
        // cooldown expansion delays firing slightly), ensuring 100% of shots genuinely fire at Tier 0
        // before immediately upshifting to Tier 3 on cooldown ticks.
        const readyAtCurrentTier = exploitSim.turret.fireCooldown <= FIXED_DT + 1e-6;
        const maxExpandedTier0Window =
          FIXED_DT * (THROTTLE_TIERS[3].fireRateMult / THROTTLE_TIERS[0].fireRateMult) + 1e-6;
        const finishingTier0Window =
          exploitSim.turret.throttleTier === 0 &&
          exploitSim.turret.fireCooldown <= maxExpandedTier0Window;
        const exploitTier: ThrottleTier =
          !exploitSim.turret.overheated && (readyAtCurrentTier || finishingTier0Window) ? 0 : 3;

        const exploitEvents = stepSim(exploitSim, {
          aimX: 270,
          aimY: 360,
          holdFire: true,
          throttleTier: exploitTier,
        });
        for (const ev of exploitEvents) {
          if (ev.type === 'overheat' && ev.entered) {
            exploitOverheats += 1;
          } else if (ev.type === 'fire' && exploitTier === 0) {
            exploitTier0Shots += 1;
          } else if (ev.type === 'throttle_change' && ev.prevTier === 0 && ev.tier === 3) {
            exploitUpshiftsToTier3 += 1;
          }
        }
      }

      // Every exploit shot genuinely fired at Tier 0 and upshifted to Tier 3 repeatedly,
      // yet still overheated and could not exceed legitimate Tier-3 shot volume.
      expect(exploitTier0Shots, `${heavyId}: all exploit shots must fire at Tier 0`).toBe(
        exploitSim.turret.shotsFired,
      );
      expect(exploitTier0Shots, `${heavyId}: exploit shot count`).toBeGreaterThanOrEqual(5);
      expect(exploitUpshiftsToTier3, `${heavyId}: exploit upshift count`).toBeGreaterThanOrEqual(5);
      expect(legitOverheats, `${heavyId}: legit Tier-3 overheats`).toBeGreaterThanOrEqual(2);
      expect(exploitOverheats, `${heavyId}: exploit must still overheat`).toBeGreaterThanOrEqual(2);
      expect(
        exploitSim.turret.shotsFired,
        `${heavyId}: exploit shots must not exceed legit Tier-3`,
      ).toBeLessThanOrEqual(legitTier3Sim.turret.shotsFired);
    }
  });
});

describe('Guardian 2: kill_heat_vent + overheat_blast same-tick unlock exploit & leaky-bucket cap (6b6a36b, e381514, 8d58825)', () => {
  it('blocks same-tick overheat_blast kills (and shrapnel cascades) from cutting overheat lock or unlocking', () => {
    const sim = createSimState(303, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker),
      enableUpgrades: false,
      tideProvider: createQuietTideProvider(),
    });

    expect(applyUpgradeCard(sim, 'chassis-kill-vent')).toBe(true);
    expect(applyUpgradeCard(sim, 'chassis-overheat-blast')).toBe(true);
    expect(applyUpgradeCard(sim, 'ballistics-shrapnel-deathburst')).toBe(true);

    const setupEvents: SimEvent[] = [];
    // Place 6 low-HP ashers well inside overheat blast reach near defense line (y = 780)
    for (let i = 0; i < 6; i += 1) {
      spawnAsherFromSpec(
        sim,
        makeTargetSpec({ id: `blast_fodder_${i}`, maxHp: 20, radius: 12 }),
        170 + i * 40,
        setupEvents,
        780,
      );
    }
    // Place an edge-of-blast carrier right at world blast radius (distance = R <= R + 12) + outside-blast neighbor
    // (distance = R + 30 > R + 12, within corpseShrapnelRadius * ROAD_TO_WORLD_SCALE + 24) to prove corpse-shrapnel
    // chain kills triggered by overheat_blast also stay blocked.
    const blastWorldRadius = sim.cardMods.overheatBlastRadius * ROAD_TO_WORLD_SCALE;
    const carrierY = sim.world.defenseLineY - blastWorldRadius;
    const carrierHp = Math.max(60, Math.floor(sim.cardMods.overheatBlastDamage * 0.75));
    spawnAsherFromSpec(
      sim,
      makeTargetSpec({ id: 'blast_shrapnel_carrier', maxHp: carrierHp, radius: 12 }),
      270,
      setupEvents,
      carrierY,
    );
    spawnAsherFromSpec(
      sim,
      makeTargetSpec({ id: 'shrapnel_chain_victim', maxHp: 5, radius: 12 }),
      270,
      setupEvents,
      carrierY - 30,
    );

    // Push heat to the brink of overheat so the next single shot triggers overheat + overheat_blast.
    sim.turret.heat = sim.turret.spec.maxHeat - 1;
    // Aim away from the fodder so only overheat_blast (and its shrapnel) kills them on the overheat tick.
    const events = stepSim(sim, {
      aimX: 60,
      aimY: 120,
      holdFire: true,
      throttleTier: 3,
    });

    const overheatEntered = events.some((e) => e.type === 'overheat' && e.entered);
    const overheatExited = events.some((e) => e.type === 'overheat' && !e.entered);
    const blastEvent = events.find((e) => e.type === 'overheat_blast');
    const killEvents = events.filter((e) => e.type === 'kill');

    expect(overheatEntered).toBe(true);
    expect(overheatExited).toBe(false);
    expect(blastEvent).toBeDefined();
    if (blastEvent && blastEvent.type === 'overheat_blast') {
      // Only the 6 near-line fodder + 1 edge carrier are directly in blast range; the 8th dies via shrapnel chain.
      expect(blastEvent.hitCount).toBe(7);
    }
    expect(killEvents).toHaveLength(8);
    expect(killEvents.some((e) => e.kind === 'shrapnel_chain_victim')).toBe(true);
    expect(sim.turret.overheated).toBe(true);
    expect(sim.turret.heat).toBe(sim.turret.spec.maxHeat);
    expect(sim.turret.overheatCycleLockCutUsedSec).toBe(0);
    expect(sim.turret.overheatExtraLockTicks).toBe(
      Math.round(sim.cardMods.overheatExtraLockSec * TICK_RATE),
    );
    // Blocked same-tick overheat_blast + shrapnel kills must also leave leaky-bucket budget untouched.
    expect(sim.cardMods.killHeatRefundBudget).toBeCloseTo(
      sim.cardMods.killHeatRefundMaxPerSec,
      6,
    );
  });

  it('caps total kill_heat_vent lock-cut at maxLockCutRatio (50%) across base and extraLockTicks cycles and preserves sub-threshold heat (e381514, 8d58825)', () => {
    const baseSpec = turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker);
    // Part A: Pure chassis-kill-vent 3.0s base overheat lock (maxHeat=40, unlockRatio=0.25, overheatCoolRate=10)
    // saturates the 50% lock-cut ceiling (1.5s = 15 heat) via [C4-2] decoupled overheat kill lock-cut.
    const sim = createSimState(404, {
      ...baseSpec,
      turretSpec: {
        ...baseSpec.turretSpec,
        damage: 80,
        pierce: 25,
        projectileSpeed: 300,
        spreadRad: 0,
        heatSpreadRad: 0,
        maxHeat: 40,
        heatPerShot: 40,
        coolRate: 10,
        overheatCoolRate: 10,
        overheatUnlockRatio: 0.25,
      },
      enableUpgrades: false,
      tideProvider: createQuietTideProvider(),
    });

    expect(applyUpgradeCard(sim, 'chassis-kill-vent')).toBe(true);
    expect(sim.cardMods.killOverheatMaxLockCutRatio).toBeCloseTo(0.5, 6);

    const setupEvents: SimEvent[] = [];
    for (let i = 0; i < 24; i += 1) {
      spawnAsherFromSpec(
        sim,
        makeTargetSpec({ id: `column_fodder_${i}`, maxHp: 5, radius: 10 }),
        270,
        setupEvents,
        750 - i * 24,
      );
    }

    // Tick 1: single shot immediately overheats turret while launching a slow high-pierce slug up the column.
    const fireEvents = stepSim(sim, {
      aimX: 270,
      aimY: 100,
      holdFire: true,
      throttleTier: 1,
    });
    expect(fireEvents.some((e) => e.type === 'overheat' && e.entered)).toBe(true);
    expect(sim.turret.overheated).toBe(true);

    const initialLockSec = sim.turret.overheatCycleInitialLockSec ?? 0;
    expect(initialLockSec).toBeCloseTo(3.0, 5);
    const maxAllowedCutSec = initialLockSec * sim.cardMods.killOverheatMaxLockCutRatio;

    let lockedTicks = 1;
    let maxObservedCutSec = 0;
    let killsDuringOverheat = 0;

    for (let t = 0; t < 240; t += 1) {
      const wasOverheated = sim.turret.overheated;
      const evs = stepSim(sim, {
        aimX: 270,
        aimY: 100,
        holdFire: false,
        throttleTier: 1,
      });
      if (wasOverheated) {
        killsDuringOverheat += evs.filter((e) => e.type === 'kill').length;
      }
      if (sim.turret.overheated) {
        lockedTicks += 1;
        const usedCut = sim.turret.overheatCycleLockCutUsedSec ?? 0;
        if (usedCut > maxObservedCutSec) {
          maxObservedCutSec = usedCut;
        }
        expect(usedCut).toBeLessThanOrEqual(maxAllowedCutSec + 1e-6);
      } else {
        break;
      }
    }

    // Must have killed enough ashers to saturate the 50% cap, unlocked cleanly, and stayed locked >= 50% of initial lock.
    expect(sim.turret.overheated).toBe(false);
    expect(killsDuringOverheat).toBeGreaterThanOrEqual(15);
    expect(maxObservedCutSec).toBeGreaterThan(maxAllowedCutSec * 0.95);
    expect(maxObservedCutSec).toBeLessThanOrEqual(maxAllowedCutSec + 1e-6);
    const minExpectedLockedTicks = Math.floor(initialLockSec * 0.5 * TICK_RATE);
    expect(lockedTicks).toBeGreaterThanOrEqual(minExpectedLockedTicks);
    expect(lockedTicks).toBeLessThan(Math.ceil(initialLockSec * 0.6 * TICK_RATE));

    // Part B: Combined chassis-kill-vent + chassis-overheat-blast (overheatExtraLockTicks > 0)
    // shaves extraLockTicks during overheat yet saturates and caps combined lock-cut at 50% of (baseCoolSec + extraLockSec).
    const comboSim = createSimState(405, {
      ...baseSpec,
      turretSpec: {
        ...baseSpec.turretSpec,
        damage: 80,
        pierce: 36,
        projectileSpeed: 700,
        spreadRad: 0,
        heatSpreadRad: 0,
        maxHeat: 40,
        heatPerShot: 40,
        coolRate: 10,
        overheatCoolRate: 10,
        overheatUnlockRatio: 0.25,
      },
      enableUpgrades: false,
      tideProvider: createQuietTideProvider(),
    });
    expect(applyUpgradeCard(comboSim, 'chassis-kill-vent')).toBe(true);
    expect(applyUpgradeCard(comboSim, 'chassis-overheat-blast')).toBe(true);

    const comboSetupEvents: SimEvent[] = [];
    // Place 30 targets strictly outside overheat_blast radius (firstY = turret.y - blastRadius - 18 ~= 602,
    // spaced 18px apart down to ~80) so the 700 px/s bolt reaches the first target in ~0.31s (shaving
    // extraLockTicks under both 0.55s and 0.35s extra-lock tunings) and keeps killing for ~0.78s so
    // decoupled [C4-2] overheat kill lock-cuts saturate the 50% lock-cut cap cleanly.
    const comboFirstY = Math.floor(comboSim.turret.y - comboSim.cardMods.overheatBlastRadius - 18);
    for (let i = 0; i < 30; i += 1) {
      spawnAsherFromSpec(
        comboSim,
        makeTargetSpec({ id: `combo_fodder_${i}`, maxHp: 5, radius: 10 }),
        270,
        comboSetupEvents,
        comboFirstY - i * 18,
      );
    }

    const comboStartEvents = stepSim(comboSim, {
      aimX: 270,
      aimY: 100,
      holdFire: true,
      throttleTier: 1,
    });
    expect(comboStartEvents.some((e) => e.type === 'overheat' && e.entered)).toBe(true);
    const comboBlastEvent = comboStartEvents.find((e) => e.type === 'overheat_blast');
    expect(comboBlastEvent).toBeDefined();
    if (comboBlastEvent && comboBlastEvent.type === 'overheat_blast') {
      expect(comboBlastEvent.hitCount).toBe(0);
    }
    expect(comboStartEvents.filter((e) => e.type === 'kill')).toHaveLength(0);
    const comboInitialLockSec = comboSim.turret.overheatCycleInitialLockSec ?? 0;
    const expectedExtraLockSec =
      Math.round(comboSim.cardMods.overheatExtraLockSec * TICK_RATE) / TICK_RATE;
    expect(comboInitialLockSec).toBeCloseTo(3.0 + expectedExtraLockSec, 5);
    const comboMaxAllowedCutSec =
      comboInitialLockSec * comboSim.cardMods.killOverheatMaxLockCutRatio;

    let comboLockedTicks = 1;
    let comboShavedExtraTicks = 0;
    let comboMaxCutSec = 0;
    let comboKillsDuringOverheat = 0;

    for (let t = 0; t < 300; t += 1) {
      const wasOverheated = comboSim.turret.overheated;
      const prevExtra = comboSim.turret.overheatExtraLockTicks;
      const evs = stepSim(comboSim, { aimX: 270, aimY: 100, holdFire: false, throttleTier: 1 });
      if (wasOverheated) {
        comboKillsDuringOverheat += evs.filter((e) => e.type === 'kill').length;
      }
      if (comboSim.turret.overheated) {
        comboLockedTicks += 1;
        if (prevExtra > 0 && prevExtra - comboSim.turret.overheatExtraLockTicks > 1) {
          comboShavedExtraTicks += prevExtra - comboSim.turret.overheatExtraLockTicks - 1;
        }
        const usedCut = comboSim.turret.overheatCycleLockCutUsedSec ?? 0;
        if (usedCut > comboMaxCutSec) {
          comboMaxCutSec = usedCut;
        }
        expect(usedCut).toBeLessThanOrEqual(comboMaxAllowedCutSec + 1e-6);
      } else {
        break;
      }
    }

    expect(comboSim.turret.overheated).toBe(false);
    expect(comboKillsDuringOverheat).toBeGreaterThanOrEqual(20);
    expect(comboShavedExtraTicks).toBeGreaterThan(0);
    expect(comboMaxCutSec).toBeGreaterThan(comboMaxAllowedCutSec * 0.95);
    expect(comboMaxCutSec).toBeLessThanOrEqual(comboMaxAllowedCutSec + 1e-6);
    expect(comboLockedTicks).toBeGreaterThanOrEqual(Math.floor(comboInitialLockSec * 0.5 * TICK_RATE));
    expect(comboLockedTicks).toBeLessThan(Math.ceil(comboInitialLockSec * 0.6 * TICK_RATE));

    // Part C (8d58825 / C4-2): When overheated with extraLockTicks > 0 and heat already at unlockThreshold,
    // kill_heat_vent MUST NOT vent heat below unlockThreshold or drain normal-state killHeatRefundBudget;
    // it preserves heat === unlockThreshold and applies full decoupled lock-cut to extraLockTicks.
    const subThreshSim = createSimState(406, {
      ...baseSpec,
      turretSpec: {
        ...baseSpec.turretSpec,
        damage: 80,
        pierce: 10,
        projectileSpeed: 1200,
        spreadRad: 0,
        heatSpreadRad: 0,
      },
      enableUpgrades: false,
      tideProvider: createQuietTideProvider(),
    });
    expect(applyUpgradeCard(subThreshSim, 'chassis-kill-vent')).toBe(true);
    expect(applyUpgradeCard(subThreshSim, 'chassis-overheat-blast')).toBe(true);

    const subSetupEvents: SimEvent[] = [];
    for (let i = 0; i < 6; i += 1) {
      spawnAsherFromSpec(
        subThreshSim,
        makeTargetSpec({ id: `sub_thresh_${i}`, maxHp: 5, radius: 10 }),
        270,
        subSetupEvents,
        620 - i * 15,
      );
    }

    // Launch an in-flight piercing bolt, then place turret in the late-overheat state (heat === unlockThreshold, extraLockTicks === 60).
    stepSim(subThreshSim, { aimX: 270, aimY: 100, holdFire: true, throttleTier: 1 });
    const unlockThreshold =
      subThreshSim.turret.spec.maxHeat * subThreshSim.turret.spec.overheatUnlockRatio;
    const baseCoolSec =
      (subThreshSim.turret.spec.maxHeat - unlockThreshold) /
      subThreshSim.turret.spec.overheatCoolRate;
    // [C4-2] Unthrottled 6 kills * round(0.14*60)=8 ticks shave 48 ticks + ~16 passive ticks = 64 ticks,
    // so start at 80 extraLockTicks to keep turret overheated after all 6 kills and verify sub-threshold heat preservation.
    const initialExtraLockTicks = 80;
    subThreshSim.turret.overheated = true;
    subThreshSim.turret.heat = unlockThreshold;
    subThreshSim.turret.overheatExtraLockTicks = initialExtraLockTicks;
    subThreshSim.turret.overheatCycleInitialLockSec = baseCoolSec + initialExtraLockTicks / TICK_RATE;
    subThreshSim.turret.overheatCycleLockCutUsedSec = 0;
    subThreshSim.cardMods.killHeatRefundBudget = subThreshSim.cardMods.killHeatRefundMaxPerSec;

    let subKills = 0;
    let passiveTicks = 0;
    for (let t = 0; t < 25; t += 1) {
      const evs = stepSim(subThreshSim, { aimX: 270, aimY: 100, holdFire: false, throttleTier: 1 });
      passiveTicks += 1;
      subKills += evs.filter((e) => e.type === 'kill').length;
      if (subKills === 6) {
        break;
      }
    }

    expect(subKills).toBe(6);
    expect(subThreshSim.turret.overheated).toBe(true);
    expect(subThreshSim.turret.heat).toBe(unlockThreshold);
    const shavedExtraByKills =
      initialExtraLockTicks - passiveTicks - subThreshSim.turret.overheatExtraLockTicks;
    // [C4-2 / R37-4] 6 decoupled kills shave 6 * round(0.14 * 60) = 48 ticks without draining killHeatRefundBudget
    expect(shavedExtraByKills).toBeGreaterThanOrEqual(45);
    expect(subThreshSim.cardMods.killHeatRefundBudget).toBeCloseTo(
      subThreshSim.cardMods.killHeatRefundMaxPerSec,
      6,
    );
    expect(subThreshSim.turret.overheatCycleLockCutUsedSec).toBeCloseTo(
      shavedExtraByKills / TICK_RATE,
      4,
    );
  });

  it('preserves killHeatRefundBudget on 0-heat kills and caps per-second refund at killHeatRefundMaxPerSec', () => {
    // Part A: 0-heat kill must not drain killHeatRefundBudget.
    const zeroHeatSim = createSimState(505, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID.ashrain),
      enableUpgrades: false,
      tideProvider: createQuietTideProvider(),
    });
    expect(applyUpgradeCard(zeroHeatSim, 'chassis-kill-vent')).toBe(true);

    const setupEventsA: SimEvent[] = [];
    spawnAsherFromSpec(
      zeroHeatSim,
      makeTargetSpec({ id: 'distant_zero_heat_target', maxHp: 5, radius: 14 }),
      270,
      setupEventsA,
      150,
    );

    // Fire 1 low-heat Tier-0 shot (1.20 heat); cools back to 0 in ~6 ticks while bullet takes ~38 ticks to reach y=150.
    stepSim(zeroHeatSim, { aimX: 270, aimY: 150, holdFire: true, throttleTier: 0 });
    expect(zeroHeatSim.projectiles.length).toBeGreaterThanOrEqual(1);

    let killedAtZeroHeat = false;
    for (let t = 0; t < 60; t += 1) {
      const evs = stepSim(zeroHeatSim, { aimX: 270, aimY: 150, holdFire: false, throttleTier: 0 });
      if (evs.some((e) => e.type === 'kill')) {
        expect(zeroHeatSim.turret.heat).toBe(0);
        expect(zeroHeatSim.cardMods.killHeatRefundBudget).toBeCloseTo(
          zeroHeatSim.cardMods.killHeatRefundMaxPerSec,
          6,
        );
        killedAtZeroHeat = true;
        break;
      }
    }
    expect(killedAtZeroHeat).toBe(true);

    // Part B: Rapid high-heat kills cap refunded heat at killHeatRefundMaxPerSec (10.0/s), never uncapped 15 * 4.4 = 66,
    // and subsequent kills 0.5s later only get the leaky-bucket refill (~5.0 heat), not another full 10.0.
    const capSim = createSimState(506, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID.cinderlob),
      enableUpgrades: false,
      tideProvider: createQuietTideProvider(),
    });
    expect(applyUpgradeCard(capSim, 'chassis-kill-vent')).toBe(true);
    const killVentEff = CARD_BY_ID['chassis-kill-vent']!.ruleHook.effects.find(
      (e) => e.kind === 'kill_heat_vent',
    );
    expect(killVentEff?.kind).toBe('kill_heat_vent');
    const expectedMaxRefundPerSec =
      killVentEff?.kind === 'kill_heat_vent' ? killVentEff.maxHeatRefundPerSec : 0;
    const maxRefundPerSec = capSim.cardMods.killHeatRefundMaxPerSec;
    expect(maxRefundPerSec).toBe(expectedMaxRefundPerSec);

    const spawnCluster = (prefix: string): void => {
      const evs: SimEvent[] = [];
      for (let i = 0; i < 15; i += 1) {
        const col = i % 5;
        const row = Math.floor(i / 5);
        spawnAsherFromSpec(
          capSim,
          makeTargetSpec({ id: `${prefix}_${i}`, maxHp: 10, radius: 10 }),
          230 + col * 20,
          evs,
          330 + row * 20,
        );
      }
    };
    spawnCluster('burst_a');

    // Fire Mortar #1 at Tier 3 (42.75 heat); passive cooling for 30 ticks (~5.16) leaves ~37.6 heat on detonation.
    stepSim(capSim, { aimX: 270, aimY: 350, holdFire: true, throttleTier: 3 });

    let firstDetonatedTick = -1;
    for (let t = 0; t < 45; t += 1) {
      const heatBeforeTick = capSim.turret.heat;
      const evs = stepSim(capSim, { aimX: 270, aimY: 350, holdFire: false, throttleTier: 3 });
      if (evs.some((e) => e.type === 'mortar_detonate')) {
        expect(evs.filter((e) => e.type === 'kill')).toHaveLength(15);
        const passiveCoolPerTick = capSim.turret.spec.coolRate * FIXED_DT;
        const heatRefunded = heatBeforeTick - passiveCoolPerTick - capSim.turret.heat;
        expect(heatRefunded).toBeGreaterThan(maxRefundPerSec - 0.05);
        expect(heatRefunded).toBeLessThanOrEqual(maxRefundPerSec + 1e-6);
        expect(capSim.cardMods.killHeatRefundBudget).toBeLessThanOrEqual(1e-6);
        expect(capSim.turret.heat).toBeGreaterThan(20);
        firstDetonatedTick = capSim.tick;
        break;
      }
    }
    expect(firstDetonatedTick).toBeGreaterThan(0);

    // Immediately fire Mortar #2 once cooldown completes (~10 ticks later, detonating ~40 ticks = 0.67s after #1)
    // into a fresh 15-asher cluster: leaky-bucket refill limits refund to elapsedSec * 10, strictly below 10.
    spawnCluster('burst_b');
    let secondShotFired = false;
    let secondDetonated = false;
    for (let t = 0; t < 60; t += 1) {
      const heatBeforeTick = capSim.turret.heat;
      const evs = stepSim(capSim, {
        aimX: 270,
        aimY: 350,
        holdFire: !secondShotFired,
        throttleTier: 3,
      });
      if (evs.some((e) => e.type === 'fire')) {
        secondShotFired = true;
      }
      if (evs.some((e) => e.type === 'mortar_detonate')) {
        const killsOnTick = evs.filter((e) => e.type === 'kill').length;
        expect(killsOnTick).toBe(15);
        const elapsedSec = (capSim.tick - firstDetonatedTick) * FIXED_DT;
        const expectedLeakyCap = Math.min(maxRefundPerSec, elapsedSec * maxRefundPerSec);
        const passiveCoolPerTick = capSim.turret.spec.coolRate * FIXED_DT;
        const heatRefunded = heatBeforeTick - passiveCoolPerTick - capSim.turret.heat;
        expect(elapsedSec).toBeLessThan(0.9);
        expect(heatRefunded).toBeLessThanOrEqual(expectedLeakyCap + 0.05);
        expect(heatRefunded).toBeGreaterThan(expectedLeakyCap - 0.25);
        secondDetonated = true;
        break;
      }
    }
    expect(secondDetonated).toBe(true);
  });
});

describe('Guardian 3: canonical 6-turret delivery combat regressions (5bee5ce, 9b2d098, 8c2c991)', () => {
  it('clamps mawbore 19-degree fan pellets within [MIN_AIM_ANGLE, MAX_AIM_ANGLE] at extreme bottom corners', () => {
    const corners: ReadonlyArray<{ readonly label: string; readonly x: number; readonly y: number }> = [
      { label: 'bottom-left', x: 0, y: 844 },
      { label: 'bottom-right', x: 540, y: 844 },
    ];

    for (const heatRatio of [0, 0.8] as const) {
      for (const corner of corners) {
        const sim = createSimState(606, {
          ...turretDefToCreateSimOptions(TURRET_BY_ID.mawbore),
          enableUpgrades: false,
          tideProvider: createQuietTideProvider(),
        });
        // Test both cold-bore pure 19° fan and 80% heat with maximum heatSpreadRad expansion.
        sim.turret.heat = sim.turret.spec.maxHeat * heatRatio;

        stepSim(sim, {
          aimX: corner.x,
          aimY: corner.y,
          holdFire: true,
          throttleTier: 1,
        });

        expect(
          sim.projectiles.length,
          `${corner.label} (heatRatio=${heatRatio}) should spawn 5 pellets`,
        ).toBe(5);
        for (const proj of sim.projectiles) {
          const angle = Math.atan2(proj.vy, proj.vx);
          expect(
            angle,
            `${corner.label} pellet angle ${angle} below MIN_AIM_ANGLE`,
          ).toBeGreaterThanOrEqual(MIN_AIM_ANGLE - 1e-6);
          expect(
            angle,
            `${corner.label} pellet angle ${angle} above MAX_AIM_ANGLE`,
          ).toBeLessThanOrEqual(MAX_AIM_ANGLE + 1e-6);
          expect(proj.vy, `${corner.label} pellet must travel upward (vy < 0)`).toBeLessThan(0);
        }

        // Advance 5 ticks and confirm every surviving pellet stays strictly above turret baseline (no downward leak).
        for (let t = 0; t < 5; t += 1) {
          stepSim(sim, { aimX: corner.x, aimY: corner.y, holdFire: false, throttleTier: 1 });
          for (const proj of sim.projectiles) {
            expect(proj.y).toBeLessThan(sim.turret.y);
            expect(proj.vy).toBeLessThan(0);
          }
        }
      }
    }
  });

  it('enforces tidereel hover pierce+1 target cap (shared outbound+hover budget) and applies knockback on hover and return', () => {
    const sim = createSimState(707, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID.tidereel),
      enableUpgrades: false,
      tideProvider: createQuietTideProvider(),
    });
    const maxHitsPerPhase = sim.turret.spec.pierce + 1;
    expect(maxHitsPerPhase).toBe(4);

    // Place 7 high-HP stationary ashers in the lateral hover ring around apex (270, 420):
    // outside outbound sweep reach (bladeRadius 14.3 + r 8 = 22.3 < |dx| 26..29) yet inside
    // hover reach (blastRadius 26 + r 8 = 34.0), respecting b4f9bd0's shared outbound+hover pierce cap.
    // Place 1 sentinel on the flank return arc (242, 640, r=12 -> |dx|=28 > 26.3 outbound reach)
    // to verify return-phase pierce reset and knockback independently.
    const setupEvents: SimEvent[] = [];
    const apexClusterPositions: ReadonlyArray<readonly [number, number]> = [
      [244, 420],
      [296, 420],
      [243, 408],
      [297, 408],
      [243, 432],
      [297, 432],
      [241, 420],
    ];
    const clusterAshers: Asher[] = [];
    for (let i = 0; i < apexClusterPositions.length; i += 1) {
      const pos = apexClusterPositions[i];
      if (!pos) {
        throw new Error('Missing apex cluster position');
      }
      clusterAshers.push(
        spawnAsherFromSpec(
          sim,
          makeTargetSpec({ id: `blade_cluster_${i}`, maxHp: 600, radius: 8 }),
          pos[0],
          setupEvents,
          pos[1],
        ),
      );
    }
    const returnSentinel = spawnAsherFromSpec(
      sim,
      makeTargetSpec({ id: 'blade_return_sentinel', maxHp: 600, radius: 12 }),
      242,
      setupEvents,
      640,
    );

    // Fire 1 returning blade aimed straight at the apex cluster.
    stepSim(sim, { aimX: 270, aimY: 420, holdFire: true, throttleTier: 1 });
    expect(sim.projectiles).toHaveLength(1);

    const outboundHitIds = new Set<number>();
    const hoverHitIds = new Set<number>();
    const yBeforeHover = new Map<number, number>();
    const yAfterHover = new Map<number, number>();
    let enteredHover = false;
    let enteredReturn = false;
    let inRangeAtHoverStart = 0;
    let sentinelYBeforeReturn = 0;
    let returnHitSentinel = false;

    for (let t = 0; t < 160; t += 1) {
      const bladeBefore = sim.projectiles[0];
      if (!bladeBefore) {
        break;
      }
      const phaseBefore = bladeBefore.bladePhase;

      if (phaseBefore === 'hover' && !enteredHover) {
        enteredHover = true;
        const hoverRadius = Math.max(bladeBefore.radius, bladeBefore.blastRadius ?? 0);
        for (const a of clusterAshers) {
          yBeforeHover.set(a.id, a.y);
          if (Math.hypot(a.x - bladeBefore.x, a.y - bladeBefore.y) <= hoverRadius + a.radius) {
            inRangeAtHoverStart += 1;
          }
        }
      }
      if (phaseBefore === 'return' && !enteredReturn) {
        enteredReturn = true;
        // Snapshot cluster Y right as hover finishes (before the return-phase step runs) to isolate hover knockback.
        for (const a of clusterAshers) {
          yAfterHover.set(a.id, a.y);
        }
        sentinelYBeforeReturn = returnSentinel.y;
      }

      const evs = stepSim(sim, { aimX: 270, aimY: 420, holdFire: false, throttleTier: 1 });

      if (phaseBefore === 'outbound') {
        for (const ev of evs) {
          if (ev.type === 'hit') {
            outboundHitIds.add(ev.targetId);
          }
        }
      } else if (phaseBefore === 'hover') {
        for (const ev of evs) {
          if (ev.type === 'hit') {
            hoverHitIds.add(ev.targetId);
          }
        }
      } else if (phaseBefore === 'return') {
        for (const ev of evs) {
          if (ev.type === 'hit' && ev.targetId === returnSentinel.id) {
            returnHitSentinel = true;
          }
        }
      }
    }

    expect(enteredHover).toBe(true);
    expect(enteredReturn).toBe(true);
    expect(outboundHitIds.size).toBe(0);
    // Confirm >= 5 targets (all 7) were genuinely inside hover radius when hover began so cap assertion is non-vacuous.
    expect(inRangeAtHoverStart).toBeGreaterThanOrEqual(5);
    // Even with 7 targets inside hover radius, shared outbound+hover must cap at pierce + 1 (= 4) distinct targets.
    expect(hoverHitIds.size).toBe(maxHitsPerPhase);
    expect(outboundHitIds.size + hoverHitIds.size).toBe(maxHitsPerPhase);

    for (const hitId of hoverHitIds) {
      const yPrev = yBeforeHover.get(hitId);
      const yPostHover = yAfterHover.get(hitId);
      expect(yPrev).toBeDefined();
      expect(yPostHover).toBeDefined();
      if (yPrev !== undefined && yPostHover !== undefined) {
        expect(yPostHover, `hover hit target ${hitId} must be knocked backward during hover`).toBeLessThan(
          yPrev,
        );
      }
    }

    expect(returnHitSentinel).toBe(true);
    expect(returnSentinel.y).toBeLessThan(sentinelYBeforeReturn);
  });

  it('[R28-D2.2] enforces non-vacuous shared outbound+hover pierce cap (2 outbound + 2 hover = 4, zero re-hit, return still resets)', () => {
    const sim = createSimState(708, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID.tidereel),
      enableUpgrades: false,
      tideProvider: createQuietTideProvider(),
    });
    const maxHitsPerPhase = sim.turret.spec.pierce + 1;
    expect(maxHitsPerPhase).toBe(4);

    // Place 2 targets on the outbound centerline (MUST be hit during outbound -> outboundHitIds.size === 2),
    // with the second pinned inside the hover apex radius (270, 442 -> dist ~22px <= hoverRadius 26 + r 8 = 34px)
    // so a regression resetting proj.hitIds on hover entry immediately re-hits it and fails!
    // Place 5 targets in the lateral hover ring around apex (270, 420) outside outbound sweep reach
    // (|dx|=26..29 > bladeRadius 14.3 + r 8 = 22.3, inside hover reach 26 + 8 = 34.0).
    // With shared outbound+hover pierce budget (b4f9bd0), hover MUST cap at 4 - 2 = 2 distinct targets,
    // continue piercedCount as [2, 3], MUST NOT re-hit outbound targets, and return MUST reset piercedCount to 0.
    const setupEvents: SimEvent[] = [];
    const outboundPositions: ReadonlyArray<readonly [number, number, number]> = [
      [270, 680, 0],
      [270, 442, 1],
    ];
    const hoverRingPositions: ReadonlyArray<readonly [number, number]> = [
      [244, 420],
      [296, 420],
      [243, 408],
      [297, 408],
      [243, 432],
    ];
    const outboundAshers: Asher[] = outboundPositions.map(([x, y, kbResist], i) =>
      spawnAsherFromSpec(
        sim,
        makeTargetSpec({ id: `blade_outbound_${i}`, maxHp: 600, radius: 8, kbResist }),
        x,
        setupEvents,
        y,
      ),
    );
    const hoverRingAshers: Asher[] = hoverRingPositions.map(([x, y], i) =>
      spawnAsherFromSpec(
        sim,
        makeTargetSpec({ id: `blade_hover_ring_${i}`, maxHp: 600, radius: 8 }),
        x,
        setupEvents,
        y,
      ),
    );
    const returnSentinel = spawnAsherFromSpec(
      sim,
      makeTargetSpec({ id: 'blade_shared_return_sentinel', maxHp: 600, radius: 12 }),
      242,
      setupEvents,
      560,
    );

    stepSim(sim, { aimX: 270, aimY: 420, holdFire: true, throttleTier: 1 });
    expect(sim.projectiles).toHaveLength(1);

    const outboundHitIds = new Set<number>();
    const hoverHitIds = new Set<number>();
    const outboundPiercedCounts: number[] = [];
    const hoverPiercedCounts: number[] = [];
    const returnPiercedCounts: number[] = [];
    let enteredHover = false;
    let enteredReturn = false;
    let inRangeAtHoverStart = 0;
    let outboundInHoverRange = 0;
    let returnHitSentinel = false;
    let sentinelYBeforeReturn = 0;

    for (let t = 0; t < 160; t += 1) {
      const bladeBefore = sim.projectiles[0];
      if (!bladeBefore) break;
      const phaseBefore = bladeBefore.bladePhase;

      if (phaseBefore === 'hover' && !enteredHover) {
        enteredHover = true;
        const hoverRadius = Math.max(bladeBefore.radius, bladeBefore.blastRadius ?? 0);
        for (const a of hoverRingAshers) {
          if (Math.hypot(a.x - bladeBefore.x, a.y - bladeBefore.y) <= hoverRadius + a.radius) {
            inRangeAtHoverStart += 1;
          }
        }
        for (const a of outboundAshers) {
          if (Math.hypot(a.x - bladeBefore.x, a.y - bladeBefore.y) <= hoverRadius + a.radius) {
            outboundInHoverRange += 1;
          }
        }
      }
      if (phaseBefore === 'return' && !enteredReturn) {
        enteredReturn = true;
        sentinelYBeforeReturn = returnSentinel.y;
      }

      const evs = stepSim(sim, { aimX: 270, aimY: 420, holdFire: false, throttleTier: 1 });
      for (const ev of evs) {
        if (ev.type !== 'hit') continue;
        if (phaseBefore === 'outbound') {
          outboundHitIds.add(ev.targetId);
          outboundPiercedCounts.push(ev.piercedCount ?? -1);
        } else if (phaseBefore === 'hover') {
          hoverHitIds.add(ev.targetId);
          hoverPiercedCounts.push(ev.piercedCount ?? -1);
        } else if (phaseBefore === 'return') {
          returnPiercedCounts.push(ev.piercedCount ?? -1);
          if (ev.targetId === returnSentinel.id) {
            returnHitSentinel = true;
          }
        }
      }
    }

    expect(enteredHover).toBe(true);
    expect(enteredReturn).toBe(true);
    expect(outboundHitIds.size).toBe(outboundAshers.length);
    expect(outboundInHoverRange).toBeGreaterThanOrEqual(1);
    expect(inRangeAtHoverStart).toBe(hoverRingAshers.length);
    expect(hoverHitIds.size).toBe(maxHitsPerPhase - outboundAshers.length);
    expect(outboundHitIds.size + hoverHitIds.size).toBe(maxHitsPerPhase);
    expect(outboundPiercedCounts).toEqual([0, 1]);
    expect(hoverPiercedCounts).toEqual([2, 3]);
    expect(returnPiercedCounts[0]).toBe(0);
    for (const id of outboundHitIds) {
      expect(hoverHitIds.has(id)).toBe(false);
    }
    expect(returnHitSentinel).toBe(true);
    expect(returnSentinel.y).toBeLessThan(sentinelYBeforeReturn);
  });

  it('[R2-P1-5] preserves knockback on tidereel returning_blade return-phase #05 ricochet child projectiles and displaces ricochet target', () => {
    const sim = createSimState(807, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID.tidereel),
      enableUpgrades: false,
      tideProvider: createQuietTideProvider(),
    });
    sim.cardMods.ricochetBounces = 1;
    sim.cardMods.ricochetSearchRadius = 120;
    sim.cardMods.ricochetBouncedDamageMult = 0.86;
    const nativeKnockback = sim.turret.spec.knockback ?? 0;
    expect(nativeKnockback).toBeGreaterThan(0);

    const setupEvents: SimEvent[] = [];
    const targetA = spawnAsherFromSpec(
      sim,
      makeTargetSpec({ id: 'ret_ric_a', maxHp: 5000, speed: 0, radius: 22, kbResist: 0 }),
      270,
      setupEvents,
      500,
    );
    const targetB = spawnAsherFromSpec(
      sim,
      makeTargetSpec({ id: 'ret_ric_b', maxHp: 5000, speed: 0, radius: 22, kbResist: 0 }),
      340,
      setupEvents,
      500,
    );
    const targetBStartY = targetB.y;

    const chordY = sim.turret.y - 440;
    const prevProg = Math.max(0, (465 - 440) / chordY);
    sim.projectiles.push({
      id: 9010,
      weaponId: 'tidereel',
      delivery: 'returning_blade',
      x: 270,
      y: 465,
      prevX: 270,
      prevY: 465,
      vx: 0,
      vy: 1200,
      radius: 10,
      blastRadius: 0,
      damage: 40,
      baseDamage: 40,
      isCrit: false,
      pierceLeft: 1,
      piercedCount: 0,
      bouncesLeft: 1,
      bouncedCount: 0,
      armorShredBonus: 0,
      knockback: nativeKnockback,
      hitIds: [],
      lifeTicks: 15,
      targetX: 270,
      targetY: 440,
      bladePhase: 'return',
      returnStartX: 270,
      returnStartY: 440,
      returnProgress: prevProg,
      returnTotalTicks: 8,
      returnFlankSign: 1,
    });

    // Tick 1: return blade strikes targetA and spawns #05 ricochet childProj aiming at targetB
    const tick1Evs = stepSim(sim, { aimX: 270, aimY: 400, holdFire: false, throttleTier: 0 });
    expect(tick1Evs.some((e) => e.type === 'hit' && e.targetId === targetA.id)).toBe(true);
    const childProj = sim.projectiles.find(
      (p) => p.isRicochetShot === true && p.ricochetTargetId === targetB.id,
    );
    expect(childProj, 'precondition: return blade spawned #05 ricochet childProj').toBeDefined();
    expect(
      childProj!.knockback,
      '[R2-P1-5] return-phase ricochet childProj must inherit blade knockback',
    ).toBe(nativeKnockback);

    // Step until childProj impacts targetB and verify real knockback displacement
    let targetBHit = false;
    for (let t = 0; t < 20 && !targetBHit; t += 1) {
      const evs = stepSim(sim, { aimX: 270, aimY: 400, holdFire: false, throttleTier: 0 });
      if (evs.some((e) => e.type === 'hit' && e.targetId === targetB.id)) {
        targetBHit = true;
      }
    }
    expect(targetBHit).toBe(true);
    expect(targetB.hp).toBeLessThan(targetB.maxHp);
    expect(targetB.y).toBeLessThan(targetBStartY);
  });

  it('prevents overlapping cinderlob BurnZones from stacking DPS and bounds dense-horde knockback shifts inside road', () => {
    // Part A: Overlapping BurnZones never stack DPS (only highest DPS applies).
    const burnSim = createSimState(808, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID.cinderlob),
      enableUpgrades: false,
      tideProvider: createQuietTideProvider(),
    });
    const baseBurnDps = burnSim.turret.spec.burnDps ?? 0;
    expect(baseBurnDps).toBeGreaterThan(0);

    const setupEventsA: SimEvent[] = [];
    const target = spawnAsherFromSpec(
      burnSim,
      makeTargetSpec({ id: 'burn_dummy', maxHp: 5000, radius: 15, kbResist: 1 }),
      270,
      setupEventsA,
      400,
    );

    // Fire Mortar #1 & Mortar #2 naturally at Tier 1 (cold heat, identical burnDps = 14);
    // Mortar #1's 156-tick BurnZone still overlaps Mortar #2's BurnZone when Mortar #2 detonates ~63 ticks later.
    let burnDrop1Zone = 0;
    for (let t = 0; t < 140 && burnSim.burnZones.length < 2; t += 1) {
      const shouldFire = burnSim.turret.shotsFired < 2;
      const hpBefore = target.hp;
      const zonesBefore = burnSim.burnZones.length;
      const evs = stepSim(burnSim, {
        aimX: 270,
        aimY: 400,
        holdFire: shouldFire,
        throttleTier: 1,
      });
      if (
        zonesBefore === 1 &&
        burnDrop1Zone === 0 &&
        !evs.some((e) => e.type === 'mortar_detonate')
      ) {
        burnDrop1Zone = hpBefore - target.hp;
      }
    }

    expect(burnDrop1Zone).toBeCloseTo(baseBurnDps * FIXED_DT, 6);
    expect(burnSim.burnZones).toHaveLength(2);
    for (const z of burnSim.burnZones) {
      expect(Math.hypot(target.x - z.x, target.y - z.y)).toBeLessThanOrEqual(
        z.radius + target.radius,
      );
    }

    const hpBefore2EqualZones = target.hp;
    stepSim(burnSim, { aimX: 270, aimY: 400, holdFire: false, throttleTier: 1 });
    const burnDrop2EqualZones = hpBefore2EqualZones - target.hp;
    expect(burnDrop2EqualZones).toBeCloseTo(baseBurnDps * FIXED_DT, 6);
    expect(burnDrop2EqualZones).toBeCloseTo(burnDrop1Zone, 6);

    // Add a 3rd overlapping BurnZone fired in Redline (higher DPS = 1.45x): only highest DPS applies.
    burnSim.turret.fireCooldown = 0;
    burnSim.turret.heat = burnSim.turret.spec.maxHeat * 0.8;
    stepSim(burnSim, { aimX: 270, aimY: 400, holdFire: true, throttleTier: 0 });
    for (let t = 0; t < 40 && burnSim.burnZones.length < 3; t += 1) {
      stepSim(burnSim, { aimX: 270, aimY: 400, holdFire: false, throttleTier: 0 });
    }
    expect(burnSim.burnZones).toHaveLength(3);

    const hpBefore3Zones = target.hp;
    stepSim(burnSim, { aimX: 270, aimY: 400, holdFire: false, throttleTier: 0 });
    const burnDrop3Zones = hpBefore3Zones - target.hp;
    const expectedRedlineDps = baseBurnDps * (1 + REDLINE_DAMAGE_BONUS);
    expect(burnDrop3Zones).toBeCloseTo(expectedRedlineDps * FIXED_DT, 5);
    expect(burnDrop3Zones).toBeLessThan((baseBurnDps + expectedRedlineDps) * FIXED_DT * 0.8);

    // Part B1: Tightly packed full-road multi-asher mortar knockback (cinderlob) strictly keeps |dx| <= 72/tick & in road bounds.
    const spawnDenseCrowd = (sim: SimState): void => {
      const setupEventsB: SimEvent[] = [];
      for (let row = 0; row < 6; row += 1) {
        for (let col = 0; col < 11; col += 1) {
          spawnAsherFromSpec(
            sim,
            makeTargetSpec({
              id: `dense_horde_${row}_${col}`,
              maxHp: 2000,
              speed: 22,
              radius: 20,
              kbResist: 0,
            }),
            72 + col * 39.5,
            setupEventsB,
            540 + row * 38,
          );
        }
      }
    };

    const mortarCrowdSim = createSimState(809, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID.cinderlob),
      maxHp: 50_000,
      enableUpgrades: false,
      tideProvider: createQuietTideProvider(),
    });
    spawnDenseCrowd(mortarCrowdSim);

    let mortarDetonations = 0;
    let mortarKnockbackOccurred = false;
    for (let t = 0; t < 150; t += 1) {
      const prevPos = new Map<number, { readonly x: number; readonly y: number }>();
      for (const a of mortarCrowdSim.ashers) {
        prevPos.set(a.id, { x: a.x, y: a.y });
      }
      const evs = stepSim(mortarCrowdSim, {
        aimX: 270 + ((t % 3) - 1) * 60,
        aimY: 700,
        holdFire: true,
        throttleTier: 3,
      });
      for (const ev of evs) {
        if (ev.type === 'mortar_detonate') mortarDetonations += 1;
      }
      for (const a of mortarCrowdSim.ashers) {
        expect(a.x).toBeGreaterThanOrEqual(mortarCrowdSim.world.roadLeft + a.radius - 1e-6);
        expect(a.x).toBeLessThanOrEqual(mortarCrowdSim.world.roadRight - a.radius + 1e-6);
        const prev = prevPos.get(a.id);
        if (prev) {
          const dx = Math.abs(a.x - prev.x);
          expect(dx, `mortar tick ${mortarCrowdSim.tick} asher ${a.id} lateral shift ${dx} exceeded 72`).toBeLessThanOrEqual(72 + 1e-6);
          if (a.y < prev.y - 5) mortarKnockbackOccurred = true;
        }
      }
    }
    expect(mortarDetonations).toBeGreaterThanOrEqual(2);
    expect(mortarKnockbackOccurred).toBe(true);

    // Part B2: Tightly packed full-road overheat_blast knockback (ridgebreaker, eligible after 97a57cc)
    // saturates the lateral-shift clamp (> 45px under congestion) while strictly keeping |dx| <= 72/tick & in road bounds.
    const crowdSim = createSimState(810, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker),
      maxHp: 50_000,
      enableUpgrades: false,
      tideProvider: createQuietTideProvider(),
    });
    expect(applyUpgradeCard(crowdSim, 'chassis-overheat-blast')).toBe(true);
    spawnDenseCrowd(crowdSim);

    let maxLateralShift = 0;
    let knockbackOccurred = false;
    let overheatBlastFired = false;

    for (let t = 0; t < 150; t += 1) {
      const prevPos = new Map<number, { readonly x: number; readonly y: number }>();
      for (const a of crowdSim.ashers) {
        prevPos.set(a.id, { x: a.x, y: a.y });
      }

      const evs = stepSim(crowdSim, {
        aimX: 270 + ((t % 3) - 1) * 60,
        aimY: 700,
        holdFire: true,
        throttleTier: 3,
      });

      for (const ev of evs) {
        if (ev.type === 'overheat_blast') {
          overheatBlastFired = true;
        }
      }

      for (const a of crowdSim.ashers) {
        expect(a.x).toBeGreaterThanOrEqual(crowdSim.world.roadLeft + a.radius - 1e-6);
        expect(a.x).toBeLessThanOrEqual(crowdSim.world.roadRight - a.radius + 1e-6);
        const prev = prevPos.get(a.id);
        if (prev) {
          const dx = Math.abs(a.x - prev.x);
          if (dx > maxLateralShift) {
            maxLateralShift = dx;
          }
          expect(
            dx,
            `tick ${crowdSim.tick} asher ${a.id} lateral shift ${dx} exceeded 72`,
          ).toBeLessThanOrEqual(72 + 1e-6);
          if (a.y < prev.y - 5) {
            knockbackOccurred = true;
          }
        }
      }
    }

    expect(overheatBlastFired).toBe(true);
    expect(knockbackOccurred).toBe(true);
    // Verify congested knockback genuinely exercised the lateral clamp (instead of a sparse crowd with tiny dx).
    expect(maxLateralShift).toBeGreaterThan(45);
    expect(maxLateralShift).toBeLessThanOrEqual(72 + 1e-6);
  });
});

describe('Guardian 4: Tide 5 Ironspine entrance immunity, corridor parting, phase-gate clamp & multi-spitter non-deadlock (d7d0350, 25b05dc, ee9e402, 9b2d098)', () => {
  it('emits Tide 5 boss_warning, parts mid-corridor ashers outward, and protects entering Ironspine below getBossEngageY(boss)', () => {
    const sim = createSimState(909, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker),
      maxHp: 50_000,
      enableUpgrades: false,
    });
    const tide5Events: SimEvent[] = [];
    beginTide(sim, 5, tide5Events);

    let sawBossWarning = false;
    let leftProbe: Asher | null = null;
    let rightProbe: Asher | null = null;
    let leftInitialX = 0;
    let rightInitialX = 0;

    // Step until Tide 5 boss_warning fires, then drop two mid-corridor probes to verify outward parting.
    for (let t = 0; t < 160; t += 1) {
      const evs = stepSim(sim, { aimX: 270, aimY: 120, holdFire: false, throttleTier: 0 });
      if (evs.some((e) => e.type === 'boss_warning')) {
        sawBossWarning = true;
        expect(isBossCorridorActive(sim)).toBe(true);
        const probeEvents: SimEvent[] = [];
        const draggerSpec = makeDataAsherSpec('ash-dragger', 1);
        leftProbe = spawnAsherFromSpec(sim, draggerSpec, 240, probeEvents, 200);
        rightProbe = spawnAsherFromSpec(sim, draggerSpec, 300, probeEvents, 200);
        leftInitialX = leftProbe.x;
        rightInitialX = rightProbe.x;
        break;
      }
    }

    expect(sawBossWarning).toBe(true);
    expect(leftProbe).not.toBeNull();
    expect(rightProbe).not.toBeNull();

    // Advance 45 ticks during active corridor warning; mid-corridor probes must shift laterally outward from x = 270.
    for (let t = 0; t < 45; t += 1) {
      stepSim(sim, { aimX: 270, aimY: 120, holdFire: false, throttleTier: 0 });
    }
    if (leftProbe && rightProbe) {
      expect(leftProbe.x).toBeLessThan(leftInitialX - 20);
      expect(rightProbe.x).toBeGreaterThan(rightInitialX + 20);
    }

    // Continue stepping until Ironspine spawns.
    let boss: Asher | undefined;
    for (let t = 0; t < 160; t += 1) {
      stepSim(sim, { aimX: 270, aimY: 120, holdFire: false, throttleTier: 0 });
      boss = sim.ashers.find((a) => a.isBoss);
      if (boss) {
        break;
      }
    }
    expect(boss).toBeDefined();
    if (!boss) {
      return;
    }
    expect(boss.tidebringerId).toBe('tidebringer-ironspine');
    expect(isBossEntering(boss)).toBe(true);

    // Wait until Ironspine's body is past TOP_ENGAGE_Y (so non-immune units WOULD take hits) yet still < getBossEngageY(boss),
    // then fire directly up center lane through Ironspine and assert complete entrance immunity across the entire < getBossEngageY(boss) range.
    const bossEngageY = getBossEngageY(boss);
    expect(bossEngageY).toBe(Math.max(BOSS_ENGAGE_Y, 108 + boss.radius));
    for (let t = 0; t < 300 && boss.y < 90; t += 1) {
      stepSim(sim, { aimX: 270, aimY: 100, holdFire: false, throttleTier: 0 });
    }
    expect(boss.y).toBeGreaterThanOrEqual(90);
    expect(boss.y).toBeGreaterThan(TOP_ENGAGE_Y);
    expect(boss.y).toBeLessThan(bossEngageY);
    // Remove non-boss fodder so center-lane shots pass directly through Ironspine's bounding circle.
    sim.ashers = sim.ashers.filter((a) => a.id === boss.id);

    let projectilesCrossedBoss = 0;
    let bossHitEventsWhileEntering = 0;
    let sawImmunityAboveLegacyEngageY = false;

    for (let t = 0; t < 200 && boss.y < bossEngageY && isBossEntering(boss); t += 1) {
      const evs = stepSim(sim, { aimX: boss.x, aimY: 100, holdFire: true, throttleTier: 2 });
      for (const ev of evs) {
        if (ev.type === 'hit' && ev.targetId === boss.id) {
          bossHitEventsWhileEntering += 1;
        }
      }
      for (const p of sim.projectiles) {
        const crossedY = p.prevY >= boss.y - boss.radius && p.y <= boss.y + boss.radius;
        const alignedX = Math.abs(p.x - boss.x) <= boss.radius + p.radius;
        if (crossedY && alignedX) {
          projectilesCrossedBoss += 1;
        }
      }
      if (boss.y >= BOSS_ENGAGE_Y && boss.y < bossEngageY) {
        sawImmunityAboveLegacyEngageY = true;
      }
      if (boss.y < bossEngageY) {
        expect(boss.hp).toBe(boss.maxHp);
        expect(boss.shield).toBe(boss.maxShield);
      }
    }

    expect(sawImmunityAboveLegacyEngageY).toBe(true);
    expect(boss.y + boss.radius).toBeGreaterThan(TOP_ENGAGE_Y);
    expect(projectilesCrossedBoss).toBeGreaterThanOrEqual(1);
    expect(bossHitEventsWhileEntering).toBe(0);
    expect(boss.hp).toBe(boss.maxHp);
    expect(boss.shield).toBe(boss.maxShield);
    expect(boss.entranceComplete).toBe(true);
    expect(isBossEntering(boss)).toBe(false);
    expect(boss.y).toBeGreaterThanOrEqual(bossEngageY);

    // Once entrance completes, direct shots immediately deal real damage (immunity turns off cleanly).
    sim.ashers = [boss];
    let tookPostEntranceDamage = false;
    for (let t = 0; t < 80; t += 1) {
      stepSim(sim, { aimX: boss.x, aimY: boss.y, holdFire: true, throttleTier: 0 });
      if (boss.shield < boss.maxShield || boss.hp < boss.maxHp) {
        tookPostEntranceDamage = true;
        break;
      }
    }
    expect(tookPostEntranceDamage).toBe(true);
  });

  it('clamps massive single-shot damage at Ironspine Phase 2 (65% HP) and Phase 3 (30% HP) gates with phaseTransitionTicks protection and Phase 2 ash-mite summon accounting', () => {
    const baseOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker);
    const sim = createSimState(910, {
      ...baseOpts,
      turretSpec: {
        ...baseOpts.turretSpec,
        critChance: 0,
        spreadRad: 0,
        heatSpreadRad: 0,
      },
      baseArmorShred: 1,
      maxHp: 50_000,
      enableUpgrades: false,
    });
    const initEvents: SimEvent[] = [];
    beginTide(sim, 5, initEvents);

    // Advance until Ironspine spawns and completes its entrance (y >= getBossEngageY(boss)).
    let boss: Asher | undefined;
    for (let t = 0; t < 500; t += 1) {
      stepSim(sim, { aimX: 270, aimY: 148, holdFire: false, throttleTier: 0 });
      boss = sim.ashers.find((a) => a.isBoss);
      if (boss && boss.entranceComplete === true && boss.y >= getBossEngageY(boss)) {
        break;
      }
    }
    expect(boss).toBeDefined();
    if (!boss) {
      return;
    }
    expect(boss.entranceComplete).toBe(true);
    expect(boss.formIndex).toBe(1);

    // Keep only Ironspine on the road so our shots hit it directly with zero interception.
    sim.ashers = [boss];
    sim.projectiles = [];

    // Strip Ironspine's shield via normal shots while still in Phase 1.
    for (let t = 0; t < 240 && boss.shield > 0; t += 1) {
      stepSim(sim, { aimX: boss.x, aimY: boss.y, holdFire: true, throttleTier: 0 });
    }
    expect(boss.shield).toBe(0);
    expect(boss.formIndex).toBe(1);
    expect(boss.hp).toBeGreaterThan(Math.ceil(boss.maxHp * 0.65));

    // Deliver a massive single-shot hit (damage = 5 * maxHp > maxHp) straight into Ironspine.
    // Fast projectile speed (6000 px/s -> ~7 ticks to boss) also lets follow-up shots reach Ironspine
    // while phaseTransitionTicks (27 ticks) is still active.
    sim.ashers = [boss];
    sim.projectiles = [];
    sim.turret.fireCooldown = 0;
    sim.turret.heat = 0;
    sim.turret.overheated = false;
    sim.turret.spec = {
      ...sim.turret.spec,
      damage: boss.maxHp * 5,
      fireRate: 30,
      heatPerShot: 0,
      projectileSpeed: 6000,
      critChance: 0,
      spreadRad: 0,
    };

    const ironspineDef = TIDEBRINGER_BY_ID['tidebringer-ironspine'];
    const phase2SummonDef = ironspineDef.phases[1]?.summon;
    expect(phase2SummonDef).toBeDefined();
    expect(phase2SummonDef?.ashlingId).toBe('ash-mite');
    const expectedOnEnterSummons = phase2SummonDef?.onEnterCount ?? 0;
    expect(expectedOnEnterSummons).toBeGreaterThanOrEqual(1);

    const phase2GateHp = Math.ceil(boss.maxHp * 0.65);
    let phaseChangeEventCount = 0;
    let enteredPhase2 = false;
    let phase2SummonEventCount = 0;
    let phase2SummonValue = 0;
    let totalToSpawnBeforePhase2 = sim.tideState.totalToSpawn;
    let totalToSpawnAfterPhase2 = sim.tideState.totalToSpawn;
    let spawnedCountBeforePhase2 = sim.tideState.spawnedCount;
    let spawnedCountAfterPhase2 = sim.tideState.spawnedCount;
    let normalSpawnsOnPhase2Tick = 0;

    for (let t = 0; t < 40; t += 1) {
      const totalToSpawnBeforeTick = sim.tideState.totalToSpawn;
      const spawnedCountBeforeTick = sim.tideState.spawnedCount;
      const pendingBeforeTick = sim.tideState.pendingSpawns.length;
      const evs = stepSim(sim, {
        aimX: boss.x,
        aimY: boss.y,
        holdFire: !enteredPhase2,
        throttleTier: 1,
      });
      for (const ev of evs) {
        if (ev.type === 'boss_phase_change') {
          phaseChangeEventCount += 1;
          expect(ev.fromForm).toBe(1);
          expect(ev.toForm).toBe(2);
          enteredPhase2 = true;
          totalToSpawnBeforePhase2 = totalToSpawnBeforeTick;
          totalToSpawnAfterPhase2 = sim.tideState.totalToSpawn;
          spawnedCountBeforePhase2 = spawnedCountBeforeTick;
          spawnedCountAfterPhase2 = sim.tideState.spawnedCount;
          normalSpawnsOnPhase2Tick = Math.max(0, pendingBeforeTick - sim.tideState.pendingSpawns.length);
        } else if (
          ev.type === 'boss_ability' &&
          ev.targetId === boss.id &&
          ev.abilityKind === 'summon' &&
          ev.phase === 'trigger'
        ) {
          phase2SummonEventCount += 1;
          phase2SummonValue += ev.value ?? 0;
        }
      }
      if (enteredPhase2) {
        break;
      }
    }

    expect(enteredPhase2).toBe(true);
    expect(phaseChangeEventCount).toBe(1);
    expect(boss.formIndex).toBe(2);
    expect(boss.hp).toBe(phase2GateHp);
    expect(boss.phaseTransitionTicks ?? 0).toBeGreaterThan(15);
    // Core d7d0350 invariant: Phase 2 entry summons ash-mites inside engageable road bounds
    // and increments tideState.totalToSpawn & spawnedCount so summoned mites never cause premature tide clear.
    expect(phase2SummonEventCount).toBe(1);
    expect(phase2SummonValue).toBe(expectedOnEnterSummons);
    expect(boss.summonedInPhaseCount).toBe(expectedOnEnterSummons);
    const summonedMites = sim.ashers.filter((a) => a.kind === 'ash-mite');
    expect(summonedMites).toHaveLength(expectedOnEnterSummons);
    for (const mite of summonedMites) {
      expect(mite.hp).toBeGreaterThan(0);
      expect(mite.x).toBeGreaterThanOrEqual(sim.world.roadLeft + mite.radius - 1e-6);
      expect(mite.x).toBeLessThanOrEqual(sim.world.roadRight - mite.radius + 1e-6);
      expect(mite.y).toBeGreaterThan(TOP_ENGAGE_Y);
    }
    expect(totalToSpawnAfterPhase2).toBe(totalToSpawnBeforePhase2 + expectedOnEnterSummons);
    expect(spawnedCountAfterPhase2 - spawnedCountBeforePhase2 - normalSpawnsOnPhase2Tick).toBe(
      expectedOnEnterSummons,
    );
    expect(sim.tideState.spawnedCount + sim.tideState.pendingSpawns.length).toBe(
      sim.tideState.totalToSpawn,
    );
    expect(sim.phase).toBe('combat');
    expect(sim.tideProgress).toBeLessThan(1);

    // Keep firing massive 5*maxHp shots while phaseTransitionTicks > 1 and verify shots actually sweep
    // through Ironspine's body yet deal zero damage (preventing instant skip to Phase 3 or death).
    let protectedCrossings = 0;
    for (let t = 0; t < 25; t += 1) {
      if ((boss.phaseTransitionTicks ?? 0) <= 1) {
        break;
      }
      const evs = stepSim(sim, { aimX: boss.x, aimY: boss.y, holdFire: true, throttleTier: 1 });
      expect(evs.some((e) => e.type === 'hit' && e.targetId === boss.id)).toBe(false);
      for (const p of sim.projectiles) {
        const crossedY = p.prevY >= boss.y - boss.radius && p.y <= boss.y + boss.radius;
        const alignedX = Math.abs(p.x - boss.x) <= boss.radius + p.radius;
        if (crossedY && alignedX) {
          protectedCrossings += 1;
        }
      }
      expect(boss.formIndex).toBe(2);
      expect(boss.hp).toBe(phase2GateHp);
    }
    expect(protectedCrossings).toBeGreaterThanOrEqual(1);

    // Wait for Phase 2 phaseTransitionTicks to expire, clear summoned mites so shots hit Ironspine cleanly,
    // and deliver another massive single-shot hit (5 * maxHp): must clamp at Phase 3 gate (30% HP) with shield + stagger
    // rather than skipping straight to 0 HP / death.
    sim.projectiles = [];
    for (let t = 0; t < 120 && (boss.phaseTransitionTicks ?? 0) > 0; t += 1) {
      stepSim(sim, { aimX: boss.x, aimY: boss.y, holdFire: false, throttleTier: 1 });
    }
    expect(boss.phaseTransitionTicks ?? 0).toBe(0);
    sim.ashers = [boss];
    sim.turret.fireCooldown = 0;

    const phase3GateHp = Math.ceil(boss.maxHp * 0.3);
    let enteredPhase3 = false;
    for (let t = 0; t < 40; t += 1) {
      const evs = stepSim(sim, {
        aimX: boss.x,
        aimY: boss.y,
        holdFire: !enteredPhase3,
        throttleTier: 1,
      });
      for (const ev of evs) {
        if (ev.type === 'boss_phase_change') {
          expect(ev.fromForm).toBe(2);
          expect(ev.toForm).toBe(3);
          enteredPhase3 = true;
        }
      }
      if (enteredPhase3) {
        break;
      }
    }

    expect(enteredPhase3).toBe(true);
    expect(boss.formIndex).toBe(3);
    expect(boss.hp).toBe(phase3GateHp);
    expect(boss.shield).toBeGreaterThan(0);
    expect(boss.phaseTransitionTicks ?? 0).toBeGreaterThan(15);
  });

  it('prevents multi-spitter doorway arching deadlock and simultaneous halt crush while preserving healthy separation', () => {
    // Part A: Full-road multi-spitter doorway wall (ZERO open flanks) + symmetric doorway-arching pairs.
    const sim = createSimState(911, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID.ashrain),
      maxHp: 50_000,
      enableUpgrades: false,
      tideProvider: createQuietTideProvider(),
    });

    const spitterSpec = makeDataAsherSpec('ember-spitter', 1);
    const draggerSpec = makeDataAsherSpec('ash-dragger', 1);
    const stopY = sim.world.defenseLineY - (spitterSpec.stopRange ?? 0);
    const setupEvents: SimEvent[] = [];

    // Span the entire highway width [roadLeft..roadRight] with 10 halted ember-spitters,
    // including a narrow 44px center doorway [248, 292] so trailing movers MUST pass through doorways.
    const spitterXs = [78, 122, 166, 210, 248, 292, 330, 374, 418, 462];
    const spitterIds: number[] = [];
    for (const sx of spitterXs) {
      const spitter = spawnAsherFromSpec(sim, spitterSpec, sx, setupEvents, stopY);
      spitterIds.push(spitter.id);
    }

    // Spawn 8 trailing ash-draggers behind the doorway pockets, including a symmetric pair (262, 278) + third (270)
    // aimed directly into the narrow 44px [248, 292] center doorway to stress doorway arching (ee9e402, 9b2d098).
    const draggerStarts: ReadonlyArray<readonly [number, number]> = [
      [100, stopY - 26],
      [144, stopY - 26],
      [262, stopY - 24],
      [278, stopY - 24],
      [270, stopY - 46],
      [352, stopY - 26],
      [396, stopY - 26],
      [440, stopY - 26],
    ];
    const draggerIds: number[] = [];
    for (const start of draggerStarts) {
      const dragger = spawnAsherFromSpec(sim, draggerSpec, start[0], setupEvents, start[1]);
      draggerIds.push(dragger.id);
    }
    const draggerIdSet = new Set<number>(draggerIds);
    const breachedDraggerIds = new Set<number>();

    let minPairRatio = Number.POSITIVE_INFINITY;
    let maxStallTicks = 0;
    let worstDy = 0;
    let maxLatDx = 0;
    const stallStreak = new Map<number, number>();

    for (let t = 0; t < 360; t += 1) {
      const prevPos = new Map<number, { readonly x: number; readonly y: number }>();
      for (const a of sim.ashers) {
        prevPos.set(a.id, { x: a.x, y: a.y });
      }

      const evs = stepSim(sim, { aimX: 270, aimY: 200, holdFire: false, throttleTier: 0 });
      for (const ev of evs) {
        if (ev.type === 'turret_hit' && draggerIdSet.has(ev.targetId)) {
          breachedDraggerIds.add(ev.targetId);
        }
      }

      for (const id of draggerIds) {
        const dragger = sim.ashers.find((a) => a.id === id);
        if (!dragger) {
          continue;
        }
        const prev = prevPos.get(id);
        if (prev) {
          const dy = dragger.y - prev.y;
          const dx = Math.abs(dragger.x - prev.x);
          if (dy < worstDy) {
            worstDy = dy;
          }
          if (dx > maxLatDx) {
            maxLatDx = dx;
          }
          if (Math.abs(dy) < 1e-4) {
            const nextStreak = (stallStreak.get(id) ?? 0) + 1;
            stallStreak.set(id, nextStreak);
            if (nextStreak > maxStallTicks) {
              maxStallTicks = nextStreak;
            }
          } else {
            stallStreak.set(id, 0);
          }
        }
      }

      for (let i = 0; i < sim.ashers.length; i += 1) {
        const a = sim.ashers[i];
        if (!a) {
          continue;
        }
        expect(a.x).toBeGreaterThanOrEqual(sim.world.roadLeft + a.radius - 1e-6);
        expect(a.x).toBeLessThanOrEqual(sim.world.roadRight - a.radius + 1e-6);

        for (let j = i + 1; j < sim.ashers.length; j += 1) {
          const b = sim.ashers[j];
          if (!b) {
            continue;
          }
          const sumR = a.radius + b.radius;
          if (sumR > 0) {
            const ratio = Math.hypot(a.x - b.x, a.y - b.y) / sumR;
            if (ratio < minPairRatio) {
              minPairRatio = ratio;
            }
          }
        }
      }
    }

    expect(minPairRatio).toBeGreaterThanOrEqual(0.55 - 1e-6);
    expect(maxStallTicks).toBeLessThan(60);
    expect(worstDy).toBeGreaterThanOrEqual(-1e-9);
    expect(maxLatDx).toBeLessThanOrEqual(4.5 + 1e-6);

    // All 10 spitters remain halted at their stop line as a real full-road barrier.
    for (const spitterId of spitterIds) {
      const spitter = sim.ashers.find((a) => a.id === spitterId);
      expect(spitter).toBeDefined();
      if (spitter) {
        expect(spitter.vy).toBe(0);
        expect(Math.abs(spitter.y - stopY)).toBeLessThanOrEqual(1);
      }
    }

    // Every trailing ash-dragger must have bypassed the spitter doorway wall past stopY + 40
    // (or explicitly emitted a defense-line breach event well past stopY + 40).
    for (const id of draggerIds) {
      const live = sim.ashers.find((a) => a.id === id);
      if (live) {
        expect(
          live.y,
          `ash-dragger ${id} deadlocked behind spitter stopY=${stopY}`,
        ).toBeGreaterThan(stopY + 40);
      } else {
        expect(
          breachedDraggerIds.has(id),
          `ash-dragger ${id} disappeared without breaching defense line`,
        ).toBe(true);
      }
    }

    // Part B (ee9e402): Two ember-spitters halting simultaneously at overlapping X separate cleanly without crush.
    const haltSim = createSimState(912, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID.ashrain),
      maxHp: 50_000,
      enableUpgrades: false,
      tideProvider: createQuietTideProvider(),
    });
    const haltEvents: SimEvent[] = [];
    const s0 = spawnAsherFromSpec(haltSim, spitterSpec, 267, haltEvents, stopY - 0.3);
    const s1 = spawnAsherFromSpec(haltSim, spitterSpec, 273, haltEvents, stopY - 0.3);
    s0.vy = s0.speed;
    s1.vy = s1.speed;

    for (let t = 0; t < 30; t += 1) {
      stepSim(haltSim, { aimX: 270, aimY: 200, holdFire: false, throttleTier: 0 });
      for (const s of haltSim.ashers) {
        expect(s.x).toBeGreaterThanOrEqual(haltSim.world.roadLeft + s.radius - 1e-6);
        expect(s.x).toBeLessThanOrEqual(haltSim.world.roadRight - s.radius + 1e-6);
      }
    }

    expect(s0.vy).toBe(0);
    expect(s1.vy).toBe(0);
    expect(s0.y).toBe(stopY);
    expect(s1.y).toBe(stopY);
    expect(Math.hypot(s0.x - s1.x, s0.y - s1.y)).toBeGreaterThanOrEqual(
      s0.radius + s1.radius - 1e-3,
    );
  });
});

describe('Guardian 5: meta progression dual-slot failover, corruption repair & calibrated Ash economy (6e93172, 0d7ca89, 465d3a3)', () => {
  it('fails over to backup on broken JSON or tampered primary checksum, preserves v2 backup, handles write errors, and salvages double-corrupted saves safely', () => {
    const storage = createMemoryStorage();
    const saved = {
      ...createDefaultMetaSaveData(),
      ash: 180,
      totalAshEarned: 260,
      unlockedTurretIds: ['ashrain', 'ridgebreaker'] as const,
      selectedTurretId: 'ridgebreaker' as const,
    };
    const writeRes = saveMetaSave(storage, saved);
    expect(writeRes.ok).toBe(true);

    // Case 1: Broken JSON in primary -> fails over to .bak with exact saved state and auto-heals primary.
    storage.setItem(META_SAVE_KEY, '{broken-json');
    const recoveredFromBrokenJson = loadMetaSave(storage);
    expect(recoveredFromBrokenJson.status).toBe('recovered_from_backup');
    expect(recoveredFromBrokenJson.data.ash).toBe(180);
    expect(recoveredFromBrokenJson.data.selectedTurretId).toBe('ridgebreaker');
    expect(recoveredFromBrokenJson.data.unlockedTurretIds).toContain('ridgebreaker');
    expect(loadMetaSave(storage).status).toBe('ok');

    // Case 2: Valid JSON with tampered payload/checksum in primary -> rejects tampering & restores .bak.
    const rawValidPrimary = storage.getItem(META_SAVE_KEY);
    expect(rawValidPrimary).not.toBeNull();
    if (rawValidPrimary !== null) {
      const parsed = JSON.parse(rawValidPrimary) as {
        v: number;
        checksum: string;
        payload: { ash: number };
      };
      parsed.payload.ash = 999_999;
      storage.setItem(META_SAVE_KEY, JSON.stringify(parsed));
    }
    const recoveredFromTamper = loadMetaSave(storage);
    expect(recoveredFromTamper.status).toBe('recovered_from_backup');
    expect(recoveredFromTamper.data.ash).toBe(180);
    expect(recoveredFromTamper.data.selectedTurretId).toBe('ridgebreaker');
    expect(loadMetaSave(storage).status).toBe('ok');

    // Case 3: Both primary and .bak corrupted (invalid checksum envelope with illegal field values)
    // -> repairs without throwing, clamps negative ash to 0, rejects locked turret, clamps bonus to maxLevel.
    const corruptEnvelope = JSON.stringify({
      v: 1,
      checksum: 'deadbeef',
      payload: {
        ash: -500,
        selectedTurretId: 'tidereel',
        unlockedTurretIds: ['ashrain'],
        bonusLevels: { hull_reinforce: 999 },
      },
    });
    storage.setItem(META_SAVE_KEY, corruptEnvelope);
    storage.setItem(META_SAVE_BACKUP_KEY, corruptEnvelope);

    const repaired = loadMetaSave(storage);
    expect(repaired.status).toBe('repaired_corrupt');
    expect(repaired.data.ash).toBe(0);
    expect(repaired.data.selectedTurretId).toBe('ashrain');
    expect(repaired.data.bonusLevels.hull_reinforce).toBe(5);

    // Case 4: Non-numeric/NaN-like ash string + broken primary also salvages safely without throwing.
    storage.setItem(META_SAVE_KEY, 'not-json');
    storage.setItem(
      META_SAVE_BACKUP_KEY,
      JSON.stringify({
        v: 1,
        checksum: '00000000',
        payload: {
          ash: 'NaN',
          selectedTurretId: 'tidereel',
          unlockedTurretIds: ['ashrain'],
          bonusLevels: { hull_reinforce: 999 },
        },
      }),
    );
    const repairedNaN = loadMetaSave(storage);
    expect(repairedNaN.status).toBe('repaired_corrupt');
    expect(repairedNaN.data.ash).toBe(0);
    expect(repairedNaN.data.selectedTurretId).toBe('ashrain');
    expect(repairedNaN.data.bonusLevels.hull_reinforce).toBe(5);

    // Case 5 (0d7ca89): Future-schema (v > META_SAVE_SCHEMA_VERSION) backup failover preserves .bak verbatim without downgrading.
    const futureSchemaVersion = META_SAVE_SCHEMA_VERSION + 1;
    const futurePayload = {
      ...createDefaultMetaSaveData(),
      schemaVersion: futureSchemaVersion,
      ash: 420,
      totalAshEarned: 500,
      unlockedTurretIds: ['ashrain', 'ridgebreaker'],
      selectedTurretId: 'ridgebreaker',
      futureFeatureFlag: 'preserve-me',
    };
    const rawFutureEnvelope = JSON.stringify({
      v: futureSchemaVersion,
      checksum: computeMetaChecksum(futurePayload),
      payload: futurePayload,
    });
    storage.setItem(META_SAVE_KEY, '{corrupt-primary');
    storage.setItem(META_SAVE_BACKUP_KEY, rawFutureEnvelope);

    const futureRecovered = loadMetaSave(storage);
    expect(futureRecovered.status).toBe('recovered_from_backup');
    expect(futureRecovered.sourceVersion).toBe(futureSchemaVersion);
    expect(futureRecovered.data.ash).toBe(420);
    expect(futureRecovered.data.selectedTurretId).toBe('ridgebreaker');
    expect(storage.getItem(META_SAVE_BACKUP_KEY)).toBe(rawFutureEnvelope);
    expect(storage.getItem(META_SAVE_KEY)).toBe(rawFutureEnvelope);

    // Case 6 (0d7ca89): QuotaExceededError during saveMetaSave returns { ok: false } without throwing.
    const throwingStorage: StorageLike = {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => undefined,
    };
    const quotaResult = saveMetaSave(throwingStorage, saved);
    expect(quotaResult.ok).toBe(false);
    expect(quotaResult.error).toContain('QuotaExceededError');
  });

  it('matches the 4 calibrated RunAshSettlement milestones exactly', () => {
    const t6Defeat = calculateRunAshSettlement(
      { outcome: 'defeat', finalTide: 6, kills: 270 },
      0,
      0,
    );
    expect(t6Defeat.totalAshEarned).toBe(34);

    const t8Defeat = calculateRunAshSettlement(
      { outcome: 'defeat', finalTide: 8, kills: 454 },
      0,
      0,
    );
    expect(t8Defeat.totalAshEarned).toBe(50);

    const t20VictoryLv0 = calculateRunAshSettlement(
      { outcome: 'victory', finalTide: 20, kills: 2526 },
      0,
      0,
    );
    expect(t20VictoryLv0.totalAshEarned).toBe(276);

    const t20VictoryLv4 = calculateRunAshSettlement(
      { outcome: 'victory', finalTide: 20, kills: 2526 },
      4,
      0,
    );
    expect(t20VictoryLv4.totalAshEarned).toBe(386);

    // Zero-kill T1 defeat yields 0 Ash (no free farming handout).
    const t1ZeroKill = calculateRunAshSettlement(
      { outcome: 'defeat', finalTide: 1, kills: 0 },
      0,
      0,
    );
    expect(t1ZeroKill.totalAshEarned).toBe(0);
  });

  it('produces bit-identical hashSimState across twin runs and JSON round-trip in live combat for all 6 turrets via MetaProgressionStore.buildSimOptions()', () => {
    const storage = createMemoryStorage();
    saveMetaSave(storage, {
      ...createDefaultMetaSaveData(),
      ash: 3000,
      totalAshEarned: 3000,
    });
    const store = new MetaProgressionStore(storage);
    expect(store.purchaseBonus('hull_reinforce').ok).toBe(true);
    expect(store.purchaseBonus('barrel_calibration').ok).toBe(true);
    expect(store.purchaseBonus('cooling_manifold').ok).toBe(true);

    expect(META_TURRET_UNLOCKS).toHaveLength(6);

    for (const entry of META_TURRET_UNLOCKS) {
      if (!entry.starter) {
        const purchase = store.purchaseTurret(entry.id);
        expect(purchase.ok, `failed to unlock ${entry.id}`).toBe(true);
      }
      const select = store.selectTurret(entry.id);
      expect(select.ok, `failed to select ${entry.id}`).toBe(true);

      const optsA = store.buildSimOptions();
      const optsB = store.buildSimOptions();
      const simA = createSimState(20261129, optsA);
      const simB = createSimState(20261129, optsB);
      expect(simA.turret.spec.id).toBe(entry.id);
      expect(simA.maxHp).toBeGreaterThan(TURRET_BY_ID[entry.id].hull.maxHp);

      let hits = 0;
      let kills = 0;
      let maxBurnZones = 0;

      const stepDeterministicPair = (
        left: SimState,
        right: SimState,
        t: number,
      ): void => {
        const target = left.ashers.find((a) => a.hp > 0 && a.y >= 110);
        const input = {
          aimX: target ? target.x : 270,
          aimY: target ? target.y : 200,
          holdFire: target !== undefined,
          throttleTier: (t % 60 < 30 ? 1 : 2) as ThrottleTier,
        };
        const evs = stepSim(left, input);
        stepSim(right, input);
        for (const ev of evs) {
          if (ev.type === 'hit') {
            hits += 1;
          } else if (ev.type === 'kill') {
            kills += 1;
          }
        }
        if (left.burnZones.length > maxBurnZones) {
          maxBurnZones = left.burnZones.length;
        }
      };

      for (let t = 0; t < 180; t += 1) {
        stepDeterministicPair(simA, simB, t);
      }

      const hashA = hashSimState(simA);
      const hashB = hashSimState(simB);
      expect(hashA, `${entry.id} twin runs diverged at tick 180`).toBe(hashB);

      const roundTripped = JSON.parse(JSON.stringify(simA)) as SimState;
      expect(
        hashSimState(roundTripped),
        `${entry.id} JSON round-trip hash mismatch at tick 180`,
      ).toBe(hashA);

      // Continue post-JSON-round-trip through live combat (tick 180 -> 360) so EVERY turret exercises
      // real hits, kills, delivery-specific state, and post-deserialization determinism.
      for (let t = 180; t < 360; t += 1) {
        stepDeterministicPair(simA, roundTripped, t);
      }
      expect(
        hashSimState(roundTripped),
        `${entry.id} diverged after JSON round-trip combat continuation`,
      ).toBe(hashSimState(simA));
      expect(hits, `${entry.id} should score real hits during determinism run`).toBeGreaterThanOrEqual(
        1,
      );
      expect(
        kills,
        `${entry.id} should score real kills during determinism run`,
      ).toBeGreaterThanOrEqual(1);
      if (entry.id === 'cinderlob') {
        expect(maxBurnZones, 'cinderlob should spawn active BurnZones').toBeGreaterThanOrEqual(1);
      }
    }
  });
});

// ============================================================================
// Guardian 6: Tide 10 Veilcaster shieldTether (R23-5) & Boss Wall Melee Siege
//             (9dc2fc8 / df816c3 / 188fe96 / 6e4f8e1)
// ============================================================================
describe('Regression Guardian 6: Veilcaster shieldTether off-screen guard & Boss wall melee siege', () => {
  it('ignores off-screen flank anchors (y + radius <= TOP_ENGAGE_Y) and drops Veilcaster DR when on-road anchors die', () => {
    const veilDef = TIDEBRINGER_BY_ID['tidebringer-veilcaster'];
    const sim = createSimState(20261129, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID['ridgebreaker']),
      enableUpgrades: false,
      tideProvider: createQuietTideProvider(),
      maxHp: 500,
    });

    const boss = spawnAsherFromSpec(
      sim,
      {
        ...DEFAULT_ASHER_SPEC,
        id: veilDef.id,
        name: veilDef.name,
        archetype: 'armored',
        maxHp: veilDef.baseHp,
        maxShield: 0,
        armor: 0,
        speed: 0,
        radius: 44,
        contactDamage: 25,
        reward: 100,
        isBoss: true,
        kbResist: 1,
      },
      270,
      [],
      320,
    );
    boss.entranceComplete = true;
    const expectedDr = veilDef.phases[0]!.shieldTether?.bossDamageReduction ?? 0.45;
    boss.shieldTetherReduction = expectedDr;
    boss.shieldTetherMaxLinks = veilDef.phases[0]!.shieldTether?.maxLinks ?? 2;

    // Off-screen anchor above TOP_ENGAGE_Y (y + radius <= 74): MUST NOT grant tether DR (R23-5)
    const offscreenAnchor = spawnAsherFromSpec(
      sim,
      { ...DEFAULT_ASHER_SPEC, id: 'fissure-husk', maxHp: 50, radius: 14, speed: 0 },
      120,
      [],
      TOP_ENGAGE_Y - 20,
    );
    offscreenAnchor.summonerBossId = boss.id;
    expect(countLiveShieldTethers(sim, boss)).toBe(0);
    expect(computeShieldTetherReduction(sim, boss)).toBe(0);

    // Move anchor onto engageable road: tether immediately engages at canonical DR
    offscreenAnchor.y = 320;
    expect(countLiveShieldTethers(sim, boss)).toBe(1);
    expect(computeShieldTetherReduction(sim, boss)).toBeCloseTo(expectedDr, 4);

    // Kill anchor -> tether DR immediately drops back to 0
    offscreenAnchor.hp = 0;
    expect(countLiveShieldTethers(sim, boss)).toBe(0);
    expect(computeShieldTetherReduction(sim, boss)).toBe(0);
  });

  it('keeps Boss alive at defenseLineY on melee siege cadence instead of self-destructing on first contact', () => {
    const sim = createSimState(20261129, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID['ashrain']),
      enableUpgrades: false,
      tideProvider: createQuietTideProvider(),
      maxHp: 500,
    });

    const intervalTicks = 30;
    const boss = spawnAsherFromSpec(
      sim,
      {
        ...DEFAULT_ASHER_SPEC,
        id: 'tidebringer-ironspine',
        name: '执潮者 · 铁脊',
        archetype: 'armored',
        maxHp: 600,
        maxShield: 0,
        armor: 0,
        speed: 40,
        radius: 44,
        contactDamage: 20,
        reward: 100,
        isBoss: true,
        kbResist: 1,
      },
      270,
      [],
      DEFENSE_LINE_Y - 1,
    );
    boss.entranceComplete = true;
    boss.meleeAttackIntervalTicks = intervalTicks;
    boss.meleeAttackCooldownTicks = 0;

    let turretHits = 0;
    for (let t = 0; t < intervalTicks + 5; t += 1) {
      const evs = stepSim(sim, { aimX: 270, aimY: 200, holdFire: false });
      for (let i = 0; i < evs.length; i += 1) {
        const ev = evs[i]!;
        if (ev.type === 'turret_hit' && ev.targetId === boss.id) {
          turretHits += 1;
        }
      }
    }

    const survivingBoss = sim.ashers.find((a) => a.id === boss.id);
    expect(survivingBoss, 'Boss must persist at defenseLineY on melee siege').toBeDefined();
    expect(survivingBoss!.hp).toBeGreaterThan(0);
    expect(survivingBoss!.y).toBe(DEFENSE_LINE_Y);
    expect(turretHits).toBeGreaterThanOrEqual(2);
    expect(sim.hp).toBe(500 - turretHits * 20);
  });
});
