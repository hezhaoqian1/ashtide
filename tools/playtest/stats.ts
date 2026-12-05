import { createBotPolicyRuntime } from './bot-policy.ts';
import type {
  BossEncounterRecord,
  CdpHeapTimelineSample,
  DeterminismMismatch,
  DifficultyGateAlarm,
  DifficultyGateEvaluation,
  HeapSummary,
  NearDefenseLineAsher,
  PercentileStats,
  PlaytestDeathContext,
  PlaytestGameplayMetrics,
  PlaytestMode,
  PlaytestRunReport,
  PolicyPairGateAlarm,
  PolicyPairGateEvaluation,
  TideTimelineEntry,
  UpgradePickRecord,
} from './types.ts';

export function roundMetric(value: number, decimals = 3): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  const factor = 10 ** decimals;
  const rounded = Math.round(value * factor) / factor;
  return rounded === 0 ? 0 : rounded;
}

function pickPercentile(sorted: readonly number[], percentile: number): number {
  if (sorted.length === 0) {
    return 0;
  }
  const rank = (percentile / 100) * (sorted.length - 1);
  const lowIndex = Math.floor(rank);
  const highIndex = Math.ceil(rank);
  const low = sorted[lowIndex] ?? 0;
  const high = sorted[highIndex] ?? low;
  if (lowIndex === highIndex) {
    return low;
  }
  const weight = rank - lowIndex;
  return low + (high - low) * weight;
}

export function computePercentiles(samples: readonly number[]): PercentileStats {
  const finite: number[] = [];
  for (let i = 0; i < samples.length; i += 1) {
    const v = samples[i];
    if (v !== undefined && Number.isFinite(v)) {
      finite.push(v);
    }
  }
  if (finite.length === 0) {
    return {
      count: 0,
      min: 0,
      avg: 0,
      p50: 0,
      p95: 0,
      p99: 0,
      max: 0,
    };
  }
  finite.sort((a, b) => a - b);
  let sum = 0;
  for (let i = 0; i < finite.length; i += 1) {
    sum += finite[i] ?? 0;
  }
  return {
    count: finite.length,
    min: roundMetric(finite[0] ?? 0),
    avg: roundMetric(sum / finite.length),
    p50: roundMetric(pickPercentile(finite, 50)),
    p95: roundMetric(pickPercentile(finite, 95)),
    p99: roundMetric(pickPercentile(finite, 99)),
    max: roundMetric(finite[finite.length - 1] ?? 0),
  };
}

export interface MultiRunSpreadEvaluation {
  readonly count: number;
  readonly min: number;
  readonly median: number;
  readonly max: number;
  readonly spreadRatio: number;
  readonly highVarianceWarning: boolean;
}

export interface ComparableMultiRunSpreadResult {
  readonly comparable: boolean;
  readonly issues: readonly string[];
  readonly spread: MultiRunSpreadEvaluation;
}

/**
 * [R40-9 / R42-4] Evaluates intra-build multi-run dispersion (`(max - min) / median`) so
 * high-variance benchmark series (>15% by default) and corrupted non-positive / zero-median
 * samples are flagged instead of silently reported as 0% variance.
 */
export function evaluateMultiRunSpread(
  samples: readonly number[],
  warnThresholdRatio = 0.15,
): MultiRunSpreadEvaluation {
  const finite: number[] = [];
  for (let i = 0; i < samples.length; i += 1) {
    const v = samples[i];
    if (v !== undefined && Number.isFinite(v)) {
      finite.push(v);
    }
  }
  if (finite.length === 0) {
    return {
      count: 0,
      min: 0,
      median: 0,
      max: 0,
      spreadRatio: 0,
      highVarianceWarning: false,
    };
  }
  finite.sort((a, b) => a - b);
  const minRaw = finite[0] ?? 0;
  const maxRaw = finite[finite.length - 1] ?? 0;
  const medianRaw = pickPercentile(finite, 50);
  const hasNonPositive = minRaw <= 0;
  let spreadRatio: number;
  if (medianRaw > 0) {
    spreadRatio = roundMetric((maxRaw - minRaw) / medianRaw, 4);
  } else if (finite.length >= 2 && maxRaw > minRaw) {
    spreadRatio = Number.POSITIVE_INFINITY;
  } else {
    spreadRatio = 0;
  }
  const safeThreshold =
    Number.isFinite(warnThresholdRatio) && warnThresholdRatio >= 0 ? warnThresholdRatio : 0.15;
  return {
    count: finite.length,
    min: roundMetric(minRaw, 3),
    median: roundMetric(medianRaw, 3),
    max: roundMetric(maxRaw, 3),
    spreadRatio,
    highVarianceWarning:
      finite.length >= 2 && (hasNonPositive || !Number.isFinite(spreadRatio) || spreadRatio > safeThreshold),
  };
}

function hasValidChromeFlags(
  flags: readonly string[] | null | undefined,
): flags is readonly string[] {
  return (
    Array.isArray(flags) &&
    flags.length > 0 &&
    flags.every((flag) => typeof flag === 'string' && flag.trim().length > 0)
  );
}

function hasValidViewportBacking(
  viewport: PlaytestRunReport['environment']['viewport'] | null | undefined,
): boolean {
  if (viewport === null || viewport === undefined) {
    return false;
  }
  return (
    typeof viewport.width === 'number' &&
    Number.isFinite(viewport.width) &&
    viewport.width > 0 &&
    typeof viewport.height === 'number' &&
    Number.isFinite(viewport.height) &&
    viewport.height > 0 &&
    typeof viewport.dpr === 'number' &&
    Number.isFinite(viewport.dpr) &&
    viewport.dpr > 0 &&
    typeof viewport.backingWidth === 'number' &&
    Number.isFinite(viewport.backingWidth) &&
    viewport.backingWidth > 0 &&
    typeof viewport.backingHeight === 'number' &&
    Number.isFinite(viewport.backingHeight) &&
    viewport.backingHeight > 0 &&
    typeof viewport.textResolution === 'number' &&
    Number.isFinite(viewport.textResolution) &&
    viewport.textResolution > 0
  );
}

/**
 * Normalizes Chrome launch flags for cross-run comparability checks:
 * - Preserves all rendering, VSync, window, and pacing flags verbatim (via JSON array serialization to avoid whitespace ambiguity)
 * - Normalizes per-session ephemeral profile/debug-port args (`--user-data-dir`, `--remote-debugging-port`, single- or two-token forms)
 * - Returns an explicit `<missing>` sentinel when `flags` is not an array (so `undefined`/`null` never silently equals `[]`)
 */
function normalizeComparableChromeFlags(flags: readonly string[] | null | undefined): string {
  if (!Array.isArray(flags)) {
    return '<missing>';
  }
  const normalized: string[] = [];
  for (let i = 0; i < flags.length; i += 1) {
    const raw = flags[i];
    if (typeof raw !== 'string') {
      normalized.push(`<non-string:${typeof raw}>`);
      continue;
    }
    if (raw.startsWith('--user-data-dir=')) {
      normalized.push('--user-data-dir=<ephemeral>');
      continue;
    }
    if (raw === '--user-data-dir') {
      normalized.push('--user-data-dir=<ephemeral>');
      if (i + 1 < flags.length && typeof flags[i + 1] === 'string' && !flags[i + 1]!.startsWith('--')) {
        i += 1;
      }
      continue;
    }
    if (raw.startsWith('--remote-debugging-port=')) {
      normalized.push('--remote-debugging-port=<ephemeral>');
      continue;
    }
    if (raw === '--remote-debugging-port') {
      normalized.push('--remote-debugging-port=<ephemeral>');
      if (i + 1 < flags.length && typeof flags[i + 1] === 'string' && !flags[i + 1]!.startsWith('--')) {
        i += 1;
      }
      continue;
    }
    normalized.push(raw);
  }
  return JSON.stringify(normalized);
}

