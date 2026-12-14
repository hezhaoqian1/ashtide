import type { TurretId } from '../../src/data/types.ts';

export type PlaytestMode = 'normal' | 'stress';

export type BotPolicyName = 'tactical' | 'dumb';

export type ChromeFramePace = 'fast' | 'uncapped' | 'vsync';

export type RendererType = 'webgl2' | 'webgl' | 'canvas2d' | 'unknown';

export type PhaserBuildMode = 'slim' | 'full';

export type PlaytestSimPhase =
  | 'combat'
  | 'intermission'
  | 'upgrade'
  | 'boss_intro'
  | 'victory'
  | 'defeat';

export type PlaytestDraftKind = 'rule_card' | 'field_tuning';

export type PlaytestOutcome = 'victory' | 'defeat' | 'timeout' | 'stress_complete';

export interface PlaytestRunOptions {
  readonly turret: TurretId;
  readonly seed: number;
  readonly mode: PlaytestMode;
  readonly policy: BotPolicyName;
  readonly noHitstop: boolean;
  readonly unlockAllCards?: boolean;
  readonly startTide?: number | null;
  readonly maxFrames: number;
  readonly warmupFrames: number;
  readonly ticksPerFrame: number;
  readonly pace: ChromeFramePace;
  readonly viewportWidth: number;
  readonly viewportHeight: number;
  readonly dpr: number;
  readonly mobile: boolean;
  readonly screenshotDir?: string;
  readonly port: number;
  readonly chromePath?: string;
  readonly tmpRoot: string;
  readonly runLabel?: string;
  readonly timeoutMs?: number;
}

export interface TelemetryAsherSnapshot {
  readonly id: number;
  readonly kind: string;
  readonly name: string;
  readonly isBoss: boolean;
  readonly formIndex: number;
  readonly x: number;
  readonly y: number;
  readonly simX: number;
  readonly simY: number;
  readonly radius: number;
  readonly hp: number;
  readonly maxHp: number;
  readonly shield: number;
  readonly telegraphKind: string | null;
  readonly telegraphTicksLeft?: number;
  readonly eliteAffix?: string | null;
  readonly snareTicksLeft?: number;
  readonly flashing: boolean;
  readonly invulnerable?: boolean;
  readonly summonerBossId?: number | null;
  readonly shieldTetherActive?: boolean;
  readonly effectiveHardness?: number;
  readonly hasNegativeStatus?: boolean;
  readonly isVolatileAshfall?: boolean;
}

export interface TelemetryUpgradeChoice {
  readonly id: string;
  readonly name: string;
  readonly kind?: PlaytestDraftKind;
}

export interface TelemetrySnapshot {
  readonly tick: number;
  readonly tide: number;
  readonly phase: PlaytestSimPhase;
  readonly activeDraftKind: PlaytestDraftKind | null;
  readonly kills: number;
  readonly hitstopMs: number;
  readonly renderAlpha: number;
  readonly audioMuted: boolean;
  readonly viewport: {
    readonly backingWidth: number;
    readonly backingHeight: number;
    readonly zoomX: number;
    readonly zoomY: number;
    readonly textResolution: number;
  };
  readonly ashers: readonly TelemetryAsherSnapshot[];
  readonly projectilesCount: number;
  readonly stressTargetCount?: number;
  readonly damageNumbers: readonly unknown[];
  readonly pendingDamageNumbers: number;
  readonly damageOverlaps: number;
  readonly horde: {
    readonly activeCount: number;
    readonly reserveCount: number;
    readonly horizonPressure: number;
    readonly swarmLodCount: number;
    readonly eliteCount: number;
    readonly lastKillClusterTier: string | null;
    readonly lastKillClusterCount: number;
    readonly lastAggregatedHits: number;
    readonly lastAggregatedSpawns: number;
  };
  readonly boss: {
    readonly warningActive: boolean;
    readonly barVisible: boolean;
    readonly displayName: string;
    readonly formIndex: number;
    readonly formLabel: string;
    readonly hpRatio: number;
    readonly visualRadius: number;
    readonly fullyInFrame: boolean;
    readonly scrapCount: number;
    readonly deathFxActive: boolean;
  };
  readonly turret: {
    readonly id?: string;
    readonly shotsFired?: number;
    readonly heat: number;
    readonly maxHeat: number;
    readonly overheated: boolean;
    readonly throttleTier: number;
    readonly throttleLabel: string;
    readonly inRedlineZone: boolean;
    readonly redlineDamageBonus: number;
    readonly ventBarrierHp?: number;
  };
  readonly meta: {
    readonly ash: number;
    readonly totalAshEarned: number;
    readonly selectedTurretId: string;
    readonly unlockedTurretCount: number;
    readonly unlockedCardCount: number;
    readonly loadStatus: string;
    readonly armoryOpen: boolean;
    readonly lastRunAshEarned: number;
    readonly settlementOpen: boolean;
    readonly settlementRollMs: number;
    readonly settlementRollComplete: boolean;
  };
  readonly seed?: number;
  readonly hp?: number;
  readonly maxHp?: number;
  readonly devStartTide?: number | null;
  readonly appliedUpgrades?: readonly string[];
  readonly upgradeChoices?: readonly TelemetryUpgradeChoice[];
  readonly climaxOutroAct?: 'idle' | 'detonation' | 'tide_recede' | 'settlement';
  readonly climaxOutroHoldingSettlement?: boolean;
}

