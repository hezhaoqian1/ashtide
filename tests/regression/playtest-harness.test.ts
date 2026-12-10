import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { stripTypeScriptTypes } from 'node:module';
import { createServer as createNetServer, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createContext, Script } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { UPGRADE_CARDS } from '../../src/data/cards.ts';
import {
  ALL_UPGRADE_CARDS,
  BATCH3A_CARD_BY_ID,
  BATCH3A_EXPANSION_CARDS,
  BATCH3B_CARD_BY_ID,
  BATCH3B_EXPANSION_CARDS,
  EXPANSION_CARD_BY_ID,
} from '../../src/data/cardsExpansion.ts';
import {
  computeSurvivalFireRateMultExpansion,
  getCryoHotFireRateMultExpansion,
} from '../../src/sim/cardsExpansion.ts';
import {
  ASHLING_ELITE_AFFIX_BY_ID,
  EXPANSION_ASHLINGS,
  EXPANSION_ASHLING_BY_ID,
  EXPANSION_ELITE_VARIANTS,
} from '../../src/data/ashlingsExpansion.ts';
import { ASHLINGS } from '../../src/data/enemies.ts';
import { TIDEBRINGERS, TIDEBRINGER_BY_ID } from '../../src/data/tidebringers.ts';
import { FIELD_TUNINGS } from '../../src/data/tunings.ts';
import { TURRETS, TURRET_BY_ID } from '../../src/data/turrets.ts';
import type { TurretId } from '../../src/data/types.ts';
import {
  META_CARD_UNLOCKS,
  META_GATED_CARD_IDS,
  STARTER_CARD_IDS,
  resolveUnlockedUpgradeCards,
} from '../../src/meta/catalog.ts';
import { loadMetaSave } from '../../src/meta/storage.ts';
import { MetaProgressionStore } from '../../src/meta/store.ts';
import { META_SAVE_SCHEMA_VERSION, type StorageLike } from '../../src/meta/types.ts';
import { applyEliteAffixToSpec } from '../../src/sim/ashlings.ts';
import {
  FIXED_DT_MS,
  ROAD_TO_WORLD_SCALE,
  THROTTLE_TIERS,
  TURRET_X,
  TURRET_Y,
} from '../../src/sim/constants.ts';
import {
  computeFlareSkitterPounceSpeedMult,
  createSimState,
  stepSim,
} from '../../src/sim/engine.ts';
import { getBossEngageY, makeDataAsherSpec, spawnAsherFromSpec } from '../../src/sim/tide.ts';
import { getActiveTidebringerRuleOverride } from '../../src/sim/tidebringer.ts';
import { turretDefToCreateSimOptions } from '../../src/sim/turretAdapter.ts';
import {
  ALL_IMPLEMENTED_UPGRADE_CARDS,
  EXPANSION_IMPLEMENTED_CARDS,
  IMPLEMENTED_UPGRADE_CARDS,
  applyFieldTuning,
  applyUpgradeCard,
} from '../../src/sim/upgrades.ts';
import {
  buildCardConflictMap,
  buildCardExcludedTurretsMap,
  createBotPolicyRuntime,
} from '../../tools/playtest/bot-policy.ts';
import {
  buildBrowserHarnessScript,
  computeVirtualNowMs,
  readLiveBotCardConstants,
  type BrowserHarnessConfig,
} from '../../tools/playtest/browser-harness.ts';
import {
  CdpClient,
  MIN_VALID_SCREENSHOT_BYTES,
  waitForPageTarget,
} from '../../tools/playtest/cdp.ts';
import {
  formatCliUsage,
  formatRunSummary,
  parseCliArgs,
  validateRunReport,
} from '../../tools/playtest/cli.ts';
import {
  LIVE_CARD_POOL_COUNTS,
  PLAYTEST_TURRET_IDS,
  buildPlaytestMetaStoragePayload,
} from '../../tools/playtest/meta-seed.ts';
import {
  launchHeadlessChrome,
  parseDevToolsPortFromStderr,
  probeAshtideHttp,
  waitForPortClosed,
} from '../../tools/playtest/process-manager.ts';
import {
  DEFAULT_NORMAL_MAX_FRAMES,
  DEFAULT_STRESS_MAX_FRAMES,
  DEFAULT_STRESS_WARMUP_FRAMES,
  buildPlaytestUrl,
  captureEndPhaseHeapSnapshot,
  computeHitstopFrozenFrameRatio,
  finalizeEndHeapBeforeGetResult,
  formatBootTimeoutMessage,
  handleScreenshotBridgeEvent,
  getProjectRoot,
  normalizeRunOptions,
  readGitMetadata,
} from '../../tools/playtest/runner.ts';
import {
  compareDeterminism,
  computeHeapSummary,
  evaluateDifficultyGate,
  evaluatePolicyPairGate,
} from '../../tools/playtest/stats.ts';
import viteQaConfig, { createViteQaConfig } from '../../tools/playtest/vite-qa.config.ts';
import type {
  HarnessResultPayload,
  PlaytestRunReport,
  TelemetryAsherSnapshot,
  TelemetrySnapshot,
  TelemetryUpgradeChoice,
} from '../../tools/playtest/types.ts';

function createMemoryStorage(): StorageLike {
  const store = new Map<string, string>();
  return {
    getItem(key: string): string | null {
      return store.get(key) ?? null;
    },
    setItem(key: string, value: string): void {
      store.set(key, value);
    },
    removeItem(key: string): void {
      store.delete(key);
    },
  };
}

function makeAsher(overrides: Partial<TelemetryAsherSnapshot> = {}): TelemetryAsherSnapshot {
  const simX = overrides.simX ?? 270;
  const simY = overrides.simY ?? 360;
  return {
    id: overrides.id ?? 1,
    kind: overrides.kind ?? 'ash-dragger',
    name: overrides.name ?? '痂灰蠕者',
    isBoss: overrides.isBoss ?? false,
    formIndex: overrides.formIndex ?? 0,
    x: overrides.x ?? simX,
    y: overrides.y ?? simY,
    simX,
    simY,
    radius: overrides.radius ?? 17,
    hp: overrides.hp ?? 30,
    maxHp: overrides.maxHp ?? 30,
    shield: overrides.shield ?? 0,
    telegraphKind: overrides.telegraphKind ?? null,
    flashing: overrides.flashing ?? false,
    ...(overrides.invulnerable !== undefined ? { invulnerable: overrides.invulnerable } : {}),
    ...(overrides.summonerBossId !== undefined ? { summonerBossId: overrides.summonerBossId } : {}),
    ...(overrides.shieldTetherActive !== undefined
      ? { shieldTetherActive: overrides.shieldTetherActive }
      : {}),
  };
}

function makeSampleRunReport(overrides?: {
  readonly mode?: 'normal' | 'stress';
  readonly ticksPerFrame?: number;
  readonly policy?: 'tactical' | 'dumb';
  readonly noHitstop?: boolean;
  readonly environment?: Partial<PlaytestRunReport['environment']>;
  readonly gameplay?: Partial<PlaytestRunReport['gameplay']>;
  readonly screenshots?: PlaytestRunReport['screenshots'];
  readonly consoleErrors?: PlaytestRunReport['consoleErrors'];
}): PlaytestRunReport {
  const makeFrameStats = (count: number) =>
    count > 0
      ? { count, min: 1, avg: 2, p50: 2, p95: 3, p99: 4, max: 5 }
      : { count: 0, min: 0, avg: 0, p50: 0, p95: 0, p99: 0, max: 0 };
  const mode = overrides?.mode ?? 'normal';
  const policy = overrides?.policy ?? 'tactical';
  const sampleTurret = overrides?.gameplay?.turretId ?? 'ashrain';
  const combatFrames = overrides?.gameplay?.combatFrames ?? 28000;
  const measuredFrames = overrides?.gameplay?.measuredFrames ?? Math.max(32000, combatFrames);
  const targetRedlineRatio = overrides?.gameplay?.redlineFrameRatio ?? 0.75;
  const derivedRedlineFrames =
    overrides?.gameplay?.redlineFrames ??
    Math.min(combatFrames, Math.max(0, Math.round(combatFrames * targetRedlineRatio)));
  const derivedRedlineFrameRatio =
    overrides?.gameplay?.redlineFrameRatio ??
    (combatFrames > 0 ? Number((derivedRedlineFrames / combatFrames).toFixed(4)) : 0);
  const derivedThrottleTierFrames: readonly [number, number, number, number] =
    overrides?.gameplay?.throttleTierFrames ??
    (combatFrames === 28000 ? [4000, 18000, 5000, 1000] : [0, combatFrames, 0, 0]);
  const hitstopFrozenFrames = 0;
  const gameplay: PlaytestRunReport['gameplay'] = {
    outcome: 'victory',
    turretId: sampleTurret,
    simTurretId: mode === 'stress' ? 'autocannon' : sampleTurret,
    policy,
    requestedSeed: 424242,
    seed: 424242,
    requestedStartTide: null,
    startTide: null,
    finalTide: 20,
    finalTick: 32000,
    renderedFrames: measuredFrames,
    warmupFrames: 0,
    measuredFrames,
    kills: 420,
    finalHp: overrides?.gameplay?.outcome === 'defeat' ? 0 : 96,
    maxHp: 126,
    lastRunAshEarned: 185,
    overheatCount: 0,
    throttleDownCount: 12,
    throttleUpCount: 14,
    observedThrottleChanges: 26,
    combatFrames,
    redlineFrames: derivedRedlineFrames,
    redlineFrameRatio: derivedRedlineFrameRatio,
    overheatedFrames: 0,
    overheatedFrameRatio: 0,
    throttleTierFrames: derivedThrottleTierFrames,
    upgradesPickedCount: 0,
    upgradesPicked: [],
    appliedUpgrades: [],
    preAppliedUpgrades: [],
    seenAshlingKinds: {},
    offeredCardIds: {},
    unrecognizedAshlingKinds: [],
    unrecognizedOfferedCardIds: [],
    peakConcurrentByTide: { '1': 12, '5': 18 },
    tideTimeline: [
      {
        tide: 1,
        startTick: 1,
        endTick: 1200,
        hpStart: 126,
        hpEnd: 126,
        hpLost: 0,
        killsInTide: 18,
        overheatsInTide: 0,
        peakConcurrent: 12,
        combatFrames: 1100,
        redlineFrames: 825,
        overheatedFrames: 0,
        throttleTierFrames: [100, 700, 200, 100],
      },
    ],
    bossEncountered: true,
    bossDisplayName: '铁脊执潮者',
    bossEncounters: [
      {
        tide: 5,
        displayName: '铁脊执潮者',
        firstSeenTick: 6100,
        defeatedTick: 7200,
        defeated: true,
        minHpRatio: 0,
        maxFormSeen: 3,
      },
    ],
    deathContext: null,
    damageOverlapsPeak: 0,
    consoleErrorCount: 0,
    metaLoadStatus: 'ok',
    selectedTurretConfirmed: sampleTurret,
    unlockedCardCount: 16,
    ...overrides?.gameplay,
  };
  return {
    schemaVersion: 1,
    timestampIso: '2026-11-30T00:00:00.000Z',
    url: 'http://127.0.0.1:16786/?seed=424242',
    mode,
    policy,
    noHitstop: overrides?.noHitstop ?? false,
    ticksPerFrame: overrides?.ticksPerFrame ?? 1,
    environment: {
      gitCommit: 'cccee9a',
      gitDirty: false,
      gameTreeHash: 'abcdef123456-12345678',
      gameDirty: false,
      qaHarnessTreeHash: '9876543210ab',
      qaHarnessDirty: false,
      unlockAllCards: false,
      startTide: null,
      screenshotsEnabled: true,
      pace: 'fast',
      policy,
      policyVersion: policy === 'tactical' ? 'tactical-v2' : 'dumb-v1',
      chromeFlags: ['--headless=new'],
      chromeVersion: 'HeadlessChrome/132.0.0.0',
      rendererType: 'webgl2',
      webglVendor: 'Google Inc.',
      webglRenderer: 'ANGLE',
      viewport: {
        width: 1280,
        height: 720,
        dpr: 1,
        backingWidth: 540,
        backingHeight: 960,
        textResolution: 2,
      },
      crossOriginIsolated: true,
      timerResolutionMs: 0.005,
      nodeVersion: 'v26.0.0',
      platform: 'win32',
      ...overrides?.environment,
    },
    gameplay,
    difficultyGate: evaluateDifficultyGate(gameplay, mode),
    performance: {
      wallDurationMs: 12000,
      combatWallDurationMs: 11800,
      screenshotPauseMs: 0,
      warmupFrames: 0,
      measuredFrames: gameplay.measuredFrames,
      hitstopFrozenFrames,
      hitstopFrozenFrameRatio: 0,
      effectiveFps: Math.round(((gameplay.measuredFrames * 1000) / 12000) * 100) / 100,
      combatEffectiveFps:
        gameplay.combatFrames > 1
          ? 500
          : Math.round(
              (((gameplay.combatFrames > 0 ? gameplay.combatFrames : gameplay.measuredFrames) * 1000) /
                11800) *
                100,
            ) / 100,
      rafDtMs: makeFrameStats(Math.max(0, gameplay.measuredFrames - 1)),
      frameWorkMs: makeFrameStats(gameplay.measuredFrames),
      combatRafDtMs: makeFrameStats(Math.max(0, gameplay.combatFrames - 1)),
      combatFrameWorkMs: makeFrameStats(gameplay.combatFrames),
      simActiveCombatFrameWorkMs: makeFrameStats(Math.max(0, gameplay.combatFrames - hitstopFrozenFrames)),
      perfByTide: {
        '1': {
          combatFrames: gameplay.combatFrames,
          frameWorkMs: makeFrameStats(gameplay.combatFrames),
          simActiveCombatFrames: Math.max(0, gameplay.combatFrames - hitstopFrozenFrames),
          simActiveFrameWorkMs: makeFrameStats(Math.max(0, gameplay.combatFrames - hitstopFrozenFrames)),
          peakConcurrent: 12,
        },
      },
      longTaskCount: 0,
      maxLongTaskMs: 0,
      bootLongTaskCount: 0,
      bootMaxLongTaskMs: 0,
      combatLongTaskCount: 0,
      combatMaxLongTaskMs: 0,
      combatLongTasks: [],
      heapSamplesMb: [40, 41],
      heapTimeline: [
        { frame: 60, usedMb: 40 },
        { frame: 120, usedMb: 41 },
      ],
      heapPeakMb: 41,
      cdpJsHeapUsedMb: 41,
      cdpJsHeapTotalMb: 64,
      cdpPostGcStartMb: 38,
      cdpPostGcStartFrame: 0,
      cdpPostGcEndMb: 39,
      cdpPostGcEndFrame: 32000,
      cdpRetainedDeltaMb: 1,
      cdpHeapTimeline: [
        { frame: 600, tide: 1, usedMb: 40 },
        { frame: 1200, tide: 1, usedMb: 41 },
      ],
      heapSummarySource: 'performance_memory',
      heapSummary: {
        startMb: 40,
        peakMb: 41,
        endMb: 41,
        slopeMbPer1kFrames: null,
      },
      cdpHeapSummary: {
        startMb: 40,
        peakMb: 41,
        endMb: 41,
        slopeMbPer1kFrames: null,
      },
    },
    screenshots: overrides?.screenshots ?? [
      {
        key: 'early-combat',
        path: 'D:\\learn-data\\.tmp\\early-combat.png',
        frame: 180,
        tick: 180,
        tide: 1,
        phase: 'combat',
        bytes: 48_000,
      },
    ],
    consoleErrors: overrides?.consoleErrors ?? [],
  };
}

function runRealSimThrottleTrial(options: {
  readonly turretId: TurretId;
  readonly policy: 'tactical' | 'dumb';
  readonly cardIds?: readonly string[];
  readonly tuningIds?: readonly string[];
  readonly hpRatio?: number;
  readonly targetY?: (tick: number) => number;
  readonly totalTicks: number;
}): {
  readonly overheatCount: number;
  readonly redlineTicks: number;
  readonly tier0Ticks: number;
  readonly tier3Ticks: number;
  readonly redlineRatio: number;
  readonly tier0Ratio: number;
  readonly tier3Ratio: number;
  readonly totalTicks: number;
  readonly shiftCount: number;
  readonly bouncePairs: number;
  readonly ventBarrierHp: number;
  readonly peakVentBarrierHp: number;
  readonly ventBarrierCycles: number;
  readonly ventBarrierHoldTicks: number;
} {
  const bot = createBotPolicyRuntime(readLiveBotCardConstants());
  const controller = bot.createControllerState();
  const def = TURRET_BY_ID[options.turretId];
  const adapted = turretDefToCreateSimOptions(def);
  const sim = createSimState(20261129, {
    ...adapted,
    enableUpgrades: false,
    maxHp: adapted.maxHp * 10,
  });

  const cardIds = options.cardIds ?? [];
  for (let i = 0; i < cardIds.length; i += 1) {
    expect(applyUpgradeCard(sim, cardIds[i]!), `card ${cardIds[i]} failed to apply`).toBe(true);
  }
  const tuningIds = options.tuningIds ?? [];
  for (let i = 0; i < tuningIds.length; i += 1) {
    expect(applyFieldTuning(sim, tuningIds[i]!), `tuning ${tuningIds[i]} failed to apply`).toBe(true);
  }
  if (options.hpRatio !== undefined) {
    sim.hp = Math.max(1, Math.round(sim.maxHp * options.hpRatio));
  }
  const allAppliedIds = [...cardIds, ...tuningIds];

  let overheatCount = 0;
  let prevOverheated = false;
  let redlineTicks = 0;
  let tier0Ticks = 0;
  let tier3Ticks = 0;
  let shiftCount = 0;
  let bouncePairs = 0;
  let lastUpTick = -1000;
  let peakVentBarrierHp = 0;
  let ventBarrierCycles = 0;
  let ventBarrierHoldTicks = 0;
  let prevVentActive = false;

  for (let i = 0; i < options.totalTicks; i += 1) {
    const yNow = options.targetY ? options.targetY(sim.tick) : 340;
    // Keep a durable engageable target directly ahead on the highway so firing runs continuously
    if (sim.ashers.length === 0) {
      spawnAsherFromSpec(
        sim,
        {
          id: 'slag-carapace',
          name: '熔甲重灰',
          archetype: 'armored',
          maxHp: 500_000,
          maxShield: 0,
          armor: 0,
          speed: 0,
          radius: 20,
          contactDamage: 0,
          reward: 0,
          kbResist: 1,
        },
        TURRET_X,
        [],
        yNow,
      );
    } else {
      const target = sim.ashers[0]!;
      target.x = TURRET_X;
      target.y = yNow;
      target.hp = 500_000;
    }

    const ashersSnap: TelemetryAsherSnapshot[] = sim.ashers.map((a) => ({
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
      flashing: false,
    }));

    const throttleDecision = bot.decideThrottleAction(
      options.policy,
      options.turretId,
      {
        tick: sim.tick,
        tide: sim.tide,
        hitstopMs: 0,
        hp: sim.hp,
        maxHp: sim.maxHp,
        hasEngageable: true,
        ashers: ashersSnap,
        turret: {
          heat: sim.turret.heat,
          maxHeat: sim.turret.spec.maxHeat,
          overheated: sim.turret.overheated,
          throttleTier: sim.turret.throttleTier,
          inRedlineZone: sim.turret.inRedlineZone,
        },
      },
      controller,
      allAppliedIds,
    );
    if (!prevVentActive && controller.ventBarrierCycleActive) {
      ventBarrierCycles += 1;
    }
    if (controller.ventBarrierCycleActive && throttleDecision.holdFire) {
      ventBarrierHoldTicks += 1;
    }
    prevVentActive = controller.ventBarrierCycleActive;

    const throttleDelta =
      throttleDecision.action === 'down' ? -1 : throttleDecision.action === 'up' ? 1 : 0;
    if (throttleDelta !== 0) {
      shiftCount += 1;
      if (throttleDelta === 1) {
        lastUpTick = sim.tick;
      } else if (throttleDelta === -1 && sim.tick - lastUpTick <= 3) {
        bouncePairs += 1;
      }
    }

    stepSim(sim, {
      aimX: TURRET_X,
      aimY: yNow,
      holdFire: !throttleDecision.holdFire,
      throttleDelta,
    });

    if (!prevOverheated && sim.turret.overheated) {
      overheatCount += 1;
    }
    prevOverheated = sim.turret.overheated;
    if (sim.turret.inRedlineZone && !sim.turret.overheated) {
      redlineTicks += 1;
    }
    if (sim.turret.throttleTier === 0) {
      tier0Ticks += 1;
    }
    if (sim.turret.throttleTier === 3) {
      tier3Ticks += 1;
    }
    if (sim.cardMods.ventBarrierHp > peakVentBarrierHp) {
      peakVentBarrierHp = sim.cardMods.ventBarrierHp;
    }
  }

  return {
    overheatCount,
    redlineTicks,
    tier0Ticks,
    tier3Ticks,
    redlineRatio: options.totalTicks > 0 ? redlineTicks / options.totalTicks : 0,
    tier0Ratio: options.totalTicks > 0 ? tier0Ticks / options.totalTicks : 0,
    tier3Ratio: options.totalTicks > 0 ? tier3Ticks / options.totalTicks : 0,
    totalTicks: options.totalTicks,
    shiftCount,
    bouncePairs,
    ventBarrierHp: sim.cardMods.ventBarrierHp,
    peakVentBarrierHp,
    ventBarrierCycles,
    ventBarrierHoldTicks,
  };
}

describe('Playtest Harness Regression Suite', () => {
  describe('1. Meta-seed v2 schema compatibility', () => {
    it('seeds valid checksummed v2 envelopes for all 6 turrets with onboarding completed', () => {
      expect(PLAYTEST_TURRET_IDS).toHaveLength(6);

      for (const turretId of PLAYTEST_TURRET_IDS) {
        const payload = buildPlaytestMetaStoragePayload(turretId);
        const storage = createMemoryStorage();
        storage.setItem(payload.primaryKey, payload.serializedEnvelope);
        storage.setItem(payload.backupKey, payload.serializedEnvelope);

        const loaded = loadMetaSave(storage);
        expect(loaded.status).toBe('ok');
        expect(loaded.data.schemaVersion).toBe(META_SAVE_SCHEMA_VERSION);
        expect(loaded.data.selectedTurretId).toBe(turretId);
        expect(loaded.data.unlockedTurretIds).toHaveLength(6);
        for (const expectedId of PLAYTEST_TURRET_IDS) {
          expect(loaded.data.unlockedTurretIds).toContain(expectedId);
        }
        expect(loaded.data.bonusLevels).toEqual({
          hull_reinforce: 0,
          barrel_calibration: 0,
          cooling_manifold: 0,
          ash_salvage: 0,
        });
        expect(loaded.data.onboarding).toEqual({
          completed: true,
          aimed: true,
          shiftedThrottle: true,
          pickedCard: true,
        });
      }
    });
  });

  describe('2. Bot policy C1-1 (Invulnerable Boss, Engagement & Aim Clamping)', () => {
    const bot = createBotPolicyRuntime(readLiveBotCardConstants());

    it('treats entering and invulnerable Bosses as non-engageable, and regular enemies past TOP_ENGAGE_Y as engageable', () => {
      const enteringBoss = makeAsher({
        id: 10,
        isBoss: true,
        simY: 110,
        radius: 44,
        hp: 560,
      });
      const invulnerableBoss = makeAsher({
        id: 11,
        isBoss: true,
        simY: 320,
        radius: 44,
        hp: 300,
        invulnerable: true,
      });
      const activeBoss = makeAsher({
        id: 12,
        isBoss: true,
        simY: 160,
        radius: 44,
        hp: 560,
      });
      const peekingRegular = makeAsher({
        id: 13,
        isBoss: false,
        simY: 60,
        radius: 20,
        hp: 30,
      });
      const offscreenRegular = makeAsher({
        id: 14,
        isBoss: false,
        simY: 50,
        radius: 20,
        hp: 30,
      });

      expect(bot.isEngageableAsher(enteringBoss)).toBe(false);
      expect(bot.isEngageableAsher(invulnerableBoss)).toBe(false);
      expect(bot.isEngageableAsher(activeBoss)).toBe(true);
      expect(bot.isEngageableAsher(peekingRegular)).toBe(true);
      expect(bot.isEngageableAsher(offscreenRegular)).toBe(false);
      expect(bot.isEngageableAsher(null)).toBe(false);
    });

    it('strictly clamps aim coordinates inside [50, 490] x [74, 844] and never touches HUD pills or simY < 0', () => {
      const extremeCases: readonly TelemetryAsherSnapshot[][] = [
        [makeAsher({ id: 1, simX: -30, simY: -40, radius: 17 })],
        [makeAsher({ id: 2, simX: 12, simY: 890, radius: 17 })],
        [makeAsher({ id: 3, simX: 530, simY: 60, radius: 22 })],
        [],
      ];

      for (const policyName of ['tactical', 'dumb'] as const) {
        for (const ashers of extremeCases) {
          const decision = bot.decideAim(policyName, 'ashrain', ashers, []);
          expect(decision.aimX).toBeGreaterThanOrEqual(50);
          expect(decision.aimX).toBeLessThanOrEqual(490);
          expect(decision.aimY).toBeGreaterThanOrEqual(74);
          expect(decision.aimY).toBeLessThanOrEqual(844);
        }
      }
    });
  });

  describe('3. Bot policy C1-2 (Hitstop Guard, Tick Ack, Redline Cruise & Heavy-Cannon Overshoot)', () => {
    const bot = createBotPolicyRuntime(readLiveBotCardConstants());

    it('emits none during hitstopMs > 0 in both tactical and dumb policies', () => {
      for (const policyName of ['tactical', 'dumb'] as const) {
        const ctrl = bot.createControllerState();
        const decision = bot.decideThrottleAction(
          policyName,
          'ashrain',
          {
            tick: 100,
            hitstopMs: 36,
            hp: 120,
            maxHp: 126,
            hasEngageable: true,
            ashers: [makeAsher()],
            turret: {
              heat: 92,
              maxHeat: 100,
              overheated: false,
              throttleTier: 2,
              inRedlineZone: false,
            },
          },
          ctrl,
          [],
        );
        expect(decision.action).toBe('none');
      }
    });

    it('uses tick-based ack cooldown to prevent double-downshift before sim applies the tier change', () => {
      const ctrl = bot.createControllerState();
      const first = bot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          tick: 100,
          hitstopMs: 0,
          hp: 120,
          maxHp: 126,
          hasEngageable: true,
          ashers: [makeAsher()],
          turret: {
            heat: 91,
            maxHeat: 100,
            overheated: false,
            throttleTier: 2,
            inRedlineZone: false,
          },
        },
        ctrl,
        [],
      );
      expect(first.action).toBe('down');
      expect(ctrl.pendingTargetTier).toBe(1);

      // 4 ticks later, tier has NOT updated yet -> must NOT double-downshift to Tier 0!
      const duplicate = bot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          tick: 104,
          hitstopMs: 0,
          hp: 120,
          maxHp: 126,
          hasEngageable: true,
          ashers: [makeAsher()],
          turret: {
            heat: 91,
            maxHeat: 100,
            overheated: false,
            throttleTier: 2,
            inRedlineZone: false,
          },
        },
        ctrl,
        [],
      );
      expect(duplicate.action).toBe('none');

      // Once sim acknowledges tier === 1 and tick advances, controller can act again
      const afterAck = bot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          tick: 106,
          hitstopMs: 0,
          hp: 120,
          maxHp: 126,
          hasEngageable: true,
          ashers: [makeAsher()],
          turret: {
            heat: 91,
            maxHeat: 100,
            overheated: false,
            throttleTier: 1,
            inRedlineZone: false,
          },
        },
        ctrl,
        [],
      );
      expect(afterAck.action).toBe('down');
    });

    it('lowers safeCeiling by >= 0.14 when Boss heat_flare telegraph is active', () => {
      for (const turretId of ['ashrain', 'ridgebreaker', 'cinderlob'] as const) {
        const normalCeiling = bot.computeSafeCeiling(turretId, 1, 100, [], 120, 120, false);
        const flareCeiling = bot.computeSafeCeiling(turretId, 1, 100, [], 120, 120, true);
        expect(normalCeiling - flareCeiling).toBeGreaterThanOrEqual(0.14);
      }
    });

    it('prevents single-shot overheat blowups and holds higher Redline uptime in real createSimState trials', () => {
      const cinderTactical = runRealSimThrottleTrial({
        turretId: 'cinderlob',
        policy: 'tactical',
        totalTicks: 900,
      });
      const cinderDumb = runRealSimThrottleTrial({
        turretId: 'cinderlob',
        policy: 'dumb',
        totalTicks: 900,
      });

      expect(cinderTactical.overheatCount).toBe(0);
      expect(cinderTactical.redlineTicks).toBeGreaterThan(cinderDumb.redlineTicks);

      const mawboreCharged = runRealSimThrottleTrial({
        turretId: 'mawbore',
        policy: 'tactical',
        cardIds: ['chassis-charge-capacitor'],
        totalTicks: 900,
      });
      expect(mawboreCharged.overheatCount).toBe(0);
    });
  });

  describe('4. Bot policy C1-4 & C1-5 (6-Turret Aiming & Card-Aware Picking)', () => {
    const bot = createBotPolicyRuntime(readLiveBotCardConstants());

    it('mawbore holds fire when targets are out of effective scatter range and fires in close range', () => {
      const farEnemy = makeAsher({ id: 1, kind: 'ash-dragger', simX: TURRET_X, simY: 85 });
      expect(Math.hypot(farEnemy.simX - TURRET_X, farEnemy.simY - TURRET_Y)).toBeGreaterThan(760);
      const holdDecision = bot.decideAim('tactical', 'mawbore', [farEnemy], []);
      expect(holdDecision.hasEngageable).toBe(true);
      expect(holdDecision.holdFire).toBe(true);

      const closeEnemy = makeAsher({ id: 2, kind: 'ash-dragger', simX: TURRET_X, simY: 640 });
      const fireDecision = bot.decideAim('tactical', 'mawbore', [closeEnemy], []);
      expect(fireDecision.hasEngageable).toBe(true);
      expect(fireDecision.holdFire).toBe(false);
      expect(fireDecision.aimY).toBe(640);
    });

    it('cinderlob leads moving cinder-dart by 0.50s and prioritizes dense clusters', () => {
      const dart = makeAsher({ id: 1, kind: 'cinder-dart', simX: 260, simY: 300 });
      const lead = bot.decideAim('tactical', 'cinderlob', [dart], []);
      expect(lead.aimY).toBeCloseTo(300 + 93 * 0.5, 1);

      const clusterAndLone = [
        makeAsher({ id: 10, kind: 'ash-dragger', simX: 160, simY: 360 }),
        makeAsher({ id: 11, kind: 'ash-dragger', simX: 185, simY: 375 }),
        makeAsher({ id: 12, kind: 'fissure-husk', simX: 170, simY: 390 }),
        makeAsher({ id: 13, kind: 'ash-dragger', simX: 420, simY: 430 }),
      ];
      const clusterAim = bot.decideAim('tactical', 'cinderlob', clusterAndLone, []);
      expect(clusterAim.aimX).toBeLessThan(230);
    });

    it('tidereel extends aim apex past the deepest aligned target along a column ray', () => {
      const frontTarget = makeAsher({ id: 1, kind: 'ash-dragger', simX: 270, simY: 420 });
      const backTarget = makeAsher({ id: 2, kind: 'ember-spitter', simX: 270, simY: 250 });
      const offAxis = makeAsher({ id: 3, kind: 'ash-dragger', simX: 110, simY: 400 });

      const decision = bot.decideAim('tactical', 'tidereel', [frontTarget, backTarget, offAxis], []);
      expect(Math.abs(decision.aimX - 270)).toBeLessThanOrEqual(2);
      expect(decision.aimY).toBeLessThan(backTarget.simY);
      expect(decision.aimY).toBeGreaterThanOrEqual(90);
    });

    it('ridgebreaker and ashlance favor multi-target piercing rays and parked ember-spitter', () => {
      const alignedRay = [
        makeAsher({ id: 1, kind: 'ash-dragger', simX: 330, simY: 560 }),
        makeAsher({ id: 2, kind: 'ash-dragger', simX: 360, simY: 410 }),
        makeAsher({ id: 3, kind: 'slag-carapace', simX: 390, simY: 260 }),
        makeAsher({ id: 4, kind: 'ash-dragger', simX: 130, simY: 520 }),
      ];
      for (const turretId of ['ridgebreaker', 'ashlance'] as const) {
        const pierceAim = bot.decideAim('tactical', turretId, alignedRay, []);
        expect(pierceAim.aimX).toBeGreaterThan(310);

        const spitterVsDragger = [
          makeAsher({ id: 20, kind: 'ash-dragger', simX: 140, simY: 430 }),
          makeAsher({ id: 21, kind: 'ember-spitter', simX: 400, simY: 320 }),
        ];
        const spitterAim = bot.decideAim('tactical', turretId, spitterVsDragger, []);
        expect(spitterAim.aimX).toBeGreaterThan(350);
      }
    });

    it('ashrain prefers long-range target with ballistics-sniper-horizon and tactical upgrade picker avoids anti-synergies', () => {
      const nearTarget = makeAsher({ id: 1, kind: 'ash-dragger', simX: 270, simY: 540 });
      const farTarget = makeAsher({ id: 2, kind: 'ash-dragger', simX: 270, simY: 240 });
      const sniperAim = bot.decideAim(
        'tactical',
        'ashrain',
        [nearTarget, farTarget],
        ['ballistics-sniper-horizon'],
      );
      expect(sniperAim.aimY).toBeLessThan(300);

      const mawboreChoices: readonly TelemetryUpgradeChoice[] = [
        { id: 'ballistics-sniper-horizon', name: '远界惯性', kind: 'rule_card' },
        { id: 'chassis-kill-vent', name: '杀烬急冷', kind: 'rule_card' },
        { id: 'chassis-cold-bore-chamber', name: '冷膛首弹', kind: 'rule_card' },
      ];
      expect(
        bot.selectUpgradeChoiceIndex('dumb', 'mawbore', mawboreChoices, {
          hp: 130,
          maxHp: 130,
          tide: 1,
          appliedCardIds: [],
        }),
      ).toBe(0);
      expect(
        bot.selectUpgradeChoiceIndex('tactical', 'mawbore', mawboreChoices, {
          hp: 130,
          maxHp: 130,
          tide: 1,
          appliedCardIds: [],
        }),
      ).toBe(1);

      const tuningChoices: readonly TelemetryUpgradeChoice[] = [
        { id: 'tuning-barrel-rifling', name: '膛线精校', kind: 'field_tuning' },
        { id: 'tuning-hull-patch', name: '防线抢修', kind: 'field_tuning' },
        { id: 'tuning-cooling-fins', name: '散热扩容', kind: 'field_tuning' },
      ];
      expect(
        bot.selectUpgradeChoiceIndex('tactical', 'cinderlob', tuningChoices, {
          hp: 40,
          maxHp: 128,
          tide: 4,
          appliedCardIds: [],
        }),
      ).toBe(1);
    });
  });

  describe('5. Virtual Clock Drift C2-4 & Browser Harness Syntax/Isolation', () => {
    it('computeVirtualNowMs advances strictly 1 tick per frame across 60,000 frames with zero drift', () => {
      let prevNow = computeVirtualNowMs(0, 1);
      let accumulatorMs = 0;
      let zeroTickFrames = 0;
      let multiTickFrames = 0;
      let totalTicks = 0;

      for (let step = 1; step <= 60_000; step += 1) {
        const now = computeVirtualNowMs(step, 1);
        accumulatorMs += now - prevNow;
        prevNow = now;
        let ticksThisFrame = 0;
        while (accumulatorMs >= FIXED_DT_MS) {
          accumulatorMs -= FIXED_DT_MS;
          ticksThisFrame += 1;
        }
        totalTicks += ticksThisFrame;
        if (ticksThisFrame === 0) {
          zeroTickFrames += 1;
        } else if (ticksThisFrame > 1) {
          multiTickFrames += 1;
        }
      }

      expect(zeroTickFrames).toBe(0);
      expect(multiTickFrames).toBe(0);
      expect(totalTicks).toBe(60_000);
    });

    it('buildBrowserHarnessScript compiles via new Function, omits PointerEvent/LMB combat press, and isolates frameWorkMs', () => {
      const metaSeed = buildPlaytestMetaStoragePayload('ashrain');
      const script = buildBrowserHarnessScript({
        mode: 'normal',
        turretId: 'ashrain',
        policy: 'tactical',
        maxFrames: 60_000,
        warmupFrames: 0,
        ticksPerFrame: 1,
        screenshotsEnabled: true,
        metaSeed,
      });

      expect(() => new Function(script)).not.toThrow();
      expect(script).not.toContain('PointerEvent');
      // Normal combat must never press LMB mousedown (only RMB button: 2 for intentional holdFire)
      expect(script).not.toContain("dispatchMouse(canvas, 'mousedown', clientX, clientY, 1)");

      // B1: tBefore precedes applyBotPolicy, applyBotPolicy precedes tWorkStart, and readTelemetry is NOT inside tWorkStart..tAfter
      const tBeforeIdx = script.indexOf('const tBefore = realPerfNow();');
      const applyBotCallIdx = script.indexOf('applyBotPolicy(lastTelemetry);');
      const workStartIdx = script.indexOf('const tWorkStart = realPerfNow();');
      const workEndIdx = script.indexOf('const tAfter = realPerfNow();');
      expect(tBeforeIdx).toBeGreaterThan(-1);
      expect(applyBotCallIdx).toBeGreaterThan(tBeforeIdx);
      expect(workStartIdx).toBeGreaterThan(applyBotCallIdx);
      expect(workEndIdx).toBeGreaterThan(workStartIdx);
      const measuredSlice = script.slice(workStartIdx, workEndIdx);
      expect(measuredSlice).not.toContain('readTelemetry');
      expect(measuredSlice).not.toContain('applyBotPolicy');
    });
  });

  describe('6. Stats, Determinism, Heap Slope, Defaults & CLI Validation', () => {
    it('uses updated default maxFrames and warmupFrames in normalizeRunOptions', () => {
      const normalOpts = normalizeRunOptions({ mode: 'normal' });
      expect(normalOpts.maxFrames).toBe(DEFAULT_NORMAL_MAX_FRAMES);
      expect(normalOpts.maxFrames).toBe(60_000);
      expect(normalOpts.warmupFrames).toBe(0);
      expect(normalOpts.policy).toBe('tactical');

      const stressOpts = normalizeRunOptions({ mode: 'stress' });
      expect(stressOpts.maxFrames).toBe(DEFAULT_STRESS_MAX_FRAMES);
      expect(stressOpts.maxFrames).toBe(1_000);
      expect(stressOpts.warmupFrames).toBe(DEFAULT_STRESS_WARMUP_FRAMES);
      expect(stressOpts.warmupFrames).toBe(120);
    });

    it('parseCliArgs parses new QA flags and rejects flag swallowing', () => {
      const parsed = parseCliArgs([
        '--turret=cinderlob',
        '--policy=dumb',
        '--warmup-frames=240',
        '--allow-timeout',
        '--viewport=1920x1080',
        '--dpr=2',
      ]);
      expect(parsed.turret).toBe('cinderlob');
      expect(parsed.policy).toBe('dumb');
      expect(parsed.warmupFrames).toBe(240);
      expect(parsed.allowTimeout).toBe(true);
      expect(parsed.viewportWidth).toBe(1920);
      expect(parsed.viewportHeight).toBe(1080);
      expect(parsed.dpr).toBe(2);

      expect(() => parseCliArgs(['--turret', '--seed', '123'])).toThrow(/Missing value/i);
      expect(() => parseCliArgs(['--policy=unknown'])).toThrow(/Invalid --policy/i);
      expect(() => parseCliArgs(['--viewport=bad'])).toThrow(/Invalid --viewport/i);
    });

    it('compareDeterminism detects mismatches across all gameplay parity fields', () => {
      const base = makeSampleRunReport();
      expect(compareDeterminism(base, makeSampleRunReport())).toEqual([]);

      const cases: ReadonlyArray<{
        readonly label: string;
        readonly mutated: PlaytestRunReport;
        readonly expectedField: string;
      }> = [
        {
          label: 'requestedSeed',
          mutated: makeSampleRunReport({ gameplay: { requestedSeed: 999 } }),
          expectedField: 'requestedSeed',
        },
        {
          label: 'ticksPerFrame',
          mutated: makeSampleRunReport({ ticksPerFrame: 2 }),
          expectedField: 'ticksPerFrame',
        },
        {
          label: 'policy',
          mutated: makeSampleRunReport({ policy: 'dumb', gameplay: { policy: 'dumb' } }),
          expectedField: 'policy',
        },
        {
          label: 'simTurretId',
          mutated: makeSampleRunReport({ gameplay: { simTurretId: 'autocannon' } }),
          expectedField: 'simTurretId',
        },
        {
          label: 'lastRunAshEarned',
          mutated: makeSampleRunReport({ gameplay: { lastRunAshEarned: 190 } }),
          expectedField: 'lastRunAshEarned',
        },
        {
          label: 'bossEncounters',
          mutated: makeSampleRunReport({
            gameplay: {
              bossEncounters: [
                {
                  tide: 5,
                  displayName: '铁脊执潮者',
                  firstSeenTick: 6100,
                  defeatedTick: 7250,
                  defeated: true,
                  minHpRatio: 0,
                  maxFormSeen: 3,
                },
              ],
            },
          }),
          expectedField: 'bossEncounters[0].defeatedTick',
        },
        {
          label: 'deathContext',
          mutated: makeSampleRunReport({
            gameplay: {
              deathContext: {
                tick: 9000,
                tide: 8,
                turretOverheated: true,
                turretHeatRatio: 1,
                throttleTier: 2,
                activeAsherCount: 15,
                reserveCount: 4,
                activeByKind: { 'cinder-dart': 6 },
                nearDefenseLineTop5: [],
                bossAlive: false,
                bossDisplayName: null,
                bossFormIndex: 0,
                bossHpRatio: null,
              },
            },
          }),
          expectedField: 'deathContext',
        },
      ];

      for (const item of cases) {
        const mismatches = compareDeterminism(base, item.mutated);
        expect(mismatches.map((m) => m.field)).toContain(item.expectedField);
      }
    });

    it('validateRunReport enforces strict seed, timeout, console errors, and screenshot byte size', () => {
      const okRes = validateRunReport('Valid', makeSampleRunReport());
      expect(okRes.ok).toBe(true);
      expect(okRes.errors).toEqual([]);

      const seedMismatch = validateRunReport(
        'SeedMismatch',
        makeSampleRunReport({ gameplay: { requestedSeed: 424242, seed: 20261129 } }),
      );
      expect(seedMismatch.ok).toBe(false);

      const nullSeed = validateRunReport(
        'NullSeed',
        makeSampleRunReport({ gameplay: { requestedSeed: 424242, seed: null } }),
      );
      expect(nullSeed.ok).toBe(false);

      const timeoutReport = makeSampleRunReport({ gameplay: { outcome: 'timeout' } });
      expect(validateRunReport('TimeoutDenied', timeoutReport).ok).toBe(false);
      expect(validateRunReport('TimeoutAllowed', timeoutReport, { allowTimeout: true }).ok).toBe(
        true,
      );

      const consoleErr = validateRunReport(
        'ConsoleErr',
        makeSampleRunReport({
          gameplay: { consoleErrorCount: 1 },
          consoleErrors: [{ source: 'exception', text: 'boom' }],
        }),
      );
      expect(consoleErr.ok).toBe(false);

      const tinyShot = validateRunReport(
        'TinyShot',
        makeSampleRunReport({
          screenshots: [
            {
              key: 'final',
              path: 'D:\\learn-data\\.tmp\\final.png',
              frame: 100,
              tick: 100,
              tide: 1,
              phase: 'defeat',
              bytes: MIN_VALID_SCREENSHOT_BYTES - 1,
            },
          ],
        }),
      );
      expect(tinyShot.ok).toBe(false);
    });

    it('computeHeapSummary computes startMb, peakMb, endMb, and slopeMbPer1kFrames accurately', () => {
      const growing = computeHeapSummary([
        { frame: 0, usedMb: 50 },
        { frame: 500, usedMb: 52.5 },
        { frame: 1000, usedMb: 55 },
        { frame: 1500, usedMb: 57.5 },
        { frame: 2000, usedMb: 60 },
      ]);
      expect(growing).toEqual({
        startMb: 50,
        peakMb: 60,
        endMb: 60,
        slopeMbPer1kFrames: 5,
      });

      const flat = computeHeapSummary([
        { frame: 600, usedMb: 42 },
        { frame: 1200, usedMb: 42 },
        { frame: 1800, usedMb: 42 },
        { frame: 2400, usedMb: 42 },
        { frame: 3000, usedMb: 42 },
      ]);
      expect(flat).toEqual({
        startMb: 42,
        peakMb: 42,
        endMb: 42,
        slopeMbPer1kFrames: 0,
      });

      expect(computeHeapSummary([])).toEqual({
        startMb: null,
        peakMb: null,
        endMb: null,
        slopeMbPer1kFrames: null,
      });
    });
  });

  describe('7. Process Manager Helpers (C2-3)', () => {
    it('parseDevToolsPortFromStderr extracts valid ports and ignores unrelated output', () => {
      expect(
        parseDevToolsPortFromStderr(
          '[1130/150000:INFO] Starting\nDevTools listening on ws://127.0.0.1:54321/devtools/browser/9f8e7d\n',
        ),
      ).toBe(54321);
      expect(parseDevToolsPortFromStderr('GPU process started cleanly\n')).toBeNull();
      expect(
        parseDevToolsPortFromStderr('DevTools listening on ws://127.0.0.1:99999/devtools/browser/x'),
      ).toBeNull();
    });

    it('probeAshtideHttp verifies Ashtide HTML, COOP/COEP headers, and X-Ashtide-Qa-Root worktree identity', async () => {
      let currentBody = '<!doctype html><html><head><title>Other App</title></head><body></body></html>';
      let currentStatus = 200;
      let currentHeaders: Record<string, string> = { 'Content-Type': 'text/html; charset=utf-8' };

      const server = createServer((_req: IncomingMessage, res: ServerResponse) => {
        res.writeHead(currentStatus, currentHeaders);
        res.end(currentBody);
      });

      await new Promise<void>((resolveListen, rejectListen) => {
        server.once('error', rejectListen);
        server.listen(0, '127.0.0.1', () => resolveListen());
      });

      try {
        const addr = server.address();
        if (addr === null || typeof addr === 'string') {
          throw new Error('Failed to bind ephemeral HTTP test server');
        }
        const baseUrl = `http://127.0.0.1:${addr.port}`;
        const expectedRoot = resolve(getProjectRoot());

        const otherRes = await probeAshtideHttp(baseUrl, 2_000, expectedRoot);
        expect(otherRes.ok).toBe(true);
        expect(otherRes.isAshtide).toBe(false);
        expect(otherRes.hasCrossOriginIsolation).toBe(false);
        expect(otherRes.matchesQaRoot).toBe(false);

        // Ashtide HTML without COOP/COEP or X-Ashtide-Qa-Root must fail isolation & root checks (R25-3.2)
        currentBody =
          '<!doctype html><html><head><title>灰潮 · Ashtide</title></head><body><script type="module" src="/src/main.ts"></script></body></html>';
        const unisolatedRes = await probeAshtideHttp(baseUrl, 2_000, expectedRoot);
        expect(unisolatedRes.ok).toBe(true);
        expect(unisolatedRes.isAshtide).toBe(true);
        expect(unisolatedRes.hasCrossOriginIsolation).toBe(false);
        expect(unisolatedRes.matchesQaRoot).toBe(false);

        // Mismatched worktree root with COOP/COEP still fails matchesQaRoot
        currentHeaders = {
          'Content-Type': 'text/html; charset=utf-8',
          'Cross-Origin-Opener-Policy': 'same-origin',
          'Cross-Origin-Embedder-Policy': 'require-corp',
          'X-Ashtide-Qa-Root': resolve(join(expectedRoot, '..', 'other-worktree')),
        };
        const wrongRootRes = await probeAshtideHttp(baseUrl, 2_000, expectedRoot);
        expect(wrongRootRes.hasCrossOriginIsolation).toBe(true);
        expect(wrongRootRes.matchesQaRoot).toBe(false);

        // Matching COOP/COEP + X-Ashtide-Qa-Root passes
        currentHeaders = {
          'Content-Type': 'text/html; charset=utf-8',
          'Cross-Origin-Opener-Policy': 'same-origin',
          'Cross-Origin-Embedder-Policy': 'require-corp',
          'X-Ashtide-Qa-Root': expectedRoot,
        };
        const validQaRes = await probeAshtideHttp(baseUrl, 2_000, expectedRoot);
        expect(validQaRes.ok).toBe(true);
        expect(validQaRes.isAshtide).toBe(true);
        expect(validQaRes.hasCrossOriginIsolation).toBe(true);
        expect(validQaRes.matchesQaRoot).toBe(true);

        currentStatus = 500;
        const errRes = await probeAshtideHttp(baseUrl, 2_000, expectedRoot);
        expect(errRes.ok).toBe(false);
        expect(errRes.isAshtide).toBe(false);
        expect(errRes.status).toBe(500);
      } finally {
        await new Promise<void>((resolveClose) => {
          server.close(() => resolveClose());
        });
      }
    });

    it('waitForPortClosed tracks real listen->close transition, CDP handshake respects AbortSignal, and createViteQaConfig isolates ASHTIDE_QA_PORT', async () => {
      // [C2-2/R25-2.3] Track & destroy accepted sockets so server.close() never stalls on keep-alive sockets
      const tempServer = createNetServer();
      const acceptedSockets = new Set<Socket>();
      tempServer.on('connection', (sock) => {
        acceptedSockets.add(sock);
        sock.once('close', () => acceptedSockets.delete(sock));
      });
      let ownedPort = 0;
      let tempServerClosed = false;
      const closeTempServer = async (): Promise<void> => {
        if (tempServerClosed) return;
        tempServerClosed = true;
        for (const sock of acceptedSockets) {
          sock.destroy();
        }
        acceptedSockets.clear();
        await new Promise<void>((resolveClose) => {
          tempServer.close(() => resolveClose());
        });
      };
      try {
        await new Promise<void>((resolveListen, rejectListen) => {
          tempServer.once('error', rejectListen);
          tempServer.listen(0, '127.0.0.1', () => resolveListen());
        });
        const boundAddr = tempServer.address();
        if (boundAddr === null || typeof boundAddr === 'string') {
          throw new Error('Failed to bind temporary TCP port');
        }
        ownedPort = boundAddr.port;
        await expect(waitForPortClosed(ownedPort, 500)).resolves.toBe(false);
        await closeTempServer();
        await expect(waitForPortClosed(ownedPort, 3_000)).resolves.toBe(true);
      } finally {
        await closeTempServer();
      }

      const abortController = new AbortController();
      abortController.abort(new Error('SIGINT test abort'));

      await expect(
        waitForPageTarget(ownedPort, 5_000, { signal: abortController.signal }),
      ).rejects.toThrow(/SIGINT test abort/);

      const client = new CdpClient();
      await expect(
        client.connect(`ws://127.0.0.1:${ownedPort}/devtools/page/fake`, 5_000, abortController.signal),
      ).rejects.toThrow(/SIGINT test abort/);

      // [C2-3] Pure factory isolates QA port from ambient PORT env vars
      expect(createViteQaConfig(undefined).server.port).toBe(16786);
      expect(createViteQaConfig(undefined).server.strictPort).toBe(true);
      expect(createViteQaConfig('0').server.port).toBe(0);
      expect(createViteQaConfig('0').server.strictPort).toBe(false);
      expect(createViteQaConfig('not-a-port').server.port).toBe(16786);
      expect(viteQaConfig.server.host).toBe('127.0.0.1');
      expect(viteQaConfig.server.headers['Cross-Origin-Opener-Policy']).toBe('same-origin');
      expect(viteQaConfig.server.headers['Cross-Origin-Embedder-Policy']).toBe('require-corp');
      expect(viteQaConfig.preview.headers['Cross-Origin-Opener-Policy']).toBe('same-origin');
      expect(viteQaConfig.preview.headers['Cross-Origin-Embedder-Policy']).toBe('require-corp');
    });
  });

  describe('8. Additional Edge Cases (Multi-Tick Virtual Clock, Determinism Ratios, Overheat & Emergency Override)', () => {
    const bot = createBotPolicyRuntime(readLiveBotCardConstants());

    it('computeVirtualNowMs keeps exact tick count for ticksPerFrame=2 and ticksPerFrame=3', () => {
      for (const tpf of [2, 3] as const) {
        let prevNow = computeVirtualNowMs(0, tpf);
        let acc = 0;
        let badFrames = 0;
        for (let step = 1; step <= 10_000; step += 1) {
          const now = computeVirtualNowMs(step, tpf);
          acc += now - prevNow;
          prevNow = now;
          let ticks = 0;
          while (acc >= FIXED_DT_MS) {
            acc -= FIXED_DT_MS;
            ticks += 1;
          }
          if (ticks !== tpf) {
            badFrames += 1;
          }
        }
        expect(badFrames).toBe(0);
      }
    });

    it('compareDeterminism catches redlineFrameRatio, overheatedFrameRatio, and tideTimeline mismatches', () => {
      const base = makeSampleRunReport();
      const redlineDiff = compareDeterminism(
        base,
        makeSampleRunReport({ gameplay: { redlineFrameRatio: 0.62 } }),
      );
      expect(redlineDiff.map((m) => m.field)).toContain('redlineFrameRatio');

      const overheatDiff = compareDeterminism(
        base,
        makeSampleRunReport({ gameplay: { overheatedFrameRatio: 0.05 } }),
      );
      expect(overheatDiff.map((m) => m.field)).toContain('overheatedFrameRatio');

      const timelineDiff = compareDeterminism(
        base,
        makeSampleRunReport({
          gameplay: {
            tideTimeline: [
              {
                tide: 1,
                startTick: 1,
                endTick: 1200,
                hpStart: 126,
                hpEnd: 110,
                hpLost: 16,
                killsInTide: 18,
                overheatsInTide: 0,
                peakConcurrent: 12,
                combatFrames: 1100,
                redlineFrames: 825,
                overheatedFrames: 0,
                throttleTierFrames: [100, 700, 200, 100],
              },
            ],
          },
        }),
      );
      expect(timelineDiff.map((m) => m.field)).toContain('tideTimeline[0].hpLost');
    });

    it('handles overheated state without throttle/holdFire, overrides sniper-horizon on defense emergency, and avoids charge-capacitor on ridgebreaker', () => {
      const ctrl = bot.createControllerState();
      const overheatedDecision = bot.decideThrottleAction(
        'tactical',
        'cinderlob',
        {
          tick: 200,
          hitstopMs: 0,
          hp: 100,
          maxHp: 128,
          hasEngageable: true,
          ashers: [makeAsher()],
          turret: {
            heat: 95,
            maxHeat: 100,
            overheated: true,
            throttleTier: 0,
            inRedlineZone: false,
          },
        },
        ctrl,
        [],
      );
      expect(overheatedDecision.action).toBe('none');
      expect(overheatedDecision.holdFire).toBe(false);

      const emergencyTarget = makeAsher({ id: 1, kind: 'cinder-dart', simX: 220, simY: 700 });
      const farTarget = makeAsher({ id: 2, kind: 'ash-dragger', simX: 270, simY: 220 });
      const emergencyAim = bot.decideAim(
        'tactical',
        'ashrain',
        [farTarget, emergencyTarget],
        ['ballistics-sniper-horizon'],
      );
      expect(emergencyAim.aimY).toBe(700);

      const heavyChoices: readonly TelemetryUpgradeChoice[] = [
        { id: 'chassis-charge-capacitor', name: '蓄压重发', kind: 'rule_card' },
        { id: 'ballistics-sniper-horizon', name: '远界惯性', kind: 'rule_card' },
        { id: 'survival-recoil-bulwark', name: '静默自修', kind: 'rule_card' },
      ];
      expect(
        bot.selectUpgradeChoiceIndex('tactical', 'ridgebreaker', heavyChoices, {
          hp: 124,
          maxHp: 124,
          tide: 3,
          appliedCardIds: [],
        }),
      ).toBe(1);
    });
  });

  describe('9. Browser Harness Runtime Execution (B1, NB4, C1-1, C1-6, C3-2, C3-3, C4-2..C4-4)', () => {
    interface FakeMouseRecord {
      readonly type: string;
      readonly button: number;
      readonly buttons: number;
      readonly clientX: number;
      readonly clientY: number;
    }

    interface FakeKeyRecord {
      readonly type: string;
      readonly key: string;
      readonly code: string;
      readonly keyCode: number;
    }

    interface FakeLongTaskEntry {
      readonly startTime: number;
      readonly duration: number;
    }

    interface FakeCanvas {
      isConnected: boolean;
      parentElement: { readonly id: string } | null;
      rectReadCount: number;
      getContext(type: string): unknown;
      getBoundingClientRect(): { left: number; top: number; width: number; height: number };
      dispatchEvent(ev: unknown): boolean;
    }

    interface HarnessSandbox {
      readonly notifications: Array<Record<string, unknown>>;
      readonly mouseEvents: FakeMouseRecord[];
      readonly keyEvents: FakeKeyRecord[];
      readonly appCanvas: FakeCanvas;
      readonly setTelemetry: (t: TelemetrySnapshot) => void;
      readonly getTelemetryReadCount: () => number;
      readonly advanceWallMs: (ms: number) => void;
      readonly getWallMs: () => number;
      readonly setHeapUsedMb: (mb: number) => void;
      readonly emitLongTasks: (entries: readonly FakeLongTaskEntry[]) => void;
      readonly queuePendingLongTasks: (entries: readonly FakeLongTaskEntry[]) => void;
      readonly triggerWindowResize: () => void;
      readonly triggerCanvasResizeObserver: () => void;
      readonly getActiveResizeObserverCount: () => number;
      readonly registerGameRaf: (cb: (virtualNow: number) => void) => number;
      readonly pumpOneNativeRaf: () => boolean;
      readonly resumeFromScreenshot: () => void;
      readonly getResult: () => HarnessResultPayload;
      readonly makeCanvas: (parentId: string | null) => FakeCanvas;
    }

    function makeTelemetrySnapshot(overrides: Partial<TelemetrySnapshot> = {}): TelemetrySnapshot {
      return {
        seed: 20261129,
        tick: 1,
        tide: 1,
        phase: 'combat',
        hp: 126,
        maxHp: 126,
        activeDraftKind: null,
        upgradeChoices: [],
        kills: 0,
        hitstopMs: 0,
        renderAlpha: 1,
        audioMuted: true,
        viewport: {
          backingWidth: 540,
          backingHeight: 960,
          zoomX: 1,
          zoomY: 1,
          textResolution: 2,
        },
        ashers: [makeAsher({ id: 1, simX: 270, simY: 360 })],
        projectilesCount: 0,
        stressTargetCount: 0,
        damageNumbers: [],
        pendingDamageNumbers: 0,
        damageOverlaps: 0,
        horde: {
          activeCount: 1,
          reserveCount: 0,
          horizonPressure: 0,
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
          displayName: '',
          formIndex: 0,
          formLabel: '',
          hpRatio: 1,
          visualRadius: 0,
          fullyInFrame: false,
          scrapCount: 0,
          deathFxActive: false,
        },
        turret: {
          heat: 40,
          maxHeat: 100,
          overheated: false,
          throttleTier: 1,
          throttleLabel: '标准',
          inRedlineZone: false,
          redlineDamageBonus: 0,
        },
        meta: {
          ash: 0,
          totalAshEarned: 0,
          selectedTurretId: 'ashrain',
          unlockedTurretCount: 6,
          unlockedCardCount: 6,
          loadStatus: 'ok',
          armoryOpen: false,
          lastRunAshEarned: 0,
          settlementOpen: false,
          settlementRollMs: 0,
          settlementRollComplete: false,
        },
        ...overrides,
      };
    }

    function createHarnessSandbox(
      configOverrides: Partial<BrowserHarnessConfig> = {},
    ): HarnessSandbox {
      const turretId = configOverrides.turretId ?? 'ashrain';
      const metaSeed = buildPlaytestMetaStoragePayload(turretId);
      const script = buildBrowserHarnessScript({
        mode: configOverrides.mode ?? 'normal',
        turretId,
        policy: configOverrides.policy ?? 'tactical',
        maxFrames: configOverrides.maxFrames ?? 100,
        warmupFrames: configOverrides.warmupFrames ?? 0,
        ticksPerFrame: configOverrides.ticksPerFrame ?? 1,
        screenshotsEnabled: configOverrides.screenshotsEnabled ?? true,
        metaSeed,
      });

      let wallMs = 500;
      let heapUsedBytes = 42 * 1024 * 1024;
      let telemetryReadCount = 0;
      let currentTelemetry: TelemetrySnapshot = makeTelemetrySnapshot({
        meta: {
          ash: 0,
          totalAshEarned: 0,
          selectedTurretId: turretId,
          unlockedTurretCount: 6,
          unlockedCardCount: 6,
          loadStatus: 'ok',
          armoryOpen: false,
          lastRunAshEarned: 0,
          settlementOpen: false,
          settlementRollMs: 0,
          settlementRollComplete: false,
        },
      });

      const notifications: Array<Record<string, unknown>> = [];
      const mouseEvents: FakeMouseRecord[] = [];
      const keyEvents: FakeKeyRecord[] = [];
      const resizeListeners: Array<() => void> = [];
      const resizeObserverCallbacks: Array<() => void> = [];
      const longTaskObservers: Array<(list: { getEntries(): readonly FakeLongTaskEntry[] }) => void> =
        [];
      const pendingLongTaskRecords: FakeLongTaskEntry[] = [];
      const nativeRafQueue = new Map<number, () => void>();
      let nextNativeRafId = 1;

      class FakeHTMLCanvasElement {
        public isConnected = true;
        public parentElement: { readonly id: string } | null;
        public rectReadCount = 0;
        private readonly contextMap = new Map<string, unknown>();

        public constructor(parentId: string | null) {
          this.parentElement = parentId !== null ? { id: parentId } : null;
        }

        public getContext(type: string): unknown {
          const existing = this.contextMap.get(type);
          if (existing !== undefined) {
            return existing;
          }
          if (type === 'webgl2' || type === 'webgl' || type === 'experimental-webgl') {
            const gl = {
              VENDOR: 0x1f00,
              RENDERER: 0x1f01,
              getExtension: (name: string) =>
                name === 'WEBGL_debug_renderer_info'
                  ? { UNMASKED_VENDOR_WEBGL: 0x9245, UNMASKED_RENDERER_WEBGL: 0x9246 }
                  : null,
              getParameter: (pname: number) => {
                if (pname === 0x9245) return 'TestVendor';
                if (pname === 0x9246) return type === 'webgl2' ? 'TestWebGL2' : 'TestWebGL1';
                return 'FallbackGL';
              },
            };
            this.contextMap.set(type, gl);
            return gl;
          }
          if (type === '2d') {
            const ctx2d = { kind: '2d' };
            this.contextMap.set(type, ctx2d);
            return ctx2d;
          }
          return null;
        }

        public getBoundingClientRect(): { left: number; top: number; width: number; height: number } {
          this.rectReadCount += 1;
          return { left: 100, top: 0, width: 540, height: 960 };
        }

        public dispatchEvent(ev: unknown): boolean {
          const rec = ev as Partial<FakeMouseRecord>;
          if (typeof rec.type === 'string') {
            mouseEvents.push({
              type: rec.type,
              button: rec.button ?? 0,
              buttons: rec.buttons ?? 0,
              clientX: rec.clientX ?? 0,
              clientY: rec.clientY ?? 0,
            });
          }
          return true;
        }
      }

      class FakeMouseEvent {
        public readonly type: string;
        public readonly button: number;
        public readonly buttons: number;
        public readonly clientX: number;
        public readonly clientY: number;

        public constructor(
          type: string,
          init?: { button?: number; buttons?: number; clientX?: number; clientY?: number },
        ) {
          this.type = type;
          this.button = init?.button ?? 0;
          this.buttons = init?.buttons ?? 0;
          this.clientX = init?.clientX ?? 0;
          this.clientY = init?.clientY ?? 0;
        }
      }

      class FakeKeyboardEvent {
        public readonly type: string;
        public readonly key: string;
        public readonly code: string;
        public readonly keyCode: number;
        public readonly which: number;

        public constructor(
          type: string,
          init?: { key?: string; code?: string; keyCode?: number; which?: number },
        ) {
          this.type = type;
          this.key = init?.key ?? '';
          this.code = init?.code ?? '';
          this.keyCode = init?.keyCode ?? 0;
          this.which = init?.which ?? 0;
        }
      }

      class FakePerformanceObserver {
        private readonly cb: (list: { getEntries(): readonly FakeLongTaskEntry[] }) => void;

        public constructor(cb: (list: { getEntries(): readonly FakeLongTaskEntry[] }) => void) {
          this.cb = cb;
        }

        public observe(): void {
          longTaskObservers.push(this.cb);
        }

        public takeRecords(): readonly FakeLongTaskEntry[] {
          const drained = pendingLongTaskRecords.slice();
          pendingLongTaskRecords.length = 0;
          return drained;
        }
      }

      class FakeResizeObserver {
        private readonly cb: () => void;

        public constructor(cb: () => void) {
          this.cb = cb;
        }

        public observe(): void {
          resizeObserverCallbacks.push(this.cb);
        }

        public disconnect(): void {
          const idx = resizeObserverCallbacks.indexOf(this.cb);
          if (idx >= 0) {
            resizeObserverCallbacks.splice(idx, 1);
          }
        }
      }

      const appCanvas = new FakeHTMLCanvasElement('app');
      const localStore = createMemoryStorage();

      interface FakeWindow {
        location: { protocol: string };
        localStorage: StorageLike;
        crossOriginIsolated: boolean;
        performance: {
          now: () => number;
          memory: { usedJSHeapSize: number };
        };
        requestAnimationFrame: (cb: (now: number) => void) => number;
        cancelAnimationFrame: (id: number) => void;
        addEventListener: (event: string, listener: () => void) => void;
        dispatchEvent: (ev: unknown) => boolean;
        __playtestNotify: (raw: string) => void;
        __ashtideTelemetry?: () => TelemetrySnapshot;
        __playtestResume?: () => void;
        __playtestGetResult?: () => HarnessResultPayload;
      }

      const fakeWindow: FakeWindow = {
        location: { protocol: 'http:' },
        localStorage: localStore,
        crossOriginIsolated: true,
        performance: {
          now: () => {
            wallMs += 0.005;
            return wallMs;
          },
          memory: {
            get usedJSHeapSize(): number {
              return heapUsedBytes;
            },
          },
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
        addEventListener: (event: string, listener: () => void): void => {
          if (event === 'resize') {
            resizeListeners.push(listener);
          }
        },
        dispatchEvent: (ev: unknown): boolean => {
          const rec = ev as Partial<FakeKeyRecord>;
          if (typeof rec.type === 'string' && typeof rec.key === 'string') {
            keyEvents.push({
              type: rec.type,
              key: rec.key,
              code: rec.code ?? '',
              keyCode: rec.keyCode ?? 0,
            });
          }
          return true;
        },
        __playtestNotify: (raw: string): void => {
          notifications.push(JSON.parse(raw) as Record<string, unknown>);
        },
      };

      const fakeDocument = {
        querySelector: (selector: string): FakeCanvas | null => {
          if (selector === '#app canvas' || selector === 'canvas') {
            return appCanvas.isConnected ? appCanvas : null;
          }
          return null;
        },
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
        w: FakeWindow,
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

      fakeWindow.__ashtideTelemetry = (): TelemetrySnapshot => {
        telemetryReadCount += 1;
        return currentTelemetry;
      };

      return {
        notifications,
        mouseEvents,
        keyEvents,
        appCanvas,
        setTelemetry: (t: TelemetrySnapshot) => {
          currentTelemetry = t;
        },
        getTelemetryReadCount: () => telemetryReadCount,
        advanceWallMs: (ms: number) => {
          wallMs += ms;
        },
        getWallMs: () => wallMs,
        setHeapUsedMb: (mb: number) => {
          heapUsedBytes = mb * 1024 * 1024;
        },
        emitLongTasks: (entries: readonly FakeLongTaskEntry[]) => {
          for (let i = 0; i < longTaskObservers.length; i += 1) {
            longTaskObservers[i]!({ getEntries: () => entries });
          }
        },
        queuePendingLongTasks: (entries: readonly FakeLongTaskEntry[]) => {
          for (let i = 0; i < entries.length; i += 1) {
            pendingLongTaskRecords.push(entries[i]!);
          }
        },
        triggerWindowResize: () => {
          for (let i = 0; i < resizeListeners.length; i += 1) {
            resizeListeners[i]!();
          }
        },
        triggerCanvasResizeObserver: () => {
          for (let i = 0; i < resizeObserverCallbacks.length; i += 1) {
            resizeObserverCallbacks[i]!();
          }
        },
        getActiveResizeObserverCount: () => resizeObserverCallbacks.length,
        registerGameRaf: (cb: (virtualNow: number) => void): number =>
          fakeWindow.requestAnimationFrame(cb),
        pumpOneNativeRaf: (): boolean => {
          const first = nativeRafQueue.entries().next();
          if (first.done) {
            return false;
          }
          const [id, fn] = first.value;
          nativeRafQueue.delete(id);
          fn();
          return true;
        },
        resumeFromScreenshot: () => {
          fakeWindow.__playtestResume?.();
        },
        getResult: () => {
          if (!fakeWindow.__playtestGetResult) {
            throw new Error('__playtestGetResult missing');
          }
          return fakeWindow.__playtestGetResult();
        },
        makeCanvas: (parentId: string | null) => new FakeHTMLCanvasElement(parentId),
      };
    }

    it('stops at measuredFrames >= maxFrames in normal mode, caches canvas rect, emits RMB holdFire (never LMB), and deduplicates measured-frame-60 heap samples', () => {
      const box = createHarnessSandbox({
        mode: 'normal',
        turretId: 'mawbore',
        policy: 'tactical',
        maxFrames: 60,
        warmupFrames: 5,
        screenshotsEnabled: false,
      });

      const farTarget = makeAsher({ id: 1, kind: 'ash-dragger', simX: 270, simY: 85 });
      let frameTick = 0;
      box.setTelemetry(makeTelemetrySnapshot({ tick: 0, ashers: [farTarget] }));

      const gameLoop = (): void => {
        frameTick += 1;
        box.advanceWallMs(2);
        box.setTelemetry(makeTelemetrySnapshot({ tick: frameTick, ashers: [farTarget] }));
        box.registerGameRaf(gameLoop);
      };
      box.registerGameRaf(gameLoop);

      // [C2-1] Trigger resize and ResizeObserver MID-RUN to verify live canvas rect cache invalidation!
      let warmupResumed = false;
      for (let i = 0; i < 80; i += 1) {
        if (i === 10) {
          expect(box.appCanvas.rectReadCount).toBe(1);
          box.triggerWindowResize();
        } else if (i === 12) {
          expect(box.appCanvas.rectReadCount).toBe(2);
          box.triggerCanvasResizeObserver();
        } else if (i === 14) {
          expect(box.appCanvas.rectReadCount).toBe(3);
        }
        if (!box.pumpOneNativeRaf()) break;
        if (!warmupResumed && box.notifications.some((n) => n['type'] === 'warmup-complete')) {
          warmupResumed = true;
          box.resumeFromScreenshot();
        }
        if (box.notifications.some((n) => n['type'] === 'done')) break;
      }

      const result = box.getResult();
      expect(result.finished).toBe(true);
      expect(result.outcome).toBe('timeout');
      // C3-2 / R45-2: normal mode stops at measuredFrames >= cfg.maxFrames (60), with 5 warmup + 60 measured = 65 rendered
      expect(result.renderedFrames).toBe(65);
      expect(result.warmupFrames).toBe(5);
      expect(result.measuredFrames).toBe(60);
      expect(result.frameWorkMs).toHaveLength(60);

      // C2-3: booted notification emitted on frame 0
      expect(box.notifications[0]?.['type']).toBe('booted');

      // B1 & C2-1 & R26-2.3: getBoundingClientRect cached across 60 frames (only 3 reads: boot + window resize + ResizeObserver)
      // and ResizeObserver MUST actually be disconnected on run finish (non-tautological check)
      expect(box.appCanvas.rectReadCount).toBe(3);
      expect(box.getActiveResizeObserverCount()).toBe(0);
      box.triggerCanvasResizeObserver();
      expect(box.appCanvas.rectReadCount).toBe(3);

      // C1-1: RMB holdFire pressed for far mawbore target, ZERO LMB mousedown, released on finish
      expect(box.mouseEvents.some((e) => e.type === 'mousedown' && e.button === 0)).toBe(false);
      expect(
        box.mouseEvents.some((e) => e.type === 'mousedown' && e.button === 2 && e.buttons === 2),
      ).toBe(true);
      expect(
        box.mouseEvents.some((e) => e.type === 'mouseup' && e.button === 2 && e.buttons === 0),
      ).toBe(true);

      // C3-5: frame 60 is both a periodic sample AND end frame -> must NOT duplicate
      expect(result.heapSamplesMb).toHaveLength(1);
    });

    it('detects Canvas2D even when Phaser calls getContext("2d") before appending canvas to #app after a detached WebGL probe', () => {
      const box = createHarnessSandbox({
        mode: 'stress',
        maxFrames: 2,
        warmupFrames: 0,
        screenshotsEnabled: false,
      });

      // Simulate Phaser.Device.Features probing WebGL on a detached probe canvas
      const probeCanvas = box.makeCanvas(null);
      probeCanvas.getContext('webgl');

      // Simulate Phaser CanvasRenderer creating 2D context BEFORE AddToDOM appends canvas to #app
      box.appCanvas.parentElement = null;
      box.appCanvas.isConnected = false;
      box.appCanvas.getContext('2d');
      box.appCanvas.parentElement = { id: 'app' };
      box.appCanvas.isConnected = true;

      const step = (): void => {
        box.registerGameRaf(step);
      };
      box.registerGameRaf(step);
      let resumedWarmup = false;
      for (let i = 0; i < 6; i += 1) {
        if (!box.pumpOneNativeRaf()) break;
        if (!resumedWarmup && box.notifications.some((n) => n['type'] === 'warmup-complete')) {
          resumedWarmup = true;
          box.resumeFromScreenshot();
        }
        if (box.notifications.some((n) => n['type'] === 'done')) break;
      }

      const result = box.getResult();
      expect(result.rendererType).toBe('canvas2d');
      expect(result.webglVendor).toBeNull();
      expect(result.webglRenderer).toBeNull();
    });

    it('gates NB4 longtasks by startTime pause overlap and excludes stress warmup longtasks from combatLongTaskCount', () => {
      const box = createHarnessSandbox({
        mode: 'normal',
        maxFrames: 500,
        warmupFrames: 0,
        screenshotsEnabled: true,
      });

      // Boot longtask before first telemetry
      box.emitLongTasks([{ startTime: 100, duration: 80 }]);

      let tick = 0;
      const step = (): void => {
        tick += 1;
        box.advanceWallMs(4);
        // Trigger redline-or-overheat screenshot after frame 60
        const inRedline = tick >= 62;
        box.setTelemetry(
          makeTelemetrySnapshot({
            tick,
            turret: {
              heat: inRedline ? 80 : 40,
              maxHeat: 100,
              overheated: false,
              throttleTier: 1,
              throttleLabel: '标准',
              inRedlineZone: inRedline,
              redlineDamageBonus: inRedline ? 0.45 : 0,
            },
          }),
        );
        box.registerGameRaf(step);
      };
      box.registerGameRaf(step);

      // Pump until screenshot pause is requested on frame 62 (resuming frame-0 warmup-complete first)
      let pauseFrameStart = 0;
      let resumedWarmup = false;
      for (let i = 0; i < 70; i += 1) {
        pauseFrameStart = box.getWallMs();
        box.pumpOneNativeRaf();
        if (!resumedWarmup && box.notifications.some((n) => n['type'] === 'warmup-complete')) {
          resumedWarmup = true;
          box.resumeFromScreenshot();
          continue;
        }
        if (box.notifications.some((n) => n['type'] === 'screenshot')) {
          break;
        }
      }
      // Pump the 1 realRaf that delivers the screenshot notification if not yet sent
      if (!box.notifications.some((n) => n['type'] === 'screenshot')) {
        box.pumpOneNativeRaf();
      }
      expect(box.notifications.some((n) => n['type'] === 'screenshot')).toBe(true);

      const pauseWindowMid = box.getWallMs() + 5;
      box.advanceWallMs(30);
      // Longtask while paused -> ignored
      box.emitLongTasks([{ startTime: pauseWindowMid, duration: 75 }]);

      box.resumeFromScreenshot();

      // After resume:
      // 1) A real combat longtask that started BEFORE screenshot pause (same rAF frame, duration extends past pauseStart) -> MUST BE COUNTED
      // 2) A delayed longtask whose startTime was inside the screenshot pause window -> MUST BE IGNORED
      box.emitLongTasks([
        { startTime: pauseFrameStart - 1, duration: 62 },
        { startTime: pauseWindowMid, duration: 70 },
      ]);

      const res = box.getResult();
      expect(res.bootLongTaskCount).toBe(1);
      expect(res.bootMaxLongTaskMs).toBe(80);
      expect(res.combatLongTaskCount).toBe(1);
      expect(res.combatMaxLongTaskMs).toBe(62);

      // Now verify stress warmup excludes warmup longtasks from combatLongTaskCount
      const stressBox = createHarnessSandbox({
        mode: 'stress',
        maxFrames: 5,
        warmupFrames: 5,
        screenshotsEnabled: false,
      });
      const stressLoop = (): void => {
        stressBox.advanceWallMs(4);
        stressBox.registerGameRaf(stressLoop);
      };
      stressBox.registerGameRaf(stressLoop);

      // Pump 2 warmup frames and emit a longtask during warmup
      stressBox.pumpOneNativeRaf();
      stressBox.pumpOneNativeRaf();
      stressBox.emitLongTasks([{ startTime: stressBox.getWallMs() - 1, duration: 90 }]);
      // Finish remaining warmup + measured frames (resume on warmup-complete boundary pause)
      let stressWarmupResumed = false;
      for (let i = 0; i < 14; i += 1) {
        if (!stressBox.pumpOneNativeRaf()) break;
        if (
          !stressWarmupResumed &&
          stressBox.notifications.some((n) => n['type'] === 'warmup-complete')
        ) {
          stressWarmupResumed = true;
          stressBox.resumeFromScreenshot();
        }
      }
      const stressRes = stressBox.getResult();
      expect(stressRes.warmupFrames).toBe(5);
      expect(stressRes.measuredFrames).toBe(5);
      expect(stressRes.combatLongTaskCount).toBe(0);
    });

    it('preserves Boss displayName across empty-name frames, tracks multi-Boss history, captures 3 new screenshots, and falls back to pre-defeat ashers for deathContext', () => {
      const box = createHarnessSandbox({
        mode: 'normal',
        maxFrames: 400,
        warmupFrames: 0,
        screenshotsEnabled: true,
      });

      const t5Boss = makeAsher({
        id: 500,
        kind: 'ash_warden_1',
        name: '铁脊执潮者',
        isBoss: true,
        formIndex: 2,
        simX: 270,
        simY: 260,
        hp: 400,
        maxHp: 800,
      });
      const horde25: TelemetryAsherSnapshot[] = Array.from({ length: 25 }, (_, idx) =>
        makeAsher({ id: 100 + idx, kind: 'cinder-dart', simX: 120 + (idx % 5) * 70, simY: 500 + idx * 8 }),
      );

      let stepIdx = 0;
      const loop = (): void => {
        stepIdx += 1;
        box.advanceWallMs(2);
        if (stepIdx === 1) {
          // T5 Boss active with real displayName
          box.setTelemetry(
            makeTelemetrySnapshot({
              tick: 6000,
              tide: 5,
              ashers: [t5Boss],
              boss: {
                warningActive: false,
                barVisible: true,
                displayName: '铁脊执潮者',
                formIndex: 2,
                formLabel: '二阶',
                hpRatio: 0.5,
                visualRadius: 44,
                fullyInFrame: true,
                scrapCount: 0,
                deathFxActive: false,
              },
            }),
          );
        } else if (stepIdx === 2) {
          // Frame where boss bar is visible but displayName is temporarily empty -> must NOT overwrite with '执潮者'
          box.setTelemetry(
            makeTelemetrySnapshot({
              tick: 6001,
              tide: 5,
              ashers: [],
              boss: {
                warningActive: true,
                barVisible: true,
                displayName: '',
                formIndex: 2,
                formLabel: '二阶',
                hpRatio: 0.4,
                visualRadius: 44,
                fullyInFrame: true,
                scrapCount: 0,
                deathFxActive: false,
              },
            }),
          );
        } else if (stepIdx === 3) {
          // T5 Boss defeated
          box.setTelemetry(
            makeTelemetrySnapshot({
              tick: 6100,
              tide: 5,
              ashers: [],
              boss: {
                warningActive: false,
                barVisible: false,
                displayName: '铁脊执潮者',
                formIndex: 2,
                formLabel: '',
                hpRatio: 0,
                visualRadius: 44,
                fullyInFrame: true,
                scrapCount: 4,
                deathFxActive: true,
              },
            }),
          );
        } else if (stepIdx === 4) {
          // T8 peak-horde (>= 25 active) + low HP (<= 35%) + T10 Boss later
          box.setTelemetry(
            makeTelemetrySnapshot({
              tick: 9000,
              tide: 8,
              hp: 30,
              maxHp: 126,
              ashers: horde25,
              horde: {
                activeCount: 25,
                reserveCount: 6,
                horizonPressure: 0.8,
                swarmLodCount: 0,
                eliteCount: 2,
                lastKillClusterTier: null,
                lastKillClusterCount: 0,
                lastAggregatedHits: 0,
                lastAggregatedSpawns: 0,
              },
            }),
          );
        } else if (stepIdx === 5) {
          // T10 Boss active with low HP so low-hp triggers cleanly after peak-horde
          box.setTelemetry(
            makeTelemetrySnapshot({
              tick: 12000,
              tide: 10,
              hp: 20,
              maxHp: 126,
              ashers: [
                makeAsher({
                  id: 900,
                  kind: 'ash_warden_2',
                  name: '烬潮执潮者',
                  isBoss: true,
                  formIndex: 3,
                  simX: 270,
                  simY: 320,
                  hp: 600,
                  maxHp: 1200,
                }),
                makeAsher({ id: 901, kind: 'cinder-dart', simX: 260, simY: 790, hp: 17 }),
              ],
              horde: {
                activeCount: 2,
                reserveCount: 3,
                horizonPressure: 0.4,
                swarmLodCount: 0,
                eliteCount: 1,
                lastKillClusterTier: null,
                lastKillClusterCount: 0,
                lastAggregatedHits: 0,
                lastAggregatedSpawns: 0,
              },
              boss: {
                warningActive: false,
                barVisible: true,
                displayName: '烬潮执潮者',
                formIndex: 3,
                formLabel: '三阶',
                hpRatio: 0.5,
                visualRadius: 48,
                fullyInFrame: true,
                scrapCount: 0,
                deathFxActive: false,
              },
            }),
          );
        } else {
          // Defeat frame with cleared ashers -> deathContext MUST fall back to lastPreDefeatTelemetry
          box.setTelemetry(
            makeTelemetrySnapshot({
              tick: 12001,
              tide: 10,
              phase: 'defeat',
              hp: 0,
              maxHp: 126,
              ashers: [],
              meta: {
                ash: 120,
                totalAshEarned: 120,
                selectedTurretId: 'ashrain',
                unlockedTurretCount: 6,
                unlockedCardCount: 6,
                loadStatus: 'ok',
                armoryOpen: false,
                lastRunAshEarned: 120,
                settlementOpen: true,
                settlementRollMs: 1000,
                settlementRollComplete: true,
              },
            }),
          );
        }
        box.registerGameRaf(loop);
      };
      box.registerGameRaf(loop);

      const screenshotKeys: string[] = [];
      let handledNoteCount = 0;
      for (let i = 0; i < 45; i += 1) {
        if (!box.pumpOneNativeRaf()) break;
        while (handledNoteCount < box.notifications.length) {
          const note = box.notifications[handledNoteCount]!;
          handledNoteCount += 1;
          if (note['type'] === 'warmup-complete' || note['type'] === 'end-phase-enter') {
            box.resumeFromScreenshot();
          } else if (note['type'] === 'screenshot') {
            screenshotKeys.push(String(note['key']));
            box.resumeFromScreenshot();
          }
        }
        if (box.notifications.some((n) => n['type'] === 'done')) break;
      }

      const res = box.getResult();
      expect(res.outcome).toBe('defeat');
      expect(res.lastRunAshEarned).toBe(120);
      expect(res.bossEncounters).toHaveLength(2);
      expect(res.bossEncounters[0]).toMatchObject({
        tide: 5,
        displayName: '铁脊执潮者',
        defeated: true,
        defeatedTick: 6100,
        minHpRatio: 0,
        maxFormSeen: 2,
      });
      expect(res.bossEncounters[1]).toMatchObject({
        tide: 10,
        displayName: '烬潮执潮者',
        defeated: false,
        maxFormSeen: 3,
      });
      expect(screenshotKeys).toContain('peak-horde');
      expect(screenshotKeys).toContain('low-hp');
      expect(screenshotKeys).toContain('final');
      expect(res.deathContext).not.toBeNull();
      expect(res.deathContext?.activeAsherCount).toBe(2);
      expect(res.deathContext?.bossAlive).toBe(true);
      expect(res.deathContext?.bossDisplayName).toBe('烬潮执潮者');
      expect(res.deathContext?.nearDefenseLineTop5[0]?.simY).toBe(790);
    });

    it('waits >= 300ms virtual time in upgrade phase (C1-6), retries if input lock active, and records applied upgrades', () => {
      const box = createHarnessSandbox({
        mode: 'normal',
        turretId: 'mawbore',
        policy: 'tactical',
        maxFrames: 40,
        warmupFrames: 0,
        screenshotsEnabled: false,
      });

      const choices: readonly TelemetryUpgradeChoice[] = [
        { id: 'ballistics-sniper-horizon', name: '远界惯性', kind: 'rule_card' },
        { id: 'chassis-kill-vent', name: '杀烬急冷', kind: 'rule_card' },
        { id: 'chassis-cold-bore-chamber', name: '冷膛首弹', kind: 'rule_card' },
      ];
      let phase: TelemetrySnapshot['phase'] = 'upgrade';
      let tick = 500;
      let digitPressCount = 0;

      box.setTelemetry(
        makeTelemetrySnapshot({
          tick,
          tide: 1,
          phase,
          activeDraftKind: 'rule_card',
          upgradeChoices: choices,
        }),
      );

      const loop = (): void => {
        // Count Digit2 keydown events; reject first attempt to simulate input lock, accept second
        const digit2Presses = box.keyEvents.filter(
          (ev) => ev.type === 'keydown' && ev.code === 'Digit2',
        ).length;
        if (digit2Presses > digitPressCount) {
          digitPressCount = digit2Presses;
          if (digitPressCount >= 2 && phase === 'upgrade') {
            tick += 1;
            phase = 'combat';
          }
        }
        box.setTelemetry(
          makeTelemetrySnapshot({
            tick,
            tide: phase === 'upgrade' ? 1 : 2,
            phase,
            activeDraftKind: phase === 'upgrade' ? 'rule_card' : null,
            upgradeChoices: phase === 'upgrade' ? choices : [],
          }),
        );
        box.registerGameRaf(loop);
      };
      box.registerGameRaf(loop);

      // Resume frame-0 warmup-complete pause first
      box.pumpOneNativeRaf();
      expect(box.notifications.some((n) => n['type'] === 'warmup-complete')).toBe(true);
      box.resumeFromScreenshot();

      // First 17 frames (17 * 16.67ms = 283.3ms < 300ms): must NOT emit Digit key yet!
      for (let i = 0; i < 17; i += 1) {
        box.pumpOneNativeRaf();
      }
      expect(box.keyEvents.some((ev) => ev.code.startsWith('Digit'))).toBe(false);

      // Continue remaining frames: frame 18 hits >= 300ms (rejected by simulated lock), retry succeeds ~4 frames later
      for (let i = 0; i < 25; i += 1) {
        if (!box.pumpOneNativeRaf()) break;
        if (box.notifications.some((n) => n['type'] === 'done')) break;
      }

      const res = box.getResult();
      expect(digitPressCount).toBe(2);
      expect(res.upgradesPicked).toHaveLength(1);
      expect(res.upgradesPicked[0]).toMatchObject({
        slotIndex: 1,
        cardId: 'chassis-kill-vent',
        draftKind: 'rule_card',
      });
    });

    it('[C1-4] peak-horde screenshot waits for >= 18 visible on-road ashers (simY >= 180) instead of empty horizon mist', () => {
      const box = createHarnessSandbox({
        mode: 'normal',
        policy: 'dumb',
        turretId: 'ashrain',
        maxFrames: 40,
        warmupFrames: 0,
        screenshotsEnabled: true,
      });
      let frameIdx = 0;
      const makeCrowdSnapshot = (idx: number): TelemetrySnapshot => {
        const onRoad = idx >= 15;
        const ashers = Array.from({ length: 28 }, (_, i) =>
          makeAsher({
            id: i + 1,
            simX: 120 + (i % 7) * 45,
            simY: onRoad ? 210 + Math.floor(i / 7) * 45 : 85 + (i % 4) * 12,
          }),
        );
        return makeTelemetrySnapshot({
          tick: idx,
          tide: 8,
          phase: 'combat',
          ashers,
          horde: {
            activeCount: 28,
            reserveCount: 20,
            horizonPressure: 0.4,
            swarmLodCount: 0,
            eliteCount: 2,
            lastKillClusterTier: null,
            lastKillClusterCount: 0,
            lastAggregatedHits: 0,
            lastAggregatedSpawns: 0,
          },
        });
      };
      box.setTelemetry(makeCrowdSnapshot(1));
      const gameLoop = (): void => {
        frameIdx += 1;
        box.advanceWallMs(2);
        box.setTelemetry(makeCrowdSnapshot(frameIdx));
        box.registerGameRaf(gameLoop);
      };
      box.registerGameRaf(gameLoop);
      let notifCursor = 0;
      for (let i = 0; i < 60; i += 1) {
        if (!box.pumpOneNativeRaf()) break;
        let hitPeak = false;
        while (notifCursor < box.notifications.length) {
          const n = box.notifications[notifCursor]!;
          notifCursor += 1;
          if (n['type'] === 'warmup-complete') {
            box.resumeFromScreenshot();
          } else if (n['type'] === 'screenshot') {
            if (n['key'] === 'peak-horde') {
              hitPeak = true;
              break;
            }
            box.resumeFromScreenshot();
          }
        }
        if (hitPeak) break;
      }
      const peakShot = box.notifications.find(
        (n) => n['type'] === 'screenshot' && n['key'] === 'peak-horde',
      );
      expect(peakShot).toBeDefined();
      expect(Number(peakShot?.['frame'])).toBeGreaterThanOrEqual(15);
    });

    it('[C1-5] bossEncounters does NOT falsely stamp a vanished/breached Boss as defeated=true, minHpRatio=0', () => {
      const box = createHarnessSandbox({
        mode: 'normal',
        policy: 'dumb',
        turretId: 'ashrain',
        maxFrames: 12,
        warmupFrames: 0,
        screenshotsEnabled: false,
      });
      let frameIdx = 0;
      const makeBossSnapshot = (idx: number): TelemetrySnapshot => {
        const bossStillAlive = idx <= 4;
        return makeTelemetrySnapshot({
          tick: idx,
          tide: 5,
          phase: 'combat',
          kills: 50,
          hp: bossStillAlive ? 126 : 91,
          maxHp: 126,
          ashers: bossStillAlive
            ? [
                makeAsher({
                  id: 99,
                  kind: 'tidebringer-ironspine',
                  name: '执潮者 · 铁脊',
                  isBoss: true,
                  simY: 790,
                  hp: 224,
                  maxHp: 560,
                }),
              ]
            : [makeAsher({ id: 100, simY: 400 })],
          boss: {
            warningActive: false,
            barVisible: bossStillAlive,
            displayName: '执潮者 · 铁脊',
            formIndex: 2,
            formLabel: 'II',
            hpRatio: bossStillAlive ? 0.4 : 0,
            visualRadius: 44,
            fullyInFrame: bossStillAlive,
            scrapCount: 0,
            deathFxActive: false,
          },
        });
      };
      box.setTelemetry(makeBossSnapshot(1));
      const gameLoop = (): void => {
        frameIdx += 1;
        box.advanceWallMs(2);
        box.setTelemetry(makeBossSnapshot(frameIdx));
        box.registerGameRaf(gameLoop);
      };
      box.registerGameRaf(gameLoop);
      let bossWarmupResumed = false;
      for (let i = 0; i < 24; i += 1) {
        if (!box.pumpOneNativeRaf()) break;
        if (!bossWarmupResumed && box.notifications.some((n) => n['type'] === 'warmup-complete')) {
          bossWarmupResumed = true;
          box.resumeFromScreenshot();
        }
        if (box.notifications.some((n) => n['type'] === 'done')) break;
      }
      const result = box.getResult();
      expect(result.bossEncounters).toHaveLength(1);
      expect(result.bossEncounters[0]?.defeated).toBe(false);
      expect(result.bossEncounters[0]?.minHpRatio).toBeCloseTo(0.4, 2);
    });

    it('[C3-5] rafDtMs excludes warmup-to-measured boundary interval', () => {
      const box = createHarnessSandbox({
        mode: 'stress',
        policy: 'tactical',
        turretId: 'ashrain',
        warmupFrames: 5,
        maxFrames: 10,
        screenshotsEnabled: false,
      });
      let frameIdx = 0;
      box.setTelemetry(makeTelemetrySnapshot({ tick: 1, tide: 1, phase: 'combat' }));
      const gameLoop = (): void => {
        frameIdx += 1;
        box.advanceWallMs(2);
        box.setTelemetry(makeTelemetrySnapshot({ tick: frameIdx, tide: 1, phase: 'combat' }));
        box.registerGameRaf(gameLoop);
      };
      box.registerGameRaf(gameLoop);
      let c35WarmupResumed = false;
      let c35EndPhaseResumed = false;
      for (let i = 0; i < 30; i += 1) {
        if (!box.pumpOneNativeRaf()) break;
        if (!c35WarmupResumed && box.notifications.some((n) => n['type'] === 'warmup-complete')) {
          c35WarmupResumed = true;
          box.resumeFromScreenshot();
        }
        if (!c35EndPhaseResumed && box.notifications.some((n) => n['type'] === 'end-phase-enter')) {
          c35EndPhaseResumed = true;
          box.resumeFromScreenshot();
        }
        if (box.notifications.some((n) => n['type'] === 'done')) break;
      }
      const res = box.getResult();
      expect(res.measuredFrames).toBe(10);
      expect(res.rafDtMs).toHaveLength(9);
    });

    it('[C3-5] combatWallDurationMs strictly excludes intermission, upgrade, and post-defeat settlement wall time', () => {
      const box = createHarnessSandbox({
        mode: 'normal',
        policy: 'dumb',
        turretId: 'ashrain',
        maxFrames: 25,
        warmupFrames: 0,
        screenshotsEnabled: false,
      });
      let frameIdx = 0;
      const makePhaseSnap = (idx: number): TelemetrySnapshot => {
        if (idx <= 3 || (idx >= 9 && idx <= 10)) {
          return makeTelemetrySnapshot({ tick: idx, tide: 1, phase: 'combat' });
        }
        if (idx <= 8) {
          return makeTelemetrySnapshot({ tick: idx, tide: 1, phase: 'intermission' });
        }
        if (idx <= 15) {
          return makeTelemetrySnapshot({ tick: idx, tide: 1, phase: 'upgrade' });
        }
        return makeTelemetrySnapshot({
          tick: idx,
          tide: 1,
          phase: 'defeat',
          meta: {
            ash: 0,
            totalAshEarned: 0,
            selectedTurretId: 'ashrain',
            unlockedTurretCount: 6,
            unlockedCardCount: 6,
            loadStatus: 'ok',
            armoryOpen: false,
            lastRunAshEarned: 10,
            settlementOpen: true,
            settlementRollMs: 400,
            settlementRollComplete: idx >= 18,
          },
        });
      };
      box.setTelemetry(makePhaseSnap(1));
      const gameLoop = (): void => {
        frameIdx += 1;
        // Combat frames take 2ms; non-combat (intermission/upgrade/defeat) take 12ms
        const isCombatFrame = frameIdx <= 3 || (frameIdx >= 9 && frameIdx <= 10);
        box.advanceWallMs(isCombatFrame ? 2 : 12);
        box.setTelemetry(makePhaseSnap(frameIdx));
        box.registerGameRaf(gameLoop);
      };
      box.registerGameRaf(gameLoop);
      let c35WarmupResumed = false;
      let c35EndPhaseResumed = false;
      for (let i = 0; i < 30; i += 1) {
        if (!box.pumpOneNativeRaf()) break;
        if (!c35WarmupResumed && box.notifications.some((n) => n['type'] === 'warmup-complete')) {
          c35WarmupResumed = true;
          box.resumeFromScreenshot();
        }
        if (!c35EndPhaseResumed && box.notifications.some((n) => n['type'] === 'end-phase-enter')) {
          c35EndPhaseResumed = true;
          box.resumeFromScreenshot();
        }
        if (box.notifications.some((n) => n['type'] === 'done')) break;
      }
      const res = box.getResult();
      expect(res.outcome).toBe('defeat');
      expect(res.combatFrames).toBe(5);
      // Total wall time includes 13 non-combat frames (~156ms), while combatWallDurationMs covers
      // ONLY the 5 combat frames (~10ms), even across the intermission->combat boundary on frame 9.
      expect(res.wallDurationMs).toBeGreaterThanOrEqual(120);
      expect(res.combatWallDurationMs).toBeGreaterThan(0);
      expect(res.combatWallDurationMs).toBeLessThanOrEqual(12);
    });

    it('[R25-3.1/R25-3.3] warmup-complete pauses rAF at renderedFrames===warmupFrames before measured frame 1, and PerformanceObserver keeps pre-pause combat longtasks', () => {
      // 1. Warmup pause handshake: pauses at frame 4 (warmupFrames=4) before measuredFrames===1
      const warmupBox = createHarnessSandbox({
        mode: 'stress',
        policy: 'tactical',
        turretId: 'ashrain',
        maxFrames: 6,
        warmupFrames: 4,
        screenshotsEnabled: false,
      });
      let wFrame = 0;
      const wLoop = (): void => {
        wFrame += 1;
        warmupBox.advanceWallMs(2);
        warmupBox.setTelemetry(makeTelemetrySnapshot({ tick: wFrame, tide: 1, phase: 'combat' }));
        warmupBox.registerGameRaf(wLoop);
      };
      warmupBox.setTelemetry(makeTelemetrySnapshot({ tick: 0, tide: 1, phase: 'combat' }));
      warmupBox.registerGameRaf(wLoop);

      for (let i = 0; i < 10; i += 1) {
        if (!warmupBox.pumpOneNativeRaf()) break;
      }
      const warmupEvt = warmupBox.notifications.find((n) => n['type'] === 'warmup-complete');
      expect(warmupEvt).toBeDefined();
      expect(warmupEvt?.['frame']).toBe(4);
      // Must stay paused at renderedFrames === 4 until host resumes after post-warmup GC!
      expect(warmupBox.getResult().renderedFrames).toBe(4);
      expect(warmupBox.getResult().measuredFrames).toBe(0);

      // Simulate 50ms post-warmup CDP GC pause, then resume
      warmupBox.advanceWallMs(50);
      warmupBox.resumeFromScreenshot();
      for (let i = 0; i < 10; i += 1) {
        if (!warmupBox.pumpOneNativeRaf()) break;
      }
      const wRes = warmupBox.getResult();
      expect(wRes.measuredFrames).toBe(6);
      expect(wRes.rafDtMs).toHaveLength(5);
      expect(Math.max(...wRes.rafDtMs)).toBeLessThan(10);
      // Warmup pause (50ms) must NOT be subtracted from post-warmup wallDurationMs
      expect(wRes.screenshotPauseMs).toBe(0);

      // 2. Pre-pause combat longtask delivered WHILE pausedForScreenshot !== null must NOT be dropped (R25-3.3)
      const ltBox = createHarnessSandbox({
        mode: 'stress',
        policy: 'tactical',
        turretId: 'ashrain',
        maxFrames: 70,
        warmupFrames: 0,
        screenshotsEnabled: true,
      });
      let ltFrame = 0;
      const ltLoop = (): void => {
        ltFrame += 1;
        ltBox.advanceWallMs(2);
        ltBox.setTelemetry(makeTelemetrySnapshot({ tick: ltFrame, tide: 1, phase: 'combat' }));
        ltBox.registerGameRaf(ltLoop);
      };
      ltBox.setTelemetry(makeTelemetrySnapshot({ tick: 0, tide: 1, phase: 'combat' }));
      ltBox.registerGameRaf(ltLoop);

      let prePauseTimestamp = 0;
      let ltWarmupResumed = false;
      for (let i = 0; i < 70; i += 1) {
        if (i === 55) {
          prePauseTimestamp = ltBox.getWallMs();
        }
        if (!ltBox.pumpOneNativeRaf()) break;
        if (!ltWarmupResumed && ltBox.notifications.some((n) => n['type'] === 'warmup-complete')) {
          ltWarmupResumed = true;
          ltBox.resumeFromScreenshot();
          continue;
        }
        if (ltBox.notifications.some((n) => n['type'] === 'screenshot')) {
          break;
        }
      }
      const duringPauseTimestamp = ltBox.getWallMs() + 5;
      // Deliver BOTH a real pre-pause combat longtask AND a during-pause longtask while screenshot pause is active
      ltBox.emitLongTasks([
        { startTime: prePauseTimestamp, duration: 72 },
        { startTime: duringPauseTimestamp, duration: 95 },
      ]);
      const ltRes = ltBox.getResult();
      expect(ltRes.combatLongTaskCount).toBe(1);
      expect(ltRes.combatMaxLongTaskMs).toBe(72);
    });

    it('[R26-3.1/R26-3.3] normal-mode warmupFrames=0 pauses on warmup-complete (frame 0) before measured frame 1, emits frame-stamped heapTimeline & unlockedCardCount', () => {
      const box = createHarnessSandbox({
        mode: 'normal',
        turretId: 'ashrain',
        policy: 'tactical',
        maxFrames: 4,
        warmupFrames: 0,
        screenshotsEnabled: false,
      });

      let tick = 0;
      box.setHeapUsedMb(42.5);
      box.setTelemetry(makeTelemetrySnapshot({ tick: 0 }));
      const loop = (): void => {
        tick += 1;
        box.advanceWallMs(2);
        box.setTelemetry(makeTelemetrySnapshot({ tick }));
        box.registerGameRaf(loop);
      };
      box.registerGameRaf(loop);

      // First native rAF emits booted + warmup-complete at frame 0 and pauses BEFORE measured frame 1
      expect(box.pumpOneNativeRaf()).toBe(true);
      const warmupNotif = box.notifications.find((n) => n['type'] === 'warmup-complete');
      expect(warmupNotif).toBeDefined();
      expect(warmupNotif?.['frame']).toBe(0);
      expect(box.getResult().renderedFrames).toBe(0);
      expect(box.getResult().measuredFrames).toBe(0);

      // Pause duration during pre-measurement GC must NOT pollute screenshotPauseMs
      box.advanceWallMs(40);
      box.resumeFromScreenshot();

      for (let i = 0; i < 10; i += 1) {
        if (!box.pumpOneNativeRaf()) break;
        if (box.notifications.some((n) => n['type'] === 'done')) break;
      }

      const res = box.getResult();
      expect(res.finished).toBe(true);
      expect(res.renderedFrames).toBe(4);
      expect(res.measuredFrames).toBe(4);
      expect(res.screenshotPauseMs).toBe(0);
      expect(res.heapTimeline).toEqual([{ frame: 4, usedMb: 42.5 }]);
      expect(res.unlockedCardCount).toBe(6);
    });

    it('[R26-3.2] hitstopFrozenFrames counts strictly tick-frozen combat frames (not trigger frames) and excludes frozen frames from simActiveCombatFrameWorkMs', () => {
      const box = createHarnessSandbox({
        mode: 'normal',
        turretId: 'ashrain',
        policy: 'tactical',
        maxFrames: 5,
        warmupFrames: 0,
        screenshotsEnabled: false,
      });

      // Simulate exact AshtideScene hitstop lifecycle:
      // f1: tick 0->1, hitstopMs=32 (trigger frame: full sim RAN!)
      // f2: tick 1->1, hitstopMs=15 (frozen frame: sim skipped)
      // f3: tick 1->1, hitstopMs=0  (unfreeze drain frame: sim skipped)
      // f4: tick 1->2, hitstopMs=0  (normal resumed combat frame: full sim RAN!)
      // f5: tick 2->3, hitstopMs=0  (normal combat frame: full sim RAN!)
      const frameScript = [
        { tick: 1, hitstopMs: 32, workMs: 3.0 },
        { tick: 1, hitstopMs: 15, workMs: 0.4 },
        { tick: 1, hitstopMs: 0, workMs: 0.5 },
        { tick: 2, hitstopMs: 0, workMs: 2.8 },
        { tick: 3, hitstopMs: 0, workMs: 2.6 },
      ] as const;
      let idx = 0;
      box.setTelemetry(makeTelemetrySnapshot({ tick: 0, hitstopMs: 0 }));
      const loop = (): void => {
        const step = frameScript[Math.min(idx, frameScript.length - 1)]!;
        idx += 1;
        box.advanceWallMs(step.workMs);
        box.setTelemetry(makeTelemetrySnapshot({ tick: step.tick, hitstopMs: step.hitstopMs }));
        box.registerGameRaf(loop);
      };
      box.registerGameRaf(loop);

      let resumedWarmup = false;
      for (let i = 0; i < 15; i += 1) {
        if (!box.pumpOneNativeRaf()) break;
        if (!resumedWarmup && box.notifications.some((n) => n['type'] === 'warmup-complete')) {
          resumedWarmup = true;
          box.resumeFromScreenshot();
        }
        if (box.notifications.some((n) => n['type'] === 'done')) break;
      }

      const res = box.getResult();
      expect(res.hitstopFrozenFrames).toBe(2);
      expect(res.combatFrameWorkMs).toHaveLength(5);
      expect(res.simActiveCombatFrameWorkMs).toHaveLength(3);
    });

    it('[EXP-4] tracks unique seenAshlingKinds, per-draft offeredCardIds, unrecognized expansion IDs (excluding bosses), preserves __proto__ keys, and syncs pre-applied ?tide=<N> appliedUpgrades before frame 1', () => {
      const knownDragger = makeAsher({ id: 101, kind: 'ash-dragger', simX: 270, simY: 360 });
      const newFuture1 = makeAsher({ id: 102, kind: 'exp-ashling-future', name: '未来灰者', simX: 220, simY: 340 });
      const newFuture2 = makeAsher({ id: 103, kind: 'exp-ashling-future', name: '未来灰者', simX: 310, simY: 320 });
      const protoAsher = makeAsher({ id: 104, kind: '__proto__', name: '原型探针', simX: 260, simY: 310 });
      const boss4 = makeAsher({
        id: 999,
        kind: 'tidebringer-ashencrown',
        name: '终烬执潮者',
        isBoss: true,
        simX: 270,
        simY: 220,
      });

      const runFrame1SyncCheck = (appliedUpgrades: readonly string[]) => {
        // Ashlance base heat = 12.0, Tier 2 mult = 1.20:
        // - appliedUpgrades=[] -> nextShot=0.144, safeCeiling=0.841, downThreshold=0.801 -> heat 74/100 stays in Tier 2 (0 downshifts, no holdFire)
        // - appliedUpgrades=['chassis-charge-capacitor'] (1.66x) -> nextShot=0.2390, safeCeiling=0.7460 -> heat 74/100 MUST downshift on frame 1!
        const singleFrameBox = createHarnessSandbox({
          mode: 'normal',
          turretId: 'ashlance',
          policy: 'tactical',
          maxFrames: 1,
          warmupFrames: 0,
          screenshotsEnabled: false,
        });
        const snap = makeTelemetrySnapshot({
          tick: 0,
          tide: 12,
          phase: 'combat',
          devStartTide: 12,
          appliedUpgrades,
          ashers: [knownDragger],
          turret: {
            heat: 74,
            maxHeat: 100,
            overheated: false,
            throttleTier: 2,
            throttleLabel: '连射',
            inRedlineZone: true,
            redlineDamageBonus: 0.25,
          },
        });
        singleFrameBox.setTelemetry(snap);
        const loop = (): void => {
          singleFrameBox.advanceWallMs(1.5);
          singleFrameBox.setTelemetry({ ...snap, tick: 1 });
          singleFrameBox.registerGameRaf(loop);
        };
        singleFrameBox.registerGameRaf(loop);
        let resumed = false;
        for (let i = 0; i < 6; i += 1) {
          if (!singleFrameBox.pumpOneNativeRaf()) break;
          if (!resumed && singleFrameBox.notifications.some((n) => n['type'] === 'warmup-complete')) {
            resumed = true;
            singleFrameBox.resumeFromScreenshot();
          }
          if (singleFrameBox.notifications.some((n) => n['type'] === 'done')) break;
        }
        return {
          result: singleFrameBox.getResult(),
          rmbDownCount: singleFrameBox.mouseEvents.filter((m) => m.type === 'mousedown' && m.button === 2).length,
        };
      };

      // Negative control: without pre-applied chassis-charge-capacitor, frame 1 MUST NOT downshift or hold fire
      const negativeCtrl = runFrame1SyncCheck([]);
      expect(negativeCtrl.result.throttleDownCount).toBe(0);
      expect(negativeCtrl.rmbDownCount).toBe(0);

      // Positive proof: with pre-applied chassis-charge-capacitor, boot sync MUST trigger downshift specifically on frame 1
      const positiveFrame1 = runFrame1SyncCheck(['chassis-charge-capacitor']);
      expect(positiveFrame1.result.throttleDownCount).toBe(1);

      const box = createHarnessSandbox({
        mode: 'normal',
        turretId: 'ashlance',
        policy: 'tactical',
        maxFrames: 12,
        warmupFrames: 0,
        screenshotsEnabled: false,
      });

      const draftChoices: readonly TelemetryUpgradeChoice[] = [
        { id: 'exp-card-new-alpha', name: '新测试卡', kind: 'rule_card' },
        { id: 'ballistics-ricochet-edge', name: '弹射刃', kind: 'rule_card' },
        { id: 'tuning-barrel-rifling', name: '膛线校准', kind: 'field_tuning' },
        { id: '__proto__', name: '原型卡', kind: 'rule_card' },
      ];

      const makeStepSnapshot = (step: number): TelemetrySnapshot => {
        const isUpgrade = step >= 4 && step <= 8;
        return makeTelemetrySnapshot({
          tick: isUpgrade ? 40 : step * 10,
          tide: 12,
          phase: isUpgrade ? 'upgrade' : 'combat',
          kills: 500 + (step > 0 ? Math.min(step, 3) : 0),
          devStartTide: 12,
          appliedUpgrades: ['chassis-charge-capacitor'],
          upgradeChoices: isUpgrade ? draftChoices : [],
          ashers: isUpgrade ? [] : [knownDragger, newFuture1, newFuture2, protoAsher, boss4],
          turret: {
            heat: 74,
            maxHeat: 100,
            overheated: false,
            throttleTier: 2,
            throttleLabel: '连射',
            inRedlineZone: true,
            redlineDamageBonus: 0.25,
          },
        });
      };

      let step = 0;
      box.setTelemetry(makeStepSnapshot(0));
      const loop = (): void => {
        step += 1;
        box.advanceWallMs(1.5);
        box.setTelemetry(makeStepSnapshot(step));
        box.registerGameRaf(loop);
      };
      box.registerGameRaf(loop);

      let resumedWarmup = false;
      for (let i = 0; i < 20; i += 1) {
        if (!box.pumpOneNativeRaf()) break;
        if (!resumedWarmup && box.notifications.some((n) => n['type'] === 'warmup-complete')) {
          resumedWarmup = true;
          box.resumeFromScreenshot();
        }
        if (box.notifications.some((n) => n['type'] === 'done')) break;
      }

      const res = box.getResult();
      expect(res.reportedStartTide).toBe(12);
      // Pre-seeded ?tide=<N> baseline kills (500) must NOT inflate first tide's killsInTide
      expect(res.tideTimeline[0]?.killsInTide).toBe(3);
      // Deduplicated by asher.id across frames, and preserves '__proto__' as an own enumerable key
      expect(Object.prototype.hasOwnProperty.call(res.seenAshlingKinds, '__proto__')).toBe(true);
      expect(res.seenAshlingKinds['__proto__']).toBe(1);
      expect(res.seenAshlingKinds['ash-dragger']).toBe(1);
      expect(res.seenAshlingKinds['exp-ashling-future']).toBe(2);
      expect(res.seenAshlingKinds['tidebringer-ashencrown']).toBe(1);
      // Non-boss unknown ashlings flagged; Boss kind excluded from unrecognizedAshlingKinds
      expect(res.unrecognizedAshlingKinds).toEqual(['__proto__', 'exp-ashling-future']);
      // D3.1: preAppliedUpgrades & appliedUpgrades exported cleanly for jump-start provenance
      expect(res.preAppliedUpgrades).toEqual(['chassis-charge-capacitor']);
      expect(res.appliedUpgrades).toEqual(['chassis-charge-capacitor']);
      // Deduplicated per upgrade draft screen (not incremented on each upgrade frame) and preserves '__proto__'
      expect(Object.prototype.hasOwnProperty.call(res.offeredCardIds, '__proto__')).toBe(true);
      expect(res.offeredCardIds['__proto__']).toBe(1);
      expect(res.offeredCardIds['ballistics-ricochet-edge']).toBe(1);
      expect(res.offeredCardIds['exp-card-new-alpha']).toBe(1);
      expect(res.offeredCardIds['tuning-barrel-rifling']).toBe(1);
      expect(res.unrecognizedOfferedCardIds).toEqual(['__proto__', 'exp-card-new-alpha']);
    });

    it('[D1.5/D4.1] freezes perf recording on end-phase entry, waits up to 320 frames for 793ec6b Climax victory outro+roll, and eliminates false stress unrecognizedAshlings warnings', () => {
      const runEndPhaseSettleTest = (opts: {
        readonly phase: 'victory' | 'defeat';
        readonly devStartTide: number | null;
        readonly rollReadyOnEndFrame: number | null;
        readonly tide?: number;
      }) => {
        const box = createHarnessSandbox({
          mode: 'normal',
          turretId: 'ashrain',
          policy: 'tactical',
          maxFrames: 400,
          warmupFrames: 0,
          screenshotsEnabled: false,
        });
        let totalSteps = 0;
        let endFrames = 0;
        const makeSnap = (isEnd: boolean): TelemetrySnapshot =>
          makeTelemetrySnapshot({
            tick: 100 + totalSteps,
            tide: opts.tide ?? 20,
            phase: isEnd ? opts.phase : 'combat',
            devStartTide: opts.devStartTide,
            meta: {
              ash: 100,
              totalAshEarned: 100,
              selectedTurretId: 'ashrain',
              unlockedTurretCount: 6,
              unlockedCardCount: 16,
              loadStatus: 'ok',
              armoryOpen: false,
              lastRunAshEarned: opts.devStartTide === null ? 280 : 0,
              settlementOpen: isEnd && opts.devStartTide === null,
              settlementRollMs:
                opts.rollReadyOnEndFrame !== null && endFrames >= opts.rollReadyOnEndFrame
                  ? 900
                  : 0,
              settlementRollComplete:
                opts.rollReadyOnEndFrame !== null && endFrames >= opts.rollReadyOnEndFrame,
            },
          });

        box.setTelemetry(makeSnap(false));
        const loop = (): void => {
          totalSteps += 1;
          const isEnd = totalSteps > 3; // 3 combat frames, then end-phase
          if (isEnd) endFrames += 1;
          box.advanceWallMs(isEnd ? 0.2 : 2.0);
          box.setTelemetry(makeSnap(isEnd));
          box.registerGameRaf(loop);
        };
        box.registerGameRaf(loop);

        let resumed = false;
        let endPhaseResumed = false;
        for (let i = 0; i < 400; i += 1) {
          if (!box.pumpOneNativeRaf()) break;
          if (!resumed && box.notifications.some((n) => n['type'] === 'warmup-complete')) {
            resumed = true;
            box.resumeFromScreenshot();
          }
          if (!endPhaseResumed && box.notifications.some((n) => n['type'] === 'end-phase-enter')) {
            endPhaseResumed = true;
            box.resumeFromScreenshot();
          }
          if (box.notifications.some((n) => n['type'] === 'done')) break;
        }
        return box.getResult();
      };

      // 1. Full-run T20 victory waits cleanly through 175-frame Climax curtain + roll,
      //    AND freezes measuredFrames / frameWorkMs on end-phase entry (only the 3 combat frames recorded!)
      const climaxVictory = runEndPhaseSettleTest({
        phase: 'victory',
        devStartTide: null,
        rollReadyOnEndFrame: 175,
      });
      expect(climaxVictory.outcome).toBe('victory');
      expect(climaxVictory.renderedFrames).toBe(178); // 3 combat + 175 end-phase settle
      expect(climaxVictory.measuredFrames).toBe(3);
      expect(climaxVictory.frameWorkMs).toHaveLength(3);

      // 2. Defeat fallback caps at 60 settle frames and freezes perf on end-phase entry
      const defeatFallback = runEndPhaseSettleTest({
        phase: 'defeat',
        devStartTide: null,
        rollReadyOnEndFrame: null,
      });
      expect(defeatFallback.outcome).toBe('defeat');
      expect(defeatFallback.renderedFrames).toBe(63);
      expect(defeatFallback.measuredFrames).toBe(3);

      // 3. Non-climax dev-jump victory (tide < 20, no climax outro) caps at 60 settle frames
      const devJumpVictory = runEndPhaseSettleTest({
        phase: 'victory',
        devStartTide: 10,
        tide: 10,
        rollReadyOnEndFrame: null,
      });
      expect(devJumpVictory.outcome).toBe('victory');
      expect(devJumpVictory.renderedFrames).toBe(63);

      // 4. Full-run T20 Climax victory hard ceiling caps at 320 settle frames (793ec6b 3-act outro + roll)
      const ceilingVictory = runEndPhaseSettleTest({
        phase: 'victory',
        devStartTide: null,
        rollReadyOnEndFrame: null,
      });
      expect(ceilingVictory.outcome).toBe('victory');
      expect(ceilingVictory.renderedFrames).toBe(323);

      // 5. [P1-5] Screenshot pause on the active frame immediately before defeat MUST NOT be
      //    double-subtracted from frozen end-phase wallDurationMs!
      const pauseBeforeDefeatBox = createHarnessSandbox({
        mode: 'normal',
        turretId: 'ashrain',
        policy: 'tactical',
        maxFrames: 100,
        warmupFrames: 0,
        screenshotsEnabled: true,
      });
      let pStep = 0;
      const makePauseSnap = (step: number): TelemetrySnapshot => {
        const isDefeat = step > 3;
        return makeTelemetrySnapshot({
          tick: 100 + step,
          tide: 10,
          phase: isDefeat ? 'defeat' : 'combat',
          hp: isDefeat ? 0 : step === 3 ? 20 : 100,
          maxHp: 126,
          meta: {
            ash: 50,
            totalAshEarned: 50,
            selectedTurretId: 'ashrain',
            unlockedTurretCount: 6,
            unlockedCardCount: 16,
            loadStatus: 'ok',
            armoryOpen: false,
            lastRunAshEarned: 50,
            settlementOpen: isDefeat,
            settlementRollMs: isDefeat ? 900 : 0,
            settlementRollComplete: isDefeat,
          },
        });
      };
      pauseBeforeDefeatBox.setTelemetry(makePauseSnap(0));
      const pauseLoop = (): void => {
        pStep += 1;
        pauseBeforeDefeatBox.advanceWallMs(2.0);
        pauseBeforeDefeatBox.setTelemetry(makePauseSnap(pStep));
        pauseBeforeDefeatBox.registerGameRaf(pauseLoop);
      };
      pauseBeforeDefeatBox.registerGameRaf(pauseLoop);
      let pauseNotifCursor = 0;
      let sawLowHpShot = false;
      for (let i = 0; i < 40; i += 1) {
        if (!pauseBeforeDefeatBox.pumpOneNativeRaf()) break;
        while (pauseNotifCursor < pauseBeforeDefeatBox.notifications.length) {
          const n = pauseBeforeDefeatBox.notifications[pauseNotifCursor]!;
          pauseNotifCursor += 1;
          if (n['type'] === 'warmup-complete' || n['type'] === 'end-phase-enter') {
            pauseBeforeDefeatBox.resumeFromScreenshot();
          } else if (n['type'] === 'screenshot') {
            if (n['key'] === 'low-hp') {
              sawLowHpShot = true;
              pauseBeforeDefeatBox.advanceWallMs(300);
            }
            pauseBeforeDefeatBox.resumeFromScreenshot();
          }
        }
        if (pauseBeforeDefeatBox.notifications.some((n) => n['type'] === 'done')) break;
      }
      const pauseRes = pauseBeforeDefeatBox.getResult();
      expect(sawLowHpShot).toBe(true);
      expect(pauseRes.outcome).toBe('defeat');
      expect(pauseRes.measuredFrames).toBe(3);
      expect(pauseRes.wallDurationMs).toBeCloseTo(6, 1);

      // D4.1: Stress mode whitelists synthetic stress kinds (ash_crawler/ash_sprinter/ash_armored)
      // so stress runs emit zero false unrecognizedAshlings warnings, while unknown kinds still alert.
      const stressBox = createHarnessSandbox({
        mode: 'stress',
        turretId: 'ashrain',
        policy: 'tactical',
        maxFrames: 4,
        warmupFrames: 0,
        screenshotsEnabled: false,
      });
      const stressAshers = [
        makeAsher({ id: 1, kind: 'ash_crawler', isBoss: false }),
        makeAsher({ id: 2, kind: 'ash_sprinter', isBoss: false }),
        makeAsher({ id: 3, kind: 'ash_armored', isBoss: false }),
        makeAsher({ id: 4, kind: 'warden', isBoss: true }),
      ];
      let sStep = 0;
      stressBox.setTelemetry(makeTelemetrySnapshot({ tick: 0, ashers: stressAshers }));
      const stressLoop = (): void => {
        sStep += 1;
        stressBox.advanceWallMs(1.5);
        stressBox.setTelemetry(makeTelemetrySnapshot({ tick: sStep, ashers: stressAshers }));
        stressBox.registerGameRaf(stressLoop);
      };
      stressBox.registerGameRaf(stressLoop);
      let stressResumed = false;
      for (let i = 0; i < 10; i += 1) {
        if (!stressBox.pumpOneNativeRaf()) break;
        if (!stressResumed && stressBox.notifications.some((n) => n['type'] === 'warmup-complete')) {
          stressResumed = true;
          stressBox.resumeFromScreenshot();
        }
        if (stressBox.notifications.some((n) => n['type'] === 'done')) break;
      }
      const stressRes = stressBox.getResult();
      expect(stressRes.seenAshlingKinds).toEqual({
        ash_armored: 1,
        ash_crawler: 1,
        ash_sprinter: 1,
        warden: 1,
      });
      expect(stressRes.unrecognizedAshlingKinds).toEqual([]);
    });

    it('[R29-D3-1] freezes heapSamplesMb/heapTimeline/progress at end-phase entry and emits end-phase-enter before settlement frames', () => {
      const box = createHarnessSandbox({
        mode: 'normal',
        turretId: 'ashrain',
        policy: 'tactical',
        maxFrames: 400,
        warmupFrames: 0,
        screenshotsEnabled: false,
      });
      let step = 0;
      let endFrames = 0;
      const makeSnap = (isVictory: boolean): TelemetrySnapshot =>
        makeTelemetrySnapshot({
          tick: 100 + step,
          tide: 20,
          phase: isVictory ? 'victory' : 'combat',
          devStartTide: null,
          meta: {
            ash: 280,
            totalAshEarned: 280,
            selectedTurretId: 'ashrain',
            unlockedTurretCount: 6,
            unlockedCardCount: 16,
            loadStatus: 'ok',
            armoryOpen: false,
            lastRunAshEarned: 280,
            settlementOpen: isVictory,
            settlementRollMs: endFrames >= 175 ? 900 : 0,
            settlementRollComplete: endFrames >= 175,
          },
        });

      box.setHeapUsedMb(40);
      box.setTelemetry(makeSnap(false));
      const loop = (): void => {
        step += 1;
        const isVictory = step > 10;
        if (isVictory) {
          endFrames += 1;
          box.setHeapUsedMb(58);
        } else {
          box.setHeapUsedMb(40);
        }
        box.advanceWallMs(isVictory ? 0.2 : 2.0);
        box.setTelemetry(makeSnap(isVictory));
        box.registerGameRaf(loop);
      };
      box.registerGameRaf(loop);

      let cursor = 0;
      for (let i = 0; i < 260; i += 1) {
        if (!box.pumpOneNativeRaf()) break;
        while (cursor < box.notifications.length) {
          const n = box.notifications[cursor]!;
          cursor += 1;
          if (n['type'] === 'warmup-complete' || n['type'] === 'end-phase-enter') {
            box.resumeFromScreenshot();
          }
        }
        if (box.notifications.some((n) => n['type'] === 'done')) break;
      }

      const res = box.getResult();
      expect(res.outcome).toBe('victory');
      expect(res.measuredFrames).toBe(10);
      expect(res.renderedFrames).toBe(185);
      // Heap MUST be frozen at the 10-frame pre-settlement combat boundary (40 MB, never 58 MB at frames 60/120/180/185!)
      expect(res.heapTimeline).toEqual([{ frame: 10, usedMb: 40 }]);
      expect(res.heapSamplesMb).toEqual([40]);
      expect(computeHeapSummary(res.heapTimeline)).toEqual({
        startMb: 40,
        peakMb: 40,
        endMb: 40,
        slopeMbPer1kFrames: null,
      });
      const endPhaseEvt = box.notifications.find((n) => n['type'] === 'end-phase-enter');
      expect(endPhaseEvt).toBeDefined();
      expect(endPhaseEvt?.['frame']).toBe(10);
    });

    it('[R29-R2-P1-1/P1-2] emits end-phase-enter even when boss screenshot or warmup boundary coincides with defeat, never fires warmup-complete during settlement, and keeps endPhaseFrozenFrame <= renderedFrames', () => {
      // Case A (P1-1a): boss bar becomes eligible for 'boss' screenshot on exact defeat entry frame
      const bossDefeatBox = createHarnessSandbox({
        mode: 'normal',
        turretId: 'ashrain',
        policy: 'tactical',
        maxFrames: 200,
        warmupFrames: 0,
        screenshotsEnabled: true,
      });
      let bStep = 0;
      const makeBossSnap = (isDefeat: boolean): TelemetrySnapshot =>
        makeTelemetrySnapshot({
          tick: 100 + bStep,
          tide: 5,
          phase: isDefeat ? 'defeat' : 'combat',
          hp: isDefeat ? 0 : 100,
          maxHp: 120,
          boss: {
            barVisible: true,
            warningActive: false,
            fullyInFrame: true,
            hpRatio: 0.4,
            formIndex: 2,
            formLabel: '裂脊召潮',
            visualRadius: 48,
            scrapCount: 0,
            deathFxActive: false,
            displayName: '执潮者 · 铁脊',
          },
          meta: {
            ash: 40,
            totalAshEarned: 40,
            selectedTurretId: 'ashrain',
            unlockedTurretCount: 6,
            unlockedCardCount: 16,
            loadStatus: 'ok',
            armoryOpen: false,
            lastRunAshEarned: 40,
            settlementOpen: isDefeat,
            settlementRollMs: isDefeat ? 900 : 0,
            settlementRollComplete: isDefeat,
          },
        });
      bossDefeatBox.setHeapUsedMb(36);
      bossDefeatBox.setTelemetry(makeBossSnap(false));
      const bLoop = (): void => {
        bStep += 1;
        // Frames 1..89 combat (bossBarVisibleFrames=89), frame 90 defeat (bossBarVisibleFrames=90!)
        const isDefeat = bStep >= 90;
        bossDefeatBox.setHeapUsedMb(isDefeat ? 54 : 36);
        bossDefeatBox.advanceWallMs(isDefeat ? 0.2 : 2.0);
        bossDefeatBox.setTelemetry(makeBossSnap(isDefeat));
        bossDefeatBox.registerGameRaf(bLoop);
      };
      bossDefeatBox.registerGameRaf(bLoop);
      let bCursor = 0;
      for (let i = 0; i < 160; i += 1) {
        if (!bossDefeatBox.pumpOneNativeRaf()) break;
        while (bCursor < bossDefeatBox.notifications.length) {
          const n = bossDefeatBox.notifications[bCursor]!;
          bCursor += 1;
          if (
            n['type'] === 'warmup-complete' ||
            n['type'] === 'screenshot' ||
            n['type'] === 'end-phase-enter'
          ) {
            bossDefeatBox.resumeFromScreenshot();
          }
        }
        if (bossDefeatBox.notifications.some((n) => n['type'] === 'done')) break;
      }
      const bossShots = bossDefeatBox.notifications.filter(
        (n) => n['type'] === 'screenshot' && n['key'] === 'boss',
      );
      expect(bossShots).toHaveLength(0);
      const bossEndPhaseEvt = bossDefeatBox.notifications.find((n) => n['type'] === 'end-phase-enter');
      expect(bossEndPhaseEvt).toBeDefined();
      expect(bossEndPhaseEvt?.['frame']).toBe(89);

      // Case B (P1-1b): defeat on exact warmup boundary (warmupFrames=10, defeat on frame 10)
      const boundaryBox = createHarnessSandbox({
        mode: 'normal',
        turretId: 'ashrain',
        policy: 'tactical',
        maxFrames: 200,
        warmupFrames: 10,
        screenshotsEnabled: false,
      });
      let wStep = 0;
      const makeWarmupSnap = (isDefeat: boolean, rollDone: boolean): TelemetrySnapshot =>
        makeTelemetrySnapshot({
          tick: 10 + wStep,
          tide: 1,
          phase: isDefeat ? 'defeat' : 'combat',
          hp: isDefeat ? 0 : 100,
          maxHp: 120,
          meta: {
            ash: 10,
            totalAshEarned: 10,
            selectedTurretId: 'ashrain',
            unlockedTurretCount: 6,
            unlockedCardCount: 16,
            loadStatus: 'ok',
            armoryOpen: false,
            lastRunAshEarned: 10,
            settlementOpen: isDefeat,
            settlementRollMs: rollDone ? 900 : 0,
            settlementRollComplete: rollDone,
          },
        });
      boundaryBox.setHeapUsedMb(30);
      boundaryBox.setTelemetry(makeWarmupSnap(false, false));
      const wLoop = (): void => {
        wStep += 1;
        const isDefeat = wStep >= 10;
        boundaryBox.setHeapUsedMb(isDefeat ? 55 : 30);
        boundaryBox.advanceWallMs(2.0);
        boundaryBox.setTelemetry(makeWarmupSnap(isDefeat, wStep >= 12));
        boundaryBox.registerGameRaf(wLoop);
      };
      boundaryBox.registerGameRaf(wLoop);
      let wCursor = 0;
      for (let i = 0; i < 120; i += 1) {
        if (!boundaryBox.pumpOneNativeRaf()) break;
        while (wCursor < boundaryBox.notifications.length) {
          const n = boundaryBox.notifications[wCursor]!;
          wCursor += 1;
          if (n['type'] === 'warmup-complete' || n['type'] === 'end-phase-enter') {
            boundaryBox.resumeFromScreenshot();
          }
        }
        if (boundaryBox.notifications.some((n) => n['type'] === 'done')) break;
      }
      expect(boundaryBox.notifications.some((n) => n['type'] === 'warmup-complete')).toBe(false);
      const boundaryEndEvt = boundaryBox.notifications.find((n) => n['type'] === 'end-phase-enter');
      expect(boundaryEndEvt).toBeDefined();
      expect(boundaryEndEvt?.['frame']).toBe(9);
      expect(boundaryBox.getResult().heapTimeline).toEqual([{ frame: 9, usedMb: 30 }]);

      // Case C (P1-2): defeat inside warmup (warmupFrames=10, defeat on frame 5, 60-frame settle)
      const earlyBox = createHarnessSandbox({
        mode: 'normal',
        turretId: 'ashrain',
        policy: 'tactical',
        maxFrames: 200,
        warmupFrames: 10,
        screenshotsEnabled: false,
      });
      let eStep = 0;
      earlyBox.setHeapUsedMb(32);
      earlyBox.setTelemetry(makeWarmupSnap(false, false));
      const eLoop = (): void => {
        eStep += 1;
        const isDefeat = eStep >= 5;
        earlyBox.setHeapUsedMb(isDefeat ? 58 : 32);
        earlyBox.advanceWallMs(2.0);
        earlyBox.setTelemetry(makeWarmupSnap(isDefeat, false));
        earlyBox.registerGameRaf(eLoop);
      };
      earlyBox.registerGameRaf(eLoop);
      let eCursor = 0;
      for (let i = 0; i < 120; i += 1) {
        if (!earlyBox.pumpOneNativeRaf()) break;
        while (eCursor < earlyBox.notifications.length) {
          const n = earlyBox.notifications[eCursor]!;
          eCursor += 1;
          if (n['type'] === 'warmup-complete' || n['type'] === 'end-phase-enter') {
            earlyBox.resumeFromScreenshot();
          }
        }
        if (earlyBox.notifications.some((n) => n['type'] === 'done')) break;
      }
      const earlyRes = earlyBox.getResult();
      expect(earlyBox.notifications.some((n) => n['type'] === 'warmup-complete')).toBe(false);
      const earlyEndEvt = earlyBox.notifications.find((n) => n['type'] === 'end-phase-enter');
      expect(earlyEndEvt).toBeDefined();
      expect(earlyEndEvt?.['frame']).toBe(4);
      expect(Number(earlyEndEvt?.['frame'])).toBeLessThanOrEqual(earlyRes.renderedFrames);
      expect(earlyRes.heapTimeline).toEqual([{ frame: 4, usedMb: 32 }]);
      expect(earlyRes.heapSamplesMb).toEqual([32]);
    });

    it('[R30-1] browser-harness waits through 793ec6b 3-act T20 Grand Climax Outro (210 outro + 56 roll = 266 frames) on BOTH full run and ?tide=20 dev-jump', () => {
      const runClimaxOutroTest = (devStartTide: number | null, rollDoneAtEndFrame: number | null) => {
        const box = createHarnessSandbox({
          mode: 'normal',
          turretId: 'ashrain',
          policy: 'tactical',
          maxFrames: 600,
          warmupFrames: 0,
          screenshotsEnabled: false,
        });
        let step = 0;
        let endFrames = 0;
        const makeSnap = (isVictory: boolean): TelemetrySnapshot => {
          const holding = isVictory && endFrames <= 210;
          const act = !isVictory
            ? 'idle'
            : endFrames <= 90
              ? 'detonation'
              : endFrames <= 210
                ? 'tide_recede'
                : 'settlement';
          const rollComplete =
            isVictory && !holding && rollDoneAtEndFrame !== null && endFrames >= rollDoneAtEndFrame;
          return makeTelemetrySnapshot({
            tick: 100 + step,
            tide: 20,
            phase: isVictory ? 'victory' : 'combat',
            devStartTide,
            climaxOutroAct: act,
            climaxOutroHoldingSettlement: holding,
            meta: {
              ash: 290,
              totalAshEarned: 290,
              selectedTurretId: 'ashrain',
              unlockedTurretCount: 6,
              unlockedCardCount: 16,
              loadStatus: 'ok',
              armoryOpen: false,
              lastRunAshEarned: devStartTide === null ? 290 : 0,
              settlementOpen: isVictory && !holding,
              settlementRollMs: rollComplete ? 900 : 0,
              settlementRollComplete: rollComplete,
            },
          });
        };
        box.setTelemetry(makeSnap(false));
        const loop = (): void => {
          step += 1;
          const isVictory = step > 3;
          if (isVictory) endFrames += 1;
          box.advanceWallMs(isVictory ? 0.2 : 2.0);
          box.setTelemetry(makeSnap(isVictory));
          box.registerGameRaf(loop);
        };
        box.registerGameRaf(loop);
        let cursor = 0;
        for (let i = 0; i < 400; i += 1) {
          if (!box.pumpOneNativeRaf()) break;
          while (cursor < box.notifications.length) {
            const n = box.notifications[cursor]!;
            cursor += 1;
            if (n['type'] === 'warmup-complete' || n['type'] === 'end-phase-enter') {
              box.resumeFromScreenshot();
            }
          }
          if (box.notifications.some((n) => n['type'] === 'done')) break;
        }
        return box.getResult();
      };

      // Full T1->T20 victory: 3 combat + 266 outro/roll = 269 rendered, 3 measured!
      const fullClimax = runClimaxOutroTest(null, 266);
      expect(fullClimax.outcome).toBe('victory');
      expect(fullClimax.renderedFrames).toBe(269);
      expect(fullClimax.measuredFrames).toBe(3);

      // ?tide=20 dev-jump victory: must ALSO wait through 3-act outro (not cut at frame 60 in Act 1!)
      const jumpClimax = runClimaxOutroTest(20, 266);
      expect(jumpClimax.outcome).toBe('victory');
      expect(jumpClimax.renderedFrames).toBe(269);
      expect(jumpClimax.measuredFrames).toBe(3);

      // Safety hard cap at 320 settle frames if settlementRollComplete never flips true
      const capped = runClimaxOutroTest(null, null);
      expect(capped.renderedFrames).toBe(323);
      expect(capped.measuredFrames).toBe(3);
    });

    it('[R30-3] defeat while Boss is alive preserves specific bossDisplayName (执潮者 · 终烬) instead of overwriting with generic 执潮者', () => {
      const box = createHarnessSandbox({
        mode: 'normal',
        turretId: 'tidereel',
        policy: 'tactical',
        maxFrames: 120,
        warmupFrames: 0,
        screenshotsEnabled: false,
      });
      let step = 0;
      const bossAsher = makeAsher({
        id: 777,
        kind: 'tidebringer-ashencrown',
        name: '终烬执潮者',
        isBoss: true,
        formIndex: 2,
        simX: 270,
        simY: 520,
        hp: 4752,
        maxHp: 7200,
        shield: 1296,
      });
      const makeSnap = (isDefeat: boolean): TelemetrySnapshot =>
        makeTelemetrySnapshot({
          tick: 100 + step,
          tide: 20,
          phase: isDefeat ? 'defeat' : 'combat',
          hp: isDefeat ? 0 : 40,
          maxHp: 121,
          ashers: [bossAsher],
          boss: {
            barVisible: !isDefeat,
            warningActive: false,
            fullyInFrame: !isDefeat,
            hpRatio: isDefeat ? 0 : 0.66,
            formIndex: isDefeat ? 1 : 2,
            formLabel: isDefeat ? '' : '二律·灰潮沸腾',
            visualRadius: 51,
            scrapCount: 0,
            deathFxActive: false,
            // Live AshtideScene resets BossPresentationController on defeat -> generic '执潮者'
            displayName: isDefeat ? '执潮者' : '执潮者 · 终烬',
          },
          meta: {
            ash: 191,
            totalAshEarned: 191,
            selectedTurretId: 'tidereel',
            unlockedTurretCount: 6,
            unlockedCardCount: 16,
            loadStatus: 'ok',
            armoryOpen: false,
            lastRunAshEarned: 191,
            settlementOpen: isDefeat,
            settlementRollMs: isDefeat ? 900 : 0,
            settlementRollComplete: isDefeat,
          },
        });
      box.setTelemetry(makeSnap(false));
      const loop = (): void => {
        step += 1;
        const isDefeat = step > 4;
        box.advanceWallMs(2.0);
        box.setTelemetry(makeSnap(isDefeat));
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
            box.resumeFromScreenshot();
          }
        }
        if (box.notifications.some((n) => n['type'] === 'done')) break;
      }
      const res = box.getResult();
      expect(res.outcome).toBe('defeat');
      expect(res.bossDisplayName).toBe('执潮者 · 终烬');
      expect(res.bossEncounters).toHaveLength(1);
      expect(res.bossEncounters[0]?.displayName).toBe('执潮者 · 终烬');
      expect(res.deathContext?.bossDisplayName).toBe('执潮者 · 终烬');
    });

    it('[R31-4] browser-harness captures final-frame & phase-transition combat longtasks, rejects warmupFrames=0 pre-frame-1 longtasks, and suppresses warmup progress heap notifications', () => {
      // (a) Stress final-frame longtask delivered via takeRecords() AND after finished=true must NOT be dropped
      const stressBox = createHarnessSandbox({
        mode: 'stress',
        turretId: 'ashrain',
        policy: 'tactical',
        maxFrames: 4,
        warmupFrames: 2,
        screenshotsEnabled: false,
      });
      let stressStep = 0;
      let finalFrameStartMs = 0;
      stressBox.setTelemetry(makeTelemetrySnapshot({ tick: 0, phase: 'combat' }));
      const stressLoop = (): void => {
        stressStep += 1;
        if (stressStep === 6) {
          // 2 warmup + 4 measured => 6th frame is the final measured frame
          finalFrameStartMs = stressBox.getWallMs();
          stressBox.advanceWallMs(65);
        } else {
          stressBox.advanceWallMs(2);
        }
        stressBox.setTelemetry(makeTelemetrySnapshot({ tick: stressStep, phase: 'combat' }));
        stressBox.registerGameRaf(stressLoop);
      };
      stressBox.registerGameRaf(stressLoop);
      let sCursor = 0;
      for (let i = 0; i < 20; i += 1) {
        if (!stressBox.pumpOneNativeRaf()) break;
        while (sCursor < stressBox.notifications.length) {
          const n = stressBox.notifications[sCursor]!;
          sCursor += 1;
          if (n['type'] === 'warmup-complete') {
            stressBox.resumeFromScreenshot();
          }
        }
        if (stressBox.notifications.some((n) => n['type'] === 'done')) break;
      }
      expect(finalFrameStartMs).toBeGreaterThan(0);
      // Deliver one final-frame longtask via async callback AFTER finished=true, and one via takeRecords()
      stressBox.emitLongTasks([{ startTime: finalFrameStartMs, duration: 65 }]);
      stressBox.queuePendingLongTasks([{ startTime: finalFrameStartMs + 1, duration: 58 }]);
      // Post-finish teardown longtask strictly AFTER finishedWallMs MUST be ignored
      stressBox.advanceWallMs(25);
      stressBox.emitLongTasks([{ startTime: stressBox.getWallMs(), duration: 90 }]);
      const stressRes = stressBox.getResult();
      expect(stressRes.outcome).toBe('stress_complete');
      expect(stressRes.combatLongTaskCount).toBe(2);
      expect(stressRes.combatMaxLongTaskMs).toBe(65);

      // (b) Normal mode with warmupFrames=0: pre-frame-1 longtask must be ignored, while combat->upgrade
      //     and combat->victory transition combat longtasks must be counted even when delivered after phase flips,
      //     and pure upgrade/settlement longtasks must be excluded.
      const normalBox = createHarnessSandbox({
        mode: 'normal',
        turretId: 'ashrain',
        policy: 'tactical',
        maxFrames: 40,
        warmupFrames: 0,
        screenshotsEnabled: false,
      });
      let nStep = 0;
      let combatToUpgradeStartMs = 0;
      let pureUpgradeStartMs = 0;
      let combatToVictoryStartMs = 0;
      let pureSettlementStartMs = 0;
      normalBox.setTelemetry(makeTelemetrySnapshot({ tick: 0, tide: 1, phase: 'combat' }));
      const normalLoop = (): void => {
        nStep += 1;
        if (nStep === 1) {
          normalBox.advanceWallMs(2);
          normalBox.setTelemetry(makeTelemetrySnapshot({ tick: 1, tide: 1, phase: 'combat' }));
        } else if (nStep === 2) {
          // Heavy combat frame that clears tide -> transitions phase to 'upgrade'
          combatToUpgradeStartMs = normalBox.getWallMs();
          normalBox.advanceWallMs(72);
          normalBox.setTelemetry(
            makeTelemetrySnapshot({
              tick: 2,
              tide: 1,
              phase: 'upgrade',
              activeDraftKind: 'field_tuning',
              upgradeChoices: [{ id: 'tuning-feed-servo', name: '供弹伺服', kind: 'field_tuning' }],
            }),
          );
        } else if (nStep === 3) {
          // Pure upgrade UI frame (not combat)
          pureUpgradeStartMs = normalBox.getWallMs();
          normalBox.advanceWallMs(60);
          normalBox.setTelemetry(
            makeTelemetrySnapshot({
              tick: 2,
              tide: 1,
              phase: 'upgrade',
              activeDraftKind: 'field_tuning',
              upgradeChoices: [{ id: 'tuning-feed-servo', name: '供弹伺服', kind: 'field_tuning' }],
            }),
          );
        } else if (nStep === 4) {
          // Back to combat
          normalBox.advanceWallMs(2);
          normalBox.setTelemetry(makeTelemetrySnapshot({ tick: 3, tide: 2, phase: 'combat' }));
        } else if (nStep === 5) {
          // Heavy Boss-kill combat frame transitioning combat -> victory
          combatToVictoryStartMs = normalBox.getWallMs();
          normalBox.advanceWallMs(84);
          normalBox.setTelemetry(
            makeTelemetrySnapshot({
              tick: 4,
              tide: 20,
              phase: 'victory',
              climaxOutroAct: 'settlement',
              climaxOutroHoldingSettlement: false,
              meta: {
                ash: 100,
                totalAshEarned: 100,
                selectedTurretId: 'ashrain',
                unlockedTurretCount: 6,
                unlockedCardCount: 16,
                loadStatus: 'ok',
                armoryOpen: false,
                lastRunAshEarned: 100,
                settlementOpen: true,
                settlementRollMs: 900,
                settlementRollComplete: false,
              },
            }),
          );
        } else {
          // Pure post-end settlement frame (not combat)
          pureSettlementStartMs = normalBox.getWallMs();
          normalBox.advanceWallMs(70);
          normalBox.setTelemetry(
            makeTelemetrySnapshot({
              tick: 4,
              tide: 20,
              phase: 'victory',
              climaxOutroAct: 'settlement',
              climaxOutroHoldingSettlement: false,
              meta: {
                ash: 100,
                totalAshEarned: 100,
                selectedTurretId: 'ashrain',
                unlockedTurretCount: 6,
                unlockedCardCount: 16,
                loadStatus: 'ok',
                armoryOpen: false,
                lastRunAshEarned: 100,
                settlementOpen: true,
                settlementRollMs: 900,
                settlementRollComplete: true,
              },
            }),
          );
        }
        normalBox.registerGameRaf(normalLoop);
      };
      normalBox.registerGameRaf(normalLoop);
      // Pump boot (triggers warmup-complete pause at frame 0 with warmupFrames=0)
      normalBox.pumpOneNativeRaf();
      const preFrame1WallMs = normalBox.getWallMs();
      normalBox.resumeFromScreenshot();
      // Emit a pre-frame-1 longtask AFTER warmup-complete resume but strictly BEFORE measured frame 1 starts
      normalBox.advanceWallMs(5);
      const strayPreFrame1StartMs = normalBox.getWallMs();
      normalBox.advanceWallMs(60);
      normalBox.emitLongTasks([{ startTime: strayPreFrame1StartMs, duration: 55 }]);
      expect(strayPreFrame1StartMs).toBeGreaterThan(preFrame1WallMs);

      let nCursor = 0;
      for (let i = 0; i < 20; i += 1) {
        if (!normalBox.pumpOneNativeRaf()) break;
        while (nCursor < normalBox.notifications.length) {
          const n = normalBox.notifications[nCursor]!;
          nCursor += 1;
          if (n['type'] === 'warmup-complete' || n['type'] === 'end-phase-enter') {
            normalBox.resumeFromScreenshot();
          }
        }
        // Deliver phase-transition longtask asynchronously AFTER lastPhase flipped to 'upgrade'
        if (nStep === 2) {
          normalBox.emitLongTasks([{ startTime: combatToUpgradeStartMs, duration: 72 }]);
        } else if (nStep === 3) {
          normalBox.emitLongTasks([{ startTime: pureUpgradeStartMs, duration: 60 }]);
        } else if (nStep === 5) {
          normalBox.emitLongTasks([{ startTime: combatToVictoryStartMs, duration: 84 }]);
        } else if (nStep === 6) {
          normalBox.emitLongTasks([{ startTime: pureSettlementStartMs, duration: 70 }]);
        }
        if (normalBox.notifications.some((n) => n['type'] === 'done')) break;
      }
      const normalRes = normalBox.getResult();
      expect(normalRes.outcome).toBe('victory');
      expect(normalRes.combatLongTaskCount).toBe(2);
      expect(normalRes.combatMaxLongTaskMs).toBe(84);

      // (c) Warmup progress notification guard: renderedFrames=600 during warmupFrames=650 MUST NOT emit 'progress'
      const warmupBox = createHarnessSandbox({
        mode: 'stress',
        turretId: 'ashrain',
        policy: 'tactical',
        maxFrames: 10,
        warmupFrames: 650,
        screenshotsEnabled: false,
      });
      let wStep = 0;
      warmupBox.setTelemetry(makeTelemetrySnapshot({ tick: 0, phase: 'combat' }));
      const warmupLoop = (): void => {
        wStep += 1;
        warmupBox.advanceWallMs(1);
        warmupBox.setTelemetry(makeTelemetrySnapshot({ tick: wStep, phase: 'combat' }));
        warmupBox.registerGameRaf(warmupLoop);
      };
      warmupBox.registerGameRaf(warmupLoop);
      let wCursor = 0;
      for (let i = 0; i < 670; i += 1) {
        if (!warmupBox.pumpOneNativeRaf()) break;
        while (wCursor < warmupBox.notifications.length) {
          const n = warmupBox.notifications[wCursor]!;
          wCursor += 1;
          if (n['type'] === 'warmup-complete') {
            warmupBox.resumeFromScreenshot();
          }
        }
        if (warmupBox.notifications.some((n) => n['type'] === 'done')) break;
      }
      const warmupProgress = warmupBox.notifications.filter(
        (n) => n['type'] === 'progress' && Number(n['frame']) <= 650,
      );
      expect(warmupProgress).toHaveLength(0);
    });

    it('[R32-4] browser-harness rejects pause-spanning/post-finish longtasks, captures >2ms pre-rAF combat spikes, and stamps exact frame/tide on buffered combatLongTasks', () => {
      // (a) Pause-spanning longtask starting 0.1ms before screenshot pause (84.9ms inside pause) MUST be excluded
      const pauseBox = createHarnessSandbox({
        mode: 'normal',
        maxFrames: 200,
        warmupFrames: 0,
        screenshotsEnabled: true,
      });
      let pTick = 0;
      const pLoop = (): void => {
        pTick += 1;
        pauseBox.advanceWallMs(4);
        const inRedline = pTick >= 62;
        pauseBox.setTelemetry(
          makeTelemetrySnapshot({
            tick: pTick,
            tide: 1,
            phase: 'combat',
            turret: {
              heat: inRedline ? 80 : 40,
              maxHeat: 100,
              overheated: false,
              throttleTier: 1,
              throttleLabel: '标准',
              inRedlineZone: inRedline,
              redlineDamageBonus: inRedline ? 0.45 : 0,
            },
          }),
        );
        pauseBox.registerGameRaf(pLoop);
      };
      pauseBox.registerGameRaf(pLoop);
      let resumedW = false;
      for (let i = 0; i < 70; i += 1) {
        pauseBox.pumpOneNativeRaf();
        if (!resumedW && pauseBox.notifications.some((n) => n['type'] === 'warmup-complete')) {
          resumedW = true;
          pauseBox.resumeFromScreenshot();
          continue;
        }
        if (pauseBox.notifications.some((n) => n['type'] === 'screenshot')) break;
      }
      if (!pauseBox.notifications.some((n) => n['type'] === 'screenshot')) {
        pauseBox.pumpOneNativeRaf();
      }
      const pauseStartWall = pauseBox.getWallMs();
      pauseBox.advanceWallMs(95);
      // Longtask started 0.1ms before pauseStartWall, ran 84.9ms strictly inside the 95ms screenshot pause
      pauseBox.emitLongTasks([{ startTime: pauseStartWall - 0.1, duration: 85 }]);
      pauseBox.resumeFromScreenshot();
      expect(pauseBox.getResult().combatLongTaskCount).toBe(0);

      // (b) Combat spike starting 3ms before tBefore on first combat frame after upgrade MUST be captured (>2ms pre-rAF)
      const preRafBox = createHarnessSandbox({
        mode: 'normal',
        maxFrames: 40,
        warmupFrames: 0,
        screenshotsEnabled: false,
      });
      let prStep = 0;
      let resumedCombatTBefore = 0;
      preRafBox.setTelemetry(makeTelemetrySnapshot({ tick: 0, tide: 1, phase: 'combat' }));
      const prLoop = (): void => {
        prStep += 1;
        if (prStep === 1) {
          preRafBox.advanceWallMs(2);
          preRafBox.setTelemetry(
            makeTelemetrySnapshot({
              tick: 1,
              tide: 1,
              phase: 'upgrade',
              activeDraftKind: 'field_tuning',
              upgradeChoices: [{ id: 'tuning-feed-servo', name: '供弹伺服', kind: 'field_tuning' }],
            }),
          );
        } else if (prStep === 2) {
          preRafBox.advanceWallMs(2);
          preRafBox.setTelemetry(
            makeTelemetrySnapshot({
              tick: 1,
              tide: 1,
              phase: 'upgrade',
              activeDraftKind: 'field_tuning',
              upgradeChoices: [{ id: 'tuning-feed-servo', name: '供弹伺服', kind: 'field_tuning' }],
            }),
          );
        } else {
          if (prStep === 3) {
            resumedCombatTBefore = preRafBox.getWallMs();
            preRafBox.advanceWallMs(77);
          } else {
            preRafBox.advanceWallMs(2);
          }
          preRafBox.setTelemetry(makeTelemetrySnapshot({ tick: prStep, tide: 2, phase: 'combat' }));
        }
        preRafBox.registerGameRaf(prLoop);
      };
      preRafBox.registerGameRaf(prLoop);
      for (let i = 0; i < 6; i += 1) {
        preRafBox.pumpOneNativeRaf();
        if (preRafBox.notifications.some((n) => n['type'] === 'warmup-complete')) {
          preRafBox.resumeFromScreenshot();
        }
      }
      expect(resumedCombatTBefore).toBeGreaterThan(0);
      // Blink BeginMainFrame began 3ms before onRealRaf's tBefore, spanning 77ms inside the combat frame
      preRafBox.emitLongTasks([{ startTime: resumedCombatTBefore - 3, duration: 80 }]);
      const preRafRes = preRafBox.getResult();
      expect(preRafRes.combatLongTaskCount).toBe(1);
      expect(preRafRes.combatLongTasks[0]?.frame).toBe(3);
      expect(preRafRes.combatLongTasks[0]?.tide).toBe(2);

      // (c) Buffered longtask from Frame 3 delivered via takeRecords() at Frame 12 MUST report frame=3 (not 12)
      const stampBox = createHarnessSandbox({
        mode: 'stress',
        maxFrames: 10,
        warmupFrames: 2,
        screenshotsEnabled: false,
      });
      let sStep = 0;
      let frame3Start = 0;
      stampBox.setTelemetry(makeTelemetrySnapshot({ tick: 0, tide: 1, phase: 'combat' }));
      const sLoop = (): void => {
        sStep += 1;
        if (sStep === 3) {
          frame3Start = stampBox.getWallMs();
          stampBox.advanceWallMs(65);
        } else {
          stampBox.advanceWallMs(2);
        }
        stampBox.setTelemetry(makeTelemetrySnapshot({ tick: sStep, tide: sStep >= 8 ? 2 : 1, phase: 'combat' }));
        stampBox.registerGameRaf(sLoop);
      };
      stampBox.registerGameRaf(sLoop);
      let cur = 0;
      for (let i = 0; i < 20; i += 1) {
        if (!stampBox.pumpOneNativeRaf()) break;
        while (cur < stampBox.notifications.length) {
          const n = stampBox.notifications[cur]!;
          cur += 1;
          if (n['type'] === 'warmup-complete') {
            stampBox.resumeFromScreenshot();
          }
        }
        if (stampBox.notifications.some((n) => n['type'] === 'done')) break;
      }
      expect(frame3Start).toBeGreaterThan(0);
      // Also emit a post-finish teardown stall starting 0.1ms before finishedWallMs (89.9ms past finish) -> MUST be excluded!
      const finishBoundaryMs = stampBox.getWallMs();
      stampBox.advanceWallMs(95);
      stampBox.queuePendingLongTasks([
        { startTime: frame3Start, duration: 65 },
        { startTime: finishBoundaryMs - 0.1, duration: 90 },
      ]);
      const stampRes = stampBox.getResult();
      expect(stampRes.combatLongTaskCount).toBe(1);
      expect(stampRes.combatLongTasks[0]?.frame).toBe(3);
      expect(stampRes.combatLongTasks[0]?.tide).toBe(1);
    });

    it('[R33-4] deferred zero-GC longtask buffer captures LIVE inter-combat-frame PerformanceObserver longtasks delivered before Frame N+1 completes', () => {
      const box = createHarnessSandbox({
        mode: 'stress',
        maxFrames: 4,
        warmupFrames: 0,
        screenshotsEnabled: false,
      });
      let step = 0;
      box.setTelemetry(makeTelemetrySnapshot({ tick: 0, tide: 1, phase: 'combat' }));
      const loop = (): void => {
        step += 1;
        box.advanceWallMs(2);
        box.setTelemetry(makeTelemetrySnapshot({ tick: step, tide: 1, phase: 'combat' }));
        box.registerGameRaf(loop);
      };
      box.registerGameRaf(loop);

      // Pump warmup-complete (frame 0) + resume
      box.pumpOneNativeRaf();
      if (box.notifications.some((n) => n['type'] === 'warmup-complete')) {
        box.resumeFromScreenshot();
      }
      // Pump Frame 1 [t1Start, t1End]
      box.pumpOneNativeRaf();
      expect(step).toBe(1);

      // Inter-combat-frame 65ms GC/compositor LongTask fires LIVE via PerformanceObserver BEFORE Frame 2 starts!
      box.advanceWallMs(1);
      const interFrameStart = box.getWallMs();
      box.advanceWallMs(65);
      box.emitLongTasks([{ startTime: interFrameStart, duration: 65 }]);

      // Pump remaining Frames 2..4
      for (let i = 0; i < 6; i += 1) {
        if (!box.pumpOneNativeRaf()) break;
        if (box.notifications.some((n) => n['type'] === 'done')) break;
      }
      const res = box.getResult();
      expect(res.outcome).toBe('stress_complete');
      expect(res.combatLongTaskCount, 'live inter-combat-frame LongTask must NOT be dropped').toBe(1);
      expect(res.combatMaxLongTaskMs).toBe(65);
      expect(res.combatLongTasks[0]?.frame).toBe(2);
      expect(res.combatLongTasks[0]?.tide).toBe(1);
    });

    it('[R34-3A/3B/3E / R35-5A/5B] captures >2ms pre-rAF non-contiguous Blink longtask, attributes combat->upgrade/victory spikes to combatLongTasks while keeping combatFrameWorkMs a strict phase===combat subset, and reports effectivePauseMs on end-phase freeze', () => {
      // (a) [R34-3A] Non-contiguous combat frame (first frame after warmup) with 4ms JS work
      // inside a 64ms Blink LongTask starting 3ms BEFORE tBefore MUST be attributed to combatLongTasks.
      const ltBox = createHarnessSandbox({
        mode: 'stress',
        maxFrames: 2,
        warmupFrames: 1,
        screenshotsEnabled: false,
      });
      let ltStep = 0;
      ltBox.setTelemetry(makeTelemetrySnapshot({ tick: 0, tide: 1, phase: 'combat' }));
      const ltLoop = (): void => {
        ltStep += 1;
        ltBox.advanceWallMs(4);
        ltBox.setTelemetry(makeTelemetrySnapshot({ tick: ltStep, tide: 1, phase: 'combat' }));
        ltBox.registerGameRaf(ltLoop);
      };
      ltBox.registerGameRaf(ltLoop);
      // Warmup frame 1 -> emits warmup-complete pause
      ltBox.pumpOneNativeRaf();
      ltBox.advanceWallMs(20);
      ltBox.resumeFromScreenshot();
      // Advance 5ms after warmup resume; Blink BeginMainFrame starts at tBefore - 3 (still after warmupResumeWallMs)
      ltBox.advanceWallMs(5);
      const tBeforeNonContig = ltBox.getWallMs();
      ltBox.pumpOneNativeRaf(); // Frame 2: [tBeforeNonContig, tBeforeNonContig + 4] (workMs = 4 < 10)
      ltBox.emitLongTasks([{ startTime: tBeforeNonContig - 3, duration: 64 }]);
      ltBox.advanceWallMs(65);
      for (let i = 0; i < 4; i += 1) {
        if (!ltBox.pumpOneNativeRaf()) break;
        if (ltBox.notifications.some((n) => n['type'] === 'done')) break;
      }
      const ltRes = ltBox.getResult();
      expect(ltRes.combatLongTaskCount, '[R34-3A] non-contiguous 64ms Blink LongTask starting 3ms pre-rAF must NOT be dropped').toBe(1);
      expect(ltRes.combatMaxLongTaskMs).toBe(64);

      // (b) [R35-5B] Enclosing >16ms pre-rAF non-contiguous combat LongTask (20ms before frame 2, after warmup resume)
      // MUST NOT be dropped by an arbitrary s-16 cap.
      const pre20Box = createHarnessSandbox({
        mode: 'stress',
        maxFrames: 2,
        warmupFrames: 1,
        screenshotsEnabled: false,
      });
      let pre20Step = 0;
      pre20Box.setTelemetry(makeTelemetrySnapshot({ tick: 0, tide: 1, phase: 'combat' }));
      const pre20Loop = (): void => {
        pre20Step += 1;
        pre20Box.advanceWallMs(4);
        pre20Box.setTelemetry(makeTelemetrySnapshot({ tick: pre20Step, tide: 1, phase: 'combat' }));
        pre20Box.registerGameRaf(pre20Loop);
      };
      pre20Box.registerGameRaf(pre20Loop);
      pre20Box.pumpOneNativeRaf(); // warmup frame 1 -> pause
      pre20Box.advanceWallMs(20);
      pre20Box.resumeFromScreenshot(); // warmupResumeWallMs
      pre20Box.advanceWallMs(5);
      const lt20Start = pre20Box.getWallMs();
      pre20Box.advanceWallMs(20); // 20ms pre-rAF delay before frame 2!
      pre20Box.pumpOneNativeRaf(); // frame 2 [lt20Start+20, lt20Start+24]
      pre20Box.emitLongTasks([{ startTime: lt20Start, duration: 70 }]);
      pre20Box.advanceWallMs(60);
      for (let i = 0; i < 4; i += 1) {
        if (!pre20Box.pumpOneNativeRaf()) break;
        if (pre20Box.notifications.some((n) => n['type'] === 'done')) break;
      }
      const pre20Res = pre20Box.getResult();
      expect(
        pre20Res.combatLongTaskCount,
        '[R35-5B] >16ms pre-rAF enclosing combat LongTask (after warmup resume) must NOT be dropped',
      ).toBe(1);
      expect(pre20Res.combatMaxLongTaskMs).toBe(70);

      // (c) [R34-3E / R35-5A]: combatFrameWorkMs MUST remain a strict subset of frameWorkMs (len <= measuredFrames,
      // perfByTide[t] === tideTimeline[t].combatFrames, sum(combatFrameWorkMs) <= combatWallDurationMs),
      // while combat->upgrade/victory LongTasks (>=50ms) are still captured in combatLongTasks, and
      // post-end screenshot pauses MUST NOT leak into screenshotPauseMs.
      const trBox = createHarnessSandbox({
        mode: 'normal',
        maxFrames: 200,
        warmupFrames: 0,
        screenshotsEnabled: true,
      });
      let trStep = 0;
      trBox.setTelemetry(makeTelemetrySnapshot({ tick: 0, tide: 1, phase: 'combat' }));
      const trLoop = (): void => {
        trStep += 1;
        if (trStep === 1) {
          trBox.advanceWallMs(4);
          trBox.setTelemetry(makeTelemetrySnapshot({ tick: 1, tide: 1, phase: 'combat' }));
        } else if (trStep === 2) {
          // Tide 1 clear transition frame: combat -> upgrade (72ms spike!)
          const ltStart = trBox.getWallMs();
          trBox.advanceWallMs(72);
          trBox.emitLongTasks([{ startTime: ltStart, duration: 72 }]);
          trBox.setTelemetry(
            makeTelemetrySnapshot({
              tick: 2,
              tide: 1,
              phase: 'upgrade',
              upgradeChoices: [{ id: 'tuning-feed-servo', name: '供弹伺服', kind: 'field_tuning' }],
            }),
          );
        } else if (trStep === 3) {
          trBox.advanceWallMs(5);
          trBox.setTelemetry(makeTelemetrySnapshot({ tick: 3, tide: 2, phase: 'combat' }));
        } else if (trStep === 4) {
          // Boss kill / victory transition frame: combat -> victory (55ms spike!)
          const ltStart = trBox.getWallMs();
          trBox.advanceWallMs(55);
          trBox.emitLongTasks([{ startTime: ltStart, duration: 55 }]);
          trBox.setTelemetry(
            makeTelemetrySnapshot({
              tick: 4,
              tide: 2,
              phase: 'victory',
              meta: {
                ash: 0,
                totalAshEarned: 0,
                selectedTurretId: 'ashrain',
                unlockedTurretCount: 6,
                unlockedCardCount: 6,
                loadStatus: 'ok',
                armoryOpen: false,
                lastRunAshEarned: 50,
                settlementOpen: true,
                settlementRollMs: 400,
                settlementRollComplete: false,
              },
            }),
          );
        } else {
          trBox.advanceWallMs(3);
          trBox.setTelemetry(
            makeTelemetrySnapshot({
              tick: 4,
              tide: 2,
              phase: 'victory',
              meta: {
                ash: 0,
                totalAshEarned: 0,
                selectedTurretId: 'ashrain',
                unlockedTurretCount: 6,
                unlockedCardCount: 6,
                loadStatus: 'ok',
                armoryOpen: false,
                lastRunAshEarned: 50,
                settlementOpen: true,
                settlementRollMs: 400,
                settlementRollComplete: trStep >= 8,
              },
            }),
          );
        }
        trBox.registerGameRaf(trLoop);
      };
      trBox.registerGameRaf(trLoop);
      for (let i = 0; i < 160; i += 1) {
        if (trBox.notifications.some((n) => n['type'] === 'done')) break;
        const beforeNotifCount = trBox.notifications.length;
        trBox.advanceWallMs(16);
        trBox.pumpOneNativeRaf();
        if (trBox.notifications.length > beforeNotifCount) {
          const lastNotif = trBox.notifications[trBox.notifications.length - 1];
          if (
            lastNotif &&
            (lastNotif['type'] === 'screenshot' ||
              lastNotif['type'] === 'end-phase-enter' ||
              lastNotif['type'] === 'warmup-complete')
          ) {
            // Add a 300ms pause specifically during end-phase pauses (after victory), 0ms earlier
            if (lastNotif['phase'] === 'victory' || lastNotif['type'] === 'end-phase-enter') {
              trBox.advanceWallMs(300);
            }
            trBox.resumeFromScreenshot();
          }
        }
      }
      const trRes = trBox.getResult();
      expect(trRes.outcome).toBe('victory');
      // [R35-5A] Strict mathematical invariants: combatFrameWorkMs is a true subset of frameWorkMs
      expect(trRes.combatFrameWorkMs.length).toBeLessThanOrEqual(trRes.frameWorkMs.length);
      expect(trRes.combatFrameWorkMs.length).toBe(trRes.combatFrames);
      expect(trRes.frameWorkMs.length).toBe(trRes.measuredFrames);
      const sumCombatWork = trRes.combatFrameWorkMs.reduce((a: number, b: number) => a + b, 0);
      expect(sumCombatWork).toBeLessThanOrEqual(trRes.combatWallDurationMs + 0.01);
      expect(trRes.combatFrameWorkByTide['1']?.length ?? 0).toBe(
        trRes.tideTimeline.find((t: { tide: number }) => t.tide === 1)?.combatFrames ?? -1,
      );
      expect(trRes.combatFrameWorkByTide['2']?.length ?? 0).toBe(
        trRes.tideTimeline.find((t: { tide: number }) => t.tide === 2)?.combatFrames ?? -1,
      );
      // Both 72ms combat->upgrade & 55ms combat->victory stalls STILL captured in combatLongTasks!
      expect(trRes.combatLongTaskCount).toBe(2);
      expect(trRes.combatMaxLongTaskMs).toBe(72);
      expect(
        trRes.screenshotPauseMs,
        '[R34-3E] screenshotPauseMs must report effectivePauseMs (0ms), not post-end pause (300ms+)',
      ).toBe(0);
    });

    it('[R36-3] rejects non-combat upgrade-phase LongTasks enclosing Tide N+1 first combat frame', () => {
      const runUpgradeBleedCase = (startDuringUpgradeFrame: boolean): number => {
        const box = createHarnessSandbox({
          mode: 'normal',
          maxFrames: 20,
          warmupFrames: 0,
          screenshotsEnabled: false,
        });
        let step = 0;
        let upgradeLtStart = 0;
        box.setTelemetry(makeTelemetrySnapshot({ tick: 0, tide: 1, phase: 'combat' }));
        const loop = (): void => {
          step += 1;
          if (step === 1) {
            box.advanceWallMs(4);
            box.setTelemetry(makeTelemetrySnapshot({ tick: 1, tide: 1, phase: 'combat' }));
          } else if (step === 2) {
            box.advanceWallMs(4);
            box.setTelemetry(
              makeTelemetrySnapshot({
                tick: 2,
                tide: 1,
                phase: 'upgrade',
                upgradeChoices: [{ id: 'tuning-feed-servo', name: '供弹伺服', kind: 'field_tuning' }],
              }),
            );
          } else if (step <= 4) {
            box.advanceWallMs(4);
            box.setTelemetry(
              makeTelemetrySnapshot({
                tick: 2,
                tide: 1,
                phase: 'upgrade',
                upgradeChoices: [{ id: 'tuning-feed-servo', name: '供弹伺服', kind: 'field_tuning' }],
              }),
            );
          } else if (step === 5) {
            if (startDuringUpgradeFrame) {
              upgradeLtStart = box.getWallMs() + 1;
              box.advanceWallMs(75);
            } else {
              box.advanceWallMs(3);
            }
            box.setTelemetry(
              makeTelemetrySnapshot({
                tick: 2,
                tide: 1,
                phase: 'upgrade',
                upgradeChoices: [{ id: 'tuning-feed-servo', name: '供弹伺服', kind: 'field_tuning' }],
              }),
            );
          } else if (step === 6) {
            // Tide 2 first combat frame (only 3ms combat work), enclosed by an 80ms upgrade-phase LongTask
            box.advanceWallMs(3);
            box.emitLongTasks([{ startTime: upgradeLtStart, duration: 80 }]);
            box.setTelemetry(makeTelemetrySnapshot({ tick: 3, tide: 2, phase: 'combat' }));
          } else {
            box.advanceWallMs(3);
            box.setTelemetry(
              makeTelemetrySnapshot({
                tick: 4,
                tide: 2,
                phase: 'victory',
                meta: {
                  ash: 0,
                  totalAshEarned: 0,
                  selectedTurretId: 'ashrain',
                  unlockedTurretCount: 6,
                  unlockedCardCount: 6,
                  loadStatus: 'ok',
                  armoryOpen: false,
                  lastRunAshEarned: 10,
                  settlementOpen: true,
                  settlementRollMs: 100,
                  settlementRollComplete: step >= 10,
                },
              }),
            );
          }
          box.registerGameRaf(loop);
        };
        box.registerGameRaf(loop);
        for (let i = 0; i < 80; i += 1) {
          if (box.notifications.some((n) => n['type'] === 'done')) break;
          const beforeNotif = box.notifications.length;
          if (step === 5 && !startDuringUpgradeFrame) {
            // Case B: upgrade UI LongTask starts 1ms AFTER upgrade frame 5 ended, spends 73ms in upgrade before frame 6
            box.advanceWallMs(1);
            upgradeLtStart = box.getWallMs();
            box.advanceWallMs(73);
          } else {
            box.advanceWallMs(1);
          }
          box.pumpOneNativeRaf();
          if (box.notifications.length > beforeNotif) {
            const lastNotif = box.notifications[box.notifications.length - 1];
            if (
              lastNotif &&
              (lastNotif['type'] === 'warmup-complete' || lastNotif['type'] === 'end-phase-enter')
            ) {
              box.resumeFromScreenshot();
            }
          }
        }
        return box.getResult().combatLongTaskCount;
      };

      expect(
        runUpgradeBleedCase(true),
        'upgrade-phase LongTask starting inside upgrade frame 5 must NOT bleed into combatLongTasks',
      ).toBe(0);
      expect(
        runUpgradeBleedCase(false),
        'upgrade-phase UI LongTask starting between upgrade frame 5 and Tide 2 frame 6 must NOT bleed into combatLongTasks',
      ).toBe(0);
    });

    it('[R37-3] keeps combatWinMinStart monotonic across Tide N+1 Frame 6->7 so upgrade LongTasks spanning Frame 7 cannot bleed', () => {
      const box = createHarnessSandbox({
        mode: 'normal',
        maxFrames: 20,
        warmupFrames: 0,
        screenshotsEnabled: false,
      });
      let step = 0;
      let upgradeLtStart = 0;
      box.setTelemetry(makeTelemetrySnapshot({ tick: 0, tide: 1, phase: 'combat' }));
      const loop = (): void => {
        step += 1;
        if (step === 1) {
          box.advanceWallMs(4);
          box.setTelemetry(makeTelemetrySnapshot({ tick: 1, tide: 1, phase: 'combat' }));
        } else if (step <= 5) {
          box.advanceWallMs(4);
          box.setTelemetry(
            makeTelemetrySnapshot({
              tick: 2,
              tide: 1,
              phase: 'upgrade',
              upgradeChoices: [{ id: 'tuning-feed-servo', name: '供弹伺服', kind: 'field_tuning' }],
            }),
          );
        } else if (step === 6) {
          // Frame 6: upgrade->combat (3ms work)
          box.advanceWallMs(3);
          box.setTelemetry(makeTelemetrySnapshot({ tick: 3, tide: 2, phase: 'combat' }));
        } else if (step === 7) {
          // Frame 7: combat->combat (3ms work), still enclosed by the 81ms upgrade UI LongTask started after frame 5!
          box.advanceWallMs(3);
          box.emitLongTasks([{ startTime: upgradeLtStart, duration: 81 }]);
          box.setTelemetry(makeTelemetrySnapshot({ tick: 4, tide: 2, phase: 'combat' }));
        } else {
          box.advanceWallMs(3);
          box.setTelemetry(
            makeTelemetrySnapshot({
              tick: 5,
              tide: 2,
              phase: 'victory',
              meta: {
                ash: 0,
                totalAshEarned: 0,
                selectedTurretId: 'ashrain',
                unlockedTurretCount: 6,
                unlockedCardCount: 6,
                loadStatus: 'ok',
                armoryOpen: false,
                lastRunAshEarned: 10,
                settlementOpen: true,
                settlementRollMs: 100,
                settlementRollComplete: step >= 11,
              },
            }),
          );
        }
        box.registerGameRaf(loop);
      };
      box.registerGameRaf(loop);
      for (let i = 0; i < 80; i += 1) {
        if (box.notifications.some((n) => n['type'] === 'done')) break;
        const beforeNotif = box.notifications.length;
        if (step === 5) {
          // Upgrade UI LongTask starts 1ms after upgrade frame 5 ends, runs 73ms before frame 6,
          // and finishes 1ms after frame 7 (total 81ms enclosing both frame 6 and frame 7).
          box.advanceWallMs(1);
          upgradeLtStart = box.getWallMs();
          box.advanceWallMs(73);
        } else {
          box.advanceWallMs(1);
        }
        box.pumpOneNativeRaf();
        if (box.notifications.length > beforeNotif) {
          const lastNotif = box.notifications[box.notifications.length - 1];
          if (
            lastNotif &&
            (lastNotif['type'] === 'warmup-complete' || lastNotif['type'] === 'end-phase-enter')
          ) {
            box.resumeFromScreenshot();
          }
        }
      }
      expect(
        box.getResult().combatLongTaskCount,
        'upgrade-phase UI LongTask enclosing Tide 2 frames 6 and 7 must NOT bleed through Frame 7',
      ).toBe(0);
    });

    it('[R43-D3] does not bridge combatWinContiguous across a 1-frame combat->intermission->combat gap', () => {
      const box = createHarnessSandbox({
        mode: 'normal',
        maxFrames: 20,
        warmupFrames: 0,
        screenshotsEnabled: false,
      });
      let step = 0;
      let gapLtStart = 0;
      box.setTelemetry(makeTelemetrySnapshot({ tick: 0, tide: 1, phase: 'combat' }));
      const loop = (): void => {
        step += 1;
        if (step === 1) {
          box.advanceWallMs(3);
          box.setTelemetry(makeTelemetrySnapshot({ tick: 1, tide: 1, phase: 'combat' }));
        } else if (step === 2) {
          // Frame 2: combat -> intermission (3ms work)
          box.advanceWallMs(3);
          box.setTelemetry(makeTelemetrySnapshot({ tick: 2, tide: 1, phase: 'intermission' }));
        } else if (step === 3) {
          // Frame 3: intermission -> combat (3ms work), preceded by a 60ms intermission gap LongTask
          box.advanceWallMs(3);
          box.emitLongTasks([{ startTime: gapLtStart, duration: 60 }]);
          box.setTelemetry(makeTelemetrySnapshot({ tick: 3, tide: 2, phase: 'combat' }));
        } else {
          box.advanceWallMs(3);
          box.setTelemetry(
            makeTelemetrySnapshot({
              tick: 4,
              tide: 2,
              phase: 'victory',
              meta: {
                ash: 0,
                totalAshEarned: 0,
                selectedTurretId: 'ashrain',
                unlockedTurretCount: 6,
                unlockedCardCount: 6,
                loadStatus: 'ok',
                armoryOpen: false,
                lastRunAshEarned: 10,
                settlementOpen: true,
                settlementRollMs: 100,
                settlementRollComplete: step >= 7,
              },
            }),
          );
        }
        box.registerGameRaf(loop);
      };
      box.registerGameRaf(loop);
      for (let i = 0; i < 60; i += 1) {
        if (box.notifications.some((n) => n['type'] === 'done')) break;
        const beforeNotif = box.notifications.length;
        if (step === 2) {
          // Intermission gap strictly between Frame 2 end and Frame 3 start: 60ms non-combat LongTask
          box.advanceWallMs(3);
          gapLtStart = box.getWallMs();
          box.advanceWallMs(65);
        } else {
          box.advanceWallMs(2);
        }
        box.pumpOneNativeRaf();
        if (box.notifications.length > beforeNotif) {
          const lastNotif = box.notifications[box.notifications.length - 1];
          if (
            lastNotif &&
            (lastNotif['type'] === 'warmup-complete' || lastNotif['type'] === 'end-phase-enter')
          ) {
            box.resumeFromScreenshot();
          }
        }
      }
      expect(
        box.getResult().combatLongTaskCount,
        '[R43-D3] 60ms non-combat intermission gap LongTask must NOT be attributed to combatLongTaskCount',
      ).toBe(0);
    });

    it('[R38-2] browser harness suppresses mawbore throttle upshift when aimDecision.holdFire is true out of range', () => {
      const box = createHarnessSandbox({
        mode: 'normal',
        turretId: 'mawbore',
        policy: 'tactical',
        maxFrames: 10,
        warmupFrames: 0,
        screenshotsEnabled: false,
      });
      const outOfRangeAsher = makeAsher({ id: 701, kind: 'ash-dragger', simX: 270, simY: 120 });
      box.setTelemetry(
        makeTelemetrySnapshot({
          tick: 10,
          tide: 12,
          phase: 'combat',
          ashers: [outOfRangeAsher],
          turret: {
            heat: 30,
            maxHeat: 100,
            overheated: false,
            throttleTier: 1,
            throttleLabel: '1档',
            inRedlineZone: false,
            redlineDamageBonus: 0,
          },
          meta: {
            ash: 0,
            totalAshEarned: 0,
            selectedTurretId: 'mawbore',
            unlockedTurretCount: 6,
            unlockedCardCount: 6,
            loadStatus: 'ok',
            armoryOpen: false,
            lastRunAshEarned: 0,
            settlementOpen: false,
            settlementRollMs: 0,
            settlementRollComplete: false,
          },
        }),
      );
      let step = 0;
      const loop = (): void => {
        step += 1;
        box.advanceWallMs(2);
        box.setTelemetry(
          makeTelemetrySnapshot({
            tick: 10 + step,
            tide: 12,
            phase: 'combat',
            ashers: [outOfRangeAsher],
            turret: {
              heat: 30,
              maxHeat: 100,
              overheated: false,
              throttleTier: 1,
              throttleLabel: '1档',
              inRedlineZone: false,
              redlineDamageBonus: 0,
            },
            meta: {
              ash: 0,
              totalAshEarned: 0,
              selectedTurretId: 'mawbore',
              unlockedTurretCount: 6,
              unlockedCardCount: 6,
              loadStatus: 'ok',
              armoryOpen: false,
              lastRunAshEarned: 0,
              settlementOpen: false,
              settlementRollMs: 0,
              settlementRollComplete: false,
            },
          }),
        );
        box.registerGameRaf(loop);
      };
      box.registerGameRaf(loop);
      for (let i = 0; i < 12; i += 1) {
        if (box.notifications.some((n) => n['type'] === 'done')) break;
        const beforeNotif = box.notifications.length;
        box.advanceWallMs(4);
        box.pumpOneNativeRaf();
        if (box.notifications.length > beforeNotif) {
          const lastNotif = box.notifications[box.notifications.length - 1];
          if (lastNotif && lastNotif['type'] === 'warmup-complete') {
            box.resumeFromScreenshot();
          }
        }
      }
      expect(
        box.getResult().throttleUpCount,
        '[R38-2] mawbore holding RMB out of shotgun range must not emit KeyE throttle upshifts',
      ).toBe(0);
    });

    it('[R39-7] combatWallDurationMs telescopes cleanly without double-counting first-frame workMs (combatWallDurationMs <= wallDurationMs)', () => {
      const box = createHarnessSandbox({
        mode: 'stress',
        maxFrames: 10,
        warmupFrames: 2,
        screenshotsEnabled: false,
      });
      let step = 0;
      box.setTelemetry(makeTelemetrySnapshot({ tick: 0, tide: 1, phase: 'combat' }));
      const loop = (): void => {
        step += 1;
        // Heavy first measured frame (6ms) vs lighter final frame (2ms) exposes first-frame double-count
        box.advanceWallMs(step === 3 ? 6 : 2);
        box.setTelemetry(makeTelemetrySnapshot({ tick: step, tide: 1, phase: 'combat' }));
        box.registerGameRaf(loop);
      };
      box.registerGameRaf(loop);
      for (let i = 0; i < 40; i += 1) {
        if (box.notifications.some((n) => n['type'] === 'done')) break;
        const beforeNotif = box.notifications.length;
        box.advanceWallMs(10);
        box.pumpOneNativeRaf();
        if (box.notifications.length > beforeNotif) {
          const lastNotif = box.notifications[box.notifications.length - 1];
          if (lastNotif && lastNotif['type'] === 'warmup-complete') {
            box.resumeFromScreenshot();
          }
        }
      }
      const res = box.getResult();
      expect(
        res.combatWallDurationMs,
        `[R39-7] 100%-combat combatWallDurationMs (${res.combatWallDurationMs}) must equal wallDurationMs (${res.wallDurationMs}) without double-counting frame 1 workMs`,
      ).toBeCloseTo(res.wallDurationMs, 2);
      const sumWork = res.combatFrameWorkMs.reduce((a: number, b: number) => a + b, 0);
      expect(sumWork).toBeLessThanOrEqual(res.combatWallDurationMs + 0.01);
    });

    it('[R57-2] same-tick consecutive multi-round upgrade drafts preserve first pick, wait full 300ms for subsequent rounds, and leak zero internal fields', () => {
      const box = createHarnessSandbox({
        mode: 'normal',
        turretId: 'ashrain',
        policy: 'tactical',
        maxFrames: 75,
        warmupFrames: 0,
        ticksPerFrame: 1,
        screenshotsEnabled: false,
      });

      const round1Choices: readonly TelemetryUpgradeChoice[] = [
        { id: 'chassis-kill-vent', name: '杀烬急冷', kind: 'rule_card' },
        { id: 'survival-recoil-bulwark', name: '静默自修', kind: 'rule_card' },
        { id: 'ballistics-ricochet-shrapnel', name: '跳弹碎片', kind: 'rule_card' },
      ];
      const round2Choices: readonly TelemetryUpgradeChoice[] = [
        { id: 'tuning-cooling-fins', name: '散热鳍片', kind: 'field_tuning' },
        { id: 'tuning-autoloader-springs', name: '复进簧', kind: 'field_tuning' },
        { id: 'tuning-capacitor-bank', name: '蓄能电容', kind: 'field_tuning' },
      ];

      let round: 1 | 2 | 3 | 'combat' = 1;
      let tick = 500;
      let tide = 5;
      const applied: string[] = [];
      let handledDigitCount = 0;
      let round1LockedOnce = false;
      let frameCounter = 0;
      let round1ConsumedFrame = -1;
      let round2KeyFrame = -1;
      let round2ConsumedFrame = -1;
      let round3KeyFrame = -1;
      const expectedCardIds: string[] = [];

      const makeCurrentUpgradeTelemetry = (): TelemetrySnapshot => {
        if (round === 'combat') {
          return makeTelemetrySnapshot({
            tick,
            tide,
            phase: 'combat',
            activeDraftKind: null,
            upgradeChoices: [],
            appliedUpgrades: applied.slice(),
          });
        }
        const choices = round === 1 ? round1Choices : round2Choices;
        const activeDraftKind = round === 1 ? 'rule_card' : 'field_tuning';
        return makeTelemetrySnapshot({
          tick,
          tide,
          phase: 'upgrade',
          activeDraftKind,
          upgradeChoices: choices,
          appliedUpgrades: applied.slice(),
        });
      };

      box.setTelemetry(makeCurrentUpgradeTelemetry());

      const loop = (): void => {
        frameCounter += 1;
        const digitDowns = box.keyEvents.filter(
          (ev) => ev.type === 'keydown' && ev.code.startsWith('Digit'),
        );
        if (digitDowns.length > handledDigitCount) {
          const latest = digitDowns[digitDowns.length - 1]!;
          handledDigitCount = digitDowns.length;
          const slotIdx = Math.max(0, Math.min(2, Number(latest.key) - 1));
          if (round === 1) {
            if (!round1LockedOnce) {
              // Simulate input lock active on first press: draft stays on Round 1 unchanged
              round1LockedOnce = true;
            } else {
              const chosen = round1Choices[slotIdx]!;
              applied.push(chosen.id);
              expectedCardIds.push(chosen.id);
              round1ConsumedFrame = frameCounter;
              // Same tick (500), same tide (5), still phase='upgrade' — switches immediately to Round 2
              round = 2;
            }
          } else if (round === 2) {
            round2KeyFrame = frameCounter;
            const chosen = round2Choices[slotIdx]!;
            applied.push(chosen.id);
            expectedCardIds.push(chosen.id);
            round2ConsumedFrame = frameCounter;
            // Same tick (500), same tide (5), identical draftKey choices — only appliedUpgrades.length advances!
            round = 3;
          } else if (round === 3) {
            round3KeyFrame = frameCounter;
            const chosen = round2Choices[slotIdx]!;
            applied.push(chosen.id);
            expectedCardIds.push(chosen.id);
            round = 'combat';
            tick = 501;
            tide = 6;
          }
        } else if (round === 'combat') {
          tick += 1;
        }
        box.setTelemetry(makeCurrentUpgradeTelemetry());
        box.registerGameRaf(loop);
      };
      box.registerGameRaf(loop);

      // Boot & resume frame-0 warmup-complete pause
      box.pumpOneNativeRaf();
      expect(box.notifications.some((n) => n['type'] === 'warmup-complete')).toBe(true);
      box.resumeFromScreenshot();

      for (let i = 0; i < 80; i += 1) {
        if (box.notifications.some((n) => n['type'] === 'done')) break;
        if (!box.pumpOneNativeRaf()) break;
      }

      const res = box.getResult();
      expect(
        res.upgradesPicked,
        '[R57-2] all 3 same-tick upgrade picks (diff draftKey + identical draftKey) must be recorded without dropping Round 1 or Round 2',
      ).toHaveLength(3);
      expect(res.upgradesPicked.map((p) => p.cardId)).toEqual(expectedCardIds);
      expect(res.upgradesPicked.map((p) => p.draftKind)).toEqual([
        'rule_card',
        'field_tuning',
        'field_tuning',
      ]);
      expect(
        round2KeyFrame - round1ConsumedFrame,
        '[R57-2] Round 2 on same tick must wait full >= 18 frames (300ms) instead of 4-frame (~60ms) input-lock retry grab',
      ).toBeGreaterThanOrEqual(18);
      expect(
        round3KeyFrame - round2ConsumedFrame,
        '[R57-2] Round 3 with identical same-tick choices must also detect consumption via appliedUpgrades.length and wait full >= 18 frames (300ms)',
      ).toBeGreaterThanOrEqual(18);

      // Verify zero internal helper properties (draftKey / appliedCount) leak into public UpgradePickRecord entries
      const expectedKeys = ['cardId', 'cardName', 'draftKind', 'frame', 'slotIndex', 'tick', 'tide'];
      for (const pick of res.upgradesPicked) {
        expect(Object.keys(pick).sort()).toEqual(expectedKeys);
      }
      expect(res.offeredCardIds['chassis-kill-vent']).toBe(1);
      expect(res.offeredCardIds['tuning-cooling-fins']).toBe(2);
    });

    it('[R57-5] overheat spanning warmup->measured boundary counts once in overheatCount/overheatsInTide, avoids cross-tide double-count, and passes validateRunReport', () => {
      // (a) Overheat begins on last warmup frame and stays active for 2 measured combat frames -> overheatCount MUST be 1 (not 0)
      const box1 = createHarnessSandbox({
        mode: 'normal',
        turretId: 'ashrain',
        policy: 'dumb',
        maxFrames: 6,
        warmupFrames: 3,
        ticksPerFrame: 1,
        screenshotsEnabled: false,
      });
      let step1 = 0;
      box1.setTelemetry(
        makeTelemetrySnapshot({
          tick: 0,
          tide: 1,
          phase: 'combat',
          turret: {
            heat: 20,
            maxHeat: 100,
            overheated: false,
            throttleTier: 1,
            throttleLabel: '1档',
            inRedlineZone: false,
            redlineDamageBonus: 0,
          },
        }),
      );
      const loop1 = (): void => {
        step1 += 1;
        box1.advanceWallMs(2);
        // step 1..2: warmup normal; step 3: LAST warmup frame enters overheat; step 4..5: measured frames still overheated; step 6..9: cooled
        const overheated = step1 >= 3 && step1 <= 5;
        box1.setTelemetry(
          makeTelemetrySnapshot({
            tick: step1,
            tide: 1,
            phase: 'combat',
            turret: {
              heat: overheated ? 85 : 35,
              maxHeat: 100,
              overheated,
              throttleTier: overheated ? 0 : 1,
              throttleLabel: overheated ? '0档' : '1档',
              inRedlineZone: false,
              redlineDamageBonus: 0,
            },
          }),
        );
        box1.registerGameRaf(loop1);
      };
      box1.registerGameRaf(loop1);

      let handled1 = 0;
      for (let i = 0; i < 30; i += 1) {
        if (!box1.pumpOneNativeRaf()) break;
        while (handled1 < box1.notifications.length) {
          const n = box1.notifications[handled1]!;
          handled1 += 1;
          if (n['type'] === 'warmup-complete' || n['type'] === 'end-phase-enter') {
            box1.resumeFromScreenshot();
          }
        }
        if (box1.notifications.some((n) => n['type'] === 'done')) break;
      }

      const res1 = box1.getResult();
      expect(res1.overheatedFrames).toBe(2);
      expect(
        res1.overheatCount,
        '[R57-5] active overheat carried from last warmup frame into measured frame 1 must increment overheatCount to 1',
      ).toBe(1);
      expect(res1.tideTimeline).toHaveLength(1);
      expect(res1.tideTimeline[0]?.overheatsInTide).toBe(1);
      expect(res1.tideTimeline[0]?.overheatedFrames).toBe(2);

      // Cross-check against validateRunReport (stats.ts:916-925 validateThrottleAndRedlineConsistency)
      const report1 = makeSampleRunReport({
        policy: 'dumb',
        gameplay: {
          outcome: 'defeat',
          combatFrames: res1.combatFrames,
          measuredFrames: res1.measuredFrames,
          renderedFrames: res1.renderedFrames,
          warmupFrames: res1.warmupFrames,
          redlineFrames: res1.redlineFrames,
          redlineFrameRatio: 0,
          overheatedFrames: res1.overheatedFrames,
          overheatedFrameRatio: Number((res1.overheatedFrames / res1.combatFrames).toFixed(4)),
          overheatCount: res1.overheatCount,
          throttleTierFrames: res1.throttleTierFrames,
          throttleDownCount: 0,
          throttleUpCount: 0,
          observedThrottleChanges: res1.observedThrottleChanges,
          tideTimeline: res1.tideTimeline,
        },
      });
      const ohIssues = validateRunReport('r57-5', report1).errors.filter((m) =>
        m.includes('overheat'),
      );
      expect(ohIssues).toEqual([]);

      // (b) Cross-tide continuous warmup-boundary overheat does NOT double-count on Tide 2, while a fresh episode in Tide 2 DOES count
      const box2 = createHarnessSandbox({
        mode: 'normal',
        turretId: 'ashrain',
        policy: 'dumb',
        maxFrames: 7,
        warmupFrames: 3,
        ticksPerFrame: 1,
        screenshotsEnabled: false,
      });
      let step2 = 0;
      box2.setTelemetry(makeTelemetrySnapshot({ tick: 0, tide: 1, phase: 'combat' }));
      const loop2 = (): void => {
        step2 += 1;
        box2.advanceWallMs(2);
        // Warmup: step 1 overheated, step 2 cooled, step 3 overheated
        // Measured: step 4 (T1) overheated [episode 1], step 5 (T2) still overheated [same episode 1],
        // step 6 (T2) cooled, step 7..8 (T2) overheated [episode 2], step 9..10 (T2) cooled
        const overheated = step2 === 1 || step2 === 3 || step2 === 4 || step2 === 5 || step2 === 7 || step2 === 8;
        const tide = step2 >= 5 ? 2 : 1;
        box2.setTelemetry(
          makeTelemetrySnapshot({
            tick: step2,
            tide,
            phase: 'combat',
            turret: {
              heat: overheated ? 85 : 35,
              maxHeat: 100,
              overheated,
              throttleTier: overheated ? 0 : 1,
              throttleLabel: overheated ? '0档' : '1档',
              inRedlineZone: false,
              redlineDamageBonus: 0,
            },
          }),
        );
        box2.registerGameRaf(loop2);
      };
      box2.registerGameRaf(loop2);

      let handled2 = 0;
      for (let i = 0; i < 30; i += 1) {
        if (!box2.pumpOneNativeRaf()) break;
        while (handled2 < box2.notifications.length) {
          const n = box2.notifications[handled2]!;
          handled2 += 1;
          if (n['type'] === 'warmup-complete' || n['type'] === 'end-phase-enter') {
            box2.resumeFromScreenshot();
          }
        }
        if (box2.notifications.some((n) => n['type'] === 'done')) break;
      }

      const res2 = box2.getResult();
      expect(res2.overheatedFrames).toBe(4);
      expect(res2.overheatCount).toBe(2);
      const t1 = res2.tideTimeline.find((e) => e.tide === 1);
      const t2 = res2.tideTimeline.find((e) => e.tide === 2);
      expect(t1?.overheatsInTide).toBe(1);
      expect(t2?.overheatsInTide).toBe(1);

      // (c) Warmup-only overheat that fully clears before measured frame 1 stays 0
      const box3 = createHarnessSandbox({
        mode: 'normal',
        turretId: 'ashrain',
        policy: 'dumb',
        maxFrames: 4,
        warmupFrames: 3,
        ticksPerFrame: 1,
        screenshotsEnabled: false,
      });
      let step3 = 0;
      box3.setTelemetry(makeTelemetrySnapshot({ tick: 0, tide: 1, phase: 'combat' }));
      const loop3 = (): void => {
        step3 += 1;
        box3.advanceWallMs(2);
        const overheated = step3 <= 2;
        box3.setTelemetry(
          makeTelemetrySnapshot({
            tick: step3,
            tide: 1,
            phase: 'combat',
            turret: {
              heat: overheated ? 85 : 30,
              maxHeat: 100,
              overheated,
              throttleTier: overheated ? 0 : 1,
              throttleLabel: overheated ? '0档' : '1档',
              inRedlineZone: false,
              redlineDamageBonus: 0,
            },
          }),
        );
        box3.registerGameRaf(loop3);
      };
      box3.registerGameRaf(loop3);

      let handled3 = 0;
      for (let i = 0; i < 20; i += 1) {
        if (!box3.pumpOneNativeRaf()) break;
        while (handled3 < box3.notifications.length) {
          const n = box3.notifications[handled3]!;
          handled3 += 1;
          if (n['type'] === 'warmup-complete' || n['type'] === 'end-phase-enter') {
            box3.resumeFromScreenshot();
          }
        }
        if (box3.notifications.some((n) => n['type'] === 'done')) break;
      }

      const res3 = box3.getResult();
      expect(res3.overheatCount).toBe(0);
      expect(res3.overheatedFrames).toBe(0);
      expect(res3.tideTimeline[0]?.overheatsInTide).toBe(0);
    });

    it('[R56-6] preserves T8 peak-horde while capturing peak-horde-late once at T14+ >= max(36, ceil(1.5x initial)) with mid-road combat', () => {
      const makeRoadHorde = (count: number, simY: number): TelemetryAsherSnapshot[] =>
        Array.from({ length: count }, (_, idx) =>
          makeAsher({
            id: 9000 + idx,
            kind: 'ash-dragger',
            simX: 120 + (idx % 10) * 30,
            simY,
            hp: 50,
            maxHp: 50,
          }),
        );

      // (a) Dynamic 1.5x scaling: T8 peak-horde fires at 25 visible road ashers -> T14 late threshold is max(36, ceil(25*1.5)) = 38
      const box1 = createHarnessSandbox({
        mode: 'normal',
        turretId: 'ashrain',
        policy: 'dumb',
        maxFrames: 12,
        warmupFrames: 0,
        ticksPerFrame: 1,
        screenshotsEnabled: true,
      });

      const stages1: ReadonlyArray<{ readonly tide: number; readonly count: number; readonly simY: number }> = [
        { tide: 8, count: 25, simY: 320 }, // frame 1: triggers peak-horde (peakHordeCapturedRoadCount = 25)
        { tide: 13, count: 60, simY: 320 }, // frame 2: tide < 14 -> must NOT trigger peak-horde-late
        { tide: 14, count: 37, simY: 320 }, // frame 3: 37 < ceil(25 * 1.5) = 38 -> must NOT trigger peak-horde-late
        { tide: 14, count: 44, simY: 200 }, // frame 4: simY=200 -> hasMidRoadCombat=false -> must NOT trigger
        { tide: 14, count: 38, simY: 320 }, // frame 5: 38 >= 38 & tide >= 14 & mid-road -> triggers peak-horde-late ONCE
        { tide: 16, count: 95, simY: 320 }, // frame 6: already latched -> no duplicate key
        { tide: 18, count: 120, simY: 320 }, // frame 7: already latched -> no duplicate key
      ];
      let step1 = 0;
      box1.setTelemetry(makeTelemetrySnapshot({ tick: 0, tide: 8, phase: 'combat', ashers: [] }));
      const loop1 = (): void => {
        const stage = stages1[Math.min(step1, stages1.length - 1)]!;
        step1 += 1;
        box1.advanceWallMs(2);
        box1.setTelemetry(
          makeTelemetrySnapshot({
            tick: step1,
            tide: stage.tide,
            phase: 'combat',
            ashers: makeRoadHorde(stage.count, stage.simY),
            horde: {
              activeCount: stage.count,
              reserveCount: 0,
              horizonPressure: 0.5,
              swarmLodCount: 0,
              eliteCount: 2,
              lastKillClusterTier: null,
              lastKillClusterCount: 0,
              lastAggregatedHits: 0,
              lastAggregatedSpawns: 0,
            },
          }),
        );
        box1.registerGameRaf(loop1);
      };
      box1.registerGameRaf(loop1);

      const shots1: Array<{ readonly key: string; readonly tide: number; readonly frame: number }> = [];
      let handled1 = 0;
      for (let i = 0; i < 60; i += 1) {
        if (!box1.pumpOneNativeRaf()) break;
        while (handled1 < box1.notifications.length) {
          const n = box1.notifications[handled1]!;
          handled1 += 1;
          if (n['type'] === 'warmup-complete' || n['type'] === 'end-phase-enter') {
            box1.resumeFromScreenshot();
          } else if (n['type'] === 'screenshot') {
            shots1.push({
              key: String(n['key']),
              tide: Number(n['tide']),
              frame: Number(n['frame']),
            });
            box1.resumeFromScreenshot();
          }
        }
        if (box1.notifications.some((n) => n['type'] === 'done')) break;
      }

      const peakShots1 = shots1.filter((s) => s.key === 'peak-horde');
      const lateShots1 = shots1.filter((s) => s.key === 'peak-horde-late');
      expect(peakShots1).toEqual([{ key: 'peak-horde', tide: 8, frame: 1 }]);
      expect(
        lateShots1,
        '[R56-6] peak-horde-late must fire once at frame 5 (T14, 38 >= ceil(25*1.5) with mid-road combat), not earlier at T13/37/no-mid-road and never duplicated',
      ).toEqual([{ key: 'peak-horde-late', tide: 14, frame: 5 }]);

      // (b) Floor-36 check: T8 peak-horde fires at 18 visible road ashers (ceil(18*1.5)=27 < 36) -> T14 must require >= 36
      const box2 = createHarnessSandbox({
        mode: 'normal',
        turretId: 'ashrain',
        policy: 'dumb',
        maxFrames: 6,
        warmupFrames: 0,
        ticksPerFrame: 1,
        screenshotsEnabled: true,
      });
      const stages2: ReadonlyArray<{ readonly tide: number; readonly count: number }> = [
        { tide: 8, count: 18 }, // frame 1: triggers peak-horde (peakHordeCapturedRoadCount = 18)
        { tide: 14, count: 35 }, // frame 2: 35 >= 27 but < 36 floor -> must NOT trigger peak-horde-late
        { tide: 14, count: 36 }, // frame 3: 36 >= max(36, 27) -> triggers peak-horde-late
        { tide: 15, count: 80 }, // frame 4: already latched
      ];
      let step2 = 0;
      box2.setTelemetry(makeTelemetrySnapshot({ tick: 0, tide: 8, phase: 'combat', ashers: [] }));
      const loop2 = (): void => {
        const stage = stages2[Math.min(step2, stages2.length - 1)]!;
        step2 += 1;
        box2.advanceWallMs(2);
        box2.setTelemetry(
          makeTelemetrySnapshot({
            tick: step2,
            tide: stage.tide,
            phase: 'combat',
            ashers: makeRoadHorde(stage.count, 320),
          }),
        );
        box2.registerGameRaf(loop2);
      };
      box2.registerGameRaf(loop2);

      const shots2: Array<{ readonly key: string; readonly tide: number; readonly frame: number }> = [];
      let handled2 = 0;
      for (let i = 0; i < 40; i += 1) {
        if (!box2.pumpOneNativeRaf()) break;
        while (handled2 < box2.notifications.length) {
          const n = box2.notifications[handled2]!;
          handled2 += 1;
          if (n['type'] === 'warmup-complete' || n['type'] === 'end-phase-enter') {
            box2.resumeFromScreenshot();
          } else if (n['type'] === 'screenshot') {
            shots2.push({
              key: String(n['key']),
              tide: Number(n['tide']),
              frame: Number(n['frame']),
            });
            box2.resumeFromScreenshot();
          }
        }
        if (box2.notifications.some((n) => n['type'] === 'done')) break;
      }

      expect(shots2.filter((s) => s.key === 'peak-horde')).toEqual([
        { key: 'peak-horde', tide: 8, frame: 1 },
      ]);
      expect(shots2.filter((s) => s.key === 'peak-horde-late')).toEqual([
        { key: 'peak-horde-late', tide: 14, frame: 3 },
      ]);
    });
  });

  describe('10. Deep Bot Policy, Node Type-Stripping, In-Flight Abort & B3 Cleanup', () => {
    const bot = createBotPolicyRuntime(readLiveBotCardConstants());

    it('preserves Tier-0 holdFire across hitstopMs > 0 in tactical mode and does not hold fire on mawbore when an ember-spitter is in range', () => {
      const ctrl = bot.createControllerState();
      const decision = bot.decideThrottleAction(
        'tactical',
        'cinderlob',
        {
          tick: 250,
          hitstopMs: 12,
          hp: 120,
          maxHp: 128,
          hasEngageable: true,
          ashers: [makeAsher()],
          turret: {
            heat: 94,
            maxHeat: 100,
            overheated: false,
            throttleTier: 0,
            inRedlineZone: false,
          },
        },
        ctrl,
        [],
      );
      expect(decision.action).toBe('none');
      expect(decision.holdFire).toBe(true);

      const dragger = makeAsher({ id: 1, kind: 'ash-dragger', simX: 270, simY: 380 });
      const spitter = makeAsher({ id: 2, kind: 'ember-spitter', simX: 270, simY: 325 });
      const mawboreDecision = bot.decideAim('tactical', 'mawbore', [dragger, spitter], []);
      expect(mawboreDecision.holdFire).toBe(false);
    });

    it('achieves zero overheats across all 6 turrets and ridgebreaker+overheat-blast in real createSimState trials', () => {
      for (const turretId of PLAYTEST_TURRET_IDS) {
        const trial = runRealSimThrottleTrial({
          turretId,
          policy: 'tactical',
          totalTicks: 900,
        });
        expect(trial.overheatCount).toBe(0);
      }
      const ridgeBlast = runRealSimThrottleTrial({
        turretId: 'ridgebreaker',
        policy: 'tactical',
        cardIds: ['chassis-overheat-blast'],
        totalTicks: 900,
      });
      expect(ridgeBlast.overheatCount).toBe(0);
    });

    it('Node native stripTypeScriptTypes produces browser-executable createBotPolicyRuntime with zero TS remnants', () => {
      const rawTs = readFileSync(join(getProjectRoot(), 'tools', 'playtest', 'bot-policy.ts'), 'utf8');
      const stripped = stripTypeScriptTypes(rawTs, { mode: 'strip' });
      const startIdx = stripped.indexOf('export function createBotPolicyRuntime');
      expect(startIdx).toBeGreaterThan(-1);
      const fnSource = stripped.slice(startIdx).replace(/^export\s+/, '');
      const factory = new Function(`return (${fnSource});`)() as () => ReturnType<
        typeof createBotPolicyRuntime
      >;
      const runtime = factory();
      expect(runtime.getPolicyVersion('tactical')).toBe('tactical-v2');
      expect(
        runtime.decideAim('tactical', 'cinderlob', [makeAsher({ kind: 'cinder-dart', simY: 300 })], [])
          .aimY,
      ).toBeCloseTo(346.5, 1);
    });

    it('aborts waitForPageTarget and CdpClient.connect in-flight against a stalling local TCP server', async () => {
      // [C2-2] Trigger AbortController deterministically from inside the TCP connection handler
      // instead of relying on wall-clock setTimeout(60) + Date.now() bounds.
      const openSockets = new Set<{ destroy(): void }>();
      let onNextConnect: (() => void) | null = null;
      const stallingServer = createNetServer((socket) => {
        openSockets.add(socket);
        const cb = onNextConnect;
        onNextConnect = null;
        if (cb) {
          cb();
        }
      });
      await new Promise<void>((resolveListen, rejectListen) => {
        stallingServer.once('error', rejectListen);
        stallingServer.listen(0, '127.0.0.1', () => resolveListen());
      });

      try {
        const addr = stallingServer.address();
        if (addr === null || typeof addr === 'string') {
          throw new Error('Failed to bind stalling TCP server');
        }

        const ac1 = new AbortController();
        let httpConnected = false;
        onNextConnect = () => {
          httpConnected = true;
          ac1.abort(new Error('in-flight http abort'));
        };
        await expect(
          waitForPageTarget(addr.port, 10_000, { signal: ac1.signal }),
        ).rejects.toThrow(/in-flight http abort/);
        expect(httpConnected).toBe(true);

        const ac2 = new AbortController();
        let wsConnected = false;
        onNextConnect = () => {
          wsConnected = true;
          ac2.abort(new Error('in-flight ws abort'));
        };
        const client = new CdpClient();
        await expect(
          client.connect(`ws://127.0.0.1:${addr.port}/devtools/page/stall`, 10_000, ac2.signal),
        ).rejects.toThrow(/in-flight ws abort/);
        expect(wsConnected).toBe(true);
      } finally {
        for (const sock of openSockets) {
          sock.destroy();
        }
        openSockets.clear();
        await new Promise<void>((resolveClose) => {
          stallingServer.close(() => resolveClose());
        });
      }
    });

    it('launchHeadlessChrome preserves original spawn ENOENT error and cleans up profileDir on startup failure (B3)', async () => {
      const testTmpRoot = mkdtempSync(join(tmpdir(), 'ashtide-qa-b3-test-'));
      try {
        await expect(
          launchHeadlessChrome({
            chromePath: join(testTmpRoot, 'definitely-missing-chrome-binary.exe'),
            tmpRoot: testTmpRoot,
          }),
        ).rejects.toThrow(/ENOENT/i);

        const leftover = readdirSync(testTmpRoot);
        expect(leftover).toEqual([]);
      } finally {
        if (existsSync(testTmpRoot)) {
          rmSync(testTmpRoot, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
        }
      }
    });

    it('compareDeterminism covers mode/noHitstop/warmup/combat/throttleTierFrames and CLI rejects whitespace paths while accepting --port=0', () => {
      const base = makeSampleRunReport();
      expect(
        compareDeterminism(base, makeSampleRunReport({ mode: 'stress' })).map((m) => m.field),
      ).toContain('mode');
      expect(
        compareDeterminism(base, makeSampleRunReport({ gameplay: { warmupFrames: 120 } })).map(
          (m) => m.field,
        ),
      ).toContain('warmupFrames');
      expect(
        compareDeterminism(
          base,
          makeSampleRunReport({ gameplay: { throttleTierFrames: [4000, 17999, 5001, 1000] } }),
        ).map((m) => m.field),
      ).toContain('throttleTierFrames[1]');

      expect(() => parseCliArgs(['--out=   '])).toThrow(/Missing value/i);
      expect(() => parseCliArgs(['--screenshot-dir', '   '])).toThrow(/Missing value/i);
      expect(parseCliArgs(['--port=0']).port).toBe(0);
    });
  });

  describe('11. Two-Tier Difficulty Gate & Dumb Policy Invariants', () => {
    const bot = createBotPolicyRuntime(readLiveBotCardConstants());

    it('dumb policy aims nearest engageable, NEVER shifts throttle or holds fire, and always picks slot 0', () => {
      const ctrl = bot.createControllerState();
      const heats = [0, 35, 72, 88, 99];
      for (let i = 0; i < heats.length; i += 1) {
        const res = bot.decideThrottleAction(
          'dumb',
          'cinderlob',
          {
            tick: 100 + i * 20,
            hitstopMs: 0,
            hp: 80,
            maxHp: 128,
            hasEngageable: true,
            ashers: [makeAsher({ isBoss: true, simY: 300, telegraphKind: 'ranged_barrage' })],
            turret: {
              heat: heats[i]!,
              maxHeat: 100,
              overheated: false,
              throttleTier: 1,
              inRedlineZone: heats[i]! >= 70 && heats[i]! <= 90,
            },
          },
          ctrl,
          [],
        );
        expect(res.action).toBe('none');
        expect(res.holdFire).toBe(false);
      }

      const farSpitter = makeAsher({ id: 1, kind: 'ember-spitter', simX: 270, simY: 325 });
      const nearCrawler = makeAsher({ id: 2, kind: 'ash-dragger', simX: 270, simY: 620 });
      const aim = bot.decideAim('dumb', 'ashlance', [farSpitter, nearCrawler], []);
      expect(aim.aimY).toBe(620);
      expect(aim.holdFire).toBe(false);

      const choices: readonly TelemetryUpgradeChoice[] = [
        { id: 'ballistics-sniper-horizon', name: '远界惯性', kind: 'rule_card' },
        { id: 'chassis-kill-vent', name: '杀烬急冷', kind: 'rule_card' },
      ];
      expect(
        bot.selectUpgradeChoiceIndex('dumb', 'mawbore', choices, {
          hp: 20,
          maxHp: 130,
          tide: 5,
          appliedCardIds: [],
        }),
      ).toBe(0);
    });

    it('evaluateDifficultyGate alarms when dumb clears Tide 10 undamaged or tactical dies before Tide 8', () => {
      const makeTimeline = (upToTide: number, lossOnTide?: { tide: number; loss: number }) =>
        Array.from({ length: upToTide }, (_, idx) => {
          const tide = idx + 1;
          const hpLost = lossOnTide && lossOnTide.tide === tide ? lossOnTide.loss : 0;
          return {
            tide,
            startTick: idx * 1000 + 1,
            endTick: (idx + 1) * 1000,
            hpStart: 126,
            hpEnd: 126 - hpLost,
            hpLost,
            killsInTide: 30,
            overheatsInTide: 0,
            peakConcurrent: 20,
            combatFrames: 900,
            redlineFrames: 0,
            overheatedFrames: 0,
            throttleTierFrames: [0, 900, 0, 0] as const,
          };
        });

      // Alarm 1: Dumb clears T10 undamaged (reaches T15 at 126/126) -> ALARM @tide-sys
      const dumbTooEasy = makeSampleRunReport({
        policy: 'dumb',
        gameplay: {
          policy: 'dumb',
          outcome: 'defeat',
          finalTide: 15,
          finalHp: 126,
          maxHp: 126,
          tideTimeline: makeTimeline(15),
        },
      });
      expect(dumbTooEasy.difficultyGate.evaluated).toBe(true);
      expect(dumbTooEasy.difficultyGate.passed).toBe(false);
      expect(dumbTooEasy.difficultyGate.hpLostThroughTide10).toBe(0);
      expect(dumbTooEasy.difficultyGate.alarms).toHaveLength(1);
      expect(dumbTooEasy.difficultyGate.alarms[0]?.code).toBe('dumb_no_damage_past_t10');
      expect(dumbTooEasy.difficultyGate.alarms[0]?.notify).toBe('@tide-sys');

      // Healthy dumb run: takes 18 HP damage on T7 before clearing T10 -> PASS
      const dumbHealthy = makeSampleRunReport({
        policy: 'dumb',
        gameplay: {
          policy: 'dumb',
          outcome: 'defeat',
          finalTide: 12,
          tideTimeline: makeTimeline(12, { tide: 7, loss: 18 }),
        },
      });
      expect(dumbHealthy.difficultyGate.passed).toBe(true);
      expect(dumbHealthy.difficultyGate.hpLostThroughTide10).toBe(18);
      expect(dumbHealthy.difficultyGate.alarms).toEqual([]);

      // Alarm 2: Tactical dies at T7 (< T8) -> ALARM @tide-sys
      const tacticalTooHard = makeSampleRunReport({
        policy: 'tactical',
        gameplay: {
          policy: 'tactical',
          outcome: 'defeat',
          finalTide: 7,
          finalHp: 0,
          tideTimeline: makeTimeline(7, { tide: 7, loss: 126 }),
        },
      });
      expect(tacticalTooHard.difficultyGate.passed).toBe(false);
      expect(tacticalTooHard.difficultyGate.alarms).toHaveLength(1);
      expect(tacticalTooHard.difficultyGate.alarms[0]?.code).toBe('tactical_died_before_t8');
      expect(tacticalTooHard.difficultyGate.alarms[0]?.notify).toBe('@tide-sys');

      // Healthy tactical run: dies at T8 (>= T8) -> PASS
      const tacticalAtT8 = makeSampleRunReport({
        policy: 'tactical',
        gameplay: {
          policy: 'tactical',
          outcome: 'defeat',
          finalTide: 8,
          finalHp: 0,
          tideTimeline: makeTimeline(8, { tide: 8, loss: 126 }),
        },
      });
      expect(tacticalAtT8.difficultyGate.passed).toBe(true);
      expect(tacticalAtT8.difficultyGate.alarms).toEqual([]);

      // Stress mode is not evaluated by difficulty gate
      const stressRun = makeSampleRunReport({
        mode: 'stress',
        gameplay: { outcome: 'stress_complete', finalTide: 1 },
      });
      expect(stressRun.difficultyGate.evaluated).toBe(false);
      expect(stressRun.difficultyGate.passed).toBe(true);
    });
  });

  describe('12. R24 4-Category Audit Regression Tests (C1-1..C1-6, C2-1..C2-5, C3-2..C3-5, C4-1)', () => {
    const bot = createBotPolicyRuntime(readLiveBotCardConstants());

    it('[C1-1/C2-5] tactical cinderlob & heavy cannons escape Tier-0 lock-in and maintain Redline without Tier-0 starvation', () => {
      const ctrl = bot.createControllerState();
      const upshift = bot.decideThrottleAction(
        'tactical',
        'cinderlob',
        {
          tick: 200,
          hitstopMs: 0,
          hp: 128,
          maxHp: 128,
          hasEngageable: true,
          ashers: [makeAsher({ simY: 420 })],
          turret: {
            heat: 68,
            maxHeat: 100,
            overheated: false,
            throttleTier: 0,
            inRedlineZone: false,
          },
        },
        ctrl,
        [],
      );
      expect(upshift.action).toBe('up');

      for (const turretId of PLAYTEST_TURRET_IDS) {
        const trial = runRealSimThrottleTrial({
          turretId,
          policy: 'tactical',
          totalTicks: 1_200,
        });
        expect(trial.overheatCount, `${turretId} overheated`).toBe(0);
        // Physics-calibrated bounds: all 6 turrets hold >= 75% Redline (80.7%-89.4% observed)
        // and stay <= 62% Tier 0 (respecting mawbore's 56.2% conservation-of-heat floor while catching 70-84% lock-in).
        expect(trial.redlineRatio, `${turretId} redlineRatio too low`).toBeGreaterThanOrEqual(0.75);
        expect(trial.tier0Ratio, `${turretId} starved in Tier 0`).toBeLessThanOrEqual(0.62);
      }

      // [R24 Review Blocking #2] High-fireRate redline-adrenaline (55% HP) + 5x feed-servo + kill-vent
      // MUST NOT overheat on ashlance or tidereel!
      for (const turretId of ['ashlance', 'tidereel'] as const) {
        const boosted = runRealSimThrottleTrial({
          turretId,
          policy: 'tactical',
          cardIds: ['survival-redline-adrenaline', 'chassis-kill-vent'],
          tuningIds: [
            'tuning-feed-servo',
            'tuning-feed-servo',
            'tuning-feed-servo',
            'tuning-feed-servo',
            'tuning-feed-servo',
          ],
          hpRatio: 0.55,
          totalTicks: 1_200,
        });
        expect(boosted.overheatCount, `${turretId} overheated under redline-adrenaline + 5x feed-servo`).toBe(0);
      }

      // [R24 Review Blocking #2] Non-shot heat_flare spike MUST NOT falsely latch inSafeMidReload at Tier 1
      const flareCtrl = bot.createControllerState();
      // Tick 100: Boss telegraphing heat_flare at 65% heat (< flare safeCeiling 0.705, stays in Tier 1)
      const preFlare = bot.decideThrottleAction(
        'tactical',
        'ashlance',
        {
          tick: 100,
          hitstopMs: 0,
          hp: 124,
          maxHp: 124,
          hasEngageable: true,
          ashers: [makeAsher({ isBoss: true, simY: 320, telegraphKind: 'heat_flare' })],
          turret: { heat: 65, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: false },
        },
        flareCtrl,
        [],
      );
      expect(preFlare.action).toBe('none');
      // Tick 101: heat_flare lands (+22 heat -> 87%) and telegraph clears; MUST downshift immediately (never inSafeMidReload!)
      const postFlare = bot.decideThrottleAction(
        'tactical',
        'ashlance',
        {
          tick: 101,
          hitstopMs: 0,
          hp: 124,
          maxHp: 124,
          hasEngageable: true,
          ashers: [makeAsher({ isBoss: true, simY: 320, telegraphKind: null })],
          turret: { heat: 87, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: true },
        },
        flareCtrl,
        [],
      );
      expect(postFlare.action).toBe('down');
    });

    it('[C1-2] tactical skips invulnerable Bosses and prioritizes Veilcaster shieldTether flank anchors (1-based formIndex=1)', () => {
      const invulnBoss = makeAsher({
        id: 100,
        kind: 'tidebringer-ironspine',
        name: '执潮者 · 铁脊',
        isBoss: true,
        simX: 270,
        simY: 360,
        invulnerable: true,
      });
      const escort = makeAsher({ id: 101, kind: 'ash-dragger', simX: 160, simY: 320 });
      const skipAim = bot.decideAim('tactical', 'ashrain', [invulnBoss, escort], []);
      expect(skipAim.aimX).toBe(160);
      expect(skipAim.aimY).toBe(320);

      // 1-based formIndex === 1 triggers Veilcaster Phase-1 tether anchor fallback
      const veilcasterP1 = makeAsher({
        id: 200,
        kind: 'tidebringer-veilcaster',
        name: '执潮者 · 灰幕铸潮者',
        isBoss: true,
        formIndex: 1,
        simX: 270,
        simY: 360,
        hp: 420,
        maxHp: 420,
      });
      const anchor = makeAsher({
        id: 201,
        kind: 'fissure-husk',
        name: '裂腔母灰',
        simX: 110,
        simY: 350,
        hp: 46,
        maxHp: 46,
      });
      for (const turretId of PLAYTEST_TURRET_IDS) {
        const aim = bot.decideAim('tactical', turretId, [veilcasterP1, anchor], []);
        expect(Math.abs(aim.aimX - anchor.simX), `${turretId} should snap to flank tether anchor`).toBeLessThan(40);
      }

      // Phase 2 (formIndex === 2) WITHOUT explicit summonerBossId/shieldTetherActive must NOT trigger fallback
      const veilcasterP2 = makeAsher({
        id: 200,
        kind: 'tidebringer-veilcaster',
        name: '执潮者 · 灰幕铸潮者',
        isBoss: true,
        formIndex: 2,
        simX: 270,
        simY: 360,
        hp: 250,
        maxHp: 420,
      });
      const farHusk = makeAsher({
        id: 202,
        kind: 'fissure-husk',
        name: '裂腔母灰',
        simX: 110,
        simY: 350,
        hp: 46,
        maxHp: 46,
      });
      const p2Aim = bot.decideAim('tactical', 'ridgebreaker', [veilcasterP2, farHusk], []);
      expect(p2Aim.aimX).toBe(270);

      // Explicit summonerBossId + shieldTetherActive: true must win over a closer unlinked fissure-husk
      const closerUnlinkedHusk = makeAsher({
        id: 2020,
        kind: 'fissure-husk',
        name: '裂腔母灰',
        simX: 210,
        simY: 500,
        hp: 46,
        maxHp: 46,
      });
      const explicitAnchor = makeAsher({
        id: 203,
        kind: 'fissure-husk',
        name: '裂腔母灰',
        simX: 430,
        simY: 350,
        summonerBossId: 200,
      });
      expect(explicitAnchor.summonerBossId).toBe(200);
      const explicitAim = bot.decideAim(
        'tactical',
        'ridgebreaker',
        [{ ...veilcasterP2, shieldTetherActive: true }, closerUnlinkedHusk, explicitAnchor],
        [],
      );
      expect(explicitAim.aimX).toBe(430);

      // Phase 2/3 summons also carry summonerBossId === boss.id in tidebringer.ts, but when
      // shieldTetherActive === false (or absent outside Phase 1), tactical must NOT treat them as tether anchors
      const p2Summon = makeAsher({
        id: 204,
        kind: 'ash-dragger',
        name: '痂灰蠕者',
        simX: 430,
        simY: 340,
        summonerBossId: 200,
      });
      const noTetherExplicitFalseAim = bot.decideAim(
        'tactical',
        'ridgebreaker',
        [{ ...veilcasterP2, shieldTetherActive: false }, p2Summon],
        [],
      );
      expect(noTetherExplicitFalseAim.aimX).toBe(270);

      const p2SummonImplicitNoTetherAim = bot.decideAim(
        'tactical',
        'ridgebreaker',
        [veilcasterP2, p2Summon],
        [],
      );
      expect(p2SummonImplicitNoTetherAim.aimX).toBe(270);
    });

    it('[C1-3] tactical drafting avoids overheat-only traps and mawbore charge-capacitor trap', () => {
      const ctx = { hp: 100, maxHp: 130, tide: 5, appliedCardIds: [] as readonly string[] };
      for (const turretId of PLAYTEST_TURRET_IDS) {
        const idxBlast = bot.selectUpgradeChoiceIndex(
          'tactical',
          turretId,
          [
            { id: 'chassis-overheat-blast', name: '熔芯泄爆', kind: 'rule_card' },
            { id: 'survival-ablative-plates', name: '剥蚀护板', kind: 'rule_card' },
          ],
          ctx,
        );
        expect(idxBlast, `${turretId} should not pick overheat-blast`).toBe(1);

        const idxPurge = bot.selectUpgradeChoiceIndex(
          'tactical',
          turretId,
          [
            { id: 'survival-emergency-purge-shield', name: '紧急泄压罩', kind: 'rule_card' },
            { id: 'tide-armor-salvage-bounty', name: '重甲赏金', kind: 'rule_card' },
          ],
          ctx,
        );
        expect(idxPurge, `${turretId} should not pick emergency-purge-shield`).toBe(1);
      }

      const mawboreIdx = bot.selectUpgradeChoiceIndex(
        'tactical',
        'mawbore',
        [
          { id: 'chassis-charge-capacitor', name: '蓄压重发', kind: 'rule_card' },
          { id: 'survival-ablative-plates', name: '剥蚀护板', kind: 'rule_card' },
        ],
        ctx,
      );
      expect(mawboreIdx).toBe(1);
    });

    it('[C1-6] cinderlob matches canonical 0.75x world speed, keeps >24 cluster search active, and tidereel preserves aim ray angle on wall clamp', () => {
      const draggerAim = bot.decideAim(
        'tactical',
        'cinderlob',
        [makeAsher({ id: 1, kind: 'ash-dragger', simX: 270, simY: 300 })],
        [],
      );
      expect(draggerAim.aimY).toBeCloseTo(317.25, 1);

      const unhitWithTetherAim = bot.decideAim(
        'tactical',
        'cinderlob',
        [makeAsher({ id: 1, kind: 'ash-dragger', simX: 270, simY: 300, hp: 100, maxHp: 100 })],
        ['ballistics-gravity-tether'],
      );
      expect(unhitWithTetherAim.aimY).toBeCloseTo(317.25, 1);

      const snaredAim = bot.decideAim(
        'tactical',
        'cinderlob',
        [makeAsher({ id: 1, kind: 'ash-dragger', simX: 270, simY: 300, hp: 70, maxHp: 100 })],
        ['ballistics-gravity-tether'],
      );
      expect(snaredAim.aimY).toBeCloseTo(312.075, 1);

      // 30 enemies: 28 isolated far apart, plus 2 tight enemies 100px apart (both within BLAST_RADIUS=70 of midpoint)
      const crowd: TelemetryAsherSnapshot[] = [];
      for (let i = 0; i < 28; i += 1) {
        crowd.push(
          makeAsher({
            id: i + 1,
            kind: 'ash-dragger',
            simX: 70 + (i % 3) * 180,
            simY: 100 + Math.floor(i / 3) * 20,
          }),
        );
      }
      // Two high-threat husk targets near y=640 separated by 100px -> midpoint (250, 658) hits both!
      crowd.push(makeAsher({ id: 101, kind: 'fissure-husk', simX: 200, simY: 640 }));
      crowd.push(makeAsher({ id: 102, kind: 'fissure-husk', simX: 300, simY: 640 }));
      const crowdAim = bot.decideAim('tactical', 'cinderlob', crowd, []);
      expect(Math.abs(crowdAim.aimX - 250)).toBeLessThanOrEqual(5);

      // tidereel near left road wall: clamped aim must remain colinear with ray from (TURRET_X, TURRET_Y)
      const wallTarget = makeAsher({ id: 1, simX: 60, simY: 500 });
      const reelAim = bot.decideAim('tactical', 'tidereel', [wallTarget], []);
      const targetAngle = Math.atan2(wallTarget.simY - 860, wallTarget.simX - 270);
      const aimAngle = Math.atan2(reelAim.aimY - 860, reelAim.aimX - 270);
      expect(Math.abs(aimAngle - targetAngle)).toBeLessThan(0.02);
    });

    it('[C3-2] computeHeapSummary suppresses garbage slope when < 5 samples or frame span < 2000', () => {
      const twoPointStress = computeHeapSummary([
        { frame: 600, usedMb: 24.81 },
        { frame: 1120, usedMb: 82.87 },
      ]);
      expect(twoPointStress.slopeMbPer1kFrames).toBeNull();
      expect(twoPointStress.peakMb).toBe(82.87);

      const validSeries = computeHeapSummary([
        { frame: 600, usedMb: 30 },
        { frame: 1200, usedMb: 31 },
        { frame: 1800, usedMb: 32 },
        { frame: 2400, usedMb: 33 },
        { frame: 3000, usedMb: 34 },
      ]);
      expect(validSeries.slopeMbPer1kFrames).toBeCloseTo(1.667, 2);
    });

    it('[C3-3] stress defaults noHitstop=true while normal defaults false', () => {
      expect(normalizeRunOptions({ mode: 'stress' }).noHitstop).toBe(true);
      expect(normalizeRunOptions({ mode: 'stress', noHitstop: false }).noHitstop).toBe(false);
      expect(normalizeRunOptions({ mode: 'normal' }).noHitstop).toBe(false);
    });

    it('[C4-1] evaluateDifficultyGate flags dumb T20 victory, dumb 0-damage T1-T9, and low-pressure T1-T10', () => {
      const makeTimeline = (upToTide: number, losses: Readonly<Record<number, number>> = {}) =>
        Array.from({ length: upToTide }, (_, idx) => {
          const tide = idx + 1;
          const hpLost = losses[tide] ?? 0;
          return {
            tide,
            startTick: idx * 1000 + 1,
            endTick: (idx + 1) * 1000,
            hpStart: 148,
            hpEnd: 148 - hpLost,
            hpLost,
            killsInTide: 30,
            overheatsInTide: 0,
            peakConcurrent: 20,
            combatFrames: 900,
            redlineFrames: 0,
            overheatedFrames: 0,
            throttleTierFrames: [0, 900, 0, 0] as const,
          };
        });

      // Blind spot A: dumb-mawbore winning T20 with -8 HP across T1-T10
      const dumbMawboreWin = makeSampleRunReport({
        policy: 'dumb',
        gameplay: {
          turretId: 'mawbore',
          policy: 'dumb',
          outcome: 'victory',
          finalTide: 20,
          finalHp: 18,
          maxHp: 154,
          tideTimeline: makeTimeline(20, { 5: 4, 10: 4 }),
        },
      });
      expect(dumbMawboreWin.difficultyGate.passed).toBe(false);
      expect(dumbMawboreWin.difficultyGate.alarms.map((a) => a.code)).toContain('dumb_cleared_t20');
      expect(dumbMawboreWin.difficultyGate.alarms.map((a) => a.code)).toContain(
        'dumb_low_pressure_t1_t10',
      );

      // Blind spot B: dumb-ashrain seed=42 taking 0 damage across T1-T9, only -32 on T10
      const dumbZeroT1T9 = makeSampleRunReport({
        policy: 'dumb',
        gameplay: {
          turretId: 'ashrain',
          policy: 'dumb',
          outcome: 'defeat',
          finalTide: 18,
          finalHp: 0,
          maxHp: 132,
          tideTimeline: makeTimeline(18, { 10: 32 }),
        },
      });
      expect(dumbZeroT1T9.difficultyGate.passed).toBe(false);
      expect(dumbZeroT1T9.difficultyGate.alarms.map((a) => a.code)).toContain(
        'dumb_zero_damage_t1_t9',
      );

      // Cross-policy sanity gate: flags tactical tying/losing to dumb AND >65% Tier-0 starvation
      const dumbCinder = makeSampleRunReport({
        policy: 'dumb',
        gameplay: { turretId: 'cinderlob', policy: 'dumb', outcome: 'defeat', finalTide: 15 },
      });
      const starvedTactical = makeSampleRunReport({
        policy: 'tactical',
        gameplay: {
          turretId: 'cinderlob',
          policy: 'tactical',
          outcome: 'defeat',
          finalTide: 15,
          combatFrames: 1000,
          throttleTierFrames: [810, 120, 50, 20],
        },
      });
      const pairEval = evaluatePolicyPairGate(dumbCinder, starvedTactical);
      expect(pairEval.passed).toBe(false);
      expect(pairEval.tacticalTier0Ratio).toBeCloseTo(0.81, 2);
      expect(pairEval.alarms.map((a) => a.code)).toContain('tactical_underperformed_dumb');
      expect(pairEval.alarms.map((a) => a.code)).toContain('bot_tier0_starvation');

      const healthyTactical = makeSampleRunReport({
        policy: 'tactical',
        gameplay: {
          turretId: 'cinderlob',
          policy: 'tactical',
          outcome: 'victory',
          finalTide: 20,
          combatFrames: 1000,
          throttleTierFrames: [280, 520, 150, 50],
        },
      });
      expect(evaluatePolicyPairGate(dumbCinder, healthyTactical).passed).toBe(true);
    });

    it('[C3-1/R25-2.2/R25-3.3/R26-2.1] readGitMetadata proves gameDirty vs qaHarnessDirty isolation in a temp git repo and ignores ambient GIT_DIR', () => {
      const repoDir = mkdtempSync(join(tmpdir(), 'ashtide-qa-gitmeta-'));
      const cleanGitEnv: NodeJS.ProcessEnv = { ...process.env };
      delete cleanGitEnv['GIT_DIR'];
      delete cleanGitEnv['GIT_WORK_TREE'];
      delete cleanGitEnv['GIT_INDEX_FILE'];
      delete cleanGitEnv['GIT_COMMON_DIR'];
      const runGit = (args: readonly string[]): void => {
        const res = spawnSync('git', args, {
          cwd: repoDir,
          env: cleanGitEnv,
          encoding: 'utf8',
          stdio: 'pipe',
          timeout: 15_000,
          windowsHide: true,
        });
        expect(res.error, `git ${args.join(' ')} error: ${res.error?.message}`).toBeUndefined();
        expect(res.status, `git ${args.join(' ')} failed: ${res.stderr}`).toBe(0);
      };

      try {
        runGit(['init']);
        runGit(['config', 'user.email', 'qa@ashtide.local']);
        runGit(['config', 'user.name', 'QA Test']);
        mkdirSync(join(repoDir, 'src'), { recursive: true });
        mkdirSync(join(repoDir, 'tools', 'playtest'), { recursive: true });
        writeFileSync(join(repoDir, 'src', 'main.ts'), 'export const v = 1;\n', 'utf8');
        writeFileSync(join(repoDir, 'index.html'), '<html></html>\n', 'utf8');
        writeFileSync(join(repoDir, 'package.json'), '{"name":"ashtide"}\n', 'utf8');
        writeFileSync(join(repoDir, 'vite.config.ts'), 'export default {};\n', 'utf8');
        writeFileSync(join(repoDir, 'tools', 'playtest', 'runner.ts'), 'export const q = 1;\n', 'utf8');
        runGit(['add', '.']);
        runGit(['-c', 'commit.gpgsign=false', 'commit', '--no-verify', '-m', 'init']);

        // [R47-B6] Tighten process.env['GIT_DIR'] / ['GIT_WORK_TREE'] mutation strictly around readGitMetadata
        const prevGitDir = process.env['GIT_DIR'];
        const prevGitWorkTree = process.env['GIT_WORK_TREE'];
        let clean: ReturnType<typeof readGitMetadata>;
        let qaOnlyDirty: ReturnType<typeof readGitMetadata>;
        let pkgDirty: ReturnType<typeof readGitMetadata>;
        try {
          // Simulate running vitest inside a git hook with ambient GIT_DIR pointing elsewhere
          process.env['GIT_DIR'] = join(repoDir, 'nonexistent-hook-git-dir');
          process.env['GIT_WORK_TREE'] = join(repoDir, 'nonexistent-hook-work-tree');

          clean = readGitMetadata(repoDir);

          // Dirtying ONLY tools/playtest/ keeps gameDirty === false while setting qaHarnessDirty & gitDirty === true
          writeFileSync(join(repoDir, 'tools', 'playtest', 'runner.ts'), 'export const q = 2;\n', 'utf8');
          qaOnlyDirty = readGitMetadata(repoDir);

          // Dirtying package.json marks gameDirty === true (R25-3.3)
          writeFileSync(join(repoDir, 'package.json'), '{"name":"ashtide","v":2}\n', 'utf8');
          pkgDirty = readGitMetadata(repoDir);
        } finally {
          if (prevGitDir === undefined) {
            delete process.env['GIT_DIR'];
          } else {
            process.env['GIT_DIR'] = prevGitDir;
          }
          if (prevGitWorkTree === undefined) {
            delete process.env['GIT_WORK_TREE'];
          } else {
            process.env['GIT_WORK_TREE'] = prevGitWorkTree;
          }
        }

        expect(clean.gitCommit).toMatch(/^[0-9a-f]{7,}$/i);
        expect(clean.gameTreeHash).toMatch(/^[0-9a-f]{7,}-[0-9a-f]{7,}-[0-9a-f]{7,}-[0-9a-f]{7,}$/i);
        expect(clean.qaHarnessTreeHash).toMatch(/^[0-9a-f]{7,}$/i);
        expect(clean.gameDirty).toBe(false);
        expect(clean.qaHarnessDirty).toBe(false);
        expect(clean.gitDirty).toBe(false);

        expect(qaOnlyDirty.gameDirty).toBe(false);
        expect(qaOnlyDirty.qaHarnessDirty).toBe(true);
        expect(qaOnlyDirty.gitDirty).toBe(true);

        expect(pkgDirty.gameDirty).toBe(true);
        expect(pkgDirty.gitDirty).toBe(true);
      } finally {
        rmSync(repoDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
      }
    }, 15_000);
  });

  describe('13. R25 Red-Team 4-Category Audit Regression Tests', () => {
    const bot = createBotPolicyRuntime(readLiveBotCardConstants());

    it('[R25-1.1] Veilcaster Phase-1 spatial fallback ignores distant non-anchor fissure-husk while snapping to flank anchors', () => {
      const veilcasterP1 = makeAsher({
        id: 300,
        kind: 'tidebringer-veilcaster',
        name: '执潮者 · 灰幕铸潮者',
        isBoss: true,
        formIndex: 1,
        simX: 270,
        simY: 360,
        hp: 420,
        maxHp: 420,
      });
      const distantHusk = makeAsher({
        id: 301,
        kind: 'fissure-husk',
        name: '裂腔母灰',
        simX: 110,
        simY: 90,
        hp: 46,
        maxHp: 46,
      });
      // Distant top-of-highway fissure-husk (|dy| = 270 > 110) must NOT pull fire off Veilcaster
      const aimNoFlank = bot.decideAim('tactical', 'ridgebreaker', [veilcasterP1, distantHusk], []);
      expect(aimNoFlank.aimX).toBe(270);
      expect(aimNoFlank.aimY).toBe(360);

      // True flank fissure-husk near Veilcaster (|dx| = 120, |dy| = 10) MUST snap
      const flankHusk = makeAsher({
        id: 302,
        kind: 'fissure-husk',
        name: '裂腔母灰',
        simX: 150,
        simY: 350,
        hp: 46,
        maxHp: 46,
      });
      const aimWithFlank = bot.decideAim(
        'tactical',
        'ridgebreaker',
        [veilcasterP1, distantHusk, flankHusk],
        [],
      );
      expect(aimWithFlank.aimX).toBe(150);
    });

    it('[R25-1.2] mid-cooldown upshift heat surcharge guard eliminates 2-tick up->down throttle thrashing on heavy cannons', () => {
      for (const turretId of ['ridgebreaker', 'cinderlob', 'mawbore'] as const) {
        const trial = runRealSimThrottleTrial({
          turretId,
          policy: 'tactical',
          totalTicks: 1_200,
        });
        expect(trial.overheatCount, `${turretId} overheated`).toBe(0);
        expect(trial.bouncePairs, `${turretId} suffered 2-tick up->down surcharge bounce thrashing`).toBe(0);
        expect(trial.redlineRatio, `${turretId} redlineRatio dropped`).toBeGreaterThanOrEqual(0.75);
      }
    });

    it('[R25-1.3] Batch 2 drafting avoids recoil-bulwark & cinderlob anti-synergies, banks manual_vent_barrier, and supports unlockAllCards', () => {
      const ctx = { hp: 100, maxHp: 130, tide: 5, appliedCardIds: [] as readonly string[] };
      // Reject survival-recoil-bulwark (-60% tide heal trap, 0.4x) over tide-blood-surge and survival-redline-adrenaline
      for (const rival of [
        { id: 'tide-blood-surge', name: '催潮赌注', kind: 'rule_card' as const },
        { id: 'survival-redline-adrenaline', name: '濒死狂振', kind: 'rule_card' as const },
      ]) {
        const idx = bot.selectUpgradeChoiceIndex(
          'tactical',
          'ashrain',
          [{ id: 'survival-recoil-bulwark', name: '静默自修', kind: 'rule_card' }, rival],
          ctx,
        );
        expect(idx, `should prefer ${rival.id} over survival-recoil-bulwark`).toBe(1);
      }

      // cinderlob prefers survival-ablative-plates over chassis-alternating-barrels & tide-narrow-choke
      expect(
        bot.selectUpgradeChoiceIndex(
          'tactical',
          'cinderlob',
          [
            { id: 'chassis-alternating-barrels', name: '交替极性膛', kind: 'rule_card' },
            { id: 'survival-ablative-plates', name: '剥蚀护板', kind: 'rule_card' },
          ],
          ctx,
        ),
      ).toBe(1);
      expect(
        bot.selectUpgradeChoiceIndex(
          'tactical',
          'cinderlob',
          [
            { id: 'tide-narrow-choke', name: '窄道扼守', kind: 'rule_card' },
            { id: 'survival-ablative-plates', name: '剥蚀护板', kind: 'rule_card' },
          ],
          { ...ctx, appliedCardIds: ['ballistics-gravity-tether'] },
        ),
      ).toBe(1);

      // Holding survival-emergency-purge-shield actively vents 56%->47% via RMB holdFire, banks >= 20 barrier HP,
      // and then returns to healthy Redline cruising instead of looping in Tier 3 (R26-1.1 / R26-2.5)
      const ventTrial = runRealSimThrottleTrial({
        turretId: 'tidereel',
        policy: 'tactical',
        cardIds: ['survival-emergency-purge-shield'],
        hpRatio: 0.7,
        totalTicks: 900,
      });
      expect(ventTrial.overheatCount).toBe(0);
      expect(ventTrial.peakVentBarrierHp).toBeGreaterThanOrEqual(20);
      expect(ventTrial.ventBarrierHp).toBeGreaterThan(0);
      expect(ventTrial.redlineRatio).toBeGreaterThanOrEqual(0.45);
      expect(ventTrial.tier3Ratio).toBeLessThanOrEqual(0.25);

      // meta-seed supports opt-in unlockAllCards (20/20) while default keeps starter pool (16/20)
      const defaultPayload = buildPlaytestMetaStoragePayload('ashrain');
      const allCardsPayload = buildPlaytestMetaStoragePayload('ashrain', { unlockAllCards: true });
      const defaultStore = createMemoryStorage();
      defaultStore.setItem(defaultPayload.primaryKey, defaultPayload.serializedEnvelope);
      const defaultLoaded = loadMetaSave(defaultStore);
      expect(defaultLoaded.data.unlockedCardIds).toEqual([...STARTER_CARD_IDS]);

      const allStore = createMemoryStorage();
      allStore.setItem(allCardsPayload.primaryKey, allCardsPayload.serializedEnvelope);
      const allLoaded = loadMetaSave(allStore);
      expect(allLoaded.data.unlockedCardIds).toHaveLength(META_CARD_UNLOCKS.length);
    });

    it('[R25-1.4] parseCliArgs supports --compare-pair and --unlock-all-cards flags', () => {
      const parsed = parseCliArgs([
        '--compare-pair',
        'D:\\tmp\\dumb.json',
        'D:\\tmp\\tactical.json',
        '--unlock-all-cards',
      ]);
      expect(parsed.comparePair).toEqual({
        dumbPath: 'D:\\tmp\\dumb.json',
        tacticalPath: 'D:\\tmp\\tactical.json',
      });
      expect(parsed.unlockAllCards).toBe(true);
    });

    it('[R25-2.1/R26-2.2] AshtideScene presentation telemetry contract matches ALL TelemetrySnapshot & TelemetryAsher fields via brace-matched extraction', () => {
      const sceneSrc = readFileSync(
        join(getProjectRoot(), 'src', 'game', 'AshtideScene.ts'),
        'utf8',
      );
      const extractInterfaceBlock = (name: string): string => {
        const start = sceneSrc.indexOf(`interface ${name}`);
        expect(start, `interface ${name} missing`).toBeGreaterThan(-1);
        const openBrace = sceneSrc.indexOf('{', start);
        expect(openBrace, `interface ${name} open brace missing`).toBeGreaterThan(start);
        let depth = 0;
        for (let i = openBrace; i < sceneSrc.length; i += 1) {
          const ch = sceneSrc[i];
          if (ch === '{') depth += 1;
          else if (ch === '}') {
            depth -= 1;
            if (depth === 0) {
              return sceneSrc.slice(start, i + 1);
            }
          }
        }
        throw new Error(`Unclosed interface ${name}`);
      };

      const telemetryBlock = extractInterfaceBlock('AshtidePresentationTelemetry');
      for (const requiredField of [
        'readonly seed: number;',
        'readonly tick: number;',
        'readonly tide: number;',
        'readonly phase:',
        'readonly hp: number;',
        'readonly maxHp: number;',
        'readonly devStartTide: number | null;',
        'readonly appliedUpgrades: readonly string[];',
        'readonly kills: number;',
        'readonly hitstopMs: number;',
        'readonly damageOverlaps: number;',
        'readonly upgradeChoices:',
        'readonly turret:',
        'readonly throttleTier: number;',
        'readonly inRedlineZone: boolean;',
        'readonly boss:',
        'readonly barVisible: boolean;',
        'readonly fullyInFrame: boolean;',
        'readonly deathFxActive: boolean;',
        'readonly meta:',
        'readonly selectedTurretId:',
        'readonly unlockedCardCount: number;',
        'readonly loadStatus:',
        'readonly settlementRollComplete: boolean;',
        'readonly climaxOutroAct?:',
        'readonly climaxOutroHoldingSettlement?:',
      ]) {
        expect(telemetryBlock, `AshtidePresentationTelemetry missing ${requiredField}`).toContain(
          requiredField,
        );
      }

      const asherBlock = extractInterfaceBlock('AshtideTelemetryAsher');
      for (const requiredAsherField of [
        'readonly id: number;',
        'readonly kind: string;',
        'readonly name: string;',
        'readonly isBoss: boolean;',
        'readonly formIndex: number;',
        'readonly simX: number;',
        'readonly simY: number;',
        'readonly radius: number;',
        'readonly hp: number;',
        'readonly maxHp: number;',
        'readonly shield: number;',
        'readonly telegraphKind:',
        'readonly invulnerable: boolean;',
        'readonly summonerBossId: number | null;',
        'readonly shieldTetherActive: boolean;',
      ]) {
        expect(asherBlock, `AshtideTelemetryAsher missing ${requiredAsherField}`).toContain(
          requiredAsherField,
        );
      }
    });
  });

  describe('14. R26 Red-Team 4-Category Audit Regression Tests', () => {
    const bot = createBotPolicyRuntime(readLiveBotCardConstants());

    it('[R26-1.1] tidereel with kill-vent + redline-adrenaline + emergency-purge-shield at low HP avoids Tier-3 vent loop AND never overheats on mid-vent breach abort', () => {
      const trial = runRealSimThrottleTrial({
        turretId: 'tidereel',
        policy: 'tactical',
        cardIds: [
          'chassis-kill-vent',
          'survival-redline-adrenaline',
          'survival-emergency-purge-shield',
        ],
        hpRatio: 0.56,
        // Advance enemy across simY >= 600 mid-vent (ticks 80..220 and 520..660) to force vent aborts
        targetY: (tick) => ((tick >= 80 && tick <= 220) || (tick >= 520 && tick <= 660) ? 620 : 340),
        totalTicks: 1_200,
      });
      expect(trial.overheatCount, 'tidereel overheated on mid-vent abort').toBe(0);
      expect(trial.tier3Ratio, 'tidereel trapped in Tier-3 vent loop').toBeLessThanOrEqual(0.25);
      expect(trial.redlineRatio, 'tidereel starved out of Redline').toBeGreaterThanOrEqual(0.45);
      expect(trial.peakVentBarrierHp, 'tidereel failed to bank vent barrier').toBeGreaterThanOrEqual(20);
      expect(trial.ventBarrierHp, 'tidereel lost all vent barrier').toBeGreaterThan(0);

      // Direct unit check: downshifting from Tier 3 at high heat with low-HP adrenaline holds fire
      // if Tier-2 shot would exceed 0.97
      const ctrl = bot.createControllerState();
      const decision = bot.decideThrottleAction(
        'tactical',
        'tidereel',
        {
          tick: 200,
          hitstopMs: 0,
          hp: 64,
          maxHp: 113,
          hasEngageable: true,
          ashers: [makeAsher({ simY: 620 })],
          turret: {
            heat: 80,
            maxHeat: 100,
            overheated: false,
            throttleTier: 3,
            inRedlineZone: true,
          },
        },
        ctrl,
        ['chassis-kill-vent', 'survival-redline-adrenaline', 'survival-emergency-purge-shield'],
      );
      expect(decision.action).toBe('down');
      expect(decision.holdFire).toBe(true);
    });

    it('[R26-1.2] tactical-v2 focus-fires Boss during ranged_barrage / lunge_surge charge_interrupt telegraph across all 6 turrets', () => {
      const spitter = makeAsher({
        id: 501,
        kind: 'ember-spitter',
        name: '烬喉远吐',
        simX: 110,
        simY: 325,
        hp: 40,
        maxHp: 40,
      });
      const dragger = makeAsher({
        id: 502,
        kind: 'ash-dragger',
        name: '灰潮蠕者',
        simX: 430,
        simY: 510,
        hp: 40,
        maxHp: 40,
      });

      for (const telegraphKind of ['ranged_barrage', 'lunge_surge'] as const) {
        const boss = makeAsher({
          id: 500,
          kind: telegraphKind === 'ranged_barrage' ? 'tidebringer-veilcaster' : 'tidebringer-ironspine',
          name: telegraphKind === 'ranged_barrage' ? '执潮者 · 灰幕铸潮者' : '执潮者 · 铁脊重碾',
          isBoss: true,
          formIndex: 2,
          simX: 270,
          simY: 360,
          hp: 600,
          maxHp: 900,
          shield: 120,
          telegraphKind,
          shieldTetherActive: false,
        });

        for (const turretId of PLAYTEST_TURRET_IDS) {
          const aim = bot.decideAim('tactical', turretId, [boss, spitter, dragger], []);
          expect(aim.hasEngageable).toBe(true);
          expect(aim.holdFire).toBe(false);
          expect(
            Math.abs(aim.aimX - boss.simX),
            `${turretId} failed to snap onto ${telegraphKind} Boss (aimX=${aim.aimX})`,
          ).toBeLessThanOrEqual(8);
        }
      }
    });

    it('[R26-3.3] evaluatePolicyPairGate rejects swapped policies, mismatched turret/seed/gameTreeHash, and records frame-stamped heapTimeline', () => {
      const dumb = makeSampleRunReport({
        policy: 'dumb',
        gameplay: { turretId: 'ashrain', policy: 'dumb', outcome: 'defeat', finalTide: 14 },
      });
      const tact = makeSampleRunReport({
        policy: 'tactical',
        gameplay: { turretId: 'ashrain', policy: 'tactical', outcome: 'victory', finalTide: 20 },
      });

      // Swapped arguments (tactical passed as dumb, dumb as tactical) MUST fail
      const swapped = evaluatePolicyPairGate(tact, dumb);
      expect(swapped.passed).toBe(false);
      expect(swapped.alarms.map((a) => a.code)).toContain('pair_provenance_mismatch');

      // Mismatched turretId MUST fail
      const diffTurret = makeSampleRunReport({
        policy: 'tactical',
        gameplay: { turretId: 'mawbore', policy: 'tactical', outcome: 'victory', finalTide: 20 },
      });
      expect(evaluatePolicyPairGate(dumb, diffTurret).passed).toBe(false);

      // Mismatched seed MUST fail
      const diffSeed = makeSampleRunReport({
        policy: 'tactical',
        gameplay: {
          turretId: 'ashrain',
          policy: 'tactical',
          requestedSeed: 999999,
          seed: 999999,
          outcome: 'victory',
          finalTide: 20,
        },
      });
      expect(evaluatePolicyPairGate(dumb, diffSeed).passed).toBe(false);

      // Mismatched gameTreeHash MUST fail
      const diffHash = makeSampleRunReport({
        policy: 'tactical',
        environment: { gameTreeHash: 'deadbeef1234-87654321' },
        gameplay: { turretId: 'ashrain', policy: 'tactical', outcome: 'victory', finalTide: 20 },
      });
      expect(evaluatePolicyPairGate(dumb, diffHash).passed).toBe(false);

      // Mismatched card pool (unlockAllCards / unlockedCardCount) MUST fail BOTH pair gate and compareDeterminism
      const unlockedTact = makeSampleRunReport({
        policy: 'tactical',
        environment: { unlockAllCards: true },
        gameplay: {
          turretId: 'ashrain',
          policy: 'tactical',
          unlockedCardCount: 20,
          outcome: 'victory',
          finalTide: 20,
        },
      });
      expect(evaluatePolicyPairGate(dumb, unlockedTact).passed).toBe(false);
      const detFields = compareDeterminism(tact, unlockedTact).map((m) => m.field);
      expect(detFields).toContain('unlockAllCards');
      expect(detFields).toContain('unlockedCardCount');
    });

    it('[R26-4.1] evaluateDifficultyGate flags dumb T16+ clearance & trivial <=5% T1-T9 loss, and evaluatePolicyPairGate flags tactical overheats', () => {
      const makeTimeline = (upToTide: number, losses: Readonly<Record<number, number>> = {}) =>
        Array.from({ length: upToTide }, (_, idx) => {
          const tide = idx + 1;
          const hpLost = losses[tide] ?? 0;
          return {
            tide,
            startTick: idx * 1000 + 1,
            endTick: (idx + 1) * 1000,
            hpStart: 126,
            hpEnd: 126 - hpLost,
            hpLost,
            killsInTide: 30,
            overheatsInTide: 0,
            peakConcurrent: 20,
            combatFrames: 900,
            redlineFrames: 0,
            overheatedFrames: 0,
            throttleTierFrames: [0, 900, 0, 0] as const,
          };
        });

      // Dumb clearing T15 Boss (reaching T19 defeat with 97 overheats and 4 HP lost on T9)
      const dumbClearedT15 = makeSampleRunReport({
        policy: 'dumb',
        gameplay: {
          turretId: 'mawbore',
          policy: 'dumb',
          outcome: 'defeat',
          finalTide: 19,
          finalHp: 0,
          maxHp: 126,
          overheatCount: 97,
          tideTimeline: makeTimeline(19, { 9: 4, 10: 25 }),
        },
      });
      expect(dumbClearedT15.difficultyGate.passed).toBe(false);
      expect(dumbClearedT15.difficultyGate.alarms.map((a) => a.code)).toContain('dumb_cleared_t15');
      expect(dumbClearedT15.difficultyGate.alarms.map((a) => a.code)).toContain(
        'dumb_low_pressure_t1_t9',
      );

      // Tactical overheating 3 times MUST fire bot_tactical_overheated in pair gate
      const dumbTidereel = makeSampleRunReport({
        policy: 'dumb',
        gameplay: { turretId: 'tidereel', policy: 'dumb', outcome: 'defeat', finalTide: 10 },
      });
      const overheatedTactical = makeSampleRunReport({
        policy: 'tactical',
        gameplay: {
          turretId: 'tidereel',
          policy: 'tactical',
          outcome: 'defeat',
          finalTide: 19,
          overheatCount: 3,
          combatFrames: 1000,
          throttleTierFrames: [200, 500, 100, 200],
        },
      });
      const pair = evaluatePolicyPairGate(dumbTidereel, overheatedTactical);
      expect(pair.passed).toBe(false);
      expect(pair.alarms.map((a) => a.code)).toContain('bot_tactical_overheated');
    });
  });

  describe('15. Content-Expansion Coverage Guards (tide-cards / tide-ashlings / tide-sys) & Boot Diagnostics', () => {
    const bot = createBotPolicyRuntime(readLiveBotCardConstants());

    it('[EXP-1] bot-policy explicitly covers every canonical UpgradeCard, FieldTuning, Ashling speed, and Turret base heat', () => {
      const botSrc = readFileSync(
        join(getProjectRoot(), 'tools', 'playtest', 'bot-policy.ts'),
        'utf8',
      );

      // Every canonical UpgradeCard (including future tide-cards additions) must have explicit scoring
      const canonicalCardIds = ALL_UPGRADE_CARDS.map((c) => c.id);
      for (const cardId of canonicalCardIds) {
        expect(bot.KNOWN_RULE_CARD_IDS, `bot KNOWN_RULE_CARD_IDS missing ${cardId}`).toContain(
          cardId,
        );
        expect(botSrc, `bot-policy.ts scoreUpgradeChoice missing case '${cardId}'`).toContain(
          `case '${cardId}':`,
        );
      }

      // [R40-5] Verify bot-policy behavioral/structural SSOT parity against live src/data
      // (freeing unused cross-team literals and redundant SSOT-injected locks so @tide-sys/@tide-cards can rebalance cleanly)
      const baseAshrainHeat = bot.computeEffectiveHeatPerShot('ashrain', [], 116, 116, 0, 0.5);
      const redlineGov = EXPANSION_CARD_BY_ID['chassis-redline-governor']?.ruleHook.effects.find(
        (e) => e.kind === 'redline_governor_valve',
      );
      expect(redlineGov?.kind).toBe('redline_governor_valve');
      if (redlineGov?.kind === 'redline_governor_valve') {
        expect(redlineGov.forcedOverheatRatio).toBeGreaterThan(0.7);
        expect(redlineGov.forcedOverheatRatio).toBeLessThanOrEqual(0.95);
        expect(redlineGov.redlineHeatMultiplier).toBeGreaterThan(0);
        expect(redlineGov.redlineHeatMultiplier).toBeLessThan(1);
        const redlineHeat = bot.computeEffectiveHeatPerShot(
          'ashrain',
          ['chassis-redline-governor'],
          116,
          116,
          0,
          0.75,
        );
        expect(redlineHeat).toBeCloseTo(baseAshrainHeat * redlineGov.redlineHeatMultiplier, 4);
        const govCeil = bot.computeSafeCeiling(
          'ashrain',
          1,
          100,
          ['chassis-redline-governor'],
          116,
          116,
          false,
          0,
          0,
          0.75,
        );
        expect(govCeil + redlineHeat / 100).toBeLessThan(redlineGov.forcedOverheatRatio);
      }

      const gearshift = EXPANSION_CARD_BY_ID['chassis-gearshift-surge']?.ruleHook.effects.find(
        (e) => e.kind === 'throttle_gearshift_surge',
      );
      expect(gearshift?.kind).toBe('throttle_gearshift_surge');
      if (gearshift?.kind === 'throttle_gearshift_surge') {
        expect(gearshift.surgeHeatMultiplier).toBeGreaterThan(0);
        expect(gearshift.surgeHeatMultiplier).toBeLessThan(1);
        expect(gearshift.staleTierHeatMultiplier).toBeGreaterThan(1);
        expect(
          bot.computeEffectiveHeatPerShot('ashrain', ['chassis-gearshift-surge'], 116, 116, 0, 0.5),
        ).toBeCloseTo(baseAshrainHeat * gearshift.staleTierHeatMultiplier, 4);
        const gsCtrl = bot.createControllerState();
        gsCtrl.lastObservedTier = 1;
        gsCtrl.lastHeatRatio = 0.5;
        const gsDec = bot.decideThrottleAction(
          'tactical',
          'ridgebreaker',
          {
            tick: 100,
            tide: 10,
            hitstopMs: 0,
            hp: 114,
            maxHp: 114,
            hasEngageable: true,
            ashers: [makeAsher({ id: 6001, kind: 'slag-carapace', simX: 270, simY: 320 })],
            turret: { heat: 50, maxHeat: 100, overheated: false, throttleTier: 2, inRedlineZone: false },
          },
          gsCtrl,
          ['chassis-gearshift-surge'],
        );
        expect(gsDec.safeCeiling).toBeCloseTo(
          bot.computeSafeCeiling(
            'ridgebreaker',
            2,
            100,
            ['chassis-gearshift-surge'],
            114,
            114,
            false,
            0,
            0,
            0.5,
            gearshift.surgeHeatMultiplier,
          ),
          4,
        );
        expect(gsCtrl.gearshiftCooldownUntilTick).toBe(100 + Math.round(gearshift.triggerCooldownSec * 60));
      }

      const quench = EXPANSION_CARD_BY_ID['chassis-quench-discharge']?.ruleHook.effects.find(
        (e) => e.kind === 'quench_discharge_cone',
      );
      expect(quench?.kind).toBe('quench_discharge_cone');
      if (quench?.kind === 'quench_discharge_cone') {
        expect(quench.minHeatRatio).toBeGreaterThan(0);
        expect(quench.minHeatRatio).toBeLessThan(1);
        const qCtrl = bot.createControllerState();
        qCtrl.lastObservedTier = 1;
        qCtrl.lastHeatRatio = quench.minHeatRatio;
        bot.decideThrottleAction(
          'tactical',
          'ashrain',
          {
            tick: 200,
            tide: 10,
            hitstopMs: 0,
            hp: 116,
            maxHp: 116,
            hasEngageable: true,
            ashers: [makeAsher({ id: 6002, kind: 'ash-dragger', simX: 270, simY: 320 })],
            turret: {
              heat: quench.minHeatRatio * 100,
              maxHeat: 100,
              overheated: false,
              throttleTier: 0,
              inRedlineZone: false,
            },
          },
          qCtrl,
          ['chassis-quench-discharge'],
        );
        expect(qCtrl.quenchCooldownUntilTick).toBe(200 + Math.round(quench.cooldownSec * 60));
      }

      const shackle = EXPANSION_CARD_BY_ID['ballistics-pain-shackle']?.ruleHook.effects.find(
        (e) => e.kind === 'pain_shackle_link',
      );
      expect(shackle?.kind).toBe('pain_shackle_link');
      if (shackle?.kind === 'pain_shackle_link') {
        expect(
          bot.computeEffectiveHeatPerShot('ashrain', ['ballistics-pain-shackle'], 116, 116, 0, 0.5),
        ).toBeCloseTo(baseAshrainHeat * shackle.activeHeatMultiplier, 4);
      }

      const shoulder = EXPANSION_CARD_BY_ID['chassis-shoulder-autocannon']?.ruleHook.effects.find(
        (e) => e.kind === 'shoulder_autocannon_pair',
      );
      expect(shoulder?.kind).toBe('shoulder_autocannon_pair');
      if (shoulder?.kind === 'shoulder_autocannon_pair') {
        expect(
          bot.computeEffectiveHeatPerShot('ashrain', ['chassis-shoulder-autocannon'], 116, 116, 0, 0.5),
        ).toBeCloseTo(baseAshrainHeat * shoulder.mainTurretHeatMultiplier, 4);
        expect(shoulder.mainTurretFireRateMultiplier).toBeGreaterThan(0);
        expect(shoulder.mainTurretFireRateMultiplier).toBeLessThanOrEqual(1);
      }

      const overheatBlast = UPGRADE_CARDS.find(
        (c) => c.id === 'chassis-overheat-blast',
      )?.ruleHook.effects.find((e) => e.kind === 'overheat_blast');
      expect(overheatBlast?.kind).toBe('overheat_blast');
      if (overheatBlast?.kind === 'overheat_blast') {
        expect(
          bot.computeEffectiveHeatPerShot('ashrain', ['chassis-overheat-blast'], 116, 116, 0, 0.5),
        ).toBeCloseTo(baseAshrainHeat * (overheatBlast.heatPerShotMultiplier ?? 1), 4);
      }

      const trifurcate = UPGRADE_CARDS.find(
        (c) => c.id === 'ballistics-trifurcate-prism',
      )?.ruleHook.effects.find((e) => e.kind === 'split_projectile');
      expect(trifurcate?.kind).toBe('split_projectile');
      if (trifurcate?.kind === 'split_projectile') {
        expect(trifurcate.countMultiplier).toBeGreaterThanOrEqual(3);
        expect(trifurcate.spreadAddDeg).toBeGreaterThan(0);
        expect(trifurcate.spreadAddDeg).toBeLessThanOrEqual(45);
        expect(trifurcate.pierceDelta).toBeLessThanOrEqual(0);
        expect(bot.CARD_CONSTANTS.trifurcateDamageMult).toBeCloseTo(trifurcate.damageMultiplier, 6);
      }

      const coldBore = UPGRADE_CARDS.find(
        (c) => c.id === 'chassis-cold-bore-chamber',
      )?.ruleHook.effects.find((e) => e.kind === 'cold_bore_burst');
      expect(coldBore?.kind).toBe('cold_bore_burst');
      if (coldBore?.kind === 'cold_bore_burst') {
        expect(coldBore.coldThreshold).toBeGreaterThan(0);
        expect(coldBore.coldThreshold).toBeLessThan(coldBore.hotThreshold);
        expect(coldBore.coldDamageMultiplier).toBeGreaterThan(1);
        expect(coldBore.hotDamageMultiplier).toBeGreaterThan(0);
        expect(coldBore.hotDamageMultiplier).toBeLessThan(1);
        expect(coldBore.passiveCoolMultiplier).toBeGreaterThan(0);
        expect(coldBore.passiveCoolMultiplier).toBeLessThanOrEqual(1);
        const cbCtrl = bot.createControllerState();
        cbCtrl.lastObservedTier = 1;
        const hotDec = bot.decideThrottleAction(
          'tactical',
          'ashrain',
          {
            tick: 150,
            tide: 5,
            hitstopMs: 0,
            hp: 116,
            maxHp: 116,
            hasEngageable: true,
            ashers: [makeAsher({ id: 6003, kind: 'ash-dragger', simX: 270, simY: 320 })],
            turret: {
              heat: coldBore.coldThreshold + 1,
              maxHeat: 100,
              overheated: false,
              throttleTier: 1,
              inRedlineZone: false,
            },
          },
          cbCtrl,
          ['chassis-cold-bore-chamber'],
        );
        expect(hotDec.holdFire).toBe(true);
      }

      const bloodSurge = UPGRADE_CARDS.find(
        (c) => c.id === 'tide-blood-surge',
      )?.ruleHook.effects.find((e) => e.kind === 'tide_rush_wager');
      expect(bloodSurge?.kind).toBe('tide_rush_wager');
      if (bloodSurge?.kind === 'tide_rush_wager') {
        const bloodDragger = makeAsher({ kind: 'ash-dragger', simY: 200 });
        expect(bot.estimateAsherWorldSpeed(bloodDragger, ['tide-blood-surge'])).toBeCloseTo(
          bot.estimateAsherWorldSpeed(bloodDragger, []) * bloodSurge.enemySpeedMultiplier,
          4,
        );
      }

      const scorchHexerDef = EXPANSION_ASHLING_BY_ID['scorch-hexer'];
      expect(scorchHexerDef).toBeDefined();
      if (scorchHexerDef) {
        const hexerHeat = scorchHexerDef.turretHeatOnHit ?? 0;
        const hexerStopY = 820 - (scorchHexerDef.attackRange ?? 0) * ROAD_TO_WORLD_SCALE;
        expect(hexerHeat).toBeGreaterThan(0);
        expect(scorchHexerDef.attackRange ?? 0).toBeGreaterThan(0);
        expect(
          bot.estimateAsherWorldSpeed(makeAsher({ kind: 'scorch-hexer', simY: hexerStopY }), []),
        ).toBe(0);
        const noHexerDec = bot.decideThrottleAction(
          'tactical',
          'ashrain',
          {
            tick: 120,
            tide: 8,
            hitstopMs: 0,
            hp: 116,
            maxHp: 116,
            hasEngageable: true,
            ashers: [makeAsher({ id: 6004, kind: 'ash-dragger', simX: 270, simY: 320 })],
            turret: { heat: 50, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: false },
          },
          bot.createControllerState(),
          [],
        );
        const withHexerDec = bot.decideThrottleAction(
          'tactical',
          'ashrain',
          {
            tick: 120,
            tide: 8,
            hitstopMs: 0,
            hp: 116,
            maxHp: 116,
            hasEngageable: true,
            ashers: [makeAsher({ id: 6005, kind: 'scorch-hexer', simX: 270, simY: hexerStopY })],
            turret: { heat: 50, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: false },
          },
          bot.createControllerState(),
          [],
        );
        expect(noHexerDec.safeCeiling - withHexerDec.safeCeiling).toBeGreaterThanOrEqual(
          hexerHeat / 100,
        );
      }
      expect(TURRET_BY_ID.ridgebreaker.stats.pierce).toBeGreaterThanOrEqual(4);
      expect(TURRET_BY_ID.ashlance.stats.pierce).toBeGreaterThanOrEqual(4);

      // Every canonical FieldTuning must have explicit scoring
      const canonicalTuningIds = FIELD_TUNINGS.map((t) => t.id);
      for (const tuningId of canonicalTuningIds) {
        expect(bot.KNOWN_TUNING_IDS, `bot KNOWN_TUNING_IDS missing ${tuningId}`).toContain(
          tuningId,
        );
        expect(botSrc, `bot-policy.ts scoreUpgradeChoice missing case '${tuningId}'`).toContain(
          `case '${tuningId}':`,
        );
      }

      // Every canonical & expansion Ashling (including tide-ashlings additions) must match canonical world speed (speed * 0.75)
      for (const ashling of [...ASHLINGS, ...EXPANSION_ASHLINGS]) {
        expect(bot.KNOWN_ASHLING_IDS, `bot KNOWN_ASHLING_IDS missing ${ashling.id}`).toContain(
          ashling.id,
        );
        expect(
          botSrc,
          `bot-policy.ts estimateAsherWorldSpeed missing case '${ashling.id}'`,
        ).toContain(`case '${ashling.id}':`);
        const estimated = bot.estimateAsherWorldSpeed(
          makeAsher({
            kind: ashling.id,
            isBoss: false,
            simY: 120,
            hp: ashling.hp,
            maxHp: ashling.hp,
          }),
          [],
        );
        expect(
          estimated,
          `bot world speed drift for ${ashling.id} (expected ${ashling.speed * ROAD_TO_WORLD_SCALE})`,
        ).toBeCloseTo(ashling.speed * ROAD_TO_WORLD_SCALE, 4);
      }

      // Every canonical Turret's base heatPerShot, fireRate & coolPerSec must stay explicitly registered and synced with src/data/turrets.ts
      for (const turret of TURRETS) {
        expect(
          Object.prototype.hasOwnProperty.call(bot.BASE_HEAT_PER_SHOT, turret.id),
          `bot BASE_HEAT_PER_SHOT missing explicit key ${turret.id}`,
        ).toBe(true);
        expect(
          Object.prototype.hasOwnProperty.call(bot.BASE_FIRE_RATE, turret.id),
          `bot BASE_FIRE_RATE missing explicit key ${turret.id}`,
        ).toBe(true);
        expect(
          Object.prototype.hasOwnProperty.call(bot.BASE_COOL_RATE, turret.id),
          `bot BASE_COOL_RATE missing explicit key ${turret.id}`,
        ).toBe(true);
        expect(bot.BASE_HEAT_PER_SHOT[turret.id], `BASE_HEAT_PER_SHOT drift for ${turret.id}`).toBeCloseTo(
          turret.stats.heatPerShot,
          4,
        );
        expect(bot.BASE_FIRE_RATE[turret.id], `BASE_FIRE_RATE drift for ${turret.id}`).toBeCloseTo(
          turret.stats.fireRate,
          4,
        );
        expect(bot.BASE_COOL_RATE[turret.id], `BASE_COOL_RATE drift for ${turret.id}`).toBeCloseTo(
          turret.stats.coolPerSec,
          4,
        );
        const botHeat = bot.computeEffectiveHeatPerShot(
          turret.id,
          [],
          turret.hull.maxHp,
          turret.hull.maxHp,
        );
        expect(botHeat, `bot effective base heat drift for ${turret.id}`).toBeCloseTo(
          turret.stats.heatPerShot,
          4,
        );
      }

      // Throttle tier multipliers must match canonical THROTTLE_TIERS
      for (let tierIdx = 0; tierIdx < THROTTLE_TIERS.length; tierIdx += 1) {
        const tierDef = THROTTLE_TIERS[tierIdx]!;
        expect(bot.TIER_HEAT_MULT[tierIdx]).toBeCloseTo(tierDef.heatPerShotMult, 4);
        expect(bot.TIER_RATE_MULT[tierIdx]).toBeCloseTo(tierDef.fireRateMult, 4);
      }

      // [R29-D2-1] Live SSOT parity for TIDEBRINGERS (Ashencrown 3 Laws + heavy/light heat_flare),
      // slag-aegis shieldBlocksPierce, and emergency-purge-shield maxGrantsPerTide
      const ashencrown = TIDEBRINGER_BY_ID['tidebringer-ashencrown'];
      const p1Law = ashencrown.phases[0].ruleOverride;
      const p2Law = ashencrown.phases[1].ruleOverride;
      const p3Law = ashencrown.phases[2].ruleOverride;
      expect(p1Law?.kind).toBe('thermal_suppression');
      expect(p2Law?.kind).toBe('swarm_tempo_surge');
      expect(p3Law?.kind).toBe('redline_brinkmanship');
      if (p2Law?.kind === 'swarm_tempo_surge') {
        const dragger = makeAsher({ kind: 'ash-dragger', simY: 200 });
        const baseSpeed = bot.estimateAsherWorldSpeed(dragger, []);
        expect(bot.estimateAsherWorldSpeed(dragger, [], 2)).toBeCloseTo(
          baseSpeed * p2Law.enemySpeedMultiplier,
          4,
        );
      }
      if (p3Law?.kind === 'redline_brinkmanship') {
        const baseHeat = bot.computeEffectiveHeatPerShot('cinderlob', [], 120, 120, 0);
        expect(bot.computeEffectiveHeatPerShot('cinderlob', [], 120, 120, 3)).toBeCloseTo(
          baseHeat * p3Law.heatPerShotMultiplier,
          4,
        );
      }
      let maxHeavyFlareRatio = 0;
      for (const tb of TIDEBRINGERS) {
        for (const phase of tb.phases) {
          if (phase.pressure?.kind === 'heat_flare') {
            const ratio = phase.pressure.turretHeatAdd / 100;
            if (tb.id === 'tidebringer-ashencrown') {
              const noFlare = bot.computeSafeCeiling('ashrain', 1, 100, [], 116, 116, false, 1);
              const withFlare = bot.computeSafeCeiling('ashrain', 1, 100, [], 116, 116, true, 1);
              expect(noFlare - withFlare).toBeGreaterThanOrEqual(ratio + 0.015);
            } else if (ratio > maxHeavyFlareRatio) {
              maxHeavyFlareRatio = ratio;
            }
          }
        }
      }
      const noHeavyFlare = bot.computeSafeCeiling('ashrain', 1, 100, [], 116, 116, false, 0);
      const withHeavyFlare = bot.computeSafeCeiling('ashrain', 1, 100, [], 116, 116, true, 0);
      expect(noHeavyFlare - withHeavyFlare).toBeGreaterThanOrEqual(maxHeavyFlareRatio + 0.015);
      const slagAegisDef = EXPANSION_ASHLING_BY_ID['slag-aegis'];
      expect(slagAegisDef?.shieldBlocksPierce).toBe(true);
      const purgeCard = UPGRADE_CARDS.find((c) => c.id === 'survival-emergency-purge-shield');
      const ventEffect = purgeCard?.ruleHook.effects.find((e) => e.kind === 'manual_vent_barrier');
      expect(ventEffect?.kind).toBe('manual_vent_barrier');
      if (ventEffect?.kind === 'manual_vent_barrier') {
        expect(ventEffect.minPeakHeat).toBeGreaterThan(ventEffect.coolTargetHeat);
        expect(ventEffect.maxBarrier).toBeGreaterThan(0);
        expect(ventEffect.maxGrantsPerTide).toBeGreaterThanOrEqual(1);
        const ventCtrl = bot.createControllerState();
        ventCtrl.lastObservedTier = 1;
        ventCtrl.lastHeatRatio = (ventEffect.minPeakHeat - 3.3) / 100;
        ventCtrl.lastShotTick = 80;
        ventCtrl.lastShotTier = 1;
        bot.decideThrottleAction(
          'tactical',
          'ashrain',
          {
            tick: 100,
            tide: 8,
            hitstopMs: 0,
            hp: 80,
            maxHp: 116,
            hasEngageable: true,
            ashers: [makeAsher({ id: 6006, kind: 'ash-dragger', simX: 270, simY: 300 })],
            turret: {
              heat: ventEffect.minPeakHeat,
              maxHeat: 100,
              overheated: false,
              throttleTier: 1,
              inRedlineZone: false,
            },
          },
          ventCtrl,
          ['survival-emergency-purge-shield'],
        );
        expect(ventCtrl.ventBarrierArmed).toBe(true);
      }
    });

    it('[EXP-2] formatBootTimeoutMessage reports href, readyState, console errors, and Network.loadingFailed diagnostics', () => {
      const msg = formatBootTimeoutMessage(
        30_000,
        {
          hasTelemetry: false,
          frames: 0,
          href: 'http://127.0.0.1:16786/?seed=42',
          readyState: 'loading',
        },
        2,
        [
          {
            url: 'http://127.0.0.1:16786/src/main.ts',
            errorText: 'net::ERR_CONNECTION_REFUSED',
            type: 'Script',
          },
        ],
      );
      expect(msg).toContain('30000ms');
      expect(msg).toContain('hasTelemetry=false');
      expect(msg).toContain('frames=0');
      expect(msg).toContain('readyState=loading');
      expect(msg).toContain('href=http://127.0.0.1:16786/?seed=42');
      expect(msg).toContain('errors=2');
      expect(msg).toContain('net::ERR_CONNECTION_REFUSED');
    });

    it('[EXP-3] CLI, normalizeRunOptions, buildPlaytestUrl, and validateRunReport support --start-tide=<2..20> and reject invalid/stress combinations', () => {
      expect(parseCliArgs(['--start-tide=15']).startTide).toBe(15);
      expect(parseCliArgs(['--start-tide', '6']).startTide).toBe(6);
      expect(parseCliArgs([]).startTide).toBeUndefined();

      expect(() => parseCliArgs(['--start-tide=1'])).toThrow(/--start-tide/);
      expect(() => parseCliArgs(['--start-tide=21'])).toThrow(/--start-tide/);
      expect(() => parseCliArgs(['--mode=stress', '--start-tide=15'])).toThrow(/--start-tide/);

      expect(normalizeRunOptions({ mode: 'normal', startTide: 13 }).startTide).toBe(13);
      expect(normalizeRunOptions({ mode: 'normal' }).startTide).toBeNull();
      expect(() => normalizeRunOptions({ mode: 'stress', startTide: 13 })).toThrow(/startTide/);
      expect(() => normalizeRunOptions({ mode: 'normal', startTide: 1 })).toThrow(/startTide/);
      expect(() => normalizeRunOptions({ mode: 'normal', startTide: 21 })).toThrow(/startTide/);

      expect(buildPlaytestUrl('http://127.0.0.1:16786', 'normal', 42, false, 15)).toBe(
        'http://127.0.0.1:16786/?seed=42&tide=15',
      );
      expect(buildPlaytestUrl('http://127.0.0.1:16786', 'normal', 42, false, null)).toBe(
        'http://127.0.0.1:16786/?seed=42',
      );

      const badJumpReport = makeSampleRunReport({
        environment: { startTide: 15 },
        gameplay: { requestedStartTide: 15, startTide: null },
      });
      const badVal = validateRunReport('JumpMismatch', badJumpReport);
      expect(badVal.ok).toBe(false);
      expect(badVal.errors.join('\n')).toContain('Start tide mismatch');

      // Reverse mismatch (full run requested, telemetry reported dev jump-start) MUST also fail
      const reverseJumpReport = makeSampleRunReport({
        environment: { startTide: null },
        gameplay: { requestedStartTide: null, startTide: 15 },
      });
      const revVal = validateRunReport('ReverseJumpMismatch', reverseJumpReport);
      expect(revVal.ok).toBe(false);
      expect(revVal.errors.join('\n')).toContain('Start tide mismatch');

      const goodJumpReport = makeSampleRunReport({
        environment: { startTide: 15 },
        gameplay: { requestedStartTide: 15, startTide: 15 },
      });
      expect(validateRunReport('JumpOk', goodJumpReport).ok).toBe(true);
    });

    it('[EXP-5] evaluateDifficultyGate skips jump-start runs, evaluatePolicyPairGate rejects startTide mismatches, and compareDeterminism checks coverage maps', () => {
      const jumpTactDefeat = makeSampleRunReport({
        policy: 'tactical',
        environment: { startTide: 6 },
        gameplay: {
          policy: 'tactical',
          requestedStartTide: 6,
          startTide: 6,
          outcome: 'defeat',
          finalTide: 6,
        },
      });
      expect(jumpTactDefeat.difficultyGate.evaluated).toBe(false);
      expect(jumpTactDefeat.difficultyGate.passed).toBe(true);
      expect(jumpTactDefeat.difficultyGate.alarms).toEqual([]);

      const jumpDumbVictory = makeSampleRunReport({
        policy: 'dumb',
        environment: { startTide: 15 },
        gameplay: {
          policy: 'dumb',
          requestedStartTide: 15,
          startTide: 15,
          outcome: 'victory',
          finalTide: 20,
        },
      });
      expect(jumpDumbVictory.difficultyGate.evaluated).toBe(false);
      expect(jumpDumbVictory.difficultyGate.passed).toBe(true);

      const fullDumb = makeSampleRunReport({
        policy: 'dumb',
        environment: { startTide: null },
        gameplay: {
          policy: 'dumb',
          requestedStartTide: null,
          startTide: null,
          outcome: 'defeat',
          finalTide: 12,
        },
      });
      const jumpTact = makeSampleRunReport({
        policy: 'tactical',
        environment: { startTide: 15 },
        gameplay: {
          policy: 'tactical',
          requestedStartTide: 15,
          startTide: 15,
          outcome: 'victory',
          finalTide: 20,
        },
      });
      const pairEval = evaluatePolicyPairGate(fullDumb, jumpTact);
      expect(pairEval.passed).toBe(false);
      expect(pairEval.alarms.map((a) => a.code)).toContain('pair_provenance_mismatch');

      // Failed jump-start (requestedStartTide=15, reported startTide=null) MUST NOT be masked by requestedStartTide
      const validJumpDumb = makeSampleRunReport({
        policy: 'dumb',
        environment: { startTide: 15 },
        gameplay: {
          policy: 'dumb',
          requestedStartTide: 15,
          startTide: 15,
          outcome: 'defeat',
          finalTide: 17,
        },
      });
      const failedJumpTact = makeSampleRunReport({
        policy: 'tactical',
        environment: { startTide: 15 },
        gameplay: {
          policy: 'tactical',
          requestedStartTide: 15,
          startTide: null,
          outcome: 'victory',
          finalTide: 20,
        },
      });
      const maskedEval = evaluatePolicyPairGate(validJumpDumb, failedJumpTact);
      expect(maskedEval.passed).toBe(false);
      expect(maskedEval.alarms.map((a) => a.code)).toContain('pair_provenance_mismatch');

      const baseA = makeSampleRunReport({
        gameplay: {
          seenAshlingKinds: { 'ash-dragger': 10, 'slag-aegis': 2 },
          offeredCardIds: { 'ballistics-ricochet-edge': 1 },
          unrecognizedAshlingKinds: ['slag-aegis'],
          unrecognizedOfferedCardIds: [],
        },
      });
      const baseB = makeSampleRunReport({
        gameplay: {
          seenAshlingKinds: { 'ash-dragger': 10, 'slag-aegis': 3, toString: 1 },
          offeredCardIds: { 'ballistics-ricochet-edge': 1, 'exp-new': 1 },
          unrecognizedAshlingKinds: ['slag-aegis', 'kiln-ram'],
          unrecognizedOfferedCardIds: ['exp-new'],
        },
      });
      const mismatches = compareDeterminism(baseA, baseB);
      const mismatchFields = mismatches.map((m) => m.field);
      expect(mismatchFields).toContain('seenAshlingKinds.slag-aegis');
      expect(mismatchFields).toContain('offeredCardIds.exp-new');
      expect(mismatchFields).toContain('unrecognizedAshlingKinds');
      expect(mismatchFields).toContain('unrecognizedOfferedCardIds');
      // Prototype key 'toString' absent from baseA MUST report run1=null (never Object.prototype.toString)
      const toStringMismatch = mismatches.find((m) => m.field === 'seenAshlingKinds.toString');
      expect(toStringMismatch).toEqual({
        field: 'seenAshlingKinds.toString',
        run1: null,
        run2: 1,
      });
    });
  });

  describe('16. R28 4-Category Red-Team Audit Regression Tests (D1.1-D4.3)', () => {
    const bot = createBotPolicyRuntime(readLiveBotCardConstants());

    it('[D1.1 / R39-3] chassis-cold-bore-chamber avoids >62% Tier-0 starvation in normal combat and pivots into Redline under post-9a33893 Ashencrown Law 3 (+50%)', () => {
      for (const turretId of ['ridgebreaker', 'mawbore', 'ashlance'] as const) {
        const normalTrial = runRealSimThrottleTrial({
          turretId,
          policy: 'tactical',
          cardIds: ['chassis-cold-bore-chamber'],
          totalTicks: 900,
        });
        expect(normalTrial.overheatCount, `${turretId} cold-bore overheated`).toBe(0);
        expect(
          normalTrial.tier0Ratio,
          `${turretId} cold-bore starved in Tier 0 (${(normalTrial.tier0Ratio * 100).toFixed(1)}%)`,
        ).toBeLessThanOrEqual(0.62);
      }

      // Live post-9a33893 / Commit 5B math: Ashencrown Phase 3 Law 3 (+50% hot bonus) makes Redline
      // (1.45 * 1.50 * 0.74 = 1.6095x) strictly beat Cold-Bore <=25% (1.46x), so bot pivots into Redline!
      const coldBoreEff = UPGRADE_CARDS.find(
        (c) => c.id === 'chassis-cold-bore-chamber',
      )?.ruleHook.effects.find((e) => e.kind === 'cold_bore_burst');
      expect(coldBoreEff?.kind).toBe('cold_bore_burst');
      const bossDef = TIDEBRINGERS.find((b) => b.id === 'tidebringer-ashencrown')!;
      expect(bossDef).toBeDefined();
      const phase3Law = bossDef.phases.find((p) => p.phaseIndex === 3)?.ruleOverride;
      expect(phase3Law?.kind).toBe('redline_brinkmanship');
      if (coldBoreEff?.kind === 'cold_bore_burst' && phase3Law?.kind === 'redline_brinkmanship') {
        expect(1.45 * (1 + phase3Law.hotDamageBonusRatio) * coldBoreEff.hotDamageMultiplier).toBeGreaterThan(
          coldBoreEff.coldDamageMultiplier,
        );
      }
      const def = TURRET_BY_ID.ridgebreaker;
      const adapted = turretDefToCreateSimOptions(def);
      const sim = createSimState(20261129, { ...adapted, enableUpgrades: false, maxHp: adapted.maxHp * 10 });
      expect(applyUpgradeCard(sim, 'chassis-cold-bore-chamber')).toBe(true);
      const controller = bot.createControllerState();
      const boss = spawnAsherFromSpec(
        sim,
        {
          id: bossDef.id,
          name: bossDef.name,
          archetype: 'armored',
          maxHp: 500_000,
          maxShield: 0,
          armor: 0,
          speed: 0,
          radius: 51,
          contactDamage: 0,
          reward: 0,
          kbResist: 1,
        },
        TURRET_X,
        [],
        220,
      );
      boss.isBoss = true;
      boss.tidebringerId = 'tidebringer-ashencrown';
      boss.formIndex = 3;
      boss.entranceComplete = true;
      expect(getActiveTidebringerRuleOverride(sim)?.kind).toBe('redline_brinkmanship');

      let overheats = 0;
      let prevOvh = false;
      let totalShots = 0;
      let redlineShots = 0;
      for (let i = 0; i < 600; i += 1) {
        boss.x = TURRET_X;
        boss.y = 220;
        boss.hp = 100_000;
        const decision = bot.decideThrottleAction(
          'tactical',
          'ridgebreaker',
          {
            tick: sim.tick,
            hitstopMs: 0,
            hp: sim.hp,
            maxHp: sim.maxHp,
            hasEngageable: true,
            ashers: [
              makeAsher({
                id: boss.id,
                kind: 'tidebringer-ashencrown',
                name: boss.name,
                isBoss: true,
                formIndex: 3,
                simX: boss.x,
                simY: boss.y,
                hp: boss.hp,
                maxHp: boss.maxHp,
              }),
            ],
            turret: {
              heat: sim.turret.heat,
              maxHeat: sim.turret.spec.maxHeat,
              overheated: sim.turret.overheated,
              throttleTier: sim.turret.throttleTier,
              inRedlineZone:
                !sim.turret.overheated && sim.turret.heat / sim.turret.spec.maxHeat >= 0.7,
            },
          },
          controller,
          ['chassis-cold-bore-chamber'],
        );
        const nextTier =
          decision.action === 'up'
            ? Math.min(3, sim.turret.throttleTier + 1)
            : decision.action === 'down'
              ? Math.max(0, sim.turret.throttleTier - 1)
              : sim.turret.throttleTier;
        const heatBefore = sim.turret.heat;
        const shotsBefore = sim.turret.shotsFired;
        stepSim(sim, {
          aimX: TURRET_X,
          aimY: 220,
          holdFire: !decision.holdFire,
          throttleTier: nextTier as 0 | 1 | 2 | 3,
        });
        if (sim.turret.shotsFired > shotsBefore) {
          totalShots += 1;
          if (heatBefore / sim.turret.spec.maxHeat >= 0.7) {
            redlineShots += 1;
          }
        }
        if (!prevOvh && sim.turret.overheated) overheats += 1;
        prevOvh = sim.turret.overheated;
      }
      expect(overheats).toBe(0);
      expect(totalShots).toBeGreaterThanOrEqual(8);
      // [R39-3 / R46-5] Post-9a33893 / Commit 5B Ashencrown Law 3 (+50% hot bonus): Redline (1.45*1.50*0.74 = 1.6095x)
      // beats Cold-Bore (1.46x), so tactical bypasses <=25% clamp and cruises in Redline cleanly.
      expect(redlineShots / totalShots).toBeGreaterThanOrEqual(0.5);

      // [P2-1] Cold-bore branch MUST still hold fire on imminent overheat when currentTier > 0 && !canEmitShift
      const blockedCtrl = bot.createControllerState();
      blockedCtrl.lastThrottleTick = 199;
      blockedCtrl.pendingTargetTier = 0; // in-flight shift blocks another shift on tick 200 (cooldown = 12 ticks)
      const coldBoreBlocked = bot.decideThrottleAction(
        'tactical',
        'cinderlob',
        {
          tick: 200,
          hitstopMs: 0,
          hp: 120,
          maxHp: 120,
          hasEngageable: true,
          ashers: [
            makeAsher({
              id: 77,
              kind: 'tidebringer-ironspine',
              name: '执潮者 · 铁脊',
              isBoss: true,
              formIndex: 2,
              simX: TURRET_X,
              simY: 260,
              telegraphKind: 'heat_flare',
            }),
          ],
          turret: {
            heat: 82,
            maxHeat: 100,
            overheated: false,
            throttleTier: 1,
            inRedlineZone: true,
          },
        },
        blockedCtrl,
        ['chassis-cold-bore-chamber'],
      );
      expect(coldBoreBlocked.action).toBe('none');
      expect(coldBoreBlocked.holdFire).toBe(true);

      // [P2-1] Even while mid-reload on a heavy cannon, heatRatio >= safeCeiling MUST still downshift 1 -> 0
      const midReloadCtrl = bot.createControllerState();
      midReloadCtrl.lastShotTick = 195;
      midReloadCtrl.lastShotTier = 1;
      midReloadCtrl.lastHeatRatio = 0.85;
      const coldBoreMidReloadHigh = bot.decideThrottleAction(
        'tactical',
        'cinderlob',
        {
          tick: 200,
          hitstopMs: 0,
          hp: 120,
          maxHp: 120,
          hasEngageable: true,
          ashers: [makeAsher({ simY: 360 })],
          turret: {
            heat: 85,
            maxHeat: 100,
            overheated: false,
            throttleTier: 1,
            inRedlineZone: true,
          },
        },
        midReloadCtrl,
        ['chassis-cold-bore-chamber'],
      );
      expect(coldBoreMidReloadHigh.action).toBe('down');
    });

    it('[D1.2] bot-policy accounts for Ashencrown Phase 3 (+18% heat, preventing 1-tick overheat) and Phase 2 (+15% speed) / blood-surge / glass-bounty speed scaling', () => {
      const liveBot = createBotPolicyRuntime(readLiveBotCardConstants());
      const checkNoOverheatOnAshencrownP3 = (
        turretId: TurretId,
        cardIds: readonly string[],
        hpRatio: number,
        startHeat: number,
        startTier: 1 | 2,
        bossInvulnerable = false,
      ) => {
        const def = TURRET_BY_ID[turretId];
        const adapted = turretDefToCreateSimOptions(def);
        const sim = createSimState(20261129, { ...adapted, enableUpgrades: false, maxHp: adapted.maxHp * 10 });
        for (const cid of cardIds) {
          expect(applyUpgradeCard(sim, cid)).toBe(true);
        }
        sim.hp = Math.max(1, Math.round(sim.maxHp * hpRatio));
        sim.turret.heat = startHeat;
        sim.turret.throttleTier = startTier;
        sim.turret.fireCooldown = 0;

        const boss = spawnAsherFromSpec(
          sim,
          {
            id: 'tidebringer-ashencrown',
            name: '执潮者 · 终烬',
            archetype: 'armored',
            maxHp: 500_000,
            maxShield: 0,
            armor: 0,
            speed: 0,
            radius: 51,
            contactDamage: 0,
            reward: 0,
            kbResist: 1,
          },
          TURRET_X,
          [],
          220,
        );
        boss.isBoss = true;
        boss.tidebringerId = 'tidebringer-ashencrown';
        boss.formIndex = 3;
        boss.entranceComplete = true;
        if (bossInvulnerable) {
          boss.phaseTransitionTicks = 30;
        }
        expect(getActiveTidebringerRuleOverride(sim)?.kind).toBe('redline_brinkmanship');

        const controller = liveBot.createControllerState();
        const decision = liveBot.decideThrottleAction(
          'tactical',
          turretId,
          {
            tick: sim.tick,
            hitstopMs: 0,
            hp: sim.hp,
            maxHp: sim.maxHp,
            hasEngageable: true,
            ashers: [
              makeAsher({
                id: boss.id,
                kind: 'tidebringer-ashencrown',
                name: boss.name,
                isBoss: true,
                formIndex: 3,
                invulnerable: bossInvulnerable,
                simX: boss.x,
                simY: boss.y,
                hp: 100_000,
                maxHp: 500_000,
              }),
            ],
            turret: {
              heat: sim.turret.heat,
              maxHeat: sim.turret.spec.maxHeat,
              overheated: false,
              throttleTier: startTier,
              inRedlineZone: startHeat >= 70,
            },
          },
          controller,
          cardIds,
        );
        const nextTier =
          decision.action === 'down'
            ? Math.max(0, startTier - 1)
            : decision.action === 'up'
              ? Math.min(3, startTier + 1)
              : startTier;
        stepSim(sim, {
          aimX: TURRET_X,
          aimY: 220,
          holdFire: !decision.holdFire,
          throttleTier: nextTier as 0 | 1 | 2 | 3,
        });
        expect(
          sim.turret.overheated,
          `${turretId} (T${startTier}, invulnerable=${String(bossInvulnerable)}) overheated on tick 1 under Ashencrown Law 3 (heat=${sim.turret.heat})`,
        ).toBe(false);
      };

      // [R34-2A] Dynamically compute exact non-vacuous startHeat from live UPGRADE_CARDS so EVERY case
      // stays < 100 without Law 3 and >= 100 WITH Law 3 (*1.18) on BOTH main and dev-sys@c7fc2cd!
      const liveCards = readLiveBotCardConstants();
      const adrHeatScale = liveCards.adrenalineHeatPer10PctMissing * 10;
      const cinderBase = TURRET_BY_ID.cinderlob.stats.heatPerShot;
      const mawboreBase = TURRET_BY_ID.mawbore.stats.heatPerShot;
      const cinderAdr25Shot1 = cinderBase * (1 + adrHeatScale * 0.75);
      const cinderAdr05Shot1 = cinderBase * (1 + adrHeatScale * 0.95);
      const mawboreCapShot1 = mawboreBase * liveCards.chargeCapacitorHeatMult;
      const heatJustBelowNoLaw3 = (shot1: number): number =>
        Number((99.2 - shot1 * 1.1).toFixed(1));
      const cinderAdr25T2Heat = heatJustBelowNoLaw3(cinderAdr25Shot1);
      const cinderAdr05T1Heat = heatJustBelowNoLaw3(cinderAdr05Shot1);
      const mawboreCapT2Heat = heatJustBelowNoLaw3(mawboreCapShot1);

      expect(cinderAdr25T2Heat + cinderAdr25Shot1).toBeLessThan(100);
      expect(cinderAdr25T2Heat + cinderAdr25Shot1 * 1.18).toBeGreaterThanOrEqual(100);
      expect(cinderAdr05T1Heat + cinderAdr05Shot1).toBeLessThan(100);
      expect(cinderAdr05T1Heat + cinderAdr05Shot1 * 1.18).toBeGreaterThanOrEqual(100);
      expect(mawboreCapT2Heat + mawboreCapShot1).toBeLessThan(100);
      expect(mawboreCapT2Heat + mawboreCapShot1 * 1.18).toBeGreaterThanOrEqual(100);

      checkNoOverheatOnAshencrownP3('cinderlob', [], 1.0, 73.8, 1, false);
      checkNoOverheatOnAshencrownP3('cinderlob', [], 1.0, 73.8, 1, true);
      checkNoOverheatOnAshencrownP3('cinderlob', ['survival-redline-adrenaline'], 0.25, cinderAdr25T2Heat, 2, false);
      checkNoOverheatOnAshencrownP3('cinderlob', ['survival-redline-adrenaline'], 0.25, cinderAdr25T2Heat, 2, true);
      checkNoOverheatOnAshencrownP3('mawbore', ['chassis-charge-capacitor'], 1.0, mawboreCapT2Heat, 2, false);
      checkNoOverheatOnAshencrownP3('mawbore', ['chassis-charge-capacitor'], 1.0, mawboreCapT2Heat, 2, true);
      checkNoOverheatOnAshencrownP3('cinderlob', ['survival-redline-adrenaline'], 0.05, cinderAdr05T1Heat, 1, false);
      checkNoOverheatOnAshencrownP3('cinderlob', ['survival-redline-adrenaline'], 0.05, cinderAdr05T1Heat, 1, true);

      // Speed scaling: live SSOT tide-blood-surge (1.04x), tide-glass-bounty (live SSOT), Ashencrown Phase 2 (+15%)
      const bloodSurgeEff = UPGRADE_CARDS.find(
        (c) => c.id === 'tide-blood-surge',
      )?.ruleHook.effects.find((e) => e.kind === 'tide_rush_wager');
      const expectedBloodSurgeMult =
        bloodSurgeEff?.kind === 'tide_rush_wager' ? bloodSurgeEff.enemySpeedMultiplier : 1;
      const glassBountyEff = UPGRADE_CARDS.find(
        (c) => c.id === 'tide-glass-bounty',
      )?.ruleHook.effects.find((e) => e.kind === 'mutual_fragility_pact');
      const liveGlassBountyMult =
        glassBountyEff?.kind === 'mutual_fragility_pact' ? glassBountyEff.enemySpeedMultiplier : 0;
      expect(liveGlassBountyMult).toBeCloseTo(1.1, 6);
      const ashencrownP2Law = TIDEBRINGER_BY_ID['tidebringer-ashencrown'].phases[1].ruleOverride;
      const expectedLaw2Mult =
        ashencrownP2Law?.kind === 'swarm_tempo_surge' ? ashencrownP2Law.enemySpeedMultiplier : 1;
      const dragger = makeAsher({ kind: 'ash-dragger', simY: 200 });
      const baseSpeed = liveBot.estimateAsherWorldSpeed(dragger, []);
      expect(liveBot.estimateAsherWorldSpeed(dragger, ['tide-blood-surge'])).toBeCloseTo(
        baseSpeed * expectedBloodSurgeMult,
        4,
      );
      expect(liveBot.estimateAsherWorldSpeed(dragger, ['tide-glass-bounty'])).toBeCloseTo(
        baseSpeed * liveGlassBountyMult,
        4,
      );
      expect(liveBot.estimateAsherWorldSpeed(dragger, [], 2)).toBeCloseTo(
        baseSpeed * expectedLaw2Mult,
        4,
      );

      // [P1-1] Even while Ashencrown Phase 2 is invulnerable (33-tick stagger), cinderlob MUST still lead
      // escorts with live Law 2 speed multiplier
      const staggerP2Boss = makeAsher({
        id: 90,
        kind: 'tidebringer-ashencrown',
        name: '执潮者 · 终烬',
        isBoss: true,
        formIndex: 2,
        invulnerable: true,
        simX: TURRET_X,
        simY: 220,
      });
      const escortDragger = makeAsher({ id: 91, kind: 'ash-dragger', simX: 270, simY: 300 });
      expect(
        bot.decideAim('tactical', 'cinderlob', [staggerP2Boss, escortDragger], []).aimY,
      ).toBeCloseTo(300 + 34.5 * expectedLaw2Mult * 0.5, 3);
    });

    it('[D1.3] bot-policy models all 6 expansion ashlings (speeds, scorch-hexer park, kiln-ram enrage) and prioritizes expansion specials', () => {
      const expWorldSpeed = (id: string): number =>
        EXPANSION_ASHLING_BY_ID[id]!.speed * ROAD_TO_WORLD_SCALE;
      expect(bot.estimateAsherWorldSpeed(makeAsher({ kind: 'slag-aegis', simY: 200 }), [])).toBeCloseTo(
        expWorldSpeed('slag-aegis'),
        4,
      );
      expect(bot.estimateAsherWorldSpeed(makeAsher({ kind: 'scorch-hexer', simY: 200 }), [])).toBeCloseTo(
        expWorldSpeed('scorch-hexer'),
        4,
      );
      expect(bot.estimateAsherWorldSpeed(makeAsher({ kind: 'scorch-hexer', simY: 420 }), [])).toBe(0);
      expect(bot.estimateAsherWorldSpeed(makeAsher({ kind: 'ash-warder', simY: 200 }), [])).toBeCloseTo(
        expWorldSpeed('ash-warder'),
        4,
      );
      expect(bot.estimateAsherWorldSpeed(makeAsher({ kind: 'flare-skitter', simY: 200 }), [])).toBeCloseTo(
        expWorldSpeed('flare-skitter'),
        4,
      );
      expect(bot.estimateAsherWorldSpeed(makeAsher({ kind: 'cinder-brood', simY: 200 }), [])).toBeCloseTo(
        expWorldSpeed('cinder-brood'),
        4,
      );
      const kilnHp = EXPANSION_ASHLING_BY_ID['kiln-ram']!.hp;
      const kilnWorldSpeed = expWorldSpeed('kiln-ram');
      expect(
        bot.estimateAsherWorldSpeed(
          makeAsher({ kind: 'kiln-ram', simY: 200, hp: kilnHp * 0.8, maxHp: kilnHp }),
          [],
        ),
      ).toBeCloseTo(kilnWorldSpeed, 4);
      expect(
        bot.estimateAsherWorldSpeed(
          makeAsher({ kind: 'kiln-ram', simY: 200, hp: kilnHp * 0.5, maxHp: kilnHp }),
          [],
        ),
      ).toBeCloseTo(kilnWorldSpeed * 2.2, 4);

      const closerDragger = makeAsher({ id: 1, kind: 'ash-dragger', simX: 180, simY: 460 });
      const hexer = makeAsher({ id: 2, kind: 'scorch-hexer', simX: 360, simY: 380 });
      const warder = makeAsher({ id: 3, kind: 'ash-warder', simX: 350, simY: 360 });
      const skitter = makeAsher({ id: 4, kind: 'flare-skitter', simX: 340, simY: 530 });
      const exposedAegis = makeAsher({
        id: 5,
        kind: 'slag-aegis',
        simX: 330,
        simY: 400,
        hp: 34,
        maxHp: 34,
        shield: 0,
      });

      expect(bot.decideAim('tactical', 'ashrain', [closerDragger, hexer], []).aimX).toBeCloseTo(360, 1);
      expect(bot.decideAim('tactical', 'ashrain', [closerDragger, warder], []).aimX).toBeCloseTo(350, 1);
      expect(bot.decideAim('tactical', 'ashrain', [closerDragger, hexer, skitter], []).aimX).toBeCloseTo(340, 1);
      expect(bot.decideAim('tactical', 'ashrain', [closerDragger, exposedAegis], []).aimX).toBeCloseTo(330, 1);

      // [P1-3] flare-skitter urgency MUST remain strictly monotonic across simY = 640 (closer @700 beats further @620!)
      const skitterFar = makeAsher({ id: 7, kind: 'flare-skitter', simX: 160, simY: 620 });
      const skitterCloser = makeAsher({ id: 8, kind: 'flare-skitter', simX: 380, simY: 700 });
      expect(bot.decideAim('tactical', 'ashrain', [skitterFar, skitterCloser], []).aimX).toBeCloseTo(380, 1);

      const soloSkitter = makeAsher({ id: 6, kind: 'flare-skitter', simX: 270, simY: 300 });
      expect(bot.decideAim('tactical', 'cinderlob', [soloSkitter], []).aimY).toBeCloseTo(
        300 + expWorldSpeed('flare-skitter') * 0.5,
        1,
      );

      // [R42-6a / R42-2] Also cover #11 cinder-brood & enraged #12 kiln-ram decideAim priorities
      const brood = makeAsher({
        id: 9,
        kind: 'cinder-brood',
        simX: 360,
        simY: 380,
        hp: 110,
        maxHp: 110,
        shield: 55,
      });
      const enragedRam = makeAsher({
        id: 10,
        kind: 'kiln-ram',
        simX: 380,
        simY: 600,
        hp: 120,
        maxHp: 260,
      });
      const nonTelegraphBoss = makeAsher({
        id: 11,
        kind: 'tidebringer-breachfang',
        name: '执潮者·蚀壁',
        isBoss: true,
        formIndex: 1,
        simX: 270,
        simY: 580,
        hp: 1800,
        maxHp: 2100,
      });
      expect(bot.decideAim('tactical', 'ashrain', [closerDragger, brood], []).aimX).toBeCloseTo(
        360,
        1,
      );
      expect(
        bot.decideAim('tactical', 'ashrain', [closerDragger, enragedRam], []).aimX,
      ).toBeCloseTo(380, 1);
      const tidereelRamAim = bot.decideAim('tactical', 'tidereel', [nonTelegraphBoss, enragedRam], []);
      expect(
        tidereelRamAim.aimX,
        'tidereel must intercept enraged #12 kiln-ram@600 ahead of non-telegraph Boss@580 (extending apex past target ray)',
      ).toBeGreaterThan(375);
      // Verify tidereel aim point lies strictly along the ray from turret (270, 860) through kiln-ram (380, 600)
      const crossRam = Math.abs(
        (tidereelRamAim.aimX - 270) * (600 - 860) - (tidereelRamAim.aimY - 860) * (380 - 270),
      );
      expect(crossRam).toBeLessThan(1);
      for (const tid of ['ridgebreaker', 'ashlance'] as const) {
        expect(
          bot.decideAim('tactical', tid, [nonTelegraphBoss, enragedRam], []).aimX,
          `${tid} must intercept enraged #12 kiln-ram@600 ahead of non-telegraph Boss@580`,
        ).toBeCloseTo(380, 1);
      }
    });

    it('[D1.4] selectUpgradeChoiceIndex reads context.appliedCardIds to avoid cold-bore+kill-vent and trifurcate+sniper-horizon anti-synergies', () => {
      const idx1 = bot.selectUpgradeChoiceIndex(
        'tactical',
        'ashrain',
        [
          { id: 'chassis-kill-vent', name: '杀烬急冷', kind: 'rule_card' },
          { id: 'ballistics-ricochet-edge', name: '路障跳弹', kind: 'rule_card' },
        ],
        { hp: 120, maxHp: 120, tide: 10, appliedCardIds: ['chassis-cold-bore-chamber'] },
      );
      expect(idx1).toBe(1);

      const idx2 = bot.selectUpgradeChoiceIndex(
        'tactical',
        'ashlance',
        [
          { id: 'ballistics-sniper-horizon', name: '远距狙击视界', kind: 'rule_card' },
          { id: 'ballistics-gravity-tether', name: '重力锚栓', kind: 'rule_card' },
        ],
        { hp: 120, maxHp: 120, tide: 10, appliedCardIds: ['ballistics-trifurcate-prism'] },
      );
      expect(idx2).toBe(1);
    });

    it('[D3.1/D3.2/D3.3/D3.4/D4.3] enforces honest --start-tide/--no-hitstop provenance, full pair comparability, combat-based hitstop ratio, and rich CLI summary', () => {
      // D3.2: --mode=normal --no-hitstop MUST be rejected in BOTH CLI and normalizeRunOptions
      expect(() => parseCliArgs(['--mode=normal', '--no-hitstop'])).toThrow(/--no-hitstop/);
      expect(() => normalizeRunOptions({ mode: 'normal', noHitstop: true })).toThrow(/noHitstop/);
      expect(parseCliArgs(['--mode=stress', '--no-hitstop']).noHitstop).toBe(true);
      expect(normalizeRunOptions({ mode: 'normal', startTide: 15 }).unlockAllCards).toBe(true);

      // D3.3: evaluatePolicyPairGate rejects ticksPerFrame, gameDirty, null-vs-nonnull gameTreeHash,
      // qaHarnessTreeHash, qaHarnessDirty, policyVersion, warmupFrames, viewport, pace, rendererType, screenshotsEnabled
      const baseDumb = makeSampleRunReport({
        policy: 'dumb',
        gameplay: { turretId: 'ashrain', policy: 'dumb', outcome: 'defeat', finalTide: 12 },
      });
      const baseTact = makeSampleRunReport({
        policy: 'tactical',
        gameplay: { turretId: 'ashrain', policy: 'tactical', outcome: 'victory', finalTide: 20 },
      });
      expect(evaluatePolicyPairGate(baseDumb, baseTact).passed).toBe(true);

      const incomparableTacts: ReadonlyArray<PlaytestRunReport> = [
        makeSampleRunReport({ ...baseTact, ticksPerFrame: 3 }),
        makeSampleRunReport({ policy: 'tactical', environment: { gameDirty: true }, gameplay: baseTact.gameplay }),
        makeSampleRunReport({ policy: 'tactical', environment: { gameTreeHash: null }, gameplay: baseTact.gameplay }),
        makeSampleRunReport({
          policy: 'tactical',
          environment: { qaHarnessTreeHash: 'ffffffffffff' },
          gameplay: baseTact.gameplay,
        }),
        makeSampleRunReport({ policy: 'tactical', environment: { qaHarnessDirty: true }, gameplay: baseTact.gameplay }),
        makeSampleRunReport({
          policy: 'tactical',
          environment: { policyVersion: 'tactical-v99' },
          gameplay: baseTact.gameplay,
        }),
        makeSampleRunReport({
          policy: 'tactical',
          gameplay: { ...baseTact.gameplay, warmupFrames: 60 },
        }),
        makeSampleRunReport({
          policy: 'tactical',
          environment: { viewport: { ...baseTact.environment.viewport, width: 390, height: 844, dpr: 3 } },
          gameplay: baseTact.gameplay,
        }),
        makeSampleRunReport({ policy: 'tactical', environment: { pace: 'uncapped' }, gameplay: baseTact.gameplay }),
        makeSampleRunReport({
          policy: 'tactical',
          environment: { rendererType: 'canvas2d' },
          gameplay: baseTact.gameplay,
        }),
        makeSampleRunReport({
          policy: 'tactical',
          environment: { screenshotsEnabled: false },
          gameplay: baseTact.gameplay,
        }),
      ];
      for (let i = 0; i < incomparableTacts.length; i += 1) {
        const res = evaluatePolicyPairGate(baseDumb, incomparableTacts[i]!);
        expect(res.passed, `incomparable pair #${i} should fail`).toBe(false);
        expect(res.alarms.map((a) => a.code), `incomparable pair #${i} code`).toContain(
          'pair_provenance_mismatch',
        );
      }

      // D4.3: formatRunSummary surfaces simActive, frz%, gcDelta, vp/dpr/pace/tpf, gameTreeHash
      const summary = formatRunSummary('Audit', baseTact);
      expect(summary).toContain('simActive=');
      expect(summary).toContain('frz=');
      expect(summary).toContain('gcDelta=');
      expect(summary).toContain('vp=1280x720@1x');
      expect(summary).toContain('pace=fast');
      expect(summary).toContain('tpf=1');
      expect(summary).toContain('game=abcdef123456-12345678');

      // D3.1: compareDeterminism catches appliedUpgrades & preAppliedUpgrades mismatch
      const upgA = makeSampleRunReport({
        gameplay: { appliedUpgrades: ['chassis-kill-vent'], preAppliedUpgrades: ['chassis-kill-vent'] },
      });
      const upgB = makeSampleRunReport({
        gameplay: { appliedUpgrades: ['chassis-cold-bore-chamber'], preAppliedUpgrades: [] },
      });
      const upgMismatches = compareDeterminism(upgA, upgB).map((m) => m.field);
      expect(upgMismatches).toContain('appliedUpgrades');
      expect(upgMismatches).toContain('preAppliedUpgrades');

      // P2-2: bindingSilent=true boot timeout diagnostic, jump-start tied-loss kills tiebreaker, & cdpPostGcStartFrame
      const silentBootMsg = formatBootTimeoutMessage(
        30_000,
        { hasTelemetry: true, frames: 42, href: 'http://127.0.0.1:16786/', readyState: 'complete', bindingSilent: true },
        0,
        [],
      );
      expect(silentBootMsg).toContain('bindingSilent=true');

      const jumpDumbTie = makeSampleRunReport({
        policy: 'dumb',
        environment: { startTide: 20, unlockAllCards: true },
        gameplay: {
          turretId: 'ashrain',
          policy: 'dumb',
          requestedStartTide: 20,
          startTide: 20,
          outcome: 'defeat',
          finalTide: 20,
          kills: 50,
        },
      });
      const jumpTactBeatKills = makeSampleRunReport({
        policy: 'tactical',
        environment: { startTide: 20, unlockAllCards: true },
        gameplay: {
          turretId: 'ashrain',
          policy: 'tactical',
          requestedStartTide: 20,
          startTide: 20,
          outcome: 'defeat',
          finalTide: 20,
          kills: 80,
        },
      });
      expect(evaluatePolicyPairGate(jumpDumbTie, jumpTactBeatKills).passed).toBe(true);
      const jumpTactLostKills = makeSampleRunReport({
        policy: 'tactical',
        environment: { startTide: 20, unlockAllCards: true },
        gameplay: {
          turretId: 'ashrain',
          policy: 'tactical',
          requestedStartTide: 20,
          startTide: 20,
          outcome: 'defeat',
          finalTide: 20,
          kills: 50,
        },
      });
      const tiedFail = evaluatePolicyPairGate(jumpDumbTie, jumpTactLostKills);
      expect(tiedFail.passed).toBe(false);
      expect(tiedFail.alarms.map((a) => a.code)).toContain('tactical_underperformed_dumb');
      expect(tiedFail.alarms[0]?.message).toContain('kills=');
      expect(computeHitstopFrozenFrameRatio(20, 100)).toBe(0.2);
      expect(computeHitstopFrozenFrameRatio(20, 0)).toBe(0);
      expect(baseTact.performance.cdpPostGcStartFrame).toBe(0);
    });
  });

  describe('17. R29 4-Category Red-Team Audit Regression Tests (D1-1..D3-2)', () => {
    const bot = createBotPolicyRuntime(readLiveBotCardConstants());

    it('[R29-D1-1] survival-emergency-purge-shield vents at most ONCE per tide (maxGrantsPerTide=1) and unlocks a fresh vent on tide advance', () => {
      const trial = runRealSimThrottleTrial({
        turretId: 'tidereel',
        policy: 'tactical',
        cardIds: ['chassis-kill-vent', 'survival-emergency-purge-shield'],
        hpRatio: 0.7,
        totalTicks: 2_400,
      });
      expect(trial.overheatCount).toBe(0);
      expect(trial.peakVentBarrierHp).toBeGreaterThanOrEqual(20);
      // Live 89119f4 enforces maxGrantsPerTide: 1 — bot MUST NOT waste 2nd/3rd 0-DPS ceasefires in Tide 1!
      expect(trial.ventBarrierCycles).toBe(1);
      expect(trial.ventBarrierHoldTicks).toBeLessThan(240);

      // Advancing to Tide 2 MUST clear the per-tide grant latch and permit 1 fresh vent cycle
      const ctrl = bot.createControllerState();
      const makeVentSnap = (tick: number, tide: number, heat: number) => ({
        tick,
        tide,
        hitstopMs: 0,
        hp: 70,
        maxHp: 120,
        hasEngageable: true,
        ashers: [makeAsher({ simY: 340 })],
        turret: {
          heat,
          maxHeat: 100,
          overheated: false,
          throttleTier: 1,
          inRedlineZone: heat >= 70,
        },
      });
      const cards = ['survival-emergency-purge-shield'] as const;
      // Arm via a genuine ashrain barrel shot (+3.0 heat -> 65%), then start & complete Tide 1 vent
      bot.decideThrottleAction('tactical', 'ashrain', makeVentSnap(99, 1, 62), ctrl, cards);
      expect(bot.decideThrottleAction('tactical', 'ashrain', makeVentSnap(100, 1, 65), ctrl, cards).holdFire).toBe(true);
      expect(bot.decideThrottleAction('tactical', 'ashrain', makeVentSnap(160, 1, 45), ctrl, cards).holdFire).toBe(false);
      // 700 ticks later in SAME Tide 1: even after a barrel shot, MUST NOT vent again!
      bot.decideThrottleAction('tactical', 'ashrain', makeVentSnap(859, 1, 62), ctrl, cards);
      expect(bot.decideThrottleAction('tactical', 'ashrain', makeVentSnap(860, 1, 65), ctrl, cards).holdFire).toBe(false);
      // Next tide (Tide 2) after 150-tick intermission: residual heat alone MUST NOT falsely arm vent!
      expect(bot.decideThrottleAction('tactical', 'ashrain', makeVentSnap(1010, 2, 62), ctrl, cards).holdFire).toBe(false);
      // Once a real Tide 2 barrel shot pushes >=55%, Tide 2 MAY vent once again!
      expect(bot.decideThrottleAction('tactical', 'ashrain', makeVentSnap(1011, 2, 65), ctrl, cards).holdFire).toBe(true);

      // [R29-R2-P2-2] Overheat during an active vent cycle clears ventBarrierCycleActive without
      // latching ventBarrierGrantedTide (matching live enterTurretOverheat -> ventBarrierArmed=false).
      const ohCtrl = bot.createControllerState();
      // 1. Arm via genuine barrel shot and start vent cycle in Tide 1 at heat=65
      bot.decideThrottleAction('tactical', 'ashrain', makeVentSnap(99, 1, 62), ohCtrl, cards);
      expect(bot.decideThrottleAction('tactical', 'ashrain', makeVentSnap(100, 1, 65), ohCtrl, cards).holdFire).toBe(true);
      // 2. External heat (e.g. scorch-hexer/flare-skitter) overheats turret mid-vent
      const overheatedSnap = {
        ...makeVentSnap(105, 1, 100),
        turret: { heat: 100, maxHeat: 100, overheated: true, throttleTier: 0, inRedlineZone: false },
      };
      expect(bot.decideThrottleAction('tactical', 'ashrain', overheatedSnap, ohCtrl, cards).holdFire).toBe(false);
      // 3. Overheat cools down and unlocks at heat=0 in SAME Tide 1: MUST NOT falsely latch Tide 1 as granted!
      expect(bot.decideThrottleAction('tactical', 'ashrain', makeVentSnap(300, 1, 0), ohCtrl, cards).holdFire).toBe(false);
      // 4. Genuine barrel shot pushes heat to 65 later in SAME Tide 1: MUST still trigger the unconsumed Tide 1 vent cycle!
      bot.decideThrottleAction('tactical', 'ashrain', makeVentSnap(449, 1, 62), ohCtrl, cards);
      expect(bot.decideThrottleAction('tactical', 'ashrain', makeVentSnap(450, 1, 65), ohCtrl, cards).holdFire).toBe(true);
    });

    it('[R29-D1-2] base cinderlob at Tier 3 heat=49.8 with in-flight shift avoids 1-tick overheat under live 1.18x Ashencrown Phase 3', () => {
      const def = TURRET_BY_ID.cinderlob;
      const adapted = turretDefToCreateSimOptions(def);
      const sim = createSimState(20261129, { ...adapted, enableUpgrades: false, maxHp: adapted.maxHp * 10 });
      sim.turret.heat = 49.8;
      sim.turret.throttleTier = 3;
      sim.turret.fireCooldown = 0;

      const boss = spawnAsherFromSpec(
        sim,
        {
          id: 'tidebringer-ashencrown',
          name: '终烬执潮者',
          archetype: 'armored',
          maxHp: 500_000,
          maxShield: 0,
          armor: 0,
          speed: 0,
          radius: 51,
          contactDamage: 0,
          reward: 0,
          kbResist: 1,
        },
        TURRET_X,
        [],
        220,
      );
      boss.isBoss = true;
      boss.tidebringerId = 'tidebringer-ashencrown';
      boss.formIndex = 3;
      boss.entranceComplete = true;
      expect(getActiveTidebringerRuleOverride(sim)?.kind).toBe('redline_brinkmanship');

      const ctrl = bot.createControllerState();
      ctrl.lastThrottleTick = sim.tick - 1;
      ctrl.pendingTargetTier = 2; // in-flight shift blocks shift on this tick
      const decision = bot.decideThrottleAction(
        'tactical',
        'cinderlob',
        {
          tick: sim.tick,
          tide: 20,
          hitstopMs: 0,
          hp: sim.hp,
          maxHp: sim.maxHp,
          hasEngageable: true,
          ashers: [
            makeAsher({
              id: boss.id,
              kind: 'tidebringer-ashencrown',
              name: boss.name,
              isBoss: true,
              formIndex: 3,
              simX: boss.x,
              simY: boss.y,
              hp: 100_000,
              maxHp: 500_000,
            }),
          ],
          turret: {
            heat: sim.turret.heat,
            maxHeat: sim.turret.spec.maxHeat,
            overheated: false,
            throttleTier: 3,
            inRedlineZone: false,
          },
        },
        ctrl,
        [],
      );
      expect(decision.action).toBe('none');
      expect(decision.holdFire).toBe(true);
      stepSim(sim, {
        aimX: TURRET_X,
        aimY: 220,
        holdFire: !decision.holdFire,
        throttleTier: 3,
      });
      expect(sim.turret.overheated).toBe(false);
    });

    it('[R29-D1-3] ridgebreaker, ashlance, and tidereel respect shielded slag-aegis shieldBlocksPierce and avoid blocked rays', () => {
      // Left ray from (270, 860): shielded slag-aegis at (220, 560) blocks spitter (185, 350) & husk (170, 260)
      // Right ray from (270, 860): unblocked husk (330, 560) + spitter (372, 350)
      const shieldedAegis = makeAsher({
        id: 1,
        kind: 'slag-aegis',
        simX: 220,
        simY: 560,
        hp: 34,
        maxHp: 34,
        shield: 190,
      });
      const blockedSpitter = makeAsher({ id: 2, kind: 'ember-spitter', simX: 185, simY: 350, hp: 35, maxHp: 35 });
      const blockedHusk = makeAsher({ id: 3, kind: 'fissure-husk', simX: 170, simY: 260, hp: 50, maxHp: 50 });
      const openHusk = makeAsher({ id: 4, kind: 'fissure-husk', simX: 330, simY: 560, hp: 50, maxHp: 50 });
      const openSpitter = makeAsher({ id: 5, kind: 'ember-spitter', simX: 372, simY: 350, hp: 35, maxHp: 35 });

      const blockedScene = [shieldedAegis, blockedSpitter, blockedHusk, openHusk, openSpitter];
      for (const turretId of ['ridgebreaker', 'ashlance', 'tidereel'] as const) {
        const aim = bot.decideAim('tactical', turretId, blockedScene, []);
        expect(aim.aimX, `${turretId} aimed into shielded slag-aegis blocked lane (aimX=${aim.aimX})`).toBeGreaterThan(
          300,
        );
      }

      // Once shield breaks (shield === 0), linear pierce resumes cleanly and left 3-target line wins!
      const exposedAegis = makeAsher({ ...shieldedAegis, shield: 0 });
      const exposedScene = [exposedAegis, blockedSpitter, blockedHusk, openHusk, openSpitter];
      for (const turretId of ['ridgebreaker', 'ashlance', 'tidereel'] as const) {
        const aim = bot.decideAim('tactical', turretId, exposedScene, []);
        expect(aim.aimX, `${turretId} should pierce exposed slag-aegis line (aimX=${aim.aimX})`).toBeLessThan(240);
      }
    });

    it('[R29-D3-2] evaluatePolicyPairGate rejects timeout, console errors, corrupt save/wrong turret, seed=null, null hashes, and COI/Chrome/GPU/platform mismatches', () => {
      const baseDumb = makeSampleRunReport({
        policy: 'dumb',
        gameplay: { turretId: 'ashrain', policy: 'dumb', outcome: 'defeat', finalTide: 7 },
      });
      const baseTact = makeSampleRunReport({
        policy: 'tactical',
        gameplay: { turretId: 'ashrain', policy: 'tactical', outcome: 'victory', finalTide: 20 },
      });
      expect(evaluatePolicyPairGate(baseDumb, baseTact).passed).toBe(true);

      const invalidPairs: ReadonlyArray<readonly [PlaytestRunReport, PlaytestRunReport]> = [
        [makeSampleRunReport({ policy: 'dumb', gameplay: { ...baseDumb.gameplay, outcome: 'timeout' } }), baseTact],
        [baseDumb, makeSampleRunReport({ policy: 'tactical', gameplay: { ...baseTact.gameplay, consoleErrorCount: 7 } })],
        [
          baseDumb,
          makeSampleRunReport({
            policy: 'tactical',
            gameplay: { ...baseTact.gameplay, metaLoadStatus: 'repaired_corrupt' },
          }),
        ],
        [
          baseDumb,
          makeSampleRunReport({
            policy: 'tactical',
            gameplay: { ...baseTact.gameplay, selectedTurretConfirmed: 'mawbore' },
          }),
        ],
        [makeSampleRunReport({ policy: 'dumb', gameplay: { ...baseDumb.gameplay, seed: null } }), baseTact],
        [
          makeSampleRunReport({
            policy: 'dumb',
            environment: { crossOriginIsolated: false },
            gameplay: baseDumb.gameplay,
          }),
          baseTact,
        ],
        [
          makeSampleRunReport({
            policy: 'dumb',
            environment: { chromeVersion: 'HeadlessChrome/158.0.0.0' },
            gameplay: baseDumb.gameplay,
          }),
          baseTact,
        ],
        [
          makeSampleRunReport({
            policy: 'dumb',
            environment: { webglRenderer: 'Google SwiftShader' },
            gameplay: baseDumb.gameplay,
          }),
          baseTact,
        ],
        [
          makeSampleRunReport({
            policy: 'dumb',
            environment: { platform: 'linux' },
            gameplay: baseDumb.gameplay,
          }),
          baseTact,
        ],
        [
          makeSampleRunReport({
            policy: 'dumb',
            environment: { gameTreeHash: null },
            gameplay: baseDumb.gameplay,
          }),
          makeSampleRunReport({
            policy: 'tactical',
            environment: { gameTreeHash: null },
            gameplay: baseTact.gameplay,
          }),
        ],
      ];

      for (let i = 0; i < invalidPairs.length; i += 1) {
        const [dRep, tRep] = invalidPairs[i]!;
        const evalRes = evaluatePolicyPairGate(dRep, tRep);
        expect(evalRes.passed, `invalid pair #${i} should fail`).toBe(false);
        expect(evalRes.alarms.map((a) => a.code), `invalid pair #${i} alarm code`).toContain(
          'pair_provenance_mismatch',
        );
      }
    });

    it('[R29-D2-2 / R32-5] CdpClient.connect() failure does NOT spuriously invoke onClose listeners (deterministic HTTP-400 socket EOF, no TOCTOU/sleep)', async () => {
      // Deterministic local TCP server that rejects the WebSocket upgrade with HTTP 400 and closes immediately,
      // avoiding closed-port TOCTOU races and arbitrary wall-clock sleeps.
      let resolveSocketClosed!: () => void;
      const socketClosed = new Promise<void>((res) => {
        resolveSocketClosed = res;
      });
      const rejectSrv = createNetServer((socket: Socket) => {
        socket.once('close', () => resolveSocketClosed());
        socket.once('data', () => {
          socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
        });
        socket.on('error', () => {
          // Ignore client reset after 400 rejection
        });
      });
      await new Promise<void>((res, rej) => {
        rejectSrv.once('error', rej);
        rejectSrv.listen(0, '127.0.0.1', () => res());
      });
      const addr = rejectSrv.address();
      if (addr === null || typeof addr === 'string') {
        await new Promise<void>((res) => rejectSrv.close(() => res()));
        throw new Error('Failed to get ephemeral port');
      }
      const rejectPort = addr.port;

      try {
        const client = new CdpClient();
        let closeEvents = 0;
        client.onClose(() => {
          closeEvents += 1;
        });
        await expect(
          client.connect(`ws://127.0.0.1:${rejectPort}/devtools/page/rejected`, 3_000),
        ).rejects.toThrow(/CDP WebSocket/);
        await socketClosed;
        // Drain one deterministic macrotask turn so any spurious Undici close dispatch has settled
        await new Promise<void>((res) => setTimeout(res, 0));
        expect(closeEvents).toBe(0);
      } finally {
        await new Promise<void>((res) => rejectSrv.close(() => res()));
      }
    });

    it('[R29-R2-P2-1] captureEndPhaseHeapSnapshot drains pending progress heap samples before appending endFrame and invoking GC', async () => {
      const timeline: Array<{ readonly frame: number; readonly tide: number; readonly usedMb: number }> = [];
      const order: string[] = [];
      let releaseProgress!: () => void;
      const pendingProgress = new Promise<void>((resolve) => {
        releaseProgress = () => {
          timeline.push({ frame: 600, tide: 5, usedMb: 14.5 });
          order.push('progress@600');
          resolve();
        };
      });

      const snapPromise = captureEndPhaseHeapSnapshot({
        isSettled: () => false,
        drainPendingHeapSamples: () => pendingProgress,
        endFrame: 605,
        endTide: 5,
        cdpHeapTimeline: timeline,
        readHeapUsedMb: async () => {
          order.push('end-read@605');
          return 15.2;
        },
        collectPostGcMb: async () => {
          order.push('end-gc@605');
          return 12.1;
        },
      });

      // Before pendingProgress resolves, end-read and end-gc MUST NOT have started!
      await Promise.resolve();
      expect(order).toEqual([]);

      releaseProgress();
      const snap = await snapPromise;
      expect(order).toEqual(['progress@600', 'end-read@605', 'end-gc@605']);
      expect(timeline).toEqual([
        { frame: 600, tide: 5, usedMb: 14.5 },
        { frame: 605, tide: 5, usedMb: 15.2 },
      ]);
      expect(snap).toEqual({
        preGcUsedMb: 15.2,
        preGcTotalMb: null,
        postGcEndMb: 12.1,
        postGcEndFrame: 605,
      });

      // If run settles while draining pendingProgress, capture must bail cleanly without reading/GCing
      let settled = false;
      let gcCalled = false;
      const aborted = await captureEndPhaseHeapSnapshot({
        isSettled: () => settled,
        drainPendingHeapSamples: async () => {
          settled = true;
        },
        endFrame: 605,
        endTide: 5,
        cdpHeapTimeline: timeline,
        readHeapUsedMb: async () => 99,
        collectPostGcMb: async () => {
          gcCalled = true;
          return 99;
        },
      });
      expect(gcCalled).toBe(false);
      expect(aborted).toEqual({
        preGcUsedMb: null,
        preGcTotalMb: null,
        postGcEndMb: null,
        postGcEndFrame: null,
      });
    });
  });

  describe('18. R30 4-Category Audit & main@793ec6b/3d91855 Parity Regression Tests (R30-2/R30-4)', () => {
    const bot = createBotPolicyRuntime(readLiveBotCardConstants());

    it('[R30-2] tactical-v2 handles #22 redline-governor (90% forced overheat), #21 gearshift-surge (0.65x surge / 1.30x stale), and #55 shoulder-autocannon (1.08x heat/0.90x rate) with 0 overheats and real Redline shots across all eligible turrets', () => {
      const runExpansionHeatTrial = (
        turretId: TurretId,
        cardIds: readonly string[],
      ): {
        readonly overheats: number;
        readonly redlineRatio: number;
        readonly totalShots: number;
        readonly redlineShots: number;
        readonly totalDamage: number;
      } => {
        const def = TURRET_BY_ID[turretId];
        const adapted = turretDefToCreateSimOptions(def);
        const sim = createSimState(20261129, {
          ...adapted,
          enableUpgrades: false,
          maxHp: adapted.maxHp * 20,
          upgradeCards: ALL_UPGRADE_CARDS,
        });
        sim.tide = 10;
        for (const id of cardIds) {
          expect(applyUpgradeCard(sim, id, ALL_UPGRADE_CARDS), `apply ${id}`).toBe(true);
        }
        const initialHp = 5_000_000;
        const target = spawnAsherFromSpec(
          sim,
          {
            id: 'ash-dragger',
            name: '试靶灰者',
            archetype: 'crawler',
            maxHp: initialHp,
            maxShield: 0,
            armor: 0,
            speed: 0,
            radius: 20,
            contactDamage: 0,
            reward: 0,
            kbResist: 1,
          },
          TURRET_X,
          [],
          360,
        );
        const ctrl = bot.createControllerState();
        let overheats = 0;
        let prevOh = false;
        let redlineTicks = 0;
        let totalShots = 0;
        let redlineShots = 0;
        const totalTicks = 1_800;
        for (let t = 0; t < totalTicks; t += 1) {
          const decision = bot.decideThrottleAction(
            'tactical',
            turretId,
            {
              tick: sim.tick,
              tide: 10,
              hitstopMs: 0,
              hp: sim.hp,
              maxHp: sim.maxHp,
              hasEngageable: true,
              ashers: [
                makeAsher({
                  id: target.id,
                  kind: 'ash-dragger',
                  simX: target.x,
                  simY: target.y,
                  hp: target.hp,
                  maxHp: target.maxHp,
                }),
              ],
              turret: {
                heat: sim.turret.heat,
                maxHeat: sim.turret.spec.maxHeat,
                overheated: sim.turret.overheated,
                throttleTier: sim.turret.throttleTier,
                inRedlineZone: sim.turret.inRedlineZone,
              },
            },
            ctrl,
            cardIds,
          );
          let nextTier = sim.turret.throttleTier;
          if (decision.action === 'up') nextTier = Math.min(3, nextTier + 1) as 0 | 1 | 2 | 3;
          else if (decision.action === 'down') nextTier = Math.max(0, nextTier - 1) as 0 | 1 | 2 | 3;
          const heatBefore = sim.turret.heat;
          const shotsBefore = sim.turret.shotsFired;
          stepSim(sim, {
            aimX: target.x,
            aimY: target.y,
            holdFire: !decision.holdFire,
            throttleTier: nextTier,
          });
          if (sim.turret.shotsFired > shotsBefore) {
            totalShots += 1;
            if (heatBefore / sim.turret.spec.maxHeat >= 0.7 - 1e-9) {
              redlineShots += 1;
            }
          }
          if (sim.turret.overheated && !prevOh) overheats += 1;
          prevOh = sim.turret.overheated;
          if (sim.turret.inRedlineZone) redlineTicks += 1;
        }
        return {
          overheats,
          redlineRatio: redlineTicks / totalTicks,
          totalShots,
          redlineShots,
          totalDamage: initialHp - target.hp,
        };
      };

      for (const turretId of [
        'ashrain',
        'cinderlob',
        'ridgebreaker',
        'tidereel',
        'mawbore',
        'ashlance',
      ] as const) {
        const base = runExpansionHeatTrial(turretId, []);
        // dev-cards@919d0f7 / a17258d / audit-fix excluded cinderlob, mawbore & ridgebreaker from #22 chassis-redline-governor
        if (turretId !== 'cinderlob' && turretId !== 'mawbore' && turretId !== 'ridgebreaker') {
          const gov = runExpansionHeatTrial(turretId, ['chassis-redline-governor']);
          expect(gov.overheats, `${turretId} overheated with redline-governor`).toBe(0);
          expect(gov.redlineRatio, `${turretId} should cruise Redline with redline-governor`).toBeGreaterThan(0.45);
          expect(
            gov.redlineShots,
            `${turretId} + #22 must fire real Redline shots (got ${gov.redlineShots}/${gov.totalShots})`,
          ).toBeGreaterThanOrEqual(Math.ceil(gov.totalShots * 0.35));
          expect(
            gov.totalDamage,
            `${turretId} + #22 must not suffer sub-Redline DPS collapse (${gov.totalDamage.toFixed(0)} vs base ${base.totalDamage.toFixed(0)})`,
          ).toBeGreaterThan(base.totalDamage * 0.88);

          const surgeGov = runExpansionHeatTrial(turretId, [
            'chassis-gearshift-surge',
            'chassis-redline-governor',
          ]);
          expect(surgeGov.overheats, `${turretId} overheated with #21 + #22`).toBe(0);
          expect(
            surgeGov.redlineRatio,
            `${turretId} + #21 + #22 Redline collapsed (${(surgeGov.redlineRatio * 100).toFixed(1)}%)`,
          ).toBeGreaterThan(0.4);
          expect(
            surgeGov.redlineShots,
            `${turretId} + #21 + #22 must fire Redline shots (${surgeGov.redlineShots}/${surgeGov.totalShots})`,
          ).toBeGreaterThan(0);
        }

        const combo = runExpansionHeatTrial(turretId, [
          'chassis-gearshift-surge',
          'chassis-shoulder-autocannon',
        ]);
        expect(combo.overheats, `${turretId} overheated with gearshift-surge + shoulder-autocannon`).toBe(0);
        expect(combo.redlineRatio, `${turretId} + #21 + #55 should sustain Redline`).toBeGreaterThan(0.35);
      }

      // Anti-synergy: avoid picking chassis-redline-governor when already holding chassis-cold-bore-chamber
      const idx = bot.selectUpgradeChoiceIndex(
        'tactical',
        'ashrain',
        [
          { id: 'chassis-redline-governor', name: '红线稳压阀', kind: 'rule_card' },
          { id: 'ballistics-arc-conductor', name: '导弧磁锚', kind: 'rule_card' },
        ],
        { hp: 120, maxHp: 120, tide: 8, appliedCardIds: ['chassis-cold-bore-chamber'] },
      );
      expect(idx).toBe(1);
    });

    it('[R30-4 / R36-5 / R39-4] tactical drafting ranks feed-servo above cooling-fins (+1.7%/+4) and prefers cooling-fins over barrel-rifling on heavy-heat cannons, while piercing aim sweeps 3-ray 23-deg trifurcate fan', () => {
      // 1. feed-servo (76) outranks cooling-fins on all turrets; Commit 4G (5052883) buffed cooling-fins (+1.7%/+4)
      //    so heavy-heat cannons (75) prefer it over barrel-rifling (74), while light turrets (70) still prefer barrel-rifling.
      for (const turretId of ['ridgebreaker', 'tidereel', 'cinderlob', 'ashrain'] as const) {
        const pickServo = bot.selectUpgradeChoiceIndex(
          'tactical',
          turretId,
          [
            { id: 'tuning-cooling-fins', name: '散热扩容', kind: 'field_tuning' },
            { id: 'tuning-feed-servo', name: '供弹伺服', kind: 'field_tuning' },
          ],
          { hp: 100, maxHp: 100, tide: 8, appliedCardIds: [] },
        );
        expect(pickServo, `${turretId} should prefer feed-servo over cooling-fins`).toBe(1);

        const pickRifling = bot.selectUpgradeChoiceIndex(
          'tactical',
          turretId,
          [
            { id: 'tuning-cooling-fins', name: '散热扩容', kind: 'field_tuning' },
            { id: 'tuning-barrel-rifling', name: '膛线精校', kind: 'field_tuning' },
          ],
          { hp: 100, maxHp: 100, tide: 8, appliedCardIds: [] },
        );
        const expectedIdx = turretId === 'ashrain' ? 1 : 0;
        expect(
          pickRifling,
          `${turretId} Commit-4G cooling-fins vs barrel-rifling preference`,
        ).toBe(expectedIdx);
      }

      // 2. Verify live 6-hit base pierce depth on BOTH ridgebreaker & ashlance (src/data/turrets.ts pierce=6):
      //    Left column (x=170) has 5 draggers + a 6th-position backline ember-spitter (only scored if maxHitsPerRay >= 6);
      //    Right column (x=370) has 5 draggers + a closer weight tie-breaker? Specifically:
      //    Left ray straight along x=200 (angle -100deg) has 5 draggers + 6th-position ember-spitter (+3.4 wt)
      //    Right ray along x=340 has 5 draggers + 1 slightly higher-value husk (total 5 hits, no 6th hit).
      const col6Scene = [
        // Right ray (smaller IDs 1..5 so tie-breaker never favors left): 5 hits including 2nd-hit slag-carapace (+0.8)
        makeAsher({ id: 1, kind: 'ash-dragger', simX: 310, simY: 660 }),
        makeAsher({ id: 2, kind: 'slag-carapace', simX: 326, simY: 580 }),
        makeAsher({ id: 3, kind: 'ash-dragger', simX: 342, simY: 500 }),
        makeAsher({ id: 4, kind: 'ash-dragger', simX: 358, simY: 420 }),
        makeAsher({ id: 5, kind: 'ash-dragger', simX: 374, simY: 340 }),
        // Left ray (IDs 101..106): 5 plain draggers + 6th-position ember-spitter (+3.4, ONLY scored if maxHitsPerRay >= 6)
        makeAsher({ id: 101, kind: 'ash-dragger', simX: 230, simY: 660 }),
        makeAsher({ id: 102, kind: 'ash-dragger', simX: 214, simY: 580 }),
        makeAsher({ id: 103, kind: 'ash-dragger', simX: 198, simY: 500 }),
        makeAsher({ id: 104, kind: 'ash-dragger', simX: 182, simY: 420 }),
        makeAsher({ id: 105, kind: 'ash-dragger', simX: 166, simY: 340 }),
        makeAsher({ id: 106, kind: 'ember-spitter', simX: 150, simY: 260 }),
      ];
      for (const turretId of ['ridgebreaker', 'ashlance'] as const) {
        // Without trifurcate (pierce=6): left 6-hit ray (includes 6th-pos ember-spitter) MUST beat right 5-hit ray
        const aim6 = bot.decideAim('tactical', turretId, col6Scene, []);
        expect(aim6.aimX, `${turretId} base pierce=6 should score 6th-hit left column`).toBeLessThan(250);
        // With trifurcate (pierce 6->5): 6th-pos spitter is dropped, so right 5-hit ray (+0.8 slag-carapace) wins!
        const aim5 = bot.decideAim('tactical', turretId, col6Scene, ['ballistics-trifurcate-prism']);
        expect(aim5.aimX, `${turretId} trifurcate pierce=5 should drop 6th-hit spitter`).toBeGreaterThan(290);
      }

      // 3. With ballistics-trifurcate-prism (3 rays, 23 deg fan, 6->5 pierce), ridgebreaker pivots from a
      //    single 3-deep right column (+31 deg, collinear from turret) to the center of a 3-lane 23-deg fan!
      const centerTarget = makeAsher({ id: 1, kind: 'ember-spitter', simX: 270, simY: 460 });
      const leftWing = makeAsher({ id: 2, kind: 'ember-spitter', simX: 190, simY: 468 });
      const rightWing = makeAsher({ id: 3, kind: 'ember-spitter', simX: 350, simY: 468 });
      // Narrow far-right column along +31 deg ray (x = 270 + 0.6*(860-y)), outside rightWing's +23 deg wing
      const colFront = makeAsher({ id: 4, kind: 'ash-dragger', simX: 420, simY: 610 });
      const colMid = makeAsher({ id: 5, kind: 'ash-dragger', simX: 450, simY: 560 });
      const colBack = makeAsher({ id: 6, kind: 'ember-spitter', simX: 480, simY: 510 });
      const fanScene = [centerTarget, leftWing, rightWing, colFront, colMid, colBack];

      const aimSingle = bot.decideAim('tactical', 'ridgebreaker', fanScene, []);
      expect(aimSingle.aimX).toBeGreaterThan(400);
      const aimTri = bot.decideAim('tactical', 'ridgebreaker', fanScene, ['ballistics-trifurcate-prism']);
      expect(aimTri.aimX).toBeGreaterThan(240);
      expect(aimTri.aimX).toBeLessThan(300);

      // 4. [R31-3] Non-vacuous per-ray blocksLinePierce inside 23-deg (±11.5-deg) trifurcate fan:
      //    Center ray (0 deg from turret (270,860)) is blocked by shielded slag-aegis (270,560) hiding 3 spitters behind it;
      //    Left (-11.5 deg) & right (+11.5 deg) wing rays at r=360 & r=460 hit unblocked spitters:
      //    sin(11.5 deg)=0.19937, cos(11.5 deg)=0.97992 -> dx=±72 (r=360, y=507) & dx=±92 (r=460, y=409).
      //    A separate +32 deg far-right column (2 spitters, outside any ±11.5 deg wing of center) beats center-only
      //    (blocked at slag-aegis) yet LOSES when both unblocked ±11.5 deg wings score through!
      const shieldedCenter = makeAsher({
        id: 301,
        kind: 'slag-aegis',
        simX: 270,
        simY: 560,
        hp: 42,
        maxHp: 42,
        shield: 155,
      });
      const blockedBack1 = makeAsher({ id: 302, kind: 'ember-spitter', simX: 270, simY: 420 });
      const blockedBack2 = makeAsher({ id: 303, kind: 'ember-spitter', simX: 270, simY: 320 });
      const blockedBack3 = makeAsher({ id: 304, kind: 'ember-spitter', simX: 270, simY: 240 });
      const wingLeft1 = makeAsher({ id: 305, kind: 'ember-spitter', simX: 198, simY: 507 });
      const wingLeft2 = makeAsher({ id: 306, kind: 'ember-spitter', simX: 178, simY: 409 });
      const wingRight1 = makeAsher({ id: 307, kind: 'ember-spitter', simX: 342, simY: 507 });
      const wingRight2 = makeAsher({ id: 308, kind: 'ember-spitter', simX: 362, simY: 409 });
      // Far-right +32 deg unblocked decoy column (sin 32=0.530, cos 32=0.848 -> r=320: (440,589), r=410: (487,512))
      const farRight1 = makeAsher({ id: 309, kind: 'ember-spitter', simX: 440, simY: 589 });
      const farRight2 = makeAsher({ id: 310, kind: 'ember-spitter', simX: 487, simY: 512 });

      // (a) With center blocked but BOTH ±11.5 deg wings unblocked: fan aim locks onto center (x≈270)
      //     strictly because wing rays score 4 unblocked wing spitters (fails if wing scoring is broken!).
      const aegisOpenWingsAim = bot.decideAim(
        'tactical',
        'ridgebreaker',
        [
          shieldedCenter,
          blockedBack1,
          blockedBack2,
          blockedBack3,
          wingLeft1,
          wingLeft2,
          wingRight1,
          wingRight2,
          farRight1,
          farRight2,
        ],
        ['ballistics-trifurcate-prism'],
      );
      expect(aegisOpenWingsAim.aimX).toBeGreaterThan(245);
      expect(aegisOpenWingsAim.aimX).toBeLessThan(295);

      // (b) Block BOTH wing rays with front slag-aegis shields at r=260 along ±11.5 deg ((218,605) & (322,605)):
      //     now all 3 center-fan rays are blocked before reaching their spitters -> bot MUST pivot to far-right +32 deg decoy!
      const shieldWingLeft = makeAsher({
        id: 311,
        kind: 'slag-aegis',
        simX: 218,
        simY: 605,
        hp: 42,
        maxHp: 42,
        shield: 155,
      });
      const shieldWingRight = makeAsher({
        id: 312,
        kind: 'slag-aegis',
        simX: 322,
        simY: 605,
        hp: 42,
        maxHp: 42,
        shield: 155,
      });
      const aegisBlockedWingsAim = bot.decideAim(
        'tactical',
        'ridgebreaker',
        [
          shieldedCenter,
          blockedBack1,
          blockedBack2,
          blockedBack3,
          shieldWingLeft,
          wingLeft1,
          wingLeft2,
          shieldWingRight,
          wingRight1,
          wingRight2,
          farRight1,
          farRight2,
        ],
        ['ballistics-trifurcate-prism'],
      );
      expect(aegisBlockedWingsAim.aimX).toBeGreaterThan(410);
    });
  });

  describe('19. R31 4-Category Audit Regression Tests (R31-1..R31-5)', () => {
    const bot = createBotPolicyRuntime(readLiveBotCardConstants());

    it('[R31-1] tactical-v2 reserves heat-on-hit margin for #8 scorch-hexer (+9) and flare-skitter (+10), preventing overheats across all 6 turrets + #22 and base ridgebreaker vs 2 scorch-hexers', () => {
      const runScorchHexerTrial = (
        turretId: TurretId,
        cardIds: readonly string[],
        hexerCount: number,
        initialHexerCd = 60,
      ): number => {
        const def = TURRET_BY_ID[turretId];
        const adapted = turretDefToCreateSimOptions(def);
        const sim = createSimState(20261129, {
          ...adapted,
          enableUpgrades: false,
          maxHp: adapted.maxHp * 20,
          upgradeCards: ALL_UPGRADE_CARDS,
        });
        sim.tide = 7;
        for (const id of cardIds) {
          expect(applyUpgradeCard(sim, id, ALL_UPGRADE_CARDS), `apply ${id}`).toBe(true);
        }
        const frontTarget = spawnAsherFromSpec(
          sim,
          {
            id: 'ash-dragger',
            name: '前排灰者',
            archetype: 'crawler',
            maxHp: 5_000_000,
            maxShield: 0,
            armor: 0,
            speed: 0,
            radius: 20,
            contactDamage: 0,
            reward: 0,
            kbResist: 1,
          },
          TURRET_X,
          [],
          560,
        );
        const hexerSpec = makeDataAsherSpec('scorch-hexer', 1);
        const hexers = [];
        for (let k = 0; k < hexerCount; k += 1) {
          const h = spawnAsherFromSpec(
            sim,
            { ...hexerSpec, maxHp: 5_000_000, speed: 0 },
            k % 2 === 0 ? 110 + k * 25 : 430 - k * 25,
            [],
            415,
          );
          // Stagger or align cooldowns to test simultaneous spit spikes
          h.rangedCooldownTicks = initialHexerCd + k * 4;
          hexers.push(h);
        }
        const ctrl = bot.createControllerState();
        let overheats = 0;
        let prevOh = false;
        for (let t = 0; t < 1_200; t += 1) {
          const snapshots = [
            makeAsher({
              id: frontTarget.id,
              kind: 'ash-dragger',
              simX: frontTarget.x,
              simY: frontTarget.y,
              hp: frontTarget.hp,
              maxHp: frontTarget.maxHp,
            }),
            ...hexers.map((h) =>
              makeAsher({
                id: h.id,
                kind: 'scorch-hexer',
                simX: h.x,
                simY: h.y,
                hp: h.hp,
                maxHp: h.maxHp,
              }),
            ),
          ];
          const decision = bot.decideThrottleAction(
            'tactical',
            turretId,
            {
              tick: sim.tick,
              tide: 7,
              hitstopMs: 0,
              hp: sim.hp,
              maxHp: sim.maxHp,
              hasEngageable: true,
              ashers: snapshots,
              turret: {
                heat: sim.turret.heat,
                maxHeat: sim.turret.spec.maxHeat,
                overheated: sim.turret.overheated,
                throttleTier: sim.turret.throttleTier,
                inRedlineZone: sim.turret.inRedlineZone,
              },
            },
            ctrl,
            cardIds,
          );
          let nextTier = sim.turret.throttleTier;
          if (decision.action === 'up') nextTier = Math.min(3, nextTier + 1) as 0 | 1 | 2 | 3;
          else if (decision.action === 'down') nextTier = Math.max(0, nextTier - 1) as 0 | 1 | 2 | 3;
          // Aim at frontTarget so scorch-hexers remain alive and repeatedly spit +9 heat
          stepSim(sim, {
            aimX: frontTarget.x,
            aimY: frontTarget.y,
            holdFire: !decision.holdFire,
            throttleTier: nextTier,
          });
          if (sim.turret.overheated && !prevOh) overheats += 1;
          prevOh = sim.turret.overheated;
        }
        return overheats;
      };

      for (const turretId of [
        'ashrain',
        'ashlance',
        'tidereel',
      ] as const) {
        expect(
          runScorchHexerTrial(turretId, ['chassis-redline-governor'], 1),
          `${turretId} + #22 overheated vs 1 parked scorch-hexer`,
        ).toBe(0);
      }
      expect(
        runScorchHexerTrial('mawbore', [], 1),
        'mawbore overheated vs 1 parked scorch-hexer',
      ).toBe(0);
      expect(
        runScorchHexerTrial('cinderlob', [], 1),
        'cinderlob overheated vs 1 parked scorch-hexer',
      ).toBe(0);
      expect(
        runScorchHexerTrial('ridgebreaker', [], 2),
        'cardless ridgebreaker overheated vs 2 parked scorch-hexers',
      ).toBe(0);
      // Reviewer R1 phase-sweep regressions: +9 scorch-hexer spit must NEVER forge a barrel shot / lock inSafeMidReload
      expect(
        runScorchHexerTrial('mawbore', ['chassis-gearshift-surge'], 1, 157),
        'mawbore + #21 overheated vs scorch-hexer cd=157',
      ).toBe(0);
      expect(
        runScorchHexerTrial('ashrain', ['chassis-gearshift-surge', 'chassis-redline-governor'], 1, 139),
        'ashrain + #21 + #22 overheated vs scorch-hexer cd=139',
      ).toBe(0);
      expect(
        runScorchHexerTrial('cinderlob', ['chassis-gearshift-surge'], 1, 16),
        'cinderlob + #21 overheated vs scorch-hexer cd=16',
      ).toBe(0);

      // Scorch-hexer +9 spit pushing heat>=55% must NOT falsely arm #16 emergency-purge-shield
      const hexerArmCtrl = bot.createControllerState();
      const hexerSnapshot = makeAsher({ id: 901, kind: 'scorch-hexer', simX: 110, simY: 415 });
      bot.decideThrottleAction(
        'tactical',
        'mawbore',
        {
          tick: 29,
          tide: 7,
          hitstopMs: 0,
          hp: 90,
          maxHp: 138,
          hasEngageable: true,
          ashers: [hexerSnapshot],
          turret: { heat: 48.6, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: false },
        },
        hexerArmCtrl,
        ['survival-emergency-purge-shield'],
      );
      bot.decideThrottleAction(
        'tactical',
        'mawbore',
        {
          tick: 30,
          tide: 7,
          hitstopMs: 0,
          hp: 90,
          maxHp: 138,
          hasEngageable: true,
          ashers: [hexerSnapshot],
          turret: { heat: 57.3, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: false },
        },
        hexerArmCtrl,
        ['survival-emergency-purge-shield'],
      );
      expect(hexerArmCtrl.ventBarrierArmed).toBe(false);

      // Approaching flare-skitter (+10 heat on breach) must also lower safeCeiling by >= 0.10
      const ctrlNoSkitter = bot.createControllerState();
      const ctrlWithSkitter = bot.createControllerState();
      const decNoSkitter = bot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          tick: 100,
          tide: 9,
          hitstopMs: 0,
          hp: 100,
          maxHp: 116,
          hasEngageable: true,
          ashers: [makeAsher({ id: 1, kind: 'ash-dragger', simY: 360 })],
          turret: { heat: 60, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: false },
        },
        ctrlNoSkitter,
        [],
      );
      const decWithSkitter = bot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          tick: 100,
          tide: 9,
          hitstopMs: 0,
          hp: 100,
          maxHp: 116,
          hasEngageable: true,
          ashers: [makeAsher({ id: 2, kind: 'flare-skitter', simY: 660 })],
          turret: { heat: 60, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: false },
        },
        ctrlWithSkitter,
        [],
      );
      expect(decNoSkitter.safeCeiling - decWithSkitter.safeCeiling).toBeGreaterThanOrEqual(0.1);
    });

    it('[R31-2] fixes #07 cold-bore <25% shot hit rate (>=75%), #21 gearshift-surge Redline uptime on cinderlob, and #16 unarmed external-heat false latch', () => {
      // Part A: #07 cold-bore-chamber (<25% cold threshold in 97a57cc) hits >=75% cold shots on eligible heavy cannons
      const coldBoreExcluded =
        readLiveBotCardConstants().cardExcludedTurrets['chassis-cold-bore-chamber'] ?? [];
      const eligibleHeavyTurrets = (['ridgebreaker', 'mawbore', 'cinderlob'] as const).filter(
        (tid) => !coldBoreExcluded.includes(tid),
      );
      expect(
        eligibleHeavyTurrets.length,
        '#07 cold-bore Part A must exercise >= 2 eligible heavy cannons (non-vacuous)',
      ).toBeGreaterThanOrEqual(2);
      for (const turretId of eligibleHeavyTurrets) {
        const def = TURRET_BY_ID[turretId];
        const adapted = turretDefToCreateSimOptions(def);
        const sim = createSimState(20261129, {
          ...adapted,
          enableUpgrades: false,
          maxHp: adapted.maxHp * 20,
        });
        expect(applyUpgradeCard(sim, 'chassis-cold-bore-chamber')).toBe(true);
        const target = spawnAsherFromSpec(
          sim,
          {
            id: 'ash-dragger',
            name: '冷膛靶',
            archetype: 'crawler',
            maxHp: 5_000_000,
            maxShield: 0,
            armor: 0,
            speed: 0,
            radius: 20,
            contactDamage: 0,
            reward: 0,
            kbResist: 1,
          },
          TURRET_X,
          [],
          400,
        );
        const ctrl = bot.createControllerState();
        let overheats = 0;
        let prevOh = false;
        let totalShots = 0;
        let coldShots = 0;
        let tier0Ticks = 0;
        for (let t = 0; t < 1_800; t += 1) {
          const dec = bot.decideThrottleAction(
            'tactical',
            turretId,
            {
              tick: sim.tick,
              tide: 5,
              hitstopMs: 0,
              hp: sim.hp,
              maxHp: sim.maxHp,
              hasEngageable: true,
              ashers: [
                makeAsher({
                  id: target.id,
                  kind: 'ash-dragger',
                  simX: target.x,
                  simY: target.y,
                  hp: target.hp,
                  maxHp: target.maxHp,
                }),
              ],
              turret: {
                heat: sim.turret.heat,
                maxHeat: sim.turret.spec.maxHeat,
                overheated: sim.turret.overheated,
                throttleTier: sim.turret.throttleTier,
                inRedlineZone: sim.turret.inRedlineZone,
              },
            },
            ctrl,
            ['chassis-cold-bore-chamber'],
          );
          let nextTier = sim.turret.throttleTier;
          if (dec.action === 'up') nextTier = Math.min(3, nextTier + 1) as 0 | 1 | 2 | 3;
          else if (dec.action === 'down') nextTier = Math.max(0, nextTier - 1) as 0 | 1 | 2 | 3;
          const heatBefore = sim.turret.heat;
          const shotsBefore = sim.turret.shotsFired;
          stepSim(sim, {
            aimX: target.x,
            aimY: target.y,
            holdFire: !dec.holdFire,
            throttleTier: nextTier,
          });
          if (sim.turret.shotsFired > shotsBefore) {
            totalShots += 1;
            const liveColdThresholdRatio = bot.COLD_BORE_CONSTANTS.coldBoreColdThreshold / 100;
            if (heatBefore / sim.turret.spec.maxHeat <= liveColdThresholdRatio + 1e-9) {
              coldShots += 1;
            }
          }
          if (sim.turret.throttleTier === 0) tier0Ticks += 1;
          if (sim.turret.overheated && !prevOh) overheats += 1;
          prevOh = sim.turret.overheated;
        }
        expect(overheats, `${turretId} + #07 overheated`).toBe(0);
        expect(totalShots, `${turretId} + #07 fired too few shots`).toBeGreaterThanOrEqual(20);
        expect(
          coldShots / totalShots,
          `${turretId} + #07 cold-bore hit rate too low (${coldShots}/${totalShots})`,
        ).toBeGreaterThanOrEqual(0.75);
        expect(tier0Ticks / 1_800, `${turretId} + #07 Tier-0 starvation`).toBeLessThanOrEqual(0.62);
      }

      // Part B: #21 gearshift-surge alone on cinderlob maintains Redline >= 50% and fires Redline shots (not 34%/0 shots)
      {
        const adapted = turretDefToCreateSimOptions(TURRET_BY_ID.cinderlob);
        const sim = createSimState(20261129, {
          ...adapted,
          enableUpgrades: false,
          maxHp: adapted.maxHp * 20,
          upgradeCards: ALL_UPGRADE_CARDS,
        });
        expect(applyUpgradeCard(sim, 'chassis-gearshift-surge', ALL_UPGRADE_CARDS)).toBe(true);
        const target = spawnAsherFromSpec(
          sim,
          {
            id: 'ash-dragger',
            name: '脉涌靶',
            archetype: 'crawler',
            maxHp: 5_000_000,
            maxShield: 0,
            armor: 0,
            speed: 0,
            radius: 20,
            contactDamage: 0,
            reward: 0,
            kbResist: 1,
          },
          TURRET_X,
          [],
          360,
        );
        const ctrl = bot.createControllerState();
        let overheats = 0;
        let prevOh = false;
        let redlineTicks = 0;
        let redlineShots = 0;
        for (let t = 0; t < 1_800; t += 1) {
          const dec = bot.decideThrottleAction(
            'tactical',
            'cinderlob',
            {
              tick: sim.tick,
              tide: 8,
              hitstopMs: 0,
              hp: sim.hp,
              maxHp: sim.maxHp,
              hasEngageable: true,
              ashers: [
                makeAsher({
                  id: target.id,
                  kind: 'ash-dragger',
                  simX: target.x,
                  simY: target.y,
                  hp: target.hp,
                  maxHp: target.maxHp,
                }),
              ],
              turret: {
                heat: sim.turret.heat,
                maxHeat: sim.turret.spec.maxHeat,
                overheated: sim.turret.overheated,
                throttleTier: sim.turret.throttleTier,
                inRedlineZone: sim.turret.inRedlineZone,
              },
            },
            ctrl,
            ['chassis-gearshift-surge'],
          );
          let nextTier = sim.turret.throttleTier;
          if (dec.action === 'up') nextTier = Math.min(3, nextTier + 1) as 0 | 1 | 2 | 3;
          else if (dec.action === 'down') nextTier = Math.max(0, nextTier - 1) as 0 | 1 | 2 | 3;
          const heatBefore = sim.turret.heat;
          const shotsBefore = sim.turret.shotsFired;
          stepSim(sim, {
            aimX: target.x,
            aimY: target.y,
            holdFire: !dec.holdFire,
            throttleTier: nextTier,
          });
          if (sim.turret.shotsFired > shotsBefore && heatBefore / sim.turret.spec.maxHeat >= 0.7 - 1e-9) {
            redlineShots += 1;
          }
          if (sim.turret.inRedlineZone) redlineTicks += 1;
          if (sim.turret.overheated && !prevOh) overheats += 1;
          prevOh = sim.turret.overheated;
        }
        expect(overheats).toBe(0);
        expect(redlineTicks / 1_800).toBeGreaterThanOrEqual(0.5);
        expect(redlineShots).toBeGreaterThanOrEqual(8);
      }

      // Part C: #16 survival-emergency-purge-shield MUST NOT waste ceasefire ticks or falsely latch
      //         ventBarrierGrantedTide when external heat pushes heat>=56% while ventBarrierArmed===false,
      //         AND MUST still vent & earn >=20 barrier once barrel firing genuinely arms ventBarrierArmed!
      {
        const adapted = turretDefToCreateSimOptions(TURRET_BY_ID.ashrain);
        const sim = createSimState(20261129, {
          ...adapted,
          enableUpgrades: false,
        });
        expect(applyUpgradeCard(sim, 'survival-emergency-purge-shield')).toBe(true);
        sim.hp = Math.round(sim.maxHp * 0.6);
        const target = spawnAsherFromSpec(
          sim,
          {
            id: 'ash-dragger',
            name: '泄压靶',
            archetype: 'crawler',
            maxHp: 5_000_000,
            maxShield: 0,
            armor: 0,
            speed: 0,
            radius: 20,
            contactDamage: 0,
            reward: 0,
            kbResist: 1,
          },
          TURRET_X,
          [],
          340,
        );
        const ctrl = bot.createControllerState();
        const cards = ['survival-emergency-purge-shield'] as const;
        // Step 5 warm ticks at low heat so controller is tracking live 60Hz combat (ventBarrierArmed=false)
        for (let t = 0; t < 5; t += 1) {
          const dec = bot.decideThrottleAction(
            'tactical',
            'ashrain',
            {
              tick: sim.tick,
              tide: 1,
              hitstopMs: 0,
              hp: sim.hp,
              maxHp: sim.maxHp,
              hasEngageable: true,
              ashers: [makeAsher({ id: target.id, simX: target.x, simY: target.y, hp: target.hp, maxHp: target.maxHp })],
              turret: {
                heat: sim.turret.heat,
                maxHeat: sim.turret.spec.maxHeat,
                overheated: sim.turret.overheated,
                throttleTier: sim.turret.throttleTier,
                inRedlineZone: sim.turret.inRedlineZone,
              },
            },
            ctrl,
            cards,
          );
          stepSim(sim, { aimX: target.x, aimY: target.y, holdFire: !dec.holdFire, throttleTier: 0 });
        }
        expect(sim.cardMods.ventBarrierArmed).toBe(false);
        // External heat flare pushes turret heat straight to 58 without barrel firing (sim.cardMods.ventBarrierArmed stays false)
        sim.turret.heat = 58;
        const unarmedDec = bot.decideThrottleAction(
          'tactical',
          'ashrain',
          {
            tick: sim.tick,
            tide: 1,
            hitstopMs: 0,
            hp: sim.hp,
            maxHp: sim.maxHp,
            hasEngageable: true,
            ashers: [makeAsher({ id: target.id, simX: target.x, simY: target.y, hp: target.hp, maxHp: target.maxHp })],
            turret: {
              heat: sim.turret.heat,
              maxHeat: sim.turret.spec.maxHeat,
              overheated: sim.turret.overheated,
              throttleTier: sim.turret.throttleTier,
              inRedlineZone: sim.turret.inRedlineZone,
            },
          },
          ctrl,
          cards,
        );
        expect(unarmedDec.holdFire, 'must NOT start unarmed vent cycle on external heat spike').toBe(false);
        expect(ctrl.ventBarrierGrantedTide, 'must NOT falsely latch Tide 1 as granted').not.toBe(1);

        // Now continue normal firing so real barrel shots arm ventBarrierArmed=true -> bot vents and earns >=20 barrier!
        let peakBarrier = 0;
        for (let t = 0; t < 400; t += 1) {
          const dec = bot.decideThrottleAction(
            'tactical',
            'ashrain',
            {
              tick: sim.tick,
              tide: 1,
              hitstopMs: 0,
              hp: sim.hp,
              maxHp: sim.maxHp,
              hasEngageable: true,
              ashers: [makeAsher({ id: target.id, simX: target.x, simY: target.y, hp: target.hp, maxHp: target.maxHp })],
              turret: {
                heat: sim.turret.heat,
                maxHeat: sim.turret.spec.maxHeat,
                overheated: sim.turret.overheated,
                throttleTier: sim.turret.throttleTier,
                inRedlineZone: sim.turret.inRedlineZone,
              },
            },
            ctrl,
            cards,
          );
          let nextTier = sim.turret.throttleTier;
          if (dec.action === 'up') nextTier = Math.min(3, nextTier + 1) as 0 | 1 | 2 | 3;
          else if (dec.action === 'down') nextTier = Math.max(0, nextTier - 1) as 0 | 1 | 2 | 3;
          stepSim(sim, { aimX: target.x, aimY: target.y, holdFire: !dec.holdFire, throttleTier: nextTier });
          if (sim.cardMods.ventBarrierHp > peakBarrier) {
            peakBarrier = sim.cardMods.ventBarrierHp;
          }
        }
        expect(peakBarrier, 'must earn >=20 ventBarrierHp once barrel shots arm #16').toBeGreaterThanOrEqual(20);
      }
    });

    it('[R31-5 / R32-5] cli.ts and meta-seed.ts match live MetaProgressionStore.buildSimOptions() & resolveUnlockedUpgradeCards() pool sizes', () => {
      const defaultPayload = buildPlaytestMetaStoragePayload('ashrain');
      const allPayload = buildPlaytestMetaStoragePayload('ashrain', { unlockAllCards: true });

      const makeMemStorage = (payload: ReturnType<typeof buildPlaytestMetaStoragePayload>): StorageLike => {
        const map = new Map<string, string>([
          [payload.primaryKey, payload.serializedEnvelope],
          [payload.backupKey, payload.serializedEnvelope],
        ]);
        return {
          getItem: (key) => map.get(key) ?? null,
          setItem: (key, val) => {
            map.set(key, val);
          },
          removeItem: (key) => {
            map.delete(key);
          },
        };
      };

      const defaultLoad = loadMetaSave(makeMemStorage(defaultPayload));
      const allLoad = loadMetaSave(makeMemStorage(allPayload));
      const defaultResolved = resolveUnlockedUpgradeCards(
        defaultLoad.data.unlockedCardIds,
        ALL_IMPLEMENTED_UPGRADE_CARDS,
      );
      const allResolved = resolveUnlockedUpgradeCards(
        allLoad.data.unlockedCardIds,
        ALL_IMPLEMENTED_UPGRADE_CARDS,
      );

      // Live MetaProgressionStore.buildSimOptions() defaults to ALL_IMPLEMENTED_UPGRADE_CARDS since main@59544e9
      const defaultStore = new MetaProgressionStore(makeMemStorage(defaultPayload));
      const allStore = new MetaProgressionStore(makeMemStorage(allPayload));
      const defaultSimOpts = defaultStore.buildSimOptions();
      const allSimOpts = allStore.buildSimOptions();

      const totalImplemented = ALL_IMPLEMENTED_UPGRADE_CARDS.length;
      const expectedDefault = totalImplemented - META_GATED_CARD_IDS.size;
      expect(defaultResolved.length).toBe(expectedDefault);
      expect(allResolved.length).toBe(totalImplemented);
      expect(defaultSimOpts.upgradeCards?.length).toBe(expectedDefault);
      expect(allSimOpts.upgradeCards?.length).toBe(totalImplemented);

      const expectedStarterBase = IMPLEMENTED_UPGRADE_CARDS.filter(
        (card) => !META_GATED_CARD_IDS.has(card.id),
      ).length;
      expect(LIVE_CARD_POOL_COUNTS.baseCardCount).toBe(IMPLEMENTED_UPGRADE_CARDS.length);
      expect(LIVE_CARD_POOL_COUNTS.starterBaseCardCount).toBe(expectedStarterBase);
      expect(LIVE_CARD_POOL_COUNTS.gatedCardCount).toBe(META_GATED_CARD_IDS.size);
      expect(LIVE_CARD_POOL_COUNTS.expansionCardCount).toBe(EXPANSION_IMPLEMENTED_CARDS.length);
      expect(LIVE_CARD_POOL_COUNTS.defaultPoolSize).toBe(expectedDefault);
      expect(LIVE_CARD_POOL_COUNTS.fullPoolSize).toBe(totalImplemented);
      const usageText = formatCliUsage();
      const defaultRatio = `${expectedDefault}/${totalImplemented}`;
      const allRatio = `${totalImplemented}/${totalImplemented}`;
      expect(usageText).toContain(
        `Unlock all ${IMPLEMENTED_UPGRADE_CARDS.length} base meta cards -> ${allRatio} live pool (default: ${expectedStarterBase} starter base + ${EXPANSION_IMPLEMENTED_CARDS.length} expansion = ${defaultRatio} pool)`,
      );
      const metaSeedSrc = readFileSync(join(getProjectRoot(), 'tools', 'playtest', 'meta-seed.ts'), 'utf8');
      // Verify meta-seed.ts no longer claims AshtideScene manually appends Batch 1 cards (main@59544e9 SSOT)
      expect(metaSeedSrc).not.toContain('once AshtideScene appends');
    });

    it('[R8-C1-2] bot-policy aligns Ashencrown engage floor & law-form activation with live getBossEngageY across radii and non-Law Bosses', () => {
      const liveAshenY = getBossEngageY({
        isBoss: true,
        tidebringerId: 'tidebringer-ashencrown',
        formIndex: 1,
        radius: 51,
      });
      expect(liveAshenY).toBe(181);
      const ashenBase = makeAsher({
        id: 950,
        kind: 'tidebringer-ashencrown',
        name: '终烬执潮者',
        isBoss: true,
        formIndex: 1,
        simY: liveAshenY,
        radius: 51,
      });
      // Exact 180 vs 181 boundary for live Ashencrown radius 51
      expect(bot.isEngageableAsher({ ...ashenBase, simY: liveAshenY - 1 })).toBe(false);
      expect(bot.isEngageableAsher({ ...ashenBase, simY: liveAshenY })).toBe(true);

      // Dynamic radius parity with live getBossEngageY (both < 51 and > 51, plus 200 cap)
      const smallerY = getBossEngageY({
        isBoss: true,
        tidebringerId: 'tidebringer-ashencrown',
        formIndex: 1,
        radius: 44,
      });
      expect(smallerY).toBe(174);
      expect(bot.isEngageableAsher({ ...ashenBase, radius: 44, simY: smallerY - 1 })).toBe(false);
      expect(bot.isEngageableAsher({ ...ashenBase, radius: 44, simY: smallerY })).toBe(true);

      const largerY = getBossEngageY({
        isBoss: true,
        tidebringerId: 'tidebringer-ashencrown',
        formIndex: 2,
        radius: 60,
      });
      expect(largerY).toBe(190);
      expect(
        bot.isEngageableAsher({ ...ashenBase, formIndex: 2, radius: 60, simY: largerY - 1 }),
      ).toBe(false);
      expect(
        bot.isEngageableAsher({ ...ashenBase, formIndex: 2, radius: 60, simY: largerY }),
      ).toBe(true);

      const cappedY = getBossEngageY({
        isBoss: true,
        tidebringerId: 'tidebringer-ashencrown',
        formIndex: 1,
        radius: 260,
      });
      expect(cappedY).toBe(330);
      expect(bot.isEngageableAsher({ ...ashenBase, radius: 260, simY: cappedY - 1 })).toBe(false);
      expect(bot.isEngageableAsher({ ...ashenBase, radius: 260, simY: cappedY })).toBe(true);

      // Non-Law Boss (Ironspine, live radius 44) clears opaque top Boss HP bar (108 + 44 = 152, Commit #44 [R20-2])
      const liveIronY = getBossEngageY({
        isBoss: true,
        tidebringerId: 'tidebringer-ironspine',
        formIndex: 1,
        radius: 44,
      });
      expect(liveIronY).toBe(152);
      const ironspine = makeAsher({
        id: 951,
        kind: 'tidebringer-ironspine',
        name: '执潮者 · 铁脊',
        isBoss: true,
        formIndex: 1,
        simY: liveIronY,
        radius: 44,
      });
      expect(bot.isEngageableAsher({ ...ironspine, simY: liveIronY - 1 })).toBe(false);
      expect(bot.isEngageableAsher({ ...ironspine, simY: liveIronY })).toBe(true);

      // Verify detectActiveAshencrownForm gate inside decideThrottleAction:
      // Form 1 shrinks mid-reload grace window (midReloadFrac 0.82 -> 0.68, safeMidReloadWindow 29 -> 24
      // on ridgebreaker Tier-1 reloadTicks=36). At ticksSinceShot=26 and heatRatio=0.80 (> safeCeiling),
      // Form 1 entering at simY=180 MUST NOT trigger early downshift (holds mid-reload: action='none'),
      // whereas Form 1 engaged at simY=181 MUST trigger early downshift (action='down').
      const makeRidgeSnap = (boss: ReturnType<typeof makeAsher>, tick: number, heat: number) => ({
        tick,
        tide: 20,
        hp: 100,
        maxHp: 100,
        hitstopMs: 0,
        hasEngageable: true,
        turret: {
          heat,
          maxHeat: 100,
          throttleTier: 1,
          overheated: false,
          inRedlineZone: heat >= 70,
        },
        ashers: [boss],
      });
      const ctl180 = bot.createControllerState();
      const ctl181 = bot.createControllerState();
      // Prime a verified Tier-1 shot at tick=100 (heat jump 0.62 -> 0.80) so lastShotTick=100, lastShotTier=1
      bot.decideThrottleAction('tactical', 'ridgebreaker', makeRidgeSnap({ ...ashenBase, simY: liveAshenY - 1 }, 99, 62), ctl180, []);
      bot.decideThrottleAction('tactical', 'ridgebreaker', makeRidgeSnap({ ...ashenBase, simY: liveAshenY - 1 }, 100, 80), ctl180, []);
      bot.decideThrottleAction('tactical', 'ridgebreaker', makeRidgeSnap({ ...ashenBase, simY: liveAshenY }, 99, 62), ctl181, []);
      bot.decideThrottleAction('tactical', 'ridgebreaker', makeRidgeSnap({ ...ashenBase, simY: liveAshenY }, 100, 80), ctl181, []);
      expect(ctl180.lastShotTick).toBe(100);
      expect(ctl181.lastShotTick).toBe(100);

      // At tick=126 (ticksSinceShot=26: inside 29-tick normal window, outside 24-tick Form-1 window):
      const dec180 = bot.decideThrottleAction(
        'tactical',
        'ridgebreaker',
        makeRidgeSnap({ ...ashenBase, simY: liveAshenY - 1 }, 126, 80),
        ctl180,
        [],
      );
      const dec181 = bot.decideThrottleAction(
        'tactical',
        'ridgebreaker',
        makeRidgeSnap({ ...ashenBase, simY: liveAshenY }, 126, 80),
        ctl181,
        [],
      );
      expect(dec180.action).toBe('none');
      expect(dec181.action).toBe('down');

      // Form 2 law (+15% speed in cinderlob lead) remains active even if simY < 181,
      // while Form 1 entering at simY=180 does NOT alter lead.
      const fodder = makeAsher({ id: 952, kind: 'ash-crawler', simX: 270, simY: 420, radius: 14 });
      const aimNoLaw = bot.decideAim('tactical', 'cinderlob', [fodder], []);
      const aimForm1Entering = bot.decideAim(
        'tactical',
        'cinderlob',
        [{ ...ashenBase, simY: liveAshenY - 1 }, fodder],
        [],
      );
      const aimForm2AboveFloor = bot.decideAim(
        'tactical',
        'cinderlob',
        [{ ...ashenBase, formIndex: 2, simY: 160 }, fodder],
        [],
      );
      expect(aimForm1Entering.aimY).toBeCloseTo(aimNoLaw.aimY, 6);
      expect(aimForm2AboveFloor.aimY).toBeGreaterThan(aimNoLaw.aimY);
    });
  });

  describe('20. R32 4-Category Deep Audit Regression Tests (R32-1..R32-3)', () => {
    const bot = createBotPolicyRuntime(readLiveBotCardConstants());

    it('[R32-1] hitstop guard preserves Tier 1-3 RMB holdFire on imminent overheat, active #16 vent, #07 cold-bore, and prior RMB hold', () => {
      // (a) Real createSimState unfreeze check: ashlance + #22 at Tier 1 heat=86, fireCooldown=0
      // (ashlance is eligible for #22; next Redline shot adds 11.5*0.88=10.12 -> 96.12 >= 90 forced overheat)
      // During hitstopMs > 0, tactical MUST return action='none' AND holdFire=true so unfreeze tick does NOT overheat!
      const sim = createSimState(20261201, {
        ...turretDefToCreateSimOptions(TURRET_BY_ID['ashlance']!),
        enableUpgrades: false,
        upgradeCards: ALL_IMPLEMENTED_UPGRADE_CARDS,
      });
      sim.tide = 10;
      expect(
        applyUpgradeCard(sim, 'chassis-redline-governor', ALL_IMPLEMENTED_UPGRADE_CARDS),
      ).toBe(true);
      sim.phase = 'combat';
      sim.turret.throttleTier = 1;
      sim.turret.heat = 86;
      sim.turret.fireCooldown = 0;
      const target = spawnAsherFromSpec(sim, makeDataAsherSpec('slag-carapace', 1), 270, [], 420);
      expect(target).not.toBeNull();

      const ctl = bot.createControllerState();
      const decHitstop = bot.decideThrottleAction(
        'tactical',
        'ashlance',
        {
          tick: sim.tick,
          tide: sim.tide,
          hp: sim.hp,
          maxHp: sim.maxHp,
          hitstopMs: 16,
          hasEngageable: true,
          turret: {
            heat: sim.turret.heat,
            maxHeat: sim.turret.spec.maxHeat,
            throttleTier: sim.turret.throttleTier,
            overheated: sim.turret.overheated,
            inRedlineZone: true,
          },
          ashers: [makeAsher({ id: 1, kind: 'slag-carapace', simX: 270, simY: 420 })],
        },
        ctl,
        ['chassis-redline-governor'],
      );
      expect(decHitstop.action).toBe('none');
      expect(decHitstop.holdFire, 'must preserve RMB holdFire during Tier-1 hitstop to avoid 1-tick unfreeze overheat').toBe(true);

      // Step the unfreeze tick with !decHitstop.holdFire (real browser-harness input polarity)
      stepSim(sim, { aimX: 270, aimY: 420, holdFire: !decHitstop.holdFire, throttleTier: 1 });
      expect(sim.turret.overheated).toBe(false);

      // (b) Cardless cinderlob Tier 2 at heat=82 during hitstopMs > 0 must also holdFire=true
      const ctlCardless = bot.createControllerState();
      const decCardless = bot.decideThrottleAction(
        'tactical',
        'cinderlob',
        {
          tick: 200,
          tide: 5,
          hp: 100,
          maxHp: 100,
          hitstopMs: 16,
          hasEngageable: true,
          turret: { heat: 82, maxHeat: 100, throttleTier: 2, overheated: false, inRedlineZone: true },
          ashers: [makeAsher({ id: 2, kind: 'ash-crawler', simX: 270, simY: 450 })],
        },
        ctlCardless,
        [],
      );
      expect(decCardless.action).toBe('none');
      expect(decCardless.holdFire).toBe(true);

      // (c) Active #16 ventBarrierCycleActive at Tier 1 heat=58 during hitstopMs > 0 must keep holdFire=true
      const ctlVent = bot.createControllerState();
      ctlVent.lastVentTide = 5;
      ctlVent.ventBarrierCycleActive = true;
      ctlVent.ventBarrierArmed = true;
      const decVent = bot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          tick: 300,
          tide: 5,
          hp: 70,
          maxHp: 100,
          hitstopMs: 16,
          hasEngageable: true,
          turret: { heat: 58, maxHeat: 100, throttleTier: 1, overheated: false, inRedlineZone: false },
          ashers: [makeAsher({ id: 3, kind: 'ash-crawler', simX: 270, simY: 320 })],
        },
        ctlVent,
        ['survival-emergency-purge-shield'],
      );
      expect(decVent.action).toBe('none');
      expect(decVent.holdFire).toBe(true);

      // (d) #07 cold-bore-chamber at Tier 1 heat=30 during hitstopMs > 0 must keep holdFire=true
      const ctlCold = bot.createControllerState();
      const decCold = bot.decideThrottleAction(
        'tactical',
        'ridgebreaker',
        {
          tick: 400,
          tide: 5,
          hp: 100,
          maxHp: 100,
          hitstopMs: 16,
          hasEngageable: true,
          turret: { heat: 30, maxHeat: 100, throttleTier: 1, overheated: false, inRedlineZone: false },
          ashers: [makeAsher({ id: 4, kind: 'ash-crawler', simX: 270, simY: 450 })],
        },
        ctlCold,
        ['chassis-cold-bore-chamber'],
      );
      expect(decCold.action).toBe('none');
      expect(decCold.holdFire).toBe(true);

      // (e) Safe non-overheating Tier 1 mid-heat frame with no active hold MUST still return holdFire=false
      const ctlSafe = bot.createControllerState();
      const decSafe = bot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          tick: 500,
          tide: 5,
          hp: 100,
          maxHp: 100,
          hitstopMs: 16,
          hasEngageable: true,
          turret: { heat: 40, maxHeat: 100, throttleTier: 1, overheated: false, inRedlineZone: false },
          ashers: [makeAsher({ id: 5, kind: 'ash-crawler', simX: 270, simY: 450 })],
        },
        ctlSafe,
        [],
      );
      expect(decSafe.action).toBe('none');
      expect(decSafe.holdFire).toBe(false);

      // (f) Active prior throttle RMB hold (lastThrottleHoldFire=true) is preserved across hitstop, while overheated NEVER holds RMB
      const ctlPrior = bot.createControllerState();
      ctlPrior.lastThrottleHoldFire = true;
      ctlPrior.lastHoldFire = true;
      const decPrior = bot.decideThrottleAction(
        'tactical',
        'ridgebreaker',
        {
          tick: 600,
          tide: 5,
          hp: 100,
          maxHp: 100,
          hitstopMs: 16,
          hasEngageable: true,
          turret: { heat: 72, maxHeat: 100, throttleTier: 1, overheated: false, inRedlineZone: true },
          ashers: [makeAsher({ id: 6, kind: 'ash-crawler', simX: 270, simY: 450 })],
        },
        ctlPrior,
        [],
      );
      expect(decPrior.action).toBe('none');
      expect(decPrior.holdFire).toBe(true);

      const decOverheated = bot.decideThrottleAction(
        'tactical',
        'ridgebreaker',
        {
          tick: 601,
          tide: 5,
          hp: 100,
          maxHp: 100,
          hitstopMs: 16,
          hasEngageable: true,
          turret: { heat: 80, maxHeat: 100, throttleTier: 0, overheated: true, inRedlineZone: false },
          ashers: [makeAsher({ id: 6, kind: 'ash-crawler', simX: 270, simY: 450 })],
        },
        ctlPrior,
        [],
      );
      expect(decOverheated.action).toBe('none');
      expect(decOverheated.holdFire).toBe(false);
    });

    it('[R32-2] telegraphing Boss past simY >= 700 does NOT disable its own charge_interrupt focus-fire or Veilcaster tether-break', () => {
      const lungeBoss = makeAsher({
        id: 800,
        kind: 'tidebringer-breachfang',
        name: '执潮者 · 蚀壁',
        isBoss: true,
        formIndex: 3,
        simX: 270,
        simY: 710,
        radius: 49,
        hp: 4000,
        maxHp: 4000,
        telegraphKind: 'lunge_surge',
        shieldTetherActive: false,
      });

      // (a) cinderlob: 2 clustered fissure-husks at x=120..140, y=680 must NOT distract from lunge_surge Boss at x=270, y=710
      const cinderAim = bot.decideAim(
        'tactical',
        'cinderlob',
        [
          lungeBoss,
          makeAsher({ id: 801, kind: 'fissure-husk', simX: 120, simY: 680 }),
          makeAsher({ id: 802, kind: 'fissure-husk', simX: 140, simY: 680 }),
        ],
        [],
      );
      expect(Math.abs(cinderAim.aimX - 270)).toBeLessThanOrEqual(5);

      // (b) ridgebreaker & ashlance: 2 aligned cinder-darts at x=130..150 must NOT distract from lunge_surge Boss
      const pierceAshers = [
        lungeBoss,
        makeAsher({ id: 803, kind: 'cinder-dart', simX: 150, simY: 660 }),
        makeAsher({ id: 804, kind: 'cinder-dart', simX: 130, simY: 645 }),
      ];
      expect(Math.abs(bot.decideAim('tactical', 'ridgebreaker', pierceAshers, []).aimX - 270)).toBeLessThanOrEqual(5);
      expect(Math.abs(bot.decideAim('tactical', 'ashlance', pierceAshers, []).aimX - 270)).toBeLessThanOrEqual(5);

      // (c) ashrain: flare-skitter at (100, 600) must NOT outrank wall-range lunge_surge Boss at (270, 710)
      const ashrainAim = bot.decideAim(
        'tactical',
        'ashrain',
        [lungeBoss, makeAsher({ id: 805, kind: 'flare-skitter', simX: 100, simY: 600 })],
        [],
      );
      expect(Math.abs(ashrainAim.aimX - 270)).toBeLessThanOrEqual(5);

      // (d) Veilcaster past simY=700 with active shieldTether still snaps to flank tether anchor (unless non-Boss is at simY>=700)
      const veilBoss = makeAsher({
        id: 806,
        kind: 'tidebringer-veilcaster',
        name: '执潮者 · 灰幕',
        isBoss: true,
        formIndex: 3,
        simX: 270,
        simY: 710,
        radius: 46,
        hp: 3000,
        maxHp: 3000,
        shieldTetherActive: true,
      });
      const anchor = makeAsher({
        id: 807,
        kind: 'ash-crawler',
        simX: 110,
        simY: 500,
        summonerBossId: 806,
      });
      const veilAim = bot.decideAim('tactical', 'ashrain', [veilBoss, anchor], []);
      expect(Math.abs(veilAim.aimX - 110)).toBeLessThanOrEqual(5);
    });

    it('[R32-3] scoreUpgradeChoice avoids tide-narrow-choke on ridgebreaker, unplayed #36 ember-detonator, #35 guardrail-bankshot, and >3x direct-damage-tax collapse', () => {
      const baseCtx = { hp: 120, maxHp: 120, tide: 8, appliedCardIds: [] as string[] };

      // (a) ridgebreaker prefers survival-ablative-plates over tide-narrow-choke (preserves corridor_geometry & avoids +15% Boss HP)
      expect(
        bot.selectUpgradeChoiceIndex(
          'tactical',
          'ridgebreaker',
          [
            { id: 'tide-narrow-choke', name: '窄道扼守', kind: 'rule_card' },
            { id: 'survival-ablative-plates', name: '剥蚀护板', kind: 'rule_card' },
          ],
          baseCtx,
        ),
      ).toBe(1);

      // (b) ridgebreaker with 3+ direct-damage-tax cards prefers survival/non-tax over stacking guardrail-bankshot or a 4th/5th direct tax
      expect(
        bot.selectUpgradeChoiceIndex(
          'tactical',
          'ridgebreaker',
          [
            { id: 'ballistics-guardrail-bankshot', name: '护栏折轨', kind: 'rule_card' },
            { id: 'survival-emergency-purge-shield', name: '紧急泄压罩', kind: 'rule_card' },
          ],
          {
            ...baseCtx,
            appliedCardIds: [
              'ballistics-ricochet-edge',
              'ballistics-arc-conductor',
              'ballistics-overkill-concussion',
              'ballistics-skewer-rupture',
            ],
          },
        ),
      ).toBe(1);
      expect(
        bot.selectUpgradeChoiceIndex(
          'tactical',
          'ridgebreaker',
          [
            { id: 'ballistics-arc-conductor', name: '电弧导链', kind: 'rule_card' },
            { id: 'survival-ablative-plates', name: '剥蚀护板', kind: 'rule_card' },
          ],
          {
            ...baseCtx,
            appliedCardIds: [
              'ballistics-ricochet-edge',
              'ballistics-overkill-concussion',
              'ballistics-skewer-rupture',
            ],
          },
        ),
      ).toBe(1);

      // (c) cinderlob avoids unplayed #36 ember-detonator (-20% direct tax without 30-tick hold-fire detonation)
      expect(
        bot.selectUpgradeChoiceIndex(
          'tactical',
          'cinderlob',
          [
            { id: 'ballistics-ember-detonator', name: '埋信引燃栓', kind: 'rule_card' },
            { id: 'survival-reactive-counterbarrage', name: '受击反制齐射', kind: 'rule_card' },
          ],
          baseCtx,
        ),
      ).toBe(1);
    });

    it('[R32-6] docs/PLAYTEST.md screenshot links exist on disk, pool ratio format is valid, and forbidden terminology is absent', () => {
      const playtestMd = readFileSync(join(getProjectRoot(), 'docs', 'PLAYTEST.md'), 'utf8');
      expect(playtestMd).not.toMatch(/\bwave\b/i);
      expect(playtestMd).not.toMatch(/\bzombie\b/i);
      expect(playtestMd).not.toContain('僵尸');

      // Validate ALL documented pool ratio X/Y declarations are well-formed (X = Y - gatedCards) and mutually consistent
      const poolMatches = [...playtestMd.matchAll(/`(\d+)\/(\d+)`\s*实时卡池/g)];
      expect(poolMatches.length, 'docs/PLAYTEST.md must document an explicit X/Y live card pool ratio').toBeGreaterThanOrEqual(1);
      let firstPoolKey: string | null = null;
      for (const poolMatch of poolMatches) {
        const docDefault = Number(poolMatch[1]);
        const docTotal = Number(poolMatch[2]);
        expect(docTotal - docDefault, `invalid unlockAllCards=false delta in ${poolMatch[0]}`).toBe(META_GATED_CARD_IDS.size);
        expect(docTotal).toBeGreaterThanOrEqual(20);
        expect(docTotal).toBeLessThanOrEqual(ALL_IMPLEMENTED_UPGRADE_CARDS.length);
        const poolKey = `${docDefault}/${docTotal}`;
        if (firstPoolKey === null) {
          firstPoolKey = poolKey;
        } else {
          expect(poolKey, `conflicting pool ratios in docs/PLAYTEST.md: ${poolKey} vs ${firstPoolKey}`).toBe(firstPoolKey);
        }
      }

      const imageMatches = [...playtestMd.matchAll(/!\[[^\]]*\]\((\.\.\/tools\/playtest\/screens\/[^)]+\.png)\)/g)];
      expect(imageMatches.length).toBeGreaterThanOrEqual(6);
      for (const match of imageMatches) {
        const relPath = match[1]!;
        const absPath = resolve(join(getProjectRoot(), 'docs'), relPath);
        expect(existsSync(absPath), `missing screenshot referenced in docs/PLAYTEST.md: ${relPath}`).toBe(true);
        const bytes = readFileSync(absPath);
        expect(bytes.length, `screenshot too small: ${relPath}`).toBeGreaterThan(10_000);
      }
    });
  });

  describe('21. Batch 2A 5-Card Thermal & Drafting Parity Tests (B2A-1)', () => {
    const bot = createBotPolicyRuntime(readLiveBotCardConstants());

    it('[B2A-1 / R36-5] bot-policy accounts for #37 scorch-fuel-air (1.08x heat), #43 pain-shackle (1.12x active heat), #50 direct-tax & #23/#16 anti-synergy with 0 overheats in live 60Hz sim', () => {
      // (a) Direct heat multiplier math parity
      const baseCinder = bot.computeEffectiveHeatPerShot('cinderlob', [], 100, 100, 0, 0.75);
      const fuelAirCinder = bot.computeEffectiveHeatPerShot(
        'cinderlob',
        ['ballistics-scorch-fuel-air'],
        100,
        100,
        0,
        0.75,
      );
      expect(fuelAirCinder).toBeCloseTo(baseCinder * readLiveBotCardConstants().fuelAirHeatMult, 4);

      const baseMaw = bot.computeEffectiveHeatPerShot('mawbore', [], 100, 100, 0, 0.75);
      const shackleMaw = bot.computeEffectiveHeatPerShot(
        'mawbore',
        ['ballistics-pain-shackle'],
        100,
        100,
        0,
        0.75,
      );
      expect(shackleMaw).toBeCloseTo(baseMaw * 1.12, 4);

      // (b) Drafting: #50 kinetic-bulwark-slam (-8% direct tax) penalized with 3+ direct-tax cards;
      //     #23 quench-discharge penalized when already holding #16 emergency-purge-shield.
      const baseCtx = { hp: 120, maxHp: 120, tide: 8, appliedCardIds: [] as string[] };
      expect(
        bot.selectUpgradeChoiceIndex(
          'tactical',
          'ridgebreaker',
          [
            { id: 'survival-kinetic-bulwark-slam', name: '破罩反震壁', kind: 'rule_card' },
            { id: 'survival-ablative-plates', name: '剥蚀护板', kind: 'rule_card' },
          ],
          {
            ...baseCtx,
            appliedCardIds: [
              'ballistics-ricochet-edge',
              'ballistics-arc-conductor',
              'ballistics-skewer-rupture',
            ],
          },
        ),
      ).toBe(1);
      expect(
        bot.selectUpgradeChoiceIndex(
          'tactical',
          'ashrain',
          [
            { id: 'chassis-quench-discharge', name: '骤冷卸压弹', kind: 'rule_card' },
            { id: 'survival-ablative-plates', name: '剥蚀护板', kind: 'rule_card' },
          ],
          {
            ...baseCtx,
            appliedCardIds: ['survival-emergency-purge-shield'],
          },
        ),
      ).toBe(1);

      // (c) Live 60Hz createSimState + stepSim zero-overheat trials across Batch 2A heat cards
      const runBatch2aTrial = (
        turretId: TurretId,
        cardIds: readonly string[],
      ): { readonly overheats: number; readonly redlineRatio: number; readonly shackleSeen: boolean } => {
        const adapted = turretDefToCreateSimOptions(TURRET_BY_ID[turretId]!);
        const sim = createSimState(20261201, {
          ...adapted,
          enableUpgrades: false,
          maxHp: adapted.maxHp * 20,
          upgradeCards: ALL_IMPLEMENTED_UPGRADE_CARDS,
        });
        sim.tide = 10;
        for (const id of cardIds) {
          expect(applyUpgradeCard(sim, id, ALL_IMPLEMENTED_UPGRADE_CARDS), `apply ${id} on ${turretId}`).toBe(true);
        }
        // Spawn 2 close bulky targets so #43 pain-shackle actively links them during combat
        const dummySpec = (id: string) => ({
          id,
          name: '试靶灰者',
          archetype: 'crawler' as const,
          maxHp: 5_000_000,
          maxShield: 0,
          armor: 0,
          speed: 0,
          radius: 20,
          contactDamage: 0,
          reward: 0,
          kbResist: 1,
        });
        const t1 = spawnAsherFromSpec(sim, dummySpec('b2a_a'), TURRET_X - 24, [], 380);
        const t2 = spawnAsherFromSpec(sim, dummySpec('b2a_b'), TURRET_X + 24, [], 380);
        const ctrl = bot.createControllerState();
        let overheats = 0;
        let prevOh = false;
        let redlineTicks = 0;
        let shackleSeen = false;
        const totalTicks = 1_500;
        for (let t = 0; t < totalTicks; t += 1) {
          const aimTarget = (t % 30) < 15 ? t1 : t2;
          const decision = bot.decideThrottleAction(
            'tactical',
            turretId,
            {
              tick: sim.tick,
              tide: 10,
              hitstopMs: 0,
              hp: sim.hp,
              maxHp: sim.maxHp,
              hasEngageable: true,
              ashers: [
                makeAsher({ id: t1.id, kind: 'ash-dragger', simX: t1.x, simY: t1.y, hp: t1.hp, maxHp: t1.maxHp }),
                makeAsher({ id: t2.id, kind: 'ash-dragger', simX: t2.x, simY: t2.y, hp: t2.hp, maxHp: t2.maxHp }),
              ],
              turret: {
                heat: sim.turret.heat,
                maxHeat: sim.turret.spec.maxHeat,
                overheated: sim.turret.overheated,
                throttleTier: sim.turret.throttleTier,
                inRedlineZone: sim.turret.inRedlineZone,
              },
            },
            ctrl,
            cardIds,
          );
          let nextTier = sim.turret.throttleTier;
          if (decision.action === 'up') nextTier = Math.min(3, nextTier + 1) as 0 | 1 | 2 | 3;
          else if (decision.action === 'down') nextTier = Math.max(0, nextTier - 1) as 0 | 1 | 2 | 3;
          stepSim(sim, { aimX: aimTarget.x, aimY: aimTarget.y, holdFire: !decision.holdFire, throttleTier: nextTier });
          if (sim.turret.overheated && !prevOh) overheats += 1;
          prevOh = sim.turret.overheated;
          if (sim.turret.inRedlineZone) redlineTicks += 1;
          if (Array.isArray(sim.painShackles) && sim.painShackles.length > 0) shackleSeen = true;
        }
        return { overheats, redlineRatio: redlineTicks / totalTicks, shackleSeen };
      };

      const cinderFuelAir = runBatch2aTrial('cinderlob', ['ballistics-scorch-fuel-air']);
      expect(cinderFuelAir.overheats, 'cinderlob + #37 scorch-fuel-air must stay 0 overheats').toBe(0);
      expect(cinderFuelAir.redlineRatio).toBeGreaterThan(0.25);

      for (const tid of ['ashrain', 'tidereel', 'ashlance'] as const) {
        const res = runBatch2aTrial(tid, ['ballistics-pain-shackle', 'chassis-redline-governor']);
        expect(res.shackleSeen, `${tid} must actively form pain shackles during trial`).toBe(true);
        expect(res.overheats, `${tid} + #43 pain-shackle + #22 must stay 0 overheats`).toBe(0);
      }
      // #43 pain-shackle now excludes mawbore alongside cinderlob & ridgebreaker (af80be28 Defect #4)
      const mawExcludedSim = createSimState(20261202, {
        ...turretDefToCreateSimOptions(TURRET_BY_ID.mawbore),
        enableUpgrades: false,
        upgradeCards: ALL_IMPLEMENTED_UPGRADE_CARDS,
      });
      mawExcludedSim.tide = 10;
      expect(applyUpgradeCard(mawExcludedSim, 'ballistics-pain-shackle', ALL_IMPLEMENTED_UPGRADE_CARDS)).toBe(false);

      const ridgeQuench = runBatch2aTrial('ridgebreaker', [
        'chassis-quench-discharge',
        'survival-kinetic-bulwark-slam',
        'ballistics-casing-bypass',
      ]);
      expect(ridgeQuench.overheats, 'ridgebreaker + #23 + #50 + #31 must stay 0 overheats').toBe(0);
    });
  });

  describe('22. R33 4-Category Deep Audit Regression Tests (R33-1..R33-3)', () => {
    const bot = createBotPolicyRuntime(readLiveBotCardConstants());

    it('[R33-1] computeEffectiveHeatPerShot enforces EXPANSION_HEAT_MULT_FLOOR=0.65 on #21+#22 (with #43 outside floor) and keeps 3000-tick live sim at 0 overheats', () => {
      // (a) Direct math check on #22-eligible ashlance (base=12): #21 surge(0.65) * #22 redline(0.88) = 0.572 -> floored to 0.65 => 7.80
      const floored = bot.computeEffectiveHeatPerShot(
        'ashlance',
        ['chassis-gearshift-surge', 'chassis-redline-governor'],
        100,
        100,
        0,
        0.78,
        0.65,
      );
      expect(floored).toBeCloseTo(12 * 0.65, 4);

      // With #43 pain-shackle (1.12x applied AFTER 0.65 floor): 12 * 0.65 * 1.12 = 8.736
      const flooredWithShackle = bot.computeEffectiveHeatPerShot(
        'ashlance',
        ['chassis-gearshift-surge', 'chassis-redline-governor', 'ballistics-pain-shackle'],
        100,
        100,
        0,
        0.78,
        0.65,
      );
      expect(flooredWithShackle).toBeCloseTo(12 * 0.65 * 1.12, 4);

      // (b) Live 3000-tick zero-injection combat loops that previously overheated under R33-1
      const runCombo = (turretId: TurretId, cards: readonly string[]): number => {
        const adapted = turretDefToCreateSimOptions(TURRET_BY_ID[turretId]!);
        const sim = createSimState(20261201, {
          ...adapted,
          enableUpgrades: false,
          maxHp: adapted.maxHp * 20,
          upgradeCards: ALL_IMPLEMENTED_UPGRADE_CARDS,
        });
        sim.tide = 10;
        for (const id of cards) {
          expect(applyUpgradeCard(sim, id, ALL_IMPLEMENTED_UPGRADE_CARDS)).toBe(true);
        }
        const dummySpec = (id: string) => ({
          id,
          name: '试靶灰者',
          archetype: 'crawler' as const,
          maxHp: 5_000_000,
          maxShield: 0,
          armor: 0,
          speed: 0,
          radius: 20,
          contactDamage: 0,
          reward: 0,
          kbResist: 1,
        });
        const t1 = spawnAsherFromSpec(sim, dummySpec('r33_1a'), TURRET_X - 24, [], 380);
        const t2 = spawnAsherFromSpec(sim, dummySpec('r33_1b'), TURRET_X + 24, [], 380);
        const ctrl = bot.createControllerState();
        let overheats = 0;
        let prevOh = false;
        for (let t = 0; t < 3_000; t += 1) {
          const aim = t % 30 < 15 ? t1 : t2;
          const dec = bot.decideThrottleAction(
            'tactical',
            turretId,
            {
              tick: sim.tick,
              tide: 10,
              hitstopMs: 0,
              hp: sim.hp,
              maxHp: sim.maxHp,
              hasEngageable: true,
              ashers: [
                makeAsher({ id: t1.id, kind: 'ash-dragger', simX: t1.x, simY: t1.y, hp: t1.hp, maxHp: t1.maxHp }),
                makeAsher({ id: t2.id, kind: 'ash-dragger', simX: t2.x, simY: t2.y, hp: t2.hp, maxHp: t2.maxHp }),
              ],
              turret: {
                heat: sim.turret.heat,
                maxHeat: sim.turret.spec.maxHeat,
                overheated: sim.turret.overheated,
                throttleTier: sim.turret.throttleTier,
                inRedlineZone: sim.turret.inRedlineZone,
              },
            },
            ctrl,
            cards,
          );
          let nextTier = sim.turret.throttleTier;
          if (dec.action === 'up') nextTier = Math.min(3, nextTier + 1) as 0 | 1 | 2 | 3;
          else if (dec.action === 'down') nextTier = Math.max(0, nextTier - 1) as 0 | 1 | 2 | 3;
          stepSim(sim, { aimX: aim.x, aimY: aim.y, holdFire: !dec.holdFire, throttleTier: nextTier });
          if (sim.turret.overheated && !prevOh) overheats += 1;
          prevOh = sim.turret.overheated;
        }
        return overheats;
      };

      expect(
        runCombo('ashrain', ['chassis-gearshift-surge', 'chassis-redline-governor', 'ballistics-pain-shackle']),
        'ashrain + #21 + #22 + #43 must have 0 overheats',
      ).toBe(0);
      expect(
        runCombo('ashlance', ['chassis-gearshift-surge', 'chassis-redline-governor', 'chassis-overheat-blast']),
        'ashlance + #21 + #22 + #04 must have 0 overheats',
      ).toBe(0);
    });

    it('[R33-2 / R36-5] #23 chassis-quench-discharge avoids blind Redline dump, tracks 0.55x Tier-0 reload, clears #16 ventBarrierArmed on quench, and avoids #22<->#23 pairing', () => {
      // (a) [R46-7] Drafting anti-synergy on #22-eligible ashlance (non-tautological): avoid pairing #23 with #22 in either order
      const baseCtx = { hp: 120, maxHp: 120, tide: 8, appliedCardIds: [] as string[] };
      expect(
        bot.selectUpgradeChoiceIndex(
          'tactical',
          'ashlance',
          [
            { id: 'chassis-quench-discharge', name: '骤冷卸压弹', kind: 'rule_card' },
            { id: 'tide-glass-bounty', name: '薄壳死斗', kind: 'rule_card' },
          ],
          baseCtx,
        ),
        'baseline ashlance without #22 picks #23 (34) over tide-glass-bounty (32)',
      ).toBe(0);
      expect(
        bot.selectUpgradeChoiceIndex(
          'tactical',
          'ashlance',
          [
            { id: 'chassis-quench-discharge', name: '骤冷卸压弹', kind: 'rule_card' },
            { id: 'tide-glass-bounty', name: '薄壳死斗', kind: 'rule_card' },
          ],
          { ...baseCtx, appliedCardIds: ['chassis-redline-governor'] },
        ),
        'ashlance owning #22 rejects #23 (12) in favor of tide-glass-bounty (32)',
      ).toBe(1);
      expect(
        bot.selectUpgradeChoiceIndex(
          'tactical',
          'ashlance',
          [
            { id: 'chassis-quench-discharge', name: '骤冷卸压弹', kind: 'rule_card' },
            { id: 'tide-blood-surge', name: '催潮赌注', kind: 'rule_card' },
          ],
          { ...baseCtx, appliedCardIds: ['chassis-redline-governor'] },
        ),
      ).toBe(1);
      expect(
        bot.selectUpgradeChoiceIndex(
          'tactical',
          'ashlance',
          [
            { id: 'chassis-redline-governor', name: '红线稳压阀', kind: 'rule_card' },
            { id: 'tide-blood-surge', name: '催潮赌注', kind: 'rule_card' },
          ],
          baseCtx,
        ),
        'baseline ashlance without #23 picks #22 (86) over tide-blood-surge (40)',
      ).toBe(0);
      expect(
        bot.selectUpgradeChoiceIndex(
          'tactical',
          'ashlance',
          [
            { id: 'chassis-redline-governor', name: '红线稳压阀', kind: 'rule_card' },
            { id: 'tide-blood-surge', name: '催潮赌注', kind: 'rule_card' },
          ],
          { ...baseCtx, appliedCardIds: ['chassis-quench-discharge'] },
        ),
        'ashlance owning #23 rejects #22 (18) in favor of non-excluded tide-blood-surge (40)',
      ).toBe(1);

      // (b) Live 2400-tick combat trial: ashlance + #23 + #22 against target at y=380 (outside 255px cone)
      // must NOT dump out of Redline every 4s (keep Redline >= 65% and 0 overheats)
      const adapted = turretDefToCreateSimOptions(TURRET_BY_ID['ashlance']!);
      const sim = createSimState(20261201, {
        ...adapted,
        enableUpgrades: false,
        maxHp: adapted.maxHp * 20,
        upgradeCards: ALL_IMPLEMENTED_UPGRADE_CARDS,
      });
      sim.tide = 10;
      expect(applyUpgradeCard(sim, 'chassis-quench-discharge', ALL_IMPLEMENTED_UPGRADE_CARDS)).toBe(true);
      expect(applyUpgradeCard(sim, 'chassis-redline-governor', ALL_IMPLEMENTED_UPGRADE_CARDS)).toBe(true);
      const t1 = spawnAsherFromSpec(sim, makeDataAsherSpec('slag-carapace', 10), TURRET_X, [], 380);
      t1.hp = 5_000_000;
      t1.maxHp = 5_000_000;
      t1.speed = 0;
      t1.vy = 0;
      t1.kbResist = 1;
      const ctrl = bot.createControllerState();
      let overheats = 0;
      let prevOh = false;
      let redlineTicks = 0;
      for (let t = 0; t < 2_400; t += 1) {
        t1.y = 380;
        t1.hp = 5_000_000;
        const dec = bot.decideThrottleAction(
          'tactical',
          'ashlance',
          {
            tick: sim.tick,
            tide: 10,
            hitstopMs: 0,
            hp: sim.hp,
            maxHp: sim.maxHp,
            hasEngageable: true,
            ashers: [makeAsher({ id: t1.id, kind: 'slag-carapace', simX: t1.x, simY: t1.y, hp: t1.hp, maxHp: t1.maxHp })],
            turret: {
              heat: sim.turret.heat,
              maxHeat: sim.turret.spec.maxHeat,
              overheated: sim.turret.overheated,
              throttleTier: sim.turret.throttleTier,
              inRedlineZone: sim.turret.inRedlineZone,
            },
          },
          ctrl,
          ['chassis-quench-discharge', 'chassis-redline-governor'],
        );
        let nextTier = sim.turret.throttleTier;
        if (dec.action === 'up') nextTier = Math.min(3, nextTier + 1) as 0 | 1 | 2 | 3;
        else if (dec.action === 'down') nextTier = Math.max(0, nextTier - 1) as 0 | 1 | 2 | 3;
        stepSim(sim, { aimX: t1.x, aimY: t1.y, holdFire: !dec.holdFire, throttleTier: nextTier });
        if (sim.turret.overheated && !prevOh) overheats += 1;
        prevOh = sim.turret.overheated;
        if (sim.turret.inRedlineZone) redlineTicks += 1;
      }
      expect(overheats).toBe(0);
      expect(redlineTicks / 2_400, 'ashlance + #23 + #22 must stay >=65% Redline instead of dumping out').toBeGreaterThanOrEqual(0.65);

      // (c) #23 + #16 quench disarm: when Tier 1 -> Tier 0 triggers quench at heat>=60%,
      // bot MUST immediately clear ventBarrierArmed so it does not ghost-vent for 0 barrier
      const qCtrl = bot.createControllerState();
      qCtrl.lastVentTide = 10;
      qCtrl.ventBarrierArmed = true;
      qCtrl.lastObservedTier = 1;
      qCtrl.lastHeatRatio = 0.85;
      bot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          tick: 500,
          tide: 10,
          hitstopMs: 0,
          hp: 60,
          maxHp: 116,
          hasEngageable: true,
          ashers: [makeAsher({ id: 901, kind: 'ash-crawler', simX: 270, simY: 320 })],
          turret: { heat: 60, maxHeat: 100, overheated: false, throttleTier: 0, inRedlineZone: false },
        },
        qCtrl,
        ['chassis-quench-discharge', 'survival-emergency-purge-shield'],
      );
      expect(qCtrl.ventBarrierArmed).toBe(false);
      expect(qCtrl.ventBarrierCycleActive).toBe(false);
    });

    it('[R33-3] #37 uses live shrunk mortar blast radius, #49 counts as direct-damage tax, and #31 is downscored on low-pierce turrets', () => {
      // (a) [R40-5] Derive #37 mortar cluster x-coords dynamically from live fuelAirBlastRadiusMult * blastRadius:
      // two ember-spitters spaced strictly wider than 2 * fuelAirRadius CANNOT both be hit from midpoint x=270!
      const liveConsts = readLiveBotCardConstants();
      const fuelAirRadius =
        liveConsts.fuelAirBlastRadiusMult * TURRET_BY_ID.cinderlob.stats.blastRadius;
      const outHalfSep = Math.ceil(fuelAirRadius + 2.5);
      const s1X = 270 - outHalfSep;
      const s2X = 270 + outHalfSep;
      const s1 = makeAsher({ id: 910, kind: 'ember-spitter', simX: s1X, simY: 330, radius: 10 });
      const s2 = makeAsher({ id: 911, kind: 'ember-spitter', simX: s2X, simY: 330, radius: 10 });
      const aimFuelAir = bot.decideAim('tactical', 'cinderlob', [s1, s2], ['ballistics-scorch-fuel-air']);
      const distToS1 = Math.abs(aimFuelAir.aimX - s1X);
      const distToS2 = Math.abs(aimFuelAir.aimX - s2X);
      expect(Math.min(distToS1, distToS2), 'cinderlob + #37 must aim directly at a reachable target, not miss at x=270 midpoint').toBeLessThanOrEqual(20);

      // (b) #49 aegis-discharge (-8% unempowered tax) penalized when already owning 3+ direct-tax cards
      const baseCtx = { hp: 120, maxHp: 120, tide: 8, appliedCardIds: [] as string[] };
      expect(
        bot.selectUpgradeChoiceIndex(
          'tactical',
          'ridgebreaker',
          [
            { id: 'survival-aegis-discharge', name: '蓄盾重轰', kind: 'rule_card' },
            { id: 'survival-ablative-plates', name: '剥蚀护板', kind: 'rule_card' },
          ],
          {
            ...baseCtx,
            appliedCardIds: [
              'ballistics-ricochet-edge',
              'ballistics-arc-conductor',
              'ballistics-skewer-rupture',
            ],
          },
        ),
      ).toBe(1);

      // (c) #31 casing-bypass downscored below eligible survival on low-pierce turrets (spec.pierce=2 on ashrain / mawbore)
      expect(
        bot.selectUpgradeChoiceIndex(
          'tactical',
          'ashrain',
          [
            { id: 'ballistics-casing-bypass', name: '破壳穿芯弹', kind: 'rule_card' },
            { id: 'survival-ablative-plates', name: '剥蚀护板', kind: 'rule_card' },
          ],
          baseCtx,
        ),
      ).toBe(1);
    });
  });

  describe('23. R34 4-Category Deep Audit Regression Tests (R34-1A..R34-3D)', () => {
    it('[R34-1A] bot-policy defaults align with live SSOT card constants, avoiding -25%..-46% Redline DPS loss and 0% barrel-shot detection with #43', () => {
      // (a) Direct math alignment on current live branch
      const liveCards = readLiveBotCardConstants();
      const liveAdrHeatScale = liveCards.adrenalineHeatPer10PctMissing * 10;
      const bot = createBotPolicyRuntime(liveCards);
      const baseCinder = bot.computeEffectiveHeatPerShot('cinderlob', [], 100, 100, 0, 0.75);
      const adrCinder25 = bot.computeEffectiveHeatPerShot(
        'cinderlob',
        ['survival-redline-adrenaline'],
        25,
        100,
        0,
        0.75,
      );
      expect(adrCinder25).toBeCloseTo(baseCinder * (1 + liveAdrHeatScale * 0.75), 4);

      // (b) Live 1,200-tick 60Hz sim: cinderlob + survival-redline-adrenaline @ 25% HP must maintain >= 75% Redline with 0 overheats
      const dummySpec = (id: string) => ({
        id,
        name: '试靶灰者',
        archetype: 'armored' as const,
        maxHp: 5_000_000,
        maxShield: 0,
        armor: 0,
        speed: 0,
        radius: 20,
        contactDamage: 0,
        reward: 0,
        kbResist: 1,
      });
      const def = TURRET_BY_ID.cinderlob;
      const adapted = turretDefToCreateSimOptions(def);
      const sim = createSimState(20261129, {
        ...adapted,
        enableUpgrades: false,
        maxHp: adapted.maxHp * 10,
        upgradeCards: ALL_IMPLEMENTED_UPGRADE_CARDS,
      });
      expect(applyUpgradeCard(sim, 'survival-redline-adrenaline', ALL_IMPLEMENTED_UPGRADE_CARDS)).toBe(true);
      sim.hp = Math.round(sim.maxHp * 0.25);
      const ctrl = bot.createControllerState();
      let redlineTicks = 0;
      let overheats = 0;
      for (let t = 0; t < 1200; t += 1) {
        if (sim.ashers.length === 0) {
          spawnAsherFromSpec(sim, dummySpec('slag-carapace'), 270, [], 260);
        }
        const ashersSnap = sim.ashers.map((a) =>
          makeAsher({
            id: a.id,
            kind: a.kind,
            simX: a.x,
            simY: a.y,
            hp: a.hp,
            maxHp: a.maxHp,
            shield: a.shield,
          }),
        );
        const dec = bot.decideThrottleAction(
          'tactical',
          'cinderlob',
          {
            tick: sim.tick,
            tide: sim.tide,
            hitstopMs: 0,
            hp: sim.hp,
            maxHp: sim.maxHp,
            hasEngageable: true,
            ashers: ashersSnap,
            turret: {
              heat: sim.turret.heat,
              maxHeat: sim.turret.spec.maxHeat,
              overheated: sim.turret.overheated,
              throttleTier: sim.turret.throttleTier,
              inRedlineZone: sim.turret.inRedlineZone,
            },
          },
          ctrl,
          ['survival-redline-adrenaline'],
        );
        const nextTier =
          dec.action === 'up'
            ? Math.min(3, sim.turret.throttleTier + 1)
            : dec.action === 'down'
              ? Math.max(0, sim.turret.throttleTier - 1)
              : sim.turret.throttleTier;
        const wasOh = sim.turret.overheated;
        stepSim(sim, { aimX: 270, aimY: 260, holdFire: !dec.holdFire, throttleTier: nextTier as 0 | 1 | 2 | 3 });
        if (!wasOh && sim.turret.overheated) overheats += 1;
        if (sim.turret.inRedlineZone) redlineTicks += 1;
      }
      expect(overheats).toBe(0);
      expect(redlineTicks / 1200, 'cinderlob + adrenaline @ 25% HP must hold >= 75% Redline').toBeGreaterThanOrEqual(0.75);

      // (c) Solo target with #43 pain-shackle + survival-redline-adrenaline @ 15% HP must still detect barrel shots!
      const lanceDef = TURRET_BY_ID.ashlance;
      const lanceSim = createSimState(20261129, {
        ...turretDefToCreateSimOptions(lanceDef),
        enableUpgrades: false,
        maxHp: 1000,
        upgradeCards: ALL_IMPLEMENTED_UPGRADE_CARDS,
      });
      lanceSim.tide = 10;
      expect(applyUpgradeCard(lanceSim, 'survival-redline-adrenaline', ALL_IMPLEMENTED_UPGRADE_CARDS)).toBe(true);
      expect(applyUpgradeCard(lanceSim, 'ballistics-pain-shackle', ALL_IMPLEMENTED_UPGRADE_CARDS)).toBe(true);
      lanceSim.hp = 150;
      const lanceCtrl = bot.createControllerState();
      const soloCards = ['survival-redline-adrenaline', 'ballistics-pain-shackle'];
      for (let t = 0; t < 240; t += 1) {
        if (lanceSim.ashers.length === 0) {
          spawnAsherFromSpec(lanceSim, dummySpec('slag-carapace'), 270, [], 260);
        }
        const snap = lanceSim.ashers.map((a) =>
          makeAsher({ id: a.id, kind: a.kind, simX: a.x, simY: a.y, hp: a.hp, maxHp: a.maxHp, shield: a.shield }),
        );
        const dec = bot.decideThrottleAction(
          'tactical',
          'ashlance',
          {
            tick: lanceSim.tick,
            tide: lanceSim.tide,
            hitstopMs: 0,
            hp: lanceSim.hp,
            maxHp: lanceSim.maxHp,
            hasEngageable: true,
            ashers: snap,
            turret: {
              heat: lanceSim.turret.heat,
              maxHeat: lanceSim.turret.spec.maxHeat,
              overheated: lanceSim.turret.overheated,
              throttleTier: lanceSim.turret.throttleTier,
              inRedlineZone: lanceSim.turret.inRedlineZone,
            },
          },
          lanceCtrl,
          soloCards,
        );
        const nextTier =
          dec.action === 'up'
            ? Math.min(3, lanceSim.turret.throttleTier + 1)
            : dec.action === 'down'
              ? Math.max(0, lanceSim.turret.throttleTier - 1)
              : lanceSim.turret.throttleTier;
        stepSim(lanceSim, { aimX: 270, aimY: 260, holdFire: !dec.holdFire, throttleTier: nextTier as 0 | 1 | 2 | 3 });
      }
      expect(lanceCtrl.lastShotTick, 'solo target with #43 pain-shackle + adrenaline must detect barrel shots').toBeGreaterThan(0);
    });

    it('[R34-1B] #23 quench-discharge guards !overheated, closes [0.960, 0.965) fast-climb blind dump, and uses 2D radial cone distance', () => {
      const bot = createBotPolicyRuntime(readLiveBotCardConstants());
      // (a) Shift to Tier 0 while overheated MUST NOT latch quench cooldown or recovery
      const ohCtrl = bot.createControllerState();
      bot.decideThrottleAction(
        'tactical',
        'ridgebreaker',
        {
          tick: 100,
          tide: 5,
          hitstopMs: 0,
          hp: 100,
          maxHp: 100,
          hasEngageable: true,
          ashers: [makeAsher({ id: 1, simX: 270, simY: 300 })],
          turret: { heat: 80, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: true },
        },
        ohCtrl,
        ['chassis-quench-discharge'],
      );
      bot.decideThrottleAction(
        'tactical',
        'ridgebreaker',
        {
          tick: 101,
          tide: 5,
          hitstopMs: 0,
          hp: 100,
          maxHp: 100,
          hasEngageable: true,
          ashers: [makeAsher({ id: 1, simX: 270, simY: 300 })],
          turret: { heat: 100, maxHeat: 100, overheated: true, throttleTier: 0, inRedlineZone: false },
        },
        ohCtrl,
        ['chassis-quench-discharge'],
      );
      expect(ohCtrl.quenchCooldownUntilTick).toBeLessThan(0);
      expect(ohCtrl.quenchRecoveryEndTick).toBeLessThan(0);

      // (b) Fast-climb [0.960, 0.965) gap MUST hold fire instead of blind-dumping into an empty lane
      // [R35-4] Compute heat dynamically from live constants so heatRatio < safeCeiling and heatRatio + nextShot1 ∈ [0.960, 0.965)
      const liveQuenchBot = createBotPolicyRuntime(readLiveBotCardConstants());
      const climbCtrl = liveQuenchBot.createControllerState();
      const climbCards = ['chassis-quench-discharge', 'ballistics-scorch-fuel-air', 'survival-redline-adrenaline'];
      const climbShot1 =
        liveQuenchBot.computeEffectiveHeatPerShot('cinderlob', climbCards, 75, 100, 0, 0.65) / 100;
      const climbHeatRatio = Number((0.962 - climbShot1).toFixed(4));
      const climbSafeCeiling = liveQuenchBot.computeSafeCeiling(
        'cinderlob',
        1,
        100,
        climbCards,
        75,
        100,
        false,
        0,
        0,
        climbHeatRatio,
      );
      expect(climbHeatRatio, 'non-vacuity: must be strictly below safeCeiling so overheat guard does not short-circuit').toBeLessThan(climbSafeCeiling);
      expect(climbHeatRatio + climbShot1, 'non-vacuity: must lie strictly inside [0.960, 0.965) fast-climb gap').toBeGreaterThanOrEqual(0.96);
      expect(climbHeatRatio + climbShot1).toBeLessThan(0.965);
      const climbDec = liveQuenchBot.decideThrottleAction(
        'tactical',
        'cinderlob',
        {
          tick: 200,
          tide: 6,
          hitstopMs: 0,
          hp: 75,
          maxHp: 100,
          hasEngageable: true,
          ashers: [makeAsher({ id: 2, simX: 270, simY: 300 })],
          turret: { heat: climbHeatRatio * 100, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: false },
        },
        climbCtrl,
        climbCards,
      );
      expect(climbDec.action, 'must NOT downshift 1->0 into empty lane in [0.960, 0.965) gap').toBe('none');
      expect(climbDec.holdFire).toBe(true);

      // (c) 2D radial cone distance: flank (80, 595) has dist=326 > 269 -> MUST NOT dump; center (270, 620) has dist=240 <= 269 -> MUST allow dump
      const flankCtrl = bot.createControllerState();
      const flankDec = bot.decideThrottleAction(
        'tactical',
        'ridgebreaker',
        {
          tick: 300,
          tide: 7,
          hitstopMs: 0,
          hp: 100,
          maxHp: 100,
          hasEngageable: true,
          ashers: [makeAsher({ id: 3, kind: 'ash-dragger', simX: 80, simY: 595 })],
          turret: { heat: 89.5, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: true },
        },
        flankCtrl,
        ['chassis-quench-discharge'],
      );
      expect(flankDec.action, 'flank enemy at (80,595) is outside 255+14=269px 2D cone -> must hold fire, not blind dump').toBe('none');
      expect(flankDec.holdFire).toBe(true);

      const centerCtrl = bot.createControllerState();
      const centerDec = bot.decideThrottleAction(
        'tactical',
        'ridgebreaker',
        {
          tick: 300,
          tide: 7,
          hitstopMs: 0,
          hp: 100,
          maxHp: 100,
          hasEngageable: true,
          ashers: [makeAsher({ id: 4, kind: 'ash-dragger', simX: 270, simY: 620 })],
          turret: { heat: 89.5, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: true },
        },
        centerCtrl,
        ['chassis-quench-discharge'],
      );
      expect(centerDec.action, 'center enemy at (270,620) is inside 2D cone -> allowed to quench dump').toBe('down');
    });

    it('[R34-1C/1D/1E] #49 fires Tier-2 Redline discharges, #31/#17 mutually penalize, and #37 is avoided on non-cinderlob turrets', () => {
      const bot = createBotPolicyRuntime(readLiveBotCardConstants());
      // (a) Live 1,800-tick sim: ashrain + #49 aegis-discharge executes Tier-2+ empowered discharges in Redline with 0 overheats
      const sim = createSimState(20261129, {
        ...turretDefToCreateSimOptions(TURRET_BY_ID.ashrain),
        enableUpgrades: false,
        maxHp: 1000,
        upgradeCards: ALL_IMPLEMENTED_UPGRADE_CARDS,
      });
      sim.tide = 8;
      expect(applyUpgradeCard(sim, 'survival-aegis-discharge', ALL_IMPLEMENTED_UPGRADE_CARDS)).toBe(true);
      const ctrl = bot.createControllerState();
      let redlineTier2PlusTicks = 0;
      let overheats = 0;
      const aegisDummy = {
        id: 'slag-carapace',
        name: '试靶灰者',
        archetype: 'armored' as const,
        maxHp: 5_000_000,
        maxShield: 0,
        armor: 0,
        speed: 0,
        radius: 20,
        contactDamage: 0,
        reward: 0,
        kbResist: 1,
      };
      for (let t = 0; t < 1800; t += 1) {
        if (sim.ashers.length === 0) {
          spawnAsherFromSpec(sim, aegisDummy, 270, [], 260);
        }
        const snap = sim.ashers.map((a) =>
          makeAsher({ id: a.id, kind: a.kind, simX: a.x, simY: a.y, hp: a.hp, maxHp: a.maxHp, shield: a.shield }),
        );
        const dec = bot.decideThrottleAction(
          'tactical',
          'ashrain',
          {
            tick: sim.tick,
            tide: sim.tide,
            hitstopMs: 0,
            hp: sim.hp,
            maxHp: sim.maxHp,
            hasEngageable: true,
            ashers: snap,
            turret: {
              heat: sim.turret.heat,
              maxHeat: sim.turret.spec.maxHeat,
              overheated: sim.turret.overheated,
              throttleTier: sim.turret.throttleTier,
              inRedlineZone: sim.turret.inRedlineZone,
            },
          },
          ctrl,
          ['survival-aegis-discharge'],
        );
        const nextTier =
          dec.action === 'up'
            ? Math.min(3, sim.turret.throttleTier + 1)
            : dec.action === 'down'
              ? Math.max(0, sim.turret.throttleTier - 1)
              : sim.turret.throttleTier;
        const wasOh = sim.turret.overheated;
        stepSim(sim, { aimX: 270, aimY: 260, holdFire: !dec.holdFire, throttleTier: nextTier as 0 | 1 | 2 | 3 });
        if (!wasOh && sim.turret.overheated) overheats += 1;
        if (sim.turret.inRedlineZone && sim.turret.throttleTier >= 2) redlineTier2PlusTicks += 1;
      }
      expect(overheats).toBe(0);
      expect(redlineTier2PlusTicks, 'ashrain + #49 must fire Tier-2+ discharges during Redline cruise').toBeGreaterThanOrEqual(40);

      // (b) #31 casing-bypass & #17 armor-salvage-bounty mutually penalize (suppressShieldBreakTriggers)
      const baseCtx = { hp: 120, maxHp: 120, tide: 8, appliedCardIds: [] as string[] };
      expect(
        bot.selectUpgradeChoiceIndex(
          'tactical',
          'ridgebreaker',
          [
            { id: 'tide-armor-salvage-bounty', name: '碎甲充能赏金', kind: 'rule_card' },
            { id: 'survival-reactive-counterbarrage', name: '受击反制齐射', kind: 'rule_card' },
          ],
          { ...baseCtx, appliedCardIds: ['ballistics-casing-bypass'] },
        ),
      ).toBe(1);
      expect(
        bot.selectUpgradeChoiceIndex(
          'tactical',
          'ridgebreaker',
          [
            { id: 'ballistics-casing-bypass', name: '破壳穿芯弹', kind: 'rule_card' },
            { id: 'survival-reactive-counterbarrage', name: '受击反制齐射', kind: 'rule_card' },
          ],
          { ...baseCtx, appliedCardIds: ['tide-armor-salvage-bounty'] },
        ),
      ).toBe(1);

      // (c) #37 scorch-fuel-air is avoided on non-cinderlob turrets (no burn zones spawned by bot)
      expect(
        bot.selectUpgradeChoiceIndex(
          'tactical',
          'ashrain',
          [
            { id: 'ballistics-scorch-fuel-air', name: '焦域油气爆', kind: 'rule_card' },
            { id: 'survival-ablative-plates', name: '剥蚀护板', kind: 'rule_card' },
          ],
          { ...baseCtx, appliedCardIds: ['ballistics-ember-detonator'] },
        ),
      ).toBe(1);
    });

    it('[R34-3C/3D] captureEndPhaseHeapSnapshot returns pre-GC heap and readGitMetadata excludes tools/playtest/screens PNGs', async () => {
      // (a) [R34-3C] captureEndPhaseHeapSnapshot preserves pre-GC heap before running post-GC
      const timeline: Array<{ frame: number; tide: number; usedMb: number }> = [];
      const snap = await captureEndPhaseHeapSnapshot({
        isSettled: () => false,
        drainPendingHeapSamples: async () => undefined,
        endFrame: 500,
        endTide: 20,
        cdpHeapTimeline: timeline,
        readHeapUsedMb: async () => 92.4,
        collectPostGcMb: async () => 68.1,
      });
      expect((snap as { preGcUsedMb?: number | null }).preGcUsedMb).toBe(92.4);
      expect(snap.postGcEndMb).toBe(68.1);

      // (b) [R34-3D / R38-4] readGitMetadata ignores PNG changes in tools/playtest/screens/
      const tempRepo = mkdtempSync(join(tmpdir(), 'ashtide-r34-git-'));
      const cleanGitEnv: NodeJS.ProcessEnv = { ...process.env };
      delete cleanGitEnv['GIT_DIR'];
      delete cleanGitEnv['GIT_WORK_TREE'];
      delete cleanGitEnv['GIT_INDEX_FILE'];
      delete cleanGitEnv['GIT_COMMON_DIR'];
      try {
        const git = (args: readonly string[]): void => {
          const res = spawnSync('git', args, {
            cwd: tempRepo,
            env: cleanGitEnv,
            encoding: 'utf8',
            timeout: 15_000,
            windowsHide: true,
          });
          expect(res.error, `git ${args.join(' ')} error: ${res.error?.message}`).toBeUndefined();
          expect(res.status, `git ${args.join(' ')} failed: ${res.stderr}`).toBe(0);
        };
        git(['init']);
        git(['config', 'user.email', 'qa@example.com']);
        git(['config', 'user.name', 'QA']);
        mkdirSync(join(tempRepo, 'src'), { recursive: true });
        mkdirSync(join(tempRepo, 'tools', 'playtest', 'screens'), { recursive: true });
        writeFileSync(join(tempRepo, 'src', 'app.ts'), 'export const v = 1;\n');
        writeFileSync(join(tempRepo, 'index.html'), '<html></html>\n');
        writeFileSync(join(tempRepo, 'package.json'), '{"name":"t"}\n');
        writeFileSync(join(tempRepo, 'tools', 'playtest', 'bot.ts'), 'export const b = 1;\n');
        writeFileSync(join(tempRepo, 'tools', 'playtest', 'screens', 'sample.png'), 'png-v1');
        git(['add', '.']);
        git(['-c', 'commit.gpgsign=false', 'commit', '--no-verify', '-m', 'init']);

        const cleanMeta = readGitMetadata(tempRepo);
        expect(cleanMeta.qaHarnessDirty).toBe(false);
        expect(cleanMeta.qaHarnessTreeHash).not.toBeNull();

        // Dirtying a screenshot inside tools/playtest/screens/ MUST keep qaHarnessDirty=false!
        writeFileSync(join(tempRepo, 'tools', 'playtest', 'screens', 'sample.png'), 'png-v2-dirty');
        const dirtyPngMeta = readGitMetadata(tempRepo);
        expect(dirtyPngMeta.qaHarnessDirty, 'PNG inside tools/playtest/screens must not dirty qaHarnessDirty').toBe(false);

        // Committing a screenshot update MUST keep qaHarnessTreeHash identical!
        git(['add', 'tools/playtest/screens/sample.png']);
        git(['-c', 'commit.gpgsign=false', 'commit', '--no-verify', '-m', 'update screenshot']);
        const committedPngMeta = readGitMetadata(tempRepo);
        expect(committedPngMeta.qaHarnessTreeHash).toBe(cleanMeta.qaHarnessTreeHash);
      } finally {
        rmSync(tempRepo, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
      }
    }, 15_000);
  });

  describe('24. R35 4-Category Deep Audit & Live-Chrome Overheat Regression Tests (R35-1..R35-4)', () => {
    const dummyTarget = {
      id: 'ash-dragger',
      name: '试靶灰者',
      archetype: 'crawler' as const,
      maxHp: 5_000_000,
      maxShield: 0,
      armor: 0,
      speed: 0,
      radius: 14,
      contactDamage: 0,
      reward: 0,
      kbResist: 1,
    };

    it('[R35-1] eliminates live-Chrome ashlance Tide-18 #21+#22 overheat under 1-tick downshift latency & surge expiry', () => {
      const bot = createBotPolicyRuntime(readLiveBotCardConstants());
      const sim = createSimState(20261129, {
        ...turretDefToCreateSimOptions(TURRET_BY_ID.ashlance),
        enableUpgrades: false,
        maxHp: 2000,
        upgradeCards: ALL_IMPLEMENTED_UPGRADE_CARDS,
      });
      sim.tide = 18;
      const cards = [
        'ballistics-overkill-concussion',
        'chassis-gearshift-surge',
        'ballistics-gravity-tether',
        'ballistics-casing-bypass',
        'ballistics-trifurcate-prism',
        'survival-ablative-plates',
        'ballistics-arc-conductor',
        'chassis-redline-governor',
        'ballistics-sniper-horizon',
      ];
      for (const c of cards) {
        expect(applyUpgradeCard(sim, c, ALL_IMPLEMENTED_UPGRADE_CARDS)).toBe(true);
      }
      for (let i = 0; i < 4; i += 1) {
        expect(applyFieldTuning(sim, 'tuning-feed-servo')).toBe(true);
      }
      const applied = [...cards, 'tuning-feed-servo', 'tuning-feed-servo', 'tuning-feed-servo', 'tuning-feed-servo'];
      const ctrl = bot.createControllerState();
      spawnAsherFromSpec(sim, dummyTarget, 270, [], 260);
      let pendingKey: 'up' | 'down' | null = null;
      let overheats = 0;
      let redlineTicks = 0;
      for (let t = 0; t < 6000; t += 1) {
        const snap = sim.ashers.map((a) =>
          makeAsher({ id: a.id, kind: a.kind, simX: a.x, simY: a.y, hp: a.hp, maxHp: a.maxHp, shield: a.shield }),
        );
        const dec = bot.decideThrottleAction(
          'tactical',
          'ashlance',
          {
            tick: sim.tick,
            tide: 18,
            hitstopMs: 0,
            hp: sim.hp,
            maxHp: sim.maxHp,
            hasEngageable: true,
            ashers: snap,
            turret: {
              heat: sim.turret.heat,
              maxHeat: sim.turret.spec.maxHeat,
              overheated: sim.turret.overheated,
              throttleTier: sim.turret.throttleTier,
              inRedlineZone: sim.turret.inRedlineZone,
            },
          },
          ctrl,
          applied,
        );
        const appliedTier =
          pendingKey === 'up'
            ? Math.min(3, sim.turret.throttleTier + 1)
            : pendingKey === 'down'
              ? Math.max(0, sim.turret.throttleTier - 1)
              : sim.turret.throttleTier;
        pendingKey = dec.action === 'none' ? null : dec.action;
        const wasOh = sim.turret.overheated;
        stepSim(sim, { aimX: 270, aimY: 260, holdFire: !dec.holdFire, throttleTier: appliedTier as 0 | 1 | 2 | 3 });
        if (!wasOh && sim.turret.overheated) overheats += 1;
        if (sim.turret.inRedlineZone) redlineTicks += 1;
      }
      expect(overheats, 'ashlance Tide-18 #21+#22 must have 0 overheats even with 1-tick downshift latency').toBe(0);
      expect(redlineTicks / 6000).toBeGreaterThanOrEqual(0.7);
    });

    it('[R35-2] eliminates #49 aegis-discharge and #21 gearshift-surge zero-shot T1->T2->T1 bounce thrashing across heavy cannons', () => {
      const bot = createBotPolicyRuntime(readLiveBotCardConstants());
      const runBounceProbe = (turretId: TurretId, cardId: string): { bounces: number; overheats: number; upshifts: number } => {
        const sim = createSimState(20261129, {
          ...turretDefToCreateSimOptions(TURRET_BY_ID[turretId]),
          enableUpgrades: false,
          maxHp: 2000,
          upgradeCards: ALL_IMPLEMENTED_UPGRADE_CARDS,
        });
        sim.tide = 10;
        expect(applyUpgradeCard(sim, cardId, ALL_IMPLEMENTED_UPGRADE_CARDS)).toBe(true);
        const ctrl = bot.createControllerState();
        spawnAsherFromSpec(sim, dummyTarget, 270, [], 260);
        let bounces = 0;
        let upshifts = 0;
        let overheats = 0;
        let firedInT2 = false;
        let inPulseT2 = false;
        for (let t = 0; t < 1800; t += 1) {
          const snap = sim.ashers.map((a) =>
            makeAsher({ id: a.id, kind: a.kind, simX: a.x, simY: a.y, hp: a.hp, maxHp: a.maxHp, shield: a.shield }),
          );
          const dec = bot.decideThrottleAction(
            'tactical',
            turretId,
            {
              tick: sim.tick,
              tide: 10,
              hitstopMs: 0,
              hp: sim.hp,
              maxHp: sim.maxHp,
              hasEngageable: true,
              ashers: snap,
              turret: {
                heat: sim.turret.heat,
                maxHeat: sim.turret.spec.maxHeat,
                overheated: sim.turret.overheated,
                throttleTier: sim.turret.throttleTier,
                inRedlineZone: sim.turret.inRedlineZone,
              },
            },
            ctrl,
            [cardId],
          );
          const prevTier = sim.turret.throttleTier;
          const nextTier =
            dec.action === 'up'
              ? Math.min(3, prevTier + 1)
              : dec.action === 'down'
                ? Math.max(0, prevTier - 1)
                : prevTier;
          if (prevTier === 1 && nextTier === 2) {
            upshifts += 1;
            inPulseT2 = true;
            firedInT2 = false;
          } else if (prevTier === 2 && nextTier === 1 && inPulseT2) {
            if (!firedInT2) bounces += 1;
            inPulseT2 = false;
          }
          const wasOh = sim.turret.overheated;
          const res = stepSim(sim, { aimX: 270, aimY: 260, holdFire: !dec.holdFire, throttleTier: nextTier as 0 | 1 | 2 | 3 });
          if (inPulseT2 && res.some((e) => e.type === 'fire')) {
            firedInT2 = true;
          }
          if (!wasOh && sim.turret.overheated) overheats += 1;
        }
        return { bounces, overheats, upshifts };
      };

      for (const tid of ['ashlance', 'tidereel', 'mawbore', 'ridgebreaker'] as const) {
        const probe = runBounceProbe(tid, 'survival-aegis-discharge');
        expect(probe.upshifts, `${tid} + #49 must actually perform Tier 1->2 upshifts (non-vacuous)`).toBeGreaterThan(0);
        expect(probe.overheats, `${tid} + #49 overheated`).toBe(0);
        expect(probe.bounces, `${tid} + #49 zero-shot T1->T2->T1 bounces (${probe.bounces}/${probe.upshifts})`).toBe(0);
      }
      const cinderSurge = runBounceProbe('cinderlob', 'chassis-gearshift-surge');
      expect(cinderSurge.upshifts, 'cinderlob + #21 must perform Tier 1->2 upshifts (non-vacuous)').toBeGreaterThan(0);
      expect(cinderSurge.overheats).toBe(0);
      expect(
        cinderSurge.bounces,
        `cinderlob + #21 zero-shot T1->T2->T1 bounces (${cinderSurge.bounces}/${cinderSurge.upshifts})`,
      ).toBe(0);
    });

    it('[R35-3] #23 quench-discharge respects directional +-12 deg aim cone, skips invulnerable Bosses, and uses live a.radius', () => {
      const bot = createBotPolicyRuntime(readLiveBotCardConstants());
      // Flank enemy at (110, 690) is within 233.5px radial distance, BUT turret aims at Boss at (430, 320) (53 deg off flank!) -> MUST NOT blind dump!
      const offConeCtrl = bot.createControllerState();
      const offConeDec = bot.decideThrottleAction(
        'tactical',
        'ridgebreaker',
        {
          tick: 400,
          tide: 10,
          hitstopMs: 0,
          hp: 100,
          maxHp: 100,
          hasEngageable: true,
          aimX: 430,
          aimY: 320,
          ashers: [
            makeAsher({ id: 1, kind: 'ash-dragger', simX: 110, simY: 690, radius: 12 }),
            makeAsher({ id: 2, kind: 'tidebringer-veilcaster', isBoss: true, simX: 430, simY: 320, radius: 44, telegraphKind: 'ranged_barrage' }),
          ],
          turret: { heat: 89.5, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: true },
        } as Parameters<typeof bot.decideThrottleAction>[2],
        offConeCtrl,
        ['chassis-quench-discharge'],
      );
      expect(offConeDec.action, 'off-cone flank enemy (53 deg away from aim ray) must NOT trigger blind quench dump').toBe('none');
      expect(offConeDec.holdFire).toBe(true);

      // Invulnerable Boss inside cone range MUST NOT trigger blind quench dump either!
      const invBossCtrl = bot.createControllerState();
      const invBossDec = bot.decideThrottleAction(
        'tactical',
        'ridgebreaker',
        {
          tick: 400,
          tide: 10,
          hitstopMs: 0,
          hp: 100,
          maxHp: 100,
          hasEngageable: true,
          aimX: 270,
          aimY: 620,
          ashers: [
            makeAsher({ id: 3, kind: 'tidebringer-ironspine', isBoss: true, invulnerable: true, simX: 270, simY: 620, radius: 44 }),
          ],
          turret: { heat: 89.5, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: true },
        } as Parameters<typeof bot.decideThrottleAction>[2],
        invBossCtrl,
        ['chassis-quench-discharge'],
      );
      expect(invBossDec.action, 'invulnerable Boss must NOT trigger blind quench dump').toBe('none');
      expect(invBossDec.holdFire).toBe(true);

      // Engageable enemy directly along aim cone (270, 620) MUST allow quench dump!
      const inConeCtrl = bot.createControllerState();
      const inConeDec = bot.decideThrottleAction(
        'tactical',
        'ridgebreaker',
        {
          tick: 400,
          tide: 10,
          hitstopMs: 0,
          hp: 100,
          maxHp: 100,
          hasEngageable: true,
          aimX: 270,
          aimY: 620,
          ashers: [makeAsher({ id: 4, kind: 'ash-dragger', simX: 270, simY: 620, radius: 12 })],
          turret: { heat: 89.5, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: true },
        } as Parameters<typeof bot.decideThrottleAction>[2],
        inConeCtrl,
        ['chassis-quench-discharge'],
      );
      expect(inConeDec.action, 'in-cone engageable enemy MUST allow quench dump').toBe('down');
    });

    it('[R35-4] createBotPolicyRuntime() defaults match live main@c9199c9 readLiveBotCardConstants() 1:1', () => {
      const defaultBot = createBotPolicyRuntime();
      const liveBot = createBotPolicyRuntime(readLiveBotCardConstants());
      expect(
        defaultBot.computeEffectiveHeatPerShot('cinderlob', ['survival-redline-adrenaline'], 25, 100, 0, 0.75),
      ).toBeCloseTo(
        liveBot.computeEffectiveHeatPerShot('cinderlob', ['survival-redline-adrenaline'], 25, 100, 0, 0.75),
        6,
      );
      expect(
        defaultBot.computeEffectiveHeatPerShot('cinderlob', ['ballistics-scorch-fuel-air'], 100, 100, 0, 0.75),
      ).toBeCloseTo(
        liveBot.computeEffectiveHeatPerShot('cinderlob', ['ballistics-scorch-fuel-air'], 100, 100, 0, 0.75),
        6,
      );
      expect(
        defaultBot.computeEffectiveHeatPerShot('mawbore', ['chassis-charge-capacitor'], 100, 100, 0, 0.75),
      ).toBeCloseTo(
        liveBot.computeEffectiveHeatPerShot('mawbore', ['chassis-charge-capacitor'], 100, 100, 0, 0.75),
        6,
      );
      const dragger = makeAsher({ kind: 'ash-dragger', simY: 200 });
      expect(defaultBot.estimateAsherWorldSpeed(dragger, ['tide-glass-bounty'])).toBeCloseTo(
        liveBot.estimateAsherWorldSpeed(dragger, ['tide-glass-bounty']),
        6,
      );
      // Sniper-horizon threshold parity: enemy at dist=460px (y=400) is NOT > 487.5px so closer target (y=500) wins!
      const far460 = makeAsher({ id: 1, kind: 'ash-dragger', simX: 270, simY: 400 });
      const near360 = makeAsher({ id: 2, kind: 'ash-dragger', simX: 270, simY: 500 });
      expect(defaultBot.decideAim('tactical', 'ashrain', [far460, near360], ['ballistics-sniper-horizon']).aimY).toBe(
        liveBot.decideAim('tactical', 'ashrain', [far460, near360], ['ballistics-sniper-horizon']).aimY,
      );
    });
  });

  describe('25. R36 4-Category Deep Audit Regression Tests (R36-1..R36-5)', () => {
    const dummyTarget = {
      id: 'slag-carapace',
      name: '试靶重灰',
      archetype: 'armored' as const,
      maxHp: 5_000_000,
      maxShield: 0,
      armor: 10,
      speed: 0,
      radius: 20,
      contactDamage: 0,
      reward: 0,
      kbResist: 1,
    };

    it('[R36-1] eliminates 1-tick upshift latency overheats on #21 gearshift-surge + adrenaline / #37', () => {
      const bot = createBotPolicyRuntime(readLiveBotCardConstants());
      const runUpshiftLatencyProbe = (
        turretId: TurretId,
        cards: readonly string[],
        hpRatio: number,
      ): { overheats: number; shots: number; upshifts: number } => {
        const sim = createSimState(20261129, {
          ...turretDefToCreateSimOptions(TURRET_BY_ID[turretId]),
          enableUpgrades: false,
          maxHp: 2000,
          upgradeCards: ALL_IMPLEMENTED_UPGRADE_CARDS,
        });
        sim.tide = 14;
        sim.hp = Math.round(sim.maxHp * hpRatio);
        for (const c of cards) {
          expect(applyUpgradeCard(sim, c, ALL_IMPLEMENTED_UPGRADE_CARDS)).toBe(true);
        }
        const ctrl = bot.createControllerState();
        spawnAsherFromSpec(sim, dummyTarget, 270, [], 260);
        let pendingKey: 'up' | 'down' | null = null;
        let overheats = 0;
        let shots = 0;
        let upshifts = 0;
        for (let t = 0; t < 3000; t += 1) {
          const snap = sim.ashers.map((a) =>
            makeAsher({ id: a.id, kind: a.kind, simX: a.x, simY: a.y, hp: a.hp, maxHp: a.maxHp, shield: a.shield }),
          );
          const dec = bot.decideThrottleAction(
            'tactical',
            turretId,
            {
              tick: sim.tick,
              tide: 14,
              hitstopMs: 0,
              hp: sim.hp,
              maxHp: sim.maxHp,
              hasEngageable: true,
              ashers: snap,
              turret: {
                heat: sim.turret.heat,
                maxHeat: sim.turret.spec.maxHeat,
                overheated: sim.turret.overheated,
                throttleTier: sim.turret.throttleTier,
                inRedlineZone: sim.turret.inRedlineZone,
              },
            },
            ctrl,
            cards,
          );
          const appliedTier =
            pendingKey === 'up'
              ? Math.min(3, sim.turret.throttleTier + 1)
              : pendingKey === 'down'
                ? Math.max(0, sim.turret.throttleTier - 1)
                : sim.turret.throttleTier;
          if (appliedTier > sim.turret.throttleTier) upshifts += 1;
          pendingKey = dec.action === 'none' ? null : dec.action;
          const wasOh = sim.turret.overheated;
          const evs = stepSim(sim, {
            aimX: 270,
            aimY: 260,
            holdFire: !dec.holdFire,
            throttleTier: appliedTier as 0 | 1 | 2 | 3,
          });
          if (evs.some((e) => e.type === 'fire')) shots += 1;
          if (!wasOh && sim.turret.overheated) overheats += 1;
        }
        return { overheats, shots, upshifts };
      };

      const ridge = runUpshiftLatencyProbe(
        'ridgebreaker',
        ['chassis-gearshift-surge', 'survival-redline-adrenaline'],
        0.3,
      );
      expect(ridge.shots, 'ridgebreaker #21+adrenaline must actively fire (non-vacuous)').toBeGreaterThan(20);
      expect(ridge.upshifts, 'ridgebreaker #21+adrenaline must upshift (non-vacuous)').toBeGreaterThan(0);
      expect(ridge.overheats, 'ridgebreaker #21+adrenaline @ 30% HP must have 0 overheats under 1-tick upshift latency').toBe(0);

      const cinder = runUpshiftLatencyProbe(
        'cinderlob',
        ['ballistics-scorch-fuel-air', 'chassis-gearshift-surge', 'survival-redline-adrenaline'],
        0.3,
      );
      expect(cinder.shots, 'cinderlob #37+#21+adrenaline must actively fire (non-vacuous)').toBeGreaterThan(15);
      expect(cinder.upshifts, 'cinderlob #37+#21+adrenaline must upshift (non-vacuous)').toBeGreaterThan(0);
      expect(cinder.overheats, 'cinderlob #37+#21+adrenaline @ 30% HP must have 0 overheats under 1-tick upshift latency').toBe(0);
    });

    it('[R36-2] eliminates #49 aegis-discharge + #22 redline-governor zero-shot T1->T2->T1 bounces under both 0-tick and 1-tick latency', () => {
      const bot = createBotPolicyRuntime(readLiveBotCardConstants());
      const runComboBounceProbe = (
        latencyTicks: 0 | 1,
      ): { bounces: number; overheats: number; upshifts: number } => {
        const sim = createSimState(20261129, {
          ...turretDefToCreateSimOptions(TURRET_BY_ID.ashlance),
          enableUpgrades: false,
          maxHp: 2000,
          upgradeCards: ALL_IMPLEMENTED_UPGRADE_CARDS,
        });
        sim.tide = 10;
        const cards = ['survival-aegis-discharge', 'chassis-redline-governor'];
        for (const c of cards) {
          expect(applyUpgradeCard(sim, c, ALL_IMPLEMENTED_UPGRADE_CARDS)).toBe(true);
        }
        const ctrl = bot.createControllerState();
        spawnAsherFromSpec(sim, dummyTarget, 270, [], 260);
        let pendingKey: 'up' | 'down' | null = null;
        let bounces = 0;
        let upshifts = 0;
        let overheats = 0;
        let firedInT2 = false;
        let inPulseT2 = false;
        for (let t = 0; t < 2400; t += 1) {
          const snap = sim.ashers.map((a) =>
            makeAsher({ id: a.id, kind: a.kind, simX: a.x, simY: a.y, hp: a.hp, maxHp: a.maxHp, shield: a.shield }),
          );
          const dec = bot.decideThrottleAction(
            'tactical',
            'ashlance',
            {
              tick: sim.tick,
              tide: 10,
              hitstopMs: 0,
              hp: sim.hp,
              maxHp: sim.maxHp,
              hasEngageable: true,
              ashers: snap,
              turret: {
                heat: sim.turret.heat,
                maxHeat: sim.turret.spec.maxHeat,
                overheated: sim.turret.overheated,
                throttleTier: sim.turret.throttleTier,
                inRedlineZone: sim.turret.inRedlineZone,
              },
            },
            ctrl,
            cards,
          );
          const prevTier = sim.turret.throttleTier;
          const activeAction = latencyTicks === 0 ? dec.action : (pendingKey ?? 'none');
          pendingKey = dec.action === 'none' ? null : dec.action;
          const nextTier =
            activeAction === 'up'
              ? Math.min(3, prevTier + 1)
              : activeAction === 'down'
                ? Math.max(0, prevTier - 1)
                : prevTier;
          if (prevTier === 1 && nextTier === 2) {
            upshifts += 1;
            inPulseT2 = true;
            firedInT2 = false;
          } else if (prevTier === 2 && nextTier === 1 && inPulseT2) {
            if (!firedInT2) bounces += 1;
            inPulseT2 = false;
          }
          const wasOh = sim.turret.overheated;
          const evs = stepSim(sim, {
            aimX: 270,
            aimY: 260,
            holdFire: !dec.holdFire,
            throttleTier: nextTier as 0 | 1 | 2 | 3,
          });
          if (inPulseT2 && evs.some((e) => e.type === 'fire')) {
            firedInT2 = true;
          }
          if (!wasOh && sim.turret.overheated) overheats += 1;
        }
        return { bounces, overheats, upshifts };
      };

      for (const lat of [0, 1] as const) {
        const res = runComboBounceProbe(lat);
        expect(res.upshifts, `ashlance #49+#22 (${lat}L) must upshift into T2 (non-vacuous)`).toBeGreaterThan(0);
        expect(res.overheats, `ashlance #49+#22 (${lat}L) overheated`).toBe(0);
        expect(
          res.bounces,
          `ashlance #49+#22 (${lat}L) zero-shot T1->T2->T1 bounces (${res.bounces}/${res.upshifts})`,
        ).toBe(0);
      }
    });

    it('[R36-4 / R37-4 / R39-6 / R41-A1 / R43-2 / R47-A / R47-D] verifies all 24 BotCardConstants live SSOT parity & fallback invariants plus non-vacuous #37 66.5px (0.95x) cluster, #23 288t cooldown / 42t recovery, #57 mortarFuseAddSec / #30 1.12x heat, #07 cold-bore / #49 aegisShieldCost / dynamic cardConflicts & cardExcludedTurrets, feed-servo 0.992x heat, and two-sided sniper straddle', () => {
      const defaultBot = createBotPolicyRuntime();
      const liveConsts = readLiveBotCardConstants();
      const liveBot = createBotPolicyRuntime(liveConsts);
      // (a) Exact live SSOT injection parity + no-arg fallback structural parity & dynamic-field bounds
      expect(Object.keys(liveConsts).length).toBeGreaterThanOrEqual(24);
      expect(liveBot.CARD_CONSTANTS).toEqual(liveConsts);
      expect(Object.keys(defaultBot.CARD_CONSTANTS).sort()).toEqual(Object.keys(liveConsts).sort());
      const {
        coldBoreHotThreshold: defaultHotThreshold,
        cardConflicts: defaultConflicts,
        cardExcludedTurrets: defaultExcludedTurrets,
        ...defaultStructural
      } = defaultBot.CARD_CONSTANTS;
      const {
        coldBoreHotThreshold: liveHotThreshold,
        cardConflicts: liveConflicts,
        cardExcludedTurrets: liveExcludedTurrets,
        ...liveStructural
      } = liveConsts;
      expect(defaultStructural).toEqual(liveStructural);
      expect(Number.isFinite(defaultHotThreshold)).toBe(true);
      expect(defaultHotThreshold).toBeGreaterThanOrEqual(45);
      expect(defaultHotThreshold).toBeLessThanOrEqual(60);
      expect(Number.isFinite(liveHotThreshold)).toBe(true);
      expect(liveHotThreshold).toBeGreaterThanOrEqual(45);
      expect(liveHotThreshold).toBeLessThanOrEqual(60);
      expect(Object.keys(defaultConflicts).length).toBeGreaterThanOrEqual(11);
      expect(Object.keys(liveConflicts).length).toBeGreaterThanOrEqual(11);
      expect(Object.keys(defaultExcludedTurrets).length).toBeGreaterThanOrEqual(23);
      expect(Object.keys(liveExcludedTurrets).length).toBeGreaterThanOrEqual(23);
      const baseHeat = defaultBot.computeEffectiveHeatPerShot('cinderlob', [], 100, 100, 0, 0.75);
      const servoHeat = defaultBot.computeEffectiveHeatPerShot(
        'cinderlob',
        ['tuning-feed-servo', 'tuning-feed-servo'],
        100,
        100,
        0,
        0.75,
      );
      expect(servoHeat).toBeCloseTo(baseHeat * Math.pow(liveConsts.feedServoHeatMult, 2), 6);

      // (b) [R39-6 / R40-5] Derive #37 reachable pair dynamically from live fuelAirBlastRadiusMult * blastRadius
      const fuelAirRadius =
        liveConsts.fuelAirBlastRadiusMult * TURRET_BY_ID.cinderlob.stats.blastRadius;
      const inHalfSep = Math.floor(fuelAirRadius - 0.5);
      const c1 = makeAsher({ id: 951, kind: 'ember-spitter', simX: 270 - inHalfSep, simY: 330, radius: 10 });
      const c2 = makeAsher({ id: 952, kind: 'ember-spitter', simX: 270 + inHalfSep, simY: 330, radius: 10 });
      const clusterAim = defaultBot.decideAim('tactical', 'cinderlob', [c1, c2], ['ballistics-scorch-fuel-air']);
      expect(
        Math.abs(clusterAim.aimX - 270),
        `cinderlob + #37 (${fuelAirRadius.toFixed(1)}px radius) must cluster dx=${inHalfSep * 2} pair at midpoint x=270`,
      ).toBeLessThanOrEqual(5);

      // (c) [R40-5] Two-sided sniper-horizon straddle derived dynamically from live sniperFarWorldPx
      const nearY = Math.round(TURRET_Y - (liveConsts.sniperFarWorldPx - 120));
      const belowY = Math.round(TURRET_Y - (liveConsts.sniperFarWorldPx - 25));
      const aboveY = Math.round(TURRET_Y - (liveConsts.sniperFarWorldPx + 15));
      const nearTarget = makeAsher({ id: 960, kind: 'ash-dragger', simX: 270, simY: nearY });
      const belowTarget = makeAsher({ id: 961, kind: 'ash-dragger', simX: 270, simY: belowY });
      const aboveTarget = makeAsher({ id: 962, kind: 'ash-dragger', simX: 270, simY: aboveY });
      expect(
        defaultBot.decideAim('tactical', 'ashrain', [belowTarget, nearTarget], ['ballistics-sniper-horizon']).aimY,
      ).toBe(nearY);
      expect(
        defaultBot.decideAim('tactical', 'ashrain', [aboveTarget, nearTarget], ['ballistics-sniper-horizon']).aimY,
      ).toBe(aboveY);

      // (d) #23 quench recovery duration matches live 42t (0.70s), not stale 60t (1.0s)
      const qCtrl = defaultBot.createControllerState();
      qCtrl.lastObservedTier = 1;
      qCtrl.lastHeatRatio = 0.82;
      defaultBot.decideThrottleAction(
        'tactical',
        'ridgebreaker',
        {
          tick: 200,
          tide: 10,
          hitstopMs: 0,
          hp: 100,
          maxHp: 100,
          hasEngageable: true,
          ashers: [makeAsher({ id: 970, kind: 'ash-dragger', simX: 270, simY: 640 })],
          turret: { heat: 60, maxHeat: 100, overheated: false, throttleTier: 0, inRedlineZone: false },
        },
        qCtrl,
        ['chassis-quench-discharge'],
      );
      expect(qCtrl.quenchCooldownUntilTick).toBe(200 + liveConsts.quenchCooldownTicks);
      expect(qCtrl.quenchRecoveryEndTick).toBe(200 + liveConsts.quenchRecoveryTicks);
    });
  });

  describe('26. R37 4-Category Deep Audit & Live-Chrome tidereel T15 Overheat Regression Tests (R37-1..R37-4)', () => {
    const dummyTarget = {
      id: 'slag-carapace',
      name: '试靶重灰',
      archetype: 'armored' as const,
      maxHp: 5_000_000,
      maxShield: 0,
      armor: 10,
      speed: 0,
      radius: 20,
      contactDamage: 0,
      reward: 0,
      kbResist: 1,
    };

    it('[R37-1] eliminates live-Chrome tidereel Tide-15 kill-vent + #22 overheat against Breachfang/Ironspine P2 +16 heat_flare', () => {
      const bot = createBotPolicyRuntime(readLiveBotCardConstants());
      const runBossFlareTrial = (
        turretId: TurretId,
        startTide: 5 | 15,
        cards: readonly string[],
        tunings: readonly string[],
        latencyTicks: 0 | 1,
      ): { overheats: number; shots: number; bossSawPhase2: boolean } => {
        const sim = createSimState(20261129, {
          ...turretDefToCreateSimOptions(TURRET_BY_ID[turretId]),
          startTide,
          enableUpgrades: false,
          maxHp: 4000,
          upgradeCards: ALL_IMPLEMENTED_UPGRADE_CARDS,
        });
        for (const c of cards) {
          expect(applyUpgradeCard(sim, c, ALL_IMPLEMENTED_UPGRADE_CARDS)).toBe(true);
        }
        for (const tu of tunings) {
          expect(applyFieldTuning(sim, tu)).toBe(true);
        }
        const applied = [...cards, ...tunings];
        const ctrl = bot.createControllerState();
        let pendingKey: 'up' | 'down' | null = null;
        let overheats = 0;
        let shots = 0;
        let bossSawPhase2 = false;
        for (let t = 0; t < 2600; t += 1) {
          if (sim.tide !== startTide || sim.phase !== 'combat') break;
          const snap = sim.ashers.map((a) => {
            if (a.isBoss && a.formIndex === 2) bossSawPhase2 = true;
            return makeAsher({
              id: a.id,
              kind: a.kind,
              name: a.name,
              isBoss: a.isBoss,
              formIndex: a.formIndex,
              invulnerable: (a.phaseTransitionTicks ?? 0) > 0,
              telegraphKind: a.telegraphKind ?? null,
              simX: a.x,
              simY: a.y,
              hp: a.hp,
              maxHp: a.maxHp,
              shield: a.shield,
              radius: a.radius,
            });
          });
          const aim = bot.decideAim('tactical', turretId, snap, applied);
          const dec = bot.decideThrottleAction(
            'tactical',
            turretId,
            {
              tick: sim.tick,
              tide: startTide,
              hitstopMs: 0,
              hp: sim.hp,
              maxHp: sim.maxHp,
              hasEngageable: aim.hasEngageable,
              aimX: aim.aimX,
              aimY: aim.aimY,
              ashers: snap,
              turret: {
                heat: sim.turret.heat,
                maxHeat: sim.turret.spec.maxHeat,
                overheated: sim.turret.overheated,
                throttleTier: sim.turret.throttleTier,
                inRedlineZone: sim.turret.inRedlineZone,
              },
            },
            ctrl,
            applied,
          );
          const prevTier = sim.turret.throttleTier;
          const activeAction = latencyTicks === 0 ? dec.action : (pendingKey ?? 'none');
          pendingKey = dec.action === 'none' ? null : dec.action;
          const nextTier =
            activeAction === 'up'
              ? Math.min(3, prevTier + 1)
              : activeAction === 'down'
                ? Math.max(0, prevTier - 1)
                : prevTier;
          const wasOh = sim.turret.overheated;
          const evs = stepSim(sim, {
            aimX: aim.aimX,
            aimY: aim.aimY,
            holdFire: aim.hasEngageable && !aim.holdFire && !dec.holdFire,
            throttleTier: nextTier as 0 | 1 | 2 | 3,
          });
          if (evs.some((e) => e.type === 'fire')) shots += 1;
          if (!wasOh && sim.turret.overheated) overheats += 1;
        }
        return { overheats, shots, bossSawPhase2 };
      };

      // Deterministic Breachfang P2 (+16 heat_flare, 54t telegraph) thermodynamic checkmate repro:
      // Starting 0.5% below safeCeiling right as pressureCooldownTicks===1 triggers a legal shot on the
      // telegraph-start tick; with kill-vent (0.66x passive cool), 54t cools only 12.00 < 16 heat!
      const runDeterministicBreachfangP2 = (turretId: TurretId, cards: readonly string[]): number => {
        const sim = createSimState(20261129, {
          ...turretDefToCreateSimOptions(TURRET_BY_ID[turretId]),
          startTide: 15,
          enableUpgrades: false,
          maxHp: 4000,
          upgradeCards: ALL_IMPLEMENTED_UPGRADE_CARDS,
        });
        for (const c of cards) {
          expect(applyUpgradeCard(sim, c, ALL_IMPLEMENTED_UPGRADE_CARDS)).toBe(true);
        }
        // Advance until Breachfang spawns, then place it cleanly into Phase 2 with huge HP & pressureCooldownTicks=1
        for (let i = 0; i < 600 && !sim.ashers.some((a) => a.isBoss); i += 1) {
          stepSim(sim, { aimX: 270, aimY: 260, holdFire: false, throttleTier: 1 });
        }
        const boss = sim.ashers.find((a) => a.isBoss)!;
        expect(boss).toBeDefined();
        sim.ashers.splice(0, sim.ashers.length, boss);
        boss.y = 540;
        boss.formIndex = 2;
        boss.phaseTransitionTicks = 0;
        boss.telegraphKind = null;
        boss.telegraphTicksLeft = 0;
        boss.shield = 0;
        boss.maxShield = 0;
        boss.maxHp = 5_000_000;
        boss.hp = 2_500_000;
        boss.pressureCooldownTicks = 1;
        // Start just below the un-reserved Tier-1 ceiling (0.855 with #22, 0.955 without #22 -> minus 1 shot)
        const unreservedCeil = bot.computeSafeCeiling(turretId, 1, sim.turret.spec.maxHeat, cards, sim.hp, sim.maxHp, false, 0, 0, 0.72);
        sim.turret.throttleTier = 1;
        sim.turret.overheated = false;
        sim.turret.heat = (unreservedCeil - 0.005) * sim.turret.spec.maxHeat;
        sim.turret.fireCooldown = 0;
        const ctrl = bot.createControllerState();
        let overheats = 0;
        for (let t = 0; t < 120; t += 1) {
          const snap = sim.ashers.map((a) =>
            makeAsher({
              id: a.id,
              kind: a.kind,
              name: a.name,
              isBoss: a.isBoss,
              formIndex: a.formIndex,
              invulnerable: (a.phaseTransitionTicks ?? 0) > 0,
              telegraphKind: a.telegraphKind ?? null,
              simX: a.x,
              simY: a.y,
              hp: a.hp,
              maxHp: a.maxHp,
              shield: a.shield,
              radius: a.radius,
            }),
          );
          const dec = bot.decideThrottleAction(
            'tactical',
            turretId,
            {
              tick: sim.tick,
              tide: 15,
              hitstopMs: 0,
              hp: sim.hp,
              maxHp: sim.maxHp,
              hasEngageable: true,
              aimX: boss.x,
              aimY: boss.y,
              ashers: snap,
              turret: {
                heat: sim.turret.heat,
                maxHeat: sim.turret.spec.maxHeat,
                overheated: sim.turret.overheated,
                throttleTier: sim.turret.throttleTier,
                inRedlineZone: sim.turret.inRedlineZone,
              },
            },
            ctrl,
            cards,
          );
          const nextTier =
            dec.action === 'up'
              ? Math.min(3, sim.turret.throttleTier + 1)
              : dec.action === 'down'
                ? Math.max(0, sim.turret.throttleTier - 1)
                : sim.turret.throttleTier;
          const wasOh = sim.turret.overheated;
          stepSim(sim, { aimX: boss.x, aimY: boss.y, holdFire: !dec.holdFire, throttleTier: nextTier as 0 | 1 | 2 | 3 });
          if (!wasOh && sim.turret.overheated) overheats += 1;
        }
        return overheats;
      };

      // Note: #22 chassis-redline-governor excludes cinderlob, mawbore & ridgebreaker
      for (const tid of ['tidereel', 'ashrain', 'ashlance'] as const) {
        expect(
          runDeterministicBreachfangP2(tid, ['chassis-kill-vent', 'chassis-redline-governor']),
          `${tid} + kill-vent + #22 must NOT checkmate-overheat on Breachfang P2 +16 heat_flare`,
        ).toBe(0);
      }
      expect(
        runDeterministicBreachfangP2('tidereel', ['chassis-kill-vent']),
        'tidereel + kill-vent (without #22) must NOT checkmate-overheat on Breachfang P2 +16 heat_flare',
      ).toBe(0);

      // Live-Chrome Tide-15 tidereel loadout from qa-c9199c9/tidereel-tactical.json:
      // unconditionally apply core heat/flare/throttle cards (#02/#22/#49/#21) and filter non-heat
      // decorative cards against live SSOT excludedTurrets (e.g. #12 excluded on tidereel post-Commit 5E).
      const tidereelCoreHeatCards = [
        'chassis-kill-vent',
        'chassis-redline-governor',
        'survival-aegis-discharge',
        'chassis-gearshift-surge',
      ] as const;
      const liveExcludedMap = readLiveBotCardConstants().cardExcludedTurrets;
      const tidereelDecorativeCombatCards = [
        'ballistics-arc-conductor',
        'ballistics-casing-bypass',
        'ballistics-sniper-horizon',
        'ballistics-gravity-tether',
      ].filter((cid) => !(liveExcludedMap[cid] ?? []).includes('tidereel'));
      const tidereelT15Cards = [...tidereelCoreHeatCards, ...tidereelDecorativeCombatCards];
      const tidereelT15Tunings = [
        'tuning-feed-servo',
        'tuning-barrel-rifling',
        'tuning-barrel-rifling',
        'tuning-slag-coating',
        'tuning-slag-coating',
        'tuning-feed-servo',
      ];
      for (const lat of [0, 1] as const) {
        const res = runBossFlareTrial('tidereel', 15, tidereelT15Cards, tidereelT15Tunings, lat);
        expect(res.bossSawPhase2, `tidereel T15 (${lat}L) must reach Breachfang P2 (non-vacuous)`).toBe(true);
        expect(res.shots, `tidereel T15 (${lat}L) must actively fire (non-vacuous)`).toBeGreaterThan(30);
        expect(res.overheats, `tidereel T15 (${lat}L) must have 0 overheats against Breachfang P2 +16 heat_flare`).toBe(0);
      }

      // Ironspine P2 + kill-vent + #22 on ashlance (0L) & tidereel (1L)
      const ironLance = runBossFlareTrial('ashlance', 5, ['chassis-kill-vent', 'chassis-redline-governor'], [], 0);
      expect(ironLance.bossSawPhase2).toBe(true);
      expect(ironLance.overheats, 'ashlance + kill-vent + #22 must have 0 overheats on Ironspine P2').toBe(0);

      const ironReel = runBossFlareTrial('tidereel', 5, ['chassis-kill-vent', 'chassis-redline-governor'], [], 1);
      expect(ironReel.bossSawPhase2).toBe(true);
      expect(ironReel.overheats, 'tidereel + kill-vent + #22 (1L) must have 0 overheats on Ironspine P2').toBe(0);

      // Verify BASE_COOL_RATE parity across all 6 turrets & all live CARD_CONSTANTS fields
      const liveConsts = readLiveBotCardConstants();
      const liveBot = createBotPolicyRuntime(liveConsts);
      const defaultBot = createBotPolicyRuntime();
      expect(Object.keys(liveConsts).length).toBeGreaterThanOrEqual(24);
      expect(liveBot.CARD_CONSTANTS).toEqual(liveConsts);
      expect(Object.keys(defaultBot.CARD_CONSTANTS).sort()).toEqual(Object.keys(liveConsts).sort());
      const {
        coldBoreHotThreshold: defaultHot,
        cardConflicts: defaultConf,
        cardExcludedTurrets: defaultExcl,
        ...defaultRest
      } = defaultBot.CARD_CONSTANTS;
      const {
        coldBoreHotThreshold: _liveHot,
        cardConflicts: _liveConf,
        cardExcludedTurrets: _liveExcl,
        ...liveRest
      } = liveConsts;
      void _liveHot;
      void _liveConf;
      void _liveExcl;
      expect(defaultRest).toEqual(liveRest);
      expect(defaultHot).toBeGreaterThanOrEqual(45);
      expect(defaultHot).toBeLessThanOrEqual(60);
      expect(Object.keys(defaultConf).length).toBeGreaterThanOrEqual(11);
      expect(Object.keys(defaultExcl).length).toBeGreaterThanOrEqual(23);
      for (const tid of ['ashrain', 'ashlance', 'tidereel', 'mawbore', 'ridgebreaker', 'cinderlob'] as const) {
        expect(defaultBot.BASE_COOL_RATE[tid]).toBeCloseTo(
          turretDefToCreateSimOptions(TURRET_BY_ID[tid]).turretSpec.coolRate,
          6,
        );
      }
    });

    it('[R37-2] eliminates remaining zero-shot T1->T2->T1 bounces (light turrets #21 1L, #49 sub-Redline fast-climb, #21+charge-capacitor)', () => {
      const bot = createBotPolicyRuntime(readLiveBotCardConstants());
      const runBounceTrial = (
        turretId: TurretId,
        cards: readonly string[],
        latencyTicks: 0 | 1,
      ): { bounces: number; upshifts: number; overheats: number; shackleSeen: boolean } => {
        const sim = createSimState(20261129, {
          ...turretDefToCreateSimOptions(TURRET_BY_ID[turretId]),
          enableUpgrades: false,
          maxHp: 2000,
          upgradeCards: ALL_IMPLEMENTED_UPGRADE_CARDS,
        });
        sim.tide = 10;
        for (const c of cards) {
          expect(applyUpgradeCard(sim, c, ALL_IMPLEMENTED_UPGRADE_CARDS)).toBe(true);
        }
        const ctrl = bot.createControllerState();
        spawnAsherFromSpec(sim, dummyTarget, 270, [], 260);
        if (cards.includes('ballistics-pain-shackle')) {
          spawnAsherFromSpec(sim, dummyTarget, 270, [], 290);
        }
        let pendingKey: 'up' | 'down' | null = null;
        let bounces = 0;
        let upshifts = 0;
        let overheats = 0;
        let shackleSeen = false;
        let firedInT2 = false;
        let inPulseT2 = false;
        for (let t = 0; t < 2400; t += 1) {
          const snap = sim.ashers.map((a) =>
            makeAsher({ id: a.id, kind: a.kind, simX: a.x, simY: a.y, hp: a.hp, maxHp: a.maxHp, shield: a.shield }),
          );
          const dec = bot.decideThrottleAction(
            'tactical',
            turretId,
            {
              tick: sim.tick,
              tide: 10,
              hitstopMs: 0,
              hp: sim.hp,
              maxHp: sim.maxHp,
              hasEngageable: true,
              ashers: snap,
              turret: {
                heat: sim.turret.heat,
                maxHeat: sim.turret.spec.maxHeat,
                overheated: sim.turret.overheated,
                throttleTier: sim.turret.throttleTier,
                inRedlineZone: sim.turret.inRedlineZone,
              },
            },
            ctrl,
            cards,
          );
          const prevTier = sim.turret.throttleTier;
          const activeAction = latencyTicks === 0 ? dec.action : (pendingKey ?? 'none');
          pendingKey = dec.action === 'none' ? null : dec.action;
          const nextTier =
            activeAction === 'up'
              ? Math.min(3, prevTier + 1)
              : activeAction === 'down'
                ? Math.max(0, prevTier - 1)
                : prevTier;
          if (prevTier === 1 && nextTier === 2) {
            upshifts += 1;
            inPulseT2 = true;
            firedInT2 = false;
          } else if (prevTier === 2 && nextTier === 1 && inPulseT2) {
            if (!firedInT2) bounces += 1;
            inPulseT2 = false;
          }
          const wasOh = sim.turret.overheated;
          const evs = stepSim(sim, {
            aimX: 270,
            aimY: 260,
            holdFire: !dec.holdFire,
            throttleTier: nextTier as 0 | 1 | 2 | 3,
          });
          if ((sim.painShackles?.length ?? 0) > 0) {
            shackleSeen = true;
          }
          if (inPulseT2 && evs.some((e) => e.type === 'fire')) {
            firedInT2 = true;
          }
          if (!wasOh && sim.turret.overheated) overheats += 1;
        }
        return { bounces, upshifts, overheats, shackleSeen };
      };

      // (a) Light turrets #21 under 1-tick latency
      for (const [tid, cards] of [
        ['ashrain', ['chassis-gearshift-surge', 'chassis-redline-governor']],
        ['ashlance', ['chassis-gearshift-surge']],
      ] as const) {
        const res = runBounceTrial(tid, cards, 1);
        expect(res.upshifts, `${tid} ${cards.join('+')} (1L) must upshift`).toBeGreaterThan(0);
        expect(res.overheats).toBe(0);
        expect(res.bounces, `${tid} ${cards.join('+')} (1L) zero-shot bounces (${res.bounces}/${res.upshifts})`).toBe(0);
      }

      // (b) #49 aegis-discharge must NOT downshift out of T2 if heat passively cools just below climbThreshold (0.70)
      // when T2 shot still stays safely below #22's 90% limit (e.g. tidereel: 0.698 + 0.1704 = 0.8684 < 0.888)
      const subRedCtrl = bot.createControllerState();
      subRedCtrl.aegisTide = 10;
      subRedCtrl.aegisForgedShots = 2;
      subRedCtrl.lastObservedTier = 2;
      subRedCtrl.lastHeatRatio = 0.703;
      const subRedDec = bot.decideThrottleAction(
        'tactical',
        'tidereel',
        {
          tick: 300,
          tide: 10,
          hitstopMs: 0,
          hp: 100,
          maxHp: 100,
          hasEngageable: true,
          ashers: [makeAsher({ id: 980, kind: 'slag-carapace', simX: 270, simY: 320 })],
          turret: { heat: 69.8, maxHeat: 100, overheated: false, throttleTier: 2, inRedlineZone: false },
        },
        subRedCtrl,
        ['survival-aegis-discharge', 'chassis-redline-governor'],
      );
      expect(subRedDec.action, '#49 forged T2 must NOT abort to T1 when heat cools to 69.8% < climbThreshold').toBe('none');

      // (c) [R37-2 / R38-5] #21 + long-reload combos (mawbore + charge-capacitor, tidereel + #22 + #43 with
      // live 2-target pain-shackle activation) must genuinely upshift (>0) with 0 overheats and 0 bounces
      const longReloadCases: ReadonlyArray<readonly [TurretId, readonly string[]]> = [
        ['mawbore', ['chassis-gearshift-surge', 'chassis-charge-capacitor']],
        ['tidereel', ['chassis-gearshift-surge', 'chassis-redline-governor', 'ballistics-pain-shackle']],
      ];
      for (const [tid, cards] of longReloadCases) {
        for (const lat of [0, 1] as const) {
          const res = runBounceTrial(tid, cards, lat);
          expect(res.upshifts, `${tid} ${cards.join('+')} (${lat}L) must upshift`).toBeGreaterThan(0);
          if (cards.includes('ballistics-pain-shackle')) {
            expect(res.shackleSeen, `${tid} #43 pain-shackle must activate live 2-target link`).toBe(true);
          }
          expect(res.overheats).toBe(0);
          expect(
            res.bounces,
            `${tid} ${cards.join('+')} (${lat}L) zero-shot bounces (${res.bounces}/${res.upshifts})`,
          ).toBe(0);
        }
      }
    });
  });

  describe('27. R38 4-Category Deep Audit Regression Tests (R38-1..R38-6)', () => {
    const dummyTarget = {
      id: 'ash-dragger',
      name: '试靶灰者',
      archetype: 'crawler' as const,
      maxHp: 5_000_000,
      maxShield: 0,
      armor: 0,
      speed: 0,
      radius: 14,
      contactDamage: 0,
      reward: 0,
      kbResist: 1,
    };

    const runR38BounceTrial = (
      turretId: TurretId,
      cards: readonly string[],
      latencyTicks: 0 | 1,
    ): { bounces: number; upshifts: number; overheats: number } => {
      const bot = createBotPolicyRuntime(readLiveBotCardConstants());
      const sim = createSimState(20261129, {
        ...turretDefToCreateSimOptions(TURRET_BY_ID[turretId]),
        enableUpgrades: false,
        maxHp: 2000,
        upgradeCards: ALL_IMPLEMENTED_UPGRADE_CARDS,
      });
      sim.tide = 10;
      for (const c of cards) {
        expect(applyUpgradeCard(sim, c, ALL_IMPLEMENTED_UPGRADE_CARDS)).toBe(true);
      }
      const ctrl = bot.createControllerState();
      spawnAsherFromSpec(sim, dummyTarget, 270, [], 260);
      let pendingKey: 'up' | 'down' | null = null;
      let bounces = 0;
      let upshifts = 0;
      let overheats = 0;
      let firedInT2 = false;
      let inPulseT2 = false;
      for (let t = 0; t < 2400; t += 1) {
        const snap = sim.ashers.map((a) =>
          makeAsher({ id: a.id, kind: a.kind, simX: a.x, simY: a.y, hp: a.hp, maxHp: a.maxHp, shield: a.shield }),
        );
        const dec = bot.decideThrottleAction(
          'tactical',
          turretId,
          {
            tick: sim.tick,
            tide: 10,
            hitstopMs: 0,
            hp: sim.hp,
            maxHp: sim.maxHp,
            hasEngageable: true,
            ashers: snap,
            turret: {
              heat: sim.turret.heat,
              maxHeat: sim.turret.spec.maxHeat,
              overheated: sim.turret.overheated,
              throttleTier: sim.turret.throttleTier,
              inRedlineZone: sim.turret.inRedlineZone,
            },
          },
          ctrl,
          cards,
        );
        const prevTier = sim.turret.throttleTier;
        const activeAction = latencyTicks === 0 ? dec.action : (pendingKey ?? 'none');
        pendingKey = dec.action === 'none' ? null : dec.action;
        const nextTier =
          activeAction === 'up'
            ? Math.min(3, prevTier + 1)
            : activeAction === 'down'
              ? Math.max(0, prevTier - 1)
              : prevTier;
        if (prevTier === 1 && nextTier === 2) {
          upshifts += 1;
          inPulseT2 = true;
          firedInT2 = false;
        } else if (prevTier === 2 && nextTier === 1 && inPulseT2) {
          if (!firedInT2) bounces += 1;
          inPulseT2 = false;
        }
        const wasOh = sim.turret.overheated;
        const evs = stepSim(sim, {
          aimX: 270,
          aimY: 260,
          holdFire: !dec.holdFire,
          throttleTier: nextTier as 0 | 1 | 2 | 3,
        });
        if (inPulseT2 && evs.some((e) => e.type === 'fire')) {
          firedInT2 = true;
        }
        if (!wasOh && sim.turret.overheated) overheats += 1;
      }
      return { bounces, upshifts, overheats };
    };

    it('[R38-1] prevents #21+#49 mid-reload surge-expiry bounce on ashlance (1L) and prevents proactive #21 from aborting forged #49 T2', () => {
      const res = runR38BounceTrial('ashlance', ['chassis-gearshift-surge', 'survival-aegis-discharge'], 1);
      expect(res.upshifts).toBeGreaterThan(0);
      expect(res.overheats).toBe(0);
      expect(res.bounces, `ashlance #21+#49 (1L) zero-shot bounces (${res.bounces}/${res.upshifts})`).toBe(0);

      // Direct guard: proactive #21 beat off cooldown must NOT downshift out of forged #49 Tier 2
      const bot = createBotPolicyRuntime(readLiveBotCardConstants());
      const ctrl = bot.createControllerState();
      ctrl.aegisTide = 10;
      ctrl.aegisForgedShots = 2;
      ctrl.gearshiftTide = 10;
      ctrl.gearshiftCooldownUntilTick = 200;
      ctrl.gearshiftStaleStartTick = 100;
      ctrl.lastObservedTier = 2;
      ctrl.lastHeatRatio = 0.72;
      const dec = bot.decideThrottleAction(
        'tactical',
        'tidereel',
        {
          tick: 300,
          tide: 10,
          hitstopMs: 0,
          hp: 100,
          maxHp: 100,
          hasEngageable: true,
          ashers: [makeAsher({ id: 981, kind: 'slag-carapace', simX: 270, simY: 320 })],
          turret: { heat: 72, maxHeat: 100, overheated: false, throttleTier: 2, inRedlineZone: true },
        },
        ctrl,
        ['chassis-gearshift-surge', 'survival-aegis-discharge'],
      );
      expect(dec.action, 'proactive #21 beat must not abort forged #49 Tier-2 discharge').toBe('none');
    });

    it('[R38-2] eliminates Fast-Climb 0.70-cliff zero-shot T1->T2->T1 bounces across 0L and 1L combos', () => {
      const cases: ReadonlyArray<readonly [TurretId, readonly string[], 0 | 1]> = [
        ['tidereel', ['survival-aegis-discharge', 'chassis-quench-discharge'], 0],
        ['ridgebreaker', ['chassis-gearshift-surge', 'chassis-quench-discharge'], 0],
        ['mawbore', ['survival-aegis-discharge', 'chassis-quench-discharge'], 0],
        ['cinderlob', ['chassis-gearshift-surge', 'chassis-quench-discharge'], 0],
        ['cinderlob', ['chassis-gearshift-surge', 'survival-emergency-purge-shield'], 0],
        ['tidereel', ['chassis-gearshift-surge', 'survival-emergency-purge-shield'], 1],
        ['ashlance', ['chassis-gearshift-surge', 'survival-emergency-purge-shield'], 1],
        ['ridgebreaker', ['chassis-gearshift-surge', 'survival-emergency-purge-shield'], 1],
      ];
      for (const [tid, cards, lat] of cases) {
        const res = runR38BounceTrial(tid, cards, lat);
        expect(res.upshifts, `${tid} ${cards.join('+')} (${lat}L) must upshift`).toBeGreaterThan(0);
        expect(res.overheats, `${tid} ${cards.join('+')} (${lat}L) overheats`).toBe(0);
        expect(
          res.bounces,
          `${tid} ${cards.join('+')} (${lat}L) zero-shot bounces (${res.bounces}/${res.upshifts})`,
        ).toBe(0);
      }
    });

    it('[R38-3] prioritizes Boss ranged_barrage interrupt (simY=535/565), blocks/aborts #16 vent, and lifts T0 resume cap to 0.84', () => {
      const bot = createBotPolicyRuntime(readLiveBotCardConstants());

      // (a) Aim focus: Veilcaster P2 (simY=535) and Ashencrown P2 (simY=565) ranged_barrage override flanker at simY=704
      // while still yielding to critical wall-touching breach at simY=775
      for (const bossY of [535, 565]) {
        const boss = makeAsher({
          id: 901,
          kind: 'tidebringer-ashencrown',
          isBoss: true,
          simX: 160,
          simY: bossY,
          telegraphKind: 'ranged_barrage',
          shieldTetherActive: false,
        });
        const flanker704 = makeAsher({ id: 902, kind: 'ash-dragger', simX: 390, simY: 704 });
        const aimVs704 = bot.decideAim('tactical', 'ashlance', [boss, flanker704], []);
        expect(aimVs704.aimX, `boss ranged_barrage at simY=${bossY} must override flanker at 704`).toBeCloseTo(160, 0);

        const critical775 = makeAsher({ id: 903, kind: 'ash-dragger', simX: 390, simY: 775 });
        const aimVs775 = bot.decideAim('tactical', 'ashlance', [boss, critical775], []);
        expect(aimVs775.aimX, `critical breach at simY=775 must still override boss ranged_barrage`).toBeCloseTo(390, 0);
      }

      // (b) #16 manual_vent_barrier must neither start nor keep venting during Boss ranged_barrage / lunge_surge
      const barrageBoss = makeAsher({
        id: 904,
        kind: 'tidebringer-ashencrown',
        isBoss: true,
        simX: 270,
        simY: 540,
        telegraphKind: 'ranged_barrage',
        shieldTetherActive: false,
      });
      const startCtrl = bot.createControllerState();
      startCtrl.ventBarrierArmed = true;
      startCtrl.lastVentBarrierTick = -1000;
      startCtrl.lastObservedTier = 1;
      startCtrl.lastHeatRatio = 0.65;
      const startDec = bot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          tick: 800,
          tide: 20,
          hitstopMs: 0,
          hp: 60,
          maxHp: 100,
          hasEngageable: true,
          ashers: [barrageBoss],
          turret: { heat: 65, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: false },
        },
        startCtrl,
        ['survival-emergency-purge-shield'],
      );
      expect(startCtrl.ventBarrierCycleActive, '#16 vent must not start during Boss ranged_barrage').toBe(false);
      expect(startDec.holdFire, '#16 must not hold fire during Boss ranged_barrage').toBe(false);

      const abortCtrl = bot.createControllerState();
      abortCtrl.ventBarrierArmed = true;
      abortCtrl.ventBarrierCycleActive = true;
      abortCtrl.lastObservedTier = 1;
      abortCtrl.lastHeatRatio = 0.62;
      const abortDec = bot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          tick: 810,
          tide: 20,
          hitstopMs: 0,
          hp: 60,
          maxHp: 100,
          hasEngageable: true,
          ashers: [barrageBoss],
          turret: { heat: 62, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: false },
        },
        abortCtrl,
        ['survival-emergency-purge-shield'],
      );
      expect(abortCtrl.ventBarrierCycleActive, '#16 active vent must abort on Boss ranged_barrage').toBe(false);
      expect(abortDec.holdFire).toBe(false);

      // (c) Light turret ashrain must resume T0->T1 at 82% heat during Boss ranged_barrage (cap raised 0.79 -> 0.84)
      const resumeCtrl = bot.createControllerState();
      resumeCtrl.lastObservedTier = 0;
      resumeCtrl.lastHeatRatio = 0.825;
      const resumeDec = bot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          tick: 900,
          tide: 20,
          hitstopMs: 0,
          hp: 100,
          maxHp: 100,
          hasEngageable: true,
          ashers: [barrageBoss],
          turret: { heat: 82, maxHeat: 100, overheated: false, throttleTier: 0, inRedlineZone: true },
        },
        resumeCtrl,
        [],
      );
      expect(resumeDec.action, 'ashrain T0 at 82% heat during Boss ranged_barrage must upshift to T1').toBe('up');
    });

    it('[R38-6] rejects null gameDirty/qaHarnessDirty in evaluatePolicyPairGate and returns null gameTreeHash when src is missing', () => {
      const cleanDumb = makeSampleRunReport({
        policy: 'dumb',
        gameplay: {
          turretId: 'ashrain',
          outcome: 'defeat',
          finalTide: 11,
          kills: 900,
          overheatCount: 10,
        },
      });
      const cleanTact = makeSampleRunReport({
        policy: 'tactical',
        gameplay: {
          turretId: 'ashrain',
          outcome: 'victory',
          finalTide: 20,
          kills: 2600,
          overheatCount: 0,
        },
      });

      const nullGameDirtyPair = evaluatePolicyPairGate(
        { ...cleanDumb, environment: { ...cleanDumb.environment, gameDirty: null } },
        { ...cleanTact, environment: { ...cleanTact.environment, gameDirty: null } },
      );
      expect(nullGameDirtyPair.passed, 'both gameDirty===null must fail provenance gate').toBe(false);
      expect(nullGameDirtyPair.alarms.some((a) => a.message.includes('gameDirty=(null, null)'))).toBe(true);

      const nullQaDirtyPair = evaluatePolicyPairGate(
        { ...cleanDumb, environment: { ...cleanDumb.environment, qaHarnessDirty: null } },
        { ...cleanTact, environment: { ...cleanTact.environment, qaHarnessDirty: null } },
      );
      expect(nullQaDirtyPair.passed, 'both qaHarnessDirty===null must fail provenance gate').toBe(false);
      expect(nullQaDirtyPair.alarms.some((a) => a.message.includes('qaHarnessDirty=(null, null)'))).toBe(true);

      // Missing src tree must yield gameTreeHash === null (never a partial blob-only hash)
      const tempRepo = mkdtempSync(join(tmpdir(), 'ashtide-r38-nosrc-'));
      const cleanGitEnv: NodeJS.ProcessEnv = { ...process.env };
      delete cleanGitEnv['GIT_DIR'];
      delete cleanGitEnv['GIT_WORK_TREE'];
      delete cleanGitEnv['GIT_INDEX_FILE'];
      delete cleanGitEnv['GIT_COMMON_DIR'];
      try {
        const git = (args: readonly string[]): void => {
          const res = spawnSync('git', args, {
            cwd: tempRepo,
            env: cleanGitEnv,
            encoding: 'utf8',
            timeout: 15_000,
            windowsHide: true,
          });
          expect(res.error, `git ${args.join(' ')} error: ${res.error?.message}`).toBeUndefined();
          expect(res.status, `git ${args.join(' ')} failed: ${res.stderr}`).toBe(0);
        };
        git(['init']);
        git(['config', 'user.email', 'qa@example.com']);
        git(['config', 'user.name', 'QA']);
        writeFileSync(join(tempRepo, 'index.html'), '<html></html>\n', 'utf8');
        writeFileSync(join(tempRepo, 'package.json'), '{"name":"t"}\n', 'utf8');
        git(['add', '.']);
        git(['-c', 'commit.gpgsign=false', 'commit', '--no-verify', '-m', 'no src']);
        const meta = readGitMetadata(tempRepo);
        expect(meta.gameTreeHash, 'missing HEAD:src must return null gameTreeHash').toBeNull();
      } finally {
        rmSync(tempRepo, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
      }
    }, 15_000);

    it('[R38-6] handleScreenshotBridgeEvent captures pre-GC and post-GC heap strictly BEFORE final PNG in stress/timeout runs', async () => {
      const order: string[] = [];
      const timeline: Array<{ frame: number; tide: number; usedMb: number }> = [];
      const snap = await handleScreenshotBridgeEvent({
        key: 'final',
        frame: 1120,
        tide: 1,
        hasEndPhaseHeapSnapshot: false,
        isSettled: () => false,
        drainPendingHeapSamples: async () => {
          order.push('drain');
        },
        cdpHeapTimeline: timeline,
        readHeapMetricsMb: async () => {
          order.push('readHeap');
          return { usedMb: 64.2, totalMb: 128.0 };
        },
        collectPostGcMb: async () => {
          order.push('collectPostGc');
          return 15.1;
        },
        captureScreenshot: async () => {
          order.push('captureScreenshot');
        },
        resume: async () => {
          order.push('resume');
        },
      });
      expect(order).toEqual(['drain', 'readHeap', 'collectPostGc', 'captureScreenshot', 'resume']);
      expect(snap).toEqual({
        preGcUsedMb: 64.2,
        preGcTotalMb: 128.0,
        postGcEndMb: 15.1,
        postGcEndFrame: 1120,
      });
      expect(timeline).toEqual([{ frame: 1120, tide: 1, usedMb: 64.2 }]);

      // When end-phase-enter already captured the snapshot (normal victory/defeat), final PNG must NOT double-GC
      const dupOrder: string[] = [];
      const skipped = await handleScreenshotBridgeEvent({
        key: 'final',
        frame: 32000,
        tide: 20,
        hasEndPhaseHeapSnapshot: true,
        isSettled: () => false,
        drainPendingHeapSamples: async () => {
          dupOrder.push('drain');
        },
        cdpHeapTimeline: [],
        readHeapMetricsMb: async () => {
          dupOrder.push('readHeap');
          return { usedMb: 99, totalMb: 128 };
        },
        collectPostGcMb: async () => {
          dupOrder.push('collectPostGc');
          return 20;
        },
        captureScreenshot: async () => {
          dupOrder.push('captureScreenshot');
        },
        resume: async () => {
          dupOrder.push('resume');
        },
      });
      expect(skipped).toBeNull();
      expect(dupOrder).toEqual(['captureScreenshot', 'resume']);
    });
  });

  describe('28. R39 4-Category Deep Audit & Live-Chrome ridgebreaker T10 Overheat Tests (R39-1..R39-8)', () => {
    const dummyTarget = {
      id: 'ash-dragger',
      name: '试靶灰者',
      archetype: 'crawler' as const,
      maxHp: 5_000_000,
      maxShield: 0,
      armor: 0,
      speed: 0,
      radius: 14,
      contactDamage: 0,
      reward: 0,
      kbResist: 1,
    };

    it('[R39-1] mirrors #21 sameTierFiringTicks without hasEngageable lag to prevent #21+#22 overheat on unengageable entry ticks', () => {
      const bot = createBotPolicyRuntime(readLiveBotCardConstants());
      const t10Cards = [
        'chassis-redline-governor',
        'chassis-gearshift-surge',
        'tuning-feed-servo',
        'tuning-feed-servo',
      ];
      // [bcc469e] #22 redline-governor excludes ridgebreaker; use eligible heavy cannon tidereel for live sim
      for (const lat of [0, 1] as const) {
        const sim = createSimState(20261129, {
          ...turretDefToCreateSimOptions(TURRET_BY_ID.tidereel),
          enableUpgrades: false,
          maxHp: 2000,
          upgradeCards: ALL_IMPLEMENTED_UPGRADE_CARDS,
        });
        sim.tide = 10;
        expect(applyUpgradeCard(sim, 'chassis-redline-governor', ALL_IMPLEMENTED_UPGRADE_CARDS)).toBe(true);
        expect(applyUpgradeCard(sim, 'chassis-gearshift-surge', ALL_IMPLEMENTED_UPGRADE_CARDS)).toBe(true);
        expect(applyFieldTuning(sim, 'tuning-feed-servo', FIELD_TUNINGS)).toBe(true);
        expect(applyFieldTuning(sim, 'tuning-feed-servo', FIELD_TUNINGS)).toBe(true);

        const ctrl = bot.createControllerState();
        // Phase A: 140 ticks of Tide-10 intro where Veilcaster is entering off-screen (hasEngageable=false)
        // while auto-fire runs -> engine accumulates sameTierFiringTicks >= 132 (1.30x stale tax!).
        let pendingKey: 'up' | 'down' | null = null;
        let overheats = 0;
        for (let t = 0; t < 260; t += 1) {
          if (t === 140) {
            spawnAsherFromSpec(sim, dummyTarget, 270, [], 260);
          }
          const snap = sim.ashers.map((a) =>
            makeAsher({ id: a.id, kind: a.kind, simX: a.x, simY: a.y, hp: a.hp, maxHp: a.maxHp, shield: a.shield }),
          );
          const dec = bot.decideThrottleAction(
            'tactical',
            'tidereel',
            {
              tick: sim.tick,
              tide: 10,
              hitstopMs: 0,
              hp: sim.hp,
              maxHp: sim.maxHp,
              hasEngageable: snap.length > 0,
              ashers: snap,
              turret: {
                heat: sim.turret.heat,
                maxHeat: sim.turret.spec.maxHeat,
                overheated: sim.turret.overheated,
                throttleTier: sim.turret.throttleTier,
                inRedlineZone: sim.turret.inRedlineZone,
              },
            },
            ctrl,
            t10Cards,
          );
          const prevTier = sim.turret.throttleTier;
          const act = lat === 0 ? dec.action : (pendingKey ?? 'none');
          pendingKey = dec.action === 'none' ? null : dec.action;
          const nextTier =
            act === 'up' ? Math.min(3, prevTier + 1) : act === 'down' ? Math.max(0, prevTier - 1) : prevTier;
          const wasOh = sim.turret.overheated;
          stepSim(sim, {
            aimX: 270,
            aimY: 260,
            holdFire: snap.length > 0 && !dec.holdFire,
            throttleTier: nextTier as 0 | 1 | 2 | 3,
          });
          if (!wasOh && sim.turret.overheated) overheats += 1;
        }
        expect(overheats, `tidereel #21+#22 (${lat}L) must not overheat across Tide-10 intro into combat`).toBe(0);
      }

      // Direct unit check [R39-1 / R47-B5]: after 135 engageable auto-fire ticks cooling toward 68.5% heat,
      // bot MUST recognize 1.30x stale tax (68.5 + 17.71 * 1.30 = 91.52 >= 90.0) and immediately downshift out of Tier 1.
      const unitCtrl = bot.createControllerState();
      const engageableTarget = [makeAsher({ id: 3901, kind: 'slag-carapace', simX: 270, simY: 360 })];
      for (let t = 1; t <= 135; t += 1) {
        bot.decideThrottleAction(
          'tactical',
          'ridgebreaker',
          {
            tick: t,
            tide: 10,
            hitstopMs: 0,
            hp: 100,
            maxHp: 100,
            hasEngageable: true,
            ashers: engageableTarget,
            turret: {
              heat: t >= 134 ? 68.8 : 71,
              maxHeat: 100,
              overheated: false,
              throttleTier: 1,
              inRedlineZone: t < 134,
            },
          },
          unitCtrl,
          t10Cards,
        );
      }
      unitCtrl.lastShotTick = 100; // past mid-reload (36 ticks) just like live-Chrome tick 12262
      unitCtrl.pendingTargetTier = null;
      unitCtrl.lastThrottleTick = 100;
      unitCtrl.gearshiftCooldownUntilTick = 200; // #21 on cooldown -> cannot clear stale tax via T1->T2 upshift
      const cliffDec = bot.decideThrottleAction(
        'tactical',
        'ridgebreaker',
        {
          tick: 136,
          tide: 10,
          hitstopMs: 0,
          hp: 100,
          maxHp: 100,
          hasEngageable: true,
          ashers: engageableTarget,
          turret: { heat: 68.5, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: false },
        },
        unitCtrl,
        t10Cards,
      );
      expect(cliffDec.action, 'must detect 1.30x stale tax after 135 engageable ticks and downshift at 68.5%').toBe('down');

      // Hitstop-trigger frame advances sim.tick (+1 with hitstopMs=40) and MUST increment gearshiftSameTierFireTicks,
      // while truly frozen hitstop frames (same tick, hitstopMs=24) MUST advance 0, and tide transitions clamp to <= 1.
      const hsCtrl = bot.createControllerState();
      bot.decideThrottleAction(
        'tactical',
        'ridgebreaker',
        {
          tick: 10,
          tide: 9,
          hitstopMs: 0,
          hp: 100,
          maxHp: 100,
          hasEngageable: true,
          ashers: engageableTarget,
          turret: { heat: 71, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: true },
        },
        hsCtrl,
        t10Cards,
      );
      hsCtrl.lastHoldFire = true; // prior-tide holdFire must not bleed into new tide
      bot.decideThrottleAction(
        'tactical',
        'ridgebreaker',
        {
          tick: 40, // +30 upgrade/intermission gap across Tide 9 -> Tide 10
          tide: 10,
          hitstopMs: 0,
          hp: 100,
          maxHp: 100,
          hasEngageable: true,
          ashers: engageableTarget,
          turret: { heat: 71, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: true },
        },
        hsCtrl,
        t10Cards,
      );
      expect(hsCtrl.gearshiftSameTierFireTicks, 'new tide must clamp gap delta to 1 and ignore prior-tide holdFire').toBe(1);
      bot.decideThrottleAction(
        'tactical',
        'ridgebreaker',
        {
          tick: 41, // hitstop-trigger sim tick: tick advanced +1 AND hitstopMs=40
          tide: 10,
          hitstopMs: 40,
          hp: 100,
          maxHp: 100,
          hasEngageable: true,
          ashers: engageableTarget,
          turret: { heat: 71, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: true },
        },
        hsCtrl,
        t10Cards,
      );
      expect(hsCtrl.gearshiftSameTierFireTicks, 'hitstop-trigger frame (tick +1) must count +1 fire tick').toBe(2);
      bot.decideThrottleAction(
        'tactical',
        'ridgebreaker',
        {
          tick: 41, // truly frozen hitstop frame: tick unchanged, hitstopMs=24
          tide: 10,
          hitstopMs: 24,
          hp: 100,
          maxHp: 100,
          hasEngageable: true,
          ashers: engageableTarget,
          turret: { heat: 71, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: true },
        },
        hsCtrl,
        t10Cards,
      );
      expect(hsCtrl.gearshiftSameTierFireTicks, 'frozen hitstop frame (same tick) must advance 0 fire ticks').toBe(2);
    });

    it('[R39-2] respects #49 survival-aegis-discharge 36/tide cap & 27t forge cooldown so unempowered T2 upshifts stay near zero', () => {
      const liveConsts = readLiveBotCardConstants();
      const bot = createBotPolicyRuntime(liveConsts);
      const sim = createSimState(20261129, {
        ...turretDefToCreateSimOptions(TURRET_BY_ID.ashrain),
        enableUpgrades: false,
        maxHp: 2000,
        upgradeCards: ALL_IMPLEMENTED_UPGRADE_CARDS,
      });
      sim.tide = 10;
      expect(applyUpgradeCard(sim, 'survival-aegis-discharge', ALL_IMPLEMENTED_UPGRADE_CARDS)).toBe(true);
      sim.cardMods.ventBarrierHp = Math.max(sim.cardMods.ventBarrierHp, 14);
      const ctrl = bot.createControllerState();
      spawnAsherFromSpec(sim, dummyTarget, 270, [], 260);
      let empoweredUpshifts = 0;
      let unempoweredUpshifts = 0;
      let postCapUnempoweredUpshifts = 0;
      for (let t = 0; t < 3600; t += 1) {
        const snap = sim.ashers.map((a) =>
          makeAsher({ id: a.id, kind: a.kind, simX: a.x, simY: a.y, hp: a.hp, maxHp: a.maxHp, shield: a.shield }),
        );
        const dec = bot.decideThrottleAction(
          'tactical',
          'ashrain',
          {
            tick: sim.tick,
            tide: 10,
            hitstopMs: 0,
            hp: sim.hp,
            maxHp: sim.maxHp,
            hasEngageable: true,
            ashers: snap,
            turret: {
              heat: sim.turret.heat,
              maxHeat: sim.turret.spec.maxHeat,
              overheated: sim.turret.overheated,
              throttleTier: sim.turret.throttleTier,
              inRedlineZone: sim.turret.inRedlineZone,
            },
          },
          ctrl,
          ['survival-aegis-discharge'],
        );
        const prevTier = sim.turret.throttleTier;
        const nextTier =
          dec.action === 'up' ? Math.min(3, prevTier + 1) : dec.action === 'down' ? Math.max(0, prevTier - 1) : prevTier;
        if (prevTier === 1 && nextTier === 2 && sim.turret.heat >= 68) {
          if (sim.cardMods.ventBarrierHp >= liveConsts.aegisShieldCost) {
            empoweredUpshifts += 1;
          } else {
            unempoweredUpshifts += 1;
            if ((sim.expansionMods?.aegisForgedInTide ?? 0) >= 36) {
              postCapUnempoweredUpshifts += 1;
            }
          }
        }
        stepSim(sim, {
          aimX: 270,
          aimY: 260,
          holdFire: !dec.holdFire,
          throttleTier: nextTier as 0 | 1 | 2 | 3,
        });
      }
      expect(empoweredUpshifts, 'must still trigger empowered #49 T2 discharges').toBeGreaterThanOrEqual(4);
      expect(
        postCapUnempoweredUpshifts,
        'must emit ZERO unempowered T2 upshifts after 36/tide forge cap is exhausted',
      ).toBe(0);
      expect(
        unempoweredUpshifts,
        `must cut wasted unempowered T2 upshifts from 33 down to <=2 (got ${unempoweredUpshifts})`,
      ).toBeLessThanOrEqual(2);
    });

    it('[R39-3] bypasses #07 cold-bore <25% clamp during Ashencrown P3 Law 3 (+50% Redline beats 1.46x cold-bore)', () => {
      const bot = createBotPolicyRuntime(readLiveBotCardConstants());
      const ctrl = bot.createControllerState();
      ctrl.lastObservedTier = 1;
      ctrl.lastHeatRatio = 0.35;
      const ashenP3 = makeAsher({
        id: 991,
        kind: 'tidebringer-ashencrown',
        isBoss: true,
        formIndex: 3,
        simX: 270,
        simY: 420,
      });
      const p3Dec = bot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          tick: 500,
          tide: 20,
          hitstopMs: 0,
          hp: 100,
          maxHp: 100,
          hasEngageable: true,
          ashers: [ashenP3],
          turret: { heat: 35, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: false },
        },
        ctrl,
        ['chassis-cold-bore-chamber'],
      );
      expect(p3Dec.holdFire, 'must not hold RMB to cool <25% during Ashencrown P3 Law 3 (+50%)').toBe(false);
      expect(p3Dec.action, 'must climb into Redline during Ashencrown P3 Law 3 (+50%)').toBe('up');

      // During Ashencrown P3 Redline combat, crit/kill hitstop must NOT trigger Cold-Bore holdFireDuringHitstop
      const p3HsCtrl = bot.createControllerState();
      p3HsCtrl.lastObservedTier = 1;
      p3HsCtrl.lastHeatRatio = 0.75;
      p3HsCtrl.lastHoldFire = false;
      const p3HsDec = bot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          tick: 505,
          tide: 20,
          hitstopMs: 40,
          hp: 100,
          maxHp: 100,
          hasEngageable: true,
          ashers: [ashenP3],
          turret: { heat: 75, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: true },
        },
        p3HsCtrl,
        ['chassis-cold-bore-chamber'],
      );
      expect(p3HsDec.holdFire, 'hitstop at 75% Redline during Ashencrown P3 must NOT pause RMB for Cold-Bore').toBe(false);
    });

    it('[R39-4] scores post-Commit-4G tuning-cooling-fins (+1.7%/+4) above barrel-rifling on heavy-heat turrets', () => {
      const bot = createBotPolicyRuntime(readLiveBotCardConstants());
      const idx = bot.selectUpgradeChoiceIndex(
        'tactical',
        'ridgebreaker',
        [
          { id: 'tuning-barrel-rifling', name: '膛线精校', kind: 'field_tuning' },
          { id: 'tuning-cooling-fins', name: '散热片增容', kind: 'field_tuning' },
        ],
        { hp: 100, maxHp: 100, tide: 8, appliedCardIds: [] },
      );
      expect(idx, 'heavy-heat ridgebreaker should prefer buffed +1.7%/+4 cooling-fins over barrel-rifling').toBe(1);
    });

    it('[R39-8] finalizeEndHeapBeforeGetResult captures pre-GC and post-GC heap strictly BEFORE __playtestGetResult in screenshot-free runs', async () => {
      const order: string[] = [];
      const timeline: Array<{ frame: number; tide: number; usedMb: number }> = [];
      const res = await finalizeEndHeapBeforeGetResult({
        hasEndPhaseHeapSnapshot: false,
        doneFrame: 1120,
        doneTide: 1,
        cdpHeapTimeline: timeline,
        readHeapMetricsMb: async () => {
          order.push('readHeap');
          return { usedMb: 54.3, totalMb: 120.0 };
        },
        collectPostGcMb: async () => {
          order.push('collectPostGc');
          return 15.6;
        },
        getResult: async () => {
          order.push('getResult');
          return { ok: true };
        },
      });
      expect(order).toEqual(['readHeap', 'collectPostGc', 'getResult']);
      expect(res.endHeapSnap).toEqual({
        preGcUsedMb: 54.3,
        preGcTotalMb: 120.0,
        postGcEndMb: 15.6,
        postGcEndFrame: 1120,
      });
      expect(res.rawResult).toEqual({ ok: true });
      expect(timeline).toEqual([{ frame: 1120, tide: 1, usedMb: 54.3 }]);

      const skipOrder: string[] = [];
      const skipped = await finalizeEndHeapBeforeGetResult({
        hasEndPhaseHeapSnapshot: true,
        doneFrame: 1120,
        doneTide: 1,
        cdpHeapTimeline: [],
        readHeapMetricsMb: async () => {
          skipOrder.push('readHeap');
          return { usedMb: 99, totalMb: 120 };
        },
        collectPostGcMb: async () => {
          skipOrder.push('collectPostGc');
          return 20;
        },
        getResult: async () => {
          skipOrder.push('getResult');
          return { ok: true };
        },
      });
      expect(skipped.endHeapSnap).toBeNull();
      expect(skipOrder).toEqual(['getResult']);
    });
  });

  describe('29. R40 4-Category Deep Audit Regression Tests (R40-2..R40-5)', () => {
    const dummyTarget = {
      id: 'slag-carapace',
      name: '试靶重灰',
      archetype: 'armored' as const,
      maxHp: 5_000_000,
      maxShield: 0,
      armor: 0,
      speed: 0,
      radius: 20,
      contactDamage: 0,
      reward: 0,
      kbResist: 1,
    };

    it('[R40-2] #49 survival-aegis-discharge holds Tier 2 across 24t/4-shot empowered window, uses 48 in-tide cap, and carries over 24/36 cross-tide', () => {
      const bot = createBotPolicyRuntime(readLiveBotCardConstants());

      // (a) Live 2,400-tick 60Hz trials: ashrain + #49 and ashrain + #49 + #22 must capture >= 3 empowered shots per discharge with 0 overheats
      const runAegisWindowTrial = (
        cards: readonly string[],
      ): { redlineDischarges: number; redlineEmpShots: number; overheats: number } => {
        const sim = createSimState(20261202, {
          ...turretDefToCreateSimOptions(TURRET_BY_ID.ashrain),
          enableUpgrades: false,
          maxHp: 2000,
          upgradeCards: ALL_IMPLEMENTED_UPGRADE_CARDS,
        });
        sim.tide = 10;
        for (const c of cards) {
          expect(applyUpgradeCard(sim, c, ALL_IMPLEMENTED_UPGRADE_CARDS)).toBe(true);
        }
        sim.cardMods.ventBarrierHp = Math.max(sim.cardMods.ventBarrierHp, 14);
        const ctrl = bot.createControllerState();
        spawnAsherFromSpec(sim, dummyTarget, 270, [], 260);
        let redlineDischarges = 0;
        let redlineEmpShots = 0;
        let inRedlineWindow = false;
        let overheats = 0;
        for (let t = 0; t < 2400; t += 1) {
          const snap = sim.ashers.map((a) =>
            makeAsher({ id: a.id, kind: a.kind, simX: a.x, simY: a.y, hp: a.hp, maxHp: a.maxHp, shield: a.shield }),
          );
          const dec = bot.decideThrottleAction(
            'tactical',
            'ashrain',
            {
              tick: sim.tick,
              tide: 10,
              hitstopMs: 0,
              hp: sim.hp,
              maxHp: sim.maxHp,
              hasEngageable: true,
              ashers: snap,
              turret: {
                heat: sim.turret.heat,
                maxHeat: sim.turret.spec.maxHeat,
                overheated: sim.turret.overheated,
                throttleTier: sim.turret.throttleTier,
                inRedlineZone: sim.turret.inRedlineZone,
              },
            },
            ctrl,
            cards,
          );
          const prevTier = sim.turret.throttleTier;
          const nextTier =
            dec.action === 'up'
              ? Math.min(3, prevTier + 1)
              : dec.action === 'down'
                ? Math.max(0, prevTier - 1)
                : prevTier;
          const prevShotsLeft = sim.expansionMods?.aegisEmpoweredShotsLeft ?? 0;
          const wasRedline = sim.turret.inRedlineZone;
          const wasOh = sim.turret.overheated;
          const evs = stepSim(sim, {
            aimX: 270,
            aimY: 260,
            holdFire: !dec.holdFire,
            throttleTier: nextTier as 0 | 1 | 2 | 3,
          });
          const discharged = evs.some((e) => e.type === 'shield_discharge');
          const fired = evs.some((e) => e.type === 'fire');
          const nextShotsLeft = sim.expansionMods?.aegisEmpoweredShotsLeft ?? 0;
          if (discharged) {
            if (wasRedline || sim.turret.inRedlineZone) {
              redlineDischarges += 1;
              redlineEmpShots += 1;
              inRedlineWindow = true;
            } else {
              inRedlineWindow = false;
            }
          } else if (fired && prevShotsLeft > 0 && nextShotsLeft === prevShotsLeft - 1 && inRedlineWindow) {
            redlineEmpShots += 1;
          }
          if (nextShotsLeft <= 0) {
            inRedlineWindow = false;
          }
          if (!wasOh && sim.turret.overheated) overheats += 1;
        }
        return { redlineDischarges, redlineEmpShots, overheats };
      };

      for (const cards of [
        ['survival-aegis-discharge'],
        ['survival-aegis-discharge', 'chassis-redline-governor'],
      ] as const) {
        const res = runAegisWindowTrial(cards);
        expect(res.overheats, `ashrain ${cards.join('+')} must have 0 overheats`).toBe(0);
        expect(res.redlineDischarges, `ashrain ${cards.join('+')} must trigger Redline #49 discharges`).toBeGreaterThanOrEqual(2);
        expect(
          res.redlineEmpShots,
          `ashrain ${cards.join('+')} must fire >= 3 empowered shots per discharge (got ${res.redlineEmpShots}/${res.redlineDischarges})`,
        ).toBeGreaterThanOrEqual(res.redlineDischarges * 3);
      }

      // (b) Unit check: in-tide barrierCap tracks live SSOT aegisMinMaxBarrier (36 in Commit Q8, not stale 24 or 48) when forging in Tier 0
      const liveAegisMax = bot.CARD_CONSTANTS.aegisMinMaxBarrier;
      expect(liveAegisMax, 'Commit Q8 #49 aegisMinMaxBarrier SSOT must be 36').toBe(36);
      const capCtrl = bot.createControllerState();
      capCtrl.aegisTide = 10;
      capCtrl.aegisBarrierBudget = 24;
      capCtrl.aegisForgedInTide = 0;
      capCtrl.aegisForgedShots = 1;
      capCtrl.lastObservedTier = 0;
      capCtrl.lastHeatRatio = 0.5;
      capCtrl.lastShotTick = 100;
      capCtrl.lastShotTier = 0;
      bot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          tick: 120,
          tide: 10,
          hitstopMs: 0,
          hp: 116,
          maxHp: 116,
          hasEngageable: true,
          ashers: [makeAsher({ id: 4001, kind: 'slag-carapace', simX: 270, simY: 320 })],
          turret: { heat: 51.5, maxHeat: 100, overheated: false, throttleTier: 0, inRedlineZone: false },
        },
        capCtrl,
        ['survival-aegis-discharge'],
      );
      expect(capCtrl.aegisBarrierBudget, `in-tide #49 forging must allow barrier > 24 up to ${liveAegisMax}`).toBe(28);

      capCtrl.aegisBarrierBudget = liveAegisMax - 2;
      capCtrl.aegisForgedShots = 1;
      capCtrl.aegisForgeCooldownUntilTick = -1000;
      capCtrl.lastObservedTier = 0;
      capCtrl.lastHeatRatio = 0.5;
      capCtrl.lastShotTick = 160;
      capCtrl.lastShotTier = 0;
      bot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          tick: 180,
          tide: 10,
          hitstopMs: 0,
          hp: 116,
          maxHp: 116,
          hasEngageable: true,
          ashers: [makeAsher({ id: 4001, kind: 'slag-carapace', simX: 270, simY: 320 })],
          turret: { heat: 51.5, maxHeat: 100, overheated: false, throttleTier: 0, inRedlineZone: false },
        },
        capCtrl,
        ['survival-aegis-discharge'],
      );
      expect(capCtrl.aegisBarrierBudget, `in-tide #49 barrier budget must cap at live SSOT ${liveAegisMax}`).toBe(
        liveAegisMax,
      );

      // (c) Unit check: cross-tide carryover retains up to 24 (solo) or 36 (with #16 purge shield), flooring at 14
      const carrySoloCtrl = bot.createControllerState();
      carrySoloCtrl.aegisTide = 10;
      carrySoloCtrl.aegisBarrierBudget = 40;
      bot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          tick: 500,
          tide: 11,
          hitstopMs: 0,
          hp: 116,
          maxHp: 116,
          hasEngageable: true,
          ashers: [makeAsher({ id: 4002, kind: 'slag-carapace', simX: 270, simY: 320 })],
          turret: { heat: 30, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: false },
        },
        carrySoloCtrl,
        ['survival-aegis-discharge'],
      );
      expect(carrySoloCtrl.aegisBarrierBudget, 'solo #49 cross-tide carryover must cap at 24 (not reset to 14)').toBe(24);

      const carryPurgeCtrl = bot.createControllerState();
      carryPurgeCtrl.aegisTide = 10;
      carryPurgeCtrl.aegisBarrierBudget = 44;
      bot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          tick: 500,
          tide: 11,
          hitstopMs: 0,
          hp: 116,
          maxHp: 116,
          hasEngageable: true,
          ashers: [makeAsher({ id: 4003, kind: 'slag-carapace', simX: 270, simY: 320 })],
          turret: { heat: 30, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: false },
        },
        carryPurgeCtrl,
        ['survival-aegis-discharge', 'survival-emergency-purge-shield'],
      );
      expect(carryPurgeCtrl.aegisBarrierBudget, '#49 + #16 cross-tide carryover must cap at 36').toBe(36);
    });

    it('[R40-3] keeps barrel-shot detection active during 54t heat_flare telegraph and does not falsely age gearshiftStaleStartTick during holdFire', () => {
      const bot = createBotPolicyRuntime(readLiveBotCardConstants());

      // (a) Live Breachfang P2 heat_flare trial on ashrain + #21 + #22: gearshiftSurgeShotsUsed must reach 4 during 54t telegraph (not 0)
      const flareCards = ['chassis-gearshift-surge', 'chassis-redline-governor'];
      const sim = createSimState(20261202, {
        ...turretDefToCreateSimOptions(TURRET_BY_ID.ashrain),
        startTide: 15,
        enableUpgrades: false,
        maxHp: 4000,
        upgradeCards: ALL_IMPLEMENTED_UPGRADE_CARDS,
      });
      for (const c of flareCards) {
        expect(applyUpgradeCard(sim, c, ALL_IMPLEMENTED_UPGRADE_CARDS)).toBe(true);
      }
      for (let i = 0; i < 600 && !sim.ashers.some((a) => a.isBoss); i += 1) {
        stepSim(sim, { aimX: 270, aimY: 260, holdFire: false, throttleTier: 1 });
      }
      const boss = sim.ashers.find((a) => a.isBoss)!;
      expect(boss).toBeDefined();
      sim.ashers.splice(0, sim.ashers.length, boss);
      boss.y = 540;
      boss.formIndex = 2;
      boss.phaseTransitionTicks = 0;
      boss.telegraphKind = null;
      boss.telegraphTicksLeft = 0;
      boss.shield = 0;
      boss.maxShield = 0;
      boss.maxHp = 5_000_000;
      boss.hp = 2_500_000;
      boss.pressureCooldownTicks = 1;
      sim.turret.throttleTier = 1;
      sim.turret.overheated = false;
      sim.turret.heat = 40;
      sim.turret.fireCooldown = 0;

      const ctrl = bot.createControllerState();
      let maxSurgeShotsDuringTelegraph = 0;
      let sawTelegraphTicks = 0;
      let flareTriggered = false;
      let overheats = 0;
      for (let t = 0; t < 80; t += 1) {
        const snap = sim.ashers.map((a) =>
          makeAsher({
            id: a.id,
            kind: a.kind,
            name: a.name,
            isBoss: a.isBoss,
            formIndex: a.formIndex,
            invulnerable: (a.phaseTransitionTicks ?? 0) > 0,
            telegraphKind: a.telegraphKind ?? null,
            simX: a.x,
            simY: a.y,
            hp: a.hp,
            maxHp: a.maxHp,
            shield: a.shield,
            radius: a.radius,
          }),
        );
        const dec = bot.decideThrottleAction(
          'tactical',
          'ashrain',
          {
            tick: sim.tick,
            tide: 15,
            hitstopMs: 0,
            hp: sim.hp,
            maxHp: sim.maxHp,
            hasEngageable: true,
            aimX: boss.x,
            aimY: boss.y,
            ashers: snap,
            turret: {
              heat: sim.turret.heat,
              maxHeat: sim.turret.spec.maxHeat,
              overheated: sim.turret.overheated,
              throttleTier: sim.turret.throttleTier,
              inRedlineZone: sim.turret.inRedlineZone,
            },
          },
          ctrl,
          flareCards,
        );
        if (boss.telegraphKind === 'heat_flare') {
          sawTelegraphTicks += 1;
          if (ctrl.gearshiftSurgeShotsUsed > maxSurgeShotsDuringTelegraph) {
            maxSurgeShotsDuringTelegraph = ctrl.gearshiftSurgeShotsUsed;
          }
        }
        const nextTier =
          dec.action === 'up'
            ? Math.min(3, sim.turret.throttleTier + 1)
            : dec.action === 'down'
              ? Math.max(0, sim.turret.throttleTier - 1)
              : sim.turret.throttleTier;
        const wasOh = sim.turret.overheated;
        const evs = stepSim(sim, {
          aimX: boss.x,
          aimY: boss.y,
          holdFire: !dec.holdFire,
          throttleTier: nextTier as 0 | 1 | 2 | 3,
        });
        if (
          evs.some(
            (e) =>
              e.type === 'boss_ability' &&
              e.abilityKind === 'heat_flare' &&
              e.phase === 'trigger',
          )
        ) {
          flareTriggered = true;
        }
        if (!wasOh && sim.turret.overheated) overheats += 1;
      }
      expect(sawTelegraphTicks, 'Breachfang P2 heat_flare telegraph must be active (non-vacuous)').toBeGreaterThanOrEqual(50);
      expect(flareTriggered, 'Breachfang P2 heat_flare must trigger during trial').toBe(true);
      expect(overheats, 'ashrain + #21 + #22 must have 0 overheats through Breachfang P2 heat_flare').toBe(0);
      expect(
        maxSurgeShotsDuringTelegraph,
        'ctrl.gearshiftSurgeShotsUsed must reach 4 during the 54-tick heat_flare telegraph (not blinded to 0)',
      ).toBe(4);

      // (b) Unit check: 28 ticks of holdFire + 96 ticks of firing (sameTierFireTicks=96) must NOT trigger premature 1.30x stale tax
      const holdCtrl = bot.createControllerState();
      const gsQuenchCards = ['chassis-gearshift-surge', 'chassis-quench-discharge'];
      const farEnemy = [makeAsher({ id: 4010, kind: 'slag-carapace', simX: 270, simY: 320 })];
      // Tick 1: Tier 0 -> Tick 2: Tier 1 triggers gearshift AND organic avoidBlindQuenchDump holdFire at 88% heat
      bot.decideThrottleAction(
        'tactical',
        'ridgebreaker',
        {
          tick: 1,
          tide: 10,
          hitstopMs: 0,
          hp: 114,
          maxHp: 114,
          hasEngageable: true,
          ashers: farEnemy,
          turret: { heat: 50, maxHeat: 100, overheated: false, throttleTier: 0, inRedlineZone: false },
        },
        holdCtrl,
        gsQuenchCards,
      );
      const shiftDec = bot.decideThrottleAction(
        'tactical',
        'ridgebreaker',
        {
          tick: 2,
          tide: 10,
          hitstopMs: 0,
          hp: 114,
          maxHp: 114,
          hasEngageable: true,
          ashers: farEnemy,
          turret: { heat: 88, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: true },
        },
        holdCtrl,
        gsQuenchCards,
      );
      expect(shiftDec.holdFire, 'non-vacuity: Tier 1 at 88% with #23 and far enemy must organically holdFire').toBe(true);
      // Ticks 3..29 (27 ticks with heat=88 -> prevHoldFire=true & returns holdFire=true), then tick 30 (28th prevHoldFire=true, heat=50 releases holdFire)
      for (let t = 3; t <= 30; t += 1) {
        bot.decideThrottleAction(
          'tactical',
          'ridgebreaker',
          {
            tick: t,
            tide: 10,
            hitstopMs: 0,
            hp: 114,
            maxHp: 114,
            hasEngageable: true,
            ashers: farEnemy,
            turret: {
              heat: t < 30 ? 88 : 50,
              maxHeat: 100,
              overheated: false,
              throttleTier: 1,
              inRedlineZone: t < 30,
            },
          },
          holdCtrl,
          gsQuenchCards,
        );
      }
      expect(holdCtrl.gearshiftSameTierFireTicks, 'after 28 ticks of holdFire, sameTierFireTicks must remain 0').toBe(0);
      // Ticks 31..126: 96 ticks of normal firing in Tier 1 (tick 31 fires Shot #1 at 0.65x surge heat: 50->62
      // so minShots=1 is genuinely consumed before tick 50 and tick 126 evaluates post-surge 1.0x vs 1.30x stale)
      let finalDec = shiftDec;
      for (let t = 31; t <= 126; t += 1) {
        finalDec = bot.decideThrottleAction(
          'tactical',
          'ridgebreaker',
          {
            tick: t,
            tide: 10,
            hitstopMs: 0,
            hp: 114,
            maxHp: 114,
            hasEngageable: true,
            ashers: farEnemy,
            turret: { heat: t === 31 ? 62 : 50, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: false },
          },
          holdCtrl,
          gsQuenchCards,
        );
      }
      expect(holdCtrl.gearshiftSurgeShotsUsed).toBeGreaterThanOrEqual(1);
      expect(holdCtrl.gearshiftSameTierFireTicks).toBe(96);
      const expectedFreshCeil = bot.computeSafeCeiling(
        'ridgebreaker',
        1,
        100,
        gsQuenchCards,
        114,
        114,
        false,
        0,
        0,
        0.5,
        1.0,
      );
      const staleCeil = bot.computeSafeCeiling(
        'ridgebreaker',
        1,
        100,
        gsQuenchCards,
        114,
        114,
        false,
        0,
        0,
        0.5,
        1.3,
      );
      expect(expectedFreshCeil).toBeGreaterThan(staleCeil + 0.03);
      expect(
        finalDec.safeCeiling,
        '28t holdFire + 96t firing must NOT prematurely activate 1.30x stale heat tax',
      ).toBeCloseTo(expectedFreshCeil, 4);
    });

    it('[R40-4] fixes post-4I/fdcd134 card scoring (#12/#42/#05/#15) and pre-registers all 5 Batch 2B cards with #30 1.12x heat', () => {
      const bot = createBotPolicyRuntime(readLiveBotCardConstants());
      const ctx = { hp: 120, maxHp: 120, tide: 8, appliedCardIds: [] as string[] };

      // (a) Post-Commit 4I / fdcd134 scoring checks
      expect(
        bot.selectUpgradeChoiceIndex(
          'tactical',
          'cinderlob',
          [
            { id: 'ballistics-sniper-horizon', name: '远界惯性', kind: 'rule_card' },
            { id: 'survival-recoil-bulwark', name: '后坐稳盾', kind: 'rule_card' },
          ],
          ctx,
        ),
        '#12 sniper-horizon must be rejected (score 5 < 10) on excluded cinderlob',
      ).toBe(1);

      expect(
        bot.selectUpgradeChoiceIndex(
          'tactical',
          'ashrain',
          [
            { id: 'ballistics-ricochet-edge', name: '路障跳弹', kind: 'rule_card' },
            { id: 'ballistics-arc-conductor', name: '导弧磁锚', kind: 'rule_card' },
          ],
          ctx,
        ),
        '#42 arc-conductor (84) must outrank #05 ricochet-edge (76) on ashrain',
      ).toBe(1);

      for (const excludedTid of ['ashrain', 'tidereel'] as const) {
        expect(
          bot.selectUpgradeChoiceIndex(
            'tactical',
            excludedTid,
            [
              { id: 'survival-reactive-counterbarrage', name: '受创反倾', kind: 'rule_card' },
              { id: 'chassis-overheat-blast', name: '熔芯泄爆', kind: 'rule_card' },
            ],
            ctx,
          ),
          `#15 reactive-counterbarrage must be rejected (5 < 10) on excluded ${excludedTid}`,
        ).toBe(1);
      }
      expect(
        bot.selectUpgradeChoiceIndex(
          'tactical',
          'ridgebreaker',
          [
            { id: 'survival-reactive-counterbarrage', name: '受创反倾', kind: 'rule_card' },
            { id: 'tide-blood-surge', name: '催潮赌注', kind: 'rule_card' },
          ],
          ctx,
        ),
        '#15 reactive-counterbarrage (36) must be deprioritized below tide-blood-surge (40) on ridgebreaker',
      ).toBe(1);

      // (b) Batch 2B 5-card pre-registration in KNOWN_RULE_CARD_IDS + scoring + #30 1.12x heat multiplier
      const batch2bIds = [
        'chassis-furnace-overpressure',
        'ballistics-vacuum-slipstream',
        'ballistics-resonance-crater',
        'ballistics-capacitor-strike',
        'ballistics-slag-mine-stake',
      ] as const;
      for (const id of batch2bIds) {
        expect(bot.KNOWN_RULE_CARD_IDS, `KNOWN_RULE_CARD_IDS missing Batch 2B card ${id}`).toContain(id);
      }

      // #24 furnace-overpressure: 5 on cinderlob/mawbore/ashrain/tidereel, 10 on eligible (ridgebreaker/ashlance)
      expect(
        bot.selectUpgradeChoiceIndex(
          'tactical',
          'ashrain',
          [
            { id: 'chassis-furnace-overpressure', name: '窑压蓄爆膛', kind: 'rule_card' },
            { id: 'chassis-overheat-blast', name: '熔芯泄爆', kind: 'rule_card' },
          ],
          ctx,
        ),
      ).toBe(1);
      expect(
        bot.selectUpgradeChoiceIndex(
          'tactical',
          'ridgebreaker',
          [
            { id: 'tide-blood-surge', name: '催潮赌注', kind: 'rule_card' },
            { id: 'chassis-furnace-overpressure', name: '窑压蓄爆膛', kind: 'rule_card' },
          ],
          ctx,
        ),
        'zero-overheat tactical ridgebreaker must not prioritize #24 furnace-overpressure (10) over tide-blood-surge (40)',
      ).toBe(0);

      // #30 vacuum-slipstream: 1.12x heat multiplier + 72 on clean ashlance/tidereel, 5 on excluded turrets
      const baseHeat = bot.computeEffectiveHeatPerShot('ashlance', [], 124, 124, 0, 0.75);
      const slipHeat = bot.computeEffectiveHeatPerShot(
        'ashlance',
        ['ballistics-vacuum-slipstream'],
        124,
        124,
        0,
        0.75,
      );
      expect(slipHeat, '#30 vacuum-slipstream must apply 1.12x shot heat multiplier').toBeCloseTo(
        baseHeat * 1.12,
        4,
      );
      expect(
        bot.selectUpgradeChoiceIndex(
          'tactical',
          'ashlance',
          [
            { id: 'survival-ablative-plates', name: '剥蚀护板', kind: 'rule_card' },
            { id: 'ballistics-vacuum-slipstream', name: '穿幕真空槽', kind: 'rule_card' },
          ],
          ctx,
        ),
      ).toBe(1);
      expect(
        bot.selectUpgradeChoiceIndex(
          'tactical',
          'mawbore',
          [
            { id: 'ballistics-vacuum-slipstream', name: '穿幕真空槽', kind: 'rule_card' },
            { id: 'survival-recoil-bulwark', name: '后坐稳盾', kind: 'rule_card' },
          ],
          ctx,
        ),
      ).toBe(1);

      // #38 resonance-crater: 5 (excluded) on mawbore/ashrain/cinderlob; moderated low score on eligible turrets (no anchor discipline)
      expect(
        bot.selectUpgradeChoiceIndex(
          'tactical',
          'mawbore',
          [
            { id: 'ballistics-resonance-crater', name: '同点共振坑', kind: 'rule_card' },
            { id: 'survival-recoil-bulwark', name: '后坐稳盾', kind: 'rule_card' },
          ],
          ctx,
        ),
      ).toBe(1);
      expect(
        bot.selectUpgradeChoiceIndex(
          'tactical',
          'ridgebreaker',
          [
            { id: 'ballistics-resonance-crater', name: '同点共振坑', kind: 'rule_card' },
            { id: 'survival-recoil-bulwark', name: '后坐稳盾', kind: 'rule_card' },
          ],
          ctx,
        ),
      ).toBe(0);
      expect(
        bot.selectUpgradeChoiceIndex(
          'tactical',
          'cinderlob',
          [
            { id: 'ballistics-resonance-crater', name: '同点共振坑', kind: 'rule_card' },
            { id: 'survival-recoil-bulwark', name: '后坐稳盾', kind: 'rule_card' },
          ],
          ctx,
        ),
      ).toBe(1);

      // #44 capacitor-strike: 5 on cinderlob/mawbore, 82 on ashrain/tidereel, 74 on ashlance/ridgebreaker
      expect(
        bot.selectUpgradeChoiceIndex(
          'tactical',
          'cinderlob',
          [
            { id: 'ballistics-capacitor-strike', name: '蓄荷五击雷', kind: 'rule_card' },
            { id: 'survival-recoil-bulwark', name: '后坐稳盾', kind: 'rule_card' },
          ],
          ctx,
        ),
      ).toBe(1);
      expect(
        bot.selectUpgradeChoiceIndex(
          'tactical',
          'ashrain',
          [
            { id: 'ballistics-gravity-tether', name: '滞灰锚索', kind: 'rule_card' },
            { id: 'ballistics-capacitor-strike', name: '蓄荷五击雷', kind: 'rule_card' },
          ],
          ctx,
        ),
      ).toBe(1);

      // #57 slag-mine-stake: 5 (excluded) on cinderlob, 56 - directTaxPenalty on mawbore, 42 - directTaxPenalty on others (pure rule_card pool)
      expect(
        bot.selectUpgradeChoiceIndex(
          'tactical',
          'ashrain',
          [
            { id: 'tide-blood-surge', name: '催潮赌注', kind: 'rule_card' },
            { id: 'ballistics-slag-mine-stake', name: '震雷地桩', kind: 'rule_card' },
          ],
          ctx,
        ),
      ).toBe(1);
      expect(
        bot.selectUpgradeChoiceIndex(
          'tactical',
          'ashrain',
          [
            { id: 'ballistics-slag-mine-stake', name: '震雷地桩', kind: 'rule_card' },
            { id: 'tide-blood-surge', name: '催潮赌注', kind: 'rule_card' },
          ],
          {
            ...ctx,
            appliedCardIds: [
              'ballistics-ricochet-edge',
              'ballistics-arc-conductor',
              'ballistics-gravity-tether',
            ],
          },
        ),
        '#57 slag-mine-stake must apply directTaxPenalty in pure rule_card pool (42 - 48 = -6 < 40 tide-blood-surge)',
      ).toBe(1);
    });

    it('[R40-5] custom BotCardConstants override dynamically adapts #37 blast radius and #12 sniper-horizon thresholds', () => {
      const defaultBot = createBotPolicyRuntime();
      const customBot = createBotPolicyRuntime({
        fuelAirBlastRadiusMult: 0.9,
        sniperFarWorldPx: 450,
      });

      // (a) fuelAirBlastRadiusMult: 0.90 -> 63.0px radius (2*63=126px), vs default 0.95 -> 66.5px (2*66.5=133px)
      // Pair at x=205 & x=335 (dx=130): reachable under default (<=133), unreachable under override (>126)!
      const p1 = makeAsher({ id: 4020, kind: 'ember-spitter', simX: 205, simY: 330, radius: 10 });
      const p2 = makeAsher({ id: 4021, kind: 'ember-spitter', simX: 335, simY: 330, radius: 10 });
      const defaultAim = defaultBot.decideAim('tactical', 'cinderlob', [p1, p2], ['ballistics-scorch-fuel-air']);
      const customAim = customBot.decideAim('tactical', 'cinderlob', [p1, p2], ['ballistics-scorch-fuel-air']);
      expect(Math.abs(defaultAim.aimX - 270)).toBeLessThanOrEqual(5);
      expect(
        Math.min(Math.abs(customAim.aimX - 205), Math.abs(customAim.aimX - 335)),
        'fuelAirBlastRadiusMult=0.90 must target one spitter cleanly instead of missing at midpoint',
      ).toBeLessThanOrEqual(20);

      // Pair at x=208 & x=332 (dx=124 <= 126): still clusters at midpoint under 0.90 override
      const q1 = makeAsher({ id: 4022, kind: 'ember-spitter', simX: 208, simY: 330, radius: 10 });
      const q2 = makeAsher({ id: 4023, kind: 'ember-spitter', simX: 332, simY: 330, radius: 10 });
      const customCluster = customBot.decideAim('tactical', 'cinderlob', [q1, q2], ['ballistics-scorch-fuel-air']);
      expect(Math.abs(customCluster.aimX - 270)).toBeLessThanOrEqual(5);

      // (b) sniperFarWorldPx: 450 -> target at y=400 (dist=460 > 450) beats y=500 (dist=360), while y=420 (dist=440 < 450) loses to y=500
      const near360 = makeAsher({ id: 4030, kind: 'ash-dragger', simX: 270, simY: 500 });
      const dist440 = makeAsher({ id: 4031, kind: 'ash-dragger', simX: 270, simY: 420 });
      const dist460 = makeAsher({ id: 4032, kind: 'ash-dragger', simX: 270, simY: 400 });
      expect(
        customBot.decideAim('tactical', 'ashrain', [dist440, near360], ['ballistics-sniper-horizon']).aimY,
      ).toBe(500);
      expect(
        customBot.decideAim('tactical', 'ashrain', [dist460, near360], ['ballistics-sniper-horizon']).aimY,
      ).toBe(400);
      // Contrast with default 487.5 where dist=460 is still below threshold
      expect(
        defaultBot.decideAim('tactical', 'ashrain', [dist460, near360], ['ballistics-sniper-horizon']).aimY,
      ).toBe(500);
    });
  });

  describe('30. R41 Live-Chrome main@8cbdba1 Regression Tests (R41-1)', () => {
    it('[R41-1] ignores cross-tide tier reset when tracking #21 gearshift-surge & #23 quench-discharge cooldowns, preventing live-Chrome ashlance T20 stale overheat', () => {
      const bot = createBotPolicyRuntime(readLiveBotCardConstants());
      const ctrl = bot.createControllerState();
      const cards = [
        'chassis-shoulder-autocannon',
        'chassis-kill-vent',
        'chassis-redline-governor',
        'chassis-gearshift-surge',
        'tuning-feed-servo',
        'tuning-feed-servo',
        'tuning-feed-servo',
      ];

      // End of Tide 19: turret finishes combat in Tier 0 at 78% heat.
      bot.decideThrottleAction(
        'tactical',
        'ashlance',
        {
          tick: 28550,
          tide: 19,
          hitstopMs: 0,
          hp: 124,
          maxHp: 124,
          hasEngageable: true,
          ashers: [makeAsher({ id: 4101, kind: 'ash-dragger', simX: 270, simY: 360 })],
          turret: { heat: 78, maxHeat: 100, overheated: false, throttleTier: 0, inRedlineZone: true },
        },
        ctrl,
        cards,
      );

      // Start of Tide 20: engine resets turret to Tier 1 / heat 0 without triggering #21 cooldown.
      bot.decideThrottleAction(
        'tactical',
        'ashlance',
        {
          tick: 28589,
          tide: 20,
          hitstopMs: 0,
          hp: 124,
          maxHp: 124,
          hasEngageable: false,
          ashers: [],
          turret: { heat: 0, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: false },
        },
        ctrl,
        cards,
      );
      expect(
        ctrl.gearshiftCooldownUntilTick,
        'Tide 19->20 automatic Tier 0->1 reset MUST NOT start a phantom 156-tick #21 cooldown',
      ).toBeLessThan(0);

      // Real manual shift at tick 28688 (99t into Tide 20): MUST trigger #21 cooldown to 28688+156=28844.
      for (let t = 28590; t <= 28687; t += 1) {
        bot.decideThrottleAction(
          'tactical',
          'ashlance',
          {
            tick: t,
            tide: 20,
            hitstopMs: 0,
            hp: 124,
            maxHp: 124,
            hasEngageable: false,
            ashers: [],
            turret: { heat: 8, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: false },
          },
          ctrl,
          cards,
        );
      }
      bot.decideThrottleAction(
        'tactical',
        'ashlance',
        {
          tick: 28688,
          tide: 20,
          hitstopMs: 0,
          hp: 124,
          maxHp: 124,
          hasEngageable: true,
          ashers: [makeAsher({ id: 4102, kind: 'ash-dragger', simX: 270, simY: 360 })],
          turret: { heat: 9.62, maxHeat: 100, overheated: false, throttleTier: 2, inRedlineZone: false },
        },
        ctrl,
        cards,
      );
      expect(ctrl.gearshiftCooldownUntilTick).toBe(28688 + 156);

      // Shifting during real cooldown (tick 28746 < 28844) MUST NOT reset stale counter.
      for (let t = 28689; t <= 28745; t += 1) {
        bot.decideThrottleAction(
          'tactical',
          'ashlance',
          {
            tick: t,
            tide: 20,
            hitstopMs: 0,
            hp: 124,
            maxHp: 124,
            hasEngageable: true,
            ashers: [makeAsher({ id: 4102, kind: 'ash-dragger', simX: 270, simY: 360 })],
            turret: { heat: 32, maxHeat: 100, overheated: false, throttleTier: 3, inRedlineZone: false },
          },
          ctrl,
          cards,
        );
      }
      bot.decideThrottleAction(
        'tactical',
        'ashlance',
        {
          tick: 28746,
          tide: 20,
          hitstopMs: 0,
          hp: 124,
          maxHp: 124,
          hasEngageable: true,
          ashers: [makeAsher({ id: 4102, kind: 'ash-dragger', simX: 270, simY: 360 })],
          turret: { heat: 32.4, maxHeat: 100, overheated: false, throttleTier: 2, inRedlineZone: false },
        },
        ctrl,
        cards,
      );
      expect(ctrl.gearshiftCooldownUntilTick, 'tick 28746 is inside real 28844 cooldown and must not retrigger').toBe(
        28688 + 156,
      );
      expect(ctrl.gearshiftSameTierFireTicks).toBeGreaterThanOrEqual(50);

      // Companion #23 quench-discharge cross-tide guard: Tide 9 ends at heat 75% Tier 1, Tide 10 starts Tier 0 -> no phantom quench.
      const qCtrl = bot.createControllerState();
      bot.decideThrottleAction(
        'tactical',
        'ashlance',
        {
          tick: 1000,
          tide: 9,
          hitstopMs: 0,
          hp: 100,
          maxHp: 100,
          hasEngageable: true,
          ashers: [makeAsher({ id: 4103, kind: 'ash-dragger', simX: 270, simY: 360 })],
          turret: { heat: 75, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: true },
        },
        qCtrl,
        ['chassis-quench-discharge'],
      );
      bot.decideThrottleAction(
        'tactical',
        'ashlance',
        {
          tick: 1040,
          tide: 10,
          hitstopMs: 0,
          hp: 100,
          maxHp: 100,
          hasEngageable: false,
          ashers: [],
          turret: { heat: 0, maxHeat: 100, overheated: false, throttleTier: 0, inRedlineZone: false },
        },
        qCtrl,
        ['chassis-quench-discharge'],
      );
      expect(
        qCtrl.quenchCooldownUntilTick,
        'cross-tide Tier 1->0 transition must not start a phantom #23 quench cooldown',
      ).toBeLessThan(0);

      // Mid-run draft gap: Tide K runs WITHOUT #21/#23, then player drafts #21/#23 for Tide K+1 across a tier reset.
      const draftGsCtrl = bot.createControllerState();
      bot.decideThrottleAction(
        'tactical',
        'ashlance',
        {
          tick: 5000,
          tide: 5,
          hitstopMs: 0,
          hp: 100,
          maxHp: 100,
          hasEngageable: true,
          ashers: [makeAsher({ id: 4104, kind: 'ash-dragger', simX: 270, simY: 360 })],
          turret: { heat: 78, maxHeat: 100, overheated: false, throttleTier: 0, inRedlineZone: true },
        },
        draftGsCtrl,
        [],
      );
      bot.decideThrottleAction(
        'tactical',
        'ashlance',
        {
          tick: 5040,
          tide: 6,
          hitstopMs: 0,
          hp: 100,
          maxHp: 100,
          hasEngageable: false,
          ashers: [],
          turret: { heat: 0, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: false },
        },
        draftGsCtrl,
        ['chassis-gearshift-surge'],
      );
      expect(
        draftGsCtrl.gearshiftCooldownUntilTick,
        'newly drafted #21 on Tide K->K+1 tier reset must not start a phantom 156-tick cooldown',
      ).toBeLessThan(0);

      const draftQCtrl = bot.createControllerState();
      bot.decideThrottleAction(
        'tactical',
        'ashlance',
        {
          tick: 5000,
          tide: 5,
          hitstopMs: 0,
          hp: 100,
          maxHp: 100,
          hasEngageable: true,
          ashers: [makeAsher({ id: 4105, kind: 'ash-dragger', simX: 270, simY: 360 })],
          turret: { heat: 75, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: true },
        },
        draftQCtrl,
        [],
      );
      bot.decideThrottleAction(
        'tactical',
        'ashlance',
        {
          tick: 5040,
          tide: 6,
          hitstopMs: 0,
          hp: 100,
          maxHp: 100,
          hasEngageable: false,
          ashers: [],
          turret: { heat: 0, maxHeat: 100, overheated: false, throttleTier: 0, inRedlineZone: false },
        },
        draftQCtrl,
        ['chassis-quench-discharge'],
      );
      expect(
        draftQCtrl.quenchCooldownUntilTick,
        'newly drafted #23 on Tide K->K+1 tier reset must not start a phantom #23 quench cooldown',
      ).toBeLessThan(0);
      expect(
        draftQCtrl.quenchRecoveryEndTick,
        'newly drafted #23 on Tide K->K+1 tier reset must not start a phantom 42-tick recovery window',
      ).toBeLessThan(0);
    });
  });

  describe('31. R41 4-Category Audit Regression Tests (R41-A1..A4, A6)', () => {
    it('[R41-A1 / R41-A6] injects live #23 quenchCooldownTicks (288t) from SSOT and suppresses false avoidBlindQuenchDump RMB hold during [240, 287]', () => {
      const quench = EXPANSION_CARD_BY_ID['chassis-quench-discharge']?.ruleHook.effects.find(
        (e) => e.kind === 'quench_discharge_cone',
      );
      expect(quench?.kind).toBe('quench_discharge_cone');
      const expectedCooldownTicks =
        quench?.kind === 'quench_discharge_cone' ? Math.round(quench.cooldownSec * 60) : 288;
      expect(expectedCooldownTicks).toBe(288);

      const liveConsts = readLiveBotCardConstants();
      expect(liveConsts.quenchCooldownTicks).toBe(expectedCooldownTicks);

      const defaultBot = createBotPolicyRuntime();
      expect(defaultBot.CARD_CONSTANTS.quenchCooldownTicks).toBe(expectedCooldownTicks);

      const customBot = createBotPolicyRuntime({ quenchCooldownTicks: 300 });
      expect(customBot.CARD_CONSTANTS.quenchCooldownTicks).toBe(300);

      const bot = createBotPolicyRuntime(liveConsts);
      const ctrl = bot.createControllerState();
      ctrl.lastObservedTier = 1;
      ctrl.lastHeatRatio = 0.75;
      ctrl.lastThrottleTick = 180;

      // Trigger #23 quench discharge at tick = 200 (Tier 1 -> Tier 0 at >= 60% heat)
      bot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          tick: 200,
          tide: 10,
          hitstopMs: 0,
          hp: 116,
          maxHp: 116,
          hasEngageable: true,
          aimX: 270,
          aimY: 640,
          ashers: [makeAsher({ id: 4110, kind: 'ash-dragger', simX: 270, simY: 640 })],
          turret: { heat: 60, maxHeat: 100, overheated: false, throttleTier: 0, inRedlineZone: false },
        },
        ctrl,
        ['chassis-quench-discharge'],
      );
      expect(ctrl.quenchCooldownUntilTick).toBe(200 + expectedCooldownTicks);

      // At tick = 200 + 245 (445, inside [240, 287]), real 288t CD is still active!
      // With no enemy in cryo cone and heat above safeCeiling in Tier 1, bot MUST downshift cleanly
      // instead of falsely activating avoidBlindQuenchDump RMB holdFire.
      ctrl.lastObservedTier = 1;
      ctrl.lastHeatRatio = 0.9;
      ctrl.lastThrottleTick = 400;
      ctrl.lastShotTick = 435;
      ctrl.lastShotTier = 1;
      const midCdDec = bot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          tick: 200 + 245,
          tide: 10,
          hitstopMs: 0,
          hp: 116,
          maxHp: 116,
          hasEngageable: true,
          aimX: 270,
          aimY: 220,
          ashers: [makeAsher({ id: 4111, kind: 'ash-dragger', simX: 110, simY: 200 })],
          turret: { heat: 90, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: true },
        },
        ctrl,
        ['chassis-quench-discharge'],
      );
      expect(midCdDec.holdFire, 'must not trigger false avoidBlindQuenchDump RMB hold while 288t CD is active at tick 445').toBe(false);
      expect(midCdDec.action, 'must downshift T1->T0 cleanly while real 288t CD is active').toBe('down');

      // Once tick reaches 200 + 288 (488), quench is genuinely off cooldown -> avoidBlindQuenchDump engages!
      ctrl.lastObservedTier = 1;
      ctrl.lastHeatRatio = 0.9;
      ctrl.lastThrottleTick = 460;
      ctrl.pendingTargetTier = null;
      const offCdDec = bot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          tick: 200 + expectedCooldownTicks,
          tide: 10,
          hitstopMs: 0,
          hp: 116,
          maxHp: 116,
          hasEngageable: true,
          aimX: 270,
          aimY: 220,
          ashers: [makeAsher({ id: 4112, kind: 'ash-dragger', simX: 110, simY: 200 })],
          turret: { heat: 90, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: true },
        },
        ctrl,
        ['chassis-quench-discharge'],
      );
      expect(offCdDec.action).toBe('none');
      expect(offCdDec.holdFire).toBe(true);
    });

    it('[R41-A2] intercepts flank #10 flare-skitter at (354, 580) alongside Breachfang P2 (270, 580) on all 6 turrets and reserves >= 10/maxHeat at simY=570', () => {
      const bot = createBotPolicyRuntime(readLiveBotCardConstants());
      const breachfangP2 = makeAsher({
        id: 4120,
        kind: 'tidebringer-breachfang',
        name: '执潮者 · 蚀壁',
        isBoss: true,
        formIndex: 2,
        simX: 270,
        simY: 580,
        radius: 49,
        hp: 4000,
        maxHp: 4000,
        shieldTetherActive: false,
      });
      const flankSkitter = makeAsher({
        id: 4121,
        kind: 'flare-skitter',
        simX: 354,
        simY: 580,
        radius: 10,
        hp: 60,
        maxHp: 60,
      });

      const allTurrets: readonly TurretId[] = [
        'ashrain',
        'mawbore',
        'cinderlob',
        'tidereel',
        'ridgebreaker',
        'ashlance',
      ];
      for (const turretId of allTurrets) {
        const aim = bot.decideAim('tactical', turretId, [breachfangP2, flankSkitter], []);
        expect(
          aim.aimX,
          `${turretId} must intercept flank flare-skitter at (354, 580) over Breachfang P2 at (270, 580)`,
        ).toBeGreaterThan(315);
      }

      // Mawbore must also intercept flare-skitter at simY >= 520 even outside close-range 300px bonus (380, 550)
      const midFlankSkitter = makeAsher({
        id: 4126,
        kind: 'flare-skitter',
        simX: 380,
        simY: 550,
        radius: 10,
        hp: 60,
        maxHp: 60,
      });
      expect(
        bot.decideAim('tactical', 'mawbore', [breachfangP2, midFlankSkitter], []).aimX,
        'mawbore must intercept flank flare-skitter at (380, 550) within effective range over Breachfang P2 at (270, 580)',
      ).toBeGreaterThan(315);

      // Boss ranged_barrage / lunge_surge interrupt priority MUST still override flank skitter on all 6 turrets
      const interruptingBoss = makeAsher({
        id: 4122,
        kind: 'tidebringer-breachfang',
        name: '执潮者 · 蚀壁',
        isBoss: true,
        formIndex: 2,
        simX: 270,
        simY: 580,
        radius: 49,
        hp: 4000,
        maxHp: 4000,
        telegraphKind: 'ranged_barrage',
        shieldTetherActive: false,
      });
      for (const turretId of allTurrets) {
        const interruptAim = bot.decideAim('tactical', turretId, [interruptingBoss, flankSkitter], []);
        expect(
          Math.abs(interruptAim.aimX - 270),
          `${turretId} must preserve Boss ranged_barrage interrupt priority over flank skitter`,
        ).toBeLessThanOrEqual(5);
      }

      // [R41-A2 / R46-4 / R47-B3] Tightened #10 flare-skitter reserve: simY >= 600 normal, simY >= 560 surge elite;
      // normal flare-skitter at simY = 570 stays at baseline while simY = 610 (and surge@570) reserves >= 10 / maxHeat
      const ctrlBaseline = bot.createControllerState();
      const ctrlSkitter610 = bot.createControllerState();
      const ctrlSurgeSkitter570 = bot.createControllerState();
      const ctrlSkitter570 = bot.createControllerState();
      const decBaseline = bot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          tick: 300,
          tide: 15,
          hitstopMs: 0,
          hp: 116,
          maxHp: 116,
          hasEngageable: true,
          ashers: [makeAsher({ id: 4123, kind: 'ash-dragger', simX: 270, simY: 360 })],
          turret: { heat: 60, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: false },
        },
        ctrlBaseline,
        [],
      );
      const decSkitter610 = bot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          tick: 300,
          tide: 15,
          hitstopMs: 0,
          hp: 116,
          maxHp: 116,
          hasEngageable: true,
          ashers: [makeAsher({ id: 4124, kind: 'flare-skitter', simX: 354, simY: 610 })],
          turret: { heat: 60, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: false },
        },
        ctrlSkitter610,
        [],
      );
      const decSurgeSkitter570 = bot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          tick: 300,
          tide: 15,
          hitstopMs: 0,
          hp: 116,
          maxHp: 116,
          hasEngageable: true,
          ashers: [makeAsher({ id: 4127, kind: 'flare-skitter', name: '疾袭燃爆疾虫', simX: 354, simY: 570 })],
          turret: { heat: 60, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: false },
        },
        ctrlSurgeSkitter570,
        [],
      );
      const decSkitter570 = bot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          tick: 300,
          tide: 15,
          hitstopMs: 0,
          hp: 116,
          maxHp: 116,
          hasEngageable: true,
          ashers: [makeAsher({ id: 4125, kind: 'flare-skitter', simX: 354, simY: 570 })],
          turret: { heat: 60, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: false },
        },
        ctrlSkitter570,
        [],
      );
      expect(
        decBaseline.safeCeiling - decSkitter610.safeCeiling,
        'normal flare-skitter at simY=610 (>=600) must reserve >= 10 / maxHeat ceiling margin',
      ).toBeGreaterThanOrEqual(10 / 100);
      expect(
        decBaseline.safeCeiling - decSurgeSkitter570.safeCeiling,
        'surge flare-skitter at simY=570 (>=560) must reserve >= 10 / maxHeat ceiling margin',
      ).toBeGreaterThanOrEqual(10 / 100);
      expect(decSkitter570.safeCeiling).toBeCloseTo(decBaseline.safeCeiling, 6);
    });

    it('[R41-A3 / R42-6a / R54-2] applies directTaxPenalty to #43 pain-shackle in pure rule_card pools when 3 direct-tax cards are owned, rejects excluded mawbore, and keeps #31 casing-bypass calibrated to Q7 R2 (48% / 24%*DR tower-shield)', () => {
      const bot = createBotPolicyRuntime(readLiveBotCardConstants());
      const threeTaxCards = [
        'ballistics-arc-conductor',
        'ballistics-overkill-concussion',
        'survival-kinetic-bulwark-slam',
      ];
      const baseCtx = { hp: 116, maxHp: 116, tide: 10, appliedCardIds: [] as string[] };

      // (a) Real pure rule_card draft pool (src/sim/upgrades.ts never mixes rule_card with field_tuning):
      // with 3 direct-tax cards owned, #43 pain-shackle takes -48 penalty (80-48=32 or 70-48=22 < 38 survival-redline-adrenaline / 40 tide-blood-surge)
      for (const turretId of ['ashrain', 'tidereel', 'ashlance'] as const) {
        expect(
          bot.selectUpgradeChoiceIndex(
            'tactical',
            turretId,
            [
              { id: 'ballistics-pain-shackle', name: '痛觉铁链', kind: 'rule_card' },
              { id: 'survival-redline-adrenaline', name: '红线肾上腺', kind: 'rule_card' },
              { id: 'tide-blood-surge', name: '催潮赌注', kind: 'rule_card' },
            ],
            { ...baseCtx, appliedCardIds: threeTaxCards },
          ),
          `${turretId} with 3 direct-tax cards owned must reject penalized #43 pain-shackle in a pure rule_card draft`,
        ).toBe(2);
      }
      // Excluded mawbore rejects #43 pain-shackle (score 5 < 10 recoil-bulwark) even with 0 owned tax cards
      expect(
        bot.selectUpgradeChoiceIndex(
          'tactical',
          'mawbore',
          [
            { id: 'ballistics-pain-shackle', name: '痛觉铁链', kind: 'rule_card' },
            { id: 'survival-recoil-bulwark', name: '后坐稳盾', kind: 'rule_card' },
          ],
          baseCtx,
        ),
        'mawbore is excluded from #43 pain-shackle (b8aa912) and must reject it cleanly',
      ).toBe(1);
      // Without owned tax cards, #43 pain-shackle (80) still beats tide-blood-surge (40) on ashrain
      expect(
        bot.selectUpgradeChoiceIndex(
          'tactical',
          'ashrain',
          [
            { id: 'ballistics-pain-shackle', name: '痛觉铁链', kind: 'rule_card' },
            { id: 'tide-blood-surge', name: '催潮赌注', kind: 'rule_card' },
          ],
          baseCtx,
        ),
      ).toBe(0);

      // (b) Q7 R2 calibrated #31 casing-bypass scores (48% regular / 24%*(1-DR) tower-shield bypass: 78 / 70 / 48)
      expect(
        bot.selectUpgradeChoiceIndex(
          'tactical',
          'ridgebreaker',
          [
            { id: 'ballistics-casing-bypass', name: '破壳穿芯弹', kind: 'rule_card' },
            { id: 'ballistics-gravity-tether', name: '滞灰锚索', kind: 'rule_card' },
          ],
          baseCtx,
        ),
        'ridgebreaker #31 (78) must rank below gravity-tether (80) under Q7 R2',
      ).toBe(1);
      expect(
        bot.selectUpgradeChoiceIndex(
          'tactical',
          'tidereel',
          [
            { id: 'ballistics-casing-bypass', name: '破壳穿芯弹', kind: 'rule_card' },
            { id: 'ballistics-shrapnel-deathburst', name: '裂片残骸', kind: 'rule_card' },
          ],
          baseCtx,
        ),
        'tidereel #31 (70) must rank below shrapnel-deathburst (74) in pure rule_card pool under Q7 R2',
      ).toBe(1);
      expect(
        bot.selectUpgradeChoiceIndex(
          'tactical',
          'ashrain',
          [
            { id: 'ballistics-casing-bypass', name: '破壳穿芯弹', kind: 'rule_card' },
            { id: 'tide-armor-salvage-bounty', name: '碎甲充能赏金', kind: 'rule_card' },
          ],
          baseCtx,
        ),
        'ashrain #31 (48) must rank below armor-salvage-bounty (52) under Q7 R2',
      ).toBe(1);
    });

    it('[R41-A4] expires #49 survival-aegis-discharge empowered window by tick T+24 (tick=124 when triggered at tick=100), matching stepExpansionTickTimers order', () => {
      const bot = createBotPolicyRuntime(readLiveBotCardConstants());
      const ctrl = bot.createControllerState();
      ctrl.aegisTide = 10;
      ctrl.aegisBarrierBudget = 14;
      ctrl.lastObservedTier = 2;
      ctrl.lastHeatRatio = 0.5;
      ctrl.lastShotTick = 80;
      ctrl.lastShotTier = 2;

      const target = [makeAsher({ id: 4140, kind: 'slag-carapace', simX: 270, simY: 320 })];

      // Trigger Shot 1 of #49 aegis-discharge at tick = 100 in Tier 2 (ashrain T2 shot = +4.032 heat)
      bot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          tick: 100,
          tide: 10,
          hitstopMs: 0,
          hp: 116,
          maxHp: 116,
          hasEngageable: true,
          ashers: target,
          turret: { heat: 54.0, maxHeat: 100, overheated: false, throttleTier: 2, inRedlineZone: false },
        },
        ctrl,
        ['survival-aegis-discharge'],
      );
      expect(ctrl.aegisEmpoweredShotsLeft).toBe(3);
      expect(ctrl.aegisEmpoweredEndTick).toBe(123);

      // At tick = 123 (T+23), window is still active (sim decremented 24 -> 1 before stepTurret)
      ctrl.lastHoldFire = true;
      bot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          tick: 123,
          tide: 10,
          hitstopMs: 0,
          hp: 116,
          maxHp: 116,
          hasEngageable: true,
          ashers: target,
          turret: { heat: 50.0, maxHeat: 100, overheated: false, throttleTier: 2, inRedlineZone: false },
        },
        ctrl,
        ['survival-aegis-discharge'],
      );
      expect(ctrl.aegisEmpoweredShotsLeft).toBe(3);

      // At tick = 124 (T+24), stepExpansionTickTimers has decremented 1 -> 0 and cleared shotsLeft
      ctrl.lastHoldFire = true;
      bot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          tick: 124,
          tide: 10,
          hitstopMs: 0,
          hp: 116,
          maxHp: 116,
          hasEngageable: true,
          ashers: target,
          turret: { heat: 49.5, maxHeat: 100, overheated: false, throttleTier: 2, inRedlineZone: false },
        },
        ctrl,
        ['survival-aegis-discharge'],
      );
      expect(ctrl.aegisEmpoweredShotsLeft, '#49 empowered window triggered at tick=100 must expire by tick=124').toBe(0);

      // Cross-check exact live engine behavior: Shot 1 at tick T leaves 1 tick at T+23 and 0 ticks / 0 shots at T+24
      const sim = createSimState(20261202, {
        ...turretDefToCreateSimOptions(TURRET_BY_ID.ashrain),
        enableUpgrades: false,
        maxHp: 2000,
        upgradeCards: ALL_IMPLEMENTED_UPGRADE_CARDS,
      });
      sim.tide = 10;
      expect(applyUpgradeCard(sim, 'survival-aegis-discharge', ALL_IMPLEMENTED_UPGRADE_CARDS)).toBe(true);
      sim.cardMods.ventBarrierHp = 14;
      spawnAsherFromSpec(
        sim,
        {
          id: 'slag-carapace',
          name: '试靶重灰',
          archetype: 'armored',
          maxHp: 5_000_000,
          maxShield: 0,
          armor: 0,
          speed: 0,
          radius: 20,
          contactDamage: 0,
          reward: 0,
          kbResist: 1,
        },
        270,
        [],
        320,
      );
      let triggerTick = -1;
      for (let i = 0; i < 30 && triggerTick < 0; i += 1) {
        const evs = stepSim(sim, { aimX: 270, aimY: 320, holdFire: true, throttleTier: 2 });
        if (evs.some((e) => e.type === 'shield_discharge')) {
          triggerTick = sim.tick;
        }
      }
      expect(triggerTick).toBeGreaterThan(0);
      expect(sim.expansionMods?.aegisEmpoweredShotsLeft).toBe(3);

      // Advance 23 passive ticks (T+1 .. T+23): empowered window still has 1 tick & 3 shots left
      for (let dt = 1; dt <= 23; dt += 1) {
        stepSim(sim, { aimX: 270, aimY: 320, holdFire: false, throttleTier: 2 });
      }
      expect(sim.tick).toBe(triggerTick + 23);
      expect(sim.expansionMods?.aegisEmpoweredRemainingTicks).toBe(1);
      expect(sim.expansionMods?.aegisEmpoweredShotsLeft).toBe(3);

      // Tick T+24: stepExpansionTickTimers decrements 1 -> 0 before stepTurret fires
      stepSim(sim, { aimX: 270, aimY: 320, holdFire: false, throttleTier: 2 });
      expect(sim.tick).toBe(triggerTick + 24);
      expect(sim.expansionMods?.aegisEmpoweredRemainingTicks).toBe(0);
      expect(sim.expansionMods?.aegisEmpoweredShotsLeft).toBe(0);
    });
  });

  describe('32. R42 4-Category Deep Audit Regression Tests (R42-1..R42-3)', () => {
    it('[R42-1] decouples Tier-0 overheat flareMargin guard from Redline t0UpperBound and exempts Boss interrupt / line emergencies from non-overheat Tier-0 tap-holds', () => {
      const bot = createBotPolicyRuntime(readLiveBotCardConstants());

      // (1) Live qa-6312ccf ashrain T15 repro: Tier 0, heat=68/104 (65.4%), P2 heat_flare (+16) + flare-skitter@580 (+10).
      // Worst-case next shot = 68 + 1.51 + 16 + 10 = 95.51 << 104: MUST keep firing (holdFire === false)
      const breachP2Flare = makeAsher({
        id: 4201,
        kind: 'tidebringer-breachfang',
        name: '执潮者·蚀壁',
        isBoss: true,
        formIndex: 2,
        simX: 270,
        simY: 340,
        hp: 1200,
        maxHp: 2100,
        telegraphKind: 'heat_flare',
      });
      const skitter580 = makeAsher({
        id: 4202,
        kind: 'flare-skitter',
        simX: 354,
        simY: 580,
        hp: 24,
        maxHp: 24,
      });
      const ctrlAshrain = bot.createControllerState();
      const decSafe = bot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          tick: 24000,
          tide: 15,
          hitstopMs: 0,
          hp: 80,
          maxHp: 104,
          hasEngageable: true,
          ashers: [breachP2Flare, skitter580],
          turret: { heat: 68, maxHeat: 104, overheated: false, throttleTier: 0, inRedlineZone: false },
        },
        ctrlAshrain,
        [],
      );
      expect(
        decSafe.holdFire,
        'ashrain Tier 0 at 68/104 with heat_flare + skitter@580 is well below overheatLimit and must NOT stall',
      ).toBe(false);

      // (2) Genuine overheat danger at Tier 0: heat=77/104 (74.0%) + 1.5% + 30% flareMargin (heat_flare + near-wall skitter@650) >= 97.5% MUST still holdFire
      const skitter650 = makeAsher({
        id: 4208,
        kind: 'flare-skitter',
        simX: 354,
        simY: 650,
        hp: 24,
        maxHp: 24,
      });
      const ctrlDanger = bot.createControllerState();
      const decDanger = bot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          tick: 24000,
          tide: 15,
          hitstopMs: 0,
          hp: 80,
          maxHp: 104,
          hasEngageable: true,
          ashers: [breachP2Flare, skitter650],
          turret: { heat: 77, maxHeat: 104, overheated: false, throttleTier: 0, inRedlineZone: true },
        },
        ctrlDanger,
        [],
      );
      expect(
        decDanger.holdFire,
        'ashrain Tier 0 at 77/104 with heat_flare + near-wall skitter@650 risks imminent overheat and MUST holdFire',
      ).toBe(true);

      // (3) Live qa-6312ccf ashlance T15 repro: Tier 0, heat=85/100 (nextShot0~5.4%, post-shot 90.4 << 100),
      // Breachfang P1 lunge_surge telegraph active -> MUST fire to interrupt (holdFire === false)
      const breachLunge = makeAsher({
        id: 4203,
        kind: 'tidebringer-breachfang',
        name: '执潮者·蚀壁',
        isBoss: true,
        formIndex: 1,
        simX: 270,
        simY: 420,
        hp: 2050,
        maxHp: 2100,
        telegraphKind: 'lunge_surge',
      });
      const ctrlLance = bot.createControllerState();
      const decInterrupt = bot.decideThrottleAction(
        'tactical',
        'ashlance',
        {
          tick: 23500,
          tide: 15,
          hitstopMs: 0,
          hp: 90,
          maxHp: 112,
          hasEngageable: true,
          ashers: [breachLunge],
          turret: { heat: 85, maxHeat: 100, overheated: false, throttleTier: 0, inRedlineZone: true },
        },
        ctrlLance,
        [],
      );
      expect(
        decInterrupt.holdFire,
        'ashlance Tier 0 at 85/100 during lunge_surge telegraph must keep firing to interrupt Boss',
      ).toBe(false);

      // (4) #22 redline-governor forced-overheat limit (0.90) remains airtight under heat_flare
      const ctrlGov = bot.createControllerState();
      const decGovDanger = bot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          tick: 24000,
          tide: 15,
          hitstopMs: 0,
          hp: 80,
          maxHp: 104,
          hasEngageable: true,
          ashers: [breachP2Flare],
          turret: { heat: 74, maxHeat: 104, overheated: false, throttleTier: 0, inRedlineZone: true },
        },
        ctrlGov,
        ['chassis-redline-governor'],
      );
      expect(
        decGovDanger.holdFire,
        'with #22 redline-governor (overheatLimit=0.90), Tier 0 at 74/104 + 0.18 heat_flare MUST holdFire',
      ).toBe(true);

      // (5) Real-sim zero-overheat stress verification across all 6 turrets + kill-vent
      for (const tid of ['ashrain', 'ashlance', 'ridgebreaker', 'tidereel', 'mawbore', 'cinderlob'] as const) {
        const trial = runRealSimThrottleTrial({
          turretId: tid,
          policy: 'tactical',
          cardIds: ['chassis-kill-vent'],
          totalTicks: 600,
        });
        expect(trial.overheatCount, `[R42-1] ${tid} + kill-vent real-sim must keep 0 overheats`).toBe(0);
      }
    });

    it('[R42-2] fixes ballistics-sniper-horizon mid-range special blindspot (scorch-hexer/ash-warder/enraged kiln-ram) and prioritizes #11 cinder-brood / enraged #12 kiln-ram', () => {
      const bot = createBotPolicyRuntime(readLiveBotCardConstants());
      const farDragger = makeAsher({ id: 4210, kind: 'ash-dragger', simX: 220, simY: 200 });
      const parkedHexer = makeAsher({ id: 4211, kind: 'scorch-hexer', simX: 350, simY: 415 });
      const midWarder = makeAsher({ id: 4212, kind: 'ash-warder', simX: 370, simY: 480 });
      const enragedRam = makeAsher({
        id: 4213,
        kind: 'kiln-ram',
        simX: 360,
        simY: 580,
        hp: 120,
        maxHp: 260,
      });

      // With sniper-horizon owned, mid/close priority specials MUST NOT be ignored for a far ash-dragger
      expect(
        bot.decideAim('tactical', 'ashrain', [farDragger, parkedHexer], ['ballistics-sniper-horizon']).aimX,
        'ashrain + sniper-horizon must prioritize parked #8 scorch-hexer@415 over far dragger@200',
      ).toBeCloseTo(350, 1);
      expect(
        bot.decideAim('tactical', 'ashrain', [farDragger, midWarder], ['ballistics-sniper-horizon']).aimX,
        'ashrain + sniper-horizon must prioritize #9 ash-warder@480 over far dragger@200',
      ).toBeCloseTo(370, 1);
      expect(
        bot.decideAim('tactical', 'ashrain', [farDragger, enragedRam], ['ballistics-sniper-horizon']).aimX,
        'ashrain + sniper-horizon must intercept enraged #12 kiln-ram@580 over far dragger@200',
      ).toBeCloseTo(360, 1);

      // Without mid-range priority specials, sniper-horizon still prefers far ash-dragger over near ash-dragger
      const nearDragger = makeAsher({ id: 4214, kind: 'ash-dragger', simX: 350, simY: 540 });
      expect(
        bot.decideAim('tactical', 'ashrain', [nearDragger, farDragger], ['ballistics-sniper-horizon']).aimY,
      ).toBeLessThan(300);

      // Boss interrupt telegraph STILL outranks enraged kiln-ram on piercing/tidereel turrets
      const lungeBoss = makeAsher({
        id: 4215,
        kind: 'tidebringer-breachfang',
        name: '执潮者·蚀壁',
        isBoss: true,
        formIndex: 1,
        simX: 270,
        simY: 480,
        hp: 1800,
        maxHp: 2100,
        telegraphKind: 'lunge_surge',
      });
      for (const tid of ['tidereel', 'ridgebreaker', 'ashlance'] as const) {
        expect(
          bot.decideAim('tactical', tid, [lungeBoss, enragedRam], []).aimX,
          `${tid} must keep Boss interrupt telegraph priority ahead of enraged kiln-ram@580`,
        ).toBeCloseTo(270, 1);
      }
    });

    it('[R42-3] counts sniper-horizon/shrapnel in directTaxCount, blocks 4th tax stacking in pure rule_card pools, and avoids ashlance trap picks (narrow-choke, quench, reactive-counterbarrage)', () => {
      const bot = createBotPolicyRuntime(readLiveBotCardConstants());
      const baseCtx = { hp: 112, maxHp: 112, tide: 10, appliedCardIds: [] as string[] };

      // (1) Live qa-6312ccf ashrain repro: sniper-horizon + ricochet-edge + arc-conductor = 3 tax cards ->
      // MUST reject 4th tax card (pain-shackle) in pure rule_card pool in favor of non-tax rule cards
      const ashrainThreeTax = [
        'ballistics-sniper-horizon',
        'ballistics-ricochet-edge',
        'ballistics-arc-conductor',
      ];
      expect(
        bot.selectUpgradeChoiceIndex(
          'tactical',
          'ashrain',
          [
            { id: 'ballistics-pain-shackle', name: '痛觉铁链', kind: 'rule_card' },
            { id: 'survival-redline-adrenaline', name: '红线肾上腺', kind: 'rule_card' },
            { id: 'tide-blood-surge', name: '催潮赌注', kind: 'rule_card' },
          ],
          { ...baseCtx, appliedCardIds: ashrainThreeTax },
        ),
        'ashrain owning sniper-horizon + ricochet + arc-conductor must reject 4th tax card pain-shackle',
      ).toBe(2);

      // (2) ashrain avoids early sniper-horizon (0.66x close Boss tax) over non-tax blood-surge / kill-vent
      expect(
        bot.selectUpgradeChoiceIndex(
          'tactical',
          'ashrain',
          [
            { id: 'ballistics-sniper-horizon', name: '远界惯性', kind: 'rule_card' },
            { id: 'tide-blood-surge', name: '催潮赌注', kind: 'rule_card' },
          ],
          baseCtx,
        ),
        'ashrain must not auto-pick sniper-horizon (0.66x close-range Boss penalty) over tide-blood-surge',
      ).toBe(1);

      // (3) ashlance avoids self-sabotaging trap cards: narrow-choke (+15% Boss HP), quench-discharge (dumps Redline & locks #22), reactive-counterbarrage (+0.48s fire lockout)
      expect(
        bot.selectUpgradeChoiceIndex(
          'tactical',
          'ashlance',
          [
            { id: 'tide-narrow-choke', name: '窄道扼守', kind: 'rule_card' },
            { id: 'ballistics-trifurcate-prism', name: '三棱分束', kind: 'rule_card' },
          ],
          baseCtx,
        ),
      ).toBe(1);
      expect(
        bot.selectUpgradeChoiceIndex(
          'tactical',
          'ashlance',
          [
            { id: 'chassis-quench-discharge', name: '骤冷卸压弹', kind: 'rule_card' },
            { id: 'tide-armor-salvage-bounty', name: '碎甲充能赏金', kind: 'rule_card' },
          ],
          baseCtx,
        ),
      ).toBe(1);
      expect(
        bot.selectUpgradeChoiceIndex(
          'tactical',
          'ashlance',
          [
            { id: 'survival-reactive-counterbarrage', name: '受创反倾', kind: 'rule_card' },
            { id: 'tide-glass-bounty', name: '孤注一掷', kind: 'rule_card' },
          ],
          baseCtx,
        ),
      ).toBe(1);
    });
  });

  describe('33. R43 4-Category Deep Audit & Batch 2B Live Parity Regression Tests (R43-1..R43-3, R43-5)', () => {
    it('[R43-1] enforces imminentOverheatAtT0 across Fast-Climb gap (< safeCeiling && < climbThreshold) on both unfreeze and upshift-blocked paths', () => {
      const bot = createBotPolicyRuntime(readLiveBotCardConstants());
      const breachFlare = makeAsher({
        id: 4301,
        kind: 'tidebringer-breachfang',
        name: '执潮者·蚀壁',
        isBoss: true,
        formIndex: 2,
        simX: 270,
        simY: 360,
        hp: 1200,
        maxHp: 2100,
        telegraphKind: 'heat_flare',
      });
      const hexer415 = makeAsher({
        id: 4302,
        kind: 'scorch-hexer',
        simX: 360,
        simY: 415,
        hp: 36,
        maxHp: 36,
      });

      // (1) ashlance + #22 + #30 + #55 facing Breachfang P2 heat_flare at Tier 0 heat=64.0/100:
      // falls in [imminentOverheatAtT0 (~63.0), safeCeiling (~64.3)) < climbThreshold (70.0).
      // Both hitstopMs=16 and unfreeze hitstopMs=0 MUST return holdFire: true.
      const lanceCards = [
        'chassis-redline-governor',
        'ballistics-vacuum-slipstream',
        'chassis-shoulder-autocannon',
      ];
      const decHitstop = bot.decideThrottleAction(
        'tactical',
        'ashlance',
        {
          tick: 24000,
          tide: 15,
          hitstopMs: 16,
          hp: 100,
          maxHp: 124,
          hasEngageable: true,
          ashers: [breachFlare],
          turret: { heat: 64.0, maxHeat: 100, overheated: false, throttleTier: 0, inRedlineZone: false },
        },
        bot.createControllerState(),
        lanceCards,
      );
      const decUnfreeze = bot.decideThrottleAction(
        'tactical',
        'ashlance',
        {
          tick: 24001,
          tide: 15,
          hitstopMs: 0,
          hp: 100,
          maxHp: 124,
          hasEngageable: true,
          ashers: [breachFlare],
          turret: { heat: 64.0, maxHeat: 100, overheated: false, throttleTier: 0, inRedlineZone: false },
        },
        bot.createControllerState(),
        lanceCards,
      );
      expect(decHitstop.holdFire).toBe(true);
      expect(
        decUnfreeze.holdFire,
        'ashlance+#22+#30+#55 at Tier 0 heat=64.0 (< safeCeiling, >= imminentOverheatAtT0) must NOT leak holdFire=false through Fast-Climb',
      ).toBe(true);

      // (2) cinderlob + #55 + #37 facing heat_flare + scorch-hexer@415 at Tier 0 heat=56.5/100
      const decCinder = bot.decideThrottleAction(
        'tactical',
        'cinderlob',
        {
          tick: 24000,
          tide: 15,
          hitstopMs: 0,
          hp: 112,
          maxHp: 112,
          hasEngageable: true,
          ashers: [breachFlare, hexer415],
          turret: { heat: 56.5, maxHeat: 100, overheated: false, throttleTier: 0, inRedlineZone: false },
        },
        bot.createControllerState(),
        ['chassis-shoulder-autocannon', 'ballistics-scorch-fuel-air'],
      );
      expect(
        decCinder.holdFire,
        'cinderlob+#55+#37 at Tier 0 heat=56.5 with heat_flare+scorch-hexer must honor imminentOverheatAtT0',
      ).toBe(true);
    });

    it('[R43-2] injects #57 slagMineMortarFuseAddSec & #30 vacuumSlipstreamHeatMult from SSOT and propagates mortarFuseAddSec across all 3 cinderlob lead paths', () => {
      const liveConsts = readLiveBotCardConstants();
      expect(liveConsts.slagMineMortarFuseAddSec).toBeCloseTo(0, 4);
      expect(liveConsts.vacuumSlipstreamHeatMult).toBeCloseTo(1.12, 4);

      const bot = createBotPolicyRuntime(liveConsts);
      // Verify a50952f SSOT excludes cinderlob from #57 slag-mine-stake (mortarFuseAddSec=0)
      const sim = createSimState(20261202, {
        ...turretDefToCreateSimOptions(TURRET_BY_ID['cinderlob']!),
        enableUpgrades: false,
        upgradeCards: ALL_IMPLEMENTED_UPGRADE_CARDS,
      });
      sim.tide = 10;
      expect(applyUpgradeCard(sim, 'ballistics-slag-mine-stake', ALL_IMPLEMENTED_UPGRADE_CARDS)).toBe(
        false,
      );
      expect(sim.turret.spec.fuseSec).toBeCloseTo(0.5, 4);

      // Default SSOT (0 add) keeps cinderlob lead at 0.50s (cinder-dart speed=93 px/s -> 346.5px)
      const dart = makeAsher({ id: 4310, kind: 'cinder-dart', simX: 270, simY: 300 });
      expect(bot.decideAim('tactical', 'cinderlob', [dart], []).aimY).toBeCloseTo(346.5, 1);
      expect(
        bot.decideAim('tactical', 'cinderlob', [dart], ['ballistics-slag-mine-stake']).aimY,
      ).toBeCloseTo(346.5, 1);

      // Custom SSOT override dynamically shifts ALL 3 cinderlob lead paths (0.50s + 0.20s = 0.70s) & #30 heat multiplier
      const customBot = createBotPolicyRuntime({
        slagMineMortarFuseAddSec: 0.2,
        vacuumSlipstreamHeatMult: 1.25,
      });
      // (1) Regular decideCinderlobAim lead
      expect(
        customBot.decideAim('tactical', 'cinderlob', [dart], ['ballistics-slag-mine-stake']).aimY,
        'cinderlob + custom #57 fuse add must lead cinder-dart by 0.70s (365.1px)',
      ).toBeCloseTo(300 + 93 * 0.7, 1);

      // (2) Veilcaster tether anchor lead
      const veilBoss = makeAsher({
        id: 4311,
        kind: 'tidebringer-veilcaster',
        name: '执潮者·灰幕',
        isBoss: true,
        formIndex: 1,
        simX: 270,
        simY: 280,
        hp: 1000,
        maxHp: 1140,
        shieldTetherActive: true,
      });
      const anchorDart = makeAsher({
        id: 4312,
        kind: 'cinder-dart',
        simX: 160,
        simY: 320,
        summonerBossId: 4311,
      });
      expect(
        customBot.decideAim('tactical', 'cinderlob', [veilBoss, anchorDart], ['ballistics-slag-mine-stake'])
          .aimY,
        'cinderlob + custom #57 tether anchor lead must use 0.70s',
      ).toBeCloseTo(320 + 93 * 0.7, 1);

      // (3) Boss interrupt lead
      const lungeBoss = makeAsher({
        id: 4313,
        kind: 'tidebringer-breachfang',
        name: '执潮者·蚀壁',
        isBoss: true,
        formIndex: 1,
        simX: 270,
        simY: 400,
        hp: 1800,
        maxHp: 2100,
        telegraphKind: 'lunge_surge',
      });
      const baseBossAimY = customBot.decideAim('tactical', 'cinderlob', [lungeBoss], []).aimY;
      const stakeBossAimY = customBot.decideAim(
        'tactical',
        'cinderlob',
        [lungeBoss],
        ['ballistics-slag-mine-stake'],
      ).aimY;
      expect(stakeBossAimY - baseBossAimY).toBeGreaterThan(5.0);

      // (4) #30 vacuumSlipstreamHeatMult dynamic scaling
      const baseH = customBot.computeEffectiveHeatPerShot('ashlance', [], 124, 124, 0, 0.75);
      const customH = customBot.computeEffectiveHeatPerShot(
        'ashlance',
        ['ballistics-vacuum-slipstream'],
        124,
        124,
        0,
        0.75,
      );
      expect(customH).toBeCloseTo(baseH * 1.25, 4);
    });

    it('[R43-3 / R44-3] aligns ALL 40/40 implemented cards excludedTurrets with SSOT, adds #38/#31 to directTax, penalizes #30 heat-stacking on ashlance, and lowers #24 zero-overheat trap score', () => {
      const bot = createBotPolicyRuntime(readLiveBotCardConstants());
      const ctx = { hp: 114, maxHp: 114, tide: 10, appliedCardIds: [] as string[] };

      // (1) Every implemented card (40/40) must lose to universally-eligible 10-point sentinel (survival-recoil-bulwark)
      // on EVERY SSOT excludedTurret (closes R44-3: 14 cards / 34 pairs across first 35 cards + Batch 2B)
      for (const def of ALL_IMPLEMENTED_UPGRADE_CARDS) {
        const excluded = def.draftPolicy.excludedTurrets ?? [];
        for (const tid of excluded) {
          expect(
            bot.selectUpgradeChoiceIndex(
              'tactical',
              tid,
              [
                { id: def.id, name: def.name, kind: 'rule_card' },
                { id: 'survival-recoil-bulwark', name: '后坐稳盾', kind: 'rule_card' },
              ],
              ctx,
            ),
            `${def.id} must be rejected (5 < 10) on SSOT excluded turret ${tid}`,
          ).toBe(1);
        }
      }

      // (2) #38 resonance-crater on eligible ridgebreaker: beats 10-pt sentinel when clean (28 > 10),
      // loses to non-tax rule card tide-blood-surge (28 < 40) due to high off-anchor tax without anchor discipline,
      // and drops further on 3rd/4th tax stack
      expect(
        bot.selectUpgradeChoiceIndex(
          'tactical',
          'ridgebreaker',
          [
            { id: 'ballistics-resonance-crater', name: '同点共振坑', kind: 'rule_card' },
            { id: 'survival-recoil-bulwark', name: '后坐稳盾', kind: 'rule_card' },
          ],
          ctx,
        ),
        'clean ridgebreaker must recognize #38 resonance-crater as eligible (28 > 10)',
      ).toBe(0);
      expect(
        bot.selectUpgradeChoiceIndex(
          'tactical',
          'ridgebreaker',
          [
            { id: 'ballistics-resonance-crater', name: '同点共振坑', kind: 'rule_card' },
            { id: 'tide-blood-surge', name: '催潮赌注', kind: 'rule_card' },
          ],
          ctx,
        ),
        'ridgebreaker without anchor discipline must rank #38 resonance-crater (28) below non-tax tide-blood-surge (40)',
      ).toBe(1);
      expect(
        bot.selectUpgradeChoiceIndex(
          'tactical',
          'ridgebreaker',
          [
            { id: 'ballistics-resonance-crater', name: '同点共振坑', kind: 'rule_card' },
            { id: 'survival-recoil-bulwark', name: '后坐稳盾', kind: 'rule_card' },
          ],
          {
            ...ctx,
            appliedCardIds: ['ballistics-arc-conductor', 'ballistics-gravity-tether'],
          },
        ),
        'ridgebreaker owning 2+ tax cards must drop #38 resonance-crater (max(8, 28-22)=8) below 10-pt sentinel',
      ).toBe(1);

      // (3) #30 vacuum-slipstream on ashlance: rejected when already owning heat-pressure card (#03 adrenaline)
      // (prevents live qa-099c1c9 ashlance T0=83.0% lock & 0-knockback breach), still picked on clean tidereel
      expect(
        bot.selectUpgradeChoiceIndex(
          'tactical',
          'ashlance',
          [
            { id: 'ballistics-vacuum-slipstream', name: '穿幕真空槽', kind: 'rule_card' },
            { id: 'tide-blood-surge', name: '催潮赌注', kind: 'rule_card' },
          ],
          { ...ctx, appliedCardIds: ['survival-redline-adrenaline'] },
        ),
        'ashlance owning #03 adrenaline must avoid stacking #30 vacuum-slipstream (1.12x heat + 0 knockback)',
      ).toBe(1);
      expect(
        bot.selectUpgradeChoiceIndex(
          'tactical',
          'tidereel',
          [
            { id: 'tide-blood-surge', name: '催潮赌注', kind: 'rule_card' },
            { id: 'ballistics-vacuum-slipstream', name: '穿幕真空槽', kind: 'rule_card' },
          ],
          ctx,
        ),
      ).toBe(1);
    });

    it('[R43-5 / R44-4] verifies real createSimState + applyUpgradeCard + decideAim + 1-tick lag stepSim zero-overheat & mechanism-trigger integration across all 5 Batch 2B cards', () => {
      const bot = createBotPolicyRuntime(readLiveBotCardConstants());
      const scenarios: readonly {
        readonly turretId: 'ashrain' | 'ashlance' | 'ridgebreaker' | 'tidereel';
        readonly cards: readonly string[];
        readonly expectVacuumLane?: boolean;
        readonly expectCapacitorStrike?: boolean;
        readonly expectSlagStake?: boolean;
        readonly expectResonanceCrater?: boolean;
      }[] = [
        { turretId: 'ashlance', cards: ['chassis-furnace-overpressure'] },
        {
          turretId: 'ashlance',
          cards: [
            'ballistics-vacuum-slipstream',
            'chassis-redline-governor',
            'chassis-shoulder-autocannon',
            'chassis-kill-vent',
          ],
          expectVacuumLane: true,
        },
        {
          turretId: 'ridgebreaker',
          cards: ['ballistics-resonance-crater', 'ballistics-slag-mine-stake'],
          expectSlagStake: true,
          expectResonanceCrater: true,
        },
        {
          turretId: 'tidereel',
          cards: ['ballistics-capacitor-strike', 'ballistics-vacuum-slipstream'],
          expectVacuumLane: true,
          expectCapacitorStrike: true,
        },
        {
          turretId: 'ashrain',
          cards: ['ballistics-capacitor-strike', 'ballistics-slag-mine-stake'],
          expectCapacitorStrike: true,
          expectSlagStake: true,
        },
      ];

      for (const sc of scenarios) {
        const adapted = turretDefToCreateSimOptions(TURRET_BY_ID[sc.turretId]!);
        const sim = createSimState(20261202, {
          ...adapted,
          enableUpgrades: false,
          maxHp: adapted.maxHp * 20,
          upgradeCards: ALL_IMPLEMENTED_UPGRADE_CARDS,
        });
        sim.tide = 10;
        for (const cid of sc.cards) {
          expect(
            applyUpgradeCard(sim, cid, ALL_IMPLEMENTED_UPGRADE_CARDS),
            `${sc.turretId} must apply Batch 2B card ${cid} at tide 10`,
          ).toBe(true);
        }
        // Spawn a 3-target staggered piercing column so #30 vacuum-slipstream (>=3 distinct hits),
        // #38 resonance-crater, #44 capacitor-strike, and #57 slag-mine-stake genuinely trigger under bot.decideAim()
        const columnYs = [250, 340, 430] as const;
        const targets = columnYs.map((y) => {
          const a = spawnAsherFromSpec(sim, makeDataAsherSpec('slag-carapace', 10), TURRET_X, [], y);
          a.hp = 5_000_000;
          a.maxHp = 5_000_000;
          a.shield = 0;
          a.maxShield = 0;
          a.speed = 6;
          a.vy = 6;
          return a;
        });

        const ctrl = bot.createControllerState();
        let overheats = 0;
        let shots = 0;
        let vacuumLanesSeen = 0;
        let capacitorProcs = 0;
        let stakesSeen = 0;
        let resonanceProcs = 0;
        // Mirror real browser 1-tick keyboard throttle lag cleanly by queueing action (zero 2-tick ping-pong)
        let pendingAction: 'up' | 'down' | 'none' = 'none';

        for (let t = 0; t < 1200; t += 1) {
          for (let j = 0; j < targets.length; j += 1) {
            const tgt = targets[j]!;
            if (tgt.y > 580) {
              tgt.y = columnYs[j]!;
            }
          }
          const ashers = targets.map((a) =>
            makeAsher({
              id: a.id,
              kind: a.kind,
              simX: a.x,
              simY: a.y,
              hp: a.hp,
              maxHp: a.maxHp,
              shield: a.shield,
              radius: a.radius,
            }),
          );
          const aim = bot.decideAim('tactical', sc.turretId, ashers, sc.cards);
          const dec = bot.decideThrottleAction(
            'tactical',
            sc.turretId,
            {
              tick: sim.tick,
              tide: sim.tide,
              hitstopMs: 0,
              hp: sim.hp,
              maxHp: sim.maxHp,
              hasEngageable: aim.hasEngageable,
              aimX: aim.aimX,
              aimY: aim.aimY,
              ashers,
              turret: {
                heat: sim.turret.heat,
                maxHeat: sim.turret.spec.maxHeat,
                overheated: sim.turret.overheated,
                throttleTier: sim.turret.throttleTier,
                inRedlineZone: sim.turret.inRedlineZone,
              },
            },
            ctrl,
            sc.cards,
          );
          const tierToApply = (
            pendingAction === 'up'
              ? Math.min(3, sim.turret.throttleTier + 1)
              : pendingAction === 'down'
                ? Math.max(0, sim.turret.throttleTier - 1)
                : sim.turret.throttleTier
          ) as 0 | 1 | 2 | 3;
          pendingAction = dec.action;

          const wasOh = sim.turret.overheated;
          const evs = stepSim(sim, {
            aimX: aim.aimX,
            aimY: aim.aimY,
            holdFire: !dec.holdFire && !aim.holdFire && aim.hasEngageable,
            throttleTier: tierToApply,
          });
          if (!wasOh && sim.turret.overheated) overheats += 1;
          if (evs.some((e) => e.type === 'fire')) shots += 1;
          if ((sim.vacuumLanes?.length ?? 0) > 0) vacuumLanesSeen += 1;
          if (evs.some((e) => e.type === 'capacitor_strike')) capacitorProcs += 1;
          if (evs.some((e) => e.type === 'resonance_crater')) resonanceProcs += 1;
          if (sim.deployables?.some((d) => d.kind === 'slag_mine_stake')) stakesSeen += 1;
        }
        const totalDamageDealt = targets.reduce((acc, a) => acc + (5_000_000 - a.hp), 0);
        expect(overheats, `Batch 2B real-sim ${sc.turretId}+[${sc.cards.join(',')}] must stay 0 overheats`).toBe(0);
        expect(shots, `Batch 2B real-sim ${sc.turretId}+[${sc.cards.join(',')}] must fire actively`).toBeGreaterThan(20);
        expect(totalDamageDealt, `Batch 2B real-sim ${sc.turretId}+[${sc.cards.join(',')}] must deal real damage`).toBeGreaterThan(100);
        if (sc.expectVacuumLane) {
          expect(vacuumLanesSeen, `${sc.turretId} must trigger #30 vacuum lanes under decideAim`).toBeGreaterThan(0);
        }
        if (sc.expectCapacitorStrike) {
          expect(capacitorProcs, `${sc.turretId} must trigger #44 capacitor_strike`).toBeGreaterThan(0);
        }
        if (sc.expectSlagStake) {
          expect(stakesSeen, `${sc.turretId} must deploy #57 slag_mine_stake`).toBeGreaterThan(0);
        }
        if (sc.expectResonanceCrater) {
          expect(resonanceProcs, `${sc.turretId} must trigger #38 resonance_crater`).toBeGreaterThan(0);
        }
      }
    });
  });

  describe('34. R44 4-Category Strict Audit Regression Tests (R44-2..R44-3)', () => {
    const bot = createBotPolicyRuntime(readLiveBotCardConstants());
    const baseCtx = { hp: 114, maxHp: 114, tide: 10, appliedCardIds: [] as string[] };

    it('[R44-2] enforces bidirectional #30 vacuum-slipstream heat-stack guard on ashlance and includes #43 pain-shackle', () => {
      // (1) Owning #43 pain-shackle (1.12x active heat) must block ashlance from stacking #30 vacuum-slipstream
      expect(
        bot.selectUpgradeChoiceIndex(
          'tactical',
          'ashlance',
          [
            { id: 'ballistics-vacuum-slipstream', name: '穿幕真空槽', kind: 'rule_card' },
            { id: 'tide-blood-surge', name: '催潮赌注', kind: 'rule_card' },
          ],
          { ...baseCtx, appliedCardIds: ['ballistics-pain-shackle'] },
        ),
        'ashlance owning #43 pain-shackle must reject #30 vacuum-slipstream vs tide-blood-surge',
      ).toBe(1);

      // (2) Reverse order: owning #30 first must block ashlance from stacking #22, #55, #43, and #02+heat
      for (const heatCard of [
        { id: 'chassis-redline-governor', name: '红线稳压阀', kind: 'rule_card' as const },
        { id: 'chassis-shoulder-autocannon', name: '路肩自律哨炮', kind: 'rule_card' as const },
        { id: 'ballistics-pain-shackle', name: '痛觉铁链', kind: 'rule_card' as const },
      ]) {
        expect(
          bot.selectUpgradeChoiceIndex(
            'tactical',
            'ashlance',
            [heatCard, { id: 'tide-blood-surge', name: '催潮赌注', kind: 'rule_card' }],
            { ...baseCtx, appliedCardIds: ['ballistics-vacuum-slipstream'] },
          ),
          `ashlance owning #30 must reject stacking ${heatCard.id} vs tide-blood-surge`,
        ).toBe(1);
      }
      expect(
        bot.selectUpgradeChoiceIndex(
          'tactical',
          'ashlance',
          [
            { id: 'chassis-kill-vent', name: '杀烬急冷', kind: 'rule_card' },
            { id: 'tide-blood-surge', name: '催潮赌注', kind: 'rule_card' },
          ],
          { ...baseCtx, appliedCardIds: ['ballistics-vacuum-slipstream', 'survival-redline-adrenaline'] },
        ),
        'ashlance owning #30 + #03 must reject stacking #02 kill-vent vs tide-blood-surge',
      ).toBe(1);

      // (2b) Monotonic multi-conflict guard: owning BOTH #23 quench (18) and #30 vacuum (34) must keep #22 at 18 (< 32 glass-bounty)
      expect(
        bot.selectUpgradeChoiceIndex(
          'tactical',
          'ashlance',
          [
            { id: 'chassis-redline-governor', name: '红线稳压阀', kind: 'rule_card' },
            { id: 'tide-glass-bounty', name: '脆壳悬赏', kind: 'rule_card' },
          ],
          { ...baseCtx, appliedCardIds: ['chassis-quench-discharge', 'ballistics-vacuum-slipstream'] },
        ),
        'ashlance owning #23 quench + #30 vacuum must keep #22 redline-governor at 18 (< 32 glass-bounty)',
      ).toBe(1);

      // (3) Clean ashlance / tidereel with 0 heat cards still pick #30 over tide-blood-surge
      expect(
        bot.selectUpgradeChoiceIndex(
          'tactical',
          'ashlance',
          [
            { id: 'tide-blood-surge', name: '催潮赌注', kind: 'rule_card' },
            { id: 'ballistics-vacuum-slipstream', name: '穿幕真空槽', kind: 'rule_card' },
          ],
          baseCtx,
        ),
      ).toBe(1);
      expect(
        bot.selectUpgradeChoiceIndex(
          'tactical',
          'tidereel',
          [
            { id: 'tide-blood-surge', name: '催潮赌注', kind: 'rule_card' },
            { id: 'ballistics-vacuum-slipstream', name: '穿幕真空槽', kind: 'rule_card' },
          ],
          baseCtx,
        ),
      ).toBe(1);
    });

    it('[R44-3] counts #31 ballistics-casing-bypass in directTaxCount and moderates #57 slag-mine-stake passive value', () => {
      // Owning #31 + 2 other direct-tax cards triggers 3-tax (-48) penalty on 4th tax card (e.g. #41 arc-conductor: 84-48=36 < 40)
      expect(
        bot.selectUpgradeChoiceIndex(
          'tactical',
          'ridgebreaker',
          [
            { id: 'ballistics-arc-conductor', name: '导弧磁锚', kind: 'rule_card' },
            { id: 'tide-blood-surge', name: '催潮赌注', kind: 'rule_card' },
          ],
          {
            ...baseCtx,
            appliedCardIds: [
              'ballistics-casing-bypass',
              'ballistics-gravity-tether',
              'ballistics-overkill-concussion',
            ],
          },
        ),
        '#31 casing-bypass must count toward directTaxCount so 4th tax card loses to tide-blood-surge',
      ).toBe(1);

      // #57 slag-mine-stake moderated below survival-aegis-discharge (64) on non-mawbore turrets (no manual shootable-mine telemetry)
      expect(
        bot.selectUpgradeChoiceIndex(
          'tactical',
          'ridgebreaker',
          [
            { id: 'ballistics-slag-mine-stake', name: '震雷地桩', kind: 'rule_card' },
            { id: 'survival-aegis-discharge', name: '蓄盾重轰', kind: 'rule_card' },
          ],
          baseCtx,
        ),
        'ridgebreaker without stake-detonation aim must rank #57 (42) below survival-aegis-discharge (64)',
      ).toBe(1);
      // mawbore wide-scatter passive value remains above tide-armor-salvage-bounty (52)
      expect(
        bot.selectUpgradeChoiceIndex(
          'tactical',
          'mawbore',
          [
            { id: 'tide-armor-salvage-bounty', name: '碎甲充能赏金', kind: 'rule_card' },
            { id: 'ballistics-slag-mine-stake', name: '震雷地桩', kind: 'rule_card' },
          ],
          baseCtx,
        ),
      ).toBe(1);
    });
  });

  describe('35. R45 Post-2794031 Audit Regression Tests (R45-1)', () => {
    it('[R45-1] eliminates #21 gearshift-surge 0-shot bounce stripping (em.gearshiftSurgeOriginTier === 4) across all 6 turrets in real 1-tick-lag stepSim', () => {
      const bot = createBotPolicyRuntime(readLiveBotCardConstants());
      for (const turretId of ['ashrain', 'cinderlob', 'ridgebreaker', 'mawbore', 'tidereel', 'ashlance'] as const) {
        const adapted = turretDefToCreateSimOptions(TURRET_BY_ID[turretId]!);
        const sim = createSimState(20261129, {
          ...adapted,
          enableUpgrades: false,
          maxHp: adapted.maxHp * 20,
          upgradeCards: ALL_IMPLEMENTED_UPGRADE_CARDS,
        });
        sim.tide = 10;
        expect(applyUpgradeCard(sim, 'chassis-gearshift-surge', ALL_IMPLEMENTED_UPGRADE_CARDS)).toBe(true);
        const cards = ['chassis-gearshift-surge'];

        const target = spawnAsherFromSpec(sim, makeDataAsherSpec('slag-carapace', 10), TURRET_X, [], 420);
        target.hp = 5_000_000;
        target.maxHp = 5_000_000;
        target.shield = 0;
        target.maxShield = 0;
        target.speed = 0;
        target.vy = 0;
        target.kbResist = 1;

        const ctrl = bot.createControllerState();
        let pendingAction: 'up' | 'down' | 'none' = 'none';
        let overheats = 0;
        let surgesTriggered = 0;
        let strippedCount = 0;
        let wasStripped = false;
        let engageableTicks = 0;
        let redlineTicks = 0;
        const totalTicks = 2400;

        for (let t = 0; t < totalTicks; t += 1) {
          target.y = 420;
          target.hp = 5_000_000;
          const ashers = [
            makeAsher({
              id: target.id,
              kind: target.kind,
              simX: target.x,
              simY: target.y,
              hp: target.hp,
              maxHp: target.maxHp,
              shield: target.shield,
              radius: target.radius,
            }),
          ];
          const aim = bot.decideAim('tactical', turretId, ashers, cards);
          if (aim.hasEngageable) engageableTicks += 1;
          const dec = bot.decideThrottleAction(
            'tactical',
            turretId,
            {
              tick: sim.tick,
              tide: sim.tide,
              hitstopMs: 0,
              hp: sim.hp,
              maxHp: sim.maxHp,
              hasEngageable: aim.hasEngageable,
              aimX: aim.aimX,
              aimY: aim.aimY,
              ashers,
              turret: {
                heat: sim.turret.heat,
                maxHeat: sim.turret.spec.maxHeat,
                overheated: sim.turret.overheated,
                throttleTier: sim.turret.throttleTier,
                inRedlineZone: sim.turret.inRedlineZone,
              },
            },
            ctrl,
            cards,
          );
          const tierToApply = (
            pendingAction === 'up'
              ? Math.min(3, sim.turret.throttleTier + 1)
              : pendingAction === 'down'
                ? Math.max(0, sim.turret.throttleTier - 1)
                : sim.turret.throttleTier
          ) as 0 | 1 | 2 | 3;
          pendingAction = dec.action;

          const wasOh = sim.turret.overheated;
          const prevActive = sim.expansionMods?.gearshiftSurgeActive === true;
          const prevOrigin = sim.expansionMods?.gearshiftSurgeOriginTier ?? -1;
          const prevShotsUsed = sim.expansionMods?.gearshiftSurgeShotsUsed ?? 0;
          const prevCooldown = sim.expansionMods?.gearshiftCooldownTicks ?? 0;
          const bounceBackThisTick =
            prevActive &&
            prevCooldown > 0 &&
            prevShotsUsed === 0 &&
            prevOrigin >= 0 &&
            prevOrigin <= 3 &&
            tierToApply !== sim.turret.throttleTier &&
            tierToApply === prevOrigin;
          stepSim(sim, {
            aimX: aim.aimX,
            aimY: aim.aimY,
            holdFire: !dec.holdFire && !aim.holdFire && aim.hasEngageable,
            throttleTier: tierToApply,
          });
          if (!wasOh && sim.turret.overheated) overheats += 1;
          if (sim.turret.inRedlineZone) redlineTicks += 1;
          const nowActive = sim.expansionMods?.gearshiftSurgeActive === true;
          if (!prevActive && nowActive) surgesTriggered += 1;
          const isStrippedNow = bounceBackThisTick || sim.expansionMods?.gearshiftSurgeOriginTier === 4;
          if (!wasStripped && isStrippedNow) strippedCount += 1;
          wasStripped = isStrippedNow;
        }
        expect(engageableTicks, `${turretId} + #21 target must stay alive and engageable every tick`).toBe(totalTicks);
        expect(redlineTicks / totalTicks, `${turretId} + #21 must maintain >= 25% Redline uptime`).toBeGreaterThanOrEqual(0.25);
        expect(overheats, `${turretId} + #21 must stay 0 overheats`).toBe(0);
        expect(surgesTriggered, `${turretId} + #21 must proactively trigger gearshift surges`).toBeGreaterThanOrEqual(5);
        expect(strippedCount, `${turretId} + #21 must never 0-shot bounce back to origin tier (originTier===4)`).toBe(0);
      }

      // Also verify #21 + #22 (chassis-redline-governor, overheatLimit=0.90) across all 3 #22-eligible turrets
      // (ashrain, tidereel, ashlance) AND >48t Tier-0 flare pause on cinderlob never strip origin tier
      // (both pre-shot bounceBackThisTick and post-stepSim originTier===4).
      for (const scenario of [
        { turretId: 'ashrain' as const, cards: ['chassis-gearshift-surge', 'chassis-redline-governor'], withFlare: false },
        { turretId: 'tidereel' as const, cards: ['chassis-gearshift-surge', 'chassis-redline-governor'], withFlare: false },
        { turretId: 'ashlance' as const, cards: ['chassis-gearshift-surge', 'chassis-redline-governor'], withFlare: false },
        { turretId: 'cinderlob' as const, cards: ['chassis-gearshift-surge'], withFlare: true },
      ]) {
        const adapted = turretDefToCreateSimOptions(TURRET_BY_ID[scenario.turretId]!);
        const sim = createSimState(20261129, {
          ...adapted,
          enableUpgrades: false,
          maxHp: adapted.maxHp * 20,
          upgradeCards: ALL_IMPLEMENTED_UPGRADE_CARDS,
        });
        sim.tide = 10;
        for (const cId of scenario.cards) {
          expect(applyUpgradeCard(sim, cId, ALL_IMPLEMENTED_UPGRADE_CARDS)).toBe(true);
        }
        const target = spawnAsherFromSpec(sim, makeDataAsherSpec('slag-carapace', 10), TURRET_X, [], 420);
        target.hp = 5_000_000;
        target.maxHp = 5_000_000;
        target.shield = 0;
        target.maxShield = 0;
        target.speed = 0;
        target.vy = 0;
        target.kbResist = 1;
        const ctrl = bot.createControllerState();
        let pendingAction: 'up' | 'down' | 'none' = 'none';
        let overheats = 0;
        let surgesTriggered = 0;
        let strippedCount = 0;
        let wasStripped = false;
        let engageableTicks = 0;
        let redlineTicks = 0;
        const totalTicks = 1800;
        for (let t = 0; t < totalTicks; t += 1) {
          target.y = 420;
          target.hp = 5_000_000;
          // Periodic 54t Boss heat_flare window forces 1->0 mid-reload & holds fire past 48t
          const flareActive = scenario.withFlare && t % 300 >= 120 && t % 300 < 174;
          const ashers = [
            makeAsher({
              id: target.id,
              kind: target.kind,
              simX: target.x,
              simY: target.y,
              hp: target.hp,
              maxHp: target.maxHp,
              shield: target.shield,
              radius: target.radius,
              isBoss: flareActive,
              telegraphKind: flareActive ? 'heat_flare' : null,
            }),
          ];
          const aim = bot.decideAim('tactical', scenario.turretId, ashers, scenario.cards);
          if (aim.hasEngageable) engageableTicks += 1;
          const dec = bot.decideThrottleAction(
            'tactical',
            scenario.turretId,
            {
              tick: sim.tick,
              tide: sim.tide,
              hitstopMs: 0,
              hp: sim.hp,
              maxHp: sim.maxHp,
              hasEngageable: aim.hasEngageable,
              aimX: aim.aimX,
              aimY: aim.aimY,
              ashers,
              turret: {
                heat: sim.turret.heat,
                maxHeat: sim.turret.spec.maxHeat,
                overheated: sim.turret.overheated,
                throttleTier: sim.turret.throttleTier,
                inRedlineZone: sim.turret.inRedlineZone,
              },
            },
            ctrl,
            scenario.cards,
          );
          const tierToApply = (
            pendingAction === 'up'
              ? Math.min(3, sim.turret.throttleTier + 1)
              : pendingAction === 'down'
                ? Math.max(0, sim.turret.throttleTier - 1)
                : sim.turret.throttleTier
          ) as 0 | 1 | 2 | 3;
          pendingAction = dec.action;
          const wasOh = sim.turret.overheated;
          const prevActive = sim.expansionMods?.gearshiftSurgeActive === true;
          const prevOrigin = sim.expansionMods?.gearshiftSurgeOriginTier ?? -1;
          const prevShotsUsed = sim.expansionMods?.gearshiftSurgeShotsUsed ?? 0;
          const prevCooldown = sim.expansionMods?.gearshiftCooldownTicks ?? 0;
          const bounceBackThisTick =
            prevActive &&
            prevCooldown > 0 &&
            prevShotsUsed === 0 &&
            prevOrigin >= 0 &&
            prevOrigin <= 3 &&
            tierToApply !== sim.turret.throttleTier &&
            tierToApply === prevOrigin;
          stepSim(sim, {
            aimX: aim.aimX,
            aimY: aim.aimY,
            holdFire: !dec.holdFire && !aim.holdFire && aim.hasEngageable,
            throttleTier: tierToApply,
          });
          if (!wasOh && sim.turret.overheated) overheats += 1;
          if (sim.turret.inRedlineZone) redlineTicks += 1;
          const nowActive = sim.expansionMods?.gearshiftSurgeActive === true;
          if (!prevActive && nowActive) surgesTriggered += 1;
          const isStrippedNow = bounceBackThisTick || sim.expansionMods?.gearshiftSurgeOriginTier === 4;
          if (!wasStripped && isStrippedNow) strippedCount += 1;
          wasStripped = isStrippedNow;
        }
        expect(engageableTicks, `${scenario.turretId} target must stay alive and engageable every tick`).toBe(totalTicks);
        expect(redlineTicks / totalTicks, `${scenario.turretId} (${scenario.cards.join('+')}) must maintain >= 25% Redline uptime`).toBeGreaterThanOrEqual(0.25);
        expect(overheats, `${scenario.turretId} (${scenario.cards.join('+')}) must stay 0 overheats`).toBe(0);
        expect(surgesTriggered, `${scenario.turretId} must trigger surges`).toBeGreaterThanOrEqual(4);
        expect(strippedCount, `${scenario.turretId} (${scenario.cards.join('+')}, flare=${scenario.withFlare}) must have 0 strips`).toBe(0);
      }
    });
  });

  describe('36. R46 Bot Policy & SSOT Parity Regression Tests (R46-1..R46-6)', () => {
    it('[R46-1] clears aegisBarrierBudget = 0 on overheat (hitstop & normal), preventing phantom T1->T2 upshift and inflated cross-tide carryover', () => {
      const bot = createBotPolicyRuntime(readLiveBotCardConstants());
      const adapted = turretDefToCreateSimOptions(TURRET_BY_ID.ashlance);
      const sim = createSimState(20261205, {
        ...adapted,
        startTide: 10,
        enableUpgrades: false,
        maxHp: adapted.maxHp * 20,
        upgradeCards: ALL_IMPLEMENTED_UPGRADE_CARDS,
      });
      const cards = ['survival-aegis-discharge'];
      expect(applyUpgradeCard(sim, 'survival-aegis-discharge', ALL_IMPLEMENTED_UPGRADE_CARDS)).toBe(true);
      expect(sim.cardMods.ventBarrierHp).toBe(14);

      const target = spawnAsherFromSpec(sim, makeDataAsherSpec('slag-carapace', 10), TURRET_X, [], 320);
      target.hp = 5_000_000;
      target.maxHp = 5_000_000;
      target.shield = 0;
      target.maxShield = 0;
      target.speed = 0;
      target.vy = 0;
      target.kbResist = 1;

      const ctrl = bot.createControllerState();
      const makeTargetSnap = () => [
        makeAsher({
          id: target.id,
          kind: target.kind,
          simX: target.x,
          simY: target.y,
          hp: target.hp,
          maxHp: target.maxHp,
          shield: target.shield,
          radius: target.radius,
        }),
      ];

      // Tick 0: prime controller in tide 10 with 14 starting barrier
      bot.decideThrottleAction(
        'tactical',
        'ashlance',
        {
          tick: sim.tick,
          tide: sim.tide,
          hitstopMs: 0,
          hp: sim.hp,
          maxHp: sim.maxHp,
          hasEngageable: true,
          ashers: makeTargetSnap(),
          turret: {
            heat: sim.turret.heat,
            maxHeat: sim.turret.spec.maxHeat,
            overheated: sim.turret.overheated,
            throttleTier: sim.turret.throttleTier,
            inRedlineZone: sim.turret.inRedlineZone,
          },
        },
        ctrl,
        cards,
      );
      expect(ctrl.aegisBarrierBudget).toBe(14);

      // Tick 1: force overheat in live stepSim -> sim.cardMods.ventBarrierHp === 0 (363a15e)
      sim.turret.heat = sim.turret.spec.maxHeat - 1;
      stepSim(sim, { aimX: TURRET_X, aimY: 320, holdFire: true, throttleTier: 1 });
      expect(sim.turret.overheated).toBe(true);
      expect(sim.cardMods.ventBarrierHp).toBe(0);

      bot.decideThrottleAction(
        'tactical',
        'ashlance',
        {
          tick: sim.tick,
          tide: sim.tide,
          hitstopMs: 0,
          hp: sim.hp,
          maxHp: sim.maxHp,
          hasEngageable: true,
          ashers: makeTargetSnap(),
          turret: {
            heat: sim.turret.heat,
            maxHeat: sim.turret.spec.maxHeat,
            overheated: sim.turret.overheated,
            throttleTier: sim.turret.throttleTier,
            inRedlineZone: sim.turret.inRedlineZone,
          },
        },
        ctrl,
        cards,
      );
      expect(ctrl.aegisBarrierBudget, 'overheat MUST clear ctrl.aegisBarrierBudget to 0').toBe(0);

      // Wait for overheat unlock in real 60Hz stepSim
      for (let t = 0; t < 400 && sim.turret.overheated; t += 1) {
        target.y = 320;
        target.hp = 5_000_000;
        stepSim(sim, { aimX: TURRET_X, aimY: 320, holdFire: false, throttleTier: 0 });
        bot.decideThrottleAction(
          'tactical',
          'ashlance',
          {
            tick: sim.tick,
            tide: sim.tide,
            hitstopMs: 0,
            hp: sim.hp,
            maxHp: sim.maxHp,
            hasEngageable: true,
            ashers: makeTargetSnap(),
            turret: {
              heat: sim.turret.heat,
              maxHeat: sim.turret.spec.maxHeat,
              overheated: sim.turret.overheated,
              throttleTier: sim.turret.throttleTier,
              inRedlineZone: sim.turret.inRedlineZone,
            },
          },
          ctrl,
          cards,
        );
      }
      expect(sim.turret.overheated).toBe(false);

      // Fire exactly 2 Tier-0 barrel shots so sim forges +4 barrier (not phantom 18)
      const shotsAtUnlock = sim.turret.shotsFired;
      for (let t = 0; t < 200; t += 1) {
        target.y = 320;
        target.hp = 5_000_000;
        const firedCount = sim.turret.shotsFired - shotsAtUnlock;
        const wantFire = firedCount < 2;
        stepSim(sim, { aimX: TURRET_X, aimY: 320, holdFire: wantFire, throttleTier: 0 });
        bot.decideThrottleAction(
          'tactical',
          'ashlance',
          {
            tick: sim.tick,
            tide: sim.tide,
            hitstopMs: 0,
            hp: sim.hp,
            maxHp: sim.maxHp,
            hasEngageable: true,
            ashers: makeTargetSnap(),
            turret: {
              heat: sim.turret.heat,
              maxHeat: sim.turret.spec.maxHeat,
              overheated: sim.turret.overheated,
              throttleTier: sim.turret.throttleTier,
              inRedlineZone: sim.turret.inRedlineZone,
            },
          },
          ctrl,
          cards,
        );
        if (sim.turret.shotsFired - shotsAtUnlock >= 2 && sim.cardMods.ventBarrierHp >= 4) {
          break;
        }
      }
      const liveAegisCost = readLiveBotCardConstants().aegisShieldCost;
      expect(liveAegisCost).toBe(4);
      expect(sim.turret.shotsFired - shotsAtUnlock).toBe(2);
      expect(sim.cardMods.ventBarrierHp).toBe(4);
      expect(ctrl.aegisForgedShots).toBe(2);
      expect(ctrl.aegisBarrierBudget, 'after overheat + 2 T0 shots, budget must be 4 (not 18)').toBe(4);

      // At Tier 1 in Redline with sub-cost barrier (0 or cost-1 = 3 < 4), bot MUST NOT emit phantom T1->T2 upshift
      for (const subCostBudget of [0, liveAegisCost - 1] as const) {
        const subCostCtrl = {
          ...ctrl,
          aegisBarrierBudget: subCostBudget,
          lastThrottleTick: sim.tick - 30,
          pendingTargetTier: null,
        };
        const t1NoPhantomDec = bot.decideThrottleAction(
          'tactical',
          'ashlance',
          {
            tick: sim.tick + 1,
            tide: sim.tide,
            hitstopMs: 0,
            hp: sim.hp,
            maxHp: sim.maxHp,
            hasEngageable: true,
            ashers: makeTargetSnap(),
            turret: {
              heat: 74,
              maxHeat: 100,
              overheated: false,
              throttleTier: 1,
              inRedlineZone: true,
            },
          },
          subCostCtrl,
          cards,
        );
        expect(
          t1NoPhantomDec.action,
          `ashlance with ${subCostBudget} < ${liveAegisCost} barrier must NOT emit phantom T1->T2 upshift`,
        ).not.toBe('up');
      }

      // Non-vacuity control: with real post-overheat forged budget = 4 >= 4 at identical T1 state, bot DOES emit T1->T2 upshift
      const controlCtrl = {
        ...ctrl,
        lastThrottleTick: sim.tick - 30,
        pendingTargetTier: null,
      };
      const t1ControlDec = bot.decideThrottleAction(
        'tactical',
        'ashlance',
        {
          tick: sim.tick + 1,
          tide: sim.tide,
          hitstopMs: 0,
          hp: sim.hp,
          maxHp: sim.maxHp,
          hasEngageable: true,
          ashers: makeTargetSnap(),
          turret: {
            heat: 74,
            maxHeat: 100,
            overheated: false,
            throttleTier: 1,
            inRedlineZone: true,
          },
        },
        controlCtrl,
        cards,
      );
      expect(
        t1ControlDec.action,
        `control with ${ctrl.aegisBarrierBudget} >= ${liveAegisCost} barrier must emit T1->T2 upshift`,
      ).toBe('up');

      // Cross-tide carryover after overheat MUST floor at 14 (not carry phantom 24 / 36) in both hitstop & normal frames
      for (const hitstopMs of [0, 48] as const) {
        for (const combo of [
          ['survival-aegis-discharge'],
          ['survival-aegis-discharge', 'survival-emergency-purge-shield'],
        ] as const) {
          const ohCtrl = bot.createControllerState();
          ohCtrl.aegisTide = 10;
          ohCtrl.aegisBarrierBudget = 36;
          bot.decideThrottleAction(
            'tactical',
            'ashlance',
            {
              tick: 500,
              tide: 10,
              hitstopMs,
              hp: 124,
              maxHp: 124,
              hasEngageable: true,
              ashers: [makeAsher({ id: 4601, kind: 'slag-carapace', simX: TURRET_X, simY: 320 })],
              turret: { heat: 100, maxHeat: 100, overheated: true, throttleTier: 1, inRedlineZone: false },
            },
            ohCtrl,
            combo,
          );
          expect(ohCtrl.aegisBarrierBudget, `hitstopMs=${hitstopMs} overheat must zero budget`).toBe(0);
          bot.decideThrottleAction(
            'tactical',
            'ashlance',
            {
              tick: 520,
              tide: 11,
              hitstopMs: 0,
              hp: 124,
              maxHp: 124,
              hasEngageable: true,
              ashers: [makeAsher({ id: 4602, kind: 'slag-carapace', simX: TURRET_X, simY: 320 })],
              turret: { heat: 0, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: false },
            },
            ohCtrl,
            combo,
          );
          expect(
            ohCtrl.aegisBarrierBudget,
            `post-overheat carryover for [${combo.join('+')}] (hitstopMs=${hitstopMs}) must be 14, not 24/36`,
          ).toBe(14);
        }
      }
    });

    it('[R46-2] detects #21 gearshift-surge Shot #1 across 180t minShots=1 pause (cinderlob) and T0->T1 upshift on ashrain + 3x cooling-fins', () => {
      const bot = createBotPolicyRuntime(readLiveBotCardConstants());

      // (a) cinderlob + #21 shifts T1->T0, pauses 50t (past 48t window, inside 180t minShots=1 window), fires Shot #1 at tick +51
      const cinderAdapted = turretDefToCreateSimOptions(TURRET_BY_ID.cinderlob);
      const cinderSim = createSimState(20261205, {
        ...cinderAdapted,
        startTide: 10,
        enableUpgrades: false,
        maxHp: cinderAdapted.maxHp * 20,
        upgradeCards: ALL_IMPLEMENTED_UPGRADE_CARDS,
      });
      const gsCards = ['chassis-gearshift-surge'];
      expect(applyUpgradeCard(cinderSim, 'chassis-gearshift-surge', ALL_IMPLEMENTED_UPGRADE_CARDS)).toBe(true);
      const cTarget = spawnAsherFromSpec(cinderSim, makeDataAsherSpec('slag-carapace', 10), TURRET_X, [], 360);
      cTarget.hp = 5_000_000;
      cTarget.maxHp = 5_000_000;
      cTarget.speed = 0;
      cTarget.vy = 0;
      cTarget.kbResist = 1;
      const cCtrl = bot.createControllerState();
      const cSnap = () => [
        makeAsher({ id: cTarget.id, kind: cTarget.kind, simX: cTarget.x, simY: cTarget.y, hp: cTarget.hp, maxHp: cTarget.maxHp }),
      ];

      // Tick 0: observe Tier 1
      cinderSim.turret.heat = 60;
      bot.decideThrottleAction(
        'tactical',
        'cinderlob',
        {
          tick: cinderSim.tick,
          tide: cinderSim.tide,
          hitstopMs: 0,
          hp: cinderSim.hp,
          maxHp: cinderSim.maxHp,
          hasEngageable: true,
          ashers: cSnap(),
          turret: {
            heat: cinderSim.turret.heat,
            maxHeat: cinderSim.turret.spec.maxHeat,
            overheated: cinderSim.turret.overheated,
            throttleTier: cinderSim.turret.throttleTier,
            inRedlineZone: cinderSim.turret.inRedlineZone,
          },
        },
        cCtrl,
        gsCards,
      );
      // Shift T1 -> T0 without firing
      stepSim(cinderSim, { aimX: TURRET_X, aimY: 360, holdFire: false, throttleTier: 0 });
      bot.decideThrottleAction(
        'tactical',
        'cinderlob',
        {
          tick: cinderSim.tick,
          tide: cinderSim.tide,
          hitstopMs: 0,
          hp: cinderSim.hp,
          maxHp: cinderSim.maxHp,
          hasEngageable: true,
          ashers: cSnap(),
          turret: {
            heat: cinderSim.turret.heat,
            maxHeat: cinderSim.turret.spec.maxHeat,
            overheated: cinderSim.turret.overheated,
            throttleTier: cinderSim.turret.throttleTier,
            inRedlineZone: cinderSim.turret.inRedlineZone,
          },
        },
        cCtrl,
        gsCards,
      );
      expect(cinderSim.expansionMods?.gearshiftSurgeActive).toBe(true);
      expect(cCtrl.gearshiftSurgeOriginTier).toBe(1);
      expect(cCtrl.gearshiftSurgeShotsUsed).toBe(0);

      // Pause firing for 50 ticks (past 48t span, still inside 180t minShots=1 window)
      for (let i = 0; i < 50; i += 1) {
        cTarget.y = 360;
        cTarget.hp = 5_000_000;
        stepSim(cinderSim, { aimX: TURRET_X, aimY: 360, holdFire: false, throttleTier: 0 });
        bot.decideThrottleAction(
          'tactical',
          'cinderlob',
          {
            tick: cinderSim.tick,
            tide: cinderSim.tide,
            hitstopMs: 0,
            hp: cinderSim.hp,
            maxHp: cinderSim.maxHp,
            hasEngageable: true,
            ashers: cSnap(),
            turret: {
              heat: cinderSim.turret.heat,
              maxHeat: cinderSim.turret.spec.maxHeat,
              overheated: cinderSim.turret.overheated,
              throttleTier: cinderSim.turret.throttleTier,
              inRedlineZone: cinderSim.turret.inRedlineZone,
            },
          },
          cCtrl,
          gsCards,
        );
      }
      expect(cinderSim.tick).toBeGreaterThan(cCtrl.gearshiftSurgeEndTick);
      expect(cinderSim.expansionMods?.gearshiftSurgeActive).toBe(true);
      expect(cinderSim.expansionMods?.gearshiftSurgeShotsUsed).toBe(0);

      // Tick +51: fire Shot #1 in Tier 0 (sim applies 0.65x minShots=1 surge heat)
      cCtrl.lastHoldFire = false;
      const beforeShots = cinderSim.turret.shotsFired;
      stepSim(cinderSim, { aimX: TURRET_X, aimY: 360, holdFire: true, throttleTier: 0 });
      expect(cinderSim.turret.shotsFired).toBe(beforeShots + 1);
      bot.decideThrottleAction(
        'tactical',
        'cinderlob',
        {
          tick: cinderSim.tick,
          tide: cinderSim.tide,
          hitstopMs: 0,
          hp: cinderSim.hp,
          maxHp: cinderSim.maxHp,
          hasEngageable: true,
          ashers: cSnap(),
          turret: {
            heat: cinderSim.turret.heat,
            maxHeat: cinderSim.turret.spec.maxHeat,
            overheated: cinderSim.turret.overheated,
            throttleTier: cinderSim.turret.throttleTier,
            inRedlineZone: cinderSim.turret.inRedlineZone,
          },
        },
        cCtrl,
        gsCards,
      );
      expect(cCtrl.gearshiftSurgeShotsUsed, 'cinderlob Shot #1 at tick +51 must be detected').toBeGreaterThanOrEqual(1);
      expect(cCtrl.gearshiftSurgeOriginTier, 'originTier must clear immediately after Shot #1 (no 80t T0 lock)').toBe(-1);

      // (b) ashrain + #21 + 3x cooling-fins T0->T1 upshift Shot #1 must be detected (not dropped by >0.02 gate)
      const rainAdapted = turretDefToCreateSimOptions(TURRET_BY_ID.ashrain);
      const rainSim = createSimState(20261205, {
        ...rainAdapted,
        startTide: 10,
        enableUpgrades: false,
        maxHp: rainAdapted.maxHp * 20,
        upgradeCards: ALL_IMPLEMENTED_UPGRADE_CARDS,
      });
      expect(applyUpgradeCard(rainSim, 'chassis-gearshift-surge', ALL_IMPLEMENTED_UPGRADE_CARDS)).toBe(true);
      for (let i = 0; i < 3; i += 1) {
        expect(applyFieldTuning(rainSim, 'tuning-cooling-fins')).toBe(true);
      }
      const rainCards = [
        'chassis-gearshift-surge',
        'tuning-cooling-fins',
        'tuning-cooling-fins',
        'tuning-cooling-fins',
      ];
      const rTarget = spawnAsherFromSpec(rainSim, makeDataAsherSpec('slag-carapace', 10), TURRET_X, [], 360);
      rTarget.hp = 5_000_000;
      rTarget.maxHp = 5_000_000;
      rTarget.speed = 0;
      rTarget.vy = 0;
      rTarget.kbResist = 1;
      const rCtrl = bot.createControllerState();
      const rSnap = () => [
        makeAsher({ id: rTarget.id, kind: rTarget.kind, simX: rTarget.x, simY: rTarget.y, hp: rTarget.hp, maxHp: rTarget.maxHp }),
      ];

      // Start cleanly in Tier 0 with ready reload & warm barrel so passive cooling happens on the upshift tick
      rainSim.turret.throttleTier = 0;
      rainSim.turret.heat = 40;
      rainSim.turret.fireCooldown = 0;
      bot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          tick: rainSim.tick,
          tide: rainSim.tide,
          hitstopMs: 0,
          hp: rainSim.hp,
          maxHp: rainSim.maxHp,
          hasEngageable: true,
          ashers: rSnap(),
          turret: {
            heat: rainSim.turret.heat,
            maxHeat: rainSim.turret.spec.maxHeat,
            overheated: rainSim.turret.overheated,
            throttleTier: rainSim.turret.throttleTier,
            inRedlineZone: rainSim.turret.inRedlineZone,
          },
        },
        rCtrl,
        rainCards,
      );
      rCtrl.lastHoldFire = false;
      const rainShotsBefore = rainSim.turret.shotsFired;
      // Upshift T0->T1 and fire surged Shot #1 on the same tick
      stepSim(rainSim, { aimX: TURRET_X, aimY: 360, holdFire: true, throttleTier: 1 });
      expect(rainSim.turret.shotsFired).toBe(rainShotsBefore + 1);
      bot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          tick: rainSim.tick,
          tide: rainSim.tide,
          hitstopMs: 0,
          hp: rainSim.hp,
          maxHp: rainSim.maxHp,
          hasEngageable: true,
          ashers: rSnap(),
          turret: {
            heat: rainSim.turret.heat,
            maxHeat: rainSim.turret.spec.maxHeat,
            overheated: rainSim.turret.overheated,
            throttleTier: rainSim.turret.throttleTier,
            inRedlineZone: rainSim.turret.inRedlineZone,
          },
        },
        rCtrl,
        rainCards,
      );
      expect(
        rCtrl.gearshiftSurgeShotsUsed,
        'ashrain + #21 + 3x cooling-fins T0->T1 upshift Shot #1 must be detected',
      ).toBeGreaterThanOrEqual(1);
      expect(rCtrl.gearshiftSurgeOriginTier).toBe(-1);

      // Part C: Genuinely masked Shot #1 (concurrent +9 scorch-hexer heat hit on the exact shot tick
      // pushes heatDelta above maxBarrelDelta inside [0, 48t]) must NOT lock activeGearshiftMult at 0.65x
      // past T0+48 -> self-heals on subsequent 1.0x shots and stays at 0 overheats on cinderlob + #21 + #02!
      const maskAdapted = turretDefToCreateSimOptions(TURRET_BY_ID.cinderlob);
      const maskSim = createSimState(20261205, {
        ...maskAdapted,
        enableUpgrades: false,
        maxHp: maskAdapted.maxHp * 20,
        upgradeCards: ALL_IMPLEMENTED_UPGRADE_CARDS,
      });
      maskSim.tide = 10;
      const maskCards = ['chassis-gearshift-surge', 'chassis-kill-vent'];
      for (const cid of maskCards) {
        expect(applyUpgradeCard(maskSim, cid, ALL_IMPLEMENTED_UPGRADE_CARDS)).toBe(true);
      }
      const maskTarget = spawnAsherFromSpec(maskSim, makeDataAsherSpec('slag-carapace', 10), TURRET_X, [], 420);
      maskTarget.hp = 5_000_000;
      maskTarget.maxHp = 5_000_000;
      maskTarget.speed = 0;
      maskTarget.vy = 0;
      maskTarget.kbResist = 1;
      const maskCtrl = bot.createControllerState();
      maskSim.turret.throttleTier = 0;
      maskSim.turret.heat = 78;
      maskSim.turret.fireCooldown = 35 / 60;
      const mSnap = () => [
        makeAsher({
          id: maskTarget.id,
          kind: maskTarget.kind,
          simX: maskTarget.x,
          simY: maskTarget.y,
          hp: maskTarget.hp,
          maxHp: maskTarget.maxHp,
          radius: maskTarget.radius,
        }),
      ];
      // Prime observation at Tier 0, then trigger T0->T1 surge while fireCooldown > 0 (0 shots fired yet)
      bot.decideThrottleAction(
        'tactical',
        'cinderlob',
        {
          tick: maskSim.tick,
          tide: maskSim.tide,
          hitstopMs: 0,
          hp: maskSim.hp,
          maxHp: maskSim.maxHp,
          hasEngageable: true,
          ashers: mSnap(),
          turret: {
            heat: maskSim.turret.heat,
            maxHeat: maskSim.turret.spec.maxHeat,
            overheated: maskSim.turret.overheated,
            throttleTier: maskSim.turret.throttleTier,
            inRedlineZone: maskSim.turret.inRedlineZone,
          },
        },
        maskCtrl,
        maskCards,
      );
      stepSim(maskSim, { aimX: TURRET_X, aimY: 420, holdFire: true, throttleTier: 1 });
      const surgeStartTick = maskSim.tick;
      bot.decideThrottleAction(
        'tactical',
        'cinderlob',
        {
          tick: maskSim.tick,
          tide: maskSim.tide,
          hitstopMs: 0,
          hp: maskSim.hp,
          maxHp: maskSim.maxHp,
          hasEngageable: true,
          ashers: mSnap(),
          turret: {
            heat: maskSim.turret.heat,
            maxHeat: maskSim.turret.spec.maxHeat,
            overheated: maskSim.turret.overheated,
            throttleTier: maskSim.turret.throttleTier,
            inRedlineZone: maskSim.turret.inRedlineZone,
          },
        },
        maskCtrl,
        maskCards,
      );
      expect(maskCtrl.gearshiftSurgeShotsUsed).toBe(0);
      expect(maskSim.expansionMods?.gearshiftSurgeActive).toBe(true);

      let masked = false;
      let botShotsAfterMask: number | null = null;
      let simShotsAfterMask: number | null = null;
      let botShotsAfterHeal = 0;
      let maskOverheats = 0;
      let maskPending: 'up' | 'down' | 'none' = 'none';
      for (let t = 0; t < 240; t += 1) {
        maskTarget.y = 420;
        maskTarget.hp = 5_000_000;
        const prevShots = maskSim.turret.shotsFired;
        const tierToApply = (
          maskPending === 'up'
            ? Math.min(3, maskSim.turret.throttleTier + 1)
            : maskPending === 'down'
              ? Math.max(0, maskSim.turret.throttleTier - 1)
              : maskSim.turret.throttleTier
        ) as 0 | 1 | 2 | 3;
        const wasOh = maskSim.turret.overheated;
        stepSim(maskSim, { aimX: TURRET_X, aimY: 420, holdFire: !maskCtrl.lastHoldFire, throttleTier: tierToApply });
        if (!masked && maskSim.turret.shotsFired > prevShots) {
          // Concurrent +9 scorch-hexer heat hit on exact Shot #1 tick masks detectedBarrelShot (> maxBarrelDelta)
          maskSim.turret.heat = Math.min(maskSim.turret.spec.maxHeat - 1, maskSim.turret.heat + 9);
          masked = true;
          simShotsAfterMask = maskSim.expansionMods?.gearshiftSurgeShotsUsed ?? 0;
        }
        if (!wasOh && maskSim.turret.overheated) maskOverheats += 1;
        const dec = bot.decideThrottleAction(
          'tactical',
          'cinderlob',
          {
            tick: maskSim.tick,
            tide: maskSim.tide,
            hitstopMs: 0,
            hp: maskSim.hp,
            maxHp: maskSim.maxHp,
            hasEngageable: true,
            ashers: mSnap(),
            turret: {
              heat: maskSim.turret.heat,
              maxHeat: maskSim.turret.spec.maxHeat,
              overheated: maskSim.turret.overheated,
              throttleTier: maskSim.turret.throttleTier,
              inRedlineZone: maskSim.turret.inRedlineZone,
            },
          },
          maskCtrl,
          maskCards,
        );
        if (masked && botShotsAfterMask === null) {
          botShotsAfterMask = maskCtrl.gearshiftSurgeShotsUsed;
        }
        if (maskSim.tick > surgeStartTick + 48 && maskCtrl.gearshiftSurgeShotsUsed > botShotsAfterHeal) {
          botShotsAfterHeal = maskCtrl.gearshiftSurgeShotsUsed;
        }
        maskPending = dec.action;
      }
      expect(masked, 'Shot #1 must fire and be masked by concurrent +9 external heat').toBe(true);
      expect(simShotsAfterMask, 'sim must have consumed Shot #1 during surge').toBeGreaterThanOrEqual(1);
      expect(botShotsAfterMask, 'controller must genuinely miss the masked Shot #1 (non-vacuous)').toBe(0);
      expect(
        botShotsAfterHeal,
        'controller must self-heal past T0+48 on subsequent 1.0x shots (not self-locked at 0.65x)',
      ).toBeGreaterThanOrEqual(1);
      expect(
        maskOverheats,
        'masked #21 Shot #1 on cinderlob + #02 must NOT lock 0.65x activeGearshiftMult and overheat past T0+48',
      ).toBe(0);
    });

    it('[R46-3] prevents mawbore + #21 phantom 1.30x stale-tier accumulation during aimHoldFire pauses', () => {
      const bot = createBotPolicyRuntime(readLiveBotCardConstants());
      const cards = ['chassis-gearshift-surge'];
      const ctrl = bot.createControllerState();
      ctrl.gearshiftTide = 10;
      ctrl.gearshiftSameTierFireTicks = 80;
      ctrl.gearshiftStaleStartTick = 10;
      ctrl.lastSeenTick = 90;
      ctrl.lastObservedTier = 1;
      ctrl.lastHeatRatio = 0.65;

      let lastDec = bot.decideThrottleAction(
        'tactical',
        'mawbore',
        {
          tick: 91,
          tide: 10,
          hitstopMs: 0,
          hp: 138,
          maxHp: 138,
          hasEngageable: true,
          aimHoldFire: true,
          ashers: [makeAsher({ id: 4630, kind: 'slag-carapace', simX: TURRET_X, simY: 160 })],
          turret: { heat: 65, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: false },
        },
        ctrl,
        cards,
      );
      for (let t = 92; t <= 390; t += 1) {
        lastDec = bot.decideThrottleAction(
          'tactical',
          'mawbore',
          {
            tick: t,
            tide: 10,
            hitstopMs: 0,
            hp: 138,
            maxHp: 138,
            hasEngageable: true,
            aimHoldFire: true,
            ashers: [makeAsher({ id: 4630, kind: 'slag-carapace', simX: TURRET_X, simY: 160 })],
            turret: { heat: 65, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: false },
          },
          ctrl,
          cards,
        );
      }
      expect(ctrl.gearshiftSameTierFireTicks, '300 ticks of aimHoldFire must decay stale ticks to 0').toBe(0);

      // Compare safeCeiling against a genuinely stale controller (1.30x) and a clean non-stale controller (1.0x)
      const freshCtrl = bot.createControllerState();
      const freshDec = bot.decideThrottleAction(
        'tactical',
        'mawbore',
        {
          tick: 390,
          tide: 10,
          hitstopMs: 0,
          hp: 138,
          maxHp: 138,
          hasEngageable: true,
          ashers: [makeAsher({ id: 4630, kind: 'slag-carapace', simX: TURRET_X, simY: 160 })],
          turret: { heat: 65, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: false },
        },
        freshCtrl,
        cards,
      );
      const staleCtrl = bot.createControllerState();
      staleCtrl.gearshiftTide = 10;
      staleCtrl.gearshiftSameTierFireTicks = 140;
      staleCtrl.lastSeenTick = 389;
      staleCtrl.lastObservedTier = 1;
      staleCtrl.lastHeatRatio = 0.65;
      const staleDec = bot.decideThrottleAction(
        'tactical',
        'mawbore',
        {
          tick: 390,
          tide: 10,
          hitstopMs: 0,
          hp: 138,
          maxHp: 138,
          hasEngageable: true,
          ashers: [makeAsher({ id: 4630, kind: 'slag-carapace', simX: TURRET_X, simY: 160 })],
          turret: { heat: 65, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: false },
        },
        staleCtrl,
        cards,
      );
      expect(lastDec.safeCeiling).toBeCloseTo(freshDec.safeCeiling, 6);
      expect(lastDec.safeCeiling, 'non-stale aimHoldFire safeCeiling must stay strictly above 1.30x stale ceiling').toBeGreaterThan(
        staleDec.safeCeiling + 0.02,
      );
    });

    it('[R46-4] prevents tidereel T15 Breachfang P2 heat_flare + 2x flare-skitter at simY=500 overheat under #02 + #22 + #16 + 3x cooling-fins', () => {
      const bot = createBotPolicyRuntime(readLiveBotCardConstants());
      const cards = [
        'chassis-kill-vent',
        'survival-ablative-plates',
        'chassis-redline-governor',
        'survival-emergency-purge-shield',
        'tuning-cooling-fins',
        'tuning-cooling-fins',
        'tuning-cooling-fins',
      ];
      const coolingFinsEff = FIELD_TUNINGS.find((t) => t.id === 'tuning-cooling-fins')?.effect;
      const heatCapPerStack =
        coolingFinsEff?.kind === 'cooling_capacity' ? coolingFinsEff.heatCapacityBonus : 2;
      const maxHeat = 100 + 3 * heatCapPerStack;
      const breachfangFlare = makeAsher({
        id: 4640,
        kind: 'tidebringer-breachfang',
        name: '执潮者 · 蚀壁',
        isBoss: true,
        formIndex: 2,
        simX: TURRET_X,
        simY: 360,
        radius: 49,
        hp: 4000,
        maxHp: 4000,
        telegraphKind: 'heat_flare',
      });
      const skitterA = makeAsher({ id: 4641, kind: 'flare-skitter', simX: 200, simY: 650, radius: 10, hp: 200, maxHp: 200 });
      const skitterB = makeAsher({ id: 4642, kind: 'flare-skitter', simX: 340, simY: 650, radius: 10, hp: 200, maxHp: 200 });

      const baseDec = bot.decideThrottleAction(
        'tactical',
        'tidereel',
        {
          tick: 400,
          tide: 15,
          hitstopMs: 0,
          hp: 120,
          maxHp: 120,
          hasEngageable: true,
          ashers: [makeAsher({ id: 4643, kind: 'slag-carapace', simX: TURRET_X, simY: 360 })],
          turret: { heat: 60, maxHeat, overheated: false, throttleTier: 1, inRedlineZone: false },
        },
        bot.createControllerState(),
        cards,
      );
      const threatDec = bot.decideThrottleAction(
        'tactical',
        'tidereel',
        {
          tick: 400,
          tide: 15,
          hitstopMs: 0,
          hp: 120,
          maxHp: 120,
          hasEngageable: true,
          ashers: [breachfangFlare, skitterA, skitterB],
          turret: { heat: 60, maxHeat, overheated: false, throttleTier: 1, inRedlineZone: false },
        },
        bot.createControllerState(),
        cards,
      );
      expect(
        baseDec.safeCeiling - threatDec.safeCeiling,
        'Breachfang P2 heat_flare (0.18) + 2x imminent near-wall flare-skitter@650 (0.204) must reserve >= 0.38 (> old 0.36 cap)',
      ).toBeGreaterThanOrEqual(0.38);

      // Real 60Hz stepSim trial: tidereel with #02+#13+#22+#16+3x cooling-fins starting at heat=82/112
      // faces Breachfang P2 54t heat_flare (+16) + 2x advancing flare-skitter from simY=500 (+10 each on breach)
      const adapted = turretDefToCreateSimOptions(TURRET_BY_ID.tidereel);
      const sim = createSimState(20261205, {
        ...adapted,
        startTide: 15,
        enableUpgrades: false,
        maxHp: adapted.maxHp * 20,
        upgradeCards: ALL_IMPLEMENTED_UPGRADE_CARDS,
      });
      for (const cid of [
        'chassis-kill-vent',
        'survival-ablative-plates',
        'chassis-redline-governor',
        'survival-emergency-purge-shield',
      ]) {
        expect(applyUpgradeCard(sim, cid, ALL_IMPLEMENTED_UPGRADE_CARDS)).toBe(true);
      }
      for (let i = 0; i < 3; i += 1) {
        expect(applyFieldTuning(sim, 'tuning-cooling-fins')).toBe(true);
      }
      expect(sim.turret.spec.maxHeat).toBe(maxHeat);

      // Spawn pinned boss anchor (so turret has engageable target while skitters advance) + 2 hardy skitters at y=500
      const bossTarget = spawnAsherFromSpec(sim, makeDataAsherSpec('slag-carapace', 15), TURRET_X, [], 360);
      bossTarget.hp = 5_000_000;
      bossTarget.maxHp = 5_000_000;
      bossTarget.speed = 0;
      bossTarget.vy = 0;
      bossTarget.kbResist = 1;
      const sk1 = spawnAsherFromSpec(sim, makeDataAsherSpec('flare-skitter', 15), 140, [], 500);
      const sk2 = spawnAsherFromSpec(sim, makeDataAsherSpec('flare-skitter', 15), 400, [], 500);
      // High HP simulates live Chrome worst case where both flank skitters reach defense line during flare window
      sk1.hp = 5000;
      sk1.maxHp = 5000;
      sk1.kbResist = 1;
      sk2.hp = 5000;
      sk2.maxHp = 5000;
      sk2.kbResist = 1;

      // Simulate Aegis ablative plate on recharge cooldown so BOTH flare-skitters inject unblocked +10 heat
      sim.cardMods.aegisReady = false;
      sim.cardMods.aegisCooldownTicks = 600;
      sim.turret.heat = 82;
      sim.turret.throttleTier = 1;
      const ctrl = bot.createControllerState();
      let overheats = 0;
      let skitterHits = 0;
      let pendingAction: 'up' | 'down' | 'none' = 'none';
      for (let t = 0; t < 300; t += 1) {
        bossTarget.y = 360;
        bossTarget.hp = 5_000_000;
        // Breachfang P2 54t heat_flare telegraph for ticks 139..192 inclusive (matching tidebringer.ts where the
        // 54th telegraph tick is the trigger tick), landing +16 heat on tick 192 concurrently with both
        // 35U R2 red-zone-sprinting flare-skitters breaching (+10 each = +36 total concurrent heat)
        const flareTelegraph = t >= 139 && t <= 192;
        const ashers = sim.ashers
          .filter((a) => a.hp > 0)
          .map((a) =>
            makeAsher({
              id: a.id,
              kind: a.id === bossTarget.id ? 'tidebringer-breachfang' : a.kind,
              name: a.id === bossTarget.id ? '执潮者 · 蚀壁' : a.name,
              isBoss: a.id === bossTarget.id,
              formIndex: a.id === bossTarget.id ? 2 : 0,
              simX: a.x,
              simY: a.y,
              hp: a.hp,
              maxHp: a.maxHp,
              radius: a.radius,
              telegraphKind: a.id === bossTarget.id && flareTelegraph ? 'heat_flare' : null,
            }),
          );
        const dec = bot.decideThrottleAction(
          'tactical',
          'tidereel',
          {
            tick: sim.tick,
            tide: sim.tide,
            hitstopMs: 0,
            hp: sim.hp,
            maxHp: sim.maxHp,
            hasEngageable: true,
            ashers,
            turret: {
              heat: sim.turret.heat,
              maxHeat: sim.turret.spec.maxHeat,
              overheated: sim.turret.overheated,
              throttleTier: sim.turret.throttleTier,
              inRedlineZone: sim.turret.inRedlineZone,
            },
          },
          ctrl,
          cards,
        );
        const tierToApply = (
          pendingAction === 'up'
            ? Math.min(3, sim.turret.throttleTier + 1)
            : pendingAction === 'down'
              ? Math.max(0, sim.turret.throttleTier - 1)
              : sim.turret.throttleTier
        ) as 0 | 1 | 2 | 3;
        pendingAction = dec.action;

        const wasOh = sim.turret.overheated;
        const evs = stepSim(sim, {
          aimX: TURRET_X,
          aimY: 360,
          holdFire: !dec.holdFire,
          throttleTier: tierToApply,
        });
        for (const ev of evs) {
          if (ev.type === 'turret_hit' && ev.blockedByAegis !== true) skitterHits += 1;
        }
        // Apply exact Breachfang P2 +16 heat_flare on tick 192 coinciding with 35U R2 skitter breaches
        if (t === 192 && !sim.turret.overheated) {
          sim.turret.heat = Math.min(sim.turret.spec.maxHeat, sim.turret.heat + 16);
          if (sim.turret.heat >= sim.turret.spec.maxHeat * 0.9) {
            sim.turret.overheated = true;
          }
        }
        if (!wasOh && sim.turret.overheated) overheats += 1;
      }
      expect(skitterHits, 'both flare-skitters must genuinely breach unblocked and inject +10 heat each (non-vacuous)').toBe(2);
      expect(overheats, 'tidereel T15 concurrent Breachfang P2 +16 flare + 2x unblocked flare-skitter@500 (+36 total) must stay 0 overheats').toBe(0);
    });

    it('[R46-5 / R47-D] aligns #07 chassis-cold-bore-chamber dynamically to live hotThreshold SSOT (54%/55%), firing below emergency ceiling during wall-breach emergency (simY=720)', () => {
      const liveColdBore = UPGRADE_CARDS.find((c) => c.id === 'chassis-cold-bore-chamber')?.ruleHook.effects.find(
        (e) => e.kind === 'cold_bore_burst',
      );
      expect(liveColdBore?.kind).toBe('cold_bore_burst');
      const liveHotThreshold =
        liveColdBore?.kind === 'cold_bore_burst' ? liveColdBore.hotThreshold : 54;
      // coldBoreEmergencyCeiling = liveHotThreshold / 100 - 0.015 (e.g. 52.5% at 54%, 53.5% at 55%)
      const breachFireHeat = liveHotThreshold - 3;
      const breachHoldHeat = liveHotThreshold - 1;
      const bot = createBotPolicyRuntime(readLiveBotCardConstants());
      const breachAsher = [makeAsher({ id: 4650, kind: 'ash-dragger', simX: TURRET_X, simY: 720 })];
      const safeAsher = [makeAsher({ id: 4651, kind: 'ash-dragger', simX: TURRET_X, simY: 400 })];

      // Below emergency ceiling (liveHotThreshold - 3 < liveHotThreshold - 1.5) during wall breach at simY = 720, MUST fire!
      const breachFireDec = bot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          tick: 200,
          tide: 8,
          hitstopMs: 0,
          hp: 116,
          maxHp: 116,
          hasEngageable: true,
          ashers: breachAsher,
          turret: { heat: breachFireHeat, maxHeat: 100, overheated: false, throttleTier: 0, inRedlineZone: false },
        },
        bot.createControllerState(),
        ['chassis-cold-bore-chamber'],
      );
      expect(
        breachFireDec.holdFire,
        `#07 cold-bore must fire at heat=${breachFireHeat} (< ${liveHotThreshold - 1.5}) during simY=720 wall-breach emergency`,
      ).toBe(false);

      // Above emergency ceiling (liveHotThreshold - 1 >= liveHotThreshold - 1.5) before live hotThreshold 0.74x cliff, MUST hold fire even during breach
      const breachHotDec = bot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          tick: 200,
          tide: 8,
          hitstopMs: 0,
          hp: 116,
          maxHp: 116,
          hasEngageable: true,
          ashers: breachAsher,
          turret: { heat: breachHoldHeat, maxHeat: 100, overheated: false, throttleTier: 0, inRedlineZone: false },
        },
        bot.createControllerState(),
        ['chassis-cold-bore-chamber'],
      );
      expect(
        breachHotDec.holdFire,
        `#07 cold-bore must hold fire at heat=${breachHoldHeat} (>= ${liveHotThreshold - 1.5}) before ${liveHotThreshold}% hot cliff`,
      ).toBe(true);

      // Without breach emergency (simY = 400 < 680), MUST still hold fire at breachFireHeat to cool back <= 25%
      const nonBreachDec = bot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          tick: 200,
          tide: 8,
          hitstopMs: 0,
          hp: 116,
          maxHp: 116,
          hasEngageable: true,
          ashers: safeAsher,
          turret: { heat: breachFireHeat, maxHeat: 100, overheated: false, throttleTier: 0, inRedlineZone: false },
        },
        bot.createControllerState(),
        ['chassis-cold-bore-chamber'],
      );
      expect(nonBreachDec.holdFire).toBe(true);

      // Verify COLD_BORE_CONSTANTS match live UPGRADE_CARDS SSOT and custom overrides take effect
      if (liveColdBore?.kind === 'cold_bore_burst') {
        expect(bot.COLD_BORE_CONSTANTS.coldBoreColdThreshold).toBe(liveColdBore.coldThreshold);
        expect(bot.COLD_BORE_CONSTANTS.coldBoreHotThreshold).toBe(liveColdBore.hotThreshold);
        expect(bot.COLD_BORE_CONSTANTS.coldBorePassiveCoolMult).toBeCloseTo(liveColdBore.passiveCoolMultiplier, 6);
      }
      const customColdBot = createBotPolicyRuntime({
        ...readLiveBotCardConstants(),
        coldBoreColdThreshold: 25,
        coldBoreHotThreshold: 60,
        coldBorePassiveCoolMult: 0.85,
      });
      expect(customColdBot.COLD_BORE_CONSTANTS.coldBoreHotThreshold).toBe(60);
      expect(
        customColdBot.decideThrottleAction(
          'tactical',
          'ashrain',
          {
            tick: 200,
            tide: 8,
            hitstopMs: 0,
            hp: 116,
            maxHp: 116,
            hasEngageable: true,
            ashers: breachAsher,
            turret: { heat: 57, maxHeat: 100, overheated: false, throttleTier: 0, inRedlineZone: false },
          },
          customColdBot.createControllerState(),
          ['chassis-cold-bore-chamber'],
        ).holdFire,
        'custom coldBoreHotThreshold=60 must allow breach firing at heatRatio=0.57 (< 0.585)',
      ).toBe(false);
    });

    it('[R46-6] enforces scoreUpgradeChoice exclusiveGroup/conflictsWithCardIds=5, symmetric #30<->#02/#03 guards on ashlance, and calibrated #35 overkill-concussion', () => {
      const bot = createBotPolicyRuntime(readLiveBotCardConstants());
      const ctx = { hp: 120, maxHp: 120, tide: 10, appliedCardIds: [] as string[] };

      // (a) Dynamically verify EVERY canonical exclusiveGroup & conflictsWithCardIds pair returns score 5 (< 10 survival-recoil-bulwark) in BOTH directions
      let checkedPairs = 0;
      for (let i = 0; i < ALL_IMPLEMENTED_UPGRADE_CARDS.length; i += 1) {
        const a = ALL_IMPLEMENTED_UPGRADE_CARDS[i]!;
        for (let j = i + 1; j < ALL_IMPLEMENTED_UPGRADE_CARDS.length; j += 1) {
          const b = ALL_IMPLEMENTED_UPGRADE_CARDS[j]!;
          const sameGroup =
            a.draftPolicy.exclusiveGroup !== undefined &&
            a.draftPolicy.exclusiveGroup === b.draftPolicy.exclusiveGroup;
          const aConflicts =
            'conflictsWithCardIds' in a.draftPolicy &&
            Array.isArray(a.draftPolicy.conflictsWithCardIds) &&
            a.draftPolicy.conflictsWithCardIds.includes(b.id);
          const bConflicts =
            'conflictsWithCardIds' in b.draftPolicy &&
            Array.isArray(b.draftPolicy.conflictsWithCardIds) &&
            b.draftPolicy.conflictsWithCardIds.includes(a.id);
          if (!sameGroup && !aConflicts && !bConflicts) {
            continue;
          }
          checkedPairs += 1;
          // Pick a turret not excluded from either card when possible (fallback ashlance)
          const excludedA = a.draftPolicy.excludedTurrets ?? [];
          const excludedB = b.draftPolicy.excludedTurrets ?? [];
          const eligibleTurret =
            (['ashlance', 'ridgebreaker', 'ashrain', 'tidereel', 'mawbore', 'cinderlob'] as const).find(
              (tid) => !excludedA.includes(tid) && !excludedB.includes(tid),
            ) ?? 'ashlance';
          expect(
            bot.selectUpgradeChoiceIndex(
              'tactical',
              eligibleTurret,
              [
                { id: b.id, name: b.name, kind: 'rule_card' },
                { id: 'survival-recoil-bulwark', name: '静默自修', kind: 'rule_card' },
              ],
              { ...ctx, appliedCardIds: [a.id] },
            ),
            `owning ${a.id} must score mutually-exclusive ${b.id} at 5 (< 10 recoil-bulwark) on ${eligibleTurret}`,
          ).toBe(1);
          expect(
            bot.selectUpgradeChoiceIndex(
              'tactical',
              eligibleTurret,
              [
                { id: a.id, name: a.name, kind: 'rule_card' },
                { id: 'survival-recoil-bulwark', name: '静默自修', kind: 'rule_card' },
              ],
              { ...ctx, appliedCardIds: [b.id] },
            ),
            `owning ${b.id} must score mutually-exclusive ${a.id} at 5 (< 10 recoil-bulwark) on ${eligibleTurret}`,
          ).toBe(1);
        }
      }
      // At least 6 pairs: corridor_geometry (1) + overheat_stance (3) + barrier_engine (1) + conflictsWithCardIds (1)
      expect(checkedPairs).toBeGreaterThanOrEqual(6);

      // (b) Strict symmetry of #30 vacuum-slipstream <-> #02 kill-vent and #30 <-> #03 redline-adrenaline on ashlance
      expect(
        bot.selectUpgradeChoiceIndex(
          'tactical',
          'ashlance',
          [
            { id: 'chassis-kill-vent', name: '杀烬急冷', kind: 'rule_card' },
            { id: 'tide-blood-surge', name: '催潮赌注', kind: 'rule_card' },
          ],
          { ...ctx, appliedCardIds: ['ballistics-vacuum-slipstream'] },
        ),
        'ashlance owning ONLY #30 must symmetrically reject #02 kill-vent vs tide-blood-surge (40)',
      ).toBe(1);
      expect(
        bot.selectUpgradeChoiceIndex(
          'tactical',
          'ashlance',
          [
            { id: 'ballistics-vacuum-slipstream', name: '穿幕真空槽', kind: 'rule_card' },
            { id: 'tide-blood-surge', name: '催潮赌注', kind: 'rule_card' },
          ],
          { ...ctx, appliedCardIds: ['chassis-kill-vent'] },
        ),
        'ashlance owning #02 kill-vent must reject #30 vacuum-slipstream vs tide-blood-surge (40)',
      ).toBe(1);
      expect(
        bot.selectUpgradeChoiceIndex(
          'tactical',
          'ashlance',
          [
            { id: 'survival-redline-adrenaline', name: '濒死狂振', kind: 'rule_card' },
            { id: 'tide-glass-bounty', name: '薄壳死斗', kind: 'rule_card' },
          ],
          { ...ctx, appliedCardIds: ['ballistics-vacuum-slipstream'] },
        ),
        'ashlance owning #30 must symmetrically penalize #03 redline-adrenaline below tide-glass-bounty (32)',
      ).toBe(1);
      expect(
        bot.selectUpgradeChoiceIndex(
          'tactical',
          'ashlance',
          [
            { id: 'ballistics-vacuum-slipstream', name: '穿幕真空槽', kind: 'rule_card' },
            { id: 'tide-blood-surge', name: '催潮赌注', kind: 'rule_card' },
          ],
          { ...ctx, appliedCardIds: ['survival-redline-adrenaline'] },
        ),
        'ashlance owning #03 redline-adrenaline must reject #30 vacuum-slipstream vs tide-blood-surge (40)',
      ).toBe(1);

      // (c) Calibrated post-363a15e #35 ballistics-overkill-concussion:
      // ashlance/tidereel = 68 (< 70 survival-ablative-plates, > 64 survival-aegis-discharge)
      // ridgebreaker/mawbore = 74 (> 70 survival-ablative-plates, < 76 survival-kinetic-bulwark-slam)
      for (const tid of ['ashlance', 'tidereel'] as const) {
        expect(
          bot.selectUpgradeChoiceIndex(
            'tactical',
            tid,
            [
              { id: 'ballistics-overkill-concussion', name: '溢出震荡锥', kind: 'rule_card' },
              { id: 'survival-ablative-plates', name: '剥蚀护板', kind: 'rule_card' },
            ],
            ctx,
          ),
          `${tid} calibrated #35 (68) must rank below survival-ablative-plates (70)`,
        ).toBe(1);
        expect(
          bot.selectUpgradeChoiceIndex(
            'tactical',
            tid,
            [
              { id: 'survival-aegis-discharge', name: '蓄盾重轰', kind: 'rule_card' },
              { id: 'ballistics-overkill-concussion', name: '溢出震荡锥', kind: 'rule_card' },
            ],
            ctx,
          ),
          `${tid} calibrated #35 (68) must still outrank survival-aegis-discharge (64)`,
        ).toBe(1);
      }
      for (const tid of ['ridgebreaker', 'mawbore'] as const) {
        expect(
          bot.selectUpgradeChoiceIndex(
            'tactical',
            tid,
            [
              { id: 'survival-ablative-plates', name: '剥蚀护板', kind: 'rule_card' },
              { id: 'ballistics-overkill-concussion', name: '溢出震荡锥', kind: 'rule_card' },
            ],
            ctx,
          ),
          `${tid} calibrated #35 (74) must outrank survival-ablative-plates (70)`,
        ).toBe(1);
        expect(
          bot.selectUpgradeChoiceIndex(
            'tactical',
            tid,
            [
              { id: 'ballistics-overkill-concussion', name: '溢出震荡锥', kind: 'rule_card' },
              { id: 'survival-kinetic-bulwark-slam', name: '破罩反震壁', kind: 'rule_card' },
            ],
            ctx,
          ),
          `${tid} calibrated #35 (74) must rank below survival-kinetic-bulwark-slam (76)`,
        ).toBe(1);
      }
    });
  });

  describe('37. R47-A Dynamic SSOT Card Conflicts, #49 aegisShieldCost & #07 Cold-Bore Parity (R47-A)', () => {
    it('[R47-A] derives symmetric SSOT cardConflicts from ALL_UPGRADE_CARDS (exclusiveGroup + conflictsWithCardIds) matching readLiveBotCardConstants and DEFAULT fallback 1:1 (including #24 <-> #22)', () => {
      const fullCatalog = [...ALL_UPGRADE_CARDS, ...BATCH3A_EXPANSION_CARDS, ...BATCH3B_EXPANSION_CARDS];
      const catalogConflicts = buildCardConflictMap(fullCatalog);
      const baseCatalogConflicts = buildCardConflictMap(ALL_UPGRADE_CARDS);
      const liveConsts = readLiveBotCardConstants();
      const defaultBot = createBotPolicyRuntime();
      const liveBot = createBotPolicyRuntime(liveConsts);

      expect(liveConsts.cardConflicts).toEqual(catalogConflicts);
      expect(liveBot.CARD_CONSTANTS.cardConflicts).toEqual(catalogConflicts);
      for (const [cardId, peers] of Object.entries(baseCatalogConflicts)) {
        for (const peer of peers) {
          expect(
            liveConsts.cardConflicts[cardId],
            `live cardConflicts must preserve ALL_UPGRADE_CARDS edge ${cardId} <-> ${peer}`,
          ).toContain(peer);
        }
      }
      const defaultConflictKeys = Object.keys(defaultBot.CARD_CONSTANTS.cardConflicts);
      expect(defaultConflictKeys).toEqual([...defaultConflictKeys].sort());
      expect(defaultConflictKeys.length).toBeGreaterThanOrEqual(11);
      expect(defaultBot.CARD_CONSTANTS.cardConflicts['chassis-furnace-overpressure']).toContain(
        'chassis-redline-governor',
      );
      expect(defaultBot.CARD_CONSTANTS.cardConflicts['chassis-redline-governor']).toContain(
        'chassis-furnace-overpressure',
      );

      // Explicitly assert #24 chassis-furnace-overpressure <-> #22 chassis-redline-governor symmetry
      expect(catalogConflicts['chassis-furnace-overpressure']).toContain('chassis-redline-governor');
      expect(catalogConflicts['chassis-redline-governor']).toContain('chassis-furnace-overpressure');

      // Exhaustive symmetry, non-self-loop, and sorted-order invariants across all keys
      const keys = Object.keys(catalogConflicts);
      expect(keys).toEqual([...keys].sort());
      expect(keys.length).toBeGreaterThanOrEqual(11);
      let directedEdgeCount = 0;
      for (const a of keys) {
        const peers = catalogConflicts[a] ?? [];
        expect(peers.length, `card ${a} conflict list must be non-empty`).toBeGreaterThan(0);
        expect(peers, `card ${a} conflict list must be sorted`).toEqual([...peers].sort());
        expect(peers, `card ${a} must not conflict with itself`).not.toContain(a);
        for (const b of peers) {
          directedEdgeCount += 1;
          expect(
            catalogConflicts[b],
            `conflict edge ${a} -> ${b} must be symmetric (${b} -> ${a})`,
          ).toContain(a);
        }
      }
      // 8 unordered canonical pairs on main@af78093 (16 directed edges)
      expect(directedEdgeCount / 2).toBeGreaterThanOrEqual(8);

      // Verify both defaultBot and liveBot reject #24 <-> #22 in both directions
      const ctx = { hp: 120, maxHp: 120, tide: 10, appliedCardIds: [] as string[] };
      for (const bot of [defaultBot, liveBot] as const) {
        expect(
          bot.selectUpgradeChoiceIndex(
            'tactical',
            'ashlance',
            [
              { id: 'chassis-furnace-overpressure', name: '熔压蓄能膛', kind: 'rule_card' },
              { id: 'survival-recoil-bulwark', name: '静默自修', kind: 'rule_card' },
            ],
            { ...ctx, appliedCardIds: ['chassis-redline-governor'] },
          ),
        ).toBe(1);
        expect(
          bot.selectUpgradeChoiceIndex(
            'tactical',
            'ashlance',
            [
              { id: 'chassis-redline-governor', name: '红线稳压阀', kind: 'rule_card' },
              { id: 'survival-recoil-bulwark', name: '静默自修', kind: 'rule_card' },
            ],
            { ...ctx, appliedCardIds: ['chassis-furnace-overpressure'] },
          ),
        ).toBe(1);
      }
    });

    it('[R47-A] honors injected synthetic/future cardConflicts symmetrically (score=5) without code changes to bot-policy.ts or mutating caller objects', () => {
      // Synthetic asymmetric input frozen deeply to prove zero mutation
      const syntheticConflicts: Readonly<Record<string, readonly string[]>> = Object.freeze({
        'chassis-gearshift-surge': Object.freeze(['ballistics-arc-conductor']),
      });
      const syntheticBot = createBotPolicyRuntime({
        ...readLiveBotCardConstants(),
        cardConflicts: syntheticConflicts,
      });
      const defaultBot = createBotPolicyRuntime();
      const ctx = { hp: 120, maxHp: 120, tide: 10, appliedCardIds: [] as string[] };

      // Non-vacuous control: without the synthetic conflict, #21 (78) and #42 (84) both crush #14 recoil-bulwark (10)
      expect(
        defaultBot.selectUpgradeChoiceIndex(
          'tactical',
          'ashlance',
          [
            { id: 'ballistics-arc-conductor', name: '弧导连击', kind: 'rule_card' },
            { id: 'survival-recoil-bulwark', name: '静默自修', kind: 'rule_card' },
          ],
          { ...ctx, appliedCardIds: ['chassis-gearshift-surge'] },
        ),
        'baseline defaultBot must prefer #42 (84) over #14 (10) when owning #21',
      ).toBe(0);

      // With synthetic cardConflicts injected (asymmetric input!), BOTH directions immediately drop to score 5 (< 10)
      expect(
        syntheticBot.selectUpgradeChoiceIndex(
          'tactical',
          'ashlance',
          [
            { id: 'ballistics-arc-conductor', name: '弧导连击', kind: 'rule_card' },
            { id: 'survival-recoil-bulwark', name: '静默自修', kind: 'rule_card' },
          ],
          { ...ctx, appliedCardIds: ['chassis-gearshift-surge'] },
        ),
        'injected synthetic conflict must drop #42 to score 5 (< 10) when owning #21',
      ).toBe(1);
      expect(
        syntheticBot.selectUpgradeChoiceIndex(
          'tactical',
          'ashlance',
          [
            { id: 'chassis-gearshift-surge', name: '换档脉涌', kind: 'rule_card' },
            { id: 'survival-recoil-bulwark', name: '静默自修', kind: 'rule_card' },
          ],
          { ...ctx, appliedCardIds: ['ballistics-arc-conductor'] },
        ),
        'injected synthetic conflict must symmetrize and drop #21 to score 5 (< 10) when owning #42',
      ).toBe(1);

      // Caller object remained untouched (still asymmetric 1 key) while runtime stored canonical symmetric map
      expect(Object.keys(syntheticConflicts)).toEqual(['chassis-gearshift-surge']);
      expect(syntheticBot.CARD_CONSTANTS.cardConflicts).toEqual({
        'ballistics-arc-conductor': ['chassis-gearshift-surge'],
        'chassis-gearshift-surge': ['ballistics-arc-conductor'],
      });

      // Pure buildCardConflictMap derives both exclusiveGroup and conflictsWithCardIds on synthetic future catalogs
      const syntheticCatalog = Object.freeze([
        Object.freeze({ id: 'future-a', draftPolicy: Object.freeze({ exclusiveGroup: 'g1' }) }),
        Object.freeze({
          id: 'future-b',
          draftPolicy: Object.freeze({ exclusiveGroup: 'g1', conflictsWithCardIds: Object.freeze(['future-c']) }),
        }),
        Object.freeze({ id: 'future-c', draftPolicy: Object.freeze({}) }),
      ]);
      expect(buildCardConflictMap(syntheticCatalog)).toEqual({
        'future-a': ['future-b'],
        'future-b': ['future-a', 'future-c'],
        'future-c': ['future-b'],
      });
    });

    it('[R47-A] verifies #49 aegisShieldCost parity, #07 cold-bore 3-constant injection parity, and zero-free-variable blank-VM compilation', () => {
      const liveConsts = readLiveBotCardConstants();
      const defaultBot = createBotPolicyRuntime();
      const liveBot = createBotPolicyRuntime(liveConsts);

      // (a) #49 survival-aegis-discharge shieldCostPerTrigger SSOT parity
      const liveAegis = EXPANSION_CARD_BY_ID['survival-aegis-discharge']?.ruleHook.effects.find(
        (e) => e.kind === 'aegis_shield_discharge',
      );
      expect(liveAegis?.kind).toBe('aegis_shield_discharge');
      if (liveAegis?.kind === 'aegis_shield_discharge') {
        expect(liveAegis.shieldCostPerTrigger).toBeGreaterThan(0);
        expect(liveConsts.aegisShieldCost).toBe(liveAegis.shieldCostPerTrigger);
        expect(defaultBot.CARD_CONSTANTS.aegisShieldCost).toBeGreaterThan(0);
        expect(liveBot.CARD_CONSTANTS.aegisShieldCost).toBe(liveAegis.shieldCostPerTrigger);
      }

      // Behavioral verification: T2 shot spends live aegisShieldCost, and custom override (6 when live=4) blocks T1->T2 upshift at live budget
      const liveAegisCost = liveConsts.aegisShieldCost;
      const higherAegisCost = Math.max(6, liveAegisCost + 2);
      const spendCtrl = liveBot.createControllerState();
      spendCtrl.aegisTide = 10;
      spendCtrl.aegisBarrierBudget = 10 + liveAegisCost;
      spendCtrl.lastObservedTier = 2;
      spendCtrl.lastHeatRatio = 0.72;
      spendCtrl.lastShotTick = 80;
      spendCtrl.lastShotTier = 2;
      liveBot.decideThrottleAction(
        'tactical',
        'ashlance',
        {
          tick: 120,
          tide: 10,
          hitstopMs: 0,
          hp: 120,
          maxHp: 120,
          hasEngageable: true,
          ashers: [makeAsher({ id: 4701, kind: 'slag-carapace', simX: TURRET_X, simY: 320 })],
          turret: { heat: 82, maxHeat: 100, overheated: false, throttleTier: 2, inRedlineZone: true },
        },
        spendCtrl,
        ['survival-aegis-discharge'],
      );
      expect(
        spendCtrl.aegisBarrierBudget,
        `#49 T2 discharge must spend ${liveAegisCost} shield (${10 + liveAegisCost} -> 10)`,
      ).toBe(10);

      const legacyCostBot = createBotPolicyRuntime({ ...liveConsts, aegisShieldCost: higherAegisCost });
      const makeBudgetCtrl = (b: ReturnType<typeof createBotPolicyRuntime>) => {
        const c = b.createControllerState();
        c.aegisTide = 10;
        c.aegisForgedShots = 2;
        c.aegisBarrierBudget = liveAegisCost;
        c.lastThrottleTick = 50;
        return c;
      };
      const t1Input = {
        tick: 120,
        tide: 10,
        hitstopMs: 0,
        hp: 120,
        maxHp: 120,
        hasEngageable: true,
        ashers: [makeAsher({ id: 4702, kind: 'slag-carapace', simX: TURRET_X, simY: 320 })],
        turret: { heat: 74, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: true },
      };
      expect(
        liveBot.decideThrottleAction('tactical', 'ashlance', t1Input, makeBudgetCtrl(liveBot), ['survival-aegis-discharge']).action,
        `live aegisShieldCost=${liveAegisCost} must upshift T1->T2 at budget=${liveAegisCost}`,
      ).toBe('up');
      expect(
        legacyCostBot.decideThrottleAction('tactical', 'ashlance', t1Input, makeBudgetCtrl(legacyCostBot), ['survival-aegis-discharge']).action,
        `injected aegisShieldCost=${higherAegisCost} override must NOT upshift T1->T2 at budget=${liveAegisCost}`,
      ).not.toBe('up');

      // (b) #07 chassis-cold-bore-chamber 3 constants folded into BotCardConstants & readLiveBotCardConstants
      const liveColdBore = UPGRADE_CARDS.find((c) => c.id === 'chassis-cold-bore-chamber')?.ruleHook.effects.find(
        (e) => e.kind === 'cold_bore_burst',
      );
      expect(liveColdBore?.kind).toBe('cold_bore_burst');
      if (liveColdBore?.kind === 'cold_bore_burst') {
        expect(liveConsts.coldBoreColdThreshold).toBe(liveColdBore.coldThreshold);
        expect(liveConsts.coldBoreHotThreshold).toBe(liveColdBore.hotThreshold);
        expect(liveConsts.coldBorePassiveCoolMult).toBeCloseTo(liveColdBore.passiveCoolMultiplier, 6);
        expect(liveBot.CARD_CONSTANTS.coldBoreColdThreshold).toBe(liveColdBore.coldThreshold);
        expect(liveBot.CARD_CONSTANTS.coldBoreHotThreshold).toBe(liveColdBore.hotThreshold);
        expect(liveBot.CARD_CONSTANTS.coldBorePassiveCoolMult).toBeCloseTo(liveColdBore.passiveCoolMultiplier, 6);
        expect(liveBot.COLD_BORE_CONSTANTS.coldBoreColdThreshold).toBe(liveColdBore.coldThreshold);
        expect(liveBot.COLD_BORE_CONSTANTS.coldBoreHotThreshold).toBe(liveColdBore.hotThreshold);
        expect(liveBot.COLD_BORE_CONSTANTS.coldBorePassiveCoolMult).toBeCloseTo(liveColdBore.passiveCoolMultiplier, 6);
      }

      // (c) Blank-VM isolation proof: createBotPolicyRuntime.toString() runs with ZERO outer free variables
      const vmFactory = new Script(`(${createBotPolicyRuntime.toString()})`).runInContext(
        createContext({}),
      ) as typeof createBotPolicyRuntime;
      const vmBot = vmFactory({
        ...liveConsts,
        cardConflicts: { 'chassis-gearshift-surge': ['ballistics-arc-conductor'] },
      });
      expect(vmBot.CARD_CONSTANTS.aegisShieldCost).toBe(liveConsts.aegisShieldCost);
      expect(vmBot.CARD_CONSTANTS.coldBoreHotThreshold).toBe(liveConsts.coldBoreHotThreshold);
      expect(
        vmBot.selectUpgradeChoiceIndex(
          'tactical',
          'ashlance',
          [
            { id: 'chassis-gearshift-surge', name: '换档脉涌', kind: 'rule_card' },
            { id: 'survival-recoil-bulwark', name: '静默自修', kind: 'rule_card' },
          ],
          { hp: 120, maxHp: 120, tide: 10, appliedCardIds: ['ballistics-arc-conductor'] },
        ),
      ).toBe(1);

      // (d) Browser harness embeds live aegisShieldCost, #07 cold-bore constants, cardConflicts, and cardExcludedTurrets
      const harnessScript = buildBrowserHarnessScript({
        mode: 'normal',
        turretId: 'ashlance',
        policy: 'tactical',
        maxFrames: 120,
        warmupFrames: 0,
        ticksPerFrame: 1,
        screenshotsEnabled: false,
        metaSeed: buildPlaytestMetaStoragePayload('ashlance'),
      });
      expect(harnessScript).toContain(`"aegisShieldCost":${liveConsts.aegisShieldCost}`);
      expect(harnessScript).toContain(`"coldBoreHotThreshold":${liveConsts.coldBoreHotThreshold}`);
      expect(harnessScript).toContain('"cardConflicts":');
      expect(harnessScript).toContain('"cardExcludedTurrets":');
      expect(harnessScript).toContain(
        `"chassis-furnace-overpressure":${JSON.stringify(liveConsts.cardConflicts['chassis-furnace-overpressure'])}`,
      );
    });

    it('[R47-A] hardens normalizeCardConflicts and buildCardConflictMap against empty maps, prototype keys, self-conflicts, non-strings, and whitespace-blank entries', () => {
      // (a) Explicit empty cardConflicts: {} stays empty (does NOT fall back to DEFAULT_CARD_CONFLICTS)
      const emptyBot = createBotPolicyRuntime({ cardConflicts: {} });
      expect(emptyBot.CARD_CONSTANTS.cardConflicts).toEqual({});
      expect(Object.keys(emptyBot.CARD_CONSTANTS.cardConflicts)).toEqual([]);
      expect(
        emptyBot.selectUpgradeChoiceIndex(
          'tactical',
          'ashlance',
          [
            { id: 'chassis-redline-governor', name: '红线稳压阀', kind: 'rule_card' },
            { id: 'survival-recoil-bulwark', name: '静默自修', kind: 'rule_card' },
          ],
          { hp: 120, maxHp: 120, tide: 10, appliedCardIds: ['chassis-furnace-overpressure'] },
        ),
        'explicit empty cardConflicts must not silently retain default #24 <-> #22 conflict',
      ).toBe(0);

      // (b) Prototype keys, self-conflicts, non-string values, and whitespace-blank strings in normalizeCardConflicts
      const hostileConflicts = JSON.parse(
        JSON.stringify({
          ['__proto__']: ['card-valid-a'],
          constructor: ['card-valid-a'],
          prototype: ['card-valid-a'],
          toString: ['card-valid-a'],
          valueOf: ['card-valid-a'],
          hasOwnProperty: ['card-valid-a'],
          '': ['card-valid-a'],
          '   ': ['card-valid-a'],
          '\t': ['card-valid-a'],
          'card-self': ['card-self'],
          'card-valid-a': [
            'card-valid-a',
            '',
            '   ',
            '\t',
            123,
            null,
            true,
            '__proto__',
            'constructor',
            'prototype',
            'toString',
            'valueOf',
            'hasOwnProperty',
            'card-valid-b',
          ],
        }),
      ) as Readonly<Record<string, readonly string[]>>;
      expect(
        Object.prototype.hasOwnProperty.call(hostileConflicts, '__proto__'),
        'hostileConflicts test fixture must genuinely carry own __proto__ key (non-vacuous)',
      ).toBe(true);
      const hardenedBot = createBotPolicyRuntime({ cardConflicts: hostileConflicts });
      const normalized = hardenedBot.CARD_CONSTANTS.cardConflicts;
      expect(normalized).toEqual({
        'card-valid-a': ['card-valid-b'],
        'card-valid-b': ['card-valid-a'],
      });
      expect(typeof normalized.toString).toBe('function');
      expect(() => String(normalized)).not.toThrow();
      for (const protoKey of ['__proto__', 'constructor', 'prototype', 'toString', 'valueOf', 'hasOwnProperty'] as const) {
        expect(Object.prototype.hasOwnProperty.call(normalized, protoKey)).toBe(false);
      }

      // (c) Identical hardening in buildCardConflictMap (including whitespace-only exclusiveGroup)
      const hostileCatalog = JSON.parse(
        JSON.stringify([
          { id: '__proto__', draftPolicy: { exclusiveGroup: 'grp-proto', conflictsWithCardIds: ['card-alpha'] } },
          { id: 'constructor', draftPolicy: { exclusiveGroup: 'grp-proto', conflictsWithCardIds: ['card-alpha'] } },
          { id: 'prototype', draftPolicy: { exclusiveGroup: 'grp-proto', conflictsWithCardIds: ['card-alpha'] } },
          { id: 'toString', draftPolicy: { exclusiveGroup: 'grp-proto', conflictsWithCardIds: ['card-alpha'] } },
          { id: 'valueOf', draftPolicy: { exclusiveGroup: 'grp-proto', conflictsWithCardIds: ['card-alpha'] } },
          { id: 'hasOwnProperty', draftPolicy: { exclusiveGroup: 'grp-proto', conflictsWithCardIds: ['card-alpha'] } },
          { id: '', draftPolicy: { exclusiveGroup: 'grp-valid', conflictsWithCardIds: ['card-alpha'] } },
          { id: '   ', draftPolicy: { exclusiveGroup: 'grp-valid', conflictsWithCardIds: ['card-alpha'] } },
          { id: '\t', draftPolicy: { exclusiveGroup: 'grp-valid', conflictsWithCardIds: ['card-alpha'] } },
          { id: 'card-ws-1', draftPolicy: { exclusiveGroup: '   ' } },
          { id: 'card-ws-2', draftPolicy: { exclusiveGroup: '   ' } },
          { id: 'card-tab-1', draftPolicy: { exclusiveGroup: '\t' } },
          { id: 'card-tab-2', draftPolicy: { exclusiveGroup: '\t' } },
          { id: 'card-self', draftPolicy: { conflictsWithCardIds: ['card-self'] } },
          {
            id: 'card-alpha',
            draftPolicy: {
              exclusiveGroup: 'grp-valid',
              conflictsWithCardIds: [
                'card-alpha',
                '',
                '   ',
                '\t',
                42,
                null,
                false,
                '__proto__',
                'constructor',
                'prototype',
                'toString',
                'valueOf',
                'hasOwnProperty',
                'card-beta',
              ],
            },
          },
          { id: 'card-gamma', draftPolicy: { exclusiveGroup: 'grp-valid' } },
        ]),
      ) as Parameters<typeof buildCardConflictMap>[0];
      const builtMap = buildCardConflictMap(hostileCatalog);
      expect(builtMap).toEqual({
        'card-alpha': ['card-beta', 'card-gamma'],
        'card-beta': ['card-alpha'],
        'card-gamma': ['card-alpha'],
      });
      expect(typeof builtMap.toString).toBe('function');
      expect(() => String(builtMap)).not.toThrow();
      for (const protoKey of ['__proto__', 'constructor', 'prototype', 'toString', 'valueOf', 'hasOwnProperty'] as const) {
        expect(Object.prototype.hasOwnProperty.call(builtMap, protoKey)).toBe(false);
      }
    });
  });

  describe('38. R47-B Bot Realism, #21/#22/#8/#10 Fixes & Surge Elite Parity (R47-B1..R47-B6)', () => {
    it('[R47-B1] guards safeCeiling downshift against stripping #21 gearshift-surge origin when overheat is NOT imminent, while still downshifting on genuine imminent overheat', () => {
      const bot = createBotPolicyRuntime(readLiveBotCardConstants());
      const cards = ['chassis-gearshift-surge'] as const;

      // (a) Real stepSim proof: ashrain + #21 just upshifted T1->T2 at 79% heat (0 shots fired, originTier=1).
      // A #8 scorch-hexer crosses into cast range (simY=415, flareMargin drops safeCeiling from 0.89 -> 0.775),
      // yet firing 1 surging T2 shot (+2.62% heat) + hexer (+9%) = 90.62% << 100% (NOT imminent overheat!).
      // Bot MUST hold Tier 2 to fire the surging shot without stripping gearshiftSurgeOriginTier === 4.
      const sim = createSimState(20261206, {
        ...turretDefToCreateSimOptions(TURRET_BY_ID.ashrain),
        enableUpgrades: false,
        maxHp: 2000,
        upgradeCards: ALL_IMPLEMENTED_UPGRADE_CARDS,
      });
      sim.tide = 10;
      expect(applyUpgradeCard(sim, 'chassis-gearshift-surge', ALL_IMPLEMENTED_UPGRADE_CARDS)).toBe(true);
      const anchor = spawnAsherFromSpec(sim, makeDataAsherSpec('slag-carapace', 10), TURRET_X, [], 420);
      anchor.hp = 5_000_000;
      anchor.maxHp = 5_000_000;
      anchor.speed = 0;
      anchor.vy = 0;
      anchor.kbResist = 1;

      const ctrl = bot.createControllerState();
      // Prime tick 1 in Tier 1 at 79% heat with no hexer
      sim.turret.throttleTier = 1;
      sim.turret.heat = 79;
      sim.turret.fireCooldown = 0.2; // 12t remaining so upshift happens with 0 shots fired
      bot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          tick: sim.tick,
          tide: sim.tide,
          hitstopMs: 0,
          hp: sim.hp,
          maxHp: sim.maxHp,
          hasEngageable: true,
          ashers: [makeAsher({ id: anchor.id, kind: anchor.kind, simX: anchor.x, simY: anchor.y, hp: anchor.hp, maxHp: anchor.maxHp, radius: anchor.radius })],
          turret: {
            heat: sim.turret.heat,
            maxHeat: sim.turret.spec.maxHeat,
            overheated: sim.turret.overheated,
            throttleTier: sim.turret.throttleTier,
            inRedlineZone: sim.turret.inRedlineZone,
          },
        },
        ctrl,
        cards,
      );
      // Execute T1 -> T2 upshift in real stepSim (triggers #21 surge with originTier=1, shotsUsed=0)
      stepSim(sim, { aimX: TURRET_X, aimY: 420, holdFire: true, throttleTier: 2 });
      expect(sim.expansionMods?.gearshiftSurgeActive).toBe(true);
      expect(sim.expansionMods?.gearshiftSurgeOriginTier).toBe(1);
      expect(sim.expansionMods?.gearshiftSurgeShotsUsed).toBe(0);

      // Now a #8 scorch-hexer crosses into cast range (simY=415) pushing safeCeiling (0.775) below heatRatio (~0.79).
      const hexer = spawnAsherFromSpec(sim, makeDataAsherSpec('scorch-hexer', 10), 140, [], 415);
      hexer.hp = 5_000_000;
      hexer.maxHp = 5_000_000;
      hexer.speed = 0;
      hexer.vy = 0;
      hexer.rangedCooldownTicks = 120;
      const snapWithHexer = [
        makeAsher({ id: anchor.id, kind: anchor.kind, simX: anchor.x, simY: anchor.y, hp: anchor.hp, maxHp: anchor.maxHp, radius: anchor.radius }),
        makeAsher({ id: hexer.id, kind: 'scorch-hexer', simX: hexer.x, simY: hexer.y, hp: hexer.hp, maxHp: hexer.maxHp, radius: hexer.radius }),
      ];

      // Let bot run until a surging T2 shot fires (up to 25 ticks)
      let stripped = false;
      let firedSurgingShot = false;
      let overheats = 0;
      for (let t = 0; t < 25; t += 1) {
        const dec = bot.decideThrottleAction(
          'tactical',
          'ashrain',
          {
            tick: sim.tick,
            tide: sim.tide,
            hitstopMs: 0,
            hp: sim.hp,
            maxHp: sim.maxHp,
            hasEngageable: true,
            ashers: snapWithHexer,
            turret: {
              heat: sim.turret.heat,
              maxHeat: sim.turret.spec.maxHeat,
              overheated: sim.turret.overheated,
              throttleTier: sim.turret.throttleTier,
              inRedlineZone: sim.turret.inRedlineZone,
            },
          },
          ctrl,
          cards,
        );
        const nextTier = (
          dec.action === 'up'
            ? Math.min(3, sim.turret.throttleTier + 1)
            : dec.action === 'down'
              ? Math.max(0, sim.turret.throttleTier - 1)
              : sim.turret.throttleTier
        ) as 0 | 1 | 2 | 3;
        const wasOh = sim.turret.overheated;
        stepSim(sim, { aimX: TURRET_X, aimY: 420, holdFire: !dec.holdFire, throttleTier: nextTier });
        if (!wasOh && sim.turret.overheated) overheats += 1;
        if (sim.expansionMods?.gearshiftSurgeOriginTier === 4) stripped = true;
        if ((sim.expansionMods?.gearshiftSurgeShotsUsed ?? 0) >= 1 && sim.expansionMods?.gearshiftSurgeOriginTier !== 4) {
          firedSurgingShot = true;
          break;
        }
      }
      expect(stripped, 'safeCeiling drop from scorch-hexer must NOT downshift T2->T1 and strip originTier===4 when overheat is not imminent').toBe(false);
      expect(firedSurgingShot, 'bot must hold Tier 2 long enough to fire at least 1 surging shot').toBe(true);
      expect(overheats).toBe(0);

      // (b) Imminent overheat MUST still downshift even when it strips originTier (safety overrides surge buff!)
      const dangerSim = createSimState(20261206, {
        ...turretDefToCreateSimOptions(TURRET_BY_ID.cinderlob),
        enableUpgrades: false,
        maxHp: 2000,
        upgradeCards: ALL_IMPLEMENTED_UPGRADE_CARDS,
      });
      dangerSim.tide = 10;
      expect(applyUpgradeCard(dangerSim, 'chassis-gearshift-surge', ALL_IMPLEMENTED_UPGRADE_CARDS)).toBe(true);
      const dangerAnchor = spawnAsherFromSpec(dangerSim, makeDataAsherSpec('slag-carapace', 10), TURRET_X, [], 420);
      dangerAnchor.hp = 5_000_000;
      dangerAnchor.speed = 0;
      const dangerCtrl = bot.createControllerState();
      dangerSim.turret.throttleTier = 1;
      dangerSim.turret.heat = 60;
      dangerSim.turret.fireCooldown = 0.5;
      bot.decideThrottleAction(
        'tactical',
        'cinderlob',
        {
          tick: dangerSim.tick,
          tide: dangerSim.tide,
          hitstopMs: 0,
          hp: dangerSim.hp,
          maxHp: dangerSim.maxHp,
          hasEngageable: true,
          ashers: [makeAsher({ id: dangerAnchor.id, kind: dangerAnchor.kind, simX: dangerAnchor.x, simY: dangerAnchor.y, hp: dangerAnchor.hp, maxHp: dangerAnchor.maxHp })],
          turret: {
            heat: dangerSim.turret.heat,
            maxHeat: dangerSim.turret.spec.maxHeat,
            overheated: false,
            throttleTier: 1,
            inRedlineZone: false,
          },
        },
        dangerCtrl,
        cards,
      );
      stepSim(dangerSim, { aimX: TURRET_X, aimY: 420, holdFire: false, throttleTier: 2 });
      expect(dangerSim.expansionMods?.gearshiftSurgeOriginTier).toBe(1);
      // Inject extreme heat (86% + cinderlob T2 0.65x shot 17.55% = 103.55% >= 100%!) with barrel ready (not mid-reload)
      dangerSim.turret.heat = 86;
      dangerCtrl.lastHeatRatio = 0.86;
      dangerCtrl.lastShotTick = -100;
      const dangerDec = bot.decideThrottleAction(
        'tactical',
        'cinderlob',
        {
          tick: dangerSim.tick,
          tide: dangerSim.tide,
          hitstopMs: 0,
          hp: dangerSim.hp,
          maxHp: dangerSim.maxHp,
          hasEngageable: true,
          ashers: [makeAsher({ id: dangerAnchor.id, kind: dangerAnchor.kind, simX: dangerAnchor.x, simY: dangerAnchor.y, hp: dangerAnchor.hp, maxHp: dangerAnchor.maxHp })],
          turret: {
            heat: dangerSim.turret.heat,
            maxHeat: dangerSim.turret.spec.maxHeat,
            overheated: false,
            throttleTier: 2,
            inRedlineZone: true,
          },
        },
        dangerCtrl,
        cards,
      );
      expect(dangerDec.action, 'genuine imminent overheat (86% + 17.55% > 100%) MUST still emit downshift even if it strips #21 origin').toBe('down');
    });

    it('[R47-B2] covers 3400e51 #21 downshift <18t && <=1 shot flick-back guard in real stepSim (blocks <18t, allows >=18t or >=2 shots)', () => {
      const bot = createBotPolicyRuntime(readLiveBotCardConstants());
      const cards = ['chassis-gearshift-surge'] as const;

      const setupDownshiftWithOneShot = (): {
        sim: ReturnType<typeof createSimState>;
        ctrl: ReturnType<typeof bot.createControllerState>;
        targetSnap: readonly ReturnType<typeof makeAsher>[];
        downshiftTick: number;
      } => {
        const sim = createSimState(20261206, {
          ...turretDefToCreateSimOptions(TURRET_BY_ID.ashrain),
          enableUpgrades: false,
          maxHp: 2000,
          upgradeCards: ALL_IMPLEMENTED_UPGRADE_CARDS,
        });
        sim.tide = 10;
        expect(applyUpgradeCard(sim, 'chassis-gearshift-surge', ALL_IMPLEMENTED_UPGRADE_CARDS)).toBe(true);
        const target = spawnAsherFromSpec(sim, makeDataAsherSpec('slag-carapace', 10), TURRET_X, [], 420);
        target.hp = 5_000_000;
        target.maxHp = 5_000_000;
        target.speed = 0;
        target.vy = 0;
        target.kbResist = 1;
        const targetSnap = [
          makeAsher({
            id: target.id,
            kind: target.kind,
            simX: target.x,
            simY: target.y,
            hp: target.hp,
            maxHp: target.maxHp,
            radius: target.radius,
          }),
        ];
        const ctrl = bot.createControllerState();
        // Start in Tier 2 at low heat (52%) so bot wants to climb back to Tier 2 once allowed
        sim.turret.throttleTier = 2;
        sim.turret.heat = 52;
        sim.turret.fireCooldown = 0.08;
        bot.decideThrottleAction(
          'tactical',
          'ashrain',
          {
            tick: sim.tick,
            tide: sim.tide,
            hitstopMs: 0,
            hp: sim.hp,
            maxHp: sim.maxHp,
            hasEngageable: true,
            ashers: targetSnap,
            turret: {
              heat: sim.turret.heat,
              maxHeat: sim.turret.spec.maxHeat,
              overheated: false,
              throttleTier: 2,
              inRedlineZone: false,
            },
          },
          ctrl,
          cards,
        );
        // Perform T2 -> T1 downshift in real stepSim
        stepSim(sim, { aimX: TURRET_X, aimY: 420, holdFire: false, throttleTier: 1 });
        const downshiftTick = sim.tick;
        expect(sim.expansionMods?.gearshiftSurgeActive).toBe(true);
        expect(sim.expansionMods?.gearshiftSurgeOriginTier).toBe(2);
        expect(sim.expansionMods?.gearshiftSurgeStartedDownshift).toBe(true);
        // Observe the downshift in bot controller
        bot.decideThrottleAction(
          'tactical',
          'ashrain',
          {
            tick: sim.tick,
            tide: sim.tide,
            hitstopMs: 0,
            hp: sim.hp,
            maxHp: sim.maxHp,
            hasEngageable: true,
            ashers: targetSnap,
            turret: {
              heat: sim.turret.heat,
              maxHeat: sim.turret.spec.maxHeat,
              overheated: false,
              throttleTier: 1,
              inRedlineZone: false,
            },
          },
          ctrl,
          cards,
        );
        // Advance until EXACTLY 1 shot has fired within < 10 ticks (< 18t)
        for (let k = 0; k < 10 && (sim.expansionMods?.gearshiftSurgeShotsUsed ?? 0) < 1; k += 1) {
          stepSim(sim, { aimX: TURRET_X, aimY: 420, holdFire: true, throttleTier: 1 });
          bot.decideThrottleAction(
            'tactical',
            'ashrain',
            {
              tick: sim.tick,
              tide: sim.tide,
              hitstopMs: 0,
              hp: sim.hp,
              maxHp: sim.maxHp,
              hasEngageable: true,
              ashers: targetSnap,
              turret: {
                heat: sim.turret.heat,
                maxHeat: sim.turret.spec.maxHeat,
                overheated: false,
                throttleTier: 1,
                inRedlineZone: false,
              },
            },
            ctrl,
            cards,
          );
        }
        expect(sim.expansionMods?.gearshiftSurgeShotsUsed).toBe(1);
        expect(sim.tick - downshiftTick).toBeLessThan(12);
        expect(ctrl.gearshiftSurgeShotsUsed).toBe(1);
        return { sim, ctrl, targetSnap, downshiftTick };
      };

      // (a) Non-vacuous engine proof: forcing T1 -> T2 at elapsed < 18t with 1 shot strips originTier === 4!
      const stripProof = setupDownshiftWithOneShot();
      stepSim(stripProof.sim, { aimX: TURRET_X, aimY: 420, holdFire: false, throttleTier: 2 });
      expect(
        stripProof.sim.expansionMods?.gearshiftSurgeOriginTier,
        'real stepSim MUST set gearshiftSurgeOriginTier === 4 when T1->T2 flick-back occurs at <18t with 1 shot',
      ).toBe(4);

      // (b) Bot guard proof: before 18t (with 1 shot used and low heat=52% wanting T2 in Fast-Climb),
      // bot MUST block T1->T2 flick-back, then ALLOW T1->T2 once elapsed >= 18t without stripping!
      const waitCase = setupDownshiftWithOneShot();
      stepSim(waitCase.sim, { aimX: TURRET_X, aimY: 420, holdFire: false, throttleTier: 1 });
      waitCase.sim.turret.heat = 52;
      const blockedDec = bot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          tick: waitCase.sim.tick,
          tide: waitCase.sim.tide,
          hitstopMs: 0,
          hp: waitCase.sim.hp,
          maxHp: waitCase.sim.maxHp,
          hasEngageable: true,
          ashers: waitCase.targetSnap,
          turret: {
            heat: 52,
            maxHeat: waitCase.sim.turret.spec.maxHeat,
            overheated: false,
            throttleTier: 1,
            inRedlineZone: false,
          },
        },
        waitCase.ctrl,
        cards,
      );
      expect(blockedDec.action, 'bot must block T1->T2 flick-back while elapsed < 18t and shotsUsed <= 1').not.toBe('up');

      // Advance until sim.tick === downshiftTick + 17 (still < 18t), then step 1 more tick to downshiftTick + 18
      while (waitCase.sim.tick - waitCase.downshiftTick < 17) {
        stepSim(waitCase.sim, { aimX: TURRET_X, aimY: 420, holdFire: false, throttleTier: 1 });
        bot.decideThrottleAction(
          'tactical',
          'ashrain',
          {
            tick: waitCase.sim.tick,
            tide: waitCase.sim.tide,
            hitstopMs: 0,
            hp: waitCase.sim.hp,
            maxHp: waitCase.sim.maxHp,
            hasEngageable: true,
            ashers: waitCase.targetSnap,
            turret: {
              heat: waitCase.sim.turret.heat,
              maxHeat: waitCase.sim.turret.spec.maxHeat,
              overheated: false,
              throttleTier: 1,
              inRedlineZone: false,
            },
          },
          waitCase.ctrl,
          cards,
        );
      }
      stepSim(waitCase.sim, { aimX: TURRET_X, aimY: 420, holdFire: false, throttleTier: 1 });
      expect(waitCase.sim.tick - waitCase.downshiftTick).toBe(18);
      expect(waitCase.sim.expansionMods?.gearshiftSurgeShotsUsed).toBe(1);
      waitCase.sim.turret.heat = 52;
      const allowedByTimeDec = bot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          tick: waitCase.sim.tick,
          tide: waitCase.sim.tide,
          hitstopMs: 0,
          hp: waitCase.sim.hp,
          maxHp: waitCase.sim.maxHp,
          hasEngageable: true,
          ashers: waitCase.targetSnap,
          turret: {
            heat: 52,
            maxHeat: waitCase.sim.turret.spec.maxHeat,
            overheated: false,
            throttleTier: 1,
            inRedlineZone: false,
          },
        },
        waitCase.ctrl,
        cards,
      );
      expect(allowedByTimeDec.action, 'bot must allow T1->T2 once elapsed >= 18t').toBe('up');
      stepSim(waitCase.sim, { aimX: TURRET_X, aimY: 420, holdFire: false, throttleTier: 2 });
      expect(waitCase.sim.expansionMods?.gearshiftSurgeOriginTier).not.toBe(4);

      // (c) Second-shot release proof: firing shot #2 BEFORE 18t MUST also allow T1->T2 without stripping!
      const twoShotCase = setupDownshiftWithOneShot();
      for (let k = 0; k < 10 && (twoShotCase.sim.expansionMods?.gearshiftSurgeShotsUsed ?? 0) < 2; k += 1) {
        stepSim(twoShotCase.sim, { aimX: TURRET_X, aimY: 420, holdFire: true, throttleTier: 1 });
        bot.decideThrottleAction(
          'tactical',
          'ashrain',
          {
            tick: twoShotCase.sim.tick,
            tide: twoShotCase.sim.tide,
            hitstopMs: 0,
            hp: twoShotCase.sim.hp,
            maxHp: twoShotCase.sim.maxHp,
            hasEngageable: true,
            ashers: twoShotCase.targetSnap,
            turret: {
              heat: twoShotCase.sim.turret.heat,
              maxHeat: twoShotCase.sim.turret.spec.maxHeat,
              overheated: false,
              throttleTier: 1,
              inRedlineZone: false,
            },
          },
          twoShotCase.ctrl,
          cards,
        );
      }
      expect(twoShotCase.sim.expansionMods?.gearshiftSurgeShotsUsed).toBe(2);
      expect(twoShotCase.sim.tick - twoShotCase.downshiftTick).toBeLessThan(17);
      // Step 1 fresh tick (still < 18t) and check bot allows T1->T2 cleanly without stripping
      stepSim(twoShotCase.sim, { aimX: TURRET_X, aimY: 420, holdFire: false, throttleTier: 1 });
      expect(twoShotCase.sim.tick - twoShotCase.downshiftTick).toBeLessThan(18);
      twoShotCase.sim.turret.heat = 52;
      twoShotCase.ctrl.lastThrottleTick = -1000;
      twoShotCase.ctrl.pendingTargetTier = null;
      const allowedByShotsDec = bot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          tick: twoShotCase.sim.tick,
          tide: twoShotCase.sim.tide,
          hitstopMs: 0,
          hp: twoShotCase.sim.hp,
          maxHp: twoShotCase.sim.maxHp,
          hasEngageable: true,
          ashers: twoShotCase.targetSnap,
          turret: {
            heat: 52,
            maxHeat: twoShotCase.sim.turret.spec.maxHeat,
            overheated: false,
            throttleTier: 1,
            inRedlineZone: false,
          },
        },
        twoShotCase.ctrl,
        cards,
      );
      expect(allowedByShotsDec.action, 'bot must allow T1->T2 before 18t once shotsUsed >= 2').toBe('up');
      stepSim(twoShotCase.sim, { aimX: TURRET_X, aimY: 420, holdFire: false, throttleTier: 2 });
      expect(twoShotCase.sim.expansionMods?.gearshiftSurgeOriginTier).not.toBe(4);
    });

    it('[R47-B3] prevents over-conservative flareMargin collapse under #22 redline-governor with #8 scorch-hexer & #10 flare-skitter', () => {
      const bot = createBotPolicyRuntime(readLiveBotCardConstants());
      const govCards = ['chassis-redline-governor'] as const;

      const makeThrottle = (
        turretId: TurretId,
        ashers: readonly ReturnType<typeof makeAsher>[],
        heat = 65,
        maxHeat = 100,
        cards: readonly string[] = govCards,
      ) =>
        bot.decideThrottleAction(
          'tactical',
          turretId,
          {
            tick: 500,
            tide: 15,
            hitstopMs: 0,
            hp: 120,
            maxHp: 120,
            hasEngageable: true,
            ashers,
            turret: { heat, maxHeat, overheated: false, throttleTier: 1, inRedlineZone: heat / maxHeat >= 0.7 },
          },
          bot.createControllerState(),
          cards,
        );

      const baseline = makeThrottle('ashlance', [makeAsher({ id: 4730, kind: 'ash-dragger', simX: 270, simY: 360 })], 65, 100, []);

      // (a) #8 scorch-hexer at simY=360 (<400, not near stop/cast range) must NOT lower safeCeiling
      const hexer360 = makeThrottle('ashlance', [makeAsher({ id: 4731, kind: 'scorch-hexer', simX: 200, simY: 360 })], 65, 100, []);
      expect(hexer360.safeCeiling, '#8 scorch-hexer at simY=360 (<400) must add 0 flareMargin').toBeCloseTo(baseline.safeCeiling, 6);

      // (b) Simultaneous #8 scorch-hexer casts capped to 2 (4 parked hexers === 2 parked hexers)
      const twoHexers = makeThrottle(
        'ashlance',
        [
          makeAsher({ id: 4732, kind: 'scorch-hexer', simX: 140, simY: 415 }),
          makeAsher({ id: 4733, kind: 'scorch-hexer', simX: 400, simY: 415 }),
        ],
        65,
        100,
        [],
      );
      const fourHexers = makeThrottle(
        'ashlance',
        [
          makeAsher({ id: 4732, kind: 'scorch-hexer', simX: 140, simY: 415 }),
          makeAsher({ id: 4733, kind: 'scorch-hexer', simX: 220, simY: 415 }),
          makeAsher({ id: 4734, kind: 'scorch-hexer', simX: 320, simY: 415 }),
          makeAsher({ id: 4735, kind: 'scorch-hexer', simX: 400, simY: 415 }),
        ],
        65,
        100,
        [],
      );
      expect(fourHexers.safeCeiling, '4x #8 scorch-hexer must be capped to 2 simultaneous casts').toBeCloseTo(twoHexers.safeCeiling, 6);

      // (c) #10 flare-skitter reserve tightened to simY>=600 normal, simY>=560 for surge elite
      const normalSkitter540 = makeThrottle('ashlance', [makeAsher({ id: 4736, kind: 'flare-skitter', simX: 200, simY: 540 })], 65, 100, []);
      const normalSkitter610 = makeThrottle('ashlance', [makeAsher({ id: 4737, kind: 'flare-skitter', simX: 200, simY: 610 })], 65, 100, []);
      const surgeSkitter570 = makeThrottle(
        'ashlance',
        [makeAsher({ id: 4738, kind: 'flare-skitter', name: '疾袭燃爆疾虫', simX: 200, simY: 570 })],
        65,
        100,
        [],
      );
      const surgeSkitter540 = makeThrottle(
        'ashlance',
        [makeAsher({ id: 4739, kind: 'flare-skitter', name: '疾袭燃爆疾虫', simX: 200, simY: 540 })],
        65,
        100,
        [],
      );
      expect(normalSkitter540.safeCeiling, 'normal #10 at simY=540 (<600) must stay at baseline').toBeCloseTo(baseline.safeCeiling, 6);
      expect(baseline.safeCeiling - normalSkitter610.safeCeiling, 'normal #10 at simY=610 (>=600) must reserve >= 0.10').toBeGreaterThanOrEqual(0.1);
      expect(baseline.safeCeiling - surgeSkitter570.safeCeiling, 'surge #10 at simY=570 (>=560) must reserve >= 0.10').toBeGreaterThanOrEqual(0.1);
      expect(surgeSkitter540.safeCeiling, 'surge #10 at simY=540 (<560) must stay at baseline').toBeCloseTo(baseline.safeCeiling, 6);

      // (d) Under #22 redline-governor with non-imminent #8/#10 (approaching hexers @405 + skitters @610),
      // safeCeiling must NOT crash below 0.68 into catastrophic sub-Redline holdFire collapse!
      const tidereelNonImminent = makeThrottle(
        'tidereel',
        [
          makeAsher({ id: 4740, kind: 'scorch-hexer', simX: 160, simY: 405 }),
          makeAsher({ id: 4741, kind: 'scorch-hexer', simX: 380, simY: 405 }),
          makeAsher({ id: 4742, kind: 'flare-skitter', simX: 200, simY: 615 }),
          makeAsher({ id: 4743, kind: 'flare-skitter', simX: 340, simY: 615 }),
        ],
        72,
        112,
        govCards,
      );
      expect(
        tidereelNonImminent.safeCeiling,
        'tidereel + #22 facing non-imminent #8@405 + #10@615 must keep safeCeiling >= 0.68 (never collapse to 0.329)',
      ).toBeGreaterThanOrEqual(0.679);

      const ashlanceT9NonImminent = makeThrottle(
        'ashlance',
        [
          makeAsher({ id: 4744, kind: 'scorch-hexer', simX: 140, simY: 360 }),
          makeAsher({ id: 4745, kind: 'scorch-hexer', simX: 260, simY: 380 }),
          makeAsher({ id: 4746, kind: 'scorch-hexer', simX: 380, simY: 405 }),
        ],
        72,
        100,
        govCards,
      );
      expect(
        ashlanceT9NonImminent.safeCeiling,
        'ashlance T9 + #22 with approaching #8 hexers must keep safeCeiling >= 0.68',
      ).toBeGreaterThanOrEqual(0.679);
      expect(
        ashlanceT9NonImminent.holdFire,
        'ashlance T9 + #22 at 72% heat with approaching #8 hexers must NOT holdFire',
      ).toBe(false);

      // (e) Array-order independence for #8 scorch-hexer cap: 2 approaching (402, 405) preceding 2 parked (415, 415)
      // MUST prioritize the 2 parked casting hexers and yield identical safeCeiling/holdFire to [415, 415, 402, 405].
      const approachingFirst = [
        makeAsher({ id: 4747, kind: 'scorch-hexer', simX: 140, simY: 402 }),
        makeAsher({ id: 4748, kind: 'scorch-hexer', simX: 220, simY: 405 }),
        makeAsher({ id: 4749, kind: 'scorch-hexer', simX: 320, simY: 415 }),
        makeAsher({ id: 4750, kind: 'scorch-hexer', simX: 400, simY: 415 }),
      ];
      const parkedFirst = [
        approachingFirst[2]!,
        approachingFirst[3]!,
        approachingFirst[0]!,
        approachingFirst[1]!,
      ];
      const decApproachingFirst = makeThrottle('ashlance', approachingFirst, 72, 100, govCards);
      const decParkedFirst = makeThrottle('ashlance', parkedFirst, 72, 100, govCards);
      expect(
        decApproachingFirst.safeCeiling,
        '[402,405,415,415] must match [415,415,402,405] safeCeiling (prioritize parked casting hexers)',
      ).toBeCloseTo(decParkedFirst.safeCeiling, 6);
      expect(
        decApproachingFirst.holdFire,
        '[402,405,415,415] must match [415,415,402,405] holdFire',
      ).toBe(decParkedFirst.holdFire);

      // Real 60Hz stepSim trial: ashlance + #22 facing [402, 405, 415, 415] (2 approaching ahead of 2 spitting parked hexers)
      const orderSim = createSimState(20261206, {
        ...turretDefToCreateSimOptions(TURRET_BY_ID.ashlance),
        enableUpgrades: false,
        maxHp: 4000,
        upgradeCards: ALL_IMPLEMENTED_UPGRADE_CARDS,
      });
      orderSim.tide = 9;
      expect(applyUpgradeCard(orderSim, 'chassis-redline-governor', ALL_IMPLEMENTED_UPGRADE_CARDS)).toBe(true);
      const orderFront = spawnAsherFromSpec(orderSim, makeDataAsherSpec('ash-dragger', 9), TURRET_X, [], 560);
      orderFront.hp = 5_000_000;
      orderFront.maxHp = 5_000_000;
      orderFront.speed = 0;
      orderFront.vy = 0;
      orderFront.kbResist = 1;
      const hexerSpec = makeDataAsherSpec('scorch-hexer', 9);
      const app1 = spawnAsherFromSpec(orderSim, { ...hexerSpec, maxHp: 5_000_000, speed: 0 }, 120, [], 402);
      const app2 = spawnAsherFromSpec(orderSim, { ...hexerSpec, maxHp: 5_000_000, speed: 0 }, 180, [], 405);
      const park1 = spawnAsherFromSpec(orderSim, { ...hexerSpec, maxHp: 5_000_000, speed: 0 }, 360, [], 415);
      const park2 = spawnAsherFromSpec(orderSim, { ...hexerSpec, maxHp: 5_000_000, speed: 0 }, 420, [], 415);
      park1.rangedCooldownTicks = 60;
      park2.rangedCooldownTicks = 60; // simultaneous +18 heat spike
      const orderCtrl = bot.createControllerState();
      let orderOverheats = 0;
      for (let t = 0; t < 600; t += 1) {
        const snap = [
          makeAsher({ id: app1.id, kind: 'scorch-hexer', simX: app1.x, simY: app1.y, hp: app1.hp, maxHp: app1.maxHp }),
          makeAsher({ id: app2.id, kind: 'scorch-hexer', simX: app2.x, simY: app2.y, hp: app2.hp, maxHp: app2.maxHp }),
          makeAsher({ id: park1.id, kind: 'scorch-hexer', simX: park1.x, simY: park1.y, hp: park1.hp, maxHp: park1.maxHp }),
          makeAsher({ id: park2.id, kind: 'scorch-hexer', simX: park2.x, simY: park2.y, hp: park2.hp, maxHp: park2.maxHp }),
          makeAsher({ id: orderFront.id, kind: 'ash-dragger', simX: orderFront.x, simY: orderFront.y, hp: orderFront.hp, maxHp: orderFront.maxHp }),
        ];
        const dec = bot.decideThrottleAction(
          'tactical',
          'ashlance',
          {
            tick: orderSim.tick,
            tide: 9,
            hitstopMs: 0,
            hp: orderSim.hp,
            maxHp: orderSim.maxHp,
            hasEngageable: true,
            ashers: snap,
            turret: {
              heat: orderSim.turret.heat,
              maxHeat: orderSim.turret.spec.maxHeat,
              overheated: orderSim.turret.overheated,
              throttleTier: orderSim.turret.throttleTier,
              inRedlineZone: orderSim.turret.inRedlineZone,
            },
          },
          orderCtrl,
          govCards,
        );
        const nextTier = (
          dec.action === 'up'
            ? Math.min(3, orderSim.turret.throttleTier + 1)
            : dec.action === 'down'
              ? Math.max(0, orderSim.turret.throttleTier - 1)
              : orderSim.turret.throttleTier
        ) as 0 | 1 | 2 | 3;
        const wasOh = orderSim.turret.overheated;
        stepSim(orderSim, { aimX: orderFront.x, aimY: orderFront.y, holdFire: !dec.holdFire, throttleTier: nextTier });
        if (!wasOh && orderSim.turret.overheated) orderOverheats += 1;
      }
      expect(orderOverheats, 'ashlance + #22 with [402,405,415,415] hexer ordering must stay 0 overheats').toBe(0);
    });

    it('[R47-B4] enforces human-plausible throttle shift & RMB holdFire pacing with 0 overheats on ashlance+#22+#02+#55 and ashrain+#22+#02+#21', () => {
      const bot = createBotPolicyRuntime(readLiveBotCardConstants());

      const runPacingProbe = (
        turretId: TurretId,
        cards: readonly string[],
      ): {
        overheats: number;
        redlineRatio: number;
        maxShiftsIn1Sec: number;
        minOppositeShiftGapTicks: number;
        totalHoldPulses: number;
        oneTickHoldPulses: number;
        shortHoldPulseRatio: number;
      } => {
        const adapted = turretDefToCreateSimOptions(TURRET_BY_ID[turretId]);
        const sim = createSimState(20261206, {
          ...adapted,
          enableUpgrades: false,
          maxHp: adapted.maxHp * 20,
          upgradeCards: ALL_IMPLEMENTED_UPGRADE_CARDS,
        });
        sim.tide = 10;
        for (const cid of cards) {
          expect(applyUpgradeCard(sim, cid, ALL_IMPLEMENTED_UPGRADE_CARDS)).toBe(true);
        }
        const target = spawnAsherFromSpec(sim, makeDataAsherSpec('slag-carapace', 10), TURRET_X, [], 420);
        target.hp = 5_000_000;
        target.maxHp = 5_000_000;
        target.shield = 0;
        target.maxShield = 0;
        target.speed = 0;
        target.vy = 0;
        target.kbResist = 1;

        const ctrl = bot.createControllerState();
        let pendingAction: 'up' | 'down' | 'none' = 'none';
        let overheats = 0;
        let redlineTicks = 0;
        const shiftEvents: Array<{ tick: number; action: 'up' | 'down' }> = [];
        const holdPulseLengths: number[] = [];
        let activeHoldLen = 0;
        const totalTicks = 1800;

        for (let t = 0; t < totalTicks; t += 1) {
          target.y = 420;
          target.hp = 5_000_000;
          const ashers = [
            makeAsher({
              id: target.id,
              kind: target.kind,
              simX: target.x,
              simY: target.y,
              hp: target.hp,
              maxHp: target.maxHp,
              radius: target.radius,
            }),
          ];
          const dec = bot.decideThrottleAction(
            'tactical',
            turretId,
            {
              tick: sim.tick,
              tide: sim.tide,
              hitstopMs: 0,
              hp: sim.hp,
              maxHp: sim.maxHp,
              hasEngageable: true,
              aimX: TURRET_X,
              aimY: 420,
              ashers,
              turret: {
                heat: sim.turret.heat,
                maxHeat: sim.turret.spec.maxHeat,
                overheated: sim.turret.overheated,
                throttleTier: sim.turret.throttleTier,
                inRedlineZone: sim.turret.inRedlineZone,
              },
            },
            ctrl,
            cards,
          );
          if (dec.action === 'up' || dec.action === 'down') {
            shiftEvents.push({ tick: t, action: dec.action });
          }
          if (dec.holdFire) {
            activeHoldLen += 1;
          } else if (activeHoldLen > 0) {
            holdPulseLengths.push(activeHoldLen);
            activeHoldLen = 0;
          }

          const tierToApply = (
            pendingAction === 'up'
              ? Math.min(3, sim.turret.throttleTier + 1)
              : pendingAction === 'down'
                ? Math.max(0, sim.turret.throttleTier - 1)
                : sim.turret.throttleTier
          ) as 0 | 1 | 2 | 3;
          pendingAction = dec.action;

          const wasOh = sim.turret.overheated;
          stepSim(sim, {
            aimX: TURRET_X,
            aimY: 420,
            holdFire: !dec.holdFire,
            throttleTier: tierToApply,
          });
          if (!wasOh && sim.turret.overheated) overheats += 1;
          if (sim.turret.inRedlineZone) redlineTicks += 1;
        }
        // Only count right-censored end-of-loop active hold if it already cleared the 4t dwell floor
        // (an in-progress hold starting on the final tick is truncated, not a 1-tick micro-flicker).
        if (activeHoldLen >= 4) holdPulseLengths.push(activeHoldLen);

        let maxShiftsIn1Sec = 0;
        for (let i = 0; i < shiftEvents.length; i += 1) {
          let count = 0;
          for (let j = i; j < shiftEvents.length && shiftEvents[j]!.tick - shiftEvents[i]!.tick < 60; j += 1) {
            count += 1;
          }
          if (count > maxShiftsIn1Sec) maxShiftsIn1Sec = count;
        }
        let minOppositeShiftGapTicks = Infinity;
        for (let i = 1; i < shiftEvents.length; i += 1) {
          if (shiftEvents[i]!.action !== shiftEvents[i - 1]!.action) {
            const gap = shiftEvents[i]!.tick - shiftEvents[i - 1]!.tick;
            if (gap < minOppositeShiftGapTicks) minOppositeShiftGapTicks = gap;
          }
        }
        const oneTickHoldPulses = holdPulseLengths.filter((len) => len === 1).length;
        const shortHoldPulses = holdPulseLengths.filter((len) => len <= 2).length;
        const shortHoldPulseRatio = holdPulseLengths.length > 0 ? shortHoldPulses / holdPulseLengths.length : 0;

        return {
          overheats,
          redlineRatio: redlineTicks / totalTicks,
          maxShiftsIn1Sec,
          minOppositeShiftGapTicks,
          totalHoldPulses: holdPulseLengths.length,
          oneTickHoldPulses,
          shortHoldPulseRatio,
        };
      };

      const lanceProbe = runPacingProbe('ashlance', [
        'chassis-redline-governor',
        'chassis-kill-vent',
        'chassis-shoulder-autocannon',
      ]);
      expect(lanceProbe.overheats, 'ashlance+#22+#02+#55 must maintain 0 overheats').toBe(0);
      expect(lanceProbe.redlineRatio, 'ashlance+#22+#02+#55 must sustain strong Redline uptime').toBeGreaterThanOrEqual(0.5);
      expect(lanceProbe.maxShiftsIn1Sec, 'ashlance+#22+#02+#55 must not burst >=4 shifts/sec').toBeLessThanOrEqual(3);
      expect(Number.isFinite(lanceProbe.minOppositeShiftGapTicks), 'ashlance+#22+#02+#55 must perform non-vacuous opposite shifts').toBe(true);
      expect(lanceProbe.minOppositeShiftGapTicks, 'ashlance+#22+#02+#55 opposite shift gap must stay >=12t').toBeGreaterThanOrEqual(12);
      expect(lanceProbe.totalHoldPulses, 'ashlance+#22+#02+#55 must exercise non-vacuous RMB hold pulses').toBeGreaterThan(0);
      expect(lanceProbe.oneTickHoldPulses, 'ashlance+#22+#02+#55 must emit ZERO 1-tick (17ms) RMB micro-flickers').toBe(0);
      expect(lanceProbe.shortHoldPulseRatio, 'ashlance+#22+#02+#55 <=2t RMB pulse ratio must stay <= 0.15').toBeLessThanOrEqual(0.15);

      const rainProbe = runPacingProbe('ashrain', [
        'chassis-redline-governor',
        'chassis-kill-vent',
        'chassis-gearshift-surge',
      ]);
      expect(rainProbe.overheats, 'ashrain+#22+#02+#21 must maintain 0 overheats').toBe(0);
      expect(rainProbe.redlineRatio, 'ashrain+#22+#02+#21 must sustain strong Redline uptime').toBeGreaterThanOrEqual(0.5);
      expect(rainProbe.maxShiftsIn1Sec, 'ashrain+#22+#02+#21 must not burst >=4 shifts/sec').toBeLessThanOrEqual(3);
      expect(Number.isFinite(rainProbe.minOppositeShiftGapTicks), 'ashrain+#22+#02+#21 must perform non-vacuous opposite shifts').toBe(true);
      expect(rainProbe.minOppositeShiftGapTicks, 'ashrain+#22+#02+#21 opposite shift gap must stay >=12t').toBeGreaterThanOrEqual(12);
      expect(rainProbe.totalHoldPulses, 'ashrain+#22+#02+#21 must exercise non-vacuous RMB hold pulses').toBeGreaterThan(0);
      expect(rainProbe.oneTickHoldPulses, 'ashrain+#22+#02+#21 must emit ZERO 1-tick (17ms) RMB micro-flickers').toBe(0);
      expect(rainProbe.shortHoldPulseRatio, 'ashrain+#22+#02+#21 <=2t RMB pulse ratio must stay <= 0.15').toBeLessThanOrEqual(0.15);

      // Emergency bypass & boundary unit proof: opposite-direction shift dwell (>=12t) MUST block at 11t,
      // allow at 12t, and bypass for imminent overheat / Boss interrupt telegraph; hot same-direction shift (>=6t)
      // blocks at 5t and allows at 6t; RMB holdFire dwell (>=4t) bypasses on wall breach; tide transitions & backward
      // tick resets clear all dwell & pending shift state cleanly!
      const normalUpBlockedCtrl = bot.createControllerState();
      normalUpBlockedCtrl.lastObservedTier = 1;
      normalUpBlockedCtrl.lastHeatRatio = 0.85;
      normalUpBlockedCtrl.lastThrottleTick = 50;
      const downDec = bot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          tick: 100,
          tide: 10,
          hitstopMs: 0,
          hp: 120,
          maxHp: 120,
          hasEngageable: true,
          ashers: [makeAsher({ id: 4750, kind: 'slag-carapace', simX: 270, simY: 360 })],
          turret: { heat: 90, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: true },
        },
        normalUpBlockedCtrl,
        [],
      );
      expect(downDec.action).toBe('down');
      // 11 ticks later (tick=111 < 100+12), cooled to 75% in Tier 0 with no emergency -> non-emergency T0->T1 blocked by 12t dwell!
      const blockedUp11 = bot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          tick: 111,
          tide: 10,
          hitstopMs: 0,
          hp: 120,
          maxHp: 120,
          hasEngageable: true,
          ashers: [makeAsher({ id: 4750, kind: 'slag-carapace', simX: 270, simY: 360 })],
          turret: { heat: 75, maxHeat: 100, overheated: false, throttleTier: 0, inRedlineZone: true },
        },
        normalUpBlockedCtrl,
        [],
      );
      expect(blockedUp11.action, 'non-emergency opposite-direction shift at 11t (<12t dwell) must be held').toBe('none');

      // Exact 12t boundary (tick=112 === 100+12) -> non-emergency T0->T1 allowed!
      const allowedUp12 = bot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          tick: 112,
          tide: 10,
          hitstopMs: 0,
          hp: 120,
          maxHp: 120,
          hasEngageable: true,
          ashers: [makeAsher({ id: 4750, kind: 'slag-carapace', simX: 270, simY: 360 })],
          turret: { heat: 75, maxHeat: 100, overheated: false, throttleTier: 0, inRedlineZone: true },
        },
        normalUpBlockedCtrl,
        [],
      );
      expect(allowedUp12.action, 'non-emergency opposite-direction shift at exact 12t dwell boundary must be allowed').toBe('up');

      // Imminent overheat emergency bypass: 4 ticks after 'up' (tick=116 < 112+12, honoring [R52-7] >=4t motor floor), 95% heat in Tier 1 -> MUST immediately downshift!
      const overheatBypass = bot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          tick: 116,
          tide: 10,
          hitstopMs: 0,
          hp: 120,
          maxHp: 120,
          hasEngageable: true,
          ashers: [makeAsher({ id: 4750, kind: 'slag-carapace', simX: 270, simY: 360 })],
          turret: { heat: 95, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: true },
        },
        normalUpBlockedCtrl,
        [],
      );
      expect(overheatBypass.action, 'imminent overheat (95% in T1) must immediately bypass 12t opposite-direction shift dwell').toBe('down');

      // Boss ranged_barrage interrupt window active 4 ticks after 'down' (tick=120 < 116+12) -> MUST bypass 12t dwell and upshift!
      const bossBypass = bot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          tick: 120,
          tide: 10,
          hitstopMs: 0,
          hp: 120,
          maxHp: 120,
          hasEngageable: true,
          ashers: [
            makeAsher({
              id: 4751,
              kind: 'tidebringer-breachfang',
              isBoss: true,
              formIndex: 1,
              simX: 270,
              simY: 380,
              telegraphKind: 'ranged_barrage',
            }),
          ],
          turret: { heat: 75, maxHeat: 100, overheated: false, throttleTier: 0, inRedlineZone: true },
        },
        normalUpBlockedCtrl,
        [],
      );
      expect(bossBypass.action, 'Boss interrupt telegraph must bypass 12t opposite-direction shift dwell').toBe('up');

      // Hot same-direction shift gap (>=6t when heatRatio >= 0.55): blocks at 5t, allows at 6t
      const sameDirCtrl = bot.createControllerState();
      const hotUp0 = bot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          tick: 300,
          tide: 10,
          hitstopMs: 0,
          hp: 120,
          maxHp: 120,
          hasEngageable: true,
          ashers: [makeAsher({ id: 4754, kind: 'slag-carapace', simX: 270, simY: 360 })],
          turret: { heat: 60, maxHeat: 100, overheated: false, throttleTier: 0, inRedlineZone: false },
        },
        sameDirCtrl,
        [],
      );
      expect(hotUp0.action).toBe('up');
      const hotUpBlocked5 = bot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          tick: 305, // 5t < 6t same-direction gap at heatRatio=0.60 >= 0.55
          tide: 10,
          hitstopMs: 0,
          hp: 120,
          maxHp: 120,
          hasEngageable: true,
          ashers: [makeAsher({ id: 4754, kind: 'slag-carapace', simX: 270, simY: 360 })],
          turret: { heat: 60, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: false },
        },
        sameDirCtrl,
        [],
      );
      expect(hotUpBlocked5.action, 'hot (60%) same-direction shift at 5t (<6t gap) must be held').toBe('none');
      const hotUpAllowed6 = bot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          tick: 306, // exact 6t boundary
          tide: 10,
          hitstopMs: 0,
          hp: 120,
          maxHp: 120,
          hasEngageable: true,
          ashers: [makeAsher({ id: 4754, kind: 'slag-carapace', simX: 270, simY: 360 })],
          turret: { heat: 60, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: false },
        },
        sameDirCtrl,
        [],
      );
      expect(hotUpAllowed6.action, 'hot (60%) same-direction shift at exact 6t boundary must be allowed').toBe('up');

      // RMB holdFire dwell (>=4t) holds smoothly across 1-tick micro-cooling, then bypasses immediately on wall breach!
      const holdDwellCtrl = bot.createControllerState();
      const holdTick0 = bot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          tick: 200,
          tide: 10,
          hitstopMs: 0,
          hp: 120,
          maxHp: 120,
          hasEngageable: true,
          ashers: [makeAsher({ id: 4752, kind: 'slag-carapace', simX: 270, simY: 360 })],
          turret: { heat: 86.5, maxHeat: 100, overheated: false, throttleTier: 0, inRedlineZone: true },
        },
        holdDwellCtrl,
        ['chassis-redline-governor'],
      );
      expect(holdTick0.holdFire, 'tick 200 at 86.5% T0 under #22 engages RMB cooling breath').toBe(true);
      const holdTick1 = bot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          tick: 201,
          tide: 10,
          hitstopMs: 0,
          hp: 120,
          maxHp: 120,
          hasEngageable: true,
          ashers: [makeAsher({ id: 4752, kind: 'slag-carapace', simX: 270, simY: 360 })],
          turret: { heat: 85.8, maxHeat: 100, overheated: false, throttleTier: 0, inRedlineZone: true },
        },
        holdDwellCtrl,
        ['chassis-redline-governor'],
      );
      expect(holdTick1.holdFire, '1 tick later (85.8%) must hold RMB for >=4t smooth cooling breath').toBe(true);
      const holdFrontlineStillHeld = bot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          tick: 202,
          tide: 10,
          hitstopMs: 0,
          hp: 120,
          maxHp: 120,
          hasEngageable: true,
          ashers: [makeAsher({ id: 4753, kind: 'ash-dragger', simX: 270, simY: 660 })],
          turret: { heat: 85.4, maxHeat: 100, overheated: false, throttleTier: 0, inRedlineZone: true },
        },
        holdDwellCtrl,
        ['chassis-redline-governor'],
      );
      expect(holdFrontlineStillHeld.holdFire, 'frontline enemy (simY=660 < 740) must NOT break RMB holdFire dwell into micro-flickers').toBe(true);
      const holdBreachBypass = bot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          tick: 203,
          tide: 10,
          hitstopMs: 0,
          hp: 120,
          maxHp: 120,
          hasEngageable: true,
          ashers: [makeAsher({ id: 4753, kind: 'ash-dragger', simX: 270, simY: 750 })],
          turret: { heat: 85.0, maxHeat: 100, overheated: false, throttleTier: 0, inRedlineZone: true },
        },
        holdDwellCtrl,
        ['chassis-redline-governor'],
      );
      expect(holdBreachBypass.holdFire, 'rising-edge imminent wall breach (360->750 >= 740) must immediately bypass RMB holdFire dwell').toBe(false);

      // Cross-tide transition (tide 9 -> 10, tick 5000 -> 5001) & backward tick reset (tick 5000 -> 1)
      // MUST clear both shift dwell / pending ack AND RMB holdFire dwell cleanly for ALL loadouts (even cardless)!
      const tideResetCtrl = bot.createControllerState();
      const endOfTide9 = bot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          tick: 5000,
          tide: 9,
          hitstopMs: 0,
          hp: 120,
          maxHp: 120,
          hasEngageable: true,
          ashers: [makeAsher({ id: 4755, kind: 'slag-carapace', simX: 270, simY: 360 })],
          turret: { heat: 96, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: true },
        },
        tideResetCtrl,
        [],
      );
      expect(endOfTide9.action).toBe('down');
      expect(endOfTide9.holdFire).toBe(true);
      // Next tick is Tide 10 (sim.tick advanced by +1 across upgrade transition, heat cooled to 30%, tier reset to 1)
      const startOfTide10 = bot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          tick: 5001,
          tide: 10,
          hitstopMs: 0,
          hp: 120,
          maxHp: 120,
          hasEngageable: true,
          ashers: [makeAsher({ id: 4756, kind: 'slag-carapace', simX: 270, simY: 360 })],
          turret: { heat: 30, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: false },
        },
        tideResetCtrl,
        [],
      );
      expect(startOfTide10.action, 'cross-tide transition (9->10 at tick+1) must clear shift dwell & pending ack for Fast-Climb').toBe('up');
      expect(startOfTide10.holdFire, 'cross-tide transition (9->10 at tick+1) must clear prior-tide RMB holdFire dwell').toBe(false);

      // Backward tick reset (tick 5000 -> 1, e.g. new run / controller reuse) must clear shift dwell & RMB hold dwell!
      const rewindCtrl = bot.createControllerState();
      const beforeRewind = bot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          tick: 5000,
          tide: 10,
          hitstopMs: 0,
          hp: 120,
          maxHp: 120,
          hasEngageable: true,
          ashers: [makeAsher({ id: 4757, kind: 'slag-carapace', simX: 270, simY: 360 })],
          turret: { heat: 96, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: true },
        },
        rewindCtrl,
        [],
      );
      expect(beforeRewind.action).toBe('down');
      expect(beforeRewind.holdFire).toBe(true);
      const afterRewind = bot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          tick: 1,
          tide: 10,
          hitstopMs: 0,
          hp: 120,
          maxHp: 120,
          hasEngageable: true,
          ashers: [makeAsher({ id: 4758, kind: 'slag-carapace', simX: 270, simY: 360 })],
          turret: { heat: 30, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: false },
        },
        rewindCtrl,
        [],
      );
      expect(afterRewind.action, 'backward tick reset (5000->1) must clear shift dwell & pending ack').toBe('up');
      expect(afterRewind.holdFire, 'backward tick reset (5000->1) must clear stale RMB holdFire dwell').toBe(false);
    });

    it('[R47-B5] applies Commit E3/E4 surge elite 1.22x speed in estimateAsherWorldSpeed and decays gearshiftSameTierFireTicks when hasEngageable is false', () => {
      const bot = createBotPolicyRuntime(readLiveBotCardConstants());

      // (a) Surge elite 1.22x speed parity via both name ('疾袭...') and eliteAffix === 'surge'
      const baseSkitterSpeed = bot.estimateAsherWorldSpeed(
        makeAsher({ id: 4760, kind: 'flare-skitter', name: '燃爆疾虫', simY: 300 }),
        [],
      );
      const namedSurgeSkitterSpeed = bot.estimateAsherWorldSpeed(
        makeAsher({ id: 4761, kind: 'flare-skitter', name: '疾袭燃爆疾虫', simY: 300 }),
        [],
      );
      const affixSurgeSkitter = {
        ...makeAsher({ id: 4762, kind: 'flare-skitter', name: '燃爆疾虫', simY: 300 }),
        eliteAffix: 'surge',
      };
      const affixSurgeSkitterSpeed = bot.estimateAsherWorldSpeed(affixSurgeSkitter, []);
      expect(namedSurgeSkitterSpeed, 'named surge flare-skitter must move at base * 1.22').toBeCloseTo(
        baseSkitterSpeed * 1.22,
        4,
      );
      expect(affixSurgeSkitterSpeed, 'eliteAffix="surge" flare-skitter must move at base * 1.22').toBeCloseTo(
        baseSkitterSpeed * 1.22,
        4,
      );
      // Verify exact SSOT parity with applyEliteAffixToSpec (makeDataAsherSpec already scales by ROAD_TO_WORLD_SCALE -> 107.97)
      const ssotSurgeSpec = applyEliteAffixToSpec(makeDataAsherSpec('flare-skitter', 11), 'surge', 11);
      expect(namedSurgeSkitterSpeed).toBeCloseTo(ssotSurgeSpec.speed, 4);
      // Boss must NOT get surge 1.22x multiplier, and parked scorch-hexer stays 0
      const bossWithSurgeAffix: TelemetryAsherSnapshot & { readonly eliteAffix: string } = {
        ...makeAsher({ id: 4763, kind: 'tidebringer-ironspine', name: '疾袭铁脊', isBoss: true, simY: 300 }),
        eliteAffix: 'surge',
      };
      expect(bot.estimateAsherWorldSpeed(bossWithSurgeAffix, [])).toBeCloseTo(28, 4);
      expect(
        bot.estimateAsherWorldSpeed(
          makeAsher({ id: 4764, kind: 'scorch-hexer', name: '疾袭炙喉热蚀', simY: 420 }),
          [],
        ),
      ).toBe(0);

      // (b) Empty-road (hasEngageable=false) decays gearshiftSameTierFireTicks in parity with AshtideScene.computeHoldFire() & stepSim
      const sim = createSimState(20261206, {
        ...turretDefToCreateSimOptions(TURRET_BY_ID.ashrain),
        enableUpgrades: false,
        maxHp: 2000,
        upgradeCards: ALL_IMPLEMENTED_UPGRADE_CARDS,
      });
      sim.tide = 10;
      expect(applyUpgradeCard(sim, 'chassis-gearshift-surge', ALL_IMPLEMENTED_UPGRADE_CARDS)).toBe(true);
      const target = spawnAsherFromSpec(sim, makeDataAsherSpec('slag-carapace', 10), TURRET_X, [], 420);
      target.hp = 5_000_000;
      target.speed = 0;

      const ctrl = bot.createControllerState();
      const cards = ['chassis-gearshift-surge'] as const;
      // Phase 1: 80 ticks of active engageable combat -> both sim and bot accumulate sameTierFiringTicks
      for (let t = 0; t < 80; t += 1) {
        bot.decideThrottleAction(
          'tactical',
          'ashrain',
          {
            tick: sim.tick,
            tide: sim.tide,
            hitstopMs: 0,
            hp: sim.hp,
            maxHp: sim.maxHp,
            hasEngageable: true,
            ashers: [makeAsher({ id: target.id, kind: target.kind, simX: target.x, simY: target.y, hp: target.hp, maxHp: target.maxHp })],
            turret: {
              heat: sim.turret.heat,
              maxHeat: sim.turret.spec.maxHeat,
              overheated: sim.turret.overheated,
              throttleTier: 1,
              inRedlineZone: sim.turret.inRedlineZone,
            },
          },
          ctrl,
          cards,
        );
        stepSim(sim, { aimX: TURRET_X, aimY: 420, holdFire: true, throttleTier: 1 });
      }
      const peakBotTicks = ctrl.gearshiftSameTierFireTicks;
      const peakSimTicks = sim.expansionMods?.sameTierFiringTicks ?? 0;
      expect(peakBotTicks).toBeGreaterThanOrEqual(70);
      expect(peakSimTicks).toBeGreaterThanOrEqual(70);

      // Phase 2: 90 ticks of empty road (hasEngageable=false, matching AshtideScene.computeHoldFire() -> holdFire:false)
      sim.ashers.length = 0;
      for (let t = 0; t < 90; t += 1) {
        bot.decideThrottleAction(
          'tactical',
          'ashrain',
          {
            tick: sim.tick,
            tide: sim.tide,
            hitstopMs: 0,
            hp: sim.hp,
            maxHp: sim.maxHp,
            hasEngageable: false,
            ashers: [],
            turret: {
              heat: sim.turret.heat,
              maxHeat: sim.turret.spec.maxHeat,
              overheated: sim.turret.overheated,
              throttleTier: 1,
              inRedlineZone: sim.turret.inRedlineZone,
            },
          },
          ctrl,
          cards,
        );
        stepSim(sim, { aimX: TURRET_X, aimY: 420, holdFire: false, throttleTier: 1 });
      }
      expect(
        sim.expansionMods?.sameTierFiringTicks ?? 999,
        'real stepSim must decay sameTierFiringTicks to 0 over 90 empty-road ticks',
      ).toBe(0);
      expect(
        ctrl.gearshiftSameTierFireTicks,
        'bot controller must decay gearshiftSameTierFireTicks to 0 on hasEngageable=false (parity with AshtideScene.computeHoldFire)',
      ).toBe(0);
    });
  });

  describe('39. R47-D Dynamic SSOT cardExcludedTurrets & #07 Cold-Bore HotThreshold Decoupling (R47-D)', () => {
    const CANONICAL_TURRET_IDS: readonly TurretId[] = [
      'ashlance',
      'ashrain',
      'cinderlob',
      'mawbore',
      'ridgebreaker',
      'tidereel',
    ];

    it('[R47-D] derives canonical cardExcludedTurrets 1:1 from ALL_UPGRADE_CARDS matching readLiveBotCardConstants and live runtime', () => {
      const fullCatalog = [...ALL_UPGRADE_CARDS, ...BATCH3A_EXPANSION_CARDS, ...BATCH3B_EXPANSION_CARDS];
      const catalogExcluded = buildCardExcludedTurretsMap(fullCatalog);
      const baseCatalogExcluded = buildCardExcludedTurretsMap(ALL_UPGRADE_CARDS);
      const liveConsts = readLiveBotCardConstants();
      const liveBot = createBotPolicyRuntime(liveConsts);
      const defaultBot = createBotPolicyRuntime();

      expect(Object.keys(liveConsts).sort()).toEqual(Object.keys(liveBot.CARD_CONSTANTS).sort());
      expect(liveConsts.cardExcludedTurrets).toEqual(catalogExcluded);
      expect(liveBot.CARD_CONSTANTS.cardExcludedTurrets).toEqual(catalogExcluded);
      for (const [cardId, turrets] of Object.entries(baseCatalogExcluded)) {
        expect(liveConsts.cardExcludedTurrets[cardId]).toEqual(turrets);
      }

      // Sorted-key, sorted/deduplicated canonical turret-ID invariants across both live and fallback maps
      for (const excludedMap of [catalogExcluded, defaultBot.CARD_CONSTANTS.cardExcludedTurrets] as const) {
        const keys = Object.keys(excludedMap);
        expect(keys).toEqual([...keys].sort());
        expect(keys.length).toBeGreaterThanOrEqual(23);
        for (const cardId of keys) {
          const turrets = excludedMap[cardId] ?? [];
          expect(turrets.length, `${cardId} excludedTurrets must be non-empty`).toBeGreaterThan(0);
          expect(turrets, `${cardId} excludedTurrets must be sorted`).toEqual([...turrets].sort());
          expect(new Set(turrets).size, `${cardId} excludedTurrets must be deduplicated`).toBe(turrets.length);
          for (const tid of turrets) {
            expect(CANONICAL_TURRET_IDS, `${cardId} excluded turret ${tid} must be canonical`).toContain(tid);
          }
        }
      }

      // Every live SSOT excluded pair must lose to the 10-pt sentinel survival-recoil-bulwark
      const ctx = { hp: 120, maxHp: 120, tide: 10, appliedCardIds: [] as string[] };
      for (const [cardId, turrets] of Object.entries(catalogExcluded)) {
        for (const tid of turrets) {
          expect(
            liveBot.selectUpgradeChoiceIndex(
              'tactical',
              tid,
              [
                { id: cardId, name: cardId, kind: 'rule_card' },
                { id: 'survival-recoil-bulwark', name: '静默自修', kind: 'rule_card' },
              ],
              ctx,
            ),
            `liveBot must reject SSOT excluded ${cardId} on ${tid} (5 < 10)`,
          ).toBe(1);
        }
      }
    });

    it('[R47-D] honors deeply-frozen synthetic/future cardExcludedTurrets (#07->cinderlob, #09->mawbore, #12->tidereel, #20->cinderlob) with score=5 and zero input mutation', () => {
      // Deeply frozen unsorted/duplicate synthetic map simulating Commit 5E/5F & Batch 3A updates
      const syntheticExcluded: Readonly<Record<string, readonly TurretId[]>> = Object.freeze({
        'chassis-cold-bore-chamber': Object.freeze(['cinderlob', 'cinderlob'] as const),
        'chassis-alternating-barrels': Object.freeze(['ridgebreaker', 'mawbore', 'ashrain'] as const),
        'ballistics-sniper-horizon': Object.freeze(['tidereel', 'mawbore', 'cinderlob'] as const),
        'tide-glass-bounty': Object.freeze(['ridgebreaker', 'cinderlob'] as const),
      });
      const baselineBot = createBotPolicyRuntime({
        ...readLiveBotCardConstants(),
        cardExcludedTurrets: {},
      });
      const syntheticBot = createBotPolicyRuntime({
        ...readLiveBotCardConstants(),
        cardExcludedTurrets: syntheticExcluded,
      });
      const ctx = { hp: 120, maxHp: 120, tide: 10, appliedCardIds: [] as string[] };

      // Non-vacuous controls (without exclusion, #09/#12/#20 all beat 10-pt sentinel; #07 ties 8 vs 8-pt taxed #36 and wins slot 0)
      expect(
        baselineBot.selectUpgradeChoiceIndex(
          'tactical',
          'mawbore',
          [
            { id: 'chassis-alternating-barrels', name: '交替极性膛', kind: 'rule_card' },
            { id: 'survival-recoil-bulwark', name: '静默自修', kind: 'rule_card' },
          ],
          ctx,
        ),
      ).toBe(0);
      expect(
        baselineBot.selectUpgradeChoiceIndex(
          'tactical',
          'tidereel',
          [
            { id: 'ballistics-sniper-horizon', name: '远界惯性', kind: 'rule_card' },
            { id: 'survival-recoil-bulwark', name: '静默自修', kind: 'rule_card' },
          ],
          ctx,
        ),
      ).toBe(0);
      expect(
        baselineBot.selectUpgradeChoiceIndex(
          'tactical',
          'cinderlob',
          [
            { id: 'tide-glass-bounty', name: '薄壳死斗', kind: 'rule_card' },
            { id: 'survival-recoil-bulwark', name: '静默自修', kind: 'rule_card' },
          ],
          ctx,
        ),
      ).toBe(0);
      const threeTaxCtx = {
        ...ctx,
        appliedCardIds: [
          'ballistics-arc-conductor',
          'ballistics-gravity-tether',
          'ballistics-shrapnel-deathburst',
        ],
      };
      expect(
        baselineBot.selectUpgradeChoiceIndex(
          'tactical',
          'cinderlob',
          [
            { id: 'chassis-cold-bore-chamber', name: '冷膛首弹', kind: 'rule_card' },
            { id: 'ballistics-ember-detonator', name: '余烬引爆', kind: 'rule_card' },
          ],
          threeTaxCtx,
        ),
        'unexcluded #07 (score 8) ties 3-tax #36 (score 8) and keeps slot 0',
      ).toBe(0);

      // With synthetic cardExcludedTurrets injected, ALL 4 immediately drop to score 5 (< 10 and < 8)!
      expect(
        syntheticBot.selectUpgradeChoiceIndex(
          'tactical',
          'cinderlob',
          [
            { id: 'chassis-cold-bore-chamber', name: '冷膛首弹', kind: 'rule_card' },
            { id: 'ballistics-ember-detonator', name: '余烬引爆', kind: 'rule_card' },
          ],
          threeTaxCtx,
        ),
        'synthetic excluded #07 on cinderlob must drop from 8 to 5 (< 8-pt taxed #36)',
      ).toBe(1);
      expect(
        syntheticBot.selectUpgradeChoiceIndex(
          'tactical',
          'cinderlob',
          [
            { id: 'chassis-cold-bore-chamber', name: '冷膛首弹', kind: 'rule_card' },
            { id: 'survival-recoil-bulwark', name: '静默自修', kind: 'rule_card' },
          ],
          ctx,
        ),
      ).toBe(1);
      expect(
        syntheticBot.selectUpgradeChoiceIndex(
          'tactical',
          'mawbore',
          [
            { id: 'chassis-alternating-barrels', name: '交替极性膛', kind: 'rule_card' },
            { id: 'survival-recoil-bulwark', name: '静默自修', kind: 'rule_card' },
          ],
          ctx,
        ),
      ).toBe(1);
      expect(
        syntheticBot.selectUpgradeChoiceIndex(
          'tactical',
          'tidereel',
          [
            { id: 'ballistics-sniper-horizon', name: '远界惯性', kind: 'rule_card' },
            { id: 'survival-recoil-bulwark', name: '静默自修', kind: 'rule_card' },
          ],
          ctx,
        ),
      ).toBe(1);
      expect(
        syntheticBot.selectUpgradeChoiceIndex(
          'tactical',
          'cinderlob',
          [
            { id: 'tide-glass-bounty', name: '薄壳死斗', kind: 'rule_card' },
            { id: 'survival-recoil-bulwark', name: '静默自修', kind: 'rule_card' },
          ],
          ctx,
        ),
      ).toBe(1);

      // Caller object remained untouched (still unsorted/duplicate) while runtime stored canonical sorted/deduped map
      expect(syntheticExcluded['chassis-cold-bore-chamber']).toEqual(['cinderlob', 'cinderlob']);
      expect(syntheticExcluded['ballistics-sniper-horizon']).toEqual(['tidereel', 'mawbore', 'cinderlob']);
      expect(syntheticBot.CARD_CONSTANTS.cardExcludedTurrets).toEqual({
        'ballistics-sniper-horizon': ['cinderlob', 'mawbore', 'tidereel'],
        'chassis-alternating-barrels': ['ashrain', 'mawbore', 'ridgebreaker'],
        'chassis-cold-bore-chamber': ['cinderlob'],
        'tide-glass-bounty': ['cinderlob', 'ridgebreaker'],
      });

      // Pure buildCardExcludedTurretsMap derives canonical map on deeply-frozen future Batch 3A catalog
      const futureCatalog = Object.freeze([
        Object.freeze({
          id: 'future-batch3a-beta',
          draftPolicy: Object.freeze({ excludedTurrets: Object.freeze(['tidereel', 'ashrain', 'tidereel']) }),
        }),
        Object.freeze({
          id: 'future-batch3a-alpha',
          draftPolicy: Object.freeze({ excludedTurrets: Object.freeze(['cinderlob']) }),
        }),
        Object.freeze({ id: 'future-batch3a-universal', draftPolicy: Object.freeze({}) }),
      ]);
      expect(buildCardExcludedTurretsMap(futureCatalog)).toEqual({
        'future-batch3a-alpha': ['cinderlob'],
        'future-batch3a-beta': ['ashrain', 'tidereel'],
      });
    });

    it('[R47-D] hardens buildCardExcludedTurretsMap and normalizeCardExcludedTurrets against empty maps, prototype keys, whitespace IDs, invalid turrets, and non-strings', () => {
      // (a) Explicit empty cardExcludedTurrets: {} stays empty (does NOT silently retain DEFAULT_CARD_EXCLUDED_TURRETS)
      const emptyBot = createBotPolicyRuntime({ cardExcludedTurrets: {} });
      expect(emptyBot.CARD_CONSTANTS.cardExcludedTurrets).toEqual({});
      expect(Object.keys(emptyBot.CARD_CONSTANTS.cardExcludedTurrets)).toEqual([]);
      expect(
        emptyBot.selectUpgradeChoiceIndex(
          'tactical',
          'cinderlob',
          [
            { id: 'ballistics-casing-bypass', name: '穿罩破壳弹', kind: 'rule_card' },
            { id: 'survival-recoil-bulwark', name: '静默自修', kind: 'rule_card' },
          ],
          { hp: 120, maxHp: 120, tide: 10, appliedCardIds: [] },
        ),
        'explicit empty cardExcludedTurrets must not silently retain default #31 cinderlob exclusion',
      ).toBe(0);

      // (b) Prototype keys, whitespace-blank IDs, invalid turret IDs, and non-strings in normalizeCardExcludedTurrets
      const hostileExcluded = JSON.parse(
        JSON.stringify({
          ['__proto__']: ['cinderlob'],
          constructor: ['cinderlob'],
          prototype: ['cinderlob'],
          toString: ['cinderlob'],
          valueOf: ['cinderlob'],
          hasOwnProperty: ['cinderlob'],
          '': ['cinderlob'],
          '   ': ['cinderlob'],
          '\t': ['cinderlob'],
          'card-only-invalid-turrets': [
            'unknown-turret',
            'ASHRAIN',
            ' cinderlob ',
            '',
            '   ',
            123,
            null,
            true,
            '__proto__',
            'constructor',
            'toString',
          ],
          'card-mixed-valid': [
            'tidereel',
            'bogus',
            42,
            null,
            false,
            '__proto__',
            'ashrain',
            'tidereel',
            '  ',
          ],
        }),
      ) as Readonly<Record<string, readonly TurretId[]>>;
      expect(
        Object.prototype.hasOwnProperty.call(hostileExcluded, '__proto__'),
        'hostileExcluded test fixture must genuinely carry own __proto__ key (non-vacuous)',
      ).toBe(true);

      const hardenedBot = createBotPolicyRuntime({ cardExcludedTurrets: hostileExcluded });
      const normalized = hardenedBot.CARD_CONSTANTS.cardExcludedTurrets;
      expect(normalized).toEqual({
        'card-mixed-valid': ['ashrain', 'tidereel'],
      });
      expect(typeof normalized.toString).toBe('function');
      expect(() => String(normalized)).not.toThrow();
      for (const protoKey of ['__proto__', 'constructor', 'prototype', 'toString', 'valueOf', 'hasOwnProperty'] as const) {
        expect(Object.prototype.hasOwnProperty.call(normalized, protoKey)).toBe(false);
      }

      // (c) Identical hardening in buildCardExcludedTurretsMap
      const hostileCatalog = JSON.parse(
        JSON.stringify([
          { id: '__proto__', draftPolicy: { excludedTurrets: ['cinderlob'] } },
          { id: 'constructor', draftPolicy: { excludedTurrets: ['cinderlob'] } },
          { id: 'prototype', draftPolicy: { excludedTurrets: ['cinderlob'] } },
          { id: 'toString', draftPolicy: { excludedTurrets: ['cinderlob'] } },
          { id: 'valueOf', draftPolicy: { excludedTurrets: ['cinderlob'] } },
          { id: 'hasOwnProperty', draftPolicy: { excludedTurrets: ['cinderlob'] } },
          { id: '', draftPolicy: { excludedTurrets: ['cinderlob'] } },
          { id: '   ', draftPolicy: { excludedTurrets: ['cinderlob'] } },
          { id: '\t', draftPolicy: { excludedTurrets: ['cinderlob'] } },
          { id: 'card-invalid-only', draftPolicy: { excludedTurrets: ['fake', 'MAWBORE', '', 99, null] } },
          { id: 'card-empty', draftPolicy: { excludedTurrets: [] } },
          {
            id: 'card-clean',
            draftPolicy: {
              excludedTurrets: ['ridgebreaker', 'invalid', 7, null, true, 'ashlance', 'ridgebreaker', '__proto__'],
            },
          },
        ]),
      ) as Parameters<typeof buildCardExcludedTurretsMap>[0];
      const builtMap = buildCardExcludedTurretsMap(hostileCatalog);
      expect(builtMap).toEqual({
        'card-clean': ['ashlance', 'ridgebreaker'],
      });
      expect(typeof builtMap.toString).toBe('function');
      for (const protoKey of ['__proto__', 'constructor', 'prototype', 'toString', 'valueOf', 'hasOwnProperty'] as const) {
        expect(Object.prototype.hasOwnProperty.call(builtMap, protoKey)).toBe(false);
      }
    });

    it('[R47-D] supports simulated #07 coldBoreHotThreshold=55 (Commit 5E) and compiles cleanly in blank VM with 24 CARD_CONSTANTS keys', () => {
      const liveConsts = readLiveBotCardConstants();
      const coldBore55Bot = createBotPolicyRuntime({
        ...liveConsts,
        coldBoreHotThreshold: 55,
      });
      expect(coldBore55Bot.CARD_CONSTANTS.coldBoreHotThreshold).toBe(55);
      expect(coldBore55Bot.COLD_BORE_CONSTANTS.coldBoreHotThreshold).toBe(55);

      const breachAsher = [makeAsher({ id: 4790, kind: 'ash-dragger', simX: TURRET_X, simY: 720 })];
      const safeAsher = [makeAsher({ id: 4791, kind: 'ash-dragger', simX: TURRET_X, simY: 400 })];

      // At hotThreshold=55, emergency ceiling = 0.55 - 0.015 = 0.535:
      // heatRatio=0.53 (< 0.535) fires during breach; heatRatio=0.54 (>= 0.535) holds fire!
      expect(
        coldBore55Bot.decideThrottleAction(
          'tactical',
          'ashrain',
          {
            tick: 200,
            tide: 8,
            hitstopMs: 0,
            hp: 116,
            maxHp: 116,
            hasEngageable: true,
            ashers: breachAsher,
            turret: { heat: 53, maxHeat: 100, overheated: false, throttleTier: 0, inRedlineZone: false },
          },
          coldBore55Bot.createControllerState(),
          ['chassis-cold-bore-chamber'],
        ).holdFire,
        'coldBoreHotThreshold=55 must allow breach firing at heatRatio=0.53 (< 0.535)',
      ).toBe(false);
      expect(
        coldBore55Bot.decideThrottleAction(
          'tactical',
          'ashrain',
          {
            tick: 200,
            tide: 8,
            hitstopMs: 0,
            hp: 116,
            maxHp: 116,
            hasEngageable: true,
            ashers: breachAsher,
            turret: { heat: 54, maxHeat: 100, overheated: false, throttleTier: 0, inRedlineZone: false },
          },
          coldBore55Bot.createControllerState(),
          ['chassis-cold-bore-chamber'],
        ).holdFire,
        'coldBoreHotThreshold=55 must hold fire at heatRatio=0.54 (>= 0.535) even during breach',
      ).toBe(true);
      expect(
        coldBore55Bot.decideThrottleAction(
          'tactical',
          'ashrain',
          {
            tick: 200,
            tide: 8,
            hitstopMs: 0,
            hp: 116,
            maxHp: 116,
            hasEngageable: true,
            ashers: safeAsher,
            turret: { heat: 53, maxHeat: 100, overheated: false, throttleTier: 0, inRedlineZone: false },
          },
          coldBore55Bot.createControllerState(),
          ['chassis-cold-bore-chamber'],
        ).holdFire,
        'coldBoreHotThreshold=55 must still hold fire at heatRatio=0.53 without breach emergency',
      ).toBe(true);

      // Blank-VM zero-free-variable compilation proof with full CARD_CONSTANTS key-set parity (default & injected)
      const vmFactory = new Script(`(${createBotPolicyRuntime.toString()})`).runInContext(
        createContext({}),
      ) as typeof createBotPolicyRuntime;
      const vmDefaultBot = vmFactory();
      expect(Object.keys(vmDefaultBot.CARD_CONSTANTS).sort()).toEqual(Object.keys(liveConsts).sort());

      const vmInjectedBot = vmFactory({
        ...liveConsts,
        coldBoreHotThreshold: 55,
        cardExcludedTurrets: { 'ballistics-sniper-horizon': ['tidereel'] },
      });
      expect(Object.keys(vmInjectedBot.CARD_CONSTANTS).sort()).toEqual(Object.keys(liveConsts).sort());
      expect(vmInjectedBot.CARD_CONSTANTS.coldBoreHotThreshold).toBe(55);
      expect(vmInjectedBot.CARD_CONSTANTS.cardExcludedTurrets).toEqual({
        'ballistics-sniper-horizon': ['tidereel'],
      });
      expect(
        vmInjectedBot.selectUpgradeChoiceIndex(
          'tactical',
          'tidereel',
          [
            { id: 'ballistics-sniper-horizon', name: '远界惯性', kind: 'rule_card' },
            { id: 'survival-recoil-bulwark', name: '静默自修', kind: 'rule_card' },
          ],
          { hp: 120, maxHp: 120, tide: 10, appliedCardIds: [] },
        ),
        'blank-VM bot must honor injected cardExcludedTurrets (#12 on tidereel -> score 5 < 10)',
      ).toBe(1);
    });
  });

  describe('40. R48-A Bot Realism (Commit E5 Scorch-Wake + Frontline Pacing)', () => {
    const ALL_SIX_TURRETS: readonly TurretId[] = [
      'ashrain',
      'ashlance',
      'tidereel',
      'mawbore',
      'ridgebreaker',
      'cinderlob',
    ];

    it('[R48-A1] handles Commit E5 kiln-ram-scorch-wake & E9 cinder-dart-scorch-wake (dynamic SSOT speed, +12 breach heat, aim priority) with 0 overheats across all 6 turrets under 1-tick lag', () => {
      const liveConsts = readLiveBotCardConstants();
      const bot = createBotPolicyRuntime(liveConsts);

      // (a) estimateAsherWorldSpeed honors dynamic SSOT scorchWakeSpeedMult on E5 kiln-ram & E9 cinder-dart (un-enraged & enraged, name & eliteAffix, non-Boss only)
      const ssotScorchSpec = applyEliteAffixToSpec(
        makeDataAsherSpec('kiln-ram', 13),
        'scorch-wake',
        13,
      );
      const ssotScorchDartSpec = applyEliteAffixToSpec(
        makeDataAsherSpec('cinder-dart', 14),
        'scorch-wake',
        14,
      );
      const baseRamSpeed = bot.estimateAsherWorldSpeed(
        makeAsher({ id: 4801, kind: 'kiln-ram', name: '焦炉撞角', hp: 220, maxHp: 220, simY: 400 }),
        [],
      );
      const namedScorchRamSpeed = bot.estimateAsherWorldSpeed(
        makeAsher({ id: 4802, kind: 'kiln-ram', name: '灼尾·焦炉撞角', hp: 268, maxHp: 268, simY: 400 }),
        [],
      );
      const affixScorchRam: TelemetryAsherSnapshot & { readonly eliteAffix: string } = {
        ...makeAsher({ id: 4803, kind: 'kiln-ram', name: '焦炉撞角', hp: 268, maxHp: 268, simY: 400 }),
        eliteAffix: 'scorch-wake',
      };
      const enragedScorchRamSpeed = bot.estimateAsherWorldSpeed(
        makeAsher({ id: 4804, kind: 'kiln-ram', name: '灼尾·焦炉撞角', hp: 100, maxHp: 268, simY: 400 }),
        [],
      );
      const baseDartSpeed = bot.estimateAsherWorldSpeed(
        makeAsher({ id: 4806, kind: 'cinder-dart', name: '掠灰疾足', hp: 24, maxHp: 24, simY: 400 }),
        [],
      );
      const namedScorchDartSpeed = bot.estimateAsherWorldSpeed(
        makeAsher({ id: 4807, kind: 'cinder-dart', name: '灼尾·掠灰疾足', hp: 30, maxHp: 30, simY: 400 }),
        [],
      );
      const bossWithScorchAffix: TelemetryAsherSnapshot & { readonly eliteAffix: string } = {
        ...makeAsher({
          id: 4805,
          kind: 'tidebringer-ironspine',
          name: '灼尾·铁脊执潮者',
          isBoss: true,
          formIndex: 1,
          simY: 360,
        }),
        eliteAffix: 'scorch-wake',
      };

      expect(
        namedScorchRamSpeed,
        `named scorch-wake kiln-ram speed must equal base * ${liveConsts.scorchWakeSpeedMult}`,
      ).toBeCloseTo(baseRamSpeed * liveConsts.scorchWakeSpeedMult, 4);
      expect(namedScorchRamSpeed, 'scorch-wake kiln-ram speed must match SSOT applyEliteAffixToSpec').toBeCloseTo(
        ssotScorchSpec.speed,
        4,
      );
      expect(
        bot.estimateAsherWorldSpeed(affixScorchRam, []),
        `eliteAffix="scorch-wake" must equal base * ${liveConsts.scorchWakeSpeedMult}`,
      ).toBeCloseTo(baseRamSpeed * liveConsts.scorchWakeSpeedMult, 4);
      expect(
        enragedScorchRamSpeed,
        `enraged scorch-wake kiln-ram must stack 2.2x * ${liveConsts.scorchWakeSpeedMult}x`,
      ).toBeCloseTo(baseRamSpeed * 2.2 * liveConsts.scorchWakeSpeedMult, 4);
      expect(
        namedScorchDartSpeed,
        `scorch-wake cinder-dart speed must equal base * ${liveConsts.scorchWakeSpeedMult} (104.16)`,
      ).toBeCloseTo(baseDartSpeed * liveConsts.scorchWakeSpeedMult, 4);
      expect(namedScorchDartSpeed, 'scorch-wake cinder-dart speed must match SSOT applyEliteAffixToSpec').toBeCloseTo(
        ssotScorchDartSpec.speed,
        4,
      );
      expect(bot.estimateAsherWorldSpeed(bossWithScorchAffix, []), 'Boss must NOT inherit scorch-wake speed mult').toBeCloseTo(
        28,
        4,
      );

      // (b) Near-wall scorch-wake (simY >= 580) outscores an equivalent non-elite kiln-ram across ALL 6 turrets
      const regularRam = makeAsher({
        id: 4810,
        kind: 'kiln-ram',
        name: '焦炉撞角',
        simX: TURRET_X - 95,
        simY: 600,
        hp: 250,
        maxHp: 250,
        radius: 18,
      });
      const scorchWakeRam = makeAsher({
        id: 4811,
        kind: 'kiln-ram',
        name: '灼尾·焦炉撞角',
        simX: TURRET_X + 95,
        simY: 600,
        hp: 250,
        maxHp: 250,
        radius: 18,
      });
      for (const tid of ALL_SIX_TURRETS) {
        const aim = bot.decideAim('tactical', tid, [regularRam, scorchWakeRam], []);
        expect(
          aim.aimX,
          `${tid} must prioritize near-wall scorch-wake kiln-ram (simX=${scorchWakeRam.simX}) over equivalent non-elite kiln-ram (simX=${regularRam.simX})`,
        ).toBeGreaterThan(TURRET_X + 20);
      }

      // (c) Real 1-tick-lag stepSim trial across ALL 6 turrets (cardless) + #22 redline-governor eligible turrets:
      // approaching un-enraged and enraged kiln-ram-scorch-wake elites breach (+12 heat each) -> 0 overheats!
      const runScorchWakeBreachTrial = (
        turretId: TurretId,
        cards: readonly string[],
      ): { overheats: number; scorchBreaches: number; maxHeatObserved: number } => {
        const adapted = turretDefToCreateSimOptions(TURRET_BY_ID[turretId]);
        const sim = createSimState(20261206, {
          ...adapted,
          enableUpgrades: false,
          maxHp: adapted.maxHp * 40,
          upgradeCards: ALL_IMPLEMENTED_UPGRADE_CARDS,
        });
        sim.tide = 13;
        for (const cid of cards) {
          expect(applyUpgradeCard(sim, cid, ALL_IMPLEMENTED_UPGRADE_CARDS)).toBe(true);
        }
        // Persistent backline anchor keeps turret hot in Redline & ensures hasRemainingTideThreats === true on breach
        const anchor = spawnAsherFromSpec(sim, makeDataAsherSpec('slag-carapace', 13), TURRET_X - 70, [], 380);
        anchor.hp = 5_000_000;
        anchor.maxHp = 5_000_000;
        anchor.shield = 0;
        anchor.maxShield = 0;
        anchor.speed = 0;
        anchor.vy = 0;
        anchor.kbResist = 1;

        const ctrl = bot.createControllerState();
        let pendingAction: 'up' | 'down' | 'none' = 'none';
        let overheats = 0;
        let scorchBreaches = 0;
        let maxHeatObserved = 0;
        const scorchIds = new Set<number>();

        const spawnScorchRam = (enraged: boolean, laneX: number): void => {
          const elite = spawnAsherFromSpec(sim, ssotScorchSpec, laneX, [], 580);
          elite.maxHp = 500_000;
          elite.hp = enraged ? 220_000 : 500_000;
          elite.kbResist = 1;
          scorchIds.add(elite.id);
        };

        for (let t = 0; t < 1100; t += 1) {
          anchor.y = 380;
          anchor.hp = 5_000_000;
          if (t === 150) {
            spawnScorchRam(false, TURRET_X + 70);
          } else if (t === 700) {
            spawnScorchRam(true, TURRET_X + 70);
          }

          const ashers: TelemetryAsherSnapshot[] = [];
          for (let i = 0; i < sim.ashers.length; i += 1) {
            const a = sim.ashers[i]!;
            if (!(a.hp > 0)) continue;
            ashers.push(
              makeAsher({
                id: a.id,
                kind: a.kind,
                name: a.name,
                isBoss: a.isBoss,
                formIndex: a.formIndex,
                simX: a.x,
                simY: a.y,
                radius: a.radius,
                hp: a.hp,
                maxHp: a.maxHp,
                shield: a.shield,
              }),
            );
          }

          const aim = bot.decideAim('tactical', turretId, ashers, cards);
          const dec = bot.decideThrottleAction(
            'tactical',
            turretId,
            {
              tick: sim.tick,
              tide: sim.tide,
              hitstopMs: 0,
              hp: sim.hp,
              maxHp: sim.maxHp,
              hasEngageable: aim.hasEngageable,
              aimHoldFire: aim.holdFire,
              aimX: aim.aimX,
              aimY: aim.aimY,
              ashers,
              turret: {
                heat: sim.turret.heat,
                maxHeat: sim.turret.spec.maxHeat,
                overheated: sim.turret.overheated,
                throttleTier: sim.turret.throttleTier,
                inRedlineZone: sim.turret.inRedlineZone,
              },
            },
            ctrl,
            cards,
          );

          const tierToApply = (
            pendingAction === 'up'
              ? Math.min(3, sim.turret.throttleTier + 1)
              : pendingAction === 'down'
                ? Math.max(0, sim.turret.throttleTier - 1)
                : sim.turret.throttleTier
          ) as 0 | 1 | 2 | 3;
          pendingAction = dec.action;

          const wasOh = sim.turret.overheated;
          const prevBreaches = sim.tideState.breachedInTide;
          stepSim(sim, {
            aimX: aim.aimX,
            aimY: aim.aimY,
            holdFire: !(dec.holdFire || aim.holdFire),
            throttleTier: tierToApply,
          });
          if (sim.tideState.breachedInTide > prevBreaches) {
            scorchBreaches += sim.tideState.breachedInTide - prevBreaches;
          }
          if (sim.turret.heat > maxHeatObserved) {
            maxHeatObserved = sim.turret.heat;
          }
          if (!wasOh && sim.turret.overheated) {
            overheats += 1;
          }
        }
        return { overheats, scorchBreaches, maxHeatObserved };
      };

      for (const tid of ALL_SIX_TURRETS) {
        const res = runScorchWakeBreachTrial(tid, []);
        expect(res.scorchBreaches, `${tid} (cardless) trial must register >=2 real scorch-wake breaches`).toBeGreaterThanOrEqual(2);
        expect(res.overheats, `${tid} (cardless) must achieve 0 overheats across kiln-ram-scorch-wake +12 breach heat`).toBe(0);
      }

      for (const tid of ['ashrain', 'ashlance', 'tidereel'] as const) {
        const res = runScorchWakeBreachTrial(tid, ['chassis-redline-governor', 'chassis-kill-vent']);
        expect(res.scorchBreaches, `${tid}+#22+#02 trial must register >=2 real scorch-wake breaches`).toBeGreaterThanOrEqual(2);
        expect(res.overheats, `${tid}+#22+#02 must achieve 0 overheats across kiln-ram-scorch-wake +12 breach heat`).toBe(0);
      }
    });

    it('[R48-A2] enforces frontline simY>=640 shift/RMB pacing, cold same-direction >=4t shift gap, and rising-edge wall-breach RMB bypass with 0 overheats', () => {
      const bot = createBotPolicyRuntime(readLiveBotCardConstants());

      const runFrontlinePacingProbe = (
        turretId: TurretId,
        cards: readonly string[],
        includeCloseSpecial: boolean,
      ): {
        overheats: number;
        totalShifts: number;
        maxShiftsIn1Sec: number;
        minOppositeShiftGapTicks: number;
        oppositeShiftCount: number;
        minSameDirShiftGapTicks: number;
        coldSameDirShiftCount: number;
        minColdSameDirShiftGapTicks: number;
        totalHoldPulses: number;
        oneTickHoldPulses: number;
        shortHoldPulseRatio: number;
      } => {
        const adapted = turretDefToCreateSimOptions(TURRET_BY_ID[turretId]);
        const sim = createSimState(20261206, {
          ...adapted,
          enableUpgrades: false,
          maxHp: adapted.maxHp * 20,
          upgradeCards: ALL_IMPLEMENTED_UPGRADE_CARDS,
        });
        sim.tide = 13;
        for (const cid of cards) {
          expect(applyUpgradeCard(sim, cid, ALL_IMPLEMENTED_UPGRADE_CARDS)).toBe(true);
        }
        const frontline = spawnAsherFromSpec(sim, makeDataAsherSpec('slag-carapace', 13), TURRET_X, [], 650);
        frontline.hp = 5_000_000;
        frontline.maxHp = 5_000_000;
        frontline.shield = 0;
        frontline.maxShield = 0;
        frontline.speed = 0;
        frontline.vy = 0;
        frontline.kbResist = 1;

        let enragedRam: (typeof sim.ashers)[number] | null = null;
        if (includeCloseSpecial) {
          enragedRam = spawnAsherFromSpec(sim, makeDataAsherSpec('kiln-ram', 13), TURRET_X + 60, [], 650);
          enragedRam.maxHp = 5_000_000;
          enragedRam.hp = 2_000_000;
          enragedRam.speed = 0;
          enragedRam.vy = 0;
          enragedRam.kbResist = 1;
        }

        const ctrl = bot.createControllerState();
        let pendingAction: 'up' | 'down' | 'none' = 'none';
        let overheats = 0;
        const shiftEvents: Array<{ tick: number; action: 'up' | 'down'; heatRatio: number }> = [];
        const holdPulseLengths: number[] = [];
        let activeHoldLen = 0;
        const totalTicks = 1800;

        for (let t = 0; t < totalTicks; t += 1) {
          frontline.y = 650;
          frontline.hp = 5_000_000;
          const ashers: TelemetryAsherSnapshot[] = [
            makeAsher({
              id: frontline.id,
              kind: frontline.kind,
              name: frontline.name,
              simX: frontline.x,
              simY: frontline.y,
              hp: frontline.hp,
              maxHp: frontline.maxHp,
              radius: frontline.radius,
            }),
          ];
          if (enragedRam !== null) {
            enragedRam.y = 650;
            enragedRam.hp = 2_000_000;
            ashers.push(
              makeAsher({
                id: enragedRam.id,
                kind: enragedRam.kind,
                name: enragedRam.name,
                simX: enragedRam.x,
                simY: enragedRam.y,
                hp: enragedRam.hp,
                maxHp: enragedRam.maxHp,
                radius: enragedRam.radius,
              }),
            );
          }

          const heatRatioNow = sim.turret.heat / sim.turret.spec.maxHeat;
          const dec = bot.decideThrottleAction(
            'tactical',
            turretId,
            {
              tick: sim.tick,
              tide: sim.tide,
              hitstopMs: 0,
              hp: sim.hp,
              maxHp: sim.maxHp,
              hasEngageable: true,
              aimX: TURRET_X,
              aimY: 650,
              ashers,
              turret: {
                heat: sim.turret.heat,
                maxHeat: sim.turret.spec.maxHeat,
                overheated: sim.turret.overheated,
                throttleTier: sim.turret.throttleTier,
                inRedlineZone: sim.turret.inRedlineZone,
              },
            },
            ctrl,
            cards,
          );
          if (dec.action === 'up' || dec.action === 'down') {
            shiftEvents.push({ tick: t, action: dec.action, heatRatio: heatRatioNow });
          }
          if (dec.holdFire) {
            activeHoldLen += 1;
          } else if (activeHoldLen > 0) {
            holdPulseLengths.push(activeHoldLen);
            activeHoldLen = 0;
          }

          const tierToApply = (
            pendingAction === 'up'
              ? Math.min(3, sim.turret.throttleTier + 1)
              : pendingAction === 'down'
                ? Math.max(0, sim.turret.throttleTier - 1)
                : sim.turret.throttleTier
          ) as 0 | 1 | 2 | 3;
          pendingAction = dec.action;

          const wasOh = sim.turret.overheated;
          stepSim(sim, {
            aimX: TURRET_X,
            aimY: 650,
            holdFire: !dec.holdFire,
            throttleTier: tierToApply,
          });
          if (!wasOh && sim.turret.overheated) overheats += 1;
        }
        // Only count right-censored end-of-loop active hold if it already cleared the 4t dwell floor
        // (an in-progress hold starting on the final tick is truncated, not a 1-tick micro-flicker).
        if (activeHoldLen >= 4) holdPulseLengths.push(activeHoldLen);

        let maxShiftsIn1Sec = 0;
        for (let i = 0; i < shiftEvents.length; i += 1) {
          let count = 0;
          for (let j = i; j < shiftEvents.length && shiftEvents[j]!.tick - shiftEvents[i]!.tick < 60; j += 1) {
            count += 1;
          }
          if (count > maxShiftsIn1Sec) maxShiftsIn1Sec = count;
        }

        let minOppositeShiftGapTicks = Infinity;
        let oppositeShiftCount = 0;
        let minSameDirShiftGapTicks = Infinity;
        let coldSameDirShiftCount = 0;
        let minColdSameDirShiftGapTicks = Infinity;
        for (let i = 1; i < shiftEvents.length; i += 1) {
          const prev = shiftEvents[i - 1]!;
          const curr = shiftEvents[i]!;
          const gap = curr.tick - prev.tick;
          if (curr.action !== prev.action) {
            oppositeShiftCount += 1;
            if (gap < minOppositeShiftGapTicks) minOppositeShiftGapTicks = gap;
          } else {
            if (gap < minSameDirShiftGapTicks) minSameDirShiftGapTicks = gap;
            if (curr.heatRatio < 0.55) {
              coldSameDirShiftCount += 1;
              if (gap < minColdSameDirShiftGapTicks) minColdSameDirShiftGapTicks = gap;
            }
          }
        }

        const oneTickHoldPulses = holdPulseLengths.filter((len) => len === 1).length;
        const shortHoldPulses = holdPulseLengths.filter((len) => len <= 2).length;
        const shortHoldPulseRatio =
          holdPulseLengths.length > 0 ? shortHoldPulses / holdPulseLengths.length : 0;

        return {
          overheats,
          totalShifts: shiftEvents.length,
          maxShiftsIn1Sec,
          minOppositeShiftGapTicks,
          oppositeShiftCount,
          minSameDirShiftGapTicks,
          coldSameDirShiftCount,
          minColdSameDirShiftGapTicks,
          totalHoldPulses: holdPulseLengths.length,
          oneTickHoldPulses,
          shortHoldPulseRatio,
        };
      };

      const frontlineCases: ReadonlyArray<{
        readonly label: string;
        readonly turretId: TurretId;
        readonly cards: readonly string[];
        readonly includeCloseSpecial: boolean;
      }> = [
        {
          label: 'ashrain+#22+#02+#21 frontline+enraged-ram',
          turretId: 'ashrain',
          cards: ['chassis-redline-governor', 'chassis-kill-vent', 'chassis-gearshift-surge'],
          includeCloseSpecial: true,
        },
        {
          label: 'ashlance+#22+#02+#55 frontline',
          turretId: 'ashlance',
          cards: ['chassis-redline-governor', 'chassis-kill-vent', 'chassis-shoulder-autocannon'],
          includeCloseSpecial: false,
        },
        {
          label: 'cinderlob cardless frontline+enraged-ram',
          turretId: 'cinderlob',
          cards: [],
          includeCloseSpecial: true,
        },
      ];

      for (const tc of frontlineCases) {
        const res = runFrontlinePacingProbe(tc.turretId, tc.cards, tc.includeCloseSpecial);
        expect(res.overheats, `${tc.label}: must maintain 0 overheats`).toBe(0);
        expect(res.totalShifts, `${tc.label}: must execute non-vacuous shifts`).toBeGreaterThan(0);
        expect(res.maxShiftsIn1Sec, `${tc.label}: must not burst >=4 shifts/sec on frontline`).toBeLessThanOrEqual(3);
        expect(res.oppositeShiftCount, `${tc.label}: must execute opposite-direction shifts (non-vacuous)`).toBeGreaterThan(0);
        expect(Number.isFinite(res.minOppositeShiftGapTicks), `${tc.label}: opposite shift gap must be finite`).toBe(true);
        expect(res.minOppositeShiftGapTicks, `${tc.label}: opposite shift gap must stay >=12t on frontline`).toBeGreaterThanOrEqual(12);
        expect(res.coldSameDirShiftCount, `${tc.label}: must execute cold tide-start same-dir shifts (non-vacuous)`).toBeGreaterThan(0);
        expect(Number.isFinite(res.minColdSameDirShiftGapTicks), `${tc.label}: cold same-dir shift gap must be finite`).toBe(true);
        expect(res.minColdSameDirShiftGapTicks, `${tc.label}: cold tide-start same-dir gap must stay >=4t`).toBeGreaterThanOrEqual(4);
        expect(Number.isFinite(res.minSameDirShiftGapTicks), `${tc.label}: same-dir shift gap must be finite`).toBe(true);
        expect(res.minSameDirShiftGapTicks, `${tc.label}: all same-dir shift gaps must stay >=4t`).toBeGreaterThanOrEqual(4);
        expect(res.oneTickHoldPulses, `${tc.label}: must emit ZERO 1-tick RMB micro-flickers on frontline`).toBe(0);
        expect(res.shortHoldPulseRatio, `${tc.label}: <=2t RMB pulse ratio must stay <=0.10 on frontline`).toBeLessThanOrEqual(0.1);
      }

      // Deterministic unit boundary checks:
      // 1. Cold same-direction shift (<0.55 heat): blocked at 3t, allowed at 4t
      const coldCtrl = bot.createControllerState();
      const coldUp0 = bot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          tick: 10,
          tide: 10,
          hitstopMs: 0,
          hp: 120,
          maxHp: 120,
          hasEngageable: true,
          ashers: [makeAsher({ id: 4820, kind: 'slag-carapace', simX: TURRET_X, simY: 650 })],
          turret: { heat: 10, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: false },
        },
        coldCtrl,
        [],
      );
      expect(coldUp0.action).toBe('up');
      const coldUpBlocked3 = bot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          tick: 13, // 3t < 4t cold same-dir dwell
          tide: 10,
          hitstopMs: 0,
          hp: 120,
          maxHp: 120,
          hasEngageable: true,
          ashers: [makeAsher({ id: 4820, kind: 'slag-carapace', simX: TURRET_X, simY: 650 })],
          turret: { heat: 15, maxHeat: 100, overheated: false, throttleTier: 2, inRedlineZone: false },
        },
        coldCtrl,
        [],
      );
      expect(coldUpBlocked3.action, 'cold same-dir shift at 3t (<4t floor) must be held even at simY=650').toBe('none');
      const coldUpAllowed4 = bot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          tick: 14, // exact 4t floor
          tide: 10,
          hitstopMs: 0,
          hp: 120,
          maxHp: 120,
          hasEngageable: true,
          ashers: [makeAsher({ id: 4820, kind: 'slag-carapace', simX: TURRET_X, simY: 650 })],
          turret: { heat: 15, maxHeat: 100, overheated: false, throttleTier: 2, inRedlineZone: false },
        },
        coldCtrl,
        [],
      );
      expect(coldUpAllowed4.action, 'cold same-dir shift at exact 4t floor must be allowed').toBe('up');

      // 2. Sustained simY=750 wall presence does NOT oscillate RMB dwell, while rising-edge 360->750 DOES bypass!
      const wallStayCtrl = bot.createControllerState();
      const wallHold0 = bot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          tick: 500,
          tide: 10,
          hitstopMs: 0,
          hp: 120,
          maxHp: 120,
          hasEngageable: true,
          ashers: [makeAsher({ id: 4821, kind: 'slag-carapace', simX: TURRET_X, simY: 750 })],
          turret: { heat: 87.0, maxHeat: 100, overheated: false, throttleTier: 0, inRedlineZone: true },
        },
        wallStayCtrl,
        ['chassis-redline-governor'],
      );
      expect(wallHold0.holdFire, 'hot T0 near #22 cliff initiates RMB hold even at simY=750').toBe(true);
      const wallHold1 = bot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          tick: 501,
          tide: 10,
          hitstopMs: 0,
          hp: 120,
          maxHp: 120,
          hasEngageable: true,
          ashers: [makeAsher({ id: 4821, kind: 'slag-carapace', simX: TURRET_X, simY: 750 })],
          turret: { heat: 85.4, maxHeat: 100, overheated: false, throttleTier: 0, inRedlineZone: true },
        },
        wallStayCtrl,
        ['chassis-redline-governor'],
      );
      expect(wallHold1.holdFire, 'sustained simY=750 (non-rising-edge) must NOT flicker RMB off after 1 tick').toBe(true);
    });

    it('[R48-A3] makeSampleRunReport produces mathematically consistent frame counts and redlineFrames without legacy stub exemptions', () => {
      const reports = [
        makeSampleRunReport(),
        makeSampleRunReport({
          policy: 'tactical',
          gameplay: {
            turretId: 'cinderlob',
            policy: 'tactical',
            outcome: 'victory',
            finalTide: 20,
            combatFrames: 1000,
            throttleTierFrames: [280, 520, 150, 50],
          },
        }),
        makeSampleRunReport({
          policy: 'dumb',
          gameplay: {
            turretId: 'ashrain',
            policy: 'dumb',
            outcome: 'defeat',
            finalTide: 11,
            combatFrames: 0,
            throttleTierFrames: [0, 0, 0, 0],
          },
        }),
      ];

      for (let i = 0; i < reports.length; i += 1) {
        const rep = reports[i]!;
        const expectedSimActive = rep.gameplay.combatFrames - rep.performance.hitstopFrozenFrames;
        expect(rep.performance.combatFrameWorkMs.count, `sample[${i}] combatFrameWorkMs.count must equal combatFrames`).toBe(
          rep.gameplay.combatFrames,
        );
        expect(
          rep.performance.simActiveCombatFrameWorkMs.count,
          `sample[${i}] simActiveCombatFrameWorkMs.count must equal combatFrames - hitstopFrozenFrames`,
        ).toBe(expectedSimActive);
        expect(
          rep.gameplay.redlineFrames,
          `sample[${i}] redlineFrames must stay <= combatFrames`,
        ).toBeLessThanOrEqual(rep.gameplay.combatFrames);
        const tierSum =
          rep.gameplay.throttleTierFrames[0] +
          rep.gameplay.throttleTierFrames[1] +
          rep.gameplay.throttleTierFrames[2] +
          rep.gameplay.throttleTierFrames[3];
        expect(tierSum, `sample[${i}] throttleTierFrames sum must equal combatFrames`).toBe(
          rep.gameplay.combatFrames,
        );
        if (rep.gameplay.combatFrames > 0) {
          expect(validateRunReport(`Sample[${i}]`, rep).ok, `sample[${i}] must pass validateRunReport`).toBe(true);
        }
      }
    });
  });

  describe('41. R49-A Batch 3A (#26/#33/#39/#52/#59), Boss #78C Vent-Deflect, #22 Cool Lock & TPF Shot Parity (R49-1..R49-5, R49-9..R49-11)', () => {
    const ALL_SIX_TURRETS: readonly TurretId[] = [
      'ashrain',
      'ashlance',
      'tidereel',
      'mawbore',
      'ridgebreaker',
      'cinderlob',
    ];
    const FULL_50_CARDS = [...ALL_IMPLEMENTED_UPGRADE_CARDS, ...BATCH3A_EXPANSION_CARDS, ...BATCH3B_EXPANSION_CARDS];

    it('[R49-1] controls Batch 3A #26 chassis-cryo-inversion-core ([10%,30%] redline, hot fire-rate penalty, 0.90x cool) with 0 overheats, >=70% redline, <=34% avgHeat, >=1.10x hot-baseline damage across all 6 turrets under 1-tick lag', () => {
      const liveConsts = readLiveBotCardConstants();
      const bot = createBotPolicyRuntime(liveConsts);
      const cryoEff = BATCH3A_CARD_BY_ID['chassis-cryo-inversion-core']?.ruleHook.effects.find(
        (e) => e.kind === 'cryo_inversion_redline',
      );
      expect(cryoEff?.kind).toBe('cryo_inversion_redline');
      if (cryoEff?.kind === 'cryo_inversion_redline') {
        expect(liveConsts.cryoLowRedlineMinRatio).toBeCloseTo(cryoEff.lowRedlineMinRatio, 6);
        expect(liveConsts.cryoLowRedlineMaxRatio).toBeCloseTo(cryoEff.lowRedlineMaxRatio, 6);
        expect(liveConsts.cryoColdFireRateMult).toBeCloseTo(cryoEff.coldFireRateMultiplier, 6);
        expect(liveConsts.cryoHotPenaltyStartRatio).toBeCloseTo(
          cryoEff.hotFireRatePenaltyStartRatio,
          6,
        );
        expect(liveConsts.cryoHotPenaltyPer10Pct).toBeCloseTo(
          cryoEff.hotFireRatePenaltyPer10Pct,
          6,
        );
        expect(liveConsts.cryoHotFireRateFloor).toBeCloseTo(0.55, 6);
        expect(liveConsts.cryoPassiveCoolMult).toBeCloseTo(cryoEff.passiveCoolMultiplier, 6);
      }

      // Verify computeEffectiveFireRate / reload-tick accuracy on ridgebreaker at heat=78 vs SSOT
      const simCheck = createSimState(20261207, {
        ...turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker),
        enableUpgrades: false,
        upgradeCards: FULL_50_CARDS,
      });
      simCheck.tide = 8;
      expect(applyUpgradeCard(simCheck, 'chassis-cryo-inversion-core', FULL_50_CARDS)).toBe(true);
      simCheck.turret.heat = 78;
      const ssotMultAt78 = getCryoHotFireRateMultExpansion(simCheck);
      const botFrAt78 = bot.computeEffectiveFireRate(
        'ridgebreaker',
        ['chassis-cryo-inversion-core'],
        114,
        114,
        0.78,
      );
      const expectedFrAt78 = TURRET_BY_ID.ridgebreaker.stats.fireRate * ssotMultAt78;
      expect(botFrAt78).toBeCloseTo(expectedFrAt78, 5);
      expect(Math.floor(60 / botFrAt78)).toBe(Math.floor(60 / expectedFrAt78));
      const ssotMultAt20 = getCryoHotFireRateMultExpansion(simCheck, 0.2);
      const botFrCold = bot.computeEffectiveFireRate(
        'ridgebreaker',
        ['chassis-cryo-inversion-core'],
        114,
        114,
        0.2,
      );
      expect(botFrCold).toBeCloseTo(TURRET_BY_ID.ridgebreaker.stats.fireRate * ssotMultAt20, 5);
      const botFrBelowBand = bot.computeEffectiveFireRate(
        'ridgebreaker',
        ['chassis-cryo-inversion-core'],
        114,
        114,
        0.05,
      );
      expect(botFrBelowBand).toBeCloseTo(TURRET_BY_ID.ridgebreaker.stats.fireRate, 5);
      // Commit Q10D: #26 coldFireRateMultiplier shares the 2.5x combined survival cap with #03/#53,
      // while hot-zone penalty multiplies post-cap.
      const botFrCapped = bot.computeEffectiveFireRate(
        'ridgebreaker',
        ['chassis-cryo-inversion-core', 'survival-redline-adrenaline', 'survival-emergency-bulkhead'],
        1,
        114,
        0.2,
        true,
      );
      expect(botFrCapped).toBeCloseTo(TURRET_BY_ID.ridgebreaker.stats.fireRate * 2.5, 5);
      const botFrHotPostCap = bot.computeEffectiveFireRate(
        'ridgebreaker',
        ['chassis-cryo-inversion-core', 'survival-redline-adrenaline', 'survival-emergency-bulkhead'],
        1,
        114,
        0.78,
        true,
      );
      expect(botFrHotPostCap).toBeCloseTo(
        TURRET_BY_ID.ridgebreaker.stats.fireRate * 2.5 * ssotMultAt78,
        5,
      );

      const runCryoTrial = (
        turretId: TurretId,
        mode: 'tactical' | 'hotBaseline',
      ): {
        overheats: number;
        redlineRatio: number;
        avgHeat: number;
        damage: number;
        shots: number;
        maxShiftsIn1Sec: number;
        oppositeShiftCount: number;
        minOppositeShiftGapTicks: number;
        sameDirShiftCount: number;
        minSameDirShiftGapTicks: number;
        totalHoldPulses: number;
        oneTickHoldPulses: number;
      } => {
        const adapted = turretDefToCreateSimOptions(TURRET_BY_ID[turretId]);
        const sim = createSimState(20261207, {
          ...adapted,
          enableUpgrades: false,
          maxHp: adapted.maxHp * 20,
          upgradeCards: FULL_50_CARDS,
        });
        sim.tide = 8;
        expect(applyUpgradeCard(sim, 'chassis-cryo-inversion-core', FULL_50_CARDS)).toBe(true);
        const target = spawnAsherFromSpec(sim, makeDataAsherSpec('slag-carapace', 8), TURRET_X, [], 580);
        target.maxHp = 5_000_000;
        target.hp = 5_000_000;
        target.shield = 0;
        target.maxShield = 0;
        target.speed = 0;
        target.vy = 0;
        target.kbResist = 1;

        const ctrl = bot.createControllerState();
        let pendingAction: 'up' | 'down' | 'none' = 'none';
        let overheats = 0;
        let redlineTicks = 0;
        let heatSum = 0;
        let totalDamage = 0;
        let shots = 0;
        const shiftEvents: Array<{ tick: number; action: 'up' | 'down' }> = [];
        const holdPulseLengths: number[] = [];
        let activeHoldLen = 0;
        const totalTicks = 1800;

        for (let t = 0; t < totalTicks; t += 1) {
          target.y = 580;
          const prevHp = target.hp;
          const ashers: TelemetryAsherSnapshot[] = [
            makeAsher({
              id: target.id,
              kind: target.kind,
              name: target.name,
              simX: target.x,
              simY: target.y,
              hp: target.hp,
              maxHp: target.maxHp,
              radius: target.radius,
            }),
          ];
          const dec =
            mode === 'tactical'
              ? bot.decideThrottleAction(
                  'tactical',
                  turretId,
                  {
                    tick: sim.tick,
                    tide: sim.tide,
                    hitstopMs: 0,
                    hp: sim.hp,
                    maxHp: sim.maxHp,
                    hasEngageable: true,
                    aimX: target.x,
                    aimY: target.y,
                    ashers,
                    turret: {
                      heat: sim.turret.heat,
                      maxHeat: sim.turret.spec.maxHeat,
                      overheated: sim.turret.overheated,
                      throttleTier: sim.turret.throttleTier,
                      inRedlineZone: sim.turret.inRedlineZone,
                    },
                  },
                  ctrl,
                  ['chassis-cryo-inversion-core'],
                )
              : bot.decideThrottleAction(
                  'tactical',
                  turretId,
                  {
                    tick: sim.tick,
                    tide: sim.tide,
                    hitstopMs: 0,
                    hp: sim.hp,
                    maxHp: sim.maxHp,
                    hasEngageable: true,
                    aimX: target.x,
                    aimY: target.y,
                    ashers,
                    turret: {
                      heat: sim.turret.heat,
                      maxHeat: sim.turret.spec.maxHeat,
                      overheated: sim.turret.overheated,
                      throttleTier: sim.turret.throttleTier,
                      inRedlineZone: sim.turret.inRedlineZone,
                    },
                  },
                  ctrl,
                  [],
                );

          if (dec.action === 'up' || dec.action === 'down') {
            shiftEvents.push({ tick: t, action: dec.action });
          }
          if (dec.holdFire) {
            activeHoldLen += 1;
          } else if (activeHoldLen > 0) {
            holdPulseLengths.push(activeHoldLen);
            activeHoldLen = 0;
          }

          const tierToApply = (
            pendingAction === 'up'
              ? Math.min(3, sim.turret.throttleTier + 1)
              : pendingAction === 'down'
                ? Math.max(0, sim.turret.throttleTier - 1)
                : sim.turret.throttleTier
          ) as 0 | 1 | 2 | 3;
          pendingAction = dec.action;

          const wasOh = sim.turret.overheated;
          const evs = stepSim(sim, {
            aimX: target.x,
            aimY: target.y,
            holdFire: !dec.holdFire,
            throttleTier: tierToApply,
          });
          if (evs.some((e) => e.type === 'fire')) shots += 1;
          if (!wasOh && sim.turret.overheated) overheats += 1;
          if (sim.turret.inRedlineZone && !sim.turret.overheated) redlineTicks += 1;
          heatSum += sim.turret.heat / sim.turret.spec.maxHeat;
          totalDamage += Math.max(0, prevHp - target.hp);
          target.hp = 5_000_000;
        }
        // Only count right-censored end-of-loop active hold if it already cleared the 4t dwell floor
        // (an in-progress hold starting on the final tick is truncated, not a 1-tick micro-flicker).
        if (activeHoldLen >= 4) holdPulseLengths.push(activeHoldLen);

        let maxShiftsIn1Sec = 0;
        for (let i = 0; i < shiftEvents.length; i += 1) {
          let c = 0;
          for (let j = i; j < shiftEvents.length && shiftEvents[j]!.tick - shiftEvents[i]!.tick < 60; j += 1) {
            c += 1;
          }
          if (c > maxShiftsIn1Sec) maxShiftsIn1Sec = c;
        }
        let oppositeShiftCount = 0;
        let minOppositeShiftGapTicks = Infinity;
        let sameDirShiftCount = 0;
        let minSameDirShiftGapTicks = Infinity;
        for (let i = 1; i < shiftEvents.length; i += 1) {
          const prev = shiftEvents[i - 1]!;
          const curr = shiftEvents[i]!;
          const gap = curr.tick - prev.tick;
          if (curr.action !== prev.action) {
            oppositeShiftCount += 1;
            if (gap < minOppositeShiftGapTicks) minOppositeShiftGapTicks = gap;
          } else {
            sameDirShiftCount += 1;
            if (gap < minSameDirShiftGapTicks) minSameDirShiftGapTicks = gap;
          }
        }
        return {
          overheats,
          redlineRatio: redlineTicks / totalTicks,
          avgHeat: heatSum / totalTicks,
          damage: totalDamage,
          shots,
          maxShiftsIn1Sec,
          oppositeShiftCount,
          minOppositeShiftGapTicks,
          sameDirShiftCount,
          minSameDirShiftGapTicks,
          totalHoldPulses: holdPulseLengths.length,
          oneTickHoldPulses: holdPulseLengths.filter((len) => len === 1).length,
        };
      };

      for (const tid of ALL_SIX_TURRETS.filter((t) => t !== 'cinderlob')) {
        const tactical = runCryoTrial(tid, 'tactical');
        const hotBaseline = runCryoTrial(tid, 'hotBaseline');
        expect(tactical.shots, `${tid} +#26 must actively fire`).toBeGreaterThan(25);
        expect(tactical.overheats, `${tid} +#26 must have 0 overheats`).toBe(0);
        expect(
          tactical.redlineRatio,
          `${tid} +#26 redlineRatio=${tactical.redlineRatio.toFixed(3)} must be >= 0.70`,
        ).toBeGreaterThanOrEqual(0.7);
        expect(
          tactical.avgHeat,
          `${tid} +#26 avgHeat=${tactical.avgHeat.toFixed(3)} must be <= 0.37`,
        ).toBeLessThanOrEqual(0.37);
        expect(
          tactical.damage,
          `${tid} +#26 damage=${tactical.damage.toFixed(0)} must beat hotBaseline=${hotBaseline.damage.toFixed(0)} * 1.10`,
        ).toBeGreaterThanOrEqual(hotBaseline.damage * 1.1);
        expect(tactical.maxShiftsIn1Sec, `${tid} +#26 shift pacing <= 3/sec`).toBeLessThanOrEqual(3);
        expect(tactical.oppositeShiftCount, `${tid} +#26 must perform non-vacuous opposite shifts`).toBeGreaterThan(0);
        expect(Number.isFinite(tactical.minOppositeShiftGapTicks), `${tid} +#26 opposite shift gap must be finite`).toBe(true);
        expect(tactical.minOppositeShiftGapTicks, `${tid} +#26 opposite shift dwell >= 12t`).toBeGreaterThanOrEqual(12);
        expect(tactical.sameDirShiftCount, `${tid} +#26 must perform non-vacuous same-dir shifts`).toBeGreaterThan(0);
        expect(Number.isFinite(tactical.minSameDirShiftGapTicks), `${tid} +#26 same-dir shift gap must be finite`).toBe(true);
        expect(tactical.minSameDirShiftGapTicks, `${tid} +#26 same-dir shift gap >= 4t`).toBeGreaterThanOrEqual(4);
        expect(tactical.oneTickHoldPulses, `${tid} +#26 must have 0 one-tick RMB flickers`).toBe(0);
      }
    });

    it('[R49-2 / R49-9] registers all 5 Batch 3A cards in KNOWN_RULE_CARD_IDS, 50-card SSOT conflict/exclusion maps, blank-VM key parity, and explicit scoreUpgradeChoice synergies/anti-synergies', () => {
      const liveConsts = readLiveBotCardConstants();
      const liveBot = createBotPolicyRuntime(liveConsts);
      const defaultBot = createBotPolicyRuntime();
      const fullCatalog = [...ALL_UPGRADE_CARDS, ...BATCH3A_EXPANSION_CARDS, ...BATCH3B_EXPANSION_CARDS];
      const expectedConflicts = buildCardConflictMap(fullCatalog);
      const expectedExcluded = buildCardExcludedTurretsMap(fullCatalog);

      // All 5 Batch 3A cards in KNOWN_RULE_CARD_IDS
      for (const card of BATCH3A_EXPANSION_CARDS) {
        expect(liveBot.KNOWN_RULE_CARD_IDS, `missing ${card.id}`).toContain(card.id);
        expect(defaultBot.KNOWN_RULE_CARD_IDS, `default missing ${card.id}`).toContain(card.id);
      }

      // 45-card conflict & exclusion 1:1 parity in both live and default blank-VM bot
      expect(liveConsts.cardConflicts).toEqual(expectedConflicts);
      expect(defaultBot.CARD_CONSTANTS.cardConflicts).toEqual(expectedConflicts);
      expect(liveConsts.cardExcludedTurrets).toEqual(expectedExcluded);
      expect(defaultBot.CARD_CONSTANTS.cardExcludedTurrets).toEqual(expectedExcluded);

      // Blank-VM key-set parity without hardcoded length
      const vmFactory = new Script(`(${createBotPolicyRuntime.toString()})`).runInContext(
        createContext({}),
      ) as typeof createBotPolicyRuntime;
      const vmBot = vmFactory();
      expect(Object.keys(vmBot.CARD_CONSTANTS).sort()).toEqual(Object.keys(liveConsts).sort());
      expect(vmBot.CARD_CONSTANTS.cardConflicts).toEqual(expectedConflicts);
      expect(vmBot.CARD_CONSTANTS.cardExcludedTurrets).toEqual(expectedExcluded);

      const cleanCtx = { hp: 120, maxHp: 120, tide: 8, appliedCardIds: [] as string[] };
      const hurtCtx = { hp: 60, maxHp: 120, tide: 8, appliedCardIds: [] as string[] };
      const sentinel = { id: 'survival-recoil-bulwark', name: '静默自修', kind: 'rule_card' as const };
      const neutral = { id: 'unknown-neutral-50', name: '中性参照', kind: 'rule_card' as const };

      // #26 cryo-inversion-core: strong thermal archetype when clean, penalized with quench/purge, rejected with #22/#07/#04/#24
      expect(
        liveBot.selectUpgradeChoiceIndex(
          'tactical',
          'ashrain',
          [{ id: 'chassis-cryo-inversion-core', name: '逆温淬冷芯', kind: 'rule_card' }, neutral],
          cleanCtx,
        ),
      ).toBe(0);
      expect(
        liveBot.selectUpgradeChoiceIndex(
          'tactical',
          'ashrain',
          [{ id: 'chassis-cryo-inversion-core', name: '逆温淬冷芯', kind: 'rule_card' }, neutral],
          { ...cleanCtx, appliedCardIds: ['chassis-quench-discharge'] },
        ),
      ).toBe(1);
      expect(
        liveBot.selectUpgradeChoiceIndex(
          'tactical',
          'ashrain',
          [{ id: 'chassis-cryo-inversion-core', name: '逆温淬冷芯', kind: 'rule_card' }, sentinel],
          { ...cleanCtx, appliedCardIds: ['chassis-redline-governor'] },
        ),
      ).toBe(1);

      // #33 terminal-execution: strong on ashlance/ridgebreaker/tidereel, excluded on ashrain/cinderlob/mawbore, synergizes with #22, conflicts with #44/#59
      for (const tid of ['ashlance', 'ridgebreaker', 'tidereel'] as const) {
        expect(
          liveBot.selectUpgradeChoiceIndex(
            'tactical',
            tid,
            [{ id: 'ballistics-terminal-execution', name: '末穿断头刃', kind: 'rule_card' }, neutral],
            cleanCtx,
          ),
          `#33 must beat neutral on ${tid}`,
        ).toBe(0);
      }
      for (const tid of ['ashrain', 'cinderlob', 'mawbore'] as const) {
        expect(
          liveBot.selectUpgradeChoiceIndex(
            'tactical',
            tid,
            [{ id: 'ballistics-terminal-execution', name: '末穿断头刃', kind: 'rule_card' }, sentinel],
            cleanCtx,
          ),
          `#33 must be rejected (5 < 10) on excluded ${tid}`,
        ).toBe(1);
      }
      expect(
        liveBot.selectUpgradeChoiceIndex(
          'tactical',
          'ashlance',
          [
            { id: 'ballistics-terminal-execution', name: '末穿断头刃', kind: 'rule_card' },
            { id: 'ballistics-skewer-rupture', name: '贯裂叠伤', kind: 'rule_card' },
          ],
          { ...cleanCtx, appliedCardIds: ['chassis-redline-governor'] },
        ),
        '#33 + #22 synergy on ashlance must beat base skewer-rupture (86)',
      ).toBe(0);
      expect(
        liveBot.selectUpgradeChoiceIndex(
          'tactical',
          'ashlance',
          [{ id: 'ballistics-terminal-execution', name: '末穿断头刃', kind: 'rule_card' }, sentinel],
          { ...cleanCtx, appliedCardIds: ['ballistics-capacitor-strike'] },
        ),
      ).toBe(1);

      // #39 cluster-cinderlets: strong on ashrain/mawbore/tidereel/ashlance (Q5 +25..38% DPS on ashlance),
      // penalized on ridgebreaker & cinderlob (Q5 stack decay yields net-negative Redline DPS on cinderlob) & when #19 owned, conflicts with #44/#59
      for (const tid of ['ashrain', 'mawbore', 'tidereel', 'ashlance'] as const) {
        expect(
          liveBot.selectUpgradeChoiceIndex(
            'tactical',
            tid,
            [{ id: 'ballistics-cluster-cinderlets', name: '集束裂渣子雷', kind: 'rule_card' }, neutral],
            cleanCtx,
          ),
          `#39 must beat neutral on ${tid}`,
        ).toBe(0);
      }
      for (const tid of ['ridgebreaker', 'cinderlob'] as const) {
        expect(
          liveBot.selectUpgradeChoiceIndex(
            'tactical',
            tid,
            [{ id: 'ballistics-cluster-cinderlets', name: '集束裂渣子雷', kind: 'rule_card' }, neutral],
            cleanCtx,
          ),
          `#39 1.28x crit-mult cap & stack decay must lose to neutral on ${tid}`,
        ).toBe(1);
      }
      expect(
        liveBot.selectUpgradeChoiceIndex(
          'tactical',
          'ashrain',
          [{ id: 'ballistics-cluster-cinderlets', name: '集束裂渣子雷', kind: 'rule_card' }, neutral],
          { ...cleanCtx, appliedCardIds: ['tide-split-harvest'] },
        ),
        '#39 must be penalized below neutral when #19 tide-split-harvest is owned',
      ).toBe(1);

      // #52 trench-baffle: strong anti-melee/thorns (stronger on mawbore / hurt), heavily penalized with #20 glass-bounty
      expect(
        liveBot.selectUpgradeChoiceIndex(
          'tactical',
          'mawbore',
          [{ id: 'survival-trench-baffle', name: '战壕近防闸', kind: 'rule_card' }, neutral],
          cleanCtx,
        ),
      ).toBe(0);
      expect(
        liveBot.selectUpgradeChoiceIndex(
          'tactical',
          'mawbore',
          [{ id: 'survival-trench-baffle', name: '战壕近防闸', kind: 'rule_card' }, neutral],
          { ...cleanCtx, appliedCardIds: ['tide-glass-bounty'] },
        ),
        '#52 must be penalized when #20 tide-glass-bounty (1.45*1.25=1.8125x ranged taken) is owned',
      ).toBe(1);

      // #59 weld-drone-bay: strong sustain when hurt or T0 turrets, hard-rejected (score 5 < 10 sentinel) with SSOT conflicts #12/#21/#19/#33/#39/#44
      expect(
        liveBot.selectUpgradeChoiceIndex(
          'tactical',
          'cinderlob',
          [{ id: 'survival-weld-drone-bay', name: '焊修机蜂坞', kind: 'rule_card' }, neutral],
          hurtCtx,
        ),
      ).toBe(0);
      expect(
        liveBot.selectUpgradeChoiceIndex(
          'tactical',
          'ashlance',
          [{ id: 'survival-weld-drone-bay', name: '焊修机蜂坞', kind: 'rule_card' }, sentinel],
          { ...cleanCtx, appliedCardIds: ['ballistics-sniper-horizon'] },
        ),
        '#59 SSOT conflict with #12 sniper-horizon must drop to 5 (< 10 sentinel)',
      ).toBe(1);
      expect(
        liveBot.selectUpgradeChoiceIndex(
          'tactical',
          'ashrain',
          [{ id: 'survival-weld-drone-bay', name: '焊修机蜂坞', kind: 'rule_card' }, sentinel],
          { ...cleanCtx, appliedCardIds: ['chassis-gearshift-surge'] },
        ),
        '#59 SSOT conflict with #21 gearshift-surge must drop to 5 (< 10 sentinel)',
      ).toBe(1);
      expect(
        liveBot.selectUpgradeChoiceIndex(
          'tactical',
          'ashrain',
          [{ id: 'survival-weld-drone-bay', name: '焊修机蜂坞', kind: 'rule_card' }, sentinel],
          { ...cleanCtx, appliedCardIds: ['tide-split-harvest'] },
        ),
      ).toBe(1);
    });

    it('[R49-3] applies #33 (-1 pierce + terminal crit), #22 (+1 Redline pierce), and #52 (ranged priority over non-breach melee) in turret aimers', () => {
      const bot = createBotPolicyRuntime(readLiveBotCardConstants());
      const makeRayEnemy = (
        id: number,
        angleDegFromUp: number,
        dist: number,
        kind: string,
        hp = 400,
      ): TelemetryAsherSnapshot => {
        const rad = (-Math.PI / 2) + (angleDegFromUp * Math.PI) / 180;
        return makeAsher({
          id,
          kind,
          name: kind,
          simX: TURRET_X + Math.cos(rad) * dist,
          simY: TURRET_Y + Math.sin(rad) * dist,
          hp,
          maxHp: hp,
          radius: 12,
        });
      };

      // (a) 6-vs-5 ray on ridgebreaker w/ #33:
      // Left ray (-22 deg): 5 full-HP ash-draggers + 6th ember-spitter (index 5)
      // Right ray (+22 deg): 4 full-HP ash-draggers + 5th ember-spitter (index 4, low HP)
      const ray6vs5: TelemetryAsherSnapshot[] = [
        makeRayEnemy(4901, -22, 240, 'ash-dragger', 400),
        makeRayEnemy(4902, -22, 300, 'ash-dragger', 400),
        makeRayEnemy(4903, -22, 360, 'ash-dragger', 400),
        makeRayEnemy(4904, -22, 420, 'ash-dragger', 400),
        makeRayEnemy(4905, -22, 480, 'ash-dragger', 400),
        makeRayEnemy(4906, -22, 540, 'ember-spitter', 120),
        makeRayEnemy(4911, 22, 240, 'ash-dragger', 400),
        makeRayEnemy(4912, 22, 300, 'ash-dragger', 400),
        makeRayEnemy(4913, 22, 360, 'ash-dragger', 400),
        makeRayEnemy(4914, 22, 420, 'ash-dragger', 400),
        makeRayEnemy(4915, 22, 480, 'ember-spitter', 120),
      ];
      const ridgeBase = bot.decideAim('tactical', 'ridgebreaker', ray6vs5, []);
      const ridgeTerm = bot.decideAim('tactical', 'ridgebreaker', ray6vs5, ['ballistics-terminal-execution']);
      expect(ridgeBase.aimX, 'without #33, ridgebreaker (6 pierce) picks left 6-enemy ray').toBeLessThan(TURRET_X);
      expect(ridgeTerm.aimX, 'with #33 (5 pierce), ridgebreaker picks right 5-enemy ray with terminal spitter').toBeGreaterThan(TURRET_X);

      // (b) 4-vs-3 ray on tidereel w/ #33:
      const ray4vs3: TelemetryAsherSnapshot[] = [
        makeRayEnemy(4921, -22, 240, 'ash-dragger', 400),
        makeRayEnemy(4922, -22, 320, 'ash-dragger', 400),
        makeRayEnemy(4923, -22, 400, 'ash-dragger', 400),
        makeRayEnemy(4924, -22, 480, 'ember-spitter', 120),
        makeRayEnemy(4931, 22, 240, 'ash-dragger', 400),
        makeRayEnemy(4932, 22, 320, 'ash-dragger', 400),
        makeRayEnemy(4933, 22, 400, 'ember-spitter', 120),
      ];
      const reelBase = bot.decideAim('tactical', 'tidereel', ray4vs3, []);
      const reelTerm = bot.decideAim('tactical', 'tidereel', ray4vs3, ['ballistics-terminal-execution']);
      expect(reelBase.aimX, 'without #33, tidereel (4 pierce) picks left 4-enemy ray').toBeLessThan(TURRET_X);
      expect(reelTerm.aimX, 'with #33 (3 pierce), tidereel picks right 3-enemy ray with terminal spitter').toBeGreaterThan(TURRET_X);

      // (c) #22-eligible ashlance w/ #22 in Redline reaching 7th enemy:
      const ray7vs6: TelemetryAsherSnapshot[] = [
        makeRayEnemy(4941, -22, 220, 'ash-dragger', 200),
        makeRayEnemy(4942, -22, 270, 'ash-dragger', 200),
        makeRayEnemy(4943, -22, 320, 'ash-dragger', 200),
        makeRayEnemy(4944, -22, 370, 'ash-dragger', 200),
        makeRayEnemy(4945, -22, 420, 'ash-dragger', 200),
        makeRayEnemy(4946, -22, 470, 'ash-dragger', 200),
        makeRayEnemy(4947, -22, 520, 'ember-spitter', 120),
        makeRayEnemy(4951, 22, 220, 'ash-dragger', 200),
        makeRayEnemy(4952, 22, 270, 'ash-dragger', 200),
        makeRayEnemy(4953, 22, 320, 'ash-dragger', 200),
        makeRayEnemy(4954, 22, 370, 'ash-dragger', 200),
        makeRayEnemy(4955, 22, 420, 'ash-dragger', 200),
        makeRayEnemy(4956, 22, 470, 'slag-carapace', 300),
      ];
      const lanceCold22 = bot.decideAim('tactical', 'ashlance', ray7vs6, ['chassis-redline-governor'], false);
      const lanceRed22 = bot.decideAim('tactical', 'ashlance', ray7vs6, ['chassis-redline-governor'], true);
      expect(lanceCold22.aimX, 'outside Redline (6 pierce), ashlance picks right ray with carapace at k=5').toBeGreaterThan(TURRET_X);
      expect(lanceRed22.aimX, 'inside #22 Redline (7 pierce), ashlance reaches 7th ember-spitter on left ray').toBeLessThan(TURRET_X);

      // (d) ashrain w/ #52 prioritizing ember-spitter over non-emergency melee ash-dragger (simY < 680),
      // while still defending against critical wall breach (simY >= 680)
      const spitter = makeAsher({ id: 4961, kind: 'ember-spitter', simX: 160, simY: 325 });
      const midMelee = makeAsher({ id: 4962, kind: 'ash-dragger', simX: 380, simY: 655 });
      const breachMelee = makeAsher({ id: 4963, kind: 'ash-dragger', simX: 380, simY: 705 });
      const ashrainNo52 = bot.decideAim('tactical', 'ashrain', [spitter, midMelee], []);
      const ashrainWith52 = bot.decideAim('tactical', 'ashrain', [spitter, midMelee], ['survival-trench-baffle']);
      const ashrainWith52Breach = bot.decideAim('tactical', 'ashrain', [spitter, breachMelee], ['survival-trench-baffle']);
      expect(ashrainNo52.aimX, 'without #52, simY=655 dragger triggers standard emergency').toBeCloseTo(380, 1);
      expect(ashrainWith52.aimX, 'with #52, ember-spitter beats non-breach simY=655 melee dragger').toBeCloseTo(160, 1);
      expect(ashrainWith52Breach.aimX, 'with #52, simY=705 wall breach still overrides ranged target').toBeCloseTo(380, 1);
    });

    it('[R49-4 / R51-3 / R52-5] executes Boss #78C/R73-D1/R76-D1 heat_flare disciplined cease-fire vent-deflect (>=80% counterplayBreak, <=14t holdFire/flare, 0 overheats, healthy DPS) across fast & slow turrets including live-Chrome omitted shotsFired, cinderlob+#25 & tpf=2 odd-onset 1-frame RMB lag', () => {
      const bot = createBotPolicyRuntime(readLiveBotCardConstants());
      const runBossVentTrial = (
        turretId: TurretId,
        startTide: 5 | 15 | 20,
        targetForm: 1 | 2,
        cards: readonly string[] = [],
        opts?: {
          readonly omitShotsFired?: boolean;
          readonly ticksPerFrame?: 1 | 2;
          readonly lagHoldFire?: boolean;
          readonly pressureCooldownTicks?: number;
        },
      ): {
        totalFlares: number;
        ventDeflects: number;
        overheats: number;
        shots: number;
        damage: number;
        holdFireTicksPerFlare: number;
        maxSingleFlareHoldTicks: number;
      } => {
        const omitShotsFired = opts?.omitShotsFired ?? true;
        const tpf = opts?.ticksPerFrame ?? 1;
        const lagHoldFire = opts?.lagHoldFire ?? false;
        const sim = createSimState(20261207, {
          ...turretDefToCreateSimOptions(TURRET_BY_ID[turretId]),
          startTide,
          enableUpgrades: false,
          maxHp: 5000,
          upgradeCards: FULL_50_CARDS,
        });
        for (const cid of cards) {
          expect(applyUpgradeCard(sim, cid, FULL_50_CARDS), `apply ${cid}`).toBe(true);
        }
        for (let i = 0; i < 600 && !sim.ashers.some((a) => a.isBoss); i += 1) {
          stepSim(sim, { aimX: TURRET_X, aimY: 260, holdFire: false, throttleTier: 1 });
        }
        const boss = sim.ashers.find((a) => a.isBoss)!;
        expect(boss, `T${startTide} boss must spawn`).toBeDefined();
        sim.ashers.splice(0, sim.ashers.length, boss);
        boss.y = startTide === 20 ? 380 : 480;
        boss.formIndex = targetForm;
        boss.phaseTransitionTicks = 0;
        boss.telegraphKind = null;
        boss.telegraphTicksLeft = 0;
        boss.shield = 0;
        boss.maxShield = 0;
        boss.maxHp = 5_000_000;
        boss.hp = targetForm === 2 ? 2_500_000 : 4_800_000;
        boss.pressureCooldownTicks = opts?.pressureCooldownTicks ?? 60;

        const ctrl = bot.createControllerState();
        let pendingAction: 'up' | 'down' | 'none' = 'none';
        let pendingHoldFire = false;
        let totalFlares = 0;
        let ventDeflects = 0;
        let overheats = 0;
        let shots = 0;
        let damage = 0;
        let flareHoldFireTicks = 0;
        let currentFlareHoldTicks = 0;
        let maxSingleFlareHoldTicks = 0;

        const totalFrames = Math.ceil(2000 / tpf);
        for (let frame = 0; frame < totalFrames; frame += 1) {
          boss.hp = targetForm === 2 ? 2_500_000 : 4_800_000;
          if (sim.ashers.length > 1) {
            sim.ashers.splice(0, sim.ashers.length, boss);
          }
          const snap = [
            makeAsher({
              id: boss.id,
              kind: boss.kind,
              name: boss.name,
              isBoss: true,
              formIndex: boss.formIndex,
              invulnerable: (boss.phaseTransitionTicks ?? 0) > 0,
              telegraphKind: boss.telegraphKind ?? null,
              simX: boss.x,
              simY: boss.y,
              hp: boss.hp,
              maxHp: boss.maxHp,
              shield: boss.shield,
              radius: boss.radius,
            }),
          ];
          const dec = bot.decideThrottleAction(
            'tactical',
            turretId,
            {
              tick: sim.tick,
              tide: startTide,
              hitstopMs: 0,
              hp: sim.hp,
              maxHp: sim.maxHp,
              hasEngageable: true,
              aimX: boss.x,
              aimY: boss.y,
              ashers: snap,
              turret: {
                heat: sim.turret.heat,
                maxHeat: sim.turret.spec.maxHeat,
                overheated: sim.turret.overheated,
                throttleTier: sim.turret.throttleTier,
                inRedlineZone: sim.turret.inRedlineZone,
                ...(omitShotsFired ? {} : { shotsFired: sim.turret.shotsFired }),
              },
            },
            ctrl,
            cards,
          );
          const tierToApply = (
            pendingAction === 'up'
              ? Math.min(3, sim.turret.throttleTier + 1)
              : pendingAction === 'down'
                ? Math.max(0, sim.turret.throttleTier - 1)
                : sim.turret.throttleTier
          ) as 0 | 1 | 2 | 3;
          const holdFireToApply = lagHoldFire ? pendingHoldFire : dec.holdFire;
          pendingAction = dec.action;
          pendingHoldFire = dec.holdFire;

          for (let sub = 0; sub < tpf; sub += 1) {
            boss.hp = targetForm === 2 ? 2_500_000 : 4_800_000;
            if (sim.ashers.length > 1) {
              sim.ashers.splice(0, sim.ashers.length, boss);
            }
            const prevHp = boss.hp;
            if (boss.telegraphKind === 'heat_flare' && holdFireToApply) {
              currentFlareHoldTicks += 1;
            }
            const wasOh = sim.turret.overheated;
            const evs = stepSim(sim, {
              aimX: boss.x,
              aimY: boss.y,
              holdFire: !holdFireToApply,
              throttleTier: sub === 0 ? tierToApply : sim.turret.throttleTier,
            });
            for (const ev of evs) {
              if (ev.type === 'fire') shots += 1;
              if (ev.type === 'boss_ability' && ev.abilityKind === 'heat_flare' && ev.phase === 'trigger') {
                totalFlares += 1;
                flareHoldFireTicks += currentFlareHoldTicks;
                if (currentFlareHoldTicks > maxSingleFlareHoldTicks) {
                  maxSingleFlareHoldTicks = currentFlareHoldTicks;
                }
                currentFlareHoldTicks = 0;
                if (ev.counterplayBreak === true) ventDeflects += 1;
              }
            }
            if (!wasOh && sim.turret.overheated) overheats += 1;
            damage += Math.max(0, prevHp - boss.hp);
          }
        }
        return {
          totalFlares,
          ventDeflects,
          overheats,
          shots,
          damage,
          holdFireTicksPerFlare: totalFlares > 0 ? flareHoldFireTicks / totalFlares : 999,
          maxSingleFlareHoldTicks,
        };
      };

      const scenarios: ReadonlyArray<{
        label: string;
        turretId: TurretId;
        startTide: 5 | 15 | 20;
        form: 1 | 2;
        cards?: readonly string[];
        maxHoldPerFlare?: number;
        maxSingleFlareHold?: number;
        minShots?: number;
      }> = [
        { label: 'T5P2 Ironspine (ashrain)', turretId: 'ashrain', startTide: 5, form: 2 },
        { label: 'T5P2 Ironspine (tidereel)', turretId: 'tidereel', startTide: 5, form: 2 },
        { label: 'T5P2 Ironspine (mawbore+#08)', turretId: 'mawbore', startTide: 5, form: 2, cards: ['chassis-charge-capacitor'], maxHoldPerFlare: 14, minShots: 15 },
        { label: 'T15P2 Breachfang (ashlance)', turretId: 'ashlance', startTide: 15, form: 2, maxHoldPerFlare: 14 },
        { label: 'T15P2 Breachfang (tidereel)', turretId: 'tidereel', startTide: 15, form: 2 },
        { label: 'T15P2 Breachfang (cinderlob+#25)', turretId: 'cinderlob', startTide: 15, form: 2, cards: ['chassis-slag-bleed-cooler'], maxHoldPerFlare: 20, maxSingleFlareHold: 32, minShots: 10 },
        { label: 'T20P1 Ashencrown (ashrain)', turretId: 'ashrain', startTide: 20, form: 1 },
        { label: 'T20P1 Ashencrown (ridgebreaker)', turretId: 'ridgebreaker', startTide: 20, form: 1 },
        { label: 'T20P1 Ashencrown (cinderlob)', turretId: 'cinderlob', startTide: 20, form: 1, maxHoldPerFlare: 14, minShots: 20 },
      ];
      for (const sc of scenarios) {
        // [BLK-1] Exercise live-Chrome telemetry shape (turret.shotsFired omitted) across every scenario!
        const res = runBossVentTrial(sc.turretId, sc.startTide, sc.form, sc.cards ?? [], { omitShotsFired: true });
        expect(res.totalFlares, `${sc.label}: must observe >=3 heat_flares`).toBeGreaterThanOrEqual(3);
        const rate = res.ventDeflects / res.totalFlares;
        expect(
          rate,
          `${sc.label}: vent-deflect rate ${(rate * 100).toFixed(1)}% (${res.ventDeflects}/${res.totalFlares}) must be >= 80%`,
        ).toBeGreaterThanOrEqual(0.8);
        if (sc.maxHoldPerFlare !== undefined) {
          expect(
            res.holdFireTicksPerFlare,
            `${sc.label}: holdFireTicksPerFlare=${res.holdFireTicksPerFlare.toFixed(1)} must be <= ${sc.maxHoldPerFlare} (R73-D1 ceaseFireTicks>=7, live-Chrome omitted shotsFired)`,
          ).toBeLessThanOrEqual(sc.maxHoldPerFlare);
        }
        if (sc.maxSingleFlareHold !== undefined) {
          expect(
            res.maxSingleFlareHoldTicks,
            `${sc.label}: maxSingleFlareHoldTicks=${res.maxSingleFlareHoldTicks} must be <= ${sc.maxSingleFlareHold} (no 54/54 spurious preFlareReserve lock-in)`,
          ).toBeLessThanOrEqual(sc.maxSingleFlareHold);
        }
        expect(res.overheats, `${sc.label}: 0 overheats`).toBe(0);
        expect(res.shots, `${sc.label}: must maintain healthy firing cadence`).toBeGreaterThan(sc.minShots ?? 25);
        expect(res.damage, `${sc.label}: must maintain healthy DPS`).toBeGreaterThan(1000);
      }

      // [BLK-2] tpf=2 + 1-frame RMB lag + odd flare onset (pressureCooldownTicks=61) with live-Chrome omitted shotsFired
      const tpf2Scenarios: ReadonlyArray<{
        label: string;
        turretId: TurretId;
        startTide: 5 | 15 | 20;
        form: 1 | 2;
        cards?: readonly string[];
      }> = [
        { label: 'tpf=2 odd-onset T20P1 (cinderlob)', turretId: 'cinderlob', startTide: 20, form: 1 },
        { label: 'tpf=2 odd-onset T5P2 (mawbore+#08)', turretId: 'mawbore', startTide: 5, form: 2, cards: ['chassis-charge-capacitor'] },
        { label: 'tpf=2 odd-onset T15P2 (ashlance)', turretId: 'ashlance', startTide: 15, form: 2 },
      ];
      for (const sc of tpf2Scenarios) {
        const res = runBossVentTrial(sc.turretId, sc.startTide, sc.form, sc.cards ?? [], {
          omitShotsFired: true,
          ticksPerFrame: 2,
          lagHoldFire: true,
          pressureCooldownTicks: 61,
        });
        expect(res.totalFlares, `${sc.label}: must observe >=3 heat_flares`).toBeGreaterThanOrEqual(3);
        const rate = res.ventDeflects / res.totalFlares;
        expect(
          rate,
          `${sc.label}: vent-deflect rate ${(rate * 100).toFixed(1)}% (${res.ventDeflects}/${res.totalFlares}) must be >= 80%`,
        ).toBeGreaterThanOrEqual(0.8);
        expect(res.overheats, `${sc.label}: 0 overheats`).toBe(0);
        expect(
          res.holdFireTicksPerFlare,
          `${sc.label}: holdFireTicksPerFlare=${res.holdFireTicksPerFlare.toFixed(1)} must be <= 14`,
        ).toBeLessThanOrEqual(14);
      }
    });

    it('[R49-5] respects LIVE Q1 #22 Redline passive-cool lock in effCoolPerSec/safeCeiling and deprioritizes tuning-cooling-fins under #22', () => {
      const bot = createBotPolicyRuntime(readLiveBotCardConstants());
      const breachfangP2 = makeAsher({
        id: 4971,
        kind: 'tidebringer-breachfang',
        name: '蚀壁冲潮者',
        isBoss: true,
        formIndex: 2,
        simX: TURRET_X,
        simY: 440,
      });
      const baseCards = ['chassis-redline-governor', 'chassis-kill-vent'];
      const with5Fins = [
        ...baseCards,
        'tuning-cooling-fins',
        'tuning-cooling-fins',
        'tuning-cooling-fins',
        'tuning-cooling-fins',
        'tuning-cooling-fins',
      ];
      // Inside #22 Redline (heatRatio=0.78): cooling-fins passive cool bonus is locked off,
      // so safeCeiling (with preFlareReserve) must NOT inflate vs 0 cooling-fins.
      const ceilNoFinsInRedline = bot.decideThrottleAction(
        'tactical',
        'tidereel',
        {
          tick: 120,
          tide: 15,
          hitstopMs: 0,
          hp: 134,
          maxHp: 134,
          hasEngageable: true,
          ashers: [breachfangP2],
          turret: { heat: 78, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: true },
        },
        bot.createControllerState(),
        baseCards,
      ).safeCeiling;
      const ceil5FinsInRedline = bot.decideThrottleAction(
        'tactical',
        'tidereel',
        {
          tick: 120,
          tide: 15,
          hitstopMs: 0,
          hp: 134,
          maxHp: 134,
          hasEngageable: true,
          ashers: [breachfangP2],
          turret: { heat: 78, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: true },
        },
        bot.createControllerState(),
        with5Fins,
      ).safeCeiling;
      expect(
        ceil5FinsInRedline,
        '#22 Redline passive-cool lock must prevent 5x cooling-fins from inflating safeCeiling',
      ).toBeCloseTo(ceilNoFinsInRedline, 6);

      // Outside Redline (heatRatio=0.50): cooling-fins still works normally and reduces preFlareReserve!
      const ceilNoFinsCold = bot.decideThrottleAction(
        'tactical',
        'tidereel',
        {
          tick: 120,
          tide: 15,
          hitstopMs: 0,
          hp: 134,
          maxHp: 134,
          hasEngageable: true,
          ashers: [breachfangP2],
          turret: { heat: 50, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: false },
        },
        bot.createControllerState(),
        baseCards,
      ).safeCeiling;
      const ceil5FinsCold = bot.decideThrottleAction(
        'tactical',
        'tidereel',
        {
          tick: 120,
          tide: 15,
          hitstopMs: 0,
          hp: 134,
          maxHp: 134,
          hasEngageable: true,
          ashers: [breachfangP2],
          turret: { heat: 50, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: false },
        },
        bot.createControllerState(),
        with5Fins,
      ).safeCeiling;
      expect(ceil5FinsCold).toBeGreaterThan(ceilNoFinsCold);

      // tidereel owning #22 picks tuning-barrel-rifling over tuning-cooling-fins (whereas without #22, cooling-fins wins)
      const tuningChoices: readonly TelemetryUpgradeChoice[] = [
        { id: 'tuning-cooling-fins', name: '散热鳍片', kind: 'field_tuning' },
        { id: 'tuning-barrel-rifling', name: '膛线强化', kind: 'field_tuning' },
      ];
      expect(
        bot.selectUpgradeChoiceIndex('tactical', 'tidereel', tuningChoices, {
          hp: 134,
          maxHp: 134,
          tide: 8,
          appliedCardIds: [],
        }),
      ).toBe(0);
      expect(
        bot.selectUpgradeChoiceIndex('tactical', 'tidereel', tuningChoices, {
          hp: 134,
          maxHp: 134,
          tide: 8,
          appliedCardIds: ['chassis-redline-governor'],
        }),
        'tidereel owning #22 must pick tuning-barrel-rifling over tuning-cooling-fins',
      ).toBe(1);
    });

    it('[R49-11] maintains exact shotsFired telemetry parity and <=3 heuristic shot drift on ashrain at tpf=1 vs tpf=3', () => {
      const bot = createBotPolicyRuntime(readLiveBotCardConstants());
      const runTpfProbe = (
        tpf: 1 | 3,
        provideShotsFired: boolean,
      ): { realShots: number; detectedShots: number } => {
        const adapted = turretDefToCreateSimOptions(TURRET_BY_ID.ashrain);
        const sim = createSimState(20261207, {
          ...adapted,
          enableUpgrades: false,
          maxHp: adapted.maxHp * 20,
          upgradeCards: ALL_IMPLEMENTED_UPGRADE_CARDS,
        });
        sim.tide = 6;
        const target = spawnAsherFromSpec(sim, makeDataAsherSpec('slag-carapace', 6), TURRET_X, [], 440);
        target.maxHp = 5_000_000;
        target.hp = 5_000_000;
        target.speed = 0;
        target.vy = 0;
        target.kbResist = 1;

        const ctrl = bot.createControllerState();
        let activeTier = sim.turret.throttleTier;
        let holdFire = false;
        const totalFrames = tpf === 1 ? 600 : 200;

        for (let f = 0; f < totalFrames; f += 1) {
          target.y = 440;
          target.hp = 5_000_000;
          const turretSnap: {
            heat: number;
            maxHeat: number;
            overheated: boolean;
            throttleTier: number;
            inRedlineZone: boolean;
            shotsFired?: number;
          } = {
            heat: sim.turret.heat,
            maxHeat: sim.turret.spec.maxHeat,
            overheated: sim.turret.overheated,
            throttleTier: sim.turret.throttleTier,
            inRedlineZone: sim.turret.inRedlineZone,
            ...(provideShotsFired ? { shotsFired: sim.turret.shotsFired } : {}),
          };
          const dec = bot.decideThrottleAction(
            'tactical',
            'ashrain',
            {
              tick: sim.tick,
              tide: sim.tide,
              hitstopMs: 0,
              hp: sim.hp,
              maxHp: sim.maxHp,
              hasEngageable: true,
              aimX: target.x,
              aimY: target.y,
              ashers: [
                makeAsher({
                  id: target.id,
                  kind: target.kind,
                  name: target.name,
                  simX: target.x,
                  simY: target.y,
                  hp: target.hp,
                  maxHp: target.maxHp,
                  radius: target.radius,
                }),
              ],
              turret: turretSnap,
            },
            ctrl,
            [],
          );
          activeTier = (
            dec.action === 'up'
              ? Math.min(3, sim.turret.throttleTier + 1)
              : dec.action === 'down'
                ? Math.max(0, sim.turret.throttleTier - 1)
                : sim.turret.throttleTier
          ) as 0 | 1 | 2 | 3;
          holdFire = dec.holdFire;
          for (let step = 0; step < tpf; step += 1) {
            stepSim(sim, {
              aimX: target.x,
              aimY: target.y,
              holdFire: !holdFire,
              throttleTier: activeTier,
            });
          }
        }
        // Final observation after last frame steps
        const finalTurretSnap: {
          heat: number;
          maxHeat: number;
          overheated: boolean;
          throttleTier: number;
          inRedlineZone: boolean;
          shotsFired?: number;
        } = {
          heat: sim.turret.heat,
          maxHeat: sim.turret.spec.maxHeat,
          overheated: sim.turret.overheated,
          throttleTier: sim.turret.throttleTier,
          inRedlineZone: sim.turret.inRedlineZone,
          ...(provideShotsFired ? { shotsFired: sim.turret.shotsFired } : {}),
        };
        bot.decideThrottleAction(
          'tactical',
          'ashrain',
          {
            tick: sim.tick,
            tide: sim.tide,
            hitstopMs: 0,
            hp: sim.hp,
            maxHp: sim.maxHp,
            hasEngageable: true,
            aimX: target.x,
            aimY: target.y,
            ashers: [
              makeAsher({
                id: target.id,
                kind: target.kind,
                name: target.name,
                simX: target.x,
                simY: target.y,
                hp: target.hp,
                maxHp: target.maxHp,
                radius: target.radius,
              }),
            ],
            turret: finalTurretSnap,
          },
          ctrl,
          [],
        );

        return { realShots: sim.turret.shotsFired, detectedShots: ctrl.detectedShotCount };
      };

      const tpf1Exact = runTpfProbe(1, true);
      const tpf3Exact = runTpfProbe(3, true);
      expect(tpf1Exact.realShots).toBeGreaterThanOrEqual(40);
      expect(tpf3Exact.realShots).toBeGreaterThanOrEqual(40);
      expect(tpf1Exact.detectedShots, 'tpf=1 exact shotsFired parity').toBe(tpf1Exact.realShots);
      expect(tpf3Exact.detectedShots, 'tpf=3 exact shotsFired parity').toBe(tpf3Exact.realShots);

      const tpf1Heuristic = runTpfProbe(1, false);
      const tpf3Heuristic = runTpfProbe(3, false);
      expect(tpf1Heuristic.realShots).toBeGreaterThanOrEqual(40);
      expect(tpf3Heuristic.realShots).toBeGreaterThanOrEqual(40);
      expect(
        Math.abs(tpf1Heuristic.detectedShots - tpf1Heuristic.realShots),
        `tpf=1 heuristic drift (${tpf1Heuristic.detectedShots} vs ${tpf1Heuristic.realShots}) must be <= 3`,
      ).toBeLessThanOrEqual(3);
      expect(
        Math.abs(tpf3Heuristic.detectedShots - tpf3Heuristic.realShots),
        `tpf=3 heuristic drift (${tpf3Heuristic.detectedShots} vs ${tpf3Heuristic.realShots}) must be <= 3`,
      ).toBeLessThanOrEqual(3);

      // [R49-A R2] NaN shotsFired flap resets lastShotsFired so resuming valid telemetry does not double-count a heuristic shot
      const flapCtrl = bot.createControllerState();
      const baseSnap = {
        tide: 6,
        hitstopMs: 0,
        hp: 116,
        maxHp: 116,
        hasEngageable: true,
        ashers: [makeAsher({ id: 4990, kind: 'slag-carapace', simX: TURRET_X, simY: 440 })],
      };
      bot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          ...baseSnap,
          tick: 10,
          turret: { heat: 10, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: false, shotsFired: 5 },
        },
        flapCtrl,
        [],
      );
      expect(flapCtrl.lastShotsFired).toBe(5);
      bot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          ...baseSnap,
          tick: 11,
          turret: { heat: 13.0, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: false, shotsFired: Number.NaN },
        },
        flapCtrl,
        [],
      );
      expect(flapCtrl.lastShotsFired, 'NaN shotsFired flap must reset lastShotsFired to -1').toBe(-1);
      const countAfterHeuristic = flapCtrl.detectedShotCount;
      expect(countAfterHeuristic).toBe(1);
      bot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          ...baseSnap,
          tick: 12,
          turret: { heat: 12.6, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: false, shotsFired: 6 },
        },
        flapCtrl,
        [],
      );
      expect(flapCtrl.detectedShotCount, 'resuming valid shotsFired after NaN flap must NOT double-count shot #6').toBe(1);
      expect(flapCtrl.lastShotsFired).toBe(6);
    });

    it('[R49-A R2 / BLK-1] eliminates #26 cryo mid-reload T0->T1 zero-shot bounce on cinderlob (+#21) and enforces <=3 shifts/sec & 6t hot same-dir dwell on ashlance T5P2 Ironspine', () => {
      const bot = createBotPolicyRuntime(readLiveBotCardConstants());

      const runCryoBounceProbe = (
        turretId: TurretId,
        cards: readonly string[],
      ): {
        overheats: number;
        redlineRatio: number;
        avgHeat: number;
        damage: number;
        upshifts: number;
        zeroShotBounces: number;
        maxShiftsIn1Sec: number;
        oppositeCount: number;
        minOppositeGap: number;
        cryoSameDirCount: number;
        minCryoSameDirGap: number;
      } => {
        const adapted = turretDefToCreateSimOptions(TURRET_BY_ID[turretId]);
        const sim = createSimState(20261207, {
          ...adapted,
          enableUpgrades: false,
          maxHp: adapted.maxHp * 20,
          upgradeCards: FULL_50_CARDS,
        });
        sim.tide = 8;
        for (const cid of cards) {
          expect(applyUpgradeCard(sim, cid, FULL_50_CARDS), `apply ${cid}`).toBe(true);
        }
        const target = spawnAsherFromSpec(sim, makeDataAsherSpec('slag-carapace', 8), TURRET_X, [], 580);
        target.maxHp = 5_000_000;
        target.hp = 5_000_000;
        target.shield = 0;
        target.maxShield = 0;
        target.speed = 0;
        target.vy = 0;
        target.kbResist = 1;

        const ctrl = bot.createControllerState();
        let pendingAction: 'up' | 'down' | 'none' = 'none';
        let overheats = 0;
        let redlineTicks = 0;
        let heatSum = 0;
        let damage = 0;
        let upshifts = 0;
        let zeroShotBounces = 0;
        let lastUpShots = -1;
        let awaitingShotAfterUp = false;
        const shifts: Array<{ tick: number; action: 'up' | 'down'; heatRatio: number }> = [];
        const totalTicks = 1800;

        for (let t = 0; t < totalTicks; t += 1) {
          target.y = 580;
          const prevHp = target.hp;
          const hr = sim.turret.heat / sim.turret.spec.maxHeat;
          const dec = bot.decideThrottleAction(
            'tactical',
            turretId,
            {
              tick: sim.tick,
              tide: sim.tide,
              hitstopMs: 0,
              hp: sim.hp,
              maxHp: sim.maxHp,
              hasEngageable: true,
              aimX: target.x,
              aimY: target.y,
              ashers: [
                makeAsher({
                  id: target.id,
                  kind: target.kind,
                  name: target.name,
                  simX: target.x,
                  simY: target.y,
                  hp: target.hp,
                  maxHp: target.maxHp,
                  radius: target.radius,
                }),
              ],
              turret: {
                heat: sim.turret.heat,
                maxHeat: sim.turret.spec.maxHeat,
                overheated: sim.turret.overheated,
                throttleTier: sim.turret.throttleTier,
                inRedlineZone: sim.turret.inRedlineZone,
              },
            },
            ctrl,
            cards,
          );
          if (dec.action === 'up' || dec.action === 'down') {
            shifts.push({ tick: t, action: dec.action, heatRatio: hr });
          }
          const prevTier = sim.turret.throttleTier;
          const tierToApply = (
            pendingAction === 'up'
              ? Math.min(3, prevTier + 1)
              : pendingAction === 'down'
                ? Math.max(0, prevTier - 1)
                : prevTier
          ) as 0 | 1 | 2 | 3;
          pendingAction = dec.action;
          if (tierToApply > prevTier) {
            upshifts += 1;
            lastUpShots = sim.turret.shotsFired;
            awaitingShotAfterUp = true;
          } else if (tierToApply < prevTier && awaitingShotAfterUp) {
            if (sim.turret.shotsFired === lastUpShots) {
              zeroShotBounces += 1;
            }
            awaitingShotAfterUp = false;
          }
          const wasOh = sim.turret.overheated;
          stepSim(sim, {
            aimX: target.x,
            aimY: target.y,
            holdFire: !dec.holdFire,
            throttleTier: tierToApply,
          });
          if (!wasOh && sim.turret.overheated) overheats += 1;
          if (sim.turret.inRedlineZone && !sim.turret.overheated) redlineTicks += 1;
          heatSum += sim.turret.heat / sim.turret.spec.maxHeat;
          damage += Math.max(0, prevHp - target.hp);
          target.hp = 5_000_000;
        }

        let maxShiftsIn1Sec = 0;
        for (let i = 0; i < shifts.length; i += 1) {
          let c = 0;
          for (let j = i; j < shifts.length && shifts[j]!.tick - shifts[i]!.tick < 60; j += 1) {
            c += 1;
          }
          if (c > maxShiftsIn1Sec) maxShiftsIn1Sec = c;
        }
        let cryoSameDirCount = 0;
        let minCryoSameDirGap = Infinity;
        let oppositeCount = 0;
        let minOppositeGap = Infinity;
        for (let i = 1; i < shifts.length; i += 1) {
          const prev = shifts[i - 1]!;
          const curr = shifts[i]!;
          const gap = curr.tick - prev.tick;
          if (curr.action !== prev.action) {
            oppositeCount += 1;
            if (gap < minOppositeGap) minOppositeGap = gap;
          } else if (curr.heatRatio >= 0.1) {
            cryoSameDirCount += 1;
            if (gap < minCryoSameDirGap) minCryoSameDirGap = gap;
          }
        }
        return {
          overheats,
          redlineRatio: redlineTicks / totalTicks,
          avgHeat: heatSum / totalTicks,
          damage,
          upshifts,
          zeroShotBounces,
          maxShiftsIn1Sec,
          oppositeCount,
          minOppositeGap,
          cryoSameDirCount,
          minCryoSameDirGap,
        };
      };

      // (a) ridgebreaker + #26 (heavy-shot eligible turret; Commit Q10B excluded cinderlob from #26)
      const heavySolo = runCryoBounceProbe('ridgebreaker', ['chassis-cryo-inversion-core']);
      expect(heavySolo.overheats).toBe(0);
      expect(heavySolo.upshifts, 'ridgebreaker+#26 must perform non-vacuous upshifts').toBeGreaterThan(0);
      expect(heavySolo.maxShiftsIn1Sec, 'ridgebreaker+#26 maxShiftsIn1Sec <= 3').toBeLessThanOrEqual(3);
      expect(
        heavySolo.zeroShotBounces,
        `ridgebreaker+#26 zero-shot bounces (${heavySolo.zeroShotBounces}/${heavySolo.upshifts}) must be <= 2`,
      ).toBeLessThanOrEqual(2);
      expect(heavySolo.redlineRatio).toBeGreaterThanOrEqual(0.7);
      expect(heavySolo.avgHeat).toBeLessThanOrEqual(0.37);
      expect(heavySolo.damage).toBeGreaterThan(3600);
      expect(heavySolo.oppositeCount, 'ridgebreaker+#26 must perform non-vacuous opposite shifts').toBeGreaterThan(0);
      expect(Number.isFinite(heavySolo.minOppositeGap)).toBe(true);
      expect(heavySolo.minOppositeGap).toBeGreaterThanOrEqual(12);
      expect(heavySolo.cryoSameDirCount, 'ridgebreaker+#26 must perform non-vacuous Cryo same-dir shifts').toBeGreaterThan(0);
      expect(Number.isFinite(heavySolo.minCryoSameDirGap)).toBe(true);
      expect(heavySolo.minCryoSameDirGap).toBeGreaterThanOrEqual(6);

      // (b) ridgebreaker + #26 + #21
      const heavyGs = runCryoBounceProbe('ridgebreaker', [
        'chassis-cryo-inversion-core',
        'chassis-gearshift-surge',
      ]);
      expect(heavyGs.overheats).toBe(0);
      expect(heavyGs.upshifts, 'ridgebreaker+#26+#21 must perform non-vacuous upshifts').toBeGreaterThan(0);
      expect(heavyGs.maxShiftsIn1Sec, 'ridgebreaker+#26+#21 maxShiftsIn1Sec <= 3').toBeLessThanOrEqual(3);
      expect(
        heavyGs.zeroShotBounces,
        `ridgebreaker+#26+#21 zero-shot bounces (${heavyGs.zeroShotBounces}/${heavyGs.upshifts}) must be <= 2`,
      ).toBeLessThanOrEqual(2);
      expect(heavyGs.redlineRatio).toBeGreaterThanOrEqual(0.7);
      expect(heavyGs.avgHeat).toBeLessThanOrEqual(0.37);
      expect(heavyGs.oppositeCount, 'ridgebreaker+#26+#21 must perform non-vacuous opposite shifts').toBeGreaterThan(0);
      expect(Number.isFinite(heavyGs.minOppositeGap)).toBe(true);
      expect(heavyGs.minOppositeGap).toBeGreaterThanOrEqual(12);
      expect(heavyGs.cryoSameDirCount, 'ridgebreaker+#26+#21 must perform non-vacuous Cryo same-dir shifts').toBeGreaterThan(0);
      expect(Number.isFinite(heavyGs.minCryoSameDirGap)).toBe(true);
      expect(heavyGs.minCryoSameDirGap).toBeGreaterThanOrEqual(6);

      // (c) ashlance + #26 on T5P2 Ironspine (heat_flare vent-deflect cools heat to 0)
      const sim = createSimState(20261207, {
        ...turretDefToCreateSimOptions(TURRET_BY_ID.ashlance),
        startTide: 5,
        enableUpgrades: false,
        maxHp: 5000,
        upgradeCards: FULL_50_CARDS,
      });
      expect(applyUpgradeCard(sim, 'chassis-cryo-inversion-core', FULL_50_CARDS)).toBe(true);
      for (let i = 0; i < 600 && !sim.ashers.some((a) => a.isBoss); i += 1) {
        stepSim(sim, { aimX: TURRET_X, aimY: 260, holdFire: false, throttleTier: 1 });
      }
      const boss = sim.ashers.find((a) => a.isBoss)!;
      expect(boss).toBeDefined();
      sim.ashers.splice(0, sim.ashers.length, boss);
      boss.y = 480;
      boss.formIndex = 2;
      boss.phaseTransitionTicks = 0;
      boss.telegraphKind = null;
      boss.telegraphTicksLeft = 0;
      boss.shield = 0;
      boss.maxShield = 0;
      boss.maxHp = 5_000_000;
      boss.hp = 2_500_000;
      boss.pressureCooldownTicks = 60;

      const bossCtrl = bot.createControllerState();
      let pendingBoss: 'up' | 'down' | 'none' = 'none';
      let bossOh = 0;
      let bossFlares = 0;
      let bossDeflects = 0;
      const bossShifts: Array<{ tick: number; action: 'up' | 'down'; heatRatio: number }> = [];
      for (let t = 0; t < 2000; t += 1) {
        boss.hp = 2_500_000;
        if (sim.ashers.length > 1) sim.ashers.splice(0, sim.ashers.length, boss);
        const hr = sim.turret.heat / sim.turret.spec.maxHeat;
        const dec = bot.decideThrottleAction(
          'tactical',
          'ashlance',
          {
            tick: sim.tick,
            tide: 5,
            hitstopMs: 0,
            hp: sim.hp,
            maxHp: sim.maxHp,
            hasEngageable: true,
            aimX: boss.x,
            aimY: boss.y,
            ashers: [
              makeAsher({
                id: boss.id,
                kind: boss.kind,
                name: boss.name,
                isBoss: true,
                formIndex: boss.formIndex,
                invulnerable: false,
                telegraphKind: boss.telegraphKind ?? null,
                simX: boss.x,
                simY: boss.y,
                hp: boss.hp,
                maxHp: boss.maxHp,
                shield: boss.shield,
                radius: boss.radius,
              }),
            ],
            turret: {
              heat: sim.turret.heat,
              maxHeat: sim.turret.spec.maxHeat,
              overheated: sim.turret.overheated,
              throttleTier: sim.turret.throttleTier,
              inRedlineZone: sim.turret.inRedlineZone,
            },
          },
          bossCtrl,
          ['chassis-cryo-inversion-core'],
        );
        if (dec.action === 'up' || dec.action === 'down') {
          bossShifts.push({ tick: t, action: dec.action, heatRatio: hr });
        }
        const nt = (
          pendingBoss === 'up'
            ? Math.min(3, sim.turret.throttleTier + 1)
            : pendingBoss === 'down'
              ? Math.max(0, sim.turret.throttleTier - 1)
              : sim.turret.throttleTier
        ) as 0 | 1 | 2 | 3;
        pendingBoss = dec.action;
        const wasOh = sim.turret.overheated;
        const evs = stepSim(sim, {
          aimX: boss.x,
          aimY: boss.y,
          holdFire: !dec.holdFire,
          throttleTier: nt,
        });
        for (const ev of evs) {
          if (ev.type === 'boss_ability' && ev.abilityKind === 'heat_flare' && ev.phase === 'trigger') {
            bossFlares += 1;
            if (ev.counterplayBreak === true) bossDeflects += 1;
          }
        }
        if (!wasOh && sim.turret.overheated) bossOh += 1;
      }
      let bossMax1s = 0;
      for (let i = 0; i < bossShifts.length; i += 1) {
        let c = 0;
        for (let j = i; j < bossShifts.length && bossShifts[j]!.tick - bossShifts[i]!.tick < 60; j += 1) {
          c += 1;
        }
        if (c > bossMax1s) bossMax1s = c;
      }
      let bossCryoSameDirCount = 0;
      let bossMinCryoSameGap = Infinity;
      let bossOppCount = 0;
      let bossMinOppGap = Infinity;
      for (let i = 1; i < bossShifts.length; i += 1) {
        const gap = bossShifts[i]!.tick - bossShifts[i - 1]!.tick;
        if (bossShifts[i]!.action !== bossShifts[i - 1]!.action) {
          bossOppCount += 1;
          bossMinOppGap = Math.min(bossMinOppGap, gap);
        } else if (bossShifts[i]!.heatRatio >= 0.1) {
          bossCryoSameDirCount += 1;
          bossMinCryoSameGap = Math.min(bossMinCryoSameGap, gap);
        }
      }
      expect(bossOh).toBe(0);
      expect(bossMax1s, 'ashlance+#26 T5P2 Ironspine maxShiftsIn1Sec <= 3').toBeLessThanOrEqual(3);
      expect(bossOppCount, 'ashlance+#26 T5P2 Ironspine must perform non-vacuous opposite shifts').toBeGreaterThan(0);
      expect(Number.isFinite(bossMinOppGap)).toBe(true);
      expect(bossMinOppGap).toBeGreaterThanOrEqual(12);
      expect(bossCryoSameDirCount, 'ashlance+#26 T5P2 Ironspine must perform non-vacuous Cryo same-dir shifts').toBeGreaterThan(0);
      expect(Number.isFinite(bossMinCryoSameGap)).toBe(true);
      expect(bossMinCryoSameGap, 'ashlance+#26 same-dir gap inside Cryo band >= 6t').toBeGreaterThanOrEqual(6);
      expect(bossFlares).toBeGreaterThanOrEqual(3);
      expect(bossDeflects / bossFlares).toBeGreaterThanOrEqual(0.8);

      // (d) [R49-A R2] shotsFired === 0 suppresses heat_flare vent-deflect holdFire (matches tidebringer.ts:103)
      const zeroShotBoss = makeAsher({
        id: 4995,
        kind: 'tidebringer-ironspine',
        name: '铁脊执潮者',
        isBoss: true,
        formIndex: 2,
        telegraphKind: 'heat_flare',
        simX: TURRET_X,
        simY: 480,
      }) as TelemetryAsherSnapshot & { telegraphTicksLeft?: number };
      zeroShotBoss.telegraphTicksLeft = 5;
      const zeroShotDec = bot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          tick: 20,
          tide: 5,
          hitstopMs: 0,
          hp: 116,
          maxHp: 116,
          hasEngageable: true,
          ashers: [zeroShotBoss],
          turret: {
            heat: 25,
            maxHeat: 100,
            overheated: false,
            throttleTier: 1,
            inRedlineZone: false,
            shotsFired: 0,
          },
        },
        bot.createControllerState(),
        [],
      );
      expect(zeroShotDec.holdFire, 'shotsFired===0 cannot trigger #78C vent-deflect so must not hold fire').toBe(false);
    });
  });

  describe('42. R50-A 35L/E9 Scorch-Wake Dynamic SSOT, +8 Near-Death Heat, Fission Aim, #79B & Phantom-Shot Guard (R50-1..R50-3, R50-5, R50-6)', () => {
    const ALL_SIX_TURRETS: readonly TurretId[] = [
      'ashrain',
      'mawbore',
      'tidereel',
      'ashlance',
      'ridgebreaker',
      'cinderlob',
    ];

    it('[R50-1] injects dynamic SSOT scorch-wake & surge elite affix constants with default/VM parity and honors synthetic overrides', () => {
      const liveConsts = readLiveBotCardConstants();
      const scorchAffix = ASHLING_ELITE_AFFIX_BY_ID['scorch-wake'];
      const surgeAffix = ASHLING_ELITE_AFFIX_BY_ID.surge;

      expect(liveConsts.scorchWakeSpeedMult).toBeCloseTo(scorchAffix.speedMultiplier ?? 0, 6);
      expect(liveConsts.scorchWakeBreachHeat).toBeCloseTo(scorchAffix.breachHeatBonus ?? 0, 6);
      expect(liveConsts.scorchWakeNearDeathHeat).toBeCloseTo(scorchAffix.nearDeathHeatBonus ?? 0, 6);
      expect(liveConsts.scorchWakeNearDeathMinY).toBeCloseTo(scorchAffix.nearDeathMinY ?? 0, 6);
      expect(liveConsts.surgeSpeedMult).toBeCloseTo(surgeAffix.speedMultiplier ?? 0, 6);

      const liveBot = createBotPolicyRuntime(liveConsts);
      const defaultBot = createBotPolicyRuntime();
      expect(liveBot.CARD_CONSTANTS).toEqual(liveConsts);
      expect(Object.keys(defaultBot.CARD_CONSTANTS).sort()).toEqual(Object.keys(liveConsts).sort());
      expect(defaultBot.CARD_CONSTANTS.scorchWakeSpeedMult).toBeCloseTo(liveConsts.scorchWakeSpeedMult, 6);
      expect(defaultBot.CARD_CONSTANTS.scorchWakeBreachHeat).toBeCloseTo(liveConsts.scorchWakeBreachHeat, 6);
      expect(defaultBot.CARD_CONSTANTS.scorchWakeNearDeathHeat).toBeCloseTo(liveConsts.scorchWakeNearDeathHeat, 6);
      expect(defaultBot.CARD_CONSTANTS.scorchWakeNearDeathMinY).toBeCloseTo(liveConsts.scorchWakeNearDeathMinY, 6);
      expect(defaultBot.CARD_CONSTANTS.surgeSpeedMult).toBeCloseTo(liveConsts.surgeSpeedMult, 6);

      const strippedFactory = stripTypeScriptTypes(`(${createBotPolicyRuntime.toString()})`);
      const vmFactory = new Script(strippedFactory).runInContext(createContext({})) as (
        c?: Record<string, unknown>,
      ) => ReturnType<typeof createBotPolicyRuntime>;
      const vmDefault = vmFactory();
      expect(Object.keys(vmDefault.CARD_CONSTANTS).sort()).toEqual(Object.keys(liveConsts).sort());
      expect(vmDefault.CARD_CONSTANTS.scorchWakeSpeedMult).toBeCloseTo(1.12, 6);
      expect(vmDefault.CARD_CONSTANTS.scorchWakeBreachHeat).toBe(12);
      expect(vmDefault.CARD_CONSTANTS.scorchWakeNearDeathHeat).toBe(8);
      expect(vmDefault.CARD_CONSTANTS.scorchWakeNearDeathMinY).toBe(560);
      expect(vmDefault.CARD_CONSTANTS.surgeSpeedMult).toBeCloseTo(1.22, 6);

      // Synthetic override propagation into estimateAsherWorldSpeed and near-death throttle reserve
      const customBot = vmFactory({
        ...liveConsts,
        scorchWakeSpeedMult: 1.25,
        scorchWakeBreachHeat: 18,
        scorchWakeNearDeathHeat: 14,
        scorchWakeNearDeathMinY: 500,
        surgeSpeedMult: 1.35,
      });
      const dartScorch = makeAsher({ id: 5001, kind: 'cinder-dart', name: '灼尾·掠灰疾足', simY: 400 });
      const ramScorch = makeAsher({ id: 5002, kind: 'kiln-ram', name: '灼尾·焦炉撞角', hp: 220, maxHp: 220, simY: 400 });
      const skitterSurge = makeAsher({ id: 5003, kind: 'flare-skitter', name: '疾袭·燃爆疾虫', simY: 400 });
      expect(customBot.estimateAsherWorldSpeed(dartScorch, [])).toBeCloseTo(93 * 1.25, 4);
      expect(customBot.estimateAsherWorldSpeed(ramScorch, [])).toBeCloseTo(24 * 1.25, 4);
      expect(customBot.estimateAsherWorldSpeed(skitterSurge, [])).toBeCloseTo(88.5 * 1.35, 4);

      const ctrlBase = defaultBot.createControllerState();
      const ctrlCustom = customBot.createControllerState();
      const ramAt505 = makeAsher({ id: 5004, kind: 'kiln-ram', name: '灼尾·焦炉撞角', hp: 220, maxHp: 220, simY: 505 });
      const decBase = defaultBot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          tick: 100,
          tide: 13,
          hitstopMs: 0,
          hp: 116,
          maxHp: 116,
          hasEngageable: true,
          ashers: [ramAt505],
          turret: { heat: 65, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: false },
        },
        ctrlBase,
        [],
      );
      const decCustom = customBot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          tick: 100,
          tide: 13,
          hitstopMs: 0,
          hp: 116,
          maxHp: 116,
          hasEngageable: true,
          ashers: [ramAt505],
          turret: { heat: 65, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: false },
        },
        ctrlCustom,
        [],
      );
      expect(decBase.safeCeiling - decCustom.safeCeiling, 'custom minY=500 & +14 heat must lower safeCeiling at simY=505').toBeGreaterThan(0.14);
    });

    it('[R50-2] prevents +8 near-death heat overheat across Band A [560,640) & Band B [640,700) for E5 #12 and E9 #5 without double-counting', () => {
      const bot = createBotPolicyRuntime(readLiveBotCardConstants());

      // (a) No double-counting inside [640, 660): total reserve must reflect +12 (+2.5% buf = 0.145), NOT +20 (0.225)
      const measureSafeCeiling = (ashers: readonly TelemetryAsherSnapshot[], cards: readonly string[] = []): number =>
        bot.decideThrottleAction(
          'tactical',
          'ashrain',
          {
            tick: 100,
            tide: 14,
            hitstopMs: 0,
            hp: 116,
            maxHp: 116,
            hasEngageable: true,
            ashers,
            turret: { heat: 50, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: false },
          },
          bot.createControllerState(),
          cards,
        ).safeCeiling;

      const neutralCeil = measureSafeCeiling([
        makeAsher({ id: 5010, kind: 'slag-carapace', simY: 380 }),
      ]);
      const bandACeil = measureSafeCeiling([
        makeAsher({ id: 5011, kind: 'kiln-ram', name: '灼尾·焦炉撞角', hp: 260, maxHp: 260, simY: 575 }),
      ]);
      const bandBCeil = measureSafeCeiling([
        makeAsher({ id: 5012, kind: 'kiln-ram', name: '灼尾·焦炉撞角', hp: 260, maxHp: 260, simY: 650 }),
      ]);
      const breachCeil = measureSafeCeiling([
        makeAsher({ id: 5013, kind: 'kiln-ram', name: '灼尾·焦炉撞角', hp: 260, maxHp: 260, simY: 710 }),
      ]);
      expect(neutralCeil - bandACeil, 'Band A (simY=575) reserves +8 + 2.5% buf = 0.105').toBeCloseTo(0.105, 3);
      expect(neutralCeil - bandBCeil, 'Band B (simY=650) reserves +8 imminent + +4 delta = +12 + 2.5% buf = 0.145 (no double-count)').toBeCloseTo(0.145, 3);
      expect(neutralCeil - breachCeil, 'Imminent breach (simY=710) reserves +12 + 2.5% buf = 0.145').toBeCloseTo(0.145, 3);

      // Under #22 redline-governor, Band A +8 is imminent so nonImminentRedlineCap MUST NOT clamp it away even with parked hexer
      const redlineNeutral = measureSafeCeiling(
        [makeAsher({ id: 5014, kind: 'scorch-hexer', simY: 415 })],
        ['chassis-redline-governor'],
      );
      const redlineWithBandA = measureSafeCeiling(
        [
          makeAsher({ id: 5014, kind: 'scorch-hexer', simY: 415 }),
          makeAsher({ id: 5015, kind: 'cinder-dart', name: '灼尾·掠灰疾足', simY: 552 }),
        ],
        ['chassis-redline-governor'],
      );
      expect(
        redlineNeutral - redlineWithBandA,
        'E9 cinder-dart-scorch-wake at simY=552 must add full +8 imminent margin under #22 (not clamped by nonImminentRedlineCap)',
      ).toBeCloseTo(0.08, 3);

      // (b) Real 1-tick-lag stepSim Band A (y=575) & Band B (y=650) kills across all 6 cardless + 3 #22 turrets (with & without #02)
      const runNearDeathKillTrial = (
        turretId: TurretId,
        cards: readonly string[],
        kind: 'kiln-ram' | 'cinder-dart',
        killY: 575 | 650,
      ): { overheats: number; killsInZone: number } => {
        const adapted = turretDefToCreateSimOptions(TURRET_BY_ID[turretId]);
        const sim = createSimState(20261206, {
          ...adapted,
          enableUpgrades: false,
          maxHp: adapted.maxHp * 40,
          upgradeCards: ALL_IMPLEMENTED_UPGRADE_CARDS,
        });
        sim.tide = 14;
        for (const cid of cards) {
          if (cid.startsWith('tuning-')) {
            expect(applyFieldTuning(sim, cid)).toBe(true);
          } else {
            expect(applyUpgradeCard(sim, cid, ALL_IMPLEMENTED_UPGRADE_CARDS)).toBe(true);
          }
        }
        const anchor = spawnAsherFromSpec(sim, makeDataAsherSpec('slag-carapace', 14), TURRET_X - 90, [], 380);
        anchor.hp = 5_000_000;
        anchor.maxHp = 5_000_000;
        anchor.shield = 0;
        anchor.maxShield = 0;
        anchor.speed = 0;
        anchor.vy = 0;
        anchor.kbResist = 1;

        const spec = applyEliteAffixToSpec(makeDataAsherSpec(kind, 14), 'scorch-wake', 14);
        const ctrl = bot.createControllerState();
        let pendingAction: 'up' | 'down' | 'none' = 'none';
        let overheats = 0;
        let killsInZone = 0;
        let elite: ReturnType<typeof spawnAsherFromSpec> | null = null;

        for (let t = 0; t < 720; t += 1) {
          anchor.y = 380;
          anchor.hp = 5_000_000;
          if (t === 180) {
            elite = spawnAsherFromSpec(sim, spec, TURRET_X + 20, [], 440);
            elite.hp = 500_000;
            elite.maxHp = 500_000;
            elite.kbResist = 1;
          }
          if (elite !== null && elite.hp > 0 && elite.y >= killY) {
            elite.hp = 1;
          }
          const ashers: TelemetryAsherSnapshot[] = [];
          for (let i = 0; i < sim.ashers.length; i += 1) {
            const a = sim.ashers[i]!;
            if (!(a.hp > 0)) continue;
            ashers.push(
              makeAsher({
                id: a.id,
                kind: a.kind,
                name: a.name,
                isBoss: a.isBoss,
                formIndex: a.formIndex,
                simX: a.x,
                simY: a.y,
                radius: a.radius,
                hp: a.hp,
                maxHp: a.maxHp,
                shield: a.shield,
              }),
            );
          }
          const aim = bot.decideAim('tactical', turretId, ashers, cards, sim.turret.inRedlineZone);
          const dec = bot.decideThrottleAction(
            'tactical',
            turretId,
            {
              tick: sim.tick,
              tide: sim.tide,
              hitstopMs: 0,
              hp: sim.hp,
              maxHp: sim.maxHp,
              hasEngageable: aim.hasEngageable,
              aimHoldFire: aim.holdFire,
              aimX: aim.aimX,
              aimY: aim.aimY,
              ashers,
              turret: {
                heat: sim.turret.heat,
                maxHeat: sim.turret.spec.maxHeat,
                overheated: sim.turret.overheated,
                throttleTier: sim.turret.throttleTier,
                inRedlineZone: sim.turret.inRedlineZone,
                shotsFired: sim.turret.shotsFired,
              },
            },
            ctrl,
            cards,
          );
          const tierToApply = (
            pendingAction === 'up'
              ? Math.min(3, sim.turret.throttleTier + 1)
              : pendingAction === 'down'
                ? Math.max(0, sim.turret.throttleTier - 1)
                : sim.turret.throttleTier
          ) as 0 | 1 | 2 | 3;
          pendingAction = dec.action;

          const wasOh = sim.turret.overheated;
          const evs = stepSim(sim, {
            aimX: elite !== null && elite.hp === 1 ? elite.x : aim.aimX,
            aimY: elite !== null && elite.hp === 1 ? elite.y : aim.aimY,
            holdFire: !(dec.holdFire || aim.holdFire),
            throttleTier: tierToApply,
          });
          if (evs.some((e) => e.type === 'kill' && elite !== null && e.targetId === elite.id && e.y >= 560)) {
            killsInZone += 1;
          }
          if (!wasOh && sim.turret.overheated) {
            overheats += 1;
          }
        }
        return { overheats, killsInZone };
      };

      for (const kind of ['kiln-ram', 'cinder-dart'] as const) {
        for (const killY of [575, 650] as const) {
          for (const tid of ALL_SIX_TURRETS) {
            const res = runNearDeathKillTrial(tid, [], kind, killY);
            expect(res.killsInZone, `${tid} cardless ${kind} y=${killY} must kill inside >=560 zone`).toBeGreaterThanOrEqual(1);
            expect(res.overheats, `${tid} cardless ${kind} y=${killY} must have 0 overheats`).toBe(0);
          }
          for (const tid of ['ashrain', 'ashlance', 'tidereel'] as const) {
            for (const loadout of [
              ['chassis-redline-governor'],
              ['chassis-redline-governor', 'chassis-kill-vent'],
            ] as const) {
              const res = runNearDeathKillTrial(tid, loadout, kind, killY);
              expect(
                res.killsInZone,
                `${tid} [${loadout.join('+')}] ${kind} y=${killY} must kill inside >=560 zone`,
              ).toBeGreaterThanOrEqual(1);
              expect(
                res.overheats,
                `${tid} [${loadout.join('+')}] ${kind} y=${killY} must have 0 overheats`,
              ).toBe(0);
            }
          }
        }
      }
    });

    it('[R50-3] lowers scorch-wake early-intercept aim threshold to 440/540 across all 6 turrets and breaks ashrain #12 sniper-horizon tunnel vision', () => {
      const bot = createBotPolicyRuntime(readLiveBotCardConstants());

      for (const kind of ['kiln-ram', 'cinder-dart'] as const) {
        const plainName = kind === 'kiln-ram' ? '焦炉撞角' : '掠灰疾足';
        const eliteName = kind === 'kiln-ram' ? '灼尾·焦炉撞角' : '灼尾·掠灰疾足';
        const hp = kind === 'kiln-ram' ? 250 : 30;
        const radius = kind === 'kiln-ram' ? 18 : 10;
        for (const simY of [460, 545] as const) {
          const plain = makeAsher({ id: 5020, kind, name: plainName, simX: TURRET_X - 95, simY, hp, maxHp: hp, radius });
          const elite = makeAsher({ id: 5021, kind, name: eliteName, simX: TURRET_X + 95, simY, hp, maxHp: hp, radius });
          for (const tid of ALL_SIX_TURRETS) {
            const aim = bot.decideAim('tactical', tid, [plain, elite], []);
            expect(
              aim.aimX,
              `${tid} must prioritize ${kind} scorch-wake at simY=${simY} over equivalent plain unit`,
            ).toBeGreaterThan(TURRET_X + 20);
          }
        }
      }

      // Must still yield to closer flare-skitter, imminent wall breach (simY=760), and Boss interrupt telegraph
      const scorchAt545 = makeAsher({
        id: 5022,
        kind: 'kiln-ram',
        name: '灼尾·焦炉撞角',
        simX: TURRET_X + 95,
        simY: 545,
        hp: 250,
        maxHp: 250,
        radius: 18,
      });
      const closerSkitter = makeAsher({
        id: 5023,
        kind: 'flare-skitter',
        name: '燃爆疾虫',
        simX: TURRET_X - 95,
        simY: 560,
        hp: 26,
        maxHp: 26,
        radius: 11,
      });
      const wallBreach = makeAsher({
        id: 5024,
        kind: 'ash-dragger',
        name: '拖行灰骸',
        simX: TURRET_X - 95,
        simY: 760,
        hp: 40,
        maxHp: 40,
        radius: 12,
      });
      const interruptBoss = makeAsher({
        id: 5025,
        kind: 'tidebringer-ironspine',
        name: '铁脊执潮者',
        isBoss: true,
        formIndex: 2,
        telegraphKind: 'ranged_barrage',
        simX: TURRET_X - 95,
        simY: 360,
        hp: 1500,
        maxHp: 3000,
        radius: 44,
      });
      for (const tid of ALL_SIX_TURRETS) {
        expect(
          bot.decideAim('tactical', tid, [closerSkitter, scorchAt545], []).aimX,
          `${tid} must still prioritize closer flare-skitter@560 over scorch-wake@545`,
        ).toBeLessThan(TURRET_X - 20);
        expect(
          bot.decideAim('tactical', tid, [wallBreach, scorchAt545], []).aimX,
          `${tid} must still prioritize wall-breach@760 over scorch-wake@545`,
        ).toBeLessThan(TURRET_X - 20);
        expect(
          bot.decideAim('tactical', tid, [interruptBoss, scorchAt545], []).aimX,
          `${tid} must still prioritize Boss interrupt telegraph over scorch-wake@545`,
        ).toBeLessThan(TURRET_X - 20);
      }

      // ashrain + #12 sniper-horizon must NOT ignore scorch-wake at simY=520 for a far dragger at simY=180
      const farDragger = makeAsher({ id: 5026, kind: 'ash-dragger', simX: TURRET_X - 110, simY: 180 });
      const midScorch = makeAsher({
        id: 5027,
        kind: 'cinder-dart',
        name: '灼尾·掠灰疾足',
        simX: TURRET_X + 110,
        simY: 520,
      });
      const sniperAim = bot.decideAim('tactical', 'ashrain', [farDragger, midScorch], ['ballistics-sniper-horizon']);
      expect(
        sniperAim.aimX,
        'ashrain + #12 sniper-horizon must intercept mid-range scorch-wake@520 instead of shooting far dragger@180',
      ).toBeGreaterThan(TURRET_X + 40);
    });

    it('[R50-5] recognizes E1 fission elite (eliteAffix & 裂核 name, non-Boss) with early-break aim bonus across all 6 turrets and ashrain #12 override', () => {
      const bot = createBotPolicyRuntime(readLiveBotCardConstants());
      const plainBrood = makeAsher({
        id: 5030,
        kind: 'cinder-brood',
        name: '灰巢重母',
        simX: TURRET_X - 95,
        simY: 480,
        hp: 68,
        maxHp: 68,
        shield: 60,
        radius: 16,
      });
      const namedFission = makeAsher({
        id: 5031,
        kind: 'cinder-brood',
        name: '裂核·灰巢重母',
        simX: TURRET_X + 95,
        simY: 480,
        hp: 85,
        maxHp: 85,
        shield: 72,
        radius: 16,
      });
      const affixFission: TelemetryAsherSnapshot & { readonly eliteAffix: string } = {
        ...makeAsher({
          id: 5032,
          kind: 'cinder-brood',
          name: '灰巢重母',
          simX: TURRET_X + 95,
          simY: 480,
          hp: 85,
          maxHp: 85,
          shield: 72,
          radius: 16,
        }),
        eliteAffix: 'fission',
      };
      for (const tid of ALL_SIX_TURRETS) {
        expect(
          bot.decideAim('tactical', tid, [plainBrood, namedFission], []).aimX,
          `${tid} must prioritize named 裂核·灰巢重母 over equivalent plain cinder-brood at simY=480`,
        ).toBeGreaterThan(TURRET_X + 20);
        expect(
          bot.decideAim('tactical', tid, [plainBrood, affixFission], []).aimX,
          `${tid} must prioritize eliteAffix="fission" cinder-brood over plain cinder-brood at simY=480`,
        ).toBeGreaterThan(TURRET_X + 20);
      }

      // ashrain + #12 sniper-horizon must break fission elite at simY=480 instead of ignoring it for a far dragger
      const farDragger = makeAsher({ id: 5033, kind: 'ash-dragger', simX: TURRET_X - 110, simY: 180 });
      const sniperAim = bot.decideAim('tactical', 'ashrain', [farDragger, namedFission], ['ballistics-sniper-horizon']);
      expect(
        sniperAim.aimX,
        'ashrain + #12 sniper-horizon must intercept fission elite@480 instead of far dragger@180',
      ).toBeGreaterThan(TURRET_X + 40);

      // [R50-A R2 / BLK-2 / R52-8] Commit E10 canonical SSOT 裂核·烬喉远吐 (ember-spitter-fission) beats equidistant
      // plain 烬喉远吐 (lower id) at simY=325 and simY=480 across ALL 6 turrets, incl. ashrain with & without #52 survival-trench-baffle
      const canonicalSpitterName = ASHLINGS.find((a) => a.id === 'ember-spitter')?.name ?? '烬喉远吐';
      const canonicalFissionSpitterName =
        EXPANSION_ELITE_VARIANTS.find((v) => v.id === 'ember-spitter-fission')?.name ?? '裂核·烬喉远吐';
      for (const simY of [325, 480] as const) {
        const plainSpitter = makeAsher({
          id: 5034,
          kind: 'ember-spitter',
          name: canonicalSpitterName,
          simX: TURRET_X - 95,
          simY,
          hp: 36,
          maxHp: 36,
          radius: 12,
        });
        const namedFissionSpitter = makeAsher({
          id: 5035,
          kind: 'ember-spitter',
          name: canonicalFissionSpitterName,
          simX: TURRET_X + 95,
          simY,
          hp: 45,
          maxHp: 45,
          radius: 12,
        });
        const affixFissionSpitter: TelemetryAsherSnapshot & { readonly eliteAffix: string } = {
          ...makeAsher({
            id: 5036,
            kind: 'ember-spitter',
            name: canonicalSpitterName,
            simX: TURRET_X + 95,
            simY,
            hp: 45,
            maxHp: 45,
            radius: 12,
          }),
          eliteAffix: 'fission',
        };
        for (const tid of ALL_SIX_TURRETS) {
          const cardSets: ReadonlyArray<readonly string[]> =
            tid === 'ashrain' ? [[], ['survival-trench-baffle']] : [[]];
          for (const cards of cardSets) {
            const labelSuffix = cards.length > 0 ? `+${cards.join('+')}` : '';
            expect(
              bot.decideAim('tactical', tid, [plainSpitter, namedFissionSpitter], cards).aimX,
              `${tid}${labelSuffix} must prioritize named ${canonicalFissionSpitterName} over equidistant plain ${canonicalSpitterName} at simY=${simY}`,
            ).toBeGreaterThan(TURRET_X + 20);
            expect(
              bot.decideAim('tactical', tid, [plainSpitter, affixFissionSpitter], cards).aimX,
              `${tid}${labelSuffix} must prioritize eliteAffix="fission" ${canonicalSpitterName} over plain ${canonicalSpitterName} at simY=${simY}`,
            ).toBeGreaterThan(TURRET_X + 20);
          }
        }
      }
    });

    it('[R50-6] suppresses phantom detectedBarrelShot when tidereel + #21 returning blade kills kiln-ram-scorch-wake at y=612 without a barrel fire event', () => {
      const bot = createBotPolicyRuntime(readLiveBotCardConstants());
      const cards = ['chassis-gearshift-surge'];
      const adapted = turretDefToCreateSimOptions(TURRET_BY_ID.tidereel);
      const sim = createSimState(20261206, {
        ...adapted,
        enableUpgrades: false,
        maxHp: adapted.maxHp * 20,
        upgradeCards: ALL_IMPLEMENTED_UPGRADE_CARDS,
      });
      sim.tide = 13;
      expect(applyUpgradeCard(sim, 'chassis-gearshift-surge', ALL_IMPLEMENTED_UPGRADE_CARDS)).toBe(true);

      // Keep a live anchor so hasRemainingTideThreats === true when scorch-wake dies
      const anchor = spawnAsherFromSpec(sim, makeDataAsherSpec('slag-carapace', 13), TURRET_X - 140, [], 300);
      anchor.hp = 5_000_000;
      anchor.maxHp = 5_000_000;
      anchor.speed = 0;
      anchor.kbResist = 1;

      // Fire one tidereel returning blade along center lane
      let firedBlade = false;
      for (let i = 0; i < 60 && !firedBlade; i += 1) {
        const evs = stepSim(sim, { aimX: TURRET_X, aimY: 260, holdFire: true, throttleTier: 1 });
        if (evs.some((e) => e.type === 'fire')) {
          firedBlade = true;
        }
      }
      expect(firedBlade).toBe(true);

      // Advance until blade has passed y=612 going outbound and is heading past apex / returning
      for (let i = 0; i < 36; i += 1) {
        stepSim(sim, { aimX: TURRET_X, aimY: 260, holdFire: false, throttleTier: 1 });
      }

      // Place a 1-HP kiln-ram-scorch-wake directly at (TURRET_X, 612) in the returning blade's path
      const ssotSpec = applyEliteAffixToSpec(makeDataAsherSpec('kiln-ram', 13), 'scorch-wake', 13);
      const ram = spawnAsherFromSpec(sim, ssotSpec, TURRET_X, [], 612);
      ram.hp = 1;
      ram.maxHp = 268;
      ram.speed = 0;
      ram.vy = 0;
      ram.kbResist = 1;

      // Seed controller with active #21 surge window and prevHoldFire=false while omitting turret.shotsFired
      // (simulating the heat-delta fallback heuristic when a returning blade kills the ram with no barrel shot)
      const ctrl = bot.createControllerState();
      ctrl.gearshiftTide = 13;
      ctrl.gearshiftCooldownUntilTick = sim.tick + 120;
      ctrl.gearshiftSurgeEndTick = sim.tick + 40;
      ctrl.gearshiftSurgeStartTick = sim.tick - 5;
      ctrl.gearshiftSurgeOriginTier = 0;
      ctrl.gearshiftSurgeShotsUsed = 0;
      ctrl.lastShotTick = sim.tick - 60;
      ctrl.lastShotTier = 1;

      const buildSnap = (): TelemetryAsherSnapshot[] =>
        sim.ashers
          .filter((a) => a.hp > 0)
          .map((a) =>
            makeAsher({
              id: a.id,
              kind: a.kind,
              name: a.name,
              simX: a.x,
              simY: a.y,
              radius: a.radius,
              hp: a.hp,
              maxHp: a.maxHp,
              shield: a.shield,
            }),
          );

      // Observe pre-kill frame (heat ~40, ram alive at y=612)
      sim.turret.heat = 40;
      sim.turret.fireCooldown = 1.5; // keep barrel locked in reload so zero 'fire' event occurs
      bot.decideThrottleAction(
        'tactical',
        'tidereel',
        {
          tick: sim.tick,
          tide: 13,
          hitstopMs: 0,
          hp: sim.hp,
          maxHp: sim.maxHp,
          hasEngageable: true,
          ashers: buildSnap(),
          turret: {
            heat: sim.turret.heat,
            maxHeat: sim.turret.spec.maxHeat,
            overheated: false,
            throttleTier: 1,
            inRedlineZone: false,
          },
        },
        ctrl,
        cards,
      );
      ctrl.lastHoldFire = false;
      const preKillLastShotTick = ctrl.lastShotTick;
      const preKillDetected = ctrl.detectedShotCount;
      const preKillSurgeShots = ctrl.gearshiftSurgeShotsUsed;

      let sawBladeKill = false;
      let sawBarrelFireOnKill = false;
      for (let step = 0; step < 90 && !sawBladeKill; step += 1) {
        sim.turret.fireCooldown = 1.5;
        const heatBefore = sim.turret.heat;
        const evs = stepSim(sim, { aimX: TURRET_X, aimY: 260, holdFire: true, throttleTier: 1 });
        if (evs.some((e) => e.type === 'kill' && e.targetId === ram.id)) {
          sawBladeKill = true;
          sawBarrelFireOnKill = evs.some((e) => e.type === 'fire');
          expect(sim.turret.heat - heatBefore, 'real stepSim must apply +8 scorch-wake near-death heat').toBeGreaterThan(6);
        }
        ctrl.lastHoldFire = false;
        bot.decideThrottleAction(
          'tactical',
          'tidereel',
          {
            tick: sim.tick,
            tide: 13,
            hitstopMs: 0,
            hp: sim.hp,
            maxHp: sim.maxHp,
            hasEngageable: true,
            ashers: buildSnap(),
            turret: {
              heat: sim.turret.heat,
              maxHeat: sim.turret.spec.maxHeat,
              overheated: sim.turret.overheated,
              throttleTier: sim.turret.throttleTier,
              inRedlineZone: sim.turret.inRedlineZone,
            },
          },
          ctrl,
          cards,
        );
      }

      expect(sawBladeKill, 'returning blade must kill kiln-ram-scorch-wake at y=612').toBe(true);
      expect(sawBarrelFireOnKill, 'zero barrel fire event during returning-blade kill').toBe(false);
      expect(ctrl.detectedShotCount, 'must NOT count +8 near-death heat as a barrel shot').toBe(preKillDetected);
      expect(ctrl.lastShotTick, 'must NOT advance lastShotTick on +8 near-death heat').toBe(preKillLastShotTick);
      expect(ctrl.gearshiftSurgeShotsUsed, 'must NOT consume #21 surge shot on +8 near-death heat').toBe(preKillSurgeShots);

      // Simultaneous real barrel shot (+8 shot + +8 near-death heat = +16) MUST still register 1 shot
      const simCtrl = bot.createControllerState();
      simCtrl.lastShotTick = 10;
      simCtrl.lastShotTier = 1;
      const aliveRam = makeAsher({ id: 5040, kind: 'kiln-ram', name: '灼尾·焦炉撞角', simY: 612, hp: 10, maxHp: 268 });
      const aliveAnchor = makeAsher({ id: 5041, kind: 'slag-carapace', simY: 300 });
      bot.decideThrottleAction(
        'tactical',
        'tidereel',
        {
          tick: 100,
          tide: 13,
          hitstopMs: 0,
          hp: 116,
          maxHp: 116,
          hasEngageable: true,
          ashers: [aliveAnchor, aliveRam],
          turret: { heat: 40, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: false },
        },
        simCtrl,
        [],
      );
      simCtrl.lastHoldFire = false;
      const shotHeat = bot.BASE_HEAT_PER_SHOT.tidereel ?? 8;
      bot.decideThrottleAction(
        'tactical',
        'tidereel',
        {
          tick: 101,
          tide: 13,
          hitstopMs: 0,
          hp: 116,
          maxHp: 116,
          hasEngageable: true,
          ashers: [aliveAnchor],
          turret: { heat: 40 + shotHeat + 8 - 0.3, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: false },
        },
        simCtrl,
        [],
      );
      expect(simCtrl.detectedShotCount, 'real shot coinciding with +8 near-death heat must still be detected').toBe(1);

      // [R50-A R2 / BLK-1] Near-wall scorch-wake kills at simY=750 & 800 emit +8 near-death heat (NOT +12 breach,
      // which triggers strictly at DEFENSE_LINE_Y=820); simultaneous real barrel shots (shotsFired omitted) MUST register.
      const nearWallCases: ReadonlyArray<readonly [TurretId, 0 | 1]> = [
        ['ashrain', 1],
        ['ashlance', 0],
        ['ridgebreaker', 0],
        ['tidereel', 0],
        ['mawbore', 0],
      ];
      for (const killSimY of [750, 800] as const) {
        for (const [tid, tier] of nearWallCases) {
          const nwCtrl = bot.createControllerState();
          nwCtrl.lastShotTick = 10;
          nwCtrl.lastShotTier = tier;
          const nearWallRam = makeAsher({
            id: 5045,
            kind: 'kiln-ram',
            name: '灼尾·焦炉撞角',
            simY: killSimY,
            hp: 10,
            maxHp: 268,
          });
          bot.decideThrottleAction(
            'tactical',
            tid,
            {
              tick: 100,
              tide: 13,
              hitstopMs: 0,
              hp: 116,
              maxHp: 116,
              hasEngageable: true,
              ashers: [aliveAnchor, nearWallRam],
              turret: { heat: 30, maxHeat: 100, overheated: false, throttleTier: tier, inRedlineZone: false },
            },
            nwCtrl,
            [],
          );
          nwCtrl.lastHoldFire = false;
          const baseHeat = bot.BASE_HEAT_PER_SHOT[tid] ?? 8;
          const tierMult = bot.TIER_HEAT_MULT[tier] ?? 1;
          const coolTick = (bot.BASE_COOL_RATE[tid] ?? 20) / 60;
          bot.decideThrottleAction(
            'tactical',
            tid,
            {
              tick: 101,
              tide: 13,
              hitstopMs: 0,
              hp: 116,
              maxHp: 116,
              hasEngageable: true,
              ashers: [aliveAnchor],
              turret: {
                heat: 30 + baseHeat * tierMult + 8 - coolTick,
                maxHeat: 100,
                overheated: false,
                throttleTier: tier,
                inRedlineZone: false,
              },
            },
            nwCtrl,
            [],
          );
          expect(
            nwCtrl.detectedShotCount,
            `${tid} T${tier} simultaneous real shot + near-wall scorch-wake kill at simY=${killSimY} (+8 heat) must register 1 shot`,
          ).toBe(1);
        }
      }

      // +12 breach heat at DEFENSE_LINE_Y=820 reachability (prev simY=819) is also suppressed, and prevNearScorchWakeIds resets on tide change / backward tick / overheat
      const breachCtrl = bot.createControllerState();
      breachCtrl.lastShotTick = 10;
      breachCtrl.lastShotTier = 1;
      const breachingRam = makeAsher({ id: 5042, kind: 'kiln-ram', name: '灼尾·焦炉撞角', simY: 819, hp: 200, maxHp: 268 });
      bot.decideThrottleAction(
        'tactical',
        'ashlance',
        {
          tick: 100,
          tide: 13,
          hitstopMs: 0,
          hp: 116,
          maxHp: 116,
          hasEngageable: true,
          ashers: [aliveAnchor, breachingRam],
          turret: { heat: 30, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: false },
        },
        breachCtrl,
        [],
      );
      expect(breachCtrl.prevNearScorchWakeIds).toEqual([5042]);
      breachCtrl.lastHoldFire = false;
      bot.decideThrottleAction(
        'tactical',
        'ashlance',
        {
          tick: 101,
          tide: 13,
          hitstopMs: 0,
          hp: 116,
          maxHp: 116,
          hasEngageable: true,
          ashers: [aliveAnchor],
          turret: { heat: 41.7, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: false },
        },
        breachCtrl,
        [],
      );
      expect(breachCtrl.detectedShotCount, '+12 scorch-wake breach heat at prev simY=819 (DEFENSE_LINE_Y=820 reach) must NOT register as a barrel shot').toBe(0);

      // Reset verification: tide transition, backward tick, and overheat all clear prevNearScorchWakeIds
      const resetCtrl = bot.createControllerState();
      resetCtrl.prevNearScorchWakeIds = [5043];
      resetCtrl.prevNearScorchWakeYs = [612];
      resetCtrl.lastObservedTide = 13;
      resetCtrl.lastSeenTick = 200;
      resetCtrl.lastHeatRatio = 0.3;
      resetCtrl.lastShotTick = 100;
      resetCtrl.lastShotTier = 1;
      bot.decideThrottleAction(
        'tactical',
        'tidereel',
        {
          tick: 201,
          tide: 14,
          hitstopMs: 0,
          hp: 116,
          maxHp: 116,
          hasEngageable: true,
          ashers: [aliveAnchor],
          turret: { heat: 30 + shotHeat - 0.3, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: false },
        },
        resetCtrl,
        [],
      );
      expect(resetCtrl.detectedShotCount, 'tide transition must clear prior-tide prevNearScorchWakeIds so real T14 shot registers').toBe(1);
      expect(resetCtrl.prevNearScorchWakeIds).toEqual([]);

      resetCtrl.prevNearScorchWakeIds = [5044];
      resetCtrl.prevNearScorchWakeYs = [612];
      bot.decideThrottleAction(
        'tactical',
        'tidereel',
        {
          tick: 50,
          tide: 14,
          hitstopMs: 0,
          hp: 116,
          maxHp: 116,
          hasEngageable: true,
          ashers: [aliveAnchor],
          turret: { heat: 30, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: false },
        },
        resetCtrl,
        [],
      );
      expect(resetCtrl.prevNearScorchWakeIds, 'backward tick must clear prevNearScorchWakeIds').toEqual([]);

      bot.decideThrottleAction(
        'tactical',
        'tidereel',
        {
          tick: 51,
          tide: 14,
          hitstopMs: 0,
          hp: 116,
          maxHp: 116,
          hasEngageable: true,
          ashers: [aliveAnchor, aliveRam],
          turret: { heat: 100, maxHeat: 100, overheated: true, throttleTier: 1, inRedlineZone: false },
        },
        resetCtrl,
        [],
      );
      expect(resetCtrl.prevNearScorchWakeIds, 'overheat must clear prevNearScorchWakeIds').toEqual([]);
    });

    it('[R50-A Bonus] aligns Boss #79B heat>=0 vent-deflect monotonicity and R49-A R2 Note #3 holdFireDuringHitstop !hasBossInterruptTelegraph', () => {
      const bot = createBotPolicyRuntime(readLiveBotCardConstants());

      // (a) #79B: barrel that cooled to heat===0 (with shotsFired>0) or low heat=1.0 cooling to 0 during telegraph STILL vent-deflects
      const flareBoss = makeAsher({
        id: 5050,
        kind: 'tidebringer-ironspine',
        name: '铁脊执潮者',
        isBoss: true,
        formIndex: 2,
        telegraphKind: 'heat_flare',
        simX: TURRET_X,
        simY: 480,
      }) as TelemetryAsherSnapshot & { telegraphTicksLeft?: number };
      flareBoss.telegraphTicksLeft = 8;

      for (const testHeat of [0, 1.0]) {
        const dec = bot.decideThrottleAction(
          'tactical',
          'ashrain',
          {
            tick: 200,
            tide: 5,
            hitstopMs: 0,
            hp: 116,
            maxHp: 116,
            hasEngageable: true,
            ashers: [flareBoss],
            turret: {
              heat: testHeat,
              maxHeat: 100,
              overheated: false,
              throttleTier: 1,
              inRedlineZone: false,
              shotsFired: 12,
            },
          },
          bot.createControllerState(),
          [],
        );
        expect(dec.holdFire, `#79B heat=${testHeat} with shotsFired=12 must holdFire to vent-deflect`).toBe(true);
      }

      // [R50-A R2 / NB-2] Non-finite (NaN / +-Infinity) or <=0 numeric shotsFired must reject vent-deflect,
      // while omitted (undefined) shotsFired stays compatible with live Chrome telemetry
      for (const badShots of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 0, -1]) {
        const decBad = bot.decideThrottleAction(
          'tactical',
          'ashrain',
          {
            tick: 200,
            tide: 5,
            hitstopMs: 0,
            hp: 116,
            maxHp: 116,
            hasEngageable: true,
            ashers: [flareBoss],
            turret: {
              heat: 20,
              maxHeat: 100,
              overheated: false,
              throttleTier: 1,
              inRedlineZone: false,
              shotsFired: badShots,
            },
          },
          bot.createControllerState(),
          [],
        );
        expect(decBad.holdFire, `shotsFired=${String(badShots)} must reject heat_flare vent-deflect`).toBe(false);
      }
      const decOmitted = bot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          tick: 200,
          tide: 5,
          hitstopMs: 0,
          hp: 116,
          maxHp: 116,
          hasEngageable: true,
          ashers: [flareBoss],
          turret: {
            heat: 20,
            maxHeat: 100,
            overheated: false,
            throttleTier: 1,
            inRedlineZone: false,
          },
        },
        bot.createControllerState(),
        [],
      );
      expect(decOmitted.holdFire, 'omitted shotsFired (undefined) must stay compatible with vent-deflect').toBe(true);

      // Real stepSim confirmation: barrel at heat=0.5 cools to 0 during heat_flare telegraph and triggers counterplayBreak=true
      const sim = createSimState(20261207, {
        ...turretDefToCreateSimOptions(TURRET_BY_ID.ashrain),
        startTide: 5,
        enableUpgrades: false,
        maxHp: 5000,
        upgradeCards: ALL_IMPLEMENTED_UPGRADE_CARDS,
      });
      for (let i = 0; i < 600 && !sim.ashers.some((a) => a.isBoss); i += 1) {
        stepSim(sim, { aimX: TURRET_X, aimY: 260, holdFire: false, throttleTier: 1 });
      }
      const boss = sim.ashers.find((a) => a.isBoss)!;
      sim.ashers.splice(0, sim.ashers.length, boss);
      boss.y = 480;
      boss.formIndex = 2;
      boss.phaseTransitionTicks = 0;
      boss.maxHp = 5_000_000;
      boss.hp = 2_500_000;
      boss.shield = 0;
      boss.maxShield = 0;
      // Fire 1 shot so shotsFired > 0, then settle heat to 0.5 right as telegraph enters vent window
      stepSim(sim, { aimX: boss.x, aimY: boss.y, holdFire: true, throttleTier: 1 });
      expect(sim.turret.shotsFired).toBeGreaterThan(0);
      sim.turret.heat = 0.5;
      sim.turret.recoil = 0;
      sim.turret.fireCooldown = 0;
      boss.telegraphKind = 'heat_flare';
      boss.telegraphTicksLeft = 10;
      boss.telegraphTotalTicks = 54;
      const ventCtrl = bot.createControllerState();
      let deflectedAtZeroHeat = false;
      for (let t = 0; t < 15; t += 1) {
        const bSnap = makeAsher({
          id: boss.id,
          kind: boss.kind,
          name: boss.name,
          isBoss: true,
          formIndex: 2,
          telegraphKind: boss.telegraphKind ?? null,
          simX: boss.x,
          simY: boss.y,
          hp: boss.hp,
          maxHp: boss.maxHp,
          radius: boss.radius,
        }) as TelemetryAsherSnapshot & { telegraphTicksLeft?: number };
        bSnap.telegraphTicksLeft = boss.telegraphTicksLeft ?? 0;
        const dec = bot.decideThrottleAction(
          'tactical',
          'ashrain',
          {
            tick: sim.tick,
            tide: 5,
            hitstopMs: 0,
            hp: sim.hp,
            maxHp: sim.maxHp,
            hasEngageable: true,
            ashers: [bSnap],
            turret: {
              heat: sim.turret.heat,
              maxHeat: sim.turret.spec.maxHeat,
              overheated: sim.turret.overheated,
              throttleTier: sim.turret.throttleTier,
              inRedlineZone: sim.turret.inRedlineZone,
              shotsFired: sim.turret.shotsFired,
            },
          },
          ventCtrl,
          [],
        );
        const evs = stepSim(sim, { aimX: boss.x, aimY: boss.y, holdFire: !dec.holdFire, throttleTier: 1 });
        if (
          evs.some(
            (e) =>
              e.type === 'boss_ability' &&
              e.abilityKind === 'heat_flare' &&
              e.phase === 'trigger' &&
              e.counterplayBreak === true,
          )
        ) {
          deflectedAtZeroHeat = true;
          expect(sim.turret.heat).toBe(0);
        }
      }
      expect(deflectedAtZeroHeat, 'low-heat barrel cooling to 0 during telegraph must deflect heat_flare via #79B').toBe(true);

      // (b) R49-A R2 Note #3: holdFireDuringHitstop honors !hasBossInterruptTelegraph consistently with active thermal path
      const normalBoss = makeAsher({
        id: 5051,
        kind: 'tidebringer-ironspine',
        name: '铁脊执潮者',
        isBoss: true,
        formIndex: 2,
        telegraphKind: null,
        simX: TURRET_X,
        simY: 450,
      });
      const barrageBoss = makeAsher({
        ...normalBoss,
        telegraphKind: 'ranged_barrage',
      });
      const cryoNoInt = bot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          tick: 300,
          tide: 5,
          hitstopMs: 24,
          hp: 116,
          maxHp: 116,
          hasEngageable: true,
          ashers: [normalBoss],
          turret: { heat: 48, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: false },
        },
        bot.createControllerState(),
        ['chassis-cryo-inversion-core'],
      );
      const cryoWithInt = bot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          tick: 300,
          tide: 5,
          hitstopMs: 24,
          hp: 116,
          maxHp: 116,
          hasEngageable: true,
          ashers: [barrageBoss],
          turret: { heat: 48, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: false },
        },
        bot.createControllerState(),
        ['chassis-cryo-inversion-core'],
      );
      expect(cryoNoInt.holdFire, '#26 cryo hitstop without interrupt telegraph holds fire above penaltyStart').toBe(true);
      expect(cryoWithInt.holdFire, '#26 cryo hitstop during Boss interrupt telegraph must NOT hold fire').toBe(false);

      const ventHitstopCtrl = bot.createControllerState();
      ventHitstopCtrl.ventBarrierCycleActive = true;
      const ventWithInt = bot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          tick: 305,
          tide: 5,
          hitstopMs: 24,
          hp: 116,
          maxHp: 116,
          hasEngageable: true,
          ashers: [barrageBoss],
          turret: { heat: 60, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: false },
        },
        ventHitstopCtrl,
        ['survival-emergency-purge-shield'],
      );
      expect(ventWithInt.holdFire, '#16 ventBarrierCycleActive during hitstop with Boss interrupt telegraph must NOT hold fire').toBe(false);
    });
  });

  describe('43. R51-A & R52-Audit 50-Card Batch 3B (#25/#32/#45/#46/#53), Q3/Q5 #31/#39, #22 Sub-Redline Fix, Slow-Turret Vent-Deflect & Pacing Floor', () => {
    const ALL_SIX_TURRETS: readonly TurretId[] = [
      'ashrain',
      'ashlance',
      'tidereel',
      'mawbore',
      'ridgebreaker',
      'cinderlob',
    ];
    const FULL_50_CARDS = [...ALL_UPGRADE_CARDS, ...BATCH3A_EXPANSION_CARDS, ...BATCH3B_EXPANSION_CARDS];

    it('[R51-1] registers all 50 cards (incl. Batch 3B #25/#32/#45/#46/#53) with dynamic Q6 SSOT constants, blank-VM & harness parity, and explicit scoreUpgradeChoice rules', () => {
      const liveConsts = readLiveBotCardConstants();
      const liveBot = createBotPolicyRuntime(liveConsts);
      const defaultBot = createBotPolicyRuntime();
      const expectedConflicts = buildCardConflictMap(FULL_50_CARDS);
      const expectedExcluded = buildCardExcludedTurretsMap(FULL_50_CARDS);

      expect(liveBot.KNOWN_RULE_CARD_IDS.length).toBe(50);
      for (const card of BATCH3B_EXPANSION_CARDS) {
        expect(liveBot.KNOWN_RULE_CARD_IDS, `liveBot missing ${card.id}`).toContain(card.id);
        expect(defaultBot.KNOWN_RULE_CARD_IDS, `defaultBot missing ${card.id}`).toContain(card.id);
      }

      // Live Q6 SSOT constants parity
      const sbEff = BATCH3B_CARD_BY_ID['chassis-slag-bleed-cooler']?.ruleHook.effects.find((e) => e.kind === 'slag_bleed_heat_band');
      const cbEff = BATCH3B_CARD_BY_ID['chassis-choke-bore-sabot']?.ruleHook.effects.find((e) => e.kind === 'choke_bore_sabot');
      const bhEff = BATCH3B_CARD_BY_ID['survival-emergency-bulkhead']?.ruleHook.effects.find((e) => e.kind === 'emergency_bulkhead_last_stand');
      const bpEff = EXPANSION_CARD_BY_ID['ballistics-casing-bypass']?.ruleHook.effects.find((e) => e.kind === 'casing_bypass_core');
      expect(sbEff?.kind).toBe('slag_bleed_heat_band');
      expect(cbEff?.kind).toBe('choke_bore_sabot');
      expect(bhEff?.kind).toBe('emergency_bulkhead_last_stand');
      expect(bpEff?.kind).toBe('casing_bypass_core');
      if (sbEff?.kind === 'slag_bleed_heat_band') {
        expect(liveConsts.slagBleedCeaseFireDelaySec).toBeCloseTo(sbEff.ceaseFireDelaySec, 6);
        expect(liveConsts.slagBleedBandDepthRoadUnits).toBeCloseTo(sbEff.bandDepthRoadUnits, 6);
        expect(defaultBot.CARD_CONSTANTS.slagBleedCeaseFireDelaySec).toBeCloseTo(sbEff.ceaseFireDelaySec, 6);
        expect(defaultBot.CARD_CONSTANTS.slagBleedBandDepthRoadUnits).toBeCloseTo(sbEff.bandDepthRoadUnits, 6);
      }
      if (cbEff?.kind === 'choke_bore_sabot') {
        expect(liveConsts.chokeBoreFireRateMult).toBeCloseTo(cbEff.fireRateMultiplier, 6);
        expect(liveConsts.chokeBoreHeatPerShotMult).toBeCloseTo(cbEff.heatPerShotMultiplier, 6);
        expect(liveConsts.chokeBoreOptimalRangeMinRoadUnits).toBeCloseTo(cbEff.optimalRangeMinRoadUnits, 6);
        expect(defaultBot.CARD_CONSTANTS.chokeBoreFireRateMult).toBeCloseTo(cbEff.fireRateMultiplier, 6);
        expect(defaultBot.CARD_CONSTANTS.chokeBoreHeatPerShotMult).toBeCloseTo(cbEff.heatPerShotMultiplier, 6);
        expect(defaultBot.CARD_CONSTANTS.chokeBoreOptimalRangeMinRoadUnits).toBeCloseTo(cbEff.optimalRangeMinRoadUnits, 6);
      }
      if (bhEff?.kind === 'emergency_bulkhead_last_stand') {
        expect(liveConsts.emergencyBulkheadPostTriggerCoolMult).toBeCloseTo(bhEff.postTriggerCoolMultiplier, 6);
        expect(liveConsts.emergencyBulkheadFireRateBoostMult).toBeCloseTo(bhEff.fireRateBoostMultiplier, 6);
        expect(defaultBot.CARD_CONSTANTS.emergencyBulkheadPostTriggerCoolMult).toBeCloseTo(bhEff.postTriggerCoolMultiplier, 6);
        expect(defaultBot.CARD_CONSTANTS.emergencyBulkheadFireRateBoostMult).toBeCloseTo(bhEff.fireRateBoostMultiplier, 6);
      }
      if (bpEff?.kind === 'casing_bypass_core') {
        expect(liveConsts.casingBypassShieldRatio).toBeCloseTo(bpEff.shieldBypassRatio, 6);
        expect(defaultBot.CARD_CONSTANTS.casingBypassShieldRatio).toBeCloseTo(bpEff.shieldBypassRatio, 6);
      }

      // 50-card conflict & exclusion 1:1 parity + blank-VM verification
      expect(liveConsts.cardConflicts).toEqual(expectedConflicts);
      expect(defaultBot.CARD_CONSTANTS.cardConflicts).toEqual(expectedConflicts);
      expect(liveConsts.cardExcludedTurrets).toEqual(expectedExcluded);
      expect(defaultBot.CARD_CONSTANTS.cardExcludedTurrets).toEqual(expectedExcluded);
      const vmFactory = new Script(`(${createBotPolicyRuntime.toString()})`).runInContext(
        createContext({}),
      ) as typeof createBotPolicyRuntime;
      const vmBot = vmFactory();
      expect(Object.keys(vmBot.CARD_CONSTANTS).sort()).toEqual(Object.keys(liveConsts).sort());
      expect(vmBot.CARD_CONSTANTS.cardConflicts).toEqual(expectedConflicts);
      expect(vmBot.CARD_CONSTANTS.cardExcludedTurrets).toEqual(expectedExcluded);
      const harnessScript = buildBrowserHarnessScript({
        mode: 'normal',
        turretId: 'mawbore',
        policy: 'tactical',
        maxFrames: 60,
        warmupFrames: 0,
        ticksPerFrame: 1,
        screenshotsEnabled: false,
        metaSeed: {
          primaryKey: 'ashtide_meta_v2',
          backupKey: 'ashtide_meta_v2_backup',
          serializedEnvelope: '{}',
          selectedTurretId: 'mawbore',
          checksum: 'test-checksum',
        },
      });
      expect(() => new Script(harnessScript)).not.toThrow();

      // Synthetic override proves dynamic wiring (drift-proof against future tuning)
      const overrideBot = createBotPolicyRuntime({
        ...liveConsts,
        chokeBoreHeatPerShotMult: 1.65,
        chokeBoreFireRateMult: 0.7,
        emergencyBulkheadFireRateBoostMult: 1.45,
      });
      expect(overrideBot.computeEffectiveHeatPerShot('mawbore', ['chassis-choke-bore-sabot'], 138, 138)).toBeCloseTo(
        TURRET_BY_ID.mawbore.stats.heatPerShot * 1.65,
        4,
      );
      expect(overrideBot.computeEffectiveFireRate('mawbore', ['chassis-choke-bore-sabot'], 138, 138)).toBeCloseTo(
        TURRET_BY_ID.mawbore.stats.fireRate * 0.7,
        4,
      );
      expect(overrideBot.computeEffectiveFireRate('ridgebreaker', ['survival-emergency-bulkhead'], 1, 97)).toBeCloseTo(
        TURRET_BY_ID.ridgebreaker.stats.fireRate * 1.45,
        4,
      );

      // Explicit scoreUpgradeChoice rules for all 5 Batch 3B cards
      const cleanCtx = { hp: 120, maxHp: 120, tide: 8, appliedCardIds: [] as string[] };
      const hurtCtx = { hp: 50, maxHp: 120, tide: 8, appliedCardIds: [] as string[] };
      const sentinel = { id: 'survival-recoil-bulwark', name: '静默自修', kind: 'rule_card' as const };
      const neutral = { id: 'unknown-neutral-50', name: '中性参照', kind: 'rule_card' as const };

      // #25 conflicts with #04/#24 (score 5 < 10 sentinel)
      expect(
        liveBot.selectUpgradeChoiceIndex(
          'tactical',
          'ashrain',
          [{ id: 'chassis-slag-bleed-cooler', name: '沥渣导热管', kind: 'rule_card' }, sentinel],
          { ...cleanCtx, appliedCardIds: ['chassis-overheat-blast'] },
        ),
      ).toBe(1);
      expect(
        liveBot.selectUpgradeChoiceIndex(
          'tactical',
          'ashlance',
          [{ id: 'chassis-slag-bleed-cooler', name: '沥渣导热管', kind: 'rule_card' }, sentinel],
          { ...cleanCtx, appliedCardIds: ['chassis-furnace-overpressure'] },
        ),
      ).toBe(1);

      // #32 strong on mawbore/ashrain, rejected (5 < 10) on excluded turrets
      for (const tid of ['mawbore', 'ashrain'] as const) {
        expect(
          liveBot.selectUpgradeChoiceIndex(
            'tactical',
            tid,
            [{ id: 'chassis-choke-bore-sabot', name: '缩膛收束套', kind: 'rule_card' }, neutral],
            cleanCtx,
          ),
          `#32 must beat neutral on ${tid}`,
        ).toBe(0);
      }
      for (const tid of ['ridgebreaker', 'ashlance', 'cinderlob', 'tidereel'] as const) {
        expect(
          liveBot.selectUpgradeChoiceIndex(
            'tactical',
            tid,
            [{ id: 'chassis-choke-bore-sabot', name: '缩膛收束套', kind: 'rule_card' }, sentinel],
            cleanCtx,
          ),
          `#32 must be rejected on excluded ${tid}`,
        ).toBe(1);
      }

      // #45 requires status enablers: loses to neutral without status enabler on ashrain, beats neutral with #11 or on cinderlob
      expect(
        liveBot.selectUpgradeChoiceIndex(
          'tactical',
          'ashrain',
          [{ id: 'ballistics-slag-contagion', name: '灰疫传裂', kind: 'rule_card' }, neutral],
          cleanCtx,
        ),
        '#45 without status enabler must lose to neutral on ashrain',
      ).toBe(1);
      expect(
        liveBot.selectUpgradeChoiceIndex(
          'tactical',
          'ashrain',
          [{ id: 'ballistics-slag-contagion', name: '灰疫传裂', kind: 'rule_card' }, neutral],
          { ...cleanCtx, appliedCardIds: ['ballistics-gravity-tether'] },
        ),
        '#45 with #11 gravity-tether must beat neutral on ashrain',
      ).toBe(0);
      expect(
        liveBot.selectUpgradeChoiceIndex(
          'tactical',
          'cinderlob',
          [{ id: 'ballistics-slag-contagion', name: '灰疫传裂', kind: 'rule_card' }, neutral],
          cleanCtx,
        ),
        '#45 on native-burn cinderlob must beat neutral',
      ).toBe(0);
      expect(
        liveBot.selectUpgradeChoiceIndex(
          'tactical',
          'ashrain',
          [{ id: 'ballistics-slag-contagion', name: '灰疫传裂', kind: 'rule_card' }, neutral],
          { ...cleanCtx, appliedCardIds: ['ballistics-arc-conductor'] },
        ),
        '#45 with #40 arc-conductor (Commit Q8 status source) must beat neutral on ashrain',
      ).toBe(0);
      expect(
        liveBot.selectUpgradeChoiceIndex(
          'tactical',
          'ashrain',
          [{ id: 'ballistics-slag-contagion', name: '灰疫传裂', kind: 'rule_card' }, neutral],
          { ...cleanCtx, appliedCardIds: ['ballistics-arc-pylon-beacon'] },
        ),
        '#45 with only #42 arc-pylon-beacon (not a Commit Q8 status source) must lose to neutral on ashrain',
      ).toBe(1);

      // #46 values shred & tide >= 5; both #45 & #46 count in directTaxCount
      expect(
        liveBot.selectUpgradeChoiceIndex(
          'tactical',
          'ridgebreaker',
          [{ id: 'ballistics-shred-resonance', name: '蚀甲共鸣链', kind: 'rule_card' }, neutral],
          { ...cleanCtx, tide: 8 },
        ),
        '#46 on high-shred ridgebreaker at tide 8 must beat neutral',
      ).toBe(0);
      const threeTaxWith3B = {
        ...cleanCtx,
        appliedCardIds: ['ballistics-slag-contagion', 'ballistics-shred-resonance', 'ballistics-arc-conductor'],
      };
      expect(
        liveBot.selectUpgradeChoiceIndex(
          'tactical',
          'ashrain',
          [
            { id: 'ballistics-pain-shackle', name: '痛觉铁链', kind: 'rule_card' },
            { id: 'tide-blood-surge', name: '催潮赌注', kind: 'rule_card' },
          ],
          threeTaxWith3B,
        ),
        '#45 & #46 must count toward directTaxCount so 4th tax card loses to tide-blood-surge (40)',
      ).toBe(1);

      // #53 relic survivability: strong when hurt or paired with #03 redline-adrenaline
      expect(
        liveBot.selectUpgradeChoiceIndex(
          'tactical',
          'ashrain',
          [{ id: 'survival-emergency-bulkhead', name: '绝境铁闸', kind: 'rule_card' }, neutral],
          hurtCtx,
        ),
        '#53 must beat neutral when hurt',
      ).toBe(0);
    });

    it('[R51-1 / R52-2b / Q10D] models #32 chassis-choke-bore-sabot (0.86x FR, 1.28x heat, extended mawbore range & tight spread) with 0 overheats under 1-tick lag', () => {
      const bot = createBotPolicyRuntime(readLiveBotCardConstants());
      // mawbore mid-range enemy at dist=520, simY=340: cardless holds fire, #32 engages immediately!
      const midTarget = [makeAsher({ id: 5101, kind: 'ash-dragger', simX: TURRET_X, simY: 340 })];
      expect(bot.decideAim('tactical', 'mawbore', midTarget, []).holdFire).toBe(true);
      expect(bot.decideAim('tactical', 'mawbore', midTarget, ['chassis-choke-bore-sabot']).holdFire).toBe(false);

      // Real 1-tick-lag stepSim trial on mawbore + #32 and ashrain + #32
      for (const tid of ['mawbore', 'ashrain'] as const) {
        const adapted = turretDefToCreateSimOptions(TURRET_BY_ID[tid]);
        const sim = createSimState(20261208, {
          ...adapted,
          enableUpgrades: false,
          maxHp: adapted.maxHp * 20,
          upgradeCards: FULL_50_CARDS,
        });
        sim.tide = 8;
        expect(applyUpgradeCard(sim, 'chassis-choke-bore-sabot', FULL_50_CARDS)).toBe(true);
        const target = spawnAsherFromSpec(sim, makeDataAsherSpec('slag-carapace', 8), TURRET_X, [], 560);
        target.hp = 5_000_000;
        target.maxHp = 5_000_000;
        target.shield = 0;
        target.maxShield = 0;
        target.speed = 0;
        target.vy = 0;
        target.kbResist = 1;

        const ctrl = bot.createControllerState();
        let pendingAction: 'up' | 'down' | 'none' = 'none';
        let overheats = 0;
        let shots = 0;
        for (let t = 0; t < 1800; t += 1) {
          target.y = 560;
          target.hp = 5_000_000;
          const dec = bot.decideThrottleAction(
            'tactical',
            tid,
            {
              tick: sim.tick,
              tide: 8,
              hitstopMs: 0,
              hp: sim.hp,
              maxHp: sim.maxHp,
              hasEngageable: true,
              aimX: target.x,
              aimY: target.y,
              ashers: [makeAsher({ id: target.id, kind: target.kind, simX: target.x, simY: target.y, hp: target.hp, maxHp: target.maxHp, radius: target.radius })],
              turret: {
                heat: sim.turret.heat,
                maxHeat: sim.turret.spec.maxHeat,
                overheated: sim.turret.overheated,
                throttleTier: sim.turret.throttleTier,
                inRedlineZone: sim.turret.inRedlineZone,
                shotsFired: sim.turret.shotsFired,
              },
            },
            ctrl,
            ['chassis-choke-bore-sabot'],
          );
          const nt = (
            pendingAction === 'up'
              ? Math.min(3, sim.turret.throttleTier + 1)
              : pendingAction === 'down'
                ? Math.max(0, sim.turret.throttleTier - 1)
                : sim.turret.throttleTier
          ) as 0 | 1 | 2 | 3;
          pendingAction = dec.action;
          const wasOh = sim.turret.overheated;
          const evs = stepSim(sim, { aimX: target.x, aimY: target.y, holdFire: !dec.holdFire, throttleTier: nt });
          if (evs.some((e) => e.type === 'fire')) shots += 1;
          if (!wasOh && sim.turret.overheated) overheats += 1;
        }
        expect(overheats, `${tid} +#32 must have 0 overheats under 1-tick lag`).toBe(0);
        expect(shots, `${tid} +#32 must fire actively`).toBeGreaterThan(25);
      }
    });

    it('[R51-1 / R52-2c] runs intentional cool-vent burst cycle on #25 chassis-slag-bleed-cooler (0 overheats, t0Ratio < 0.55, slagBandTicks > 0) across all 6 turrets under 1-tick lag', () => {
      const bot = createBotPolicyRuntime(readLiveBotCardConstants());
      for (const tid of ALL_SIX_TURRETS) {
        const adapted = turretDefToCreateSimOptions(TURRET_BY_ID[tid]);
        const sim = createSimState(20261208, {
          ...adapted,
          enableUpgrades: false,
          maxHp: adapted.maxHp * 20,
          upgradeCards: FULL_50_CARDS,
        });
        sim.tide = 8;
        expect(applyUpgradeCard(sim, 'chassis-slag-bleed-cooler', FULL_50_CARDS)).toBe(true);
        const target = spawnAsherFromSpec(sim, makeDataAsherSpec('slag-carapace', 8), TURRET_X, [], 700);
        target.hp = 5_000_000;
        target.maxHp = 5_000_000;
        target.shield = 0;
        target.maxShield = 0;
        target.speed = 0;
        target.vy = 0;
        target.kbResist = 1;

        const ctrl = bot.createControllerState();
        let pendingAction: 'up' | 'down' | 'none' = 'none';
        let overheats = 0;
        let shots = 0;
        let t0Ticks = 0;
        let slagBandTicks = 0;
        const totalTicks = 1800;

        for (let t = 0; t < totalTicks; t += 1) {
          target.y = 700;
          target.hp = 5_000_000;
          const dec = bot.decideThrottleAction(
            'tactical',
            tid,
            {
              tick: sim.tick,
              tide: 8,
              hitstopMs: 0,
              hp: sim.hp,
              maxHp: sim.maxHp,
              hasEngageable: true,
              aimX: target.x,
              aimY: target.y,
              ashers: [makeAsher({ id: target.id, kind: target.kind, simX: target.x, simY: target.y, hp: target.hp, maxHp: target.maxHp, radius: target.radius })],
              turret: {
                heat: sim.turret.heat,
                maxHeat: sim.turret.spec.maxHeat,
                overheated: sim.turret.overheated,
                throttleTier: sim.turret.throttleTier,
                inRedlineZone: sim.turret.inRedlineZone,
                shotsFired: sim.turret.shotsFired,
              },
            },
            ctrl,
            ['chassis-slag-bleed-cooler'],
          );
          const nt = (
            pendingAction === 'up'
              ? Math.min(3, sim.turret.throttleTier + 1)
              : pendingAction === 'down'
                ? Math.max(0, sim.turret.throttleTier - 1)
                : sim.turret.throttleTier
          ) as 0 | 1 | 2 | 3;
          pendingAction = dec.action;
          const wasOh = sim.turret.overheated;
          const evs = stepSim(sim, { aimX: target.x, aimY: target.y, holdFire: !dec.holdFire, throttleTier: nt });
          if (evs.some((e) => e.type === 'fire')) shots += 1;
          if (!wasOh && sim.turret.overheated) overheats += 1;
          if (sim.turret.throttleTier === 0) t0Ticks += 1;
          if (sim.expansionMods?.slagBleedActive === true) slagBandTicks += 1;
        }
        const t0Ratio = t0Ticks / totalTicks;
        expect(overheats, `${tid} +#25 must have 0 overheats`).toBe(0);
        expect(t0Ratio, `${tid} +#25 t0Ratio=${t0Ratio.toFixed(3)} must be < 0.55`).toBeLessThan(0.55);
        expect(slagBandTicks, `${tid} +#25 must activate slag-bleed heat band (slagBandTicks > 0)`).toBeGreaterThan(0);
        expect(shots, `${tid} +#25 must maintain active shots`).toBeGreaterThan(15);
      }
    });

    it('[R51-1 / R52-2d] prevents post-trigger overheat on #53 survival-emergency-bulkhead (0.65x cool + 1.25x FR boost) across ridgebreaker, tidereel & cinderlob under 1-tick lag', () => {
      const bot = createBotPolicyRuntime(readLiveBotCardConstants());
      for (const tid of ['ridgebreaker', 'tidereel', 'cinderlob', 'ashrain', 'ashlance', 'mawbore'] as const) {
        const adapted = turretDefToCreateSimOptions(TURRET_BY_ID[tid]);
        const sim = createSimState(20261208, {
          ...adapted,
          enableUpgrades: false,
          upgradeCards: FULL_50_CARDS,
        });
        sim.tide = 8;
        expect(applyUpgradeCard(sim, 'survival-emergency-bulkhead', FULL_50_CARDS)).toBe(true);
        const target = spawnAsherFromSpec(sim, makeDataAsherSpec('slag-carapace', 8), TURRET_X, [], 560);
        target.hp = 5_000_000;
        target.maxHp = 5_000_000;
        target.shield = 0;
        target.maxShield = 0;
        target.speed = 0;
        target.vy = 0;
        target.kbResist = 1;

        // Warm barrel before lethal contact so the 132t 1.25x FR boost collides directly with Redline under 0.65x cool!
        sim.turret.heat = 58;
        // Spawn a lethal attacker at defense line to genuinely trigger #53 bulkhead via stepSim!
        const killer = spawnAsherFromSpec(sim, makeDataAsherSpec('kiln-ram', 8), TURRET_X + 120, [], 820);
        killer.contactDamage = sim.maxHp + 50;
        killer.meleeAttackCooldownTicks = 0;
        killer.hp = 5_000_000;
        killer.maxHp = 5_000_000;
        killer.speed = 0;
        killer.vy = 0;

        const ctrl = bot.createControllerState();
        let pendingAction: 'up' | 'down' | 'none' = 'none';
        let bulkheadTriggered = false;
        let postTriggerOverheats = 0;
        let postTriggerShots = 0;

        for (let t = 0; t < 1200; t += 1) {
          target.y = 560;
          target.hp = 5_000_000;
          if (bulkheadTriggered && killer.hp > 0) {
            // Remove lethal attacker after triggering so we measure 900+ ticks of post-trigger combat
            killer.hp = 0;
            sim.ashers.splice(0, sim.ashers.length, target);
          }
          const dec = bot.decideThrottleAction(
            'tactical',
            tid,
            {
              tick: sim.tick,
              tide: 8,
              hitstopMs: 0,
              hp: sim.hp,
              maxHp: sim.maxHp,
              hasEngageable: true,
              aimX: target.x,
              aimY: target.y,
              ashers: [makeAsher({ id: target.id, kind: target.kind, simX: target.x, simY: target.y, hp: target.hp, maxHp: target.maxHp, radius: target.radius })],
              turret: {
                heat: sim.turret.heat,
                maxHeat: sim.turret.spec.maxHeat,
                overheated: sim.turret.overheated,
                throttleTier: sim.turret.throttleTier,
                inRedlineZone: sim.turret.inRedlineZone,
                shotsFired: sim.turret.shotsFired,
              },
            },
            ctrl,
            ['survival-emergency-bulkhead'],
          );
          const nt = (
            pendingAction === 'up'
              ? Math.min(3, sim.turret.throttleTier + 1)
              : pendingAction === 'down'
                ? Math.max(0, sim.turret.throttleTier - 1)
                : sim.turret.throttleTier
          ) as 0 | 1 | 2 | 3;
          pendingAction = dec.action;
          const wasOh = sim.turret.overheated;
          const evs = stepSim(sim, { aimX: target.x, aimY: target.y, holdFire: !dec.holdFire, throttleTier: nt });
          if (sim.expansionMods?.bulkheadUsedThisTide === true && !bulkheadTriggered) {
            bulkheadTriggered = true;
          }
          if (bulkheadTriggered) {
            if (evs.some((e) => e.type === 'fire')) postTriggerShots += 1;
            if (!wasOh && sim.turret.overheated) postTriggerOverheats += 1;
          }
        }
        expect(bulkheadTriggered, `${tid} +#53 must trigger emergency bulkhead`).toBe(true);
        expect(sim.expansionMods?.bulkheadCoolPenaltyActive, `${tid} +#53 cool penalty active`).toBe(true);
        expect(postTriggerOverheats, `${tid} +#53 must have 0 post-trigger overheats`).toBe(0);
        expect(postTriggerShots, `${tid} +#53 must continue firing post-trigger`).toBeGreaterThanOrEqual(12);
      }
    });

    it('[R51-1 / R52-2e] prioritizes status-bearing targets under #45 slag-contagion and shielded/armored targets (>=0.40 hardness) under #46 shred-resonance across all 6 turrets', () => {
      const bot = createBotPolicyRuntime(readLiveBotCardConstants());
      // #45: status-bearing left target vs equidistant clean right target (lower id on clean)
      const cleanRight = makeAsher({ id: 5110, kind: 'ash-dragger', simX: TURRET_X + 100, simY: 480, hp: 80, maxHp: 80 });
      const snaredLeft: TelemetryAsherSnapshot & { readonly snareTicksLeft: number } = {
        ...makeAsher({ id: 5111, kind: 'ash-dragger', simX: TURRET_X - 100, simY: 480, hp: 80, maxHp: 80 }),
        snareTicksLeft: 120,
      };
      for (const tid of ALL_SIX_TURRETS) {
        expect(
          bot.decideAim('tactical', tid, [cleanRight, snaredLeft], ['ballistics-slag-contagion']).aimX,
          `${tid} +#45 must prefer status-bearing left target over equidistant clean right target`,
        ).toBeLessThan(TURRET_X - 20);
      }

      // #46: armored slag-carapace / shielded target on right vs equidistant soft ash-dragger on left (lower id)
      const softLeft = makeAsher({ id: 5120, kind: 'ash-dragger', simX: TURRET_X - 100, simY: 480, hp: 80, maxHp: 80, shield: 0 });
      const armoredRight = makeAsher({ id: 5121, kind: 'slag-carapace', simX: TURRET_X + 100, simY: 480, hp: 165, maxHp: 165, shield: 155 });
      for (const tid of ALL_SIX_TURRETS) {
        expect(
          bot.decideAim('tactical', tid, [softLeft, armoredRight], ['ballistics-shred-resonance']).aimX,
          `${tid} +#46 must prefer armored/shielded right target over equidistant soft ash-dragger`,
        ).toBeGreaterThan(TURRET_X + 20);
      }
    });

    it('[R51-2 / R52-6] pulses T1->T2 under Q5 #31 ballistics-casing-bypass on shielded T10 Veilcaster (>=25% bypass hits, higher direct HP damage vs T1-locked, 0 overheats)', () => {
      const bot = createBotPolicyRuntime(readLiveBotCardConstants());
      const runBypassTrial = (
        turretId: 'ashlance' | 'ridgebreaker',
        mode: 'tactical' | 't1Locked',
      ): { overheats: number; totalHits: number; bypassHits: number; hpDamage: number } => {
        const sim = createSimState(20261208, {
          ...turretDefToCreateSimOptions(TURRET_BY_ID[turretId]),
          startTide: 10,
          enableUpgrades: false,
          maxHp: 5000,
          upgradeCards: FULL_50_CARDS,
        });
        expect(applyUpgradeCard(sim, 'ballistics-casing-bypass', FULL_50_CARDS)).toBe(true);
        for (let i = 0; i < 600 && !sim.ashers.some((a) => a.isBoss); i += 1) {
          stepSim(sim, { aimX: TURRET_X, aimY: 260, holdFire: false, throttleTier: 1 });
        }
        const boss = sim.ashers.find((a) => a.isBoss)!;
        expect(boss).toBeDefined();
        sim.ashers.splice(0, sim.ashers.length, boss);
        boss.y = 440;
        boss.formIndex = 2;
        boss.phaseTransitionTicks = 0;
        boss.telegraphKind = null;
        boss.telegraphTicksLeft = 0;
        boss.maxHp = 5_000_000;
        boss.hp = 4_000_000;
        boss.maxShield = 5_000_000;
        boss.shield = 5_000_000;
        boss.pressureCooldownTicks = 9999;

        const ctrl = bot.createControllerState();
        let pendingAction: 'up' | 'down' | 'none' = 'none';
        let overheats = 0;
        let totalHits = 0;
        let bypassHits = 0;
        let hpDamage = 0;

        for (let t = 0; t < 1200; t += 1) {
          boss.y = 440;
          boss.shield = 5_000_000;
          if (sim.ashers.length > 1) {
            sim.ashers.splice(0, sim.ashers.length, boss);
          }
          const prevHp = boss.hp;
          const snap = [
            makeAsher({
              id: boss.id,
              kind: boss.kind,
              name: boss.name,
              isBoss: true,
              formIndex: boss.formIndex,
              simX: boss.x,
              simY: boss.y,
              hp: boss.hp,
              maxHp: boss.maxHp,
              shield: boss.shield,
              radius: boss.radius,
            }),
          ];
          const dec = bot.decideThrottleAction(
            'tactical',
            turretId,
            {
              tick: sim.tick,
              tide: 10,
              hitstopMs: 0,
              hp: sim.hp,
              maxHp: sim.maxHp,
              hasEngageable: true,
              aimX: boss.x,
              aimY: boss.y,
              ashers: snap,
              turret: {
                heat: sim.turret.heat,
                maxHeat: sim.turret.spec.maxHeat,
                overheated: sim.turret.overheated,
                throttleTier: sim.turret.throttleTier,
                inRedlineZone: sim.turret.inRedlineZone,
                shotsFired: sim.turret.shotsFired,
              },
            },
            ctrl,
            ['ballistics-casing-bypass'],
          );
          const nt =
            mode === 't1Locked'
              ? (Math.min(1, sim.turret.throttleTier) as 0 | 1)
              : ((pendingAction === 'up'
                  ? Math.min(3, sim.turret.throttleTier + 1)
                  : pendingAction === 'down'
                    ? Math.max(0, sim.turret.throttleTier - 1)
                    : sim.turret.throttleTier) as 0 | 1 | 2 | 3);
          pendingAction = dec.action;
          const wasOh = sim.turret.overheated;
          const evs = stepSim(sim, { aimX: boss.x, aimY: boss.y, holdFire: !dec.holdFire, throttleTier: nt });
          for (const ev of evs) {
            if (ev.type === 'hit' && ev.targetId === boss.id) {
              totalHits += 1;
              if (ev.bypassedShield === true) bypassHits += 1;
            }
          }
          if (!wasOh && sim.turret.overheated) overheats += 1;
          hpDamage += Math.max(0, prevHp - boss.hp);
        }
        return { overheats, totalHits, bypassHits, hpDamage };
      };

      for (const tid of ['ashlance', 'ridgebreaker'] as const) {
        const tac = runBypassTrial(tid, 'tactical');
        const locked = runBypassTrial(tid, 't1Locked');
        expect(tac.overheats, `${tid} +#31 must have 0 overheats`).toBe(0);
        expect(tac.totalHits, `${tid} +#31 must register hits on Veilcaster`).toBeGreaterThan(20);
        const bypassRatio = tac.bypassHits / tac.totalHits;
        expect(
          bypassRatio,
          `${tid} +#31 bypassHitRatio=${(bypassRatio * 100).toFixed(1)}% (${tac.bypassHits}/${tac.totalHits}) must be >= 25%`,
        ).toBeGreaterThanOrEqual(0.25);
        expect(
          tac.hpDamage,
          `${tid} +#31 direct HP bypass (${tac.hpDamage.toFixed(0)}) must beat T1-locked (${locked.hpDamage.toFixed(0)})`,
        ).toBeGreaterThan(locked.hpDamage + 100);
      }
    });

    it('[R52-1] prevents #22 chassis-redline-governor sub-Redline death spiral under parked scorch-hexer + kiln-ram-scorch-wake@560 + frontline horde', () => {
      const bot = createBotPolicyRuntime(readLiveBotCardConstants());
      const cards = ['chassis-redline-governor', 'chassis-kill-vent'] as const;
      for (const tid of ['ashlance', 'tidereel'] as const) {
        const adapted = turretDefToCreateSimOptions(TURRET_BY_ID[tid]);
        const sim = createSimState(20261208, {
          ...adapted,
          enableUpgrades: false,
          maxHp: adapted.maxHp * 20,
          upgradeCards: FULL_50_CARDS,
        });
        sim.tide = 14;
        for (const cid of cards) {
          expect(applyUpgradeCard(sim, cid, FULL_50_CARDS)).toBe(true);
        }
        // Start warmed near Redline (as mid-tide combat)
        sim.turret.heat = 72;
        sim.turret.inRedlineZone = true;

        const hexer = spawnAsherFromSpec(sim, makeDataAsherSpec('scorch-hexer', 14), TURRET_X + 120, [], 415);
        hexer.speed = 0;
        hexer.rangedCooldownTicks = 120;
        const scorchRamSpec = applyEliteAffixToSpec(makeDataAsherSpec('kiln-ram', 14), 'scorch-wake', 14);
        const scorchRam = spawnAsherFromSpec(sim, scorchRamSpec, TURRET_X - 110, [], 560);
        scorchRam.speed = 0;
        scorchRam.vy = 0;
        scorchRam.kbResist = 1;
        // Realistic frontline fodder horde spanning the road (pierce-killable mites so #02 kill-vent procs like live T14)
        const frontlineSlots: ReadonlyArray<readonly [number, number]> = [
          [175, 580],
          [205, 610],
          [270, 580],
          [345, 580],
          [356, 540],
          [240, 560],
        ];
        const spawnFrontlineHorde = (): void => {
          for (let k = 0; k < frontlineSlots.length; k += 1) {
            const [fx, fy] = frontlineSlots[k]!;
            const occupied = sim.ashers.some(
              (a) => a.hp > 0 && a.kind === 'ash-mite' && Math.hypot(a.x - fx, a.y - fy) < 12,
            );
            if (!occupied) {
              const mite = spawnAsherFromSpec(sim, makeDataAsherSpec('ash-mite', 14), fx, [], fy);
              mite.hp = 45;
              mite.maxHp = 45;
              mite.speed = 0;
              mite.vy = 0;
              mite.kbResist = 1;
            }
          }
        };
        spawnFrontlineHorde();

        const ctrl = bot.createControllerState();
        let pendingAction: 'up' | 'down' | 'none' = 'none';
        let overheats = 0;
        let t0Ticks = 0;
        let redlineTicks = 0;
        let holdFireTicks = 0;
        const totalTicks = 600;

        for (let t = 0; t < totalTicks; t += 1) {
          spawnFrontlineHorde();
          const snap: TelemetryAsherSnapshot[] = sim.ashers
            .filter((a) => a.hp > 0)
            .map((a) =>
              makeAsher({
                id: a.id,
                kind: a.kind,
                name: a.name,
                isBoss: a.isBoss,
                simX: a.x,
                simY: a.y,
                hp: a.hp,
                maxHp: a.maxHp,
                shield: a.shield,
                radius: a.radius,
                ...(a.eliteAffix ? { eliteAffix: a.eliteAffix } : {}),
              }),
            );
          const aim = bot.decideAim('tactical', tid, snap, cards, sim.turret.inRedlineZone && !sim.turret.overheated);
          const dec = bot.decideThrottleAction(
            'tactical',
            tid,
            {
              tick: sim.tick,
              tide: 14,
              hitstopMs: 0,
              hp: sim.hp,
              maxHp: sim.maxHp,
              hasEngageable: aim.hasEngageable && !aim.holdFire,
              aimHoldFire: aim.holdFire,
              aimX: aim.aimX,
              aimY: aim.aimY,
              ashers: snap,
              turret: {
                heat: sim.turret.heat,
                maxHeat: sim.turret.spec.maxHeat,
                overheated: sim.turret.overheated,
                throttleTier: sim.turret.throttleTier,
                inRedlineZone: sim.turret.inRedlineZone,
                shotsFired: sim.turret.shotsFired,
              },
            },
            ctrl,
            cards,
          );
          if (dec.holdFire || aim.holdFire) holdFireTicks += 1;
          const nt = (
            pendingAction === 'up'
              ? Math.min(3, sim.turret.throttleTier + 1)
              : pendingAction === 'down'
                ? Math.max(0, sim.turret.throttleTier - 1)
                : sim.turret.throttleTier
          ) as 0 | 1 | 2 | 3;
          pendingAction = dec.action;
          const wasOh = sim.turret.overheated;
          stepSim(sim, { aimX: aim.aimX, aimY: aim.aimY, holdFire: !(dec.holdFire || aim.holdFire), throttleTier: nt });
          if (!wasOh && sim.turret.overheated) overheats += 1;
          if (sim.turret.throttleTier === 0) t0Ticks += 1;
          if (sim.turret.inRedlineZone && !sim.turret.overheated) redlineTicks += 1;
        }
        const t0Ratio = t0Ticks / totalTicks;
        const redlineRatio = redlineTicks / totalTicks;
        const holdFireRatio = holdFireTicks / totalTicks;
        const hexerKilled = !sim.ashers.some((a) => a.id === hexer.id && a.hp > 0);
        expect(overheats, `${tid} +#22+#02 must have 0 overheats`).toBe(0);
        expect(hexerKilled, `${tid} +#22+#02 must kill parked scorch-hexer`).toBe(true);
        expect(t0Ratio, `${tid} +#22+#02 t0Ratio=${t0Ratio.toFixed(3)} must be < 0.40`).toBeLessThan(0.4);
        expect(redlineRatio, `${tid} +#22+#02 redlineRatio=${redlineRatio.toFixed(3)} must be >= 0.65`).toBeGreaterThanOrEqual(0.65);
        expect(holdFireRatio, `${tid} +#22+#02 holdFireRatio=${holdFireRatio.toFixed(3)} must be < 0.15`).toBeLessThan(0.15);
      }

      // (b) [R51-A R4] Live-spit proof: tidereel + #22 and ashlance + #22 facing a hardy/screened parked
      // scorch-hexer (rangedCooldownTicks = 15..25) that lands >= 2 real +9 heat spits must suffer 0 overheats
      // while keeping >= 0.65 Redline uptime.
      const soloGovCards = ['chassis-redline-governor'] as const;
      for (const tid of ['tidereel', 'ashlance'] as const) {
        for (const initialSpitCd of [15, 20, 25] as const) {
          const adapted = turretDefToCreateSimOptions(TURRET_BY_ID[tid]);
          const sim = createSimState(20261210, {
            ...adapted,
            enableUpgrades: false,
            maxHp: adapted.maxHp * 20,
            upgradeCards: FULL_50_CARDS,
          });
          sim.tide = 14;
          expect(applyUpgradeCard(sim, 'chassis-redline-governor', FULL_50_CARDS)).toBe(true);
          sim.turret.heat = 72;
          sim.turret.inRedlineZone = true;

          const hexer = spawnAsherFromSpec(sim, makeDataAsherSpec('scorch-hexer', 14), TURRET_X + 100, [], 415);
          hexer.hp = 6000;
          hexer.maxHp = 6000;
          hexer.speed = 0;
          hexer.vy = 0;
          hexer.kbResist = 1;
          hexer.rangedCooldownTicks = initialSpitCd;

          const screen = spawnAsherFromSpec(sim, makeDataAsherSpec('slag-aegis', 14), TURRET_X + 100, [], 500);
          screen.hp = 6000;
          screen.maxHp = 6000;
          screen.shield = 2000;
          screen.maxShield = 2000;
          screen.speed = 0;
          screen.vy = 0;
          screen.kbResist = 1;

          const ctrl = bot.createControllerState();
          let pendingAction: 'up' | 'down' | 'none' = 'none';
          let overheats = 0;
          let redlineTicks = 0;
          let landedHeatSpits = 0;
          const totalTicks = 600;

          for (let t = 0; t < totalTicks; t += 1) {
            const snap: TelemetryAsherSnapshot[] = sim.ashers
              .filter((a) => a.hp > 0)
              .map((a) =>
                makeAsher({
                  id: a.id,
                  kind: a.kind,
                  name: a.name,
                  isBoss: a.isBoss,
                  simX: a.x,
                  simY: a.y,
                  hp: a.hp,
                  maxHp: a.maxHp,
                  shield: a.shield,
                  radius: a.radius,
                  ...(a.eliteAffix ? { eliteAffix: a.eliteAffix } : {}),
                }),
              );
            const aim = bot.decideAim('tactical', tid, snap, soloGovCards, sim.turret.inRedlineZone && !sim.turret.overheated);
            const dec = bot.decideThrottleAction(
              'tactical',
              tid,
              {
                tick: sim.tick,
                tide: 14,
                hitstopMs: 0,
                hp: sim.hp,
                maxHp: sim.maxHp,
                hasEngageable: aim.hasEngageable && !aim.holdFire,
                aimHoldFire: aim.holdFire,
                aimX: aim.aimX,
                aimY: aim.aimY,
                ashers: snap,
                turret: {
                  heat: sim.turret.heat,
                  maxHeat: sim.turret.spec.maxHeat,
                  overheated: sim.turret.overheated,
                  throttleTier: sim.turret.throttleTier,
                  inRedlineZone: sim.turret.inRedlineZone,
                  shotsFired: sim.turret.shotsFired,
                },
              },
              ctrl,
              soloGovCards,
            );
            const nt = (
              pendingAction === 'up'
                ? Math.min(3, sim.turret.throttleTier + 1)
                : pendingAction === 'down'
                  ? Math.max(0, sim.turret.throttleTier - 1)
                  : sim.turret.throttleTier
            ) as 0 | 1 | 2 | 3;
            pendingAction = dec.action;
            const wasOh = sim.turret.overheated;
            const stepEvents = stepSim(sim, {
              aimX: aim.aimX,
              aimY: aim.aimY,
              holdFire: !(dec.holdFire || aim.holdFire),
              throttleTier: nt,
            });
            for (let ei = 0; ei < stepEvents.length; ei += 1) {
              const ev = stepEvents[ei]!;
              if (
                ev.type === 'turret_hit' &&
                ev.targetId === hexer.id &&
                ev.attackKind === 'spit' &&
                (ev.appliedHeat ?? 0) >= 8.5
              ) {
                landedHeatSpits += 1;
              }
            }
            if (!wasOh && sim.turret.overheated) overheats += 1;
            if (sim.turret.inRedlineZone && !sim.turret.overheated) redlineTicks += 1;
          }
          const redlineRatio = redlineTicks / totalTicks;
          expect(
            landedHeatSpits,
            `${tid} +#22 (cd=${initialSpitCd}) parked scorch-hexer must land >= 2 real +9 heat spits`,
          ).toBeGreaterThanOrEqual(2);
          expect(
            overheats,
            `${tid} +#22 (cd=${initialSpitCd}, spits=${landedHeatSpits}) must have 0 overheats`,
          ).toBe(0);
          expect(
            redlineRatio,
            `${tid} +#22 (cd=${initialSpitCd}, spits=${landedHeatSpits}) redlineRatio=${redlineRatio.toFixed(3)} must be >= 0.65`,
          ).toBeGreaterThanOrEqual(0.65);
        }
      }
    });

    it('[R52-7] enforces hard >=4-tick motor floor on opposite-direction throttle reversals even under emergencyOverride on vanilla cinderlob T14', () => {
      const bot = createBotPolicyRuntime(readLiveBotCardConstants());

      // (a) Unit proof: emergency reversal at 1t..3t after upshift is blocked (holds fire instead), allowed at 4t
      const ctrl = bot.createControllerState();
      ctrl.lastThrottleTick = 100;
      ctrl.lastShiftAction = 'up';
      ctrl.lastObservedTier = 2;
      const revAt1 = bot.decideThrottleAction(
        'tactical',
        'cinderlob',
        {
          tick: 101,
          tide: 14,
          hitstopMs: 0,
          hp: 124,
          maxHp: 124,
          hasEngageable: true,
          ashers: [makeAsher({ id: 5271, kind: 'slag-carapace', simX: TURRET_X, simY: 500 })],
          turret: { heat: 78, maxHeat: 100, overheated: false, throttleTier: 2, inRedlineZone: true },
        },
        ctrl,
        [],
      );
      expect(revAt1.action, '1-tick opposite-direction reversal must be blocked by >=4t motor floor').toBe('none');
      expect(revAt1.holdFire, 'blocked emergency reversal must holdFire to guarantee 0 overheat').toBe(true);

      const revAt4 = bot.decideThrottleAction(
        'tactical',
        'cinderlob',
        {
          tick: 104,
          tide: 14,
          hitstopMs: 0,
          hp: 124,
          maxHp: 124,
          hasEngageable: true,
          ashers: [makeAsher({ id: 5271, kind: 'slag-carapace', simX: TURRET_X, simY: 500 })],
          turret: { heat: 78, maxHeat: 100, overheated: false, throttleTier: 2, inRedlineZone: true },
        },
        ctrl,
        [],
      );
      expect(revAt4.action, '4-tick emergency opposite reversal is permitted').toBe('down');

      // (b) Real 1800-tick vanilla cinderlob T14 trial under 1-tick lag
      const sim = createSimState(20261208, {
        ...turretDefToCreateSimOptions(TURRET_BY_ID.cinderlob),
        startTide: 14,
        enableUpgrades: false,
        maxHp: 5000,
        upgradeCards: FULL_50_CARDS,
      });
      const simCtrl = bot.createControllerState();
      let pendingAction: 'up' | 'down' | 'none' = 'none';
      let overheats = 0;
      const shifts: Array<{ tick: number; action: 'up' | 'down' }> = [];
      for (let t = 0; t < 1800; t += 1) {
        if (sim.ashers.length === 0) {
          const dummy = spawnAsherFromSpec(sim, makeDataAsherSpec('slag-carapace', 14), TURRET_X, [], 480);
          dummy.hp = 5000;
          dummy.maxHp = 5000;
        }
        const snap: TelemetryAsherSnapshot[] = sim.ashers
          .filter((a) => a.hp > 0)
          .map((a) =>
            makeAsher({
              id: a.id,
              kind: a.kind,
              name: a.name,
              isBoss: a.isBoss,
              simX: a.x,
              simY: a.y,
              hp: a.hp,
              maxHp: a.maxHp,
              shield: a.shield,
              radius: a.radius,
              ...(a.eliteAffix ? { eliteAffix: a.eliteAffix } : {}),
            }),
          );
        const aim = bot.decideAim('tactical', 'cinderlob', snap, [], sim.turret.inRedlineZone && !sim.turret.overheated);
        const dec = bot.decideThrottleAction(
          'tactical',
          'cinderlob',
          {
            tick: sim.tick,
            tide: sim.tide,
            hitstopMs: 0,
            hp: sim.hp,
            maxHp: sim.maxHp,
            hasEngageable: aim.hasEngageable && !aim.holdFire,
            aimHoldFire: aim.holdFire,
            aimX: aim.aimX,
            aimY: aim.aimY,
            ashers: snap,
            turret: {
              heat: sim.turret.heat,
              maxHeat: sim.turret.spec.maxHeat,
              overheated: sim.turret.overheated,
              throttleTier: sim.turret.throttleTier,
              inRedlineZone: sim.turret.inRedlineZone,
              shotsFired: sim.turret.shotsFired,
            },
          },
          simCtrl,
          [],
        );
        if (dec.action === 'up' || dec.action === 'down') {
          shifts.push({ tick: t, action: dec.action });
        }
        const nt = (
          pendingAction === 'up'
            ? Math.min(3, sim.turret.throttleTier + 1)
            : pendingAction === 'down'
              ? Math.max(0, sim.turret.throttleTier - 1)
              : sim.turret.throttleTier
        ) as 0 | 1 | 2 | 3;
        pendingAction = dec.action;
        const wasOh = sim.turret.overheated;
        stepSim(sim, { aimX: aim.aimX, aimY: aim.aimY, holdFire: !(dec.holdFire || aim.holdFire), throttleTier: nt });
        if (!wasOh && sim.turret.overheated) overheats += 1;
      }
      let oppositeShiftCount = 0;
      let minOppositeShiftGapTicks = Infinity;
      for (let i = 1; i < shifts.length; i += 1) {
        if (shifts[i]!.action !== shifts[i - 1]!.action) {
          oppositeShiftCount += 1;
          minOppositeShiftGapTicks = Math.min(minOppositeShiftGapTicks, shifts[i]!.tick - shifts[i - 1]!.tick);
        }
      }
      expect(overheats, 'vanilla cinderlob T14 must have 0 overheats').toBe(0);
      expect(oppositeShiftCount, 'vanilla cinderlob T14 must perform opposite shifts').toBeGreaterThan(0);
      expect(Number.isFinite(minOppositeShiftGapTicks)).toBe(true);
      expect(minOppositeShiftGapTicks, 'vanilla cinderlob T14 opposite shift gap must be >= 4t').toBeGreaterThanOrEqual(4);

      // (c) [BLK-4] #16 survival-emergency-purge-shield vent downshift respects shift dwell (no 1-tick opposite reversal)
      const purgeCtrl = bot.createControllerState();
      purgeCtrl.lastObservedTide = 8;
      purgeCtrl.lastVentTide = 8;
      purgeCtrl.ventBarrierArmed = true;
      purgeCtrl.lastThrottleTick = 100;
      purgeCtrl.lastShiftAction = 'up';
      purgeCtrl.lastObservedTier = 2;
      const purgeAt1 = bot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          tick: 101,
          tide: 8,
          hitstopMs: 0,
          hp: 60,
          maxHp: 116,
          hasEngageable: true,
          ashers: [makeAsher({ id: 5272, kind: 'slag-carapace', simX: TURRET_X, simY: 320 })],
          turret: { heat: 65, maxHeat: 100, overheated: false, throttleTier: 2, inRedlineZone: false },
        },
        purgeCtrl,
        ['survival-emergency-purge-shield'],
      );
      expect(purgeAt1.action, '#16 vent downshift 1t after upshift must be blocked by shift dwell').toBe('none');
      expect(purgeAt1.holdFire, '#16 vent cycle must still holdFire while dwell clears').toBe(true);

      const purgeAt12 = bot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          tick: 112,
          tide: 8,
          hitstopMs: 0,
          hp: 60,
          maxHp: 116,
          hasEngageable: true,
          ashers: [makeAsher({ id: 5272, kind: 'slag-carapace', simX: TURRET_X, simY: 320 })],
          turret: { heat: 62, maxHeat: 100, overheated: false, throttleTier: 2, inRedlineZone: false },
        },
        purgeCtrl,
        ['survival-emergency-purge-shield'],
      );
      expect(purgeAt12.action, '#16 vent downshift is permitted once 12t opposite-direction dwell clears').toBe('down');
      expect(purgeAt12.holdFire, '#16 vent downshift holds fire while venting').toBe(true);

      // Real 1200-tick ashrain + #16 stepSim trial verifying >=4t opposite shift floor during active purge vents
      const purgeSim = createSimState(20261209, {
        ...turretDefToCreateSimOptions(TURRET_BY_ID.ashrain),
        enableUpgrades: false,
        upgradeCards: FULL_50_CARDS,
      });
      purgeSim.tide = 8;
      expect(applyUpgradeCard(purgeSim, 'survival-emergency-purge-shield', FULL_50_CARDS)).toBe(true);
      purgeSim.hp = Math.floor(purgeSim.maxHp * 0.55);
      const pTarget = spawnAsherFromSpec(purgeSim, makeDataAsherSpec('slag-carapace', 8), TURRET_X, [], 340);
      pTarget.hp = 5_000_000;
      pTarget.maxHp = 5_000_000;
      pTarget.speed = 0;
      pTarget.vy = 0;
      pTarget.kbResist = 1;
      const purgeSimCtrl = bot.createControllerState();
      let purgePending: 'up' | 'down' | 'none' = 'none';
      let purgeOh = 0;
      const purgeShifts: Array<{ tick: number; action: 'up' | 'down' }> = [];
      for (let t = 0; t < 1200; t += 1) {
        pTarget.y = 340;
        pTarget.hp = 5_000_000;
        const dec = bot.decideThrottleAction(
          'tactical',
          'ashrain',
          {
            tick: purgeSim.tick,
            tide: 8,
            hitstopMs: 0,
            hp: purgeSim.hp,
            maxHp: purgeSim.maxHp,
            hasEngageable: true,
            aimX: pTarget.x,
            aimY: pTarget.y,
            ashers: [makeAsher({ id: pTarget.id, kind: pTarget.kind, simX: pTarget.x, simY: pTarget.y, hp: pTarget.hp, maxHp: pTarget.maxHp, radius: pTarget.radius })],
            turret: {
              heat: purgeSim.turret.heat,
              maxHeat: purgeSim.turret.spec.maxHeat,
              overheated: purgeSim.turret.overheated,
              throttleTier: purgeSim.turret.throttleTier,
              inRedlineZone: purgeSim.turret.inRedlineZone,
            },
          },
          purgeSimCtrl,
          ['survival-emergency-purge-shield'],
        );
        if (dec.action === 'up' || dec.action === 'down') {
          purgeShifts.push({ tick: t, action: dec.action });
        }
        const nt = (
          purgePending === 'up'
            ? Math.min(3, purgeSim.turret.throttleTier + 1)
            : purgePending === 'down'
              ? Math.max(0, purgeSim.turret.throttleTier - 1)
              : purgeSim.turret.throttleTier
        ) as 0 | 1 | 2 | 3;
        purgePending = dec.action;
        const wasOh = purgeSim.turret.overheated;
        stepSim(purgeSim, { aimX: pTarget.x, aimY: pTarget.y, holdFire: !dec.holdFire, throttleTier: nt });
        if (!wasOh && purgeSim.turret.overheated) purgeOh += 1;
      }
      let purgeOppCount = 0;
      let purgeMinOppGap = Infinity;
      for (let i = 1; i < purgeShifts.length; i += 1) {
        if (purgeShifts[i]!.action !== purgeShifts[i - 1]!.action) {
          purgeOppCount += 1;
          purgeMinOppGap = Math.min(purgeMinOppGap, purgeShifts[i]!.tick - purgeShifts[i - 1]!.tick);
        }
      }
      expect(purgeOh, 'ashrain + #16 purge trial must have 0 overheats').toBe(0);
      expect(purgeOppCount, 'ashrain + #16 purge trial must perform opposite shifts').toBeGreaterThan(0);
      expect(Number.isFinite(purgeMinOppGap)).toBe(true);
      expect(purgeMinOppGap, 'ashrain + #16 opposite shift gap must be >= 4t').toBeGreaterThanOrEqual(4);
    });

    it('[R51-5 / R51-6 / R52-11] fixes #26 upshift hold clamp, #59 mawbore idle keep-alive, #33 tidereel killThresh, 35P-SurgeDepth shield tie-break & dynamic #07 hotThreshold downshift', () => {
      const liveConsts = readLiveBotCardConstants();
      const bot = createBotPolicyRuntime(liveConsts);

      // (a) #26 shouldHoldFireOnUpshift clamps to <= cryoMax - 0.01 (0.34 on Q10B), preventing >0.45 breach on T0->T1 upshift
      const cryoCtrl = bot.createControllerState();
      cryoCtrl.lastObservedTier = 0;
      cryoCtrl.lastHeatRatio = 0.14;
      cryoCtrl.lastShotTick = 80;
      cryoCtrl.lastShotTier = 0;
      const cryoUp = bot.decideThrottleAction(
        'tactical',
        'mawbore',
        {
          tick: 200,
          tide: 8,
          hitstopMs: 0,
          hp: 124,
          maxHp: 124,
          hasEngageable: true,
          ashers: [makeAsher({ id: 5151, kind: 'slag-carapace', simX: TURRET_X, simY: 620 })],
          turret: { heat: 10, maxHeat: 100, overheated: false, throttleTier: 0, inRedlineZone: true },
        },
        cryoCtrl,
        ['chassis-cryo-inversion-core', 'chassis-charge-capacitor'],
      );
      expect(cryoUp.action, 'mawbore+#26+#08 at 10% heat in T0 upshifts to T1').toBe('up');
      expect(cryoUp.holdFire, 'mawbore+#26+#08 T0->T1 worstPostHeat (0.10+0.269=0.369 >= 0.34) must holdFire on upshift').toBe(true);

      // (b) #59 mawbore idle keep-alive shot (>=150t idle) releases holdFire on distant engageable targets
      const farDragger = [makeAsher({ id: 5152, kind: 'ash-dragger', simX: TURRET_X, simY: 320 })];
      expect(
        bot.decideAim('tactical', 'mawbore', farDragger, ['survival-weld-drone-bay'], false, 60).holdFire,
        'mawbore+#59 at 60t idle still holds fire on distant dragger',
      ).toBe(true);
      expect(
        bot.decideAim('tactical', 'mawbore', farDragger, ['survival-weld-drone-bay'], false, 155).holdFire,
        'mawbore+#59 at >=150t idle releases holdFire for weld-drone keep-alive shot',
      ).toBe(false);

      // (c) #33 tidereel killThresh aligned to inRedline ? 120 : 83
      const makeReelEnemy = (id: number, angleDeg: number, dist: number, hp: number): TelemetryAsherSnapshot => {
        const rad = (-Math.PI / 2) + (angleDeg * Math.PI) / 180;
        return makeAsher({
          id,
          kind: 'ash-dragger',
          simX: TURRET_X + Math.cos(rad) * dist,
          simY: TURRET_Y + Math.sin(rad) * dist,
          hp,
          maxHp: 200,
          radius: 12,
        });
      };
      // Left ray (-22 deg): 3 enemies with terminal target hp=110 (killable in Redline <=120, NOT cold >83) + 4th behind
      // Right ray (+22 deg): 3 enemies with terminal target hp=110 (no 4th behind) + slightly higher simY anchor
      // Better comparison: Left ray (-22 deg) terminal hp=110 + 4th behind; Right ray (+22 deg) terminal hp=150 (never killable) + closer/higher-weight 2nd enemy (slag-carapace +0.6)
      const reelThreshScene: TelemetryAsherSnapshot[] = [
        makeReelEnemy(5161, -22, 240, 200),
        makeReelEnemy(5162, -22, 320, 200),
        makeReelEnemy(5163, -22, 400, 110),
        makeReelEnemy(5164, -22, 480, 200),
        makeReelEnemy(5171, 22, 240, 200),
        { ...makeReelEnemy(5172, 22, 320, 200), kind: 'slag-carapace' },
        makeReelEnemy(5173, 22, 400, 150),
      ];
      const reelCold = bot.decideAim('tactical', 'tidereel', reelThreshScene, ['ballistics-terminal-execution'], false);
      const reelRed = bot.decideAim('tactical', 'tidereel', reelThreshScene, ['ballistics-terminal-execution'], true);
      expect(reelCold.aimX, 'cold tidereel+#33 (killThresh=83) skips 110-HP terminal refund and takes carapace ray').toBeGreaterThan(TURRET_X);
      expect(reelRed.aimX, 'Redline tidereel+#33 (killThresh=120) takes 110-HP terminal kill-refund ray').toBeLessThan(TURRET_X);

      // (d) 35P-SurgeDepth 1.2x shield aim tie-break: non-Boss shielded surge elite beats equidistant plain same-kind unit across all 6 turrets
      const plainShielded = makeAsher({ id: 5180, kind: 'ash-warder', name: '灰幕护卫', simX: TURRET_X - 95, simY: 460, hp: 72, maxHp: 72, shield: 48 });
      const surgeShielded: TelemetryAsherSnapshot & { readonly eliteAffix: string } = {
        ...makeAsher({ id: 5181, kind: 'ash-warder', name: '疾袭·灰幕护卫', simX: TURRET_X + 95, simY: 460, hp: 97, maxHp: 97, shield: 58 }),
        eliteAffix: 'surge',
      };
      for (const tid of ALL_SIX_TURRETS) {
        expect(
          bot.decideAim('tactical', tid, [plainShielded, surgeShielded], []).aimX,
          `${tid} must tie-break in favor of shielded surge elite over equidistant plain same-kind unit`,
        ).toBeGreaterThan(TURRET_X + 20);
      }

      // (e) [R52-11 / Commit 5M] Dynamic #07 cold-bore T1->T0 downshift threshold tracks synthetic coldBoreHotThreshold=40
      const syntheticCold40Bot = createBotPolicyRuntime({
        ...liveConsts,
        coldBoreColdThreshold: 25,
        coldBoreHotThreshold: 40,
      });
      const coldCtrl = syntheticCold40Bot.createControllerState();
      coldCtrl.lastObservedTier = 1;
      coldCtrl.lastHeatRatio = 0.27;
      const coldDownDec = syntheticCold40Bot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          tick: 200,
          tide: 8,
          hitstopMs: 0,
          hp: 116,
          maxHp: 116,
          hasEngageable: true,
          ashers: [makeAsher({ id: 5190, kind: 'ash-dragger', simX: TURRET_X, simY: 480 })],
          turret: { heat: 28, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: false },
        },
        coldCtrl,
        ['chassis-cold-bore-chamber'],
      );
      expect(
        coldDownDec.action,
        'synthetic coldBoreHotThreshold=40 (with coldThreshold=25) must shift T1->T0 at 28% heat (threshold = 0.40 - 0.14 = 0.26)',
      ).toBe('down');
    });
  });

  describe('44. R54 Category 1 & 2 Closure (R54-1..R54-4, R54-6, Commit Q7 R2 / 5L / 35U R2)', () => {
    const ALL_SIX_TURRETS: readonly TurretId[] = [
      'ashrain',
      'mawbore',
      'cinderlob',
      'tidereel',
      'ridgebreaker',
      'ashlance',
    ];
    const FULL_50_CARDS = [
      ...ALL_IMPLEMENTED_UPGRADE_CARDS,
      ...BATCH3A_EXPANSION_CARDS,
      ...BATCH3B_EXPANSION_CARDS,
    ];

    it('[R54-1] preserves 12t (tpf=2) and 14t (tpf=3) ventCeaseFireWindow on hitstop-frozen frames (tickDelta === 0) via maxObservedTickDelta and explicit ticksPerFrame', () => {
      const bot = createBotPolicyRuntime(readLiveBotCardConstants());
      const makeFlareBoss = (remTicks: number): TelemetryAsherSnapshot =>
        ({
          ...makeAsher({
            id: 5410,
            kind: 'tidebringer-breachfang',
            name: '执潮者 · 蚀壁',
            isBoss: true,
            formIndex: 2,
            telegraphKind: 'heat_flare',
            simX: TURRET_X,
            simY: 420,
            hp: 5000,
            maxHp: 5000,
            radius: 49,
          }),
          telegraphTicksLeft: remTicks,
        }) as TelemetryAsherSnapshot;

      for (const tc of [
        { tpf: 2 as const, windowTicks: 12 },
        { tpf: 3 as const, windowTicks: 14 },
      ]) {
        // (a) Implicit tpf via controller.maxObservedTickDelta (no ticksPerFrame field passed)
        const ctrl = bot.createControllerState();
        // Warm up two forward frames spaced by `tpf` ticks so controller learns effectiveTpf
        bot.decideThrottleAction(
          'tactical',
          'cinderlob',
          {
            tick: 100,
            tide: 15,
            hitstopMs: 0,
            hp: 124,
            maxHp: 124,
            hasEngageable: true,
            ashers: [makeFlareBoss(40)],
            turret: { heat: 40, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: false, shotsFired: 5 },
          },
          ctrl,
          [],
        );
        bot.decideThrottleAction(
          'tactical',
          'cinderlob',
          {
            tick: 100 + tc.tpf,
            tide: 15,
            hitstopMs: 0,
            hp: 124,
            maxHp: 124,
            hasEngageable: true,
            ashers: [makeFlareBoss(40 - tc.tpf)],
            turret: { heat: 40, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: false, shotsFired: 5 },
          },
          ctrl,
          [],
        );
        expect(ctrl.maxObservedTickDelta, `tpf=${tc.tpf} must record maxObservedTickDelta`).toBe(tc.tpf);

        // Frozen hitstop frame (same tick -> tickDelta === 0) at exact boundary rem === windowTicks -> MUST holdFire!
        const hitstopInWindow = bot.decideThrottleAction(
          'tactical',
          'cinderlob',
          {
            tick: 100 + tc.tpf,
            tide: 15,
            hitstopMs: 50,
            hp: 124,
            maxHp: 124,
            hasEngageable: true,
            ashers: [makeFlareBoss(tc.windowTicks)],
            turret: { heat: 40, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: false, shotsFired: 5 },
          },
          ctrl,
          [],
        );
        expect(
          hitstopInWindow.holdFire,
          `tpf=${tc.tpf} hitstop (tickDelta=0) at rem=${tc.windowTicks}t must preserve ${tc.windowTicks}t ventCeaseFireWindow`,
        ).toBe(true);

        // Just outside the window (rem === windowTicks + 1) on a fresh hitstop frame -> does NOT hold prematurely
        const ctrlOut = bot.createControllerState();
        ctrlOut.maxObservedTickDelta = tc.tpf;
        ctrlOut.lastSeenTick = 100 + tc.tpf;
        const hitstopOutside = bot.decideThrottleAction(
          'tactical',
          'cinderlob',
          {
            tick: 100 + tc.tpf,
            tide: 15,
            hitstopMs: 50,
            hp: 124,
            maxHp: 124,
            hasEngageable: true,
            ashers: [makeFlareBoss(tc.windowTicks + 1)],
            turret: { heat: 40, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: false, shotsFired: 5 },
          },
          ctrlOut,
          [],
        );
        expect(
          hitstopOutside.holdFire,
          `tpf=${tc.tpf} hitstop (tickDelta=0) at rem=${tc.windowTicks + 1}t (> ${tc.windowTicks}t) must stay false`,
        ).toBe(false);

        // (b) Explicit ticksPerFrame (as injected by browser-harness.ts) works on Frame 0 hitstop before any delta
        const explicitCtrl = bot.createControllerState();
        const explicitHitstop = bot.decideThrottleAction(
          'tactical',
          'cinderlob',
          {
            tick: 50,
            tide: 15,
            ticksPerFrame: tc.tpf,
            hitstopMs: 40,
            hp: 124,
            maxHp: 124,
            hasEngageable: true,
            ashers: [makeFlareBoss(tc.windowTicks)],
            turret: { heat: 40, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: false, shotsFired: 5 },
          },
          explicitCtrl,
          [],
        );
        expect(
          explicitHitstop.holdFire,
          `explicit ticksPerFrame=${tc.tpf} on first-frame hitstop at rem=${tc.windowTicks}t must holdFire`,
        ).toBe(true);
      }
    });

    it('[R54-2 / Q7 R2 + 5L] syncs 1:1 live SSOT (#29 mawbore exclusion, #25/#32 conflicts, #33+#39 50% crit recalibration, #03+#53 2.5x FR cap, 5L cooling-fins 0.007)', () => {
      const liveConsts = readLiveBotCardConstants();
      const liveBot = createBotPolicyRuntime(liveConsts);
      const defaultBot = createBotPolicyRuntime();
      const vmFactory = new Script(`(${createBotPolicyRuntime.toString()})`).runInContext(
        createContext({}),
      ) as typeof createBotPolicyRuntime;
      const vmBot = vmFactory();

      // (a) Full 1:1 CARD_CONSTANTS parity across liveConsts, defaultBot, and blank-VM vmBot (incl. 5L cooling-fins 0.007 & Q8 #49 minMaxBarrier 36)
      expect(liveConsts.coolingFinsCoolRateBonus).toBeCloseTo(0.007, 6);
      expect(liveConsts.aegisMinMaxBarrier).toBe(36);
      expect(defaultBot.CARD_CONSTANTS).toEqual(liveConsts);
      expect(vmBot.CARD_CONSTANTS).toEqual(liveConsts);
      expect(
        createBotPolicyRuntime({ ...liveConsts, aegisMinMaxBarrier: 42 }).CARD_CONSTANTS.aegisMinMaxBarrier,
      ).toBe(42);

      const cleanCtx = { hp: 120, maxHp: 120, tide: 10, appliedCardIds: [] as string[] };
      const sentinel = { id: 'survival-recoil-bulwark', name: '静默自修', kind: 'rule_card' as const };
      const neutral = { id: 'unknown-neutral-50', name: '中性参照', kind: 'rule_card' as const };

      // (b) Q7 R2 #29 ballistics-guardrail-bankshot excludes mawbore (score 5 < 10 sentinel)
      expect(defaultBot.CARD_CONSTANTS.cardExcludedTurrets['ballistics-guardrail-bankshot']).toContain('mawbore');
      expect(
        defaultBot.selectUpgradeChoiceIndex(
          'tactical',
          'mawbore',
          [{ id: 'ballistics-guardrail-bankshot', name: '护栏折轨', kind: 'rule_card' }, sentinel],
          cleanCtx,
        ),
        'Q7 R2 #29 must reject excluded mawbore in defaultBot',
      ).toBe(1);

      // (c) Q7 R2 new hard conflicts (#25 <-> #26/#22/#07, #32 <-> #08, #22 <-> #24) return 5 < 10 sentinel
      const q7ConflictPairs: ReadonlyArray<readonly [string, string, TurretId]> = [
        ['chassis-slag-bleed-cooler', 'chassis-cryo-inversion-core', 'ashrain'],
        ['chassis-slag-bleed-cooler', 'chassis-redline-governor', 'ashlance'],
        ['chassis-slag-bleed-cooler', 'chassis-cold-bore-chamber', 'ashrain'],
        ['chassis-choke-bore-sabot', 'chassis-charge-capacitor', 'ashrain'],
        ['chassis-redline-governor', 'chassis-furnace-overpressure', 'ashlance'],
      ];
      for (const [choiceId, ownedId, tid] of q7ConflictPairs) {
        expect(
          defaultBot.selectUpgradeChoiceIndex(
            'tactical',
            tid,
            [{ id: choiceId, name: choiceId, kind: 'rule_card' }, sentinel],
            { ...cleanCtx, appliedCardIds: [ownedId] },
          ),
          `defaultBot must hard-reject Q7 conflict ${choiceId} when owning ${ownedId}`,
        ).toBe(1);
        expect(
          liveBot.selectUpgradeChoiceIndex(
            'tactical',
            tid,
            [{ id: ownedId, name: ownedId, kind: 'rule_card' }, sentinel],
            { ...cleanCtx, appliedCardIds: [choiceId] },
          ),
          `liveBot must symmetrically hard-reject Q7 conflict ${ownedId} when owning ${choiceId}`,
        ).toBe(1);
      }

      // (d) Q7 R2 #33 preserves 50% non-terminal crit -> #33 + #39 stays above neutral (50) on ashlance & tidereel
      for (const tid of ['ashlance', 'tidereel'] as const) {
        expect(
          liveBot.selectUpgradeChoiceIndex(
            'tactical',
            tid,
            [{ id: 'ballistics-cluster-cinderlets', name: '集束裂渣子雷', kind: 'rule_card' }, neutral],
            { ...cleanCtx, appliedCardIds: ['ballistics-terminal-execution'] },
          ),
          `${tid} owning #33 (Q7 50% non-terminal crit) must still prefer #39 over neutral`,
        ).toBe(0);
        expect(
          liveBot.selectUpgradeChoiceIndex(
            'tactical',
            tid,
            [{ id: 'ballistics-terminal-execution', name: '末穿断头刃', kind: 'rule_card' }, neutral],
            { ...cleanCtx, appliedCardIds: ['ballistics-cluster-cinderlets'] },
          ),
          `${tid} owning #39 must still prefer #33 over neutral under Q7 50% crit retention`,
        ).toBe(0);
      }

      // (e) Q7 R2 #03 + #53 shared Math.min(2.5, ...) survival fire-rate cap matches src/sim/cardsExpansion.ts
      const simCap = createSimState(20261209, {
        ...turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker),
        startTide: 10,
        enableUpgrades: false,
        upgradeCards: FULL_50_CARDS,
      });
      expect(applyUpgradeCard(simCap, 'survival-redline-adrenaline', FULL_50_CARDS)).toBe(true);
      expect(applyUpgradeCard(simCap, 'survival-emergency-bulkhead', FULL_50_CARDS)).toBe(true);
      simCap.hp = 1;
      if (simCap.expansionMods) {
        simCap.expansionMods.bulkheadInvulnTicksLeft = 60;
      }
      const missingTenPct = ((simCap.maxHp - simCap.hp) / simCap.maxHp) * 10;
      const ssotSurvMult = computeSurvivalFireRateMultExpansion(simCap, missingTenPct);
      expect(ssotSurvMult).toBeCloseTo(2.5, 6);
      const botCombinedFr = liveBot.computeEffectiveFireRate(
        'ridgebreaker',
        ['survival-redline-adrenaline', 'survival-emergency-bulkhead'],
        1,
        simCap.maxHp,
        0.5,
        true,
      );
      expect(botCombinedFr).toBeCloseTo(TURRET_BY_ID.ridgebreaker.stats.fireRate * 2.5, 5);
    });

    it('[R54-2 / 35U R2] models #10 flare-skitter red-zone (y>=600) 1.05x->1.35x fuse sprint, pulls intercept/reserve before y=600 KB-floor lock-in, and achieves 0 overheats across all 6 turrets + #22 builds', () => {
      const bot = createBotPolicyRuntime(readLiveBotCardConstants());

      // (a) Exact 35U R2 speed-ramp parity vs src/sim/engine.ts computeFlareSkitterPounceSpeedMult
      const defenseLineY = 820;
      for (const y of [599, 600, 710, 820]) {
        const ssotMult = computeFlareSkitterPounceSpeedMult(
          { isBoss: false, selfDestructOnAttack: true, y },
          defenseLineY,
        );
        const normalSkitter = makeAsher({ id: 5420 + y, kind: 'flare-skitter', simX: TURRET_X, simY: y });
        expect(
          bot.estimateAsherWorldSpeed(normalSkitter, []),
          `normal flare-skitter speed at simY=${y} must match 35U R2 88.5 * ${ssotMult.toFixed(3)}`,
        ).toBeCloseTo(88.5 * ssotMult, 4);

        const surgeSkitter = makeAsher({
          id: 6420 + y,
          kind: 'flare-skitter',
          name: '疾袭·燃爆疾虫',
          simX: TURRET_X,
          simY: y,
        });
        expect(
          bot.estimateAsherWorldSpeed(surgeSkitter, []),
          `surge flare-skitter speed at simY=${y} must match 35U R2 88.5 * ${ssotMult.toFixed(3)} * surgeMult`,
        ).toBeCloseTo(88.5 * ssotMult * bot.CARD_CONSTANTS.surgeSpeedMult, 4);
      }

      // (b) cinderlob leads sprinting red-zone skitter at simY=710 by 106.2 * 0.50 = 53.1px (not stale flat 44.25px)
      const redZoneSkitter = makeAsher({ id: 5421, kind: 'flare-skitter', simX: TURRET_X, simY: 710 });
      const lobLead = bot.decideAim('tactical', 'cinderlob', [redZoneSkitter], []);
      expect(lobLead.aimY, 'cinderlob must lead red-zone flare-skitter@710 to ~763.1 (53.1px lead)').toBeCloseTo(
        710 + 88.5 * 1.2 * 0.5,
        1,
      );

      // (c) Early pre-600 aim intercept (simY=490) across all 6 turrets & earlier heat reserve (normal@580, surge@550)
      const bossAt520 = makeAsher({
        id: 5422,
        kind: 'tidebringer-breachfang',
        name: '执潮者 · 蚀壁',
        isBoss: true,
        formIndex: 2,
        simX: 270,
        simY: 520,
        radius: 49,
        hp: 4000,
        maxHp: 4000,
        shieldTetherActive: false,
      });
      const earlyFlankSkitter = makeAsher({
        id: 5423,
        kind: 'flare-skitter',
        simX: 354,
        simY: 490,
        radius: 10,
        hp: 60,
        maxHp: 60,
      });
      for (const tid of ALL_SIX_TURRETS) {
        expect(
          bot.decideAim('tactical', tid, [bossAt520, earlyFlankSkitter], []).aimX,
          `${tid} must intercept flank flare-skitter early at simY=490 before y=600 0.60 KB-floor lock-in`,
        ).toBeGreaterThan(315);
      }

      const baseDec = bot.decideThrottleAction(
        'tactical',
        'cinderlob',
        {
          tick: 300,
          tide: 15,
          hitstopMs: 0,
          hp: 124,
          maxHp: 124,
          hasEngageable: true,
          ashers: [makeAsher({ id: 5424, kind: 'ash-dragger', simX: TURRET_X, simY: 360 })],
          turret: { heat: 60, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: false },
        },
        bot.createControllerState(),
        [],
      );
      const normal580Dec = bot.decideThrottleAction(
        'tactical',
        'cinderlob',
        {
          tick: 300,
          tide: 15,
          hitstopMs: 0,
          hp: 124,
          maxHp: 124,
          hasEngageable: true,
          ashers: [makeAsher({ id: 5425, kind: 'flare-skitter', simX: 354, simY: 580 })],
          turret: { heat: 60, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: false },
        },
        bot.createControllerState(),
        [],
      );
      const surge550Dec = bot.decideThrottleAction(
        'tactical',
        'cinderlob',
        {
          tick: 300,
          tide: 15,
          hitstopMs: 0,
          hp: 124,
          maxHp: 124,
          hasEngageable: true,
          ashers: [makeAsher({ id: 5426, kind: 'flare-skitter', name: '疾袭·燃爆疾虫', simX: 354, simY: 550 })],
          turret: { heat: 60, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: false },
        },
        bot.createControllerState(),
        [],
      );
      expect(
        baseDec.safeCeiling - normal580Dec.safeCeiling,
        'normal flare-skitter@580 (>=575, before y=600 KB lock-in) must reserve >= 0.10',
      ).toBeGreaterThanOrEqual(0.1);
      expect(
        baseDec.safeCeiling - surge550Dec.safeCeiling,
        'surge flare-skitter@550 (>=545, before y=600 KB lock-in) must reserve >= 0.10',
      ).toBeGreaterThanOrEqual(0.1);

      // (d) Real 60Hz stepSim trial across ALL 6 turrets + #22 builds facing advancing 35U R2 skitters & surge skitters (0 overheats!)
      const skitterCases: ReadonlyArray<{ readonly label: string; readonly tid: TurretId; readonly cards: readonly string[] }> = [
        ...ALL_SIX_TURRETS.map((tid) => ({ label: `${tid} vanilla`, tid, cards: [] as readonly string[] })),
        { label: 'ashrain+#22+#02', tid: 'ashrain', cards: ['chassis-redline-governor', 'chassis-kill-vent'] },
        { label: 'ashlance+#22+#02', tid: 'ashlance', cards: ['chassis-redline-governor', 'chassis-kill-vent'] },
        { label: 'tidereel+#22+#02', tid: 'tidereel', cards: ['chassis-redline-governor', 'chassis-kill-vent'] },
      ];
      for (const sc of skitterCases) {
        const adapted = turretDefToCreateSimOptions(TURRET_BY_ID[sc.tid]);
        const sim = createSimState(20261209, {
          ...adapted,
          startTide: 14,
          enableUpgrades: false,
          maxHp: adapted.maxHp * 20,
          upgradeCards: FULL_50_CARDS,
        });
        for (const cid of sc.cards) {
          expect(applyUpgradeCard(sim, cid, FULL_50_CARDS), `${sc.label}: apply ${cid}`).toBe(true);
        }
        sim.tideState.pendingSpawns.length = 0;
        sim.turret.heat = sc.cards.includes('chassis-redline-governor') ? 76 : 80;
        sim.turret.inRedlineZone = true;
        // Anchor + 2x advancing skitters (1 normal + 1 E3 surge) starting at y=460 -> sprint through y>=600 red-zone
        const anchor = spawnAsherFromSpec(sim, makeDataAsherSpec('slag-carapace', 14), TURRET_X, [], 380);
        anchor.hp = 5_000_000;
        anchor.maxHp = 5_000_000;
        anchor.speed = 0;
        anchor.vy = 0;
        anchor.kbResist = 1;
        const skNorm = spawnAsherFromSpec(sim, makeDataAsherSpec('flare-skitter', 14), 170, [], 460);
        const skSurge = spawnAsherFromSpec(
          sim,
          applyEliteAffixToSpec(makeDataAsherSpec('flare-skitter', 14), 'surge', 14),
          370,
          [],
          460,
        );
        // Make skSurge hardy enough to force a live 35U R2 red-zone pounce breach (+10 heat) while turret is hot
        skSurge.hp = 5000;
        skSurge.maxHp = 5000;
        skNorm.hp = 5000;
        skNorm.maxHp = 5000;

        const ctrl = bot.createControllerState();
        let pendingAction: 'up' | 'down' | 'none' = 'none';
        let overheats = 0;
        let skitterBreaches = 0;
        for (let t = 0; t < 360; t += 1) {
          anchor.y = 380;
          anchor.hp = 5_000_000;
          const snap: TelemetryAsherSnapshot[] = sim.ashers
            .filter((a) => a.hp > 0)
            .map((a) =>
              makeAsher({
                id: a.id,
                kind: a.kind,
                name: a.name,
                isBoss: a.isBoss,
                simX: a.x,
                simY: a.y,
                hp: a.hp,
                maxHp: a.maxHp,
                shield: a.shield,
                radius: a.radius,
                ...(a.eliteAffix ? { eliteAffix: a.eliteAffix } : {}),
              }),
            );
          const aim = bot.decideAim('tactical', sc.tid, snap, sc.cards, sim.turret.inRedlineZone && !sim.turret.overheated);
          const dec = bot.decideThrottleAction(
            'tactical',
            sc.tid,
            {
              tick: sim.tick,
              tide: 14,
              hitstopMs: 0,
              hp: sim.hp,
              maxHp: sim.maxHp,
              hasEngageable: aim.hasEngageable && !aim.holdFire,
              aimHoldFire: aim.holdFire,
              aimX: aim.aimX,
              aimY: aim.aimY,
              ashers: snap,
              turret: {
                heat: sim.turret.heat,
                maxHeat: sim.turret.spec.maxHeat,
                overheated: sim.turret.overheated,
                throttleTier: sim.turret.throttleTier,
                inRedlineZone: sim.turret.inRedlineZone,
              },
            },
            ctrl,
            sc.cards,
          );
          const nt = (
            pendingAction === 'up'
              ? Math.min(3, sim.turret.throttleTier + 1)
              : pendingAction === 'down'
                ? Math.max(0, sim.turret.throttleTier - 1)
                : sim.turret.throttleTier
          ) as 0 | 1 | 2 | 3;
          pendingAction = dec.action;
          const wasOh = sim.turret.overheated;
          const evs = stepSim(sim, {
            aimX: aim.aimX,
            aimY: aim.aimY,
            holdFire: !(dec.holdFire || aim.holdFire),
            throttleTier: nt,
          });
          for (const ev of evs) {
            if (ev.type === 'turret_hit' && ev.blockedByAegis !== true) skitterBreaches += 1;
          }
          if (!wasOh && sim.turret.overheated) overheats += 1;
        }
        expect(skitterBreaches, `${sc.label}: both 35U R2 skitters must breach (non-vacuous +20 heat test)`).toBe(2);
        expect(overheats, `${sc.label}: 35U R2 red-zone skitter sprint must stay 0 overheats`).toBe(0);
      }
    });

    it('[R54-3] enforces unconditional 4-tick motor floor on emergency up->up shifts (#49 aegis-discharge & Boss interrupt blocked at 1..3t, allowed at 4t)', () => {
      const bot = createBotPolicyRuntime(readLiveBotCardConstants());

      // (a) #49 survival-aegis-discharge T0->T1->T2 emergency up->up: blocked at elapsed=1..3, allowed at elapsed=4
      const aegisCtrl = bot.createControllerState();
      aegisCtrl.aegisTide = 10;
      aegisCtrl.aegisForgedShots = 2;
      aegisCtrl.aegisBarrierBudget = 12;
      aegisCtrl.aegisDischargeCooldownUntilTick = -1000;
      aegisCtrl.lastThrottleTick = 100;
      aegisCtrl.lastShiftAction = 'up';
      aegisCtrl.lastObservedTier = 1;
      aegisCtrl.lastHeatRatio = 0.72;
      const aegisTarget = [makeAsher({ id: 5431, kind: 'slag-carapace', simX: TURRET_X, simY: 420 })];
      for (const elapsed of [1, 2, 3]) {
        const blocked = bot.decideThrottleAction(
          'tactical',
          'ashrain',
          {
            tick: 100 + elapsed,
            tide: 10,
            hitstopMs: 0,
            hp: 116,
            maxHp: 116,
            hasEngageable: true,
            ashers: aegisTarget,
            turret: { heat: 72, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: true },
          },
          aegisCtrl,
          ['survival-aegis-discharge'],
        );
        expect(blocked.action, `#49 emergency up->up at elapsed=${elapsed}t must be blocked`).toBe('none');
      }
      const aegisAllowed = bot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          tick: 104,
          tide: 10,
          hitstopMs: 0,
          hp: 116,
          maxHp: 116,
          hasEngageable: true,
          ashers: aegisTarget,
          turret: { heat: 72, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: true },
        },
        aegisCtrl,
        ['survival-aegis-discharge'],
      );
      expect(aegisAllowed.action, '#49 emergency up->up at elapsed=4t must be allowed').toBe('up');

      // (b) Boss ranged_barrage interrupt T0->T1->T2 emergency up->up: blocked at elapsed=1..3, allowed at elapsed=4
      const bossCtrl = bot.createControllerState();
      bossCtrl.lastThrottleTick = 200;
      bossCtrl.lastShiftAction = 'up';
      bossCtrl.lastObservedTier = 1;
      bossCtrl.lastHeatRatio = 0.35;
      const interruptBoss = [
        makeAsher({
          id: 5432,
          kind: 'tidebringer-veilcaster',
          name: '执潮者 · 灰幕',
          isBoss: true,
          formIndex: 2,
          telegraphKind: 'ranged_barrage',
          shieldTetherActive: false,
          simX: TURRET_X,
          simY: 500,
          hp: 5000,
          maxHp: 5000,
        }),
      ];
      for (const elapsed of [1, 2, 3]) {
        const blocked = bot.decideThrottleAction(
          'tactical',
          'ashrain',
          {
            tick: 200 + elapsed,
            tide: 10,
            hitstopMs: 0,
            hp: 116,
            maxHp: 116,
            hasEngageable: true,
            ashers: interruptBoss,
            turret: { heat: 35, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: false },
          },
          bossCtrl,
          [],
        );
        expect(blocked.action, `Boss interrupt up->up at elapsed=${elapsed}t must be blocked`).toBe('none');
      }
      const bossAllowed = bot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          tick: 204,
          tide: 10,
          hitstopMs: 0,
          hp: 116,
          maxHp: 116,
          hasEngageable: true,
          ashers: interruptBoss,
          turret: { heat: 35, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: false },
        },
        bossCtrl,
        [],
      );
      expect(bossAllowed.action, 'Boss interrupt up->up at elapsed=4t must be allowed').toBe('up');
    });

    it('[R54-4] applies #11 ballistics-gravity-tether 0.7x snare lead only on hit/damaged targets (unhit fresh spawns keep 1.0x) and drops legacy ballistics-snare-anchor', () => {
      const bot = createBotPolicyRuntime(readLiveBotCardConstants());
      const tetherCards = ['ballistics-gravity-tether'];

      // Fresh unhit cinder-dart keeps 1.0x speed (93 px/s -> 46.5px cinderlob lead), NOT 0.7x (65.1 px/s)
      const unhitDart = makeAsher({ id: 5441, kind: 'cinder-dart', simX: TURRET_X, simY: 300, hp: 50, maxHp: 50 });
      expect(bot.estimateAsherWorldSpeed(unhitDart, tetherCards)).toBeCloseTo(93, 4);
      expect(bot.decideAim('tactical', 'cinderlob', [unhitDart], tetherCards).aimY).toBeCloseTo(300 + 93 * 0.5, 1);

      // HP-damaged cinder-dart applies 0.7x snare discount (65.1 px/s -> 32.55px lead)
      const damagedDart = makeAsher({ id: 5442, kind: 'cinder-dart', simX: TURRET_X, simY: 300, hp: 40, maxHp: 50 });
      expect(bot.estimateAsherWorldSpeed(damagedDart, tetherCards)).toBeCloseTo(93 * 0.7, 4);
      expect(bot.decideAim('tactical', 'cinderlob', [damagedDart], tetherCards).aimY).toBeCloseTo(
        300 + 93 * 0.7 * 0.5,
        1,
      );

      // Shield-damaged enemy with full HP also applies 0.7x snare discount when maxShield is present
      const shieldDamagedWarder = {
        ...makeAsher({ id: 5443, kind: 'ash-warder', simX: TURRET_X, simY: 360, hp: 72, maxHp: 72, shield: 20 }),
        maxShield: 48,
      } as TelemetryAsherSnapshot;
      expect(bot.estimateAsherWorldSpeed(shieldDamagedWarder, tetherCards)).toBeCloseTo(28.5 * 0.7, 4);

      // Dead legacy ID ballistics-snare-anchor must NOT apply speed scaling even on damaged enemies
      expect(bot.estimateAsherWorldSpeed(damagedDart, ['ballistics-snare-anchor'])).toBeCloseTo(93, 4);
    });

    it('[R54-6 / Q10B] deterministically verifies exact 5t-blocked / 6t-allowed Cryo same-dir dwell inside [10%, 35%] band and 3t-blocked / 4t-allowed below 10%', () => {
      const bot = createBotPolicyRuntime(readLiveBotCardConstants());
      const cryoCards = ['chassis-cryo-inversion-core'];
      const target = [makeAsher({ id: 5461, kind: 'slag-carapace', simX: TURRET_X, simY: 500 })];

      // (a) Inside Cryo band (heatRatio=0.33 >= cryoT1DownThreshold 0.32 >= 0.10 on Q10B): same-dir down->down (T2->T1->T0) blocked at 5t, allowed at 6t
      const cryoCtrl = bot.createControllerState();
      cryoCtrl.lastThrottleTick = 100;
      cryoCtrl.lastShiftAction = 'down';
      cryoCtrl.lastObservedTier = 1;
      cryoCtrl.lastHeatRatio = 0.33;
      const blockedAt5 = bot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          tick: 105,
          tide: 8,
          hitstopMs: 0,
          hp: 116,
          maxHp: 116,
          hasEngageable: true,
          ashers: target,
          turret: { heat: 33, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: true },
        },
        cryoCtrl,
        cryoCards,
      );
      expect(blockedAt5.action, 'Cryo same-dir down->down inside [10%,35%] band must be blocked at elapsed=5t').toBe('none');

      const allowedAt6 = bot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          tick: 106,
          tide: 8,
          hitstopMs: 0,
          hp: 116,
          maxHp: 116,
          hasEngageable: true,
          ashers: target,
          turret: { heat: 33, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: true },
        },
        cryoCtrl,
        cryoCards,
      );
      expect(allowedAt6.action, 'Cryo same-dir down->down inside [10%,35%] band must be allowed at elapsed=6t').toBe('down');

      // (b) Cold warmup (< 10% Cryo band, heatRatio=0.04): same-dir up->up (T0->T1->T2) blocked at 3t, allowed at 4t
      const coldCryoCtrl = bot.createControllerState();
      coldCryoCtrl.lastThrottleTick = 200;
      coldCryoCtrl.lastShiftAction = 'up';
      coldCryoCtrl.lastObservedTier = 1;
      coldCryoCtrl.lastHeatRatio = 0.04;
      const coldBlockedAt3 = bot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          tick: 203,
          tide: 8,
          hitstopMs: 0,
          hp: 116,
          maxHp: 116,
          hasEngageable: true,
          ashers: target,
          turret: { heat: 4, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: false },
        },
        coldCryoCtrl,
        cryoCards,
      );
      expect(coldBlockedAt3.action, 'Cryo cold (<10%) same-dir up->up must be blocked at elapsed=3t').toBe('none');

      const coldAllowedAt4 = bot.decideThrottleAction(
        'tactical',
        'ashrain',
        {
          tick: 204,
          tide: 8,
          hitstopMs: 0,
          hp: 116,
          maxHp: 116,
          hasEngageable: true,
          ashers: target,
          turret: { heat: 4, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: false },
        },
        coldCryoCtrl,
        cryoCards,
      );
      expect(coldAllowedAt4.action, 'Cryo cold (<10%) same-dir up->up must be allowed at elapsed=4t').toBe('up');
    });
  });

  describe('45. R51-A R4 Live-Spit Phase Sweep & Commit 5M / Q10A SSOT Sync', () => {
    const FULL_50_CARDS = [
      ...ALL_UPGRADE_CARDS,
      ...BATCH3A_EXPANSION_CARDS,
      ...BATCH3B_EXPANSION_CARDS,
    ];

    it('[R51-A R4] achieves 0 overheats and healthy Redline uptime across live-spit phase sweep (tidereel/ashlance/ashrain, #22 & #22+#02) plus live-Chrome omitted-shotsFired guard', () => {
      const bot = createBotPolicyRuntime(readLiveBotCardConstants());
      const combos: ReadonlyArray<{
        readonly tid: 'tidereel' | 'ashlance' | 'ashrain';
        readonly cards: readonly string[];
        readonly minRlFloor: number;
      }> = [
        { tid: 'tidereel', cards: ['chassis-redline-governor'], minRlFloor: 0.65 },
        { tid: 'tidereel', cards: ['chassis-redline-governor', 'chassis-kill-vent'], minRlFloor: 0.62 },
        { tid: 'ashlance', cards: ['chassis-redline-governor'], minRlFloor: 0.78 },
        { tid: 'ashlance', cards: ['chassis-redline-governor', 'chassis-kill-vent'], minRlFloor: 0.78 },
        { tid: 'ashrain', cards: ['chassis-redline-governor'], minRlFloor: 0.9 },
        { tid: 'ashrain', cards: ['chassis-redline-governor', 'chassis-kill-vent'], minRlFloor: 0.85 },
      ];

      for (const combo of combos) {
        let ohPhases = 0;
        let maxPeakHeat = 0;
        let minRedline = 1;
        let minSpits = 999;
        for (let cd = 1; cd <= 180; cd += 6) {
          const adapted = turretDefToCreateSimOptions(TURRET_BY_ID[combo.tid]);
          const sim = createSimState(20261210, {
            ...adapted,
            enableUpgrades: false,
            maxHp: adapted.maxHp * 20,
            upgradeCards: FULL_50_CARDS,
          });
          sim.tide = 14;
          for (const cid of combo.cards) {
            expect(applyUpgradeCard(sim, cid, FULL_50_CARDS)).toBe(true);
          }
          sim.turret.heat = 72;
          sim.turret.inRedlineZone = true;

          const hexer = spawnAsherFromSpec(sim, makeDataAsherSpec('scorch-hexer', 14), TURRET_X + 100, [], 415);
          hexer.hp = 6000;
          hexer.maxHp = 6000;
          hexer.speed = 0;
          hexer.vy = 0;
          hexer.kbResist = 1;
          hexer.rangedCooldownTicks = cd;

          const screen = spawnAsherFromSpec(sim, makeDataAsherSpec('slag-aegis', 14), TURRET_X + 100, [], 500);
          screen.hp = 6000;
          screen.maxHp = 6000;
          screen.shield = 2000;
          screen.maxShield = 2000;
          screen.speed = 0;
          screen.vy = 0;
          screen.kbResist = 1;

          const ctrl = bot.createControllerState();
          let pendingAction: 'up' | 'down' | 'none' = 'none';
          let overheats = 0;
          let redlineTicks = 0;
          let spits = 0;
          let peakHeat = 0;
          const totalTicks = 600;
          for (let t = 0; t < totalTicks; t += 1) {
            const snap: TelemetryAsherSnapshot[] = sim.ashers
              .filter((a) => a.hp > 0)
              .map((a) =>
                makeAsher({
                  id: a.id,
                  kind: a.kind,
                  name: a.name,
                  isBoss: a.isBoss,
                  simX: a.x,
                  simY: a.y,
                  hp: a.hp,
                  maxHp: a.maxHp,
                  shield: a.shield,
                  radius: a.radius,
                }),
              );
            const aim = bot.decideAim(
              'tactical',
              combo.tid,
              snap,
              combo.cards,
              sim.turret.inRedlineZone && !sim.turret.overheated,
            );
            const dec = bot.decideThrottleAction(
              'tactical',
              combo.tid,
              {
                tick: sim.tick,
                tide: 14,
                hitstopMs: 0,
                hp: sim.hp,
                maxHp: sim.maxHp,
                hasEngageable: aim.hasEngageable && !aim.holdFire,
                aimHoldFire: aim.holdFire,
                aimX: aim.aimX,
                aimY: aim.aimY,
                ashers: snap,
                turret: {
                  heat: sim.turret.heat,
                  maxHeat: sim.turret.spec.maxHeat,
                  overheated: sim.turret.overheated,
                  throttleTier: sim.turret.throttleTier,
                  inRedlineZone: sim.turret.inRedlineZone,
                  shotsFired: sim.turret.shotsFired,
                },
              },
              ctrl,
              combo.cards,
            );
            const nt = (
              pendingAction === 'up'
                ? Math.min(3, sim.turret.throttleTier + 1)
                : pendingAction === 'down'
                  ? Math.max(0, sim.turret.throttleTier - 1)
                  : sim.turret.throttleTier
            ) as 0 | 1 | 2 | 3;
            pendingAction = dec.action;
            const wasOh = sim.turret.overheated;
            const evs = stepSim(sim, {
              aimX: aim.aimX,
              aimY: aim.aimY,
              holdFire: !(dec.holdFire || aim.holdFire),
              throttleTier: nt,
            });
            for (const ev of evs) {
              if (
                ev.type === 'turret_hit' &&
                ev.targetId === hexer.id &&
                ev.attackKind === 'spit' &&
                (ev.appliedHeat ?? 0) >= 8.5
              ) {
                spits += 1;
              }
            }
            if (sim.turret.heat > peakHeat) peakHeat = sim.turret.heat;
            if (!wasOh && sim.turret.overheated) overheats += 1;
            if (sim.turret.inRedlineZone && !sim.turret.overheated) redlineTicks += 1;
          }
          if (overheats > 0) ohPhases += 1;
          if (peakHeat > maxPeakHeat) maxPeakHeat = peakHeat;
          const rl = redlineTicks / totalTicks;
          if (rl < minRedline) minRedline = rl;
          if (spits < minSpits) minSpits = spits;
        }
        const label = `${combo.tid} [${combo.cards.join('+')}]`;
        expect(ohPhases, `${label} must have 0/30 overheat phases`).toBe(0);
        expect(maxPeakHeat, `${label} maxPeakHeat=${maxPeakHeat.toFixed(2)} must stay < 90.0`).toBeLessThan(90);
        expect(minSpits, `${label} must endure >= 2 real +9 spits per phase`).toBeGreaterThanOrEqual(2);
        expect(
          minRedline,
          `${label} minRedline=${minRedline.toFixed(3)} must be >= ${combo.minRlFloor}`,
        ).toBeGreaterThanOrEqual(combo.minRlFloor);
      }

      // Live-Chrome omitted shotsFired + 1-tick RMB lag: +9 hexer spit must NOT spoof barrelLockedInReload
      for (const cd of [91, 109] as const) {
        const cards = ['chassis-redline-governor', 'chassis-kill-vent'] as const;
        const adapted = turretDefToCreateSimOptions(TURRET_BY_ID.tidereel);
        const sim = createSimState(20261210, {
          ...adapted,
          enableUpgrades: false,
          maxHp: adapted.maxHp * 20,
          upgradeCards: FULL_50_CARDS,
        });
        sim.tide = 14;
        for (const cid of cards) expect(applyUpgradeCard(sim, cid, FULL_50_CARDS)).toBe(true);
        sim.turret.heat = 55;
        const hexer = spawnAsherFromSpec(sim, makeDataAsherSpec('scorch-hexer', 14), TURRET_X + 100, [], 415);
        hexer.hp = 6000;
        hexer.maxHp = 6000;
        hexer.speed = 0;
        hexer.vy = 0;
        hexer.kbResist = 1;
        hexer.rangedCooldownTicks = cd;
        const screen = spawnAsherFromSpec(sim, makeDataAsherSpec('slag-aegis', 14), TURRET_X + 100, [], 500);
        screen.hp = 6000;
        screen.maxHp = 6000;
        screen.shield = 2000;
        screen.maxShield = 2000;
        screen.speed = 0;
        screen.vy = 0;
        screen.kbResist = 1;
        const ctrl = bot.createControllerState();
        let pendingAction: 'up' | 'down' | 'none' = 'none';
        let pendingHold = false;
        let overheats = 0;
        for (let t = 0; t < 600; t += 1) {
          const snap: TelemetryAsherSnapshot[] = sim.ashers
            .filter((a) => a.hp > 0)
            .map((a) =>
              makeAsher({
                id: a.id,
                kind: a.kind,
                name: a.name,
                isBoss: a.isBoss,
                simX: a.x,
                simY: a.y,
                hp: a.hp,
                maxHp: a.maxHp,
                shield: a.shield,
                radius: a.radius,
              }),
            );
          const aim = bot.decideAim('tactical', 'tidereel', snap, cards, sim.turret.inRedlineZone && !sim.turret.overheated);
          const dec = bot.decideThrottleAction(
            'tactical',
            'tidereel',
            {
              tick: sim.tick,
              tide: 14,
              hitstopMs: 0,
              hp: sim.hp,
              maxHp: sim.maxHp,
              hasEngageable: aim.hasEngageable && !aim.holdFire,
              aimHoldFire: aim.holdFire,
              aimX: aim.aimX,
              aimY: aim.aimY,
              ashers: snap,
              turret: {
                heat: sim.turret.heat,
                maxHeat: sim.turret.spec.maxHeat,
                overheated: sim.turret.overheated,
                throttleTier: sim.turret.throttleTier,
                inRedlineZone: sim.turret.inRedlineZone,
              },
            },
            ctrl,
            cards,
          );
          const nt = (
            pendingAction === 'up'
              ? Math.min(3, sim.turret.throttleTier + 1)
              : pendingAction === 'down'
                ? Math.max(0, sim.turret.throttleTier - 1)
                : sim.turret.throttleTier
          ) as 0 | 1 | 2 | 3;
          const appliedHold = pendingHold;
          pendingAction = dec.action;
          pendingHold = dec.holdFire || aim.holdFire;
          const wasOh = sim.turret.overheated;
          stepSim(sim, { aimX: aim.aimX, aimY: aim.aimY, holdFire: !appliedHold, throttleTier: nt });
          if (!wasOh && sim.turret.overheated) overheats += 1;
        }
        expect(overheats, `live-Chrome omitted shotsFired tidereel+#22+#02 (cd=${cd}) must have 0 overheats`).toBe(0);
      }
    });

    it('[Commit 5M + Q10A/Q10C] syncs #07 (28/48/0.92), #25 (280 road units, 0.15s delay + 0.85x/1.85x passive cool), #53 self-burn overheat no-boost & #46 effectiveHardness', () => {
      const liveConsts = readLiveBotCardConstants();
      const liveBot = createBotPolicyRuntime(liveConsts);
      const defaultBot = createBotPolicyRuntime();
      const vmFactory = new Script(`(${createBotPolicyRuntime.toString()})`).runInContext(
        createContext({}),
      ) as typeof createBotPolicyRuntime;
      const vmBot = vmFactory();

      // (a) Commit 5M #07 cold-bore (28/48/0.92) & Commit Q10C #25 slag-bleed (280 road units, 0.15s delay) SSOT + default + VM parity
      expect(liveConsts.coldBoreColdThreshold).toBe(28);
      expect(liveConsts.coldBoreHotThreshold).toBe(48);
      expect(liveConsts.coldBorePassiveCoolMult).toBeCloseTo(0.92, 6);
      expect(liveConsts.slagBleedBandDepthRoadUnits).toBe(280);
      expect(liveConsts.slagBleedCeaseFireDelaySec).toBeCloseTo(0.15, 6);
      expect(defaultBot.CARD_CONSTANTS).toEqual(liveConsts);
      expect(vmBot.CARD_CONSTANTS).toEqual(liveConsts);
      expect(liveBot.COLD_BORE_CONSTANTS).toEqual({
        coldBoreColdThreshold: 28,
        coldBoreHotThreshold: 48,
        coldBorePassiveCoolMult: 0.92,
      });

      // (b) Commit Q10C #25 slag-bleed 0.85x/1.85x passive cool reduces pre-flare reserve on cinderlob vs Q10A 0.45x / old 0x model
      const ironspineP2 = makeAsher({
        id: 5501,
        kind: 'tidebringer-ironspine',
        name: '铁脊执潮者',
        isBoss: true,
        formIndex: 2,
        simX: TURRET_X,
        simY: 220,
        hp: 4000,
        maxHp: 4000,
      });
      const sbCtrl = liveBot.createControllerState();
      const sbDec = liveBot.decideThrottleAction(
        'tactical',
        'cinderlob',
        {
          tick: 120,
          tide: 15,
          hitstopMs: 0,
          hp: 124,
          maxHp: 124,
          hasEngageable: true,
          ashers: [ironspineP2],
          turret: {
            heat: 50,
            maxHeat: 100,
            overheated: false,
            throttleTier: 1,
            inRedlineZone: false,
            shotsFired: 0,
          },
        },
        sbCtrl,
        ['chassis-slag-bleed-cooler'],
      );
      // Old 0x reserved 0.17 (safeCeiling = 0.59); Q10A 0.45x reserved ~0.086 (0.674); Q10C 0.85x reserves ~0.011 (safeCeiling ~0.749)
      expect(sbDec.safeCeiling, 'Q10C #25 0.85x reload cooling must raise cinderlob pre-flare safeCeiling > 0.72').toBeGreaterThan(0.72);
      expect(sbDec.safeCeiling, 'Q10C #25 pre-flare reserve must still stay < bare 0.76 ceiling').toBeLessThan(0.76);

      // (c) Commit Q10A #16/#53 self-burn overheat locks 1 HP and activates 0.65x cool penalty WITHOUT granting 1.25x FR boost
      const selfBurnCtrl = liveBot.createControllerState();
      liveBot.decideThrottleAction(
        'tactical',
        'ridgebreaker',
        {
          tick: 200,
          tide: 12,
          hitstopMs: 0,
          hp: 1,
          maxHp: 97,
          hasEngageable: true,
          ashers: [makeAsher({ id: 5502, kind: 'slag-carapace', simX: TURRET_X, simY: 450 })],
          turret: {
            heat: 100,
            maxHeat: 100,
            overheated: true,
            throttleTier: 1,
            inRedlineZone: false,
            shotsFired: 10,
          },
        },
        selfBurnCtrl,
        ['survival-emergency-bulkhead'],
      );
      expect(selfBurnCtrl.bulkheadTriggeredTide).toBe(12);
      expect(
        selfBurnCtrl.bulkheadBoostEndTick,
        'Q10A overheat self-burn triggering #53 must NOT arm 132t invuln/1.25x FR boost',
      ).toBeLessThan(0);

      // Contrast: enemy-hit lethal triggering #53 (overheated=false, heat=0) DOES arm 132t boost
      const enemyHitCtrl = liveBot.createControllerState();
      liveBot.decideThrottleAction(
        'tactical',
        'ridgebreaker',
        {
          tick: 200,
          tide: 12,
          hitstopMs: 0,
          hp: 1,
          maxHp: 97,
          hasEngageable: true,
          ashers: [makeAsher({ id: 5503, kind: 'slag-carapace', simX: TURRET_X, simY: 450 })],
          turret: {
            heat: 0,
            maxHeat: 100,
            overheated: false,
            throttleTier: 1,
            inRedlineZone: false,
            shotsFired: 10,
          },
        },
        enemyHitCtrl,
        ['survival-emergency-bulkhead'],
      );
      expect(enemyHitCtrl.bulkheadTriggeredTide).toBe(12);
      expect(enemyHitCtrl.bulkheadBoostEndTick).toBe(332);

      // (d) Commit Q10A #46 shred-resonance respects real effectiveHardness over stale base hardness
      const shreddedLeft = {
        ...makeAsher({ id: 5504, kind: 'slag-carapace', simX: TURRET_X - 90, simY: 450, hp: 200, maxHp: 200 }),
        hardness: 0.6,
        effectiveHardness: 0.25,
      } as TelemetryAsherSnapshot;
      const armoredRight = {
        ...makeAsher({ id: 5505, kind: 'slag-carapace', simX: TURRET_X + 90, simY: 450, hp: 200, maxHp: 200 }),
        hardness: 0.6,
        effectiveHardness: 0.55,
      } as TelemetryAsherSnapshot;
      expect(
        liveBot.decideAim('tactical', 'ashlance', [shreddedLeft, armoredRight], ['ballistics-shred-resonance']).aimX,
        'Q10A #46 must prefer live effectiveHardness >= 0.40 over shredded base-0.60 target',
      ).toBeGreaterThan(TURRET_X + 20);
    });

    it('[R51-A R5] blocks barrelLockedInReload/inSafeMidReload for shots fired under #53 1.25x FR boost and scales minBarrelLockMargin to 3*(tpf-1) for tpf=3 RMB lag', () => {
      const liveBot = createBotPolicyRuntime(readLiveBotCardConstants());
      const target = [makeAsher({ id: 5601, kind: 'slag-carapace', simX: TURRET_X, simY: 460, hp: 600, maxHp: 600 })];

      // (a) [P1] cinderlob + #53 + #02: shot fired at tick=230 (<= bulkheadBoostEndTick=232) locks in shorter
      // 1.25x boosted cooldown (~65.4t). On tick=295 (after boost expired), heat=89.56% + nextShot0 (+14.76%)
      // would overheat on tick=296; shotFiredUnderBulkheadBoost must disable barrelLockedInReload -> holdFire=true.
      const bhCards = ['survival-emergency-bulkhead', 'chassis-kill-vent'] as const;
      const bhCtrl = liveBot.createControllerState();
      bhCtrl.bulkheadTriggeredTide = 12;
      bhCtrl.bulkheadBoostEndTick = 232;
      bhCtrl.lastShotTick = 230;
      bhCtrl.lastShotTier = 0;
      bhCtrl.lastShotsFired = 12;
      bhCtrl.detectedShotCount = 12;
      bhCtrl.lastObservedTier = 0;
      bhCtrl.lastHeatRatio = 0.897;
      const bhDec = liveBot.decideThrottleAction(
        'tactical',
        'cinderlob',
        {
          tick: 295,
          tide: 12,
          hitstopMs: 0,
          hp: 1,
          maxHp: 124,
          hasEngageable: true,
          ashers: target,
          turret: {
            heat: 89.56,
            maxHeat: 100,
            overheated: false,
            throttleTier: 0,
            inRedlineZone: true,
            shotsFired: 12,
          },
        },
        bhCtrl,
        bhCards,
      );
      expect(
        bhDec.holdFire,
        'shot fired during #53 1.25x FR boost must NOT be falsely locked as mid-reload after boost expiry',
      ).toBe(true);

      // (a2) Same #53 boundary for inSafeMidReload on T1 (ridgebreaker, reloadTicks~40t unboosted vs 32t boosted)
      const bhT1Ctrl = liveBot.createControllerState();
      bhT1Ctrl.bulkheadTriggeredTide = 12;
      bhT1Ctrl.bulkheadBoostEndTick = 232;
      bhT1Ctrl.lastShotTick = 230;
      bhT1Ctrl.lastShotTier = 1;
      bhT1Ctrl.lastShotsFired = 8;
      bhT1Ctrl.detectedShotCount = 8;
      bhT1Ctrl.lastObservedTier = 1;
      bhT1Ctrl.lastHeatRatio = 0.88;
      const bhT1Dec = liveBot.decideThrottleAction(
        'tactical',
        'ridgebreaker',
        {
          tick: 254,
          tide: 12,
          hitstopMs: 0,
          hp: 1,
          maxHp: 103,
          hasEngageable: true,
          ashers: target,
          turret: {
            heat: 87.0,
            maxHeat: 100,
            overheated: false,
            throttleTier: 1,
            inRedlineZone: true,
            shotsFired: 8,
          },
        },
        bhT1Ctrl,
        ['survival-emergency-bulkhead'],
      );
      expect(
        bhT1Dec.action === 'down' || bhT1Dec.holdFire,
        'ridgebreaker T1 shot fired under #53 boost must NOT stay unprotected in inSafeMidReload at tick+24',
      ).toBe(true);

      // (b) [P2] tpf=3 with exposed shotsFired: minBarrelLockMargin must be 6 + 3*(3-1) = 12 ticks (not 8).
      // For ashlance T0 (minTotalCdTicks ~45), at ticksSinceShot=36 -> estRemCdTicks=9 (<12, >=8):
      // must NOT falsely set barrelLockedInReload -> holdFire=true at imminent T0 overheat.
      const tpf3Ctrl = liveBot.createControllerState();
      tpf3Ctrl.lastSeenTick = 50;
      tpf3Ctrl.maxObservedTickDelta = 3;
      tpf3Ctrl.lastShotTick = 17;
      tpf3Ctrl.lastShotTier = 0;
      tpf3Ctrl.lastShotsFired = 5;
      tpf3Ctrl.detectedShotCount = 5;
      tpf3Ctrl.lastObservedTier = 0;
      tpf3Ctrl.lastHeatRatio = 0.94;
      const tpf3Dec = liveBot.decideThrottleAction(
        'tactical',
        'ashlance',
        {
          tick: 53,
          tide: 10,
          hitstopMs: 0,
          hp: 124,
          maxHp: 124,
          hasEngageable: true,
          ticksPerFrame: 3,
          ashers: target,
          turret: {
            heat: 94.0,
            maxHeat: 100,
            overheated: false,
            throttleTier: 0,
            inRedlineZone: false,
            shotsFired: 5,
          },
        },
        tpf3Ctrl,
        [],
      );
      expect(
        tpf3Dec.holdFire,
        'tpf=3 with estRemCdTicks=9 (< 12 margin) must engage RMB holdFire before 1-frame RMB lag overheats',
      ).toBe(true);
    });

    it('[R51-A R6] guards holdTier1UnderSingleHexerGov against #22 0.88x->1.00x sub-Redline heat cliff near 0.70 on ashlance+#22+2x cooling-fins (tpf=2) and tidereel+#22+#43', () => {
      const liveBot = createBotPolicyRuntime(readLiveBotCardConstants());
      const parkedHexer = [
        makeAsher({
          id: 5701,
          kind: 'scorch-hexer',
          simX: TURRET_X,
          simY: 415,
          hp: 2000,
          maxHp: 2000,
        }),
      ];

      // (a) ashlance + #22 + 2x tuning-cooling-fins (maxHeat=104): at heat=72.95 (0.70144), tpf=2 cools below 0.70
      // before firing, losing #22's 0.88x discount (+12 instead of +10.56) -> 72.72 + 12 + 9 = 93.72 >= 93.60 overheat!
      const ashCtrl = liveBot.createControllerState();
      ashCtrl.lastSeenTick = 198;
      ashCtrl.maxObservedTickDelta = 2;
      ashCtrl.lastShotTick = 120;
      ashCtrl.lastShotTier = 1;
      ashCtrl.lastShotsFired = 4;
      ashCtrl.detectedShotCount = 4;
      ashCtrl.lastObservedTier = 1;
      ashCtrl.lastHeatRatio = 72.95 / 104;
      const ashDec = liveBot.decideThrottleAction(
        'tactical',
        'ashlance',
        {
          tick: 200,
          tide: 10,
          hitstopMs: 0,
          hp: 124,
          maxHp: 124,
          hasEngageable: true,
          ticksPerFrame: 2,
          ashers: parkedHexer,
          turret: {
            heat: 72.95,
            maxHeat: 104,
            overheated: false,
            throttleTier: 1,
            inRedlineZone: true,
            shotsFired: 4,
          },
        },
        ashCtrl,
        ['chassis-redline-governor', 'tuning-cooling-fins', 'tuning-cooling-fins'],
      );
      expect(
        ashDec.holdFire,
        'ashlance+#22+2x cooling-fins at heatRatio=0.70144 (tpf=2) must holdFire before 0.88x->1.00x sub-Redline cliff overheats',
      ).toBe(true);

      // (b) tidereel + #22 + #43 pain-shackle (maxHeat=100): at heat=70.15 (0.7015), 1-tick lag cools below 0.70
      // -> 69.92 + 11.2 + 9 = 90.12 >= 90.0 overheat!
      const trCtrl = liveBot.createControllerState();
      trCtrl.lastSeenTick = 199;
      trCtrl.lastShotTick = 120;
      trCtrl.lastShotTier = 1;
      trCtrl.lastShotsFired = 4;
      trCtrl.detectedShotCount = 4;
      trCtrl.lastObservedTier = 1;
      trCtrl.lastHeatRatio = 0.7015;
      const trDec = liveBot.decideThrottleAction(
        'tactical',
        'tidereel',
        {
          tick: 200,
          tide: 10,
          hitstopMs: 0,
          hp: 134,
          maxHp: 134,
          hasEngageable: true,
          ticksPerFrame: 1,
          ashers: parkedHexer,
          turret: {
            heat: 70.15,
            maxHeat: 100,
            overheated: false,
            throttleTier: 1,
            inRedlineZone: true,
            shotsFired: 4,
          },
        },
        trCtrl,
        ['chassis-redline-governor', 'ballistics-pain-shackle'],
      );
      expect(
        trDec.holdFire,
        'tidereel+#22+#43 at heatRatio=0.7015 must holdFire before 0.88x->1.00x sub-Redline cliff overheats',
      ).toBe(true);

      // (c) Real stepSim tpf=2 trial on ashlance + #22 + 2x cooling-fins facing a live parked scorch-hexer: 0 overheats & healthy Redline
      const adapted = turretDefToCreateSimOptions(TURRET_BY_ID['ashlance']);
      const fullPool = [...ALL_UPGRADE_CARDS, ...BATCH3A_EXPANSION_CARDS, ...BATCH3B_EXPANSION_CARDS];
      const sim = createSimState(20261210, {
        ...adapted,
        enableUpgrades: false,
        maxHp: adapted.maxHp * 20,
        upgradeCards: fullPool,
      });
      sim.tide = 10;
      expect(applyUpgradeCard(sim, 'chassis-redline-governor', fullPool)).toBe(true);
      expect(applyFieldTuning(sim, 'tuning-cooling-fins')).toBe(true);
      expect(applyFieldTuning(sim, 'tuning-cooling-fins')).toBe(true);
      const hexer = spawnAsherFromSpec(sim, makeDataAsherSpec('scorch-hexer', 10), TURRET_X, [], 415);
      hexer.hp = 60_000;
      hexer.maxHp = 60_000;
      hexer.speed = 0;
      hexer.vy = 0;
      hexer.kbResist = 1;
      sim.turret.heat = 72.95;
      sim.turret.throttleTier = 1;
      sim.turret.fireCooldown = 1 / 60;
      const trialCtrl = liveBot.createControllerState();
      let overheats = 0;
      let redlineTicks = 0;
      let prevOverheated = false;
      let pendingAction: 'up' | 'down' | 'none' = 'none';
      let pendingHoldFire = false;
      for (let frame = 0; frame < 360; frame += 1) {
        for (let sub = 0; sub < 2; sub += 1) {
          if (hexer.hp < 20_000) hexer.hp = 60_000;
          hexer.x = TURRET_X;
          hexer.y = 415;
          const nt = (
            sub === 0 && pendingAction === 'up'
              ? Math.min(3, sim.turret.throttleTier + 1)
              : sub === 0 && pendingAction === 'down'
                ? Math.max(0, sim.turret.throttleTier - 1)
                : sim.turret.throttleTier
          ) as 0 | 1 | 2 | 3;
          stepSim(sim, {
            aimX: TURRET_X,
            aimY: 415,
            holdFire: !pendingHoldFire,
            throttleTier: nt,
          });
          if (sim.turret.overheated && !prevOverheated) overheats += 1;
          prevOverheated = sim.turret.overheated;
          if (sim.turret.inRedlineZone) redlineTicks += 1;
        }
        const snap: TelemetryAsherSnapshot[] = sim.ashers
          .filter((a) => a.hp > 0)
          .map((a) =>
            makeAsher({
              id: a.id,
              kind: a.kind,
              name: a.name,
              isBoss: a.isBoss,
              simX: a.x,
              simY: a.y,
              hp: a.hp,
              maxHp: a.maxHp,
              shield: a.shield,
              radius: a.radius,
            }),
          );
        const dec = liveBot.decideThrottleAction(
          'tactical',
          'ashlance',
          {
            tick: sim.tick,
            tide: sim.tide,
            hitstopMs: 0,
            hp: sim.hp,
            maxHp: sim.maxHp,
            hasEngageable: true,
            ticksPerFrame: 2,
            ashers: snap,
            turret: {
              heat: sim.turret.heat,
              maxHeat: sim.turret.spec.maxHeat,
              overheated: sim.turret.overheated,
              throttleTier: sim.turret.throttleTier,
              inRedlineZone: sim.turret.inRedlineZone,
              shotsFired: sim.turret.shotsFired,
            },
          },
          trialCtrl,
          ['chassis-redline-governor', 'tuning-cooling-fins', 'tuning-cooling-fins'],
        );
        pendingAction = dec.action;
        pendingHoldFire = dec.holdFire;
      }
      expect(overheats, 'ashlance+#22+2x cooling-fins tpf=2 live hexer trial must have 0 overheats').toBe(0);
      expect(redlineTicks / 720, 'ashlance+#22+2x cooling-fins must sustain healthy Redline uptime').toBeGreaterThanOrEqual(0.6);
    });
  });

  describe('46. R57 Track A Hitstop RMB Hygiene & Dwell Continuity (R57-1)', () => {
    it('[R57-1] isolates hitstop RMB from aimHoldFire pollution, bypasses on wall breach (>=740), initializes/clears dwell across hitstop transitions, and keeps #26 comment parity', () => {
      const liveBot = createBotPolicyRuntime(readLiveBotCardConstants());
      const midRoadTarget = [makeAsher({ id: 7001, kind: 'ash-dragger', simX: TURRET_X, simY: 450 })];
      const wallBreachTarget = [makeAsher({ id: 7002, kind: 'ash-dragger', simX: TURRET_X, simY: 750 })];
      const interruptBoss = [
        makeAsher({
          id: 7003,
          kind: 'tidebringer-ironspine',
          name: '执潮者 · 铁脊',
          isBoss: true,
          formIndex: 1,
          simX: TURRET_X,
          simY: 480,
          hp: 3000,
          maxHp: 3000,
          telegraphKind: 'lunge_surge',
        }),
      ];

      // (a) Aim-only holdFire (e.g., empty road / out-of-range mawbore) pollutes controller.lastHoldFire,
      //     but MUST NOT leak into hitstop throttle holdFire when controller.lastThrottleHoldFire === false.
      const aimOnlyCtrl = liveBot.createControllerState();
      const decAimOnly = liveBot.decideThrottleAction(
        'tactical',
        'mawbore',
        {
          tick: 100,
          tide: 6,
          hitstopMs: 0,
          hp: 138,
          maxHp: 138,
          hasEngageable: false,
          aimHoldFire: true,
          ashers: [],
          turret: { heat: 30, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: false },
        },
        aimOnlyCtrl,
        [],
      );
      expect(decAimOnly.holdFire).toBe(false);
      expect(aimOnlyCtrl.lastThrottleHoldFire).toBe(false);
      expect(aimOnlyCtrl.lastHoldFire).toBe(true);

      const decHitstopAfterAim = liveBot.decideThrottleAction(
        'tactical',
        'mawbore',
        {
          tick: 101,
          tide: 6,
          hitstopMs: 32,
          hp: 138,
          maxHp: 138,
          hasEngageable: true,
          aimHoldFire: false,
          ashers: midRoadTarget,
          turret: { heat: 30, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: false },
        },
        aimOnlyCtrl,
        [],
      );
      expect(decHitstopAfterAim.action).toBe('none');
      expect(
        decHitstopAfterAim.holdFire,
        '[R57-1] aimHoldFire-only lastHoldFire must NOT leak into hitstop throttle holdFire',
      ).toBe(false);
      expect(aimOnlyCtrl.lastThrottleHoldFire).toBe(false);

      // (b1) Active throttle holdFire is bypassed & dwell cleared during hitstop when maxAsherSimY >= 740 (started < 740)
      const breachCtrl1 = liveBot.createControllerState();
      breachCtrl1.lastThrottleHoldFire = true;
      breachCtrl1.lastHoldFire = true;
      breachCtrl1.holdFireStartTick = 200;
      breachCtrl1.holdFireStartHeatRatio = 0.72;
      breachCtrl1.holdFireStartMaxAsherSimY = 500;
      const decBreach1 = liveBot.decideThrottleAction(
        'tactical',
        'ridgebreaker',
        {
          tick: 201,
          tide: 8,
          hitstopMs: 24,
          hp: 100,
          maxHp: 100,
          hasEngageable: true,
          ashers: wallBreachTarget,
          turret: { heat: 70, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: true },
        },
        breachCtrl1,
        [],
      );
      expect(decBreach1.action).toBe('none');
      expect(
        decBreach1.holdFire,
        '[R57-1] wall breach (simY >= 740) during hitstop must release prior throttle holdFire',
      ).toBe(false);
      expect(breachCtrl1.lastThrottleHoldFire).toBe(false);
      expect(breachCtrl1.holdFireStartTick).toBe(-1000);

      // (b2) Even when holdFireStartMaxAsherSimY was ALREADY >= 740 and heldTicks < 4, hitstop wall-breach release
      //      MUST NOT be pulled back to holdFire=true by dwell, and dwell MUST be cleared for unfreeze!
      const breachCtrl2 = liveBot.createControllerState();
      breachCtrl2.lastThrottleHoldFire = true;
      breachCtrl2.lastHoldFire = true;
      breachCtrl2.holdFireStartTick = 220;
      breachCtrl2.holdFireStartHeatRatio = 0.72;
      breachCtrl2.holdFireStartMaxAsherSimY = 750;
      const decBreach2 = liveBot.decideThrottleAction(
        'tactical',
        'ridgebreaker',
        {
          tick: 221,
          tide: 8,
          hitstopMs: 24,
          hp: 100,
          maxHp: 100,
          hasEngageable: true,
          ashers: wallBreachTarget,
          turret: { heat: 70, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: true },
        },
        breachCtrl2,
        [],
      );
      expect(
        decBreach2.holdFire,
        '[R57-1] hitstop wall-breach release must not be pulled back to true by dwell even when holdFireStartMaxAsherSimY >= 740',
      ).toBe(false);
      expect(breachCtrl2.lastThrottleHoldFire).toBe(false);
      expect(breachCtrl2.holdFireStartTick).toBe(-1000);

      const decBreachUnfreeze = liveBot.decideThrottleAction(
        'tactical',
        'ridgebreaker',
        {
          tick: 222,
          tide: 8,
          hitstopMs: 0,
          hp: 100,
          maxHp: 100,
          hasEngageable: true,
          ashers: wallBreachTarget,
          turret: { heat: 68, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: false },
        },
        breachCtrl2,
        [],
      );
      expect(decBreachUnfreeze.holdFire).toBe(false);

      // (c) Newly engaged RMB during hitstop (!lastThrottleHoldFire && hitstopHoldFire) initializes dwell state
      //     so unfreezing 1 tick later does NOT drop back to holdFire=false (eliminates 1-frame 16.7ms RMB micro-flicker)
      const newHitstopCtrl = liveBot.createControllerState();
      const decNewHitstop = liveBot.decideThrottleAction(
        'tactical',
        'ashlance',
        {
          tick: 300,
          tide: 10,
          hitstopMs: 32,
          hp: 124,
          maxHp: 124,
          hasEngageable: true,
          ashers: midRoadTarget,
          turret: { heat: 92, maxHeat: 100, overheated: false, throttleTier: 0, inRedlineZone: false },
        },
        newHitstopCtrl,
        [],
      );
      expect(decNewHitstop.action).toBe('none');
      expect(decNewHitstop.holdFire).toBe(true);
      expect(
        newHitstopCtrl.lastThrottleHoldFire,
        '[R57-1] newly engaged hitstop RMB must set lastThrottleHoldFire=true',
      ).toBe(true);
      expect(newHitstopCtrl.holdFireStartTick).toBe(300);
      expect(newHitstopCtrl.holdFireStartHeatRatio).toBeCloseTo(0.92, 6);
      expect(newHitstopCtrl.holdFireStartMaxAsherSimY).toBe(450);

      // Second consecutive hitstop frame (unchanged active RMB): preserves original start tick/heat/maxY
      const decHitstopContinue = liveBot.decideThrottleAction(
        'tactical',
        'ashlance',
        {
          tick: 300,
          tide: 10,
          hitstopMs: 16,
          hp: 124,
          maxHp: 124,
          hasEngageable: true,
          ashers: [makeAsher({ id: 7001, kind: 'ash-dragger', simX: TURRET_X, simY: 480 })],
          turret: { heat: 90, maxHeat: 100, overheated: false, throttleTier: 0, inRedlineZone: false },
        },
        newHitstopCtrl,
        [],
      );
      expect(decHitstopContinue.holdFire).toBe(true);
      expect(newHitstopCtrl.holdFireStartTick).toBe(300);
      expect(newHitstopCtrl.holdFireStartHeatRatio).toBeCloseTo(0.92, 6);
      expect(newHitstopCtrl.holdFireStartMaxAsherSimY).toBe(450);

      // Unfreeze next tick (tick=301, heldTicks=1 < 4, heat=84 > safeResumeHeat & < t0UpperBound-nextShot0):
      // dwell holds RMB instead of 1-frame flicker
      const decUnfreezeDwell = liveBot.decideThrottleAction(
        'tactical',
        'ashlance',
        {
          tick: 301,
          tide: 10,
          hitstopMs: 0,
          hp: 124,
          maxHp: 124,
          hasEngageable: true,
          ashers: midRoadTarget,
          turret: { heat: 84, maxHeat: 100, overheated: false, throttleTier: 0, inRedlineZone: true },
        },
        newHitstopCtrl,
        [],
      );
      expect(
        decUnfreezeDwell.holdFire,
        '[R57-1] unfreeze frame 1 tick after hitstop-initiated RMB must honor 4-tick dwell (no 16.7ms micro-flicker)',
      ).toBe(true);

      // (d) Pre-existing RMB released during hitstop by Boss interrupt telegraph or overheat clears dwell so unfreeze does NOT re-lock
      const bossClearCtrl = liveBot.createControllerState();
      bossClearCtrl.lastThrottleHoldFire = true;
      bossClearCtrl.lastHoldFire = true;
      bossClearCtrl.holdFireStartTick = 400;
      bossClearCtrl.holdFireStartHeatRatio = 0.75;
      bossClearCtrl.holdFireStartMaxAsherSimY = 450;
      const decBossRelease = liveBot.decideThrottleAction(
        'tactical',
        'ridgebreaker',
        {
          tick: 401,
          tide: 10,
          hitstopMs: 24,
          hp: 100,
          maxHp: 100,
          hasEngageable: true,
          ashers: interruptBoss,
          turret: { heat: 72, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: true },
        },
        bossClearCtrl,
        [],
      );
      expect(decBossRelease.holdFire).toBe(false);
      expect(bossClearCtrl.lastThrottleHoldFire).toBe(false);
      expect(bossClearCtrl.holdFireStartTick).toBe(-1000);

      // Next unfreeze frame after telegraph clears: stale dwell timer must NOT re-lock holdFire=true!
      const decBossUnfreeze = liveBot.decideThrottleAction(
        'tactical',
        'ridgebreaker',
        {
          tick: 402,
          tide: 10,
          hitstopMs: 0,
          hp: 100,
          maxHp: 100,
          hasEngageable: true,
          ashers: midRoadTarget,
          turret: { heat: 72, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: true },
        },
        bossClearCtrl,
        [],
      );
      expect(
        decBossUnfreeze.holdFire,
        '[R57-1] unfreeze after Boss-interrupt hitstop release must not be re-locked by cleared dwell state',
      ).toBe(false);

      const ohClearCtrl = liveBot.createControllerState();
      ohClearCtrl.lastThrottleHoldFire = true;
      ohClearCtrl.lastHoldFire = true;
      ohClearCtrl.holdFireStartTick = 500;
      ohClearCtrl.holdFireStartHeatRatio = 0.85;
      ohClearCtrl.holdFireStartMaxAsherSimY = 450;
      const decOhRelease = liveBot.decideThrottleAction(
        'tactical',
        'ridgebreaker',
        {
          tick: 501,
          tide: 10,
          hitstopMs: 24,
          hp: 100,
          maxHp: 100,
          hasEngageable: true,
          ashers: midRoadTarget,
          turret: { heat: 85, maxHeat: 100, overheated: true, throttleTier: 0, inRedlineZone: false },
        },
        ohClearCtrl,
        [],
      );
      expect(decOhRelease.holdFire).toBe(false);
      expect(ohClearCtrl.lastThrottleHoldFire).toBe(false);
      expect(ohClearCtrl.holdFireStartTick).toBe(-1000);

      // (e) Comment parity check on bot-policy.ts:1452 + zero-closure blank-VM isolation check
      const botPolicySrc = readFileSync(resolve(process.cwd(), 'tools/playtest/bot-policy.ts'), 'utf8');
      expect(botPolicySrc).toContain('computeCombinedCardFireRateMultExpansion');
      expect(botPolicySrc).not.toContain('computeSurvivalAndCryoFireRateMultExpansion');
      const vmFactory = new Script(`(${createBotPolicyRuntime.toString()})`).runInContext(
        createContext({}),
      ) as typeof createBotPolicyRuntime;
      const vmBot = vmFactory(readLiveBotCardConstants());
      const vmCtrl = vmBot.createControllerState();
      vmCtrl.lastHoldFire = true; // aim-only pollution
      expect(
        vmBot.decideThrottleAction(
          'tactical',
          'mawbore',
          {
            tick: 101,
            tide: 6,
            hitstopMs: 32,
            hp: 138,
            maxHp: 138,
            hasEngageable: true,
            aimHoldFire: false,
            ashers: midRoadTarget,
            turret: { heat: 30, maxHeat: 100, overheated: false, throttleTier: 1, inRedlineZone: false },
          },
          vmCtrl,
          [],
        ).holdFire,
      ).toBe(false);
    });
  });
});