/**
 * [R42-4 / R43-4] Enforces strict cross-run comparability before summarizing multi-run benchmark spread.
 * Rejects mixed screenshotsEnabled/mode/noHitstop/seed/outcome/turret/tree-hash/viewport/chrome/platform/flags/warmup/measured
 * settings, timeout/non-ok meta loads, seed drift, dirty working trees, console errors, or corrupted zero-frame / non-positive timings.
 */
export function evaluateComparableMultiRunSpread(
  reports: readonly PlaytestRunReport[],
  warnThresholdRatio = 0.15,
): ComparableMultiRunSpreadResult {
  const issues: string[] = [];
  if (reports.length < 2) {
    issues.push(`at least 2 reports are required to evaluate multi-run spread (got ${reports.length})`);
  }

  for (let i = 0; i < reports.length; i += 1) {
    const r = reports[i]!;
    if (r.consoleErrors.length > 0) {
      issues.push(`run[${i}]: consoleErrors.length=${r.consoleErrors.length} (must be 0)`);
    }
    if (r.gameplay.consoleErrorCount !== 0) {
      issues.push(
        `run[${i}]: gameplay.consoleErrorCount=${String(r.gameplay.consoleErrorCount)} (must be 0)`,
      );
    }
    if (
      typeof r.gameplay.seed !== 'number' ||
      !Number.isFinite(r.gameplay.seed) ||
      r.gameplay.seed !== r.gameplay.requestedSeed
    ) {
      issues.push(
        `run[${i}]: gameplay.seed=${String(r.gameplay.seed)} (must equal requestedSeed=${String(r.gameplay.requestedSeed)})`,
      );
    }
    if (r.gameplay.outcome === 'timeout') {
      issues.push(`run[${i}]: gameplay.outcome=timeout (must not be timeout)`);
    }
    if (r.gameplay.metaLoadStatus !== 'ok') {
      issues.push(
        `run[${i}]: gameplay.metaLoadStatus=${String(r.gameplay.metaLoadStatus)} (must be ok)`,
      );
    }
    if (
      !Number.isFinite(r.performance.combatFrameWorkMs.count) ||
      r.performance.combatFrameWorkMs.count <= 0
    ) {
      issues.push(
        `run[${i}]: performance.combatFrameWorkMs.count=${String(r.performance.combatFrameWorkMs.count)} (must be finite > 0)`,
      );
    }
    if (
      !Number.isFinite(r.performance.combatFrameWorkMs.p50) ||
      r.performance.combatFrameWorkMs.p50 <= 0
    ) {
      issues.push(
        `run[${i}]: performance.combatFrameWorkMs.p50=${String(r.performance.combatFrameWorkMs.p50)} (must be finite > 0)`,
      );
    }
    if (r.environment.gameDirty !== false) {
      issues.push(`run[${i}]: environment.gameDirty=${String(r.environment.gameDirty)} (must be false)`);
    }
    if (r.environment.qaHarnessDirty !== false) {
      issues.push(
        `run[${i}]: environment.qaHarnessDirty=${String(r.environment.qaHarnessDirty)} (must be false)`,
      );
    }
    if (
      typeof r.environment.gameTreeHash !== 'string' ||
      r.environment.gameTreeHash.trim().length === 0
    ) {
      issues.push(`run[${i}]: environment.gameTreeHash is missing`);
    }
    if (
      typeof r.environment.qaHarnessTreeHash !== 'string' ||
      r.environment.qaHarnessTreeHash.trim().length === 0
    ) {
      issues.push(`run[${i}]: environment.qaHarnessTreeHash is missing`);
    }
    if (!hasValidChromeFlags(r.environment.chromeFlags)) {
      issues.push(`run[${i}]: environment.chromeFlags must be a non-empty array of strings`);
    }
    if (
      typeof r.environment.chromeVersion !== 'string' ||
      r.environment.chromeVersion.trim().length === 0
    ) {
      issues.push(`run[${i}]: environment.chromeVersion is missing`);
    }
    if (
      typeof r.environment.platform !== 'string' ||
      r.environment.platform.trim().length === 0
    ) {
      issues.push(`run[${i}]: environment.platform is missing`);
    }
    if (
      r.environment.rendererType !== 'webgl2' &&
      r.environment.rendererType !== 'webgl' &&
      r.environment.rendererType !== 'canvas2d'
    ) {
      issues.push(
        `run[${i}]: environment.rendererType=${String(r.environment.rendererType)} (must be known renderer)`,
      );
    } else if (
      (r.environment.rendererType === 'webgl2' || r.environment.rendererType === 'webgl') &&
      (typeof r.environment.webglRenderer !== 'string' || r.environment.webglRenderer.trim().length === 0)
    ) {
      issues.push(
        `run[${i}]: environment.webglRenderer is missing for ${r.environment.rendererType}`,
      );
    }
    const requestedStart = r.gameplay.requestedStartTide ?? r.environment.startTide ?? null;
    const actualStart = r.gameplay.startTide ?? null;
    if (requestedStart !== actualStart) {
      issues.push(
        `run[${i}]: gameplay.startTide=${String(actualStart)} (must equal requestedStartTide=${String(requestedStart)})`,
      );
    }
    if (r.mode === 'normal' && r.gameplay.selectedTurretConfirmed !== r.gameplay.turretId) {
      issues.push(
        `run[${i}]: gameplay.selectedTurretConfirmed=${String(r.gameplay.selectedTurretConfirmed)} (must equal turretId=${r.gameplay.turretId})`,
      );
    }
    if (
      r.noHitstop === true &&
      (!Number.isFinite(r.performance.hitstopFrozenFrames) || r.performance.hitstopFrozenFrames !== 0)
    ) {
      issues.push(
        `run[${i}]: performance.hitstopFrozenFrames=${String(r.performance.hitstopFrozenFrames)} (must be 0 when noHitstop=true)`,
      );
    }
    if (r.gameplay.policy !== r.policy || r.environment.policy !== r.policy) {
      issues.push(
        `run[${i}]: policy desync report=${r.policy} gameplay=${r.gameplay.policy} environment=${r.environment.policy}`,
      );
    }
    if (!hasValidViewportBacking(r.environment.viewport)) {
      issues.push(
        `run[${i}]: environment.viewport backing/textResolution must be finite positive numbers (${String(r.environment.viewport?.backingWidth)}x${String(r.environment.viewport?.backingHeight)}@t${String(r.environment.viewport?.textResolution)})`,
      );
    }
    if (
      r.mode === 'stress' &&
      r.performance.combatFrameWorkMs.count !== r.performance.measuredFrames
    ) {
      issues.push(
        `run[${i}]: performance.combatFrameWorkMs.count=${String(r.performance.combatFrameWorkMs.count)} (must equal measuredFrames=${String(r.performance.measuredFrames)} in stress mode)`,
      );
    }
    if (
      r.environment.screenshotsEnabled === false &&
      (r.screenshots.length > 0 ||
        !Number.isFinite(r.performance.screenshotPauseMs) ||
        r.performance.screenshotPauseMs !== 0)
    ) {
      issues.push(
        `run[${i}]: screenshotsEnabled=false but found screenshots=${r.screenshots.length}, screenshotPauseMs=${String(r.performance.screenshotPauseMs)}`,
      );
    }
    if (
      typeof r.environment.timerResolutionMs !== 'number' ||
      !Number.isFinite(r.environment.timerResolutionMs) ||
      r.environment.timerResolutionMs <= 0 ||
      (r.environment.crossOriginIsolated === true && r.environment.timerResolutionMs >= 0.05)
    ) {
      issues.push(
        `run[${i}]: environment.timerResolutionMs=${String(r.environment.timerResolutionMs)} invalid for crossOriginIsolated=${String(r.environment.crossOriginIsolated)}`,
      );
    }
  }

  const base = reports[0];
  if (base !== undefined) {
    for (let i = 1; i < reports.length; i += 1) {
      const cur = reports[i]!;
      const checkField = (label: string, a: unknown, b: unknown): void => {
        if (a !== b) {
          issues.push(`run[${i}] ${label} mismatch: ${String(a)} vs ${String(b)}`);
        }
      };
      checkField('mode', base.mode, cur.mode);
      checkField('policy', base.policy, cur.policy);
      checkField('noHitstop', base.noHitstop, cur.noHitstop);
      checkField('ticksPerFrame', base.ticksPerFrame, cur.ticksPerFrame);
      checkField('gameplay.outcome', base.gameplay.outcome, cur.gameplay.outcome);
      checkField('gameplay.turretId', base.gameplay.turretId, cur.gameplay.turretId);
      checkField('gameplay.simTurretId', base.gameplay.simTurretId ?? null, cur.gameplay.simTurretId ?? null);
      checkField('gameplay.seed', base.gameplay.seed, cur.gameplay.seed);
      checkField(
        'gameplay.unlockedCardCount',
        base.gameplay.unlockedCardCount ?? null,
        cur.gameplay.unlockedCardCount ?? null,
      );
      checkField('environment.gameTreeHash', base.environment.gameTreeHash, cur.environment.gameTreeHash);
      checkField(
        'environment.qaHarnessTreeHash',
        base.environment.qaHarnessTreeHash,
        cur.environment.qaHarnessTreeHash,
      );
      checkField(
        'environment.screenshotsEnabled',
        base.environment.screenshotsEnabled,
        cur.environment.screenshotsEnabled,
      );
      checkField('environment.pace', base.environment.pace, cur.environment.pace);
      checkField('environment.policyVersion', base.environment.policyVersion, cur.environment.policyVersion);
      checkField('environment.unlockAllCards', base.environment.unlockAllCards, cur.environment.unlockAllCards);
      checkField('environment.startTide', base.environment.startTide, cur.environment.startTide);
      checkField(
        'environment.crossOriginIsolated',
        base.environment.crossOriginIsolated,
        cur.environment.crossOriginIsolated,
      );
      checkField('environment.chromeVersion', base.environment.chromeVersion, cur.environment.chromeVersion);
      checkField('environment.platform', base.environment.platform, cur.environment.platform);
      checkField(
        'environment.chromeFlags',
        normalizeComparableChromeFlags(base.environment.chromeFlags),
        normalizeComparableChromeFlags(cur.environment.chromeFlags),
      );
      checkField('environment.rendererType', base.environment.rendererType, cur.environment.rendererType);
      checkField('environment.webglRenderer', base.environment.webglRenderer, cur.environment.webglRenderer);
      checkField(
        'environment.viewport',
        `${base.environment.viewport.width}x${base.environment.viewport.height}@${base.environment.viewport.dpr}x(${String(base.environment.viewport.backingWidth)}x${String(base.environment.viewport.backingHeight)}@t${String(base.environment.viewport.textResolution)})`,
        `${cur.environment.viewport.width}x${cur.environment.viewport.height}@${cur.environment.viewport.dpr}x(${String(cur.environment.viewport.backingWidth)}x${String(cur.environment.viewport.backingHeight)}@t${String(cur.environment.viewport.textResolution)})`,
      );
      checkField('performance.warmupFrames', base.performance.warmupFrames, cur.performance.warmupFrames);
      checkField('performance.measuredFrames', base.performance.measuredFrames, cur.performance.measuredFrames);
      if (base.mode === 'stress') {
        checkField(
          'performance.combatFrameWorkMs.count',
          base.performance.combatFrameWorkMs.count,
          cur.performance.combatFrameWorkMs.count,
        );
      }
    }
  }

  const samples = reports.map((report) => report.performance.combatFrameWorkMs.p50);
  const spread = evaluateMultiRunSpread(samples, warnThresholdRatio);
  return {
    comparable: issues.length === 0,
    issues,
    spread,
  };
}