export interface UpgradePickRecord {
  readonly frame: number;
  readonly tick: number;
  readonly tide: number;
  readonly slotIndex: number;
  readonly draftKind: PlaytestDraftKind | null;
  readonly cardId: string | null;
  readonly cardName: string | null;
}

export interface PercentileStats {
  readonly count: number;
  readonly min: number;
  readonly avg: number;
  readonly p50: number;
  readonly p95: number;
  readonly p99: number;
  readonly max: number;
}

export interface LongTaskEntry {
  readonly startMs: number;
  readonly durationMs: number;
  readonly frame: number;
  readonly tide: number;
  readonly phase: string;
}

export interface CdpHeapTimelineSample {
  readonly frame: number;
  readonly tide: number;
  readonly usedMb: number;
}

export interface PerfMemoryHeapSample {
  readonly frame: number;
  readonly usedMb: number;
}

export type HeapSummarySource = 'performance_memory' | 'cdp_timeline' | 'none';

export interface HeapSummary {
  readonly startMb: number | null;
  readonly peakMb: number | null;
  readonly endMb: number | null;
  readonly slopeMbPer1kFrames: number | null;
}

export interface TidePerfSlice {
  readonly combatFrames: number;
  readonly frameWorkMs: PercentileStats;
  readonly simActiveCombatFrames: number;
  readonly simActiveFrameWorkMs: PercentileStats;
  readonly peakConcurrent: number;
}

export interface TideTimelineEntry {
  readonly tide: number;
  readonly startTick: number;
  readonly endTick: number;
  readonly hpStart: number | null;
  readonly hpEnd: number | null;
  readonly hpLost: number;
  readonly killsInTide: number;
  readonly overheatsInTide: number;
  readonly peakConcurrent: number;
  readonly combatFrames: number;
  readonly redlineFrames: number;
  readonly overheatedFrames: number;
  readonly throttleTierFrames: readonly [number, number, number, number];
}

export interface BossEncounterRecord {
  readonly tide: number;
  readonly displayName: string;
  readonly firstSeenTick: number;
  readonly defeatedTick: number | null;
  readonly defeated: boolean;
  readonly minHpRatio: number;
  readonly maxFormSeen: number;
}

export interface NearDefenseLineAsher {
  readonly kind: string;
  readonly simX: number;
  readonly simY: number;
  readonly hp: number;
  readonly shield: number;
}

export interface PlaytestDeathContext {
  readonly tick: number;
  readonly tide: number;
  readonly turretOverheated: boolean;
  readonly turretHeatRatio: number;
  readonly throttleTier: number;
  readonly activeAsherCount: number;
  readonly reserveCount: number;
  readonly activeByKind: Readonly<Record<string, number>>;
  readonly nearDefenseLineTop5: readonly NearDefenseLineAsher[];
  readonly bossAlive: boolean;
  readonly bossDisplayName: string | null;
  readonly bossFormIndex: number;
  readonly bossHpRatio: number | null;
}

