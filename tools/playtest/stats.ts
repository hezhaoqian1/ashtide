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
  const safeDecimals = Number.isFinite(decimals)
    ? Math.min(12, Math.max(0, Math.trunc(decimals)))
    : 3;
  const factor = 10 ** safeDecimals;
  const scaled = value * factor;
  if (!Number.isFinite(scaled)) {
    return value === 0 ? 0 : value;
  }
  const rounded = Math.round(scaled) / factor;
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
  if (lowIndex === highIndex || low === high) {
    return low;
  }
  const weight = rank - lowIndex;
  const diff = high - low;
  if (Number.isFinite(diff)) {
    return low + diff * weight;
  }
  const blended = low * (1 - weight) + high * weight;
  return blended < low ? low : blended > high ? high : blended;
}

export function computePercentiles(samples: readonly number[]): PercentileStats {
  const finite: number[] = [];
  if (Array.isArray(samples)) {
    for (let i = 0; i < samples.length; i += 1) {
      if (!Object.prototype.hasOwnProperty.call(samples, i)) {
        continue;
      }
      const v: unknown = samples[i];
      if (typeof v === 'number' && Number.isFinite(v)) {
        finite.push(v);
      }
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
  let mean = 0;
  for (let i = 0; i < finite.length; i += 1) {
    const v = finite[i] ?? 0;
    const delta = v - mean;
    mean += Number.isFinite(delta) ? delta / (i + 1) : v / (i + 1) - mean / (i + 1);
  }
  return {
    count: finite.length,
    min: roundMetric(finite[0] ?? 0),
    avg: roundMetric(mean),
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
  if (Array.isArray(samples)) {
    for (let i = 0; i < samples.length; i += 1) {
      if (!Object.prototype.hasOwnProperty.call(samples, i)) {
        continue;
      }
      const v: unknown = samples[i];
      if (typeof v === 'number' && Number.isFinite(v)) {
        finite.push(v);
      }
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
    const diff = maxRaw - minRaw;
    const rawRatio = Number.isFinite(diff)
      ? diff / medianRaw
      : maxRaw / medianRaw - minRaw / medianRaw;
    spreadRatio = Number.isFinite(rawRatio) ? roundMetric(rawRatio, 4) : Number.POSITIVE_INFINITY;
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
  if (!Array.isArray(flags) || flags.length === 0) {
    return false;
  }
  for (let i = 0; i < flags.length; i += 1) {
    if (!Object.prototype.hasOwnProperty.call(flags, i)) {
      return false;
    }
    const flag: unknown = flags[i];
    if (typeof flag !== 'string' || flag.trim().length === 0) {
      return false;
    }
  }
  return true;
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
    if (!Object.prototype.hasOwnProperty.call(flags, i)) {
      normalized.push('<sparse-hole>');
      continue;
    }
    const raw: unknown = flags[i];
    if (typeof raw !== 'string') {
      normalized.push(`<non-string:${raw === null ? 'null' : typeof raw}>`);
      continue;
    }
    if (raw.startsWith('--user-data-dir=')) {
      normalized.push('--user-data-dir=<ephemeral>');
      continue;
    }
    if (raw === '--user-data-dir') {
      normalized.push('--user-data-dir=<ephemeral>');
      if (
        i + 1 < flags.length &&
        Object.prototype.hasOwnProperty.call(flags, i + 1) &&
        typeof flags[i + 1] === 'string' &&
        !flags[i + 1]!.startsWith('--')
      ) {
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
      if (
        i + 1 < flags.length &&
        Object.prototype.hasOwnProperty.call(flags, i + 1) &&
        typeof flags[i + 1] === 'string' &&
        !flags[i + 1]!.startsWith('--')
      ) {
        i += 1;
      }
      continue;
    }
    normalized.push(raw);
  }
  return JSON.stringify(normalized);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && value !== undefined && typeof value === 'object' && !Array.isArray(value);
}

function isValidNonNegativeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && Number.isInteger(value) && value >= 0;
}

function hasValidThrottleTierFrames(
  frames: unknown,
): frames is readonly [number, number, number, number] {
  if (!Array.isArray(frames) || frames.length !== 4) {
    return false;
  }
  for (let i = 0; i < 4; i += 1) {
    if (!Object.prototype.hasOwnProperty.call(frames, i)) {
      return false;
    }
    if (!isValidNonNegativeInt(frames[i])) {
      return false;
    }
  }
  return true;
}

function formatSafeValue(value: unknown): string {
  if (value === null) {
    return 'null';
  }
  if (value === undefined) {
    return 'undefined';
  }
  if (
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean' ||
    typeof value === 'bigint'
  ) {
    return String(value);
  }
  if (typeof value === 'symbol') {
    return value.toString();
  }
  if (Array.isArray(value)) {
    const maxPreview = Math.min(value.length, 8);
    const parts: string[] = [];
    for (let i = 0; i < maxPreview; i += 1) {
      if (!Object.prototype.hasOwnProperty.call(value, i)) {
        parts.push('<hole>');
      } else {
        const entry: unknown = value[i];
        parts.push(
          entry === null
            ? 'null'
            : entry === undefined
              ? 'undefined'
              : typeof entry === 'symbol'
                ? entry.toString()
                : typeof entry === 'object'
                  ? '[object]'
                  : String(entry),
        );
      }
    }
    if (value.length > maxPreview) {
      parts.push(`...(${value.length})`);
    }
    return `[${parts.join(',')}]`;
  }
  return `[${typeof value}]`;
}

/**
 * [R49-8 R2] Returns the first invalid index in a candidate entity-ID array
 * (sparse hole, non-string, or empty/whitespace-only string), or `-1` when every
 * slot is an own non-empty trimmed string. Never calls `String()` or `.join()` on
 * entries, preventing `TypeError` on null-prototype objects or `Symbol` values.
 */
export function findInvalidEntityIdIndex(arr: readonly unknown[]): number {
  for (let i = 0; i < arr.length; i += 1) {
    if (!(i in arr) || !Object.prototype.hasOwnProperty.call(arr, i)) {
      return i;
    }
    const entry = arr[i];
    if (typeof entry !== 'string' || entry.trim().length === 0) {
      return i;
    }
  }
  return -1;
}

/**
 * [R49-8 R2] Validates a candidate entity-ID array without coercing values via
 * `String()` or `.join()`. Returns `null` when valid (`readonly string[]` of dense
 * non-empty trimmed strings), or a safe schema-error reason string otherwise.
 */
export function formatInvalidEntityIdListReason(value: unknown): string | null {
  if (!Array.isArray(value)) {
    const kind = value === null ? 'null' : typeof value;
    return `expected array of non-empty strings (got ${kind})`;
  }
  const badIdx = findInvalidEntityIdIndex(value);
  if (badIdx >= 0) {
    const isHole = !(badIdx in value) || !Object.prototype.hasOwnProperty.call(value, badIdx);
    const entry: unknown = isHole ? undefined : value[badIdx];
    const entryKind = isHole
      ? 'sparse hole'
      : entry === null
        ? 'null'
        : typeof entry === 'string'
          ? 'empty/whitespace string'
          : typeof entry;
    return `expected array of non-empty strings (invalid entry at index ${badIdx}: ${entryKind})`;
  }
  return null;
}

export function isValidTimerResolutionMs(
  crossOriginIsolated: unknown,
  timerResolutionMs: unknown,
): timerResolutionMs is number {
  if (typeof crossOriginIsolated !== 'boolean') {
    return false;
  }
  if (
    typeof timerResolutionMs !== 'number' ||
    !Number.isFinite(timerResolutionMs) ||
    timerResolutionMs <= 0
  ) {
    return false;
  }
  return crossOriginIsolated ? timerResolutionMs < 0.05 : timerResolutionMs <= 0.25;
}

/**
 * [R48-B1] Shared percentile stats validator for `combatFrameWorkMs` and
 * `simActiveCombatFrameWorkMs`: catches missing objects, invalid counts, non-finite or
 * non-positive values when `count > 0`, phantom non-zero values when `count === 0`, and
 * non-monotonic bounds (`min <= p50 <= p95 <= p99 <= max`, `min <= avg <= max`).
 */
export function validateFrameWorkStats(
  stats: PercentileStats | null | undefined,
  label: string,
  options?: {
    readonly requirePositiveCount?: boolean;
    readonly expectedCount?: number;
  },
): string[] {
  const issues: string[] = [];
  if (stats === null || stats === undefined || typeof stats !== 'object') {
    issues.push(`${label} is missing`);
    return issues;
  }

  const validCount = isValidNonNegativeInt(stats.count);
  if (!validCount) {
    issues.push(`${label}.count=${String(stats.count)} (must be finite non-negative integer)`);
  } else if (options?.requirePositiveCount === true && stats.count <= 0) {
    issues.push(`${label}.count=${stats.count} (must be > 0)`);
  } else if (options?.expectedCount !== undefined && stats.count !== options.expectedCount) {
    issues.push(`${label}.count=${stats.count} (expected ${options.expectedCount})`);
  }

  const statValues = [stats.min, stats.avg, stats.p50, stats.p95, stats.p99, stats.max];
  const allFinite = statValues.every((v) => typeof v === 'number' && Number.isFinite(v));
  if (!allFinite) {
    issues.push(
      `${label} stats must all be finite (min=${String(stats.min)}, avg=${String(stats.avg)}, p50=${String(stats.p50)}, p95=${String(stats.p95)}, p99=${String(stats.p99)}, max=${String(stats.max)})`,
    );
    return issues;
  }

  const count = validCount ? stats.count : -1;
  if (count > 0) {
    if (statValues.some((v) => v <= 0)) {
      issues.push(
        `${label} stats must all be > 0 when count=${count} (min=${stats.min}, avg=${stats.avg}, p50=${stats.p50}, p95=${stats.p95}, p99=${stats.p99}, max=${stats.max})`,
      );
    } else if (
      !(
        stats.min <= stats.p50 &&
        stats.p50 <= stats.p95 &&
        stats.p95 <= stats.p99 &&
        stats.p99 <= stats.max &&
        stats.min <= stats.avg &&
        stats.avg <= stats.max
      )
    ) {
      issues.push(
        `${label} must satisfy min <= p50 <= p95 <= p99 <= max and min <= avg <= max (min=${stats.min}, avg=${stats.avg}, p50=${stats.p50}, p95=${stats.p95}, p99=${stats.p99}, max=${stats.max})`,
      );
    } else if (count === 1 && !(stats.max - stats.min <= 1e-6)) {
      issues.push(
        `${label} stats must all be equal within 1e-6 when count=1 (min=${stats.min}, avg=${stats.avg}, p50=${stats.p50}, p95=${stats.p95}, p99=${stats.p99}, max=${stats.max})`,
      );
    }
  } else if (count === 0) {
    if (statValues.some((v) => v !== 0)) {
      issues.push(`${label} stats must all be 0 when count=0`);
    }
  } else if (statValues.some((v) => v < 0)) {
    issues.push(
      `${label} stats must not be negative (min=${stats.min}, avg=${stats.avg}, p50=${stats.p50}, p95=${stats.p95}, p99=${stats.p99}, max=${stats.max})`,
    );
  }

  return issues;
}

/**
 * [R47-C2 / R48-B1 / R48-C1 / R49-6 / R50-7] Validates BOTH `performance.combatFrameWorkMs` and
 * `performance.simActiveCombatFrameWorkMs` via `validateFrameWorkStats`, exact count parity
 * against `combatFrames` and `combatFrames - hitstopFrozenFrames`, `hitstopFrozenFrameRatio`
 * parity (`|diff| <= 0.002`, `0` when `combatFrames === 0`), and cross-consistency:
 * - When `hitstopFrozenFrames === 0`, `simActive` MUST match `combatFrameWorkMs` within `1e-6`.
 * - When `hitstopFrozenFrames > 0` and `simActive.count > 0`, `simActive` is a subset so
 *   `simActive.min >= cfw.min - 1e-6`, `simActive.max <= cfw.max + 1e-6`, and the algebraic
 *   subset-sum `avg` bounds hold within `(cfw.count + simActive.count + hitstopFrozenFrames) * 0.0005 + 1e-6`
 *   (accounting for 3-decimal `roundMetric` rounding on `min`, `avg`, `max`).
 */
export function validateSimActiveCombatFrameWorkMs(
  r: PlaytestRunReport,
  label: string,
): string[] {
  const issues: string[] = [];
  const cfw = r.performance?.combatFrameWorkMs;
  const simActive = r.performance?.simActiveCombatFrameWorkMs;
  const combatFrames = r.gameplay.combatFrames;
  const hitstopFrozen = r.performance?.hitstopFrozenFrames;
  const hitstopFrozenRatio = r.performance?.hitstopFrozenFrameRatio;
  const validCombatFrames = isValidNonNegativeInt(combatFrames);
  const validHitstopFrozen = isValidNonNegativeInt(hitstopFrozen);
  const validHitstopFrozenRatio =
    typeof hitstopFrozenRatio === 'number' &&
    Number.isFinite(hitstopFrozenRatio) &&
    hitstopFrozenRatio >= 0 &&
    hitstopFrozenRatio <= 1;

  if (!validCombatFrames) {
    issues.push(
      `${label}: gameplay.combatFrames=${String(combatFrames)} (must be finite non-negative integer)`,
    );
  }
  if (!validHitstopFrozen) {
    issues.push(
      `${label}: performance.hitstopFrozenFrames=${String(hitstopFrozen)} (must be finite non-negative integer)`,
    );
  }
  if (validCombatFrames && validHitstopFrozen && hitstopFrozen > combatFrames) {
    issues.push(
      `${label}: performance.hitstopFrozenFrames=${hitstopFrozen} exceeds gameplay.combatFrames=${combatFrames}`,
    );
  }
  if (!validHitstopFrozenRatio) {
    issues.push(
      `${label}: performance.hitstopFrozenFrameRatio=${String(hitstopFrozenRatio)} (must be finite number in [0, 1])`,
    );
  }
  if (validCombatFrames && validHitstopFrozenRatio) {
    if (combatFrames === 0) {
      if (hitstopFrozenRatio !== 0) {
        issues.push(
          `${label}: performance.hitstopFrozenFrameRatio=${hitstopFrozenRatio} must be 0 when combatFrames=0`,
        );
      }
    } else if (validHitstopFrozen && hitstopFrozen <= combatFrames) {
      const expectedRatio = hitstopFrozen / combatFrames;
      if (Math.abs(hitstopFrozenRatio - expectedRatio) > 0.002) {
        issues.push(
          `${label}: performance.hitstopFrozenFrameRatio=${hitstopFrozenRatio} mismatches hitstopFrozenFrames/combatFrames=${roundMetric(expectedRatio, 4)} (${hitstopFrozen}/${combatFrames})`,
        );
      }
    }
  }

  const cfwIssues = validateFrameWorkStats(cfw, `${label}: performance.combatFrameWorkMs`, {
    requirePositiveCount: validCombatFrames && combatFrames > 0,
    ...(validCombatFrames ? { expectedCount: combatFrames } : {}),
  });
  issues.push(...cfwIssues);

  const hasValidSimActiveTarget =
    validCombatFrames && validHitstopFrozen && hitstopFrozen <= combatFrames;
  const simActiveIssues = validateFrameWorkStats(
    simActive,
    `${label}: performance.simActiveCombatFrameWorkMs`,
    {
      requirePositiveCount: hasValidSimActiveTarget && combatFrames - hitstopFrozen > 0,
      ...(hasValidSimActiveTarget ? { expectedCount: combatFrames - hitstopFrozen } : {}),
    },
  );
  issues.push(...simActiveIssues);

  if (
    cfwIssues.length === 0 &&
    simActiveIssues.length === 0 &&
    cfw !== null &&
    cfw !== undefined &&
    simActive !== null &&
    simActive !== undefined &&
    validHitstopFrozen
  ) {
    const EPS = 1e-6;
    if (hitstopFrozen === 0) {
      const mismatched: string[] = [];
      if (simActive.count !== cfw.count) {
        mismatched.push(`count(${simActive.count} vs ${cfw.count})`);
      }
      const fields: readonly (Exclude<keyof PercentileStats, 'count'>)[] = [
        'min',
        'avg',
        'p50',
        'p95',
        'p99',
        'max',
      ];
      for (let fi = 0; fi < fields.length; fi += 1) {
        const k = fields[fi]!;
        if (Math.abs(simActive[k] - cfw[k]) > EPS) {
          mismatched.push(`${k}(${simActive[k]} vs ${cfw[k]})`);
        }
      }
      if (mismatched.length > 0) {
        issues.push(
          `${label}: performance.simActiveCombatFrameWorkMs must equal performance.combatFrameWorkMs when hitstopFrozenFrames=0 (${mismatched.join(', ')})`,
        );
      }
    } else if (simActive.count > 0) {
      if (simActive.min < cfw.min - EPS) {
        issues.push(
          `${label}: performance.simActiveCombatFrameWorkMs.min=${simActive.min} is below performance.combatFrameWorkMs.min=${cfw.min}`,
        );
      }
      if (simActive.max > cfw.max + EPS) {
        issues.push(
          `${label}: performance.simActiveCombatFrameWorkMs.max=${simActive.max} exceeds performance.combatFrameWorkMs.max=${cfw.max}`,
        );
      }
      const subsetSumTol = (cfw.count + simActive.count + hitstopFrozen) * 0.0005 + EPS;
      const totalSum = cfw.count * cfw.avg;
      const activeSum = simActive.count * simActive.avg;
      const minCombinedSum = activeSum + hitstopFrozen * cfw.min;
      const maxCombinedSum = activeSum + hitstopFrozen * cfw.max;
      if (
        !Number.isFinite(totalSum) ||
        !Number.isFinite(minCombinedSum) ||
        !Number.isFinite(maxCombinedSum)
      ) {
        issues.push(
          `${label}: performance.simActiveCombatFrameWorkMs subset-sum overflow (count=${cfw.count}, cfw.avg=${cfw.avg}, simActive.avg=${simActive.avg})`,
        );
      } else {
        if (minCombinedSum > totalSum + subsetSumTol) {
          const impliedFrozenAvg = (totalSum - activeSum) / hitstopFrozen;
          issues.push(
            `${label}: performance.simActiveCombatFrameWorkMs.avg=${simActive.avg} violates subset-sum lower bound against combatFrameWorkMs (count=${cfw.count}, avg=${cfw.avg}, min=${cfw.min}, hitstopFrozenFrames=${hitstopFrozen}, impliedFrozenAvg=${roundMetric(impliedFrozenAvg, 3)}ms)`,
          );
        }
        if (maxCombinedSum < totalSum - subsetSumTol) {
          const impliedFrozenAvg = (totalSum - activeSum) / hitstopFrozen;
          issues.push(
            `${label}: performance.simActiveCombatFrameWorkMs.avg=${simActive.avg} violates subset-sum upper bound against combatFrameWorkMs (count=${cfw.count}, avg=${cfw.avg}, max=${cfw.max}, hitstopFrozenFrames=${hitstopFrozen}, impliedFrozenAvg=${roundMetric(impliedFrozenAvg, 3)}ms)`,
          );
        }
      }
    }
  }

  return issues;
}

/**
 * [R47-C3 / R49-6] Validates `throttleTierFrames` sum parity against `combatFrames` (`|sum - combatFrames| <= 1`),
 * `redlineFrameRatio` & `overheatedFrameRatio` parity (`|diff| <= 0.002`, `0` when `combatFrames === 0`),
 * redline/overheated mutual exclusion (`redlineFrames + overheatedFrames <= combatFrames`),
 * and zero-overheat consistency (`overheatCount === 0 => overheatedFrames === 0`).
 */
export function validateThrottleAndRedlineConsistency(
  r: PlaytestRunReport,
  label: string,
): string[] {
  const issues: string[] = [];
  const g = r.gameplay;
  const validCombatFrames = isValidNonNegativeInt(g.combatFrames);
  if (!validCombatFrames) {
    issues.push(
      `${label}: gameplay.combatFrames=${String(g.combatFrames)} (must be finite non-negative integer)`,
    );
  }

  if (!hasValidThrottleTierFrames(g.throttleTierFrames)) {
    issues.push(
      `${label}: throttleTierFrames=${formatSafeValue(g.throttleTierFrames)} (must be 4 non-negative ints)`,
    );
  } else {
    const tierSum =
      g.throttleTierFrames[0] +
      g.throttleTierFrames[1] +
      g.throttleTierFrames[2] +
      g.throttleTierFrames[3];
    if (!Number.isFinite(tierSum)) {
      issues.push(
        `${label}: throttleTierFrames sum=${String(tierSum)} (must be finite non-negative integer)`,
      );
    } else if (validCombatFrames) {
      if (g.combatFrames > 0) {
        if (Math.abs(tierSum - g.combatFrames) > 1) {
          issues.push(
            `${label}: throttleTierFrames sum=${tierSum} mismatches combatFrames=${g.combatFrames} (|diff| > 1)`,
          );
        }
      } else if (tierSum !== 0) {
        issues.push(
          `${label}: throttleTierFrames sum=${tierSum} must be 0 when combatFrames=0`,
        );
      }
    }
  }

  const validRedlineFrames = isValidNonNegativeInt(g.redlineFrames);
  const validRedlineRatio =
    typeof g.redlineFrameRatio === 'number' &&
    Number.isFinite(g.redlineFrameRatio) &&
    g.redlineFrameRatio >= 0 &&
    g.redlineFrameRatio <= 1;

  if (!validRedlineFrames) {
    issues.push(
      `${label}: redlineFrames=${String(g.redlineFrames)} (must be finite non-negative integer)`,
    );
  }
  if (!validRedlineRatio) {
    issues.push(
      `${label}: redlineFrameRatio=${String(g.redlineFrameRatio)} (must be finite number in [0, 1])`,
    );
  }

  if (validCombatFrames && validRedlineFrames && validRedlineRatio) {
    if (g.combatFrames === 0) {
      if (g.redlineFrames !== 0 || g.redlineFrameRatio !== 0) {
        issues.push(
          `${label}: redlineFrames=${g.redlineFrames} / redlineFrameRatio=${g.redlineFrameRatio} must be 0 when combatFrames=0`,
        );
      }
    } else if (g.redlineFrames <= g.combatFrames) {
      const expectedRatio = g.redlineFrames / g.combatFrames;
      if (Math.abs(g.redlineFrameRatio - expectedRatio) > 0.002) {
        issues.push(
          `${label}: redlineFrameRatio=${g.redlineFrameRatio} mismatches redlineFrames/combatFrames=${roundMetric(expectedRatio, 4)} (${g.redlineFrames}/${g.combatFrames})`,
        );
      }
    } else {
      issues.push(
        `${label}: redlineFrames=${g.redlineFrames} exceeds combatFrames=${g.combatFrames}`,
      );
    }
  }

  const validOverheatCount = isValidNonNegativeInt(g.overheatCount);
  if (!validOverheatCount) {
    issues.push(
      `${label}: overheatCount=${String(g.overheatCount)} (must be finite non-negative integer)`,
    );
  }

  const validOverheatedFrames = isValidNonNegativeInt(g.overheatedFrames);
  const validOverheatedRatio =
    typeof g.overheatedFrameRatio === 'number' &&
    Number.isFinite(g.overheatedFrameRatio) &&
    g.overheatedFrameRatio >= 0 &&
    g.overheatedFrameRatio <= 1;

  if (!validOverheatedFrames) {
    issues.push(
      `${label}: overheatedFrames=${String(g.overheatedFrames)} (must be finite non-negative integer)`,
    );
  }
  if (!validOverheatedRatio) {
    issues.push(
      `${label}: overheatedFrameRatio=${String(g.overheatedFrameRatio)} (must be finite number in [0, 1])`,
    );
  }

  if (validCombatFrames && validOverheatedFrames) {
    if (g.combatFrames === 0) {
      if (g.overheatedFrames !== 0) {
        issues.push(
          `${label}: overheatedFrames=${g.overheatedFrames} must be 0 when combatFrames=0`,
        );
      }
    } else if (g.overheatedFrames > g.combatFrames) {
      issues.push(
        `${label}: overheatedFrames=${g.overheatedFrames} exceeds combatFrames=${g.combatFrames}`,
      );
    }
  }

  if (validCombatFrames && validOverheatedRatio) {
    if (g.combatFrames === 0) {
      if (g.overheatedFrameRatio !== 0) {
        issues.push(
          `${label}: overheatedFrameRatio=${g.overheatedFrameRatio} must be 0 when combatFrames=0`,
        );
      }
    } else if (validOverheatedFrames && g.overheatedFrames <= g.combatFrames) {
      const expectedRatio = g.overheatedFrames / g.combatFrames;
      if (Math.abs(g.overheatedFrameRatio - expectedRatio) > 0.002) {
        issues.push(
          `${label}: overheatedFrameRatio=${g.overheatedFrameRatio} mismatches overheatedFrames/combatFrames=${roundMetric(expectedRatio, 4)} (${g.overheatedFrames}/${g.combatFrames})`,
        );
      }
    }
  }

  if (
    validCombatFrames &&
    validRedlineFrames &&
    validOverheatedFrames &&
    g.redlineFrames + g.overheatedFrames > g.combatFrames
  ) {
    issues.push(
      `${label}: redlineFrames(${g.redlineFrames}) + overheatedFrames(${g.overheatedFrames}) = ${g.redlineFrames + g.overheatedFrames} exceeds combatFrames=${g.combatFrames} (mutually exclusive)`,
    );
  }

  if (
    validOverheatCount &&
    validOverheatedFrames &&
    g.overheatCount === 0 &&
    g.overheatedFrames !== 0
  ) {
    issues.push(
      `${label}: overheatedFrames=${g.overheatedFrames} must be 0 when overheatCount=0`,
    );
  }

  return issues;
}

function hasValidVictoryHp(gameplay: PlaytestGameplayMetrics): boolean {
  return (
    typeof gameplay.finalHp === 'number' &&
    Number.isFinite(gameplay.finalHp) &&
    typeof gameplay.maxHp === 'number' &&
    Number.isFinite(gameplay.maxHp) &&
    gameplay.maxHp > 0 &&
    gameplay.finalHp > 0 &&
    gameplay.finalHp <= gameplay.maxHp + 1e-6
  );
}

/**
 * [R50-4 / R51-8] Shared single-run mode, `noHitstop`, `ticksPerFrame`, `policy` triple-sync,
 * `warmupFrames` sync, outcome, terminal `combatFrames > 0`, `stressTargetCount`, and
 * `screenshotsEnabled === false` leak invariants enforced by BOTH `validateRunReport` and
 * `validateRunProvenance`.
 */
export function validateCoreSingleRunProvenance(
  r: PlaytestRunReport,
  label: string,
  options?: {
    readonly allowNormalTimeout?: boolean;
    readonly verboseTimeoutMessage?: boolean;
  },
): string[] {
  const issues: string[] = [];
  const g = r.gameplay;
  const validMode = r.mode === 'normal' || r.mode === 'stress';
  if (!validMode) {
    issues.push(`${label}: mode=${formatSafeValue(r.mode)} (must be normal or stress)`);
  }
  if (typeof r.noHitstop !== 'boolean') {
    issues.push(`${label}: noHitstop=${formatSafeValue(r.noHitstop)} (must be boolean)`);
  } else if (r.mode === 'normal' && r.noHitstop === true) {
    issues.push(`${label}: mode=normal cannot have noHitstop=true`);
  }
  if (
    typeof r.ticksPerFrame !== 'number' ||
    !Number.isInteger(r.ticksPerFrame) ||
    r.ticksPerFrame < 1 ||
    r.ticksPerFrame > 3
  ) {
    issues.push(
      `${label}: ticksPerFrame=${formatSafeValue(r.ticksPerFrame)} (must be integer in [1, 3])`,
    );
  }
  const envPolicy = r.environment?.policy;
  if (
    (r.policy !== 'tactical' && r.policy !== 'dumb') ||
    g.policy !== r.policy ||
    envPolicy !== r.policy
  ) {
    issues.push(
      `${label}: policy desync report=${formatSafeValue(r.policy)} gameplay=${formatSafeValue(g.policy)} environment=${formatSafeValue(envPolicy)}`,
    );
  }

  if (r.mode === 'stress') {
    if (g.outcome !== 'stress_complete') {
      issues.push(
        `${label}: gameplay.outcome=${String(g.outcome)} (must be stress_complete for mode=stress)`,
      );
    }
  } else if (r.mode === 'normal') {
    if (g.outcome === 'timeout') {
      if (options?.allowNormalTimeout !== true) {
        issues.push(
          options?.verboseTimeoutMessage === true
            ? `Run timed out at frame ${g.renderedFrames} (tide ${g.finalTide}, tick ${g.finalTick}). Pass --allow-timeout to allow incomplete runs.`
            : `${label}: gameplay.outcome=timeout (must not be timeout)`,
        );
      }
    } else if (g.outcome !== 'victory' && g.outcome !== 'defeat') {
      issues.push(
        `${label}: gameplay.outcome=${String(g.outcome)} (must be victory or defeat for mode=normal)`,
      );
    }
  } else if (g.outcome === 'timeout' && options?.allowNormalTimeout !== true) {
    issues.push(`${label}: gameplay.outcome=timeout (must not be timeout)`);
  }

  if (
    (g.outcome === 'victory' || g.outcome === 'defeat' || g.outcome === 'stress_complete') &&
    isValidNonNegativeInt(g.combatFrames) &&
    g.combatFrames === 0
  ) {
    issues.push(`${label}: gameplay.combatFrames=0 (must be > 0 for outcome=${g.outcome})`);
  }

  if (validMode) {
    if (r.mode === 'stress' && g.stressTargetCount !== 200) {
      issues.push(
        `${label}: gameplay.stressTargetCount=${String(g.stressTargetCount)} (must equal 200 for mode=stress)`,
      );
    }
    if (
      r.mode === 'normal' &&
      g.stressTargetCount !== undefined &&
      g.stressTargetCount !== null &&
      g.stressTargetCount !== 0
    ) {
      issues.push(
        `${label}: gameplay.stressTargetCount=${String(g.stressTargetCount)} (must be 0 or null for mode=normal)`,
      );
    }
  }

  const envScreenshotsEnabled = r.environment?.screenshotsEnabled;
  const screenshotPauseMs = r.performance?.screenshotPauseMs;
  if (!Array.isArray(r.screenshots)) {
    issues.push(`${label}: screenshots must be an array (got ${formatSafeValue(r.screenshots)})`);
  }
  if (typeof envScreenshotsEnabled !== 'boolean') {
    issues.push(
      `${label}: environment.screenshotsEnabled=${formatSafeValue(envScreenshotsEnabled)} (must be boolean)`,
    );
  } else if (
    envScreenshotsEnabled === false &&
    (!Array.isArray(r.screenshots) ||
      r.screenshots.length > 0 ||
      typeof screenshotPauseMs !== 'number' ||
      !Number.isFinite(screenshotPauseMs) ||
      screenshotPauseMs !== 0)
  ) {
    issues.push(
      `${label}: screenshotsEnabled=false but found screenshots=${Array.isArray(r.screenshots) ? r.screenshots.length : formatSafeValue(r.screenshots)}, screenshotPauseMs=${formatSafeValue(screenshotPauseMs)}`,
    );
  }

  const perfWarmupFrames = r.performance?.warmupFrames;
  if (
    !isValidNonNegativeInt(g.warmupFrames) ||
    !isValidNonNegativeInt(perfWarmupFrames) ||
    perfWarmupFrames !== g.warmupFrames
  ) {
    issues.push(
      `${label}: warmupFrames invalid or desynced gameplay=${formatSafeValue(g.warmupFrames)} performance=${formatSafeValue(perfWarmupFrames)}`,
    );
  }

  const hitstopFrozen = r.performance?.hitstopFrozenFrames;
  if (r.noHitstop === true && isValidNonNegativeInt(hitstopFrozen) && hitstopFrozen !== 0) {
    issues.push(
      `${label}: performance.hitstopFrozenFrames=${hitstopFrozen} (must be 0 when noHitstop=true)`,
    );
  }

  return issues;
}

/**
 * [R50-8] Validates outcome HP bounds:
 * - `maxHp` must be finite and `> 0`
 * - `finalHp` must be finite and in `[0, maxHp + 1e-6]`
 * - `outcome === 'victory'` requires `finalHp > 0`
 * - `outcome === 'defeat'` requires `finalHp === 0` when `enforceDefeatZeroHp` is `true`
 */
export function validateOutcomeHpBounds(
  r: PlaytestRunReport,
  label: string,
  options?: {
    readonly enforceDefeatZeroHp?: boolean;
  },
): string[] {
  const issues: string[] = [];
  const g = r.gameplay;
  const maxHpNum =
    typeof g.maxHp === 'number' && Number.isFinite(g.maxHp) && g.maxHp > 0 ? g.maxHp : null;
  const finalHpNum =
    typeof g.finalHp === 'number' && Number.isFinite(g.finalHp) && g.finalHp >= 0
      ? g.finalHp
      : null;

  if (maxHpNum === null) {
    issues.push(`${label}: gameplay.maxHp=${String(g.maxHp)} (must be finite number > 0)`);
  }
  if (finalHpNum === null) {
    issues.push(`${label}: gameplay.finalHp=${String(g.finalHp)} (must be finite number >= 0)`);
  } else if (maxHpNum !== null && finalHpNum > maxHpNum + 1e-6) {
    issues.push(`${label}: gameplay.finalHp=${finalHpNum} exceeds gameplay.maxHp=${maxHpNum}`);
  }

  if (g.outcome === 'victory' && finalHpNum !== null && finalHpNum <= 0) {
    issues.push(`${label}: gameplay.finalHp=${finalHpNum} (must be > 0 for outcome=victory)`);
  }
  if (
    options?.enforceDefeatZeroHp === true &&
    g.outcome === 'defeat' &&
    finalHpNum !== null &&
    finalHpNum > 0
  ) {
    issues.push(`${label}: gameplay.finalHp=${finalHpNum} (must be 0 for outcome=defeat)`);
  }

  return issues;
}

function validateRunProvenanceInternal(
  r: PlaytestRunReport,
  label: string,
  enforceDefeatZeroHp: boolean,
): string[] {
  const issues: string[] = [];
  const validMode = r.mode === 'normal' || r.mode === 'stress';
  issues.push(...validateCoreSingleRunProvenance(r, label));

  if (!Array.isArray(r.consoleErrors) || r.consoleErrors.length > 0) {
    issues.push(
      `${label}: consoleErrors.length=${Array.isArray(r.consoleErrors) ? r.consoleErrors.length : formatSafeValue(r.consoleErrors)} (must be 0)`,
    );
  }
  if (
    typeof r.gameplay.consoleErrorCount !== 'number' ||
    !Number.isFinite(r.gameplay.consoleErrorCount) ||
    r.gameplay.consoleErrorCount !== 0
  ) {
    issues.push(
      `${label}: gameplay.consoleErrorCount=${String(r.gameplay.consoleErrorCount)} (must be 0)`,
    );
  }

  if (
    typeof r.gameplay.requestedSeed !== 'number' ||
    !Number.isFinite(r.gameplay.requestedSeed) ||
    typeof r.gameplay.seed !== 'number' ||
    !Number.isFinite(r.gameplay.seed) ||
    r.gameplay.seed !== r.gameplay.requestedSeed
  ) {
    issues.push(
      `${label}: gameplay.seed=${String(r.gameplay.seed)} (must equal requestedSeed=${String(r.gameplay.requestedSeed)})`,
    );
  }

  if (r.gameplay.metaLoadStatus !== 'ok') {
    issues.push(
      `${label}: gameplay.metaLoadStatus=${String(r.gameplay.metaLoadStatus)} (must be ok)`,
    );
  }

  if (r.mode === 'normal' && r.gameplay.selectedTurretConfirmed !== r.gameplay.turretId) {
    issues.push(
      `${label}: gameplay.selectedTurretConfirmed=${String(r.gameplay.selectedTurretConfirmed)} (must equal turretId=${r.gameplay.turretId})`,
    );
  }
  if (validMode) {
    const expectedSimTurret = r.mode === 'stress' ? 'autocannon' : r.gameplay.turretId;
    if (r.gameplay.simTurretId !== expectedSimTurret) {
      issues.push(
        `${label}: gameplay.simTurretId=${String(r.gameplay.simTurretId)} (must equal ${expectedSimTurret} for mode=${r.mode})`,
      );
    }
  }

  const envStartTide = r.environment.startTide ?? null;
  const requestedStartTide = r.gameplay.requestedStartTide ?? null;
  const actualStartTide = r.gameplay.startTide ?? null;
  if (requestedStartTide !== envStartTide) {
    issues.push(
      `${label}: gameplay.requestedStartTide=${String(requestedStartTide)} (must equal environment.startTide=${String(envStartTide)})`,
    );
  }
  if (actualStartTide !== requestedStartTide) {
    issues.push(
      `${label}: gameplay.startTide=${String(actualStartTide)} (must equal requestedStartTide=${String(requestedStartTide)})`,
    );
  }

  if (r.environment.gameDirty !== false) {
    issues.push(`${label}: environment.gameDirty=${String(r.environment.gameDirty)} (must be false)`);
  }
  if (r.environment.qaHarnessDirty !== false) {
    issues.push(
      `${label}: environment.qaHarnessDirty=${String(r.environment.qaHarnessDirty)} (must be false)`,
    );
  }
  if (
    typeof r.environment.gameTreeHash !== 'string' ||
    r.environment.gameTreeHash.trim().length === 0
  ) {
    issues.push(`${label}: environment.gameTreeHash is missing`);
  }
  if (
    typeof r.environment.qaHarnessTreeHash !== 'string' ||
    r.environment.qaHarnessTreeHash.trim().length === 0
  ) {
    issues.push(`${label}: environment.qaHarnessTreeHash is missing`);
  }

  if (!hasValidChromeFlags(r.environment.chromeFlags)) {
    issues.push(`${label}: environment.chromeFlags must be a non-empty array of strings`);
  }
  if (
    typeof r.environment.chromeVersion !== 'string' ||
    r.environment.chromeVersion.trim().length === 0
  ) {
    issues.push(`${label}: environment.chromeVersion is missing`);
  }
  if (
    typeof r.environment.platform !== 'string' ||
    r.environment.platform.trim().length === 0
  ) {
    issues.push(`${label}: environment.platform is missing`);
  }
  if (
    r.environment.rendererType !== 'webgl2' &&
    r.environment.rendererType !== 'webgl' &&
    r.environment.rendererType !== 'canvas2d'
  ) {
    issues.push(
      `${label}: environment.rendererType=${String(r.environment.rendererType)} (must be known renderer)`,
    );
  } else if (
    (r.environment.rendererType === 'webgl2' || r.environment.rendererType === 'webgl') &&
    (typeof r.environment.webglRenderer !== 'string' || r.environment.webglRenderer.trim().length === 0)
  ) {
    issues.push(
      `${label}: environment.webglRenderer is missing for ${r.environment.rendererType}`,
    );
  }

  if (!hasValidViewportBacking(r.environment.viewport)) {
    issues.push(
      `${label}: environment.viewport backing/textResolution must be finite positive numbers (${String(r.environment.viewport?.backingWidth)}x${String(r.environment.viewport?.backingHeight)}@t${String(r.environment.viewport?.textResolution)})`,
    );
  }

  if (typeof r.environment.crossOriginIsolated !== 'boolean') {
    issues.push(
      `${label}: environment.crossOriginIsolated=${String(r.environment.crossOriginIsolated)} (must be boolean)`,
    );
  }
  if (
    typeof r.environment.timerResolutionMs !== 'number' ||
    !Number.isFinite(r.environment.timerResolutionMs) ||
    r.environment.timerResolutionMs <= 0 ||
    (r.environment.crossOriginIsolated === true && r.environment.timerResolutionMs >= 0.05) ||
    (r.environment.crossOriginIsolated === false && r.environment.timerResolutionMs > 0.25)
  ) {
    issues.push(
      `${label}: environment.timerResolutionMs=${String(r.environment.timerResolutionMs)} invalid for crossOriginIsolated=${String(r.environment.crossOriginIsolated)}`,
    );
  }

  const badAshlingReason = formatInvalidEntityIdListReason(r.gameplay.unrecognizedAshlingKinds);
  if (badAshlingReason !== null) {
    issues.push(`${label}: gameplay.unrecognizedAshlingKinds ${badAshlingReason}`);
  } else if (r.gameplay.unrecognizedAshlingKinds.length > 0) {
    issues.push(
      `${label}: gameplay.unrecognizedAshlingKinds=[${Array.prototype.join.call(r.gameplay.unrecognizedAshlingKinds, ', ')}] (bot harness does not recognize all live ashling kinds)`,
    );
  }
  const badCardReason = formatInvalidEntityIdListReason(r.gameplay.unrecognizedOfferedCardIds);
  if (badCardReason !== null) {
    issues.push(`${label}: gameplay.unrecognizedOfferedCardIds ${badCardReason}`);
  } else if (r.gameplay.unrecognizedOfferedCardIds.length > 0) {
    issues.push(
      `${label}: gameplay.unrecognizedOfferedCardIds=[${Array.prototype.join.call(r.gameplay.unrecognizedOfferedCardIds, ', ')}] (bot harness does not recognize all live upgrade/tuning cards)`,
    );
  }

  const pushUniqueIssues = (extra: readonly string[]): void => {
    for (let i = 0; i < extra.length; i += 1) {
      const msg = extra[i]!;
      if (!issues.includes(msg)) {
        issues.push(msg);
      }
    }
  };
  pushUniqueIssues(validateOutcomeHpBounds(r, label, { enforceDefeatZeroHp }));
  pushUniqueIssues(validateSimActiveCombatFrameWorkMs(r, label));
  pushUniqueIssues(validateThrottleAndRedlineConsistency(r, label));

  return issues;
}

/**
 * [R46-A / P2 / P3 / R50-B] Shared per-run provenance validator enforced by
 * `evaluateComparableMultiRunSpread`, direct callers, and `evaluatePolicyPairGate`.
 */
export function validateRunProvenance(
  r: PlaytestRunReport,
  label: string,
): string[] {
  return validateRunProvenanceInternal(r, label, true);
}

/**
 * [R42-4 / R43-4 / R46-A] Enforces strict cross-run comparability before summarizing multi-run benchmark spread.
 * Rejects mixed screenshotsEnabled/mode/noHitstop/seed/outcome/turret/tree-hash/viewport/chrome/platform/flags/warmup/measured
 * settings, timeout/non-ok meta loads, seed drift, dirty working trees, console errors, or corrupted zero-frame / non-positive timings.
 */
export function evaluateComparableMultiRunSpread(
  reports: readonly PlaytestRunReport[],
  warnThresholdRatio = 0.15,
): ComparableMultiRunSpreadResult {
  if (!Array.isArray(reports)) {
    return {
      comparable: false,
      issues: ['reports must be an array'],
      spread: evaluateMultiRunSpread([], warnThresholdRatio),
    };
  }

  const issues: string[] = [];
  if (reports.length < 2) {
    issues.push(`at least 2 reports are required to evaluate multi-run spread (got ${reports.length})`);
  }

  const validOwnReportMask: boolean[] = new Array<boolean>(reports.length);
  for (let i = 0; i < reports.length; i += 1) {
    validOwnReportMask[i] = false;
    if (!Object.prototype.hasOwnProperty.call(reports, i)) {
      issues.push(`run[${i}]: sparse hole`);
      continue;
    }
    const rawReport: unknown = reports[i];
    if (!isPlainObject(rawReport)) {
      const kind =
        rawReport === null ? 'null' : Array.isArray(rawReport) ? 'array' : typeof rawReport;
      issues.push(`run[${i}]: invalid report object (got ${kind})`);
      continue;
    }
    const malformedSections: string[] = [];
    if (!isPlainObject(rawReport['gameplay'])) {
      malformedSections.push('gameplay');
    }
    if (!isPlainObject(rawReport['performance'])) {
      malformedSections.push('performance');
    }
    if (!isPlainObject(rawReport['environment'])) {
      malformedSections.push('environment');
    }
    if (malformedSections.length > 0) {
      issues.push(
        `run[${i}]: invalid report object (missing/malformed ${malformedSections.join(', ')})`,
      );
      continue;
    }

    validOwnReportMask[i] = true;
    const r = rawReport as unknown as PlaytestRunReport;
    issues.push(...validateRunProvenance(r, `run[${i}]`));

    const cfw = r.performance.combatFrameWorkMs;
    if (isValidNonNegativeInt(r.gameplay.combatFrames) && r.gameplay.combatFrames === 0) {
      issues.push(
        `run[${i}]: performance.combatFrameWorkMs.count=0 (must be finite integer > 0)`,
      );
    }

    if (
      typeof r.gameplay.measuredFrames !== 'number' ||
      !Number.isInteger(r.gameplay.measuredFrames) ||
      r.gameplay.measuredFrames <= 0 ||
      typeof r.performance.measuredFrames !== 'number' ||
      !Number.isInteger(r.performance.measuredFrames) ||
      r.performance.measuredFrames <= 0 ||
      r.performance.measuredFrames !== r.gameplay.measuredFrames
    ) {
      issues.push(
        `run[${i}]: measuredFrames invalid or desynced gameplay=${String(r.gameplay.measuredFrames)} performance=${String(r.performance.measuredFrames)} (must be positive equal integers)`,
      );
    }

    if (
      r.mode === 'stress' &&
      cfw !== null &&
      cfw !== undefined &&
      Number.isInteger(cfw.count) &&
      Number.isInteger(r.performance.measuredFrames) &&
      cfw.count !== r.performance.measuredFrames
    ) {
      issues.push(
        `run[${i}]: performance.combatFrameWorkMs.count=${String(cfw.count)} (must equal measuredFrames=${String(r.performance.measuredFrames)} in stress mode)`,
      );
    }

    if (r.mode === 'stress') {
      if (!isValidNonNegativeInt(r.gameplay.finalTick) || r.gameplay.finalTick <= 0) {
        issues.push(
          `run[${i}]: gameplay.finalTick=${String(r.gameplay.finalTick)} (must be finite positive integer in stress mode)`,
        );
      } else if (
        r.noHitstop === true &&
        isValidNonNegativeInt(r.performance.warmupFrames) &&
        isValidNonNegativeInt(r.performance.measuredFrames) &&
        typeof r.ticksPerFrame === 'number' &&
        Number.isInteger(r.ticksPerFrame) &&
        r.ticksPerFrame >= 1
      ) {
        const minExpectedTick =
          (r.performance.warmupFrames + r.performance.measuredFrames) * r.ticksPerFrame;
        if (r.gameplay.finalTick < minExpectedTick) {
          issues.push(
            `run[${i}]: gameplay.finalTick=${r.gameplay.finalTick} (< ${minExpectedTick} = (warmupFrames=${r.performance.warmupFrames} + measuredFrames=${r.performance.measuredFrames}) * ticksPerFrame=${r.ticksPerFrame} in stress noHitstop mode)`,
          );
        }
      } else if (
        r.noHitstop === false &&
        isValidNonNegativeInt(r.performance.warmupFrames) &&
        isValidNonNegativeInt(r.performance.measuredFrames) &&
        isValidNonNegativeInt(r.performance.hitstopFrozenFrames) &&
        typeof r.ticksPerFrame === 'number' &&
        Number.isInteger(r.ticksPerFrame) &&
        r.ticksPerFrame >= 1
      ) {
        const minExpectedTick =
          Math.max(
            0,
            r.performance.warmupFrames +
              r.performance.measuredFrames -
              r.performance.hitstopFrozenFrames,
          ) * r.ticksPerFrame;
        if (r.gameplay.finalTick < minExpectedTick) {
          issues.push(
            `run[${i}]: gameplay.finalTick=${r.gameplay.finalTick} (< ${minExpectedTick} = max(0, warmupFrames=${r.performance.warmupFrames} + measuredFrames=${r.performance.measuredFrames} - hitstopFrozenFrames=${r.performance.hitstopFrozenFrames}) * ticksPerFrame=${r.ticksPerFrame} in stress hitstop mode)`,
          );
        }
      }
      if (!isValidNonNegativeInt(r.gameplay.kills) || r.gameplay.kills <= 0) {
        issues.push(
          `run[${i}]: gameplay.kills=${String(r.gameplay.kills)} (must be finite positive integer in stress mode)`,
        );
      }
      const targetCount = r.gameplay.stressTargetCount;
      if (typeof targetCount === 'number' && Number.isFinite(targetCount) && targetCount > 0) {
        const peaksObj = r.gameplay.peakConcurrentByTide;
        if (
          peaksObj !== null &&
          peaksObj !== undefined &&
          typeof peaksObj === 'object' &&
          !Array.isArray(peaksObj)
        ) {
          let maxPeak = 0;
          let badPeakEntry: string | null = null;
          for (const [tideKey, val] of Object.entries(peaksObj)) {
            if (typeof val !== 'number' || !Number.isFinite(val) || val < 0) {
              badPeakEntry = `${tideKey}=${String(val)}`;
              break;
            }
            if (val > maxPeak) {
              maxPeak = val;
            }
          }
          if (badPeakEntry !== null) {
            issues.push(
              `run[${i}]: gameplay.peakConcurrentByTide contains invalid entry ${badPeakEntry} (must be finite non-negative number)`,
            );
          } else {
            const minRequiredPeak = targetCount * 0.9;
            if (maxPeak < minRequiredPeak) {
              issues.push(
                `run[${i}]: gameplay.peakConcurrent=${maxPeak} (< ${minRequiredPeak} = 90% of stressTargetCount=${targetCount})`,
              );
            }
          }
        } else {
          issues.push(
            `run[${i}]: gameplay.peakConcurrentByTide is missing or malformed in stress mode (expected peak >= ${targetCount * 0.9})`,
          );
        }
      }
    }
  }

  let validTimerCount = 0;
  let allValidTimers = reports.length >= 2;
  for (let i = 0; i < reports.length; i += 1) {
    if (!validOwnReportMask[i]) {
      allValidTimers = false;
      continue;
    }
    const r = reports[i]!;
    if (
      !isPlainObject(r.environment) ||
      !isValidTimerResolutionMs(r.environment.crossOriginIsolated, r.environment.timerResolutionMs)
    ) {
      allValidTimers = false;
    } else {
      validTimerCount += 1;
    }
  }
  if (allValidTimers && validTimerCount >= 2) {
    let minTimer = Infinity;
    let maxTimer = -Infinity;
    for (let i = 0; i < reports.length; i += 1) {
      const t = reports[i]!.environment.timerResolutionMs;
      if (t < minTimer) minTimer = t;
      if (t > maxTimer) maxTimer = t;
    }
    if (minTimer > 0 && maxTimer / minTimer > 2.0 + 1e-9) {
      issues.push(
        `environment.timerResolutionMs ratio mismatch: max=${maxTimer}ms / min=${minTimer}ms (${roundMetric(maxTimer / minTimer, 2)}x > 2.0x)`,
      );
    }
  }

  const formatComparableViewport = (
    vp: PlaytestRunReport['environment']['viewport'] | null | undefined,
  ): string => {
    if (!isPlainObject(vp)) {
      return '<invalid>';
    }
    return `${formatSafeValue(vp['width'])}x${formatSafeValue(vp['height'])}@${formatSafeValue(vp['dpr'])}x(${formatSafeValue(vp['backingWidth'])}x${formatSafeValue(vp['backingHeight'])}@t${formatSafeValue(vp['textResolution'])})`;
  };

  let baseIdx = -1;
  for (let i = 0; i < reports.length; i += 1) {
    if (validOwnReportMask[i]) {
      baseIdx = i;
      break;
    }
  }
  if (baseIdx >= 0) {
    const base = reports[baseIdx]!;
    for (let i = baseIdx + 1; i < reports.length; i += 1) {
      if (!validOwnReportMask[i]) {
        continue;
      }
      const cur = reports[i]!;
      const checkField = (label: string, a: unknown, b: unknown): void => {
        if (a !== b) {
          issues.push(`run[${i}] ${label} mismatch: ${formatSafeValue(a)} vs ${formatSafeValue(b)}`);
        }
      };
      checkField('mode', base.mode, cur.mode);
      checkField('policy', base.policy, cur.policy);
      checkField('noHitstop', base.noHitstop, cur.noHitstop);
      checkField('ticksPerFrame', base.ticksPerFrame, cur.ticksPerFrame);
      checkField('gameplay.outcome', base.gameplay.outcome, cur.gameplay.outcome);
      checkField('gameplay.turretId', base.gameplay.turretId, cur.gameplay.turretId);
      checkField('gameplay.simTurretId', base.gameplay.simTurretId ?? null, cur.gameplay.simTurretId ?? null);
      checkField(
        'gameplay.stressTargetCount',
        base.gameplay.stressTargetCount ?? null,
        cur.gameplay.stressTargetCount ?? null,
      );
      checkField('gameplay.seed', base.gameplay.seed, cur.gameplay.seed);
      checkField('gameplay.startTide', base.gameplay.startTide ?? null, cur.gameplay.startTide ?? null);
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
      checkField('environment.webglVendor', base.environment.webglVendor ?? null, cur.environment.webglVendor ?? null);
      checkField('environment.webglRenderer', base.environment.webglRenderer, cur.environment.webglRenderer);
      checkField(
        'environment.viewport',
        formatComparableViewport(base.environment.viewport),
        formatComparableViewport(cur.environment.viewport),
      );
      checkField('performance.warmupFrames', base.performance.warmupFrames, cur.performance.warmupFrames);
      checkField('performance.measuredFrames', base.performance.measuredFrames, cur.performance.measuredFrames);
      checkField(
        'performance.combatFrameWorkMs.count',
        base.performance?.combatFrameWorkMs?.count,
        cur.performance?.combatFrameWorkMs?.count,
      );
      if (base.noHitstop === false && cur.noHitstop === false) {
        checkField(
          'performance.hitstopFrozenFrames',
          base.performance.hitstopFrozenFrames,
          cur.performance.hitstopFrozenFrames,
        );
      }
      if (base.mode === 'stress' && cur.mode === 'stress') {
        checkField('gameplay.finalTick', base.gameplay.finalTick, cur.gameplay.finalTick);
        checkField('gameplay.kills', base.gameplay.kills, cur.gameplay.kills);
      }
      if (base.environment.screenshotsEnabled === true && cur.environment.screenshotsEnabled === true) {
        checkField(
          'screenshots.length',
          Array.isArray(base.screenshots) ? base.screenshots.length : -1,
          Array.isArray(cur.screenshots) ? cur.screenshots.length : -1,
        );
      }
    }
  }

  const samples: number[] = [];
  for (let i = 0; i < reports.length; i += 1) {
    if (!validOwnReportMask[i]) {
      samples.push(Number.NaN);
      continue;
    }
    const report = reports[i]!;
    const cfw = report.performance.combatFrameWorkMs;
    const p50 = isPlainObject(cfw) ? cfw['p50'] : undefined;
    samples.push(typeof p50 === 'number' ? p50 : Number.NaN);
  }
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
    { field: 'stressTargetCount', v1: g1.stressTargetCount ?? null, v2: g2.stressTargetCount ?? null },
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

  const provenanceIssues: string[] = [
    ...validateRunProvenance(dumbReport, 'dumbReport'),
    ...validateRunProvenance(tacticalReport, 'tacticalReport'),
  ];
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
  const tHasValidTierFrames = hasValidThrottleTierFrames(t.throttleTierFrames);
  const rawTTierSum = tHasValidTierFrames
    ? t.throttleTierFrames[0] +
      t.throttleTierFrames[1] +
      t.throttleTierFrames[2] +
      t.throttleTierFrames[3]
    : 0;
  const tHasFiniteTierSum = tHasValidTierFrames && Number.isFinite(rawTTierSum);
  const tTierSum = tHasFiniteTierSum ? rawTTierSum : 0;
  const tValidCombatFrames = isValidNonNegativeInt(t.combatFrames) ? t.combatFrames : 0;
  const tier0Denom =
    tHasFiniteTierSum && tTierSum > 0 && tValidCombatFrames > 0
      ? Math.abs(tTierSum - tValidCombatFrames) <= 1
        ? tTierSum
        : Math.min(tValidCombatFrames, tTierSum)
      : tValidCombatFrames;
  const tacticalTier0Ratio =
    tier0Denom > 0 && tHasFiniteTierSum ? t.throttleTierFrames[0] / tier0Denom : 0;

  if (!isValidNonNegativeInt(d.combatFrames) || d.combatFrames <= 0) {
    provenanceIssues.push(`dumb.combatFrames=${String(d.combatFrames)} (must be integer > 0)`);
  }
  if (!isValidNonNegativeInt(t.combatFrames) || t.combatFrames <= 0) {
    provenanceIssues.push(`tactical.combatFrames=${String(t.combatFrames)} (must be integer > 0)`);
  }
  if (!isValidNonNegativeInt(d.finalTide) || d.finalTide < 1 || !isValidNonNegativeInt(t.finalTide) || t.finalTide < 1) {
    provenanceIssues.push(`finalTide=(${String(d.finalTide)}, ${String(t.finalTide)}) (must be integers >= 1)`);
  }
  if (!isValidNonNegativeInt(d.kills) || !isValidNonNegativeInt(t.kills)) {
    provenanceIssues.push(`kills=(${String(d.kills)}, ${String(t.kills)}) (must be non-negative ints)`);
  }
  if (d.outcome === 'victory' && !hasValidVictoryHp(d)) {
    provenanceIssues.push(`dumbReport.victoryHp=(${String(d.finalHp)}/${String(d.maxHp)})`);
  }
  if (t.outcome === 'victory' && !hasValidVictoryHp(t)) {
    provenanceIssues.push(`tacticalReport.victoryHp=(${String(t.finalHp)}/${String(t.maxHp)})`);
  }
  if (d.turretId !== t.turretId) {
    provenanceIssues.push(`turret=(${d.turretId}, ${t.turretId})`);
  }
  if (d.seed !== t.seed || d.requestedSeed !== t.requestedSeed) {
    provenanceIssues.push(
      `seed=(${String(d.seed)}/${d.requestedSeed}, ${String(t.seed)}/${t.requestedSeed})`,
    );
  }
  if (dumbReport.noHitstop !== tacticalReport.noHitstop) {
    provenanceIssues.push(`noHitstop=(${String(dumbReport.noHitstop)}, ${String(tacticalReport.noHitstop)})`);
  }
  const dumbReportedStart = d.startTide ?? null;
  const tactReportedStart = t.startTide ?? null;
  const dumbRequestedStart = d.requestedStartTide ?? null;
  const tactRequestedStart = t.requestedStartTide ?? null;
  if (
    dumbReportedStart !== tactReportedStart ||
    dumbRequestedStart !== tactRequestedStart ||
    (dumbReport.environment.startTide ?? null) !== (tacticalReport.environment.startTide ?? null)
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
  if (dumbReport.environment.gameTreeHash !== tacticalReport.environment.gameTreeHash) {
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
  if (dumbReport.environment.qaHarnessTreeHash !== tacticalReport.environment.qaHarnessTreeHash) {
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
    hasValidViewportBacking(dumbReport.environment.viewport) &&
    hasValidViewportBacking(tacticalReport.environment.viewport) &&
    (dumbReport.environment.viewport.width !== tacticalReport.environment.viewport.width ||
      dumbReport.environment.viewport.height !== tacticalReport.environment.viewport.height ||
      dumbReport.environment.viewport.dpr !== tacticalReport.environment.viewport.dpr ||
      dumbReport.environment.viewport.backingWidth !== tacticalReport.environment.viewport.backingWidth ||
      dumbReport.environment.viewport.backingHeight !== tacticalReport.environment.viewport.backingHeight ||
      dumbReport.environment.viewport.textResolution !== tacticalReport.environment.viewport.textResolution)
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
  if (dumbReport.environment.rendererType !== tacticalReport.environment.rendererType) {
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
    isValidTimerResolutionMs(
      dumbReport.environment.crossOriginIsolated,
      dumbReport.environment.timerResolutionMs,
    ) &&
    isValidTimerResolutionMs(
      tacticalReport.environment.crossOriginIsolated,
      tacticalReport.environment.timerResolutionMs,
    )
  ) {
    const minTimer = Math.min(
      dumbReport.environment.timerResolutionMs,
      tacticalReport.environment.timerResolutionMs,
    );
    const maxTimer = Math.max(
      dumbReport.environment.timerResolutionMs,
      tacticalReport.environment.timerResolutionMs,
    );
    if (minTimer > 0 && maxTimer / minTimer > 2.0 + 1e-9) {
      provenanceIssues.push(
        `timerResolutionMsRatio=(${dumbReport.environment.timerResolutionMs}ms vs ${tacticalReport.environment.timerResolutionMs}ms, ${roundMetric(maxTimer / minTimer, 2)}x > 2.0x)`,
      );
    }
  }
  if (dumbReport.environment.chromeVersion !== tacticalReport.environment.chromeVersion) {
    provenanceIssues.push(
      `chromeVersion=(${String(dumbReport.environment.chromeVersion)}, ${String(tacticalReport.environment.chromeVersion)})`,
    );
  }
  if ((dumbReport.environment.webglVendor ?? null) !== (tacticalReport.environment.webglVendor ?? null)) {
    provenanceIssues.push(
      `webglVendor=(${String(dumbReport.environment.webglVendor ?? null)}, ${String(tacticalReport.environment.webglVendor ?? null)})`,
    );
  }
  if (dumbReport.environment.webglRenderer !== tacticalReport.environment.webglRenderer) {
    provenanceIssues.push(
      `webglRenderer=(${String(dumbReport.environment.webglRenderer)}, ${String(tacticalReport.environment.webglRenderer)})`,
    );
  }
  if (dumbReport.environment.platform !== tacticalReport.environment.platform) {
    provenanceIssues.push(
      `platform=(${dumbReport.environment.platform}, ${tacticalReport.environment.platform})`,
    );
  }
  const dumbFlagsNorm = normalizeComparableChromeFlags(dumbReport.environment.chromeFlags);
  const tactFlagsNorm = normalizeComparableChromeFlags(tacticalReport.environment.chromeFlags);
  if (dumbFlagsNorm !== tactFlagsNorm) {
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

  const combatFrames = tier0Denom;

  const dumbWon = d.outcome === 'victory';
  const tacticalWon = t.outcome === 'victory';
  const tiedJumpStartTide =
    dumbReportedStart !== null &&
    dumbReportedStart === tactReportedStart &&
    d.finalTide === dumbReportedStart &&
    t.finalTide === tactReportedStart;
  const tacticalBeatDumbOnTiedLoss = tiedJumpStartTide && t.kills > d.kills;
  const validDoubleVictoryHp = hasValidVictoryHp(d) && hasValidVictoryHp(t);
  const tHpRatio = hasValidVictoryHp(t) ? t.finalHp! / t.maxHp! : 0;
  const dHpRatio = hasValidVictoryHp(d) ? d.finalHp! / d.maxHp! : 0;
  const tacticalBeatDumbOnDoubleVictory =
    validDoubleVictoryHp &&
    (tHpRatio > dHpRatio + 1e-9 ||
      (Math.abs(tHpRatio - dHpRatio) <= 1e-9 &&
        (t.overheatCount < d.overheatCount ||
          (t.overheatCount === d.overheatCount && t.kills > d.kills))));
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

  const effectiveRedlineRatio =
    isValidNonNegativeInt(t.redlineFrames) &&
    tValidCombatFrames > 0 &&
    t.redlineFrames <= tValidCombatFrames
      ? Math.min(t.redlineFrameRatio, t.redlineFrames / tValidCombatFrames)
      : t.redlineFrameRatio;

  if (
    combatFrames > 0 &&
    tacticalTier0Ratio > 0.65 &&
    (!Number.isFinite(effectiveRedlineRatio) ||
      effectiveRedlineRatio < 0.65 ||
      tacticalTier0Ratio > 0.8 ||
      t.outcome !== 'victory')
  ) {
    const redlineLabel = Number.isFinite(effectiveRedlineRatio)
      ? `${(effectiveRedlineRatio * 100).toFixed(1)}%`
      : 'n/a';
    alarms.push({
      code: 'bot_tier0_starvation',
      notify: '@tide-qa',
      message: `[BOT GATE ALARM] ${t.turretId} tactical spent ${(tacticalTier0Ratio * 100).toFixed(1)}% (> 65%) of combat frames starved in Tier 0 (redline ${redlineLabel}) — check Redline upshift logic!`,
    });
  }

  const tacticalOverheatedFramesTriggered =
    !isValidNonNegativeInt(t.overheatedFrames) || t.overheatedFrames > 0;
  if (
    !isValidNonNegativeInt(t.overheatCount) ||
    t.overheatCount > 0 ||
    tacticalOverheatedFramesTriggered
  ) {
    const overheatFramesNote = tacticalOverheatedFramesTriggered
      ? ` (${String(t.overheatedFrames)} overheated frames)`
      : '';
    alarms.push({
      code: 'bot_tactical_overheated',
      notify: '@tide-qa',
      message: `[BOT GATE ALARM] ${t.turretId} (seed=${String(t.seed ?? t.requestedSeed)}) tactical suffered ${String(t.overheatCount)} overheat(s)${overheatFramesNote} — check throttle ceiling / downshift holdFire logic!`,
    });
  }

  return {
    passed: alarms.length === 0,
    alarms,
    tacticalTier0Ratio,
  };
}