/**
 * Computes heap start/peak/end MB and linear-regression leak slope (MB per 1,000 frames)
 * over either CDP heap timeline samples or periodic frame-60 `performance.memory` samples.
 */
export function computeHeapSummary(
  samples: readonly Pick<CdpHeapTimelineSample, 'frame' | 'usedMb'>[] | readonly number[],
): HeapSummary {
  const points: Array<{ readonly frame: number; readonly usedMb: number }> = [];
  for (let i = 0; i < samples.length; i += 1) {
    const entry = samples[i];
    if (typeof entry === 'number') {
      if (Number.isFinite(entry)) {
        points.push({ frame: (i + 1) * 60, usedMb: entry });
      }
    } else if (
      entry !== undefined &&
      Number.isFinite(entry.frame) &&
      Number.isFinite(entry.usedMb)
    ) {
      points.push({ frame: entry.frame, usedMb: entry.usedMb });
    }
  }

  if (points.length === 0) {
    return {
      startMb: null,
      peakMb: null,
      endMb: null,
      slopeMbPer1kFrames: null,
    };
  }

  const first = points[0]!;
  const last = points[points.length - 1]!;
  let peakMb = first.usedMb;
  let sumX = 0;
  let sumY = 0;
  for (let i = 0; i < points.length; i += 1) {
    const pt = points[i]!;
    if (pt.usedMb > peakMb) {
      peakMb = pt.usedMb;
    }
    sumX += pt.frame;
    sumY += pt.usedMb;
  }

  let slopeMbPer1kFrames: number | null = null;
  const frameSpan = last.frame - first.frame;
  if (points.length >= 5 && frameSpan >= 2_000) {
    const meanX = sumX / points.length;
    const meanY = sumY / points.length;
    let num = 0;
    let den = 0;
    for (let i = 0; i < points.length; i += 1) {
      const pt = points[i]!;
      const dx = pt.frame - meanX;
      num += dx * (pt.usedMb - meanY);
      den += dx * dx;
    }
    slopeMbPer1kFrames = den > 0 ? roundMetric((num / den) * 1000, 3) : 0;
  }

  return {
    startMb: roundMetric(first.usedMb, 3),
    peakMb: roundMetric(peakMb, 3),
    endMb: roundMetric(last.usedMb, 3),
    slopeMbPer1kFrames,
  };
}

function compareUpgradePicks(
  a: readonly UpgradePickRecord[],
  b: readonly UpgradePickRecord[],
): readonly DeterminismMismatch[] {
  const mismatches: DeterminismMismatch[] = [];
  if (a.length !== b.length) {
    mismatches.push({
      field: 'upgradesPicked.length',
      run1: a.length,
      run2: b.length,
    });
    return mismatches;
  }
  for (let i = 0; i < a.length; i += 1) {
    const left = a[i];
    const right = b[i];
    if (!left || !right) {
      continue;
    }
    const fields: readonly (keyof UpgradePickRecord)[] = [
      'frame',
      'tick',
      'tide',
      'slotIndex',
      'draftKind',
      'cardId',
      'cardName',
    ];
    for (let f = 0; f < fields.length; f += 1) {
      const key = fields[f]!;
      if (left[key] !== right[key]) {
        mismatches.push({
          field: `upgradesPicked[${i}].${key}`,
          run1: left[key],
          run2: right[key],
        });
      }
    }
  }
  return mismatches;
}