export interface PlaytestEnvironmentInfo {
  readonly gitCommit: string | null;
  readonly gitDirty: boolean | null;
  readonly gameTreeHash: string | null;
  readonly gameDirty: boolean | null;
  readonly qaHarnessTreeHash: string | null;
  readonly qaHarnessDirty: boolean | null;
  readonly phaserMode: PhaserBuildMode;
  readonly phaserSlimHash?: string | null;
  readonly viteReusePath?: 'spawned' | 'preexisting' | 'live-poll' | 'early-exit';
  readonly unlockAllCards: boolean;
  readonly startTide: number | null;
  readonly screenshotsEnabled: boolean;
  readonly pace: ChromeFramePace;
  readonly policy: BotPolicyName;
  readonly policyVersion: string;
  readonly chromeFlags: readonly string[];
  readonly chromeVersion: string | null;
  readonly rendererType: RendererType;
  readonly webglVendor: string | null;
  readonly webglRenderer: string | null;
  readonly viewport: {
    readonly width: number;
    readonly height: number;
    readonly dpr: number;
    readonly mobile?: boolean;
    readonly backingWidth: number | null;
    readonly backingHeight: number | null;
    readonly textResolution: number | null;
  };
  readonly crossOriginIsolated: boolean;
  readonly timerResolutionMs: number;
  readonly reducedMotion?: boolean;
  readonly mobileUserAgent?: string | null;
  readonly nodeVersion: string;
  readonly platform: string;
}

export interface PlaytestConsoleError {
  readonly source: 'exception' | 'console' | 'log';
  readonly text: string;
  readonly url?: string;
  readonly lineNumber?: number;
  readonly columnNumber?: number;
  readonly stack?: string;
}

export interface PlaytestGameplayMetrics {
  readonly outcome: PlaytestOutcome;
  readonly turretId: TurretId;
  readonly simTurretId: string | null;
  readonly stressTargetCount?: number | null;
  readonly policy: BotPolicyName;
  readonly requestedSeed: number;
  readonly seed: number | null;
  readonly requestedStartTide: number | null;
  readonly startTide: number | null;
  readonly finalTide: number;
  readonly finalTick: number;
  readonly renderedFrames: number;
  readonly warmupFrames: number;
  readonly measuredFrames: number;
  readonly kills: number;
  readonly finalHp: number | null;
  readonly maxHp: number | null;
  readonly lastRunAshEarned: number | null;
  readonly overheatCount: number;
  readonly throttleDownCount: number;
  readonly throttleUpCount: number;
  readonly observedThrottleChanges: number;
  readonly combatFrames: number;
  readonly redlineFrames: number;
  readonly redlineFrameRatio: number;
  readonly overheatedFrames: number;
  readonly overheatedFrameRatio: number;
  readonly throttleTierFrames: readonly [number, number, number, number];
  readonly upgradesPickedCount: number;
  readonly upgradesPicked: readonly UpgradePickRecord[];
  readonly appliedUpgrades: readonly string[];
  readonly preAppliedUpgrades: readonly string[];
  readonly seenAshlingKinds: Readonly<Record<string, number>>;
  readonly offeredCardIds: Readonly<Record<string, number>>;
  readonly unrecognizedAshlingKinds: readonly string[];
  readonly unrecognizedOfferedCardIds: readonly string[];
  readonly peakConcurrentByTide: Readonly<Record<string, number>>;
  readonly tideTimeline: readonly TideTimelineEntry[];
  readonly bossEncountered: boolean;
  readonly bossDisplayName: string | null;
  readonly bossEncounters: readonly BossEncounterRecord[];
  readonly deathContext: PlaytestDeathContext | null;
  readonly damageOverlapsPeak: number;
  readonly consoleErrorCount: number;
  readonly metaLoadStatus: string | null;
  readonly selectedTurretConfirmed: string | null;
  readonly unlockedCardCount: number | null;
}

