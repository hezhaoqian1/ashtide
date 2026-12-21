import { describe, expect, it } from 'vitest';
import { CARD_BY_ID, UPGRADE_CARDS } from '../../src/data/cards.ts';
import {
  BATCH3B_EXPANSION_CARDS,
  EXPANSION_UPGRADE_CARDS,
} from '../../src/data/cardsExpansion.ts';
import { TIDEBRINGER_BY_ID } from '../../src/data/tidebringers.ts';
import { TURRETS, TURRET_BY_ID } from '../../src/data/turrets.ts';
import type { UpgradeCardDef } from '../../src/data/types.ts';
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
  migrateAndSanitizeMetaSave,
  saveMetaSave,
  type StorageLike,
} from '../../src/meta/index.ts';
import {
  BARRAGE_CORE_EXPOSED_SHIELD_DR,
  BARRAGE_INTERRUPT_BARE_CORE_HP_BACKFIRE_RATIO,
  BARRAGE_INTERRUPT_SHIELD_BACKFIRE_RATIO,
  BOSS_ENGAGE_Y,
  DEFAULT_ASHER_SPEC,
  DEFAULT_TURRET_SPEC,
  DEFENSE_LINE_Y,
  FIXED_DT,
  FLARE_SKITTER_POUNCE_KB_RESIST_FLOOR,
  FLARE_SKITTER_POUNCE_MIN_Y,
  HEAT_FLARE_CEASE_FIRE_TICKS,
  HEAT_FLARE_VENT_BACKWASH_SNARE_MULT,
  HEAT_FLARE_VENT_BACKWASH_SNARE_TICKS,
  MAX_AIM_ANGLE,
  MIN_AIM_ANGLE,
  REDLINE_DAMAGE_BONUS,
  ROAD_LEFT,
  ROAD_RIGHT,
  ROAD_TO_WORLD_SCALE,
  THROTTLE_TIERS,
  TICK_RATE,
  TOP_ENGAGE_Y,
  TURRET_X,
  applyEliteAffixToSpec,
  applyHeatFlareVentBackwashSnare,
  applyUpgradeCard,
  beginTide,
  computeShieldTetherReduction,
  countLiveShieldTethers,
  createSimState,
  getTideHpScale,
  hashSimState,
  isBossCorridorActive,
  isBossEntering,
  isBulkheadInvulnerableExpansion,
  makeDataAsherSpec,
  makeTidebringerSpec,
  spawnAsherFromSpec,
  stepSim,
  turretDefToCreateSimOptions,
  type Asher,
  type AsherSpec,
  type BossAbilityEvent,
  type KillEvent,
  type SimEvent,
  type SimState,
  type ThrottleTier,
  type TideConfig,
  type TideProvider,
  type TurretHitEvent,
} from '../../src/sim/index.ts';
import { resolveEffectiveKnockbackResist } from '../../src/sim/constants.ts';
import { getBossEngageY } from '../../src/sim/tide.ts';
import {
  buildBrowserHarnessScript,
  type BrowserHarnessConfig,
} from '../../tools/playtest/browser-harness.ts';
import { buildPlaytestMetaStoragePayload } from '../../tools/playtest/meta-seed.ts';
import { resolveEffectiveReducedMotion } from '../../tools/playtest/runner.ts';
import {
  computeHeapSummary,
  computePercentiles,
  evaluateComparableMultiRunSpread,
  evaluateDifficultyGate,
  validateBossAndDeathContextIntegrity,
  validateCoreSingleRunProvenance,
} from '../../tools/playtest/stats.ts';
import type {
  HarnessResultPayload,
  PlaytestRunReport,
  TelemetryAsherSnapshot,
  TelemetrySnapshot,
} from '../../tools/playtest/types.ts';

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
    // exercises strong congested vertical knockback & lateral resolution while strictly keeping |dx| <= 72/tick & in road bounds.
    const crowdSim = createSimState(810, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker),
      maxHp: 50_000,
      enableUpgrades: false,
      tideProvider: createQuietTideProvider(),
    });
    expect(applyUpgradeCard(crowdSim, 'chassis-overheat-blast')).toBe(true);
    spawnDenseCrowd(crowdSim);

    let maxLateralShift = 0;
    let maxVerticalKnockback = 0;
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
          const verticalKnockback = prev.y - a.y;
          if (verticalKnockback > maxVerticalKnockback) {
            maxVerticalKnockback = verticalKnockback;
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
    // Verify congested knockback genuinely displaced the dense crowd vertically & laterally
    // without requiring excessive lateral drift or tunneling: under 84ee366 anti-tunneling
    // (KNOCKBACK_TUNNEL_RATIO = 0.65 / MAX_KNOCKBACK_LATERAL_SHIFT_PX = 14), packed push reaches ~13.5px (> 10px).
    expect(maxVerticalKnockback).toBeGreaterThan(10);
    expect(maxLateralShift).toBeGreaterThan(1);
    expect(maxLateralShift).toBeLessThanOrEqual(72 + 1e-6);
  });
});

describe('Guardian 4: Tide 5 Ironspine entrance immunity, corridor parting, phase-gate clamp & multi-spitter non-deadlock (d7d0350, 25b05dc, ee9e402, 9b2d098)', () => {
  it('emits Tide 5 boss_warning, parts mid-corridor ashers outward, and protects entering Ironspine below BOSS_ENGAGE_Y', () => {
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
    const ironspineEngageY = getBossEngageY(boss);
    expect(ironspineEngageY).toBe(Math.max(BOSS_ENGAGE_Y, 108 + boss.radius));
    expect(ironspineEngageY).toBe(152);

    // Wait until Ironspine's body is past TOP_ENGAGE_Y (so non-immune units WOULD take hits) yet still < ironspineEngageY,
    // then fire directly up center lane through Ironspine and assert complete entrance immunity.
    for (let t = 0; t < 300 && boss.y < 90; t += 1) {
      stepSim(sim, { aimX: 270, aimY: 100, holdFire: false, throttleTier: 0 });
    }
    expect(boss.y).toBeGreaterThanOrEqual(90);
    expect(boss.y).toBeGreaterThan(TOP_ENGAGE_Y);
    expect(boss.y).toBeLessThan(ironspineEngageY);
    // Remove non-boss fodder so center-lane shots pass directly through Ironspine's bounding circle.
    sim.ashers = sim.ashers.filter((a) => a.id === boss.id);

    let projectilesCrossedBoss = 0;
    let bossHitEventsWhileEntering = 0;
    let verifiedOverlapBandImmunity = false;

    for (let t = 0; t < 200 && boss.y < ironspineEngageY && isBossEntering(boss); t += 1) {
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
      if (boss.y < ironspineEngageY) {
        expect(boss.hp).toBe(boss.maxHp);
        expect(boss.shield).toBe(boss.maxShield);
        if (boss.y >= BOSS_ENGAGE_Y) {
          expect(isBossEntering(boss)).toBe(true);
          verifiedOverlapBandImmunity = true;
        }
      }
    }

    expect(verifiedOverlapBandImmunity).toBe(true);
    expect(boss.y + boss.radius).toBeGreaterThan(TOP_ENGAGE_Y);
    expect(projectilesCrossedBoss).toBeGreaterThanOrEqual(1);
    expect(bossHitEventsWhileEntering).toBe(0);
    expect(boss.hp).toBe(boss.maxHp);
    expect(boss.shield).toBe(boss.maxShield);
    expect(boss.entranceComplete).toBe(true);
    expect(isBossEntering(boss)).toBe(false);
    expect(boss.y).toBeGreaterThanOrEqual(ironspineEngageY);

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
    expect(boss.y).toBeGreaterThanOrEqual(getBossEngageY(boss));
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

// ============================================================================
// Guardian 7: Cross-System heat_flare Zero-Heat Vent-Deflect (R76-D1),
//             Coolant-Backwash Chill Pulse (#82A), Engageability Gate
//             (#83 / R42-F2), & #10 Red-Zone Interaction (35U R2)
// ============================================================================
describe('Regression Guardian 7: Cross-System heat_flare zero-heat vent-deflect, coolant-backwash chill pulse, engageability gate & #10 red-zone interaction', () => {
  it('tracks zero-heat ceaseFireTicks while fireCooldown > 0, vent-deflects heat_flare with counterplayBreak, chills engageable red-zone #10 flare-skitter, and spares offscreen-staged ashers & Boss', () => {
    const ashencrownDef = TIDEBRINGER_BY_ID['tidebringer-ashencrown'];
    const flareSpec = makeDataAsherSpec('flare-skitter', 1);

    const sim = createSimState(20261207, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID['ridgebreaker']),
      enableUpgrades: false,
      upgradeCards: UPGRADE_CARDS,
      tideProvider: createQuietTideProvider(),
      maxHp: 500,
    });
    expect(applyUpgradeCard(sim, 'chassis-kill-vent', UPGRADE_CARDS)).toBe(true);

    // Fire 1 Tier-0 ridgebreaker piercing shot into two 1-HP fodder mites while holdFire stays true:
    // #02 kill_heat_vent drains shot heat all the way to 0 while wantsFire=true keeps ceaseFireTicks=undefined
    // and slow Tier-0 fireCooldown stays > 0.5s (~50+ ticks).
    const fodderSpec = makeTargetSpec({ id: 'vent-fodder', maxHp: 1, speed: 0, radius: 12 });
    spawnAsherFromSpec(sim, fodderSpec, TURRET_X, [], 775);
    spawnAsherFromSpec(sim, fodderSpec, TURRET_X, [], 745);

    for (let t = 0; t < 12 && sim.ashers.length > 0; t += 1) {
      stepSim(sim, { aimX: TURRET_X, aimY: 220, holdFire: true, throttleTier: 0 });
    }
    expect(sim.ashers.length, 'both fodder mites must die from the single Tier-0 shot').toBe(0);
    expect(sim.turret.shotsFired).toBe(1);
    expect(sim.turret.heat, '#02 kill-vent must drain turret heat to exact 0').toBe(0);
    expect(sim.turret.fireCooldown, 'Tier-0 fireCooldown must still be active (> 0.5s)').toBeGreaterThan(0.5);
    expect(sim.turret.ceaseFireTicks, 'ceaseFireTicks must start undefined before releasing fire').toBeUndefined();

    // Spawn Boss in P1 heat_flare telegraph (10 ticks remaining), engageable red-zone #10 flare-skitter,
    // and an offscreen-staged asher right at the exact y + radius === TOP_ENGAGE_Y boundary.
    const boss = spawnAsherFromSpec(sim, makeTidebringerSpec(ashencrownDef), TURRET_X, [], 220);
    boss.entranceComplete = true;
    boss.telegraphKind = 'heat_flare';
    boss.telegraphTicksLeft = 10;
    boss.telegraphTotalTicks = Math.round(
      (ashencrownDef.phases[0]!.pressure?.kind === 'heat_flare'
        ? ashencrownDef.phases[0]!.pressure.telegraphSec
        : 0.9) * TICK_RATE,
    );
    boss.summonCooldownTicks = 9999;

    const redZoneSkitter = spawnAsherFromSpec(sim, flareSpec, 150, [], 620);
    const offscreenStaged = spawnAsherFromSpec(
      sim,
      makeTargetSpec({ id: 'offscreen-staged', maxHp: 120, speed: 0, radius: 12 }),
      390,
      [],
      TOP_ENGAGE_Y - 12,
    );
    expect(offscreenStaged.y + offscreenStaged.radius).toBe(TOP_ENGAGE_Y);

    let triggerEv: BossAbilityEvent | undefined;
    for (let tickIdx = 1; tickIdx <= 10; tickIdx += 1) {
      const evs = stepSim(sim, { aimX: TURRET_X, aimY: 220, holdFire: false, throttleTier: 0 });
      expect(sim.turret.heat, `zero heat must hold across cease-fire tick ${tickIdx}`).toBe(0);
      expect(
        sim.turret.fireCooldown,
        `fireCooldown must stay > 0 at tick ${tickIdx} so R76-D1 ceaseFireTicks path is exercised`,
      ).toBeGreaterThan(0);
      expect(
        sim.turret.ceaseFireTicks,
        `R76-D1: ceaseFireTicks must increment while turret.heat === 0 (tick ${tickIdx})`,
      ).toBe(tickIdx);
      for (const ev of evs) {
        if (ev.type === 'boss_ability' && ev.abilityKind === 'heat_flare' && ev.phase === 'trigger') {
          triggerEv = ev;
        }
      }
    }

    expect(sim.turret.ceaseFireTicks).toBeGreaterThanOrEqual(HEAT_FLARE_CEASE_FIRE_TICKS);
    expect(triggerEv, 'heat_flare trigger event must emit on tick 10').toBeDefined();
    expect(triggerEv!.counterplayBreak, 'zero-heat cease-fire must trigger counterplayBreak: true').toBe(true);
    expect(triggerEv!.value, 'deflected heat_flare must apply 0 flare heat').toBe(0);
    expect(sim.turret.heat).toBe(0);

    // Engageable red-zone #10 flare-skitter receives 78t @ 0.58x chill pulse (77 ticks left after same-tick move step)
    expect(redZoneSkitter.y).toBeGreaterThanOrEqual(FLARE_SKITTER_POUNCE_MIN_Y);
    expect(redZoneSkitter.snareSpeedMult).toBe(HEAT_FLARE_VENT_BACKWASH_SNARE_MULT);
    expect(redZoneSkitter.snareTicksLeft).toBe(HEAT_FLARE_VENT_BACKWASH_SNARE_TICKS - 1);

    // Offscreen-staged asher (y + radius <= TOP_ENGAGE_Y) and Boss MUST receive 0 chill snare
    expect(offscreenStaged.snareTicksLeft ?? 0).toBe(0);
    expect(offscreenStaged.snareSpeedMult ?? 1).toBe(1);
    expect(boss.snareTicksLeft ?? 0).toBe(0);
    expect(boss.snareSpeedMult ?? 1).toBe(1);

    // Confirm snared red-zone #10 flare-skitter moves strictly slower than an unsnared red-zone sprint control
    const yBeforeSnaredStep = redZoneSkitter.y;
    stepSim(sim, { aimX: TURRET_X, aimY: 220, holdFire: false, throttleTier: 0 });
    const snaredDy = redZoneSkitter.y - yBeforeSnaredStep;

    const controlSim = createSimState(20261208, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID['ridgebreaker']),
      enableUpgrades: false,
      tideProvider: createQuietTideProvider(),
      maxHp: 500,
    });
    const controlBoss = spawnAsherFromSpec(
      controlSim,
      makeTidebringerSpec(ashencrownDef),
      TURRET_X,
      [],
      220,
    );
    controlBoss.entranceComplete = true;
    controlBoss.pressureCooldownTicks = 9999;
    controlBoss.summonCooldownTicks = 9999;
    const controlSkitter = spawnAsherFromSpec(controlSim, flareSpec, 150, [], yBeforeSnaredStep);
    stepSim(controlSim, { aimX: TURRET_X, aimY: 220, holdFire: false, throttleTier: 0 });
    const unsnaredDy = controlSkitter.y - yBeforeSnaredStep;

    const expectedEffectiveSnare =
      1 -
      (1 - HEAT_FLARE_VENT_BACKWASH_SNARE_MULT) *
        (1 - 0.5 * resolveEffectiveKnockbackResist(redZoneSkitter));
    expect(snaredDy).toBeGreaterThan(0);
    expect(snaredDy, 'coolant-backwash chill pulse must slow red-zone #10 sprint').toBeLessThan(
      unsnaredDy,
    );
    expect(snaredDy / unsnaredDy).toBeCloseTo(expectedEffectiveSnare, 4);

    // Direct engageability-gate sanity check: y + radius === TOP_ENGAGE_Y ignored, +1px engaged
    const boundarySim = createSimState(20261209, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID['ridgebreaker']),
      enableUpgrades: false,
      tideProvider: createQuietTideProvider(),
    });
    const bBoss = spawnAsherFromSpec(boundarySim, makeTidebringerSpec(ashencrownDef), TURRET_X, [], 220);
    const bOff = spawnAsherFromSpec(
      boundarySim,
      makeTargetSpec({ id: 'edge-off', maxHp: 50, speed: 0, radius: 12 }),
      140,
      [],
      TOP_ENGAGE_Y - 12,
    );
    const bOn = spawnAsherFromSpec(
      boundarySim,
      makeTargetSpec({ id: 'edge-on', maxHp: 50, speed: 0, radius: 12 }),
      360,
      [],
      TOP_ENGAGE_Y - 11,
    );
    expect(applyHeatFlareVentBackwashSnare(boundarySim.ashers)).toBe(1);
    expect(bBoss.snareTicksLeft ?? 0).toBe(0);
    expect(bOff.snareTicksLeft ?? 0).toBe(0);
    expect(bOn.snareTicksLeft).toBe(HEAT_FLARE_VENT_BACKWASH_SNARE_TICKS);
    expect(bOn.snareSpeedMult).toBe(HEAT_FLARE_VENT_BACKWASH_SNARE_MULT);
  });

  it('does not award counterplayBreak or chill pulse when holdFire remains pressed through heat_flare detonation', () => {
    const ashencrownDef = TIDEBRINGER_BY_ID['tidebringer-ashencrown'];
    const flareSpec = makeDataAsherSpec('flare-skitter', 1);
    const sim = createSimState(20261210, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID['ridgebreaker']),
      enableUpgrades: false,
      tideProvider: createQuietTideProvider(),
      maxHp: 500,
    });

    const boss = spawnAsherFromSpec(sim, makeTidebringerSpec(ashencrownDef), TURRET_X, [], 220);
    boss.entranceComplete = true;
    boss.telegraphKind = 'heat_flare';
    boss.telegraphTicksLeft = 4;
    boss.telegraphTotalTicks = 54;
    boss.summonCooldownTicks = 9999;

    const skitter = spawnAsherFromSpec(sim, flareSpec, 150, [], 640);

    let triggerEv: BossAbilityEvent | undefined;
    for (let t = 0; t < 4; t += 1) {
      const evs = stepSim(sim, { aimX: ROAD_LEFT + 20, aimY: 220, holdFire: true, throttleTier: 1 });
      for (const ev of evs) {
        if (ev.type === 'boss_ability' && ev.abilityKind === 'heat_flare' && ev.phase === 'trigger') {
          triggerEv = ev;
        }
      }
    }

    expect(triggerEv).toBeDefined();
    expect(triggerEv!.counterplayBreak).toBe(false);
    expect(triggerEv!.value).toBe(8);
    expect(sim.turret.heat).toBeGreaterThan(0);
    expect(skitter.snareTicksLeft ?? 0).toBe(0);
    expect(skitter.snareSpeedMult ?? 1).toBe(1);
  });
});