function compareNumberMap(
  prefix: string,
  a: Readonly<Record<string, number>>,
  b: Readonly<Record<string, number>>,
): readonly DeterminismMismatch[] {
  const mismatches: DeterminismMismatch[] = [];
  const allKeys = Array.from(new Set([...Object.keys(a), ...Object.keys(b)])).sort((x, y) => {
    const nx = Number(x);
    const ny = Number(y);
    if (Number.isFinite(nx) && Number.isFinite(ny) && nx !== ny) {
      return nx - ny;
    }
    return x.localeCompare(y);
  });
  for (let i = 0; i < allKeys.length; i += 1) {
    const key = allKeys[i]!;
    const aVal = Object.prototype.hasOwnProperty.call(a, key) ? a[key] : undefined;
    const bVal = Object.prototype.hasOwnProperty.call(b, key) ? b[key] : undefined;
    if (aVal !== bVal) {
      mismatches.push({
        field: `${prefix}.${key}`,
        run1: aVal ?? null,
        run2: bVal ?? null,
      });
    }
  }
  return mismatches;
}

function compareBossEncounters(
  a: readonly BossEncounterRecord[],
  b: readonly BossEncounterRecord[],
): readonly DeterminismMismatch[] {
  const mismatches: DeterminismMismatch[] = [];
  if (a.length !== b.length) {
    mismatches.push({
      field: 'bossEncounters.length',
      run1: a.length,
      run2: b.length,
    });
    return mismatches;
  }
  const fields: readonly (keyof BossEncounterRecord)[] = [
    'tide',
    'displayName',
    'firstSeenTick',
    'defeatedTick',
    'defeated',
    'minHpRatio',
    'maxFormSeen',
  ];
  for (let i = 0; i < a.length; i += 1) {
    const left = a[i]!;
    const right = b[i]!;
    for (let f = 0; f < fields.length; f += 1) {
      const key = fields[f]!;
      if (left[key] !== right[key]) {
        mismatches.push({
          field: `bossEncounters[${i}].${key}`,
          run1: left[key],
          run2: right[key],
        });
      }
    }
  }
  return mismatches;
}

function compareTideTimeline(
  a: readonly TideTimelineEntry[],
  b: readonly TideTimelineEntry[],
): readonly DeterminismMismatch[] {
  const mismatches: DeterminismMismatch[] = [];
  if (a.length !== b.length) {
    mismatches.push({
      field: 'tideTimeline.length',
      run1: a.length,
      run2: b.length,
    });
    return mismatches;
  }
  const scalarFields: readonly Exclude<keyof TideTimelineEntry, 'throttleTierFrames'>[] = [
    'tide',
    'startTick',
    'endTick',
    'hpStart',
    'hpEnd',
    'hpLost',
    'killsInTide',
    'overheatsInTide',
    'peakConcurrent',
    'combatFrames',
    'redlineFrames',
    'overheatedFrames',
  ];
  for (let i = 0; i < a.length; i += 1) {
    const left = a[i]!;
    const right = b[i]!;
    for (let f = 0; f < scalarFields.length; f += 1) {
      const key = scalarFields[f]!;
      if (left[key] !== right[key]) {
        mismatches.push({
          field: `tideTimeline[${i}].${key}`,
          run1: left[key],
          run2: right[key],
        });
      }
    }
    for (let t = 0; t < 4; t += 1) {
      if (left.throttleTierFrames[t] !== right.throttleTierFrames[t]) {
        mismatches.push({
          field: `tideTimeline[${i}].throttleTierFrames[${t}]`,
          run1: left.throttleTierFrames[t],
          run2: right.throttleTierFrames[t],
        });
      }
    }
  }
  return mismatches;
}

function compareDeathContext(
  a: PlaytestDeathContext | null,
  b: PlaytestDeathContext | null,
): readonly DeterminismMismatch[] {
  if (a === null && b === null) {
    return [];
  }
  if (a === null || b === null) {
    return [{ field: 'deathContext', run1: a, run2: b }];
  }
  const mismatches: DeterminismMismatch[] = [];
  const scalarFields: readonly Exclude<
    keyof PlaytestDeathContext,
    'activeByKind' | 'nearDefenseLineTop5'
  >[] = [
    'tick',
    'tide',
    'turretOverheated',
    'turretHeatRatio',
    'throttleTier',
    'activeAsherCount',
    'reserveCount',
    'bossAlive',
    'bossDisplayName',
    'bossFormIndex',
    'bossHpRatio',
  ];
  for (let i = 0; i < scalarFields.length; i += 1) {
    const key = scalarFields[i]!;
    if (a[key] !== b[key]) {
      mismatches.push({
        field: `deathContext.${key}`,
        run1: a[key],
        run2: b[key],
      });
    }
  }
  mismatches.push(...compareNumberMap('deathContext.activeByKind', a.activeByKind, b.activeByKind));

  if (a.nearDefenseLineTop5.length !== b.nearDefenseLineTop5.length) {
    mismatches.push({
      field: 'deathContext.nearDefenseLineTop5.length',
      run1: a.nearDefenseLineTop5.length,
      run2: b.nearDefenseLineTop5.length,
    });
  } else {
    const itemFields: readonly (keyof NearDefenseLineAsher)[] = [
      'kind',
      'simX',
      'simY',
      'hp',
      'shield',
    ];
    for (let i = 0; i < a.nearDefenseLineTop5.length; i += 1) {
      const left = a.nearDefenseLineTop5[i]!;
      const right = b.nearDefenseLineTop5[i]!;
      for (let f = 0; f < itemFields.length; f += 1) {
        const key = itemFields[f]!;
        if (left[key] !== right[key]) {
          mismatches.push({
            field: `deathContext.nearDefenseLineTop5[${i}].${key}`,
            run1: left[key],
            run2: right[key],
          });
        }
      }
    }
  }
  return mismatches;
}

function compareStringList(
  field: string,
  a: readonly string[] | undefined,
  b: readonly string[] | undefined,
): readonly DeterminismMismatch[] {
  const left = a ?? [];
  const right = b ?? [];
  if (left.length !== right.length) {
    return [{ field, run1: left, run2: right }];
  }
  for (let i = 0; i < left.length; i += 1) {
    if (left[i] !== right[i]) {
      return [{ field, run1: left, run2: right }];
    }
  }
  return [];
}

/**
 * Verifies strict equality of all deterministic gameplay metrics across two isolated runs.
 */