export interface PlaytestPerfMetrics {
  readonly wallDurationMs: number;
  readonly combatWallDurationMs: number;
  readonly screenshotPauseMs: number;
  readonly warmupFrames: number;
  readonly measuredFrames: number;
  readonly hitstopFrozenFrames: number;
  readonly hitstopFrozenFrameRatio: number;
  readonly effectiveFps: number;
  readonly combatEffectiveFps: number;
  readonly rafDtMs: PercentileStats;
  readonly frameWorkMs: PercentileStats;
  readonly combatRafDtMs: PercentileStats;
  readonly combatFrameWorkMs: PercentileStats;
  readonly simActiveCombatFrameWorkMs: PercentileStats;
  readonly perfByTide: Readonly<Record<string, TidePerfSlice>>;
  readonly longTaskCount: number;
  readonly maxLongTaskMs: number;
  readonly bootLongTaskCount: number;
  readonly bootMaxLongTaskMs: number;
  readonly combatLongTaskCount: number;
  readonly combatMaxLongTaskMs: number;
  readonly combatLongTasks: readonly LongTaskEntry[];
  readonly heapSamplesMb: readonly number[];
  readonly heapTimeline: readonly PerfMemoryHeapSample[];
  readonly heapPeakMb: number | null;
  readonly cdpJsHeapUsedMb: number | null;
  readonly cdpJsHeapTotalMb: number | null;
  readonly cdpPostGcStartMb: number | null;
  readonly cdpPostGcStartFrame: number | null;
  readonly cdpPostGcSteadyStartMb?: number | null;
  readonly cdpPostGcSteadyStartFrame?: number | null;
  readonly cdpPostGcEndMb: number | null;
  readonly cdpPostGcEndFrame: number | null;
  readonly cdpRetainedDeltaMb: number | null;
  readonly cdpLazyHydrationDeltaMb?: number | null;
  readonly cdpSteadyRetainedDeltaMb?: number | null;
  readonly cdpHeapTimeline: readonly CdpHeapTimelineSample[];
  readonly heapSummarySource: HeapSummarySource;
  readonly heapSummary: HeapSummary;
  readonly cdpHeapSummary: HeapSummary;
}

export interface PlaytestScreenshotRecord {
  readonly key: string;
  readonly path: string;
  readonly frame: number;
  readonly tick: number;
  readonly tide: number;
  readonly phase: string;
  readonly bytes: number;
}

export type DifficultyGateAlarmCode =
  | 'dumb_no_damage_past_t10'
  | 'dumb_zero_damage_t1_t9'
  | 'dumb_low_pressure_t1_t9'
  | 'dumb_low_pressure_t1_t10'
  | 'dumb_cleared_t15'
  | 'dumb_cleared_t20'
  | 'tactical_died_before_t8';

export interface DifficultyGateAlarm {
  readonly code: DifficultyGateAlarmCode;
  readonly notify: '@tide-sys';
  readonly message: string;
}

export interface DifficultyGateEvaluation {
  readonly evaluated: boolean;
  readonly passed: boolean;
  readonly alarms: readonly DifficultyGateAlarm[];
  readonly hpLostThroughTide9: number | null;
  readonly hpLostThroughTide10: number | null;
  readonly hpByTide: Readonly<Record<string, number | null>>;
}

export type PolicyPairGateAlarmCode =
  | 'pair_provenance_mismatch'
  | 'tactical_underperformed_dumb'
  | 'bot_tier0_starvation'
  | 'bot_tactical_overheated';

export interface PolicyPairGateAlarm {
  readonly code: PolicyPairGateAlarmCode;
  readonly notify: '@tide-qa';
  readonly message: string;
}

export interface PolicyPairGateEvaluation {
  readonly passed: boolean;
  readonly alarms: readonly PolicyPairGateAlarm[];
  readonly tacticalTier0Ratio: number;
}

export interface PlaytestRunReport {
  readonly schemaVersion: 1;
  readonly timestampIso: string;
  readonly url: string;
  readonly mode: PlaytestMode;
  readonly policy: BotPolicyName;
  readonly noHitstop: boolean;
  readonly ticksPerFrame: number;
  readonly environment: PlaytestEnvironmentInfo;
  readonly gameplay: PlaytestGameplayMetrics;
  readonly difficultyGate: DifficultyGateEvaluation;
  readonly performance: PlaytestPerfMetrics;
  readonly screenshots: readonly PlaytestScreenshotRecord[];
  readonly consoleErrors: readonly PlaytestConsoleError[];
}