// ============================================================================
// Guardian 8: Authoritative appliedHeat Headroom Cap (AUD6-01), Deferred
//             Kill-Vent Refund & #53 Emergency Bulkhead Guard
//             (35R-NetHeatSync / Q6)
// ============================================================================
describe('Regression Guardian 8: Authoritative appliedHeat headroom cap & #53 Emergency Bulkhead invulnerability guard', () => {
  it('caps same-tick multi-breach TurretHitEvent.appliedHeat to actual maxHeat headroom rather than uncapped raw heat sums', () => {
    const flareSpec = makeDataAsherSpec('flare-skitter', 1); // +10 turretHeatOnHit
    const scorchDartSpec = applyEliteAffixToSpec(
      makeDataAsherSpec('cinder-dart', getTideHpScale(11)),
      'scorch-wake',
      11,
    ); // +12 breachHeatBonus
    const fillerSpec = makeTargetSpec({ id: 'living-bystander', maxHp: 500, speed: 0 });

    // (a) 97 / 100 heat (exact headroom = 3 with coolRate = 0): two breachers (+10 and +12 = 22 raw)
    //     must emit sum(appliedHeat) === 3 (3 + 0), never 22.
    {
      const ridgeOpts = turretDefToCreateSimOptions(TURRET_BY_ID['ridgebreaker']);
      const sim = createSimState(20261211, {
        ...ridgeOpts,
        turretSpec: { ...ridgeOpts.turretSpec, maxHeat: 100, coolRate: 0 },
        enableUpgrades: false,
        tideProvider: createQuietTideProvider(),
        maxHp: 500,
      });
      sim.turret.heat = 97;

      const skitter = spawnAsherFromSpec(sim, flareSpec, TURRET_X - 40, [], DEFENSE_LINE_Y - 0.1);
      const scorch = spawnAsherFromSpec(sim, scorchDartSpec, TURRET_X + 40, [], DEFENSE_LINE_Y - 0.1);
      spawnAsherFromSpec(sim, fillerSpec, TURRET_X + 120, [], 240);

      const evs = stepSim(sim, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const hits = evs.filter((e): e is TurretHitEvent => e.type === 'turret_hit');
      const skitterHit = hits.find((h) => h.targetId === skitter.id);
      const scorchHit = hits.find((h) => h.targetId === scorch.id);

      expect(skitterHit).toBeDefined();
      expect(scorchHit).toBeDefined();
      expect(sim.turret.heat).toBeCloseTo(100, 6);
      expect(sim.turret.overheated).toBe(true);
      expect(skitterHit!.appliedHeat).toBe(3);
      expect(scorchHit!.appliedHeat).toBe(0);
      const appliedSum = (skitterHit!.appliedHeat ?? 0) + (scorchHit!.appliedHeat ?? 0);
      expect(appliedSum, 'sum(appliedHeat) must match actual 97->100 headroom (3), never 22').toBe(3);
    }

    // (b) 88 / 100 heat (headroom = 12): flare-skitter (+10) takes 10, scorch-wake (+12) takes remaining 2
    {
      const ridgeOpts = turretDefToCreateSimOptions(TURRET_BY_ID['ridgebreaker']);
      const sim = createSimState(20261212, {
        ...ridgeOpts,
        turretSpec: { ...ridgeOpts.turretSpec, maxHeat: 100, coolRate: 0 },
        enableUpgrades: false,
        tideProvider: createQuietTideProvider(),
        maxHp: 500,
      });
      sim.turret.heat = 88;

      const skitter = spawnAsherFromSpec(sim, flareSpec, TURRET_X - 40, [], DEFENSE_LINE_Y - 0.1);
      const scorch = spawnAsherFromSpec(sim, scorchDartSpec, TURRET_X + 40, [], DEFENSE_LINE_Y - 0.1);
      spawnAsherFromSpec(sim, fillerSpec, TURRET_X + 120, [], 240);

      const evs = stepSim(sim, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const skitterHit = evs.find(
        (e): e is TurretHitEvent => e.type === 'turret_hit' && e.targetId === skitter.id,
      );
      const scorchHit = evs.find(
        (e): e is TurretHitEvent => e.type === 'turret_hit' && e.targetId === scorch.id,
      );
      expect(skitterHit!.appliedHeat).toBe(10);
      expect(scorchHit!.appliedHeat).toBe(2);
      expect((skitterHit!.appliedHeat ?? 0) + (scorchHit!.appliedHeat ?? 0)).toBe(12);
    }

    // (c) Real canonical turret with live passive cooling: sum(appliedHeat) stays within 0.02 of actual heat gain
    {
      const sim = createSimState(20261213, {
        ...turretDefToCreateSimOptions(TURRET_BY_ID['ridgebreaker']),
        enableUpgrades: false,
        tideProvider: createQuietTideProvider(),
        maxHp: 500,
      });
      sim.turret.heat = 97;
      const expectedPreBreachHeat = 97 - sim.turret.spec.coolRate * FIXED_DT;
      const expectedActualGain = sim.turret.spec.maxHeat - expectedPreBreachHeat;

      spawnAsherFromSpec(sim, flareSpec, TURRET_X - 40, [], DEFENSE_LINE_Y - 0.1);
      spawnAsherFromSpec(sim, scorchDartSpec, TURRET_X + 40, [], DEFENSE_LINE_Y - 0.1);
      spawnAsherFromSpec(sim, fillerSpec, TURRET_X + 120, [], 240);

      const evs = stepSim(sim, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const appliedSum = evs
        .filter((e): e is TurretHitEvent => e.type === 'turret_hit')
        .reduce((acc, h) => acc + (h.appliedHeat ?? 0), 0);
      expect(sim.turret.heat).toBeCloseTo(sim.turret.spec.maxHeat, 6);
      expect(appliedSum).toBeLessThan(5);
      expect(Math.abs(appliedSum - expectedActualGain)).toBeLessThanOrEqual(0.02);
    }
  });

  it('blocks breach heat and y >= 560 scorch-wake near-death heat during #53 Emergency Bulkhead invulnerability without wasting #02 kill-vent refund budget', () => {
    const bulkheadCardPool = [...UPGRADE_CARDS, ...BATCH3B_EXPANSION_CARDS];
    const flareSpec = makeDataAsherSpec('flare-skitter', 1);
    const scorchDartSpec = applyEliteAffixToSpec(
      makeDataAsherSpec('cinder-dart', getTideHpScale(11)),
      'scorch-wake',
      11,
    );
    const bystanderSpec = makeTargetSpec({ id: 'bulkhead-bystander', maxHp: 500, speed: 0 });
    const ashrainOpts = turretDefToCreateSimOptions(TURRET_BY_ID['ashrain']);

    const sim = createSimState(20261214, {
      ...ashrainOpts,
      turretSpec: { ...ashrainOpts.turretSpec, spreadRad: 0, heatSpreadRad: 0, critChance: 0 },
      enableUpgrades: false,
      upgradeCards: bulkheadCardPool,
      tideProvider: createQuietTideProvider(),
      maxHp: 100,
    });
    beginTide(sim, 11, [], createQuietTideProvider());
    expect(applyUpgradeCard(sim, 'survival-emergency-bulkhead', bulkheadCardPool)).toBe(true);
    expect(applyUpgradeCard(sim, 'chassis-kill-vent', bulkheadCardPool)).toBe(true);
    expect(sim.maxHp).toBe(85);
    const maxKillRefundBudget = sim.cardMods.killHeatRefundMaxPerSec;
    expect(maxKillRefundBudget).toBeGreaterThan(0);

    // Phase 1: Lethal breach triggers #53 Emergency Bulkhead invulnerability on the same tick as a second heat breacher.
    sim.hp = 10;
    sim.turret.heat = 0;
    sim.cardMods.killHeatRefundBudget = maxKillRefundBudget;
    spawnAsherFromSpec(sim, flareSpec, TURRET_X - 45, [], DEFENSE_LINE_Y - 0.1);
    spawnAsherFromSpec(sim, scorchDartSpec, TURRET_X + 45, [], DEFENSE_LINE_Y - 0.1);
    spawnAsherFromSpec(sim, bystanderSpec, TURRET_X + 120, [], 240);

    const triggerEvs = stepSim(sim, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(triggerEvs.some((e) => e.type === 'emergency_bulkhead')).toBe(true);
    expect(sim.hp).toBe(1);
    expect(isBulkheadInvulnerableExpansion(sim)).toBe(true);
    expect(sim.turret.heat, 'fatal breach triggering #53 must leave turret heat at 0').toBe(0);
    expect(sim.turret.overheated).toBe(false);
    const triggerHits = triggerEvs.filter((e): e is TurretHitEvent => e.type === 'turret_hit');
    expect(triggerHits.length).toBeGreaterThanOrEqual(1);
    for (const ev of triggerHits) {
      expect(ev.appliedHeat ?? 0, 'no turret_hit may emit appliedHeat > 0 on bulkhead trigger tick').toBe(0);
    }
    expect(
      sim.cardMods.killHeatRefundBudget,
      '#02 budget must remain untouched on bulkhead trigger',
    ).toBe(maxKillRefundBudget);

    // Phase 2: While #53 invulnerability is active, trigger BOTH a breach-heat #10 flare-skitter AND
    //          a y >= 560 scorch-wake elite near-death kill via a live Tier-0 shot in the same tick.
    sim.turret.heat = 0;
    sim.turret.fireCooldown = 0;
    sim.cardMods.killHeatRefundBudget = maxKillRefundBudget;

    const phase2Flare = spawnAsherFromSpec(sim, flareSpec, TURRET_X - 60, [], DEFENSE_LINE_Y - 0.1);
    const nearDeathScorch = spawnAsherFromSpec(
      sim,
      { ...scorchDartSpec, maxHp: 1, maxShield: 0, speed: 0 },
      TURRET_X,
      [],
      805,
    );

    const invulnEvs = stepSim(sim, {
      aimX: TURRET_X,
      aimY: 200,
      holdFire: true,
      throttleTier: 0,
    });
    const scorchKill = invulnEvs.find(
      (e): e is KillEvent => e.type === 'kill' && e.targetId === nearDeathScorch.id,
    );
    expect(scorchKill, 'live Tier-0 shot must kill the y=805 scorch-wake elite').toBeDefined();
    expect(scorchKill!.y).toBeGreaterThanOrEqual(560);
    expect(
      scorchKill!.nearDeathHeat,
      '#53 bulkhead invulnerability must suppress scorch-wake nearDeathHeat emission',
    ).toBeUndefined();
    expect(sim.hp, '#53 bulkhead invulnerability must keep hull intact at 1 HP').toBe(1);
    expect(sim.phase).toBe('combat');
    expect(
      sim.ashers.some((a) => a.id === phase2Flare.id),
      'phase-2 flare-skitter must breach and despawn',
    ).toBe(false);
    // Commit Q10E (#177 / b4c067e): #10 self-destruct breaches during #53 bulkhead invulnerability emit
    // a zero-damage, zero-heat blockedByAegis deflect cue (matching #14 Aegis feedback) and zero unblocked hits.
    const invulnTurretHits = invulnEvs.filter((e): e is TurretHitEvent => e.type === 'turret_hit');
    expect(invulnTurretHits).toHaveLength(1);
    expect(invulnTurretHits[0]!.targetId).toBe(phase2Flare.id);
    expect(invulnTurretHits[0]!.damage).toBe(0);
    expect(invulnTurretHits[0]!.remainingHp).toBe(1);
    expect(invulnTurretHits[0]!.blockedByAegis).toBe(true);
    expect(invulnTurretHits[0]!.appliedHeat).toBe(0);
    expect(sim.turret.heat, '0 breach heat and 0 near-death heat during bulkhead invulnerability').toBe(0);
    expect(sim.turret.overheated).toBe(false);

    // Tier-0 ashrain shot adds ~1.512 heat; #02 vents only that shot heat and MUST NOT spend
    // the remaining deferred kill-vent refund against suppressed near-death/breach heat!
    const tier0ShotHeat = sim.turret.spec.heatPerShot * THROTTLE_TIERS[0].heatPerShotMult;
    expect(
      sim.cardMods.killHeatRefundBudget,
      '#02 killHeatRefundBudget must not waste deferred refund on suppressed bulkhead heat',
    ).toBeGreaterThan(maxKillRefundBudget - tier0ShotHeat - 0.05);
    expect(sim.cardMods.killHeatRefundBudget).toBeLessThanOrEqual(maxKillRefundBudget);

    // Control without #53 bulkhead: identical y=805 scorch-wake kill DOES apply nearDeathHeat & consumes full #02 refund
    const controlSim = createSimState(20261215, {
      ...ashrainOpts,
      turretSpec: { ...ashrainOpts.turretSpec, spreadRad: 0, heatSpreadRad: 0, critChance: 0 },
      enableUpgrades: false,
      upgradeCards: bulkheadCardPool,
      tideProvider: createQuietTideProvider(),
      maxHp: 100,
    });
    beginTide(controlSim, 11, [], createQuietTideProvider());
    expect(applyUpgradeCard(controlSim, 'chassis-kill-vent', bulkheadCardPool)).toBe(true);
    const controlMaxBudget = controlSim.cardMods.killHeatRefundMaxPerSec;
    controlSim.turret.heat = 0;
    controlSim.cardMods.killHeatRefundBudget = controlMaxBudget;
    const ctrlScorch = spawnAsherFromSpec(
      controlSim,
      { ...scorchDartSpec, maxHp: 1, maxShield: 0, speed: 0 },
      TURRET_X,
      [],
      805,
    );
    spawnAsherFromSpec(controlSim, bystanderSpec, TURRET_X + 120, [], 240);

    const ctrlEvs = stepSim(controlSim, {
      aimX: TURRET_X,
      aimY: 200,
      holdFire: true,
      throttleTier: 0,
    });
    const ctrlKill = ctrlEvs.find(
      (e): e is KillEvent => e.type === 'kill' && e.targetId === ctrlScorch.id,
    );
    expect(ctrlKill).toBeDefined();
    expect(ctrlKill!.nearDeathHeat, 'control without bulkhead must apply scorch-wake nearDeathHeat').toBeGreaterThan(0);
    expect(controlSim.turret.heat).toBeGreaterThan(0);
    const expectedFullKillVentSpend = Math.min(controlSim.killHeatRefund, controlMaxBudget);
    expect(
      controlSim.cardMods.killHeatRefundBudget,
      'control without bulkhead must spend full #02 kill-vent refund against scorch-wake nearDeathHeat',
    ).toBeCloseTo(controlMaxBudget - expectedFullKillVentSpend, 2);
  });
});

// ============================================================================
// Guardian 9: Large-Batch (batch >= 100) Knockback Odd-Row Corridor Fallback
//             (AUD6-02) & #10 Red-Zone 0.60 KB Floor Parity Across Mortar,
//             #50 Bulwark Slam, and #04 Overheat Blast (35U R2)
// ============================================================================
describe('Regression Guardian 9: Large-batch odd-row knockback corridor fallback & #10 red-zone 0.60 KB floor parity', () => {
  it('recovers open odd-row knockback corridors at batch >= 105 without dropping to 0px while keeping lateral shift bounded', () => {
    const baseOverheatCard = CARD_BY_ID['chassis-overheat-blast']!;
    const carapaceWallSpec: AsherSpec = {
      ...makeDataAsherSpec('slag-carapace', getTideHpScale(13)),
      maxHp: 500_000,
      speed: 0,
      kbResist: 1,
    };
    const dartSpec: AsherSpec = {
      ...makeDataAsherSpec('cinder-dart', getTideHpScale(13)),
      maxHp: 500_000,
      speed: 0,
      kbResist: 0,
    };

    const runCorridorProbe = (
      seed: number,
      batchSize: number,
      upperFlankY: number,
      lowerFlankY: number,
    ): { readonly finalX: number; readonly finalY: number; readonly kbPx: number } => {
      const wideBlastCard: UpgradeCardDef = {
        ...baseOverheatCard,
        id: `guardian9-wide-blast-${seed}`,
        ruleHook: {
          ...baseOverheatCard.ruleHook,
          effects: [
            {
              kind: 'overheat_blast',
              damage: 5,
              radius: 850,
              knockback: 36, // 36 * 0.75 = 27px world knockback -> startY = 756 - 27 = 729, alignedStartY = 732, stepY = 4
              armorShred: 0,
              extraLockSec: 0.5,
            },
          ],
        },
      };

      const st = createSimState(seed, {
        enableUpgrades: false,
        maxHp: 1_000_000,
        upgradeCards: [wideBlastCard, ...UPGRADE_CARDS],
        turretSpec: {
          ...DEFAULT_TURRET_SPEC,
          damage: 1,
          critChance: 0,
          spreadRad: 0,
          heatSpreadRad: 0,
          maxHeat: 100,
          heatPerShot: 100,
        },
        tideProvider: createQuietTideProvider(),
      });
      expect(applyUpgradeCard(st, wideBlastCard.id, [wideBlastCard, ...UPGRADE_CARDS])).toBe(true);

      // Populate (batchSize - 1) distant blast targets in the upper road so total kbBatch === batchSize
      const cols = 15;
      for (let i = 0; i < batchSize - 1; i += 1) {
        const ux = ROAD_LEFT + 18 + (i % cols) * 28;
        const uy = 220 + Math.floor(i / cols) * 28;
        spawnAsherFromSpec(st, dartSpec, ux, [], uy).vy = 0;
      }

      // Immutable flanking pillars creating a narrow odd-row corridor around TURRET_X
      for (const [fx, fy] of [
        [TURRET_X - 28, upperFlankY],
        [TURRET_X + 28, upperFlankY],
        [TURRET_X - 28, lowerFlankY],
        [TURRET_X + 28, lowerFlankY],
      ] as const) {
        spawnAsherFromSpec(st, carapaceWallSpec, fx, [], fy).vy = 0;
      }

      const subject = spawnAsherFromSpec(st, dartSpec, TURRET_X, [], 756);
      subject.vy = 0;

      const evs = stepSim(st, { aimX: ROAD_LEFT, aimY: 120, holdFire: true });
      expect(evs.some((e) => e.type === 'overheat_blast')).toBe(true);
      expect(subject.x).toBeGreaterThanOrEqual(ROAD_LEFT + subject.radius - 1e-6);
      expect(subject.x).toBeLessThanOrEqual(ROAD_RIGHT - subject.radius + 1e-6);
      expect(subject.y).toBeGreaterThanOrEqual(TOP_ENGAGE_Y + subject.radius - 1e-6);
      expect(subject.y).toBeLessThanOrEqual(DEFENSE_LINE_Y - subject.radius + 1e-6);
      expect(Math.abs(subject.x - TURRET_X), 'horizontal displacement must stay bounded <= 24px').toBeLessThanOrEqual(24);
      return { finalX: subject.x, finalY: subject.y, kbPx: 756 - subject.y };
    };

    // Corridor A: odd row y = 736 (20px displacement) — batch=99 vs batch=108 vs batch=135 must match identically
    const res99 = runCorridorProbe(20261221, 99, 725, 746.5);
    const res108 = runCorridorProbe(20261222, 108, 725, 746.5);
    const res135 = runCorridorProbe(20261223, 135, 725, 746.5);
    expect(res99.finalY).toBe(736);
    expect(res99.kbPx).toBe(20);
    expect(res108.finalY, 'AUD6-02: batch=108 must recover odd-row corridor y=736 instead of 0px cliff').toBe(736);
    expect(res108.kbPx).toBe(20);
    expect(res135.finalY).toBe(736);
    expect(res135.kbPx).toBe(20);

    // Corridor B: deeper odd row y = 744 (12px displacement) — batch=99 vs batch=112
    const deep99 = runCorridorProbe(20261224, 99, 733, 755);
    const deep112 = runCorridorProbe(20261225, 112, 733, 755);
    expect(deep99.finalY).toBe(744);
    expect(deep112.finalY).toBe(744);
    expect(deep112.kbPx).toBe(12);
  });

  it('enforces #10 flare-skitter red-zone 0.60 KB resistance floor across cinderlob mortar blast, #50 bulwark slam, and #04 overheat blast', () => {
    const skitterSpec: AsherSpec = {
      ...makeDataAsherSpec('flare-skitter', 1),
      maxHp: 500,
      speed: 0,
    };
    const dartControlSpec: AsherSpec = {
      ...makeDataAsherSpec('cinder-dart', 1),
      maxHp: 500,
      speed: 0,
      kbResist: skitterSpec.kbResist,
    };
    const unresistedDartSpec: AsherSpec = {
      ...dartControlSpec,
      kbResist: 0,
    };

    // (a) Cinderlob mortar blast: compare #10 flare-skitter above (y=500 < 600) vs inside (y=680 >= 600) red zone
    const measureMortarBlastKb = (seed: number, spec: AsherSpec, y: number): number => {
      const cinderOpts = turretDefToCreateSimOptions(TURRET_BY_ID['cinderlob']);
      const sim = createSimState(seed, {
        ...cinderOpts,
        turretSpec: { ...cinderOpts.turretSpec, spreadRad: 0, heatSpreadRad: 0, critChance: 0 },
        enableUpgrades: false,
        tideProvider: createQuietTideProvider(),
        maxHp: 500,
      });
      const target = spawnAsherFromSpec(sim, spec, TURRET_X, [], y);
      target.vy = 0;

      let detonated = false;
      for (let t = 0; t < 45; t += 1) {
        const evs = stepSim(sim, { aimX: TURRET_X, aimY: y, holdFire: t === 0, throttleTier: 1 });
        if (evs.some((e) => e.type === 'hit' && e.targetId === target.id)) {
          detonated = true;
          break;
        }
      }
      expect(detonated, `cinderlob mortar must detonate on target at y=${y}`).toBe(true);
      return y - target.y;
    };

    const mortarAboveKb = measureMortarBlastKb(20261226, skitterSpec, 500);
    const mortarRedZoneKb = measureMortarBlastKb(20261227, skitterSpec, 680);
    const mortarUnresistedKb = measureMortarBlastKb(20261228, unresistedDartSpec, 680);

    expect(mortarAboveKb).toBeGreaterThan(0);
    expect(mortarRedZoneKb).toBeGreaterThan(0);
    expect(mortarRedZoneKb, 'red-zone 0.60 KB floor must cut cinderlob mortar knockback').toBeLessThan(
      mortarAboveKb,
    );
    expect(mortarRedZoneKb / mortarUnresistedKb).toBeCloseTo(
      1 - FLARE_SKITTER_POUNCE_KB_RESIST_FLOOR,
      2,
    );
    expect(mortarRedZoneKb / mortarAboveKb).toBeCloseTo(
      (1 - FLARE_SKITTER_POUNCE_KB_RESIST_FLOOR) / (1 - (skitterSpec.kbResist ?? 0)),
      2,
    );

    // (b) #50 survival-kinetic-bulwark-slam: applyImmediateCustomExpansionKnockback must honor red-zone 0.60 floor
    //     (rawKb = 92 * 0.75 = 69px, resistBypass = 0.50 -> red-zone #10 gets 69*(1 - 0.5*0.60) = 48.30px,
    //      whereas same-kbResist non-self-destruct cinder-dart gets 69*(1 - 0.5*0.10) = 65.55px)
    const measureBulwarkSlamKb = (seed: number, spec: AsherSpec, y: number): number => {
      const sim = createSimState(seed, {
        ...turretDefToCreateSimOptions(TURRET_BY_ID['ridgebreaker']),
        enableUpgrades: false,
        upgradeCards: EXPANSION_UPGRADE_CARDS,
        tideProvider: createQuietTideProvider(),
        maxHp: 500,
      });
      beginTide(sim, 11, [], createQuietTideProvider());
      expect(applyUpgradeCard(sim, 'survival-kinetic-bulwark-slam', EXPANSION_UPGRADE_CARDS)).toBe(true);
      sim.cardMods.ventBarrierHp = 24;

      const unit = spawnAsherFromSpec(sim, spec, TURRET_X, [], y);
      unit.vy = 0;
      spawnAsherFromSpec(
        sim,
        { ...makeDataAsherSpec('cinder-dart', 1), contactDamage: 14, speed: 120 },
        TURRET_X + 40,
        [],
        DEFENSE_LINE_Y - 0.1,
      );

      const evs = stepSim(sim, { aimX: TURRET_X, aimY: 200, holdFire: false });
      expect(evs.some((e) => e.type === 'bulwark_slam')).toBe(true);
      return y - unit.y;
    };

    const slamSkitterKb = measureBulwarkSlamKb(20261229, skitterSpec, 700);
    const slamControlKb = measureBulwarkSlamKb(20261230, dartControlSpec, 700);
    const expectedSlamSkitterKb = 92 * ROAD_TO_WORLD_SCALE * (1 - 0.5 * FLARE_SKITTER_POUNCE_KB_RESIST_FLOOR);
    const expectedSlamControlKb = 92 * ROAD_TO_WORLD_SCALE * (1 - 0.5 * (skitterSpec.kbResist ?? 0));
    expect(slamSkitterKb).toBeCloseTo(expectedSlamSkitterKb, 2);
    expect(slamControlKb).toBeCloseTo(expectedSlamControlKb, 2);
    expect(slamSkitterKb, '#50 bulwark slam must not bypass #10 red-zone 0.60 KB floor').toBeLessThan(
      slamControlKb,
    );

    // (c) #04 chassis-overheat-blast: compare identical #10 flare-skitter at y=590 (< 600) vs y=660 (>= 600)
    const measureOverheatBlastKb = (seed: number, y: number): number => {
      const sim = createSimState(seed, {
        turretSpec: {
          ...DEFAULT_TURRET_SPEC,
          damage: 1,
          critChance: 0,
          spreadRad: 0,
          heatSpreadRad: 0,
          maxHeat: 100,
          heatPerShot: 100,
        },
        enableUpgrades: false,
        upgradeCards: UPGRADE_CARDS,
        tideProvider: createQuietTideProvider(),
        maxHp: 500,
      });
      expect(applyUpgradeCard(sim, 'chassis-overheat-blast', UPGRADE_CARDS)).toBe(true);
      const unit = spawnAsherFromSpec(sim, skitterSpec, TURRET_X, [], y);
      unit.vy = 0;

      const evs = stepSim(sim, { aimX: ROAD_LEFT + 10, aimY: 160, holdFire: true });
      expect(evs.some((e) => e.type === 'overheat_blast')).toBe(true);
      return y - unit.y;
    };

    const blastAboveKb = measureOverheatBlastKb(20261231, 590);
    const blastRedZoneKb = measureOverheatBlastKb(20261232, 660);
    expect(blastRedZoneKb).toBeLessThan(blastAboveKb);
    expect(blastRedZoneKb / blastAboveKb).toBeCloseTo(
      (1 - FLARE_SKITTER_POUNCE_KB_RESIST_FLOOR) / (1 - (skitterSpec.kbResist ?? 0)),
      2,
    );
  });
});

// ============================================================================
// Guardian 10: Tide 20 Ashencrown P2 Bare-Core 3.5% HP Backfire,
//              No-Double-Dip Shield-Break Guard & Phase-3 Non-Skip
//              (#79B / #81A / #81C)
// ============================================================================
describe('Regression Guardian 10: Tide 20 Ashencrown P2 bare-core 3.5% HP backfire, shield-break guard & Phase-3 non-skip', () => {
  const ashencrownDef = TIDEBRINGER_BY_ID['tidebringer-ashencrown'];
  const phase2Def = ashencrownDef.phases[1]!;
  const phase3Def = ashencrownDef.phases[2]!;

  function setupAshencrownP2BarrageSim(
    seed: number,
    initialHp: number,
    initialShield: number,
    damageOverride?: number,
  ): { readonly sim: SimState; readonly boss: Asher } {
    const ridgeOpts = turretDefToCreateSimOptions(TURRET_BY_ID['ridgebreaker']);
    const sim = createSimState(seed, {
      ...ridgeOpts,
      turretSpec: {
        ...ridgeOpts.turretSpec,
        ...(damageOverride !== undefined ? { damage: damageOverride } : {}),
        critChance: 0,
        spreadRad: 0,
        heatSpreadRad: 0,
      },
      enableUpgrades: false,
      tideProvider: createQuietTideProvider(),
      maxHp: 500,
    });

    const boss = spawnAsherFromSpec(sim, makeTidebringerSpec(ashencrownDef), TURRET_X, [], 420);
    boss.formIndex = 2;
    boss.hp = initialHp;
    boss.maxShield = Math.round(boss.maxHp * phase2Def.shieldGrantRatio);
    boss.shield = initialShield;
    boss.entranceComplete = true;
    boss.speed = 0;
    boss.vy = 0;
    boss.stopRange = phase2Def.stopRange * ROAD_TO_WORLD_SCALE;
    boss.hardness = phase2Def.armorHardness;
    boss.baseHardness = phase2Def.armorHardness;
    boss.shieldDamageReduction = phase2Def.shieldDamageReduction;
    boss.kbResist = phase2Def.knockbackResist;
    boss.chargeInterruptThresholdRatio = 0.03;
    boss.pressureCooldownTicks = 1;
    boss.summonCooldownTicks = 9999;

    // Step 1 tick so stepTidebringerAbilities starts a genuine ranged_barrage telegraph
    stepSim(sim, { aimX: TURRET_X, aimY: 420, holdFire: false, throttleTier: 0 });
    expect(boss.telegraphKind, 'Ashencrown P2 must enter ranged_barrage telegraph').toBe(
      'ranged_barrage',
    );
    return { sim, boss };
  }

  function fireUntilChargeInterrupt(
    sim: SimState,
    boss: Asher,
    maxTicks = 120,
  ): { readonly interruptEv: BossAbilityEvent; readonly phaseChangeEvs: readonly SimEvent[] } {
    let interruptEv: BossAbilityEvent | undefined;
    const phaseChangeEvs: SimEvent[] = [];
    for (let t = 0; t < maxTicks; t += 1) {
      const evs = stepSim(sim, { aimX: boss.x, aimY: boss.y, holdFire: true, throttleTier: 1 });
      for (const ev of evs) {
        if (ev.type === 'boss_phase_change' && ev.targetId === boss.id) {
          phaseChangeEvs.push(ev);
        }
        if (
          ev.type === 'boss_ability' &&
          ev.targetId === boss.id &&
          ev.abilityKind === 'charge_interrupt' &&
          ev.phase === 'trigger'
        ) {
          interruptEv = ev;
        }
      }
      if (interruptEv !== undefined) {
        break;
      }
    }
    expect(interruptEv, 'live turret fire must trigger charge_interrupt').toBeDefined();
    return { interruptEv: interruptEv!, phaseChangeEvs };
  }

  it('triggers shield-break interrupt on thin-shield Ashencrown P2 ranged_barrage with R41-F1 zero-spillover on <=0.5*threshold pokes and #463 R69 #1 continuous proportional spillover WITHOUT full 3.5% double-dip', () => {
    const initialHp = 2600;
    const thinShield = 35; // >= minMeaningfulShield (27), broken by a single shot
    const fullBareCoreBackfire = Math.round(
      ashencrownDef.baseHp * BARRAGE_INTERRUPT_BARE_CORE_HP_BACKFIRE_RATIO,
    );

    // (a) R41-F1 low-damage poke (50 <= 0.5 * 135 = 67.5) breaking meaningful shield -> 0 HP backfire & no counterplayBreak
    {
      const { sim, boss } = setupAshencrownP2BarrageSim(20261239, initialHp, thinShield, 50);
      const { interruptEv, phaseChangeEvs } = fireUntilChargeInterrupt(sim, boss, 40);

      expect(boss.shield).toBe(0);
      expect(boss.telegraphKind).toBeNull();
      expect(phaseChangeEvs).toHaveLength(0);
      expect(
        interruptEv.counterplayBreak,
        'R41-F1: low-damage shield-break poke (<=0.5*threshold) MUST NOT emit bare-core counterplayBreak',
      ).toBeUndefined();
      expect(interruptEv.backfireHpDamage).toBeUndefined();
      expect(interruptEv.backfireShieldDamage).toBeUndefined();

      const hpLost = initialHp - boss.hp;
      expect(hpLost).toBeGreaterThan(0);
      expect(hpLost).toBeLessThan(20);
    }

    // (b) High-damage single shot (100 > 0.5 * 135 = 67.5) breaking thin shield -> #463 R69 #1 smooth proportional spillover strictly below full 3.5% bare-core backfire
    {
      const { sim, boss } = setupAshencrownP2BarrageSim(20261240, initialHp, thinShield);
      const shotDamage = TURRET_BY_ID['ridgebreaker'].stats.damage;
      const armorShred = TURRET_BY_ID['ridgebreaker'].stats.armorShred;
      expect(boss.shieldDamageReduction).toBe(BARRAGE_CORE_EXPOSED_SHIELD_DR);
      const effectiveShieldDr = BARRAGE_CORE_EXPOSED_SHIELD_DR * (1 - armorShred);
      const shieldIncoming = shotDamage * (1 - effectiveShieldDr);
      const directHpOverflow = shotDamage * (1 - thinShield / shieldIncoming);
      const accumulatedShieldDmg = thinShield;
      const accumulatedDmg = accumulatedShieldDmg + directHpOverflow;
      const damageThreshold = Math.round(boss.maxHp * 0.03);
      const rampStart = damageThreshold * 0.5;
      const effortScale = Math.max(
        0,
        Math.min(1, (accumulatedDmg - rampStart) / Math.max(1, damageThreshold - rampStart)),
      );
      const targetShieldBackfire = Math.round(
        boss.maxShield * BARRAGE_INTERRUPT_SHIELD_BACKFIRE_RATIO,
      );
      const shieldUsed = Math.min(targetShieldBackfire, accumulatedShieldDmg);
      const leftoverFrac =
        Math.max(0, Math.min(1, 1 - shieldUsed / targetShieldBackfire)) * effortScale;
      const expectedSpilloverHp = Math.round(
        boss.maxHp * BARRAGE_INTERRUPT_BARE_CORE_HP_BACKFIRE_RATIO * leftoverFrac,
      );

      const { interruptEv, phaseChangeEvs } = fireUntilChargeInterrupt(sim, boss, 40);

      expect(boss.shield).toBe(0);
      expect(boss.telegraphKind).toBeNull();
      expect(phaseChangeEvs).toHaveLength(0);
      expect(
        interruptEv.counterplayBreak,
        '#463 R69 #1: >0.5*threshold thin-shield break emits proportional spillover counterplayBreak',
      ).toBe(true);
      expect(expectedSpilloverHp).toBeGreaterThan(1);
      expect(expectedSpilloverHp).toBeLessThan(fullBareCoreBackfire);
      expect(
        interruptEv.backfireHpDamage,
        '[R79-5] thin-shield break must match exact rounded proportional spillover HP formula (kills flat 1 HP / 50% mutations)',
      ).toBe(expectedSpilloverHp);
      expect(interruptEv.backfireShieldDamage).toBeUndefined();

      const hpLost = initialHp - boss.hp;
      expect(hpLost).toBeGreaterThan(interruptEv.backfireHpDamage!);
      expect(
        hpLost,
        '[R79-5] total hpLost must equal exact directHpOverflow + expectedSpilloverHp',
      ).toBeCloseTo(directHpOverflow + expectedSpilloverHp, 6);
      expect(
        hpLost,
        '#81A / #463 R69 #1: thin-shield break spillover + direct overflow must stay strictly below full 3.5% bare-core HP backfire',
      ).toBeLessThan(fullBareCoreBackfire);
    }
  });

  it('applies rounded 3.5% bare-core HP backfire on true unshielded P2 interrupt, clamps strictly above Phase-3 threshold, and suppresses phantom counterplayBreak on <0.5 dust', () => {
    const maxHp = ashencrownDef.baseHp;
    const p3ThresholdHp = Math.ceil(maxHp * phase3Def.hpThresholdRatio);
    const minHpFloor = p3ThresholdHp + 1;
    const expectedBackfireHp = Math.round(maxHp * BARRAGE_INTERRUPT_BARE_CORE_HP_BACKFIRE_RATIO);
    const shotDamage = TURRET_BY_ID['ridgebreaker'].stats.damage; // 100, armor: 0 -> 2 shots = 200 >= 135 threshold

    // (a) Mid-P2 true bare-core interrupt applies full rounded 3.5% HP backfire
    {
      const initialHp = 2400;
      const { sim, boss } = setupAshencrownP2BarrageSim(20261241, initialHp, 0);
      const { interruptEv, phaseChangeEvs } = fireUntilChargeInterrupt(sim, boss);

      expect(phaseChangeEvs).toHaveLength(0);
      expect(interruptEv.counterplayBreak).toBe(true);
      expect(boss.formIndex).toBe(2);
      expect(boss.hp).toBeCloseTo(initialHp - shotDamage * 2 - expectedBackfireHp, 6);
    }

    // (b) Near-Phase-3 bare-core interrupt clamps strictly at minHpFloor (never skipping P3 transition),
    //     and a subsequent live shot transitions cleanly into Phase 3
    {
      const initialHp = minHpFloor + shotDamage * 2 + 46;
      const { sim, boss } = setupAshencrownP2BarrageSim(20261242, initialHp, 0);
      const { interruptEv, phaseChangeEvs } = fireUntilChargeInterrupt(sim, boss);

      expect(phaseChangeEvs, 'bare-core backfire must NEVER trigger/skip Phase-3 transition').toHaveLength(0);
      expect(interruptEv.counterplayBreak).toBe(true);
      expect(boss.formIndex).toBe(2);
      expect(boss.hp).toBe(minHpFloor);
      expect(boss.hp).toBeGreaterThan(p3ThresholdHp);

      // Next live shot crosses p3ThresholdHp and triggers genuine Phase 2 -> Phase 3 transition
      let transitionedToP3 = false;
      for (let t = 0; t < 80; t += 1) {
        const evs = stepSim(sim, { aimX: boss.x, aimY: boss.y, holdFire: true, throttleTier: 1 });
        if (
          evs.some(
            (e) =>
              e.type === 'boss_phase_change' &&
              e.targetId === boss.id &&
              e.fromForm === 2 &&
              e.toForm === 3,
          )
        ) {
          transitionedToP3 = true;
          break;
        }
      }
      expect(transitionedToP3, 'subsequent live shot must trigger Phase 2 -> Phase 3 cleanly').toBe(true);
      expect(boss.formIndex).toBe(3);
    }

    // (c) Sub-0.5 float dust above minHpFloor (roundedBackfireHp === 0) MUST NOT emit phantom counterplayBreak (#81C)
    {
      const { sim, boss } = setupAshencrownP2BarrageSim(20261243, minHpFloor + shotDamage * 2 + 0.4, 0);
      const { interruptEv, phaseChangeEvs } = fireUntilChargeInterrupt(sim, boss);

      expect(phaseChangeEvs).toHaveLength(0);
      expect(boss.hp).toBe(minHpFloor);
      expect(boss.formIndex).toBe(2);
      expect(
        interruptEv.counterplayBreak,
        '#81C: <0.5 bare-core backfire dust rounding to 0 MUST omit counterplayBreak',
      ).toBeUndefined();
    }

    // (d) Control: >= 0.5 backfire delta above minHpFloor (rounds to 1) keeps counterplayBreak: true
    {
      const { sim, boss } = setupAshencrownP2BarrageSim(20261244, minHpFloor + shotDamage * 2 + 0.6, 0);
      const { interruptEv } = fireUntilChargeInterrupt(sim, boss);

      expect(boss.hp).toBe(minHpFloor);
      expect(interruptEv.counterplayBreak).toBe(true);
    }
  });
});

// ============================================================================
// Guardian 11: MetaProgressionStore Dual-Corrupt 3rd-Turret Salvage (Zero Ash
//              Duplication / Zero Tied-Plateau Defeat-Run Ash Wipe) +
//              Post-Drain retryBackupMirror() (Wave-28A / Wave-29A)
// ============================================================================
describe('Regression Guardian 11: MetaProgressionStore dual-corrupt salvage & post-drain retryBackupMirror()', () => {
  it('salvages 3rd-turret + permanent bonus purchase from dual-corrupt .bak without Ash duplication and launches deterministic stepSim via buildSimOptions()', () => {
    const storage = createMemoryStorage();
    // Primary has truncated unlockedTurretIds, matching bonusLevels, and older stale higher ash (500)
    storage.setItem(
      META_SAVE_KEY,
      JSON.stringify({
        v: META_SAVE_SCHEMA_VERSION,
        checksum: 'corrupt_pri_g11_3rd_turret',
        payload: {
          schemaVersion: META_SAVE_SCHEMA_VERSION,
          ash: 500,
          totalAshEarned: 500,
          selectedTurretId: 'mawbore',
          unlockedTurretIds: ['ashrain'],
          bonusLevels: {
            hull_reinforce: 0,
            barrel_calibration: 1,
            cooling_manifold: 0,
            ash_salvage: 0,
          },
          stats: { runsCompleted: 5, victories: 1, bestTide: 8, totalKills: 180 },
        },
      }),
    );
    // Backup unlocked 3rd turret ('ashlance') with identical bonusLevels, lowering ash to 175
    storage.setItem(
      META_SAVE_BACKUP_KEY,
      JSON.stringify({
        v: META_SAVE_SCHEMA_VERSION,
        checksum: 'corrupt_bak_g11_3rd_turret',
        payload: {
          schemaVersion: META_SAVE_SCHEMA_VERSION,
          ash: 175,
          totalAshEarned: 500,
          selectedTurretId: 'ashlance',
          unlockedTurretIds: ['ashrain', 'mawbore', 'ashlance'],
          bonusLevels: {
            hull_reinforce: 0,
            barrel_calibration: 1,
            cooling_manifold: 0,
            ash_salvage: 0,
          },
          stats: { runsCompleted: 5, victories: 1, bestTide: 8, totalKills: 180 },
        },
      }),
    );

    const store = new MetaProgressionStore(storage);
    const state = store.getState();

    expect(store.getLoadStatus()).toBe('repaired_corrupt');
    expect(store.getLastSaveResult().ok).toBe(true);
    expect(state.ash, 'Wave-29A: must adopt post-purchase lower Ash (175) with zero duplication').toBe(175);
    expect(state.selectedTurretId).toBe('ashlance');
    expect(state.unlockedTurretIds).toEqual(expect.arrayContaining(['ashrain', 'mawbore', 'ashlance']));
    expect(state.bonusLevels.barrel_calibration).toBe(1);
    expect(loadMetaSave(storage).status).toBe('ok');

    // buildSimOptions() must reflect salvaged 3rd turret + barrel_calibration bonus and launch deterministic stepSim
    const simOpts = store.buildSimOptions();
    expect(simOpts.turretId).toBe('ashlance');
    expect(simOpts.damageBonusRatio).toBeGreaterThan(0);

    const makeRun = (): SimState => {
      const s = createSimState(20261250, {
        ...simOpts,
        enableUpgrades: false,
        tideProvider: createQuietTideProvider(),
      });
      spawnAsherFromSpec(s, makeTargetSpec({ id: 'meta-target-1', maxHp: 80, speed: 20 }), TURRET_X, [], 420);
      spawnAsherFromSpec(s, makeTargetSpec({ id: 'meta-target-2', maxHp: 80, speed: 20 }), TURRET_X, [], 360);
      return s;
    };

    const simA = makeRun();
    const simB = makeRun();
    let killsA = 0;
    for (let t = 0; t < 120; t += 1) {
      const input = { aimX: TURRET_X, aimY: 360, holdFire: true, throttleTier: 1 as ThrottleTier };
      const evsA = stepSim(simA, input);
      stepSim(simB, input);
      for (const ev of evsA) {
        if (ev.type === 'kill') {
          killsA += 1;
        }
      }
    }
    expect(killsA).toBeGreaterThanOrEqual(2);
    expect(hashSimState(simA)).toBe(hashSimState(simB));
  });

  it('preserves defeat-run Ash on dual-corrupt tied-plateau primary while retaining backup bonuses and healing strictly lagging bestTide', () => {
    const olderBackupRaw = JSON.stringify({
      v: META_SAVE_SCHEMA_VERSION,
      checksum: 'corrupt_bak_g11_plateau',
      payload: {
        schemaVersion: META_SAVE_SCHEMA_VERSION,
        ash: 200,
        totalAshEarned: 1000,
        selectedTurretId: 'ashrain',
        unlockedTurretIds: ['ashrain', 'mawbore'],
        bonusLevels: {
          hull_reinforce: 2,
          barrel_calibration: 0,
          cooling_manifold: 0,
          ash_salvage: 0,
        },
        stats: { runsCompleted: 5, victories: 1, bestTide: 8, totalKills: 400 },
      },
    });

    // (a) Tied-plateau newer defeat run: primary retains only { victories: 1, bestTide: 8 } + higher ash (360)
    const plateauStorage = createMemoryStorage();
    plateauStorage.setItem(
      META_SAVE_KEY,
      JSON.stringify({
        v: META_SAVE_SCHEMA_VERSION,
        checksum: 'corrupt_pri_g11_plateau',
        payload: {
          schemaVersion: META_SAVE_SCHEMA_VERSION,
          ash: 360,
          selectedTurretId: 'mawbore',
          unlockedTurretIds: ['ashrain'],
          stats: { victories: 1, bestTide: 8 },
        },
      }),
    );
    plateauStorage.setItem(META_SAVE_BACKUP_KEY, olderBackupRaw);

    const plateauStore = new MetaProgressionStore(plateauStorage);
    const plateauState = plateauStore.getState();
    expect(plateauStore.getLoadStatus()).toBe('repaired_corrupt');
    expect(plateauState.ash, 'Wave-29A: defeat-run Ash (360) must be preserved, not wiped').toBe(360);
    expect(plateauState.selectedTurretId).toBe('mawbore');
    expect(plateauState.bonusLevels.hull_reinforce).toBe(2);
    expect(plateauState.totalAshEarned).toBe(1000);
    expect(plateauState.stats).toEqual({
      runsCompleted: 5,
      victories: 1,
      bestTide: 8,
      totalKills: 400,
    });
    expect(plateauState.unlockedTurretIds).toEqual(expect.arrayContaining(['ashrain', 'mawbore']));

    // (b) Negative guard: strictly lagging bestTide (4 < 8) heals from backup (ash=200, selected='ashrain')
    const lagStorage = createMemoryStorage();
    lagStorage.setItem(
      META_SAVE_KEY,
      JSON.stringify({
        v: META_SAVE_SCHEMA_VERSION,
        checksum: 'corrupt_pri_g11_lag',
        payload: {
          schemaVersion: META_SAVE_SCHEMA_VERSION,
          ash: 360,
          selectedTurretId: 'mawbore',
          unlockedTurretIds: ['ashrain'],
          stats: { victories: 1, bestTide: 4 },
        },
      }),
    );
    lagStorage.setItem(META_SAVE_BACKUP_KEY, olderBackupRaw);

    const lagStore = new MetaProgressionStore(lagStorage);
    expect(lagStore.getLoadStatus()).toBe('repaired_corrupt');
    expect(lagStore.getState().ash).toBe(200);
    expect(lagStore.getState().selectedTurretId).toBe('ashrain');
    expect(lagStore.getState().stats.bestTide).toBe(8);
  });

  it('arms and succeeds on retryBackupMirror() after post-drain external primary-only ok write when .bak is stale or missing', () => {
    const initialSave = migrateAndSanitizeMetaSave({
      ...createDefaultMetaSaveData(),
      ash: 100,
      totalAshEarned: 100,
      unlockedTurretIds: ['ashrain'],
      selectedTurretId: 'ashrain',
    });
    const purchasedSave = migrateAndSanitizeMetaSave({
      ...initialSave,
      ash: 20,
      unlockedTurretIds: ['ashrain', 'ridgebreaker'],
      selectedTurretId: 'ridgebreaker',
    });

    // Serialize canonical v2 envelope via real saveMetaSave()
    const encoderStorage = createMemoryStorage();
    expect(saveMetaSave(encoderStorage, purchasedSave).ok).toBe(true);
    const purchasedV2Raw = encoderStorage.getItem(META_SAVE_KEY)!;

    for (const backupMode of ['stale', 'missing'] as const) {
      const backing = createMemoryStorage();
      expect(saveMetaSave(backing, initialSave).ok).toBe(true);
      const staleBakRaw = backing.getItem(META_SAVE_BACKUP_KEY)!;

      let failAllWrites = false;
      let setCalls = 0;
      const flakyStorage: StorageLike = {
        getItem: (key) => backing.getItem(key),
        setItem: (key, value) => {
          setCalls += 1;
          if (failAllWrites) {
            throw new Error('QuotaExceededError');
          }
          backing.setItem(key, value);
        },
        removeItem: (key) => backing.removeItem(key),
      };

      const store = new MetaProgressionStore(flakyStorage);

      // Step 1: Write failure buffers pendingMutations = [purchase_turret('ridgebreaker')]
      failAllWrites = true;
      expect(store.purchaseTurret('ridgebreaker').ok).toBe(true);
      expect(store.getLastSaveResult().ok).toBe(false);
      expect(store.getLastSaveResult().primarySaved).toBe(false);
      expect(store.getLastSaveResult().backupSaved).toBe(false);

      // Step 2: Corrupt primary + matching .bak drains pendingMutations via recovered_from_backup
      failAllWrites = false;
      backing.setItem(META_SAVE_KEY, '{corrupt');
      backing.setItem(META_SAVE_BACKUP_KEY, purchasedV2Raw);
      setCalls = 0;
      expect(store.syncFromStorage()).toBe(false);
      expect(setCalls).toBe(0);
      expect(store.getLastSaveResult().ok).toBe(false);
      expect(store.getLastSaveResult().primarySaved).toBe(false);
      expect(store.retryBackupMirror()).toBe(false);

      // Step 3: External primary-only 'ok' write while .bak is stale or missing
      backing.setItem(META_SAVE_KEY, purchasedV2Raw);
      if (backupMode === 'stale') {
        backing.setItem(META_SAVE_BACKUP_KEY, staleBakRaw);
      } else {
        backing.removeItem(META_SAVE_BACKUP_KEY);
      }
      setCalls = 0;
      const revBefore = store.getRevision();
      expect(store.syncFromStorage()).toBe(false);
      expect(setCalls).toBe(0);
      expect(store.getLastSaveResult().ok).toBe(false);
      expect(store.getLastSaveResult().primarySaved).toBe(true);
      expect(store.getLastSaveResult().backupSaved).toBe(false);
      expect(store.getRevision()).toBe(revBefore + 1);

      // Step 4: retryBackupMirror() heals .bak cleanly instead of wedging permanently
      setCalls = 0;
      expect(
        store.retryBackupMirror(),
        `Wave-28A (${backupMode} .bak): retryBackupMirror() must succeed`,
      ).toBe(true);
      expect(setCalls).toBe(1);
      expect(store.getLastSaveResult()).toEqual({ ok: true });
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(purchasedV2Raw);

      // Subsequent retryBackupMirror() is a clean 0-write no-op
      setCalls = 0;
      expect(store.retryBackupMirror()).toBe(false);
      expect(setCalls).toBe(0);
    }
  });
});

// ============================================================================
// Guardian 12: R114-2 Browser-Harness Defeat-Frame Boss & DeathContext Integrity
//              (A: 60Hz Same-Tick Boss Kill + Last Escort Breach / Overheat
//               Self-Burn with t.ashers=[]; B: Bar-Only Encounter Unseen Boss ID)
// ============================================================================
describe('Regression Guardian 12: R114-2 Browser-Harness defeat-frame Boss & deathContext integrity', () => {
  function makeR114ResetBossPresentation(): TelemetrySnapshot['boss'] {
    return {
      warningActive: false,
      barVisible: false,
      displayName: '执潮者',
      formIndex: 0,
      formLabel: '',
      hpRatio: 0,
      visualRadius: 0,
      fullyInFrame: false,
      scrapCount: 0,
      deathFxActive: false,
    };
  }

  function makeR114AsherSnapshot(
    overrides: Partial<TelemetryAsherSnapshot> & Pick<TelemetryAsherSnapshot, 'id' | 'kind'>,
  ): TelemetryAsherSnapshot {
    return {
      name: overrides.kind,
      isBoss: false,
      formIndex: 0,
      x: overrides.simX ?? TURRET_X,
      y: overrides.simY ?? 600,
      simX: TURRET_X,
      simY: 600,
      radius: 18,
      hp: 100,
      maxHp: 100,
      shield: 0,
      telegraphKind: null,
      flashing: false,
      ...overrides,
    };
  }

  function makeR114TelemetrySnapshot(
    overrides: Partial<TelemetrySnapshot> = {},
  ): TelemetrySnapshot {
    const ashers = overrides.ashers ?? [];
    return {
      seed: 20261220,
      tick: 100,
      tide: 15,
      devStartTide: 15,
      phase: 'combat',
      hp: 40,
      maxHp: 100,
      activeDraftKind: null,
      kills: 0,
      hitstopMs: 0,
      renderAlpha: 1,
      audioMuted: true,
      projectilesCount: 0,
      damageNumbers: [],
      pendingDamageNumbers: 0,
      damageOverlaps: 0,
      upgradeChoices: [],
      appliedUpgrades: [],
      turret: {
        id: 'ashrain',
        heat: 20,
        maxHeat: 100,
        overheated: false,
        throttleTier: 1,
        throttleLabel: '一档',
        inRedlineZone: false,
        redlineDamageBonus: 0,
        shotsFired: 10,
      },
      horde: {
        activeCount: ashers.length,
        reserveCount: 0,
        horizonPressure: 0.2,
        swarmLodCount: 0,
        eliteCount: 0,
        lastKillClusterTier: null,
        lastKillClusterCount: 0,
        lastAggregatedHits: 0,
        lastAggregatedSpawns: 0,
      },
      boss: makeR114ResetBossPresentation(),
      ashers,
      viewport: {
        backingWidth: 540,
        backingHeight: 960,
        zoomX: 1,
        zoomY: 1,
        textResolution: 2,
      },
      meta: {
        ash: 100,
        totalAshEarned: 100,
        selectedTurretId: 'ashrain',
        unlockedTurretCount: 6,
        unlockedCardCount: 6,
        loadStatus: 'ok',
        armoryOpen: false,
        lastRunAshEarned: 100,
        settlementOpen: false,
        settlementRollMs: 0,
        settlementRollComplete: false,
      },
      ...overrides,
    };
  }

  function snapshotFromSimState(
    sim: SimState,
    startTide: number,
    settlementRollComplete: boolean,
  ): TelemetrySnapshot {
    const ashers: TelemetryAsherSnapshot[] = sim.ashers.map((a) => ({
      id: a.id,
      kind: a.kind,
      name: a.name,
      isBoss: a.isBoss,
      formIndex: a.formIndex,
      x: a.x,
      y: a.y,
      simX: a.x,
      simY: a.y,
      radius: a.radius,
      hp: a.hp,
      maxHp: a.maxHp,
      shield: a.shield,
      telegraphKind: a.telegraphKind ?? null,
      flashing: a.hitFlashMs > 0,
    }));
    const liveBoss = sim.ashers.find((a) => a.isBoss && a.hp > 0) ?? null;
    const isDefeat = sim.phase === 'defeat';
    return makeR114TelemetrySnapshot({
      seed: sim.seed,
      tick: sim.tick,
      tide: sim.tide,
      devStartTide: startTide,
      phase: sim.phase,
      hp: sim.hp,
      maxHp: sim.maxHp,
      kills: sim.kills,
      appliedUpgrades: sim.appliedUpgrades.slice(),
      ashers,
      horde: {
        activeCount: sim.ashers.length,
        reserveCount: sim.tideState.pendingSpawns.length,
        horizonPressure: 0.2,
        swarmLodCount: 0,
        eliteCount: 0,
        lastKillClusterTier: null,
        lastKillClusterCount: 0,
        lastAggregatedHits: 0,
        lastAggregatedSpawns: 0,
      },
      turret: {
        id: sim.turret.spec.id,
        shotsFired: sim.turret.shotsFired,
        heat: sim.turret.heat,
        maxHeat: sim.turret.spec.maxHeat,
        overheated: sim.turret.overheated,
        throttleTier: sim.turret.throttleTier,
        throttleLabel: sim.turret.throttleLabel,
        inRedlineZone: sim.turret.inRedlineZone,
        redlineDamageBonus: sim.turret.redlineDamageBonus,
        ventBarrierHp: sim.cardMods.ventBarrierHp,
      },
      // Real AshtideScene runs bossPresentation.reset() & resetBossDeathFxState(true) on defeat
      boss:
        !isDefeat && liveBoss !== null
          ? {
              warningActive: false,
              barVisible: true,
              displayName: liveBoss.name,
              formIndex: Math.max(1, liveBoss.formIndex),
              formLabel: `${Math.max(1, liveBoss.formIndex)}阶`,
              hpRatio: liveBoss.maxHp > 0 ? Math.max(0, liveBoss.hp / liveBoss.maxHp) : 0,
              visualRadius: liveBoss.radius,
              fullyInFrame: true,
              scrapCount: 0,
              deathFxActive: false,
            }
          : makeR114ResetBossPresentation(),
      meta: {
        ash: 100,
        totalAshEarned: 100,
        selectedTurretId: sim.turret.spec.id,
        unlockedTurretCount: 6,
        unlockedCardCount: 6,
        loadStatus: 'ok',
        armoryOpen: false,
        lastRunAshEarned: 100,
        settlementOpen: isDefeat,
        settlementRollMs: settlementRollComplete ? 900 : 0,
        settlementRollComplete,
      },
    });
  }

  function createR114HarnessSandbox(configOverrides: Partial<BrowserHarnessConfig> = {}) {
    const turretId = configOverrides.turretId ?? 'ashrain';
    const metaSeed = buildPlaytestMetaStoragePayload(turretId);
    const script = buildBrowserHarnessScript({
      mode: configOverrides.mode ?? 'normal',
      turretId,
      policy: configOverrides.policy ?? 'tactical',
      maxFrames: configOverrides.maxFrames ?? 100,
      warmupFrames: configOverrides.warmupFrames ?? 0,
      ticksPerFrame: configOverrides.ticksPerFrame ?? 1,
      screenshotsEnabled: configOverrides.screenshotsEnabled ?? false,
      mobile: configOverrides.mobile === true,
      metaSeed,
    });

    let wallMs = 500;
    let currentTelemetry: TelemetrySnapshot = makeR114TelemetrySnapshot();
    const notifications: Array<Record<string, unknown>> = [];
    const nativeRafQueue = new Map<number, () => void>();
    let nextNativeRafId = 1;

    class FakeMouseEvent {
      public readonly type: string;
      public readonly button: number;
      public readonly buttons: number;
      public constructor(type: string, init?: { button?: number; buttons?: number }) {
        this.type = type;
        this.button = init?.button ?? 0;
        this.buttons = init?.buttons ?? 0;
      }
    }
    class FakeKeyboardEvent {
      public readonly type: string;
      public readonly key: string;
      public readonly code: string;
      public constructor(type: string, init?: { key?: string; code?: string }) {
        this.type = type;
        this.key = init?.key ?? '';
        this.code = init?.code ?? '';
      }
    }
    class FakeHTMLCanvasElement {
      public isConnected = true;
      public parentElement: { readonly id: string } | null = { id: 'app' };
      public getContext(type: string): unknown {
        if (type === 'webgl2' || type === 'webgl') {
          return {
            VENDOR: 0x1f00,
            RENDERER: 0x1f01,
            getExtension: () => null,
            getParameter: () => 'R114GL',
          };
        }
        return null;
      }
      public getBoundingClientRect(): { left: number; top: number; width: number; height: number } {
        return { left: 100, top: 0, width: 540, height: 960 };
      }
      public dispatchEvent(): boolean {
        return true;
      }
    }
    class FakePerformanceObserver {
      public observe(): void {
        // no-op
      }
      public takeRecords(): readonly unknown[] {
        return [];
      }
    }
    class FakeResizeObserver {
      public observe(): void {
        // no-op
      }
      public disconnect(): void {
        // no-op
      }
    }

    const canvas = new FakeHTMLCanvasElement();
    const storage = createMemoryStorage();
    interface R114Window {
      location: { protocol: string };
      localStorage: StorageLike;
      crossOriginIsolated: boolean;
      performance: { now: () => number; memory: { usedJSHeapSize: number } };
      requestAnimationFrame: (cb: (now: number) => void) => number;
      cancelAnimationFrame: (id: number) => void;
      addEventListener: () => void;
      dispatchEvent: () => boolean;
      __playtestNotify: (raw: string) => void;
      __ashtideTelemetry?: () => TelemetrySnapshot;
      __playtestResume?: () => void;
      __playtestGetResult?: () => HarnessResultPayload;
    }

    const fakeWindow: R114Window = {
      location: { protocol: 'http:' },
      localStorage: storage,
      crossOriginIsolated: true,
      performance: {
        now: () => {
          wallMs += 0.005;
          return wallMs;
        },
        memory: { usedJSHeapSize: 40 * 1024 * 1024 },
      },
      requestAnimationFrame: (cb: (now: number) => void): number => {
        const id = nextNativeRafId;
        nextNativeRafId += 1;
        nativeRafQueue.set(id, () => cb(wallMs));
        return id;
      },
      cancelAnimationFrame: (id: number): void => {
        nativeRafQueue.delete(id);
      },
      addEventListener: (): void => {
        // no-op
      },
      dispatchEvent: (): boolean => true,
      __playtestNotify: (raw: string): void => {
        notifications.push(JSON.parse(raw) as Record<string, unknown>);
      },
    };

    const fakeDocument = {
      querySelector: (sel: string): FakeHTMLCanvasElement | null =>
        sel === '#app canvas' || sel === 'canvas' ? canvas : null,
      dispatchEvent: (): boolean => true,
    };

    const runner = new Function(
      'window',
      'document',
      'HTMLCanvasElement',
      'MouseEvent',
      'KeyboardEvent',
      'PerformanceObserver',
      'ResizeObserver',
      script,
    ) as (
      w: R114Window,
      d: typeof fakeDocument,
      h: typeof FakeHTMLCanvasElement,
      m: typeof FakeMouseEvent,
      k: typeof FakeKeyboardEvent,
      p: typeof FakePerformanceObserver,
      r: typeof FakeResizeObserver,
    ) => void;
    runner(
      fakeWindow,
      fakeDocument,
      FakeHTMLCanvasElement,
      FakeMouseEvent,
      FakeKeyboardEvent,
      FakePerformanceObserver,
      FakeResizeObserver,
    );
    canvas.getContext('webgl2');
    fakeWindow.__ashtideTelemetry = (): TelemetrySnapshot => currentTelemetry;

    return {
      notifications,
      setTelemetry: (next: TelemetrySnapshot): void => {
        currentTelemetry = next;
      },
      advanceWallMs: (deltaMs: number): void => {
        wallMs += deltaMs;
      },
      registerGameRaf: (cb: (ts: number) => void): number =>
        fakeWindow.requestAnimationFrame(cb),
      pumpOneNativeRaf: (): boolean => {
        const first = nativeRafQueue.entries().next();
        if (first.done) return false;
        const [id, cb] = first.value;
        nativeRafQueue.delete(id);
        wallMs += 16.67;
        cb();
        return true;
      },
      resumeFromPause: (): void => {
        fakeWindow.__playtestResume?.();
      },
      getResult: (): HarnessResultPayload => {
        if (!fakeWindow.__playtestGetResult) {
          throw new Error('Harness __playtestGetResult not mounted');
        }
        return fakeWindow.__playtestGetResult();
      },
    };
  }

  function buildR114RunReport(
    res: HarnessResultPayload,
    startTide: number,
    ticksPerFrame = 1,
  ): PlaytestRunReport {
    const measuredFrames = res.measuredFrames;
    const combatFrames = res.combatFrames;
    const wallDurationMs = measuredFrames > 0 ? Math.max(1, res.wallDurationMs) : 0;
    const combatWallDurationMs =
      measuredFrames > 0 && combatFrames > 0 ? Math.max(1, res.combatWallDurationMs) : 0;
    const rafDtStats = computePercentiles(res.rafDtMs);
    const frameWorkStats = computePercentiles(res.frameWorkMs);
    const combatRafStats = computePercentiles(res.combatRafDtMs);
    const combatFrameWorkStats = computePercentiles(res.combatFrameWorkMs);
    const simActiveCombatFrameWorkStats = computePercentiles(res.simActiveCombatFrameWorkMs);
    const effectiveFps =
      measuredFrames > 0 && wallDurationMs > 0
        ? Number(((measuredFrames * 1000) / wallDurationMs).toFixed(2))
        : 0;
    const combatEffectiveFps =
      combatFrames === 0 || measuredFrames === 0
        ? 0
        : combatRafStats.count > 0 && combatRafStats.avg > 0
          ? Number((1000 / combatRafStats.avg).toFixed(2))
          : combatWallDurationMs > 0
            ? Number(((combatFrames * 1000) / combatWallDurationMs).toFixed(2))
            : 0;
    const perfByTide: Record<
      string,
      {
        readonly combatFrames: number;
        readonly frameWorkMs: ReturnType<typeof computePercentiles>;
        readonly simActiveCombatFrames: number;
        readonly simActiveFrameWorkMs: ReturnType<typeof computePercentiles>;
        readonly peakConcurrent: number;
      }
    > = {};
    for (const [k, vals] of Object.entries(res.combatFrameWorkByTide)) {
      const activeVals = res.simActiveCombatFrameWorkByTide[k] ?? [];
      perfByTide[k] = {
        combatFrames: vals.length,
        frameWorkMs: computePercentiles(vals),
        simActiveCombatFrames: activeVals.length,
        simActiveFrameWorkMs: computePercentiles(activeVals),
        peakConcurrent: res.peakConcurrentByTide[k] ?? 0,
      };
    }
    const startFrame = Math.min(res.warmupFrames, res.renderedFrames);
    const endFrame = Math.max(startFrame, res.renderedFrames);
    const effectiveFinalTide = Math.max(startTide, res.finalTide);
    const cdpHeapTimeline =
      endFrame > startFrame
        ? [
            { frame: startFrame, tide: startTide, usedMb: 40 },
            { frame: endFrame, tide: effectiveFinalTide, usedMb: 40 },
          ]
        : [{ frame: startFrame, tide: effectiveFinalTide, usedMb: 40 }];
    const hasPerfHeap = res.heapTimeline.length > 0 && res.heapSamplesMb.length > 0;
    const perfHeapSummary = computeHeapSummary(res.heapTimeline);
    const cdpHeapSummary = computeHeapSummary(cdpHeapTimeline);
    const gameplay: PlaytestRunReport['gameplay'] = {
      outcome: res.outcome,
      turretId: 'ashrain',
      simTurretId: res.simTurretId ?? 'ashrain',
      policy: 'tactical',
      requestedSeed: res.reportedSeed ?? 20261220,
      seed: res.reportedSeed ?? 20261220,
      requestedStartTide: startTide,
      startTide: res.reportedStartTide ?? startTide,
      finalTide: res.finalTide,
      finalTick: res.finalTick,
      renderedFrames: res.renderedFrames,
      warmupFrames: res.warmupFrames,
      measuredFrames: res.measuredFrames,
      kills: res.kills,
      finalHp: res.finalHp,
      maxHp: res.maxHp,
      lastRunAshEarned: res.lastRunAshEarned,
      overheatCount: res.overheatCount,
      throttleDownCount: res.throttleDownCount,
      throttleUpCount: res.throttleUpCount,
      observedThrottleChanges: res.observedThrottleChanges,
      combatFrames: res.combatFrames,
      redlineFrames: res.redlineFrames,
      redlineFrameRatio:
        res.combatFrames > 0 ? Number((res.redlineFrames / res.combatFrames).toFixed(4)) : 0,
      overheatedFrames: res.overheatedFrames,
      overheatedFrameRatio:
        res.combatFrames > 0 ? Number((res.overheatedFrames / res.combatFrames).toFixed(4)) : 0,
      throttleTierFrames: res.throttleTierFrames,
      upgradesPickedCount: res.upgradesPicked.length,
      upgradesPicked: res.upgradesPicked,
      appliedUpgrades: res.appliedUpgrades,
      preAppliedUpgrades: res.preAppliedUpgrades,
      seenAshlingKinds: res.seenAshlingKinds,
      offeredCardIds: res.offeredCardIds,
      unrecognizedAshlingKinds: res.unrecognizedAshlingKinds,
      unrecognizedOfferedCardIds: res.unrecognizedOfferedCardIds,
      peakConcurrentByTide: res.peakConcurrentByTide,
      tideTimeline: res.tideTimeline,
      bossEncountered: res.bossEncountered,
      bossDisplayName: res.bossDisplayName,
      bossEncounters: res.bossEncounters,
      deathContext: res.deathContext,
      damageOverlapsPeak: res.damageOverlapsPeak,
      consoleErrorCount: 0,
      metaLoadStatus: res.metaLoadStatus,
      selectedTurretConfirmed: res.selectedTurretConfirmed,
      unlockedCardCount: res.unlockedCardCount,
    };
    return {
      schemaVersion: 1,
      timestampIso: '2026-12-20T21:00:00.000Z',
      url: `http://127.0.0.1:16786/?playtest=1&seed=${gameplay.requestedSeed}&tide=${startTide}&turret=ashrain`,
      mode: 'normal',
      policy: 'tactical',
      noHitstop: false,
      ticksPerFrame,
      environment: {
        gitCommit: '0000000000000000000000000000000000000000',
        gitDirty: false,
        gameTreeHash: '0000000000000000000000000000000000000000',
        gameDirty: false,
        qaHarnessTreeHash: '0000000000000000000000000000000000000000',
        qaHarnessDirty: false,
        phaserMode: 'slim',
        phaserSlimHash: '0123456789abcdef',
        viteReusePath: 'preexisting',
        unlockAllCards: true,
        startTide,
        screenshotsEnabled: false,
        pace: 'uncapped',
        policy: 'tactical',
        policyVersion: 'test',
        chromeFlags: ['--headless=new'],
        chromeVersion: 'Chrome/130.0.0.0',
        rendererType: res.rendererType,
        webglVendor: res.webglVendor,
        webglRenderer: res.webglRenderer,
        viewport: {
          width: 540,
          height: 960,
          dpr: 1,
          backingWidth: res.viewportBackingWidth,
          backingHeight: res.viewportBackingHeight,
          textResolution: res.textResolution,
        },
        crossOriginIsolated: res.crossOriginIsolated,
        timerResolutionMs: res.timerResolutionMs,
        nodeVersion: process.version,
        platform: process.platform,
      },
      gameplay,
      difficultyGate: evaluateDifficultyGate(gameplay, 'normal'),
      performance: {
        wallDurationMs,
        combatWallDurationMs,
        screenshotPauseMs: res.screenshotPauseMs,
        warmupFrames: res.warmupFrames,
        measuredFrames: res.measuredFrames,
        hitstopFrozenFrames: res.hitstopFrozenFrames,
        hitstopFrozenFrameRatio: 0,
        effectiveFps,
        combatEffectiveFps,
        rafDtMs: rafDtStats,
        frameWorkMs: frameWorkStats,
        combatRafDtMs: combatRafStats,
        combatFrameWorkMs: combatFrameWorkStats,
        simActiveCombatFrameWorkMs: simActiveCombatFrameWorkStats,
        perfByTide,
        longTaskCount: 0,
        maxLongTaskMs: 0,
        bootLongTaskCount: 0,
        bootMaxLongTaskMs: 0,
        combatLongTaskCount: 0,
        combatMaxLongTaskMs: 0,
        combatLongTasks: [],
        heapSamplesMb: res.heapSamplesMb,
        heapTimeline: res.heapTimeline,
        heapPeakMb: hasPerfHeap ? perfHeapSummary.peakMb : cdpHeapSummary.peakMb,
        cdpJsHeapUsedMb: 40,
        cdpJsHeapTotalMb: 60,
        cdpPostGcStartMb: 40,
        cdpPostGcStartFrame: startFrame,
        cdpPostGcEndMb: 40,
        cdpPostGcEndFrame: endFrame,
        cdpRetainedDeltaMb: 0,
        cdpHeapTimeline,
        heapSummarySource: hasPerfHeap ? 'performance_memory' : 'cdp_timeline',
        heapSummary: hasPerfHeap ? perfHeapSummary : cdpHeapSummary,
        cdpHeapSummary,
      },
      screenshots: [],
      consoleErrors: [],
    };
  }

  function driveR114Sandbox(
    makeFrame: (step: number) => TelemetrySnapshot,
    startTide: number,
    label: string,
    ticksPerFrame = 1,
  ): {
    readonly res: HarnessResultPayload;
    readonly report: PlaytestRunReport;
    readonly bossIssues: readonly string[];
    readonly provenanceIssues: readonly string[];
  } {
    const box = createR114HarnessSandbox({
      mode: 'normal',
      turretId: 'ashrain',
      policy: 'tactical',
      maxFrames: 60,
      warmupFrames: 0,
      ticksPerFrame,
      screenshotsEnabled: false,
    });
    let step = 0;
    box.setTelemetry(makeFrame(0));
    const loop = (): void => {
      step += 1;
      box.advanceWallMs(2);
      box.setTelemetry(makeFrame(step));
      box.registerGameRaf(loop);
    };
    box.registerGameRaf(loop);
    let cursor = 0;
    for (let i = 0; i < 40; i += 1) {
      if (!box.pumpOneNativeRaf()) break;
      while (cursor < box.notifications.length) {
        const n = box.notifications[cursor]!;
        cursor += 1;
        if (n['type'] === 'warmup-complete' || n['type'] === 'end-phase-enter') {
          box.resumeFromPause();
        }
      }
      if (box.notifications.some((n) => n['type'] === 'done')) break;
    }
    const res = box.getResult();
    const report = buildR114RunReport(res, startTide, ticksPerFrame);
    const bossIssues = validateBossAndDeathContextIntegrity(report, label, {
      requireDeathContextOnDefeat: true,
    });
    const provenanceIssues = validateCoreSingleRunProvenance(report, label);
    return { res, report, bossIssues, provenanceIssues };
  }

  it('[R114-2 Case A1] real 60Hz stepSim same-tick Boss kill + last escort breach (t.ashers=[]) closes bossEncounter without resurrecting dead Boss', () => {
    const startTide = 15;
    const sim = createSimState(20261261, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID['ashrain']),
      maxHp: 100,
      totalTides: 20,
      enableUpgrades: false,
      tideProvider: createQuietTideProvider(),
    });
    beginTide(sim, startTide, [], createQuietTideProvider());
    sim.hp = 8;

    const bossSpec = makeTidebringerSpec(TIDEBRINGER_BY_ID['tidebringer-breachfang'], startTide);
    const boss = spawnAsherFromSpec(sim, bossSpec, TURRET_X, [], 760);
    boss.entranceComplete = true;
    boss.phaseTransitionTicks = 0;
    boss.formIndex = 3;
    boss.shield = 0;
    boss.hp = 1;
    boss.speed = 0;
    boss.vy = 0;

    // Position last escort so it crosses DEFENSE_LINE_Y on the exact same tick a turret projectile kills the Boss
    const escort = spawnAsherFromSpec(
      sim,
      makeTargetSpec({
        id: 'cinder-dart',
        name: '余烬飞镖',
        maxHp: 60,
        speed: 600,
        contactDamage: 20,
      }),
      TURRET_X + 120,
      [],
      DEFENSE_LINE_Y - 14,
    );
    expect(escort.hp).toBe(60);

    const frames: TelemetrySnapshot[] = [snapshotFromSimState(sim, startTide, false)];
    let sawSameTickBossKillAndDefeat = false;
    let defeatTick = -1;
    for (let tickIdx = 0; tickIdx < 20; tickIdx += 1) {
      // Hold fire off on tick 0 so the harness records a live measured combat frame with [Boss, Escort],
      // then fire directly at the 1-HP Boss on tick 1 as the escort breaches on the same tick.
      const isLethalTick = tickIdx >= 1;
      if (isLethalTick) {
        escort.y = DEFENSE_LINE_Y - 2;
        boss.y = DEFENSE_LINE_Y - 10;
        sim.turret.fireCooldown = 0;
      }
      const evs = stepSim(sim, {
        aimX: TURRET_X,
        aimY: boss.y,
        holdFire: isLethalTick,
        throttleTier: 1 as ThrottleTier,
      });
      const killedBoss = evs.some((e) => e.type === 'kill' && e.isBoss);
      const endedDefeat = evs.some((e) => e.type === 'run_end' && e.outcome === 'defeat');
      if (killedBoss && endedDefeat) {
        sawSameTickBossKillAndDefeat = true;
        defeatTick = sim.tick;
      }
      frames.push(snapshotFromSimState(sim, startTide, false));
      if (sim.phase === 'defeat') {
        break;
      }
    }

    expect(
      sawSameTickBossKillAndDefeat,
      '60Hz stepSim must trigger Boss kill + final escort breach defeat on the exact same tick',
    ).toBe(true);
    expect(sim.phase).toBe('defeat');
    expect(sim.hp).toBe(0);
    expect(sim.ashers).toHaveLength(0);
    expect(sim.kills).toBe(1);

    const defeatIdx = frames.length - 1;
    const { res, bossIssues, provenanceIssues } = driveR114Sandbox(
      (s) => {
        if (s < frames.length) {
          return frames[s]!;
        }
        return snapshotFromSimState(sim, startTide, s >= defeatIdx + 2);
      },
      startTide,
      'r114-2-case-a1-sim',
    );

    expect(res.outcome).toBe('defeat');
    expect(res.kills).toBe(1);
    expect(res.deathContext).not.toBeNull();
    expect(res.deathContext?.bossAlive).toBe(false);
    expect(res.deathContext?.bossDisplayName).toBeNull();
    expect(res.deathContext?.bossFormIndex).toBe(0);
    expect(res.deathContext?.bossHpRatio).toBeNull();
    expect(res.deathContext?.activeAsherCount).toBe(0);
    expect(res.deathContext?.activeByKind).toEqual({});
    expect(res.bossEncounters).toHaveLength(1);
    expect(res.bossEncounters[0]).toMatchObject({
      tide: startTide,
      defeated: true,
      defeatedTick: defeatTick,
      minHpRatio: 0,
    });
    expect(bossIssues, '[R114-2 Case A1] validateBossAndDeathContextIntegrity must return []').toEqual([]);
    expect(provenanceIssues, '[R114-2 Case A1] validateCoreSingleRunProvenance must return []').toEqual([]);
  });

  it('[R114-2 Case A2] real 60Hz stepSim same-tick Boss kill + overheat self-burn defeat (t.ashers=[]) closes bossEncounter without resurrecting dead Boss', () => {
    const startTide = 15;
    const sim = createSimState(20261262, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID['ashrain']),
      maxHp: 100,
      totalTides: 20,
      enableUpgrades: false,
      tideProvider: createQuietTideProvider(),
    });
    beginTide(sim, startTide, [], createQuietTideProvider());
    expect(applyUpgradeCard(sim, 'survival-emergency-purge-shield')).toBe(true);
    sim.hp = 4;

    const bossSpec = makeTidebringerSpec(TIDEBRINGER_BY_ID['tidebringer-breachfang'], startTide);
    const boss = spawnAsherFromSpec(sim, bossSpec, TURRET_X, [], 700);
    boss.entranceComplete = true;
    boss.phaseTransitionTicks = 0;
    boss.formIndex = 3;
    boss.shield = 0;
    boss.hp = 1;
    boss.speed = 0;
    boss.vy = 0;

    // Step 0: measured combat frame with living Boss (no burn zone yet)
    const frames: TelemetrySnapshot[] = [snapshotFromSimState(sim, startTide, false)];
    stepSim(sim, { aimX: TURRET_X, aimY: 700, holdFire: false, throttleTier: 1 as ThrottleTier });
    frames.push(snapshotFromSimState(sim, startTide, false));

    // Lethal tick: burn zone kills the 1-HP Boss in stepBurnZones while turret shot pushes heat to overheat
    // self-burn (5 true dmg >= 4 hp) in stepTurret on the EXACT same 60Hz tick!
    sim.burnZones.push({
      id: 99001,
      x: boss.x,
      y: boss.y,
      radius: 40,
      dps: 240,
      remainingTicks: 120,
      maxTicks: 120,
    });
    sim.turret.heat = sim.turret.spec.maxHeat - 0.5;
    sim.turret.fireCooldown = 0;
    const evs = stepSim(sim, {
      aimX: TURRET_X,
      aimY: boss.y,
      holdFire: true,
      throttleTier: 1 as ThrottleTier,
    });
    expect(evs.some((e) => e.type === 'kill' && e.isBoss)).toBe(true);
    expect(evs.some((e) => e.type === 'overheat' && e.entered)).toBe(true);
    expect(evs.some((e) => e.type === 'run_end' && e.outcome === 'defeat')).toBe(true);
    expect(sim.phase).toBe('defeat');
    expect(sim.hp).toBe(0);
    expect(sim.turret.overheated).toBe(true);
    expect(sim.ashers).toHaveLength(0);
    expect(sim.kills).toBe(1);
    const defeatTick = sim.tick;
    frames.push(snapshotFromSimState(sim, startTide, false));

    const defeatIdx = frames.length - 1;
    const { res, bossIssues, provenanceIssues } = driveR114Sandbox(
      (s) => {
        if (s < frames.length) {
          return frames[s]!;
        }
        return snapshotFromSimState(sim, startTide, s >= defeatIdx + 2);
      },
      startTide,
      'r114-2-case-a2-overheat',
    );

    expect(res.outcome).toBe('defeat');
    expect(res.deathContext?.bossAlive).toBe(false);
    expect(res.deathContext?.turretOverheated).toBe(true);
    expect(res.deathContext?.bossDisplayName).toBeNull();
    expect(res.deathContext?.bossHpRatio).toBeNull();
    expect(res.deathContext?.activeAsherCount).toBe(0);
    expect(res.bossEncounters).toHaveLength(1);
    expect(res.bossEncounters[0]).toMatchObject({
      tide: startTide,
      defeated: true,
      defeatedTick: defeatTick,
      minHpRatio: 0,
    });
    expect(bossIssues, '[R114-2 Case A2] validateBossAndDeathContextIntegrity must return []').toEqual([]);
    expect(provenanceIssues, '[R114-2 Case A2] validateCoreSingleRunProvenance must return []').toEqual([]);
  });

  it('[R114-2 / H3A-R1-1 / H3A-R1-2 Case A3] closes Boss on real 60Hz multi-escort same-tick/Aegis/tpf=2 breaches while guarding zero-kill resets and dual-Boss partial kills', () => {
    const startTide = 15;

    // (1) Real 60Hz stepSim: sim.hp=12, same-tick Boss kill + 2 cinder-dart breaches (8+8 dmg, t.ashers=[], killDelta=1)
    {
      const sim = createSimState(20261263, {
        ...turretDefToCreateSimOptions(TURRET_BY_ID['ashrain']),
        maxHp: 100,
        totalTides: 20,
        enableUpgrades: false,
        tideProvider: createQuietTideProvider(),
      });
      beginTide(sim, startTide, [], createQuietTideProvider());
      sim.hp = 12;

      const bossSpec = makeTidebringerSpec(TIDEBRINGER_BY_ID['tidebringer-breachfang'], startTide);
      const boss = spawnAsherFromSpec(sim, bossSpec, TURRET_X, [], 760);
      boss.entranceComplete = true;
      boss.phaseTransitionTicks = 0;
      boss.formIndex = 3;
      boss.shield = 0;
      boss.hp = 1;
      boss.speed = 0;
      boss.vy = 0;

      const escortSpec = makeTargetSpec({
        id: 'cinder-dart',
        name: '余烬飞镖',
        maxHp: 60,
        speed: 600,
        contactDamage: 8,
      });
      const escort1 = spawnAsherFromSpec(sim, escortSpec, TURRET_X - 110, [], DEFENSE_LINE_Y - 14);
      const escort2 = spawnAsherFromSpec(sim, escortSpec, TURRET_X + 110, [], DEFENSE_LINE_Y - 14);

      const frames: TelemetrySnapshot[] = [snapshotFromSimState(sim, startTide, false)];
      let sawSameTickBossKillAndDefeat = false;
      let defeatTick = -1;
      for (let tickIdx = 0; tickIdx < 20; tickIdx += 1) {
        const isLethalTick = tickIdx >= 1;
        if (isLethalTick) {
          escort1.y = DEFENSE_LINE_Y - 2;
          escort2.y = DEFENSE_LINE_Y - 2;
          boss.y = DEFENSE_LINE_Y - 10;
          sim.turret.fireCooldown = 0;
        }
        const evs = stepSim(sim, {
          aimX: TURRET_X,
          aimY: boss.y,
          holdFire: isLethalTick,
          throttleTier: 1 as ThrottleTier,
        });
        if (
          evs.some((e) => e.type === 'kill' && e.isBoss) &&
          evs.some((e) => e.type === 'run_end' && e.outcome === 'defeat')
        ) {
          sawSameTickBossKillAndDefeat = true;
          defeatTick = sim.tick;
        }
        frames.push(snapshotFromSimState(sim, startTide, false));
        if (sim.phase === 'defeat') break;
      }

      expect(sawSameTickBossKillAndDefeat).toBe(true);
      expect(sim.phase).toBe('defeat');
      expect(sim.hp).toBe(0);
      expect(sim.ashers).toHaveLength(0);
      expect(sim.kills).toBe(1);

      const defeatIdx = frames.length - 1;
      const { res, bossIssues, provenanceIssues } = driveR114Sandbox(
        (s) => (s < frames.length ? frames[s]! : snapshotFromSimState(sim, startTide, s >= defeatIdx + 2)),
        startTide,
        'h3a-r1-a3-1-same-tick-2-escorts-hp12',
      );
      expect(res.outcome).toBe('defeat');
      expect(res.deathContext?.bossAlive).toBe(false);
      expect(res.deathContext?.bossDisplayName).toBeNull();
      expect(res.deathContext?.bossHpRatio).toBeNull();
      expect(res.deathContext?.activeAsherCount).toBe(0);
      expect(res.deathContext?.activeByKind).toEqual({});
      expect(res.bossEncounters).toHaveLength(1);
      expect(res.bossEncounters[0]).toMatchObject({
        tide: startTide,
        defeated: true,
        defeatedTick: defeatTick,
        minHpRatio: 0,
      });
      expect(bossIssues).toEqual([]);
      expect(provenanceIssues).toEqual([]);
    }

    // (2) Real 60Hz stepSim: sim.hp=1, aegisReady=true, same-tick Boss kill + 2 escort breaches
    //     (first blocked by Aegis plate and cleared without incrementing kills, second lethal -> t.ashers=[], killDelta=1)
    {
      const sim = createSimState(20261264, {
        ...turretDefToCreateSimOptions(TURRET_BY_ID['ashrain']),
        maxHp: 100,
        totalTides: 20,
        enableUpgrades: false,
        tideProvider: createQuietTideProvider(),
      });
      beginTide(sim, startTide, [], createQuietTideProvider());
      expect(applyUpgradeCard(sim, 'survival-ablative-plates')).toBe(true);
      expect(sim.cardMods.aegisReady).toBe(true);
      sim.hp = 1;

      const bossSpec = makeTidebringerSpec(TIDEBRINGER_BY_ID['tidebringer-breachfang'], startTide);
      const boss = spawnAsherFromSpec(sim, bossSpec, TURRET_X, [], 760);
      boss.entranceComplete = true;
      boss.phaseTransitionTicks = 0;
      boss.formIndex = 3;
      boss.shield = 0;
      boss.hp = 1;
      boss.speed = 0;
      boss.vy = 0;

      const escortSpec = makeTargetSpec({
        id: 'cinder-dart',
        name: '余烬飞镖',
        maxHp: 60,
        speed: 600,
        contactDamage: 8,
      });
      const escort1 = spawnAsherFromSpec(sim, escortSpec, TURRET_X - 110, [], DEFENSE_LINE_Y - 14);
      const escort2 = spawnAsherFromSpec(sim, escortSpec, TURRET_X + 110, [], DEFENSE_LINE_Y - 14);

      const frames: TelemetrySnapshot[] = [snapshotFromSimState(sim, startTide, false)];
      let sawSameTickBossKillAndAegisBreakDefeat = false;
      let defeatTick = -1;
      for (let tickIdx = 0; tickIdx < 20; tickIdx += 1) {
        const isLethalTick = tickIdx >= 1;
        if (isLethalTick) {
          escort1.y = DEFENSE_LINE_Y - 2;
          escort2.y = DEFENSE_LINE_Y - 2;
          boss.y = DEFENSE_LINE_Y - 10;
          sim.turret.fireCooldown = 0;
        }
        const evs = stepSim(sim, {
          aimX: TURRET_X,
          aimY: boss.y,
          holdFire: isLethalTick,
          throttleTier: 1 as ThrottleTier,
        });
        if (
          evs.some((e) => e.type === 'kill' && e.isBoss) &&
          evs.some((e) => e.type === 'run_end' && e.outcome === 'defeat')
        ) {
          sawSameTickBossKillAndAegisBreakDefeat = true;
          defeatTick = sim.tick;
        }
        frames.push(snapshotFromSimState(sim, startTide, false));
        if (sim.phase === 'defeat') break;
      }

      expect(sawSameTickBossKillAndAegisBreakDefeat).toBe(true);
      expect(sim.cardMods.aegisReady).toBe(false);
      expect(sim.phase).toBe('defeat');
      expect(sim.hp).toBe(0);
      expect(sim.ashers).toHaveLength(0);
      expect(sim.kills).toBe(1);

      const defeatIdx = frames.length - 1;
      const { res, bossIssues, provenanceIssues } = driveR114Sandbox(
        (s) => (s < frames.length ? frames[s]! : snapshotFromSimState(sim, startTide, s >= defeatIdx + 2)),
        startTide,
        'h3a-r1-a3-2-same-tick-aegis-2-escorts',
      );
      expect(res.outcome).toBe('defeat');
      expect(res.deathContext?.bossAlive).toBe(false);
      expect(res.deathContext?.bossDisplayName).toBeNull();
      expect(res.deathContext?.bossHpRatio).toBeNull();
      expect(res.deathContext?.activeAsherCount).toBe(0);
      expect(res.deathContext?.activeByKind).toEqual({});
      expect(res.bossEncounters).toHaveLength(1);
      expect(res.bossEncounters[0]).toMatchObject({
        tide: startTide,
        defeated: true,
        defeatedTick: defeatTick,
        minHpRatio: 0,
      });
      expect(bossIssues).toEqual([]);
      expect(provenanceIssues).toEqual([]);
    }

    // (3) Real 60Hz stepSim tpf=2: Tick 1 kills Boss + escort 1 breaches (hp 12->4),
    //     Tick 2 escort 2 breaches (hp 4->0, defeat) -> harness samples only pre-defeat [Boss,e1,e2] & Tick 2 []
    {
      const sim = createSimState(20261265, {
        ...turretDefToCreateSimOptions(TURRET_BY_ID['ashrain']),
        maxHp: 100,
        totalTides: 20,
        enableUpgrades: false,
        tideProvider: createQuietTideProvider(),
      });
      beginTide(sim, startTide, [], createQuietTideProvider());
      sim.hp = 12;

      const bossSpec = makeTidebringerSpec(TIDEBRINGER_BY_ID['tidebringer-breachfang'], startTide);
      const boss = spawnAsherFromSpec(sim, bossSpec, TURRET_X, [], 760);
      boss.entranceComplete = true;
      boss.phaseTransitionTicks = 0;
      boss.formIndex = 3;
      boss.shield = 0;
      boss.hp = 1;
      boss.speed = 0;
      boss.vy = 0;

      const escortSpec = makeTargetSpec({
        id: 'cinder-dart',
        name: '余烬飞镖',
        maxHp: 60,
        speed: 600,
        contactDamage: 8,
      });
      const escort1 = spawnAsherFromSpec(sim, escortSpec, TURRET_X - 110, [], DEFENSE_LINE_Y - 14);
      const escort2 = spawnAsherFromSpec(sim, escortSpec, TURRET_X + 110, [], DEFENSE_LINE_Y - 24);

      const sampledFrames: TelemetrySnapshot[] = [snapshotFromSimState(sim, startTide, false)];
      // Warm non-lethal combat frame so harness records [Boss, escort1, escort2]
      stepSim(sim, { aimX: TURRET_X, aimY: boss.y, holdFire: false, throttleTier: 1 as ThrottleTier });
      sampledFrames.push(snapshotFromSimState(sim, startTide, false));

      // tpf=2 Tick 1: Boss dies + escort1 breaches (hp 12 -> 4), escort2 stays just short of defense line
      boss.y = DEFENSE_LINE_Y - 10;
      escort1.y = DEFENSE_LINE_Y - 2;
      escort2.y = DEFENSE_LINE_Y - 18;
      sim.turret.fireCooldown = 0;
      const tick1Evs = stepSim(sim, {
        aimX: TURRET_X,
        aimY: boss.y,
        holdFire: true,
        throttleTier: 1 as ThrottleTier,
      });
      expect(tick1Evs.some((e) => e.type === 'kill' && e.isBoss)).toBe(true);
      expect(sim.phase).toBe('combat');
      expect(sim.hp).toBe(4);
      expect(sim.kills).toBe(1);
      expect(sim.ashers).toHaveLength(1);

      // tpf=2 Tick 2: escort2 breaches -> lethal defeat with sim.ashers=[] and kills still 1 (no frame sampled between Tick 1 & Tick 2)
      escort2.y = DEFENSE_LINE_Y - 2;
      const tick2Evs = stepSim(sim, {
        aimX: TURRET_X,
        aimY: boss.y,
        holdFire: false,
        throttleTier: 1 as ThrottleTier,
      });
      expect(tick2Evs.some((e) => e.type === 'run_end' && e.outcome === 'defeat')).toBe(true);
      expect(sim.phase).toBe('defeat');
      expect(sim.hp).toBe(0);
      expect(sim.ashers).toHaveLength(0);
      expect(sim.kills).toBe(1);
      const defeatTick = sim.tick;
      sampledFrames.push(snapshotFromSimState(sim, startTide, false));

      const defeatIdx = sampledFrames.length - 1;
      const { res, bossIssues, provenanceIssues } = driveR114Sandbox(
        (s) =>
          s < sampledFrames.length
            ? sampledFrames[s]!
            : snapshotFromSimState(sim, startTide, s >= defeatIdx + 2),
        startTide,
        'h3a-r1-a3-3-tpf2-cross-tick-2-escorts',
        2,
      );
      expect(res.outcome).toBe('defeat');
      expect(res.deathContext?.bossAlive).toBe(false);
      expect(res.deathContext?.bossDisplayName).toBeNull();
      expect(res.deathContext?.bossHpRatio).toBeNull();
      expect(res.deathContext?.activeAsherCount).toBe(0);
      expect(res.deathContext?.activeByKind).toEqual({});
      expect(res.bossEncounters).toHaveLength(1);
      expect(res.bossEncounters[0]).toMatchObject({
        tide: startTide,
        defeated: true,
        defeatedTick: defeatTick,
        minHpRatio: 0,
      });
      expect(bossIssues).toEqual([]);
      expect(provenanceIssues).toEqual([]);
    }

    // Synthetic guards (4) zero-kill reset & (5) dual-Boss partial vs full kill
    const liveBoss = makeR114AsherSnapshot({
      id: 114001,
      kind: 'tidebringer-breachfang',
      name: '蚀壁冲潮者',
      isBoss: true,
      formIndex: 2,
      simY: 780,
      hp: 300,
      maxHp: 1000,
    });
    const liveBoss2 = makeR114AsherSnapshot({
      id: 114004,
      kind: 'tidebringer-breachfang',
      name: '蚀壁冲潮者',
      isBoss: true,
      formIndex: 2,
      simY: 760,
      hp: 400,
      maxHp: 1000,
    });
    const escort1 = makeR114AsherSnapshot({
      id: 114002,
      kind: 'cinder-dart',
      simY: 810,
      hp: 30,
      maxHp: 30,
    });

    const runEmptyDefeatCase = (
      preAshers: readonly TelemetryAsherSnapshot[],
      preKills: number,
      defeatKills: number,
      label: string,
    ) =>
      driveR114Sandbox(
        (s) => {
          const isDefeat = s >= 3;
          return makeR114TelemetrySnapshot({
            tick: 200 + s * 2,
            tide: startTide,
            devStartTide: startTide,
            phase: isDefeat ? 'defeat' : 'combat',
            hp: isDefeat ? 0 : 12,
            kills: isDefeat ? defeatKills : preKills,
            ashers: isDefeat ? [] : preAshers,
            boss: isDefeat
              ? makeR114ResetBossPresentation()
              : {
                  warningActive: false,
                  barVisible: true,
                  displayName: '蚀壁冲潮者',
                  formIndex: 2,
                  formLabel: '二阶',
                  hpRatio: 0.3,
                  visualRadius: 44,
                  fullyInFrame: true,
                  scrapCount: 0,
                  deathFxActive: false,
                },
            meta: {
              ash: 100,
              totalAshEarned: 100,
              selectedTurretId: 'ashrain',
              unlockedTurretCount: 6,
              unlockedCardCount: 6,
              loadStatus: 'ok',
              armoryOpen: false,
              lastRunAshEarned: 100,
              settlementOpen: isDefeat,
              settlementRollMs: s >= 5 ? 900 : 0,
              settlementRollComplete: s >= 5,
            },
          });
        },
        startTide,
        label,
      );

    // (4) Reverse guard: killDelta === 0 with [Boss, escort1] MUST NOT falsely close living Boss
    {
      const { res, bossIssues, provenanceIssues } = runEmptyDefeatCase(
        [liveBoss, escort1],
        5,
        5,
        'h3a-r1-a3-4-zero-kill-guard',
      );
      expect(res.deathContext?.bossAlive).toBe(true);
      expect(res.deathContext?.bossHpRatio).toBeCloseTo(0.3, 4);
      expect(res.bossEncounters[0]?.defeated).toBe(false);
      expect(bossIssues).toEqual([]);
      expect(provenanceIssues).toEqual([]);
    }

    // (5a) Dual-Boss guard (prevBossCount=2): killDelta=1 (< 2) MUST NOT close Boss encounter
    {
      const { res, bossIssues, provenanceIssues } = runEmptyDefeatCase(
        [liveBoss, liveBoss2, escort1],
        5,
        6,
        'h3a-r1-a3-5a-dual-boss-partial-kill-guard',
      );
      expect(res.deathContext?.bossAlive).toBe(true);
      expect(res.deathContext?.bossHpRatio).toBeCloseTo(0.3, 4);
      expect(res.bossEncounters[0]?.defeated).toBe(false);
      expect(bossIssues).toEqual([]);
      expect(provenanceIssues).toEqual([]);
    }

    // (5b) Dual-Boss full kill (prevBossCount=2): killDelta=2 (>= 2) MUST close Boss encounter
    {
      const { res, bossIssues, provenanceIssues } = runEmptyDefeatCase(
        [liveBoss, liveBoss2, escort1],
        5,
        7,
        'h3a-r1-a3-5b-dual-boss-full-kill-close',
      );
      expect(res.deathContext?.bossAlive).toBe(false);
      expect(res.deathContext?.bossHpRatio).toBeNull();
      expect(res.deathContext?.activeAsherCount).toBe(0);
      expect(res.bossEncounters[0]).toMatchObject({
        tide: startTide,
        defeated: true,
        defeatedTick: 206,
        minHpRatio: 0,
      });
      expect(bossIssues).toEqual([]);
      expect(provenanceIssues).toEqual([]);
    }
  });

  it('[H3A-R1-3 / H3A-R2-1] prevents cross-tide and same-tide pre-Boss lastPreDefeatTelemetry contamination and keeps ATTACK A-4 / A-4b (boss_intro -> empty 0-kill defeat) 100% integrity-clean', () => {
    const tide14Escort = makeR114AsherSnapshot({
      id: 115001,
      kind: 'cinder-dart',
      simY: 790,
      hp: 30,
      maxHp: 30,
    });

    // (1) ATTACK A-4: Tide 14 combat stores lastPreDefeatTelemetry (no Boss, overheated=true, tier=3),
    //     Tide 15 boss_intro sets barVisible=true (creates undefeated Boss encounter without updating
    //     lastPreDefeatTelemetry), next frame enters defeat with t.ashers=[], barVisible=false, killDelta=0.
    //     Must NOT leak Tide 14 escort/turret state into deathContext, must NOT falsely close the undefeated
    //     Boss on 0 kills, and must pass validateBossAndDeathContextIntegrity + validateCoreSingleRunProvenance!
    {
      const { res, bossIssues, provenanceIssues } = driveR114Sandbox(
        (s) => {
          if (s <= 1) {
            return makeR114TelemetrySnapshot({
              tick: 1400 + s * 2,
              tide: 14,
              devStartTide: 14,
              phase: 'combat',
              hp: 40,
              kills: 10,
              ashers: [tide14Escort],
              turret: {
                id: 'ashrain',
                heat: 100,
                maxHeat: 100,
                overheated: true,
                throttleTier: 3,
                throttleLabel: '三档',
                inRedlineZone: false,
                redlineDamageBonus: 0,
                shotsFired: 50,
              },
              boss: makeR114ResetBossPresentation(),
            });
          }
          if (s === 2) {
            return makeR114TelemetrySnapshot({
              tick: 1500,
              tide: 15,
              devStartTide: 14,
              phase: 'boss_intro',
              hp: 40,
              kills: 10,
              ashers: [],
              turret: {
                id: 'ashrain',
                heat: 15,
                maxHeat: 100,
                overheated: false,
                throttleTier: 1,
                throttleLabel: '一档',
                inRedlineZone: false,
                redlineDamageBonus: 0,
                shotsFired: 50,
              },
              boss: {
                warningActive: false,
                barVisible: true,
                displayName: '蚀壁冲潮者',
                formIndex: 1,
                formLabel: '一阶',
                hpRatio: 1,
                visualRadius: 44,
                fullyInFrame: true,
                scrapCount: 0,
                deathFxActive: false,
              },
            });
          }
          return makeR114TelemetrySnapshot({
            tick: 1502 + (s - 3) * 2,
            tide: 15,
            devStartTide: 14,
            phase: 'defeat',
            hp: 0,
            kills: 10,
            ashers: [],
            turret: {
              id: 'ashrain',
              heat: 10,
              maxHeat: 100,
              overheated: false,
              throttleTier: 1,
              throttleLabel: '一档',
              inRedlineZone: false,
              redlineDamageBonus: 0,
              shotsFired: 50,
            },
            boss: makeR114ResetBossPresentation(),
            meta: {
              ash: 100,
              totalAshEarned: 100,
              selectedTurretId: 'ashrain',
              unlockedTurretCount: 6,
              unlockedCardCount: 6,
              loadStatus: 'ok',
              armoryOpen: false,
              lastRunAshEarned: 100,
              settlementOpen: true,
              settlementRollMs: s >= 5 ? 900 : 0,
              settlementRollComplete: s >= 5,
            },
          });
        },
        14,
        'h3a-r1-3-attack-a4-cross-tide-boss-intro-0kill',
      );

      expect(res.outcome).toBe('defeat');
      expect(res.deathContext).not.toBeNull();
      expect(res.deathContext?.tide).toBe(15);
      // Must use Tide 15 defeat turret state, never stale Tide 14 overheated/tier-3 state or escorts
      expect(res.deathContext?.turretOverheated).toBe(false);
      expect(res.deathContext?.throttleTier).toBe(1);
      expect(res.deathContext?.activeByKind['cinder-dart']).toBeUndefined();
      // Undefeated Tide 15 Boss must stay alive with consistent non-empty kind & positive HP ratio
      expect(res.deathContext?.bossAlive).toBe(true);
      expect(res.deathContext?.bossDisplayName).toBe('蚀壁冲潮者');
      expect(res.deathContext?.bossFormIndex).toBe(1);
      expect(res.deathContext?.bossHpRatio).toBe(1);
      expect(res.deathContext?.activeAsherCount).toBe(1);
      expect(res.deathContext?.activeByKind).toEqual({ 'tidebringer-breachfang': 1 });
      expect(res.seenAshlingKinds['tidebringer-breachfang']).toBe(1);
      expect(res.unrecognizedAshlingKinds).toEqual([]);
      expect(res.bossEncounters).toHaveLength(1);
      expect(res.bossEncounters[0]).toMatchObject({
        tide: 15,
        displayName: '蚀壁冲潮者',
        defeated: false,
        defeatedTick: null,
        minHpRatio: 1,
        maxFormSeen: 1,
      });
      expect(bossIssues, '[H3A-R1-3 ATTACK A-4] validateBossAndDeathContextIntegrity must return []').toEqual([]);
      expect(provenanceIssues, '[H3A-R1-3 ATTACK A-4] validateCoreSingleRunProvenance must return []').toEqual([]);
    }

    // (2) Cross-tide non-Boss defeat with t.ashers=[]: must NOT fall back to Tide 14 lastPreDefeatTelemetry
    {
      const { res, bossIssues, provenanceIssues } = driveR114Sandbox(
        (s) => {
          if (s <= 1) {
            return makeR114TelemetrySnapshot({
              tick: 1400 + s * 2,
              tide: 14,
              devStartTide: 14,
              phase: 'combat',
              hp: 40,
              kills: 10,
              ashers: [tide14Escort],
              turret: {
                id: 'ashrain',
                heat: 100,
                maxHeat: 100,
                overheated: true,
                throttleTier: 3,
                throttleLabel: '三档',
                inRedlineZone: false,
                redlineDamageBonus: 0,
                shotsFired: 50,
              },
            });
          }
          if (s === 2) {
            return makeR114TelemetrySnapshot({
              tick: 1500,
              tide: 15,
              devStartTide: 14,
              phase: 'intermission',
              hp: 40,
              kills: 10,
              ashers: [],
            });
          }
          return makeR114TelemetrySnapshot({
            tick: 1502 + (s - 3) * 2,
            tide: 15,
            devStartTide: 14,
            phase: 'defeat',
            hp: 0,
            kills: 10,
            ashers: [],
            turret: {
              id: 'ashrain',
              heat: 12,
              maxHeat: 100,
              overheated: false,
              throttleTier: 1,
              throttleLabel: '一档',
              inRedlineZone: false,
              redlineDamageBonus: 0,
              shotsFired: 50,
            },
            meta: {
              ash: 100,
              totalAshEarned: 100,
              selectedTurretId: 'ashrain',
              unlockedTurretCount: 6,
              unlockedCardCount: 6,
              loadStatus: 'ok',
              armoryOpen: false,
              lastRunAshEarned: 100,
              settlementOpen: true,
              settlementRollMs: s >= 5 ? 900 : 0,
              settlementRollComplete: s >= 5,
            },
          });
        },
        14,
        'h3a-r1-3-cross-tide-non-boss-empty-defeat',
      );

      expect(res.outcome).toBe('defeat');
      expect(res.deathContext).not.toBeNull();
      expect(res.deathContext?.tide).toBe(15);
      expect(res.deathContext?.turretOverheated).toBe(false);
      expect(res.deathContext?.throttleTier).toBe(1);
      expect(res.deathContext?.activeAsherCount).toBe(0);
      expect(res.deathContext?.activeByKind).toEqual({});
      expect(res.deathContext?.nearDefenseLineTop5).toEqual([]);
      expect(res.deathContext?.bossAlive).toBe(false);
      expect(bossIssues).toEqual([]);
      expect(provenanceIssues).toEqual([]);
    }

    // (3) Cross-tide boss_intro -> first-frame Boss kill + empty defeat (defeatKillDelta=1):
    //     must close Tide 15 Boss without resurrecting it or leaking Tide 14 escorts
    {
      const { res, bossIssues, provenanceIssues } = driveR114Sandbox(
        (s) => {
          if (s <= 1) {
            return makeR114TelemetrySnapshot({
              tick: 1400 + s * 2,
              tide: 14,
              devStartTide: 14,
              phase: 'combat',
              hp: 40,
              kills: 10,
              ashers: [tide14Escort],
              boss: makeR114ResetBossPresentation(),
            });
          }
          if (s === 2) {
            return makeR114TelemetrySnapshot({
              tick: 1500,
              tide: 15,
              devStartTide: 14,
              phase: 'boss_intro',
              hp: 40,
              kills: 10,
              ashers: [],
              boss: {
                warningActive: false,
                barVisible: true,
                displayName: '蚀壁冲潮者',
                formIndex: 1,
                formLabel: '一阶',
                hpRatio: 1,
                visualRadius: 44,
                fullyInFrame: true,
                scrapCount: 0,
                deathFxActive: false,
              },
            });
          }
          return makeR114TelemetrySnapshot({
            tick: 1502 + (s - 3) * 2,
            tide: 15,
            devStartTide: 14,
            phase: 'defeat',
            hp: 0,
            kills: 11,
            ashers: [],
            boss: makeR114ResetBossPresentation(),
            meta: {
              ash: 100,
              totalAshEarned: 100,
              selectedTurretId: 'ashrain',
              unlockedTurretCount: 6,
              unlockedCardCount: 6,
              loadStatus: 'ok',
              armoryOpen: false,
              lastRunAshEarned: 100,
              settlementOpen: true,
              settlementRollMs: s >= 5 ? 900 : 0,
              settlementRollComplete: s >= 5,
            },
          });
        },
        14,
        'h3a-r1-3-cross-tide-boss-intro-first-frame-kill',
      );

      expect(res.outcome).toBe('defeat');
      expect(res.deathContext?.tide).toBe(15);
      expect(res.deathContext?.bossAlive).toBe(false);
      expect(res.deathContext?.bossDisplayName).toBeNull();
      expect(res.deathContext?.bossHpRatio).toBeNull();
      expect(res.deathContext?.activeAsherCount).toBe(0);
      expect(res.deathContext?.activeByKind).toEqual({});
      expect(res.bossEncounters).toHaveLength(1);
      expect(res.bossEncounters[0]).toMatchObject({
        tide: 15,
        displayName: '蚀壁冲潮者',
        defeated: true,
        defeatedTick: 1502,
        minHpRatio: 0,
      });
      expect(bossIssues).toEqual([]);
      expect(provenanceIssues).toEqual([]);
    }

    // (4a) ATTACK A-4b [H3A-R2-1]: Same-tide pre-Boss combat (preAshers=[escort], barVisible=false)
    //      sets lastPreDefeatTelemetry -> same-tide boss_intro (barVisible=true, creates undefeated
    //      bossEncounterMap[15] without updating lastPreDefeatTelemetry) -> empty defeat (t.ashers=[],
    //      barVisible=false, killDelta=0). Must ignore the bossless sameTidePreDefeat, keep fresh defeat
    //      turret state without leaking pre-Boss escorts, preserve undefeated Boss, and pass integrity checks!
    {
      const tide15PreBossEscort = makeR114AsherSnapshot({
        id: 115002,
        kind: 'cinder-dart',
        simY: 790,
        hp: 30,
        maxHp: 30,
      });
      const { res, bossIssues, provenanceIssues } = driveR114Sandbox(
        (s) => {
          if (s <= 1) {
            return makeR114TelemetrySnapshot({
              tick: 1500 + s * 2,
              tide: 15,
              devStartTide: 15,
              phase: 'combat',
              hp: 40,
              kills: 10,
              ashers: [tide15PreBossEscort],
              turret: {
                id: 'ashrain',
                heat: 100,
                maxHeat: 100,
                overheated: true,
                throttleTier: 3,
                throttleLabel: '三档',
                inRedlineZone: false,
                redlineDamageBonus: 0,
                shotsFired: 50,
              },
              boss: makeR114ResetBossPresentation(),
            });
          }
          if (s === 2) {
            return makeR114TelemetrySnapshot({
              tick: 1504,
              tide: 15,
              devStartTide: 15,
              phase: 'boss_intro',
              hp: 40,
              kills: 10,
              ashers: [],
              turret: {
                id: 'ashrain',
                heat: 15,
                maxHeat: 100,
                overheated: false,
                throttleTier: 1,
                throttleLabel: '一档',
                inRedlineZone: false,
                redlineDamageBonus: 0,
                shotsFired: 50,
              },
              boss: {
                warningActive: false,
                barVisible: true,
                displayName: '蚀壁冲潮者',
                formIndex: 1,
                formLabel: '一阶',
                hpRatio: 1,
                visualRadius: 44,
                fullyInFrame: true,
                scrapCount: 0,
                deathFxActive: false,
              },
            });
          }
          return makeR114TelemetrySnapshot({
            tick: 1506 + (s - 3) * 2,
            tide: 15,
            devStartTide: 15,
            phase: 'defeat',
            hp: 0,
            kills: 10,
            ashers: [],
            turret: {
              id: 'ashrain',
              heat: 10,
              maxHeat: 100,
              overheated: false,
              throttleTier: 1,
              throttleLabel: '一档',
              inRedlineZone: false,
              redlineDamageBonus: 0,
              shotsFired: 50,
            },
            boss: makeR114ResetBossPresentation(),
            meta: {
              ash: 100,
              totalAshEarned: 100,
              selectedTurretId: 'ashrain',
              unlockedTurretCount: 6,
              unlockedCardCount: 6,
              loadStatus: 'ok',
              armoryOpen: false,
              lastRunAshEarned: 100,
              settlementOpen: true,
              settlementRollMs: s >= 5 ? 900 : 0,
              settlementRollComplete: s >= 5,
            },
          });
        },
        15,
        'h3a-r2-1-attack-a4b-same-tide-preboss-escort-0kill',
      );

      expect(bossIssues, '[H3A-R2-1 ATTACK A-4b escort] validateBossAndDeathContextIntegrity must return []').toEqual([]);
      expect(provenanceIssues, '[H3A-R2-1 ATTACK A-4b escort] validateCoreSingleRunProvenance must return []').toEqual([]);
      expect(res.outcome).toBe('defeat');
      expect(res.deathContext).not.toBeNull();
      expect(res.deathContext?.tide).toBe(15);
      expect(res.deathContext?.turretOverheated).toBe(false);
      expect(res.deathContext?.throttleTier).toBe(1);
      expect(res.deathContext?.activeByKind['cinder-dart']).toBeUndefined();
      expect(res.deathContext?.bossAlive).toBe(true);
      expect(res.deathContext?.bossDisplayName).toBe('蚀壁冲潮者');
      expect(res.deathContext?.bossFormIndex).toBe(1);
      expect(res.deathContext?.bossHpRatio).toBe(1);
      expect(res.deathContext?.activeAsherCount).toBe(1);
      expect(res.deathContext?.activeByKind).toEqual({ 'tidebringer-breachfang': 1 });
      expect(res.seenAshlingKinds['tidebringer-breachfang']).toBe(1);
      expect(res.unrecognizedAshlingKinds).toEqual([]);
      expect(res.bossEncounters).toHaveLength(1);
      expect(res.bossEncounters[0]).toMatchObject({
        tide: 15,
        displayName: '蚀壁冲潮者',
        defeated: false,
        defeatedTick: null,
        minHpRatio: 1,
        maxFormSeen: 1,
      });
    }

    // (4b) ATTACK A-4b variant [H3A-R2-1]: Same-tide pre-Boss combat with preAshers=[] (barVisible=false)
    //      -> same-tide boss_intro (barVisible=true) -> empty defeat (t.ashers=[], barVisible=false, killDelta=0)
    {
      const { res, bossIssues, provenanceIssues } = driveR114Sandbox(
        (s) => {
          if (s <= 1) {
            return makeR114TelemetrySnapshot({
              tick: 1500 + s * 2,
              tide: 15,
              devStartTide: 15,
              phase: 'combat',
              hp: 40,
              kills: 10,
              ashers: [],
              turret: {
                id: 'ashrain',
                heat: 95,
                maxHeat: 100,
                overheated: true,
                throttleTier: 3,
                throttleLabel: '三档',
                inRedlineZone: false,
                redlineDamageBonus: 0,
                shotsFired: 50,
              },
              boss: makeR114ResetBossPresentation(),
            });
          }
          if (s === 2) {
            return makeR114TelemetrySnapshot({
              tick: 1504,
              tide: 15,
              devStartTide: 15,
              phase: 'boss_intro',
              hp: 40,
              kills: 10,
              ashers: [],
              turret: {
                id: 'ashrain',
                heat: 15,
                maxHeat: 100,
                overheated: false,
                throttleTier: 1,
                throttleLabel: '一档',
                inRedlineZone: false,
                redlineDamageBonus: 0,
                shotsFired: 50,
              },
              boss: {
                warningActive: false,
                barVisible: true,
                displayName: '蚀壁冲潮者',
                formIndex: 1,
                formLabel: '一阶',
                hpRatio: 1,
                visualRadius: 44,
                fullyInFrame: true,
                scrapCount: 0,
                deathFxActive: false,
              },
            });
          }
          return makeR114TelemetrySnapshot({
            tick: 1506 + (s - 3) * 2,
            tide: 15,
            devStartTide: 15,
            phase: 'defeat',
            hp: 0,
            kills: 10,
            ashers: [],
            turret: {
              id: 'ashrain',
              heat: 10,
              maxHeat: 100,
              overheated: false,
              throttleTier: 1,
              throttleLabel: '一档',
              inRedlineZone: false,
              redlineDamageBonus: 0,
              shotsFired: 50,
            },
            boss: makeR114ResetBossPresentation(),
            meta: {
              ash: 100,
              totalAshEarned: 100,
              selectedTurretId: 'ashrain',
              unlockedTurretCount: 6,
              unlockedCardCount: 6,
              loadStatus: 'ok',
              armoryOpen: false,
              lastRunAshEarned: 100,
              settlementOpen: true,
              settlementRollMs: s >= 5 ? 900 : 0,
              settlementRollComplete: s >= 5,
            },
          });
        },
        15,
        'h3a-r2-1-attack-a4b-same-tide-preboss-empty-0kill',
      );

      expect(bossIssues, '[H3A-R2-1 ATTACK A-4b empty] validateBossAndDeathContextIntegrity must return []').toEqual([]);
      expect(provenanceIssues, '[H3A-R2-1 ATTACK A-4b empty] validateCoreSingleRunProvenance must return []').toEqual([]);
      expect(res.outcome).toBe('defeat');
      expect(res.deathContext).not.toBeNull();
      expect(res.deathContext?.tide).toBe(15);
      expect(res.deathContext?.turretOverheated).toBe(false);
      expect(res.deathContext?.throttleTier).toBe(1);
      expect(res.deathContext?.bossAlive).toBe(true);
      expect(res.deathContext?.bossDisplayName).toBe('蚀壁冲潮者');
      expect(res.deathContext?.bossFormIndex).toBe(1);
      expect(res.deathContext?.bossHpRatio).toBe(1);
      expect(res.deathContext?.activeAsherCount).toBe(1);
      expect(res.deathContext?.activeByKind).toEqual({ 'tidebringer-breachfang': 1 });
      expect(res.seenAshlingKinds['tidebringer-breachfang']).toBe(1);
      expect(res.unrecognizedAshlingKinds).toEqual([]);
      expect(res.bossEncounters).toHaveLength(1);
      expect(res.bossEncounters[0]).toMatchObject({
        tide: 15,
        displayName: '蚀壁冲潮者',
        defeated: false,
        defeatedTick: null,
        minHpRatio: 1,
        maxFormSeen: 1,
      });
    }

    // (4c) ATTACK A-4b companion [H3A-R2-1]: Same-tide pre-Boss combat (preAshers=[escort], barVisible=false)
    //      -> same-tide boss_intro (barVisible=true) -> empty defeat with killDelta=1 (real first-frame Boss kill):
    //      prevBossCount=0 -> needed=Math.max(1,0)=1 -> emptyDefeatBossKilled=true, cleanly closes Boss encounter
    {
      const tide15PreBossEscort = makeR114AsherSnapshot({
        id: 115003,
        kind: 'cinder-dart',
        simY: 790,
        hp: 30,
        maxHp: 30,
      });
      const { res, bossIssues, provenanceIssues } = driveR114Sandbox(
        (s) => {
          if (s <= 1) {
            return makeR114TelemetrySnapshot({
              tick: 1500 + s * 2,
              tide: 15,
              devStartTide: 15,
              phase: 'combat',
              hp: 40,
              kills: 10,
              ashers: [tide15PreBossEscort],
              boss: makeR114ResetBossPresentation(),
            });
          }
          if (s === 2) {
            return makeR114TelemetrySnapshot({
              tick: 1504,
              tide: 15,
              devStartTide: 15,
              phase: 'boss_intro',
              hp: 40,
              kills: 10,
              ashers: [],
              boss: {
                warningActive: false,
                barVisible: true,
                displayName: '蚀壁冲潮者',
                formIndex: 1,
                formLabel: '一阶',
                hpRatio: 1,
                visualRadius: 44,
                fullyInFrame: true,
                scrapCount: 0,
                deathFxActive: false,
              },
            });
          }
          return makeR114TelemetrySnapshot({
            tick: 1506 + (s - 3) * 2,
            tide: 15,
            devStartTide: 15,
            phase: 'defeat',
            hp: 0,
            kills: 11,
            ashers: [],
            boss: makeR114ResetBossPresentation(),
            meta: {
              ash: 100,
              totalAshEarned: 100,
              selectedTurretId: 'ashrain',
              unlockedTurretCount: 6,
              unlockedCardCount: 6,
              loadStatus: 'ok',
              armoryOpen: false,
              lastRunAshEarned: 100,
              settlementOpen: true,
              settlementRollMs: s >= 5 ? 900 : 0,
              settlementRollComplete: s >= 5,
            },
          });
        },
        15,
        'h3a-r2-1-attack-a4b-same-tide-preboss-first-frame-kill',
      );

      expect(res.outcome).toBe('defeat');
      expect(res.deathContext?.tide).toBe(15);
      expect(res.deathContext?.bossAlive).toBe(false);
      expect(res.deathContext?.bossDisplayName).toBeNull();
      expect(res.deathContext?.bossHpRatio).toBeNull();
      expect(res.deathContext?.activeAsherCount).toBe(0);
      expect(res.deathContext?.activeByKind).toEqual({});
      expect(res.bossEncounters).toHaveLength(1);
      expect(res.bossEncounters[0]).toMatchObject({
        tide: 15,
        displayName: '蚀壁冲潮者',
        defeated: true,
        defeatedTick: 1506,
        minHpRatio: 0,
      });
      expect(bossIssues).toEqual([]);
      expect(provenanceIssues).toEqual([]);
    }
  });

  it('[R114-2 Case B] unifies seenAsherIds and live Boss detection when bossEncounterMap was created via barVisible before boss.id entered seenAsherIds', () => {
    // (B1) Frame t-1 has barVisible=true + [seenEscort] (boss.id NOT yet in seenAsherIds);
    //      defeat frame t has reset bossPresentation + [seenEscort, unseenLiveBoss].
    {
      const seenEscort = makeR114AsherSnapshot({
        id: 114101,
        kind: 'cinder-dart',
        simY: 820,
        hp: 30,
        maxHp: 30,
      });
      const unseenLiveBoss = makeR114AsherSnapshot({
        id: 114102,
        kind: 'tidebringer-breachfang',
        name: '蚀壁冲潮者',
        isBoss: true,
        formIndex: 1,
        simY: 700,
        hp: 780,
        maxHp: 1000,
      });
      const { res, bossIssues, provenanceIssues } = driveR114Sandbox(
        (s) => {
          const isDefeat = s >= 3;
          return makeR114TelemetrySnapshot({
            tick: 300 + s * 2,
            tide: 15,
            devStartTide: 15,
            phase: isDefeat ? 'defeat' : 'combat',
            hp: isDefeat ? 0 : 12,
            ashers: isDefeat ? [seenEscort, unseenLiveBoss] : [seenEscort],
            boss: isDefeat
              ? makeR114ResetBossPresentation()
              : {
                  warningActive: false,
                  barVisible: true,
                  displayName: '蚀壁冲潮者',
                  formIndex: 1,
                  formLabel: '一阶',
                  hpRatio: 0.85,
                  visualRadius: 44,
                  fullyInFrame: true,
                  scrapCount: 0,
                  deathFxActive: false,
                },
            meta: {
              ash: 100,
              totalAshEarned: 100,
              selectedTurretId: 'ashrain',
              unlockedTurretCount: 6,
              unlockedCardCount: 6,
              loadStatus: 'ok',
              armoryOpen: false,
              lastRunAshEarned: 100,
              settlementOpen: isDefeat,
              settlementRollMs: s >= 5 ? 900 : 0,
              settlementRollComplete: s >= 5,
            },
          });
        },
        15,
        'r114-2-case-b1-escort-plus-unseen-boss',
      );

      expect(res.outcome).toBe('defeat');
      expect(res.deathContext?.bossAlive).toBe(true);
      expect(res.deathContext?.bossDisplayName).toBe('蚀壁冲潮者');
      expect(res.deathContext?.bossHpRatio).toBeCloseTo(0.78, 4);
      expect(res.deathContext?.activeByKind).toEqual({
        'cinder-dart': 1,
        'tidebringer-breachfang': 1,
      });
      expect(res.seenAshlingKinds['tidebringer-breachfang']).toBe(1);
      expect(res.bossEncounters).toHaveLength(1);
      expect(res.bossEncounters[0]).toMatchObject({
        tide: 15,
        displayName: '蚀壁冲潮者',
        defeated: false,
        minHpRatio: 0.78,
      });
      expect(bossIssues, '[R114-2 Case B1] validateBossAndDeathContextIntegrity must return []').toEqual([]);
      expect(provenanceIssues, '[R114-2 Case B1] validateCoreSingleRunProvenance must return []').toEqual([]);
    }

    // (B2) Defeat frame contains ONLY the unseen live Boss (no other seen escorts) after barVisible=true on t-1
    {
      const breachingEscort = makeR114AsherSnapshot({
        id: 114103,
        kind: 'cinder-dart',
        simY: 822,
        hp: 30,
        maxHp: 30,
      });
      const unseenOnlyBoss = makeR114AsherSnapshot({
        id: 114104,
        kind: 'tidebringer-ashencrown',
        name: '终烬执潮者',
        isBoss: true,
        formIndex: 2,
        simY: 740,
        hp: 540,
        maxHp: 1000,
      });
      const { res, bossIssues, provenanceIssues } = driveR114Sandbox(
        (s) => {
          const isDefeat = s >= 3;
          return makeR114TelemetrySnapshot({
            tick: 400 + s * 2,
            tide: 20,
            devStartTide: 20,
            phase: isDefeat ? 'defeat' : 'combat',
            hp: isDefeat ? 0 : 10,
            ashers: isDefeat ? [unseenOnlyBoss] : [breachingEscort],
            boss: isDefeat
              ? makeR114ResetBossPresentation()
              : {
                  warningActive: false,
                  barVisible: true,
                  displayName: '终烬执潮者',
                  formIndex: 2,
                  formLabel: '二阶',
                  hpRatio: 0.6,
                  visualRadius: 48,
                  fullyInFrame: true,
                  scrapCount: 0,
                  deathFxActive: false,
                },
            meta: {
              ash: 100,
              totalAshEarned: 100,
              selectedTurretId: 'ashrain',
              unlockedTurretCount: 6,
              unlockedCardCount: 6,
              loadStatus: 'ok',
              armoryOpen: false,
              lastRunAshEarned: 100,
              settlementOpen: isDefeat,
              settlementRollMs: s >= 5 ? 900 : 0,
              settlementRollComplete: s >= 5,
            },
          });
        },
        20,
        'r114-2-case-b2-unseen-boss-only',
      );

      expect(res.outcome).toBe('defeat');
      expect(res.deathContext?.bossAlive).toBe(true);
      expect(res.deathContext?.bossDisplayName).toBe('终烬执潮者');
      expect(res.deathContext?.bossFormIndex).toBe(2);
      expect(res.deathContext?.bossHpRatio).toBeCloseTo(0.54, 4);
      expect(res.deathContext?.activeAsherCount).toBe(1);
      expect(res.deathContext?.activeByKind).toEqual({ 'tidebringer-ashencrown': 1 });
      expect(res.seenAshlingKinds['tidebringer-ashencrown']).toBe(1);
      expect(res.bossEncounters).toHaveLength(1);
      expect(res.bossEncounters[0]).toMatchObject({
        tide: 20,
        displayName: '终烬执潮者',
        defeated: false,
        minHpRatio: 0.54,
        maxFormSeen: 2,
      });
      expect(bossIssues, '[R114-2 Case B2] validateBossAndDeathContextIntegrity must return []').toEqual([]);
      expect(provenanceIssues, '[R114-2 Case B2] validateCoreSingleRunProvenance must return []').toEqual([]);
    }

    // (B3) Negative control: no prior measured Boss encounter on this tide -> stray defeat-frame Boss stays excluded
    {
      const seenEscort = makeR114AsherSnapshot({
        id: 114105,
        kind: 'cinder-dart',
        simY: 820,
        hp: 30,
        maxHp: 30,
      });
      const strayBoss = makeR114AsherSnapshot({
        id: 114106,
        kind: 'tidebringer-ironspine',
        name: '铁脊执潮者',
        isBoss: true,
        formIndex: 1,
        simY: 700,
        hp: 900,
        maxHp: 1000,
      });
      const { res, bossIssues, provenanceIssues } = driveR114Sandbox(
        (s) => {
          const isDefeat = s >= 3;
          return makeR114TelemetrySnapshot({
            tick: 500 + s * 2,
            tide: 5,
            devStartTide: 5,
            phase: isDefeat ? 'defeat' : 'combat',
            hp: isDefeat ? 0 : 10,
            ashers: isDefeat ? [seenEscort, strayBoss] : [seenEscort],
            boss: makeR114ResetBossPresentation(),
            meta: {
              ash: 100,
              totalAshEarned: 100,
              selectedTurretId: 'ashrain',
              unlockedTurretCount: 6,
              unlockedCardCount: 6,
              loadStatus: 'ok',
              armoryOpen: false,
              lastRunAshEarned: 100,
              settlementOpen: isDefeat,
              settlementRollMs: s >= 5 ? 900 : 0,
              settlementRollComplete: s >= 5,
            },
          });
        },
        5,
        'r114-2-case-b3-stray-boss-excluded',
      );

      expect(res.outcome).toBe('defeat');
      expect(res.bossEncountered).toBe(false);
      expect(res.bossEncounters).toEqual([]);
      expect(res.deathContext?.bossAlive).toBe(false);
      expect(res.deathContext?.activeByKind).toEqual({ 'cinder-dart': 1 });
      expect(res.seenAshlingKinds['tidebringer-ironspine']).toBeUndefined();
      expect(bossIssues).toEqual([]);
      expect(provenanceIssues).toEqual([]);
    }
  });
});