export function compareDeterminism(
  run1: PlaytestRunReport,
  run2: PlaytestRunReport,
): readonly DeterminismMismatch[] {
  const g1 = run1.gameplay;
  const g2 = run2.gameplay;
  const mismatches: DeterminismMismatch[] = [];

  const scalarChecks: ReadonlyArray<{
    readonly field: string;
    readonly v1: unknown;
    readonly v2: unknown;
  }> = [
    { field: 'mode', v1: run1.mode, v2: run2.mode },
    { field: 'noHitstop', v1: run1.noHitstop, v2: run2.noHitstop },
    { field: 'unlockAllCards', v1: run1.environment.unlockAllCards, v2: run2.environment.unlockAllCards },
    { field: 'outcome', v1: g1.outcome, v2: g2.outcome },
    { field: 'turretId', v1: g1.turretId, v2: g2.turretId },
    { field: 'simTurretId', v1: g1.simTurretId, v2: g2.simTurretId },
    { field: 'policy', v1: g1.policy, v2: g2.policy },
    { field: 'requestedSeed', v1: g1.requestedSeed, v2: g2.requestedSeed },
    { field: 'seed', v1: g1.seed, v2: g2.seed },
    { field: 'requestedStartTide', v1: g1.requestedStartTide ?? null, v2: g2.requestedStartTide ?? null },
    { field: 'startTide', v1: g1.startTide ?? null, v2: g2.startTide ?? null },
    { field: 'ticksPerFrame', v1: run1.ticksPerFrame, v2: run2.ticksPerFrame },
    { field: 'finalTide', v1: g1.finalTide, v2: g2.finalTide },
    { field: 'finalTick', v1: g1.finalTick, v2: g2.finalTick },
    { field: 'renderedFrames', v1: g1.renderedFrames, v2: g2.renderedFrames },
    { field: 'warmupFrames', v1: g1.warmupFrames, v2: g2.warmupFrames },
    { field: 'measuredFrames', v1: g1.measuredFrames, v2: g2.measuredFrames },
    { field: 'kills', v1: g1.kills, v2: g2.kills },
    { field: 'finalHp', v1: g1.finalHp, v2: g2.finalHp },
    { field: 'maxHp', v1: g1.maxHp, v2: g2.maxHp },
    { field: 'lastRunAshEarned', v1: g1.lastRunAshEarned, v2: g2.lastRunAshEarned },
    { field: 'overheatCount', v1: g1.overheatCount, v2: g2.overheatCount },
    { field: 'throttleDownCount', v1: g1.throttleDownCount, v2: g2.throttleDownCount },
    { field: 'throttleUpCount', v1: g1.throttleUpCount, v2: g2.throttleUpCount },
    { field: 'observedThrottleChanges', v1: g1.observedThrottleChanges, v2: g2.observedThrottleChanges },
    { field: 'combatFrames', v1: g1.combatFrames, v2: g2.combatFrames },
    { field: 'redlineFrames', v1: g1.redlineFrames, v2: g2.redlineFrames },
    { field: 'redlineFrameRatio', v1: g1.redlineFrameRatio, v2: g2.redlineFrameRatio },
    { field: 'overheatedFrames', v1: g1.overheatedFrames, v2: g2.overheatedFrames },
    { field: 'overheatedFrameRatio', v1: g1.overheatedFrameRatio, v2: g2.overheatedFrameRatio },
    { field: 'upgradesPickedCount', v1: g1.upgradesPickedCount, v2: g2.upgradesPickedCount },
    { field: 'bossEncountered', v1: g1.bossEncountered, v2: g2.bossEncountered },
    { field: 'bossDisplayName', v1: g1.bossDisplayName, v2: g2.bossDisplayName },
    { field: 'damageOverlapsPeak', v1: g1.damageOverlapsPeak, v2: g2.damageOverlapsPeak },
    { field: 'consoleErrorCount', v1: g1.consoleErrorCount, v2: g2.consoleErrorCount },
    { field: 'metaLoadStatus', v1: g1.metaLoadStatus, v2: g2.metaLoadStatus },
    { field: 'selectedTurretConfirmed', v1: g1.selectedTurretConfirmed, v2: g2.selectedTurretConfirmed },
    { field: 'unlockedCardCount', v1: g1.unlockedCardCount, v2: g2.unlockedCardCount },
  ];

  for (let i = 0; i < scalarChecks.length; i += 1) {
    const check = scalarChecks[i]!;
    if (check.v1 !== check.v2) {
      mismatches.push({
        field: check.field,
        run1: check.v1,
        run2: check.v2,
      });
    }
  }

  for (let t = 0; t < 4; t += 1) {
    const v1 = g1.throttleTierFrames[t] ?? 0;
    const v2 = g2.throttleTierFrames[t] ?? 0;
    if (v1 !== v2) {
      mismatches.push({
        field: `throttleTierFrames[${t}]`,
        run1: v1,
        run2: v2,
      });
    }
  }

  mismatches.push(...compareUpgradePicks(g1.upgradesPicked, g2.upgradesPicked));
  mismatches.push(
    ...compareStringList('appliedUpgrades', g1.appliedUpgrades, g2.appliedUpgrades),
  );
  mismatches.push(
    ...compareStringList('preAppliedUpgrades', g1.preAppliedUpgrades, g2.preAppliedUpgrades),
  );
  mismatches.push(
    ...compareNumberMap('seenAshlingKinds', g1.seenAshlingKinds ?? {}, g2.seenAshlingKinds ?? {}),
  );
  mismatches.push(
    ...compareNumberMap('offeredCardIds', g1.offeredCardIds ?? {}, g2.offeredCardIds ?? {}),
  );
  mismatches.push(
    ...compareStringList(
      'unrecognizedAshlingKinds',
      g1.unrecognizedAshlingKinds,
      g2.unrecognizedAshlingKinds,
    ),
  );
  mismatches.push(
    ...compareStringList(
      'unrecognizedOfferedCardIds',
      g1.unrecognizedOfferedCardIds,
      g2.unrecognizedOfferedCardIds,
    ),
  );
  mismatches.push(
    ...compareNumberMap('peakConcurrentByTide', g1.peakConcurrentByTide, g2.peakConcurrentByTide),
  );
  mismatches.push(...compareBossEncounters(g1.bossEncounters, g2.bossEncounters));
  mismatches.push(...compareTideTimeline(g1.tideTimeline, g2.tideTimeline));
  mismatches.push(...compareDeathContext(g1.deathContext, g2.deathContext));

  return mismatches;
}

/**
 * Evaluates the two-tier difficulty gate:
 * - `dumb` tier (aim nearest, no throttle shift, pick first card) clearing Tide 10 with 0 HP lost -> alarm `@tide-sys`
 * - `tactical` tier (Redline throttle control, turret-aware aim & card picking) dying before Tide 8 -> alarm `@tide-sys`
 */