export interface DeterminismMismatch {
  readonly field: string;
  readonly run1: unknown;
  readonly run2: unknown;
}

export interface DeterminismVerificationReport {
  readonly schemaVersion: 1;
  readonly timestampIso: string;
  readonly verified: boolean;
  readonly turret: TurretId;
  readonly seed: number;
  readonly mode: PlaytestMode;
  readonly mismatches: readonly DeterminismMismatch[];
  readonly run1: PlaytestRunReport;
  readonly run2: PlaytestRunReport;
}

export interface HarnessResultPayload {
  readonly finished: boolean;
  readonly outcome: PlaytestOutcome;
  readonly renderedFrames: number;
  readonly warmupFrames: number;
  readonly measuredFrames: number;
  readonly simTurretId?: string | null;
  readonly stressTargetCount?: number | null;
  readonly reportedSeed: number | null;
  readonly reportedStartTide: number | null;
  readonly finalTide: number;
  readonly finalTick: number;
  readonly kills: number;
  readonly finalHp: number | null;
  readonly maxHp: number | null;
  readonly lastRunAshEarned: number | null;
  readonly overheatCount: number;
  readonly throttleDownCount: number;
  readonly throttleUpCount: number;
  readonly observedThrottleChanges: number;
  readonly combatFrames: number;
  readonly redlineFrames: number;
  readonly overheatedFrames: number;
  readonly throttleTierFrames: readonly [number, number, number, number];
  readonly upgradesPicked: readonly UpgradePickRecord[];
  readonly appliedUpgrades: readonly string[];
  readonly preAppliedUpgrades: readonly string[];
  readonly seenAshlingKinds: Readonly<Record<string, number>>;
  readonly offeredCardIds: Readonly<Record<string, number>>;
  readonly unrecognizedAshlingKinds: readonly string[];
  readonly unrecognizedOfferedCardIds: readonly string[];
  readonly peakConcurrentByTide: Readonly<Record<string, number>>;
  readonly tideTimeline: readonly TideTimelineEntry[];
  readonly bossEncountered: boolean;
  readonly bossDisplayName: string | null;
  readonly bossEncounters: readonly BossEncounterRecord[];
  readonly deathContext: PlaytestDeathContext | null;
  readonly damageOverlapsPeak: number;
  readonly metaLoadStatus: string | null;
  readonly selectedTurretConfirmed: string | null;
  readonly unlockedCardCount: number | null;
  readonly rafDtMs: readonly number[];
  readonly frameWorkMs: readonly number[];
  readonly combatRafDtMs: readonly number[];
  readonly combatFrameWorkMs: readonly number[];
  readonly simActiveCombatFrameWorkMs: readonly number[];
  readonly combatFrameWorkByTide: Readonly<Record<string, readonly number[]>>;
  readonly simActiveCombatFrameWorkByTide: Readonly<Record<string, readonly number[]>>;
  readonly longTaskCount: number;
  readonly maxLongTaskMs: number;
  readonly bootLongTaskCount: number;
  readonly bootMaxLongTaskMs: number;
  readonly combatLongTaskCount: number;
  readonly combatMaxLongTaskMs: number;
  readonly combatLongTasks: readonly LongTaskEntry[];
  readonly heapSamplesMb: readonly number[];
  readonly heapTimeline: readonly PerfMemoryHeapSample[];
  readonly hitstopFrozenFrames: number;
  readonly wallDurationMs: number;
  readonly combatWallDurationMs: number;
  readonly screenshotPauseMs: number;
  readonly crossOriginIsolated: boolean;
  readonly timerResolutionMs: number;
  readonly rendererType: RendererType;
  readonly webglVendor: string | null;
  readonly webglRenderer: string | null;
  readonly viewportBackingWidth: number | null;
  readonly viewportBackingHeight: number | null;
  readonly textResolution: number | null;
}