describe('[R120-4] Browser harness accessibility.reducedMotion sticky latch & runner effective reducedMotion comparability', () => {
  type R120TelemetrySnapshot = TelemetrySnapshot & {
    readonly accessibility?:
      | {
          readonly shakeEnabled?: boolean;
          readonly shakeIntensity?: number;
          readonly flashEnabled?: boolean;
          readonly flashIntensity?: number;
          readonly reducedMotion?: unknown;
        }
      | null;
  };

  function makeR120TelemetrySnapshot(
    overrides: Partial<R120TelemetrySnapshot> = {},
  ): R120TelemetrySnapshot {
    const ashers = overrides.ashers ?? [];
    const base: R120TelemetrySnapshot = {
      seed: 20261221,
      tick: 100,
      tide: 1,
      devStartTide: null,
      phase: 'combat',
      hp: 100,
      maxHp: 100,
      activeDraftKind: null,
      kills: 0,
      hitstopMs: 0,
      renderAlpha: 1,
      audioMuted: true,
      projectilesCount: 0,
      damageNumbers: [],
      pendingDamageNumbers: 0,
      damageOverlaps: 0,
      upgradeChoices: [],
      appliedUpgrades: [],
      turret: {
        id: 'ashrain',
        heat: 20,
        maxHeat: 100,
        overheated: false,
        throttleTier: 1,
        throttleLabel: '一档',
        inRedlineZone: false,
        redlineDamageBonus: 0,
        shotsFired: 10,
      },
      horde: {
        activeCount: ashers.length,
        reserveCount: 0,
        horizonPressure: 0.2,
        swarmLodCount: 0,
        eliteCount: 0,
        lastKillClusterTier: null,
        lastKillClusterCount: 0,
        lastAggregatedHits: 0,
        lastAggregatedSpawns: 0,
      },
      boss: {
        warningActive: false,
        barVisible: false,
        displayName: '执潮者',
        formIndex: 1,
        formLabel: '一阶',
        hpRatio: 1,
        visualRadius: 36,
        fullyInFrame: true,
        scrapCount: 0,
        deathFxActive: false,
      },
      ashers,
      viewport: {
        backingWidth: 540,
        backingHeight: 960,
        zoomX: 1,
        zoomY: 1,
        textResolution: 2,
      },
      meta: {
        ash: 100,
        totalAshEarned: 100,
        selectedTurretId: 'ashrain',
        unlockedTurretCount: 6,
        unlockedCardCount: 6,
        loadStatus: 'ok',
        armoryOpen: false,
        lastRunAshEarned: 100,
        settlementOpen: false,
        settlementRollMs: 0,
        settlementRollComplete: false,
      },
    };
    return { ...base, ...overrides };
  }

  function createR120HarnessSandbox(configOverrides: Partial<BrowserHarnessConfig> = {}) {
    const turretId = configOverrides.turretId ?? 'ashrain';
    const metaSeed = buildPlaytestMetaStoragePayload(turretId);
    const script = buildBrowserHarnessScript({
      mode: configOverrides.mode ?? 'normal',
      turretId,
      policy: configOverrides.policy ?? 'tactical',
      maxFrames: configOverrides.maxFrames ?? 10,
      warmupFrames: configOverrides.warmupFrames ?? 0,
      ticksPerFrame: configOverrides.ticksPerFrame ?? 1,
      screenshotsEnabled: configOverrides.screenshotsEnabled ?? false,
      mobile: configOverrides.mobile === true,
      metaSeed,
    });

    let wallMs = 500;
    let currentTelemetry: R120TelemetrySnapshot = makeR120TelemetrySnapshot();
    const notifications: Array<Record<string, unknown>> = [];
    const nativeRafQueue = new Map<number, () => void>();
    let nextNativeRafId = 1;

    class FakeMouseEvent {
      public readonly type: string;
      public readonly button: number;
      public readonly buttons: number;
      public constructor(type: string, init?: { button?: number; buttons?: number }) {
        this.type = type;
        this.button = init?.button ?? 0;
        this.buttons = init?.buttons ?? 0;
      }
    }
    class FakeKeyboardEvent {
      public readonly type: string;
      public readonly key: string;
      public readonly code: string;
      public constructor(type: string, init?: { key?: string; code?: string }) {
        this.type = type;
        this.key = init?.key ?? '';
        this.code = init?.code ?? '';
      }
    }
    class FakeHTMLCanvasElement {
      public isConnected = true;
      public parentElement: { readonly id: string } | null = { id: 'app' };
      public getContext(type: string): unknown {
        if (type === 'webgl2' || type === 'webgl') {
          return {
            VENDOR: 0x1f00,
            RENDERER: 0x1f01,
            getExtension: () => null,
            getParameter: () => 'R120GL',
          };
        }
        return null;
      }
      public getBoundingClientRect(): { left: number; top: number; width: number; height: number } {
        return { left: 100, top: 0, width: 540, height: 960 };
      }
      public dispatchEvent(): boolean {
        return true;
      }
    }
    class FakePerformanceObserver {
      public observe(): void {
        // no-op
      }
      public takeRecords(): readonly unknown[] {
        return [];
      }
    }
    class FakeResizeObserver {
      public observe(): void {
        // no-op
      }
      public disconnect(): void {
        // no-op
      }
    }

    const canvas = new FakeHTMLCanvasElement();
    const storage = createMemoryStorage();
    interface R120Window {
      location: { protocol: string };
      localStorage: StorageLike;
      crossOriginIsolated: boolean;
      performance: { now: () => number; memory: { usedJSHeapSize: number } };
      requestAnimationFrame: (cb: (now: number) => void) => number;
      cancelAnimationFrame: (id: number) => void;
      addEventListener: () => void;
      dispatchEvent: () => boolean;
      __playtestNotify: (raw: string) => void;
      __ashtideTelemetry?: () => R120TelemetrySnapshot;
      __playtestResume?: () => void;
      __playtestGetResult?: () => HarnessResultPayload;
    }

    const fakeWindow: R120Window = {
      location: { protocol: 'http:' },
      localStorage: storage,
      crossOriginIsolated: true,
      performance: {
        now: () => {
          wallMs += 0.005;
          return wallMs;
        },
        memory: { usedJSHeapSize: 40 * 1024 * 1024 },
      },
      requestAnimationFrame: (cb: (now: number) => void): number => {
        const id = nextNativeRafId;
        nextNativeRafId += 1;
        nativeRafQueue.set(id, () => cb(wallMs));
        return id;
      },
      cancelAnimationFrame: (id: number): void => {
        nativeRafQueue.delete(id);
      },
      addEventListener: (): void => {
        // no-op
      },
      dispatchEvent: (): boolean => true,
      __playtestNotify: (raw: string): void => {
        notifications.push(JSON.parse(raw) as Record<string, unknown>);
      },
    };

    const fakeDocument = {
      querySelector: (sel: string): FakeHTMLCanvasElement | null =>
        sel === '#app canvas' || sel === 'canvas' ? canvas : null,
      dispatchEvent: (): boolean => true,
    };

    const runner = new Function(
      'window',
      'document',
      'HTMLCanvasElement',
      'MouseEvent',
      'KeyboardEvent',
      'PerformanceObserver',
      'ResizeObserver',
      script,
    ) as (
      w: R120Window,
      d: typeof fakeDocument,
      h: typeof FakeHTMLCanvasElement,
      m: typeof FakeMouseEvent,
      k: typeof FakeKeyboardEvent,
      p: typeof FakePerformanceObserver,
      r: typeof FakeResizeObserver,
    ) => void;
    runner(
      fakeWindow,
      fakeDocument,
      FakeHTMLCanvasElement,
      FakeMouseEvent,
      FakeKeyboardEvent,
      FakePerformanceObserver,
      FakeResizeObserver,
    );
    canvas.getContext('webgl2');
    fakeWindow.__ashtideTelemetry = (): R120TelemetrySnapshot => currentTelemetry;

    return {
      notifications,
      setTelemetry: (next: R120TelemetrySnapshot): void => {
        currentTelemetry = next;
      },
      setTelemetryGetter: (getter: () => R120TelemetrySnapshot): void => {
        fakeWindow.__ashtideTelemetry = getter;
      },
      advanceWallMs: (deltaMs: number): void => {
        wallMs += deltaMs;
      },
      registerGameRaf: (cb: (ts: number) => void): number =>
        fakeWindow.requestAnimationFrame(cb),
      pumpOneNativeRaf: (): boolean => {
        const first = nativeRafQueue.entries().next();
        if (first.done) return false;
        const [id, cb] = first.value;
        nativeRafQueue.delete(id);
        wallMs += 16.67;
        cb();
        return true;
      },
      resumeFromPause: (): void => {
        fakeWindow.__playtestResume?.();
      },
      getResult: (): HarnessResultPayload => {
        if (!fakeWindow.__playtestGetResult) {
          throw new Error('Harness __playtestGetResult not mounted');
        }
        return fakeWindow.__playtestGetResult();
      },
    };
  }

  function driveR120Sandbox(
    makeFrame: (step: number) => R120TelemetrySnapshot,
    configOverrides: Partial<BrowserHarnessConfig> = {},
    maxPumps = 40,
  ): HarnessResultPayload {
    const box = createR120HarnessSandbox(configOverrides);
    let step = 0;
    box.setTelemetry(makeFrame(0));
    const loop = (): void => {
      step += 1;
      box.advanceWallMs(2);
      box.setTelemetry(makeFrame(step));
      box.registerGameRaf(loop);
    };
    box.registerGameRaf(loop);
    let cursor = 0;
    for (let i = 0; i < maxPumps; i += 1) {
      if (!box.pumpOneNativeRaf()) break;
      while (cursor < box.notifications.length) {
        const n = box.notifications[cursor]!;
        cursor += 1;
        if (n['type'] === 'warmup-complete' || n['type'] === 'end-phase-enter') {
          box.resumeFromPause();
        }
      }
      if (box.notifications.some((n) => n['type'] === 'done')) break;
    }
    return box.getResult();
  }

  function buildR120ComparableReport(
    res: HarnessResultPayload,
    probeReducedMotion: boolean | undefined,
  ): PlaytestRunReport {
    const effectiveReducedMotion = resolveEffectiveReducedMotion(
      probeReducedMotion,
      res.observedReducedMotion,
    );
    const rafDtStats = computePercentiles(res.rafDtMs);
    const frameWorkStats = computePercentiles(res.frameWorkMs);
    const combatRafStats = computePercentiles(res.combatRafDtMs);
    const combatFrameWorkStats = computePercentiles(res.combatFrameWorkMs);
    const simActiveCombatFrameWorkStats = computePercentiles(res.simActiveCombatFrameWorkMs);
    const wallDurationMs = Math.max(1, Number(res.wallDurationMs.toFixed(2)));
    const combatWallDurationMs = Math.max(1, Number(res.combatWallDurationMs.toFixed(2)));
    const effectiveFps = Number(((res.measuredFrames * 1000) / wallDurationMs).toFixed(2));
    const combatEffectiveFps =
      combatRafStats.count > 0 && combatRafStats.avg > 0
        ? Number((1000 / combatRafStats.avg).toFixed(2))
        : Number(((res.combatFrames * 1000) / combatWallDurationMs).toFixed(2));
    const perfByTide: Record<
      string,
      {
        readonly combatFrames: number;
        readonly frameWorkMs: ReturnType<typeof computePercentiles>;
        readonly simActiveCombatFrames: number;
        readonly simActiveFrameWorkMs: ReturnType<typeof computePercentiles>;
        readonly peakConcurrent: number;
      }
    > = {};
    for (const [k, vals] of Object.entries(res.combatFrameWorkByTide)) {
      const activeVals = res.simActiveCombatFrameWorkByTide[k] ?? [];
      perfByTide[k] = {
        combatFrames: vals.length,
        frameWorkMs: computePercentiles(vals),
        simActiveCombatFrames: activeVals.length,
        simActiveFrameWorkMs: computePercentiles(activeVals),
        peakConcurrent: res.peakConcurrentByTide[k] ?? 0,
      };
    }
    const cdpHeapTimeline = [
      { frame: res.warmupFrames, tide: 1, usedMb: 40 },
      { frame: res.renderedFrames, tide: Math.max(1, res.finalTide), usedMb: 40 },
    ];
    const hasPerfHeap = res.heapTimeline.length > 0 && res.heapSamplesMb.length > 0;
    const perfHeapSummary = computeHeapSummary(res.heapTimeline);
    const cdpHeapSummary = computeHeapSummary(cdpHeapTimeline);
    const gameplay: PlaytestRunReport['gameplay'] = {
      outcome: res.outcome,
      turretId: 'ashrain',
      simTurretId: res.simTurretId ?? 'ashrain',
      policy: 'tactical',
      requestedSeed: res.reportedSeed ?? 20261221,
      seed: res.reportedSeed ?? 20261221,
      requestedStartTide: null,
      startTide: null,
      finalTide: res.finalTide,
      finalTick: res.finalTick,
      renderedFrames: res.renderedFrames,
      warmupFrames: res.warmupFrames,
      measuredFrames: res.measuredFrames,
      kills: res.kills,
      finalHp: res.finalHp,
      maxHp: res.maxHp,
      lastRunAshEarned: res.lastRunAshEarned,
      overheatCount: res.overheatCount,
      throttleDownCount: res.throttleDownCount,
      throttleUpCount: res.throttleUpCount,
      observedThrottleChanges: res.observedThrottleChanges,
      combatFrames: res.combatFrames,
      redlineFrames: res.redlineFrames,
      redlineFrameRatio:
        res.combatFrames > 0 ? Number((res.redlineFrames / res.combatFrames).toFixed(4)) : 0,
      overheatedFrames: res.overheatedFrames,
      overheatedFrameRatio:
        res.combatFrames > 0 ? Number((res.overheatedFrames / res.combatFrames).toFixed(4)) : 0,
      throttleTierFrames: res.throttleTierFrames,
      upgradesPickedCount: res.upgradesPicked.length,
      upgradesPicked: res.upgradesPicked,
      appliedUpgrades: res.appliedUpgrades,
      preAppliedUpgrades: res.preAppliedUpgrades,
      seenAshlingKinds: res.seenAshlingKinds,
      offeredCardIds: res.offeredCardIds,
      unrecognizedAshlingKinds: res.unrecognizedAshlingKinds,
      unrecognizedOfferedCardIds: res.unrecognizedOfferedCardIds,
      peakConcurrentByTide: res.peakConcurrentByTide,
      tideTimeline: res.tideTimeline,
      bossEncountered: res.bossEncountered,
      bossDisplayName: res.bossDisplayName,
      bossEncounters: res.bossEncounters,
      deathContext: res.deathContext,
      damageOverlapsPeak: res.damageOverlapsPeak,
      consoleErrorCount: 0,
      metaLoadStatus: res.metaLoadStatus,
      selectedTurretConfirmed: res.selectedTurretConfirmed,
      unlockedCardCount: res.unlockedCardCount,
    };
    return {
      schemaVersion: 1,
      timestampIso: '2026-12-21T04:00:00.000Z',
      url: 'http://127.0.0.1:16786/?playtest=1&seed=20261221&turret=ashrain',
      mode: 'normal',
      policy: 'tactical',
      noHitstop: false,
      ticksPerFrame: 1,
      environment: {
        gitCommit: '5d09af7c00000000000000000000000000000000',
        gitDirty: false,
        gameTreeHash: '5d09af7c00000000000000000000000000000000',
        gameDirty: false,
        qaHarnessTreeHash: '5d09af7c00000000000000000000000000000000',
        qaHarnessDirty: false,
        phaserMode: 'slim',
        phaserSlimHash: '0123456789abcdef',
        viteReusePath: 'preexisting',
        unlockAllCards: false,
        startTide: null,
        screenshotsEnabled: false,
        pace: 'uncapped',
        policy: 'tactical',
        policyVersion: 'test',
        chromeFlags: ['--headless=new'],
        chromeVersion: 'Chrome/131.0.0.0',
        rendererType: res.rendererType,
        webglVendor: res.webglVendor,
        webglRenderer: res.webglRenderer,
        viewport: {
          width: 540,
          height: 960,
          dpr: 1,
          mobile: false,
          backingWidth: res.viewportBackingWidth,
          backingHeight: res.viewportBackingHeight,
          textResolution: res.textResolution,
        },
        crossOriginIsolated: res.crossOriginIsolated,
        timerResolutionMs: res.timerResolutionMs,
        ...(effectiveReducedMotion !== undefined ? { reducedMotion: effectiveReducedMotion } : {}),
        mobileUserAgent: null,
        nodeVersion: process.version,
        platform: process.platform,
      },
      gameplay,
      difficultyGate: evaluateDifficultyGate(gameplay, 'normal'),
      performance: {
        wallDurationMs,
        combatWallDurationMs,
        screenshotPauseMs: res.screenshotPauseMs,
        warmupFrames: res.warmupFrames,
        measuredFrames: res.measuredFrames,
        hitstopFrozenFrames: res.hitstopFrozenFrames,
        hitstopFrozenFrameRatio: 0,
        effectiveFps,
        combatEffectiveFps,
        rafDtMs: rafDtStats,
        frameWorkMs: frameWorkStats,
        combatRafDtMs: combatRafStats,
        combatFrameWorkMs: combatFrameWorkStats,
        simActiveCombatFrameWorkMs: simActiveCombatFrameWorkStats,
        perfByTide,
        longTaskCount: 0,
        maxLongTaskMs: 0,
        bootLongTaskCount: 0,
        bootMaxLongTaskMs: 0,
        combatLongTaskCount: 0,
        combatMaxLongTaskMs: 0,
        combatLongTasks: [],
        heapSamplesMb: res.heapSamplesMb,
        heapTimeline: res.heapTimeline,
        heapPeakMb: hasPerfHeap ? perfHeapSummary.peakMb : cdpHeapSummary.peakMb,
        cdpJsHeapUsedMb: 40,
        cdpJsHeapTotalMb: 60,
        cdpPostGcStartMb: 40,
        cdpPostGcStartFrame: res.warmupFrames,
        cdpPostGcEndMb: 40,
        cdpPostGcEndFrame: res.renderedFrames,
        cdpRetainedDeltaMb: 0,
        cdpHeapTimeline,
        heapSummarySource: hasPerfHeap ? 'performance_memory' : 'cdp_timeline',
        heapSummary: hasPerfHeap ? perfHeapSummary : cdpHeapSummary,
        cdpHeapSummary,
      },
      screenshots: [],
      consoleErrors: [],
    };
  }

  it('records sticky observedReducedMotion across measured frames, transient mid-run flips, frame-0/early-defeat, warmup isolation, and legacy telemetry', () => {
    // (a) 100% accessibility.reducedMotion === true during measured frames
    {
      const res = driveR120Sandbox(
        (step) =>
          makeR120TelemetrySnapshot({
            tick: 100 + step,
            accessibility: {
              shakeEnabled: true,
              shakeIntensity: 1,
              flashEnabled: true,
              flashIntensity: 1,
              reducedMotion: true,
            },
          }),
        { mode: 'normal', maxFrames: 6, warmupFrames: 0 },
      );
      expect(res.measuredFrames).toBe(6);
      expect(res.observedReducedMotion).toBe(true);
    }

    // (b) Mid-run transient flip (reducedMotion: true on measured frame 3, reverting to false before run ends)
    {
      const res = driveR120Sandbox(
        (step) =>
          makeR120TelemetrySnapshot({
            tick: 100 + step,
            accessibility: {
              shakeEnabled: true,
              shakeIntensity: 1,
              flashEnabled: true,
              flashIntensity: 1,
              reducedMotion: step === 3,
            },
          }),
        { mode: 'normal', maxFrames: 6, warmupFrames: 0 },
      );
      expect(res.measuredFrames).toBe(6);
      expect(res.observedReducedMotion).toBe(true);
    }

    // (c) Normal full-FX run (accessibility.reducedMotion === false across all measured frames)
    {
      const res = driveR120Sandbox(
        (step) =>
          makeR120TelemetrySnapshot({
            tick: 100 + step,
            accessibility: {
              shakeEnabled: true,
              shakeIntensity: 1,
              flashEnabled: true,
              flashIntensity: 1,
              reducedMotion: false,
            },
          }),
        { mode: 'normal', maxFrames: 6, warmupFrames: 0 },
      );
      expect(res.measuredFrames).toBe(6);
      expect(res.observedReducedMotion).toBe(false);
    }

    // (d) Legacy telemetry lacking accessibility + malformed accessibility payloads -> null
    {
      const legacyRes = driveR120Sandbox(
        (step) => makeR120TelemetrySnapshot({ tick: 100 + step }),
        { mode: 'normal', maxFrames: 5, warmupFrames: 0 },
      );
      expect(legacyRes.measuredFrames).toBe(5);
      expect(legacyRes.observedReducedMotion).toBeNull();

      const nullA11yRes = driveR120Sandbox(
        (step) => makeR120TelemetrySnapshot({ tick: 100 + step, accessibility: null }),
        { mode: 'normal', maxFrames: 4, warmupFrames: 0 },
      );
      expect(nullA11yRes.observedReducedMotion).toBeNull();

      const nonBoolRes = driveR120Sandbox(
        (step) =>
          makeR120TelemetrySnapshot({
            tick: 100 + step,
            accessibility: { reducedMotion: 'true' },
          }),
        { mode: 'normal', maxFrames: 4, warmupFrames: 0 },
      );
      expect(nonBoolRes.observedReducedMotion).toBeNull();
    }

    // (e) Frame-0 / early-defeat (measuredFrames === 0), stress warmup isolation, & post-end settlement freeze
    {
      // Frame-0 __playtestGetResult() before any frame pumps
      const box = createR120HarnessSandbox({ mode: 'normal', maxFrames: 5, warmupFrames: 0 });
      box.setTelemetry(
        makeR120TelemetrySnapshot({
          tick: 0,
          accessibility: { reducedMotion: true },
        }),
      );
      const frame0Res = box.getResult();
      expect(frame0Res.measuredFrames).toBe(0);
      expect(frame0Res.observedReducedMotion).toBe(true);

      // Early frame-1 defeat (measuredFrames === 0)
      const earlyDefeatRes = driveR120Sandbox(
        (step) =>
          makeR120TelemetrySnapshot({
            tick: 10 + step,
            phase: step >= 1 ? 'defeat' : 'combat',
            hp: step >= 1 ? 0 : 10,
            accessibility: { reducedMotion: true },
            meta: {
              ash: 100,
              totalAshEarned: 100,
              selectedTurretId: 'ashrain',
              unlockedTurretCount: 6,
              unlockedCardCount: 6,
              loadStatus: 'ok',
              armoryOpen: false,
              lastRunAshEarned: 100,
              settlementOpen: step >= 1,
              settlementRollMs: step >= 3 ? 900 : 0,
              settlementRollComplete: step >= 3,
            },
          }),
        { mode: 'normal', maxFrames: 10, warmupFrames: 0 },
      );
      expect(earlyDefeatRes.outcome).toBe('defeat');
      expect(earlyDefeatRes.measuredFrames).toBe(0);
      expect(earlyDefeatRes.observedReducedMotion).toBe(true);

      // Stress warmup isolation: warmup-only true does not poison full-FX measured frames
      const warmupIsolatedRes = driveR120Sandbox(
        (step) =>
          makeR120TelemetrySnapshot({
            tick: 100 + step,
            accessibility: { reducedMotion: step <= 3 },
          }),
        { mode: 'stress', maxFrames: 5, warmupFrames: 3 },
      );
      expect(warmupIsolatedRes.warmupFrames).toBe(3);
      expect(warmupIsolatedRes.measuredFrames).toBe(5);
      expect(warmupIsolatedRes.observedReducedMotion).toBe(false);

      // Stress measured-frame transient flip: warmup false, measured frame 5 true, later false -> true
      const stressFlipRes = driveR120Sandbox(
        (step) =>
          makeR120TelemetrySnapshot({
            tick: 100 + step,
            accessibility: { reducedMotion: step === 5 },
          }),
        { mode: 'stress', maxFrames: 5, warmupFrames: 3 },
      );
      expect(stressFlipRes.measuredFrames).toBe(5);
      expect(stressFlipRes.observedReducedMotion).toBe(true);

      // Post-end settlement linger frame (wasInEndPhase === true) cannot poison full-FX measured combat
      const settlementFreezeRes = driveR120Sandbox(
        (step) => {
          const isDefeat = step >= 3;
          const isSettlementLinger = step >= 4;
          return makeR120TelemetrySnapshot({
            tick: 200 + step,
            phase: isDefeat ? 'defeat' : 'combat',
            hp: isDefeat ? 0 : 50,
            accessibility: { reducedMotion: isSettlementLinger },
            meta: {
              ash: 100,
              totalAshEarned: 100,
              selectedTurretId: 'ashrain',
              unlockedTurretCount: 6,
              unlockedCardCount: 6,
              loadStatus: 'ok',
              armoryOpen: false,
              lastRunAshEarned: 100,
              settlementOpen: isDefeat,
              settlementRollMs: step >= 5 ? 900 : 0,
              settlementRollComplete: step >= 5,
            },
          });
        },
        { mode: 'normal', maxFrames: 20, warmupFrames: 0 },
      );
      expect(settlementFreezeRes.outcome).toBe('defeat');
      expect(settlementFreezeRes.measuredFrames).toBe(2);
      expect(settlementFreezeRes.observedReducedMotion).toBe(false);

      // Final end-phase entry frame flip: frames 1..9 full-FX (false), flips to true on defeat entry frame 10
      const defeatEntryFlipRes = driveR120Sandbox(
        (step) => {
          const isDefeat = step >= 10;
          return makeR120TelemetrySnapshot({
            tick: 300 + step,
            phase: isDefeat ? 'defeat' : 'combat',
            hp: isDefeat ? 0 : 40,
            accessibility: { reducedMotion: step === 10 },
            meta: {
              ash: 100,
              totalAshEarned: 100,
              selectedTurretId: 'ashrain',
              unlockedTurretCount: 6,
              unlockedCardCount: 6,
              loadStatus: 'ok',
              armoryOpen: false,
              lastRunAshEarned: 100,
              settlementOpen: isDefeat,
              settlementRollMs: step >= 12 ? 900 : 0,
              settlementRollComplete: step >= 12,
            },
          });
        },
        { mode: 'normal', maxFrames: 20, warmupFrames: 0 },
      );
      expect(defeatEntryFlipRes.outcome).toBe('defeat');
      expect(defeatEntryFlipRes.measuredFrames).toBe(9);
      expect(defeatEntryFlipRes.observedReducedMotion).toBe(true);
    }
  });

  it('guards readReducedMotionFromTelemetry against prototype pollution, array payloads, throwing getters, and keeps frame-0/warmup __playtestGetResult reads pure', () => {
    // (a) Object.prototype pollution + array payload + throwing getters on accessibility/reducedMotion -> null
    {
      let protoA11yRes: HarnessResultPayload;
      try {
        Object.defineProperty(Object.prototype, 'accessibility', {
          value: { reducedMotion: true },
          configurable: true,
          writable: true,
          enumerable: true,
        });
        protoA11yRes = driveR120Sandbox(
          (step) => makeR120TelemetrySnapshot({ tick: 100 + step }),
          { mode: 'normal', maxFrames: 4, warmupFrames: 0 },
        );
      } finally {
        Reflect.deleteProperty(Object.prototype, 'accessibility');
      }
      expect(protoA11yRes.measuredFrames).toBe(4);
      expect(protoA11yRes.observedReducedMotion).toBeNull();

      let protoRmRes: HarnessResultPayload;
      try {
        Object.defineProperty(Object.prototype, 'reducedMotion', {
          value: true,
          configurable: true,
          writable: true,
          enumerable: true,
        });
        protoRmRes = driveR120Sandbox(
          (step) => makeR120TelemetrySnapshot({ tick: 100 + step, accessibility: {} }),
          { mode: 'normal', maxFrames: 4, warmupFrames: 0 },
        );
      } finally {
        Reflect.deleteProperty(Object.prototype, 'reducedMotion');
      }
      expect(protoRmRes.measuredFrames).toBe(4);
      expect(protoRmRes.observedReducedMotion).toBeNull();

      let protoBothRes: HarnessResultPayload;
      try {
        Object.defineProperty(Object.prototype, 'accessibility', {
          value: { reducedMotion: true },
          configurable: true,
          writable: true,
          enumerable: true,
        });
        Object.defineProperty(Object.prototype, 'reducedMotion', {
          value: true,
          configurable: true,
          writable: true,
          enumerable: true,
        });
        protoBothRes = driveR120Sandbox(
          (step) => makeR120TelemetrySnapshot({ tick: 100 + step }),
          { mode: 'normal', maxFrames: 3, warmupFrames: 0 },
        );
      } finally {
        Reflect.deleteProperty(Object.prototype, 'accessibility');
        Reflect.deleteProperty(Object.prototype, 'reducedMotion');
      }
      expect(protoBothRes.measuredFrames).toBe(3);
      expect(protoBothRes.observedReducedMotion).toBeNull();

      // Array telemetry payload at frame 0 with own accessibility.reducedMotion=true -> null
      const arrayTelemetryBox = createR120HarnessSandbox({
        mode: 'normal',
        maxFrames: 4,
        warmupFrames: 0,
      });
      const arrayPayload = Object.assign([], { accessibility: { reducedMotion: true } });
      arrayTelemetryBox.setTelemetryGetter(
        () => arrayPayload as unknown as R120TelemetrySnapshot,
      );
      expect(arrayTelemetryBox.getResult().observedReducedMotion).toBeNull();

      // Throwing own getter on telemetry.accessibility -> null without throwing
      const throwingA11yRes = driveR120Sandbox(
        (step) => {
          const snap = makeR120TelemetrySnapshot({ tick: 100 + step });
          Object.defineProperty(snap, 'accessibility', {
            enumerable: true,
            configurable: true,
            get(): never {
              throw new Error('accessibility getter failure');
            },
          });
          return snap;
        },
        { mode: 'normal', maxFrames: 4, warmupFrames: 0 },
      );
      expect(throwingA11yRes.measuredFrames).toBe(4);
      expect(throwingA11yRes.observedReducedMotion).toBeNull();

      // Throwing own getter on telemetry.accessibility.reducedMotion -> null without throwing
      const throwingRmRes = driveR120Sandbox(
        (step) => {
          const a11y: { readonly reducedMotion?: unknown } = {};
          Object.defineProperty(a11y, 'reducedMotion', {
            enumerable: true,
            configurable: true,
            get(): never {
              throw new Error('reducedMotion getter failure');
            },
          });
          return makeR120TelemetrySnapshot({ tick: 100 + step, accessibility: a11y });
        },
        { mode: 'normal', maxFrames: 4, warmupFrames: 0 },
      );
      expect(throwingRmRes.measuredFrames).toBe(4);
      expect(throwingRmRes.observedReducedMotion).toBeNull();
    }

    // (b) Pure frame-0 & warmup __playtestGetResult() reads do NOT mutate sticky latch + throw-safe frame-0 fallback
    {
      // Frame-0 read with reducedMotion=true returns true, then 5 full-FX measured frames return false
      const frame0Box = createR120HarnessSandbox({
        mode: 'normal',
        maxFrames: 5,
        warmupFrames: 0,
      });
      frame0Box.setTelemetry(
        makeR120TelemetrySnapshot({ tick: 0, accessibility: { reducedMotion: true } }),
      );
      const frame0Snap = frame0Box.getResult();
      expect(frame0Snap.measuredFrames).toBe(0);
      expect(frame0Snap.observedReducedMotion).toBe(true);

      let frame0Step = 0;
      const frame0Loop = (): void => {
        frame0Step += 1;
        frame0Box.advanceWallMs(2);
        frame0Box.setTelemetry(
          makeR120TelemetrySnapshot({
            tick: 100 + frame0Step,
            accessibility: { reducedMotion: false },
          }),
        );
        frame0Box.registerGameRaf(frame0Loop);
      };
      frame0Box.registerGameRaf(frame0Loop);
      let frame0Cursor = 0;
      for (let i = 0; i < 30; i += 1) {
        if (!frame0Box.pumpOneNativeRaf()) break;
        while (frame0Cursor < frame0Box.notifications.length) {
          const n = frame0Box.notifications[frame0Cursor]!;
          frame0Cursor += 1;
          if (n['type'] === 'warmup-complete' || n['type'] === 'end-phase-enter') {
            frame0Box.resumeFromPause();
          }
        }
        if (frame0Box.notifications.some((n) => n['type'] === 'done')) break;
      }
      const afterFrame0Res = frame0Box.getResult();
      expect(afterFrame0Res.measuredFrames).toBe(5);
      expect(afterFrame0Res.observedReducedMotion).toBe(false);

      // Warmup-phase __playtestGetResult() with reducedMotion=true returns true, then 5 full-FX measured frames return false
      const warmupBox = createR120HarnessSandbox({
        mode: 'stress',
        maxFrames: 5,
        warmupFrames: 3,
      });
      let warmupStep = 0;
      warmupBox.setTelemetry(
        makeR120TelemetrySnapshot({ tick: 50, accessibility: { reducedMotion: true } }),
      );
      const warmupLoop = (): void => {
        warmupStep += 1;
        warmupBox.advanceWallMs(2);
        warmupBox.setTelemetry(
          makeR120TelemetrySnapshot({
            tick: 100 + warmupStep,
            accessibility: { reducedMotion: warmupStep <= 3 },
          }),
        );
        warmupBox.registerGameRaf(warmupLoop);
      };
      warmupBox.registerGameRaf(warmupLoop);
      let warmupCursor = 0;
      let warmupSnapObserved: boolean | null | undefined;
      for (let i = 0; i < 30; i += 1) {
        if (!warmupBox.pumpOneNativeRaf()) break;
        while (warmupCursor < warmupBox.notifications.length) {
          const n = warmupBox.notifications[warmupCursor]!;
          warmupCursor += 1;
          if (n['type'] === 'warmup-complete') {
            const warmupSnap = warmupBox.getResult();
            expect(warmupSnap.warmupFrames).toBe(3);
            expect(warmupSnap.measuredFrames).toBe(0);
            warmupSnapObserved = warmupSnap.observedReducedMotion;
            warmupBox.resumeFromPause();
          }
        }
        if (warmupBox.notifications.some((n) => n['type'] === 'done')) break;
      }
      expect(warmupSnapObserved).toBe(true);
      const afterWarmupRes = warmupBox.getResult();
      expect(afterWarmupRes.warmupFrames).toBe(3);
      expect(afterWarmupRes.measuredFrames).toBe(5);
      expect(afterWarmupRes.observedReducedMotion).toBe(false);

      // Throwing window.__ashtideTelemetry at frame 0 returns observedReducedMotion === null without throwing
      const throwingBootBox = createR120HarnessSandbox({
        mode: 'normal',
        maxFrames: 5,
        warmupFrames: 0,
      });
      throwingBootBox.setTelemetryGetter(() => {
        throw new Error('telemetry getter crashed at frame 0');
      });
      const throwingBootRes = throwingBootBox.getResult();
      expect(throwingBootRes.measuredFrames).toBe(0);
      expect(throwingBootRes.observedReducedMotion).toBeNull();
    }
  });

  it('resolves effective reducedMotion across probe/harness matrix and flags scene-active reducedMotion as incomparable in evaluateComparableMultiRunSpread', () => {
    // (a) Scene reducedMotion active while OS matchMedia probe is false -> true
    expect(resolveEffectiveReducedMotion(false, true)).toBe(true);

    // (b) Post-run emulation probe timed out / failed (undefined) -> falls back to harness telemetry
    expect(resolveEffectiveReducedMotion(undefined, true)).toBe(true);
    expect(resolveEffectiveReducedMotion(undefined, false)).toBe(false);
    expect(resolveEffectiveReducedMotion(undefined, null)).toBeUndefined();
    expect(resolveEffectiveReducedMotion(undefined, undefined)).toBeUndefined();

    // (c) OS matchMedia probe true -> always true regardless of harness observation
    expect(resolveEffectiveReducedMotion(true, true)).toBe(true);
    expect(resolveEffectiveReducedMotion(true, false)).toBe(true);
    expect(resolveEffectiveReducedMotion(true, null)).toBe(true);
    expect(resolveEffectiveReducedMotion(true, undefined)).toBe(true);

    // (d) Full-FX probe false + non-true harness observation -> false
    expect(resolveEffectiveReducedMotion(false, false)).toBe(false);
    expect(resolveEffectiveReducedMotion(false, null)).toBe(false);
    expect(resolveEffectiveReducedMotion(false, undefined)).toBe(false);

    // (e) End-to-end comparability check via evaluateComparableMultiRunSpread
    const makeComparableEndToEndFrame = (step: number, reducedMotion: boolean) => {
      const isDefeat = step >= 7;
      return makeR120TelemetrySnapshot({
        tick: 100 + step,
        phase: isDefeat ? 'defeat' : 'combat',
        hp: isDefeat ? 0 : 80,
        accessibility: { reducedMotion },
        meta: {
          ash: 100,
          totalAshEarned: 100,
          selectedTurretId: 'ashrain',
          unlockedTurretCount: 6,
          unlockedCardCount: 6,
          loadStatus: 'ok',
          armoryOpen: false,
          lastRunAshEarned: 100,
          settlementOpen: isDefeat,
          settlementRollMs: step >= 9 ? 900 : 0,
          settlementRollComplete: step >= 9,
        },
      });
    };
    const baselineRes = driveR120Sandbox(
      (step) => makeComparableEndToEndFrame(step, false),
      { mode: 'normal', maxFrames: 30, warmupFrames: 0 },
    );
    const sceneReducedMotionRes = driveR120Sandbox(
      (step) => makeComparableEndToEndFrame(step, step === 3),
      { mode: 'normal', maxFrames: 30, warmupFrames: 0 },
    );
    expect(baselineRes.outcome).toBe('defeat');
    expect(sceneReducedMotionRes.outcome).toBe('defeat');
    expect(baselineRes.observedReducedMotion).toBe(false);
    expect(sceneReducedMotionRes.observedReducedMotion).toBe(true);

    const baselineReport = buildR120ComparableReport(baselineRes, false);
    const sceneReducedMotionReport = buildR120ComparableReport(sceneReducedMotionRes, false);
    const timedOutProbeFullFxReport = buildR120ComparableReport(baselineRes, undefined);

    expect(baselineReport.environment.reducedMotion).toBe(false);
    expect(sceneReducedMotionReport.environment.reducedMotion).toBe(true);
    expect(timedOutProbeFullFxReport.environment.reducedMotion).toBe(false);
    expect(validateCoreSingleRunProvenance(baselineReport, 'baseline')).toEqual([]);
    expect(validateCoreSingleRunProvenance(sceneReducedMotionReport, 'scene-rm')).toEqual([]);
    expect(validateCoreSingleRunProvenance(timedOutProbeFullFxReport, 'probe-timeout')).toEqual([]);

    const mismatchSpread = evaluateComparableMultiRunSpread([
      baselineReport,
      sceneReducedMotionReport,
    ]);
    expect(mismatchSpread.comparable).toBe(false);
    expect(
      mismatchSpread.issues.some((issue) => issue.includes('environment.reducedMotion mismatch')),
    ).toBe(true);
    expect(
      mismatchSpread.issues.some((issue) => issue.includes('environment.reducedMotion=true')),
    ).toBe(true);

    const probeFallbackSpread = evaluateComparableMultiRunSpread([
      baselineReport,
      timedOutProbeFullFxReport,
    ]);
    expect(probeFallbackSpread.comparable).toBe(true);
    expect(probeFallbackSpread.issues).toEqual([]);
  });
});