export function evaluateDifficultyGate(
  gameplay: PlaytestGameplayMetrics,
  mode: PlaytestMode,
): DifficultyGateEvaluation {
  const hpByTide: Record<string, number | null> = {};
  let hpLostThroughTide9 = 0;
  let hpLostThroughTide10 = 0;
  let sawAnyTideUpTo9 = false;
  let sawAnyTideUpTo10 = false;
  let sawDropOnAnyTideUpTo9 = false;
  let sawDropOnAnyTideUpTo10 = false;

  for (let i = 0; i < gameplay.tideTimeline.length; i += 1) {
    const entry = gameplay.tideTimeline[i]!;
    hpByTide[String(entry.tide)] = entry.hpEnd;
    if (entry.tide >= 1 && entry.tide <= 9) {
      sawAnyTideUpTo9 = true;
      if (Number.isFinite(entry.hpLost) && entry.hpLost > 0) {
        hpLostThroughTide9 += entry.hpLost;
      }
      if (entry.hpStart !== null && entry.hpEnd !== null && entry.hpEnd < entry.hpStart) {
        sawDropOnAnyTideUpTo9 = true;
      }
    }
    if (entry.tide >= 1 && entry.tide <= 10) {
      sawAnyTideUpTo10 = true;
      if (Number.isFinite(entry.hpLost) && entry.hpLost > 0) {
        hpLostThroughTide10 += entry.hpLost;
      }
      if (entry.hpStart !== null && entry.hpEnd !== null && entry.hpEnd < entry.hpStart) {
        sawDropOnAnyTideUpTo10 = true;
      }
    }
  }

  const roundedLossThroughT9 = sawAnyTideUpTo9 ? roundMetric(hpLostThroughTide9, 2) : null;
  const roundedLossThroughT10 = sawAnyTideUpTo10 ? roundMetric(hpLostThroughTide10, 2) : null;

  const effectiveStartTide = gameplay.startTide ?? gameplay.requestedStartTide ?? null;
  if (mode !== 'normal' || effectiveStartTide !== null) {
    return {
      evaluated: false,
      passed: true,
      alarms: [],
      hpLostThroughTide9: roundedLossThroughT9,
      hpLostThroughTide10: roundedLossThroughT10,
      hpByTide,
    };
  }

  const alarms: DifficultyGateAlarm[] = [];
  const seedLabel = String(gameplay.seed ?? gameplay.requestedSeed);
  const hpSummary =
    gameplay.finalHp !== null && gameplay.maxHp !== null
      ? `${gameplay.finalHp}/${gameplay.maxHp}`
      : 'full';

  // Alarm 1: Dumb tier clears Tide 10 with zero HP lost across T1..T10
  const clearedTide10 =
    gameplay.finalTide > 10 || (gameplay.finalTide === 10 && gameplay.outcome === 'victory');
  if (
    gameplay.policy === 'dumb' &&
    clearedTide10 &&
    sawAnyTideUpTo10 &&
    roundedLossThroughT10 === 0 &&
    !sawDropOnAnyTideUpTo10
  ) {
    alarms.push({
      code: 'dumb_no_damage_past_t10',
      notify: '@tide-sys',
      message: `[DIFFICULTY ALARM] ${gameplay.turretId} (seed=${seedLabel}) 笨档（瞄最近/不换档/选首卡）无伤通过第 10 潮（T1–T10 掉血 0，最终抵达 T${gameplay.finalTide} ${gameplay.outcome}，终局耐久 ${hpSummary}），请 @tide-sys 核查难度退化！`,
    });
  }

  // Alarm 2 (C4-1): Dumb tier reaches Tide 10+ with zero HP lost across T1..T9 (when T10 broke the streak)
  else if (
    gameplay.policy === 'dumb' &&
    gameplay.finalTide >= 10 &&
    sawAnyTideUpTo9 &&
    roundedLossThroughT9 === 0 &&
    !sawDropOnAnyTideUpTo9
  ) {
    alarms.push({
      code: 'dumb_zero_damage_t1_t9',
      notify: '@tide-sys',
      message: `[DIFFICULTY ALARM] ${gameplay.turretId} (seed=${seedLabel}) 笨档 T1–T9 连续 9 潮 0 掉血（仅到 T10 才开始承压，最终 T${gameplay.finalTide} ${gameplay.outcome}），请 @tide-sys 核查前中盘压迫感空心！`,
    });
  }

  // Alarm 3 (C4-1 / R26-4.1): Dumb tier reaches Tide 10+ with trivial <= 5% maxHp total loss across T1..T9
  const maxHpRef =
    gameplay.maxHp !== null && Number.isFinite(gameplay.maxHp) && gameplay.maxHp > 0
      ? gameplay.maxHp
      : 120;
  if (
    gameplay.policy === 'dumb' &&
    gameplay.finalTide >= 10 &&
    sawAnyTideUpTo9 &&
    roundedLossThroughT9 !== null &&
    roundedLossThroughT9 > 0 &&
    roundedLossThroughT9 <= Math.round(maxHpRef * 0.05)
  ) {
    alarms.push({
      code: 'dumb_low_pressure_t1_t9',
      notify: '@tide-sys',
      message: `[DIFFICULTY ALARM] ${gameplay.turretId} (seed=${seedLabel}) 笨档抵达第 10 潮前 T1–T9 累计仅掉血 ${roundedLossThroughT9}（<= 5% 最大耐久 ${maxHpRef}，最终 T${gameplay.finalTide} ${gameplay.outcome}），请 @tide-sys 核查前中盘压迫不足！`,
    });
  }

  // Alarm 4 (C4-1): Dumb tier clears Tide 10 with trivial <= 10% maxHp total loss across T1..T10
  if (
    gameplay.policy === 'dumb' &&
    clearedTide10 &&
    roundedLossThroughT10 !== null &&
    roundedLossThroughT10 > 0 &&
    roundedLossThroughT10 <= Math.round(maxHpRef * 0.1)
  ) {
    alarms.push({
      code: 'dumb_low_pressure_t1_t10',
      notify: '@tide-sys',
      message: `[DIFFICULTY ALARM] ${gameplay.turretId} (seed=${seedLabel}) 笨档过第 10 潮时 T1–T10 累计仅掉血 ${roundedLossThroughT10}（<= 10% 最大耐久 ${maxHpRef}，最终 T${gameplay.finalTide} ${gameplay.outcome}），请 @tide-sys 核查中盘压迫不足！`,
    });
  }

  // Alarm 5 (R26-4.1): Dumb tier clears T15 Boss (reaches T16+) without throttle control or smart drafting
  if (gameplay.policy === 'dumb' && gameplay.finalTide >= 16 && gameplay.outcome !== 'victory') {
    alarms.push({
      code: 'dumb_cleared_t15',
      notify: '@tide-sys',
      message: `[DIFFICULTY ALARM] ${gameplay.turretId} (seed=${seedLabel}) 笨档（绝不换档/恒选首卡）连破 T5/T10/T15 Boss 抵达 T${gameplay.finalTide}（过热 ${gameplay.overheatCount} 次），请 @tide-sys 核查中后盘难度失衡！`,
    });
  }

  // Alarm 6 (C4-1): Dumb tier beats the entire 20-tide run without throttle control or smart drafting
  if (gameplay.policy === 'dumb' && gameplay.outcome === 'victory') {
    alarms.push({
      code: 'dumb_cleared_t20',
      notify: '@tide-sys',
      message: `[DIFFICULTY ALARM] ${gameplay.turretId} (seed=${seedLabel}) 笨档（绝不换档/恒选首卡）直接通关第 20 潮（终局耐久 ${hpSummary}，过热 ${gameplay.overheatCount} 次），请 @tide-sys 核查全流程难度失衡！`,
    });
  }

  // Alarm 5: Tactical tier dies before Tide 8 (T1..T7)
  if (
    gameplay.policy === 'tactical' &&
    gameplay.outcome === 'defeat' &&
    gameplay.finalTide < 8
  ) {
    alarms.push({
      code: 'tactical_died_before_t8',
      notify: '@tide-sys',
      message: `[DIFFICULTY ALARM] ${gameplay.turretId} (seed=${seedLabel}) 会玩档（红线控温/按炮挑卡）在第 8 潮以前阵亡（T${gameplay.finalTide} 阵亡，tick=${gameplay.finalTick}，kills=${gameplay.kills}），请 @tide-sys 核查前期难度过高！`,
    });
  }

  return {
    evaluated: true,
    passed: alarms.length === 0,
    alarms,
    hpLostThroughTide9: roundedLossThroughT9,
    hpLostThroughTide10: roundedLossThroughT10,
    hpByTide,
  };
}

/**
 * Cross-policy sanity gate (C4-1 / R26-3.3 / R26-4.1): validates pair provenance parity
 * (policy roles, normal mode, turret, seed, hitstop, card pool, gameTreeHash), flags bot
 * regressions where `tactical` underperforms `dumb`, starves in Tier 0 (> 65%), or overheats.
 */
export function evaluatePolicyPairGate(
  dumbReport: PlaytestRunReport,
  tacticalReport: PlaytestRunReport,
): PolicyPairGateEvaluation {
  const alarms: PolicyPairGateAlarm[] = [];
  const d = dumbReport.gameplay;
  const t = tacticalReport.gameplay;

  const provenanceIssues: string[] = [];
  if (dumbReport.mode !== 'normal' || tacticalReport.mode !== 'normal') {
    provenanceIssues.push(`mode=(${dumbReport.mode}, ${tacticalReport.mode})`);
  }
  if (d.policy !== 'dumb' || dumbReport.policy !== 'dumb' || dumbReport.environment.policy !== 'dumb') {
    provenanceIssues.push(`dumbReport.policy=${d.policy}/${dumbReport.policy}/${dumbReport.environment.policy}`);
  }
  if (
    t.policy !== 'tactical' ||
    tacticalReport.policy !== 'tactical' ||
    tacticalReport.environment.policy !== 'tactical'
  ) {
    provenanceIssues.push(
      `tacticalReport.policy=${t.policy}/${tacticalReport.policy}/${tacticalReport.environment.policy}`,
    );
  }
  if (d.outcome === 'timeout' || t.outcome === 'timeout') {
    provenanceIssues.push(`outcome=(${d.outcome}, ${t.outcome})`);
  }
  if (d.metaLoadStatus !== 'ok' || t.metaLoadStatus !== 'ok') {
    provenanceIssues.push(
      `metaLoadStatus=(${String(d.metaLoadStatus)}, ${String(t.metaLoadStatus)})`,
    );
  }
  if (d.selectedTurretConfirmed !== d.turretId || t.selectedTurretConfirmed !== t.turretId) {
    provenanceIssues.push(
      `confirmedTurret=(${String(d.selectedTurretConfirmed)}/${d.turretId}, ${String(t.selectedTurretConfirmed)}/${t.turretId})`,
    );
  }
  if (
    d.consoleErrorCount > 0 ||
    dumbReport.consoleErrors.length > 0 ||
    t.consoleErrorCount > 0 ||
    tacticalReport.consoleErrors.length > 0
  ) {
    provenanceIssues.push(
      `consoleErrors=(${Math.max(d.consoleErrorCount, dumbReport.consoleErrors.length)}, ${Math.max(t.consoleErrorCount, tacticalReport.consoleErrors.length)})`,
    );
  }
  if (d.turretId !== t.turretId) {
    provenanceIssues.push(`turret=(${d.turretId}, ${t.turretId})`);
  }
  if (
    d.seed === null ||
    t.seed === null ||
    d.seed !== d.requestedSeed ||
    t.seed !== t.requestedSeed ||
    d.seed !== t.seed ||
    d.requestedSeed !== t.requestedSeed
  ) {
    provenanceIssues.push(
      `seed=(${String(d.seed)}/${d.requestedSeed}, ${String(t.seed)}/${t.requestedSeed})`,
    );
  }
  if (dumbReport.noHitstop !== tacticalReport.noHitstop) {
    provenanceIssues.push(`noHitstop=(${String(dumbReport.noHitstop)}, ${String(tacticalReport.noHitstop)})`);
  }
  const dumbReportedStart = d.startTide ?? null;
  const tactReportedStart = t.startTide ?? null;
  const dumbRequestedStart = d.requestedStartTide ?? dumbReport.environment.startTide ?? null;
  const tactRequestedStart = t.requestedStartTide ?? tacticalReport.environment.startTide ?? null;
  if (
    dumbReportedStart !== tactReportedStart ||
    dumbRequestedStart !== tactRequestedStart ||
    dumbReportedStart !== dumbRequestedStart ||
    tactReportedStart !== tactRequestedStart
  ) {
    provenanceIssues.push(
      `startTide=(${String(dumbReportedStart)}/${String(dumbRequestedStart)}, ${String(tactReportedStart)}/${String(tactRequestedStart)})`,
    );
  }
  if ((d.simTurretId ?? null) !== (t.simTurretId ?? null)) {
    provenanceIssues.push(`simTurretId=(${String(d.simTurretId ?? null)}, ${String(t.simTurretId ?? null)})`);
  }
  if (dumbReport.ticksPerFrame !== tacticalReport.ticksPerFrame) {
    provenanceIssues.push(
      `ticksPerFrame=(${dumbReport.ticksPerFrame}, ${tacticalReport.ticksPerFrame})`,
    );
  }
  if (
    Boolean(dumbReport.environment.unlockAllCards) !==
      Boolean(tacticalReport.environment.unlockAllCards) ||
    (d.unlockedCardCount ?? null) !== (t.unlockedCardCount ?? null)
  ) {
    provenanceIssues.push(
      `cardPool=(${String(Boolean(dumbReport.environment.unlockAllCards))}/${String(d.unlockedCardCount ?? null)}, ${String(Boolean(tacticalReport.environment.unlockAllCards))}/${String(t.unlockedCardCount ?? null)})`,
    );
  }
  if (
    dumbReport.environment.gameTreeHash === null ||
    tacticalReport.environment.gameTreeHash === null ||
    dumbReport.environment.gameTreeHash !== tacticalReport.environment.gameTreeHash
  ) {
    provenanceIssues.push(
      `gameTreeHash=(${String(dumbReport.environment.gameTreeHash)}, ${String(tacticalReport.environment.gameTreeHash)})`,
    );
  }
  if (
    dumbReport.environment.gameDirty !== false ||
    tacticalReport.environment.gameDirty !== false
  ) {
    provenanceIssues.push(
      `gameDirty=(${String(dumbReport.environment.gameDirty)}, ${String(tacticalReport.environment.gameDirty)})`,
    );
  }
  if (
    dumbReport.environment.qaHarnessTreeHash === null ||
    tacticalReport.environment.qaHarnessTreeHash === null ||
    dumbReport.environment.qaHarnessTreeHash !== tacticalReport.environment.qaHarnessTreeHash
  ) {
    provenanceIssues.push(
      `qaHarnessTreeHash=(${String(dumbReport.environment.qaHarnessTreeHash)}, ${String(tacticalReport.environment.qaHarnessTreeHash)})`,
    );
  }
  if (
    dumbReport.environment.qaHarnessDirty !== false ||
    tacticalReport.environment.qaHarnessDirty !== false
  ) {
    provenanceIssues.push(
      `qaHarnessDirty=(${String(dumbReport.environment.qaHarnessDirty)}, ${String(tacticalReport.environment.qaHarnessDirty)})`,
    );
  }
  const botRuntime = createBotPolicyRuntime();
  const expectedDumbVersion = botRuntime.getPolicyVersion('dumb');
  const expectedTactVersion = botRuntime.getPolicyVersion('tactical');
  if (
    dumbReport.environment.policyVersion !== expectedDumbVersion ||
    tacticalReport.environment.policyVersion !== expectedTactVersion
  ) {
    provenanceIssues.push(
      `policyVersion=(${dumbReport.environment.policyVersion}, ${tacticalReport.environment.policyVersion})`,
    );
  }
  if (d.warmupFrames !== t.warmupFrames) {
    provenanceIssues.push(`warmupFrames=(${d.warmupFrames}, ${t.warmupFrames})`);
  }
  if (
    !hasValidViewportBacking(dumbReport.environment.viewport) ||
    !hasValidViewportBacking(tacticalReport.environment.viewport) ||
    dumbReport.environment.viewport.width !== tacticalReport.environment.viewport.width ||
    dumbReport.environment.viewport.height !== tacticalReport.environment.viewport.height ||
    dumbReport.environment.viewport.dpr !== tacticalReport.environment.viewport.dpr ||
    dumbReport.environment.viewport.backingWidth !== tacticalReport.environment.viewport.backingWidth ||
    dumbReport.environment.viewport.backingHeight !== tacticalReport.environment.viewport.backingHeight ||
    dumbReport.environment.viewport.textResolution !== tacticalReport.environment.viewport.textResolution
  ) {
    const dv = dumbReport.environment.viewport;
    const tv = tacticalReport.environment.viewport;
    provenanceIssues.push(
      `viewport=(${String(dv?.width)}x${String(dv?.height)}@${String(dv?.dpr)}x[${String(dv?.backingWidth)}x${String(dv?.backingHeight)}@t${String(dv?.textResolution)}], ${String(tv?.width)}x${String(tv?.height)}@${String(tv?.dpr)}x[${String(tv?.backingWidth)}x${String(tv?.backingHeight)}@t${String(tv?.textResolution)}])`,
    );
  }
  if (dumbReport.environment.pace !== tacticalReport.environment.pace) {
    provenanceIssues.push(`pace=(${dumbReport.environment.pace}, ${tacticalReport.environment.pace})`);
  }
  if (
    dumbReport.environment.rendererType !== tacticalReport.environment.rendererType ||
    (dumbReport.environment.rendererType !== 'webgl2' &&
      dumbReport.environment.rendererType !== 'webgl' &&
      dumbReport.environment.rendererType !== 'canvas2d')
  ) {
    provenanceIssues.push(
      `rendererType=(${dumbReport.environment.rendererType}, ${tacticalReport.environment.rendererType})`,
    );
  }
  if (dumbReport.environment.crossOriginIsolated !== tacticalReport.environment.crossOriginIsolated) {
    provenanceIssues.push(
      `crossOriginIsolated=(${String(dumbReport.environment.crossOriginIsolated)}, ${String(tacticalReport.environment.crossOriginIsolated)})`,
    );
  }
  if (
    dumbReport.environment.chromeVersion !== tacticalReport.environment.chromeVersion ||
    typeof dumbReport.environment.chromeVersion !== 'string' ||
    dumbReport.environment.chromeVersion.trim().length === 0
  ) {
    provenanceIssues.push(
      `chromeVersion=(${String(dumbReport.environment.chromeVersion)}, ${String(tacticalReport.environment.chromeVersion)})`,
    );
  }
  if (
    dumbReport.environment.webglRenderer !== tacticalReport.environment.webglRenderer ||
    ((dumbReport.environment.rendererType === 'webgl2' || dumbReport.environment.rendererType === 'webgl') &&
      (typeof dumbReport.environment.webglRenderer !== 'string' ||
        dumbReport.environment.webglRenderer.trim().length === 0))
  ) {
    provenanceIssues.push(
      `webglRenderer=(${String(dumbReport.environment.webglRenderer)}, ${String(tacticalReport.environment.webglRenderer)})`,
    );
  }
  if (
    dumbReport.environment.platform !== tacticalReport.environment.platform ||
    typeof dumbReport.environment.platform !== 'string' ||
    dumbReport.environment.platform.trim().length === 0
  ) {
    provenanceIssues.push(
      `platform=(${dumbReport.environment.platform}, ${tacticalReport.environment.platform})`,
    );
  }
  const dumbFlagsNorm = normalizeComparableChromeFlags(dumbReport.environment.chromeFlags);
  const tactFlagsNorm = normalizeComparableChromeFlags(tacticalReport.environment.chromeFlags);
  if (
    !hasValidChromeFlags(dumbReport.environment.chromeFlags) ||
    !hasValidChromeFlags(tacticalReport.environment.chromeFlags) ||
    dumbFlagsNorm !== tactFlagsNorm
  ) {
    provenanceIssues.push(`chromeFlags=(${dumbFlagsNorm}, ${tactFlagsNorm})`);
  }
  if (dumbReport.environment.screenshotsEnabled !== tacticalReport.environment.screenshotsEnabled) {
    provenanceIssues.push(
      `screenshotsEnabled=(${String(dumbReport.environment.screenshotsEnabled)}, ${String(tacticalReport.environment.screenshotsEnabled)})`,
    );
  }
  if (provenanceIssues.length > 0) {
    alarms.push({
      code: 'pair_provenance_mismatch',
      notify: '@tide-qa',
      message: `[BOT GATE ALARM] Incomparable policy pair — provenance mismatch: ${provenanceIssues.join(', ')}`,
    });
  }

  const combatFrames = Math.max(
    t.combatFrames,
    t.throttleTierFrames[0] +
      t.throttleTierFrames[1] +
      t.throttleTierFrames[2] +
      t.throttleTierFrames[3],
  );
  const tacticalTier0Ratio =
    combatFrames > 0 ? roundMetric(t.throttleTierFrames[0] / combatFrames, 4) : 0;

  const dumbWon = d.outcome === 'victory';
  const tacticalWon = t.outcome === 'victory';
  const tiedJumpStartTide =
    dumbReportedStart !== null &&
    dumbReportedStart === tactReportedStart &&
    d.finalTide === dumbReportedStart &&
    t.finalTide === tactReportedStart;
  const tacticalBeatDumbOnTiedLoss = tiedJumpStartTide && t.kills > d.kills;
  const tHpRatio =
    t.finalHp !== null &&
    t.maxHp !== null &&
    Number.isFinite(t.finalHp) &&
    Number.isFinite(t.maxHp) &&
    t.maxHp > 0
      ? t.finalHp / t.maxHp
      : 0;
  const dHpRatio =
    d.finalHp !== null &&
    d.maxHp !== null &&
    Number.isFinite(d.finalHp) &&
    Number.isFinite(d.maxHp) &&
    d.maxHp > 0
      ? d.finalHp / d.maxHp
      : 0;
  const tacticalBeatDumbOnDoubleVictory =
    tHpRatio > dHpRatio + 1e-9 ||
    (Math.abs(tHpRatio - dHpRatio) <= 1e-9 &&
      (t.overheatCount < d.overheatCount ||
        (t.overheatCount === d.overheatCount && t.kills > d.kills)));
  if (
    (dumbWon && !tacticalWon) ||
    (dumbWon && tacticalWon && !tacticalBeatDumbOnDoubleVictory) ||
    (!dumbWon &&
      !tacticalWon &&
      (t.finalTide < d.finalTide || (t.finalTide === d.finalTide && !tacticalBeatDumbOnTiedLoss)))
  ) {
    const tHpLabel = `${String(t.finalHp ?? 'n/a')}/${String(t.maxHp ?? 'n/a')} (${(tHpRatio * 100).toFixed(1)}%)`;
    const dHpLabel = `${String(d.finalHp ?? 'n/a')}/${String(d.maxHp ?? 'n/a')} (${(dHpRatio * 100).toFixed(1)}%)`;
    alarms.push({
      code: 'tactical_underperformed_dumb',
      notify: '@tide-qa',
      message: `[BOT GATE ALARM] ${t.turretId} (seed=${String(t.seed ?? t.requestedSeed)}) tactical (${t.outcome} T${t.finalTide} hp=${tHpLabel} oh=${t.overheatCount} kills=${t.kills}) did not outperform dumb (${d.outcome} T${d.finalTide} hp=${dHpLabel} oh=${d.overheatCount} kills=${d.kills}) — check bot policy / drafting regressions!`,
    });
  }

  if (
    combatFrames > 0 &&
    tacticalTier0Ratio > 0.65 &&
    (!Number.isFinite(t.redlineFrameRatio) ||
      t.redlineFrameRatio < 0.65 ||
      tacticalTier0Ratio > 0.8 ||
      t.outcome !== 'victory')
  ) {
    const redlineLabel = Number.isFinite(t.redlineFrameRatio)
      ? `${(t.redlineFrameRatio * 100).toFixed(1)}%`
      : 'n/a';
    alarms.push({
      code: 'bot_tier0_starvation',
      notify: '@tide-qa',
      message: `[BOT GATE ALARM] ${t.turretId} tactical spent ${(tacticalTier0Ratio * 100).toFixed(1)}% (> 65%) of combat frames starved in Tier 0 (redline ${redlineLabel}) — check Redline upshift logic!`,
    });
  }

  if (t.overheatCount > 0) {
    alarms.push({
      code: 'bot_tactical_overheated',
      notify: '@tide-qa',
      message: `[BOT GATE ALARM] ${t.turretId} (seed=${String(t.seed ?? t.requestedSeed)}) tactical suffered ${t.overheatCount} overheat(s) — check throttle ceiling / downshift holdFire logic!`,
    });
  }

  return {
    passed: alarms.length === 0,
    alarms,
    tacticalTier0Ratio,
  };
}
